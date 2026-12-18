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
                 costBasis="과세·부가세 포함",
                 giftChannels=[dict(name="테스트기프트", amount=21000, included=False)],
                 purchaseCost=20000, individual=3000, carton=6000, qty=10)
            for n in range(22)
        ]
        items[1].update(ex=True,soilbridgeQuote={"amount":9500})
        items[2].update(purchaseCost=5700,soilbridgeQuote={"amount":4900})
        exports, errors, messages = [], [], []

        def handle(route):
            path = urlsplit(route.request.url).path
            if path == "/product-search":
                route.fulfill(path=str(ROOT / "static/product-search/index.html"))
            elif path.startswith("/static/"):
                route.fulfill(path=str(ROOT / path.lstrip("/")))
            elif path == "/api/product-search/data":
                route.fulfill(json={"editable": False, "items": items})
            elif path == "/api/product-search/inquiry/preview":
                name = route.request.post_data_json["supplier"]
                route.fulfill(json=dict(sender="test@example.invalid", ticket="preview",
                                         recipient=("one" if name == "첫번째" else "two") + "@example.invalid"))
            elif path == "/api/product-search/inquiry/send":
                messages.append(route.request.post_data_json)
                route.fulfill(json={"message": "발송했습니다."})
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
                page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
                    value: {writeText: async text => {window.testCopy = text}}})""")
                page.route("**/*", handle)
                page.goto("http://catalog.test/product-search")
                find = page.locator

                def check_halves(right):
                    left_width = find(".catalog").bounding_box()["width"]
                    self.assertAlmostEqual(left_width, find(right).bounding_box()["width"], delta=1)
                    self.assertTrue(find(".catalog").evaluate("e => e.scrollWidth <= e.clientWidth + 1"))

                expect(find("#make-proposal")).to_be_disabled()
                check_halves("#draft")
                # Browsing always shows A before freight. Proposal previews follow their own terms.
                expect(find(".singleprice b").first).to_have_text("23,000원")
                expect(find(".singleprice small").first).to_contain_text("배송비 제외")
                expect(find(".preview-current b")).to_have_text("26,000원")
                for index,catalog_price,delivered in [(1,"9,500원","12,500원"),(2,"6,600원","9,600원")]:
                    expect(find(".singleprice b").nth(index)).to_have_text(catalog_price)
                    find(".listitem").nth(index).click()
                    expect(find(".quote-price")).to_have_text(catalog_price)
                    page.keyboard.press("Escape")
                    expect(find(".preview-current b")).to_have_text(delivered)
                find("#toggle-filters").click()
                find("#min-price").fill("23000")
                find("#max-price").fill("23000")
                find("#apply-filters").click()
                expect(find("#count b")).to_have_text("20개")
                find("#shipping").select_option("카톤")
                expect(find("#count b")).to_have_text("20개")
                find("#shipping").select_option("개별")
                find("#clear-price").click()
                find("#apply-filters").click()
                find("#toggle-filters").click()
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
                expect(find(".singleprice b").last).to_have_text("23,000원")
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
                expect(find(".quoted-unit")).to_contain_text("배송비 제외")
                expect(find(".quoted-unit .quote-price")).to_have_text("23,000원")
                expect(find("#product-detail .pricetable, #product-detail .carton-total")).to_have_count(0)
                page.keyboard.press("Escape")
                find("#preview-rates summary").click()
                expect(find("#price-preview .carton-total")).to_have_text("1카톤 (10개) 합계 256,000원")
                expect(find(".currentprice")).to_have_count(1)
                expect(find(".pricetable tbody tr").last.locator("th, td")).to_have_text(
                    ["판매가 기준 20%", "25,000원", "28,000원", "25,600원"])
                expect(find(".pricetable tbody tr").nth(2)).to_contain_text("24,600원")
                find("#preview-rates summary").click()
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
                expect(find(".quoted-unit .quote-price")).to_have_text("23,000원")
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
                find("#margin-custom").fill("13")
                find(".draft-show").first.click()
                expect(find("#draft-slot #product-detail")).to_be_visible()
                check_halves("#product-detail")
                page.set_viewport_size({"width": 900, "height": 810})
                check_halves("#product-detail")
                page.set_viewport_size({"width": 1320, "height": 810})
                expect(find(".gift-table tbody td")).to_have_text(["21,000원", "23,100원", "네고"])
                find(".gift-table button").click()
                expect(find("#deal-results")).to_contain_text("23,100원")
                page.keyboard.press("Escape")
                find("#detail-deal").click()
                expect(find("#deal-saving-value")).to_have_text("0원")
                find("#deal-discount").fill("100")
                expect(find("#deal-saving-value")).to_have_text("—")
                expect(find("#deal-apply")).to_be_disabled()
                find("#deal-discount").fill("5")
                # 23,200 * .95 rounds up to 22,100. The discount is 1,100 per unit.
                expect(find("#deal-saving-value")).to_have_text("1,100원")
                expect(find(".deal-profit b")).to_have_text("개당 이익")
                expect(find(".deal-profit strong")).to_have_text("1,500원")
                find("#deal-qty").fill("")
                expect(find("#deal-saving-value")).to_have_text("1,100원")
                find("#deal-qty").fill("10")
                find("[name=dealMode][value=amount]").check()
                expect(find("#deal-saving")).to_be_hidden()
                find("#deal-amount").fill("20000")
                expect(find(".deal-profit b")).to_have_text("개당 손실")
                expect(find(".deal-profit strong")).to_have_text("-600원")
                find("[name=dealMode][value=discount]").check()
                expect(find("#deal-results")).to_contain_text("22,100원")
                expect(find("#deal-results")).to_contain_text("19,026원")
                expect(find("#deal-results")).to_contain_text("974원")
                expect(find("#deal-results")).to_contain_text("15,000원")
                find("#deal-basis").select_option("sale")
                expect(find("#deal-results")).to_contain_text("18,705원")
                find("#deal-apply").click()
                expect(find(".draft-show small").first).to_have_text("22,100원")
                expect(find(".preview-current b")).to_have_text("22,100원")
                expect(find(".singleprice b")).to_have_text("23,000원")
                find(".draft-show").first.click()
                expect(find(".quoted-unit .quote-price")).to_have_text("23,000원")
                page.keyboard.press("Escape")
                find("#inquire-draft").click()
                expect(find("#ask-supplier option")).to_have_count(2)
                find("#ask-extra").fill("인쇄가 가능한가요?")
                short = find("#ask-text").input_value()
                self.assertIn("상품 0 (T0) / 10개", short)
                self.assertNotIn("상품 20", short)
                self.assertNotIn("22,100", short)
                self.assertNotIn("20,000", short)
                find("#copy-message").click()
                self.assertEqual(page.evaluate("window.testCopy"), short)
                find("[name=ask-mode][value=email]").check()
                expect(find("#ask-route")).to_contain_text("one@example.invalid")
                find("#copy-title").click()
                self.assertIn("상품 0", page.evaluate("window.testCopy"))
                find("#ask-subject").fill("수정한 문의 제목")
                find("#ask-extra").fill("포장 조건을 알려 주세요.")
                expect(find("#ask-subject")).to_have_value("수정한 문의 제목")
                self.assertIn("포장 조건", find("#ask-text").input_value())
                find("#ask-text").fill("첫 업체에만 보내는 내용")
                find("#ask-supplier").select_option("1")
                expect(find("#ask-route")).to_contain_text("two@example.invalid")
                other = find("#ask-text").input_value()
                self.assertIn("상품 20", other)
                self.assertNotIn("첫 업체", other)
                self.assertNotIn("포장 조건", other)
                find("#ask-supplier").select_option("0")
                expect(find("#ask-text")).to_have_value("첫 업체에만 보내는 내용")
                expect(find("#ask-route")).to_contain_text("one@example.invalid")
                page.once("dialog", lambda dialog: dialog.dismiss())
                find("#ask-send").click()
                self.assertFalse(messages)
                page.once("dialog", lambda dialog: dialog.accept())
                find("#ask-send").click()
                expect(find("#ask-route")).to_contain_text("발송했습니다.")
                expect(find("#ask-send")).to_be_disabled()
                self.assertEqual(messages, [dict(codes=["TEST-000"], supplier="첫번째", ticket="preview",
                                                 subject="수정한 문의 제목", body="첫 업체에만 보내는 내용")])
                find("[name=ask-mode][value=short]").check()
                expect(find("#ask-text")).to_have_value(short.replace("인쇄가 가능한가요?", "포장 조건을 알려 주세요."))
                page.keyboard.press("Escape")
                find("#make-proposal").click()
                with page.expect_download():
                    find("[data-export=xlsx]").click()
                self.assertEqual(exports[-1][1]["negotiated"], {
                    "TEST-000": dict(amount=22100, vat="포함", delivery="카톤")})
                find("#preview-deal").click()
                find("#deal-reset").click()
                expect(find(".draft-show small").first).to_have_text("23,200원")
                page.set_viewport_size({"width": 375, "height": 760})
                find(".listitem").click()
                find("#return-draft").click()
                expect(find("#mobile-draft #make-proposal")).to_be_visible()
                page.keyboard.press("Escape")
                page.set_viewport_size({"width": 1320, "height": 810})
                find("#shipping").select_option("개별")
                find(".listitem").click()
                find(".gift-table button").click()
                expect(find("#deal-ship")).to_have_value("카톤")
                expect(find("#deal-results")).to_contain_text("2,500원")
                find("#deal-ship").select_option("개별")
                expect(find(".deal-profit strong")).to_have_text("100원")
                find("#deal-source").select_option("-1")
                expect(find("#deal-ship")).to_have_value("개별")
                find("#deal-source").select_option("0")
                expect(find("#deal-ship")).to_have_value("카톤")
                self.assertFalse(errors)
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
