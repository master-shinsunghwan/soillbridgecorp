"""Synthetic Baljumoa files only. Nothing is read from a shared drive."""
from io import BytesIO
import json
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

from openpyxl import Workbook

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from workhub_balju import Invalid, parse_upload


def workbook(*tables):
    b = Workbook()
    for i, rows in enumerate(tables):
        sheet = b.create_sheet() if i else b.active
        for row in rows:
            sheet.append(row)
    stream = BytesIO()
    b.save(stream)
    return stream.getvalue()


def prices(price=10000):
    return workbook([["판매사","주문번호","주문상품고유번호","상품코드","주문수량","매입단가","매입가","매출단가","매출가"],
                     ["다온유통","ORD-01",123456,"P-028",2,"7,000",14000,price,20000]])


def orders(mark="", trade="매출"):
    return workbook([["장부입력확인","매출거래처","매입거래처","거래구분","주문일","출고일","주문번호","주문상품고유번호",
                      "상품코드","수량","수령자","주소"],
                     [mark,"다온유통","예시공급사",trade,"2026-02-01","2026-02-02","ORD-01",123456,
                      "P-028",2,"SECRET_RECIPIENT","SECRET_ADDRESS"]])


def statement(credit=True, wrong=False, buy=False):
    kind = "매입" if buy else "매출"
    goods = 10000 if credit else 20000
    header = [["표지"]]*5 + [["정산기간","2026-02-01~2026-02-28","공급사" if buy else "판매사","다온유통"],
        [],[],["* 정산요약"],["상품금액",goods,"배송비",3000,"추가배송비",500,"배송비합계",3500,
                            "총 정산금액",goods+3500+int(wrong)]]
    detail = [["상세"],["발생구분","주문일시","주문번호","고유번호","수량","상품가격","배송비","합계","주소"],
        [kind,"2026-02-01","ORD-01",123456,2,20000,3500,23500,"SECRET_ADDRESS"]]
    grouped = [["상품별"],["발생구분","수량","단가","상품합계","배송비","추가배송비","총합계"],
        [kind,2,10000,20000,3000,500,23500]]
    if credit:
        detail.append(["반품/취소","2026-02-01","ORD-01",123456,-1,-10000,0,-10000])
        grouped.append(["반품/취소",-1,10000,-10000,0,0,-10000])
    return workbook(header,detail,grouped)


def zipped(*books):
    stream = BytesIO()
    with ZipFile(stream,"w") as z:
        for i,data in enumerate(books):
            z.writestr(f"{i}.xlsx",data)
    return stream.getvalue()


class Balju(unittest.TestCase):
    def test_purchase_and_sale(self):
        a,b = parse_upload(zipped(statement(),statement(buy=True)))
        self.assertEqual((a["side"],b["side"]),("sale","purchase"))
        self.assertEqual(a["total"],13500)
        self.assertFalse(a["issues"])
        self.assertFalse(any(r["issues"] for r in a["items"]))
        self.assertNotIn("SECRET",json.dumps(a))
        self.assertTrue(parse_upload(statement(wrong=True))[0]["issues"])

    def test_orders(self):
        a = parse_upload(orders())[0]
        self.assertNotIn("SECRET",json.dumps(a))
        self.assertEqual(a["items"][0]["uid"],"123456")
        p = parse_upload(prices(999))[0]["items"][0]
        self.assertFalse(p["sale"]["ok"])
        self.assertTrue(p["purchase"]["ok"])

    def test_manual_booking_and_returns(self):
        self.assertFalse(parse_upload(orders("미입력"))[0]["items"][0]["issues"])
        self.assertTrue(parse_upload(orders("입력완료"))[0]["items"][0]["issues"])
        self.assertTrue(parse_upload(orders(trade="반품/취소"))[0]["items"][0]["issues"])

    def test_bad_files(self):
        for raw in (b"x",zipped(zipped(prices())),prices("=10000"),workbook([["주문일"],["2026-01-01"]])):
            with self.assertRaises(Invalid):
                parse_upload(raw)


if __name__=="__main__":
    unittest.main()
