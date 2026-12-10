import crypto from 'node:crypto';
import { getDb } from './db.js';

function computeEventHash(payload) {
  const canonical = [
    payload.event_id,
    String(payload.event_version),
    payload.occurred_at,
    payload.actor_type,
    payload.actor_id,
    payload.action,
    payload.target_type,
    payload.target_id,
    payload.outcome,
    payload.metadata,
    payload.request_id,
    payload.prev_hash,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function recordAuditEvent({
  actorType = 'system',
  actorId = 'system',
  action,
  targetType = '',
  targetId = '',
  outcome = 'success',
  metadata = {},
  requestId = '',
  db: providedDb = null,
}) {
  const db = providedDb || getDb();
  const lastRow = db
    .prepare('SELECT event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1')
    .get();
  const prevHash = lastRow?.event_hash || 'GENESIS';

  const event = {
    event_id: `evt_${crypto.randomUUID()}`,
    event_version: 1,
    occurred_at: new Date().toISOString(),
    actor_type: String(actorType),
    actor_id: String(actorId),
    action: String(action),
    target_type: String(targetType || ''),
    target_id: String(targetId || ''),
    outcome: String(outcome || 'success'),
    metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata || {}),
    request_id: String(requestId || ''),
    prev_hash: prevHash,
  };
  event.event_hash = computeEventHash(event);

  db.prepare(
    `INSERT INTO audit_events (
      event_id, event_version, occurred_at, actor_type, actor_id,
      action, target_type, target_id, outcome, metadata, request_id,
      prev_hash, event_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    event.event_id,
    event.event_version,
    event.occurred_at,
    event.actor_type,
    event.actor_id,
    event.action,
    event.target_type,
    event.target_id,
    event.outcome,
    event.metadata,
    event.request_id,
    event.prev_hash,
    event.event_hash
  );

  return event;
}

export function listAuditEvents({ limit = 100, offset = 0, action = null, actorId = null } = {}) {
  const db = getDb();
  const clauses = [];
  const params = [];

  if (action) {
    clauses.push('action = ?');
    params.push(action);
  }
  if (actorId) {
    clauses.push('actor_id = ?');
    params.push(actorId);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
  const safeOffset = Math.max(0, Number(offset) || 0);

  const items = db
    .prepare(
      `SELECT * FROM audit_events ${where} ORDER BY rowid DESC LIMIT ? OFFSET ?`
    )
    .all(...params, safeLimit, safeOffset)
    .map((row) => ({
      ...row,
      metadata: (() => {
        try {
          return row.metadata ? JSON.parse(row.metadata) : {};
        } catch {
          return { raw: row.metadata };
        }
      })(),
    }));

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS count FROM audit_events ${where}`)
    .get(...params);

  return { items, total: Number(totalRow?.count || 0) };
}

export function verifyAuditChain() {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM audit_events ORDER BY rowid ASC').all();
  let expectedPrev = 'GENESIS';

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.prev_hash !== expectedPrev) {
      return { valid: false, checked: i + 1, broken_event_id: row.event_id, reason: 'prev_hash_mismatch' };
    }
    const recomputed = computeEventHash(row);
    if (recomputed !== row.event_hash) {
      return { valid: false, checked: i + 1, broken_event_id: row.event_id, reason: 'event_hash_mismatch' };
    }
    expectedPrev = row.event_hash;
  }

  return { valid: true, checked: rows.length };
}
