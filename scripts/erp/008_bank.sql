-- Reference is scoped to the book. Reversals and discarded drafts release it.
ALTER TABLE erp.ledger_entry ADD COLUMN IF NOT EXISTS bank_ref text
    CHECK (bank_ref IS NULL OR (kind IN ('receipt','payment') AND bank_ref ~ '^[A-Z0-9_-]{1,48}$'));
CREATE UNIQUE INDEX IF NOT EXISTS ledger_bank_once ON erp.ledger_entry(book_id,bank_ref)
    WHERE bank_ref IS NOT NULL AND state<>'discarded' AND reversal_id IS NULL;
