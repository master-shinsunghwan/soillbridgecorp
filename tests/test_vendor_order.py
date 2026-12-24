import importlib.util
import json
import os
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit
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

    def test_text_cartons_and_pieces_preserve_exact_quantities(self):
        rows = [dict(name="냄비", incoming="10", count="2", unit="box"),
                dict(name="냄비", count="3", unit="ea"),
                dict(name="도마", count="5", unit="ea")]
        draft = dict(confirmed=True, branch="다트", rows=rows)
        self.fields = dict(text_order=json.dumps(draft))
        preview = self.call()
        pan, board = preview["items"]
        self.assertEqual((pan["boxes"], pan["pieces"], pan["incoming"]), (2, 3, 10))
        options = {pan["key"]: {"pack": 10}, board["key"]: {"pack": 0}}
        with self.assertRaises(ValueError):
            self.call("pack", version=preview["version"], choices=json.dumps(options))
        _, data = self.call("export", version=preview["version"], choices=json.dumps(options),
                            details=json.dumps(self.details))
        with ZipFile(BytesIO(data)) as files:
            form = load_workbook(BytesIO(files.read("발주모아_다트_20261215.xlsx"))).active
            receipt = load_workbook(BytesIO(files.read("차량인수증_다트_20261215.xlsx"))).active
            self.assertEqual([form[f"G{i}"].value for i in range(7, 10)], [20, 3, 5])
            self.assertIn("총 2박스 + 8개", receipt["B13"].value)
        rows[1]["unit"] = "box"
        with self.assertRaisesRegex(ValueError, "변경"):
            self.call("export", text_order=json.dumps(draft), version=preview["version"],
                      choices=json.dumps(options), details=json.dumps(self.details))

    def test_text_reuses_vendor_rules_and_checks_pack_conflicts(self):
        self.photo_preview()
        row = dict(name="도먀(대)", count="2", unit="box")
        draft = dict(branch="다트", rows=[row])
        self.fields = dict(text_order=json.dumps(draft))
        defaults = self.call("scan")["rows"][0]["defaults"]
        self.assertEqual(defaults, {"다트": {"name": "도마(대)", "pack": 15}})
        other = self.call("scan", text_order=json.dumps(dict(draft, branch="주식회사 식물연구소")))
        self.assertNotIn("defaults", other["rows"][0])
        row.update(recognized=row["name"], name="도마(대)", previous=defaults["다트"], incoming="12")
        self.fields = dict(text_order=json.dumps(dict(draft, confirmed=True)))
        preview = self.call()
        self.assertNotIn("auto_saved", preview)
        with self.assertRaisesRegex(ValueError, "확인 요망"):
            self.call("export", **self.choice(preview, 12))
        self.call("export", **self.choice(preview, 12, decision="once"))
        self.assertEqual(self.rescan()["defaults"]["다트"]["pack"], 15)

    def test_register_text_branch_once_and_limit_contact_suggestions(self):
        self.fields = {}
        self.assertTrue(self.call("add_branch", name="  ABC  본점 ")["created"])
        self.assertEqual(self.call("add_branch", name="abc본점"),
                         dict(branch="ABC 본점", created=False, branches=["ABC 본점"]))
        self.assertEqual(self.call("add_branch", name="모드니 파주")["branch"], "모드니파주")
        for name in ("", "모드니", "사:업", "업/체", "..", "＝1+1", "a\nb", "A"*61):
            with self.assertRaises(ValueError):
                self.call("add_branch", name=name)
        with app.connect_db() as db:
            db.execute("CREATE TABLE vendor_contacts(vendor_type TEXT,vendor_name TEXT,email TEXT)")
            db.executemany("INSERT INTO vendor_contacts VALUES(?,?,?)",
                           [("purchase", "매입처", "buy@example.org"), ("sales", "매출처", "sales@example.org")])
        db.close()
        self.assertEqual(self.call("branches"), dict(branches=["ABC 본점"], suggestions=[]))
        result = app.vendor_order_form(dict(stage="branches"), dict(username="QA", permissions=["mail_send"]))
        self.assertEqual(result, dict(branches=["ABC 본점"], suggestions=["매출처"]))

    def test_custom_text_branch_keeps_own_pack_destination_and_export(self):
        row = dict(name="테스트 냄비", unit="box", count="2")
        self.fields = dict(text_order=json.dumps(dict(branch="가 지점", rows=[row], confirmed=True)))
        with self.assertRaisesRegex(ValueError, "등록된"):
            self.call("scan")
        for branch, pack in (("가 지점", 12), ("나 지점", 8)):
            self.call("add_branch", name=branch)
            self.fields = dict(text_order=json.dumps(dict(branch=branch, rows=[row], confirmed=True)))
            self.assertNotIn("defaults", self.call("scan")["rows"][0])
            preview = self.call()
            self.assertFalse(preview["destination"])
            self.assertFalse(preview["items"][0]["saved"])
            saved = self.call("pack", **self.choice(preview, pack))
            self.details.update(buyer=branch, address=branch + " 주소")
            _, data = self.call("export", **self.choice(saved, pack), save_destination="1")
            with ZipFile(BytesIO(data)) as files:
                form = load_workbook(BytesIO(files.read(f"발주모아_{branch}_20261215.xlsx"))).active
                receipt = load_workbook(BytesIO(files.read(f"차량인수증_{branch}_20261215.xlsx"))).active
                self.assertEqual(form["G7"].value, 2*pack)
                self.assertEqual(receipt["G8"].value, f"{2*pack}EA")
        self.fields = dict(text_order=json.dumps(dict(branch="가 지점", rows=[row], confirmed=True)))
        self.assertEqual(self.call("scan")["rows"][0]["defaults"]["가 지점"]["pack"], 12)
        self.assertEqual(self.call()["destination"]["address"], "가 지점 주소")

    def test_text_modni_and_invalid_drafts(self):
        self.call("pack", **self.choice(self.call(), 12))
        row = dict(name="테스트 냄비 28cm", unit="box", count="1")
        draft = dict(branch="모드니일산", rows=[row], confirmed=True)
        self.fields = dict(text_order=json.dumps(draft))
        scan = self.call("scan")
        self.assertEqual(scan["rows"][0]["defaults"]["모드니"]["pack"], 12)
        preview = self.call()
        self.assertEqual(preview["branch"], "모드니일산")
        with self.assertRaises(ValueError):
            self.call("export", **self.choice(preview, 0))
        for bad in (dict(confirmed=False), dict(branch="../../"), dict(rows=[row]*51),
                    dict(rows=[dict(row, unit="")]), dict(rows=[dict(row, count="1.5")]),
                    dict(rows=[dict(row, name="=1+1")]), dict(rows=[dict(row, count=0)])):
            with self.assertRaises(ValueError):
                self.call(text_order=json.dumps(dict(draft, **bad)))
        with self.assertRaises(ValueError):
            self.call(file=("order.xlsx", modni()))
        self.assertEqual(app.list_order_downloads(), [])

    @unittest.skipUnless(importlib.util.find_spec("playwright"), "Playwright is optional")
    def test_text_paste_review_and_download_browser(self):
        from playwright.sync_api import sync_playwright, expect, Error

        html = app.render_app_html(dict(id=1, username="qa", display_name="QA", role="admin",
                                        permissions=app.ALL_PERMISSIONS))
        stages = []
        errors = []

        def fulfill(route):
            path = urlsplit(route.request.url).path
            if path.startswith("/static/"):
                route.fulfill(path=str(ROOT / path.lstrip("/")))
            elif path.startswith("/lucide/"):
                route.fulfill(content_type="text/javascript", body=app.LUCIDE_FALLBACK_JS)
            elif path == "/api/vendor-order":
                data = route.request.post_data_buffer
                fields = app.parse_multipart({"Content-Type": route.request.headers["content-type"],
                                              "Content-Length": len(data)}, BytesIO(data))
                self.assertNotIn("file", fields)
                if fields["stage"] in ("branches", "add_branch"):
                    self.assertNotIn("text_order", fields)
                else:
                    self.assertNotIn("발신테스트", fields["text_order"])
                    stages.append(fields["stage"])
                result = app.vendor_order_form(fields, {"username": "QA"})
                if fields["stage"] == "export":
                    route.fulfill(content_type="application/zip", body=result[1])
                else:
                    route.fulfill(json=result)
            elif path.startswith("/api/"):
                route.fulfill(json=dict(ok=True, items=[], files=[], messages=[], notices=[],
                                        notifications=[], contacts=[], users=[], events=[], shipments=[]))
            elif path == "/":
                route.fulfill(content_type="text/html", body=html)
            else:
                route.fulfill(body="")

        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(executable_path=os.environ.get("WORKHUB_TEST_BROWSER"))
            except Error:
                if os.environ.get("WORKHUB_TEST_BROWSER"):
                    raise
                self.skipTest("Install a Playwright Chromium browser to run UI checks")
            page = browser.new_page(viewport={"width": 1366, "height": 850})
            page.set_default_timeout(6000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/*", fulfill)
            page.goto("http://orders.test/?view=import")
            page.locator("#orderNavToggle").click()
            page.locator('[data-order-execute="vendorOrder"]').click()
            message = "[발신테스트] [오전 9:11] 찜솥 (10입) 2박스\n도마 3개\n총 2박스"
            page.evaluate("""value => {
                const data = new DataTransfer();
                data.setData("text/plain", value);
                document.body.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true}));
            }""", message)
            expect(page.locator("#voText")).to_have_value(message)
            page.locator("#voBranchInput").select_option("모드니파주")
            submit = page.locator("#submitButton")
            submit.click()
            expect(page.locator("#voPhotoCount")).to_contain_text("확인 요망 1건")
            expect(page.locator("#voVendor")).to_be_hidden()
            page.locator("#voPhoto tbody tr").last.locator("button").click()
            page.locator("#voConfirmed").check()
            submit.click()
            expect(page.locator("#voTotal")).to_contain_text("총 23개")
            expect(page.locator("#voBranch")).to_have_text("모드니파주")
            for key in ("phone", "manager", "address"):
                page.locator(f'[data-vo="{key}"]').fill(self.details[key])
            page.locator("#voBack").click()
            expect(page.locator("#voConfirmed")).not_to_be_checked()
            page.locator("#voConfirmed").check()
            submit.click()
            expect(page.locator('[data-vo="address"]')).to_have_value(self.details["address"])
            with page.expect_download() as download:
                submit.click()
            with ZipFile(download.value.path()) as archive:
                self.assertEqual(len(archive.namelist()), 2)
            self.assertEqual(stages, ["scan", "preview", "preview", "export"])
            expect(page.locator("#fileLabel")).to_be_visible()
            page.set_viewport_size({"width": 390, "height": 840})
            page.locator("#voTextMode").click()
            expect(page.locator("#voText")).to_have_value("")
            page.locator("#voText").fill("칼 3개")
            page.locator("#voBranchInput").select_option("다트")
            page.locator("#voAddBranch").click()
            page.locator("#voNewBranch").fill("취소할 업체")
            page.locator("#voCancelBranch").click()
            expect(page.locator("#voBranchInput")).to_have_value("다트")
            page.locator("#voAddBranch").click()
            page.locator("#voNewBranch").fill("신규 테스트점")
            self.assertTrue(page.locator("#uploadForm").evaluate("el => el.scrollWidth <= el.clientWidth"))
            page.locator("#voSaveBranch").click()
            expect(page.locator("#voBranchInput")).to_have_value("신규 테스트점")
            expect(page.locator("#voText")).to_have_value("칼 3개")
            submit.click()
            page.locator("#voEditText").click()
            expect(page.locator("#voText")).to_have_value("칼 3개")
            expect(page.locator("#voBranchInput")).to_have_value("신규 테스트점")
            page.locator("#closeModal").click()
            page.locator('[data-order-execute="vendorOrder"]').click()
            page.locator("#voTextMode").click()
            page.locator("#voBranchInput").select_option("신규 테스트점")
            page.locator("#voAddBranch").click()
            page.locator("#voNewBranch").fill("신규테스트점")
            page.locator("#voNewBranch").press("Enter")
            expect(page.locator("#voBranchStatus")).to_contain_text("이미 등록된")
            expect(page.locator("#voSavedBranches option")).to_have_count(1)
            page.locator("#closeModal").click()
            page.locator('[data-order-execute="invoice"]').click()
            expect(page.locator("#voSource")).to_be_hidden()
            expect(page.locator("#fileLabel")).to_be_visible()
            self.assertEqual(errors, [])
            browser.close()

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
