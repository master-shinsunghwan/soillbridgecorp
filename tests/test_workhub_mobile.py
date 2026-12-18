"""Exercise mobile routing, contact permissions, sales handoff and audience isolation."""
from contextlib import closing
from http.client import HTTPConnection
import importlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1"
DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/123.0"
SAMPLE = dict(name="코지 프라이팬 24cm", brand="해피콜", code="T-1", model="CZ24",
              composition="프라이팬 24cm 1개", purchaseSupplier="내부공급업체",
              costBasis="과세·부가세 포함", purchaseCost=10000, qty=10, individual=3000,
              carton=5000, giftChannels=[], photo="/api/product-search/media/" + "a"*64)


class MobileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        original = sys.modules.pop("workhub_delivery_app", None)
        with patch.dict(os.environ, WORKHUB_DATA_DIR=tmp.name):
            a = cls.app = importlib.import_module("workhub_delivery_app")
        def restore():
            sys.modules.pop("workhub_delivery_app", None)
            if original:
                sys.modules["workhub_delivery_app"] = original
        cls.addClassCleanup(restore)
        a.init_db()
        with closing(a.connect_db()) as db, db:
            for name, perms in (("seller", ["mail_send"]), ("limited", [])):
                db.execute("""INSERT INTO users(username,display_name,permissions,password_hash,created_at,updated_at)
                            VALUES(?,?,?,?,?,?)""", (name, "영업팀", json.dumps(perms), "unused", "now", "now"))
        a.save_vendor_contact("거래처 샘플", "sample@example.invalid")
        with closing(sqlite3.connect(a.CONFIG_DIR / "product_search.sqlite")) as db, db:
            db.execute("CREATE TABLE products (code TEXT, data TEXT)")
            db.execute("INSERT INTO products VALUES (?,?)", ("T-1", json.dumps(SAMPLE)))
            db.execute("CREATE TABLE media(id TEXT,mime TEXT,original BLOB,thumbnail BLOB)")
            import base64
            img = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
            db.execute("INSERT INTO media VALUES (?,'image/png',?,?)", ("a"*64,img,img))
        server = a.ThreadingHTTPServer(("127.0.0.1", 0), a.WorkhubHandler)
        cls.port = server.server_port
        cls.base = f"http://127.0.0.1:{cls.port}"
        Thread(target=server.serve_forever,daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)

    def setUp(self):
        with closing(self.app.connect_db()) as db, db:
            db.execute("DELETE FROM mobile_sales_drafts")
        self.token = self.app.create_login_session("seller")
        self.cookie = self.app.SESSION_COOKIE_NAME + "=" + self.token

    def request(self, path, body=None, ua=PHONE, cookie=None, marker=True):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=10)) as c:
            headers = {"Cookie": self.cookie if cookie is None else cookie, "User-Agent": ua}
            if marker:
                headers["X-Workhub-Mobile"] = "1"
            c.request("GET" if body is None else "POST", path,
                      None if body is None else json.dumps(body), headers)
            r = c.getresponse()
            return r.status, r.read(), r.headers

    def test_phone_home_pc_unchanged_and_deep_links(self):
        for ua in (PHONE, "Android 14; Mobile", "Mozilla/5.0 (iPad; CPU OS)"):
            status, data, _ = self.request("/", ua=ua)
            self.assertEqual(status, 200)
            self.assertTrue(b'id="mobile-home"' in data and b'id="companyNavGroup"' not in data)
        for url, ua in [("/",DESKTOP),("/?layout=pc",PHONE),("/?view=management",PHONE)]:
            self.assertTrue(b'id="companyNavGroup"' in self.request(url,ua=ua)[1])
        self.assertEqual(self.request("/",cookie="")[0],303)
        self.assertTrue(b'id="mobile-home"' in self.request("/?view=productSearch")[1])

    def test_phone_contact_is_shared_and_permission_checked(self):
        endpoint = "/api/mobile/contacts"
        limited = self.app.SESSION_COOKIE_NAME + "=" + self.app.create_login_session("limited")
        form = dict(vendor_type="sales",vendor_name="샘플 매출처",email="buyer@example.invalid",
                    phone="010-0000-0000",person="담당",original=None)
        self.assertEqual(self.request(endpoint,cookie=limited)[0],403)
        self.assertEqual(self.request(endpoint,form,cookie=limited)[0],403)
        self.assertEqual(self.request(endpoint,form,marker=False)[0],403)
        self.assertEqual(self.request(endpoint,dict(form,phone="javascript:1"))[0],400)
        self.assertEqual(self.request(endpoint,form)[0],200)
        self.assertEqual(self.request(endpoint,form)[0],409)
        rows=json.loads(self.request(endpoint)[1])["contacts"]
        row=next(r for r in rows if r["vendor_name"]=="샘플 매출처")
        self.assertEqual((row["phone"],row["person"]),("010-0000-0000","담당"))
        self.assertEqual(self.app.load_vendor_contacts("sales")[0]["email"],form["email"])

    def test_draft_is_account_scoped(self):
        limited = self.app.SESSION_COOKIE_NAME + "=" + self.app.create_login_session("limited")
        draft = dict(codes=["T-1"], tier=15,delivery="카톤",negotiated={})
        endpoint="/api/mobile/draft"
        self.assertEqual(self.request(endpoint,draft)[0],200)
        self.assertEqual(json.loads(self.request(endpoint)[1])["draft"]["codes"],["T-1"])
        self.assertIsNone(json.loads(self.request(endpoint,cookie=limited)[1])["draft"])

    def test_public_names_keep_pack_counts_but_remove_quoted_addons(self):
        with closing(sqlite3.connect(self.app.CONFIG_DIR/"product_search.sqlite")) as db,db:
            for code,name in [("T-2","해피콜 24cm\n※컬러박스 추가 1,000원※"),("T-3","세제 45매입")]:
                db.execute("INSERT INTO products VALUES (?,?)",(code,json.dumps(dict(SAMPLE,code=code,name=name))))
        rows=self.app.workhub_mobile.build_showcase(self.app,[
            dict(code=code,amount=14500,delivery="개별") for code in ("T-2","T-3")])
        self.assertEqual([r["name"] for r in rows],["해피콜 24cm","세제 45매입"])

    def test_viewer_invalidates_only_current_session_and_filters_fields(self):
        endpoint="/api/mobile/showcase"
        other=self.app.create_login_session("seller")
        self.assertEqual(self.request(endpoint,dict(items=[]))[0],400)
        self.assertEqual(self.request(endpoint,dict(items=[]),marker=False)[0],403)
        status,_,headers=self.request(endpoint,dict(items=[dict(code="T-1",amount=14500,delivery="개별",
                                                            vat="포함",purchaseSupplier="내부공급업체")]))
        self.assertEqual(status,200)
        cookie=next(v.split(";")[0] for v in headers.get_all("Set-Cookie") if v.startswith("workhub_show="))
        self.assertIsNone(self.app.current_user_from_token(self.token))
        self.assertIsNotNone(self.app.current_user_from_token(other))
        self.assertEqual(self.request("/api/product-search/data",cookie=cookie)[0],401)
        self.assertEqual(self.request(endpoint,cookie="")[0],401)
        status,data,_=self.request(endpoint,cookie=cookie)
        self.assertEqual(status,200)
        item=json.loads(data)["items"][0]
        self.assertEqual(item["amount"],14500)
        self.assertFalse(set(item)-{"name","model","composition","amount","delivery","vat","photo"})
        self.assertNotIn("내부공급업체",data.decode())
        self.assertEqual(self.request(item["photo"],cookie=cookie)[0],200)
        self.assertEqual(self.request(endpoint+"/photo/1",cookie=cookie)[0],404)
        self.assertEqual(self.request(endpoint+"/end",{},cookie=cookie)[0],200)
        self.assertEqual(self.request(endpoint,cookie=cookie)[0],401)


    @unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
    def test_mobile_sales_to_presentation(self):
        from playwright.sync_api import sync_playwright, Error, expect
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.getenv("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.getenv("WORKHUB_TEST_BROWSER"):
                    raise
                self.skipTest("Install Chromium or set WORKHUB_TEST_BROWSER")
            page = browser.new_page(viewport={"width":390,"height":844}, user_agent=PHONE,
                                    is_mobile=True, has_touch=True)
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.set_default_timeout(5000)
            page.context.add_cookies([dict(name=self.app.SESSION_COOKIE_NAME,value=self.token,url=self.base)])
            page.goto(self.base)
            expect(page.locator("#home-query")).to_be_visible(timeout=3000)
            page.locator('[data-go="contacts"]').last.click()
            page.locator("#contact-query").fill("거래처 샘플")
            expect(page.locator('#directory a[href="mailto:sample@example.invalid"]')).to_have_count(1)
            page.locator('[data-go="home"]').last.click()
            page.locator("#home-query").fill("프라이팬")
            page.locator("#home-query").press("Enter")
            f=page.frame_locator("#products")
            expect(f.locator("#query")).to_have_value("프라이팬")
            f.locator(".listitem").first.click()
            f.locator("#detail-select").click()
            f.locator("#return-draft").click()
            f.locator("#shipping").select_option("카톤")
            expect(f.locator("#proposal-items")).to_contain_text("12,000원")
            f.locator("#mobile-save").click()
            expect(f.locator("#mobile-saved")).to_be_visible()
            dialogs=[]
            def decline(dialog):
                dialogs.append(dialog.message)
                dialog.dismiss()
            page.once("dialog",decline)
            f.locator("#mobile-save").click()
            self.assertEqual(len(dialogs),1)
            self.assertIn("저장해 둔 제안",dialogs[0])
            pc=browser.new_page(user_agent=DESKTOP)
            pc.context.add_cookies([dict(name=self.app.SESSION_COOKIE_NAME,value=self.app.create_login_session("seller"),url=self.base)])
            pc.goto(self.base+"/product-search?resume=1")
            expect(pc.locator("#proposal-items")).to_contain_text("12,000원")
            page.locator('nav [data-go="home"]').click()
            page.fill("#home-query","코지")
            page.press("#home-query","Enter")
            page.locator('nav [data-go="draft"]').click()
            expect(f.locator("#shipping")).to_have_value("카톤",timeout=1000)
            f.locator("#mobile-present").click()
            page.locator("#start-show").click()
            expect(page.locator("#show-items")).to_contain_text("12,000원")
            expect(page.locator("body")).not_to_contain_text("내부공급업체")
            page.reload()
            expect(page.locator("#show-items")).to_contain_text("프라이팬")
            page.locator("#end-show").click()
            page.wait_for_url("**/login")
            self.assertIsNone(self.app.current_user_from_token(self.token))
            self.assertEqual(errors,[])
            browser.close()

    @unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
    def test_admin_select_by_login_name_and_first_button_without_saving(self):
        from playwright.sync_api import sync_playwright, Error, expect
        users = [dict(id=i, username=f"member{i}", display_name=f"직원 {i}", active=i==1,
                      role="admin" if i==1 else "user", permissions=list(self.app.ALL_PERMISSIONS))
                 for i in (1,2)]
        html = self.app.render_app_html(users[0])
        writes = []
        def serve(route):
            request = route.request
            path = request.url.split("workhub.test",1)[-1].split("?",1)[0]
            if request.method != "GET":
                writes.append(path)
                return route.abort()
            if path == "/":
                return route.fulfill(content_type="text/html; charset=utf-8",body=html)
            if path == "/api/users":
                return route.fulfill(json={"users":users,"deleted_users":[users[1]]})
            if path.startswith("/static/") and (ROOT/path[1:]).is_file():
                return route.fulfill(path=str(ROOT/path[1:]))
            if path.startswith("/lucide/"):
                return route.fulfill(content_type="application/javascript",body=self.app.LUCIDE_FALLBACK_JS)
            return route.fulfill(json={})
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.getenv("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.getenv("WORKHUB_TEST_BROWSER"):
                    raise
                self.skipTest("Install Chromium or set WORKHUB_TEST_BROWSER")
            for width in (1366,390,320):
                page = browser.new_page(viewport={"width":width,"height":810})
                page.set_default_timeout(3000)
                page.route("**/*",serve)
                page.goto("http://workhub.test/?layout=pc&view=userAdmin")
                table=page.locator(".admin-table:has(#userAdminBody)")
                first, second = [table.locator(f'tr[data-user-id="{i}"]') for i in (1,2)]
                first.wait_for()
                self.assertEqual(table.locator("th").first.inner_text(),"권한 수정")
                self.assertEqual(first.locator("td").first.inner_text(),"권한 수정")
                for row in (first,second):
                    self.assertTrue(row.evaluate("""row=>{
                      const area=row.closest('.admin-table-wrap').getBoundingClientRect();
                      return [...row.cells].slice(0,3).every(cell=>cell.getBoundingClientRect().right<=area.right+1);
                    }"""),width)
                first.get_by_role("button",name="member1",exact=True).click()
                self.assertEqual(page.locator("#userAdminId").input_value(),"1")
                expect(page.locator("#userAdminUsername")).to_be_in_viewport()
                second.get_by_role("button",name="직원 2",exact=True).click()
                self.assertEqual(page.locator("#userAdminId").input_value(),"2")
                self.assertFalse(page.locator("#userAdminActive").is_checked())
                self.assertEqual(page.locator("#userAdminDisplayName").input_value(),"직원 2")
                first.get_by_role("button",name="권한 수정",exact=True).press("Enter")
                self.assertEqual(page.locator("#userAdminId").input_value(),"1")
                self.assertTrue(first.locator('[data-user-delete]').is_disabled())
                self.assertEqual(page.locator("#userAdminDeletedBody button").count(),0)
                page.close()
            self.assertEqual(writes,[])
            browser.close()

    def test_install_metadata_and_icons_available_before_login_and_after(self):
        manifest="/static/mobile/app.webmanifest"
        for url,cookie in [("/login",""),("/",self.cookie)]:
            status,page,_=self.request(url,cookie=cookie)
            self.assertEqual(status,200)
            self.assertTrue(('rel="manifest" href="'+manifest+'"').encode() in page)
            self.assertTrue(b'rel="apple-touch-icon"' in page)
        status,content,headers=self.request(manifest,cookie="")
        self.assertEqual(status,200)
        self.assertEqual(headers.get_content_type(),"application/manifest+json")
        doc=json.loads(content)
        self.assertEqual((doc["start_url"],doc["scope"],doc["display"]),("/","/","standalone"))
        images={int(i["sizes"].split("x")[0]):i["src"] for i in doc["icons"]}
        for size in (180,192,512):
            path=images[size] if size!=180 else "/static/mobile/icon-180.png"
            status,image,headers=self.request(path,cookie="")
            self.assertEqual((status,headers.get_content_type()),(200,"image/png"))
            self.assertEqual(image[16:24],size.to_bytes(4,"big")*2)
