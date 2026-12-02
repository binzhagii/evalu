// Production server: serves the built app (dist/) and the API (server/api.js).
// Run `npm run build` first, then `npm start` (or `npm run start:demo` for the sample data).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi, startAutomation } from './api.js';
import { staticFiles } from './static.js';
import { SECURITY_HEADERS } from './http.js';
import { logError } from './log.js';
import { DEMO } from './config.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PORT = Number(process.env.PORT) || 3000;

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('[evalU] dist/ not found. Run "npm run build" first.');
  process.exit(1);
}
const serveStatic = staticFiles(DIST);

// one failed request must never stop the server for everyone (QA-01)
process.on('unhandledRejection', (e) => logError('unhandled', e));

startAutomation();
http.createServer(async (req, res) => {
  try {
    if (await handleApi(req, res)) return;
    serveStatic(req, res);
  } catch (e) {
    logError('request', e);
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }); res.end('Server error.'); } else res.end();
  }
}).listen(PORT, () => console.log(`[evalU] Running at http://localhost:${PORT}${DEMO ? ' (demo mode: sample data, password demo1234)' : ''}`));
