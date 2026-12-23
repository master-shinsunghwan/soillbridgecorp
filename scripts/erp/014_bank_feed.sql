-- One account and one environment per book. Runtime web users only read these tables.
CREATE TABLE IF NOT EXISTS erp.bank_source (
    book_id uuid PRIMARY KEY REFERENCES erp.cash_book,
    bank text NOT NULL,
    account_key text NOT NULL UNIQUE,
    suffix text NOT NULL,
    mode text NOT NULL CHECK(mode IN ('test','live'))
);
CREATE TABLE IF NOT EXISTS erp.bank_line (
    book_id uuid NOT NULL REFERENCES erp.bank_source,
    ref text NOT NULL,
    booked_at timestamp NOT NULL,
    descriptor text NOT NULL,
    amount bigint NOT NULL CHECK (amount<>0 AND abs(amount)<=999999999999),
    PRIMARY KEY(book_id,ref)
);
CREATE INDEX IF NOT EXISTS bank_line_time ON erp.bank_line(book_id,booked_at);
CREATE TABLE IF NOT EXISTS erp.bank_snapshot (
    book_id uuid NOT NULL REFERENCES erp.bank_source,
    observed_at timestamp NOT NULL,
    start_day date NOT NULL,
    end_day date NOT NULL CHECK(end_day>=start_day),
    balance numeric(20,0) NOT NULL,
    PRIMARY KEY(book_id,observed_at)
);
