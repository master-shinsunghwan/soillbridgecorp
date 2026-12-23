"""Inventory alerts, staff-only report previews and opt-in KST snapshots."""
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


def save(db, uid, data, staff):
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


def workbook(state, slot=None):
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
        ws.append([f"전체 창고   |   {when:%Y-%m-%d %H:%M:%S} 한국 시간 기준"])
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
    sheet(book.active, "전체 재고",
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


def read(db, data, staff):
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
