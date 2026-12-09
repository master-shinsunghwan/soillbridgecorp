import json
import sqlite3
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import workhub_delivery_app as app


class ArrivalSellerDetailTest(unittest.TestCase):
    def test_daily_products_exclude_held_removed_and_other_months(self):
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        app.workhub_arrival.init(db)
        for i, (day, name, units, amount, hold) in enumerate([
            ("2026-12-01","팬",2,12000,0), ("2026-12-01","팬",1,6000,0),
            ("2026-12-01","솥",1,5000,0), ("2026-12-02","팬",1,6500,0),
            ("2026-12-02","팬",1,100,1), ("2026-12-02","솥",1,200,0),
            ("2026-11-30","팬",1,300,0),
        ]):
            db.execute("INSERT INTO toss_arrival_orders VALUES(?,?,?,?,?,?)",
                       (str(i), str(i), day, hold, amount, json.dumps({"상품명":name,"주문건수":units})))
        db.execute("INSERT INTO arrival_removed VALUES('5','now')")
        db.commit()
        with patch.object(app,"init_db"), patch.object(app,"connect_db",return_value=db):
            detail = app.sales_report_detail_payload("seller", app.workhub_arrival.SELLER, "2026-12")
        self.assertEqual(detail["sections"][0]["rows"], [
            ["2026-12-02","팬",1,6500], ["2026-12-01","팬",3,18000], ["2026-12-01","솥",1,5000]])
        self.assertEqual(detail["sections"][1]["rows"], [
            ["2026-12-02",1,1,6500], ["2026-12-01",3,4,23000]])
