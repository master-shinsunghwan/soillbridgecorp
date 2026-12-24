import importlib.util
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from scripts import workhub_arrival as arrival

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class ArrivalFilterBrowserTests(unittest.TestCase):
    def test_select_search_clear_and_mobile_bounds(self):
        from playwright.sync_api import sync_playwright, expect, Error

        c = sqlite3.connect(":memory:")
        self.addCleanup(c.close)
        c.row_factory = sqlite3.Row
        arrival.init(c)
        for i in range(121):
            early = i == 120
            detail = {"상품명": "냄비 세트" if early else "냄비", "물류사": "파스토", "주문건수": 1}
            c.execute("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)",
                      (str(i), "O"+str(i), "2026-12-01" if early else "2026-12-10", 0, 1000,
                       json.dumps(detail, ensure_ascii=False)))
        arrival.receive(c, "120", "tester", "2026-12-09 09:00:00")
        arrival.save_extra(c, "120", {"CS유형": "불량반품"})
        c.commit()
        source = (ROOT / "scripts/workhub_delivery_app.py").read_text(encoding="utf-8")
        css = source.split("<style>", 1)[1].split("</style>", 1)[0]
        section = source.split('<section class="workspace-view" id="arrivalWorkspace">', 1)[1].split("</section>", 1)[0]
        html = ('<html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="/static/workhub.css">'
                '<style>'+css+'</style></head><body><section class="workspace-view active" id="arrivalWorkspace">'+section+'</section>'
                '<script type="module">import {arrivalLedger} from "/static/workhub-arrival.js";'
                'window.arrivalLedger=arrivalLedger;'
                'arrivalLedger.open(false,()=>false,()=>{},{});</script></body></html>')
        calls, errors = [], []

        def route_request(route):
            parsed = urlsplit(route.request.url)
            params = parse_qs(parsed.query, keep_blank_values=True)
            value = lambda k, default="": params.get(k, [default])[0]
            filters = {k[2:]: v for k, v in params.items() if k.startswith("x:")}
            if parsed.path.startswith("/api/arrival/"):
                calls.append(parsed.path)
                if parsed.path.endswith("/manage"):
                    with patch.object(arrival,"datetime",wraps=datetime) as clock:
                        clock.now.return_value=datetime(2026,12,9,15,30,tzinfo=timezone.utc)
                        arrival.manage(c,json.loads(route.request.post_data),"tester","now")
                    data={"ok":True}
                elif parsed.path.endswith("filter-options"):
                    data = arrival.filter_options(c, value("ledger")=="cases", value("field"),
                        value("q"), value("day"), value("period"), filters, value("search"))
                else:
                    data = arrival.listing(c, parsed.path.endswith("cases"), value("q"), value("day"),
                        int(value("page", "1")), int(value("size", "100")), value("period"), filters)
                route.fulfill(content_type="application/json", body=json.dumps(data, ensure_ascii=False))
            elif parsed.path.startswith("/static/"):
                route.fulfill(path=str(ROOT / parsed.path.lstrip("/")))
            else:
                route.fulfill(content_type="text/html", body=html)

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.environ.get("WORKHUB_TEST_BROWSER"):
                    raise
                self.skipTest("Install a Playwright Chromium browser to run browser checks")
            try:
                page = browser.new_page(viewport={"width": 1280, "height": 800})
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route("**/*", route_request)
                page.goto("http://arrival.test")
                size = page.locator("[name=size]")
                expect(size).to_have_value("500")
                expect(page.locator("#arrivalBody tr")).to_have_count(121)
                size.select_option("100")
                expect(page.locator("#arrivalBody tr")).to_have_count(100)
                page.locator("[name=period]").fill("2026-12")
                page.locator("[name=period]").dispatch_event("change")
                page.get_by_role("button", name="상품명 필터", exact=True).click()
                menu = page.get_by_role("dialog", name="상품명 필터")
                expect(menu.get_by_title("냄비", exact=True)).to_contain_text("120건")
                expect(menu.get_by_title("냄비 세트", exact=True)).to_contain_text("1건")
                menu.get_by_role("searchbox").fill("세트")
                expect(menu.locator(".ledger-filter-option")).to_have_count(1)
                menu.get_by_title("냄비 세트", exact=True).click()
                expect(page.locator("#arrivalBody tr")).to_have_count(1)
                expect(page.locator("#arrivalBody")).to_contain_text("냄비 세트")
                page.get_by_role("button", name="상품명 필터", exact=True).click()
                expect(page.get_by_role("dialog").get_by_title("냄비", exact=True)).to_be_visible()
                page.get_by_role("button", name="전체 초기화", exact=True).click()
                expect(page.locator("#arrivalBody tr")).to_have_count(100)
                page.get_by_role("button", name="주문일 필터", exact=True).click()
                page.get_by_role("dialog").get_by_title("2026-12-01", exact=True).click()
                expect(page.locator("#arrivalBody tr")).to_have_count(1)
                page.get_by_role("button", name="옵션명 필터", exact=True).click()
                page.get_by_role("dialog").get_by_title("(빈 값)", exact=True).click()
                expect(page.locator("#arrivalColumnFilter")).to_contain_text("(빈 값)")
                expect(page.locator("#arrivalBody tr")).to_have_count(1)
                page.set_viewport_size({"width": 390, "height": 844})
                page.get_by_role("button", name="상품명 필터", exact=True).click()
                menu = page.get_by_role("dialog")
                expect(menu.get_by_title("냄비 세트", exact=True)).to_be_visible()
                bounds = menu.bounding_box()
                self.assertGreaterEqual(bounds["x"], 0)
                self.assertLessEqual(bounds["x"]+bounds["width"], 390)
                self.assertLessEqual(bounds["y"]+bounds["height"], 844)
                output = ROOT / "runtime"
                output.mkdir(exist_ok=True)
                page.screenshot(path=str(output / "arrival-filter-mobile.png"))
                page.keyboard.press("Escape")
                expect(menu).to_have_count(0)
                page.set_viewport_size({"width": 1280, "height": 800})
                size.select_option("500")
                page.evaluate("arrivalLedger.open(true,()=>false,()=>{},{csTypeOptions:[]})")
                expect(size).to_have_value("100")
                size.select_option("500")
                page.locator('#arrivalFilters [type="reset"]').click()
                expect(size).to_have_value("100")
                expect(page.locator("#arrivalBody tr")).to_have_count(1)
                page.get_by_role("button", name="처리내용 필터", exact=True).click()
                page.get_by_role("dialog").get_by_title("불량반품", exact=True).click()
                expect(page.locator("#arrivalColumnFilter")).to_contain_text("불량반품")
                page.get_by_role("button", name="처리진행상태 필터", exact=True).click()
                expect(page.get_by_role("dialog").get_by_title("접수", exact=True)).to_be_visible()
                page.screenshot(path=str(output / "arrival-filter-desktop.png"))
                self.assertIn("/api/arrival/filter-options", calls)
                page.evaluate('arrivalLedger.open(true,p=>p==="ledger_edit",()=>{},{csTypeOptions:[]})')
                status=page.get_by_role("combobox",name="처리진행상태",exact=True)
                status.select_option("전체 처리완료")
                expect(page.locator('[data-arrival-field="완료일"]')).to_have_text("2026-12-10")
                expect(page.locator('[data-field="display_date"]')).to_have_text("2026-12-10")
                expect(page.locator('[data-field="display_date"]')).to_have_attribute("title","접수일: 2026-12-09")
                page.get_by_role("button",name="날짜 필터",exact=True).click()
                expect(page.get_by_role("dialog").get_by_title("2026-12-10",exact=True)).to_be_visible()
                page.keyboard.press("Escape")
                page.reload()
                page.evaluate('arrivalLedger.open(true,()=>false,()=>{},{csTypeOptions:[]})')
                expect(page.get_by_role("combobox",name="처리진행상태",exact=True)).to_have_value("전체 처리완료")
                expect(page.locator('[data-arrival-field="완료일"]')).to_have_text("2026-12-10")
                page.screenshot(path=str(output / "arrival-completion-date.png"))
                page.evaluate('arrivalLedger.open(false,()=>false,()=>{},{})')
                expect(size).to_have_value("500")
                self.assertEqual(errors, [])
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
