"""Opt-in ERP acceptance run. Only for an empty isolated stage with synthetic records."""
import json
import os
from http.client import HTTPConnection
from io import BytesIO
from urllib.parse import quote, urlencode
from uuid import uuid4

from openpyxl import Workbook


def workbook(*tables):
    book = Workbook()
    for i, rows in enumerate(tables):
        page = book.create_sheet() if i else book.active
        for row in rows:
            page.append(row)
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue()


def check(ok, label):
    if not ok:
        raise RuntimeError(label)


class Beta:
    def __init__(self, port=8765):
        check(os.environ.get("WORKHUB_ERP_STAGE") == "isolated" and
              os.environ.get("WORKHUB_INITIAL_ADMIN_USERNAME") == "stage_admin", "isolated stage only")
        self.port = port
        self.cookie = ""
        check(self.http("/api/erp")[0] in (302, 303, 401, 403), "anonymous access")
        login = urlencode(dict(username="stage_admin", password=os.environ["WORKHUB_INITIAL_ADMIN_PASSWORD"]))
        status, _ = self.http("/login", login.encode(), {"Content-Type": "application/x-www-form-urlencoded"})
        check(status == 303 and self.cookie, "login")
        self.first = self.read()
        self.actor = self.first["actor"]
        self.day = self.first["asOf"][:10]
        check("erp_finance_write" in self.first["permissions"], "stage role")

    def http(self, path, body=None, headers=None):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            conn.request("GET" if body is None else "POST", path, body, {
                "Cookie": self.cookie, "X-Workhub-ERP": "1", **(headers or {})})
            response = conn.getresponse()
            if path == "/login":
                self.cookie = response.getheader("Set-Cookie", "").split(";")[0]
            return response.status, response.read()
        finally:
            conn.close()

    def read(self):
        status, data = self.http("/api/erp")
        check(status == 200, "ERP snapshot " + str(status))
        return json.loads(data)

    def post(self, op, expect=200, **kw):
        data = dict(op=op, actor=self.actor, request=str(uuid4()), **kw)
        status, raw = self.http("/api/erp", json.dumps(data).encode(), {"Content-Type": "application/json"})
        check(status == expect, op + " " + str(status) + " " + (json.loads(raw).get("error","") if status==409 else ""))
        return json.loads(raw)

    def upload(self, raw, task, mode="preview", expect=200, **kw):
        headers = {"Content-Type":"application/octet-stream", "X-Workhub-Actor":str(self.actor)}
        headers.update({"X-Workhub-"+k:str(v) for k,v in {task:mode, **kw}.items()})
        status, data = self.http("/api/erp/balju", raw, headers)
        check(status == expect, task + " " + str(status) + " " + (json.loads(data).get("error","") if status==409 else ""))
        return json.loads(data)

    def transact(self, kind, ref, party, price, qty, **kw):
        self.post("draft", kind=kind, reference=ref, party=party, price=price, qty=qty, tax=price*qty//10,
                  memo="베타 검산", date=kw.pop("date",self.day), **kw)
        row = next(e for e in self.read()["finance"]["entries"] if e["reference"]==ref)
        self.post("post", entry=row["id"])
        return row["id"]

    def stock(self, actual, reserved, blocked):
        row, = self.read()["stock"]
        check([row[k] for k in ("actual","reserved","blocked","available")] ==
              [actual,reserved,blocked,actual-reserved-blocked-5], "inventory reconciliation")

    def run(self):
        start = self.first
        check(not any([start["stock"],start["parties"],start["finance"]["books"],
                       start["finance"]["entries"],start["finance"]["products"]]), "requires empty stage")
        day = self.day
        seller, supplier = "베타판매사", "베타공급사"
        order, uid, sku = "BETA-ORDER-21", "BETA-LINE-21", "BETA-P21"
        self.post("party", code="BETA-S21", name=seller)
        self.post("party", code="BETA-P21", name=supplier)
        self.post("sku", code=sku, name="베타 프라이팬 28cm", unit="개", warehouse="본창고", safety=5)
        snap = self.read()
        stock = snap["stock"][0]["id"]
        product = snap["finance"]["products"][0]["id"]
        parties = {p["name"]:p["id"] for p in snap["parties"]}
        self.post("receive",stock=stock,qty=100,note="시험 기초 입고")
        self.stock(100,0,0)
        # Independent prior rates. Settle historical balances so they do not pollute AR/AP.
        self.post("cash_book",name="베타 검산 장부",date="2024-01-01",opening=500000)
        book = self.read()["finance"]["books"][0]["id"]
        for kind,name,price,allocation in [("sale",seller,10000,"receipt"),("purchase",supplier,7000,"payment")]:
            party = parties[name]
            prev = self.transact(kind,"BASE-"+kind,party,price,1,sku=product,date="2024-01-01")
            self.post("draft",kind=allocation,book=book,party=party,price=price*11//10,
                      date="2024-01-01",target=prev,reference="BASE-"+allocation,memo="기준 거래 정리")
            entry = next(e for e in self.read()["finance"]["entries"] if e["target_id"]==prev)
            self.post("post",entry=entry["id"])
        for shipped,action in [("","reserve"),(day,"ship")]:
            orders = workbook([["매출거래처","매입거래처","거래구분","주문일","출고일","주문번호","주문상품고유번호","상품코드","수량"],
                               [seller,supplier,"매출",day,shipped,order,uid,sku,10]])
            wh = {"Warehouse":quote("본창고")}
            review = self.upload(orders,"Inventory",**wh)
            check(review["rows"][0].get("action")==action,action)
            apply = dict(wh, Review=review["version"], Rows="[2]")
            self.upload(orders,"Inventory","apply",**apply)
            self.upload(orders,"Inventory","apply",409,**apply)
            self.stock(90 if shipped else 100,0 if shipped else 10,0)
        prices = workbook([["판매사","주문번호","주문상품고유번호","상품코드","주문수량","매입단가","매입가","매출단가","매출가"],
                           [seller,order,uid,sku,10,7700,77000,11000,110000]])
        args = {"Split":len(orders),"Source":"warehouse","Movement-Day":"0"}
        review = self.upload(orders+prices,"Books",**args)
        check([r["state"] for r in review["rows"]]==["ready","ready"],"price matching")
        args.update(Review=review["version"],Rows="[0,1]")
        self.upload(orders+prices,"Books","apply",**args)
        self.upload(orders+prices,"Books","apply",409,**args)
        trades = {e["kind"]:e for e in self.read()["finance"]["entries"] if e["balju_line"]==uid}
        for row in review["rows"]:
            entry = trades[row["kind"]]
            check(entry["state"]=="draft","requires review")
            self.post("post",entry=entry["id"],basis=row["basis"])
        self.stock(90,0,0)
        sale, buy = trades["sale"]["id"],trades["purchase"]["id"]
        self.post("collection_plan",entry=sale,revision=0,remaining=110000,pending=0,
                  planned=day,amount=110000,note="베타 수금 약속")
        reservation = self.read()["orders"][0]["id"]
        self.post("return",stock=stock,order=reservation,qty=2,note="베타 반품")
        self.stock(92,0,2)
        move = next(r for r in self.read()["fulfilment"] if r["operation"]=="return")
        self.transact("sale_return","BETA-S-RET",parties[seller],10000,2,target=sale,movement=move["action_id"])
        self.transact("purchase_return","BETA-P-RET",parties[supplier],7000,2,target=buy)
        self.post("inspect",stock=stock,qty=2)
        self.stock(92,0,0)
        self.post("collection_plan",expect=409,entry=sale,revision=1,remaining=110000,pending=0,
                  planned=day,amount=110000,note="변경 전 잔액")
        self.post("collection_plan",entry=sale,revision=1,remaining=88000,pending=0,
                  planned=day,amount=88000,note="반품 후 재확인")
        print("PASS reserve, ship, duplicate guard, booking, return, inspection, stale plan")
        for kind,name,unit,expected in [("매출",seller,11000,88000),("매입",supplier,7700,61600)]:
            def statement(delta):
                gross = 10*unit + delta
                credit = -2*unit - delta
                return workbook(
                    [["표지"]]*5 + [["정산기간",day+"~"+day,"판매사" if kind=="매출" else "공급사",name],
                        [],[],["정산요약"],["상품금액",expected,"배송비",0,"추가배송비",0,"배송비합계",0,"총 정산금액",expected]],
                    [["상세"],["발생구분","주문일시","주문번호","고유번호","수량","상품가격","배송비","합계"],
                     [kind,day,order,uid,10,gross,0,gross],["반품/취소",day,order,uid,-2,credit,0,credit]],
                    [["상품별"],["발생구분","수량","단가","상품합계","배송비","추가배송비","총합계"],
                     [kind,10,unit,unit*10,0,0,unit*10],["반품/취소",-2,unit,-2*unit,0,0,-2*unit]])
            bad = self.upload(statement(100),"Closing")[0]
            check(bad["diff"]==0 and bad["issues"],"offsetting errors")
            self.upload(statement(100),"Closing","apply",409,Index=0,Review=bad["version"])
            raw = statement(0)
            match = self.upload(raw,"Closing")[0]
            check(not match["issues"] and match["diff"]==0 and match["ledger"]==expected,"settlement reconciliation")
            self.upload(raw,"Closing","apply",Index=0,Review=match["version"],Reason=quote("베타 반품 검산"))
            self.upload(raw,"Closing","apply",409,Index=0,Review=match["version"])
        self.post("draft",expect=409,kind="sale",reference="AFTER-CLOSE",party=parties[seller],
                  memo="마감 차단",qty=1,price=1,tax=0,date=day)
        print("PASS AR=88000 AP=61600, offset mismatch detected, both periods closed")
        items = [dict(ref="BETA21-IN",date=day,name=seller,amount=88000,kind="receipt",target=sale),
                 dict(ref="BETA21-OUT",date=day,name=supplier,amount=61600,kind="payment",target=buy)]
        self.post("bank_batch",book=book,items=[items[0],dict(items[1],amount=61601)],expect=409)
        check(self.post("bank_batch",book=book,items=items)["count"]==2,"matching")
        self.post("bank_batch",book=book,items=items,expect=409)
        before = self.read()["finance"]
        check(int(before["books"][0]["balance"])==503300,"draft cash balance")
        check(sum(e["remaining"] or 0 for e in before["entries"])==149600,"pending ledger")
        for e in before["entries"]:
            if e["state"]=="draft":
                self.post("post",entry=e["id"])
        self.verify()

    def verify(self):
        self.stock(92,0,0)
        snap = self.read()
        f = snap["finance"]
        amounts = {kind: sum(e["gross"] - e["tax"] for e in f["entries"]
                             if e["kind"] == kind and e["balju_line"] == "BETA-LINE-21")
                   for kind in ("sale","purchase")}
        for e in f["entries"]:
            if e["kind"] in ("sale_return","purchase_return"):
                amounts[e["kind"].removesuffix("_return")] -= e["gross"] - e["tax"]
        check(amounts == {"sale":80000,"purchase":56000}, "net goods")
        check(len(f["entries"])==10 and all(e["state"]=="posted" and not e["remaining"] for e in f["entries"]),
              "closed balances")
        check(int(f["books"][0]["balance"])==529700,"cash balance")
        closed = self.post("closing_history")
        check(sum(1 for c in closed if c["active"])==2,"closing history")
        print("PASS stock=92 available=87 cash=529700 open=0 entries=10 closed=2")


if __name__ == "__main__":
    import sys
    if sys.argv[1:] not in (["--seed-empty"], ["--verify"]):
        raise SystemExit("Choose --seed-empty or --verify inside erp-web")
    beta = Beta()
    try:
        if sys.argv[1] == "--seed-empty":
            beta.run()
        else:
            beta.verify()
    finally:
        beta.http("/logout")
