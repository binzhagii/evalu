// Sign-in: password check, session cookie, a growing wait after wrong tries.
// Users and sessions are stored in the database (server/db.js).
import { randomBytes } from 'node:crypto';
import { isInstitutionalEmail, INSTITUTION_DOMAIN } from '../src/lib/logic.js';
import { DEMO_PASSWORD } from '../src/lib/seed.js';
import { findUserByUsername, findUserByEmail, addAudit, findUserById, createSession, findSession, deleteSession, deleteExpiredSessions, getDb, draftOf, save } from './db.js';
import { verifyPassword, hashPassword, sha256 } from './secrets.js';
import { send, readJson, parseCookies, SECURITY_HEADERS } from './http.js';
import { googleOn, startGoogle, finishGoogle } from './google.js';
import { DEMO, TRUST_PROXY, LIMITS } from './config.js';
import { oneAtATime } from './queue.js';

const COOKIE = 'evalu_sid';
const SESSION_MS = 8 * 60 * 60 * 1000; // 8 hours
const FREE_TRIES = 5;                 // wrong tries without waiting; then 1 s, 2 s, 4 s ... up to 30 s
const MAX_WAIT_S = 30;
const FORGET_MS = 15 * 60 * 1000;     // a quiet quarter of an hour starts over
const MAX_USERS_PER_ADDRESS = 100;    // QA-08: different usernames tried wrongly from one address in 15 minutes
                                      // (guessing many accounts); high, because a campus may share one address

// The browser only ever holds the random token; the database stores its SHA-256 hash.
function sessionCookie(value, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`;
}

// Remembers one Google sign-in attempt for 10 minutes. Lax, not Strict: Google's page sends the browser back here.
const GOOGLE_COOKIE = 'evalu_g';
function googleCookie(value, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${GOOGLE_COOKIE}=${value}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

/** Sends the browser to another address. */
function goTo(res, location, cookies = []) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...(cookies.length && { 'Set-Cookie': [].concat(cookies) }) });
  res.end();
}

/** SHA-256 of this request's session token ('' if none). */
export function sessionHash(req) {
  const token = parseCookies(req)[COOKIE];
  return token ? sha256(token) : '';
}

// When each session was last used (kept in memory: after a restart the count starts again).
const lastSeen = new Map();
export const IDLE_TEXT = () => `You were signed out after ${LIMITS.idleMinutes} minute${LIMITS.idleMinutes === 1 ? '' : 's'} without activity. Please sign in again.`;

/**
 * The signed-in user for this request, or null. A session not used for LIMITS.idleMinutes ends (req.signedOutIdle is
 * then set, for the message). { touch: false } only looks: the browser's "am I still signed in?" check is not activity.
 */
export function currentUser(req, { touch = true } = {}) {
  const hash = sessionHash(req);
  if (!hash) return null;
  const s = findSession(hash);
  if (!s) return null;
  const now = Date.now();
  if (s.expires < now) { endSession(s.token_hash); return null; }
  const seen = lastSeen.get(hash) ?? now;
  if (now - seen > LIMITS.idleMinutes * 60000) { endSession(s.token_hash); req.signedOutIdle = true; return null; }
  if (touch || !lastSeen.has(hash)) lastSeen.set(hash, now);
  if (lastSeen.size > 20000) for (const [k, t] of lastSeen) if (now - t > LIMITS.idleMinutes * 60000) lastSeen.delete(k);
  const user = findUserById(s.user_id);
  return user?.active ? user : null;
}
function endSession(hash) { deleteSession(hash); lastSeen.delete(hash); }
/** For the tests: make a session look unused for this many minutes. */
export function ageSession(req, minutes) { const h = sessionHash(req); if (lastSeen.has(h)) lastSeen.set(h, lastSeen.get(h) - minutes * 60000); }

/** The visitor's address. Behind your own proxy (EVALU_TRUST_PROXY=1) it is the last address the proxy added. */
export function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (fwd.length) return fwd.at(-1);
  }
  return req.socket.remoteAddress || '';
}

// Wrong tries, per computer + username and per username (from any computer). Memory is enough: it lasts 15 minutes.
const fails = new Map(); // key -> { count, last }
/** Seconds to wait after this many wrong tries: none for the first 5, then 1, 2, 4, 8, 16, 30, 30... */
export const waitAfter = (count) => (count < FREE_TRIES ? 0 : Math.min(MAX_WAIT_S, 2 ** (count - FREE_TRIES)));
function waitFor(key, now = Date.now()) {
  const f = fails.get(key);
  if (!f) return 0;
  if (now - f.last > FORGET_MS) { fails.delete(key); return 0; }
  return Math.max(0, f.last + waitAfter(f.count) * 1000 - now);
}
function recordFail(key, now = Date.now()) {
  const f = fails.get(key);
  if (!f || now - f.last > FORGET_MS) fails.set(key, { count: 1, last: now });
  else { f.count++; f.last = now; }
  if (fails.size > 20000) for (const [k, x] of fails) if (now - x.last > FORGET_MS) fails.delete(k);
}
// QA-08: one address trying many different usernames (password guessing across accounts) is stopped for 15 minutes
const spread = new Map(); // address -> { users: Set, first }
function addressBlockedFor(ip, now = Date.now()) {
  const s = spread.get(ip);
  if (!s) return 0;
  const left = s.first + FORGET_MS - now;
  if (left <= 0) { spread.delete(ip); return 0; }
  return s.users.size >= MAX_USERS_PER_ADDRESS ? left : 0;
}
function recordSpread(ip, username, now = Date.now()) {
  const s = spread.get(ip);
  if (!s || s.first + FORGET_MS < now) spread.set(ip, { users: new Set([username]), first: now });
  else s.users.add(username);
  if (spread.size > 20000) for (const [k, x] of spread) if (x.first + FORGET_MS < now) spread.delete(k);
}

const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

/** Change one account outside an action (in the same queue as every other change). */
function updateAccount(id, change) {
  return oneAtATime(async () => {
    const draft = draftOf(getDb());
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
    const blocked = addressBlockedFor(ip);
    if (blocked) {
      const mins = Math.ceil(blocked / 60000);
      send(res, 429, { error: `Too many wrong sign-ins from this network. Try again in ${mins} minute${mins > 1 ? 's' : ''}.`, wait: Math.ceil(blocked / 1000) }, { 'Retry-After': String(Math.ceil(blocked / 1000)) });
      return true;
    }
    const keys = [`${ip}|${username}`, `*|${username}`];
    const wait = Math.max(...keys.map((k) => waitFor(k)));
    if (wait) {
      const s = Math.ceil(wait / 1000);
      send(res, 429, { error: `Too many wrong tries. Wait ${s} second${s > 1 ? 's' : ''}, then try again.`, wait: s }, { 'Retry-After': String(s) });
      return true;
    }

    const user = username.includes('@') ? findUserByEmail(username) : findUserByUsername(username);
    // The answer says whether the account exists (clearer for students and staff; usernames are IDs, not secrets).
    // Both kinds of mistake still count as wrong tries, so the waits after 5 of them stay the same.
    const ok = await verifyPassword(password, user?.password_hash || DUMMY_HASH);
    if (!user || !ok) {
      for (const k of keys) recordFail(k);
      recordSpread(ip, username);
      const next = waitAfter(fails.get(keys[0]).count);
      const why = user ? 'Incorrect password.' : 'No account uses this email or username. Check it, or ask the HRMC office.';
      send(res, 401, { error: `${why}${next ? ` Wait ${next} second${next > 1 ? 's' : ''} before the next try.` : ''}`, wait: next });
      return true;
    }
    if (!user.active) { send(res, 403, { error: 'This account is deactivated. Please contact the HRMC office.' }); return true; }

    // QA-02: on the real server (not demo mode) the published sample password must be replaced at once
    if (!DEMO && password === DEMO_PASSWORD && !user.must_change_password) await updateAccount(user.id, (u) => { u.mustChangePassword = true; });

    for (const k of keys) fails.delete(k);
    deleteExpiredSessions();
    const token = randomBytes(32).toString('base64url');
    createSession(sha256(token), user.id, Date.now() + SESSION_MS);
    lastSeen.set(sha256(token), Date.now()); // the idle time counts from the sign-in
    addAudit({ id: user.id, name: user.name }, 'signIn', '');
    send(res, 200, { user: findUserById(user.id), idleMinutes: LIMITS.idleMinutes }, { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) });
    return true;
  }

  // Which ways to sign in this server offers (the sign-in screen asks before showing the Google button).
  if (route === 'GET /api/auth/options') { send(res, 200, { google: googleOn() }); return true; }

  // "Sign in with your UB account" (server/google.js): off to Google, then back here with a one-time code.
  if (route === 'GET /api/auth/google') {
    if (!googleOn()) { goTo(res, '/?signin=off'); return true; }
    const { remember, location } = startGoogle(req);
    goTo(res, location, googleCookie(remember, 600));
    return true;
  }
  if (route === 'GET /api/auth/google/callback') {
    const q = new URL(req.url, 'http://localhost').searchParams;
    const done = (why, cookie) => goTo(res, why ? `/?signin=${why}` : '/', [googleCookie('', 0), ...(cookie ? [cookie] : [])]);
    if (!googleOn()) { done('off'); return true; }
    if (q.get('error')) { done('cancelled'); return true; } // the person pressed Cancel on Google's page
    const ip = clientIp(req);
    if (addressBlockedFor(ip)) { done('busy'); return true; }
    const r = await finishGoogle(req, { code: q.get('code'), state: q.get('state'), remembered: parseCookies(req)[GOOGLE_COOKIE] });
    if (r.fail) { done(r.fail); return true; }
    const user = findUserByEmail(r.email);
    if (!user) { recordSpread(ip, r.email); done('noaccount'); return true; }
    if (!user.active) { done('inactive'); return true; }
    // First sign-in with Google: no temporary password to replace. The first password (the ID) stops working,
    // since anyone who knows the ID could use it; HR's "Reset password" gives a new one if it is ever needed.
    if (user.must_change_password) {
      const unusable = await hashPassword(randomBytes(32).toString('hex'));
      await updateAccount(user.id, (u) => { if (u.mustChangePassword) Object.assign(u, { mustChangePassword: false, tempPassword: null, passwordHash: unusable }); });
    }
    deleteExpiredSessions();
    const token = randomBytes(32).toString('base64url');
    createSession(sha256(token), user.id, Date.now() + SESSION_MS);
    lastSeen.set(sha256(token), Date.now()); // the idle time counts from the sign-in
    addAudit({ id: user.id, name: user.name }, 'signIn', 'With the UB Google account');
    done('', sessionCookie(token, SESSION_MS / 1000));
    return true;
  }

  if (route === 'GET /api/auth/me') {
    // the browser's check while nobody uses the page (X-Evalu-Check: idle) does not count as activity
    const user = currentUser(req, { touch: req.headers['x-evalu-check'] !== 'idle' });
    if (!user) send(res, 401, { error: req.signedOutIdle ? IDLE_TEXT() : 'Not signed in.' });
    else send(res, 200, { user, idleMinutes: LIMITS.idleMinutes });
    return true;
  }

  if (route === 'POST /api/auth/logout') {
    const token = parseCookies(req)[COOKIE];
    const who = currentUser(req);
    if (who) addAudit(who, 'signOut', '');
    if (token) endSession(sha256(token));
    send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    return true;
  }

  return false;
}
