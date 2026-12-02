// A class QR code opens evalU with ?evaluate=<class>. It is remembered until the student has signed in.
// (Kept apart from the QR page, so a student's download doesn't include the QR code maker.)
export const QR_KEY = 'evalu-open-class';

/** After sign-in, the class a student scanned (if any): read once, then forgotten. */
export function takeScannedClass() {
  try { const id = sessionStorage.getItem(QR_KEY); sessionStorage.removeItem(QR_KEY); return id; } catch { return null; }
}
