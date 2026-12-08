// Reading the files HR imports: class lists (Registrar / ARC) and staff lists.
import {
  CLASS_TYPES, POSITIONS, ROLES, currentTerm, exemptPattern, exemptWords, replaceTeacher, saysExempt, userById, isEvaluatee, isExemptSection, isInstitutionalEmail, isNursingDept, isTeacher, periodName, uid,
} from '../src/lib/logic.js';

/**
 * A CSV file as rows of cells. Reads quoted cells ("Dela Cruz, Juan"), and commas, semicolons or tabs between cells
 * (whichever the first line uses most).
 */
export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const first = src.split(/\r?\n/).find((l) => l.trim()) || '';
  const bare = first.replace(/"[^"]*"/g, '');
  const count = (ch) => bare.split(ch).length - 1;
  const sep = [',', '\t', ';'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let cell = '', cells = [], quoted = false, line = 1, start = 1;
  const endCell = () => { cells.push(cell.trim()); cell = ''; };
  const endRow = () => { endCell(); if (cells.some((c) => c)) rows.push({ line: start, cells }); cells = []; start = line; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false;
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"' && !cell.trim()) { cell = ''; quoted = true; } else if (ch === sep) endCell();
    else if (ch === '\n') { line++; endRow(); } else if (ch !== '\r') cell += ch;
  }
  endRow();
  return rows;
}

const COLUMNS = {
  section: /^(section|class|block)( code| name)?$/, subjectCode: /^(subject|course) (code|no\.?|number)$/, subject: /^(subject|course)( name| title| description)?$/,
  teacherName: /^(teacher|instructor|professor|faculty)('?s)? name$/, teacher: /^(teacher|instructor|professor|faculty)('?s)?( ub)?( email| username| id)?$/,
  studentId: /^(student|id)( id)?( no\.?| number)$|^student id$/, studentName: /^(student('?s)? )?name$/, studentLogin: /^student('?s)?( ub)?( email)?$/,
  type: /^(class |section )?type( of class)?$/, studentDept: /^student('?s)? (department|school|dept\.?|college)$/,
};
/** What each column is called on the Check file result, and why HR needs it. */
export const CLASS_FIELDS = {
  section: { label: 'Section code', needed: true }, subjectCode: { label: 'Subject code' }, subject: { label: 'Subject', needed: true },
  teacherName: { label: 'Teacher name', why: 'needed only for teachers who have no account yet' }, teacher: { label: 'Teacher email', needed: true, why: 'tells evalU who is evaluated' },
  studentId: { label: 'Student ID', why: 'needed only for students who have no account yet' }, studentName: { label: 'Student name', why: 'needed only for students who have no account yet' },
  studentLogin: { label: 'Student UB email', why: 'tells evalU who answers the evaluation' }, type: { label: 'Type of class' }, studentDept: { label: 'Student department' },
};
const FIXED_ORDER = { 7: ['section', 'subject', 'teacherName', 'teacher', 'studentId', 'studentName', 'studentLogin'], 6: ['section', 'subject', 'teacher', 'studentId', 'studentName', 'studentLogin'], 4: ['section', 'subject', 'teacher', 'studentLogin'] };
const fixedFor = (n) => FIXED_ORDER[n >= 7 ? 7 : n === 6 ? 6 : 4];
// ---------- which column is which ----------
// Registrar files name their columns in many ways ("Student No.", "Learner ID", "Offering Code", "Faculty Work Email"…).
// A title is read by the meaning of its words; when the words leave it open ("Instructor", "Learner"), the values decide
// (emails, ID numbers or names). HR sees how every column was read and can change it; that choice is kept for files with
// the same column titles. A title evalU can't place is never guessed: it is "not used", and a needed column that is not
// found stops the check.
const FIELD_ORDER = ['section', 'subjectCode', 'subject', 'teacherName', 'teacher', 'studentId', 'studentName', 'studentLogin', 'type', 'studentDept'];
const CANON = Object.fromEntries(FIELD_ORDER.map((f, i) => [f, i])); // the order of the rows evalU builds itself (wide and grouped files)
const wordsOf = (title) => String(title || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const set = (s) => new Set(s.split(' '));
const W = {
  student: set('student students learner learners pupil pupils enrollee enrollees trainee trainees evaluatee'),
  teacher: set('teacher teachers instructor instructors professor professors prof faculty adviser advisor lecturer evaluator'),
  section: set('section sections class block offering sec'),
  subject: set('subject subjects course courses descriptive'),
  email: set('email emails mail login account username contact'),
  name: set('name names fullname'),
  id: set('id ids number no num'),
  code: set('code no number num'),
  count: set('count total enrolled size'),
  dept: set('department dept school college'),
  type: set('type'),
};
const isEmail = (v) => /@/.test(v), isUsername = (v) => /^[a-z0-9._-]{3,32}$/i.test(v) && !/\s/.test(v);
const shareOf = (values, test) => { const f = values.filter(Boolean); return f.length ? f.filter(test).length / f.length : 0; };

/** What one column holds, from its title and (when the title leaves it open) its values. null = not used. */
function fieldOf(title, values) {
  const w = wordsOf(title), has = (k) => w.some((x) => W[k].has(x)), filled = values.filter(Boolean);
  if (!w.length) return null;
  const counts = filled.length > 0 && filled.every((v) => /^\d{1,3}$/.test(v)); // "Enrolled learners: 3"
  if (has('type') && (has('section') || w.length <= 3)) return 'type';
  if (has('dept') && has('student')) return 'studentDept';
  const student = has('student') && !has('teacher') ? true : has('teacher') && !has('student') ? false : null;
  // "Evaluatee / Student" and "Evaluator / Teacher": the plain word (student, teacher) says which side it is
  const side = student ?? (w.some((x) => ['student', 'students', 'learner', 'learners'].includes(x)) ? true : w.some((x) => ['teacher', 'teachers', 'instructor', 'faculty', 'professor'].includes(x)) ? false : null);
  if (side === true) {
    if (has('count') && counts) return null;
    if (has('email')) return 'studentLogin';
    if (has('name')) return 'studentName';
    if (has('id')) return counts && !w.includes('id') && !w.includes('ids') ? null : 'studentId';
    if (counts) return null;
    if (shareOf(filled, isEmail) >= 0.5) return 'studentLogin';
    if (shareOf(filled, (v) => /^\d{4,}$/.test(v)) >= 0.5) return 'studentId';
    if (shareOf(filled, (v) => isUsername(v) && /[0-9_.]/.test(v)) >= 0.5) return 'studentLogin'; // usernames such as st_b01
    return 'studentName';
  }
  if (side === false) {
    if (has('email')) return 'teacher';
    if (has('name')) return 'teacherName';
    if (shareOf(filled, (v) => isEmail(v) || isUsername(v)) >= 0.5) return 'teacher';
    return 'teacherName';
  }
  if (has('section')) return 'section';
  if (has('subject')) return has('code') ? 'subjectCode' : 'subject';
  if (w.join(' ') === 'descriptive title') return 'subject';
  // no person word: "Institutional Email", "Name", "ID Number"
  if (has('email')) return shareOf(filled, (v) => /@s\./i.test(v)) >= 0.5 ? 'studentLogin' : shareOf(filled, isEmail) >= 0.5 ? 'teacher' : null;
  if (has('name') && !has('code')) return 'studentName';
  if (has('id') && w.some((x) => x === 'id' || x === 'ids') || /^(id|student) (no|number)$/.test(w.join(' '))) return 'studentId';
  return null;
}

/** Column titles in a form that stays the same when only spacing or capitals change: the key of a saved choice. */
export const fileSignature = (titles) => titles.map((t) => wordsOf(t).join(' ')).join('|');

/**
 * Reads the layout and the columns of a class list.
 *  - rows: one row per student and class (the usual list)
 *  - grouped: one row per class, the students listed in one cell ("20260001|20260002")
 *  - wide: one row per student, a group of columns per class ("IT_DBMS1_A_Course", "IT_DBMS1_A_Instructor"…)
 * mapping: HR's choice for some columns ({ index: field or '' }), or a choice saved for this file's titles (profile).
 * Returns { layout, rows: [{ line, cells }], at(cells) → field indexes, columns, missing, titled, stop, notes, mapping, custom }.
 */
function readClassFile(rows, { mapping = null, profile = null } = {}) {
  const first = rows[0]?.cells || [];
  // a first row with an email in it and none of the usual titles is data, as before (a name like "Teacher One" is not a title)
  const known = first.some((c) => Object.values(COLUMNS).some((re) => re.test(c.toLowerCase().replace(/\s+/g, ' ').trim())));
  if (!known && first.some((c) => c.includes('@'))) {
    // no column titles: read in the order of the example file (as before)
    const n = rows.reduce((m, r) => Math.max(m, r.cells.length), 0), order = fixedFor(n); // (no Math.max(...rows): a file can have 100,000 rows)
    const columns = Array.from({ length: n }, (_, i) => ({ title: `Column ${i + 1}`, field: order[i] || null }));
    const by = Object.fromEntries(Object.entries(FIXED_ORDER).map(([k, list]) => [k, Object.fromEntries(list.map((f, i) => [f, i]))]));
    return { layout: 'rows', at: (cells) => (cells.length >= 7 ? by[7] : cells.length === 6 ? by[6] : by[4]), rows, columns, missing: [], titled: false, stop: false, notes: [], mapping: null, custom: false };
  }
  const data = rows.slice(1), notes = [];
  const valuesOf = (i) => data.slice(0, 200).map((r) => (r.cells[i] || '').trim());

  // one row per student, a group of columns per class: the same column names after a class code
  const vocab = new Set(Object.values(W).flatMap((s) => [...s]).concat(['title', 'description', 'ub', 'work', 'full']));
  const split = first.map((title) => {
    const parts = String(title).split(/[_\s]+/).filter(Boolean);
    let k = parts.length;
    while (k > 0 && vocab.has(parts[k - 1].toLowerCase())) k--;
    // "student ID" is all known words (no class code in front); "IT_DBMS1_A_Course" has the code IT_DBMS1_A
    return k < parts.length && k > 0 ? { prefix: parts.slice(0, k).join('_'), suffix: parts.slice(k).join(' ') } : null;
  });
  const prefixes = new Map();
  split.forEach((s, i) => { if (s && fieldOf(s.suffix, valuesOf(i))) (prefixes.get(s.prefix) || prefixes.set(s.prefix, []).get(s.prefix)).push(i); });
  const groups = [...prefixes.entries()].filter(([, cols]) => cols.length >= 2);
  if (groups.length >= 2 && groups.every(([, cols]) => cols.length >= 2)) {
    const inGroup = new Set(groups.flatMap(([, cols]) => cols));
    const base = {}; // columns for every class (the student's own ID, name, email)
    first.forEach((t, i) => { if (!inGroup.has(i)) { const f = fieldOf(t, valuesOf(i)); if (f && !(f in base)) base[f] = i; } });
    const classes = groups.map(([prefix, cols]) => {
      const at = {};
      for (const i of cols) { const f = fieldOf(split[i].suffix, valuesOf(i)); if (f && !(f in at)) at[f] = i; }
      return { prefix, code: prefix.replace(/_/g, '-'), at };
    });
    const out = [];
    for (const { line, cells } of data) {
      for (const c of classes) {
        if (Object.values(c.at).every((i) => !(cells[i] || '').trim())) continue; // this student is not in that class
        const v = (f) => (c.at[f] != null ? cells[c.at[f]] : base[f] != null ? cells[base[f]] : '') || '';
        const row = FIELD_ORDER.map((f) => (f === 'section' ? (c.at.section != null ? v('section') : c.code) : v(f)));
        out.push({ line, cells: row });
      }
    }
    const columns = first.map((title, i) => {
      const g = classes.find((c) => Object.values(c.at).includes(i));
      const f = g ? Object.keys(g.at).find((k) => g.at[k] === i) : Object.keys(base).find((k) => base[k] === i);
      return { title, field: f || null, group: g?.code || null };
    });
    notes.push(`One row per student, with a group of columns for each class: ${classes.length} classes (${classes.map((c) => c.code).join(', ')}). Each student is put in the classes whose columns are filled in.`);
    if (classes.some((c) => c.at.section == null)) notes.push(`The section codes come from the column titles, with _ read as - (for example ${classes[0].prefix} → ${classes[0].code}).`);
    const found = new Set([...Object.keys(base), ...classes.flatMap((c) => Object.keys(c.at)), 'section']);
    return finish({ layout: 'wide', rows: out, at: () => CANON, columns, found, notes, mapping: null, custom: false });
  }

  // one column per field: from the titles, then HR's choices (or the ones saved for these titles)
  const auto = first.map((title, i) => {
    const h = String(title).toLowerCase().replace(/\s+/g, ' ').trim();
    const old = Object.keys(COLUMNS).find((k) => COLUMNS[k].test(h));
    if (!old) return fieldOf(title, valuesOf(i));
    // the titles evalU always read keep their meaning, except a bare "Teacher" or "Student" column that holds names
    const values = valuesOf(i);
    if (old === 'teacher' && !/(email|username|id)/.test(h) && shareOf(values, (v) => /\s/.test(v) && !isEmail(v)) >= 0.5) return 'teacherName';
    if (old === 'studentLogin' && !/email/.test(h) && shareOf(values, (v) => !isEmail(v) && !/[0-9_.]/.test(v)) >= 0.5) return 'studentName';
    return old;
  });
  const chosen = mapping || profile?.mapping || null;
  const fields = auto.map((f, i) => (chosen && Object.hasOwn(chosen, i) ? chosen[i] || null : f));
  const custom = !!chosen && fields.some((f, i) => f !== auto[i]);
  if (!mapping && profile && custom) notes.push(`Using the column choices saved for this kind of file${profile.by ? ` by ${profile.by}` : ''}${profile.at ? ` on ${new Date(profile.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}` : ''}.`);
  // a field read from two columns: HR's choice wins, then the first column
  const at = {}, twice = new Set();
  const order = fields.map((f, i) => i).sort((a, b) => Number(fields[b] !== auto[b]) - Number(fields[a] !== auto[a]) || a - b);
  for (const i of order) { const f = fields[i]; if (!f) continue; if (f in at) twice.add(i); else at[f] = i; }
  const columns = first.map((title, i) => ({ title, field: twice.has(i) ? null : fields[i], ...(twice.has(i) && { alsoLike: fields[i] }), ...(fields[i] !== auto[i] && { changed: true }) }));
  if (twice.size) notes.push(`${[...twice].map((i) => `"${first[i]}"`).join(', ')} also look${twice.size === 1 ? 's' : ''} like a column that is already read, so ${twice.size === 1 ? 'it is' : 'they are'} not used. Change it below if needed.`);

  // one row per class, the students listed in one cell
  const listSep = /\s*[|;]\s*/;
  const lists = Object.entries(at).filter(([f, i]) => ['studentId', 'studentName', 'studentLogin'].includes(f) && shareOf(valuesOf(i), (v) => listSep.test(v)) >= 0.5).map(([, i]) => i);
  let out = data, layout = 'rows', problems = [];
  if (lists.length) {
    layout = 'grouped';
    out = [];
    for (const { line, cells } of data) {
      const parts = lists.map((i) => (cells[i] || '').split(listSep).map((x) => x.trim()).filter(Boolean));
      const n = Math.max(...parts.map((p) => p.length));
      if (parts.some((p) => p.length !== n)) { problems.push({ line, field: 'studentLogin', text: 'the lists of students in this row are not the same length (IDs, names and emails must match one to one).' }); continue; }
      for (let k = 0; k < n; k++) { const c = [...cells]; lists.forEach((i, j) => { c[i] = parts[j][k]; }); out.push({ line, cells: c }); }
    }
    notes.push(`One row per class, with the students listed in one cell (separated by | or ;): ${data.length} classes, ${out.length} student rows.`);
  }
  return finish({ layout, rows: out, at: () => at, columns, found: new Set(Object.keys(at)), notes, mapping: Object.fromEntries(fields.map((f, i) => [i, f || ''])), custom, auto, problems });
}
/** The needed columns that were not found: a section, a subject, and the teacher's email or name. */
function finish(r) {
  const missing = ['section', 'subject', 'teacher'].filter((k) => !(r.found.has(k) || (k === 'teacher' && r.found.has('teacherName'))));
  if (r.found.has('teacherName') && !r.found.has('teacher')) r.notes.push('The file has teacher names but no teacher emails: each name is matched to the one teacher account with exactly that name.');
  if (r.found.has('studentLogin') && !r.found.has('studentId')) r.notes.push('There is no student ID column: a new student\'s ID (their username and first password) is taken from their UB email, the part before the @.');
  return { ...r, titled: true, missing, stop: missing.length > 0 };
}
/**
 * The same problem on many rows, once: "Rows 2-13 (12 rows): ..." with the values it was about.
 * list: [{ line, field, text, value }] where text has {v} for the value.
 */
export function groupProblems(list) {
  const groups = new Map();
  for (const e of list) {
    const k = `${e.field}|${e.text}`, g = groups.get(k) || { field: e.field, text: e.text, lines: [], values: [] };
    g.lines.push(e.line);
    if (e.value != null && !g.values.includes(e.value)) g.values.push(e.value);
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.lines.length - a.lines.length).map((g) => ({ field: g.field, count: g.lines.length, rows: rowRanges(g.lines),
    text: g.text.replace('{v}', g.values.length ? `${g.values.slice(0, 3).map((v) => `"${v}"`).join(', ')}${g.values.length > 3 ? ` and ${g.values.length - 3} more` : ''}` : '') }));
}
/** [2,3,4,7,9,10] → "2-4, 7, 9-10" */
function rowRanges(lines) {
  const xs = [...new Set(lines)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < xs.length; i++) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    out.push(j > i ? `${xs[i]}–${xs[j]}` : `${xs[i]}`);
    i = j;
  }
  return out.length > 12 ? `${out.slice(0, 12).join(', ')} …` : out.join(', ');
}
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "Lab", "Laboratory class", "Lecture", "clin-pt"… → the class type ('' = lecture), or null when it is not one. */
export function readClassType(v) {
  const s = plain(v);
  if (!s || /^lec(ture)?/.test(s)) return '';
  const key = Object.keys(CLASS_TYPES).find((k) => k && (plain(k) === s || plain(CLASS_TYPES[k]) === s));
  if (key) return key;
  if (/skill/.test(s)) return 'skills';
  if (/^lab/.test(s)) return 'lab';
  if (/clin/.test(s)) return /dent/.test(s) ? 'clin-dent' : /physical|\bpt\b/.test(s) ? 'clin-pt' : /med/.test(s) ? 'clin-mt' : null;
  return null;
}
const USERNAME = /^[a-z0-9._-]{3,32}$/;
const byLogin = (db, v) => { const k = String(v || '').trim().toLowerCase(); return k ? db.users.find((u) => u.username.toLowerCase() === k || u.email?.toLowerCase() === k) : undefined; };
const findDept = (db, v) => { const s = plain(v); return s ? db.departments.find((d) => plain(d.id) === s || plain(d.name) === s || (d.name.match(/\(([^)]+)\)/)?.[1] || '').toLowerCase() === s) : undefined; };

/**
 * A class list into `db` (a copy the caller saves or throws away). Classes belong to a semester (term, "2026-1") and are
 * told apart by section, subject, teacher and type of class. Returns what was done and what could not be read.
 * drop: students of these classes who are not in the file any more are removed from them.
 * A new student without a "student department" gets the department HR chose for their section (deptOf), or that of
 * their teachers. The second is a guess: it is marked, and HR is asked when their classes say otherwise.
 * teacherChanges: classes of this department that are in the file with another teacher. replace: the ones HR says were
 * replaced (see replaceTeacher); for the others both teachers stay.
 */
export function importClasses(db, { csv, listDept, term, drop, deptOf = {}, replace = [], mapping = null }) {
  const excluded = exemptPattern(exemptWords(db));
  const errors = [], problems = [], warnings = [], fresh = [], freshTeachers = [];
  const unknownDept = new Map(); // new student -> their classes in the file
  const corrected = new Set(), differs = new Set();
  const seen = new Map(); // class + student -> first row
  const inFile = new Map(); // class id -> students in the file
  const before = new Set(db.sections.map((s) => s.id));
  let created = 0, enrolled = 0, duplicates = 0, existingStudents = 0;
  const people = new Map(); // quick look-up by username and email
  for (const u of db.users) { people.set(u.username.toLowerCase(), u); if (u.email) people.set(u.email.toLowerCase(), u); }
  const login = (v) => people.get(String(v || '').trim().toLowerCase());
  const addPerson = (u) => { db.users.push(u); people.set(u.username, u); people.set(u.email, u); };
  const classes = new Map();
  const key = (s) => [plain(s.code), plain(s.subject), s.facultyId, s.classType || ''].join('|');
  for (const s of db.sections) if ((s.term || null) === (term || null)) classes.set(key(s), s);

  const parsed = parseCsv(csv);
  const signature = fileSignature(parsed[0]?.cells || []);
  const read = readClassFile(parsed, { mapping, profile: db.settings?.importProfiles?.[signature] || null });
  const { at } = read, rows = read.stop ? [] : read.rows; // titles not recognised: nothing is guessed
  for (const p of read.problems || []) { problems.push(p); errors.push(`Row ${p.line}: ${p.text}`); }
  let byName = 0, idFromEmail = 0;
  const sample = [];
  for (const { line, cells } of rows) {
    const col = at(cells), get = (k) => (col[k] == null ? '' : cells[col[k]] || '');
    // field: the column the problem is in; text: {v} is the value it is about (grouped on the Check file result)
    const bad = (field, text, value) => { problems.push({ line, field, text, value }); errors.push(`Row ${line}: ${value == null ? text : text.replace('{v}', `"${value}"`)}`); };
    const comma = cells.length > 8 ? ' If names have a comma, put them in quotes: "Dela Cruz, Juan".' : '';
    const code = get('section'), fac = get('teacher');
    const subject = [get('subjectCode'), get('subject')].filter(Boolean).join(' – ');
    const empty = ['section', 'subject', 'teacher'].filter((k) => !(k === 'subject' ? subject : k === 'teacher' ? get('teacher') || get('teacherName') : get(k)));
    if (empty.length) { bad(empty[0], `has no ${empty.map((k) => CLASS_FIELDS[k].label.toLowerCase()).join(', ')}.`); continue; }
    if (code.length > 40) { bad('section', 'the section code is too long.'); continue; }
    if (subject.length > 120) { bad('subject', 'the subject is too long.'); continue; }
    const type = get('type') ? readClassType(get('type')) : '';
    if (type == null) { bad('type', '{v} is not a type of class (Lecture, Laboratory, Skills laboratory, or a clinical type).', get('type')); continue; }

    let f = login(fac);
    const tname = get('teacherName');
    if (!f && !fac && tname) {
      // no teacher email in the file: the one teacher account with exactly this name (never a guess between several)
      const same = db.users.filter((u) => isTeacher(u) && plain(u.name) === plain(tname));
      if (same.length !== 1) { bad('teacherName', same.length ? '{v} is the name of more than one teacher. Add a teacher email column.' : "{v} has no account in evalU. Add the teacher's UB email column, or create the teacher under People & sign-in.", tname); continue; }
      f = same[0]; byName++;
    }
    if (!f && tname) {
      // a new teacher: a Faculty account in the department of this list
      const temail = fac.toLowerCase(), uname = temail.split('@')[0];
      if (!listDept) { bad('teacher', 'choose the department of this list so new teachers ({v}) can be created.', tname); continue; }
      if (!isInstitutionalEmail(temail)) { bad('teacher', `{v} is not an official UB email.${comma}`, fac); continue; }
      if (!USERNAME.test(uname) || login(uname)) { bad('teacher', "can't make a username from {v}. Create this teacher under People & sign-in.", fac); continue; }
      f = { id: uid('u'), username: uname, email: temail, name: tname.slice(0, 100), role: 'TP', position: 'faculty', dept: listDept.id, passwordHash: null, active: true, mustChangePassword: true };
      addPerson(f); freshTeachers.push(f);
    }
    if (!f) { bad('teacher', "{v} has no account in evalU. Add a teacher name column so the account is created, or create the teacher under People & sign-in.", fac); continue; }
    if (!isTeacher(f)) { bad('teacher', '{v} is not a faculty or Clinical Instructor account.', fac); continue; }
    const want = { code, subject, facultyId: f.id, classType: type };
    // a row without a type belongs to the class already there, whatever type HR gave it
    let s = classes.get(key(want)) || (!get('type') && [...classes.values()].find((x) => plain(x.code) === plain(code) && plain(x.subject) === plain(subject) && x.facultyId === f.id));

    let st = null, isGuess = false;
    const semail = get('studentLogin').toLowerCase(), sname = get('studentName');
    // no student ID column: a new student's ID is the part of their UB email before the @ (20260001@s.ubaguio.edu)
    let sid = get('studentId').toLowerCase();
    if (!sid && sname && semail.includes('@') && !login(semail)) { sid = semail.split('@')[0]; idFromEmail++; }
    if (sample.length < 4) sample.push({ line, section: code, subject, teacher: tname || fac, student: [sname, sid, semail].filter(Boolean).join(' · ') });
    if (sid || sname) {
      st = login(semail) || login(sid);
      if (!st) {
        if (!USERNAME.test(sid)) { bad('studentId', 'the student ID {v} must be 3–32 letters or numbers.', get('studentId')); continue; }
        if (!sname || sname.length > 100) { bad('studentName', "has no student name (needed for a new student's account)."); continue; }
        if (!isInstitutionalEmail(semail)) { bad('studentLogin', `{v} is not an official UB email.${comma}`, get('studentLogin')); continue; }
        const d = get('studentDept') ? findDept(db, get('studentDept')) : null;
        if (get('studentDept') && (!d || d.kind === 'office')) { bad('studentDept', '{v} is not a department.', get('studentDept')); continue; }
        if (!d) isGuess = true;
        st = { id: uid('u'), username: sid, email: semail, name: sname, role: 'ST', position: 'student', dept: (d || db.departments.find((x) => x.id === f.dept)).id, passwordHash: null, active: true, mustChangePassword: true };
      }
    } else if (semail) {
      st = login(semail);
      if (!st) { bad('studentLogin', '{v} has no account. Add student ID and student name columns so the account is created.', get('studentLogin')); continue; }
    }
    if (st && st.role !== 'ST') { bad('studentLogin', '{v} is not a student account.', st.name); continue; }
    if (!s) {
      s = { id: uid('sec'), code, subject, facultyId: f.id, dept: f.dept, studentIds: [], ...(term && { term }), ...(type && { classType: type }) };
      s.exempt = saysExempt(s, excluded);
      db.sections.push(s); classes.set(key(s), s); created++;
    }
    if (!inFile.has(s.id)) inFile.set(s.id, new Set());
    if (!st) continue; // a row that only lists the class
    if (!st.passwordHash && !login(st.username)) { addPerson(st); fresh.push(st); if (isGuess) { st.deptGuess = true; unknownDept.set(st, new Set()); } }
    const given = get('studentDept') ? findDept(db, get('studentDept')) : null;
    if (given && given.kind !== 'office' && st.deptGuess) { // the file says it: no guess any more
      if (!unknownDept.delete(st)) corrected.add(st.id);
      st.dept = given.id; delete st.deptGuess;
    } else if (given && given.id !== st.dept && !differs.has(st.id)) { differs.add(st.id); warnings.push(`Row ${line}: ${st.name} is in ${db.departments.find((x) => x.id === st.dept)?.name}, but the file says ${given.name}. Not changed; correct it under People & sign-in if the file is right.`); }
    unknownDept.get(st)?.add(s);
    const rowKey = `${s.id}|${st.id}`;
    if (seen.has(rowKey)) { duplicates++; warnings.push(`Row ${line}: duplicate of row ${seen.get(rowKey)} (${st.name} in ${code}); counted once.`); continue; }
    seen.set(rowKey, line);
    inFile.get(s.id).add(st.id);
    if (!fresh.includes(st)) existingStudents++;
    if (!s.studentIds.includes(st.id)) { s.studentIds.push(st.id); enrolled++; delete s.replaced; }
  }

  // new students without a department: the one HR chose for their section, else the one most of their classes have
  const guessed = new Map();
  for (const [st, list] of unknownDept) {
    const chosen = [...list].map((s) => deptOf[plain(s.code)]).find(Boolean);
    const count = {};
    for (const s of list) count[s.dept] = (count[s.dept] || 0) + 1;
    st.dept = chosen || Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || st.dept;
    if (chosen) delete st.deptGuess;
    for (const s of list) {
      const k = plain(s.code), x = guessed.get(k) || { key: k, code: s.code, dept: s.dept, students: new Set() };
      x.students.add(st); guessed.set(k, x);
    }
  }

  // who is not on the list any more (only in the classes the file has)
  const dropped = [];
  for (const [id, students] of inFile) {
    const s = db.sections.find((x) => x.id === id);
    if (!before.has(id) || !students.size) continue;
    for (const x of s.studentIds.filter((y) => !students.has(y))) dropped.push({ section: s.id, code: s.code, subject: s.subject, student: x, name: db.users.find((u) => u.id === x)?.name });
    if (drop) s.studentIds = s.studentIds.filter((x) => students.has(x));
  }
  let notInFile = listDept ? db.sections.filter((s) => (s.term || null) === (term || null) && s.dept === listDept.id && before.has(s.id) && !inFile.has(s.id)) : [];

  // the same section and subject with another teacher: replaced, or do both teach it? (HR answers)
  const teacherChanges = [];
  const filed = [...inFile.keys()].map((id) => db.sections.find((x) => x.id === id));
  for (const old of notInFile.filter((s) => s.studentIds.length)) {
    const next = filed.filter((s) => plain(s.code) === plain(old.code) && plain(s.subject) === plain(old.subject) && s.facultyId !== old.facultyId);
    if (!next.length) continue;
    const now = new Set(next.flatMap((s) => [...inFile.get(s.id)])), same = old.studentIds.filter((x) => now.has(x)).length;
    const open = new Set(db.periods.filter((p) => p.status === 'open').map((p) => p.id)), tasks = db.tasks.filter((t) => t.sectionId === old.id && open.has(t.periodId));
    const x = { id: old.id, code: old.code, subject: old.subject, from: userById(db, old.facultyId)?.name, to: next.map((s) => userById(db, s.facultyId)?.name).join(', '), students: old.studentIds.length, same,
      waiting: tasks.filter((t) => !t.response).length, answered: tasks.filter((t) => t.response).length,
      likely: next.some((s) => !before.has(s.id)) && same * 2 >= old.studentIds.length }; // mostly the same students, and the new class is new
    if (replace.includes(old.id)) { x.replaced = true; x.removed = replaceTeacher(db, old, next); }
    teacherChanges.push(x);
  }
  notInFile = notInFile.filter((s) => !teacherChanges.some((x) => x.id === s.id));
  const notEvaluated = filed.filter((s) => isExemptSection(s));
  const columns = read.columns.map((c) => ({ ...c, label: c.field ? CLASS_FIELDS[c.field].label : null, problems: c.field ? problems.filter((e) => e.field === c.field).length : 0 }));
  const found = new Set(columns.map((c) => c.field));
  const notes = [...(read.notes || [])];
  if (byName) notes.push(`${byName} row(s) found their teacher by name.`);
  if (idFromEmail) notes.push(`${idFromEmail} row(s) of new students take their ID from the UB email.`);
  const fileCheck = { titled: read.titled, stop: read.stop, columns, layout: read.layout, notes, sample, signature, mapping: read.mapping, custom: !!read.custom,
    missing: read.missing.map((k) => ({ field: k, label: CLASS_FIELDS[k].label, why: CLASS_FIELDS[k].why || '' })),
    // not needed for every file, but good to know
    notInFile: ['teacherName', 'studentId', 'studentName', 'studentLogin'].filter((k) => !found.has(k) && !read.stop).map((k) => ({ field: k, label: CLASS_FIELDS[k].label, why: CLASS_FIELDS[k].why || '' })),
    problems: groupProblems(problems) };
  return { rows: read.rows.length, fileCheck, created, enrolled, duplicates, existingStudents, errors, warnings, fresh, freshTeachers, dropped, notInFile, teacherChanges, notEvaluated, corrected: corrected.size,
    guessed: [...guessed.values()].map((x) => ({ ...x, students: x.students.size })), guessedCount: unknownDept.size };
}

/* ---------- staff (deans, program chairs, office heads, staff…) ---------- */
const STAFF = { name: /^(full )?name$/, email: /^(ub |official )?email( address)?$/, position: /^position$/, dept: /^(department|school|office|dept\.?|college)( or office| \/ office)?$/ };
const positionOf = (v) => {
  const s = plain(v);
  for (const role of ['TP', 'NTP']) for (const [k, l] of Object.entries(POSITIONS[role])) if (s === k || s === plain(l) || (k === 'ci' && /^clinical instructor/.test(s)) || (k === 'aprincipal' && /^(asst|assistant) principal$/.test(s))) return { role, position: k };
  return null;
};
/** name, UB email, position, department or office → accounts (teachers and students come from class lists). */
export function importStaffList(db, { csv }) {
  const errors = [], made = [];
  let rows = parseCsv(csv), at = { name: 0, email: 1, position: 2, dept: 3 };
  const head = rows[0]?.cells.map((c) => c.toLowerCase().trim()) || [];
  if (head.some((h) => STAFF.email.test(h))) {
    at = {};
    head.forEach((h, i) => { const k = Object.keys(STAFF).find((c) => !(c in at) && STAFF[c].test(h)); if (k) at[k] = i; });
    rows = rows.slice(1);
  }
  let existing = 0;
  for (const { line, cells } of rows) {
    const get = (k) => (at[k] == null ? '' : cells[at[k]] || '');
    const bad = (msg) => { errors.push(`Row ${line}: ${msg}`); };
    const email = get('email').toLowerCase(), name = get('name');
    if (!name || !email) { bad('needs the name and the UB email.'); continue; }
    if (!isInstitutionalEmail(email)) { bad(`"${get('email')}" is not an official UB email.`); continue; }
    if (byLogin(db, email)) { existing++; continue; }
    const p = positionOf(get('position'));
    if (!p) { bad(`"${get('position')}" is not a position (${[...Object.values(POSITIONS.TP), ...Object.values(POSITIONS.NTP)].join(', ')}).`); continue; }
    const d = findDept(db, get('dept'));
    if (!d || d.active === false) { bad(`"${get('dept')}" is not a department or office.`); continue; }
    if (d.kind === 'office' && p.role !== 'NTP') { bad(`${d.name} is an office: only non-teaching personnel belong to it.`); continue; }
    if (p.position === 'ci' && !isNursingDept(d)) { bad('Clinical Instructors are only in the School of Nursing.'); continue; }
    const username = email.split('@')[0];
    if (!USERNAME.test(username) || byLogin(db, username)) { bad(`can't make a username from "${email}". Create this account under People & sign-in.`); continue; }
    const u = { id: uid('u'), username, email, name: name.slice(0, 100), role: p.role, position: p.position, dept: d.id, passwordHash: null, active: true, mustChangePassword: true };
    db.users.push(u); made.push(u);
  }
  return { rows: rows.length, made, existing, errors, summary: made.map((u) => `${u.name} · ${POSITIONS[u.role][u.position]} (${ROLES[u.role]})${isEvaluatee(u) ? '' : ' · rates others'}`) };
}
/** A readable semester: "2026-1" → "AY 2026-2027 1st Semester". */
export const termName = (t) => (t ? periodName(...t.split('-').map(Number)) : 'no semester');
export const defaultTerm = currentTerm;
