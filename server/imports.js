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
/**
 * Which column is which. A first row with column titles is read by its titles, in any order. A first row with an email
 * in it is data: the file has no titles and is read in the order of the example file. Titles that are not recognised
 * are never guessed by position: the check stops and says which needed columns it could not find.
 * columns: [{ title, field }] (field null = not used); missing: needed fields not found; stop: nothing can be read.
 */
function classColumns(rows) {
  const first = rows[0]?.cells || [];
  const head = first.map((c) => c.toLowerCase().replace(/\s+/g, ' ').trim());
  const at = {};
  head.forEach((h, i) => { const k = Object.keys(COLUMNS).find((c) => !(c in at) && COLUMNS[c].test(h)); if (k) at[k] = i; });
  const titled = Object.keys(at).length > 0 || !first.some((c) => c.includes('@'));
  if (titled) {
    const columns = first.map((title, i) => ({ title, field: Object.keys(at).find((k) => at[k] === i) || null }));
    const missing = Object.keys(CLASS_FIELDS).filter((k) => CLASS_FIELDS[k].needed && !(k in at));
    return { at: () => at, rows: rows.slice(1), columns, missing, titled: true, stop: missing.length > 0 };
  }
  const n = Math.max(...rows.map((r) => r.cells.length)), order = fixedFor(n);
  const columns = Array.from({ length: n }, (_, i) => ({ title: `Column ${i + 1}`, field: order[i] || null }));
  const by = Object.fromEntries(Object.entries(FIXED_ORDER).map(([k, list]) => [k, Object.fromEntries(list.map((f, i) => [f, i]))]));
  return { at: (cells) => (cells.length >= 7 ? by[7] : cells.length === 6 ? by[6] : by[4]), rows, columns, missing: [], titled: false, stop: false };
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
export function importClasses(db, { csv, listDept, term, drop, deptOf = {}, replace = [] }) {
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

  const read = classColumns(parseCsv(csv));
  const { at } = read, rows = read.stop ? [] : read.rows; // titles not recognised: nothing is guessed
  for (const { line, cells } of rows) {
    const col = at(cells), get = (k) => (col[k] == null ? '' : cells[col[k]] || '');
    // field: the column the problem is in; text: {v} is the value it is about (grouped on the Check file result)
    const bad = (field, text, value) => { problems.push({ line, field, text, value }); errors.push(`Row ${line}: ${value == null ? text : text.replace('{v}', `"${value}"`)}`); };
    const comma = cells.length > 8 ? ' If names have a comma, put them in quotes: "Dela Cruz, Juan".' : '';
    const code = get('section'), fac = get('teacher');
    const subject = [get('subjectCode'), get('subject')].filter(Boolean).join(' – ');
    const empty = ['section', 'subject', 'teacher'].filter((k) => !(k === 'subject' ? subject : get(k)));
    if (empty.length) { bad(empty[0], `has no ${empty.map((k) => CLASS_FIELDS[k].label.toLowerCase()).join(', ')}.`); continue; }
    if (code.length > 40) { bad('section', 'the section code is too long.'); continue; }
    if (subject.length > 120) { bad('subject', 'the subject is too long.'); continue; }
    const type = get('type') ? readClassType(get('type')) : '';
    if (type == null) { bad('type', '{v} is not a type of class (Lecture, Laboratory, Skills laboratory, or a clinical type).', get('type')); continue; }

    let f = login(fac);
    const tname = get('teacherName');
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
    const sid = get('studentId').toLowerCase(), sname = get('studentName'), semail = get('studentLogin').toLowerCase();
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
  const fileCheck = { titled: read.titled, stop: read.stop, columns,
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
