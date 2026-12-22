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
        cls.addClassCleanup(env.stop)
        erp.install()
        erp.install()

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


if __name__ == "__main__":
    unittest.main()
