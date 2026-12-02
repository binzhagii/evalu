// What a new (empty) database starts with.
//  - Demo mode (npm run dev, npm run start:demo): the simulated sample data; every sample account uses demo1234.
//  - The real server (npm start): an empty system with the UB departments and evaluation tools, and one HR account
//    with a one-time password shown in the server window. Nobody can sign in with a password from the README.
import { buildSeed, DEMO_PASSWORD } from '../src/lib/seed.js';
import { storeResults, UB_DEPARTMENTS } from '../src/lib/logic.js';
import { installUbForms, UB_FORM_MARK } from '../src/lib/ubInstall.js';
import { replaceAll, isEmpty, getDb, save } from './db.js';
import { upgradeData } from './upgrade.js';
import { hashPassword, encryptText } from './secrets.js';
import { tempPassword } from './passwords.js';
import { DEMO } from './config.js';
import { backupNow } from './backup.js';

/**
 * An empty system for the real server's first start: only HR accounts stay, the departments are the UB list, and the
 * evaluation forms, questions and weights are kept. Returns how many accounts were removed.
 */
export function clearToStart(db) {
  const removed = db.users.filter((u) => u.role !== 'HR').length;
  db.users = db.users.filter((u) => u.role === 'HR');
  for (const u of db.users) u.dept = null;
  Object.assign(db, { sections: [], periods: [], tasks: [], requests: [], pastResults: [], notifications: [], plans: [], results: [], departments: structuredClone(UB_DEPARTMENTS) });
  db.instruments = db.instruments.filter((i) => (!i.dept || db.departments.some((d) => d.id === i.dept)) && (i.active !== false || i.status));
  if (!db.instruments.some((i) => i.name.includes(UB_FORM_MARK))) installUbForms(db);
  return removed;
}

/** The sample data (demo mode, or HR "Load sample data" in demo mode). */
export async function seedDatabase() {
  const db = buildSeed();
  for (const t of db.tasks) {
    if (typeof t.response?.comment === 'string') t.response.comment = encryptText(t.response.comment);
  }
  // sample accounts share the demo password and don't have to change it
  for (const u of db.users) Object.assign(u, { passwordHash: await hashPassword(DEMO_PASSWORD), active: true, mustChangePassword: false });
  // the sample's closed period keeps its stored results, like a period HR closed
  for (const p of db.periods.filter((x) => x.status === 'closed')) storeResults(db, p);
  replaceAll(db);
  return db;
}

/** The real server's first start: an empty system with one HR account. Returns { username, password }. */
export async function firstStart() {
  const db = buildSeed();
  clearToStart(db);
  const wanted = String(process.env.EVALU_ADMIN || 'hrmc').trim().toLowerCase();
  const username = /^[a-z0-9._-]{3,32}$/.test(wanted) ? wanted : 'hrmc';
  const email = String(process.env.EVALU_ADMIN_EMAIL || `${username}@ubaguio.edu`).trim().toLowerCase();
  const password = tempPassword();
  // the account keeps the id the sample HR had, so the saved rules and policies still name their author
  db.users = [{ id: 'hr', username, email, name: 'HRMC Administrator', role: 'HR', position: 'hr', dept: null, evaluatorGroupIds: [],
    passwordHash: await hashPassword(password), active: true, mustChangePassword: true, tempPassword: encryptText(password) }];
  replaceAll(db);
  return { username, password };
}

let ready = null;
/** Seeds once if the database is empty. Safe to call many times. */
export function ensureSeeded() {
  ready ??= (async () => {
    if (isEmpty()) {
      if (DEMO) {
        await seedDatabase();
        console.log('[evalU] Database created with sample data (demo mode; password for all accounts: demo1234).');
      } else {
        const { username, password } = await firstStart();
        console.log('\n[evalU] New database created for real use.');
        console.log(`[evalU] First HR account:  username ${username}   temporary password ${password}`);
        console.log('[evalU] Sign in with it and choose your own password. This password is shown only now.\n');
      }
    } else {
      // a database from an earlier version: fill in the new fields (keeps all data); a copy is kept first
      const draft = structuredClone(getDb());
      if (upgradeData(draft)) { backupNow('before-upgrade'); save(draft); console.log('[evalU] Database upgraded to the current version.'); }
    }
  })();
  return ready;
}
