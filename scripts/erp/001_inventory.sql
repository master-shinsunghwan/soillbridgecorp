-- Apply explicitly to an empty, dedicated ERP database.
CREATE SCHEMA IF NOT EXISTS erp;
CREATE TABLE IF NOT EXISTS erp.party (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text UNIQUE NOT NULL,
    name text NOT NULL
);
CREATE TABLE IF NOT EXISTS erp.sku (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text UNIQUE NOT NULL,
    name text NOT NULL,
    unit text NOT NULL,
    safety integer NOT NULL CHECK (safety >= 0)
);
CREATE TABLE IF NOT EXISTS erp.stock_key (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sku_id uuid NOT NULL REFERENCES erp.sku,
    warehouse text NOT NULL,
    UNIQUE (sku_id, warehouse)
);
CREATE TABLE IF NOT EXISTS erp.stock_hold (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    stock_id uuid NOT NULL REFERENCES erp.stock_key,
    party_id uuid NOT NULL REFERENCES erp.party,
    quantity integer NOT NULL CHECK (quantity > 0),
    remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND quantity),
    expires_at timestamptz NOT NULL,
    requester bigint NOT NULL,
    state text NOT NULL CHECK (state IN ('pending','approved','released')),
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS active_hold ON erp.stock_hold (stock_id, state, expires_at);
CREATE TABLE IF NOT EXISTS erp.reservation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    stock_id uuid NOT NULL REFERENCES erp.stock_key,
    party_id uuid NOT NULL REFERENCES erp.party,
    hold_id uuid REFERENCES erp.stock_hold,
    line_ref text UNIQUE NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND quantity),
    shipped integer NOT NULL DEFAULT 0 CHECK (shipped >= 0),
    returned integer NOT NULL DEFAULT 0 CHECK (returned BETWEEN 0 AND shipped),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (remaining + shipped <= quantity)
);
CREATE INDEX IF NOT EXISTS stock_reservations ON erp.reservation (stock_id);
CREATE TABLE IF NOT EXISTS erp.action (
    id uuid PRIMARY KEY,
    actor bigint NOT NULL,
    operation text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS erp.stock_move (
    action_id uuid PRIMARY KEY REFERENCES erp.action,
    stock_id uuid NOT NULL REFERENCES erp.stock_key,
    party_id uuid REFERENCES erp.party,
    hold_id uuid REFERENCES erp.stock_hold,
    reservation_id uuid REFERENCES erp.reservation,
    quantity integer NOT NULL CHECK (quantity > 0),
    delta integer NOT NULL DEFAULT 0,
    blocked_delta integer NOT NULL DEFAULT 0,
    note text NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_moves ON erp.stock_move (stock_id);
CREATE OR REPLACE VIEW erp.stock AS
WITH movements AS (
    SELECT stock_id, sum(delta) AS actual, sum(blocked_delta) AS blocked
    FROM erp.stock_move GROUP BY stock_id
), holds AS (
    SELECT stock_id, sum(remaining) AS held FROM erp.stock_hold
    WHERE state = 'approved' AND expires_at > statement_timestamp() GROUP BY stock_id
), reserved AS (
    SELECT stock_id, sum(remaining) AS reserved FROM erp.reservation GROUP BY stock_id
)
SELECT k.id,k.warehouse,s.code,s.name,s.unit,s.safety,
    coalesce(m.actual,0) AS actual, coalesce(m.blocked,0) AS blocked,
    coalesce(h.held,0) AS held, coalesce(r.reserved,0) AS reserved,
    coalesce(m.actual,0)-coalesce(m.blocked,0)-coalesce(h.held,0)
        -coalesce(r.reserved,0)-s.safety AS available
FROM erp.stock_key k JOIN erp.sku s ON s.id=k.sku_id
LEFT JOIN movements m ON m.stock_id=k.id
LEFT JOIN holds h ON h.stock_id=k.id
LEFT JOIN reserved r ON r.stock_id=k.id;
