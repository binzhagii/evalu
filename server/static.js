// Serves the built app (dist/): any address that is not a file gets index.html (the app decides what to show).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SECURITY_HEADERS, wantsGzip } from './http.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };
const TEXT = new Set(['.html', '.js', '.css', '.svg', '.json']);

/** A request handler for the files in `dist`. */
export function staticFiles(dist) {
  const root = path.resolve(dist);
  const assets = path.join(root, 'assets') + path.sep;
  const zipped = new Map(); // compressed copies of the text files, made once: file -> { mtime, data }
  const gzipped = (file) => {
    const mtime = fs.statSync(file).mtimeMs;
    const hit = zipped.get(file);
    if (hit && hit.mtime === mtime) return hit.data;
    const data = zlib.gzipSync(fs.readFileSync(file), { level: 9 });
    zipped.set(file, { mtime, data });
    return data;
  };

  return function serveStatic(req, res) {
    let urlPath;
    // QA-01: an address with a broken %-code is answered with 400; it must never stop the server
    try { urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }); res.end('Bad address.'); return;
    }
    let file = path.normalize(path.join(root, urlPath));
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403, SECURITY_HEADERS); res.end(); return; } // block ../ paths
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    const ext = path.extname(file);
    const head = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      // QA-14: built files have a content hash in their name, so browsers may keep them a year; the page is checked each time
      'Cache-Control': file.startsWith(assets) ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...SECURITY_HEADERS,
    };
    if (TEXT.has(ext) && wantsGzip(req)) {
      res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      res.end(gzipped(file));
      return;
    }
    res.writeHead(200, head);
    fs.createReadStream(file).pipe(res);
  };
}
