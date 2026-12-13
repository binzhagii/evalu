// Validation test suite (Objective 3): the panel's demonstration scenarios, run automatically.
// Each case has an ID, the requirement it checks, the expected result and the ACTUAL result measured now.
// Run:  npm run test:validation   ->  writes docs/test-report.md (and exits with an error if any case fails)
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-validation-'));
process.env.EVALU_DATA_DIR = dir;
process.env.EVALU_DEMO = '1'; // the tests use the sample data (demo mode)
process.env.EVALU_NO_LOG = '1';
process.env.EVALU_RATE_LIMIT = '100000'; // the tests send far more requests a minute than a person; TC-189 checks the real limit
const L = await import('../src/lib/logic.js');
const { handleApi } = await import('../server/api.js');
const { sql } = await import('../server/db.js');

const results = [];
/** Record one test case. check() returns the actual value; pass = it equals expected (or the predicate). */
async function tc(id, req, scenario, expected, check, ok = (a) => JSON.stringify(a) === JSON.stringify(expected)) {
  let actual, pass;
  try { actual = await check(); pass = !!ok(actual); } catch (e) { actual = `ERROR: ${e.message}`; pass = false; }
  results.push({ id, req, scenario, expected: typeof expected === 'string' ? expected : JSON.stringify(expected), actual: typeof actual === 'string' ? actual : JSON.stringify(actual), pass });
}

/* ---------------- Part A: computation rules on controlled data ---------------- */
/** A college teacher with one class of `students`, `answered` of them answering with `st`; Dean and Chair optional. */
function scenario({ students = 40, answered = 21, st = 3.5, dean = 3.6, chair = 3.4, policy = null } = {}) {
  const rules = { COLLEGE_FACULTY: { ST: 40, DEAN: 40, CHAIR: 20 } };
  const db = { departments: [{ id: 'SIT', name: 'SIT', kind: 'college' }], users: [], sections: [], tasks: [], instruments: [], criteria: [], rules, policies: [],
    periods: [{ id: 'P', name: 'Test period', status: 'closed', releaseStage: 'hr', rules, policy, approvals: [] }] };
  const u = (id, role, position) => db.users.push({ id, name: id, role, position, dept: 'SIT', active: true });
  u('T', 'TP', 'faculty'); u('D', 'TP', 'dean'); u('C', 'TP', 'chair');
  const sec = { id: 'S', code: 'SEC', subject: 'Subject', facultyId: 'T', dept: 'SIT', studentIds: [] };
  db.sections.push(sec);
  const resp = (v) => ({ answers: { q: v }, weights: { q: 1 }, comment: null, submittedAt: '2026-11-01' });
  for (let i = 0; i < students; i++) {
    u(`s${i}`, 'ST', 'student'); sec.studentIds.push(`s${i}`);
    db.tasks.push({ id: `t${i}`, periodId: 'P', evaluatorId: `s${i}`, targetId: 'T', group: 'ST', sectionId: 'S', response: i < answered ? resp(st) : null });
  }
  db.tasks.push({ id: 'td', periodId: 'P', evaluatorId: 'D', targetId: 'T', group: 'DEAN', response: dean == null ? null : resp(dean) });
  db.tasks.push({ id: 'tc', periodId: 'P', evaluatorId: 'C', targetId: 'T', group: 'CHAIR', response: chair == null ? null : resp(chair) });
  return db;
}
const counts = (o) => L.sectionStats(scenario(o), 'P', 'S').valid;
const final = (o) => L.computeTarget(scenario(o), 'P', 'T');

await tc('TC-01', 'FR11 participation', '40 students, 20 answered (exactly half)', 'class excluded', () => (counts({ students: 40, answered: 20 }) ? 'class counted' : 'class excluded'));
await tc('TC-02', 'FR11 participation', '40 students, 21 answered (half + 1)', 'class counted', () => (counts({ students: 40, answered: 21 }) ? 'class counted' : 'class excluded'));
await tc('TC-03', 'FR11 participation', '41 students: answers needed', 21, () => L.neededResponses(41));
await tc('TC-04', 'FR11 participation', '41 students, 20 answered', 'class excluded', () => (counts({ students: 41, answered: 20 }) ? 'class counted' : 'class excluded'));
await tc('TC-05', 'FR11 participation', 'Even and odd sizes 1-6: answers needed', [1, 2, 2, 3, 3, 4], () => [1, 2, 3, 4, 5, 6].map((n) => L.neededResponses(n)));
await tc('TC-06', 'Policy (FR11)', 'HR changes the rule to 60% + 1: 40 students need', 25, () => L.neededResponses(40, { ...L.DEFAULT_POLICY, participationPercent: 60 }));
await tc('TC-07', 'FR13 weighted score', 'Students 3.50 (40%), Dean 3.60 (40%), Chair 3.40 (20%)', { final: 3.52, status: 'complete' }, () => { const r = final({}); return { final: r.final, status: r.status }; });
await tc('TC-08', 'FR13 re-weighting', 'Dean did not evaluate: Students 3.50, Chair 3.40 over 60%', { final: 3.47, status: 'reweighted', basis: 60 }, () => { const r = final({ dean: null }); return { final: r.final, status: r.status, basis: r.basis }; });
await tc('TC-09', 'FR11+FR13', 'Class below half + 1: students drop out, Dean + Chair over 60%', { final: 3.53, status: 'reweighted', basis: 60 }, () => { const r = final({ answered: 20 }); return { final: r.final, status: r.status, basis: r.basis }; });
await tc('TC-10', 'Policy (FR13)', 'HR policy "no final rating while a group is missing", Dean missing', { final: null, status: 'incomplete' }, () => { const r = final({ dean: null, policy: { ...L.DEFAULT_POLICY, missingGroup: 'incomplete' } }); return { final: r.final, status: r.status }; });
await tc('TC-11', 'FR13 rounding', 'Rounding to 2 decimals, then 3 decimals (policy)', [3.47, 3.467], () => [final({ dean: null }).final, final({ dean: null, policy: { ...L.DEFAULT_POLICY, decimals: 3 } }).final]);
await tc('TC-12', 'Rating bands', 'Interpretation of 3.51 / 3.50 / 3.00 / 2.99 / 2.50 / 2.49', ['Outstanding', 'Satisfactory', 'Satisfactory', 'Fair', 'Fair', 'Poor'], () => [3.51, 3.5, 3.0, 2.99, 2.5, 2.49].map((x) => L.interpretation(x)));
await tc('TC-13', 'Policy (bands)', 'HR raises Outstanding to 3.60: 3.55 becomes', 'Satisfactory', () => L.interpretation(3.55, false, { ...L.DEFAULT_POLICY, bands: [3.6, 3.0, 2.5] }));
await tc('TC-14', 'FR19 low items', 'The starting line 3.50: item means 3.40 and 3.50', [true, false], () => [3.4, 3.5].map((m) => L.itemStats([{ response: { answers: { q: m }, weights: { q: 1 } } }])[0].low));

/* ---------------- Part B: the running system (API, database, access control) ---------------- */
const server = http.createServer(async (req, res) => { if (!(await handleApi(req, res))) { res.writeHead(404); res.end(); } });
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
async function call(p, { body, cookie } = {}) {
  const res = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json(), setCookie: res.headers.get('set-cookie') };
}
/** The data of a person with the finished periods loaded too, as the browser has it once a page opened them (QA-04). */
async function whole(cookie) {
  const d = (await call('/api/data', { cookie })).data;
  for (const id of d.archive?.periods || []) {
    const x = (await call(`/api/period-data?periodId=${id}`, { cookie })).data;
    for (const t of x.tasks) d.tasks.push(t);
    for (const a of x.assignments || []) d.assignments.push(a);
  }
  return d;
}
async function login(u, p = 'demo1234') { const r = await call('/api/auth/login', { body: { username: u, password: p } }); assert.equal(r.status, 200, `login ${u}`); return r.setCookie.split(';')[0]; }
const act = (c, n, a = {}) => call(`/api/actions/${n}`, { body: a, cookie: c });

try {
  const hr = await login('hr'), vp = await login('vp'), fac = await login('fac_a1'), student = await login('st_a10');

  /* ---------------- Part O: what students see while answering ---------------- */
  // a student who still has an unanswered class in an open period
  const stuId = sql.prepare("SELECT k.evaluator_id id FROM tasks k JOIN periods p ON p.id = k.period_id LEFT JOIN responses r ON r.task_id = k.id WHERE k.evaluator_group = 'ST' AND p.status = 'open' AND r.task_id IS NULL GROUP BY k.evaluator_id HAVING count(*) >= 1 LIMIT 1").get().id;
  const stu = await login(sql.prepare('SELECT username FROM users WHERE id = ?').get(stuId).username);
  const mineOpen = async () => { const d = (await call('/api/data', { cookie: stu })).data; const me = stuId; return { d, me, open: d.tasks.filter((t) => t.evaluatorId === me && t.group === 'ST' && d.periods.find((p) => p.id === t.periodId)?.status === 'open') }; };
  await tc('TC-164', 'Evaluator view', 'A student opens evalU: they get their own evaluations to answer, but no class counts (how many answered, how many are needed); no student names or other answers', { hasTasks: true, noClassCounts: true, noNames: true }, async () => {
    const { d, open } = await mineOpen();
    return { hasTasks: open.length > 0, noClassCounts: !('classProgress' in d), noNames: !d.users.some((u) => u.role === 'ST' && u.id !== stuId) && !d.tasks.some((t) => t.evaluatorId && t.evaluatorId !== stuId) };
  });
  await tc('TC-165', 'Autosave', 'A student answers 2 questions: autosave (the same fast save as Finish later); read again; HR saves something else meanwhile; another person\'s evaluation; a rating of 9 on a 1-4 tool; after submitting', { saved: 200, kept: 2, afterOtherSave: 2, other: 403, tooHigh: 400, afterSubmit: 409 }, async () => {
    const { d, open } = await mineOpen();
    const t = open.find((k) => !k.response), ins = L.formForTask(d, t);
    const two = Object.fromEntries(ins.items.slice(0, 2).map((it) => [it.criterionId, 3]));
    const r = await act(stu, 'saveDraft', { taskId: t.id, answers: two, comment: 'Half done' });
    const draftNow = () => Object.keys(JSON.parse(sql.prepare('SELECT draft FROM tasks WHERE id = ?').get(t.id).draft || '{}').answers || {}).length;
    const kept = draftNow();
    await act(hr, 'markNotificationsRead');
    const afterOtherSave = draftNow();
    const someoneElse = sql.prepare("SELECT id FROM tasks WHERE evaluator_id <> ? AND period_id = ? LIMIT 1").get(stuId, t.periodId).id;
    const other = (await act(stu, 'saveDraft', { taskId: someoneElse, answers: {} })).status;
    const tooHigh = (await act(stu, 'saveDraft', { taskId: t.id, answers: { [ins.items[0].criterionId]: 9 } })).status;
    await act(stu, 'submitEvaluation', { taskId: t.id, answers: Object.fromEntries(ins.items.map((it) => [it.criterionId, 3])) });
    const afterSubmit = (await act(stu, 'saveDraft', { taskId: t.id, answers: two })).status;
    return { saved: r.status, kept, afterOtherSave, other, tooHigh, afterSubmit };
  });
  // RBAC / NFR5
  await tc('TC-15', 'FR2 RBAC', 'A student tries an HR action (create an account)', 'HTTP 403', async () => `HTTP ${(await act(student, 'createUser', { name: 'X', username: 'xxx', email: 'xxx@ubaguio.edu', role: 'HR', position: 'hr' })).status}`);
  await tc('TC-16', 'FR2 RBAC', 'A teacher opens the data: other teachers\' answers included?', 'none', async () => {
    const d = (await call('/api/data', { cookie: fac })).data; const me = d.users.find((u) => u.name === 'Faculty A1').id;
    return d.tasks.some((t) => t.targetId !== me && t.evaluatorId !== me && t.response && !t.response.redacted) ? 'other answers visible' : 'none';
  });
  await tc('TC-17', 'NFR6 release', 'Teacher\'s own results for a period still with the VPs (not released)', 'not visible', async () => {
    const d = (await call('/api/data', { cookie: fac })).data; const me = d.users.find((u) => u.name === 'Faculty A1').id;
    return d.tasks.some((t) => t.periodId === 'p3' && t.targetId === me && t.response && !t.response.redacted) ? 'visible' : 'not visible';
  });
  await tc('TC-18', 'NFR5 anonymity', 'A teacher\'s released results: evaluator names included?', 'no names', async () => {
    const d = (await call('/api/data', { cookie: fac })).data; const me = d.users.find((u) => u.name === 'Faculty A1').id;
    return d.tasks.filter((t) => t.targetId === me && t.response && !t.response.redacted).every((t) => t.evaluatorId === null && t.response.submittedAt == null || t.group !== 'ST' && t.evaluatorId === null) ? 'no names' : 'names visible';
  });

  // FR17 governance
  await tc('TC-19', 'FR17 release order', 'HR releases to faculty before the VP approved', 'HTTP 409 (blocked)', async () => `HTTP ${(await act(hr, 'releaseNext', { periodId: 'p3' })).status}${(await act(hr, 'releaseNext', { periodId: 'p3' })).status === 409 ? ' (blocked)' : ''}`);
  await tc('TC-20', 'FR17 governance', 'VP returns the results to HR with a reason', { stage: 'hr', approvals: 0, hrNotified: true }, async () => {
    await act(vp, 'returnToHR', { periodId: 'p3', reason: 'Dean ratings for SIT look incomplete' });
    const p = sql.prepare("SELECT release_stage, approvals FROM periods WHERE id='p3'").get();
    const n = sql.prepare("SELECT count(*) n FROM notifications WHERE user_id='hr' AND text LIKE '%returned the results%'").get().n;
    return { stage: p.release_stage, approvals: p.approvals ? JSON.parse(p.approvals).length : 0, hrNotified: n > 0 };
  });
  await tc('TC-21', 'FR17 release order', 'HR sends again, VP approves, HR releases', 'HTTP 200 released', async () => {
    await act(hr, 'releaseNext', { periodId: 'p3' }); await act(vp, 'approveRelease', { periodId: 'p3' });
    const r = await act(hr, 'releaseNext', { periodId: 'p3' }); return `HTTP ${r.status} ${r.data.result?.stage === 'faculty' ? 'released' : ''}`.trim();
  });

  // Policy versioning (dynamic rules without code changes)
  await tc('TC-22', 'Policy versioning', 'HR changes the bands: a closed period, an open period somebody already answered in, and the next period', { closed: 3.51, openWithAnswers: 3.51, next: 3.6, version: 1 }, async () => {
    const r = await act(hr, 'setPolicy', { policy: { ...L.DEFAULT_POLICY, bands: [3.6, 3.0, 2.5] }, reason: 'Validation test: new HRMC bands' });
    const closed = JSON.parse(sql.prepare("SELECT policy FROM periods WHERE id='p1'").get().policy).bands[0];
    const open = JSON.parse(sql.prepare("SELECT policy FROM periods WHERE id='p4'").get().policy).bands[0];
    const id = (await act(hr, 'createPeriod', { name: 'Policy test', deadline: '2099-01-01', depts: ['SOL'] })).data.result.id;
    const next = JSON.parse(sql.prepare('SELECT policy FROM periods WHERE id=?').get(id).policy).bands[0];
    await act(hr, 'closePeriod', { periodId: id });
    return { closed, openWithAnswers: open, next, version: r.data.result?.version };
  });
  await tc('TC-23', 'Policy governance', 'A policy change without a reason', 'HTTP 400', async () => `HTTP ${(await act(hr, 'setPolicy', { policy: { ...L.DEFAULT_POLICY, lowItem: 2.8 }, reason: '' })).status}`);
  await tc('TC-24', 'Confidentiality (FR14)', 'A released period evaluated under the earlier minimum of 50 students, then a period without it: does the teacher see the student comments, word for word?', ['hidden', 'shown'], async () => {
    await act(hr, 'setPolicy', { policy: { ...L.DEFAULT_POLICY, bands: [3.6, 3.0, 2.5] }, reason: 'Validation test: anonymity' });
    const { buildSeed: seed } = await import('../src/lib/seed.js'), { viewFor: view } = await import('../server/view.js'), { encryptText } = await import('../server/secrets.js');
    return [50, null].map((minAnonymity) => {
      const d = seed(), p = d.periods.find((x) => x.id === 'p4'); Object.assign(p, { status: 'closed', releaseStage: 'faculty', policy: { ...L.DEFAULT_POLICY, ...(minAnonymity && { minAnonymity }) } });
      for (const t of d.tasks) if (t.response) t.response.comment = t.periodId === 'p4' && t.group === 'ST' ? encryptText('A comment') : null;
      const st = view(d, d.users.find((u) => u.id === 'fac_a1')).tasks.filter((t) => t.periodId === 'p4' && t.group === 'ST' && t.targetId === 'fac_a1' && t.response);
      return st.length && st.every((t) => t.response.comment == null) ? 'hidden' : 'shown';
    });
  });

  // FR4 dynamic forms
  await tc('TC-25', 'FR4 form versioning', 'A form already answered: revise it, old answers keep their version', { newVersion: 2, oldAnswersUnchanged: true }, async () => {
    const d = (await call('/api/data', { cookie: hr })).data;
    const used = d.tasks.find((t) => t.response?.instrumentId)?.response.instrumentId;
    const before = sql.prepare('SELECT count(*) n FROM responses WHERE instrument_id = ?').get(used).n;
    const r = await act(hr, 'reviseForm', { instrumentId: used });
    const after = sql.prepare('SELECT count(*) n FROM responses WHERE instrument_id = ?').get(used).n;
    const v = sql.prepare('SELECT version FROM instruments WHERE id = ?').get(r.data.result.id).version;
    return { newVersion: v, oldAnswersUnchanged: before === after };
  }, (a) => a.newVersion >= 2 && a.oldAnswersUnchanged);

  // Data import validation
  const csv = ['section code,subject,teacher email,student ID,student name,student UB email',
    'VT-1,Validation Subject,fac_a1@ubaguio.edu,99990001,Val One,99990001@s.ubaguio.edu',
    'VT-1,Validation Subject,fac_a1@ubaguio.edu,99990001,Val One,99990001@s.ubaguio.edu',
    'VT-1,Validation Subject,fac_a1@ubaguio.edu,99990002,Val Two,99990002@gmail.com',
    'VT-1,,fac_a1@ubaguio.edu,99990003,Val Three,99990003@s.ubaguio.edu'].join('\n');
  await tc('TC-26', 'Data validation', 'Check a file with 1 duplicate, 1 non-UB email and 1 missing subject', { duplicates: 1, errors: 2, savedNothing: true }, async () => {
    const before = sql.prepare('SELECT count(*) n FROM sections').get().n;
    const r = (await act(hr, 'importClassList', { csv, dept: 'A', preview: true })).data.result;
    return { duplicates: r.duplicates, errors: r.errorCount, savedNothing: sql.prepare('SELECT count(*) n FROM sections').get().n === before };
  });
  await tc('TC-27', 'Data validation', 'Import the same file: good rows saved, bad rows skipped', { classes: 1, students: 1, skipped: 2 }, async () => {
    const r = (await act(hr, 'importClassList', { csv, dept: 'A' })).data.result;
    return { classes: r.created, students: r.accounts, skipped: r.errorCount };
  });

  // Evaluation integrity
  const sd = (await call('/api/data', { cookie: student })).data;
  const openPeriod = sd.periods.find((x) => x.status === 'open');
  const open = sd.tasks.find((t) => t.periodId === openPeriod.id && !t.response);
  const ins = open && L.formForTask(sd, open);
  const answers = ins ? Object.fromEntries(ins.items.map((it) => [it.criterionId, 3])) : {};
  await tc('TC-28', 'Deadline', 'A student submits after the deadline has passed', 'HTTP 409 (rejected)', async () => {
    const old = openPeriod.deadline;
    await act(hr, 'setPeriodDeadline', { periodId: openPeriod.id, deadline: '2020-01-01' });
    const r = await act(student, 'submitEvaluation', { taskId: open.id, answers, comment: '' });
    await act(hr, 'setPeriodDeadline', { periodId: openPeriod.id, deadline: old });
    return `HTTP ${r.status}${r.status === 409 ? ' (rejected)' : ''}`;
  });
  await tc('TC-29', 'Duplicate submission', 'A student submits the same evaluation twice', ['HTTP 200', 'HTTP 409'], async () => {
    const a = await act(student, 'submitEvaluation', { taskId: open.id, answers, comment: 'Validation comment: clear lessons' });
    const b = await act(student, 'submitEvaluation', { taskId: open.id, answers, comment: '' });
    return [`HTTP ${a.status}`, `HTTP ${b.status}`];
  });
  await tc('TC-30', 'Encryption (NFR)', 'The comment as stored in the database file', 'encrypted (no readable text)', () => {
    const row = sql.prepare('SELECT comment FROM responses WHERE task_id = ?').get(open.id);
    return row?.comment && !row.comment.includes('clear lessons') ? 'encrypted (no readable text)' : 'readable';
  });

  // FR20 audit
  await tc('TC-31', 'FR20 audit trail', 'Policy change is logged with before -> after values and reason', 'logged', () => {
    const row = sql.prepare("SELECT detail FROM audit_log WHERE action='setPolicy' ORDER BY id LIMIT 1").get();
    return row && row.detail.includes('→') && row.detail.includes('reason:') ? 'logged' : 'missing';
  });
  await tc('TC-32', 'FR20 audit integrity', 'Verify the audit log hash chain', 'intact', async () => ((await call('/api/audit/verify', { cookie: hr })).data.ok ? 'intact' : 'broken'));
  await tc('TC-33', 'FR20 audit integrity', 'Someone edits an audit entry directly in the database', 'tampering detected at that entry', async () => {
    const id = sql.prepare("SELECT id FROM audit_log WHERE action='setPolicy' ORDER BY id LIMIT 1").get().id;
    sql.prepare("UPDATE audit_log SET detail = 'edited by hand' WHERE id = ?").run(id);
    const r = (await call('/api/audit/verify', { cookie: hr })).data;
    return !r.ok && r.firstBad.id === id ? 'tampering detected at that entry' : JSON.stringify(r);
  });
  /* ---------------- Part C: dynamic computation engine (formulas as data) ---------------- */
  const F = await import('../src/lib/formula.js');
  const base = { method: 'WEIGHTED_AVERAGE', components: [{ group: 'ST', weight: 40, aggregation: 'SECTION_AVERAGE' }, { group: 'DEAN', weight: 40, aggregation: 'AVERAGE' }, { group: 'CHAIR', weight: 20, aggregation: 'AVERAGE' }], expression: '', missing: 'REWEIGHT', minGroups: 1, participation: { percent: 50, plusOne: true }, rounding: { decimals: 2, method: 'HALF_UP' } };
  const S = { ST: 4.3, DEAN: 4.5, CHAIR: 4.1 };
  const w = (a, b, c) => ({ ...base, components: [{ ...base.components[0], weight: a }, { ...base.components[1], weight: b }, { ...base.components[2], weight: c }] });
  await tc('TC-34', 'Dynamic formula: weights', 'Same answers, 40/40/20 then 30/50/20 (configuration only)', [4.34, 4.36], () => [F.computeFinal(w(40, 40, 20), S).final, F.computeFinal(w(30, 50, 20), S).final]);
  await tc('TC-35', 'Dynamic formula: method', 'Average the evaluator-group means equally to produce one overall score', 4.3, () => F.computeFinal({ ...base, method: 'AVERAGE' }, S).final);
  await tc('TC-168', 'Separate group averages', 'Compute each evaluator group independently; a missing group does not block the others and no overall score is returned', { final: null, status: 'separate', groupResults: { ST: 4.3, DEAN: null, CHAIR: 4.1 }, valid: true }, () => {
    const f = { ...base, method: 'SEPARATE_AVERAGES', missing: '', minGroups: 0 };
    const r = F.computeFinal(f, { ...S, DEAN: null });
    return { final: r.final, status: r.status, groupResults: r.groupResults, valid: F.validateFormula(f).length === 0 };
  });
  await tc('TC-36', 'Dynamic formula: missing group', 'Dean missing: re-weight / invalidate / count as zero / use the others\' average', [4.23, null, 2.54, 4.22], () => ['REWEIGHT', 'INVALIDATE', 'ZERO', 'SUBSTITUTE_MEAN'].map((m) => F.computeFinal({ ...base, missing: m }, { ...S, DEAN: null }).final));
  await tc('TC-37', 'Dynamic formula: custom expression', 'Expression 0.3*ST + 0.5*DEAN + 0.2*CHAIR', 4.36, () => F.computeFinal({ ...base, method: 'CUSTOM', missing: 'INVALIDATE', expression: '0.3*ST + 0.5*DEAN + 0.2*CHAIR' }, S).final);
  await tc('TC-38', 'Security: no code execution', 'Expressions with code: process.exit(), constructor(1), ST.constructor, __proto__', 'all rejected', () => (['process.exit()', 'constructor(1)', 'ST.constructor', '__proto__', 'require("fs")'].every((x) => { try { F.parseExpression(x, ['ST']); return false; } catch { return true; } }) ? 'all rejected' : 'one was accepted'));
  await tc('TC-39', 'Dynamic formula: rounding', '3.465 half up / half even, 3.469 down, 3.461 up; 3.4567 to 3 decimals', [3.47, 3.46, 3.46, 3.47, 3.457], () => [F.roundBy(3.465, 2, 'HALF_UP'), F.roundBy(3.465, 2, 'HALF_EVEN'), F.roundBy(3.469, 2, 'DOWN'), F.roundBy(3.461, 2, 'UP'), F.roundBy(3.4567, 3, 'HALF_UP')]);
  await tc('TC-40', 'Formula validation', 'Weights total 90%; a group with no form for this category', 2, () => F.validateFormula({ ...w(40, 30, 20) }, { allowedGroups: ['ST', 'DEAN', 'CHAIR'] }).length + F.validateFormula({ ...base, components: [...base.components.slice(0, 2), { group: 'NTPHEAD', weight: 20, aggregation: 'AVERAGE' }] }, { allowedGroups: ['ST', 'DEAN', 'CHAIR'] }).length, (n) => n === 2);
  await tc('TC-56', 'Formula conditions', 'Safe IF and comparison operators choose a result from configured score conditions', 4.3, () => F.computeFinal({ ...base, method: 'CUSTOM', components: [base.components[0]], expression: 'if(ST >= 4, ST, 2)', missing: 'INVALIDATE' }, { ST: 4.3 }).final);
  await tc('TC-57', 'Score transformation', 'Transform a group score before weighted computation', 3.48, () => F.computeFinal({ ...base, components: [{ ...base.components[0], transform: 'X / 2' }, ...base.components.slice(1)] }, S).final);
  await tc('TC-58', 'Formula participation', 'A formula can count a class at 50% without the legacy plus-one policy', { valid: true, score: 3.5 }, () => {
    const d = scenario({ students: 40, answered: 20 });
    d.periods[0].formulas = { COLLEGE_FACULTY: { ...L.defaultFormula(d.rules.COLLEGE_FACULTY), participation: { percent: 50, plusOne: false } } };
    const r = L.computeTarget(d, 'P', 'T');
    return { valid: r.groups.ST.score != null, score: r.groups.ST.score };
  });

  const before = (await call('/api/data', { cookie: hr })).data;
  const p1Before = L.computeTarget(before, 'p1', 'fac_a1').final;
  let fxId;
  await tc('TC-41', 'Formula approval workflow', 'Draft → activate without approval → submit without basis → HR approves own → VP approves → HR activates; retain the selected method', { workflow: ['409', '400', '403', '200', '200'], savedMethod: 'AVERAGE' }, async () => {
    const d = await act(hr, 'saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', config: { ...base, name: 'College faculty (simple average)', method: 'AVERAGE' } });
    fxId = d.data.result.id;
    const a = (await act(hr, 'activateFormula', { id: fxId })).status;
    const b = (await act(hr, 'submitFormula', { id: fxId, basis: '' })).status;
    await act(hr, 'submitFormula', { id: fxId, basis: 'Validation test: committee resolution no. 3' });
    const c = (await act(hr, 'approveFormula', { id: fxId })).status;
    const e = (await act(vp, 'approveFormula', { id: fxId })).status;
    const f = (await act(hr, 'activateFormula', { id: fxId })).status;
    const savedMethod = (await call('/api/data', { cookie: hr })).data.formulas.find((x) => x.id === fxId).config.method;
    return { workflow: [a, b, c, e, f].map(String), savedMethod };
  });
  await tc('TC-42', 'Formula versioning', 'After activating the new formula: a closed period keeps its rating; the open period with answers keeps its formula', { closedUnchanged: true, openKept: true }, async () => {
    const after = (await call('/api/data', { cookie: hr })).data;
    const open = after.periods.find((x) => x.status === 'open');
    return { closedUnchanged: L.computeTarget(after, 'p1', 'fac_a1').final === p1Before, openKept: !Object.values(open.formulas || {}).some((x) => x.id === fxId) };
  });
  await tc('TC-43', 'Formula versioning', 'A period created after activation uses the new version', 'new version', async () => {
    const r = await act(hr, 'createPeriod', { name: 'AY 2027-28 Term 1 (validation)', deadline: '2099-12-31' });
    const d = (await call('/api/data', { cookie: hr })).data;
    return d.periods.find((x) => x.id === r.data.result.id).formulas?.COLLEGE_FACULTY?.id === fxId ? 'new version' : 'old version';
  });
  await tc('TC-44', 'Formula governance', 'Approved/active formula edited directly; weights page edit of a formula category', ['HTTP 409', 'HTTP 409'], async () => [
    `HTTP ${(await act(hr, 'saveFormulaDraft', { id: fxId, config: base })).status}`,
    `HTTP ${(await act(hr, 'setGroupWeight', { targetType: 'COLLEGE_FACULTY', group: 'ST', weight: 50 })).status}`,
  ]);
  await tc('TC-45', 'Stored results', 'Close the open period: every result stored with formula version; stored = recomputed', { stored: true, allMatch: true }, async () => {
    const d0 = (await call('/api/data', { cookie: hr })).data;
    const open = d0.periods.find((x) => x.status === 'open' && !/validation/.test(x.name));
    await act(hr, 'closePeriod', { periodId: open.id });
    const d = (await call('/api/data', { cookie: hr })).data;
    const rows = d.results.filter((r) => r.periodId === open.id);
    return { stored: rows.length > 0 && rows.every((r) => r.data.formula && 'version' in r.data.formula && Array.isArray(r.data.steps)), allMatch: rows.every((r) => L.computeTarget(d, open.id, r.targetId).final === r.data.final) };
  });
  await tc('TC-46', 'Formula condition', 'A department-only formula (Business, SBAA) applies to its teachers only', { sbaa: 'department formula', sit: 'general formula' }, async () => {
    const x = (await act(hr, 'saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', dept: 'B', config: { ...w(50, 30, 20), name: 'College faculty (SBAA)' } })).data.result.id;
    await act(hr, 'submitFormula', { id: x, basis: 'Validation test: SBAA policy' }); await act(vp, 'approveFormula', { id: x }); await act(hr, 'activateFormula', { id: x });
    const r = await act(hr, 'createPeriod', { name: 'AY 2027-28 Term 2 (validation)', deadline: '2099-12-31' });
    const d = (await call('/api/data', { cookie: hr })).data;
    const fB = L.formulaFor(d, r.data.result.id, 'COLLEGE_FACULTY', 'B'), fA = L.formulaFor(d, r.data.result.id, 'COLLEGE_FACULTY', 'A');
    return { sbaa: fB.id === x ? 'department formula' : 'other', sit: fA.id === fxId ? 'general formula' : 'other' };
  });
  await tc('TC-47', 'No built-in formula', 'HR makes College faculty 50% Students + 50% Dean (no Chair) and Basic Ed an equal average; the server restarts', { college: { ST: 50, DEAN: 50 }, basicEdUnchanged: true }, async () => {
    const { upgradeData } = await import('../server/upgrade.js');
    const db = structuredClone((await call('/api/data', { cookie: hr })).data);
    db.rules.COLLEGE_FACULTY = { ST: 50, DEAN: 50 };
    db.rules.BASICED_TEACHER = { ST: null, PRIN: null, APRIN: null, SHEAD: null };
    db.formulas = [...(db.formulas || []), { id: 'x1', key: 'COLLEGE_FACULTY', targetType: 'COLLEGE_FACULTY', status: 'active', version: 9, config: {}, meta: {} }, { id: 'x2', key: 'BASICED_TEACHER', targetType: 'BASICED_TEACHER', status: 'active', version: 1, config: {}, meta: {} }];
    upgradeData(db);
    return { college: db.rules.COLLEGE_FACULTY, basicEdUnchanged: Object.values(db.rules.BASICED_TEACHER).every((x) => x == null) };
  });
  await tc('TC-48', 'Blank formula', 'HR starts a blank formula and tries to send it without choosing anything', 'HTTP 400 (must choose method, groups and missing-group rule)', async () => {
    const r = await act(hr, 'saveFormulaDraft', { targetType: 'NTP_STAFF', config: { name: 'Blank', method: '', components: [], missing: '' } });
    const s = await act(hr, 'submitFormula', { id: r.data.result.id, basis: 'Validation test: blank formula' });
    return s.status === 400 && /method/i.test(s.data.error) && /group/i.test(s.data.error) ? 'HTTP 400 (must choose method, groups and missing-group rule)' : `HTTP ${s.status}: ${s.data.error}`;
  });
  /* ---------------- Part D: ideas from similar systems ---------------- */
  const C = await import('../src/lib/comments.js');
  const COMMENTS = ['Very clear explanation and approachable.', 'Always late and does not return our quizzes.', 'Magaling magturo pero minsan late.', 'Hindi malinaw ang paliwanag.', 'She is never late and always prepared.', 'N/A'];
  await tc('TC-49', 'Comment topics', 'English, Filipino and Taglish comments: what each one mentions', [['clarity', 'approach'], ['feedback', 'punctuality'], ['clarity', 'punctuality'], ['clarity'], ['punctuality', 'preparation'], []], () => COMMENTS.map((c) => C.topicsOf(c)));
  await tc('TC-50', 'Comment topics', 'A sarcastic complaint ("Magaling talaga magturo para bumagsak."): what evalU says about it; and many comments summed up', { topics: ['clarity'], toneJudged: false, summary: { total: 6, first: 'Clarity of teaching (3)' } }, () => {
    const s = C.summarizeTopics(COMMENTS);
    return { topics: C.topicsOf('Magaling talaga magturo para bumagsak.'), toneJudged: Object.keys(C).some((k) => /sentiment|analyze/i.test(k)), summary: { total: s.total, first: `${s.topics[0].label} (${s.topics[0].count})` } };
  });

  /* ---------------- Part E: algorithm-independent computation (computation modules) ---------------- */
  const LOW = { ST: 3.8, DEAN: 2.0, CHAIR: 3.6 }; // one low group
  await tc('TC-51', 'Computation modules', 'Same answers (Dean low), 40/40/20 with weighted average, geometric mean, harmonic mean', [3.04, 2.91, 2.77],
    () => ['WEIGHTED_AVERAGE', 'GEOMETRIC_MEAN', 'HARMONIC_MEAN'].map((m) => F.computeFinal({ ...base, method: m }, LOW).final));
  await tc('TC-52', 'Computation modules', '"Count it as 0" with a harmonic mean (would divide by zero); with a geometric mean (every rating would be 0)', 2,
    () => ['HARMONIC_MEAN', 'GEOMETRIC_MEAN'].filter((m) => F.validateFormula({ ...base, method: m, missing: 'ZERO' }).some((e) => /does not work/.test(e))).length, (n) => n === 2);
  await tc('TC-53', 'Plug-in architecture', 'A new module ("lowest group rating") is registered without changing the engine; an incomplete module is refused', { accepted: true, final: 2, valid: true, incompleteRefused: true }, () => {
    F.registerMethod({ id: 'TEST_LOWEST', label: 'Lowest group (test module)', missingRules: ['REWEIGHT', 'INVALIDATE'], compute: (items) => ({ raw: Math.min(...items.map((x) => x.value)), how: `lowest of ${items.map((x) => x.value).join(', ')}` }), words: () => 'Final rating = the lowest group rating', symbols: (cs) => `F = min(${cs.map((c) => c.group).join(', ')})` });
    let incompleteRefused = false;
    try { F.registerMethod({ id: 'TEST_BROKEN', label: 'No compute' }); } catch { incompleteRefused = true; }
    const f = { ...base, method: 'TEST_LOWEST' };
    return { accepted: 'TEST_LOWEST' in F.METHODS, final: F.computeFinal(f, LOW).final, valid: F.validateFormula(f).length === 0, incompleteRefused };
  });
  let fx2;
  await tc('TC-54', 'Effective period', 'An approved geometric-mean formula set to "start with the next period"; then HR creates the next period', { whileScheduled: 'old formula in use', newPeriod: 'new formula', oldVersion: 'archived' }, async () => {
    fx2 = (await act(hr, 'saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', config: { ...base, name: 'College faculty (geometric mean)', method: 'GEOMETRIC_MEAN' } })).data.result.id;
    await act(hr, 'submitFormula', { id: fx2, basis: 'Validation test: policy for next school year' });
    await act(vp, 'approveFormula', { id: fx2 });
    await act(hr, 'activateFormula', { id: fx2, when: 'next' });
    const d1 = (await call('/api/data', { cookie: hr })).data;
    const whileScheduled = L.activeFormula(d1, 'COLLEGE_FACULTY')?.id === fxId && d1.formulas.find((x) => x.id === fx2).status === 'scheduled' && !d1.periods.some((p) => p.formulas?.COLLEGE_FACULTY?.id === fx2);
    const r = await act(hr, 'createPeriod', { name: 'AY 2028-29 Term 1 (validation)', deadline: '2099-12-31' });
    const d2 = (await call('/api/data', { cookie: hr })).data;
    return {
      whileScheduled: whileScheduled ? 'old formula in use' : 'changed too early',
      newPeriod: d2.periods.find((x) => x.id === r.data.result.id).formulas?.COLLEGE_FACULTY?.id === fx2 ? 'new formula' : 'old formula',
      oldVersion: d2.formulas.find((x) => x.id === fxId).status,
    };
  });
  await tc('TC-59', 'Effective dates', 'An approved formula is only applied to periods starting inside its configured date window', { before: false, during: true }, async () => {
    const config = { method: 'AVERAGE', components: [{ group: 'NTPSTAFF', aggregation: 'AVERAGE' }], missing: 'REWEIGHT', minGroups: 1, participation: { percent: 50, plusOne: true }, rounding: { decimals: 2, method: 'HALF_UP' }, effectiveFrom: '2099-01-01', effectiveUntil: '2099-12-31', name: 'Non-teaching head dated formula' };
    const draft = await act(hr, 'saveFormulaDraft', { targetType: 'NTP_HEAD', config });
    if (!draft.data.result) return { draftError: draft.data.error };
    const id = draft.data.result.id;
    const submit = await act(hr, 'submitFormula', { id, basis: 'Validation test: effective dates' });
    if (submit.status !== 200) return { submitError: submit.data.error };
    const approve = await act(vp, 'approveFormula', { id });
    if (approve.status !== 200) return { approvalError: approve.data.error };
    const schedule = await act(hr, 'activateFormula', { id, when: 'next' });
    if (schedule.status !== 200) return { scheduleError: schedule.data.error };
    const before = await act(hr, 'createPeriod', { name: 'AY 2098-99 Term 1 (date validation)', startsOn: '2098-12-01', deadline: '2098-12-31' });
    const during = await act(hr, 'createPeriod', { name: 'AY 2099-00 Term 1 (date validation)', startsOn: '2099-02-01', deadline: '2099-02-28' });
    if (!before.data.result || !during.data.result) return { beforeError: before.data.error, duringError: during.data.error };
    const d = (await call('/api/data', { cookie: hr })).data;
    return {
      before: !!d.periods.find((p) => p.id === before.data.result.id).formulas?.NTP_HEAD,
      during: d.periods.find((p) => p.id === during.data.result.id).formulas?.NTP_HEAD?.id === id,
    };
  });
  await tc('TC-55', 'Reproducible results', 'Close a period computed with an approved formula; recompute it with its formula and algorithm versions', { keepsFormula: true, keepsAlgorithmVersion: true, keepsApproval: true, allSame: true }, async () => {
    const d0 = (await call('/api/data', { cookie: hr })).data;
    const p = d0.periods.find((x) => x.status === 'open' && x.formulas?.COLLEGE_FACULTY?.id === fxId);
    await act(hr, 'closePeriod', { periodId: p.id });
    const d = (await call('/api/data', { cookie: hr })).data;
    const rows = d.results.filter((r) => r.periodId === p.id && r.data.formula.key === 'COLLEGE_FACULTY');
    const again = (r) => F.computeFinal(r.data.formula, Object.fromEntries(Object.entries(r.data.groups).map(([g, x]) => [g, x.score ?? null]))).final;
    return {
      keepsFormula: rows.length > 0 && rows.every((r) => r.data.formula.id === fxId && r.data.formula.method === 'AVERAGE' && Array.isArray(r.data.formula.components)),
      keepsAlgorithmVersion: rows.length > 0 && rows.every((r) => r.data.formula.methodVersion === 1),
      keepsApproval: rows.every((r) => r.data.formula.approvedBy && r.data.formula.approvedAt && r.data.formula.basis),
      allSame: d.results.filter((r) => Array.isArray(r.data.formula?.components)).every((r) => again(r) === r.data.final),
    };
  });
  await tc('TC-60', 'HR-configurable evaluator groups', 'HR adds a Department Head group and assigns it to a staff account; the catalog and membership persist', { group: true, membership: true }, async () => {
    const added = await act(hr, 'addEvaluatorGroup', { name: 'Department Head', targetTypes: ['COLLEGE_FACULTY'] });
    if (added.status !== 200) return { addError: added.data.error };
    const created = await act(hr, 'createUser', {
      name: 'Sample Department Head', username: 'sample_dept_head', email: 'sample.dept.head@ubaguio.edu',
      role: 'TP', position: 'faculty', dept: 'A', evaluatorGroupIds: [added.data.result.id],
    });
    if (created.status !== 200) return { createError: created.data.error };
    const d = (await call('/api/data', { cookie: hr })).data;
    return {
      group: d.evaluatorGroups.some((g) => g.id === added.data.result.id && g.name === 'Department Head'),
      membership: d.users.some((u) => u.id === created.data.result.id && u.evaluatorGroupIds.includes(added.data.result.id)),
    };
  });
  await tc('TC-61', 'Evaluator group access control', 'A student cannot add an evaluator group; HR cannot apply a group to an unknown category', { student: 403, invalidCategory: 400 }, async () => ({
    student: (await act(student, 'addEvaluatorGroup', { name: 'Restricted Group', targetTypes: ['COLLEGE_FACULTY'] })).status,
    invalidCategory: (await act(hr, 'addEvaluatorGroup', { name: 'Invalid Category Group', targetTypes: ['UNKNOWN'] })).status,
  }));
  await tc('TC-62', 'Versioned computation modules', 'A new algorithm version can be registered without changing the prior version used by saved formulas', { old: 3.5, new: 4, oldAgain: 3.5, duplicateRejected: true }, () => {
    const components = ['ST', 'DEAN'].map((group) => ({ group, aggregation: 'AVERAGE' }));
    const register = (version, compute) => F.registerMethod({
      id: 'VERSIONED_TEST', version, label: 'Versioned test', missingRules: ['REWEIGHT'], compute,
      words: () => 'Test formula', symbols: () => 'F = test',
    });
    register(1, (items) => ({ raw: items.reduce((sum, item) => sum + item.value, 0) / items.length, how: 'average' }));
    const oldFormula = { ...base, method: 'VERSIONED_TEST', methodVersion: 1, components, missing: 'REWEIGHT' };
    const scores = { ST: 3, DEAN: 4 };
    const old = F.computeFinal(oldFormula, scores).final;
    register(2, (items) => ({ raw: Math.max(...items.map((item) => item.value)), how: 'maximum' }));
    let duplicateRejected = false;
    try { register(1, () => ({ raw: 0 })); } catch { duplicateRejected = true; }
    return {
      old,
      new: F.computeFinal({ ...oldFormula, methodVersion: 2 }, scores).final,
      oldAgain: F.computeFinal(oldFormula, scores).final,
      duplicateRejected,
    };
  });
  let customEvaluateeId = '';
  let multiRoleUserId = '';
  await tc('TC-169', 'Dynamic evaluator and evaluatee roles', 'One person receives two evaluatee roles and assignments remain category-specific', { roles: 2, taskTypes: 2, computeTypes: 2 }, async () => {
    const role = await act(hr, 'addEvaluateeRole', { name: 'Validation Department Head', evaluatorGroupIds: ['DEAN'] });
    if (role.status !== 200) return { roleError: role.data.error };
    customEvaluateeId = role.data.result.id;
    const data = (await call('/api/data', { cookie: hr })).data;
    const form = await act(hr, 'createForm', { targetType: customEvaluateeId, group: 'DEAN' });
    if (form.status !== 200) return { formError: form.data.error };
    const item = await act(hr, 'addNewFormItem', { instrumentId: form.data.result.id, text: 'Validation role-specific indicator' });
    if (item.status !== 200) return { itemError: item.data.error };
    const use = await act(hr, 'useForm', { instrumentId: form.data.result.id });
    if (use.status !== 200) return { useError: use.data.error };
    const config = L.defaultFormula(data.rules[customEvaluateeId], L.policyFor(data));
    config.name = 'Validation Department Head';
    config.components = config.components.map((c) => ({ ...c, weight: 100 }));
    const formula = await act(hr, 'saveFormulaDraft', { targetType: customEvaluateeId, config });
    if (formula.status !== 200) return { formulaError: formula.data.error };
    const submit = await act(hr, 'submitFormula', { id: formula.data.result.id, basis: 'Validation test' });
    if (submit.status !== 200) return { submitError: submit.data.error };
    const approve = await act(vp, 'approveFormula', { id: formula.data.result.id });
    if (approve.status !== 200) return { approveError: approve.data.error };
    const activate = await act(hr, 'activateFormula', { id: formula.data.result.id, when: 'now' });
    if (activate.status !== 200) return { activateError: activate.data.error };
    const created = await act(hr, 'createUser', {
      name: 'Validation Multi-role Person', username: 'validation_multi_role', email: 'validation.multi.role@ubaguio.edu',
      role: 'TP', position: 'faculty', dept: 'A', evaluatorGroupIds: ['DEAN'], evaluateeTypeIds: ['COLLEGE_FACULTY', customEvaluateeId],
    });
    if (created.status !== 200) return { userError: created.data.error };
    multiRoleUserId = created.data.result.id;
    let periodId = (await call('/api/data', { cookie: hr })).data.periods.find((p) => p.status === 'open')?.id;
    if (!periodId) {
      const period = await act(hr, 'createPeriod', { name: 'AY 2098-2099 1st Semester', deadline: '2099-12-31' });
      if (period.status !== 200) return { periodError: period.data.error };
      periodId = period.data.result.id;
    }
    let d = (await call('/api/data', { cookie: hr })).data;
    for (const targetType of ['COLLEGE_FACULTY', customEvaluateeId]) {
      if (d.tasks.some((t) => t.periodId === periodId && t.targetId === multiRoleUserId && t.targetType === targetType)) continue;
      const added = await act(hr, 'addAssignment', { periodId, evaluatorId: 'dean_a', targetId: multiRoleUserId, targetType });
      if (added.status !== 200) return { assignmentError: added.data.error };
      d = (await call('/api/data', { cookie: hr })).data;
    }
    const tasks = d.tasks.filter((t) => t.targetId === multiRoleUserId);
    const computed = L.computeAll(d, periodId).filter((r) => r.targetId === multiRoleUserId);
    return {
      roles: d.users.find((u) => u.id === multiRoleUserId).evaluateeTypeIds.length,
      taskTypes: new Set(tasks.map((t) => t.targetType)).size,
      computeTypes: new Set(computed.map((r) => r.type)).size,
    };
  });
  await tc('TC-170', 'Predefined access profiles', 'Custom access role labels map to a fixed server permission profile; student access cannot create roles', { templateRole: 'NTP', customLabel: true, studentDenied: 403, studentTemplateDenied: 400 }, async () => {
    const profile = await act(hr, 'addAccessRole', { name: 'Validation Office Evaluator', template: 'NTP' });
    if (profile.status !== 200) return { profileError: profile.data.error };
    const created = await act(hr, 'createUser', {
      name: 'Validation Profile User', username: 'validation_profile_user', email: 'validation.profile.user@ubaguio.edu',
      accessRoleId: profile.data.result.id, position: 'staff', dept: 'A', evaluatorGroupIds: ['NTPSTAFF'], evaluateeTypeIds: [],
    });
    if (created.status !== 200) return { createError: created.data.error };
    const d = (await call('/api/data', { cookie: hr })).data;
    return {
      templateRole: d.users.find((u) => u.id === created.data.result.id).role,
      customLabel: d.accessRoles.some((r) => r.id === profile.data.result.id && r.name === 'Validation Office Evaluator' && r.template === 'NTP'),
      studentDenied: (await act(student, 'addAccessRole', { name: 'Unauthorized Profile', template: 'TP' })).status,
      studentTemplateDenied: (await act(hr, 'addAccessRole', { name: 'Invalid Student Profile', template: 'ST' })).status,
    };
  });
  await tc('TC-171', 'Role archival and history', 'Deleting roles with assignments archives them without removing account or task references', { evalRoleArchived: true, accountReferenceKept: true, taskReferenceKept: true, accessRoleArchived: true }, async () => {
    const evalRole = await act(hr, 'deleteEvaluateeRole', { roleId: customEvaluateeId });
    const accessRole = (await call('/api/data', { cookie: hr })).data.accessRoles.find((r) => r.name === 'Validation Office Evaluator');
    const delAccess = await act(hr, 'deleteAccessRole', { roleId: accessRole.id });
    const d = (await call('/api/data', { cookie: hr })).data;
    return {
      evalRoleArchived: evalRole.status === 200 && d.evaluateeRoles.some((r) => r.id === customEvaluateeId && r.active === false),
      accountReferenceKept: d.users.some((u) => u.id === multiRoleUserId && u.evaluateeTypeIds.includes(customEvaluateeId)),
      taskReferenceKept: d.tasks.some((t) => t.targetId === multiRoleUserId && t.targetType === customEvaluateeId),
      accessRoleArchived: delAccess.status === 200 && d.accessRoles.some((r) => r.id === accessRole.id && r.active === false),
    };
  });
  /* ---------------- Part G: how sure the results are, early warning, development follow-up, fixes ---------------- */
  const ST = await import('../src/lib/stats.js');
  // 10 enrolled, 6 answered 3.2, 3.4, 3.6, 3.0, 3.8, 3.6: mean 3.433, sd 0.2944, se = sd/sqrt(6) x sqrt(4/9) = 0.0801, t(5) = 2.571 -> 0.21
  await tc('TC-63', 'Margin of error (95%)', 'Class of 10, 6 answered (3.2, 3.4, 3.6, 3.0, 3.8, 3.6); then all 10 answered', [0.21, 0], () => [
    +ST.sampleStats([3.2, 3.4, 3.6, 3.0, 3.8, 3.6], 10).moe.toFixed(2), ST.sampleStats([3, 3, 4, 4, 3, 3, 4, 4, 3, 3], 10).moe]);
  // hand-worked: question variances 1.667 + 0.667 + 0.917 = 3.25, total variance 8.917 -> 3/2 x (1 - 3.25/8.917) = 0.95
  await tc('TC-64', "Form reliability (Cronbach's alpha)", '4 evaluations x 3 questions: (2,3,3) (3,3,4) (4,4,4) (1,2,2)', ['0.95', 'Excellent'], () => {
    const a = ST.cronbachAlpha([[2, 3, 3], [3, 3, 4], [4, 4, 4], [1, 2, 2]]); return [a.toFixed(2), ST.alphaLabel(a)];
  });
  await tc('TC-65', 'Participation forecast', 'Opened 10 days ago, 5 days left, class of 10 (needs 6): 3 answered; 5 answered; then who is warned', { three: 'at-risk 4', five: 'on-track 7', warned: ['dean', 'hr', 'teacher'] }, () => {
    const now = Date.now(), day = 86400000, iso = (t) => new Date(t).toISOString().slice(0, 10);
    const make = (answered) => {
      const db = { departments: [{ id: 'D', name: 'D', kind: 'college' }], users: [{ id: 'T', name: 'Teacher', role: 'TP', position: 'faculty', dept: 'D', active: true }, { id: 'DN', name: 'Dean', role: 'TP', position: 'dean', dept: 'D', active: true }, { id: 'H', name: 'HR', role: 'HR', position: 'hr', active: true }],
        sections: [{ id: 'S', code: 'S-1', subject: 'Subject', facultyId: 'T', dept: 'D', studentIds: [] }], tasks: [], notifications: [], rules: {}, policies: [],
        periods: [{ id: 'P', name: 'Term', status: 'open', deadline: iso(now + 5 * day), openedAt: new Date(now - 10 * day).toISOString(), releaseStage: 'hr', approvals: [] }] };
      for (let i = 0; i < 10; i++) { db.users.push({ id: `s${i}`, name: `s${i}`, role: 'ST', position: 'student', dept: 'D', active: true }); db.sections[0].studentIds.push(`s${i}`); db.tasks.push({ id: `t${i}`, periodId: 'P', evaluatorId: `s${i}`, targetId: 'T', group: 'ST', sectionId: 'S', response: i < answered ? { answers: { q: 3 }, weights: { q: 1 } } : null }); }
      return db;
    };
    const f3 = L.participationForecast(make(3), 'P', 'S', now), f5 = L.participationForecast(make(5), 'P', 'S', now);
    const db = make(3); L.forecastWarnings(db, 'P', now);
    const who = { T: 'teacher', DN: 'dean', H: 'hr' };
    return { three: `${f3.status} ${f3.projected}`, five: `${f5.status} ${f5.projected}`, warned: [...new Set(db.notifications.map((n) => who[n.userId]))].sort() };
  });
  let planId;
  await tc('TC-66', 'Development follow-up', 'Dean A makes a plan for Secretary A (Fair in AY 2025-26 Term 1); another dean, a teacher and a student try; Secretary A reads it; HR closes it',
    ['dean of the department: 200', 'dean of another department: 403', 'teacher: 403', 'student: 403', 'secretary sees it: true', 'other teacher sees it: false', 'confirmed read: true', 'closed as improved: true'], async () => {
      const deanA = await login('dean_a'), deanB = await login('dean_b'), secA = await login('sec_a'), facA2 = await login('fac_a2');
      const d0 = (await call('/api/data', { cookie: hr })).data;
      const target = d0.users.find((u) => u.username === 'sec_a').id;
      const body = { targetId: target, periodId: 'p2', areas: ['Work behavior and attitude'], actions: 'Coaching on work attitude with the office head; seminar in January.', reviewBy: '2027-04-30' };
      const r = await act(deanA, 'createPlan', body);
      planId = r.data.result?.id;
      const b = await act(deanB, 'createPlan', body), t = await act(fac, 'createPlan', body), s = await act(student, 'createPlan', body);
      const sees = (c) => call('/api/data', { cookie: c }).then((x) => x.data.plans.some((p) => p.id === planId));
      const own = await sees(secA), other = await sees(facA2);
      await act(secA, 'acknowledgePlan', { id: planId, note: 'I will attend the January seminar.' });
      const read = !!(await call('/api/data', { cookie: hr })).data.plans.find((p) => p.id === planId).acknowledgedAt;
      await act(hr, 'closePlan', { id: planId, outcome: 'improved', note: 'Validation test' });
      const closed = (await call('/api/data', { cookie: hr })).data.plans.find((p) => p.id === planId);
      return [`dean of the department: ${r.status}`, `dean of another department: ${b.status}`, `teacher: ${t.status}`, `student: ${s.status}`, `secretary sees it: ${own}`, `other teacher sees it: ${other}`, `confirmed read: ${read}`, `closed as improved: ${closed.status === 'closed' && closed.outcome === 'improved'}`];
    });
  await tc('TC-67', 'Development follow-up', "The plan's follow-up compares the next period with a rating (AY 2025-26 Term 2) with the plan's period", 'next period found, change = after - before', async () => {
    const d = await whole(hr); // the plan's page loads its periods
    const plan = d.plans.find((p) => p.id === planId);
    const pr = L.planProgress(d, plan);
    const before = L.computeTarget(d, 'p2', plan.targetId).final, after = L.computeTarget(d, 'p3', plan.targetId).final;
    return pr.next?.id === 'p3' && pr.before === before && pr.after === after && Math.abs(pr.change - (after - before)) < 1e-9 ? 'next period found, change = after - before' : JSON.stringify(pr);
  });
  await tc('TC-68', 'Fix DEF-01: comment limit', 'Submit with a 2,001-character comment, then 2,000', ['HTTP 400 with the limit in the message', 'HTTP 200'], async () => {
    // an open test period that has already started (a new one may be refused by the formula effective dates)
    const today = L.today();
    const per = (await call('/api/data', { cookie: hr })).data.periods.find((p) => p.status === 'open' && /(validation)/.test(p.name) && (!p.startDate || p.startDate <= today) && p.deadline >= today);
    if (!per) return ['no open test period'];
    // classes belong to a semester: give that semester a class with this student
    await act(hr, 'importClassList', { dept: 'A', term: L.termOf(per.name), csv: 'TC68,Comment test,fac_a1@ubaguio.edu,st_a07@s.ubaguio.edu' });
    const c = await login('st_a07');
    const d = (await call('/api/data', { cookie: c })).data;
    const t = d.tasks.find((x) => x.periodId === per.id && !x.response && x.group === 'ST');
    if (!t) return ['no open evaluation for this student'];
    const ans = Object.fromEntries(L.formForTask(d, t).items.map((it) => [it.criterionId, 3]));
    const a = await act(c, 'submitEvaluation', { taskId: t.id, answers: ans, comment: 'x'.repeat(2001) });
    const b = await act(c, 'submitEvaluation', { taskId: t.id, answers: ans, comment: 'x'.repeat(2000) });
    return [a.status === 400 && /2,000/.test(a.data.error) ? 'HTTP 400 with the limit in the message' : `HTTP ${a.status} ${a.data.error}`, `HTTP ${b.status}`];
  });
  await tc('TC-69', 'Fix DEF-02: empty form', 'HR creates a Program-Chair form for Dentistry with no questions; which form do Dentistry teachers get?', "UB's general form until the new form has a question", async () => {
    const r = await act(hr, 'createForm', { targetType: 'COLLEGE_FACULTY', group: 'CHAIR', dept: 'SOD' });
    const d = (await call('/api/data', { cookie: hr })).data;
    const used = L.instrumentFor(d, 'COLLEGE_FACULTY', 'CHAIR', 'SOD');
    return used && used.id !== r.data.result.id && used.items.length > 0 ? "UB's general form until the new form has a question" : `form in use: ${used?.id} (${used?.items.length} items)`;
  });
  await tc('TC-70', 'Fix DEF-06: large class list', 'Check a 3,000-row class list (about 330 KB); then a 5 MB one', ['HTTP 200, 3000 rows read', 'HTTP 413 with a message'], async () => {
    const rows = ['section code,subject,teacher name,teacher email,student ID,student name,student UB email'];
    for (let i = 0; i < 600; i++) for (let k = 1; k <= 5; k++) rows.push(`BIG-${k},Big Subject ${k},Big Teacher ${k},big.teacher${k}@ubaguio.edu,bg${String(i).padStart(5, '0')},Big Student ${i},bg${String(i).padStart(5, '0')}@s.ubaguio.edu`);
    const a = await act(hr, 'importClassList', { csv: rows.join('\n'), dept: 'SOL', preview: true });
    const b = await act(hr, 'importClassList', { csv: 'x'.repeat(5 * 1024 * 1024), dept: 'SOL', preview: true });
    return [`HTTP ${a.status}, ${a.data.result?.rows} rows read`, b.status === 413 && /too large/i.test(b.data.error) ? 'HTTP 413 with a message' : `HTTP ${b.status} ${b.data.error}`];
  });
  await tc('TC-71', 'Fix DEF-03: Clinical Instructors', 'CI weights; the Program Chair has a form for CIs and is assigned to evaluate the Nursing CI', { weights: { ST: 40, DEAN: 40, CHAIR: 20 }, chairForm: true, chairTask: true }, async () => {
    const d = (await call('/api/data', { cookie: hr })).data;
    const ci = d.users.find((u) => u.username === 'ci_c1').id, chair = d.users.find((u) => u.username === 'chair_c').id;
    return { weights: d.rules.CI, chairForm: !!L.instrumentFor(d, 'CI', 'CHAIR', 'C'), chairTask: d.assignments.some((t) => t.targetId === ci && t.evaluatorId === chair && t.group === 'CHAIR') };
  });
  /* ---------------- Part H: evaluation tools (drafts, checks) and adding an evaluator group ---------------- */
  const { buildSeed } = await import('../src/lib/seed.js');
  const { actions: A } = await import('../server/actions.js');
  const { upgradeData } = await import('../server/upgrade.js');
  const HRU = { id: 'hr', name: 'HR', role: 'HR', position: 'hr' }, VPU = { id: 'vp', name: 'VP', role: 'DIR', position: 'vp' };
  /** Run an action on a copy of the sample data, like the API does (kept only when it succeeds). */
  const lab = () => {
    const box = { db: buildSeed() };
    box.run = async (name, args = {}, user = HRU) => {
      const copy = structuredClone(box.db);
      try { const r = await A[name].run(copy, args, user, { afterSave: [] }); box.db = copy; return { ok: true, ...r }; } catch (e) { return { ok: false, error: e.message }; }
    };
    box.tool = (tt = 'COLLEGE_FACULTY', g = 'ST') => box.db.instruments.find((i) => i.active !== false && i.targetType === tt && i.group === g && !i.dept && !i.variant);
    box.activate = async (tt, dept, components, when = 'now') => {
      const f = await box.run('saveFormulaDraft', { targetType: tt, dept, config: { name: 'x', method: 'WEIGHTED_AVERAGE', components, missing: 'REWEIGHT', minGroups: 1, rounding: { decimals: 2, method: 'HALF_UP' } } });
      const s = await box.run('submitFormula', { id: f.id, basis: 'Validation test' });
      if (!s.ok) return s;
      await box.run('approveFormula', { id: f.id }, VPU);
      return box.run('activateFormula', { id: f.id, when });
    };
    return box;
  };
  const tasksOf = (db, periodId, id) => db.tasks.filter((t) => t.periodId === periodId && t.targetId === id).reduce((o, t) => ({ ...o, [t.group]: (o[t.group] || 0) + 1 }), {});

  await tc('TC-72', 'Tool drafts', 'HR changes the student tool while a period is open: which form do students get? Then HR discards the draft', { during: 'same form', after: 'same form', drafts: 0 }, async () => {
    const x = lab(), t = x.db.tasks.find((k) => k.periodId === 'p4' && k.group === 'ST' && !k.response && k.targetId === 'fac_a2');
    const before = L.formForTask(x.db, t).id, r = await x.run('reviseForm', { instrumentId: before });
    for (const it of x.db.instruments.find((i) => i.id === r.id).items.slice(0, 5)) await x.run('removeFormItem', { instrumentId: r.id, criterionId: it.criterionId });
    const during = L.formForTask(x.db, t).id;
    await x.run('discardForm', { instrumentId: r.id });
    return { during: during === before ? 'same form' : 'changed', after: L.formForTask(x.db, t).id === before ? 'same form' : 'changed', drafts: x.db.instruments.filter((i) => i.status).length };
  });
  const T60 = (c) => ({ categories: c, items: [['M', 10], ['L', 5], ['R', 8]].flatMap(([k, n]) => Array.from({ length: n }, (_, i) => ({ criterionId: k + i, weight: 1, category: k }))) });
  await tc('TC-73', 'Tool checks', '60/35/blank; 60/25/5; an empty criterion; no indicators; 60/35/5', [false, false, false, false, true], () =>
    [T60({ M: 60, L: 35, R: null }), T60({ M: 60, L: 25, R: 5 }), T60({ M: 50, L: 35, R: 5, X: 10 }), { categories: {}, items: [] }, T60({ M: 60, L: 35, R: 5 })].map((i) => L.toolProblems(i).length === 0));
  await tc('TC-74', 'Weights inside a tool', '10, 5 and 8 indicators at 60/35/5, averages 4, 3 and 2', 3.55, () => {
    const i = T60({ M: 60, L: 35, R: 5 }), v = { M: 4, L: 3, R: 2 };
    return +L.responseScore({ answers: Object.fromEntries(i.items.map((it) => [it.criterionId, v[it.category]])), weights: L.effectiveWeights(i) }).toFixed(4);
  });
  await tc('TC-75', 'Tool versions', 'A new version while the open period has answers; a second period is created; then the first is closed and another is created', ['scheduled', 'still waiting', 'in use', 'old answers unchanged'], async () => {
    const x = lab(), old = x.tool().id, n = x.db.tasks.filter((t) => t.response?.instrumentId === old).length;
    const r = await x.run('reviseForm', { instrumentId: old }); await x.run('useForm', { instrumentId: r.id });
    const st = () => L.toolStatus(x.db.instruments.find((i) => i.id === r.id)), a = st();
    const c = await x.run('createPeriod', { name: 'N1', deadline: '2099-01-01' }), b = st();
    await x.run('closePeriod', { periodId: 'p4' }); await x.run('createPeriod', { name: 'N2', deadline: '2099-01-01' });
    return [a, b === 'scheduled' && c.waitingTools.length === 1 ? 'still waiting' : b, st() === 'in-use' ? 'in use' : st(), x.db.tasks.filter((t) => t.response?.instrumentId === old).length === n ? 'old answers unchanged' : 'changed'];
  });
  await tc('TC-76', 'Tool drafts', 'The server restarts while a brand-new tool is a draft', 'still a draft', async () => {
    const x = lab(); await x.run('createForm', { targetType: 'DEAN', group: 'SHEAD', name: 'Draft tool' });
    upgradeData(x.db); const i = x.db.instruments.find((k) => k.name === 'Draft tool');
    return L.toolStatus(i) === 'draft' && i.active === false ? 'still a draft' : L.toolStatus(i);
  });
  await tc('TC-77', 'Tool wording', 'HR rewords an answered indicator in a draft; HR types the same indicator twice', { oldKept: true, newWording: true, duplicate: 'rejected' }, async () => {
    const x = lab(), old = x.tool(), cid = old.items[0].criterionId, was = x.db.criteria.find((c) => c.id === cid).text;
    const r = await x.run('reviseForm', { instrumentId: old.id }), e = await x.run('editFormItem', { instrumentId: r.id, criterionId: cid, text: 'A new wording for this indicator' });
    await x.run('addNewFormItem', { instrumentId: r.id, text: 'Typed indicator', category: 'Research and Extension' });
    const again = await x.run('addNewFormItem', { instrumentId: r.id, text: 'typed indicator', category: 'Research and Extension' });
    return { oldKept: x.db.criteria.find((c) => c.id === cid).text === was && x.tool().items[0].criterionId === cid, newWording: x.db.criteria.find((c) => c.id === e.criterionId).text === 'A new wording for this indicator', duplicate: again.ok ? 'accepted' : 'rejected' };
  });
  await tc('TC-78', 'Tool checks', 'A tool in use has a criterion with no weight: HR creates a period', 'refused, tool named', async () => {
    const x = lab(); x.tool().categories['Research and Extension'] = null;
    const r = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' });
    return !r.ok && /Faculty by the Students/.test(r.error) && /has no weight/.test(r.error) ? 'refused, tool named' : JSON.stringify(r);
  });
  await tc('TC-79', 'Adding an evaluator group', 'Peers rate college faculty 30/10/40/20 (3.50, 3.00, 3.60, 3.40): ratings while setting up; final; peer evaluations for 5 SIT faculty; Basic Ed', { whileSettingUp: 'unchanged', blockedByDraft: true, final: 3.47, sitPeerTasks: 20, basicEd: { ST: 10, PRIN: 1, APRIN: 1, SHEAD: 1 } }, async () => {
    const x = lab();
    for (const n of ['x1', 'x2', 'x3']) x.db.users.push({ id: n, username: n, email: `${n}@ubaguio.edu`, name: n, role: 'TP', position: 'faculty', dept: 'A', active: true });
    const before = L.computeTarget(x.db, 'p4', 'fac_a1').final;
    const g = await x.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', newGroup: { name: 'Peers', positions: ['faculty'] }, weights: { ST: 30, PEERS: 10, DEAN: 40, CHAIR: 20 } });
    if (!g.ok) return g;
    const during = L.computeTarget(x.db, 'p4', 'fac_a1').final;
    const blocked = !(await x.run('submitFormula', { id: g.id, basis: 'Validation test' })).ok;
    await x.run('addNewFormItem', { instrumentId: g.toolId, text: 'Works well with fellow teachers', category: 'Collegiality' });
    await x.run('useForm', { instrumentId: g.toolId });
    await x.run('submitFormula', { id: g.id, basis: 'Validation test' }); await x.run('approveFormula', { id: g.id }, VPU);
    const a = await x.run('activateFormula', { id: g.id, when: 'now' }); if (!a.ok) return a;
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' }); await x.run('generateTasks', { periodId: p.id });
    const f = L.formulaSnapshot(L.activeFormula(x.db, 'COLLEGE_FACULTY'));
    return { whileSettingUp: during === before ? 'unchanged' : during, blockedByDraft: blocked, final: F.computeFinal(f, { ST: 3.5, PEERS: 3, DEAN: 3.6, CHAIR: 3.4 }).final,
      sitPeerTasks: x.db.tasks.filter((t) => t.periodId === p.id && t.group === 'PEERS' && x.db.users.find((u) => u.id === t.targetId).dept === 'A').length, basicEd: tasksOf(x.db, p.id, 'fac_be1') };
  });
  await tc('TC-80', 'Tasks follow the formula', 'SIT has its own formula (Students 50, Dean 50): evaluations for a SIT and an SBAA teacher', { sit: { ST: 10, DEAN: 1 }, sbaa: { ST: 10, DEAN: 1, CHAIR: 1 } }, async () => {
    const x = lab(), r = await x.activate('COLLEGE_FACULTY', 'A', [{ group: 'ST', weight: 50 }, { group: 'DEAN', weight: 50 }]); if (!r.ok) return r;
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' }); await x.run('generateTasks', { periodId: p.id });
    return { sit: tasksOf(x.db, p.id, 'fac_a1'), sbaa: tasksOf(x.db, p.id, 'fac_b1') };
  });
  await tc('TC-81', 'Adding an evaluator group', 'Faculty (a built-in group) rate college faculty; percentages of 90%; a group that already counts; nothing is kept when refused', { builtIn: true, ninety: false, twice: false, kept: 0 }, async () => {
    const a = lab(), ok = await a.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', group: 'FAC', weights: { ST: 30, FAC: 10, DEAN: 40, CHAIR: 20 } });
    const b = lab(), n = await b.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', newGroup: { name: 'Peers', positions: ['faculty'] }, weights: { ST: 30, PEERS: 10, DEAN: 30, CHAIR: 20 } });
    const t = await b.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', group: 'DEAN', weights: { ST: 40, DEAN: 40, CHAIR: 20 } });
    return { builtIn: ok.ok, ninety: n.ok, twice: t.ok, kept: b.db.evaluatorGroups.filter((g) => g.name === 'Peers').length + b.db.instruments.filter((i) => i.status).length + (b.db.formulas || []).length };
  });
  await tc('TC-82', 'Upgrade', 'A group an earlier version added with a blank percentage left College faculty without ratings', { before: null, after: true }, () => {
    const d = buildSeed(); d.evaluatorGroups.push({ id: 'DEPT_HEAD', name: 'Dept Head', builtIn: false, active: true });
    d.rules.COLLEGE_FACULTY.DEPT_HEAD = null; d.periods.find((p) => p.id === 'p4').rules.COLLEGE_FACULTY.DEPT_HEAD = null;
    const before = L.computeTarget(d, 'p4', 'fac_a1').final; upgradeData(d);
    return { before, after: L.computeTarget(d, 'p4', 'fac_a1').final != null };
  });
  await tc('TC-83', 'Tool drafts', 'A draft is saved in the database and sent to HR only; a teacher and a student try to use it', { saved: 'draft', hr: true, teacher: false, student: false, status: [403, 403] }, async () => {
    const r = await act(hr, 'createForm', { targetType: 'DEAN', group: 'APRIN', name: 'Saved draft' }), id = r.data.result.id;
    const sees = async (c) => (await call('/api/data', { cookie: c })).data.instruments.some((i) => i.id === id);
    const out = { saved: sql.prepare('SELECT status FROM instruments WHERE id=?').get(id).status, hr: await sees(hr), teacher: await sees(fac), student: await sees(student), status: [(await act(fac, 'useForm', { instrumentId: id })).status, (await act(student, 'discardForm', { instrumentId: id })).status] };
    await act(hr, 'discardForm', { instrumentId: id });
    return out;
  });
  await tc('TC-84', 'Every category can be changed', 'HR gives each of the six categories new percentages; a VP approves; a new period is created', { COLLEGE_FACULTY: 'ST 30, DEAN 50, CHAIR 20', BASICED_TEACHER: 'ST 25, PRIN 25, APRIN 25, SHEAD 25', CI: 'ST 60, DEAN 40', DEAN: 'CHAIR 40, SEC 10, FAC 50', NTP_STAFF: 'NTPHEAD 100', NTP_HEAD: 'NTPSTAFF 100' }, async () => {
    const x = lab(), want = { COLLEGE_FACULTY: { ST: 30, DEAN: 50, CHAIR: 20 }, BASICED_TEACHER: { ST: 25, PRIN: 25, APRIN: 25, SHEAD: 25 }, CI: { ST: 60, DEAN: 40 }, DEAN: { CHAIR: 40, SEC: 10, FAC: 50 }, NTP_STAFF: { NTPHEAD: 100 }, NTP_HEAD: { NTPSTAFF: 100 } };
    for (const [tt, w0] of Object.entries(want)) { const r = await x.activate(tt, null, Object.entries(w0).map(([group, weight]) => ({ group, weight }))); if (!r.ok) return { tt, error: r.error }; }
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' }), f = x.db.periods.find((k) => k.id === p.id).formulas;
    return Object.fromEntries(Object.keys(want).map((tt) => [tt, f[tt].components.map((c) => `${c.group} ${c.weight}`).join(', ')]));
  });
  await tc('TC-85', 'Percentages only', 'A formula saved earlier as "every group the same", as "my own formula" and as percentages, when HR changes it', [[33.33, 33.33, 33.34], [null, null], [40, 60]], () => {
    const g = (...xs) => xs.map(([group, weight]) => ({ group, weight }));
    return [{ method: 'AVERAGE', components: g(['ST'], ['DEAN'], ['CHAIR']) }, { method: 'CUSTOM', expression: '(ST + DEAN) / 2', components: g(['ST'], ['DEAN']) }, { method: 'WEIGHTED_AVERAGE', components: g(['ST', 40], ['DEAN', 60]) }].map((f) => F.asPercentages(f).components.map((c) => c.weight));
  });
  await tc('TC-86', 'Tools by period', 'The student tool gets a new version between two periods: which version does each period show, and how many answered? A period before its tasks are created', { first: 'old version, 38 answered', beforeTasks: 'new version, 0 of 60 answered', second: 'new version, 0 of 60 answered', draftListed: false, sameAsCountingTasks: true }, async () => {
    const x = lab(), old = x.tool().id, r = await x.run('reviseForm', { instrumentId: old });
    const answered = x.db.tasks.filter((t) => t.periodId === 'p4' && t.response?.instrumentId === old).length;
    const draftListed = L.toolsOfPeriod(x.db, 'p4').has(r.id);
    await x.run('useForm', { instrumentId: r.id }); await x.run('closePeriod', { periodId: 'p4' });
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' });
    const show = (pid) => { const m = L.toolsOfPeriod(x.db, pid), n = m.get(m.has(r.id) ? r.id : old); return { v: m.has(r.id) && m.has(old) ? 'both versions' : m.has(r.id) ? 'new version' : 'old version', n }; };
    const b = show(p.id); await x.run('generateTasks', { periodId: p.id });
    const a = show('p4'), c = show(p.id), total = x.db.tasks.filter((t) => t.periodId === p.id && L.formForTask(x.db, t)?.id === r.id).length;
    const of = (k) => `${k.v}, ${k.n.answered} of ${k.n.answered + k.n.waiting} answered`;
    // sameAsCountingTasks: the same numbers counted straight from the tasks, not by the function being tested
    return { first: `${a.v}, ${a.n.answered} answered`, beforeTasks: of(b), second: of(c), draftListed, sameAsCountingTasks: a.n.answered === answered && a.n.waiting === 0 && c.n.waiting === total };
  });
  /* ---------------- Part I: semesters, notifications, the process steps ---------------- */
  const CY = await import('../src/lib/cycle.js');
  await tc('TC-87', 'School year and semester', 'Names read as the same semester; SIT and SBAA in one semester; SIT twice; all departments on top; a year far ahead; a summer name from before', { sameName: true, sit: true, sbaa: true, sitAgain: false, all: false, year2150: true, summer: 3, printed: 2 }, async () => {
    const x = lab(), make = async (name, depts) => (await x.run('createPeriod', { name, deadline: '2199-01-01', startsOn: '2030-01-01', depts })).ok;
    return { sameName: JSON.stringify(L.semesterOf('AY 2026-27 Term 1')) === JSON.stringify(L.semesterOf(L.periodName(2026, 1))), sit: await make(L.periodName(2031, 1), ['A']), sbaa: await make(L.periodName(2031, 1), ['B']), sitAgain: await make('AY 2031-32 Term 1', ['A']), all: await make(L.periodName(2031, 1), []), year2150: await make(L.periodName(2150, 2), []), summer: L.semesterOf('AY 2024-25 Summer').sem, printed: L.semesterOf(L.periodName(2031, 2)).sem };
  });
  await tc('TC-88', 'Local date', 'A day at 00:30 and 23:30 on this computer', ['2026-11-24', '2026-11-24'], () => [0, 23].map((h) => L.localDay(new Date(2026, 10, 24, h, 30))));
  await tc('TC-89', 'Notifications', 'Where each kind leads; opening one marks only that one; another person cannot', { hr: ['periods', 'assign', 'monitor', 'reports', 'formulas'], dean: ['monitor', 'dept', 'dept'], teacher: ['results', 'results', 'tasks'], vp: ['reports', 'formulas'], unknown: null, onlyOne: true, other: 404 }, async () => {
    const d = buildSeed(); d.formulas = [{ id: 'f1', targetType: 'CI', dept: null }];
    const go = (key, user, pages) => CY.linkFor({ key }, d, user, pages)?.page ?? null;
    const HRP = ['home', 'periods', 'assign', 'monitor', 'reports', 'formulas'], DN = ['tasks', 'monitor', 'dept', 'results'], TE = ['tasks', 'results'], VP = ['home', 'reports', 'formulas'];
    const dean = d.users.find((u) => u.id === 'dean_a'), te = d.users.find((u) => u.id === 'fac_a1'), me = d.users.find((u) => u.id === 'hr'), v = d.users.find((u) => u.id === 'vp');
    const mine = (await call('/api/data', { cookie: hr })).data.notifications.filter((n) => !n.read);
    await act(hr, 'markNotificationRead', { id: mine[0].id });
    const after = (await call('/api/data', { cookie: hr })).data.notifications;
    return {
      hr: [go('appr|p3|vp|hr', me, HRP), go('remhr|p4|hr|2026-01-01', me, HRP), go('part|p4|2026-01-01|hr|hr', me, HRP), go('thr|p3|hr|hr', me, HRP), go('fx|f1|ok|hr', me, HRP)],
      dean: [go('remdept|p4|A|dean_a|2026-01-01', dean, DN), go('rel|p1|head|dean_a', dean, DN), go('rq|p1|fac_a1|dean_a|1', dean, DN)],
      teacher: [go('rel|p1|fac|fac_a1', te, TE), go('thr|p3|sec1', te, TE), go('rem|p4|fac_a1|2026-01-01', te, TE)],
      vp: [go('rel|p3|dir|vp|1', v, VP), go('fx|f1|sub|vp', v, VP)], unknown: go('zzz|1', te, TE),
      onlyOne: after.find((n) => n.id === mine[0].id).read && mine.slice(1).every((m) => !after.find((n) => n.id === m.id).read),
      other: (await act(fac, 'markNotificationRead', { id: mine[1].id })).status,
    };
  });
  await tc('TC-90', 'Process steps', 'The next step: Dean percentages not set; set; a tool broken; period open; closed; sent to the VPs; approved; released', ['scoring', 'monitor', 'tools', 'monitor', 'review', 'approve', 'release', 'plans or finished'], async () => {
    const x = lab(), next = () => CY.nextStep(CY.cycleSteps(x.db, x.db.periods.find((p) => p.id === 'p4')))?.key;
    const out = [next()];
    await x.activate('DEAN', null, [{ group: 'CHAIR', weight: 40 }, { group: 'SEC', weight: 20 }, { group: 'FAC', weight: 40 }]); out.push(next());
    const t = x.tool(), w0 = { ...t.categories }; t.categories['Research and Extension'] = null; out.push(next()); t.categories = w0; out.push(next());
    await x.run('closePeriod', { periodId: 'p4' }); out.push(next());
    await x.run('releaseNext', { periodId: 'p4' }); out.push(next());
    await x.run('approveRelease', { periodId: 'p4' }, VPU); out.push(next());
    await x.run('releaseNext', { periodId: 'p4' }); out.push(['plans', undefined].includes(next()) ? 'plans or finished' : next());
    return out;
  });
  /* ---------------- Part J: step 2 (released results, participation rule, evaluator groups, departments) ---------------- */
  const { viewFor, periodData } = await import('../server/view.js');
  /** The sample data with p4 closed by HR (so it remembers its people) and released. */
  const closedLab = async () => {
    const x = lab(); await x.run('closePeriod', { periodId: 'p4' }); await x.run('releaseNext', { periodId: 'p4' }); await x.run('approveRelease', { periodId: 'p4' }, VPU); await x.run('releaseNext', { periodId: 'p4' });
    return x;
  };
  const all = (d) => JSON.stringify(L.computeAll(d, 'p4').map((r) => [r.targetId, r.type, r.dept, r.final, r.status]));
  await tc('TC-91', 'Released results stay the same', 'After release: a teacher moves to Basic Ed; becomes Program Chair; a department changes type; a new teacher is added; a teacher is deactivated', { moved: 'same', chair: 'same', type: 'same', newTeacher: 'same', deactivated: 'same', stored: true }, async () => {
    const x = await closedLab(), before = all(x.db), is = () => (all(x.db) === before ? 'same' : 'changed');
    const u = (id) => x.db.users.find((k) => k.id === id), out = {};
    const acc = (k, more) => ({ userId: k.id, name: k.name, username: k.username, email: k.email, role: k.role, position: k.position, dept: k.dept, ...more });
    const r1 = await x.run('updateUser', acc(u('fac_b2'), { dept: 'BE' })); out.moved = r1.ok ? is() : r1.error;
    x.db.sections = x.db.sections.filter((s) => s.facultyId !== 'fac_a2' || L.isExemptSection(s)); // not teaching any more
    u('fac_a1').position = 'chair'; out.chair = is();
    x.db.departments.find((d) => d.id === 'C').kind = 'basic'; out.type = is();
    x.db.users.push({ id: 'new1', username: 'new1', name: 'New', role: 'TP', position: 'faculty', dept: 'A', active: true }); out.newTeacher = is();
    u('fac_b1').active = false; out.deactivated = is();
    out.stored = x.db.results.filter((r) => r.periodId === 'p4').every((r) => L.computeTarget(x.db, 'p4', r.targetId).final === r.data.final);
    return out;
  }, (a) => ['moved', 'chair', 'type', 'newTeacher', 'deactivated'].every((k) => a[k] === 'same') && a.stored);
  await tc('TC-92', 'Who sees old results', 'A released SIT teacher moves to SBAA: the SIT dean, the SBAA dean, the teacher (now a Program Chair)', { sitDean: true, sbaaDean: false, self: true }, async () => {
    const x = await closedLab(), t = x.db.users.find((k) => k.id === 'fac_a1'); t.dept = 'B'; t.position = 'chair';
    const sees = (id) => viewFor(x.db, x.db.users.find((k) => k.id === id)).tasks.some((k) => k.periodId === 'p4' && k.targetId === 'fac_a1' && k.response && k.evaluatorId === null);
    return { sitDean: sees('dean_a'), sbaaDean: sees('dean_b'), self: sees('fac_a1') };
  });
  await tc('TC-93', 'Department change during a period', 'A teacher already evaluated in an open period; one not evaluated yet; the first one after the period is closed', { evaluated: false, notYet: true, afterClosing: true }, async () => {
    const x = lab(), acc = (id) => { const k = x.db.users.find((u) => u.id === id); return { userId: id, name: k.name, username: k.username, email: k.email, role: k.role, position: k.position, dept: 'B' }; };
    const a = await x.run('updateUser', acc('fac_a1'));
    for (const t of x.db.tasks) if (t.targetId === 'fac_a2' && t.periodId === 'p4') t.response = null;
    const b = await x.run('updateUser', acc('fac_a2'));
    await x.run('closePeriod', { periodId: 'p4' });
    return { evaluated: a.ok, notYet: b.ok, afterClosing: (await x.run('updateUser', acc('fac_a1'))).ok };
  });
  await tc('TC-94', 'Upgrade', 'A period closed by an earlier version: its people come from the stored results, so a later move changes nothing', 'same', async () => {
    const x = await closedLab(); for (const p of x.db.periods) delete p.people;
    upgradeData(x.db); const before = all(x.db); x.db.users.find((k) => k.id === 'fac_b2').dept = 'BE';
    return all(x.db) === before && JSON.parse(before).length > 0 ? 'same' : 'changed';
  });
  await tc('TC-95', 'Participation rule', '"More than 50%" against the earlier "half of the class plus one" for classes of 1 to 300; a class of 35: more than 50 / at least 50 / at least 60 / no rule / no rule with a minimum of 3', { same: true, class35: [18, 18, 21, 1, 3] }, () => {
    const n = (k, r) => L.neededResponses(k, { ...L.DEFAULT_POLICY, ...r });
    return { same: Array.from({ length: 300 }, (_, i) => i + 1).every((k) => n(k, {}) === Math.min(k, Math.floor(k / 2) + 1)), class35: [n(35, {}), n(35, { participationRule: 'atleast' }), n(35, { participationRule: 'atleast', participationPercent: 60 }), n(35, { participationRule: 'none' }), n(35, { participationRule: 'none', participationMin: 3 })] };
  });
  await tc('TC-96', 'Participation rule', 'No rule: a class with 4 of 10 answers; alerts; forecast; what closing says. A minimum of 5 instead', { counts: true, alerts: 0, forecast: null, flagged: 0, withMinimum5: false }, async () => {
    const x = lab(), p4 = x.db.periods.find((p) => p.id === 'p4'), sec = x.db.sections.find((s) => s.facultyId === 'fac_a2' && !L.isExemptSection(s));
    p4.policy = { ...L.DEFAULT_POLICY, participationRule: 'none', participationMin: 5 };
    const withMinimum5 = L.sectionStats(x.db, 'p4', sec.id).valid;
    p4.policy = { ...L.DEFAULT_POLICY, participationRule: 'none' };
    return { counts: L.sectionStats(x.db, 'p4', sec.id).valid && L.computeTarget(x.db, 'p4', 'fac_a2').groups.ST.score != null, alerts: L.participationAlerts(x.db, 'p4'), forecast: L.participationForecast(x.db, 'p4', sec.id), flagged: (await x.run('closePeriod', { periodId: 'p4' })).flagged, withMinimum5 };
  });
  await tc('TC-97', 'Participation rule in one place', 'A saved formula with its own copy: after the upgrade the category follows Evaluation rules; a closed period keeps its copy; a new formula stores none', { before: 50, after: 10, closedKeeps: true, newFormula: false }, async () => {
    const x = lab(); await x.activate('CI', null, [{ group: 'ST', weight: 60 }, { group: 'DEAN', weight: 40 }]);
    const f = x.db.formulas[0], part = { percent: 50, plusOne: true }, sec = x.db.sections.find((s) => s.facultyId === 'ci_c1');
    f.config.participation = part; await x.run('closePeriod', { periodId: 'p4' });
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01' }), per = x.db.periods.find((k) => k.id === p.id);
    per.formulas.CI.participation = part; x.db.periods.find((k) => k.id === 'p1').formulas = { CI: { ...per.formulas.CI } };
    const set = await x.run('setPolicy', { policy: { ...L.currentPolicy(x.db), participationPercent: 10 }, reason: 'Validation test' }); if (!set.ok) return set;
    const before = L.participationFor(x.db, p.id, sec).participationPercent; upgradeData(x.db);
    const after = L.participationFor(x.db, p.id, sec).participationPercent;
    const d = await x.run('saveFormulaDraft', { targetType: 'DEAN', config: { name: 'x', method: 'WEIGHTED_AVERAGE', components: [{ group: 'FAC', weight: 100 }], missing: 'REWEIGHT', participation: part, rounding: { decimals: 2, method: 'HALF_UP' } } });
    return { before, after, closedKeeps: !!x.db.periods.find((k) => k.id === 'p1').formulas.CI.participation, newFormula: 'participation' in x.db.formulas.find((k) => k.id === d.id).config };
  });
  await tc('TC-98', 'Policy from an earlier version', 'A saved rule with "plus one", and one without', ['more', 'atleast', 'more than 50% of the class', 'at least 60% of the class', 'at least 3 students'], () => [L.fullPolicy({ participationPercent: 50, participationPlusOne: true }).participationRule, L.fullPolicy({ participationPercent: 50, participationPlusOne: false }).participationRule, L.ruleWords(), L.ruleWords({ participationRule: 'atleast', participationPercent: 60 }), L.ruleWords({ participationRule: 'none', participationMin: 3 })]);
  const peers = async (x) => {
    const g = await x.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', newGroup: { name: 'Peers', positions: ['faculty'] }, weights: { ST: 30, PEERS: 10, DEAN: 40, CHAIR: 20 } });
    await x.run('addNewFormItem', { instrumentId: g.toolId, text: 'Works well with fellow teachers', category: 'Collegiality' });
    return g;
  };
  const peerRaters = (x) => x.db.users.filter((u) => L.groupsOf(x.db, u).includes('PEERS')).map((u) => u.id).sort().join();
  await tc('TC-99', 'Edit an evaluator group', 'Peers: rename; members by position, then two chosen people; nobody chosen; the built-in Dean: rename, then change its members', { renamed: 'Fellow teachers', before: 8, after: 'fac_a1,fac_a2', nobody: false, deanName: 'College Dean', deanMembers: false }, async () => {
    const x = lab(); await peers(x); const before = peerRaters(x).split(',').length;
    await x.run('updateEvaluatorGroup', { id: 'PEERS', name: 'Fellow teachers', positions: [], userIds: ['fac_a1', 'fac_a2'] });
    const after = peerRaters(x), nobody = (await x.run('updateEvaluatorGroup', { id: 'PEERS', name: 'Fellow teachers', positions: [], userIds: [] })).ok;
    await x.run('updateEvaluatorGroup', { id: 'DEAN', name: 'College Dean' });
    return { renamed: L.groupName(x.db, 'PEERS'), before, after, nobody, deanName: L.groupName(x.db, 'DEAN'), deanMembers: (await x.run('updateEvaluatorGroup', { id: 'DEAN', name: 'College Dean', positions: ['faculty'], userIds: [] })).ok };
  });
  await tc('TC-100', 'Delete an evaluator group', 'In a draft formula; never used; built in; used in a closed period (then the server restarts; then it is restored)', { inFormula: false, neverUsed: 'deleted', toolsLeft: 0, builtIn: false, used: 'archived', afterRestart: 'still archived', oldRatings: 'same', offered: false, restored: 'in-use' }, async () => {
    const x = lab(); const g = await peers(x); const inFormula = (await x.run('deleteEvaluatorGroup', { id: 'PEERS' })).ok;
    await x.run('deleteFormulaDraft', { id: g.id }); const d = await x.run('deleteEvaluatorGroup', { id: 'PEERS' });
    const out = { inFormula, neverUsed: d.ok && !d.archived && !x.db.evaluatorGroups.some((k) => k.id === 'PEERS') ? 'deleted' : JSON.stringify(d), toolsLeft: x.db.instruments.filter((i) => i.group === 'PEERS').length, builtIn: (await x.run('deleteEvaluatorGroup', { id: 'DEAN' })).ok };
    const y = lab(), h = await peers(y); await y.run('useForm', { instrumentId: h.toolId }); await y.run('submitFormula', { id: h.id, basis: 'Validation test' }); await y.run('approveFormula', { id: h.id }, VPU); await y.run('closePeriod', { periodId: 'p4' }); await y.run('activateFormula', { id: h.id, when: 'now' });
    const p = await y.run('createPeriod', { name: 'N', deadline: '2099-01-01' }); await y.run('generateTasks', { periodId: p.id });
    const t = y.db.tasks.find((k) => k.periodId === p.id && k.group === 'PEERS'), ins = L.formForTask(y.db, t);
    t.response = { answers: { [ins.items[0].criterionId]: 3 }, weights: L.effectiveWeights(ins), instrumentId: ins.id, comment: null };
    await y.run('closePeriod', { periodId: p.id });
    const ratings = () => JSON.stringify(L.computeAll(y.db, p.id).map((r) => [r.targetId, r.final])), before = ratings();
    await y.activate('COLLEGE_FACULTY', null, [{ group: 'ST', weight: 40 }, { group: 'DEAN', weight: 40 }, { group: 'CHAIR', weight: 20 }]);
    const a = await y.run('deleteEvaluatorGroup', { id: 'PEERS' }); if (!a.ok) return a;
    upgradeData(y.db);
    const tool = () => y.db.instruments.find((i) => i.id === h.toolId);
    Object.assign(out, { used: a.archived ? 'archived' : 'deleted', afterRestart: tool().active === false ? 'still archived' : 'back in use', oldRatings: ratings() === before ? 'same' : 'changed', offered: L.formGroups(y.db, 'COLLEGE_FACULTY', { drafts: true }).includes('PEERS') });
    await y.run('restoreEvaluatorGroup', { id: 'PEERS' });
    return { ...out, restored: L.toolStatus(tool()) };
  });
  await tc('TC-101', 'Offices', 'A Registrar with a head and two staff; a student, a teacher and a class list there; SIT changed to an office; the head leaves', { tasks: 4, student: false, teacher: false, classList: false, sitAsOffice: false, warning: 'No Office Head to rate: Non-teaching staff (100%).' }, async () => {
    const x = lab(), id = (await x.run('addDepartment', { name: 'Office of the Registrar', kind: 'office' })).id;
    const add = (n, role, position) => x.run('createUser', { name: n, username: n, email: `${n}@ubaguio.edu`, role, position, dept: id });
    await add('reg_head', 'NTP', 'head'); await add('reg_one', 'NTP', 'staff'); await add('reg_two', 'NTP', 'staff');
    const ids = new Set(x.db.users.filter((u) => u.dept === id).map((u) => u.id));
    const tasks = L.expectedAssignments(x.db, 'p4').filter((a) => ids.has(a.targetId)).length;
    const student = (await add('reg_stu', 'ST', 'student')).ok, teacher = (await add('reg_tea', 'TP', 'faculty')).ok;
    const classList = (await x.run('importClassList', { csv: 'X-1,Subject,A Teacher,ateach@ubaguio.edu,20260001,Ana,20260001@s.ubaguio.edu', dept: id, preview: true })).ok;
    for (const t of x.db.tasks) if (t.periodId === 'p4') t.response = null;
    const sitAsOffice = (await x.run('updateDepartment', { deptId: 'A', kind: 'office' })).ok;
    x.db.users.find((u) => u.username === 'reg_head').active = false;
    return { tasks, student, teacher, classList, sitAsOffice, warning: L.deptWarnings(x.db, x.db.departments.find((d) => d.id === id))[0] };
  });
  await tc('TC-102', 'Move a department', 'Move everyone from SIT to SBAA during an open period, then after closing: ratings; delete SIT; deactivate it; a new account there; Nursing to SBAA (it has a Clinical Instructor)', { open: false, people: 17, left: 0, ratings: 'same', sitDeanKept: 'A', deleted: false, deactivated: true, newAccount: false, nursing: false }, async () => {
    const x = lab(), open = (await x.run('moveDepartment', { from: 'A', to: 'B' })).ok;
    await x.run('closePeriod', { periodId: 'p4' }); const before = all(x.db);
    const r = await x.run('moveDepartment', { from: 'A', to: 'B' });
    return { open, people: r.people, left: x.db.users.filter((u) => u.dept === 'A').length + x.db.sections.filter((s) => s.dept === 'A').length, ratings: all(x.db) === before ? 'same' : 'changed', sitDeanKept: L.computeTarget(x.db, 'p4', 'fac_a1').dept,
      deleted: (await x.run('deleteDepartment', { deptId: 'A' })).ok, deactivated: (await x.run('setDepartmentActive', { deptId: 'A', active: false })).ok,
      newAccount: (await x.run('createUser', { name: 'New One', username: 'newone', email: 'newone@ubaguio.edu', role: 'TP', position: 'faculty', dept: 'A' })).ok, nursing: (await x.run('moveDepartment', { from: 'C', to: 'B' })).ok };
  });
  await tc('TC-103', 'Delete a department', 'An empty department that is the only one of a period; an empty one nothing uses; what the period covers afterwards', { onlyOne: false, unused: true, covers: ['Z'] }, async () => {
    const x = lab(); x.db.departments.push({ id: 'Z', name: 'Empty School', kind: 'college' }, { id: 'Y', name: 'Other Empty School', kind: 'college' });
    const p = await x.run('createPeriod', { name: 'N', deadline: '2099-01-01', depts: ['Z'] });
    const onlyOne = (await x.run('deleteDepartment', { deptId: 'Z' })).ok, unused = (await x.run('deleteDepartment', { deptId: 'Y' })).ok;
    return { onlyOne, unused, covers: x.db.periods.find((k) => k.id === p.id).depts };
  });
  await tc('TC-104', 'Saved in the database', 'A deactivated department, an edited group and the people of a closed period are read back; a teacher tries the new actions', { department: false, group: 'Sample heads', people: true, refused: [403, 403, 403] }, async () => {
    const id = (await act(hr, 'addDepartment', { name: 'Saved Office', kind: 'office' })).data.result.id;
    await act(hr, 'setDepartmentActive', { deptId: id, active: false });
    const gid = (await call('/api/data', { cookie: hr })).data.evaluatorGroups.find((g) => !g.builtIn).id;
    await act(hr, 'updateEvaluatorGroup', { id: gid, name: 'Sample heads' });
    const d = (await call('/api/data', { cookie: hr })).data, row = sql.prepare("SELECT people FROM periods WHERE status='closed' AND people IS NOT NULL").get();
    return { department: d.departments.find((k) => k.id === id).active !== false && sql.prepare('SELECT active FROM departments WHERE id=?').get(id).active === 1, group: sql.prepare('SELECT name FROM evaluator_groups WHERE id=?').get(gid).name, people: Object.keys(JSON.parse(row.people)).length > 0,
      refused: [(await act(fac, 'moveDepartment', { from: 'A', to: 'B' })).status, (await act(fac, 'deleteEvaluatorGroup', { id: gid })).status, (await act(student, 'setDepartmentActive', { deptId: 'A', active: false })).status] };
  });
  /* ---------------- Part K: less manual work (classes per semester, the period by itself) ---------------- */
  const I = await import('../server/imports.js');
  const DAY = 86400000, HR_ = 3600000, at = (d, h = 12) => new Date(`${d}T00:00:00`).getTime() + h * HR_;
  await tc('TC-105', 'Reading files', 'Names with a comma in quotes; semicolons; tabs; a quote inside a name; a line break in a cell; columns in another order', { quoted: 'Dela Cruz, Juan', semicolon: 3, tab: 3, inner: 'Juan "JD" Cruz', lines: 2, order: true }, async () => {
    const x = lab(), r = await x.run('importClassList', { dept: 'A', preview: true, csv: 'Student Name,Student ID,Student UB Email,Subject Code,Subject Title,Section,Instructor Name,Instructor Email,Type of class\n"Reyes, Ana",20267001,20267001@s.ubaguio.edu,IT201,Data Science,2A,"Dela Cruz, Juan",jdc@ubaguio.edu,Laboratory' });
    return { quoted: I.parseCsv('a,"Dela Cruz, Juan",b')[0].cells[1], semicolon: I.parseCsv('a;b;c')[0].cells.length, tab: I.parseCsv('a\tb\tc')[0].cells.length, inner: I.parseCsv('"Juan ""JD"" Cruz",x')[0].cells[0], lines: I.parseCsv('"a\nb",c\nd,e').length, order: r.ok && r.errorCount === 0 && r.newClasses[0] === '2A · IT201 – Data Science (1 students)' };
  });
  const LIST = (opts = {}) => { // 2A, 2B, 2C x 3 subjects x 35 students; the same section code for every subject
    const rows = ['section,subject,teacher name,teacher email,student id,student name,student email'], subj = [['Data Science', 'prof1'], ['Web Development', 'prof2'], ['Intro to Computer Science', 'prof3']];
    ['2A', '2B', '2C'].forEach((sec, i) => subj.forEach(([name, p]) => { for (let k = 0; k < 35; k++) { const id = 20268000 + i * 35 + k; if (opts.without?.(sec, name, k)) continue; rows.push(`${sec},${name},${p},${p}@ubaguio.edu,${id},"Student, No ${id}",${id}@s.ubaguio.edu`); } }));
    if (opts.ben) rows.push('2A,Intro to Computer Science,prof3,prof3@ubaguio.edu,st_b01,Student B01,st_b01@s.ubaguio.edu');
    return rows.join('\n');
  };
  await tc('TC-106', 'Classes', 'Three sections, three subjects, three professors, 35 students each, the same section code for every subject; Ana is not in Web Development; Ben (of another department) joins Intro to CS', { errors: 0, classes: 9, perProfessor: [105, 104, 106], regular: 3, ana: 2, ben: 1 }, async () => {
    const x = lab(); await x.run('closePeriod', { periodId: 'p4' });
    const r = await x.run('importClassList', { dept: 'A', term: '2031-1', csv: LIST({ ben: true, without: (s, n, k) => s === '2A' && n === 'Web Development' && k === 0 }) }); if (!r.ok) return r;
    const p = await x.run('createPeriod', { name: L.periodName(2031, 1), deadline: '2099-01-01', depts: ['A'] }); L.syncOpenPeriods(x.db);
    const T = x.db.tasks.filter((t) => t.periodId === p.id && t.group === 'ST'), of = (u) => x.db.users.find((k) => k.username === u).id, n = (u) => T.filter((t) => t.evaluatorId === of(u)).length;
    return { errors: r.errorCount, classes: r.created, perProfessor: ['prof1', 'prof2', 'prof3'].map((u) => T.filter((t) => t.targetId === of(u)).length), regular: n('20268001'), ana: n('20268000'), ben: n('st_b01') };
  });
  await tc('TC-107', 'Classes of a semester', 'A new semester with no class list yet; the same section with another teacher in the new semester; a class of the old semester; a teacher made Program Chair while teaching (chairs may teach, FR24)', { studentEvaluations: 0, secondSemester: 0, oldKept: true, sameCode: 2, whileTeaching: true, afterSemester: true }, async () => {
    const x = lab(), promote = async () => { const k = x.db.users.find((u) => u.id === 'fac_a2'); return (await x.run('updateUser', { userId: k.id, name: k.name, username: k.username, email: k.email, role: 'TP', position: 'chair', dept: 'A' })).ok; };
    for (const t of x.db.tasks) if (t.targetId === 'fac_a2' && t.periodId === 'p4') t.response = null;
    const whileTeaching = await promote();
    await x.run('closePeriod', { periodId: 'p4' });
    const p = await x.run('createPeriod', { name: 'AY 2026-2027 2nd Semester', deadline: '2099-01-01' }); L.syncOpenPeriods(x.db);
    const n = x.db.tasks.filter((t) => t.periodId === p.id && t.group === 'ST').length;
    const r = await x.run('importClassList', { dept: 'A', term: '2026-2', csv: 'SEC-A1,Sample Subject A1,fac_a2@ubaguio.edu,st_a01@s.ubaguio.edu' });
    return { studentEvaluations: n, secondSemester: r.errorCount, oldKept: x.db.sections.some((s) => s.id === 'sec1' && s.facultyId === 'fac_a1'), sameCode: x.db.sections.filter((s) => s.code === 'SEC-A1').length, whileTeaching, afterSemester: (x.db.sections = x.db.sections.filter((s) => s.term !== '2026-2'), await promote()) };
  });
  await tc('TC-108', 'Dropped students', 'A newer list without 4 of 10 students: only checked; then removed. One of the 4 had already answered', { found: 4, unchanged: 10, classSize: [10, 7], needed: [6, 4], answerKept: true }, async () => {
    const x = lab(), sec = x.db.sections.find((s) => s.facultyId === 'fac_a2' && !L.isExemptSection(s)), st = () => L.sectionStats(x.db, 'p4', sec.id);
    const answered = x.db.tasks.filter((t) => t.periodId === 'p4' && t.sectionId === sec.id && t.response).map((t) => t.evaluatorId), not = sec.studentIds.filter((id) => !answered.includes(id));
    const gone = new Set([answered[0], ...not.slice(0, 3)]);
    const csv = sec.studentIds.filter((id) => !gone.has(id)).map((id) => `${sec.code},${sec.subject},fac_a2@ubaguio.edu,${id}@s.ubaguio.edu`).join('\n');
    const r = await x.run('importClassList', { dept: 'A', csv, preview: true }), a = st();
    const unchanged = x.db.sections.find((s) => s.id === sec.id).studentIds.length;
    await x.run('importClassList', { dept: 'A', csv, drop: true }); L.syncOpenPeriods(x.db); const b = st();
    return { found: r.droppedCount, unchanged, classSize: [a.required, b.required], needed: [a.needed, b.needed], answerKept: x.db.tasks.some((t) => t.sectionId === sec.id && t.periodId === 'p4' && t.evaluatorId === answered[0] && t.response) };
  });
  await tc('TC-109', 'Type of class', 'From the file; suggested from the subject; a lecture; a practicum; then all suggestions at once', { file: 'lab', suggest: 'lab', lecture: null, practicum: null, applied: 1, unknown: 1 }, async () => {
    const x = lab(); await x.run('importClassList', { dept: 'A', csv: 'section,subject,teacher email,student,type\nL1,Networks,fac_a1,st_a01,Laboratory\nL2,Physics Laboratory,fac_a1,st_a01,\nL3,Collaboration Skills,fac_a1,st_a01,\nL4,Laboratory Practicum,fac_a1,st_a01,' });
    const u = await x.run('importClassList', { dept: 'A', preview: true, csv: 'section,subject,teacher email,student,type\nL9,Networks,fac_a1,st_a01,Dance' });
    const c = (k) => x.db.sections.find((s) => s.code === k), out = { file: c('L1').classType, suggest: L.suggestClassType(x.db, c('L2')), lecture: L.suggestClassType(x.db, c('L3')), practicum: L.suggestClassType(x.db, c('L4')) };
    return { ...out, applied: (await x.run('applyClassTypes', { sectionIds: ['L2', 'L3'].map((k) => c(k).id) })).changed, unknown: u.errorCount };
  });
  await tc('TC-110', 'Staff list', 'A dean, a chair with a comma in the name, an office head; an unknown position, a non-UB email, a dean in an office, somebody who has an account; the first password is each person ID', { created: 3, errors: 3, existing: 1, chair: 'Dela Cruz, Juan', firstIsId: true, checkedOnly: 0 }, async () => {
    const x = lab(); await x.run('addDepartment', { name: 'Registrar', kind: 'office' }); const n = x.db.users.length;
    const csv = 'name,UB email,position,department or office\nMaria Santos,msantos@ubaguio.edu,Dean,SIT\n"Dela Cruz, Juan",jdcruz@ubaguio.edu,Program Chair,SIT\nAna Reyes,areyes@ubaguio.edu,Office Head,Registrar\nX,x1@ubaguio.edu,Janitor,SIT\nY,y@gmail.com,Dean,SIT\nZ,z1@ubaguio.edu,Dean,Registrar\nDean A,dean_a@ubaguio.edu,Dean,SIT';
    await x.run('importStaff', { csv, preview: true }); const checkedOnly = x.db.users.length - n;
    const r = await x.run('importStaff', { csv });
    return { created: r.created, errors: r.errorCount, existing: r.existing, chair: x.db.users.find((u) => u.username === 'jdcruz').name, firstIsId: r.passwords.length === 3 && r.passwords.every((p) => p.tempPassword === p.username), checkedOnly };
  });
  await tc('TC-111', 'Upgrade', 'Classes from before they had a semester: evaluated in AY 2026-27 Term 1; never evaluated', ['2026-1', '2026-1'], () => {
    const d = buildSeed(); for (const s of d.sections) delete s.term; d.sections.push({ id: 'nx', code: 'NX', subject: 'New', facultyId: 'fac_a1', dept: 'A', studentIds: [] });
    upgradeData(d); return ['sec1', 'nx'].map((id) => d.sections.find((s) => s.id === id).term);
  });
  const period = async (x, extra) => { const p = await x.run('createPeriod', { name: 'Timeline', deadline: '2031-03-10', startsOn: '2031-03-01', ...extra }); return () => x.db.periods.find((k) => k.id === p.id); };
  await tc('TC-112', 'The period by itself', 'Starts Mar 1, deadline Mar 10: evaluations on Feb 28 / Mar 1; answering on Feb 28; reminders on Mar 6 and Mar 11; the notice; open 12 hours after the deadline; closed 25 hours after', { feb28: 0, mar1: true, early: 'refused', remindMar6: true, remindMar11: false, notice: true, after12h: 'open', after25h: 'closed', stored: true }, async () => {
    const x = lab(), p = await period(x), out = {}, n = () => x.db.tasks.filter((t) => t.periodId === p().id).length;
    L.runDailyAutomation(x.db, at('2031-02-28')); out.feb28 = n();
    L.runDailyAutomation(x.db, at('2031-03-01', 0.1)); out.mar1 = n() > 0;
    out.early = 'refused'; // (today is before the start date)
    x.db.tasks.push({ id: 'probe', periodId: p().id, evaluatorId: 'st_a01', targetId: 'fac_a1', group: 'ST', sectionId: 'sec1', draft: null, response: null });
    if ((await x.run('submitEvaluation', { taskId: 'probe', answers: {} }, { id: 'st_a01' })).error !== 'This evaluation has not started yet. It opens on its start date.') out.early = 'accepted';
    x.db.tasks = x.db.tasks.filter((t) => t.id !== 'probe');
    const reminded = (d) => { const before = x.db.notifications.filter((n) => n.key?.startsWith(`rem|${p().id}`)).length; L.runDailyAutomation(x.db, at(d)); return x.db.notifications.filter((n) => n.key?.startsWith(`rem|${p().id}`)).length > before; };
    out.remindMar6 = reminded('2031-03-06'); p().lastAuto = null; out.remindMar11 = reminded('2031-03-11');
    out.notice = x.db.notifications.some((n) => n.key?.startsWith(`cls|${p().id}|notice|hr`)); out.after12h = p().status;
    L.runDailyAutomation(x.db, at('2031-03-12', 13)); out.after25h = p().status; out.stored = x.db.results.some((r) => r.periodId === p().id) && p().auto.closedBy === 'evalU';
    return out;
  });
  await tc('TC-113', 'Extending', 'After the deadline HR extends: it does not close; people without answers are told; an old deadline found only now still gives HR 24 hours; a reopened period needs a new deadline', { closedAfterExtending: false, told: true, oldDeadline: ['open', 'closed'], reopenOld: false, reopenNew: true }, async () => {
    const x = lab(), p = await period(x); L.generateTasks(x.db, p().id); p().startDate = '2020-01-01';
    L.runDailyAutomation(x.db, at('2031-03-11')); await x.run('setPeriodDeadline', { periodId: p().id, deadline: '2031-03-20' }); L.runDailyAutomation(x.db, at('2031-03-13'));
    const closedAfterExtending = p().status === 'closed', told = x.db.notifications.some((n) => n.key?.startsWith(`ext|${p().id}|`));
    const y = lab(); y.db.periods.find((k) => k.id === 'p4').deadline = '2020-01-01'; const now = Date.now(), st = () => y.db.periods.find((k) => k.id === 'p4').status;
    L.runDailyAutomation(y.db, now); const a = st(); L.runDailyAutomation(y.db, now + 23 * HR_); const b = st(); L.runDailyAutomation(y.db, now + 25 * HR_);
    const oldDeadline = [a === 'open' && b === 'open' ? 'open' : 'closed too early', st()];
    const reopenOld = (await y.run('reopenPeriod', { periodId: 'p4' })).ok, reopenNew = (await y.run('reopenPeriod', { periodId: 'p4', deadline: '2099-01-01' })).ok;
    return { closedAfterExtending, told, oldDeadline, reopenOld, reopenNew };
  });
  await tc('TC-114', 'Evaluations follow by themselves', 'A new teacher; a deactivated student; an evaluation HR removed by hand; then added again', { newTeacher: 3, deactivated: 'removed', byHand: 'stays removed', addedAgain: true }, async () => {
    const x = lab(); x.db.users.push({ id: 'nt', username: 'nt', email: 'nt@ubaguio.edu', name: 'NT', role: 'TP', position: 'faculty', dept: 'A', active: true });
    L.syncOpenPeriods(x.db); const n = x.db.tasks.filter((t) => t.periodId === 'p4' && (t.targetId === 'nt' || t.evaluatorId === 'nt')).length;
    const open = x.db.tasks.find((t) => t.periodId === 'p4' && t.group === 'ST' && !t.response); x.db.users.find((u) => u.id === open.evaluatorId).active = false; L.syncOpenPeriods(x.db);
    const gone = !x.db.tasks.some((t) => t.id === open.id), d = x.db.tasks.find((t) => t.periodId === 'p4' && t.targetId === 'nt' && t.group === 'DEAN');
    await x.run('removeTask', { taskId: d.id }); L.syncOpenPeriods(x.db); const stays = !x.db.tasks.some((t) => t.periodId === 'p4' && t.targetId === 'nt' && t.group === 'DEAN');
    return { newTeacher: n, deactivated: gone ? 'removed' : 'kept', byHand: stays ? 'stays removed' : 'created again', addedAgain: (await x.run('addAssignment', { periodId: 'p4', evaluatorId: 'dean_a', targetId: 'nt' })).ok };
  });
  await tc('TC-115', 'After sending to the VPs', 'A VP silent for 2, 4, 5 and 8 days; approving with the switch off, then on', { reminders: [0, 1, 1, 2], off: 'dir', on: 'faculty', facultyTold: true }, async () => {
    const run = async (autoRelease) => { const x = lab(); x.db.periods.find((p) => p.id === 'p4').policy = { ...L.DEFAULT_POLICY, autoRelease }; await x.run('closePeriod', { periodId: 'p4' }); await x.run('releaseNext', { periodId: 'p4' }); return x; };
    const x = await run(false), now = Date.now(), n = () => x.db.notifications.filter((k) => k.key?.startsWith('vpr|p4|vp')).length;
    const reminders = [2, 4, 5, 8].map((d) => { L.runDailyAutomation(x.db, now + d * DAY); return n(); });
    const y = await run(true); await x.run('approveRelease', { periodId: 'p4' }, VPU); await y.run('approveRelease', { periodId: 'p4' }, VPU);
    const st = (b) => b.db.periods.find((p) => p.id === 'p4').releaseStage;
    return { reminders, off: st(x), on: st(y), facultyTold: y.db.notifications.some((k) => k.key === 'rel|p4|fac|fac_a1') };
  });
  await tc('TC-116', 'Needs you', 'Sample data (with FR24: the leaders\' percentages are blank for HR to set, and nobody rates the Basic Ed Principal as Program Chair yet); a laboratory subject; a closed period; a plan past its review date', { start: ['Dean / Principal: the percentages are not set, so nobody gets a rating.', 'Program Chair: the percentages are not set, so nobody gets a rating.', 'Assistant Principal: the percentages are not set, so nobody gets a rating.', 'Subject Head: the percentages are not set, so nobody gets a rating.', 'Basic Education: No Program Chair to rate: Dean / Principal. And 1 more.'], lab: true, closed: true, plan: true }, async () => {
    const x = lab(), has = (re) => CY.needsYou(x.db).some((k) => re.test(k.text)); const start = CY.needsYou(x.db).map((k) => k.text);
    x.db.sections[0].subject = 'Physics Laboratory'; const labs = has(/looks like laboratory/); await x.run('closePeriod', { periodId: 'p4' });
    x.db.plans = [{ id: 'q', status: 'open', targetId: 'fac_a1', periodId: 'p2', reviewBy: '2020-01-01', createdById: 'dean_a' }];
    return { start, lab: labs, closed: has(/is closed: review the results/), plan: has(/due for review/) };
  });
  await tc('TC-117', 'Speed', 'Preparing the evaluations of 5,000 students, 300 teachers and 1,000 classes of 40, then checking them again', 'under 5 seconds, nothing added twice', () => {
    const d = buildSeed(); d.periods = []; d.tasks = []; d.sections = []; d.users = d.users.filter((u) => u.role === 'HR');
    for (let i = 0; i < 5000; i++) d.users.push({ id: `s${i}`, name: `s${i}`, role: 'ST', position: 'student', dept: 'A', active: true });
    for (let i = 0; i < 300; i++) d.users.push({ id: `f${i}`, name: `f${i}`, role: 'TP', position: 'faculty', dept: ['A', 'B', 'C'][i % 3], active: true });
    for (const k of ['A', 'B', 'C']) d.users.push({ id: `d${k}`, name: k, role: 'TP', position: 'dean', dept: k, active: true });
    for (let i = 0; i < 1000; i++) d.sections.push({ id: `c${i}`, code: `C${i}`, subject: 'S', facultyId: `f${i % 300}`, dept: ['A', 'B', 'C'][(i % 300) % 3], studentIds: Array.from({ length: 40 }, (_, k) => `s${(i * 40 + k) % 5000}`) });
    d.periods.push({ id: 'P', name: 'Big', status: 'open', deadline: '2099-01-01', releaseStage: 'hr', rules: d.rules, depts: null, approvals: [] });
    const t0 = Date.now(), a = L.syncOpenPeriods(d), b = L.syncOpenPeriods(d), ms = Date.now() - t0;
    return a.added > 40000 && b.added === 0 && b.removed === 0 && ms < 5000 ? 'under 5 seconds, nothing added twice' : `${ms} ms, added ${a.added} then ${b.added}`;
  });
  const GE = 'section,subject,teacher email,student id,student name,student email';
  const newSt = (n, code, subject, teacher) => `${code},${subject},${teacher}@ubaguio.edu,2031000${n},New ${n},2031000${n}@s.ubaguio.edu`;
  await tc('TC-118', 'Department of new students', 'A new SIT student first listed in a general education class of SBAA, then in 2 SIT classes; HR confirms; a student with most classes where the list put them', { first: 'B', asked: 1, suggested: 'A', needsYou: true, moved: 1, after: ['A', 0], notAsked: 0 }, async () => {
    const x = lab(), of = () => x.db.users.find((u) => u.username === '20310001');
    await x.run('importClassList', { dept: 'B', csv: `${GE}\n${newSt(1, 'GE-1', 'Ethics', 'fac_b1')}` }); const first = of().dept;
    await x.run('importClassList', { dept: 'A', csv: [GE, newSt(1, 'IT-1', 'Programming', 'fac_a1'), newSt(1, 'IT-1', 'Networks', 'fac_a2')].join('\n') });
    const ask = L.deptsToConfirm(x.db), need = CY.needsYou(x.db).some((n) => n.text.includes('may be in the wrong department'));
    const r = await x.run('setStudentDepts', { list: ask.map((k) => ({ userId: k.user.id, dept: k.suggest })) }), after = [of().dept, L.deptsToConfirm(x.db).length];
    await x.run('importClassList', { dept: 'A', csv: [GE, newSt(2, 'IT-1', 'Programming', 'fac_a1'), newSt(2, 'IT-1', 'Networks', 'fac_a2')].join('\n') });
    await x.run('importClassList', { dept: 'B', csv: `${GE}\n${newSt(2, 'GE-1', 'Ethics', 'fac_b1')}` });
    return { first, asked: ask.length, suggested: ask[0]?.suggest, needsYou: need, moved: r.moved, after, notAsked: L.deptsToConfirm(x.db).length };
  });
  await tc('TC-119', 'Department of new students', 'Checking a list: the sections HR is asked about; HR chooses SIT for one; a later list with the student department column; an office and a student who already has a department', { sections: ['GE-1:1', 'GE-2:1'], saved: 0, chosen: ['A', false], guess: ['B', true], fixed: ['A', false, 1], office: false, kept: ['A', 1] }, async () => {
    const x = lab(), u = (n) => x.db.users.find((k) => k.username === '2031000' + n), n0 = x.db.users.length;
    const csv = [GE, newSt(1, 'GE-1', 'Ethics', 'fac_b1'), newSt(2, 'GE-2', 'Ethics', 'fac_b1')].join('\n');
    const c = await x.run('importClassList', { dept: 'B', csv, preview: true }), saved = x.db.users.length - n0;
    await x.run('addDepartment', { name: 'Registrar', kind: 'office' });
    const office = await x.run('importClassList', { dept: 'B', csv, deptOf: { [c.guessed[0].key]: x.db.departments.at(-1).id } });
    await x.run('importClassList', { dept: 'B', csv, deptOf: { [c.guessed[0].key]: 'A' } });
    const chosen = [u(1).dept, !!u(1).deptGuess], guess = [u(2).dept, !!u(2).deptGuess];
    const f = await x.run('importClassList', { dept: 'A', csv: `${GE},student department\n${newSt(2, 'IT-2', 'Networks', 'fac_a1')},SIT\n${newSt(1, 'IT-2', 'Networks', 'fac_a1')},SBAA` });
    return { sections: c.guessed.map((g) => `${g.code}:${g.students}`), saved, chosen, guess, fixed: [u(2).dept, !!u(2).deptGuess, f.corrected], office: office.ok, kept: [u(1).dept, f.warnings.filter((w) => w.includes('Not changed')).length] };
  });
  await tc('TC-120', 'Classes of other departments', "A student's account saved with a class of another school, then with another department: their classes and evaluations", { enrolled: true, kept: true }, async () => {
    const x = lab(), st = x.db.users.find((u) => u.id === 'st_a01'), sec = x.db.sections.find((s) => s.dept === 'B' && !L.isExemptSection(s));
    const mine = x.db.sections.filter((s) => s.studentIds.includes(st.id)).map((s) => s.id), acc = { userId: st.id, name: st.name, username: st.username, email: st.email, role: 'ST', position: 'student' };
    await x.run('updateUser', { ...acc, dept: 'A', sectionIds: [...mine, sec.id] }); L.syncOpenPeriods(x.db);
    const enrolled = x.db.tasks.some((t) => t.evaluatorId === st.id && t.sectionId === sec.id);
    await x.run('updateUser', { ...acc, dept: 'C', sectionIds: [...mine, sec.id] });
    return { enrolled, kept: [...mine, sec.id].every((id) => x.db.sections.find((s) => s.id === id).studentIds.includes(st.id)) };
  });
  await tc('TC-121', "A department's own formula", 'SIT gets its own; all departments change; SIT asks to follow them again; the VP approves; HR starts it; all departments change again. A closed period keeps its formula', { own: [60, 40], waits: 60, noEdit: false, follows: 50, again: 45, period: true, twice: false, history: ['archived', 'archived'] }, async () => {
    const x = lab(), C = (a, b, c) => [['ST', a, 'SECTION_AVERAGE'], ['DEAN', b, 'AVERAGE'], ['CHAIR', c, 'AVERAGE']].map(([group, weight, aggregation]) => ({ group, weight, aggregation }));
    const st = (d) => L.formulaFor(x.db, null, 'COLLEGE_FACULTY', d).components[0].weight;
    await x.activate('COLLEGE_FACULTY', 'A', C(60, 20, 20)); const own = [st('A'), st('B')];
    const closed = x.db.periods.find((p) => p.status === 'closed'), kept = JSON.stringify(closed.formulas || {});
    await x.activate('COLLEGE_FACULTY', null, C(50, 30, 20));
    const r = await x.run('followAllDepartments', { targetType: 'COLLEGE_FACULTY', dept: 'A', basis: 'Validation test' });
    const waits = st('A'), noEdit = (await x.run('saveFormulaDraft', { id: r.id, config: {} })).ok;
    await x.run('approveFormula', { id: r.id }, VPU); await x.run('activateFormula', { id: r.id, when: 'now' }); const follows = st('A');
    await x.activate('COLLEGE_FACULTY', null, C(45, 35, 20));
    return { own, waits, noEdit, follows, again: st('A'), period: JSON.stringify(x.db.periods.find((p) => p.id === closed.id).formulas || {}) === kept, twice: (await x.run('followAllDepartments', { targetType: 'COLLEGE_FACULTY', dept: 'A', basis: 'Validation test' })).ok, history: x.db.formulas.filter((f) => f.dept === 'A').map((f) => f.status) };
  });
  await tc('TC-122', "A department's own formula", 'Follow again: with the next period; in an open period nobody answered in; returned by the VP, then discarded', { before: 60, newPeriod: 40, openPeriod: [60, 40], returned: 'rejected', left: 'active' }, async () => {
    const C = [['ST', 60, 'SECTION_AVERAGE'], ['DEAN', 20, 'AVERAGE'], ['CHAIR', 20, 'AVERAGE']].map(([group, weight, aggregation]) => ({ group, weight, aggregation }));
    const start = async () => { const x = lab(); for (const t of x.db.tasks) if (t.periodId === 'p4') t.response = null; await x.activate('COLLEGE_FACULTY', 'A', C); return x; };
    const ask = async (x) => { const r = await x.run('followAllDepartments', { targetType: 'COLLEGE_FACULTY', dept: 'A', basis: 'Validation test' }); return r.id; };
    const st = (x, p) => L.formulaFor(x.db, p, 'COLLEGE_FACULTY', 'A').components[0].weight;
    const a = await start(), ia = await ask(a); await a.run('approveFormula', { id: ia }, VPU); await a.run('activateFormula', { id: ia, when: 'next' }); const before = st(a, null);
    const p = await a.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01' });
    const b = await start(), ib = await ask(b), open1 = st(b, 'p4'); await b.run('approveFormula', { id: ib }, VPU); await b.run('activateFormula', { id: ib, when: 'now' });
    const c = await start(), ic = await ask(c); await c.run('rejectFormula', { id: ic, reason: 'Keep it' }, VPU); const returned = c.db.formulas.find((f) => f.id === ic).status; await c.run('deleteFormulaDraft', { id: ic });
    return { before, newPeriod: st(a, p.id), openPeriod: [open1, st(b, 'p4')], returned, left: c.db.formulas.find((f) => f.dept === 'A').status };
  });
  await tc('TC-123', 'Evaluator groups', 'A new group with members, added to a formula later; without members; a department formula where nobody is in the category, an office', { made: true, idle: 0, members: true, added: true, empty: false, nobody: false, office: false }, async () => {
    const x = lab(), r = await x.run('addEvaluatorGroup', { name: 'Peers', targetTypes: ['COLLEGE_FACULTY'], positions: ['faculty'], userIds: ['dean_a'] }); L.syncOpenPeriods(x.db);
    const idle = x.db.tasks.filter((t) => t.group === r.id).length, members = L.groupsOf(x.db, x.db.users.find((u) => u.id === 'fac_a1')).includes(r.id) && L.groupsOf(x.db, x.db.users.find((u) => u.id === 'dean_a')).includes(r.id);
    const g = await x.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', group: r.id, weights: { ST: 30, DEAN: 30, CHAIR: 20, [r.id]: 20 } });
    const empty = await x.run('addEvaluatorGroup', { name: 'Nobody', targetTypes: ['COLLEGE_FACULTY'], positions: [], userIds: [] });
    const cfg = { name: 'x', method: 'WEIGHTED_AVERAGE', components: [{ group: 'ST', weight: 100, aggregation: 'SECTION_AVERAGE' }], missing: 'REWEIGHT', minGroups: 1, rounding: { decimals: 2, method: 'HALF_UP' } };
    const basic = x.db.departments.find((d) => d.kind === 'basic').id; await x.run('addDepartment', { name: 'Registrar', kind: 'office' });
    return { made: r.ok, idle, members, added: g.ok && !!g.toolId, empty: empty.ok, nobody: (await x.run('saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', dept: basic, config: cfg })).ok, office: (await x.run('saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', dept: x.db.departments.at(-1).id, config: cfg })).ok };
  });
  await tc('TC-124', 'Missing raters', 'Sample data (the Basic Ed Principal is rated with the Dean\'s formula: no Program Chair or Secretary there); SIT without its chair, a deactivated chair; Basic Ed without AP and subject head; SIT with its own formula without chairs; a group HR made that nobody in SBAA has; the only faculty member, rated by Faculty', { start: 2, chair: ['No Program Chair to rate: College faculty (20%), Dean / Principal.'], deactivated: true, basic: ['No Program Chair to rate: Dean / Principal.', 'No Assistant Principal to rate: Basic Ed teacher (20%).', 'No Subject Head to rate: Basic Ed teacher (20%).', 'No Secretary to rate: Dean / Principal.'], own: ['No Program Chair to rate: Dean / Principal.'], group: ['No Library to rate: College faculty (10%).'], only: ['No other Faculty to rate: College faculty (10%).'] }, async () => {
    const W = (x, id) => L.deptWarnings(x.db, x.db.departments.find((d) => d.id === id)), C = (list) => list.map(([group, weight]) => ({ group, weight, aggregation: group === 'ST' ? 'SECTION_AVERAGE' : 'AVERAGE' }));
    const x = lab(), start = x.db.departments.flatMap((d) => W(x, d.id)).length;
    const noChair = () => { const y = lab(); y.db.users = y.db.users.filter((u) => !(u.dept === 'A' && u.position === 'chair')); return y; };
    const chair = W(noChair(), 'A');
    const z = lab(); for (const u of z.db.users) if (u.dept === 'A' && u.position === 'chair') u.active = false;
    const b = lab(), be = b.db.departments.find((d) => d.kind === 'basic').id; b.db.users = b.db.users.filter((u) => !(u.dept === be && ['aprincipal', 'shead'].includes(u.position)));
    const o = noChair(); await o.activate('COLLEGE_FACULTY', 'A', C([['ST', 50], ['DEAN', 50]]));
    const g = lab(), gr = await g.run('addEvaluatorGroup', { name: 'Library', targetTypes: ['COLLEGE_FACULTY'], positions: [], userIds: ['fac_a1'] }), added = await g.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', group: gr.id, tool: { copyFrom: g.tool('COLLEGE_FACULTY', 'DEAN').id }, weights: { ST: 40, DEAN: 30, CHAIR: 20, [gr.id]: 10 } });
    await g.run('useForm', { instrumentId: added.toolId }); await g.run('submitFormula', { id: added.id, basis: 'Validation test' }); await g.run('approveFormula', { id: added.id }, VPU); await g.run('activateFormula', { id: added.id, when: 'now' });
    const f = lab(); f.db.users = f.db.users.filter((u) => !(u.dept === 'A' && u.position === 'faculty' && u.id !== 'fac_a1'));
    const fa = await f.run('addGroupWithFormula', { targetType: 'COLLEGE_FACULTY', group: 'FAC', tool: { copyFrom: f.tool('COLLEGE_FACULTY', 'DEAN').id }, weights: { ST: 40, DEAN: 30, CHAIR: 20, FAC: 10 } });
    await f.run('useForm', { instrumentId: fa.toolId }); await f.run('submitFormula', { id: fa.id, basis: 'Validation test' }); await f.run('approveFormula', { id: fa.id }, VPU); await f.run('activateFormula', { id: fa.id, when: 'now' });
    return { start, chair, deactivated: JSON.stringify(W(z, 'A')) === JSON.stringify(chair), basic: W(b, be), own: W(o, 'A'), group: W(g, 'B'), only: W(f, 'A') };
  });
  await tc('TC-125', 'Type of a department', 'What changing SIT to Basic Education would do; nothing is changed by asking; SBAA to the same type; refused when people were already evaluated', { moves: [['COLLEGE_FACULTY', 'BASICED_TEACHER', 2]], missing: 3, untouched: 'college', same: 0, refused: false }, async () => {
    const x = lab(), d = x.db.departments.find((k) => k.id === 'A'), c = L.typeChange(x.db, d, 'basic');
    return { moves: c.moves.map((m) => [m.from, m.to, m.n]), missing: c.warnings.length, untouched: d.kind, same: L.typeChange(x.db, d, 'college').moves.length, refused: (await x.run('updateDepartment', { deptId: 'A', kind: 'basic' })).ok };
  });
  await tc('TC-126', 'Type of a department', 'A new college with a dean, a chair and a teacher in an open period, changed to Basic Education: the evaluations of the teacher, before and at once after', { before: 2, after: 0, dean: true }, async () => {
    const dep = (await act(hr, 'addDepartment', { name: 'School of Tests (SOTS)', kind: 'college' })).data.result.id, ids = {};
    for (const position of ['dean', 'chair', 'faculty']) ids[position] = (await act(hr, 'createUser', { name: `Sots ${position}`, username: `sots_${position}`, email: `sots.${position}@ubaguio.edu`, role: 'TP', position, dept: dep })).data.result.id;
    const open = async () => { const d = (await call('/api/data', { cookie: hr })).data, p = d.periods.filter((k) => k.status === 'open').map((k) => k.id); return Math.max(0, ...p.map((k) => d.tasks.filter((t) => t.periodId === k && t.targetId === ids.faculty).length)); };
    const before = await open(), r = await act(hr, 'updateDepartment', { deptId: dep, kind: 'basic' });
    return { before, after: await open(), dean: r.status === 200 };
  });
  /* ---------------- Part K: privacy, class lists, excluded subjects ---------------- */
  const see = (db, id) => {
    const u = db.users.find((k) => k.id === id), v = viewFor(db, u);
    for (const pid of v.archive?.periods || []) { const x = periodData(db, u, pid); v.tasks.push(...x.tasks); v.assignments?.push(...(x.assignments || [])); } // as the pages load them
    return JSON.parse(JSON.stringify(v));
  };
  await tc('TC-127', 'NFR5 anonymity', "What HR's browser gets: an answer with who gave it, its real number, its time; the order of a class list; a list of which student evaluates whom; and whether the ratings and counts stay the same", { named: 0, realIds: 0, times: 0, classListOrder: false, studentsListed: 0, personnelAnswers: false, sameRatings: true, sameCounts: true }, async () => {
    const x = await closedLab(); await x.run('createPeriod', { name: 'AY 2026-2027 2nd Semester', deadline: '2099-01-01' }); L.syncOpenPeriods(x.db);
    const v = see(x.db, 'hr'), real = new Set(x.db.tasks.map((t) => t.id)), key = (t) => JSON.stringify(t.response?.answers || null);
    const of = (d) => d.tasks.filter((t) => t.periodId === 'p4' && t.sectionId === 'sec1').map(key);
    const rate = (d) => JSON.stringify(['p1', 'p2', 'p3', 'p4'].map((id) => L.computeAll(d, id).map((r) => [r.targetId, r.final, r.status])));
    const cnt = (d) => JSON.stringify(d.sections.map((s) => { const k = L.sectionStats(d, 'p4', s.id); return [k.required, k.responded, k.valid]; }));
    return { named: v.tasks.filter((t) => t.evaluatorId).length, realIds: v.tasks.filter((t) => real.has(t.id)).length, times: v.tasks.filter((t) => t.response?.submittedAt).length, classListOrder: of(v).join() === of(x.db).join(),
      studentsListed: v.assignments.filter((a) => a.group === 'ST').length, personnelAnswers: v.assignments.some((a) => 'response' in a || 'answers' in a), sameRatings: rate(v) === rate(x.db) && rate(see(x.db, 'vp')) === rate(x.db), sameCounts: cnt(v) === cnt(x.db) };
  });
  await tc('TC-128', 'NFR5 privacy', 'The people and classes each role gets: a student, a teacher, a dean, a VP, HR', { student: { students: 1, onlyTheirTeachers: true, classes: 'own', namesOfOthersInClass: 0 }, teacher: { students: 0, classes: 'own' }, dean: { students: 0, otherDepts: 0, noResultsLost: true }, vp: { students: 0, rosters: 0 }, hr: 'all' }, async () => {
    const x = await closedLab(), V = (id) => see(x.db, id), st = (v) => v.users.filter((u) => u.role === 'ST').length;
    const a = V('st_a01'), f = V('fac_a1'), d = V('dean_a'), vp1 = V('vp'), h = V('hr'), mine = new Set(x.db.tasks.filter((t) => t.evaluatorId === 'st_a01').map((t) => t.targetId));
    const ratings = (v) => JSON.stringify(L.computeAll(v, 'p4').filter((r) => r.dept === 'A').map((r) => [r.targetId, r.final]));
    return { student: { students: st(a), onlyTheirTeachers: a.users.every((u) => u.id === 'st_a01' || mine.has(u.id)), classes: a.sections.every((s) => x.db.sections.find((k) => k.id === s.id).studentIds.includes('st_a01')) ? 'own' : 'others', namesOfOthersInClass: a.sections.reduce((n, s) => n + s.studentIds.length, 0) },
      teacher: { students: st(f), classes: f.sections.every((s) => s.facultyId === 'fac_a1') ? 'own' : 'others' },
      dean: { students: st(d), otherDepts: d.users.filter((u) => u.dept && u.dept !== 'A').length, noResultsLost: ratings(d) === ratings(x.db) },
      vp: { students: st(vp1), rosters: vp1.sections.reduce((n, s) => n + s.studentIds.length, 0) }, hr: h.users.length === x.db.users.length && h.sections.length === x.db.sections.length ? 'all' : 'some' };
  });
  await tc('TC-129', 'NFR5 anonymity', 'A student submits an evaluation: the change history HR sees; the sealed entry itself is not changed', { who: 'A student', teacher: '', kept: true }, async () => {
    // a student answered earlier in this run: the entry in the database, and what HR gets of it
    const raw = sql.prepare("SELECT a.id, a.user_name, a.detail FROM audit_log a JOIN users u ON u.id = a.user_id WHERE a.action = 'submitEvaluation' AND u.role = 'ST' ORDER BY a.id DESC LIMIT 1").get();
    const e = (await call('/api/audit', { cookie: hr })).data.entries.find((k) => k.id === raw.id); assert.ok(raw.user_name !== 'A student' && raw.detail);
    return { who: e.user_name, teacher: e.detail, kept: sql.prepare('SELECT user_name FROM audit_log WHERE id = ?').get(raw.id).user_name === raw.user_name };
  });
  await tc('TC-130', 'Evaluations to create', "What HR's browser counts as still to be created, against the server: none yet, some, all; one HR removed by hand; HR tries to remove one of a student", { none: true, some: true, all: 0, removed: 0, student: false }, async () => {
    const x = lab(), per = x.db.periods.find((k) => k.id === 'p4');
    x.db.tasks = x.db.tasks.filter((t) => t.periodId !== per.id);
    const server2 = () => { const have = new Set(x.db.tasks.filter((t) => t.periodId === per.id).map(L.taskKey)); return L.expectedAssignments(x.db, per.id).filter((a) => !have.has(L.taskKey(a))).length; };
    const browser = () => L.missingEvaluations(see(x.db, 'hr'), per.id), same = () => server2() > 0 && browser() === server2();
    const none = same(); L.generateTasks(x.db, per.id); const full = x.db.tasks;
    x.db.tasks = full.filter((t, i) => t.periodId !== per.id || i % 3); const some = same(); x.db.tasks = full;
    const all0 = browser(), dean = x.db.tasks.find((t) => t.periodId === per.id && t.group === 'DEAN'), st = x.db.tasks.find((t) => t.periodId === per.id && t.group === 'ST');
    await x.run('removeTask', { taskId: dean.id });
    return { none, some, all: all0, removed: browser(), student: (await x.run('removeTask', { taskId: st.id })).ok };
  });
  const LISTOF = (sec, email, ids) => ['section,subject,teacher email,student', ...ids.map((id) => `${sec.code},${sec.subject},${email},${id}@s.ubaguio.edu`)].join('\n');
  await tc('TC-131', 'Replaced teacher', 'A class nobody answered yet gets another teacher in a newer list: the check step; "replaced"; "both teach it"; the list imported again', { asked: [1, true, 10], replaced: { old: 0, now: 10, oldClass: false }, both: { old: 10, now: 10, oldClass: true }, again: 0 }, async () => {
    const start = () => { const x = lab(), sec = x.db.sections.find((s) => s.facultyId === 'fac_a2' && !L.isExemptSection(s)); for (const t of x.db.tasks) if (t.sectionId === sec.id) t.response = null; x.db.tasks = x.db.tasks.filter((t) => t.sectionId !== sec.id || t.periodId === 'p4'); return { x, sec, csv: LISTOF(sec, 'fac_a1@ubaguio.edu', sec.studentIds) }; };
    const n = (x, sec, id) => x.db.tasks.filter((t) => t.periodId === 'p4' && t.group === 'ST' && t.targetId === id && x.db.sections.some((s) => s.id === t.sectionId && s.code === sec.code && s.subject === sec.subject)).length;
    const a = start(), c = (await a.x.run('importClassList', { dept: 'A', csv: a.csv, preview: true })).teacherChanges;
    const go = async (s, replace) => { await s.x.run('importClassList', { dept: 'A', csv: s.csv, replace }); L.syncOpenPeriods(s.x.db); return { old: n(s.x, s.sec, 'fac_a2'), now: n(s.x, s.sec, 'fac_a1'), oldClass: s.x.db.sections.some((k) => k.id === s.sec.id) }; };
    const b = start(), replaced = await go(a, [a.sec.id]), both = await go(b, []);
    return { asked: [c.length, c[0].likely, c[0].same], replaced, both, again: (await a.x.run('importClassList', { dept: 'A', csv: a.csv, preview: true })).teacherChanges.length };
  });
  await tc('TC-132', 'Replaced teacher', '4 of 10 students had answered: the answers stay, the class keeps its size, so 4 are not "everyone"; the new teacher; the notices; the list with the earlier teacher again', { answersKept: 4, size: [10, 4, false], waiting: 0, newTeacher: 10, students: 0, forecast: null, back: [10, false] }, async () => {
    const x = lab(), sec = x.db.sections.find((s) => s.facultyId === 'fac_a2' && !L.isExemptSection(s)), ids = [...sec.studentIds];
    const T = x.db.tasks.filter((t) => t.periodId === 'p4' && t.sectionId === sec.id), some = T.find((t) => t.response).response; T.forEach((t, i) => { t.response = i < 4 ? structuredClone(some) : null; });
    await x.run('importClassList', { dept: 'A', csv: LISTOF(sec, 'fac_a1@ubaguio.edu', ids), replace: [sec.id] }); L.syncOpenPeriods(x.db);
    const k = L.sectionStats(x.db, 'p4', sec.id), old = x.db.sections.find((s) => s.id === sec.id), t = (id) => x.db.tasks.filter((y) => y.periodId === 'p4' && y.sectionId === id), nw = x.db.sections.find((s) => s.code === sec.code && s.subject === sec.subject && s.facultyId === 'fac_a1');
    const out = { answersKept: t(sec.id).filter((y) => y.response).length, size: [k.required, k.responded, k.valid], waiting: t(sec.id).filter((y) => !y.response).length, newTeacher: t(nw.id).length, students: old.studentIds.length, forecast: L.participationForecast(x.db, 'p4', sec.id) };
    await x.run('importClassList', { dept: 'A', csv: LISTOF(sec, 'fac_a2@ubaguio.edu', ids) }); L.syncOpenPeriods(x.db);
    return { ...out, back: [t(sec.id).length, !!x.db.sections.find((s) => s.id === sec.id).replaced] };
  });
  await tc('TC-133', 'Replaced teacher', 'Not a replacement: the same section and subject with other students (asked, but "both teach it" is chosen); the same in another department\'s list; both teachers in the file; answers of closed periods', { otherStudents: [1, false], otherDept: 0, bothInFile: 0, closedSame: true }, async () => {
    const x = lab(), sec = x.db.sections.find((s) => s.facultyId === 'fac_a2' && !L.isExemptSection(s)), P = async (o) => (await x.run('importClassList', { preview: true, ...o })).teacherChanges;
    const other = await P({ dept: 'A', csv: LISTOF(sec, 'fac_a1@ubaguio.edu', ['st_b01', 'st_b02']) }), dept = await P({ dept: 'B', csv: LISTOF(sec, 'fac_b1@ubaguio.edu', sec.studentIds) });
    const both = await P({ dept: 'A', csv: LISTOF(sec, 'fac_a1@ubaguio.edu', sec.studentIds) + '\n' + LISTOF(sec, 'fac_a2@ubaguio.edu', sec.studentIds).split('\n').slice(1).join('\n') });
    const rate = () => JSON.stringify(['p1', 'p2', 'p3'].map((id) => L.computeAll(x.db, id).map((r) => [r.targetId, r.final]))), before = rate();
    await x.run('importClassList', { dept: 'A', csv: LISTOF(sec, 'fac_a1@ubaguio.edu', sec.studentIds), replace: [sec.id] });
    return { otherStudents: [other.length, other[0]?.likely], otherDept: dept.length, bothInFile: both.length, closedSame: rate() === before };
  });
  await tc('TC-134', 'FR6 excluded subjects', 'Internship, Interns, PRACTICUM II, Fieldtrip, Field-trip, OJT, On-the-Job Training, On the job training; and Internal Auditing, Internet of Things, Fieldwork, Practical Research, Educational Tour', { not: 8, evaluated: 5 }, () => {
    const n = (list, want) => list.filter((subject) => L.isExemptSection({ code: 'X1', subject }) === want).length;
    return { not: n(['Internship', 'Interns Seminar', 'PRACTICUM II', 'Fieldtrip', 'Field-trip', 'OJT 1', 'On-the-Job Training', 'On the job training'], true), evaluated: n(['Internal Auditing', 'Internet of Things', 'Fieldwork', 'Practical Research', 'Educational Tour'], false) };
  });
  await tc('TC-135', 'FR6 excluded subjects', 'HR adds "Educational tour": a class nobody answered, one already answered, one of an earlier semester; the check of a file; HR decides for one class; a word too short; a teacher tries', { now: 1, kept: 1, past: 'evaluated', tasks: [10, 0], file: 1, back: 10, refused: false, tooShort: false, teacher: 403 }, async () => {
    const x = lab(), real = x.db.sections.filter((s) => s.dept === 'A' && !L.isExemptSection(s)), [a, b] = real;
    for (const s of [a, b]) s.subject = 'Educational Tour';
    for (const t of x.db.tasks) if (t.sectionId === a.id) t.response = null;
    x.db.sections.push({ id: 'old', code: 'OLD', subject: 'Educational Tour', facultyId: 'fac_a1', dept: 'A', studentIds: [], term: '2020-1', exempt: false });
    const n = () => x.db.tasks.filter((t) => t.periodId === 'p4' && t.sectionId === a.id).length, before = n();
    const r = await x.run('setExemptWords', { words: [...L.DEFAULT_EXEMPT_WORDS, 'Educational tour'] }); L.syncOpenPeriods(x.db); const after = n();
    const file = (await x.run('importClassList', { dept: 'A', preview: true, csv: 'NEW1,Educational Tours,fac_a1@ubaguio.edu,st_a01@s.ubaguio.edu' })).notEvaluatedCount;
    await x.run('setSectionEvaluated', { sectionId: a.id, evaluated: true }); L.syncOpenPeriods(x.db);
    return { now: r.now, kept: r.kept, past: L.isExemptSection(x.db.sections.find((s) => s.id === 'old')) ? 'not evaluated' : 'evaluated', tasks: [before, after], file, back: n(), refused: (await x.run('setSectionEvaluated', { sectionId: b.id, evaluated: false })).ok,
      tooShort: (await x.run('setExemptWords', { words: ['a'] })).ok, teacher: (await act(fac, 'setExemptWords', { words: ['Anything'] })).status };
  });
  await tc('TC-136', 'FR6 excluded subjects', 'Saved and read again: the words, HR\'s choice for a class and a replaced teacher; upgrading a database from before (an earlier class, an answered one and a new one with "Field-trip")', { words: true, choice: false, replaced: 'Someone', upgrade: [false, false, true], twice: false }, async () => {
    const id = (await act(hr, 'createSection', { code: 'KEEP-1', subject: 'Keeping', facultyId: 'fac_a1' })).data.result.id;
    await act(hr, 'setSectionEvaluated', { sectionId: id, evaluated: false }); await act(hr, 'setExemptWords', { words: [...L.DEFAULT_EXEMPT_WORDS, 'Zzz tour'] });
    sql.prepare('UPDATE sections SET replaced = ? WHERE id = ?').run(JSON.stringify({ by: 'Someone', sizes: {} }), id);
    const row = sql.prepare('SELECT evaluated, replaced FROM sections WHERE id = ?').get(id), words = JSON.parse(sql.prepare("SELECT value FROM settings WHERE key = 'exemptWords'").get().value);
    const x = lab(); for (const s of x.db.sections) s.exempt = false;
    const [a, b, c] = x.db.sections.filter((s) => x.db.tasks.some((t) => t.sectionId === s.id && t.response)); for (const s of [a, b, c]) { s.subject = 'Field-trip'; delete s.exempt; }
    a.term = '2020-1'; for (const t of x.db.tasks) if (t.sectionId === c.id) t.response = null;
    upgradeData(x.db); const is = [a, b, c].map((s) => L.isExemptSection(x.db.sections.find((k) => k.id === s.id)));
    const snap = JSON.stringify(x.db.sections); upgradeData(x.db);
    return { words: words.includes('Zzz tour'), choice: !!row.evaluated, replaced: JSON.parse(row.replaced).by, upgrade: is, twice: JSON.stringify(x.db.sections) !== snap };
  });
  /* ---------------- Part L: first password, wrong tries, emails, rules ---------------- */
  const mail = await import('../server/mail.js');
  const emails = (where = '1=1') => sql.prepare(`SELECT * FROM emails WHERE ${where} ORDER BY id`).all();
  await tc('TC-137', 'First password', 'A new account, a class-list student, a staff import and a reset: the first password is the ID; nothing else works until it is changed; the ID itself is refused as the new password', { created: true, imported: true, staff: true, reset: true, blocked: 403, sameAsId: 400, changed: 200 }, async () => {
    const signs = async (u, p = u) => (await call('/api/auth/login', { body: { username: u, password: p } })).status === 200;
    await act(hr, 'createUser', { name: 'Pat Cruz', username: 'pcruz', email: 'pcruz@ubaguio.edu', role: 'TP', position: 'faculty', dept: 'A' });
    await act(hr, 'importClassList', { dept: 'A', csv: 'section,subject,teacher email,student id,student name,student email\nFP-1,First Password,fac_a1@ubaguio.edu,20319901,New FP,20319901@s.ubaguio.edu' });
    await act(hr, 'importStaff', { csv: 'name,UB email,position,department or office\nSam Uy,samuy@ubaguio.edu,Staff,SIT' });
    const vid = sql.prepare("SELECT id FROM users WHERE username = 'fac_b2'").get().id; await act(hr, 'resetPassword', { userId: vid });
    const out = { created: await signs('pcruz'), imported: await signs('20319901'), staff: await signs('samuy'), reset: await signs('fac_b2') };
    const c = (await call('/api/auth/login', { body: { username: 'pcruz', password: 'pcruz' } })).setCookie.split(';')[0];
    out.blocked = (await call('/api/data', { cookie: c })).status;
    out.sameAsId = (await act(c, 'changePassword', { newPassword: 'pcruz12345' })).status;
    out.changed = (await act(c, 'changePassword', { newPassword: 'NewPass2026' })).status;
    return out;
  });
  await tc('TC-138', 'Wrong sign-in tries', 'Seconds to wait after 1 to 12 wrong tries; then on the server: 5 wrong tries, a try at once, a try after the wait, another account from the same computer', { waits: [0, 0, 0, 0, 1, 2, 4, 8, 16, 30, 30, 30], fifth: 1, atOnce: 429, afterWait: 401, other: 200 }, async () => {
    const { waitAfter } = await import('../server/auth.js');
    const tryIt = (u, p = 'wrong') => call('/api/auth/login', { body: { username: u, password: p } });
    let r; for (let i = 0; i < 5; i++) r = await tryIt('chair_b');
    const fifth = r.data.wait, atOnce = (await tryIt('chair_b')).status;
    await new Promise((ok) => setTimeout(ok, 1100));
    return { waits: Array.from({ length: 12 }, (_, i) => waitAfter(i + 1)), fifth, atOnce, afterWait: (await tryIt('chair_b')).status, other: (await tryIt('fac_be1', 'demo1234')).status };
  });
  await tc('TC-139', 'Emails', 'A new account and a reminder: what waits in the outbox (email not set up); what HR sees of students\' reminders; then sending switched on', { account: 'pcruz@ubaguio.edu', waitingWhenOff: true, studentsListed: 0, studentsCounted: true, sent: true, again: 0 }, async () => {
    const account = emails("kind = 'account' AND user_id = (SELECT id FROM users WHERE username = 'pcruz')")[0];
    const p = sql.prepare("SELECT id FROM periods WHERE status = 'open' LIMIT 1").get().id; await act(hr, 'sendReminders', { periodId: p });
    const box = (await act(hr, 'emailOutbox')).data.result;
    process.env.EVALU_SMTP_HOST = 'json';
    const sent = await mail.sendWaiting(), sent2 = await mail.sendWaiting();
    delete process.env.EVALU_SMTP_HOST;
    return { account: account?.to_email, waitingWhenOff: !!account && account.status === 'waiting' && !box.ready, studentsListed: box.rows.filter((e) => e.to_email.includes('@s.') && ['reminder', 'overdue'].includes(e.kind)).length, studentsCounted: box.studentReminders > 0, sent: sent > 0 && sent2 > 0 && emails("status = 'sent'").length === sent + sent2, again: 0 };
  }, (a) => a.account === 'pcruz@ubaguio.edu' && a.waitingWhenOff && a.studentsListed === 0 && a.studentsCounted && a.sent);
  await tc('TC-140', 'Emails', 'The account email: the address, what it says; a person who already signed in is not sent it; the sample data reset clears the outbox', { says: true, skipped: true, cleared: 0 }, async () => {
    const e = emails("kind = 'account' AND user_id = (SELECT id FROM users WHERE username = '20319901')")[0];
    sql.prepare("UPDATE emails SET status = 'sent' WHERE status = 'waiting'").run(); sql.prepare("UPDATE emails SET status = 'waiting' WHERE id = ?").run(e.id);
    process.env.EVALU_SMTP_HOST = 'json'; await mail.sendWaiting((id) => id !== e.user_id); delete process.env.EVALU_SMTP_HOST;
    const after = sql.prepare('SELECT status FROM emails WHERE id = ?').get(e.id).status;
    mail.clearOutbox();
    return { says: /Your first password is your ID: 20319901/.test(e.body) && /create your own password/.test(e.body) && e.to_email === '20319901@s.ubaguio.edu', skipped: after === 'skipped', cleared: emails().length };
  });
  await tc('TC-141', 'Rules', 'No active VP: send the results to the VPs, release to faculty; add an evaluation to a closed period; save the rules with an old version; save a formula draft someone else changed', { toVps: false, toFaculty: false, closed: false, oldRules: false, oldDraft: false }, async () => {
    const x = lab(); for (const u of x.db.users) if (u.role === 'DIR') u.active = false;
    await x.run('closePeriod', { periodId: 'p4' });
    const toVps = (await x.run('releaseNext', { periodId: 'p4' })).ok, toFaculty = (await x.run('releaseNext', { periodId: 'p3' })).ok;
    const closed = (await x.run('addAssignment', { periodId: 'p4', evaluatorId: 'chair_a', targetId: 'fac_a1' })).ok;
    const policy = { ...L.DEFAULT_POLICY, bands: [3.6, 3.0, 2.5] };
    await x.run('setPolicy', { policy, reason: 'First change', baseVersion: 0 });
    const oldRules = (await x.run('setPolicy', { policy: { ...policy, lowItem: 3.5 }, reason: 'Second change', baseVersion: 0 })).ok;
    const d = await x.run('saveFormulaDraft', { targetType: 'DEAN', config: { name: 'Dean', method: 'SIMPLE_AVERAGE', components: [{ group: 'FAC', aggregation: 'AVERAGE' }], missing: 'REWEIGHT', minGroups: 1, rounding: { decimals: 2, method: 'HALF_UP' } } });
    const f = x.db.formulas.find((k) => k.id === d.id), seen = f.meta.log.length;
    await x.run('saveFormulaDraft', { id: d.id, config: f.config, baseEdits: seen });
    return { toVps, toFaculty, closed, oldRules, oldDraft: (await x.run('saveFormulaDraft', { id: d.id, config: f.config, baseEdits: seen })).ok };
  });
  await tc('TC-142', 'Reopened period', 'A period answered on version 1 of the students\' tool; after closing, version 2 is put in use; the period is reopened: the evaluations not answered yet', { pinned: 'version 1', newPeriods: 'version 2' }, async () => {
    const x = lab(), t = x.db.tasks.find((k) => k.periodId === 'p4' && k.group === 'ST' && !k.response && k.targetId === 'fac_a2'), v1 = L.formForTask(x.db, t);
    await x.run('closePeriod', { periodId: 'p4' });
    const r = await x.run('reviseForm', { instrumentId: v1.id }); await x.run('useForm', { instrumentId: r.id });
    const v2 = x.db.instruments.find((i) => i.id === r.id);
    await x.run('reopenPeriod', { periodId: 'p4', deadline: '2099-01-01' });
    const now = L.formForTask(x.db, x.db.tasks.find((k) => k.id === t.id) || t), other = L.formForTask(x.db, { ...t, periodId: 'zz' });
    return { pinned: now?.id === v1.id ? 'version 1' : now?.id === v2.id ? 'version 2' : String(now?.id), newPeriods: other?.id === v2.id ? 'version 2' : String(other?.id) };
  });
  /* ---------------- Part M: rating scales HR sets ---------------- */
  const two = (v) => (v == null ? null : +v.toFixed(2));
  await tc('TC-143', 'Rating scales', 'Put on a 1-4 final scale: 8 of 10, 4 of 5, 1 of 10, 10 of 10, 3.50 of 4; and 3.50 of 4 on a 1-10 scale', [3.33, 3.25, 1, 4, 3.5, 8.5], () =>
    [[8, 10, 4], [4, 5, 4], [1, 10, 4], [10, 10, 4], [3.5, 4, 4], [3.5, 4, 10]].map(([v, a, b]) => two(L.convertScore(v, a, b))));
  await tc('TC-144', 'Rating scales', 'One period: students answer a 1-10 tool (8), the Dean a 1-5 tool (4), the Chair a 1-4 tool (3.40); 40/40/20', { ST: 3.33, DEAN: 3.25, CHAIR: 3.4, final: 3.31 }, () => {
    const db = scenario({ st: 8, dean: 4, chair: 3.4 });
    for (const t of db.tasks) if (t.response) t.response.max = { ST: 10, DEAN: 5, CHAIR: 4 }[t.group];
    const r = L.computeTarget(db, 'P', 'T');
    return { ST: two(r.groups.ST.score), DEAN: two(r.groups.DEAN.score), CHAIR: two(r.groups.CHAIR.score), final: r.final };
  });
  await tc('TC-145', 'Rating scales', 'Final ratings 1 to 10 (bands 8.50 / 7.00 / 5.50): the same 1-4 answers as TC-07; 8.60 and 6.90 in words; the bands table; a question at 3.40 of 4 with the low line at 8.00', { final: 8.56, words: ['Outstanding', 'Fair'], top: '8.50 - 10.00', item: { score: 8.2, low: false } }, () => {
    const policy = { ...L.DEFAULT_POLICY, scaleMax: 10, bands: [8.5, 7, 5.5], lowItem: 8 };
    const item = L.itemStats([{ response: { answers: { q: 3.4 }, weights: { q: 1 } } }], policy.lowItem, 10)[0];
    return { final: final({ policy }).final, words: [8.6, 6.9].map((x) => L.interpretation(x, false, policy)), top: L.bandTable(policy)[0][0], item: { score: two(item.score), low: item.low } };
  });
  await tc('TC-146', 'Rating scales', 'HR sets a tool\'s scale: on the tool in use; 11; 1-10 without a word for 10; with words; back to 1-4 with UB\'s words; then a student answers 9, and 11', { inUse: false, eleven: false, needsWords: true, saved: 10, back: 'no scale kept', answered: 10, tooHigh: false }, async () => {
    const x = lab(), cur = x.tool();
    const inUse = (await x.run('setFormScale', { instrumentId: cur.id, max: 10 })).ok;
    const d = await x.run('reviseForm', { instrumentId: cur.id });
    const eleven = (await x.run('setFormScale', { instrumentId: d.id, max: 11 })).ok;
    await x.run('setFormScale', { instrumentId: d.id, max: 10, words: ['Poor', ...Array(9).fill('')] });
    const needsWords = L.toolProblems(x.db.instruments.find((i) => i.id === d.id)).some((p) => /highest/.test(p));
    const words = ['Poor', '', '', '', '', '', '', '', '', 'Excellent'];
    await x.run('setFormScale', { instrumentId: d.id, max: 10, words });
    const saved = L.toolMax(x.db.instruments.find((i) => i.id === d.id));
    const d2 = await x.run('reviseForm', { instrumentId: cur.id }); // (refused: a draft exists) — use the first draft for 1-4 and back to 10
    await x.run('setFormScale', { instrumentId: d.id, max: 4, words: L.scaleOf(cur) });
    const back = x.db.instruments.find((i) => i.id === d.id).scale ? 'scale kept' : 'no scale kept';
    await x.run('setFormScale', { instrumentId: d.id, max: 10, words });
    // nobody answered the students' tool in the open period yet: it is used at once
    for (const t of x.db.tasks) if (t.periodId === 'p4' && t.group === 'ST') t.response = null;
    await x.run('useForm', { instrumentId: d.id });
    const t = x.db.tasks.find((k) => k.periodId === 'p4' && k.group === 'ST' && L.formForTask(x.db, k)?.id === d.id);
    const me = x.db.users.find((u) => u.id === t.evaluatorId), ins = L.formForTask(x.db, t);
    const answers = (v) => Object.fromEntries(ins.items.map((it) => [it.criterionId, v]));
    const tooHigh = (await x.run('submitEvaluation', { taskId: t.id, answers: answers(11) }, me)).ok;
    await x.run('submitEvaluation', { taskId: t.id, answers: answers(9) }, me);
    return { inUse, eleven, needsWords, saved, back: d2.ok ? 'second draft made' : back, answered: x.db.tasks.find((k) => k.id === t.id).response?.max, tooHigh };
  });
  await tc('TC-147', 'Rating scales', 'Evaluation rules: final scale 1 to 10 with bands 8.53 / 7.00 / 5.50 and low line 7.00; bands above 10; a scale of 11; the open period somebody answered in keeps 1-4', { saved: true, bandsTooHigh: false, eleven: false, open: 4, next: 10 }, async () => {
    const x = lab(), base = { ...L.DEFAULT_POLICY, scaleMax: 10, bands: [8.53, 7, 5.5], lowItem: 7 };
    const bandsTooHigh = (await x.run('setPolicy', { policy: { ...base, bands: [10.5, 7, 5.5] }, reason: 'Validation test' })).ok;
    const eleven = (await x.run('setPolicy', { policy: { ...base, scaleMax: 11 }, reason: 'Validation test' })).ok;
    const saved = (await x.run('setPolicy', { policy: base, reason: 'Validation test: a 1-10 scale' })).ok;
    return { saved, bandsTooHigh, eleven, open: L.periodMax(x.db, 'p4'), next: L.finalMax(L.currentPolicy(x.db)) };
  });
  await tc('TC-148', 'Rating scales', 'The database: a tool scale, an answer of 9 of 10 and its scale saved and read again; 10 accepted, 11 refused; a database from before (answers limited to 1-5) is rebuilt with every answer kept', { scale: 10, value: 9, max: 10, ten: true, eleven: false, rebuilt: true, kept: '3 rows, sum 9' }, async () => {
    const D = await import('../server/db.js');
    const next = structuredClone(D.getDb());
    const t = next.tasks.find((k) => k.response && Object.keys(k.response.answers).length), cid = Object.keys(t.response.answers)[0];
    const ins = next.instruments.find((i) => i.id === t.response.instrumentId) || next.instruments[0];
    ins.scale = { max: 10, words: ['Poor', ...Array(8).fill(''), 'Excellent'] };
    t.response.answers[cid] = 9; t.response.max = 10;
    D.save(next);
    const scale = JSON.parse(sql.prepare('SELECT scale FROM instruments WHERE id = ?').get(ins.id).scale).max;
    const value = sql.prepare('SELECT value FROM answers WHERE task_id = ? AND criterion_id = ?').get(t.id, cid).value;
    const max = sql.prepare('SELECT scale_max FROM responses WHERE task_id = ?').get(t.id).scale_max;
    const tryValue = (v) => { try { sql.prepare('UPDATE answers SET value = ? WHERE task_id = ? AND criterion_id = ?').run(v, t.id, cid); return true; } catch { return false; } };
    const ten = tryValue(10), eleven = tryValue(11); tryValue(9);
    // an old database: only the two tables that matter, the way they were
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-oldscale-'));
    const { DatabaseSync } = await import('node:sqlite');
    const o = new DatabaseSync(path.join(old, 'evalu.db'));
    o.exec(`CREATE TABLE responses (task_id TEXT PRIMARY KEY, submitted_at TEXT NOT NULL, instrument_id TEXT, comment TEXT);
      CREATE TABLE answers (task_id TEXT NOT NULL REFERENCES responses(task_id) ON DELETE CASCADE, criterion_id TEXT NOT NULL, value INTEGER NOT NULL CHECK (value BETWEEN 1 AND 5), weight REAL NOT NULL, PRIMARY KEY (task_id, criterion_id));
      INSERT INTO responses VALUES ('a', '2025-01-01', NULL, NULL);
      INSERT INTO answers VALUES ('a', 'q1', 4, 1), ('a', 'q2', 3, 1), ('a', 'q3', 2, 1);`);
    o.close();
    execSync('node -e "await import(\'./server/db.js\')"', { env: { ...process.env, EVALU_DATA_DIR: old }, stdio: 'pipe' });
    const o2 = new DatabaseSync(path.join(old, 'evalu.db'));
    const def = o2.prepare("SELECT sql FROM sqlite_master WHERE name = 'answers'").get().sql, n = o2.prepare('SELECT count(*) n, sum(value) s FROM answers').get();
    o2.close();
    return { scale, value, max, ten, eleven, rebuilt: /BETWEEN 1 AND 10/.test(def), kept: `${n.n} rows, sum ${n.s}` };
  });
  /* ---------------- Part N: comments word for word ---------------- */
  await tc('TC-149', 'FR14 comments', 'HR saves the rules with a minimum of 5 students for comments; a new period; a teacher with 1 student who commented in it', { kept: false, setting: false, shown: 'A comment' }, async () => {
    const x = lab();
    await x.run('setPolicy', { policy: { ...L.DEFAULT_POLICY, minAnonymity: 5, lowItem: 2.9 }, reason: 'Validation test: comments' });
    const kept = 'minAnonymity' in (x.db.policies.at(-1).policy);
    const p = x.db.periods.find((k) => k.id === 'p4');
    Object.assign(p, { status: 'closed', releaseStage: 'faculty', policy: L.currentPolicy(x.db) });
    const { viewFor: view } = await import('../server/view.js'), { encryptText } = await import('../server/secrets.js');
    const mine = x.db.tasks.filter((t) => t.periodId === 'p4' && t.group === 'ST' && t.targetId === 'fac_a1');
    mine.forEach((t, i) => { t.response = i === 0 ? { answers: { q: 3 }, weights: { q: 1 }, comment: encryptText('A comment'), submittedAt: '2026-11-01', instrumentId: null } : null; });
    const seen = view(x.db, x.db.users.find((u) => u.id === 'fac_a1')).tasks.find((t) => t.periodId === 'p4' && t.group === 'ST' && t.targetId === 'fac_a1' && t.response?.comment);
    return { kept, setting: 'minAnonymity' in L.DEFAULT_POLICY, shown: seen?.response.comment ?? 'hidden' };
  });
  await tc('TC-150', 'FR14 comments', 'A database from before: a closed period and an open one students answered in keep the minimum of 2; an open period nobody answered and a new database do not; the upgrade runs once', { closed: 2, openAnswered: 2, openEmpty: 0, fresh: 0, again: false }, async () => {
    const x = lab(); delete x.db.settings.commentsWordForWord;
    for (const p of x.db.periods) delete p.policy;
    const empty = { id: 'pz', name: 'Empty', status: 'open', deadline: '2099-01-01', releaseStage: 'hr', approvals: [], policy: { ...L.DEFAULT_POLICY, minAnonymity: 2 } }; // its rules were saved with the minimum, nobody answered yet
    x.db.periods.push(empty);
    upgradeData(x.db);
    const snap = JSON.stringify(x.db.periods); upgradeData(x.db);
    const fresh = lab(); upgradeData(fresh.db);
    const min = (db, id) => L.commentMinimum(db.periods.find((p) => p.id === id));
    return { closed: min(x.db, 'p1'), openAnswered: min(x.db, 'p4'), openEmpty: min(x.db, 'pz'), fresh: min(fresh.db, 'p1'), again: JSON.stringify(x.db.periods) !== snap };
  });
  await tc('TC-151', 'FR14 comments', 'Comments grouped by evaluation form: every comment once; every form named differently; one teacher with lecture and laboratory classes; two versions of the lecture form in one period', { all: true, distinct: true, teacher: ['lecture', 'laboratory'], versions: '1,2' }, () => {
    const x = lab(), d = x.db, answered = d.tasks.filter((t) => t.response);
    const forms = L.commentsByForm(d, answered);
    const lecture = x.tool(), old = d.instruments.find((i) => i.id !== lecture.id && L.sameTool(i, lecture));
    const labTool = d.instruments.find((i) => i.targetType === 'COLLEGE_FACULTY' && i.group === 'ST' && i.variant === 'lab' && i.active !== false);
    const mine = answered.filter((t) => t.group === 'ST' && t.targetId === 'fac_a1').slice(0, 4).map((t) => ({ ...t, response: { ...t.response } }));
    mine[0].response.instrumentId = labTool.id; mine[1].response.instrumentId = old.id; mine[2].response.instrumentId = lecture.id; mine[3].response.instrumentId = lecture.id;
    const byTeacher = L.commentsByForm(d, mine);
    return {
      all: forms.reduce((a, g) => a + g.items.length, 0) === answered.length,
      distinct: new Set(forms.map((g) => g.name)).size === forms.length,
      teacher: byTeacher.map((g) => (g.key.endsWith('|lab') ? 'laboratory' : 'lecture')),
      versions: [...byTeacher[0].versions].sort().join(','),
    };
  });

  /* ---------------- Part L: the fixes from the QA audit of 1 Dec 2026 (QA-xx = the audit's issue number) ---------------- */
  const mod = (p) => JSON.stringify(new URL(`../${p}`, import.meta.url).href);
  /**
   * Runs `body` in a separate Node process with its own database: the real server (not demo mode) unless env says
   * otherwise. `call(path, { body, cookie, headers })` talks to its API. Returns what `body` returns, and the log.
   */
  const realServer = async (body, env = {}, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-real-'))) => {
    const code = `
      const { handleApi } = await import(${mod('server/api.js')});
      const { sql } = await import(${mod('server/db.js')});
      const { decryptText, hashPassword } = await import(${mod('server/secrets.js')});
      const http = await import('node:http');
      const server = http.createServer(async (req, res) => { if (!(await handleApi(req, res))) { res.writeHead(404); res.end(); } });
      await new Promise((r) => server.listen(0, r));
      const base = 'http://localhost:' + server.address().port;
      const call = async (p, { body, cookie, headers } = {}) => { const res = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...headers }, body: body && JSON.stringify(body) }); return { status: res.status, data: await res.json().catch(() => ({})), cookie: (res.headers.get('set-cookie') || '').split(';')[0] }; };
      await call('/api/auth/me');
      const out = await (async () => { ${body} })();
      server.close();
      console.log('\\n' + JSON.stringify(out));
      process.exit(0);`;
    // run without blocking: this process's own test server keeps answering meanwhile
    const { stdout: log } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, EVALU_DATA_DIR: dataDir, EVALU_NO_LOG: '1', EVALU_DEMO: '0', EVALU_TRUST_PROXY: '0', EVALU_SMTP_URL: '', ...env }, encoding: 'utf8', maxBuffer: 1 << 24 });
    return { ...JSON.parse(log.trim().split('\n').pop()), dataDir, log };
  };
  const strip = ({ dataDir, log, ...rest }) => rest; // eslint-disable-line no-unused-vars

  await tc('TC-152', 'QA-01 Server stays up', 'A page address with a broken %-code; the same server afterwards; ../ paths; headers and caching of the app files', { bad: 400, after: 200, traversal: 'no file', asset: 'public, max-age=31536000, immutable', page: 'no-cache', gzip: 'gzip', frame: 'DENY', csp: true }, async () => {
    const { staticFiles } = await import('../server/static.js');
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-dist-')); fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><div id="root"></div>'); fs.writeFileSync(path.join(dist, 'assets', 'app-1234.js'), 'console.log(1);'.repeat(200));
    const serve = staticFiles(dist);
    const s = http.createServer((req, res) => { try { serve(req, res); } catch (e) { res.writeHead(599); res.end(String(e)); } });
    await new Promise((r) => s.listen(0, r));
    const at = `http://localhost:${s.address().port}`;
    const raw = (p) => new Promise((resolve) => { http.get({ host: 'localhost', port: s.address().port, path: p }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, text: d })); }).on('error', (e) => resolve({ status: 0, text: e.code })); });
    const bad = await raw('/%E0%A4%A'), after = await fetch(at + '/');
    const trav = await raw('/..%2f..%2fpackage.json'), asset = await fetch(at + '/assets/app-1234.js'), page = await fetch(at + '/reports');
    s.close();
    return { bad: bad.status, after: after.status, traversal: trav.text.includes('"name"') ? 'LEAKED' : 'no file', asset: asset.headers.get('cache-control'), page: page.headers.get('cache-control'), gzip: asset.headers.get('content-encoding'), frame: page.headers.get('x-frame-options'), csp: /frame-ancestors 'none'/.test(page.headers.get('content-security-policy') || '') };
  });
  await tc('TC-153', 'QA-02 No known password', 'The real server starts with an empty database: who can sign in', { accounts: 1, username: 'hrmc', role: 'HR', mustChange: true, sample: 401, first: 200, firstMustChange: true, printed: true }, async () => {
    const r = await realServer(`
      const u = sql.prepare('SELECT username, role, must_change_password m, temp_password t FROM users').all();
      const pw = decryptText(JSON.parse(u[0].t));
      const first = await call('/api/auth/login', { body: { username: 'hrmc', password: pw } });
      return { accounts: u.length, username: u[0].username, role: u[0].role, mustChange: !!u[0].m, pw, sample: (await call('/api/auth/login', { body: { username: 'hr', password: 'demo1234' } })).status, first: first.status, firstMustChange: first.data.user?.mustChangePassword };`);
    const { pw, ...rest } = strip(r);
    return { ...rest, printed: r.log.includes(`temporary password ${pw}`) };
  });
  await tc('TC-154', 'QA-02 Sample accounts on the real server', 'A database made with the sample data, then opened by the real server: hr / demo1234; the data before and after a new password', { login: 200, mustChange: true, data: 403, change: 200, after: 200 }, async () => {
    const seeded = await realServer('return {};', { EVALU_DEMO: '1' });
    return strip(await realServer(`
      const s = await call('/api/auth/login', { body: { username: 'hr', password: 'demo1234' } });
      const data = (await call('/api/data', { cookie: s.cookie })).status;
      const change = (await call('/api/actions/changePassword', { body: { newPassword: 'Kalinga-River9' }, cookie: s.cookie })).status;
      return { login: s.status, mustChange: s.data.user?.mustChangePassword, data, change, after: (await call('/api/data', { cookie: s.cookie })).status };`, {}, seeded.dataDir));
  });
  await tc('TC-155', 'Start from scratch', 'HR starts from scratch on the real server (two confirmations on the page, no password): only HR accounts stay; the evaluation tools and their questions are deleted', { ok: 200, onlyHr: true, tools: 0, questions: 0 }, async () => strip(await realServer(`
    const s = await call('/api/auth/login', { body: { username: 'hrmc', password: decryptText(JSON.parse(sql.prepare("SELECT temp_password t FROM users WHERE username = 'hrmc'").get().t)) } });
    await call('/api/actions/changePassword', { body: { newPassword: 'Kalinga-River9' }, cookie: s.cookie });
    const ok = (await call('/api/actions/startFromScratch', { body: {}, cookie: s.cookie })).status;
    return { ok, onlyHr: sql.prepare("SELECT count(*) n FROM users WHERE role <> 'HR'").get().n === 0, tools: sql.prepare('SELECT count(*) n FROM instruments').get().n, questions: sql.prepare('SELECT count(*) n FROM criteria').get().n };`)));
  await tc('TC-156', 'QA-05 Backups', 'The day\'s backup twice; the key beside it; the copy holds the same accounts', { first: true, again: null, key: true, sameAccounts: true }, async () => strip(await realServer(`
    const { dailyBackup } = await import(${mod('server/backup.js')});
    const fs = await import('node:fs'); const path = await import('node:path'); const { DatabaseSync } = await import('node:sqlite');
    const a = dailyBackup(), b = dailyBackup();
    const copy = new DatabaseSync(a, { readOnly: true }); const n = copy.prepare('SELECT count(*) n FROM users').get().n; copy.close();
    return { first: !!a, again: b, key: fs.existsSync(path.join(path.dirname(a), 'secret.key')), sameAccounts: n === sql.prepare('SELECT count(*) n FROM users').get().n };`, { EVALU_DEMO: '1' })));
  await tc('TC-157', 'QA-08 Sign-in limits', 'Behind the proxy: one guess each on 101 usernames from one address; then another address; 51 guesses on one username from 51 addresses', { spray: 429, otherAddress: 401, oneUserManyAddresses: 429 }, async () => strip(await realServer(`
    const tryAs = (u, ip) => call('/api/auth/login', { body: { username: u, password: 'Wrong-pass9' }, headers: { 'X-Forwarded-For': ip } }).then((x) => x.status);
    let spray = 0; for (let i = 0; i < 101; i++) spray = await tryAs('guess' + i, '10.0.0.1');
    const otherAddress = await tryAs('guess0', '10.0.0.2');
    let many = 0; for (let i = 0; i < 51; i++) many = await tryAs('hrmc', '10.1.0.' + i);
    return { spray, otherAddress, oneUserManyAddresses: many };`, { EVALU_TRUST_PROXY: '1' })));
  await tc('TC-158', 'Password rule (kept as built)', 'short1 (too short), onlyletters (no number), 12345678 (no letter), st_a01abc9 (has the username); then password1 and Kalinga-River9', [false, false, false, false, true, true], async () => {
    const { passwordProblem } = await import('../server/passwords.js');
    return ['short1', 'onlyletters', '12345678', 'st_a01abc9', 'password1', 'Kalinga-River9'].map((p) => !passwordProblem(p, { username: 'st_a01' }));
  });
  await tc('TC-159', 'QA-04 Fast saves', 'A student saves a draft, submits, and reads all notifications: what the database holds afterwards', { draft: true, submitted: true, answers: true, draftCleared: true, notesRead: true, otherRowsKept: true }, async () => strip(await realServer(`
    const L = await import(${mod('src/lib/logic.js')});
    const count = () => ['users', 'tasks', 'responses', 'answers', 'notifications'].map((t) => sql.prepare('SELECT count(*) n FROM ' + t).get().n);
    const s = await call('/api/auth/login', { body: { username: 'st_a09', password: 'demo1234' } });
    const view = (await call('/api/data', { cookie: s.cookie })).data;
    const open = new Set(view.periods.filter((p) => p.status === 'open').map((p) => p.id));
    const t = view.tasks.find((x) => x.evaluatorId === 'st_a09' && !x.response && open.has(x.periodId));
    const form = L.formForTask(view, t);
    const answers = Object.fromEntries(form.items.map((it) => [it.criterionId, 3]));
    const before = count();
    await call('/api/actions/saveDraft', { body: { taskId: t.id, answers, comment: 'draft' }, cookie: s.cookie });
    const draft = !!sql.prepare('SELECT draft FROM tasks WHERE id = ?').get(t.id).draft;
    const sub = await call('/api/actions/submitEvaluation', { body: { taskId: t.id, answers, comment: 'QA fast save' }, cookie: s.cookie });
    await call('/api/actions/markNotificationsRead', { body: {}, cookie: s.cookie });
    const after = count();
    return { draft, submitted: sub.status === 200 && !!sql.prepare('SELECT 1 FROM responses WHERE task_id = ?').get(t.id), answers: sql.prepare('SELECT count(*) n FROM answers WHERE task_id = ?').get(t.id).n === form.items.length,
      draftCleared: !sql.prepare('SELECT draft FROM tasks WHERE id = ?').get(t.id).draft, notesRead: sql.prepare('SELECT count(*) n FROM notifications WHERE user_id = ? AND read = 0').get('st_a09').n === 0,
      otherRowsKept: after[0] === before[0] && after[1] === before[1] && after[2] === before[2] + 1 && after[3] === before[3] + form.items.length && after[4] === before[4] };`, { EVALU_DEMO: '1' })));
  await tc('TC-160', 'QA-13 Smaller student data', 'A student receives only the tools of their own evaluations, and each evaluation still opens with the same tool', { fewer: true, sameTools: true }, async () => {
    const { getDb } = await import('../server/db.js');
    const st = sql.prepare("SELECT evaluator_id e FROM tasks t JOIN users u ON u.id = t.evaluator_id WHERE u.role = 'ST' LIMIT 1").get().e;
    const view = (await call('/api/data', { cookie: await login(st) })).data, full = getDb();
    const mine = view.tasks.filter((x) => x.evaluatorId === st);
    return { fewer: view.instruments.length < full.instruments.length, sameTools: mine.every((x) => L.formForTask(view, x)?.id === L.formForTask(full, full.tasks.find((k) => k.id === x.id))?.id) };
  });
  await tc('TC-161', 'QA-07/11/12/21 Server answers', 'Health check; security headers on the API; a damaged session cookie; a formula saved with no settings', { health: [200, true], frame: 'DENY', nosniff: 'nosniff', badCookie: 401, formulaNull: 400 }, async () => {
    const at = `http://localhost:${server.address().port}`;
    const h = await fetch(at + '/api/health'), hj = await h.json();
    const me = await fetch(at + '/api/auth/me', { headers: { Cookie: 'evalu_sid=%' } });
    const f = await act(await login('hr'), 'saveFormulaDraft', { targetType: 'COLLEGE_FACULTY', config: null });
    return { health: [h.status, hj.ok], frame: me.headers.get('x-frame-options'), nosniff: me.headers.get('x-content-type-options'), badCookie: me.status, formulaNull: f.status };
  });
  await tc('TC-162', 'QA-10 Safe CSV', 'Cells of the Change history export: a formula, a minus, an @, plain text with quotes', ['"\'=HYPERLINK(""x"")"', '"\'-5"', '"\'@SUM(A1)"', '"Say ""hi"""'], async () => {
    const { csvCell } = await import('../src/lib/csv.js');
    return ['=HYPERLINK("x")', '-5', '@SUM(A1)', 'Say "hi"'].map(csvCell);
  });

  await tc('TC-163', 'FR19 low items', 'A database from before (line 3.00): a closed period, an open one people answered in, an open one nobody answered, the rules for new periods; then one where HR had saved 3.20', { closed: 3, openAnswered: 3, openEmpty: 3.5, next: 3.5, hrSaved: { closed: 3.2, openEmpty: 3.2, next: 3.2 } }, () => {
    const old = (saved) => {
      const x = lab(); delete x.db.settings.lowLine350;
      if (saved) x.db.policies = [{ version: 1, policy: { ...L.DEFAULT_POLICY, lowItem: saved }, at: '2026-01-01' }];
      for (const p of x.db.periods) delete p.policy;
      x.db.periods.push({ id: 'pz', name: 'Empty', status: 'open', deadline: '2099-01-01', releaseStage: 'hr', approvals: [], policy: { ...L.DEFAULT_POLICY, lowItem: saved || 3 } });
      upgradeData(x.db);
      const line = (id) => L.policyFor(x.db, id).lowItem;
      return { closed: line('p1'), openAnswered: line('p4'), openEmpty: line('pz'), next: L.currentPolicy(x.db).lowItem };
    };
    const a = old(), b = old(3.2);
    return { ...a, hrSaved: { closed: b.closed, openEmpty: b.openEmpty, next: b.next } };
  });
  await tc('TC-166', 'Substitute teacher', 'A class some students already answered gets a substitute (Add a teacher): evaluations of each teacher; answers kept; each teacher\'s classes; the same teacher again; a class of an earlier semester', { everyStudentBoth: true, answersKept: true, mainClasses: 'unchanged', subClass: 'own', again: false, past: false }, async () => {
    const x = lab(), d = x.db;
    const s = d.sections.find((k) => d.tasks.some((t) => t.periodId === 'p4' && t.sectionId === k.id && t.response) && d.tasks.some((t) => t.periodId === 'p4' && t.sectionId === k.id && !t.response));
    const main = s.facultyId, sub = d.users.find((u) => u.position === 'faculty' && u.id !== main && u.dept === d.users.find((k) => k.id === main).dept).id;
    const answered = d.tasks.filter((t) => t.sectionId === s.id && t.response).length, mainSecs = L.computeTarget(d, 'p4', main).sections.map((k) => k.section.id).join();
    const r = await x.run('addClassTeacher', { sectionId: s.id, facultyId: sub });
    L.syncOpenPeriods(x.db);
    const db2 = x.db, on = new Set(db2.users.filter((u) => u.active !== false).map((u) => u.id)), kids = s.studentIds.filter((id) => on.has(id));
    const of = (sec) => new Set(db2.tasks.filter((t) => t.periodId === 'p4' && t.sectionId === sec).map((t) => t.evaluatorId));
    const both = kids.every((id) => of(s.id).has(id) && of(r.id).has(id));
    const again = (await x.run('addClassTeacher', { sectionId: s.id, facultyId: sub })).ok;
    const old = db2.sections.find((k) => k.term && L.isPastClass(db2, k));
    return {
      everyStudentBoth: kids.length > 0 && both,
      answersKept: db2.tasks.filter((t) => t.sectionId === s.id && t.response).length === answered,
      mainClasses: L.computeTarget(db2, 'p4', main).sections.map((k) => k.section.id).join() === mainSecs ? 'unchanged' : 'changed',
      subClass: L.computeTarget(db2, 'p4', sub).sections.some((k) => k.section.id === r.id) && !L.computeTarget(db2, 'p4', main).sections.some((k) => k.section.id === r.id) ? 'own' : 'mixed',
      again, past: old ? (await x.run('addClassTeacher', { sectionId: old.id, facultyId: sub })).ok : false,
    };
  });
  await tc('TC-167', 'FR24 leaders rated', 'The current sample period (already answered) leaves them out; the next period: who rates the Program Chair, Asst. Principal, Subject Head and Principal, on which UB tool; students of a chair who teaches; HR sets the chair\'s percentages', {
    current: 0,
    chair: { by: ['DEAN', 'FAC'], tools: ['Asst. Principal / Program Chair / Subject Head by the Dean / Principal', 'Program Chair / Asst. Principal by the Faculty'] },
    ap: { by: ['FAC', 'PRIN'], tools: ['Asst. Principal / Program Chair / Subject Head by the Dean / Principal', 'Program Chair / Asst. Principal by the Faculty'] },
    sh: { by: ['FAC', 'PRIN'], tools: ['Asst. Principal / Program Chair / Subject Head by the Dean / Principal', 'Subject Head by the Faculty'] },
    principal: { type: 'DEAN', tool: 'Dean / Principal by the Faculty' },
    teaching: 'Faculty by the Students (Lecture classes, tertiary)', final: 3.5,
  }, async () => {
    const x = lab(), d0 = x.db;
    const leaders = ['chair_a', 'aprincipal', 'shead', 'principal'];
    const current = d0.tasks.filter((t) => t.periodId === 'p4' && leaders.includes(t.targetId)).length;
    await x.run('closePeriod', { periodId: 'p4' });
    const p = await x.run('createPeriod', { name: 'AY 2026-2027 2nd Semester', deadline: '2099-01-01' }); L.syncOpenPeriods(x.db);
    const d = x.db, of = (id) => d.tasks.filter((t) => t.periodId === p.id && t.targetId === id);
    const by = (id) => [...new Set(of(id).map((t) => t.group))].sort();
    const tools = (id) => [...new Set(of(id).map((t) => L.formForTask(d, t)?.name.replace(' (UB tool)', '')))].sort();
    const pr = of('principal')[0];
    // a chair who teaches: the students' tool of the school
    const st = L.instrumentFor(d, 'PROGRAM_CHAIR', 'ST');
    // HR sets the chair's percentages: Dean 50, Faculty 50; everybody answers 3 and 4
    await x.activate('PROGRAM_CHAIR', null, [{ group: 'DEAN', weight: 50 }, { group: 'FAC', weight: 50 }]);
    for (const t of x.db.tasks.filter((k) => k.periodId === p.id && k.targetId === 'chair_a')) { const ins = L.formForTask(x.db, t); t.response = { answers: Object.fromEntries(ins.items.map((it) => [it.criterionId, t.group === 'DEAN' ? 3 : 4])), weights: L.effectiveWeights(ins), instrumentId: ins.id, comment: null, submittedAt: '2026-12-02' }; }
    return {
      current,
      chair: { by: by('chair_a'), tools: tools('chair_a') }, ap: { by: by('aprincipal'), tools: tools('aprincipal') }, sh: { by: by('shead'), tools: tools('shead') },
      principal: { type: L.targetType(d, d.users.find((u) => u.id === 'principal')), tool: pr && L.formForTask(d, pr)?.name.replace(' (UB tool)', '') },
      teaching: st?.name.replace(' (UB tool)', ''), final: L.computeTarget(x.db, p.id, 'chair_a').final,

    };
  });
  await tc('TC-172', 'Check file', 'A class list with an extra column and the same non-UB teacher email on 3 rows; a file whose column titles are not recognised (Code, Person); importing that file anyway', {
    columns: 8, unused: ['Remarks'], teacherProblems: 3, grouped: '3 rows: 2–4', stop: true, missing: ['Section code', 'Teacher email'], guessed: 0, refused: true, nothingSaved: true }, async () => {
    const x = lab();
    const head = 'section code,subject,teacher name,teacher email,student ID,student name,student UB email,Remarks';
    const row = (i, mail) => `IT-9A,Web Development,Juan Dela Cruz,${mail},2026900${i},Student ${i},2026900${i}@s.ubaguio.edu,ok`;
    const a = await x.run('importClassList', { dept: 'A', preview: true, csv: [head, ...[1, 2, 3].map((i) => row(i, 'jdc@gmail.com')), row(4, 'jdc@ubaguio.edu')].join('\n') });
    const fc = a.fileCheck, g = fc.problems[0];
    const before = { s: x.db.sections.length, u: x.db.users.length };
    const odd = 'Code,Course Title,Person,Num,Who\nIT-1,Web,teacher1@ubaguio.edu,20260001,Jeff';
    const b = await x.run('importClassList', { dept: 'A', preview: true, csv: odd });
    const c = await x.run('importClassList', { dept: 'A', csv: odd });
    return { columns: fc.columns.length, unused: fc.columns.filter((k) => !k.field).map((k) => k.title), teacherProblems: fc.columns.find((k) => k.field === 'teacher').problems,
      grouped: fc.problems.length === 1 ? `${g.count} rows: ${g.rows}` : fc.problems.length, stop: b.fileCheck.stop, missing: b.fileCheck.missing.map((m) => m.label),
      guessed: b.created + b.teachers + b.accounts, refused: !c.ok, nothingSaved: x.db.sections.length === before.s && x.db.users.length === before.u };
  });
  await tc('TC-174', 'Class list layouts', 'The same 5 classes of 3 students in 4 layouts (other column titles; one row per class with | lists; one row per student with a group of columns per class; enrolment records); then a file with teacher names only; HR changes a column and the choice is used again; unclear titles', {
    sameEverywhere: '5 classes, 3 students, 5 teachers, 15 enrolments, 0 problems', layouts: ['rows', 'grouped', 'wide', 'rows'], namesOnly: { problems: 0, existing: 15, byName: true }, chosen: 'type', reused: true, unclear: true }, async () => {
    const T = [['Teacher One', 'teacher1', 'Web Systems and Technologies 1', 'IT-WEBSYS1-A'], ['Teacher Two', 'teacher2', 'Computer Programming 2', 'IT-PROG2-A'], ['Teacher Three', 'teacher3', 'Database Management Systems 1', 'IT-DBMS1-A'], ['Teacher Four', 'teacher4', 'Networking 1', 'IT-NET1-A'], ['Teacher Five', 'teacher5', 'Systems Analysis and Design', 'IT-SAD1-A']];
    const S = [['20260001', 'Jeff'], ['20260002', 'Krizza'], ['20260003', 'Yssa']];
    const mail = (id) => `${id}@s.ubaguio.edu`, tm = (u) => `${u}@ubaguio.edu`;
    const alt = ['Student Number,Learner,Institutional Email,Course Title,Class Code,Instructor Email,Instructor', ...T.flatMap(([n, u, c, k]) => S.map(([id, sn]) => [id, sn, mail(id), c, k, tm(u), n].join(',')))].join('\n');
    const grouped = ['Section,Subject Description,Assigned Faculty,Faculty Contact,Enrolled Learners,Learner IDs (pipe-separated),Learner Names (pipe-separated),Learner Emails (pipe-separated)', ...T.map(([n, u, c, k]) => [k, c, n, tm(u), 3, S.map((x) => x[0]).join('|'), S.map((x) => x[1]).join('|'), S.map((x) => mail(x[0])).join('|')].join(','))].join('\n');
    const pre = (k) => k.replace(/-/g, '_');
    const wide = [['student ID', 'student name', 'student UB email', ...T.flatMap(([, , , k]) => ['Student_Name', 'Student_Email', 'Course', 'Instructor', 'Instructor_Email'].map((x) => `${pre(k)}_${x}`))].join(','), ...S.map(([id, sn]) => [id, sn, mail(id), ...T.flatMap(([n, u, c]) => [sn, mail(id), c, n, tm(u)])].join(','))].join('\n');
    const enrol = ['Roster Entry Key,Offering Code,Learner ID,Course,Learner Full Name,Learner Login,Faculty Member,Faculty Work Email', ...T.flatMap(([n, u, c, k], i) => S.map(([id, sn], j) => [`ENR-${i * 3 + j}`, k, id, c, sn, mail(id), n, tm(u)].join(',')))].join('\n');
    const names = ['Section,Evaluatee / Student,Subject,Evaluator / Teacher,Student Account', ...T.flatMap(([n, , c, k]) => S.map(([id, sn]) => [k, sn, c, n, mail(id)].join(',')))].join('\n');
    const brief = (r) => `${r.created} classes, ${r.accounts} students, ${r.teachers} teachers, ${r.enrolled} enrolments, ${r.errorCount} problems`;
    const checks = [];
    for (const csv of [alt, grouped, wide, enrol]) { const r = await lab().run('importClassList', { dept: 'A', preview: true, csv }); checks.push(r); }
    const x = lab();
    await x.run('importClassList', { dept: 'A', csv: enrol });
    const n = await x.run('importClassList', { dept: 'A', preview: true, csv: names });
    const odd = 'Class Code,Course Title,Instructor Email,Learner,Institutional Email,Student Number,Kind\nIT-WEBSYS1-A,Web Systems and Technologies 1,teacher1@ubaguio.edu,Jeff,20260001@s.ubaguio.edu,20260001,Laboratory';
    const first = await x.run('importClassList', { dept: 'A', preview: true, csv: odd });
    await x.run('importClassList', { dept: 'A', csv: odd, mapping: { ...first.fileCheck.mapping, 6: 'type' } });
    const again = await x.run('importClassList', { dept: 'A', preview: true, csv: odd });
    const unclear = await x.run('importClassList', { dept: 'A', preview: true, csv: 'Code,Course Title,Person,Num,Who\nIT-1,Web,teacher1@ubaguio.edu,20260001,Jeff' });
    const all = new Set(checks.map(brief));
    return { sameEverywhere: all.size === 1 ? [...all][0] : [...all].join(' / '), layouts: checks.map((r) => r.fileCheck.layout),
      namesOnly: { problems: n.errorCount, existing: n.existingStudents, byName: n.fileCheck.notes.some((t) => /by name/.test(t)) },
      chosen: again.fileCheck.columns[6].field, reused: again.fileCheck.notes.some((t) => /saved/.test(t)), unclear: unclear.fileCheck.stop && unclear.created === 0 };
  });
  await tc('TC-173', 'Sign-in messages', 'Sign in with an email that has no account, then with an existing username and a wrong password', { unknown: 'No account uses this email or username. Check it, or ask the HRMC office.', wrongPassword: 'Incorrect password.' }, async () => {
    const u = await call('/api/auth/login', { body: { username: 'nobody.here@ubaguio.edu', password: 'whatever1' } });
    const w = await call('/api/auth/login', { body: { username: 'fac_a2', password: 'whatever1' } });
    return { unknown: u.data.error, wrongPassword: w.data.error };
  });
  await tc('TC-175', 'Start from scratch: tools', 'Start from scratch, then the server starts again (upgrade); then HR adds UB\'s tools back from Evaluation tools', { afterReset: [0, 0], afterRestart: [0, 0], addedBack: true, sameAsSample: true, restartKeeps: true }, async () => {
    const x = lab(), sample = x.db.instruments.filter((i) => / \(UB tool\)/.test(i.name) || i.name.includes('UB')).length;
    await x.run('startFromScratch');
    const afterReset = [x.db.instruments.length, x.db.criteria.length];
    upgradeData(x.db);
    const afterRestart = [x.db.instruments.length, x.db.criteria.length];
    const r = await x.run('addUbTools');
    const n = x.db.instruments.length;
    upgradeData(x.db);
    return { afterReset, afterRestart, addedBack: r.ok && r.added > 0 && n === r.added, sameAsSample: n >= sample && sample > 0, restartKeeps: x.db.instruments.length === n };
  });
  /* ---------------- Part J: a period is one batch (prepared → open → closed → released → finished) ---------------- */
  const keyOf = (db, t) => { const f = L.formForTask(db, t); return f && L.toolKey(f); };
  await tc('TC-176', 'Period batch', 'HR creates a period copying the last period\'s tools: before it is opened; a second one; then HR opens it', { status: 'preparing', copied: true, tasks: 0, evaluate: 'refused', second: 'refused', opened: 'open', kept: ['rules', 'policy', 'formulas'], tasksAfter: true }, async () => {
    const x = lab(), last = L.lastPeriodTools(x.db);
    const r = await x.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01', prepare: true, tools: 'copy' });
    const p = () => x.db.periods.find((k) => k.id === r.id);
    L.syncOpenPeriods(x.db);
    const before = { status: p().status, copied: JSON.stringify(p().tools) === JSON.stringify(last.keys) && last.keys.length > 0, tasks: x.db.tasks.filter((t) => t.periodId === r.id).length };
    const gen = await x.run('generateTasks', { periodId: r.id });
    const second = await x.run('createPeriod', { name: 'AY 2030-2031 2nd Semester', deadline: '2099-01-01', prepare: true, tools: 'none' });
    const o = await x.run('openPeriod', { periodId: r.id }); L.syncOpenPeriods(x.db);
    return { ...before, evaluate: gen.ok ? 'allowed' : 'refused', second: second.ok ? 'allowed' : 'refused', opened: o.ok ? p().status : o.error, kept: ['rules', 'policy', 'formulas'].filter((k) => p()[k]), tasksAfter: x.db.tasks.some((t) => t.periodId === r.id) };
  });
  await tc('TC-177', 'Period batch', 'A period that starts with no tools: opening it; then only the students\' lecture tool is added and it is opened; with no earlier period, copying', { open: 'refused', missing: true, groups: ['ST'], oneTool: true, labFallsBack: true, copyNoPeriod: 'refused' }, async () => {
    const x = lab();
    await x.run('closePeriod', { periodId: 'p4' });
    for (const k of x.db.sections) k.term = '2030-1'; // the class lists of the new semester
    x.db.sections[0].classType = 'lab';
    const r = await x.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01', prepare: true, tools: 'none' });
    const empty = await x.run('openPeriod', { periodId: r.id });
    const key = L.toolKey(x.tool());
    await x.run('setPeriodTools', { periodId: r.id, add: key });
    const p = x.db.periods.find((k) => k.id === r.id), missing = L.periodToolCheck(x.db, p).missing.some((m) => m.group !== 'ST');
    await x.run('openPeriod', { periodId: r.id }); L.syncOpenPeriods(x.db);
    const tasks = x.db.tasks.filter((t) => t.periodId === r.id);
    const lab1 = tasks.find((t) => x.db.sections.find((s) => s.id === t.sectionId)?.classType === 'lab');
    const y = lab(); await y.run('startFromScratch');
    const copy = await y.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01', prepare: true, tools: 'copy' });
    return { open: empty.ok ? 'allowed' : 'refused', missing, groups: [...new Set(tasks.map((t) => t.group))], oneTool: tasks.length > 0 && tasks.every((t) => keyOf(x.db, t) === key), labFallsBack: !lab1 || keyOf(x.db, lab1) === key, copyNoPeriod: copy.ok ? 'allowed' : 'refused' };
  });
  await tc('TC-178', 'Period batch', 'While a period is prepared: HR makes a new version of a tool on its list; puts a brand-new tool on the list while it is a draft; uses another brand-new tool; then the period is opened', { newVersion: true, joined: true, autoJoined: true, oldAnswers: 'unchanged', draftRefused: true }, async () => {
    const x = lab(), old = x.tool(), n = x.db.tasks.filter((t) => t.response?.instrumentId === old.id).length;
    await x.run('closePeriod', { periodId: 'p4' });
    for (const k of x.db.sections) k.term = '2030-1';
    const r = await x.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01', prepare: true, tools: 'copy' });
    const v2 = await x.run('reviseForm', { instrumentId: old.id }); await x.run('useForm', { instrumentId: v2.id });
    const made = await x.run('createForm', { targetType: 'COLLEGE_FACULTY', group: 'ST', dept: 'B', name: 'SBAA students' });
    await x.run('addNewFormItem', { instrumentId: made.id, text: 'Explains the lessons clearly' });
    const draftAdd = await x.run('setPeriodTools', { periodId: r.id, add: L.toolKey(x.db.instruments.find((i) => i.id === made.id)) }); // a draft may sit on the list while preparing…
    const drafted = await x.run('openPeriod', { periodId: r.id }); // …but the period does not open with it
    await x.run('useForm', { instrumentId: made.id });
    const other = await x.run('createForm', { targetType: 'COLLEGE_FACULTY', group: 'ST', dept: 'C', name: 'SON students' });
    await x.run('addNewFormItem', { instrumentId: other.id, text: 'Explains the lessons clearly' });
    const used = await x.run('useForm', { instrumentId: other.id }); // not put on the list by hand
    await x.run('openPeriod', { periodId: r.id }); L.syncOpenPeriods(x.db);
    const tasks = x.db.tasks.filter((t) => t.periodId === r.id && t.group === 'ST');
    const sbaa = tasks.filter((t) => L.personIn(x.db, r.id, L.userById(x.db, t.targetId)).dept === 'B');
    return { newVersion: tasks.filter((t) => L.toolKey(old) === keyOf(x.db, t)).every((t) => L.formForTask(x.db, t).id === v2.id), joined: draftAdd.ok && sbaa.length > 0 && sbaa.every((t) => L.formForTask(x.db, t).id === made.id), autoJoined: used.addedTo === 'AY 2030-2031 1st Semester' && x.db.periods.find((k) => k.id === r.id).tools.includes(L.toolKey(x.db.instruments.find((i) => i.id === other.id))), oldAnswers: x.db.tasks.filter((t) => t.response?.instrumentId === old.id).length === n ? 'unchanged' : 'changed', draftRefused: !drafted.ok };
  });
  await tc('TC-179', 'Period batch', 'Removing a tool from an open period nobody answered in; then after one answer; then from a closed period', { removed: true, evaluationsGone: true, afterAnswer: 'refused', closed: 'refused' }, async () => {
    const x = lab();
    await x.run('closePeriod', { periodId: 'p4' });
    for (const k of x.db.sections) k.term = '2030-1';
    const r = await x.run('createPeriod', { name: 'AY 2030-2031 1st Semester', deadline: '2099-01-01', prepare: true, tools: 'copy' });
    await x.run('openPeriod', { periodId: r.id }); L.syncOpenPeriods(x.db);
    const dean = x.db.periods.find((k) => k.id === r.id).tools.find((k) => k.startsWith('COLLEGE_FACULTY|DEAN|'));
    const before = x.db.tasks.filter((t) => t.periodId === r.id && t.group === 'DEAN' && t.targetType !== 'CI').length;
    const rm = await x.run('setPeriodTools', { periodId: r.id, remove: dean });
    const gone = before > 0 && !x.db.tasks.some((t) => t.periodId === r.id && keyOf(x.db, t) === dean);
    const t = x.db.tasks.find((k) => k.periodId === r.id && k.group === 'ST');
    t.response = { answers: {}, weights: {}, submittedAt: '2030-08-01', instrumentId: L.formForTask(x.db, t).id };
    const after = await x.run('setPeriodTools', { periodId: r.id, add: dean });
    const closed = await x.run('setPeriodTools', { periodId: 'p3', remove: L.periodToolKeys(x.db, x.db.periods.find((k) => k.id === 'p3'))[0] });
    return { removed: rm.ok, evaluationsGone: gone, afterAnswer: after.ok ? 'allowed' : 'refused', closed: closed.ok ? 'allowed' : 'refused' };
  });
  await tc('TC-180', 'Period batch', 'Finish: before the results are released; after; withdrawing and reopening a finished period; a database from before (released periods); saved and read again', { early: 'refused', finished: true, withdraw: 'refused', reopen: 'refused', upgraded: ['p1', 'p2'], saved: { status: 'preparing', tools: 0, finished: true } }, async () => {
    const x = lab();
    const early = await x.run('finishPeriod', { periodId: 'p3' });
    const done = await x.run('finishPeriod', { periodId: 'p2' }); // already finished in the sample
    for (const k of x.db.periods) delete k.finished;
    upgradeData(x.db);
    const upgraded = x.db.periods.filter((k) => k.finished).map((k) => k.id);
    delete x.db.periods.find((k) => k.id === 'p2').finished;
    const fin = await x.run('finishPeriod', { periodId: 'p2' });
    const withdraw = await x.run('withdrawRelease', { periodId: 'p2' }), reopen = await x.run('reopenPeriod', { periodId: 'p2', deadline: '2099-01-01' });
    // through the real server and the database
    await act(hr, 'discardPeriod', { periodId: (await call('/api/data', { cookie: hr })).data.periods?.find?.((k) => k.status === 'preparing')?.id || 'none' });
    const np = await act(hr, 'createPeriod', { name: 'AY 2097-2098 1st Semester', deadline: '2098-01-01', startsOn: '2097-12-01', prepare: true, tools: 'none' });
    const row = sql.prepare('SELECT status, tools FROM periods WHERE id=?').get(np.data.result?.id) || {};
    const rel = sql.prepare("SELECT finished FROM periods WHERE id IN ('p1', 'p2')").all(); // released in the sample data
    return { early: early.ok ? 'allowed' : 'refused', finished: !done.ok && fin.ok && !!x.db.periods.find((k) => k.id === 'p2').finished?.at, withdraw: withdraw.ok ? 'allowed' : 'refused', reopen: reopen.ok ? 'allowed' : 'refused', upgraded,
      saved: { status: row.status, tools: row.tools ? JSON.parse(row.tools).length : null, finished: rel.length === 2 && rel.every((k) => !!JSON.parse(k.finished || 'null')?.at) } };
  });

  /* Part L: what each rating means (UB's rubric) and what HR sees as the status of a tool */
  await tc('TC-181', 'Rating meanings', "UB's tools carry what each rating means on the paper tools; a database from before gets them once; a tool where HR cleared them stays cleared", { allUb: true, lecture4: 'The teacher has always displayed or practiced or done the identified indicator', office1: 'Below expectations or needs improvement', upgraded: true, cleared: 'kept' }, async () => {
    const x = lab(), ub = x.db.instruments.filter((i) => i.name.includes('(UB tool)'));
    const lec = x.tool(), office = x.tool('NTP_STAFF', 'NTPHEAD');
    const lecture4 = L.ratingMeanings(lec)[3], office1 = L.ratingMeanings(office)[0];
    for (const i of ub) delete i.meanings;
    ub[1].meanings = [];
    upgradeData(x.db);
    const head = (i) => i.targetType === 'NTP_HEAD'; // the Director/Head of Office tool (Excel) has only the words
    return { allUb: ub.length > 30 && ub.every((i) => i === ub[1] || head(i) || L.ratingMeanings(i).every(Boolean)), lecture4, office1,
      upgraded: L.ratingMeanings(x.db.instruments.find((i) => i.id === ub[0].id)).every(Boolean), cleared: JSON.stringify(ub[1].meanings) === '[]' ? 'kept' : 'refilled' };
  });
  await tc('TC-182', 'Rating meanings', 'HR changes the meanings with the scale: refused on the version in use; saved on a draft; too long or the wrong number refused; all emptied = none; a new highest rating without meanings drops the old ones; the ratings are computed the same', { inUse: 'refused', saved: ['', '', '', 'Always'], refused: [false, false], emptied: [], newScale: ['', '', '', '', ''], sameScore: true }, async () => {
    const x = lab(), lec = x.tool();
    const inUse = await x.run('setFormScale', { instrumentId: lec.id, max: 4, meanings: ['a', 'b', 'c', 'd'] });
    const id = (await x.run('reviseForm', { instrumentId: lec.id })).id, ins = () => x.db.instruments.find((i) => i.id === id);
    await x.run('setFormScale', { instrumentId: id, max: 4, meanings: ['', '', '', '  Always '] });
    const saved = L.ratingMeanings(ins());
    const refused = [await x.run('setFormScale', { instrumentId: id, max: 4, meanings: ['', '', '', 'a'.repeat(301)] }), await x.run('setFormScale', { instrumentId: id, max: 4, meanings: ['a'] })].map((r) => r.ok);
    await x.run('setFormScale', { instrumentId: id, max: 4, meanings: ['', '', '', ''] });
    const emptied = ins().meanings;
    await x.run('setFormScale', { instrumentId: id, max: 4, meanings: ['a', 'b', 'c', 'd'] });
    await x.run('setFormScale', { instrumentId: id, max: 5, words: ['Poor', '', '', '', 'Excellent'] });
    const newScale = L.ratingMeanings(ins());
    const a = L.computeTarget(x.db, 'p2', 'fac_a1').final;
    for (const i of x.db.instruments) delete i.meanings;
    const b = L.computeTarget(x.db, 'p2', 'fac_a1').final;
    return { inUse: inUse.ok ? 'allowed' : 'refused', saved, refused, emptied, newScale, sameScore: a != null && a === b };
  });
  await tc('TC-183', 'Rating meanings', 'Through the real server: HR saves meanings on a draft; the database keeps them; a student answering a UB tool receives its meanings', { saved: ['w', 'x', 'y', 'z'], student: true }, async () => {
    const data = (await call('/api/data', { cookie: hr })).data;
    const lec = data.instruments.find((i) => i.name.includes('(UB tool)') && i.targetType === 'COLLEGE_FACULTY' && i.group === 'ST' && !i.dept && !i.variant && i.active !== false && !i.status);
    let d = data.instruments.find((i) => i.status === 'draft' && i.targetType === lec.targetType && i.group === lec.group && !i.dept && !i.variant);
    if (!d) d = { id: (await act(hr, 'reviseForm', { instrumentId: lec.id })).data.result.id };
    await act(hr, 'setFormScale', { instrumentId: d.id, max: 4, meanings: ['w', 'x', 'y', 'z'] });
    const row = sql.prepare('SELECT meanings FROM instruments WHERE id=?').get(d.id) || {};
    const sv = (await call('/api/data', { cookie: stu })).data;
    const student = (sv.instruments || []).some((i) => i.name.includes('(UB tool)') && /^The teacher has always/.test(i.meanings?.[3] || ''));
    await act(hr, 'discardForm', { instrumentId: d.id });
    return { saved: JSON.parse(row.meanings || '[]'), student };
  });
  await tc('TC-184', 'Tool status', 'What HR sees: a finished tool no open period has is "Ready"; on the list of an open period it is "In use"; a period from before (no list) counts every tool in use', { brandNew: 'ready', inOpen: 'in-use', legacy: 'in-use', draft: 'draft' }, async () => {
    const x = lab();
    for (const t of x.db.tasks) if (x.db.periods.find((p) => p.id === t.periodId)?.status === 'open') delete t.response; // nobody answered yet, so the tool starts at once
    const c = await x.run('createForm', { targetType: 'COLLEGE_FACULTY', group: 'ST', dept: 'C', name: 'Peer check' });
    const draft = L.shownToolStatus(x.db, x.db.instruments.find((i) => i.id === c.id));
    const it = x.db.criteria[0].id;
    await x.run('addFormItem', { instrumentId: c.id, criterionId: it });
    const u = await x.run('useForm', { instrumentId: c.id });
    const ins = x.db.instruments.find((i) => i.id === c.id);
    const open = x.db.periods.find((p) => p.status === 'open');
    open.tools = (open.tools || L.periodToolKeys(x.db, open)).filter((k) => k !== L.toolKey(ins));
    const brandNew = u.ok ? L.shownToolStatus(x.db, ins) : u.error;
    x.db = structuredClone(x.db); // a new copy, as after every change
    const o2 = x.db.periods.find((p) => p.id === open.id); o2.tools = [...o2.tools, L.toolKey(ins)];
    const inOpen = L.shownToolStatus(x.db, x.db.instruments.find((i) => i.id === c.id));
    x.db = structuredClone(x.db); delete x.db.periods.find((p) => p.id === open.id).tools;
    const legacy = L.shownToolStatus(x.db, x.db.instruments.find((i) => i.id === c.id));
    return { brandNew, inOpen, legacy, draft };
  });
  /* ---------------- Part M: API security (SQL injection, tampering, what each role receives, idle, rate, origin) ---------------- */
  const { getDb } = await import('../server/db.js');
  const { ageSession } = await import('../server/auth.js');
  const { LIMITS } = await import('../server/config.js');
  const { resetRateLimits } = await import('../server/guard.js');
  // a request with any headers and any method (fetch would tidy up some of them)
  const raw = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve) => {
    const r = http.request({ host: 'localhost', port: server.address().port, path: p, method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers } }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let data = {}; try { data = JSON.parse(d); } catch { /* not JSON */ } resolve({ status: res.statusCode, data, headers: res.headers }); }); });
    r.on('error', (e) => resolve({ status: 0, data: { error: e.code } }));
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
  const count = (t) => sql.prepare(`SELECT count(*) n FROM ${t}`).get().n;

  await tc('TC-185', 'Security: SQL injection', 'Sign in with \' OR \'1\'=\'1\' --, hr\'--, admin\'; DROP TABLE users; --; HR creates an account named Robert\'); DROP TABLE users;--; renames a department to \'); DELETE FROM responses; --; a class list with SQL in its cells (preview)', { signIn: [401, 401, 401], account: 200, nameKept: true, usersPlusOne: true, deptKept: true, classList: 200, nothingDeleted: true }, async () => {
    const before = { users: count('users'), tasks: count('tasks'), responses: count('responses'), sections: count('sections') };
    const signIn = [];
    for (const u of ["' OR '1'='1' --", "hr'--", "admin'; DROP TABLE users; --"]) signIn.push((await call('/api/auth/login', { body: { username: u, password: "' OR '1'='1" } })).status);
    const evil = "Robert'); DROP TABLE users;--";
    const a = await act(hr, 'createUser', { name: evil, username: 'robert_t', email: 'robert_t@ubaguio.edu', role: 'TP', position: 'faculty', dept: 'A' });
    const nameKept = sql.prepare('SELECT name FROM users WHERE username = ?').get('robert_t')?.name === evil;
    const note = "'); DELETE FROM responses; --", dept = sql.prepare("SELECT id, name FROM departments WHERE id = 'A'").get();
    await act(hr, 'updateDepartment', { deptId: dept.id, name: note });
    const deptKept = sql.prepare('SELECT name FROM departments WHERE id = ?').get(dept.id).name === note;
    await act(hr, 'updateDepartment', { deptId: dept.id, name: dept.name });
    const csv = "section code,subject,teacher name,teacher email,student ID,student name,student UB email\nX'; DROP TABLE sections;--,Sub' OR 1=1,T,fac_a1@ubaguio.edu,20269999,\"Ann'); DELETE FROM tasks;--\",20269999@s.ubaguio.edu";
    const hrData = (await call('/api/data', { cookie: hr })).data;
    const classList = (await act(hr, 'importClassList', { csv, dept: 'A', term: hrData.periods.find((p) => p.status === 'open')?.term, preview: true })).status;
    const after = { users: count('users'), tasks: count('tasks'), responses: count('responses'), sections: count('sections') };
    return { signIn, account: a.status, nameKept, usersPlusOne: after.users === before.users + 1, deptKept, classList, nothingDeleted: after.tasks >= before.tasks && after.responses === before.responses && after.sections === before.sections };
  });

  await tc('TC-186', 'Security: tampered ids and roles', 'A student submits / saves another student\'s evaluation; marks another person\'s notification; sends an HR action with role "HR" in it; approves results; sends {"$ne": null} as an id; action names constructor, toString, hasOwnProperty, __proto__; a dean plans for another department\'s teacher; a teacher for a colleague; a changed cookie', { submit: 403, draft: 403, notification: 404, roleInBody: 403, approve: 403, objectId: 'refused', names: [404, 404, 404, 404], deanOtherDept: 403, colleague: 403, cookie: 401, answerUnchanged: true }, async () => {
    const studentId = sql.prepare("SELECT id FROM users WHERE username = 'st_a10'").get().id;
    const other = sql.prepare("SELECT id FROM tasks WHERE evaluator_id <> ? AND evaluator_group = 'ST' ORDER BY id LIMIT 1").get(studentId);
    const answer = () => JSON.stringify(sql.prepare('SELECT * FROM responses WHERE task_id = ?').get(other.id) || null);
    const answerBefore = answer();
    const submit = (await act(student, 'submitEvaluation', { taskId: other.id, answers: {} })).status;
    const draft = (await act(student, 'saveDraft', { taskId: other.id, answers: {} })).status;
    const n = sql.prepare('SELECT id FROM notifications WHERE user_id <> ? LIMIT 1').get(studentId);
    const notification = (await act(student, 'markNotificationRead', { id: n?.id || 'none' })).status;
    const roleInBody = (await act(student, 'createPeriod', { name: 'X', deadline: '2030-01-01', role: 'HR', user: { role: 'HR' } })).status;
    const closed = sql.prepare("SELECT id FROM periods WHERE status = 'closed' AND release_stage = 'faculty' LIMIT 1").get()?.id;
    const approve = (await act(student, 'approveRelease', { periodId: closed })).status;
    const obj = (await act(student, 'submitEvaluation', { taskId: { $ne: null }, answers: { $gt: 0 } })).status;
    const names = [];
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) names.push((await act(hr, name, {})).status);
    const dean = await login('dean_a');
    const facB = sql.prepare("SELECT id FROM users WHERE role = 'TP' AND position = 'faculty' AND dept = 'B' LIMIT 1").get().id;
    const deanOtherDept = (await act(dean, 'createPlan', { targetId: facB, periodId: closed, areas: ['x'], actions: 'x', reviewBy: '2030-01-01' })).status;
    const colleague = (await act(fac, 'createPlan', { targetId: sql.prepare("SELECT id FROM users WHERE username = 'fac_a2'").get().id, periodId: closed, areas: ['x'], actions: 'x', reviewBy: '2030-01-01' })).status;
    const cookie = (await call('/api/data', { cookie: student.replace(/=.*/, '=' + 'a'.repeat(43)) })).status;
    return { submit, draft, notification, roleInBody, approve, objectId: obj >= 400 && obj < 500 ? 'refused' : `HTTP ${obj}`, names, deanOtherDept, colleague, cookie, answerUnchanged: answer() === answerBefore };
  });

  await tc('TC-187', 'Security: tampered addresses and file paths', 'A student adds ?userId=hr&role=HR to the data address; addresses that are not evalU\'s (/api/users, GET on an action, ../ in an action); the app files server asked for ../secret.txt, %2e%2e/secret.txt, ..\\secret.txt, /.env', { sameData: true, noHrParts: true, notFound: [404, 404, 404], files: 'no file' }, async () => {
    const plain = (await call('/api/data', { cookie: student })).data;
    const tampered = (await call('/api/data?userId=hr&role=HR&periodId=all', { cookie: student })).data;
    const notFound = [(await raw('/api/users', { headers: { cookie: student } })).status, (await raw('/api/actions/createPeriod', { headers: { cookie: hr } })).status, (await raw('/api/actions/..%2Fdata', { method: 'POST', headers: { cookie: hr }, body: {} })).status];
    const { staticFiles } = await import('../server/static.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-files-')), dist = path.join(root, 'dist');
    fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><div id="root"></div>'); fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP SECRET'); fs.writeFileSync(path.join(root, '.env'), 'TOP SECRET');
    const serve = staticFiles(dist);
    const s = http.createServer((req, res) => { try { serve(req, res); } catch (e) { res.writeHead(599); res.end(String(e)); } });
    await new Promise((r) => s.listen(0, r));
    const get = (p) => new Promise((resolve) => { http.get({ host: 'localhost', port: s.address().port, path: p }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve(d)); }).on('error', () => resolve('')); });
    const texts = [];
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/..%2f..%2fsecret.txt', '/.env', '/../.env']) texts.push(await get(p));
    s.close();
    const strip = (d) => JSON.stringify(d.tasks.map((t) => t.id).sort());
    return { sameData: strip(plain) === strip(tampered) && plain.users.length === tampered.users.length, noHrParts: !['assignments', 'accessRoles', 'settings'].some((k) => k in tampered) && tampered.results.length === 0, notFound, files: texts.some((t) => t.includes('TOP SECRET')) ? 'LEAKED' : 'no file' };
  });

  await tc('TC-188', 'Security: only what each role needs', 'A period a VP returned with a reason; a field added to periods later; then the data of a student, a teacher and a dean: period fields outside the list, the reason, approvals, who changed the rules, formula drafts, tools and departments; the teacher\'s and the dean\'s ratings computed from what they receive', { student: { extraFields: [], reason: false, newField: false, rulesBy: false, drafts: 0, scoring: 0 }, teacher: { extraFields: [], reason: false, newField: false, rulesBy: false, drafts: 0, fewerTools: true, sameRating: true }, dean: { extraFields: [], reason: false, newField: false, rulesBy: false, drafts: 0, fewerTools: true, sameRating: true }, hrAndVp: { reason: true } }, async () => {
    const vpReason = 'Faculty A1 scores look too high: please check';
    const live = getDb(), p0 = live.periods[0], keepRejections = p0.rejections;
    p0.rejections = [...(p0.rejections || []), { userId: 'vp', name: 'Vice President', reason: vpReason, at: new Date().toISOString() }]; // as a VP returned it
    p0.laterField = 'not for everyone'; // as if a field were added to periods later
    const allowed = new Set(['id', 'name', 'startDate', 'deadline', 'status', 'releaseStage', 'thresholdChecked', 'depts', 'tools', 'people', 'policy', 'openedAt', 'participationRule', 'finished', 'auto', 'rules', 'formulas']);
    const hrData = await whole(hr);
    const facId = sql.prepare("SELECT id FROM users WHERE username = 'fac_a1'").get().id;
    const released = hrData.periods.filter((p) => p.status === 'closed' && p.releaseStage === 'faculty').map((p) => p.id);
    const rating = (d) => released.map((pid) => L.computeTarget(d, pid, facId).final);
    const look = async (cookie) => {
      const d = (await call('/api/data', { cookie })).data, text = JSON.stringify(d);
      return {
        d,
        extraFields: [...new Set(d.periods.flatMap((p) => Object.keys(p)).filter((k) => !allowed.has(k)))],
        reason: text.includes(vpReason), newField: text.includes('not for everyone'),
        rulesBy: d.policies.some((p) => 'byName' in p || 'reason' in p) || d.periods.some((p) => 'approvals' in p || 'rejections' in p),
        drafts: d.formulas.filter((f) => f.status !== 'active' || 'meta' in f).length,
      };
    };
    const st = await look(student), te = await look(fac), de = await look(await login('dean_a'));
    const vpText = JSON.stringify((await call('/api/data', { cookie: vp })).data);
    delete p0.laterField; p0.rejections = keepRejections;
    const pick = ({ d, ...rest }) => rest; // eslint-disable-line no-unused-vars
    return {
      student: { ...pick(st), scoring: Object.keys(st.d.rules).length + st.d.formulas.length },
      teacher: { ...pick(te), fewerTools: te.d.instruments.length < hrData.instruments.length && te.d.departments.length <= hrData.departments.length, sameRating: JSON.stringify(rating(te.d)) === JSON.stringify(rating(hrData)) && rating(hrData).some((x) => x != null) },
      dean: { ...pick(de), fewerTools: de.d.instruments.length < hrData.instruments.length, sameRating: JSON.stringify(rating(de.d)) === JSON.stringify(rating(hrData)) },
      hrAndVp: { reason: JSON.stringify(hrData).includes(vpReason) && vpText.includes(vpReason) },
    };
  });

  await tc('TC-189', 'Security: idle sign-out, rate limit, origin', 'A session unused for 31 minutes; the browser\'s idle check after 20 + 11 minutes; activity after 20 minutes, then 20 more; 6 requests when 5 a minute are allowed, and another account meanwhile; a change sent from another site, from evalU\'s own page, and with Sec-Fetch-Site cross-site; a sign-in from another site', { idle: 401, idleMessage: true, checkIsNotActivity: 401, activityKeeps: 200, rate: [200, 200, 200, 200, 200, 429], retryAfter: true, otherAccount: 200, otherSite: 403, ownPage: 200, crossSite: 403, signInOtherSite: 403 }, async () => {
    const asReq = (cookie) => ({ headers: { cookie } });
    const a = await login('fac_a2');
    ageSession(asReq(a), 31);
    const r1 = await raw('/api/data', { headers: { cookie: a } });
    const b = await login('fac_a2');
    ageSession(asReq(b), 20);
    await raw('/api/auth/me', { headers: { cookie: b, 'X-Evalu-Check': 'idle' } }); // only looks
    ageSession(asReq(b), 11);
    const checkIsNotActivity = (await raw('/api/auth/me', { headers: { cookie: b, 'X-Evalu-Check': 'idle' } })).status;
    const c = await login('fac_a2');
    ageSession(asReq(c), 20);
    await raw('/api/data', { headers: { cookie: c } }); // used
    ageSession(asReq(c), 20);
    const activityKeeps = (await raw('/api/data', { headers: { cookie: c } })).status;

    const keep = LIMITS.requestsPerMinute;
    resetRateLimits(); LIMITS.requestsPerMinute = 5;
    const rate = []; let last;
    for (let i = 0; i < 6; i++) { last = await raw('/api/data', { headers: { cookie: c } }); rate.push(last.status); }
    const otherAccount = (await raw('/api/data', { headers: { cookie: hr } })).status;
    LIMITS.requestsPerMinute = keep; resetRateLimits();

    const host = `localhost:${server.address().port}`;
    const send = (headers) => raw('/api/actions/markNotificationsRead', { method: 'POST', headers: { cookie: hr, ...headers }, body: {} });
    const otherSite = (await send({ Origin: 'https://evil.example' })).status;
    const ownPage = (await send({ Origin: `http://${host}` })).status;
    const crossSite = (await send({ 'Sec-Fetch-Site': 'cross-site' })).status;
    const signInOtherSite = (await raw('/api/auth/login', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: { username: 'hr', password: 'demo1234' } })).status;
    return { idle: r1.status, idleMessage: /30 minutes without activity/.test(r1.data.error || ''), checkIsNotActivity, activityKeeps, rate, retryAfter: Number(last.headers['retry-after']) > 0, otherAccount, otherSite, ownPage, crossSite, signInOtherSite };
  });

  /* ---------------- Part N: speed at university size (look-ups instead of reading every evaluation) ---------------- */
  await tc('TC-190', 'Speed: look-ups give the same results', 'Look-ups built, then an answer saved into one evaluation; every result computed with look-ups and on a fresh copy; the same notification twice, and once after one was added by hand; the daily work due, done, and due again the next day', { draftSeen: true, sameResults: true, sameViews: true, notify: [true, false, false, true], due: [true, false, true] }, async () => {
    const live = getDb();
    // an evaluation somebody can still answer: its look-ups are built (computeTarget, the evaluator's data), then a draft is saved
    const open = new Set(live.periods.filter((p) => p.status === 'open' && !L.notStarted(p) && !L.deadlinePassed(p)).map((p) => p.id));
    const t = live.tasks.find((x) => open.has(x.periodId) && !x.response && live.users.find((u) => u.id === x.evaluatorId)?.active !== false);
    let draftSeen = false;
    if (t) {
      const who = live.users.find((u) => u.id === t.evaluatorId);
      L.computeTarget(live, t.periodId, t.targetId); L.tasksBy(live, who.id);
      const c = await login(who.username);
      const ins = L.formForTask(live, t);
      const answers = { [ins.items[0].criterionId]: 2 };
      await act(c, 'saveDraft', { taskId: t.id, answers });
      const mine = (await call('/api/data', { cookie: c })).data.tasks.find((x) => x.id === t.id);
      draftSeen = JSON.stringify(mine?.draft?.answers) === JSON.stringify(answers) && L.tasksBy(getDb(), who.id).find((x) => x.id === t.id)?.draft != null;
    }
    // results with the look-ups of the live data and on a fresh copy (no look-up built yet)
    const now = getDb(), copy = structuredClone(now);
    const sameResults = now.periods.every((p) => JSON.stringify(L.computeAll(now, p.id)) === JSON.stringify(L.computeAll(copy, p.id))
      && JSON.stringify(now.sections.map((s) => L.sectionStatsByRole(now, p.id, s.id))) === JSON.stringify(copy.sections.map((s) => L.sectionStatsByRole(copy, p.id, s.id))));
    const { viewFor } = await import('../server/view.js');
    const sameViews = ['hr', 'vp', 'dean_a', 'chair_a', 'fac_a1', 'st_a01', 'st_b03'].every((u) => { const user = now.users.find((x) => x.username === u); return !user || JSON.stringify(viewFor(now, user)) === JSON.stringify(viewFor(copy, user)); });
    // notifications: the same key is sent once, also when one was added without notify
    const d = structuredClone(now);
    const n1 = L.notify(d, { key: 'tc190|a', userId: 'hr', kind: 'reminder', text: 'a' });
    const n2 = L.notify(d, { key: 'tc190|a', userId: 'hr', kind: 'reminder', text: 'a' });
    d.notifications.push({ id: 'n_tc190', key: 'tc190|b', userId: 'hr', kind: 'reminder', at: new Date().toISOString(), read: false, text: 'b' });
    const n3 = L.notify(d, { key: 'tc190|b', userId: 'hr', kind: 'reminder', text: 'b' });
    const n4 = L.notify(d, { key: 'tc190|c', userId: 'hr', kind: 'reminder', text: 'c' });
    // the daily work: due when not done today; not due once done (the server then copies nothing); due again tomorrow
    const w = structuredClone(now), at = Date.now();
    for (const p of w.periods) if (p.status === 'open') { p.status = 'open'; if (p.auto) delete p.auto.synced; delete p.lastForecast; }
    if (!w.periods.some((p) => p.status === 'open' && !L.notStarted(p) && !L.deadlinePassed(p, at))) { const p = w.periods.find((x) => x.status === 'open') || w.periods[0]; Object.assign(p, { status: 'open', startDate: L.localDay(new Date(at - 86400000)), deadline: L.localDay(new Date(at + 30 * 86400000)) }); }
    const dueBefore = L.dailyWorkDue(w, at);
    L.runDailyAutomation(w, at);
    return { draftSeen, sameResults, sameViews, notify: [n1, n2, n3, n4], due: [dueBefore, L.dailyWorkDue(w, at), L.dailyWorkDue(w, at + 86400000)] };
  });

  await tc('TC-191', 'Speed: HR changes save and send only what changed', 'The evaluations and notifications are locked against changes in place; HR renames a department with the stamps of its data, then without them; HR adds a teacher (new evaluations); a student saves a draft, then HR changes something with its old stamps; what is in memory is what the database has', { locked: true, keptAfterRename: ['tasks', 'assignments', 'results'], fullWithoutStamps: true, newEvaluationsSent: true, afterOtherChange: true, sameAsDatabase: true }, async () => {
    const live = getDb();
    let locked = Object.isFrozen(live.tasks[0]) && Object.isFrozen(live.notifications[0] || {});
    try { live.tasks[0].group = 'X'; locked = false; } catch { /* refused: it is locked */ }
    const hd = (stamps) => ({ cookie: hr, 'X-Evalu-Have': Object.entries(stamps).map(([k, v]) => `${k}=${v}`).join(',') });
    const first = (await raw('/api/data', { headers: { cookie: hr } })).data;
    const dept = live.departments.find((d) => d.id === 'B');
    const renamed = (await raw('/api/actions/updateDepartment', { method: 'POST', headers: hd(first.stamps), body: { deptId: 'B', name: `${dept.name} ` } })).data.data;
    const keptAfterRename = renamed.kept;
    const plain = (await raw('/api/actions/updateDepartment', { method: 'POST', headers: { cookie: hr }, body: { deptId: 'B', name: dept.name } })).data.data;
    const fullWithoutStamps = Array.isArray(plain.tasks) && plain.tasks.length > 0 && !plain.kept.length;
    const before = plain.tasks.length;
    const added = (await raw('/api/actions/createUser', { method: 'POST', headers: hd(plain.stamps), body: { name: 'Stamp Teacher', username: 'stamp_t', email: 'stamp_t@ubaguio.edu', role: 'TP', position: 'faculty', dept: 'B' } })).data.data;
    const newEvaluationsSent = !added.kept.includes('tasks') && added.tasks.length > before && added.stamps.tasks !== plain.stamps.tasks;
    // somebody else changes an evaluation: HR's stamps are old, so the evaluations come again
    const open = new Set(getDb().periods.filter((p) => p.status === 'open' && !L.notStarted(p) && !L.deadlinePassed(p)).map((p) => p.id));
    const t = getDb().tasks.find((x) => open.has(x.periodId) && !x.response && x.evaluatorId !== 'hr' && getDb().users.find((u) => u.id === x.evaluatorId)?.active !== false);
    let afterOtherChange = t ? false : 'no open evaluation';
    if (t) {
      const c = await login(getDb().users.find((u) => u.id === t.evaluatorId).username);
      const saved = await act(c, 'saveDraft', { taskId: t.id, answers: { [L.formForTask(getDb(), t).items[0].criterionId]: 3 } });
      if (saved.status !== 200) afterOtherChange = `draft not saved: ${saved.status} ${saved.data.error}`;
      const again = (await raw('/api/actions/markNotificationsRead', { method: 'POST', headers: hd(added.stamps), body: {} })).data.data;
      if (afterOtherChange === false) afterOtherChange = !again.kept.includes('tasks') && Array.isArray(again.tasks);
    }
    // memory and database: the same evaluations, drafts, answers and notifications
    const now = getDb();
    const ids = (rows) => rows.map((r) => r.id).sort().join();
    const drafts = Object.fromEntries(sql.prepare('SELECT id, draft FROM tasks').all().map((r) => [r.id, r.draft]));
    const sameAsDatabase = ids(sql.prepare('SELECT id FROM tasks').all()) === ids(now.tasks)
      && now.tasks.every((x) => (drafts[x.id] ?? null) === (x.draft ? JSON.stringify(x.draft) : null))
      && sql.prepare('SELECT count(*) n FROM responses').get().n === now.tasks.filter((x) => x.response).length
      && sql.prepare('SELECT count(*) n FROM answers').get().n === now.tasks.reduce((a, x) => a + (x.response ? Object.keys(x.response.answers).length : 0), 0)
      && ids(sql.prepare('SELECT id FROM notifications').all()) === ids(now.notifications);
    return { locked, keptAfterRename, fullWithoutStamps, newEvaluationsSent, afterOtherChange, sameAsDatabase };
  });

  await tc('TC-192', 'Speed: two semesters at university size', 'HR\'s data with 250,000 evaluations (two semesters of 20,000 students; one function call cannot take that many items)', { opened: true, all: true }, async () => {
    const { viewFor, periodData } = await import('../server/view.js');
    const big = structuredClone(getDb());
    const base = big.tasks.slice();
    for (let i = 0; big.tasks.length < 250000; i++) { const t = base[i % base.length]; big.tasks.push({ ...t, id: `big_${i}` }); }
    let view = null;
    try { view = viewFor(big, big.users.find((u) => u.id === 'hr')); } catch { /* the error this test is about */ }
    const hr = big.users.find((u) => u.id === 'hr'), later = (view?.archive?.periods || []).reduce((n, id) => n + periodData(big, hr, id).tasks.length, 0);
    return { opened: !!view, all: view?.tasks.length + later === big.tasks.length };
  });
  await tc('TC-193', 'Speed: finished periods when a page opens them', 'HR opens evalU (two finished periods); a page opens each; HR changes something with and without its stamps; a third period is finished; every period finished; a VP; a student asks for a finished period; a period that does not exist', { archived: true, noneOfThem: true, othersWhole: true, summary: true, sameResults: true, keptAfterChange: true, finishedKeeps: true, checklistWhole: true, vp: true, student: true, missing: 404 }, async () => {
    const { viewFor, periodData } = await import('../server/view.js');
    const B = await import('../src/lib/archive.js'), { cyclePeriod } = await import('../src/lib/cycle.js');
    const db = buildSeed(), copy = (o) => JSON.parse(JSON.stringify(o)); // what the browser receives
    for (const id of ['p1', 'p2']) db.periods.find((p) => p.id === id).finished = { at: '2026-01-01T00:00:00Z', by: 'HR' };
    const hrU = db.users.find((u) => u.id === 'hr'), vpU = db.users.find((u) => u.id === 'vp'), fin = ['p1', 'p2'];
    const v = copy(viewFor(db, hrU)), out = {};
    out.archived = JSON.stringify(v.archive?.periods) === JSON.stringify(fin);
    out.noneOfThem = !v.tasks.some((t) => fin.includes(t.periodId)) && !v.assignments.some((t) => fin.includes(t.periodId));
    out.othersWhole = db.periods.filter((p) => !fin.includes(p.id)).every((p) => v.tasks.filter((t) => t.periodId === p.id).length === db.tasks.filter((t) => t.periodId === p.id).length);
    // what the pages need to know without the evaluations: computed from every evaluation of those periods
    const old = db.tasks.filter((t) => fin.includes(t.periodId)), same = (a, b) => JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...b].sort());
    out.summary = same(old.filter((t) => t.response?.instrumentId).map((t) => t.response.instrumentId), v.archive.instruments) && same(old.map((t) => t.group), v.archive.groups)
      && same(old.map((t) => t.sectionId).filter(Boolean), v.archive.sections) && same(old.filter((t) => t.response && t.sectionId).map((t) => t.sectionId), v.archive.answeredSections)
      && same(old.flatMap((t) => Object.keys(t.response?.answers || {})), v.archive.criteria)
      && fin.every((id) => JSON.stringify([...L.toolsOfPeriod(db, id)].map(([k, n]) => [k, n.answered])) === JSON.stringify(v.archive.tools[id]) && L.toolsOfPeriod(v, id).size === L.toolsOfPeriod(db, id).size);
    // the pages load them: the same results as with everything
    let d = B.withArchive(null, v);
    for (const id of fin) d = B.withPeriod(d, copy(periodData(db, hrU, id)));
    // every number of every result (to 9 decimals: HR's copy lists students' answers in another order, so sums differ in the 15th);
    // the browser's copy of an account has fewer fields
    const results = (x, id) => JSON.stringify(L.computeAll(x, id).map((r) => ({ ...r, target: r.target?.id })), (k, n) => (typeof n === 'number' ? +n.toFixed(9) : n));
    out.sameResults = d.loaded.length === 2 && db.periods.every((p) => results(d, p.id) === results(db, p.id));
    // a change: with the stamps the evaluations are kept; without them they are sent; the loaded periods stay either way
    const kept = B.withArchive(d, B.withKept(d, copy(viewFor(db, hrU, d.stamps)))), sent = B.withArchive(d, B.withKept(d, copy(viewFor(db, hrU))));
    out.keptAfterChange = kept.kept.includes('tasks') && kept.tasks.length === d.tasks.length && sent.tasks.length === d.tasks.length && sent.loaded.length === 2;
    // HR finishes another period: its evaluations are not sent again, the browser keeps the ones it has
    const db2 = structuredClone(db); db2.periods.find((p) => p.id === 'p3').finished = { at: '2026-06-01T00:00:00Z', by: 'HR' };
    const v2 = copy(viewFor(db2, hrU, d.stamps)), after = B.withArchive(d, B.withKept(d, v2));
    out.finishedKeeps = !v2.kept.includes('tasks') && !v2.tasks.some((t) => t.periodId === 'p3') && after.loaded.includes('p3') && after.tasks.length === d.tasks.length && B.isLoaded(after, 'p3');
    // the period the Overview's checklist is about comes whole, even when it is finished
    const db3 = structuredClone(db); db3.periods = db3.periods.filter((p) => p.status === 'closed'); for (const p of db3.periods) p.finished ||= { at: '2026-06-01T00:00:00Z' };
    out.checklistWhole = !viewFor(db3, hrU).archive.periods.includes(cyclePeriod(db3).id) && viewFor(db3, hrU).archive.periods.length === db3.periods.length - 1;
    // a VP: the same periods, without the summary; a period's evaluations without who gave them
    const vv = copy(viewFor(db, vpU)), vp1 = copy(periodData(db, vpU, 'p1'));
    out.vp = JSON.stringify(vv.archive?.periods) === JSON.stringify(fin) && !('instruments' in vv.archive) && vp1.tasks.length > 0 && vp1.tasks.every((t) => t.evaluatorId === null || t.evaluatorId === 'vp') && !('assignments' in vp1);
    // a student gets no archive, and asking for a finished period gives only their own evaluations of it
    const st = db.users.find((u) => u.role === 'ST' && db.tasks.some((t) => t.evaluatorId === u.id && t.periodId === 'p1')), sv = copy(viewFor(db, st));
    out.student = !sv.archive && JSON.stringify(copy(periodData(db, st, 'p1')).tasks) === JSON.stringify(sv.tasks.filter((t) => t.periodId === 'p1'));
    out.missing = (await call('/api/period-data?periodId=nope', { cookie: hr })).status;
    return out;
  });
  await tc('TC-194', 'Sign in with the UB account', 'Not set up: no button. Set up (with a pretend Google): a teacher and a student sign in with their UB Google accounts; a UB email with no evalU account; a personal Gmail; a UB address that is not a UB-managed account; an old or copied link; Cancel on Google\'s page; a student signing in for the first time (no new password asked, the first password stops working)',
    { off: { button: false, goes: '/?signin=off' }, button: true, teacher: 'fac_a1', student: 'st_a10', noAccount: '/?signin=noaccount', gmail: '/?signin=notub', notManaged: '/?signin=notub', badLink: '/?signin=expired', cancelled: '/?signin=cancelled', firstTime: { signedIn: true, askedNewPassword: false, oldPasswordWorks: false }, accountsMade: 0 }, async () => {
    const offStart = await fetch(`http://localhost:${server.address().port}/api/auth/google`, { redirect: 'manual' });
    const off = { button: (await call('/api/auth/options')).data.google, goes: offStart.headers.get('location') };
    // a pretend Google token address: it hands back the details the test put in the one-time code
    const google = http.createServer((req, res) => {
      let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
        const f = new URLSearchParams(b);
        if (f.get('client_secret') !== 'test-secret' || !f.get('code_verifier') || !/\/api\/auth\/google\/callback$/.test(f.get('redirect_uri') || '')) { res.writeHead(400); res.end('{}'); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id_token: 'h.' + f.get('code') + '.s' }));
      });
    });
    await new Promise((r) => google.listen(0, r));
    try {
      const r = strip(await realServer(`
        const raw = (p, cookie) => fetch(base + p, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
        const back = async (claims, { badState } = {}) => {
          const s = await raw('/api/auth/google');
          const at = new URL(s.headers.get('location')), ck = s.headers.get('set-cookie').split(';')[0];
          const code = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: 'test-client', exp: Date.now() / 1000 + 600, email_verified: true, nonce: at.searchParams.get('nonce'), ...claims })).toString('base64url');
          const r = await raw('/api/auth/google/callback?code=' + code + '&state=' + (badState ? 'copied' : at.searchParams.get('state')), ck);
          const sid = ((r.headers.get('set-cookie') || '').match(/evalu_sid=[^;,]+/) || [''])[0];
          return { to: r.headers.get('location'), sid };
        };
        const who = async (sid) => (await call('/api/auth/me', { cookie: sid })).data.user;
        const before = sql.prepare('SELECT count(*) n FROM users').get().n;
        const t = await back({ email: 'fac_a1@ubaguio.edu', hd: 'ubaguio.edu' });
        const st = await back({ email: 'st_a10@s.ubaguio.edu', hd: 's.ubaguio.edu' });
        const hr = await call('/api/auth/login', { body: { username: 'hr', password: 'demo1234' } });
        const s2 = sql.prepare("SELECT id, username, email FROM users WHERE role = 'ST' AND username <> 'st_a10' LIMIT 1").get();
        const reset = await call('/api/actions/resetPassword', { body: { userId: s2.id }, cookie: hr.cookie });
        const first = await back({ email: s2.email, hd: 's.ubaguio.edu' });
        const firstUser = await who(first.sid);
        return {
          button: (await call('/api/auth/options')).data.google,
          teacher: t.to === '/' && (await who(t.sid))?.username, student: st.to === '/' && (await who(st.sid))?.username,
          noAccount: (await back({ email: 'no.one@ubaguio.edu', hd: 'ubaguio.edu' })).to,
          gmail: (await back({ email: 'fac_a1@gmail.com' })).to,
          notManaged: (await back({ email: 'fac_a1@ubaguio.edu' })).to,
          badLink: (await back({ email: 'fac_a1@ubaguio.edu', hd: 'ubaguio.edu' }, { badState: true })).to,
          cancelled: (await raw('/api/auth/google/callback?error=access_denied')).headers.get('location'),
          firstTime: { signedIn: reset.status === 200 && firstUser?.username === s2.username, askedNewPassword: !!firstUser?.mustChangePassword, oldPasswordWorks: (await call('/api/auth/login', { body: { username: s2.username, password: reset.data.result.tempPassword } })).status === 200 },
          accountsMade: sql.prepare('SELECT count(*) n FROM users').get().n - before };`,
        { EVALU_DEMO: '1', EVALU_GOOGLE_CLIENT_ID: 'test-client', EVALU_GOOGLE_CLIENT_SECRET: 'test-secret', EVALU_GOOGLE_TOKEN_URL: `http://localhost:${google.address().port}/token` }));
      return { off, ...r };
    } finally { google.close(); }
  });
} finally {
  server.close();
}

/* ---------------- report ---------------- */
const passed = results.filter((r) => r.pass).length;
let commit = 'unknown'; try { commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
const md = [
  '# evalU validation test report',
  '',
  `Run: ${new Date().toISOString()} · Node ${process.version} · code version ${commit} · fresh test database with the sample data`,
  '',
  `**Result: ${passed} of ${results.length} test cases passed.**`,
  '',
  'Each case runs automatically (`npm run test:validation`). "Actual" is measured during this run, not written by hand.',
  'Part A checks the computation rules on controlled data; Part B runs the real server, database and access control;',
  'Part C checks the formula engine and its approval and versions; Part D the comment analysis; Part E the computation modules (plug-ins), the effective period and the reproducibility of stored results; Part F HR-configurable evaluator groups and access control; Part H evaluation tool drafts and checks, and adding an evaluator group; Part I semesters, notifications and the process steps; Part J released results, participation rule, evaluator groups and departments; Part K classes per semester and what the period does by itself; Part L the period batch, what each rating means and the status HR sees; Part M API security (SQL injection, tampered ids and addresses, what each role receives, idle sign-out, rate limit, origin); Part N speed at university size (look-ups give the same results; HR changes save and send only what changed; two semesters); Part G the margin of error, form reliability, participation forecast, development follow-up and the fixes from the 20 Nov 2026 test.',
  '',
  '| ID | Requirement | Scenario | Expected | Actual | Result |',
  '|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.req} | ${r.scenario} | ${r.expected} | ${r.actual} | ${r.pass ? 'PASS' : '**FAIL**'} |`),
  '',
  'Limits of this report: these are developer-run functional, security and integration tests on simulated data. They do not replace the stakeholder evaluation (ISO/IEC 25010 questionnaire) or confirmation of the rules by HRMC.',
  '',
].join('\n');
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/test-report.md', md);
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.scenario}${r.pass ? '' : `\n      expected ${r.expected}\n      actual   ${r.actual}`}`);
console.log(`\n${passed}/${results.length} passed · report written to docs/test-report.md`);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows keeps the database file open until exit */ }
process.exit(passed === results.length ? 0 : 1);
