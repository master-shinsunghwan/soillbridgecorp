-- A return reduces the open invoice first. Keep any excess separate until settled.
ALTER TABLE erp.ledger_entry
    ADD COLUMN IF NOT EXISTS return_mode text,
    ADD COLUMN IF NOT EXISTS credit_amount bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS credit_source_id uuid REFERENCES erp.ledger_entry;
ALTER TABLE erp.ledger_entry
    DROP CONSTRAINT IF EXISTS ledger_entry_kind_check,
    DROP CONSTRAINT IF EXISTS ledger_entry_check2,
    DROP CONSTRAINT IF EXISTS ledger_entry_check3,
    DROP CONSTRAINT IF EXISTS ledger_return_credit;
ALTER TABLE erp.ledger_entry
    ADD CONSTRAINT ledger_entry_kind_check CHECK (kind IN ('sale','purchase','receipt','payment',
        'sale_return','purchase_return','income','expense','sale_credit','purchase_credit','sale_refund','purchase_refund')),
    ADD CONSTRAINT ledger_entry_check2 CHECK ((kind IN ('receipt','payment','income','expense',
        'sale_refund','purchase_refund')) = (book_id IS NOT NULL)),
    ADD CONSTRAINT ledger_entry_check3 CHECK ((kind IN ('receipt','payment','sale_return','purchase_return',
        'sale_credit','purchase_credit')) = (target_id IS NOT NULL)),
    ADD CONSTRAINT ledger_return_credit CHECK (
        ((return_mode IS NULL AND credit_amount=0) OR
         (return_mode IS NOT NULL AND return_mode IN ('refund','carry') AND kind IN ('sale_return','purchase_return')
          AND credit_amount BETWEEN 1 AND gross))
        AND ((credit_source_id IS NOT NULL) = (kind IN ('sale_credit','purchase_credit','sale_refund','purchase_refund')))
        AND (credit_source_id IS NULL OR (quantity=1 AND tax=0 AND movement_id IS NULL AND manual_stock_id IS NULL)));
CREATE INDEX IF NOT EXISTS ledger_credit_source ON erp.ledger_entry(credit_source_id)
    WHERE credit_source_id IS NOT NULL;

CREATE OR REPLACE VIEW erp.ledger_activity AS
SELECT e.id, e.serial, e.kind, e.party_id, e.book_id, e.target_id,
       t.effective_on, t.factor, t.action_id,
       t.factor * CASE WHEN kind='sale' THEN gross
                       WHEN kind IN ('sale_return','receipt','sale_credit') THEN credit_amount-gross ELSE 0 END AS ar,
       t.factor * CASE WHEN kind='purchase' THEN gross
                       WHEN kind IN ('purchase_return','payment','purchase_credit') THEN credit_amount-gross ELSE 0 END AS ap,
       t.factor * CASE WHEN kind IN ('receipt','income','purchase_refund') THEN gross
                       WHEN kind IN ('payment','expense','sale_refund') THEN -gross ELSE 0 END AS cash
FROM erp.ledger_entry e
CROSS JOIN LATERAL (VALUES (trade_date,1,decision_id), (reversed_on,-1,reversal_id))
  AS t(effective_on,factor,action_id)
WHERE state='posted' AND t.effective_on IS NOT NULL;
