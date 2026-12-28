"""Exercise delayed lookups with a local module and synthetic addresses only."""
import importlib.util
import os
from pathlib import Path
import unittest


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class StatementEmailTests(unittest.TestCase):
    def test_lookup_respects_edits_and_validation(self):
        from playwright.sync_api import Error, expect, sync_playwright

        module = Path(__file__).resolve().parents[1] / "static" / "erp" / "documents.js"
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page()
            page.route("**/*", lambda route: route.abort())
            page.route("https://erp.test/", lambda r: r.fulfill(content_type="text/html", body="<title>ERP</title>"))
            page.route("https://erp.test/documents.js", lambda r: r.fulfill(path=module, content_type="text/javascript"))
            page.goto("https://erp.test/")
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
            browser.close()


if __name__ == "__main__":
    unittest.main()
