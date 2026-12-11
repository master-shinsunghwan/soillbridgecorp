"""Build a one-sheet customer proposal from selected product search rows."""

from io import BytesIO
from math import ceil
from pathlib import Path
import re
from unicodedata import east_asian_width
from urllib.parse import urlsplit

from openpyxl import load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.drawing.image import Image
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D


TEMPLATE = Path(__file__).resolve().parents[1] / 'templates' / 'product_search_offer.xlsx'
FIRST_PRODUCT_ROW = 3
PHOTO_COLUMN_WIDTH_PT = 168
PHOTO_MARGIN_PT = 8
EMU_PER_POINT = 12_700
MAX_ROW_HEIGHT_PT = 409.5
SHIPPING_BASIS = re.compile(r'(?:개별\s*|카톤\s*)?배송(?:비)?\s*(?:별도|포함|제외)')


def _shipping_text(row):
    shipping = row.get('shipping')
    if shipping:
        return shipping
    match = SHIPPING_BASIS.search(row.get('price_basis') or '')
    return match.group() if match else None


def _web_link(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    if url.scheme in ('http', 'https') and url.hostname and not url.username and not url.password:
        return value
    return None


def _cell_values(row, sequence):
    manufacturer = row.get('manufacturer')
    brand = row.get('brand')
    notes = row.get('notes')
    if manufacturer and brand and manufacturer.casefold() != brand.casefold():
        notes = '\n'.join(filter(None, (f'브랜드 {brand}', notes)))
    return {
        'A': sequence,
        'B': row.get('name'),
        'C': row.get('code'),
        'D': row.get('model'),
        'F': manufacturer or brand,
        'G': row.get('origin'),
        'H': row.get('composition'),
        'I': row.get('description'),
        'J': row.get('supply_price'),
        'K': _shipping_text(row),
        'L': row.get('pack_qty'),
        'M': notes,
        'N': _web_link(row.get('main_link')),
        'P': _web_link(row.get('detail_link')),
        'Q': row.get('tax'),
    }


def _row_height(sheet, row_number, values, minimum):
    height = minimum
    for column, text in values.items():
        cell = sheet[f'{column}{row_number}']
        if column == 'C' or not isinstance(text, str) or not cell.alignment.wrap_text:
            continue
        width = max(4, sheet.column_dimensions[column].width - 2)
        line_count = 0
        for line in text.split('\n'):
            units = sum(2 if east_asian_width(char) in ('F', 'W') else 1 for char in line)
            line_count += max(1, ceil(units / width))
        height = max(height, line_count * cell.font.sz * 1.4 + 4)
    return min(MAX_ROW_HEIGHT_PT, ceil(height * 4 / 3) * .75)


def _add_photo(sheet, row_number, raw, height, template_height):
    image = Image(BytesIO(raw))
    scale = min((PHOTO_COLUMN_WIDTH_PT - 2 * PHOTO_MARGIN_PT) / image.width,
                (template_height - 2 * PHOTO_MARGIN_PT) / image.height)
    width_pt, height_pt = image.width * scale, image.height * scale
    left_pt = (PHOTO_COLUMN_WIDTH_PT - width_pt) / 2
    top_pt = (height - height_pt) / 2
    image.anchor = OneCellAnchor(
        _from=AnchorMarker(col=4, row=row_number - 1,
                           colOff=round(left_pt * EMU_PER_POINT), rowOff=round(top_pt * EMU_PER_POINT)),
        ext=XDRPositiveSize2D(round(width_pt * EMU_PER_POINT), round(height_pt * EMU_PER_POINT)),
    )
    sheet.add_image(image)


def build_xlsx(rows) -> bytes:
    """Render ordered product rows using supplied prices, shipping text and optional JPEG/PNG photos."""
    workbook = load_workbook(TEMPLATE)
    sheet = workbook.active
    prototypes = tuple(sheet[FIRST_PRODUCT_ROW])
    template_row = sheet.row_dimensions[FIRST_PRODUCT_ROW]
    template_height = template_row.height
    last_row = FIRST_PRODUCT_ROW

    for row_number, row in enumerate(rows, FIRST_PRODUCT_ROW):
        last_row = row_number
        if row_number != FIRST_PRODUCT_ROW:
            for prototype in prototypes:
                sheet.cell(row_number, prototype.column)._style = prototype._style

        values = _cell_values(row, row_number - FIRST_PRODUCT_ROW + 1)
        for column, value in values.items():
            if value is None or value == '':
                continue
            cell = sheet[f'{column}{row_number}']
            if isinstance(value, str):
                cell.value = ILLEGAL_CHARACTERS_RE.sub('', value)
                cell.data_type = 's'
            else:
                cell.value = value
            if column in ('N', 'P'):
                cell.hyperlink = cell.value

        height = _row_height(sheet, row_number, values, template_height)
        sheet.row_dimensions[row_number].height = height
        sheet.row_dimensions[row_number]._style = template_row._style
        if row.get('image'):
            _add_photo(sheet, row_number, row['image'], height, template_height)

    sheet.auto_filter.ref = f'A2:M{last_row}'
    sheet.print_area = f'A1:Q{last_row}'
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()
