-- Append-only. A promise is neither a ledger application nor a change in payment terms.
CREATE TABLE IF NOT EXISTS erp.collection_plan (
    id uuid PRIMARY KEY REFERENCES erp.action,
    entry_id uuid NOT NULL REFERENCES erp.ledger_entry,
    revision integer NOT NULL CHECK(revision>0),
    planned_on date,
    amount bigint NOT NULL CHECK(amount>=0),
    remaining bigint NOT NULL CHECK(remaining>0),
    pending bigint NOT NULL CHECK(pending>=0),
    note text NOT NULL CHECK(char_length(note) BETWEEN 1 AND 160),
    CHECK((amount=0 AND planned_on IS NULL) OR
          (amount>0 AND planned_on IS NOT NULL AND amount<=remaining-pending)),
    UNIQUE(entry_id,revision)
);
