// How a tool is described to people: who rates with it, and which classes or people it is for.
import { CLASS_TYPES, deptName, groupName } from './logic.js';

export const raters = (db, i) => (i.group === 'ST' ? 'Students' : groupName(db, i.group));
/** Which classes or people a tool is for, in plain words. */
export function usedFor(db, i) {
  const kind = i.variant ? CLASS_TYPES[i.variant] : i.targetType === 'CI' ? 'Clinical area' : i.group === 'ST' && i.targetType === 'COLLEGE_FACULTY' && !i.dept ? 'Lecture classes' : '';
  return [kind, i.dept && `Only ${deptName(db, i.dept).replace(/\s*\([A-Z]+\)$/, '')}`].filter(Boolean).join(', ') || 'Everyone';
}
