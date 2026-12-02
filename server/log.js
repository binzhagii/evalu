// Server log: one file per day in server/data/logs (or EVALU_LOG_DIR), kept for 30 days.
// Each API request is one line (time, user, request, status, milliseconds); errors also go to the console.
// No passwords, answers or comments are ever written here.
import fs from 'node:fs';
import path from 'node:path';
import { LOG_DIR } from './config.js';

const KEEP_DAYS = 30;
const quiet = !!process.env.EVALU_NO_LOG; // tests
let ready = false, lastClean = '';

function write(line) {
  if (quiet) return;
  const day = new Date().toISOString().slice(0, 10);
  try {
    if (!ready) { fs.mkdirSync(LOG_DIR, { recursive: true }); ready = true; }
    fs.appendFile(path.join(LOG_DIR, `evalu-${day}.log`), line + '\n', () => {});
    if (lastClean !== day) { lastClean = day; clean(); }
  } catch { /* logging must never break a request */ }
}

function clean() {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  fs.readdir(LOG_DIR, (err, files) => {
    if (err) return;
    for (const f of files) {
      const m = f.match(/^evalu-(\d{4}-\d{2}-\d{2})\.log$/);
      if (m && Date.parse(m[1]) < cutoff) fs.unlink(path.join(LOG_DIR, f), () => {});
    }
  });
}

/** One line per API request. */
export function logRequest(req, status, ms, user) {
  const pathOnly = (req.url || '').split('?')[0];
  write(`${new Date().toISOString()} ${status} ${req.method} ${pathOnly} ${Math.round(ms)}ms ${user ? user.id : '-'}`);
}

/** Errors: to the console and the log file. */
export function logError(where, e) {
  console.error(`[evalU] ${where} error:`, e);
  write(`${new Date().toISOString()} ERROR ${where}: ${(e && e.stack) || e}`);
}

/** Notes worth keeping (backups, automatic work, mail). */
export function logInfo(text) {
  write(`${new Date().toISOString()} INFO ${text}`);
}
