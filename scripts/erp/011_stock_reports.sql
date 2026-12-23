ALTER TABLE erp.sku ADD COLUMN IF NOT EXISTS reorder_target integer NOT NULL DEFAULT 0
    CHECK (reorder_target BETWEEN 0 AND 99999999);

CREATE TABLE IF NOT EXISTS erp.stock_report (
    slot timestamptz PRIMARY KEY,
    observed_at timestamptz NOT NULL,
    summary jsonb NOT NULL,
    workbook bytea NOT NULL
);

CREATE INDEX IF NOT EXISTS stock_recipient_history ON erp.action (created_at DESC)
    WHERE operation = 'stock_recipients';
