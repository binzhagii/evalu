// "Sign in with your UB account": UB's email runs on Google Workspace, so Google confirms who the person is.
// It only signs in to an account HR already made (class-list import or People & sign-in); it never makes one,
// like Blackboard's university sign-in, where the accounts come from the school's records.
//
// Settings (the button appears only when the first two are set):
//   EVALU_GOOGLE_CLIENT_ID      from Google Cloud Console > APIs & Services > Credentials > OAuth client ID (Web application)
//   EVALU_GOOGLE_CLIENT_SECRET  the secret shown with it
//   EVALU_APP_URL               the address people open evalU at, e.g. https://evalu.ubaguio.edu
//                               Google must list <EVALU_APP_URL>/api/auth/google/callback as an "Authorized redirect URI".
//                               Not set: the address of the request is used (fine for http://localhost:8080 while testing).
import { randomBytes, createHash } from 'node:crypto';
import { TRUST_PROXY } from './config.js';

const CLIENT_ID = process.env.EVALU_GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.EVALU_GOOGLE_CLIENT_SECRET || '';
// the tests point these at a pretend Google on this computer
const AUTH_URL = process.env.EVALU_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.EVALU_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
// UB's Google Workspace domains: ubaguio.edu (staff) and s.ubaguio.edu (students)
const UB_DOMAIN = /(^|\.)ubaguio\.edu$/i;

export const googleOn = () => !!(CLIENT_ID && CLIENT_SECRET);

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** The address Google sends the person back to. */
export function callbackUrl(req) {
  const base = process.env.EVALU_APP_URL
    || `${TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
  return `${base.replace(/\/+$/, '')}/api/auth/google/callback`;
}

/** A new sign-in attempt: what to remember in a short cookie, and where to send the browser. */
export function startGoogle(req) {
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: callbackUrl(req), response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
    prompt: 'select_account', // a shared computer: always ask which account
    hd: '*',                  // offer only school or company accounts, not personal Gmail
  });
  return { remember: `${state}.${nonce}.${verifier}`, location: `${AUTH_URL}?${q}` };
}

/**
 * Google sent the browser back with a one-time code: trade it for the person's details and check them.
 * Returns { email } or { fail: 'expired' | 'failed' | 'notub' }.
 */
export async function finishGoogle(req, { code, state, remembered }) {
  const [wantState, nonce, verifier] = String(remembered || '').split('.');
  if (!wantState || !code || state !== wantState) return { fail: 'expired' };
  let claims;
  try {
    const r = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: callbackUrl(req), grant_type: 'authorization_code', code_verifier: verifier }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { fail: 'failed' };
    const { id_token: idToken } = await r.json();
    // The token came straight from Google over HTTPS, so its signature need not be checked again (OpenID Connect 3.1.3.7).
    claims = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
  } catch { return { fail: 'failed' }; }
  const now = Date.now() / 1000;
  if (!ISSUERS.has(claims.iss) || claims.aud !== CLIENT_ID || !(claims.exp > now - 300) || claims.nonce !== nonce) return { fail: 'failed' };
  const email = String(claims.email || '').toLowerCase();
  // hd: the account is managed by UB's Google Workspace (an email alone could be a personal Google account)
  if (claims.email_verified !== true || !UB_DOMAIN.test(String(claims.hd || '')) || !UB_DOMAIN.test(email.split('@')[1] || '')) return { fail: 'notub' };
  return { email };
}
