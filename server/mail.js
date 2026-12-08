// Emails to each person's own UB email: the account (username and first password), a password reset, and a copy of
// every notification evalU makes. They wait in an outbox (the emails table) and are sent by a timer.
//
// Set up with environment variables (nothing is sent without EVALU_SMTP_HOST):
//   EVALU_SMTP_HOST   smtp.gmail.com, or the UB mail server ("json" = pretend, for tests: marked sent, nothing leaves)
//   EVALU_SMTP_PORT   465 (secure) or 587; EVALU_SMTP_USER and EVALU_SMTP_PASS (for Google: an app password)
//   EVALU_SMTP_FROM   the sender, e.g. "evalU UB HRMC <hrmc@ubaguio.edu>" (default: EVALU_SMTP_USER)
//   EVALU_APP_URL     the address people open evalU at, put in every email
import nodemailer from 'nodemailer';
import { sql } from './db.js';

sql.exec(`CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE, at TEXT NOT NULL, user_id TEXT, role TEXT, to_email TEXT NOT NULL,
  kind TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',                                 -- waiting | sent | failed | skipped
  attempts INTEGER NOT NULL DEFAULT 0, error TEXT, sent_at TEXT
)`);

const env = () => ({
  host: process.env.EVALU_SMTP_HOST || '', port: Number(process.env.EVALU_SMTP_PORT) || 465,
  user: process.env.EVALU_SMTP_USER || '', pass: process.env.EVALU_SMTP_PASS || '',
  from: process.env.EVALU_SMTP_FROM || process.env.EVALU_SMTP_USER || 'evalU <no-reply@ubaguio.edu>',
  url: process.env.EVALU_APP_URL || '',
});
export const mailReady = () => !!env().host;

const SUBJECT = {
  reminder: 'evalU: evaluations to finish', overdue: 'evalU: overdue evaluations', participation: 'evalU: class participation',
  invalidated: 'evalU: a class was left out', release: 'evalU: results', account: 'Your evalU account', reset: 'Your evalU password was reset',
};
const open = () => (env().url ? `Open evalU: ${env().url}` : 'Open evalU in your browser.');
const sign = 'This is an automatic message from evalU, the performance evaluation system of the University of Baguio HRMC. Please do not reply.';

const insert = sql.prepare(`INSERT INTO emails (ref, at, user_id, role, to_email, kind, subject, body) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(ref) DO NOTHING`);
/** Put emails in the outbox: [{ ref, user, kind, subject, body }]. People without an email or deactivated get none. */
function queue(list) {
  const at = new Date().toISOString();
  let n = 0;
  // one transaction: the daily reminders are thousands of emails, and each write on its own waits for the disk
  let own = false;
  try { sql.exec('BEGIN'); own = true; } catch { /* already in a transaction */ }
  try {
    for (const e of list) {
      if (!e.user?.email || e.user.active === false) continue;
      n += insert.run(e.ref, at, e.user.id, e.user.role, e.user.email, e.kind, e.subject, `Hello ${e.user.name},\n\n${e.body}\n\n${open()}\n\n${sign}`).changes;
    }
  } catch (err) { if (own) sql.exec('ROLLBACK'); throw err; }
  if (own) sql.exec('COMMIT');
  if (n) setImmediate(() => sendWaiting().catch((err) => console.error('[evalU] email failed:', err)));
  return n;
}

/** A copy of each new notification. */
export function queueNotifications(notes, users) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const kindOf = (n) => (String(n.key).startsWith('fx|') ? 'formula' : n.kind);
  return queue(notes.map((n) => ({ ref: `n|${n.id}`, user: byId.get(n.userId), kind: kindOf(n), subject: SUBJECT[kindOf(n)] || 'evalU: a new notification', body: n.text })));
}

/** The account email: the username and the first password (the person's ID), which must be changed at the first sign-in. */
export function queueAccounts(list, users) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const stamp = Date.now();
  return queue(list.map(({ userId, kind }) => {
    const u = byId.get(userId);
    if (!u) return null;
    const first = `Sign in with your UB email (${u.email}) or your username (${u.username}).\nYour first password is your ID: ${u.username}\n\nWhen you sign in, evalU asks you to create your own password before anything else.`;
    return { ref: `${kind}|${u.id}|${stamp}`, user: u, kind, subject: SUBJECT[kind],
      body: kind === 'reset' ? `HR reset your evalU password.\n\n${first}` : `An evalU account was made for you.\n\n${first}` };
  }).filter(Boolean));
}

let transport = null, sending = false;
function transporter() {
  const c = env();
  if (!c.host) return null;
  transport ||= c.host === 'json' ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({ host: c.host, port: c.port, secure: c.port === 465, auth: c.user ? { user: c.user, pass: c.pass } : undefined });
  return transport;
}
const DAY = 86400000;
/**
 * Send what waits, oldest first, at most 40 at a time. A notification older than 3 days is not worth sending any more;
 * an account email is skipped once the person has chosen their own password (isWaiting tells).
 */
export async function sendWaiting(isWaiting = () => true) {
  const t = transporter();
  if (!t || sending) return 0;
  sending = true;
  let sent = 0;
  try {
    for (const e of sql.prepare("SELECT * FROM emails WHERE status = 'waiting' ORDER BY id LIMIT 40").all()) {
      const old = Date.now() - Date.parse(e.at) > 3 * DAY && !['account', 'reset'].includes(e.kind);
      if (old || (['account', 'reset'].includes(e.kind) && !isWaiting(e.user_id))) {
        sql.prepare("UPDATE emails SET status = 'skipped', error = ? WHERE id = ?").run(old ? 'Too old to send.' : 'Already signed in.', e.id);
        continue;
      }
      try {
        await t.sendMail({ from: env().from, to: e.to_email, subject: e.subject, text: e.body });
        sql.prepare("UPDATE emails SET status = 'sent', sent_at = ?, attempts = attempts + 1, error = NULL WHERE id = ?").run(new Date().toISOString(), e.id);
        sent++;
      } catch (err) {
        const tries = e.attempts + 1;
        sql.prepare('UPDATE emails SET status = ?, attempts = ?, error = ? WHERE id = ?').run(tries >= 3 ? 'failed' : 'waiting', tries, String(err.message || err).slice(0, 300), e.id);
      }
    }
  } finally { sending = false; }
  return sent;
}

/** What HR sees: the counts, and the latest emails. Reminders to students are only counted: who has not answered stays private. */
export function outbox(limit = 200) {
  const counts = Object.fromEntries(['waiting', 'sent', 'failed', 'skipped'].map((s) => [s, sql.prepare('SELECT count(*) n FROM emails WHERE status = ?').get(s).n]));
  const students = sql.prepare("SELECT count(*) n FROM emails WHERE role = 'ST' AND kind IN ('reminder', 'overdue')").get().n;
  const rows = sql.prepare("SELECT id, at, to_email, kind, subject, status, error, sent_at FROM emails WHERE NOT (role = 'ST' AND kind IN ('reminder', 'overdue')) ORDER BY id DESC LIMIT ?").all(limit);
  return { ready: mailReady(), from: env().from, url: env().url, counts, studentReminders: students, rows };
}
/** Failed emails go back to the outbox. */
export function retryFailed() { return sql.prepare("UPDATE emails SET status = 'waiting', attempts = 0, error = NULL WHERE status = 'failed'").run().changes; }
/** The sample data was reset: its emails are not sent. */
export function clearOutbox() { sql.exec('DELETE FROM emails'); }

/** The timer: every minute. */
export function startMailer(isWaiting) {
  setInterval(() => sendWaiting(isWaiting).catch((e) => console.error('[evalU] email failed:', e)), 60000).unref();
}
