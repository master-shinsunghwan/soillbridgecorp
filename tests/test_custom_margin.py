"""The custom margin is a percentage on cost, using each workflow's shipping rules."""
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
