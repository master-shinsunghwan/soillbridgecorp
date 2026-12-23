"""Fill the approved customer proposal without altering its Excel styles or artwork."""
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED
from math import ceil
import re

from PIL import Image
from workhub_offer_text import split_text, display_text, line_count

TEMPLATE = Path(__file__).resolve().parents[1] / 'templates' / 'product_search_offer.xlsx'
BASE = 'http://schemas.openxmlformats.org/'
S = '{' + BASE + 'spreadsheetml/2006/main}'
D = '{' + BASE + 'drawingml/2006/spreadsheetDrawing}'
A = '{' + BASE + 'drawingml/2006/main}'
REL = BASE + 'officeDocument/2006/relationships'
RID = '{' + REL + '}id'
PKG = '{' + BASE + 'package/2006/relationships}'
CT = '{' + BASE + 'package/2006/content-types}'
sub = ET.SubElement
FONT = 'Noto Sans KR'
BLUE, RED = '1B60BD', 'D03942'
CONTROL = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


def _relation(root, kind, target):
    key = 'rId' + str(len(root) + 1)
    item = sub(root, PKG+'Relationship', Id=key, Type=REL+'/'+kind, Target=target)
    if kind == 'hyperlink':
        item.set('TargetMode', 'External')
    return key


def _text(node, value):
    el = sub(node, S+'t')
    el.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
    el.text = CONTROL.sub('', str(value))[:32767]


def _value(cell, value):
    if value is None or value == '':
        return
    if isinstance(value, (int, float)):
        sub(cell, S+'v').text = str(value)
    else:
        cell.set('t', 'inlineStr')
        _text(sub(cell, S+'is'), value)


def _rich(cell, parts):
    if not parts:
        return
    cell.set('t', 'inlineStr')
    box = sub(cell, S+'is')
    for text, color, bold in parts:
        run = sub(box, S+'r')
        props = sub(run, S+'rPr')
        sub(props, S+'rFont', val=FONT)
        if bold:
            sub(props, S+'b')
        sub(props, S+'color', rgb='FF'+color)
        sub(props, S+'sz', val='10')
        _text(run, text)


def _section(cell, text, kind):
    parts = []
    for i, line in enumerate(text.splitlines()):
        label, split, body = line.partition(' :' if kind == 'H' else ' ')
        color = '235BA6' if kind == 'H' else '00866B'
        parts.append((('\n' if i else '')+label, color, True))
        parts.append((split+body, '303B47', False))
    _rich(cell, parts)


def _fees(row):
    if row.get('approved_shipping'):
        lines = row['approved_shipping'].split('\n\n')
        return [(('\n\n' if index else '')+line,
                 BLUE if line.startswith('개별') else RED, True)
                for index, line in enumerate(lines)]
    shipping = row.get('shipping') or row.get('price_basis') or ''
    parts = []
    if shipping.startswith('배송비 별도'):
        for name, price in re.findall(r'(개별|카톤)\s*([\d,.]+원)', shipping):
            label, color = ('개별배송비', BLUE) if name == '개별' else ('합포·카톤배송비', RED)
            parts.append((('\n\n' if parts else '')+label+'  '+price, color, True))
    if not parts and shipping:
        color = BLUE if '개별' in shipping else RED if '카톤' in shipping else '465566'
        parts.append((shipping, color, True))
    return parts


def _anchor(drawing, col, row, left, top, width, height):
    anchor = sub(drawing, D+'twoCellAnchor')
    for name, x, y in [('from', left, top), ('to', left+width, top+height)]:
        marker = sub(anchor, D+name)
        for tag, value in [('col', col), ('colOff', round(x*9525)),
                           ('row', row-1), ('rowOff', round(y*9525))]:
            sub(marker, D+tag).text = str(value)
    return anchor


def _photo(drawing, rels, files, row, raw, height):
    with Image.open(BytesIO(raw)) as im:
        w, h = im.size
        suffix = {'JPEG':'jpg', 'PNG':'png'}[im.format]
    scale = min((158-26)/w, (height-26)/h)
    w, h = w*scale, h*scale
    path = f'media/picture{row}.{suffix}'
    files['xl/'+path] = raw
    anchor = _anchor(drawing, 4, row, (158-w)/2, (height-h)/2, w, h)
    pic = sub(anchor, D+'pic')
    nv = sub(pic, D+'nvPicPr')
    sub(nv, D+'cNvPr', id=str(len(drawing)), name=f'photo_{row}_5')
    sub(sub(nv, D+'cNvPicPr'), A+'picLocks', noChangeAspect='1')
    fill = sub(pic, D+'blipFill')
    sub(fill, A+'blip').set('{'+REL+'}embed', _relation(rels, 'image', '../'+path))
    sub(sub(fill, A+'stretch'), A+'fillRect')
    sub(sub(sub(pic, D+'spPr'), A+'prstGeom', prst='rect'), A+'avLst')
    sub(anchor, D+'clientData')


def _chip(drawing, rels, label, row, col, box, url=None):
    anchor = _anchor(drawing, col, row, *box)
    shape = sub(anchor, D+'sp')
    props = sub(shape, D+'nvSpPr')
    meta = sub(props, D+'cNvPr', id=str(len(drawing)), name=f'item_{row}_{col}_{label}')
    if url:
        sub(meta, A+'hlinkClick', tooltip='이미지 열기').set(RID, _relation(rels, 'hyperlink', url))
    sub(props, D+'cNvSpPr', txBox='1')
    geom = sub(shape, D+'spPr')
    sub(sub(geom, A+'prstGeom', prst='roundRect'), A+'avLst')
    bg = 'EAF1FF' if url else '465566' if label == '단종' else 'D03942'
    sub(sub(geom, A+'solidFill'), A+'srgbClr', val=bg)
    sub(sub(geom, A+'ln'), A+'noFill')
    body = sub(shape, D+'txBody')
    sub(body, A+'bodyPr', wrap='none', lIns='0', tIns='0', rIns='0', bIns='0', anchor='ctr')
    sub(body, A+'lstStyle')
    p = sub(body, A+'p')
    sub(p, A+'pPr', algn='ctr')
    run = sub(p, A+'r')
    style = sub(run, A+'rPr', lang='ko-KR', sz='900', b='1')
    sub(sub(style, A+'solidFill'), A+'srgbClr', val=BLUE if url else 'FFFFFF')
    sub(style, A+'latin', typeface=FONT)
    sub(run, A+'t').text = label
    sub(anchor, D+'clientData')


def _valid(value):
    try:
        parsed = urlsplit(value)
        return parsed.scheme in ('https','http') and parsed.hostname and not (
            parsed.username or parsed.password or re.search(r'\s', value))
    except (ValueError, TypeError, AttributeError):
        return False


def _heading(sheet, rows, banner_path, drawing, images, files):
    # Use a shared source sheet even when a product appears in multiple sections.
    first = rows[0].get('sections', []) if rows else []
    common = next((section for section in first
                   if all(section in row.get('sections', []) for row in rows)), None)
    title, notice = common[1:] if common else ('(주)소일브릿지\n\n상품 제안서', '')
    brand, _, label = title.partition('\n\n')
    header = sheet.find(S+'sheetData')[0]
    _rich(header[3], [(brand, '00859F', True), ('\n\n', 'FFFFFF', False),
                      (label, '18354D', True)])
    sizes = (12, 6, 25 if len(label) <= 12 else 19)
    for size, node in zip(sizes, header[3].iter(S+'sz')):
        node.set('val', str(size))
    if notice:
        merges = sheet.find(S+'mergeCells')
        merges[1].set('ref', 'D1:M1')
        sub(merges, S+'mergeCell', ref='N1:Q1')
        merges.set('count', str(len(merges)))
        _rich(header[13], [(notice, '465A68', False)])
    if not banner_path or not banner_path.is_file():
        return
    raw = banner_path.read_bytes()
    with Image.open(BytesIO(raw)) as image:
        w, h = image.size
    scale = min(396 / w, 190 / h)
    w, h = w * scale, h * scale
    files['xl/media/banner.png'] = raw
    anchor = sub(drawing, D+'oneCellAnchor')
    start = sub(anchor, D+'from')
    for tag, value in [('col', 0), ('colOff', (404-w)/2), ('row', 0), ('rowOff', (149*4/3-h)/2)]:
        sub(start, D+tag).text = str(round(value * 9525))
    sub(anchor, D+'ext', cx=str(round(w*9525)), cy=str(round(h*9525)))
    pic = sub(anchor, D+'pic')
    nv = sub(pic, D+'nvPicPr')
    sub(nv, D+'cNvPr', id=str(len(drawing)), name='Soilbridge_Banner')
    sub(sub(nv, D+'cNvPicPr'), A+'picLocks', noChangeAspect='1')
    fill = sub(pic, D+'blipFill')
    sub(fill, A+'blip').set('{'+REL+'}embed', _relation(images, 'image', '../media/banner.png'))
    sub(sub(fill, A+'stretch'), A+'fillRect')
    sub(sub(sub(pic, D+'spPr'), A+'prstGeom', prst='rect'), A+'avLst')
    sub(anchor, D+'clientData')


def build_xlsx(rows, *, banner_path=None, catalog=False):
    """Use the source price and shipping basis. Never include purchase costs."""
    with ZipFile(TEMPLATE) as book:
        files = {n:book.read(n) for n in book.namelist()}
    path = 'xl/worksheets/sheet1.xml'
    sheet = ET.fromstring(files[path])
    data = sheet.find(S+'sheetData')
    template = data[-1]
    data.remove(template)
    links = ET.Element(S+'hyperlinks')
    drawing = ET.Element(D+'wsDr')
    rels, images = ET.Element(PKG+'Relationships'), ET.Element(PKG+'Relationships')
    _heading(sheet, rows, banner_path, drawing, images, files)
    if catalog:
        data[1][5].find(S+'v').text = '브랜드'
        # Keep the proposal layout, using the three image-link columns for the request.
        for cell, label in zip(data[1][13:16], ('요청 수량', '상품 금액', '예상 운임')):
            cell.find(S+'v').text = label
            cell.set('s', data[1][16].get('s'))
        for col in sheet.find(S+'cols'):
            if col.get('min') in ('15', '16'):
                col.set('width', '19')
    for j, row in enumerate(rows, 3):
        line = deepcopy(template)
        data.append(line)
        line.set('r', str(j))
        cells = {c.get('r')[0]:c for c in line}
        for col, cell in cells.items():
            cell.set('r', col+str(j))
        name = row.get('name') or ''
        notes = row.get('notes') or ''
        manufacturer, brand = row.get('manufacturer'), row.get('brand')
        if manufacturer and brand and manufacturer.casefold() != brand.casefold():
            notes = ('브랜드 '+brand+'\n'+notes).strip()
        fields = {'A':j-2, 'B':name, 'C':row.get('code'), 'D':row.get('model'),
                  'F':manufacturer or brand, 'G':row.get('origin'), 'J':row.get('supply_price'),
                  'L':row.get('pack_qty'), 'M':notes, 'Q':row.get('tax')}
        if catalog:
            fields.update(N=row['request_qty'], O=row['amount'], P=row['freight'])
            for col in 'NOP':
                cells[col].set('s', cells['L' if col == 'N' else 'J'].get('s'))
            for col in 'JOP':
                if fields[col] is None:
                    fields[col] = '확인 필요'
        for col, value in fields.items():
            _value(cells[col], value)
        specs, features = split_text(name, row.get('composition'), row.get('description'))
        h, f = display_text(specs, 54), display_text(features, 46, 7)
        h = row.get('approved_spec') or h
        f = row.get('approved_features') or f
        _section(cells['H'], h, 'H')
        _section(cells['I'], f, 'I')
        _rich(cells['K'], _fees(row))
        status = next((v for v in ('단종','일시품절','품절') if v in notes.splitlines()), None)
        lines = max(line_count(h, 54), line_count(f, 46), line_count(notes, 23),
                    line_count(name, 25)+(3 if status else 0), line_count(str(row.get('model') or ''), 15))
        height = max(114, min(405, 16*lines+10))
        line.set('ht', str(height))
        if row.get('image'):
            _photo(drawing, images, files, j, row['image'], height*4/3)
        if status:
            _chip(drawing, images, status, j, 1, (8, 5, 78, 23))
        if catalog:
            continue
        for col, key, title, width in [('N','main','대표',123),('O','shared','공용',117),('P','detail','상세',127)]:
            paths = row.get(key+'_links') or [row.get(key+'_link')]
            urls = list(dict.fromkeys(u for u in paths if isinstance(u,str) and _valid(u)))
            if not urls:
                continue
            if len(urls) == 1:
                _value(cells[col], title+' 이미지 열기')
                sub(links, S+'hyperlink', ref=col+str(j), tooltip=title+' 이미지 열기').set(
                    RID, _relation(rels, 'hyperlink', urls[0]))
            else:
                _value(cells[col], title+' '+str(len(urls))+'개')
                cells[col].set('s', '115')
                count = min(5 if len(urls)>20 else 4 if len(urls)>9 else 3, len(urls))
                w = min(36,(width-8)/count)
                size = min(28,(height*4/3-28)/ceil(len(urls)/count))
                for index, url in enumerate(urls):
                    x = (width-count*w)/2 + index%count*w
                    y = 24 + index//count*size
                    _chip(drawing, images, str(index+1), j, ord(col)-65, (x,y,w-2,size-2), url)
    sheet.find(S+'autoFilter').set('ref', f'A2:Q{max(2,len(data))}')
    if len(links):
        sheet.insert(list(sheet).index(sheet.find(S+'pageMargins')), links)
    def put(name, root):
        files[name] = ET.tostring(root, encoding='utf-8', xml_declaration=True)
    if len(drawing):
        types = ET.fromstring(files['[Content_Types].xml'])
        for ext,mime in [('png','image/png'),('jpg','image/jpeg')]:
            sub(types, CT+'Default', Extension=ext, ContentType=mime)
        sub(types, CT+'Override', PartName='/xl/drawings/drawing1.xml',
            ContentType='application/vnd.openxmlformats-officedocument.drawing+xml')
        put('[Content_Types].xml', types)
        sub(sheet, S+'drawing').set(RID, _relation(rels, 'drawing', '../drawings/drawing1.xml'))
        put('xl/drawings/drawing1.xml', drawing)
        put('xl/drawings/_rels/drawing1.xml.rels', images)
    put(path, sheet)
    put('xl/worksheets/_rels/sheet1.xml.rels', rels)
    stream = BytesIO()
    with ZipFile(stream,'w',ZIP_DEFLATED) as archive:
        for name, value in files.items():
            archive.writestr(name, value)
    return stream.getvalue()
