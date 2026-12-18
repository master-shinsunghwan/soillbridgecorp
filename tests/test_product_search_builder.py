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
                # Inspect the second page without putting anything into the proposal.
                find(".result-pages button").last.click()
                find(".singleprice").last.click()
                expect(find("#preview-body")).to_contain_text("상품 21")
                expect(find("#proposal-selection-count")).to_have_text("제안 상품 0개")
                find("#margin").select_option("custom")
                expect(find("#preview-add")).to_be_disabled()
                expect(find(".preview-current b")).to_have_text("—")
                find("#margin-custom").fill("13")
                expect(find(".preview-prices b")).to_have_text(["22,600원", "25,600원", "23,200원"])
                expect(find(".preview-current b")).to_have_text("25,600원")
                expect(find("#preview-body")).to_contain_text("마진액 2,600원")
                find("#shipping").select_option("카톤")
                expect(find(".preview-current b")).to_have_text("23,200원")
                expect(find(".singleprice").last).to_have_attribute("aria-pressed", "true")
                find("#margin-method [value=sale]").check()
                expect(find(".preview-current b")).to_have_text("23,600원")
                expect(find(".singleprice b").last).to_have_text("23,600원")
                expect(find("#preview-body")).to_contain_text("상품 21")
                expect(find("#make-proposal")).to_be_disabled()
                find("#preview-add").click()
                expect(find(".draft-item")).to_have_count(1)
                expect(find(".draft-show small")).to_have_text("23,600원")
                expect(find("#preview-add")).to_be_disabled()
                find("[data-remove]").click()
                find("#margin-method [value=cost]").check()
                find("#margin").select_option("15")
                find(".result-pages button").first.click()
                find("[data-select-result]").first.check()
                find(".result-pages button").last.click()
                find("#select-visible-results").check()
                expect(find(".draft-item")).to_have_count(3)
                find("[data-remove]").last.click()
                find("#supplier").select_option("두번째")
                find("#query").fill("TEST-021")
                expect(find(".draft-item")).to_have_count(2)
                find("#shipping").select_option("카톤")
                expect(find("#margin-method")).to_be_hidden()
                find("#margin").select_option("custom")
                expect(find("#margin-method [value=cost]")).to_be_checked()
                find("#margin-custom").fill("20")
                expect(find(".draft-show small").first).to_have_text("24,600원")
                find("#margin-method [value=sale]").check()
                expect(find("#margin-formula")).to_contain_text("카톤 운임 ÷ 입수량")
                expect(find(".draft-show small").first).to_have_text("25,600원")
                find(".listitem").click()
                expect(find(".carton-total")).to_have_text("1카톤 (10개) 합계 256,000원")
                expect(find(".currentprice")).to_have_count(1)
                expect(find(".pricetable tbody tr").last.locator("th, td")).to_have_text(
                    ["판매가 기준 20%", "25,000원", "28,000원", "25,600원"])
                expect(find(".pricetable tbody tr").nth(2)).to_contain_text("24,600원")
                page.keyboard.press("Escape")
                find("#supplier-download").click()
                expect(find("#supplier-margin")).to_have_value("custom")
                expect(find("#supplier-margin-method [value=sale]")).to_be_checked()
                find("#supplier-margin").select_option("20")
                expect(find("#supplier-basis")).to_contain_text("B(20%)")
                page.keyboard.press("Escape")
                find("#make-proposal").click()
                expect(find("#format-summary")).to_contain_text("판매가 기준 20%")
                with page.expect_download():
                    find("[data-export=xlsx]").click()
                self.assertEqual(exports[-1][1]["marginBasis"], "sale")
                find("#margin-custom").fill("100")
                expect(find("#make-proposal")).to_be_disabled()
                expect(find("#rate-error")).to_contain_text("99.99%")
                find("#margin-method [value=cost]").check()
                expect(find("#make-proposal")).to_be_enabled()
                find("#margin-method [value=sale]").check()
                find("#margin").select_option("20")
                expect(find("#margin-method")).to_be_hidden()
                expect(find(".draft-show small").first).to_have_text("24,600원")
                find("#margin").select_option("custom")
                find("#margin-method [value=cost]").check()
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
                    codes=["TEST-021"], tier=12.34, marginBasis="cost", delivery="카톤")))
                for fmt in ("xlsx", "pptx"):
                    find("#make-proposal").click()
                    with page.expect_download():
                        find(f"[data-export={fmt}]").click()
                    self.assertEqual(exports[-1], (fmt, dict(
                        codes=["TEST-000", "TEST-020"], tier=17.5, marginBasis="cost", delivery="카톤")))
                page.set_viewport_size({"width": 375, "height": 760})
                find(".singleprice").click()
                expect(find("#mobile-draft #preview-body")).to_contain_text("상품 21")
                expect(find("#mobile-draft .draft-item")).to_have_count(2)
                page.keyboard.press("Escape")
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
