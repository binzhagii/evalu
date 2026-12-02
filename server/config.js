import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where the database and secret key are kept. Tests point this at a temp folder.
export const DATA_DIR = process.env.EVALU_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

// Demo mode: an empty database is filled with the sample data (every sample account uses demo1234),
// and HR can bring the sample data back. On for `npm run dev` and `npm run start:demo`;
// off for `npm start`, the real server. Off means: no known passwords, no "Load sample data".
export const DEMO = process.env.EVALU_DEMO === '1' || process.argv.includes('--demo');

// Behind a reverse proxy (Nginx, Caddy) every request comes from the proxy's address. Set EVALU_TRUST_PROXY=1
// only then, so the sign-in limits use the visitor's address from X-Forwarded-For.
export const TRUST_PROXY = process.env.EVALU_TRUST_PROXY === '1';

// Automatic copies of the database and the key. Point this at another disk when you can.
export const BACKUP_DIR = process.env.EVALU_BACKUP_DIR || path.join(DATA_DIR, 'backups');
export const LOG_DIR = process.env.EVALU_LOG_DIR || path.join(DATA_DIR, 'logs');
