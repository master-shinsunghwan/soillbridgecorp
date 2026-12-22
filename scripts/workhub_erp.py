"""Workhub ERP: explicit DSN only. No fallback to the Workhub database."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent
FINANCE = {"cash_book", "draft", "post", "discard", "reverse", "archive_statement"}
OPERATIONS = {
    **dict.fromkeys(FINANCE, "erp_finance_write"),
    "party": "erp_manage", "sku": "erp_manage", "receive": "erp_manage",
    "approve": "erp_manage", "release": "erp_manage", "reserve": "erp_manage",
    "cancel": "erp_manage", "ship": "erp_manage", "return": "erp_manage",
    "inspect": "erp_manage", "hold": "erp_hold",
}


class Invalid(ValueError):
    pass


def enabled():
    return bool(os.getenv("WORKHUB_ERP_DSN", "").strip())


def connect():
    import psycopg
    from psycopg.rows import dict_row
    return psycopg.connect(os.environ["WORKHUB_ERP_DSN"], row_factory=dict_row,
                            connect_timeout=4, options="-c statement_timeout=8000")


def install():
    with connect() as db:
        for name in ("001_inventory.sql", "002_ledger.sql", "003_prices.sql", "004_fulfilment.sql",
                     "005_statements.sql"):
            db.execute((ROOT / "erp" / name).read_text(encoding="utf8"))


def text(data, key, limit=80, optional=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value.strip()) > limit or any(ord(c) < 32 for c in value):
        raise Invalid(f"입력 형식 또는 길이를 확인하세요. 최대 {limit}자입니다.")
    if not optional and not value.strip():
        raise Invalid("필수 항목을 입력해 주세요.")
    return value.strip()


def number(data, key="qty", minimum=1):
    q = data.get(key)
    if type(q) is not int or not minimum <= q <= 99999999:
        raise Invalid(f"수량은 {minimum} 이상 99,999,999 이하의 정수로 입력하세요.")
    return q


def ident(data, key):
    try:
        return UUID(text(data, key, 36))
    except ValueError:
        raise Invalid("선택한 항목을 다시 확인하세요.") from None


def get(db, query, args):
    row = db.execute(query, args).fetchone()
    if not row:
        raise Invalid("대상 자료를 찾을 수 없습니다. 새로고침 후 다시 선택하세요.")
    return row


def snapshot(db, permissions=("erp_view",)):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    result = {
        "asOf": datetime.now(KST).isoformat(timespec="seconds"),
        "parties": db.execute("SELECT * FROM erp.party ORDER BY name,code").fetchall(),
        "stock": [], "holds": [], "orders": [], "moves": [],
    }
    if "erp_finance_view" in permissions:
        import workhub_ledger
        result["finance"] = workhub_ledger.read(db)
        if "erp_view" in permissions:
            result["fulfilment"] = db.execute(
                "SELECT * FROM erp.fulfilment ORDER BY created_at,action_id").fetchall()
    if "erp_view" not in permissions:
        return result
    return {
        **result,
        "stock": db.execute("SELECT * FROM erp.stock ORDER BY warehouse,code").fetchall(),
        "holds": db.execute("""
            SELECT h.*,p.name AS party,
              CASE WHEN state='released' THEN state WHEN remaining=0 THEN 'used'
                   WHEN expires_at <= now() THEN 'expired' ELSE state END AS status
            FROM erp.stock_hold h JOIN erp.party p ON p.id=h.party_id
            ORDER BY h.created_at DESC""").fetchall(),
        "orders": db.execute("""
            SELECT r.*,p.name AS party FROM erp.reservation r
            JOIN erp.party p ON p.id=r.party_id ORDER BY r.created_at DESC""").fetchall(),
        "moves": db.execute("""
            SELECT m.*,a.actor,a.operation,a.created_at,p.name AS party,r.line_ref
            FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id
            LEFT JOIN erp.party p ON p.id=m.party_id
            LEFT JOIN erp.reservation r ON r.id=m.reservation_id
            ORDER BY a.created_at DESC LIMIT 500""").fetchall(),
    }


def mutate(db, actor, data):
    from psycopg.types.json import Jsonb
    op = data["op"]
    if op not in OPERATIONS:
        raise Invalid("지원하지 않는 업무입니다.")
    uid = ident(data, "request")
    new = db.execute("""
        INSERT INTO erp.action(id,actor,operation,payload) VALUES (%s,%s,%s,%s)
        ON CONFLICT DO NOTHING RETURNING id""", (uid, actor, op, Jsonb(data))).fetchone()
    if not new:
        old = get(db, "SELECT actor,payload FROM erp.action WHERE id=%s", (uid,))
        if old["actor"] != actor or old["payload"] != data:
            raise Invalid("기존 요청과 내용이 다릅니다. 처리 결과를 먼저 확인하세요.")
        return {"duplicate": True}
    if op in FINANCE:
        import workhub_ledger
        return workhub_ledger.apply(db, uid, data)
    if op == "party":
        db.execute("INSERT INTO erp.party(code,name) VALUES (%s,%s)",
                   (text(data, "code", 32).upper(), text(data, "name")))
        return {"saved": True}
    if op == "sku":
        product = get(db, """
            INSERT INTO erp.sku(code,name,unit,safety) VALUES (%s,%s,%s,%s)
            ON CONFLICT(code) DO UPDATE SET code=excluded.code
            RETURNING id,name,unit,safety""",
            (text(data, "code", 32).upper(), text(data, "name"), text(data, "unit", 10),
             number(data, "safety", 0)))
        if any(product[k] != (data[k].strip() if k != "safety" else data[k])
               for k in ("name", "unit", "safety")):
            raise Invalid("기존 품목코드입니다. 품목명·단위·안전재고를 동일하게 입력하세요.")
        db.execute("INSERT INTO erp.stock_key(sku_id,warehouse) VALUES (%s,%s)",
                   (product["id"], text(data, "warehouse", 40)))
        return {"saved": True}

    stock = ident(data, "stock")
    # Serialize every quantity change for this SKU and warehouse before reading balances.
    get(db, "SELECT id FROM erp.stock_key WHERE id=%s FOR UPDATE", (stock,))
    balance = get(db, "SELECT * FROM erp.stock WHERE id=%s", (stock,))
    note = text(data, "note", 180, optional=op not in ("receive", "hold", "return"))
    q = number(data) if op not in ("approve", "release") else 0
    party = hold = order = None
    delta = blocked = 0
    if op in ("ship", "return", "cancel"):
        order = ident(data, "order")
        row = get(db, "SELECT * FROM erp.reservation WHERE id=%s AND stock_id=%s", (order, stock))
        party, hold = row["party_id"], row["hold_id"]
        if op == "return":
            if q > row["shipped"] - row["returned"]:
                raise Invalid("회수할 수 있는 출고 수량을 초과했습니다.")
            delta = blocked = q
            db.execute("UPDATE erp.reservation SET returned=returned+%s WHERE id=%s", (q, order))
        else:
            if row["remaining"] < q:
                raise Invalid("남아 있는 예약 수량을 초과했습니다.")
            if op == "ship":
                delta = -q
            elif hold:
                db.execute("""UPDATE erp.stock_hold SET remaining=remaining+%s
                    WHERE id=%s AND state='approved' AND expires_at>clock_timestamp()""", (q, hold))
            db.execute("""UPDATE erp.reservation SET remaining=remaining-%s,shipped=shipped+%s
                          WHERE id=%s""", (q, -delta, order))
    elif op == "receive":
        delta = q
    elif op == "inspect":
        if q > balance["blocked"]:
            raise Invalid("검수 대기 수량을 초과했습니다.")
        blocked = -q
    elif op == "hold":
        party = ident(data, "party")
        try:
            expiry = datetime.strptime(text(data, "expiry"), "%Y-%m-%dT%H:%M").replace(tzinfo=KST)
        except ValueError:
            raise Invalid("만료 일시를 확인하세요.") from None
        if expiry <= datetime.now(KST):
            raise Invalid("만료 일시는 현재보다 늦어야 합니다.")
        hold = get(db, """INSERT INTO erp.stock_hold
            (stock_id,party_id,quantity,remaining,requester,expires_at,state,reason)
            VALUES (%s,%s,%s,%s,%s,%s,'pending',%s) RETURNING id""",
            (stock, party, q, q, actor, expiry, note))["id"]
    elif op in ("approve", "release"):
        hold = ident(data, "hold")
        row = get(db, """SELECT * FROM erp.stock_hold WHERE id=%s AND stock_id=%s
                        AND expires_at>clock_timestamp() AND remaining>0 AND state<>'released'""", (hold, stock))
        party, q = row["party_id"], row["remaining"]
        if op == "approve":
            if row["state"] != "pending" or row["requester"] == actor:
                raise Invalid("다른 담당자가 요청한 승인 대기 건만 승인할 수 있습니다.")
            if q > balance["available"]:
                raise Invalid("판매가능 수량을 초과했습니다.")
        db.execute("UPDATE erp.stock_hold SET state=%s WHERE id=%s",
                   ("approved" if op == "approve" else "released", hold))
    elif op == "reserve":
        party = ident(data, "party")
        if data.get("hold"):
            hold = ident(data, "hold")
            if not db.execute("""UPDATE erp.stock_hold SET remaining=remaining-%s
                    WHERE id=%s AND stock_id=%s AND party_id=%s AND state='approved'
                    AND expires_at>clock_timestamp() AND remaining>=%s""",
                    (q, hold, stock, party, q)).rowcount:
                raise Invalid("홀딩 업체, 수량, 만료 시각을 다시 확인하세요.")
        elif q > balance["available"]:
            raise Invalid("판매가능 수량을 초과했습니다.")
        order = get(db, """INSERT INTO erp.reservation
            (stock_id,party_id,hold_id,line_ref,quantity,remaining)
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
            (stock, party, hold, text(data, "line", 64), q, q))["id"]
    db.execute("""INSERT INTO erp.stock_move
        (action_id,stock_id,party_id,hold_id,reservation_id,quantity,delta,blocked_delta,note)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (uid, stock, party, hold, order, q, delta, blocked, note))
    return {"saved": True}

def handle(handler, user, post=False):
    if not enabled():
        handler.send_json({"error": "ERP 전용 DB가 설정되지 않았습니다."}, 503)
        return
    rights = set(user["permissions"])
    if not rights.intersection(("erp_view", "erp_finance_view")):
        handler.send_json({"error": "ERP 조회 권한이 없습니다."}, 403)
        return
    if not post and urlsplit(handler.path).path == "/erp":
        handler.send_bytes((ROOT / "erp" / "index.html").read_bytes(), "text/html; charset=utf-8")
        return
    try:
        import psycopg
    except ImportError:
        handler.send_json({"error": "ERP 데이터베이스 드라이버를 확인하세요."}, 503)
        return
    try:
        if post:
            origin = handler.headers.get("Origin")
            if (handler.headers.get("X-Workhub-ERP") != "1" or
                    handler.headers.get_content_type() != "application/json" or
                    (origin and urlsplit(origin).netloc != handler.headers.get("Host"))):
                handler.send_json({"error": "허용되지 않은 요청입니다."}, 403)
                return
            size = int(handler.headers.get("Content-Length", 0))
            if not 0 < size <= 8192:
                raise Invalid("요청 크기를 확인하세요.")
            data = json.loads(handler.rfile.read(size))
            if not isinstance(data, dict) or not isinstance(data.get("op"), str) or data["op"] not in OPERATIONS:
                raise Invalid("요청 항목을 확인하세요.")
            if data.get("actor") != int(user["id"]):
                raise Invalid("로그인 계정이 변경되었습니다. 새로고침 후 다시 확인하세요.")
            op = data["op"]
            required = {"erp_finance_view", "erp_finance_write"} if op in FINANCE else {"erp_view", OPERATIONS[op]}
            if op == "draft" and "movement" in data:
                required.add("erp_view")
            if op == "party" and {"erp_finance_view","erp_finance_write"} <= rights:
                required = {"erp_finance_view","erp_finance_write"}
            if not required <= rights:
                handler.send_json({"error": "이 작업을 처리할 권한이 없습니다."}, 403)
                return
            with connect() as db:
                result = mutate(db, int(user["id"]), data)
        else:
            with connect() as db:
                result = snapshot(db, rights)
            result.update(actor=int(user["id"]), permissions=user["permissions"],
                          name=user.get("display_name") or user["username"])
        handler.send_bytes(json.dumps(result, default=str, ensure_ascii=False).encode(),
                           "application/json; charset=utf-8")
    except Invalid as exc:
        handler.send_json({"error": str(exc)}, 409)
    except (ValueError, TypeError, RecursionError):
        handler.send_json({"error": "입력값을 확인하세요."}, 400)
    except psycopg.IntegrityError:
        handler.send_json({"error": "코드·주문행·장부명·전표번호가 중복되거나 참조가 유효하지 않습니다."}, 409)
    except psycopg.Error as exc:
        handler.log_error("ERP %s", type(exc).__name__)
        handler.send_json({"error": "ERP 연결이 지연됩니다. 처리 내역을 확인하고 다시 시도하세요."}, 503)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--init", action="store_true", required=True)
    parser.parse_args()
    install()
