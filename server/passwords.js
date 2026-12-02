// Temporary passwords and the rules for passwords people choose.
import { randomInt } from 'node:crypto';

/** A readable temporary password (no 0/O or 1/l/I to mix up). */
export function tempPassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 10 }, () => abc[randomInt(abc.length)]).join('');
}

/** Why this password is not allowed, or '' when it is fine (the rule as built: 8+ characters, a letter and a number,
 *  not containing the username). `u` = the account ({ username }). */
export function passwordProblem(pw, u = {}) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Your new password must be at least 8 characters.';
  if (pw.length > 200) return 'Your new password is too long.';
  if (pw.toLowerCase().includes(String(u.username || '').toLowerCase()) && u.username) return 'Your new password must not contain your username.';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use at least one letter and one number.';
  return '';
}
