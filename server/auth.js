// Sign-in: password check, session cookie, failed-attempt limits.
// Users and sessions are stored in the database (server/db.js).
import { randomBytes } from 'node:crypto';
import { isInstitutionalEmail, INSTITUTION_DOMAIN } from '../src/lib/logic.js';
import { DEMO_PASSWORD } from '../src/lib/seed.js';
import { findUserByUsername, findUserByEmail, addAudit, findUserById, createSession, findSession, deleteSession, deleteExpiredSessions, getDb, save } from './db.js';
import { verifyPassword, hashPassword, sha256, encryptText } from './secrets.js';
import { send, readJson, parseCookies } from './http.js';
import { DEMO, TRUST_PROXY } from './config.js';
import { oneAtATime } from './queue.js';
import { tempPassword } from './passwords.js';

const COOKIE = 'evalu_sid';
const SESSION_MS = 8 * 60 * 60 * 1000; // 8 hours
const WINDOW_MS = 15 * 60 * 1000;      // failed attempts are counted per 15 minutes:
const MAX_PER_USER_IP = 5;             //   5 for one username from one address,
const MAX_USERS_PER_IP = 100;          //   100 different usernames from one address (stops guessing many accounts; high,
                                       //   because a whole campus may share one internet address),
const MAX_PER_USER = 50;               //   50 for one username from all addresses (stops guessing from many places)

// The browser only ever holds the random token; the database stores its SHA-256 hash.
function sessionCookie(value, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`;
}

/** SHA-256 of this request's session token ('' if none). */
export function sessionHash(req) {
  const token = parseCookies(req)[COOKIE];
  return token ? sha256(token) : '';
}

/** The signed-in user for this request, or null. */
export function currentUser(req) {
  const hash = sessionHash(req);
  if (!hash) return null;
  const s = findSession(hash);
  if (!s) return null;
  if (s.expires < Date.now()) { deleteSession(s.token_hash); return null; }
  const user = findUserById(s.user_id);
  return user?.active ? user : null;
}

/** The visitor's address. Behind your own proxy (EVALU_TRUST_PROXY=1) it is the last address the proxy added. */
export function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (fwd.length) return fwd.at(-1);
  }
  return req.socket.remoteAddress || '';
}

// failed attempts (memory is fine: it only needs to last 15 minutes)
const fails = new Map(); // key -> { count, first }
function countOf(key) {
  const f = fails.get(key);
  if (!f) return { count: 0, left: 0 };
  const left = f.first + WINDOW_MS - Date.now();
  if (left <= 0) { fails.delete(key); return { count: 0, left: 0 }; }
  return { count: f.count, left };
}
function lockedFor(keys) {
  let wait = 0;
  for (const [key, max] of keys) { const c = countOf(key); if (c.count >= max) wait = Math.max(wait, c.left); }
  return wait;
}
function recordFail(keys, username) {
  for (const [key] of keys) {
    const f = fails.get(key);
    if (!f || f.first + WINDOW_MS < Date.now()) fails.set(key, { count: 1, first: Date.now(), users: new Set([username]) });
    else if (key.startsWith('i|')) { f.users.add(username); f.count = f.users.size; } // per address: different usernames
    else f.count++;
  }
  if (fails.size > 50000) for (const k of [...fails.keys()].slice(0, 10000)) fails.delete(k); // keep memory bounded
}

const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

/** Change one account outside an action (in the same queue as every other change). */
function updateAccount(id, change) {
  return oneAtATime(async () => {
    const draft = structuredClone(getDb());
    const u = draft.users.find((x) => x.id === id);
    if (!u) return;
    await change(u);
    save(draft);
  });
}

/** Handles /api/auth/* routes. Returns true if the route matched. */
export async function handleAuthRoute(req, res, route) {
  if (route === 'POST /api/auth/login') {
    let body;
    try { body = await readJson(req); } catch { send(res, 400, { error: 'Invalid request.' }); return true; }
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) { send(res, 400, { error: 'Enter your UB email (or username) and password.' }); return true; }
    // FR1: sign in with the official institutional email; any other email address is refused
    if (username.includes('@') && !isInstitutionalEmail(username)) {
      send(res, 403, { error: `Only official UB email addresses (…@${INSTITUTION_DOMAIN}) can sign in.` });
      return true;
    }

    const ip = clientIp(req);
    const keys = [[`ui|${ip}|${username}`, MAX_PER_USER_IP], [`i|${ip}`, MAX_USERS_PER_IP], [`u|${username}`, MAX_PER_USER]];
    const wait = lockedFor(keys);
    if (wait) {
      const mins = Math.ceil(wait / 60000);
      send(res, 429, { error: `Too many failed attempts. Try again in ${mins} minute${mins > 1 ? 's' : ''}.` }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
      return true;
    }

    const user = username.includes('@') ? findUserByEmail(username) : findUserByUsername(username);
    // Check a dummy hash when the user doesn't exist, so response time doesn't reveal valid usernames.
    const ok = await verifyPassword(password, user?.password_hash || DUMMY_HASH);
    if (!user || !ok) { recordFail(keys, username); send(res, 401, { error: 'Incorrect email/username or password.' }); return true; }
    if (!user.active) { send(res, 403, { error: 'This account is deactivated. Please contact the HRMC office.' }); return true; }

    if (!DEMO) {
      // QA-23: earlier versions gave imported accounts their username (student ID) as first password, which others
      // can guess. That password no longer works: a new temporary password is made, which HR can show and hand out.
      if (user.must_change_password && password.toLowerCase() === String(user.username).toLowerCase()) {
        await updateAccount(user.id, async (u) => { const pw = tempPassword(); u.passwordHash = await hashPassword(pw); u.tempPassword = encryptText(pw); u.mustChangePassword = true; });
        addAudit({ id: user.id, name: user.name }, 'signInRefused', 'first password (the username) replaced by a temporary password');
        send(res, 403, { error: 'For your safety, your ID no longer works as a first password. Ask the HRMC office for your temporary password.' });
        return true;
      }
      // QA-02: the published sample password must be replaced at once on the real server
      if (password === DEMO_PASSWORD && !user.must_change_password) await updateAccount(user.id, (u) => { u.mustChangePassword = true; });
    }

    for (const [key] of keys.slice(0, 1)) fails.delete(key);
    deleteExpiredSessions();
    const token = randomBytes(32).toString('base64url');
    createSession(sha256(token), user.id, Date.now() + SESSION_MS);
    addAudit({ id: user.id, name: user.name }, 'signIn', '');
    send(res, 200, { user: findUserById(user.id) }, { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) });
    return true;
  }

  if (route === 'GET /api/auth/me') {
    const user = currentUser(req);
    if (!user) send(res, 401, { error: 'Not signed in.' });
    else send(res, 200, { user });
    return true;
  }

  if (route === 'POST /api/auth/logout') {
    const token = parseCookies(req)[COOKIE];
    const who = currentUser(req);
    if (who) addAudit(who, 'signOut', '');
    if (token) deleteSession(sha256(token));
    send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    return true;
  }

  return false;
}
