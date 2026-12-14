"""Regression checks for the landscape offer and the optional approved photo set."""
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from workhub_product_search_export import selected_rows
from workhub_product_search_pptx import build_pptx, NS


def picture(index):
    buf = BytesIO()
    Image.new("RGB", (110, 60+index*15), (index*30, 85, 123)).save(buf, "JPEG")
    return buf.getvalue()


class LandscapeTests(unittest.TestCase):
    def test_gallery_and_links_follow_available_images(self):
        photos = [picture(i) for i in range(4)]
        rows = [dict(name="제안 상품", code=f"P-{n}", images=photos[:n]*2, supply_price=10000,
                     category="생활용품", description="■ 세척: 간편하게 씻을 수 있습니다.\n■ 용량 : 1L",
                     composition="구성 : 본체", main_link="file:///private",
                     detail_link="https://example.org/spec", sale="품절" if n == 1 else "",
                     shipping="배송비 별도 · 개별 3,300원/건 / 카톤 5,000원/박스")
                for n in range(5)]
        with ZipFile(BytesIO(build_pptx(rows))) as z:
            self.assertIsNone(z.testzip())
            size = ET.fromstring(z.read('ppt/presentation.xml')).find('p:sldSz', NS)
            self.assertEqual(int(size.get('cx'))*9, int(size.get('cy'))*16)
            self.assertEqual(len([p for p in z.namelist() if p.startswith('ppt/media/product-')]), 4)
            for n in range(5):
                xml = ET.fromstring(z.read(f'ppt/slides/slide{n+1}.xml'))
                rels = ET.fromstring(z.read(f'ppt/slides/_rels/slide{n+1}.xml.rels'))
                self.assertEqual([r.get('Target') for r in rels if r.get('TargetMode') == 'External'],
                                 ['https://example.org/spec'])
                self.assertEqual(len(xml.findall('.//p:seq', NS)), n*2 if n > 1 else 0)
                self.assertEqual(len(xml.findall('.//p:pic', NS)), 1+(n*2 if n > 1 else n))
                ids = {node.get('id') for node in xml.findall('.//p:cNvPr', NS)}
                self.assertTrue(all(t.get('spid') in ids for t in xml.findall('.//p:spTgt', NS)))
                text = list(xml.itertext())
                self.assertEqual('품절' in text, n == 1)
                for value in ('3,300원', '5,000원', '본체', '1L', '세척', '간편하게 씻을 수 있습니다.'):
                    self.assertIn(value, text)

    def test_materials_never_override_live_price_stock_or_new_edits(self):
        item = dict(code="EX-001", name="시료", model="M", ex=True, individual=3000,
                    soilbridgeQuote={"amount": 11500}, saleState="단종")
        payload = dict(codes=[item['code']], tier=20, delivery="개별")
        entry = dict(name=item['name'], model=item['model'], composition="", description="",
                     mainFiles=[], source=None, copy={"title": "시료 M"})
        with TemporaryDirectory() as folder, patch("workhub_product_search_export.catalog.items", return_value=[item]):
            config = Path(folder)
            with ZipFile(config/"product_search_ppt_assets.zip", "w") as z:
                z.writestr("EX-001/product.json", json.dumps(entry))
                for n in range(1, 5):
                    z.writestr(f"EX-001/{n}.jpg", picture(n))

            def row():
                return selected_rows(config, None, payload, for_ppt=True)[0]
            approved = row()
            self.assertEqual(len(approved["images"]), 4)
            self.assertEqual(approved["supply_price"], 15000)
            self.assertEqual(approved["sale"], "단종")
            self.assertNotIn("curated", selected_rows(config, None, payload)[0])
            item["revision"] = 1
            self.assertNotIn("curated", row())
            item.update(revision=0, model="NEW")
            self.assertNotIn("curated", row())


if __name__ == "__main__":
    unittest.main()
