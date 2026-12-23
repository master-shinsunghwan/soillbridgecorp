"""Read synchronized bank transactions and recheck exact-match drafts on the server."""
from datetime import date, datetime, timedelta
import re
from uuid import uuid4

from workhub_erp import Invalid, KST, get, ident, mutate, text

BANKS = {"0003":"기업은행","0004":"국민은행","0020":"우리은행","0081":"하나은행"}


def attach(db, books):
    sources = db.execute("""SELECT s.book_id,s.bank,s.suffix,s.mode,b.balance::text,
        to_char(b.observed_at,'YYYY-MM-DD HH24:MI:SS') AS observed,b.start_day,b.end_day
        FROM erp.bank_source s JOIN LATERAL (
            SELECT * FROM erp.bank_snapshot WHERE book_id=s.book_id
            ORDER BY observed_at DESC LIMIT 1) b ON true""").fetchall()
    by_book = {s["book_id"]: s for s in sources}
    for book in books:
        item = by_book.get(book["id"])
        if item:
            item["bank"] = BANKS.get(item["bank"],"은행")
            book["feed"] = item


def feed(db, data):
    book = ident(data,"book")
    start, end = (date.fromisoformat(text(data,k,10)) for k in ("from","to"))
    if not 0 <= (end-start).days < 31 or end > datetime.now(KST).date():
        raise Invalid("조회 기간을 오늘까지 31일 이내로 선택하세요.")
    lines = db.execute("""SELECT ref,booked_at::date AS date,to_char(booked_at,'HH24:MI:SS') AS time,
             descriptor AS name,abs(amount) AS amount,
             CASE WHEN amount>0 THEN 'receipt' ELSE 'payment' END AS kind
             FROM erp.bank_line WHERE book_id=%s AND booked_at>=%s AND booked_at<%s
             ORDER BY booked_at DESC,ref LIMIT 501""",(book,start,end+timedelta(days=1))).fetchall()
    if len(lines)>500:
        raise Invalid("500건을 초과했습니다. 조회 기간을 줄여 주세요.")
    return {"rows":lines}


def verify_line(db, book, ref, day, kind, amount):
    if not ref.startswith("PB18-"):
        return None
    row = get(db,"SELECT * FROM erp.bank_line WHERE book_id=%s AND ref=%s",(book,ref))
    if row["booked_at"].date()!=day or row["amount"]!=(amount if kind=="receipt" else -amount):
        raise Invalid("수집한 거래의 일자·금액·방향을 확인하세요.")
    return row["descriptor"]


def company(value):
    name = re.sub(r"\s+","",value).upper()
    return re.sub(r"^(?:주식회사|\(주\)|㈜)|(?:주식회사|\(주\)|㈜)$","",name)


def batch(db, actor, data):
    from workhub_ledger import day, money
    items = data.get("items")
    if not isinstance(items,list) or not 1 <= len(items) <= 20 or not all(isinstance(i,dict) for i in items):
        raise Invalid("잔액 일치 거래를 1~20건 선택하세요.")
    book = ident(data,"book")
    targets = [ident(i,"target") for i in items]
    if len(set(targets))!=len(items):
        raise Invalid("같은 원전표를 두 번 배정할 수 없습니다.")
    db.execute("SELECT id FROM erp.ledger_entry WHERE id=ANY(%s) ORDER BY id FOR UPDATE",
               (targets,)).fetchall()
    parties = db.execute("SELECT id,code,name,trade_side FROM erp.party").fetchall()
    prepared = []
    for item,target in zip(items,targets):
        ref = text(item,"ref",48).upper()
        kind = text(item,"kind")
        when, amount = day(item), money(item,"amount",1)
        if kind not in ("receipt","payment"):
            raise Invalid("입금 또는 출금을 선택하세요.")
        desc = verify_line(db,book,ref,when,kind,amount)
        name = text(item,"name",80)
        if desc is not None and name!=desc:
            raise Invalid("거래 표시명 변경 · 다시 조회하세요.")
        key = company(name)
        side = "sale" if kind == "receipt" else "purchase"
        matches = [p for p in parties if p["trade_side"] in (None, side) and
                   (p["code"].upper()==name.upper() or (key and key==company(p["name"])))]
        if len(matches)!=1:
            raise Invalid("거래처를 하나로 확인할 수 없습니다.")
        party = matches[0]["id"]
        trades = db.execute("""SELECT e.id,e.reference FROM erp.ledger_entry e
            WHERE e.party_id=%s AND e.kind=%s AND e.state='posted' AND e.reversal_id IS NULL
              AND e.trade_date<=%s AND e.gross-coalesce((SELECT sum(t.gross-t.credit_amount) FROM erp.ledger_entry t
                WHERE t.target_id=e.id AND t.state<>'discarded' AND t.reversal_id IS NULL),0)=%s""",
            (party,"sale" if kind=="receipt" else "purchase",when,amount)).fetchall()
        if len(trades)!=1 or trades[0]["id"]!=target:
            raise Invalid("미결 잔액 또는 원전표가 바뀌었습니다. 다시 대조하세요.")
        uid = uuid4()
        prepared.append(dict(op="draft",request=str(uid),book=str(book),date=when.isoformat(),
                             kind=kind,party=str(party),target=str(target),price=amount,bankRef=ref,
                             reference="BK-"+uid.hex[:12]+"-"+ref,memo="통장 일괄 대조 · "+trades[0]["reference"]))
    for payload in prepared:
        mutate(db,actor,payload)
    return {"count":len(prepared)}
