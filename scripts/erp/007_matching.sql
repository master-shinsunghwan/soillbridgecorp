-- A link action groups posted rows. One member holds the external key, preserving
-- the same unique constraint as a direct import regardless of the number of splits.
ALTER TABLE erp.ledger_entry
    ADD COLUMN IF NOT EXISTS balju_link uuid REFERENCES erp.action,
    ADD COLUMN IF NOT EXISTS cost_type text CHECK (cost_type IN ('shipping','fee'));
CREATE INDEX IF NOT EXISTS balju_link_rows ON erp.ledger_entry(balju_link) WHERE balju_link IS NOT NULL;
