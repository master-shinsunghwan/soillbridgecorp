-- Period audits are stored as immutable actions using the existing app grants.
CREATE INDEX IF NOT EXISTS settlement_closures ON erp.action ((payload->>'party'), (payload->>'side'))
    WHERE operation='settlement_close';
CREATE UNIQUE INDEX IF NOT EXISTS settlement_reopens ON erp.action ((payload->>'closed'))
    WHERE operation='settlement_reopen';
