"""CJ dispatch: a reviewed freight class is distinct from a blank Excel cell."""
import json
import re
import unicodedata
import zipfile
from collections import Counter, defaultdict
from copy import copy
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.utils import get_column_letter

from lotte_order_form_converter import (
    clean_cell, clear_template_body, copy_row_style, header_map, make_order_labels,
    normalize_header, remove_left_borders_for_order_columns,
)

GRADES = ("극소", "소", "중", "대1", "대2")
REQUIRED = ("판매사", "받으시는분", "받으시는분 연락처", "제 품 명", "수 량", "상 세 주 소")


def key(value):
    return normalize_header(unicodedata.normalize("NFKC", clean_cell(value)))


# November dispatches checked against December. Do not generalize across sizes,
# colours, options, or quantities. The CJ report did not contain product codes.
DEFAULTS = {
    (key(name), qty): grade for name, qty, grade in (
        ("노르디쿡 IH 무쇠팬 28cm + 뒤집개", 1, "소"),
        ("[아이제나흐] 스테넬(STENEL-STAINLESS+PANEL) 양면도마", 1, "극소"),
        ("[아이제나흐] 에센 자이언트 팬 / NBA-P15Z", 1, "소"),
        ("[퀸나] 마이 코지 전기 히터 (QNH-1000W,화이트)", 1, "소"),
        ("[황금비율] 악양 매실 액기스 1,000ml", 1, "극소"),
        ("IH 세라비타 스텐냄비 18CM 편수", 1, "극소"),
        ("아이제나흐 에센 스텐 찜솥 28cm", 1, "극소"),
        ("옥슨 스텐찬통 2종 4p 깊은형 1,800ml + 1,800ml", 1, "극소"),
        ("BILLEE 18A 블루 Pro+", 1, "극소"),
        ("BILLEE 18A 블루 Pro+", 2, "극소"),
    )
}


def init(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS cj_freight_rules (
            condition TEXT PRIMARY KEY,
            grade TEXT NOT NULL,
            actor TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS cj_pack_sizes (
            product TEXT PRIMARY KEY,
            pack INTEGER NOT NULL CHECK(pack BETWEEN 1 AND 999999999),
            actor TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)


def pack_key(order):
    code = key(order["code"])
    option = key(order["option"]) or "기본"
    return json.dumps(["code" if code else "name", code or key(order["name"]), option],
                      ensure_ascii=False)


def save_packs(db, groups, changes, actor):
    # Match changes only to products in the checked preview, never to an order
    # quantity, consignee, shipping class or the total of a combined shipment.
    allowed = {group["pack_key"] for group in groups}
    if not isinstance(changes, dict) or not changes or not changes.keys() <= allowed:
        raise ValueError("입수량을 변경할 상품을 다시 확인해 주세요.")
    for pack in changes.values():
        if pack is not None and (type(pack) is not int or not 1 <= pack <= 999999999):
            raise ValueError("입수량은 1 이상 9자리 이하의 정수로 입력해 주세요.")
    for product, pack in changes.items():
        if pack is None:
            db.execute("DELETE FROM cj_pack_sizes WHERE product=?", (product,))
        else:
            db.execute("""
                INSERT INTO cj_pack_sizes(product, pack, actor) VALUES(?, ?, ?)
                ON CONFLICT(product) DO UPDATE SET pack=excluded.pack,
                    actor=excluded.actor, updated_at=CURRENT_TIMESTAMP
            """, (product, pack, actor))


def saved_rules(db):
    return dict(db.execute("SELECT condition, grade FROM cj_freight_rules"))


def save_rules(db, updates, actor):
    db.executemany("""
        INSERT INTO cj_freight_rules(condition, grade, actor) VALUES(?, ?, ?)
        ON CONFLICT(condition) DO UPDATE SET grade=excluded.grade,
            actor=excluded.actor, updated_at=CURRENT_TIMESTAMP
    """, [(condition, grade, actor) for condition, grade in updates.items()])


def read_orders(content):
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        sheet = workbook.worksheets[0]
        sheet.reset_dimensions()
        rows = sheet.iter_rows(values_only=True)
        columns = header_map(list(next(rows, ())))
        for label in REQUIRED:
            if normalize_header(label) not in columns:
                raise ValueError(f"발주모아 원본에서 {label} 열을 찾지 못했습니다.")
        orders = []
        for number, cells in enumerate(rows, 2):
            if not any(clean_cell(v) for v in cells):
                continue

            def read(label):
                index = columns.get(normalize_header(label))
                return clean_cell(cells[index - 1]) if index and index <= len(cells) else ""

            carrier = key(read("택배사**") or read("택배사"))
            if carrier and carrier not in ("cj대한통운", "대한통운", "cj"):
                raise ValueError(f"{number}행은 CJ대한통운 주문이 아닙니다. 택배사를 확인해 주세요.")
            quantity = read("수량")
            if not re.fullmatch(r"[1-9]\d{0,8}|[1-9]\d{0,2}(?:,\d{3}){1,2}", quantity):
                raise ValueError(f"{number}행의 수량을 양의 정수로 입력해 주세요.")
            if not read("제품명") or not read("받으시는분") or not read("상세주소"):
                raise ValueError(f"{number}행의 제품명, 받으시는분, 상세주소를 확인해 주세요.")
            orders.append(dict(
                number=number, vendor=read("판매사"), sender=read("보내는분"),
                sender_phone=read("보내는분연락처"), receiver=read("받으시는분"),
                phone=read("받으시는분 연락처"), address=read("상세주소"),
                name=read("제품명"), code=read("상품코드"), option=read("고객선택옵션"),
                quantity=int(quantity.replace(",", "")), memo=read("배송메모"),
                freight=read("운임"), payment=read("(공백)"),
            ))
        if not orders:
            raise ValueError("발주할 상품이 없습니다.")
        return orders
    finally:
        workbook.close()


def pack_indexes(products):
    by_code, by_name = defaultdict(list), defaultdict(list)
    for item in products:
        amount = clean_cell(item.get("qty"))
        pack = int(amount) if re.fullmatch(r"[1-9]\d{0,8}", amount) else None
        if item.get("code"):
            by_code[key(item["code"])].append(pack)
        if item.get("name"):
            by_name[key(item["name"])].append(pack)
    return by_code, by_name


def condition(group, boxes):
    return json.dumps([key(group["code"]), key(group["name"]), key(group["option"]),
                       group["quantity"], group["pack"], boxes], ensure_ascii=False)


def destination(order):
    return key(order["receiver"]), key(order["address"]).replace(",", "")


def candidates(orders):
    grouped = defaultdict(list)
    for order in orders:
        grouped[destination(order)].append(order)
    result = []
    for members in grouped.values():
        if len(members) == 1 and "합포" not in members[0]["name"]:
            continue
        phones = {re.sub(r"\D", "", o["phone"]) for o in members}
        result.append({
            "receiver": members[0]["receiver"], "address": members[0]["address"],
            "phone_check": len(phones) != 1 or "" in phones,
            "items": [{f: o[f] for f in ("number", "name", "option", "quantity")} for o in members],
        })
    return result


def approved_rows(candidates, selection):
    if not isinstance(selection, list) or any(type(n) is not int for n in selection):
        raise ValueError("합포 승인 내역을 확인해 주세요.")
    approved = set(selection)
    valid = set()
    for candidate in candidates:
        members = {item["number"] for item in candidate["items"]}
        if approved & members:
            if not members <= approved:
                raise ValueError("합포 승인 내역이 일치하지 않습니다.")
            valid.update(members)
    if len(valid) != len(selection):
        raise ValueError("합포 후보가 아닌 행 또는 중복된 행이 있습니다.")
    return approved


def preview(orders, products, rules, packs=None):
    packs = packs or {}
    by_code, by_name = pack_indexes(products)
    destinations = [destination(o) for o in orders]
    counts = Counter(destinations)
    groups = {}
    for order, dest in zip(orders, destinations):
        name, code, option = (key(order[f]) for f in ("name", "code", "option"))
        quantity = order["quantity"]
        joint = counts[dest] > 1 or "합포" in name
        # Only group identical settings for review. Never merge shipping rows.
        identity = (code, name, option, quantity, order["freight"], order["payment"],
                    order["number"] if joint else None)
        if identity in groups:
            groups[identity]["rows"].append(order["number"])
            continue
        found = by_code.get(code) or (by_name.get(name) if option in ("", "기본") else None)
        product = pack_key(order)
        pack = packs.get(product, found[0] if found and len(found) == 1 else None)
        boxes = (quantity + pack - 1) // pack if pack else (1 if quantity == 1 else None)
        group = {f: order[f] for f in ("name", "code", "option", "quantity")}
        group.update(rows=[order["number"]], joint=joint, pack=pack, boxes=boxes,
                     pack_key=product, pack_saved=product in packs,
                     collect=order["payment"] == "착불")
        grade, source = "", "확인 필요"
        if joint:
            source = "합포 확인"
        elif order["freight"]:
            if order["freight"] in GRADES:
                grade, source = order["freight"], "원본"
            else:
                source = "원본 운임 확인"
        elif boxes:
            stored = rules.get(condition(group, boxes))
            if stored in GRADES:
                grade, source = stored, "저장 기준"
            elif boxes == 1 and option in ("", "기본") and (name, quantity) in DEFAULTS:
                grade, source = DEFAULTS[name, quantity], "자동"
        group.update(grade=grade, source=source)
        groups[identity] = group
    return list(groups.values())


def reviewed(groups, choices, *, admin):
    if not isinstance(choices, list) or len(choices) != len(groups):
        raise ValueError("발주서를 다시 확인해 주세요.")
    settings, updates = {}, {}
    for group, choice in zip(groups, choices):
        if not isinstance(choice, dict) or choice.get("rows") != group["rows"] or choice.get("pack") != group["pack"]:
            raise ValueError("주문 또는 입수량이 변경됐습니다. 파일을 다시 선택해 주세요.")
        grade, boxes = choice.get("grade"), choice.get("boxes")
        if grade not in GRADES:
            raise ValueError(f'{group["rows"][0]}행의 운임 등급을 선택해 주세요.')
        if type(boxes) is not int or not 1 <= boxes <= 999999:
            raise ValueError(f'{group["rows"][0]}행의 택배수량을 확인해 주세요.')
        if choice.get("remember"):
            if not admin or group["joint"] or boxes != group["boxes"]:
                raise ValueError("관리자만 기본 포장 조건의 운임 기준을 저장할 수 있습니다.")
            rule = condition(group, boxes)
            if updates.setdefault(rule, grade) != grade:
                raise ValueError("같은 조건에 서로 다른 운임을 저장할 수 없습니다.")
        for number in group["rows"]:
            settings[number] = (boxes, grade, choice.get("collect") is True, group["pack"])
    return settings, updates


def description(order, boxes, pack):
    name, quantity = order["name"], order["quantity"]
    if re.search(r"-\s*(총\s*)?수량\s*[\d,]+\s*개", name):
        return name
    if boxes == 1:
        suffix = " (1박스)" if quantity == pack and quantity > 1 else ""
        return f"{name} - 수량 {quantity}개{suffix}"
    label = f"{boxes}박스"
    if pack and quantity % pack and boxes == (quantity + pack - 1) // pack:
        label = f"{quantity // pack}박스+{quantity % pack}개"
    return f"{name} - 총 수량 {quantity}개 ({label})"


def export(orders, settings, template, output):
    workbook = load_workbook(template)
    sheet = workbook.worksheets[0]
    if sheet["L1"].value != "운임" or sheet["I1"].value != "택배수량":
        raise ValueError("발주서의 택배수량 및 운임 열을 확인해 주세요.")
    clear_template_body(sheet)
    labels = make_order_labels([o["vendor"] for o in orders])
    for seq, (order, label) in enumerate(zip(orders, labels), 1):
        boxes, grade, collect, pack = settings[order["number"]]
        if grade not in GRADES:
            raise ValueError("운임 등급이 지정되지 않았습니다.")
        # CJ registers a genuinely empty L cell as the smallest size.
        values = (seq, None, label, order["sender"], order["sender_phone"],
                  order["receiver"], order["phone"], description(order, boxes, pack),
                  boxes, order["address"], "착불" if collect else None,
                  None if grade == "극소" else grade, order["memo"])
        copy_row_style(sheet, 2, seq + 1, 13)
        for column, value in enumerate(values, 1):
            cell = sheet.cell(seq + 1, column)
            cell.value = value
            if isinstance(value, str):
                cell.data_type = "s"
    # Remove unused formatted template rows, including for a header-only part.
    if sheet.max_row > len(orders) + 1:
        sheet.delete_rows(len(orders) + 2, sheet.max_row - len(orders) - 1)
    sheet.auto_filter.ref = f"A1:M{len(orders) + 1}"
    remove_left_borders_for_order_columns(sheet)
    workbook.save(output)


def export_split(content, orders, approved, settings, template, output):
    # Build clean source sheets from the requested rows only. Do not include other
    # worksheets, macros, or data left behind under an Excel filter.
    original = load_workbook(BytesIO(content), data_only=True)
    source = original.worksheets[0]
    try:
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            for joint, label in ((False, "일반"), (True, "합포")):
                items = [o for o in orders if (o["number"] in approved) == joint]
                book = Workbook()
                sheet = book.active
                sheet.title = source.title
                sheet.freeze_panes = source.freeze_panes
                for letter, dimension in source.column_dimensions.items():
                    sheet.column_dimensions[letter].width = dimension.width
                styles = {}
                columns = source.max_column
                for dest, src in enumerate([1] + [o["number"] for o in items], 1):
                    for column in range(1, columns + 1):
                        cell = source.cell(src, column)
                        new = sheet.cell(dest, cell.column, cell.value)
                        if isinstance(cell.value, str):
                            new.data_type = "s"
                        if cell.has_style:
                            if cell.style_id in styles:
                                new._style = copy(styles[cell.style_id])
                                continue
                            new.font = copy(cell.font)
                            new.fill = copy(cell.fill)
                            new.alignment = copy(cell.alignment)
                            new.border = copy(cell.border)
                            new.number_format = cell.number_format
                            styles[cell.style_id] = new._style
                sheet.auto_filter.ref = f"A1:{get_column_letter(columns)}{len(items) + 1}"
                original_data = BytesIO()
                book.save(original_data)
                archive.writestr(f"발주모아 {label}.xlsx", original_data.getvalue())
                cj_data = BytesIO()
                export(items, settings, template, cj_data)
                archive.writestr(f"CJ대한통운_발주서 {label}.xlsx", cj_data.getvalue())
    finally:
        original.close()
