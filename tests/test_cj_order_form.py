import json
import sqlite3
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import workhub_cj_order as cj
import workhub_delivery_app as app


def source(*lines):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["순서", "배송번호", "판매사", "보내는분", "보내는분연락처", "받으시는분",
                  "받으시는분 연락처", "제 품 명", "수 량", "상 세 주 소", "(공백)", "운임",
                  "배송메모", "주문상품고유번호", "상품코드", "택배사**", "주문번호", "고객선택옵션"])
    for i, line in enumerate(lines, 1):
        sheet.append([i, line.get("tracking"), "판매처", "", "", line.get("receiver", "수령인"), line.get("phone", "01000000000"),
                      line.get("name", "테스트"), line.get("qty", 1), line.get("address", f"배송지{i}"),
                      line.get("payment"), line.get("grade"), line.get("memo"), i, line.get("code", "ABC"),
                      line.get("carrier", "CJ대한통운"), i, line.get("option", "기본")])
        if line.get("memo"):
            sheet.cell(i + 1, 13).data_type = "s"
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


class CJOrderTests(unittest.TestCase):
    def test_joint_check_precedes_product_and_freight_lookup(self):
        user = {"role": "user", "username": "qa"}
        for orders, expected in [([{}, {}], 0), ([{"address": "A"}, {"address": "A"}], 1)]:
            fields = {"file": ("발주.xlsx", source(*orders)), "stage": "joint"}
            with patch.object(app, "connect_db") as db, patch.object(cj, "preview") as review:
                result = app.cj_order_form(fields, user, preview=True)
                db.assert_not_called()
                review.assert_not_called()
            self.assertEqual(result["count"], 2)
            self.assertEqual(len(result["candidates"]), expected)
            self.assertNotIn("groups", result)

    def test_pack_autosave_across_quantities_not_options(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
                app, CONFIG_DIR=Path(tmp), DB_PATH=Path(tmp) / "test.db"):
            with app.connect_db() as db:
                cj.init(db)
            db.close()
            user = {"role": "user", "username": "qa"}
            fields = {"file": ("발주.xlsx", source({"qty": 21}, {"qty": 5}, {"qty": 4, "option": "대"}))}
            original = app.cj_order_form(fields, user, preview=True)
            product = original["groups"][0]["pack_key"]
            fields.update(version=original["version"], packs=json.dumps({product: 10}))
            saved = app.cj_order_form(fields, user, preview=True, save_packs=True)
            self.assertEqual([(g["pack"], g["boxes"]) for g in saved["groups"]], [(10, 3), (10, 1), (None, None)])
            with self.assertRaisesRegex(ValueError, "변경"):
                app.cj_order_form(dict(fields, packs=json.dumps({product: 4})), user, preview=True, save_packs=True)
            fields["file"] = ("다음.xlsx", source({"qty": 50}))
            review = app.cj_order_form(fields, user, preview=True)
            self.assertTrue(review["groups"][0]["pack_saved"])
            self.assertEqual(review["groups"][0]["boxes"], 5)
            fields["version"] = review["version"]
            for invalid in ({product: 0}, {product: True}, {product: 1.1}, {"unknown": 8}):
                with self.assertRaises(ValueError):
                    app.cj_order_form(dict(fields, packs=json.dumps(invalid)), user, preview=True, save_packs=True)
            reset = app.cj_order_form(dict(fields, packs=json.dumps({product: None})), user, preview=True, save_packs=True)
            self.assertIsNone(reset["groups"][0]["pack"])

    def test_approved_candidates_split_both_formats_by_original_row(self):
        data = source(dict(address="가 1", name="A", memo="=메모", tracking="00123"),
                      dict(address="나", name="B"), dict(address="가1", name="C", phone="01011111111"),
                      dict(address="나", name="D"), dict(address="나", name="E", receiver="다른분"))
        fields = {"file": ("발주.xlsx", data)}
        user = {"role": "user", "username": "qa"}
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
                app, CONFIG_DIR=Path(tmp), DB_PATH=Path(tmp) / "test.db"), patch.object(app, "register_order_download") as history:
            with app.connect_db() as db:
                cj.init(db)
            db.close()
            review = app.cj_order_form(fields, user, preview=True)
            self.assertEqual([g["phone_check"] for g in review["candidates"]], [True, False])
            choices = [dict(g, grade="극소" if g["name"] == "A" else "소") for g in review["groups"]]
            fields.update(version=review["version"], choices=json.dumps(choices))
            for invalid in ([2], [2, 4, 4], [6], [2, 4, 200], [True]):
                with self.assertRaises(ValueError):
                    app.cj_order_form(dict(fields, approved=json.dumps(invalid)), user, preview=False)
            history.assert_not_called()
            name, plain = app.cj_order_form(fields, user, preview=False)
            self.assertEqual(name, "CJ대한통운_발주서 일반.xlsx")
            self.assertEqual(load_workbook(BytesIO(plain)).active.max_row, 6)
            name, result = app.cj_order_form(dict(fields, approved="[2,4]"), user, preview=False)
            self.assertTrue(name.endswith(".zip"))
            with ZipFile(BytesIO(result)) as archive:
                self.assertCountEqual(archive.namelist(), ["발주모아 일반.xlsx", "발주모아 합포.xlsx",
                                                           "CJ대한통운_발주서 일반.xlsx", "CJ대한통운_발주서 합포.xlsx"])
                original = list(load_workbook(BytesIO(data)).active.values)
                for label, ids in (("일반", [2, 4, 5]), ("합포", [1, 3])):
                    sheet = load_workbook(BytesIO(archive.read(f"발주모아 {label}.xlsx"))).active
                    self.assertEqual(list(sheet.values), [original[0]] + [original[i] for i in ids])
                    form = load_workbook(BytesIO(archive.read(f"CJ대한통운_발주서 {label}.xlsx"))).active
                    self.assertEqual([r[7] for r in list(form.values)[1:]], [original[i][7] + " - 수량 1개" for i in ids])
                    if label == "합포":
                        self.assertIsNone(form["L2"].value)
                        self.assertEqual(form["L3"].value, "소")
                        self.assertEqual(sheet["M2"].data_type, "s")

    def test_all_approved_still_has_two_normal_headers_and_matching_joint_rows(self):
        data = source({"address": "동일 주소"}, {"address": "동일 주소"}, {"name": "합포 세트"})
        orders = cj.read_orders(data)
        approved = cj.approved_rows(cj.candidates(orders), [2, 3, 4])
        settings = {i: (1, "극소", False, None) for i in approved}
        output = BytesIO()
        cj.export_split(data, orders, approved, settings, app.LOTTE_TEMPLATE, output)
        with ZipFile(output) as archive:
            for prefix in ("발주모아", "CJ대한통운_발주서"):
                for label, rows in (("일반", 1), ("합포", 4)):
                    sheet = load_workbook(BytesIO(archive.read(f"{prefix} {label}.xlsx"))).active
                    self.assertEqual(sheet.max_row, rows)

    def test_grades_reopened_and_extreme_small_is_empty(self):
        orders = cj.read_orders(source(*[dict(grade=g, memo="=1+1") for g in cj.GRADES]))
        groups = cj.preview(orders, [], {})
        settings, _ = cj.reviewed(groups, groups, admin=False)
        data = BytesIO()
        cj.export(orders, settings, app.LOTTE_TEMPLATE, data)
        sheet = load_workbook(data).active
        self.assertEqual([sheet[f"L{i}"].value for i in range(2, 7)], [None, "소", "중", "대1", "대2"])
        self.assertEqual(sheet.auto_filter.ref, "A1:M6")
        self.assertEqual(sheet["C2"].value, "판매처-1")
        self.assertIsNone(sheet["B2"].value)
        self.assertEqual(sheet["M2"].data_type, "s")
        self.assertEqual(sheet["M2"].value, "=1+1")
        self.assertEqual(sheet["G2"].value, "01000000000")

    def test_unknown_grade_bad_qty_and_wrong_carrier_blocked(self):
        for line in ({"carrier": "롯데택배"}, {"qty": -1}, {"qty": 1.5}):
            with self.assertRaises(ValueError):
                cj.read_orders(source(line))
        groups = cj.preview(cj.read_orders(source({"qty": 4})), [], {})
        self.assertIsNone(groups[0]["boxes"])
        for boxes, grade in [(1, ""), (1, "1800"), (1, "대3"), (0, "소"), (True, "중"), (None, "극소")]:
            with self.assertRaises(ValueError):
                cj.reviewed(groups, [dict(groups[0], boxes=boxes, grade=grade)], admin=True)

    def test_defaults_require_exact_quantity_option_and_no_joint_shipments(self):
        line = dict(name="BILLEE 18A 블루 Pro+")
        orders = cj.read_orders(source(line, line, dict(line, qty=2), dict(line, qty=3),
                                       dict(line, option="다른 옵션"), dict(line, name="BILLEE 18A 그린 Pro+"),
                                       dict(line, address="공동"), dict(line, address="공동")))
        groups = cj.preview(orders, [dict(name=line["name"], code="ABC", qty=6)], {})
        self.assertEqual(groups[0]["rows"], [2, 3])
        self.assertEqual([g["grade"] for g in groups], ["극소", "극소", "", "", "", "", ""])
        self.assertTrue(groups[-1]["joint"])
        self.assertTrue(groups[-2]["joint"])
        self.assertEqual(len(cj.DEFAULTS), 10)
        self.assertEqual(cj.preview(orders, [dict(code="ABC", qty=1)], {})[1]["grade"], "")

    def test_pack_latest_revision_and_saved_conditions(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp)
            db_path = config / "test.db"
            with sqlite3.connect(db_path) as db:
                cj.init(db)
            db.close()
            with sqlite3.connect(config / "product_search.sqlite") as db:
                db.execute("CREATE TABLE products (code TEXT, data TEXT)")
                db.execute("INSERT INTO products VALUES (?,?)", ("ABC", json.dumps(dict(code="ABC", name="상품", qty=10))))
            db.close()
            app.workhub_product_search.store(db_path)
            with sqlite3.connect(db_path) as db:
                db.execute("INSERT INTO product_search_revision(item,rev,fields,actor) VALUES ('ABC',1,?, 'QA')",
                           ('{"qty":12}',))
            db.close()
            with patch.multiple(app, CONFIG_DIR=config, DB_PATH=db_path), patch.object(app, "register_order_download") as history:
                fields = {"file": ("발주.xlsx", source({"qty": 40}, {"qty": 40}))}
                user = {"username": "qa", "role": "admin"}
                review = app.cj_order_form(fields, user, preview=True)
                group, = review["groups"]
                self.assertEqual((group["pack"], group["boxes"]), (12, 4))
                fields.update(version=review["version"], choices=json.dumps([dict(group, grade="대2", remember=True)]))
                with self.assertRaises(ValueError):
                    app.cj_order_form(fields, dict(user, role="user"), preview=False)
                history.assert_not_called()
                _, content = app.cj_order_form(fields, user, preview=False)
                history.assert_called_once()
                sheet = load_workbook(BytesIO(content)).active
                self.assertEqual(sheet["H2"].value, "테스트 - 총 수량 40개 (3박스+4개)")
                self.assertEqual([sheet[f"I{i}"].value for i in (2, 3)], [4, 4])
                self.assertEqual(sheet["L3"].value, "대2")
                self.assertEqual(app.cj_order_form(fields, user, preview=True)["groups"][0]["grade"], "대2")
                fields["file"] = ("변경.xlsx", source({"qty": 39}))
                self.assertEqual(app.cj_order_form(fields, user, preview=True)["groups"][0]["grade"], "")
                with self.assertRaises(ValueError):
                    app.cj_order_form(fields, user, preview=False)

    def test_unique_name_pack_and_existing_quantity_description(self):
        line = {"name": "주방용품 - 수량 2개", "qty": 2}
        orders = cj.read_orders(source(line))
        product = dict(code="OTHER", name=line["name"], qty=8)
        self.assertEqual(cj.preview(orders, [product], {})[0]["boxes"], 1)
        self.assertIsNone(cj.preview(orders, [product, product], {})[0]["boxes"])
        self.assertEqual(cj.description(orders[0], 1, 8), line["name"])


if __name__ == "__main__":
    unittest.main()
