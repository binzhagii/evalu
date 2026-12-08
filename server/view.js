// What each signed-in user is allowed to see (FR2, NFR5, NFR6).
// The browser gets a copy of the data with the same shape as before, but with
// everything the user may not see removed. The pages then work as they did.
import { canSeeAll, canSeeOwn, canSeeDept, canSeeComments, isResultHead, personIn, commentMinimum, formForTask, tasksOf, tasksBy } from '../src/lib/logic.js';
import { decryptText, opaqueId } from './secrets.js';
import { stampOf } from './db.js';
import { targetType, targetTypesOf, toolsOfPeriod } from '../src/lib/logic.js';
import { cyclePeriod } from '../src/lib/cycle.js';

// For progress tables we only reveal THAT a student responded, not their answers.
// (sectionStats() only needs to know a response exists to count it.)
const COUNT_ONLY = Object.freeze({ redacted: true, answers: {}, weights: {}, comment: null });

/**
 * QA-04: the finished periods HR and the VPs get without their evaluations; a page that shows one loads it
 * (periodData). The period the Overview's checklist is about is always sent whole.
 */
export function archivedPeriods(db, user) {
  if (user.role !== 'HR' && user.role !== 'DIR') return [];
  const now = cyclePeriod(db);
  return db.periods.filter((p) => p.finished && p !== now && (user.role === 'HR' || canSeeAll(user, p))).map((p) => p.id);
}

let summary = { key: null, value: null };
/**
 * What HR's pages need to know about the periods sent without their evaluations: the tools, evaluator groups, classes
 * and questions they used (a used one is kept, not deleted), and each period's tools with the number of answers.
 */
function archiveSummary(db, ids) {
  const key = `${stampOf('tasks', 'responses', 'answers', 'instruments', 'instrument_items', 'users', 'sections', 'periods', 'formulas', 'group_weights')}|${ids.join(',')}`;
  if (summary.key === key) return summary.value;
  const set = new Set(ids), instruments = new Set(), groups = new Set(), sections = new Set(), answeredSections = new Set(), criteria = new Set();
  for (const t of db.tasks) {
    if (!set.has(t.periodId)) continue;
    groups.add(t.group);
    if (t.sectionId) sections.add(t.sectionId);
    if (!t.response) continue;
    if (t.response.instrumentId) instruments.add(t.response.instrumentId);
    if (t.sectionId) answeredSections.add(t.sectionId);
    for (const c of Object.keys(t.response.answers || {})) criteria.add(c);
  }
  const tools = Object.fromEntries(ids.map((id) => [id, [...toolsOfPeriod(db, id)].map(([tool, n]) => [tool, n.answered])]));
  summary = { key, value: { instruments: [...instruments], groups: [...groups], sections: [...sections], answeredSections: [...answeredSections], criteria: [...criteria], tools } };
  return summary.value;
}

/** The evaluations of one period (an archived one, when a page opens it), with the same rules as viewFor. */
export function periodData(db, user, periodId) {
  const { tasks, assignments } = viewFor(db, user, null, periodId);
  return { periodId, tasks, ...(assignments && { assignments }) };
}

/**
 * have: the stamps of the lists the browser already has ({ tasks, results }), sent with a change. QA-04: HR's evaluations
 * are the biggest part of the data (75 MB at university size); when a change did not touch them, they are not sent
 * again: `kept` names the lists the browser keeps.
 */
export function viewFor(db, user, have = null, only = null) {
  const isHR = user.role === 'HR';
  // finished periods come without their evaluations (only = one period: just its evaluations)
  const archived = only ? [] : archivedPeriods(db, user), out = new Set(archived);
  // HR's evaluations follow the evaluations, their answers, the people (their category) and which periods are left out;
  // stored results only themselves
  const stamps = isHR ? { tasks: `${stampOf('tasks', 'responses', 'answers', 'users')}.${archived.join('.')}`, results: stampOf('results') } : null;
  const kept = isHR && have ? Object.keys(stamps).filter((k) => have[k] === stamps[k]) : [];
  const period = new Map(db.periods.map((p) => [p.id, p]));
  const people = new Map(db.users.map((u) => [u.id, u]));
  const myClasses = new Set(db.sections.filter((s) => s.facultyId === user.id).map((s) => s.id));
  const deptClasses = new Set(
    ['dean', 'chair', 'principal', 'aprincipal'].includes(user.position) ? db.sections.filter((s) => s.dept === user.dept).map((s) => s.id) : [],
  );
  const withComment = (r, allowed) => ({ ...r, comment: allowed && r.comment ? decryptText(r.comment) : null });
  // Students' comments are shown word for word. A period evaluated under the earlier rule (comments only when at least
  // N students of that teacher answered) keeps it (commentMinimum).
  const typeOf = (t) => t.targetType || targetType(db, people.get(t.targetId));
  const stAnswered = new Map(); // `${period}|${person}|${category}` -> students who answered (counted when first needed)
  const answeredBy = (t, tt) => {
    const k = `${t.periodId}|${t.targetId}|${tt}`;
    if (!stAnswered.has(k)) stAnswered.set(k, tasksOf(db, t.periodId, 'targetId', t.targetId).filter((x) => x.group === 'ST' && x.response && typeOf(x) === tt).length);
    return stAnswered.get(k);
  };
  const shown = (t, r) => {
    if (t.group !== 'ST') return r;
    const enough = answeredBy(t, typeOf(t)) >= commentMinimum(period.get(t.periodId));
    return { ...r, submittedAt: null, comment: enough ? r.comment : null, commentHidden: !enough && !!r.comment };
  };

  // Nobody but the person who answered gets an answer with who gave it, HR included. Its number and its place in the
  // list would tell too (evaluations are made in the order of the class list), so both are replaced; and the time, so it
  // can't be matched with who was signed in.
  const tasks = [], others = [];
  const show = (t, response) => others.push({ id: opaqueId(t.id), periodId: t.periodId, evaluatorId: null, targetId: t.targetId, targetType: t.targetType || targetType(db, people.get(t.targetId)), group: t.group, sectionId: t.sectionId, draft: null, response: response && response !== COUNT_ONLY ? { ...response, submittedAt: null } : response });
  // QA-04: someone who is not HR, a VP or a dean/principal can only get their own evaluations, the ones about them and
  // the counts of their classes, so only those are checked (looked up, not found by reading every evaluation)
  let mine = null;
  if (!isHR && user.role !== 'DIR' && !isResultHead(user)) {
    mine = new Set(tasksBy(db, user.id));
    for (const p of db.periods) {
      for (const t of tasksOf(db, p.id, 'targetId', user.id)) mine.add(t);
      if (p.status === 'open') for (const id of [...myClasses, ...deptClasses]) for (const t of tasksOf(db, p.id, 'sectionId', id)) mine.add(t);
    }
  }
  for (const t of kept.includes('tasks') ? [] : db.tasks) {
    if (out.has(t.periodId) || (only && t.periodId !== only)) continue;
    if (mine && !mine.has(t)) continue;
    const p = period.get(t.periodId);
    const target = people.get(t.targetId);
    if (t.evaluatorId === user.id) {
      // my own evaluation task (with my saved draft); my submitted comment is not sent back
      tasks.push({ ...t, response: t.response && { ...t.response, comment: null } });
    } else if (isHR) {
      show(t, t.response && withComment(t.response, true));
    } else if (canSeeAll(user, p)) {
      // VPs: released periods only, without evaluator identities
      show(t, t.response && shown(t, withComment(t.response, canSeeComments(user, p))));
    } else if (t.targetId === user.id && canSeeOwn(user, p)) {
      // FR14/NFR5: my own released results, with comments grouped by source but never who gave them
      show(t, t.response && shown(t, withComment(t.response, true)));
    } else if (target && target.id !== user.id && canSeeDept(user, p) && personIn(db, p.id, target).dept === user.dept) {
      // the dean of the department the person was in then
      // FR16/FR18: the dean/principal receives the department's released results (anonymous)
      show(t, t.response && shown(t, withComment(t.response, true)));
    } else if (p.status === 'open' && t.group === 'ST' && (myClasses.has(t.sectionId) || deptClasses.has(t.sectionId))) {
      // live response counts for my classes (faculty) or my department (heads)
      show(t, t.response ? COUNT_ONLY : null);
    }
  }
  // a loop, not push(...others): from the second semester HR has more evaluations than one call can take
  for (const t of others.sort((a, b) => (a.id < b.id ? -1 : 1))) tasks.push(t);
  // who of the personnel evaluates whom, and whether it is done (without the answers); students are counted per class
  const assignments = isHR && !kept.includes('tasks') ? db.tasks.filter((t) => t.group !== 'ST' && !out.has(t.periodId) && (!only || t.periodId === only)).map((t) => ({ id: t.id, periodId: t.periodId, evaluatorId: t.evaluatorId, targetId: t.targetId, targetType: t.targetType || targetType(db, people.get(t.targetId)), group: t.group, sectionId: t.sectionId, done: !!t.response })) : null;
  if (only) return { tasks, assignments };

  const head = isResultHead(user);
  const pastVisible = (r) => {
    if (isHR || user.role === 'DIR' || r.userId === user.id) return true;
    const u = people.get(r.userId);
    return head && u && u.dept === user.dept;
  };

  const requests = db.requests.filter((r) => isHR || r.headId === user.id);
  // development plans: HR and the VPs see all; a dean or principal those of their department; a person their own
  const plans = (db.plans || []).filter((p) => isHR || user.role === 'DIR' || p.targetId === user.id || (isResultHead(user) && p.targetId !== user.id && (people.get(p.targetId)?.dept === user.dept || personIn(db, p.periodId, people.get(p.targetId)).dept === user.dept)));
  const pastResults = db.pastResults.filter(pastVisible);

  // Only the people and classes this person works with. HR: everyone; VPs: all personnel; heads: also the personnel of
  // their department; the others: themselves and the people they evaluate. Only HR gets the students.
  const all = isHR || user.role === 'DIR', student = user.role === 'ST';
  const who = new Set([user.id, ...tasks.map((t) => t.targetId), ...plans.map((p) => p.targetId), ...requests.map((r) => r.targetId), ...pastResults.map((r) => r.userId)]);
  if (['dean', 'chair', 'principal', 'aprincipal'].includes(user.position)) for (const u of db.users) if (u.dept === user.dept && u.role !== 'ST') who.add(u.id);
  const inTasks = new Set(tasks.map((t) => t.sectionId).filter(Boolean));
  // (the type of classes a teacher has decides the tool of the dean and the other personnel)
  const sections = all ? db.sections : db.sections.filter((s) => inTasks.has(s.id) || myClasses.has(s.id) || deptClasses.has(s.id) || (!student && who.has(s.facultyId)));
  for (const s of sections) who.add(s.facultyId);
  const users = all ? db.users.filter((u) => isHR || u.role !== 'ST' || who.has(u.id)) : db.users.filter((u) => who.has(u.id));
  const studentKeys = isHR ? new Set(db.users.filter((u) => u.role === 'ST').map((u) => u.id)) : null;
  const auto = ({ skip, ...rest }) => ({ ...rest, ...(isHR && skip && { skip: skip.filter((k) => !studentKeys.has(k.split('|')[0])) }) });
  // QA-13: a student only needs the tools (and their questions) of their own evaluations, not all of UB's tools
  let instruments = isHR ? db.instruments : db.instruments.filter((i) => !i.status); // drafts and scheduled versions are HR's until they are used
  let criteria = db.criteria;
  if (student) {
    const need = new Set();
    for (const t of tasks) { const f = formForTask(db, t); if (f) need.add(f.id); if (t.response?.instrumentId) need.add(t.response.instrumentId); }
    instruments = instruments.filter((i) => need.has(i.id));
    const asked = new Set(instruments.flatMap((i) => i.items.map((it) => it.criterionId)));
    criteria = db.criteria.filter((c) => asked.has(c.id));
  }

  const view = {
    version: db.version,
    departments: db.departments,
    // never the password hash; HR also gets the account details it manages
    users: users.map((u) => (isHR
      ? { id: u.id, username: u.username, email: u.email, name: u.name, role: u.role, position: u.position, dept: u.dept, evaluatorGroupIds: u.evaluatorGroupIds, evaluateeTypeIds: u.evaluateeTypeIds, accessRoleId: u.accessRoleId, active: u.active, mustChangePassword: u.mustChangePassword, hasTempPassword: !!u.tempPassword && u.mustChangePassword, ...(u.deptGuess && { deptGuess: true }) }
      : { id: u.id, name: u.name, role: u.role, position: u.position, dept: u.dept, evaluateeTypeIds: u.evaluateeTypeIds, active: u.active })),
    evaluatorGroups: db.evaluatorGroups || [],
    evaluateeRoles: db.evaluateeRoles || [],
    ...(isHR && { accessRoles: db.accessRoles || [] }),
    sections: sections.map((s) => (isHR ? s : { ...s, studentIds: [] })),
    criteria,
    instruments,
    rules: db.rules,
    // who was where in a closed period: HR and the VPs get everyone, the others only the people whose results they receive
    periods: db.periods.map((p) => (p.auto ? { ...p, auto: auto(p.auto) } : p)).map((p) => {
      if (all || !p.people) return p;
      const ids = new Set([user.id, ...tasks.filter((t) => t.periodId === p.id).map((t) => t.targetId)]);
      return { ...p, people: Object.fromEntries(Object.entries(p.people).filter(([id]) => ids.has(id))) };
    }),
    policies: db.policies || [],
    formulas: db.formulas || [],
    ...(!kept.includes('results') && { results: isHR ? db.results || [] : [] }), // results stored at closing (HR checks them against a fresh computation)
    ...(!kept.includes('tasks') && { tasks }),
    ...(assignments && { assignments }),
    // the periods sent without their evaluations, and (HR) what the pages need to know about them
    ...(archived.length && { archive: { periods: archived, ...(isHR && archiveSummary(db, archived)) } }),
    // the browser keeps these fields from the data it has (the evaluations come with their assignments)
    ...(isHR && { settings: db.settings || {}, stamps, kept: kept.flatMap((k) => (k === 'tasks' ? ['tasks', 'assignments'] : [k])) }),
    requests,
    plans,
    pastResults,
    notifications: db.notifications.filter((n) => n.userId === user.id),
  };
  return all ? view : forPerson(db, user, view);
}

// What a period carries for the people who are not HR or a VP. A fixed list (an allow-list): a field added to periods
// later stays with HR and the VPs until it is put here. Not sent: the VPs' approvals and return reasons, the forecast and
// the daily work's notes.
const PERIOD_FIELDS = ['id', 'name', 'startDate', 'deadline', 'status', 'releaseStage', 'thresholdChecked', 'depts', 'tools', 'people', 'policy', 'openedAt', 'participationRule'];
const FORMULA_FIELDS = ['id', 'key', 'targetType', 'dept', 'version', 'status', 'config'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/**
 * Students, teachers, staff and the heads of departments: only what their own pages use. The categories kept are
 * theirs and those of the people whose evaluations they receive; a student computes no rating, so gets no scoring.
 */
function forPerson(db, user, v) {
  const student = user.role === 'ST';
  const types = new Set();
  if (!student) {
    for (const t of targetTypesOf(db, user)) types.add(t);
    for (const t of v.tasks) if (t.targetType) types.add(t.targetType);
    for (const u of v.users) for (const t of targetTypesOf(db, u)) types.add(t);
    for (const p of v.periods) for (const x of Object.values(p.people || {})) if (x?.type) types.add(x.type);
  }
  const keep = (key) => types.has(String(key).split('|')[0]); // a formula key is "category" or "category|department"
  const onlyKept = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keep(k)));

  const periods = v.periods.map((p) => ({
    ...pick(p, PERIOD_FIELDS),
    ...(p.finished && { finished: { at: p.finished.at } }),
    ...(p.auto?.closeNotice && { auto: { closeNotice: p.auto.closeNotice } }), // when it closes by itself
    ...(p.rules && { rules: onlyKept(p.rules) }),
    ...(p.formulas && { formulas: onlyKept(p.formulas) }),
  }));
  const formulas = v.formulas.filter((f) => f.status === 'active' && types.has(f.targetType)).map((f) => pick(f, FORMULA_FIELDS));
  const rules = onlyKept(v.rules);
  const last = v.policies.at(-1);
  const policies = last ? [{ version: last.version, policy: last.policy }] : []; // the rules in force, without who changed them and why

  // the tools of the evaluations this person answers or receives, and their questions
  const need = new Set();
  for (const t of v.tasks) {
    const id = t.response?.instrumentId || formForTask(db, t)?.id; // the version answered, else the one in use
    if (id) need.add(id);
  }
  const instruments = v.instruments.filter((i) => need.has(i.id));
  const asked = new Set(instruments.flatMap((i) => i.items.map((it) => it.criterionId)));
  for (const t of v.tasks) for (const c of Object.keys(t.response?.answers || {})) asked.add(c);
  const criteria = v.criteria.filter((c) => asked.has(c.id));

  // only the names that appear on their pages
  const groups = new Set(v.tasks.map((t) => t.group));
  const addFormula = (f) => { for (const c of f?.config?.components || f?.components || []) groups.add(c.group); };
  formulas.forEach(addFormula);
  for (const p of periods) { Object.values(p.formulas || {}).forEach(addFormula); for (const r of Object.values(p.rules || {})) Object.keys(r || {}).forEach((g) => groups.add(g)); }
  for (const r of Object.values(rules)) Object.keys(r || {}).forEach((g) => groups.add(g));
  for (const i of instruments) groups.add(i.group);
  const categories = new Set([...types, ...v.tasks.map((t) => t.targetType), ...instruments.map((i) => i.targetType)]);
  const depts = new Set([user.dept, ...v.users.map((u) => u.dept), ...v.sections.map((s) => s.dept), ...instruments.map((i) => i.dept)]);
  for (const p of periods) for (const x of Object.values(p.people || {})) depts.add(x?.dept);

  return {
    ...v,
    departments: v.departments.filter((d) => depts.has(d.id)),
    evaluatorGroups: v.evaluatorGroups.filter((g) => groups.has(g.id)),
    evaluateeRoles: v.evaluateeRoles.filter((r) => categories.has(r.id)),
    criteria,
    instruments,
    rules,
    periods,
    policies,
    formulas,
  };
}
