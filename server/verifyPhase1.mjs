import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOnlineBackup, getDb, initDatabase } from './db.js';
import { verifyAuditChain } from './audit.js';
import {
  listAssignedMissionsForParticipant,
  listPublicMissions,
  resolveMissionAssetPath,
  startOrResumeAttempt,
  submitInteractionResponse,
} from './missionEngine.js';
import { getAnnualLeaderboard, getParticipantProgression } from './progression.js';
import {
  computeTotpAtStep,
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
} from './totp.js';
import { csvEscape, parseCsvText } from './pilotRoutes.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-phase1-test-'));
process.env.BAITQUEST_DB_PATH = path.join(tmpDir, 'test.db');
process.env.BAITQUEST_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.BAITQUEST_SESSION_SECRET = 'test-secret-key-at-least-32-chars-long!';

try {
  // 1. Migrations (001..019) on fresh DB + idempotency on re-init
  const db = initDatabase(process.env.BAITQUEST_DB_PATH);
  const migrations = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
  assert.equal(migrations.length, 19, `Expected 19 migrations, got ${migrations.length}`);
  assert.deepEqual(
    migrations.map((m) => m.version),
    Array.from({ length: 19 }, (_, i) => i + 1)
  );
  // Re-run init idempotently
  initDatabase(process.env.BAITQUEST_DB_PATH);
  const migrationsAfter = db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get();
  assert.equal(migrationsAfter.c, 19);

  // 2. Dynamic mission discovery & strict server.yaml isolation
  const missions = listPublicMissions();
  assert.equal(missions.length, 15, `Should discover all 15 missions, got ${missions.length}`);
  for (const m of missions) {
    assert.equal('scoring' in m, false, 'Public mission list must never expose scoring');
  }
  const asset = resolveMissionAssetPath('spot-the-bait', 'suspicious-email');
  assert.ok(asset && fs.existsSync(asset.filePath), 'Should resolve valid mission asset');
  const newAsset = resolveMissionAssetPath('fake-credit-alert-release', 'fake-credit-alert');
  assert.ok(newAsset && fs.existsSync(newAsset.filePath), 'Should resolve new Nigerian mission asset');
  assert.equal(resolveMissionAssetPath('spot-the-bait', '../../server.js'), null, 'Must block path traversal');

  // 3. Crypto, Password scrypt, AES-256-GCM, and TOTP replay protection
  const pwHash = hashPassword('SuperStrong!Pass123');
  assert.equal(verifyPassword('SuperStrong!Pass123', pwHash), true);
  assert.equal(verifyPassword('wrong-password', pwHash), false);

  const totpSecret = generateTotpSecret();
  const enc = encryptSecret(totpSecret);
  assert.equal(decryptSecret(enc), totpSecret);

  const step = Math.floor(Date.now() / 1000 / 30);
  const validCode = computeTotpAtStep(totpSecret, step);
  const firstCheck = verifyTotpCode(totpSecret, validCode, { lastUsedStep: null });
  assert.equal(firstCheck.valid, true);
  const replayCheck = verifyTotpCode(totpSecret, validCode, { lastUsedStep: firstCheck.step });
  assert.equal(replayCheck.valid, false, 'Same TOTP step must not be accepted twice');

  // 4. Org + Participant + Official Attempt + Idempotency + Progression + Practice Isolation
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO organisations (organisation_id, name, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run('org-1', 'Test Bank', 'UTC', now, now);

  db.prepare(
    `INSERT INTO participants (
      participant_id, organisation_id, external_id, full_name, display_alias, department, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  ).run('p-1', 'org-1', 'EMP-001', 'Ada Lovelace', 'Ada', 'Security', now, now);

  // Before campaign assignment, participant sees 0 missions and cannot start unassigned missions
  assert.equal(listAssignedMissionsForParticipant('p-1').length, 0, 'Unenrolled user must see 0 missions');
  assert.throws(
    () => startOrResumeAttempt({ missionId: 'spot-the-bait', participantId: 'p-1', mode: 'official' }),
    (err) => err.statusCode === 403
  );

  // Enroll p-1 in an active campaign containing only spot-the-bait & sort-the-signals
  db.prepare(
    `INSERT INTO campaigns (campaign_id, organisation_id, name, status, timezone, created_at, updated_at)
     VALUES ('camp-1', 'org-1', 'Q1 Security Pilot', 'active', 'UTC', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO campaign_missions (cm_id, campaign_id, mission_id, mission_version, position, added_at)
     VALUES ('cm-1', 'camp-1', 'spot-the-bait', '1.0.0', 1, ?), ('cm-2', 'camp-1', 'sort-the-signals', '1.0.0', 2, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO campaign_participants (cp_id, campaign_id, participant_id, added_at)
     VALUES ('cp-1', 'camp-1', 'p-1', ?)`
  ).run(now);

  const assignedForP1 = listAssignedMissionsForParticipant('p-1');
  assert.equal(assignedForP1.length, 2, 'Enrolled user should see only their 2 assigned campaign missions');
  assert.throws(
    () => startOrResumeAttempt({ missionId: 'vendor-account-switch', participantId: 'p-1', mode: 'official' }),
    (err) => err.statusCode === 403,
    'User must be blocked from starting missions outside their assigned campaigns'
  );

  const attempt = startOrResumeAttempt({
    missionId: 'spot-the-bait',
    participantId: 'p-1',
    mode: 'official',
  });
  assert.equal(attempt.status, 'active');
  assert.equal(attempt.resumed, false);

  // Resuming active official attempt returns same attempt_id
  const resumed = startOrResumeAttempt({
    missionId: 'spot-the-bait',
    participantId: 'p-1',
    mode: 'official',
  });
  assert.equal(resumed.attempt_id, attempt.attempt_id);
  assert.equal(resumed.resumed, true);

  // Submit interaction 1 (all_required)
  const sub1 = submitInteractionResponse({
    attemptId: attempt.attempt_id,
    interactionId: 'identify-red-flags',
    responsePayload: { evidence_ids: ['sender', 'urgent-text'] },
    idempotencyKey: 'k-1',
    requesterParticipantId: 'p-1',
  });
  assert.equal(sub1.score_awarded, 30);
  assert.equal(sub1.outcome, 'correct');
  assert.equal(sub1.replayed, false);

  // Idempotent replay returns cached result without double XP
  const sub1Replay = submitInteractionResponse({
    attemptId: attempt.attempt_id,
    interactionId: 'identify-red-flags',
    responsePayload: { evidence_ids: ['sender', 'urgent-text'] },
    idempotencyKey: 'k-1',
    requesterParticipantId: 'p-1',
  });
  assert.equal(sub1Replay.replayed, true);

  // Conflicting idempotency key throws 409
  assert.throws(
    () =>
      submitInteractionResponse({
        attemptId: attempt.attempt_id,
        interactionId: 'identify-red-flags',
        responsePayload: { evidence_ids: ['sender'] },
        idempotencyKey: 'k-1',
        requesterParticipantId: 'p-1',
      }),
    (err) => err.statusCode === 409
  );

  // Submit interaction 2 (single_correct) -> completes mission
  const sub2 = submitInteractionResponse({
    attemptId: attempt.attempt_id,
    interactionId: 'choose-response',
    responsePayload: { option_id: 'verify-independently' },
    idempotencyKey: 'k-2',
    requesterParticipantId: 'p-1',
  });
  assert.equal(sub2.mission_completed, true);
  assert.equal(sub2.normalized_score, 100);

  // Verify XP (+10 participation + 40 completion + 25 First Steps badge = 75 XP)
  const prog = getParticipantProgression('p-1');
  assert.equal(prog.level.total_xp, 75);
  assert.equal(prog.badges.find((b) => b.id === 'first-steps')?.unlocked, true);

  // Second official attempt on same mission must be rejected (409)
  assert.throws(
    () => startOrResumeAttempt({ missionId: 'spot-the-bait', participantId: 'p-1', mode: 'official' }),
    (err) => err.statusCode === 409
  );

  // Practice mode works and awards ZERO XP
  const practice = startOrResumeAttempt({
    missionId: 'sort-the-signals',
    participantId: 'p-1',
    mode: 'practice',
  });
  const pSub = submitInteractionResponse({
    attemptId: practice.attempt_id,
    interactionId: 'classify-message-cards',
    responsePayload: { item_zone_map: { 'message-a': 'suspicious', 'message-b': 'routine' } },
    requesterParticipantId: 'p-1',
  });
  assert.equal(pSub.normalized_score, 100);
  assert.equal(pSub.progression.xp_awarded.length, 0);
  assert.equal(getParticipantProgression('p-1').level.total_xp, 75, 'Practice must never grant XP');

  // Leaderboard reflects only official attempt
  const lb = getAnnualLeaderboard({ organisationId: 'org-1' });
  assert.equal(lb.length, 1);
  assert.equal(lb[0].participation_count, 1);
  assert.equal(lb[0].completion_count, 1);
  assert.equal(lb[0].avg_score, 100);

  // 5. CSV formula safety & parsing
  assert.equal(csvEscape('=SUM(A1)'), "'=SUM(A1)");
  const parsedCsv = parseCsvText('external_id,full_name,department\nEMP-9,"Jane, Doe",Finance\n');
  assert.equal(parsedCsv.records[0].full_name, 'Jane, Doe');

  // 6. Audit chain integrity & online VACUUM INTO backup
  const chain = verifyAuditChain();
  assert.equal(chain.valid, true);
  const backup = createOnlineBackup('verify');
  assert.ok(backup.size_bytes > 0);

  console.log('Phase 1 verification passed: 19 migrations, 15 missions, campaign scoping, TOTP 2FA, scoring, XP/leaderboard, CSV, audit & backup OK.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
