"""Exercise the real search dialog with synthetic rows and no network or database."""
import importlib.util
import os
from pathlib import Path
import unittest

ERP = Path(__file__).resolve().parents[1] / "static" / "erp"


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class SlipKeyboardTests(unittest.TestCase):
    def test_search_focus_and_read_only_picker(self):
        from playwright.sync_api import Error, expect, sync_playwright

        def serve(route):
            url = route.request.url
            if url == "https://erp.test/":
                return route.fulfill(content_type="text/html", body="<title>ERP</title>")
            for name in ("desktop.js", "stock.js", "profit.js", "amounts.js", "bank.js", "collections.js"):
                if url == "https://erp.test/" + name:
                    return route.fulfill(path=ERP / name, content_type="text/javascript")
            route.abort()

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page()
            page.route("**/*", serve)
            page.goto("https://erp.test/")
            page.evaluate("""async () => {
              const {slipSearch} = await import("/desktop.js");
              const product = {id:"p", code:"PAN", name:"팬", unit:"개"};
              const entries = Array.from({length:12}, (_,i) => ({
                id:i+1, kind:"sale", sku_id:"p", reference:"ORDER-"+i, party:"예시",
                state:"posted", quantity:1, price:1000, gross:1000, tax:0
              }));
              const activity = entries.map(({id}, i) => ({id, effective_on:"2026-12-"+(22-i), factor:1}));
              const db = {finance:{entries:entries.slice(1), products:[product], activity}};
              window.restoreEntries = () => {db.finance.entries = entries;};
              window.mixedItems = () => {
                entries.forEach((r,i) => r.kind = ["sale","purchase","sale_return","purchase_return"][i%4]);
                activity.forEach((r,i) => r.effective_on = i<6 ? "2026-12-22" : "2026-12-21");
                entries[2].reversal_id = 99;
                activity.unshift({...activity[2], factor:-1});
                db.actor = "example";
              };
              window.picked = [];
              const view = {};
              window.search = (picker, code="") => slipSearch(db, r => picked.push(r.id), code, null, null, view,
                picker ? product : null);
              search(false);
            }""")
            warning = page.get_by_role("dialog", name="거래내역 확인 필요")
            expect(warning.get_by_role("alert")).to_contain_text("확정·취소 내역")
            expect(warning.get_by_role("button")).to_be_focused()
            expect(page.locator("#slipSearch")).to_have_count(0)
            page.keyboard.press("Escape")
            expect(warning).to_have_count(0)
            self.assertEqual(page.evaluate("picked"), [])
            page.evaluate("restoreEntries(); search(false)")
            rows = page.locator("#slipSearch [data-hit]")
            count = page.locator("#slipSearch [name=count]")
            query = page.locator("#slipSearch [name=ref]")
            select = page.locator("#slipSearch [data-select-slip]")
            expect(query).to_be_focused()
            expect(rows).to_have_count(10)
            date_header = page.locator('#slipSearch th[data-label="날짜"]')
            order = page.locator('#slipSearch [name=order]')
            recent = ["ORDER-"+str(i) for i in reversed(range(10))]
            references = rows.locator("button")
            expect(references).to_have_text(recent)
            expect(date_header).to_have_attribute("aria-sort", "ascending")
            expect(page.locator("#slipSearch caption")).to_contain_text("날짜 오름차순")
            date_header.locator("button").click()
            expect(order).to_have_value("last")
            expect(date_header).to_have_attribute("aria-sort", "descending")
            expect(references).to_have_text(recent[::-1])
            expect(page.locator("#slipSearch caption")).to_contain_text("날짜 내림차순")
            order.select_option("first")
            earliest = ["ORDER-"+str(i) for i in reversed(range(2, 12))]
            expect(references).to_have_text(earliest)
            date_header.locator("button").click()
            expect(references).to_have_text(earliest[::-1])
            order.select_option("newest")
            expect(references).to_have_text(recent[::-1])
            order.select_option("last")
            expect(references).to_have_text(recent)
            count.select_option("1")
            expect(rows).to_have_count(1)
            count.select_option("0")
            expect(rows).to_have_count(12)
            query.fill("missing")
            query.press("Enter")
            expect(rows).to_have_count(0)
            expect(select).to_be_disabled()
            query.fill("ORDER-")
            query.press("Enter")
            expect(rows.first).to_be_focused()
            page.keyboard.press("ArrowDown")
            expect(rows.nth(1)).to_have_attribute("aria-selected", "true")
            rows.nth(10).locator("td").first.click()
            page.keyboard.press("ArrowUp")
            expect(rows.nth(9)).to_be_focused()
            expect(rows.nth(9).locator("button")).to_have_text("ORDER-2")
            # The same explicit choice survives a tab with no item criteria.
            mode = page.locator("#slipSearch [data-slip-mode]")
            chosen = page.locator("#slipSearch [data-hit][aria-selected=true]")
            mode.nth(2).click()
            expect(chosen).to_contain_text("ORDER-2")
            mode.nth(1).click()
            expect(rows).to_have_count(0)
            expect(select).to_be_disabled()
            mode.first.click()
            expect(chosen).to_contain_text("ORDER-2")
            count.select_option("1")
            expect(select).to_be_disabled()
            mode.nth(2).click()
            expect(select).to_be_disabled()
            count.select_option("0")
            expect(chosen).to_contain_text("ORDER-2")
            # A live filter must not replace the chosen row with the first visible one.
            returns = page.locator("#slipSearch [name=includeReturns]")
            returns.check()
            expect(chosen).to_contain_text("ORDER-2")
            returns.uncheck()
            ref_mode = page.locator("#slipSearch [name=refMode]")
            ref_mode.select_option("voucher")
            expect(rows).to_have_count(0)
            expect(select).to_be_disabled()
            ref_mode.select_option("contains")
            expect(chosen).to_contain_text("ORDER-2")
            direction = page.locator("#slipSearch [name=direction]")
            direction.select_option("in")
            expect(select).to_be_disabled()
            direction.select_option("")
            expect(chosen).to_contain_text("ORDER-2")
            chosen.locator("button").focus()
            page.keyboard.press("Tab")
            expect(select).to_be_focused()
            chosen.focus()
            page.keyboard.press("Enter")
            expect(page.locator("#slipSearch")).to_have_count(0)
            self.assertEqual(page.evaluate("picked"), [3])

            page.evaluate("search(false, 'PAN')")
            code = page.locator("#slipSearch [name=code]")
            expect(code).to_be_focused()
            self.assertEqual(code.evaluate("e => e.value.slice(e.selectionStart,e.selectionEnd)"), "PAN")
            # F8 uses explicit date directions, independently of the tabbed search.
            expect(order.locator('[value="newest"]')).to_have_count(0)
            expect(references).to_have_text(earliest)
            date_header = page.locator('#slipSearch th[data-label="거래일자"]')
            date_header.locator("button").click()
            expect(order).to_have_value("last")
            expect(references).to_have_text(recent[::-1])
            limit = page.locator("#slipSearch [name=limit]")
            count.select_option("custom")
            limit.fill("11")
            limit.press("Tab")
            expect(rows).to_have_count(11)
            count.select_option("100")
            page.keyboard.press("Escape")
            expect(page.locator("#slipSearch")).to_have_count(0)
            page.evaluate("search(false, 'PAN')")
            expect(count).to_have_value("100")
            count.select_option("custom")
            expect(limit).to_have_value("11")
            expect(rows).to_have_count(11)
            limit.fill("3")
            count.select_option("50")
            count.select_option("custom")
            expect(limit).to_have_value("11")
            page.locator("#slipSearch [type=reset]").click()
            expect(rows).to_have_count(10)
            count.select_option("custom")
            expect(limit).to_have_value("10")
            page.keyboard.press("Escape")
            expect(page.locator("#slipSearch")).to_have_count(0)

            page.evaluate("search(true, 'PAN')")
            expect(code).not_to_be_editable()
            expect(query).to_be_focused()
            query.press("Enter")
            expect(rows.first).to_be_focused()
            page.keyboard.press("ArrowDown")
            page.keyboard.press("Enter")
            expect(rows.nth(1)).to_be_focused()
            expect(select).to_be_hidden()
            self.assertEqual(page.evaluate("picked"), [3])
            page.keyboard.press("Escape")
            expect(page.locator("#slipSearch")).to_have_count(0)
            page.evaluate("mixedItems(); search(false)")
            mode.nth(1).click()
            expect(direction.locator("option")).to_have_text([
                "모두", "출고(매출·반입)", "입고(매입·반출)", "출고 방향", "입고 방향"
            ])
            code.fill("PAN")
            code.press("Enter")
            direction.select_option("sale")
            sales = ["ORDER-6", "ORDER-8", "ORDER-10", "ORDER-2", "ORDER-0", "ORDER-2", "ORDER-4"]
            expect(references).to_have_text(sales)
            expect(page.locator("#slipSearch caption")).to_contain_text("매출·반입")
            rows.nth(3).locator("td").first.click()
            expect(chosen).to_contain_text("취소")
            count.select_option("1")
            expect(chosen).to_contain_text("취소")
            direction.select_option("purchase")
            expect(references).to_have_text(["ORDER-1"])
            expect(select).to_be_disabled()
            expect(page.locator("#slipSearch caption")).to_contain_text("매입·반출")
            direction.select_option("sale")
            expect(chosen).to_contain_text("취소")
            count.select_option("10")
            page.locator('#slipSearch th[data-label="날짜"] button').click()
            expect(references).to_have_text(sales[3:]+sales[:3])
            expect(chosen).to_contain_text("취소")
            page.locator("#slipSearch [name=remember]").check()
            mode.first.click()
            expect(direction).to_have_value("")
            mode.nth(1).click()
            expect(direction).to_have_value("sale")
            page.locator("#slipSearch [data-close]").click()
            expect(page.locator("#slipSearch")).to_have_count(0)
            page.evaluate("search(false)")
            mode.nth(1).click()
            expect(direction).to_have_value("sale")
            expect(code).to_have_value("")
            page.locator("#slipSearch [type=reset]").click()
            expect(direction).to_have_value("")
            browser.close()


if __name__ == "__main__":
    unittest.main()
