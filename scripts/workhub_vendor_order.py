"""Convert carton orders into the Soilbridge upload form and a vehicle receipt."""
import hashlib
import json
import re
import unicodedata
import zipfile
from datetime import date
from difflib import SequenceMatcher
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

import workhub_cj_order as cj
import workhub_vendor_image as image
from vehicle_receipt_generator import generate_vehicle_receipt

FORMATS = {
    "모드니": ("바코드", "상품명", "규격", "발주수량", "발주합계"),
    "다트": ("상품명", "입수량", "박스"),
    "주식회사 식물연구소": ("품목명[규격]", "발주수량(박스)"),
}
PACK_PATTERN = re.compile(r"\(\s*(\d+)\s*입\s*\)")
CONTACT_FIELDS = ("buyer", "buyer_phone", "receiver", "phone", "address", "manager", "payment")
TEXT_BRANCHES = {"모드니파주": "모드니", "모드니일산": "모드니", image.DART: image.DART, image.LAB: image.LAB}


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS vendor_order_branches (
        name_key TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, actor TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    db.execute("""CREATE TABLE IF NOT EXISTS vendor_order_packs (
        product TEXT PRIMARY KEY, source_name TEXT NOT NULL, spec TEXT NOT NULL, code TEXT NOT NULL,
        pack INTEGER NOT NULL CHECK(pack BETWEEN 1 AND 999999),
        actor TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    db.execute("""CREATE TABLE IF NOT EXISTS vendor_order_destinations (
        branch TEXT PRIMARY KEY, details TEXT NOT NULL, actor TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    db.execute("""CREATE TABLE IF NOT EXISTS vendor_order_photo_names (
        vendor TEXT NOT NULL, recognized TEXT NOT NULL, corrected TEXT NOT NULL,
        actor TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(vendor,recognized))""")


def text(value):
    return "" if value is None else str(value).strip()


def compact(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text(value))).casefold()


def saved_branches(db):
    return [row[0] for row in db.execute("SELECT name FROM vendor_order_branches ORDER BY name COLLATE NOCASE")]


def add_branch(db, raw, actor):
    if not isinstance(raw, str):
        raise ValueError("발주 업체명을 입력해 주세요.")
    name = unicodedata.normalize("NFC", raw.strip())
    key = compact(name)
    # Names are also filename components and prefixes of vendor:product pack keys.
    if (not key or len(name) > 60 or len(name.encode()) > 150 or key[0] in ".=+-@"
            or key.endswith(".") or re.search(r'[<>:"/\\|?*]', key)
            or any(unicodedata.category(c).startswith("C") for c in name)):
        raise ValueError('업체명은 60자 이내로 입력하고 파일명 특수문자(\\ / : * ? " < > |)는 빼 주세요.')
    for existing in TEXT_BRANCHES:
        if compact(existing) == key:
            return existing, False
    if key == compact("모드니"):
        raise ValueError("모드니는 파주 또는 일산 지점을 선택해 주세요.")
    name = " ".join(name.split())
    result = db.execute("""INSERT INTO vendor_order_branches(name_key, name, actor)
                            VALUES (?, ?, ?) ON CONFLICT(name_key) DO NOTHING""", (key, name, actor))
    stored = db.execute("SELECT name FROM vendor_order_branches WHERE name_key=?", (key,)).fetchone()
    return stored[0], result.rowcount == 1


def positive(value, label):
    if not re.fullmatch(r"[1-9][0-9]{0,5}|[1-9][0-9]{0,2},[0-9]{3}", text(value)):
        raise ValueError(f"{label}은 1~999,999 사이 정수로 입력해 주세요.")
    return int(text(value).replace(",", ""))


def clean_name(name, vendor):
    if vendor == "주식회사 식물연구소":
        return PACK_PATTERN.sub("", unicodedata.normalize("NFKC", name)).strip()
    return name


def parse_sheet(sheet):
    top = []
    iterator = sheet.iter_rows(values_only=True)
    for number, values in enumerate(iterator, 1):
        if number > 40:
            return None
        labels = [compact(v) for v in values]
        vendor = next((k for k, cols in FORMATS.items() if all(c in labels for c in cols)), None)
        if vendor:
            if any(labels.count(col) != 1 for col in FORMATS[vendor]):
                raise ValueError("동일한 발주 열이 두 개 이상입니다. 양식을 확인해 주세요.")
            columns = [labels.index(col) for col in FORMATS[vendor]]
            break
        top.extend(text(v) for v in values if text(v))
    else:
        return None

    branch, order_date, slip = vendor, "", ""
    if vendor == "모드니":
        meta = {compact(k): v.strip() for entry in top for k, sep, v in [entry.partition(":")] if sep}
        branch = compact(meta.get("발신"))
        if branch not in ("모드니파주", "모드니일산"):
            raise ValueError("모드니 발신 지점(파주·일산)을 확인해 주세요.")
        order_date = date.fromisoformat(meta["발주일자"]).isoformat() if meta.get("발주일자") else ""
        slip = meta.get("전표번호", "")

    lines, total = [], None
    for row, values in enumerate(iterator, number + 1):
        fields = [text(values[i]) if i < len(values) else "" for i in columns]
        if not any(fields):
            continue
        if total is not None:
            raise ValueError(f"{row}행: 합계 다음에 추가 데이터가 있습니다.")
        if any(compact(v).strip("[]") in ("총합계", "합계", "총계") for v in fields[:2]):
            total = positive(fields[3] if vendor == "모드니" else fields[-1], f"{row}행 합계")
            continue
        barcode, spec, pack = "", "", None
        if vendor == "모드니":
            barcode, name, spec, boxes, _ = fields
            if not re.fullmatch(r"[0-9]{6,20}", barcode):
                raise ValueError(f"{row}행: 바코드를 확인해 주세요.")
        elif vendor == "다트":
            name, pack, boxes = fields
        else:
            name, boxes = fields
            counts = set(PACK_PATTERN.findall(unicodedata.normalize("NFKC", name)))
            if len(counts) > 1:
                raise ValueError(f"{row}행: 품목명에 서로 다른 입수량이 있습니다.")
            pack = next(iter(counts), None)
        if not name:
            raise ValueError(f"{row}행: 상품명이 없습니다.")
        source = clean_name(name, vendor)
        lines.append(dict(row=row, name=name, barcode=barcode, spec=spec,
                          key=vendor + ":" + (barcode or compact(source)),
                          incoming=positive(pack, f"{row}행 입수량") if pack else None,
                          boxes=positive(boxes, f"{row}행 발주 박스")))
    if not lines:
        raise ValueError("발주 상품이 없습니다.")
    if total is not None and total != sum(line["boxes"] for line in lines):
        raise ValueError("원본의 총 박스와 상품별 박스 합계가 다릅니다. 원본을 확인해 주세요.")
    return dict(branch=branch, vendor=vendor, order_date=order_date, slip=slip, lines=lines)


def read_order(content):
    book = load_workbook(BytesIO(content), read_only=True, data_only=True, keep_links=False)
    try:
        sheets = []
        for sheet in book.worksheets:
            if sheet.sheet_state == "visible":
                sheet.reset_dimensions()
                result = parse_sheet(sheet)
                if result:
                    sheets.append(result)
        if len(sheets) != 1:
            raise ValueError("모드니·다트·주식회사 식물연구소 중 한 업체의 발주 시트 한 개를 올려주세요.")
        return sheets[0]
    finally:
        book.close()


def photo_rule(db, vendor, original):
    """Share exact name corrections across photos and pasted orders from the same vendor."""
    key = compact(clean_name(original, vendor))
    if not key:
        return None
    alias = db.execute("SELECT corrected FROM vendor_order_photo_names WHERE vendor=? AND recognized=?",
                       (vendor, key)).fetchone()
    name = alias[0] if alias else clean_name(original, vendor)
    saved = db.execute("SELECT pack FROM vendor_order_packs WHERE product=?",
                       (vendor + ":" + compact(name),)).fetchone()
    if saved:
        return dict(name=name, pack=saved[0])
    if vendor == "모드니":
        # Excel keys are barcodes. A chat message may omit the barcode and specification.
        matches = db.execute("SELECT pack FROM vendor_order_packs WHERE product LIKE '모드니:%' AND source_name=? LIMIT 2",
                             (name,)).fetchall()
        if len(matches) == 1:
            return dict(name=name, pack=matches[0][0])
    return None


def photo_defaults(db, draft):
    # Allow changing the detected vendor without running OCR a second time.
    rows = []
    vendors = [draft["vendor"]] if "branch" in draft else (image.DART, image.LAB)
    for row in draft["rows"]:
        rules = {vendor: rule for vendor in vendors
                 if (rule := photo_rule(db, vendor, row["name"]))}
        rows.append(dict(row, defaults=rules) if rules else row)
    return dict(draft, rows=rows)


def editable_order(raw, content=None, *, scan=False, db=None):
    """Validate edited rows; the raw chat stays in the browser."""
    pasted = content is None
    draft = json.loads(raw)
    if not isinstance(draft, dict) or (not scan and draft.get("confirmed") is not True):
        raise ValueError("발주 내용의 상품명과 수량을 확인해 주세요." if pasted else "사진의 상품명, 입수량, 박스 수를 확인해 주세요.")
    branch = text(draft.get("branch" if pasted else "vendor"))
    if branch in (TEXT_BRANCHES if pasted else (image.DART, image.LAB)):
        vendor = TEXT_BRANCHES[branch]
    elif pasted and db is not None and db.execute("SELECT 1 FROM vendor_order_branches WHERE name=?", (branch,)).fetchone():
        vendor = branch
    else:
        raise ValueError("등록된 발주 업체를 선택해 주세요.")
    rows = draft.get("rows")
    if not isinstance(rows, list) or not 1 <= len(rows) <= image.MAX_ROWS:
        raise ValueError(f"상품을 1~{image.MAX_ROWS}행으로 입력해 주세요.")
    lines, aliases = [], {}
    for i, row in enumerate(rows, 1):
        if not isinstance(row, dict) or not isinstance(row.get("name"), str):
            raise ValueError(f"{i}번째 상품명을 확인해 주세요.")
        name = row["name"].strip()
        if len(name) > 300 or re.search(r"[\x00-\x1f]", name):
            raise ValueError(f"{i}번째 상품명을 확인해 주세요.")
        if scan:
            lines.append(dict(name=name))
            continue
        source = clean_name(name, vendor)
        if not source or source.startswith("=") or compact(source).strip("[]") in ("합계", "총합계", "총계"):
            raise ValueError(f"{i}번째 상품명을 확인해 주세요.")
        pack = positive(row.get("incoming"), f"{i}번째 상품 입수량") if not pasted or text(row.get("incoming")) else None
        unit = row.get("unit") if pasted else "box"
        if unit not in ("box", "ea"):
            raise ValueError(f"{i}번째 상품의 박스·개 단위를 선택해 주세요.")
        count = positive(row.get("count" if pasted else "boxes"), f"{i}번째 상품 수량")
        if vendor == image.LAB:
            if any(int(n) != pack for n in PACK_PATTERN.findall(unicodedata.normalize("NFKC", name))):
                raise ValueError(f"{i}번째 상품명과 입력한 입수량이 다릅니다.")
            name = source + (f"({pack}입)" if pack else "")
        line = dict(row=i + 1, name=name, barcode="", spec="", key=vendor + ":" + compact(source),
                    incoming=pack, boxes=count if unit == "box" else 0)
        if pasted:
            line["pieces"] = count if unit == "ea" else 0
            if vendor == "모드니" and compact(source).isdigit():
                raise ValueError(f"{i}번째 상품은 바코드 대신 상품명을 입력해 주세요.")
        lines.append(line)
        # Older clients don't send the untouched OCR fields; don't learn from them.
        if "recognized" not in row:
            continue
        original = row["recognized"]
        if not isinstance(original, str) or len(original) > 300:
            raise ValueError("원본 상품명을 확인해 주세요.")
        original = clean_name(original, vendor)
        key = compact(original)
        if key and aliases.setdefault(key, line["key"]) != line["key"]:
            raise ValueError("같은 인식 상품명에 서로 다른 수정 품명이 있습니다. 해당 행을 수기로 추가해 주세요.")
        line["recognized"] = original
        line["read_pack"] = text(row.get("read_pack"))
        if "previous" in row:
            line["previous"] = row["previous"]
    if scan:
        return dict(branch=branch, vendor=vendor, rows=lines)
    order = dict(branch=branch, vendor=vendor, order_date="", slip="", lines=lines, editable=True)
    if not pasted:
        order["image_digest"] = hashlib.sha256(content).hexdigest()
    return order


def read_upload(upload, fields, db):
    if "text_order" in fields:
        if upload is not None or "image_order" in fields:
            raise ValueError("파일 또는 카카오톡 텍스트 중 하나만 선택해 주세요.")
        return editable_order(str(fields["text_order"]), scan=fields["stage"] == "scan", db=db)
    if not isinstance(upload, tuple):
        raise ValueError("업체 발주서를 선택해 주세요.")
    filename, content = upload
    suffix = Path(filename).suffix.lower()
    if suffix in (".png", ".jpg", ".jpeg"):
        if fields["stage"] == "scan":
            return image.scan(content)
        return editable_order(str(fields.get("image_order", "{}")), content)
    if suffix in (".xlsx", ".xlsm") and fields["stage"] != "scan":
        return read_order(content)
    raise ValueError("발주서 엑셀(XLSX, XLSM) 또는 다트·식물연구소 표 이미지(PNG, JPG)를 선택해 주세요.")


def match_text(value):
    s = compact(value).replace("후라이", "프라이").replace("cm", "").replace("(eisenach)", "")
    return re.sub(r"[\W_]", "", s)


def candidates(name, products, linked):
    # Fuzzy matches are suggestions only; a size match alone is never a binding.
    target = match_text(re.sub(r"^주방/|\s*\[[^\]]+\]$", "", name))
    sizes = re.findall(r"\d+", target)
    ranked = []
    for product in products:
        if linked and product["code"] == linked:
            ranked.append((2, product))
            continue
        if product["exact_name"] == compact(name):
            ranked.append((1, product))
            continue
        alias = product["alias"]
        if sizes != product["sizes"]:
            continue
        score = SequenceMatcher(None, target, alias).ratio()
        if target and target in alias:
            score = max(score, .8)
        if score >= .58:
            ranked.append((min(score, .99), product))
    ranked.sort(key=lambda pair: -pair[0])
    return [dict(code=p["code"], name=p["name"], catalog=p["catalog"], cj=p["cj"], exact=score == 1)
            for score, p in ranked[:6]]


def index_products(products, packs):
    indexed = []
    for item in products:
        code, name = text(item["code"]), text(item["name"])
        if not code or not name:
            continue
        # A line break can separate a brand from its model. Only drop explicit
        # price notes or a repeated line for an optional carton.
        parts = [s.strip() for s in name.splitlines() if s.strip() and not s.strip().startswith("※")]
        if not parts:
            continue
        if len(parts) == 2 and compact(parts[1]) == compact(parts[0]) + "+컬러박스":
            parts.pop()
        name = " ".join(parts)
        qty = text(item.get("qty"))
        catalog = int(qty) if re.fullmatch(r"[1-9][0-9]{0,5}", qty) else None
        cj_pack = packs.get(cj.pack_key(dict(name=name, code=code, option="")))
        alias = match_text(name)
        indexed.append(dict(code=code, name=name, catalog=catalog, cj=cj_pack, exact_name=compact(name),
                            alias=alias, sizes=re.findall(r"\d+", alias)))
    return indexed


def review(db, order, products):
    packs = dict(db.execute("SELECT product,pack FROM cj_pack_sizes"))
    index = index_products(products, packs)
    saved = {key: (name, spec, code, pack) for key, name, spec, code, pack in db.execute(
        "SELECT product,source_name,spec,code,pack FROM vendor_order_packs")}
    groups = {}
    for line in order["lines"]:
        key = line["key"]
        original = line.get("recognized")
        rule = photo_rule(db, order["vendor"], original) if original else None
        prior = rule["pack"] if rule and (key not in saved or rule["pack"] != saved[key][3]) else None
        if key in groups:
            item = groups[key]
            if "pieces" in line and not (item["incoming"] and line["incoming"]):
                item["incoming"] = item["incoming"] or line["incoming"]
            elif any(item[k] != line[k] for k in ("name", "spec", "incoming")):
                raise ValueError(f'{line["row"]}행: 동일 상품의 이름·규격·입수량이 서로 다릅니다.')
            item["boxes"] += line["boxes"]
            if "pieces" in line:
                item["pieces"] += line["pieces"]
            item["rows"].append(line["row"])
            if prior and prior not in item["prior_packs"]:
                item["prior_packs"].append(prior)
            if original and original not in item["recognized_names"]:
                item["recognized_names"].append(original)
            continue
        name = clean_name(line["name"], order["vendor"])
        old_name, old_spec, linked, pack = saved.get(key, ("", "", "", None))
        options = candidates(name, index, linked)
        exact = [p["code"] for p in options if p["exact"]]
        code = linked or (exact[0] if len(exact) == 1 else "")
        changed = bool(old_name and (compact(old_name) != compact(name) or compact(old_spec) != compact(line["spec"])))
        if code and not any(p["code"] == code for p in options):
            changed, code = True, ""
        direct = packs.get(cj.pack_key(dict(name=name, code="", option="")))
        groups[key] = dict(line, rows=[line["row"]], source=name, saved=pack, code=code,
                           recognized_names=[original] if original else [], prior_packs=[prior] if prior else [],
                           changed=changed, direct=direct, options=options)
    items = list(groups.values())
    profile = db.execute("SELECT details FROM vendor_order_destinations WHERE branch=?", (order["branch"],)).fetchone()
    destination = json.loads(profile[0]) if profile else {}
    version = hashlib.sha256(json.dumps([order, items, destination], sort_keys=True).encode()).hexdigest()
    return dict(branch=order["branch"], order_date=order["order_date"], slip=order["slip"],
                items=items, destination=destination, version=version)


def validate_choices(inspection, choices, *, saving=False, auto=False):
    if not isinstance(choices, dict) or not choices:
        raise ValueError("상품별 입수량을 확인해 주세요.")
    groups = {item["key"]: item for item in inspection["items"]}
    if not choices.keys() <= groups.keys() or (not saving and choices.keys() != groups.keys()):
        raise ValueError("발주 상품 목록이 변경됐습니다. 파일을 다시 확인해 주세요.")
    result = {}
    for key, choice in choices.items():
        item = groups[key]
        if not isinstance(choice, dict) or type(choice.get("pack")) is not int:
            raise ValueError(f'{item["row"]}행: 입수량을 확인해 주세요.')
        code = choice.get("code", "")
        selected = next((p for p in item["options"] if p["code"] == code), None)
        if not selected and code != "":
            raise ValueError("연결할 상품을 다시 선택해 주세요.")
        refs = [item["saved"], item["direct"], item["incoming"], *item["prior_packs"]]
        if selected:
            refs.extend([selected["catalog"], selected["cj"]])
        # Piece-only orders need no fabricated pack size or saved packaging rule.
        optional = not saving and not item["boxes"] and item.get("pieces") and not any(refs)
        pack = None if optional and choice["pack"] == 0 else positive(choice["pack"], "입수량")
        if not selected and item["options"] and not item["saved"]:
            if choice.get("use_source") is not True:
                raise ValueError(f'{item["row"]}행: 상품 연결 또는 원본 상품명을 선택해 주세요.')
        conflict = (item["changed"] or any(v and v != pack for v in refs)
                    or (item["code"] and item["code"] != code))
        action = choice.get("decision")
        if conflict and action not in (("save",) if saving else ("once", "save")):
            if auto:
                continue
            raise ValueError(f'{item["row"]}행: 기존 기준과 다릅니다. 입수량 확인 요망')
        if item["boxes"] * (pack or 0) + item.get("pieces", 0) > 999999999:
            raise ValueError(f'{item["row"]}행: 환산 수량이 너무 큽니다.')
        result[key] = dict(code=code, pack=pack, source=item["source"], spec=item["spec"],
                           aliases=item["recognized_names"],
                           name=selected["name"] if selected else item["source"])
    return result


def remember(db, validated, actor):
    db.executemany("""
        INSERT INTO vendor_order_packs(product,source_name,spec,code,pack,actor) VALUES(?,?,?,?,?,?)
        ON CONFLICT(product) DO UPDATE SET source_name=excluded.source_name,spec=excluded.spec,code=excluded.code,
            pack=excluded.pack,actor=excluded.actor,updated_at=CURRENT_TIMESTAMP
        """, [(key, item["source"], item["spec"], item["code"], item["pack"], actor)
              for key, item in validated.items()])
    db.executemany("""
        INSERT INTO vendor_order_photo_names(vendor,recognized,corrected,actor) VALUES(?,?,?,?)
        ON CONFLICT(vendor,recognized) DO UPDATE SET corrected=excluded.corrected,
            actor=excluded.actor,updated_at=CURRENT_TIMESTAMP
        """, [(key.partition(":")[0], compact(original), item["source"], actor)
              for key, item in validated.items() for original in item["aliases"] if compact(original)])


def remember_photo_edits(db, order, inspection, actor):
    # Confirmation is the save boundary. Ignore box changes and untouched OCR.
    choices = {}
    by_key = {item["key"]: item for item in inspection["items"]}
    for line in order["lines"]:
        if "recognized" not in line:
            continue
        item = by_key[line["key"]]
        original = line["recognized"]
        rule = photo_rule(db, order["vendor"], original)
        if "previous" in line and rule != line["previous"]:
            raise ValueError("업체별 저장 기준이 변경됐습니다. 원본을 다시 확인해 주세요.")
        if not line["incoming"]:
            continue
        if rule and rule["name"] == item["source"] and rule["pack"] == item["incoming"]:
            continue
        if original == item["source"] and line["read_pack"] == str(item["incoming"]) and not rule:
            continue
        if item["options"] and not item["code"] and not item["saved"]:
            # Preserve the existing explicit product selection for ambiguous matches.
            continue
        choices[line["key"]] = dict(code=item["code"], pack=item["incoming"])
    if not choices:
        return []
    valid = validate_choices(inspection, choices, saving=True, auto=True)
    remember(db, valid, actor)
    return list(valid)


def check_details(details):
    if not isinstance(details, dict):
        raise ValueError("납품 정보를 확인해 주세요.")
    values = {}
    for field in (*CONTACT_FIELDS, "date", "memo"):
        value = details.get(field, "")
        if not isinstance(value, str) or len(value) > 500 or value.lstrip().startswith("="):
            raise ValueError("납품 정보에 잘못된 값이 있습니다.")
        values[field] = value.strip()
    if not all(values[field] for field in ("buyer", "receiver", "phone", "address", "manager")):
        raise ValueError("주문자, 수령자, 연락처, 납품장소, 담당자를 확인해 주세요.")
    if values["payment"] not in ("선불", "후불"):
        raise ValueError("운임비용을 확인해 주세요.")
    try:
        values["date"] = date.fromisoformat(values["date"])
    except ValueError:
        raise ValueError("인수증 일자를 확인해 주세요.") from None
    return values


def remember_destination(db, branch, details, actor):
    profile = {k: details[k] for k in CONTACT_FIELDS}
    db.execute("""
        INSERT INTO vendor_order_destinations(branch,details,actor) VALUES(?,?,?)
        ON CONFLICT(branch) DO UPDATE SET details=excluded.details, actor=excluded.actor,
            updated_at=CURRENT_TIMESTAMP
        """, (branch, json.dumps(profile, ensure_ascii=False), actor))


def upload_workbook(items, details):
    # Preserve the supplied upload layout without distributing embedded staff images.
    book = Workbook()
    sheet = book.active
    sheet.title = "소일브릿지 발주서"
    headings = [
        "[(주)소일브릿지(SOILBRIDGE CORP) 상품발주서]", "  <요 청 사 항>",
        " 1. 보내는 사람이 입력되어 있을 경우는 보내는 사람을 변경하여 발송부탁드립니다. (단, 보내는 사람 변경이 불가할 시에는 비고란에 꼭 기입해주시기 바랍니다.)",
        " 2. 택배 발송시에는 택배사와 운송장 번호를, 퀵발송시에는 퀵운임료와 기사님 휴대폰 번호를 꼭 회신 요청드립니다.",
        " 3. 제품의 단종이나 품절시에는 사전 통보와 함께 재입고 시기를 알려주시기를 요청드립니다.",
    ]
    for i, title in enumerate(headings, 1):
        sheet.merge_cells(f"A{i}:H{i}")
        sheet.row_dimensions[i].height = 30
        cell = sheet.cell(i, 1, title)
        cell.font = Font(name="맑은 고딕", bold=True, size=(14 if i == 1 else 10),
                         color="000000" if i == 1 else "FF0000" if i == 2 else "0000FF")
        cell.alignment = Alignment(horizontal="center" if i <= 2 else "left", vertical="center", wrap_text=True)
    sheet.merge_cells("I1:K5")
    sheet.append(["순번", "주문자", "주문자 연락처", "수령자", "수령자 연락처", "제 품 명",
                  "수량", "상  세 주  소", "택배사", "운송장번호", "배송메모(요청사항)"])
    for i, item in enumerate(items, 1):
        sheet.append([i, details["buyer"], details["buyer_phone"], details["receiver"],
                      details["phone"], item["product_name"], item["quantity"], details["address"],
                      None, None, details["memo"]])
    edge = Side(style="thin", color="ADBAC6")
    for col, width in zip("ABCDEFGHIJK", (7, 17, 19, 17, 19, 44, 10, 40, 12, 20, 24)):
        sheet.column_dimensions[col].width = width
    for row in sheet.iter_rows(min_row=6):
        sheet.row_dimensions[row[0].row].height = 25 if row[0].row == 6 else 36
        for cell in row:
            header = cell.row == 6
            if isinstance(cell.value, str):
                cell.data_type = "s"
            cell.font = Font(name="맑은 고딕", size=10, bold=header)
            cell.border = Border(top=edge, bottom=edge, left=edge, right=edge)
            cell.alignment = Alignment(vertical="center", horizontal="center", wrap_text=True)
            if header:
                cell.fill = PatternFill("solid", fgColor="92D050")
            elif cell.column in (3, 5, 10):
                cell.number_format = "@"
    sheet.auto_filter.ref = f"A6:K{sheet.max_row}"
    sheet.print_area = f"A1:K{sheet.max_row}"
    output = BytesIO()
    book.save(output)
    return output.getvalue()


def export(order, validated, details, folder):
    items = []
    for line in order["lines"]:
        item = validated[line["key"]]
        if item["name"].lstrip().startswith("="):
            raise ValueError("상품명에 수식은 사용할 수 없습니다.")
        items.append(dict(product_name=item["name"], pack_quantity=item["pack"],
                          quantity=(item["pack"] or 0) * line["boxes"] + line.get("pieces", 0)))
    branch = order["branch"]
    boxes = sum(line["boxes"] for line in order["lines"])
    pieces = sum(line.get("pieces", 0) for line in order["lines"])
    memo = f"총 {boxes:,}박스" if boxes else f"총 {pieces:,}개"
    if boxes and pieces:
        memo += f" + {pieces:,}개"
    if details["memo"]:
        memo += " / " + details["memo"]
    receipt = generate_vehicle_receipt(
        supplier=details["buyer"], items=items, delivery_place=details["address"],
        manager=details["manager"] + " / " + details["phone"], freight_payment=details["payment"],
        receipt_type="모드니 전용" if order["vendor"] == "모드니" else "일반", request_note=memo,
        output_dir=folder, output_date=details["date"])
    label = f'{branch}_{details["date"]:%Y%m%d}'
    output = folder / f"업체발주_{label}.zip"
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(f"발주모아_{label}.xlsx", upload_workbook(items, details))
        archive.write(receipt, f"차량인수증_{label}.xlsx")
    return output
