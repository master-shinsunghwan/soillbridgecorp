"""Customer statements and open receivables. No outbound transport."""
import calendar
import hashlib
import json
import re
import threading
from datetime import date, datetime, timedelta
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED

from workhub_erp import Invalid, KST, ident, number, text

TITLES = {"sales": "거래명세서", "notice": "미수금 안내장"}
PDF_LOCK = threading.Lock()


def scope(data, historical=False):
    kind = text(data, "kind")
    try:
        start, end = (date.fromisoformat(text(data, key, 10)) for key in ("from", "to"))
    except ValueError:
        raise Invalid("조회 기간을 확인하세요.") from None
    today = datetime.now(KST).date()
    if kind not in TITLES or start > end or end > today or (end-start).days > 365:
        raise Invalid("오늘까지 최대 366일의 조회 기간을 선택하세요.")
    if kind == "notice" and (start != end or end != today and not historical):
        raise Invalid("미수금 안내장은 오늘 기준으로 새로 조회하세요.")
    return kind, start, end


def due(day, rule, value):
    if rule == "days":
        return day + timedelta(days=value)
    if rule == "next":
        first = day.replace(day=28) + timedelta(days=4)
        return first.replace(day=min(value, calendar.monthrange(first.year, first.month)[1]))
    return None


def rows(db, kind, start, end, party):
    if kind == "sales":
        return db.execute("""
            SELECT p.id,p.name,p.code,a.effective_on AS day,e.reference,e.kind,e.quantity,
                   e.price,e.tax,e.gross,a.factor,coalesce(t.cost_type,e.cost_type) AS cost,
                   s.name AS item,s.unit
            FROM erp.ledger_activity a JOIN erp.ledger_entry e ON e.id=a.id
            JOIN erp.party p ON p.id=e.party_id
            LEFT JOIN erp.ledger_entry t ON t.id=e.target_id
            LEFT JOIN erp.sku s ON s.id=coalesce(e.sku_id,t.sku_id)
            WHERE a.kind IN ('sale','sale_return') AND a.effective_on BETWEEN %s AND %s
              AND (%s::uuid IS NULL OR p.id=%s)
            ORDER BY p.name,p.code,a.effective_on,e.serial,a.factor DESC LIMIT 10001""",
            (start,end,party,party))
    return db.execute("""
        WITH payments AS (
            SELECT target_id,sum(gross-credit_amount) AS amount FROM erp.ledger_entry
            WHERE target_id IS NOT NULL AND state='posted' AND reversal_id IS NULL GROUP BY target_id
        ), terms AS (
            SELECT DISTINCT ON (party_id) party_id,rule,value FROM erp.payment_terms
            WHERE side='sale' ORDER BY party_id,revision DESC
        )
        SELECT p.id,p.name,p.code,e.trade_date AS day,e.reference,e.gross,t.rule,t.value,
               (e.gross-coalesce(a.amount,0))::bigint AS balance
        FROM erp.ledger_entry e JOIN erp.party p ON p.id=e.party_id
        LEFT JOIN payments a ON a.target_id=e.id LEFT JOIN terms t ON t.party_id=p.id
        WHERE e.kind='sale' AND e.state='posted' AND e.reversal_id IS NULL
          AND e.gross>coalesce(a.amount,0) AND (%s::uuid IS NULL OR p.id=%s)
        ORDER BY p.name,p.code,e.trade_date,e.serial LIMIT 10001""", (party,party))


def make_documents(db, kind, start, end, party):
    docs = {}
    for i,r in enumerate(rows(db,kind,start,end,party)):
        if i >= 10000:
            raise Invalid("상세 10,000행을 초과했습니다. 거래처나 기간을 좁혀 주세요.")
        pid = str(r["id"])
        doc = docs.setdefault(pid, dict(kind=kind,party=pid,name=r["name"],code=r["code"],
            start=str(start),end=str(end),lines=[],total=0,tax=0,late=0))
        line = dict(day=str(r["day"]),ref=r["reference"])
        if kind == "sales":
            sale = r["kind"] == "sale"
            sign = r["factor"] * (1 if sale else -1)
            item = {"shipping":"배송비","fee":"수수료"}.get(r["cost"],r["item"] or "수기 매출")
            if r["unit"]:
                item += " (" + r["unit"] + ")"
            line.update(label=("매출" if sale else "반품")+(" 취소" if r["factor"] < 0 else ""),
                        item=item,qty=sign*r["quantity"],price=r["price"],tax=sign*r["tax"],amount=sign*r["gross"])
            doc["tax"] += line["tax"]
        else:
            deadline = due(r["day"],r["rule"],r["value"])
            label = "미설정" if not deadline else "기한 경과" if deadline < end else "오늘" if deadline == end else "예정"
            line.update(due=str(deadline) if deadline else "-",label=label,gross=r["gross"],
                        applied=r["gross"]-r["balance"],amount=r["balance"])
            if deadline and deadline < end:
                doc["late"] += r["balance"]
        doc["total"] += line["amount"]
        doc["lines"].append(line)
    for doc in docs.values():
        # Decimal strings keep the period totals exact beyond JS safe integers.
        for key in ("total","tax","late"):
            doc[key] = str(doc[key])
        doc["stamp"] = digest(doc)
    return docs


def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True).encode()).hexdigest()


def read(db, data):
    kind,start,end = scope(data, historical=True)
    party = ident(data,"party") if data.get("party") else None
    past = kind=="notice" and end!=datetime.now(KST).date()
    docs = {} if past else make_documents(db,kind,start,end,party)
    if data["op"] == "document_zip":
        return list(docs.values())
    if data["op"] == "document_pdf" and not data.get("revisionId"):
        return docs.get(str(party))
    history = db.execute("""
        SELECT d.id,d.party_id,d.revision,d.reason,d.document,a.actor,a.created_at,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'channel',m.channel,'ordinal',m.ordinal,
                'reason',m.reason,'actor',act.actor,'at',act.created_at) ORDER BY act.created_at DESC)
                FROM erp.message_preview m JOIN erp.action act ON act.id=m.id
                WHERE m.document_id=d.id),'[]') AS previews
        FROM erp.party_document d JOIN erp.action a ON a.id=d.id
        WHERE d.kind=%s AND d.starts=%s AND d.ends=%s AND (%s::uuid IS NULL OR d.party_id=%s)
        ORDER BY d.revision DESC""", (kind,start,end,party,party)).fetchall()
    if data["op"] == "document_pdf":
        revision = ident(data,"revisionId")
        return next((dict(r["document"],revision=r["revision"]) for r in history if r["id"]==revision),None)
    return {"documents":list(docs.values()),"history":history,"batch":digest(list(docs.values()))}


def save(db, uid, data):
    from psycopg.types.json import Jsonb
    kind,start,end = scope(data)
    party = ident(data,"party")
    # Serialize only this statement's revisions and channel previews. Under
    # READ COMMITTED the next query sees the previous writer's committed version.
    db.execute("SELECT pg_advisory_xact_lock(14002, hashtext(%s))",
               (f"{party}/{kind}/{start}/{end}",))
    previous = db.execute("""SELECT id,revision,document FROM erp.party_document
        WHERE party_id=%s AND kind=%s AND starts=%s AND ends=%s ORDER BY revision DESC LIMIT 1""",
        (party,kind,start,end)).fetchone()
    version = previous["revision"] if previous else 0
    doc = make_documents(db,kind,start,end,party).get(str(party))
    if not doc or version != number(data,"version",0) or text(data,"stamp",64) != doc["stamp"]:
        raise Invalid("원장이나 보관본이 변경되었습니다. 다시 조회하세요.")
    if data["op"] == "save_document":
        doc["note"] = text(data,"note",120,True)
        if previous and previous["document"] == doc:
            raise Invalid("최근 보관본과 동일합니다.")
        reason = text(data,"reason",160) if version else "최초 보관"
        db.execute("""INSERT INTO erp.party_document(id,party_id,kind,starts,ends,revision,reason,document)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",(uid,party,kind,start,end,version+1,reason,Jsonb(doc)))
    else:
        channel = text(data,"channel")
        if (not previous or previous["id"] != ident(data,"revisionId") or
                previous["document"]["stamp"] != doc["stamp"] or channel not in ("email","kakao")):
            raise Invalid("최신 원장과 일치하는 최근 보관본을 선택하세요.")
        n = db.execute("""SELECT count(*) AS n FROM erp.message_preview
            WHERE document_id=%s AND channel=%s""",(previous["id"],channel)).fetchone()["n"]
        if n != number(data,"count",0):
            raise Invalid("미리보기 이력이 변경되었습니다. 다시 조회하세요.")
        reason = text(data,"reason",160) if n else "최초 발송 미리보기"
        db.execute("""INSERT INTO erp.message_preview(id,document_id,channel,ordinal,reason)
            VALUES(%s,%s,%s,%s,%s)""",(uid,previous["id"],channel,n+1,reason))
    return {"saved":True}

def export(result, data):
    if not result:
        raise Invalid("출력할 자료가 없습니다. 다시 조회하세요.")
    if data["op"] == "document_zip":
        if len(result)>30:
            raise Invalid("30개 거래처까지 출력할 수 있습니다. 범위를 확인하고 다시 조회하세요.")
        if digest(result)!=text(data,"batch",64):
            raise Invalid("조회 후 현재 내역이 변경되었습니다. 다시 조회한 뒤 일괄 ZIP을 저장하세요.")
        stream=BytesIO()
        with ZipFile(stream,"w",ZIP_DEFLATED) as archive:
            for i,doc in enumerate(result,1):
                name=re.sub(r'[^가-힣A-Za-z0-9_-]',"_",doc["name"])[:40]
                archive.writestr(f'{i:02}_{name}_{TITLES[doc["kind"]]}_{doc["end"]}.pdf',render_pdf(doc))
        return stream.getvalue(),"application/zip","거래처별_문서.zip"
    if result["stamp"]!=text(data,"stamp",64):
        raise Invalid("원장 내역이 변경되었습니다. 다시 조회하세요.")
    return render_pdf(result),"application/pdf",TITLES[result["kind"]]+".pdf"


def render_pdf(doc):
    # Workhub handles concurrent requests. Keep all MuPDF calls on this path serialized.
    import pymupdf as pdf
    with PDF_LOCK, pdf.open() as output:
        font=pdf.Font("korea")
        regular=pdf.Font("helv")
        bold=pdf.Font("hebo")
        navy=(0.07,0.18,0.31)
        teal=(0,0.40,0.37)
        muted=(0.28,0.37,0.47)
        def amount_color(value):
            if value < 0:
                return (0.62,0.10,0.12)
            return navy if value else (0.38,0.40,0.42)

        pale=(0.93,0.96,0.98)
        white=(1,1,1)
        sale=doc["kind"]=="sales"
        headers=(["거래일 / 전표번호","구분 / 품목","수량","단가","공급가액","세액","합계"] if sale
                 else ["거래일 / 전표번호","결제일","상태","매출액","반품·수금","미수금"])
        xs=[32,131,245,281,346,418,486,563] if sale else [32,153,234,304,389,474,563]
        def wrap(value,width,size):
            lines=[]
            part=""
            for c in str(value):
                if part and font.text_length(part+c,fontsize=size)>width:
                    lines.append(part)
                    part=""
                part+=c
            return lines+[part]
        def row_data(r):
            info=wrap(r["ref"],xs[1]-xs[0]-10,8)
            if sale:
                cols=[[r["day"]]+info,[r["label"]]+wrap(r["item"],xs[2]-xs[1]-10,8)]
                amounts=[r["qty"],r["price"],r["amount"]-r["tax"],r["tax"],r["amount"]]
            else:
                cols=[[r["day"]]+info,[r["due"]],[r["label"]]]
                amounts=[r["gross"],r["applied"],r["amount"]]
            return cols,amounts
        pages=[[]]
        height=0
        for row in doc["lines"]:
            cols,amounts=row_data(row)
            h=max(map(len,cols))*11+12
            if height+h>432:
                pages.append([])
                height=0
            pages[-1].append((cols,amounts,h))
            height+=h
        for page_no,items in enumerate(pages,1):
            page=output.new_page(width=595,height=842)
            writers={}
            def box(x,y,w,h,color):
                page.draw_rect((x,y,x+w,y+h),color=None,fill=color)
            def put(x,y,s,size=9,color=navy,width=530,right=False,face=None):
                face=face or font
                s=str(s)
                size=min(size,size*width/max(face.text_length(s,fontsize=size),1))
                if right:
                    x-=face.text_length(s,fontsize=size)
                if color not in writers:
                    writers[color]=pdf.TextWriter(page.rect)
                writers[color].append((x,y),s,font=face,fontsize=size)
            box(32,30,531,3,teal)
            put(32,55,"SOILBRIDGE",13,teal,face=bold)
            put(563,55,"소일브릿지   /   "+doc["end"],9,muted,right=True)
            put(32,96,TITLES[doc["kind"]],23)
            version=f'보관본 {doc["revision"]}차' if "revision" in doc else "현재 내역"
            put(563,94,version+"    |    "+str(page_no)+" / "+str(len(pages)),9,muted,right=True)
            for i,s in enumerate(wrap(doc["name"]+" 귀중",526,12)):
                put(32,125+i*15,s,12)
            period=doc["start"]+" ~ "+doc["end"] if sale else doc["end"]+" 기준"
            put(32,169,period,10,muted)
            put(563,169,"단위   원",9,muted,right=True)
            box(32,182,531,26,navy)
            for i,label in enumerate(headers):
                numeric=i>=(2 if sale else 3)
                put(xs[i+1]-5 if numeric else xs[i]+5,199,label,8.5,white,xs[i+1]-xs[i]-10,numeric)
            y=208
            for n,(cols,amounts,h) in enumerate(items):
                if n%2==0:
                    box(32,y,531,h,pale)
                for i,strings in enumerate(cols):
                    for j,s in enumerate(strings):
                        put(xs[i]+5,y+15+j*11,s,8,muted if j and not i else navy,xs[i+1]-xs[i]-10)
                for i,value in enumerate(amounts,len(cols)):
                    put(xs[i+1]-5,y+16,f"{value:,}",9,amount_color(value),xs[i+1]-xs[i]-10,True,regular)
                y+=h
            box(32,y,531,1,pale)
            if page_no==len(pages):
                total=int(doc["total"])
                if sale:
                    tax=int(doc["tax"])
                    note=f"공급가액  {total-tax:,}원     세액  {tax:,}원"
                    label="합계"
                else:
                    note=f'기한 경과 금액  {int(doc["late"]):,}원'
                    label="미수금 합계"
                summary_y=y+16
                box(32,summary_y,531,45,(0.89,0.97,0.95))
                put(43,summary_y+28,note,10,teal,285)
                digits=f"{total:,}"
                width=font.text_length(label+"원",fontsize=1)+bold.text_length(digits,fontsize=1)
                size=min(14,(212-8)/width)
                color=amount_color(total)
                x=552-font.text_length("원",fontsize=size)
                put(x-bold.text_length(digits,fontsize=size)-8,summary_y+29,label,size,teal,right=True)
                put(x,summary_y+29,digits,size,color,right=True,face=bold)
                put(552,summary_y+29,"원",size,color,right=True)
                for i,line in enumerate(wrap(doc.get("note",""),525,10)):
                    put(32,summary_y+68+i*14,line,10)
            put(32,787,"기간 중 확정 매출과 반품, 취소 내역을 반영했습니다. 수금은 제외됩니다." if sale else
                "확정 수금과 반품을 반영했습니다. 이미 입금하셨다면 담당자에게 확인을 부탁드립니다.",9,muted)
            put(32,807,"소일브릿지",10,teal)
            for color,writer in writers.items():
                writer.write_text(page,color=color)
        output.subset_fonts()
        return output.tobytes(garbage=4,deflate=True)
