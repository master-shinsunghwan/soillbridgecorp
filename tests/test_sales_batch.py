from __future__ import annotations

import importlib
import os
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import workhub_sales_batch as batch


def report(kind, value=12000, suffix=""):
    base, title = {
        "seller": ("Sales_Seller", "판매사"),
        "supplier": ("Sales_Suppler", "공급사"),
        "product": ("Good", "상품명"),
    }[kind]
    headers = [title, *batch.COMMON, "손익-마진율"]
    headers.extend(["상품코드"] if kind == "product" else ["판매-판매합계", "판매-공급합계", "손익-판매마진", "손익-배송비"])
    values = {"판매-금액": value, "판매-수량": 3, "손익-판매금액": value, title: "테스트", "상품코드": "A1"}
    row = [str(values.get(h, 0)) for h in headers]
    body = "".join("<tr><td>" + "</td><td>".join(cells) + "</td></tr>" for cells in (headers, row))
    data = ("<!DOCTYPE html><table>" + body + "</table>").encode("cp949")
    return f"Statistics_{base}_2026-12-21{suffix}.xls", data


class SalesBatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, WORKHUB_DATA_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        clock = patch.object(batch, "today", return_value=date(2026, 12, 21))
        clock.start()
        self.addCleanup(clock.stop)
        sys.modules.pop("workhub_delivery_app", None)
        self.app = importlib.import_module("workhub_delivery_app")
        self.app.init_db()
        self.fields = {kind: report(kind) for kind in batch.REPORTS}
        self.fields["report_date"] = "2026-12-18"
        self.user = dict(username="operator", display_name="신성환실장", role="admin")

    def save(self):
        return batch.save(self.app, self.fields, self.user)

    def test_dates_duplicates_and_separate_sales(self):
        app = self.app
        with closing(app.connect_db()) as db, db:
            for source, kind in [("manual", "manual_sale"), ("toss_arrival", "arrival_sale")]:
                fid = db.execute("""INSERT INTO sales_report_uploads
                    (stored_name,original_name,uploaded_at,report_type,source_kind,report_date)
                    VALUES (?,'name','now',?,?,'2026-12-18')""", (source, kind, source)).lastrowid
                db.execute("""INSERT INTO sales_report_seller_rows
                    (period,report_date,file_id,seller_name) VALUES ('2026-12','2026-12-18',?,?)""", (fid, source))
        self.assertEqual(batch.date_options(app)["missing"][0], "2026-12-18")
        self.assertEqual(self.save()["counts"], dict(product=1, seller=1, supplier=1))
        self.assertEqual(batch.date_options(app)["missing"][0], "2026-12-17")
        with self.assertRaisesRegex(ValueError, "덮어쓰지"):
            self.save()
        self.fields["report_date"] = "2026-12-17"
        self.fields.update({kind: report(kind, suffix=" (1)") for kind in batch.REPORTS})
        with self.assertRaisesRegex(ValueError, "이미"):
            self.save()
        with closing(app.connect_db()) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM sales_report_seller_rows").fetchone()[0], 3)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM sales_report_uploads").fetchone()[0], 5)

    def test_roll_back_both_files_and_database(self):
        orig = self.app.save_sales_report_snapshot
        def fault(fid, parsed, **kwargs):
            if parsed["report_type"] == "product":
                raise RuntimeError("injected")
            orig(fid, parsed, **kwargs)

        with patch.object(self.app, "save_sales_report_snapshot", fault), self.assertRaises(RuntimeError):
            self.save()
        self.assertFalse(list(self.app.SALES_REPORT_DIR.iterdir()))
        with closing(self.app.connect_db()) as db:
            for table in ("uploads", "seller_rows", "supplier_rows", "product_rows"):
                self.assertEqual(db.execute(f"SELECT COUNT(*) FROM sales_report_{table}").fetchone()[0], 0)

    def test_refuse_wrong_date_wrong_set_and_partial_set(self):
        for key, value in [("report_date", "2026-12-21"), ("report_date", "2026-12-22"), ("report_date", ""),
                           ("product", None), ("seller", report("seller", value=22000)),
                           ("product", report("supplier")), ("product", report("product", value="bad")),
                           ("supplier", (report("supplier")[0], report("seller")[1]))]:
            with self.subTest(field=key), patch.dict(self.fields, {key: value}), self.assertRaises(ValueError):
                self.save()
        self.assertFalse(self.app.list_sales_report_uploads())

    def test_refuse_other_users_and_missing_permission(self):
        for user in (dict(username="admin", role="admin"), dict(username="신성환 실장", role="user", permissions=[])):
            with self.assertRaises(PermissionError):
                batch.save(self.app, self.fields, user)

    def test_existing_upload_blocks_whole_day(self):
        filename, data = self.fields["supplier"]
        path = Path(os.environ["WORKHUB_DATA_DIR"]) / filename
        path.write_bytes(data)
        self.app.save_sales_report_file(path, filename, report_date_override=self.fields["report_date"])
        with self.assertRaisesRegex(ValueError, "덮어쓰지"):
            self.save()
        self.assertEqual(len(self.app.list_sales_report_uploads()), 1)

    def test_three_legacy_uploads_are_not_reimported_under_another_date(self):
        for kind in batch.REPORTS:
            name, data = self.fields[kind]
            path = Path(os.environ["WORKHUB_DATA_DIR"]) / name
            path.write_bytes(data)
            self.app.save_sales_report_file(path, name, report_date_override="2026-12-17")
        with self.assertRaisesRegex(ValueError, "이미 2026-12-17"):
            self.save()

    def test_background_checks_do_not_keep_session_alive(self):
        app = self.app
        with closing(app.connect_db()) as db:
            name = db.execute("SELECT username FROM users WHERE active=1 LIMIT 1").fetchone()[0]
            token = app.create_login_session(name)
            sql = "SELECT last_seen_at, expires_at FROM login_sessions WHERE token_hash=?"
            args = (app.token_digest(token),)
            original = tuple(db.execute(sql, args).fetchone())
            self.assertIsNotNone(app.current_user_from_token(token, touch=False))
            self.assertEqual(tuple(db.execute(sql, args).fetchone()), original)
            with patch.object(app.time, "time", return_value=original[1] + 1):
                self.assertIsNone(app.current_user_from_token(token, touch=False))


if __name__ == "__main__":
    unittest.main()
