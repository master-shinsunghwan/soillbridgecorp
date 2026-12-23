-- One party code per ledger, even when the same business buys and sells.
CREATE TABLE IF NOT EXISTS erp.party_profile (
    id uuid PRIMARY KEY REFERENCES erp.action,
    party_id uuid NOT NULL REFERENCES erp.party,
    revision integer NOT NULL CHECK(revision>0),
    contact jsonb NOT NULL CHECK(jsonb_typeof(contact)='object'),
    CHECK(contact ? 'business' AND (contact->>'business'='' OR contact->>'business' ~ '^[0-9]{10}$')),
    UNIQUE(party_id,revision)
);
