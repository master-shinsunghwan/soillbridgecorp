"""Product changes layered on supplier source records."""
import base64
import binascii
import json
import sqlite3
from contextlib import closing
from datetime import date
from fractions import Fraction
from io import BytesIO
from pathlib import Path

from PIL import Image,ImageOps

SALES=('미확인','판매중','품절','단종')
RECEIPTS=('미확인','미입고','입고 예정','입고 완료')
MAX_IMAGE=16*1024*1024

class EditConflict(Exception):
    pass

def validated(fields):
    if not isinstance(fields,dict) or set(fields)-{'unit','qty','sale','receipt','receiptDate','category'}:
        raise ValueError('수정 항목을 확인해 주세요.')
    for k,lo in [('unit',0),('qty',1)]:
        if k in fields and (type(fields[k]) is not int or not lo<=fields[k]<=10**9):
            raise ValueError('단가는 0 이상의 정수, 입수량은 1 이상의 정수로 입력해 주세요.')
    if 'sale' in fields and fields['sale'] not in SALES:raise ValueError('판매 상태를 확인해 주세요.')
    if 'receipt' in fields and fields['receipt'] not in RECEIPTS:raise ValueError('입고 상태를 확인해 주세요.')
    if 'receiptDate' in fields and fields['receiptDate']!='':
        try:
            if date.fromisoformat(fields['receiptDate']).isoformat()!=fields['receiptDate']:raise ValueError()
        except (ValueError,TypeError):raise ValueError('입고일을 확인해 주세요.') from None
    if 'category' in fields:
        category = fields['category']
        if not isinstance(category, list) or len(category) != 2 or not all(
            isinstance(name, str) and name.strip() and len(name) <= 80 for name in category
        ):
            raise ValueError('상품 분류를 확인해 주세요.')
    return fields.copy()

def image_payload(text):
    if not isinstance(text,str):raise ValueError('이미지 파일을 확인해 주세요.')
    try:raw=base64.b64decode(text,validate=True)
    except (ValueError,binascii.Error):raise ValueError('올바른 이미지 파일을 선택해 주세요.') from None
    if not 0<len(raw)<=MAX_IMAGE:raise ValueError('이미지는 파일당 16MB까지 저장할 수 있습니다.')
    try:
        with Image.open(BytesIO(raw)) as im:
            if im.format not in ('JPEG','PNG','WEBP') or im.width*im.height>40_000_000:raise ValueError()
            mime=Image.MIME[im.format];im.verify()
        with Image.open(BytesIO(raw)) as im:
            im.thumbnail((112,90));small=ImageOps.exif_transpose(im).convert('RGBA')
            thumb=Image.new('RGB',small.size,'white');thumb.paste(small,mask=small.getchannel('A'))
            out=BytesIO();thumb.save(out,'JPEG',quality=84)
    except (OSError,SyntaxError,ValueError,Image.DecompressionBombError):
        raise ValueError('JPG, PNG, WebP 형식의 정상 이미지(4천만 픽셀 이하)를 선택해 주세요.') from None
    return mime,raw,out.getvalue()

def recompute(p):
    result={}
    for m in (10,15,20):
        row=[]
        for mode in ('제외','개별','카톤'):
            fee=0 if mode=='제외' else p['individual'] if mode=='개별' else p['carton']
            qty=p['qty'] if mode=='카톤' else 1
            if mode=='카톤' and not qty and fee==0 and p['purchaseSupplier'] in ('(주)모젠','(주)코윈스리테일'):qty=1
            if p.get('priceBlocked') or p['base'] is None or fee is None or not qty or (mode=='개별' and p.get('individualBlocked')):
                row.append(None);continue
            if p['ex'] and mode=='제외' and m==15:row.append(p['base']);continue
            amount=Fraction(p['base']*(85 if p['ex'] else 100),100-m)+Fraction(fee,qty)
            row.append(int((amount+50)//100)*100)
        result[str(m)]=row
    return result

def effective(source,revision=0,values=None):
    v=values or {};p=dict(source)
    if 'category' in v:p['category']=v['category']
    p['revision']=revision
    text=source.get('stockLabel','')
    state=next((s for s in ('단종','품절') if s in text or source['name'].startswith('['+s+']')),None)
    p['saleState']=v.get('sale',source.get('saleState') or state or ('판매중' if '판매' in text else '미확인'))
    p['receiptState']=v.get('receipt',source.get('receiptState','미확인'));p['receiptDate']=v.get('receiptDate',source.get('receiptDate',''))
    if 'sale' in v:
        p['name']=p['name'].removeprefix('[품절]').removeprefix('[단종]').strip()
        p['stockLabel']=' · '.join(s for s in text.split(' · ') if s not in ('판매','판매중','품절','단종'))
    if 'unit' in v:
        p['base']=v['unit']
        if not p['ex']:p['purchaseCost']=v['unit']
        if p.get('individualBundle') is not None and p['individual'] is not None:p['individualBundle']=p['base']+p['individual']
        p['stockLabel']=' · '.join(s for s in p.get('stockLabel','').split(' · ') if s!='단가 문의')
    if 'qty' in v:
        p['qty']=v['qty']
        if p.get('canFallback') or source.get('cartonFallback') or (p['ex'] and source['carton'] is None):
            p['cartonFallback']=p['qty']==1 and p['individual'] is not None
            p['carton']=p['individual'] if p['cartonFallback'] else None
    if 'unit' in v or 'qty' in v:
        if source.get('sourceKind') and 'unit' not in v and source.get('prices') and all(x is None for x in next(iter(source['prices'].values()))):
            pass
        else:p['prices']=recompute(p)
    if 'mainImage' in v:
        url='/api/product-search/edited-image/'+str(v['mainImage'])
        p['photo']=url+'/thumb'
        p['mainFiles']=[url]
        p.pop('mainOriginalFiles', None)
        p['gallery']=[*source.get('gallery',[]),dict(label='변경한 메인 이미지',src=url)]
    if 'detailImage' in v:
        p['detailFiles']=['/api/product-search/edited-image/'+str(v['detailImage'])];p['detailSource']='직접 등록한 상세페이지'
    return p

class EditStore:
    def __init__(self,path):
        self.path=Path(path)
        with closing(sqlite3.connect(self.path, timeout=20)) as c:
            c.executescript('''
                CREATE TABLE IF NOT EXISTS product_search_revision (
                    item TEXT, rev INTEGER, fields TEXT NOT NULL,
                    saved_at TEXT DEFAULT CURRENT_TIMESTAMP, actor TEXT NOT NULL, PRIMARY KEY(item,rev));
                CREATE TABLE IF NOT EXISTS product_search_image (
                    id INTEGER PRIMARY KEY, mime TEXT NOT NULL, original BLOB NOT NULL, thumb BLOB NOT NULL);
            ''')

    def latest(self):
        with closing(sqlite3.connect(self.path, timeout=20)) as c:
            return {k:(r,json.loads(v)) for k,r,v in c.execute('''SELECT item,rev,fields FROM product_search_revision AS i
                    WHERE rev=(SELECT max(rev) FROM product_search_revision WHERE item=i.item)''')}

    def save(self,p,rev,patch,images,actor):
        if type(rev) is not int or rev<0:raise ValueError('저장 버전을 확인해 주세요.')
        patch=validated(patch)
        if not isinstance(images,dict) or set(images)-{'mainImage','detailImage'}:raise ValueError('이미지 항목을 확인해 주세요.')
        decoded={k:image_payload(v) for k,v in images.items()}
        if not patch and not decoded:raise ValueError('변경한 항목이 없습니다.')
        key=p['code']
        with closing(sqlite3.connect(self.path, timeout=20)) as c,c:
            c.execute('BEGIN IMMEDIATE')
            last=c.execute('SELECT rev,fields FROM product_search_revision WHERE item=? ORDER BY rev DESC LIMIT 1',(key,)).fetchone()
            if rev!=(last[0] if last else 0):raise EditConflict()
            current=json.loads(last[1]) if last else {}
            for k,image in decoded.items():
                patch[k]=c.execute('INSERT INTO product_search_image(mime,original,thumb) VALUES(?,?,?)',image).lastrowid
            current.update(patch)
            if current.get('receiptDate') and current.get('receipt') not in ('입고 예정','입고 완료'):
                raise ValueError('입고 예정일이나 입고일은 해당 입고 상태를 선택한 뒤 입력해 주세요.')
            updated=effective(p,rev+1,current)
            c.execute('INSERT INTO product_search_revision(item,rev,fields,actor) VALUES(?,?,?,?)',(key,rev+1,json.dumps(current,ensure_ascii=False),actor))
        return updated

    def image(self,ident,thumb):
        sql='SELECT thumb FROM product_search_image WHERE id=?' if thumb else 'SELECT mime,original FROM product_search_image WHERE id=?'
        with closing(sqlite3.connect(self.path, timeout=20)) as c:row=c.execute(sql,(ident,)).fetchone()
        return ('image/jpeg',row[0]) if thumb and row else row
