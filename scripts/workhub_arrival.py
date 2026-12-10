import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from uuid import uuid4

from openpyxl import load_workbook

SELLER = "토스(도착보장)"
FINAL_CS_STATUSES = ("완료", "전체 처리완료")
CS_EXTRA = ("CS유형","재발송운송장번호","회수운송장번호","완료일","매입거래처")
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
    products = defaultdict(lambda: [0,0])
    def record(day, row, amount, qty, sign):
        delta[day][0] += sign * amount
        delta[day][1] += sign * qty
        price = Fraction(amount, qty) if qty else None
        key = (day, str(row.get("상품명") or "상품명 미입력"), str(row.get("옵션명") or ""), sign, price)
        products[key][0] += sign * qty
        products[key][1] += sign * amount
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
                if c.execute("SELECT 1 FROM arrival_removed WHERE item=?", (key,)).fetchone():
                    counts["duplicate"] += 1
                    continue
                if old["sales_hold"] or not held:
                    counts["duplicate"] += 1
                    continue
                saved = json.loads(old["details_json"])
                day = old["order_day"]
                record(day,saved,old["order_amount"],int(saved["주문건수"]),-1)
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
                record(day,r,r["주문금액"],r["주문건수"],1)
            if apply:
                c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                          (key,r["주문번호"],day,int(held),r["주문금액"],json.dumps(r, ensure_ascii=False,default=str)))
        if apply:
            for day,(amount,qty) in delta.items():
                if not amount and not qty:
                    sync_products(c,day)
                    continue
                uid = c.execute("""INSERT INTO sales_report_uploads
                    (stored_name,original_name,uploaded_at,uploaded_by,report_type,report_date,period,source_kind)
                    VALUES (?,?,?,?,'arrival_sale',?,?,'toss_arrival')""",
                    ("arrival_"+uuid4().hex,SELLER+" "+day,now,username,day,day[:7])).lastrowid
                write_seller(c,day,uid,qty,amount)
                sync_products(c,day)
    lines = [dict(day=day, product=name, option=option, kind="판매" if sign==1 else "취소",
                  quantity=qty, unit_price=float(price) if price is not None else None, amount=amount)
             for (day,name,option,sign,price),(qty,amount) in products.items()]
    lines.sort(key=lambda r:(r["day"],r["product"],r["option"],r["kind"],r["unit_price"] or 0))
    return dict(counts, amount=sum(v[0] for v in delta.values()), days={k:v[0] for k,v in sorted(delta.items())}, products=lines)


def write_seller(c,day,uid,qty,amount):
    c.execute("""INSERT INTO sales_report_seller_rows(period,report_date,file_id,seller_name,
        quantity,sales_amount,sales_total,profit_quantity_sales,profit_sales_amount,sales_margin,
        profit_sales_margin,profit_margin,margin_rate)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (day[:7],day,uid,SELLER,qty,amount,amount,qty,amount,amount,amount,amount,100 if amount else 0))


def backfill_margin(c):
    ids="SELECT id FROM sales_report_uploads WHERE source_kind='toss_arrival'"
    for table in ("sales_report_seller_rows","sales_report_product_rows"):
        seller=table=="sales_report_seller_rows"
        c.execute(f"""UPDATE {table} SET sales_margin=sales_amount,profit_margin=profit_sales_amount,
            margin_rate=CASE WHEN profit_sales_amount=0 THEN 0 ELSE 100 END
            {',profit_sales_margin=profit_sales_amount' if seller else ''}
            WHERE file_id IN ({ids}) {'AND seller_name=?' if seller else ''}""",(SELLER,) if seller else ())


def sync_products(c, day):
    uid=c.execute("SELECT min(id) FROM sales_report_uploads WHERE source_kind='toss_arrival' AND report_date=?",(day,)).fetchone()[0]
    if uid is None:
        return
    c.execute("""DELETE FROM sales_report_product_rows WHERE report_date=? AND file_id IN
                 (SELECT id FROM sales_report_uploads WHERE source_kind='toss_arrival')""",(day,))
    c.execute("""INSERT INTO sales_report_product_rows(period,report_date,file_id,product_name,quantity,
                 sales_amount,sales_total,profit_quantity_sales,profit_sales_amount,sales_margin,profit_margin,margin_rate)
                 SELECT ?,?,?,coalesce(nullif(trim(json_extract(details_json,'$.상품명')),''),'상품명 미입력'),
                 sum(cast(json_extract(details_json,'$.주문건수') as integer)),sum(order_amount),sum(order_amount),
                 sum(cast(json_extract(details_json,'$.주문건수') as integer)),sum(order_amount),
                 sum(order_amount),sum(order_amount),case when sum(order_amount)=0 then 0 else 100 end
                 FROM toss_arrival_orders WHERE order_day=? AND sales_hold=0
                 AND order_item_id NOT IN (SELECT item FROM arrival_removed) GROUP BY 4""",(day[:7],day,uid,day))


def init(connection):
    connection.execute("CREATE TABLE IF NOT EXISTS arrival_case_extra(item TEXT PRIMARY KEY, details TEXT NOT NULL)")
    connection.execute("CREATE TABLE IF NOT EXISTS arrival_removed(item TEXT PRIMARY KEY,removed_at TEXT NOT NULL)")
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_orders (
        order_item_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_day TEXT NOT NULL,
        sales_hold INTEGER NOT NULL, order_amount INTEGER NOT NULL, details_json TEXT NOT NULL)""")
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_cases (
        id INTEGER PRIMARY KEY, order_item_id TEXT NOT NULL UNIQUE REFERENCES toss_arrival_orders,
        created_at TEXT NOT NULL, created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT '접수',
        note TEXT NOT NULL DEFAULT '')""")


def column_expression(name, cases, exact=False):
    columns = {"주문일":"o.order_day", "주문금액":"o.order_amount",
               "매출 상태":"CASE WHEN o.sales_hold=1 THEN '보류' ELSE '' END"}
    if cases:
        columns.update({"처리상태":"s.status", "처리내용":"s.note",
                        "날짜":"""CASE WHEN s.status IN ('완료','전체 처리완료')
                            AND coalesce(json_extract(e.details,'$."완료일"'),'')!=''
                            THEN substr(json_extract(e.details,'$."완료일"'),1,10)
                            ELSE substr(s.created_at,1,10) END""",
                        "접수일시":"substr(s.created_at,1,10)" if exact else "s.created_at",
                        "접수자":"s.created_by", "매출거래처":"'"+SELLER+"'"})
    if name in columns:
        return columns[name]
    if cases and name in CS_EXTRA:
        return "json_extract(e.details,'$.\"" + name + "\"')"
    if name in ORDER_FIELDS:
        return "json_extract(o.details_json,'$.\"" + name + "\"')"
    return None


def listing_source(cases, query, day, period, filters):
    join = 'JOIN' if cases else 'LEFT JOIN'
    source = f' FROM toss_arrival_orders o {join} toss_arrival_cases s ON s.order_item_id=o.order_item_id'
    source += ' LEFT JOIN arrival_case_extra e ON e.item=o.order_item_id'
    predicates, args = ([] if cases else ["o.order_item_id NOT IN (SELECT item FROM arrival_removed)"]), []
    if period:
        predicates.append('substr(o.order_day,1,?)=?')
        args.extend([len(period),period])
    for name,value in (filters or {}).items():
        if not value:
            continue
        exact = isinstance(value, list)
        expr = column_expression(name, cases, exact)
        if expr is None:
            continue
        if exact:
            if len(value)>220:
                raise ValueError("선택한 필터 값이 너무 많습니다.")
            predicates.append("coalesce(CAST("+expr+" AS TEXT),'') IN ("+','.join('?' for _ in value)+")")
            args.extend(str(v) for v in value)
        else:
            predicates.append(expr+"=?" if name in ("처리상태","CS유형") else "instr(CAST("+expr+" AS TEXT),?)>0")
            args.append(str(value))
    if day:
        predicates.append('o.order_day=?')
        args.append(day)
    if query:
        search = ['instr(o.details_json,?)>0','instr(o.order_item_id,?)>0']
        args.extend([query,query])
        if cases:
            search.extend(['instr(s.note,?)>0','instr(?,?)>0',
                'EXISTS(SELECT 1 FROM arrival_case_extra WHERE item=o.order_item_id AND instr(details,?)>0)'])
            args.extend([query,SELLER,query,query])
        predicates.append('('+' OR '.join(search)+')')
    if predicates:
        source += ' WHERE ' + ' AND '.join(predicates)
    return source, args


def filter_options(c, cases, field, query="", day="", period="", filters=None, search=""):
    expr = column_expression(field, cases, exact=True)
    if expr is None:
        raise ValueError("선택할 필터 항목을 확인해주세요.")
    source, args = listing_source(cases, query, day, period, {k:v for k,v in (filters or {}).items() if k!=field})
    # Group before limiting so candidates include rows beyond the current page.
    sql = "SELECT coalesce(CAST("+expr+" AS TEXT),'') AS value,COUNT(*) AS count"+source+" GROUP BY value"
    rows = c.execute("SELECT * FROM ("+sql+") WHERE instr(lower(value),lower(?))>0 ORDER BY value LIMIT 220", [*args,search])
    return {"options":[dict(row) for row in rows]}


def listing(c, cases, query, day, page, size=50, period="", filters=None):
    size = size if size in (50,100,500,1000,2000,5000) else 500
    source, args = listing_source(cases, query, day, period, filters)
    total = c.execute('SELECT COUNT(*)' + source, args).fetchone()[0]
    page = max(1, min(page, (total+size-1)//size))
    order = 's.id DESC' if cases else 'o.order_day DESC,o.order_item_id DESC'
    rows = c.execute('SELECT o.*,s.id AS case_id,s.status,s.note,s.created_at,s.created_by,(SELECT details FROM arrival_case_extra WHERE item=o.order_item_id) AS extra,'
                     + column_expression("날짜",True) + ' AS display_date' + source
                     + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?', [*args, size, size*(page-1)])
    result = []
    for row in rows:
        item = dict(row)
        item['details'] = json.loads(item.pop('details_json'))
        item['extra'] = json.loads(item.get('extra') or '{}')
        result.append(item)
    return dict(rows=result, total=total, page=page)


def receive(c, item, user, now):
    if not c.execute('SELECT 1 FROM toss_arrival_orders WHERE order_item_id=?', (item,)).fetchone():
        raise ValueError('해당 도착보장 주문이 없습니다.')
    c.execute("""INSERT INTO toss_arrival_cases (order_item_id,created_by,created_at) VALUES (?,?,?)
        ON CONFLICT(order_item_id) DO NOTHING""", (item, user, now))
    return c.execute('SELECT id FROM toss_arrival_cases WHERE order_item_id=?', (item,)).fetchone()[0]


EDIT_FIELDS = set(ORDER_FIELDS) - {"주문일시","주문번호","주문상품번호","배송속성","주문상태","취소일시","주문금액","주문건수"}


def manage(c, payload, username, now):
    op = payload["op"]
    cases = payload.get("ledger") == "cases"
    keys = list(dict.fromkeys(payload.get("keys", [])))
    if op == "create" and not cases:
        r = {k:str(payload.get("record", {}).get(k,"")).strip() for k in ORDER_FIELDS}
        day = date.fromisoformat(r["주문일시"]).isoformat()
        r.update(배송속성="도착보장",주문상태="주문완료")
        for k in ("주문건수","주문금액"):
            r[k] = int(r[k])
        if not all(r[k] for k in ("주문번호","주문상품번호","상품명")) or r["주문건수"]<1 or r["주문금액"]<0:
            raise ValueError("주문번호, 주문상품번호, 상품명, 수량 및 금액을 확인해주세요.")
        result = import_orders(c,([(day,r)],0),True,now,username)
        if not result["new"]:
            raise ValueError("이미 등록된 주문상품번호입니다.")
        return
    if not keys or len(keys)>5000:
        raise ValueError("대상 행을 선택해주세요.")
    with c:
        c.execute("BEGIN IMMEDIATE")
        for key in keys:
            r = c.execute("SELECT * FROM toss_arrival_orders WHERE order_item_id=?", (key,)).fetchone()
            if not r:
                raise ValueError("도착보장 주문이 없습니다.")
            if op=="create" and cases:
                receive(c,key,username,now)
            elif op=="delete" and cases:
                c.execute("DELETE FROM arrival_case_extra WHERE item=?", (key,))
                c.execute("DELETE FROM toss_arrival_cases WHERE order_item_id=?", (key,))
            elif op=="delete":
                if not c.execute("INSERT OR IGNORE INTO arrival_removed VALUES (?,?)",(key,now)).rowcount:
                    continue
                if not r["sales_hold"]:
                    day=r["order_day"]
                    qty=-int(json.loads(r["details_json"])["주문건수"])
                    amount=-r["order_amount"]
                    uid=c.execute("""INSERT INTO sales_report_uploads(stored_name,original_name,uploaded_at,uploaded_by,
                        report_type,report_date,period,source_kind) VALUES(?,?,?,?,'arrival_sale',?,?,'toss_arrival')""",
                        ("arrival_"+uuid4().hex, SELLER+" 주문삭제",now,username,day,day[:7])).lastrowid
                    write_seller(c,day,uid,qty,amount)
                    sync_products(c,day)
            elif op=="edit":
                changes=payload["changes"][key]
                if cases:
                    old=c.execute("SELECT * FROM toss_arrival_cases WHERE order_item_id=?",(key,)).fetchone()
                    if not old or set(changes)-{"처리상태","처리내용",*CS_EXTRA}:
                        raise ValueError("수정할 CS 항목을 확인해주세요.")
                    save_extra(c,key,changes)
                    update(c,key,changes.get("처리상태",old["status"]),changes.get("처리내용",old["note"]),
                           completion_date=changes.get("완료일"))
                else:
                    if set(changes)-EDIT_FIELDS or any(not isinstance(v,str) or len(v)>4000 for v in changes.values()):
                        raise ValueError("주문 원본 식별정보와 매출금액은 직접 변경할 수 없습니다.")
                    d=json.loads(r["details_json"]); d.update(changes)
                    c.execute("UPDATE toss_arrival_orders SET details_json=? WHERE order_item_id=?",(json.dumps(d,ensure_ascii=False),key))
                    if "상품명" in changes:
                        sync_products(c,r["order_day"])
            else:
                raise ValueError("지원하지 않는 작업입니다.")


def save_extra(c,key,changes):
    ext=c.execute("SELECT details FROM arrival_case_extra WHERE item=?",(key,)).fetchone()
    values=json.loads(ext[0]) if ext else {}
    values.update({k:str(changes[k] or "")[:4000] for k in CS_EXTRA if k in changes})
    c.execute("INSERT OR REPLACE INTO arrival_case_extra VALUES (?,?)",(key,json.dumps(values,ensure_ascii=False)))


def cs_import(c, content, apply, user, now):
    with ZipFile(BytesIO(content)) as archive:
        if sum(i.file_size for i in archive.infolist())>128*1024*1024:
            raise ValueError("파일이 너무 큽니다.")
    book=load_workbook(BytesIO(content),read_only=True,data_only=True)
    try:
        rows=iter(book.active.values)
        header=next((r for r in rows if "주문상품번호" in r),())
        if not {"주문상품번호","처리상태","처리내용"}<=set(header):
            raise ValueError("도착보장 CS 다운로드 양식의 주문상품번호, 처리상태, 처리내용 열이 필요합니다.")
        count=0
        with c:
            c.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
            for values in rows:
                if not any(values):continue
                r=dict(zip(header,values)); key=str(r["주문상품번호"] or "").strip()
                if not c.execute("SELECT 1 FROM toss_arrival_orders WHERE order_item_id=?",(key,)).fetchone():
                    raise ValueError(f"도착보장 주문을 찾을 수 없습니다: {key}")
                status=str(r["처리상태"] or "접수");note=str(r["처리내용"] or "")
                if status not in ('접수','처리중','완료','회수지시','회수 완료','재발송 완료','전체 처리완료') or len(note)>4000:
                    raise ValueError(f"{key}: 처리상태 또는 처리내용을 확인해주세요.")
                if apply:
                    receive(c,key,user,now)
                    save_extra(c,key,r)
                    update(c,key,status,note,completion_date=r.get("완료일"))
                count+=1
        return {"count":count}
    finally:
        book.close()


def update(c, item, status, note, *, completion_date=None):
    if status not in ('접수','처리중','완료','회수지시','회수 완료','재발송 완료','전체 처리완료') or not isinstance(note, str) or len(note)>4000:
        raise ValueError('상태와 처리내용을 확인해주세요. (최대 4,000자)')
    old = c.execute('SELECT status FROM toss_arrival_cases WHERE order_item_id=?',(item,)).fetchone()
    if not old:
        raise ValueError('접수된 도착보장 CS가 없습니다.')
    completed = None
    if status in FINAL_CS_STATUSES:
        if completion_date:
            completed = date.fromisoformat(str(completion_date)[:10]).isoformat()
        elif old[0] not in FINAL_CS_STATUSES:
            completed = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=9))).date().isoformat()
    elif old[0] in FINAL_CS_STATUSES:
        completed = ""
    c.execute('UPDATE toss_arrival_cases SET status=?,note=? WHERE order_item_id=?',(status,note,item))
    if completed is not None:
        save_extra(c,item,{"완료일":completed})
