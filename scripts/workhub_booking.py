"""Pair two original Baljumoa exports with shipment and verified ledger history."""
from collections import Counter, defaultdict
from datetime import datetime
from hashlib import sha256
import json
from uuid import uuid4

from workhub_balju import parse_upload
from workhub_erp import Invalid, KST, mutate
from workhub_ledger import MAX_AMOUNT, last_trade


def sources(raw, headers):
    split = int(headers.get("X-Workhub-Split", "0"))
    if not 0 < split < len(raw):
        raise Invalid("두 파일을 다시 선택하세요.")
    reports = parse_upload(raw[:split]) + parse_upload(raw[split:])
    if len(reports) != 2 or {r["type"] for r in reports} != {"prices", "orders"}:
        raise Invalid("주문 내역과 매입·매출 단가 파일을 한 개씩 선택하세요.")
    if any(len(r["items"]) > 500 for r in reports):
        raise Invalid("자동 기장은 파일별 500행 이하로 나눠 검토하세요.")
    return {r["type"]: r["items"] for r in reports}


def group(rows, key):
    result = defaultdict(list)
    for row in rows:
        result[row[key]].append(row)
    return result


def review(db, data, source, use_movement_day, lock):
    orders, prices = (group(data[k], "uid") for k in ("orders", "prices"))
    uids = sorted(orders.keys() | prices.keys())
    reference_counts = Counter(uid.lower() for uid in uids)
    codes = sorted({i["sku"].upper() for i in data["prices"]})
    names = {r[k] for r in data["orders"] for k in ("saleName", "purchaseName")}
    parties = group(db.execute("SELECT id,name,trade_side FROM erp.party WHERE name=ANY(%s)", (list(names),)), "name")

    def matching(name, side):
        return [p for p in parties[name] if p["trade_side"] in (None, side)]
    products = {p["code"]: p for p in db.execute(
        "SELECT id,code,name FROM erp.sku WHERE code=ANY(%s) ORDER BY id" +
        (" FOR UPDATE" if lock else ""), (codes,))}
    if lock:
        db.execute("""SELECT k.id FROM erp.stock_key k JOIN erp.reservation r ON r.stock_id=k.id
                      WHERE r.line_ref=ANY(%s) ORDER BY k.id FOR UPDATE OF k""", (uids,))
    reservations = {r["line_ref"]: r for r in db.execute("""
        SELECT r.*,k.sku_id FROM erp.reservation r JOIN erp.stock_key k ON r.stock_id=k.id
        WHERE r.line_ref=ANY(%s)""", (uids,))}
    shipments = group(db.execute("""
        SELECT f.*,EXISTS (SELECT 1 FROM erp.ledger_entry e WHERE e.movement_id=f.action_id
            AND e.state<>'discarded' AND e.reversal_id IS NULL) AS used
        FROM erp.fulfilment f WHERE f.operation='ship' AND f.line_ref=ANY(%s)""", (uids,)), "line_ref")
    existing = {(r["kind"],r["balju_line"]): r for r in db.execute("""
        SELECT a.kind,a.balju_line,a.balju_order,a.party_id,a.sku_id,a.state,a.reference,
               sum(e.quantity) AS qty,sum(e.gross) AS amount
        FROM erp.ledger_entry a JOIN erp.ledger_entry e
          ON e.id=a.id OR (a.balju_link IS NOT NULL AND e.balju_link=a.balju_link)
        WHERE a.balju_line=ANY(%s) AND a.state<>'discarded' AND a.reversal_id IS NULL
        GROUP BY a.id""", (uids,))}
    refs = {("BM-"+tag+"-"+uid).lower() for uid in uids for tag in ("P","S")}
    taken = {r["ref"] for r in db.execute("""SELECT lower(reference) AS ref FROM erp.ledger_entry
        WHERE state<>'discarded' AND lower(reference)=ANY(%s)""", (list(refs),))}
    today = datetime.now(KST).date().isoformat()
    history = {}
    result = []
    for uid in uids:
        item = (prices[uid] or orders[uid])[0]
        order = orders[uid][0] if orders[uid] else {}
        product = products.get(item["sku"].upper())
        shipped = order.get("shipped", "")
        reserved = reservations.get(uid)
        errors = []
        if not prices[uid] or not orders[uid]:
            errors.append("단가 파일에 없음" if not prices[uid] else "주문 파일에 없음")
        elif len(prices[uid]) != 1 or len(orders[uid]) != 1 or reference_counts[uid.lower()] != 1:
            errors.append("상품 고유번호 중복")
        elif (not uid or not item["order"] or len(uid)>59 or len(item["order"])>100
              or any(ord(c)<32 for c in uid+item["order"]) or not 0 < item["qty"] < 10**8):
            errors.append("주문 식별값·수량 확인")
        elif (order["order"] != item["order"] or order["sku"].upper() != item["sku"].upper()
              or order["qty"] != item["qty"]):
            errors.append("주문번호·품목·수량 불일치")
        elif order["issues"] or item["issues"]:
            errors.extend(order["issues"] + item["issues"])
        elif order["trade"] not in ("매출","판매","일반"):
            errors.append("거래구분 확인")
        elif not order["ordered"] or not shipped or not order["ordered"] <= shipped <= today:
            errors.append("미출고 또는 거래일 확인")
        elif not product:
            errors.append("미등록 품목")
        elif source == "direct" and reserved:
            errors.append("ERP 예약 존재 · 자사 출고 확인")
        elif source == "warehouse" and (
                not reserved or reserved["balju_order"] != item["order"] or reserved["sku_id"] != product["id"]
                or reserved["quantity"] != item["qty"] or reserved["shipped"] != item["qty"]
                or reserved["returned"] or len(shipments[uid]) != 1
                or shipments[uid][0]["quantity"] != item["qty"]):
            errors.append("자사 출고 미일치 · 미출고·분할·반품 확인")
        elif reserved and (len(matching(order["saleName"], "sale")) != 1 or
                           reserved["party_id"] != matching(order["saleName"], "sale")[0]["id"]):
            errors.append("출고 매출처 불일치")
        for kind, tag in (("purchase","P"), ("sale","S")):
            value = item.get(kind, {})
            name = order.get(kind+"Name","")
            company = matching(name, kind)
            row = dict(uid=uid, order=item["order"], code=item["sku"], qty=item["qty"],
                       kind=kind, name=name, amount=value.get("amount"), unit=value.get("price"),
                       shipped=shipped, date=shipped, state="check", reasons=list(errors))
            result.append(row)
            reasons = row["reasons"]
            if reasons:
                continue
            if len(company) != 1:
                reasons.append("거래처 미등록 또는 동명")
            if kind == "sale" and item["seller"] != name:
                reasons.append("판매사와 매출처 불일치")
            if not value["ok"] or not 0 < value["amount"] <= MAX_AMOUNT:
                reasons.append("단가 × 수량과 상품금액 확인")
            if reasons:
                continue
            party, sku = company[0]["id"], product["id"]
            row.update(party=str(party), sku=str(sku), product=product["name"], reference=f"BM-{tag}-{uid}")
            old = existing.get((kind,uid))
            if old:
                if (old["balju_order"],old["party_id"],old["sku_id"],old["qty"],old["amount"]) == (
                        row["order"],party,sku,row["qty"],row["amount"]):
                    row.update(state="existing",reference=old["reference"])
                    reasons.append("초안" if old["state"]=="draft" else "확정")
                else:
                    reasons.append("기존 전표와 원본 불일치")
                continue
            if row["reference"].lower() in taken:
                reasons.append("전표번호 중복")
            if reserved and kind == "sale":
                move = shipments[uid][0]
                row["movement"] = str(move["action_id"])
                if move["used"]:
                    reasons.append("이미 기장된 출고 · 기존 연결 확인")
                if move["moved_on"].isoformat() > shipped:
                    if not use_movement_day:
                        reasons.append("ERP 수불일이 늦음 · 일자 확인")
                    else:
                        row["date"] = move["moved_on"].isoformat()
            key = (party,sku,kind,row["date"])
            if key not in history:
                history[key] = last_trade(db,*key)
            prior = history[key]
            if not prior:
                reasons.append("첫 거래 · 단가·세액 확인")
            else:
                row.update(basis=str(prior["id"]), priorRef=prior["reference"], priorDate=str(prior["trade_date"]),
                           priorAmount=prior["gross"], priorQty=prior["quantity"])
                if prior["gross"] != row["unit"]*prior["quantity"]:
                    reasons.append("기존 단가와 차이")
                else:
                    row["price"] = prior["price"]
                    row["tax"] = row["amount"] - row["price"]*row["qty"]
            if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE party_id=%s AND sku_id=%s AND kind=%s
                    AND trade_date BETWEEN %s::date-7 AND %s::date+7 AND state<>'discarded'
                    AND reversal_id IS NULL AND balju_link IS NULL AND balju_line IS NULL
                    AND quantity<=%s AND gross<=%s LIMIT 1""", (*key,row["date"],row["qty"],row["amount"])).fetchone():
                reasons.append("수기 전표 후보 · 기존 연결 확인")
            if not reasons:
                row["state"] = "ready"
    return result


def process(db, actor, data, mode, headers):
    source = headers.get("X-Workhub-Source")
    if source not in ("warehouse","direct") or mode not in ("preview","apply"):
        raise Invalid("기장 대상과 출고 기준을 확인하세요.")
    use_day = headers.get("X-Workhub-Movement-Day") == "1"
    if mode == "preview":
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    rows = review(db, data, source, use_day, mode=="apply")
    version = sha256(json.dumps([actor,source,use_day,rows], sort_keys=True).encode()).hexdigest()
    if mode == "preview":
        return {"rows": rows, "version": version}
    if version != headers.get("X-Workhub-Review"):
        raise Invalid("출고·단가·전표가 달라졌습니다. 다시 대조하세요.")
    selected = json.loads(headers.get("X-Workhub-Rows","[]"))
    if (not isinstance(selected,list) or not 1 <= len(selected) <= 100
            or any(type(i) is not int or i<0 or i>=len(rows) or rows[i]["state"]!="ready" for i in selected)
            or len(set(selected))!=len(selected)):
        raise Invalid("작성 가능한 전표를 1~100건 선택하세요.")
    batch = str(uuid4())
    for i in sorted(selected):
        row = rows[i]
        data = {k: row[k] for k in ("kind","party","sku","qty","price","tax","date","reference")}
        data.update(op="draft", request=str(uuid4()), baljuLine=row["uid"], baljuOrder=row["order"],
                    baljuAmount=row["amount"], memo="발주모아 "+row["order"], bookingBatch=batch,
                    bookingBasis=row["basis"], source=source, shipped=row["shipped"])
        if row.get("movement"):
            data["movement"] = row["movement"]
        mutate(db, actor, data)
    return {"count": len(selected), "batch": batch}
