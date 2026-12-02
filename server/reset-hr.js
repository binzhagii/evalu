// For whoever runs the server: give an HR account a new temporary password when nobody in HR can sign in
// (for example the only HR account forgot its password). Run it on the server, in the evalU folder:
//   npm run reset-hr -- hrmc          (the HR username or UB email)
// It prints a temporary password; the person must choose their own at the next sign-in. Stop evalU first.
import { getDb, save, addAudit } from './db.js';
import { hashPassword, encryptText } from './secrets.js';
import { tempPassword } from './passwords.js';

const who = String(process.argv[2] || '').trim().toLowerCase();
const db = structuredClone(getDb());
const hr = db.users.filter((u) => u.role === 'HR');
const u = hr.find((x) => x.username.toLowerCase() === who || x.email?.toLowerCase() === who);
if (!u) {
  console.log(`Usage: npm run reset-hr -- <HR username or email>\nHR accounts: ${hr.map((x) => `${x.username}${x.active ? '' : ' (deactivated)'}`).join(', ') || 'none'}`);
  process.exit(1);
}
const pw = tempPassword();
Object.assign(u, { passwordHash: await hashPassword(pw), tempPassword: encryptText(pw), mustChangePassword: true, active: true });
save(db);
addAudit(null, 'resetPassword', `HR password of ${u.name} reset on the server (reset-hr)`);
console.log(`${u.name} (${u.username}): temporary password ${pw}\nSign in with it and choose your own password.`);
