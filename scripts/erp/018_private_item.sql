-- Private item terms belong to a single party ledger. Never modify prior quotes.
CREATE TABLE IF NOT EXISTS erp.private_item (
    id uuid PRIMARY KEY REFERENCES erp.action,
    party_id uuid NOT NULL REFERENCES erp.party,
    side text NOT NULL CHECK(side IN ('purchase','sale')),
    sku_id uuid NOT NULL REFERENCES erp.sku,
    revision integer NOT NULL CHECK(revision>0),
    alias text NOT NULL CHECK(char_length(alias) BETWEEN 1 AND 80),
    quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99999999),
    price bigint NOT NULL CHECK(price BETWEEN 1 AND 999999999999),
    active boolean NOT NULL,
    CHECK(quantity::numeric*price<=999999999999),
    UNIQUE(party_id,side,sku_id,revision)
);
