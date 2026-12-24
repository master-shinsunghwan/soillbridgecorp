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
import time
import sys
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest
from unittest.mock import patch
from zipfile import ZipFile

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
                       detailFiles=['/api/product-search/media/'+'a'*64]*2 if code=='P1' else [],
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

    def test_access_response_headers_and_mandatory_reauthentication(self):
        result=self.request('/api/e-catalog/issue',self.body)
        path='/e-catalog/'+result['id']
        with closing(HTTPConnection('127.0.0.1',self.server.server_port,timeout=10)) as conn:
            headers={'Content-Type':'application/json','X-Workhub-Catalog':'1'}
            payload=json.dumps({'pin':result['pin']})
            conn.request('POST',path+'/unlock',payload,{**headers,'Origin':'https://unrelated.invalid'})
            resp=conn.getresponse()
            self.assertEqual(resp.status,403)
            self.assertFalse(resp.getheader('Set-Cookie'))
            resp.read()
            with patch.object(app.WorkhubHandler,'is_secure_request',return_value=True):
                conn.request('POST',path+'/unlock',payload,headers)
                resp=conn.getresponse()
                resp.read()
                self.assertEqual(resp.status,204)
                for field in ['Path='+path,'Secure','HttpOnly','SameSite=Strict']:
                    self.assertIn(field,resp.getheader('Set-Cookie'))
            self.cookie=resp.getheader('Set-Cookie').split(';')[0]
            conn.request('GET',path+'/data',headers={'Cookie':self.cookie,'X-Catalog-Version':'42'})
            resp=conn.getresponse()
            self.assertEqual(resp.status,401)
            self.assertIn('no-store',resp.getheader('Cache-Control'))
            self.assertNotIn(b'prices',resp.read())
        self.request(path+'/lock',{})
        self.request(path+'/data',expected=401)
        for action in ['image','quote','xlsx','pptx','email']:
            self.request(path+'/'+action,{},401)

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

    def test_registered_main_precedes_card_photo_without_changing_details(self):
        path = self.issue()
        lead = BytesIO()
        Image.new('RGB', (550, 480), 'blue').save(lead, 'JPEG')
        with closing(sqlite3.connect(app.CONFIG_DIR/ec.search.DATABASE_NAME)) as db, db:
            db.execute("INSERT INTO media VALUES(?,?,?,?)", ('b'*64,'image/jpeg',lead.getvalue(),lead.getvalue()))
            item = json.loads(db.execute("SELECT data FROM products WHERE code='P1'").fetchone()[0])
            item['mainFiles'] = ['/api/product-search/media/'+'c'*64, '/api/product-search/media/'+'b'*64]
            db.execute("UPDATE products SET data=? WHERE code='P1'", (json.dumps(item),))
        for kind in ('thumb', 'main', 'detail'):
            data = self.request(path+'/image', dict(code='P1', kind=kind))
            with Image.open(BytesIO(data)) as bitmap:
                r, g, b = bitmap.getpixel((30, 30))
                self.assertTrue(r > b if kind == 'detail' else b > r)
        self.request(path+'/image', dict(code='P2',kind='main'), 404)

    def test_only_permitted_products_prices_and_images(self):
        path=self.issue()
        data=self.request(path+'/data?grade=S')
        self.assertEqual([p['code'] for p in data['items']],['P1'])
        self.assertEqual(data['items'][0]['prices'],{'1':11500})
        for value in ['purchaseCost','private1','hidden','매입가','/api/product-search','11000','12000']:
            self.assertNotIn(value,str(data))
        self.assertIn('온라인 판매 금지',str(data))
        for kind in ('thumb','main','detail'):
            self.request(path+'/image?code=P1&kind='+kind,expected=404)
            self.request(path+'/image',dict(code='P2',kind=kind),404)
            self.request(path+'/image',dict(code='P1',kind=kind),403,header=False)
            result=self.request(path+'/image',dict(code='P1',kind=kind))
            self.assertTrue(result.startswith(b'\xff\xd8'))
            source=ec.search.image(app.CONFIG_DIR,app.DB_PATH,'/api/product-search/media/'+'a'*64)
            self.assertNotEqual(result,source[1])
        self.request(path+'/image',dict(code='P1',kind='detail',index=2),404)
        self.request(path+'/image',dict(code='P1',kind='detail',index=-1),404)
        self.assertTrue(self.request(path+'/image',dict(code='P1',kind='detail',index=1)).startswith(b'\xff\xd8'))
        line=dict(code='P1',qty=5,method='카톤',unit=1)
        for option in ('S','A','B','2','3','',1):
            self.request(path+'/quote',dict(grade=option,lines=[line]),403)
        self.request(path+'/quote',dict(grade='1',lines=[dict(line,code='P2')]),403)
        payload=dict(grade='1',lines=[line])
        q=self.request(path+'/quote',payload)
        self.assertEqual((q['subtotal'],q['charges'],q['total']),(57500,4500,62000))
        self.request(path+'/xlsx',payload,400)
        raw=self.request(path+'/xlsx',dict(**payload,reviewed=q))
        book=load_workbook(BytesIO(raw))
        self.assertEqual(book.active['B3'].data_type,'s')
        self.assertIn("62,000원", book.active['N1'].value)
        self.assertEqual(book.active.freeze_panes,'F3')
        self.assertEqual([book.active[key].value for key in ('J3','N3','O3','P3')],[11500,5,57500,4500])
        self.assertEqual([book.active[key].value for key in ('N2','O2','P2')],['요청 수량','상품 금액','예상 운임'])
        self.assertEqual(len(book.active._images),1)
        with ZipFile(BytesIO(raw)) as z:
            self.assertEqual(z.read('xl/media/picture3.jpg'),self.request(path+'/image',dict(code='P1',kind='thumb')))
            for f in z.namelist():
                if f.endswith(('.rels','.xml')):
                    self.assertNotIn(b'TargetMode="External"', z.read(f))
                    self.assertNotIn(b'private1', z.read(f))
        book.close()
        ec.search.store(app.DB_PATH).save(ec.search.load_item(app.CONFIG_DIR,'P1'),0,{'unit':15000},{},'qa')
        self.request(path+'/xlsx',dict(**payload,reviewed=q),400)
        self.assertEqual(self.request(path+'/data')['items'][0]['prices']['1'],17300)

    def test_full_and_supplier_grants_do_not_share_sessions(self):
        full=self.issue(scope='all',allowed=[],grades='SAB')
        data=self.request(full+'/data')
        self.assertEqual(len(data['items']),3)
        self.assertEqual(data['items'][0]['prices'],{'1':11000,'2':11500,'3':12000})
        self.request(full+'/quote',dict(grade='3',lines=[dict(code='P3',qty=1,method='개별')]),400)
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

    def test_held_details_are_removed_from_counts_and_image_requests_until_replaced(self):
        url = 'https://gi.esmplus.com/test/wrong-item.jpg'
        (app.CONFIG_DIR/'e_catalog_held_details.json').write_text(json.dumps({'P1':[url]}), 'utf8')
        def save(files):
            with closing(sqlite3.connect(app.CONFIG_DIR/ec.search.DATABASE_NAME)) as db, db:
                item = json.loads(db.execute("SELECT data FROM products WHERE code='P1'").fetchone()[0])
                item['detailFiles'] = files
                db.execute("UPDATE products SET data=? WHERE code='P1'",(json.dumps(item),))
        save([url])
        path = self.issue()
        body = dict(code='P1', kind='detail', index=0)
        with patch.object(ec.search, 'download_remote_image') as remote:
            self.assertEqual(self.request(path+'/data')['items'][0]['details'], 0)
            self.request(path+'/image', body, 404)
            save([url, '/api/product-search/media/'+'a'*64])
            self.assertEqual(self.request(path+'/data')['items'][0]['details'], 1)
            self.assertTrue(self.request(path+'/image', body))
            self.request(path+'/image', {**body,'index':1}, 404)
            remote.assert_not_called()

    def test_slow_detail_poll_reauthorizes_and_cache_never_returns_a_raw_photo(self):
        url='https://gi.esmplus.com/test/qa-detail.jpg'
        with closing(sqlite3.connect(app.CONFIG_DIR/ec.search.DATABASE_NAME)) as db,db:
            item=json.loads(db.execute("SELECT data FROM products WHERE code='P1'").fetchone()[0])
            item['detailFiles']=[url]
            db.execute("UPDATE products SET data=? WHERE code='P1'",(json.dumps(item),))
        raw=ec.search.image(app.CONFIG_DIR,app.DB_PATH,'/api/product-search/media/'+'a'*64)[1]
        ready=Event()
        def load(source,**kwargs):
            self.assertEqual(source,url)
            self.assertEqual(kwargs['timeout'],125)
            ready.wait(4)
            return raw
        def reset():
            ready.set()
            with ec._detail_lock:
                ec._detail_cache.pop(url,None)
        self.addCleanup(reset)
        with patch.object(ec.search,'download_remote_image',side_effect=load) as download, patch.object(ec,'_DETAIL_WAIT',0.02):
            path=self.issue(company='검수A')
            body={'code':'P1','kind':'detail'}
            self.assertEqual(self.request(path+'/image',body,202),{'pending':True})
            self.request('/api/e-catalog/revoke',{'id':path.split('/')[-1]})
            ready.set()
            self.request(path+'/image',body,403)
            wrong=self.issue(company='검수B',allowed=['P2'])
            self.request(wrong+'/image',body,404)
            a=self.request(self.issue(company='검수C')+'/image',body)
            b=self.request(self.issue(company='검수D')+'/image',body)
            self.assertNotEqual(a,b)
            self.assertNotIn(raw,[a,b])
            self.assertEqual(download.call_count,1)

    def test_revocation_during_image_preparation(self):
        path=self.issue()
        def revoke_before_send(asset, kind, company):
            self.request('/api/e-catalog/revoke',{'id':path.rsplit('/',1)[1]})
            return asset
        with patch.object(ec,'display_photo',side_effect=revoke_before_send):
            self.request(path+'/image',dict(code='P1',kind='main'),403)

    def test_marks_belong_to_grant_and_leave_pixels_intact(self):
        source=Image.new('RGB',(680,500),'red')
        first=ec.mark_frame(source,'main','소일유통')
        self.assertGreater(first.height,500)
        self.assertEqual(first.crop((0,0,680,500)).tobytes(),source.tobytes())
        tall=Image.new('RGB',(320,1800),'green')
        side=ec.mark_frame(tall,'detail','소일유통')
        self.assertGreater(side.width,tall.width)
        self.assertEqual(side.crop((0,0,320,1800)).tobytes(),tall.tobytes())
        self.assertNotEqual(ec.company_label('가나다').tobytes(), ec.company_label('라마바').tobytes())
        def media(company):
            link=self.issue(company=company)
            return {k:self.request(link+'/image',dict(code='P1',kind=k,company='임의업체'))
                    for k in ('thumb','main','detail')}
        a=media('해솔유통')
        b=media('초록유통')
        self.assertEqual(media('해솔유통'),a)
        for kind in a:
            self.assertNotEqual(a[kind],b[kind])
            preview=self.request('/api/e-catalog/image',dict(code='P1',kind=kind,company='해솔유통'))
            self.assertEqual(preview,a[kind])
        self.user['permissions']=[]
        self.request('/api/e-catalog/image',dict(code='P1',kind='thumb',company='해솔유통'),403)

    def test_moving_images_keep_frames_and_marks(self):
        source=BytesIO()
        Image.new('RGB',(240,160),'red').save(source,'GIF',save_all=True,duration=[150,230],loop=0,
                                               append_images=[Image.new('RGB',(240,160),'blue')])
        data=('image/gif',source.getvalue())
        a=ec.display_photo(data,'detail','한빛유통')
        b=ec.display_photo(data,'detail','소일유통')
        with Image.open(BytesIO(a[1])) as one, Image.open(BytesIO(b[1])) as two:
            self.assertEqual(one.n_frames,2)
            self.assertGreater(one.height,160)
            for index in (0,1):
                one.seek(index)
                two.seek(index)
                self.assertNotEqual(one.tobytes(),two.tobytes())

    def test_email_recipient_quote_and_throttle(self):
        self.request('/api/e-catalog/issue',dict(self.body,chat='https://example.org/pf.kakao.com'),400)
        path=self.issue(chat='https://pf.kakao.com/_test')
        self.assertEqual(self.request(path+'/data')['chat'],'https://pf.kakao.com/_test/chat')
        body=dict(grade='1',lines=[dict(code='P1',qty=2,method='합포')])
        quote=self.request(path+'/quote',body)
        body.update(reviewed=quote,reply='client@example.org',recipient_email='other@example.org')
        with patch.object(app,'load_mail_settings',return_value=dict(naver_email='staff@example.org',has_password=True)), \
                patch.object(app,'send_general_mail') as send:
            self.request(path+'/email',dict(body,grade='B'),403)
            self.request(path+'/email',dict(body,reviewed={}),400)
            self.request(path+'/email',dict(body,reply='bad'),400)
            send.assert_not_called()
            self.request(path+'/email',body)
            self.request(path+'/email',body,429)
            send.assert_called_once()
            payload=send.call_args.args[0]
            self.assertEqual(payload['recipient_email'],'staff@example.org')
            self.assertFalse(payload['save_credentials'])
            self.assertIn(body['reply'],payload['body'])
            book=load_workbook(BytesIO(send.call_args.kwargs['attachments'][0]['data']))
            self.assertEqual(book.active['J3'].value,11500)
            self.assertNotIn('A 단가',book.active['N1'].value)
            self.assertNotIn('A 단가',payload['subject'])
            book.close()

    def test_renew_current_or_expired_grant_but_never_revoked(self):
        g=self.request('/api/e-catalog/issue',dict(self.body,chat='https://open.kakao.com/o/demo'))
        path='/e-catalog/'+g['id']
        pin={'pin':g['pin']}
        self.request(path+'/unlock',pin,204)
        endpoint='/api/e-catalog/extend'
        body=dict(id=g['id'],version=0,untilDay=str(ec.today()+timedelta(days=40)),
                  grades='SAB',scope='all',ppt=True,allowed=[])
        self.user['id']='2'
        self.request(endpoint,body,403)
        self.user['id']='1'
        for day in (0,1,366):
            self.request(endpoint,dict(body,untilDay=str(ec.today()+timedelta(days=day))),400)
        self.request(endpoint,body)
        self.request(endpoint,body,409)
        self.request(path+'/data',expected=401)
        self.request(path+'/unlock',pin,204)
        opened=self.request(path+'/data')
        self.assertEqual(opened['until_day'],body['untilDay'])
        self.assertEqual(opened['chat'],'https://open.kakao.com/o/demo')
        self.assertEqual(len(opened['items']),1)
        self.assertEqual(opened['items'][0]['prices'],{'1':11500})
        self.assertFalse(opened['ppt'])
        with closing(app.connect_db()) as db,db:
            db.execute("UPDATE ec_grants SET until_day='2020-01-01' WHERE id=?",(g['id'],))
        self.request(path+'/data',expected=403)
        self.request(endpoint,dict(body,version=1))
        self.request(path+'/data',expected=401)
        self.request(path+'/unlock',pin,204)
        self.assertEqual(self.request('/api/e-catalog/manage')['grants'][0]['opens'],3)
        self.request('/api/e-catalog/revoke',{'id':g['id']})
        self.request(endpoint,dict(body,version=2),403)
        self.request(path+'/unlock',pin,403)

    def test_supplier_identity_excluded_from_every_buyer_format(self):
        internal='VN-908'
        with closing(sqlite3.connect(app.CONFIG_DIR/ec.search.DATABASE_NAME)) as db,db:
            p=json.loads(db.execute("SELECT data FROM products WHERE code='P1'").fetchone()[0])
            p.update(code=internal,purchaseSupplier='(주)테스트유통',brand='테스트유통',
                     name='[테스트 유통] 캠핑컵 30매입 소형',origin='㈜테스트유통/대한민국',
                     description='구매처 · 테스트유통\n수입판매원 010-1111-1111\nsales@example.org\n스테인리스',
                     composition='테스트유통 전용\n물컵',model='M-001',restriction='온라인 판매 금지',
                     manufacturer='테스트유통',sourceNote='내부 참고')
            db.execute("INSERT INTO products VALUES (?,?)",(internal,json.dumps(p)))
        private=['테스트유통','010-1111-1111','sales@example.org','내부 참고','VN-908','purchaseSupplier']
        def clean(text):
            for word in private:self.assertNotIn(word,text.replace(' ',''))
        path=self.issue(allowed=[internal],ppt=True)
        data=self.request(path+'/data')
        clean(json.dumps(data,ensure_ascii=False))
        row=data['items'][0]
        self.assertEqual(row['origin'],'대한민국')
        self.assertEqual(row['name'],'캠핑컵 30매입 소형')
        self.assertEqual(row['brand'],'')
        self.assertIn('스테인리스',row['features'])
        self.assertNotEqual(row['code'],internal)
        self.assertTrue(self.request(path+'/image',dict(code=row['code'],kind='detail')))
        self.request(path+'/image',dict(code=internal,kind='detail'),404)
        body=dict(grade='1',lines=[dict(code=row['code'],qty=2,method='개별')])
        body['reviewed']=self.request(path+'/quote',body)
        clean(json.dumps(body['reviewed'],ensure_ascii=False))
        with patch.object(ec.export,'load_facts',return_value={internal:{'manufacturer':'테스트유통'}}):
            for ext in ['xlsx','pptx']:
                raw=self.request(path+'/'+ext,body)
                with ZipFile(BytesIO(raw)) as archive:
                    for name in archive.namelist():
                        if name.endswith(('.xml','.rels')):
                            clean(archive.read(name).decode())
                if ext=='xlsx':
                    book=load_workbook(BytesIO(raw))
                    self.assertEqual(book.active['F2'].value,'브랜드')
                    self.assertIsNone(book.active['F3'].value)
                    book.close()
        staff=self.request('/api/e-catalog/manage')
        self.assertTrue(any(r['code']==internal and r['buyerCode']==row['code']
                            and r['supplier']=='(주)테스트유통' for r in staff['items']))

    def test_policy_change_interrupts_pending_file_and_login(self):
        g=self.request('/api/e-catalog/issue',dict(self.body,ppt=True))
        path='/e-catalog/'+g['id']
        pin={'pin':g['pin']}
        extension={'id':g['id'],'version':0,'untilDay':str(ec.today()+timedelta(days=20))}
        verify=app.verify_password
        def change_while_verifying(*args):
            self.request('/api/e-catalog/extend',extension)
            return verify(*args)
        with patch.object(app,'verify_password',side_effect=change_while_verifying):
            self.request(path+'/unlock',pin,401)
        self.request(path+'/unlock',pin,204)
        body=dict(grade='1',lines=[dict(code='P1',qty=2,method='개별')])
        body['reviewed']=self.request(path+'/quote',body)
        build=ec.proposal_document
        def change_before_send(*args):
            doc=build(*args)
            self.request('/api/e-catalog/update',dict(self.body,id=g['id'],ppt=False,version=1))
            return doc
        with patch.object(ec,'proposal_document',side_effect=change_before_send):
            self.request(path+'/pptx',body,401)
        self.request(path+'/unlock',pin,204)
        self.request(path+'/pptx',body,403)

    def test_existing_grants_migrate_with_downloads_off(self):
        path=self.issue()
        with closing(app.connect_db()) as db, db:
            db.execute('ALTER TABLE ec_grants DROP COLUMN ppt_enabled')
            db.execute('ALTER TABLE ec_grants DROP COLUMN version')
        self.assertFalse(self.request(path+'/data')['ppt'])
        self.request(path+'/pptx',{},403)
        migrated=self.request('/api/e-catalog/manage')['grants'][0]
        self.assertEqual((migrated['ppt'],migrated['version'],migrated['opens']),(False,0,1))
        self.assertEqual(self.request(path+'/data')['items'][0]['prices'],{'1':11500})

    def test_download_permission_and_in_place_updates(self):
        self.request('/api/e-catalog/issue',dict(self.body,ppt='false'),400)
        grant=self.request('/api/e-catalog/issue',self.body)
        path='/e-catalog/'+grant['id']
        pin={'pin':grant['pin']}
        self.request(path+'/unlock',pin,204)
        self.assertFalse(self.request(path+'/data')['ppt'])
        self.request(path+'/pptx',{'ppt':True},403)
        change=dict(id=grant['id'],version=0,scope='all',allowed=[],grades='B',ppt=True,
                    untilDay=str(ec.today()+timedelta(days=3)),company='changed')
        self.user['id']='2'
        self.request('/api/e-catalog/update',change,403)
        self.user['id']='1'
        self.request('/api/e-catalog/update',change)
        self.request('/api/e-catalog/update',change,409)
        self.request(path+'/data',expected=401)
        self.request(path+'/unlock',pin,204)
        data=self.request(path+'/data')
        self.assertEqual((data['version'],data['company'],data['ppt'],len(data['items'])),(1,'테스트',True,3))
        self.assertEqual(data['items'][0]['prices'],{'1':12000})
        body=dict(grade='1',lines=[dict(code='P2',qty=1,method='개별')])
        self.request(path+'/pptx',body,400)
        body['reviewed']=self.request(path+'/quote',body)
        doc=self.request(path+'/pptx',body)
        with ZipFile(BytesIO(doc)) as z:
            slide=z.read('ppt/slides/slide1.xml')
            self.assertIn('12,000원'.encode(),slide)
            self.assertNotIn(b'private2',slide)
            self.assertNotIn(b'11,500',slide)
            self.assertNotIn('B 단가'.encode(),slide)
            self.assertNotIn('ppt/slides/slide2.xml',z.namelist())
            for name in z.namelist():
                if name.endswith('.rels'):
                    self.assertNotIn(b'TargetMode="External"',z.read(name))
        self.request('/api/e-catalog/update',dict(change,version=1,ppt=False))
        self.request(path+'/pptx',body,401)
        self.request(path+'/unlock',pin,204)
        self.request(path+'/pptx',body,403)
        self.request('/api/e-catalog/revoke',{'id':grant['id']})
        self.request('/api/e-catalog/update',dict(change,version=2),403)

    def directory(self):
        with closing(app.connect_db()) as db,db:
            ec.init(db)
            db.executemany("INSERT INTO ec_contacts VALUES (?,?,?)",[
                ('Test','010-0000-0001','https://open.kakao.com/o/test'),
                ('대표','010-0000-0002',''),('업무폰','010-0000-0003','')])

    def test_contact_is_scoped_and_phone_confirmed_on_server(self):
        self.directory()
        self.request('/api/e-catalog/issue',self.body,400)
        path=self.issue(contact='대표',phone='010-0000-9999')
        data=self.request(path+'/data')
        self.assertEqual(data['phone'],'010-0000-0002')
        self.assertNotIn('010-0000-0001',str(data))
        self.assertNotIn('010-0000-0003',str(data))
        self.assertNotIn('open.kakao.com',str(data))

    def test_logo_requires_separate_grant(self):
        pic = BytesIO()
        Image.new('RGB', (600,180), 'blue').save(pic, 'PNG')
        path = self.issue(logo=base64.b64encode(pic.getvalue()).decode('ascii'))
        self.request(path+'/logo',expected=404)
        image = self.request(path+'/logo',{})
        with Image.open(BytesIO(image)) as logo:
            self.assertLessEqual(logo.width,440)
        self.cookie=''
        self.request(path+'/logo',{},401)

    @unittest.skipUnless(find_spec('playwright') and os.environ.get('WORKHUB_TEST_BROWSER'), 'Optional browser')
    def test_basket_across_search_and_amount_filters(self):
        self.directory()
        from playwright.sync_api import sync_playwright, expect
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ['WORKHUB_TEST_BROWSER'])
            try:
                for width in [1366,390]:
                    staff=browser.new_page(viewport={'width':width,'height':900},has_touch=width==390)
                    errors=[]
                    staff.on('pageerror',lambda exc:errors.append(str(exc)))
                    staff.set_default_timeout(6000)
                    staff.goto(f'http://127.0.0.1:{self.server.server_port}/product-search')
                    staff.click('[data-open-catalog=all]')
                    staff.check('#ec-form [name=scope][value=selected]')
                    staff.fill('#ec-form [name=company]','basket test')
                    staff.fill('#ec-q','private1')
                    staff_fees=staff.locator('#ec-rows .ec-delivery')
                    expect(staff_fees).to_contain_text('개별 택배비 3,000원')
                    expect(staff_fees).to_contain_text('박스 입수량 5개')
                    expect(staff_fees).to_contain_text('카톤 택배비 4,500원')
                    staff.check('[data-pick="P1"]')
                    staff.fill('#ec-q','private2')
                    staff.check('#ec-page')
                    staff.fill('#ec-q','private1')
                    expect(staff.locator('[data-pick="P1"]')).to_be_checked()
                    expect(staff.locator('#ec-add')).to_have_text('선택상품 담기 (2)')
                    staff.click('#ec-preview')
                    expect(staff.locator('#ec-message')).to_contain_text('체크한 상품')
                    staff.click('#ec-add')
                    staff.fill('#ec-q','private3')
                    staff.select_option('#ec-basis','B')
                    staff.fill('#ec-min','12,000')
                    staff.fill('#ec-max','12000')
                    expect(staff.locator('[data-pick="P3"]')).to_have_count(1)
                    staff.select_option('#ec-basis','S')
                    expect(staff.locator('[data-pick="P3"]')).to_have_count(0)
                    staff.fill('#ec-min','')
                    expect(staff.locator('[data-pick="P3"]')).to_have_count(1)
                    staff.fill('#ec-min','12001')
                    expect(staff.locator('#ec-filter-note')).to_contain_text('최저가')
                    staff.fill('#ec-min','1.5')
                    expect(staff.locator('#ec-filter-note')).to_contain_text('숫자')
                    staff.click('#ec-picked')
                    expect(staff.locator('[data-drop]')).to_have_count(2)
                    self.assertTrue(staff.locator('#ec-manager').evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
                    staff.click('#ec-close')
                    staff.fill('#query','선물')
                    staff.click('[data-open-catalog=all]')
                    expect(staff.locator('#ec-count')).to_have_text('2개 공개')
                    staff.fill('#ec-form [name=company]','basket test')
                    staff.click('[data-drop="P1"]')
                    expect(staff.locator('#ec-count')).to_have_text('1개 공개')
                    with staff.expect_request(lambda r:r.method=='POST' and 'e-catalog' in r.url) as req:
                        staff.click('#ec-preview')
                    self.assertEqual(req.value.post_data_json['allowed'],['P2'])
                    self.assertEqual(errors,[])
                    staff.close()
            finally:
                browser.close()

    @unittest.skipUnless(find_spec('playwright') and os.environ.get('WORKHUB_TEST_BROWSER'), 'Optional browser')
    def test_staff_to_buyer_in_browser(self):
        self.directory()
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
            expect(staff.locator('#ec-form [name=ppt]')).not_to_be_checked()
            for width in (390, 1366):
                staff.set_viewport_size(dict(width=width,height=900))
                self.assertTrue(staff.locator('#ec-form [name=phone]').evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
                self.assertTrue(staff.locator('#ec-manager').evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
            staff.check('#ec-form [name=ppt]')
            for name,n in [('대표',2),('업무폰',3),('Test',1)]:
                staff.select_option('#ec-form [name=contact]',name)
                expect(staff.locator('#ec-form [name=phone]')).to_have_value('010-0000-000'+str(n))
                expect(staff.locator('#ec-form [name=chat]')).to_have_value('https://open.kakao.com/o/test' if n==1 else '')
            expect(staff.locator('[name=scope][value=selected]')).to_be_checked()
            staff.click('#ec-preview')
            expect(staff.frame_locator('#ec-draft iframe').locator('#grid article')).to_have_count(1)
            expect(staff.frame_locator('#ec-draft iframe').locator('#grade')).to_be_hidden()
            staff.frame_locator('#ec-draft iframe').locator('.photo').first.click()
            expect(staff.frame_locator('#ec-draft iframe').locator('.detail img')).to_be_visible()
            staff.frame_locator('#ec-draft iframe').locator('#close').click()
            self.assertEqual(self.request('/api/e-catalog/manage')['grants'],[])
            staff.click('#ec-back')
            staff.click('.ec-submit')
            expect(staff.locator('#ec-done')).to_be_visible()
            link=staff.locator('#ec-content input[readonly]').first.input_value(timeout=6000)
            pin=staff.locator('#ec-content input[readonly]').last.input_value()
            buyer=browser.new_page(viewport={'width':390,'height':844})
            buyer.on('pageerror',lambda exc: errors.append(str(exc)))
            buyer.goto(link)
            buyer.fill('input[name=pin]',pin)
            buyer.click('#unlock button')
            expect(buyer.locator('#grid article')).to_have_count(1)
            expect(buyer.locator('#grade button')).to_have_count(0)
            expect(buyer.locator('#grade')).to_be_hidden()
            buyer.click('[data-star]')
            buyer.click('[data-add]')
            buyer.reload()
            expect(buyer.locator('#favorites')).to_have_text('관심상품 1')
            expect(buyer.locator('#qty')).to_have_text('1종')
            buyer.click('#basket')
            buyer.fill('.cart-row input','5')
            buyer.select_option('.cart-row select','카톤')
            expect(buyer.locator('#estimate')).to_contain_text('62,000원')
            with buyer.expect_download(timeout=6000) as download:
                buyer.click('#xlsx')
            self.assertTrue(download.value.suggested_filename.endswith('.xlsx'))
            with buyer.expect_download(timeout=6000) as download:
                buyer.click('#pptx')
            self.assertTrue(download.value.suggested_filename.endswith('.pptx'))
            buyer.click('#kakao')
            expect(buyer.locator('#feedback a')).to_have_attribute('href','https://open.kakao.com/o/test')
            staff.click('#ec-done')
            staff.click('[data-extend]')
            staff.locator('.ec-extend [data-day]').first.click()
            new_day=staff.locator('.ec-extend input').input_value()
            staff.click('[data-save-until]')
            expect(staff.locator('#ec-list')).to_contain_text(new_day)
            expect(buyer.locator('#panel')).to_be_hidden(timeout=3000)
            buyer.fill('input[name=pin]',pin)
            buyer.click('#unlock button')
            expect(buyer.locator('#grid article')).to_have_count(1)
            staff.click('[data-edit]')
            expect(staff.locator('#ec-form [name=ppt]')).to_be_checked()
            staff.uncheck('#ec-form [name=ppt]')
            staff.select_option('#ec-form [name=contact]','대표')
            staff.click('.ec-submit')
            expect(staff.locator('#ec-list')).to_contain_text('PPT 다운로드 미허용')
            expect(buyer.locator('#panel')).to_be_hidden(timeout=3000)
            expect(buyer.locator('#grid article')).to_have_count(0)
            buyer.fill('input[name=pin]',pin)
            buyer.click('#unlock button')
            expect(buyer.locator('#contact')).to_contain_text('010-0000-0002')
            buyer.click('[data-add]')
            buyer.click('#basket')
            expect(buyer.locator('#xlsx')).to_be_enabled()
            expect(buyer.locator('#pptx')).to_have_count(0)
            staff.click('[data-stop]')
            expect(staff.locator('#ec-list')).to_contain_text('회수됨')
            expect(buyer.locator('#error')).to_contain_text('권한',timeout=2000)
            expect(buyer.locator('#panel')).to_be_hidden()
            expect(buyer.locator('#grid article')).to_have_count(0)
            self.assertFalse(errors,errors)
            browser.close()

    @unittest.skipUnless(find_spec('playwright') and os.environ.get('WORKHUB_TEST_BROWSER'), 'Optional browser')
    def test_instant_revocation_scoped_across_open_views(self):
        from playwright.sync_api import sync_playwright, expect
        url=f'http://127.0.0.1:{self.server.server_port}/e-catalog/'
        first=self.request('/api/e-catalog/issue',dict(self.body,company='한빛유통',grades='B'))
        other=self.request('/api/e-catalog/issue',dict(self.body,company='해솔유통'))
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ['WORKHUB_TEST_BROWSER'])
            def visit(grant,width):
                page=browser.new_page(viewport={'width':width,'height':860},is_mobile=width<600,has_touch=width<600)
                page.set_default_timeout(5000)
                page.goto(url+grant['id'])
                page.fill('[name=pin]',grant['pin'])
                page.click('#unlock button')
                page.wait_for_function("()=>document.querySelector('#grid img')?.naturalWidth>0")
                return page
            pc=visit(first,1440)
            mobile=visit(first,390)
            safe=visit(other,390)
            pc.click('#grid .photo')
            pc.wait_for_function("()=>document.querySelector('.detail .photo img')?.naturalWidth>0")
            pc.click('.detail .photo')
            pc.wait_for_function("()=>document.querySelector('#large').naturalWidth>0")
            mobile.click('[data-add]')
            mobile.click('#basket')
            expect(mobile.locator('#xlsx')).to_be_enabled()
            mobile.click('#email')
            mobile.fill('#reply','demo@example.org')
            mobile.click('#send')
            expect(mobile.locator('#mail-review')).to_be_visible()
            with ec._reader_lock:
                self.assertGreaterEqual(len(ec._readers[first['id']]),2)
            start=time.monotonic()
            self.request('/api/e-catalog/revoke',dict(id=first['id']))
            for page in (pc,mobile):
                expect(page.locator('#gate')).to_be_visible(timeout=1800)
                expect(page.locator('#error')).to_contain_text('권한')
                expect(page.locator('#catalog')).to_be_hidden()
                expect(page.locator('#zoom[open],#panel[open]')).to_have_count(0)
                expect(page.locator('#grid img,#content img,#large[src]')).to_have_count(0)
                self.assertNotIn('한빛유통',page.locator('body').text_content())
            self.assertLess(time.monotonic()-start,2.5)
            expect(safe.locator('#catalog')).to_be_visible()
            safe.evaluate("window.dispatchEvent(new Event('pagehide'))")
            expect(safe.locator('#catalog')).to_be_hidden()
            self.request('/api/e-catalog/revoke',dict(id=other['id']))
            safe.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
            expect(safe.locator('#gate')).to_be_visible(timeout=1800)
            expect(safe.locator('#grid article')).to_have_count(0)
            browser.close()

    @unittest.skipUnless(find_spec('playwright') and os.environ.get('WORKHUB_TEST_BROWSER'), 'Optional browser')
    def test_all_grade_combinations_desktop_and_touch(self):
        from playwright.sync_api import sync_playwright, expect
        url=f'http://127.0.0.1:{self.server.server_port}'
        prices={'S':'11,000원','A':'11,500원','B':'12,000원'}
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ['WORKHUB_TEST_BROWSER'])
            for width in (1440,390):
                page=browser.new_page(viewport={'width':width,'height':860},is_mobile=width<600,has_touch=width<600)
                page.set_default_timeout(6000)
                page.add_init_script("Object.defineProperty(navigator,'share',{value:async data=>window.shared=data.text})")
                errors=[]
                page.on('pageerror',lambda e: errors.append(str(e)))
                for grades in ('S','A','B','SA','SB','AB','SAB'):
                    with self.subTest(width=width,grades=grades):
                        result=self.request('/api/e-catalog/issue',dict(self.body,grades=grades,scope='all',allowed=[]))
                        path='/e-catalog/'+result['id']
                        page.goto(url+path)
                        page.fill('[name=pin]',result['pin'])
                        with page.expect_response(lambda r:r.url.endswith('/data') and r.ok) as data:
                            page.click('#unlock button')
                        products=data.value.json()['items']
                        self.assertEqual(len(products),3)
                        ids='123'[:len(grades)]
                        self.assertNotIn('grades',data.value.json())
                        self.assertEqual(data.value.json()['options'],ids)
                        self.assertTrue(all(''.join(p['prices'])==ids for p in products))
                        expect(page.locator('#grid article')).to_have_count(3)
                        fees=['3,000원','5개','4,500원','4,500원']
                        expect(page.locator('[data-product=P1] .delivery-info dd')).to_have_text(fees)
                        self.assertTrue(page.locator('#grid article').evaluate_all(
                            'cards=>cards.every(el=>el.scrollWidth<=el.clientWidth+1)'))
                        if grades=='B':
                            page.check('[data-compare=P1]')
                            page.check('[data-compare=P2]')
                            page.click('#compare')
                            expect(page.locator('#content tr').filter(has_text='박스 입수량').locator('td')).to_have_text(['5개','5개'])
                            expect(page.locator('#content tr').filter(has_text='개별 택배비').locator('td')).to_have_text(['3,000원','3,000원'])
                            page.click('#close')
                        labels=[] if len(grades)==1 else ['단가 '+i for i in ids]
                        self.assertEqual(page.locator('#grade button').all_text_contents(),labels)
                        self.assertTrue(page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                        for i,g in zip(ids,grades):
                            if len(grades)>1:
                                page.click(f'[data-grade="{i}"]')
                            expect(page.locator('#grid .price').first).to_have_text(prices[g])
                        page.click('[data-view=P1].photo')
                        expect(page.locator('#content .price')).to_have_text(prices[grades[-1]])
                        expect(page.locator('#content .delivery-info dd')).to_have_text(fees)
                        page.wait_for_function("""() => document.querySelector('.detail img')?.naturalWidth>0""")
                        expect(page.locator('.detail-pic img')).to_have_count(2)
                        page.click('#jump-detail')
                        page.locator('.detail-pic').last.scroll_into_view_if_needed()
                        page.wait_for_function("() => [...document.querySelectorAll('.detail-pic img')].every(i=>i.naturalWidth>0)")
                        page.locator('.detail-pic').last.click()
                        page.wait_for_function("() => document.querySelector('#large').naturalWidth>0")
                        self.assertTrue(page.evaluate("""() => [...document.querySelectorAll('img[data-photo]')].every(el =>
                            !el.draggable && (!el.src || el.src.startsWith('blob:')) &&
                            !el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})) &&
                            !el.dispatchEvent(new Event('dragstart',{bubbles:true,cancelable:true})))"""))
                        self.assertTrue(page.evaluate("""() => document.querySelector('#large').src.startsWith('blob:')"""))
                        self.assertTrue(page.evaluate("""() => !document.dispatchEvent(new KeyboardEvent(
                            'keydown',{key:'s',ctrlKey:true,cancelable:true}))"""))
                        page.emulate_media(media='print')
                        expect(page.locator('#large')).to_be_hidden()
                        expect(page.locator('.detail-pic img').first).to_be_hidden()
                        page.emulate_media(media='screen')
                        page.click('#magnify')
                        expect(page.locator('#large')).to_have_class('wide')
                        page.click('#unzoom')
                        page.click('#close')
                        page.click('[data-add=P1]')
                        page.click('#basket')
                        expect(page.locator('#content .cart-row .delivery-info dd')).to_have_text(fees)
                        page.click('#kakao')
                        self.assertIn(prices[grades[-1]],page.evaluate('window.shared'))
                        self.assertNotRegex(page.evaluate('window.shared'),r'[SAB] 단가|단가\s+[SAB]')
                        self.assertNotRegex(page.locator('#panel').inner_text(),r'[SAB] 단가|단가\s+[SAB]')
                        for other in set(prices)-set(grades):
                            self.assertNotIn(prices[other],page.evaluate('window.shared'))
                        page.click('#email')
                        expect(page.locator('#reply')).to_be_visible()
                        self.assertTrue(page.evaluate("document.querySelector('#panel').scrollWidth<=document.querySelector('#panel').clientWidth"))
                        page.click('#close')
                        page.click('#lock')
                        expect(page.locator('#grade')).to_be_empty()
                self.assertFalse(errors,errors)
                page.close()
            browser.close()

    def test_shipping_display_distinguishes_missing_fees_zero_and_blocked(self):
        p=dict(individual=0,carton=0,qty=12)
        self.assertEqual(ec.shipping(p,{}),dict(single=0,carton=0,pack=12,bundle=None,singleBlocked=False))
        p.update(individualBlocked=True,cartonFallback=True,qty=0)
        self.assertEqual(ec.shipping(p,{}),dict(single=None,carton=None,pack=None,bundle=None,singleBlocked=True))
        self.assertIsNone(ec.shipping(dict(qty=1.5),{})['pack'])

    def test_no_invented_carton_or_unknown_totals(self):
        p=dict(code='X',name='상품',carton=3000,individual=3000,cartonFallback=True,qty=1)
        row=ec.public_product(p,'S',{}, {})
        self.assertIsNone(row['prices']['1'])
        self.assertEqual(ec.safe_text('섬유유연시트 45매입\n매입가 1000원'),'섬유유연시트 45매입')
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
