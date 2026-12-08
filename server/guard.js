// Two checks on every API request, besides the sign-in and the role checks:
// - a rate limit: an account may send LIMITS.requestsPerMinute requests a minute (per account, not per address:
//   a whole computer lab or the campus Wi-Fi may reach the server through one address);
// - the origin: a change (POST) is accepted only when the browser says it comes from evalU's own page.
import { LIMITS, TRUST_PROXY, EXTRA_ORIGINS } from './config.js';

const windows = new Map(); // account id -> { start, count } of the current minute

/** Counts one request of this account. Returns 0 when it may go on, else the seconds to wait. */
export function rateLimited(userId, now = Date.now()) {
  let w = windows.get(userId);
  if (!w || now - w.start >= 60000) { w = { start: now, count: 0 }; windows.set(userId, w); }
  w.count++;
  if (windows.size > 20000) for (const [k, x] of windows) if (now - x.start >= 60000) windows.delete(k);
  return w.count > LIMITS.requestsPerMinute ? Math.max(1, Math.ceil((w.start + 60000 - now) / 1000)) : 0;
}
/** For the tests: start every account's minute again. */
export const resetRateLimits = () => windows.clear();

const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch { return null; } };

/**
 * Is this request from evalU's own page? Browsers send Origin with every POST; it must name the server itself (or an
 * address in EVALU_ORIGIN). Without Origin, Sec-Fetch-Site must not say another site. A request with neither is not
 * from a browser, so it can't carry someone else's sign-in cookie, and is let through.
 */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    const host = hostOf(origin);
    if (!host) return false; // "null": a sandboxed page or a file
    const own = new Set([(req.headers.host || '').toLowerCase(), ...EXTRA_ORIGINS.map(hostOf)]);
    if (TRUST_PROXY && req.headers['x-forwarded-host']) own.add(String(req.headers['x-forwarded-host']).split(',')[0].trim().toLowerCase());
    return own.has(host);
  }
  const site = req.headers['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none';
}
