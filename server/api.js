// The evalU API. Every request to /api/* comes through handleApi().
//
//   POST /api/auth/login       sign in            { username, password }
//   GET  /api/auth/me          who am I?
//   POST /api/auth/logout      sign out
//   GET  /api/data             the data this user is allowed to see
//   GET  /api/period-data?periodId=   the evaluations of one finished period (HR and the VPs get those when a page opens it)
//   GET  /api/audit            audit log (HR only): who viewed, changed or released results
//   POST /api/actions/<name>   make a change      (see server/actions.js)
//                              e.g. changePassword, createUser, resetPassword
//   GET  /api/health           is the server and its database working? (for monitoring; no sign-in)
//
// Used by the Vite dev server (vite.config.js) and the production server (server/index.js).
import { getDb, draftOf, save, saveChanged, addAudit, readAudit, verifyAudit, isEmpty } from './db.js';
import { ensureSeeded } from './seed.js';
import { handleAuthRoute, currentUser, sessionHash, IDLE_TEXT } from './auth.js';
import { rateLimited, sameOrigin } from './guard.js';
import { actions, describeAction } from './actions.js';
import { runDailyAutomation, dailyWorkDue, syncOpenPeriods, canSeeAll, canSeeOwn, canSeeDept } from '../src/lib/logic.js';
import { viewFor, periodData } from './view.js';
import { queueNotifications, queueAccounts, clearOutbox, startMailer } from './mail.js';
import { send, readJson, HttpError } from './http.js';
import { oneAtATime } from './queue.js';
import { logRequest, logError } from './log.js';
import { dailyBackup } from './backup.js';

// After these, evaluations in open periods follow by themselves (new classes, students, staff; dropped students).
const FOLLOWED = new Set(['addClassTeacher', 'addUbTools', 'createPeriod', 'openPeriod', 'setPeriodTools', 'setPeriodDeadline', 'reopenPeriod', 'importClassList', 'importStaff', 'createUser', 'updateUser', 'setUserActive', 'createSection', 'updateSection', 'deleteSection', 'setSectionEvaluated', 'setExemptWords', 'moveDepartment', 'updateDepartment', 'updateEvaluatorGroup', 'activateFormula', 'useForm']);

let automationDue = true; // a change was saved since the daily work last ran

async function runAction(name, args, user, req) {
  const action = Object.hasOwn(actions, name) ? actions[name] : null;
  if (!action) throw new HttpError(404, 'Unknown action.');
  if (action.roles && !action.roles.includes(user.role)) throw new HttpError(403, 'You are not allowed to do this.');
  return oneAtATime(async () => {
    if (action.readOnly) return (await action.run(getDb(), args, user)) ?? {};
    if (action.replacesDb) { const r = (await action.run(args, user)) ?? {}; clearOutbox(); addAudit(user, name, 'All data reset to the sample dataset'); automationDue = true; return r; }
    // ctx.afterSave: things to do only once the change is saved (e.g. sign a user out)
    // ctx.emails: account emails to send once saved ({ userId, kind: 'account' | 'reset' })
    const ctx = { sessionHash: sessionHash(req), afterSave: [], emails: [] };
    const before = new Set(getDb().notifications.map((n) => n.id));
    let draft, result;
    if (action.fast) {
      // QA-04: answering, drafts and notifications put changed copies of one task or a few notifications into
      // shallow copies of those two lists; only those rows are written (no copy or comparison of the whole database)
      ctx.changed = { tasks: [], notifications: [] };
      const now = getDb();
      draft = { ...now, tasks: now.tasks.slice(), notifications: now.notifications.slice() };
      result = await action.run(draft, args, user, ctx);
      saveChanged(draft, ctx.changed);
    } else {
      draft = draftOf(getDb());                       // change a copy (QA-04: the long lists are shared, frozen)...
      result = await action.run(draft, args, user, ctx);
      if (FOLLOWED.has(name) && !args?.preview) {
        const r = syncOpenPeriods(draft);
        if (r.added || r.removed) { addAudit(null, 'automaticTasks', `${r.added} evaluation(s) created and ${r.removed} removed by themselves`); if (result && typeof result === 'object') result.evaluations = r; }
      }
      save(draft);                                    // ...and save it only if nothing failed
      automationDue = true;
    }
    for (const f of ctx.afterSave) f();
    emailNew(before, draft, ctx.emails);
    if (action.audit !== false) addAudit(user, name, describeAction(name, args, draft, result)); // FR20
    return result ?? {};
  });
}

/** Every new notification is also emailed to the person's UB email, with the account emails of this change. */
function emailNew(before, db, accounts = []) {
  try {
    queueNotifications(db.notifications.filter((n) => !before.has(n.id)), db.users);
    if (accounts.length) queueAccounts(accounts, db.users);
  } catch (e) { console.error('[evalU] could not queue emails:', e); }
}
/** An account email is still worth sending while the person has not chosen their own password. */
const stillFirstPassword = (id) => !!getDb().users.find((u) => u.id === id)?.mustChangePassword;

/** FR10 and what evalU does by itself (see runDailyAutomation): checked when somebody opens evalU and by the timer below. */
function dailyAutomation() {
  return oneAtATime(() => {
    automationDue = false; lastAutomation = Date.now();
    if (!dailyWorkDue(getDb())) return; // nothing due today: no copy of the database (QA-04)
    const before = new Set(getDb().notifications.map((n) => n.id));
    const draft = draftOf(getDb());
    const open = new Set(draft.periods.filter((p) => p.status === 'open').map((p) => p.id));
    if (!runDailyAutomation(draft)) return;
    save(draft);
    emailNew(before, draft);
    for (const p of draft.periods) if (open.has(p.id) && p.status === 'closed') addAudit(null, 'automaticClose', `${p.name} closed by itself after its deadline (${p.deadline})`);
    addAudit(null, 'automaticReminders', 'Evaluations, reminders, participation alerts and early warnings checked');
  });
}
// Opening evalU runs the daily work only when something changed or a minute has passed: at university size it
// copies the whole database (QA-04), and the timer below runs it anyway every few minutes.
let lastAutomation = 0;
const automationOnOpen = () => (automationDue || Date.now() - lastAutomation > 60000 ? dailyAutomation() : null);

/** The timer: the daily work (and the day's backup) is done even when nobody opens evalU. Called once by the server. */
export function startAutomation(minutes = 5) {
  const tick = () => ensureSeeded().then(dailyAutomation).then(() => dailyBackup()).catch((e) => logError('automatic work', e));
  setTimeout(tick, 15000).unref();
  setInterval(tick, minutes * 60000).unref();
  startMailer(stillFirstPassword);
}

/** FR20: log when someone receives results they may see (at most once per person and period every 30 minutes). */
const lastView = new Map();
function logResultViews(db, user) {
  const now = Date.now();
  for (const p of db.periods) {
    const what = canSeeAll(user, p) ? 'all results' : canSeeDept(user, p) ? 'department results' : canSeeOwn(user, p) ? 'own results' : null;
    if (!what || (user.role === 'HR' && p.status !== 'closed')) continue;
    const k = `${user.id}|${p.id}`;
    if (now - (lastView.get(k) || 0) < 30 * 60 * 1000) continue;
    lastView.set(k, now);
    addAudit(user, 'view', `Opened ${what} for ${p.name}`);
  }
}

/** Returns true if the request was an /api/* request (handled here). */
export async function handleApi(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return false;
  const route = `${req.method} ${url.pathname}`;
  const started = performance.now();
  let user = null;
  res.on('finish', () => logRequest(req, res.statusCode, performance.now() - started, user));

  try {
    await ensureSeeded();
    if (route === 'GET /api/health') {
      let ok = false;
      try { ok = !isEmpty(); } catch { /* database not readable */ }
      send(res, ok ? 200 : 503, { ok, time: new Date().toISOString() });
      return true;
    }
    // Changes must be sent as JSON: a plain HTML form on another site can't do that.
    if (req.method === 'POST' && !(req.headers['content-type'] || '').startsWith('application/json')) {
      throw new HttpError(415, 'Requests must be JSON.');
    }
    // a change must come from evalU's own page (a second lock next to the SameSite cookie)
    if (req.method === 'POST' && !sameOrigin(req)) throw new HttpError(403, 'This request did not come from evalU. Open evalU and try again.');
    if (await handleAuthRoute(req, res, route)) return true;

    user = currentUser(req);
    if (!user) throw new HttpError(401, req.signedOutIdle ? IDLE_TEXT() : 'Your session has ended. Please sign in again.');
    const wait = rateLimited(user.id);
    if (wait) throw new HttpError(429, `Too many requests in a short time. Wait ${wait} second${wait > 1 ? 's' : ''}, then try again.`, { 'Retry-After': String(wait) });
    // A temporary password must be replaced before anything else can be done.
    if (user.mustChangePassword && route !== 'POST /api/actions/changePassword') {
      throw new HttpError(403, 'Please choose a new password first.');
    }

    if (route === 'GET /api/data') {
      await automationOnOpen();
      logResultViews(getDb(), user);
      send(res, 200, viewFor(getDb(), user));
      return true;
    }
    if (route === 'GET /api/period-data') {
      const p = getDb().periods.find((x) => x.id === url.searchParams.get('periodId'));
      if (!p) throw new HttpError(404, 'This period does not exist any more.');
      send(res, 200, periodData(getDb(), user, p.id)); // the same rules as the rest of the data: only what this person may see
      return true;
    }
    if (route === 'GET /api/audit/verify') {
      if (user.role !== 'HR') throw new HttpError(403, 'You are not allowed to do this.');
      const r = verifyAudit();
      addAudit(user, 'verifyAudit', r.ok ? `Audit log verified: ${r.checked} entries intact` : `Audit log check FAILED at entry ${r.firstBad.id}`);
      send(res, 200, r);
      return true;
    }
    if (route === 'GET /api/audit') {
      if (user.role !== 'HR') throw new HttpError(403, 'You are not allowed to do this.');
      // that a student answered is recorded, but HR does not see which student, or whom they evaluated
      const students = new Set(getDb().users.filter((u) => u.role === 'ST').map((u) => u.id));
      const entries = readAudit(1000).map((e) => ({ ...e, prev_hash: undefined, ...(e.action === 'submitEvaluation' && students.has(e.user_id) && { user_id: null, user_name: 'A student', detail: '', hash: null }) }));
      send(res, 200, { entries });
      return true;
    }

    const m = url.pathname.match(/^\/api\/actions\/([A-Za-z]+)$/);
    if (req.method === 'POST' && m) {
      let args;
      // files (class lists, earlier records) may be large; every other change is small
      const limit = ['importClassList', 'importPastResults'].includes(m[1]) ? 4 * 1024 * 1024 : undefined;
      try { args = await readJson(req, limit); } catch (e) {
        if (e.code === 'TOO_LARGE') throw new HttpError(413, `This is too large to send at once (more than ${Math.round(e.limit / 1024 / 1024) || 1} MB). Import the file in parts, for example one department at a time.`);
        throw new HttpError(400, 'Invalid request.');
      }
      const result = await runAction(m[1], args, user, req);
      // the stamps of the lists the browser has ("tasks=…,results=…"): unchanged ones are not sent again (QA-04)
      const have = Object.fromEntries(String(req.headers['x-evalu-have'] || '').split(',').map((x) => x.trim().split('=')).filter((x) => x.length === 2));
      send(res, 200, { result, data: viewFor(getDb(), user, have) });
      return true;
    }

    throw new HttpError(404, 'Not found.');
  } catch (e) {
    if (e instanceof HttpError) send(res, e.status, { error: e.message }, e.headers);
    else { logError('server', e); send(res, 500, { error: 'Server error. Please try again.' }); }
    return true;
  }
}
