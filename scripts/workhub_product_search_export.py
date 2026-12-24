"""Build customer proposals and explicitly requested internal supplier lists."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from functools import partial
from io import BytesIO
import json
import math
from time import monotonic
from zipfile import BadZipFile, ZipFile
import re
from urllib.parse import urlsplit
import warnings

from PIL import Image, ImageOps
import workhub_product_search as catalog

FACTS_NAME = 'product_search_proposal_facts.sqlite'
FORMATS = {
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
DELIVERY_LABEL = {'제외': '배송비 별도', '개별': '개별배송 포함', '카톤': '카톤배송 포함'}


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def margin_percent(value, basis='cost'):
    """Validate the JSON percentage shared by search and request exports."""
    if basis not in ('cost', 'sale'):
        raise ValueError('마진율 계산 기준을 확인해 주세요.')
    if (type(value) not in (int, float) or not 0 <= value <= 100
            or (Fraction(str(value)) * 100).denominator != 1):
        raise ValueError('마진율은 0~100% 범위에서 소수점 둘째 자리까지 입력해 주세요.')
    if basis == 'sale' and value >= 100:
        raise ValueError('판매가 기준 마진율은 0~99.99%까지 입력해 주세요.')
    return int(value) if value == int(value) else value


def price_factor(tier, anchored, basis='cost'):
    # The published A quote already includes a 15% markup.
    percent = Fraction(str(tier))
    cost = Fraction(100, 115) if anchored else 1
    if basis == 'sale':
        return cost * 100 / (100 - percent)
    return cost * (100 + percent) / 100


def reference_quote(item, tier, basis):
    # Regular A prices start at purchase cost. Exclusive quotes already include A.
    if (basis == 'cost' and tier == 15 and not item.get('ex')
            and not item.get('priceBlocked') and number(item.get('purchaseCost'))):
        return None
    return item.get('soilbridgeQuote')


def unit_supply(item, tier, delivery, basis='cost'):
    quote = reference_quote(item, tier, basis)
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
    if quote is not None and basis == 'cost' and tier == 15 and fee == 0:
        return base
    subtotal = Fraction(str(base)) * price_factor(tier, quote is not None, basis)
    if quote is None and basis == 'cost' and tier == 15:
        subtotal = math.ceil(subtotal / 100) * 100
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


def _query_codes(db, query, codes):
    # A supplier can have more rows than SQLite's portable parameter limit.
    for start in range(0, len(codes), 500):
        batch = codes[start:start + 500]
        yield from db.execute(query.format(','.join('?' for _ in batch)), batch)


def load_facts(config, codes):
    path = config / FACTS_NAME
    if not path.is_file():
        return {}
    fields = ('manufacturer', 'origin', 'composition', 'description')
    with catalog.open_readonly(path) as db:
        query = 'SELECT code, manufacturer, origin, composition, description FROM facts WHERE code IN ({})'
        return {code: dict(zip(fields, values)) for code, *values in _query_codes(db, query, codes)}


def _photos(config, db_path, item, *, for_ppt=False):
    """Keep the original lead image and collect up to two distinct alternatives."""
    exclusive = item.get('ex')
    main = [src for src in item.get('mainFiles') or [] if catalog.supported_image(src)]
    proposal_photo = item.get('pptImage') if for_ppt and exclusive else None
    gallery = [photo.get('src') for photo in item.get('gallery', [])]
    sources = [*main, proposal_photo, item.get('photo'), *gallery]
    remote_main = set(main)
    options = {'max_bytes': 32 * 1024 * 1024, 'timeout': 12, 'allow_redirects': True} if for_ppt else {}
    visited = set()
    pictures = []
    deadline = monotonic() + 14
    for source in dict.fromkeys(s for s in sources if isinstance(s, str)):
        path = source.removesuffix('/thumb')
        if path in visited:
            continue
        visited.add(path)
        raw = None
        if catalog.IMAGE_ROUTE.fullmatch(path):
            asset = catalog.image(config, db_path, path)
            raw = asset[1] if asset else None
        elif source in remote_main:
            if for_ppt:
                remaining = deadline - monotonic()
                if remaining < 1:
                    continue
                options['timeout'] = min(12, remaining)
            raw = catalog.download_remote_image(source, **options)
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
                    photo = output.getvalue()
                    if photo not in pictures:
                        pictures.append(photo)
                    if not for_ppt or len(pictures) == 3:
                        break
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            continue
    return pictures


def proposal_image(config, db_path, item, *, for_ppt=False):
    photos = _photos(config, db_path, item, for_ppt=for_ppt)
    return photos[0] if photos else None


def _presentation_materials(config, items, rows):
    """Optional approved copy and photos. A changed source always takes precedence."""
    for exclusive, filename in ((True, 'product_search_ppt_assets.zip'),
                                (False, 'product_search_ppt_general.zip')):
        path = config / filename
        if not path.is_file():
            continue
        try:
            with ZipFile(path) as assets:
                for row in rows:
                    code = row['code']
                    item = items[code]
                    if bool(item.get('ex')) != exclusive:
                        continue
                    if not re.fullmatch(r'EX-\d+' if exclusive else r'SB-\d+', code):
                        continue
                    try:
                        entry = json.loads(assets.read(f'{code}/product.json'))
                        if (item.get('revision') or 0) != entry.get('revision', 0):
                            continue
                        if any(row[key] != entry[key] for key in ('name', 'model', 'composition', 'description')):
                            continue
                        if entry['mainFiles'] != item.get('mainFiles', []) or entry['source'] != item.get('pptImage'):
                            continue
                        if not exclusive and any(entry[k] != item.get(k) for k in ('detailFiles', 'photo')):
                            continue
                        count = entry.get('count', 3)
                        if type(count) is not int or not 1 <= count <= 3:
                            continue
                        photos = [assets.read(f'{code}/{i}.jpg') for i in range(1, count+1)]
                        row.update(images=photos, image=photos[0], curated=entry['copy'])
                        for key in ('main_link', 'detail_link'):
                            if key in entry.get('omit_links', []):
                                row[key] = ''
                        if item.get('saleState') in (None, '', '미확인') and entry.get('status') == '일시품절':
                            row['sale'] = '일시품절'
                    except (BadZipFile, KeyError, ValueError, TypeError):
                        continue
        except (BadZipFile, OSError):
            continue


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


def _proposal_items(config, codes):
    """Look up approved workbook fields without exposing purchase details."""
    path = config / catalog.DATABASE_NAME
    if not path.is_file():
        return {}
    with catalog.open_readonly(path) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proposal_items'").fetchone():
            return {}
        query = 'SELECT code,data FROM proposal_items WHERE code IN ({})'
        return {code: json.loads(data) for code, data in _query_codes(db, query, codes)}


def _apply_ppt_terms(row, source, item):
    """Use the approved workbook terms only for the corresponding A quote."""
    if not row.get('curated') or not source or item.get('revision'):
        return
    if row['composition'] != source.get('spec') or row['description'] != source.get('features'):
        return
    if item.get('qty') == source.get('base_qty'):
        row['pack_qty'] = source.get('pack')
    terms = clean_text(source.get('shipping'))
    fees = []
    for label, amount in re.findall(r'(개별|합포·카톤)배송비\s*([\d,]+원)', terms):
        if label == '개별' and not item.get('individualBlocked'):
            fees.append(f'개별 {amount}/건')
        if label == '합포·카톤':
            fees.append(f'카톤 {amount}/박스')
    if fees:
        row['shipping'] = '배송비 별도 · ' + ' / '.join(fees)


def _selection(config, db_path, payload, *, for_ppt=False):
    if not isinstance(payload, dict):
        raise ValueError('상품 선택 정보를 확인해 주세요.')
    codes, tier, delivery = payload.get('codes'), payload.get('tier'), payload.get('delivery')
    valid_codes = isinstance(codes, list) and codes and all(isinstance(code, str) and 0 < len(code) <= 40 for code in codes)
    if not valid_codes or len(set(codes)) != len(codes):
        raise ValueError('다운로드할 상품을 선택해 주세요.')
    margin_percent(tier, payload.get('marginBasis', 'cost'))
    if not isinstance(delivery, str) or delivery not in DELIVERY_LABEL:
        raise ValueError('배송 방식을 확인해 주세요.')
    wanted = set(codes)
    by_supplier = any(field in payload for field in ('audience', 'supplier', 'scope'))
    deals = payload.get('negotiated', {})
    if not isinstance(deals, dict) or not set(deals).issubset(wanted) or (deals and by_supplier):
        raise ValueError('협의 단가는 선택한 상품의 제안서에만 적용할 수 있습니다.')
    for deal in deals.values():
        if (not isinstance(deal, dict) or set(deal) != {'amount', 'vat', 'delivery'}
                or type(deal['amount']) is not int or not 1 <= deal['amount'] <= 10_000_000_000
                or deal['delivery'] not in tuple(DELIVERY_LABEL) or deal['vat'] not in ('포함', '별도', '면세')):
            raise ValueError('협의 단가와 배송·부가세 조건을 확인해 주세요.')
    if by_supplier:
        supplier = payload.get('supplier')
        if (for_ppt or not isinstance(supplier, str) or not supplier.strip()
                or payload.get('audience') not in ('customer', 'internal')
                or payload.get('scope') not in ('all', 'filtered')):
            raise ValueError('매입 업체와 다운로드 범위, 파일 용도를 확인해 주세요.')
    source = catalog.items(config, db_path)
    if by_supplier:
        if supplier == '매입처 확인 필요':
            source = [dict(item, purchaseSupplier=supplier) for item in source
                      if item.get('purchaseSupplier') in (None, '', '매입처 미기재', supplier)]
        else:
            source = [item for item in source if item.get('purchaseSupplier') == supplier]
        if payload['scope'] == 'all' and {item['code'] for item in source} != wanted:
            raise ValueError('업체 상품 목록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.')
    items = {item['code']: item for item in source if item['code'] in wanted}
    if len(items) != len(codes):
        raise ValueError('상품 목록이 변경되었습니다. 새로고침 후 상품을 다시 선택해 주세요.')
    return items


def _supplier_photos(config, db_path, item):
    # Prefer a local main thumbnail when available. Fall back in the same order as the catalog.
    route = next(iter(catalog.main_sources(item)), '')
    if catalog.IMAGE_ROUTE.fullmatch(route):
        asset = catalog.image(config, db_path, route.removesuffix('/thumb') + '/thumb')
        if asset and asset[1]:
            try:
                with Image.open(BytesIO(asset[1])) as preview:
                    if preview.format in ('JPEG', 'PNG'):
                        preview.verify()
                        return [asset[1]]
            except (OSError, ValueError, SyntaxError):
                pass
    return _photos(config, db_path, item)


def selected_rows(config, db_path, payload, *, for_ppt=False):
    items = _selection(config, db_path, payload, for_ppt=for_ppt)
    codes, tier, delivery = payload['codes'], payload['tier'], payload['delivery']
    additional = load_facts(config, codes)
    basis = payload.get('marginBasis', 'cost')
    deals = payload.get('negotiated', {})
    workbook_terms = delivery == '제외' and tier == 15 and basis == 'cost'
    approved = _proposal_items(config, codes) if not for_ppt or workbook_terms else {}
    rows = []
    for code in codes:
        item = items[code]
        facts = additional.get(code, {})
        deal = deals.get(code)
        method = deal['delivery'] if deal else delivery
        supply = unit_supply(item, tier, method, basis)
        tax_basis = str(item.get('costBasis') or '')
        if '면세' in tax_basis:
            tax = '면세'
        elif '부가세' in tax_basis or 'VAT' in tax_basis.upper():
            tax = '부가세 별도' if '별도' in tax_basis else '부가세 포함'
        elif item.get('ex') and (item.get('soilbridgeQuote') or {}).get('amount') is not None:
            tax = '부가세 포함'
        else:
            tax = '부가세 확인 필요'
        if deal:
            if (supply is None or tax == '부가세 확인 필요'
                    or (tax == '면세') != (deal['vat'] == '면세')):
                raise ValueError(f'{code}의 협의 단가 적용 전 원가·배송비·과세 구분을 확인해 주세요.')
            supply = deal['amount']
            tax = '면세' if deal['vat'] == '면세' else '부가세 ' + deal['vat']
        # The single-piece carton fallback is for price calculation only.
        freight = item
        if method == '제외' and item.get('cartonFallback'):
            freight = dict(item, carton=None)
        shipping = shipping_description(freight, method, supply)
        sale = item.get('saleState')
        note = '\n'.join(filter(None, [sale if sale in {'품절', '일시품절', '단종'} else '',
                                       clean_text((item.get('soilbridgeQuote') or {}).get('note'), 250) if supply is not None else '']))
        row = {field: clean_text(item.get(field) or facts.get(field), 400 if field in {'manufacturer','origin'} else 4000)
               for field in ('manufacturer','origin','composition','description')}
        row.update(name=clean_text(re.sub(r'^\[(?:품절|단종)\]\s*', '', item['name']), 500),
                   model=clean_text(item.get('model'), 400), brand=clean_text(item.get('brand'), 200),
                   code=code, supply_price=supply, price_basis=shipping, shipping=shipping,
                   pack_qty=item.get('qty'), tax=tax, notes=note,
                   main_link=public_link(item.get('mainOriginalFiles') or item.get('mainFiles')), detail_link=public_link(item.get('detailFiles')))
        if for_ppt:
            categories = item.get('category') or []
            if isinstance(categories, str):
                categories = [categories]
            category = ' · '.join(dict.fromkeys(clean_text(c, 60) for c in categories if c and c not in ('기타', '미분류')))
            row.update(exclusive=bool(item.get('ex')), category=category,
                       sale=sale if sale in {'품절', '일시품절', '일시 품절', '단종'} else '')
        if not for_ppt:
            source = approved.get(code)
            if source:
                row['sections'] = source['sections']
                row['approved_spec'] = source.get('spec')
                row['approved_features'] = source.get('features')
                # Only the shipping-excluded A quote uses the workbook's published
                # terms. Other selections keep their computed tier and freight.
                if workbook_terms and not deal:
                    row['approved_shipping'] = source.get('shipping')
                    if item.get('qty') == source.get('base_qty'):
                        row['pack_qty'] = source.get('pack') or row['pack_qty']
                    if source.get('unit_options') and supply is None:
                        row['supply_price'] = source['unit_options']
                    terms = source.get('terms')
                    if terms:
                        row['notes'] = '\n'.join(dict.fromkeys(filter(None, [note, terms])))
            # Only send public, verified links to the customer workbook.
            for field in ('main', 'detail', 'shared'):
                urls = item.get(field + 'Files') or []
                if field == 'main' and item.get('mainOriginalFiles'):
                    urls = item['mainOriginalFiles']
                verified = item.get('proposal' + field.title() + 'Files')
                if verified is not None:
                    urls = [url for url in verified if url in urls]
                row[field + '_links'] = [url for url in urls if public_link([url]) or (
                    verified is not None and isinstance(url, str) and url.startswith('http://'))]
                row[field + '_link'] = next(iter(row[field + '_links']), '')
        rows.append(row)
    if for_ppt:
        _presentation_materials(config, items, rows)
        for row in rows:
            item = items[row['code']]
            if item.get('ex') and item.get('mainFiles') and row.get('images'):
                # Keep the curated copy, but do not let an old slide lead override a registered main.
                first = proposal_image(config, db_path, item)
                if first:
                    row['images'] = [first, *(p for p in row['images'] if p != first)][:3]
                    row['image'] = first
        if workbook_terms:
            for row in rows:
                code = row['code']
                if code not in deals:
                    _apply_ppt_terms(row, approved.get(code), items[code])
    missing = [row for row in rows if 'images' not in row]
    if missing:
        if payload.get('audience') == 'customer':
            get_images = partial(_supplier_photos, config, db_path)
        else:
            get_images = partial(_photos, config, db_path, for_ppt=for_ppt)
        with ThreadPoolExecutor(max_workers=min(8, len(missing))) as workers:
            for row, photos in zip(missing, workers.map(get_images, [items[r['code']] for r in missing])):
                row['image'] = photos[0] if photos else None
                if for_ppt:
                    row['images'] = photos
    if payload.get('audience') == 'customer':
        # Reuse only verified presentation photos, never PPT wording or terms.
        missing_photos = [row for row in rows if not row['image']]
        if missing_photos:
            copies = [row.copy() for row in missing_photos]
            _presentation_materials(config, items, copies)
            for row, material in zip(missing_photos, copies):
                row['image'] = material['image']
    return rows


def generate(config, db_path, payload, extension):
    day = datetime.now(timezone(timedelta(hours=9))).strftime('%Y%m%d')
    if extension == 'xlsx' and isinstance(payload, dict) and payload.get('audience') == 'internal':
        from workhub_supplier_list import build_internal
        items = _selection(config, db_path, payload)
        tier, delivery = payload['tier'], payload['delivery']
        basis = payload.get('marginBasis')
        rows = [(items[code], unit_supply(items[code], tier, delivery, basis or 'cost')) for code in payload['codes']]
        data = build_internal(rows, tier, DELIVERY_LABEL[delivery], day, basis)
        supplier = re.sub(r'[\\/:*?"<>|]', '_', clean_text(payload['supplier'], 60))
        return data, f'내부관리용_매입가포함_{supplier}_{day}.xlsx'
    if extension == 'xlsx':
        from workhub_product_search_xlsx import build_xlsx
        rows = selected_rows(config, db_path, payload)
        data = build_xlsx(rows, banner_path=config / 'product_search_offer_banner.png')
        if payload.get('audience') == 'customer':
            # The supplier's identity must also stay out of the attachment name.
            return data, f'소일브릿지_거래처용_상품제안서_{len(rows)}개_{day}.xlsx'
    elif extension == 'pptx':
        from workhub_product_search_pptx import build_pptx
        rows = selected_rows(config, db_path, payload, for_ppt=True)
        data = build_pptx(rows)
    else:
        raise ValueError('다운로드 형식을 확인해 주세요.')
    return data, f'소일브릿지_상품제안서_{day}.{extension}'
