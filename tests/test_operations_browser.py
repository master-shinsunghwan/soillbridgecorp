import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from io import BytesIO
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
        parcel_steps = []
        downloads = [dict(id=str(i), workflow="업체 발주서 변환", size=5120,
                          filename="업체발주_다트.zip" if i == 1 else "송장번호_추출.xlsx",
                          created_at=f"2026-12-24 10:23:{59-i:02d}") for i in range(10)]
        downloads[2]["filename"] = '긴 파일명 "예시" <파일> ' * 5 + '.xlsx'
        shipment = dict(id=1,item="스텐 냄비 세트",quantity="1,200",hbl_no="QA-HBL-001",
                        warehouse_due_date="2026-12-21",warehouse_due_time="10:30",departure_date="2026-12-15",
                        arrival_date="2026-12-18",loading_port="NINGBO",vessel_name="QA VESSEL",
                        size="40HQ",progress_status="통관 진행",free_time="7일",completed_at="")
        catalog_product = dict(id="SB-EX-006",name="스텐 냄비 세트",preview="/images/qa.png",
                               main=[{"url":"/images/qa.png"}],price=10000)
        issues = {}
        update_status = dict(available=False, dirty=True, source_dir="/qa/workhub", branch="main", current_short="qa")
        backup_settings = dict(backup_dir="/qa/backups", auto_enabled=True, auto_hour=3)

        def fulfill(route):
            parsed = urlsplit(route.request.url)
            path = parsed.path
            if path.startswith("/static/"):
                route.fulfill(path=str(ROOT/path.lstrip("/"))); return
            if path.startswith("/lucide/"):
                route.fulfill(content_type="text/javascript",body=app.LUCIDE_FALLBACK_JS); return
            if path == "/api/order-downloads":
                route.fulfill(json={"downloads": downloads}); return
            if path == "/api/order-download":
                self.assertEqual(parsed.query, "id=1")
                route.fulfill(body=b"QA", content_type="application/zip",
                              headers={"Content-Disposition": 'attachment; filename="order.zip"'}); return
            if path == "/api/cj-order-preview":
                data = route.request.post_data_buffer
                form = app.parse_multipart({"Content-Type": route.request.headers["content-type"],
                                            "Content-Length": len(data)}, BytesIO(data))
                parcel_steps.append(form.get("stage", "freight"))
                if form.get("stage") == "joint":
                    route.fulfill(json={"candidates": [], "count": 1})
                else:
                    route.fulfill(json={"groups": [], "admin": True, "catalog": True})
                return
            if path.startswith("/api/"):
                payload = json.loads(route.request.post_data or "{}") if route.request.method=="POST" else {}
                if route.request.method=="POST": posts.append((path,payload))
                if path=="/api/import-shipments": data={"shipments":[shipment]}
                elif path=="/api/catalog-documents": data={"documents":{}}
                elif path=="/api/catalog-status":
                    if payload.get("id"): issues[payload["id"]]={"type":payload["type"],"restock":payload.get("restock",""),"message":payload.get("message","")}
                    data={"products":[catalog_product],"issues":issues}
                elif path.startswith("/api/import-cost"): data={"reports":[],"shipments":[],"files":[],"history":[]}
                elif path=="/api/leaves":
                    data={"summary":{"total_days":15,"used_days":3,"reserved_days":0,"remaining_days":12},
                          "leave_types":[{"id":1,"name":"연차"}],"balances":[],"requests":[],
                          "users":[{"id":2,"username":"qa.staff","display_name":"QA 직원"}],
                          "can_manage":True,"can_approve":True,"can_manage_advance":True}
                elif path=="/api/users":
                    data={"users":[{"id":2,"username":"qa.staff","display_name":"QA 직원","role":"user","active":True,"permissions":["leave_view"]},
                                   {"id":3,"username":"qa.pending","role":"user","active":False},
                                   {"id":4,"username":"qa.stopped","role":"user","active":False,"approved_at":"2026-11-01"}],
                          "deleted_users":[]}
                elif path=="/api/backups":
                    data={"backup_dir":"/qa/backups","backups":[{"name":"qa.zip","size":2048,"created_at":"2026-12-21 03:00"}],
                          "settings":backup_settings,"last_backup":"2026-12-21 03:00"}
                elif path=="/api/system-update":
                    data={"status":update_status,
                          "history":[{"action":"apply","status":state} for state in ("success","skip","fail")]}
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
                hour=page.get_by_role("combobox",name="하역 예정 시",exact=True)
                minute=page.get_by_role("combobox",name="하역 예정 분",exact=True)
                expect(minute).to_be_disabled()
                self.assertEqual(minute.locator("option").evaluate_all("items=>items.map(e=>e.value)"),["00","30"])
                self.assertEqual(hour.locator("option").count(),25)
                hour.select_option("10")
                minute.select_option("30")
                page.screenshot(path=str(output/"operations-import-form.png"))
                page.locator("#importShipmentSave").click()
                expect(page.locator("#importShipmentPopup")).not_to_be_visible()
                self.assertEqual(page.locator("#importNavToggle .nav-label span").evaluate("e=>getComputedStyle(e).color"),"rgb(34, 87, 168)")
                self.assertEqual(next(body for path,body in posts if path=="/api/import-shipment-save")["warehouse_due_time"],"10:30")
                page.locator('[data-import-edit="1"]').click()
                expect(hour).to_have_value("10")
                expect(minute).to_have_value("30")
                page.locator("#importShipmentReset").click()
                expect(hour).to_have_value("")
                expect(minute).to_have_value("00")
                expect(minute).to_be_disabled()
                expect(page.locator("#importWarehouseDueTime")).to_have_value("")
                hour.select_option("00")
                expect(minute).to_be_enabled()
                expect(page.locator("#importWarehouseDueTime")).to_have_value("00:00")
                minute.select_option("30")
                hour.select_option("")
                expect(page.locator("#importWarehouseDueTime")).to_have_value("")
                expect(minute).to_be_disabled()
                page.locator("#importShipmentClose").click()
                shipment["warehouse_due_time"]="10:45"
                page.reload()
                page.locator('[data-import-edit="1"]').click()
                expect(page.locator("#importWarehouseDueTimeError")).to_contain_text("10:45")
                expect(minute).to_have_value("")
                save_count=sum(path=="/api/import-shipment-save" for path,_ in posts)
                page.locator("#importShipmentSave").click()
                expect(page.locator("#importShipmentPopup")).to_be_visible()
                self.assertEqual(sum(path=="/api/import-shipment-save" for path,_ in posts),save_count)
                minute.select_option("00")
                expect(page.locator("#importWarehouseDueTimeError")).not_to_be_visible()
                page.locator("#importShipmentSave").click()
                expect(page.locator("#importShipmentPopup")).not_to_be_visible()
                self.assertEqual(next(body for path,body in reversed(posts) if path=="/api/import-shipment-save")["warehouse_due_time"],"10:00")
                shipment["warehouse_due_time"]="10:30"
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
                page.goto("http://operations.test/?view=import")
                page.locator("#orderNavToggle").click()
                expect(page.locator("#orderWorkspace")).to_be_visible()
                self.assertTrue(page.locator("#orderWorkspace").evaluate("e=>e.classList.contains('operations-surface')"))
                cards=page.locator("#orderWorkspaceCards .order-exec-card")
                self.assertEqual(len(set(cards.evaluate_all("items=>items.map(e=>getComputedStyle(e).backgroundColor)"))),6)
                for mode,icon in (("delivery","📦"),("invoice","🔎"),("lotte","▦"),("salesVendor","₩"),("vehicle","🚚")):
                    card=page.locator('[data-order-card="'+mode+'"]')
                    badge=card.locator(".order-exec-card-icon")
                    expect(badge).to_have_attribute("data-icon",icon)
                    self.assertIn(icon,badge.evaluate("e=>getComputedStyle(e,'::before').content"))
                    self.assertEqual(badge.evaluate("e=>getComputedStyle(e,'::before').display"),"block")
                page.screenshot(path=str(output/"operations-order-desktop.png"))
                page.set_viewport_size({"width": 1800, "height": 1000})
                recent=page.locator("#orderRecentDownloads")
                rows=recent.locator(".order-download-item")
                expect(recent.locator("#orderDownloadCount")).to_have_text("10건")
                expect(rows).to_have_count(10)
                expect(recent.locator(".order-download-columns:visible")).to_have_count(2)
                self.assertEqual(rows.nth(0).bounding_box()["y"],rows.nth(1).bounding_box()["y"])
                self.assertLess(rows.nth(1).bounding_box()["y"],rows.nth(2).bounding_box()["y"])
                expect(rows.nth(0).locator("time")).to_have_text(downloads[0]["created_at"])
                expect(rows.nth(2).locator(".order-download-name")).to_contain_text("<파일>")
                expect(rows.nth(1).locator(".archive svg")).to_be_visible()
                recent.screenshot(path=str(output/"recent-orders.png"))
                with page.expect_download() as event:
                    rows.nth(1).locator("button svg").click()
                self.assertEqual(event.value.suggested_filename, "order.zip")
                page.set_viewport_size({"width":390,"height":844})
                listing=recent.locator("#orderDownloadList")
                self.assertTrue(listing.evaluate("e => e.scrollWidth <= e.clientWidth && e.scrollHeight > e.clientHeight"))
                self.assertTrue(rows.evaluate_all("""rows => rows.every(row =>
                    [...row.children].every(cell => cell.getBoundingClientRect().bottom <= row.getBoundingClientRect().bottom)
                )"""))
                expect(recent.locator(".order-download-columns:visible")).to_have_count(0)
                recent.screenshot(path=str(output/"recent-orders-mobile.png"))
                downloads.clear()
                recent.locator("#orderDownloadRefresh").click()
                expect(recent.locator("#orderDownloadCount")).to_have_text("0건")
                expect(recent.locator(".order-download-empty")).to_be_visible()
                page.set_viewport_size({"width":1440,"height":1000})
                for mode in ("delivery","invoice","lotte","salesVendor","vehicle","vendorOrder"):
                    page.locator('[data-order-execute="'+mode+'"]').click()
                    expect(page.locator("#modal")).to_be_visible()
                    self.assertTrue(page.locator("#modal").evaluate("e=>e.classList.contains('operations-surface')"))
                    if mode=="lotte":
                        expect(page.locator('#parcelCarrier [value="cj"]')).to_be_checked()
                        expect(page.locator("#submitButton")).to_have_text("합포 확인")
                        page.locator('#parcelCarrier [value="lotte"]').check()
                        expect(page.locator("#submitButton")).to_have_text("엑셀 생성")
                        page.locator("#closeModal").click()
                        page.locator('[data-order-execute="lotte"]').click()
                        expect(page.locator('#parcelCarrier [value="cj"]')).to_be_checked()
                        expect(page.locator("#fileLabel")).to_have_text("발주모아 원본 선택")
                        page.locator("#fileInput").set_input_files(
                            {"name": "qa.xlsx", "mimeType": "application/octet-stream", "buffer": b"QA"})
                        expect(page.locator("#cjJointDialog")).to_be_visible()
                        expect(page.locator("#cjReview")).to_be_hidden()
                        expect(page.locator("#cjJointApply")).to_be_hidden()
                        page.keyboard.press("Escape")
                        expect(page.locator("#cjJointDialog")).to_be_hidden()
                        expect(page.locator("#cjReview")).to_be_hidden()
                        page.locator("#submitButton").click()
                        expect(page.locator("#cjJointDialog")).to_be_visible()
                        self.assertEqual(parcel_steps, ["joint"])
                        page.locator("#cjJointNormal").click()
                        expect(page.locator("#cjReview")).to_be_visible()
                        self.assertEqual(parcel_steps, ["joint", "freight"])
                    if mode=="vehicle":
                        expect(page.locator("#vehicleFields")).to_be_visible()
                    else:
                        expect(page.locator("#vehicleFields")).not_to_be_visible()
                    if mode == "vendorOrder":
                        expect(page.locator("#fileLabel")).to_have_text("업체 발주서 원본")
                        expect(page.locator("#vendorOrderReview")).to_be_hidden()
                        expect(page.locator("#parcelCarrier")).to_be_hidden()
                    page.screenshot(path=str(output/("operations-order-"+mode+".png")))
                    page.locator("#closeModal").click()
                page.locator('.nav-item[data-open="leave"]').click()
                expect(page.locator("#leaveRemainingDays")).to_have_text("12일")
                summary=page.locator("#leaveWorkspace .leave-summary-card")
                self.assertEqual(len(set(summary.evaluate_all("items=>items.map(e=>getComputedStyle(e).backgroundColor)"))),4)
                self.assertEqual(len(set(summary.locator("strong").evaluate_all("items=>items.map(e=>getComputedStyle(e).color)"))),4)
                self.assertNotEqual(page.locator("#leaveTabMine .leave-card").nth(0).locator("th").first.evaluate("e=>getComputedStyle(e).backgroundColor"),
                                    page.locator("#leaveTabMine .leave-card").nth(1).locator("th").first.evaluate("e=>getComputedStyle(e).backgroundColor"))
                page.screenshot(path=str(output/"operations-leave-mine.png"))
                for tab in ("request","advance","approvals","admin","holidays","history"):
                    page.locator('[data-leave-tab="'+tab+'"]').click()
                    page.screenshot(path=str(output/("operations-leave-"+tab+".png")))
                page.locator('[data-leave-tab="request"]').click()
                page.locator("#leaveStartDate").fill("2027-03-01")
                page.locator("#leaveEndDate").fill("2027-03-01")
                page.locator("#leaveReasonInput").fill("QA 신청")
                page.locator("#leaveRequestSubmit").click()
                expect(page.locator("#leaveMessage")).not_to_contain_text("저장하는 중")
                self.assertEqual(next(body for path,body in posts if path=="/api/leave-request")["reason"],"QA 신청")
                page.locator("#adminNavToggle").click()
                page.locator('#adminNavGroup [data-open="userAdmin"]').click()
                expect(page.locator("#userAdminBody")).to_contain_text("qa.staff")
                self.assertTrue(page.locator("#userAdminWorkspace").evaluate("e=>e.classList.contains('operations-surface')"))
                def distinct_colors(selector, count, prop="color"):
                    colors=page.locator(selector).evaluate_all("(items, prop)=>items.map(e=>getComputedStyle(e)[prop])", prop)
                    self.assertEqual(len(set(colors)), count, (selector, colors))

                distinct_colors("#userAdminWorkspace .admin-card:visible .admin-section-title",3)
                distinct_colors("#userAdminBody td:nth-child(6)",3)
                distinct_colors("#userAdminWorkspace .admin-table th:first-child",2,"backgroundColor")
                page.screenshot(path=str(output/"operations-admin-desktop.png"))
                page.locator("#userAdminPermissions").scroll_into_view_if_needed()
                self.assertTrue(page.locator(".permission-item").evaluate_all("items=>items.every(e=>e.querySelector('small').getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom)"))
                page.screenshot(path=str(output/"operations-admin-permissions.png"))
                page.locator("#userAdminBody").scroll_into_view_if_needed()
                page.screenshot(path=str(output/"operations-admin-accounts.png"))
                for mode,workspace in (("backup","backupWorkspace"),("systemUpdate","systemUpdateWorkspace")):
                    page.locator('#adminNavGroup [data-open="'+mode+'"]').click()
                    expect(page.locator("#"+workspace)).to_be_visible()
                    if mode=="backup":
                        expect(page.locator("#backupBody")).to_contain_text("qa.zip")
                        enabled_color=page.locator("#backupAutoState").evaluate("e=>getComputedStyle(e).color")
                        distinct_colors(".backup-summary-card",3,"backgroundColor")
                        distinct_colors("#backupBody .backup-action",3)
                    else:
                        expect(page.locator("#systemUpdateHistoryBody")).to_contain_text("success")
                        distinct_colors(".system-summary-card",4,"backgroundColor")
                        distinct_colors("#systemUpdateHistoryBody td:nth-child(3)",3)
                    page.screenshot(path=str(output/("operations-admin-"+mode+".png")),animations="disabled")
                expect(page.locator("#systemUpdateApply")).to_be_disabled()
                state=page.locator("#systemUpdateState")
                state_colors={state.evaluate("e=>getComputedStyle(e).color")}
                for behind, label in ((1, "1개 업데이트 가능"), (0, "최신 상태")):
                    update_status.update(available=True, dirty=False, behind=behind)
                    page.locator("#systemUpdateRefresh").click()
                    expect(state).to_have_text(label)
                    state_colors.add(state.evaluate("e=>getComputedStyle(e).color"))
                self.assertEqual(len(state_colors),3)
                page.locator("#salesReportNavToggle").click()
                self.assertFalse(page.locator("#userAdminWorkspace").evaluate("e=>e.classList.contains('operations-surface')"))
                page.set_viewport_size({"width":390,"height":844})
                page.goto("http://operations.test/?view=leave")
                page.locator('[data-leave-tab="request"]').click()
                page.screenshot(path=str(output/"operations-leave-mobile.png"))
                self.assertLessEqual(page.locator("#leaveReasonInput").bounding_box()["width"],390)
                page.goto("http://operations.test/?view=userAdmin")
                page.screenshot(path=str(output/"operations-admin-mobile.png"))
                backup_settings["auto_enabled"]=False
                page.goto("http://operations.test/?view=backup")
                expect(page.locator("#backupAutoState")).to_have_text("사용 안 함")
                expect(page.locator("#backupAutoState")).not_to_have_css("color",enabled_color)
                self.assertEqual(page.locator(".backup-summary-card:has(#backupPath)").bounding_box()["width"],
                                 page.locator(".backup-summary-grid").bounding_box()["width"])
                page.screenshot(path=str(output/"operations-admin-backup-mobile.png"))
                page.goto("http://operations.test/?view=systemUpdate")
                expect(page.locator("#systemUpdateState")).to_have_text("최신 상태")
                page.screenshot(path=str(output/"operations-admin-update-mobile.png"))
                page.set_viewport_size({"width":1440,"height":1000})
                page.goto("http://operations.test/?view=import")
                page.locator("#orderNavToggle").click()
                page.set_viewport_size({"width":390,"height":844})
                page.locator('[data-order-execute="vehicle"]').click()
                page.screenshot(path=str(output/"operations-order-mobile.png"))
                bounds=page.locator("#modal .workhub-modal").bounding_box()
                self.assertLessEqual(bounds["x"]+bounds["width"],390)
                self.assertLessEqual(bounds["y"]+bounds["height"],844)
                self.assertEqual(errors,[])
            finally:
                browser.close()


if __name__=="__main__":
    unittest.main()
