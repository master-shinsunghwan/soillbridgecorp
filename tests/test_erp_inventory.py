"""Opt-in PostgreSQL integration tests. Each run owns a new disposable database."""
import os
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import workhub_erp as erp

DSN = os.environ.get("WORKHUB_ERP_TEST_DSN")


@unittest.skipUnless(DSN, "Set WORKHUB_ERP_TEST_DSN for an isolated local PostgreSQL instance")
class Inventory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import psycopg
        from psycopg import sql
        from psycopg.conninfo import make_conninfo, conninfo_to_dict
        if conninfo_to_dict(DSN).get("host") != "127.0.0.1":
            raise RuntimeError("Only run with a local test server")
        name = "erp_test_" + uuid4().hex
        admin = psycopg.connect(DSN, autocommit=True)
        cls.addClassCleanup(admin.close)
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        cls.addClassCleanup(admin.execute, sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))
        env = patch.dict(os.environ, WORKHUB_ERP_DSN=make_conninfo(DSN, dbname=name))
        env.start()
        cls.fixture_db = make_conninfo(DSN, dbname=name)
        cls.addClassCleanup(env.stop)
        erp.install()
        erp.install()
        # Use the same limited runtime permissions as the isolated deployment.
        from erp_stage import provision
        runtime = "erp_app_" + uuid4().hex
        password = uuid4().hex
        with erp.connect() as db:
            provision(db, runtime, password)
        def remove_role():
            with psycopg.connect(make_conninfo(DSN, dbname=name)) as owner:
                owner.execute(sql.SQL("DROP OWNED BY {}").format(sql.Identifier(runtime)))
            admin.execute(sql.SQL("DROP ROLE {}").format(sql.Identifier(runtime)))
        cls.addClassCleanup(remove_role)
        os.environ["WORKHUB_ERP_DSN"] = make_conninfo(DSN, dbname=name, user=runtime, password=password)
        erp.preflight()

    def write(self, op, actor=1, **kw):
        with erp.connect() as db:
            return erp.mutate(db, actor, dict({"request": str(uuid4()), "op": op}, **kw))

    def state(self):
        with erp.connect() as db:
            return erp.snapshot(db)

    def setUp(self):
        self.code = uuid4().hex[:10]
        self.write("party", code=self.code, name="다온유통")
        self.write("sku", code=self.code, name="팬 28cm", safety=0, unit="개", warehouse="본창고")
        snap = self.state()
        self.part = str(next(p["id"] for p in snap["parties"] if p["code"] == self.code.upper()))
        self.stock = str(next(p["id"] for p in snap["stock"] if p["code"] == self.code.upper()))
        self.write("receive", stock=self.stock, qty=100, note="기초 입고")

    def quantity(self, actual, held, reserved, available):
        r = next(r for r in self.state()["stock"] if str(r["id"]) == self.stock)
        self.assertEqual((actual, held, reserved, available),
                         (r["actual"], r["held"], r["reserved"], r["available"]))

    def hold(self):
        expiry = (datetime.now(erp.KST) + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
        self.write("hold", stock=self.stock, party=self.part, qty=30, note="행사", expiry=expiry)
        hold = str(self.state()["holds"][0]["id"])
        self.quantity(100, 0, 0, 100)
        with self.assertRaises(erp.Invalid):
            self.write("approve", stock=self.stock, hold=hold)
        self.write("approve", 2, stock=self.stock, hold=hold)
        self.quantity(100, 30, 0, 70)
        return hold

    def reserve(self):
        hold = self.hold()
        self.write("reserve", stock=self.stock, party=self.part, hold=hold, line=self.code, qty=20)
        self.quantity(100, 10, 20, 70)
        return str(self.state()["orders"][0]["id"]), hold

    def test_picker_terms_are_separate_and_rejected_values_leave_no_sku(self):
        code = self.code + "-terms"
        data = dict(skuMode="new", code=code, name="신규", unit="개", warehouse="본창고",
                    safety=0, taxFree=False)
        terms = dict(purchasePrice=2220, purchaseQty=7, salePrice=3330, saleQty=4)
        for bad in [None, {}, dict(terms, saleQty=0), dict(terms, purchaseQty=False),
                    dict(terms, purchasePrice=-1), dict(terms, salePrice=10**12), dict(terms, grade=2)]:
            with self.assertRaises(erp.Invalid):
                self.write("sku", pickerTerms=bad, **data)
        token = str(uuid4())
        self.write("sku", request=token, pickerTerms=terms, **data)
        self.assertTrue(self.write("sku", request=token, pickerTerms=terms, **data)["duplicate"])
        for rights in (["erp_view"], ["erp_view", "erp_finance_view"]):
            with erp.connect() as db:
                rows = erp.snapshot(db, rights)["itemProfiles"]
            profile = next(p for p in rows if p["code"] == code.upper())
            self.assertEqual((profile["quantity"], profile["revision"]), (7, 1))
            if "erp_finance_view" in rights:
                self.assertEqual(profile["purchase_price"], 2220)
                self.assertEqual(profile["grades"][0], {"price": 3330, "qty": 4})
                self.assertEqual(profile["grades"][1:], [{"price": None, "qty": None}]*7)
            else:
                self.assertIsNone(profile["purchase_price"])
                self.assertIsNone(profile["grades"])

    def test_picker_tax_profile_is_atomic_and_idempotent(self):
        code = self.code + "-tax"
        data = dict(skuMode="new", code=code, name="면세 테스트", unit="개", warehouse="본창고", safety=0)
        for value in ("true", 1, None):
            with self.assertRaises(erp.Invalid):
                self.write("sku", taxFree=value, **data)
        token = str(uuid4())
        self.write("sku", request=token, taxFree=True, **data)
        self.assertTrue(self.write("sku", request=token, taxFree=True, **data)["duplicate"])
        with erp.connect() as db:
            rows = erp.snapshot(db, ["erp_view"])["itemProfiles"]
        profiles = [p for p in rows if p["code"] == code.upper()]
        self.assertEqual(len(profiles), 1)
        self.assertTrue(profiles[0]["tax_free"])
        self.assertEqual(profiles[0]["revision"], 1)
        with self.assertRaises(erp.Invalid):
            self.write("sku", taxFree=True, **dict(data, skuMode="warehouse"))

    def test_picker_new_item_never_adds_a_warehouse_to_an_existing_sku(self):
        token = str(uuid4())
        data = dict(skuMode="new", code=self.code+"-new", name="팬 30cm",
                    unit="개", warehouse="본창고", safety=0)
        created = self.write("sku", request=token, **data)
        self.assertTrue(self.write("sku", request=token, **data)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("sku", **dict(data, code=data["code"].upper(), warehouse="추가창고"))
        matches = [r for r in self.state()["stock"] if r["code"] == data["code"].upper()]
        self.assertEqual([str(r["id"]) for r in matches], [created["stock"]])

    def test_sku_copy_and_new_warehouse_are_distinct(self):
        self.reserve()
        new_code = self.code + "-copy"
        new = dict(skuMode="copy", sourceStock=self.stock, oldSafety=0,
                   code=new_code, name="팬 30cm", unit="개", warehouse="본창고", safety=2)
        shared = dict(skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                      code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)
        token = str(uuid4())
        copied = self.write("sku", request=token, **new)["stock"]
        self.assertTrue(self.write("sku", request=token, **new)["duplicate"])
        added = self.write("sku", **shared)["stock"]
        for invalid in [shared, dict(shared, oldSafety=7, warehouse="제3창고"),
                        dict(shared, name="변경", warehouse="제3창고"),
                        dict(shared, skuMode="copy", warehouse="제3창고"),
                        dict(new, warehouse="제3창고"), dict(new, code="  ")]:
            with self.assertRaises(erp.Invalid):
                self.write("sku", **invalid)
        stock = {str(r["id"]): r for r in self.state()["stock"]}
        self.assertEqual(stock[copied]["code"], new_code.upper())
        self.assertEqual(stock[copied]["safety"], 2)
        self.assertEqual(stock[added]["code"], self.code.upper())
        for r in (stock[added], stock[copied]):
            self.assertEqual((r["actual"], r["held"], r["reserved"], r["blocked"]), (0, 0, 0, 0))
        self.quantity(100, 10, 20, 70)
        with erp.connect() as db:
            rows = db.execute("""SELECT sku_id FROM erp.stock_key
                WHERE id IN (%s,%s,%s)""", (self.stock, added, copied)).fetchall()
            self.assertEqual(len({r["sku_id"] for r in rows}), 2)

    def test_copy_recipe_requires_current_version_and_preserves_stock(self):
        params = dict(skuMode="copy", sourceStock=self.stock, oldSafety=0, safety=0,
                      unit="개", warehouse="본창고", name="세트", code=self.code+"K")
        kit = self.write("sku", **params)["stock"]
        parts = [{"stock":self.stock, "qty":3}]
        version = self.write("component_recipe", stock=kit, version="", parts=parts)["version"]
        params.update(sourceStock=kit, code=self.code+"N")
        plain = self.write("sku", **params)["stock"]
        self.assertNotIn(plain, self.state()["componentRecipes"])
        params.update(code=self.code+"C", request=str(uuid4()), copyRecipeVersion=version)
        for change in (dict(copyRecipeVersion=str(uuid4())), dict(unit="박스"), dict(warehouse="제2창고")):
            with self.assertRaises(erp.Invalid):
                self.write("sku", **{**params, **change})
        clone = self.write("sku", **params)["stock"]
        self.assertTrue(self.write("sku", **params)["duplicate"])
        self.write("component_recipe", stock=kit, version=version, parts=[], clear=True)
        self.assertEqual(self.state()["componentRecipes"][clone]["parts"], parts)
        self.quantity(100, 0, 0, 100)

    def test_sku_copy_race_across_warehouses(self):
        gate = threading.Barrier(2)
        code = self.code + "-new"

        def copy(warehouse):
            gate.wait(timeout=10)
            try:
                self.write("sku", skuMode="copy", sourceStock=self.stock, oldSafety=0,
                           code=code, name="팬 30cm", unit="개", warehouse=warehouse, safety=0)
                return True
            except erp.Invalid as exc:
                self.assertIn("이미 등록된 품목코드", str(exc))
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(copy, ["본창고", "제2창고"])), 1)
        self.assertEqual(sum(r["code"] == code.upper() for r in self.state()["stock"]), 1)

    def opening_snapshot(self):
        import workhub_stock
        with erp.connect() as db:
            return workhub_stock.read(db, {"op": "opening_history", "stock": self.stock}, None)

    def opening_request(self, desired):
        balance = self.opening_snapshot()["balance"]
        return dict(stock=self.stock, desired=desired, note="실사 확인", confirmed=True,
                    **{k: balance[k] for k in ("opening", "actual", "revision", "available",
                                               "blocked", "reserved", "held", "safety")})

    def test_warehouse_profiles(self):
        import workhub_stock
        names = ["남부-"+self.code, "북부-"+self.code]
        for name in names:
            self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                       code=self.code, name="팬 28cm", unit="개", warehouse=name, safety=0)

        def view(manager=False):
            with erp.connect() as db:
                result = workhub_stock.read(db, {"op": "warehouse_contacts" if manager else "warehouse_list"}, None)
            return [r for r in result["warehouses"] if r["warehouse"] in names]

        self.assertTrue(all(r["revision"] == 0 and r["printable"] for r in view()))
        data = dict(warehouse=names[0], code=77, sequence=5, revision=0, printable=False,
                    manager="담당자", contact="내선 123")
        for bad in (dict(warehouse="없음"), dict(warehouse=names[0]+" "), dict(code=True),
                    dict(sequence=0), dict(manager="a"*61), dict(printable=1)):
            with self.assertRaises(erp.Invalid):
                self.write("warehouse_profile", **dict(data, **bad))
        uid = str(uuid4())
        self.assertTrue(self.write("warehouse_profile", request=uid, **data)["saved"])
        self.assertTrue(self.write("warehouse_profile", request=uid, **data)["duplicate"])
        private, public = view(True)[0], view()[0]
        self.assertEqual((private["contact"],private["manager"],private["revision"]), ("내선 123","담당자",1))
        self.assertIsNone(public["contact"])
        self.assertIsNone(public["manager"])
        self.assertFalse(public["printable"])

        def report(**fields):
            with erp.connect() as db:
                return workhub_stock.read(db, dict({"op": "warehouse_report"}, **fields), None)

        from io import BytesIO
        from openpyxl import load_workbook
        first = report()
        self.assertNotIn(names[0], first["names"])
        self.assertNotIn("내선 123", str(first))
        with self.assertRaises(erp.Invalid):
            report(warehouse=names[0])
        single = report(warehouse=names[1])
        self.assertEqual([r["warehouse"] for r in single["stock"]], [names[1]])
        raw, _ = report(op="warehouse_xlsx", warehouse=names[1], revision=single["revision"])
        sheet = load_workbook(BytesIO(raw)).active
        self.assertEqual((sheet.title, sheet.max_row, sheet["A5"].value), ("창고별 재고", 5, names[1]))
        self.assertIn(names[1], sheet["A2"].value)
        with self.assertRaises(erp.Invalid):
            report(op="warehouse_xlsx", revision=single["revision"])
        for change in (dict(sequence=6), dict(revision=1,code=42), dict(warehouse=names[1],code=44),
                       dict(warehouse=names[1],sequence=3), dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("warehouse_profile", **dict(data, **change))
        self.write("warehouse_profile", **dict(data, warehouse=names[1], code=44, sequence=3, printable=True))
        self.assertEqual([r["code"] for r in view()], [44,77])
        self.write("warehouse_profile", **dict(data, revision=1, sequence=2, printable=True, contact=""))
        self.assertEqual([r["code"] for r in view()], [77,44])
        self.assertEqual([r["warehouse"] for r in report()["stock"] if r["warehouse"] in names], names)
        with self.assertRaises(erp.Invalid):
            report(op="warehouse_xlsx", revision=first["revision"])
        self.assertEqual(view(True)[0]["contact"], "")
        self.assertNotIn("내선 123", str(self.state()))
        self.quantity(100, 0, 0, 100)

    def test_warehouse_number_race(self):
        gate = threading.Barrier(2)
        names = ["동부-"+self.code, "서부-"+self.code]
        for name in names:
            self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                       code=self.code, name="팬 28cm", unit="개", warehouse=name, safety=0)

        def register(i):
            gate.wait(timeout=10)
            try:
                self.write("warehouse_profile", warehouse=names[i], code=88, sequence=20+i,
                           revision=0, printable=True, manager="", contact="")
                return True
            except erp.Invalid as exc:
                self.assertIn("창고번호", str(exc))
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(register, [0,1])), 1)

    def test_opening_print_scope_follows_latest_product_across_warehouses(self):
        import workhub_stock
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        other = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                           code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)["stock"]
        request = {"op": "opening_list", "ids": [other, self.stock]}
        def read(**options):
            with erp.connect() as db:
                db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                return workhub_stock.read(db, {**request, **options}, None)
        before = read()
        self.assertNotIn("exclude_report", before["balances"][0])
        for rev, excluded in enumerate((False, True, False)):
            if rev:
                self.write("item_profile", sku=sku, revision=rev-1, alias="시험", brand="브랜드",
                           qty=1, price=1057, excludeReport=excluded)
            result = read(forPrint=True)
            self.assertIsNotNone(result["observed"])
            balances = result["balances"]
            self.assertEqual([row.pop("exclude_report") for row in balances], [excluded]*2)
            self.assertEqual([row.pop("warehouse_printable") for row in balances], [True, True])
            self.assertEqual(balances, before["balances"])
            self.assertNotIn("purchase_price", str(result))
            self.assertEqual(read(), before)
        self.write("opening_adjust", **self.opening_request(123))
        self.assertEqual([(r["opening"], r["actual"]) for r in read(forPrint=True)["balances"]],
                         [(0, 0), (23, 123)])
        self.write("warehouse_profile", warehouse="제2창고", code=833, sequence=733, revision=0,
                   printable=False, manager="가상 담당자", contact="비공개 연락처")
        report = read(forPrint=True)
        self.assertEqual([r["warehouse_printable"] for r in report["balances"]], [False, True])
        self.assertNotIn("가상 담당자", str(report))
        self.assertNotIn("비공개 연락처", str(report))

    def test_opening_batch_atomic(self):
        import workhub_stock
        other = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                           code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)["stock"]

        def rows(ids):
            with erp.connect() as db:
                return workhub_stock.read(db, {"op": "opening_list", "ids": ids}, None)["balances"]

        for invalid in ([], [self.stock, self.stock], [self.stock]*101):
            with self.assertRaises(erp.Invalid):
                rows(invalid)
        ids = [other, self.stock]
        before = rows(ids)
        self.assertEqual([b["actual"] for b in before], [0, 100])
        picks = [dict(stock=str(b["id"]), desired=120, **{k: b[k] for k in (
            "revision", "actual", "opening", "available", "blocked", "held", "reserved", "safety")}) for b in before]
        data = dict(note="일괄 검증", confirmed=True, rows=picks)
        for bad in [dict(rows=[]), dict(rows=picks*11), dict(rows=[picks[0]]*2),
                    dict(confirmed=False), dict(note=" "), dict(rows=[picks[0], dict(picks[1], desired=99)])]:
            with self.assertRaises(erp.Invalid):
                self.write("opening_batch", **dict(data, **bad))
            self.assertEqual(rows(ids), before)
        self.write("receive", stock=self.stock, qty=1, note="동시 입고")
        with self.assertRaisesRegex(erp.Invalid, "변경"):
            self.write("opening_batch", **data)
        self.assertEqual(rows(ids)[0], before[0])
        picks[1].update(actual=101, available=101, revision=picks[1]["revision"]+1)
        uid = str(uuid4())
        self.assertEqual(self.write("opening_batch", request=uid, **data)["count"], 2)
        self.assertTrue(self.write("opening_batch", request=uid, **data)["duplicate"])
        self.assertEqual([(b["opening"], b["actual"]) for b in rows(ids)], [(120,120), (19,120)])
        self.assertEqual(self.opening_snapshot()["changes"][0]["note"], "일괄 검증")

    def test_opening_reverse_calculation(self):
        request = self.opening_request(120)
        self.assertEqual(request["opening"], 0)
        for change in [dict(desired=100), dict(desired=99), dict(desired=True), dict(note="  "),
                       dict(confirmed=1), dict(confirmed=False), dict(revision=0), dict(available=90),
                       dict(opening=2), dict(desired=100000000)]:
            with self.subTest(change=change), self.assertRaises(erp.Invalid):
                self.write("opening_adjust", **dict(request, **change))
        uid = str(uuid4())
        response = self.write("opening_adjust", request=uid, **request)
        self.assertEqual((response["opening"], response["actual"]), (20, 120))
        self.assertTrue(self.write("opening_adjust", request=uid, **request)["duplicate"])
        self.write("receive", stock=self.stock, qty=10, note="별도 입고")
        self.write("opening_adjust", actor=2, **self.opening_request(126))
        self.quantity(126, 0, 0, 126)
        result = self.opening_snapshot()
        self.assertEqual(result["balance"]["opening"], 16)
        self.assertEqual([(r["actor"], r["opening"], r["actual"], r["delta"]) for r in result["changes"]],
                         [(2, 20, 130, -4), (1, 0, 100, 20)])
        self.write("reserve", stock=self.stock, party=self.part, line=self.code, qty=120)
        with self.assertRaisesRegex(erp.Invalid, "홀딩"):
            self.write("opening_adjust", **self.opening_request(119))
        self.write("opening_adjust", **self.opening_request(120))
        self.quantity(120, 0, 120, 0)

    def test_opening_history_names_are_scoped_to_visible_adjustments(self):
        import json
        from email.message import Message
        from io import BytesIO
        from unittest.mock import Mock

        staff = [{"id": 1, "name": "가상 <직원>"}, {"id": 2, "name": "일괄 담당"},
                 {"id": 5, "name": "무관한 직원"}]
        full = ["erp_view", "erp_manage", "erp_finance_view"]

        def history(rights, employees=staff):
            body = json.dumps({"op": "opening_history", "actor": 3, "stock": self.stock}).encode()
            handler = Mock(path="/api/erp", headers=Message(), rfile=BytesIO(body))
            handler.headers["Content-Type"] = "application/json"
            handler.headers["X-Workhub-ERP"] = "1"
            handler.headers["Content-Length"] = str(len(body))
            handler.erp_stock_staff.return_value = employees
            erp.handle(handler, {"permissions": rights, "id": 3}, post=True)
            if "erp_view" not in rights:
                self.assertEqual(handler.send_json.call_args.args[1], 403)
                handler.erp_stock_staff.assert_not_called()
                return
            response = json.loads(handler.send_bytes.call_args.args[0])
            self.assertNotIn("무관한 직원", str(response))
            rows = response["changes"]
            if not rows or not set(full).issubset(rights):
                handler.erp_stock_staff.assert_not_called()
                self.assertTrue(all("actorName" not in row for row in rows))
            return rows

        self.assertEqual(history(full), [])
        self.write("opening_adjust", **self.opening_request(120))
        self.write("receive", stock=self.stock, qty=10, note="별도 입고")
        self.write("opening_batch", actor=2, rows=[self.opening_request(126)],
                   note="일괄 조정", confirmed=True)
        before = self.opening_snapshot()
        for omitted in full:
            history([key for key in full if key != omitted])
        rows = history(full)
        self.assertEqual([(r["actor"], r["actorName"], r["opening"], r["actual"], r["delta"])
                          for r in rows], [(2, "일괄 담당", 20, 130, -4), (1, "가상 <직원>", 0, 100, 20)])
        self.assertTrue(all("actorName" not in row for row in history(full, [staff[0], staff[0]])))
        self.assertEqual(self.opening_snapshot(), before)

    def test_opening_adjustment_race(self):
        request = self.opening_request(110)
        gate = threading.Barrier(2)

        def adjust(actor):
            gate.wait(timeout=10)
            try:
                self.write("opening_adjust", actor=actor, **request)
                return True
            except erp.Invalid as exc:
                self.assertIn("변경", str(exc))
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(adjust, [1, 2])), 1)
        self.write("opening_adjust", **self.opening_request(100))
        with self.assertRaisesRegex(erp.Invalid, "변경"):
            self.write("opening_adjust", **request)
        self.quantity(100, 0, 0, 100)

    def test_stock_recalculate(self):
        import workhub_stock
        def report(scope, code=""):
            with erp.connect() as db:
                db.execute("SET TRANSACTION READ ONLY")
                return workhub_stock.read(db, dict(op="stock_recalculate", scope=scope, code=code), None)["rows"]
        code = self.code.upper()
        for bad in (("item",""), ("all",code), ("wrong",""), ("item",str(uuid4())[:30])):
            with self.assertRaises(erp.Invalid):
                report(*bad)
        self.write("opening_adjust", **self.opening_request(120))
        self.write("loss", stock=self.stock, qty=4, note="재계산", confirmed=True,
                   date=datetime.now(erp.KST).date().isoformat(), bucket="available", actual=120, blocked=0, available=120)
        rows = report("item",code)
        self.assertEqual(rows, [r for r in report("all") if r["code"] == code])
        self.assertEqual(len(rows), 1)
        self.assertEqual([rows[0][k] for k in ("opening","incoming","outgoing","calculated","actual","sellable","available")],
                         [20,100,4,116,116,116,116])
        self.quantity(116, 0, 0, 116)

    def test_movement_report(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook

        day = datetime.now(erp.KST).date().isoformat()
        params = {"op": "movement_report", "from": day, "to": day, "code": self.code.upper(), "scope": "all"}

        def report(**values):
            with erp.connect() as db:
                return workhub_stock.read(db, dict(params, **values), None)

        before = report()
        self.assertEqual(len(before["rows"]), 1)
        self.write("loss", stock=self.stock, qty=4, note="=1+2%실사", confirmed=True, date=day,
                   bucket="available", actual=100, blocked=0, available=100)
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx", revision=before["revision"])
        self.assertEqual([r[5] for r in report()["rows"]], [100, -4])
        for order in ("desc", "qty"):
            self.assertEqual([r[5] for r in report(order=order)["rows"]], [-4, 100])
        for order in ("asc", "party", "direction"):
            self.assertEqual([r[5] for r in report(order=order)["rows"]], [100, -4])
        for order in ("out_first", "note"):
            self.assertEqual([r[5] for r in report(order=order)["rows"]], [-4, 100])
        for order in ("qty_desc", "note_desc"):
            self.assertEqual([r[5] for r in report(order=order)["rows"]], [100, -4])
        self.assertEqual(report(display="alias")["rows"], report()["rows"])
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        self.write("item_profile", sku=sku, revision=0, alias="=별칭", brand="", qty=None, price=None)
        alias = report(display="alias", order="qty")
        self.assertEqual([r[4] for r in alias["rows"]], ["=별칭", "=별칭"])
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx", order="qty", revision=alias["revision"])
        raw, _ = report(op="movement_xlsx", order="qty", display="alias", revision=alias["revision"])
        sheet = load_workbook(BytesIO(raw)).active
        self.assertEqual((sheet["E2"].value, sheet["E2"].data_type, sheet["F2"].value), ("=별칭", "s", -4))
        for change in (dict(order="price"), dict(display="private")):
            with self.assertRaises(erp.Invalid):
                report(**change)
        loss = report(scope="losses")
        movement_ids = report()["movement_ids"]
        self.assertEqual(movement_ids, before["movement_ids"] + loss["movement_ids"])
        self.assertEqual(alias["movement_ids"], movement_ids[::-1])
        compact = report(display="code", order="qty")
        self.assertEqual(compact["movement_ids"], alias["movement_ids"])
        self.assertEqual(compact["headers"], alias["headers"][:4] + alias["headers"][5:])
        self.assertEqual(compact["rows"], [row[:4] + row[5:] for row in alias["rows"]])
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx", order="qty", display="code", revision=alias["revision"])
        raw, _ = report(op="movement_xlsx", order="qty", display="code", revision=compact["revision"])
        sheet = load_workbook(BytesIO(raw)).active
        self.assertEqual((sheet.max_column, sheet["D2"].value, sheet["E2"].value), (9, self.code.upper(), -4))
        self.assertEqual((sheet["I2"].data_type, sheet["I2"].value), ("s", "=1+2%실사"))
        self.assertEqual(report(note="%")["movement_ids"], loss["movement_ids"])
        self.assertEqual(report(warehouse="다른창고")["movement_ids"], [])
        self.assertEqual(len(set(movement_ids)), 2)
        self.assertEqual(report(note="%")["rows"], loss["rows"])
        self.assertEqual(report(scope="out")["rows"], loss["rows"])
        self.assertEqual(report(warehouse="다른창고")["rows"], [])
        self.assertEqual(report(party=self.code.upper())["rows"], [])
        for change in [dict(scope="sale"), {"from": "2000-01-01"}, {"to": "2024-02-30"}]:
            with self.assertRaises(erp.Invalid):
                report(**change)
        raw, _ = report(op="movement_xlsx", scope="losses", revision=loss["revision"])
        sheet = load_workbook(BytesIO(raw)).active
        self.assertEqual(sheet["F2"].value, -4)
        self.assertEqual(sheet["J2"].data_type, "s")
        self.assertEqual(sheet["J2"].value, "=1+2%실사")
        self.assertEqual(sheet.max_column, 10)

    def test_write_off(self):
        order, _ = self.reserve()
        self.write("ship", stock=self.stock, order=order, qty=8)
        self.write("return", stock=self.stock, order=order, qty=4, note="파손")
        data = dict(stock=self.stock, date=datetime.now(erp.KST).date().isoformat(),
                    qty=3, note="파손", bucket="blocked", confirmed=True, actual=96, blocked=4, available=70)
        for change in [dict(qty=5), dict(qty=0), dict(confirmed=1), dict(confirmed=False),
                       dict(date="2000-01-01"), dict(note=" "), dict(bucket="held"),
                       dict(actual=95), dict(blocked=3), dict(available=69)]:
            with self.subTest(change=change), self.assertRaises(erp.Invalid):
                self.write("dispose", **dict(data, **change))
        with self.assertRaises(erp.Invalid):
            self.write("loss", **data)
        self.quantity(96, 10, 12, 70)
        uid = str(uuid4())
        self.assertTrue(self.write("dispose", request=uid, **data)["saved"])
        self.assertTrue(self.write("dispose", request=uid, **data)["duplicate"])
        self.quantity(93, 10, 12, 70)
        with self.assertRaises(erp.Invalid):
            self.write("dispose", **data)
        data.update(actual=93, blocked=1, bucket="available", note="분실")
        with self.assertRaises(erp.Invalid):
            self.write("loss", **dict(data, qty=71))
        self.write("loss", **data)
        self.quantity(90, 10, 12, 67)
        moves = {r["operation"]: (r["delta"], r["blocked_delta"], r["note"])
                 for r in self.state()["moves"] if str(r["stock_id"]) == self.stock}
        self.assertEqual(moves["dispose"], (-3, -3, "파손"))
        self.assertEqual(moves["loss"], (-3, 0, "분실"))

    def test_write_off_race(self):
        gate = threading.Barrier(2)

        def apply(op):
            gate.wait(timeout=10)
            try:
                self.write(op, stock=self.stock, date=datetime.now(erp.KST).date().isoformat(),
                           bucket="available", confirmed=True, qty=10, actual=100, blocked=0, available=100, note="실사")
                return True
            except erp.Invalid as exc:
                self.assertIn("재고가 변경", str(exc))
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(apply, ["loss", "dispose"])), 1)
        self.quantity(90, 0, 0, 90)

    def test_order_report(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook

        day = datetime.now(erp.KST).date().isoformat()
        params = {"op":"order_report", "from":day, "to":day, "basis":"created", "scope":"open",
                  "party":self.code, "display":"qty"}
        def report(**kw):
            with erp.connect() as db:
                return workhub_stock.read(db, dict(params, **kw), None)
        for invalid in ({"scope":"all"}, {"basis":"yesterday"}, {"display":"price"},
                        {"from":"2026-02-29"}, {"from":"2026-01-01","to":"2027-01-02"}):
            with self.assertRaises(erp.Invalid):
                report(**invalid)
        ref = "=1+" + self.code
        self.write("reserve", stock=self.stock, party=self.part, line=ref, qty=8, shipBy=day)
        self.write("reserve", stock=self.stock, party=self.part, line=self.code, qty=2)
        original = report()
        self.assertEqual((original["parties"], original["lines"]), (1, 2))
        self.assertEqual(original["headers"][11:13], ["처리 상태", "최근 출고일"])
        self.assertTrue(all(r[11:13] == ["접수", ""] for r in original["rows"]))
        def shipped_day():
            with erp.connect() as db:
                return next(r["last_shipped"] for r in erp.snapshot(db, ["erp_view"])["orders"]
                            if r["line_ref"] == ref)
        self.assertEqual(shipped_day(), "")
        self.assertEqual(report(itemCode=self.code.lower(),orderLine=ref)["lines"],1)
        self.assertEqual(report(orderLine=ref[:-1])["rows"],[])
        self.assertEqual(report(orderNumber="missing")["rows"],[])
        self.assertEqual(report(setCode=self.code)["rows"],[])
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            report(op="order_xlsx", itemCode=self.code, revision=original["revision"])
        self.assertEqual(report(warehouse="외부")["rows"], [])
        self.assertEqual(report(party=self.code+"S")["rows"], [])
        target = dict(order=str(next(o["id"] for o in self.state()["orders"] if o["line_ref"]==ref)),stock=self.stock)
        self.write("ship", qty=4, **target)
        self.write("cancel", qty=1, **target)
        self.write("return", qty=2, note="회수", **target)
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            report(op="order_xlsx", revision=original["revision"])
        due = report(basis="due")
        self.assertEqual(len(due["rows"]),1)
        self.assertEqual(due["rows"][0][-5:],[8,4,1,2,3])
        self.assertEqual(due["rows"][0][11:13], ["부분 출고 · 취소 포함 · 반품 포함", day])
        self.assertEqual(shipped_day(), due["rows"][0][12])
        recent = report(basis="last_ship")
        self.assertEqual(recent["rows"], due["rows"])
        self.assertNotEqual(recent["revision"], due["revision"])
        with self.assertRaises(erp.Invalid):
            report(op="order_xlsx", basis="last_ship", revision=due["revision"])
        self.assertEqual(report(orderLine=self.code)["rows"][0][11:13], ["접수", ""])
        for mode in ("qty","hidden"):
            view = report(basis="due",display=mode)
            body,name = report(basis="due",display=mode,op="order_xlsx",revision=view["revision"])
            sheet = load_workbook(BytesIO(body)).active
            self.assertIn(view["title"],name)
            self.assertEqual(list(next(sheet.values)),view["headers"])
            self.assertEqual(sheet["F2"].data_type,"s")
            self.assertEqual(sheet["F2"].value,ref)
            self.assertEqual(sheet.max_column,18 if mode=="qty" else 13)
            self.assertEqual(sheet["L2"].value, "부분 출고 · 취소 포함 · 반품 포함")
            self.assertEqual(sheet["M2"].value, day)
            self.assertFalse(any("금액" in h or "단가" in h for h in view["headers"]))
        self.write("cancel", qty=3, **target)
        self.assertFalse(report(basis="due")["rows"])
        for scope in ("party","daily"):
            self.assertEqual(report(basis="due",scope=scope)["rows"][0][-5:],[8,4,4,2,0])
            self.assertEqual(report(basis="due",scope=scope,display="hidden")["rows"][0][11:],
                             ["출고 종료 · 취소 포함 · 반품 포함", day])
        self.quantity(98,0,2,94)  # Returned stock stays blocked pending inspection.

    def test_order_report_reservation_actor(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook

        day = datetime.now(erp.KST).date().isoformat()
        params = {"op":"order_report", "from":day, "to":day, "basis":"created",
                  "scope":"author", "party":self.code, "display":"hidden", "actor":2}
        def report(**kw):
            with erp.connect() as db:
                return workhub_stock.order_report(db, dict(params, **kw))

        for actor in (10, 2):
            self.write("reserve", actor=actor, stock=self.stock, party=self.part,
                       line=self.code+str(actor), qty=2)
        orders = self.state()["orders"]
        self.assertTrue(all("reserved_by" not in row for row in orders))
        for viewer in (2, 10, 3, None):
            with erp.connect() as db:
                rows = erp.snapshot(db, ["erp_view"], viewer=viewer)["orders"]
            self.assertTrue(all("reserved_by" not in row for row in rows))
            mine = [r["line_ref"] for r in rows if r["reserved_by_me"] and str(r["party_id"])==self.part]
            self.assertEqual(mine, [self.code+str(viewer)] if viewer in (2,10) else [])
        target = next(row for row in orders if row["line_ref"]==self.code+"2")
        self.write("ship", actor=10, stock=self.stock, order=str(target["id"]), qty=1)
        view = report()
        self.assertEqual(view["headers"][-1], "예약 입력자")
        self.assertEqual([r[-1] for r in view["rows"]], ["#2", "#10"])
        self.assertEqual(view["rows"][0][11], "부분 출고")
        self.assertEqual(report(scope="mine")["rows"], view["rows"][:1])
        self.assertEqual(report(scope="mine",actor=10)["rows"], view["rows"][1:])
        self.assertFalse(report(scope="mine",actor=3)["rows"])
        for scope in ("open", "category", "daily", "party"):
            filtered = report(scope=scope, mineOnly="1")
            self.assertEqual([r[5] for r in filtered["rows"]], [self.code+"2"])
            self.assertNotIn("예약 입력자", filtered["headers"])
            with self.assertRaises(erp.Invalid):
                report(scope=scope, mineOnly="1", actor=None)
        with self.assertRaises(erp.Invalid):
            report(scope="open", mineOnly="10")
        for invalid in (None, 0, -1, True, "2", 2**63):
            with self.assertRaises(erp.Invalid):
                report(scope="mine",actor=invalid)
        for scope in ("open","party","daily"):
            regular = report(scope=scope)
            self.assertEqual(len(regular["rows"]), 2)
            self.assertNotIn("예약 입력자", regular["headers"])
        with self.assertRaises(erp.Invalid):
            report(op="order_xlsx",scope="mine",revision=view["revision"])
        body, name = report(op="order_xlsx",revision=view["revision"])
        self.assertIn("내부용", name)
        ws = load_workbook(BytesIO(body)).active
        self.assertEqual([ws["N2"].value,ws["N3"].value], ["#2","#10"])

    def test_order_history(self):
        import workhub_stock
        order, _ = self.reserve()
        def history(finance=False, **params):
            with erp.connect() as db:
                data = dict(op="order_history", order=order, finance=True, permissions=["erp_finance_view"])
                return workhub_stock.read(db, dict(data,**params), None, finance=finance)

        self.assertIn("홀딩 전환",history()["events"][0]["detail"])
        with self.assertRaises(erp.Invalid):
            history(order=str(uuid4()))
        self.write("order_due",order=order,anchor=order,version="",shipBy="2027-02-09")
        ship = str(uuid4())
        self.write("ship",order=order,stock=self.stock,qty=12,request=ship)
        self.write("cancel",order=order,stock=self.stock,qty=8)
        self.write("return",order=order,stock=self.stock,qty=3,note="회수")
        with erp.connect() as db:
            m = db.execute("SELECT * FROM erp.fulfilment WHERE action_id=%s",(ship,)).fetchone()
        src = dict(movement=ship, sku=str(m["sku_id"]), date=str(m["moved_on"]))
        draft = self.entry("sale",False,**src)
        self.assertEqual(history(True)["events"][-1]["label"],"매출 등록")
        self.write("discard",entry=draft)
        sale = self.entry("sale",**src)
        stock = history()
        self.assertFalse(stock["finance"])
        self.assertEqual([e["kind"] for e in stock["events"]],["reserve","due","ship","cancel","return"])
        self.assertEqual([e.get("delta") for e in stock["events"]],[0,None,-12,0,3])
        self.assertNotIn("전표",str(stock))
        self.assertNotIn("reference",str(stock))
        posted = history(True)
        self.assertEqual(posted["shipBy"],"2027-02-09")
        self.assertEqual(posted["events"][2]["detail"],"전표 배정됨")
        self.assertIn("미배정 3개",posted["events"][4]["detail"])
        self.assertEqual([e["label"] for e in posted["events"][-4:]],["매출 등록","매출 초안 폐기","매출 등록","매출 확정"])
        self.assertIsNone(posted["events"][-3]["entry"])
        self.write("reverse",entry=sale,date=src["date"],reason="정정")
        reversed_history = history(True)
        self.assertEqual(reversed_history["events"][-1]["label"],"매출 취소")
        self.assertIn("미배정 12개",reversed_history["events"][2]["detail"])
        self.assertEqual(stock,history())

    def test_initial_order_category_retire_race(self):
        with erp.connect() as db:
            code = erp.snapshot(db, ["erp_view", "erp_manage"])["orderCategories"]["nextCode"]
        self.write("order_category", code=code, revision=0, name=self.code, memo="", retire=False)
        gate = threading.Barrier(2)

        def compete(reserving):
            gate.wait(timeout=10)
            try:
                if reserving:
                    self.write("reserve", stock=self.stock, party=self.part, line=self.code,
                               qty=1, note="신규", initialCategory=code, initialRevision=1)
                else:
                    self.write("order_category", code=code, revision=1, name=self.code, memo="", retire=True)
                return True
            except erp.Invalid:
                return False

        with ThreadPoolExecutor(2) as pool:
            reserved, retired = pool.map(compete, (True, False))
        self.assertNotEqual(reserved, retired)
        state = self.state()
        self.assertEqual(any(r["code"] == code for r in state["orderCategories"]["rows"]), reserved)
        self.assertEqual([r["order_category"] for r in state["orders"] if r["line_ref"] == self.code],
                         [code] if reserved else [])
        self.quantity(100, 0, int(reserved), 100-int(reserved))

    def test_initial_order_category(self):
        import workhub_stock
        with erp.connect() as db:
            code = erp.snapshot(db, ["erp_view", "erp_manage"])["orderCategories"]["nextCode"]
        self.write("order_category", code=code, revision=0, name=self.code, memo="내부", retire=False)
        data = dict(stock=self.stock, party=self.part, qty=2, line=self.code, note="수기",
                    initialCategory=code, initialRevision=1)
        for operation in ("reserve", "reserve_components"):
            with self.assertRaisesRegex(erp.Invalid, "수기 예약"), erp.connect() as db:
                erp.mutate(db, 1, dict(data, op=operation, request=str(uuid4())), source_order="MOA-1")
        for bad in (dict(initialCategory=True), dict(initialRevision=0), dict(initialCategory=None)):
            with self.assertRaises(erp.Invalid):
                self.write("reserve", **dict(data, **bad))
        self.quantity(100,0,0,100)
        key = str(uuid4())
        self.write("reserve", request=key, **data)
        self.write("order_category", code=code, revision=1, name=self.code+"-new", memo="", retire=False)
        with self.assertRaisesRegex(erp.Invalid, "주문분류 목록"):
            self.write("reserve", **dict(data, line=self.code+"-stale"))
        self.assertTrue(self.write("reserve", request=key, **data)["duplicate"])
        self.quantity(100,0,2,98)
        row = next(r for r in self.state()["orders"] if r["line_ref"] == self.code)
        self.assertEqual(row["order_category"], code)
        with erp.connect() as db:
            events = workhub_stock.order_history(db, dict(order=str(row["id"])))["events"]
            self.assertEqual([e["label"] for e in events if e["kind"]=="category"], ["주문분류 지정"])

    def test_assign_order_category(self):
        with erp.connect() as db:
            code = erp.snapshot(db, ["erp_view", "erp_manage"])["orderCategories"]["nextCode"]
        self.write("order_category", code=code, revision=0, name=self.code, memo="", retire=False)
        self.write("reserve", stock=self.stock, party=self.part, qty=2, line=self.code, note="예약")
        def read():
            return next(r for r in self.state()["orders"] if r["line_ref"] == self.code)
        order, request = str(read()["id"]), str(uuid4())
        data = dict(order=order, anchor=order, version="", code=code, revision=1)
        for change in (dict(anchor=str(uuid4())), dict(code=True), dict(revision=2), dict(code=code+1)):
            with self.assertRaises(erp.Invalid):
                self.write("assign_order_category", **dict(data, **change))
        self.write("assign_order_category", request=request, **data)
        self.assertTrue(self.write("assign_order_category", request=request, **data)["duplicate"])
        self.assertEqual(read()["order_category"], code)
        retire = dict(code=code, revision=1, name=self.code, memo="", retire=True)
        with self.assertRaisesRegex(erp.Invalid, "사용 중인 주문분류"):
            self.write("order_category", **retire)
        import workhub_stock
        day = datetime.now(erp.KST).date().isoformat()
        params = {"op":"order_report", "from":day, "to":day, "basis":"created", "scope":"category",
                  "party":self.code, "display":"qty", "orderCategory":str(code)}
        with erp.connect() as db:
            report = workhub_stock.order_report(db, params)
            self.assertEqual(report["rows"][0][report["headers"].index("주문분류")], self.code)
            self.assertFalse(workhub_stock.order_report(db, dict(params, orderCategory="none"))["rows"])
        clear = dict(data, code=None, clear=True)
        with self.assertRaises(erp.Invalid):
            self.write("assign_order_category", **clear)
        self.write("assign_order_category", **dict(clear, version=request))
        self.assertIsNone(read()["order_category"])
        with erp.connect() as db, self.assertRaises(erp.Invalid):
            workhub_stock.order_report(db, dict(params, op="order_xlsx", revision=report["revision"]))
        self.assertEqual(read()["remaining"], 2)
        with erp.connect() as db:
            history = workhub_stock.order_history(db, dict(order=order))
            events = [e for e in history["events"] if e["kind"] == "category"]
            self.assertEqual([e["label"] for e in events], ["주문분류 지정", "주문분류 해제"])
            self.assertIn(self.code, events[1]["detail"])
        self.write("order_category", **retire)
        with self.assertRaisesRegex(erp.Invalid, "주문분류 목록"):
            self.write("assign_order_category", **dict(data, version=str(read()["category_version"])))

    def test_internal_order_memo(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook
        data = dict(stock=self.stock,party=self.part,qty=2,line=self.code,note="수불 기록")
        for bad in (None, 3, "가"*181, "a\tb", "x\r\n", "\x7f"):
            with self.assertRaisesRegex(erp.Invalid, "수주 비고"):
                self.write("reserve", **data, orderMemo=bad)
        memo = "내부전용\n둘째 줄"
        key = str(uuid4())
        self.write("reserve", request=key, **data, orderMemo=memo)
        self.assertTrue(self.write("reserve", request=key, **data, orderMemo=memo)["duplicate"])
        row = next(r for r in self.state()["orders"] if r["line_ref"] == self.code)
        self.assertEqual(row["order_memo"], memo)
        order = str(row["id"])
        edit = dict(order=order, anchor=order, version="", orderMemo="내부전용 수정\n<확인>")
        update = str(uuid4())
        for bad in [dict(edit, anchor=str(uuid4())), dict(edit, orderMemo=memo), dict(edit, orderMemo="\t")]:
            with self.assertRaises(erp.Invalid):
                self.write("order_memo", **bad)
        self.write("order_memo", request=update, **edit)
        self.assertTrue(self.write("order_memo", request=update, **edit)["duplicate"])
        def current():
            return next(o for o in self.state()["orders"] if str(o["id"])==order)
        self.assertEqual(current()["order_memo"], edit["orderMemo"])
        self.assertEqual(str(current()["memo_version"]),update)
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            self.write("order_memo", **dict(edit, orderMemo="이전 화면"))
        clear = dict(edit, version=update, orderMemo="")
        with self.assertRaisesRegex(erp.Invalid,"삭제"):
            self.write("order_memo", **clear)
        q = dict(order=str(row["id"]),scope="line",mode="original",display="qty")
        with erp.connect() as db:
            view = workhub_stock.read(db,dict(q,op="order_slip_report"),None)
            self.assertNotIn("내부전용",str(view))
            body,_ = workhub_stock.read(db,dict(q,op="order_slip_xlsx",revision=view["revision"]),None)
        self.assertNotIn("내부전용",str(list(load_workbook(BytesIO(body)).active.values)))
        self.write("order_memo",clear=True,**clear)
        self.assertEqual(current()["order_memo"],"")
        with erp.connect() as db:
            timeline = workhub_stock.order_history(db,dict(order=order))
        changes = [e for e in timeline["events"] if e["kind"]=="memo"]
        self.assertEqual([e["label"] for e in changes],["수주 비고 등록","수주 비고 수정","수주 비고 삭제"])
        self.assertTrue(all(e["at"] and e["detail"]=="처리자 #1" for e in changes))
        self.assertNotIn("내부전용",str(timeline))
        self.quantity(100,0,2,98)
        self.write("ship",order=order,stock=self.stock,qty=2)
        with self.assertRaisesRegex(erp.Invalid,"미출고"):
            self.write("order_memo", **dict(edit,version=str(current()["memo_version"])))

    def test_order_slip(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook

        source = "SO-" + self.code
        self.write("party", code=self.code+"B", name="다온유통", tradeSide="sale")
        other = str(next(p["id"] for p in self.state()["parties"] if p["code"]==self.code.upper()+"B"))
        for suffix,party,origin in (("1",self.part,source), ("2",self.part,source), ("3",other,source),
                                    ("4",self.part,None), ("5",self.part,source+"0")):
            with erp.connect() as db:
                erp.mutate(db,1,dict(op="reserve",request=str(uuid4()),stock=self.stock,
                    line=self.code+suffix,party=party,qty=6),source_order=origin)
        orders = {o["line_ref"][-1]: str(o["id"]) for o in self.state()["orders"] if o["line_ref"].startswith(self.code)}
        with self.assertRaisesRegex(erp.Invalid,"직접 예약"):
            self.write("order_memo",order=orders["1"],anchor=orders["1"],version="",orderMemo="외부주문")
        def report(**kw):
            q = dict(op="order_slip_report",order=orders["1"],scope="line",mode="original",display="qty")
            with erp.connect() as db:
                return workhub_stock.read(db,dict(q,**kw),None)
        first = report()
        self.assertEqual(first["rows"][0][-2:],["접수",6])
        self.assertEqual([r[5] for r in report(scope="source")["rows"]],[self.code+"1",self.code+"2"])
        self.assertEqual(len(report(order=orders["4"])["rows"]),1)
        for bad in (dict(scope="source",order=orders["4"]),dict(mode="amount"),dict(order=str(uuid4())),
                    dict(display="price"),dict(scope="all")):
            with self.assertRaises(erp.Invalid):
                report(**bad)
        target = dict(order=orders["1"],stock=self.stock)
        self.write("ship",**target,qty=3)
        self.write("cancel",**target,qty=2)
        self.write("return",**target,qty=1,note="반품")
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            report(op="order_slip_xlsx",revision=first["revision"])
        self.assertEqual(report(mode="parts")["rows"][0][-5:],[6,3,2,1,1])
        view = report(mode="parts",display="hidden")
        self.assertEqual(view["rows"][0][-1],"부분 출고 · 취소 포함 · 반품 포함")
        body,name = report(mode="parts",display="hidden",op="order_slip_xlsx",revision=view["revision"])
        sheet = load_workbook(BytesIO(body)).active
        self.assertIn("수주서",name)
        self.assertEqual(sheet.max_column,11)
        self.assertFalse(any(isinstance(c.value,int) for row in sheet for c in row))
        source = report(scope="source")
        export = dict(scope="source",op="order_slip_xlsx",revision=source["revision"])
        for bad in (None, "10", [1], [0,0], [0,2], [-1,0], [False,1], [0,1.0]):
            with self.assertRaisesRegex(erp.Invalid,"순서"):
                report(**export,rowOrder=bad)
        body,_ = report(**export,rowOrder=[1,0])
        sheet = load_workbook(BytesIO(body)).active
        self.assertEqual([sheet["F2"].value,sheet["F3"].value],[self.code+"2",self.code+"1"])
        self.assertEqual(source,report(scope="source"))
        self.assertFalse(any("금액" in h or "단가" in h for h in view["headers"]))
        self.quantity(98,0,25,72)

    def test_requested_shipping_date(self):
        line = dict(stock=self.stock,party=self.part,line=self.code,qty=4)
        for bad in ("2026-02-29","2026-2-02","2025-02-31",False,None):
            with self.assertRaisesRegex(erp.Invalid,"출고요망일"):
                self.write("reserve",shipBy=bad,**line)
        self.write("reserve",shipBy="2028-02-29",**line)
        def current():
            return next(o for o in self.state()["orders"] if o["line_ref"]==self.code)
        order = str(current()["id"])
        self.assertEqual(current()["ship_by"],"2028-02-29")
        data = dict(order=order,anchor=order,version="",shipBy="2028-03-02")
        key = str(uuid4())
        self.write("order_due",request=key,**data)
        self.assertTrue(self.write("order_due",request=key,**data)["duplicate"])
        self.assertEqual(current()["ship_by"],"2028-03-02")
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            self.write("order_due",**dict(data,shipBy="2028-03-03"))
        data.update(version=key,shipBy="")
        with self.assertRaisesRegex(erp.Invalid,"해제"):
            self.write("order_due",**data)
        self.write("order_due",clear=True,**data)
        self.assertEqual(current()["ship_by"],"")
        self.quantity(100,0,4,96)
        self.write("ship",order=order,stock=self.stock,qty=4)
        with self.assertRaisesRegex(erp.Invalid,"미출고"):
            self.write("order_due",**dict(data,version=str(current()["due_version"]),shipBy="2029-09-12"))

    def test_order_composition_is_all_or_nothing(self):
        from workhub_stock import verified_order_parts
        parts=[{"stock":"pan","qty":2},{"stock":"lid","qty":1}]
        row=dict(component_line="UID",component_lots=3,component_parent="set",party_id="seller",
                 balju_order="O1",stock_id="pan",quantity=6,line_ref="UID")
        other=dict(row,stock_id="lid",quantity=3,line_ref="UID#2")
        self.assertEqual(verified_order_parts([other,row],parts,"seller"),{"pan":2,"lid":1})
        for changed in (dict(quantity=6),dict(stock_id="pan"),dict(party_id="buyer"),
                        dict(component_lots=2),dict(line_ref="UID"),dict(balju_order="O2")):
            self.assertFalse(verified_order_parts([row,dict(other,**changed)],parts,"seller"))
        for rows,recipe in (([row],parts),([row,other],[]),([row,other],[*parts,parts[0]]),
                            ([row,other],[parts[0],{"stock":"lid","qty":True}])):
            self.assertFalse(verified_order_parts(rows,recipe,"seller"))

    def test_group_partial_fulfilment(self):
        self.write("party",code=self.code+"S",name="세트판매",tradeSide="sale")
        party = str(next(p["id"] for p in self.state()["parties"] if p["code"]==(self.code+"S").upper()))
        for suffix in ("K","B"):
            self.write("sku",code=self.code+suffix,name=suffix,unit="개",safety=0,warehouse="본창고")
        keys = {s["code"]:str(s["id"]) for s in self.state()["stock"]}
        parent,other = [keys[self.code.upper()+x] for x in ("K","B")]
        self.write("receive",stock=other,qty=12,note="입고")
        parts = [dict(stock=self.stock,qty=2),dict(stock=other,qty=3)]
        version = self.write("component_recipe",stock=parent,parts=parts,version="")["version"]
        group = str(uuid4())
        self.write("reserve_components",request=group,stock=parent,qty=4,party=party,
                   line=self.code,version=version,confirmed=True,shipBy="2027-01-13",orderMemo="포장\n확인")
        self.write("component_recipe",stock=parent,parts=[],version=version,clear=True)
        def rows():
            return {str(r["stock_id"]):r for r in self.state()["orders"] if str(r["component_id"])==group}
        self.assertEqual({r["order_memo"] for r in rows().values()}, {"포장\n확인"})
        self.assertTrue(all("포장" not in r["component_note"] for r in rows().values()))
        self.assertEqual({k:r["component_per"] for k,r in rows().items()},{self.stock:2,other:3})
        self.assertEqual({r["component_count"] for r in rows().values()},{2})
        self.assertEqual([r["ship_by"] for r in rows().values()],["2027-01-13"]*2)
        edit = dict(order=str(rows()[other]["id"]),anchor=group,version="",shipBy="2027-01-14")
        with self.assertRaises(erp.Invalid):
            self.write("order_due",**dict(edit,anchor=edit["order"]))
        self.write("order_due",**edit)
        self.write("order_memo",order=edit["order"],anchor=group,version="",orderMemo="공통 수정")
        self.assertEqual({r["order_memo"] for r in rows().values()},{"공통 수정"})
        self.assertEqual([r["ship_by"] for r in rows().values()],["2027-01-14"]*2)
        import workhub_stock
        with erp.connect() as db:
            view = workhub_stock.order_report(db, {"op":"order_report","from":"2027-01-14","to":"2027-01-14",
                "basis":"due","party":self.code+"S","scope":"open","display":"qty"})
        self.assertEqual(view["lines"],1)
        self.assertEqual([(r[5],r[7],r[-1]) for r in view["rows"]],[(self.code,self.code.upper()+"K",q) for q in (8,12)])
        with erp.connect() as db:
            filters = dict(op="order_report",basis="due",scope="open",display="qty",party=self.code+"S",
                           to="2027-01-14",orderLine=self.code,setCode=self.code+"K",**{"from":"2027-01-14"})
            self.assertEqual(workhub_stock.order_report(db,filters)["rows"],view["rows"])
            part = workhub_stock.order_report(db,dict(filters,itemCode=self.code))
            self.assertEqual([r[-1] for r in part["rows"]],[8])
            self.assertEqual(workhub_stock.order_report(db,dict(filters,itemCode=self.code+"K"))["rows"],[])
        with erp.connect() as db:
            q = dict(op="order_slip_report",order=edit["order"],scope="line",mode="original",display="qty")
            slip = workhub_stock.read(db,q,None)
            self.assertEqual(len(slip["rows"]),1)
            self.assertEqual(slip["rows"][0][5:],[self.code,self.code.upper()+"K","K","세트","접수",4])
            pieces = workhub_stock.read(db,dict(q,mode="parts"),None)
            self.assertEqual([r[-1] for r in pieces["rows"]],[8,12])
            timeline = workhub_stock.read(db,dict(op="order_history",order=edit["order"]),None)
            self.assertEqual(timeline["parent"],"K")
            self.assertEqual(sorted(e["quantity"] for e in timeline["events"] if e["kind"]=="reserve"),[8,12])
            self.assertEqual([e["detail"] for e in timeline["events"] if e["kind"]=="due"],["2027-01-14"])
            changes = [e for e in timeline["events"] if e["kind"]=="memo"]
            self.assertEqual([e["label"] for e in changes],["수주 비고 등록","수주 비고 수정"])
            sibling = workhub_stock.order_history(db,dict(order=str(rows()[self.stock]["id"])))
            self.assertEqual(changes,[e for e in sibling["events"] if e["kind"]=="memo"])
            self.assertNotIn("공통 수정",str(timeline))
        def data(action,qty=1):
            return dict(action=action,group=group,qty=qty,version=rows()[other]["component_version"],
                        confirmed=True,note="실물 확인")
        def apply(payload):
            return self.write("fulfil_components",**payload)
        original = data("ship",2)
        for wrong in [dict(original,confirmed=False),dict(original,qty=5),dict(original,action="return")]:
            with self.assertRaises(erp.Invalid):
                apply(wrong)
        with self.assertRaises(erp.Invalid):
            self.write("reserve",stock=self.stock,party=party,line="FAKE",qty=1,componentOrder=group)
        key = str(uuid4())
        self.assertEqual(apply(dict(original,request=key))["count"],2)
        self.assertTrue(apply(dict(original,request=key))["duplicate"])
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            apply(original)
        apply(data("cancel"))
        apply(data("return"))
        self.assertEqual({k:r["component_per"] for k,r in rows().items()},{self.stock:2,other:3})
        with erp.connect() as db:
            orders = workhub_stock.order_report(db,filters)
            self.assertEqual(len(orders["rows"]),2)
            self.assertTrue(all(r[11]=="부분 출고 · 취소 포함 · 반품 포함" and r[12] for r in orders["rows"]))
            mine = workhub_stock.order_report(db,dict(filters,scope="mine",actor=1))
            self.assertEqual(mine["lines"],1)
            self.assertEqual([r[13] for r in mine["rows"]],["#1","#1"])
            self.assertFalse(workhub_stock.order_report(db,dict(filters,scope="mine",actor=2))["rows"])
        self.quantity(98,0,2,94)
        before = data("ship")
        self.write("ship",stock=other,order=str(rows()[other]["id"]),qty=1)
        with self.assertRaisesRegex(erp.Invalid,"변경"):
            apply(before)
        with self.assertRaisesRegex(erp.Invalid,"초과"):
            apply(data("ship"))
        self.quantity(98,0,2,94)
        final = rows()
        self.assertEqual([(final[s]["shipped"],final[s]["remaining"],final[s]["returned"])
                          for s in (self.stock,other)],[(4,2,2),(7,2,3)])

    def test_component_order_and_stock_lifecycle(self):
        self.write("party",code=self.code+"S",name="세트 매출처",tradeSide="sale")
        party = str(next(p["id"] for p in self.state()["parties"] if p["code"]==(self.code+"S").upper()))
        def sku(suffix):
            self.write("sku",code=self.code+suffix,name="구성"+suffix,unit="개",safety=0,warehouse="본창고")
            return str(next(r["id"] for r in self.state()["stock"] if r["code"]==(self.code+suffix).upper()))
        parent, other = sku("P"), sku("C")
        parts = [{"stock":self.stock,"qty":2},{"stock":other,"qty":3}]
        for invalid in ([], [parts[0]]*2, [{"stock":parent,"qty":1}], [{"stock":other,"qty":0}]):
            with self.assertRaises(erp.Invalid):
                self.write("component_recipe",stock=parent,parts=invalid,version="")
        version = self.write("component_recipe",stock=parent,parts=parts,version="")["version"]
        self.assertEqual(self.state()["componentRecipes"][parent]["parts"],parts)
        with erp.connect() as db:
            parent_sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s", (parent,)).fetchone()["sku_id"])
        with self.assertRaisesRegex(erp.Invalid, "세트 본품"):
            self.write("draft", kind="sale", party=party, sku=parent_sku, manualStock=parent,
                       date=datetime.now(erp.KST).date().isoformat(), reference=self.code,
                       memo="세트 수기 전표", qty=1, price=1000, tax=0)
        with erp.connect() as db:
            part_sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s", (other,)).fetchone()["sku_id"])
        with self.assertRaisesRegex(erp.Invalid, "세트 본품"):
            self.write("draft", kind="sale", party=party, sku=part_sku, oneVoucher=True,
                       date=datetime.now(erp.KST).date().isoformat(), reference=self.code,
                       memo="일반 품목", qty=1, price=500, tax=0,
                       extraItems=[dict(sku=parent_sku, manualStock=parent, memo="세트", qty=1, price=1000, tax=0)])
        with self.assertRaises(erp.Invalid):
            self.write("component_recipe",stock=other,parts=[parts[0]],version="")
        with self.assertRaises(erp.Invalid):
            self.write("reserve",stock=parent,party=party,line=self.code,qty=2)
        order = dict(stock=parent,party=party,line=self.code,qty=4,version=version,confirmed=True)
        with self.assertRaisesRegex(erp.Invalid,"판매가능"):
            self.write("reserve_components",**order)
        self.quantity(100,0,0,100)
        self.write("receive",stock=other,qty=20,note="기초")
        for changed in [dict(confirmed=False),dict(version=""),dict(party=self.part)]:
            with self.assertRaises(erp.Invalid):
                self.write("reserve_components",**dict(order,**changed))
        key = str(uuid4())
        with erp.connect() as db:
            category = erp.snapshot(db, ["erp_view", "erp_manage"])["orderCategories"]["nextCode"]
        self.write("order_category", code=category, revision=0, name=self.code, memo="", retire=False)
        order.update(initialCategory=category, initialRevision=1)
        with self.assertRaises(erp.Invalid):
            self.write("reserve_components", **dict(order, initialRevision=2))
        self.quantity(100,0,0,100)
        self.assertEqual(self.write("reserve_components",request=key,**order)["count"],2)
        self.assertTrue(self.write("reserve_components",request=key,**order)["duplicate"])
        self.quantity(100,0,8,92)
        state = self.state()
        rows = {r["line_ref"]:r for r in state["orders"] if str(r["party_id"])==party}
        self.assertEqual({r["order_category"] for r in rows.values()}, {category})
        self.assertEqual(len({r["category_version"] for r in rows.values()}), 1)
        self.assertEqual({k:v["remaining"] for k,v in rows.items()},{self.code:8,self.code+"#2":12})
        self.assertFalse(any(str(r["stock_id"])==parent for r in state["moves"]))
        ref = dict(stock=self.stock,order=str(rows[self.code]["id"]))
        self.write("ship",qty=5,**ref)
        self.quantity(95,0,3,92)
        self.write("cancel",qty=3,**ref)
        self.quantity(95,0,0,95)
        self.write("return",qty=2,note="반품",**ref)
        self.quantity(97,0,0,95)
        self.write("component_recipe",stock=parent,version=version,parts=[],clear=True)
        with self.assertRaises(erp.Invalid):
            self.write("reserve_components",**order)

    def test_transfer_pairs_and_stock_limits(self):
        self.reserve()
        target = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                            code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)["stock"]
        other = self.write("sku", skuMode="copy", sourceStock=self.stock, oldSafety=0,
                           code=self.code+"-b", name="팬 30cm", unit="개", warehouse="제2창고", safety=0)["stock"]
        day = datetime.now(erp.KST).date().isoformat()
        data = dict(stock=self.stock, targetStock=target, date=day, qty=70, note="분산 보관")
        for change in [dict(qty=71), dict(qty=0), dict(qty=1.5), dict(targetStock=other),
                       dict(targetStock=self.stock), dict(date=""), dict(date="2000-01-01")]:
            with self.assertRaises(erp.Invalid):
                self.write("transfer", **dict(data, **change))
        self.quantity(100, 10, 20, 70)
        uid = str(uuid4())
        self.assertTrue(self.write("transfer", request=uid, **data)["saved"])
        self.assertTrue(self.write("transfer", request=uid, **data)["duplicate"])
        self.quantity(30, 10, 20, 0)
        snap = self.state()
        self.assertEqual(next(s["actual"] for s in snap["stock"] if str(s["id"]) == target), 70)
        moves = [r for r in snap["moves"] if str(r["stock_id"]) in (self.stock, target)
                 and r["operation"] in ("transfer", "transfer_in")]
        self.assertCountEqual([(str(r["stock_id"]), r["delta"]) for r in moves], [(self.stock, -70), (target, 70)])
        self.assertTrue(all(r["quantity"] == 70 and not r["party_id"] and not r["entry_id"] for r in moves))
        source = next(r for r in moves if r["operation"] == "transfer")
        self.assertEqual(source["transfer_target"], target)
        self.assertEqual(len({r["created_at"] for r in moves}), 1)
        self.assertTrue(all("본창고 → 제2창고" in r["note"] for r in moves))
        with self.assertRaises(erp.Invalid):
            self.write("transfer_in", **data)
        with erp.connect() as db:
            self.assertEqual(db.execute("""SELECT count(*) AS n FROM erp.action
                WHERE operation='transfer_in' AND payload->>'groupRequest'=%s""", (uid,)).fetchone()["n"], 1)

    def test_transfer_access(self):
        from email.message import Message
        from io import BytesIO
        from unittest.mock import Mock
        import json

        for op, role in [("transfer", "erp_view"), ("transfer", "erp_finance_write"),
                         ("loss", "erp_view"), ("dispose", "erp_finance_write"),
                         ("opening_adjust", "erp_view"), ("opening_history", "erp_finance_view"),
                         ("opening_batch", "erp_view"), ("opening_list", "erp_finance_view"),
                         ("warehouse_profile", "erp_view"), ("warehouse_contacts", "erp_view"),
                         ("warehouse_list", "erp_finance_view"),
                         ("item_category", "erp_view"),
                         ("order_category", "erp_view"),
                         ("book_profile", "erp_finance_view"),
                         ("warehouse_report", "erp_finance_view"), ("warehouse_xlsx", "erp_finance_view"),
                         ("movement_report", "erp_finance_view"), ("movement_xlsx", "erp_finance_view"),
                         ("statement_xlsx", "erp_view"), ("statement_xlsx", "erp_finance_view"),
                         ("transfer_xlsx", "erp_finance_view"), ("journal_xlsx", "erp_view"),
                         ("entry_history", "erp_view"), ("discarded_list", "erp_view"),
                         ("party_info", "erp_view"), ("ledger_phones", "erp_view"), ("ledger_addresses", "erp_view"),
                         ("party_profile", "erp_finance_view"),
                         ("copy_party", "erp_finance_view"),
                         ("copy_slips", "erp_finance_view"), ("private_item", "erp_finance_view"),
                         ("private_item", "erp_manage"), ("renew_items", "erp_finance_view"),
                         ("private_book", "erp_manage"), ("private_book", "erp_finance_view"),
                         ("grade_settings", "erp_manage"), ("grade_settings", "erp_finance_write"),
                         ("renew_items", "erp_manage"), ("item_profile", "erp_manage"),
                         ("item_profile", "erp_finance_write")]:
            handler = Mock(path="/api/erp", headers=Message())
            body = json.dumps({"op": op, "actor": 1}).encode()
            handler.headers["Content-Type"] = "application/json"
            handler.headers["X-Workhub-ERP"] = "1"
            handler.headers["Content-Length"] = str(len(body))
            handler.rfile = BytesIO(body)
            with patch.object(erp, "connect") as connection:
                permissions = [role] if op == "journal_xlsx" or op in erp.LEDGER_READ else ["erp_finance_view", role]
                erp.handle(handler, {"permissions": permissions, "id": 1}, post=True)
                connection.assert_not_called()
                self.assertEqual(handler.send_json.call_args.args[1], 403)

    def test_transfer_race(self):
        target = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                            code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)["stock"]
        gate = threading.Barrier(2)

        def move(_):
            gate.wait(timeout=10)
            try:
                self.write("transfer", stock=self.stock, targetStock=target, qty=60, note="보충",
                           date=datetime.now(erp.KST).date().isoformat())
                return True
            except erp.Invalid as exc:
                self.assertIn("판매가능", str(exc))
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(move, [1, 2])), 1)
        self.quantity(40, 0, 0, 40)
        self.assertEqual(next(s["actual"] for s in self.state()["stock"] if str(s["id"]) == target), 60)

    def test_hidden_transfer_display_and_export(self):
        from io import BytesIO
        from openpyxl import load_workbook
        import psycopg
        import workhub_stock
        target = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                            code=self.code, name="팬 28cm", unit="개", warehouse="보조", safety=0)["stock"]
        pair, orphan = str(uuid4()), str(uuid4())
        self.write("transfer", stock=self.stock, targetStock=target, request=pair,
                   date=datetime.now(erp.KST).date().isoformat(), qty=2)
        with psycopg.connect(self.fixture_db) as db:
            db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
                          VALUES (%s,1,'transfer_in','{"groupRequest":"missing"}')""", (orphan,))
            db.execute("""INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
                          VALUES (%s,%s,3,3,'연결 확인')""", (orphan, target))
        moves = [r for r in self.state()["moves"] if str(r["stock_id"]) == target]
        self.assertEqual([str(r["action_id"]) for r in moves if r["unlinked_transfer_in"]], [orphan])
        incoming = next(str(r["action_id"]) for r in moves if r["operation"] == "transfer_in"
                        and str(r["action_id"]) != orphan)
        with erp.connect() as db:
            for hidden, key in [(False, orphan), ("true", orphan), (True, incoming)]:
                with self.assertRaises(erp.Invalid):
                    workhub_stock.transfer_workbook(db, {"ids": [key], "includeHidden": hidden})
            data, _ = workhub_stock.transfer_workbook(db, {"ids": [pair, orphan], "includeHidden": True})
        sheet = load_workbook(BytesIO(data)).active
        self.assertEqual(sheet.max_row, 3)
        self.assertEqual((sheet["B3"].value, sheet["C3"].value, sheet["F3"].value), ("출고 미연결", "보조", 3))
        # The window contains the inbound action but not its valid, older partner.
        earlier = str(uuid4())
        with psycopg.connect(self.fixture_db) as db:
            db.execute("""INSERT INTO erp.action(id,actor,operation,payload)
                VALUES (%s,1,'transfer',jsonb_build_object('targetStock',%s::uuid))""", (earlier, target))
            db.execute("""INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
                VALUES (%s,%s,2,-2,'이전 출고')""", (earlier, self.stock))
            db.execute("""WITH newer AS (
                INSERT INTO erp.action(id,actor,operation,payload)
                SELECT gen_random_uuid(),1,'receive','{}' FROM generate_series(1,500) RETURNING id)
                INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
                SELECT id,%s,1,1,'범위 검사' FROM newer""", (self.stock,))
            db.execute("""WITH arrived AS (
                INSERT INTO erp.action(id,actor,operation,payload,created_at)
                VALUES (gen_random_uuid(),1,'transfer_in',jsonb_build_object('groupRequest',%s::uuid),
                        clock_timestamp()+interval '1 second')
                RETURNING id)
                INSERT INTO erp.stock_move(action_id,stock_id,quantity,delta,note)
                SELECT id,%s,2,2,'이전 출고와 연결' FROM arrived""", (earlier, target))
        window = self.state()["moves"]
        self.assertEqual(len(window), 500)
        self.assertNotIn(earlier, {str(row["action_id"]) for row in window})
        self.assertEqual(window[0]["note"], "이전 출고와 연결")
        self.assertFalse(window[0]["unlinked_transfer_in"])

    def test_transfer_list_export(self):
        from io import BytesIO
        from openpyxl import load_workbook
        import workhub_stock
        target = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                            code=self.code, name="팬 28cm", unit="개", warehouse="=1+1", safety=0)["stock"]
        day = datetime.now(erp.KST).date().isoformat()
        a, b = str(uuid4()), str(uuid4())
        self.write("transfer", stock=self.stock, targetStock=target, request=a, date=day, qty=40)
        self.write("transfer", stock=target, targetStock=self.stock, request=b, date=day, qty=5)
        incoming = next(str(r["action_id"]) for r in self.state()["moves"]
                        if r["operation"] == "transfer_in" and str(r["stock_id"]) == target)
        with erp.connect() as db:
            def export(ids):
                return workhub_stock.read(db, {"op": "transfer_xlsx", "ids": ids}, None)

            for invalid in ([], [a, a], [incoming], [str(uuid4())], [a] * 251):
                with self.assertRaises(erp.Invalid):
                    export(invalid)
            data, filename = export([b, a])
        self.assertIn("창고이동내역", filename)
        sheet = load_workbook(BytesIO(data)).active
        self.assertEqual(sheet.max_row, 3)
        self.assertEqual(sheet["B2"].data_type, "s")
        self.assertEqual(sheet["C3"].value, "=1+1")
        self.assertEqual(sheet["A2"].value.date().isoformat(), day)
        self.assertEqual((sheet["F2"].value, sheet["F3"].value), (5, 40))

    def test_movement_recent_rows(self):
        import workhub_stock
        from io import BytesIO
        from openpyxl import load_workbook
        day = datetime.now(erp.KST).date().isoformat()
        params = dict(op="movement_report", scope="all", code=self.code.upper(), to=day)
        params["from"] = day
        def report(**options):
            with erp.connect() as db:
                return workhub_stock.read(db, params | options, None)

        for limit in ("9","-1","10.0","1e2","2001",True,[]):
            with self.assertRaises(erp.Invalid):
                report(rowLimit=limit)
        for n in range(11):
            self.write("receive", stock=self.stock, qty=11-n, note=f"입고 {n}")
        full = report()
        self.assertEqual(full["total_count"], 12)
        self.assertEqual(full, report(rowLimit="2000"))
        latest = report(rowLimit="10")
        self.assertEqual(latest["total_count"], 12)
        self.assertEqual(latest["movement_ids"],full["movement_ids"][-10:])
        self.assertEqual(report(order="qty",rowLimit="10")["movement_ids"],latest["movement_ids"][::-1])
        self.assertEqual(report(order="desc",rowLimit="10")["rows"],latest["rows"][::-1])
        self.assertEqual(report(scope="out",rowLimit="10")["total_count"],0)
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx",rowLimit="11",revision=latest["revision"])
        raw,name = report(op="movement_xlsx",rowLimit="10",revision=latest["revision"])
        self.assertIn("최근10건",name)
        sheet = load_workbook(BytesIO(raw)).active
        self.assertEqual((sheet.max_column,sheet.max_row),(10,11))
        self.assertEqual([sheet.cell(i,6).value for i in range(2,12)],list(range(10,0,-1)))
        self.quantity(166,0,0,166)

    def test_movement_price_report(self):
        from email.message import Message
        from io import BytesIO
        import json
        from openpyxl import load_workbook
        from unittest.mock import Mock
        import workhub_stock

        day = datetime.now(erp.KST).date().isoformat()
        query = {"op":"movement_report", "actor":1, "from":day, "to":day, "code":self.code.upper(),
                 "scope":"all", "order":"price"}
        def report(finance=True, **options):
            with erp.connect() as db:
                return workhub_stock.read(db, query | options, None, finance=finance)

        # Client flags must not enable ledger access, even on the spreadsheet route.
        for op in ("movement_report", "movement_xlsx"):
            for order in ("price", "price_desc"):
                payload = dict(query, op=op, order=order, finance=True, permissions=["erp_finance_view"])
                handler = Mock(path="/api/erp", headers=Message())
                data = json.dumps(payload).encode()
                handler.headers["Content-Type"] = "application/json"
                handler.headers["X-Workhub-ERP"] = "1"
                handler.headers["Content-Length"] = str(len(data))
                handler.rfile = BytesIO(data)
                with patch.object(erp,"connect") as connection:
                    erp.handle(handler, {"permissions":["erp_view"], "id":1}, post=True)
                    connection.assert_not_called()
                    self.assertEqual(handler.send_json.call_args.args[1], 403)
                with self.assertRaises(erp.Invalid):
                    report(False, op=op, order=order)

        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        parties = {}
        for kind, name in (("purchase","가나다"),("sale","하나")):
            self.write("party", code=self.code+kind, name=name+self.code, tradeSide=kind)
            parties[kind] = str(next(p["id"] for p in self.state()["parties"] if p["name"] == name+self.code))
        def post(kind, qty, price, basis=None, **values):
            key = str(uuid4())
            fields = dict(party=parties[kind.split("_")[0]], sku=sku, kind=kind, date=day,
                          manualStock=self.stock, qty=qty, price=price, tax=0,
                          memo="검증", reference=key, request=key)
            self.write("draft", **(fields | values))
            self.write("post", entry=key, basis=basis, priceChecked="yes")
            return key

        purchase = post("purchase", 5, 700)
        sale = post("sale", 4, 1200)
        returned = post("sale_return", 1, 1200, target=sale)
        post("purchase", 1, 3000, basis=purchase, manualStock="")
        ordinary = report(False, order="asc")
        self.assertEqual(ordinary, report(order="asc"))
        self.assertEqual(len(ordinary["headers"]), 10)
        self.assertEqual([r[5] for r in report(order="party")["rows"]], [5,-4,1,100])
        self.assertEqual([r[5] for r in report(order="party_desc")["rows"]], [-4,1,5,100])
        priced = report()
        self.assertEqual([r[-1] for r in priced["rows"]], [700,1200,1200,""])
        self.assertEqual([r[-1] for r in report(order="price_desc")["rows"]], [1200,1200,700,""])
        self.assertEqual(set(ordinary["movement_ids"]),set(priced["movement_ids"]))
        self.assertEqual(report(party=(self.code+"sale").upper())["rows"],priced["rows"][1:3])
        self.assertEqual(report(warehouse="없는 창고")["rows"],[])
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx", revision=ordinary["revision"])
        raw, name = report(op="movement_xlsx",revision=priced["revision"])
        sheet = load_workbook(BytesIO(raw)).active
        self.assertIn("내부용",name)
        self.assertEqual(sheet.max_column,11)
        self.assertEqual([sheet.cell(i,11).value for i in range(2,6)], [700,1200,1200,None])
        self.quantity(102,0,0,101)
        self.write("reverse", entry=returned, date=day, reason="취소")
        self.assertEqual([r[-1] for r in report()["rows"]], [700,1200,"","",""])
        with self.assertRaises(erp.Invalid):
            report(op="movement_xlsx", revision=priced["revision"])
        self.quantity(101,0,0,101)

    def test_manual_sale_never_borrows_another_warehouse(self):
        self.write("sku", code=self.code, name="팬 28cm", safety=0, unit="개", warehouse="보조창고")
        other = str(next(r["id"] for r in self.state()["stock"]
                         if r["code"] == self.code.upper() and r["warehouse"] == "보조창고"))
        with erp.connect() as db:
            sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s", (other,)).fetchone()["sku_id"])
        today = datetime.now(erp.KST).date().isoformat()
        sale = str(uuid4())
        self.write("draft", request=sale, reference=sale, date=today, kind="sale", party=self.part,
                   sku=sku, manualStock=other, qty=3, price=100, tax=0, memo="지정 창고 출고")
        self.write("receive", stock=other, qty=2, note="첫 입고")
        with self.assertRaisesRegex(erp.Invalid, "판매가능"):
            self.write("post", entry=sale)
        self.quantity(100, 0, 0, 100)
        self.write("receive", stock=other, qty=1, note="추가 입고")
        request = str(uuid4())
        self.write("post", entry=sale, request=request)
        self.assertTrue(self.write("post", entry=sale, request=request)["duplicate"])
        self.assertEqual(next(r["actual"] for r in self.state()["stock"] if str(r["id"]) == other), 0)
        self.write("reverse", entry=sale, date=today, reason="취소")
        self.assertEqual(next(r["actual"] for r in self.state()["stock"] if str(r["id"]) == other), 3)
        self.quantity(100, 0, 0, 100)

    def test_party_sides_manual_trade_and_both_returns(self):
        today = datetime.now(erp.KST).date().isoformat()
        for side in ("purchase", "sale"):
            self.write("party", code=self.code+side, name=self.code, tradeSide=side)
        partners = {p["trade_side"]:str(p["id"]) for p in self.state()["parties"] if p["name"] == self.code}
        self.assertNotEqual(partners["purchase"], partners["sale"])
        with erp.connect() as db:
            sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s", (self.stock,)).fetchone()["sku_id"])

        def draft(kind, qty, **kw):
            key = str(uuid4())
            fields = dict(party=partners[kind.split("_")[0]], kind=kind, sku=sku, date=today, manualStock=self.stock,
                          qty=qty, price=100, tax=0, memo="검증", reference=key, request=key)
            self.write("draft", **(fields | kw))
            return key

        for opts in (dict(party=partners["purchase"]), dict(sku=""),
                     dict(baljuLine=self.code, baljuOrder=self.code, baljuAmount=500)):
            with self.assertRaises(erp.Invalid):
                draft("sale", 5, **opts)
        with self.assertRaises(erp.Invalid):
            self.write("reserve", stock=self.stock, party=partners["purchase"], qty=5, line=self.code)
        purchase = draft("purchase", 10)
        sale = draft("sale", 8)
        self.quantity(100, 0, 0, 100)
        with self.assertRaises(erp.Invalid), erp.connect() as db:
            erp.mutate(db, 1, dict(op="post", entry=purchase, request=str(uuid4())), stock_allowed=False)
        self.write("post", entry=purchase)
        self.quantity(110, 0, 0, 110)
        request = str(uuid4())
        self.write("post", entry=sale, request=request)
        self.assertTrue(self.write("post", entry=sale, request=request)["duplicate"])
        self.quantity(102, 0, 0, 102)
        incoming = draft("sale_return", 3, target=sale)
        outgoing = draft("purchase_return", 2, target=purchase)
        self.write("post", entry=incoming)
        self.quantity(105, 0, 0, 102)
        self.write("post", entry=outgoing)
        self.quantity(103, 0, 0, 100)
        with self.assertRaises(erp.Invalid):
            draft("sale_return", 6, target=sale)
        for entry in (incoming, outgoing, sale, purchase):
            self.write("reverse", entry=entry, date=today, reason="취소")
        self.quantity(100, 0, 0, 100)
        self.hold()
        blocked = draft("sale", 71)
        with self.assertRaisesRegex(erp.Invalid, "판매가능"):
            self.write("post", entry=blocked)
        self.write("discard", entry=blocked)
        prior_sale = draft("sale", 71, manualStock="")
        self.write("post", entry=prior_sale)
        self.quantity(100, 30, 0, 70)
        sale = draft("sale", 4)
        self.write("post", entry=sale, basis=prior_sale)
        first = draft("sale_return", 2, target=sale)
        self.write("post", entry=first)
        self.write("inspect", stock=self.stock, qty=2)
        second = draft("sale_return", 2, target=sale)
        self.write("post", entry=second)
        quarantines = {str(row["id"]): row["quarantine_used"] for row in self.ledger_state()["entries"]}
        self.assertIs(quarantines[first], True)
        self.assertIs(quarantines[second], False)
        with self.assertRaisesRegex(erp.Invalid, "검수·폐기"):
            self.write("reverse", entry=first, date=today, reason="검수 후 취소")
        self.quantity(100, 30, 0, 68)
        self.write("reverse", entry=second, date=today, reason="대기 중 취소")
        self.quantity(98, 30, 0, 68)

    def test_stock_policy(self):
        self.write("sku", code=self.code, name="팬 28cm", safety=0, unit="개", warehouse="보조창고")
        _, hold = self.reserve()
        args = dict(stock=self.stock, oldSafety=0, oldTarget=0, safety=10, target=80)
        self.write("stock_policy", **args)
        self.quantity(100, 10, 20, 60)
        rows = {s["warehouse"]: s for s in self.state()["stock"] if s["code"] == self.code.upper()}
        self.assertEqual((rows["본창고"]["level"], rows["본창고"]["recommended"]), ("low", 20))
        self.assertEqual((rows["보조창고"]["level"], rows["보조창고"]["recommended"]), ("empty", 90))
        with self.assertRaises(erp.Invalid):
            self.write("stock_policy", **args)
        for bad in (-1, True, 1.25):
            with self.assertRaises(erp.Invalid):
                self.write("stock_policy", stock=self.stock, oldSafety=10, oldTarget=80, safety=10, target=bad)
        self.write("release", stock=self.stock, hold=hold)
        self.assertFalse(self.state()["holds"][0]["autoReleased"])

    def test_hold_alerts(self):
        order, hold = self.reserve()
        with erp.connect() as db:
            db.execute("UPDATE erp.stock_hold SET expires_at=now()+interval '2 hours' WHERE id=%s", (hold,))
        self.assertTrue(self.state()["holds"][0]["soon"])
        with erp.connect() as db:
            db.execute("UPDATE erp.stock_hold SET expires_at=now() WHERE id=%s", (hold,))
        self.quantity(100, 0, 20, 80)
        expired = self.state()["holds"][0]
        self.assertEqual((expired["recent"], expired["remaining"], expired["soon"]), (True, 10, False))
        self.write("cancel", stock=self.stock, order=order, qty=20)
        self.quantity(100, 0, 0, 100)
        with erp.connect() as db:
            db.execute("UPDATE erp.stock_hold SET expires_at=now()-interval '25 hours' WHERE id=%s", (hold,))
        self.assertFalse(self.state()["holds"][0]["recent"])
        self.write("hold", stock=self.stock, party=self.part, qty=3, note="대기",
                   expiry=(datetime.now(erp.KST)+timedelta(days=1)).strftime("%Y-%m-%dT%H:%M"))
        with erp.connect() as db:
            db.execute("UPDATE erp.stock_hold SET expires_at=now() WHERE stock_id=%s AND state='pending'", (self.stock,))
        self.assertFalse(self.state()["holds"][0]["recent"])

    def test_stock_recipients(self):
        import workhub_stock as stock
        staff = [{"id": 7, "name": "직원"}]
        def choose(ids, version=""):
            with erp.connect() as db:
                return erp.mutate(db, 1, dict(op="stock_recipients", request=str(uuid4()), version=version,
                                              staff=ids), staff)
        for bad in ([7, 7], [False], [42]):
            with self.assertRaises(erp.Invalid):
                choose(bad)
        version = choose([7])["version"]
        with self.assertRaises(erp.Invalid):
            choose([])
        with erp.connect() as db:
            self.assertTrue(stock.recipients(db, staff)["staff"][0]["selected"])
            self.assertEqual(stock.recipients(db, [])["staff"], [])
            self.assertIsNone(stock.read(db, {"op": "stock_reports"}, None)["recipients"])
        choose([], version)

    def test_stock_reports(self):
        import workhub_stock as stock
        from io import BytesIO
        from openpyxl import load_workbook
        from datetime import timezone
        morning = datetime(2026, 1, 15, 0, tzinfo=timezone.utc)
        afternoon = morning + timedelta(hours=8)
        self.assertEqual(stock.due_slot(morning).hour, 9)
        self.assertEqual(stock.due_slot(afternoon + timedelta(minutes=14)).hour, 17)
        for when in (morning-timedelta(seconds=1), morning+timedelta(minutes=15), afternoon+timedelta(hours=1)):
            self.assertFalse(stock.generate_due(when))
        _, hold = self.reserve()
        with erp.connect() as db:
            db.execute("UPDATE erp.sku SET name='=1+2' WHERE code=%s", (self.code.upper(),))
        state = self.state()
        for when in (morning, afternoon):
            state["asOf"] = when.astimezone(erp.KST).isoformat()
            with patch.object(stock, "live", return_value=state):
                with ThreadPoolExecutor(2) as pool:
                    self.assertEqual(sum(pool.map(stock.generate_due, [when, when])), 1)
                self.assertFalse(stock.generate_due(when))
        self.write("release", stock=self.stock, hold=hold)
        with erp.connect() as db:
            result = stock.read(db, {"op": "stock_reports"}, None)
            self.assertEqual(len(result["history"]), 2)
            content, name = stock.read(db, {"op": "stock_xlsx", "slot": morning.isoformat()}, None)
            self.assertIn("0900", name)
            fresh, _ = stock.read(db, {"op": "stock_xlsx", "slot": "now"}, None)
        def row(content):
            w = load_workbook(BytesIO(content))
            self.assertEqual(w.sheetnames, ["전체 재고", "업체별 홀딩"])
            cells = next(r for r in w.active.iter_rows(min_row=5) if r[1].value == self.code.upper())
            self.assertEqual((cells[2].value, cells[2].data_type), ("=1+2", "s"))
            return [c.value for c in cells[4:10]]
        self.assertEqual(row(content), [100, 10, 20, 0, 0, 70])
        self.assertEqual(row(fresh), [100, 0, 20, 0, 0, 80])

    def import_row(self, **values):
        name = "발주-" + self.code
        self.write("party", code="BM" + self.code, name=name)
        row = dict(row=2, order="SO-" + self.code, uid=self.code, saleName=name, trade="매출",
                   ordered="2025-01-01", shipped="", sku=self.code, qty=20, issues=[])
        return dict(row, **values)

    def import_batch(self, items, preview=None, selected=None):
        from workhub_order_import import process
        headers = {"X-Workhub-Warehouse": "본창고"}
        if preview:
            import json
            headers.update({"X-Workhub-Review": preview["version"],
                            "X-Workhub-Rows": json.dumps(selected or [2])})
        with erp.connect() as db:
            return process(db, 1, [{"type":"orders", "items":items}],
                           "apply" if preview else "preview", headers)

    def test_import_reserve_ship_return(self):
        row = self.import_row()
        def apply(action):
            review = self.import_batch([row])
            self.assertEqual(review["rows"][0]["action"], action)
            self.assertEqual(self.import_batch([row], review)["applied"], 1)
            with self.assertRaises(erp.Invalid):
                self.import_batch([row], review)
        apply("reserve")
        self.quantity(100, 0, 20, 80)
        row["shipped"] = "2025-01-02"
        apply("ship")
        self.quantity(80, 0, 0, 80)
        for change in (dict(trade="취소"), dict(order="다른 번호"), dict(qty=5), dict(trade="교환")):
            self.assertIn("reason", self.import_batch([dict(row, **change)])["rows"][0])
        row["trade"] = "반품"
        apply("return")
        self.quantity(100, 0, 0, 80)
        self.write("inspect", stock=self.stock, qty=20)
        self.quantity(100, 0, 0, 100)

    def test_import_set_review(self):
        name = "세트매출-"+self.code
        self.write("party",code=self.code+"S",name=name,tradeSide="sale")
        party = str(next(p["id"] for p in self.state()["parties"] if p["name"]==name))
        for suffix in ("K","L"):
            self.write("sku",code=self.code+suffix,name=suffix,unit="개",safety=0,warehouse="본창고")
        stocks = {r["code"]:str(r["id"]) for r in self.state()["stock"]}
        parent, lid = [stocks[self.code.upper()+suffix] for suffix in ("K","L")]
        parts = [dict(stock=self.stock,qty=3),dict(stock=lid,qty=1)]
        version = self.write("component_recipe",stock=parent,parts=parts,version="")["version"]
        kit = dict(row=2, order="SO-"+self.code, uid=self.code, saleName=name, trade="매출",
                   ordered="2025-01-01", shipped="", sku=self.code+"K", qty=3, issues=[])
        single = dict(kit, row=3, uid=self.code+"X", sku=self.code, qty=92)
        rows = self.import_batch([kit,single])["rows"]
        self.assertIn("부족", rows[0]["reason"])
        self.assertEqual(rows[1]["action"],"reserve")
        self.write("receive",stock=lid,qty=3,note="입고")
        review = self.import_batch([kit,single])
        self.assertEqual(review["rows"][0]["action"],"reserve_components")
        self.assertIn("부족",review["rows"][1]["reason"])
        self.assertIn("중복",self.import_batch([kit,dict(single,uid=self.code+"#2")])["rows"][0]["reason"])
        self.assertIn("reason",self.import_batch([dict(kit,shipped="2025-01-02")])["rows"][0])
        self.write("component_recipe",stock=parent,parts=list(reversed(parts)),version=version)
        with self.assertRaises(erp.Invalid):
            self.import_batch([kit,single],review)
        self.quantity(100,0,0,100)
        self.write("hold",stock=self.stock,party=party,qty=95,note="세트 홀딩",
                   expiry=(datetime.now(erp.KST)+timedelta(days=1)).strftime("%Y-%m-%dT%H:%M"))
        hold = str(next(h["id"] for h in self.state()["holds"] if str(h["stock_id"])==self.stock))
        self.write("approve",2,stock=self.stock,hold=hold)
        checked = self.import_batch([kit])
        self.assertEqual(checked["rows"][0]["parts"][1]["hold"],hold)
        self.assertEqual(checked["rows"][0]["parts"][1]["held"],95)
        self.assertEqual(self.import_batch([kit],checked)["applied"],1)
        self.assertIn("기존 세트", self.import_batch([kit])["rows"][0]["reason"])
        child = dict(kit,sku=self.code,uid=self.code+"#2",qty=9,trade="취소")
        self.assertIn("기존 세트", self.import_batch([child])["rows"][0]["reason"])
        with self.assertRaises(erp.Invalid):
            self.import_batch([kit],checked)
        self.quantity(100,86,9,5)
        snap = self.state()
        orders = [r for r in snap["orders"] if r["balju_order"]==kit["order"]]
        self.assertEqual({r["line_ref"]:r["quantity"] for r in orders},{self.code:3,self.code+"#2":9})
        self.assertEqual({r["line_ref"]:r["component_per"] for r in orders},{self.code:1,self.code+"#2":3})
        self.assertEqual(next(r["reserved"] for r in snap["stock"] if str(r["id"])==parent),0)
        # A sale of the original set blocks a second bill even on a suffixed component.
        original = orders[0]
        self.write("fulfil_components",group=str(original["component_id"]),qty=1,action="ship",
                   version=original["component_version"],confirmed=True)
        with erp.connect() as db:
            movement = db.execute("SELECT * FROM erp.fulfilment WHERE line_ref=%s",(self.code+"#2",)).fetchone()
            sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s",(parent,)).fetchone()["sku_id"])
        self.entry("sale",False,party=party,sku=sku,qty=3,tax=0,date=str(movement["moved_on"]),
                   baljuLine=self.code,baljuOrder=kit["order"],baljuAmount=30000)
        import workhub_stock
        with erp.connect() as db:
            timeline = workhub_stock.order_history(db,dict(order=str(original["id"])),finance=True)
        self.assertEqual([e["name"] for e in timeline["events"] if e["kind"]=="ledger"],["발주모아 원주문"])
        self.assertEqual([e["detail"] for e in timeline["events"] if e["kind"]=="ship"],
                         ["발주모아 매출 있음 · 연결 확인"]*2)
        with self.assertRaisesRegex(erp.Invalid,"발주모아 매출"):
            self.entry("sale",False,party=party,sku=str(movement["sku_id"]),qty=3,tax=0,
                       date=str(movement["moved_on"]),movement=str(movement["action_id"]))

    def test_import_hold_cancel(self):
        row = self.import_row()
        party = next(p for p in self.state()["parties"] if p["name"]==row["saleName"])
        self.write("hold", stock=self.stock, party=str(party["id"]), qty=30, note="선확보",
                   expiry=(datetime.now(erp.KST)+timedelta(days=1)).strftime("%Y-%m-%dT%H:%M"))
        hold = str(self.state()["holds"][0]["id"])
        before = self.import_batch([row])
        self.write("approve", 2, stock=self.stock, hold=hold)
        with self.assertRaises(erp.Invalid):
            self.import_batch([row], before)
        review = self.import_batch([row])
        self.assertEqual(review["rows"][0]["hold"], hold)
        self.import_batch([row], review)
        self.quantity(100, 10, 20, 70)
        row["trade"] = "취소"
        self.import_batch([row], self.import_batch([row]))
        self.quantity(100, 30, 0, 70)

    def test_import_batch_guards(self):
        row = self.import_row(shipped="2025-01-02", qty=60)
        batch = [row, dict(row, row=3, uid=self.code+"b")]
        review = self.import_batch(batch)
        self.assertEqual(review["rows"][0]["action"], "dispatch")
        self.assertIn("reason", review["rows"][1])
        for selected in ([2,3], [2,2], [True], [3]):
            with self.assertRaises(erp.Invalid):
                self.import_batch(batch, review, selected)
        self.quantity(100, 0, 0, 100)
        self.write("reserve", stock=self.stock, party=self.part, qty=50, line="manual-"+self.code)
        with self.assertRaises(erp.Invalid):
            self.import_batch(batch, review)
        self.quantity(100, 0, 50, 50)
        for change in (dict(sku="unknown"), dict(trade="매입"), dict(saleName="등록 안 된 거래처"),
                       dict(invalidShipDate=True), dict(issues=["주문상품고유번호 중복"])):
            bad = dict(row, qty=1, **change)
            self.assertIn("reason", self.import_batch([bad])["rows"][0])

    def test_import_race(self):
        row = self.import_row(shipped="2025-01-02")
        preview = self.import_batch([row])
        def apply_once(_):
            try:
                return self.import_batch([row], preview)["applied"]
            except erp.Invalid:
                return 0
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(apply_once,[1,2])),1)
        self.quantity(80, 0, 0, 80)

    def test_partial_ship_and_return(self):
        order, _ = self.reserve()
        self.write("ship", stock=self.stock, order=order, qty=12)
        self.quantity(88, 10, 8, 70)
        self.write("return", stock=self.stock, order=order, qty=3, note="회수")
        self.quantity(91, 10, 8, 70)
        with self.assertRaises(erp.Invalid):
            self.write("return", stock=self.stock, order=order, qty=10, note="과다")
        self.write("inspect", stock=self.stock, qty=3)
        self.quantity(91, 10, 8, 73)
        with self.assertRaises(erp.Invalid):
            self.write("inspect", stock=self.stock, qty=1)

    def test_cancel_and_expiry(self):
        order, hold = self.reserve()
        self.write("cancel", stock=self.stock, order=order, qty=8)
        self.quantity(100, 18, 12, 70)
        with erp.connect() as db:
            db.execute("UPDATE erp.stock_hold SET expires_at=now() WHERE id=%s", (hold,))
        self.quantity(100, 0, 12, 88)
        self.write("cancel", stock=self.stock, order=order, qty=12)
        self.quantity(100, 0, 0, 100)

    def test_retry(self):
        req = dict(stock=self.stock, qty=5, note="추가", request=str(uuid4()))
        self.write("receive", **req)
        self.assertTrue(self.write("receive", **req)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("receive", **dict(req, qty=6))
        self.quantity(105, 0, 0, 105)

    def test_two_reservations(self):
        barrier = threading.Barrier(2)
        def worker(i):
            barrier.wait(timeout=3)
            try:
                self.write("reserve", stock=self.stock, party=self.part, line=self.code+str(i), qty=80)
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(worker, [1,2])), 1)
        self.quantity(100, 0, 80, 20)

    def test_validation(self):
        for q in [0, -1, 1.1, True, "1"]:
            with self.assertRaises(erp.Invalid):
                self.write("receive", stock=self.stock, qty=q, note="오류")
        self.quantity(100, 0, 0, 100)


    def ledger_state(self):
        with erp.connect() as db:
            snap = erp.snapshot(db, ["erp_finance_view"])
            self.assertEqual(snap["stock"], [])
            self.assertNotIn("finance", self.state())
            return snap["finance"]

    def book(self, opening=0):
        key = str(uuid4())
        self.write("cash_book", request=key, name=self.code, date="2026-01-01", opening=opening)
        return key

    def test_book_profile(self):
        key = self.book(12345)
        other = str(uuid4())
        self.write("cash_book", request=other, name=self.code+"B", date="2026-01-01", opening=0)
        data = dict(book=key, revision=0, bookNo=307, manager="담당", note="가상 입출금")
        for bad in (dict(bookNo=0),dict(bookNo=True),dict(manager="가"*41),dict(note="가"*1001),
                    dict(note="한\n줄",multiline=True),dict(note="한\t줄"),dict(note=None),
                    dict(revision=1),dict(book=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.write("book_profile", **dict(data, **bad))
        uid = str(uuid4())
        self.write("book_profile", request=uid, **data)
        self.assertTrue(self.write("book_profile", request=uid, **data)["duplicate"])
        for bad in (dict(book=other),dict(bookNo=308),dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("book_profile", **dict(data, **bad))
        self.write("book_profile", **dict(data, revision=1, note="수정"))
        b = next(b for b in self.ledger_state()["books"] if str(b["id"])==key)
        self.assertEqual((b["profile"]["revision"], b["profile"]["note"], b["balance"]),(2,"수정","12345"))
        self.assertNotIn("가상 입출금", str(self.state()))
        self.write("book_profile", **dict(data, revision=2, note="가"*1000))
        b = next(b for b in self.ledger_state()["books"] if str(b["id"])==key)
        self.assertEqual(b["profile"]["note"],"가"*1000)

    def test_daily_report_class(self):
        key = self.book(12345)
        data = dict(book=key, revision=0, bookNo=309, manager="", note="")
        for invalid in ("bank", None, [], True):
            with self.assertRaises(erp.Invalid):
                self.write("book_profile", **data, reportClass=invalid)
        for revision, value in enumerate(("cash", "deposit", "")):
            data["revision"] = revision
            if revision:
                with self.assertRaises(erp.Invalid):
                    self.write("book_profile", **dict(data, note="구버전"))
            self.write("book_profile", **data, reportClass=value)
            b = next(b for b in self.ledger_state()["books"] if str(b["id"]) == key)
            self.assertEqual((b["profile"]["report_class"], b["balance"]), (value or None, "12345"))

    def test_cash_book_auto_category(self):
        key = self.book(12345)
        memo, budget = str(uuid4()), str(uuid4())
        data = dict(book=key, revision=0, bookNo=721, manager="", note="")
        for request, kind in ((memo, "memo"), (budget, "budget")):
            self.write("slip_category", request=request, kind=kind, name=self.code, revision=0, retired=False, note="")
        for bad in (budget, str(uuid4()), None, []):
            with self.assertRaises(erp.Invalid):
                self.write("book_profile", **data, autoCategory=bad)
        self.write("book_profile", **data, autoCategory=memo)
        def profile():
            return next(b for b in self.ledger_state()["books"] if str(b["id"]) == key)["profile"]
        self.assertEqual(profile()["auto_category"], memo)
        with self.assertRaises(erp.Invalid):
            self.write("book_profile", **dict(data, revision=1, note="구버전"))
        self.write("slip_category", category=memo, kind="memo", name=self.code, revision=1, retired=True, note="")
        self.write("book_profile", **dict(data, revision=1), autoCategory="")
        self.assertFalse(profile()["auto_category"])
        with self.assertRaises(erp.Invalid):
            self.write("book_profile", **dict(data, revision=2), autoCategory=memo)

    def test_bank_book_notes(self):
        from psycopg import connect
        from psycopg.rows import dict_row
        from erp_bank_sync import binding, save
        book = self.book(12345)
        before = self.ledger_state()["activity"]
        link = binding(dict(book=book,bank="0020",number="000000004111"),"test")
        observed = datetime(2026,2,1,15,30)
        with connect(self.fixture_db,row_factory=dict_row) as db:
            save(db,link,observed.date(),observed.date(),(observed,12345,{}))
        data = dict(book=book, revision=0, bookNo=411, manager="담당", multiline=True,
                    note="첫 줄\n"+"가"*996, request=str(uuid4()))
        self.write("book_profile", **data)
        self.assertTrue(self.write("book_profile", **data)["duplicate"])
        b = next(b for b in self.ledger_state()["books"] if str(b["id"])==book)
        self.assertEqual((b["profile"]["note"], b["balance"], b["feed"]["balance"]),
                         (data["note"],"12345","12345"))
        single = dict(book=book,revision=1,bookNo=411,manager="담당",note="한 줄")
        with self.assertRaises(erp.Invalid):
            self.write("book_profile", **single)
        self.write("book_profile", **single, multiline=True)
        self.assertEqual(self.ledger_state()["activity"], before)

    def entry(self, kind, post=True, **values):
        key = str(uuid4())
        data = dict(request=key, kind=kind, reference=key, memo="거래 확인", party=self.part,
                    date="2026-02-01", price=10000, qty=12, tax=12000)
        self.write("draft", **dict(data, **values))
        if post:
            self.write("post", entry=key)
        return key

    def test_two_windows_deciding_the_same_stock_draft(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        for other in ("post", "discard"):
            draft = self.entry("sale", False, sku=sku, manualStock=self.stock)
            gate = threading.Barrier(2)

            def decide(actor, op):
                request = str(uuid4())
                gate.wait(timeout=10)
                try:
                    self.write(op, actor, request=request, entry=draft)
                except erp.EntryChanged as exc:
                    self.assertEqual(exc.entry, draft)
                    return None
                self.assertTrue(self.write(op, actor, request=request, entry=draft)["duplicate"])
                return op

            with ThreadPoolExecutor(max_workers=2) as pool:
                jobs = (pool.submit(decide, 1, "post"), pool.submit(decide, 2, other))
                winners = [result for job in jobs if (result := job.result())]
            self.assertEqual(len(winners), 1)
            posted = winners[0] == "post"
            if other == "post":
                self.assertTrue(posted)
            actual = 88 if posted else 100
            self.quantity(actual, 0, 0, actual)
            self.assertEqual(sum(str(r["id"]) == draft for r in self.ledger_state()["activity"]), int(posted))
            with self.assertRaisesRegex(erp.EntryChanged, "확정" if posted else "폐기"):
                self.write("discard", entry=draft)
            if posted:
                undo = dict(entry=draft, date="2026-02-01", reason="동시 창 확인")
                self.write("reverse", **undo)
                with self.assertRaisesRegex(erp.EntryChanged, "취소"):
                    self.write("reverse", 2, **undo)
                self.quantity(100, 0, 0, 100)

    def test_partial_return_drafts_reserve_quantity_and_tax(self):
        for side in ("sale", "purchase"):
            with self.subTest(side=side):
                trade = self.entry(side, qty=5, price=100, tax=7)

                def draft(qty, tax):
                    return self.entry(side+"_return", False, target=trade, qty=qty, price=100, tax=tax)

                first = draft(2, 3)
                with self.assertRaisesRegex(erp.EntryChanged, "초안") as conflict:
                    draft(4, 0)
                self.assertEqual(conflict.exception.entry, trade)
                with self.assertRaisesRegex(erp.EntryChanged, "세액") as conflict:
                    draft(2, 5)
                self.assertEqual(conflict.exception.entry, trade)
                with self.assertRaisesRegex(erp.Invalid, "세액"):
                    draft(3, 3)
                second = draft(3, 4)
                self.quantity(100, 0, 0, 100)
                self.write("discard", entry=first)
                replacement = draft(2, 3)
                self.write("post", entry=second)
                self.write("post", entry=replacement)
                with self.assertRaises(erp.EntryChanged) as conflict:
                    draft(1, 1)
                self.assertEqual(conflict.exception.entry, trade)
                self.write("reverse", entry=replacement, date="2026-02-02", reason="수량 정정")
                self.entry(side+"_return", target=trade, qty=2, price=100, tax=3, date="2026-02-02")
                self.quantity(100, 0, 0, 100)

    def test_concurrent_returns_share_the_same_original_limit(self):
        trade = self.entry("sale", qty=3, price=500, tax=0)
        gate = threading.Barrier(2)

        def attempt():
            gate.wait(timeout=10)
            try:
                return self.entry("sale_return", False, target=trade, qty=2, price=500, tax=0)
            except erp.EntryChanged as exc:
                self.assertEqual(exc.entry, trade)
                self.assertIn("초안", str(exc))
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: attempt(), range(2)))
        self.assertEqual(sum(bool(r) for r in results), 1)
        kept = next(r for r in results if r)
        last = self.entry("sale_return", False, target=trade, qty=1, price=500, tax=0)
        self.write("post", entry=kept)
        self.write("post", entry=last)
        self.quantity(100, 0, 0, 100)

    def test_separate_slip_memos(self):
        from workhub_ledger import slip_memos
        self.assertEqual(erp.OPERATIONS["slip_memos"], "erp_finance_view")
        self.assertEqual(erp.OPERATIONS["slip_memo"], "erp_finance_write")
        book, key = self.book(2900), str(uuid4())
        base = dict(party=self.part, date="2026-02-02", body=self.code+"\n통화 예정", fixed=False, revision=0)
        initial = self.ledger_state()
        for bad in (dict(body=" "), dict(body="가"*1001), dict(body="a\tb"), dict(body=1),
                    dict(book=book), dict(party=book), dict(party=""), dict(fixed=1), dict(revision=True),
                    dict(memoId=key), dict(date="2099-01-01"), dict(date="20260202"), dict(price=100),
                    dict(slipNote="비고"), dict(baljuLine="order"), dict(manualStock=self.stock)):
            with self.assertRaises(erp.Invalid):
                self.write("slip_memo", **dict(base, **bad))
        self.write("slip_memo", request=key, **base)
        self.assertTrue(self.write("slip_memo", request=key, **base)["duplicate"])
        cash = dict(base, book=book, fixed=True)
        del cash["party"]
        with self.assertRaises(erp.Invalid):
            self.write("slip_memo", **dict(cash, date="2025-12-31"))
        self.write("slip_memo", **cash)
        edit = dict(base, memoId=key, revision=1, body="가"*1000, fixed=True)
        for bad in (dict(party=str(uuid4())), dict(memoId=str(uuid4())), dict(revision=2),
                    dict(body=base["body"], fixed=False)):
            with self.assertRaises(erp.Invalid):
                self.write("slip_memo", **dict(edit, **bad))
        self.write("slip_memo", actor=2, **edit)
        with self.assertRaises(erp.Invalid):
            self.write("slip_memo", **dict(edit, revision=2, date="2026-02-03"))
        with erp.connect() as db:
            rows = [r for r in slip_memos(db) if r["party"] == self.part or r["book"] == book]
        self.assertEqual(len(rows), 2)
        self.assertEqual(next(r["body"] for r in rows if r["book"]), base["body"])
        row = next(r for r in rows if r["party"])
        self.assertEqual((row["id"], row["revision"], row["fixed"], row["body"]), (key, 2, True, "가"*1000))
        self.assertEqual(initial, self.ledger_state())
        self.quantity(100, 0, 0, 100)

    def test_slip_memo_revision_race_and_closed_period(self):
        report, party, _ = self.closing_setup(link=True)
        key = str(uuid4())
        base = dict(party=party, date="2026-02-01", body="배송 요청", fixed=False, revision=0)
        self.write("slip_memo", request=key, **base)
        row = self.closing_review(report)[0]
        edit = dict(base, memoId=key, revision=1)

        def update(actor):
            try:
                self.write("slip_memo", actor=actor, **dict(edit, body=str(actor)))
                return True
            except erp.Invalid:
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(update, [1, 2])), 1)
        self.closing_review(report, row["version"])
        with self.assertRaisesRegex(erp.Invalid, "마감"):
            self.write("slip_memo", **base)
        with self.assertRaisesRegex(erp.Invalid, "마감"):
            self.write("slip_memo", **dict(edit, revision=2, date="2026-03-15"))

    def test_slip_descriptions(self):
        self.assertEqual(erp.OPERATIONS["slip_description"], "erp_finance_write")
        key, name = str(uuid4()), self.code+"-포장"
        base = dict(kind="sale", name=name, body="추가 포장 1개", revision=0, retired=False)
        initial = self.ledger_state()
        for invalid in (dict(name=" "), dict(body=""), dict(kind="receipt"), dict(template=key),
                        dict(revision=1), dict(retired=True), dict(retired=1), dict(body="?앞자리"),
                        dict(body="가"*51), dict(name="a"*51), dict(body="수정\n"), dict(party=self.part),
                        dict(price=300), dict(baljuLine="order"), dict(manualStock=self.stock)):
            with self.assertRaises(erp.Invalid):
                self.write("slip_description", **dict(base, **invalid))
        saved = self.write("slip_description", request=key, **base)
        self.assertEqual(next(t for t in saved["slipDescriptions"] if t["template"] == key),
                         dict(base, template=key, revision=1))
        with self.assertRaises(erp.Invalid):
            self.write("slip_description", **dict(base, name=name.upper()))
        self.write("slip_description", **dict(base, kind="purchase"))
        self.assertNotIn("slipDescriptions", self.state())
        current = self.ledger_state()
        for field in ("entries", "activity", "books"):
            self.assertEqual(current[field], initial[field])
        ref = self.entry("sale", memo=base["body"])
        stop = dict(base, template=key, revision=1, retired=True, body="문구 변경")
        for invalid in (dict(kind="income"), dict(revision=2), dict(template=str(uuid4())),
                        dict(retired=False, body=base["body"])):
            with self.assertRaises(erp.Invalid):
                self.write("slip_description", **dict(stop, **invalid))
        self.write("slip_description", actor=2, **stop)
        with self.assertRaises(erp.Invalid):
            self.write("slip_description", **stop)
        retry = self.write("slip_description", request=key, **base)
        self.assertTrue(retry["duplicate"])
        self.assertEqual(next(t for t in retry["slipDescriptions"] if t["template"] == key), dict(stop, revision=2))
        self.write("slip_description", **dict(stop, revision=2, retired=False))
        after = self.ledger_state()
        self.assertEqual(next(r for r in after["entries"] if str(r["id"]) == ref)["memo"], base["body"])
        self.assertEqual(next(t for t in after["slipDescriptions"] if t["template"] == key),
                         dict(stop, revision=3, retired=False))

    def test_multiple_slip_categories(self):
        keys = [str(uuid4()), str(uuid4())]
        name = uuid4().hex[:10]
        base = dict(revision=0, name=name, note="검증", retired=False)
        for key,kind in zip(keys,("memo","budget")):
            self.write("slip_category", request=key, kind=kind, **base)
        for invalid in ([],[keys[0]]*2,[keys[0],None],[keys[0],{}],[""],[keys[1],str(uuid4())]):
            with self.assertRaises(erp.Invalid):
                self.entry("sale",post=False,slipCategory=invalid)
        ref = self.entry("sale",slipCategory=keys)
        self.write("slip_category", kind="budget", **dict(base,category=keys[1],revision=1,retired=True))
        with self.assertRaises(erp.Invalid):
            self.entry("sale",post=False,slipCategory=keys)
        sale = next(e for e in self.ledger_state()["entries"] if str(e["id"])==ref)
        self.assertEqual(sale["slip_categories"],[dict(category=k,name=name,kind=kind)
                         for k,kind in zip(keys,("memo","budget"))])
        self.assertEqual(sale["slip_category"],sale["slip_categories"][0])
        # Internal voucher review can display categories. Customer documents must omit them.
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import statement_workbook
        query = {"from":"2026-02-01", "to":"2026-02-28", "kind":"sales","party":self.part}
        docs = self.document_list(query)["documents"]
        self.assertTrue(docs)
        with erp.connect() as db:
            content, _ = statement_workbook(db, {"rows":[[ref,132000,12000,132000,0]]})
        cells = list(load_workbook(BytesIO(content)).active.values)
        for internal in (name, *keys):
            self.assertNotIn(internal, str(docs))
            self.assertNotIn(internal, str(cells))
        self.quantity(100,0,0,100)

    def test_slip_categories(self):
        self.assertEqual(erp.OPERATIONS["slip_category"], "erp_finance_write")
        key, name = str(uuid4()), uuid4().hex[:10]
        base = dict(kind="memo", name=name, note="운반비", revision=0, retired=False)
        for bad in (dict(name=" "),dict(kind="none"),dict(retired=1),dict(revision=1),
                    dict(category=key),dict(retired=True),dict(note="가"*161)):
            with self.assertRaises(erp.Invalid):
                self.write("slip_category", **dict(base,**bad))
        self.write("slip_category", request=key, **base)
        self.assertTrue(self.write("slip_category", request=key, **base)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("slip_category", **dict(base,name=name.upper()))
        self.write("slip_category", **dict(base,kind="budget"))
        self.assertNotIn("slipCategories",self.state())
        ref = self.entry("sale",slipCategory=key)
        data = dict(base,category=key,revision=1,name="수정"+name)
        for bad in (dict(kind="budget"),dict(name=name),dict(category=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.write("slip_category", **dict(data,**bad))
        edit = str(uuid4())
        self.write("slip_category",request=edit,**data)
        with self.assertRaises(erp.Invalid):
            self.write("slip_category",**data)
        state = self.ledger_state()
        entry = next(e for e in state["entries"] if str(e["id"])==ref)
        self.assertEqual(entry["slip_category"],dict(category=key,name=name,kind="memo"))
        self.assertEqual(next(c for c in state["slipCategories"] if c["category"]==key)["id"],edit)
        for bad in (key,None,False,str(uuid4())):
            with self.assertRaises(erp.Invalid):
                self.entry("purchase",post=False,slipCategory=bad)
        self.entry("purchase",post=False,slipCategory=edit)
        stop = str(uuid4())
        self.write("slip_category",request=stop,**dict(data,revision=2,retired=True))
        with self.assertRaises(erp.Invalid):
            self.entry("sale",post=False,slipCategory=stop)
        self.write("slip_category",**dict(data,revision=3))
        self.quantity(100,0,0,100)

    def test_manual_product_memo_slots(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, lid = skus[self.code.upper()], skus[self.code.upper()+"B"]
        first, second = ["첫째", "", "", "<첫째>", ""], ["", "", "둘째", "", "별도"]
        extra = dict(sku=sku, price=1000, qty=2, tax=200, memo="팬", itemMemos=second)
        data = dict(kind="sale", sku=lid, price=500, qty=3, tax=150, memo="뚜껑",
                    party=self.part, date="2026-02-01", extraItems=[extra], itemMemos=first)
        for single in (True, False):
            key = str(uuid4())
            data.update(reference=key, request=key, oneVoucher=single)
            def rows():
                return sorted((r for r in self.ledger_state()["entries"] if r["reference"].startswith(key)),
                              key=lambda r: r["reference"])
            for bad in ([], [""]*5, ["x"*21, "", "", "", ""], ["", "", "a\nb", "", ""]):
                with self.assertRaisesRegex(erp.Invalid, "품목 메모"):
                    self.write("draft", **dict(data, extraItems=[dict(extra, itemMemos=bad)]))
                self.assertFalse(rows())
            self.write("draft", **data)
            self.assertTrue(self.write("draft", **data)["duplicate"])
            self.assertEqual([r["item_memos"] for r in rows()], [first, second])
            self.assertEqual(sum(r["gross"] for r in rows()), 3850)
        self.quantity(100, 0, 0, 100)

    def test_manual_product_batch(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, lid = skus[self.code.upper()], skus[self.code.upper()+"B"]
        key, category, basis = (str(uuid4()) for _ in range(3))
        self.write("slip_category", request=category, revision=0, kind="memo", name=self.code, note="", retired=False)
        self.write("private_item", request=basis, party=self.part, side="sale", sku=sku,
                   revision=0, alias="전용 팬", qty=2, price=1000, active=True)
        extra = dict(sku=sku, price=1000, qty=2, tax=200, memo="팬", manualStock=self.stock, privateBasis=basis)
        data = dict(request=key, kind="sale", sku=lid, price=500, qty=3, tax=150, memo="뚜껑",
                    party=self.part, date="2026-02-01", reference=key, slipNote="내부 검토", slipCategory=category,
                    extraItems=[extra], slipPriority="important", noProof=True, proofBasis=False)
        def rows():
            return sorted((r for r in self.ledger_state()["entries"] if r["reference"].startswith(key)),
                          key=lambda r: r["reference"])
        with self.assertRaisesRegex(erp.Invalid, "재고 관리 권한"), erp.connect() as db:
            erp.mutate(db, 1, dict(data, op="draft"), stock_allowed=False)
        for invalid in ([], None, [extra]*10, [None], [dict(extra, sku=lid)], [dict(extra, tax=-1)],
                        [dict(extra, qty=3)], [dict(extra, manualStock=str(uuid4()))],
                        [dict(extra, party=self.part)], [dict(extra, baljuLine=self.code)],
                        [dict(extra, movement=str(uuid4()))], [extra,extra]):
            with self.assertRaises(erp.Invalid):
                self.write("draft", **dict(data, extraItems=invalid))
        for invalid in (dict(kind="sale_return"), dict(baljuOrder=self.code), dict(costType="shipping"),
                        dict(reference="A"*62), dict(sku=""), dict(kind="receipt")):
            with self.assertRaises(erp.Invalid):
                self.write("draft", **dict(data, **invalid))
        self.assertEqual(rows(), [])
        self.assertEqual(self.write("draft", **data)["count"], 2)
        self.assertTrue(self.write("draft", **data)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("draft", **dict(data, extraItems=[dict(extra, tax=0)]))
        a, b = rows()
        self.assertEqual((str(a["id"]), a["reference"], b["reference"]), (key, key, key+"-02"))
        self.assertEqual((a["memo"], b["memo"], a["gross"]+b["gross"]), ("뚜껑", "팬", 3850))
        self.assertEqual((a["private_basis"], b["private_basis"]), (None, basis))
        for row in (a, b):
            self.assertEqual(row["manual_group"], key)
            self.assertEqual(row["slip_priority"], "important")
            self.assertIs(row["no_proof"], True)
            self.assertEqual((row["state"],row["slip_note"],row["slip_category"]["category"]),
                             ("draft", "내부 검토", category))
        self.quantity(100,0,0,100)
        self.write("post", entry=key)
        self.quantity(100,0,0,100)
        self.assertEqual(rows()[1]["state"], "draft")
        child = str(b["id"])
        self.write("post", entry=child)
        with self.assertRaises(erp.Invalid):
            self.write("post", entry=child)
        self.quantity(98,0,0,98)
        self.entry("sale_return", target=child, price=1000, qty=1, tax=100, manualStock=self.stock)
        self.quantity(99,0,0,98)
        forged = self.entry("sale", False, groupRequest=key, manualItem=3, sku=sku)
        self.assertIsNone(next(e for e in self.ledger_state()["entries"] if str(e["id"])==forged)["manual_group"])

    def test_manual_product_batch_linked_duplicate(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()))
        self.entry("purchase", False, sku=sku, baljuOrder="TEST", baljuLine=self.code, baljuAmount=132000)
        extra = dict(sku=sku, qty=12, price=10000, tax=12000, memo="연동", manualStock=self.stock)
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · 발주모아"):
            self.entry("purchase", False, sku=sku, qty=1, tax=0, extraItems=[extra])
        self.assertEqual(len([e for e in self.ledger_state()["entries"] if str(e["party_id"])==self.part]), 1)
        self.quantity(100,0,0,100)

    def test_mixed_unit_return_last_line_and_reversal(self):
        self.write("sku", code=self.code+"C", name="컵", unit="세트", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        pan, cup = skus[self.code.upper()], skus[self.code.upper()+"C"]
        for kind in ("sale", "purchase"):
            with self.subTest(kind=kind):
                group = self.entry(kind, False, sku=pan, qty=10, price=1000, tax=1000, oneVoucher=True,
                                   extraItems=[dict(sku=cup, qty=3, price=987, tax=299, memo="컵")])

                def lines():
                    return sorted((e for e in self.ledger_state()["entries"] if e["manual_group"] == group),
                                  key=lambda e: e["serial"])

                ids = [str(e["id"]) for e in lines()]
                self.write("post", manualGroup=group, manualLines=[dict(id=k) for k in ids], manualTotal=14260)
                credit = kind+"_return"
                self.entry(credit, target=ids[1], qty=1, price=987, tax=100)
                last = dict(target=ids[1], qty=2, price=987, tax=199)
                draft = self.entry(credit, False, **last)
                self.assertEqual([e["remaining"] for e in lines()], [11000, 2173])
                request = str(uuid4())
                self.write("post", entry=draft, request=request)
                self.assertTrue(self.write("post", entry=draft, request=request)["duplicate"])
                self.assertEqual([e["remaining"] for e in lines()], [11000, 0])
                with self.assertRaises(erp.Invalid):
                    self.entry(credit, False, **last)
                self.write("reverse", entry=draft, date="2026-02-02", reason="마지막 반품 취소")
                self.assertEqual([e["remaining"] for e in lines()], [11000, 2173])
                self.entry(credit, date="2026-02-02", **last)
                self.assertEqual([e["remaining"] for e in lines()], [11000, 0])
        self.quantity(100,0,0,100)

    def test_manual_group_all_or_none(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        other = self.write("sku", skuMode="warehouse", sourceStock=self.stock, oldSafety=0,
                           code=self.code, name="팬 28cm", unit="개", warehouse="제2창고", safety=0)["stock"]
        basis = self.entry("sale", sku=sku, price=900, qty=1, tax=90)
        second = dict(sku=sku, qty=3, price=900, tax=270, memo="별도 창고", manualStock=other)
        head = self.entry("sale", False, sku=sku, price=1000, qty=2, tax=200,
                          manualStock=self.stock, extraItems=[second])
        def group():
            return sorted([e for e in self.ledger_state()["entries"] if e["manual_group"]==head],
                          key=lambda e:e["serial"])
        a,b = group()
        self.assertEqual(a["manual_count"],2)
        child = str(b["id"])
        lines = [dict(id=head, basis=basis, priceChecked="yes"), dict(id=child, basis=basis)]
        decision = dict(manualGroup=head, manualTotal=5170, manualLines=lines)
        for bad in [dict(manualTotal=5169), dict(manualLines=lines[::-1]), dict(entry=head),
                    dict(manualGroup=child), dict(manualLines=lines[:1]), dict(manualLines=[lines[0]]*2),
                    dict(manualLines=[lines[0],dict(id=basis)]),dict(manualLines=[lines[0],dict(id=child)]),
                    dict(manualLines=[dict(id=head,basis=basis),lines[1]])]:
            with self.assertRaises(erp.Invalid):
                self.write("post", **dict(decision, **bad))
        with self.assertRaisesRegex(erp.Invalid, "재고 관리 권한"), erp.connect() as db:
            erp.mutate(db, 2, dict(decision, op="post", request=str(uuid4())), stock_allowed=False)
        request = str(uuid4())
        with self.assertRaisesRegex(erp.Invalid,"2번째 품목 · 판매가능"):
            self.write("post", request=request, **decision)
        self.quantity(100,0,0,100)
        self.assertTrue(all(e["state"]=="draft" for e in group()))
        self.write("receive", stock=other, qty=3, note="입고")
        self.assertEqual(self.write("post", request=request, **decision)["count"], 2)
        self.assertTrue(self.write("post", request=request, **decision)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("post", **decision)
        self.quantity(98,0,0,98)
        self.assertTrue(all(str(e["price_basis_id"])==basis for e in group()))
        returned = self.entry("sale_return", False, target=child, qty=1, price=900, tax=90)
        reversal = dict(decision, reason="전체 취소", date="2026-02-02")
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · 연결된"):
            self.write("reverse", **reversal)
        self.assertFalse(any(e["reversal_id"] for e in group()))
        self.quantity(98,0,0,98)
        self.write("discard", entry=returned)
        self.write("archive_statement", actor=2, entry=child, lines=[child], version=0)
        with self.assertRaisesRegex(erp.EntryChanged, "2번째 품목.*거래명세서") as stale:
            self.write("reverse", **reversal)
        self.assertEqual(stale.exception.entry, child)
        self.assertFalse(any(e["reversal_id"] for e in group()))
        self.quantity(98,0,0,98)
        self.write("reverse", statementVersions={child: 1}, **reversal)
        self.assertTrue(all(e["reversal_id"] for e in group()))
        self.quantity(100,0,0,100)
        self.assertEqual(next(s["actual"] for s in self.state()["stock"] if str(s["id"])==other),3)

    def test_manual_group_discard_and_import_race(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        def new_group():
            item = dict(sku=sku, qty=3, price=1000, tax=0, memo="직접 입고", manualStock=self.stock)
            first = self.entry("purchase", False, sku=sku, qty=1, price=800, tax=0, extraItems=[item])
            child = str(next(e["id"] for e in self.ledger_state()["entries"]
                             if e["manual_group"]==first and str(e["id"])!=first))
            return dict(manualGroup=first, manualLines=[dict(id=first),dict(id=child)], manualTotal=3800)
        partial = new_group()
        other = new_group()
        with self.assertRaises(erp.Invalid):
            self.write("discard", **dict(other, manualLines=[other["manualLines"][0],partial["manualLines"][1]]))
        self.write("discard",entry=partial["manualGroup"])
        with self.assertRaisesRegex(erp.EntryChanged, "1번째 품목.*폐기") as stale:
            self.write("post", **partial)
        self.assertEqual(stale.exception.entry, partial["manualGroup"])
        self.entry("purchase", False, sku=sku, price=1000, tax=0, qty=3, baljuOrder="TEST",
                   baljuLine=self.code, baljuAmount=3000, separateReason="가상 중복 검증")
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · 발주모아"):
            self.write("post", **other)
        from workhub_ledger import discarded_list
        request = str(uuid4())
        self.write("discard", request=request, **other)
        self.assertFalse(any(e["manual_group"]==other["manualGroup"] for e in self.ledger_state()["entries"]))
        day = datetime.now(erp.KST).date().isoformat()
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            args = {"from": day, "to": day, "manualDiscard": request}
            result = discarded_list(db, args)
            self.assertEqual(result["manualDiscard"], request)
            self.assertEqual({str(row["id"]) for row in result["items"]}, {e["id"] for e in other["manualLines"]})
            self.assertTrue(all(row["discard_method"] == "manual" for row in result["items"]))
            self.assertFalse(discarded_list(db, dict(args, manualDiscard=other["manualGroup"]))["items"])
            with self.assertRaises(erp.Invalid):
                discarded_list(db, dict(args, manualDiscard=""))
        self.quantity(100,0,0,100)

    def test_statement_copy_rechecks_original_and_returns(self):
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, cup = skus[self.code.upper()], skus[self.code.upper()+"C"]
        item = dict(sku=cup, qty=2, price=500, tax=100, memo="컵")
        group = self.entry("sale", False, sku=sku, oneVoucher=True, extraItems=[item])
        rows = sorted((e for e in self.ledger_state()["entries"] if e["manual_group"]==group),
                      key=lambda e:e["serial"])
        ids = [str(e["id"]) for e in rows]
        self.write("post", manualGroup=group, manualLines=[dict(id=key) for key in ids], manualTotal=133100)
        other = self.entry("sale", False, sku=cup)
        self.write("post", entry=other, basis=ids[1], priceChecked="yes")
        for values in [[], ids[:1], ids[1:], ids[::-1], [group,group], [group,other]]:
            with self.assertRaises(erp.Invalid):
                self.entry("sale", False, sku=sku, statementSources=values)
        pending = self.entry("sale_return", False, target=ids[1], qty=1, price=500, tax=50)
        with self.assertRaisesRegex(erp.Invalid, "반입"):
            self.entry("sale", False, sku=sku, statementSources=ids)
        self.write("discard", entry=pending)
        key = str(uuid4())
        fields = dict(kind="sale", date="2026-02-02", reference=key, memo="복사", sku=sku, party=self.part,
                      price=2961, tax=299, qty=1, oneVoucher=True, extraItems=[item], statementSources=ids)
        self.write("draft", request=key, **fields)
        single = self.entry("sale", False, sku=cup, statementSources=[other])
        self.write("reverse", entry=other, date="2026-02-02", reason="단품 취소")
        with self.assertRaisesRegex(erp.Invalid, "취소"):
            self.entry("sale", False, sku=sku, statementSources=[other])
        self.entry("sale_return", target=ids[1], qty=1, price=500, tax=50)
        with self.assertRaisesRegex(erp.Invalid, "반입"):
            self.entry("sale", False, sku=sku, statementSources=ids)
        self.assertTrue(self.write("draft", request=key, **fields)["duplicate"])
        copies = [r for r in self.ledger_state()["entries"] if r["manual_group"] == key]
        self.assertEqual(sorted(r["gross"] for r in copies), [1100,3260])
        from workhub_ledger import entry_history, statement_copy_note
        with erp.connect() as db:
            def copied_from(source):
                return [e["note"] for e in entry_history(db, {"entry":source})["events"]
                        if e["label"] == "명세서로 새 매출 초안 작성"]
            for source in ids:
                notes = copied_from(source)
                self.assertEqual(len(notes), 1)
                self.assertIn(key, notes[0])
                self.assertIn("원본 2개 품목", notes[0])
                self.assertIn("첫 전표 현재 상태 초안", notes[0])
                self.assertNotIn(single, notes[0])
            self.assertEqual(copied_from(key), [])
            self.assertIn(single, copied_from(other)[0])
            for row in copies:
                first = entry_history(db, {"entry":str(row["id"])})["events"][0]
                self.assertEqual(first["label"], "명세서에서 새 매출로 복사")
                self.assertIn(group, first["note"])
                self.assertIn("원본 2개 품목", first["note"])
                self.assertIn("반입 내역 있음", first["note"])
            for values in (ids[:1], ids[1:], ids[::-1], [group,group], [group,other], None, []):
                self.assertEqual(statement_copy_note(db, values),"원전표 확인 필요")
            single_event = entry_history(db, {"entry":single})["events"][0]
            self.assertIn(other, single_event["note"])
            self.assertIn("원본 취소", single_event["note"])
        self.write("discard", entry=single)
        with erp.connect() as db:
            self.assertEqual(entry_history(db, {"entry":single})["events"][0], single_event)
            self.assertEqual(len(copied_from(other)), 1)
            self.assertIn("첫 전표 현재 상태 폐기", copied_from(other)[0])
            self.assertIn(single, copied_from(other)[0])
        lines = [dict(id=str(r["id"]), basis=source, priceChecked="yes")
                 for r, source in zip(sorted(copies, key=lambda r: r["serial"]), ids)]
        self.write("post", manualGroup=key, manualLines=lines, manualTotal=4360)
        with erp.connect() as db:
            self.assertIn("첫 전표 현재 상태 확정", copied_from(ids[1])[0])
        self.write("reverse", manualGroup=key, manualLines=lines, manualTotal=4360,
                   date="2026-02-02", reason="복사본 취소")
        with erp.connect() as db:
            self.assertIn("첫 전표 현재 상태 취소", copied_from(ids[0])[0])
        self.quantity(100,0,0,100)

    def test_one_voucher_header_protects_all_lines(self):
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, cup = skus[self.code.upper()], skus[self.code.upper()+"C"]
        item = dict(sku=cup, qty=2, price=500, tax=100, memo="컵")
        with self.assertRaises(erp.Invalid):
            self.entry("purchase", False, sku=sku, oneVoucher=True)
        for bad in (1, None, "true", [], {}):
            with self.assertRaises(erp.Invalid):
                self.entry("purchase", False, sku=sku, oneVoucher=bad, extraItems=[item])
        with self.assertRaisesRegex(erp.Invalid, "한 전표 합계"):
            self.entry("purchase", False, sku=sku, oneVoucher=True, extraItems=[item],
                       qty=1, price=999999999900, tax=0)
        header = self.entry("purchase", False, sku=sku, oneVoucher=True, extraItems=[item], manualStock=self.stock)
        def read():
            return sorted((e for e in self.ledger_state()["entries"] if e["manual_group"]==header),
                          key=lambda e:e["serial"])
        first, second = read()
        self.assertEqual([(e["voucher_ref"],e["voucher_line"],e["voucher_count"]) for e in read()],
                         [(header, "1", 2), (header, "2", 2)])
        self.assertNotEqual(first["reference"],second["reference"])
        ids = [str(e["id"]) for e in read()]
        for entry in ids:
            for op in ("post", "discard"):
                with self.assertRaisesRegex(erp.Invalid, "모든 품목"):
                    self.write(op, entry=entry)
        self.quantity(100,0,0,100)
        group = dict(manualGroup=header, manualLines=[dict(id=e) for e in ids], manualTotal=133100)
        self.write("post", **group)
        self.quantity(112,0,0,112)
        for entry in ids:
            with self.assertRaisesRegex(erp.Invalid,"모든 품목"):
                self.write("reverse",entry=entry,date="2026-02-02",reason="단독 취소")
        self.assertEqual(sum(e["remaining"] for e in read()),133100)
        self.entry("purchase_return", target=ids[1], qty=1, price=500, tax=50)
        self.assertEqual(sum(e["remaining"] for e in read()),132550)
        with self.assertRaisesRegex(erp.Invalid,"연결된"):
            self.write("reverse", date="2026-02-02", reason="반출 확인", **group)
        self.quantity(112,0,0,112)

    def test_trade_payment_plan(self):
        from psycopg import connect
        from psycopg.rows import dict_row
        from erp_bank_sync import binding, save

        book, bank = self.book(200000), str(uuid4())
        self.write("cash_book",request=bank,name=bank,date="2026-01-15",opening=0)
        link = binding(dict(book=bank,bank="0020",number="000000001815"),"test")
        observed = datetime(2026,2,1,12)
        with connect(self.fixture_db,row_factory=dict_row) as db:
            save(db,link,observed.date(),observed.date(),(observed,0,{}))
        cash = dict(method="cash",book=book)
        planned = dict(method="bank",book=bank)
        for invalid in (None, True, {}, dict(cash,method="credit"), dict(cash,book=bank),
                        dict(cash,book=str(uuid4())), dict(cash,amount=1000)):
            with self.assertRaises(erp.Invalid):
                self.entry("sale", False, paymentPlan=invalid)
        for other in (dict(movement=str(uuid4())), dict(bankRef="x"),dict(bookingBatch="batch"),
                      dict(baljuLine="BM-1",baljuOrder="BM"),dict(extraItems=[{}])):
            with self.assertRaisesRegex(erp.Invalid,"수기 매입"):
                self.entry("sale", False, paymentPlan=cash, **other)
        with self.assertRaisesRegex(erp.Invalid,"기초일"):
            self.entry("sale",False,paymentPlan=planned,date="2026-01-04")
        with self.assertRaisesRegex(erp.Invalid,"수기 매입"):
            self.entry("expense",False,book=book,paymentPlan=cash)

        def entry(key):
            return next(e for e in self.ledger_state()["entries"] if str(e["id"])==key)
        def balance(key):
            return int(next(b["balance"] for b in self.ledger_state()["books"] if str(b["id"])==key))
        sale = self.entry("sale",False,paymentPlan=planned)
        self.assertEqual(entry(sale)["payment_plan"],planned)
        self.assertIsNone(entry(sale)["book_id"])
        key = str(uuid4())
        data = dict(request=key,kind="receipt",party=self.part,book=bank,date="2026-02-01",
                    voucher=sale,parts=[dict(target=sale,amount=132000)],amount=132000,
                    memo="통장 수금 검증",reference=key,paymentMethod="bank")
        with self.assertRaisesRegex(erp.Invalid,"확정된"):
            self.write("voucher_settlement",**data)
        self.write("post",entry=sale)
        self.assertEqual(balance(bank),0)
        self.assertEqual(entry(sale)["remaining"],132000)
        for invalid in ("cash", "wire", None):
            with self.assertRaises(erp.Invalid):
                self.write("voucher_settlement",**dict(data,paymentMethod=invalid))
        self.write("voucher_settlement",**data)
        self.assertEqual(balance(bank),0)
        self.assertIsNone(entry(key)["bank_ref"])
        self.assertEqual(entry(key)["payment_method"],"bank")
        self.write("post",entry=key,settlementGroup=key)
        self.assertEqual((balance(bank),entry(sale)["remaining"]),(132000,0))
        self.assertTrue(self.write("voucher_settlement",**data)["duplicate"])
        with self.assertRaisesRegex(erp.Invalid,"미결 잔액"):
            self.write("voucher_settlement",**dict(data,request=str(uuid4())))
        self.write("reverse",entry=key,settlementGroup=key,reason="검증",date="2026-02-01")
        self.assertEqual((balance(bank),entry(sale)["remaining"]),(0,132000))
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        other = dict(sku=skus[self.code.upper()+"C"], qty=2, price=500, tax=100, memo="컵")
        head = self.entry("purchase",False,paymentPlan=cash,sku=skus[self.code.upper()],
                          oneVoucher=True,extraItems=[other])
        lines = sorted((r for r in self.ledger_state()["entries"] if r["manual_group"]==head),key=lambda r:r["serial"])
        self.assertEqual([e["payment_plan"] for e in lines],[cash,cash])
        self.write("post",manualGroup=head,manualTotal=133100,manualLines=[dict(id=str(e["id"])) for e in lines])
        self.assertEqual(balance(book),200000)
        payment = str(uuid4())
        order = dict(data,request=payment,reference=payment,book=book,paymentMethod="cash",
                     kind="payment",voucher=head,amount=133100,
                     parts=[dict(target=str(e["id"]),amount=e["gross"]) for e in lines])
        self.write("voucher_settlement",**order)
        self.write("post",entry=payment,settlementGroup=payment)
        self.assertEqual(balance(book),66900)
        receipts = [e for e in self.ledger_state()["entries"] if e["settlement_group"]==payment]
        self.assertEqual([e["payment_method"] for e in receipts],["cash","cash"])
        self.quantity(100,0,0,100)

    def test_voucher_settlement(self):
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, cup = skus[self.code.upper()], skus[self.code.upper()+"C"]
        item = dict(sku=cup, qty=2, price=500, tax=100, memo="컵")
        book = self.book()
        for side, kind, sign in [("sale","receipt",1), ("purchase","payment",-1)]:
            header = self.entry(side, False, sku=sku, oneVoucher=True, extraItems=[item], manualStock=self.stock)
            def lines(key, value):
                return sorted((r for r in self.ledger_state()["entries"] if r[key]==value), key=lambda r:r["serial"])
            ids = [str(e["id"]) for e in lines("manual_group", header)]
            self.write("post", manualGroup=header, manualTotal=133100, manualLines=[dict(id=i) for i in ids])
            self.entry(side+"_return", target=ids[1], qty=1, price=500, tax=50)
            prior = self.entry(kind, target=header, price=2000, book=book, date="2026-02-02")
            parts = [dict(target=header,amount=130000),dict(target=ids[1],amount=550)]
            key = str(uuid4())
            params = dict(request=key, kind=kind, party=self.part, date="2026-02-02", reference=key,
                          book=book, voucher=header, memo="전액", amount=130550, parts=parts)
            note = "내부 확인\n<결제>" + "가"*990
            self.assertEqual(len(note), 1000)
            for invalid in (None, 123, ["문구"], "탭\t문자", note+"초"):
                with self.assertRaisesRegex(erp.Invalid, "참고사항"):
                    self.write("voucher_settlement", **dict(params, slipNote=invalid))
            params["slipNote"] = note
            for bad in (dict(kind="payment" if sign==1 else "receipt"), dict(date="2026-02-01"),
                        dict(parts=parts[::-1]), dict(parts=parts[:1],amount=130000), dict(amount=1),
                        dict(voucher=ids[1]), dict(bankRef="fake"), dict(manualStock=self.stock)):
                with self.assertRaises(erp.Invalid):
                    self.write("voucher_settlement", **dict(params, **bad))
            pending = self.entry(kind, False, target=header, price=1, book=book)
            with self.assertRaisesRegex(erp.Invalid,"초안"):
                self.write("voucher_settlement", **params)
            self.write("discard",entry=pending)
            self.write("voucher_settlement", **params)
            self.assertTrue(self.write("voucher_settlement", **params)["duplicate"])
            rows = lines("settlement_group",key)
            self.assertEqual([e["settlement_count"] for e in rows], [2,None])
            self.assertEqual([e["slip_note"] for e in rows], [note, note])
            self.assertEqual([e["memo"] for e in rows], ["전액", "전액"])
            self.assertTrue(all(e["slip_note"] is None for e in lines("manual_group", header)))
            with self.assertRaisesRegex(erp.Invalid, "참고사항"):
                self.write("post", entry=key, settlementGroup=key, slipNote="변경")
            self.assertEqual([(e["gross"],e["bank_ref"],e["state"]) for e in rows],
                             [(130000,None,"draft"),(550,None,"draft")])
            decision = dict(entry=str(rows[1]["id"]),settlementGroup=key)
            for op in ("post","discard"):
                with self.assertRaisesRegex(erp.Invalid,"함께"):
                    self.write(op, entry=decision["entry"])
            with self.assertRaisesRegex(erp.Invalid,"초안"):
                self.entry(kind, False, target=header, price=1, book=book)
            other = self.entry(side)
            bank = dict(target=other, price=130550, book=book, date="2026-02-02",bankRef=uuid4().hex)
            with self.assertRaisesRegex(erp.Invalid,"수기"):
                self.entry(kind,False,**bank)
            post = str(uuid4())
            self.write("post", request=post, **decision)
            self.assertTrue(self.write("post", request=post, **decision)["duplicate"])
            with self.assertRaisesRegex(erp.EntryChanged, "확정"):
                self.write("post", 2, **decision)
            self.assertEqual([e["remaining"] for e in lines("manual_group",header)], [0,0])
            row_ids = {e["id"] for e in rows}
            def total():
                return sum(r["cash"] for r in self.ledger_state()["activity"] if r["id"] in row_ids)
            self.assertEqual(total(), sign*130550)
            self.assertEqual([e["slip_note"] for e in lines("settlement_group", key)], [note, note])
            if side == "sale":
                from io import BytesIO
                from openpyxl import load_workbook
                from workhub_ledger import statement_workbook

                self.write("archive_statement", entry=header, lines=[header], version=0)
                archived = next(r for r in self.ledger_state()["revisions"] if str(r["sale_id"]) == header)
                self.assertNotIn("내부 확인", str(archived["document"]))
                with erp.connect() as db:
                    raw, _ = statement_workbook(db, {"rows": [[header, 132000, 12000, 0, 1],
                                                            [ids[1], 550, 50, 0, 0]]})
                for sheet in load_workbook(BytesIO(raw)):
                    self.assertNotIn("내부 확인", str(list(sheet.values)))
            undo = dict(reason="취소",date="2026-02-02")
            with self.assertRaisesRegex(erp.Invalid,"함께"):
                self.write("reverse",entry=key,**undo)
            self.write("reverse",**decision,**undo)
            self.assertEqual(total(),0)
            self.assertEqual([e["remaining"] for e in lines("manual_group",header)], [130000,550])
            self.assertEqual([e["slip_note"] for e in lines("settlement_group", key)], [note, note])
            del params["slipNote"]
            bank_id = self.entry(kind,False,**bank)
            new = str(uuid4())
            params.update(request=new,reference=new)
            with self.assertRaisesRegex(erp.Invalid,"통장"):
                self.write("voucher_settlement", **params)
            self.write("discard",entry=bank_id)
            self.write("voucher_settlement", **params)
            self.assertEqual([e["slip_note"] for e in lines("settlement_group", new)], [None, None])
            self.write("reverse",entry=prior,**undo)
            with self.assertRaisesRegex(erp.Invalid,"미결 잔액"):
                self.write("post",entry=new,settlementGroup=new)
            self.assertTrue(all(e["state"]=="draft" for e in lines("settlement_group",new)))
            self.write("discard",entry=new,settlementGroup=new)
            self.assertFalse(lines("settlement_group",new))
            self.entry(kind, target=header, price=132000, book=book, date="2026-02-02")
            self.write("voucher_settlement", **dict(params,request=str(uuid4()),parts=parts[1:],amount=550))
            self.quantity(88 if sign==1 else 100,0,0,88 if sign==1 else 100)

    def test_internal_item_memo_slots(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        slots = ["가"*20, "", "<내부>", "메모"*80, "다섯째"]
        for bad in [None, "메모", {}, [], slots[:4], slots+[""], [""]*5,
                    *[[wrong, "", "", "", ""] for wrong in [True, 0, {}, None, "가"*21, "금지\n문자", " ", "x\u2028y"]],
                    ["", "", "가"*161, "", ""], ["", "", "", "", "x"*21]]:
            with self.assertRaisesRegex(erp.Invalid, "품목 메모"):
                self.entry("sale", False, sku=sku, itemMemos=bad)
        for extra in [{"baljuLine":"L"}, {"movement":"m"}, {"quickEntry":True},
                      {"costType":"shipping"}, {"extraItems":[]}, {"bankRef":"test"}]:
            with self.assertRaisesRegex(erp.Invalid, "품목 메모"):
                self.entry("sale", False, sku=sku, itemMemos=slots, **extra)
        sale = self.entry("sale", False, sku=sku, manualStock=self.stock, itemMemos=slots)
        self.quantity(100, 0, 0, 100)
        self.assertEqual(next(e for e in self.ledger_state()["entries"] if str(e["id"]) == sale)["item_memos"], slots)

    def test_internal_slip_and_item_notes_on_trade(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import statement_workbook

        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        common, item = "공통내부검토\n둘째 줄", "품목내부검토 <첫째>"
        slots = ["내부메모1", "", "", "내부메모4", ""]
        sale = self.entry("sale", sku=sku, slipNote=common, itemNote=item, itemMemos=slots)
        row = next(e for e in self.ledger_state()["entries"] if str(e["id"]) == sale)
        self.assertEqual((row["slip_note"], row["item_note"]), (common, item))
        self.assertEqual(row["item_memos"], slots)
        self.write("archive_statement", entry=sale, lines=[sale], version=0)
        archived = next(r for r in self.ledger_state()["revisions"] if str(r["sale_id"]) == sale)
        with erp.connect() as db:
            raw, _ = statement_workbook(db, {"rows": [[sale, 132000, 12000, 132000, 1]]})
        for exported in [archived["document"], *(list(sheet.values) for sheet in load_workbook(BytesIO(raw)))]:
            self.assertNotIn("공통내부검토", str(exported))
            self.assertNotIn("품목내부검토", str(exported))
            self.assertNotIn("내부메모", str(exported))
        copy = self.write("copy_slips", sources=[sale], date="2026-02-02")
        duplicate = next(e for e in self.ledger_state()["entries"] if e["reference"].startswith(copy["prefix"]))
        self.assertIsNone(duplicate["slip_note"])
        self.assertIsNone(duplicate["item_note"])
        self.assertIsNone(duplicate["item_memos"])
        self.quantity(100, 0, 0, 100)

    def test_internal_slip_note(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import statement_workbook

        for bad in [None, 100, ["내용"], "가"*1001, "잘못된\t문자", "비고\x00"]:
            with self.assertRaisesRegex(erp.Invalid, "참고사항"):
                self.entry("sale", False, slipNote=bad)
        note = "사내검토\n<확인>" + "가"*991
        self.assertEqual(len(note), 1000)
        for bad in [None, 1, ["important"], "관리자확인", "very_important "]:
            with self.assertRaisesRegex(erp.Invalid, "중요도"):
                self.entry("sale", False, slipPriority=bad)
        sale = self.entry("sale", False, slipNote=note, memo="상품 적요", slipPriority="very_important",
                          noProof=True, proofBasis=False)
        def read_entry():
            return next(e for e in self.ledger_state()["entries"] if str(e["id"]) == sale)
        self.assertEqual(read_entry()["slip_note"], note)
        self.assertEqual(read_entry()["slip_priority"], "very_important")
        with self.assertRaisesRegex(erp.Invalid, "중요도"):
            self.write("post", entry=sale, slipPriority="normal")
        with self.assertRaisesRegex(erp.Invalid, "참고사항"):
            self.write("post", entry=sale, slipNote="변경")
        self.write("post", entry=sale)
        entry = read_entry()
        self.assertEqual(entry["slip_priority"], "very_important")
        self.assertIs(entry["no_proof"], True)
        self.assertEqual((entry["slip_note"], entry["memo"]), (note, "상품 적요"))
        self.write("archive_statement", entry=sale, lines=[sale], version=0)
        archived = next(r for r in self.ledger_state()["revisions"] if str(r["sale_id"])==sale)
        self.assertNotIn("사내검토", str(archived["document"]))
        self.assertNotIn("very_important", str(archived["document"]))
        for label in ("no_proof", "noProof", "proofBasis", "증빙없음"):
            self.assertNotIn(label, str(archived["document"]))
        with erp.connect() as db:
            raw, _ = statement_workbook(db, {"rows": [[sale, 132000, 12000, 132000, 1]]})
        for sheet in load_workbook(BytesIO(raw)):
            self.assertNotIn("사내검토", str(list(sheet.values)))
            self.assertNotIn("very_important", str(list(sheet.values)))
        copy = self.write("copy_slips", sources=[sale], date="2026-02-02")
        duplicate = next(e for e in self.ledger_state()["entries"] if e["reference"].startswith(copy["prefix"]))
        self.assertIsNone(duplicate["slip_note"])
        self.assertIsNone(duplicate["slip_priority"])
        self.assertIsNone(duplicate["no_proof"])
        self.quantity(100,0,0,100)

    def test_copy_selection_to_drafts(self):
        sale = self.entry("sale")
        expense = self.entry("expense", book=self.book(), price=300)
        stale = self.entry("purchase", post=False)
        args = dict(sources=[sale, expense], date="2026-02-02")
        token = str(uuid4())
        for sources in ([], [sale, sale], [sale, stale], [sale] * 51):
            with self.assertRaises(erp.Invalid):
                self.write("copy_slips", sources=sources, date=args["date"])
        first = self.write("copy_slips", request=token, **args)
        retry = self.write("copy_slips", request=token, **args)
        self.assertTrue(retry["duplicate"])
        self.assertEqual(first["prefix"], retry["prefix"])
        with erp.connect() as db:
            copies = db.execute("SELECT * FROM erp.ledger_entry WHERE reference LIKE %s ORDER BY reference",
                                ("CP-20260202-" + token.replace("-", "")[:10] + "-%",)).fetchall()
        self.assertEqual([r["kind"] for r in copies], ["sale", "expense"])
        self.assertTrue(all(r["state"] == "draft" and not r["manual_stock_id"] for r in copies))
        self.assertEqual([r["gross"] for r in copies], [132000, 300])
        self.quantity(100, 0, 0, 100)
        self.write("reverse", entry=sale, date="2026-02-02", reason="다시 입력")
        with self.assertRaises(erp.Invalid):
            self.write("copy_slips", **args)
        from workhub_ledger import discarded_list, entry_history
        for copy, origin in zip(copies, args["sources"]):
            self.write("discard", entry=str(copy["id"]))
            with erp.connect() as db:
                query = {"dateBasis":"trade","from":args["date"],"to":args["date"],"query":copy["reference"]}
                discarded = discarded_list(db, query)["items"]
                history = entry_history(db, {"entry": str(copy["id"])})
                linked = [e for e in entry_history(db, {"entry":origin})["events"] if e["label"] == "선택 복사로 초안 작성"]
                self.assertEqual(len(linked), 1)
                self.assertIn(copy["reference"], linked[0]["note"])
                self.assertIn("현재 상태 폐기", linked[0]["note"])
            self.assertEqual(history["copyOrigin"], {"id": origin, "canceled": origin == sale})
            self.assertEqual([(str(row["id"]),row["copied"],row["copy_origin_id"]) for row in discarded],
                             [(str(copy["id"]), True, origin)])

    def test_booking_ten_won_manual_candidate(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        self.entry("purchase",False,sku=sku,qty=1,price=2961,tax=299)
        with self.assertRaisesRegex(erp.Invalid,"기존 전표 후보"):
            self.entry("purchase",False,sku=sku,qty=1,price=2961,tax=296,reviewedCandidates=[],
                       baljuLine=self.code,baljuOrder="TEST",baljuAmount=3257)
        self.quantity(100,0,0,100)

    def test_manual_product_batch_rounds_each_sku_before_due_plan(self):
        self.write("sku", code=self.code+"X", name="덮개", safety=0, unit="개", warehouse="본창고")
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, lid = skus[self.code.upper()], skus[self.code.upper()+"X"]
        plan = dict(planned=datetime.now(erp.KST).date().isoformat(), amount=6520, note="예정")
        second = dict(sku=lid, qty=1, price=2961, tax=296, memo="덮개")
        args = dict(sku=sku, qty=1, price=2961, tax=296, oneVoucher=True, extraItems=[second])
        with self.assertRaisesRegex(erp.Invalid, "전액"):
            self.entry("purchase", False, duePlan=dict(plan, amount=6514), **args)
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · 품목별 10원"):
            self.entry("purchase", False, **dict(args, extraItems=[dict(second, tax=0)]))
        self.assertFalse(any(
            str(r["sku_id"]) == sku for r in self.ledger_state()["entries"]))
        head = self.entry("purchase", False, duePlan=plan, **args)
        rows = [r for r in self.ledger_state()["entries"] if r["manual_group"] == head]
        self.assertEqual([(r["quantity"], r["price"], r["tax"], r["gross"]) for r in rows],
                         [(1, 2961, 299, 3260)] * 2)
        import workhub_ledger
        posted = self.entry("purchase", sku=sku, qty=1, price=2961, tax=296)
        with erp.connect() as db:
            prior = workhub_ledger.last_trade(db, self.part, sku, "purchase", "2026-02-01")
        self.assertEqual((str(prior["id"]), prior["gross"], prior["reviewed_amount"]), (posted, 3260, 3257))
        for qty, price, tax, expected in [(3, 1001, 300, 297), (1, 2961, 294, 299), (1, 2961, 299, 299)]:
            key = self.entry("sale", False, sku=sku, qty=qty, price=price, tax=tax)
            row = next(r for r in self.ledger_state()["entries"] if str(r["id"]) == key)
            self.assertEqual((row["tax"], row["gross"]), (expected, qty * price + expected))
        self.quantity(100,0,0,100)

    def test_copy_ten_won_tax_and_linked_duplicate(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        sale = self.entry("sale", qty=1, price=2961, tax=296)
        buy = self.entry("purchase", qty=3, price=1001, tax=300)
        freight = self.entry("purchase", qty=1, price=3257, tax=0, costType="shipping")
        before = {r["id"]:r["gross"] for r in self.ledger_state()["entries"]}
        result = self.write("copy_slips", sources=[sale,buy,freight], date="2026-02-02")
        rows = self.ledger_state()["entries"]
        copies = sorted((r for r in rows if r["reference"].startswith(result["prefix"])),key=lambda r:r["reference"])
        self.assertEqual([(r["price"],r["tax"],r["gross"]) for r in copies],
                         [(2961,299,3260),(1001,297,3300),(3257,0,3257)])
        self.assertTrue(all(r["state"]=="draft" for r in copies))
        self.assertEqual([r["copy_origin_id"] for r in copies], [str(sale), str(buy), str(freight)])
        self.assertEqual(before,{r["id"]:r["gross"] for r in rows if r["id"] in before})
        self.entry("purchase",False,sku=sku,qty=1,price=2961,tax=296,
                   baljuLine=self.code,baljuOrder="TEST",baljuAmount=3257)
        with self.assertRaisesRegex(erp.Invalid,"발주모아"):
            self.entry("purchase",False,sku=sku,qty=1,price=2961,tax=299)
        self.quantity(100,0,0,100)

    def test_copy_manual_charges_keep_type_and_tax_once(self):
        sale = self.entry("sale", costType="shipping", qty=1, price=2900, tax=290)
        buy = self.entry("purchase", costType="fee", qty=1, price=500, tax=0)
        args = dict(request=str(uuid4()), sources=[sale,buy], date="2026-02-02")
        result = self.write("copy_slips", **args)
        self.assertTrue(self.write("copy_slips", **args)["duplicate"])
        rows = sorted((e for e in self.ledger_state()["entries"] if e["reference"].startswith(result["prefix"])),
                      key=lambda e:e["reference"])
        self.assertEqual([e["copy_origin_id"] for e in rows], [sale, buy])
        self.assertEqual([(e["kind"],e["cost_type"],e["quantity"],e["tax"],e["gross"]) for e in rows],
                         [("sale","shipping",1,290,3190), ("purchase","fee",1,0,500)])
        for e in rows:
            self.assertEqual(e["state"],"draft")
            self.assertFalse(any(e[k] for k in ("sku_id","manual_stock_id","movement_id","booking_batch","balju_order")))
            self.write("post",entry=str(e["id"]))
        self.quantity(100,0,0,100)

    def test_copy_retry_leaves_original_stock_untouched(self):
        with erp.connect() as db:
            sku = str(db.execute("SELECT sku_id FROM erp.stock_key WHERE id=%s", (self.stock,)).fetchone()["sku_id"])
        source = self.entry("sale", sku=sku, manualStock=self.stock)
        self.quantity(88, 0, 0, 88)
        token = str(uuid4())
        gate = threading.Barrier(2)

        def attempt(_):
            gate.wait(timeout=10)
            return self.write("copy_slips", request=token, sources=[source], date="2026-02-03")

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(attempt, [0, 1]))
        self.assertEqual(sum(bool(r.get("duplicate")) for r in results), 1)
        copies = [e for e in self.ledger_state()["entries"] if e["reference"].startswith(results[0]["prefix"])]
        self.assertEqual(len(copies), 1)
        self.assertEqual(str(copies[0]["sku_id"]), sku)
        self.assertEqual(copies[0]["copy_origin_id"], str(source))
        self.assertIsNone(copies[0]["manual_stock_id"])
        self.quantity(88, 0, 0, 88)

    def test_copy_rejects_order_only_reference(self):
        # Simulate an older entry where the order number survived without a line ID.
        import psycopg
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        sale = self.entry("sale", sku=sku)
        expense = self.entry("expense", book=self.book(), price=300)
        with psycopg.connect(self.fixture_db) as db:
            db.execute("UPDATE erp.ledger_entry SET balju_order = %s WHERE id = %s", ("QA-ORDER", sale))
        token = str(uuid4())
        with self.assertRaises(erp.Invalid):
            self.write("copy_slips", request=token, sources=[expense, sale], date="2026-02-02")
        with erp.connect() as db:
            self.assertFalse(db.execute("SELECT id FROM erp.action WHERE id=%s OR payload->>'groupRequest'=%s",
                                        (token, token)).fetchall())

    def test_copy_selection_locked_or_linked(self):
        report, party, linked = self.closing_setup()
        with self.assertRaises(erp.Invalid):
            self.write("copy_slips", sources=[linked], date="2026-02-02")
        current = datetime.now(erp.KST).date().isoformat()
        source = self.entry("sale", party=party, date=current)
        self.closing_review(report, self.closing_review(report)[0]["version"])
        expense = self.entry("expense", book=self.book(), price=300)
        token = str(uuid4())
        with self.assertRaisesRegex(erp.Invalid, "마감"):
            self.write("copy_slips", request=token, sources=[expense, source], date="2026-02-01")
        with erp.connect() as db:
            self.assertFalse(db.execute("SELECT id FROM erp.action WHERE id=%s OR payload->>'groupRequest'=%s",
                                        (token, token)).fetchall())
        with self.assertRaises(erp.Invalid):
            self.write("copy_slips", sources=[expense], date="2999-01-01")

    def test_readonly_voucher_events_and_discarded_list(self):
        from workhub_ledger import entry_history, discarded_list
        day = datetime.now(erp.KST).date().isoformat()
        sale = self.entry("sale")
        self.write("archive_statement", actor=2, entry=sale, lines=[sale], version=0)
        with self.assertRaises(erp.EntryChanged):
            self.write("reverse", actor=3, entry=sale, date="2026-02-02", reason="미확인", statementVersions={sale: True})
        self.write("reverse", actor=3, entry=sale, date="2026-02-02", reason="정정", statementVersions={sale: 1})
        draft = self.entry("expense", post=False, book=self.book(), memo="보류 "+self.code)
        self.write("discard", actor=4, entry=draft)
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            events = entry_history(db, {"entry": sale})["events"]
            self.assertEqual([r["label"] for r in events], ["전표 등록", "장부 확정", "명세서 1차 보관", "전표 취소"])
            self.assertEqual([r["actor"] for r in events], [1, 1, 2, 3])
            self.assertIn("정정", events[-1]["note"])
            args = {"from": day, "to": day, "query": self.code.upper()}
            result = discarded_list(db, args)
            self.assertFalse(result["more"])
            self.assertEqual([str(r["id"]) for r in result["items"]], [draft])
            self.assertEqual(discarded_list(db, dict(args, query=sale))["items"], [])
            self.assertEqual(entry_history(db, {"entry": draft})["events"][-1]["label"], "초안 폐기")
            self.assertEqual(discarded_list(db, {"from": day, "to": day})["items"][0]["reviewer"], 4)
            with self.assertRaises(erp.Invalid):
                discarded_list(db, dict(args, to="2000-01-01"))

    def test_discarded_trade_day(self):
        from workhub_ledger import discarded_list
        first, last = "2026-01-31", "2026-02-01"
        ids = []
        for day in ("2026-01-30", first, last, "2026-02-02"):
            key = self.entry("sale", False, date=day, memo="폐기 "+self.code)
            self.write("discard", entry=key)
            ids.append(key)
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            args = {"from": first, "to": last, "query": self.code}
            result = discarded_list(db, dict(args, dateBasis="trade"))
            self.assertEqual(result["dateBasis"], "trade")
            self.assertEqual([str(r["id"]) for r in result["items"]], [ids[2], ids[1]])
            same = discarded_list(db, dict(args, dateBasis="trade", to=first))
            self.assertEqual([str(r["id"]) for r in same["items"]], [ids[1]])
            default = discarded_list(db, args)
            self.assertEqual(default, discarded_list(db, dict(args, dateBasis="discarded")))
            self.assertEqual(default["dateBasis"], "discarded")
            with self.assertRaises(erp.Invalid):
                discarded_list(db, dict(args, dateBasis="unknown"))

    def test_discarded_register_numbers(self):
        from workhub_ledger import discarded_list
        day = datetime.now(erp.KST).date().isoformat()
        book = self.book()
        profile = dict(book=book, bookNo=79142836, revision=0, manager="담당", note="확인")
        self.write("book_profile", **profile)
        first = self.entry("expense", post=False, book=book)
        self.write("discard", actor=4, entry=first)
        self.write("book_profile", **dict(profile, revision=1, bookNo=79142837))
        other = self.entry("sale", post=False, memo="79142837")
        self.write("discard", actor=4, entry=other)
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            def find(term, field="all"):
                return discarded_list(db, {"from": day, "to": day, "query": term, "field": field})["items"]
            matches = find("79142837", "book")
            self.assertEqual([str(r["id"]) for r in matches], [first])
            self.assertEqual(matches[0]["book_no"], 79142837)
            self.assertFalse({"payload", "manager", "note"} & set(matches[0]))
            self.assertFalse(find("79142836", "book"))
            self.assertFalse(find("7914283", "book"))
            self.assertEqual({str(r["id"]) for r in find("79142837")}, {first, other})
            serial = str(matches[0]["serial"])
            self.assertEqual([str(r["id"]) for r in find(serial, "serial")], [first])
            self.assertFalse(find("0"+serial, "serial"))
            self.assertIn(other, [str(r["id"]) for r in find(self.code, "party")])
            self.assertFalse(find(self.code[:-1], "party"))
            with self.assertRaises(erp.Invalid):
                find("1", "payload")
            with self.assertRaises(erp.Invalid):
                find("", "serial")

    def test_discarded_staff_scope_matches_entry_history(self):
        import json
        from email.message import Message
        from io import BytesIO
        from unittest.mock import Mock

        draft = self.entry("sale", False, memo=self.code)
        self.write("discard", actor=4, entry=draft)
        day = datetime.now(erp.KST).date().isoformat()
        staff = [{"id":1,"name":"작성 <직원>"},{"id":4,"name":"폐기 담당"},{"id":8,"name":"다른 직원"}]
        def query(permissions, directory=staff, op="discarded_list"):
            handler = Mock(path="/api/erp", headers=Message())
            handler.erp_stock_staff.return_value = directory
            params = {"from":day,"to":day,"query":draft} if op=="discarded_list" else {"entry":draft}
            body = json.dumps(dict(params, op=op, actor=3)).encode()
            handler.headers["Content-Type"] = "application/json"
            handler.headers["X-Workhub-ERP"] = "1"
            handler.headers["Content-Length"] = str(len(body))
            handler.rfile = BytesIO(body)
            erp.handle(handler, {"permissions":permissions,"id":3}, post=True)
            if "erp_finance_view" not in permissions:
                self.assertEqual(handler.send_json.call_args.args[1], 403)
                handler.erp_stock_staff.assert_not_called()
                return
            if not {"erp_view","erp_manage"} <= set(permissions):
                handler.erp_stock_staff.assert_not_called()
            else:
                handler.erp_stock_staff.assert_called_once_with()
            result = json.loads(handler.send_bytes.call_args.args[0])
            self.assertNotIn("다른 직원", str(result))
            return result["items"][0] if op=="discarded_list" else result["events"]

        query(["erp_view","erp_manage"])
        for extra in ([], ["erp_view"], ["erp_manage"], ["erp_finance_write","erp_view"]):
            rights = ["erp_finance_view", *extra]
            row = query(rights)
            self.assertEqual((row["author"],row["reviewer"]), (1,4))
            self.assertFalse({"authorName","reviewerName"} & row.keys())
            self.assertTrue(all("actorName" not in e for e in query(rights,op="entry_history")))
        rights = ["erp_finance_view","erp_view","erp_manage"]
        row = query(rights)
        self.assertEqual([row["authorName"],row["reviewerName"]],
                         [e["actorName"] for e in query(rights,op="entry_history")])
        limited = query(rights,staff[:1])
        self.assertEqual(limited["authorName"], "작성 <직원>")
        self.assertNotIn("reviewerName", limited)
        self.assertNotIn("authorName", query(rights,staff+[{"id":1,"name":"중복"}]))

    def test_discarded_voucher_matches_only_verified_group(self):
        from workhub_ledger import discarded_list
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        item = dict(sku=skus[self.code.upper()+"C"], qty=2, price=500, tax=100, memo="컵")
        ref = "QA-"+self.code
        group = self.entry("sale", False, sku=skus[self.code.upper()], oneVoucher=True,
                           reference=ref, extraItems=[item])
        ids = [str(e["id"]) for e in sorted(self.ledger_state()["entries"], key=lambda e:e["serial"])
               if e["manual_group"] == group]
        self.write("discard", manualGroup=group, manualLines=[dict(id=i) for i in ids], manualTotal=133100)
        other = self.entry("sale", False, reference=ref+"-03", memo=ref)
        self.write("discard", entry=other)
        day = datetime.now(erp.KST).date().isoformat()
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            def find(term, field="voucher"):
                return discarded_list(db, {"from":day,"to":day,"field":field,"query":term})["items"]
            rows = find(ref.lower())
            self.assertEqual({str(r["id"]) for r in rows}, set(ids))
            self.assertTrue(all(r["voucher_ref"] == ref for r in rows))
            self.assertEqual(len(find(ref, "reference")), 1)
            self.assertEqual(len(find(ref+"-02", "reference")), 1)
            self.assertFalse(find(ref+"-02"))
            self.assertEqual(str(find(ref+"-03")[0]["id"]), other)

    def test_discarded_reference_is_exact_and_ignores_memo(self):
        from workhub_ledger import discarded_list
        ref = "SB-01-" + self.code
        first = self.entry("sale", False, reference=ref)
        second = self.entry("sale", False, reference=ref+"0", memo=ref)
        for draft in (first, second):
            self.write("discard", entry=draft)
        day = datetime.now(erp.KST).date().isoformat()
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            def find(term):
                return {str(r["id"]) for r in discarded_list(db, {"from":day, "to":day,
                    "field":"reference", "query":term})["items"]}
            self.assertEqual(find(ref.lower()), {first})
            self.assertEqual(find(ref+"0"), {second})
            self.assertFalse(find(ref[:-1]))
            self.assertFalse(find("%"))
            with self.assertRaises(erp.Invalid):
                find("")

    def test_discarded_product_lookup_uses_ledger_sku_not_memo_or_party(self):
        from workhub_ledger import discarded_list
        code = "D"+self.code
        name = "유리 뚜껑 "+self.code
        self.write("sku", code=code, name=name, safety=0, unit="개", warehouse="본창고")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == code.upper()))
        source = self.entry("sale", sku=sku)
        sale = self.entry("sale", False, sku=sku, qty=1, price=2961, tax=296, itemNote="내부 전용")
        returned = self.entry("sale_return", False, target=source, qty=2, tax=2000)
        other = self.entry("purchase", False, memo=code)
        for draft in (sale, returned, other):
            self.write("discard", entry=draft)
        day = datetime.now(erp.KST).date().isoformat()
        with erp.connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            def find(term, field="all"):
                rows = discarded_list(db, {"from":day,"to":day,"field":field,"query":term})["items"]
                return {str(row["id"]):row for row in rows}
            matches = find(code.lower(),"sku")
            self.assertEqual(set(matches), {sale, returned})
            self.assertEqual(set(find(name)), set(matches))
            self.assertEqual(set(find(code)), {sale, returned, other})
            self.assertFalse(find(code[:-1],"sku"))
            self.assertFalse(find(self.code,"sku"))
            self.assertIsNone(find(code)[other]["sku_code"])
            self.assertIsNone(find(code)[other]["quantity"])
            for key, expected in [(sale,(1,2961,299,3260)),(returned,(2,10000,2000,22000))]:
                item = matches[key]
                self.assertEqual((item["sku_code"],item["sku_name"],item["unit"]),(code.upper(),name,"개"))
                self.assertEqual((item["quantity"],item["price"],item["tax"],item["gross"]),expected)
                self.assertFalse({"payload","item_note","slip_note","sku_id"} & set(item))

    def test_charge_ledger_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import journal_workbook

        book = self.book()
        for side, charge, name, movement in (("sale", "shipping", "택배비", "반입"),
                                              ("purchase", "fee", "수수료", "반출")):
            original = self.entry(side, costType=charge, qty=1, price=2961, tax=296)
            reduction = self.entry(side+"_return", target=original, qty=1, price=2961, tax=296)
            self.write("reverse", entry=reduction, date="2026-02-02", reason="감액 취소")
            ordinary = self.entry(side, qty=1, price=3000, tax=300, memo="택배비 포함")
            paid = self.entry("receipt" if side == "sale" else "payment",
                              target=original, book=book, price=3257, date="2026-02-02")
            picks = [[original,1], [reduction,1], [reduction,-1], [ordinary,1]]

            def export(rows, report=None, detail=True):
                with erp.connect() as db:
                    raw, _ = journal_workbook(db, dict(op="ledger_xlsx", rows=rows, detail=detail,
                                                       itemReport=report, memoMode="both"))
                return load_workbook(BytesIO(raw)).active

            credit = movement+" · "+name+" 감액"
            sheet = export(picks+[[paid,1]])
            self.assertEqual([sheet.cell(i,5).value for i in (3,4)], [credit, "취소 · "+credit])
            self.assertEqual(sheet["E6"].value, "수금" if side == "sale" else "지급")
            self.assertIsNone(sheet["K6"].value)
            self.assertEqual(export([[reduction,1]], detail=False)["E2"].value, credit)
            lines = export(picks, "lines")
            for table in (sheet, lines):
                for col, value in (("H",1), ("J",3000)):
                    self.assertEqual([table[col+str(i)].value for i in range(2,6)], [None,None,None,value])
            self.assertEqual([sheet["K"+str(i)].value for i in (2,3,4)], [296,296,-296])
            self.assertEqual([sheet["M"+str(i)].value for i in (2,3,4)], [3257,3257,-3257])
            self.assertEqual([lines["N"+str(i)].value for i in (2,3,4)], [3257,-3257,3257])
            self.assertEqual([lines["K3"].value,lines["L3"].value], [-2961,-296])
            self.assertEqual(list(lines.parent["순매입·순매출"].values)[1][1:], (4,5961,596,6557,1))
            for compact, detail in ((False, True), (False, False), (True, False)):
                with erp.connect() as db:
                    raw, _ = journal_workbook(db, dict(op="journal_xlsx", rows=picks+[[paid,1]],
                                                       detail=detail, compact=compact))
                journal = load_workbook(BytesIO(raw)).active
                base, payment = ("매출","입금") if side == "sale" else ("매입","출금")
                self.assertEqual([journal.cell(i,3 if compact else 4).value for i in range(2,7)],
                                 [base+" · "+name,credit,"취소 "+credit,base,payment])
                self.assertEqual([journal.cell(i,6 if side == "sale" else 7).value for i in (3,4)],
                                 [-3257,3257])
                if detail:
                    self.assertEqual([list(row)[11:] for row in list(journal.values)[1:4]],
                                     [[None]*5+[2961,296], [None]*5+[-2961,-296], [None]*5+[2961,296]])
                    self.assertIsNone(journal["R6"].value)

            # Do not turn a partial refund or carry into another taxable cost.
            day = "2026-02-02"
            refund = side == "sale"
            source = self.entry(side+"_return", date=day, target=original, qty=1, price=2961, tax=296,
                                returnMode="refund" if refund else "carry", returnCredit=3257)
            destination = dict(book=book) if refund else dict(target=self.entry(
                side, date=day, qty=1, price=4000, tax=400, costType="shipping"))
            use = self.entry(side+("_refund" if refund else "_credit"), date=day, price=1257,
                             creditSource=source, **destination)
            self.write("reverse", entry=use, date=day, reason="처리 취소")
            pair = [[use,1],[use,-1]]
            description = ("환불 출금" if refund else "매입 차감")+" · "+name+" 감액"
            ledger = list(export(pair).values)[1:]
            self.assertEqual([r[4] for r in ledger], [description, "취소 · "+description])
            self.assertEqual([r[5:11] for r in ledger], [(None,)*6]*2)
            self.assertEqual([r[-3] for r in ledger], [1257,-1257])
            with erp.connect() as db:
                raw, _ = journal_workbook(db, dict(op="journal_xlsx", rows=pair, detail=True))
            uses = list(load_workbook(BytesIO(raw)).active.values)[1:]
            self.assertEqual([r[3] for r in uses], [description, "취소 "+description])
            self.assertEqual([r[11:] for r in uses], [(None,)*7]*2)
            self.assertEqual([r[6 if refund else 7] for r in uses], [1257,-1257])
        self.quantity(100,0,0,100)

    def test_period_item_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import journal_workbook
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()))
        sale = self.entry("sale",sku=sku,memo="=1+1")
        incoming = self.entry("sale_return",target=sale,qty=3,tax=3000)
        purchase = self.entry("purchase",memo="수기")
        outgoing = self.entry("purchase_return",target=purchase,qty=2,tax=2000)
        pay = self.entry("receipt",target=sale,book=self.book(),price=100)
        self.write("reverse",entry=incoming,date="2026-02-02",reason="확인")
        with erp.connect() as db:
            def export(**kwargs):
                params = dict(op="ledger_xlsx", rows=[[sale,1],[incoming,1],[incoming,-1],[purchase,1],[outgoing,1]],
                              detail=True, itemReport="lines", memoMode="both")
                content, filename = journal_workbook(db, dict(params, **kwargs))
                self.assertIn("기간별 거래품목", filename)
                return load_workbook(BytesIO(content)).active
            for bad in (dict(detail=False),dict(itemReport=1),dict(rows=[[pay,1]]),dict(itemReport="summary")):
                with self.assertRaises(erp.Invalid):
                    export(**bad)
            sheet = export()
            self.assertEqual((sheet.title,sheet.max_row,sheet.max_column),("기간별 거래품목",6,14))
            self.assertEqual(list(sheet.parent["순매입·순매출"].values)[1:], [
                ("순매입", 2, 100000, 10000, 110000, 2),
                ("순매출", 3, 120000, 12000, 132000, 0)])
            self.assertEqual((sheet["M2"].value,sheet["M2"].data_type),("=1+1","s"))
            self.assertEqual([sheet.cell(i,8).value for i in range(2,7)], [12,-3,3,12,-2])
            self.assertEqual([sheet.cell(3,i).value for i in (10,11,12,14)], [10000,-30000,-3000,-33000])
            self.assertEqual(sheet["N4"].value,33000)
            self.assertEqual(export(memoMode="hide")["M6"].value,-22000)
            sheet = export(memoMode="fallback")
            self.assertIsNone(sheet["M2"].value)
            self.assertEqual(sheet["M5"].value,"수기")
            raw, filename = journal_workbook(db,dict(op="ledger_xlsx",detail=True,itemReport="summary",
                memoMode="hide",rows=[[sale,1],[incoming,1]]))
            self.assertIn("품목별 거래집계",filename)
            summary = load_workbook(BytesIO(raw)).active
            self.assertEqual(summary.max_row,2)
            self.assertEqual(summary["A2"].value,self.code.upper())
            self.assertEqual([summary.cell(2,i).value for i in range(4,8)], [0,9,99000,0])
            self.assertEqual(list(summary.parent["순매입·순매출"].values)[1:], [
                ("순매출", 2, 90000, 9000, 99000, 0)])
            self.assertEqual(list(summary.parent["거래처별 검산"].values)[1:], [
                (self.code.upper(), "다온유통", "순매출", 2, 90000, 9000, 99000)])

    def test_ledger_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import journal_workbook
        self.assertEqual(erp.OPERATIONS["ledger_xlsx"], "erp_finance_view")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()))
        sale = self.entry("sale",sku=sku,memo="=1+1")
        purchase = self.entry("purchase")
        draft = self.entry("sale",post=False)
        cash = self.entry("income",book=self.book(),price=500)
        self.write("reverse",entry=sale,date="2026-02-02",reason="검증")
        with erp.connect() as db:
            def export(rows,detail=True,mode="both"):
                content,filename = journal_workbook(db,dict(op="ledger_xlsx",rows=rows,detail=detail,memoMode=mode))
                self.assertIn("거래처원장",filename)
                return load_workbook(BytesIO(content)).active
            for key in (cash,draft):
                with self.assertRaises(erp.Invalid):
                    export([[key,1]])
            with self.assertRaises(erp.Invalid):
                export([[sale,1]],mode="wrong")
            ws = export([[sale,-1],[sale,1],[purchase,1]])
            self.assertEqual((ws["L2"].value,ws["L2"].data_type),("=1+1","s"))
            self.assertEqual((ws["H2"].value,ws["K2"].value,ws["M2"].value),(-12,-12000,-132000))
            self.assertEqual((ws["N2"].value,ws["N3"].value,ws["O4"].value),(-132000,132000,132000))
            self.assertIsNone(export([[sale,1]],mode="fallback")["L2"].value)
            self.assertEqual(export([[sale,1]],mode="hide").max_column,14)
            self.assertEqual(export([[sale,1]],False).max_column,8)

    def test_automatic_slip_reference(self):
        auto = dict(reference="", autoReference=True)
        sale = self.entry("sale", **auto)
        keys = [sale, self.entry("sale_return", False, target=sale, **auto)]
        buy = self.entry("purchase", **auto)
        keys.extend([buy, self.entry("purchase_return", False, target=buy, **auto)])
        book = self.book()
        for kind in ("income", "expense"):
            keys.append(self.entry(kind, False, book=book, quickEntry=True, **auto))
        for bad in (dict(autoReference=1), dict(reference="이미 입력"), dict(baljuLine="X"),
                    dict(baljuOrder="X"), dict(movement=str(uuid4())), dict(bankRef="Y")):
            with self.assertRaisesRegex(erp.Invalid, "자동번호"):
                self.entry("sale", False, **dict(auto, **bad))
        rows = {str(e["id"]): e for e in self.ledger_state()["entries"]}
        self.assertEqual(len({rows[k]["reference"] for k in keys}), 6)
        for key in keys:
            self.assertRegex(rows[key]["reference"], r"^SB-[0-9]{8,}$")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        source = self.entry("purchase", sku=sku, baljuOrder="QA-AUTO", baljuLine=self.code, baljuAmount=132000)
        with self.assertRaisesRegex(erp.Invalid, "자동번호"):
            self.entry("purchase_return", False, target=source, **auto)
        with self.assertRaisesRegex(erp.Invalid, "발주모아"):
            self.entry("purchase", False, sku=sku, manualStock=self.stock, **auto)
        self.quantity(100,0,0,100)

    def test_automatic_slip_reference_race(self):
        def write(request):
            return self.write("draft", request=request, kind="sale", date="2026-02-01",
                              party=self.part, qty=1, price=500, tax=0, memo="동시 입력",
                              reference="", autoReference=True)
        ids = [str(uuid4()) for _ in range(3)]
        with ThreadPoolExecutor(4) as pool:
            results = list(pool.map(write, ids + ids[:1]))
        self.assertEqual(sum(bool(r.get("duplicate")) for r in results), 1)
        saved = [e for e in self.ledger_state()["entries"] if str(e["id"]) in ids]
        self.assertEqual(len(saved), 3)
        self.assertEqual(len({e["reference"] for e in saved}), 3)

    def test_automatic_slip_reference_group(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        self.entry("sale", False)
        with erp.connect() as db:
            n = db.execute("SELECT max(serial) AS n FROM erp.ledger_entry").fetchone()["n"]
        self.entry("purchase", False, reference=f"sb-{n+2:08d}-02")
        second = dict(sku=skus[self.code.upper()+"B"], memo="두 번째", qty=1, price=500, tax=0)
        group = self.entry("sale", False, reference="", autoReference=True, oneVoucher=True,
                           sku=skus[self.code.upper()], extraItems=[second])
        rows = [r for r in self.ledger_state()["entries"] if r["manual_group"] == group]
        self.assertEqual(len(rows), 2)
        self.assertEqual({r["voucher_ref"] for r in rows}, {f"SB-{n+3:08d}"})
        self.assertEqual({r["reference"] for r in rows}, {f"SB-{n+3:08d}", f"SB-{n+3:08d}-02"})
        lines = [dict(id=str(r["id"])) for r in sorted(rows, key=lambda e: e["serial"])]
        self.write("post", manualGroup=group, manualLines=lines, manualTotal=132500)
        self.assertEqual(sum(r["remaining"] for r in self.ledger_state()["entries"]
                             if r["manual_group"] == group), 132500)

    def test_quick_revision_preserves_category_versions_and_order(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        name = uuid4().hex[:10]
        first, second, renamed = (str(uuid4()) for _ in range(3))
        base = dict(name=name, note="범주 검산", retired=False)
        self.write("slip_category", request=first, kind="memo", revision=0, **base)
        self.write("slip_category", request=second, kind="budget", revision=0, **base)
        self.write("slip_category", request=renamed, kind="memo", revision=1,
                   category=first, **dict(base, name=name+" 변경"))
        book = self.book()
        for kind, selection in (("sale", [second, renamed]), ("purchase", renamed),
                                ("income", [renamed]), ("expense", "")):
            key, new = str(uuid4()), str(uuid4())
            fields = dict(kind=kind, date="2026-02-02", reference=key, memo="수정 전", price=2961,
                          slipCategory=selection, quickEntry=True)
            trade = kind in ("sale", "purchase")
            if trade:
                fields.update(qty=1, tax=296, party=self.part, sku=sku)
            else:
                fields.update(book=book)
            self.write("draft", request=key, **fields)

            def current():
                return next(r for r in self.ledger_state()["entries"] if r["reference"] == key)

            old = current()
            self.assertTrue(old["quick_editable"])
            self.assertEqual(old.get("quick_category_version", ""), selection)
            change = dict(fields, replacesQuick=key, memo="수정 후")
            for invalid in ("", first, second, renamed, [renamed], [renamed, second], [second, second]):
                if invalid != selection:
                    with self.assertRaises(erp.Invalid):
                        self.write("draft", **dict(change, slipCategory=invalid))
            change.pop("slipCategory")
            if selection:
                with self.assertRaises(erp.Invalid):
                    self.write("draft", **change)
                change["slipCategory"] = selection
            self.assertEqual(str(current()["id"]), key)
            self.assertTrue(self.write("draft", request=new, **change)["saved"])
            self.assertTrue(self.write("draft", request=new, **change)["duplicate"])
            amended = current()
            self.assertEqual(str(amended["id"]), new)
            self.assertEqual(amended["gross"], 3260 if trade else 2961)
            for field in ("slip_category", "slip_categories", "quick_category_version"):
                self.assertEqual(amended.get(field), old.get(field))
            if kind == "sale":
                self.assertEqual([r["category"] for r in amended["slip_categories"]], [second, first])
                self.write("slip_category", kind="budget", category=second, revision=1, **dict(base, retired=True))
                stale = current()
                self.assertFalse(stale["quick_editable"])
                self.assertTrue(stale["quick_category_stale"])
                self.assertNotIn("quick_category_version", stale)
                with self.assertRaises(erp.Invalid):
                    self.write("draft", **dict(fields, replacesQuick=new))
                self.assertEqual(str(current()["id"]), new)
                self.assertEqual(current()["slip_categories"], old["slip_categories"])
        self.quantity(100,0,0,100)

    def test_quick_revision_keeps_one_active_draft_and_audits_both_sides(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        book = self.book()
        for kind in ("income", "expense", "sale", "purchase"):
            key = str(uuid4())
            fields = dict(kind=kind, date="2026-02-02", reference=key, memo="수정 전", price=3257,
                          quickEntry=True, noProof=False, slipNote="참고")
            trade = kind in ("sale", "purchase")
            if trade:
                fields.update(qty=1, price=2961, tax=296, party=self.part, sku=sku,
                              proofBasis=False, paymentPlan={"book": book, "method": "cash"})
            else:
                fields.update(book=book)
            self.write("draft", request=key, **fields)
            def current():
                return [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertTrue(current()[0]["quick_editable"])
            self.assertNotIn("edit_source", current()[0])
            change = dict(fields, replacesQuick=key, price=2993 if trade else 3259, memo="수정 후")
            if trade:
                change.update(qty=2, tax=599)
            with self.assertRaises(erp.Invalid):
                self.write("draft", replacesQuick=key, **fields)
            for invalid in [dict(actor=2), dict(noProof=True), dict(reference=key+"a"), dict(date="2026-02-03"),
                            dict(quickEntry=False), dict(slipNote="누락"), dict(manualStock=self.stock),
                            dict(extraItems=[]), dict(baljuLine="QA"), dict(price=0)]:
                with self.assertRaises(erp.Invalid):
                    self.write("draft", **dict(change, **invalid))
            self.assertEqual(str(current()[0]["id"]), key)
            new = str(uuid4())
            self.assertTrue(self.write("draft", request=new, **change)["saved"])
            self.assertTrue(self.write("draft", request=new, **change)["duplicate"])
            with self.assertRaises(erp.Invalid):
                self.write("draft", **change)
            self.assertEqual(len(current()), 1)
            row = current()[0]
            self.assertEqual((str(row["id"]), row["state"], row["memo"], row["slip_note"]),
                             (new, "draft", "수정 후", "참고"))
            self.assertEqual((row["gross"],row["tax"]), (6590,604) if trade else (3259,0))
            self.assertEqual(row["payment_plan"], fields.get("paymentPlan"))
            with erp.connect() as db:
                import workhub_ledger as ledger
                old = db.execute("SELECT state,gross,memo FROM erp.ledger_entry WHERE id=%s", (key,)).fetchone()
                self.assertEqual((old["state"],old["gross"],old["memo"]), ("discarded",3260 if trade else 3257,"수정 전"))
                for item in (ledger.entry_history(db,dict(entry=key))["events"][-1],
                             ledger.entry_history(db,dict(entry=new))["events"][0]):
                    self.assertIn("수정", item["label"])
                    note = item["note"]
                    self.assertIn("적요 변경", note)
                    for private in ("수정 전", "수정 후", "참고"):
                        self.assertNotIn(private, note)
                    if trade:
                        for detail in ("3,260원 → 6,590원", "수량 1 → 2", "단가 2,961원 → 2,993원",
                                       "공급가액 2,961원 → 5,986원", "세액 299원 → 604원"):
                            self.assertIn(detail, note)
                    else:
                        self.assertIn("3,257원 → 3,259원", note)
                        self.assertNotRegex(note, "수량|단가|공급가액|세액")
                self.assertFalse(db.execute("SELECT id FROM erp.ledger_activity WHERE id IN (%s,%s)",(key,new)).fetchall())
            self.write("post", entry=new)
            with self.assertRaises(erp.Invalid):
                self.write("draft", **dict(change, replacesQuick=new, memo="확정 후"))
            self.assertFalse(current()[0]["quick_editable"])
        self.quantity(100,0,0,100)

    def test_quick_discard_is_scoped_to_one_owned_draft_and_keeps_history(self):
        from workhub_ledger import entry_history
        book = self.book()
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        for kind in ("income", "expense", "sale", "purchase"):
            key, other, plain, request = (str(uuid4()) for _ in range(4))
            fields = dict(kind=kind, date="2026-02-05", price=3257, memo="폐기 검토")
            if kind in ("sale", "purchase"):
                fields.update(qty=1, price=2961, tax=296, party=self.part, sku=sku)
            else:
                fields.update(book=book)
            self.write("draft", request=key, reference=key, quickEntry=True, **fields)
            self.write("draft", request=other, reference=other, quickEntry=True, **fields)
            self.write("draft", request=plain, reference=plain, **fields)
            for wrong in (dict(actor=2), dict(entry=plain), dict(quickDiscard=1),
                          dict(manualGroup=other), dict(group=other), dict(settlementGroup=other)):
                with self.assertRaises(erp.Invalid):
                    self.write("discard", **dict(dict(quickDiscard=True, entry=key), **wrong))
            with self.assertRaises(erp.Invalid):
                self.write("post", quickDiscard=True, entry=key)
            self.assertTrue(self.write("discard", request=request, entry=key, quickDiscard=True)["saved"])
            self.assertTrue(self.write("discard", request=request, entry=key, quickDiscard=True)["duplicate"])
            with self.assertRaises(erp.Invalid):
                self.write("discard", entry=key, quickDiscard=True)
            current = {str(r["id"]): r["state"] for r in self.ledger_state()["entries"]}
            self.assertNotIn(key, current)
            self.assertEqual((current[other], current[plain]), ("draft", "draft"))
            with erp.connect() as db:
                self.assertEqual(entry_history(db, dict(entry=key))["events"][-1]["label"], "초안 폐기")
                self.assertFalse(db.execute("SELECT id FROM erp.ledger_activity WHERE id=%s", (key,)).fetchone())
        self.quantity(100,0,0,100)

    def test_quick_discard_cannot_race_a_revision_or_post(self):
        book = self.book()
        for revise in (True, False):
            key = str(uuid4())
            fields = dict(kind="income", date="2026-02-05", price=3257, memo="대상",
                          reference=key, quickEntry=True, book=book)
            self.write("draft", request=key, **fields)
            gate = threading.Barrier(2)

            def decide(discard):
                gate.wait(timeout=10)
                try:
                    if discard:
                        self.write("discard", entry=key, quickDiscard=True)
                    elif revise:
                        self.write("draft", replacesQuick=key, **dict(fields, memo="교체"))
                    else:
                        self.write("post", entry=key)
                    return True
                except erp.Invalid:
                    return False

            with ThreadPoolExecutor(max_workers=2) as pool:
                discarded, changed = pool.map(decide, (True, False))
            self.assertNotEqual(discarded, changed)
            rows = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertEqual(len(rows), 0 if discarded else 1)
            if changed:
                self.assertEqual(rows[0]["state"], "draft" if revise else "posted")
                with self.assertRaises(erp.Invalid):
                    self.write("discard", entry=key, quickDiscard=True)

    def test_quick_revision_reselects_a_reviewed_payment_book_without_posting(self):
        from workhub_ledger import entry_history
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        old, new = str(uuid4()), str(uuid4())
        self.write("cash_book", request=old, name=self.code, date="2026-02-01", opening=5000)
        self.write("cash_book", request=new, name=self.code+"B", date="2026-02-14", opening=8000)
        for kind, method in (("sale", "cash"), ("purchase", "bank")):
            key, revised = str(uuid4()), str(uuid4())
            base = dict(kind=kind, date="2026-02-23", reference=key, memo="결제장부 검산", quickEntry=True,
                        price=2961, tax=296, party=self.part, sku=sku, qty=1)
            first, second = dict(method=method, book=old), dict(method=method, book=new)
            with self.assertRaises(erp.Invalid):
                self.write("draft", **base, paymentPlan=first, previousQuickBook=new)
            self.write("draft", request=key, paymentPlan=first, **base)
            change = dict(base, replacesQuick=key, paymentPlan=second)
            with self.assertRaises(erp.Invalid):
                self.write("draft", **change)
            change["previousQuickBook"] = old
            for wrong in (dict(previousQuickBook=new), dict(paymentPlan=first, memo="수정"),
                          dict(paymentPlan=dict(method="cash" if method=="bank" else "bank", book=new)),
                          dict(paymentPlan=dict(method=method, book=old.replace("-", ""))),
                          dict(actor=2), dict(baljuOrder="Q"), dict(paymentPlan=None),
                          dict(date="2026-02-13", previousQuickDate=base["date"])):
                with self.assertRaises(erp.Invalid):
                    self.write("draft", **dict(change, **wrong))
            self.assertTrue(self.write("draft", request=revised, **change)["saved"])
            self.assertTrue(self.write("draft", request=revised, **change)["duplicate"])
            with self.assertRaises(erp.Invalid):
                self.write("draft", **change)
            rows = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertEqual(len(rows), 1)
            row = rows[0]
            self.assertEqual((str(row["id"]), row["payment_plan"], row["gross"], row["quick_editable"]),
                             (revised, second, 3260, True))
            with erp.connect() as db:
                for event in (entry_history(db, dict(entry=key))["events"][-1],
                              entry_history(db, dict(entry=revised))["events"][0]):
                    self.assertIn("결제 예정 장부 변경", event["note"])
                    self.assertNotIn("적요 변경", event["note"])
                self.assertFalse(db.execute("SELECT id FROM erp.ledger_activity WHERE id IN (%s,%s)", (key,revised)).fetchall())
            self.write("draft", **dict(base, replacesQuick=revised, paymentPlan=second, memo="적요만 수정"))
            with erp.connect() as db:
                event = entry_history(db, dict(entry=revised))["events"][-1]
                self.assertNotIn("결제 예정 장부 변경", event["note"])

    def test_quick_revision_changes_only_the_day_within_the_reviewed_month(self):
        from workhub_ledger import entry_history
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        book = str(uuid4())
        self.write("cash_book", request=book, name=self.code, date="2026-02-02", opening=0)
        for kind in ("income", "expense", "sale", "purchase"):
            key, new = str(uuid4()), str(uuid4())
            fields = dict(kind=kind, date="2026-02-02", reference=key, memo="일자 검산", price=3257, quickEntry=True)
            trade = kind in ("sale", "purchase")
            if trade:
                fields.update(qty=1, price=2961, tax=296, party=self.part, sku=sku,
                              noProof=False, proofBasis=False, paymentPlan={"book": book, "method": "cash"})
            else:
                fields.update(book=book)
            with self.assertRaises(erp.Invalid):
                self.write("draft", previousQuickDate=fields["date"], **fields)
            self.write("draft", request=key, **fields)
            change = dict(fields, replacesQuick=key, date="2026-02-28", previousQuickDate=fields["date"])
            for invalid in (dict(previousQuickDate="2026-02-01"), dict(date="2026-03-01"),
                            dict(date="2025-02-28"), dict(date="2026-02-29"), dict(date="20260228"),
                            dict(date="2026-02-01"), dict(date="2026-02-02"), dict(actor=2), dict(baljuLine="QA")):
                with self.assertRaises(erp.Invalid):
                    self.write("draft", **dict(change, **invalid))
            self.assertTrue(self.write("draft", request=new, **change)["saved"])
            self.assertTrue(self.write("draft", request=new, **change)["duplicate"])
            with self.assertRaises(erp.Invalid):
                self.write("draft", **change)
            rows = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertEqual(len(rows), 1)
            row = rows[0]
            self.assertEqual((str(row["id"]), str(row["trade_date"]), row["state"], row["quick_editable"]),
                             (new, change["date"], "draft", True))
            self.assertEqual(row["gross"], 3260 if trade else 3257)
            with erp.connect() as db:
                for event in (entry_history(db, dict(entry=key))["events"][-1],
                              entry_history(db, dict(entry=new))["events"][0]):
                    self.assertIn("거래일 2026-02-02 → 2026-02-28", event["note"])
                    self.assertNotIn("적요 변경", event["note"])
                revisions = entry_history(db, dict(entry=key))["quickVersions"]
                self.assertEqual([str(r["date"]) for r in revisions], [fields["date"], change["date"]])
                self.assertEqual([r["current"] for r in revisions], [True,False])
                self.assertEqual(revisions[1]["gross"], "3260" if trade else "3257")
                self.assertEqual(revisions[1]["tax"], "299" if trade else None)
                self.assertFalse(db.execute("SELECT id FROM erp.ledger_activity WHERE id IN (%s,%s)", (key,new)).fetchall())
            self.write("draft", **dict(fields, replacesQuick=new, previousQuickDate=change["date"]))
        self.quantity(100,0,0,100)

    def test_quick_revision_retains_prior_serials_and_cannot_race_post(self):
        from workhub_ledger import entry_history, discarded_list
        key, second = str(uuid4()), str(uuid4())
        fields = dict(kind="expense", date="2026-02-02", book=self.book(), reference=key, memo="원본",
                      price=2257, quickEntry=True)
        self.write("draft", request=key, **fields)
        self.write("draft", request=second, replacesQuick=key, **dict(fields, memo="두 번째"))
        third = str(uuid4())
        self.write("draft", request=third, replacesQuick=second, **dict(fields, memo="세 번째", price=2259))
        day = datetime.now(erp.KST).date().isoformat()
        with erp.connect() as db:
            records = discarded_list(db, {"from":day,"to":day,"query":key})["items"]
            self.assertEqual([(r["memo"], r["discard_method"]) for r in records],
                             [("두 번째","revision"),("원본","revision")])
            events = entry_history(db, {"entry":second})["events"]
            self.assertEqual([r["label"] for r in events], ["빠른전표 수정","초안 수정 대체"])
            self.assertIn("합계 동일 2,257원", events[0]["note"])
            self.assertIn("적요 변경", events[0]["note"])
            self.assertIn("2,257원 → 2,259원", events[1]["note"])
            self.assertNotIn("세 번째", events[1]["note"])
            for index, ident in enumerate([key,second,third]):
                versions = entry_history(db, {"entry":ident})["quickVersions"]
                self.assertEqual([r["gross"] for r in versions], ["2257","2257","2259"])
                self.assertEqual([r["current"] for r in versions], [i == index for i in range(3)])
                self.assertEqual([r["status"] for r in versions], ["수정 대체","수정 대체","초안"])
                self.assertNotIn("두 번째", str(versions))
                self.assertNotIn("세 번째", str(versions))
        gate = threading.Barrier(2)
        def race(edit):
            gate.wait(timeout=10)
            try:
                if edit:
                    self.write("draft", replacesQuick=third, **dict(fields, memo="네 번째"))
                else:
                    self.write("post", entry=third)
                return 1
            except erp.Invalid:
                return 0
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sum(pool.map(race,[True,False])),1)
        current = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
        self.assertEqual(len(current),1)
        self.assertIn((current[0]["state"],current[0]["memo"]), [("posted","세 번째"),("draft","네 번째")])

    def test_quick_revision_checks_latest_exemption_before_replacing_draft(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        keys = [str(uuid4()), str(uuid4())]
        base = dict(party=self.part, sku=sku, qty=1, price=2961, tax=296,
                    memo="원본", date="2026-02-02", quickEntry=True)
        for key, kind in zip(keys, ("purchase", "sale")):
            self.write("draft", request=key, reference=key, kind=kind, **base)
        self.write("item_profile", sku=sku, revision=0, alias="", brand="", qty=None, price=None, taxFree=True)
        for key, kind in zip(keys, ("purchase", "sale")):
            change = dict(base, kind=kind, reference=key, replacesQuick=key, memo="변경")
            for price, tax in ((2961, 299), (2961, 296), (3257, 0), (3254, 0)):
                with self.assertRaisesRegex(erp.Invalid, "면세"):
                    self.write("draft", **dict(change, price=price, tax=tax))
            original, = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertEqual((str(original["id"]), original["tax"], original["gross"]), (key, 299, 3260))
            fixed = dict(change, request=str(uuid4()), price=3255, qty=2, tax=0)
            self.write("draft", **fixed)
            self.assertTrue(self.write("draft", **fixed)["duplicate"])
            revised, = [r for r in self.ledger_state()["entries"] if r["reference"] == key]
            self.assertEqual((revised["state"], revised["price"], revised["tax"], revised["gross"]),
                             ("draft", 3255, 0, 6510))
        self.quantity(100,0,0,100)

    def test_single_copy_rechecks_source_and_retains_origin_on_retry(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        source, target = str(uuid4()), str(uuid4())
        base = dict(party=self.part, kind="sale", sku=sku, qty=1, price=1200, tax=120,
                    memo="원본", date="2026-02-02")
        self.write("draft", request=source, reference=source, **base)
        copied = dict(base, copyOrigin=source, price=2961, tax=299, memo="복사", reference=target)
        with self.assertRaisesRegex(erp.Invalid, "복사"):
            self.write("draft", request=target, **copied)
        self.write("post", entry=source)
        for extra in (dict(baljuLine="mock"), dict(movement=str(uuid4())), dict(quickEntry=True),
                      dict(kind="income"), dict(extraItems=[])):
            with self.assertRaisesRegex(erp.Invalid, "복사"):
                self.write("draft", **dict(copied, **extra))
        self.write("draft", request=target, **copied)
        self.write("reverse", entry=source, date=base["date"], reason="원본 취소")
        with self.assertRaisesRegex(erp.Invalid, "취소"):
            self.write("draft", **dict(copied, reference=str(uuid4())))
        self.assertTrue(self.write("draft", request=target, **copied)["duplicate"])
        row, = [r for r in self.ledger_state()["entries"] if r["reference"] == target]
        self.assertEqual((row["copy_origin_id"], row["gross"], row["state"]), (source, 3260, "draft"))
        from workhub_ledger import discarded_list, entry_history
        self.write("discard", entry=target)
        with erp.connect() as db:
            result = entry_history(db, {"entry":target})
            linked = [e for e in entry_history(db, {"entry":source})["events"] if e["label"] == "전표 복사로 초안 작성"]
            self.assertEqual(len(linked), 1)
            self.assertIn(target, linked[0]["note"])
            self.assertIn("현재 상태 폐기", linked[0]["note"])
            discarded = discarded_list(db, {"from":base["date"], "to":base["date"], "dateBasis":"trade",
                                             "query":target})["items"]
        self.assertEqual(result["copyOrigin"], {"id":source, "canceled":True})
        self.assertEqual([r["copy_origin_id"] for r in discarded], [source])
        self.quantity(100, 0, 0, 100)

    def test_favorite_origin_recheck_retry_and_revision(self):
        source = self.entry("sale")
        old, new = str(uuid4()), str(uuid4())
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        fields = dict(quickEntry=True, party=self.part, kind="sale", sku=sku, qty=1, price=2961, tax=299,
                      memo="빠른 복사", date="2026-02-02", reference=old, favoriteOrigin=source)
        for extra in (dict(quickEntry=False), dict(copyOrigin=source), dict(baljuOrder="test")):
            with self.assertRaisesRegex(erp.Invalid, "복사"):
                self.write("draft", **dict(fields, **extra))
        self.write("draft", request=old, **fields)
        self.write("reverse", entry=source, date=fields["date"], reason="원본 취소")
        self.assertTrue(self.write("draft", request=old, **fields)["duplicate"])
        with self.assertRaisesRegex(erp.Invalid, "취소"):
            self.write("draft", **dict(fields, reference=str(uuid4())))
        changes = dict(fields, replacesQuick=old, memo="검토 수정")
        with self.assertRaises(erp.Invalid):
            self.write("draft", **dict(changes, favoriteOrigin=str(uuid4())))
        self.write("draft", request=new, **changes)
        row, = [r for r in self.ledger_state()["entries"] if r["reference"] == old]
        self.assertTrue(row["quick_favorite"])
        self.assertEqual((row["copy_origin_id"], row["quick_editable"], row["gross"]), (source,True,3260))
        from workhub_ledger import entry_history
        with erp.connect() as db:
            linked = [e for e in entry_history(db, {"entry":source})["events"] if e["label"] == "즐겨찾기로 초안 작성"]
            self.assertEqual(len(linked), 1)
            self.assertIn(old, linked[0]["note"])
            self.assertIn("현재 상태 수정 대체", linked[0]["note"])
        self.quantity(100,0,0,100)

    def test_quick_revision_checks_reviewed_tax_profile_in_both_directions(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        profile = dict(sku=sku, alias="", brand="", qty=None, price=None)
        key = str(uuid4())
        fields = dict(kind="sale", party=self.part, sku=sku, qty=2, price=3250, tax=0,
                      memo="원본", date="2026-02-02", quickEntry=True, reference=key)
        regular = {k: v for k, v in fields.items() if k != "quickEntry"}
        with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
            self.write("draft", taxFreeBasis=True, **regular)
        with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
            self.write("draft", taxFreeBasis=False, baljuLine="mock", **regular)
        self.write("draft", taxFreeBasis=False, **dict(regular, reference=str(uuid4())))
        with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
            self.write("draft", taxFreeBasis=False, extraItems=[], **fields)
        for wrong in (True, 0, None, "false"):
            with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
                self.write("draft", taxFreeBasis=wrong, **fields)
        self.write("draft", request=key, taxFreeBasis=False, **fields)
        for revision, exempt in enumerate((True, False)):
            self.write("item_profile", **profile, revision=revision, taxFree=exempt)
            fresh = dict(fields, reference=str(uuid4()), kind="purchase")
            with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
                self.write("draft", taxFreeBasis=not exempt, **fresh)
            if exempt:
                with self.assertRaisesRegex(erp.Invalid, "면세"):
                    self.write("draft", taxFreeBasis=True, **dict(fresh, tax=650))
                with self.assertRaisesRegex(erp.Invalid, "10원"):
                    self.write("draft", taxFreeBasis=True, **dict(fresh, price=3251))
            self.write("draft", taxFreeBasis=exempt, **fresh)
            update = dict(fields, replacesQuick=key, memo="수정 "+str(revision))
            for wrong in (not exempt, int(exempt), None, "false"):
                with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
                    self.write("draft", taxFreeBasis=wrong, **update)
            key = str(uuid4())
            self.write("draft", request=key, taxFreeBasis=exempt, **update)
            row, = [r for r in self.ledger_state()["entries"] if r["reference"] == fields["reference"]]
            self.assertEqual((str(row["id"]), row["tax"], row["gross"], row["quick_editable"]), (key, 0, 6500, True))

    def test_quick_revision_rechecks_import_and_stock_and_blocks_replacement_race(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        base = dict(kind="sale", party=self.part, sku=sku, qty=1, price=1000, tax=100,
                    memo="기존", date="2026-02-02", quickEntry=True)
        for extras in (dict(manualStock=self.stock), dict(quickEntry=None), dict(baljuOrder="S-101")):
            key = str(uuid4())
            fields = dict(base, reference=key, **extras)
            if "baljuOrder" not in fields:
                fields["price"] = 4000
            if not fields.get("quickEntry"):
                fields.pop("quickEntry")
            if "baljuOrder" in fields:
                fields.update(baljuOrder="S-101",baljuLine=key,baljuAmount=1100)
                fields.pop("quickEntry")
            self.write("draft", request=key, **fields)
            with self.assertRaises(erp.Invalid):
                self.write("draft", **dict(base, reference=key, replacesQuick=key, memo="다른 입력"))
        key = str(uuid4())
        self.write("draft", request=key, reference=key, **dict(base, price=2000, tax=200))
        with self.assertRaises(erp.Invalid):
            self.write("draft", reference=key, replacesQuick=key, **base)
        with self.assertRaises(erp.Invalid):
            self.write("draft", reference=key, replacesQuick=key, **dict(base, price=101, tax=0))
        gate = threading.Barrier(2)
        def revise(price):
            gate.wait(timeout=10)
            try:
                self.write("draft", reference=key, replacesQuick=key, **dict(base,price=price))
                return 1
            except erp.Invalid:
                return 0
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sum(pool.map(revise,[3000,4000])),1)
        active = [r for r in self.ledger_state()["entries"] if r["reference"]==key]
        self.assertEqual(len(active),1)
        self.assertEqual(active[0]["state"],"draft")
        self.quantity(100,0,0,100)

    def test_quick_entry_source_preserved_for_every_manual_row(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        plain = self.entry("sale", post=False)
        quick = self.entry("sale", quickEntry=True)
        self.write("reverse", entry=quick, date="2026-02-02", reason="재입력")
        ref = str(uuid4())
        args = dict(request=ref, reference=ref, date="2026-02-01", party=self.part, kind="sale", quickEntry=True,
                    sku=skus[self.code.upper()], qty=2, price=1000, tax=200, memo="팬",
                    extraItems=[dict(sku=skus[self.code.upper()+"B"], qty=1, price=300, tax=30, memo="뚜껑")])
        self.write("draft", **args)
        self.assertTrue(self.write("draft", **args)["duplicate"])
        for bad in (dict(quickEntry="true"), dict(quickEntry=True, bookingBatch="not-manual")):
            with self.assertRaises(erp.Invalid):
                self.entry("sale", post=False, **bad)
        rows = {str(r["id"]): r for r in self.ledger_state()["entries"]}
        self.assertFalse(rows[plain]["quick_entry"])
        self.assertTrue(rows[quick]["quick_entry"])
        self.assertTrue(rows[quick]["reversal_id"])
        batch = [r for r in rows.values() if r["manual_group"] == ref]
        self.assertEqual(len(batch), 2)
        self.assertTrue(all(r["quick_entry"] and r["state"] == "draft" for r in batch))

    def test_cash_journal_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import journal_workbook

        book = self.book(250)
        income = self.entry("income", book=book, price=500, memo="=1+1")
        expense = self.entry("expense", book=book, price=650)
        self.write("reverse", entry=expense, date="2026-02-02", reason="입력 취소")
        sale = self.entry("sale")
        with erp.connect() as db:
            def export(rows, **opts):
                args = dict(op="journal_xlsx", rows=rows, detail=True, cashBook=True)
                body, _ = journal_workbook(db, {**args, **opts})
                return load_workbook(BytesIO(body)).active

            picks = [[expense,-1],[income,1],[expense,1]]
            sheet = export(picks, expectedBalances=["750","750","100"])
            for bad in (None, [], "750", ["750"], ["100","750","750"], [750,750,100]):
                with self.assertRaises(erp.Invalid):
                    export(picks, expectedBalances=bad)
            self.assertEqual(sheet.title, "입출금 장부")
            self.assertEqual(sheet["F3"].data_type, "s")
            self.assertEqual([row[-3:] for row in list(sheet.values)[1:]],
                             [(650,None,750),(500,None,750),(None,650,100)])
            short = export([[expense,1]], detail=False, expectedBalances=["100"])
            with self.assertRaisesRegex(erp.Invalid, "잔액이 변경"):
                export([[expense,1]], detail=False, expectedBalances=["101"])
            self.assertEqual(short.max_column, 7)
            self.assertEqual(short["G2"].value, 100)
            for opts in [dict(compact=True,detail=False),dict(op="ledger_xlsx"),dict(cashBook=1)]:
                with self.assertRaises(erp.Invalid):
                    export([[income,1]], **opts)
            with self.assertRaises(erp.Invalid):
                export([[income,1],[sale,1]])

    def test_journal_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import journal_workbook

        sale = self.entry("sale", memo="=1+1")
        draft = self.entry("sale", post=False)
        self.write("reverse", entry=sale, date="2026-02-02", reason="재입력")
        with erp.connect() as db:
            def export(rows, detail=True, **options):
                return journal_workbook(db, {"rows": rows, "detail": detail, **options})

            for rows in ([], [[draft,1]], [[sale,0]], [[sale,True]], [[sale,1]]*2, [[sale,1]]*301):
                with self.assertRaises(erp.Invalid):
                    export(rows)
            content, filename = export([[sale,-1],[sale,1]])
            simple, _ = export([[sale,1]], False)
            compact, _ = export([[sale,-1],[sale,1]], False, compact=True, op="journal_xlsx")
            for invalid in (dict(detail=True), dict(compact="yes"), dict(op="ledger_xlsx")):
                with self.assertRaises(erp.Invalid):
                    export([[sale,1]], **dict({"detail": False, "compact": True, "op": "journal_xlsx"}, **invalid))
        self.assertIn("입출내역", filename)
        ws = load_workbook(BytesIO(content)).active
        self.assertEqual(ws.max_row, 3)
        self.assertEqual(ws["J2"].data_type, "s")
        self.assertEqual(ws["J2"].value, "=1+1")
        self.assertEqual((ws["G2"].value, ws["G3"].value), (-132000, 132000))
        self.assertEqual(ws["D2"].value, "취소 매출")
        self.assertEqual(load_workbook(BytesIO(simple)).active.max_column, 8)
        short = load_workbook(BytesIO(compact)).active
        self.assertEqual((short.title, short.max_column, short.max_row), ("거래내역서", 8, 3))
        self.assertEqual(short["E2"].data_type, "s")
        self.assertIn("=1+1", short["E2"].value)
        self.assertEqual((short["G2"].value, short["G3"].value), (-132000, 132000))
        self.assertEqual(short["C2"].value, "취소 매출")

    def test_refund_after_full_payment(self):
        book = self.book()
        sale = self.entry("sale")
        paid = self.entry("receipt",book=book,target=sale,price=132000)
        args = dict(target=sale,qty=2,tax=2000)
        with self.assertRaises(erp.Invalid):
            self.entry("sale_return",**args)
        ret = self.entry("sale_return",returnMode="refund",returnCredit=22000,**args)
        def check(balance):
            state = self.ledger_state()
            self.assertEqual(int(next(b["balance"] for b in state["books"] if str(b["id"])==book)),balance)
            self.assertEqual(next(e["remaining"] for e in state["entries"] if str(e["id"])==sale),0)
            self.assertEqual(sum(r["ar"] for r in state["activity"] if str(r["id"]) in [sale,paid,ret]),0)
        check(132000)
        with self.assertRaisesRegex(erp.EntryChanged,"반품 잔액") as conflict:
            self.entry("sale_refund",False,creditSource=ret,book=book,price=100,refundAvailable=21000)
        self.assertEqual(conflict.exception.entry,ret)
        for invalid in (0, True, "22000"):
            with self.assertRaises(erp.Invalid):
                self.entry("sale_refund",False,creditSource=ret,book=book,price=100,refundAvailable=invalid)
        refund = self.entry("sale_refund",False,creditSource=ret,book=book,price=22000,refundAvailable=22000)
        check(132000)
        with self.assertRaises(erp.Invalid):
            self.entry("sale_refund",creditSource=ret,book=book,price=1)
        self.write("post",entry=refund)
        check(110000)
        for key in [ret,paid]:
            with self.assertRaises(erp.Invalid):
                self.write("reverse",entry=key,date="2026-02-01",reason="선행 취소 금지")
        self.write("reverse",entry=refund,date="2026-02-01",reason="재검토")
        check(132000)
        self.write("reverse",entry=ret,date="2026-02-01",reason="정정")
        check(132000)

    def test_carry_forward_by_party_and_direction(self):
        book = self.book()
        original = self.entry("purchase")
        self.entry("payment",book=book,target=original,price=121000)
        ret = self.entry("purchase_return",target=original,qty=3,tax=3000,returnMode="carry",returnCredit=22000)
        first = self.entry("purchase",qty=1,tax=1000)
        second = self.entry("purchase")
        other = self.entry("sale")
        self.write("party",code="OTHER"+self.code,name="다온유통",tradeSide="purchase")
        party = str(next(p["id"] for p in self.state()["parties"] if p["code"]=="OTHER"+self.code.upper()))
        stranger = self.entry("purchase",party=party)
        for kind,params in [("purchase_refund",dict(book=book)),("sale_credit",dict(target=other)),
                            ("purchase_credit",dict(target=stranger,party=party)),
                            ("purchase_credit",dict(target=original))]:
            with self.assertRaises(erp.Invalid):
                self.entry(kind,creditSource=ret,price=100,**params)
        for source_free,target_free,reason in [(23000,11000,"반품 잔액"),(22000,11500,"후속 전표")]:
            with self.assertRaisesRegex(erp.EntryChanged, reason) as conflict:
                self.entry("purchase_credit",False,target=first,creditSource=ret,price=100,
                           carryAvailable=source_free,carryTargetAvailable=target_free)
            self.assertEqual(conflict.exception.entry,ret if source_free!=22000 else first)
        use = self.entry("purchase_credit",target=first,creditSource=ret,price=11000,
                         carryAvailable=22000,carryTargetAvailable=11000)
        with self.assertRaises(erp.Invalid):
            self.entry("purchase_credit",target=second,creditSource=ret,price=11001)
        self.entry("purchase_credit",target=second,creditSource=ret,price=11000)
        state = self.ledger_state()
        remaining = {str(e["id"]):e["remaining"] for e in state["entries"]}
        self.assertEqual([remaining[k] for k in [original,first,second,other]],[0,0,121000,132000])
        self.assertEqual(int(next(b["balance"] for b in state["books"] if str(b["id"])==book)),-121000)
        self.write("reverse",entry=use,date="2026-02-01",reason="재배정")
        self.assertEqual(next(e["remaining"] for e in self.ledger_state()["entries"] if str(e["id"])==first),11000)

    def test_bank_sync_to_draft(self):
        from psycopg import connect
        from psycopg.rows import dict_row
        from erp_bank_sync import binding,save
        from workhub_bank import feed,batch
        book = self.book(500000)
        account = dict(book=book,bank="0020",number="000000009999")
        source = binding(account,"test")
        observed = datetime(2026,2,1,15,30)
        day = observed.date()
        rows = {"PB18-TEST1":(observed,self.code,132000),"PB18-TEST2":(observed,self.code,-40000)}
        def sync(lines,link=source):
            with connect(self.fixture_db,row_factory=dict_row) as db:
                return save(db,link,day,day,(observed,592000,lines))
        self.assertEqual(sync(rows),2)
        self.assertEqual(sync(rows),0)
        with self.assertRaises(erp.Invalid):
            sync({})
        with self.assertRaises(erp.Invalid):
            sync(rows,binding(dict(account,number="000000007777"),"test"))
        b = next(b for b in self.ledger_state()["books"] if str(b["id"])==book)
        self.assertEqual(b["feed"]["balance"],"592000")
        self.assertNotIn(account["number"],str(b))
        self.assertNotIn("account_key",b["feed"])
        # UUIDs in the inventory snapshot can contain the hex sequence "feed".
        # Check the actual fields and the imported values independently.
        def check_inventory(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    self.assertNotIn("feed", key)
                    self.assertNotIn(key, ("account_key", "bank_ref"))
                    check_inventory(item)
            elif isinstance(value, (list, tuple)):
                for item in value:
                    check_inventory(item)

        inventory = self.state()
        check_inventory(inventory)
        serialized = str(inventory)
        for private_value in (account["number"], *rows):
            self.assertNotIn(private_value, serialized)
        sale = self.entry("sale")
        purchase = self.entry("purchase",qty=4,tax=0)
        with erp.connect() as db:
            query = {"book":book,"from":str(day),"to":str(day)}
            items = feed(db,query)["rows"]
            self.assertEqual(len(items),2)
            for item in items:
                item["date"]=str(item["date"])
                item["target"]=sale if item["kind"]=="receipt" else purchase
        def run(data):
            with erp.connect() as db:
                return batch(db,1,dict(book=book,items=data))
        for change in [dict(amount=40001),dict(name="위조"),dict(date="2026-01-31"),dict(kind="receipt")]:
            with self.assertRaises(erp.Invalid):
                run([items[0],dict(items[1],**change)])
        with self.assertRaises(erp.Invalid):
            self.entry("receipt",False,book=book,target=sale,bankRef="PB18-TEST1",price=100)
        self.assertEqual(run(items)["count"],2)
        with self.assertRaises(erp.Invalid):
            run(items)
        def balance():
            return int(next(b for b in self.ledger_state()["books"] if str(b["id"])==book)["balance"])
        self.assertEqual(balance(),500000)
        for e in self.ledger_state()["entries"]:
            if str(e["book_id"])==book:
                self.write("post",entry=str(e["id"]))
        self.assertEqual(balance(),592000)
        extra = self.entry("sale")
        with self.assertRaisesRegex(erp.Invalid,"다른 경로"):
            self.entry("receipt",False,book=book,target=extra,bankRef="PASTE-1",price=132000)

    def test_bank_batch_guards(self):
        from workhub_bank import batch
        book = self.book()
        first = self.entry("sale")
        other = self.entry("purchase")
        item = dict(ref="FIRST",name=self.code,date="2026-02-01",amount=132000,kind="receipt",target=first)
        second = dict(item,kind="payment",target=other,ref="SECOND")
        def run(*items):
            with erp.connect() as db:
                return batch(db,1,dict(book=book,items=list(items)))
        for pair in [(item,item),(item,dict(second,ref="FIRST")),(item,dict(second,amount=10000))]:
            with self.assertRaises(erp.Invalid):
                run(*pair)
        self.assertFalse(any(str(e["book_id"])==book for e in self.ledger_state()["entries"]))
        self.entry("sale")
        with self.assertRaises(erp.Invalid):
            run(item)
        barrier = threading.Barrier(2)
        def attempt(_):
            barrier.wait(timeout=8)
            try:
                run(second)
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(attempt,range(2))),1)

    def test_bank_matching(self):
        book = self.book(1000)
        sale = self.entry("sale")
        buy = self.entry("purchase")
        incoming = dict(book=book, target=sale, price=50000, bankRef="in-01")
        first = self.entry("receipt", False, **incoming)
        def amounts():
            state = self.ledger_state()
            return (int(next(b["balance"] for b in state["books"] if str(b["id"]) == book)),
                    *(next(e["remaining"] for e in state["entries"] if str(e["id"]) == k) for k in (sale,buy)))
        self.assertEqual(amounts(), (1000,132000,132000))
        with self.assertRaises(erp.Invalid):
            self.entry("receipt", False, **dict(incoming, bankRef="IN-01"))
        with self.assertRaises(erp.Invalid):
            self.entry("receipt", False, **dict(incoming, bankRef="IN-02", price=82001))
        self.write("post", entry=first)
        self.assertEqual(amounts(), (51000,82000,132000))
        with self.assertRaises(erp.Invalid):
            self.entry("payment", False, **dict(incoming,target=buy))
        self.entry("payment", book=book,target=buy,bankRef="out-02",price=30000)
        self.assertEqual(amounts(), (21000,82000,102000))
        self.write("reverse", entry=first, date="2026-02-01", reason="오연결")
        self.assertEqual(amounts(), (-29000,132000,102000))
        second = self.entry("receipt", False, **incoming)
        self.write("discard",entry=second)
        self.entry("receipt", **incoming)
        self.assertEqual(amounts(), (21000,82000,102000))
        self.quantity(100,0,0,100)

    def document_list(self, data):
        from workhub_documents import read
        with erp.connect() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            return read(db, dict(data,op="document_list"))

    def test_document_concurrent_revisions_and_previews(self):
        self.entry("sale")
        query = {"from":"2026-02-01", "to":"2026-02-28", "kind":"sales", "party":self.part}
        doc = self.document_list(query)["documents"][0]
        save = dict(query, stamp=doc["stamp"], version=0)
        self.write("save_document", **save)
        save.update(version=1)

        def simultaneous(op, **options):
            gate = threading.Barrier(2)
            def commit(index):
                gate.wait(timeout=10)
                try:
                    self.write(op, actor=index, reason="검토", **options)
                    return True
                except erp.Invalid as exc:
                    self.assertIn("변경되었습니다", str(exc))
                    return False
            with ThreadPoolExecutor(2) as pool:
                self.assertEqual(sum(pool.map(commit, (1, 2))), 1)

        simultaneous("save_document", note="정정 문구", **save)
        history = self.document_list(query)["history"]
        self.assertEqual([v["revision"] for v in history], [2, 1])
        save.update(version=2)
        simultaneous("save_preview", revisionId=str(history[0]["id"]), channel="email", count=0, **save)
        latest = self.document_list(query)["history"][0]
        self.assertEqual(len(latest["previews"]), 1)

    def test_document_revisions(self):
        sale = self.entry("sale",memo="내부 전용 메모")
        query = {"from":"2026-02-01", "to":"2026-02-28", "kind":"sales","party":self.part}
        doc = self.document_list(query)["documents"][0]
        self.assertEqual(doc["total"],"132000")
        self.assertNotIn("내부 전용",str(doc))
        key = str(uuid4())
        save = dict(query,stamp=doc["stamp"],version=0)
        self.write("save_document",request=key,**save)
        save.update(version=1)
        with self.assertRaises(erp.Invalid):
            self.write("save_document",reason="중복",**save)
        preview = dict(save,revisionId=key,channel="email",count=0)
        self.write("save_preview",**preview)
        with self.assertRaises(erp.Invalid):
            self.write("save_preview",**preview)
        preview["count"] = 1
        with self.assertRaises(erp.Invalid):
            self.write("save_preview",**preview)
        self.write("save_preview",reason="재검토",**preview)
        self.entry("sale_return",target=sale,qty=2,tax=2000)
        with self.assertRaises(erp.Invalid):
            self.write("save_preview",**dict(preview,count=0,channel="kakao"))
        with self.assertRaises(erp.Invalid):
            self.write("save_document",reason="변경 전",**save)
        updated = self.document_list(query)["documents"][0]
        self.assertEqual(updated["total"],"110000")
        self.write("save_document",reason="반품",**dict(save,stamp=updated["stamp"]))
        history = self.document_list(query)["history"]
        self.assertEqual([r["document"]["total"] for r in history],["110000","132000"])
        self.assertEqual(len(history[1]["previews"]),2)
        self.quantity(100,0,0,100)

    def test_notice_and_export(self):
        from workhub_documents import read, export
        import pymupdf
        from io import BytesIO
        from zipfile import ZipFile
        book = self.book()
        sale = self.entry("sale")
        self.entry("receipt",target=sale,book=book,price=32000)
        self.entry("receipt",False,target=sale,book=book,price=5000)
        self.write("payment_terms",party=self.part,side="sale",revision=0,rule="next",value=31)
        day = str(datetime.now(erp.KST).date())
        query = {"from":day,"to":day,"kind":"notice","party":self.part}
        doc = self.document_list(query)["documents"][0]
        self.assertEqual((doc["total"],doc["lines"][0]["due"]),("100000","2026-03-31"))
        key = str(uuid4())
        self.write("save_document",request=key,version=0,stamp=doc["stamp"],**query)
        self.entry("receipt",target=sale,book=book,price=100000)
        self.assertEqual(self.document_list(query)["documents"],[])
        with self.assertRaises(erp.Invalid):
            self.write("save_preview",revisionId=key,version=1,stamp=doc["stamp"],channel="kakao",count=0,**query)
        period = {"from":"2026-02-01","to":"2026-02-01","kind":"sales","party":self.part}
        snapshot = self.document_list(period)
        batch = dict(period,op="document_zip",batch=snapshot["batch"])
        with erp.connect() as db:
            docs = read(db,batch)
        with self.assertRaisesRegex(erp.Invalid,"조회 후 현재 내역이 변경"):
            export(docs,dict(batch,batch="changed"))
        with self.assertRaisesRegex(erp.Invalid,"30개 거래처"):
            export(docs*31,batch)
        with self.assertRaisesRegex(erp.Invalid,"출력할 자료가 없습니다"):
            export([],batch)
        data,mime,_ = export(docs,batch)
        self.assertEqual(mime,"application/zip")
        with ZipFile(BytesIO(data)) as archive:
            self.assertEqual(len(archive.namelist()),1)
            with pymupdf.open(stream=archive.read(archive.namelist()[0]),filetype="pdf") as pdf:
                self.assertIn("132,000",pdf[0].get_text())
                self.assertIn("거래명세서",pdf[0].get_text())

    def test_statement_print_order_privacy_and_amounts(self):
        import pymupdf
        from workhub_documents import render_pdf
        self.write("sku", code=self.code+"C", name="컵", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        private = "S-001 단가 재확인 발주모아 연결"
        item = dict(sku=skus[self.code.upper()], qty=1, price=2000, tax=0, memo=private)
        header = self.entry("sale", False, sku=skus[self.code.upper()+"C"], qty=2, price=500,
                            tax=100, memo=private, oneVoucher=True, extraItems=[item])
        lines = sorted((e for e in self.ledger_state()["entries"] if e["manual_group"]==header),
                       key=lambda e:e["serial"])
        self.write("post", manualGroup=header, manualLines=[dict(id=str(e["id"])) for e in lines],
                   manualTotal=3100)
        self.entry("sale_return", target=str(lines[0]["id"]), qty=1, price=500, tax=50)
        query = {"from":"2026-02-01","to":"2026-02-01","kind":"sales","party":self.part}
        doc = self.document_list(query)["documents"][0]
        self.assertEqual([r["amount"] for r in doc["lines"]], [1100,2000,-550])
        self.assertTrue(doc["lines"][0]["item"].startswith("컵"))
        with pymupdf.open(stream=render_pdf(doc),filetype="pdf") as pdf:
            page = pdf[0]
            for token in ("S-001","재확인","발주모아","연결"):
                self.assertNotIn(token, page.get_text())
            spans = [s for b in page.get_text("dict")["blocks"] for line in b.get("lines",[])
                     for s in line["spans"]]
            def cell(value):
                return next(s for s in spans if s["text"].strip()==value)
            first, second, credit = map(cell, ("1,100","2,000","-550"))
            self.assertLess(first["bbox"][1],second["bbox"][1])
            self.assertLess(second["bbox"][1],credit["bbox"][1])
            self.assertAlmostEqual(first["bbox"][2],credit["bbox"][2],delta=0.5)
            self.assertEqual(len({first["color"],credit["color"],cell("0")["color"]}),3)
            self.assertIn("Bold",cell("2,550")["font"])
        self.quantity(100,0,0,100)

    def test_reordered_repeated_sku_voucher_statement(self):
        import pymupdf
        from workhub_documents import render_pdf

        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        # Final order after moving the more expensive line above the other identical SKU.
        expected = [(3, 2961, 887, 9770), (8, 880, 700, 7740)]
        for kind in ("purchase", "sale"):
            second = dict(sku=sku, qty=8, price=880, tax=704, memo="PRIVATE-B", itemNote="NOTE-B")
            first = dict(sku=sku, qty=3, price=2961, tax=888, memo="PRIVATE-A",
                         itemNote="NOTE-A", slipNote="INTERNAL-ONLY", oneVoucher=True, extraItems=[second])
            with self.assertRaisesRegex(erp.Invalid, "같은 품목과 재고 처리"):
                self.entry(kind, False, **first)
            head = self.entry(kind, False, manualStock=self.stock, **first)

            def ordered():
                return sorted((e for e in self.ledger_state()["entries"] if e["manual_group"] == head),
                              key=lambda e: e["serial"])

            draft = ordered()
            self.assertEqual([e["gross"] for e in draft], [9770, 7740])
            self.write("post", manualGroup=head, manualLines=[dict(id=str(e["id"])) for e in draft],
                       manualTotal=17510)
            posted = ordered()
            self.assertEqual([(e["voucher_line"], e["memo"], e["item_note"]) for e in posted],
                             [("1", "PRIVATE-A", "NOTE-A"), ("2", "PRIVATE-B", "NOTE-B")])
            self.assertEqual([(e["quantity"], e["price"], e["tax"], e["gross"]) for e in posted], expected)
            actual = 103 if kind == "purchase" else 100
            self.quantity(actual, 0, 0, actual)

        query = {"kind": "sales", "party": self.part, "from": "2026-02-01", "to": "2026-02-01"}
        doc, = self.document_list(query)["documents"]
        self.assertEqual([(r["qty"], r["price"], r["tax"], r["amount"]) for r in doc["lines"]], expected)
        self.assertEqual((doc["tax"], doc["total"]), ("1587", "17510"))
        with pymupdf.open(stream=render_pdf(doc), filetype="pdf") as pdf:
            text = pdf[0].get_text()
            self.assertLess(text.index("9,770"), text.index("7,740"))
            self.assertIn("17,510", text)
            for marker in ("PRIVATE-", "NOTE-", "INTERNAL-ONLY"):
                self.assertNotIn(marker, str(doc))
                self.assertNotIn(marker, text)
        self.quantity(100, 0, 0, 100)

    def test_statement_excludes_linked_order_identifiers(self):
        import pymupdf
        from workhub_documents import render_pdf

        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        self.entry("sale", sku=sku, baljuOrder="PRIVATE-ORDER", baljuLine="PRIVATE-LINE-PDF"+self.code,
                   baljuAmount=132000, memo="PRIVATE-MEMO")
        query = {"kind": "sales", "party": self.part, "from": "2026-02-01", "to": "2026-02-01"}
        doc, = self.document_list(query)["documents"]
        self.assertEqual(doc["total"], "132000")
        self.assertNotIn("PRIVATE-", str(doc))
        with pymupdf.open(stream=render_pdf(doc), filetype="pdf") as pdf:
            self.assertNotIn("PRIVATE-", pdf[0].get_text())

    def test_statement_order_after_partial_return_and_rearchive(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import statement_workbook

        def export(*rows):
            with erp.connect() as db:
                raw, _ = statement_workbook(db, {"rows": list(rows)})
            sheet, = load_workbook(BytesIO(raw)).worksheets
            self.assertNotIn("PRIVATE-", str(list(sheet.values)))
            return [row[1:10] for row in list(sheet.values)[1:]]

        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        first = self.entry("sale", sku=sku, reference="REF-A"+self.code, qty=3, price=2961, tax=888,
                           baljuOrder="PRIVATE-ORDER", baljuLine="PRIVATE-LINE"+self.code,
                           baljuAmount=9771, memo="PRIVATE-MEMO")
        second = self.entry("sale", False, sku=sku, reference="REF-B"+self.code, qty=8, price=880, tax=704,
                            itemNote="PRIVATE-NOTE")
        self.write("post", entry=second, basis=first, priceChecked="yes")
        self.write("archive_statement", entry=first, lines=[first], version=0)
        a = [first, 9770, 887, 9770, 1]
        b = [second, 7740, 700, 7740, 0]
        self.assertEqual([row[0] for row in export(b, a)], ["REF-B"+self.code, "REF-A"+self.code])
        credit = self.entry("sale_return", target=first, qty=1, price=2961, tax=296)
        with self.assertRaises(erp.Invalid):
            export(b, a)
        a = [first, 6513, 591, 6513, 1]
        row, sibling = export(a, b)
        self.assertEqual(row[3:], (5922, 591, 6513, 6513, "보관 후 변경", 1))
        self.assertEqual(sibling[3:8], (7040, 700, 7740, 7740, "미보관"))
        with self.assertRaisesRegex(erp.Invalid, "반품 내역"):
            self.write("archive_statement", entry=first, lines=[credit, first], version=1, reason="순서 오류")
        self.write("archive_statement", entry=first, lines=[first, credit], version=1, reason="부분 반입")
        with self.assertRaises(erp.Invalid):
            export(a, b)
        a[4] = 2
        self.assertEqual(export(b, a)[1][7:], ("보관 일치", 2))
        versions = sorted((r for r in self.ledger_state()["revisions"] if str(r["sale_id"]) == first),
                          key=lambda r: r["revision"])
        self.assertEqual([[line["id"] for line in r["document"]["lines"]] for r in versions],
                         [[first], [first, credit]])
        for revision in versions:
            for marker in ("PRIVATE-ORDER", "PRIVATE-LINE", "PRIVATE-NOTE"):
                self.assertNotIn(marker, str(revision["document"]))
        self.quantity(100, 0, 0, 100)

    def test_separate_party_pdfs(self):
        from workhub_documents import read, export, due
        from datetime import date
        import pymupdf
        from io import BytesIO
        from zipfile import ZipFile
        self.assertEqual(due(date(2026,1,31),"next",31),date(2026,2,28))
        self.assertEqual(due(date(2024,1,1),"next",31),date(2024,2,29))
        self.write("party",code=self.code+"2",name="가상상사")
        other = str(next(p["id"] for p in self.state()["parties"] if p["code"]==self.code.upper()+"2"))
        self.entry("sale",date="2026-01-07",memo="비공개 적요")
        self.entry("sale",party=other,date="2026-01-07",qty=1,price=5000,tax=0)
        query = {"from":"2026-01-07","to":"2026-01-07","kind":"sales","op":"document_zip"}
        snapshot = self.document_list(query)
        with erp.connect() as db:
            docs = read(db,query)
        # Same customer count, different current amounts. Do not export a stale selection.
        with self.assertRaisesRegex(erp.Invalid,"조회 후 현재 내역이 변경"):
            export([dict(docs[0],total="99999"),docs[1]],dict(query,batch=snapshot["batch"]))
        content,_,_ = export(docs,dict(query,batch=snapshot["batch"]))
        with ZipFile(BytesIO(content)) as z:
            self.assertEqual(len(z.namelist()),2)
            for name in z.namelist():
                with pymupdf.open(stream=z.read(name),filetype="pdf") as pdf:
                    content = pdf[0].get_text()
                    self.assertNotIn("비공개",content)
                    self.assertEqual("가상상사" in content,"가상상사" in name)
                    self.assertEqual("다온유통" in content,"다온유통" in name)
                    self.assertEqual("132,000" in content,"다온유통" in name)

    def test_party_primary_book(self):
        from workhub_ledger import party_info
        def read(party):
            with erp.connect() as db:
                return party_info(db, {"party": party})
        book, request, copied = self.book(), str(uuid4()), str(uuid4())
        data = dict(party=self.part, revision=0, contact=read(self.part)["contact"])
        for invalid in (self.part, str(uuid4()), True, None):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **data, primaryBook=invalid)
        self.write("party_profile", request=request, **data, primaryBook=book)
        self.assertTrue(self.write("party_profile", request=request, **data, primaryBook=book)["duplicate"])
        self.assertEqual(self.ledger_state()["partyPrimaryBooks"][self.part], book)
        self.assertNotIn("primaryBook", read(self.part)["contact"])
        self.write("copy_party", request=copied, party=self.part, revision=1, code=self.code+"C",
                   name="복사 거래처", tradeSide="sale", withContact=True)
        self.assertIsNone(read(copied)["primary_book"])
        data["revision"] = 1
        with self.assertRaisesRegex(erp.Invalid, "주결제"):
            self.write("party_profile", **data, bookMemo="기존 화면")
        self.write("party_profile", **data, primaryBook="")
        self.assertNotIn(self.part, self.ledger_state()["partyPrimaryBooks"])

    def test_party_auto_category_by_book(self):
        from workhub_ledger import party_info
        def read(party):
            with erp.connect() as db:
                return party_info(db, {"party": party})
        copied, memo, budget, updated = (str(uuid4()) for _ in range(4))
        for side in ("sale","purchase"):
            self.write("party", code=self.code+side, tradeSide=side, name="가상 동일 상호")
        ids = {p["code"]: str(p["id"]) for p in self.state()["parties"]}
        sale, purchase = (ids[(self.code+side).upper()] for side in ("sale","purchase"))
        name = uuid4().hex[:10]
        cat = dict(name=name, revision=0, retired=False, note="")
        for request,kind in ((memo,"memo"), (budget,"budget")):
            self.write("slip_category", request=request, kind=kind, **cat)
        data = dict(party=sale, contact=read(sale)["contact"], revision=0, grade=3, branchTrade=True)
        for invalid in [budget, [memo], True, str(uuid4())]:
            with self.assertRaisesRegex(erp.Invalid,"범주"):
                self.write("party_profile", **data, autoCategory=invalid)
        key = str(uuid4())
        self.write("party_profile", request=key, **data, autoCategory=memo)
        self.assertTrue(self.write("party_profile", request=key, **data, autoCategory=memo)["duplicate"])
        self.assertEqual(read(sale)["auto_category"], memo)
        self.assertIsNone(read(purchase)["auto_category"])
        self.assertNotIn("autoCategory", read(sale)["contact"])
        self.assertNotIn("partyAutoCategories", self.state())
        self.assertNotIn("partyInactiveCategories", self.state())
        self.write("copy_party", request=copied, party=sale, revision=1, code=self.code+"C",
                   name="복사 거래처", tradeSide="sale", withContact=True)
        self.assertIsNone(read(copied)["auto_category"])
        with self.assertRaisesRegex(erp.Invalid,"범주"):
            self.write("party_profile", **dict(data, revision=1, grade=2))
        original = self.entry("sale", False, party=sale, slipCategory=memo)
        self.write("slip_category", request=updated, kind="memo", **dict(cat, name=name+"N", revision=1, category=memo))
        self.assertEqual(self.ledger_state()["partyAutoCategories"][sale], memo)
        with self.assertRaisesRegex(erp.Invalid,"범주"):
            self.entry("sale", False, party=sale, slipCategory=memo)
        newer = self.entry("sale", False, party=sale, slipCategory=updated)
        manual = self.entry("sale", False, party=sale, slipCategory=budget)
        blank = self.entry("sale", False, party=sale)
        self.write("slip_category", kind="memo", **dict(cat, category=memo, revision=2, retired=True))
        self.assertNotIn(sale,self.ledger_state()["partyAutoCategories"])
        inactive = self.ledger_state()["partyInactiveCategories"]
        self.assertIn(sale, inactive)
        self.assertNotIn(purchase, inactive)
        with self.assertRaisesRegex(erp.Invalid,"범주"):
            self.write("party_profile", party=purchase, revision=0, contact=data["contact"], autoCategory=memo)
        self.write("party_profile", **dict(data, revision=1, grade=2), autoCategory=memo)
        self.write("party_profile", **dict(data, revision=2, grade=2), autoCategory="")
        self.assertNotIn(sale, self.ledger_state()["partyInactiveCategories"])
        self.assertIsNone(read(sale)["auto_category"])
        self.assertEqual(read(sale)["grade"],2)
        self.assertTrue(read(sale)["branch_trade"])
        entries = {str(e["id"]):e for e in self.ledger_state()["entries"]}
        self.assertEqual(entries[original]["slip_category"]["name"],name)
        self.assertEqual(entries[newer]["slip_category"]["name"],name+"N")
        self.assertEqual(entries[manual]["slip_category"]["kind"],"budget")
        self.assertFalse(entries[blank].get("slip_category"))

    def test_branch_trade_and_manual_proof(self):
        from workhub_ledger import party_info
        def read(party):
            with erp.connect() as db:
                return party_info(db, {"party": party})
        copied = str(uuid4())
        for side in ("sale", "purchase"):
            self.write("party", code=self.code+side, tradeSide=side, name="가상 동일 상호")
        ids = {p["code"]: str(p["id"]) for p in self.state()["parties"]}
        sale, purchase = (ids[(self.code+side).upper()] for side in ("sale", "purchase"))
        data = dict(party=sale, revision=0, contact=read(sale)["contact"], grade=3)
        with self.assertRaises(erp.Invalid):
            self.write("party_profile", **data, branchTrade=1)
        key = str(uuid4())
        self.write("party_profile", request=key, **data, branchTrade=True)
        self.assertTrue(self.write("party_profile", request=key, **data, branchTrade=True)["duplicate"])
        self.assertIs(read(sale)["branch_trade"], True)
        self.assertIsNone(read(purchase)["branch_trade"])
        self.assertNotIn("branchTrade", read(sale)["contact"])
        with self.assertRaises(erp.Invalid):
            self.write("party_profile", **dict(data, revision=1, grade=2))
        self.write("copy_party", request=copied, party=sale, revision=1, code=self.code+"C",
                   name="복사 거래처", tradeSide="sale", withContact=True)
        self.assertIsNone(read(copied)["branch_trade"])
        self.assertNotIn("partyBranches", self.state())
        self.assertIn(sale, self.ledger_state()["partyBranches"])
        self.assertNotIn(purchase, self.ledger_state()["partyBranches"])
        for invalid in (dict(noProof=True), dict(proofBasis=True), dict(noProof=1, proofBasis=True),
                        dict(noProof="yes", proofBasis=True), dict(noProof=True, proofBasis=False),
                        dict(noProof=True, proofBasis=True, baljuLine="TEST", baljuOrder="SO", baljuAmount=132000)):
            with self.assertRaisesRegex(erp.Invalid, "증빙|본지사"):
                self.entry("sale", False, party=sale, **invalid)
        marked = self.entry("sale", False, party=sale, noProof=True, proofBasis=True)
        manual = self.entry("sale", False, party=sale, noProof=False, proofBasis=True)
        self.write("party_profile", **dict(data, revision=1), branchTrade=False)
        self.assertIs(read(sale)["branch_trade"], False)
        self.assertNotIn(sale, self.ledger_state()["partyBranches"])
        with self.assertRaisesRegex(erp.Invalid, "본지사"):
            self.entry("sale", False, party=sale, noProof=True, proofBasis=True)
        with self.assertRaises(erp.Invalid):
            self.write("post", entry=marked, noProof=False)
        self.write("post", entry=marked)
        finance = self.ledger_state()
        rows = {str(r["id"]): r for r in finance["entries"]}
        self.assertIs(rows[marked]["no_proof"], True)
        self.assertIs(rows[manual]["no_proof"], False)
        self.assertEqual(rows[marked]["gross"], 132000)
        self.assertEqual(read(sale)["ar"], "132000")
        self.quantity(100,0,0,100)

    def test_party_grade(self):
        from workhub_ledger import party_info
        def read(key):
            with erp.connect() as db:
                return party_info(db, {"party":key})
        codes = [uuid4().hex[:12].upper() for _ in range(2)]
        for side, code in zip(("sale", "purchase"), codes):
            self.write("party", tradeSide=side, code=code, name="검증상사")
        parties = {p["code"]:str(p["id"]) for p in self.state()["parties"]}
        sale, purchase = (parties[code] for code in codes)
        self.assertEqual(read(sale)["grade"], 1)
        self.assertIsNone(read(purchase)["grade"])
        data = dict(party=sale,revision=0,contact=read(sale)["contact"])
        for bad in (None, 0, 9, True, "2", 1, 3.5):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **data, grade=bad)
        for party in (purchase, self.part):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **dict(data, party=party), grade=2)
        request = str(uuid4())
        self.write("party_profile", **data, request=request, grade=8)
        self.assertTrue(self.write("party_profile", **data, request=request, grade=8)["duplicate"])
        self.assertEqual(read(sale)["grade"], 8)
        with erp.connect() as db:
            grades = erp.snapshot(db, ["erp_finance_view"])["finance"]["partyGrades"]
            self.assertEqual(grades[sale], 8)
            self.assertNotIn(purchase, grades)
        for bad in (dict(request=request,grade=7), dict(grade=6),
                    dict(revision=1,contact=dict(data["contact"],manager="가상"))):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **dict(data,**bad))
        self.write("party_profile", **dict(data, revision=1, grade=1))
        self.assertEqual(read(sale)["grade"], 1)
        self.quantity(100, 0, 0, 100)

    def test_print_ledger_phones(self):
        from workhub_ledger import ledger_phones, party_info
        self.assertEqual(erp.OPERATIONS["ledger_phones"], "erp_finance_view")
        with erp.connect() as db:
            first = party_info(db, {"party": self.part})
        code = uuid4().hex[:12].upper()
        self.write("party", tradeSide="purchase", name=first["name"], code=code)
        second = next(str(p["id"]) for p in self.state()["parties"] if p["code"] == code)
        contact = dict(first["contact"], phone="02-000-1111", manager="비공개", email="test@example.invalid")
        self.write("party_profile", party=self.part, revision=0, contact=contact)
        self.write("party_profile", party=self.part, revision=1, contact=dict(contact, phone="", fax="02-000-2222"))
        with erp.connect() as db:
            data = ledger_phones(db, {"parties": [second, self.part]})
            self.assertEqual(data, {self.part: dict(code=first["code"], phone="", fax="02-000-2222"),
                                    second: dict(code=code, phone="", fax="")})
            for bad in (None, self.part, [], [self.part, self.part], [self.part, str(uuid4())],
                        [None], [str(uuid4()) for _ in range(101)]):
                with self.assertRaises(erp.Invalid):
                    ledger_phones(db, {"parties": bad})

    def test_print_label_addresses(self):
        from workhub_ledger import ledger_addresses, party_info
        self.assertEqual(erp.OPERATIONS["ledger_addresses"], "erp_finance_view")
        with erp.connect() as db:
            first = party_info(db, {"party": self.part})
        code = uuid4().hex[:12].upper()
        self.write("party", tradeSide="purchase", name=first["name"], code=code)
        second = next(str(p["id"]) for p in self.state()["parties"] if p["code"] == code)
        contact = dict(first["contact"], phone="02-000-1111", postal="01234", address="이전 주소", manager="담당")
        self.write("party_profile", party=self.part, revision=0, contact=contact)
        self.write("party_profile", party=self.part, revision=1, contact=dict(contact, address="현재 주소"))
        with erp.connect() as db:
            row = dict(code=first["code"], postal="01234", address="현재 주소")
            self.assertEqual(ledger_addresses(db, {"parties":[self.part], "fields":["phone"]}), {self.part: row})
            self.assertEqual(ledger_addresses(db, {"parties":[second, self.part]}),
                             {self.part: row, second: dict(code=code, postal="", address="")})
            for bad in ([self.part, second, self.part], [], [self.part, str(uuid4())], ["bad"]):
                with self.assertRaises(erp.Invalid):
                    ledger_addresses(db, {"parties": bad})

    def test_party_info(self):
        from workhub_ledger import party_info
        self.assertEqual(erp.OPERATIONS["party_profile"], "erp_finance_write")
        self.assertEqual(erp.OPERATIONS["party_info"], "erp_finance_view")
        def read(party):
            with erp.connect() as db:
                return party_info(db, {"party":party})
        first = read(self.part)
        self.assertEqual((first["revision"],first["ar"],first["ap"]), (0,"0","0"))
        empty = first["contact"]
        contact = dict(empty, business="000-00-00001", manager="가상 담당", phone="02-000-0000",
                       postal="01234", email="test@example.invalid", sector="도매")
        data = dict(party=self.part,revision=0,contact=contact)
        for bad in (dict(business="000000-0000000"),dict(phone="abcdefg"),dict(email="이메일"),
                    dict(postal="0012"),dict(fax="123"),dict(ceo="가"*61),dict(address="x\ny"),
                    dict(manager=True),dict(bank="0000")):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **dict(data,contact=dict(contact,**bad)))
        for bad in (dict(contact={}),dict(contact=empty),dict(revision=1),dict(party=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **dict(data,**bad))
        request = str(uuid4())
        self.write("party_profile",request=request,**data)
        self.assertTrue(self.write("party_profile",request=request,**data)["duplicate"])
        self.assertEqual(read(self.part)["contact"], dict(contact,business="0000000001"))
        self.assertNotIn("가상 담당", str(self.state()))
        with erp.connect() as db:
            self.assertNotIn("가상 담당",str(erp.snapshot(db,["erp_finance_view","erp_view"])))
            log = db.execute("SELECT payload FROM erp.action WHERE id=%s",(request,)).fetchone()["payload"]
            self.assertEqual(set(log), {"party","revision"})
        for kwargs in (dict(request=request,actor=2),dict(request=request,contact=empty),
                       dict(contact=empty),dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("party_profile",**dict(data,**kwargs))
        code = uuid4().hex[:10].upper()
        self.write("party",tradeSide="purchase",name=first["name"],code=code)
        other = str(next(p["id"] for p in self.state()["parties"] if p["code"]==code))
        other_data = dict(data,party=other,contact=dict(contact,manager="다른 담당"))
        for ack in ("","0000000002"):
            with self.assertRaisesRegex(erp.Invalid, "동일한 사업자번호"):
                self.write("party_profile",confirmBusiness=ack,**other_data)
        self.write("party_profile",confirmBusiness="0000000001",**other_data)
        self.assertEqual(read(self.part)["contact"]["manager"],"가상 담당")
        self.assertEqual(read(other)["contact"]["manager"],"다른 담당")
        self.write("party_profile",party=other,revision=1,contact=empty)
        self.assertEqual(read(other)["revision"],2)
        self.assertEqual(read(other)["contact"],empty)
        self.assertEqual(read(self.part)["revision"],1)

    def test_profile_duplicate_matches_only_current_codes(self):
        from workhub_ledger import party_info
        def read(key):
            with erp.connect() as db:
                return party_info(db, {"party": key})
        empty = read(self.part)["contact"]
        business = "0030000901"
        contact = dict(empty, business=business, manager="가상 담당")
        keys = []
        for side in ("sale", "purchase"):
            code = uuid4().hex[:10].upper()
            self.write("party", tradeSide=side, name="동명 업체", code=code)
            key = str(next(p["id"] for p in self.state()["parties"] if p["code"] == code))
            self.write("party_profile", party=key, revision=0, contact=contact, confirmBusiness=business)
            keys.append(key)
        def check(expected):
            with self.assertRaises(erp.DuplicateBusiness) as conflict:
                self.write("party_profile", party=self.part, revision=0,
                           contact=dict(contact, business="003-00-00901"))
            self.assertCountEqual(conflict.exception.parties, expected)
            self.assertNotIn("가상 담당", str(conflict.exception))
            self.assertEqual(read(self.part)["revision"], 0)
        check(keys)
        self.write("party_profile", party=keys[1], revision=1, contact=empty)
        check(keys[:1])
        self.write("party_profile", party=keys[0], revision=1, contact=empty)
        self.write("party_profile", party=self.part, revision=0, contact=contact)
        self.assertEqual(read(self.part)["revision"], 1)

    def test_party_book_memo(self):
        from workhub_ledger import party_info
        def read(key):
            with erp.connect() as db:
                return party_info(db, {"party":key})
        initial = read(self.part)
        self.assertEqual(initial["bookMemo"], "")
        fields = dict(party=self.part, revision=0, contact=initial["contact"])
        for invalid in [True, None, "가"*1001, "bad\x00memo", "bad\tmemo"]:
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **fields, bookMemo=invalid)
        key = str(uuid4())
        memo = "INTERNAL_NOTE\r\n둘째 줄"
        self.write("party_profile", request=key, **fields, bookMemo=memo)
        self.assertTrue(self.write("party_profile", request=key, **fields, bookMemo=memo)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("party_profile", request=key, **fields, bookMemo="다른 내용")
        current = read(self.part)
        self.assertEqual(current["bookMemo"], "INTERNAL_NOTE\n둘째 줄")
        self.assertEqual(current["contact"], initial["contact"])
        self.assertNotIn("INTERNAL_NOTE", str(self.state()))
        with erp.connect() as db:
            log = db.execute("SELECT payload FROM erp.action WHERE id=%s", (key,)).fetchone()["payload"]
            self.assertNotIn("INTERNAL_NOTE", str(log))
        other = str(uuid4())
        self.write("copy_party", request=other, party=self.part, revision=1, tradeSide="purchase",
                   name=initial["name"], code=uuid4().hex[:12], withContact=True)
        self.assertEqual(read(other)["bookMemo"], "")
        for change in [dict(revision=0,bookMemo="stale"),dict(revision=1,bookMemo=memo),
                       dict(revision=1,contact=dict(initial["contact"],manager="기존화면"))]:
            with self.assertRaises(erp.Invalid):
                self.write("party_profile", **dict(fields,**change))
        self.write("party_profile", **dict(fields,revision=1), bookMemo="가"*1000)
        self.assertEqual(read(self.part)["bookMemo"], "가"*1000)
        self.write("party_profile", **dict(fields,revision=2), bookMemo="")
        self.assertEqual(read(self.part)["bookMemo"], "")

    def test_copy_party(self):
        from workhub_ledger import party_info
        def read(party):
            with erp.connect() as db:
                return party_info(db, {"party":party})
        info = read(self.part)
        contact = dict(info["contact"],manager="원본 담당",business="0000000002")
        self.write("party_profile",party=self.part,revision=0,contact=contact)
        data = dict(party=self.part,revision=1,code=uuid4().hex[:12],tradeSide="sale",name=info["name"],withContact=True)
        for bad in (dict(code=info["code"].lower()),dict(tradeSide="both"),dict(withContact=1),
                    dict(revision=0),dict(revision=2),dict(code=""),dict(party=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.write("copy_party",**dict(data,**bad))
        key = str(uuid4())
        self.write("copy_party",request=key,**data)
        self.assertTrue(self.write("copy_party",request=key,**data)["duplicate"])
        clone = read(key)
        self.assertEqual((clone["trade_side"],clone["code"]),("sale",data["code"].upper()))
        self.assertEqual(clone["contact"],contact)
        self.assertEqual((clone["ar"],clone["ap"]),("0","0"))
        self.write("party_profile",party=key,revision=1,contact=dict(contact,manager="새 담당"))
        self.assertEqual(read(self.part)["contact"]["manager"],"원본 담당")
        second = str(uuid4())
        self.write("copy_party",request=second,**dict(data,code=uuid4().hex[:12],tradeSide="purchase",withContact=False))
        self.assertEqual(read(second)["revision"],0)
        self.assertEqual(read(second)["contact"],info["contact"])
        self.assertFalse(any(str(i["party_id"]) in (key,second) for i in self.ledger_state()["privateItems"]))

    def test_order_category(self):
        def catalog():
            with erp.connect() as db:
                return erp.snapshot(db, ["erp_view", "erp_manage"])["orderCategories"]

        code = catalog()["nextCode"]
        data = dict(code=code, revision=0, name="Order-"+self.code, memo="내부", retire=False)
        for change in (dict(name=" "), dict(retire=True), dict(code=True), dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("order_category", **dict(data, **change))
        request = str(uuid4())
        self.assertTrue(self.write("order_category", request=request, **data)["saved"])
        self.assertTrue(self.write("order_category", request=request, **data)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("order_category", **dict(data, code=code+1, name=data["name"].upper()))
        self.write("order_category", **dict(data, revision=1, memo="수정"))
        with self.assertRaises(erp.Invalid):
            self.write("order_category", **dict(data, revision=1, memo="덮어쓰기"))
        self.assertEqual(catalog()["rows"][-1]["memo"], "수정")
        with erp.connect() as db:
            view = erp.snapshot(db, ["erp_view"])
            self.assertNotIn("memo", view["orderCategories"]["rows"][-1])
            self.assertNotIn(data["name"], [r["name"] for r in view["itemCategories"]["rows"]])
        retired = dict(data, revision=2, memo="수정", retire=True)
        for bad in (dict(revision=1), dict(memo="변조"), dict(name="다름")):
            with self.assertRaises(erp.Invalid):
                self.write("order_category", **dict(retired, **bad))
        key = str(uuid4())
        self.write("order_category", request=key, **retired)
        self.assertTrue(self.write("order_category", request=key, **retired)["duplicate"])
        self.assertNotIn(code, [row["code"] for row in catalog()["rows"]])
        self.assertEqual(catalog()["nextCode"], code+1)
        with self.assertRaises(erp.Invalid):
            self.write("order_category", **data)

    def test_item_category(self):
        def catalog():
            with erp.connect() as db:
                return erp.snapshot(db, ["erp_view", "erp_manage"])["itemCategories"]

        code = catalog()["nextCode"]
        data = dict(code=code, revision=0, name="팬-"+self.code, memo="분류비고", retire=False)
        for change in (dict(name=" "), dict(code=True), dict(code=code+1), dict(revision=1),
                       dict(retire=True), dict(retire=0), dict(memo="X"*161)):
            with self.assertRaises(erp.Invalid):
                self.write("item_category", **dict(data, **change))
        request = str(uuid4())
        self.assertTrue(self.write("item_category", request=request, **data)["saved"])
        self.assertTrue(self.write("item_category", request=request, **data)["duplicate"])
        self.assertEqual(catalog()["nextCode"], code+1)
        self.assertEqual(catalog()["rows"][-1]["memo"], data["memo"])
        with erp.connect() as db:
            self.assertNotIn("memo", erp.snapshot(db, ["erp_view"])["itemCategories"]["rows"][-1])
        with self.assertRaises(erp.Invalid):
            self.write("item_category", **dict(data, code=code+1))
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        link = dict(sku=sku, revision=0, alias="", brand="", qty=None, price=None)
        self.write("item_profile", **link, category=code, categoryRevision=1)
        with self.assertRaises(erp.Invalid):
            self.write("item_category", **dict(data, revision=1, retire=True))
        changed = dict(data, revision=1, name="세라믹-"+self.code)
        self.write("item_category", **changed)
        with self.assertRaises(erp.Invalid):
            self.write("item_category", **dict(changed, memo="덮어쓰기"))
        link.update(revision=1, brand="무이")
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **link)
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **link, category=code, categoryRevision=1)
        self.write("item_profile", **link, category=None)
        self.write("item_category", **dict(changed, revision=2, retire=True))
        self.assertNotIn(code, [r["code"] for r in catalog()["rows"]])
        self.assertEqual(catalog()["nextCode"], code+1)
        with self.assertRaises(erp.Invalid):
            self.write("item_category", **data)
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **dict(link, revision=2), category=code, categoryRevision=3)
        self.quantity(100, 0, 0, 100)

    def test_item_category_assignment_race(self):
        with erp.connect() as db:
            code = erp.snapshot(db, ["erp_view", "erp_manage"])["itemCategories"]["nextCode"]
        category = dict(code=code, name="경합-"+self.code, memo="", revision=0, retire=False)
        self.write("item_category", **category)
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        link = dict(sku=sku, revision=0, alias="", brand="", qty=None, price=None, category=code, categoryRevision=1)
        gate = threading.Barrier(2)

        def attempt(args):
            gate.wait(timeout=10)
            try:
                self.write(args[0], **args[1])
                return True
            except erp.Invalid:
                return False

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcome = list(pool.map(attempt, [("item_profile", link),
                ("item_category", dict(category, revision=1, retire=True))]))
        self.assertEqual(sum(outcome), 1)
        snap = self.state()
        self.assertEqual(outcome[0], any(r["code"] == code for r in snap["itemCategories"]["rows"]))
        self.assertEqual(outcome[0], any(r["category"] == code for r in snap["itemProfiles"]))

    def test_grade_settings(self):
        initial = self.ledger_state()["gradeSettings"]
        self.assertFalse(initial["enabled"])
        rows = [dict(label="", rate="") for _ in range(8)]
        rows[0] = dict(label="도매", rate="12.3456")
        rows[7] = dict(label="기타", rate="-100")
        data = dict(ranks=rows, enabled=True, revision=0)
        for bad in (dict(enabled=1), dict(ranks=rows[1:]), dict(revision=1),
                    dict(ranks=[dict(label="가"*17,rate="10")]*8)):
            with self.assertRaises(erp.Invalid):
                self.write("grade_settings", **dict(data, **bad))
        for rate in (True, None, "0.12345", "-100.001", "NaN", "1e4", "1."):
            with self.assertRaises(erp.Invalid):
                self.write("grade_settings", **dict(data,ranks=rows[:7]+[dict(label="",rate=rate)]))
        uid = str(uuid4())
        self.write("grade_settings", request=uid, **data)
        self.assertTrue(self.write("grade_settings", request=uid, **data)["duplicate"])
        self.assertEqual(self.ledger_state()["gradeSettings"], dict(data, revision=1))
        with self.assertRaises(erp.Invalid):
            self.write("grade_settings", **dict(data,enabled=False))
        self.write("grade_settings", **dict(data,enabled=False,revision=1))
        self.assertEqual(self.ledger_state()["gradeSettings"], dict(data,enabled=False,revision=2))
        self.assertNotIn("gradeSettings", str(self.state()))
        self.quantity(100, 0, 0, 100)

    def test_item_grade_values(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku, revision=0, alias="", brand="", qty=None, price=None)
        grades = [dict(price=None, qty=None) for _ in range(8)]
        for bad in ([], grades, grades[1:], [dict(price=3)]*8, [dict(price=True,qty=1)]*8,
                    [dict(price=10**12, qty=1)]*8, [dict(price=1234, qty=0)]*8):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", **data, grades=bad)
        grades[0] = dict(price=0, qty=1)
        grades[-1] = dict(price=12345, qty=12)
        self.write("item_profile", **data, grades=grades)

        def profile(permissions):
            with erp.connect() as db:
                rows = erp.snapshot(db, permissions)["itemProfiles"]
                return next(p for p in rows if p["code"] == self.code.upper())

        full = ["erp_view", "erp_finance_view"]
        self.assertIsNone(profile(["erp_view"])["grades"])
        self.assertEqual(profile(full)["grades"], grades)
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **dict(data, revision=1, brand="다른 화면"))
        self.write("item_profile", **dict(data, revision=1, grades=None))
        self.assertIsNone(profile(full)["grades"])
        self.quantity(100, 0, 0, 100)

    def test_opening_unit_price(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku, alias="", brand="", qty=None, price=250)
        def snapshot(finance):
            with erp.connect() as db:
                state = erp.snapshot(db, ["erp_view", "erp_finance_view"] if finance else ["erp_view"])
            return state["stock"], next((p for p in state["itemProfiles"] if p["code"] == self.code.upper()), None)
        stock, _ = snapshot(False)
        for value in (-1, 10**12, True, "0", 1.5):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=0, openingPrice=value, **data)
        for version, value in enumerate((0, 999_999_999_999, None)):
            self.write("item_profile", revision=version, openingPrice=value, **data)
            current, masked = snapshot(False)
            self.assertEqual(current, stock)
            self.assertIsNone(masked["opening_price"])
            _, row = snapshot(True)
            self.assertEqual((row["purchase_price"], row["opening_price"]), (250, value))
            if value is not None:
                with self.assertRaises(erp.Invalid):
                    self.write("item_profile", revision=version+1, **dict(data, price=500))
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=version+1, openingPrice=value, **data)

    def test_item_type(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku, alias="", brand="", qty=None, price=None)
        for value in ("세트", "원자재", False, [], ""):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=0, itemType=value, **data)
        for version, value in enumerate(("일반", "제품", "부품", "반제품", None)):
            self.write("item_profile", revision=version, itemType=value, **data)
            with erp.connect() as db:
                row = next(p for p in erp.snapshot(db, ["erp_view"])["itemProfiles"] if p["code"] == self.code.upper())
            self.assertEqual((row["revision"], row["item_type"]), (version+1, value))
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=version+1, itemType=value, **data)
            if value is not None:
                with self.assertRaises(erp.Invalid):
                    self.write("item_profile", revision=version+1, **dict(data, brand="이전 화면"))

    def test_item_specification(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku, alias="", brand="", qty=None, price=1100)

        def profile(rights):
            with erp.connect() as db:
                return next(p for p in erp.snapshot(db, rights)["itemProfiles"] if p["code"] == self.code.upper())

        self.write("item_profile", revision=0, **data)
        self.assertEqual(profile(["erp_view"])["specification"], "")
        for value in (False, None, 10, "1\n2", " 24cm ", "가"*81):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=1, specification=value, **data)
        spec = "팬 28cm · 2개입"
        key = str(uuid4())
        for duplicate in (False, True):
            result = self.write("item_profile", request=key, revision=1, specification=spec, **data)
            self.assertEqual(bool(result.get("duplicate")), duplicate)
        limited = profile(["erp_view"])
        self.assertEqual((limited["revision"], limited["specification"], limited["purchase_price"]), (2, spec, None))
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", revision=2, **dict(data, alias="이전 화면"))
        for revision in (1, 2):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", revision=revision, specification=spec, **data)
        self.write("item_profile", revision=2, specification="", **data)
        final = profile(["erp_view", "erp_finance_view"])
        self.assertEqual((final["revision"], final["specification"], final["purchase_price"]), (3, "", 1100))

    def test_item_profile(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku, revision=0, alias="  볶음팬  ", brand="무이", qty=12, price=1005)
        def current(permissions):
            with erp.connect() as db:
                profiles = erp.snapshot(db, permissions)["itemProfiles"]
            return next(i for i in profiles if i["code"] == self.code.upper())
        for bad in (dict(sku=str(uuid4())),dict(qty=0),dict(qty=True),dict(price=False),
                    dict(price=-1),dict(price=10**12),dict(alias="가"*81),dict(brand="a\nb"),
                    dict(revision=1),dict(alias="",brand="",qty=None,price=None)):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", **dict(data, **bad))
        key = str(uuid4())
        self.write("item_profile", request=key, **data)
        self.assertTrue(self.write("item_profile", request=key, **data)["duplicate"])
        stock = current(["erp_view"])
        self.assertEqual((stock["alias"],stock["brand"],stock["quantity"]), ("볶음팬","무이",12))
        self.assertIsNone(stock["purchase_price"])
        full = ["erp_view","erp_finance_view"]
        self.assertEqual(current(full)["purchase_price"],1005)
        for change in (dict(price=600),dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", **dict(data, **change))
        self.write("item_profile", **dict(data, revision=1, price=0))
        self.assertEqual(current(full)["purchase_price"],0)
        self.write("item_profile", sku=sku, revision=2, alias="", brand="", qty=None, price=None)
        self.assertIsNone(current(full)["purchase_price"])
        self.assertEqual(current(full)["revision"],3)
        self.assertFalse(current(full)["exclude_report"])
        cleared = dict(sku=sku, revision=3, alias="", brand="", qty=None, price=None)
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **cleared, excludeReport="yes")
        self.write("item_profile", **cleared, excludeReport=True)
        self.assertTrue(current(["erp_view"])["exclude_report"])
        with self.assertRaises(erp.Invalid):
            self.write("item_profile", **dict(cleared, revision=4, alias="변경"))
        self.write("item_profile", **dict(cleared, revision=4), excludeReport=False)
        self.assertFalse(current(full)["exclude_report"])
        self.assertFalse(current(full)["tax_free"])
        for value in ("true", 1, None):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", **dict(cleared, revision=5), taxFree=value)
        self.write("item_profile", **dict(cleared, revision=5), taxFree=True)
        self.assertTrue(current(["erp_view"])["tax_free"])
        for update in (dict(revision=5, taxFree=False), dict(revision=6, alias="이전 화면"),
                       dict(revision=6, taxFree=True)):
            with self.assertRaises(erp.Invalid):
                self.write("item_profile", **dict(cleared, **update))
        self.assertTrue(current(full)["tax_free"])
        self.write("item_profile", **dict(cleared, revision=6), taxFree=False)
        self.assertFalse(current(full)["tax_free"])
        self.assertIsNone(current(full)["purchase_price"])

    def test_private_book_switch(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        rule = dict(party=self.part, side="sale", sku=sku, revision=0, alias="보존", qty=2, price=1000, active=True)
        key = str(uuid4())
        self.write("private_item", request=key, **rule)
        self.write("private_item", **dict(rule, side="purchase"))
        trade = dict(sku=sku, price=1000, qty=2, tax=200, privateBasis=key)
        original = self.entry("sale", **trade)
        switch = dict(party=self.part, side="sale", revision=0, enabled=False)
        for change in (dict(side="both"), dict(side=["sale"]), dict(revision=1), dict(enabled=1),
                       dict(enabled=True), dict(party=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.write("private_book", **dict(switch, **change))
        uid = str(uuid4())
        self.write("private_book", request=uid, **switch)
        self.assertTrue(self.write("private_book", request=uid, **switch)["duplicate"])
        for change in (dict(enabled=True), dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("private_book", **dict(switch, **change))
        def flags():
            return {r["side"]:(r["active"],r["suspended"],r["revision"])
                    for r in self.ledger_state()["privateItems"] if str(r["party_id"]) == self.part}
        self.assertEqual(flags(), {"sale":(True,True,1), "purchase":(True,False,1)})
        with self.assertRaisesRegex(erp.Invalid, "사용 해제"):
            self.entry("sale",False,**trade)
        with self.assertRaisesRegex(erp.Invalid, "사용 해제"):
            self.write("private_item", **dict(rule,revision=1,alias="덮어쓰기"))
        with self.assertRaisesRegex(erp.Invalid, "사용 해제"):
            self.write("renew_items",party=self.part,side="sale",includeNew=True,priceOnly=True,
                       sources=[dict(entry=original,revision=1)])
        self.entry("sale",False,sku=sku,qty=1,price=1000,tax=100)
        self.write("private_book", **dict(switch, revision=1, enabled=True))
        self.assertEqual(flags()["sale"], (True,False,1))
        self.entry("sale",False,**trade)
        self.quantity(100, 0, 0, 100)

    def test_private_item_terms(self):
        self.assertEqual(erp.OPERATIONS["private_item"], "erp_finance_write")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        sale, buy = str(uuid4()), str(uuid4())
        for key, side in ((sale,"sale"),(buy,"purchase")):
            self.write("party", request=key, name="동명 거래처", code=key[:12], tradeSide=side)
        parties = {p["code"]:str(p["id"]) for p in self.state()["parties"]}
        sale, buy = parties[sale[:12].upper()], parties[buy[:12].upper()]
        data = dict(party=sale, side="sale", sku=sku, revision=0, alias="전용 팬", qty=3, price=1000, active=True)
        for bad in (dict(sku=str(uuid4())),dict(party=buy),dict(side="purchase"),dict(side="both"),
                    dict(price=0),dict(qty=True),dict(price=999999999999),dict(active=False),
                    dict(alias=" "),dict(alias="가"*81),dict(active=1),dict(revision=1)):
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **dict(data, **bad))
        key = str(uuid4())
        self.write("private_item", request=key, **data)
        self.assertTrue(self.write("private_item", request=key, **data)["duplicate"])
        self.write("private_item", **dict(data,party=buy,side="purchase",price=700))
        for change in ({},dict(revision=1),dict(revision=1,active=False,price=1100)):
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **dict(data,**change))
        terms = dict(party=sale, sku=sku, price=1000, qty=3, tax=300, privateBasis=key)
        for mismatch in (dict(price=1100),dict(qty=1),dict(party=buy),dict(privateBasis=str(uuid4()))):
            with self.assertRaises(erp.Invalid):
                self.entry("sale",False,**dict(terms,**mismatch))
        voucher = self.entry("sale",**terms)
        new = dict(data,revision=1,price=1250,alias="바뀐 별칭")
        self.write("private_item", **new)
        with self.assertRaises(erp.Invalid):
            self.entry("sale",False,**terms)
        disabled = str(uuid4())
        self.write("private_item",request=disabled,**dict(new,revision=2,active=False))
        with self.assertRaises(erp.Invalid):
            self.entry("sale",False,**dict(terms,privateBasis=disabled,price=1250))
        state = self.ledger_state()
        rows = {str(p["party_id"]):p for p in state["privateItems"] if str(p["sku_id"])==sku}
        self.assertFalse(rows[sale]["active"])
        self.assertEqual(rows[sale]["revision"],3)
        self.assertEqual(rows[buy]["price"],700)
        saved = next(e for e in state["entries"] if str(e["id"]) == voucher)
        self.assertEqual(saved["gross"],3300)
        self.assertEqual(saved["private_basis"],key)
        self.assertEqual((saved["private_alias"],saved["private_revision"]),("전용 팬",1))
        self.assertEqual(saved["memo"], "거래 확인")
        docs = self.document_list({"from":"2026-02-01","to":"2026-02-28","kind":"sales","party":sale})
        self.assertEqual(docs["documents"][0]["total"],"3300")
        for name in ("전용 팬","바뀐 별칭"):
            self.assertNotIn(name, str(docs))
        self.write("private_item", **dict(new,revision=3))
        self.quantity(100,0,0,100)

    def test_quick_batch_tax_basis_is_atomic_and_follows_item_order(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, lid = skus[self.code.upper()], skus[self.code.upper()+"B"]
        self.write("item_profile", sku=lid, revision=0, taxFree=True, alias="", brand="", qty=None, price=None)
        second = dict(sku=lid, qty=2, price=1000, tax=0, memo="뚜껑")
        base = dict(kind="sale", party=self.part, sku=sku, qty=1, price=2961, tax=299, memo="팬",
                    date="2026-02-01", reference=str(uuid4()), extraItems=[second])
        before = self.ledger_state()["entries"]
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · .*과세 구분"):
            self.write("draft", taxFreeBases=[False, False], **base)
        with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
            self.write("draft", taxFreeBases=[False, True], movement=str(uuid4()), **base)
        base["quickEntry"] = True
        for bad in (None, [False], [False, True, False], "01", [True, False], [False, 1]):
            with self.assertRaisesRegex(erp.Invalid, "과세 구분"):
                self.write("draft", taxFreeBases=bad, **base)
        for single in (False, True):
            with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · .*과세 구분"):
                self.write("draft", oneVoucher=single, taxFreeBases=[False, False], **base)
            with self.assertRaisesRegex(erp.Invalid, "2번째 품목 · .*면세"):
                self.write("draft", oneVoucher=single, taxFreeBases=[False, True],
                           **dict(base, extraItems=[dict(second, tax=200)]))
        self.assertEqual(self.ledger_state()["entries"], before)
        self.write("draft", taxFreeBases=[False, True], **base)
        added = [r for r in self.ledger_state()["entries"] if r["reference"].startswith(base["reference"])]
        self.assertEqual(sorted((r["gross"], r["state"]) for r in added), [(2000, "draft"), (3260, "draft")])
        self.quantity(100, 0, 0, 100)

    def test_manual_batch_private_terms_checked_for_each_item(self):
        self.write("sku", code=self.code+"B", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        sku, lid = skus[self.code.upper()], skus[self.code.upper()+"B"]
        self.write("party", name=self.code+"매출처", code=self.code+"X", tradeSide="sale")
        other = str(next(p["id"] for p in self.state()["parties"] if p["code"]==self.code.upper()+"X"))
        def quote(product, **values):
            basis = str(uuid4())
            rule = dict(party=self.part, side="sale", sku=product, revision=0, alias="테스트",
                        qty=2, price=1000, active=True)
            self.write("private_item", request=basis, **dict(rule, **values))
            return basis
        head, old = quote(sku), quote(lid)
        opposite = quote(lid, side="purchase")
        foreign = quote(lid, party=other)
        new = quote(lid, revision=1, price=1200)
        ref = str(uuid4())
        second = dict(sku=lid, qty=2, price=1000, tax=200, memo="뚜껑", privateBasis=old)
        data = dict(kind="sale", party=self.part, sku=sku, qty=2, price=1000, tax=200,
                    memo="팬", privateBasis=head, manualStock=self.stock, date="2026-02-01",
                    request=ref, reference=ref, oneVoucher=True)
        def rows():
            return sorted((r for r in self.ledger_state()["entries"] if r["reference"].startswith(ref)),
                          key=lambda r:r["reference"])
        for basis in (old, opposite, foreign, head, new):
            with self.assertRaisesRegex(erp.Invalid, "2번째 품목.*전용품목"):
                self.write("draft", **data, extraItems=[dict(second, privateBasis=basis)])
            self.assertEqual(rows(), [])
        self.quantity(100,0,0,100)
        changed = dict(second, price=1200, tax=240, privateBasis=new)
        self.write("private_book", party=self.part, side="sale", enabled=False, revision=0)
        with self.assertRaisesRegex(erp.Invalid, "전용품목장"):
            self.write("draft", **data, extraItems=[changed])
        self.write("private_book", party=self.part, side="sale", enabled=True, revision=1)
        self.assertEqual(self.write("draft", **data, extraItems=[changed])["count"], 2)
        self.assertTrue(self.write("draft", **data, extraItems=[changed])["duplicate"])
        self.assertEqual([(r["private_basis"], r["gross"], r["state"]) for r in rows()],
                         [(head,2200,"draft"), (new,2640,"draft")])
        self.quantity(100,0,0,100)
        quote(lid, revision=2, price=1200, active=False)
        with self.assertRaisesRegex(erp.Invalid, "2번째 품목.*전용품목"):
            self.write("draft", **dict(data, request=str(uuid4()), reference=ref+"X"), extraItems=[changed])
        self.assertEqual(len(rows()), 2)
        self.quantity(100,0,0,100)

    def test_private_copy(self):
        for side in ("purchase", "sale"):
            self.write("party", code=self.code+side, name=self.code, tradeSide=side)
        partners = {p["trade_side"]:str(p["id"]) for p in self.state()["parties"] if p["name"] == self.code}
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        rule = dict(party=self.part, side="sale", sku=sku, revision=0, alias="동일품목", qty=4, price=1350, active=True)
        source = str(uuid4())
        self.write("private_item", request=source, **rule)
        data = dict(party=partners["sale"], sourceParty=self.part, side="sale", sources=[source])
        for bad in (dict(side="purchase"),dict(party=partners["purchase"]),dict(party=self.part),
                    dict(sources=[]),dict(sources=[source]*51),dict(sources=[source,source]),
                    dict(sources=[source,str(uuid4())]),dict(sourceParty=partners["purchase"])):
            with self.assertRaises(erp.Invalid):
                self.write("copy_private", **dict(data, **bad))
        changed = str(uuid4())
        self.write("private_item", request=changed, **dict(rule, revision=1, price=1400))
        with self.assertRaises(erp.Invalid):
            self.write("copy_private", **data)
        data["sources"] = [changed]
        self.write("private_book",party=self.part,side="sale",enabled=False,revision=0)
        with self.assertRaises(erp.Invalid):
            self.write("copy_private", **data)
        self.write("private_book",party=self.part,side="sale",enabled=True,revision=1)
        request = str(uuid4())
        self.write("copy_private", request=request, **data)
        self.assertTrue(self.write("copy_private",request=request,**data)["duplicate"])
        with self.assertRaises(erp.Invalid):
            self.write("copy_private", **data)
        copied = [r for r in self.ledger_state()["privateItems"] if str(r["party_id"])==data["party"]]
        self.assertEqual([(r["alias"],r["price"],r["quantity"],r["revision"]) for r in copied],
                         [("동일품목",1400,4,1)])
        self.write("sku",code=self.code+"B",name="복사 테스트",unit="개",warehouse="본창고",safety=0)
        other = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()+"B"))
        second = str(uuid4())
        self.write("private_item",request=second,**dict(rule,sku=other))
        with self.assertRaises(erp.Invalid):
            self.write("copy_private",**dict(data,sources=[second,changed]))
        self.assertEqual(sum(str(r["party_id"])==data["party"] for r in self.ledger_state()["privateItems"]),1)
        self.write("private_book",party=data["party"],side="sale",enabled=False,revision=0)
        with self.assertRaises(erp.Invalid):
            self.write("copy_private",**dict(data,sources=[second]))
        self.write("private_book",party=data["party"],side="sale",enabled=True,revision=1)
        self.write("private_item",**dict(rule,sku=other,revision=1,active=False))
        with self.assertRaises(erp.Invalid):
            self.write("copy_private",**dict(data,sources=[second]))


    def test_private_item_batch_from_sales(self):
        self.write("sku", code=self.code+"B", name="팬 세트", safety=0, unit="세트", warehouse="본창고")
        products = self.ledger_state()["products"]
        a, b = [str(next(p["id"] for p in products if p["code"] == self.code.upper()+suffix))
                for suffix in ("","B")]
        rule = dict(party=self.part,side="sale",sku=a,alias="거래처 팬",qty=5,price=950,revision=0,active=True)
        self.write("private_item", **rule)
        older = self.entry("sale", sku=a, price=1000,qty=3,tax=300)
        newer = self.entry("sale", sku=a, price=1100,qty=4,tax=440,date="2026-01-30")
        other = self.entry("sale", sku=b, price=2000,qty=2,tax=400)
        purchase = self.entry("purchase", sku=a, price=700,qty=3,tax=210)
        draft = self.entry("sale",False,sku=b, price=2100,qty=3,tax=630)
        unlinked = self.entry("sale", price=500,qty=1,tax=50)
        updated = dict(entry=newer,revision=1)
        added = dict(entry=other,revision=0)
        data = dict(party=self.part,side="sale",includeNew=True,priceOnly=True,sources=[updated,added])
        for bad in (dict(side="purchase"),dict(includeNew=False),dict(priceOnly=1),dict(includeNew=None),
                    dict(sources=[updated,updated]),dict(sources=[]),dict(sources=[added]*51),
                    dict(sources=[updated,dict(added,revision=1)]),dict(sources=[dict(updated,revision=0),added]),
                    *(dict(sources=[dict(added,entry=k)]) for k in (unlinked,older,purchase,draft))):
            with self.assertRaises(erp.Invalid):
                self.write("renew_items",**dict(data,**bad))
        def terms():
            return {str(r["sku_id"]):(r["alias"],r["quantity"],r["price"],r["revision"])
                    for r in self.ledger_state()["privateItems"] if str(r["party_id"])==self.part}
        self.assertEqual(terms(), {a:("거래처 팬",5,950,1)})
        request = str(uuid4())
        self.write("renew_items",request=request,**data)
        self.assertTrue(self.write("renew_items",request=request,**data)["duplicate"])
        self.assertEqual(terms(), {a:("거래처 팬",5,1100,2),b:("팬 세트",1,2000,1)})
        both = dict(data,includeNew=False,priceOnly=False,
                    sources=[dict(updated,revision=2),dict(added,revision=1)])
        self.write("renew_items",**both)
        self.assertEqual(terms(), {a:("거래처 팬",4,1100,3),b:("팬 세트",2,2000,2)})
        with self.assertRaises(erp.Invalid):
            self.write("renew_items",**dict(both,sources=[dict(updated,revision=3)]))
        self.write("reverse",entry=newer,date="2026-02-02",reason="갱신 기준 취소")
        with self.assertRaises(erp.Invalid):
            self.write("renew_items",**dict(both,sources=[dict(updated,revision=3)]))
        self.write("private_item",**dict(rule,active=False,qty=4,price=1100,revision=3))
        with self.assertRaises(erp.Invalid):
            self.write("renew_items",**dict(data,sources=[dict(entry=older,revision=4)]))
        self.quantity(100,0,0,100)

    def test_private_item_from_confirmed_slip(self):
        for side in ("sale", "purchase"):
            self.write("party", code=self.code+side, name=self.code, tradeSide=side)
        parties = {p["trade_side"]: str(p["id"]) for p in self.state()["parties"] if p["name"] == self.code}
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        def trade(side="sale", post=True, **more):
            args = dict(sku=sku, qty=3, price=1200, tax=360, party=parties[side])
            return self.entry(side, post, **(args | more))
        def row(key):
            return next(e for e in self.ledger_state()["entries"] if str(e["id"]) == key)
        def items():
            return {e["side"]: e for e in self.ledger_state()["privateItems"] if str(e["sku_id"]) == sku}
        sale = trade(manualStock=self.stock)
        purchase = trade("purchase", price=800, tax=240)
        self.assertTrue(row(sale)["private_item_source"])
        self.assertEqual(items(), {})
        self.quantity(97, 0, 0, 97)
        rule = dict(fromSlip=sale, party=parties["sale"], sku=sku, side="sale", active=True,
                    alias="매출용 별칭", revision=0, qty=3, price=1200)
        for bad in (dict(qty=1), dict(price=1320), dict(sku=str(uuid4())), dict(active=False),
                    dict(party=parties["purchase"], side="purchase"), dict(revision=1), dict(fromSlip="")):
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **(rule | bad))
        reversed_id = trade(date="2026-01-31")
        self.write("reverse", entry=reversed_id, date="2026-02-02", reason="취소 후 등록 금지")
        for key in (reversed_id, trade(post=False), trade(quickEntry=True, date="2026-01-30"), trade(party=self.part),
                    trade(date="2026-01-29", baljuOrder=self.code, baljuLine=self.code,
                          baljuAmount=3960, separateReason="별도 주문")):
            self.assertFalse(row(key)["private_item_source"])
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **dict(rule, fromSlip=key, party=str(row(key)["party_id"])))
        self.write("private_book", party=parties["sale"], side="sale", enabled=False, revision=0)
        with self.assertRaises(erp.Invalid):
            self.write("private_item", **rule)
        self.write("private_book", party=parties["sale"], side="sale", enabled=True, revision=1)
        self.assertEqual(items(), {})
        before = self.ledger_state()
        request = str(uuid4())
        self.write("private_item", request=request, **rule)
        self.assertTrue(self.write("private_item", request=request, **rule)["duplicate"])
        for revision in (0, 1):
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **dict(rule, revision=revision, alias="덮어쓰기"))
        self.write("private_item", **dict(rule, fromSlip=purchase, side="purchase", party=parties["purchase"],
                                          price=800, alias="매입용 별칭"))
        self.assertEqual({k: (v["quantity"], v["price"], v["revision"]) for k,v in items().items()},
                         {"sale": (3,1200,1), "purchase": (3,800,1)})
        stop = dict(rule, active=False, revision=1)
        del stop["fromSlip"]
        self.write("private_item", **stop)
        with self.assertRaises(erp.Invalid):
            self.write("private_item", **dict(rule, revision=2))
        self.assertFalse(items()["sale"]["active"])
        after = self.ledger_state()
        for field in ("entries", "activity"):
            self.assertEqual(before[field], after[field])
        self.quantity(97, 0, 0, 97)

    def test_private_item_uses_only_the_selected_voucher_line(self):
        self.write("party", code=self.code+"P", name=self.code, tradeSide="purchase")
        party = str(next(p["id"] for p in self.state()["parties"] if p["name"] == self.code))
        self.write("sku", code=self.code+"L", name="뚜껑", unit="개", warehouse="본창고", safety=0)
        skus = {p["code"]: str(p["id"]) for p in self.ledger_state()["products"]}
        pan, lid = skus[self.code.upper()], skus[self.code.upper()+"L"]
        extra = dict(sku=lid, qty=2, price=500, tax=100, memo="뚜껑")
        head = self.entry("purchase", False, sku=pan, party=party, qty=3, price=1200, tax=360,
                          oneVoucher=True, extraItems=[extra], manualStock=self.stock)
        def lines():
            return sorted((e for e in self.ledger_state()["entries"] if e["manual_group"] == head),
                          key=lambda e:e["voucher_line"])
        first, second = lines()
        child = str(second["id"])
        rule = dict(fromSlip=child, party=party, sku=lid, side="purchase", active=True,
                    alias="전용 뚜껑", revision=0, qty=2, price=500)
        with self.assertRaises(erp.Invalid):
            self.write("private_item", **rule)
        self.write("post", manualGroup=head, manualTotal=5060, manualLines=[dict(id=head),dict(id=child)])
        self.assertTrue(all(e["private_item_source"] for e in lines()))
        for bad in (dict(fromSlip=head), dict(sku=pan), dict(price=2530)):
            with self.assertRaises(erp.Invalid):
                self.write("private_item", **(rule | bad))
        before = lines()
        self.write("private_item", **rule)
        registered = [e for e in self.ledger_state()["privateItems"] if str(e["party_id"]) == party]
        self.assertEqual([(str(r["sku_id"]),r["quantity"],r["price"]) for r in registered],[(lid,2,500)])
        self.assertEqual(before, lines())
        self.quantity(103,0,0,103)

    def test_private_item_race(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        start = threading.Barrier(2)
        def save(actor):
            start.wait(timeout=8)
            try:
                self.write("private_item",actor=actor,party=self.part,side="purchase",sku=sku,
                           revision=0,alias="동시 등록",qty=1,price=actor*500,active=True)
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(save,[1,2])),1)

    def test_draft_due_plan_is_an_explicit_posting_choice(self):
        from workhub_ledger import plan_history
        today = datetime.now(erp.KST).date()
        plan = dict(planned=today.isoformat(), amount=75000, note="일부 수금 예정")
        sku = next(str(p["id"]) for p in self.ledger_state()["products"] if p["code"]==self.code.upper())
        def current(key):
            return next(e for e in self.ledger_state()["entries"] if str(e["id"])==key)
        def history(key):
            with erp.connect() as db:
                return plan_history(db,{"entry": key})
        for invalid in [None,False,{},dict(plan,amount=True),dict(plan,amount=0),dict(plan,amount=132001),
                        dict(plan,note=" "),dict(plan,note="가"*161),dict(plan,book="other"),
                        dict(plan,planned="2026-02-30"),dict(plan,planned=(today-timedelta(days=1)).isoformat())]:
            with self.assertRaises(erp.Invalid):
                self.entry("sale",False,duePlan=invalid)
        for source in [dict(paymentPlan={}),dict(movement=self.stock),dict(bookingBatch="other"),
                       dict(baljuLine="LINE1",baljuOrder="ORD1"),dict(extraItems=[{}]),dict(bankRef="bank")]:
            with self.assertRaisesRegex(erp.Invalid,"수기 외상"):
                self.entry("sale",False,duePlan=plan,**source)
        with self.assertRaisesRegex(erp.Invalid,"수기 외상"):
            self.entry("income",False,duePlan=plan,book=self.book())
        key=self.entry("sale",False,duePlan=plan,sku=sku,manualStock=self.stock)
        self.assertEqual(current(key)["due_plan"],plan)
        self.assertFalse(history(key))
        for invalid in [{},dict(dueDecision="yes"),dict(dueDecision="register",duePlan=plan)]:
            with self.assertRaises(erp.Invalid):
                self.write("post",entry=key,**invalid)
        self.assertEqual(current(key)["state"],"draft")
        self.quantity(100,0,0,100)
        request=str(uuid4())
        decision=dict(request=request,entry=key,dueDecision="register")
        self.write("post",actor=2,**decision)
        self.assertTrue(self.write("post",actor=2,**decision)["duplicate"])
        self.assertIsNone(current(key)["due_plan"])
        self.assertEqual(current(key)["remaining"],132000)
        self.quantity(88,0,0,88)
        self.assertEqual([(r["revision"],r["amount"],r["note"],r["actor"]) for r in history(key)],
                         [(1,75000,plan["note"],2)])
        self.write("reverse",entry=key,date=today.isoformat(),reason="거래 취소")
        self.quantity(100,0,0,100)
        self.assertIsNone(current(key)["remaining"])
        self.assertEqual(len(history(key)),1)
        for op in ("discard","skip"):
            key=self.entry("purchase",False,duePlan=plan)
            if op=="discard":
                self.write("discard",entry=key,reason="폐기")
            else:
                with patch("workhub_ledger.datetime") as clock:
                    clock.now.return_value=datetime.now(erp.KST)+timedelta(days=1)
                    with self.assertRaisesRegex(erp.Invalid,"지난 일정"):
                        self.write("post",entry=key,dueDecision="register")
                self.write("post",entry=key,dueDecision="skip")
            self.assertFalse(history(key))
        with self.assertRaises(erp.Invalid):
            self.write("post",entry=self.entry("sale",False),dueDecision="register")

    def test_due_plan_cannot_rebill_a_linked_source(self):
        sku=next(str(p["id"]) for p in self.ledger_state()["products"] if p["code"]==self.code.upper())
        plan=dict(planned=datetime.now(erp.KST).date().isoformat(),amount=132000,note="검증")
        for side in ("sale","purchase"):
            first=self.entry(side,False,sku=sku,manualStock=self.stock,duePlan=plan)
            source=self.entry(side,False,sku=sku,baljuOrder="SB-TRADE",baljuLine=self.code,
                              baljuAmount=132000,separateReason="다른 경로 확인")
            for args in [dict(manualStock=self.stock),dict(duePlan=plan),{}]:
                with self.assertRaisesRegex(erp.Invalid,"발주모아"):
                    self.entry(side,False,sku=sku,**args)
            with self.assertRaisesRegex(erp.Invalid,"발주모아"):
                self.write("post",entry=first,dueDecision="register")
            self.assertFalse(any(str(p["entry_id"])==first for p in self.ledger_state()["plans"]))
            self.quantity(100,0,0,100)
            self.write("discard",entry=source)
            self.write("post",entry=first,dueDecision="register")
            self.assertEqual(sum(str(p["entry_id"])==first for p in self.ledger_state()["plans"]),1)
            self.write("reverse",entry=first,reason="검증 완료",date="2026-02-01")
            self.quantity(100,0,0,100)

    def test_due_plan_voucher_allocates_each_line_once(self):
        plan=dict(planned=datetime.now(erp.KST).date().isoformat(),amount=133100,note="납품 후 지급")
        self.write("sku",code=self.code+"X",name="덮개",safety=0,unit="개",warehouse="본창고")
        skus={p["code"]:str(p["id"]) for p in self.ledger_state()["products"]}
        options=dict(sku=skus[self.code.upper()],manualStock=self.stock,oneVoucher=True,
                     extraItems=[dict(sku=skus[self.code.upper()+"X"],qty=2,price=500,tax=100,memo="덮개")])
        with self.assertRaisesRegex(erp.Invalid,"전액"):
            self.entry("purchase",False,duePlan=dict(plan,amount=132000),**options)
        head=self.entry("purchase",False,duePlan=plan,**options)
        lines=sorted((r for r in self.ledger_state()["entries"] if r["manual_group"]==head),key=lambda r:r["serial"])
        self.assertEqual([r["due_plan"] for r in lines],[plan,None])
        ids=[str(r["id"]) for r in lines]
        decision=dict(manualGroup=head,manualTotal=133100,manualLines=[dict(id=i) for i in ids])
        def amounts():
            return {str(r["entry_id"]):r["amount"] for r in self.ledger_state()["plans"] if str(r["entry_id"]) in ids}
        with self.assertRaises(erp.Invalid):
            self.write("post",**decision)
        self.quantity(100,0,0,100)
        self.assertEqual(amounts(),{})
        request=str(uuid4())
        self.write("post",request=request,dueDecision="register",**decision)
        self.assertTrue(self.write("post",request=request,dueDecision="register",**decision)["duplicate"])
        self.assertEqual(amounts(),{head:132000,ids[1]:1100})
        self.quantity(112,0,0,112)

    def test_collection_plan_revision(self):
        from workhub_ledger import plan_history
        trade = self.entry("sale")
        book = self.book()
        first = dict(entry=trade,planned=datetime.now(erp.KST).date().isoformat(),amount=100000,
                     note="담당자 확인",remaining=132000,pending=0,revision=0)
        for change in [dict(note=" "),dict(amount=132001),dict(amount=0,planned=""),
                       dict(planned="2020-01-01"),dict(revision=1),dict(remaining=1)]:
            with self.assertRaises(erp.Invalid):
                self.write("collection_plan",**dict(first,**change))
        before = self.ledger_state()
        request = str(uuid4())
        self.write("collection_plan",request=request,**first)
        self.assertTrue(self.write("collection_plan",request=request,**first)["duplicate"])
        self.assertEqual(self.ledger_state()["activity"],before["activity"])
        with self.assertRaises(erp.EntryChanged) as conflict:
            self.write("collection_plan",**first)
        self.assertEqual(conflict.exception.entry, str(trade))
        payment = self.entry("receipt",False,target=trade,book=book,price=50000)
        follow = dict(first,revision=1,amount=82000)
        with self.assertRaises(erp.EntryChanged) as conflict:
            self.write("collection_plan",**follow)
        self.assertEqual(conflict.exception.entry, str(trade))
        with self.assertRaises(erp.Invalid):
            self.write("collection_plan",**dict(follow,pending=50000,amount=82001))
        self.write("collection_plan",actor=2,**dict(follow,pending=50000))
        self.write("post",entry=payment)
        with self.assertRaises(erp.Invalid):
            self.write("collection_plan",**dict(follow,revision=2,pending=50000))
        self.write("collection_plan",**dict(follow,revision=2,remaining=82000,amount=0,planned="",note="일정 해제"))
        self.entry("receipt",target=trade,book=book,price=82000)
        with self.assertRaises(erp.Invalid):
            self.write("collection_plan",**dict(follow,revision=3,remaining=82000))
        with erp.connect() as db:
            history = plan_history(db,{"entry":trade})
        self.assertEqual([r["amount"] for r in history],[0,82000,100000])
        self.assertEqual([r["actor"] for r in history],[1,2,1])
        self.assertEqual(history[0]["note"],"일정 해제")
        self.quantity(100,0,0,100)

    def test_collection_plan_reversed_before_save(self):
        trade = self.entry("sale")
        today = datetime.now(erp.KST).date().isoformat()
        self.write("reverse", entry=trade, date=today, reason="원전표 취소")
        with self.assertRaises(erp.EntryChanged) as conflict:
            self.write("collection_plan", entry=trade, planned=today, amount=100000,
                       note="담당자 확인", remaining=132000, pending=0, revision=0)
        self.assertEqual(conflict.exception.entry, str(trade))
        with erp.connect() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM erp.collection_plan WHERE entry_id=%s", (trade,)).fetchone())

    def test_collection_plan_race(self):
        trade = self.entry("purchase")
        self.entry("purchase_return",target=trade,qty=2,price=10000,tax=2000)
        values = dict(entry=trade,planned=datetime.now(erp.KST).date().isoformat(),amount=110000,
                      note="월말 지급",remaining=110000,pending=0,revision=0)
        barrier = threading.Barrier(2)
        def save(actor):
            barrier.wait(timeout=8)
            try:
                self.write("collection_plan",actor=actor,**values)
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(save,[1,2])),1)
        current = self.ledger_state()
        self.assertEqual(next(p["amount"] for p in current["plans"] if str(p["entry_id"])==trade),110000)
        self.assertEqual(next(e["remaining"] for e in current["entries"] if str(e["id"])==trade),110000)

    def test_payment_terms(self):
        rule = dict(party=self.part, side="sale", rule="next", value=31, revision=0)
        for bad in (dict(value=0),dict(rule="days",value=366),dict(side="receipt"),dict(revision=3)):
            with self.assertRaises(erp.Invalid):
                self.write("payment_terms", **dict(rule, **bad))
        self.write("payment_terms", **rule)
        with self.assertRaises(erp.Invalid):
            self.write("payment_terms", **rule)
        self.write("payment_terms", **dict(rule,rule="days",value=30,revision=1))
        self.write("payment_terms", **dict(rule,side="purchase"))
        terms = [t for t in self.ledger_state()["terms"] if str(t["party_id"]) == self.part]
        self.assertEqual({(t["side"],t["value"],t["revision"]) for t in terms},
                         {("sale",30,2),("purchase",31,1)})
        self.assertNotIn("terms", self.state())

    def test_group_rollback_and_party(self):
        book = self.book()
        first, second = sorted([self.entry("sale"), self.entry("sale")])
        parts = [dict(target=first, amount=10000), dict(target=second, amount=15000)]
        data = dict(party=self.part,book=book,bankRef="GROUP-2",date="2026-02-02",amount=25000,parts=parts)
        self.write("party",code=self.code+"2",name="다른 거래처")
        other = str(next(p["id"] for p in self.state()["parties"] if p["code"] == self.code.upper()+"2"))
        other_sale = self.entry("sale",party=other)
        with self.assertRaises(erp.Invalid):
            self.write("receipt_group", **dict(data,parts=[parts[0],dict(target=other_sale,amount=15000)]))
        group = str(uuid4())
        self.write("receipt_group",request=group,**data)
        # A later manual draft with the exact same date and deposit must block confirmation.
        manual = self.entry("receipt",False,book=book,target=first,price=25000,date="2026-02-02")
        with self.assertRaises(erp.Invalid):
            self.write("post",entry=group,group=group)
        self.write("discard",entry=manual)
        self.write("post",entry=group,group=group)
        with self.assertRaises(erp.Invalid):
            self.write("reverse",entry=group,group=group,date="2026-02-01",reason="잘못된 날짜")
        state = self.ledger_state()
        self.assertEqual(int(next(b["balance"] for b in state["books"] if str(b["id"])==book)),25000)
        self.assertEqual(sum(e["receipt_group"] is not None and str(e["receipt_group"])==group
                             for e in state["entries"]),2)

    def test_receipt_group(self):
        book = self.book(100)
        first, second = self.entry("sale"), self.entry("sale")
        parts = [dict(target=first,amount=132000),dict(target=second,amount=18000)]
        data = dict(party=self.part,book=book,bankRef="GROUP-1",date="2026-02-02",amount=150000,parts=parts)
        def balances():
            state = self.ledger_state()
            return (int(next(b["balance"] for b in state["books"] if str(b["id"]) == book)),
                    *(next(e["remaining"] for e in state["entries"] if str(e["id"]) == k) for k in (first,second)))
        for bad in [dict(parts=[parts[0],parts[0]]), dict(amount=149999),
                    dict(amount=265000,parts=[parts[0],dict(target=second,amount=133000)]),
                    dict(party=str(uuid4())),dict(date="2026-01-31"),dict(bankRef="")]:
            with self.assertRaises(erp.Invalid):
                self.write("receipt_group", **dict(data,**bad))
        group = str(uuid4())
        self.write("receipt_group", **data,request=group)
        self.assertTrue(self.write("receipt_group", **data,request=group)["duplicate"])
        rows = [r for r in self.ledger_state()["entries"] if str(r["receipt_group"]) == group]
        self.assertEqual([e["bank_ref"] for e in rows], ["GROUP-1","GROUP-1"])
        self.assertEqual(balances(),(100,132000,132000))
        with self.assertRaises(erp.Invalid):
            self.write("post",entry=group)
        with self.assertRaises(erp.Invalid):
            self.entry("receipt",False,book=book,target=second,bankRef="group-1",price=1)
        with self.assertRaises(erp.Invalid):
            self.entry("receipt",False,book=book,target=second,price=115000)
        self.write("post",entry=str(rows[0]["id"]),group=group)
        self.assertEqual(balances(),(150100,0,114000))
        self.write("reverse",entry=group,group=group,reason="배분 정정",date="2026-02-02")
        self.assertEqual(balances(),(100,132000,132000))
        retry = str(uuid4())
        self.write("receipt_group", **data,request=retry)
        self.write("discard",entry=retry,group=retry)
        self.assertEqual(balances(),(100,132000,132000))
        self.quantity(100,0,0,100)

    def test_competing_bank_drafts(self):
        book = self.book()
        sale = self.entry("sale")
        barrier = threading.Barrier(2)

        def worker(ref):
            barrier.wait(timeout=5)
            try:
                self.entry("receipt", False, book=book, target=sale, price=80000, bankRef=ref)
                return True
            except erp.Invalid:
                return False

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(worker, ["T1","T2"])), 1)
        entries = self.ledger_state()["entries"]
        self.assertEqual(next(e["remaining"] for e in entries if str(e["id"]) == sale), 132000)
        self.assertEqual(sum(e["state"] == "draft" and str(e["target_id"]) == sale for e in entries), 1)

    def test_bank_exceptions(self):
        book = self.book()
        sale = self.entry("sale")
        for change in [dict(bankRef="!"), dict(date="2026-01-01"), dict(price=132001)]:
            with self.assertRaises(erp.Invalid):
                self.entry("receipt", False, **dict(dict(book=book,target=sale,bankRef="T1"), **change))
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, bankRef="T2")
        self.entry("receipt", book=book,target=sale,price=11000)
        with self.assertRaises(erp.Invalid):
            self.entry("receipt", False, book=book,target=sale,price=11000,bankRef="T3")
        self.entry("receipt", False, book=book,target=sale,price=20000,bankRef="T4")
        other = str(uuid4())
        self.write("cash_book",request=other,name=other,date="2026-01-01",opening=0)
        self.entry("receipt", book=other,target=sale,price=20000,bankRef="T4")

    def test_ledger_sides_partial_and_reverse(self):
        book = self.book(2940000)
        sale = self.entry("sale", False)
        buy = self.entry("purchase", price=7000, qty=10, tax=0)
        self.assertFalse(any(str(a["id"]) == sale for a in self.ledger_state()["activity"]))
        self.write("post", entry=sale)
        self.entry("sale_return", target=sale, qty=3, tax=3000)
        payment = self.entry("receipt", target=sale, book=book, price=60000)
        pay = self.entry("payment", target=buy, book=book, price=20000)
        snap = self.ledger_state()
        def balance(s, k):
            return next(e["remaining"] for e in s["entries"] if str(e["id"]) == k)
        self.assertEqual(balance(snap, sale), 39000)
        self.assertEqual(balance(snap, buy), 50000)
        self.assertEqual(next(b["balance"] for b in snap["books"] if str(b["id"]) == book), "2980000")
        last = next(a for a in snap["activity"] if str(a["id"]) == pay)
        self.assertEqual((last["ar_balance"],last["ap_balance"]), ("39000","50000"))
        with self.assertRaises(erp.Invalid):
            self.write("reverse", entry=sale, date="2026-02-02", reason="취소")
        self.write("reverse", entry=payment, date="2026-02-02", reason="수금 착오")
        self.assertEqual(balance(self.ledger_state(), sale), 99000)
        with self.assertRaises(erp.Invalid):
            self.entry("receipt", target=sale, book=book, price=99000, date="2026-02-01")
        self.entry("receipt", target=sale, book=book, price=99000, date="2026-02-02")
        self.assertEqual(balance(self.ledger_state(), sale), 0)
        self.quantity(100, 0, 0, 100)

    def test_link_split_and_unlink(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        source = dict(sku=sku, baljuLine=self.code, baljuOrder="O-1", baljuAmount=22000, qty=2)
        first = self.entry("sale", sku=sku, qty=1, tax=1000)
        second = self.entry("sale", False, sku=sku, qty=1, tax=1000)
        body = dict(source, kind="sale", party=self.part, entries=[first,second])
        with self.assertRaises(erp.Invalid):
            self.write("link_balju",**body)
        self.write("post",entry=second,basis=first)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, tax=2000, **source)
        for mismatch in (dict(entries=[first,first]),dict(party=str(uuid4())),dict(sku=str(uuid4())),
                         dict(kind="purchase"),dict(qty=3),dict(baljuAmount=22001)):
            with self.assertRaises(erp.Invalid):
                self.write("link_balju",**dict(body,**mismatch))
        before = self.ledger_state()["activity"]
        key = str(uuid4())
        self.write("link_balju",request=key,**body)
        self.assertEqual(before,self.ledger_state()["activity"])
        linked = [e for e in self.ledger_state()["entries"] if e["balju_line"]==self.code]
        self.assertEqual(len(linked),2)
        with self.assertRaises(erp.Invalid):
            self.entry("sale",False,tax=2000,separateReason="새 거래",**source)
        with self.assertRaises(erp.Invalid):
            self.write("reverse",entry=first,date="2026-02-02",reason="정정")
        with self.assertRaises(erp.Invalid):
            self.write("unlink_balju",link=key,reason="")
        self.write("unlink_balju",link=key,reason="잘못 연결")
        self.assertFalse(any(e["balju_line"]==self.code for e in self.ledger_state()["entries"]))
        self.assertEqual(before,self.ledger_state()["activity"])
        self.entry("sale", False, tax=2000, separateReason="별도 납품", **source)
        self.quantity(100,0,0,100)

    def test_charge_credit_preserves_original_won(self):
        for side, charge in (("sale", "shipping"), ("purchase", "fee")):
            original = self.entry(side, costType=charge, qty=1, price=2961, tax=296)
            values = dict(target=original, qty=1, price=2961, tax=296)
            before = self.ledger_state()["entries"]
            for change in (dict(tax=299), dict(tax=295), dict(price=2962, tax=295), dict(qty=2)):
                with self.subTest(side=side, change=change), self.assertRaises(erp.Invalid):
                    self.entry(side+"_return", False, **dict(values, **change))
            self.assertEqual(self.ledger_state()["entries"], before)
            draft = self.entry(side+"_return", False, **values)
            with self.assertRaises(erp.Invalid):
                self.entry(side+"_return", False, **values)
            self.write("post", entry=draft)
            rows = {str(e["id"]): e for e in self.ledger_state()["entries"]}
            for key in (original, draft):
                self.assertEqual(tuple(rows[key][f] for f in ("quantity", "price", "tax", "gross")),
                                 (1, 2961, 296, 3257))
            self.assertEqual(str(rows[draft]["target_id"]), original)
            self.quantity(100, 0, 0, 100)

    def test_charges(self):
        for bad in (dict(qty=2,costType="shipping"),dict(qty=1,costType="other")):
            with self.assertRaises(erp.Invalid):
                self.entry("sale",False,**bad)
        key = self.entry("sale", costType="shipping",qty=1,price=3500,tax=0)
        self.entry("purchase", costType="fee",qty=1,price=500,tax=0)
        self.assertEqual(next(e["cost_type"] for e in self.ledger_state()["entries"] if str(e["id"])==key),"shipping")
        self.quantity(100,0,0,100)

    def closing_setup(self, side="sale", link=False):
        from workhub_balju import parse_upload
        from test_erp_balju import statement
        report = parse_upload(statement(credit=False, buy=side=="purchase"))[0]
        report["party"] = "정산-"+self.code
        report["items"][0]["uid"] = self.code
        self.write("party", code="C-"+self.code, name=report["party"])
        with erp.connect() as db:
            party = str(db.execute("SELECT id FROM erp.party WHERE name=%s", (report["party"],)).fetchone()["id"])
            sku = str(db.execute("SELECT id FROM erp.sku WHERE code=%s", (self.code.upper(),)).fetchone()["id"])
        source = dict(baljuLine=self.code, baljuOrder="ORD-01", baljuAmount=20000)
        trade = self.entry(side, party=party, sku=sku, qty=2, tax=0, **({} if link else source))
        if link:
            self.write("link_balju", entries=[trade], party=party, sku=sku, qty=2, kind=side, **source)
        self.entry(side, party=party, costType="shipping", qty=1, price=3500, tax=0)
        return report, party, trade

    def closing_review(self, report, version=None, reason="", actor=1):
        from workhub_closing import process
        with erp.connect() as db:
            return process(db, actor, report if isinstance(report,list) else [report],
                           "apply" if version else "preview",
                           {"X-Workhub-Index":"0","X-Workhub-Review":version,"X-Workhub-Reason":reason})

    def test_closing_draft_review(self):
        report, party, _ = self.closing_setup(link=True)
        original = self.closing_review(report)[0]
        def shipping():
            return self.entry("sale", post=False, party=party, costType="shipping", qty=1, price=300, tax=0)
        draft = shipping()
        blocked = self.closing_review(report)[0]
        self.assertTrue(blocked["issues"])
        self.assertEqual([r["detail"] for r in blocked["rows"] if r["label"] == "초안"
                          and "미확정 전표" in r["issues"]], [draft])
        with self.assertRaises(erp.Invalid):
            self.closing_review(report, original["version"])
        self.write("discard", entry=draft)
        self.assertFalse(self.closing_review(report)[0]["issues"])
        self.write("post", entry=shipping())
        posted = self.closing_review(report)[0]
        self.assertFalse(any(r["label"] == "초안" for r in posted["rows"]))
        self.assertEqual(posted["diff"], -300)

    def test_closing_period_and_reopen(self):
        from workhub_closing import history, reopen
        report, party, trade = self.closing_setup(link=True)
        row = self.closing_review(report)[0]
        self.assertEqual((row["diff"],row["issues"],row["notes"]),(0,[],[]))
        self.closing_review(report, row["version"])
        with erp.connect() as db:
            record = next(r for r in history(db) if r["payload"]["party"]==party)
            group = db.execute("SELECT balju_link FROM erp.ledger_entry WHERE id=%s",(trade,)).fetchone()
        self.assertTrue(record["active"])
        self.assertNotIn("rows",record["payload"])
        closed = [p for p in self.ledger_state()["closedPeriods"] if p["party"]==party]
        self.assertEqual([{k:str(v) for k,v in p.items()} for p in closed],
                         [dict(party=party,side="sale",start=report["start"],end=report["end"])])
        self.assertIn("겹침",str(self.closing_review(dict(report,start="2026-02-27",end="2026-03-04"))))
        with self.assertRaisesRegex(erp.Invalid,"마감"):
            self.entry("sale",party=party)
        with self.assertRaisesRegex(erp.Invalid,"마감"):
            self.write("unlink_balju",link=str(group["balju_link"]),reason="확인")
        with self.assertRaisesRegex(erp.Invalid,"마감"):
            self.write("reverse",entry=trade,date="2026-02-20",reason="취소")
        self.entry("purchase",party=party)
        self.entry("sale",party=party,date="2026-03-01")
        self.entry("receipt",party=party,book=self.book(),target=trade,price=1000)
        key = str(record["id"])
        with self.assertRaises(erp.Invalid), erp.connect() as db:
            reopen(db,2,dict(closed=key,reason=" "))
        with erp.connect() as db:
            reopen(db,2,dict(closed=key,reason="수정 정산서"))
        self.assertFalse(any(p["party"]==party for p in self.ledger_state()["closedPeriods"]))
        with self.assertRaisesRegex(erp.EntryChanged, "발주모아"):
            self.write("reverse",entry=trade,date="2026-02-20",reason="연결 확인")
        with self.assertRaises(erp.Invalid):
            self.closing_review(report,row["version"])
        with self.assertRaises(erp.Invalid), erp.connect() as db:
            reopen(db,2,dict(closed=key,reason="중복"))
        self.write("unlink_balju",link=str(group["balju_link"]),reason="재정산")
        with erp.connect() as db:
            events = [e for e in history(db) if e["payload"]["party"]==party]
        self.assertEqual([e["actor"] for e in events],[2,1])
        self.assertFalse(any(e["active"] for e in events))

    def test_closing_keeps_ten_won_difference(self):
        report, party, prior = self.closing_setup()
        item = report["items"][0]
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        uid = self.code+"-extra"
        draft = self.entry("sale",False,party=party,sku=sku,qty=1,price=2961,tax=296,baljuLine=uid,
                   baljuOrder="ORD-02",baljuAmount=3257,date="2026-02-02")
        self.write("post",entry=draft,basis=prior,priceChecked="yes")
        report["items"].append(dict(item,uid=uid,order="ORD-02",goods=3257,qty=1,shipping=0,total=3257))
        report["goods"] += 3257
        report["total"] += 3257
        row = self.closing_review(report)[0]
        self.assertEqual(row["diff"],-3)
        self.assertIn("10원 반올림 세액 +3원",str(row["rows"]))
        self.assertIn("상품금액 차이",str(row["rows"]))
        detail = next(r["detail"] for r in row["rows"] if r.get("uid")==uid)
        self.assertIn("기장액 3,260원 · 세액 299원 · 기장 전 검토액 3,257원",detail)
        self.assertIn("정산서 − 검토액 0원",detail)
        with self.assertRaises(erp.Invalid):
            self.closing_review(report,row["version"],"검토액과 일치")
        report["items"][-1].update(goods=3300,total=3300)
        report["goods"] += 43
        report["total"] += 43
        other = self.closing_review(report)[0]
        self.assertEqual(other["diff"],40)
        self.assertIn("정산서 − 검토액 +43원",str(other["rows"]))
        report["items"][-1].update(goods=3260,total=3260)
        report["goods"] -= 40
        report["total"] -= 40
        matched = self.closing_review(report)[0]
        self.assertFalse(matched["issues"])
        self.assertIn("정산서 − 검토액 +3원",str(matched["rows"]))

    def test_closing_rounding_cancellation_and_invalid_review(self):
        from workhub_closing import activity, compare
        report, party, trade = self.closing_setup("purchase")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        uid = self.code+"-extra"
        draft = self.entry("purchase",False,party=party,sku=sku,qty=3,price=2961,tax=888,baljuLine=uid,
                           baljuOrder="ORD-02",baljuAmount=9771,date="2026-02-02")
        self.write("post",entry=draft,basis=trade,priceChecked="yes")
        self.write("reverse",entry=draft,date="2026-02-03",reason="가상 취소")
        day = "2026-02-03"
        item = dict(report["items"][0],event="반품/취소",uid=uid,order="ORD-02",goods=-9770,qty=-3,shipping=0,total=-9770)
        report.update(start=day,end=day,items=[item],goods=-9770,shipping=0,total=-9770)
        result = self.closing_review(report)[0]
        self.assertFalse(result["issues"])
        self.assertEqual(result["diff"],0)
        detail = result["rows"][0]["detail"]
        self.assertIn("매입 취소 수량 -3 · 기장액 -9,770원 · 세액 -887원",detail)
        self.assertIn("기장 전 검토액 -9,771원 · 10원 반올림 세액 +1원",detail)
        self.assertIn("정산서 − 검토액 +1원",detail)
        with erp.connect() as db:
            events = activity(db,party,"purchase",day,day)
        invalid = [{"reviewed_amount": value} for value in [0, True, "9771", 9800]]
        # Rounding 9,769 to 9,770 would imply negative original VAT on a 9,770 supply.
        invalid.append(dict(reviewed_amount=9769, tax=0))
        for bad in invalid:
            rows, amount, _ = compare(report,[dict(events[0],**bad)],party)
            self.assertEqual(amount,-9770)
            self.assertIn("검토액과 기장액 확인 필요",rows[0]["issues"])
            self.assertNotIn("반올림",rows[0]["detail"])
            self.assertNotIn("정산서 − 검토액",rows[0]["detail"])

    def test_closing_offset_and_missing_rows(self):
        report, party, trade = self.closing_setup("purchase")
        item = report["items"][0]
        item.update(goods=19000,total=22500)
        report["items"].append(dict(item,uid="OTHER",goods=1000,qty=1,shipping=0,total=1000))
        row = self.closing_review(report)[0]
        self.assertEqual(row["diff"],0)
        self.assertIn("단가 차이",str(row["rows"]))
        self.assertIn("누락",str(row["rows"]))
        with self.assertRaises(erp.Invalid):
            self.closing_review(report,row["version"])
        self.assertIn("중복",str(self.closing_review([report,report])))
        self.assertIn("동명",str(self.closing_review(dict(report,party="모르는 업체"))))

    def test_closing_stale_and_fees(self):
        report, party, trade = self.closing_setup()
        row = self.closing_review(report)[0]
        self.entry("sale",party=party,costType="fee",qty=1,tax=0,price=800)
        with self.assertRaises(erp.Invalid):
            self.closing_review(report,row["version"],"확인")
        row = self.closing_review(report)[0]
        self.assertEqual((row["diff"],row["fee"]),(0,800))
        with self.assertRaises(erp.Invalid):
            self.closing_review(report,row["version"])
        pending = self.entry("sale",False,party=party)
        self.assertIn("미확정",str(self.closing_review(report)))
        self.write("discard",entry=pending)
        self.closing_review(report,row["version"],"수수료 별도 정산")
        with self.assertRaisesRegex(erp.Invalid,"마감"):
            self.write("reverse",entry=trade,date="2026-02-02",reason="오류")
        self.write("reverse",entry=trade,date="2026-03-01",reason="후속 취소")

    def test_closing_returns(self):
        from workhub_balju import parse_upload
        from test_erp_balju import statement
        report, party, trade = self.closing_setup()
        self.entry("sale_return",party=party,target=trade,price=10000,tax=0,qty=1)
        credit = parse_upload(statement())[0]
        credit["party"] = report["party"]
        for item in credit["items"]:
            item["uid"] = self.code
        row = self.closing_review(credit)[0]
        self.assertFalse(row["issues"])
        self.assertIn("실물 회수",str(row["rows"]))
        returned = next(r for r in row["rows"] if r["label"]=="반품/취소")
        self.assertIn("반입 수량 -1 · 기장액 -10,000원",returned["detail"])
        self.assertNotIn("검토액",returned["detail"])
        self.closing_review(credit,row["version"],"직송 반품 확인")
        self.quantity(100,0,0,100)

    def test_closing_warehouse_credit_and_price(self):
        from workhub_balju import parse_upload
        from test_erp_balju import statement
        report = parse_upload(statement())[0]
        today = datetime.now(erp.KST).date().isoformat()
        report.update(start=today,end=today,party="회수-"+self.code)
        for item in report["items"]:
            item["uid"] = self.code
        self.write("party", code="R-"+self.code, name=report["party"])
        party = str(next(p["id"] for p in self.state()["parties"] if p["name"]==report["party"]))
        self.write("reserve",stock=self.stock,party=party,qty=2,line=self.code)
        order = str(next(o["id"] for o in self.state()["orders"] if str(o["party_id"])==party))
        ship, ret = str(uuid4()), str(uuid4())
        self.write("ship",stock=self.stock,order=order,qty=2,request=ship)
        self.write("return",stock=self.stock,order=order,qty=1,request=ret,note="반품 검수")
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()))
        prior = self.entry("sale",party=party,sku=sku,date="2020-01-01",price=9000,tax=0)
        sale = self.entry("sale",False,party=party,sku=sku,date=today,qty=2,tax=0,movement=ship,
                          baljuLine=self.code,baljuOrder="ORD-01",baljuAmount=20000)
        self.write("post",entry=sale,basis=prior,priceChecked="yes")
        self.entry("sale",party=party,date=today,costType="shipping",qty=1,tax=0,price=3500)
        self.assertIn("회수·반품 수량 차이",str(self.closing_review(report)))
        self.entry("sale_return",party=party,target=sale,qty=1,tax=0,movement=ret,date=today)
        row = self.closing_review(report)[0]
        self.assertFalse(row["issues"])
        self.assertIn("공급단가 변경",str(row["rows"]))
        self.assertIn("회수 1개 중 1개 연결",str(row["rows"]))
        self.closing_review(report,row["version"],"단가 승인")
        self.quantity(99,0,0,98)

    def test_closing_race(self):
        report, party, _ = self.closing_setup("purchase")
        row = self.closing_review(report)[0]
        barrier = threading.Barrier(2)
        def attempt(_):
            barrier.wait(timeout=10)
            try:
                self.closing_review(report,row["version"])
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(attempt,range(2))),1)

    def booking_files(self, shipment=True):
        from test_erp_balju import workbook
        from workhub_booking import sources
        row = self.import_row(qty=2, shipped=datetime.now(erp.KST).date().isoformat())
        if shipment:
            self.import_batch([row], self.import_batch([row]))
        self.write("party", code="SUP-"+self.code, name="공급-"+self.code)
        state = self.state()
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"]==self.code.upper()))
        for kind, company, price in [("sale",row["saleName"],10000),("purchase","공급-"+self.code,7000)]:
            party = str(next(p["id"] for p in state["parties"] if p["name"]==company))
            self.entry(kind, sku=sku, party=party, qty=1, price=price, tax=price//10, date="2024-01-01")
        a = workbook([["판매사","주문번호","주문상품고유번호","상품코드","주문수량","매입단가","매입가","매출단가","매출가"],
                      [row["saleName"],row["order"],row["uid"],row["sku"],2,7700,15400,11000,22000]])
        b = workbook([["매출거래처","매입거래처","거래구분","주문일","출고일","주문번호","주문상품고유번호","상품코드","수량","주소"],
                      [row["saleName"],"공급-"+self.code,"매출",row["ordered"],row["shipped"],row["order"],
                       row["uid"],row["sku"],2,"PRIVATE"]])
        return sources(b+a, {"X-Workhub-Split":str(len(b))})

    def booking(self, files, review=None, selected="[0,1]", source="warehouse", day="0"):
        from workhub_booking import process
        with erp.connect() as db:
            return process(db,1,files,"apply" if review else "preview",
                           {"X-Workhub-Source":source,"X-Workhub-Movement-Day":day,
                            "X-Workhub-Review":review and review["version"],"X-Workhub-Rows":selected})

    def test_order_sale_duplicate_paths(self):
        today = datetime.now(erp.KST).date().isoformat()
        row = self.import_row(qty=2,shipped=today)
        self.import_batch([row],self.import_batch([row]))
        with erp.connect() as db:
            move = db.execute("SELECT * FROM erp.fulfilment WHERE line_ref=%s",(self.code,)).fetchone()
        shipment = str(move["action_id"])
        base = dict(sku=str(move["sku_id"]),party=str(move["party_id"]),qty=2,tax=0,date=today)
        feed = dict(baljuLine=row["uid"],baljuOrder=row["order"],baljuAmount=20000,separateReason="검증")
        def draft(**extra):
            return self.entry("sale",False,**base,**extra)
        with self.assertRaisesRegex(erp.Invalid,"주문번호"):
            draft(movement=shipment,**dict(feed,baljuLine="wrong"))
        first = draft(**feed)
        with self.assertRaisesRegex(erp.Invalid,"발주모아 매출"):
            draft(movement=shipment)
        self.write("discard",entry=first,reason="대조")
        second = draft(movement=shipment)
        with self.assertRaisesRegex(erp.Invalid,"출고에 연결된 매출"):
            draft(**feed)
        with self.assertRaisesRegex(erp.Invalid,"주문번호"):
            draft(**dict(feed,baljuOrder="wrong"))
        self.write("discard",entry=second,reason="대조")
        def attempt(via_feed):
            try:
                draft(**(feed if via_feed else {"movement":shipment}))
                return 1
            except erp.Invalid:
                return 0
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(attempt,[True,False])),1)
        self.quantity(98,0,0,98)

    def test_dispatch_freight_projection(self):
        import json
        from tempfile import TemporaryDirectory
        from package_product_search import export_freight
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        code = files["prices"][0]["sku"]
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]"}
        def preview():
            with erp.connect() as db:
                return book.process(db,1,files,"preview",headers)
        with TemporaryDirectory() as folder, patch("workhub_delivery_app.CONFIG_DIR",Path(folder)):
            path = Path(folder)/"dispatch_freight.json"
            source = dict(code=code, ex=False, individual=3500, carton=9100, purchaseCost=1234,
                          name="not exported", purchaseSupplier="private")
            with self.assertRaises(ValueError):
                export_freight([source,source],path)
            self.assertFalse(path.exists())
            export_freight([source,dict(source,code="BLOCKED",individualBlocked=True),
                            dict(source,code="ZERO",individual=0,ex=True),
                            dict(source,code="UNKNOWN",individual=False)],path)
            with self.assertRaises(FileExistsError):
                export_freight([source],path)
            document = json.loads(path.read_text(encoding="utf8"))
            self.assertEqual(document["items"][0],dict(code=code,ex=False,individual=3500,individualBlocked=False))
            self.assertEqual(book.product_freight(["BLOCKED","ZERO","UNKNOWN"]),
                {"BLOCKED":(False,None,True),"ZERO":(True,0,False),"UNKNOWN":(False,None,False)})
            self.assertEqual(preview()["dispatch"][0]["fee"],3500)
            item = document["items"][0]
            item.update(individual=None,individualBlocked=True)
            path.write_text(json.dumps(document),encoding="utf8")
            self.assertIn("개별배송 불가",str(preview()["dispatch"]))
            files["orders"][0]["combined"] = True
            self.assertEqual(preview()["dispatch"][0]["issues"],[])
            for bad in ([item,item], [dict(item,private="forbidden")], [dict(item,ex=1)],
                        [dict(item,individual=123)], [dict(item,individual=False)]):
                path.write_text(json.dumps(dict(document,items=bad)),encoding="utf8")
                with self.assertRaisesRegex(erp.Invalid,"운임표"):
                    preview()

    def test_dispatch_ten_won_and_reviewed_unit(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        code = files["prices"][0]["sku"]
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1]"}
        with patch.object(book,"product_freight",return_value={code:(False,3257,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            for price in (1, 999999999999):
                headers["X-Workhub-Dispatch"] = f"[[0,3257,false,[[1,{price},4358]],false]]"
                with self.assertRaises(erp.Invalid), erp.connect() as db:
                    book.process(db,1,files,"apply",headers)
            headers["X-Workhub-Dispatch"] = "[[0,3257,false,[[3,3257,4358]],false]]"
            with erp.connect() as db:
                result = book.process(db,1,files,"apply",headers)
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual([e["gross"] for e in rows if e["cost_type"]],[3257,3257])
        for e in rows:
            if e["cost_type"]:
                continue
            buy = e["kind"]=="purchase"
            self.assertEqual((e["original_booking"]["amount"],e["reviewed_amount"],e["price"],e["tax"],e["gross"]),
                             (15400,9771,2961,887,9770) if buy else (22000,13074,3962,1184,13070))
            self.write("post",entry=str(e["id"]),basis=preview["rows"][0 if buy else 1]["basis"],priceChecked="yes")
        compared = self.booking(files,source="direct")["rows"]
        self.assertTrue(all("기존 전표와 원본 불일치" in r["reasons"] for r in compared))
        self.assertEqual([(r["state"],r["linkedReview"]["state"],r["linkedReview"]["qty"],
                           r["linkedReview"]["amount"]) for r in compared],
                         [("check","posted",3,9771),("check","posted",3,13074)])
        for source in files.values():
            source[0]["order"] += "-other"
        self.assertTrue(all("linkedReview" not in r for r in self.booking(files,source="direct")["rows"]))
        for source in files.values():
            source[0]["order"] = source[0]["order"].removesuffix("-other")
        for source in files.values():
            source[0]["uid"] += "-again"
        for kind, unit in (("purchase",3257),("sale",4358)):
            files["prices"][0][kind].update(price=unit,amount=unit*2)
        preview = self.booking(files,source="direct")
        self.assertEqual([(r["state"],r["amount"],r["erpAmount"],r["erpTax"]) for r in preview["rows"]],
                         [("ready",6514,6510,588),("ready",8716,8720,796)])
        result = self.booking(files,preview,source="direct")
        batch = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual(sorted(e["gross"] for e in batch),[6510,8720])
        self.assertEqual([r["state"] for r in self.booking(files,source="direct")["rows"]],["existing","existing"])

    def test_booking_ten_won_partial_returns_and_exemption(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        uid = self.entry("sale",sku=sku,qty=3,price=2961,tax=888,baljuLine=self.code,baljuOrder="TEST",baljuAmount=9771)
        self.entry("sale_return",target=uid,qty=1,price=2961,tax=296)
        with self.assertRaisesRegex(erp.EntryChanged,"잔액"):
            self.entry("sale_return",False,target=uid,qty=2,price=2961,tax=592)
        with self.assertRaisesRegex(erp.EntryChanged,"세액"):
            self.entry("sale_return",False,target=uid,qty=1,price=2961,tax=592)
        self.entry("sale_return",target=uid,qty=2,price=2961,tax=591)
        self.write("item_profile",sku=sku,revision=0,alias="면세",brand="",qty=None,price=None,taxFree=True)
        with self.assertRaisesRegex(erp.Invalid,"면세"):
            self.entry("purchase",False,sku=sku,qty=1,price=3257,tax=0,baljuLine=self.code,baljuOrder="TEST",baljuAmount=3257)
        self.quantity(100,0,0,100)

    def test_booking_single_source_exact_before_rounding(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(sku=sku,qty=1,price=2961,tax=296,baljuLine=self.code,baljuOrder="TEST")
        with self.assertRaisesRegex(erp.Invalid,"원본 상품금액"):
            self.entry("purchase",False,**data,baljuAmount=3258)
        uid = self.entry("purchase",False,**data,baljuAmount=3257)
        row = next(e for e in self.ledger_state()["entries"] if str(e["id"])==uid)
        self.assertEqual((row["reviewed_amount"],row["price"],row["tax"],row["gross"]),(3257,2961,299,3260))
        with self.assertRaisesRegex(erp.Invalid,"이미 등록"):
            self.entry("purchase",False,**data,baljuAmount=3257)

    def test_dispatch_product_fee_and_edits(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        code = files["prices"][0]["sku"]
        stock = self.state()["stock"]
        headers = {"X-Workhub-Source":"direct", "X-Workhub-Dispatch":"[]"}
        def run(edits=None):
            with erp.connect() as db:
                return book.process(db,1,files,"preview" if edits is None else "apply",
                                    headers if edits is None else {**headers,"X-Workhub-Dispatch":edits})
        with patch.object(book,"product_freight",return_value={code:(False,3200,False)}):
            preview = run()
            self.assertEqual(preview["dispatch"][0]["fee"], 3200)
            headers.update({"X-Workhub-Review":preview["version"],"X-Workhub-Rows":"[0,1]"})
            for bad in ("[[0,-1,false,[[2,7700,11000]],false]]","[[0,0,false,[[0,7700,11000]],false]]",
                        "[[0,3200,false,[[2,7700,11000]],true]]"):
                with self.assertRaises(erp.Invalid):
                    run(bad)
            edit = "[[0,3500,false,[[3,8800,12100]],false]]"
            result = run(edit)
            self.assertEqual(result["count"],4)
            rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
            self.assertTrue(all(r["state"]=="draft" for r in rows))
            self.assertEqual(sorted(r["gross"] for r in rows),[3500,3500,26400,36300])
            self.assertEqual({r["kind"] for r in rows if r["cost_type"]=="shipping"},{"purchase","sale"})
            self.assertEqual(self.state()["stock"],stock)
            with self.assertRaises(erp.Invalid):
                run(edit)
            for source in files.values():
                source[0]["uid"] += "-second"
            self.assertIn("처리 이력",str(run()["dispatch"]))

    def test_dispatch_freight_differences_do_not_cancel(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        order = files["orders"][0]
        for source in files.values():
            source.append(dict(source[0], uid=order["uid"]+"-2", order=order["order"]+"-2"))
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1,2,3]"}
        with patch.object(book,"product_freight",return_value={order["sku"]:(False,3100,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            headers["X-Workhub-Dispatch"] = "[[0,3100,false,[[2,7700,11000]],false],[2,3900,false,[[2,7700,11000]],false]]"
            with erp.connect() as db:
                result = book.process(db,1,files,"apply",headers)
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual(len(rows),8)
        basis = {r["kind"]:r["basis"] for r in preview["rows"]}
        for e in rows:
            self.write("post",entry=str(e["id"]),**({} if e["cost_type"] else {"basis":basis[e["kind"]]}))
            if not e["cost_type"]:
                basis[e["kind"]] = str(e["id"])
        for side, name, label, gross in (("sale",order["saleName"],"매출",22000),
                                          ("purchase",order["purchaseName"],"매입",15400)):
            items = [dict(order=o["order"],uid=o["uid"],qty=2,goods=gross,shipping=fee,
                          event=label,issues=[]) for o,fee in zip(files["orders"],[3100,3900])]
            report = dict(party=name,side=side,items=items,start=order["shipped"],end=order["shipped"],
                          goods=2*gross,shipping=7000,total=2*gross+7000,issues=[],type="settlement")
            ok = self.closing_review(report)[0]
            self.assertEqual(ok["issues"],[])
            items[0]["shipping"],items[1]["shipping"] = 3900,3100
            wrong = self.closing_review(report)[0]
            self.assertEqual(wrong["diff"],0)
            self.assertEqual(wrong["ledgerShipping"],7000)
            self.assertIn("상세 오류 2건",wrong["issues"])
            mismatches = {r["order"]:r["source"]-r["amount"] for r in wrong["rows"]
                          if "주문별 배송비 차이" in r["issues"]}
            self.assertEqual(mismatches,{order["order"]:800,order["order"]+"-2":-800})
            with self.assertRaises(erp.Invalid):
                self.closing_review(report,wrong["version"])

    def test_dispatch_item_and_freight_returns(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        order = files["orders"][0]
        today = order["shipped"]
        day = (datetime.fromisoformat(today)-timedelta(days=1)).date().isoformat()
        order.update(ordered=day,shipped=day)
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1]"}
        with patch.object(book,"product_freight",return_value={order["sku"]:(False,3100,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            headers["X-Workhub-Dispatch"] = "[[0,3100,false,[[2,7700,11000]],false]]"
            with erp.connect() as db:
                batch = book.process(db,1,files,"apply",headers)["batch"]
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==batch]
        basis = {r["kind"]:r["basis"] for r in preview["rows"]}
        for e in rows:
            self.write("post",entry=str(e["id"]),**({} if e["cost_type"] else {"basis":basis[e["kind"]]}))
        for side, name, label, price in (("sale",order["saleName"],"매출",10000),
                                          ("purchase",order["purchaseName"],"매입",7000)):
            goods = next(e for e in rows if e["kind"]==side and e["sku_id"])
            fee = next(e for e in rows if e["kind"]==side and e["cost_type"]=="shipping")
            # Freight is order-level. No item/order column is required on the fee voucher itself.
            manual = self.entry(side, costType="shipping", qty=1, price=3100, tax=0, date=day)
            for sources in ([str(fee["id"])], [manual,str(fee["id"])]):
                token = str(uuid4())
                with self.assertRaisesRegex(erp.Invalid, "복사할 수 없는 전표"):
                    self.write("copy_slips", request=token, sources=sources, date=day)
                with erp.connect() as db:
                    self.assertFalse(db.execute("SELECT id FROM erp.action WHERE id=%s OR payload->>'groupRequest'=%s",
                                                (token,token)).fetchall())
            def take(row, tax):
                return self.entry(side+"_return",party=str(row["party_id"]),target=str(row["id"]),
                                  qty=1,price=row["price"],tax=tax,date=day)
            partial = take(goods,price//10)
            gross = price+price//10
            line = dict(order=order["order"],uid=order["uid"],qty=2,goods=2*gross,shipping=3100,event=label,issues=[])
            def check(shipping):
                refund = dict(line,event="반품/취소",qty=-1,goods=-gross,shipping=shipping-3100)
                report = dict(party=name,side=side,items=[line,refund],start=day,end=day,goods=gross,
                              shipping=shipping,total=gross+shipping,issues=[],type="settlement")
                review = self.closing_review(report)[0]
                self.assertEqual(review["ledgerShipping"],shipping)
                self.assertEqual(review["issues"],[])
            check(3100)
            returned = take(fee,0)
            check(0)
            with self.assertRaises(erp.Invalid):
                take(fee,0)
            self.write("reverse",entry=returned,date=day,reason="운임 감액 취소")
            check(3100)
            # Restoring yesterday's item return today does not ship another parcel.
            self.write("reverse",entry=partial,date=today,reason="상품 반품 취소")
            restored = dict(line,qty=1,goods=gross,shipping=0)
            report = dict(party=name,side=side,items=[restored],start=today,end=today,goods=gross,
                          shipping=0,total=gross,issues=[],type="settlement")
            review = self.closing_review(report)[0]
            self.assertEqual(review["ledgerShipping"],0)
            self.assertEqual(review["issues"],[])
        self.quantity(100,0,0,100)

    def test_dispatch_cancelled_freight_with_active_goods(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        order = files["orders"][0]
        day = order["shipped"]
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1]"}
        with patch.object(book, "product_freight", return_value={order["sku"]:(False,3257,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            headers["X-Workhub-Dispatch"] = "[[0,3257,false,[[2,7700,11000]],false]]"
            with erp.connect() as db:
                batch = book.process(db,1,files,"apply",headers)["batch"]
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==batch]
        basis = {r["kind"]:r["basis"] for r in preview["rows"]}
        for e in rows:
            options = {} if e["cost_type"] else {"basis":basis[e["kind"]]}
            self.write("post",entry=str(e["id"]),**options)
        for side,name,label,gross in (("purchase",order["purchaseName"],"매입",15400),
                                      ("sale",order["saleName"],"매출",22000)):
            fee = next(e for e in rows if e["kind"]==side and e["cost_type"]=="shipping")
            self.write("reverse",entry=str(fee["id"]),date=day,reason="가상 배송비 취소")
            line = dict(order=order["order"],uid=order["uid"],qty=2,goods=gross,shipping=0,
                        event=label,issues=[])
            report = dict(party=name,side=side,items=[line],start=day,end=day,goods=gross,
                          shipping=0,total=gross,issues=[],type="settlement")
            review = self.closing_review(report)[0]
            self.assertEqual(review["diff"],0)
            self.assertIn("검토 배송비 3,257원 · 확정 전표 없음",str(review["rows"]))
            with self.assertRaises(erp.Invalid):
                self.closing_review(report,review["version"])
        self.quantity(100,0,0,100)

    def test_dispatch_missing_fee_with_zero_statement(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        order = files["orders"][0]
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1]"}
        with patch.object(book,"product_freight",return_value={order["sku"]:(True,3100,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            headers["X-Workhub-Dispatch"] = "[[0,3200,false,[[2,7700,11000]],true]]"
            with erp.connect() as db:
                result = book.process(db,1,files,"apply",headers)
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual(len(rows),3)
        for entry in rows:
            if entry["cost_type"]:
                self.write("discard",entry=str(entry["id"]),reason="가상 배송비 폐기")
            else:
                basis = next(r["basis"] for r in preview["rows"] if r["kind"]==entry["kind"])
                self.write("post",entry=str(entry["id"]),basis=basis)
        for side, name, label, gross in (("purchase",order["purchaseName"],"매입",15400),
                                          ("sale",order["saleName"],"매출",22000)):
            item = dict(order=order["order"],uid=order["uid"],qty=2,goods=gross,shipping=0,
                        event=label,issues=[])
            report = dict(party=name,side=side,items=[item],start=order["shipped"],end=order["shipped"],
                          goods=gross,shipping=0,total=gross,issues=[],type="settlement")
            review = self.closing_review(report)[0]
            self.assertEqual(review["diff"],0)
            if side=="purchase":
                self.assertEqual(review["issues"],[])
            else:
                self.assertIn("상세 오류 1건",review["issues"])
                self.assertIn("검토 배송비 3,200원 · 확정 전표 없음",str(review["rows"]))
                with self.assertRaises(erp.Invalid):
                    self.closing_review(report,review["version"])

    def test_dispatch_warehouse_and_identity(self):
        import workhub_booking as book
        files = self.booking_files()
        code = files["prices"][0]["sku"]
        before = self.state()["stock"]
        headers = {"X-Workhub-Source":"warehouse", "X-Workhub-Dispatch":"[]",
                   "X-Workhub-Rows":"[0,1]"}
        def run(mode, rate, actor=1):
            with patch.object(book,"product_freight",return_value={code:(False,rate,False)}), erp.connect() as db:
                return book.process(db,actor,files,mode,headers)
        headers["X-Workhub-Review"] = run("preview",3200)["version"]
        headers["X-Workhub-Dispatch"] = "[[0,3200,false,[[3,7700,11000]],false]]"
        with self.assertRaisesRegex(erp.Invalid,"자사 출고"):
            run("apply",3200)
        headers["X-Workhub-Dispatch"] = "[[0,3200,false,[[2,7700,11000]],false]]"
        with self.assertRaisesRegex(erp.Invalid,"다시 대조"):
            run("apply",3100)
        with self.assertRaisesRegex(erp.Invalid,"다시 대조"):
            run("apply",3200,2)
        result = run("apply",3200)
        rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual(len(rows),4)
        self.assertEqual(sum(bool(e["movement_id"]) for e in rows),1)
        self.assertEqual(self.state()["stock"],before)

    def test_dispatch_combined_freight_first(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        for source in files.values():
            source.append(dict(source[0], uid=source[0]["uid"]+"-2"))
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[0,1,2,3]"}
        def review():
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = preview["version"]
            return preview
        with patch.object(book,"product_freight",return_value={files["prices"][0]["sku"]:(False,3100,False)}):
            for amount in (3900,0):
                review()
                headers["X-Workhub-Dispatch"] = f"[[0,{amount},true,[[2,7700,11000],[2,7700,11000]],false]]"
                with erp.connect() as db:
                    result = book.process(db,1,files,"apply",headers)
                def active():
                    return [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
                charges = [e for e in active() if e["cost_type"]=="shipping"]
                self.assertEqual(sorted((e["kind"],e["gross"]) for e in charges),
                                 [("purchase",amount),("sale",amount)] if amount else [])
                for charge in charges:
                    self.write("discard",entry=str(charge["id"]))
                goods = active()
                self.assertEqual(len(goods),4)
                self.assertTrue(all(e["state"]=="draft" and e["reviewed_freight"]==amount for e in goods))
                self.assertTrue(review()["dispatch"][0]["issues"])
                with self.assertRaises(erp.Invalid), erp.connect() as db:
                    book.process(db,1,files,"apply",headers)
                self.assertEqual(len(active()),4)
                self.quantity(100,0,0,100)
                for product in goods:
                    self.write("discard",entry=str(product["id"]))

    def test_dispatch_existing_parcel_ignores_unrelated_partial_rates(self):
        import workhub_booking as book
        rows = [dict(order="A", name=party, party=party, code=code, shipped="2026-12-29",
                     state="existing", linkedReview=dict(delivery=dict(own=False)))
                for code in ("PAN", "LID") for party in ("supplier", "seller")]
        with patch.object(book, "product_freight", return_value={"PAN": (True, 3000, False)}):
            group = book.dispatch_groups(None, rows)[0]
            self.assertEqual(group["issues"], ["기존 전표 또는 원본 대조 필요"])
            self.assertIs(group["own"], False)
            self.assertIsNone(group["fee"])
            rows[-1]["shipped"] = "2026-12-30"
            self.assertIn("업체·출고일·배송 기준 혼합", book.dispatch_groups(None, rows)[0]["issues"])
            rows[-1]["shipped"] = "2026-12-29"
            rows[-1]["linkedReview"]["delivery"]["own"] = True
            self.assertIn("업체·출고일·배송 기준 혼합", book.dispatch_groups(None, rows)[0]["issues"])
            for row in rows:
                row["state"] = "ready"
            self.assertIn("업체·출고일·배송 기준 혼합", book.dispatch_groups(None, rows)[0]["issues"])

    def test_dispatch_combined_and_exclusive(self):
        import workhub_booking as book
        files = self.booking_files(shipment=False)
        files["orders"][0]["purchaseName"] = ""
        for source in files.values():
            source.append(dict(source[0], uid=source[0]["uid"]+"-2"))
        headers = {"X-Workhub-Source":"direct","X-Workhub-Dispatch":"[]","X-Workhub-Rows":"[1,3]"}
        with patch.object(book,"product_freight",return_value={files["prices"][0]["sku"]:(True,3000,False)}):
            with erp.connect() as db:
                preview = book.process(db,1,files,"preview",headers)
            self.assertTrue(preview["dispatch"][0]["combined"])
            headers["X-Workhub-Review"] = preview["version"]
            headers["X-Workhub-Dispatch"] = "[[0,4000,false,[[2,0,11000],[2,0,11000]],true]]"
            with self.assertRaises(erp.Invalid), erp.connect() as db:
                book.process(db,1,files,"apply",headers)
            headers["X-Workhub-Dispatch"] = headers["X-Workhub-Dispatch"].replace("false","true")
            with erp.connect() as db:
                result = book.process(db,1,files,"apply",headers)
            rows = [e for e in self.ledger_state()["entries"] if e["booking_batch"]==result["batch"]]
            self.assertEqual(len(rows),3)
            self.assertTrue(all(r["kind"]=="sale" for r in rows))
            self.assertEqual([r["gross"] for r in rows if r["cost_type"]=="shipping"],[4000])
            with patch.object(book,"product_freight",return_value={}), erp.connect() as db:
                recheck = book.process(db,1,files,"preview",headers)
            self.assertTrue(recheck["dispatch"][0]["issues"])
            self.assertTrue(recheck["dispatch"][0]["saleOnly"])
            for row in recheck["rows"]:
                if row["kind"]=="sale":
                    self.assertEqual(row["linkedReview"]["delivery"],dict(own=True,fee=4000,combined=True))
                else:
                    self.assertNotIn("linkedReview",row)
            items = [r for r in rows if not r["cost_type"]]
            fee = next(r for r in rows if r["cost_type"]=="shipping")
            for item in items:
                self.write("discard", entry=str(item["id"]))
                with erp.connect() as db:
                    blocked = book.process(db,1,files,"preview",headers)
                self.assertIn("기존 전표 또는 원본 대조 필요" if item==items[0] else "동일 업체·주문번호 배송비 처리 이력", blocked["dispatch"][0]["issues"])
                headers["X-Workhub-Review"] = blocked["version"]
                with self.assertRaises(erp.Invalid), erp.connect() as db:
                    book.process(db,1,files,"apply",headers)
            self.write("discard", entry=str(fee["id"]))
            with erp.connect() as db:
                fresh = book.process(db,1,files,"preview",headers)
            headers["X-Workhub-Review"] = fresh["version"]
            with erp.connect() as db:
                retry = book.process(db,1,files,"apply",headers)
            self.assertEqual(retry["count"],3)
            active = [e for e in self.ledger_state()["entries"] if e["freight_key"]==fee["freight_key"]]
            self.assertEqual(len(active),3)
            self.assertTrue(all(e["state"]=="draft" and e["booking_batch"]==retry["batch"] for e in active))
            self.assertEqual([e["gross"] for e in active if e["cost_type"]=="shipping"],[4000])
            self.quantity(100,0,0,100)

    def test_booking_paired_drafts(self):
        files = self.booking_files()
        self.write("party", code="P-"+self.code, name="발주-"+self.code, tradeSide="purchase")
        self.write("party", code="S-"+self.code, name="공급-"+self.code, tradeSide="sale")
        before = self.state()["stock"]
        review = self.booking(files)
        self.assertNotIn("PRIVATE",str(review))
        self.assertEqual([(r["state"],r["price"],r["tax"]) for r in review["rows"]],
                         [("ready",7000,1400),("ready",10000,2000)])
        result = self.booking(files,review)
        ledger = self.ledger_state()
        batch = [e for e in ledger["entries"] if e["booking_batch"]==result["batch"]]
        self.assertEqual(len(batch),2)
        for e in batch:
            self.assertEqual(e["state"],"draft")
            self.assertEqual(bool(e["movement_id"]),e["kind"]=="sale")
            self.assertFalse(any(a["id"]==e["id"] for a in ledger["activity"]))
        with self.assertRaises(erp.Invalid):
            self.booking(files,review)
        self.assertEqual([r["state"] for r in self.booking(files)["rows"]],["existing","existing"])
        self.assertEqual(self.state()["stock"],before)
        for e in batch:
            basis = next(r["basis"] for r in review["rows"] if r["kind"]==e["kind"])
            self.write("post", entry=str(e["id"]), basis=basis)
        self.assertEqual(self.state()["stock"],before)

    def test_booking_price_and_file_exceptions(self):
        files = self.booking_files(shipment=False)
        self.assertTrue(all(r["state"]=="check" for r in self.booking(files)["rows"]))
        def direct():
            return self.booking(files,source="direct")
        files["prices"][0]["sale"].update(price=12000,amount=24000)
        review = direct()
        self.assertEqual([r["state"] for r in review["rows"]],["ready","check"])
        self.assertIn("기존 단가와 차이",review["rows"][1]["reasons"])
        for selected in ("[0,1]","[0,0]","[false]","[-1]"):
            with self.assertRaises(erp.Invalid):
                self.booking(files,review,selected,"direct")
        self.booking(files,review,"[0]","direct")
        self.assertEqual(direct()["rows"][0]["state"],"existing")
        files["orders"][0]["qty"]=3
        self.assertIn("불일치",str(direct()))
        files["prices"].append(files["prices"][0])
        self.assertIn("중복",str(direct()))
        files["prices"]=[]
        self.assertIn("단가 파일에 없음",str(direct()))

    def test_booking_reference_collision(self):
        files = self.booking_files(shipment=False)
        for rows in files.values():
            rows[0]["uid"] = "Order-A"
            rows.append(dict(rows[0], uid="order-a"))
        reviewed = self.booking(files, source="direct")["rows"]
        self.assertEqual(len(reviewed), 4)
        self.assertTrue(all("상품 고유번호 중복" in r["reasons"] for r in reviewed))

    def test_booking_dates_and_stale_basis(self):
        files = self.booking_files()
        files["orders"][0]["shipped"]="2025-01-02"
        self.assertEqual(self.booking(files)["rows"][1]["state"],"check")
        review = self.booking(files,day="1")
        sale = review["rows"][1]
        self.assertEqual(sale["state"],"ready")
        self.assertNotEqual(sale["date"],sale["shipped"])
        self.write("reverse",entry=sale["basis"],reason="단가 재확인",date=datetime.now(erp.KST).date().isoformat())
        with self.assertRaises(erp.Invalid):
            self.booking(files,review,day="1")
        self.assertIn("첫 거래",str(self.booking(files,day="1")))
        self.assertFalse(any(e["balju_line"]==self.code for e in self.ledger_state()["entries"]))

    def test_booking_manual_and_race(self):
        files = self.booking_files()
        row = self.booking(files)["rows"][0]
        self.entry("purchase",False,sku=row["sku"],party=row["party"],date=row["date"],qty=1,price=7000,tax=700)
        review = self.booking(files)
        self.assertIn("수기 전표 후보",str(review))
        def once(_):
            try:
                return self.booking(files,review,"[1]")["count"]
            except erp.Invalid:
                return 0
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(once,[1,2])),1)

    def test_balju_candidate_review(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        for kind in ("sale", "purchase"):
            data = dict(baljuLine=self.code, baljuOrder="ORD-01", baljuAmount=132000, sku=sku,
                        separateReason="다른 주문")
            first = self.entry(kind, False, sku=sku)
            data["reviewedCandidates"] = [first + ":draft"]
            self.write("discard", entry=first)
            other = self.entry(kind, False, sku=sku)
            with self.assertRaisesRegex(erp.Invalid, "기존 전표 후보가 변경"):
                self.entry(kind, False, **data)
            data["reviewedCandidates"] = [other + ":draft"]
            self.write("post", entry=other)
            with self.assertRaisesRegex(erp.Invalid, "기존 전표 후보가 변경"):
                self.entry(kind, False, **data)
            data["reviewedCandidates"] = [other + ":posted"]
            with self.assertRaisesRegex(erp.Invalid, "별도 거래 사유"):
                self.entry(kind, False, **dict(data, separateReason=" "))
            self.entry(kind, False, **data)
        self.quantity(100,0,0,100)

    def test_balju_source(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        data = dict(baljuLine=self.code, baljuOrder="ORD-001", baljuAmount=132000, sku=sku)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, **dict(data,baljuAmount=131999))
        initial = self.entry("sale", False, **data)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, **data)
        self.write("discard",entry=initial)
        self.entry("sale", **data)
        self.entry("purchase", **data)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, **data)
        self.quantity(100,0,0,100)

    def test_statement_workbook(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from workhub_ledger import statement_workbook

        def export(*rows):
            with erp.connect() as db:
                raw, _ = statement_workbook(db, {"rows": list(rows)})
                return load_workbook(BytesIO(raw)).active

        sale = self.entry("sale", reference="=3+2"+self.code)
        purchase = self.entry("purchase")
        other = self.entry("sale")
        first = [sale, 132000, 12000, 132000, 0]
        second = [other, *first[1:]]
        for bad in [[], [first]*101, [first, first], [[purchase, *first[1:]]], [[other]], [[sale, 0, 0, 0, False]]]:
            with self.assertRaises(erp.Invalid):
                export(*bad)
        self.assertEqual(export(first)["I2"].value, "미보관")
        self.write("archive_statement", entry=sale, version=0, lines=[sale])
        with self.assertRaises(erp.Invalid):
            export(first)
        first[4] = 1
        self.assertEqual(export(first)["I2"].value, "보관 일치")
        refund = self.entry("sale_return", target=sale, qty=3, tax=3000)
        with self.assertRaises(erp.Invalid):
            export(first)
        revised = [sale, 99000, 9000, 99000, 1]
        sheet = export(second, revised)
        self.assertEqual(sheet["B3"].data_type, "s")
        self.assertEqual([c.value for c in sheet[3][4:10]], [90000, 9000, 99000, 99000, "보관 후 변경", 1])
        self.write("reverse", entry=refund, date="2026-02-02", reason="오류", statementVersions={sale: 1})
        self.assertEqual(export(first)["I2"].value, "보관 일치")
        self.write("reverse", entry=sale, date="2026-02-02", reason="취소", statementVersions={sale: 1})
        with self.assertRaises(erp.Invalid):
            export(first)

    def test_statement_charge_snapshot(self):
        for charge in ("fee", "shipping", None):
            sale = self.entry("sale", qty=1, price=2961, tax=296 if charge else 299, costType=charge)
            lines = [sale]
            if charge:
                lines.append(self.entry("sale_return", target=sale, qty=1, price=2961, tax=296))
            self.write("archive_statement", entry=sale, version=0, lines=lines, costType="shipping")
            doc = next(v["document"] for v in self.ledger_state()["revisions"] if str(v["sale_id"]) == sale)
            self.assertEqual(doc.get("cost_type"), charge)
            self.assertEqual([l["id"] for l in doc["lines"]], lines)
            for line in doc["lines"]:
                self.assertEqual((line["quantity"], line["price"], line["gross"]),
                                 (1, 2961, 3257 if charge else 3260))
            with self.assertRaisesRegex(erp.Invalid, "내용이 같습니다"):
                self.write("archive_statement", entry=sale, version=1, lines=lines, reason="중복")
        self.quantity(100, 0, 0, 100)

    def test_statement_code_snapshot(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        sale = self.entry("sale", sku=sku)
        self.write("archive_statement", entry=sale, version=0, lines=[sale], code="FAKE")
        doc = next(v["document"] for v in self.ledger_state()["revisions"] if str(v["sale_id"]) == sale)
        self.assertEqual(doc["code"], self.code.upper())
        with self.assertRaises(erp.Invalid):
            self.write("archive_statement", entry=sale, version=1, lines=[sale], reason="중복")

    def test_statement_return_review(self):
        sale = self.entry("sale")
        self.write("archive_statement", entry=sale, version=0, lines=[sale])
        first = self.entry("sale_return", target=sale, qty=3, tax=3000)
        second = self.entry("sale_return", target=sale, qty=1, tax=1000)
        undo = dict(entry=first, date="2026-02-02", reason="수정", statementVersions={sale: 1})
        for seen in (None, {}, [first], [first, first], [first, sale]):
            with self.assertRaisesRegex(erp.EntryChanged, "확정 반입") as stale:
                self.write("reverse", statementReturns=seen, **undo)
            self.assertEqual(stale.exception.entry, first)
        both = sorted([first, second])
        self.write("reverse", **dict(undo, entry=second, statementReturns=both))
        # A replacement of the same amount must also invalidate the projection.
        replacement = self.entry("sale_return", target=sale, qty=1, tax=1000, date="2026-02-02")
        with self.assertRaisesRegex(erp.EntryChanged, "확정 반입"):
            self.write("reverse", statementReturns=both, **undo)
        self.write("reverse", statementReturns=sorted([first, replacement]), **undo)

    def test_statement_history(self):
        sale = self.entry("sale", False)
        original = dict(entry=sale, lines=[sale], version=0)
        with self.assertRaises(erp.Invalid):
            self.write("archive_statement", **original)
        self.write("post", entry=sale)
        self.write("archive_statement", **original)
        with self.assertRaises(erp.Invalid):
            self.write("archive_statement", **dict(original, version=1, reason="중복"))
        refund = self.entry("sale_return", target=sale, qty=3, tax=3000)
        correction = dict(entry=sale, version=1, lines=[sale, refund])
        for invalid in (correction, dict(correction, version=0, reason="오류"),
                        dict(correction, lines=[sale], reason="이전 화면")):
            with self.assertRaises(erp.Invalid):
                self.write("archive_statement", **invalid)
        self.write("archive_statement", **correction, actor=2, reason="3개 반품")
        undo = dict(date="2026-02-02", reason="반품 철회")
        for versions in (None, [], {}, {sale: 1}, {sale: "2"}, {refund: 2}, {sale: True}):
            with self.assertRaisesRegex(erp.EntryChanged, "거래명세서") as stale:
                self.write("reverse", entry=refund, **undo, statementVersions=versions)
            self.assertEqual(stale.exception.entry, refund)
        self.write("reverse", entry=refund, **undo, statementVersions={sale: 2})
        with self.assertRaisesRegex(erp.EntryChanged, "거래명세서"):
            self.write("reverse", entry=sale, **undo)
        self.write("reverse", entry=sale, date="2026-02-02", reason="착오", statementVersions={sale: 2})
        with self.assertRaises(erp.Invalid):
            self.write("archive_statement", **dict(original, version=2, reason="취소 후"))
        versions = [v for v in self.ledger_state()["revisions"] if str(v["sale_id"]) == sale]
        self.assertEqual([(v["revision"],v["actor"],v["reason"]) for v in versions],
                         [(2,2,"3개 반품"),(1,1,"최초 보관")])
        self.assertEqual([[r["gross"] for r in v["document"]["lines"]] for v in versions],
                         [[132000,33000],[132000]])

    def test_same_sale_entered_manually_before_shipment_billing(self):
        order, _ = self.reserve()
        ship = str(uuid4())
        self.write("ship", stock=self.stock, order=order, qty=12, request=ship)
        with erp.connect() as db:
            move = db.execute("SELECT * FROM erp.fulfilment WHERE action_id=%s", (ship,)).fetchone()
        base = dict(sku=str(move["sku_id"]), date=str(move["moved_on"]))
        manual = self.entry("sale", False, **base)
        with self.assertRaisesRegex(erp.Invalid, "수기 매출"):
            self.entry("sale", False, **base, movement=ship)
        self.write("post", entry=manual)
        with self.assertRaisesRegex(erp.Invalid, "수기 매출"):
            self.entry("sale", False, **base, movement=ship)
        # An unrelated price on the same quantity must not be silently merged.
        another = self.entry("sale", False, **base, movement=ship, price=10500)
        self.write("discard", entry=another, reason="검증")
        self.write("reverse", entry=manual, date=base["date"], reason="출고 연결로 정정")
        linked = self.entry("sale", False, **base, movement=ship)
        with self.assertRaisesRegex(erp.Invalid, "물류 연결"):
            self.entry("sale", False, **base)
        self.write("post", entry=linked)
        self.quantity(88, 10, 8, 70)

    def test_same_sale_entered_before_ten_won_rounding(self):
        order, _ = self.reserve()
        ship = str(uuid4())
        self.write("ship", stock=self.stock, order=order, qty=3, request=ship)
        with erp.connect() as db:
            move = db.execute("SELECT * FROM erp.fulfilment WHERE action_id=%s", (ship,)).fetchone()
        base = dict(sku=str(move["sku_id"]), date=str(move["moved_on"]), price=1001, qty=3)
        # Reproduce a legacy draft predating server-side rounding.
        with patch("workhub_ledger.rounded_product_tax", return_value=300):
            manual = self.entry("sale",False,**base,tax=300)
        with self.assertRaisesRegex(erp.Invalid, "수기 매출"):
            self.entry("sale",False,**base,movement=ship,tax=297)
        self.write("discard",entry=manual,reason="검증")
        self.entry("sale",False,**base,movement=ship,tax=297)
        with self.assertRaisesRegex(erp.Invalid, "물류 연결"):
            self.entry("sale",False,**base,tax=300)
        self.quantity(97,10,17,70)

    def test_simultaneous_shipment_and_manual_sale(self):
        order, _ = self.reserve()
        ship = str(uuid4())
        self.write("ship", stock=self.stock, order=order, qty=12, request=ship)
        with erp.connect() as db:
            move = db.execute("SELECT * FROM erp.fulfilment WHERE action_id=%s", (ship,)).fetchone()
        base = dict(sku=str(move["sku_id"]), date=str(move["moved_on"]))
        gate = threading.Barrier(2)
        def draft(connected):
            gate.wait(timeout=10)
            try:
                self.entry("sale", False, **base, **({"movement":ship} if connected else {}))
                return True
            except erp.Invalid as exc:
                self.assertRegex(str(exc), "수기 매출|물류 연결")
                return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(draft, [True,False]), [True,False])
        active = [e for e in self.ledger_state()["entries"] if str(e["party_id"])==self.part]
        self.assertEqual(len(active), 1)
        self.quantity(88, 10, 8, 70)

    def test_distinct_shipments_can_bill_the_same_sale_terms(self):
        order, _ = self.reserve()
        moves = [str(uuid4()), str(uuid4())]
        for ship in moves:
            self.write("ship", stock=self.stock, order=order, qty=4, request=ship)
        with erp.connect() as db:
            move = db.execute("SELECT * FROM erp.fulfilment WHERE action_id=%s", (moves[0],)).fetchone()
        base = dict(sku=str(move["sku_id"]), date=str(move["moved_on"]), qty=4, tax=4000)
        manual = self.entry("sale", False, **base)
        self.write("discard", entry=manual, reason="실제 출고로 연결")
        first, second = [self.entry("sale", False, **base, movement=ship) for ship in moves]
        self.write("post", entry=first)
        self.write("post", entry=second, basis=first)
        self.quantity(92, 10, 12, 70)

    def test_fulfilment_links(self):
        order, _ = self.reserve()
        ship, ret = str(uuid4()), str(uuid4())
        self.write("ship", stock=self.stock, order=order, qty=12, request=ship)
        self.write("return", stock=self.stock, order=order, qty=3, request=ret, note="회수")
        with erp.connect() as db:
            snap = erp.snapshot(db, ["erp_view", "erp_finance_view"])
        shipments = [r for r in snap["fulfilment"] if str(r["reservation_id"]) == order]
        self.assertEqual([r["operation"] for r in shipments], ["ship", "return"])
        src = dict(movement=ship, sku=str(shipments[0]["sku_id"]), date=str(shipments[0]["moved_on"]))
        with self.assertRaises(erp.Invalid):
            self.entry("sale", qty=11, **src)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", **dict(src, sku=str(uuid4())))
        with self.assertRaises(erp.Invalid):
            self.entry("sale", **dict(src, date="2020-01-01"))
        sale = self.entry("sale", False, **src)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, **src)
        self.write("post", entry=sale)
        with self.assertRaises(erp.Invalid):
            self.entry("sale", False, **src)
        credit = dict(date=str(shipments[1]["moved_on"]), target=sale, qty=2, tax=2000)
        with self.assertRaises(erp.Invalid):
            self.entry("sale_return", False, **credit)
        with self.assertRaises(erp.Invalid):
            self.entry("sale_return", False, movement=ship, **credit)
        self.write("reserve", stock=self.stock, party=self.part, qty=4, line=self.code+"-B")
        other = str(self.state()["orders"][0]["id"])
        self.write("ship", stock=self.stock, order=other, qty=4)
        wrong = str(uuid4())
        self.write("return", stock=self.stock, order=other, qty=2, request=wrong, note="별개 주문")
        with self.assertRaises(erp.Invalid):
            self.entry("sale_return", False, movement=wrong, **credit)
        before = self.state()["stock"]
        barrier = threading.Barrier(2)
        def allocate(_):
            barrier.wait(timeout=4)
            try:
                return self.entry("sale_return", False, movement=ret, **credit)
            except erp.Invalid:
                return None
        with ThreadPoolExecutor(2) as pool:
            drafts = [k for k in pool.map(allocate, range(2)) if k]
        self.assertEqual(len(drafts), 1)
        self.write("post", entry=drafts[0])
        self.entry("sale_return", movement=ret, **dict(credit, qty=1, tax=1000))
        def outstanding():
            return next(e["remaining"] for e in self.ledger_state()["entries"] if str(e["id"]) == sale)
        self.assertEqual(outstanding(), 99000)
        self.write("reverse", entry=drafts[0], date=credit["date"], reason="정정")
        self.assertEqual(outstanding(), 121000)
        self.entry("sale_return", movement=ret, **credit)
        self.assertEqual(outstanding(), 99000)
        self.assertEqual(before, self.state()["stock"])

    def test_draft_price_order_is_stable(self):
        sku = str(next(p["id"] for p in self.ledger_state()["products"] if p["code"] == self.code.upper()))
        drafts = [self.entry("sale", False, sku=sku) for _ in range(12)]
        # Confirm in reverse creation order. The latest decision still determines the price basis.
        self.write("post", entry=drafts[1])
        self.write("post", entry=drafts[0], basis=drafts[1])
        with erp.connect() as db:
            def ranks():
                entries = erp.snapshot(db, ["erp_finance_view"])["finance"]["entries"]
                return {str(e["id"]): e["price_order"] for e in entries if str(e["id"]) in drafts}
            first = ranks()
            self.assertEqual(sorted(first, key=first.get), [drafts[1], drafts[0], *drafts[2:]])
            db.execute("SET LOCAL enable_hashjoin = off")
            db.execute("SET LOCAL enable_mergejoin = off")
            self.assertEqual(first, ranks())

    def test_price_history(self):
        products = self.ledger_state()["products"]
        sku = str(next(p["id"] for p in products if p["code"] == self.code.upper()))
        self.assertNotIn("safety", products[0])
        sale = self.entry("sale", sku=sku)
        self.entry("purchase", sku=sku, price=8000)
        self.entry("sale", sku=sku, date="2026-01-31", price=11000)
        self.entry("sale", False, sku=sku, price=20000)
        newer = self.entry("sale", False, sku=sku, price=12000)
        with self.assertRaises(erp.Invalid) as ordinary:
            self.write("post", entry=newer, basis=sale)
        self.assertNotIsInstance(ordinary.exception, erp.EntryChanged)
        with self.assertRaises(erp.EntryChanged) as stale:
            self.write("post", entry=newer, basis=str(uuid4()), priceChecked="yes")
        self.assertEqual(stale.exception.entry, newer)
        self.write("post", entry=newer, basis=sale, priceChecked="yes")
        ret = self.entry("sale_return", target=newer, qty=1, price=12000, tax=1000)
        records = {str(e["id"]): e for e in self.ledger_state()["entries"]}
        self.assertEqual(str(records[newer]["price_basis_id"]), sale)
        self.assertEqual(str(records[ret]["sku_id"]), sku)
        self.write("reverse", entry=ret, date="2026-02-01", reason="입력 오류")
        self.write("reverse", entry=newer, date="2026-02-01", reason="단가 오류")
        current = self.entry("sale", False, sku=sku)
        with self.assertRaises(erp.Invalid):
            self.write("post", entry=current, basis=newer, priceChecked="yes")
        self.write("post", entry=current, basis=sale)

    def test_same_day_repost_order(self):
        book = self.book()
        sale = self.entry("sale")
        old = self.entry("receipt", target=sale, book=book, price=132000)
        self.write("reverse", entry=old, date="2026-02-01", reason="수금 착오")
        new = self.entry("receipt", target=sale, book=book, price=125000)
        rows = [r for r in self.ledger_state()["activity"] if str(r["id"]) in (old, new)]
        self.assertEqual([(str(r["id"]), r["ar_balance"], r["book_balance"]) for r in rows],
                         [(new, "7000", "125000"), (old, "132000", "0"), (old, "0", "132000")])

    def test_quick_settlement_drafts_recheck_displayed_balance(self):
        book = self.book()
        for side, kind in (("sale", "receipt"), ("purchase", "payment")):
            with self.subTest(kind=kind):
                trade = self.entry(side)
                self.entry(side+"_return", False, target=trade, qty=2, tax=2000)

                def settle(amount, expected):
                    return self.entry(kind, False, target=trade, book=book, price=amount,
                                      quickAvailable=expected)

                for amount, expected in [(1000, 132000), (110001, 110000), (1000, True)]:
                    with self.assertRaises(erp.Invalid):
                        settle(amount, expected)
                barrier = threading.Barrier(2)

                def save(_):
                    barrier.wait(timeout=5)
                    try:
                        return settle(20000, 110000)
                    except erp.Invalid:
                        return None

                with ThreadPoolExecutor(2) as pool:
                    saved = [key for key in pool.map(save, range(2)) if key]
                self.assertEqual(len(saved), 1)
                with self.assertRaises(erp.EntryChanged) as changed:
                    settle(90001, 90000)
                self.assertEqual(changed.exception.entry, str(trade))
                second = settle(90000, 90000)
                self.write("discard", entry=second)
                self.write("post", entry=saved[0])
                with self.assertRaises(erp.Invalid):
                    settle(1000, 110000)
                self.write("discard", entry=settle(90000, 90000))
                snap = self.ledger_state()
                parent = next(e for e in snap["entries"] if str(e["id"]) == trade)
                self.assertEqual(parent["remaining"], 112000)
        with self.assertRaises(erp.Invalid):
            self.entry("income", False, book=book, quickAvailable=10000)

    def test_ledger_overallocation_and_wrong_side(self):
        book = self.book()
        sale = self.entry("sale")
        with self.assertRaises(erp.Invalid):
            self.entry("payment", target=sale, book=book, price=1000)
        with self.assertRaises(erp.Invalid):
            self.entry("sale_return", target=sale, qty=13, tax=0)
        keys = [self.entry("receipt", False, target=sale, book=book, price=90000) for _ in range(2)]
        barrier = threading.Barrier(2)
        def post(k):
            barrier.wait(timeout=3)
            try:
                self.write("post", entry=k)
                return True
            except erp.Invalid:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(post, keys)), 1)
        snap = self.ledger_state()
        self.assertEqual(next(e["remaining"] for e in snap["entries"] if str(e["id"])==sale),42000)

    def test_new_draft_trade_date_floor(self):
        before = self.ledger_state()["entries"]
        with self.assertRaisesRegex(erp.Invalid, "1900-01-02"):
            self.entry("sale", False, date="1900-01-01")
        self.assertEqual(self.ledger_state()["entries"], before)
        key = self.entry("sale", False, date="1900-01-02")
        row = next(e for e in self.ledger_state()["entries"] if str(e["id"]) == key)
        self.assertEqual((str(row["trade_date"]), row["state"]), ("1900-01-02", "draft"))

    def test_book_and_draft_rules(self):
        book = self.book()
        old = self.entry("income", False, book=book, price=1000)
        self.write("discard", entry=old)
        with self.assertRaises(erp.Invalid):
            self.write("post", entry=old)
        with self.assertRaises(erp.Invalid):
            self.entry("expense", book=book, date="2025-12-31", price=100)
        with self.assertRaises(erp.Invalid):
            self.entry("income", book=book, price=True)
        self.entry("income", book=book, price=500)
        self.entry("expense", book=book, price=50)
        self.assertEqual(next(b["balance"] for b in self.ledger_state()["books"] if str(b["id"])==book),"450")


if __name__ == "__main__":
    unittest.main()
