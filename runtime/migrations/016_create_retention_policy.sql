-- AEG-396: Default retention policy configuration table.
-- Operators should review and adjust policy_note and retention_days before
-- running any retention commands against a live installation.

CREATE TABLE IF NOT EXISTS retention_policies (
    policy_id            TEXT PRIMARY KEY,
    data_class           TEXT NOT NULL UNIQUE,
    retention_days       INTEGER,
    anonymise_not_delete INTEGER NOT NULL DEFAULT 0,
    policy_note          TEXT,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);

INSERT OR IGNORE INTO retention_policies VALUES
    ('rp-sessions',    'participant_sessions', 90,   0,
     'Expired sessions purged after 90 days. Safe to reduce; do not set below session lifetime.',
     datetime('now'), datetime('now')),
    ('rp-oidc',        'oidc_transactions',    30,   0,
     'Consumed or expired OIDC transactions purged after 30 days.',
     datetime('now'), datetime('now')),
    ('rp-invitations', 'invitations',          365,  0,
     'Unused or expired invitations purged after 1 year. Adjust per institutional policy.',
     datetime('now'), datetime('now')),
    ('rp-attempts',    'attempts',             NULL, 0,
     'Retained indefinitely by default. Consult your institutional data-retention policy before setting a value.',
     datetime('now'), datetime('now')),
    ('rp-participants','participants',         NULL, 1,
     'Anonymised on explicit operator request; never auto-deleted. Profile PII replaced with stable hashed placeholders.',
     datetime('now'), datetime('now'));

