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
            self.assertEqual(len([p for p in z.namelist() if p.startswith('ppt/media/product-')]), 3)
            for n in range(5):
                xml = ET.fromstring(z.read(f'ppt/slides/slide{n+1}.xml'))
                rels = ET.fromstring(z.read(f'ppt/slides/_rels/slide{n+1}.xml.rels'))
                self.assertEqual([r.get('Target') for r in rels if r.get('TargetMode') == 'External'],
                                 ['https://example.org/spec'])
                n = min(3, n)
                self.assertEqual(len(xml.findall('.//p:seq', NS)), n*2 if n > 1 else 0)
                self.assertEqual(len(xml.findall('.//p:pic', NS)), 1+(n*2 if n > 1 else n))
                tree = xml.find('p:cSld/p:spTree', NS)
                for shape in tree:
                    if shape.tag.split("}")[-1] in ("sp", "pic", "graphicFrame"):
                        self.assertEqual(shape.find("./*/*/*[@noMove='1']").get("noResize"), "1")
                tiles = [p for p in tree.findall("p:pic", NS)
                         if p.find("p:nvPicPr/p:cNvPr", NS).get("name").startswith("Tile")]
                def bounds(pic):
                    xf = pic.find("p:spPr/a:xfrm", NS)
                    off, size = xf.find("a:off", NS), xf.find("a:ext", NS)
                    return tuple(map(int, (off.get('x'),off.get('y'),size.get('cx'),size.get('cy'))))
                if n >= 2:
                    x, y, width, height = bounds(tiles[0])
                    self.assertAlmostEqual(x+width/2, 301*9525, delta=1)
                    self.assertTrue(all(y+height <= bounds(t)[1] for t in tiles[1:]))
                    for j, seq in enumerate(xml.findall(".//p:seq", NS)):
                        vals = [v.get('val') for v in seq.findall(".//p:set/p:to/p:strVal", NS)]
                        self.assertEqual(vals[1:], ["visible" if j % 2 else "hidden"]*n)
                if n == 3:
                    self.assertLess(bounds(tiles[1])[0], bounds(tiles[2])[0])
                ids = {node.get('id') for node in xml.findall('.//p:cNvPr', NS)}
                self.assertTrue(all(t.get('spid') in ids for t in xml.findall('.//p:spTgt', NS)))
                text = list(xml.itertext())
                self.assertEqual('품절' in text, n == 1)
                for value in ('3,300원', '5,000원', '본체', '1L', '세척', '간편하게 씻을 수 있습니다.'):
                    self.assertIn(value, text)

    def test_stock_notice_only_on_lead_image_for_sold_out_rows(self):
        states = ["판매중", "일시품절", "품절", "단종", "일시 품절", "품절"]
        rows = [dict(code=f"P-{i}", sale=state, images=[picture(k) for k in range(4)] if i < 5 else [])
                for i, state in enumerate(states)]
        with ZipFile(BytesIO(build_pptx(rows))) as z:
            for i in range(len(rows)):
                root = ET.fromstring(z.read(f'ppt/slides/slide{i+1}.xml'))
                objects = root.findall('.//p:cNvPr', NS)
                self.assertEqual(len(objects), len({o.get('id') for o in objects}))
                badges = [s for s in root.findall('.//p:sp', NS)
                          if s.find('p:nvSpPr/p:cNvPr', NS).get('name') == '대표 사진 품절 표시']
                self.assertEqual(len(badges), int(i in (1, 2, 4)))
                if badges:
                    self.assertEqual(badges[0].find('.//a:t', NS).text, '일시 품절')
                    pos = badges[0].find('p:spPr/a:xfrm/a:off', NS)
                    self.assertEqual(int(pos.get('x')), 64 * 9525)
                    self.assertGreaterEqual(int(pos.get('y')), 77 * 9525)

    def test_color_box_notice_is_separate_and_preserves_existing_slide(self):
        base = dict(code="P-11", images=[picture(i) for i in range(4)], supply_price=25000,
                    sale="일시품절", tax="부가세 포함", shipping="배송비 별도",
                    curated=dict(title="팬 세트", features=[["조리", "뚜껑 포함"]],
                                 spec=[["포장", "선택 가능"]], unit="세트당 공급가"))

        def slide(note, shipping="배송비 별도"):
            row = dict(base, name="팬 세트 " + note, shipping=shipping)
            with ZipFile(BytesIO(build_pptx([row]))) as z:
                return ET.fromstring(z.read("ppt/slides/slide1.xml"))

        for shipping in ("배송비 별도", "개별배송 포함", "카톤배송 포함"):
            for note in ("※컬러박스 추가 1,000원※", "칼라박스 추가 시 1000원", "컬러박스 선택시 +1,000원 추가"):
                with patch("workhub_product_search_pptx._color_box_notice"):
                    original = slide(note, shipping)
                root = slide(note, shipping)
                tree = root.find("p:cSld/p:spTree", NS)
                ids = [p.get("id") for p in tree.findall(".//p:cNvPr", NS)]
                self.assertEqual(len(ids), len(set(ids)))
                badges = [s for s in tree.findall("p:sp", NS)
                          if s.find("p:nvSpPr/p:cNvPr", NS).get("name") == "칼라박스 추가금"]
                self.assertEqual(len(badges), 1)
                self.assertEqual("".join(badges[0].itertext()).replace(" ", ""), "칼라박스+1,000원")
                self.assertEqual(len(badges[0].findall("p:txBody/a:p", NS)), 1 if shipping == "배송비 별도" else 2)
                tree.remove(badges[0])
                self.assertIn("25,000원", list(root.itertext()))
                self.assertEqual(ET.tostring(original), ET.tostring(root))
        for note in ("칼라박스 포함", "컬러박스 선택 불가", "택배비 추가 1,000원",
                     "컬러박스 추가 10,000원", "칼라박스 추가 1,500원", "칼라박스 추가 비용 별도"):
            self.assertNotIn("칼라박스 추가금", ET.tostring(slide(note), encoding="unicode"))

    def test_general_materials_use_current_terms_and_fall_back_after_edit(self):
        item = dict(code="SB-009", name="팬", model="A", photo=None, detailFiles=[],
                    qty=10, purchaseCost=12000, saleState="일시품절")
        payload = dict(codes=[item["code"]], tier=15, delivery="제외")
        entry = dict(name=item["name"], model=item["model"], composition="", description="",
                     mainFiles=[], detailFiles=[], photo=None, source=None,
                     copy=dict(title="IH 팬", features=[["IH", "인덕션"]], spec=[["구성", "팬"]],
                               brand="리빙아트", box="기프트박스"), count=2)
        with TemporaryDirectory() as folder, patch("workhub_product_search_export.catalog.items", return_value=[item]), \
                patch("workhub_product_search_export._photos", return_value=[]) as fetch:
            config = Path(folder)
            with ZipFile(config/"product_search_ppt_general.zip", "w") as z:
                z.writestr("SB-009/product.json", json.dumps(entry))
                for n in (1, 2):
                    z.writestr(f"SB-009/{n}.jpg", picture(n))
            row, = selected_rows(config, None, payload, for_ppt=True)
            fetch.assert_not_called()
            self.assertEqual(len(row["images"]), 2)
            self.assertEqual(row["supply_price"], 13800)
            self.assertEqual(row["sale"], "일시품절")
            with ZipFile(BytesIO(build_pptx([row]))) as z:
                xml = ET.fromstring(z.read("ppt/slides/slide1.xml"))
                self.assertIn("기프트박스", list(xml.itertext()))
                self.assertIn("+1,000원", list(xml.itertext()))
            source = {"SB-009": dict(spec="", features="", base_qty=10, pack=8,
                                     shipping="개별배송비 4,000원\n합포·카톤배송비 5,500원")}
            with patch("workhub_product_search_export._proposal_items", return_value=source):
                actual, = selected_rows(config, None, payload, for_ppt=True)
                self.assertEqual(actual["pack_qty"], 8)
                self.assertIn("개별 4,000원", actual["shipping"])
                self.assertIn("카톤 5,500원", actual["shipping"])
                other, = selected_rows(config, None, dict(payload, tier=20), for_ppt=True)
                self.assertEqual(other["pack_qty"], 10)
                self.assertNotIn("4,000원", other["shipping"])
            item["detailFiles"] = ["https://example.org/new"]
            self.assertNotIn("curated", selected_rows(config, None, payload, for_ppt=True)[0])
            item.update(detailFiles=[], revision=1)
            self.assertNotIn("curated", selected_rows(config, None, payload, for_ppt=True)[0])

    def test_materials_never_override_live_price_stock_or_new_edits(self):
        item = dict(code="EX-001", name="시료", model="M", ex=True, individual=3000,
                    soilbridgeQuote={"amount": 11500}, saleState="단종")
        payload = dict(codes=[item['code']], tier=20, delivery="개별")
        entry = dict(name=item['name'], model=item['model'], composition="", description="",
                     mainFiles=[], source=None, status="일시품절", copy={"title": "시료 M"})
        with TemporaryDirectory() as folder, patch("workhub_product_search_export.catalog.items", return_value=[item]):
            config = Path(folder)
            with ZipFile(config/"product_search_ppt_assets.zip", "w") as z:
                z.writestr("EX-001/product.json", json.dumps(entry))
                for n in range(1, 5):
                    z.writestr(f"EX-001/{n}.jpg", picture(n))

            def row():
                return selected_rows(config, None, payload, for_ppt=True)[0]
            approved = row()
            self.assertEqual(len(approved["images"]), 3)
            self.assertEqual(approved["supply_price"], 15000)
            self.assertEqual(approved["sale"], "단종")
            self.assertNotIn("curated", selected_rows(config, None, payload)[0])
            item["saleState"] = "미확인"
            self.assertEqual(row()["sale"], "일시품절")
            item["saleState"] = "판매중"
            self.assertEqual(row()["sale"], "")
            item["revision"] = 1
            self.assertNotIn("curated", row())
            item.update(revision=0, model="NEW")
            self.assertNotIn("curated", row())


if __name__ == "__main__":
    unittest.main()
