from html.parser import HTMLParser
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import workhub_delivery_app as app


class Labels(HTMLParser):
    def __init__(self):
        super().__init__()
        self.targets = set()

    def handle_starttag(self, tag, attrs):
        if tag == "label":
            target = dict(attrs).get("for")
            if target:
                self.targets.add(target)


class OperationsThemeTests(unittest.TestCase):
    def test_operations_and_catalog_load_shared_theme(self):
        link = '/static/workhub-operations.css'
        self.assertTrue(link in app.HTML, "Operations stylesheet must be loaded")
        catalog = (ROOT / "scripts/catalog_editor.html").read_text(encoding="utf-8")
        self.assertIn(link, catalog)
        self.assertIn('/static/catalog-workflow/theme.css', catalog)
        css = (ROOT / "static/workhub-operations.css").read_text(encoding="utf-8")
        for scope in ("#importWorkspace", "#importCostWorkspace", "#importShipmentPopup",
                      "#cargoShipmentPopup", "#documentUploads"):
            self.assertIn(scope, css)
        for token in ("--quote-font", "--quote-blue", "--quote-divider", "--quote-green"):
            self.assertIn(token, css)

    def test_shipment_inputs_have_persistent_labels(self):
        labels = Labels()
        labels.feed(app.HTML)
        for field in ("cargoShipDate", "cargoCustomer", "cargoItem", "cargoQuantity", "cargoDestination",
                      "cargoStatus", "cargoMemo", "importWarehouseDueDate", "importWarehouseDueHour", "importWarehouseDueMinute",
                      "importDepartureDate", "importArrivalDate", "importLoadingPort", "importItem",
                      "importQuantity", "importVesselName", "importHblNo", "importSize",
                      "importProgressStatus", "importFreeTime"):
            with self.subTest(field=field):
                self.assertIn(field, labels.targets)

    def test_calculator_workflow_ids_and_tabs_unchanged(self):
        markup = app.IMPORT_COST_WORKSPACE_HTML
        for target in ("importCostCalculate", "importCostSaveFinalReport", "importCostExportReport",
                       "importCostSavedCards", "importCostOriginalFilesBody", "importCostHistoryBody",
                       "importCostRemittanceRate", "importCostAllocationBasis"):
            self.assertIn('id="'+target+'"', markup)
        for panel in ("calculate", "saved", "files", "history"):
            self.assertIn('data-import-cost-panel="'+panel+'"', markup)

    def test_staff_screens_have_theme_scopes_without_changing_sales_reports(self):
        css = (ROOT / "static/workhub-operations.css").read_text(encoding="utf-8")
        self.assertTrue(".operations-surface" in css, "Secondary workflows need a scoped theme")
        for markup, target in ((app.HTML,"orderWorkspace"), (app.LEAVE_WORKSPACE_HTML,"leaveWorkspace"),
                               (app.BACKUP_WORKSPACE_HTML,"backupWorkspace"), (app.SYSTEM_WORKSPACE_HTML,"systemUpdateWorkspace")):
            self.assertTrue('class="workspace-view operations-surface" id="'+target+'"' in markup, target)
        self.assertTrue('classList.toggle("operations-surface", showUserAdmin)' in app.HTML,
                        "Sales-report reuse of the administrator workspace must not inherit this theme")


if __name__ == "__main__":
    unittest.main()
