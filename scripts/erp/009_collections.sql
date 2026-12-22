-- Only the first receipt holds the bank key. All members share one action.
ALTER TABLE erp.ledger_entry ADD COLUMN IF NOT EXISTS receipt_group uuid REFERENCES erp.action
    CHECK (receipt_group IS NULL OR kind='receipt');
CREATE UNIQUE INDEX IF NOT EXISTS receipt_group_target ON erp.ledger_entry(receipt_group,target_id)
    WHERE receipt_group IS NOT NULL;

-- Append-only revisions for current open-item reminders.
CREATE TABLE IF NOT EXISTS erp.payment_terms (
    id uuid PRIMARY KEY REFERENCES erp.action,
    party_id uuid NOT NULL REFERENCES erp.party,
    side text NOT NULL CHECK (side IN ('sale','purchase')),
    revision integer NOT NULL CHECK (revision > 0),
    rule text NOT NULL,
    value integer NOT NULL,
    CHECK ((rule='none' AND value=0) OR (rule='days' AND value BETWEEN 0 AND 365)
           OR (rule='next' AND value BETWEEN 1 AND 31)),
    UNIQUE (party_id,side,revision)
);
