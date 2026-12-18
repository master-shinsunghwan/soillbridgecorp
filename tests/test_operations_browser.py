import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import workhub_delivery_app as app


@unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
class OperationsBrowserTests(unittest.TestCase):
    def test_pages_forms_catalog_and_mobile(self):
        from playwright.sync_api import sync_playwright, expect, Error

        html = app.render_app_html({"id":1,"username":"qa","display_name":"QA","role":"admin","permissions":app.ALL_PERMISSIONS})
        posts = []
        shipment = dict(id=1,item="스텐 냄비 세트",quantity="1,200",hbl_no="QA-HBL-001",
                        warehouse_due_date="2026-12-21",warehouse_due_time="10:30",departure_date="2026-12-15",
                        arrival_date="2026-12-18",loading_port="NINGBO",vessel_name="QA VESSEL",
                        size="40HQ",progress_status="통관 진행",free_time="7일",completed_at="")
        catalog_product = dict(id="SB-EX-006",name="스텐 냄비 세트",preview="/images/qa.png",
                               main=[{"url":"/images/qa.png"}],price=10000)
        issues = {}

        def fulfill(route):
            parsed = urlsplit(route.request.url)
            path = parsed.path
            if path.startswith("/static/"):
                route.fulfill(path=str(ROOT/path.lstrip("/"))); return
            if path.startswith("/lucide/"):
                route.fulfill(content_type="text/javascript",body=app.LUCIDE_FALLBACK_JS); return
            if path.startswith("/api/"):
                payload = json.loads(route.request.post_data or "{}") if route.request.method=="POST" else {}
                if route.request.method=="POST": posts.append((path,payload))
                if path=="/api/import-shipments": data={"shipments":[shipment]}
                elif path=="/api/catalog-documents": data={"documents":{}}
                elif path=="/api/catalog-status":
                    if payload.get("id"): issues[payload["id"]]={"type":payload["type"],"restock":payload.get("restock",""),"message":payload.get("message","")}
                    data={"products":[catalog_product],"issues":issues}
                elif path.startswith("/api/import-cost"): data={"reports":[],"shipments":[],"files":[],"history":[]}
                else: data={"ok":True,"shipments":[],"events":[],"notices":[],"users":[],"messages":[],"contacts":[],"rules":[],"staff":[],"items":[],"notifications":[],"unread_count":0}
                route.fulfill(content_type="application/json",body=json.dumps(data,ensure_ascii=False)); return
            if path=="/catalog-editor":
                route.fulfill(path=str(ROOT/"scripts/catalog_editor.html")); return
            if path.startswith("/catalog/images/"):
                route.fulfill(status=404,body=""); return
            if parsed.hostname!="operations.test":
                route.fulfill(body=""); return
            route.fulfill(content_type="text/html",body=html)

        with sync_playwright() as p:
            try:
                browser=p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.environ.get("WORKHUB_TEST_BROWSER"): raise
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            try:
                page=browser.new_page(viewport={"width":1440,"height":1000})
                page.set_default_timeout(10000)
                errors=[]
                page.on("pageerror",lambda error:errors.append(str(error)))
                page.route("**/*",fulfill)
                page.goto("http://operations.test/?view=import")
                expect(page.locator("#importWorkspace")).to_be_visible()
                expect(page.locator("#importShipmentBody")).to_contain_text("QA-HBL-001")
                expect(page.locator(".title-wrap")).not_to_be_visible()
                self.assertEqual(page.locator("#importWorkspace").evaluate("e=>getComputedStyle(e).backgroundColor"),"rgb(255, 255, 255)")
                self.assertIn("Noto Sans KR",page.locator("#importWorkspace").evaluate("e=>getComputedStyle(e).fontFamily"))
                output=ROOT/"runtime"
                output.mkdir(exist_ok=True)
                page.screenshot(path=str(output/"operations-import-desktop.png"))
                page.locator("#importShipmentWorkspaceOpen").click()
                expect(page.locator("#importShipmentPopup")).to_be_visible()
                page.locator("#importShipmentPopup").get_by_label("제품명",exact=True).fill("QA 입력 상품")
                page.locator("#importWarehouseDueDate").fill("2026-12-21")
                page.locator("#importWarehouseDueTime").fill("10:30")
                page.screenshot(path=str(output/"operations-import-form.png"))
                page.locator("#importShipmentSave").click()
                expect(page.locator("#importShipmentPopup")).not_to_be_visible()
                self.assertEqual(page.locator("#importNavToggle .nav-label span").evaluate("e=>getComputedStyle(e).color"),"rgb(34, 87, 168)")
                self.assertEqual(next(body for path,body in posts if path=="/api/import-shipment-save")["warehouse_due_time"],"10:30")
                page.locator("#cargoInboundInputOpen").click()
                expect(page.locator("#cargoShipmentPopupTitle")).to_have_text("화물 입고 예정건 입력")
                expect(page.locator("#cargoDestinationLabel")).to_have_text("입고장소")
                expect(page.locator("#cargoVehicleReceiptLink")).not_to_be_visible()
                page.screenshot(path=str(output/"operations-cargo-inbound.png"))
                page.locator("#cargoShipmentClose").click()
                page.locator("#cargoShipmentInputOpen").click()
                expect(page.locator("#cargoShipDateLabel")).to_have_text("출고일")
                expect(page.locator("#cargoVehicleReceiptLink")).to_be_visible()
                page.screenshot(path=str(output/"operations-cargo-outbound.png"))
                page.locator("#cargoShipmentClose").click()
                page.locator("#importCostNavToggle").click()
                expect(page.locator("#importCostWorkspace")).to_be_visible()
                self.assertEqual(page.locator("#importCostSaveFinalReport").evaluate("e=>getComputedStyle(e).backgroundColor"),"rgb(8, 117, 95)")
                page.screenshot(path=str(output/"operations-cost-calculate.png"))
                for panel in ("saved","files","history"):
                    page.locator('#importCostTabs [data-import-cost-tab="'+panel+'"]').click()
                    expect(page.locator('[data-import-cost-panel="'+panel+'"]')).to_be_visible()
                    page.screenshot(path=str(output/("operations-cost-"+panel+".png")))
                page.set_viewport_size({"width":390,"height":844})
                page.locator('#importCostTabs [data-import-cost-tab="calculate"]').click()
                page.screenshot(path=str(output/"operations-cost-mobile.png"))
                page.goto("http://operations.test/?view=import")
                page.locator("#importShipmentWorkspaceOpen").click()
                popup=page.locator("#importShipmentPopup .notice-popup")
                bounds=popup.bounding_box()
                self.assertGreaterEqual(bounds["x"],0)
                self.assertLessEqual(bounds["x"]+bounds["width"],390)
                self.assertLessEqual(bounds["y"]+bounds["height"],844)
                save=page.locator("#importShipmentSave")
                save_box=save.bounding_box()
                self.assertTrue(page.evaluate("(r)=>document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest('#importShipmentSave')!==null",save_box))
                self.assertEqual(page.locator("#importShipmentPopup .notice-template-grid").first.evaluate("e=>getComputedStyle(e).gridTemplateColumns").count(" "),0)
                page.screenshot(path=str(output/"operations-import-mobile.png"))
                page.goto("http://operations.test/catalog-editor")
                expect(page.locator(".item")).to_have_count(1)
                page.get_by_role("combobox",name="스텐 냄비 세트 상태",exact=True).select_option("temporary")
                page.locator(".item .actions .save").first.click()
                expect(page.locator(".item .badge")).to_have_text("일시 품절")
                self.assertIn("Noto Sans KR",page.locator("body").evaluate("e=>getComputedStyle(e).fontFamily"))
                page.evaluate("scrollTo(0,0)")
                page.screenshot(path=str(output/"operations-catalog-mobile.png"))
                page.set_viewport_size({"width":1440,"height":1000})
                page.evaluate("scrollTo(0,0)")
                page.screenshot(path=str(output/"operations-catalog-desktop.png"))
                self.assertEqual(errors,[])
            finally:
                browser.close()


if __name__=="__main__":
    unittest.main()
