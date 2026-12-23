"""Optional separate, read-only Popbill collection worker. Never imports the SDK in Workhub."""
from datetime import datetime, timedelta
from hashlib import sha256
import json
import os
import re
import sys
import time
from uuid import UUID

from workhub_erp import Invalid, KST, connect
from workhub_bank import BANKS


def num(value):
    if not re.fullmatch(r"-?[0-9]{1,20}", str(value)):
        raise Invalid("조회 금액 또는 건수 형식 오류")
    return int(value)


def binding(account, mode):
    bank, number = account["bank"], account["number"]
    if bank not in BANKS or not re.fullmatch(r"[0-9]{6,30}", number) or mode not in ("test","live"):
        raise Invalid("은행·계좌 설정 오류")
    key = sha256((bank+"|"+number).encode()).hexdigest()
    return UUID(account["book"]), bank, key, number[-4:], mode


def read_job(service, corp, account, start, end, pause=time.sleep):
    if not 0 <= (end-start).days <= 27:
        raise Invalid("조회 기간 오류")
    job = service.requestJob(corp, account["bank"], account["number"],
                             start.strftime("%Y%m%d"), end.strftime("%Y%m%d"))
    for _ in range(30):
        state = service.getJobState(corp, job)
        if str(state.jobState)=="3":
            if str(state.errorCode)!="1":
                raise Invalid("은행 조회 실패")
            break
        pause(2)
    else:
        raise Invalid("은행 응답 지연")
    rows = {}
    for page in range(1, 102):
        result = service.search(corp, job, ["I","O"], "", page, 1000, "A")
        stamp = datetime.strptime(result.lastScrapDT,"%Y%m%d%H%M%S")
        signature = (num(result.total), num(result.balance), stamp, num(result.pageCount))
        if page==1:
            expected = signature
            total, balance, observed, pages = expected
            if not 0 <= total <= 100000 or not 0 <= pages <= 100 or (total and not pages):
                raise Invalid("조회 건수 초과 또는 페이지 정보 오류")
        if signature!=expected or str(result.code)!="1" or num(result.pageNum)!=page:
            raise Invalid("거래내역 조회 중 결과 변경")
        for row in result.list:
            when = datetime.strptime(row.trdt,"%Y%m%d%H%M%S")
            incoming, outgoing = num(row.accIn), num(row.accOut)
            if (not start <= when.date() <= end or when.strftime("%Y%m%d")!=row.trdate
                    or min(incoming,outgoing)!=0 or not 0 < max(incoming,outgoing) <= 999999999999
                    or not isinstance(row.tid,str) or not row.tid.strip() or len(row.tid)>32):
                raise Invalid("거래내역 확인 필요")
            ref = "PB18-"+sha256(row.tid.encode()).hexdigest()[:40].upper()
            if ref in rows:
                raise Invalid("조회 결과 중복")
            # Only retain a short display descriptor, never the other bank remarks.
            memo = " ".join((row.remark1 or "").split())
            memo = re.sub(r"(?:[0-9][ -]?){7,}", "•••", memo)
            rows[ref] = (when, memo if len(memo)<=80 else "", incoming-outgoing)
        if page>=pages:
            break
    if len(rows)!=total:
        raise Invalid("거래내역 일부 누락")
    return observed, balance, rows


def save(db, source, start, end, result):
    book, bank, key, suffix, mode = source
    observed, balance, rows = result
    db.execute("SELECT pg_advisory_xact_lock(18001,1)")
    db.execute("""INSERT INTO erp.bank_source(book_id,bank,account_key,suffix,mode)
                  VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""", source)
    if not db.execute("""SELECT 1 FROM erp.bank_source WHERE book_id=%s AND bank=%s AND account_key=%s
                      AND suffix=%s AND mode=%s""", source).fetchone():
        raise Invalid("장부·계좌 연결 충돌")
    known = db.execute("""SELECT * FROM erp.bank_line WHERE book_id=%s
        AND ((booked_at >= %s AND booked_at < %s) OR ref=ANY(%s))""",
        (book, start, end+timedelta(days=1),list(rows))).fetchall()
    new = rows.copy()
    for row in known:
        if new.pop(row["ref"],None)!=(row["booked_at"],row["descriptor"],row["amount"]):
            raise Invalid("이전 조회와 내용이 다릅니다.")
    last = db.execute("""SELECT * FROM erp.bank_snapshot WHERE book_id=%s
                      ORDER BY observed_at DESC LIMIT 1""", (book,)).fetchone()
    if last and (last["observed_at"]>observed or
                 (last["observed_at"]==observed and last["balance"]!=balance)):
        raise Invalid("이전 잔액과 조회 시각을 확인하세요.")
    if new:
        with db.cursor() as cur:
            cur.executemany("""INSERT INTO erp.bank_line(book_id,ref,booked_at,descriptor,amount)
                               VALUES (%s,%s,%s,%s,%s)""", [(book,k,*v) for k,v in new.items()])
    db.execute("""INSERT INTO erp.bank_snapshot(book_id,observed_at,start_day,end_day,balance)
                  VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""", (book, observed, start, end, balance))
    return len(new)


def collect():
    mode = os.getenv("WORKHUB_BANK_MODE")
    if mode not in ("test","live") or (mode=="live" and os.getenv("WORKHUB_ERP_STAGE")=="isolated"):
        raise Invalid("은행 연결 비활성")
    accounts = json.loads(os.environ["WORKHUB_BANK_ACCOUNTS"])
    corp = os.environ["WORKHUB_BANK_CORP"]
    if not re.fullmatch(r"[0-9]{10}",corp) or not isinstance(accounts,list) or not accounts:
        raise Invalid("연동 설정 오류")
    sources = [binding(a,mode) for a in accounts]
    if any(len(set(s[i] for s in sources))!=len(sources) for i in (0,2)):
        raise Invalid("장부·계좌 중복 설정")
    with connect() as db:
        for book,bank,key,_,_ in sources:
            if not db.execute("SELECT 1 FROM erp.cash_book WHERE id=%s",(book,)).fetchone():
                raise Invalid("연동 장부 확인 필요")
            if db.execute("""SELECT 1 FROM erp.bank_source WHERE (book_id=%s OR account_key=%s)
                             AND (book_id<>%s OR account_key<>%s OR mode<>%s)""",
                          (book,key,book,key,mode)).fetchone():
                raise Invalid("연결 충돌")
    from popbill import EasyFinBankService
    service = EasyFinBankService(os.environ["WORKHUB_BANK_LINK"], os.environ["WORKHUB_BANK_SECRET"])
    service.IsTest = mode=="test"
    end = datetime.now(KST).date()
    start = end - timedelta(days=int(os.getenv("WORKHUB_BANK_DAYS","7"))-1)
    failed = False
    for i,(account,source) in enumerate(zip(accounts,sources),1):
        try:
            result = read_job(service,corp,account,start,end)
            with connect() as db:
                count = save(db,source,start,end,result)
            print(f"{i}번 장부 신규 {count}건")
        except Exception:
            # Vendor exceptions can contain account identifiers and URLs.
            print(f"{i}번 장부 조회 실패 · 기존 결과 유지",file=sys.stderr)
            failed = True
    return int(failed)


def run(args):
    if args==["--once"]:
        return collect()
    if args!=["--watch"]:
        raise Invalid("조회 방식 확인 필요")
    minutes = int(os.environ["WORKHUB_BANK_INTERVAL_MINUTES"])
    if not 10 <= minutes <= 1440:
        raise Invalid("수집 간격 확인 필요")
    while True:
        collect()
        time.sleep(minutes*60)


if __name__=="__main__":
    try:
        sys.exit(run(sys.argv[1:]))
    except Exception:
        raise SystemExit("연동 설정 또는 조회 서비스 상태를 확인하세요.") from None
