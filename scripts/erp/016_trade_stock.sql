-- Legacy parties retain their existing account history without reclassification.
ALTER TABLE erp.party ADD COLUMN IF NOT EXISTS trade_side text
    CHECK (trade_side IN ('purchase','sale'));
ALTER TABLE erp.ledger_entry ADD COLUMN IF NOT EXISTS manual_stock_id uuid
    REFERENCES erp.stock_key(id)
    CHECK (manual_stock_id IS NULL OR (kind IN ('purchase','sale','purchase_return','sale_return')
           AND sku_id IS NOT NULL AND movement_id IS NULL AND cost_type IS NULL));
