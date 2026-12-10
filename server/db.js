import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

let dbInstance = null;
let currentDbPath = null;

export function getDbPath() {
  const configured = process.env.BAITQUEST_DB_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(REPO_ROOT, 'runtime', 'data', 'baitquest.db');
}

export function getBackupDir() {
  const configured = process.env.BAITQUEST_BACKUP_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(REPO_ROOT, 'runtime', 'data', 'backups');
}

/**
 * Split a SQL migration file into individual statements while keeping
 * CREATE TRIGGER ... BEGIN ... END; blocks intact.
 */
export function parseSqlStatements(sql) {
  const statements = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inTriggerBlock = false;
  const lines = sql.split(/\r?\n/);

  for (const rawLine of lines) {
    // Strip -- comments when not inside quotes
    let line = '';
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i];
      const next = rawLine[i + 1];
      if (!inSingleQuote && !inDoubleQuote && ch === '-' && next === '-') {
        break;
      }
      if (ch === "'" && !inDoubleQuote) {
        if (inSingleQuote && next === "'") {
          line += "''";
          i += 1;
          continue;
        }
        inSingleQuote = !inSingleQuote;
      } else if (ch === '"' && !inSingleQuote) {
        inDoubleQuote = !inDoubleQuote;
      }
      line += ch;
    }

    const trimmed = line.trim();
    if (!trimmed) continue;

    current += (current ? '\n' : '') + line;

    if (!inTriggerBlock && /\bCREATE\s+TRIGGER\b/i.test(current) && /\bBEGIN\b/i.test(current)) {
      inTriggerBlock = true;
    }

    if (inTriggerBlock) {
      if (/\bEND\s*;\s*$/i.test(trimmed)) {
        statements.push(current.trim());
        current = '';
        inTriggerBlock = false;
      }
    } else if (trimmed.endsWith(';') && !inSingleQuote && !inDoubleQuote) {
      statements.push(current.trim());
      current = '';
    }
  }

  if (current.trim()) {
    statements.push(current.trim());
  }

  return statements;
}

function ensureBaseSchema(db) {
  // Base tables from the original BaitQuest runtime before migration 001.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS package_snapshots (
      snapshot_id        TEXT PRIMARY KEY,
      mission_id         TEXT NOT NULL,
      mission_version    TEXT NOT NULL,
      content_hash       TEXT NOT NULL,
      mission_json       TEXT NOT NULL,
      server_json        TEXT NOT NULL,
      asset_manifest_json TEXT NOT NULL,
      created_at         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_mission ON package_snapshots(mission_id, mission_version);

    CREATE TABLE IF NOT EXISTS attempts (
      attempt_id        TEXT PRIMARY KEY,
      mission_id        TEXT NOT NULL,
      mission_version   TEXT NOT NULL,
      snapshot_id       TEXT REFERENCES package_snapshots(snapshot_id),
      status            TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'abandoned', 'expired')),
      current_scene_id  TEXT NOT NULL,
      raw_score         REAL NOT NULL DEFAULT 0,
      max_raw_score     REAL NOT NULL DEFAULT 100,
      normalized_score  REAL NOT NULL DEFAULT 0,
      created_at        TEXT NOT NULL,
      updated_at        TEXT NOT NULL,
      completed_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_mission ON attempts(mission_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_status ON attempts(status);

    CREATE TABLE IF NOT EXISTS submissions (
      submission_id    TEXT PRIMARY KEY,
      attempt_id       TEXT NOT NULL REFERENCES attempts(attempt_id) ON DELETE CASCADE,
      interaction_id   TEXT NOT NULL,
      response_json    TEXT NOT NULL,
      score_awarded    REAL NOT NULL,
      max_points       REAL NOT NULL,
      outcome          TEXT NOT NULL,
      feedback         TEXT NOT NULL,
      submitted_at     TEXT NOT NULL,
      UNIQUE(attempt_id, interaction_id)
    );
    CREATE INDEX IF NOT EXISTS idx_submissions_attempt ON submissions(attempt_id);

    CREATE TABLE IF NOT EXISTS idempotency_records (
      attempt_id      TEXT NOT NULL REFERENCES attempts(attempt_id) ON DELETE CASCADE,
      interaction_id  TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      payload_hash    TEXT NOT NULL,
      response_json   TEXT NOT NULL,
      created_at      TEXT NOT NULL,
      PRIMARY KEY (attempt_id, interaction_id, idempotency_key)
    );
  `);
}

function runMigrations(db) {
  const migrationsDir = path.join(REPO_ROOT, 'runtime', 'migrations');
  if (!fs.existsSync(migrationsDir)) return [];

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const appliedVersions = new Set(appliedRows.map((r) => Number(r.version)));
  const newlyApplied = [];

  const recordStmt = db.prepare(
    'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  );

  for (const filename of files) {
    const match = filename.match(/^(\d{3})_(.+)\.sql$/);
    if (!match) continue;
    const version = parseInt(match[1], 10);
    const description = match[2];
    if (appliedVersions.has(version)) continue;

    const fullPath = path.join(migrationsDir, filename);
    const sql = fs.readFileSync(fullPath, 'utf-8');
    const statements = parseSqlStatements(sql);

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const stmt of statements) {
        try {
          db.exec(stmt);
        } catch (err) {
          // Idempotent duplicate-column guard for ALTER TABLE ADD COLUMN
          const msg = String(err?.message || '');
          if (/duplicate column name/i.test(msg) && /^\s*ALTER\s+TABLE\b/i.test(stmt)) {
            continue;
          }
          throw err;
        }
      }
      recordStmt.run(version, description, new Date().toISOString());
      db.exec('COMMIT');
      newlyApplied.push({ version, description });
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${filename} failed: ${err.message}`);
    }
  }

  return newlyApplied;
}

export function initDatabase(overridePath = null) {
  const dbPath = overridePath ? path.resolve(overridePath) : getDbPath();
  if (dbInstance && currentDbPath === dbPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  ensureBaseSchema(db);
  const newlyApplied = runMigrations(db);
  if (newlyApplied.length > 0) {
    console.log(
      `Applied ${newlyApplied.length} SQLite migration(s): ${newlyApplied
        .map((m) => `${String(m.version).padStart(3, '0')}_${m.description}`)
        .join(', ')}`
    );
  }

  dbInstance = db;
  currentDbPath = dbPath;
  return db;
}

export function getDb() {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function withTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function createOnlineBackup(label = 'manual') {
  const db = getDb();
  const backupDir = getBackupDir();
  fs.mkdirSync(backupDir, { recursive: true });

  const safeLabel = String(label || 'manual')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 32) || 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `baitquest-${stamp}-${safeLabel}.db`;
  const targetPath = path.resolve(backupDir, filename);

  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup target path');
  }

  // SQLite VACUUM INTO produces a consistent, self-contained online snapshot without blocking readers.
  db.prepare('VACUUM INTO ?').run(targetPath);
  const stat = fs.statSync(targetPath);
  return {
    filename,
    size_bytes: stat.size,
    created_at: stat.mtime.toISOString(),
  };
}

export function listBackups() {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const full = path.join(backupDir, filename);
      const stat = fs.statSync(full);
      return {
        filename,
        size_bytes: stat.size,
        created_at: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}
