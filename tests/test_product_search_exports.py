from io import BytesIO
import json
from pathlib import Path
import re
import sqlite3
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
        anchored = {**regular, 'ex': True, 'soilbridgeQuote': {'amount': 9500}}
        self.assertEqual([unit_supply(anchored, tier, '제외') for tier in (10, 15, 20)], [9100, 9500, 10000])
        self.assertIsNone(unit_supply({**regular, 'individualBlocked': True}, 15, '개별'))
        self.assertIsNone(unit_supply({**regular, 'ex': True, 'soilbridgeQuote': {'amount': None}}, 15, '제외'))

    def test_catalog_a_price_is_rounded_before_freight_and_exclusive_is_already_marked_up(self):
        p = dict(purchaseCost=5700, soilbridgeQuote={'amount':9500}, individual=3000, carton=4100, qty=20)
        self.assertEqual([unit_supply(p,15,d) for d in ('제외','개별','카톤')], [6600,9600,6900])
        self.assertEqual([unit_supply(dict(p,ex=True),15,d) for d in ('제외','개별','카톤')], [9500,12500,9800])
        self.assertEqual(unit_supply(dict(p,individualBlocked=True),15,'제외'),6600)
        self.assertIsNone(unit_supply(dict(p,individualBlocked=True),15,'개별'))
        self.assertEqual(unit_supply(dict(p,purchaseCost=None),15,'제외'),9500)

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
            self.assertEqual([sheet.row_dimensions[row].height for row in range(1, 5)], [149, 39, 114, 114])
            self.assertIsNone(sheet['A1'].value)
            self.assertEqual(sheet['D1'].value, '(주)소일브릿지\n\n상품 제안서')
            self.assertIn('D1:Q1', sheet.merged_cells)
            self.assertEqual(sheet['D1'].alignment.horizontal, 'center')
            self.assertEqual(sheet.freeze_panes, 'F3')
            self.assertEqual(sheet.auto_filter.ref, 'A2:Q4')
            self.assertEqual(sheet['H3'].value, '＊ 용량 : 60L')
            self.assertEqual(sheet['I3'].value, '■ 넉넉한 수납\n■ 손쉬운 이동')
            self.assertIsNone(sheet['I4'].value)
            self.assertNotEqual(sheet['H3'].fill.fgColor, sheet['I3'].fill.fgColor)
            self.assertEqual(len(sheet._images), 2)
            self.assertEqual(sheet._images[0].anchor._from.col, 0)
            product_anchor = sheet._images[1].anchor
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
                self.assertIn('상품 및 배송 정보', text)
                self.assertIn(row['code'], text)
                self.assertNotIn('■ SPEC.', text)
                self.assertNotIn('단독상품', text)
            first = ElementTree.fromstring(deck.read(slides[0]))
            paragraphs = [node.text for node in first.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}t')]
            self.assertLess(paragraphs.index('제품 특장점'), paragraphs.index('구성 및 상세 사양'))
            self.assertLess(paragraphs.index('구성 및 상세 사양'), paragraphs.index('상품 및 배송 정보'))
            self.assertIn('넉넉한 수납', paragraphs)
            self.assertIn('손쉬운 이동', paragraphs)
            self.assertIn('용량', paragraphs)
            self.assertIn('60L', paragraphs)
            self.assertEqual(len(first.findall('.//{*}tbl')), 2)
            self.assertEqual(len(first.findall('.//{*}buChar')), 2)

    def test_calculation_fallback_is_not_advertised_as_a_second_shipping_fee(self):
        item = dict(code='A', name='단품', qty=1, individual=4000, carton=4000, cartonFallback=True,
                    purchaseCost=9000, mainFiles=[], detailFiles=[], gallery=[])
        payload = dict(codes=['A'], tier=15, delivery='제외')
        with TemporaryDirectory() as folder, patch('workhub_product_search.items', return_value=[item]):
            data, _ = generate(Path(folder), None, payload, 'xlsx')
        book = load_workbook(BytesIO(data))
        self.assertEqual(book.active['K3'].value, '개별배송비  4,000원')
        self.assertEqual(unit_supply(item, 15, '카톤'), unit_supply(item, 15, '개별'))
        book.close()

    def test_offer_has_separate_fees_safe_links_and_specification_fields(self):
        rows = [dict(name='=원본', code='QA-03', notes='단종', composition='＊구성: 본체',
                     description='■ 가벼운 손잡이\n■ 용량 : 1L',
                     shipping='배송비 별도 · 개별 3,300원/건 / 카톤 5,000원/박스',
                     main_links=['https://example.org/first.jpg', 'https://example.org/second.jpg'],
                     detail_link='https://example.org/details.jpg'),
                dict(name='단일 요금', shipping='배송비 별도 · 개별 4,000원/건',
                     main_link='file:///private', description='■ 접이식')]
        data = build_xlsx(rows)
        book = load_workbook(BytesIO(data), rich_text=True)
        sheet = book.active
        self.assertEqual(sheet['B3'].data_type, 's')
        self.assertEqual(str(sheet['H3'].value), '＊ 구성 : 본체\n＊ 용량 : 1L')
        self.assertEqual(str(sheet['I3'].value), '■ 가벼운 손잡이')
        self.assertIsNone(sheet['H3'].hyperlink)
        self.assertIsNone(sheet['I3'].hyperlink)
        self.assertEqual(str(sheet['K3'].value), '개별배송비  3,300원\n\n합포·카톤배송비  5,000원')
        self.assertEqual([part.font.color.rgb for part in sheet['K3'].value], ['FF1B60BD','FFD03942'])
        self.assertNotIn('카톤', str(sheet['K4'].value))
        self.assertIsNone(sheet['N4'].hyperlink)
        self.assertEqual(sheet['P3'].hyperlink.target, 'https://example.org/details.jpg')
        with ZipFile(BytesIO(data)) as obj:
            self.assertNotIn(b'file://', obj.read('xl/worksheets/_rels/sheet1.xml.rels'))
            self.assertIn(b'second.jpg', obj.read('xl/drawings/_rels/drawing1.xml.rels'))
        book.close()

    def test_merged_source_title_and_required_notice(self):
        group = [4, '(주)소일브릿지(SOILBRIDGE)\n\n신제품 추가', None]
        other = [17, '(주)소일브릿지(SOILBRIDGE)\n\n토기 일본 도자기', '판매 전 협의 필요']
        for sections, title, end, notice in [
            ([[other, group], [group]], group[1], 'Q', None),
            ([[other]], other[1], 'M', other[2]),
            ([[group], [other]], '(주)소일브릿지\n\n상품 제안서', 'Q', None)
        ]:
            data = build_xlsx([dict(name='상품', sections=values) for values in sections])
            book = load_workbook(BytesIO(data))
            sheet = book.active
            self.assertEqual(sheet['D1'].value, title)
            self.assertIn('D1:'+end+'1', sheet.merged_cells)
            self.assertEqual(sheet['N1'].value, notice)
            self.assertIsNone(sheet['C1'].value)
            book.close()

    def test_catalog_approval_applies_to_excel_without_repricing_other_tiers(self):
        item = dict(code='QA', name='상품', qty=5, ex=True, purchaseCost=11100,
                    soilbridgeQuote={'amount': 12770}, individual=4500, carton=5500)
        section = [4, '(주)소일브릿지(SOILBRIDGE)\n\n신제품 추가', None]
        source = dict(sections=[section], spec='＊ 용량 : 1.5L', features='■ 유리 몸체',
                      base_qty=5, pack=12, shipping='개별배송비  4,000원')
        with TemporaryDirectory() as folder, \
                patch('workhub_product_search_export.catalog.items', return_value=[item]), \
                patch('workhub_product_search_export._photos', return_value=[]):
            config = Path(folder)
            with sqlite3.connect(config / 'product_search.sqlite') as conn:
                conn.execute('create table proposal_items(code text, data text)')
                conn.execute('insert into proposal_items values(?,?)', ('QA', json.dumps(source)))
            conn.close()
            for delivery, amount, qty in [('제외', 12770, 12), ('카톤', 13900, 5)]:
                payload = dict(codes=['QA'], tier=15, delivery=delivery)
                data, _ = generate(config, None, payload, 'xlsx')
                book = load_workbook(BytesIO(data))
                sheet = book.active
                self.assertEqual(sheet['D1'].value, section[1])
                self.assertEqual(sheet['J3'].value, amount)
                self.assertEqual(sheet['L3'].value, qty)
                self.assertEqual(sheet['H3'].value, source['spec'])
                if delivery == '제외':
                    self.assertEqual(sheet['K3'].value, source['shipping'])
                book.close()

    def test_specs_are_separated_from_features_and_reuse_catalog_composition(self):
        features, specs = proposal_detail_sections({
            'description': '■ 정격전압 220-240V\n● 다루기 쉬운 손잡이\n    세척에도 편리합니다.\n사이즈: 30cm\n■ 제품의 특성 및 장점\n★ 접이식 보관',
            'composition': '구성 : 본체',
        })
        self.assertEqual(features, ['1. 다루기 쉬운 손잡이 세척에도 편리합니다.', '2. 접이식 보관'])
        self.assertEqual(specs, ['▶ 정격전압 : 220-240V', '▶ 사이즈 : 30cm'])
        _, specs = proposal_detail_sections({'description': '★ 손쉬운 이동', 'composition': '제품 구성: 본체\n2.5kg'})
        self.assertEqual(specs, ['▶ 제품 구성 : 본체', '▶ 2.5kg'])

    def test_ppt_and_xlsx_prefer_registered_main_even_for_exclusive_products(self):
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

        expected_xlsx = (0, 1, 2, 2, 2, 0, 0)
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
            for index, channel in enumerate((0, 1, 1, 2, 2, 0, 0), 1):
                rels = ElementTree.fromstring(archive.read(f'ppt/slides/_rels/slide{index}.xml.rels'))
                target = next(rel.get('Target') for rel in rels if rel.get('Id') == 'rId2')
                with Image.open(BytesIO(archive.read('ppt/' + target.removeprefix('../')))) as photo:
                    pixel = photo.getpixel((0, 0))
                    self.assertEqual(pixel.index(max(pixel)), channel)


if __name__ == '__main__':
    unittest.main()
