/**
 * One CSV cell, quoted. A cell that starts with = + - @ (or a tab or line break) would run as a formula when the file
 * is opened in Excel, so it gets a leading apostrophe: Excel then shows it as plain text (QA-10).
 */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
