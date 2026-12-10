import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { getDb, withTransaction } from './db.js';
import { evaluateOfficialProgression } from './progression.js';
import { reconcileDueAssignments } from './scheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_PLAYER_KEYS = new Set([
  'correct_answer',
  'correct_option_id',
  'expected_placements',
  'scoring',
  'score',
  'points',
  'private_feedback',
  'feedback',
  'answer_key',
  'answers',
  'is_correct',
  'correct_answers',
  'required_evidence_ids',
  'server_rules',
  'branch_conditions',
]);

export function getMissionsDir() {
  const configured = process.env.BAITQUEST_MISSIONS_DIR?.trim();
  if (configured) {
    const resolved = path.resolve(configured);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }
  return path.join(REPO_ROOT, 'examples', 'missions');
}

function stripForbiddenKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeysDeep(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PLAYER_KEYS.has(String(k).toLowerCase())) continue;
      out[k] = stripForbiddenKeysDeep(v);
    }
    return out;
  }
  return value;
}

function sanitizePlayerMission(missionYaml) {
  // Never expose any server-only assessment fields in player-facing mission payloads.
  return stripForbiddenKeysDeep(structuredClone(missionYaml));
}

/**
 * Dynamically discovers valid mission packages from BAITQUEST_MISSIONS_DIR on every call
 * (satisfies BQ-R1 / AEG-389 without requiring a runtime restart).
 * Invalid packages are skipped safely without breaking valid missions.
 */
export function discoverMissions() {
  const baseDir = getMissionsDir();
  const catalog = new Map();
  if (!fs.existsSync(baseDir)) return catalog;

  const entries = fs.readdirSync(baseDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const missionDir = path.resolve(baseDir, entry.name);
    if (!missionDir.startsWith(baseDir + path.sep)) continue;

    const missionPath = path.join(missionDir, 'mission.yaml');
    const serverPath = path.join(missionDir, 'server.yaml');
    const manifestPath = path.join(missionDir, 'asset-manifest.yaml');

    if (!fs.existsSync(missionPath) || !fs.existsSync(serverPath)) {
      continue;
    }

    try {
      const missionRaw = fs.readFileSync(missionPath, 'utf-8');
      const serverRaw = fs.readFileSync(serverPath, 'utf-8');
      const manifestRaw = fs.existsSync(manifestPath)
        ? fs.readFileSync(manifestPath, 'utf-8')
        : 'assets: []';

      const missionData = YAML.parse(missionRaw);
      const serverData = YAML.parse(serverRaw);
      const manifestData = YAML.parse(manifestRaw) || { assets: [] };

      if (!missionData?.id || !missionData?.version || !Array.isArray(missionData?.scenes)) {
        console.warn(`Skipping invalid mission package in ${entry.name}: missing required fields`);
        continue;
      }
      if (serverData?.mission_id && serverData.mission_id !== missionData.id) {
        console.warn(`Skipping mission package ${entry.name}: server.yaml mission_id mismatch`);
        continue;
      }

      const contentHash = crypto
        .createHash('sha256')
        .update(missionRaw)
        .update('\n---\n')
        .update(serverRaw)
        .update('\n---\n')
        .update(manifestRaw)
        .digest('hex');

      const pkg = {
        id: String(missionData.id),
        version: String(missionData.version),
        dir: missionDir,
        content_hash: contentHash,
        mission: sanitizePlayerMission(missionData),
        server: serverData,
        asset_manifest: manifestData,
      };

      // Deterministic handling on duplicate IDs: keep first discovered in sorted order.
      if (!catalog.has(pkg.id)) {
        catalog.set(pkg.id, pkg);
      }
    } catch (err) {
      console.warn(`Skipping malformed mission package in ${entry.name}:`, err.message);
    }
  }

  return catalog;
}

export function getMissionTimeLimitSeconds(mission) {
  const explicit = Number(mission?.time_limit_seconds);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.round(explicit);
  }
  const mins = Number(mission?.estimated_minutes || 5);
  return Math.max(60, Math.round((Number.isFinite(mins) && mins > 0 ? mins : 5) * 60));
}

export function listPublicMissions() {
  const catalog = discoverMissions();
  return Array.from(catalog.values()).map((pkg) => ({
    id: pkg.id,
    version: pkg.version,
    title: pkg.mission.title,
    description: pkg.mission.description || '',
    estimated_minutes: pkg.mission.estimated_minutes || 5,
    time_limit_seconds: getMissionTimeLimitSeconds(pkg.mission),
    learning_objectives: pkg.mission.learning_objectives || [],
    content_license: pkg.mission.content_license || null,
    scene_count: Array.isArray(pkg.mission.scenes)
      ? pkg.mission.scenes.filter((s) => s.type !== 'terminal').length
      : 0,
  }));
}

export function getMissionPackage(missionId) {
  const catalog = discoverMissions();
  return catalog.get(missionId) || null;
}

/**
 * Returns the set of mission IDs belonging to active or completed campaigns
 * that the participant is currently assigned to (not removed).
 */
export function getAssignedMissionIdsForParticipant(db, participantId) {
  if (!participantId) return new Set();
  reconcileDueAssignments(db);
  const rows = db
    .prepare(
      `SELECT DISTINCT mission_id FROM (
         SELECT cm.mission_id AS mission_id
         FROM campaign_participants cp
         JOIN campaigns c ON c.campaign_id = cp.campaign_id
         JOIN campaign_missions cm ON cm.campaign_id = c.campaign_id
         WHERE cp.participant_id = ?
           AND cp.removed_at IS NULL
           AND c.status IN ('active', 'completed')
         UNION
         SELECT ma.mission_id AS mission_id
         FROM mission_assignments ma
         JOIN campaigns c ON c.campaign_id = ma.campaign_id
         LEFT JOIN campaign_participants cp
           ON cp.campaign_id = ma.campaign_id AND cp.participant_id = ma.participant_id
         WHERE ma.participant_id = ?
           AND c.status IN ('active', 'completed')
           AND (cp.cp_id IS NULL OR cp.removed_at IS NULL)
       )`
    )
    .all(participantId, participantId);
  return new Set(rows.map((r) => String(r.mission_id)));
}

/**
 * Checks whether a mission assigned to the participant is currently released/available
 * under the campaign's challenge frequency schedule.
 */
export function checkMissionScheduleAvailability(db, participantId, missionId) {
  if (!participantId || !missionId) return { available: false, available_at: null };
  reconcileDueAssignments(db);

  const rows = db
    .prepare(
      `SELECT ma.status, ma.scheduled_release_at, ma.released_at
       FROM mission_assignments ma
       JOIN campaigns c ON c.campaign_id = ma.campaign_id
       LEFT JOIN campaign_participants cp
         ON cp.campaign_id = ma.campaign_id AND cp.participant_id = ma.participant_id
       WHERE ma.participant_id = ?
         AND ma.mission_id = ?
         AND c.status IN ('active', 'completed')
         AND (cp.cp_id IS NULL OR cp.removed_at IS NULL)
       ORDER BY ma.scheduled_release_at ASC`
    )
    .all(participantId, missionId);

  // If no explicit assignment rows exist (e.g., legacy or direct campaign_missions), allow if assigned
  if (rows.length === 0) {
    return {
      available: isMissionAssignedToParticipant(db, participantId, missionId),
      available_at: null,
    };
  }

  const nowMs = Date.now();
  const hasAvailable = rows.some(
    (r) =>
      r.status === 'released' ||
      r.status === 'completed' ||
      (r.scheduled_release_at && new Date(r.scheduled_release_at).getTime() <= nowMs)
  );

  if (hasAvailable) {
    return { available: true, available_at: null };
  }

  return {
    available: false,
    available_at: rows[0]?.scheduled_release_at || null,
  };
}

export function isMissionAssignedToParticipant(db, participantId, missionId) {
  if (!participantId || !missionId) return false;
  return getAssignedMissionIdsForParticipant(db, participantId).has(String(missionId));
}

export function listAssignedMissionsForParticipant(participantId) {
  const db = getDb();
  const assignedIds = getAssignedMissionIdsForParticipant(db, participantId);
  if (assignedIds.size === 0) return [];
  return listPublicMissions().filter((m) => assignedIds.has(m.id));
}

export function resolveMissionAssetPath(missionId, assetId, attemptId = null) {
  const pkg = getMissionPackage(missionId);
  if (!pkg) return null;

  let manifest = pkg.asset_manifest;
  if (attemptId) {
    const db = getDb();
    const snap = db
      .prepare(
        `SELECT ps.asset_manifest_json
         FROM attempts a
         JOIN package_snapshots ps ON ps.snapshot_id = a.snapshot_id
         WHERE a.attempt_id = ? AND a.mission_id = ?`
      )
      .get(attemptId, missionId);
    if (snap?.asset_manifest_json) {
      try {
        manifest = JSON.parse(snap.asset_manifest_json);
      } catch {
        // fallback to current manifest
      }
    }
  }

  const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
  const assetEntry = assets.find((a) => a.id === assetId);
  const relPath = assetEntry?.path || path.join('assets', `${assetId}.svg`);
  const resolved = path.resolve(pkg.dir, relPath);

  if (!resolved.startsWith(pkg.dir + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }

  return {
    filePath: resolved,
    mediaType: assetEntry?.media_type || (resolved.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream'),
  };
}

function ensureSnapshot(db, pkg) {
  const existing = db
    .prepare(
      'SELECT snapshot_id FROM package_snapshots WHERE mission_id = ? AND mission_version = ? AND content_hash = ?'
    )
    .get(pkg.id, pkg.version, pkg.content_hash);
  if (existing?.snapshot_id) {
    return existing.snapshot_id;
  }

  const snapshotId = `snap_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO package_snapshots (
      snapshot_id, mission_id, mission_version, content_hash,
      mission_json, server_json, asset_manifest_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    snapshotId,
    pkg.id,
    pkg.version,
    pkg.content_hash,
    JSON.stringify(pkg.mission),
    JSON.stringify(pkg.server),
    JSON.stringify(pkg.asset_manifest),
    new Date().toISOString()
  );
  return snapshotId;
}

/**
 * Server-authoritative evaluator matching mission-package-contract v0.1.
 * Supports all 4 v0.1 scoring modes:
 *   - all_required (inspect -> evidence_ids)
 *   - hotspot_selection (hotspot -> hotspot_ids)
 *   - single_correct (single_choice -> option_id)
 *   - per_item_correct_placement (drag_and_drop -> item_zone_map)
 */
export function evaluateInteraction(serverRules, interactionId, responsePayload, interactionDef = null) {
  const rule = serverRules?.interactions?.[interactionId];
  if (!rule) {
    throw Object.assign(new Error(`Unknown interaction: ${interactionId}`), { statusCode: 404 });
  }

  const scoring = rule.scoring || {};
  const feedback = rule.feedback || {};
  const mode = scoring.mode;

  if (mode === 'all_required' || mode === 'hotspot_selection') {
    const required = Array.isArray(scoring.required_evidence_ids)
      ? scoring.required_evidence_ids.map(String)
      : [];
    const rawList =
      mode === 'hotspot_selection'
        ? Array.isArray(responsePayload?.hotspot_ids)
          ? responsePayload.hotspot_ids
          : Array.isArray(responsePayload?.evidence_ids)
          ? responsePayload.evidence_ids
          : null
        : Array.isArray(responsePayload?.evidence_ids)
        ? responsePayload.evidence_ids
        : null;

    if (!rawList) {
      throw Object.assign(
        new Error(
          mode === 'hotspot_selection'
            ? 'hotspot_ids must be an array of hotspot identifiers'
            : 'evidence_ids must be an array of evidence identifiers'
        ),
        { statusCode: 400 }
      );
    }

    const submittedRaw = rawList.map(String);
    if (new Set(submittedRaw).size !== submittedRaw.length) {
      throw Object.assign(new Error('Duplicate identifiers are not allowed in response'), {
        statusCode: 400,
      });
    }

    if (interactionDef && Array.isArray(interactionDef.hotspots)) {
      const declaredHotspots = new Set(interactionDef.hotspots.map((h) => String(h.id)));
      for (const sid of submittedRaw) {
        if (!declaredHotspots.has(sid)) {
          throw Object.assign(new Error(`Unknown hotspot/evidence identifier: '${sid}'`), {
            statusCode: 400,
          });
        }
      }
    }

    const submitted = submittedRaw;
    const maxPoints = Number(scoring.points || 0);
    const matchedCount = required.filter((id) => submitted.includes(id)).length;
    const hasUnexpected = submitted.some((id) => !required.includes(id));

    if (matchedCount === required.length && required.length > 0 && !hasUnexpected) {
      return {
        score_awarded: maxPoints,
        max_points: maxPoints,
        outcome: 'correct',
        feedback: feedback.correct || 'Well done.',
      };
    }

    if (matchedCount > 0 && scoring.partial_credit?.enabled) {
      const perItem = Number(scoring.partial_credit.points_per_required_item || 0);
      const awarded = Math.min(maxPoints, matchedCount * perItem);
      return {
        score_awarded: awarded,
        max_points: maxPoints,
        outcome: 'partial',
        feedback: feedback.partial || feedback.incorrect || 'Partially correct — review all indicators.',
      };
    }

    return {
      score_awarded: 0,
      max_points: maxPoints,
      outcome: 'incorrect',
      feedback: feedback.incorrect || 'Not quite right. Review the evidence carefully.',
    };
  }

  if (mode === 'single_correct') {
    const maxPoints = Number(scoring.points || 0);
    if (typeof responsePayload?.option_id !== 'string' || !responsePayload.option_id.trim()) {
      throw Object.assign(new Error('option_id must be a non-empty string'), { statusCode: 400 });
    }
    const chosen = responsePayload.option_id;
    if (interactionDef && Array.isArray(interactionDef.options)) {
      const declaredOptions = new Set(interactionDef.options.map((o) => String(o.id)));
      if (!declaredOptions.has(chosen)) {
        throw Object.assign(new Error(`Unknown option_id: '${chosen}'`), { statusCode: 400 });
      }
    }
    const isCorrect = chosen === String(scoring.correct_option_id || '');
    return {
      score_awarded: isCorrect ? maxPoints : 0,
      max_points: maxPoints,
      outcome: isCorrect ? 'correct' : 'incorrect',
      feedback: isCorrect
        ? feedback.correct || 'Good decision.'
        : feedback.incorrect || 'That choice creates unnecessary risk.',
    };
  }

  if (mode === 'per_item_correct_placement') {
    const expected = scoring.expected_placements || {};
    const keys = Object.keys(expected);
    const perItem = Number(scoring.points_per_item || 0);
    const maxPoints = keys.length * perItem;
    if (!responsePayload?.item_zone_map || typeof responsePayload.item_zone_map !== 'object' || Array.isArray(responsePayload.item_zone_map)) {
      throw Object.assign(new Error('item_zone_map must be an object mapping item IDs to zone IDs'), {
        statusCode: 400,
      });
    }
    const submittedMap = responsePayload.item_zone_map;

    if (interactionDef) {
      const declaredItems = new Set((interactionDef.items || []).map((it) => String(it.id)));
      const declaredZones = new Set((interactionDef.zones || []).map((z) => String(z.id)));
      for (const [itemId, zoneId] of Object.entries(submittedMap)) {
        if (!declaredItems.has(String(itemId))) {
          throw Object.assign(new Error(`Unknown item identifier: '${itemId}'`), { statusCode: 400 });
        }
        if (!declaredZones.has(String(zoneId))) {
          throw Object.assign(new Error(`Unknown zone identifier: '${zoneId}'`), { statusCode: 400 });
        }
      }
    }

    let correctCount = 0;
    for (const itemId of keys) {
      if (String(submittedMap[itemId] || '') === String(expected[itemId])) {
        correctCount += 1;
      }
    }

    const awarded = correctCount * perItem;
    let outcome = 'incorrect';
    let fb = feedback.incorrect || 'Review each item carefully.';
    if (correctCount === keys.length && keys.length > 0) {
      outcome = 'correct';
      fb = feedback.all_correct || feedback.correct || 'All items classified accurately.';
    } else if (correctCount > 0) {
      outcome = 'partial';
      fb = feedback.partial || feedback.incorrect || 'Some items need another look.';
    }

    return {
      score_awarded: awarded,
      max_points: maxPoints,
      outcome,
      feedback: fb,
    };
  }

  throw Object.assign(new Error(`Unsupported scoring mode: ${mode}`), { statusCode: 500 });
}

function hydrateAttemptResponse(db, attemptRow) {
  const snap = db
    .prepare('SELECT mission_json FROM package_snapshots WHERE snapshot_id = ?')
    .get(attemptRow.snapshot_id);
  const mission = snap ? JSON.parse(snap.mission_json) : getMissionPackage(attemptRow.mission_id)?.mission;

  const submissionRows = db
    .prepare(
      `SELECT interaction_id, response_json, score_awarded, max_points, outcome, feedback, submitted_at
       FROM submissions
       WHERE attempt_id = ?
       ORDER BY submitted_at ASC`
    )
    .all(attemptRow.attempt_id);

  const submissions = {};
  for (const s of submissionRows) {
    submissions[s.interaction_id] = {
      interaction_id: s.interaction_id,
      response: JSON.parse(s.response_json),
      score_awarded: Number(s.score_awarded),
      max_points: Number(s.max_points),
      outcome: s.outcome,
      feedback: s.feedback,
      submitted_at: s.submitted_at,
    };
  }

  const nowIso = new Date().toISOString();
  const timeLimitSeconds =
    attemptRow.time_limit_seconds !== null && attemptRow.time_limit_seconds !== undefined
      ? Number(attemptRow.time_limit_seconds)
      : getMissionTimeLimitSeconds(mission);

  return {
    attempt_id: attemptRow.attempt_id,
    mission_id: attemptRow.mission_id,
    mission_version: attemptRow.mission_version,
    participant_id: attemptRow.participant_id || null,
    campaign_id: attemptRow.campaign_id || null,
    mode: attemptRow.mode || 'official',
    status: attemptRow.status,
    current_scene_id: attemptRow.current_scene_id,
    raw_score: Number(attemptRow.raw_score),
    max_raw_score: Number(attemptRow.max_raw_score),
    normalized_score: Number(attemptRow.normalized_score),
    time_limit_seconds: timeLimitSeconds,
    expires_at: attemptRow.expires_at || null,
    timed_out: Boolean(attemptRow.timed_out),
    server_now: nowIso,
    created_at: attemptRow.created_at,
    updated_at: attemptRow.updated_at,
    completed_at: attemptRow.completed_at,
    submissions,
    mission,
  };
}

function getInteractionMaxPoints(rule) {
  if (!rule?.scoring) return 0;
  const scoring = rule.scoring;
  if (scoring.mode === 'per_item_correct_placement') {
    const expected = scoring.expected_placements || scoring.expected_zone_by_item || {};
    const perItem = Number(scoring.points_per_item ?? scoring.points_per_correct_item ?? 0);
    return Object.keys(expected).length * perItem;
  }
  return Number(scoring.points || 0);
}

/**
 * Automatically grades and finalizes an active attempt whose countdown deadline has elapsed.
 * Any interactions already submitted retain their earned points; unsubmitted tasks receive 0 pts.
 * Must be called inside an active SQLite transaction.
 */
export function finalizeExpiredAttemptTx(db, attemptRow, { graceMs = 0 } = {}) {
  if (!attemptRow || attemptRow.status !== 'active' || !attemptRow.expires_at) {
    return { finalized: false, attempt: attemptRow, progression: { xp_awarded: [], badges_unlocked: [] } };
  }

  const expiresMs = new Date(attemptRow.expires_at).getTime();
  if (Number.isNaN(expiresMs) || Date.now() <= expiresMs + graceMs) {
    return { finalized: false, attempt: attemptRow, progression: { xp_awarded: [], badges_unlocked: [] } };
  }

  const snap = db
    .prepare('SELECT mission_json, server_json FROM package_snapshots WHERE snapshot_id = ?')
    .get(attemptRow.snapshot_id);
  const pkg = !snap ? getMissionPackage(attemptRow.mission_id) : null;
  const mission = snap ? JSON.parse(snap.mission_json) : pkg?.mission;
  const serverRules = snap ? JSON.parse(snap.server_json) : pkg?.server;

  const existingSubIds = new Set(
    db
      .prepare('SELECT interaction_id FROM submissions WHERE attempt_id = ?')
      .all(attemptRow.attempt_id)
      .map((r) => String(r.interaction_id))
  );

  const nowIso = new Date().toISOString();
  const scenes = Array.isArray(mission?.scenes) ? mission.scenes : [];
  const insertTimeoutSub = db.prepare(
    `INSERT OR IGNORE INTO submissions (
      submission_id, attempt_id, interaction_id, response_json,
      score_awarded, max_points, outcome, feedback, submitted_at
    ) VALUES (?, ?, ?, ?, 0, ?, 'incorrect', ?, ?)`
  );

  for (const scene of scenes) {
    if (scene.type === 'terminal') continue;
    for (const inter of scene.interactions || []) {
      if (existingSubIds.has(inter.id)) continue;
      const rule = serverRules?.interactions?.[inter.id];
      const maxPts = getInteractionMaxPoints(rule);
      insertTimeoutSub.run(
        `sub_${crypto.randomUUID()}`,
        attemptRow.attempt_id,
        inter.id,
        JSON.stringify({ timed_out: true }),
        maxPts,
        'Time expired before a response was submitted (0 pts awarded).',
        nowIso
      );
    }
  }

  const totals = db
    .prepare('SELECT COALESCE(SUM(score_awarded), 0) AS raw FROM submissions WHERE attempt_id = ?')
    .get(attemptRow.attempt_id);
  const rawScore = Number(totals?.raw || 0);
  const maxRawScore = Number(attemptRow.max_raw_score || 100);
  const normalizedScore =
    maxRawScore > 0 ? Math.min(100, Math.round((rawScore / maxRawScore) * 1000) / 10) : 0;

  const terminalScene = scenes.find((s) => s.type === 'terminal');
  const finalSceneId = terminalScene?.id || attemptRow.current_scene_id;

  db.prepare(
    `UPDATE attempts
     SET current_scene_id = ?, status = 'completed', timed_out = 1,
         raw_score = ?, normalized_score = ?, updated_at = ?, completed_at = ?
     WHERE attempt_id = ?`
  ).run(finalSceneId, rawScore, normalizedScore, nowIso, nowIso, attemptRow.attempt_id);

  if (attemptRow.participant_id && attemptRow.mode === 'official') {
    db.prepare(
      `UPDATE mission_assignments
       SET status = 'completed', completed_at = ?, updated_at = ?
       WHERE attempt_id = ?`
    ).run(nowIso, nowIso, attemptRow.attempt_id);
  }

  const updatedAttempt = db
    .prepare('SELECT * FROM attempts WHERE attempt_id = ?')
    .get(attemptRow.attempt_id);
  const progression = evaluateOfficialProgression(db, updatedAttempt);

  return { finalized: true, attempt: updatedAttempt, progression };
}

export function reconcileExpiredAttemptsForParticipant(db, participantId) {
  if (!participantId) return 0;
  const nowIso = new Date().toISOString();
  const expiredRows = db
    .prepare(
      `SELECT * FROM attempts
       WHERE participant_id = ? AND status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`
    )
    .all(participantId, nowIso);
  if (expiredRows.length === 0) return 0;

  let count = 0;
  for (const row of expiredRows) {
    const res = finalizeExpiredAttemptTx(db, row);
    if (res.finalized) count += 1;
  }
  return count;
}

/**
 * Creates (or resumes an active official) mission attempt.
 * Participant identity MUST be resolved server-side — never from client body.
 */
export function startOrResumeAttempt({
  missionId,
  participantId = null,
  mode = 'official',
  campaignId = null,
  seasonId = 'season-default',
  enforceCampaignAssignment = true,
}) {
  const pkg = getMissionPackage(missionId);
  if (!pkg) {
    throw Object.assign(new Error(`Mission '${missionId}' not found`), { statusCode: 404 });
  }

  const normalizedMode = mode === 'practice' ? 'practice' : 'official';

  return withTransaction((db) => {
    if (enforceCampaignAssignment && !participantId) {
      throw Object.assign(
        new Error('Sign in with your organisation account to play your assigned campaign missions.'),
        { statusCode: 401, code: 'AUTH_REQUIRED' }
      );
    }

    let resolvedCampaignId = campaignId;

    if (participantId) {
      const participant = db
        .prepare('SELECT participant_id, status FROM participants WHERE participant_id = ?')
        .get(participantId);
      if (!participant || participant.status !== 'active') {
        throw Object.assign(new Error('Participant is not active or eligible to play'), {
          statusCode: 403,
        });
      }

      if (enforceCampaignAssignment && !isMissionAssignedToParticipant(db, participantId, missionId)) {
        throw Object.assign(
          new Error('This mission is not assigned to any of your active campaigns.'),
          { statusCode: 403, code: 'MISSION_NOT_ASSIGNED' }
        );
      }

      if (enforceCampaignAssignment) {
        const availability = checkMissionScheduleAvailability(db, participantId, missionId);
        if (!availability.available) {
          throw Object.assign(
            new Error(
              availability.available_at
                ? `This scheduled challenge unlocks at ${availability.available_at}.`
                : 'This scheduled challenge is not available yet.'
            ),
            {
              statusCode: 403,
              code: 'MISSION_NOT_YET_AVAILABLE',
              available_at: availability.available_at,
            }
          );
        }
      }

      if (!resolvedCampaignId) {
        const linkedCamp = db
          .prepare(
            `SELECT c.campaign_id
             FROM campaign_participants cp
             JOIN campaigns c ON c.campaign_id = cp.campaign_id
             JOIN campaign_missions cm ON cm.campaign_id = c.campaign_id
             WHERE cp.participant_id = ?
               AND cp.removed_at IS NULL
               AND cm.mission_id = ?
               AND c.status IN ('active', 'completed')
             ORDER BY CASE WHEN c.status = 'active' THEN 0 ELSE 1 END, c.created_at DESC
             LIMIT 1`
          )
          .get(participantId, missionId);
        if (linkedCamp?.campaign_id) {
          resolvedCampaignId = linkedCamp.campaign_id;
        }
      }

      if (normalizedMode === 'official') {
        // Product Decision Register: 1 official attempt per mission; active attempts resume seamlessly unless expired.
        const existingActive = db
          .prepare(
            `SELECT * FROM attempts
             WHERE participant_id = ? AND mission_id = ? AND mode = 'official' AND status = 'active'
             ORDER BY created_at DESC LIMIT 1`
          )
          .get(participantId, missionId);
        if (existingActive) {
          const expiredRes = finalizeExpiredAttemptTx(db, existingActive);
          if (!expiredRes.finalized) {
            return { ...hydrateAttemptResponse(db, existingActive), resumed: true };
          }
        }

        const existingCompleted = db
          .prepare(
            `SELECT * FROM attempts
             WHERE participant_id = ? AND mission_id = ? AND mode = 'official' AND status = 'completed'
             ORDER BY completed_at DESC LIMIT 1`
          )
          .get(participantId, missionId);
        if (existingCompleted) {
          throw Object.assign(
            new Error(
              existingCompleted.timed_out
                ? 'Official attempt timed out and was auto-graded. Start in practice mode to replay.'
                : 'Official attempt already completed for this mission. Start in practice mode to replay.'
            ),
            {
              statusCode: 409,
              code: 'OFFICIAL_ALREADY_COMPLETED',
              attempt_id: existingCompleted.attempt_id,
              timed_out: Boolean(existingCompleted.timed_out),
            }
          );
        }
      }
    }

    const snapshotId = ensureSnapshot(db, pkg);
    const attemptId = `att_${crypto.randomUUID()}`;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const startScene = pkg.mission.start_scene_id || pkg.mission.scenes[0]?.id || 'start';
    const maxRawScore = Number(pkg.server?.scoring?.max_raw_score || 100);
    const timeLimitSeconds = getMissionTimeLimitSeconds(pkg.mission);
    const expiresAt = new Date(nowMs + timeLimitSeconds * 1000).toISOString();

    db.prepare(
      `INSERT INTO attempts (
        attempt_id, mission_id, mission_version, snapshot_id, status,
        current_scene_id, raw_score, max_raw_score, normalized_score,
        participant_id, mode, campaign_id, season_id,
        time_limit_seconds, expires_at, timed_out, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, 0, ?, 0, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      attemptId,
      pkg.id,
      pkg.version,
      snapshotId,
      startScene,
      maxRawScore,
      participantId,
      normalizedMode,
      resolvedCampaignId,
      seasonId,
      timeLimitSeconds,
      expiresAt,
      now,
      now
    );

    // Link to open mission assignment if one exists for this official attempt
    if (participantId && normalizedMode === 'official') {
      db.prepare(
        `UPDATE mission_assignments
         SET attempt_id = ?, status = CASE WHEN status = 'scheduled' THEN 'released' ELSE status END, updated_at = ?
         WHERE participant_id = ? AND mission_id = ? AND attempt_id IS NULL`
      ).run(attemptId, now, participantId, pkg.id);
    }

    const row = db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
    return { ...hydrateAttemptResponse(db, row), resumed: false };
  });
}

export function getAttemptById(attemptId, requesterParticipantId = null) {
  return withTransaction((db) => {
    let row = db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
    if (!row) return null;

    // Enforce ownership when attempt belongs to a participant
    if (row.participant_id && row.participant_id !== requesterParticipantId) {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    }

    const expiredRes = finalizeExpiredAttemptTx(db, row);
    if (expiredRes.finalized) {
      row = expiredRes.attempt;
    }

    return hydrateAttemptResponse(db, row);
  });
}

export function expireAttemptIfDue(attemptId, requesterParticipantId = null) {
  return withTransaction((db) => {
    const row = db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
    if (!row) {
      throw Object.assign(new Error('Attempt not found'), { statusCode: 404 });
    }
    if (row.participant_id && row.participant_id !== requesterParticipantId) {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    }

    const res = finalizeExpiredAttemptTx(db, row);
    const finalRow = res.attempt || row;
    return {
      expired: res.finalized || Boolean(finalRow.timed_out),
      attempt: hydrateAttemptResponse(db, finalRow),
      progression: res.progression || { xp_awarded: [], badges_unlocked: [] },
    };
  });
}

export function submitInteractionResponse({
  attemptId,
  interactionId,
  responsePayload,
  idempotencyKey = null,
  requesterParticipantId = null,
}) {
  return withTransaction((db) => {
    const attempt = db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
    if (!attempt) {
      throw Object.assign(new Error('Attempt not found'), { statusCode: 404 });
    }

    if (attempt.participant_id) {
      if (attempt.participant_id !== requesterParticipantId) {
        throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
      }
      const p = db
        .prepare('SELECT status FROM participants WHERE participant_id = ?')
        .get(attempt.participant_id);
      if (!p || p.status !== 'active') {
        throw Object.assign(new Error('Participant is no longer active'), { statusCode: 403 });
      }
    }

    const canonicalPayload = JSON.stringify(responsePayload || {});
    const payloadHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

    if (idempotencyKey) {
      const existingIdemp = db
        .prepare(
          `SELECT payload_hash, response_json FROM idempotency_records
           WHERE attempt_id = ? AND interaction_id = ? AND idempotency_key = ?`
        )
        .get(attemptId, interactionId, idempotencyKey);

      if (existingIdemp) {
        if (existingIdemp.payload_hash !== payloadHash) {
          throw Object.assign(
            new Error('Idempotency key reused with a different response payload'),
            { statusCode: 409 }
          );
        }
        return { ...JSON.parse(existingIdemp.response_json), replayed: true };
      }
    }

    if (attempt.status !== 'active') {
      throw Object.assign(new Error(`Attempt is already ${attempt.status}`), { statusCode: 409 });
    }

    // If the countdown deadline elapsed (with 1.5s network grace), auto-grade & finalize immediately
    const expiredCheck = finalizeExpiredAttemptTx(db, attempt, { graceMs: 1500 });
    if (expiredCheck.finalized) {
      const fin = expiredCheck.attempt;
      return {
        attempt_id: attemptId,
        interaction_id: interactionId,
        score_awarded: 0,
        max_points: 0,
        outcome: 'incorrect',
        feedback: 'Time expired before your response arrived. The mission has been automatically graded.',
        raw_score: Number(fin.raw_score),
        normalized_score: Number(fin.normalized_score),
        status: fin.status,
        current_scene_id: fin.current_scene_id,
        scene_completed: true,
        mission_completed: true,
        timed_out: true,
        auto_graded_on_timeout: true,
        attempt: hydrateAttemptResponse(db, fin),
        mode: fin.mode,
        progression: expiredCheck.progression,
        replayed: false,
      };
    }

    const existingSub = db
      .prepare('SELECT * FROM submissions WHERE attempt_id = ? AND interaction_id = ?')
      .get(attemptId, interactionId);
    if (existingSub) {
      throw Object.assign(new Error('Interaction has already been submitted for this attempt'), {
        statusCode: 409,
      });
    }

    const snap = db
      .prepare('SELECT mission_json, server_json FROM package_snapshots WHERE snapshot_id = ?')
      .get(attempt.snapshot_id);
    if (!snap) {
      throw Object.assign(new Error('Mission snapshot missing for attempt'), { statusCode: 500 });
    }

    const mission = JSON.parse(snap.mission_json);
    const serverRules = JSON.parse(snap.server_json);

    // Ensure interaction belongs to the current active scene
    const currentScene = (mission.scenes || []).find((s) => s.id === attempt.current_scene_id);
    if (!currentScene) {
      throw Object.assign(new Error('Current scene not found in mission snapshot'), { statusCode: 500 });
    }
    const sceneInteractions = currentScene.interactions || [];
    const sceneInteractionIds = sceneInteractions.map((i) => i.id);
    if (!sceneInteractionIds.includes(interactionId)) {
      throw Object.assign(new Error('Interaction does not belong to current scene'), { statusCode: 400 });
    }
    const interactionDef = sceneInteractions.find((i) => i.id === interactionId) || null;

    const evaluation = evaluateInteraction(serverRules, interactionId, responsePayload, interactionDef);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO submissions (
        submission_id, attempt_id, interaction_id, response_json,
        score_awarded, max_points, outcome, feedback, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `sub_${crypto.randomUUID()}`,
      attemptId,
      interactionId,
      canonicalPayload,
      evaluation.score_awarded,
      evaluation.max_points,
      evaluation.outcome,
      evaluation.feedback,
      now
    );

    const totals = db
      .prepare('SELECT COALESCE(SUM(score_awarded), 0) AS raw FROM submissions WHERE attempt_id = ?')
      .get(attemptId);
    const rawScore = Number(totals?.raw || 0);
    const maxRawScore = Number(attempt.max_raw_score || 100);
    const normalizedScore =
      maxRawScore > 0 ? Math.min(100, Math.round((rawScore / maxRawScore) * 1000) / 10) : 0;

    // Check if all interactions in currentScene have been submitted
    const submittedIds = new Set(
      db
        .prepare('SELECT interaction_id FROM submissions WHERE attempt_id = ?')
        .all(attemptId)
        .map((r) => r.interaction_id)
    );
    const sceneComplete = sceneInteractionIds.every((id) => submittedIds.has(id));

    let nextSceneId = attempt.current_scene_id;
    let newStatus = attempt.status;
    let completedAt = attempt.completed_at;

    if (sceneComplete) {
      const candidateNext = currentScene.next_scene_id;
      const nextSceneObj = (mission.scenes || []).find((s) => s.id === candidateNext);
      if (nextSceneObj) {
        nextSceneId = nextSceneObj.id;
        if (nextSceneObj.type === 'terminal') {
          newStatus = 'completed';
          completedAt = now;
        }
      } else {
        newStatus = 'completed';
        completedAt = now;
      }
    }

    db.prepare(
      `UPDATE attempts
       SET current_scene_id = ?, status = ?, raw_score = ?, normalized_score = ?,
           updated_at = ?, completed_at = ?
       WHERE attempt_id = ?`
    ).run(nextSceneId, newStatus, rawScore, normalizedScore, now, completedAt, attemptId);

    // Update linked assignment when completed
    if (newStatus === 'completed' && attempt.participant_id && attempt.mode === 'official') {
      db.prepare(
        `UPDATE mission_assignments
         SET status = 'completed', completed_at = ?, updated_at = ?
         WHERE attempt_id = ?`
      ).run(now, now, attemptId);
    }

    const updatedAttempt = db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
    const progression = evaluateOfficialProgression(db, updatedAttempt);

    const responseBody = {
      attempt_id: attemptId,
      interaction_id: interactionId,
      score_awarded: evaluation.score_awarded,
      max_points: evaluation.max_points,
      outcome: evaluation.outcome,
      feedback: evaluation.feedback,
      raw_score: rawScore,
      normalized_score: normalizedScore,
      status: newStatus,
      current_scene_id: nextSceneId,
      scene_completed: sceneComplete,
      mission_completed: newStatus === 'completed',
      mode: updatedAttempt.mode,
      progression,
      replayed: false,
    };

    if (idempotencyKey) {
      db.prepare(
        `INSERT INTO idempotency_records (
          attempt_id, interaction_id, idempotency_key, payload_hash, response_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(attemptId, interactionId, idempotencyKey, payloadHash, JSON.stringify(responseBody), now);
    }

    return responseBody;
  });
}
