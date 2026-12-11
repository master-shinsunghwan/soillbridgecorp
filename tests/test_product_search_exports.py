from io import BytesIO
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

from openpyxl import load_workbook
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from workhub_product_search_export import generate, unit_supply
from workhub_product_search_details import proposal_detail_sections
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
             'shipping': '개별배송 포함', 'tax': '부가세 포함', 'image': picture.getvalue(),
             'description': '■ 제품특징\n\n3. 넉넉한 수납\n● 손쉬운 이동\n\n■ SPEC.\n▶ 용량: 60L'},
            {'code': 'QA-01', 'name': '테스트 상품 하나', 'supply_price': 9100,
             'shipping': '배송비 별도', 'tax': '면세'},
        ]
        with TemporaryDirectory() as temporary:
            banner = Path(temporary) / 'banner.png'
            Image.new('RGB', (2215, 1063), '#eef6fb').save(banner)
            workbook = load_workbook(BytesIO(build_xlsx(rows, banner_path=banner)), data_only=True)
        try:
            self.assertEqual(len(workbook.worksheets), 1)
            sheet = workbook.active
            lines = [(row[1], row[9]) for row in sheet.iter_rows(max_col=10, values_only=True) if isinstance(row[0], int)]
            self.assertEqual(lines, [('테스트 상품 둘', 33000), ('테스트 상품 하나', 9100)])
            self.assertEqual([sheet.row_dimensions[row].height for row in range(1, 5)], [177, 27, 120, 120])
            self.assertEqual(sheet['A1'].value, '(주)소일브릿지 상품 제안서')
            self.assertEqual(sheet['A1'].alignment.horizontal, 'center')
            self.assertEqual(sheet['I3'].value, '■ 제품 특징\n\n1. 넉넉한 수납\n2. 손쉬운 이동\n\n■ SPEC.\n▶ 용량 : 60L')
            self.assertEqual(sheet['I3'].alignment.vertical, 'top')
            self.assertIn('▶ 제품 사양 확인 필요', sheet['I4'].value)
            self.assertEqual(len(sheet._images), 2)
            banner_anchor, product_anchor = (image.anchor for image in sheet._images)
            self.assertEqual((banner_anchor._from.col, banner_anchor._from.row), (0, 0))
            self.assertEqual((banner_anchor.ext.cx, banner_anchor.ext.cy), (4617447, 2215956))
            self.assertEqual((product_anchor._from.col, product_anchor._from.row), (4, 2))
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
                self.assertLess(text.index('■ 제품 특징'), text.index('■ SPEC.'))
            first = ElementTree.fromstring(deck.read(slides[0]))
            paragraphs = [node.text for node in first.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}t')]
            self.assertIn('1. 넉넉한 수납', paragraphs)
            self.assertIn('2. 손쉬운 이동', paragraphs)
            self.assertIn('▶ 용량 : 60L', paragraphs)

    def test_specs_are_separated_from_features_and_reuse_catalog_composition(self):
        features, specs = proposal_detail_sections({
            'description': '■ 정격전압 220-240V\n● 다루기 쉬운 손잡이\n    세척에도 편리합니다.\n사이즈: 30cm\n■ 제품의 특성 및 장점\n★ 접이식 보관',
            'composition': '구성 : 본체',
        })
        self.assertEqual(features, ['1. 다루기 쉬운 손잡이 세척에도 편리합니다.', '2. 접이식 보관'])
        self.assertEqual(specs, ['▶ 정격전압 : 220-240V', '▶ 사이즈 : 30cm'])
        _, specs = proposal_detail_sections({'description': '★ 손쉬운 이동', 'composition': '제품 구성: 본체\n2.5kg'})
        self.assertEqual(specs, ['▶ 제품 구성 : 본체', '▶ 2.5kg'])

    def test_ppt_prefers_own_proposal_photos_and_supplier_main_images(self):
        picture_data = {}
        for color in ('red', 'blue', 'green'):
            picture = BytesIO()
            Image.new('RGB', (80, 60), color).save(picture, 'PNG')
            picture_data[color] = picture.getvalue()

        edited = '/api/product-search/edited-image/1'
        gallery = '/api/product-search/media/' + 'a' * 64
        original_ppt = '/api/product-search/media/' + 'b' * 64
        remote = 'https://gi.esmplus.com/example/main.png'
        redirected = 'http://www.gaonfood.com/example/main.png'
        missing = 'https://gi.esmplus.com/example/missing.png'
        items = [
            {'code': code, 'name': code, 'ex': code.startswith('exclusive'), 'mainFiles': main_files, 'gallery': [{'src': gallery}],
             'photo': gallery + '/thumb'}
            for code, main_files in [('local', [edited]), ('remote', [remote]), ('redirected', [redirected]),
                                     ('fallback', [missing]), ('absent', []), ('exclusive', [edited]), ('exclusive-ppt', [edited])]
        ]
        items[0]['pptImage'] = original_ppt
        items[-1]['pptImage'] = original_ppt
        payload = {'codes': [item['code'] for item in items], 'tier': 15, 'delivery': '제외'}
        paths = {edited: picture_data['red'], gallery: picture_data['blue'], original_ppt: picture_data['green']}

        def download(url, **options):
            if url == remote or (url == redirected and options.get('allow_redirects')):
                return picture_data['green']
            return b'invalid'

        with TemporaryDirectory() as temporary, \
                patch('workhub_product_search_export.catalog.items', return_value=items), \
                patch('workhub_product_search_export.catalog.image', side_effect=lambda _, __, path: ('image/png', paths[path])), \
                patch('workhub_product_search_export.catalog.download_remote_image', side_effect=download):
            deck, _ = generate(Path(temporary), None, payload, 'pptx')
            sheet_data, _ = generate(Path(temporary), None, payload, 'xlsx')

        expected_xlsx = (0, 1, 2, 2, 2, 2, 2)
        workbook = load_workbook(BytesIO(sheet_data))
        try:
            self.assertEqual(len(workbook.active._images), len(expected_xlsx))
            for image, channel in zip(workbook.active._images, expected_xlsx):
                with Image.open(BytesIO(image._data())) as photo:
                    pixel = photo.getpixel((0, 0))
                    self.assertEqual(pixel.index(max(pixel)), channel)
        finally:
            workbook.close()
        with ZipFile(BytesIO(deck)) as archive:
            for index, channel in enumerate((0, 1, 1, 2, 2, 0, 1), 1):
                rels = ElementTree.fromstring(archive.read(f'ppt/slides/_rels/slide{index}.xml.rels'))
                target = next(rel.get('Target') for rel in rels if rel.get('Id') == 'rId2')
                with Image.open(BytesIO(archive.read('ppt/' + target.removeprefix('../')))) as photo:
                    pixel = photo.getpixel((0, 0))
                    self.assertEqual(pixel.index(max(pixel)), channel)


if __name__ == '__main__':
    unittest.main()
