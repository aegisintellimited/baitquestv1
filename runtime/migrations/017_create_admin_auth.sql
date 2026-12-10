-- Phase 1 Admin Authentication & Mandatory 2FA (TOTP + Recovery Codes + Invites)

CREATE TABLE IF NOT EXISTS admin_users (
    admin_id        TEXT PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name       TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('owner', 'admin')),
    status          TEXT NOT NULL DEFAULT 'pending_2fa' CHECK(status IN ('pending_2fa', 'active', 'disabled')),
    totp_secret_enc TEXT,
    totp_verified   INTEGER NOT NULL DEFAULT 0,
    totp_last_step  INTEGER,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    last_login_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);
CREATE INDEX IF NOT EXISTS idx_admin_users_status ON admin_users(status);

CREATE TABLE IF NOT EXISTS admin_recovery_codes (
    code_id    TEXT PRIMARY KEY,
    admin_id   TEXT NOT NULL REFERENCES admin_users(admin_id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL,
    used_at    TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_recovery_admin ON admin_recovery_codes(admin_id);

CREATE TABLE IF NOT EXISTS admin_sessions (
    session_id   TEXT PRIMARY KEY,
    admin_id     TEXT NOT NULL REFERENCES admin_users(admin_id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    mfa_verified INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    revoked_at   TEXT,
    user_agent   TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_invites (
    invite_id   TEXT PRIMARY KEY,
    email       TEXT NOT NULL COLLATE NOCASE,
    full_name   TEXT NOT NULL,
    role        TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('owner', 'admin')),
    token_hash  TEXT NOT NULL UNIQUE,
    invited_by  TEXT REFERENCES admin_users(admin_id),
    expires_at  TEXT NOT NULL,
    consumed_at TEXT,
    revoked_at  TEXT,
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_invites_email ON admin_invites(email);
