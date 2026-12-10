import json
import sqlite3
import unittest

from scripts import workhub_arrival as arrival


class ArrivalColumnFilterTests(unittest.TestCase):
    def setUp(self):
        self.c = sqlite3.connect(":memory:")
        self.addCleanup(self.c.close)
        self.c.row_factory = sqlite3.Row
        arrival.init(self.c)
        for i in range(60):
            self.add(str(i), "2026-12-10", "냄비", "파스토")
        self.add("early", "2026-12-01", "냄비 세트", "별도물류")
        self.add("other-month", "2026-11-30", "다른 달 상품", "별도물류")
        self.add("removed", "2026-12-01", "삭제상품", "별도물류")
        self.c.execute("INSERT INTO arrival_removed VALUES ('removed','now')")
        arrival.receive(self.c, "0", "tester", "2026-12-10 10:00:00")
        arrival.receive(self.c, "early", "tester", "2026-12-10 11:00:00")
        arrival.save_extra(self.c, "early", {"CS유형": "불량반품", "회수운송장번호": "00123"})
        self.c.commit()

    def add(self, key, day, product, logistics):
        detail = {"상품명": product, "물류사": logistics, "옵션명": "", "주문건수": 1}
        self.c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                       (key, "O"+key, day, 0, 1000, json.dumps(detail, ensure_ascii=False)))

    def options(self, field, **kw):
        return arrival.filter_options(self.c, False, field, period="2026-12", **kw)["options"]

    def test_options_cover_whole_month_not_only_visible_page(self):
        self.assertEqual(len(arrival.listing(self.c, False, "", "", 1)["rows"]), 50)
        self.assertEqual(self.options("상품명"), [{"value": "냄비", "count": 60}, {"value": "냄비 세트", "count": 1}])
        self.assertEqual(self.options("주문일"), [{"value": "2026-12-01", "count": 1}, {"value": "2026-12-10", "count": 60}])

    def test_selected_value_is_exact_but_legacy_text_filter_still_works(self):
        selected = arrival.listing(self.c, False, "", "", 1, filters={"상품명": ["냄비"]})
        self.assertEqual(selected["total"], 60)
        self.assertEqual(arrival.listing(self.c, False, "", "", 1, filters={"상품명": "냄비"})["total"], 61)

    def test_options_search_respects_other_filters_but_ignores_own(self):
        self.assertEqual(self.options("상품명", search="세트", filters={"상품명": ["냄비"]}), [{"value": "냄비 세트", "count": 1}])
        self.assertEqual(self.options("상품명", filters={"unknown": ["ignored"], "물류사": ["별도물류"]}), [{"value": "냄비 세트", "count": 1}])
        self.assertEqual(self.options("상품명", query="별도물류", day="2026-12-01"), [{"value": "냄비 세트", "count": 1}])

    def test_empty_and_multiple_selections(self):
        self.assertEqual(self.options("옵션명"), [{"value": "", "count": 61}])
        self.assertEqual(arrival.listing(self.c, False, "", "", 1, filters={"옵션명": [""]})["total"], 62)
        self.assertEqual(arrival.listing(self.c, False, "", "", 1, period="2026-12", filters={"상품명": ["냄비", "냄비 세트"]})["total"], 61)

    def test_case_options_and_reception_day_selection(self):
        data = arrival.filter_options(self.c, True, "접수일시", period="2026-12")
        self.assertEqual(data["options"], [{"value": "2026-12-10", "count": 2}])
        self.assertEqual(arrival.listing(self.c, True, "", "", 1, filters={"접수일시": ["2026-12-10"]})["total"], 2)
        self.assertEqual(arrival.filter_options(self.c, True, "CS유형")["options"], [{"value": "", "count": 1}, {"value": "불량반품", "count": 1}])

    def test_invalid_field_rejected_and_sql_text_is_data(self):
        with self.assertRaises(ValueError):
            self.options("order_day); DROP TABLE toss_arrival_orders;--")
        self.assertEqual(self.options("상품명", search="' OR 1=1--"), [])


if __name__ == "__main__":
    unittest.main()
