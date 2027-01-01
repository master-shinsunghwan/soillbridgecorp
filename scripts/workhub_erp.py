"""Workhub ERP: explicit DSN only. No fallback to the Workhub database."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent
DOCUMENT_READ = {"document_list", "document_pdf", "document_zip", "journal_xlsx", "statement_xlsx", "ledger_xlsx"}
STOCK_READ = {"stock_live", "stock_reports", "stock_xlsx", "transfer_xlsx", "movement_report", "movement_xlsx",
              "order_report", "order_xlsx", "order_slip_report", "order_slip_xlsx", "order_history",
              "opening_history", "opening_list", "stock_recalculate", "warehouse_list", "warehouse_contacts",
              "warehouse_report", "warehouse_xlsx"}
LEDGER_READ = {"plan_history", "entry_history", "discarded_list", "party_info", "ledger_phones", "ledger_addresses",
               "slip_memos"}
FINANCE = {"save_document", "save_preview", "cash_book", "draft", "post", "discard", "reverse", "archive_statement", "copy_private","renew_items",
           "link_balju", "unlink_balju", "receipt_group", "voucher_settlement", "payment_terms", "collection_plan", "copy_slips",
           "private_item", "private_book", "item_profile", "party_profile", "copy_party", "book_profile", "grade_settings",
           "slip_category", "slip_description", "slip_memo"}
OPERATIONS = {
    **dict.fromkeys(LEDGER_READ, "erp_finance_view"),
    "bank_feed": "erp_finance_view", "bank_batch": "erp_finance_write",
    "closing_history": "erp_finance_view", "reopen_period": "erp_finance_write",
    **dict.fromkeys(STOCK_READ, "erp_view"),
    "warehouse_profile": "erp_manage", "warehouse_contacts": "erp_manage",
    "item_category": "erp_manage",
    "order_category": "erp_manage",
    "stock_policy": "erp_manage", "stock_recipients": "erp_manage",
    **dict.fromkeys(DOCUMENT_READ, "erp_finance_view"),
    **dict.fromkeys(FINANCE, "erp_finance_write"),
    "party": "erp_manage", "sku": "erp_manage", "receive": "erp_manage",
    "approve": "erp_manage", "release": "erp_manage", "reserve": "erp_manage",
    "component_recipe": "erp_manage", "reserve_components": "erp_manage",
    "fulfil_components": "erp_manage",
    "order_due": "erp_manage",
    "order_memo": "erp_manage",
    "assign_order_category": "erp_manage",
    "cancel": "erp_manage", "ship": "erp_manage", "return": "erp_manage",
    "inspect": "erp_manage", "hold": "erp_hold", "transfer": "erp_manage",
    "loss": "erp_manage", "dispose": "erp_manage",
    "opening_adjust": "erp_manage", "opening_batch": "erp_manage",
}


class Invalid(ValueError):
    pass


class EntryChanged(Invalid):
    """An open decision must be reviewed again against the current ledger."""
    def __init__(self, entry, message):
        super().__init__(message)
        self.entry = str(entry)


class DuplicateBusiness(Invalid):
    def __init__(self, parties):
        super().__init__("동일한 사업자번호가 다른 거래처에 있습니다. 별도 코드 등록 여부를 확인하세요.")
        self.parties = parties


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
                     "005_statements.sql", "006_balju.sql", "007_matching.sql", "008_bank.sql",
                     "009_collections.sql", "010_documents.sql", "011_stock_reports.sql", "012_order_import.sql",
                     "013_closing.sql", "014_bank_feed.sql", "015_collection_plan.sql", "016_trade_stock.sql",
                     "017_return_credit.sql", "018_private_item.sql", "019_item_profile.sql", "020_party_profile.sql"):
            db.execute((ROOT / "erp" / name).read_text(encoding="utf8"))


def preflight():
    """Check runtime dependencies, schema and grants without touching business rows."""
    if not enabled():
        raise Invalid("ERP 전용 DB 설정이 없습니다.")
    import workhub_balju
    import workhub_ledger
    import workhub_documents
    import workhub_stock
    import pymupdf
    import workhub_order_import
    import workhub_booking
    import workhub_closing
    import workhub_bank
    assets = [ROOT / "erp" / "index.html"] + [ROOT.parent / "static" / "erp" / name for name in
              ("main.js", "main.css", "ledger.js", "reports.js", "reconcile.js", "closing.js", "balju.js", "booking.js", "bank.js",
               "collections.js", "receivables.js", "profit.js", "profit.css", "documents.js", "documents.css",
               "stock.js", "stock.css", "order-import.js")]
    if any(not f.is_file() or not f.stat().st_size for f in assets):
        raise Invalid("ERP 화면 파일이 누락되었습니다.")
    with connect() as db:
        db.execute("SET TRANSACTION READ ONLY")
        flags = db.execute("""SELECT rolsuper OR rolcreatedb OR rolcreaterole OR
            has_schema_privilege('erp','CREATE') AS elevated FROM pg_roles WHERE rolname=current_user""").fetchone()
        if flags["elevated"]:
            raise Invalid("운영 앱용 제한 계정으로 점검하세요.")
        db.execute("""SELECT e.balju_line,e.balju_order,e.balju_link,e.cost_type,e.bank_ref,e.movement_id,e.price_basis_id,e.sku_id,
            e.receipt_group,v.available,f.moved_on,a.cash,r.document FROM erp.ledger_entry e,erp.stock v,
            erp.fulfilment f,erp.ledger_activity a,erp.statement_revision r LIMIT 0""")
        db.execute("SELECT s.reorder_target,r.slot,r.observed_at,r.summary,r.workbook FROM erp.sku s,erp.stock_report r LIMIT 0")
        db.execute("SELECT trade_side,manual_stock_id,credit_source_id,credit_amount,return_mode FROM erp.party,erp.ledger_entry LIMIT 0")
        db.execute("SELECT balju_order FROM erp.reservation LIMIT 0")
        db.execute("SELECT b.observed_at,l.descriptor,s.suffix FROM erp.bank_snapshot b,erp.bank_line l,erp.bank_source s LIMIT 0")
        db.execute("SELECT party_id,side,sku_id,revision,alias,quantity,price,active FROM erp.private_item LIMIT 0")
        db.execute("SELECT sku_id,revision,alias,brand,quantity,purchase_price FROM erp.item_profile LIMIT 0")
        db.execute("SELECT party_id,revision,contact FROM erp.party_profile LIMIT 0")
        for name in ("action","party","sku","stock_key","stock_hold","reservation","stock_move","stock_report","private_item","item_profile","party_profile",
                     "cash_book","ledger_entry","statement_revision","payment_terms","collection_plan","party_document","message_preview"):
            perms = db.execute("""SELECT has_table_privilege(%s,'SELECT') AS read,
                has_table_privilege(%s,'INSERT') AS write,has_table_privilege(%s,'UPDATE') AS modify,
                has_table_privilege(%s,'DELETE') AS remove""", ("erp."+name,)*4).fetchone()
            if not perms["read"] or not perms["write"] or perms["remove"] or (name in ("private_item","item_profile","party_profile") and perms["modify"]) or (
                    name in ("sku","stock_hold","reservation","ledger_entry") and not perms["modify"]):
                raise Invalid("ERP 테이블 권한을 확인하세요. " + name)
        valid = db.execute("""SELECT
            has_column_privilege('erp.stock_key','id','UPDATE') AND
            has_column_privilege('erp.stock_move','action_id','UPDATE') AND
            has_sequence_privilege(pg_get_serial_sequence('erp.ledger_entry','serial'),'USAGE') AND
            EXISTS (SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('erp.ledger_bank_once')
                    AND indisunique AND indisvalid) AND
            EXISTS (SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('erp.ledger_balju_once')
                    AND indisunique AND indisvalid) AS ok""").fetchone()
        if not valid["ok"]:
            raise Invalid("ERP 시퀀스·잠금 권한과 통장·발주모아 중복 방지 인덱스를 확인하세요.")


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


def snapshot(db, permissions=("erp_view",), *, viewer=None):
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
    import workhub_stock
    from workhub_ledger import item_categories
    return {
        **result,
        **workhub_stock.live(db),
        "componentRecipes": workhub_stock.component_recipes(db),
        "itemCategories": item_categories(db, manager="erp_manage" in permissions),
        "orderCategories": item_categories(db, manager="erp_manage" in permissions, orders=True),
        "itemProfiles": db.execute("""SELECT DISTINCT ON (i.sku_id)
            s.code,i.revision,i.alias,i.brand,i.quantity,
            a.payload->>'itemType' AS item_type,
            coalesce(a.payload->>'specification','') AS specification,
            a.payload->'category' AS category,
            CASE WHEN %s THEN a.payload->'grades' END AS grades,
            CASE WHEN %s THEN a.payload->'openingPrice' END AS opening_price,
            coalesce(a.payload->'excludeReport'='true'::jsonb,false) AS exclude_report,
            coalesce(a.payload->'taxFree'='true'::jsonb,false) AS tax_free,
            CASE WHEN %s THEN i.purchase_price END AS purchase_price
            FROM erp.item_profile i JOIN erp.sku s ON s.id=i.sku_id JOIN erp.action a ON a.id=i.id
            ORDER BY i.sku_id,i.revision DESC""", ("erp_finance_view" in permissions,)*3).fetchall(),
        "orders": workhub_stock.order_rows(db, viewer=viewer),
        "moves": db.execute(f"""
            SELECT m.*,a.actor,a.operation,a.created_at,p.name AS party,p.code AS party_code,
                   {workhub_stock.UNLINKED_TRANSFER_IN} AS unlinked_transfer_in,
                   CASE WHEN a.operation='transfer' THEN (a.payload->>'targetStock')::uuid::text END AS transfer_target,
                   coalesce(r.line_ref,CASE WHEN %s THEN e.reference END) AS line_ref,
                   CASE WHEN %s THEN e.id END AS entry_id
            FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id
            LEFT JOIN erp.ledger_entry e ON e.decision_id=m.action_id OR e.reversal_id=m.action_id
            LEFT JOIN erp.party p ON p.id=m.party_id
            LEFT JOIN erp.reservation r ON r.id=m.reservation_id
            ORDER BY a.created_at DESC,a.operation,m.action_id LIMIT 500""", ("erp_finance_view" in permissions,)*2).fetchall(),
    }


def mutate(db, actor, data, staff=None, *, source_order=None, stock_allowed=True, component_holds=None,
           component_parent=None):
    from psycopg.types.json import Jsonb
    op = data["op"]
    if "slipPriority" in data and (op != "draft"
            or data.get("kind") not in ("sale", "purchase", "sale_return", "purchase_return", "income", "expense")
            or data["slipPriority"] not in ("normal", "important", "very_important")
            or any(k in data for k in ("movement", "baljuLine", "bankRef", "bookingBatch"))):
        raise Invalid("자료중요도는 수기 거래 입력 시 보통·중요·매우중요 중에서 선택하세요.")
    items = data.get("extraItems")
    lines = [data]
    if isinstance(items, list):
        lines.extend(item for item in items if isinstance(item, dict))
    for line in lines:
        if "itemMemos" not in line:
            continue
        slots = line["itemMemos"]
        # Per-line internal fields, never shared by a group or copied from an order.
        if (op != "draft" or data.get("kind") not in ("sale", "purchase") or not line.get("sku")
                or ("extraItems" in data and not items)
                or data.get("costType") or any(k in data for k in (
                    "movement", "baljuLine", "baljuOrder", "baljuAmount", "bookingBatch", "bankRef",
                    "quickEntry", "replacesQuick", "manualItem", "groupRequest", "target"))
                or not isinstance(slots, list) or len(slots) != 5 or not any(slots)):
            raise Invalid("품목 메모는 수기 매입·매출 품목별로 입력하세요.")
        for index, (value, limit) in enumerate(zip(slots, (20, 20, 160, 160, 20)), 1):
            if (not isinstance(value, str) or value != value.strip() or len(value) > limit
                    or any(ord(c) < 32 or c in "\x7f\x85\u2028\u2029" for c in value)):
                raise Invalid(f"품목 메모 {index}은 한 줄 {limit}자 이내로 입력하세요.")
    if "slipNote" in data:
        note = data["slipNote"]
        if (op not in ("draft", "voucher_settlement") or not isinstance(note, str) or len(note) > 1000
                or any(ord(c) < 32 and c != "\n" for c in note)):
            raise Invalid("전표 참고사항은 줄바꿈을 포함해 1,000자 이내로 입력하세요.")
    classifying = "initialCategory" in data or "initialRevision" in data
    if classifying and (op not in ("reserve", "reserve_components") or source_order is not None
                        or component_parent is not None or component_holds is not None):
        raise Invalid("주문분류는 수기 예약에서만 지정하세요.")
    if op == "order_memo" and "orderMemo" not in data:
        raise Invalid("수주 비고를 확인하세요.")
    if "orderMemo" in data:
        memo = data["orderMemo"]
        if (op not in ("reserve", "reserve_components", "order_memo") or source_order is not None
                or component_parent is not None or not isinstance(memo, str) or len(memo) > 180
                or any((ord(c) < 32 and c != "\n") or c in "\x7f\x85\u2028\u2029" for c in memo)):
            raise Invalid("수주 비고는 직접 예약한 주문에 줄바꿈을 포함해 180자 이내로 입력하세요.")
    if op == "reserve" and "componentOrder" in data and (
            component_parent is None or data["componentOrder"] != str(component_parent)):
        raise Invalid("구성품 예약은 세트 주문에서 처리하세요.")
    if op not in OPERATIONS or op in DOCUMENT_READ or op in STOCK_READ or op in LEDGER_READ or op in (
            "closing_history","reopen_period","bank_feed","bank_batch"):
        raise Invalid("지원하지 않는 업무입니다.")
    if (op in ("draft","post","reverse","voucher_settlement","link_balju","unlink_balju","return","party","copy_party","copy_slips","copy_private","renew_items","slip_memo")
            or op == "discard" and "quickDiscard" in data):
        from workhub_closing import serialize
        serialize(db)
    uid = ident(data, "request")
    if op in ("reserve", "reserve_components", "order_due"):
        import workhub_stock
        workhub_stock.validate_ship_by(data)
    if op in ("order_due", "order_memo", "assign_order_category"):
        import workhub_stock
        db.execute("SELECT pg_advisory_xact_lock(14001,10)")
    copy_recipe = "copyRecipeVersion" in data
    if copy_recipe and (op != "sku" or data.get("skuMode") != "copy"):
        raise Invalid("세트 구성은 새 품목코드로 복사할 때만 선택하세요.")
    if op == "component_recipe" or copy_recipe:
        db.execute("SELECT pg_advisory_xact_lock(14001,8)")
    elif op in ("reserve_components", "reserve"):
        db.execute("SELECT pg_advisory_xact_lock_shared(14001,8)")
    if op == "party_profile":
        from workhub_ledger import save_party_profile
        return save_party_profile(db, actor, uid, data)
    if op == "stock_recipients":
        db.execute("SELECT pg_advisory_xact_lock(14001, 1)")
    if op == "warehouse_profile":
        # Warehouse numbers and report positions are unique across all active warehouses.
        db.execute("SELECT pg_advisory_xact_lock(14001, 2)")
    new_profile = op == "sku" and data.get("skuMode") == "new" and "taxFree" in data
    if op == "sku" and "pickerTerms" in data:
        terms = data["pickerTerms"]
        if not new_profile or not isinstance(terms, dict) or set(terms) != {
                "purchasePrice", "purchaseQty", "salePrice", "saleQty"}:
            raise Invalid("신규 품목의 매입·매출 단가와 표준수량을 확인하세요.")
    if op == "sku" and "taxFree" in data and (not new_profile or type(data["taxFree"]) is not bool):
        raise Invalid("새 품목의 과세구분을 확인하세요.")
    if op in ("item_category", "item_profile") or new_profile:
        # Serialize category retirement with assignment, including updates from older clients.
        db.execute("SELECT pg_advisory_xact_lock(14001, 3)")
    if classifying or op in ("order_category", "assign_order_category"):
        db.execute("SELECT pg_advisory_xact_lock(14001, 19)")
    if op == "book_profile":
        db.execute("SELECT pg_advisory_xact_lock(14001, 4)")
    if op == "grade_settings":
        db.execute("SELECT pg_advisory_xact_lock(14001, 6)")
    if op == "slip_category" or (op == "draft" and data.get("slipCategory")):
        db.execute("SELECT pg_advisory_xact_lock(14001, 7)")
    if op == "slip_description":
        db.execute("SELECT pg_advisory_xact_lock(14001, 11)")
    if op == "slip_memo" and "memoId" in data:
        db.execute("SELECT pg_advisory_xact_lock(17003,hashtext(%s))", (str(ident(data, "memoId")),))
    if op in ("private_book", "private_item", "copy_private","renew_items") or (
            op == "draft" and ("privateBasis" in data or "extraItems" in data)):
        db.execute("SELECT pg_advisory_xact_lock(14001, 5)")
    if op in ("inspect", "dispose"):
        # Timestamp a quarantine withdrawal only after any concurrent return
        # holding this warehouse row finishes. Reversal checks use this boundary.
        get(db, "SELECT id FROM erp.stock_key WHERE id=%s FOR UPDATE", (ident(data, "stock"),))
    new = db.execute("""
        INSERT INTO erp.action(id,actor,operation,payload) VALUES (%s,%s,%s,%s)
        ON CONFLICT DO NOTHING RETURNING id""", (uid, actor, op, Jsonb(data))).fetchone()
    if not new:
        old = get(db, "SELECT actor,payload FROM erp.action WHERE id=%s", (uid,))
        if old["actor"] != actor or old["payload"] != data:
            raise Invalid("기존 요청과 내용이 다릅니다. 처리 결과를 먼저 확인하세요.")
        if op == "stock_recipients":
            return {"duplicate": True, "version": str(uid)}
        if op == "copy_slips":
            from workhub_ledger import copy_prefix
            return {"duplicate": True, "prefix": copy_prefix(uid, data)}
        if op == "slip_description":
            from workhub_ledger import slip_descriptions
            return {"duplicate": True, "slipDescriptions": slip_descriptions(db)}
        return {"duplicate": True}
    if op == "order_due":
        return workhub_stock.schedule_order(db, uid, data)
    if op == "assign_order_category":
        return workhub_stock.assign_order_category(db, uid, data)
    if op == "order_memo":
        return workhub_stock.edit_order_memo(db, uid, data)
    if op == "fulfil_components":
        import workhub_stock
        return workhub_stock.fulfil_components(db, actor, uid, data)
    if op in ("component_recipe", "reserve_components"):
        import workhub_stock
        result = workhub_stock.handle_components(db, actor, uid, data, source_order=source_order,
                                               component_holds=component_holds)
        if classifying:
            workhub_stock.initial_category(db, actor, uid, data)
        return result
    if op in ("item_category", "order_category"):
        from workhub_ledger import validate_item_category
        validate_item_category(db, uid, data, orders=op == "order_category")
        return {"saved": True}
    if op in ("stock_policy", "stock_recipients", "opening_adjust", "opening_batch", "warehouse_profile"):
        import workhub_stock
        return workhub_stock.save(db, uid, data, staff)
    if op in ("save_document", "save_preview"):
        import workhub_documents
        return workhub_documents.save(db, uid, data)
    if op in FINANCE:
        import workhub_ledger
        return workhub_ledger.apply(db, uid, data, stock_allowed=stock_allowed)
    if op == "party":
        side = data.get("tradeSide")
        if "tradeSide" in data and side not in ("purchase", "sale"):
            raise Invalid("매입처 또는 매출처를 선택하세요.")
        db.execute("INSERT INTO erp.party(code,name,trade_side) VALUES (%s,%s,%s)",
                   (text(data, "code", 32).upper(), text(data, "name"), side))
        return {"saved": True}
    if op == "sku":
        if data.get("skuMode") == "new":
            # An unmatched search is not proof of a new SKU. Never attach a warehouse
            # to a concurrent registration, even if every other field matches.
            warehouse = text(data, "warehouse", 40)
            product = db.execute("""INSERT INTO erp.sku(code,name,unit,safety)
                VALUES (%s,%s,%s,%s) ON CONFLICT(code) DO NOTHING RETURNING id""",
                (text(data, "code", 32).upper(), text(data, "name"), text(data, "unit", 10),
                 number(data, "safety", 0))).fetchone()
            if not product:
                raise Invalid("이미 등록된 품목코드입니다. 품목대장에서 확인하세요.")
            created = db.execute("""INSERT INTO erp.stock_key(sku_id,warehouse)
                VALUES (%s,%s) RETURNING id""", (product["id"], warehouse)).fetchone()
            terms = data.get("pickerTerms", {})
            if data.get("taxFree") or any(v is not None for v in terms.values()):
                from uuid import uuid4
                profile = {"op": "item_profile", "request": str(uuid4()),
                           "sku": str(product["id"]), "revision": 0, "alias": "", "brand": "",
                           "qty": terms.get("purchaseQty"), "price": terms.get("purchasePrice"),
                           "taxFree": data["taxFree"]}
                if terms.get("salePrice") is not None or terms.get("saleQty") is not None:
                    grades = [{"qty": None, "price": None} for _ in range(8)]
                    grades[0] = {"qty": terms["saleQty"], "price": terms["salePrice"]}
                    profile["grades"] = grades
                mutate(db, actor, profile, staff)
            return {"saved": True, "stock": str(created["id"]), "sku": str(product["id"])}
        if "skuMode" in data:
            # Copy creates a new SKU, while an extra warehouse shares the same
            # identity and safety policy. Neither operation moves any stock.
            mode = data["skuMode"]
            if mode not in ("copy", "warehouse"):
                raise Invalid("품목 등록 방식을 확인하세요.")
            source = get(db, """SELECT s.id,s.code,s.name,s.unit,s.safety,k.warehouse FROM erp.sku s
                JOIN erp.stock_key k ON s.id=k.sku_id WHERE k.id=%s FOR UPDATE OF s""",
                (ident(data, "sourceStock"),))
            if number(data, "oldSafety", 0) != source["safety"]:
                raise Invalid("기준 품목의 안전재고가 변경되었습니다. 다시 조회하세요.")
            code, name = text(data, "code", 32).upper(), text(data, "name")
            unit, safety = text(data, "unit", 10), number(data, "safety", 0)
            warehouse = text(data, "warehouse", 40)
            if copy_recipe:
                import workhub_stock
                from uuid import uuid4
                if warehouse != source["warehouse"] or unit != source["unit"]:
                    raise Invalid("세트 구성 복사는 기준 품목과 창고·기본단위가 같아야 합니다.")
                stock = ident(data, "sourceStock")
                recipe = workhub_stock.component_recipes(db, stock).get(str(stock))
                if not recipe or not recipe["parts"] or recipe["version"] != data["copyRecipeVersion"]:
                    raise Invalid("세트 구성이 변경되었습니다. 다시 조회하세요.")
            if mode == "copy":
                product = db.execute("""INSERT INTO erp.sku(code,name,unit,safety)
                    VALUES (%s,%s,%s,%s) ON CONFLICT(code) DO NOTHING RETURNING id""",
                    (code, name, unit, safety)).fetchone()
                if not product:
                    raise Invalid("이미 등록된 품목코드입니다. 복사할 새 코드를 입력하세요.")
            else:
                if (code, name, unit, safety) != tuple(source[k] for k in ("code","name","unit","safety")):
                    raise Invalid("창고를 추가할 때 기존 품목 정보는 변경할 수 없습니다.")
                product = source
            created = db.execute("""INSERT INTO erp.stock_key(sku_id,warehouse)
                VALUES (%s,%s) ON CONFLICT(sku_id,warehouse) DO NOTHING RETURNING id""",
                (product["id"], warehouse)).fetchone()
            if not created:
                raise Invalid("이 품목이 등록된 창고입니다. 다른 창고를 입력하세요.")
            if copy_recipe:
                mutate(db, actor, {"op": "component_recipe", "request": str(uuid4()),
                                   "stock": str(created["id"]), "parts": recipe["parts"], "version": ""}, staff)
            return {"saved": True, "stock": str(created["id"])}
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
    if op == "reserve":
        import workhub_stock
        recipe = workhub_stock.component_recipes(db, stock).get(str(stock))
        if recipe and recipe["parts"]:
            raise Invalid("세트는 품목대장의 구성품 소요량에서 구성품별로 예약하세요.")
    if op == "transfer":
        dest = ident(data, "targetStock")
        q = number(data)
        note = text(data, "note", 180, optional=True)
        if stock == dest:
            raise Invalid("기준창고와 다른 이동창고를 선택하세요.")
        # Lock both balances in the same order for opposing transfers.
        keys = db.execute("""SELECT id,sku_id,warehouse FROM erp.stock_key
            WHERE id IN (%s,%s) ORDER BY id FOR UPDATE""", (stock, dest)).fetchall()
        if len(keys) != 2 or keys[0]["sku_id"] != keys[1]["sku_id"]:
            raise Invalid("같은 품목이 등록된 이동창고를 선택하세요.")
        if text(data, "date", 10) != datetime.now(KST).date().isoformat():
            raise Invalid("창고 이동은 오늘 날짜로만 확정할 수 있습니다. 다시 조회하세요.")
        balance = get(db, "SELECT available FROM erp.stock WHERE id=%s", (stock,))
        if q > balance["available"]:
            raise Invalid("기준창고의 판매가능 수량을 초과했습니다.")
        names = {r["id"]: r["warehouse"] for r in keys}
        memo = f"{names[stock]} → {names[dest]}" + (f" · {note}" if note else "")
        paired = get(db, """INSERT INTO erp.action(id,actor,operation,payload,created_at)
            SELECT gen_random_uuid(),actor,'transfer_in',jsonb_build_object('groupRequest',id),created_at
            FROM erp.action WHERE id=%s RETURNING id""", (uid,))
        db.execute("""INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
            VALUES (%s,%s,%s,%s,%s),(%s,%s,%s,%s,%s)""",
            (uid, stock, q, -q, memo, paired["id"], dest, q, q, memo))
        return {"saved": True}

    if op in ("hold","reserve") and get(db, "SELECT trade_side FROM erp.party WHERE id=%s",
                                      (ident(data, "party"),))["trade_side"] == "purchase":
        raise Invalid("홀딩·출고 예약에는 매출처 코드를 선택하세요.")
    # Serialize every quantity change for this SKU and warehouse before reading balances.
    get(db, "SELECT id FROM erp.stock_key WHERE id=%s FOR UPDATE", (stock,))
    balance = get(db, "SELECT * FROM erp.stock WHERE id=%s", (stock,))
    note = text(data, "note", 180, optional=op not in ("receive", "hold", "return", "loss", "dispose"))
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
    elif op in ("loss", "dispose"):
        if data.get("confirmed") is not True:
            raise Invalid("분실·폐기 수량과 재고 차감을 확인하세요.")
        if text(data, "date", 10) != datetime.now(KST).date().isoformat():
            raise Invalid("분실·폐기는 오늘 날짜로만 확정할 수 있습니다.")
        bucket = text(data, "bucket")
        if bucket not in ("available", "blocked") or (bucket == "blocked" and op != "dispose"):
            raise Invalid("분실은 판매가능 재고에서만 처리할 수 있습니다.")
        if any(type(data.get(k)) is not int or data[k] != balance[k]
               for k in ("actual", "blocked", "available")):
            raise Invalid("재고가 변경되었습니다. 닫고 새로 조회한 뒤 다시 확인하세요.")
        if q > balance[bucket]:
            raise Invalid("선택한 재고의 처리 가능 수량을 초과했습니다.")
        delta = -q
        # Disposing of quarantined returns removes both units and their sales block.
        if bucket == "blocked":
            blocked = -q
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
            (stock_id,party_id,hold_id,line_ref,quantity,remaining,balju_order)
            VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (stock, party, hold, text(data, "line", 64), q, q, source_order))["id"]
    db.execute("""INSERT INTO erp.stock_move
        (action_id,stock_id,party_id,hold_id,reservation_id,quantity,delta,blocked_delta,note)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (uid, stock, party, hold, order, q, delta, blocked, note))
    if classifying:
        workhub_stock.initial_category(db, actor, order, data)
    return {"saved": True}

def _history_actor_names(handler, rights, op, result):
    # Use the same visible staff as stock reports. Return names only on the
    # matching history rows, never a directory or a guess for ambiguous IDs.
    if not {"erp_finance_view", "erp_view", "erp_manage"} <= rights:
        return
    if op == "entry_history":
        rows, fields = result["events"], ("actor",)
    elif op == "opening_history":
        rows, fields = result["changes"], ("actor",)
    elif op == "discarded_list":
        rows, fields = result["items"], ("author", "reviewer")
    else:
        return
    ids = {row[field] for row in rows for field in fields}
    if not ids:
        return
    names = {}
    for employee in handler.erp_stock_staff():
        uid = employee["id"]
        if uid in ids:
            names[uid] = employee["name"] if uid not in names else None
    for row in rows:
        for field in fields:
            name = names.get(row[field])
            if name:
                row[field+"Name"] = name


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
            upload = handler.path == "/api/erp/balju"
            if (handler.headers.get("X-Workhub-ERP") != "1" or
                    handler.headers.get_content_type() != ("application/octet-stream" if upload else "application/json") or
                    (origin and urlsplit(origin).netloc != handler.headers.get("Host"))):
                handler.send_json({"error": "허용되지 않은 요청입니다."}, 403)
                return
            size = int(handler.headers.get("Content-Length", 0))
            if upload:
                mode = handler.headers.get("X-Workhub-Inventory")
                booking = handler.headers.get("X-Workhub-Books")
                closing = handler.headers.get("X-Workhub-Closing")
                required = {"erp_view", "erp_manage"} if mode is not None else {"erp_finance_view"}
                if closing is not None:
                    if mode is not None or booking is not None or closing not in ("preview","apply"):
                        raise Invalid("정산 검증 요청을 확인하세요.")
                    required = {"erp_view","erp_finance_view"}
                    if closing=="apply":
                        required.add("erp_finance_write")
                if booking is not None:
                    if mode is not None or booking not in ("preview", "apply"):
                        raise Invalid("기장 대조 요청을 확인하세요.")
                    required = {"erp_view", "erp_finance_view"}
                    if booking == "apply":
                        required.add("erp_finance_write")
                if (not required <= rights or
                        handler.headers.get("X-Workhub-Actor") != str(user["id"])):
                    handler.send_json({"error": "업무 권한과 로그인 계정을 확인하세요."}, 403)
                    return
                from workhub_balju import MAX_UPLOAD, parse_upload
                if not 0 < size <= MAX_UPLOAD:
                    raise Invalid("파일 크기는 8MB 이하여야 합니다.")
                raw = handler.rfile.read(size)
                if closing is not None:
                    import workhub_closing
                    sources = parse_upload(raw)
                    with connect() as db:
                        reports = workhub_closing.process(db, int(user["id"]), sources, closing, handler.headers)
                elif booking is not None:
                    import workhub_booking
                    sources = workhub_booking.sources(raw, handler.headers)
                    with connect() as db:
                        reports = workhub_booking.process(db, int(user["id"]), sources, booking, handler.headers)
                else:
                    reports = parse_upload(raw)
                if mode is not None:
                    import workhub_order_import
                    with connect() as db:
                        reports = workhub_order_import.process(db, int(user["id"]), reports, mode, handler.headers)
                handler.send_bytes(json.dumps(reports,ensure_ascii=False).encode(), "application/json; charset=utf-8")
                return
            if not 0 < size <= 16384:
                raise Invalid("요청 크기를 확인하세요.")
            data = json.loads(handler.rfile.read(size))
            if not isinstance(data, dict) or not isinstance(data.get("op"), str) or data["op"] not in OPERATIONS:
                raise Invalid("요청 항목을 확인하세요.")
            if data.get("actor") != int(user["id"]):
                raise Invalid("로그인 계정이 변경되었습니다. 새로고침 후 다시 확인하세요.")
            op = data["op"]
            if any(k in data for k in ("bookingBatch","bookingBasis","originalBooking","freightKey",
                                        "combinedApproved","reviewedFreight","exclusiveDelivery")):
                raise Invalid("출고 검토 기록은 발주모아 출고 대조에서만 저장할 수 있습니다.")
            if (size>8192 and not (op == "draft" and "extraItems" in data)
                    and op not in ("bank_batch", "transfer_xlsx", "journal_xlsx", "statement_xlsx", "ledger_xlsx")):
                raise Invalid("요청 크기를 확인하세요.")
            required = {"erp_finance_view", "erp_finance_write"} if op in FINANCE else {"erp_view", OPERATIONS[op]}
            if op == "sku" and ("taxFree" in data or "pickerTerms" in data):
                required.update({"erp_finance_view", "erp_finance_write"})
            if op in ("item_profile", "grade_settings"):
                required.update({"erp_view", "erp_manage"})
            if op in ("bank_feed","bank_batch"):
                required = {"erp_finance_view", OPERATIONS[op]}
            if op == "reopen_period":
                required.add("erp_finance_view")
            if op in DOCUMENT_READ or op in LEDGER_READ:
                required = {"erp_finance_view"}
            if op == "statement_xlsx":
                required.add("erp_finance_write")
            if op in ("movement_report", "movement_xlsx") and str(data.get("order", "")).strip() in ("price", "price_desc"):
                required.add("erp_finance_view")
            if op == "draft" and "movement" in data:
                required.add("erp_view")
            if op == "party" and {"erp_finance_view","erp_finance_write"} <= rights:
                required = {"erp_finance_view","erp_finance_write"}
            if not required <= rights:
                handler.send_json({"error": "이 작업을 처리할 권한이 없습니다."}, 403)
                return
            staff = None
            if op in ("stock_reports", "stock_recipients") and "erp_manage" in rights:
                staff = handler.erp_stock_staff()
            if op in LEDGER_READ:
                import workhub_ledger
                with connect() as db:
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    result = {"plan_history": workhub_ledger.plan_history,
                              "slip_memos": workhub_ledger.slip_memos,
                              "party_info": workhub_ledger.party_info,
                              "ledger_phones": workhub_ledger.ledger_phones,
                              "ledger_addresses": workhub_ledger.ledger_addresses,
                              "entry_history": workhub_ledger.entry_history,
                              "discarded_list": workhub_ledger.discarded_list}[op](db, data)
                _history_actor_names(handler, rights, op, result)
            elif op in ("bank_feed","bank_batch"):
                import workhub_bank
                with connect() as db:
                    result = (workhub_bank.feed(db,data) if op=="bank_feed" else
                              workhub_bank.batch(db,int(user["id"]),data))
            elif op in ("closing_history","reopen_period"):
                import workhub_closing
                with connect() as db:
                    if op=="closing_history":
                        result = workhub_closing.history(db)
                    else:
                        result = workhub_closing.reopen(db, int(user["id"]), data)
            elif op in STOCK_READ:
                import workhub_stock
                with connect() as db:
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    result = workhub_stock.read(db, data, staff, finance="erp_finance_view" in rights)
                if op in ("stock_xlsx", "transfer_xlsx", "movement_xlsx", "warehouse_xlsx", "order_xlsx", "order_slip_xlsx"):
                    body, filename = result
                    handler.send_bytes(body, workhub_stock.XLSX, download_name=filename)
                    return
                if op == "opening_history":
                    _history_actor_names(handler, rights, op, result)
                result.update(permissions=user["permissions"], actor=int(user["id"]))
            elif op in ("journal_xlsx", "statement_xlsx", "ledger_xlsx"):
                from workhub_ledger import journal_workbook, statement_workbook
                from workhub_stock import XLSX
                workbook = statement_workbook if op == "statement_xlsx" else journal_workbook
                with connect() as db:
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    body, filename = workbook(db, data)
                handler.send_bytes(body, XLSX, download_name=filename)
                return
            elif op in DOCUMENT_READ:
                import workhub_documents as docs
                with connect() as db:
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    result = docs.read(db, data)
                if op != "document_list":
                    body, mime, filename = docs.export(result, data)
                    handler.send_bytes(body, mime, download_name=filename)
                    return
            else:
                with connect() as db:
                    if op == "party" and "tradeSide" not in data:
                        raise Invalid("매입처 또는 매출처를 선택하세요.")
                    result = mutate(db, int(user["id"]), data, staff,
                                    stock_allowed={"erp_view","erp_manage"} <= rights)
        else:
            with connect() as db:
                result = snapshot(db, rights, viewer=int(user["id"]))
            result.update(actor=int(user["id"]), permissions=user["permissions"],
                          name=user.get("display_name") or user["username"])
        handler.send_bytes(json.dumps(result, default=str, ensure_ascii=False).encode(),
                           "application/json; charset=utf-8")
    except DuplicateBusiness as exc:
        handler.send_json({"error": str(exc), "matchingParties": exc.parties}, 409)
    except EntryChanged as exc:
        handler.send_json({"error": str(exc), "changedEntry": exc.entry}, 409)
    except Invalid as exc:
        handler.send_json({"error": str(exc)}, 409)
    except (ValueError, TypeError, RecursionError):
        handler.send_json({"error": "입력값을 확인하세요."}, 400)
    except psycopg.IntegrityError as exc:
        if exc.diag.constraint_name == "ledger_document_number":
            handler.send_json({"error": "이미 사용 중인 전표번호입니다. 품목별 번호도 포함해 기존 거래와 초안을 먼저 확인하세요.",
                               "referenceConflict": True}, 409)
        else:
            handler.send_json({"error": "코드·주문행·장부명·전표번호가 중복되거나 참조가 유효하지 않습니다."}, 409)
    except psycopg.Error as exc:
        handler.log_error("ERP %s", type(exc).__name__)
        handler.send_json({"error": "ERP 연결이 지연됩니다. 처리 내역을 확인하고 다시 시도하세요."}, 503)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--init", action="store_true")
    mode.add_argument("--check", action="store_true")
    if parser.parse_args().init:
        install()
    else:
        try:
            preflight()
        except Invalid as exc:
            raise SystemExit(str(exc)) from None
        except Exception as exc:
            raise SystemExit("ERP 사전 점검 실패 · " + type(exc).__name__) from None
        print("ERP 화면·스키마·앱 계정 권한 점검 통과")
