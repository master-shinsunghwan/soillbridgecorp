"""Read Baljumoa export layouts in memory. Never return delivery or contact fields."""
from collections import Counter
from datetime import date, datetime
from io import BytesIO
import re
import zipfile

from openpyxl import load_workbook

from workhub_erp import Invalid

MAX_UPLOAD = 8 * 1024 * 1024
MAX_EXPANDED = 40 * 1024 * 1024
MAX_ROWS = 15000
PRICE = {"판매사", "상품코드", "주문번호", "주문상품고유번호", "주문수량", "매입단가", "매입가", "매출단가", "매출가"}
ORDER = {"매입거래처", "매출거래처", "거래구분", "주문일", "출고일", "수량", "상품코드", "주문번호", "주문상품고유번호"}
DETAIL = {"발생구분", "주문일시", "주문번호", "고유번호", "수량", "상품가격", "배송비", "합계"}
GROUP = {"발생구분", "단가", "수량", "상품합계", "배송비", "추가배송비", "총합계"}


def string(value):
    if value is None:
        return ""
    if isinstance(value, (float, int)) and (abs(value) >= 10**15 or int(value) != value):
        raise Invalid("긴 번호는 엑셀에서 텍스트 형식으로 지정하세요.")
    s = str(int(value) if isinstance(value, float) else value).strip()
    if len(s) > 180 or s.startswith("="):
        raise Invalid("계산식 또는 긴 값이 있습니다. 값으로 저장한 원본을 확인하세요.")
    return s


def integer(value, row):
    s = string(value)
    if not re.fullmatch(r"-?(?:\d+|\d{1,3}(?:,\d{3})+)", s) or len(s) > 20:
        raise Invalid(f"{row}행 수량·금액에 빈칸이나 정수가 아닌 값이 있습니다.")
    n = int(s.replace(",", ""))
    if abs(n) > 999_999_999_999:
        raise Invalid(f"{row}행 금액 범위를 확인하세요.")
    return n


def iso(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()[:10]
    raw = string(value).split(" ")[0].replace(".", "-").replace("/", "-")
    try:
        return date.fromisoformat(raw).isoformat()
    except ValueError:
        return ""


def records(rows, start, required):
    headers = [str(v or "").strip() for v in rows[start]]
    if any(headers.count(name) != 1 for name in required):
        raise Invalid("필수 열이 없거나 중복됩니다. 발주모아 원본 양식을 확인하세요.")
    positions = {name: headers.index(name) for name in required}
    for index, values in enumerate(rows[start+1:], start+2):
        if any(v not in ("", None) for v in values):
            yield index, {k: values[i] if i < len(values) else None for k, i in positions.items()}


def orders(rows, prices):
    items = []
    order_keys = ORDER | ({"장부입력확인"} if "장부입력확인" in rows[0] else set())
    order_keys.update({"합포", "합포여부"}.intersection(rows[0]))
    for i, r in records(rows, 0, PRICE if prices else order_keys):
        item = dict(row=i, uid=string(r["주문상품고유번호"]), order=string(r["주문번호"]),
                    sku=string(r["상품코드"]), qty=integer(r["주문수량" if prices else "수량"], i), issues=[])
        if not all((item["uid"], item["sku"], item["order"])) or not 0 < item["qty"] < 10**8:
            item["issues"].append("식별값 또는 수량 확인")
        if prices:
            item["seller"] = string(r["판매사"])
            for key, name in (("sale", "매출"), ("purchase", "매입")):
                unit, total = integer(r[name+"단가"], i), integer(r[name+"가"], i)
                item[key] = {"price": unit, "amount": total, "ok": unit > 0 and unit*item["qty"] == total}
        else:
            item.update(saleName=string(r["매출거래처"]), purchaseName=string(r["매입거래처"]),
                        trade=string(r["거래구분"]), ordered=iso(r["주문일"]), shipped=iso(r["출고일"]))
            if any(string(r.get(k)).upper() not in ("", "N", "NO", "0", "개별", "미합포")
                   for k in ("합포", "합포여부")):
                item["combined"] = True
            if string(r["출고일"]) and not item["shipped"]:
                item["invalidShipDate"] = True
            if string(r.get("장부입력확인")).upper() not in ("", "N", "NO", "0", "미입력", "미등록"):
                item["issues"].append("장부입력확인 표시 · 기존 기장 확인")
            if any(word in item["trade"] for word in ("반품","취소","교환","환불")):
                item["issues"].append("반품·취소·교환은 원전표에서 처리")
        items.append(item)
    counts = Counter(r["uid"] for r in items)
    for item in items:
        if counts[item["uid"]] > 1:
            item["issues"].append("주문상품고유번호 중복")
    if not items:
        raise Invalid("주문 항목이 없습니다.")
    return {"type": "prices" if prices else "orders", "items": items}


def settlement(sheets):
    front, detail, grouped = sheets
    info = next((r for r in front[:9] if len(r) >= 4 and r[0] == "정산기간" and r[2] in ("판매사","공급사")), None)
    if not info:
        raise Invalid("정산기간과 판매사·공급사 구분을 확인하세요.")
    period = string(info[1]).split("~")
    if len(period) != 2 or not all(map(iso, period)) or iso(period[0]) > iso(period[1]):
        raise Invalid("정산기간을 확인하세요.")
    category = "매출" if info[2] == "판매사" else "매입"
    header = front[9]
    if tuple(header[:10:2]) != ("상품금액","배송비","추가배송비","배송비합계","총 정산금액"):
        raise Invalid("정산요약 10행을 확인하세요.")
    goods, freight, extra, shipping, total = [integer(header[i], 10) for i in range(1,10,2)]
    flags, items, sums = [], [], Counter()
    for i, r in records(detail, 1, DETAIL):
        event = string(r["발생구분"])
        item = dict(row=i, event=event, uid=string(r["고유번호"]), order=string(r["주문번호"]),
                    ordered=iso(r["주문일시"]), qty=integer(r["수량"], i), goods=integer(r["상품가격"], i),
                    shipping=integer(r["배송비"], i), total=integer(r["합계"], i), issues=[])
        if item["goods"] + item["shipping"] != item["total"]:
            item["issues"].append("상품금액과 배송비 합계 오류")
        if event not in (category, "반품/취소") or not item["uid"] or not item["order"]:
            item["issues"].append("수기·기타 또는 식별값 없음")
        elif not item["qty"] or (event == "반품/취소") != (item["qty"] < 0) or item["goods"]*item["qty"] < 0:
            item["issues"].append("수량·금액 부호 확인")
        items.append(item)
    counts = Counter((r["event"],r["uid"]) for r in items if r["uid"])
    for item in items:
        if counts[item["event"],item["uid"]] > 1:
            item["issues"].append("동일 구분·고유번호 중복 후보")
    for i, r in records(grouped, 1, GROUP):
        qty, unit, sub, ship, more, grand = [integer(r[k], i) for k in
            ("수량","단가","상품합계","배송비","추가배송비","총합계")]
        if sub+ship+more != grand or (string(r["발생구분"]) in (category, "반품/취소") and qty*unit != sub):
            flags.append(f"상품별 {i}행 단가·합계 확인")
        sums.update(dict(goods=sub,shipping=ship+more,total=grand,
                         qty=qty if string(r["발생구분"]) in (category,"반품/취소") else 0,rows=1))
    if not items or not sums["rows"]:
        raise Invalid("정산 상세 또는 상품별 집계가 비어 있습니다.")
    if freight+extra != shipping or goods+shipping != total:
        flags.append("정산요약 계산 확인")
    for key, label, expected in (("goods","상품금액",goods),("shipping","배송비",shipping),
                                 ("total","총액",total),("qty","수량",sums["qty"])):
        if sums[key] != expected or sum(r[key] for r in items if key!="qty" or r["event"] in (category,"반품/취소")) != expected:
            flags.append("요약·상세·상품별 "+label+" 차이")
    return dict(type="settlement", side="sale" if category=="매출" else "purchase",
                party=string(info[3]), start=iso(period[0]), end=iso(period[1]),
                goods=goods, shipping=shipping, total=total, items=items, issues=flags)


def parse_upload(raw):
    """No extraction to disk, no formulas or links, bounded work per request."""
    available = MAX_EXPANDED
    left = MAX_ROWS
    results = []

    def visit(content, nested=False):
        nonlocal available, left
        with zipfile.ZipFile(BytesIO(content)) as z:
            files = [f for f in z.infolist() if not f.is_dir()]
            names = {f.filename for f in files}
            available -= sum(f.file_size for f in files)
            if available < 0 or len(files) > 400 or len(names) != len(files):
                raise Invalid("압축 해제 크기 또는 중복 파일을 확인하세요.")
            if "xl/workbook.xml" not in names:
                if nested or not 1 <= len(files) <= 20 or not all(f.filename.lower().endswith(".xlsx") for f in files):
                    raise Invalid("XLSX 또는 XLSX만 담긴 일괄 정산 ZIP을 선택하세요.")
                for f in files:
                    visit(z.read(f), True)
                return
            if any(n.lower().endswith(".bin") or n.startswith("xl/externalLinks/") for n in names):
                raise Invalid("매크로·외부 참조가 포함된 파일입니다.")
            for f in files:
                if f.filename.endswith((".xml", ".rels")):
                    xml = z.read(f)
                    if b"<!DOCTYPE" in xml or b"<!ENTITY" in xml or b"\x00" in xml:
                        raise Invalid("지원하지 않는 XML 형식입니다.")
        book = load_workbook(BytesIO(content), read_only=True, data_only=False, keep_links=False)
        try:
            if len(book.worksheets) not in (1,3):
                raise Invalid("지원하는 주문·단가 또는 3시트 정산서 양식이 아닙니다.")
            sheets = []
            for ws in book.worksheets:
                if ws.sheet_state != "visible" or (ws.max_column or 0)>60:
                    raise Invalid("숨김 시트 또는 열 범위를 확인하세요.")
                ws.reset_dimensions()
                rows = []
                for row in ws.iter_rows(max_col=60, values_only=True):
                    left -= 1
                    if left < 0:
                        raise Invalid("한 번에 총 15,000행까지 검사할 수 있습니다.")
                    rows.append(row)
                if len(rows)<2:
                    raise Invalid("시트에 상세 행이 없습니다.")
                sheets.append(rows)
            if len(sheets)==3 and len(sheets[0])>=10:
                results.append(settlement(sheets))
            elif len(sheets)==1:
                results.append(orders(sheets[0], "매입단가" in sheets[0][0]))
            else:
                raise Invalid("정산요약이 없습니다.")
        finally:
            book.close()

    if not raw or len(raw)>MAX_UPLOAD:
        raise Invalid("파일 크기는 8MB 이하여야 합니다.")
    try:
        visit(raw)
    except Invalid:
        raise
    except Exception:
        raise Invalid("엑셀을 열 수 없습니다. 암호·손상 여부와 원본 형식을 확인하세요.") from None
    return results
