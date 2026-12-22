"""CJ dispatch: a reviewed freight class is distinct from a blank Excel cell."""
import json
import re
import unicodedata
from collections import Counter, defaultdict
from io import BytesIO

from openpyxl import load_workbook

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


def preview(orders, products, rules):
    by_code, by_name = pack_indexes(products)
    destinations = [(key(o["receiver"]), key(o["address"])) for o in orders]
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
        pack = found[0] if found and len(found) == 1 else None
        boxes = (quantity + pack - 1) // pack if pack else (1 if quantity == 1 else None)
        group = {f: order[f] for f in ("name", "code", "option", "quantity")}
        group.update(rows=[order["number"]], joint=joint, pack=pack, boxes=boxes,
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
    sheet.auto_filter.ref = f"A1:M{len(orders) + 1}"
    remove_left_borders_for_order_columns(sheet)
    workbook.save(output)
