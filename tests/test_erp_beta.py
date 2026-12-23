"""Offline tests for the isolated candidate feed, no credentials or network."""
import datetime
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import erp_balju_poll as poll


def sample(date, uid=1, state="05"):
    return dict(order_num_id=uid, order_num="DEMO", upload_date=date, order_state=state,
                mg_code="P1", matchingYN="Y", qty=2, saleAmt=0, supplyAmt=100,
                r_name="PRIVATE", r_htel="PRIVATE", r_memo="PRIVATE", r_pass_num="PRIVATE",
                order_memo="PRIVATE", o_name="PRIVATE", r_addr="PRIVATE")


def page(*items, token=""):
    return dict(code="OK", data=list(items), hasNext=bool(token), nextToken=token)


class Mirror(unittest.TestCase):
    def test_day_and_pages(self):
        today = datetime.date(2026, 1, 1)
        def fetch(_, day, token):
            if day == "2025-12-31":
                return page(sample(day, 3, "10"))
            if not token:
                return page(sample(day), token="cursor")
            self.assertEqual(token, "cursor")
            return page(sample(day), sample(day, 2))
        rows = poll.collect({}, today, fetch)
        self.assertEqual([r["order_num_id"] for r in rows], ["1", "2", "3"])
        self.assertIsNone(rows[0]["saleAmt"])
        self.assertEqual(rows[0]["supplyAmt"], 100)
        self.assertFalse(rows[2]["eligible"])
        self.assertNotIn("PRIVATE", json.dumps(rows))

    def test_exclusions_and_matching(self):
        for state in ("03", "10", "99", "unknown"):
            self.assertFalse(poll.candidate(sample("day", state=state), "day")["eligible"])
        row = sample("day")
        row.update(matchingYN="N")
        self.assertFalse(poll.candidate(row, "day")["matched"])

    def test_broken_pages_do_not_replace_valid_data(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "orders.json"
            poll.update(path, {}, lambda _, d, t: page(sample(d, d)))
            good = json.loads(path.read_bytes())
            self.assertFalse(good["error"])
            for invalid in (lambda *_: page(token="same"), lambda *_: {"code":"DENIED"},
                            lambda _, d, t: page(sample(d), sample(d, state="03")),
                            lambda *_: page(sample("wrong-day"))):
                poll.update(path, {}, invalid)
                cached = json.loads(path.read_bytes())
                self.assertTrue(cached["error"])
                self.assertEqual(cached["success"], good["success"])
                self.assertEqual(cached["rows"], good["rows"])


if __name__ == "__main__":
    unittest.main()
