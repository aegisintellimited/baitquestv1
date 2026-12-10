/**
 * Timezone-aware, extensible challenge frequency scheduler for BaitQuest.
 *
 * Supports all six frequencies:
 *   hourly | daily | weekly | monthly | quarterly | annually
 *
 * Uses standard IANA timezones via Intl.DateTimeFormat (no external deps) so
 * period boundaries, month lengths, leap years, and DST transitions are exact.
 */

export const CHALLENGE_FREQUENCIES = Object.freeze([
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'annually',
]);

export const FREQUENCY_META = Object.freeze({
  hourly: {
    id: 'hourly',
    label: 'Hourly',
    description: 'One challenge becomes available every hour.',
  },
  daily: {
    id: 'daily',
    label: 'Daily',
    description: 'One challenge becomes available every calendar day.',
  },
  weekly: {
    id: 'weekly',
    label: 'Weekly',
    description: 'One challenge becomes available every week.',
  },
  monthly: {
    id: 'monthly',
    label: 'Monthly',
    description: 'One challenge becomes available every calendar month.',
  },
  quarterly: {
    id: 'quarterly',
    label: 'Quarterly',
    description: 'One challenge becomes available every calendar quarter (Jan, Apr, Jul, Oct).',
  },
  annually: {
    id: 'annually',
    label: 'Annually',
    description: 'One challenge becomes available once per calendar year.',
  },
});

export function isValidFrequency(value) {
  return typeof value === 'string' && CHALLENGE_FREQUENCIES.includes(value);
}

export function normalizeFrequency(value, fallback = 'weekly') {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase();
  if (CHALLENGE_FREQUENCIES.includes(cleaned)) return cleaned;
  return fallback;
}

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz, fallback = 'UTC') {
  const cleaned = String(tz || '').trim();
  if (isValidTimeZone(cleaned)) return cleaned;
  return isValidTimeZone(fallback) ? fallback : 'UTC';
}

export function sanitizeScheduleConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const releaseWeekday = Number.isInteger(Number(src.release_weekday))
    ? Math.max(0, Math.min(6, Number(src.release_weekday)))
    : 3; // Thursday (0=Mon .. 6=Sun)
  const releaseHour = Number.isInteger(Number(src.release_hour))
    ? Math.max(0, Math.min(23, Number(src.release_hour)))
    : 9;
  const releaseMinute = Number.isInteger(Number(src.release_minute))
    ? Math.max(0, Math.min(59, Number(src.release_minute)))
    : 0;
  const releaseDayOfMonth = Number.isInteger(Number(src.release_day_of_month))
    ? Math.max(1, Math.min(28, Number(src.release_day_of_month)))
    : 1;

  return {
    release_weekday: releaseWeekday,
    release_hour: releaseHour,
    release_minute: releaseMinute,
    release_day_of_month: releaseDayOfMonth,
  };
}

export function parseScheduleConfigJson(jsonStr, fallbackCampaign = null) {
  let parsed = {};
  if (typeof jsonStr === 'string' && jsonStr.trim()) {
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      parsed = {};
    }
  } else if (jsonStr && typeof jsonStr === 'object') {
    parsed = jsonStr;
  }
  return sanitizeScheduleConfig({
    release_weekday: fallbackCampaign?.release_weekday ?? parsed.release_weekday ?? 3,
    release_hour: fallbackCampaign?.release_hour ?? parsed.release_hour ?? 9,
    release_minute: fallbackCampaign?.release_minute ?? parsed.release_minute ?? 0,
    release_day_of_month: parsed.release_day_of_month ?? 1,
    ...parsed,
  });
}

const dtfCache = new Map();
function getFormatter(timeZone) {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

const WEEKDAY_MAP = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/**
 * Extract wall-clock calendar components in a given IANA timezone.
 * weekday uses Monday = 0 .. Sunday = 6 (matching BaitQuest campaign convention).
 */
export function getZonedParts(date, timeZone = 'UTC') {
  const tz = normalizeTimeZone(timeZone);
  const parts = getFormatter(tz).formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month), // 1..12
    day: Number(map.day), // 1..31
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: WEEKDAY_MAP[map.weekday] ?? 0,
  };
}

/**
 * Convert a wall-clock date/time in an IANA timezone to a UTC Date instance.
 * Handles DST transitions deterministically via two-pass offset convergence.
 */
export function zonedPartsToUtc({ year, month, day, hour = 0, minute = 0, second = 0 }, timeZone = 'UTC') {
  const tz = normalizeTimeZone(timeZone);
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  let guessMs = targetAsUtcMs;

  for (let i = 0; i < 3; i += 1) {
    const actual = getZonedParts(new Date(guessMs), tz);
    const actualAsUtcMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0
    );
    const diffMs = targetAsUtcMs - actualAsUtcMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }

  return new Date(guessMs);
}

/**
 * Compute ISO 8601 week year and week number (Monday-based) for a civil calendar date.
 */
function getIsoWeek(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const isoWeek = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return { isoYear, isoWeek };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Returns the canonical period key and exact UTC start/end timestamps
 * for the scheduling period containing `date` in `timeZone`.
 */
export function getPeriodBounds(date, frequency = 'weekly', timeZone = 'UTC') {
  const freq = normalizeFrequency(frequency);
  const tz = normalizeTimeZone(timeZone);
  const d = date instanceof Date ? date : new Date(date);
  const p = getZonedParts(d, tz);

  let startParts;
  let endParts;
  let periodKey;

  if (freq === 'hourly') {
    const msIntoHour = (p.minute * 60 + p.second) * 1000 + d.getUTCMilliseconds();
    const startUtc = new Date(d.getTime() - msIntoHour);
    const endUtc = new Date(startUtc.getTime() + 60 * 60 * 1000);
    // Disambiguate the repeated local hour during DST fall-back transitions
    const prevHourParts = getZonedParts(new Date(startUtc.getTime() - 60 * 60 * 1000), tz);
    const isRepeatedDstHour =
      prevHourParts.year === p.year &&
      prevHourParts.month === p.month &&
      prevHourParts.day === p.day &&
      prevHourParts.hour === p.hour;
    periodKey = `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}${isRepeatedDstHour ? 'b' : ''}`;
    return {
      frequency: freq,
      timezone: tz,
      period_key: periodKey,
      period_start_at: startUtc.toISOString(),
      period_end_at: endUtc.toISOString(),
      next_available_at: endUtc.toISOString(),
    };
  }

  if (freq === 'daily') {
    periodKey = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
    startParts = { year: p.year, month: p.month, day: p.day, hour: 0, minute: 0, second: 0 };
    const nextCivil = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    endParts = {
      year: nextCivil.getUTCFullYear(),
      month: nextCivil.getUTCMonth() + 1,
      day: nextCivil.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    };
  } else if (freq === 'weekly') {
    const { isoYear, isoWeek } = getIsoWeek(p.year, p.month, p.day);
    periodKey = `${isoYear}-W${pad2(isoWeek)}`;
    const mondayCivil = new Date(Date.UTC(p.year, p.month - 1, p.day - p.weekday));
    const nextMondayCivil = new Date(Date.UTC(p.year, p.month - 1, p.day - p.weekday + 7));
    startParts = {
      year: mondayCivil.getUTCFullYear(),
      month: mondayCivil.getUTCMonth() + 1,
      day: mondayCivil.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    };
    endParts = {
      year: nextMondayCivil.getUTCFullYear(),
      month: nextMondayCivil.getUTCMonth() + 1,
      day: nextMondayCivil.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    };
  } else if (freq === 'monthly') {
    periodKey = `${p.year}-${pad2(p.month)}`;
    startParts = { year: p.year, month: p.month, day: 1, hour: 0, minute: 0, second: 0 };
    const nextMonthYear = p.month === 12 ? p.year + 1 : p.year;
    const nextMonth = p.month === 12 ? 1 : p.month + 1;
    endParts = { year: nextMonthYear, month: nextMonth, day: 1, hour: 0, minute: 0, second: 0 };
  } else if (freq === 'quarterly') {
    const q = Math.floor((p.month - 1) / 3) + 1;
    const qStartMonth = (q - 1) * 3 + 1;
    const nextQYear = q === 4 ? p.year + 1 : p.year;
    const nextQMonth = q === 4 ? 1 : qStartMonth + 3;
    periodKey = `${p.year}-Q${q}`;
    startParts = { year: p.year, month: qStartMonth, day: 1, hour: 0, minute: 0, second: 0 };
    endParts = { year: nextQYear, month: nextQMonth, day: 1, hour: 0, minute: 0, second: 0 };
  } else {
    // annually
    periodKey = `${p.year}`;
    startParts = { year: p.year, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    endParts = { year: p.year + 1, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
  }

  const startUtc = zonedPartsToUtc(startParts, tz);
  const endUtc = zonedPartsToUtc(endParts, tz);

  return {
    frequency: freq,
    timezone: tz,
    period_key: periodKey,
    period_start_at: startUtc.toISOString(),
    period_end_at: endUtc.toISOString(),
    next_available_at: endUtc.toISOString(),
  };
}

/**
 * Generates an ordered sequence of `count` non-overlapping scheduling slots
 * starting from `anchorDate` (slot 0 = current period, released immediately if
 * `releaseFirstImmediately` is true; subsequent slots open at each exact period boundary).
 */
export function buildScheduleSlots({
  anchorDate = new Date(),
  frequency = 'weekly',
  timeZone = 'UTC',
  count = 1,
  startAtNextPeriod = false,
  usedPeriodKeys = new Set(),
}) {
  const freq = normalizeFrequency(frequency);
  const tz = normalizeTimeZone(timeZone);
  const slots = [];

  let cursor = getPeriodBounds(anchorDate, freq, tz);
  if (startAtNextPeriod) {
    cursor = getPeriodBounds(new Date(cursor.next_available_at), freq, tz);
  }

  let guard = 0;
  while (slots.length < count && guard < count + 50) {
    guard += 1;
    if (!usedPeriodKeys.has(cursor.period_key)) {
      const isFirstImmediate = !startAtNextPeriod && slots.length === 0;
      const releaseAt = isFirstImmediate ? anchorDate.toISOString() : cursor.period_start_at;
      slots.push({
        period_key: cursor.period_key,
        scheduled_release_at: releaseAt,
        due_at: cursor.period_end_at,
        period_start_at: cursor.period_start_at,
        period_end_at: cursor.period_end_at,
        is_immediate: isFirstImmediate,
      });
      usedPeriodKeys.add(cursor.period_key);
    }
    // Step into the exact start of the next period
    cursor = getPeriodBounds(new Date(cursor.next_available_at), freq, tz);
  }

  return slots;
}

/**
 * Promotes any scheduled assignments whose scheduled_release_at <= now into 'released'
 * for active campaigns. Safe to call on reads/writes; idempotent.
 */
export function reconcileDueAssignments(db, nowDate = new Date()) {
  const nowIso = nowDate.toISOString();
  const res = db
    .prepare(
      `UPDATE mission_assignments
       SET status = 'released', released_at = COALESCE(released_at, ?), updated_at = ?
       WHERE status = 'scheduled'
         AND scheduled_release_at <= ?
         AND campaign_id IN (SELECT campaign_id FROM campaigns WHERE status = 'active')`
    )
    .run(nowIso, nowIso, nowIso);
  return Number(res.changes || 0);
}

/**
 * Recalculates ONLY future unreleased ('scheduled' and unattempted) mission_assignments
 * for a campaign when its frequency or timezone changes.
 *
 * Strictly preserves all historical attempts, scores, completed assignments,
 * already-released assignments, XP, and badges.
 */
export function recalculateFutureAssignmentsForCampaign(
  db,
  campaignId,
  { frequency, timeZone, nowDate = new Date() }
) {
  const freq = normalizeFrequency(frequency);
  const tz = normalizeTimeZone(timeZone);
  const nowIso = nowDate.toISOString();

  // First release anything already due before re-bucketing future assignments
  reconcileDueAssignments(db, nowDate);

  const participants = db
    .prepare(
      `SELECT DISTINCT participant_id
       FROM mission_assignments
       WHERE campaign_id = ? AND status = 'scheduled' AND attempt_id IS NULL`
    )
    .all(campaignId);

  let updatedCount = 0;

  for (const row of participants) {
    const pid = row.participant_id;

    // Collect period keys already occupied by released or completed assignments for this participant/campaign
    const existingUsed = db
      .prepare(
        `SELECT period_key, released_at, scheduled_release_at
         FROM mission_assignments
         WHERE campaign_id = ? AND participant_id = ?
           AND NOT (status = 'scheduled' AND attempt_id IS NULL)`
      )
      .all(campaignId, pid);

    const usedPeriodKeys = new Set();
    let hasReleasedInCurrentPeriod = false;
    const currentBounds = getPeriodBounds(nowDate, freq, tz);

    for (const ex of existingUsed) {
      if (ex.period_key) {
        usedPeriodKeys.add(ex.period_key);
      }
      const refIso = ex.released_at || ex.scheduled_release_at;
      if (refIso) {
        const refBounds = getPeriodBounds(new Date(refIso), freq, tz);
        usedPeriodKeys.add(refBounds.period_key);
        if (refBounds.period_key === currentBounds.period_key) {
          hasReleasedInCurrentPeriod = true;
        }
      }
    }

    const futureRows = db
      .prepare(
        `SELECT assignment_id, position
         FROM mission_assignments
         WHERE campaign_id = ? AND participant_id = ?
           AND status = 'scheduled' AND attempt_id IS NULL
         ORDER BY position ASC`
      )
      .all(campaignId, pid);

    if (futureRows.length === 0) continue;

    // Clear period_key temporarily on rows being rescheduled so UNIQUE(campaign_id, participant_id, period_key)
    // cannot collide mid-update when shifting slots.
    db.prepare(
      `UPDATE mission_assignments
       SET period_key = NULL
       WHERE campaign_id = ? AND participant_id = ?
         AND status = 'scheduled' AND attempt_id IS NULL`
    ).run(campaignId, pid);

    const slots = buildScheduleSlots({
      anchorDate: nowDate,
      frequency: freq,
      timeZone: tz,
      count: futureRows.length,
      startAtNextPeriod: hasReleasedInCurrentPeriod,
      usedPeriodKeys,
    });

    const updateStmt = db.prepare(
      `UPDATE mission_assignments
       SET status = ?, scheduled_release_at = ?, released_at = ?, due_at = ?, period_key = ?, updated_at = ?
       WHERE assignment_id = ?`
    );

    for (let i = 0; i < futureRows.length; i += 1) {
      const target = futureRows[i];
      const slot = slots[i];
      const releaseNow = slot.is_immediate;
      updateStmt.run(
        releaseNow ? 'released' : 'scheduled',
        slot.scheduled_release_at,
        releaseNow ? nowIso : null,
        slot.due_at,
        slot.period_key,
        nowIso,
        target.assignment_id
      );
      updatedCount += 1;
    }
  }

  return updatedCount;
}
