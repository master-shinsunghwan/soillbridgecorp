"""Inquiry previews and delivery with a fake SMTP boundary and purchase directory."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import workhub_delivery_app as app


class ProductInquiryTests(unittest.TestCase):
    def setUp(self):
        self.request = {"supplier": "(주)테스트", "codes": ["A", "B"]}
        self.entries = [{"vendor_name": "테스트", "email": "one@example.invalid"}]
        self.catalog = [dict(code=c, purchaseSupplier="(주)테스트") for c in ("A", "B")]
        self.settings = dict(naver_email="qa@example.invalid", has_password=True, smtp_port=465, smtp_security="ssl")
        for name, kwargs in [
            ("load_vendor_contacts", dict(return_value=self.entries)),
            ("load_mail_settings", dict(side_effect=lambda include_password: {
                **self.settings, **({"naver_password": "test-only"} if include_password else {})})),
            ("send_naver_mail", {}), ("save_vendor_mail_send_log", {}),
        ]:
            mock = patch.object(app, name, **kwargs)
            setattr(self, name, mock.start())
            self.addCleanup(mock.stop)
        items = patch.object(app.workhub_product_search, "load_items", return_value=self.catalog)
        items.start()
        self.addCleanup(items.stop)
        active = patch.dict(app._inquiry_previews, {}, clear=True)
        active.start()
        self.addCleanup(active.stop)

    def draft(self):
        result, status = app.product_inquiry(self.request, "qa", send=False)
        self.assertEqual(status, 200)
        self.assertEqual(set(result), {"recipient", "sender", "ticket"})
        self.assertEqual(result["recipient"], "one@example.invalid")
        self.send_naver_mail.assert_not_called()
        self.load_vendor_contacts.assert_called_with("purchase")
        return dict(self.request, ticket=result["ticket"], subject="상품 문의", body="재고가 있나요?")

    def test_only_saved_recipient_and_once(self):
        body = self.draft()
        for extra in ({"recipient_email": "two@example.invalid"}, {"bcc_emails": []},
                      {"subject": "문의\r\nBcc: a@example.invalid"}, {"body": "  "}):
            with self.assertRaises(ValueError):
                app.product_inquiry({**body, **extra}, "qa", send=True)
        self.assertEqual(app.product_inquiry(body, "other", send=True)[1], 409)
        self.assertEqual(app.product_inquiry(body, "qa", send=True)[1], 200)
        self.assertEqual(app.product_inquiry(body, "qa", send=True)[1], 409)
        self.send_naver_mail.assert_called_once_with("qa@example.invalid", "test-only", "one@example.invalid",
                                                   "상품 문의", "재고가 있나요?", smtp_port=465, smtp_security="ssl")
        self.assertEqual(self.save_vendor_mail_send_log.call_args.args[1], "sent")
        self.assertNotIn("test-only", str(self.save_vendor_mail_send_log.call_args))

    def test_supplier_scope_address_and_settings_must_still_match(self):
        body = self.draft()
        self.entries[0]["email"] = "two@example.invalid"
        self.assertEqual(app.product_inquiry(body, "qa", send=True)[1], 409)
        for codes in [["A", "Z"], ["A", "A"], []]:
            with self.assertRaises(ValueError):
                app.product_inquiry(dict(body, codes=codes), "qa", send=True)
        self.catalog[1]["purchaseSupplier"] = "다른 업체"
        with self.assertRaises(ValueError):
            app.product_inquiry(body, "qa", send=True)
        self.catalog[1]["purchaseSupplier"] = self.request["supplier"]
        self.entries.append({"vendor_name": "㈜테스트", "email": "one@example.invalid"})
        with self.assertRaises(ValueError):
            app.product_inquiry(body, "qa", send=True)
        self.entries.clear()
        with self.assertRaises(ValueError):
            app.product_inquiry(body, "qa", send=True)
        self.send_naver_mail.assert_not_called()

    def test_logged_failure_does_not_allow_replay(self):
        body = self.draft()
        self.send_naver_mail.side_effect = TimeoutError("private details")
        result, status = app.product_inquiry(body, "qa", send=True)
        self.assertEqual(status, 502)
        self.assertNotIn("private details", str(result))
        self.assertEqual(self.save_vendor_mail_send_log.call_args.args[1], "failed")
        self.assertEqual(app.product_inquiry(body, "qa", send=True)[1], 409)
        self.send_naver_mail.assert_called_once()


if __name__ == "__main__":
    unittest.main()
