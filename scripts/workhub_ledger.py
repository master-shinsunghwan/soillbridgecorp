"""Manual AR/AP and cash ledgers. All writes share the inventory action transaction."""
import re
from decimal import Decimal
from datetime import date, datetime

from workhub_erp import DuplicateBusiness, EntryChanged, Invalid, KST, get, ident, number, text
from workhub_closing import ACTIVE as ACTIVE_CLOSINGS, check_date, check_links

TARGET = {"receipt": "sale", "payment": "purchase",
          "sale_credit": "sale", "purchase_credit": "purchase",
          "sale_return": "sale", "purchase_return": "purchase"}
REFUNDS = {"sale_refund", "purchase_refund"}
USES = REFUNDS | {"sale_credit", "purchase_credit"}
CASH = {"receipt", "payment", "income", "expense"} | REFUNDS
TRADES = {"sale", "purchase"}
MAX_AMOUNT = 999_999_999_999


def money(data, key, minimum=0):
    amount = data.get(key)
    if type(amount) is not int or not minimum <= amount <= MAX_AMOUNT:
        raise Invalid("금액은 허용 범위의 원 단위 정수로 입력하세요.")
    return amount


def day(data):
    try:
        value = date.fromisoformat(text(data, "date", 10))
    except ValueError:
        raise Invalid("거래일을 확인하세요.") from None
    if value > datetime.now(KST).date():
        raise Invalid("미래 일자로 등록할 수 없습니다.")
    return value


def validate_movement(db, entry, parent=None):
    movement = entry["movement_id"]
    if not movement:
        if parent and parent["movement_id"]:
            raise Invalid("출고에 연결한 매출은 실제 회수 내역을 선택해 감액하세요.")
        return
    # Serialize competing allocations to a return, even across different sales.
    get(db, "SELECT action_id FROM erp.stock_move WHERE action_id=%s FOR UPDATE", (movement,))
    source = get(db, "SELECT * FROM erp.fulfilment WHERE action_id=%s", (movement,))
    if (entry["party_id"] != source["party_id"] or entry["sku_id"] != source["sku_id"] or
            entry["trade_date"] < source["moved_on"]):
        raise Invalid("거래처, 품목과 수불 일자를 확인하세요.")
    if parent:
        original = get(db, "SELECT * FROM erp.fulfilment WHERE action_id=%s", (parent["movement_id"],))
        if (source["operation"] != "return" or source["reservation_id"] != original["reservation_id"]
                or source["created_at"] < original["created_at"]):
            raise Invalid("같은 주문행의 출고 이후 회수 내역을 선택하세요.")
    elif source["operation"] != "ship" or source["quantity"] != entry["quantity"]:
        raise Invalid("출고 1건의 전체 수량을 매출 전표에 반영하세요.")
    usage = db.execute("""
        SELECT coalesce(sum(quantity) FILTER (WHERE reversal_id IS NULL),0) AS used,
               max(reversed_on) AS last_reversal
        FROM erp.ledger_entry WHERE movement_id=%s AND id<>%s AND state<>'discarded'""",
        (movement, entry["id"])).fetchone()
    if usage["used"] + entry["quantity"] > source["quantity"]:
        raise Invalid("이미 초안 또는 확정 전표에 배정된 수량입니다. 새로고침 후 확인하세요.")
    if usage["last_reversal"] and entry["trade_date"] < usage["last_reversal"]:
        raise Invalid("기존 전표를 취소한 날부터 다시 연결할 수 있습니다.")


def lock_settlement_book(db, book):
    # Lock the trade(s) first, then serialize cross-channel checks even for different targets.
    db.execute("SELECT pg_advisory_xact_lock(17002,hashtext(%s))", (str(book),))


def check_bank(db, entry):
    """Run under the original trade lock on both draft and posting."""
    lock_settlement_book(db, entry["book_id"])
    incoming = entry["kind"] == "receipt"
    gross = entry["gross"]
    if entry["receipt_group"]:
        gross = get(db, "SELECT (payload->>'amount')::bigint AS total FROM erp.action WHERE id=%s",
                    (entry["receipt_group"],))["total"]
    from workhub_bank import verify_line
    verify_line(db,entry["book_id"],entry["bank_ref"],entry["trade_date"],entry["kind"],gross)
    if db.execute("""SELECT 1 FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        WHERE book_id=%s AND trade_date=%s AND party_id=%s AND kind=%s
          AND e.state<>'discarded' AND e.reversal_id IS NULL AND bank_ref IS NOT NULL
          AND (left(bank_ref,5)='PB18-')<>%s
          AND CASE WHEN receipt_group IS NULL THEN gross ELSE (a.payload->>'amount')::bigint END=%s""",
        (entry["book_id"],entry["trade_date"],entry["party_id"],entry["kind"],
         entry["bank_ref"].startswith("PB18-"),gross)).fetchone():
        raise Invalid("같은 거래처·일자·금액으로 다른 경로에서 등록한 입출금이 있습니다.")
    if db.execute("""SELECT 1 FROM erp.ledger_entry
        WHERE book_id=%s AND id<>%s AND reversal_id IS NULL AND state<>'discarded'
        AND bank_ref=%s""", (entry["book_id"], entry["id"], entry["bank_ref"])).fetchone():
        raise Invalid("이 장부에 이미 등록된 통장 거래번호입니다.")
    if db.execute("""SELECT 1 FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        WHERE book_id=%s AND trade_date=%s AND bank_ref IS NULL AND receipt_group IS NULL
          AND CASE WHEN a.operation='voucher_settlement' THEN (a.payload->>'amount')::bigint ELSE gross END=%s
          AND e.state<>'discarded' AND reversal_id IS NULL AND kind IN (%s,%s)
          AND (party_id IS NULL OR party_id=%s)""",
        (entry["book_id"], entry["trade_date"], gross, entry["kind"],
         "income" if incoming else "expense", entry["party_id"])).fetchone():
        raise Invalid("동일 날짜와 금액의 수기 입출금이 있습니다. 기존 기장을 확인하세요.")


def check_side(db, party, side):
    if party and get(db, "SELECT trade_side FROM erp.party WHERE id=%s", (party,))["trade_side"] not in (None, side):
        raise Invalid("거래 구분과 거래처 코드가 다릅니다. 매입처·매출처를 확인하세요.")


def validate_use(db, entry, expected_credit=None):
    source = get(db, "SELECT * FROM erp.ledger_entry WHERE id=%s FOR UPDATE", (entry["credit_source_id"],))
    side, action = entry["kind"].split("_")
    if (source["kind"] != side+"_return" or source["state"] != "posted" or source["reversal_id"]
            or source["party_id"] != entry["party_id"] or entry["trade_date"] < source["trade_date"]
            or source["return_mode"] != ("refund" if action == "refund" else "carry")):
        raise Invalid("반품 전표의 처리 방식, 거래처 코드, 일자를 확인하세요.")
    uses = db.execute("""SELECT coalesce(sum(gross) FILTER (WHERE reversal_id IS NULL),0) AS used,
        max(reversed_on) AS last_undo FROM erp.ledger_entry
        WHERE credit_source_id=%s AND state<>'discarded' AND id<>%s""", (source["id"],entry["id"])).fetchone()
    if uses["last_undo"] and uses["last_undo"] > entry["trade_date"]:
        raise Invalid("이전 환불·차감 취소일 이후로 입력하세요.")
    if expected_credit is not None and source["credit_amount"] - uses["used"] != expected_credit:
        raise EntryChanged(source["id"], "반품 잔액이 변경되었습니다. 잔액을 다시 조회하고 처리 금액을 확인하세요.")
    if uses["used"] + entry["gross"] > source["credit_amount"]:
        raise Invalid("처리 가능한 반품 잔액을 초과합니다. 미확정 초안도 확인하세요.")
    return source


class ReturnLimitError(Invalid):
    """A return exceeds the locked original line's balance or tax."""


def validate(db, entry, *, quick_available=None, expected_credit=None):
    """Lock the original document before counting committed applications."""
    kind = entry["kind"]
    check_side(db, entry["party_id"], TARGET.get(kind,kind.removesuffix("_refund")))
    if (kind in TRADES and entry["sku_id"] and not entry["movement_id"]
            and not entry["balju_line"] and not entry.get("balju_link")):
        # A connected record may arrive after a single manual draft was saved.
        check_manual_source(db, kind, entry["party_id"], entry["sku_id"], entry["trade_date"],
                            entry["quantity"], entry["price"], entry["tax"])
    source = validate_use(db, entry, expected_credit) if kind in USES else None
    if entry["movement_id"] and entry["kind"] not in ("sale", "sale_return"):
        raise Invalid("출고 및 회수 내역은 매출과 매출 반품에만 연결하세요.")
    if entry["kind"] == "sale":
        validate_movement(db, entry)
        if entry["movement_id"] and not entry["balju_line"] and not entry.get("balju_link"):
            check_shipment_source(db, entry)
    if entry["book_id"]:
        book = get(db, "SELECT opening_date FROM erp.cash_book WHERE id=%s", (entry["book_id"],))
        if entry["trade_date"] < book["opening_date"]:
            raise Invalid("기초잔액 기준일보다 이른 거래입니다.")
    if not entry["target_id"]:
        return
    parent = get(db, "SELECT * FROM erp.ledger_entry WHERE id=%s FOR UPDATE", (entry["target_id"],))
    if (parent["state"] != "posted" or parent["reversal_id"] or
            parent["kind"] != TARGET[entry["kind"]] or parent["party_id"] != entry["party_id"]):
        raise Invalid("거래처와 매입·매출 방향이 일치하는 유효한 원전표를 선택하세요.")
    if entry["trade_date"] < parent["trade_date"]:
        raise Invalid("원거래보다 이른 일자로 배정할 수 없습니다.")
    if source and (parent["trade_date"] < source["trade_date"] or parent["serial"] <= source["serial"]):
        raise Invalid("반품 이후에 등록된 같은 거래처의 후속 전표를 선택하세요.")
    if entry["bank_ref"]:
        check_bank(db, entry)
    if entry["kind"].endswith("_return"):
        if entry["manual_stock_id"] and (parent["movement_id"] or parent["balju_line"] or parent["balju_link"]):
            raise Invalid("연동 전표의 반품 재고는 물류에서 처리하세요.")
        entry["sku_id"] = parent["sku_id"]
        validate_movement(db, entry, parent)
    # A backdated application must fit every subsequent balance, including reversed payments.
    totals = db.execute("""
        SELECT effective_on, sum(a.factor*(e.gross-e.credit_amount)) AS applied,
               sum(a.factor*e.quantity) FILTER (WHERE e.kind IN ('sale_return','purchase_return')) AS returned,
               sum(a.factor*e.tax) AS tax
        FROM erp.ledger_activity a JOIN erp.ledger_entry e ON e.id=a.id
        WHERE a.target_id=%s GROUP BY effective_on ORDER BY effective_on""", (parent["id"],))
    applied = returned = tax = 0
    for row in totals:
        if row["effective_on"] > entry["trade_date"]:
            if entry["credit_amount"]:
                raise Invalid("연결된 마지막 결제·취소일 이후로 반품일을 지정하세요.")
            check_limits(parent, entry, applied, returned, tax, quick_available)
        applied += row["applied"]
        returned += row["returned"] or 0
        tax += row["tax"]
    check_limits(parent, entry, applied, returned, tax, quick_available)
    if entry["credit_amount"] and applied+entry["gross"]-parent["gross"] != entry["credit_amount"]:
        raise ReturnLimitError("미결 잔액이 바뀌었습니다. 반품 처리 금액을 다시 확인하세요.")
    # The parent is locked above. Reserve drafts against that line even when two
    # different recovery movements, or two manual users, share the original.
    pending = db.execute("""SELECT coalesce(sum(gross-credit_amount),0) AS amount,
        coalesce(sum(e.quantity) FILTER (WHERE e.kind IN ('sale_return','purchase_return')),0) AS returned,
        coalesce(sum(e.tax) FILTER (WHERE e.kind IN ('sale_return','purchase_return')),0) AS return_tax,
        bool_or(bank_ref IS NOT NULL OR receipt_group IS NOT NULL OR credit_source_id IS NOT NULL
                OR a.operation='voucher_settlement') AS bank
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        WHERE target_id=%s AND e.state='draft' AND e.id<>%s""",
        (parent["id"], entry["id"])).fetchone()
    if quick_available is not None:
        # Recheck the displayed amount under the original trade's row lock.
        # Two people may have selected the same open balance before either saved.
        available = parent["gross"] - applied - pending["amount"]
        if available != quick_available or entry["gross"] > available:
            if expected_credit is not None:
                raise EntryChanged(parent["id"], "후속 전표의 차감 가능 금액이 변경되었습니다. 잔액을 다시 조회하고 처리 금액을 확인하세요.")
            raise EntryChanged(parent["id"], "배정 가능 금액을 다시 확인하세요. 미결 원전표와 초안을 확인하세요.")
    if entry["kind"].endswith("_return") and pending["returned"]:
        total_qty = returned + pending["returned"] + entry["quantity"]
        total_tax = tax + pending["return_tax"] + entry["tax"]
        if total_qty > parent["quantity"]:
            raise ReturnLimitError("반품 초안을 포함하면 원거래 수량을 초과합니다. 미확정 초안을 확인하세요.")
        if total_tax > parent["tax"] or (total_qty == parent["quantity"] and total_tax != parent["tax"]):
            raise ReturnLimitError("반품 초안을 포함한 세액과 원거래 세액을 확인하세요.")
    if (entry["bank_ref"] or entry["receipt_group"] or source or pending["bank"]) and (
            applied + pending["amount"] + entry["gross"] - entry["credit_amount"] > parent["gross"]):
        raise Invalid("미확정 초안을 포함하면 미결 잔액을 초과합니다. 초안을 먼저 확인하세요.")


def check_limits(parent, entry, applied, returned, tax, quick_available=None):
    if applied + entry["gross"] - entry["credit_amount"] > parent["gross"]:
        message = "해당 일자 이후의 미결 잔액을 초과합니다. 전표와 기배정 내역을 확인하세요."
        if quick_available is not None and entry["kind"] in ("receipt", "payment"):
            raise EntryChanged(parent["id"], message)
        if entry["kind"].endswith("_return"):
            raise ReturnLimitError(message)
        raise Invalid(message)
    if entry["kind"].endswith("_return"):
        if entry["price"] != parent["price"] or returned + entry["quantity"] > parent["quantity"]:
            raise ReturnLimitError("반품 단가 또는 수량이 원거래 범위를 벗어납니다.")
        if tax + entry["tax"] > parent["tax"]:
            raise ReturnLimitError("반품 세액이 원거래 세액을 초과합니다.")
        if returned + entry["quantity"] == parent["quantity"] and tax + entry["tax"] != parent["tax"]:
            raise ReturnLimitError("전량 반품 시 원거래의 세액을 모두 반영하세요.")


def check_order_sale(db, rows, line=None, order=None):
    """Keep one imported order line from being billed via both the feed and dispatch.

    Multiple shipments and set children can each be billed separately. An explicit
    link may consolidate those same posted documents, but cannot add a second bill.
    """
    moves = [r["movement_id"] for r in rows if r["movement_id"]]
    if not line and not moves:
        return
    # Concurrent drafts can arrive via different stock movements and booking screens.
    db.execute("SELECT pg_advisory_xact_lock(14001,9)")
    sources = """SELECT f.action_id,r.balju_order,
                  coalesce(parent.payload->>'line',r.line_ref) AS original_line
              FROM erp.fulfilment f JOIN erp.reservation r ON r.id=f.reservation_id
              JOIN erp.stock_move m ON m.reservation_id=r.id
              JOIN erp.action a ON a.id=m.action_id AND a.operation='reserve'
              LEFT JOIN erp.action parent ON parent.id::text=a.payload->>'componentOrder'
                  AND parent.operation='reserve_components'
              WHERE f.operation='ship' AND r.balju_order IS NOT NULL"""
    if moves:
        for src in db.execute(sources+" AND f.action_id=ANY(%s::uuid[])", (moves,)):
            if line and (line!=src["original_line"] or order!=src["balju_order"]):
                raise Invalid("출고에 연결된 발주모아 주문번호와 고유번호를 확인하세요.")
            if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE kind='sale' AND balju_line=%s
                    AND state<>'discarded' AND reversal_id IS NULL""", (src["original_line"],)).fetchone():
                raise Invalid("이미 발주모아 매출 전표가 있습니다. 연결 내역을 확인하세요.")
    if line:
        reserved = db.execute("SELECT balju_order FROM erp.reservation WHERE line_ref=%s",(line,)).fetchone()
        if reserved and reserved["balju_order"] and reserved["balju_order"]!=order:
            raise Invalid("기존 예약의 발주모아 주문번호와 고유번호를 확인하세요.")
        ids = [r["id"] for r in rows]
        if db.execute(f"""SELECT 1 FROM ({sources} AND r.balju_order=%s) s
                JOIN erp.ledger_entry e ON e.movement_id=s.action_id
                WHERE s.original_line=%s AND e.kind='sale' AND e.state<>'discarded'
                AND e.reversal_id IS NULL AND NOT (e.id=ANY(%s::uuid[])) LIMIT 1""",
                (order,line,ids)).fetchone():
            raise Invalid("이미 출고에 연결된 매출 전표가 있습니다. 기존 초안·확정 내역을 확인하세요.")


def link_existing(db, uid, data):
    """Only add a reference to posted rows. No new entry or movement."""
    keys = data.get("entries")
    if not isinstance(keys, list) or not 1 <= len(keys) <= 100:
        raise Invalid("연결할 전표를 1~100건 선택하세요.")
    ids = [ident({"id": key}, "id") for key in keys]
    check_links(db, ids)
    party, sku = ident(data, "party"), ident(data, "sku")
    kind = text(data, "kind")
    line, order = text(data, "baljuLine", 64), text(data, "baljuOrder", 100)
    rows = db.execute("""SELECT * FROM erp.ledger_entry WHERE id=ANY(%s)
                         ORDER BY id FOR UPDATE""", (ids,)).fetchall()
    if len(rows) != len(ids) or kind not in TRADES or any(
        r["kind"] != kind or r["state"] != "posted" or r["reversal_id"] or
        r["party_id"] != party or r["sku_id"] != sku or r["balju_link"] or r["balju_line"]
        for r in rows
    ):
        raise Invalid("같은 거래처·품목·구분의 미연결 확정 전표만 선택하세요.")
    if (sum(r["quantity"] for r in rows) != number(data) or
            sum(r["gross"] for r in rows) != money(data, "baljuAmount", 1)):
        raise Invalid("선택한 전표의 수량과 세액 포함 합계가 원본과 일치해야 합니다.")
    if kind=="sale":
        check_order_sale(db,rows,line,order)
    if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE kind=%s AND balju_line=%s
                     AND state<>'discarded' AND reversal_id IS NULL""", (kind,line)).fetchone():
        raise Invalid("이미 연결한 주문상품입니다. 새로고침 후 확인하세요.")
    db.execute("""UPDATE erp.ledger_entry SET balju_link=%s,
        balju_line=CASE WHEN id=%s THEN %s END, balju_order=CASE WHEN id=%s THEN %s END
        WHERE id=ANY(%s)""", (uid,ids[0],line,ids[0],order,ids))


RETURN_QUARANTINE_USED = """EXISTS (
    SELECT 1 FROM erp.stock_move m JOIN erp.action withdrawal ON withdrawal.id=m.action_id
    WHERE m.stock_id=e.manual_stock_id AND m.blocked_delta<0
      AND withdrawal.operation IN ('inspect','dispose') AND withdrawal.created_at>=d.created_at
)"""


def manual_stock(db, entry, action=None, reverse=False):
    stock = entry["manual_stock_id"]
    if not stock:
        return
    kind = entry["kind"]
    if (kind in CASH or not entry["sku_id"] or entry["movement_id"] or entry["balju_line"]
            or entry.get("balju_link") or entry["cost_type"]):
        raise Invalid("연동 내역이 없는 수기 상품 전표에만 재고를 반영할 수 있습니다.")
    key = get(db, "SELECT sku_id FROM erp.stock_key WHERE id=%s FOR UPDATE", (stock,))
    if key["sku_id"] != entry["sku_id"]:
        raise Invalid("품목과 창고가 일치하지 않습니다.")
    # Check again at posting under the warehouse row lock. An older posting
    # can still be reversed if a recipe was created after it was posted.
    if not reverse:
        from workhub_stock import component_recipes
        if component_recipes(db, stock).get(str(stock), {}).get("parts"):
            raise Invalid("세트 본품은 장부만 선택하고 재고는 구성품별로 처리하세요.")
    if not action:
        return
    balance = get(db, "SELECT available,blocked FROM erp.stock WHERE id=%s", (stock,))
    qty = entry["quantity"]
    delta = qty if kind in ("purchase", "sale_return") else -qty
    if reverse:
        delta = -delta
    blocked = delta if kind == "sale_return" else 0
    if blocked < 0 and balance["blocked"] < qty:
        raise Invalid("검수 대기 수량이 부족합니다. 반입 검수 내역을 확인하세요.")
    # Inspection and disposal are warehouse totals without a return-line ID.
    # Never borrow another receipt's quarantine balance when attribution is uncertain.
    if blocked < 0 and db.execute(f"""
            SELECT 1 FROM erp.ledger_entry e JOIN erp.action d ON d.id=e.decision_id
            WHERE e.id=%s AND {RETURN_QUARANTINE_USED}""", (entry["id"],)).fetchone():
        raise Invalid("반입 확정 이후 같은 창고·품목에 검수·폐기 내역이 있습니다. 해당 반입의 검수 대기 수량을 구분할 수 없어 취소할 수 없습니다.")
    if not blocked and delta < 0 and balance["available"] < qty:
        raise Invalid("판매가능 재고가 부족합니다. 홀딩·예약·검수 대기·안전재고를 확인하세요.")
    label = {"sale":"매출", "purchase":"매입", "sale_return":"반입", "purchase_return":"반출"}[kind]
    note = label + (" 취소" if reverse else " 확정")
    db.execute("""INSERT INTO erp.stock_move
        (action_id,stock_id,party_id,quantity,delta,blocked_delta,note) VALUES (%s,%s,%s,%s,%s,%s,%s)""",
        (action,stock,entry["party_id"],qty,delta,blocked,note))


CONTACT_LIMITS = {"business": 12, "ceo": 60, "manager": 60, "phone": 24, "mobile": 24,
                  "fax": 24, "email": 150, "postal": 5, "address": 180, "workplace": 180,
                  "industry": 80, "sector": 80}


def ledger_phones(db, data):
    return _ledger_print_fields(db, data, "phone", "fax")


def ledger_addresses(db, data):
    return _ledger_print_fields(db, data, "postal", "address")


def _ledger_print_fields(db, data, first, second):
    """Select the two fields fixed by the report, never supplied by the client."""
    parties = data.get("parties")
    if not isinstance(parties, list) or not 1 <= len(parties) <= 100:
        raise Invalid("인쇄할 거래처 목록을 확인하세요.")
    ids = [ident({"party": p}, "party") for p in parties]
    if len(set(ids)) != len(ids):
        raise Invalid("인쇄할 거래처가 중복되었습니다.")
    rows = db.execute("""SELECT p.id, p.code, COALESCE(i.contact->>%s::text,'') AS field1,
        COALESCE(i.contact->>%s::text,'') AS field2 FROM erp.party p
        LEFT JOIN LATERAL (SELECT contact FROM erp.party_profile WHERE party_id=p.id
                           ORDER BY revision DESC LIMIT 1) i ON true
        WHERE p.id=ANY(%s::uuid[])""", (first, second, ids)).fetchall()
    if len(rows) != len(ids):
        raise Invalid("선택한 거래처를 다시 확인하세요.")
    return {str(r["id"]): {"code": r["code"], first: r["field1"], second: r["field2"]} for r in rows}


def party_info(db, data):
    party = ident(data, "party")
    row = get(db, """SELECT p.code,p.name,p.trade_side,i.revision,i.contact,a.actor,a.created_at,
        CASE WHEN a.operation='party_profile' THEN (a.payload->>'branchTrade')::boolean END AS branch_trade,
        CASE WHEN a.operation='party_profile' THEN a.payload->>'autoCategory' END AS auto_category,
        CASE WHEN a.operation='party_profile' THEN a.payload->>'primaryBook' END AS primary_book,
        CASE WHEN p.trade_side='sale' THEN coalesce(
          CASE WHEN a.operation='party_profile' THEN (a.payload->>'grade')::int END,1) END AS grade,
        (SELECT coalesce(sum(ar),0)::text FROM erp.ledger_activity WHERE party_id=p.id) AS ar,
        (SELECT coalesce(sum(ap),0)::text FROM erp.ledger_activity WHERE party_id=p.id) AS ap
        FROM erp.party p LEFT JOIN LATERAL (
          SELECT * FROM erp.party_profile WHERE party_id=p.id ORDER BY revision DESC LIMIT 1
        ) i ON true LEFT JOIN erp.action a ON a.id=i.id WHERE p.id=%s""", (party,))
    row["contact"] = row["contact"] or dict.fromkeys(CONTACT_LIMITS, "")
    # Keep ledger-only notes out of the contact object used for copies and address labels.
    row["bookMemo"] = row["contact"].pop("bookMemo", "")
    row["revision"] = row["revision"] or 0
    return row


def validate_contact(raw):
    if not isinstance(raw, dict) or raw.keys() != CONTACT_LIMITS.keys():
        raise Invalid("거래처 정보 항목을 다시 확인하세요.")
    c = {k: text(raw, k, size, optional=True) for k, size in CONTACT_LIMITS.items()}
    if c["business"] and not re.fullmatch(r"[0-9]{10}|[0-9]{3}-[0-9]{2}-[0-9]{5}", c["business"]):
        raise Invalid("사업자번호는 숫자 10자리로 입력하세요.")
    c["business"] = c["business"].replace("-", "")
    if c["postal"] and not re.fullmatch(r"[0-9]{5}", c["postal"]):
        raise Invalid("우편번호는 숫자 5자리로 입력하세요.")
    if c["email"] and not re.fullmatch(r"[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+", c["email"]):
        raise Invalid("이메일 형식을 확인하세요.")
    for key in ("phone", "mobile", "fax"):
        if c[key] and (not re.fullmatch(r"\+?[0-9() -]+", c[key])
                       or not 7 <= len(re.sub(r"[^0-9]", "", c[key])) <= 15):
            raise Invalid("연락번호·휴대폰·팩스 형식을 확인하세요.")
    return c


def save_party_profile(db, actor, uid, data):
    from psycopg.types.json import Jsonb
    party = ident(data, "party")
    revision = number(data, "revision", 0)
    contact = validate_contact(data.get("contact"))
    memo = data.get("bookMemo", "")
    if not isinstance(memo, str):
        raise Invalid("장부 비고를 문자로 입력하세요.")
    memo = memo.replace("\r\n", "\n").replace("\r", "\n")
    if len(memo)>1000 or any(ord(c)<32 and c!="\n" for c in memo):
        raise Invalid("장부 비고는 줄바꿈을 포함해 1,000자까지 입력하세요.")
    memo = memo.strip()
    stored = dict(contact, bookMemo=memo) if memo else contact
    category = data.get("autoCategory", "")
    if not isinstance(category, str):
        raise Invalid("자동범주를 선택하거나 지워 주세요.")
    if category:
        db.execute("SELECT pg_advisory_xact_lock(14001, 7)")
    # Serialize the cross-ledger duplicate check, never store contacts twice in the action log.
    db.execute("SELECT pg_advisory_xact_lock(14001, 20)")
    payload = {"party": str(party), "revision": revision}
    if category:
        payload["autoCategory"] = category
    primary = data.get("primaryBook", "")
    if primary != "":
        book = ident(data, "primaryBook")
        get(db, "SELECT id FROM erp.cash_book WHERE id=%s", (book,))
        payload["primaryBook"] = str(book)
    if data.get("branchTrade") is not None:
        if type(data["branchTrade"]) is not bool:
            raise Invalid("본지사간거래 여부를 확인하세요.")
        payload["branchTrade"] = data["branchTrade"]
    if "grade" in data:
        if type(data["grade"]) is not int or not 1 <= data["grade"] <= 8:
            raise Invalid("매출등급은 1~8등급 중에서 선택하세요.")
        payload["grade"] = data["grade"]
    added = db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
        VALUES (%s,%s,'party_profile',%s) ON CONFLICT DO NOTHING RETURNING id""",
        (uid, actor, Jsonb(payload))).fetchone()
    if not added:
        old = db.execute("""SELECT a.actor,a.payload,i.contact FROM erp.action a
            JOIN erp.party_profile i ON i.id=a.id WHERE a.id=%s""", (uid,)).fetchone()
        if not old or old["actor"] != actor or old["payload"] != payload or old["contact"] != stored:
            raise Invalid("기존 요청과 내용이 다릅니다. 거래처 정보를 다시 조회하세요.")
        return {"duplicate": True}
    current = party_info(db, data)
    if current["revision"] != revision:
        raise Invalid("다른 사용자가 변경했습니다. 거래처 정보를 다시 조회하세요.")
    if "grade" in data and current["trade_side"] != "sale":
        raise Invalid("매출처 코드에만 매출등급을 지정할 수 있습니다.")
    if current["grade"] not in (None, 1) and "grade" not in data:
        raise Invalid("매출등급을 확인하고 거래처 정보를 다시 조회하세요.")
    if current["bookMemo"] and "bookMemo" not in data:
        raise Invalid("장부 비고를 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if current["branch_trade"] is not None and "branchTrade" not in data:
        raise Invalid("본지사간거래 설정을 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if current["auto_category"] and "autoCategory" not in data:
        raise Invalid("자동범주를 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if current["primary_book"] and "primaryBook" not in data:
        raise Invalid("주결제 장부를 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    # The book follows a category across renames. Each new voucher pins its own revision.
    if category and category != current["auto_category"]:
        categories, _ = slip_categories(db)
        selected = categories.get(category)
        if not selected or selected["retired"] or selected["kind"] != "memo":
            raise Invalid("사용 중인 적요범주를 다시 선택하세요.")
    if (current["contact"] == contact and current["bookMemo"] == memo
            and current["auto_category"] == (category or None)
            and current["primary_book"] == payload.get("primaryBook")
            and current["branch_trade"] == data.get("branchTrade")
            and current["grade"] == data.get("grade", current["grade"])):
        raise Invalid("변경한 내용이 없습니다.")
    business = contact["business"]
    if business and business != current["contact"]["business"] and data.get("confirmBusiness") != business:
        matches = db.execute("""SELECT party_id FROM (
            SELECT DISTINCT ON (party_id) party_id,contact FROM erp.party_profile
            WHERE party_id<>%s ORDER BY party_id,revision DESC
            ) latest WHERE contact->>'business'=%s""", (party, business)).fetchall()
        if matches:
            raise DuplicateBusiness([str(row["party_id"]) for row in matches])
    db.execute("""INSERT INTO erp.party_profile(id,party_id,revision,contact) VALUES (%s,%s,%s,%s)""",
               (uid, party, revision+1, Jsonb(stored)))
    return {"saved": True}


def copy_party(db, uid, data):
    from psycopg.types.json import Jsonb
    side = text(data, "tradeSide")
    code = text(data, "code", 32).upper()
    name = text(data, "name")
    with_contact = data.get("withContact")
    revision = number(data, "revision", 0)
    if side not in TRADES or type(with_contact) is not bool:
        raise Invalid("새 거래처의 구분과 복사 범위를 선택하세요.")
    if with_contact:
        db.execute("SELECT pg_advisory_xact_lock(14001, 20)")
    source = party_info(db, data)
    if with_contact and (not revision or source["revision"] != revision):
        raise Invalid("원본 거래처 정보가 변경되었거나 비어 있습니다. 다시 조회하세요.")
    if not db.execute("""INSERT INTO erp.party(id,code,name,trade_side) VALUES (%s,%s,%s,%s)
            ON CONFLICT (code) DO NOTHING RETURNING id""", (uid, code, name, side)).fetchone():
        raise Invalid("이미 등록된 거래처코드입니다. 새 코드를 입력하세요.")
    if with_contact:
        db.execute("""INSERT INTO erp.party_profile(id,party_id,revision,contact)
            VALUES (%s,%s,1,%s)""", (uid, uid, Jsonb(source["contact"])))
    return {"saved": True}


def item_categories(db, *, manager=False, skip=None, orders=False):
    # The action log keeps each revision. Retired codes must never be reassigned.
    rows = db.execute("""SELECT DISTINCT ON (code)
        (payload->>'code')::int AS code, (payload->>'revision')::int+1 AS revision,
        payload->>'name' AS name, payload->>'memo' AS memo,
        (payload->>'retire')::boolean AS retired
        FROM erp.action WHERE operation=%s AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY code, revision DESC""", ("order_category" if orders else "item_category", skip, skip)).fetchall()
    active = [row for row in rows if not row["retired"]]
    for row in active:
        row["name"], row["memo"] = row["name"].strip(), row["memo"].strip()
    if not manager:
        return {"rows": [{k: r[k] for k in ("code", "name", "revision")} for r in active]}
    return {"rows": active, "nextCode": max((r["code"] for r in rows), default=0)+1}


def validate_item_category(db, uid, data, *, orders=False):
    title = "주문분류" if orders else "품목분류"
    code, revision = data.get("code"), data.get("revision")
    if type(code) is not int or not 1 <= code <= 99999999 or type(revision) is not int or revision < 0:
        raise Invalid(f"{title} 번호를 다시 확인하세요.")
    name, memo = text(data, "name"), text(data, "memo", 160, optional=True)
    if type(data.get("retire")) is not bool or "memo" not in data:
        raise Invalid(f"{title} 입력을 확인하세요.")
    listing = item_categories(db, manager=True, skip=uid, orders=orders)
    current = next((r for r in listing["rows"] if r["code"] == code), None)
    if (current and current["revision"] != revision) or (not current and
            (revision or data["retire"] or code != listing["nextCode"])):
        raise Invalid(f"{title}가 변경되었습니다. 다시 조회하세요.")
    if data["retire"]:
        if (current["name"], current["memo"]) != (name, memo):
            raise Invalid(f"삭제할 {title}를 다시 확인하세요.")
        if orders:
            # One anchor covers a complete kit. Closed orders also retain their classification.
            if db.execute("""SELECT 1 FROM (
                SELECT DISTINCT ON (payload->>'anchor') payload->>'code' AS category
                FROM erp.action WHERE operation='assign_order_category'
                ORDER BY payload->>'anchor',created_at DESC,id DESC
            ) latest WHERE category=%s LIMIT 1""", (str(code),)).fetchone():
                raise Invalid("사용 중인 주문분류입니다. 연결된 수주 내역을 확인하세요.")
        elif db.execute("""SELECT 1 FROM (
            SELECT DISTINCT ON (i.sku_id) a.payload->>'category' AS category
            FROM erp.item_profile i JOIN erp.action a ON a.id=i.id
            ORDER BY i.sku_id,i.revision DESC) latest WHERE category=%s LIMIT 1""", (str(code),)).fetchone():
            raise Invalid("사용 중인 품목분류입니다. 먼저 품목에서 분류를 해제하세요.")
    elif any(r["code"] != code and r["name"].casefold() == name.casefold() for r in listing["rows"]):
        raise Invalid("같은 분류명이 이미 등록되어 있습니다.")
    elif current and (current["name"], current["memo"]) == (name, memo):
        raise Invalid("변경한 내용이 없습니다.")


def book_profiles(db, skip=None):
    rows = db.execute("""SELECT DISTINCT ON (book)
        (payload->>'book')::uuid AS book, (payload->>'bookNo')::int AS book_no,
        (payload->>'revision')::int+1 AS revision, payload->>'manager' AS manager,
        payload->>'note' AS note, NULLIF(payload->>'autoCategory','') AS auto_category,
        NULLIF(payload->>'reportClass','') AS report_class, created_at AS modified
        FROM erp.action WHERE operation='book_profile' AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY book, revision DESC""", (skip, skip)).fetchall()
    return {r["book"]: r for r in rows}


def validate_book_profile(db, uid, data):
    book = ident(data, "book")
    get(db, "SELECT id FROM erp.cash_book WHERE id=%s", (book,))
    code = data.get("bookNo")
    if type(code) is not int or not 1 <= code <= 99999999:
        raise Invalid("장부 번호는 1~99,999,999의 정수로 입력하세요.")
    manager, note = text(data, "manager", 40, True), data.get("note")
    if (not isinstance(note, str) or len(note)>1000
            or any(ord(c)<32 and c!="\n" for c in note)):
        raise Invalid("장부 참고사항은 1,000자까지 입력하세요.")
    if "\n" in note and not db.execute("""SELECT 1 FROM erp.bank_source s
            JOIN erp.bank_snapshot b ON b.book_id=s.book_id WHERE s.book_id=%s LIMIT 1""", (book,)).fetchone():
        raise Invalid("일반 입출금 장부의 참고사항은 한 줄로 입력하세요.")
    if manager != data.get("manager") or note.strip() != note:
        raise Invalid("담당자와 참고사항을 다시 확인하세요.")
    profiles = book_profiles(db, uid)
    current = profiles.get(book)
    if number(data, "revision", 0) != (current["revision"] if current else 0):
        raise Invalid("장부 정보가 변경되었습니다. 다시 조회하세요.")
    if current and "\n" in current["note"] and data.get("multiline") is not True:
        raise Invalid("여러 줄의 참고사항을 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if any(k != book and p["book_no"] == code for k,p in profiles.items()):
        raise Invalid("이미 등록한 장부 번호입니다. 다른 번호를 입력하세요.")
    category = data.get("autoCategory", "")
    if not isinstance(category, str):
        raise Invalid("자동범주를 선택하거나 지워 주세요.")
    previous = current["auto_category"] if current else None
    if previous and "autoCategory" not in data:
        raise Invalid("자동범주를 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if category and category != previous:
        db.execute("SELECT pg_advisory_xact_lock(14001, 7)")
        categories, _ = slip_categories(db)
        selected = categories.get(category)
        if not selected or selected["retired"] or selected["kind"] != "memo":
            raise Invalid("사용 중인 적요범주를 다시 선택하세요.")
    report_class = data.get("reportClass", "")
    if report_class not in ("", "cash", "deposit"):
        raise Invalid("일일 보고 구분을 확인하세요.")
    if current and current["report_class"] and "reportClass" not in data:
        raise Invalid("일일 보고 구분을 확인할 수 있도록 새로고침 후 다시 수정하세요.")
    if (current and (report_class or None) == current["report_class"] and (category or None) == previous
            and (code, manager, note) == (current["book_no"], current["manager"], current["note"])):
        raise Invalid("변경한 내용이 없습니다.")


def grade_settings(db, skip=None):
    return db.execute("""SELECT (payload->>'revision')::int+1 AS revision,
        (payload->>'enabled')::boolean AS enabled, payload->'ranks' AS ranks
        FROM erp.action WHERE operation='grade_settings' AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY revision DESC LIMIT 1""", (skip, skip)).fetchone() or {
            "revision": 0, "enabled": False, "ranks": [{"label": "", "rate": ""} for _ in range(8)]}


def validate_grade_settings(db, uid, data):
    ranks, enabled = data.get("ranks"), data.get("enabled")
    if type(enabled) is not bool or not isinstance(ranks, list) or len(ranks) != 8:
        raise Invalid("비율조정 여부와 8개 등급을 확인하세요.")
    for i, row in enumerate(ranks, 1):
        if not isinstance(row, dict) or set(row) != {"label", "rate"}:
            raise Invalid("등급별 라벨과 비율을 확인하세요.")
        label, rate = text(row, "label", 16, True), text(row, "rate", 15, True)
        if label != row["label"] or rate != row["rate"] or (rate and (
                not re.fullmatch(r"[+-]?[0-9]{1,9}(?:[.][0-9]{1,4})?", rate) or Decimal(rate) < -100)):
            raise Invalid(f"{i}등급 라벨 및 비율을 확인하세요. -100% 이상, 소수점 넷째 자리까지 입력하세요.")
    current = grade_settings(db, uid)
    if number(data, "revision", 0) != current["revision"]:
        raise Invalid("다른 사용자가 매출등급가 설정을 수정했습니다. 다시 조회하세요.")
    if current["ranks"] == ranks and current["enabled"] == enabled:
        raise Invalid("변경한 내용이 없습니다.")


def grade_values(data):
    grades = data.get("grades")
    if grades is None:
        return None
    if not isinstance(grades, list) or len(grades) != 8:
        raise Invalid("1~8등급 단가와 수량을 확인하세요.")
    for g in grades:
        if not isinstance(g, dict) or set(g) != {"price", "qty"}:
            raise Invalid("등급별 입력 항목을 확인하세요.")
        if g["price"] is not None:
            money(g, "price")
        if g["qty"] is not None:
            number(g)
    return grades if any(g["qty"] is not None or g["price"] is not None for g in grades) else None


def save_item_profile(db, uid, data):
    sku = ident(data, "sku")
    version = number(data, "revision", 0)
    if not {"alias", "brand", "qty", "price"} <= data.keys():
        raise Invalid("품목 기본정보를 다시 확인하세요.")
    values = (text(data, "alias", optional=True), text(data, "brand", optional=True),
              None if data["qty"] is None else number(data),
              None if data["price"] is None else money(data, "price"))
    get(db, "SELECT id FROM erp.sku WHERE id=%s FOR UPDATE", (sku,))
    previous = db.execute("""SELECT i.*,a.payload->'category' AS category,a.payload->'grades' AS grades,
        a.payload->>'itemType' AS item_type,
        coalesce(a.payload->>'specification','') AS specification,
        a.payload->'openingPrice' AS opening_price,
        coalesce(a.payload->'excludeReport'='true'::jsonb,false) AS exclude_report,
        coalesce(a.payload->'taxFree'='true'::jsonb,false) AS tax_free
        FROM erp.item_profile i JOIN erp.action a ON a.id=i.id WHERE i.sku_id=%s
        ORDER BY i.revision DESC LIMIT 1""", (sku,)).fetchone()
    if version != (previous["revision"] if previous else 0):
        raise Invalid("다른 사용자가 품목 기본정보를 변경했습니다. 다시 조회하세요.")
    old = (previous["alias"], previous["brand"], previous["quantity"], previous["purchase_price"]) if previous else ("", "", None, None)
    excluded = previous["exclude_report"] if previous else False
    tax_free = previous["tax_free"] if previous else False
    if type(data.get("taxFree", False)) is not bool or (tax_free and "taxFree" not in data):
        raise Invalid("면세 품목 표시를 확인하세요. 화면을 새로고침하세요.")
    old_type = previous["item_type"] if previous else None
    old_spec = previous["specification"] if previous else ""
    specification = text(data, "specification", 80, True)
    if old_spec and "specification" not in data:
        raise Invalid("품목 규격을 확인할 수 없습니다. 화면을 새로고침하세요.")
    if specification != data.get("specification", ""):
        raise Invalid("품목 규격의 앞뒤 공백을 제거하세요.")
    old_opening_price = previous["opening_price"] if previous else None
    if old_opening_price is not None and "openingPrice" not in data:
        raise Invalid("기초재고가를 확인할 수 없습니다. 화면을 새로고침하세요.")
    opening_price = None if data.get("openingPrice") is None else money(data, "openingPrice")
    item_type = data.get("itemType")
    if item_type not in (None, "일반", "제품", "부품", "반제품") or (old_type is not None and "itemType" not in data):
        raise Invalid("품목구분을 확인하세요. 화면을 새로고침하세요.")
    if type(data.get("excludeReport", False)) is not bool or (excluded and "excludeReport" not in data):
        raise Invalid("보고서 출력 설정을 확인하세요. 화면을 새로고침하세요.")
    old_category = previous["category"] if previous else None
    if old_category is not None and "category" not in data:
        raise Invalid("품목분류를 확인할 수 없습니다. 화면을 새로고침하세요.")
    category = data.get("category")
    if category is not None:
        code, revision = number(data, "category"), number(data, "categoryRevision")
        if not any(r["code"] == code and r["revision"] == revision for r in item_categories(db)["rows"]):
            raise Invalid("품목분류가 변경되었습니다. 다시 조회하세요.")
    old_grades = grade_values(previous) if previous else None
    if old_grades and "grades" not in data:
        raise Invalid("등급별 단가와 수량을 확인할 수 없습니다. 화면을 새로고침하세요.")
    grades = grade_values(data)
    if (values == old and specification == old_spec and data.get("excludeReport", False) == excluded and category == old_category
            and data.get("taxFree", False) == tax_free
            and grades == old_grades and item_type == old_type and opening_price == old_opening_price):
        raise Invalid("변경한 내용이 없습니다.")
    db.execute("""INSERT INTO erp.item_profile(id,sku_id,revision,alias,brand,quantity,purchase_price)
        VALUES (%s,%s,%s,%s,%s,%s,%s)""", (uid, sku, version+1, *values))


def private_books(db, skip=None):
    return db.execute("""SELECT DISTINCT ON (party_id,side)
        (payload->>'party')::uuid AS party_id, payload->>'side' AS side,
        (payload->>'enabled')::boolean AS enabled, (payload->>'revision')::int+1 AS revision
        FROM erp.action WHERE operation='private_book' AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY party_id,side,revision DESC""", (skip, skip)).fetchall()


def validate_private_book(db, uid, data):
    party, side, enabled = ident(data, "party"), data.get("side"), data.get("enabled")
    if side not in ("purchase", "sale") or type(enabled) is not bool:
        raise Invalid("장부 구분과 전용품목장 사용 여부를 확인하세요.")
    check_side(db, party, side)
    current = next((b for b in private_books(db, uid) if b["party_id"] == party and b["side"] == side), None)
    if number(data, "revision", 0) != (current["revision"] if current else 0):
        raise Invalid("전용품목장 설정이 변경되었습니다. 새로고침하세요.")
    if enabled == (current["enabled"] if current else True):
        raise Invalid("전용품목장 설정이 동일합니다.")


def check_private_book(db, party, side):
    if any(not b["enabled"] and b["party_id"] == party and b["side"] == side for b in private_books(db)):
        raise Invalid("이 거래처의 전용품목장은 사용 해제 상태입니다. 일반 품목을 선택하세요.")


def latest_private_item(db, party, side, sku):
    get(db, "SELECT id FROM erp.sku WHERE id=%s FOR UPDATE", (sku,))
    return db.execute("""SELECT * FROM erp.private_item
        WHERE party_id=%s AND side=%s AND sku_id=%s ORDER BY revision DESC LIMIT 1""",
        (party, side, sku)).fetchone()


# Shared by the detail action and the locked recheck. An entry can be canceled
# or linked to an imported order while the registration dialog is open.
PRIVATE_ITEM_SOURCE = """(
    e.kind IN ('sale','purchase') AND e.state='posted' AND e.reversal_id IS NULL
    AND p.trade_side=e.kind AND e.sku_id IS NOT NULL AND e.cost_type IS NULL
    AND e.quantity>0 AND e.price>0 AND e.movement_id IS NULL AND e.bank_ref IS NULL
    AND e.balju_line IS NULL AND e.balju_order IS NULL AND e.balju_link IS NULL
    AND a.operation='draft' AND (a.payload->>'op'='draft'
      OR (a.payload ? 'manualItem' AND a.payload ? 'groupRequest'))
    AND NOT (a.payload ?| ARRAY['quickEntry','privateBasis','bookingBatch','baljuLine'])
    ) IS TRUE"""


def save_private_item(db, uid, data):
    party, sku = ident(data, "party"), ident(data, "sku")
    side, active = text(data, "side"), data.get("active")
    if side not in TRADES or type(active) is not bool:
        raise Invalid("전용품목의 거래 구분과 사용 상태를 확인하세요.")
    check_side(db, party, side)
    version = number(data, "revision", 0)
    alias, qty, price = text(data, "alias"), number(data), money(data, "price", 1)
    if "fromSlip" in data:
        if version or not active:
            raise Invalid("전표에서는 새 전용품목만 등록할 수 있습니다.")
        entry = ident(data, "fromSlip")
        if not db.execute(f"""SELECT e.id FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
                JOIN erp.party p ON p.id=e.party_id WHERE e.id=%s AND e.party_id=%s AND e.kind=%s
                AND e.sku_id=%s AND e.quantity=%s AND e.price=%s AND {PRIVATE_ITEM_SOURCE}
                FOR UPDATE OF e""", (entry, party, side, sku, qty, price)).fetchone():
            raise Invalid("확정된 수기 매입·매출 전표의 거래처와 품목, 수량, 단가를 다시 확인하세요.")
    previous = latest_private_item(db, party, side, sku)
    if version != (previous["revision"] if previous else 0):
        raise Invalid("전용품목이 변경되었습니다. 새로고침 후 다시 확인하세요.")
    if qty * price > MAX_AMOUNT:
        raise Invalid("기준수량과 단가의 곱이 전표 한도를 초과합니다.")
    if not previous and not active:
        raise Invalid("신규 전용품목은 사용 상태로 등록하세요.")
    if previous:
        same = (alias, qty, price) == (previous["alias"], previous["quantity"], previous["price"])
        if same and active == previous["active"]:
            raise Invalid("변경한 내용이 없습니다.")
        if not active and not same:
            raise Invalid("사용 중지 시 품목 정보는 유지하세요.")
    db.execute("""INSERT INTO erp.private_item(id,party_id,side,sku_id,revision,alias,quantity,price,active)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (uid, party, side, sku, version+1, alias, qty, price, active))


def slip_memos(db, data=None, *, skip=None, target=None):
    """Read standalone book notes on demand, outside every transaction and export view."""
    return db.execute("""SELECT DISTINCT ON (id) * FROM (
            SELECT coalesce(payload->>'memoId',id::text) AS id,
                   payload->>'party' AS party, payload->>'book' AS book,
                   payload->>'date' AS date, payload->>'body' AS body,
                   (payload->>'fixed')::boolean AS fixed, (payload->>'revision')::int+1 AS revision
            FROM erp.action WHERE operation='slip_memo' AND (%s::uuid IS NULL OR id<>%s)
        ) versions WHERE (%s::text IS NULL OR id=%s) ORDER BY id,revision DESC""",
        (skip, skip, target, target)).fetchall()


def save_slip_memo(db, uid, data):
    revision = number(data, "revision", 0)
    when = day(data)
    body, fixed = data.get("body"), data.get("fixed")
    if (data.keys() - {"request", "op", "actor", "party", "book", "date", "body", "fixed", "revision", "memoId"}
            or ("party" in data) == ("book" in data) or bool(revision) != ("memoId" in data)
            or when.isoformat() != data["date"] or type(fixed) is not bool):
        raise Invalid("메모의 거래일자와 장부를 확인하세요.")
    if (not isinstance(body, str) or not body.strip() or len(body) > 1000
            or any(ord(c) < 32 and c != "\n" for c in body)):
        raise Invalid("메모는 줄바꿈을 포함해 1,000자 이내로 입력하세요.")
    field = "party" if "party" in data else "book"
    account = ident(data, field)
    if str(account) != data[field]:
        raise Invalid("장부를 다시 선택하세요.")
    dates = {when}
    if revision:
        key = str(ident(data, "memoId"))
        rows = slip_memos(db, skip=uid, target=key)
        if not rows or key != data["memoId"] or rows[0]["revision"] != revision:
            raise Invalid("메모가 변경되었습니다. 목록을 다시 조회한 뒤 수정하세요.")
        old = rows[0]
        if old[field] != data[field] or (old["fixed"] and fixed and old["date"] != data["date"]):
            raise Invalid("등록된 장부나 고정된 날짜를 변경할 수 없습니다.")
        if all(old[k] == data[k] for k in ("date", "body", "fixed")):
            raise Invalid("변경한 내용이 없습니다.")
        dates.add(date.fromisoformat(old["date"]))
    if field == "party":
        get(db, "SELECT id FROM erp.party WHERE id=%s", (account,))
        for stamp in dates:
            for side in TRADES:
                check_date(db, {"kind": side, "party_id": account}, stamp)
    else:
        book = get(db, "SELECT opening_date FROM erp.cash_book WHERE id=%s", (account,))
        if when < book["opening_date"]:
            raise Invalid("장부 기초 기준일 이전에는 메모를 등록할 수 없습니다.")
    return {"saved": True}


def slip_descriptions(db, skip=None):
    """Only explicitly registered phrases. Never derive options from voucher text."""
    rows = db.execute("""SELECT DISTINCT ON (template) * FROM (
        SELECT coalesce(payload->>'template',id::text) AS template,
               payload->>'kind' AS kind,payload->>'name' AS name,payload->>'body' AS body,
               payload->>'keywords' AS keywords,
               (payload->>'revision')::int+1 AS revision,(payload->>'retired')::boolean AS retired
        FROM erp.action WHERE operation='slip_description' AND (%s::uuid IS NULL OR id<>%s)
        ) versions ORDER BY template,revision DESC""", (skip,skip)).fetchall()
    for row in rows:
        if not row["keywords"]:
            del row["keywords"]
    return rows


def save_slip_description(db, uid, data):
    revision = number(data, "revision", 0)
    kind, retired = data.get("kind"), data.get("retired")
    name, body = text(data, "name", 50), text(data, "body", 50)
    keywords = data.get("keywords", "")
    if text(data, "keywords", 100, optional=True) != keywords:
        raise Invalid("검색어는 앞뒤 공백 없이 100자 이내로 입력하세요.")
    if (data.keys() - {"request", "op", "actor", "kind", "name", "body", "keywords", "revision", "template", "retired"}
            or kind not in ("sale", "purchase", "sale_return", "purchase_return", "income", "expense")
            or type(retired) is not bool or (name, body) != (data["name"], data["body"])
            or body.startswith("?")):
        raise Invalid("거래구분과 적요·거래내역을 확인하세요. 거래내역 첫 글자 ?는 검색용입니다.")
    current = {row["template"]: row for row in slip_descriptions(db, uid)}
    key = str(ident(data, "template")) if revision else str(uid)
    if revision:
        old = current.get(key)
        if not old or old["revision"] != revision or key != data["template"]:
            raise Invalid("다른 사용자가 적요를 변경했습니다. 새로고침 후 다시 확인하세요.")
        if old["kind"] != kind:
            raise Invalid("등록된 적요의 거래구분을 변경할 수 없습니다.")
        if old.get("keywords") and "keywords" not in data:
            raise Invalid("검색어가 등록된 적요입니다. 새로고침 후 다시 확인하세요.")
        if (old["name"], old["body"], old["retired"], old.get("keywords", "")) == (name, body, retired, keywords):
            raise Invalid("변경한 내용이 없습니다.")
    elif retired or "template" in data:
        raise Invalid("새 적요의 등록 정보를 확인하세요.")
    if any(k != key and row["kind"] == kind and row["name"].casefold() == name.casefold()
           for k, row in current.items()):
        raise Invalid("같은 거래구분에 동일한 적요가 있습니다. 사용 중지 목록도 확인하세요.")
    return {"saved": True, "slipDescriptions": slip_descriptions(db)}


def slip_categories(db, skip=None):
    # Each draft references an exact revision, so renaming never rewrites old vouchers.
    rows = db.execute("""SELECT id::text AS id,coalesce(payload->>'category',id::text) AS category,
        payload->>'name' AS name,payload->>'note' AS note,payload->>'kind' AS kind,
        (payload->>'revision')::int+1 AS revision,(payload->>'retired')::boolean AS retired
        FROM erp.action WHERE operation='slip_category' AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY revision, id""", (skip,skip)).fetchall()
    return {row["category"]:row for row in rows}, {row["id"]:row for row in rows}


def validate_slip_category(db, uid, data):
    revision = number(data, "revision", 0)
    kind, retired = data.get("kind"), data.get("retired")
    name, note = text(data, "name", 40), text(data, "note", 160, optional=True)
    if kind not in ("memo", "budget") or type(retired) is not bool or (name,note) != (data["name"],data.get("note")):
        raise Invalid("적요구분·범주명·범주비고를 확인하세요.")
    current, _ = slip_categories(db, uid)
    key = str(ident(data, "category")) if revision else str(uid)
    old = current.get(key)
    if revision:
        if not old or old["revision"] != revision or key != data["category"]:
            raise Invalid("다른 사용자가 범주를 수정했습니다. 다시 조회하세요.")
        if old["kind"] != kind:
            raise Invalid("등록된 범주의 적요구분을 변경할 수 없습니다.")
        if (old["name"],old["note"],old["retired"]) == (name,note,retired):
            raise Invalid("변경한 내용이 없습니다.")
    elif retired or "category" in data:
        raise Invalid("새 범주의 등록 정보를 확인하세요.")
    if any(k != key and r["kind"] == kind and r["name"].casefold() == name.casefold()
           for k,r in current.items()):
        raise Invalid("같은 구분에 동일한 범주명이 있습니다.")


def draft(db, uid, data, receipt_group=None):
    kind = text(data, "kind")
    if "itemNote" in data:
        note = data["itemNote"]
        if (kind not in TRADES or not data.get("sku") or not isinstance(note, str)
                or not note.strip() or len(note) > 160 or any(ord(c) < 32 for c in note)
                or any(k in data for k in ("movement", "baljuLine", "bankRef", "bookingBatch"))):
            raise Invalid("수기 매입·매출 품목 비고는 한 줄 160자 이내로 입력하세요.")
    if "slipCategory" in data and data["slipCategory"] != "":
        selected = data["slipCategory"]
        versions = selected if isinstance(selected, list) else [selected]
        if (not versions or not all(isinstance(v,str) for v in versions)
                or len(set(versions)) != len(versions)):
            raise Invalid("거래범주 선택과 중복 여부를 확인하세요.")
        latest, _ = slip_categories(db)
        active = {row["id"] for row in latest.values() if not row["retired"]}
        if not active.issuperset(versions):
            raise Invalid("거래범주가 변경되었습니다. 다시 조회하세요.")
    if kind not in TRADES | CASH | TARGET.keys():
        raise Invalid("지원하지 않는 거래 구분입니다.")
    mode = data.get("returnMode") or None
    credit = money(data,"returnCredit",1) if mode else 0
    if (mode and (mode not in ("refund","carry") or not kind.endswith("_return"))
            or not mode and data.get("returnCredit") or kind in USES and (
                data.get("manualStock") or data.get("movement") or data.get("sku"))):
        raise Invalid("반품 처리 방식과 연결 정보를 확인하세요.")
    # Apply the slip editor's lower bound to new drafts only. Existing
    # transactions, bank source dates and report ranges are not rewritten.
    trade_date = day(data)
    if trade_date < date(1900, 1, 2):
        raise Invalid("거래일은 1900-01-02부터 입력할 수 있습니다.")
    entry = {
        "id": uid, "kind": kind, "trade_date": trade_date,
        "return_mode": mode, "credit_amount": credit,
        "credit_source_id": ident(data,"creditSource") if kind in USES else None,
        "manual_stock_id": ident(data, "manualStock") if data.get("manualStock") else None,
        "movement_id": ident(data, "movement") if "movement" in data else None,
        "sku_id": ident(data, "sku") if kind in TRADES and data.get("sku") not in (None, "") else None,
        "party_id": None if kind in ("income", "expense") else ident(data, "party"),
        "book_id": ident(data, "book") if kind in CASH else None,
        "target_id": ident(data, "target") if kind in TARGET else None,
        "reference": text(data, "reference", 64),
        "memo": text(data, "memo", 160),
        "quantity": 1 if kind in CASH or kind in USES else number(data),
        "price": money(data, "price", 1),
        "tax": 0 if kind in CASH or kind in USES else money(data, "tax"),
    }
    entry["gross"] = entry["quantity"] * entry["price"] + entry["tax"]
    if "privateBasis" in data:
        if kind not in TRADES or not entry["sku_id"] or entry["movement_id"] or "baljuLine" in data:
            raise Invalid("전용품목은 수기 상품 매입·매출에서 적용하세요.")
        check_private_book(db, entry["party_id"], kind)
        current = latest_private_item(db, entry["party_id"], kind, entry["sku_id"])
        if (not current or not current["active"] or current["id"] != ident(data, "privateBasis") or
                (current["quantity"],current["price"]) != (entry["quantity"],entry["price"])):
            raise Invalid("전용품목 조건이 달라졌습니다. 새로고침 후 다시 확인하세요.")
    check_date(db, entry, entry["trade_date"])
    entry["bank_ref"] = None
    entry["receipt_group"] = receipt_group
    if "bankRef" in data:
        ref = text(data, "bankRef", 48)
        if kind not in ("receipt", "payment") or not re.fullmatch(r"[A-Za-z0-9_-]+", ref):
            raise Invalid("통장 거래번호는 수금·지급 전표에 영문, 숫자, - 또는 _로 입력하세요.")
        entry["bank_ref"] = ref.upper()
    entry["cost_type"] = data.get("costType") or None
    if entry["cost_type"] and (entry["cost_type"] not in ("shipping","fee") or
            kind not in TRADES or entry["quantity"] != 1 or entry["sku_id"] or entry["movement_id"]):
        raise Invalid("배송비와 수수료는 품목 없이 수량 1로 별도 기장하세요.")
    entry["balju_line"] = entry["balju_order"] = None
    if "baljuLine" in data or "baljuOrder" in data:
        if kind not in TRADES or not entry["sku_id"]:
            raise Invalid("발주모아 전표는 품목을 지정한 매입·매출만 가능합니다.")
        entry["balju_line"] = text(data, "baljuLine", 64)
        entry["balju_order"] = text(data, "baljuOrder", 100)
        # Match the unadjusted source exactly, then round only the new ledger entry.
        # The action keeps the reviewed amount and tax for reimport and price history.
        if money(data, "baljuAmount", 1) != entry["gross"]:
            raise Invalid("세액을 포함한 합계와 원본 상품금액이 다릅니다. 단가·세액을 확인하세요.")
        entry["tax"] = rounded_product_tax(db, entry)
        entry["gross"] = entry["quantity"] * entry["price"] + entry["tax"]
        if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE kind=%s AND balju_line=%s
                      AND state<>'discarded' AND reversal_id IS NULL""", (kind,entry["balju_line"])).fetchone():
            raise Invalid("이미 등록된 발주모아 주문상품고유번호입니다. 초안과 확정 내역을 확인하세요.")
        # File drafts carry the candidates the operator reviewed. A reason for
        # a different draft must not silently cover a replacement or a new posting.
        candidates = db.execute("""SELECT id,state FROM erp.ledger_entry
                WHERE kind=%s AND party_id=%s AND sku_id=%s
                AND trade_date BETWEEN %s::date-7 AND %s::date+7
                AND balju_link IS NULL AND balju_line IS NULL AND reversal_id IS NULL
                AND state<>'discarded' AND quantity<=%s AND gross<=%s LIMIT %s""",
                (kind,entry["party_id"],entry["sku_id"],entry["trade_date"],entry["trade_date"],
                 entry["quantity"],max(entry["gross"], data["baljuAmount"]),
                 None if "reviewedCandidates" in data else 1)).fetchall()
        if "reviewedCandidates" in data:
            current = sorted(f"{row['id']}:{row['state']}" for row in candidates)
            if data["reviewedCandidates"] != current:
                raise Invalid("기존 전표 후보가 변경되었습니다. ‘기존 전표 다시 조회’ 후 별도 거래 여부를 확인하세요.")
        if candidates and not text(data,"separateReason",160,True):
            raise Invalid("기존 전표 후보가 있습니다. 기존 전표를 연결하거나 별도 거래 사유를 입력하세요.")
    elif entry["sku_id"] and entry["gross"] % 10:
        # Also enforce the UI policy for unadjusted manual and movement drafts.
        # Keep action payloads intact for retries. Returns and charges have no SKU here.
        entry["tax"] = rounded_product_tax(db, entry)
        entry["gross"] = entry["quantity"] * entry["price"] + entry["tax"]
    if kind=="sale":
        check_order_sale(db,[entry],entry["balju_line"],entry["balju_order"])
    if entry["gross"] > MAX_AMOUNT:
        raise Invalid("전표 합계는 1조원 미만으로 입력하세요.")
    if "duePlan" in data:
        validate_due_plan(data["duePlan"], entry["gross"], False)
    quick_available = None
    expected_credit = None
    if "refundAvailable" in data:
        if kind not in REFUNDS:
            raise Invalid("반품 환불 거래 구분을 확인하세요.")
        expected_credit = money(data, "refundAvailable", 1)
    if "carryAvailable" in data or "carryTargetAvailable" in data:
        if kind not in ("sale_credit", "purchase_credit"):
            raise Invalid("반품 차감 거래 구분을 확인하세요.")
        expected_credit = money(data, "carryAvailable", 1)
        quick_available = money(data, "carryTargetAvailable", 1)
    if "quickAvailable" in data:
        if kind not in ("receipt", "payment"):
            raise Invalid("빠른전표의 수금·지급 거래 구분을 확인하세요.")
        quick_available = money(data, "quickAvailable", 1)
    # A manual sale and a shipment draft have different source IDs. Serialize
    # their duplicate checks through insertion, also across multi-item drafts.
    # Use one key per party so opposite line orders cannot invert the locks.
    if kind == "sale" and entry["sku_id"] and not entry["balju_line"]:
        db.execute("SELECT pg_advisory_xact_lock(17004,hashtext(%s))", (str(entry["party_id"]),))
    try:
        validate(db, entry, quick_available=quick_available, expected_credit=expected_credit)
    except ReturnLimitError as exc:
        # Only a new return draft should refresh its source. Decisions on
        # existing drafts keep their own error handling and entry identity.
        if not kind.endswith("_return"):
            raise
        raise EntryChanged(entry["target_id"], str(exc)) from exc
    manual_stock(db, entry)
    db.execute("""
        INSERT INTO erp.ledger_entry
        (id, kind, trade_date, party_id, book_id, target_id, reference, memo, quantity, price, tax, gross,
         sku_id, movement_id, balju_line, balju_order, cost_type, bank_ref, receipt_group, manual_stock_id,
         return_mode, credit_amount, credit_source_id)
        VALUES (%(id)s, %(kind)s, %(trade_date)s, %(party_id)s, %(book_id)s, %(target_id)s,
                %(reference)s, %(memo)s, %(quantity)s, %(price)s, %(tax)s, %(gross)s, %(sku_id)s,
                %(movement_id)s, %(balju_line)s, %(balju_order)s, %(cost_type)s, %(bank_ref)s, %(receipt_group)s,
                %(manual_stock_id)s, %(return_mode)s, %(credit_amount)s, %(credit_source_id)s)""", entry)
    return entry["gross"]


def last_trade(db, party_id, sku_id, kind, trade_date):
    return db.execute("""
        SELECT e.id,e.price,e.gross,e.quantity,e.reference,e.trade_date,
               CASE WHEN e.balju_line IS NOT NULL AND origin.payload ? 'baljuLine'
                    THEN (origin.payload->>'baljuAmount')::bigint
                    -- Use only the recorded input, never infer a price from a rounded total.
                    WHEN origin.operation='draft' AND e.balju_line IS NULL AND e.sku_id IS NOT NULL
                         AND origin.payload->'qty'=to_jsonb(e.quantity)
                         AND origin.payload->'price'=to_jsonb(e.price)
                         AND jsonb_typeof(origin.payload->'tax')='number'
                    THEN e.gross-e.tax+(origin.payload->>'tax')::bigint END AS reviewed_amount
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.decision_id
        JOIN erp.action origin ON origin.id=e.id
        WHERE e.party_id=%s AND e.sku_id=%s AND e.kind=%s AND e.trade_date<=%s
          AND e.state='posted' AND e.reversal_id IS NULL
        ORDER BY e.trade_date DESC, a.created_at DESC, a.id DESC LIMIT 1""",
        (party_id, sku_id, kind, trade_date)).fetchone()


def price_basis(db, entry, data):
    previous = last_trade(db, entry["party_id"], entry["sku_id"], entry["kind"], entry["trade_date"])
    basis = previous["id"] if previous else None
    if data.get("basis") != (str(basis) if basis else None):
        raise EntryChanged(entry["id"], "직전 거래가 바뀌었습니다. 다시 조회한 뒤 단가를 확인하세요.")
    if previous and previous["price"] != entry["price"] and data.get("priceChecked") != "yes":
        raise Invalid("이전 단가와 다릅니다. 단가 차이를 확인하고 확정하세요.")
    return basis


def archive_statement(db, uid, data):
    from psycopg.types.json import Jsonb
    sale_id = ident(data, "entry")
    # Posting and reversing a return takes the same parent lock.
    sale = get(db, """SELECT e.id,e.cost_type,p.name AS party,s.name,s.unit,s.code FROM erp.ledger_entry e
        JOIN erp.party p ON p.id=e.party_id LEFT JOIN erp.sku s ON s.id=e.sku_id
        WHERE e.id=%s AND e.kind='sale' AND e.state='posted' AND e.reversal_id IS NULL
        FOR UPDATE OF e""", (sale_id,))
    previous = db.execute("""SELECT revision,document FROM erp.statement_revision
        WHERE sale_id=%s ORDER BY revision DESC LIMIT 1""", (sale_id,)).fetchone()
    version = previous["revision"] if previous else 0
    if number(data, "version", 0) != version:
        raise Invalid("새 보관본이 있습니다. 새로고침 후 다시 확인하세요.")
    lines = db.execute("""SELECT e.id::text,e.trade_date::text,e.reference,e.kind,e.quantity,
        e.memo,e.price,e.tax,e.gross FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.decision_id
        WHERE (e.id=%s OR (e.kind='sale_return' AND e.target_id=%s))
          AND e.state='posted' AND e.reversal_id IS NULL
        ORDER BY (e.id=%s) DESC,e.trade_date,a.created_at,a.id""", (sale_id,sale_id,sale_id)).fetchall()
    if data.get("lines") != [row["id"] for row in lines]:
        raise Invalid("반품 내역이 변경되었습니다. 새로고침 후 다시 확인하세요.")
    document = {"party": sale["party"], "name": sale["name"], "unit": sale["unit"], "lines": lines}
    document["code"] = sale["code"]
    if sale["cost_type"]:
        # The original sale classifies the whole statement, including its credits.
        # Keep the original accounting quantities and amounts in the stored lines.
        document["cost_type"] = sale["cost_type"]
    if previous:
        saved = previous["document"]
        # Don't create a revision only to backfill metadata absent from older snapshots.
        comparable = {k: v for k, v in document.items() if k not in ("code", "cost_type") or k in saved}
        if saved == comparable:
            raise Invalid("최근 보관본과 내용이 같습니다.")
    reason = text(data, "reason", 160) if version else "최초 보관"
    db.execute("""INSERT INTO erp.statement_revision(id,sale_id,revision,reason,document)
        VALUES (%s,%s,%s,%s,%s)""", (uid,sale_id,version+1,reason,Jsonb(document)))


def check_reversal_archive(db, entry, data):
    if entry["kind"] not in ("sale", "sale_return"):
        return
    # archive_statement serializes on the original sale, already locked by the caller.
    sale = entry["id"] if entry["kind"] == "sale" else entry["target_id"]
    versions = data.get("statementVersions", {})
    seen = versions.get(str(sale), 0) if isinstance(versions, dict) else None
    latest = db.execute("""SELECT revision FROM erp.statement_revision
                           WHERE sale_id=%s ORDER BY revision DESC LIMIT 1""", (sale,)).fetchone()
    if type(seen) is not int or seen != (latest["revision"] if latest else 0):
        raise EntryChanged(entry["id"], "거래명세서 보관 이력이 바뀌었습니다. 취소하지 않았습니다. "
                           "다시 조회한 뒤 최근 보관본을 확인하세요.")
    # Another return may have posted or been reversed without a new archive.
    # Older clients did not display a projected total or send the reviewed IDs.
    if entry["kind"] == "sale_return" and "statementReturns" in data:
        active = db.execute("""SELECT id::text AS id FROM erp.ledger_entry
            WHERE target_id=%s AND kind='sale_return' AND state='posted'
              AND reversal_id IS NULL ORDER BY id""", (sale,)).fetchall()
        if data["statementReturns"] != [row["id"] for row in active]:
            raise EntryChanged(entry["id"], "확정 반입 내역이 바뀌어 취소하지 않았습니다. "
                               "다시 조회한 뒤 거래명세서 금액을 확인하세요.")


def save_plan(db, uid, data):
    entry = ident(data, "entry")
    trade = db.execute("""SELECT gross FROM erp.ledger_entry WHERE id=%s AND kind IN ('sale','purchase')
                           AND state='posted' AND reversal_id IS NULL FOR UPDATE""", (entry,)).fetchone()
    if not trade:
        raise EntryChanged(entry, "확정된 원전표를 찾을 수 없습니다. 새로고침 후 다시 확인하세요.")
    applied = db.execute("""SELECT coalesce(sum(gross-credit_amount) FILTER(WHERE state='posted'),0) AS paid,
                                   coalesce(sum(gross-credit_amount) FILTER(WHERE state='draft'),0) AS pending
                            FROM erp.ledger_entry WHERE target_id=%s AND reversal_id IS NULL""",
                         (entry,)).fetchone()
    remaining = trade["gross"] - applied["paid"]
    pending = applied["pending"]
    latest = db.execute("""SELECT revision,amount FROM erp.collection_plan WHERE entry_id=%s
                          ORDER BY revision DESC LIMIT 1""", (entry,)).fetchone()
    revision = number(data, "revision", 0)
    if (revision != (latest["revision"] if latest else 0) or remaining<=0 or
            remaining!=money(data,"remaining",1) or pending!=money(data,"pending")):
        raise EntryChanged(entry, "잔액·초안 또는 일정이 바뀌었습니다. 새로고침 후 다시 확인하세요.")
    amount = money(data, "amount")
    planned = None
    if amount:
        try:
            planned = date.fromisoformat(text(data,"planned",10))
        except ValueError:
            raise Invalid("예정일을 확인하세요.") from None
        if planned < datetime.now(KST).date() or amount > remaining-pending:
            raise Invalid("오늘 이후의 날짜와 초안을 제외한 배정 가능 금액을 확인하세요.")
    elif not latest or not latest["amount"] or data.get("planned")!="":
        raise Invalid("해제할 일정이 없습니다.")
    db.execute("""INSERT INTO erp.collection_plan(id,entry_id,revision,planned_on,amount,remaining,pending,note)
                  VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
               (uid,entry,revision+1,planned,amount,remaining,pending,text(data,"note",160)))


def _quick_revision_note(record, previous):
    # Compare the two adjacent persisted drafts, including their actual adjusted tax.
    # Only report that the memo changed. Never return either memo or the action payload.
    before, after = ("old_", "") if previous else ("", "new_")
    serial = f"이전 일련번호 {record['old_serial']}" if previous else f"새 일련번호 {record['new_serial']}"
    start, end = record[before+"gross"], record[after+"gross"]
    total = f"합계 동일 {end:,}원" if start == end else f"{start:,}원 → {end:,}원"
    lines = [f"{serial} · {total}"]
    if record[before+"trade_date"] != record[after+"trade_date"]:
        lines.append(f"거래일 {record[before+'trade_date']} → {record[after+'trade_date']}")
    if record["kind"] in TRADES:
        if record["old_book_changed" if previous else "new_book_changed"]:
            lines.append("결제 예정 장부 변경")
        for label, key, unit in (("수량", "quantity", ""), ("단가", "price", "원"),
                                 ("공급가액", "supply", "원"), ("세액", "tax", "원")):
            left, right = record[before+key], record[after+key]
            if left != right:
                lines.append(f"{label} {left:,}{unit} → {right:,}{unit}")
    if record["old_memo_changed" if previous else "new_memo_changed"]:
        lines.append("적요 변경")
    return "\n".join(lines)


COPY_SOURCE_METADATA = """
            a.payload->'oneVoucher' AS copy_voucher,
            CASE WHEN jsonb_typeof(a.payload->'extraItems')='array'
                 THEN jsonb_array_length(a.payload->'extraItems') END AS copy_extras,
            a.payload->>'manualItem' AS copy_position, a.payload->>'groupRequest' AS copy_header"""


def complete_statement_source(ids, rows):
    # A changed item list on the new sale never changes the source voucher.
    if not rows or [row["id"] for row in rows] != ids:
        return False
    first = rows[0]
    return (first["copy_position"] is None and (first["copy_extras"] or 0) == len(ids)-1
            and all(row["kind"] == "sale" and row["sku_id"] and not row["cost_type"]
                    and row["party_id"] == first["party_id"] and row["trade_date"] == first["trade_date"]
                    for row in rows)
            and (len(rows) == 1 or all(row["copy_voucher"] is True for row in rows))
            and all(row["copy_position"] == str(i) and row["copy_header"] == str(first["id"])
                    for i, row in enumerate(rows[1:], 2)))


def statement_copy_note(db, source_ids):
    # The new sale can have a different number of items. Describe the whole
    # source voucher and never attribute individual lines by their position.
    missing = "원전표 확인 필요"
    if not isinstance(source_ids, list) or not 1 <= len(source_ids) <= 10:
        return missing
    try:
        ids = [ident({"id": value}, "id") for value in source_ids]
    except Invalid:
        return missing
    rows = db.execute(f"""SELECT e.id,e.reference,e.trade_date,e.party_id,e.reversal_id,
            e.kind,e.sku_id,e.cost_type,{COPY_SOURCE_METADATA},
            (SELECT max(CASE WHEN t.state='posted' THEN 2 ELSE 1 END)
             FROM erp.ledger_entry t WHERE t.target_id=e.id AND t.kind='sale_return'
             AND t.reversal_id IS NULL AND t.state<>'discarded') AS return_state
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        WHERE e.id=ANY(%s) AND e.state='posted'
        ORDER BY e.serial""", (ids,)).fetchall()
    if not complete_statement_source(ids, rows):
        return missing
    first = rows[0]
    parts = ["복사 원본", str(first["trade_date"]), first["reference"], f"원본 {len(rows)}개 품목"]
    if any(r["reversal_id"] for r in rows):
        parts.append("원본 취소")
    if any(r["return_state"] == 2 for r in rows):
        parts.append("반입 내역 있음")
    elif any(r["return_state"] == 1 for r in rows):
        parts.append("반입 초안 있음")
    return " · ".join(parts)


def quick_versions(db, entry, record):
    # A revision consumes the prior draft with the new entry's own action.
    # Follow those decisions in both directions. Reused reference numbers are not links.
    rows = db.execute("""WITH RECURSIVE
        earlier(id) AS (
            SELECT %s::uuid UNION
            SELECT e.id FROM earlier t JOIN erp.ledger_entry e ON e.decision_id=t.id
            WHERE e.state='discarded'
        ), later(id) AS (
            SELECT %s::uuid UNION
            SELECT e.decision_id FROM later t JOIN erp.ledger_entry e ON e.id=t.id
            WHERE e.state='discarded'
        )
        SELECT e.id,e.serial,e.reference,e.kind,e.trade_date,e.quantity,e.price,e.tax,e.gross,
               e.state,e.reversal_id,e.decision_id,a.actor,a.operation,
               a.payload->>'quickEntry' AS quick,a.payload->>'replacesQuick' AS previous
        FROM (SELECT id FROM earlier UNION SELECT id FROM later) t
        JOIN erp.ledger_entry e ON e.id=t.id JOIN erp.action a ON a.id=e.id
        ORDER BY e.serial""", (entry, entry)).fetchall()
    versions = []
    for i, row in enumerate(rows):
        if (row["operation"] != "draft" or row["quick"] != "true" or row["actor"] != record["author"]
                or row["reference"] != record["reference"] or row["kind"] != record["kind"]):
            return []
        previous = rows[i-1] if i else None
        if previous:
            if (previous["decision_id"] != row["id"] or previous["state"] != "discarded"
                    or (row["previous"] or "").strip().lower().replace("-", "") != previous["id"].hex):
                return []
        elif row["previous"]:
            return []
        trade = row["kind"] in TRADES
        status = ("수정 대체" if i+1 < len(rows) else "취소" if row["reversal_id"] else
                  {"draft":"초안", "posted":"확정", "discarded":"폐기"}.get(row["state"], "확인 필요"))
        versions.append(dict(serial=row["serial"], date=row["trade_date"], status=status,
                             current=row["id"] == entry, gross=str(row["gross"]),
                             qty=str(row["quantity"]) if trade else None,
                             price=str(row["price"]) if trade else None,
                             tax=str(row["tax"]) if trade else None))
    return versions


def entry_history(db, data):
    entry = ident(data, "entry")
    record = get(db, """SELECT e.reference,e.serial,e.trade_date,e.state,e.reversed_on,e.reason,e.kind,
            e.gross,e.quantity,e.price,e.gross-e.tax AS supply,e.tax,
            old.trade_date AS old_trade_date,n.trade_date AS new_trade_date,
            a.payload ? 'previousQuickBook' AS old_book_changed,d.payload ? 'previousQuickBook' AS new_book_changed,
            old.serial AS old_serial,old.gross AS old_gross,old.quantity AS old_quantity,old.price AS old_price,
            old.gross-old.tax AS old_supply,old.tax AS old_tax,old.memo IS DISTINCT FROM e.memo AS old_memo_changed,
            n.serial AS new_serial,n.gross AS new_gross,n.quantity AS new_quantity,n.price AS new_price,
            n.gross-n.tax AS new_supply,n.tax AS new_tax,n.memo IS DISTINCT FROM e.memo AS new_memo_changed,
            a.actor AS author,a.created_at,a.operation,d.actor AS reviewer,d.created_at AS decided_at,
            r.actor AS canceled_by,r.created_at AS canceled_at,
            CASE WHEN a.operation IN ('draft','copy_slips') THEN
                 coalesce(a.payload->>'copyOrigin',a.payload->>'favoriteOrigin') END AS copy_origin_id,
            CASE WHEN a.operation='draft' AND a.payload ? 'op' THEN a.payload->'statementSources'
                 WHEN a.operation='draft' AND a.payload ? 'manualItem' AND NOT (a.payload ? 'op')
                      AND a.payload->>'groupRequest' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                 THEN (SELECT parent.payload->'statementSources' FROM erp.action parent
                       WHERE parent.id=(a.payload->>'groupRequest')::uuid AND parent.operation='draft'
                         AND parent.payload ? 'extraItems') END AS statement_sources
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        LEFT JOIN erp.ledger_entry old ON old.decision_id=e.id AND old.state='discarded'
        LEFT JOIN erp.ledger_entry n ON n.id=e.decision_id AND e.state='discarded'
        LEFT JOIN erp.action d ON d.id=e.decision_id LEFT JOIN erp.action r ON r.id=e.reversal_id
        WHERE e.id=%s""", (entry,))
    events = []

    def event(when, actor, label, note=""):
        events.append({"time": when, "actor": actor, "label": label, "note": note})

    if record["old_serial"]:
        event(record["created_at"], record["author"], "빠른전표 수정", _quick_revision_note(record, True))
    elif record["statement_sources"] is not None:
        event(record["created_at"], record["author"], "명세서에서 새 매출로 복사",
              statement_copy_note(db, record["statement_sources"]))
    else:
        event(record["created_at"], record["author"],
              "선택 복사 초안" if record["operation"] == "copy_slips" else "전표 등록")
    if record["new_serial"]:
        event(record["decided_at"], record["reviewer"], "초안 수정 대체", _quick_revision_note(record, False))
    elif record["decided_at"]:
        event(record["decided_at"], record["reviewer"],
              "초안 폐기" if record["state"] == "discarded" else "장부 확정")
    for revision in db.execute("""SELECT s.saved_at,s.revision,s.reason,a.actor
            FROM erp.statement_revision s JOIN erp.action a ON a.id=s.id
            WHERE s.sale_id=%s ORDER BY s.revision""", (entry,)):
        event(revision["saved_at"], revision["actor"], f"명세서 {revision['revision']}차 보관", revision["reason"])
    if record["state"] == "posted" and record["kind"] in ("sale", "purchase", "income", "expense"):
        # The parent action records the entire source voucher, even when copied
        # lines were reordered or removed. Report creation once, not per output line.
        for copy in db.execute("""SELECT a.created_at,a.actor,e.reference,e.trade_date,
                   a.operation,a.payload ? 'favoriteOrigin' AS favorite,
                   e.state,e.reversal_id,n.id AS replacement,
                   CASE WHEN jsonb_typeof(a.payload->'statementSources')='array'
                        THEN jsonb_array_length(a.payload->'statementSources') END AS source_count
                FROM erp.action a JOIN erp.ledger_entry e ON e.id=a.id
                LEFT JOIN erp.ledger_entry n ON n.id=e.decision_id AND e.state='discarded'
                WHERE a.operation IN ('draft','copy_slips')
                  AND NOT (a.payload ? 'replacesQuick')
                  AND (((a.payload ? 'copyOrigin' OR a.payload ? 'favoriteOrigin')
                        AND lower(replace(trim(coalesce(a.payload->>'copyOrigin',
                            a.payload->>'favoriteOrigin')),'-',''))=%s)
                    OR (a.operation='draft' AND a.payload ? 'statementSources'
                        AND a.payload->>'op'='draft' AND e.kind='sale'
                        AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                            CASE WHEN jsonb_typeof(a.payload->'statementSources')='array'
                                 THEN a.payload->'statementSources' ELSE '[]'::jsonb END) AS src(value)
                            WHERE lower(replace(trim(src.value),'-',''))=%s)))
                ORDER BY a.created_at,e.serial""", (entry.hex, entry.hex)):
            state = "취소" if copy["reversal_id"] else {
                "draft": "초안", "posted": "확정", "discarded": "폐기"
            }.get(copy["state"], "확인 필요")
            if copy["source_count"] is None:
                # A quick edit keeps favoriteOrigin, but replaces the first draft.
                if copy["replacement"]:
                    state = "수정 대체"
                label = ("선택 복사로 초안 작성" if copy["operation"] == "copy_slips" else
                         "즐겨찾기로 초안 작성" if copy["favorite"] else "전표 복사로 초안 작성")
                event(copy["created_at"], copy["actor"], label,
                      f"{copy['trade_date']} · {copy['reference']} · 현재 상태 {state}")
                continue
            event(copy["created_at"], copy["actor"], "명세서로 새 매출 초안 작성",
                  f"원본 {copy['source_count']}개 품목 · 복사 당시 첫 전표 {copy['trade_date']} · "
                  f"{copy['reference']} · 첫 전표 현재 상태 {state}")
    if record["canceled_at"]:
        event(record["canceled_at"], record["canceled_by"], "전표 취소",
              f"취소일 {record['reversed_on']} · {record['reason']}")
    result = {"reference": record["reference"], "serial": record["serial"], "date": record["trade_date"],
              "events": sorted(events, key=lambda e: e["time"])}
    if record["old_serial"] or record["new_serial"]:
        result["quickVersions"] = quick_versions(db, entry, record)
    # History can be opened long after the ledger snapshot, including after a reversal.
    if record["copy_origin_id"]:
        origin = record["copy_origin_id"]
        source = None
        if re.fullmatch(r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", origin):
            source = db.execute("""SELECT reversal_id IS NOT NULL AS canceled FROM erp.ledger_entry
                WHERE id=%s AND id<>%s AND state='posted'""", (origin, entry)).fetchone()
        result["copyOrigin"] = {"id": origin, "canceled": source["canceled"] if source else None}
    return result


def discarded_list(db, data):
    first, last = (date.fromisoformat(text(data, k, 10)) for k in ("from", "to"))
    basis = data.get("dateBasis", "discarded")
    if basis not in ("discarded", "trade"):
        raise Invalid("폐기 초안 조회 기준을 확인하세요.")
    if first > last:
        raise Invalid("자료일자 조회 기간을 확인하세요." if basis == "trade" else "폐기일 조회 기간을 확인하세요.")
    term = text(data, "query", 80, optional=True)
    field = text(data, "field", 12, optional=True) or "all"
    if field not in ("all", "serial", "book", "party", "sku", "reference", "voucher"):
        raise Invalid("검색 항목을 확인하세요.")
    if field != "all" and not term:
        raise Invalid("검색할 번호나 코드를 입력하세요.")
    # A grouped discard has a parent action and server-generated child actions.
    # Scope its read-back before pagination, without exposing the action payloads.
    request = ident(data, "manualDiscard") if "manualDiscard" in data else None
    rows = db.execute("""WITH current_books AS (
            SELECT DISTINCT ON (book) (payload->>'book')::uuid AS book,
                   (payload->>'bookNo')::int AS book_no
            FROM erp.action WHERE operation='book_profile'
            ORDER BY book, (payload->>'revision')::int DESC
        )
        SELECT e.id,e.serial,e.trade_date,e.reference,e.kind,e.tax,e.gross,e.memo,
            coalesce(head.reference,e.reference) AS voucher_ref,
            s.code AS sku_code,s.name AS sku_name,s.unit,
            CASE WHEN s.id IS NOT NULL THEN e.quantity END AS quantity,
            CASE WHEN s.id IS NOT NULL THEN e.price END AS price,
            p.name AS party,p.code AS party_code,b.name AS book,c.book_no,a.actor AS author,d.actor AS reviewer,
            d.created_at AS discarded_at,
            CASE WHEN d.operation='draft' AND d.payload ? 'replacesQuick' THEN 'revision'
                 WHEN d.operation <> 'discard' THEN NULL
                 WHEN e.receipt_group IS NOT NULL THEN 'receipt'
                 WHEN a.operation = 'voucher_settlement' THEN 'settlement'
                 WHEN a.operation = 'draft' AND
                     (d.payload ? 'manualGroup' OR (NOT (d.payload ? 'op') AND d.payload ? 'groupRequest'))
                     THEN 'manual'
                 ELSE 'single' END AS discard_method,
            CASE WHEN a.operation IN ('draft','copy_slips') THEN
                 coalesce(a.payload->>'copyOrigin',a.payload->>'favoriteOrigin') END AS copy_origin_id,
            (a.operation = 'copy_slips' OR (a.operation='draft' AND
             (a.payload ? 'copyOrigin' OR a.payload ? 'favoriteOrigin'))) AS copied
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id JOIN erp.action d ON d.id=e.decision_id
        -- Resolve only server-created children, never infer a voucher from a numbered suffix.
        LEFT JOIN erp.action parent ON parent.id=CASE WHEN a.operation='draft'
            AND NOT (a.payload ? 'op') AND a.payload ? 'manualItem' AND a.payload->'oneVoucher'='true'::jsonb
            THEN (a.payload->>'groupRequest')::uuid END
            AND parent.actor=a.actor AND parent.operation='draft'
            AND parent.payload->'oneVoucher'='true'::jsonb AND jsonb_typeof(parent.payload->'extraItems')='array'
        LEFT JOIN erp.ledger_entry head ON head.id=parent.id AND head.party_id=e.party_id AND head.kind=e.kind
        LEFT JOIN erp.party p ON p.id=e.party_id LEFT JOIN erp.cash_book b ON b.id=e.book_id
        LEFT JOIN erp.sku s ON s.id=e.sku_id AND e.kind IN ('sale','purchase','sale_return','purchase_return')
        LEFT JOIN current_books c ON c.book=e.book_id
        WHERE e.state='discarded'
            AND (%s::uuid IS NULL OR (d.operation='discard' AND
                 ((d.id=%s AND d.payload ? 'manualGroup') OR
                  (NOT (d.payload ? 'op') AND d.payload->>'groupRequest'=%s))))
            AND (CASE WHEN %s='trade' THEN e.trade_date
                      ELSE (d.created_at AT TIME ZONE 'Asia/Seoul')::date END) BETWEEN %s AND %s
            AND CASE %s
                WHEN 'serial' THEN e.serial::text=%s
                WHEN 'reference' THEN lower(e.reference)=lower(%s)
                WHEN 'voucher' THEN lower(coalesce(head.reference,e.reference))=lower(%s)
                WHEN 'book' THEN c.book_no::text=%s
                WHEN 'party' THEN lower(p.code)=lower(%s)
                WHEN 'sku' THEN lower(s.code)=lower(%s)
                ELSE strpos(lower(concat_ws(' ',e.reference,p.name,p.code,b.name,e.memo,e.serial,c.book_no,s.code,s.name)),lower(%s))>0
            END
        ORDER BY d.created_at DESC,e.serial DESC LIMIT 201""",
        (request, request, str(request), basis, first, last, field, term, term, term, term, term, term, term)).fetchall()
    result = {"items": rows[:200], "more": len(rows)>200, "dateBasis": basis}
    if request:
        result["manualDiscard"] = str(request)
    return result


def plan_history(db, data):
    return db.execute("""SELECT p.revision,p.planned_on,p.amount,p.note,a.actor,
                         to_char(a.created_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD HH24:MI') AS recorded
                         FROM erp.collection_plan p JOIN erp.action a ON p.id=a.id
                         WHERE p.entry_id=%s ORDER BY p.revision DESC""",(ident(data,"entry"),)).fetchall()


def save_terms(db, uid, data):
    party = ident(data, "party")
    side, rule = text(data, "side"), text(data, "rule")
    check_side(db, party, side)
    value = number(data, "value", 0)
    if side not in TRADES or rule not in ("none", "days", "next") or (
            rule == "none" and value or rule == "days" and value > 365 or
            rule == "next" and not 1 <= value <= 31):
        raise Invalid("거래일 후 0~365일 또는 다음 달 1~31일을 선택하세요.")
    revision = number(data, "revision", 0)
    if not db.execute("""INSERT INTO erp.payment_terms(id,party_id,side,revision,rule,value)
        SELECT %s,%s,%s,%s,%s,%s WHERE %s=(SELECT coalesce(max(revision),0)
            FROM erp.payment_terms WHERE party_id=%s AND side=%s)
        ON CONFLICT DO NOTHING""", (uid,party,side,revision+1,rule,value,revision,party,side)).rowcount:
        raise Invalid("결제 조건이 변경되었습니다. 새로고침 후 다시 확인하세요.")


def child_action(db, uid, *, copy_origin=None):
    # Ledger rows and their decisions each require distinct action IDs.
    return db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
        SELECT gen_random_uuid(),actor,operation,jsonb_strip_nulls(
            jsonb_build_object('groupRequest',id,'copyOrigin',%s::uuid))
        FROM erp.action WHERE id=%s RETURNING id""", (copy_origin, uid)).fetchone()["id"]


def copy_private_items(db, uid, data):
    party, source, side = ident(data, "party"), ident(data, "sourceParty"), text(data, "side")
    ids = data.get("sources")
    if party == source or side not in TRADES or not isinstance(ids, list) or not 1 <= len(ids) <= 50:
        raise Invalid("같은 거래 구분의 다른 전용품목장에서 1~50건을 선택하세요.")
    for target in (party, source):
        check_side(db, target, side)
        check_private_book(db, target, side)
    expected = [ident({"id": value}, "id") for value in ids]
    if len(set(expected)) != len(expected):
        raise Invalid("동일한 전용품목이 중복되었습니다.")
    # Do not accept item terms from the client. Recheck current revisions under the book lock.
    rows = db.execute("""SELECT DISTINCT ON (sku_id) id,sku_id,active,alias,quantity,price
        FROM erp.private_item WHERE party_id=%s AND side=%s
        ORDER BY sku_id,revision DESC""", (source, side)).fetchall()
    selected = set(expected)
    rows = [r for r in rows if r["active"] and r["id"] in selected]
    if len(rows) != len(selected):
        raise Invalid("원본 전용품목이 변경되었습니다. 다시 확인하세요.")
    for row in rows:
        save_private_item(db, child_action(db, uid), {
            "party": str(party), "side": side, "sku": str(row["sku_id"]),
            "revision": 0, "active": True, "price": row["price"],
            "qty": row["quantity"], "alias": row["alias"],
        })


def renew_private_items(db, uid, data):
    party, side = ident(data, "party"), text(data, "side")
    include_new, price_only = data.get("includeNew"), data.get("priceOnly")
    sources = data.get("sources")
    if side not in TRADES or type(include_new) is not bool or type(price_only) is not bool:
        raise Invalid("전용품목 갱신 방식을 확인하세요.")
    if not isinstance(sources, list) or not 1 <= len(sources) <= 50:
        raise Invalid("갱신할 전용품목을 1~50건 선택하세요.")
    check_side(db, party, side)
    check_private_book(db, party, side)
    expected = {}
    for item in sources:
        if not isinstance(item, dict):
            raise Invalid("선택한 전표를 확인하세요.")
        entry = ident(item, "entry")
        if entry in expected:
            raise Invalid("동일한 전표가 중복되었습니다.")
        expected[entry] = number(item, "revision", 0)
    # Resolve the latest non-canceled original per SKU again under the ledger write lock.
    rows = db.execute("""WITH latest AS (
            SELECT DISTINCT ON (sku_id) id,sku_id,quantity,price
            FROM erp.ledger_entry WHERE party_id=%s AND kind=%s AND sku_id IS NOT NULL
                AND state='posted' AND reversal_id IS NULL AND price>0 AND quantity>0
            ORDER BY sku_id,serial DESC)
        SELECT l.*,s.name FROM latest l JOIN erp.sku s ON s.id=l.sku_id
        WHERE l.id=ANY(%s) ORDER BY l.sku_id""", (party, side, list(expected))).fetchall()
    if len(rows) != len(expected):
        raise Invalid("최근 확정 전표가 달라졌습니다. 새로고침 후 다시 비교하세요.")
    for row in rows:
        current = latest_private_item(db, party, side, row["sku_id"])
        if (not current and not include_new) or (current and not current["active"]):
            raise Invalid("신규 품목 포함 여부와 전용품목 사용 상태를 확인하세요.")
        qty = (current["quantity"] if current else 1) if price_only else row["quantity"]
        save_private_item(db, child_action(db, uid), {
            "party": str(party), "side": side, "sku": str(row["sku_id"]),
            "revision": expected[row["id"]], "active": True, "price": row["price"],
            "qty": qty, "alias": current["alias"] if current else row["name"],
        })


def copy_prefix(uid, data):
    return f"CP-{day(data):%Y%m%d}-{uid.hex[:10]}-"


def product_tax_exempt(db, sku):
    profile = db.execute("""SELECT a.payload->'taxFree'='true'::jsonb AS exempt
        FROM erp.item_profile i JOIN erp.action a ON a.id=i.id WHERE i.sku_id=%s
        ORDER BY i.revision DESC LIMIT 1""", (sku,)).fetchone()
    return bool(profile and profile["exempt"])


def rounded_product_tax(db, row):
    """Copy the supply unchanged. Apply the policy to each new product line only."""
    if row["cost_type"]:
        return row["tax"]
    supply = row["quantity"] * row["price"]
    gross = (supply + row["tax"] + 5) // 10 * 10
    if gross < supply or gross >= 10**12:
        raise Invalid("품목별 10원 반올림 후 세액 또는 합계를 확인하세요.")
    if gross != supply and not row["tax"] and row["sku_id"] and product_tax_exempt(db, row["sku_id"]):
        raise Invalid("면세 품목의 공급가액이 10원 단위인지 확인하세요.")
    return gross - supply


def locked_copy_sources(db, ids):
    # Dispatch freight belongs to the booking even when it has no item-level order fields.
    # Match the serial order used to lock a complete voucher during reversal.
    sources = {r["id"]: r for r in db.execute(f"""SELECT e.*, {COPY_SOURCE_METADATA}
        FROM erp.ledger_entry e
        JOIN erp.action a ON a.id=e.id
        WHERE e.id=ANY(%s) AND e.state='posted' AND e.reversal_id IS NULL AND e.target_id IS NULL
        AND e.kind IN ('sale','purchase','income','expense') AND e.receipt_group IS NULL
        AND e.credit_source_id IS NULL AND e.bank_ref IS NULL AND e.movement_id IS NULL
        AND e.balju_link IS NULL AND e.balju_line IS NULL AND e.balju_order IS NULL
        AND NOT (a.payload ? 'bookingBatch') ORDER BY e.serial FOR UPDATE OF e""", (ids,)).fetchall()}
    if len(sources) != len(ids):
        raise Invalid("복사할 수 없는 전표가 있습니다. 연결·취소 여부를 다시 확인하세요.")
    return sources


def check_statement_copy(db, data):
    # The register supplies the original voucher in item order, even if the user
    # edits, removes or adds items in the new sale. Never match on displayed numbers.
    values = data["statementSources"]
    if (data["op"] != "draft" or data.get("kind") != "sale"
            or not isinstance(values, list) or not 1 <= len(values) <= 10
            or any(k in data for k in ("copyOrigin", "favoriteOrigin", "replacesQuick", "quickEntry",
                                       "movement", "target", "baljuLine", "baljuOrder", "baljuAmount",
                                       "bookingBatch", "bankRef", "creditSource", "manualItem", "groupRequest"))):
        raise Invalid("거래명세서에서 복사할 수기 매출 전표를 확인하세요.")
    ids = [ident({"id": value}, "id") for value in values]
    sources = locked_copy_sources(db, ids)
    if not complete_statement_source(ids, list(sources.values())):
        raise Invalid("원전표의 모든 품목을 순서대로 다시 선택하세요.")
    if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE target_id=ANY(%s)
            AND kind='sale_return' AND state<>'discarded' AND reversal_id IS NULL LIMIT 1""", (ids,)).fetchone():
        raise Invalid("원전표에 반입 내역이 있습니다. 명세서 목록을 다시 확인하세요.")


def copy_slips(db, uid, data):
    source_ids = data.get("sources")
    if not isinstance(source_ids, list) or not 1 <= len(source_ids) <= 50:
        raise Invalid("복사할 전표를 1~50건 선택하세요.")
    ids = [ident({"id": v}, "id") for v in source_ids]
    if len(set(ids)) != len(ids):
        raise Invalid("중복된 전표는 복사할 수 없습니다.")
    when = day(data).isoformat()
    sources = locked_copy_sources(db, ids)
    prefix = copy_prefix(uid, data)
    for index, key in enumerate(ids, 1):
        r = sources[key]
        values = dict(kind=r["kind"], date=when, memo=r["memo"], price=r["price"],
                      reference=f"{prefix}{index:02}")
        if r["kind"] in TRADES:
            values.update(party=str(r["party_id"]), sku=str(r["sku_id"]) if r["sku_id"] else "",
                          qty=r["quantity"], tax=rounded_product_tax(db, r), costType=r["cost_type"])
        else:
            values["book"] = str(r["book_id"])
        draft(db, child_action(db, uid, copy_origin=key), values)
    return {"saved": True, "prefix": prefix}


def receipt_group(db, uid, data):
    parts = data.get("parts")
    if not isinstance(parts, list) or not 2 <= len(parts) <= 50 or not all(isinstance(p, dict) for p in parts):
        raise Invalid("매출 원전표를 2~50건 선택하세요.")
    amounts = {ident(p, "target"): money(p, "amount", 1) for p in parts}
    if len(amounts) != len(parts) or sum(amounts.values()) != money(data, "amount", 1):
        raise Invalid("중복 전표 없이 입금액 전액을 배정하세요.")
    ref = text(data, "bankRef", 48)
    db.execute("SELECT id FROM erp.ledger_entry WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE",
               (list(amounts),)).fetchall()
    for i, (target, amount) in enumerate(sorted(amounts.items()), 1):
        row = dict(kind="receipt", book=data.get("book"), party=data.get("party"), date=data.get("date"),
                   target=str(target), price=amount, reference=f"RC-{uid.hex[:12]}-{i:02}",
                   memo=f"일괄 수금 · {ref} · {i}/{len(parts)}")
        if i == 1:
            row["bankRef"] = ref
        draft(db, uid if i == 1 else child_action(db, uid), row, uid)


def check_payment_book(db, method, book, when):
    if method not in ("cash", "bank"):
        raise Invalid("결제방법은 현금 또는 은행을 선택하세요.")
    info = get(db, """SELECT b.opening_date,
        EXISTS (SELECT 1 FROM erp.bank_source s WHERE s.book_id=b.id) AS linked
        FROM erp.cash_book b WHERE b.id=%s""", (book,))
    if when < info["opening_date"]:
        raise Invalid("결제장부 기초일 이후의 거래만 지정하세요.")
    if method == "cash" and info["linked"]:
        raise Invalid("통장과 연결된 결제장부는 은행을 선택하세요.")


def validate_due_plan(plan, total, multiple):
    if not isinstance(plan, dict) or set(plan) != {"planned", "amount", "note"}:
        raise Invalid("수금·지급 예정일, 금액, 내용을 확인하세요.")
    amount = money(plan, "amount", 1)
    if amount > total or (multiple and amount != total):
        raise Invalid("예정 금액은 합계 이내로, 여러 품목 한 전표는 전액으로 지정하세요.")
    text(plan, "note", 160)
    try:
        planned = date.fromisoformat(text(plan, "planned", 10))
    except ValueError:
        raise Invalid("예정일을 확인하세요.") from None
    if planned.isoformat() != plan["planned"] or planned < datetime.now(KST).date():
        raise Invalid("오늘 이후의 예정일을 지정하세요. 지난 일정은 제외하고 확정할 수 있습니다.")


def decide_due_plan(db, uid, data, plan, rows):
    """Register only the proposal on the locked draft, atomically with its posting."""
    if plan is None:
        if "dueDecision" in data:
            raise Invalid("초안에 등록할 일정이 없습니다.")
        return
    if data.get("dueDecision") == "skip":
        return
    if data.get("dueDecision") != "register":
        raise Invalid("초안의 수금·지급 예정 등록 여부를 선택하세요.")
    multiple = len(rows) > 1
    validate_due_plan(plan, sum(row["gross"] for row in rows), multiple)
    for row in rows:
        # Each confirmed line has its own outstanding balance. Never repeat the voucher total.
        action = db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
            SELECT gen_random_uuid(),actor,'collection_plan',
                   jsonb_build_object('postRequest',id,'entry',%s::uuid)
            FROM erp.action WHERE id=%s RETURNING id""", (row["id"], uid)).fetchone()["id"]
        save_plan(db, action, dict(plan, entry=str(row["id"]), revision=0, pending=0,
                                   remaining=row["gross"], amount=row["gross"] if multiple else plan["amount"]))


def validate_payment_plan(db, data):
    # This is an instruction for the next screen. It never creates cash or a bank transaction.
    plan = data["paymentPlan"]
    if (data["op"] != "draft" or data.get("kind") not in ("sale", "purchase")
            or not isinstance(plan, dict) or set(plan) != {"method", "book"}
            or any(k in data for k in ("movement", "baljuLine", "baljuOrder", "bookingBatch", "bankRef",
                                       "groupRequest", "manualItem", "target", "book"))
            or ("extraItems" in data and data.get("oneVoucher") is not True)):
        raise Invalid("결제장부는 수기 매입·매출 한 전표에만 지정할 수 있습니다.")
    check_payment_book(db, plan["method"], ident(plan, "book"), day(data))


def settlement_parts(db, data, exclude=()):
    """Rebuild the entire unpaid balance from locked trade rows, twice (draft and post)."""
    voucher, party, book = (ident(data, key) for key in ("voucher", "party", "book"))
    kind, when, amount = text(data, "kind"), day(data), money(data, "amount", 1)
    if (kind not in ("receipt", "payment") or data.keys() - {
            "op", "request", "actor", "kind", "party", "book", "date", "voucher",
            "amount", "parts", "reference", "memo", "paymentMethod", "slipNote"}):
        raise Invalid("수기 전표의 전체 수금·지급만 선택하세요.")
    rows = db.execute("""SELECT e.*, a.payload FROM erp.ledger_entry e
        JOIN erp.action a ON a.id=e.id AND a.operation='draft'
        WHERE (e.id=%s AND a.payload ? 'paymentPlan' AND a.payload->>'op'='draft'
                        AND NOT (a.payload ? 'extraItems'))
           OR (a.payload->'oneVoucher'='true'::jsonb AND
              (e.id=%s OR (a.payload->>'groupRequest'=%s AND NOT (a.payload ? 'op') AND a.payload ? 'manualItem')))
        ORDER BY e.serial FOR UPDATE OF e""", (voucher, voucher, str(voucher))).fetchall()
    if (not rows or rows[0]["id"] != voucher or
            (len(rows) == 1 and not rows[0]["payload"].get("paymentPlan")) or
            len(rows[0]["payload"].get("extraItems", [])) + 1 != len(rows) or
            any(r["kind"] != TARGET[kind] or r["party_id"] != party or r["state"] != "posted"
                or r["reversal_id"] or r["balju_line"] or r["balju_link"] or r["movement_id"]
                or r["trade_date"] > when for r in rows)):
        raise Invalid("확정된 수기 전표의 거래처·방향·거래일과 연결 상태를 확인하세요.")
    if rows[0]["payload"].get("paymentPlan") or "paymentMethod" in data:
        check_payment_book(db, data.get("paymentMethod"), book, when)
    # Read applications after acquiring the locks so a concurrent partial settlement is visible.
    used = {}
    for item in db.execute("""SELECT target_id, bool_or(state='draft') AS pending,
            max(coalesce(reversed_on, trade_date)) AS latest,
            coalesce(sum(gross-credit_amount) FILTER (WHERE reversal_id IS NULL),0) AS applied
        FROM erp.ledger_entry WHERE target_id=ANY(%s::uuid[]) AND state<>'discarded'
        AND NOT (id=ANY(%s::uuid[])) GROUP BY target_id""", ([r["id"] for r in rows], list(exclude))):
        if item["pending"]:
            raise Invalid("연결된 결제·반품 초안을 먼저 처리하세요.")
        if item["latest"] > when:
            raise Invalid("마지막 결제·반품·취소일 이후로 입력하세요.")
        used[item["target_id"]] = int(item["applied"])
    parts = [{"target": str(r["id"]), "amount": r["gross"] - used.get(r["id"], 0)} for r in rows
             if r["gross"] != used.get(r["id"], 0)]
    if (not parts or parts != data.get("parts") or sum(p["amount"] for p in parts) != amount
            or any(type(p["amount"]) is not int for p in data["parts"])):
        raise Invalid("전표의 미결 잔액이 다릅니다. 새로고침 후 전체 금액을 확인하세요.")
    lock_settlement_book(db, book)
    if db.execute("""SELECT 1 FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        WHERE e.book_id=%s AND e.trade_date=%s AND e.party_id=%s AND e.kind=%s
          AND e.state<>'discarded' AND e.reversal_id IS NULL AND e.bank_ref IS NOT NULL
          AND CASE WHEN e.receipt_group IS NULL THEN e.gross ELSE (a.payload->>'amount')::bigint END=%s""",
        (book, when, party, kind, amount)).fetchone():
        raise Invalid("같은 장부·거래처·날짜·금액의 통장 전표를 먼저 확인하세요.")
    return parts


def draft_settlement(db, uid, data):
    parts = settlement_parts(db, data)
    base = text(data, "reference", 61)
    common = {k: data.get(k) for k in ("kind", "party", "book", "date", "memo")}
    for index, part in enumerate(parts, 1):
        row = dict(common, target=part["target"], price=part["amount"],
                   reference=base if index == 1 else f"{base}-{index:02}")
        draft(db, uid if index == 1 else child_action(db, uid), row)
    return {"saved": True, "count": len(parts)}


def check_decision_state(row, op, prefix=""):
    """Check the locked entry before applying any part of a reviewed decision."""
    if row["reversal_id"]:
        reason = "이미 취소된 전표입니다."
    elif row["state"] == "discarded":
        reason = "이미 폐기된 초안입니다."
    elif op in ("post", "discard") and row["state"] == "posted":
        reason = "이미 확정된 전표입니다."
    elif op == "reverse" and row["balju_link"]:
        reason = "발주모아와 연결된 전표입니다. 연결 내역을 확인하세요."
    else:
        return
    raise EntryChanged(row["id"], prefix + reason + " 이번 요청은 반영되지 않았습니다.")


def decide_settlement(db, uid, data, group):
    if not group or data.get("settlementGroup") != group:
        raise Invalid("전표 전체 수금·지급 내역을 함께 처리하세요.")
    rows = db.execute("""SELECT e.id,e.target_id,e.gross,e.state,e.reversal_id,e.balju_link,a.payload
        FROM erp.ledger_entry e
        JOIN erp.action a ON a.id=e.id AND a.operation='voucher_settlement'
        WHERE e.id=%s OR a.payload->>'groupRequest'=%s ORDER BY e.serial FOR UPDATE OF e""",
        (group, group)).fetchall()
    parts = [{"target": str(r["target_id"]), "amount": r["gross"]} for r in rows]
    if not rows or str(rows[0]["id"]) != group or parts != rows[0]["payload"].get("parts"):
        raise Invalid("전체 수금·지급의 연결 내역을 확인하세요.")
    for row in rows:
        check_decision_state(row, data["op"])
    if data["op"] == "post":
        settlement_parts(db, rows[0]["payload"], [r["id"] for r in rows])
    for index, row in enumerate(rows):
        apply_single(db, child_action(db, uid) if index else uid, dict(data, entry=str(row["id"])))
    return {"saved": True, "count": len(rows)}


def check_shipment_source(db, entry):
    # Mirror the existing manual-after-connected check. A different shipment
    # can have identical terms and must remain a separate, billable movement.
    match = db.execute("""SELECT reference FROM erp.ledger_entry
            WHERE kind='sale' AND party_id=%(party_id)s AND sku_id=%(sku_id)s
              AND trade_date=%(trade_date)s AND quantity=%(quantity)s AND price=%(price)s
              AND (tax=%(tax)s OR gross=((%(gross)s::bigint+5)/10)*10 OR ((gross+5)/10)*10=%(gross)s)
              AND movement_id IS NULL AND balju_line IS NULL AND balju_link IS NULL
              AND state<>'discarded' AND reversal_id IS NULL
            ORDER BY serial DESC LIMIT 1""", entry).fetchone()
    if match:
        raise Invalid(f"수기 매출 전표 [{match['reference']}]와 거래 조건이 같습니다. 기존 전표를 먼저 확인하세요.")


def check_manual_source(db, kind, party, sku, trade_date, qty, price, tax):
    if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE kind=%s AND party_id=%s AND sku_id=%s
            AND trade_date=%s AND quantity=%s AND price=%s
            AND (tax=%s OR ((gross+5)/10)*10=%s OR gross=%s)
            AND (balju_line IS NOT NULL OR balju_link IS NOT NULL OR movement_id IS NOT NULL)
            AND state<>'discarded' AND reversal_id IS NULL LIMIT 1""",
            (kind, party, sku, trade_date, qty, price, tax, qty * price + tax, (qty * price + tax + 5) // 10 * 10)).fetchone():
        raise Invalid("발주모아·물류 연결 거래와 일치합니다. 기존 전표를 먼저 확인하세요.")


def draft_items(db, uid, data, stock_allowed):
    """Save ordinary manual lines atomically. Each remains an independently confirmable draft."""
    from psycopg.types.json import Jsonb

    items = data["extraItems"]
    shared = {"kind", "date", "party", "slipCategory", "slipNote", "slipPriority", "paymentPlan",
              "noProof", "proofBasis", "quickEntry"}
    fields = {"sku", "qty", "price", "tax", "memo", "manualStock", "privateBasis", "itemNote", "itemMemos"}
    single = data.get("oneVoucher", False)
    if (type(single) is not bool or not isinstance(items, list) or not 1 <= len(items) <= 9
            or text(data, "kind") not in TRADES
            or data.keys() - shared - fields - {"op", "actor", "request", "reference", "extraItems",
                                                "oneVoucher", "duePlan", "taxFreeBases"}):
        raise Invalid("수기 상품 매입·매출만 2~10개 품목으로 입력하세요.")
    base = text(data, "reference", 61)
    common = {k: data[k] for k in shared if k in data}
    first = {k: data[k] for k in fields if k in data}
    lines = [first, *items]
    if "taxFreeBases" in data:
        bases = data["taxFreeBases"]
        if not isinstance(bases, list) or len(bases) != len(lines):
            raise Invalid("품목별 과세 구분을 다시 확인하세요.")
        # Two editors can enter the same products in opposite orders. Lock once
        # in stable SKU order, then report errors in the original screen order.
        skus = []
        for index, item in enumerate(lines, 1):
            try:
                if not isinstance(item, dict):
                    raise Invalid("수기 상품 정보만 입력하세요.")
                skus.append(ident(item, "sku"))
            except Invalid as exc:
                raise Invalid(f"{index}번째 품목 · {exc}") from exc
        locked = {r["id"] for r in db.execute(
            "SELECT id FROM erp.sku WHERE id=ANY(%s) ORDER BY id FOR UPDATE", (skus,))}
    seen = set()
    total = 0
    for index, item in enumerate(lines, 1):
        try:
            if not isinstance(item, dict) or item.keys() - fields:
                raise Invalid("수기 상품 정보만 입력하세요.")
            if not stock_allowed and item.get("manualStock"):
                raise Invalid("재고 반영에는 재고 관리 권한이 필요합니다.")
            sku = ident(item, "sku")
            if "taxFreeBases" in data:
                if sku not in locked:
                    raise Invalid("선택한 품목을 다시 확인하세요.")
                validate_manual_trade_tax(dict(item, taxFreeBasis=bases[index - 1]), product_tax_exempt(db, sku))
            else:
                get(db, "SELECT id FROM erp.sku WHERE id=%s", (sku,))
            warehouse = ident(item, "manualStock") if item.get("manualStock") else None
            if (sku, warehouse) in seen:
                raise Invalid("같은 품목과 재고 처리 방식이 중복됩니다. 수량을 확인하세요.")
            seen.add((sku, warehouse))
            ref = base if index == 1 else f"{base}-{index:02}"
            line = dict(common, **item, reference=ref)
            # Keep the original request as the first draft for retry and selection.
            # Child actions retain their own private price basis and the shared internal notes.
            child = uid
            if index > 1:
                child = db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
                    SELECT gen_random_uuid(),actor,operation,%s FROM erp.action WHERE id=%s RETURNING id""",
                    (Jsonb(dict(line, groupRequest=str(uid), manualItem=index, oneVoucher=single)), uid)).fetchone()["id"]
            total += draft(db, child, line)
            if single and total > MAX_AMOUNT:
                raise Invalid("한 전표 합계는 1조원 미만으로 입력하세요.")
        except Invalid as exc:
            raise Invalid(f"{index}번째 품목 · {exc}") from exc
    if "duePlan" in data:
        validate_due_plan(data["duePlan"], total, True)
    return {"saved": True, "count": len(items) + 1}


def decide_manual_items(db, uid, data, stock_allowed):
    """Decide a complete, unchanged manual group in the caller's single transaction."""
    op, group, lines = data["op"], ident(data, "manualGroup"), data.get("manualLines")
    if ("entry" in data or "group" in data or not isinstance(lines, list) or not 2 <= len(lines) <= 10
            or not all(isinstance(line, dict) and not line.keys() - {"id", "basis", "priceChecked"}
                       for line in lines)):
        raise Invalid("함께 입력한 품목 전체를 확인하세요.")
    ids = [ident(line, "id") for line in lines]
    # Order and membership come from the original request and server-created child actions.
    rows = db.execute("""SELECT e.*, a.payload AS source FROM erp.ledger_entry e
        JOIN erp.action a ON a.id=e.id AND a.operation='draft'
        WHERE e.id=ANY(%s::uuid[]) ORDER BY e.serial FOR UPDATE OF e""", (ids,)).fetchall()
    if (ids[0] != group or [r["id"] for r in rows] != ids
            or not isinstance(rows[0]["source"].get("extraItems"), list)
            or len(rows[0]["source"]["extraItems"]) + 1 != len(rows)
            or type(data.get("manualTotal")) is not int or data["manualTotal"] != sum(r["gross"] for r in rows)):
        raise Invalid("품목 목록이나 합계가 달라졌습니다. 새로고침 후 전체를 확인하세요.")
    header = rows[0]
    expected = "posted" if op == "reverse" else "draft"
    for index, row in enumerate(rows, 1):
        source = row["source"]
        check_decision_state(row, op, f"{index}번째 품목 · ")
        if (index > 1 and ("op" in source or source.get("groupRequest") != str(group)
                          or source.get("manualItem") != index)
                or row["kind"] not in TRADES or not row["sku_id"]
                or any(row[k] != header[k] for k in ("party_id", "kind", "trade_date"))
                or row["state"] != expected or row["reversal_id"] or row["balju_link"]
                or row["balju_line"] or row["movement_id"] or row["receipt_group"]):
            raise Invalid(f"{index}번째 품목 · 처리 상태와 연결 내역을 확인하세요. 전체 처리를 중단했습니다.")
        if op != "discard" and row["manual_stock_id"] and not stock_allowed:
            raise Invalid("재고 반영에는 재고 관리 권한이 필요합니다.")
    reviewed = {}
    if op == "post":
        # Lines for one SKU in different warehouses share the same pre-posting price history.
        db.execute("SELECT id FROM erp.sku WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE",
                   ([r["sku_id"] for r in rows],)).fetchall()
        for index, (row, line) in enumerate(zip(rows, lines), 1):
            try:
                reviewed[row["id"]] = price_basis(db, row, line)
            except EntryChanged as exc:
                raise EntryChanged(exc.entry, f"{index}번째 품목 · {exc}") from exc
            except Invalid as exc:
                raise Invalid(f"{index}번째 품목 · {exc}") from exc
    for index, row in enumerate(rows, 1):
        try:
            apply_single(db, uid if index == 1 else child_action(db, uid),
                         dict(data, entry=str(row["id"])), reviewed=reviewed)
        except EntryChanged as exc:
            raise EntryChanged(exc.entry, f"{index}번째 품목 · {exc}") from exc
        except Invalid as exc:
            raise Invalid(f"{index}번째 품목 · {exc}") from exc
    if op == "post":
        decide_due_plan(db, uid, data, header["source"].get("duePlan"), rows)
    return {"saved": True, "count": len(rows)}


def validate_proof_selection(db, data):
    """A draft flag records the operator's choice, never a document's issuance status."""
    cash = data.get("kind") in ("income", "expense")
    if (data["op"] != "draft" or type(data.get("noProof")) is not bool
            or not cash and data.get("kind") not in ("sale", "purchase", "sale_return", "purchase_return")
            or any(k in data for k in ("movement", "baljuLine", "baljuOrder", "bankRef", "bookingBatch"))
            or cash and "proofBasis" in data):
        raise Invalid("증빙없음은 수기 전표를 입력할 때만 지정하세요.")
    if cash:
        return
    if type(data.get("proofBasis")) is not bool:
        raise Invalid("본지사간거래 설정을 확인하세요.")
    # Compare once for the whole draft, before creating its extra lines.
    db.execute("SELECT pg_advisory_xact_lock_shared(14001, 20)")
    row = db.execute("""SELECT a.operation='party_profile' AND (a.payload->>'branchTrade')::boolean AS branch
        FROM erp.party_profile p JOIN erp.action a ON a.id=p.id
        WHERE p.party_id=%s ORDER BY p.revision DESC LIMIT 1""", (ident(data, "party"),)).fetchone()
    if bool(row and row["branch"]) != data["proofBasis"]:
        raise Invalid("본지사간거래 설정이 변경되었습니다. 새로고침 후 증빙없음을 다시 확인하세요.")
    if data["kind"].endswith("_return") and db.execute("""SELECT 1 FROM erp.ledger_entry
            WHERE id=%s AND (movement_id IS NOT NULL OR balju_line IS NOT NULL OR balju_link IS NOT NULL)""",
            (ident(data, "target"),)).fetchone():
        raise Invalid("발주모아·물류 연결 반품에는 증빙없음을 지정할 수 없습니다.")


def automatic_slip_reference(db, data):
    """Number a manual draft once, after the request has passed the retry check."""
    kind = text(data, "kind")
    if (data["op"] != "draft" or data["autoReference"] is not True or data.get("reference") != ""
            or kind not in TRADES | {"income", "expense", "sale_return", "purchase_return"}
            or any(k in data for k in ("movement", "baljuLine", "baljuOrder", "baljuAmount", "baljuLink",
                                       "bookingBatch", "bankRef", "groupRequest", "manualItem", "shipped"))):
        raise Invalid("자동번호는 전표번호가 비어 있는 수기 거래에만 사용할 수 있습니다.")
    if kind.endswith("_return") and db.execute("""SELECT 1 FROM erp.ledger_entry WHERE id=%s
            AND (movement_id IS NOT NULL OR balju_line IS NOT NULL OR balju_link IS NOT NULL)""",
            (ident(data, "target"),)).fetchone():
        raise Invalid("발주모아·물류 연결 반품은 자동번호를 사용할 수 없습니다.")
    extras = data.get("extraItems", [])
    if not isinstance(extras, list) or len(extras) > 9:
        raise Invalid("자동번호를 적용할 전표의 품목 수를 확인하세요.")
    # Each ERP database has its own ledger. Take the lock before reading its
    # latest serial. Manual numbers remain protected by the unique index.
    db.execute("SELECT pg_advisory_xact_lock(14001, 12)")
    number = db.execute("SELECT coalesce(max(serial),0)+1 AS n FROM erp.ledger_entry").fetchone()["n"]
    while True:
        base = f"SB-{number:08d}"
        refs = [base] + [f"{base}-{i:02d}" for i in range(2, len(extras)+2)]
        if not db.execute("""SELECT 1 FROM erp.ledger_entry
                WHERE state<>'discarded' AND lower(reference)=ANY(%s) LIMIT 1""",
                ([r.lower() for r in refs],)).fetchone():
            return base
        number += 1


# Only standalone quick drafts can be superseded. Unknown source fields may
# represent a linked workflow. Reject those rather than dropping its metadata.
QUICK_BASE = {"op", "actor", "request", "date", "kind", "reference", "quickEntry",
              "replacesQuick", "previousQuickDate", "memo", "price", "noProof", "slipNote", "slipPriority",
              "slipCategory", "favoriteOrigin"}
QUICK_TRADE = {"party", "sku", "qty", "tax", "proofBasis", "paymentPlan", "previousQuickBook", "itemNote", "taxFreeBasis"}


def editable_quick(row, source):
    if (not source or source.get("op") != "draft" or source.get("quickEntry") is not True
            or row["state"] != "draft" or any(row[k] for k in (
                "manual_stock_id", "movement_id", "target_id", "receipt_group", "bank_ref",
                "balju_order", "balju_line", "balju_link", "cost_type"))):
        return False
    trade = row["kind"] in TRADES and row["sku_id"] is not None
    if not trade and row["kind"] not in ("income", "expense"):
        return False
    return not (source.keys() - QUICK_BASE - (QUICK_TRADE if trade else {"book"})
                - {"autoReference", "manualStock", "costType"})


def check_manual_trade_tax(db, sku, data):
    # save_item_profile locks this same SKU for updates. Read the current
    # profile after acquiring the lock, even if the total is already rounded.
    get(db, "SELECT id FROM erp.sku WHERE id=%s FOR UPDATE", (sku,))
    validate_manual_trade_tax(data, product_tax_exempt(db, sku))


def validate_manual_trade_tax(data, exempt):
    # Old clients have no profile to compare. Never treat 0/1 or a missing value as a reviewed boolean.
    if "taxFreeBasis" in data and data["taxFreeBasis"] is not exempt:
        raise Invalid("품목의 과세 구분이 변경되었습니다. 다시 조회하고 면세 여부를 확인하세요.")
    if exempt:
        if money(data, "tax"):
            raise Invalid("면세 품목입니다. 다시 조회하고 세액을 확인하세요.")
        if number(data) * money(data, "price", 1) % 10:
            raise Invalid("면세 품목의 공급가액이 10원 단위인지 확인하세요.")


def revise_quick(db, uid, data):
    # A new action ID doubles as the old draft's decision ID. Both changes
    # commit together, so concurrent posts, edits and retries cannot fork it.
    previous = ident(data, "replacesQuick")
    row = get(db, """SELECT e.*,a.actor AS author,a.payload AS source,n.actor AS editor
        FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
        JOIN erp.action n ON n.id=%s WHERE e.id=%s FOR UPDATE OF e""", (uid, previous))
    source = row["source"]
    if (row["author"] != row["editor"] or not editable_quick(row, source)
            or data.get("quickEntry") is not True or data.get("kind") != row["kind"]
            or data.get("reference") != row["reference"]):
        raise Invalid("본인이 입력한 미확정 단일 빠른전표만 수정할 수 있습니다. 다시 조회하세요.")
    # A day edit must explicitly refer to the reviewed date on the locked draft.
    original = row["trade_date"]
    revised = day(data)
    check_original = revised != original or "previousQuickDate" in data
    if (data["date"] != revised.isoformat() or revised.replace(day=1) != original.replace(day=1)
            or (check_original and data.get("previousQuickDate") != original.isoformat())):
        raise Invalid("원래 빠른전표의 거래일을 확인하고 같은 연월 안에서 일자만 변경하세요.")
    trade = row["kind"] in TRADES
    # Preserve the exact category versions, including the primary position.
    # draft() checks that every version is still current under the category lock.
    if data.get("slipCategory", "") != source.get("slipCategory", ""):
        raise Invalid("거래범주와 선택 순서는 원래 초안과 같아야 합니다.")
    # validate_payment_plan checked the proposed book at the proposed date.
    # Only an explicit comparison with this locked draft can replace its planned book.
    old_plan, plan = source.get("paymentPlan"), data.get("paymentPlan")
    book_changed = old_plan != plan
    if book_changed or "previousQuickBook" in data:
        if (not trade or not old_plan or not plan or plan["method"] != old_plan["method"]
                or data.get("previousQuickBook") != old_plan["book"]
                or ident(plan, "book") == ident(old_plan, "book")):
            raise Invalid("결제방법을 유지하고 원래 결제 예정 장부와 변경할 장부를 확인하세요.")
        check_payment_book(db, old_plan["method"], ident(old_plan, "book"), original)
    fixed = ("slipPriority", "slipNote", "noProof", "itemNote", "proofBasis", "favoriteOrigin")
    if (data.keys() - QUICK_BASE - (QUICK_TRADE if trade else {"book"})
            or any(data.get(k) != source.get(k) for k in fixed)
            or (trade and (ident(data, "party") != row["party_id"] or ident(data, "sku") != row["sku_id"]))
            or (not trade and ident(data, "book") != row["book_id"])):
        raise Invalid("거래처·품목·장부와 거래 조건은 원래 초안과 같아야 합니다.")
    check_date(db, row, row["trade_date"])
    if trade:
        check_manual_trade_tax(db, row["sku_id"], data)
    db.execute("UPDATE erp.ledger_entry SET state='discarded',decision_id=%s WHERE id=%s", (uid, previous))
    gross = draft(db, uid, data)
    if (not book_changed and revised == original and row["gross"] == gross and row["price"] == data["price"]
            and row["quantity"] == data.get("qty", 1) and row["memo"] == text(data, "memo", 160)):
        raise Invalid("변경한 내용이 없습니다.")
    return {"saved": True}


def apply(db, uid, data, *, stock_allowed=True):
    op = data["op"]
    if "quickDiscard" in data:
        # F9 is a single-row action. Never fall through to a grouped ledger decision.
        if (op != "discard" or data["quickDiscard"] is not True
                or data.keys() - {"op", "actor", "request", "entry", "quickDiscard"}):
            raise Invalid("빠른전표 초안 한 건만 선택하세요.")
        row = get(db, """SELECT e.*,a.actor AS author,a.payload AS source,n.actor AS reviewer
            FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
            JOIN erp.action n ON n.id=%s WHERE e.id=%s FOR UPDATE OF e""", (uid, ident(data, "entry")))
        if row["author"] != row["reviewer"] or not editable_quick(row, row["source"]):
            raise Invalid("본인의 미확정 단일 빠른전표만 폐기할 수 있습니다. 다시 조회하세요.")
        check_date(db, row, row["trade_date"])
        return apply_single(db, uid, data)
    if "statementSources" in data:
        check_statement_copy(db, data)
        # The action payload keeps the reviewed source IDs for idempotent retries.
        data = {k: v for k, v in data.items() if k != "statementSources"}
    if "copyOrigin" in data or "favoriteOrigin" in data:
        favorite = "favoriteOrigin" in data
        if (op != "draft" or data.get("kind") not in TRADES | {"income", "expense"}
                or (favorite and (data.get("quickEntry") is not True or "copyOrigin" in data))
                or (not favorite and ("quickEntry" in data or "replacesQuick" in data))
                or any(k in data for k in ("extraItems", "movement", "target", "baljuLine", "baljuOrder",
                                           "baljuAmount", "bookingBatch", "bankRef", "creditSource",
                                           "groupRequest", "manualItem"))):
            raise Invalid("수기 전표 한 건을 복사할 때만 원전표를 지정하세요.")
        origin = ident(data, "favoriteOrigin" if favorite else "copyOrigin")
        # Edits retain the already saved origin (checked in revise_quick).
        if "replacesQuick" not in data:
            source = locked_copy_sources(db, [origin])[origin]
            if (source["kind"] in TRADES) != (data["kind"] in TRADES):
                raise Invalid("복사할 원전표의 장부 종류를 확인하세요.")
    if "taxFreeBasis" in data or "taxFreeBases" in data:
        if (op != "draft" or data.get("kind") not in TRADES or not data.get("sku")
                or any(k in data for k in ("movement", "target", "manualItem", "groupRequest",
                                           "baljuLine", "baljuOrder", "baljuAmount", "bookingBatch", "bankRef"))):
            raise Invalid("과세 구분 확인은 수기 매입·매출 품목에만 적용합니다.")
        if ("taxFreeBases" in data) != ("extraItems" in data) or (
                "taxFreeBases" in data and ("taxFreeBasis" in data or "replacesQuick" in data)):
            raise Invalid("품목 수와 과세 구분을 다시 확인하세요.")
    # Display provenance only. Never infer quick entry from a reference or a price.
    if "quickEntry" in data and (op != "draft" or data["quickEntry"] is not True
            or data.get("kind") not in TRADES | {"income", "expense", "receipt", "payment", "sale_return", "purchase_return"}
            or any(k in data for k in ("baljuLine", "baljuOrder", "bookingBatch", "bankRef"))):
        raise Invalid("빠른전표 입력 경로를 확인하세요.")
    if "noProof" in data or "proofBasis" in data:
        validate_proof_selection(db, data)
    if "duePlan" in data and (op != "draft" or data.get("kind") not in ("sale", "purchase")
            or any(k in data for k in ("paymentPlan", "paymentMethod", "book", "target", "movement",
                                       "baljuLine", "baljuOrder", "baljuAmount", "bookingBatch", "bankRef",
                                       "groupRequest", "manualItem", "shipped", "separateReason"))
            or ("extraItems" in data and data.get("oneVoucher") is not True)):
        raise Invalid("수금·지급 예정은 수기 외상 매입·매출 한 전표에만 지정하세요.")
    if "dueDecision" in data and op != "post":
        raise Invalid("수금·지급 예정은 거래 확정 시에만 등록할 수 있습니다.")
    if "paymentPlan" in data:
        validate_payment_plan(db, data)
    if "paymentMethod" in data and op != "voucher_settlement":
        raise Invalid("실제 결제방법은 전표 전체 수금·지급에서 지정하세요.")
    if "previousQuickBook" in data and "replacesQuick" not in data:
        raise Invalid("기존 결제 예정 장부는 빠른전표 초안 수정에만 지정하세요.")
    if "previousQuickDate" in data and "replacesQuick" not in data:
        raise Invalid("기존 거래일은 빠른전표 초안 수정에만 지정하세요.")
    if "replacesQuick" in data:
        if op != "draft":
            raise Invalid("빠른전표 수정 요청을 확인하세요.")
        return revise_quick(db, uid, data)
    if "autoReference" in data:
        # Keep the original action payload intact for idempotent retries.
        data = dict(data, reference=automatic_slip_reference(db, data))
        del data["autoReference"]
    if op == "draft" and "extraItems" in data:
        return draft_items(db, uid, data, stock_allowed)
    if "oneVoucher" in data:
        raise Invalid("한 전표 입력은 여러 품목의 수기 매입·매출에서 선택하세요.")
    if not stock_allowed and op == "draft" and data.get("manualStock"):
        raise Invalid("재고 반영에는 재고 관리 권한이 필요합니다.")
    if op == "copy_slips":
        return copy_slips(db, uid, data)
    if op == "copy_party":
        return copy_party(db, uid, data)
    if op == "renew_items":
        renew_private_items(db, uid, data)
    elif op == "copy_private":
        copy_private_items(db, uid, data)
    elif op == "private_item":
        check_private_book(db, ident(data, "party"), text(data, "side"))
        save_private_item(db, uid, data)
    elif op == "private_book":
        validate_private_book(db, uid, data)
    elif op == "item_profile":
        save_item_profile(db, uid, data)
    elif op == "grade_settings":
        validate_grade_settings(db, uid, data)
    elif op == "slip_category":
        validate_slip_category(db, uid, data)
    elif op == "slip_description":
        return save_slip_description(db, uid, data)
    elif op == "slip_memo":
        return save_slip_memo(db, uid, data)
    elif op == "book_profile":
        validate_book_profile(db, uid, data)
    elif op == "collection_plan":
        save_plan(db, uid, data)
    elif op == "payment_terms":
        save_terms(db, uid, data)
    elif op == "receipt_group":
        receipt_group(db, uid, data)
    elif op == "voucher_settlement":
        return draft_settlement(db, uid, data)
    elif op in ("post", "reverse", "discard"):
        if "manualGroup" in data or "manualLines" in data or "manualTotal" in data:
            return decide_manual_items(db, uid, data, stock_allowed)
        row = get(db, """SELECT e.id,e.gross,e.receipt_group,e.manual_stock_id,
                         CASE WHEN a.operation='draft' THEN a.payload->'duePlan' END AS due_plan,
                         CASE WHEN a.operation='voucher_settlement'
                              THEN coalesce(a.payload->>'groupRequest',e.id::text) END AS settlement_group,
                         (a.operation='draft' AND a.payload->'oneVoucher'='true'::jsonb) AS single
                         FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id WHERE e.id=%s""",
                  (ident(data, "entry"),))
        if "dueDecision" in data and not row["due_plan"]:
            raise Invalid("초안에 등록할 일정이 없습니다.")
        if row["settlement_group"] or "settlementGroup" in data:
            return decide_settlement(db, uid, data, row["settlement_group"])
        if row["single"]:
            raise Invalid("한 전표로 저장한 거래입니다. 모든 품목을 함께 처리하세요.")
        if row["manual_stock_id"] and op != "discard" and not stock_allowed:
            raise Invalid("재고 반영에는 재고 관리 권한이 필요합니다.")
        group = row["receipt_group"]
        if not group:
            result = apply_single(db, uid, data)
            if op == "post" and row["due_plan"]:
                decide_due_plan(db, uid, data, row["due_plan"], [row])
            return result
        if ident(data, "group") != group:
            raise Invalid("일괄 수금 전표 전체를 확인하세요.")
        rows = db.execute("""SELECT id FROM erp.ledger_entry WHERE receipt_group=%s
                             ORDER BY target_id FOR UPDATE""", (group,)).fetchall()
        for index, row in enumerate(rows):
            apply_single(db, child_action(db, uid) if index else uid, dict(data, entry=str(row["id"])))
    else:
        return apply_single(db, uid, data)
    return {"saved": True}


def apply_single(db, uid, data, *, reviewed=None):
    op = data["op"]
    if op == "link_balju":
        link_existing(db, uid, data)
    elif op == "unlink_balju":
        link = ident(data, "link")
        text(data, "reason", 160)
        members = db.execute("SELECT id FROM erp.ledger_entry WHERE balju_link=%s ORDER BY id FOR UPDATE",
                             (link,)).fetchall()
        if members:
            check_links(db, [row["id"] for row in members])
        if not db.execute("""UPDATE erp.ledger_entry SET balju_link=NULL,balju_line=NULL,balju_order=NULL
                          WHERE balju_link=%s""", (link,)).rowcount:
            raise Invalid("이미 해제되었거나 대상이 변경되었습니다.")
    elif op == "archive_statement":
        archive_statement(db, uid, data)
    elif op == "cash_book":
        db.execute("INSERT INTO erp.cash_book(id,name,opening_date,opening) VALUES (%s,%s,%s,%s)",
                   (uid, text(data, "name", 40), day(data), money(data, "opening", -MAX_AMOUNT)))
    elif op == "draft":
        if "taxFreeBasis" in data:
            check_manual_trade_tax(db, ident(data, "sku"), data)
        draft(db, uid, data)
    else:
        entry = get(db, "SELECT * FROM erp.ledger_entry WHERE id=%s FOR UPDATE", (ident(data, "entry"),))
        priced = entry["sku_id"] and entry["kind"] in TRADES
        if priced and op in ("post", "reverse"):
            # Serialize price history changes before looking up the latest posted document.
            get(db, "SELECT id FROM erp.sku WHERE id=%s FOR UPDATE", (entry["sku_id"],))
        if op == "reverse":
            correction = day(data)
            check_date(db, entry, correction)
            check_decision_state(entry, op)
            if entry["state"] != "posted" or entry["reversal_id"] or correction < entry["trade_date"]:
                raise Invalid("취소 대상 또는 취소 일자를 확인하세요.")
            # Child operations serialize on the same parent as posting.
            if entry["credit_source_id"]:
                get(db,"SELECT id FROM erp.ledger_entry WHERE id=%s FOR UPDATE",(entry["credit_source_id"],))
            if entry["target_id"]:
                get(db, "SELECT id FROM erp.ledger_entry WHERE id=%s FOR UPDATE", (entry["target_id"],))
                if entry["gross"] > entry["credit_amount"] and db.execute("""SELECT 1 FROM erp.ledger_entry
                        WHERE target_id=%s AND id<>%s AND credit_amount>0 AND state='posted'
                        AND (reversed_on IS NULL OR reversed_on>%s)""",
                        (entry["target_id"],entry["id"],correction)).fetchone():
                    raise Invalid("이 결제에 연결된 환불·차감 반품을 먼저 정리하세요.")
            if db.execute("""SELECT 1 FROM erp.ledger_entry WHERE (target_id=%s OR credit_source_id=%s)
                    AND (state='draft' OR (state='posted' AND (reversed_on IS NULL OR reversed_on>%s)))""",
                          (entry["id"],entry["id"], correction)).fetchone():
                raise Invalid("연결된 입출금·반품 초안과 확정 건을 먼저 정리하세요. 취소 일자도 확인하세요.")
            check_reversal_archive(db, entry, data)
            manual_stock(db, entry, uid, reverse=True)
            db.execute("""UPDATE erp.ledger_entry SET reversal_id=%s,reversed_on=%s,reason=%s WHERE id=%s""",
                       (uid, correction, text(data, "reason", 160), entry["id"]))
        else:
            check_decision_state(entry, op)
            if entry["state"] != "draft" or op not in ("post", "discard"):
                raise Invalid("처리 가능한 초안이 아닙니다.")
            if op == "post":
                check_date(db, entry, entry["trade_date"])
                validate(db, entry)
            basis = None
            if priced and op == "post":
                basis = price_basis(db, entry, data) if reviewed is None else reviewed[entry["id"]]
            if op == "post":
                manual_stock(db, entry, uid)
            db.execute("UPDATE erp.ledger_entry SET state=%s,decision_id=%s,price_basis_id=%s WHERE id=%s",
                       ("posted" if op == "post" else "discarded", uid, basis, entry["id"]))
    return {"saved": True}


def statement_workbook(db, data):
    picks = data.get("rows")
    if not isinstance(picks, list) or not 1 <= len(picks) <= 100:
        raise Invalid("거래명세서 대장에서 1~100건을 선택하세요.")
    ids = []
    for row in picks:
        if not isinstance(row, list) or len(row) != 5 or any(type(v) is not int for v in row[1:]):
            raise Invalid("전표 선택을 확인하세요.")
        ids.append(ident({"id": row[0]}, "id"))
    if len(set(ids)) != len(ids):
        raise Invalid("같은 매출 전표를 두 번 선택했습니다.")
    # The receivable includes settlements. Only live returns change the statement itself.
    rows = db.execute("""SELECT e.id,e.trade_date,e.reference,e.cost_type,p.code,p.name AS party,s.name,s.unit,s.code AS sku_code,
                e.gross-t.returned AS gross,e.tax-t.return_tax AS tax,e.gross-t.paid AS remaining,
                t.returns,v.revision,v.saved_at,v.document
        FROM unnest(%s::uuid[]) WITH ORDINALITY AS pick(id,seq)
        JOIN erp.ledger_entry e ON e.id=pick.id AND e.kind='sale' AND e.state='posted' AND e.reversal_id IS NULL
        JOIN erp.party p ON p.id=e.party_id LEFT JOIN erp.sku s ON s.id=e.sku_id
        CROSS JOIN LATERAL (
            SELECT coalesce(sum(r.gross-r.credit_amount),0)::bigint AS paid,
                   coalesce(sum(r.gross) FILTER (WHERE r.kind='sale_return'),0)::bigint AS returned,
                   coalesce(sum(r.tax) FILTER (WHERE r.kind='sale_return'),0)::bigint AS return_tax,
                   array_agg(r.id::text ORDER BY r.trade_date,a.created_at,a.id)
                       FILTER (WHERE r.kind='sale_return') AS returns
            FROM erp.ledger_entry r JOIN erp.action a ON a.id=r.decision_id
            WHERE r.target_id=e.id AND r.state='posted' AND r.reversal_id IS NULL
        ) t
        LEFT JOIN LATERAL (SELECT revision,saved_at,document FROM erp.statement_revision
            WHERE sale_id=e.id ORDER BY revision DESC LIMIT 1) v ON true
        ORDER BY pick.seq""", (ids,)).fetchall()
    if len(rows) != len(ids):
        raise Invalid("취소되었거나 유효하지 않은 매출 전표입니다. 다시 조회하세요.")
    from openpyxl import Workbook
    book = Workbook()
    sheet = book.active
    sheet.title = "거래명세서 대장"
    sheet.append(["매출일", "전표번호", "매출처코드", "매출처명", "공급가액", "세액", "합계", "현재 미수",
                  "보관 상태", "최근 차수", "최근 보관 (한국)"])
    for pick, r in zip(picks, rows):
        if pick[1:] != [r["gross"], r["tax"], r["remaining"], r["revision"] or 0]:
            raise Invalid("금액·미수 또는 보관 이력이 바뀌었습니다. 다시 조회하세요.")
        saved = r["document"]
        status = "미보관"
        if saved:
            matches = (all(saved.get(k) == r[k] for k in ("party", "name", "unit")) and
                       ("code" not in saved or saved["code"] == r["sku_code"]) and
                       ("cost_type" not in saved or saved["cost_type"] == r["cost_type"]) and
                       [line["id"] for line in saved["lines"]] == [str(r["id"]), *(r["returns"] or [])])
            status = "보관 일치" if matches else "보관 후 변경"
        stamp = r["saved_at"].astimezone(KST).replace(tzinfo=None) if saved else None
        sheet.append([r["trade_date"], r["reference"], r["code"], r["party"], r["gross"]-r["tax"],
                      r["tax"], r["gross"], r["remaining"], status, r["revision"], stamp])
    return finish_ledger_sheet(book, [16, 24, 18, 26, 17, 15, 17, 17, 19, 12, 24], "거래명세서대장")


def journal_workbook(db, data):
    from openpyxl import Workbook

    picks, detail = data.get("rows"), data.get("detail")
    compact = data.get("compact", False)
    cash_book = data.get("cashBook", False)
    if type(cash_book) is not bool or (cash_book and (compact or data.get("op") != "journal_xlsx")):
        raise Invalid("입출금 장부 출력 조건을 확인하세요.")
    if type(compact) is not bool or (compact and (detail or data.get("op") != "journal_xlsx")):
        raise Invalid("간단히는 입출내역관리 거래내역서에서만 선택하세요.")
    if not isinstance(picks, list) or not 1 <= len(picks) <= 300 or type(detail) is not bool:
        raise Invalid("입출내역을 1~300건 선택하세요.")
    keys = []
    for pair in picks:
        if (not isinstance(pair, list) or len(pair) != 2 or type(pair[1]) is not int
                or pair[1] not in (-1, 1)):
            raise Invalid("선택한 전표를 다시 확인하세요.")
        keys.append((ident({"id": pair[0]}, "id"), pair[1]))
    if len(set(keys)) != len(keys):
        raise Invalid("전표가 중복 선택되었습니다.")
    rows = db.execute("""SELECT a.effective_on,a.factor,a.ar,a.ap,e.kind,e.reference,e.gross,e.memo,
              e.credit_source_id,e.book_id,e.party_id,
              e.reason,e.balju_order,e.quantity,e.price,e.tax,
              coalesce(e.cost_type,charge.cost_type) AS cost_type, basis.cost_type AS credit_cost,
              p.name AS party,p.code AS party_code,b.name AS book,s.code,s.name,s.unit
        FROM unnest(%s::uuid[],%s::int[]) WITH ORDINALITY AS picked(id,factor,seq)
        JOIN erp.ledger_activity a ON a.id=picked.id AND a.factor=picked.factor
        JOIN erp.ledger_entry e ON e.id=a.id AND e.state='posted'
        -- Credits carry no cost type themselves. Match only the exact original charge,
        -- including its canceled activity. Receipts and payments share the target id.
        LEFT JOIN erp.ledger_entry charge ON charge.id=e.target_id AND charge.state='posted'
          AND charge.cost_type IN ('shipping','fee') AND charge.party_id=e.party_id
          AND ((e.kind='sale_return' AND charge.kind='sale')
            OR (e.kind='purchase_return' AND charge.kind='purchase'))
          AND e.sku_id IS NULL AND charge.sku_id IS NULL AND e.quantity=1 AND charge.quantity=1
          AND e.price=charge.price AND e.tax=charge.tax AND e.gross=charge.gross
        -- Refunds and offsets settle a credit. Its source, not the later invoice,
        -- determines the caption. Never export the settlement as a second expense.
        LEFT JOIN erp.ledger_entry reduction ON reduction.id=e.credit_source_id
          AND reduction.state='posted' AND reduction.party_id=e.party_id
          AND reduction.credit_amount BETWEEN e.gross AND reduction.gross
          AND e.sku_id IS NULL AND e.movement_id IS NULL AND e.manual_stock_id IS NULL
          AND ((reduction.return_mode='refund' AND e.kind IN ('sale_refund','purchase_refund'))
            OR (reduction.return_mode='carry' AND e.kind IN ('sale_credit','purchase_credit')))
        LEFT JOIN erp.ledger_entry basis ON basis.id=reduction.target_id AND basis.state='posted'
          AND basis.party_id=e.party_id AND basis.cost_type IN ('fee','shipping')
          AND ((basis.kind='sale' AND reduction.kind='sale_return' AND e.kind IN ('sale_refund','sale_credit'))
            OR (basis.kind='purchase' AND reduction.kind='purchase_return' AND e.kind IN ('purchase_refund','purchase_credit')))
          AND basis.sku_id IS NULL AND basis.manual_stock_id IS NULL AND basis.movement_id IS NULL
          AND reduction.sku_id IS NULL AND reduction.manual_stock_id IS NULL AND reduction.movement_id IS NULL
          AND reduction.quantity=1 AND basis.quantity=1 AND reduction.price=basis.price
          AND reduction.tax=basis.tax AND reduction.gross=basis.gross
        LEFT JOIN erp.party p ON p.id=e.party_id
        LEFT JOIN erp.cash_book b ON b.id=e.book_id
        LEFT JOIN erp.sku s ON s.id=e.sku_id
        ORDER BY picked.seq""", ([k[0] for k in keys], [k[1] for k in keys])).fetchall()
    if len(rows) != len(keys):
        raise Invalid("확정된 전표를 다시 조회하세요.")
    kinds = {"sale": "매출", "purchase": "매입", "sale_return": "반입", "purchase_return": "반출",
             "receipt": "입금", "payment": "출금", "income": "입금", "expense": "출금",
             "sale_credit": "매출 차감", "purchase_credit": "매입 차감",
             "sale_refund": "환불 출금", "purchase_refund": "환불 입금"}
    accounts = {"sale": "매출", "purchase": "매입", "sale_return": "매출", "purchase_return": "매입",
                "receipt": "외상매출", "payment": "외상매입", "income": "기타 입금", "expense": "기타 출금",
                "sale_credit": "반품 이월", "purchase_credit": "반품 이월",
                "sale_refund": "반품 환불", "purchase_refund": "반품 환불"}
    def settlement_caption(row, label):
        name = {"shipping": "택배비", "fee": "수수료"}.get(row["credit_cost"])
        return label + " · " + name + " 감액" if name else label

    def charge_caption(row):
        name = {"shipping": "택배비", "fee": "수수료"}.get(row["cost_type"])
        if not name:
            return ""
        return kinds[row["kind"]] + " · " + name + (" 감액" if row["kind"].endswith("_return") else "")

    book = Workbook()
    sheet = book.active
    if cash_book:
        if any(not r["book_id"] for r in rows):
            raise Invalid("입출금 장부 전표만 선택하세요.")
        expected = data.get("expectedBalances")
        if not isinstance(expected, list) or len(expected) != len(keys):
            raise Invalid("장부를 새로고침하고 미리보기를 다시 열어 주세요.")
        # Calculate before filtering by selection, using the same tie order as read().
        history = db.execute("""
            SELECT id, factor, cash, balance FROM (
                SELECT a.id, a.factor, a.cash, b.opening + sum(a.cash) OVER (
                    PARTITION BY a.book_id ORDER BY a.effective_on, act.created_at, act.id
                ) AS balance
                FROM erp.ledger_activity a JOIN erp.cash_book b ON b.id=a.book_id
                JOIN erp.action act ON act.id=a.action_id
                WHERE a.book_id=ANY(%s::uuid[])
            ) AS history WHERE id=ANY(%s::uuid[])""",
            (list({r["book_id"] for r in rows}), [key[0] for key in keys])).fetchall()
        balances = {(str(r["id"]), r["factor"]): r for r in history}
        sheet.title = "입출금 장부"
        sheet.append(["날짜", "장부명", "구분", "전표번호"] +
                     (["계정과목", "적요", "거래처"] if detail else []) + ["입금액", "출금액", "거래 직후 잔액"])
        for (entry, factor), row, preview_balance in zip(keys, rows, expected):
            activity = balances.get((str(entry), factor))
            if not activity:
                raise Invalid("입출금 장부를 다시 조회하세요.")
            if preview_balance != str(activity["balance"]):
                raise Invalid("미리보기 이후 장부 잔액이 변경되었습니다. 새로고침 후 다시 출력하세요.")
            cash = activity["cash"]
            label = ("취소 " if factor == -1 else "") + settlement_caption(row, kinds[row["kind"]])
            values = [row["effective_on"], row["book"], label, row["reference"]]
            if detail:
                values += [accounts[row["kind"]], row["memo"],
                           " · ".join(filter(None, (row["party"], row["party_code"])))]
            balance = int(activity["balance"])
            values += [cash if cash > 0 else None, -cash if cash < 0 else None,
                       str(balance) if abs(balance) >= 10**15 else balance]
            sheet.append(values)
        widths = [16, 22, 18, 28] + ([17, 36, 28] if detail else []) + [18, 18, 23]
        return finish_ledger_sheet(book, widths, "입출금 장부")
    if data.get("op") == "ledger_xlsx":
        mode = data.get("memoMode")
        if mode not in ("fallback","both","hide") or any(not r["party_id"] for r in rows):
            raise Invalid("거래처원장 선택과 적요 표시를 확인하세요.")
        report = data.get("itemReport")
        if report not in (None, "lines", "summary") or (report and (not detail or any(
                r["kind"] not in ("sale", "purchase", "sale_return", "purchase_return") for r in rows))):
            raise Invalid("기간별 거래품목에는 매입·매출·반입·반출 전표만 선택하세요.")
        if report:
            append_item_amounts(book, rows)
        if report == "summary":
            append_party_item_amounts(book, rows)
            sheet.title = "품목별 거래집계"
            sheet.append(["품목코드","품목명","단위","순매입 수량","순매출 수량","미수 증감","미지급 증감"])
            groups = {}
            for r in rows:
                if not r["code"]:
                    raise Invalid("품목코드가 있는 전표만 집계할 수 있습니다.")
                values = groups.setdefault((r["code"],r["name"],r["unit"]), [0,0,0,0])
                direction = -r["factor"] if r["kind"].endswith("_return") else r["factor"]
                values[1 if r["kind"].startswith("sale") else 0] += r["quantity"]*direction
                values[2] += r["ar"]
                values[3] += r["ap"]
            for key, values in groups.items():
                sheet.append([*key, *values])
            return finish_ledger_sheet(book, [20,32,12,16,16,18,18], sheet.title)
        items = report == "lines"
        sheet.title = "기간별 거래품목" if items else "거래처원장"
        columns = ["일자","거래처코드","거래처","전표번호","구분"]
        widths = [16,18,26,24,20]
        if detail:
            columns += ["품목코드","품목명","순수량" if items else "수량","단위","단가"]
            widths += [18,28,12,10,16]
            if items:
                columns.append("공급가액")
                widths.append(17)
            columns.append("세액")
            widths.append(16)
            if mode != "hide":
                columns.append("적요")
                widths.append(36)
        sheet.append(columns + (["합계"] if items else ["전표액","미수 증감","미지급 증감"]))
        for r in rows:
            factor = r["factor"]
            label = {"receipt":"수금","payment":"지급","sale_return":"반입 (매출 반품)",
                     "purchase_return":"반출 (매입 반품)"}.get(r["kind"],kinds[r["kind"]])
            charge = charge_caption(r)
            label = charge or settlement_caption(r, label)
            values = [r["effective_on"],r["party_code"],r["party"],r["reference"],
                      ("취소 · " if factor == -1 else "")+label]
            if items:
                direction = -factor if r["kind"].endswith("_return") else factor
                tax = r["tax"] or 0
                values += [r["code"], r["name"], None if charge else r["quantity"]*direction, r["unit"],
                           None if charge else r["price"], (r["gross"]-tax)*direction, tax*direction]
                if mode != "hide":
                    values.append(r["memo"] if mode == "both" or not r["code"] else None)
                sheet.append(values + [r["gross"]*direction])
                continue
            if detail:
                trade = not r["book_id"] and not r["credit_source_id"]
                item = trade and not charge
                values += [r["code"],r["name"],r["quantity"]*factor if item else None,r["unit"],
                           r["price"] if item else None, (r["tax"] or 0)*factor if trade else None]
                if mode != "hide":
                    values.append(r["memo"] if mode == "both" or not r["code"] else None)
            sheet.append(values + [r["gross"]*factor,r["ar"],r["ap"]])
        return finish_ledger_sheet(book, widths+([17] if items else [17,17,17]), sheet.title)
    sheet.title = "입출내역관리"
    columns = ["날짜", "장부명", "거래처코드", "구분", "전표번호", "입고입금액", "출고출금액", "장부 차감액"]
    widths = [16, 24, 18, 18, 22, 16, 16, 16]
    if compact:
        sheet.title = "거래내역서"
        columns = ["거래일자", "장부명", "구분", "전표번호", "적요/품목명", "입금·매입액", "출금·매출액", "장부 차감액"]
        widths = [16, 32, 18, 24, 42, 17, 17, 17]
    if detail:
        columns += ["계정과목", "적요", "비고", "품목코드", "품목명", "수량", "단위", "단가", "공급가액", "세액"]
        widths += [16, 32, 22, 18, 30, 12, 9, 16, 16, 14]
    sheet.append(columns)
    for r in rows:
        kind = r["kind"]
        factor = r["factor"] * (-1 if kind.endswith("_return") else 1)
        amount = factor * r["gross"]
        incoming = kind in ("purchase", "sale_return", "receipt", "income", "purchase_refund")
        credit = kind.endswith("_credit")
        charge = charge_caption(r)
        caption = ("취소 " if r["factor"] == -1 else "") + (charge or settlement_caption(r, kinds[kind]))
        if compact:
            label = " · ".join(filter(None, (r["party"] or r["book"], r["party_code"])))
            memo = " · ".join(dict.fromkeys(filter(None, (r["memo"], r["name"]))))
            values = [r["effective_on"], label, caption, r["reference"], memo]
        else:
            values = [r["effective_on"], r["party"] or r["book"], r["party_code"], caption, r["reference"]]
        values += [amount if incoming else None, amount if not incoming and not credit else None,
                   amount if credit else None]
        if detail:
            values += [accounts[kind], r["memo"], r["book"] if r["party"] and r["book"] else
                       r["reason"] or r["balju_order"]]
            if charge:
                tax = (r["tax"] or 0) * factor
                values += [None] * 5 + [amount-tax, tax]
            elif r["code"] and kind in TRADES | {"sale_return", "purchase_return"}:
                tax = (r["tax"] or 0) * factor
                values += [r["code"], r["name"], r["quantity"] * factor, r["unit"], r["price"], amount-tax, tax]
        sheet.append(values)
    return finish_ledger_sheet(book, widths, "거래내역서" if compact else "입출내역")


def item_amount_rows(rows):
    for side, label in (("purchase", "순매입"), ("sale", "순매출")):
        count = gross = tax = uncoded = 0
        for row in rows:
            if not row["kind"].startswith(side):
                continue
            sign = -row["factor"] if row["kind"].endswith("_return") else row["factor"]
            count += 1
            gross += sign * row["gross"]
            tax += sign * (row["tax"] or 0)
            uncoded += int(not row["code"] and not row["cost_type"])
        if count:
            yield [label, count, gross - tax, tax, gross, uncoded]


def append_party_item_amounts(book, rows):
    sheet = book.create_sheet("거래처별 검산")
    sheet.append(["거래처코드", "거래처", "구분", "전표 행 수", "공급가액", "세액", "합계"])
    groups = {}
    for row in rows:
        groups.setdefault(row["party_id"], []).append(row)
    for group in groups.values():
        for amounts in item_amount_rows(group):
            sheet.append([group[0]["party_code"], group[0]["party"], *amounts[:5]])
    format_ledger_sheet(sheet, [20, 32, 16, 16, 24, 22, 24])


def append_item_amounts(book, rows):
    sheet = book.create_sheet("순매입·순매출")
    sheet.append(["구분", "전표 행 수", "공급가액", "세액", "합계", "품목코드 미지정 행 수"])
    for amounts in item_amount_rows(rows):
        sheet.append(amounts)
    format_ledger_sheet(sheet, [16, 16, 24, 22, 24, 28])
    sheet.freeze_panes = "B2"


def format_ledger_sheet(sheet, widths):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    sheet.freeze_panes = "D2"
    sheet.sheet_view.showGridLines = False
    sheet.print_title_rows = "1:1"
    sheet.page_setup.orientation = "landscape"
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.fitToWidth, sheet.page_setup.fitToHeight = 1, 0
    sheet.auto_filter.ref = sheet.dimensions
    for i, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(i)].width = width
    for i, cells in enumerate(sheet, 1):
        sheet.row_dimensions[i].height = 25 if i == 1 else 35
        for cell in cells:
            if isinstance(cell.value, str):
                cell.data_type = "s"
            elif isinstance(cell.value, int):
                cell.number_format = '#,##0;[Red](#,##0);0'
            cell.font = Font(name="맑은 고딕", size=10, bold=i == 1, color="FFFFFF" if i == 1 else "292D33")
            cell.fill = PatternFill("solid", fgColor="414D39" if i == 1 else ("F4F3EE" if i % 2 else "FFFFFF"))
            cell.alignment = Alignment(vertical="center", wrap_text=True)


def finish_ledger_sheet(book, widths, title):
    from io import BytesIO
    format_ledger_sheet(book.active, widths)
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue(), f"소일브릿지_{title}_{datetime.now(KST):%Y%m%d_%H%M}.xlsx"


def read(db):
    books = db.execute("""
        SELECT b.*, (b.opening + coalesce(sum(a.cash),0))::text AS balance
        FROM erp.cash_book b LEFT JOIN erp.ledger_activity a ON b.id=a.book_id
        GROUP BY b.id ORDER BY b.name""").fetchall()
    profiles = book_profiles(db)
    for book in books:
        book["profile"] = profiles.get(book["id"])
    from workhub_bank import attach
    attach(db, books)
    entries = db.execute(f"""
        WITH paid AS (
          SELECT target_id, sum(gross-credit_amount) AS amount FROM erp.ledger_entry
          WHERE state='posted' AND reversal_id IS NULL AND target_id IS NOT NULL GROUP BY target_id
        )
        SELECT e.*, p.name AS party,p.code AS party_code,b.name AS book,t.reference AS target,
               CASE WHEN e.kind IN ('sale','purchase') AND e.state='posted' AND e.reversal_id IS NULL
                    THEN (e.gross-coalesce(paid.amount,0))::bigint END AS remaining,
               a.actor AS author, d.actor AS reviewer, r.actor AS reversed_by,
               CASE WHEN e.kind='sale_return' AND e.manual_stock_id IS NOT NULL
                         AND e.state='posted' AND e.reversal_id IS NULL
                    THEN {RETURN_QUARANTINE_USED} END AS quarantine_used,
               {PRIVATE_ITEM_SOURCE} AS private_item_source,
               a.operation='draft' AND coalesce(a.payload->'quickEntry'='true'::jsonb,false) AS quick_entry,
               CASE WHEN a.operation='draft' AND e.state='draft' AND a.payload->'quickEntry'='true'::jsonb
                    THEN a.payload END AS edit_source,
               CASE WHEN a.operation IN ('draft','copy_slips') THEN
                    coalesce(a.payload->>'copyOrigin',a.payload->>'favoriteOrigin') END AS copy_origin_id,
               a.operation='draft' AND a.payload ? 'favoriteOrigin' AS quick_favorite,
               a.payload->>'separateReason' AS separate_reason,
               CASE WHEN a.operation='draft' THEN a.payload->>'itemNote' END AS item_note,
               CASE WHEN a.operation='draft' THEN a.payload->'itemMemos' END AS item_memos,
               CASE WHEN a.operation IN ('draft','voucher_settlement') THEN a.payload->>'slipNote' END AS slip_note,
               CASE WHEN a.operation='draft' THEN a.payload->>'slipPriority' END AS slip_priority,
               CASE WHEN a.operation='draft' THEN (a.payload->>'noProof')::boolean END AS no_proof,
               CASE WHEN a.operation='draft' THEN a.payload->>'privateBasis' END AS private_basis,
               applied.alias AS private_alias, applied.revision AS private_revision,
               CASE WHEN a.operation='draft' THEN a.payload->'slipCategory' END AS category_version,
               CASE WHEN a.operation='draft' AND e.kind IN ('sale','purchase')
                    THEN a.payload->'paymentPlan' END AS payment_plan,
               CASE WHEN a.operation='draft' AND e.state='draft' AND e.kind IN ('sale','purchase')
                    THEN a.payload->'duePlan' END AS due_plan,
               CASE WHEN a.operation='voucher_settlement' THEN a.payload->>'paymentMethod' END AS payment_method,
               CASE WHEN a.operation='voucher_settlement'
                    THEN coalesce(a.payload->>'groupRequest',e.id::text) END AS settlement_group,
               CASE WHEN a.operation='voucher_settlement' AND a.payload ? 'parts'
                    THEN jsonb_array_length(a.payload->'parts') END AS settlement_count,
               CASE WHEN a.operation='draft' AND a.payload ? 'extraItems' THEN a.id::text
                    WHEN a.operation='draft' AND NOT (a.payload ? 'op') AND a.payload ? 'manualItem'
                    THEN a.payload->>'groupRequest' END AS manual_group,
               CASE WHEN a.operation='draft' AND jsonb_typeof(a.payload->'extraItems')='array'
                    THEN 1+jsonb_array_length(a.payload->'extraItems') END AS manual_count,
               CASE WHEN a.operation='draft' AND a.payload->'oneVoucher'='true'::jsonb
                    THEN coalesce(a.payload->>'manualItem','1') END AS voucher_line,
               a.payload->>'bookingBatch' AS booking_batch, a.payload->>'shipped' AS source_shipped,
               CASE WHEN e.balju_line IS NOT NULL AND a.payload ? 'baljuLine'
                    THEN a.payload->'baljuAmount' END AS reviewed_amount,
               CASE WHEN a.payload ? 'bookingBatch' AND a.payload ? 'originalBooking' THEN
                   jsonb_build_object('qty',a.payload#>'{{originalBooking,qty}}',
                       'unit',a.payload#>'{{originalBooking,unit}}','amount',a.payload#>'{{originalBooking,amount}}',
                       'fee',a.payload#>'{{originalBooking,fee}}') END AS original_booking,
               CASE WHEN a.payload ? 'bookingBatch' THEN a.payload->'reviewedFreight' END AS reviewed_freight,
               CASE WHEN a.payload ? 'bookingBatch' THEN a.payload->'combinedApproved' END AS combined_approved,
               CASE WHEN a.payload ? 'bookingBatch' THEN a.payload->'exclusiveDelivery' END AS exclusive_delivery,
               CASE WHEN a.payload ? 'bookingBatch' AND a.payload ? 'reviewedFreight'
                    THEN coalesce(a.payload->>'freightKey',e.reference) END AS freight_key,
               -- Drafts have no decision timestamp or ID. Break ties without changing posted price precedence.
               row_number() OVER (ORDER BY e.trade_date,d.created_at,d.id,e.serial) AS price_order
        FROM erp.ledger_entry e LEFT JOIN erp.party p ON p.id=e.party_id
        LEFT JOIN erp.cash_book b ON b.id=e.book_id
        LEFT JOIN erp.ledger_entry t ON t.id=e.target_id
        LEFT JOIN paid ON paid.target_id=e.id
        JOIN erp.action a ON a.id=e.id
        LEFT JOIN erp.private_item applied ON a.operation='draft'
            AND applied.id::text=a.payload->>'privateBasis'
            AND applied.party_id=e.party_id AND applied.side=e.kind AND applied.sku_id=e.sku_id
        LEFT JOIN erp.action d ON d.id=e.decision_id
        LEFT JOIN erp.action r ON r.id=e.reversal_id
        WHERE e.state<>'discarded' ORDER BY e.serial DESC""").fetchall()
    # Keep immutable accounting keys for individual returns and price history. The first
    # action owns the displayed voucher reference, independently of any reference suffix.
    vouchers = {str(e["id"]): e for e in entries if e["manual_count"] and e["voucher_line"]}
    # Keep a single internal note on the settlement action, never on the original sale or purchase.
    settlements = {str(e["id"]): e for e in entries if e["settlement_group"] == str(e["id"])}
    anchors = {e["balju_link"]: e for e in entries if e["balju_link"] and e["balju_line"]}
    groups = {e["receipt_group"]: e["bank_ref"] for e in entries if e["receipt_group"] and e["bank_ref"]}
    categories, versions = slip_categories(db)
    active_versions = {c["id"] for c in categories.values() if not c["retired"]}
    for entry in entries:
        source = entry.pop("edit_source")
        entry["quick_editable"] = editable_quick(entry, source)
        if entry["quick_editable"] and "proofBasis" in source:
            entry["proof_basis"] = source["proofBasis"]
        voucher = vouchers.get(entry["manual_group"])
        if entry["settlement_group"]:
            head = settlements.get(entry["settlement_group"])
            entry["payment_method"] = head["payment_method"] if head else None
            entry["slip_note"] = head["slip_note"] if head else None
        if voucher and entry["voucher_line"]:
            entry["voucher_ref"] = voucher["reference"]
            entry["voucher_count"] = voucher["manual_count"]
        raw = entry.pop("category_version")
        if raw:
            ids = raw if isinstance(raw, list) else [raw]
            if entry["quick_editable"]:
                if all(isinstance(v, str) and v in active_versions for v in ids) and len(set(ids)) == len(ids):
                    entry["quick_category_version"] = raw
                else:
                    entry["quick_editable"] = False
                    entry["quick_category_stale"] = True
            labels = [{k:versions[v][k] for k in ("category","name","kind")}
                      for v in ids if isinstance(v,str) and v in versions]
            if labels:
                entry["slip_category"] = labels[0]
                if len(labels) > 1:
                    entry["slip_categories"] = labels
        if entry["receipt_group"]:
            entry["bank_ref"] = groups[entry["receipt_group"]]
        if entry["balju_link"]:
            anchor = anchors[entry["balju_link"]]
            entry.update(balju_line=anchor["balju_line"], balju_order=anchor["balju_order"])
    activity = db.execute("""
        SELECT a.id, a.factor, a.effective_on, a.ar, a.ap, a.cash,
               (sum(ar) OVER party_window)::text AS ar_balance,
               (sum(ap) OVER party_window)::text AS ap_balance,
               (b.opening+sum(cash) OVER book_window)::text AS book_balance
        FROM erp.ledger_activity a LEFT JOIN erp.cash_book b ON b.id=a.book_id
        JOIN erp.action act ON act.id=a.action_id
        WINDOW party_window AS (PARTITION BY party_id ORDER BY effective_on, act.created_at, act.id),
               book_window AS (PARTITION BY book_id ORDER BY effective_on, act.created_at, act.id)
        ORDER BY effective_on DESC, act.created_at DESC, act.id DESC""").fetchall()
    products = db.execute("SELECT id,code,name,unit FROM erp.sku ORDER BY code").fetchall()
    profiles = db.execute("""SELECT DISTINCT ON (i.party_id) i.party_id,
        CASE WHEN a.operation='party_profile' AND p.trade_side='sale' THEN (a.payload->>'grade')::int END AS grade,
        CASE WHEN a.operation='party_profile' THEN (a.payload->>'branchTrade')::boolean END AS branch,
        CASE WHEN a.operation='party_profile' THEN a.payload->>'autoCategory' END AS auto_category,
        CASE WHEN a.operation='party_profile' THEN a.payload->>'primaryBook' END AS primary_book
        FROM erp.party_profile i JOIN erp.action a ON a.id=i.id
        JOIN erp.party p ON p.id=i.party_id
        ORDER BY i.party_id,i.revision DESC""").fetchall()
    revisions = db.execute("""SELECT s.*,a.actor FROM erp.statement_revision s
        JOIN erp.action a ON a.id=s.id ORDER BY s.sale_id,s.revision DESC""").fetchall()
    private_items = db.execute("""SELECT DISTINCT ON (i.party_id,i.side,i.sku_id)
        i.*,a.actor,a.created_at FROM erp.private_item i JOIN erp.action a ON a.id=i.id
        ORDER BY i.party_id,i.side,i.sku_id,i.revision DESC""").fetchall()
    private_settings = private_books(db)
    stopped = {(p["party_id"],p["side"]) for p in private_settings if not p["enabled"]}
    for item in private_items:
        item["suspended"] = (item["party_id"], item["side"]) in stopped
    terms = db.execute("""SELECT DISTINCT ON (party_id,side) * FROM erp.payment_terms
                          ORDER BY party_id,side,revision DESC""").fetchall()
    plans = db.execute("""SELECT DISTINCT ON (entry_id) entry_id,revision,planned_on,amount,remaining,pending
                          ,CASE WHEN amount>0 THEN note END AS note
                          FROM erp.collection_plan ORDER BY entry_id,revision DESC""").fetchall()
    closed = db.execute('''SELECT party, side, first_day AS "start", last_day AS "end" FROM ('''
                        + ACTIVE_CLOSINGS + ") AS periods ORDER BY party,side,first_day,last_day").fetchall()
    return {"books": books, "entries": entries, "activity": activity, "products": products, "terms": terms, "plans": plans,
            "closedPeriods": closed,
            "revisions": revisions, "privateItems": private_items, "privateBooks": private_settings,
            "partyGrades": {str(r["party_id"]): r["grade"] for r in profiles if r["grade"]},
            "partyBranches": [str(r["party_id"]) for r in profiles if r["branch"]],
            "partyPrimaryBooks": {str(r["party_id"]): r["primary_book"] for r in profiles if r["primary_book"]},
            "partyInactiveCategories": [str(r["party_id"]) for r in profiles if r["auto_category"]
                                        and (not (c := categories.get(r["auto_category"])) or c["retired"] or c["kind"] != "memo")],
            "partyAutoCategories": {str(r["party_id"]): r["auto_category"] for r in profiles
                                    if (c := categories.get(r["auto_category"])) and not c["retired"] and c["kind"] == "memo"},
            "slipCategories": sorted(categories.values(),key=lambda r:(r["kind"],r["name"])),
            "slipDescriptions": slip_descriptions(db),
            "gradeSettings": grade_settings(db)}
