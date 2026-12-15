"""Save reusable XLSX templates and fill them from server-validated selections."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from copy import copy
from datetime import datetime, timedelta, timezone
from functools import partial
import hashlib
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import sqlite3
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.cell.cell import MergedCell
from openpyxl.drawing.image import Image
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.formula.translate import Translator
from openpyxl.utils import column_index_from_string, get_column_letter

import workhub_product_search as catalog
from workhub_product_search_details import FEATURE_TITLE, SPEC_TITLE, proposal_detail_sections
from workhub_product_search_export import DELIVERY_LABEL, clean_text, load_facts, proposal_image
from workhub_proposal_requests import candidate, integer, terms

HTML = Path(__file__).resolve().parents[1] / 'static' / 'proposal-request' / 'index.html'
LIMIT = 16 * 1024 * 1024
XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
FIELDS = {
    'number': ('순번', '번호', 'no'), 'category': ('카테고리', '상품분류', '분류'),
    'image': ('상품이미지', '대표이미지', '상품사진', '제품이미지', '이미지'),
    'name': ('상품명', '제품명', '제출품명', '품명'), 'model': ('모델명', '제품코드', '모델'),
    'code': ('상품코드', 'sku'), 'brand': ('브랜드', '브랜드명'),
    'composition': ('구성·규격', '상품구성', '구성', '구성및상세스펙', '상세규격'),
    'description': ('상품설명', '제품상세내용', '특장점'),
    'manufacturer': ('제조사', '제조원'), 'origin': ('원산지', '제조국'),
    'retail': ('소비자가', '소비자가vat포함', '권장소비자가'),
    'price': ('협력사공급가', '공급가', '제안공급가'), 'gross': ('공급가vat포함', '부가세포함공급가'),
    'net': ('공급가vat별도', '부가세별도공급가'), 'tax': ('세금기준', '면과세'),
    'online': ('인터넷최저가', '인터넷최저가배송비포함', '온라인최저가', '네이버최저가'),
    'url': ('인터넷최저가url', '최저가링크', '온라인최저가url'),
    'discount': ('인터넷최저가대비할인율',), 'stock': ('최대운영수량', '재고수량', '가용재고'),
    'note': ('비고', '특이사항'), 'delivery': ('배송방식', '배송방법', '배송구분'),
    'company': ('협력사명', '업체명', '공급사명'), 'contact': ('담당자', '담당자명'),
    'phone': ('연락처', '전화번호'), 'email': ('이메일', 'E-mail'),
    'formula': ('양식 수식',),
}


def normalized(text):
    return re.sub(r'[\W_]+', '', str(text or '')).casefold()


ALIASES = {normalized(label): key for key, labels in FIELDS.items() for label in labels}
COWAY_COLUMNS = dict(zip('ABCDEFGHIJKLMNOP', (
    'number', 'category', 'image', 'name', 'model', 'composition', 'manufacturer', 'origin',
    'retail', 'net', 'gross', 'discount', 'online', 'url', 'stock', 'note')))


def upload_name(value):
    name = re.split(r'[/\\]', value or '')[-1].strip()
    if not name.lower().endswith('.xlsx') or len(name) > 180 or re.search(r'[\x00-\x1f\x7f]', name):
        raise ValueError('16MB 이하의 .xlsx 양식을 선택해 주세요.')
    return name


def inspect(raw):
    if not 0 < len(raw) <= LIMIT:
        raise ValueError('16MB 이하의 .xlsx 양식을 선택해 주세요.')
    try:
        with ZipFile(BytesIO(raw)) as package:
            entries = package.infolist()
            if len(entries) > 2400 or sum(entry.file_size for entry in entries) > 75 * 1024 * 1024:
                raise ValueError('압축을 푼 양식이 너무 큽니다.')
            names = [entry.filename.lower() for entry in entries]
            if len(set(names)) != len(names) or any(
                entry.flag_bits & 1 or entry.filename.startswith('/') or '\\' in entry.filename or
                '..' in PurePosixPath(entry.filename).parts or
                any(token in entry.filename.lower() for token in ('vbaproject', '/activex/', '/embeddings/', 'xl/macrosheets/'))
                for entry in entries
            ):
                raise ValueError('암호화, 매크로, 또는 실행 개체가 들어 있는 양식은 지원하지 않습니다.')
            if any(name.endswith(('.xml', '.rels')) and b'<!DOCTYPE' in package.read(entry).upper()
                   for name, entry in zip(names, entries)):
                raise ValueError('일반 XLSX 양식을 선택해 주세요.')
            content_types = ET.fromstring(package.read('[Content_Types].xml'))
            if not any(node.get('ContentType') ==
                       'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml' for node in content_types):
                raise ValueError('일반 XLSX 양식을 선택해 주세요.')
        book = load_workbook(BytesIO(raw), read_only=True, keep_links=False)
        try:
            layouts = []
            details = []
            for sheet in book.worksheets:
                if sheet.sheet_state != 'visible':
                    continue
                if re.fullmatch(r'\([0-9]+\)', sheet.title) and normalized(sheet['A10'].value) == '제품이미지' and normalized(sheet['A26'].value) == '제품상세내용':
                    details.append(sheet.title)
                    continue
                data = list(sheet.iter_rows(min_row=1, max_row=min(sheet.max_row or 40, 40),
                                            max_col=min(sheet.max_column or 48, 48), values_only=True))
                values = data[3] if len(data) >= 4 else ()
                if len(values) >= 16 and normalized(values[2]) == '상품이미지' and normalized(values[9]) == '공급가vat별도' and normalized(values[10]) == '공급가vat포함':
                    layouts.append(dict(sheet=sheet.title, header=4, start=5, profile='coway', score=100,
                                        columns=[dict(column=col, header=clean_text(values[index]) or FIELDS[key][0], field=key)
                                                 for index, (col, key) in enumerate(COWAY_COLUMNS.items())]))
                    continue
                def count_headers(row):
                    return len({ALIASES[normalized(value)] for value in row if normalized(value) in ALIASES})
                if not data:
                    continue
                index = max(range(len(data)), key=lambda i: count_headers(data[i]))
                score = count_headers(data[index])
                if not score:
                    continue
                last = max(i for i, value in enumerate(data[index], 1) if value is not None)
                columns = []
                for position, value in enumerate(data[index][:last], 1):
                    label = clean_text(value, 120)
                    mapped = ALIASES.get(normalized(value), '')
                    below = data[index + 1][position-1] if index + 1 < len(data) and position <= len(data[index+1]) else None
                    if not mapped and isinstance(below, str) and below.startswith('='):
                        mapped = 'formula'
                    columns.append(dict(column=get_column_letter(position), header=label, field=mapped))
                layouts.append(dict(sheet=sheet.title, header=index+1, start=index+2, profile='table', score=score, columns=columns))
            if not layouts:
                raise ValueError('표 머리글이 있는 시트를 찾을 수 없습니다.')
            preferred = max(layouts, key=lambda entry: entry['score'])
            if preferred['profile'] == 'coway' and not details:
                raise ValueError('요약표와 상품별 상세 견적서가 들어 있는 코웨이 양식을 선택해 주세요.')
            return layouts, preferred, details
        finally:
            book.close()
    except (BadZipFile, OSError, ValueError, KeyError, RuntimeError, ET.ParseError, TypeError, IndexError) as error:
        if type(error) is ValueError and str(error).endswith(('주세요.', '없습니다.', '큽니다.')):
            raise
        raise ValueError('양식 파일을 읽을 수 없습니다. 정상적인 XLSX 파일인지 확인해 주세요.') from error


class Library:
    def __init__(self, db_path):
        self.path = db_path
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS request_proposal_templates
                        (id TEXT PRIMARY KEY, metadata TEXT NOT NULL, original BLOB NOT NULL)""")

    def listing(self):
        with closing(sqlite3.connect(self.path)) as db:
            return [json.loads(meta) for (meta,) in db.execute(
                'SELECT metadata FROM request_proposal_templates ORDER BY rowid DESC')]

    def add(self, filename, raw):
        name = upload_name(filename)
        ident = hashlib.sha256(raw).hexdigest()
        with closing(sqlite3.connect(self.path)) as db:
            reused = db.execute('SELECT metadata FROM request_proposal_templates WHERE id=?', (ident,)).fetchone()
        if reused:
            return json.loads(reused[0])
        layouts, preferred, details = inspect(raw)
        meta = dict(id=ident, filename=name, layouts=layouts, sheet=preferred['sheet'],
                    start=preferred['start'], detailSheets=details, mapping=None)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('INSERT INTO request_proposal_templates VALUES (?,?,?) ON CONFLICT(id) DO NOTHING',
                       (ident, json.dumps(meta, ensure_ascii=False), raw))
            return json.loads(db.execute('SELECT metadata FROM request_proposal_templates WHERE id=?', (ident,)).fetchone()[0])

    def save_mapping(self, payload):
        template = payload.get('id')
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            meta, _ = self.get(template, db, metadata_only=True)
            layout = next((entry for entry in meta['layouts'] if entry['sheet'] == payload.get('sheet')), None)
            mapping = payload.get('mapping')
            if layout is None or not isinstance(mapping, dict):
                raise ValueError('양식에서 대상 시트와 열을 확인해 주세요.')
            start = integer(payload.get('start'), layout['header'] + 1, 5000)
            allowed = {entry['column'] for entry in layout['columns']}
            values = set(mapping.values()) if all(isinstance(x, str) for x in mapping.values()) else set()
            if (not set(mapping) <= allowed or not values <= FIELDS.keys() or len(values - {'formula'}) != sum(k != 'formula' for k in mapping.values())
                or 'name' not in values or not values & {'price', 'gross', 'net'}):
                raise ValueError('상품명과 공급가를 연결하고 중복 연결을 확인해 주세요.')
            if layout['profile'] == 'coway' and (mapping != COWAY_COLUMNS or start != 5):
                raise ValueError('코웨이 요약표는 원본 열 배치를 사용해 주세요.')
            meta.update(sheet=layout['sheet'], start=start, mapping=mapping)
            db.execute('UPDATE request_proposal_templates SET metadata=? WHERE id=?', (json.dumps(meta, ensure_ascii=False), template))
            return meta

    def get(self, ident, db=None, *, metadata_only=False):
        if not isinstance(ident, str) or not re.fullmatch(r'[a-f0-9]{64}', ident):
            raise ValueError('저장된 제안 양식을 선택해 주세요.')
        if db is None:
            with closing(sqlite3.connect(self.path)) as conn:
                return self.get(ident, conn, metadata_only=metadata_only)
        columns = 'metadata' if metadata_only else 'metadata, original'
        row = db.execute(f'SELECT {columns} FROM request_proposal_templates WHERE id=?', (ident,)).fetchone()
        if row is None:
            raise ValueError('저장된 제안 양식을 선택해 주세요.')
        return json.loads(row[0]), None if metadata_only else row[1]


def write(cell, value):
    if isinstance(cell, MergedCell):
        raise ValueError(f'{cell.coordinate}은 병합된 영역입니다. 양식의 열 연결을 확인해 주세요.')
    cell.value = value
    if isinstance(value, str):
        cell.data_type = 's'


def photo(sheet, area, raw):
    if not raw:
        return
    col, row, end_col, end_row = area
    width = sum(round((sheet.column_dimensions[get_column_letter(i)].width or 12) * 7)
                for i in range(col, end_col+1))
    height = sum(round((sheet.row_dimensions[i].height or sheet.sheet_format.defaultRowHeight or 15) * 4/3)
                 for i in range(row, end_row+1))
    pic = Image(BytesIO(raw))
    scale = min(max(1, width-8)/pic.width, max(1, height-10)/pic.height)
    pw, ph = max(1, round(pic.width*scale)), max(1, round(pic.height*scale))
    dx, dy = (width-pw)//2, (height-ph)//2
    pic.anchor = OneCellAnchor(_from=AnchorMarker(col=col-1, row=row-1, colOff=dx*9525, rowOff=dy*9525),
                              ext=XDRPositiveSize2D(pw*9525, ph*9525))
    sheet.add_image(pic)


def verification(selected):
    price = selected.get('online')
    link = clean_text(selected.get('url'), 2048)
    if price is not None or link:
        integer(price, 1, 10_000_000_000)
        try:
            parsed = urlsplit(link)
            if parsed.scheme not in ('https', 'http') or not parsed.hostname or parsed.username or parsed.password or re.search(r'\s', link):
                raise ValueError
        except ValueError:
            raise ValueError('동일 상품의 온라인 가격과 유효한 링크를 함께 입력해 주세요.') from None
    stock = selected.get('stock')
    if stock is not None:
        integer(stock, 1, 1_000_000)
    return price, link, stock


def gather(config, db_path, request, chosen):
    if not isinstance(chosen, list) or not 1 <= len(chosen) <= request['maxItems']:
        raise ValueError('요청 품목 수 이내에서 상품을 선택해 주세요.')
    codes = [entry.get('code') if isinstance(entry, dict) else None for entry in chosen]
    if not all(isinstance(code, str) and 0 < len(code) <= 40 for code in codes) or len(set(codes)) != len(codes):
        raise ValueError('선택한 상품을 확인해 주세요.')
    items = {item['code']: item for item in catalog.items(config, db_path) if item['code'] in codes}
    facts = load_facts(config, codes)
    rows = []
    for selected, code in zip(chosen, codes):
        item = items.get(code)
        row = candidate(item, request) if item else None
        if row is None or row['price'] != selected.get('price'):
            raise ValueError('상품의 판매 상태나 단가가 변경됐습니다. 상품을 다시 추천받아 주세요.')
        online, link, stock = verification(selected)
        details = facts.get(code, {})
        for key in ('manufacturer', 'origin', 'composition', 'description'):
            row[key] = clean_text(item.get(key) or details.get(key), 3000)
        retail = item.get('retail')
        alerts = ['재고 수량 확인 필요'] if stock is None else []
        if request['due']:
            alerts.append('납기 확인 필요')
        if row['exceptional']:
            alerts.append('예산 초과 허용 범위 적용')
        if row['restriction'] or '특판 진행 여부 확인' in row['alerts']:
            alerts.append('특판 진행 여부 확인')
        if online is None:
            alerts.append('온라인 가격 확인 필요')
        elif row['floor'] and online < row['floor']:
            alerts.append('온라인 가격 하한 미달')
        row.update(retail=retail if type(retail) in (int, float) and retail > 0 else '확인 필요',
                   online=online, url=link, stock=stock if stock is not None else '확인 필요',
                   note='\n'.join(alerts), company='(주)소일브릿지', contact='제안 및 영업',
                   phone='02-3661-1748', email='max4825@naver.com', delivery=DELIVERY_LABEL[request['delivery']],
                   discount=1-row['gross']/online if online and request['vat'] == '포함' else None)
        rows.append(row)
    with ThreadPoolExecutor(max_workers=min(4, len(rows))) as executor:
        for row, image in zip(rows, executor.map(partial(proposal_image, config, db_path), (items[code] for code in codes))):
            row['image'] = image
    return rows


def shorter(value, length=100):
    return ' '.join(clean_text(value, length * 3).split())[:length]


def coway_detail(sheet, row, request):
    features, specs = proposal_detail_sections(row)
    online = f"{row['online']:,}원" if row['online'] else '확인 필요'
    retail = f"{row['retail']:,}원" if isinstance(row['retail'], (int, float)) else row['retail']
    description = '\n'.join((
        FEATURE_TITLE, *(shorter(line, 88) for line in features[:3]), '',
        SPEC_TITLE, *(shorter(line, 88) for line in specs[:3]), '',
        '■ 납품 조건', shorter(request['quantity']), shorter(request['due']), '가용 수량과 배송 완료 일정은 확인 후 확정',
    ))
    fields = {'C4': shorter(row['name'], 55), 'F4': row['model'] or '확인 필요',
              'C5': shorter(' / '.join(specs[:2]), 80), 'C6': f"{row['manufacturer'] or row['brand'] or '확인 필요'} / {row['origin'] or '확인 필요'}",
              'C7': f'{online} / {retail}', 'C8': row['gross'], 'H5': '별도 협의',
              'H6': datetime.now(timezone(timedelta(hours=9))).strftime('%Y.%m.%d'), 'H7': row['stock'], 'H8': '제안 및 영업',
              'A27': description, 'C40': '(주)소일브릿지 제안 및 영업  02-3661-1748'}
    for address, value in fields.items():
        write(sheet[address], value)
    alignment = copy(sheet['A27'].alignment)
    alignment.wrap_text = True
    sheet['A27'].alignment = alignment
    sheet.print_area = 'A1:I40'
    photo(sheet, (1, 11, 9, 25), row['image'])


def build(raw, meta, rows, request):
    book = load_workbook(BytesIO(raw), keep_links=False, rich_text=True)
    try:
        sheet = book[meta['sheet']]
        start = meta['start']
        columns = meta['mapping']
        layout = next(entry for entry in meta['layouts'] if entry['sheet'] == sheet.title)
        coway = layout['profile'] == 'coway'
        if coway:
            detail = meta['detailSheets'][:len(rows)]
            if len(detail) != len(rows):
                raise ValueError('선택 상품 수만큼 상세 견적서 시트가 있는 양식이 필요합니다.')
            sheet._images.clear()
            for other in list(book.worksheets):
                if other != sheet and other.title not in detail:
                    book.remove(other)
            sheet.title = '요약 리스트'
            summary_title = ' '.join(part for part in (request['client'], request['event']) if part) or '상품'
            write(sheet['A1'], f'{summary_title} 제안서 (VAT·{DELIVERY_LABEL[request["delivery"]]})')
            for line in sheet.iter_rows(min_row=start, max_row=max(start, sheet.max_row), max_col=16):
                for cell in line:
                    if not isinstance(cell, MergedCell):
                        cell.value = cell.hyperlink = None
            sheet.print_area = f'A1:P{start+len(rows)-1}'
            for i, row in enumerate(rows):
                coway_detail(book[detail[i]], row, request)
        else:
            image_columns = {column_index_from_string(col)-1 for col, key in columns.items() if key == 'image'}
            # Remove sample pictures only from the area filled by this submission.
            sheet._images[:] = [image for image in sheet._images if not (
                hasattr(image.anchor, '_from') and start-1 <= image.anchor._from.row < start-1+len(rows)
                and image.anchor._from.col in image_columns)]

        for index, row in enumerate(rows):
            row_index = start + index
            if sheet.row_dimensions[row_index].height is None:
                sheet.row_dimensions[row_index].height = sheet.row_dimensions[start].height or 65
            for column, field in columns.items():
                cell = sheet[f'{column}{row_index}']
                prototype = sheet[f'{column}{start}']
                if not cell.has_style and prototype.has_style:
                    cell._style = copy(prototype._style)
                if field == 'formula':
                    if cell.value is None and prototype.data_type == 'f':
                        cell.value = Translator(prototype.value, origin=prototype.coordinate).translate_formula(cell.coordinate)
                    continue
                cell.hyperlink = None
                if field == 'image':
                    write(cell, None)
                    col_index = column_index_from_string(column)
                    photo(sheet, (col_index, row_index, col_index, row_index), row['image'])
                elif field == 'url':
                    write(cell, '가격 확인 링크' if row['url'] else '확인 필요')
                    if row['url']:
                        cell.hyperlink = row['url']
                elif field == 'number':
                    write(cell, index+1)
                elif field == 'composition':
                    write(cell, shorter(row['composition'], 95) if coway else row['composition'] or '확인 필요')
                else:
                    write(cell, row.get(field, '확인 필요'))
                    if field == 'discount':
                        cell.number_format = '0.0%'
            if coway:
                sheet.row_dimensions[row_index].hidden = False
        output = BytesIO()
        book.active = book.worksheets.index(sheet)
        book.save(output)
        return output.getvalue()
    finally:
        book.close()


def export(config, db_path, data):
    request = terms(data.get('terms'))
    meta, raw = Library(db_path).get(data.get('template'))
    if not meta['mapping']:
        raise ValueError('양식의 열 연결을 먼저 저장해 주세요.')
    rows = gather(config, db_path, request, data.get('selected'))
    title = re.sub(r'[\\/:"*?<>|]', ' ', ' '.join(filter(None, (request['client'], request['event'])))).strip()[:90]
    return build(raw, meta, rows, request), f'(주)소일브릿지 {title or "상품"} 제안서.xlsx'
