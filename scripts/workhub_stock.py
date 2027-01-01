"""Inventory alerts, staff-only report previews and opt-in KST snapshots."""
import hashlib
import json
import logging
import os
import threading
from datetime import datetime, timedelta
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from workhub_erp import Invalid, KST, connect, get, ident, number, text

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
WINDOW = timedelta(minutes=15)


def component_recipes(db, stock=None, exclude=None):
    """Only expose validated recipe fields, never arbitrary action payloads."""
    rows = db.execute("""SELECT DISTINCT ON (payload->>'stock')
        payload->>'stock' AS stock, id, payload->'parts' AS parts
        FROM erp.action WHERE operation='component_recipe'
        AND (%s::uuid IS NULL OR payload->>'stock'=%s::text)
        AND (%s::uuid IS NULL OR id<>%s)
        ORDER BY payload->>'stock',created_at DESC,id DESC""", (stock, stock, exclude, exclude)).fetchall()
    return {r["stock"]: {"version":str(r["id"]), "parts":r["parts"]} for r in rows}


def handle_components(db, actor, uid, data, *, source_order=None, component_holds=None):
    from uuid import uuid4
    from workhub_erp import mutate
    parent = ident(data, "stock")
    saving = data["op"] == "component_recipe"
    recipes = component_recipes(db, exclude=uid)
    previous = recipes.get(str(parent), {"version":"", "parts":[]})
    if data.get("version") != previous["version"]:
        raise Invalid("세트 구성이 변경되었습니다. 다시 조회하세요.")
    parts = data.get("parts") if saving else previous["parts"]
    if not isinstance(parts, list) or len(parts)>100 or data["stock"] != str(parent):
        raise Invalid("창고와 구성품 목록을 확인하세요. 최대 100개입니다.")
    if not parts and not (saving and previous["parts"] and data.get("clear") is True):
        raise Invalid("세트에 포함할 구성품을 선택하세요.")
    if saving and parts == previous["parts"]:
        raise Invalid("이미 같은 구성으로 저장되어 있습니다.")
    if saving and parts and any(p["stock"]==str(parent) for r in recipes.values() for p in r["parts"]):
        raise Invalid("다른 세트의 구성품은 세트로 지정할 수 없습니다.")
    quantities = {}
    for part in parts:
        if not isinstance(part, dict) or set(part) != {"stock","qty"}:
            raise Invalid("구성품과 소요량을 확인하세요.")
        key = ident(part, "stock")
        if key == parent or key in quantities or part["stock"] != str(key) or recipes.get(str(key),{}).get("parts"):
            raise Invalid("본품, 중복 품목 또는 다른 세트는 구성품으로 선택할 수 없습니다.")
        quantities[key] = number(part)
    ids = [parent, *quantities]
    rows = db.execute("""SELECT k.id,k.warehouse,s.code FROM erp.stock_key k JOIN erp.sku s ON s.id=k.sku_id
        WHERE k.id=ANY(%s::uuid[]) ORDER BY k.id FOR UPDATE OF k""", (ids,)).fetchall()
    if len(rows)!=len(ids) or len({r["warehouse"] for r in rows})!=1:
        raise Invalid("같은 창고에 등록된 구성품만 선택하세요.")
    if saving:
        return {"saved":True, "version":str(uid)}
    if data.get("confirmed") is not True:
        raise Invalid("구성품별 수량을 확인하세요.")
    lots, line, party = number(data), text(data, "line", 56), ident(data,"party")
    if get(db, "SELECT trade_side FROM erp.party WHERE id=%s", (party,))["trade_side"] != "sale":
        raise Invalid("매출처를 선택하세요.")
    codes = {r["id"]:r["code"] for r in rows}
    for index,(key,per) in enumerate(quantities.items(), 1):
        need = lots*per
        # Only the reviewed file import supplies hold IDs. The child reservation
        # validates the owner, stock, expiry and remaining quantity atomically.
        hold = (component_holds or {}).get(str(key))
        if need>99999999 or (not hold and get(db,"SELECT available FROM erp.stock WHERE id=%s",(key,))["available"]<need):
            raise Invalid(f"{codes[key]}의 소요량과 판매가능 재고를 확인하세요. 세트 전체가 예약되지 않았습니다.")
        # Reuse reservation, shipment, cancel and return accounting. The first
        # row claims the original order line so a second import cannot reuse it.
        mutate(db,actor,dict(op="reserve",request=str(uuid4()),stock=str(key),party=str(party),
            line=line if index==1 else f"{line}#{index}",qty=need,componentOrder=str(uid),
            hold=hold, note=f"세트 {codes[parent]} × {lots} · {index}/{len(parts)} · {line}"),
            source_order=source_order, component_parent=uid)
    return {"saved":True, "count":len(parts)}


def validate_ship_by(data):
    value = data.get("shipBy","")
    if value == "":
        return
    try:
        if datetime.strptime(value,"%Y-%m-%d").date().isoformat()!=value:
            raise ValueError()
    except (TypeError, ValueError):
        raise Invalid("출고요망일을 연-월-일 형식의 올바른 날짜로 입력하세요.") from None


def schedule_order(db, uid, data):
    order = ident(data,"order")
    get(db, """SELECT k.id FROM erp.stock_key k JOIN erp.reservation r ON r.stock_id=k.id
               WHERE r.id=%s FOR UPDATE OF k""", (order,))
    current = get(db,"""SELECT r.remaining,coalesce(a.payload->>'componentOrder',r.id::text) AS anchor,
                        coalesce(parent.payload->>'shipBy',a.payload->>'shipBy','') AS initial_date
        FROM erp.reservation r JOIN erp.stock_move m ON m.reservation_id=r.id
        JOIN erp.action a ON a.id=m.action_id AND a.operation='reserve'
        LEFT JOIN erp.action parent ON parent.id::text=a.payload->>'componentOrder'
            AND parent.operation='reserve_components' WHERE r.id=%s""", (order,))
    if not current["remaining"] or current["anchor"]!=data.get("anchor"):
        raise Invalid("미출고 예약과 주문행을 다시 확인하세요.")
    last = db.execute("""SELECT id,payload->>'shipBy' AS ship_by FROM erp.action
        WHERE operation='order_due' AND payload->>'anchor'=%s AND id<>%s
        ORDER BY created_at DESC,id DESC LIMIT 1""", (current["anchor"],uid)).fetchone()
    if data.get("version")!=(str(last["id"]) if last else ""):
        raise Invalid("출고요망일이 변경되었습니다. 다시 조회하세요.")
    if "shipBy" not in data or data["shipBy"]==(last["ship_by"] if last else current["initial_date"]):
        raise Invalid("변경할 출고요망일을 확인하세요.")
    if not data["shipBy"] and data.get("clear") is not True:
        raise Invalid("출고요망일 해제를 확인하세요.")
    return {"saved":True}


_ORDER_ROWS_QUERY = """
        SELECT r.*,p.name AS party,CASE WHEN kit.group_id IS NOT NULL THEN kit.note END AS component_note,
               kit.group_id AS component_id,
               kit.lots AS component_lots,kit.parent_stock AS component_parent,kit.line AS component_line,
               coalesce(due.ship_by,kit.ship_by,'') AS ship_by,due.id AS due_version{author_column}
        FROM erp.reservation r JOIN erp.party p ON p.id=r.party_id
        LEFT JOIN (
            SELECT m.reservation_id,m.note,parent.id AS group_id,
                   CASE WHEN parent.id IS NULL THEN a.payload->>'orderMemo'
                        ELSE parent.payload->>'orderMemo' END AS order_memo,
                   CASE WHEN a.payload->>'componentOrder' IS NULL OR a.actor=parent.actor
                        THEN a.actor END AS reserved_by,
                   parent.payload->'qty' AS lots,
                   parent.payload->>'stock' AS parent_stock,parent.payload->>'line' AS line,
                   coalesce(parent.payload->>'shipBy',a.payload->>'shipBy') AS ship_by
            FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id AND a.operation='reserve'
            LEFT JOIN erp.action parent ON parent.operation='reserve_components'
                AND parent.id::text=a.payload->>'componentOrder'
        ) kit ON kit.reservation_id=r.id
        LEFT JOIN (
            SELECT DISTINCT ON (payload->>'anchor') payload->>'anchor' AS anchor,id,payload->>'shipBy' AS ship_by
            FROM erp.action WHERE operation='order_due' ORDER BY payload->>'anchor',created_at DESC,id DESC
        ) due ON due.anchor=coalesce(kit.group_id,r.id)::text
        """
_ORDER_CATEGORY_JOIN = """
        LEFT JOIN (
            SELECT DISTINCT ON (payload->>'anchor') payload->>'anchor' AS anchor,id,
                   (payload->>'code')::int AS code
            FROM erp.action WHERE operation='assign_order_category' ORDER BY payload->>'anchor',created_at DESC,id DESC
        ) cat ON cat.anchor=coalesce(kit.group_id,r.id)::text
        """

# Keep the internal report column out of the general order snapshot.
ORDER_ROWS_SQL = _ORDER_ROWS_QUERY.format(author_column=""",
        coalesce(kit.reserved_by=%s::bigint,false) AS reserved_by_me,
        coalesce(memo.body,kit.order_memo) AS order_memo,memo.id AS memo_version,
        cat.code AS order_category,cat.id AS category_version""") + """
        LEFT JOIN (
            SELECT DISTINCT ON (payload->>'anchor') payload->>'anchor' AS anchor,id,payload->>'orderMemo' AS body
            FROM erp.action WHERE operation='order_memo' ORDER BY payload->>'anchor',created_at DESC,id DESC
        ) memo ON memo.anchor=coalesce(kit.group_id,r.id)::text
        """ + _ORDER_CATEGORY_JOIN


def _manual_order(db, data):
    """Lock and verify the original manual reservation or kit."""
    order = ident(data, "order")
    get(db, """SELECT k.id FROM erp.stock_key k JOIN erp.reservation r ON r.stock_id=k.id
               WHERE r.id=%s FOR UPDATE OF k""", (order,))
    current = get(db, """SELECT r.remaining,r.balju_order,coalesce(parent.id,r.id)::text AS anchor,
                       coalesce(parent.payload,a.payload)->>'orderMemo' AS memo
        FROM erp.reservation r JOIN erp.stock_move m ON m.reservation_id=r.id
        JOIN erp.action a ON a.id=m.action_id AND a.operation='reserve'
        LEFT JOIN erp.action parent ON parent.id::text=a.payload->>'componentOrder'
            AND parent.operation='reserve_components' WHERE r.id=%s""", (order,))
    if current["balju_order"] is not None or not current["remaining"] or data.get("anchor")!=current["anchor"]:
        raise Invalid("직접 예약한 미출고 주문행을 확인하세요.")
    return current


def initial_category(db, actor, anchor, data):
    # The reservation owns retries and holds the category lock until both records commit.
    from uuid import uuid4
    from psycopg.types.json import Jsonb
    code, revision = data.get("initialCategory"), data.get("initialRevision")
    _check_category(db, code, revision)
    key = uuid4()
    payload = dict(op="assign_order_category", request=str(key), anchor=str(anchor),
                   code=code, revision=revision, version="", reservation=data["request"])
    db.execute("INSERT INTO erp.action(id,actor,operation,payload) VALUES (%s,%s,%s,%s)",
               (key, actor, payload["op"], Jsonb(payload)))


def _check_category(db, code, revision):
    from workhub_ledger import item_categories
    if type(code) is not int or type(revision) is not int or not any(
            row["code"] == code and row["revision"] == revision
            for row in item_categories(db, orders=True)["rows"]):
        raise Invalid("주문분류 목록을 다시 확인하세요.")


def assign_order_category(db, uid, data):
    current = _manual_order(db, data)
    last = db.execute("""SELECT id,(payload->>'code')::int AS code FROM erp.action
        WHERE operation='assign_order_category' AND payload->>'anchor'=%s AND id<>%s
        ORDER BY created_at DESC,id DESC LIMIT 1""", (current["anchor"],uid)).fetchone()
    if data.get("version") != (str(last["id"]) if last else ""):
        raise Invalid("주문분류 지정이 변경되었습니다. 다시 조회하세요.")
    code, revision = data.get("code"), data.get("revision")
    if code is None:
        if data.get("clear") is not True:
            raise Invalid("주문분류 해제를 확인하세요.")
    else:
        _check_category(db, code, revision)
    if code == (last["code"] if last else None):
        raise Invalid("변경할 주문분류를 선택하세요.")
    return {"saved": True}


def edit_order_memo(db, uid, data):
    current = _manual_order(db, data)
    last = db.execute("""SELECT id,payload->>'orderMemo' AS memo FROM erp.action
        WHERE operation='order_memo' AND payload->>'anchor'=%s AND id<>%s
        ORDER BY created_at DESC,id DESC LIMIT 1""", (current["anchor"],uid)).fetchone()
    if data.get("version")!=(str(last["id"]) if last else ""):
        raise Invalid("수주 비고가 변경되었습니다. 다시 조회하세요.")
    memo = data["orderMemo"]
    if memo==((last or current)["memo"] or ""):
        raise Invalid("변경할 수주 비고를 확인하세요.")
    if not memo.strip() and (memo or data.get("clear") is not True):
        raise Invalid("수주 비고 삭제를 확인하세요.")
    return {"saved":True}


def verified_order_parts(rows, parts, party):
    """Only show a breakdown when the complete original recipe matches its reservations."""
    if not rows or not isinstance(parts, list) or len(parts) != len(rows):
        return {}
    first = rows[0]
    lots, line = first["component_lots"], first["component_line"]
    if type(lots) is not int or not 1 <= lots <= 99999999 or not line or not party:
        return {}
    by_stock = {str(r["stock_id"]): r for r in rows}
    units = {}
    for index, part in enumerate(parts, 1):
        if not isinstance(part, dict):
            return {}
        stock, qty = part.get("stock"), part.get("qty")
        if (not isinstance(stock, str) or stock not in by_stock or stock in units
                or stock == first["component_parent"] or type(qty) is not int or not 1 <= qty <= 99999999):
            return {}
        row = by_stock[stock]
        if (str(row["party_id"]) != party or row["quantity"] != qty * lots
                or row["line_ref"] != (line if index == 1 else f"{line}#{index}")
                or any(row[k] != first[k] for k in ("component_parent", "component_line", "component_lots", "balju_order"))):
            return {}
        units[stock] = qty
    return units


def order_rows(db, group=None, *, viewer=None):
    """Link to the original reservation, even after a recipe is changed or cleared."""
    rows = db.execute(ORDER_ROWS_SQL + """
        WHERE (%s::uuid IS NULL OR kit.group_id=%s)
        ORDER BY r.created_at DESC,r.id""", (viewer,group,group)).fetchall()
    if group is None:
        # Match the order report's Korean business date. A return is not another shipment.
        dates = {m["reservation_id"]: m["last_shipped"].isoformat() for m in db.execute("""
            SELECT reservation_id,max(moved_on) AS last_shipped FROM erp.fulfilment
            WHERE operation='ship' GROUP BY reservation_id""").fetchall()}
        for row in rows:
            row["last_shipped"] = dates.get(row["id"], "")
    groups = {}
    for row in rows:
        if row["component_id"]:
            groups.setdefault(row["component_id"],[]).append(row)
    for parts in groups.values():
        state = [[str(r["id"]),r["remaining"],r["shipped"],r["returned"]] for r in parts]
        version = hashlib.sha256(json.dumps(state).encode()).hexdigest()
        for r in parts:
            r["component_version"] = version
    # One read for all sets in a snapshot. Fulfilment validates the recipe
    # independently under lock and needs no display-only fields.
    if group is None and groups:
        originals = db.execute("""SELECT a.id,a.payload->>'party' AS party,recipe.payload->'parts' AS parts
            FROM erp.action a JOIN erp.action recipe ON recipe.operation='component_recipe'
                AND recipe.id::text=a.payload->>'version' AND recipe.payload->>'stock'=a.payload->>'stock'
            WHERE a.operation='reserve_components' AND a.id=ANY(%s::uuid[])""", (list(groups),)).fetchall()
        for original in originals:
            rows_in_set = groups[original["id"]]
            units = verified_order_parts(rows_in_set, original["parts"], original["party"])
            if units:
                for row in rows_in_set:
                    row["component_per"] = units[str(row["stock_id"])]
                    row["component_count"] = len(units)
    return rows


def fulfil_components(db, actor, uid, data):
    from uuid import uuid4
    from workhub_erp import mutate
    action = data.get("action")
    if action not in ("ship","cancel","return") or data.get("confirmed") is not True:
        raise Invalid("세트 처리 구분과 수량을 확인하세요.")
    lots = number(data)
    note = text(data,"note",180,optional=action!="return")
    group = ident(data,"group")
    original = get(db, """SELECT a.payload, recipe.payload->'parts' AS parts
        FROM erp.action a JOIN erp.action recipe ON recipe.operation='component_recipe'
        AND recipe.id::text=a.payload->>'version' AND recipe.payload->>'stock'=a.payload->>'stock'
        WHERE a.id=%s AND a.operation='reserve_components'""", (group,))
    parts, parent = original["parts"], original["payload"]
    # Lock every child in stock-key order before rechecking partial movements.
    db.execute("SELECT id FROM erp.stock_key WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE",
               ([p["stock"] for p in parts],)).fetchall()
    rows = order_rows(db, group)
    by_stock = {str(r["stock_id"]):r for r in rows}
    if not rows or len(parts)!=len(rows) or rows[0]["component_version"]!=data.get("version"):
        raise Invalid("세트 예약 내역이 변경되었습니다. 다시 조회하세요.")
    moves = []
    for part in parts:
        row = by_stock.get(part["stock"])
        if (not row or row["quantity"]!=parent["qty"]*part["qty"]
                or str(row["party_id"])!=str(ident(parent,"party"))):
            raise Invalid("최초 세트 구성과 예약 내역이 다릅니다.")
        limit = row["shipped"]-row["returned"] if action=="return" else row["remaining"]
        qty = lots*part["qty"]
        if qty>limit:
            raise Invalid("구성품의 처리 가능 수량을 초과했습니다. 개별 처리 내역을 확인하세요.")
        moves.append(dict(op=action,request=str(uuid4()),stock=part["stock"],order=str(row["id"]),
                          qty=qty,note=note,componentMovement=str(uid)))
    for move in moves:
        mutate(db, actor, move)
    return {"saved":True, "count":len(moves)}


def live(db):
    # erp.stock uses statement_timestamp(). Reuse that exact instant for hold labels.
    stock = db.execute("""
        SELECT v.*,s.reorder_target AS target,
               greatest(0,s.reorder_target-v.available) AS recommended,
               statement_timestamp() AS observed
        FROM erp.stock v JOIN erp.sku s ON s.code=v.code ORDER BY v.warehouse,v.code
    """).fetchall()
    observed = stock[0]["observed"].astimezone(KST) if stock else datetime.now(KST)
    for row in stock:
        del row["observed"]
        row["level"] = "empty" if row["available"] <= 0 else "low" if row["recommended"] else "ok"
    holds = db.execute("""
        SELECT h.*,p.name AS party,
          CASE WHEN state='released' THEN state WHEN remaining=0 THEN 'used'
               WHEN expires_at <= %s THEN 'expired' ELSE state END AS status
        FROM erp.stock_hold h JOIN erp.party p ON p.id=h.party_id
        ORDER BY h.created_at DESC""", (observed,)).fetchall()
    for h in holds:
        gap = h["expires_at"] - observed
        h["soon"] = h["status"] == "approved" and gap <= timedelta(days=1)
        h["autoReleased"] = h["status"] == "expired" and h["state"] == "approved"
        h["recent"] = h["autoReleased"] and gap > -timedelta(days=1)
    return {"stock": stock, "holds": holds, "asOf": observed.isoformat(timespec="seconds")}


def recipients(db, staff, exclude=None):
    latest = db.execute("""SELECT id, payload->'staff' AS ids FROM erp.action
        WHERE operation='stock_recipients' AND id IS DISTINCT FROM %s
        ORDER BY created_at DESC,id DESC LIMIT 1""", (exclude,)).fetchone()
    return {"version": str(latest["id"]) if latest else "",
            "staff": [dict(u, selected=bool(latest and u["id"] in latest["ids"])) for u in staff]}


def warehouse_list(db, *, contacts=False, exclude=None):
    # The stock key remains the warehouse identity. No stock rows are renamed or deleted.
    return db.execute("""WITH profiles AS (
        SELECT DISTINCT ON (payload->>'warehouse') payload->>'warehouse' AS warehouse,payload
        FROM erp.action WHERE operation='warehouse_profile' AND id IS DISTINCT FROM %s
        ORDER BY payload->>'warehouse',(payload->>'revision')::int DESC
    ), names AS (
        SELECT warehouse,count(*) AS items FROM erp.stock_key GROUP BY warehouse
    )
    SELECT n.warehouse,n.items,(p.payload->>'code')::int AS code,
           (p.payload->>'sequence')::int AS sequence,
           coalesce((p.payload->>'printable')::boolean,true) AS printable,
           coalesce((p.payload->>'revision')::int+1,0) AS revision,
           CASE WHEN %s THEN btrim(p.payload->>'manager') END AS manager,
           CASE WHEN %s THEN btrim(p.payload->>'contact') END AS contact
    FROM names n LEFT JOIN profiles p ON p.warehouse=n.warehouse
    ORDER BY sequence NULLS LAST,n.warehouse""", (exclude, contacts, contacts)).fetchall()


def save_warehouse(db, uid, data):
    name = text(data, "warehouse", 40)
    code, position = number(data, "code"), number(data, "sequence")
    revision = number(data, "revision", 0)
    if name != data["warehouse"] or type(data.get("printable")) is not bool:
        raise Invalid("창고와 보고서 출력 설정을 확인하세요.")
    if not {"contact", "manager"} <= data.keys():
        raise Invalid("담당자와 연락처 항목을 확인하세요.")
    manager = text(data, "manager", 60, optional=True)
    contact = text(data, "contact", 60, optional=True)
    warehouses = warehouse_list(db, contacts=True, exclude=uid)
    current = next((row for row in warehouses if row["warehouse"] == name), None)
    if not current or current["revision"] != revision:
        raise Invalid("창고 정보가 변경되었거나 존재하지 않습니다. 다시 조회하세요.")
    if current["code"] is not None and current["code"] != code:
        raise Invalid("등록된 창고번호는 변경할 수 없습니다.")
    for other in warehouses:
        if other["warehouse"] == name:
            continue
        if other["code"] == code:
            raise Invalid("다른 창고에서 사용 중인 창고번호입니다.")
        if other["sequence"] == position:
            raise Invalid("다른 창고와 인쇄순서가 겹칩니다.")
    if (current["sequence"], current["printable"], current["manager"] or "", current["contact"] or "") == (
            position, data["printable"], manager, contact):
        raise Invalid("변경된 내용이 없습니다.")
    return {"saved": True}


def opening_balances(db, stocks, *, for_print=False):
    # Only the print preview needs the catalogue flag. Read it at the same
    # instant as the quantities, without returning any prices or draft edits.
    report = """,statement_timestamp() AS observed,
            coalesce((SELECT a.payload->'excludeReport'='true'::jsonb
                FROM erp.stock_key k JOIN erp.item_profile i ON i.sku_id=k.sku_id
                JOIN erp.action a ON a.id=i.id
                WHERE k.id=v.id ORDER BY i.revision DESC LIMIT 1),false) AS exclude_report""" if for_print else ""
    # Opening balances are explicit adjustments, never inferred from ordinary receipts.
    result = db.execute(f"""SELECT v.id,v.code,v.name,v.unit,v.warehouse,v.actual,v.available,v.blocked,
            v.held,v.reserved,v.safety,t.opening,t.revision{report}
        FROM unnest(%s::uuid[]) WITH ORDINALITY AS choice(id,seq)
        JOIN erp.stock v ON choice.id=v.id CROSS JOIN LATERAL (
            SELECT coalesce(sum(m.delta) FILTER (WHERE a.operation='opening_adjust'),0) AS opening,
                   count(*) AS revision
            FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id WHERE m.stock_id=v.id
        ) t ORDER BY choice.seq""", (stocks,)).fetchall()
    if len(result) != len(stocks):
        raise Invalid("대상 품목 또는 창고를 다시 확인하세요.")
    return result


def opening_history(db, stock):
    balance = opening_balances(db, [stock])[0]
    changes = db.execute("""SELECT a.actor,a.created_at,m.note,m.delta,
                (a.payload->>'opening')::bigint AS opening,(a.payload->>'actual')::bigint AS actual
        FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id
        WHERE m.stock_id=%s AND a.operation='opening_adjust'
        ORDER BY (a.payload->>'revision')::bigint DESC LIMIT 200""", (stock,)).fetchall()
    return {"balance": balance, "changes": changes}


def adjust_opening(db, uid, data, *, locked_balance=None):
    stock = ident(data, "stock")
    desired = number(data, "desired", 0)
    note = text(data, "note", 180)
    if data.get("confirmed") is not True:
        raise Invalid("수정 전후 재고를 확인하세요.")
    if locked_balance is None:
        get(db, "SELECT id FROM erp.stock_key WHERE id=%s FOR UPDATE", (stock,))
        current = opening_balances(db, [stock])[0]
    else:
        current = locked_balance
        if current["id"] != stock:
            raise Invalid("선택한 창고와 품목이 일치하지 않습니다.")
    for key in ("revision", "actual", "opening", "available", "blocked", "reserved", "held", "safety"):
        if type(data.get(key)) is not int or data[key] != current[key]:
            raise Invalid("재고 또는 기준이 변경되었습니다. 다시 조회한 뒤 확인하세요.")
    delta = desired - current["actual"]
    opening = current["opening"] + delta
    if not delta:
        raise Invalid("현재고와 수정현재고가 같습니다.")
    if not 0 <= opening <= 99_999_999:
        raise Invalid("수정기초재고는 0~99,999,999 범위여야 합니다. 기존 입고는 기초재고에 포함되지 않습니다.")
    if delta < 0 and -delta > current["available"]:
        raise Invalid("홀딩·출고예약·검수 대기·안전재고를 침범할 수 없습니다.")
    db.execute("""INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
                  VALUES (%s,%s,%s,%s,%s)""", (uid, stock, abs(delta), delta, note))
    return {"saved": True, "opening": opening, "actual": desired}


def opening_batch(db, uid, data):
    from psycopg.types.json import Jsonb
    rows = data.get("rows")
    if (not isinstance(rows, list) or not 1 <= len(rows) <= 20 or
            any(not isinstance(row, dict) for row in rows)):
        raise Invalid("수정할 품목을 1~20건 선택하세요.")
    ids = [ident(row, "stock") for row in rows]
    if len(set(ids)) != len(ids):
        raise Invalid("같은 품목과 창고가 중복되었습니다.")
    note = text(data, "note", 180)
    if data.get("confirmed") is not True:
        raise Invalid("일괄수정 내용을 확인하세요.")
    # Same lock order as warehouse transfers. All adjustments share one transaction.
    db.execute("SELECT id FROM erp.stock_key WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE", (ids,)).fetchall()
    balances = opening_balances(db, ids)
    for row, balance in zip(rows, balances):
        child = {k: row.get(k) for k in ("stock", "actual", "opening", "revision", "desired",
                                        "blocked", "held", "reserved", "available", "safety")}
        child.update(op="opening_adjust", groupRequest=str(uid), note=note, confirmed=True)
        member = get(db, """INSERT INTO erp.action(id,actor,operation,payload,created_at)
            SELECT gen_random_uuid(),actor,'opening_adjust',%s,created_at FROM erp.action
            WHERE id=%s RETURNING id""", (Jsonb(child), uid))
        try:
            adjust_opening(db, member["id"], child, locked_balance=balance)
        except Invalid as exc:
            raise Invalid(f"{balance['code']} · {balance['warehouse']} — {exc}") from None
    return {"saved": True, "count": len(rows)}


def save(db, uid, data, staff):
    if data["op"] == "warehouse_profile":
        return save_warehouse(db, uid, data)
    if data["op"] == "opening_batch":
        return opening_batch(db, uid, data)
    if data["op"] == "opening_adjust":
        return adjust_opening(db, uid, data)
    if data["op"] == "stock_recipients":
        ids = data.get("staff")
        if (staff is None or not isinstance(ids, list) or any(type(i) is not int for i in ids)
                or len(ids) != len(set(ids)) or not set(ids) <= {u["id"] for u in staff}):
            raise Invalid("재고 조회 권한이 있는 직원만 지정하세요.")
        if data.get("version") != recipients(db, staff, uid)["version"]:
            raise Invalid("직원 지정이 변경되었습니다. 정기 보고를 다시 열어 주세요.")
        return {"version": str(uid)}
    sku = get(db, """SELECT s.* FROM erp.sku s JOIN erp.stock_key k ON k.sku_id=s.id
                     WHERE k.id=%s FOR UPDATE OF s""", (ident(data, "stock"),))
    if (sku["safety"], sku["reorder_target"]) != (number(data, "oldSafety", 0), number(data, "oldTarget", 0)):
        raise Invalid("다른 담당자가 기준을 변경했습니다. 새로고침 후 확인하세요.")
    db.execute("SELECT id FROM erp.stock_key WHERE sku_id=%s ORDER BY id FOR UPDATE", (sku["id"],))
    db.execute("UPDATE erp.sku SET safety=%s,reorder_target=%s WHERE id=%s",
               (number(data, "safety", 0), number(data, "target", 0), sku["id"]))
    return {"saved": True}


def summary(state):
    return {"total": len(state["stock"]),
            "empty": sum(s["level"] == "empty" for s in state["stock"]),
            "low": sum(s["level"] == "low" for s in state["stock"]),
            "soon": sum(h["soon"] for h in state["holds"]),
            "released": sum(h["recent"] for h in state["holds"])}


def workbook(state, slot=None, *, scope=None):
    book = Workbook()
    when = datetime.fromisoformat(state["asOf"]).astimezone(KST)
    title = slot.astimezone(KST).strftime("%H시 정기 보고") if slot else "수시 조회"
    stats = summary(state)

    def sheet(ws, name, headers, widths, rows, frozen):
        ws.title = name
        ws.sheet_view.showGridLines = False
        ws.freeze_panes = frozen
        ws.print_title_rows = "1:4"
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
        ws.append([f"소일브릿지    /    {name}     ·     {title}"])
        ws.append([f"{scope or '전체 창고'}   |   {when:%Y-%m-%d %H:%M:%S} 한국 시간 기준"])
        ws.append([f"판매 불가 {stats['empty']}건    ·    보충 필요 {stats['low']}건    ·    "
                   f"24시간 내 만료 {stats['soon']}건    ·    최근 24시간 자동 해제 {stats['released']}건"])
        for i in range(1, 4):
            ws.merge_cells(start_row=i, end_row=i, start_column=1, end_column=len(headers))
        ws.append(headers)
        for row in rows:
            ws.append(row)
        ws.auto_filter.ref = f"A4:{get_column_letter(len(headers))}{ws.max_row}"
        for i, width in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = width
        for i, cells in enumerate(ws, 1):
            ws.row_dimensions[i].height = 31 if i == 1 else 23 if i <= 4 else 32
            for c in cells:
                if isinstance(c.value, str):
                    c.data_type = "s"  # Product and party names are always literal text.
                bg = {1: "143B64", 2: "E8F1FB", 3: "DCF3EB", 4: "17685F"}.get(i, "F0F5FA" if i % 2 == 0 else "FFFFFF")
                color = "FFFFFF" if i in (1, 4) else "1F405F"
                if i > 4 and c.value in ("판매 불가", "만료 임박", "보충 필요"):
                    bg, color = ("FCE4DF", "9A3020") if c.value == "판매 불가" else ("FFF0CC", "845000")
                c.fill = PatternFill("solid", fgColor=bg)
                c.font = Font(name="맑은 고딕", size=14 if i == 1 else 10, bold=i in (1, 4), color=color)
                c.alignment = Alignment(vertical="center", wrap_text=i > 4)
                if i > 4 and isinstance(c.value, int):
                    c.number_format = '#,##0;[Red](#,##0);0'
    labels = {"empty": "판매 불가", "low": "보충 필요", "ok": "정상"}
    items = {r["id"]: r for r in state["stock"]}
    sheet(book.active, "창고별 재고" if scope else "전체 재고",
          ["창고", "품목코드", "품목명", "단위", "실물", "홀딩", "출고예약", "검수", "안전", "판매가능", "목표가용", "권장발주", "상태"],
          [18, 19, 34, 9, 11, 11, 13, 11, 11, 13, 13, 13, 14],
          ([s[k] for k in ("warehouse", "code", "name", "unit", "actual", "held", "reserved", "blocked",
                           "safety", "available", "target", "recommended")] + [labels[s["level"]]]
           for s in items.values()), "D5")
    rows = []
    for h in sorted(state["holds"], key=lambda h: h["expires_at"]):
        if h["status"] != "approved" and not h["recent"]:
            continue
        item = items[h["stock_id"]]
        rows.append([h["party"], item["warehouse"], item["code"], item["name"], item["unit"],
                     h["remaining"] if not h["recent"] else 0, h["remaining"] if h["recent"] else 0,
                     h["expires_at"].astimezone(KST).strftime("%Y-%m-%d %H:%M"),
                     "자동 해제" if h["recent"] else "만료 임박" if h["soon"] else "확정"])
    sheet(book.create_sheet(), "업체별 홀딩",
          ["거래처", "창고", "품목코드", "품목명", "단위", "확정 잔량", "해제 수량", "만료 시각 (한국)", "상태"],
          [26, 18, 19, 34, 10, 14, 14, 23, 14], rows, "C5")
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue()


def filename(when):
    return f"소일브릿지_재고보고_{when.astimezone(KST):%Y%m%d_%H%M}.xlsx"


# The inbound action points at the outbound one. Check the full ledger, since
# a pair can straddle the recent-movements window. Both queries alias it as a.
UNLINKED_TRANSFER_IN = """(a.operation='transfer_in' AND NOT EXISTS (
    SELECT 1 FROM erp.action origin JOIN erp.stock_move sent ON sent.action_id=origin.id
    WHERE origin.operation='transfer' AND origin.id=CASE
        WHEN a.payload->>'groupRequest' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        THEN (a.payload->>'groupRequest')::uuid END
))"""


def transfer_workbook(db, data):
    # A normal pair is always represented once. Never export its inbound twice.
    ids = data.get("ids")
    show_unlinked = data.get("includeHidden") is True
    if not isinstance(ids, list) or not 1 <= len(ids) <= (500 if show_unlinked else 250):
        raise Invalid("최근 수불 500건에서 창고이동내역을 선택하세요.")
    keys = [ident({"id": value}, "id") for value in ids]
    if len(set(keys)) != len(keys):
        raise Invalid("중복된 창고이동내역입니다.")
    rows = db.execute(f"""SELECT a.created_at,
                                CASE WHEN a.operation='transfer' THEN src.warehouse ELSE '출고 미연결' END AS origin,
                                CASE WHEN a.operation='transfer' THEN dst.warehouse ELSE src.warehouse END AS destination,
                                s.code,s.name,m.quantity,s.unit
        FROM unnest(%s::uuid[]) WITH ORDINALITY AS request(id,seq)
        JOIN erp.action a ON a.id=request.id
        JOIN erp.stock_move m ON m.action_id=a.id
        JOIN erp.stock_key src ON src.id=m.stock_id
        LEFT JOIN erp.stock_key dst ON dst.id=CASE WHEN a.operation='transfer' THEN (a.payload->>'targetStock')::uuid END
            AND dst.sku_id=src.sku_id
        JOIN erp.sku s ON s.id=src.sku_id
        WHERE (a.operation='transfer' AND dst.id IS NOT NULL) OR (%s AND {UNLINKED_TRANSFER_IN})
        ORDER BY request.seq""", (keys, show_unlinked)).fetchall()
    if len(rows) != len(keys):
        raise Invalid("이동 자료를 다시 조회하세요.")
    return movement_sheet("창고이동내역", ["이동일자 (한국)", "기존창고", "이동창고", "품목코드", "품목명", "수량", "단위"],
                          [23, 20, 20, 21, 36, 14, 10], [
                              [r["created_at"].astimezone(KST).replace(tzinfo=None), r["origin"],
                               r["destination"], r["code"], r["name"], r["quantity"], r["unit"]] for r in rows])


def movement_sheet(title, headers, widths, rows):
    book = Workbook()
    sheet = book.active
    sheet.title = title
    sheet.freeze_panes = "D2"
    sheet.print_title_rows = "1:1"
    sheet.sheet_view.showGridLines = False
    sheet.page_setup.orientation = "landscape"
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.fitToWidth, sheet.page_setup.fitToHeight = 1, 0
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    sheet.auto_filter.ref = sheet.dimensions
    for i, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(i)].width = width
    for i, cells in enumerate(sheet, 1):
        sheet.row_dimensions[i].height = 26 if i == 1 else 35
        for cell in cells:
            if isinstance(cell.value, str):
                cell.data_type = "s"
            cell.font = Font(name="Pretendard Medium" if i == 1 else "Pretendard", size=10,
                             color="FAF8F2" if i == 1 else "292C33")
            cell.fill = PatternFill("solid", fgColor="616C55" if i == 1 else ("FAF8F2" if i % 2 else "FFFFFF"))
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        if i > 1:
            for cell in cells:
                if isinstance(cell.value, datetime):
                    cell.number_format = "yyyy-mm-dd hh:mm"
                elif isinstance(cell.value, int):
                    cell.number_format = "#,##0"
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue(), f"소일브릿지_{title}_{datetime.now(KST):%Y%m%d_%H%M}.xlsx"


def stock_recalculate(db, data):
    scope = text(data, "scope")
    if scope not in ("item", "all") or (scope == "all" and data.get("code")):
        raise Invalid("재고 재계산 범위를 확인하세요.")
    code = text(data, "code", 32) if scope == "item" else ""
    # Rebuild from all physical movements in one snapshot, independent of UI limits and filters.
    rows = db.execute("""WITH totals AS (
          SELECT k.id, coalesce(sum(m.delta) FILTER (WHERE a.operation='opening_adjust'),0) AS opening,
                 coalesce(sum(m.delta) FILTER (WHERE a.operation<>'opening_adjust' AND m.delta>0),0) AS incoming,
                 coalesce(sum(-m.delta) FILTER (WHERE a.operation<>'opening_adjust' AND m.delta<0),0) AS outgoing
          FROM erp.stock_key k JOIN erp.sku s ON s.id=k.sku_id
          LEFT JOIN erp.stock_move m ON m.stock_id=k.id LEFT JOIN erp.action a ON a.id=m.action_id
          WHERE (%s='' OR s.code=%s) GROUP BY k.id
        ) SELECT v.code,v.name,v.warehouse,v.unit,t.opening,t.incoming,t.outgoing,
                 t.opening+t.incoming-t.outgoing AS calculated,v.actual,v.blocked,v.held,v.reserved,v.safety,
                 t.opening+t.incoming-t.outgoing-v.blocked-v.held-v.reserved-v.safety AS sellable,v.available
          FROM totals t JOIN erp.stock v ON v.id=t.id ORDER BY v.code,v.warehouse""", (code, code)).fetchall()
    if scope == "item" and not rows:
        raise Invalid("품목코드를 확인하세요.")
    return {"rows": rows}


def report_range(data):
    try:
        start, end = (datetime.strptime(text(data, key, 10), "%Y-%m-%d").replace(tzinfo=KST)
                      for key in ("from", "to"))
        stop = end + timedelta(days=1)
    except (ValueError, OverflowError):
        raise Invalid("조회 날짜를 확인하세요.") from None
    if not 1 <= (stop - start).days <= 366:
        raise Invalid("시작일과 종료일을 순서대로 지정하세요. 최대 366일입니다.")
    return start, stop


def _order_report_source(categories=False):
    extra = ",cat.code AS category_code" if categories else ""
    base = _ORDER_ROWS_QUERY.format(author_column=",kit.reserved_by"+extra)
    if categories:
        base += _ORDER_CATEGORY_JOIN
    return f"""
    SELECT r.*,p.code AS party_code,k.warehouse,s.code,s.name,s.unit,
           parent.code AS parent_code,parent.name AS parent_name{",cl.name AS category_name" if categories else ""}
    FROM ({base}) r JOIN erp.party p ON p.id=r.party_id
    JOIN erp.stock_key k ON k.id=r.stock_id JOIN erp.sku s ON s.id=k.sku_id
    LEFT JOIN erp.stock_key pk ON pk.id::text=r.component_parent
    LEFT JOIN erp.sku parent ON parent.id=pk.sku_id
    """ + ("""
    LEFT JOIN (SELECT DISTINCT ON (payload->>'code') payload->>'code' AS code,
               trim(payload->>'name') AS name FROM erp.action WHERE operation='order_category'
               ORDER BY payload->>'code',(payload->>'revision')::int DESC) cl ON cl.code=r.category_code::text
    """ if categories else "")


ORDER_REPORT_SQL = _order_report_source()


def order_dispatch_state(group):
    """Physical movements only. A closed reservation does not establish a sale."""
    remaining = any(x["remaining"] for x in group)
    shipped = any(x["shipped"] for x in group)
    cancelled = any(x["quantity"] > x["remaining"] + x["shipped"] for x in group)
    state = ("부분 출고" if shipped else "접수") if remaining else ("출고 종료" if shipped else "취소")
    if cancelled and (remaining or shipped):
        state += " · 취소 포함"
    if any(x["returned"] for x in group):
        state += " · 반품 포함"
    return state


def order_report(db, data):
    start, stop = report_range(data)
    scope = text(data, "scope")
    basis = text(data, "basis")
    display = text(data, "display")
    titles = {"open": "기간 미출고 내역서", "daily": "일일 수주 내역서", "party": "거래처별 수주내역",
              "category": "분류별 수주 내역서 (내부용)",
              "author": "예약 입력자별 수주내역 (내부용)", "mine": "내가 입력한 수주내역 (내부용)"}
    if scope not in titles or basis not in ("created", "due", "last_ship") or display not in ("qty", "hidden"):
        raise Invalid("수주내역 종류와 날짜 기준, 수량 표시를 확인하세요.")
    warehouse = text(data, "warehouse", 40, True)
    party = text(data, "party", 32, True).upper()
    item = text(data, "itemCode", 32, True).upper()
    parent = text(data, "setCode", 32, True).upper()
    order = text(data, "orderNumber", 100, True)
    line = text(data, "orderLine", 64, True)
    category = text(data, "orderCategory", 8, True)
    by_category = scope == "category"
    if category and (not by_category or (category != "none" and not (
            category.isascii() and category.isdigit() and category[0] != "0"))):
        raise Invalid("주문분류를 확인하세요.")
    by_author = scope in ("author", "mine")
    # The handler checks the session actor. Never accept a separate staff ID.
    if data.get("mineOnly", "") not in ("", "1"):
        raise Invalid("예약 입력자 조건을 확인하세요.")
    mine = scope == "mine" or data.get("mineOnly") == "1"
    owner = data.get("actor") if mine else None
    if mine and (type(owner) is not int or not 0 < owner < 2**63):
        raise Invalid("로그인 계정을 확인하세요.")
    # Select physical reservation lines only. Never expand today's recipe or re-open returns.
    date_filter = ("r.created_at >= %s AND r.created_at < %s" if basis == "created"
                   else "r.ship_by >= %s AND r.ship_by < %s")
    period = (start, stop) if basis == "created" else (start.date().isoformat(), stop.date().isoformat())
    if basis == "last_ship":
        # Filter by the most recent shipment overall, before applying the row limit.
        date_filter = """r.id IN (SELECT reservation_id FROM erp.fulfilment WHERE operation='ship'
                         GROUP BY reservation_id HAVING max(moved_on) >= %s AND max(moved_on) < %s)"""
        period = (start.date(), stop.date())
    source = _order_report_source(True) if by_category else ORDER_REPORT_SQL
    category_filter = "AND coalesce(r.category_code::text,'none')=%s" if category else ""
    category_params = (category,) if category else ()
    records = db.execute("WITH selected AS (" + source + f"""
        WHERE {date_filter} AND (%s OR r.remaining>0)
          AND (%s::bigint IS NULL OR r.reserved_by=%s)
          AND (%s='' OR k.warehouse=%s) AND (%s='' OR p.code=%s)
          AND (%s='' OR s.code=%s) AND (%s='' OR parent.code=%s)
          AND (%s='' OR r.balju_order=%s) AND (%s='' OR COALESCE(NULLIF(r.component_line,''),r.line_ref)=%s)
          {category_filter}
        LIMIT 2001
        ), shipments AS (
            SELECT f.reservation_id, max(f.moved_on) AS last_shipped
            FROM erp.fulfilment f JOIN selected s ON s.id=f.reservation_id
            WHERE f.operation='ship'
            GROUP BY f.reservation_id
        )
        SELECT s.*, h.last_shipped FROM selected s
        LEFT JOIN shipments h ON h.reservation_id=s.id""", (*period, scope != "open", owner, owner,
                        warehouse, warehouse, party, party,
                        item, item, parent, parent, order, order, line, line, *category_params)).fetchall()
    if len(records) > 2000:
        raise Invalid("수주내역이 2,000행을 넘습니다. 기간이나 거래처를 좁혀 주세요.")
    headers = ["예약 등록일", "출고요망일", "거래처코드", "거래처명", "주문번호", "주문행", "창고",
               "세트코드", "품목코드", "품목명", "단위", "처리 상태", "최근 출고일"]
    widths = [16, 16, 16, 22, 24, 24, 15, 16, 16, 28, 9, 36, 16]
    if by_category:
        headers.append("주문분류")
        widths.append(24)
    if by_author:
        headers.append("예약 입력자")
        widths.append(23)
    if display == "qty":
        headers += ["예약 원수량", "누적 출고", "취소", "반품", "미출고"]
        widths += [14, 13, 10, 10, 11]
    rows = []
    def sort_key(r):
        day = r["last_shipped"].isoformat() if basis == "last_ship" else (
            r["ship_by"] if basis == "due" else r["created_at"].astimezone(KST).date().isoformat())
        party_key = (r["party"], r["party_code"])
        group = (*party_key, day) if scope == "party" else (day, *party_key)
        if by_category:
            group = (r["category_code"] is None, r["category_code"], *group)
        if by_author:
            group = (r["reserved_by"] is None, r["reserved_by"], *group)
        return group, r["balju_order"] or "", r["component_line"] or r["line_ref"], r["warehouse"], r["code"]

    for r in sorted(records, key=sort_key):
        row = [r["created_at"].astimezone(KST).date().isoformat(), r["ship_by"], r["party_code"], r["party"],
               r["balju_order"] or "", r["component_line"] or r["line_ref"], r["warehouse"], r["parent_code"] or "",
               r["code"], r["name"], r["unit"], order_dispatch_state([r]),
               r["last_shipped"].isoformat() if r["last_shipped"] else ""]
        if by_author:
            row.append(f"#{r['reserved_by']}" if r["reserved_by"] else "미확인")
        if by_category:
            row.append(r["category_name"] or "미지정")
        if display == "qty":
            row += [r["quantity"], r["shipped"], r["quantity"] - r["shipped"] - r["remaining"],
                    r["returned"], r["remaining"]]
        rows.append(row)
    criteria = [scope, basis, period, warehouse, party, item, parent, order, line, owner, category]
    revision = hashlib.sha256(json.dumps([criteria, headers, rows], default=str).encode()).hexdigest()
    if data["op"] == "order_xlsx":
        if not rows or data.get("revision") != revision:
            raise Invalid("조회 결과가 없거나 변경되었습니다. 다시 조회하세요.")
        return movement_sheet(titles[scope], headers, widths, rows)
    return {"title": titles[scope], "headers": headers, "rows": rows, "revision": revision,
            "parties": len({row[2] for row in rows}), "lines": len({(row[2], row[5]) for row in rows})}


def related_order_rows(db, selected, scope):
    """Find the original set children even if the recipe has changed since reservation."""
    anchor = get(db, f"SELECT party_id,balju_order,component_id FROM ({ORDER_ROWS_SQL}) r WHERE id=%s", (None,selected))
    if scope == "source" and not anchor["balju_order"]:
        raise Invalid("발주모아 주문번호가 있는 예약만 묶어서 출력할 수 있습니다.")
    # Never infer related orders from names, dates, or a common line prefix.
    predicate = "r.balju_order=%s" if scope == "source" else "coalesce(r.component_id,r.id)=%s"
    key = anchor["balju_order"] if scope == "source" else anchor["component_id"] or selected
    records = db.execute(ORDER_REPORT_SQL + f"""
        WHERE r.party_id=%s AND {predicate}
        ORDER BY coalesce(r.component_line,r.line_ref),s.code,r.id LIMIT 2001""",
        (anchor["party_id"], key)).fetchall()
    if not records or len(records) > 2000:
        raise Invalid("주문은 1~2,000행까지 조회할 수 있습니다. 선택한 주문행을 확인하세요.")
    return records


def order_history(db, data, *, finance=False):
    selected = ident(data, "order")
    orders = related_order_rows(db, selected, "line")
    first = orders[0]
    anchor = first["component_id"] or selected
    line = first["component_line"] or first["line_ref"]
    items = {r["id"]: r for r in orders}
    events, physical, assigned = [], {}, {}
    labels = {"reserve": "예약", "ship": "출고 확정", "cancel": "예약 취소", "return": "반품 입고"}
    moves = db.execute("""SELECT a.created_at,a.operation,m.action_id,m.reservation_id,m.quantity,m.delta,
                m.hold_id,coalesce(parent.payload->>'shipBy',a.payload->>'shipBy','') AS initial_due,
                coalesce(parent.created_at,a.created_at) AS reserved_at,coalesce(parent.actor,a.actor) AS reserved_by,
                coalesce(parent.payload,a.payload)->>'orderMemo' <> '' AS initial_memo
        FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id
        LEFT JOIN erp.action parent ON parent.id=%s AND parent.operation='reserve_components'
        WHERE m.reservation_id=ANY(%s::uuid[]) AND a.operation IN ('reserve','ship','cancel','return')
        ORDER BY a.created_at,m.action_id""", (anchor,list(items))).fetchall()
    for m in moves:
        r = items[m["reservation_id"]]
        op = m["operation"]
        detail = ""
        if op == "reserve":
            detail = ("홀딩 전환 · " if m["hold_id"] else "") + "출고요망일 " + (m["initial_due"] or "미지정")
        elif op == "return":
            detail = "입고 시 검수 대기"
        event = dict(at=m["created_at"], kind=op, label=labels[op], code=r["code"], name=r["name"],
                     quantity=m["quantity"], unit=r["unit"], delta=m["delta"], detail=detail)
        events.append(event)
        if op in ("ship","return"):
            physical[m["action_id"]] = event
    # One shared event stream per kit. Never include the memo text in printable history.
    original = next((m for m in moves if m["operation"]=="reserve"),None)
    has_memo = bool(original and original["initial_memo"])
    if has_memo:
        events.append(dict(at=original["reserved_at"],kind="memo",label="수주 비고 등록",
                           detail=f"처리자 #{original['reserved_by']}"))
    for change in db.execute("""SELECT created_at,actor,payload->>'orderMemo' <> '' AS present
        FROM erp.action WHERE operation='order_memo' AND payload->>'anchor'=%s
        ORDER BY created_at,id""", (str(anchor),)):
        action = "삭제" if not change["present"] else "수정" if has_memo else "등록"
        events.append(dict(at=change["created_at"],kind="memo",label="수주 비고 "+action,
                           detail=f"처리자 #{change['actor']}"))
        has_memo = change["present"]
    # Resolve the version selected at assignment time, not the current name or private memo.
    previous = None
    for change in db.execute("""SELECT a.created_at,a.actor,a.payload->>'code' AS code,
                trim(c.payload->>'name') AS name
        FROM erp.action a LEFT JOIN erp.action c ON c.operation='order_category'
            AND c.payload->>'code'=a.payload->>'code'
            AND c.payload->>'revision'=CASE WHEN a.operation='assign_order_category' AND a.payload->>'code' IS NOT NULL
                THEN ((a.payload->>'revision')::int-1)::text END
        WHERE a.operation='assign_order_category' AND a.payload->>'anchor'=%s
        ORDER BY a.created_at,a.id""", (str(anchor),)):
        code = change["code"]
        current = f"{code} · {change['name'] or '이름 미확인'}" if code else None
        action = "해제" if not current else "변경" if previous else "지정"
        detail = f"{previous or '미지정'} → {current or '미지정'} · 처리자 #{change['actor']}"
        events.append(dict(at=change["created_at"],kind="category",label="주문분류 "+action,detail=detail))
        previous = current
    for change in db.execute("""SELECT created_at,payload->>'shipBy' AS due FROM erp.action
        WHERE operation='order_due' AND payload->>'anchor'=%s ORDER BY created_at,id""", (str(anchor),)):
        events.append(dict(at=change["created_at"],kind="due",label="출고요망일 변경",
                           detail=change["due"] or "일정 해제"))

    # Permission is supplied by the HTTP handler, never by a report parameter.
    if finance:
        source_sale = False
        entries = db.execute("""SELECT e.id,e.reference,e.kind,e.trade_date,e.quantity,e.movement_id,e.state,
                       e.reversed_on,a.created_at,d.created_at AS decided,r.created_at AS reversed_at
            FROM erp.ledger_entry e JOIN erp.action a ON a.id=e.id
            LEFT JOIN erp.action d ON d.id=e.decision_id LEFT JOIN erp.action r ON r.id=e.reversal_id
            WHERE e.party_id=%s AND e.kind IN ('sale','sale_return') AND
                (e.movement_id=ANY(%s::uuid[]) OR (e.movement_id IS NULL AND e.kind='sale'
                 AND e.balju_order=%s AND e.balju_line=%s))
            ORDER BY a.created_at,e.serial""", (first["party_id"], list(physical), first["balju_order"], line))
        for e in entries:
            move = physical.get(e["movement_id"])
            if not e["reversed_at"] and e["state"] in ("posted","draft"):
                if move:
                    assigned[e["movement_id"]] = assigned.get(e["movement_id"],0) + e["quantity"]
                else:
                    source_sale = True
            title = "매출" if e["kind"]=="sale" else "반품 감액"
            common = dict(kind="ledger", code=move["code"] if move else "", name=move["name"] if move else "발주모아 원주문",
                          reference=e["reference"], entry=e["id"] if e["state"]!="discarded" else None)
            date = f"거래일 {e['trade_date']}"
            events.append(dict(**common, at=e["created_at"], label=title+" 등록", detail=date))
            if e["decided"]:
                decision = "초안 폐기" if e["state"]=="discarded" else "확정"
                events.append(dict(**common, at=e["decided"], label=title+" "+decision, detail=date))
            if e["reversed_at"]:
                events.append(dict(**common, at=e["reversed_at"], label=title+" 취소", detail=f"취소일 {e['reversed_on']}"))
        for key,event in physical.items():
            free = event["quantity"] - assigned.get(key,0)
            if free and event["kind"]=="ship" and source_sale:
                status = "발주모아 매출 있음 · 연결 확인"
            else:
                status = f"전표 미배정 {free}{event['unit']}" if free else "전표 배정됨"
            event["detail"] = " · ".join(filter(None,[event["detail"],status]))
    return dict(line=line, party=first["party"], partyCode=first["party_code"], warehouse=first["warehouse"],
                parent=first["parent_name"], shipBy=first["ship_by"], finance=finance,
                events=sorted(events,key=lambda e:e["at"]))


def order_slip(db, data):
    """Render only the selected reservation or its exact source order for this party."""
    selected = ident(data, "order")
    scope, mode, display = (text(data, key) for key in ("scope", "mode", "display"))
    if scope not in ("line", "source") or mode not in ("original", "parts") or display not in ("qty", "hidden"):
        raise Invalid("수주서 출력 조건을 확인하세요.")
    records = related_order_rows(db, selected, scope)
    parts = mode == "parts"
    title = "수주서 · 구성품별" if parts else "수주서"
    headers = ["예약 등록일", "출고요망일", "거래처코드", "거래처명", "주문번호", "주문행"]
    widths = [16, 16, 16, 24, 25, 25]
    if parts:
        headers.append("세트코드")
        widths.append(18)
    headers += ["품목코드", "품목명", "단위", "처리 상태"]
    widths += [18, 32, 10, 26]
    if display == "qty":
        headers += ["최초 수량"]
        widths += [13]
        if parts:
            headers += ["누적 출고", "취소", "반품", "미출고"]
            widths += [13, 10, 10, 11]
    groups = {}
    for r in records:
        groups.setdefault(r["id"] if parts else r["component_id"] or r["id"], []).append(r)
    rows = []
    for group in groups.values():
        r = group[0]
        kit = not parts and r["component_id"] is not None
        if kit and (not r["parent_code"] or not r["component_lots"]):
            raise Invalid("원주문의 세트 정보를 확인하세요.")
        state = order_dispatch_state(group)
        row = [r["created_at"].astimezone(KST).date().isoformat(), r["ship_by"] or "미지정", r["party_code"],
               r["party"], r["balju_order"] or "", r["component_line"] or r["line_ref"]]
        if parts:
            row.append(r["parent_code"] or "")
        row += [r["parent_code"] if kit else r["code"], r["parent_name"] if kit else r["name"],
                "세트" if kit else r["unit"], state]
        if display == "qty":
            row.append(r["component_lots"] if kit else r["quantity"])
            if parts:
                row += [r["shipped"], r["quantity"] - r["remaining"] - r["shipped"], r["returned"], r["remaining"]]
        rows.append(row)
    revision = hashlib.sha256(json.dumps([str(selected), scope, title, headers, rows]).encode()).hexdigest()
    if data["op"] == "order_slip_xlsx":
        if not rows or data.get("revision") != revision:
            raise Invalid("수주서 내용이 변경되었습니다. 다시 조회하세요.")
        if "rowOrder" in data:
            positions = data["rowOrder"]
            if (not isinstance(positions, list) or len(positions) != len(rows)
                    or any(type(i) is not int for i in positions)
                    or sorted(positions) != list(range(len(rows)))):
                raise Invalid("수주서 출력 순서를 확인하세요.")
            rows = [rows[i] for i in positions]
        return movement_sheet(title, headers, widths, rows)
    return {"title": title, "headers": headers, "rows": rows, "revision": revision,
            "party": records[0]["party"], "partyCode": records[0]["party_code"], "source": records[0]["balju_order"]}


def movement_report(db, data, *, finance=False):
    start, stop = report_range(data)
    raw_limit = text(data, "rowLimit", 4, True) or "2000"
    if not raw_limit.isascii() or not raw_limit.isdigit() or not 10 <= int(raw_limit) <= 2000:
        raise Invalid("자료수는 10~2,000 사이 정수로 입력하세요.")
    row_limit = int(raw_limit)
    scope = text(data, "scope")
    if scope not in ("all", "in", "out", "losses", "transfer"):
        raise Invalid("입출구분을 선택하세요.")
    warehouse = text(data, "warehouse", 40, True)
    code = text(data, "code", 32, True)
    party = text(data, "party", 32, True)
    note = text(data, "note", 180, True)
    order = text(data, "order", 12, True) or "asc"
    display = text(data, "display", 12, True) or "name"
    priced = order in ("price", "price_desc")
    if priced and not finance:
        raise Invalid("거래단가순은 재무 조회 권한이 필요합니다.")
    sorts = ("asc", "desc", "party", "party_desc", "direction", "out_first", "qty", "qty_desc", "note", "note_desc")
    if (not priced and order not in sorts) or display not in ("name", "alias", "code"):
        raise Invalid("수불 정렬순서와 품목 표시를 확인하세요.")
    # Physical postings only. Never expose financial references or prices to inventory viewers.
    moves = db.execute("""SELECT m.action_id,a.created_at,a.operation,k.warehouse,s.code,s.name,s.unit,
                          CASE WHEN %s THEN (SELECT i.alias FROM erp.item_profile i
                            WHERE i.sku_id=s.id ORDER BY i.revision DESC LIMIT 1) END AS alias,
                          m.delta,m.note,p.code AS party_code,p.name AS party_name
        FROM erp.action a JOIN erp.stock_move m ON m.action_id=a.id
        JOIN erp.stock_key k ON k.id=m.stock_id JOIN erp.sku s ON s.id=k.sku_id
        LEFT JOIN erp.party p ON p.id=m.party_id
        WHERE a.created_at >= %s AND a.created_at < %s AND m.delta <> 0
          AND (%s='' OR k.warehouse=%s) AND (%s='' OR s.code=%s) AND (%s='' OR p.code=%s)
          AND strpos(lower(m.note),lower(%s))>0
          AND CASE %s WHEN 'in' THEN m.delta>0 WHEN 'out' THEN m.delta<0
            WHEN 'losses' THEN a.operation IN ('loss','dispose')
            WHEN 'transfer' THEN a.operation IN ('transfer','transfer_in') ELSE true END
        ORDER BY a.created_at,a.operation,a.id LIMIT 2001""",
        (display == "alias", start, stop, warehouse, warehouse, code, code, party, party, note, scope)).fetchall()
    if len(moves) > 2000:
        raise Invalid("조회 결과가 2,000건을 넘습니다. 기간 또는 품목을 좁혀 주세요.")
    total_count = len(moves)
    # Keep the same most recent movements when changing the presentation order.
    moves = moves[-row_limit:]
    if priced:
        # Only explicit, still effective manual postings have a one-to-one stock unit price.
        # Use a separate lookup so operational reports never query the ledger or multiply rows.
        prices = {r["action_id"]: r["price"] for r in db.execute("""
            SELECT m.action_id,min(e.price) AS price
            FROM erp.stock_move m JOIN erp.action a ON a.id=m.action_id AND a.operation='post'
            JOIN erp.stock_key k ON k.id=m.stock_id
            JOIN erp.ledger_entry e ON e.decision_id=m.action_id AND e.manual_stock_id=m.stock_id
                AND e.sku_id=k.sku_id AND e.party_id=m.party_id AND e.quantity=m.quantity
            WHERE m.action_id=ANY(%s::uuid[]) AND e.state='posted' AND e.reversal_id IS NULL
                AND e.movement_id IS NULL AND e.balju_line IS NULL AND e.balju_link IS NULL
                AND e.kind IN ('purchase','sale','purchase_return','sale_return')
            GROUP BY m.action_id HAVING count(*)=1""", ([r["action_id"] for r in moves],))}
        def price_key(row):
            price = prices.get(row["action_id"])
            if price is None:
                return (True, 0)
            return (False, -price if order == "price_desc" else price)
        moves.sort(key=price_key)
    elif order == "desc":
        moves.reverse()
    elif order in ("party", "party_desc"):
        moves.sort(key=lambda r: ((r["party_name"] or "").casefold(), r["party_code"] or ""), reverse=order=="party_desc")
        moves.sort(key=lambda r: not r["party_name"])
    elif order in ("direction", "out_first"):
        moves.sort(key=lambda r: r["delta"] < 0, reverse=order=="out_first")
    elif order in ("qty", "qty_desc"):
        moves.sort(key=lambda r: abs(r["delta"]), reverse=order=="qty_desc")
    elif order in ("note", "note_desc"):
        moves.sort(key=lambda r: (r["note"] or "").casefold(), reverse=order=="note_desc")
        moves.sort(key=lambda r: not r["note"])
    labels = {"receive": "입고", "ship": "출고", "return": "반품 입고", "loss": "분실", "dispose": "폐기",
              "transfer": "이동 출고", "transfer_in": "이동 입고", "opening_adjust": "기초재고 수정"}
    headers = ["일시 (한국)", "구분", "창고", "품목코드", "품목명", "실물 증감", "단위", "거래처코드", "거래처명", "비고"]
    if display == "alias":
        headers[4] = "품목별칭 (없으면 품목명)"
    rows = [[r["created_at"].astimezone(KST).strftime("%Y-%m-%d %H:%M:%S"),
             labels.get(r["operation"], r["note"]), r["warehouse"], r["code"], r["alias"] or r["name"], r["delta"],
             r["unit"], r["party_code"] or "", r["party_name"] or "", r["note"]] for r in moves]
    if priced:
        headers.append("원전표 단가 (내부용)")
        for row, move in zip(rows, moves):
            row.append(prices.get(move["action_id"], ""))
    if display == "code":
        # Keep the same action order and the same column layout in screen, print and Excel.
        del headers[4]
        for row in rows:
            del row[4]
    revision = hashlib.sha256(json.dumps([order, row_limit, total_count, headers, rows],
                                         ensure_ascii=False).encode()).hexdigest()
    if data["op"] == "movement_xlsx":
        if not rows or data.get("revision") != revision:
            raise Invalid("조회 결과가 없거나 변경되었습니다. 다시 조회하세요.")
        for row in rows:
            row[0] = datetime.fromisoformat(row[0])
        widths = [23, 15, 20, 21, 36, 14, 10, 18, 24, 42]
        if display == "code":
            del widths[4]
        title = "물류거래내역"
        if total_count > row_limit:
            title += f"_최근{row_limit}건"
        if priced:
            title += "_내부용"
            widths.append(22)
        return movement_sheet(title, headers, widths, rows)
    # Distinguish even identical postings in the same second across searches and sort orders.
    return {"headers": headers, "rows": rows, "revision": revision, "total_count": total_count,
            "movement_ids": [str(r["action_id"]) for r in moves]}


def warehouse_report(db, data):
    # This view is explicitly separate from the scheduled all-warehouse workbook.
    named = text(data, "warehouse", 40, optional=True)
    warehouses = [w for w in warehouse_list(db) if w["printable"]]
    order = {w["warehouse"]: i for i, w in enumerate(warehouses)}
    if named and named not in order:
        raise Invalid("출력 대상 창고가 아닙니다. 창고 설정을 확인하세요.")
    state = live(db)
    selected = sorted((r for r in state["stock"] if r["warehouse"] in order and
                       (not named or named == r["warehouse"])), key=lambda r: order[r["warehouse"]])
    keys = {s["id"] for s in selected}
    holds = [h for h in state["holds"] if h["stock_id"] in keys and (h["status"] == "approved" or h["recent"])]
    scope = "창고별 보고서 · " + (named or "출력 지정 창고 전체")
    revision = hashlib.sha256(json.dumps([scope, selected, holds], default=str, sort_keys=True).encode()).hexdigest()
    if data["op"] == "warehouse_xlsx":
        if not selected or data.get("revision") != revision:
            raise Invalid("창고별 자료가 변경되었거나 없습니다. 다시 조회하세요.")
        content = workbook({"stock": selected, "holds": holds, "asOf": state["asOf"]}, scope=scope)
        return content, f"소일브릿지_창고별재고_{datetime.now(KST):%Y%m%d_%H%M}.xlsx"
    return {"stock": selected, "names": list(order), "revision": revision, "asOf": state["asOf"]}


def read(db, data, staff, *, finance=False):
    if data["op"] == "order_history":
        return order_history(db, data, finance=finance)
    if data["op"] == "stock_recalculate":
        return stock_recalculate(db, data)
    if data["op"] in ("warehouse_report", "warehouse_xlsx"):
        return warehouse_report(db, data)
    if data["op"] in ("warehouse_list", "warehouse_contacts"):
        return {"warehouses": warehouse_list(db, contacts=data["op"] == "warehouse_contacts")}
    if data["op"] == "opening_list":
        ids = data.get("ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 100:
            raise Invalid("조회 대상을 1~100건으로 좁혀 주세요.")
        stocks = [ident({"stock": s}, "stock") for s in ids]
        if len(set(stocks)) != len(stocks):
            raise Invalid("조회 대상이 중복되었습니다.")
        if data.get("forPrint") is True:
            balances = opening_balances(db, stocks, for_print=True)
            observed = balances[0]["observed"].astimezone(KST).isoformat()
            printable = {w["warehouse"]: w["printable"] for w in warehouse_list(db)}
            for row in balances:
                row["warehouse_printable"] = printable[row["warehouse"]]
                del row["observed"]
            return {"balances": balances, "observed": observed}
        return {"balances": opening_balances(db, stocks)}
    if data["op"] == "opening_history":
        return opening_history(db, ident(data, "stock"))
    if data["op"] in ("movement_report", "movement_xlsx"):
        return movement_report(db, data, finance=finance)
    if data["op"] in ("order_report", "order_xlsx"):
        return order_report(db, data)
    if data["op"] in ("order_slip_report", "order_slip_xlsx"):
        return order_slip(db, data)
    if data["op"] == "transfer_xlsx":
        return transfer_workbook(db, data)
    if data["op"] == "stock_live":
        return live(db)
    if data["op"] == "stock_reports":
        state = live(db)
        history = db.execute("""SELECT slot, observed_at, summary FROM erp.stock_report
                                ORDER BY slot DESC LIMIT 60""").fetchall()
        return {"current": {"observed_at": state["asOf"], "summary": summary(state)},
                "history": [dict(row, filename=filename(row["slot"])) for row in history],
                "scheduled": os.getenv("WORKHUB_ERP_STOCK_REPORTS") == "1",
                "recipients": recipients(db, staff) if staff is not None else None}
    slot = text(data, "slot", 48)
    if slot == "now":
        state = live(db)
        return workbook(state), filename(datetime.fromisoformat(state["asOf"]))
    try:
        instant = datetime.fromisoformat(slot)
        if instant.tzinfo is None:
            raise ValueError
    except ValueError:
        raise Invalid("정기 보고 시각을 확인하세요.") from None
    row = get(db, "SELECT workbook FROM erp.stock_report WHERE slot=%s", (instant,))
    return bytes(row["workbook"]), filename(instant)


def due_slot(now):
    now = now.astimezone(KST)
    slot = now.replace(minute=0, second=0, microsecond=0)
    if slot.hour in (9, 17) and now - slot < WINDOW:
        return slot


def generate_due(now):
    from psycopg.types.json import Jsonb
    slot = due_slot(now)
    if not slot:
        return False
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        if not db.execute("SELECT pg_try_advisory_xact_lock(14001, 2) AS locked").fetchone()["locked"]:
            return False
        if db.execute("SELECT 1 FROM erp.stock_report WHERE slot=%s", (slot,)).fetchone():
            return False
        state = live(db)
        if due_slot(datetime.fromisoformat(state["asOf"])) != slot:
            return False
        return bool(db.execute("""INSERT INTO erp.stock_report(slot,observed_at,summary,workbook)
            VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
            (slot, state["asOf"], Jsonb(summary(state)), workbook(state, slot))).rowcount)


def start_scheduler():
    def run():
        stop = threading.Event()
        while True:
            try:
                generate_due(datetime.now(KST))
            except Exception as exc:
                logging.error("ERP stock report failed (%s)", type(exc).__name__)
            stop.wait(30)
    threading.Thread(target=run, name="erp-stock-reports", daemon=True).start()
