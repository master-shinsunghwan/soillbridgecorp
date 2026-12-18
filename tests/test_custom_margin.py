"""Custom pricing on cost or sale price, with freight added per unit."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile
import sys
import unittest

from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import workhub_product_search_export as export
import workhub_proposal_requests as request


class CustomMarginTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.config = Path(temp.name)
        self.product = dict(code='QA-1', name='스텐 팬', purchaseSupplier='가상매입처',
                            purchaseCost=20000, individual=3000, carton=6000, qty=10)
        self.payload = dict(tier=17.5, delivery='카톤', codes=['QA-1'])
        items = patch.object(export.catalog, 'items', return_value=[self.product])
        items.start()
        self.addCleanup(items.stop)

    def test_decimal_rounding_and_anchored_prices(self):
        for tier, expected in [(0, 20000), (7, 21400), (10, 22000), (15, 23000),
                               (17.5, 23500), (17.51, 23600), (20, 24000), (100, 40000)]:
            self.assertEqual(export.unit_supply(self.product, tier, '제외'), expected)
        # Exactly on a 100-won boundary: floating-point multiplication must not add 100.
        self.assertEqual(export.unit_supply(dict(self.product, purchaseCost=1000000), 12.34, '제외'), 1123400)
        anchored = dict(self.product, soilbridgeQuote={'amount': 23000})
        self.assertEqual(export.unit_supply(anchored, 17.5, '카톤'), 24100)
        self.assertEqual(export.unit_supply(anchored, 17.5, '개별'), 26500)

    def test_sale_price_shipping_and_base_quote(self):
        item = dict(self.product, purchaseCost=10000, carton=4000, qty=20)
        for product in (item, dict(item, soilbridgeQuote={'amount': 11500}),
                        dict(item, ex=True, importCost={'unit': 10000})):
            for mode, cost, sale in [('제외', 12000, 12500), ('개별', 15000, 15500), ('카톤', 12200, 12700)]:
                self.assertEqual(export.unit_supply(product, 20, mode), cost)
                self.assertEqual(export.unit_supply(product, 20, mode, 'cost'), cost)
                self.assertEqual(export.unit_supply(product, 20, mode, 'sale'), sale)
                terms = request.terms(dict(self.payload, delivery=mode, marginBasis='sale', tier=20,
                                           vat='포함', maxItems=1, exception=0, tiers=[dict(low=sale, high=sale)]))
                self.assertEqual(request.candidate(product, terms)['price'], sale)
        self.assertEqual(export.unit_supply(product, 15, '제외', 'sale'), 11800)
        self.assertEqual(export.unit_supply(item, 0, '카톤', 'sale'), 10200)
        self.assertEqual(export.unit_supply(item, 99.99, '제외', 'sale'), 100000000)
        self.assertIsNone(export.unit_supply(dict(item, qty=None), 20, '카톤', 'sale'))
        self.assertIsNone(export.unit_supply(dict(item, carton=None), 20, '카톤', 'sale'))
        self.assertEqual(export.unit_supply(dict(item, qty=12), 20, '카톤', 'sale'), 12900)
        self.assertEqual(request.prices(dict(item, qty=12), terms)[0], 12900)

    def test_sale_price_exports_and_no_label_collision(self):
        self.product['soilbridgeQuote'] = {'amount': 23000}
        form = dict(self.payload, tier=15, marginBasis='sale', delivery='제외')
        with patch.object(export, '_proposal_items', return_value={'QA-1': {'sections': [], 'shipping': 'A 기준'}}):
            row = export.selected_rows(self.config, None, form)[0]
            self.assertNotIn('approved_shipping', row)
            self.assertEqual(row['supply_price'], 23600)
        form.update(tier=20, delivery='카톤')
        data, _ = export.generate(self.config, None, form, 'pptx')
        with ZipFile(BytesIO(data)) as z:
            text = ' '.join(ElementTree.fromstring(z.read('ppt/slides/slide1.xml')).itertext())
            self.assertIn('25,600', text)
            self.assertNotIn('판매가 기준', text)
        for audience in ('customer', 'internal'):
            form.update(audience=audience, supplier='가상매입처', scope='all')
            data, _ = export.generate(self.config, None, form, 'xlsx')
            book = load_workbook(BytesIO(data))
            self.addCleanup(book.close)
            if audience == 'internal':
                self.assertIn('판매가 기준(20%)', book.active['A2'].value)
                self.assertEqual(book.active['F4'].value, 25600)
            else:
                self.assertEqual(book.active['J3'].value, 25600)
                self.assertNotIn('판매가 기준', str(list(book.active.values)))

    def test_sale_margin_rejects_invalid_basis_and_one_hundred(self):
        for basis, rate in [('sale', 100), ('sale', 99.991), ('other', 15), (None, 10), ([], 0)]:
            form = dict(self.payload, tier=rate, marginBasis=basis, vat='포함', maxItems=3,
                        exception=0, tiers=[dict(low=0, high=30000)])
            for fn in (lambda: request.terms(form), lambda: export.generate(self.config, None, form, 'xlsx')):
                with self.subTest(basis=basis, rate=rate), self.assertRaisesRegex(ValueError, '마진율'):
                    fn()

    def test_negotiation_is_per_item_and_not_part_of_the_supplier_list(self):
        self.product['costBasis'] = '과세·부가세 포함'
        other = dict(self.product, code='QA-2', name='다른 팬')
        deal = dict(amount=21025, vat='별도', delivery='개별')
        form = dict(self.payload, codes=['QA-1', 'QA-2'], negotiated={'QA-1': deal})
        with patch.object(export.catalog, 'items', return_value=[self.product, other]):
            data, _ = export.generate(self.config, None, form, 'xlsx')
            book = load_workbook(BytesIO(data), data_only=True)
            self.addCleanup(book.close)
            self.assertEqual(book.active['J3'].value, 21025)
            self.assertIn('개별', book.active['K3'].value)
            self.assertEqual(book.active['Q3'].value, '부가세 별도')
            self.assertEqual(book.active['J4'].value, 24100)
            self.assertEqual(book.active['Q4'].value, '부가세 포함')
            data, _ = export.generate(self.config, None, form, 'pptx')
            with ZipFile(BytesIO(data)) as z:
                text = ' '.join(ElementTree.fromstring(z.read('ppt/slides/slide1.xml')).itertext())
                self.assertIn('21,025', text)
                self.assertIn('별도', text)
                self.assertNotIn('가상매입처', text)
        with self.assertRaises(ValueError):
            export.selected_rows(self.config, None, dict(form, supplier='가상매입처', audience='customer', scope='all'))
        self.assertEqual(export.selected_rows(self.config, None, self.payload)[0]['supply_price'], 24100)

    def test_invalid_negotiation(self):
        self.product['costBasis'] = '과세·부가세 포함'
        deal = dict(amount=21025, vat='별도', delivery='개별')
        for bad in [None, [], {'QA-2': deal}, {'QA-1': None}, {'QA-1': {}},
                    *[{'QA-1': dict(deal, **d)} for d in (
                        dict(amount=0), dict(amount=True), dict(amount=12.5), dict(vat='면세'),
                        dict(delivery='없음'), dict(other=1))]]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                export.selected_rows(self.config, None, dict(self.payload, negotiated=bad))
        self.product['costBasis'] = ''
        with self.assertRaises(ValueError):
            export.selected_rows(self.config, None, dict(self.payload, negotiated={'QA-1': deal}))

    def test_supplier_customer_and_internal(self):
        for audience in ('customer', 'internal'):
            form = dict(self.payload, supplier='가상매입처', audience=audience, scope='all')
            data, _ = export.generate(self.config, None, form, 'xlsx')
            book = load_workbook(BytesIO(data))
            self.addCleanup(book.close)
            if audience == 'internal':
                self.assertIn('17.5%', book.active['A2'].value)
                self.assertEqual(book.active['F4'].value, 24100)
            else:
                self.assertEqual(book.active['J3'].value, 24100)
                self.assertNotIn('17.5%', str(list(book.active.values)))
                self.assertNotIn('가상매입처', str(list(book.active.values)))

    def test_selected_pptx(self):
        data, _ = export.generate(self.config, None, self.payload, 'pptx')
        with ZipFile(BytesIO(data)) as z:
            slide = ElementTree.fromstring(z.read('ppt/slides/slide1.xml'))
            text = ' '.join(slide.itertext())
            self.assertIn('24,100', text)
            self.assertNotIn('17.5%', text)

    def test_proposal_uses_exact_decimals_and_existing_vat_freight_order(self):
        criteria = request.terms(dict(self.payload, vat='포함', maxItems=3, exception=0,
                                      tiers=[dict(low=24000, high=24200)]))
        self.assertEqual(request.candidate(self.product, criteria)['price'], 24100)
        anchored = dict(self.product, soilbridgeQuote={'amount': 23000})
        self.assertEqual(request.prices(anchored, criteria)[0], 24100)
        vat = dict(self.product, costBasis='VAT 별도', individual=3850)
        self.assertEqual(request.prices(vat, dict(criteria, delivery='개별'))[0], 29750)
        self.assertEqual(request.prices(self.product, dict(criteria, tier=0))[0], 20600)

    def test_invalid_margins_rejected_in_both_workflows(self):
        for value in (-1, True, '15', '', None, [], 5.555, 100.01, float('nan'), float('inf')):
            form = dict(self.payload, tier=value, vat='포함', maxItems=3, exception=0,
                        tiers=[dict(low=0, high=30000)])
            for fn in (lambda: request.terms(form), lambda: export.generate(self.config, None, form, 'xlsx')):
                with self.subTest(value=value), self.assertRaisesRegex(ValueError, '마진율'):
                    fn()


if __name__ == '__main__':
    unittest.main()
