-- Unlinked manual entries remain valid. Freeze the reference used during posting.
ALTER TABLE erp.ledger_entry
    ADD COLUMN IF NOT EXISTS sku_id uuid REFERENCES erp.sku,
    ADD COLUMN IF NOT EXISTS price_basis_id uuid REFERENCES erp.ledger_entry;
CREATE INDEX IF NOT EXISTS ledger_price_lookup
    ON erp.ledger_entry(party_id,sku_id,kind,trade_date DESC)
    WHERE state='posted' AND reversal_id IS NULL AND sku_id IS NOT NULL;
