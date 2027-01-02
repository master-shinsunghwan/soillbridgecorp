"""Exercise the real search dialog with synthetic rows and no network or database."""
import importlib.util
import os
from pathlib import Path
import unittest

ERP = Path(__file__).resolve().parents[1] / "static" / "erp"


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class SlipKeyboardTests(unittest.TestCase):
    def test_manual_sort_columns_with_native_scrollbar(self):
        from playwright.sync_api import Error, sync_playwright
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"),
                                            ignore_default_args=["--hide-scrollbars"])
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page()
            page.route("**/*", lambda route: route.abort())
            page.set_content("""<style>*{box-sizing:border-box} :root{--line:#aaa}</style>
                <dialog open id="manualSort"><div class="orderHeader"></div>
                <div class="manualOrder" style="height:130px"></div></dialog>""")
            page.add_style_tag(path=ERP / "desktop.css")
            for width, count in ((1180, 1), (1180, 20), (901, 20)):
                page.set_viewport_size({"width":width,"height":700})
                scrolling, header, row = page.evaluate("""count=>{
                  const head=document.querySelector(".orderHeader"),list=document.querySelector(".manualOrder");
                  head.innerHTML="<span>순서</span>"+"<button>열</button>".repeat(8);
                  list.innerHTML=("<button>"+"<span>1</span>".repeat(9)+"</button>").repeat(count);
                  const positions=node=>Array.from(node.children,c=>Math.round(c.getBoundingClientRect().left));
                  return [list.scrollHeight>list.clientHeight,positions(head),positions(list.firstChild)];
                }""", count)
                self.assertEqual(scrolling, count>1)
                self.assertEqual(header, row)
            browser.close()

    @staticmethod
    def serve_desktop(route):
        url = route.request.url
        if url == "https://erp.test/":
            return route.fulfill(content_type="text/html", body="<title>ERP</title>")
        for name in ("desktop.js", "stock.js", "profit.js", "amounts.js", "bank.js", "collections.js", "closing.js"):
            if url == "https://erp.test/" + name:
                return route.fulfill(path=ERP / name, content_type="text/javascript")
        route.abort()

    def test_voucher_subtotal_when_unit_column_is_hidden(self):
        from playwright.sync_api import Error, expect, sync_playwright
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page()
            page.route("**/*", self.serve_desktop)
            page.goto("https://erp.test/")
            page.add_style_tag(path=ERP / "desktop.css")
            for width in (1280, 360):
                page.set_viewport_size({"width":width,"height":760})
                for unit, hidden, shown in (("세트","단위 혼합","2개 · 3세트"),("개","5","5개"),("","단위 미등록","단위 미등록")):
                    page.evaluate("""async unit=>{
                      const {slipLineTable,bindSlipDisplay}=await import("/desktop.js");
                      const products=new Map([["a",{name:"팬",unit:"개"}],["b",{name:"컵",unit}]]);
                      const lines=["a","b"].map((id,i)=>({id,sku_id:id,quantity:i+2,kind:"sale",factor:1,
                        price:1000,tax:100*(i+2),gross:1100*(i+2),memo:""}));
                      const voucher={lines,gross:5500n,tax:500n};
                      const args=[lines[0],products.get("a"),voucher];
                      document.body.innerHTML='<section id="finDetail"><table class="lineItems">'+
                        slipLineTable(...args,products)+'</table><div data-slip-display></div></section>';
                      bindSlipDisplay(document.querySelector("#finDetail"),null,...args,null,products);
                    }""", unit)
                    qty = page.locator("tfoot .num").first if width>760 else page.locator(".slipCompact [data-line-total]")
                    self.assertIn(hidden if width>760 or unit!="개" else "수량 5",qty.inner_text())
                    page.locator("[data-display=unit]").click()
                    self.assertIn(shown if width<761 or unit!="개" else "5",qty.inner_text())
                    page.locator("[data-display=unit]").click()
                    self.assertIn(hidden if width>760 or unit!="개" else "수량 5",qty.inner_text())
                    page.locator("[data-display=total]").click()
                    expect(qty).to_be_hidden()
            browser.close()

    def test_search_focus_and_read_only_picker(self):
        from playwright.sync_api import Error, expect, sync_playwright

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page()
            page.route("**/*", self.serve_desktop)
            page.goto("https://erp.test/")
            page.evaluate("""async () => {
              const {slipSearch} = await import("/desktop.js");
              const product = {id:"p", code:"PAN", name:"팬", unit:"개"};
              const entries = Array.from({length:12}, (_,i) => ({
                id:i+1, kind:"sale", sku_id:"p", reference:"ORDER-"+i, party:"예시",
                trade_date:"2026-12-"+(22-i), state:"posted", quantity:1, price:1000, gross:1000, tax:0
              }));
              const activity = entries.map(({id}, i) => ({id, effective_on:"2026-12-"+(22-i), factor:1}));
              const db = {finance:{entries:entries.slice(1), products:[product], activity}};
              window.restoreEntries = () => {db.finance.entries = entries;};
              window.shiftPosting = day => {activity[0].effective_on = day;};
              window.mixedItems = () => {
                entries.forEach((r,i) => r.kind = ["sale","purchase","sale_return","purchase_return"][i%4]);
                activity.forEach((r,i) => r.effective_on = entries[i].trade_date = i<6 ? "2026-12-22" : "2026-12-21");
                entries[2].reversal_id = 99;
                entries[2].reversed_on = entries[2].trade_date;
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
            page.evaluate("restoreEntries(); shiftPosting('2026-12-21'); search(false)")
            expect(warning.get_by_role("alert")).to_contain_text("반영일")
            expect(page.locator("#slipSearch")).to_have_count(0)
            page.keyboard.press("Escape")
            expect(warning).to_have_count(0)
            self.assertEqual(page.evaluate("picked"), [])
            page.evaluate("shiftPosting('2026-12-22'); search(false)")
            rows = page.locator("#slipSearch [data-hit]")
            count = page.locator("#slipSearch [name=count]")
            query = page.locator("#slipSearch [name=ref]")
            select = page.locator("#slipSearch [data-select-slip]")
            expect(query).to_be_focused()
            expect(rows).to_have_count(10)
            # An empty trade search must not move focus onto a voucher. A second
            # Enter would otherwise open the highlighted ledger line.
            query.press("Enter")
            expect(query).to_be_focused()
            expect(rows).to_have_count(10)
            query.press("Enter")
            self.assertEqual(page.evaluate("picked"), [])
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
            query.fill("  ")
            query.press("Enter")
            expect(query).to_be_focused()
            expect(rows).to_have_count(0)
            expect(select).to_be_disabled()
            expect(page.locator("#slipSearch [data-print]")).to_be_disabled()
            expect(page.locator("#slipSearch [role=status]")).to_contain_text("검색 조건")
            start = page.locator("#slipSearch [name=from]")
            start.fill("2024-01-01")
            query.press("Enter")
            expect(rows.first).to_be_focused()
            start.fill("")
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
            # F8 orders the latest matching rows, independently of the tabbed search.
            expect(order.locator('[value="newest"]')).to_have_count(0)
            expect(references).to_have_text(recent)
            expect(order.locator('[value="note"]')).to_have_text("참고사항 오름순")
            expect(page.locator("#slipSearch [role=status]")).to_contain_text("최근 10건")
            date_header = page.locator('#slipSearch th[data-label="거래일자"]')
            date_header.locator("button").click()
            expect(order).to_have_value("last")
            expect(references).to_have_text(recent[::-1])
            limit = page.locator("#slipSearch [name=limit]")
            count.select_option("custom")
            limit.fill("11")
            limit.press("Tab")
            expect(rows).to_have_count(11)
            expect(references).to_have_text(recent[::-1] + ["ORDER-10"])
            page.evaluate("() => { window.printCount=0; window.print=()=>window.printCount++; }")
            shortcut = """field => !field.dispatchEvent(new KeyboardEvent("keydown", {
                code:"KeyP",ctrlKey:true,bubbles:true,cancelable:true
            }))"""
            self.assertTrue(limit.evaluate(shortcut))
            self.assertEqual(page.evaluate("window.printCount"), 1)
            limit.fill("2")
            expect(rows).to_have_count(0)
            self.assertTrue(limit.evaluate(shortcut))
            self.assertEqual(page.evaluate("window.printCount"), 1)
            page.evaluate("delete window.print")
            limit.fill("11")
            count.select_option("100")
            # select_option can leave focus on the now disabled custom field.
            expect(limit).to_be_disabled()
            expect(rows).to_have_count(12)
            count.press("Escape")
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
            page.locator("#slipSearch [data-close]").click()
            page.evaluate("search(false, 'PAN')")
            summary = page.locator("#slipSearch [data-book-summary]")
            summary.locator("summary").click()
            page.locator("#slipSearch [name=order]").select_option("amountDesc")
            expect(summary).to_have_attribute("open", "")
            count.select_option("1")
            expect(summary).to_have_attribute("open", "")
            expect(rows).to_have_count(1)
            summary.locator("summary").click()
            count.select_option("10")
            expect(summary).to_have_count(1)
            self.assertFalse(summary.evaluate("el => el.open"))
            page.locator("#slipSearch [data-close]").click()
            self.check_opening_reference(page)
            self.check_opening_batch(page)
            self.check_date_picker(page)
            browser.close()

    def check_opening_reference(self, page):
        from playwright.sync_api import expect

        page.evaluate("""async () => {
          const {slipSearch} = await import("/desktop.js");
          const product = {id:"p", code:"PAN", name:"팬", unit:"개"};
          const stock = {...product, id:"s", warehouse:"본창고", available:87};
          const viewer = {actor:8, permissions:["erp_view","erp_finance_view"]};
          const db = {...viewer,stock:[stock],finance:{products:[product],entries:[],activity:[]}};
          window.calls = [];
          const read = request => {
            calls.push(request);
            return {...viewer,balances:[{...stock,opening:17}]};
          };
          window.productHistory = () => slipSearch(db, null, "PAN", null, null, {}, null, "products", read);
          slipSearch(db, null, "", null, null, {}, null, "journal", read);
        }""")
        dialog = page.locator("#slipSearch")
        dialog.locator("[data-slip-mode=item]").click()
        code = dialog.locator("[name=code]")
        code.fill("PAN")
        code.press("Enter")
        self.assertEqual(page.evaluate("calls"), [])
        dialog.locator("[data-slip-opening]").click()
        self.assertEqual(page.evaluate("calls"), [{"op": "opening_list", "actor": 8, "ids": ["s"]}])
        panel = dialog.locator("[data-opening-info]")
        expect(panel).to_contain_text("본창고 · 기초재고 17개")
        expect(panel).not_to_contain_text("87개")
        expect(dialog.locator("[data-hit]")).to_have_count(0)
        expect(dialog.locator("[data-select-slip]")).to_be_disabled()
        expect(dialog.locator("[data-print]")).to_be_disabled()
        code.fill("LID")
        expect(panel).to_have_count(0)
        dialog.locator("[data-close]").click()
        # The native close event removes the previous search dialog asynchronously.
        expect(dialog).to_have_count(0)

        # F8 may show opening stock even when there are no posted trades.
        page.evaluate("productHistory()")
        expect(code).to_be_focused()
        self.assertEqual(len(page.evaluate("calls")), 1)
        dialog.locator("[data-slip-opening]").click()
        expect(panel).to_contain_text("본창고 · 기초재고 17개")
        self.assertEqual(page.evaluate("calls[1]"), {"op": "opening_list", "actor": 8, "ids": ["s"]})
        expect(dialog.locator("[data-hit]")).to_have_count(0)
        expect(dialog.locator("[data-print]")).to_be_disabled()
        code.fill("PA")
        expect(panel).to_have_count(0)
        code.press("Enter")
        expect(panel).to_have_count(0)
        dialog.locator("[data-close]").click()

    def check_opening_batch(self, page):
        from playwright.sync_api import expect

        page.evaluate("""async () => {
          const {openingBatch} = await import("/stock.js");
          const stock = ["PAN","KIT","LID"].map(code=>({
            code, id:code, name:code, unit:"개", warehouse:"본창고",
            revision:1, actual:38, opening:14, available:38, held:0, reserved:0, blocked:0, safety:0
          }));
          const actor = {actor:8, permissions:["erp_view","erp_manage"]};
          window.calls = [];
          const api = request => {
            calls.push(request.op);
            return {...actor, balances:stock};
          };
          await openingBatch({...actor, stock}, api, stock.map(s=>s.id), ()=>{}, String);
        }""")
        batch = page.locator("#openingBatchDialog")
        picks = batch.locator("[data-pick]")
        amounts = batch.locator(".adjustList input[type=number]")
        picks.last.press("Enter")
        expect(amounts.last).to_be_focused()
        amounts.last.fill("55")
        picks.first.press("Enter")
        expect(amounts.first).to_be_focused()
        amounts.first.fill("1")
        amounts.first.press("Enter")
        expect(amounts.first).to_have_attribute("aria-invalid", "true")
        expect(amounts.first).to_be_focused()
        amounts.first.fill("40")
        amounts.first.press("Enter")
        expect(amounts.nth(1)).to_be_disabled()
        expect(amounts.last).to_be_focused()
        expect(amounts.last).to_have_value("55")
        amounts.last.press("Shift+Enter")
        expect(amounts.first).to_be_focused()
        amounts.last.press("Enter")
        note = batch.locator("[name=note]")
        expect(note).to_be_focused()
        note.fill("시험")
        batch.locator("[name=confirmed]").check()
        expect(batch.locator("[data-save]")).to_be_enabled()
        picks.first.press("Enter")
        expect(batch.locator("[data-save]")).to_be_disabled()
        expect(amounts.first).to_have_value("40")
        batch.locator("[data-close]").click()
        self.assertEqual(page.evaluate("calls"), ["opening_list"])

    def check_date_picker(self, page):
        from playwright.sync_api import expect

        page.evaluate("""async () => {
          const {findJournalDate,daybook} = await import("/desktop.js");
          const date = "2026-12-23";
          const entry = {id:7, serial:"7", kind:"income", state:"posted", gross:1100, tax:100,
            reference:"TX-02", book:"현금", book_id:"b2", memo:"시험", quantity:1, price:1000, reversal_id:8, reversed_on:date, trade_date:date};
          const rows = [-1, 1].map(factor => ({id:7, factor, effective_on:date}));
          const db = {asOf:date, actor:"example", permissions:[], parties:[],
            finance:{products:[], books:["b1","b2"].map(id=>({id,name:"현금",opening:0,opening_date:date})), entries:[entry], activity:rows}};
          const view = {id:7, factor:-1, from:date, to:date, period:"2", query:"시험", filters:{}};
          document.body.innerHTML='<div id="tree"></div><div id="clock"></div><div id="daybook"></div>';
          const render = () => daybook(db,view,render);
          render();
          window.pickLedgerDate = () => {
            const show = () => {
              document.body.innerHTML='<button data-fin="findDate">날짜</button><div id="finList">' +
                '<table><tr class="selected" tabindex="0"><td>취소</td></tr></table>' +
                '<div class="cards"><button class="active">취소</button></div></div>';
            };
            show();
            findJournalDate({id:7, factor:-1, from:date, to:date}, rows, show, "거래처원장");
          };
        }""")
        page.locator("#dayFindBook").click()
        books = page.locator("#bookPicker[open]")
        query = books.locator("input").first
        expect(query).to_be_focused()
        expect(books.locator('[aria-pressed="true"][data-id]')).to_have_attribute("data-id", "cash:b2")
        query.press("Enter")
        expect(books.locator('[data-id="cash:b2"]')).to_be_focused()
        page.keyboard.press("Escape")
        expect(books).to_have_count(0)
        popup = page.locator("#dayPicker[open]")
        page.locator("#dayPick").click()
        expect(popup.get_by_role("status")).to_contain_text("검색 조건을 초기화")
        end = popup.locator("[name=end]")
        start = popup.locator("[name=start]")
        earlier = popup.locator('[data-shift="-1"]')
        later = popup.locator('[data-shift="1"]')
        start.fill("2028-02-28")
        end.fill("2028-03-01")
        later.click()
        expect(start).to_have_value("2028-02-29")
        expect(end).to_have_value("2028-03-02")
        earlier.click()
        expect(start).to_have_value("2028-02-28")
        expect(end).to_have_value("2028-03-01")
        start.fill("0001-01-01")
        expect(earlier).to_be_disabled()
        end.fill("9999-12-31")
        expect(later).to_be_disabled()
        for field in (start, end):
            field.evaluate("""input => {
                input.value = "10000-01-01";
                input.dispatchEvent(new Event("input", {bubbles:true}));
            }""")
            expect(popup.locator("[data-adjacent]")).to_have_count(0)
            popup.locator("[type=submit]").click()
            expect(field).to_be_focused()
            expect(field).to_have_attribute("aria-invalid", "true")
            field.fill("2026-12-23")
            expect(field).not_to_have_attribute("aria-invalid", "true")
        end.fill("2026-12-22")
        expect(earlier).to_be_disabled()
        expect(later).to_be_disabled()
        popup.locator("[type=submit]").click()
        expect(end).to_be_focused()
        expect(end).to_have_attribute("aria-invalid", "true")
        end.fill("2026-12-24")
        expect(end).not_to_have_attribute("aria-invalid", "true")
        popup.locator("[type=submit]").click()
        expect(page.locator("#dayList tr.selected")).to_be_focused()
        expect(page.locator("#dayList tr.selected")).to_contain_text("취소")
        date_input = page.locator("#dayTo")
        date_input.focus()
        date_input.fill("2026-12-22")
        expect(date_input).to_be_focused()
        expect(page.locator("#dayList tr.selected")).to_have_count(0)
        date_input.fill("2026-12-23")
        expect(date_input).to_be_focused()
        expect(page.locator("#dayList tr.selected")).to_contain_text("취소")
        page.locator("#dayPick").click()
        popup.locator("[name=start]").fill("2026-12-24")
        end.fill("2026-12-24")
        popup.locator("[type=submit]").click()
        expect(page.locator("#dayPick")).to_be_focused()
        page.evaluate("window.savedNow=Date.now; Date.now=()=>Date.parse('2026-12-31T15:00:00Z')")
        for preset, expected in (("yesterday", "2026-12-22"), ("tomorrow", "2026-12-24"), ("today", "2026-12-23")):
            page.locator("#dayPick").click()
            popup.locator(f'[data-period="{preset}"]').click()
            expect(page.locator("#dayFrom")).to_have_value(expected)
            expect(page.locator("#dayTo")).to_have_value(expected)
        page.evaluate("Date.now=window.savedNow; delete window.savedNow")
        for width, selector in ((1280, "tr.selected"), (320, ".cards .active")):
            page.set_viewport_size({"width": width, "height": 700})
            page.evaluate("pickLedgerDate()")
            expect(popup.locator("[data-date]")).to_be_focused()
            page.keyboard.press("Enter")
            expect(page.locator("#finList " + selector)).to_be_focused()
            page.evaluate("""async () => {
                const {findMovementDate} = await import("/desktop.js");
                window.movementDates = null;
                findMovementDate({}, new Map(), null, "수불", (...dates) => window.movementDates = dates);
            }""")
            start.evaluate("""input => { input.value = "10000-01-01"; }""")
            popup.locator("[type=submit]").click()
            expect(start).to_be_focused()
            self.assertIsNone(page.evaluate("window.movementDates"))
            start.fill("2026-12-23")
            popup.locator("[type=submit]").click()
            self.assertEqual(page.evaluate("window.movementDates"), ["2026-12-23", "", "2"])
            page.evaluate("""async () => {
                const {findMovementDate} = await import("/desktop.js");
                findMovementDate({}, new Map(), null, "수불", (...dates) => window.movementDates = dates, "2028-03-01");
            }""")
            popup.locator('[data-period="yesterday"]').click()
            self.assertEqual(page.evaluate("window.movementDates"), ["2028-02-29", "2028-02-29", "1"])


    def test_dispatch_filter_keeps_hidden_orders_out_of_submission(self):
        from playwright.sync_api import Error, expect, sync_playwright

        html = (ERP.parents[1] / "scripts/erp/index.html").read_text(encoding="utf-8")
        begin = html.index('<dialog id="batchDialog"')
        dialog = html[begin:html.index("</dialog>", begin) + len("</dialog>")]

        def serve(route):
            url = route.request.url
            if url == "https://erp.test/":
                return route.fulfill(content_type="text/html", body=dialog)
            for name in ("booking.js", "amounts.js"):
                if url == "https://erp.test/" + name:
                    return route.fulfill(path=ERP / name, content_type="text/javascript")
            route.abort()

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            for width in (1280, 320):
                page = browser.new_page(viewport={"width": width, "height": 740})
                page.route("**/*", serve)
                page.goto("https://erp.test/")
                page.evaluate("""async () => {
                    const {bookingReview}=await import("/booking.js");
                    Date.now=()=>Date.parse("2027-01-02T00:00:00Z");
                    const rows=[],dispatch=[];
                    for(const [order,party,day,combined] of [
                      ["A","P1","2027-01-02",true],["B","P2","2027-01-02",false],
                      ["C","P1","2027-01-01",false]]){
                      const lines=[];
                      for(let i=0;i<(combined?2:1);i++){
                        lines.push(rows.length);
                        for(const kind of ["purchase","sale"])
                          rows.push({order,kind,party,name:party,shipped:day,date:day,uid:order+i,
                            code:"PAN",product:"팬",qty:1,unit:1100,price:1000,priorDate:"2026-12-31",priorQty:3,priorAmount:3300,reasons:[]});
                      }
                      dispatch.push({lines,combined,issues:[],own:false,fee:3257,
                        lineFees:lines.map(()=>3257),blocked:lines.map(()=>false)});
                    }
                    window.fetch=async (url,{headers})=>{
                      if(headers["X-Workhub-Books"]==="apply"){
                        window.submission=headers;
                        window.attempts=(window.attempts||0)+1;
                        if(window.lostReply)throw TypeError("connection lost");
                        return Response.json({count:4,batch:"test"});
                      }
                      const preview=structuredClone(dispatch),items=structuredClone(rows);
                      if(window.bulk){
                        for(let n=0;n<24;n++){
                          const index=items.length;
                          for(const row of rows.slice(4,6))items.push({...row,name:"P0",party:"P0",order:"D"+n,uid:"D"+n+"x"});
                          preview.push({...preview[1],lines:[index]});
                        }
                      }
                      if(window.priceConflict){
                        preview[0].issues=["기존 전표 또는 원본 대조 필요"];
                        Object.assign(preview[1],{own:true,saleOnly:true,issues:["기존 전표 또는 원본 대조 필요"]});
                        Object.assign(items[4],{name:"",reasons:["거래처 미등록 또는 동명"]});
                        items[5].reasons=["초안"];
                        items[5].state="existing";
                        preview[1].issues.push("개별배송 불가 · 포장 방식 확인");
                        items[2].reasons=["기존 단가와 차이"];
                        items[2].amount=1100;
                        items[2].linkedReview={state:"draft",reference:"BM-P-A1",qty:3,amount:9771};
                        items[2].priorAmount=9771;
                        items[3].priorAmount=10000;
                        items[3].reasons=["기존 단가와 차이"];
                        for(const idx of [1,3]){
                          items[idx].linkedReview={state:"draft",reference:"BM-S-"+idx,qty:1,amount:1100,
                            delivery:{own:true,combined:true,fee:4000}};
                        }
                      }
                      if(window.checkRates){
                        Object.assign(preview[0],{fee:null,lineFees:[3257,3800]});
                        Object.assign(preview[1],{fee:null,lineFees:[null],blocked:[true]});
                        Object.assign(preview[2],{fee:null,lineFees:[null],own:null});
                      }
                      return Response.json({rows:items,dispatch:preview,version:"test"});
                    };
                    bookingReview({actor:1,permissions:["erp_finance_write"]},[new Blob(["test"])],
                      async()=>{throw TypeError("refresh failed")},()=>{},true);
                }""")
                filters = page.locator("#dispatchReview select")
                date, party = filters.nth(0), filters.nth(1)
                summary = page.locator("#batchSummary")
                approve = page.get_by_label("합포 · 주문 전체 택배비 확인")
                expect(summary).to_contain_text("선택 1건")
                page.evaluate("window.bulk=true")
                page.locator("#batchReview").click()
                expect(page.locator("#batchAmounts")).to_contain_text("초안 100건")
                approve.check()
                expect(page.locator("#batchAmounts")).to_contain_text("초안 106건")
                expect(page.locator("#batchSave")).to_be_disabled()
                fit=page.get_by_role("button",name="선택분 100건 이내로")
                expect(fit).to_be_visible(timeout=1200)
                fit.click()
                expect(page.locator("#batchAmounts")).to_contain_text("초안 96건")
                expect(page.get_by_label("A 검토 대상",exact=True)).not_to_be_checked()
                expect(approve).to_be_checked()
                expect(page.get_by_label("B 검토 대상",exact=True)).not_to_be_checked()
                expect(summary).to_contain_text("한도 초과 주문부터 2건 선택 해제")
                expect(summary).to_contain_text("미선택 주문 2건")
                expect(page.locator("#batchSave")).to_be_enabled()
                expect(page.get_by_label("C 검토 대상",exact=True)).to_be_checked()
                page.get_by_label("D0 검토 대상",exact=True).uncheck()
                page.get_by_label("A 검토 대상",exact=True).check()
                expect(approve).not_to_be_checked()
                approve.check()
                page.get_by_label("B 검토 대상",exact=True).check()
                fit.click()
                expect(page.locator("#batchAmounts")).to_contain_text("초안 98건")
                expect(approve).to_be_checked()
                expect(page.get_by_label("D0 검토 대상",exact=True)).not_to_be_checked()
                self.assertFalse(page.evaluate("!!window.submission"))
                page.evaluate("window.bulk=false;window.confirm=()=>true")
                page.locator("#batchReview").click()
                expect(summary).to_contain_text("선택 1건")
                first = page.locator(".dispatchOrder").first
                purchase = first.get_by_label("매입단가").first
                page.evaluate("""window.confirm=msg=>{window.lastPrompt=msg;return !!window.allowDiscard}""")
                purchase.fill("1200")
                expect(first).to_contain_text("매입 직전 1,100원 · 2026-12-31 · +100원")
                page.locator("#batchReview").click()
                expect(purchase).to_have_value("1200",timeout=1000)
                self.assertIn("1건",page.evaluate("window.lastPrompt"))
                page.locator("#batchSource").select_option("direct")
                expect(page.locator("#batchSource")).to_have_value("warehouse")
                page.locator("#batchDate").click()
                expect(page.locator("#batchDate")).not_to_be_checked()
                expect(purchase).to_have_value("1200")
                page.keyboard.press("Escape")
                expect(purchase).to_be_visible()
                page.locator("#batchClose").click()
                expect(purchase).to_be_visible()
                page.evaluate("window.allowDiscard=true; window.priceConflict=true")
                page.locator("#batchReview").click()
                expect(first).to_contain_text("PAN · 팬 · A1")
                expect(first).to_contain_text("매입 초안 BM-P-A1",timeout=1200)
                expect(first).to_contain_text("매출 전표 검토 당시 · 소일브릿지 단독 · 합포 확인 · 주문 택배비 4,000원",timeout=1200)
                self.assertEqual(first.inner_text().count("주문 택배비 4,000원"),1)
                exclusive=page.locator(".dispatchOrder").filter(has_text="매출 P2 · B")
                expect(exclusive).to_contain_text("매출 전용")
                expect(exclusive).not_to_contain_text("거래처 미등록 또는 동명")
                expect(exclusive).to_contain_text("개별배송 불가 · 포장 방식 확인")
                expect(summary).to_contain_text("기존 상품 전표 일치 1건 (그중 별도 확인 1건)")
                expect(summary).not_to_contain_text("미선택 주문")
                expect(first).to_contain_text("원본 1개 · 1,100원 → 검토 3개 · 9,771원")
                expect(first).to_contain_text("매입 직전 3,257원 · 2026-12-31 · -2,157원")
                expect(first).to_contain_text("매출 직전 10,000원 ÷ 3개")
                expect(first.get_by_label("매입단가")).to_have_count(0)
                page.evaluate("window.priceConflict=false; window.checkRates=true")
                page.locator("#batchReview").click()
                expect(summary).to_contain_text("선택 0건")
                cards = page.locator(".dispatchOrder")
                parcel = cards.filter(has_text="품목별 운임이 다릅니다")
                fee = parcel.get_by_label("택배비", exact=True)
                expect(fee).to_have_value("")
                expect(cards.filter(has_text="매출 P2")).to_contain_text("개별배송 불가")
                approve.check()
                expect(page.locator("#batchSave")).to_be_disabled()
                fee.fill("0")
                expect(approve).not_to_be_checked()
                approve.check()
                expect(parcel).to_contain_text("택배비 0원")
                expect(page.locator("#batchAmounts")).to_contain_text("초안 4건 · 매입 2,200원 · 매출 2,200원")
                fee.fill("3800")
                expect(approve).not_to_be_checked()
                expect(page.locator("#batchSave")).to_be_disabled()
                date.select_option("2027-01-01")
                unknown = page.locator(".dispatchOrder:visible")
                expect(unknown).not_to_contain_text("매입·매출 동일 택배비")
                unknown.get_by_label("택배비", exact=True).fill("3257")
                expect(page.locator("#batchSave")).to_be_disabled()
                unknown.locator("select").select_option("own")
                expect(page.locator("#batchAmounts")).to_contain_text("초안 3건 · 매입 1,100원 · 매출 4,357원")
                date.select_option("2027-01-02")
                page.evaluate("window.checkRates=false")
                page.locator("#batchReview").click()
                expect(summary).to_contain_text("선택 1건")
                approve.check()
                expect(summary).to_contain_text("선택 2건")
                date.select_option("")
                expect(summary).to_contain_text("선택 3건")
                party.select_option("sale:P1")
                expect(summary).to_contain_text("선택 2건")
                page.locator("#batchReview").click()
                expect(party).to_have_value("sale:P1")
                expect(date).to_have_value("")
                expect(approve).not_to_be_checked()
                approve.check()
                date.select_option("2027-01-01")
                expect(summary).to_contain_text("선택 1건")
                expect(summary).to_contain_text("필터 제외 2건")
                party.select_option("sale:P2")
                expect(summary).to_contain_text("필터 제외 3건")
                expect(page.locator("#batchSave")).to_be_disabled()
                party.select_option("sale:P1")
                expect(page.locator("#batchAmounts")).to_contain_text("매입 4,357원 · 매출 4,357원")
                page.evaluate("window.allowDiscard=false; window.lastPrompt=''")
                page.locator("#batchSave").click()
                self.assertIn("저장 대상에서 제외된 주문 1건",page.evaluate("window.lastPrompt"))
                self.assertFalse(page.evaluate("!!window.submission"))
                page.evaluate("window.allowDiscard=true; window.lostReply=true")
                unknown.get_by_label("택배비",exact=True).fill("3600")
                page.locator("#batchSave").click()
                expect(page.locator("#batchStatus")).to_contain_text("읽기 전용",timeout=1200)
                expect(unknown.get_by_label("택배비",exact=True)).to_have_value("3600")
                expect(unknown.get_by_label("택배비",exact=True)).to_be_disabled()
                expect(unknown).to_contain_text("저장 요청 대상")
                date.select_option("2027-01-02")
                expect(first).to_contain_text("저장 요청 제외")
                expect(approve).to_be_checked()
                expect(approve).to_be_disabled()
                expect(page.locator("#batchSave")).to_be_disabled()
                date.select_option("2027-01-01")
                page.evaluate("window.allowDiscard=false")
                page.locator("#batchReview").click()
                expect(unknown.get_by_label("택배비",exact=True)).to_have_value("3600")
                page.evaluate("window.allowDiscard=true; window.lostReply=false")
                page.locator("#batchReview").click()
                expect(unknown.get_by_label("택배비",exact=True)).to_have_value("3257")
                expect(approve).not_to_be_checked()
                self.assertEqual(page.evaluate("window.attempts"),1)
                page.locator("#batchSave").click()
                expect(page.locator("#batchStatus")).to_contain_text("4건의 미확정 초안을 저장했습니다.")
                expect(page.locator("#batchStatus")).to_contain_text("원장을 새로고침")
                expect(page.locator("#batchSave")).to_be_disabled()
                self.assertEqual(page.evaluate("window.attempts"),2)
                headers = page.evaluate("window.submission")
                self.assertEqual(headers["X-Workhub-Rows"], "[6,7]")
                self.assertEqual(headers["X-Workhub-Dispatch"], "[[6,3257,false,[[1,1100,1100]],false]]")
                page.close()


if __name__ == "__main__":
    unittest.main()
