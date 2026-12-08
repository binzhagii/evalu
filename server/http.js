// Small helpers for reading requests and sending JSON replies.
import zlib from 'node:zlib';

const MAX_BODY = 64 * 1024;

// Sent with every reply (pages and API). The app loads nothing from other sites, so the policy can be strict.
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // only over HTTPS (the real server runs behind a proxy with a certificate)
  ...(process.env.NODE_ENV === 'production' && { 'Strict-Transport-Security': 'max-age=31536000' }),
};

/** Does this request accept gzip? */
export const wantsGzip = (req) => /\bgzip\b/.test(req?.headers?.['accept-encoding'] || '');

export function send(res, status, body, headers = {}) {
  const json = JSON.stringify(body);
  const head = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers };
  // large replies (HR's data) are compressed; it runs off the main thread, so other requests are not held up
  if (json.length > 1024 && wantsGzip(res.req)) {
    zlib.gzip(json, { level: 4 }, (err, zipped) => {
      if (err) { res.writeHead(status, head); res.end(json); return; }
      res.writeHead(status, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      res.end(zipped);
    });
    return;
  }
  res.writeHead(status, head);
  res.end(json);
}

/**
 * Reads a JSON body of at most `limit` bytes. A body that is too large is read to the end (up to 4x the
 * limit) so the caller can still answer with a clear message, then rejected with err.code = 'TOO_LARGE'.
 */
export function readJson(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    const tooLarge = () => Object.assign(new Error('too large'), { code: 'TOO_LARGE', limit });
    req.on('data', (c) => {
      size += c.length;
      if (size > limit * 4) { reject(tooLarge()); req.destroy(); } else if (size <= limit) chunks.push(c);
    });
    req.on('end', () => {
      if (size > limit) { reject(tooLarge()); return; }
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object');
        resolve(v);
      } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    // a damaged cookie value is ignored (treated as not signed in) instead of causing a server error
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip it */ }
  }
  return out;
}

/** Error with an HTTP status, thrown by actions and caught by the API router. */
export class HttpError extends Error {
  constructor(status, message, headers = {}) { super(message); this.status = status; this.headers = headers; }
}
