import crypto from 'node:crypto';
import express from 'express';
import { getDb } from './db.js';

export function signBaitCheckPayload(secret, rawBody) {
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${digest}`;
}

export function verifyBaitCheckSignature(secret, rawBody, signatureHeader) {
  if (!secret || !signatureHeader || !rawBody) return false;
  const expected = Buffer.from(signBaitCheckPayload(secret, rawBody), 'utf8');
  const provided = Buffer.from(String(signatureHeader).trim(), 'utf8');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

function resolveTenantSecret(tenantSlug) {
  const slugKey = String(tenantSlug || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  if (slugKey && process.env[`BAITCHECK_WEBHOOK_SECRET_${slugKey}`]) {
    return process.env[`BAITCHECK_WEBHOOK_SECRET_${slugKey}`].trim();
  }
  return (process.env.BAITCHECK_WEBHOOK_SECRET || '').trim();
}

export function createBaitCheckRouter() {
  const router = express.Router();

  router.post('/roster', (req, res) => {
    const body = req.body || {};
    const tenantSlug = String(body.tenant_slug || '').trim().toLowerCase();
    if (!tenantSlug) {
      return res.status(400).json({ error: 'Missing tenant_slug' });
    }

    const secret = resolveTenantSecret(tenantSlug);
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(body), 'utf8');
    if (!verifyBaitCheckSignature(secret, rawBody, req.headers['x-baitcheck-signature'])) {
      return res.status(401).json({ error: 'Invalid X-BaitCheck-Signature' });
    }

    const staffList = Array.isArray(body.staff) ? body.staff : [];
    const db = getDb();
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT OR IGNORE INTO organisations (organisation_id, name, timezone, created_at, updated_at)
         VALUES (?, ?, 'UTC', ?, ?)`
      ).run(tenantSlug, tenantSlug, now, now);

      const upsertStmt = db.prepare(
        `INSERT INTO participants (
           participant_id, organisation_id, external_id, display_alias,
           department, status, email, full_name, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(organisation_id, external_id) DO UPDATE SET
           display_alias = excluded.display_alias,
           department = excluded.department,
           status = excluded.status,
           email = excluded.email,
           full_name = excluded.full_name,
           updated_at = excluded.updated_at`
      );

      let upserted = 0;
      for (const s of staffList) {
        const email = String(s?.email || '').trim().toLowerCase();
        if (!email) continue;
        const fullName = [s.first_name, s.last_name].filter(Boolean).join(' ').trim();
        const alias = fullName || s.username || email.split('@')[0];
        const dept = String(s.department || 'General').trim();
        const status = s.is_active === false ? 'inactive' : 'active';
        upsertStmt.run(
          `bc-${crypto.randomUUID()}`,
          tenantSlug,
          email,
          alias,
          dept,
          status,
          email,
          fullName || alias,
          now,
          now
        );
        upserted += 1;
      }

      db.exec('COMMIT');
      return res.json({ synced: true, tenant_slug: tenantSlug, upserted });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      return res.status(500).json({ error: err.message || 'Roster sync failed' });
    }
  });

  return router;
}

export async function emitBaitCheckMissionEvent({ participantId, attemptId, normalizedScore, progression }) {
  if (!participantId) return;
  const db = getDb();
  const participant = db
    .prepare('SELECT email, organisation_id FROM participants WHERE participant_id = ?')
    .get(participantId);
  if (!participant?.email || !participant?.organisation_id) return;

  const tenantSlug = String(participant.organisation_id).trim().toLowerCase();
  const secret = resolveTenantSecret(tenantSlug);
  const baseUrl = (process.env.BAITCHECK_V2_URL || 'https://v2.baitcheck.io').replace(/\/+$/, '');
  if (!secret || !baseUrl) return;

  const xpDelta = Array.isArray(progression?.xp_awarded)
    ? progression.xp_awarded.reduce((sum, item) => sum + Number(item?.amount || item?.xp || 0), 0)
    : 0;

  const rawBody = JSON.stringify({
    email: participant.email,
    event_type: 'mission_completed',
    score: Number(normalizedScore || 0),
    xp_delta: xpDelta,
    attempt_id: attemptId,
  });
  const sig = signBaitCheckPayload(secret, Buffer.from(rawBody, 'utf8'));

  try {
    await fetch(`${baseUrl}/api/cyberquest/events/${encodeURIComponent(tenantSlug)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BaitCheck-Signature': sig,
      },
      body: rawBody,
    });
  } catch {
    // Non-blocking: never disrupt player mission completion
  }
}
