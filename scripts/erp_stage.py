"""Isolated staging launcher. Production workhub never imports this module."""
import os
import sys
from http.server import ThreadingHTTPServer

from psycopg import sql

import workhub_erp as erp


def provision(db, role, password):
    """Run only in the dedicated staging cluster as its owner."""
    if not password or len(password) < 16:
        raise ValueError("검증 DB 앱 암호는 16자 이상이어야 합니다.")
    existing = db.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (role,)).fetchone()
    if not existing:
        db.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
            sql.Identifier(role), sql.Literal(password)))
    for grant in (
        "GRANT USAGE ON SCHEMA erp TO {}",
        "GRANT SELECT ON ALL TABLES IN SCHEMA erp TO {}",
        "GRANT INSERT ON erp.action,erp.party,erp.sku,erp.stock_key,erp.stock_hold,erp.reservation,"
        "erp.stock_move,erp.cash_book,erp.ledger_entry,erp.statement_revision,erp.payment_terms,"
        "erp.party_document,erp.message_preview,erp.stock_report,erp.collection_plan,erp.private_item,erp.item_profile,"
        "erp.party_profile TO {}",
        "GRANT UPDATE ON erp.sku,erp.stock_hold,erp.reservation,erp.ledger_entry TO {}",
        "GRANT UPDATE(id) ON erp.stock_key TO {}",
        "GRANT UPDATE(action_id) ON erp.stock_move TO {}",
        "GRANT USAGE ON ALL SEQUENCES IN SCHEMA erp TO {}",
    ):
        db.execute(sql.SQL(grant).format(sql.Identifier(role)))


def run(mode):
    if os.environ.get("WORKHUB_ERP_STAGE") != "isolated":
        raise ValueError("분리된 ERP 검증 환경 전용입니다.")
    role = "erp_stage_app"
    owner = mode == "init"
    if not owner and mode != "serve":
        raise ValueError("init 또는 serve를 지정하세요.")
    db_user = "erp_stage_owner" if owner else role
    os.environ["WORKHUB_ERP_DSN"] = "host=erp-db port=5432 dbname=workhub_stage user=" + db_user
    if owner:
        erp.install()
        with erp.connect() as db:
            provision(db, role, os.environ["STAGE_APP_PASSWORD"])
        return
    erp.preflight()
    import workhub_delivery_app as app
    app.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    app.init_db()
    # The public beta exposes only a restricted subset of the isolated app.
    handler = app.WorkhubHandler
    if "WORKHUB_BETA_HOST" in os.environ:
        import erp_beta
        handler = erp_beta.configure()
    ThreadingHTTPServer(("0.0.0.0", 8765), handler).serve_forever()


if __name__ == "__main__":
    try:
        run(sys.argv[1])
    except Exception as exc:
        raise SystemExit("검증 환경 시작 실패 · " + type(exc).__name__) from None
