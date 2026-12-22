-- Internal snapshots only. No external delivery status is implied.
CREATE TABLE IF NOT EXISTS erp.statement_revision (
    id uuid PRIMARY KEY REFERENCES erp.action,
    sale_id uuid NOT NULL REFERENCES erp.ledger_entry,
    revision integer NOT NULL CHECK (revision > 0),
    reason text NOT NULL,
    document jsonb NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(sale_id,revision)
);
