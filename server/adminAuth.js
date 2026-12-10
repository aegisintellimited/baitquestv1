import crypto from 'node:crypto';
import express from 'express';
import { getDb, withTransaction } from './db.js';
import { recordAuditEvent } from './audit.js';
import {
  buildOtpauthUri,
  decryptSecret,
  encryptSecret,
  generateQrDataUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  normalizeRecoveryCode,
  sha256Hex,
  timingSafeStringEqual,
  verifyPassword,
  verifyTotpCode,
} from './totp.js';

export const ADMIN_SESSION_COOKIE = 'bq_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

// Bounded in-memory MFA challenge & rate-limit stores
const pendingMfaChallenges = new Map(); // tokenHash -> { adminId, expiresAt }
const loginRateLimiter = new Map(); // key -> { count, resetAt }

function checkRateLimit(key, maxAttempts = 10, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const entry = loginRateLimiter.get(key);
  if (!entry || entry.resetAt <= now) {
    loginRateLimiter.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getCookieOptions(req) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps ? true : undefined,
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

function validateCsrfForCookieMutation(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host;
    if (reqHost && originHost === reqHost) return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && new URL(appUrl).host === originHost) return true;
  } catch {
    return false;
  }
  return false;
}

function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  return null;
}

function validateEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 254) {
    return null;
  }
  return clean;
}

function countActiveVerifiedAdmins(db) {
  return Number(
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM admin_users WHERE status = 'active' AND totp_verified = 1"
      )
      .get()?.c || 0
  );
}

function issueAdminSession(db, adminId, req) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const sessionId = `adm_sess_${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO admin_sessions (
      session_id, admin_id, token_hash, mfa_verified, created_at, expires_at, last_seen_at, user_agent
    ) VALUES (?, ?, ?, 1, ?, ?, ?, ?)`
  ).run(
    sessionId,
    adminId,
    tokenHash,
    now.toISOString(),
    expiresAt,
    now.toISOString(),
    String(req.headers['user-agent'] || '').slice(0, 255)
  );

  db.prepare('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE admin_id = ?').run(
    now.toISOString(),
    now.toISOString(),
    adminId
  );

  return { rawToken, sessionId, expiresAt };
}

function sanitizeAdmin(row) {
  if (!row) return null;
  return {
    admin_id: row.admin_id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    status: row.status,
    totp_verified: Boolean(row.totp_verified),
    created_at: row.created_at,
    last_login_at: row.last_login_at || null,
  };
}

export function resolveAdminFromRequest(req) {
  const db = getDb();
  let rawToken = null;
  let viaCookie = false;

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  }

  // Check operator API key (for CLI / headless automation when explicitly configured in env)
  const configuredOpKey = process.env.BAITQUEST_OPERATOR_API_KEY?.trim();
  if (
    rawToken &&
    configuredOpKey &&
    configuredOpKey !== 'dev-operator-key-insecure' &&
    timingSafeStringEqual(rawToken, configuredOpKey)
  ) {
    return {
      type: 'operator_key',
      admin: {
        admin_id: 'operator-key',
        email: 'operator@system',
        full_name: 'Operator API Key',
        role: 'owner',
        status: 'active',
        totp_verified: true,
      },
      viaCookie: false,
    };
  }

  if (!rawToken && req.cookies?.[ADMIN_SESSION_COOKIE]) {
    rawToken = req.cookies[ADMIN_SESSION_COOKIE];
    viaCookie = true;
  }

  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const row = db
    .prepare(
      `SELECT s.session_id, s.expires_at, s.revoked_at, s.mfa_verified,
              a.admin_id, a.email, a.full_name, a.role, a.status, a.totp_verified, a.created_at, a.last_login_at
       FROM admin_sessions s
       JOIN admin_users a ON a.admin_id = s.admin_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row || row.revoked_at || !row.mfa_verified) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.status !== 'active' || !row.totp_verified) return null;

  db.prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE session_id = ?').run(
    new Date().toISOString(),
    row.session_id
  );

  return {
    type: 'admin_session',
    sessionId: row.session_id,
    admin: sanitizeAdmin(row),
    viaCookie,
  };
}

export function requireAdminAuth(req, res, next) {
  const auth = resolveAdminFromRequest(req);
  if (!auth) {
    return res.status(401).json({ error: 'Admin authentication with 2FA required.' });
  }
  if (auth.viaCookie && !validateCsrfForCookieMutation(req)) {
    return res.status(403).json({ error: 'CSRF validation failed.' });
  }
  req.adminAuth = auth;
  return next();
}

export function createAdminAuthRouter() {
  const router = express.Router();

  // 1. Check bootstrap & auth status
  router.get('/auth/status', (req, res) => {
    const db = getDb();
    const activeAdmins = countActiveVerifiedAdmins(db);
    const auth = resolveAdminFromRequest(req);
    const org = db.prepare('SELECT organisation_id, name, timezone FROM organisations LIMIT 1').get();
    res.json({
      bootstrapped: activeAdmins > 0,
      admin_count: activeAdmins,
      authenticated: Boolean(auth),
      admin: auth?.admin || null,
      organisation: org || null,
    });
  });

  // 2. First-run Bootstrap Step 1: Create primary admin + generate TOTP QR
  router.post('/bootstrap/start', async (req, res) => {
    try {
      const email = validateEmail(req.body?.email);
      const fullName = String(req.body?.full_name || '').trim();
      const password = String(req.body?.password || '');

      if (!email) return res.status(400).json({ error: 'Please provide a valid email address.' });
      if (!fullName || fullName.length > 120) {
        return res.status(400).json({ error: 'Full name is required (max 120 characters).' });
      }
      const pwError = validatePasswordStrength(password);
      if (pwError) return res.status(400).json({ error: pwError });

      const totpSecret = generateTotpSecret();
      const totpEnc = encryptSecret(totpSecret);
      const passwordHash = hashPassword(password);
      const now = new Date().toISOString();

      const adminId = withTransaction((db) => {
        if (countActiveVerifiedAdmins(db) > 0) {
          throw Object.assign(new Error('Initial admin setup has already been completed.'), {
            statusCode: 403,
          });
        }
        // Clean up any abandoned unverified bootstrap records
        db.prepare("DELETE FROM admin_users WHERE status = 'pending_2fa' AND totp_verified = 0").run();

        const id = `adm_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO admin_users (
            admin_id, email, full_name, password_hash, role, status,
            totp_secret_enc, totp_verified, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'owner', 'pending_2fa', ?, 0, ?, ?)`
        ).run(id, email, fullName, passwordHash, totpEnc, now, now);

        recordAuditEvent({
          db,
          actorType: 'system',
          actorId: 'bootstrap',
          action: 'admin.bootstrap.started',
          targetType: 'admin_user',
          targetId: id,
          metadata: { email },
        });
        return id;
      });

      const otpauthUri = buildOtpauthUri({ secret: totpSecret, email });
      const qrDataUrl = await generateQrDataUrl(otpauthUri);

      const setupToken = crypto.randomBytes(24).toString('base64url');
      pendingMfaChallenges.set(sha256Hex(setupToken), {
        adminId,
        purpose: 'bootstrap',
        expiresAt: Date.now() + 15 * 60 * 1000,
      });

      return res.status(201).json({
        setup_token: setupToken,
        totp_secret: totpSecret,
        otpauth_uri: otpauthUri,
        qr_data_url: qrDataUrl,
        email,
        full_name: fullName,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Bootstrap failed.' });
    }
  });

  // 3. First-run Bootstrap Step 2: Verify TOTP, lock bootstrap, issue recovery codes + session
  router.post('/bootstrap/verify', (req, res) => {
    try {
      const setupToken = String(req.body?.setup_token || '');
      const totpCode = String(req.body?.totp_code || '');
      const orgName = String(req.body?.organisation_name || '').trim();
      const orgTimezone = String(req.body?.organisation_timezone || 'UTC').trim() || 'UTC';

      const challengeKey = sha256Hex(setupToken);
      const challenge = pendingMfaChallenges.get(challengeKey);
      if (!challenge || challenge.purpose !== 'bootstrap' || challenge.expiresAt <= Date.now()) {
        pendingMfaChallenges.delete(challengeKey);
        return res.status(400).json({ error: 'Setup session expired. Please restart initial setup.' });
      }

      const result = withTransaction((db) => {
        if (countActiveVerifiedAdmins(db) > 0) {
          throw Object.assign(new Error('Initial admin setup has already been completed.'), {
            statusCode: 403,
          });
        }

        const admin = db
          .prepare('SELECT * FROM admin_users WHERE admin_id = ?')
          .get(challenge.adminId);
        if (!admin || admin.status !== 'pending_2fa') {
          throw Object.assign(new Error('Pending admin account not found.'), { statusCode: 404 });
        }

        const secret = decryptSecret(admin.totp_secret_enc);
        const verification = verifyTotpCode(secret, totpCode, { lastUsedStep: admin.totp_last_step });
        if (!verification.valid) {
          throw Object.assign(new Error('Invalid 6-digit authenticator code. Please try again.'), {
            statusCode: 400,
          });
        }

        const now = new Date().toISOString();
        db.prepare(
          `UPDATE admin_users
           SET status = 'active', totp_verified = 1, totp_last_step = ?, updated_at = ?
           WHERE admin_id = ?`
        ).run(verification.step, now, admin.admin_id);

        const recoveryCodes = generateRecoveryCodes(8);
        const insertRecovery = db.prepare(
          'INSERT INTO admin_recovery_codes (code_id, admin_id, code_hash, created_at) VALUES (?, ?, ?, ?)'
        );
        for (const code of recoveryCodes) {
          insertRecovery.run(
            `rc_${crypto.randomUUID()}`,
            admin.admin_id,
            sha256Hex(normalizeRecoveryCode(code)),
            now
          );
        }

        // Optional quick organisation creation during first-run wizard
        if (orgName) {
          const existingOrg = db.prepare('SELECT organisation_id FROM organisations LIMIT 1').get();
          if (!existingOrg) {
            db.prepare(
              `INSERT INTO organisations (organisation_id, name, timezone, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)`
            ).run(`org_${crypto.randomUUID()}`, orgName, orgTimezone, now, now);
          }
        }

        const session = issueAdminSession(db, admin.admin_id, req);
        const updatedAdmin = db
          .prepare('SELECT * FROM admin_users WHERE admin_id = ?')
          .get(admin.admin_id);

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: admin.admin_id,
          action: 'admin.bootstrap.completed',
          targetType: 'admin_user',
          targetId: admin.admin_id,
          metadata: { email: admin.email, organisation_created: Boolean(orgName) },
        });

        return { admin: sanitizeAdmin(updatedAdmin), recoveryCodes, session };
      });

      pendingMfaChallenges.delete(challengeKey);
      res.cookie(ADMIN_SESSION_COOKIE, result.session.rawToken, getCookieOptions(req));

      return res.json({
        bootstrapped: true,
        admin: result.admin,
        token: result.session.rawToken,
        recovery_codes: result.recoveryCodes,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Verification failed.' });
    }
  });

  // 4. Standard Login Step 1: Email + Password -> MFA Challenge
  router.post('/auth/login', (req, res) => {
    const email = validateEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const clientIp = req.ip || 'unknown';

    if (!checkRateLimit(`login:${clientIp}:${email || 'anon'}`, 12, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many login attempts. Please wait and try again.' });
    }
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const db = getDb();
    const admin = db.prepare('SELECT * FROM admin_users WHERE email = ?').get(email);
    const valid = admin && admin.status === 'active' && admin.totp_verified && verifyPassword(password, admin.password_hash);

    if (!valid) {
      recordAuditEvent({
        db,
        actorType: 'anonymous',
        actorId: email,
        action: 'admin.login.failed',
        outcome: 'failure',
        metadata: { reason: 'invalid_credentials' },
      });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const mfaToken = crypto.randomBytes(24).toString('base64url');
    pendingMfaChallenges.set(sha256Hex(mfaToken), {
      adminId: admin.admin_id,
      purpose: 'login',
      expiresAt: Date.now() + MFA_CHALLENGE_TTL_MS,
    });

    return res.json({
      mfa_required: true,
      mfa_token: mfaToken,
      email: admin.email,
    });
  });

  // 5. Standard Login Step 2: Verify 6-digit TOTP or Recovery Code
  router.post('/auth/verify-2fa', (req, res) => {
    const mfaToken = String(req.body?.mfa_token || '');
    const code = String(req.body?.code || '').trim();
    const useRecovery = Boolean(req.body?.use_recovery_code);
    const clientIp = req.ip || 'unknown';

    if (!checkRateLimit(`mfa:${clientIp}`, 15, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many verification attempts. Please wait.' });
    }

    const challengeKey = sha256Hex(mfaToken);
    const challenge = pendingMfaChallenges.get(challengeKey);
    if (!challenge || challenge.purpose !== 'login' || challenge.expiresAt <= Date.now()) {
      pendingMfaChallenges.delete(challengeKey);
      return res.status(401).json({ error: '2FA challenge expired. Please sign in again.' });
    }

    try {
      const result = withTransaction((db) => {
        const admin = db
          .prepare('SELECT * FROM admin_users WHERE admin_id = ?')
          .get(challenge.adminId);
        if (!admin || admin.status !== 'active' || !admin.totp_verified) {
          throw Object.assign(new Error('Account is unavailable.'), { statusCode: 403 });
        }

        const now = new Date().toISOString();
        let method = 'totp';

        if (useRecovery || code.includes('-') || code.length > 6) {
          method = 'recovery_code';
          const normalizedHash = sha256Hex(normalizeRecoveryCode(code));
          const rc = db
            .prepare(
              'SELECT code_id FROM admin_recovery_codes WHERE admin_id = ? AND code_hash = ? AND used_at IS NULL'
            )
            .get(admin.admin_id, normalizedHash);
          if (!rc) {
            recordAuditEvent({
              db,
              actorType: 'admin',
              actorId: admin.admin_id,
              action: 'admin.login.mfa_failed',
              outcome: 'failure',
              metadata: { method },
            });
            throw Object.assign(new Error('Invalid or already-used recovery code.'), {
              statusCode: 401,
            });
          }
          db.prepare('UPDATE admin_recovery_codes SET used_at = ? WHERE code_id = ?').run(
            now,
            rc.code_id
          );
        } else {
          const secret = decryptSecret(admin.totp_secret_enc);
          const check = verifyTotpCode(secret, code, { lastUsedStep: admin.totp_last_step });
          if (!check.valid) {
            recordAuditEvent({
              db,
              actorType: 'admin',
              actorId: admin.admin_id,
              action: 'admin.login.mfa_failed',
              outcome: 'failure',
              metadata: { method },
            });
            throw Object.assign(new Error('Invalid 6-digit authenticator code.'), {
              statusCode: 401,
            });
          }
          db.prepare('UPDATE admin_users SET totp_last_step = ?, updated_at = ? WHERE admin_id = ?').run(
            check.step,
            now,
            admin.admin_id
          );
        }

        const session = issueAdminSession(db, admin.admin_id, req);
        const remainingRecovery = Number(
          db
            .prepare(
              'SELECT COUNT(*) AS c FROM admin_recovery_codes WHERE admin_id = ? AND used_at IS NULL'
            )
            .get(admin.admin_id)?.c || 0
        );

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: admin.admin_id,
          action: 'admin.login.succeeded',
          targetType: 'admin_session',
          targetId: session.sessionId,
          metadata: { method },
        });

        return {
          admin: sanitizeAdmin(admin),
          session,
          remaining_recovery_codes: remainingRecovery,
        };
      });

      pendingMfaChallenges.delete(challengeKey);
      res.cookie(ADMIN_SESSION_COOKIE, result.session.rawToken, getCookieOptions(req));

      return res.json({
        authenticated: true,
        admin: result.admin,
        token: result.session.rawToken,
        remaining_recovery_codes: result.remaining_recovery_codes,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || '2FA verification failed.' });
    }
  });

  // 6. Logout
  router.post('/auth/logout', (req, res) => {
    const auth = resolveAdminFromRequest(req);
    if (auth?.sessionId) {
      const db = getDb();
      db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE session_id = ?').run(
        new Date().toISOString(),
        auth.sessionId
      );
      recordAuditEvent({
        db,
        actorType: 'admin',
        actorId: auth.admin.admin_id,
        action: 'admin.logout',
        targetType: 'admin_session',
        targetId: auth.sessionId,
      });
    }
    res.clearCookie(ADMIN_SESSION_COOKIE, getCookieOptions(req));
    return res.json({ ok: true });
  });

  // 7. List admins & pending invites (authenticated admins only)
  router.get('/admins', requireAdminAuth, (req, res) => {
    const db = getDb();
    const admins = db
      .prepare('SELECT * FROM admin_users ORDER BY created_at ASC')
      .all()
      .map(sanitizeAdmin);
    const invites = db
      .prepare(
        `SELECT invite_id, email, full_name, role, invited_by, expires_at, consumed_at, revoked_at, created_at
         FROM admin_invites
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all();
    res.json({ admins, invites });
  });

  // 8. Invite/create another admin (generates single-use expiring setup link)
  router.post('/invites', requireAdminAuth, (req, res) => {
    const email = validateEmail(req.body?.email);
    const fullName = String(req.body?.full_name || '').trim();
    const role = req.body?.role === 'owner' ? 'owner' : 'admin';

    if (!email) return res.status(400).json({ error: 'Valid email address is required.' });
    if (!fullName || fullName.length > 120) {
      return res.status(400).json({ error: 'Full name is required.' });
    }

    try {
      const created = withTransaction((db) => {
        const existing = db.prepare('SELECT admin_id, status FROM admin_users WHERE email = ?').get(email);
        if (existing && existing.status !== 'pending_2fa') {
          throw Object.assign(new Error('An admin account with this email already exists.'), {
            statusCode: 409,
          });
        }

        const now = new Date();
        const inviteId = `adinv_${crypto.randomUUID()}`;
        const rawToken = crypto.randomBytes(24).toString('base64url');
        const tokenHash = sha256Hex(rawToken);
        const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
        const invitedBy =
          req.adminAuth.type === 'admin_session' ? req.adminAuth.admin.admin_id : null;

        db.prepare(
          `UPDATE admin_invites
           SET revoked_at = ?
           WHERE email = ? AND consumed_at IS NULL AND revoked_at IS NULL`
        ).run(now.toISOString(), email);

        db.prepare(
          `INSERT INTO admin_invites (
            invite_id, email, full_name, role, token_hash, invited_by, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(inviteId, email, fullName, role, tokenHash, invitedBy, expiresAt, now.toISOString());

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: req.adminAuth.admin.admin_id,
          action: 'admin.invite.created',
          targetType: 'admin_invite',
          targetId: inviteId,
          metadata: { email, role },
        });

        return { invite_id: inviteId, email, full_name: fullName, role, expires_at: expiresAt, rawToken };
      });

      const baseUrl =
        process.env.APP_URL?.trim()?.replace(/\/+$/, '') ||
        `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host}`;

      return res.status(201).json({
        invite_id: created.invite_id,
        email: created.email,
        full_name: created.full_name,
        role: created.role,
        expires_at: created.expires_at,
        invite_token: created.rawToken,
        invite_url: `${baseUrl}/admin/?admin_invite=${encodeURIComponent(created.rawToken)}`,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Could not create invite.' });
    }
  });

  // 9. Revoke pending admin invite
  router.delete('/invites/:inviteId', requireAdminAuth, (req, res) => {
    const db = getDb();
    const now = new Date().toISOString();
    const result = db
      .prepare(
        'UPDATE admin_invites SET revoked_at = ? WHERE invite_id = ? AND consumed_at IS NULL AND revoked_at IS NULL'
      )
      .run(now, req.params.inviteId);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Active invite not found.' });
    }
    recordAuditEvent({
      db,
      actorType: 'admin',
      actorId: req.adminAuth.admin.admin_id,
      action: 'admin.invite.revoked',
      targetType: 'admin_invite',
      targetId: req.params.inviteId,
    });
    return res.json({ ok: true });
  });

  // 10. Public preview of an admin invite token
  router.get('/invites/preview', (req, res) => {
    const token = String(req.query?.token || '');
    if (!token) return res.status(400).json({ error: 'Invite token is required.' });
    const db = getDb();
    const invite = db
      .prepare('SELECT invite_id, email, full_name, role, expires_at, consumed_at, revoked_at FROM admin_invites WHERE token_hash = ?')
      .get(sha256Hex(token));
    if (!invite || invite.consumed_at || invite.revoked_at || new Date(invite.expires_at).getTime() <= Date.now()) {
      return res.status(404).json({ error: 'Invite link is invalid or has expired.' });
    }
    return res.json({
      valid: true,
      email: invite.email,
      full_name: invite.full_name,
      role: invite.role,
      expires_at: invite.expires_at,
    });
  });

  // 11. Accept Admin Invite Step 1: Set password + generate TOTP QR
  router.post('/invites/accept/start', async (req, res) => {
    try {
      const token = String(req.body?.invite_token || '');
      const password = String(req.body?.password || '');
      const pwError = validatePasswordStrength(password);
      if (pwError) return res.status(400).json({ error: pwError });

      const totpSecret = generateTotpSecret();
      const totpEnc = encryptSecret(totpSecret);
      const passwordHash = hashPassword(password);

      const { adminId, invite } = withTransaction((db) => {
        const inv = db
          .prepare('SELECT * FROM admin_invites WHERE token_hash = ?')
          .get(sha256Hex(token));
        if (!inv || inv.consumed_at || inv.revoked_at || new Date(inv.expires_at).getTime() <= Date.now()) {
          throw Object.assign(new Error('Invite link is invalid or has expired.'), { statusCode: 404 });
        }

        const existing = db.prepare('SELECT * FROM admin_users WHERE email = ?').get(inv.email);
        if (existing && existing.status !== 'pending_2fa') {
          throw Object.assign(new Error('An admin account with this email already exists.'), {
            statusCode: 409,
          });
        }
        if (existing) {
          db.prepare('DELETE FROM admin_users WHERE admin_id = ?').run(existing.admin_id);
        }

        const now = new Date().toISOString();
        const id = `adm_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO admin_users (
            admin_id, email, full_name, password_hash, role, status,
            totp_secret_enc, totp_verified, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending_2fa', ?, 0, ?, ?)`
        ).run(id, inv.email, inv.full_name, passwordHash, inv.role, totpEnc, now, now);

        return { adminId: id, invite: inv };
      });

      const otpauthUri = buildOtpauthUri({ secret: totpSecret, email: invite.email });
      const qrDataUrl = await generateQrDataUrl(otpauthUri);
      const setupToken = crypto.randomBytes(24).toString('base64url');

      pendingMfaChallenges.set(sha256Hex(setupToken), {
        adminId,
        inviteId: invite.invite_id,
        purpose: 'invite_accept',
        expiresAt: Date.now() + 15 * 60 * 1000,
      });

      return res.status(201).json({
        setup_token: setupToken,
        totp_secret: totpSecret,
        otpauth_uri: otpauthUri,
        qr_data_url: qrDataUrl,
        email: invite.email,
        full_name: invite.full_name,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Could not start invite setup.' });
    }
  });

  // 12. Accept Admin Invite Step 2: Verify TOTP -> consume invite atomically & activate admin
  router.post('/invites/accept/verify', (req, res) => {
    const setupToken = String(req.body?.setup_token || '');
    const totpCode = String(req.body?.totp_code || '');
    const challengeKey = sha256Hex(setupToken);
    const challenge = pendingMfaChallenges.get(challengeKey);

    if (!challenge || challenge.purpose !== 'invite_accept' || challenge.expiresAt <= Date.now()) {
      pendingMfaChallenges.delete(challengeKey);
      return res.status(400).json({ error: 'Setup session expired. Please open your invite link again.' });
    }

    try {
      const result = withTransaction((db) => {
        const inv = db
          .prepare('SELECT * FROM admin_invites WHERE invite_id = ?')
          .get(challenge.inviteId);
        if (!inv || inv.consumed_at || inv.revoked_at || new Date(inv.expires_at).getTime() <= Date.now()) {
          throw Object.assign(new Error('Invite is no longer valid.'), { statusCode: 409 });
        }

        const admin = db.prepare('SELECT * FROM admin_users WHERE admin_id = ?').get(challenge.adminId);
        if (!admin || admin.status !== 'pending_2fa') {
          throw Object.assign(new Error('Pending admin record not found.'), { statusCode: 404 });
        }

        const secret = decryptSecret(admin.totp_secret_enc);
        const check = verifyTotpCode(secret, totpCode, { lastUsedStep: admin.totp_last_step });
        if (!check.valid) {
          throw Object.assign(new Error('Invalid 6-digit authenticator code.'), { statusCode: 400 });
        }

        const now = new Date().toISOString();
        db.prepare(
          `UPDATE admin_users
           SET status = 'active', totp_verified = 1, totp_last_step = ?, updated_at = ?
           WHERE admin_id = ?`
        ).run(check.step, now, admin.admin_id);

        db.prepare('UPDATE admin_invites SET consumed_at = ? WHERE invite_id = ?').run(
          now,
          inv.invite_id
        );

        const recoveryCodes = generateRecoveryCodes(8);
        const insertRecovery = db.prepare(
          'INSERT INTO admin_recovery_codes (code_id, admin_id, code_hash, created_at) VALUES (?, ?, ?, ?)'
        );
        for (const code of recoveryCodes) {
          insertRecovery.run(
            `rc_${crypto.randomUUID()}`,
            admin.admin_id,
            sha256Hex(normalizeRecoveryCode(code)),
            now
          );
        }

        const session = issueAdminSession(db, admin.admin_id, req);
        const updatedAdmin = db
          .prepare('SELECT * FROM admin_users WHERE admin_id = ?')
          .get(admin.admin_id);

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: admin.admin_id,
          action: 'admin.invite.accepted',
          targetType: 'admin_user',
          targetId: admin.admin_id,
          metadata: { email: admin.email, invite_id: inv.invite_id },
        });

        return { admin: sanitizeAdmin(updatedAdmin), recoveryCodes, session };
      });

      pendingMfaChallenges.delete(challengeKey);
      res.cookie(ADMIN_SESSION_COOKIE, result.session.rawToken, getCookieOptions(req));

      return res.json({
        authenticated: true,
        admin: result.admin,
        token: result.session.rawToken,
        recovery_codes: result.recoveryCodes,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Verification failed.' });
    }
  });

  // 13. Update admin status (with last-active-admin lockout guard)
  router.patch('/admins/:adminId', requireAdminAuth, (req, res) => {
    const targetId = req.params.adminId;
    const status = req.body?.status;
    if (!['active', 'disabled'].includes(status)) {
      return res.status(400).json({ error: "Status must be 'active' or 'disabled'." });
    }

    try {
      const updated = withTransaction((db) => {
        const target = db.prepare('SELECT * FROM admin_users WHERE admin_id = ?').get(targetId);
        if (!target) {
          throw Object.assign(new Error('Admin not found.'), { statusCode: 404 });
        }
        if (status === 'disabled') {
          if (targetId === req.adminAuth.admin.admin_id) {
            throw Object.assign(
              new Error('You cannot disable your own administrator account.'),
              { statusCode: 409 }
            );
          }
          if (target.status === 'active' && countActiveVerifiedAdmins(db) <= 1) {
            throw Object.assign(
              new Error('Cannot disable the last active administrator.'),
              { statusCode: 409 }
            );
          }
          // Revoke active sessions immediately
          db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE admin_id = ? AND revoked_at IS NULL').run(
            new Date().toISOString(),
            targetId
          );
        }

        const now = new Date().toISOString();
        db.prepare('UPDATE admin_users SET status = ?, updated_at = ? WHERE admin_id = ?').run(
          status,
          now,
          targetId
        );

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: req.adminAuth.admin.admin_id,
          action: status === 'disabled' ? 'admin.disabled' : 'admin.enabled',
          targetType: 'admin_user',
          targetId,
          metadata: { email: target.email },
        });

        return sanitizeAdmin(db.prepare('SELECT * FROM admin_users WHERE admin_id = ?').get(targetId));
      });

      return res.json({ admin: updated });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Update failed.' });
    }
  });

  // 14. Permanently delete an administrator account (with self-delete & last-active-admin guards)
  router.delete('/admins/:adminId', requireAdminAuth, (req, res) => {
    const targetId = String(req.params.adminId || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'Administrator ID is required.' });
    }

    try {
      const deleted = withTransaction((db) => {
        const target = db.prepare('SELECT * FROM admin_users WHERE admin_id = ?').get(targetId);
        if (!target) {
          throw Object.assign(new Error('Admin not found.'), { statusCode: 404 });
        }
        if (targetId === req.adminAuth.admin.admin_id) {
          throw Object.assign(
            new Error('You cannot delete your own administrator account.'),
            { statusCode: 409 }
          );
        }
        if (target.status === 'active' && Number(target.totp_verified) === 1 && countActiveVerifiedAdmins(db) <= 1) {
          throw Object.assign(
            new Error('Cannot delete the last active administrator.'),
            { statusCode: 409 }
          );
        }

        // Preserve invite history while clearing FK reference, then remove sessions, recovery codes, and admin row
        db.prepare('UPDATE admin_invites SET invited_by = NULL WHERE invited_by = ?').run(targetId);
        db.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').run(targetId);
        db.prepare('DELETE FROM admin_recovery_codes WHERE admin_id = ?').run(targetId);
        db.prepare('DELETE FROM admin_users WHERE admin_id = ?').run(targetId);

        recordAuditEvent({
          db,
          actorType: 'admin',
          actorId: req.adminAuth.admin.admin_id,
          action: 'admin.deleted',
          targetType: 'admin_user',
          targetId,
          metadata: { email: target.email, full_name: target.full_name, role: target.role },
        });

        return target;
      });

      return res.json({ ok: true, deleted_admin_id: deleted.admin_id });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || 'Could not delete administrator.' });
    }
  });

  return router;
}
