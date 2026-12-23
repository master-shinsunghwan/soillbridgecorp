"""Validate Baljumoa's three daily exports before committing any of them."""
from __future__ import annotations

import hashlib
import re
import secrets
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

MAX_BODY = 30 * 1024 * 1024
REPORTS = {
    "seller": ("Sales_Seller", "판매사"),
    "supplier": ("Sales_Suppl(?:er|ier)", "공급사"),
    "product": ("Good", "상품명"),
}
COMMON = ("판매-수량", "판매-금액", "판매-공급금액", "판매-마진", "CS-금액", "CS-공급금액",
          "CS-마진", "손익-수량 판매사기준", "손익-수량 공급사기준", "손익-판매금액", "손익-공급금액", "손익-마진")
TOTALS = ("quantity", "sales_amount", "supply_amount", "cs_amount", "cs_supply_amount",
          "profit_sales_amount", "profit_supply_amount")
KST = timezone(timedelta(hours=9))


def today():
    return datetime.now(KST).date()


def occupied(db, start, end):
    # Also catch ZIP imports whose individual business days differ from the upload date.
    days = {r[0] for r in db.execute("""
        SELECT report_date FROM sales_report_uploads
        WHERE report_date BETWEEN ? AND ? AND report_type IN ('seller','supplier','product','daily')
          AND COALESCE(source_kind,'') NOT IN ('manual','toss_arrival')
    """, (start, end))}
    for kind in (*REPORTS, "daily"):
        days.update(r[0] for r in db.execute(f"""
            SELECT DISTINCT r.report_date FROM sales_report_{kind}_rows r
            LEFT JOIN sales_report_uploads u ON u.id=r.file_id
            WHERE r.report_date BETWEEN ? AND ? AND COALESCE(u.source_kind,'') NOT IN ('manual','toss_arrival')
        """, (start, end)))
    return days


def date_options(app):
    end = today() - timedelta(days=1)
    start = end - timedelta(days=30)
    holidays = app.company_holiday_dates(start, end)
    with closing(app.connect_db()) as db:
        taken = occupied(db, start.isoformat(), end.isoformat())
    missing = []
    for offset in range(31):
        day = end - timedelta(days=offset)
        key = day.isoformat()
        if day.weekday() < 5 and key not in taken and key not in holidays:
            missing.append(key)
    return {"max_date": end.isoformat(), "missing": missing, "occupied": sorted(taken)}


def read_reports(app, fields, day):
    reports = {}
    stamps = set()
    with TemporaryDirectory() as tmp:
        for kind, (pattern, label) in REPORTS.items():
            item = fields.get(kind)
            if not isinstance(item, tuple) or not item[1]:
                raise ValueError("판매사별·공급사별·상품별 파일이 모두 필요합니다.")
            name, data = item
            match = re.fullmatch(rf"Statistics_{pattern}_(\d{{4}}-\d{{2}}-\d{{2}})(?:\s?\(\d+\))?\.(xlsx?)", name, re.I)
            if not match:
                raise ValueError(f"{label} 파일명을 확인해 주세요.")
            stamps.add(date.fromisoformat(match[1]))
            if match[2].lower() == "xls" and b"</table>" not in data.lower():
                raise ValueError(f"{name}: 내려받기가 완료된 발주모아 매출표가 아닙니다.")
            path = Path(tmp) / name
            path.write_bytes(data)
            headers, rows = app._sales_report_table(path)
            numeric = COMMON + (() if kind == "product" else ("판매-판매합계", "판매-공급합계", "손익-판매마진", "손익-배송비"))
            required = (*numeric, label, "손익-마진율")
            if not rows or any(headers.count(h) != 1 for h in required) or (kind == "product" and "상품코드" not in headers):
                raise ValueError(f"{name}: 매출표 종류, 필수 열 또는 데이터 행을 확인해 주세요.")
            columns = [headers.index(h) for h in numeric]
            for index, row in enumerate(rows, 2):
                if len(row) != len(headers) or any(
                    not re.fullmatch(r"-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?", str(row[i]).strip())
                    for i in columns
                ):
                    raise ValueError(f"{name} {index}행의 수량 또는 금액을 확인해 주세요.")
            parse = getattr(app, f"_parse_{kind}_sales_report")
            parsed = parse(headers, rows, name)
            if len(parsed["rows"]) != len(rows):
                raise ValueError(f"{name}: {label} 누락 행이 있습니다.")
            parsed.update(report_date=day, period=day[:7])
            reports[kind] = (name, data, hashlib.sha256(data.rstrip()).hexdigest(), parsed)

    if len(stamps) != 1:
        raise ValueError("서로 다른 다운로드 날짜의 매출표입니다. 같은 세트로 다시 받아 주세요.")
    for keys, kinds in ((TOTALS, REPORTS), (("sales_total", "supply_total", "profit_shipping", "profit_margin"), ("seller", "supplier"))):
        totals = {tuple(app._sales_row_sum(reports[k][3]["rows"], key) for key in keys) for k in kinds}
        if len(totals) != 1:
            raise ValueError("매출표 간 수량·금액 합계가 다릅니다. 세 파일의 조회일과 집계 기준을 확인해 주세요.")
    return reports


def check_duplicate(app, db, reports):
    # Older manual uploads did not record a fingerprint. Compare only matching sizes.
    matched = {}
    for kind, (_, data, digest, _) in reports.items():
        for row in db.execute("""
            SELECT report_date, stored_name, source_fingerprint FROM sales_report_uploads
            WHERE report_type=? AND (source_fingerprint=? OR
                (COALESCE(source_kind, '') != 'balju_download' AND size BETWEEN ? AND ?))
        """, (kind, digest, len(data.rstrip()), len(data.rstrip()) + 8)):
            if row["source_fingerprint"] != digest:
                path = app.SALES_REPORT_DIR / Path(row["stored_name"]).name
                if not path.is_file() or hashlib.sha256(path.read_bytes().rstrip()).hexdigest() != digest:
                    continue
            matched.setdefault(row["report_date"], set()).add(kind)
    for day, kinds in matched.items():
        if len(kinds) == len(REPORTS):
            raise ValueError(f"이미 {day}에 반영된 매출표 3종입니다.")


def save(app, fields, user):
    if not app.is_sales_automation_operator(user) or not app.user_has_permission(user, "sales_report_manage"):
        raise PermissionError("매출 자동 반영 권한이 없습니다.")
    day = str(fields.get("report_date", ""))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or date.fromisoformat(day) >= today():
        raise ValueError("오늘 이전의 매출일을 확인해 주세요.")
    reports = read_reports(app, fields, day)
    app.SALES_REPORT_DIR.mkdir(parents=True, exist_ok=True)
    uploaded_at = app.now_text()
    created = []
    with closing(app.connect_db()) as db:
        try:
            db.execute("BEGIN IMMEDIATE")
            if day in occupied(db, day, day):
                raise ValueError(f"{day}에 이미 매출표가 있습니다. 기존 자료를 덮어쓰지 않았습니다.")
            check_duplicate(app, db, reports)
            for kind, (name, data, digest, parsed) in reports.items():
                path = app.SALES_REPORT_DIR / f"{secrets.token_hex(12)}_{name}"
                with path.open("xb") as out:
                    created.append(path)
                    out.write(data)
                upload = db.execute("""
                    INSERT INTO sales_report_uploads (stored_name, original_name, size, uploaded_by,
                        uploaded_at, report_type, report_date, period, source_kind, source_fingerprint)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'balju_download', ?)
                """, (path.name, name, len(data), user.get("display_name") or user["username"],
                      uploaded_at, kind, day, day[:7], digest))
                app.save_sales_report_snapshot(upload.lastrowid, parsed, batch_connection=db)
            db.commit()
        except Exception:
            db.rollback()
            for path in created:
                path.unlink(missing_ok=True)
            raise
    return {"report_date": day, "message": f"{day} 매출표 3종을 반영했습니다.",
            "counts": {k: len(item[3]["rows"]) for k, item in reports.items()}}
