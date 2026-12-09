import json
import sqlite3
import unittest
from scripts import workhub_arrival as arrival


class ArrivalLedgerTest(unittest.TestCase):
    def test_receive_preserves_amount_and_hold_and_is_idempotent(self):
        with sqlite3.connect(":memory:") as c:
            c.row_factory = sqlite3.Row
            arrival.init(c)
            for key, hold in [("A", 1), ("B", 0)]:
                c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                          (key, "O", "2026-12-08", hold, 12500, json.dumps({"상품명":"테스트"})))
            self.assertEqual(arrival.listing(c, True, "", "", 1)["total"], 0)
            self.assertEqual(arrival.listing(c, False, "", "", 1)["total"], 2)
            self.assertEqual(arrival.receive(c, "A","tester","now"), arrival.receive(c,"A","tester","now"))
            arrival.update(c, "A", "완료", "처리됨")
            data = arrival.listing(c, True, "A", "2026-12-08", 1)
            self.assertEqual(data["total"], 1)
            r = data["rows"][0]
            self.assertEqual((r["order_amount"],r["sales_hold"],r["status"]), (12500,1,"완료"))
            with self.assertRaises(ValueError):
                arrival.receive(c, "unknown", "tester", "now")
            with self.assertRaises(ValueError):
                arrival.update(c, "B", "완료", "")

