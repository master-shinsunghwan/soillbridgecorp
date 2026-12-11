"""Build outward-facing proposal rows from the current Workhub catalog."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from functools import partial
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from io import BytesIO
import math
import re
from time import monotonic
from urllib.parse import quote, urlsplit
import warnings

from PIL import Image, ImageOps
import workhub_product_search as catalog

FACTS_NAME = 'product_search_proposal_facts.sqlite'
FORMATS = {
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
DELIVERY_LABEL = {'제외': '배송비 별도', '개별': '개별배송 포함', '카톤': '카톤배송 포함'}
MAIN_IMAGE_HOSTS = frozenset({
    'ai.esmplus.com', 'gi.esmplus.com', 'img.ofgod.com', 'store.img11.co.kr',
    'shop-phinf.pstatic.net', 'img.namutechscm.com', 'img.cowinsmall.com',
    'twolcmall.com', 'www.twolcmall.com', 'twolc0317.cafe24.com',
    'doctorcia.cafe24.com', 'www.gaonfood.com', 'sdclight2022.speedgabia.com',
    'lliche.godohosting.com', 'insele.godohosting.com', 'www.innoview.co.kr',
    'innoview.co.kr', 'rodky125.diskn.com', 'cowins.linuxtest.net',
})
MAIN_IMAGE_MAX_BYTES = 8 * 1024 * 1024


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def unit_supply(item, tier, delivery):
    quote = item.get('soilbridgeQuote')
    if quote is not None:
        base = quote.get('amount')
    elif item.get('priceBlocked'):
        return None
    elif item.get('ex'):
        base = (item.get('importCost') or {}).get('unit')
    else:
        base = item.get('purchaseCost')
    if not number(base) or (delivery == '개별' and item.get('individualBlocked')):
        return None
    fee = item.get('carton') if delivery == '카톤' else item.get('individual') if delivery == '개별' else 0
    qty = item.get('qty') if delivery == '카톤' and fee != 0 else 1
    if not number(fee) or not number(qty) or qty <= 0:
        return None
    if quote is not None and tier == 15 and fee == 0:
        return base
    subtotal = Fraction(str(base)) * (100 + tier) / (115 if quote is not None else 100)
    freight = Fraction(str(fee)) / Fraction(str(qty))
    return math.ceil((subtotal + freight) / 100) * 100


def clean_text(value, limit=4000):
    return re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', str(value or '').replace('_x000B_', '\n')).strip()[:limit]


def public_link(values):
    for value in values or ():
        if not isinstance(value, str) or not 0 < len(value) <= 600 or re.search(r'\s', value):
            continue
        try:
            url = urlsplit(value)
            if url.scheme == 'https' and url.hostname and not url.username and not url.password:
                return value
        except ValueError:
            continue
    return ''


def load_facts(config, codes):
    path = config / FACTS_NAME
    if not path.is_file():
        return {}
    fields = ('manufacturer', 'origin', 'composition', 'description')
    with catalog.open_readonly(path) as db:
        query = 'SELECT code, manufacturer, origin, composition, description FROM facts WHERE code IN ({})'
        slots = ','.join('?' for _ in codes)
        return {code: dict(zip(fields, values)) for code, *values in db.execute(query.format(slots), codes)}


def _download_main_image(source):
    try:
        url = urlsplit(source)
        connections = {'https': (HTTPSConnection, 443), 'http': (HTTPConnection, 80)}
        if url.scheme not in connections or url.hostname not in MAIN_IMAGE_HOSTS or url.username or url.password:
            return None
        connection, port = connections[url.scheme]
        if url.port not in (None, port):
            return None
        path = quote(url.path or '/', safe="/%:@!$&'()*+,;=")
        if url.query:
            path += '?' + quote(url.query, safe="/%:@!$&'()*+,;=?")
        deadline = monotonic() + 5
        # Connect only to catalog image hosts and never follow redirects.
        with closing(connection(url.hostname, port, timeout=3)) as client:
            client.request('GET', path, headers={'Accept': 'image/*'})
            with client.getresponse() as response:
                content_type = response.getheader('Content-Type', '').split(';', 1)[0].lower()
                if response.status != 200 or not (content_type.startswith('image/') or content_type in ('', 'application/octet-stream')):
                    return None
                data = bytearray()
                while len(data) <= MAIN_IMAGE_MAX_BYTES and monotonic() < deadline:
                    chunk = response.read1(min(65536, MAIN_IMAGE_MAX_BYTES + 1 - len(data)))
                    if not chunk:
                        return bytes(data)
                    data.extend(chunk)
    except (HTTPException, OSError, ValueError):
        return None
    return None


def proposal_image(config, db_path, item, *, prefer_main=False):
    main = item.get('mainFiles') or []
    gallery = [photo.get('src') for photo in item.get('gallery', [])]
    sources = [*main, *gallery] if prefer_main else [*gallery, *main]
    sources.append(item.get('photo'))
    remote_main = set(main) if prefer_main else set()
    for source in dict.fromkeys(s for s in sources if isinstance(s, str)):
        path = source.removesuffix('/thumb')
        raw = None
        if catalog.IMAGE_ROUTE.fullmatch(path):
            asset = catalog.image(config, db_path, path)
            raw = asset[1] if asset else None
        elif source in remote_main:
            raw = _download_main_image(source)
        if not raw:
            continue
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', Image.DecompressionBombWarning)
                with Image.open(BytesIO(raw)) as image:
                    if image.width * image.height > 40_000_000:
                        continue
                    picture = ImageOps.exif_transpose(image)
                    picture.thumbnail((1400, 1400), Image.Resampling.LANCZOS)
                    rgba = picture.convert('RGBA')
                    backdrop = Image.new('RGB', rgba.size, 'white')
                    backdrop.paste(rgba, mask=rgba.getchannel('A'))
                    output = BytesIO()
                    backdrop.save(output, format='JPEG', quality=88, optimize=True)
                    return output.getvalue()
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            continue
    return None


def shipping_description(item, delivery, supply):
    basis = DELIVERY_LABEL[delivery]
    if delivery == '개별' and item.get('individualBlocked'):
        return '개별배송 불가'
    if supply is not None and delivery != '제외':
        return basis
    single = item.get('individual')
    carton = item.get('carton')
    details = []
    if number(single) and not item.get('individualBlocked'):
        details.append(f'개별 {single:,}원/건')
    if number(carton):
        details.append(f'카톤 {carton:,}원/박스')
    if delivery == '제외' and details:
        return '배송비 별도 · ' + ' / '.join(details)
    return basis if delivery == '제외' else '배송비 확인 필요'


def selected_rows(config, db_path, payload, *, prefer_main_image=False):
    if not isinstance(payload, dict):
        raise ValueError('상품 선택 정보를 확인해 주세요.')
    codes, tier, delivery = payload.get('codes'), payload.get('tier'), payload.get('delivery')
    valid_codes = isinstance(codes, list) and codes and all(isinstance(code, str) and 0 < len(code) <= 40 for code in codes)
    if not valid_codes or len(set(codes)) != len(codes):
        raise ValueError('다운로드할 상품을 선택해 주세요.')
    if type(tier) is not int or tier not in {10, 15, 20} or not isinstance(delivery, str) or delivery not in DELIVERY_LABEL:
        raise ValueError('적용 구간과 배송 방식을 확인해 주세요.')
    wanted = set(codes)
    items = {item['code']: item for item in catalog.items(config, db_path) if item['code'] in wanted}
    if len(items) != len(codes):
        raise ValueError('상품 목록이 변경되었습니다. 새로고침 후 상품을 다시 선택해 주세요.')
    additional = load_facts(config, codes)
    rows = []
    for code in codes:
        item = items[code]
        facts = additional.get(code, {})
        supply = unit_supply(item, tier, delivery)
        tax_basis = str(item.get('costBasis') or '')
        if '면세' in tax_basis:
            tax = '면세'
        elif '부가세' in tax_basis or 'VAT' in tax_basis.upper():
            tax = '부가세 별도' if '별도' in tax_basis else '부가세 포함'
        elif item.get('ex') and (item.get('soilbridgeQuote') or {}).get('amount') is not None:
            tax = '부가세 포함'
        else:
            tax = '부가세 확인 필요'
        shipping = shipping_description(item, delivery, supply)
        sale = item.get('saleState')
        note = '\n'.join(filter(None, [sale if sale in {'품절', '단종'} else '',
                                       clean_text((item.get('soilbridgeQuote') or {}).get('note'), 250) if supply is not None else '']))
        row = {field: clean_text(item.get(field) or facts.get(field), 400 if field in {'manufacturer','origin'} else 4000)
               for field in ('manufacturer','origin','composition','description')}
        row.update(name=clean_text(re.sub(r'^\[(?:품절|단종)\]\s*', '', item['name']), 500),
                   model=clean_text(item.get('model'), 400), brand=clean_text(item.get('brand'), 200),
                   code=code, supply_price=supply, price_basis=shipping, shipping=shipping,
                   pack_qty=item.get('qty'), tax=tax, notes=note,
                   main_link=public_link(item.get('mainFiles')), detail_link=public_link(item.get('detailFiles')))
        rows.append(row)
    get_image = partial(proposal_image, config, db_path, prefer_main=prefer_main_image)
    ordered_items = [items[code] for code in codes]
    if prefer_main_image and len(rows) > 1:
        with ThreadPoolExecutor(max_workers=min(8, len(rows))) as workers:
            for row, image in zip(rows, workers.map(get_image, ordered_items)):
                row['image'] = image
    else:
        for row, item in zip(rows, ordered_items):
            row['image'] = get_image(item)
    return rows


def generate(config, db_path, payload, extension):
    if extension == 'xlsx':
        from workhub_product_search_xlsx import BANNER_NAME, build_xlsx
        rows = selected_rows(config, db_path, payload)
        data = build_xlsx(rows, banner_path=config / BANNER_NAME)
    elif extension == 'pptx':
        from workhub_product_search_pptx import build_pptx
        rows = selected_rows(config, db_path, payload, prefer_main_image=True)
        data = build_pptx(rows)
    else:
        raise ValueError('다운로드 형식을 확인해 주세요.')
    day = datetime.now(timezone(timedelta(hours=9))).strftime('%Y%m%d')
    return data, f'소일브릿지_상품제안서_{day}.{extension}'
