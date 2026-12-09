import json
from collections import Counter, defaultdict
from datetime import date
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from uuid import uuid4

from openpyxl import load_workbook

SELLER = "토스(도착보장)"
ORDER_FIELDS = ("주문일시 주문번호 주문상품번호 주문상태 택배사 송장번호 배송속성 상품명 옵션명 주문건수 물류사 구매자명 수령인명 배송지 주문요청사항 취소일시 주문금액".split()
                + ["구매자 연락처", "수령인 연락처"])


def read_orders(content):
    try:
        with ZipFile(BytesIO(content)) as archive:
            if sum(f.file_size for f in archive.infolist()) > 128*1024*1024:
                raise ValueError("압축 해제 크기가 너무 큽니다.")
        book = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except (BadZipFile, KeyError) as exc:
        raise ValueError("토스 전체주문조회 엑셀 파일을 확인해주세요.") from exc
    try:
        if "주문내역" not in book.sheetnames:
            raise ValueError("주문내역 시트가 없습니다.")
        rows = enumerate(book["주문내역"].values, 1)
        header = next((row for _, row in rows if "주문상품번호" in row), ())
        missing = set(ORDER_FIELDS) - set(header)
        if missing:
            raise ValueError("누락된 열: " + ", ".join(sorted(missing)))
        result, excluded = [], 0
        for n, values in rows:
            r = dict(zip(header, values))
            if not any(values) or r["주문상품번호"] == "수정 불가":
                continue
            if r["배송속성"] != "도착보장":
                excluded += 1
                continue
            if r["주문상태"] == "결제취소" and not r["취소일시"]:
                excluded += 1
                continue
            try:
                for key in ("주문상품번호","주문번호"):
                    r[key] = str(r[key] or "").strip()
                    if not r[key]:
                        raise ValueError(key)
                day = date.fromisoformat(str(r["주문일시"])[:10]).isoformat()
                for key in ("주문금액","주문건수"):
                    r[key] = int(str(r[key]).replace(",",""))
                    if r[key] < 0:
                        raise ValueError(key)
            except (ValueError, TypeError) as exc:
                raise ValueError(f"{n}행: 주문번호, 주문상품번호, 주문일시, 주문건수, 주문금액을 확인해주세요.") from exc
            result.append((day, {k:r[k] for k in ORDER_FIELDS}))
        return result, excluded
    finally:
        book.close()


def import_orders(c, parsed, apply, now, username):
    rows, excluded = parsed
    counts = Counter(new=0, duplicate=0, held=0, changed=0, excluded=excluded)
    delta = defaultdict(lambda: [0,0])
    seen = {}
    # Plan each key once, giving a cancellation in the same workbook precedence.
    for day,r in rows:
        key = r["주문상품번호"]
        if key in seen:
            prior_day, prior = seen[key]
            if (day,r["주문번호"],r["주문금액"],r["주문건수"]) != (prior_day,prior["주문번호"],prior["주문금액"],prior["주문건수"]):
                raise ValueError(f"주문상품번호 {key}: 파일 안의 주문 정보가 서로 다릅니다.")
            counts["duplicate"] += 1
            if not r["취소일시"]:
                continue
        seen[key] = (day,r)
    with c:
        c.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        for key,(day,r) in seen.items():
            old = c.execute("SELECT * FROM toss_arrival_orders WHERE order_item_id=?", (key,)).fetchone()
            held = bool(r["취소일시"])
            if old:
                if old["sales_hold"] or not held:
                    counts["duplicate"] += 1
                    continue
                saved = json.loads(old["details_json"])
                day = old["order_day"]
                delta[day][0] -= old["order_amount"]
                delta[day][1] -= int(saved["주문건수"])
                saved.update(취소일시=r["취소일시"], 주문상태=r["주문상태"])
                if apply:
                    c.execute("UPDATE toss_arrival_orders SET sales_hold=1,details_json=? WHERE order_item_id=?",
                              (json.dumps(saved,ensure_ascii=False,default=str), key))
                counts["changed"] += 1
                continue
            if r["주문상태"] == "결제취소":
                counts["excluded"] += 1
                continue
            counts["new"] += 1
            if held:
                counts["held"] += 1
            else:
                delta[day][0] += r["주문금액"]
                delta[day][1] += r["주문건수"]
            if apply:
                c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                          (key,r["주문번호"],day,int(held),r["주문금액"],json.dumps(r, ensure_ascii=False,default=str)))
        if apply:
            for day,(amount,qty) in delta.items():
                if not amount and not qty:
                    continue
                uid = c.execute("""INSERT INTO sales_report_uploads
                    (stored_name,original_name,uploaded_at,uploaded_by,report_type,report_date,period,source_kind)
                    VALUES (?,?,?,?,'arrival_sale',?,?,'toss_arrival')""",
                    ("arrival_"+uuid4().hex,SELLER+" "+day,now,username,day,day[:7])).lastrowid
                c.execute("""INSERT INTO sales_report_seller_rows (period,report_date,file_id,seller_name,
                    quantity,sales_amount,sales_total,profit_quantity_sales,profit_sales_amount)
                    VALUES (?,?,?,?,?,?,?,?,?)""",(day[:7],day,uid,SELLER,qty,amount,amount,qty,amount))
    return dict(counts, amount=sum(v[0] for v in delta.values()), days={k:v[0] for k,v in sorted(delta.items())})


def init(connection):
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_orders (
        order_item_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_day TEXT NOT NULL,
        sales_hold INTEGER NOT NULL, order_amount INTEGER NOT NULL, details_json TEXT NOT NULL)""")
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_cases (
        id INTEGER PRIMARY KEY, order_item_id TEXT NOT NULL UNIQUE REFERENCES toss_arrival_orders,
        created_at TEXT NOT NULL, created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT '접수',
        note TEXT NOT NULL DEFAULT '')""")


def listing(c, cases, query, day, page):
    join = 'JOIN' if cases else 'LEFT JOIN'
    source = f' FROM toss_arrival_orders o {join} toss_arrival_cases s ON s.order_item_id=o.order_item_id'
    predicates, args = [], []
    if day:
        predicates.append('o.order_day=?')
        args.append(day)
    if query:
        predicates.append('(instr(o.details_json,?)>0 OR instr(o.order_item_id,?)>0)')
        args.extend([query, query])
    if predicates:
        source += ' WHERE ' + ' AND '.join(predicates)
    total = c.execute('SELECT COUNT(*)' + source, args).fetchone()[0]
    page = max(1, min(page, (total+49)//50))
    order = 's.id DESC' if cases else 'o.order_day DESC,o.order_item_id DESC'
    rows = c.execute('SELECT o.*,s.id AS case_id,s.status,s.note,s.created_at,s.created_by' + source
                     + ' ORDER BY ' + order + ' LIMIT 50 OFFSET ?', [*args, 50*(page-1)])
    result = []
    for row in rows:
        item = dict(row)
        item['details'] = json.loads(item.pop('details_json'))
        result.append(item)
    return dict(rows=result, total=total, page=page)


def receive(c, item, user, now):
    if not c.execute('SELECT 1 FROM toss_arrival_orders WHERE order_item_id=?', (item,)).fetchone():
        raise ValueError('해당 도착보장 주문이 없습니다.')
    c.execute("""INSERT INTO toss_arrival_cases (order_item_id,created_by,created_at) VALUES (?,?,?)
        ON CONFLICT(order_item_id) DO NOTHING""", (item, user, now))
    return c.execute('SELECT id FROM toss_arrival_cases WHERE order_item_id=?', (item,)).fetchone()[0]


def update(c, item, status, note):
    if status not in ('접수','처리중','완료') or not isinstance(note, str) or len(note)>4000:
        raise ValueError('상태와 처리내용을 확인해주세요. (최대 4,000자)')
    if not c.execute('UPDATE toss_arrival_cases SET status=?,note=? WHERE order_item_id=?',
                     (status,note,item)).rowcount:
        raise ValueError('접수된 도착보장 CS가 없습니다.')
