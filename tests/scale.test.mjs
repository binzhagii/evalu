// Load test at university size (QA-04): builds a temporary database the size of UB, then measures what people wait for.
// Run:  npm run test:scale            (20,000 students, each in 6 classes of 40)
//       npm run test:scale -- 5000    (any other number of students)
//       npm run test:scale -- 20000 2 (with an earlier semester of the same size, released and finished)
// Writes docs/load-test-report-ub.md (-<students> and -<n>sem added for other sizes). Uses a temporary database (never server/data); it is deleted at the end.
import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STUDENTS = Number(process.argv[2]) || 20000;
const SEMESTERS = Math.max(1, Number(process.argv[3]) || 1);
const RUN = `npm run test:scale${STUDENTS === 20000 && SEMESTERS === 1 ? '' : ` -- ${STUDENTS}${SEMESTERS > 1 ? ` ${SEMESTERS}` : ''}`}`;
const PER_STUDENT = 6, CLASS_SIZE = 40, TEACHERS_PER_SCHOOL = 70, ANSWERED = 0.6;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evalu-scale-'));
Object.assign(process.env, { EVALU_DATA_DIR: dir, EVALU_DEMO: '1', EVALU_NO_LOG: '1', EVALU_RATE_LIMIT: '1000000' });
const { handleApi } = await import('../server/api.js');
const { getDb, save, draftOf } = await import('../server/db.js');
const { viewFor } = await import('../server/view.js');
const L = await import('../src/lib/logic.js');

const server = http.createServer(async (req, res) => { if (!(await handleApi(req, res))) { res.writeHead(404); res.end(); } });
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
await fetch(`http://localhost:${port}/api/auth/me`); // creates the sample database
const time = (fn) => { const s = performance.now(); const r = fn(); return [r, performance.now() - s]; };
const sec = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
const MB = (b) => `${(b / 1048576).toFixed(b < 1048576 ? 2 : 1)} MB`;

/* ---------- the data: the sample data plus UB's size ---------- */
console.log(`building ${STUDENTS} students...`);
const db = structuredClone(getDb());
const hash = db.users.find((u) => u.id === 'st_a01').passwordHash;
const colleges = db.departments.filter((d) => d.kind === 'college').map((d) => d.id);
for (const d of colleges) for (const pos of ['dean', 'chair']) {
  if (!db.users.some((u) => u.dept === d && u.position === pos)) db.users.push({ id: `${pos}_${d}`, username: `${pos}_${d.toLowerCase()}`, name: `${pos} ${d}`, role: 'TP', position: pos, dept: d, passwordHash: hash, active: true });
}
const teachers = {}, students = Object.fromEntries(colleges.map((d) => [d, []]));
for (const d of colleges) {
  teachers[d] = [];
  for (let i = 0; i < TEACHERS_PER_SCHOOL; i++) { const id = `t_${d}_${i}`; db.users.push({ id, username: id.toLowerCase(), name: `Teacher ${d} ${i}`, role: 'TP', position: 'faculty', dept: d, passwordHash: hash, active: true }); teachers[d].push(id); }
}
for (let i = 0; i < STUDENTS; i++) {
  const d = colleges[i % colleges.length], id = `s_${i}`;
  db.users.push({ id, username: id, name: `Student ${i}`, role: 'ST', position: 'student', dept: d, passwordHash: hash, active: true });
  students[d].push(id);
}
let n = 0;
for (const d of colleges) {
  const list = students[d];
  for (let r = 0; r < PER_STUDENT; r++) {
    const shift = (r * 37) % list.length, rot = [...list.slice(shift), ...list.slice(0, shift)]; // other classmates in each subject
    for (let k = 0; k < rot.length; k += CLASS_SIZE) { n++; db.sections.push({ id: `x${n}`, code: `${d}-${r}-${k / CLASS_SIZE}`, subject: `Subject ${d} ${r}`, facultyId: teachers[d][n % TEACHERS_PER_SCHOOL], dept: d, studentIds: rot.slice(k, k + CLASS_SIZE), term: '2026-1' }); }
  }
}
save(db);
const withTasks = structuredClone(getDb());
L.syncOpenPeriods(withTasks);
const open = withTasks.periods.find((p) => p.status === 'open');
const answer = (d, task) => {
  const ins = L.formForTask(d, task); if (!ins) return null;
  return { answers: Object.fromEntries(ins.items.map((it, j) => [it.criterionId, 2 + ((task.id.charCodeAt(task.id.length - 1) + j) % 3)])), weights: L.effectiveWeights(ins), instrumentId: ins.id, max: L.toolMax(ins), comment: null, submittedAt: new Date().toISOString() };
};
withTasks.tasks.forEach((task, i) => {
  if (task.periodId !== open.id || task.response) return;
  if (task.group === 'ST' && (i % 100) >= ANSWERED * 100) return; // 60% of the students answered; every staff evaluation
  task.response = answer(withTasks, task);
});
// earlier semesters: the same classes, released and finished, 70% of the students answered
const earlier = SEMESTERS > 1 ? withTasks.periods.filter((p) => p.status === 'closed' && p.releaseStage === 'faculty').slice(-(SEMESTERS - 1)) : [];
for (const prev of earlier) {
  const copies = withTasks.tasks.filter((k) => k.periodId === open.id).map((k, i) => ({ ...k, id: `${prev.id}_${i}`, periodId: prev.id, draft: null, response: null }));
  copies.forEach((k, i) => { if (k.group !== 'ST' || i % 100 < 70) k.response = answer(withTasks, k); });
  for (const k of copies) withTasks.tasks.push(k);
  prev.people = { ...(prev.people || {}), ...(open.people || {}) };
  prev.finished = { at: new Date().toISOString(), by: 'load test' };
}
save(withTasks);
const data = getDb();
const size = { semesters: 1 + earlier.length, allEvaluations: data.tasks.length, accounts: data.users.length, students: data.users.filter((u) => u.role === 'ST').length, classes: data.sections.length, evaluations: data.tasks.filter((t) => t.periodId === open.id).length, answered: data.tasks.filter((t) => t.periodId === open.id && t.response).length };
console.log(size);

/* ---------- the daily work and HR's results, measured one part at a time on a copy ---------- */
const parts = [];
{
  const d = structuredClone(getDb());
  parts.push(['Copy made before each HR change (evaluations and notifications are shared, not copied)', time(() => draftOf(getDb()))[1]]);
  parts.push(['Evaluations follow the classes (every day, and after HR changes classes or people)', time(() => L.syncOpenPeriods(d))[1]]);
  parts.push(['Early warnings (once a day)', time(() => L.forecastWarnings(d, open.id))[1]]);
  parts.push(['Reminders (once a day in the last 7 days)', time(() => L.sendReminders(d, open.id))[1]]);
  parts.push(['Participation alerts (once a day in the last 7 days)', time(() => L.participationAlerts(d, open.id))[1]]);
  parts.push(["HR's results: every rating of the period (Overview, Reports, Patterns; runs in HR's browser)", time(() => L.computeAll(d, open.id))[1]]);
  parts.push(['Preparing one student\'s data', time(() => viewFor(d, d.users.find((u) => u.id === 's_0')))[1]]);
}

/* ---------- through the server ---------- */
const req = (p, { method = 'GET', cookie, body, headers = {} } = {}) => new Promise((resolve) => {
  const s = performance.now();
  // agent: false: a new connection each time (reusing one the server is just closing gives ECONNRESET)
  const r = http.request({ host: 'localhost', port, path: p, method, agent: false, headers: { ...headers, ...(cookie && { cookie }), 'accept-encoding': 'gzip', ...(body && { 'content-type': 'application/json' }) } }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => {
      const buf = Buffer.concat(chunks), ms = performance.now() - s;
      const plain = res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(buf) : buf;
      const p0 = performance.now(); let json = {}; try { json = JSON.parse(plain); } catch { /* not JSON */ }
      resolve({ status: res.statusCode, ms, parse: performance.now() - p0, sent: buf.length, size: plain.length, data: json, cookie: (res.headers['set-cookie'] || [''])[0].split(';')[0] });
    });
  });
  r.on('error', (e) => { console.error(`${method} ${p}: ${e.code}`); resolve({ status: 0, ms: performance.now() - s, sent: 0, size: 0, data: {}, cookie: '' }); });
  if (body) r.write(JSON.stringify(body));
  r.end();
});
const login = async (u) => (await req('/api/auth/login', { method: 'POST', body: { username: u, password: 'demo1234' } })).cookie;
const submit = (cookie, d, task) => req('/api/actions/submitEvaluation', { method: 'POST', cookie, body: { taskId: task.id, answers: Object.fromEntries(L.formForTask(d, task).items.map((it) => [it.criterionId, 3])) } });
const todo = (d) => d.tasks?.find((k) => k.periodId === open.id && !k.response);
let errors = 0;

console.log('measuring through the server...');
const hr = await login('hr');
const first = await req('/api/data', { cookie: hr });
// after the day's work nothing is due, so the server copies nothing until tomorrow
const [due, dueMs] = time(() => L.dailyWorkDue(getDb()));
parts.splice(1, 0, [`Checking whether daily work is due (every 5 minutes, and when somebody opens evalU)${due ? '' : ': nothing due, so no copy is made'}`, dueMs]);
const opening = [];
let hrStamps = null, hrArchive = [];
// what HR's browser sends with a change: the stamps of the lists it has (unchanged ones do not come back)
const have = () => (hrStamps ? { 'X-Evalu-Have': Object.entries(hrStamps).map(([k, v]) => `${k}=${v}`).join(',') } : {});
for (const [who, u] of [['HR', 'hr'], ['VP', 'vp'], ['Dean', 'dean_a'], ['Program chair', 'chair_a'], ['Teacher', 't_a_1'], ['Student', 's_0']]) {
  const c = u === 'hr' ? hr : await login(u);
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await req('/api/data', { cookie: c }));
  if (runs.some((r) => r.status !== 200)) errors++;
  opening.push({ who, size: runs[0].size, sent: runs[0].sent, ms: Math.min(...runs.map((r) => r.ms)), parse: Math.min(...runs.map((r) => r.parse)) });
  if (u === 'hr') { hrStamps = runs.at(-1).data.stamps; hrArchive = runs.at(-1).data.archive?.periods || []; }
}
// a results page shows a finished period: its evaluations come then (HR and the VPs open evalU without them)
const finishedLoad = hrArchive.length ? await req(`/api/period-data?periodId=${encodeURIComponent(hrArchive.at(-1))}`, { cookie: hr }) : null;
if (finishedLoad && finishedLoad.status !== 200) errors++;
const change = await req('/api/actions/markNotificationsRead', { method: 'POST', cookie: hr, body: {}, headers: have() });
hrStamps = change.data.data?.stamps || hrStamps;
// a change that saves the database (and makes the evaluations follow): HR renames a department
const rename = await req('/api/actions/updateDepartment', { method: 'POST', cookie: hr, body: { deptId: colleges[0], name: `${data.departments.find((d) => d.id === colleges[0]).name} (renamed)` }, headers: have() });
if (rename.status !== 200) errors++;
const one = await login('s_7');
const oneData = (await req('/api/data', { cookie: one })).data;
const oneSubmit = todo(oneData) ? await submit(one, oneData, todo(oneData)) : null;
if (oneSubmit && oneSubmit.status !== 200) errors++;
// 50 students at the same time (signed in before): open evalU, then submit one evaluation
const cookies = await Promise.all(Array.from({ length: 50 }, (_, i) => login(`s_${(100 + i) * 3}`)));
const s0 = performance.now();
const rush = await Promise.all(cookies.map(async (c) => {
  const a = await req('/api/data', { cookie: c });
  const task = todo(a.data);
  if (!task) return { open: a.ms };
  const b = await submit(c, a.data, task);
  if (b.status !== 200) errors++;
  return { open: a.ms, submit: b.ms, ok: b.status === 200 };
}));
const rushAll = performance.now() - s0;
const p95 = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : null; };
// HR opens evalU while a student submits
const other = await login('s_901');
const otherData = (await req('/api/data', { cookie: other })).data;
const [hrOpen, stSubmit] = await Promise.all([req('/api/data', { cookie: hr }), todo(otherData) ? submit(other, otherData, todo(otherData)) : null]);
const memory = process.memoryUsage().rss;
server.close();

/* ---------- the report ---------- */
const md = [
  '# evalU load test at university size',
  '',
  `Run: ${new Date().toISOString()} · Node ${process.version} · ${(os.cpus()[0]?.model || 'CPU').trim()} · ${Math.round(os.totalmem() / 2 ** 30)} GB RAM · \`${RUN}\``,
  '',
  `**Data:** ${size.accounts.toLocaleString('en-US')} accounts (${size.students.toLocaleString('en-US')} students, each in ${PER_STUDENT} classes of ${CLASS_SIZE}; ${TEACHERS_PER_SCHOOL} teachers, a dean and a program chair in each of the ${colleges.length} colleges), ${size.classes.toLocaleString('en-US')} classes, and ${size.evaluations.toLocaleString('en-US')} evaluations in the open period, ${size.answered.toLocaleString('en-US')} of them answered (${Math.round(ANSWERED * 100)}% of the students, every staff evaluation).${size.semesters > 1 ? ` Plus ${size.semesters - 1} earlier semester${size.semesters > 2 ? 's' : ''} of the same size, released and finished: ${size.allEvaluations.toLocaleString('en-US')} evaluations in all.` : ''}`,
  '',
  `**Result:** ${errors} failed request(s). The first opening of the day, which also does the daily work, took **${sec(first.ms)}**. Server memory: ${MB(memory)}.`,
  '',
  '## The daily work and HR\'s results, one part at a time',
  '',
  'Node does one thing at a time, so while a part runs on the server, everyone else waits.',
  '',
  '| Part | Time |',
  '|---|---|',
  ...parts.map(([k, ms]) => `| ${k} | ${sec(ms)} |`),
  '',
  '## Opening evalU (best of 3)',
  '',
  '| Who | Data | Sent (compressed) | Server and network | Then reading it, as a browser does |',
  '|---|---|---|---|---|',
  ...opening.map((r) => `| ${r.who} | ${MB(r.size)} | ${MB(r.sent)} | ${sec(r.ms)} | ${sec(r.parse)} |`),
  '',
  '## Using it',
  '',
  '| Situation | Result |',
  '|---|---|',
  `| HR opens a finished period on a results page (its evaluations come only then) | ${finishedLoad ? `${sec(finishedLoad.ms)}, then ${sec(finishedLoad.parse)} reading it; ${MB(finishedLoad.size)} (${MB(finishedLoad.sent)} sent)` : 'no finished period'} |`,
  `| HR marks the notifications read | ${sec(change.ms)}, and ${MB(change.size)} of data comes back |`,
  `| HR renames a department (a change that is saved and makes the evaluations follow the classes) | ${sec(rename.ms)}, and ${MB(rename.size)} of data comes back |`,
  `| One student submits | ${oneSubmit ? sec(oneSubmit.ms) : 'no evaluation left to answer'} |`,
  `| 50 students open evalU and submit at the same moment | all done in ${sec(rushAll)}; 95% opened within ${sec(p95(rush.map((r) => r.open)))} and submitted within ${sec(p95(rush.map((r) => r.submit)))}; ${rush.filter((r) => r.ok).length} submitted |`,
  `| HR opens evalU while a student submits | HR ${sec(hrOpen.ms)}; the student waits ${stSubmit ? sec(stSubmit.ms) : '-'} |`,
  '',
  `Notes: the server and the simulated users run on the same computer. The data is generated (${size.semesters === 1 ? 'one semester; earlier semesters add to HR\'s data' : `${size.semesters} semesters`}). HR's results are timed on the server; HR's browser runs the same calculation, so a slower computer takes longer.`,
  '',
].join('\n');
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync(`docs/load-test-report-ub${STUDENTS === 20000 ? '' : `-${STUDENTS}`}${SEMESTERS > 1 ? `-${SEMESTERS}sem` : ''}.md`, md);
console.log(md);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* database file still open on Windows */ }
process.exit(errors ? 1 : 0);
