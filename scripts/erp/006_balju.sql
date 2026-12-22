-- Optional external identity. Keep older manual entries and their references intact.
ALTER TABLE erp.ledger_entry ADD COLUMN IF NOT EXISTS balju_line text,
    ADD COLUMN IF NOT EXISTS balju_order text;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_balju_once ON erp.ledger_entry(kind,balju_line)
    WHERE balju_line IS NOT NULL AND state<>'discarded' AND reversal_id IS NULL;
