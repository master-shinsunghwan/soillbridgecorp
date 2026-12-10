from datetime import datetime, timezone
from io import BytesIO
import json
import sqlite3
import unittest
from unittest.mock import patch

from openpyxl import Workbook
from scripts import workhub_arrival as arrival


class ArrivalCompletionDateTests(unittest.TestCase):
    def setUp(self):
        self.c = sqlite3.connect(":memory:")
        self.addCleanup(self.c.close)
        self.c.row_factory = sqlite3.Row
        arrival.init(self.c)
        self.c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                       ("A","O","2026-12-01",0,1000,json.dumps({"상품명":"테스트"})))
        arrival.receive(self.c,"A","tester","2026-12-09 10:00:00")
        self.c.commit()

    def edit(self, **changes):
        arrival.manage(self.c, {"op":"edit","ledger":"cases","keys":["A"],"changes":{"A":changes}},
                       "tester","2026-12-09 15:30:00")

    def row(self):
        return arrival.listing(self.c,True,"","",1)["rows"][0]

    def clock(self, day=9):
        clock = patch.object(arrival,"datetime",wraps=datetime,create=True)
        mocked = clock.start()
        self.addCleanup(clock.stop)
        mocked.now.return_value = datetime(2026,12,day,15,30,tzinfo=timezone.utc)
        return mocked

    def test_final_status_records_korean_day_and_updates_display_date(self):
        self.clock()
        self.edit(처리상태="전체 처리완료")
        row = self.row()
        self.assertEqual(row["extra"].get("완료일"),"2026-12-10")
        self.assertEqual(row["display_date"],"2026-12-10")
        self.assertEqual(row["created_at"],"2026-12-09 10:00:00")
        self.assertEqual(arrival.filter_options(self.c,True,"날짜")["options"],
                         [{"value":"2026-12-10","count":1}])
        self.assertEqual(arrival.listing(self.c,True,"","",1,filters={"날짜":["2026-12-10"]})["total"],1)

    def test_note_save_preserves_completion_date_and_recompletion_changes_it(self):
        clock = self.clock()
        self.edit(처리상태="전체 처리완료")
        clock.now.return_value = datetime(2026,12,10,15,30,tzinfo=timezone.utc)
        self.edit(처리내용="메모 수정")
        self.assertEqual(self.row()["extra"].get("완료일"),"2026-12-10")
        self.edit(처리상태="처리중")
        self.assertEqual(self.row()["extra"].get("완료일"),"")
        self.assertEqual(self.row()["display_date"],"2026-12-09")
        self.edit(처리상태="전체 처리완료")
        self.assertEqual(self.row()["extra"].get("완료일"),"2026-12-11")

    def test_partial_status_does_not_mark_overall_completed(self):
        self.edit(처리상태="회수 완료")
        self.assertFalse(self.row()["extra"].get("완료일"))

    def test_legacy_update_endpoint_also_records_completion(self):
        self.clock()
        with self.c:
            arrival.update(self.c,"A","완료","")
        self.assertEqual(self.row()["extra"].get("완료일"),"2026-12-10")

    def test_explicit_historical_date_survives_excel_import(self):
        book = Workbook()
        sheet = book.active
        sheet.append(["주문상품번호","처리상태","처리내용","완료일"])
        sheet.append(["A","전체 처리완료","완료","2026-12-08"])
        content = BytesIO()
        book.save(content)
        arrival.cs_import(self.c,content.getvalue(),False,"tester","now")
        self.assertFalse(self.row()["extra"].get("완료일"))
        arrival.cs_import(self.c,content.getvalue(),True,"tester","now")
        self.assertEqual(self.row()["extra"].get("완료일"),"2026-12-08")
        self.assertEqual(self.row()["display_date"],"2026-12-08")

if __name__ == "__main__":
    unittest.main()
