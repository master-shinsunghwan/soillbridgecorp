"""Warehouse-specific review of Baljumoa order exports. No external API or finance writes."""
from collections import defaultdict
from datetime import datetime
from hashlib import sha256
import json
from urllib.parse import unquote
from uuid import uuid4

from workhub_erp import Invalid, KST, mutate

LABELS = {"reserve": "주문 예약", "dispatch": "예약 후 출고", "ship": "출고 확정",
          "cancel": "예약 취소", "return": "반품 검수 입고"}


def plan(db, items, warehouse, lock):
    codes = sorted({i["sku"].upper() for i in items})
    if lock:
        # Same lock order as stock policy changes. Re-read balances after acquiring the locks.
        db.execute("""SELECT k.id FROM erp.stock_key k JOIN erp.sku s ON s.id=k.sku_id
            WHERE k.warehouse=%s AND s.code=ANY(%s) ORDER BY k.id FOR UPDATE OF k""", (warehouse, codes))
    stocks = {s["code"]: s for s in db.execute(
        "SELECT * FROM erp.stock WHERE warehouse=%s AND code=ANY(%s)", (warehouse, codes))}
    partners = defaultdict(list)
    for p in db.execute("""SELECT id,name FROM erp.party WHERE trade_side IS DISTINCT FROM 'purchase'
                           AND name=ANY(%s)""", ([i["saleName"] for i in items],)):
        partners[p["name"]].append(p["id"])
    old = {r["line_ref"]: r for r in db.execute(
        "SELECT * FROM erp.reservation WHERE line_ref=ANY(%s)", ([i["uid"] for i in items],))}
    holds = defaultdict(list)
    for h in db.execute("""SELECT * FROM erp.stock_hold WHERE stock_id=ANY(%s::uuid[])
            AND state='approved' AND expires_at>statement_timestamp() AND remaining>0""",
            ([s["id"] for s in stocks.values()],)):
        holds[h["stock_id"], h["party_id"]].append(h)
    today = datetime.now(KST).date().isoformat()
    result = []
    for src in items:
        r = {key: src[key] for key in ("row", "uid", "order", "sku", "saleName", "qty", "trade", "shipped")}
        result.append(r)
        uid, qty, trade = r["uid"], r["qty"], r["trade"]
        stock = stocks.get(r["sku"].upper())
        parties = partners[r["saleName"]]
        prior = old.get(uid)
        if (not uid or not r["order"] or not r["sku"] or not 0 < qty < 10**8 or len(uid)>64
                or any(ord(c)<32 for c in uid+r["order"])):
            r["reason"] = "주문 식별값·수량 확인"
        elif any("중복" in issue for issue in src["issues"]):
            r["reason"] = "파일 내 고유번호 중복"
        elif not stock:
            r["reason"] = "창고·품목코드 불일치"
        elif len(parties) != 1:
            r["reason"] = "매출처 미등록 또는 동명"
        elif trade not in ("매출", "일반", "판매", "취소", "주문취소", "반품", "매출반품"):
            r["reason"] = "거래구분 확인"
        elif not src["ordered"] or src["ordered"] > today or src.get("invalidShipDate") or (
                r["shipped"] and not src["ordered"] <= r["shipped"] <= today):
            r["reason"] = "주문일·출고일 확인"
        elif prior and (prior["balju_order"] != r["order"] or prior["stock_id"] != stock["id"]
                        or prior["party_id"] != parties[0] or prior["quantity"] != qty):
            r["reason"] = "기존 주문행과 불일치 · 수기 확인"
        elif not prior and any("장부입력확인" in issue for issue in src["issues"]):
            r["reason"] = "기장 표시 · 기존 수불 확인"
        if "reason" in r:
            continue
        r.update(stock=str(stock["id"]), party=str(parties[0]), name=stock["name"])
        if prior:
            r["reservation"] = str(prior["id"])
            r["hold"] = str(prior["hold_id"]) if prior["hold_id"] else None
        if trade in ("취소", "주문취소", "반품", "매출반품"):
            if not prior:
                r["reason"] = "연결된 원주문 없음"
            elif "취소" in trade and prior["remaining"] == qty and not r["shipped"]:
                r["action"] = "cancel"
            elif "반품" in trade and prior["shipped"] == qty and not prior["returned"]:
                r["action"] = "return"
            else:
                r["reason"] = "이미 처리 또는 부분 처리 · 원주문 확인"
        elif prior:
            if r["shipped"] and prior["remaining"] == qty:
                r["action"] = "ship"
            else:
                r["reason"] = "기존 예약·출고·취소 내역 확인"
        else:
            # A previous candidate may be unchecked. Never switch a later order
            # to free stock just because the preview allocated the last held unit.
            active = holds[stock["id"], parties[0]]
            if active:
                if len(active)>1 or active[0]["remaining"]<qty:
                    r["reason"] = "복수 홀딩 또는 잔량 부족 · 개별 전환"
                    continue
                r["hold"] = str(active[0]["id"])
                active[0]["remaining"] -= qty
            elif stock["available"] < qty:
                r["reason"] = "판매가능 재고 부족"
                continue
            else:
                stock["available"] -= qty
            r["action"] = "dispatch" if r["shipped"] else "reserve"
        if "action" in r:
            r["label"] = LABELS[r["action"]]
            if r.get("hold") and not prior:
                r["label"] = "홀딩 전환" + (" 후 출고" if r["shipped"] else "")
    return result


def process(db, actor, reports, mode, headers):
    if len(reports)!=1 or reports[0]["type"]!="orders" or mode not in ("preview", "apply"):
        raise Invalid("발주모아 주문 내역 엑셀 한 개를 선택하세요.")
    items = reports[0]["items"]
    warehouse = unquote(headers.get("X-Workhub-Warehouse", ""))
    if not warehouse or len(warehouse)>40 or len(items)>500:
        raise Invalid("자사 창고를 선택하고 주문을 500행 이하로 나누세요.")
    if mode == "preview":
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    rows = plan(db, items, warehouse, mode == "apply")
    # Compare the reviewed mapping, including hold identity and operation, before writing.
    version = sha256(json.dumps([warehouse, rows], sort_keys=True).encode()).hexdigest()
    if mode == "preview":
        return {"rows": rows, "version": version}
    if headers.get("X-Workhub-Review") != version:
        raise Invalid("주문·재고·홀딩이 변경되었습니다. 다시 대조하세요.")
    selected = json.loads(headers.get("X-Workhub-Rows", "[]"))
    if (not isinstance(selected,list) or not 1<=len(selected)<=100
            or any(type(i) is not int for i in selected) or len(selected)!=len(set(selected))):
        raise Invalid("반영할 주문을 1~100행 선택하세요.")
    chosen = [r for r in rows if r["row"] in selected and "action" in r]
    if len(chosen)!=len(selected):
        raise Invalid("반영할 수 없는 주문이 선택되었습니다.")
    for r in chosen:
        action = r["action"]
        common = dict(qty=r["qty"], stock=r["stock"], note="발주모아 "+r["uid"])
        if action in ("reserve", "dispatch"):
            mutate(db, actor, dict(common, op="reserve", request=str(uuid4()), party=r["party"],
                                   hold=r.get("hold"), line=r["uid"]), source_order=r["order"])
            if action=="reserve":
                continue
            order = db.execute("SELECT id FROM erp.reservation WHERE line_ref=%s", (r["uid"],)).fetchone()
            r["reservation"] = str(order["id"])
            action = "ship"
        mutate(db, actor, dict(common, op=action, request=str(uuid4()), order=r["reservation"]))
    return {"applied": len(chosen)}
