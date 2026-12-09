CREATE TABLE IF NOT EXISTS oidc_transactions (
    transaction_id        TEXT PRIMARY KEY,
    state                 TEXT NOT NULL UNIQUE,
    nonce                 TEXT NOT NULL,
    invitation_token_hash TEXT NOT NULL,
    redirect_back         TEXT,
    created_at            TEXT NOT NULL,
    expires_at            TEXT NOT NULL,
    consumed_at           TEXT
);

CREATE INDEX IF NOT EXISTS idx_oidc_state ON oidc_transactions(state);
CREATE INDEX IF NOT EXISTS idx_oidc_expires ON oidc_transactions(expires_at);
