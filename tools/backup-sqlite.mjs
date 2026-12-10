#!/usr/bin/env node
/**
 * Non-blocking online SQLite backup CLI (uses VACUUM INTO).
 * Usage inside Docker:
 *   docker exec baitquest-runtime node tools/backup-sqlite.mjs [label]
 */
import { createOnlineBackup, initDatabase } from '../server/db.js';

const label = process.argv[2] || 'cli';
initDatabase();
const result = createOnlineBackup(label);
console.log(JSON.stringify({ status: 'ok', backup: result }, null, 2));
