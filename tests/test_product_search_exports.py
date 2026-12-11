from io import BytesIO
from pathlib import Path
import re
import sys
import unittest
from xml.etree import ElementTree
from zipfile import ZipFile

from openpyxl import load_workbook
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from workhub_product_search_export import unit_supply
from workhub_product_search_pptx import build_pptx
from workhub_product_search_xlsx import build_xlsx


class ProductSearchProposalExportTests(unittest.TestCase):
    def test_export_recomputes_tiers_shipping_and_fixed_proposal_price(self):
        regular = {'purchaseCost': 30000, 'individual': 3000, 'carton': 6000, 'qty': 10}
        self.assertEqual([unit_supply(regular, tier, '제외') for tier in (10, 15, 20)], [33000, 34500, 36000])
        self.assertEqual(unit_supply(regular, 15, '개별'), 37500)
        self.assertEqual(unit_supply(regular, 15, '카톤'), 35100)
        anchored = {**regular, 'soilbridgeQuote': {'amount': 9500}}
        self.assertEqual([unit_supply(anchored, tier, '제외') for tier in (10, 15, 20)], [9100, 9500, 10000])
        self.assertIsNone(unit_supply({**regular, 'individualBlocked': True}, 15, '개별'))
        self.assertIsNone(unit_supply({**regular, 'soilbridgeQuote': {'amount': None}}, 15, '제외'))

    def test_formats_include_only_selected_products_in_order(self):
        picture = BytesIO()
        Image.new('RGB', (80, 60), '#405b83').save(picture, 'JPEG')
        rows = [
            {'code': 'QA-02', 'name': '테스트 상품 둘', 'supply_price': 33000,
             'shipping': '개별배송 포함', 'tax': '부가세 포함', 'image': picture.getvalue()},
            {'code': 'QA-01', 'name': '테스트 상품 하나', 'supply_price': 9100,
             'shipping': '배송비 별도', 'tax': '면세'},
        ]
        workbook = load_workbook(BytesIO(build_xlsx(rows)), data_only=True)
        try:
            self.assertEqual(len(workbook.worksheets), 1)
            sheet = workbook.active
            lines = [(row[1], row[9]) for row in sheet.iter_rows(max_col=10, values_only=True) if isinstance(row[0], int)]
            self.assertEqual(lines, [('테스트 상품 둘', 33000), ('테스트 상품 하나', 9100)])
            self.assertEqual(len(sheet._images), 1)
        finally:
            workbook.close()
        with ZipFile(BytesIO(build_pptx(rows))) as deck:
            slides = sorted(n for n in deck.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml', n))
            self.assertEqual(len(slides), 2)
            for slide, row, display_price in zip(slides, rows, ('33,000', '9,100')):
                root = ElementTree.fromstring(deck.read(slide))
                text = ' '.join(node.text or '' for node in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}t'))
                self.assertIn(row['name'], text)
                self.assertIn(display_price, text)


if __name__ == '__main__':
    unittest.main()
