import crypto from 'node:crypto';
import { getDb } from './db.js';

export const LEVELS = [
  { level: 1, name: 'Rookie', minXp: 0, nextXp: 200 },
  { level: 2, name: 'Scout', minXp: 200, nextXp: 500 },
  { level: 3, name: 'Defender', minXp: 500, nextXp: 1000 },
  { level: 4, name: 'Guardian', minXp: 1000, nextXp: 2000 },
  { level: 5, name: 'Sentinel', minXp: 2000, nextXp: 3500 },
  { level: 6, name: 'Champion', minXp: 3500, nextXp: 6000 },
  { level: 7, name: 'Legend', minXp: 6000, nextXp: null },
];

export const BADGE_CATALOG = [
  {
    id: 'first-steps',
    name: 'First Steps',
    category: 'engagement',
    xpBonus: 25,
    description: 'Complete your first official mission.',
  },
  {
    id: 'consistent-defender',
    name: 'Consistent Defender',
    category: 'engagement',
    xpBonus: 0,
    description: 'Participate in 4 official weekly missions.',
  },
  {
    id: 'getting-into-the-groove',
    name: 'Getting into the Groove',
    category: 'engagement',
    xpBonus: 50,
    description: 'Complete 5 official missions.',
  },
  {
    id: 'baitquest-legend',
    name: 'BaitQuest Legend',
    category: 'engagement',
    xpBonus: 100,
    description: 'Complete 10 official missions in one annual season.',
  },
  {
    id: 'lifelong-learner',
    name: 'Lifelong Learner',
    category: 'engagement',
    xpBonus: 0,
    description: 'Reach 25 completed official missions over your lifetime.',
  },
  {
    id: 'threat-spotter',
    name: 'Threat Spotter',
    category: 'skill',
    xpBonus: 0,
    description: 'Score 80%+ across 2 official phishing, suspicious-message, or fraud scenarios.',
  },
  {
    id: 'privacy-protector',
    name: 'Privacy Protector',
    category: 'skill',
    xpBonus: 0,
    description: 'Score 80%+ on designated privacy and personal-data protection scenarios.',
  },
];

const THREAT_MISSIONS = new Set(['spot-the-bait', 'sort-the-signals', 'was-that-really-you']);
const PRIVACY_MISSIONS = new Set(['the-wrong-recipient']);

export function computeLevel(totalXp) {
  const xp = Math.max(0, Number(totalXp) || 0);
  let current = LEVELS[0];
  for (const tier of LEVELS) {
    if (xp >= tier.minXp) {
      current = tier;
    }
  }
  const progressPct =
    current.nextXp === null
      ? 100
      : Math.min(100, Math.round(((xp - current.minXp) / (current.nextXp - current.minXp)) * 100));
  return {
    ...current,
    total_xp: xp,
    xp_to_next: current.nextXp === null ? 0 : Math.max(0, current.nextXp - xp),
    progress_pct: progressPct,
  };
}

function awardXpIdempotent(db, { participantId, seasonId = null, eventKey, reason, xpDelta }) {
  if (!participantId || xpDelta <= 0) return null;
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO xp_ledger (
        entry_id, participant_id, season_id, event_key, reason, xp_delta, rule_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, '1.0', ?)`
    )
    .run(`xp_${crypto.randomUUID()}`, participantId, seasonId, eventKey, reason, xpDelta, now);
  if (res.changes > 0) {
    return { event_key: eventKey, reason, xp_delta: xpDelta };
  }
  return null;
}

function awardBadgeIdempotent(db, { participantId, badgeId, seasonId = null, awardKey, xpBonus = 0 }) {
  if (!participantId) return null;
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO player_badges (
        award_id, participant_id, badge_id, season_id, award_key, xp_awarded, awarded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(`bdg_${crypto.randomUUID()}`, participantId, badgeId, seasonId, awardKey, xpBonus, now);

  if (res.changes > 0) {
    const def = BADGE_CATALOG.find((b) => b.id === badgeId);
    if (xpBonus > 0) {
      awardXpIdempotent(db, {
        participantId,
        seasonId,
        eventKey: `badge_xp:${awardKey}`,
        reason: `Badge bonus: ${def?.name || badgeId}`,
        xpDelta: xpBonus,
      });
    }
    return { badge_id: badgeId, name: def?.name || badgeId, xp_awarded: xpBonus };
  }
  return null;
}

/**
 * Evaluates and records idempotent XP + badge awards for an official attempt.
 * Practice attempts are strictly ignored (no XP farming, no official badges).
 */
export function evaluateOfficialProgression(db, attemptRow) {
  if (!attemptRow || !attemptRow.participant_id || attemptRow.mode !== 'official') {
    return { xp_awarded: [], badges_unlocked: [] };
  }

  const participantId = attemptRow.participant_id;
  const seasonId = attemptRow.season_id || 'season-default';
  const xpAwarded = [];
  const badgesUnlocked = [];

  const timedOut = Boolean(attemptRow.timed_out);

  // 1. Participation XP (+10 once per official attempt once >= 1 genuine user submission exists)
  const subCount = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM submissions
         WHERE attempt_id = ? AND response_json NOT LIKE '%"timed_out":true%'`
      )
      .get(attemptRow.attempt_id)?.c || 0
  );
  if (subCount >= 1) {
    const pAward = awardXpIdempotent(db, {
      participantId,
      seasonId,
      eventKey: `official_participation:${attemptRow.attempt_id}`,
      reason: `Participated in ${attemptRow.mission_id}`,
      xpDelta: 10,
    });
    if (pAward) xpAwarded.push(pAward);
  }

  // 2. Completion XP (+40 once per completed non-timed-out official attempt)
  if (attemptRow.status === 'completed' && !timedOut) {
    const cAward = awardXpIdempotent(db, {
      participantId,
      seasonId,
      eventKey: `official_completion:${attemptRow.attempt_id}`,
      reason: `Completed ${attemptRow.mission_id}`,
      xpDelta: 40,
    });
    if (cAward) xpAwarded.push(cAward);
  }

  // 3. Recompute official counts for badge eligibility
  const participatedMissions = db
    .prepare(
      `SELECT COUNT(DISTINCT a.mission_id) AS c
       FROM attempts a
       WHERE a.participant_id = ?
         AND a.mode = 'official'
         AND EXISTS (SELECT 1 FROM submissions s WHERE s.attempt_id = a.attempt_id)`
    )
    .get(participantId)?.c || 0;

  const completedRows = db
    .prepare(
      `SELECT DISTINCT mission_id, normalized_score, season_id
       FROM attempts
       WHERE participant_id = ? AND mode = 'official' AND status = 'completed'`
    )
    .all(participantId);

  const lifetimeCompleted = completedRows.length;
  const seasonCompleted = completedRows.filter((r) => (r.season_id || 'season-default') === seasonId).length;

  const tryBadge = (id, key, bonus = 0, scopedSeason = null) => {
    const b = awardBadgeIdempotent(db, {
      participantId,
      badgeId: id,
      seasonId: scopedSeason,
      awardKey: key,
      xpBonus: bonus,
    });
    if (b) badgesUnlocked.push(b);
  };

  if (lifetimeCompleted >= 1) {
    tryBadge('first-steps', `first-steps:${participantId}`, 25);
  }
  if (participatedMissions >= 4) {
    tryBadge('consistent-defender', `consistent-defender:${participantId}:${seasonId}`, 0, seasonId);
  }
  if (lifetimeCompleted >= 5) {
    tryBadge('getting-into-the-groove', `getting-into-the-groove:${participantId}`, 50);
  }
  if (seasonCompleted >= 10) {
    tryBadge('baitquest-legend', `baitquest-legend:${participantId}:${seasonId}`, 100, seasonId);
  }
  if (lifetimeCompleted >= 25) {
    tryBadge('lifelong-learner', `lifelong-learner:${participantId}`, 0);
  }

  const strongThreats = completedRows.filter(
    (r) => THREAT_MISSIONS.has(r.mission_id) && Number(r.normalized_score) >= 80
  ).length;
  if (strongThreats >= 2) {
    tryBadge('threat-spotter', `threat-spotter:${participantId}`, 0);
  }

  const strongPrivacy = completedRows.filter(
    (r) => PRIVACY_MISSIONS.has(r.mission_id) && Number(r.normalized_score) >= 80
  ).length;
  if (strongPrivacy >= 1) {
    tryBadge('privacy-protector', `privacy-protector:${participantId}`, 0);
  }

  return { xp_awarded: xpAwarded, badges_unlocked: badgesUnlocked };
}

export function getParticipantProgression(participantId) {
  const db = getDb();
  const totalXp = Number(
    db
      .prepare('SELECT COALESCE(SUM(xp_delta), 0) AS total FROM xp_ledger WHERE participant_id = ?')
      .get(participantId)?.total || 0
  );

  const earnedBadges = db
    .prepare(
      `SELECT badge_id, season_id, xp_awarded, awarded_at
       FROM player_badges
       WHERE participant_id = ?
       ORDER BY awarded_at DESC`
    )
    .all(participantId);

  const recentXp = db
    .prepare(
      `SELECT entry_id, reason, xp_delta, created_at
       FROM xp_ledger
       WHERE participant_id = ?
       ORDER BY created_at DESC
       LIMIT 15`
    )
    .all(participantId);

  const earnedSet = new Set(earnedBadges.map((b) => b.badge_id));
  const badges = BADGE_CATALOG.map((def) => {
    const earned = earnedBadges.find((e) => e.badge_id === def.id);
    return {
      ...def,
      unlocked: earnedSet.has(def.id),
      awarded_at: earned?.awarded_at || null,
    };
  });

  return {
    level: computeLevel(totalXp),
    badges,
    recent_xp: recentXp,
  };
}

/**
 * Learning-first annual leaderboard (Product Decision Register v1.0):
 * 1. Participation count (official missions with >= 1 scored submission) DESC
 * 2. Completion count (official missions completed) DESC
 * 3. Average normalized score across completed official attempts DESC
 * Ties share the exact same rank.
 */
export function getAnnualLeaderboard({ organisationId = null, seasonId = null } = {}) {
  const db = getDb();
  const orgClause = organisationId ? 'AND p.organisation_id = ?' : '';
  const seasonFilter = seasonId ? 'AND COALESCE(a.season_id, \'season-default\') = ?' : '';
  const params = [];
  if (seasonId) params.push(seasonId);
  if (organisationId) params.push(organisationId);

  const rows = db
    .prepare(
      `SELECT
        p.participant_id,
        COALESCE(NULLIF(p.display_alias, ''), p.full_name, p.external_id) AS display_name,
        p.department,
        p.business_unit,
        COUNT(DISTINCT CASE
          WHEN a.mode = 'official'
           AND EXISTS (SELECT 1 FROM submissions s WHERE s.attempt_id = a.attempt_id)
          THEN a.mission_id END) AS participation_count,
        COUNT(DISTINCT CASE
          WHEN a.mode = 'official' AND a.status = 'completed'
          THEN a.mission_id END) AS completion_count,
        AVG(CASE
          WHEN a.mode = 'official' AND a.status = 'completed'
          THEN a.normalized_score END) AS avg_score
      FROM participants p
      LEFT JOIN attempts a
        ON a.participant_id = p.participant_id
        ${seasonFilter}
      WHERE p.status = 'active'
        ${orgClause}
      GROUP BY p.participant_id
      ORDER BY
        participation_count DESC,
        completion_count DESC,
        COALESCE(avg_score, -1) DESC,
        display_name ASC`
    )
    .all(...params);

  let lastKey = null;
  let currentRank = 0;

  return rows.map((row, idx) => {
    const participation = Number(row.participation_count || 0);
    const completion = Number(row.completion_count || 0);
    const avgScore = row.avg_score !== null && row.avg_score !== undefined
      ? Math.round(Number(row.avg_score) * 10) / 10
      : null;

    const tieKey = `${participation}|${completion}|${avgScore === null ? 'null' : avgScore}`;
    if (tieKey !== lastKey) {
      currentRank = idx + 1;
      lastKey = tieKey;
    }

    return {
      rank: currentRank,
      participant_id: row.participant_id,
      display_name: row.display_name,
      department: row.department || null,
      business_unit: row.business_unit || null,
      participation_count: participation,
      completion_count: completion,
      avg_score: avgScore,
    };
  });
}
