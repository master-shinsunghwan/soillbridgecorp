"""Server-side Baljumoa settlement review and append-only period decisions."""
from collections import defaultdict
from datetime import datetime
from hashlib import sha256
import json
from urllib.parse import unquote

from workhub_erp import Invalid, KST, ident, text

# Shared while changing ledger inputs, exclusive for the short final recheck.
# Upload parsing happens outside this lock. Readers never take the lock.
def serialize(db, exclusive=False):
    if exclusive:
        db.execute("SELECT pg_advisory_xact_lock(17001,1)")
    else:
        db.execute("SELECT pg_advisory_xact_lock_shared(17001,1)")


ACTIVE = """
    SELECT c.id, c.payload->>'party' AS party, c.payload->>'side' AS side,
           (c.payload->>'start')::date AS first_day,(c.payload->>'end')::date AS last_day
    FROM erp.action c WHERE c.operation='settlement_close'
      AND NOT EXISTS (SELECT 1 FROM erp.action r WHERE r.operation='settlement_reopen'
                      AND r.payload->>'closed'=c.id::text)
"""
LOCKED = "정산 마감 기간입니다. 마감 이력에서 해제 사유를 기록한 뒤 수정하세요."


def check_date(db, entry, day):
    side = entry["kind"].removesuffix("_return")
    if side in ("sale", "purchase") and db.execute(
            "SELECT 1 FROM (" + ACTIVE + """) c WHERE party=%s AND side=%s
            AND %s::date BETWEEN first_day AND last_day""",
            (str(entry["party_id"]), side, day)).fetchone():
        raise Invalid(LOCKED)


def check_links(db, ids):
    # Linking a parent also changes the identity of its later credits and reversals.
    if db.execute("WITH periods AS (" + ACTIVE + """)
        SELECT 1 FROM erp.ledger_activity a JOIN periods c ON a.party_id::text=c.party
          AND a.kind IN (c.side,c.side||'_return') AND a.effective_on BETWEEN c.first_day AND c.last_day
        WHERE a.id=ANY(%s) OR a.target_id=ANY(%s) LIMIT 1""", (ids, ids)).fetchone():
        raise Invalid(LOCKED)


def history(db):
    return db.execute("WITH periods AS (" + ACTIVE + """)
        SELECT a.id,a.actor,a.operation,a.payload,
               to_char(a.created_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS') AS at,
               c.id IS NOT NULL AS active
        FROM erp.action a LEFT JOIN periods c ON a.id=c.id
        WHERE a.operation IN ('settlement_close','settlement_reopen')
        ORDER BY a.created_at DESC,a.id DESC""").fetchall()


def record(db, actor, op, payload):
    from psycopg.types.json import Jsonb
    db.execute("""INSERT INTO erp.action(id, actor, operation, payload)
                  VALUES (gen_random_uuid(),%s,%s,%s)""", (actor, op, Jsonb(payload)))


def reopen(db, actor, data):
    key, reason = ident(data, "closed"), text(data, "reason", 160)
    serialize(db, True)
    old = db.execute("SELECT a.payload FROM erp.action a JOIN (" + ACTIVE +
                     ") c ON a.id=c.id WHERE c.id=%s", (key,)).fetchone()
    if not old:
        raise Invalid("이미 해제되었거나 유효하지 않은 마감입니다.")
    record(db, actor, "settlement_reopen", dict(old["payload"], closed=str(key), reason=reason))
    return {"saved": True}


def activity(db, party, side, start, end):
    return db.execute("""
        SELECT a.action_id,a.effective_on,a.factor,e.kind,e.reference,e.price,e.quantity,e.gross,e.tax,
               p.cost_type,p.balju_link,coalesce(h.balju_line,p.balju_line) AS uid,
               CASE WHEN e.kind IN ('purchase','sale') AND e.balju_line IS NOT NULL AND origin.payload ? 'baljuLine'
                    THEN origin.payload->'baljuAmount' END AS reviewed_amount,
               CASE WHEN origin.payload ? 'originalBooking' AND NOT
                    (p.kind='purchase' AND coalesce(origin.payload->'exclusiveDelivery'='true'::jsonb,false))
                    THEN origin.payload->'reviewedFreight' END AS reviewed_freight,
               origin.payload->>'bookingBatch' AS booking_batch,
               CASE WHEN origin.payload ? 'bookingBatch' AND origin.payload ? 'reviewedFreight'
                    THEN coalesce(origin.payload->>'freightKey',p.reference) END AS freight_key,
               coalesce(h.balju_order,p.balju_order) AS ordering,
               s.code,s.name,prev.price AS prior,prev.reference AS prior_ref,
               m.quantity AS recovered
        FROM erp.ledger_activity a JOIN erp.ledger_entry e ON e.id=a.id
        JOIN erp.ledger_entry p ON p.id=coalesce(e.target_id,e.id)
        LEFT JOIN erp.action origin ON origin.id=p.id
        LEFT JOIN erp.ledger_entry h ON h.balju_link=p.balju_link AND h.balju_line IS NOT NULL
        LEFT JOIN erp.sku s ON s.id=p.sku_id
        LEFT JOIN erp.ledger_entry prev ON prev.id=e.price_basis_id
        LEFT JOIN erp.fulfilment m ON m.action_id=e.movement_id AND m.operation='return'
        WHERE a.party_id=%s AND a.kind IN (%s,%s) AND a.effective_on BETWEEN %s AND %s
        ORDER BY a.effective_on,e.serial,a.factor DESC""",
        (party, side, side+"_return", start, end)).fetchall()


def check_recoveries(db, party, start, end):
    # Only physical returns received during the period. Never move inventory here.
    return db.execute("""
        SELECT f.line_ref,f.quantity,coalesce(sum(e.quantity),0) AS assigned
        FROM erp.fulfilment f LEFT JOIN erp.ledger_entry e ON e.movement_id=f.action_id
          AND e.kind='sale_return' AND e.state='posted' AND e.trade_date<=%s
          AND (e.reversed_on IS NULL OR e.reversed_on>%s)
        WHERE f.party_id=%s AND f.operation='return' AND f.moved_on BETWEEN %s AND %s
        GROUP BY f.action_id,f.line_ref,f.quantity HAVING coalesce(sum(e.quantity),0)<>f.quantity
        ORDER BY f.action_id""", (end,end,party,start,end)).fetchall()


def compare(report, events, party):
    from workhub_booking import freight_ref
    # Reconcile only verified dispatch charges. A manual fee with the same
    # amount or a similar memo has no order identity. Credits inherit the
    # original fee reference. Multiple product lines share one charge.
    shipping = defaultdict(int)
    for item in report["items"]:
        if item["order"]:
            shipping[item["order"]] += item["shipping"]
    orders = set(shipping) | {e["ordering"] for e in events if e["ordering"]}
    references = {freight_ref(dict(kind=report["side"], party=str(party), order=order)): order
                  for order in orders}
    freight = {}
    reviewed, quantities, charges = {}, defaultdict(int), defaultdict(int)
    index = defaultdict(list)
    costs = {"shipping": 0, "fee": 0}
    rows = []
    goods = 0
    for e in events:
        credit = e["kind"].endswith("_return")
        sign = (-1 if credit else 1)*e["factor"]
        order = references.get(e["freight_key"])
        if order and (e["cost_type"] == "shipping" or order == e["ordering"]):
            freight.setdefault(order, dict(label="배송비", order=order, source=shipping[order],
                amount=0, refs=[], issues=[], notes=[]))
            # Compare by original dispatch, even when the order was reimported.
            # Reversing the fee voids its proof. A freight credit only changes its value.
            parcel = (order, e["booking_batch"])
            if e["cost_type"] == "shipping" and not credit:
                charges[parcel] += sign
            if not e["cost_type"] and type(e["reviewed_freight"]) is int:
                quantities[parcel] += sign*e["quantity"]
                # Undoing a previous period's return is not a new shipment.
                if not credit and e["factor"] == 1:
                    reviewed[parcel] = e["reviewed_freight"]
        if e["cost_type"]:
            costs[e["cost_type"]] += sign*e["gross"]
            if e["cost_type"] == "shipping" and order:
                freight[order]["amount"] += sign*e["gross"]
                freight[order]["refs"].append(e["reference"])
                continue
            rows.append(dict(label="배송비" if e["cost_type"]=="shipping" else "수수료",
                             detail=e["reference"], amount=sign*e["gross"], issues=[], notes=[]))
            continue
        goods += sign*e["gross"]
        index[e["uid"], e["ordering"], sign < 0].append((e, sign))

    def line(item, matches):
        problems = list(item["issues"]) if item else ["정산서 누락 또는 미연결 전표"]
        notes, refs, reviewed_amounts = [], [], []
        kinds = {"sale": "매출", "purchase": "매입", "sale_return": "반입", "purchase_return": "반출"}
        qty = amount = 0
        for e, sign in matches:
            qty += sign*e["quantity"]
            amount += sign*e["gross"]
            action = kinds[e["kind"]] + (" 취소" if e["factor"] < 0 else "")
            ref = f"{e['reference']} · {e['effective_on']} · {e['code'] or ''} {e['name'] or ''}"
            ref += f" · {action} 수량 {sign*e['quantity']:,} · 기장액 {sign*e['gross']:,}원 · 세액 {sign*e['tax']:,}원"
            # A linked manual row or a return need not have an original review.
            # Use the signed posting for closing, even if the review explains a difference.
            raw = e["reviewed_amount"]
            if raw is not None:
                if (type(raw) is not int or raw <= 0 or raw < e["gross"]-e["tax"]
                        or e["gross"] not in (raw, (raw+5)//10*10)):
                    problems.append("검토액과 기장액 확인 필요")
                else:
                    reviewed_amounts.append(sign*raw)
                    ref += f" · 기장 전 검토액 {sign*raw:,}원"
                    if raw != e["gross"]:
                        ref += f" · 10원 반올림 세액 {sign*(e['gross']-raw):+,}원"
            if e["factor"] < 0:
                refs.append(ref)
                continue
            if e["kind"].endswith("_return"):
                if e["recovered"] is not None:
                    ref += f" · 회수 {e['recovered']}개 중 {e['quantity']}개 연결"
                else:
                    notes.append("실물 회수 미연결 · 직송 또는 금액 반품 확인")
            elif e["prior"] is not None and e["prior"] != e["price"]:
                notes.append(f"공급단가 변경 {e['prior']:,} → {e['price']:,}원 ({e['prior_ref']})")
            refs.append(ref)
        if len(matches)>1:
            link = matches[0][0]["balju_link"]
            if not link or not all(e["balju_link"]==link and e["kind"]==report["side"]
                                   and e["factor"]==1 for e, _ in matches):
                problems.append("원장 중복 또는 복수 거래 확인")
        if item and matches and not problems and len(reviewed_amounts) == len(matches):
            gap = item["goods"]-sum(reviewed_amounts)
            refs.append("정산서 − 검토액 " + (f"{gap:+,}원" if gap else "0원"))
        if item and not matches:
            problems.append("ERP 전표 누락 또는 주문번호 불일치")
        elif item:
            if item["qty"] != qty:
                problems.append("수량 차이")
            if item["goods"] != amount:
                problems.append("상품금액 차이")
            if item["goods"]*qty != item["qty"]*amount:
                problems.append("세금 포함 단가 차이")
        e = matches[0][0] if matches else {}
        rows.append(dict(label=item["event"] if item else "ERP", uid=item["uid"] if item else e["uid"],
                         order=item["order"] if item else e["ordering"], detail=" / ".join(refs),
                         source=item["goods"] if item else None, sourceQty=item["qty"] if item else None,
                         amount=amount if matches else None, qty=qty if matches else None,
                         issues=problems, notes=notes))

    for parcel, amount in reviewed.items():
        if amount>0 and quantities[parcel]>0 and charges[parcel]<=0:
            freight[parcel[0]]["issues"].append(f"검토 배송비 {amount:,}원 · 확정 전표 없음")
    for charge in freight.values():
        if charge["source"] != charge["amount"]:
            charge["issues"].append("주문별 배송비 차이")
        if charge["refs"] or charge["source"] or charge["issues"]:
            charge["detail"] = " / ".join(charge.pop("refs")) or "연결 배송비 전표 없음"
            rows.append(charge)
    for item in report["items"]:
        key = item["uid"],item["order"],item["event"]=="반품/취소"
        line(item, index.pop(key, []))
    for matches in index.values():
        line(None, matches)
    return rows, goods, costs


def review(db, report):
    side, start, end = report["side"], report["start"], report["end"]
    result = dict(name=report["party"], side=side, start=start, end=end, total=report["total"],
                  shipping=report["shipping"], goods=report["goods"], issues=list(report["issues"]),
                  notes=[], rows=[])
    issues, notes = result["issues"], result["notes"]
    parties = db.execute("""SELECT id,code FROM erp.party WHERE name=%s AND
                            (trade_side IS NULL OR trade_side=%s)""", (report["party"],side)).fetchall()
    if len(parties)!=1:
        issues.append("거래처 미등록 또는 동명 · 거래처 확인")
        return result
    party = parties[0]["id"]
    result.update(party=str(party), code=parties[0]["code"])
    if end > datetime.now(KST).date().isoformat():
        issues.append("정산 종료일이 지나지 않았습니다.")
    if db.execute("SELECT 1 FROM (" + ACTIVE + """) c WHERE party=%s AND side=%s
                   AND first_day<=%s AND last_day>=%s""", (str(party),side,end,start)).fetchone():
        issues.append("기존 마감 기간과 겹침")
    drafts = db.execute("""SELECT reference FROM erp.ledger_entry WHERE party_id=%s
        AND kind IN (%s,%s) AND state='draft' AND trade_date BETWEEN %s AND %s ORDER BY serial""",
        (party,side,side+"_return",start,end)).fetchall()
    events = activity(db, party, side, start, end)
    # A new decision invalidates an older preview, even after close and reopen.
    latest = db.execute("""SELECT id FROM erp.action WHERE operation IN ('settlement_close','settlement_reopen')
                         AND payload->>'party'=%s AND payload->>'side'=%s
                         ORDER BY created_at DESC,id DESC LIMIT 1""", (str(party),side)).fetchone()
    result["basis"] = fingerprint([latest, events])
    rows, goods, costs = compare(report, events, party)
    for draft in drafts:
        rows.append(dict(label="초안",detail=draft["reference"],issues=["미확정 전표"],notes=[]))
    if side=="sale":
        for row in check_recoveries(db, party, start, end):
            rows.append(dict(label="실물 회수",uid=row["line_ref"],detail=f"회수 {row['quantity']}개 · 감액 {row['assigned']}개",
                             issues=["회수·반품 수량 차이"],notes=[]))
    if goods != report["goods"]:
        issues.append("상품 합계 차이")
    if costs["shipping"] != report["shipping"]:
        issues.append("배송비 차이")
    if any(r["label"]=="수수료" for r in rows):
        notes.append("수수료 별도 확인 · 정산서에 비교 열이 없어 차액 계산에서 제외")
    blocked = sum(bool(r["issues"]) for r in rows)
    warnings = sum(bool(r["notes"]) for r in rows)
    if blocked:
        issues.append(f"상세 오류 {blocked}건")
    if warnings:
        notes.append(f"상세 확인 {warnings}건")
    amount = goods + costs["shipping"]
    result.update(rows=rows, ledger=amount, ledgerShipping=costs["shipping"], fee=costs["fee"],
                  diff=report["total"]-amount, count=len(report["items"]))
    return result


def fingerprint(value):
    return sha256(json.dumps(value,sort_keys=True,default=str).encode()).hexdigest()


def process(db, actor, reports, mode, headers):
    if not reports or any(r["type"]!="settlement" for r in reports):
        raise Invalid("발주모아 정산서 엑셀 또는 정산서만 담긴 ZIP을 선택하세요.")
    if mode=="preview":
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    elif mode=="apply":
        serialize(db, True)
    else:
        raise Invalid("마감 요청을 확인하세요.")
    selected = int(headers.get("X-Workhub-Index","-1")) if mode=="apply" else None
    if selected is not None and not 0 <= selected < len(reports):
        raise Invalid("마감 대상을 다시 선택하세요.")
    reviews = []
    for i, report in enumerate(reports):
        if selected is not None and i!=selected:
            continue
        result = review(db, report)
        if any(j!=i and other["party"]==report["party"] and other["side"]==report["side"]
               and other["start"]<=report["end"] and other["end"]>=report["start"]
               for j,other in enumerate(reports)):
            result["issues"].append("파일 안에 같은 거래처의 정산기간 중복")
        result["version"] = fingerprint([actor,report,result])
        reviews.append(result)
    if mode=="preview":
        return reviews
    result = reviews[0]
    if result["version"]!=headers.get("X-Workhub-Review") or result["issues"]:
        raise Invalid("대조 결과가 바뀌었거나 오류가 있습니다. 다시 검증하세요.")
    reason = text({"reason":unquote(headers.get("X-Workhub-Reason",""))},"reason",160,optional=not result["notes"])
    # Never retain original files or order details in the decision log.
    payload = {k:v for k,v in result.items() if k not in ("rows","issues")}
    record(db,actor,"settlement_close",dict(payload,reason=reason))
    return {"saved":True}
