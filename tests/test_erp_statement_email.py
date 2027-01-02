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
              window.confirm=()=>window.allowDiscard===true;
              window.allowDiscard=false;
              document.body.innerHTML=`<dialog id="docsDialog">
                <form id="docsFilter"><select name="kind"><option>sales</option><option>notice</option></select>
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
              window.reviewWrites=0;
              let failRead=false;
              documents({asOf:day,permissions:["erp_finance_write"],parties:[],actor:1},{},async data=>{
                if(data.op==="save_preview"){
                  window.reviewWrites++;
                  failRead=true;
                  throw Error("미리보기 이력이 변경되었습니다. 다시 조회하세요.");
                }
                if(data.op!=="document_list")throw Error("read only");
                if(data.kind==="notice"){
                  const line={day,ref:"S1",due:day,label:"오늘",gross:6520,applied:0,amount:6520};
                  const notice={...first,kind:"notice",lines:[line],total:"6520",tax:"0",late:"0"};
                  const late={...line,ref:"S2",due:"2025-12-31",label:"기한 경과",applied:3257,amount:3263};
                  const prior={...notice,stamp:"OLD",lines:[line,late],total:"9783",late:"3263"};
                  if(data.to<day){
                    const archived={...notice,start:data.to,end:data.to,lines:[{...line,day:data.to}]};
                    return {documents:[],history:[version(1,archived,"")]};
                  }
                  return {documents:[notice],history:[version(1,prior,"")]};
                }
                if(failRead){failRead=false;throw Error("일시적인 조회 실패");}
                if(window.omitSecond)return {documents:[current],history:[]};
                const rows=[current,{...current,party:"q",code:"Q",name:"두번째"}];
                if(window.reverseList)rows.reverse();
                return {documents:rows,history:[version(2,current,"새 안내"),version(1,first,"옛 안내")]};
              });
            }""")
            picker = page.locator("#docsParty")
            reload_list = lambda: page.locator("#docsFilter").evaluate("form=>form.requestSubmit()")
            picker.select_option("q")
            reload_list()
            expect(picker).to_have_value("q", timeout=1200)
            batch = page.locator("#docsZip")
            expect(batch).to_have_text("현재 내역 2곳 일괄 ZIP")
            expect(page.locator("#docsStatus")).to_contain_text("보관본 제외")
            expect(page.locator("article")).to_contain_text("두번째")
            expect(page.locator('#docsFilter [name="party"]')).to_have_value("")
            page.evaluate("window.reverseList=true")
            reload_list()
            expect(picker).to_have_value("q")
            expect(picker.locator("option").first).to_have_attribute("value","q")
            page.evaluate("window.reverseList=false;window.omitSecond=true")
            for _ in range(2):
                reload_list()
                expect(picker).to_have_value("")
                expect(page.locator("article")).to_have_count(0)
                expect(page.locator("#docsStatus")).to_contain_text("선택했던 거래처")
                expect(batch).to_have_text("현재 내역 1곳 일괄 ZIP")
            picker.select_option("p")
            expect(page.locator("article")).to_contain_text("가상")
            page.evaluate("window.omitSecond=false")
            reload_list()
            note = page.get_by_label("거래처에 표시할 문구 (선택)")
            correction = page.get_by_label("내부 정정 사유 (필수)")
            note.fill("업체 전용 문구")
            correction.fill("부분 반품")
            versions = page.locator("#docsVersion")
            picker = page.locator("#docsParty")
            versions.select_option("v1")
            expect(versions).to_have_value("", timeout=1200)
            picker.select_option("q")
            expect(picker).to_have_value("p")
            page.locator('[name="kind"]').select_option("notice")
            expect(page.locator('[name="kind"]')).to_have_value("sales")
            page.locator('[name="to"]').fill("2025-12-31")
            expect(page.locator('[name="to"]')).to_have_value("2026-01-01")
            page.locator("#docsFilter").evaluate("form=>form.requestSubmit()")
            page.keyboard.press("Escape")
            expect(page.locator("#docsDialog")).to_be_visible()
            expect(note).to_have_value("업체 전용 문구")
            expect(correction).to_have_value("부분 반품")
            page.evaluate("window.allowDiscard=true")
            picker.select_option("q")
            expect(note).to_have_value("")
            expect(correction).to_have_count(0)
            page.evaluate("window.allowDiscard=false")
            picker.select_option("p")
            expect(note).to_have_value("새 안내")
            versions.select_option("v1")
            expect(page.locator(".docEdit")).to_contain_text("합계 -550원 · 공급가액 -500원 · 세액 -50원 · 반품 +1행")
            expect(batch).to_have_text("현재 내역 2곳 일괄 ZIP")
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
            current = page.get_by_text("현재 내역 확인", exact=True)
            expect(current).to_be_visible()
            for label in ("인쇄용 PDF 열기", "PDF 저장"):
                expect(page.get_by_text(label, exact=True)).to_have_attribute("aria-description", "보관본 2차 기준")
            current.click()
            expect(versions).to_have_value("v2")
            expect(reason).to_have_value("반품 반영")
            expect(record).to_be_enabled()
            page.get_by_label("발송 채널").select_option("kakao")
            versions.select_option("v1")
            expect(versions).to_have_value("v2")
            page.get_by_label("발송 채널").select_option("email")
            expect(reason).to_have_value("반품 반영")
            page.locator("#docsClose").click()
            expect(page.locator("#docsDialog")).to_be_visible()
            record.click()
            expect(page.locator(".docCopy")).to_have_count(0)
            expect(page.locator("#docsBar")).to_be_hidden()
            expect(record).to_have_count(0)
            page.get_by_text("최신 내역 다시 조회",exact=True).click()
            expect(versions).to_have_value("v2")
            expect(reason).to_have_value("반품 반영")
            expect(page.locator(".docEdit")).to_contain_text("이번 요청은 기록하지 않았습니다.")
            self.assertEqual(page.evaluate("window.reviewWrites"), 1)
            reason.fill("")
            page.locator('#docsFilter [name="kind"]').select_option("notice")
            page.locator("#docsFilter").evaluate("form=>form.requestSubmit()")
            expect(page.locator(".docEdit")).to_contain_text("기한 경과 -3,263원 · 미수 전표 -1행")
            expect(page.locator("article")).not_to_contain_text("미수 전표 -1행")
            expect(page.locator(".docTotal b")).to_have_text("6,520원")
            page.locator('[name="to"]').fill("2025-12-31")
            page.locator("#docsFilter").evaluate("form=>form.requestSubmit()")
            expect(page.locator("#docsStatus")).to_contain_text("2025-12-31 기준 미수금 안내장 · 보관본 1건")
            expect(page.locator("#docsStatus")).not_to_contain_text("일괄 ZIP")
            expect(page.locator("#docsZip")).to_be_hidden()
            expect(page.locator(".docEdit")).to_contain_text("이전 기준일의 안내장은 보관본만 조회")
            expect(page.locator("article")).to_contain_text("보관본 1차")
            expect(page.get_by_text("현재 내역 확인", exact=True)).to_have_count(0)
            expect(page.locator("article")).not_to_contain_text("오늘 날짜로 조회")
            page.locator("#docsClose").click()
            expect(page.locator("#docsDialog")).to_be_hidden()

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
        page.get_by_label("공급자 이메일").fill("sender@example.test")
        second = page.get_by_label("수신 이메일 2")
        second.fill("buyer@EXAMPLE.test")
        page.get_by_text("최초 발송 확인", exact=True).click()
        expect(status).to_contain_text("수신 이메일 1과 2가 같습니다")
        expect(second).to_be_focused()
        page.get_by_text("재발송 확인", exact=True).click()
        expect(status).to_contain_text("수신 이메일 1만 사용")
        second.fill("")
        page.get_by_text("최초 발송 확인", exact=True).click()
        expect(status).to_contain_text("수신 주소 1개")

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
            expect(page.locator("td[data-amount]")).to_have_count(5)
            expect(page.locator('td[data-label="수량"][data-amount=negative]')).to_have_text("-1")
            expect(page.locator('td[data-label="단가"][data-amount=positive]')).to_have_text("3,200")
            expect(page.locator("td[data-amount=negative]")).to_have_count(3)
            expect(page.locator("td[data-amount=zero]")).to_have_text("0")
            expect(page.locator(".docTotal b[data-amount=negative]")).to_have_text("-3,200원")



if __name__ == "__main__":
    unittest.main()
