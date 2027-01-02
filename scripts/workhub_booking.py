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
        """SELECT s.id,s.code,s.name,(SELECT a.payload->'taxFree'='true'::jsonb
            FROM erp.item_profile i JOIN erp.action a ON a.id=i.id WHERE i.sku_id=s.id
            ORDER BY i.revision DESC LIMIT 1) AS exempt
            FROM erp.sku s WHERE s.code=ANY(%s) ORDER BY s.id""" +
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
               (SELECT jsonb_build_object('own', saved.payload->'exclusiveDelivery',
                                          'fee', saved.payload->'reviewedFreight',
                                          'combined', saved.payload->'combinedApproved')
                FROM erp.action saved WHERE saved.id=a.id AND saved.payload ? 'bookingBatch'
                  AND saved.payload ? 'reviewedFreight') AS delivery,
               sum(e.quantity) AS qty,
               sum(CASE WHEN e.balju_line IS NOT NULL AND origin.payload ? 'baljuLine'
                        THEN (origin.payload->>'baljuAmount')::bigint ELSE e.gross END) AS amount
        FROM erp.ledger_entry a JOIN erp.ledger_entry e
          ON e.id=a.id OR (a.balju_link IS NOT NULL AND e.balju_link=a.balju_link)
        JOIN erp.action origin ON origin.id=e.id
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
            if order.get("combined"):
                row["combined"] = True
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
                same_item = (old["balju_order"],old["party_id"],old["sku_id"]) == (row["order"],party,sku)
                if same_item:
                    # This comparison uses the reviewed gross before ERP tax rounding.
                    row["linkedReview"] = dict(reference=old["reference"], state=old["state"],
                                               qty=int(old["qty"]), amount=int(old["amount"]))
                    delivery = old["delivery"]
                    if (delivery and type(delivery["fee"]) is int and 0 <= delivery["fee"] <= MAX_AMOUNT
                            and type(delivery["own"]) is bool and type(delivery["combined"]) is bool):
                        row["linkedReview"]["delivery"] = delivery
                if same_item and (old["qty"],old["amount"]) == (row["qty"],row["amount"]):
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
                           priorAmount=prior["reviewed_amount"] or prior["gross"], priorQty=prior["quantity"])
                if row["priorAmount"] != row["unit"]*prior["quantity"]:
                    reasons.append("기존 단가와 차이")
                else:
                    row["price"] = prior["price"]
                    supply = row["price"] * row["qty"]
                    row["tax"] = row["amount"] - supply
                    row["exempt"] = bool(product["exempt"])
                    gross = (row["amount"] + 5) // 10 * 10
                    if row["tax"] < 0 or gross < supply or gross > MAX_AMOUNT:
                        reasons.append("품목별 10원 반올림 후 세액 또는 합계 확인")
                    elif row["exempt"] and not row["tax"] and gross != supply:
                        reasons.append("면세 품목의 공급가액 확인")
                    else:
                        row.update(erpAmount=gross, erpTax=gross-supply)
            if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE party_id=%s AND sku_id=%s AND kind=%s
                    AND trade_date BETWEEN %s::date-7 AND %s::date+7 AND state<>'discarded'
                    AND reversal_id IS NULL AND balju_link IS NULL AND balju_line IS NULL
                    AND quantity<=%s AND gross<=%s LIMIT 1""", (
                        *key,row["date"],row["qty"],max(row["amount"], (row["amount"] + 5) // 10 * 10))).fetchone():
                reasons.append("수기 전표 후보 · 기존 연결 확인")
            if not reasons:
                row["state"] = "ready"
    return result


def _freight_fields(item):
    if type(item.get("ex")) is not bool or type(item.get("individualBlocked", False)) is not bool:
        return None
    fee = item.get("individual")
    blocked = item.get("individualBlocked", False)
    if blocked or type(fee) is not int or not 0 <= fee <= MAX_AMOUNT:
        fee = None
    return item["ex"], fee, blocked


def _unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("운임표 중복 필드")
    return result


def _read_freight(path, codes):
    # Administrator-provided, rate-only projection. Never combine two revisions.
    with path.open("rb") as handle:
        raw = handle.read(8*1024*1024+1)
    if len(raw) > 8*1024*1024:
        raise ValueError("운임표 용량")
    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
    if (not isinstance(doc, dict) or set(doc) != {"format", "items"}
            or doc["format"] != "workhub-freight-v1" or not isinstance(doc["items"], list)
            or not doc["items"]):
        raise ValueError("운임표 형식")
    rates, seen = {}, set()
    for item in doc["items"]:
        if not isinstance(item, dict) or set(item) != {"code","ex","individual","individualBlocked"}:
            raise ValueError("운임표 열")
        code = item["code"]
        values = _freight_fields(item)
        if (not isinstance(code, str) or not code or code.strip() != code or code in seen
                or any(ord(ch) < 32 for ch in code) or not values
                or item["individual"] is not None and values[1] is None):
            raise ValueError("상품코드 또는 운임 확인")
        seen.add(code)
        if code in codes:
            rates[code] = values
    return rates


def product_freight(codes):
    """Read only the same product-code fields as Workhub's shipping facts.
    Never open the operational ledger or substitute carton/import costs."""
    import sqlite3
    from workhub_delivery_app import CONFIG_DIR
    from workhub_product_search import DATABASE_NAME, open_readonly
    projection = CONFIG_DIR / "dispatch_freight.json"
    if projection.is_file():
        try:
            return _read_freight(projection, set(codes))
        except (OSError, ValueError, RecursionError):
            # A malformed projection must never silently revert to older prices.
            raise Invalid("제품별 운임표 형식 또는 상품코드 중복을 확인하세요.") from None
    path = CONFIG_DIR / DATABASE_NAME
    if not path.is_file():
        return {}
    rates = {}
    try:
        with open_readonly(path) as catalog:
            for code in set(codes):
                matches = catalog.execute("SELECT data FROM products WHERE code=? LIMIT 2", (code,)).fetchall()
                if len(matches) != 1:
                    continue
                item = json.loads(matches[0][0])
                if isinstance(item, dict) and item.get("code") == code:
                    values = _freight_fields(item)
                    if values:
                        rates[code] = values
    except (sqlite3.Error, ValueError, OSError):
        return {}
    return rates


def freight_ref(row):
    key = json.dumps([row["kind"], row["party"], row["order"]], ensure_ascii=False)
    return "BM-F-" + sha256(key.encode()).hexdigest()[:40]


def dispatch_groups(db, rows):
    # review() emits purchase then sale, even when one of them is blocked.
    rates = product_freight([r["code"] for r in rows if r["state"] == "ready"])
    orders = defaultdict(list)
    suppliers, sellers = defaultdict(set), defaultdict(set)
    for i in range(0, len(rows), 2):
        purchase, sale = rows[i:i+2]
        order = sale["order"]
        buyer, seller = purchase["name"], sale["name"]
        orders[order, buyer, seller].append(i)
        suppliers[order, seller].add(buyer)
        sellers[order, buyer].add(seller)
    groups = []
    references = []
    for (order, buyer, seller), lines in orders.items():
        purchases = [rows[i] for i in lines]
        sales = [rows[i+1] for i in lines]
        # A rechecked parcel must not inherit today's partial rate lookup from
        # unrelated ready orders. Reviewed ownership never authorizes a new write.
        if all(r["state"] == "existing" for r in sales) and (
                not buyer or all(r["state"] == "existing" for r in purchases)):
            rules = [(r.get("linkedReview", {}).get("delivery", {}).get("own"), None, False)
                     for r in sales]
        else:
            rules = [rates.get(r["code"], (None, None, False)) for r in sales]
        exclusive = {rule[0] for rule in rules}
        own = exclusive == {True}
        # A shipping policy must never suppress a real, priced purchase.
        sale_only = own and not any(r["name"] for r in purchases)
        required = sales if sale_only else sales + purchases
        issues = []
        if any(r["state"] != "ready" for r in required):
            issues.append("기존 전표 또는 원본 대조 필요")
        if len(lines)==1 and rules[0][2] and not sales[0].get("combined"):
            issues.append("개별배송 불가 · 포장 방식 확인")
        if (len(suppliers[order, seller]) != 1 or (not sale_only and len(sellers[order, buyer]) != 1) or
                len({r.get("party") for r in sales}) != 1 or
                (not sale_only and len({r.get("party") for r in purchases}) != 1) or
                len({r["shipped"] for r in sales}) != 1 or len(exclusive) > 1):
            issues.append("업체·출고일·배송 기준 혼합")
        fees = {rule[1] for rule in rules}
        blocked = [rule[2] for rule in rules]
        g = dict(lines=lines, saleOnly=sale_only, own=own if None not in exclusive else None,
                 fee=rules[0][1] if len(fees)==1 else None,
                 lineFees=[rule[1] for rule in rules], blocked=blocked,
                 combined=len(lines)>1 or any(r.get("combined") for r in sales), issues=issues)
        groups.append(g)
        if not issues:
            refs = [freight_ref(r) for r in ([sales[0]] if own else [purchases[0], sales[0]])]
            references.extend(refs)
            g["_refs"] = refs
    # A second export may contain other lines of the same parcel, including
    # a previous explicit zero charge. Do not bill it again.
    if references:
        taken = {r["ref"] for r in db.execute("""
            SELECT e.reference AS ref FROM erp.ledger_entry e
              WHERE e.state<>'discarded' AND e.reversal_id IS NULL AND e.reference=ANY(%s)
            UNION SELECT a.payload->>'freightKey' FROM erp.action a JOIN erp.ledger_entry e ON e.id=a.id
              WHERE e.state<>'discarded' AND e.reversal_id IS NULL AND a.payload->>'freightKey'=ANY(%s)
            """, (references, references))}
        for g in groups:
            if taken.intersection(g.pop("_refs", [])):
                g["issues"].append("동일 업체·주문번호 배송비 처리 이력")
    return groups


def dispatch_apply(db, actor, rows, groups, selected, edits, batch, source):
    # Each group is indivisible. Prices are tax-inclusive source units. Preserve
    # the prior supply/gross ratio. draft() checks this exact amount before rounding.
    if not isinstance(edits, list) or not edits or len(edits)>100:
        raise Invalid("출고 검토 항목을 확인하세요.")
    indexed = {g["lines"][0]: g for g in groups}
    products, costs = {}, []
    for edit in edits:
        if not isinstance(edit,list) or len(edit)!=5:
            raise Invalid("배송비 검토 형식을 확인하세요.")
        key, fee, approved, details, own = edit
        g = indexed.get(key) if type(key) is int else None
        if (not g or g["issues"] or type(own) is not bool or (g["own"] is not None and g["own"]!=own)
                or type(fee) is not int or not 0 <= fee <= MAX_AMOUNT or
                type(approved) is not bool or (g["combined"] and not approved) or
                not isinstance(details,list) or len(details)!=len(g["lines"])):
            raise Invalid("출고·합포 확인과 택배비를 다시 확인하세요.")
        for i, values, original_fee in zip(g["lines"], details, g["lineFees"]):
            if not isinstance(values,list) or len(values)!=3 or any(type(n) is not int for n in values):
                raise Invalid("수량·단가를 확인하세요.")
            qty, buy, sell = values
            if not 0 < qty < 10**8 or (rows[i+1].get("movement") and qty!=rows[i+1]["qty"]):
                raise Invalid("자사 출고 수량은 수불 내역과 일치해야 합니다.")
            for index, unit in ((i,buy),(i+1,sell)):
                if index==i and g["saleOnly"]:
                    continue
                r = rows[index]
                if index in products or not 0 < unit*qty <= MAX_AMOUNT:
                    raise Invalid("품목 중복 또는 금액 범위를 확인하세요.")
                price = (unit*r["price"] + r["unit"]//2)//r["unit"]
                if not 0 < price <= unit:
                    raise Invalid("공급단가와 세액을 확인하세요.")
                amount = unit*qty
                original = dict(qty=r["qty"], unit=r["unit"], amount=r["amount"], fee=original_fee)
                memo = "발주모아 "+r["order"]
                if (qty, unit)!=(r["qty"], r["unit"]):
                    memo += f' · 수정 전 {r["qty"]}×{r["unit"]}원'
                products[index] = dict(kind=r["kind"], party=r["party"], sku=r["sku"], qty=qty,
                    price=price, tax=amount-price*qty, date=r["date"], reference=r["reference"],
                    baljuLine=r["uid"], baljuOrder=r["order"], baljuAmount=amount, memo=memo,
                    bookingBasis=r["basis"], shipped=r["shipped"], originalBooking=original,
                    freightKey=freight_ref(r), reviewedFreight=fee, combinedApproved=approved, exclusiveDelivery=own,
                    **({"movement":r["movement"]} if r.get("movement") else {}))
        if fee:
            for i in ([key+1] if own else [key,key+1]):
                r = rows[i]
                costs.append(dict(kind=r["kind"],party=r["party"],date=r["date"],qty=1,
                    price=fee,tax=0,costType="shipping",reference=freight_ref(r),shipped=r["shipped"],
                    memo="발주모아 택배비 "+r["order"]+(" · 합포 확인" if g["combined"] else ""),
                    reviewedFreight=fee, combinedApproved=approved))
    if set(products)!=set(selected) or len(products)+len(costs)>100:
        raise Invalid("업체별 주문 전체와 배송비를 포함해 100건 이내로 선택하세요.")
    for data in [*products.values(), *costs]:
        mutate(db, actor, dict(data, op="draft", request=str(uuid4()), bookingBatch=batch, source=source))
    return {"count":len(products)+len(costs), "batch":batch}


def process(db, actor, data, mode, headers):
    source = headers.get("X-Workhub-Source")
    if source not in ("warehouse","direct") or mode not in ("preview","apply"):
        raise Invalid("기장 대상과 출고 기준을 확인하세요.")
    use_day = headers.get("X-Workhub-Movement-Day") == "1"
    if mode == "preview":
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    rows = review(db, data, source, use_day, mode=="apply")
    daily = headers.get("X-Workhub-Dispatch")
    if daily is not None and mode == "apply":
        db.execute("SELECT pg_advisory_xact_lock(14001,21)")
    groups = dispatch_groups(db, rows) if daily is not None else []
    version = sha256(json.dumps([actor,source,use_day,rows,groups], sort_keys=True).encode()).hexdigest()
    if mode == "preview":
        return {"rows": rows, "version": version, "dispatch":groups}
    if version != headers.get("X-Workhub-Review"):
        raise Invalid("출고·단가·전표가 달라졌습니다. 다시 대조하세요.")
    selected = json.loads(headers.get("X-Workhub-Rows","[]"))
    if (not isinstance(selected,list) or not 1 <= len(selected) <= 100
            or any(type(i) is not int or i<0 or i>=len(rows) or rows[i]["state"]!="ready" for i in selected)
            or len(set(selected))!=len(selected)):
        raise Invalid("작성 가능한 전표를 1~100건 선택하세요.")
    batch = str(uuid4())
    if daily is not None:
        return dispatch_apply(db, actor, rows, groups, selected, json.loads(daily), batch, source)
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
