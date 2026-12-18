from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import sys
import unittest
from zipfile import ZipFile

from openpyxl import load_workbook
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import workhub_product_search_export as export


class SupplierDownloadTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.config = Path(folder.name)
        self.products = [
            dict(code=f'QA-{i}', name=f'상품 {i}', purchaseSupplier='한빛/상사', model='=A1',
                 purchaseCost=12345, carton=6000, individual=3000, qty=10, stockQty=0,
                 saleState='판매중', costBasis='부가세 포함', restriction='내부판매조건')
            for i in range(23)
        ]
        mock = patch.object(export.catalog, 'items', return_value=self.products + [
            dict(code='QA-99', name='다른 상품', purchaseSupplier='다른 곳')])
        mock.start()
        self.addCleanup(mock.stop)
        self.form = dict(codes=[p['code'] for p in self.products], tier=15, delivery='카톤',
                         supplier='한빛/상사', audience='customer', scope='all')

    def run_export(self, **changes):
        return export.generate(self.config, None, dict(self.form, **changes), 'xlsx')

    def test_customer_all_pages_without_cost_or_supplier(self):
        image = BytesIO()
        Image.new('RGB', (160, 120), 'white').save(image, 'JPEG')
        self.products[0].update(photo='/api/product-search/media/'+'a'*64+'/thumb',
                                mainFiles=['https://example.org/1.jpg'])
        with patch.object(export.catalog, 'image', return_value=('image/jpeg', image.getvalue())), \
                patch.object(export.catalog, 'download_remote_image') as remote:
            data, name = self.run_export()
            remote.assert_not_called()
        self.assertNotIn('한빛', name)
        book = load_workbook(BytesIO(data))
        self.addCleanup(book.close)
        sheet = book.active
        self.assertEqual(sheet.freeze_panes, 'F3')
        self.assertEqual(sheet.auto_filter.ref, 'A2:Q25')
        self.assertEqual(len(sheet._images), 1)
        self.assertEqual(sheet['J3'].value, 14800)
        self.assertEqual(sheet['C25'].value, 'QA-22')
        self.assertEqual(sheet['D3'].data_type, 's')
        values = str(list(sheet.values))
        for private in ('한빛', '12345', '내부판매조건', '다른 상품'):
            self.assertNotIn(private, values)

    def test_verified_ppt_image_fallback_respects_revision(self):
        item = self.products[0]
        item.update(code='EX-028', ex=True, model='A1', revision=0)
        image = BytesIO()
        Image.new('RGB', (160, 120), 'white').save(image, 'JPEG')
        entry = dict(name=item['name'], model='A1', composition='', description='', revision=0,
                     mainFiles=[], source=None, copy={}, count=1)
        with ZipFile(self.config/'product_search_ppt_assets.zip', 'w') as z:
            z.writestr('EX-028/product.json', json.dumps(entry))
            z.writestr('EX-028/1.jpg', image.getvalue())
        order = dict(self.form, scope='filtered', codes=['EX-028'])
        row, = export.selected_rows(self.config, None, order)
        self.assertEqual(row['image'], image.getvalue())
        self.assertNotIn('curated', row)
        item['revision'] = 1
        row, = export.selected_rows(self.config, None, order)
        self.assertIsNone(row['image'])

    def test_internal_filtered_order_and_stock(self):
        self.products[1].update(purchaseCost=None, individualBlocked=True, cartonFallback=True,
                                saleState='단종', stockQty=None)
        data, name = self.run_export(audience='internal', scope='filtered', codes=['QA-1', 'QA-0'])
        self.assertIn('내부관리용', name)
        self.assertNotIn('/', name)
        book = load_workbook(BytesIO(data))
        self.addCleanup(book.close)
        sheet = book.active
        self.assertIn('매입가 포함', sheet['A1'].value)
        self.assertEqual(sheet.max_row, 5)
        self.assertEqual([sheet[f'A{i}'].value for i in (4, 5)], ['QA-1', 'QA-0'])
        self.assertEqual(sheet['C5'].value, '한빛/상사')
        self.assertEqual(sheet['D5'].data_type, 's')
        self.assertEqual([sheet[f'{c}5'].value for c in 'EFGHIJK'],
                         [12345, 14800, 3000, 6000, 10, '판매중', 0])
        self.assertEqual([sheet[f'{c}4'].value for c in 'EFGHJK'],
                         ['확인 필요', '확인 필요', '불가', '별도 요금 미확인', '단종', '확인 필요'])
        self.assertIn('내부판매조건', sheet['N5'].value)

    def test_exclusive_quote_is_not_the_purchase_price(self):
        self.products[0].update(ex=True, importCost={'unit': 7100}, soilbridgeQuote={'amount': 9500})
        self.products[1].update(ex=True, soilbridgeQuote={'amount': 9500})
        data, _ = self.run_export(audience='internal', delivery='제외')
        book = load_workbook(BytesIO(data))
        self.addCleanup(book.close)
        self.assertEqual([book.active[c].value for c in ('E4','F4','E5','F5')],
                         [7100, 9500, '확인 필요', 9500])

    def test_unassigned_is_separate_from_named_suppliers(self):
        self.products[0]['purchaseSupplier'] = ''
        self.products[1]['purchaseSupplier'] = '매입처 미기재'
        data, _ = self.run_export(audience='internal', supplier='매입처 확인 필요', codes=['QA-0', 'QA-1'])
        book = load_workbook(BytesIO(data))
        self.addCleanup(book.close)
        self.assertEqual([book.active[f'C{i}'].value for i in (4, 5)], ['매입처 확인 필요'] * 2)
        with self.assertRaises(ValueError):
            self.run_export(scope='filtered', codes=['QA-1'])

    def test_reject_missing_mixed_or_stale_selection(self):
        for args in [dict(audience=''), dict(supplier=''), dict(scope='unexpected'), dict(codes=[]),
                     dict(codes=['QA-1']), dict(scope='filtered', codes=['QA-1','QA-99']),
                     dict(scope='filtered', codes=['QA-1','QA-1']), dict(scope='filtered', codes=['gone'])]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.run_export(**args)
        with self.assertRaises(ValueError):
            export.generate(self.config, None, self.form, 'pptx')


if __name__ == '__main__':
    unittest.main()
