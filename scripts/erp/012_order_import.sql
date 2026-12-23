-- Manual reservations leave this null. line_ref already uniquely identifies the order item.
ALTER TABLE erp.reservation ADD COLUMN IF NOT EXISTS balju_order text;
