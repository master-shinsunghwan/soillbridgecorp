"""Exercise delayed lookups with a local module and synthetic addresses only."""
import importlib.util
import os
from pathlib import Path
import unittest


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class StatementEmailTests(unittest.TestCase):
    def setUp(self):
        from playwright.sync_api import Error, sync_playwright
        p = sync_playwright().start()
        self.addCleanup(p.stop)
        module = Path(__file__).resolve().parents[1] / "static" / "erp" / "documents.js"
        try:
            browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
        except Error:
            self.skipTest("Install a Playwright Chromium browser to run UI checks")
        page = browser.new_page()
        page.route("**/*", lambda route: route.abort())
        page.route("https://erp.test/", lambda r: r.fulfill(content_type="text/html", body="<title>ERP</title>"))
        page.route("https://erp.test/documents.js", lambda r: r.fulfill(path=module, content_type="text/javascript"))
        page.route("https://erp.test/amounts.js", lambda r: r.fulfill(path=module.with_name("amounts.js"), content_type="text/javascript"))
        page.goto("https://erp.test/")
        self.addCleanup(browser.close)
        self.page = page

    def test_archived_copy_and_return_review(self):
        from playwright.sync_api import expect
        page = self.page
        for width in (1280, 360):
            page.set_viewport_size({"width":width,"height":800})
            page.evaluate("""async () => {
              const {documents}=await import("/documents.js");
              document.body.innerHTML=`<dialog id="docsDialog">
                <form id="docsFilter"><select name="kind"><option>sales</option></select>
                <input name="from" id="docsFrom"><input name="to"><span id="docsEnd"></span>
                <select name="party"></select></form><div id="docsBar"><select id="docsParty"></select>
                <select id="docsVersion"></select><button id="docsZip"></button></div>
                <div id="docsStatus"></div><div id="docsBody"></div><button id="docsClose"></button></dialog>`;
              const day="2026-01-01",sale={day,ref:"S1",label:"매출",item:"컵",qty:2,price:500,tax:100,amount:1100};
              const first={kind:"sales",name:"가상",code:"S",party:"p",start:day,end:day,
                lines:[sale],total:"1100",tax:"100",stamp:"A"};
              const current={...first,stamp:"B",lines:[sale,{...sale,ref:"R1",label:"반품",qty:-1,tax:-50,amount:-550}],
                total:"550",tax:"50"};
              const version=(revision,doc,note)=>({id:"v"+revision,party_id:"p",revision,document:{...doc,note},
                created_at:day,actor:1,reason:"내부",previews:[{at:day,channel:"email",actor:1,reason:"이력"}]});
              documents({asOf:day,permissions:["erp_finance_write"],parties:[],actor:1},{},async data=>{
                if(data.op!=="document_list")throw Error("read only");
                return {documents:[current],history:[version(2,current,"새 안내"),version(1,first,"옛 안내")]};
              });
            }""")
            page.locator("#docsVersion").select_option("v1")
            expect(page.locator(".docEdit")).to_contain_text("합계 -550원 · 반품 +1행")
            expect(page.locator(".docCopy")).to_be_empty()
            expect(page.get_by_text("재발송 미리보기 기록",exact=True)).to_have_count(0)
            page.get_by_label("발송 채널").select_option("kakao")
            expect(page.locator(".docCopy")).to_be_empty()
            page.get_by_text("최근 보관본 확인",exact=True).click()
            expect(page.locator("#docsVersion")).to_have_value("v2")
            expect(page.locator(".docCopy")).to_contain_text("새 안내")
            reason = page.get_by_label("재발송 검토 사유 (필수)")
            record = page.get_by_text("재발송 미리보기 기록",exact=True)
            reason.fill("   ")
            expect(record).to_be_disabled()
            reason.fill("반품 반영")
            expect(record).to_be_enabled()
            page.locator("#docsClose").click()

    def test_lookup_respects_edits_and_validation(self):
        from playwright.sync_api import expect
        page = self.page
        page.evaluate("""async () => {
          const {emailReview} = await import("/documents.js");
          const lookup = () => new Promise((resolve, reject) => {
            window.finish = () => resolve({code:"S1", contact:{email:"buyer@example.test"}});
            window.fail = () => reject(new Error());
          });
          emailReview(document.body, {party:"p1", code:"S1"}, lookup, 1);
        }""")
        page.locator("summary").click()
        load = page.get_by_text("거래처 이메일 불러오기", exact=True)
        recipient = page.get_by_label("수신 이메일 1")
        status = page.get_by_role("status")
        load.click()
        recipient.fill("manual@example.test")
        recipient.fill("")
        page.evaluate("finish()")
        expect(load).to_be_enabled()
        expect(recipient).to_have_value("")
        expect(status).to_be_empty()

        load.click()
        page.get_by_text("재발송 확인", exact=True).click()
        page.evaluate("fail()")
        expect(load).to_be_enabled()
        expect(status).to_contain_text("수신 이메일 1이 필요")
        load.click()
        page.evaluate("finish()")
        expect(recipient).to_have_value("buyer@example.test")

    def test_signed_amount_preview(self):
        from playwright.sync_api import expect
        page = self.page
        for width in (1280,360):
            page.set_viewport_size({"width":width,"height":800})
            page.evaluate("""async () => {
              const {sheet}=await import("/documents.js");
              document.body.replaceChildren();
              sheet(document.body,{kind:"sales",name:"가상",start:"2026-01-01",end:"2026-01-01",
                lines:[{day:"2026-01-01",ref:"001",label:"반품",item:"컵",qty:-1,
                  price:3200,amount:-3200,tax:0}],total:"-3200",tax:"0"});
            }""")
            expect(page.locator("td[data-amount]")).to_have_count(4)
            expect(page.locator("td[data-amount=negative]")).to_have_count(2)
            expect(page.locator("td[data-amount=zero]")).to_have_text("0")
            expect(page.locator(".docTotal b[data-amount=negative]")).to_have_text("-3,200원")



if __name__ == "__main__":
    unittest.main()
