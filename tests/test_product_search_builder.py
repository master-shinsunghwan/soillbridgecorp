"""Exercise the real search UI against a small, isolated product catalog."""
import importlib.util
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class ProposalBuilderTests(unittest.TestCase):
    def test_basket_and_supplier_export_are_independent(self):
        from playwright.sync_api import Error, expect, sync_playwright

        items = [
            dict(name=f"상품 {n}", code=f"TEST-{n:03}", brand="테스트", model=f"T{n}",
                 purchaseSupplier="첫번째" if n < 20 else "두번째",
                 purchaseCost=20000, individual=3000, carton=6000, qty=10)
            for n in range(22)
        ]
        exports, errors = [], []

        def handle(route):
            path = urlsplit(route.request.url).path
            if path == "/product-search":
                route.fulfill(path=str(ROOT / "static/product-search/index.html"))
            elif path.startswith("/static/"):
                route.fulfill(path=str(ROOT / path.lstrip("/")))
            elif path == "/api/product-search/data":
                route.fulfill(json={"editable": False, "items": items})
            elif path.startswith("/api/product-search/export/"):
                exports.append((path.split("/")[-1], route.request.post_data_json))
                route.fulfill(content_type="application/octet-stream", body=b"test")
            else:
                route.abort()

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.environ.get("WORKHUB_TEST_BROWSER"):
                    raise
                self.skipTest("Install Chromium or set WORKHUB_TEST_BROWSER")
            try:
                page = browser.new_page(viewport={"width": 1320, "height": 810})
                page.on("pageerror", lambda err: errors.append(str(err)))
                page.route("**/*", handle)
                page.goto("http://catalog.test/product-search")
                find = page.locator
                expect(find("#make-proposal")).to_be_disabled()
                find("[data-select-result]").first.check()
                find(".result-pages button").last.click()
                find("#select-visible-results").check()
                expect(find(".draft-item")).to_have_count(3)
                find("[data-remove]").last.click()
                find("#supplier").select_option("두번째")
                find("#query").fill("TEST-021")
                expect(find(".draft-item")).to_have_count(2)
                find("#shipping").select_option("카톤")
                find("#margin").select_option("custom")
                find("#margin-custom").fill("17.555")
                expect(find("#make-proposal")).to_be_disabled()
                find("#margin-custom").fill("17.5")
                expect(find(".draft-show small").first).to_have_text("24,100원")
                find(".listitem").click()
                expect(find(".currentprice")).to_contain_text("24,100")
                expect(find(".edit-open")).to_have_count(0)
                page.keyboard.press("Escape")
                find("#supplier-download").click()
                expect(find("#supplier-name")).to_have_value("두번째")
                expect(find("[name=scope][value=filtered]")).to_be_checked()
                find("#supplier-margin-custom").fill("12.34")
                find("[value=internal]").check()
                with page.expect_download():
                    find("#supplier-submit").click()
                self.assertEqual(exports[-1], ("xlsx", dict(
                    audience="internal", supplier="두번째", scope="filtered",
                    codes=["TEST-021"], tier=12.34, delivery="카톤")))
                for fmt in ("xlsx", "pptx"):
                    find("#make-proposal").click()
                    with page.expect_download():
                        find(f"[data-export={fmt}]").click()
                    self.assertEqual(exports[-1], (fmt, dict(
                        codes=["TEST-000", "TEST-020"], tier=17.5, delivery="카톤")))
                page.set_viewport_size({"width": 375, "height": 760})
                find("#open-draft").click()
                expect(find("#mobile-draft .draft-item")).to_have_count(2)
                expect(find("#margin-custom")).to_have_value("17.5")
                page.keyboard.press("Escape")
                page.set_viewport_size({"width": 1320, "height": 810})
                expect(find("#draft-slot #make-proposal")).to_be_visible()
                self.assertFalse(errors)
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
