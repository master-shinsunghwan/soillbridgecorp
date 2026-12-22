-- Manual books only. Stock and bank feeds do not post automatically.
CREATE TABLE IF NOT EXISTS erp.cash_book (
    id uuid PRIMARY KEY REFERENCES erp.action,
    name text NOT NULL UNIQUE,
    opening_date date NOT NULL,
    opening bigint NOT NULL CHECK (abs(opening) <= 999999999999)
);

CREATE TABLE IF NOT EXISTS erp.ledger_entry (
    id uuid PRIMARY KEY REFERENCES erp.action,
    serial bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    kind text NOT NULL CHECK (kind IN ('sale','purchase','receipt','payment',
                                       'sale_return','purchase_return','income','expense')),
    trade_date date NOT NULL,
    party_id uuid REFERENCES erp.party,
    book_id uuid REFERENCES erp.cash_book,
    target_id uuid REFERENCES erp.ledger_entry,
    reference text NOT NULL,
    memo text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99999999),
    price bigint NOT NULL CHECK (price BETWEEN 1 AND 999999999999),
    tax bigint NOT NULL CHECK (tax BETWEEN 0 AND 999999999999),
    gross bigint NOT NULL CHECK (gross BETWEEN 1 AND 999999999999),
    state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','posted','discarded')),
    decision_id uuid UNIQUE REFERENCES erp.action,
    reversal_id uuid UNIQUE REFERENCES erp.action,
    reversed_on date,
    reason text,
    CHECK (gross = quantity::numeric * price + tax),
    CHECK ((kind IN ('income','expense')) = (party_id IS NULL)),
    CHECK ((kind IN ('receipt','payment','income','expense')) = (book_id IS NOT NULL)),
    CHECK ((kind IN ('receipt','payment','sale_return','purchase_return')) = (target_id IS NOT NULL)),
    CHECK (book_id IS NULL OR (quantity = 1 AND tax = 0)),
    CHECK ((state='draft') = (decision_id IS NULL)),
    CHECK ((reversal_id IS NULL) = (reversed_on IS NULL)),
    CHECK (reversed_on IS NULL OR (state='posted' AND reversed_on >= trade_date AND reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_document_number
    ON erp.ledger_entry (lower(reference)) WHERE state <> 'discarded';
CREATE INDEX IF NOT EXISTS ledger_target ON erp.ledger_entry(target_id);
CREATE INDEX IF NOT EXISTS ledger_party ON erp.ledger_entry(party_id, trade_date);
CREATE INDEX IF NOT EXISTS ledger_book ON erp.ledger_entry(book_id, trade_date);

-- Include an opposite movement on the correction date. Prior period balances remain intact.
CREATE OR REPLACE VIEW erp.ledger_activity AS
SELECT e.id, e.serial, e.kind, e.party_id, e.book_id, e.target_id,
       t.effective_on, t.factor, t.action_id,
       t.factor * CASE WHEN kind='sale' THEN gross
                       WHEN kind IN ('sale_return','receipt') THEN -gross ELSE 0 END AS ar,
       t.factor * CASE WHEN kind='purchase' THEN gross
                       WHEN kind IN ('purchase_return','payment') THEN -gross ELSE 0 END AS ap,
       t.factor * CASE WHEN kind IN ('receipt','income') THEN gross
                       WHEN kind IN ('payment','expense') THEN -gross ELSE 0 END AS cash
FROM erp.ledger_entry e
CROSS JOIN LATERAL (VALUES (trade_date,1,decision_id), (reversed_on,-1,reversal_id))
  AS t(effective_on,factor,action_id)
WHERE state='posted' AND t.effective_on IS NOT NULL;
