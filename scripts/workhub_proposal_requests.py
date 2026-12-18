"""Extract editable request terms and recommend current Workhub catalog products."""
from fractions import Fraction
import math
import re
import unicodedata

import workhub_product_search as catalog
from workhub_product_search_export import DELIVERY_LABEL, clean_text, margin_percent, number, price_factor, reference_quote

AMOUNT = r'\d[\d,]*(?:\.\d+)?(?:\s*[만천백]\s*(?:\d[\d,]*(?:\.\d+)?)?)*'
RANGE = re.compile(rf'({AMOUNT})\s*원?\s*[~∼〜–—-]\s*({AMOUNT})\s*원?')
FLOOR = re.compile(rf'(?:인터넷|온라인)?\s*최저\s*가\s*[:：]?\s*({AMOUNT})\s*원?\s*(이상|이하|미만|초과)?')
GROUPS = (
    ('주방가전', r'주방\s*가전', r'에어프라이|전기밥솥|전기그릴|전기포트|전기주전자|믹서|블렌더|전기오븐|커피머신|찜기|두유제조'),
    ('생활가전', r'생활\s*(?:[/·]\s*주방\s*)?가전|소형\s*가전', r'청소기|가습기|드라이어|드라이기|마사지|안마기|공기청정|온풍기|전기요|탄소매트|스팀다리미'),
    ('주방용품', r'주방\s*용품|조리도구', r'냄비|프라이팬|후라이팬|밀폐용기|텀블러|도마|식기|압력솥'),
    ('생활용품', r'생활\s*용품|욕실', r'수건|타월|이불|세제|치약|샤워기|침구'),
    ('정육', r'정육|한우|한돈|고기|식품', r'한우|정육|갈비|한돈|미트스테이션'),
    ('농수산·과일', r'과일|농수산|수산|농산|식품', r'굴비|멸치|곶감|사과|한라봉|전복|견과|김세트|과일|젓갈'),
    ('가공식품', r'식품|먹거리|가공', r'식품|참치|가온애|식용유|사조|햄세트|올리브유|홍삼|벌꿀'),
    ('화장품', r'화장품|뷰티', r'화장품|스킨케어|선크림|마스크팩|앰플'),
)
SOLD = re.compile(r'품절|단종|판매\s*중지')


def amount(text):
    units = {'만': 10000, '천': 1000, '백': 100, '': 1}
    parts = re.findall(r'(\d+(?:\.\d+)?)([만천백]?)', re.sub(r'[\s,원]', '', text))
    return int(sum(Fraction(value) * units[unit] for value, unit in parts))


def parse_mail(text):
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 20000:
        raise ValueError('업체 요청 메일을 20,000자 이내로 입력해 주세요.')
    text = unicodedata.normalize('NFKC', text).replace('\r', '').replace('**', '').replace('\\', '')
    def field(pattern):
        match = re.search(rf'^\s*(?:※|[-•]|[0-9]+[.)])?[ \t]*(?:{pattern})[ \t]*:[ \t]*([^\n]+)', text, re.M | re.I)
        return match[1].strip() if match else ''

    greeting = re.search(r'안녕하십니까[?!. \t]+([^\n,!]+?)\s+[가-힣]{2,4}\s*입니다', text)
    shipping_line = field(r'배송\s*(?:방법|방식|조건)')
    if not shipping_line:
        shipping_line = next((line for line in text.splitlines() if re.search(r'(?:개별|카톤|카돈|박스\s*단위).{0,12}배송', line)), '')
    if re.search(r'배송비\s*(?:별도|제외)', shipping_line):
        delivery = '제외'
    elif '개별' in shipping_line and not re.search(r'카톤|카돈|일괄|박스', shipping_line):
        delivery = '개별'
    elif '개별' not in shipping_line and re.search(r'카톤|카돈|일괄|박스', shipping_line):
        delivery = '카톤'
    else:
        delivery = ''
    vat = '별도' if re.search(r'(?:VAT|부가세)\s*(?:별도|제외)', text, re.I) else '포함' if re.search(
        r'(?:VAT|부가세)[^\n]{0,50}포함|포함[^\n]{0,12}(?:VAT|부가세)', text, re.I) else ''
    tiers = []
    for line in re.sub(r'(\d+\s*구간)', r'\n\1', text).splitlines():
        band = RANGE.search(line)
        if not band or not re.search(r'구간|매입가|공급가|가격대?|예산|단가|원', line):
            continue
        low, high = map(amount, band.groups())
        if re.fullmatch(r'[\d.]+\s*만', band[2]) and low < 100 and '원' not in band[0].split(band[2])[0]:
            low = amount(band[1] + '만')
        if not 0 <= low <= high <= 10_000_000_000:
            continue
        floor = FLOOR.search(line[band.end():])
        tiers.append({'low': low, 'high': high, 'floor': amount(floor[1]) if floor and floor[2] not in ('이하', '미만') else None})
        if len(tiers) == 12:
            break
    exception = re.search(r'(\d{1,2})\s*%\s*(?:범위(?:\s*내|에서)?)?\s*(?:까지\s*)?초과\s*가능', text)
    proposal_limit = re.search(r'(?:업체(?:별|당|명)?[^.\n]{0,28})?(\d{1,2})\s*개\s*이(?:내|네)\s*품목\s*제안', text)
    operation_limit = re.search(r'(?:운영\s*(?:상품|품목)\s*|총\s*)(\d{1,3})\s*개\s*(?:이내|이하)', text)
    limit = int(proposal_limit[1]) if proposal_limit else int(operation_limit[1]) if operation_limit else 20
    reply = field(r'회신\s*(?:메일|이메일)|답장\s*주소')
    email = re.search(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}', reply)
    return {
        'agency': field(r'요청\s*(?:업체|사)|대행사') or (greeting[1].strip() if greeting else ''),
        'client': field(r'고객\s*사(?:\s*명)?|고객명'),
        'event': field(r'행\s*사\s*명|건명|제안서명'),
        'deadline': field(r'회신\s*(?:기한|마감)|제출\s*(?:기한|마감)'),
        'replyTo': email[0] if email else '',
        'quantity': field(r'(?:예상\s*)?수량|대상\s*인원'),
        'due': field(r'(?:예상\s*)?납기(?:\s*일|\s*일정)?|배송\s*(?:일정|완료일)'),
        'preferences': field(r'선호\s*(?:상품|품목)|요청\s*품목'),
        'notes': field(r'특이\s*사항|비고'),
        'delivery': delivery, 'vat': vat, 'tier': 15, 'maxItems': max(1, min(60, limit)),
        'exception': int(exception[1]) if exception else 0, 'tiers': tiers, 'supplier': '',
    }


def integer(value, low, high):
    if type(value) is not int or not low <= value <= high:
        raise ValueError('가격 구간, 수량 및 적용 조건을 확인해 주세요.')
    return value


def terms(payload):
    if not isinstance(payload, dict):
        raise ValueError('요청 조건을 확인해 주세요.')
    delivery, vat = payload.get('delivery'), payload.get('vat')
    if delivery not in tuple(DELIVERY_LABEL) or vat not in ('포함', '별도'):
        raise ValueError('배송 방식과 부가세 기준을 확인해 주세요.')
    result = {key: clean_text(payload.get(key), 500) for key in (
        'agency', 'client', 'event', 'deadline', 'replyTo', 'quantity', 'due', 'preferences', 'notes', 'supplier')}
    basis = payload.get('marginBasis', 'cost')
    result.update(delivery=delivery, vat=vat, tier=margin_percent(payload.get('tier'), basis), marginBasis=basis,
                  maxItems=integer(payload.get('maxItems'), 1, 60), exception=integer(payload.get('exception'), 0, 30))
    bands = payload.get('tiers')
    if not isinstance(bands, list) or not 1 <= len(bands) <= 12:
        raise ValueError('제안 가격 구간을 하나 이상 확인해 주세요.')
    result['tiers'] = []
    for band in bands:
        if not isinstance(band, dict):
            raise ValueError('제안 가격 구간을 확인해 주세요.')
        low = integer(band.get('low'), 0, 10_000_000_000)
        high = integer(band.get('high'), low, 10_000_000_000)
        floor = band.get('floor')
        result['tiers'].append(dict(low=low, high=high, floor=None if floor is None else integer(floor, 1, 10_000_000_000)))
    return result


def prices(item, request):
    """Return delivery-inclusive VAT amount and the corresponding pre-tax amount."""
    if item.get('priceBlocked') or (request['delivery'] == '개별' and item.get('individualBlocked')):
        return None
    quote = reference_quote(item, request['tier'], request.get('marginBasis', 'cost')) or {}
    reference = quote.get('amount')
    raw = reference if reference is not None else (
        (item.get('importCost') or {}).get('unit') if item.get('ex') else item.get('purchaseCost'))
    mode = request['delivery']
    fee = item.get('carton') if mode == '카톤' else item.get('individual') if mode == '개별' else 0
    qty = item.get('qty') if mode == '카톤' and fee != 0 else 1
    if not all(map(number, (raw, fee, qty))) or raw <= 0 or fee < 0 or qty <= 0:
        return None
    basis = str(item.get('costBasis') or '')
    exempt = '면세' in basis
    raw_gross = Fraction(str(raw)) * (Fraction(11, 10) if '별도' in basis and not exempt and reference is None else 1)
    tier = request['tier']
    margin_basis = request.get('marginBasis', 'cost')
    freight = Fraction(str(fee)) / Fraction(str(qty))
    if margin_basis == 'sale':
        # Match the catalog's per-unit rounding, including fractional carton freight.
        goods = raw_gross * price_factor(tier, reference is not None, margin_basis)
        gross = math.ceil((goods + freight) / 100) * 100
    elif reference is not None and tier == 15:
        gross = math.ceil(raw_gross + freight)
    else:
        goods = math.ceil(raw_gross * price_factor(tier, reference is not None) / 100) * 100
        gross = math.ceil(goods + freight)
    return gross, gross if exempt else math.floor(Fraction(gross * 10, 11) + Fraction(1, 2))


def band_for(value, request):
    for index, band in enumerate(request['tiers']):
        if band['low'] <= value <= band['high']:
            return index, False
    for index, band in enumerate(request['tiers']):
        if band['high'] < value <= band['high'] * (100 + request['exception']) // 100:
            return index, True
    return None


def candidate(item, request):
    name = item['name']
    sale = item.get('saleState') or ''
    if SOLD.search(sale) or re.match(r'^\[(?:일시\s*)?(?:품절|단종)\]', name) or item.get('receiptState') == '미입고':
        return None
    supplier_query = catalog.cost_key(request['supplier'])
    if supplier_query and not any(supplier_query in catalog.cost_key(value)
                                  for value in (item.get('purchaseSupplier'), item.get('company'))):
        return None
    amounts = prices(item, request)
    if amounts is None:
        return None
    price = amounts[0] if request['vat'] == '포함' else amounts[1]
    match = band_for(price, request)
    if match is None:
        return None
    target, exceptional = match
    categories = item.get('category') or []
    category = ' '.join(categories) if isinstance(categories, list) else str(categories)
    group = next((label for label, rule, match_name in GROUPS
                  if re.search(rule, category) or re.search(match_name, name)), category or '기타')
    stock = item.get('stockQty')
    stock = stock if type(stock) is int and stock > 0 else None
    alerts = [f'자료상 {stock:,}개 · 가용 수량 확인' if stock else '재고 수량 확인 필요']
    if request['due']:
        alerts.append('납기 확인 필요')
    restriction = clean_text(item.get('restriction'), 350)
    if restriction or re.search(r'특판|온라인\s*판매\s*금지', str(item.get('sourceNote') or '')):
        alerts.append('특판 진행 여부 확인')
    photo = item.get('photo') or ''
    return dict(code=item['code'], name=name, model=clean_text(item.get('model'), 100),
                supplier=item.get('purchaseSupplier') or '', brand=clean_text(item.get('brand'), 100), category=group,
                photo=photo if catalog.IMAGE_ROUTE.fullmatch(photo) else '',
                price=price, gross=amounts[0], net=amounts[1], band=target, exceptional=exceptional,
                stock=stock, alerts=alerts, restriction=restriction,
                tax='면세' if '면세' in str(item.get('costBasis') or '') else '과세',
                floor=request['tiers'][target]['floor'])


def recommend(config, db_path, request):
    products = catalog.items(config, db_path)
    suppliers = sorted({item['purchaseSupplier'] for item in products if item.get('purchaseSupplier')}, key=str.casefold)
    wanted = {label for label, rule, _ in GROUPS if re.search(rule, request['preferences'])}
    winter = bool(re.search(r'설선물|설날|설\s*명절|겨울', request['event']))
    groups = [[] for _ in request['tiers']]
    for item in products:
        row = candidate(item, request)
        if row:
            group = row['category']
            priority = (row['exceptional'], bool(wanted) and group not in wanted,
                        winter and bool(re.search(r'여름|선풍기|서큘레이터|냉감', row['name'])),
                        bool(row['restriction']), row['stock'] is None, item.get('saleState') != '판매중',
                        row['price'], row['code'])
            groups[row['band']].append((priority, row))
    return {'suppliers': suppliers, 'groups': [
        {'total': len(group), 'items': [row for _, row in sorted(group, key=lambda entry: entry[0])[:60]]}
        for group in groups]}
