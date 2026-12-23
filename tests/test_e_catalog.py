"""End-to-end tests with the real handler, synthetic products and isolated accounts."""
import base64
import json
import os
from importlib.util import find_spec
from contextlib import closing
from datetime import timedelta
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from openpyxl import load_workbook
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import workhub_delivery_app as app
import workhub_e_catalog as ec


class CatalogTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        paths = patch.multiple(app, CONFIG_DIR=root, DB_PATH=root/'qa.sqlite')
        paths.start()
        self.addCleanup(paths.stop)
        self.user = dict(id='1', username='staff', display_name='Test', permissions=['catalog_publish'], role='user')
        staff = patch.object(app.WorkhubHandler, 'current_user', lambda _: self.user)
        staff.start()
        self.addCleanup(staff.stop)
        with closing(app.connect_db()) as db, db:
            db.executescript("""
                CREATE TABLE users (id INTEGER,active INTEGER,role TEXT,permissions TEXT);
                INSERT INTO users VALUES(1,1,'user','["catalog_publish"]');
                CREATE TABLE import_cost_reports(id, updated_at, managed_product_name, result_json);
            """)
        pic = BytesIO()
        Image.new('RGB', (680,500), 'red').save(pic, 'JPEG')
        with closing(sqlite3.connect(root/ec.search.DATABASE_NAME)) as db,db:
            db.executescript("CREATE TABLE products(code TEXT PRIMARY KEY,data TEXT);CREATE TABLE media(id,mime,original,thumbnail);")
            db.execute("INSERT INTO media VALUES(?,?,?,?)", ('a'*64,'image/jpeg',pic.getvalue(),pic.getvalue()))
            for code,supplier in [('P1','private1'),('P2','private2'),('P3','private3')]:
                p=dict(code=code, name='=1+2' if code=='P1' else '선물', model='M1', category=['식품','기획'],
                       purchaseCost=10000, base=10000, ex=False, purchaseSupplier=supplier, giftChannels=['hidden'],
                       stockLabel='2개~카톤(합포) 4,500원', saleState='품절' if code=='P3' else '판매중',
                       costBasis='과세·부가세 포함', individual=3000, carton=4500, qty=5, restriction='온라인 판매 금지',
                       photo='/api/product-search/media/'+'a'*64+'/thumb', description='매입가 비공개\n공개 설명')
                db.execute("INSERT INTO products VALUES (?,?)",(code,json.dumps(p)))
        self.server=ThreadingHTTPServer(('127.0.0.1',0),app.WorkhubHandler)
        Thread(target=self.server.serve_forever,kwargs={'poll_interval':.02},daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie=''
        self.body=dict(company='테스트', title='제안서', contact='담당자', grades='A', scope='selected', allowed=['P1'],
                       untilDay=str(ec.today()+timedelta(days=1)))

    def request(self, path, payload=None, expected=200, header=True):
        with closing(HTTPConnection('127.0.0.1',self.server.server_port,timeout=10)) as conn:
            headers={'Content-Type':'application/json','Cookie':self.cookie}
            if header:
                headers['X-Workhub-Catalog']='1'
            conn.request('GET' if payload is None else 'POST',path,None if payload is None else json.dumps(payload),headers)
            response=conn.getresponse()
            raw=response.read()
            self.assertEqual(response.status,expected,(path,raw[:200]))
            self.assertIn('no-store',response.getheader('Cache-Control',''))
            if response.getheader('Set-Cookie'):
                cookie=response.getheader('Set-Cookie')
                self.assertIn('HttpOnly',cookie)
                self.assertIn('SameSite=Strict',cookie)
                self.cookie=cookie.split(';')[0]
            return json.loads(raw) if 'application/json' in response.getheader('Content-Type','') else raw

    def issue(self,**changes):
        result=self.request('/api/e-catalog/issue',{**self.body,**changes})
        path='/e-catalog/'+result['id']
        self.request(path+'/unlock',{'pin':result['pin']},204)
        return path

    def test_issuance_and_revocation_are_scoped(self):
        self.user['permissions']=[]
        self.request('/api/e-catalog/manage',expected=403)
        self.request('/api/e-catalog/issue',self.body,403)
        self.user['permissions']=['catalog_publish']
        self.request('/api/e-catalog/issue',self.body,403,header=False)
        for change in [dict(allowed=[]),dict(allowed=['missing']),dict(grades=''),dict(grades='X'),dict(untilDay='2020-01-01')]:
            self.request('/api/e-catalog/issue',{**self.body,**change},400)
        path=self.issue()
        ident=path.split('/')[-1]
        manage=self.request('/api/e-catalog/manage')
        self.assertNotIn('secret',str(manage))
        self.assertEqual(manage['grants'][0]['opens'],1)
        self.user['id']='2'
        self.assertFalse(self.request('/api/e-catalog/manage')['grants'])
        self.request('/api/e-catalog/revoke',dict(id=ident),403)
        self.user['role']='admin'
        self.request('/api/e-catalog/revoke',dict(id=ident))
        for action in ['/data','/image?code=P1&kind=main','/check']:
            self.request(path+action,expected=403)
        self.request(path+'/xlsx',{},403)

    def test_only_permitted_products_prices_and_images(self):
        path=self.issue()
        data=self.request(path+'/data?grade=S')
        self.assertEqual([p['code'] for p in data['items']],['P1'])
        self.assertEqual(data['items'][0]['prices'],{'A':11500})
        for value in ['purchaseCost','private1','hidden','매입가','/api/product-search','11000','12000']:
            self.assertNotIn(value,str(data))
        self.assertIn('온라인 판매 금지',str(data))
        self.request(path+'/image?code=P2&kind=thumb',expected=404)
        self.assertTrue(self.request(path+'/image?code=P1&kind=thumb').startswith(b'\xff\xd8'))
        line=dict(code='P1',qty=5,method='카톤',unit=1)
        self.request(path+'/quote',dict(grade='S',lines=[line]),403)
        self.request(path+'/quote',dict(grade='A',lines=[dict(line,code='P2')]),403)
        payload=dict(grade='A',lines=[line])
        q=self.request(path+'/quote',payload)
        self.assertEqual((q['subtotal'],q['charges'],q['total']),(57500,4500,62000))
        self.request(path+'/xlsx',payload,400)
        raw=self.request(path+'/xlsx',dict(**payload,reviewed=q))
        book=load_workbook(BytesIO(raw))
        self.assertEqual(book.active['B3'].data_type,'s')
        self.assertEqual(book.active['F4'].value,62000)
        book.close()
        ec.search.store(app.DB_PATH).save(ec.search.load_item(app.CONFIG_DIR,'P1'),0,{'unit':15000},{},'qa')
        self.request(path+'/xlsx',dict(**payload,reviewed=q),400)
        self.assertEqual(self.request(path+'/data')['items'][0]['prices']['A'],17300)

    def test_full_and_supplier_grants_do_not_share_sessions(self):
        full=self.issue(scope='all',allowed=[],grades='SAB')
        data=self.request(full+'/data')
        self.assertEqual(len(data['items']),3)
        self.assertEqual(data['items'][0]['prices'],dict(S=11000,A=11500,B=12000))
        self.request(full+'/quote',dict(grade='B',lines=[dict(code='P3',qty=1,method='개별')]),400)
        scoped=self.issue(scope='suppliers',allowed=['private2'],grades='SB')
        self.request(full+'/data',expected=401)
        self.assertEqual([p['code'] for p in self.request(scoped+'/data')['items']],['P2'])
        self.request(scoped+'/lock',{},200)
        self.request(scoped+'/data',expected=401)

    def test_issuer_disabled_expiry_and_code_throttle(self):
        path=self.issue()
        with closing(app.connect_db()) as db,db:
            db.execute("UPDATE users SET permissions='[]'")
        self.request(path+'/check',expected=403)
        with closing(app.connect_db()) as db,db:
            db.execute("UPDATE users SET role='admin'")
        for _ in range(5):
            self.request(path+'/unlock',dict(pin='wrong'),401)
        self.request(path+'/unlock',dict(pin='wrong'),429)
        with closing(app.connect_db()) as db,db:
            db.execute("UPDATE ec_grants SET until_day='2020-01-01'")
        self.request(path+'/check',expected=403)

    def test_logo_requires_separate_grant(self):
        pic = BytesIO()
        Image.new('RGB', (600,180), 'blue').save(pic, 'PNG')
        path = self.issue(logo=base64.b64encode(pic.getvalue()).decode('ascii'))
        image = self.request(path+'/logo')
        with Image.open(BytesIO(image)) as logo:
            self.assertLessEqual(logo.width,440)
        self.cookie=''
        self.request(path+'/logo',expected=401)

    @unittest.skipUnless(find_spec('playwright') and os.environ.get('WORKHUB_TEST_BROWSER'), 'Optional browser')
    def test_staff_to_buyer_in_browser(self):
        from playwright.sync_api import sync_playwright, expect
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ['WORKHUB_TEST_BROWSER'])
            staff=browser.new_page(viewport={'width':1366,'height':900})
            errors=[]
            staff.on('pageerror',lambda exc: errors.append(str(exc)))
            staff.on('dialog',lambda dialog: dialog.accept())
            staff.goto(f'http://127.0.0.1:{self.server.server_port}/product-search')
            staff.locator('[data-select-result]').first.check()
            staff.click('#make-proposal')
            staff.click('[data-open-catalog=selected]')
            staff.fill('#ec-form [name=company]', 'QA buyer')
            expect(staff.locator('[name=scope][value=selected]')).to_be_checked()
            staff.click('.ec-submit')
            link=staff.locator('#ec-content input[readonly]').first.input_value(timeout=6000)
            pin=staff.locator('#ec-content input[readonly]').last.input_value()
            buyer=browser.new_page(viewport={'width':390,'height':844})
            buyer.on('pageerror',lambda exc: errors.append(str(exc)))
            buyer.goto(link)
            buyer.fill('input[name=pin]',pin)
            buyer.click('#unlock button')
            expect(buyer.locator('#grid article')).to_have_count(1)
            expect(buyer.locator('#grade option')).to_have_count(1)
            expect(buyer.locator('#grade')).to_have_value('A')
            buyer.click('[data-star]')
            buyer.click('[data-add]')
            buyer.reload()
            expect(buyer.locator('#favorites')).to_have_text('관심상품 1')
            expect(buyer.locator('#basket')).to_have_text('견적함 1')
            buyer.click('#basket')
            buyer.fill('.cart-row input','5')
            buyer.select_option('.cart-row select','카톤')
            expect(buyer.locator('#estimate')).to_contain_text('62,000원')
            with buyer.expect_download(timeout=6000) as download:
                buyer.click('#xlsx')
            self.assertTrue(download.value.suggested_filename.endswith('.xlsx'))
            staff.click('#ec-done')
            staff.click('[data-stop]')
            expect(staff.locator('#ec-list')).to_contain_text('회수됨')
            buyer.reload()
            expect(buyer.locator('#error')).to_contain_text('권한')
            expect(buyer.locator('#grid article')).to_have_count(0)
            self.assertFalse(errors,errors)
            browser.close()

    def test_no_invented_carton_or_unknown_totals(self):
        p=dict(code='X',name='상품',carton=3000,individual=3000,cartonFallback=True,qty=1)
        row=ec.public_product(p,'S',{}, {})
        self.assertIsNone(row['prices']['S'])
        self.assertIsNone(ec.freight(row,'카톤',1))
        self.assertEqual(ec.freight(row,'개별',2),6000)
        self.assertIsNone(ec.freight(row,'합포',2))
        p.update(cartonFallback=False,qty=5)
        row=ec.public_product(p,'S',{},dict(shipping='합포·카톤배송비  3,000원'))
        self.assertEqual(ec.freight(row,'합포',3),3000)
        self.assertIsNone(ec.freight(row,'카톤',3))
        self.assertIsNone(ec.freight(row,'합포',6))


if __name__ == '__main__':
    unittest.main()
