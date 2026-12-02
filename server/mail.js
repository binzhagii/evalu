// Email copies of evalU's notifications (QA-24): reminders, participation alerts, release notices, plans…
// Off unless the server is given a mail account:
//   EVALU_SMTP_URL   for example smtps://hrmc%40ubaguio.edu:APP-PASSWORD@smtp.gmail.com:465
//   EVALU_MAIL_FROM  for example "evalU <hrmc@ubaguio.edu>"  (default: the account in EVALU_SMTP_URL)
//   EVALU_APP_URL    the address people open, for example https://evalu.ubaguio.edu (added under each message)
// EVALU_SMTP_URL=test keeps the messages in memory instead of sending them (used by the tests).
// Mail is sent after the change is saved, a few at a time, so a slow mail server never holds up evalU.
import { logError, logInfo } from './log.js';

const URL_SETTING = process.env.EVALU_SMTP_URL || '';
export const mailOn = !!URL_SETTING;
export const sentForTests = []; // EVALU_SMTP_URL=test

let transport = null;
async function getTransport() {
  if (transport) return transport;
  const nodemailer = (await import('nodemailer')).default;
  transport = URL_SETTING === 'test' ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(URL_SETTING);
  return transport;
}
const from = () => process.env.EVALU_MAIL_FROM || (() => { try { return decodeURIComponent(new URL(URL_SETTING).username) || 'evalU'; } catch { return 'evalU'; } })();

const queue = [];
let running = false;
async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const msg = queue.shift();
      try {
        const t = await getTransport();
        const info = await t.sendMail({ from: from(), ...msg });
        if (URL_SETTING === 'test') sentForTests.push(JSON.parse(info.message));
      } catch (e) { logError('mail', e); }
    }
  } finally { running = false; }
}

const SUBJECTS = { reminder: 'Reminder: evaluations to answer', overdue: 'evalU: evaluations past their date', participation: 'evalU: participation alert', release: 'evalU: results and updates' };

/** Email every notification that is in `after` but not in `before` (two versions of the data). */
export function mailNewNotifications(before, after) {
  if (!mailOn || !after?.notifications || before?.notifications === after.notifications) return;
  const had = new Set(before.notifications.map((n) => n.id));
  const fresh = after.notifications.filter((n) => !had.has(n.id));
  if (!fresh.length) return;
  const people = new Map(after.users.map((u) => [u.id, u]));
  const link = process.env.EVALU_APP_URL ? `\n\nOpen evalU: ${process.env.EVALU_APP_URL}` : '';
  let n = 0;
  for (const note of fresh) {
    const u = people.get(note.userId);
    if (!u?.email || u.active === false) continue;
    queue.push({ to: u.email, subject: SUBJECTS[note.kind] || 'evalU notification', text: `${note.text}${link}\n\nThis message was sent by evalU, the University of Baguio HRMC evaluation system.` });
    n++;
  }
  if (n) { logInfo(`${n} email notice(s) queued`); drain(); }
}
