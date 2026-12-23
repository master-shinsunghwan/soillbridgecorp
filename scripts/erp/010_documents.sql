-- Closed, append-only revisions. A preview is never evidence of delivery.
CREATE TABLE IF NOT EXISTS erp.party_document (
    id uuid PRIMARY KEY REFERENCES erp.action,
    party_id uuid NOT NULL REFERENCES erp.party,
    kind text NOT NULL CHECK (kind IN ('sales','notice')),
    starts date NOT NULL,
    ends date NOT NULL CHECK (ends>=starts),
    revision integer NOT NULL CHECK (revision>0),
    reason text NOT NULL,
    document jsonb NOT NULL,
    UNIQUE (party_id,kind,starts,ends,revision)
);
CREATE TABLE IF NOT EXISTS erp.message_preview (
    id uuid PRIMARY KEY REFERENCES erp.action,
    document_id uuid NOT NULL REFERENCES erp.party_document,
    channel text NOT NULL CHECK (channel IN ('email','kakao')),
    reason text NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal>0),
    UNIQUE(document_id,channel,ordinal)
);
