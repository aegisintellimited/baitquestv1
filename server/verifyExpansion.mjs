import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-verify-expansion-'));
process.env.BAITQUEST_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.BAITQUEST_BACKUP_DIR = path.join(tmpDir, 'backups');

const { getDb, initDatabase } = await import('./db.js');
const {
  checkMissionScheduleAvailability,
  getAttemptById,
  getMissionPackage,
  listPublicMissions,
  startOrResumeAttempt,
  submitInteractionResponse,
} = await import('./missionEngine.js');
const {
  CHALLENGE_FREQUENCIES,
  buildScheduleSlots,
  getPeriodBounds,
  recalculateFutureAssignmentsForCampaign,
  reconcileDueAssignments,
} = await import('./scheduler.js');

initDatabase();
const db = getDb();

const MISSIONS_ROOT = path.resolve(process.cwd(), 'examples', 'missions');
const ALLOWED_MANIFEST_KEYS = new Set([
  'id',
  'path',
  'media_type',
  'sha256',
  'licence',
  'source',
  'attribution',
  'alt_text',
  'decorative',
]);
const FORBIDDEN_MISSION_YAML_KEYS = new Set([
  'score',
  'scores',
  'scoring',
  'points',
  'max_raw_score',
  'correct',
  'correct_option_id',
  'correct_answers',
  'required_evidence_ids',
  'expected_zone_by_item',
  'expected_placements',
  'points_per_item',
  'partial_credit',
  'feedback',
  'answer',
  'answers',
  'difficulty',
  'department',
  'primary_department',
  'secondary_department',
  'challenge_frequency',
]);
const FORBIDDEN_PLAYER_PAYLOAD_KEYS = new Set([
  'scoring',
  'points',
  'points_per_item',
  'correct_option_id',
  'correct_answers',
  'required_evidence_ids',
  'expected_zone_by_item',
  'expected_placements',
  'partial_credit',
  'feedback',
  'answer',
  'answers',
]);
const FORBIDDEN_SVG_TAGS = [
  'script',
  'style',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
];

function collectKeysRecursive(obj, pathPrefix = '', out = []) {
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => collectKeysRecursive(item, `${pathPrefix}[${idx}]`, out));
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const full = pathPrefix ? `${pathPrefix}.${k}` : k;
      out.push({ key: k, path: full });
      collectKeysRecursive(v, full, out);
    }
  }
  return out;
}

function listAllFiles(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(base, abs).replace(/\\/g, '/');
    assert.ok(!entry.isSymbolicLink(), `Symlink forbidden in mission package: ${rel}`);
    if (entry.isDirectory()) {
      results.push(...listAllFiles(abs, base));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function nonEmptySubsets(items) {
  const out = [];
  const total = 1 << items.length;
  for (let mask = 1; mask < total; mask += 1) {
    const sub = [];
    for (let i = 0; i < items.length; i += 1) {
      if (mask & (1 << i)) sub.push(items[i]);
    }
    out.push(sub);
  }
  return out;
}

function cartesianProduct(arrays) {
  return arrays.reduce(
    (acc, curr) => acc.flatMap((a) => curr.map((c) => [...a, c])),
    [[]]
  );
}

function buildAllResponsesForInteraction(inter) {
  if (inter.type === 'inspect') {
    const ids = (inter.hotspots || []).map((h) => h.id);
    return nonEmptySubsets(ids).map((evidence_ids) => ({ evidence_ids }));
  }
  if (inter.type === 'hotspot') {
    const ids = (inter.hotspots || []).map((h) => h.id);
    return nonEmptySubsets(ids).map((hotspot_ids) => ({ hotspot_ids }));
  }
  if (inter.type === 'single_choice') {
    return (inter.options || []).map((o) => ({ option_id: o.id }));
  }
  if (inter.type === 'drag_and_drop') {
    const items = (inter.items || []).map((i) => i.id);
    const zones = (inter.zones || []).map((z) => z.id);
    const perItemChoices = items.map((itemId) => zones.map((zoneId) => [itemId, zoneId]));
    return cartesianProduct(perItemChoices).map((pairs) => ({
      item_zone_map: Object.fromEntries(pairs),
    }));
  }
  throw new Error(`Unsupported interaction type: ${inter.type}`);
}

console.log('=== A. CONTRACT v0.1 MISSION & ASSET VALIDATION ===');
const dirs = fs
  .readdirSync(MISSIONS_ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

assert.equal(dirs.length, 15, `Expected exactly 15 mission packages, found ${dirs.length}`);
const seenMissionIds = new Set();
const validationSummary = [];

for (const dirName of dirs) {
  const pkgDir = path.join(MISSIONS_ROOT, dirName);
  const allFiles = listAllFiles(pkgDir);

  for (const required of ['mission.yaml', 'server.yaml', 'asset-manifest.yaml', 'README.md']) {
    assert.ok(allFiles.includes(required), `${dirName}: missing required file ${required}`);
  }

  const mission = YAML.parse(fs.readFileSync(path.join(pkgDir, 'mission.yaml'), 'utf8'));
  const server = YAML.parse(fs.readFileSync(path.join(pkgDir, 'server.yaml'), 'utf8'));
  const manifest = YAML.parse(fs.readFileSync(path.join(pkgDir, 'asset-manifest.yaml'), 'utf8'));

  assert.equal(mission.content_schema_version, '0.1', `${dirName}: content_schema_version must be 0.1`);
  assert.equal(mission.id, dirName, `${dirName}: mission.id must match folder name`);
  assert.equal(server.mission_id, mission.id, `${dirName}: server.mission_id mismatch`);
  assert.equal(server.mission_version, mission.version, `${dirName}: server version mismatch`);
  assert.ok(Array.isArray(manifest.assets) && manifest.assets.length > 0, `${dirName}: manifest.assets must be non-empty array`);
  assert.ok(!seenMissionIds.has(mission.id), `Duplicate mission ID: ${mission.id}`);
  seenMissionIds.add(mission.id);

  // Forbidden keys in mission.yaml
  const missionKeys = collectKeysRecursive(mission);
  for (const entry of missionKeys) {
    assert.ok(
      !FORBIDDEN_MISSION_YAML_KEYS.has(entry.key.toLowerCase()),
      `${dirName}: forbidden key '${entry.key}' in mission.yaml at ${entry.path}`
    );
  }

  // Asset manifest strict schema + SHA-256 + SVG security
  const declaredAssetPaths = new Set();
  const declaredAssetIds = new Set();
  for (const asset of manifest.assets || []) {
    for (const k of Object.keys(asset)) {
      assert.ok(ALLOWED_MANIFEST_KEYS.has(k), `${dirName}: unsupported asset-manifest key '${k}'`);
    }
    assert.ok(asset.source && asset.source.trim().length > 5, `${dirName}: asset missing source`);
    assert.ok(asset.attribution && asset.attribution.trim().length > 2, `${dirName}: asset missing attribution`);
    assert.ok(asset.licence && asset.licence.trim().length > 2, `${dirName}: asset missing licence`);
    assert.ok(!declaredAssetIds.has(asset.id), `${dirName}: duplicate asset id '${asset.id}'`);
    declaredAssetIds.add(asset.id);
    declaredAssetPaths.add(asset.path);

    const absAsset = path.join(pkgDir, asset.path);
    assert.ok(fs.existsSync(absAsset), `${dirName}: declared asset missing on disk: ${asset.path}`);
    const bytes = fs.readFileSync(absAsset);
    const actualHash = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(actualHash, asset.sha256, `${dirName}: SHA-256 mismatch for ${asset.path}`);

    if (asset.media_type === 'image/svg+xml') {
      const svgText = bytes.toString('utf8');
      const lower = svgText.toLowerCase();
      for (const tag of FORBIDDEN_SVG_TAGS) {
        assert.ok(!new RegExp(`<\\s*${tag}\\b`).test(lower), `${dirName}: forbidden SVG tag <${tag}>`);
      }
      const tagMatches = svgText.match(/<[a-zA-Z][^>]*>/g) || [];
      for (const tagStr of tagMatches) {
        assert.ok(!/\son[a-z]+\s*=|\s(?:srcdoc|base)\s*=/i.test(tagStr), `${dirName}: forbidden SVG attribute in ${tagStr}`);
        const attrMatches = [...tagStr.matchAll(/([a-zA-Z_:-]+)\s*=\s*"([^"]*)"/g)];
        for (const [, rawName, rawVal] of attrMatches) {
          const name = rawName.split(':').pop().toLowerCase();
          const val = rawVal.trim();
          if ((name === 'href' || name === 'src') && val && !val.startsWith('#')) {
            assert.fail(`${dirName}: external or embedded reference in SVG attribute '${rawName}'`);
          }
          if (/url\(/i.test(val)) {
            assert.fail(`${dirName}: external url() reference in SVG attribute '${rawName}'`);
          }
          if (/javascript:|data:text\/html/i.test(val)) {
            assert.fail(`${dirName}: unsafe SVG attribute value in '${rawName}'`);
          }
        }
      }
    }
  }

  // No undeclared files in package
  const allowedFiles = new Set(['mission.yaml', 'server.yaml', 'asset-manifest.yaml', 'README.md', ...declaredAssetPaths]);
  for (const rel of allFiles) {
    assert.ok(allowedFiles.has(rel), `${dirName}: undeclared file in package: ${rel}`);
  }

  // Scene graph reachability & server scoring alignment
  const scenesById = new Map(mission.scenes.map((s) => [s.id, s]));
  assert.ok(scenesById.has(mission.start_scene_id), `${dirName}: invalid start_scene_id`);

  const visited = new Set();
  let cur = scenesById.get(mission.start_scene_id);
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    if (cur.asset_id) {
      assert.ok(declaredAssetIds.has(cur.asset_id), `${dirName}: undeclared scene asset_id ${cur.asset_id}`);
    }
    if (cur.type === 'terminal') break;
    assert.ok(cur.next_scene_id && scenesById.has(cur.next_scene_id), `${dirName}: broken next_scene_id on ${cur.id}`);
    cur = scenesById.get(cur.next_scene_id);
  }
  assert.equal(cur?.type, 'terminal', `${dirName}: scene graph does not reach a terminal scene`);
  assert.equal(visited.size, mission.scenes.length, `${dirName}: unreachable scene(s) detected`);

  let sumPoints = 0;
  const interactionIds = [];
  for (const scene of mission.scenes) {
    for (const inter of scene.interactions || []) {
      interactionIds.push(inter.id);
      if (inter.asset_id) {
        assert.ok(declaredAssetIds.has(inter.asset_id), `${dirName}: undeclared interaction asset_id ${inter.asset_id}`);
      }
      const rule = server.interactions?.[inter.id];
      assert.ok(rule, `${dirName}: missing server rule for interaction ${inter.id}`);
      if (rule.scoring?.mode === 'per_item_correct_placement') {
        const expectedMap = rule.scoring.expected_placements || rule.scoring.expected_zone_by_item || {};
        const expectedCount = Object.keys(expectedMap).length;
        const perItem = Number(rule.scoring.points_per_item ?? rule.scoring.points_per_correct_item ?? 0);
        sumPoints += perItem * expectedCount;
      } else {
        sumPoints += Number(rule.scoring?.points || 0);
      }

      if (inter.type === 'inspect') {
        assert.equal(rule.response_type, 'evidence_ids', `${dirName}: inspect response_type mismatch`);
        assert.equal(rule.scoring.mode, 'all_required', `${dirName}: inspect mode mismatch`);
        const spotIds = new Set((inter.hotspots || []).map((h) => h.id));
        for (const reqId of rule.scoring.required_evidence_ids || []) {
          assert.ok(spotIds.has(reqId), `${dirName}: required_evidence_id '${reqId}' not in hotspots`);
        }
      } else if (inter.type === 'hotspot') {
        assert.equal(rule.response_type, 'hotspot_ids', `${dirName}: hotspot response_type mismatch`);
        assert.equal(rule.scoring.mode, 'hotspot_selection', `${dirName}: hotspot mode mismatch`);
        const spotIds = new Set((inter.hotspots || []).map((h) => h.id));
        for (const reqId of rule.scoring.required_evidence_ids || []) {
          assert.ok(spotIds.has(reqId), `${dirName}: required hotspot '${reqId}' not in hotspots`);
        }
      } else if (inter.type === 'single_choice') {
        assert.equal(rule.response_type, 'option_id', `${dirName}: single_choice response_type mismatch`);
        assert.equal(rule.scoring.mode, 'single_correct', `${dirName}: single_choice mode mismatch`);
        const optIds = new Set((inter.options || []).map((o) => o.id));
        assert.ok(optIds.has(rule.scoring.correct_option_id), `${dirName}: correct_option_id not in options`);
      } else if (inter.type === 'drag_and_drop') {
        assert.equal(rule.response_type, 'item_zone_map', `${dirName}: drag_and_drop response_type mismatch`);
        assert.equal(rule.scoring.mode, 'per_item_correct_placement', `${dirName}: drag_and_drop mode mismatch`);
        const itemIds = new Set((inter.items || []).map((i) => i.id));
        const zoneIds = new Set((inter.zones || []).map((z) => z.id));
        const expectedMap = rule.scoring.expected_placements || rule.scoring.expected_zone_by_item || {};
        assert.equal(Object.keys(expectedMap).length, itemIds.size, `${dirName}: expected_placements count != items count`);
        for (const [it, zn] of Object.entries(expectedMap)) {
          assert.ok(itemIds.has(it), `${dirName}: expected item '${it}' missing`);
          assert.ok(zoneIds.has(zn), `${dirName}: expected zone '${zn}' missing`);
        }
      }
    }
  }
  assert.equal(sumPoints, server.scoring.max_raw_score, `${dirName}: sum(points) != max_raw_score`);
  assert.equal(
    Object.keys(server.interactions || {}).length,
    interactionIds.length,
    `${dirName}: extra unreferenced interactions in server.yaml`
  );
  validationSummary.push({ id: mission.id, assets: (manifest.assets || []).length, interactions: interactionIds.length });
}
console.log(`PASS: All ${validationSummary.length} mission packages passed Contract v0.1, SHA-256, SVG security, and schema checks.`);

console.log('\n=== B. PAYLOAD INSPECTION & EXHAUSTIVE PATH TESTING (ALL 15 MISSIONS) ===');
const publicMissions = listPublicMissions();
assert.equal(publicMissions.length, 15, 'listPublicMissions must return exactly 15 missions');
for (const pm of publicMissions) {
  for (const entry of collectKeysRecursive(pm)) {
    assert.ok(
      !FORBIDDEN_PLAYER_PAYLOAD_KEYS.has(entry.key.toLowerCase()),
      `Public mission list leaked server key '${entry.key}' in ${pm.id}`
    );
  }
}

const pathNowIso = new Date().toISOString();
const pathOrgId = 'org_path_tester';
const pathPartId = 'part_path_tester';
const pathCampId = 'camp_path_tester';

db.prepare(
  `INSERT INTO organisations (organisation_id, name, timezone, challenge_frequency, created_at, updated_at)
   VALUES (?, 'Path Test Bank', 'Africa/Lagos', 'weekly', ?, ?)`
).run(pathOrgId, pathNowIso, pathNowIso);
db.prepare(
  `INSERT INTO participants (participant_id, organisation_id, external_id, full_name, display_alias, department, status, created_at, updated_at)
   VALUES (?, ?, 'EMP-PATH-01', 'Path Tester', 'Tester', 'IT & InfoSec', 'active', ?, ?)`
).run(pathPartId, pathOrgId, pathNowIso, pathNowIso);
db.prepare(
  `INSERT INTO campaigns (campaign_id, organisation_id, name, status, timezone, challenge_frequency, created_at, updated_at)
   VALUES (?, ?, 'Full 15-Mission QA Campaign', 'active', 'Africa/Lagos', 'weekly', ?, ?)`
).run(pathCampId, pathOrgId, pathNowIso, pathNowIso);
db.prepare(
  `INSERT INTO campaign_participants (cp_id, campaign_id, participant_id, added_at) VALUES ('cp_path', ?, ?, ?)`
).run(pathCampId, pathPartId, pathNowIso);
dirs.forEach((mId, idx) => {
  db.prepare(
    `INSERT INTO campaign_missions (cm_id, campaign_id, mission_id, mission_version, position, added_at)
     VALUES (?, ?, ?, '1.0.0', ?, ?)`
  ).run(`cm_path_${idx}`, pathCampId, mId, idx + 1, pathNowIso);
});

const pathReport = [];

for (const dirName of dirs) {
  const pkg = getMissionPackage(dirName);
  assert.ok(pkg, `Runtime failed to load ${dirName}`);

  // 1. Inspect live player mission payload from startOrResumeAttempt
  const probeAttempt = startOrResumeAttempt({
    missionId: dirName,
    participantId: pathPartId,
    mode: 'practice',
  });
  const probeKeys = collectKeysRecursive(probeAttempt.mission);
  for (const entry of probeKeys) {
    assert.ok(
      !FORBIDDEN_PLAYER_PAYLOAD_KEYS.has(entry.key.toLowerCase()),
      `Attempt player mission payload leaked server key '${entry.key}' in ${dirName} at ${entry.path}`
    );
  }
  const fetched = getAttemptById(probeAttempt.attempt_id, pathPartId);
  for (const entry of collectKeysRecursive(fetched.mission)) {
    assert.ok(
      !FORBIDDEN_PLAYER_PAYLOAD_KEYS.has(entry.key.toLowerCase()),
      `getAttemptById leaked server key '${entry.key}' in ${dirName} at ${entry.path}`
    );
  }

  // 2. Test invalid input rejection (400) on first interaction
  const firstScene = pkg.mission.scenes.find((s) => s.id === pkg.mission.start_scene_id);
  const firstInter = firstScene.interactions[0];
  let rejectedBad = false;
  try {
    const badPayload =
      firstInter.type === 'single_choice'
        ? { option_id: '__nonexistent__' }
        : firstInter.type === 'drag_and_drop'
        ? { item_zone_map: { __bad_item__: '__bad_zone__' } }
        : firstInter.type === 'hotspot'
        ? { hotspot_ids: ['__bad_spot__'] }
        : { evidence_ids: ['__bad_ev__'] };
    submitInteractionResponse({
      attemptId: probeAttempt.attempt_id,
      interactionId: firstInter.id,
      responsePayload: badPayload,
      idempotencyKey: `bad-${dirName}`,
      requesterParticipantId: pathPartId,
    });
  } catch (err) {
    assert.equal(err.statusCode, 400, `${dirName}: expected 400 for invalid response, got ${err.statusCode}`);
    rejectedBad = true;
  }
  assert.ok(rejectedBad, `${dirName}: server did not reject invalid response IDs`);

  // 3. Exhaustively play every combination of responses from start to terminal completion
  const playableScenes = [];
  let s = pkg.mission.scenes.find((x) => x.id === pkg.mission.start_scene_id);
  while (s && s.type !== 'terminal') {
    playableScenes.push(s);
    s = pkg.mission.scenes.find((x) => x.id === s.next_scene_id);
  }
  const orderedInteractions = playableScenes.flatMap((sc) => sc.interactions || []);
  const choiceLists = orderedInteractions.map((inter) =>
    buildAllResponsesForInteraction(inter).map((payload) => ({ interactionId: inter.id, payload }))
  );
  const allPaths = cartesianProduct(choiceLists);

  let minScore = Infinity;
  let maxScore = -Infinity;
  const uniqueScores = new Set();
  const outcomesSeen = new Set();

  for (let pIdx = 0; pIdx < allPaths.length; pIdx += 1) {
    const pathSteps = allPaths[pIdx];
    const att = startOrResumeAttempt({
      missionId: dirName,
      participantId: pathPartId,
      mode: 'practice',
    });
    let lastRes = null;
    for (let sIdx = 0; sIdx < pathSteps.length; sIdx += 1) {
      const step = pathSteps[sIdx];
      lastRes = submitInteractionResponse({
        attemptId: att.attempt_id,
        interactionId: step.interactionId,
        responsePayload: step.payload,
        idempotencyKey: `path-${dirName}-${pIdx}-${sIdx}`,
        requesterParticipantId: pathPartId,
      });
      outcomesSeen.add(lastRes.outcome);
      assert.ok(typeof lastRes.feedback === 'string' && lastRes.feedback.length > 0, `${dirName}: missing feedback`);
    }
    assert.equal(lastRes.status, 'completed', `${dirName}: path ${pIdx} did not reach completed status`);
    assert.equal(lastRes.mission_completed, true, `${dirName}: path ${pIdx} missing mission_completed=true`);
    minScore = Math.min(minScore, lastRes.normalized_score);
    maxScore = Math.max(maxScore, lastRes.normalized_score);
    uniqueScores.add(lastRes.normalized_score);
  }

  assert.equal(maxScore, 100, `${dirName}: max achievable score must be 100, got ${maxScore}`);
  assert.ok(minScore < maxScore, `${dirName}: min score (${minScore}) must be strictly less than max score (${maxScore})`);

  pathReport.push({
    mission_id: dirName,
    paths_tested: allPaths.length,
    min_score: minScore,
    max_score: maxScore,
    distinct_scores: Array.from(uniqueScores).sort((a, b) => a - b),
    outcomes: Array.from(outcomesSeen).sort(),
  });
}

for (const row of pathReport) {
  console.log(
    `  ${row.mission_id.padEnd(32)} | paths=${String(row.paths_tested).padStart(3)} | min=${String(row.min_score).padStart(3)} | max=${String(row.max_score).padStart(3)} | outcomes=${row.outcomes.join(',')}`
  );
}
console.log(`PASS: Exhaustive path testing passed across all 15 missions (${pathReport.reduce((a, r) => a + r.paths_tested, 0)} total complete playthroughs, 0 dead ends, 0 leaked fields).`);

console.log('\n=== C. CONFIGURABLE CHALLENGE FREQUENCY & TIMEZONE SCHEDULER TESTS ===');
assert.deepEqual(
  [...CHALLENGE_FREQUENCIES],
  ['hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'annually'],
  'Must support all 6 challenge frequencies'
);

// 1. Boundary & timezone accuracy (Africa/Lagos, UTC, DST in Europe/London & America/New_York, Leap Day, Year rollover)
const tzSamples = [
  { date: '2026-06-15T14:35:00Z', tz: 'Africa/Lagos' },
  { date: '2026-03-29T00:30:00Z', tz: 'Europe/London' }, // UK spring-forward DST
  { date: '2026-10-25T00:30:00Z', tz: 'Europe/London' }, // UK fall-back DST
  { date: '2026-03-08T06:30:00Z', tz: 'America/New_York' }, // US spring-forward DST
  { date: '2028-02-29T23:15:00Z', tz: 'UTC' }, // Leap year Feb 29
  { date: '2026-12-31T23:30:00Z', tz: 'Africa/Lagos' }, // Year-end rollover (+01:00 -> already 2027-01-01!)
];

for (const freq of CHALLENGE_FREQUENCIES) {
  for (const sample of tzSamples) {
    const bounds = getPeriodBounds(new Date(sample.date), freq, sample.tz);
    assert.ok(bounds.period_key.length > 0, `Empty period_key for ${freq} in ${sample.tz}`);
    const startMs = new Date(bounds.period_start_at).getTime();
    const endMs = new Date(bounds.period_end_at).getTime();
    const sampleMs = new Date(sample.date).getTime();
    assert.ok(startMs <= sampleMs && sampleMs < endMs, `Sample instant outside bounds for ${freq} ${sample.tz}`);

    // Verify 5 consecutive slots have strictly increasing, unique period keys and non-overlapping boundaries
    const slots = buildScheduleSlots({
      anchorDate: new Date(sample.date),
      frequency: freq,
      timeZone: sample.tz,
      count: 5,
    });
    assert.equal(slots.length, 5);
    const keys = new Set(slots.map((x) => x.period_key));
    assert.equal(keys.size, 5, `Duplicate period keys detected for ${freq} in ${sample.tz}`);
    for (let i = 1; i < slots.length; i += 1) {
      assert.equal(
        slots[i].period_start_at,
        slots[i - 1].period_end_at,
        `Non-contiguous period boundary between slot ${i - 1} and ${i} for ${freq} in ${sample.tz}`
      );
    }
  }
}
// Verify Africa/Lagos year rollover: 2026-12-31T23:30:00Z is 2027-01-01 00:30 WAT!
const lagosNewYear = getPeriodBounds(new Date('2026-12-31T23:30:00Z'), 'annually', 'Africa/Lagos');
assert.equal(lagosNewYear.period_key, '2027', 'Africa/Lagos (+01:00) at 23:30 UTC Dec 31 must already be year 2027');
console.log('PASS: All 6 frequencies validated across Africa/Lagos, UTC, Europe/London DST, America/New_York DST, leap day, and year rollover.');

// 2. End-to-end DB campaign scheduling, duplicate-period constraint, future release blocking, and frequency change progress preservation
const nowIso = new Date().toISOString();
const orgId = 'org_test_sched';
const partId = 'part_test_sched';
const campId = 'camp_test_sched';

db.prepare(
  `INSERT INTO organisations (organisation_id, name, timezone, challenge_frequency, created_at, updated_at)
   VALUES (?, 'Apex Trust Bank', 'Africa/Lagos', 'weekly', ?, ?)`
).run(orgId, nowIso, nowIso);

db.prepare(
  `INSERT INTO participants (participant_id, organisation_id, external_id, full_name, display_alias, department, status, created_at, updated_at)
   VALUES (?, ?, 'EMP-NG-01', 'Chidi Okafor', 'Chidi', 'Branch Banking and Agency Banking', 'active', ?, ?)`
).run(partId, orgId, nowIso, nowIso);

db.prepare(
  `INSERT INTO campaigns (campaign_id, organisation_id, name, status, timezone, challenge_frequency, created_at, updated_at)
   VALUES (?, ?, 'Lagos Security Pilot', 'active', 'Africa/Lagos', 'weekly', ?, ?)`
).run(campId, orgId, nowIso, nowIso);

db.prepare(
  `INSERT INTO campaign_participants (cp_id, campaign_id, participant_id, added_at) VALUES ('cp_1', ?, ?, ?)`
).run(campId, partId, nowIso);

const testMissions = ['fake-credit-alert-release', 'pos-agent-reversal-scam', 'bvn-nin-impersonation-call'];
testMissions.forEach((mid, idx) => {
  db.prepare(
    `INSERT INTO campaign_missions (cm_id, campaign_id, mission_id, mission_version, position, added_at)
     VALUES (?, ?, ?, '1.0.0', ?, ?)`
  ).run(`cm_${idx}`, campId, mid, idx + 1, nowIso);
});

const slots = buildScheduleSlots({
  anchorDate: new Date(),
  frequency: 'weekly',
  timeZone: 'Africa/Lagos',
  count: testMissions.length,
});

for (let i = 0; i < testMissions.length; i += 1) {
  db.prepare(
    `INSERT INTO mission_assignments (
      assignment_id, campaign_id, participant_id, mission_id, mission_version, position,
      status, scheduled_release_at, released_at, due_at, period_key, created_at, updated_at
    ) VALUES (?, ?, ?, ?, '1.0.0', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `asgn_${i}`,
    campId,
    partId,
    testMissions[i],
    i + 1,
    i === 0 ? 'released' : 'scheduled',
    slots[i].scheduled_release_at,
    i === 0 ? nowIso : null,
    slots[i].due_at,
    slots[i].period_key,
    nowIso,
    nowIso
  );
}

// Verify DB unique index rejects duplicate assignment in same period_key
let dupBlocked = false;
try {
  db.prepare(
    `INSERT INTO mission_assignments (
      assignment_id, campaign_id, participant_id, mission_id, mission_version, position,
      status, scheduled_release_at, due_at, period_key, created_at, updated_at
    ) VALUES ('asgn_dup', ?, ?, 'ussd-authorisation-trap', '1.0.0', 99, 'scheduled', ?, ?, ?, ?, ?)`
  ).run(campId, partId, slots[0].scheduled_release_at, slots[0].due_at, slots[0].period_key, nowIso, nowIso);
} catch {
  dupBlocked = true;
}
assert.ok(dupBlocked, 'Database unique index must prevent duplicate assignment within the same period_key');

// Verify future scheduled mission is blocked from starting before release_at
const futureCheck = checkMissionScheduleAvailability(db, partId, 'pos-agent-reversal-scam');
assert.equal(futureCheck.available, false, 'Future scheduled mission must not be available yet');
let futureStartBlocked = false;
try {
  startOrResumeAttempt({
    missionId: 'pos-agent-reversal-scam',
    participantId: partId,
    mode: 'official',
    campaignId: campId,
  });
} catch (err) {
  assert.equal(err.statusCode, 403);
  assert.equal(err.code, 'MISSION_NOT_YET_AVAILABLE');
  assert.ok(err.available_at);
  futureStartBlocked = true;
}
assert.ok(futureStartBlocked, 'startOrResumeAttempt must reject future unreleased challenges with 403');

// Complete mission 1 (current period) and earn score + XP + badge
const m1Attempt = startOrResumeAttempt({
  missionId: 'fake-credit-alert-release',
  participantId: partId,
  mode: 'official',
  campaignId: campId,
});
submitInteractionResponse({
  attemptId: m1Attempt.attempt_id,
  interactionId: 'spot-fake-alert-clues',
  responsePayload: { hotspot_ids: ['unofficial-sender-id', 'altered-sms-balance', 'core-ledger-zero-inflow'] },
  idempotencyKey: 'sched-m1-1',
  requesterParticipantId: partId,
});
const m1Done = submitInteractionResponse({
  attemptId: m1Attempt.attempt_id,
  interactionId: 'decide-voucher-release',
  responsePayload: { option_id: 'hold-until-ledger-settles' },
  idempotencyKey: 'sched-m1-2',
  requesterParticipantId: partId,
});
assert.equal(m1Done.status, 'completed');
assert.equal(m1Done.normalized_score, 100);

const xpBefore = Number(db.prepare('SELECT COALESCE(SUM(xp_delta), 0) AS s FROM xp_ledger WHERE participant_id = ?').get(partId).s);
const badgesBefore = Number(db.prepare('SELECT COUNT(*) AS c FROM player_badges WHERE participant_id = ?').get(partId).c);
const completedBefore = db.prepare("SELECT assignment_id, status, completed_at, attempt_id, period_key FROM mission_assignments WHERE assignment_id = 'asgn_0'").get();
assert.equal(completedBefore.status, 'completed');
assert.ok(xpBefore > 0, 'Participant should have earned XP');

// Change campaign frequency across daily -> monthly -> hourly -> quarterly -> annually and confirm progress never resets
for (const nextFreq of ['daily', 'monthly', 'hourly', 'quarterly', 'annually']) {
  const updatedCount = recalculateFutureAssignmentsForCampaign(db, campId, {
    frequency: nextFreq,
    timeZone: 'Africa/Lagos',
    nowDate: new Date(),
  });
  assert.equal(updatedCount, 2, `Should reschedule exactly the 2 future assignments for ${nextFreq}`);

  const completedAfter = db.prepare("SELECT assignment_id, status, completed_at, attempt_id, period_key FROM mission_assignments WHERE assignment_id = 'asgn_0'").get();
  assert.deepEqual(completedAfter, completedBefore, `Completed assignment mutated when changing frequency to ${nextFreq}`);

  const xpAfter = Number(db.prepare('SELECT COALESCE(SUM(xp_delta), 0) AS s FROM xp_ledger WHERE participant_id = ?').get(partId).s);
  const badgesAfter = Number(db.prepare('SELECT COUNT(*) AS c FROM player_badges WHERE participant_id = ?').get(partId).c);
  assert.equal(xpAfter, xpBefore, `XP altered on frequency change to ${nextFreq}`);
  assert.equal(badgesAfter, badgesBefore, `Badges altered on frequency change to ${nextFreq}`);

  const futureRows = db
    .prepare("SELECT period_key, scheduled_release_at FROM mission_assignments WHERE campaign_id = ? AND status = 'scheduled' ORDER BY position ASC")
    .all(campId);
  assert.equal(futureRows.length, 2);
  assert.notEqual(futureRows[0].period_key, futureRows[1].period_key, `Duplicate future period_key after ${nextFreq}`);
  assert.ok(
    new Date(futureRows[0].scheduled_release_at).getTime() < new Date(futureRows[1].scheduled_release_at).getTime(),
    `Future release times not ordered for ${nextFreq}`
  );
}

// Verify due assignment auto-releases when scheduled_release_at passes
const pastIso = new Date(Date.now() - 60_000).toISOString();
db.prepare("UPDATE mission_assignments SET scheduled_release_at = ? WHERE assignment_id = 'asgn_1'").run(pastIso);
const releasedNow = reconcileDueAssignments(db);
assert.equal(releasedNow, 1, 'reconcileDueAssignments should release exactly 1 due assignment');
const nowAvailable = checkMissionScheduleAvailability(db, partId, 'pos-agent-reversal-scam');
assert.equal(nowAvailable.available, true, 'Due mission should now be available');

console.log('PASS: Duplicate-period prevention, future-release gating, auto-release reconciliation, and zero-progress-loss frequency changes all verified.');

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('\nALL EXPANSION & SCHEDULING VERIFICATIONS PASSED!');
