"""Internal-only price list. Keep purchase fields out of the customer template."""
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from workhub_product_search_export import clean_text, number


COLUMNS = (
    ('상품코드', 16), ('상품명', 44), ('매입처', 23), ('모델명', 21),
    ('매입가', 16), ('제안가', 16), ('개별배송비', 16), ('카톤배송비', 21),
    ('카톤 입수량', 16), ('판매 상태', 15), ('재고 수량', 15), ('입고 정보', 23),
    ('매입 기준', 29), ('재고·판매 참고', 43), ('카테고리', 25), ('브랜드', 21),
)
UNKNOWN = '확인 필요'


def _amount(value):
    return value if number(value) else UNKNOWN


def _fields(item, supply):
    cost = item.get('purchaseCost')
    basis = item.get('costBasis')
    if item.get('ex'):
        cost = (item.get('importCost') or {}).get('unit')
        basis = '개당 수입원가'
    receipt = ' '.join(filter(None, [item.get('receiptState'), item.get('receiptDate')]))
    categories = item.get('category') or []
    notes = [item.get('stockLabel'), item.get('restriction'), (item.get('soilbridgeQuote') or {}).get('note')]
    if item.get('cartonFallback'):
        notes.append('카톤 단가 계산 시 개별배송비 적용')
    return (
        item['code'], item['name'], item['purchaseSupplier'], item.get('model'),
        _amount(cost), _amount(supply),
        '불가' if item.get('individualBlocked') else _amount(item.get('individual')),
        '별도 요금 미확인' if item.get('cartonFallback') else _amount(item.get('carton')),
        _amount(item.get('qty')), item.get('saleState') or '미확인',
        _amount(item.get('stockQty')), receipt or '미확인', basis or UNKNOWN,
        '\n'.join(dict.fromkeys(clean_text(text) for text in notes if text)),
        categories if isinstance(categories, str) else ' › '.join(filter(None, categories)),
        item.get('brand'),
    )


def build_internal(rows, tier, shipping, day, basis=None):
    book = Workbook()
    sheet = book.active
    sheet.title = '내부관리용'
    sheet.sheet_view.showGridLines = False
    sheet.sheet_view.zoomScale = 85
    sheet.freeze_panes = 'C4'
    sheet.auto_filter.ref = f'A3:P{len(rows)+3}'
    heading = Font(name='Noto Sans KR', size=11, bold=True, color='FFFFFF')
    base = Font(name='Noto Sans KR', size=10, color='303B47')
    emphasis = Font(name='Noto Sans KR', size=10, bold=True, color='08755F')
    warning = Font(name='Noto Sans KR', size=10, bold=True, color='A82D35')
    center = Alignment(horizontal='center', vertical='center', wrap_text=True)
    left = Alignment(horizontal='left', vertical='center', wrap_text=True, indent=1)
    right = Alignment(horizontal='right', vertical='center', indent=1)
    border = Border(bottom=Side(style='thin', color='CFD7E1'))
    fills = {c: PatternFill('solid', fgColor=c) for c in
             ['173652', '2257A8', '08755F', 'F3F8FF', 'F1FBF7', 'FDEBEC', 'F2F3F5', 'FFFFFF']}
    tier_name = {10: 'S', 15: 'A', 20: 'B'}.get(tier, '원가 기준')
    if basis is not None:
        tier_name = '판매가 기준' if basis == 'sale' else '원가 기준'
    for n, text, color in [
        (1, f'내부 관리용  |  매입가 포함 · 외부 공유 금지     {rows[0][0]["purchaseSupplier"]}', 'FDEBEC'),
        (2, f'{day[:4]}.{day[4:6]}.{day[6:]}    상품 {len(rows):,}개    ·    {tier_name}({tier:g}%)    ·    {shipping}    ·    금액 단위 원', 'F3F8FF'),
    ]:
        sheet.merge_cells(start_row=n, start_column=1, end_row=n, end_column=16)
        cell = sheet.cell(n, 1, clean_text(text))
        cell.font = Font(name='Noto Sans KR', size=14 if n == 1 else 11, bold=True,
                         color='A82D35' if n == 1 else '2257A8')
        cell.fill, cell.alignment = fills[color], left
        sheet.row_dimensions[n].height = 34 if n == 1 else 26
    sheet.row_dimensions[3].height = 29
    for col, (title, width) in enumerate(COLUMNS, 1):
        sheet.column_dimensions[get_column_letter(col)].width = width
        cell = sheet.cell(3, col, title)
        cell.font, cell.alignment = heading, center
        cell.fill = fills['08755F' if col == 6 else '2257A8' if 5 <= col <= 9 else '173652']
    for index, (item, supply) in enumerate(rows, 4):
        for col, value in enumerate(_fields(item, supply), 1):
            cell = sheet.cell(index, col)
            if number(value):
                cell.value = value
                cell.number_format = '#,##0.00' if value % 1 else '#,##0'
                cell.alignment = right
            else:
                # Treat supplier-provided values as text, even if they begin with "=".
                cell.value = clean_text(value)
                cell.data_type = 's'
                cell.alignment = center if 5 <= col <= 11 else left
            cell.border = border
            cell.fill = fills['F1FBF7' if col == 6 else 'F3F8FF' if col == 5 else
                              'F2F3F5' if index % 2 else 'FFFFFF']
            if cell.value in ('단종', '품절', '일시품절', '불가') or (col in (5, 6) and cell.value == UNKNOWN):
                cell.font = warning
            else:
                cell.font = emphasis if col == 6 else base
    stream = BytesIO()
    book.save(stream)
    book.close()
    return stream.getvalue()
