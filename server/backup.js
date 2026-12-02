// Automatic copies of the database (QA-05).
//  - once a day, kept for 14 days
//  - before the database is upgraded to a new version, the last 10 kept
// Copies go to server/data/backups (or EVALU_BACKUP_DIR, best on another disk). The key that unlocks the
// comments (secret.key) is copied next to them: a database copy without its key has unreadable comments.
// To restore: stop evalU, copy a backup over server/data/evalu.db (delete evalu.db-wal and evalu.db-shm), start it.
import fs from 'node:fs';
import path from 'node:path';
import { sql } from './db.js';
import { BACKUP_DIR, DATA_DIR } from './config.js';
import { logError, logInfo } from './log.js';

const KEEP_DAILY = 14, KEEP_BEFORE = 10;
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

function prune(prefix, keep) {
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith(prefix) && f.endsWith('.db')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
}

/** Copy the database now. `reason` becomes part of the file name. Returns the file, or null if it failed. */
export function backupNow(reason = 'manual') {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const daily = reason === 'daily';
    const file = path.join(BACKUP_DIR, `${daily ? 'daily' : 'before'}-${stamp()}-${reason.replace(/[^a-z-]/gi, '')}.db`);
    sql.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); // a consistent copy, even while evalU is running
    const key = path.join(DATA_DIR, 'secret.key');
    if (!process.env.EVALU_SECRET && fs.existsSync(key)) fs.copyFileSync(key, path.join(BACKUP_DIR, 'secret.key'));
    prune(daily ? 'daily-' : 'before-', daily ? KEEP_DAILY : KEEP_BEFORE);
    logInfo(`backup made: ${path.basename(file)}`);
    return file;
  } catch (e) {
    logError('backup', e);
    return null;
  }
}

/** The day's copy, made once (called by the automatic work every few minutes). */
export function dailyBackup() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    if (fs.existsSync(BACKUP_DIR) && fs.readdirSync(BACKUP_DIR).some((f) => f.startsWith(`daily-${today}`))) return null;
  } catch { /* make one */ }
  return backupNow('daily');
}

/** The newest copy, for HR's page ({ at, file } or null). */
export function lastBackup() {
  try {
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db'));
    const newest = files.map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
    return newest ? { at: new Date(newest.t).toISOString(), file: newest.f } : null;
  } catch { return null; }
}
