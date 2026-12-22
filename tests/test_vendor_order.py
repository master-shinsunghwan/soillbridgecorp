import json
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import workhub_delivery_app as app
import workhub_vendor_order as vo


def source(*rows):
    book = Workbook()
    for row in rows:
        book.active.append(row)
    output = BytesIO()
    book.save(output)
    return output.getvalue()


def modni(branch="파주", total=3):
    return source(["발주서"], [], [None, None, None, "발 신 : 모드니" + branch],
                  [None, None, None, "발주일자 : 2026-12-14"], [],
                  [None, None, None, "전표번호 : 0018"], list(vo.FORMATS["모드니"]),
                  ["0012345678901", "테스트 냄비 28cm", "인덕션", 3, 900],
                  [None, "[총합계]", None, total, 900])


class VendorOrderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.products = []
        config = patch.multiple(app, CONFIG_DIR=root, DB_PATH=root/"test.db",
                                ORDER_DOWNLOAD_DIR=root/"history", ORDER_DOWNLOAD_HISTORY_PATH=root/"history.json")
        config.start()
        self.addCleanup(config.stop)
        catalog = patch.object(app, "order_pack_products", return_value=self.products)
        catalog.start()
        self.addCleanup(catalog.stop)
        with app.connect_db() as db:
            app.workhub_cj_order.init(db)
            vo.init(db)
        db.close()
        self.details = dict(buyer="테스트 발주", receiver="테스트 지점", phone="010-0000-0000",
                            address="테스트로 1", payment="선불", manager="담당자", date="2026-12-15")
        self.fields = dict(file=("주문.xlsx", modni()))

    def call(self, stage="preview", **extra):
        return app.vendor_order_form(dict(self.fields, stage=stage, **extra), {"username": "QA"})

    def choice(self, preview, pack, **extra):
        return dict(version=preview["version"], choices=json.dumps({
            item["key"]: dict(pack=pack, code=item["code"], **extra) for item in preview["items"]
        }), details=json.dumps(self.details))

    def test_modni_autosave_shared_pack_separate_destinations_and_download(self):
        preview = self.call()
        self.assertEqual((preview["branch"], preview["slip"], preview["order_date"]), ("모드니파주", "0018", "2026-12-14"))
        self.assertEqual(preview["items"][0]["barcode"], "0012345678901")
        saved = self.call("pack", **self.choice(preview, 12))
        with self.assertRaisesRegex(ValueError, "변경"):
            self.call("pack", **self.choice(preview, 8))
        name, data = self.call("export", **self.choice(saved, 12), save_destination="1")
        self.assertEqual(app.order_download_path(app.list_order_downloads()[0]["id"]).read_bytes(), data)
        with ZipFile(BytesIO(data)) as files:
            self.assertEqual(len(files.namelist()), 2)
            form = load_workbook(BytesIO(files.read("발주모아_모드니파주_20261215.xlsx"))).active
            receipt = load_workbook(BytesIO(files.read("차량인수증_모드니파주_20261215.xlsx"))).active
            self.assertEqual((form.title, form["G6"].value, form["G7"].value), ("소일브릿지 발주서", "수량", 36))
            self.assertEqual((form["E7"].value, form["H7"].value), ("010-0000-0000", "테스트로 1"))
            self.assertIsNone(form["J7"].value)
            self.assertEqual(receipt["G8"].value, "36EA")
            self.assertEqual(receipt["J8"].value, "3박스\n(입수량 : 12EA)")
            self.assertIn("총 3박스", receipt["B23"].value)
            self.assertEqual(receipt["D26"].value, "테스트로 1")
        self.assertEqual(self.call()["destination"]["address"], "테스트로 1")
        self.fields["file"] = ("일산.xlsx", modni("일산"))
        other = self.call()
        self.assertEqual(other["items"][0]["saved"], 12)
        self.assertFalse(other["destination"])
        self.assertNotIn("memo", other["destination"])

    def test_incoming_conflict_requires_confirmation_and_once_never_changes_saved(self):
        self.fields["file"] = ("다트.xlsx", source(["상품명", "입수량", "박스"], ["테스트 냄비", 10, 2]))
        self.products.append(dict(name="테스트 냄비", code="P", qty=12))
        preview = self.call()
        self.assertEqual(preview["branch"], "다트")
        self.assertEqual(preview["items"][0]["code"], "P")
        for action in ("pack", "export"):
            with self.assertRaisesRegex(ValueError, "확인 요망"):
                self.call(action, **self.choice(preview, 10))
        with self.assertRaises(ValueError):
            self.call("pack", **self.choice(preview, 10, decision="once"))
        self.call("export", **self.choice(preview, 10, decision="once"))
        self.assertIsNone(self.call()["items"][0]["saved"])
        saved = self.call("pack", **self.choice(preview, 10, decision="save"))
        self.assertEqual(saved["items"][0]["saved"], 10)
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("export", **self.choice(saved, 12))
        self.call("export", **self.choice(saved, 12, decision="once"))
        self.assertEqual(self.call()["items"][0]["saved"], 10)
        self.assertEqual(self.products[0]["qty"], 12)

    def test_plant_lab_and_cartons(self):
        self.fields["file"] = ("식물.xlsx", source(["품목명[규격]", "발주수량(박스)"],
            ["제품A(5입) [28cm]", 30], ["제품B(12입) [18편수]", 10], ["제품C(6입) [26곰솥]", 10]))
        preview = self.call()
        self.assertEqual(preview["branch"], "주식회사 식물연구소")
        self.assertEqual([p["boxes"]*p["incoming"] for p in preview["items"]], [150, 120, 60])
        self.fields["file"] = ("변경.xlsx", source(["품목명[규격]", "발주수량(박스)"], ["제품A(5입)(6입)", 1]))
        with self.assertRaises(ValueError):
            self.call()

    def test_dart_each_size_requires_its_own_decision(self):
        large, small = "테스트 양면도마(대)", "테스트 양면도마(소)"
        self.fields["file"] = ("다트.xlsx", source(["상품명", "입수량", "박스"],
                                                       [large, 15, 1], [small, 26, 1]))
        self.products.extend([dict(name=large + "\n※ 단가 확인", code="L", qty=10),
                              dict(name=small, code="S", qty=10)])
        preview = self.call()
        a, b = preview["items"]
        self.assertEqual((a["code"], b["code"]), ("L", "S"))
        choices = {a["key"]: dict(pack=15, code="L", decision="once"),
                   b["key"]: dict(pack=10, code="S")}
        with self.assertRaisesRegex(ValueError, "3행.*확인 요망"):
            self.call("export", version=preview["version"], choices=json.dumps(choices),
                      details=json.dumps(self.details))
        self.assertEqual(app.list_order_downloads(), [])
        choices[b["key"]]["decision"] = "once"
        _, data = self.call("export", version=preview["version"], choices=json.dumps(choices),
                            details=json.dumps(self.details))
        with ZipFile(BytesIO(data)) as files:
            sheet = load_workbook(BytesIO(files.read("발주모아_다트_20261215.xlsx"))).active
            self.assertEqual((sheet["G7"].value, sheet["G8"].value), (15, 10))
        self.assertEqual(self.call()["version"], preview["version"])

    def test_modni_changed_spec_with_same_barcode_requires_confirmation(self):
        self.call("pack", **self.choice(self.call(), 12))
        self.fields["file"] = ("일산.xlsx", source(["발신 : 모드니일산"], list(vo.FORMATS["모드니"]),
                                                    ["0012345678901", "테스트 냄비 28cm", "가스용", 3, 900]))
        preview = self.call()
        self.assertTrue(preview["items"][0]["changed"])
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("export", **self.choice(preview, 12))

    def test_photo_is_a_draft_and_uses_the_same_comparison_as_excel(self):
        data = BytesIO()
        Image.new("RGB", (120, 80), "white").save(data, format="PNG")
        self.fields["file"] = ("카카오톡.png", data.getvalue())
        draft = dict(vendor="다트", rows=[dict(name="주방용품", incoming="15", boxes="3")])
        with patch.object(vo.image, "scan", return_value=draft) as scan:
            self.assertEqual(self.call("scan"), draft)
            with self.assertRaisesRegex(ValueError, "사진"):
                self.call(image_order=json.dumps(draft))
            draft["confirmed"] = True
            self.products.append(dict(name="주방용품", code="A", qty=10))
            self.fields["image_order"] = json.dumps(draft)
            preview = self.call()
            self.assertIsNone(preview["items"][0]["saved"])
            for stage in ("export", "pack"):
                with self.assertRaisesRegex(ValueError, "확인 요망"):
                    self.call(stage, **self.choice(preview, 15))
            self.assertEqual(app.list_order_downloads(), [])
            draft["rows"][0]["boxes"] = "4"
            self.fields["image_order"] = json.dumps(draft)
            with self.assertRaisesRegex(ValueError, "변경"):
                self.call("export", **self.choice(preview, 15, decision="once"))
            _, content = self.call("export", **self.choice(self.call(), 15, decision="once"))
            with ZipFile(BytesIO(content)) as files:
                form = load_workbook(BytesIO(files.read("발주모아_다트_20261215.xlsx"))).active
                self.assertEqual(form["G7"].value, 60)
            scan.assert_called_once()

    def test_photo_unknown_layout_is_editable_and_lab_pack_is_checked(self):
        data = BytesIO()
        Image.new("RGB", (120, 80), "white").save(data, format="JPEG")
        self.fields["file"] = ("사진.jpg", data.getvalue())
        self.assertEqual(self.call("scan")["rows"], [])
        row = dict(name="테스트 냄비 18편수", incoming="12", boxes="10")
        draft = dict(confirmed=True, vendor="주식회사 식물연구소", rows=[row])
        item = self.call(image_order=json.dumps(draft))["items"][0]
        self.assertEqual((item["source"], item["incoming"], item["boxes"]), (row["name"], 12, 10))
        for change in ({"name": "테스트(5입)"}, {"name": "=1+1"}, {"incoming": ""}, {"boxes": "0"}):
            with self.assertRaises(ValueError):
                self.call(image_order=json.dumps(dict(draft, rows=[dict(row, **change)])))
        self.fields["file"] = ("wrong.png", b"not an image")
        with self.assertRaisesRegex(ValueError, "이미지"):
            self.call("scan")

    def test_unreadable_digit_does_not_shift_later_rows(self):
        class Ocr:
            class Output:
                DICT = "dict"

            def image_to_data(self, strip, **options):
                pitch = strip.height // 3
                return dict(text=["10", "4"], left=[4, 4], top=[24, pitch * 2 + 24],
                            width=[8, 4], height=[8, 8])

        cells = [Image.new("L", (60, 18), 255)] * 3
        self.assertEqual(vo.image._column(Ocr(), cells, "eng", digits=True), ["10", "", "4"])

    def photo_preview(self, vendor="다트", **changes):
        row = dict(name="도마(대)", recognized="도먀(대)", incoming="15", read_pack="1", boxes="2")
        row.update(changes)
        draft = dict(confirmed=True, vendor=vendor, rows=[row])
        self.fields = dict(file=("발주.png", b"image"), image_order=json.dumps(draft))
        return self.call()

    def rescan(self, name="도먀(대)", incoming="15", boxes="8"):
        draft = dict(vendor="다트", rows=[dict(name=name, incoming=incoming, boxes=boxes)])
        with patch.object(vo.image, "scan", return_value=draft):
            return self.call("scan")["rows"][0]

    def test_photo_corrections_are_vendor_and_size_specific_and_never_reuse_boxes(self):
        preview = self.photo_preview()
        self.assertEqual(preview["auto_saved"], ["다트:도마(대)"])
        self.assertEqual(preview["items"][0]["saved"], 15)
        self.assertNotIn("defaults", self.rescan("도먀(소)"))
        self.photo_preview("주식회사 식물연구소", name="양면도마(대)", incoming="12")
        row = self.rescan("도먀 (대)", incoming="", boxes="19")
        self.assertEqual(row["boxes"], "19")
        self.assertEqual(row["defaults"], {
            "다트": {"name": "도마(대)", "pack": 15},
            "주식회사 식물연구소": {"name": "양면도마(대)", "pack": 12},
        })
        self.assertNotIn("auto_saved", self.photo_preview(read_pack="", boxes="19"))
        self.assertEqual(app.list_order_downloads(), [])

    def test_photo_changed_pack_requires_decision_even_after_rename(self):
        self.photo_preview()
        rescan = self.rescan(incoming="18")
        self.assertEqual((rescan["incoming"], rescan["defaults"]["다트"]["pack"]), ("18", 15))
        for name in ("도마(대)", "큰도마"):
            preview = self.photo_preview(name=name, incoming="18", read_pack="18")
            self.assertNotIn("auto_saved", preview)
            for stage in ("pack", "export"):
                with self.assertRaisesRegex(ValueError, "확인 요망"):
                    self.call(stage, **self.choice(preview, 18))
            self.call("export", **self.choice(preview, 18, decision="once"))
            self.assertEqual(self.rescan()["defaults"]["다트"], {"name": "도마(대)", "pack": 15})
        self.call("pack", **self.choice(preview, 18, decision="save"))
        self.assertEqual(self.rescan()["defaults"]["다트"], {"name": "큰도마", "pack": 18})

    def test_photo_unchanged_rows_not_learned_and_pack_only_change_recalled(self):
        preview = self.photo_preview(recognized="도마(대)", read_pack="15", boxes="9")
        self.assertNotIn("auto_saved", preview)
        self.assertNotIn("defaults", self.rescan("도마(대)"))
        self.photo_preview(recognized="도마(대)", read_pack="1")
        self.assertEqual(self.rescan("도마(대)")["defaults"]["다트"]["pack"], 15)
        self.photo_preview(recognized="다른도마", name="도마(대)", read_pack="15")
        self.assertEqual(self.rescan("다른도마")["defaults"]["다트"]["name"], "도마(대)")

    def test_photo_auto_save_respects_catalog_conflicts(self):
        self.products.append(dict(code="A", name="도마(대)", qty=10))
        preview = self.photo_preview()
        self.assertNotIn("auto_saved", preview)
        self.assertNotIn("defaults", self.rescan())
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("export", **self.choice(preview, 15))
        self.call("pack", **self.choice(preview, 15, decision="save"))
        self.assertEqual(self.rescan()["defaults"]["다트"]["pack"], 15)
        self.assertEqual(self.products[0]["qty"], 10)

    def test_older_photo_cannot_replace_a_newer_correction(self):
        self.photo_preview(previous=None)
        prior = self.rescan()["defaults"]["다트"]
        self.photo_preview(name="양면도마(대)", previous=prior)
        with self.assertRaisesRegex(ValueError, "변경"):
            self.photo_preview(name="이전 상품명", previous=prior)
        self.assertEqual(self.rescan()["defaults"]["다트"]["name"], "양면도마(대)")

    def test_multiline_catalog_fuzzy_match_must_be_approved_and_keep_model(self):
        self.fields["file"] = ("주문.xlsx", source(["품목명[규격]", "발주수량(박스)"],
            ["주방/가나다 냄비 18편수(12입) [18편수]", 10]))
        self.products.extend([dict(code="A", name="가나다\n냄비 18편수", qty=12),
                              dict(code="B", name="가나다\n냄비 26곰솥", qty=5)])
        preview = self.call()
        item = preview["items"][0]
        self.assertEqual(item["code"], "")
        self.assertEqual([p["code"] for p in item["options"]], ["A"])
        with self.assertRaises(ValueError):
            self.call("export", **self.choice(preview, 12))
        selected = {item["key"]: {"pack": 12, "code": "A"}}
        self.assertEqual(vo.validate_choices(preview, selected)[item["key"]]["name"], "가나다 냄비 18편수")

    def test_pack_mismatch_with_existing_cj_rule_cannot_be_silently_saved(self):
        self.products.append(dict(code="A", name="테스트 냄비 28cm", qty=12))
        with app.connect_db() as db:
            key = app.workhub_cj_order.pack_key(dict(name="테스트 냄비 28cm", code="A", option="기본"))
            db.execute("INSERT INTO cj_pack_sizes(product,pack,actor) VALUES(?,10,'qa')", (key,))
        db.close()
        preview = self.call()
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("pack", **self.choice(preview, 12))
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("export", **self.choice(preview, 10))

    def test_malformed_or_incomplete_data_blocked(self):
        preview = self.call()
        for value in (None, True, 0, 2.5, -1):
            with self.assertRaises(ValueError):
                self.call("pack", **self.choice(preview, value))
        with self.assertRaises(ValueError):
            self.call("export", version=preview["version"], choices="{}")
        for invalid in (modni(total=4), modni("기타"), source(["거래처"], ["기타"]),
                        source(["상품명","입수량","박스"], ["테스트",10,1.5])):
            self.fields["file"] = ("원본.xlsx", invalid)
            with self.assertRaises(ValueError):
                self.call()
        self.assertEqual(app.list_order_downloads(), [])
