ALTER TABLE erp.ledger_entry ADD COLUMN IF NOT EXISTS movement_id uuid REFERENCES erp.stock_move(action_id);
CREATE INDEX IF NOT EXISTS ledger_movement ON erp.ledger_entry(movement_id) WHERE movement_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_sale_per_shipment ON erp.ledger_entry(movement_id)
    WHERE kind='sale' AND state<>'discarded' AND reversal_id IS NULL AND movement_id IS NOT NULL;

CREATE OR REPLACE VIEW erp.fulfilment AS
SELECT m.action_id,m.reservation_id,m.party_id,k.sku_id,m.quantity,a.operation,a.created_at,
       (a.created_at AT TIME ZONE 'Asia/Seoul')::date AS moved_on,r.line_ref
FROM erp.stock_move m JOIN erp.action a ON m.action_id=a.id
JOIN erp.stock_key k ON k.id=m.stock_id JOIN erp.reservation r ON r.id=m.reservation_id
WHERE a.operation IN ('ship','return');
