import sqlite3
import unittest
from io import BytesIO
from openpyxl import Workbook
from scripts import workhub_arrival as app


class DailyUploadTest(unittest.TestCase):
    def test_overlap_and_hold(self):
        c = sqlite3.connect(":memory:")
        self.addCleanup(c.close)
        c.row_factory = sqlite3.Row
        app.init(c)
        c.executescript("""
            CREATE TABLE sales_report_uploads(id INTEGER PRIMARY KEY,stored_name,original_name,
                uploaded_at,uploaded_by,report_type,report_date,period,source_kind);
            CREATE TABLE sales_report_product_rows(period,report_date,file_id,product_name,quantity,sales_amount,sales_total,profit_quantity_sales,profit_sales_amount,sales_margin,profit_margin,margin_rate);
            CREATE TABLE sales_report_seller_rows(period,report_date,file_id,seller_name,quantity,
                sales_amount,sales_total,profit_quantity_sales,profit_sales_amount,sales_margin,profit_sales_margin,profit_margin,margin_rate);""")
        day = "2026-12-09"
        a = dict(주문상품번호="001",주문번호="012",주문일시=day,주문건수=2,주문금액=3000,
                 배송속성="도착보장",주문상태="배송완료")
        def upload(rows, save=True):
            book = Workbook()
            sheet = book.active
            sheet.title = "주문내역"
            sheet.append(app.ORDER_FIELDS)
            for r in rows:
                sheet.append([r.get(k) for k in app.ORDER_FIELDS])
            stream = BytesIO()
            book.save(stream)
            return app.import_orders(c, app.read_orders(stream.getvalue()), save, "now","qa")
        rows = [a,a,dict(a,주문상품번호="002",취소일시=day),dict(a,주문상품번호="003",주문일시="2026-12-08"),
                dict(a,배송속성="일반"),dict(a,주문상품번호="004",주문상태="결제취소")]
        preview = upload(rows,False)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM toss_arrival_orders").fetchone()[0],0)
        self.assertEqual(preview, upload(rows))
        self.assertEqual((preview["new"],preview["held"],preview["excluded"],preview["days"]),
                         (3,1,2,{day:3000,"2026-12-08":3000}))
        self.assertEqual([(r["day"],r["quantity"],r["unit_price"],r["amount"]) for r in preview["products"]],
                         [("2026-12-08",2,1500,3000),(day,2,1500,3000)])
        self.assertEqual(upload(rows)["products"],[])
        price_check=upload([dict(a,주문상품번호=str(i+10),주문금액=p) for i,p in enumerate((2000,2000,3000))],False)
        self.assertEqual([(r["quantity"],r["unit_price"]) for r in price_check["products"]],[(4,1000),(2,1500)])
        self.assertEqual(c.execute("SELECT SUM(sales_amount) FROM sales_report_product_rows").fetchone()[0],6000)
        cancel = [dict(a,취소일시=day,주문상태="결제취소")]
        reversal=upload(cancel)
        self.assertEqual(reversal["amount"],-3000)
        self.assertEqual((reversal["products"][0]["quantity"],reversal["products"][0]["kind"]),(-2,"취소"))
        self.assertEqual(upload(cancel)["amount"],0)
        for table in ("sales_report_product_rows","sales_report_seller_rows"):
            self.assertEqual(c.execute(f"SELECT SUM(profit_margin) FROM {table}").fetchone()[0],3000)
        self.assertEqual(c.execute("SELECT SUM(sales_amount) FROM sales_report_product_rows").fetchone()[0],3000)
        self.assertEqual(c.execute("SELECT SUM(sales_amount) FROM sales_report_seller_rows").fetchone()[0],3000)
        with self.assertRaises(ValueError):
            upload([dict(a,주문상품번호="")])
        def manage(op,case=False,**kw):
            app.manage(c,dict(op=op,ledger="cases" if case else "orders",keys=["003"],**kw),"qa","now")
        manage("create",True)
        manage("edit",True,changes={"003":{"처리상태":"회수 완료","회수운송장번호":"001234"}})
        batch=app.listing(c,True,"","",1,100,"2026-12",{"회수운송장번호":"001234"})
        self.assertEqual(batch["total"],1)
        manage("delete")
        manage("delete")
        self.assertEqual(c.execute("SELECT SUM(profit_margin) FROM sales_report_seller_rows").fetchone()[0],0)
        self.assertEqual(c.execute("SELECT SUM(sales_amount) FROM sales_report_seller_rows").fetchone()[0],0)
        self.assertEqual(upload([rows[3]])["new"],0)
        self.assertEqual(app.listing(c,True,"","",1)["total"],1)
        self.assertEqual(app.listing(c,False,"","",1)["total"],2)
