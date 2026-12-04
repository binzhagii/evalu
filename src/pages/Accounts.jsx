import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
<<<<<<< HEAD
import { ROLES, POSITIONS, localDay, needsDept, deptName, plural, isNursingDept, nursingDepts, activeDepts, schoolDepts, isPastClass, evaluatorGroups, defaultEvaluatorGroups } from '../lib/logic';
import { Card, Select, Badge, Avatar, Empty, newestFirst, useNav, useNavArgs, usePages, useTab, Tabs, Screen, ask } from '../ui';
=======
import { ROLES, POSITIONS, needsDept, deptName, missingUbDepartments, isNursingDept, nursingDepts, evaluatorGroups, defaultEvaluatorGroups, groupName, evaluateeRoles, evaluateeRoleName, accessRoleName, targetType, targetTypesOf } from '../lib/logic';
import { Card, Select, Badge, Avatar, Empty, SaveInput, newestFirst, usePages, ask } from '../ui';
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e

/* ---------------- change your own password ---------------- */
export function PasswordForm({ onDone, submitLabel = 'Change password', askCurrent = true }) {
  const { changePassword } = useApp();
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    setErr('');
    if ((askCurrent && !cur) || !pw) return setErr('Fill in every field.');
    if (pw !== pw2) return setErr('The two new passwords do not match.');
    setBusy(true);
    const r = await changePassword(cur, pw);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setCur(''); setPw(''); setPw2('');
    onDone?.();
  };
  const type = show ? 'text' : 'password';
  return (
    <form onSubmit={go} noValidate className="pw-form">
      {askCurrent && <label className="field"><span>Current password</span><input type={type} value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></label>}
      <label className="field"><span>New password</span><input type={type} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus={!askCurrent} /></label>
      <label className="field"><span>Repeat new password</span><input type={type} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>
      <label className="inline muted"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passwords</label>
      <p className="muted">At least 8 characters, with a letter and a number. Don't include your username.</p>
      {err && <div className="login-err" role="alert">{err}</div>}
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
    </form>
  );
}

/** Shown after signing in with a temporary password: nothing else is available until it is changed. */
export function ForcedPasswordChange() {
  const { user, logout } = useApp();
  return (
    <div className="login-wrap">
      <div className="login-bg" aria-hidden="true" />
      <main className="login-center">
        <header className="login-head"><div className="login-logo">eval<span>U</span></div></header>
        <div className="login-card">
          <h1>Create your new password</h1>
          <p className="muted">Hi {user.name}. You signed in with your first password (your ID). Before you continue, create your own password. Only you will know it.</p>
          <p className="muted small">At least 8 characters, with a letter and a number, and not your ID.</p>
          <PasswordForm submitLabel="Save and continue" askCurrent={false} />
          <p className="lc-foot"><button type="button" className="ghost" onClick={logout}>Log out</button></p>
        </div>
      </main>
    </div>
  );
}

/* ---------------- emails (HR) ---------------- */
const STATUS = { waiting: ['pending', 'waiting'], sent: ['completed', 'sent'], failed: ['overdue', 'failed'], skipped: ['muted', 'not sent'] };
function Outbox() {
  const { act } = useApp();
  const [box, setBox] = useState(null);
  const load = async () => { const r = await act('emailOutbox'); if (r) setBox(r); };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps, react/set-state-in-effect
  const { rows, bar } = usePages(box?.rows || [], String(box?.rows?.length || 0), 10);
  if (!box) return <Card><p className="muted">Loading…</p></Card>;
  const c = box.counts;
  return (
    <Card title="Emails" actions={<span className="row" style={{ margin: 0 }}>{c.failed > 0 && <button className="ghost" onClick={async () => { if (await act('retryEmails')) load(); }}>Send the failed ones again</button>}<button className="ghost" onClick={load}>Refresh</button></span>}>
      {box.ready
        ? <div className="note ok"><b>Sending is on</b>, from {box.from}.{box.url ? <> Emails link to {box.url}.</> : <> Set EVALU_APP_URL so emails include evalU's address.</>}</div>
        : <div className="note warn"><b>Email is not set up yet</b>, so nothing is sent: the emails wait here. To send them, the server needs a sending account (EVALU_SMTP_HOST, EVALU_SMTP_USER, EVALU_SMTP_PASS; see README). Until then, use <b>Show first password</b> or <b>Download for mail merge</b> under Accounts.</div>}
      <p>Every notification is also emailed to the person's UB email, with the account email (username and first password) when an account is made or a password is reset. <b>{c.waiting}</b> waiting · <b>{c.sent}</b> sent · <b>{c.failed}</b> failed · <b>{c.skipped}</b> not sent (too old, or the person already signed in).</p>
      {box.studentReminders > 0 && <p className="muted small">{plural(box.studentReminders, 'reminder')} to students are counted but not listed: who has not answered stays private.</p>}
      {rows.length === 0 ? <Empty icon="bell" title="No emails yet" /> : <>
        <table>
          <thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th></tr></thead>
          <tbody>{rows.map((e) => <tr key={e.id}><td>{new Date(e.at).toLocaleString()}</td><td>{e.to_email}</td><td>{e.subject}</td><td><Badge kind={STATUS[e.status]?.[0]}>{STATUS[e.status]?.[1] || e.status}</Badge>{e.error && <div className="muted small">{e.error}</div>}</td></tr>)}</tbody>
        </table>
        {bar}
      </>}
    </Card>
  );
}

/* ---------------- My account (everyone) ---------------- */
export function MyAccount() {
  const { db, user } = useApp();
  const [done, setDone] = useState(false);
  return (
    <>
      <Card title="My account">
        <table className="kv">
          <tbody>
            <tr><th>Name</th><td>{user.name}</td></tr>
            <tr><th>Username</th><td>{user.username}</td></tr>
            <tr><th>UB email</th><td>{user.email || '—'}</td></tr>
            <tr><th>Role</th><td>{accessRoleName(db, user.accessRoleId || user.role)}{Object.keys(POSITIONS[user.role] || {}).length > 1 && ` — ${POSITIONS[user.role][user.position] || user.position}`}</td></tr>
            {user.dept && <tr><th>Department</th><td>{deptName(db, user.dept)}</td></tr>}
          </tbody>
        </table>
        <p className="muted">To correct your name, role or department, contact the HRMC office.</p>
      </Card>
      <Card title="Change password">
        {done && <div className="note ok">Your password was changed. You were signed out on other devices.</div>}
        <PasswordForm onDone={() => setDone(true)} />
      </Card>
    </>
  );
}

/* ---------------- HR: accounts ---------------- */
const EMPTY = { name: '', username: '', email: '', role: 'ST', accessRoleId: 'ST', position: 'student', dept: '', sectionIds: [], evaluatorGroupIds: [], evaluateeTypeIds: [] };

const ClassBox = ({ s, on, onChange, where }) => <label className="inline"><input type="checkbox" checked={on} onChange={() => onChange(s.id)} /> {s.code} <span className="muted small">{s.subject}{where ? ` · ${where}` : ''}</span></label>;

function AccountForm({ initial, onSave, onCancel, saveLabel }) {
  const { db } = useApp();
  const [f, setF] = useState(initial);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setRole = (accessRoleId) => {
    const profile = db.accessRoles.find((r) => r.id === accessRoleId);
    if (!profile) return;
    const role = profile.template;
    const position = Object.keys(POSITIONS[role])[0];
    setF((x) => {
      const dept = needsDept(role) ? x.dept : '';
      return { ...x, role, accessRoleId, position, dept, sectionIds: role === 'ST' ? x.sectionIds : [], evaluatorGroupIds: defaultEvaluatorGroups(role, position), evaluateeTypeIds: role === 'ST' ? [] : [targetType(db, { role, position, dept })].filter(Boolean) };
    });
  };
  // this semester's classes of the department, and the classes of other departments they are in (general education)
  const [other, setOther] = useState(''); // another department whose classes are shown too
  const now = db.sections.filter((s) => !isPastClass(db, s));
  const classes = now.filter((s) => s.dept === f.dept || f.sectionIds.includes(s.id));
  const otherClasses = other ? now.filter((s) => s.dept === other && !classes.includes(s)) : [];
  // Clinical Instructors are only in the School of Nursing
  const chosenDept = db.departments.find((d) => d.id === f.dept);
  const positions = Object.entries(POSITIONS[f.role]).filter(([k]) => k !== 'ci' || !chosenDept || isNursingDept(chosenDept) || f.position === 'ci');
  // offices have only non-teaching personnel; a deactivated department stays for someone already in it
  const deptChoices = (f.position === 'ci' ? nursingDepts(db) : f.role === 'NTP' ? activeDepts(db) : schoolDepts(db)).concat(chosenDept?.active === false ? [chosenDept] : []);
  const setPosition = (v) => setF((x) => {
    const keep = v !== 'ci' || isNursingDept(db.departments.find((d) => d.id === x.dept));
    const currentDefaults = defaultEvaluatorGroups(x.role, x.position);
    const additional = (x.evaluatorGroupIds || []).filter((id) => !currentDefaults.includes(id));
    const evaluatorGroupIds = [...new Set([...defaultEvaluatorGroups(x.role, v), ...additional])];
    const dept = keep ? x.dept : (nursingDepts(db)[0]?.id || '');
    const oldType = targetType(db, { role: x.role, position: x.position, dept: x.dept });
    const newType = targetType(db, { role: x.role, position: v, dept });
    const evaluateeTypeIds = [...new Set([...(x.evaluateeTypeIds || []).filter((id) => id !== oldType), newType].filter(Boolean))];
    return { ...x, position: v, dept, sectionIds: keep ? x.sectionIds : [], evaluatorGroupIds, evaluateeTypeIds };
  });
  const setDepartment = (dept) => setF((x) => {
    const oldType = targetType(db, { role: x.role, position: x.position, dept: x.dept });
    const newType = targetType(db, { role: x.role, position: x.position, dept });
    return { ...x, dept, sectionIds: [], evaluateeTypeIds: [...new Set([...(x.evaluateeTypeIds || []).filter((id) => id !== oldType), newType].filter(Boolean))] };
  });
  const toggle = (id) => set('sectionIds', f.sectionIds.includes(id) ? f.sectionIds.filter((x) => x !== id) : [...f.sectionIds, id]);
  const toggleEvaluatorGroup = (id) => set('evaluatorGroupIds', (f.evaluatorGroupIds || []).includes(id) ? f.evaluatorGroupIds.filter((x) => x !== id) : [...(f.evaluatorGroupIds || []), id]);
  const groups = (db.evaluatorGroups || []).filter((g) => g.active !== false && g.id !== 'ST');
  const evaluatees = evaluateeRoles(db).filter((r) => r.active !== false || (f.evaluateeTypeIds || []).includes(r.id));
  const toggleEvaluateeRole = (id) => set('evaluateeTypeIds', (f.evaluateeTypeIds || []).includes(id) ? f.evaluateeTypeIds.filter((x) => x !== id) : [...(f.evaluateeTypeIds || []), id]);
  return (
    <div className="acc-form">
      <div className="row">
        <label>Full name<br /><input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Juan Dela Cruz" /></label>
        <label>Username<br /><input value={f.username} onChange={(e) => set('username', e.target.value.toLowerCase())} placeholder="e.g. 20226699" /></label>
        <label>Official UB email<br /><input type="email" value={f.email} onChange={(e) => set('email', e.target.value.toLowerCase())} placeholder={f.role === 'ST' ? 'e.g. 20226699@s.ubaguio.edu' : 'e.g. jdelacruz@ubaguio.edu'} /></label>
      </div>
      <p className="muted">People sign in with this email. Only official UB addresses (ending in ubaguio.edu) are accepted.</p>
      <div className="row">
        <label>Access role<br /><Select value={f.accessRoleId || f.role} onChange={setRole}>{db.accessRoles.filter((r) => r.active !== false || r.id === f.accessRoleId).map((r) => <option key={r.id} value={r.id}>{r.name} — {ROLES[r.template]}</option>)}</Select></label>
        <label>Position<br /><Select value={f.position} onChange={setPosition}>{positions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></label>
        {needsDept(f.role) && (
          <label>Department<br />
<<<<<<< HEAD
            <Select value={f.dept} onChange={(v) => setF((x) => ({ ...x, dept: v }))}>
=======
            <Select value={f.dept} onChange={setDepartment}>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
              <option value="">Choose…</option>
              {deptChoices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </label>
        )}
      </div>
      {f.position === 'ci' && <p className="muted">Clinical Instructors are only in the School of Nursing, so only Nursing students evaluate them.</p>}
<<<<<<< HEAD
      {f.position === 'ci' && !nursingDepts(db).length && <div className="note warn">Add the School of Nursing under Departments & offices first.</div>}
      {['TP', 'NTP'].includes(f.role) && (
=======
      {f.position === 'ci' && !nursingDepts(db).length && <div className="note warn">Add the School of Nursing under Departments first.</div>}
      {f.role !== 'ST' && (
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
        <div className="row">
          <span className="muted">Can evaluate as:</span>
          {groups.map((g) => <label key={g.id} className="inline"><input type="checkbox" checked={(f.evaluatorGroupIds || []).includes(g.id)} onChange={() => toggleEvaluatorGroup(g.id)} /> {g.name}</label>)}
          {!groups.length && <span className="muted">No evaluator groups are configured yet.</span>}
        </div>
      )}
      {f.role !== 'ST' && (
        <div className="row">
          <span className="muted">Can be evaluated as:</span>
          {evaluatees.map((r) => <label key={r.id} className="inline"><input type="checkbox" checked={(f.evaluateeTypeIds || []).includes(r.id)} onChange={() => toggleEvaluateeRole(r.id)} /> {r.name}</label>)}
          {!evaluatees.length && <span className="muted">No evaluatee roles are configured yet.</span>}
        </div>
      )}
      {f.role === 'ST' && f.dept && (
        <div className="row">
          <span className="muted">Classes:</span>
          {classes.length ? classes.map((s) => <ClassBox key={s.id} s={s} on={f.sectionIds.includes(s.id)} onChange={toggle} where={s.dept !== f.dept && deptName(db, s.dept)} />) : <span className="muted">No classes in this department this semester.</span>}
        </div>
      )}
      {f.role === 'ST' && f.dept && (
        <div className="row">
          <label className="inline">Add a class of another department <Select value={other} onChange={setOther} aria-label="Another department's classes"><option value="">Choose the department…</option>{schoolDepts(db).filter((d) => d.id !== f.dept && now.some((s) => s.dept === d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></label>
          {otherClasses.map((s) => <ClassBox key={s.id} s={s} on={false} onChange={toggle} />)}
          {other && !otherClasses.length && <span className="muted">All of its classes are already chosen above.</span>}
        </div>
      )}
      <div className="row">
        <button onClick={() => onSave(f)}>{saveLabel}</button>
        {onCancel && <button className="ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}

function TempPasswordNote({ info, onClose }) {
  const box = useRef(null);
  const [copied, setCopied] = useState(false);
  // bring the box into view (e.g. after "Reset password" far down the list)
  useEffect(() => { box.current?.scrollIntoView({ block: 'center' }); }, [info]);
  const copy = async () => { try { await navigator.clipboard.writeText(info.tempPassword); setCopied(true); } catch { setCopied(false); } };
  return (
    <div ref={box} className="note ok row" style={{ justifyContent: 'space-between' }}>
      <span>
        First password for <b>{info.username}</b>: <code className="temp-pw">{info.tempPassword}</code> (their ID)<br />
        <span className="muted">An email with it goes to their UB email. They must create their own password when they first sign in. Until then you can see it again with <b>Show first password</b> in the list of accounts.</span>
      </span>
      <span className="row" style={{ margin: 0 }}>
        <button className="ghost" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        <button className="ghost" onClick={onClose}>Done</button>
      </span>
    </div>
  );
}

const SAMPLE_STAFF = `name,UB email,position,department or office
Maria Santos,msantos@ubaguio.edu,Dean,SIT
"Dela Cruz, Juan",jdcruz@ubaguio.edu,Program Chair,SIT
Ana Reyes,areyes@ubaguio.edu,Office Head,Office of the Registrar`;
/** Deans, program chairs, office heads, staff…: many accounts from one file. */
function StaffImport() {
  const { act } = useApp();
  const [csv, setCsv] = useState('');
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (preview) => { setBusy(true); const r = await act('importStaff', { csv, preview }); setBusy(false); if (r) { setOut(r); if (!preview && !r.errorCount) setCsv(''); } };
  return (
<<<<<<< HEAD
    <Card title="Import staff from a file">
        <p className="muted">For deans, chairs, principals, office heads and staff. Teachers and students come from class lists.</p>
        <p className="muted">One person per line: <code>name, UB email, position, department or office</code>. The department can be its name or its letters, for example SIT. People who already have an account are skipped.</p>
        <label className="file-pick"><input type="file" accept=".csv,.txt,text/csv" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { setCsv(await file.text()); setOut(null); } e.target.value = ''; }} />Choose CSV file…</label>
        <textarea rows={5} value={csv} onChange={(e) => { setCsv(e.target.value); setOut(null); }} placeholder={SAMPLE_STAFF} aria-label="Staff list" />
        <div className="row"><button className="ghost" disabled={busy || !csv.trim()} onClick={() => run(true)}>1. Check file</button><button disabled={busy || !out?.preview || !out.created} onClick={() => run(false)}>2. Import staff list</button></div>
        {out && <div className={`note ${out.errorCount ? 'warn' : 'ok'}`}>
          <b>{out.preview ? 'Check result (nothing saved yet):' : 'Imported.'}</b> {out.rows} row(s) read, <b>{out.created} account(s)</b> {out.preview ? 'would be created' : 'created'}{out.existing ? `, ${out.existing} already had one` : ''}.{out.errorCount > 0 && ` ${out.errorCount} row(s) have a problem and are skipped:`}
          {out.errors.length > 0 && <ul>{out.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          {out.preview && out.summary.length > 0 && <ul className="muted">{out.summary.map((x) => <li key={x}>{x}</li>)}</ul>}
          {out.passwords?.length > 0 && <><p><b>Temporary passwords.</b> Give each one privately. Until the person signs in, you can see it again under Accounts.</p>
            <table><thead><tr><th>Name</th><th>UB email</th><th>Temporary password</th></tr></thead><tbody>{out.passwords.map((p) => <tr key={p.username}><td>{p.name}</td><td>{p.email}</td><td><code className="temp-pw">{p.tempPassword}</code></td></tr>)}</tbody></table></>}
        </div>}
=======
    <Card title={`Departments (${db.departments.length})`}>
      {db.departments.length === 0 && <div className="note warn"><b>Add your departments first.</b> Every student, teacher and staff member belongs to one.</div>}
      {missingUbDepartments(db).length > 0 && (
        <div className="row">
          <button className="ghost" onClick={async () => { setMsg(''); const r = await act('addUbDepartments'); if (r) setMsg(`${r.added} University of Baguio department(s) added.`); }}>
            Add the {missingUbDepartments(db).length} missing UB department(s)
          </button>
          <span className="muted">{missingUbDepartments(db).map((d) => d.id).join(', ')}</span>
        </div>
      )}
      <div className="row">
        <input className="wide" placeholder="Department name, e.g. School of Nursing" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Select value={kind} onChange={setKind}><option value="college">College</option><option value="basic">Basic Education</option></Select>
        <button onClick={add}>Add department</button>
      </div>
      {msg && <div className="note">{msg}</div>}
      {db.departments.length > 0 && (
        <table>
          <thead><tr><th>Department</th><th>Type</th><th>People</th><th /></tr></thead>
          <tbody>{newestFirst(db.departments).map((d) => (
            <tr key={d.id}>
              <td><SaveInput className="wide" value={d.name} onSave={(v) => act('updateDepartment', { deptId: d.id, name: v })} /></td>
              <td><Select value={d.kind} onChange={(v) => act('updateDepartment', { deptId: d.id, kind: v })}><option value="college">College</option><option value="basic">Basic Education</option></Select></td>
              <td>{people(d.id)}</td>
              <td><button className="ghost" disabled={inUse(d.id)} title={inUse(d.id) ? 'People, classes or forms still belong to this department' : ''}
                onClick={async () => { if (await ask(`Delete ${d.name}?`, 'This department is removed from the list.', { ok: 'Delete department', danger: true })) act('deleteDepartment', { deptId: d.id }); }}>Delete</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="muted">Click a name to rename it. Department type supplies the starting evaluator groups and weights; HR can configure the approved scoring under Scoring &amp; calculation.</p>
    </Card>
  );
}

function EvaluatorGroups() {
  const { db, act } = useApp();
  const [name, setName] = useState('');
  const [targetTypes, setTargetTypes] = useState([]);
  const [evaluateeName, setEvaluateeName] = useState('');
  const [evaluatorGroupIds, setEvaluatorGroupIds] = useState([]);
  const [msg, setMsg] = useState('');
  const toggle = (id) => setTargetTypes((xs) => xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]);
  const toggleEvaluator = (id) => setEvaluatorGroupIds((xs) => xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]);
  const add = async () => {
    setMsg('');
    if (!name.trim()) return setMsg('Enter a name for the evaluator group.');
    if (!targetTypes.length) return setMsg('Choose at least one evaluated category.');
    const result = await act('addEvaluatorGroup', { name, targetTypes });
    if (result) { setMsg(`${result.name} added. Assign staff to this group under Accounts, then create its evaluation form under Forms.`); setName(''); setTargetTypes([]); }
  };
  const addEvaluatee = async () => {
    setMsg('');
    if (!evaluateeName.trim()) return setMsg('Enter a name for the evaluatee role.');
    if (!evaluatorGroupIds.length) return setMsg('Choose at least one evaluator role.');
    const result = await act('addEvaluateeRole', { name: evaluateeName, evaluatorGroupIds });
    if (result) { setMsg(`${result.name} added. Assign people under Accounts, then create its forms and scoring rule.`); setEvaluateeName(''); setEvaluatorGroupIds([]); }
  };
  const targetsFor = (id) => Object.keys(db.rules).filter((tt) => Object.hasOwn(db.rules[tt], id));
  const membersFor = (id) => db.users.filter((u) => evaluatorGroups(u).includes(id)).length;
  const peopleFor = (id) => db.users.filter((u) => targetTypesOf(db, u).includes(id)).length;
  const activeGroups = (db.evaluatorGroups || []).filter((g) => g.active !== false && g.id !== 'ST');
  const activeTypes = evaluateeRoles(db).filter((r) => r.active !== false);
  return (
    <Card title="Evaluation roles">
      <p className="muted">Create and manage who can evaluate and who can receive an evaluation. Assign people to either or both roles under Accounts. Roles used by forms or historical evaluations are archived rather than erased.</p>
      <table>
        <thead><tr><th>Evaluator role</th><th>Can evaluate</th><th>Assigned accounts</th><th>Status</th><th /></tr></thead>
        <tbody>{(db.evaluatorGroups || []).map((g) => (
          <tr key={g.id}>
            <td>{g.id === 'ST' ? <b>{groupName(db, g.id)}</b> : <SaveInput value={g.name} onSave={(v) => act('updateEvaluatorGroup', { groupId: g.id, name: v })} />}<div className="muted small">{g.id}</div></td>
            <td>{targetsFor(g.id).map((tt) => evaluateeRoleName(db, tt)).join(', ') || '—'}</td>
            <td>{membersFor(g.id)}</td>
            <td>{g.active === false ? 'Archived' : g.builtIn ? 'Built in' : 'Active'}</td>
            <td>{g.id !== 'ST' && g.active === false && <button className="ghost" onClick={() => act('updateEvaluatorGroup', { groupId: g.id, active: true })}>Restore</button>}
              {g.id !== 'ST' && g.active !== false && <button className="ghost" onClick={async () => {
              if (await ask(`Archive ${g.name}?`, 'The role will no longer be used for new evaluations. Past assignments and results are kept.', { ok: 'Archive role', danger: true })) {
                const result = await act('deleteEvaluatorGroup', { groupId: g.id });
                if (result) setMsg(result.archived ? `${g.name} archived; its historical references are preserved.` : `${g.name} deleted because it was unused.`);
              }
            }}>Archive / delete</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="row">
        <input className="wide" placeholder="New evaluator role, e.g. Department Head" value={name} onChange={(e) => setName(e.target.value)} />
        <button onClick={add}>Add evaluator role</button>
      </div>
      <div className="row">
        <span className="muted">Can evaluate:</span>
        {activeTypes.map((r) => <label key={r.id} className="inline"><input type="checkbox" checked={targetTypes.includes(r.id)} onChange={() => toggle(r.id)} /> {r.name}</label>)}
      </div>
      <h3 className="section-h">Evaluatee roles</h3>
      <table>
        <thead><tr><th>Role</th><th>Evaluated by</th><th>Assigned people</th><th>Status</th><th /></tr></thead>
        <tbody>{evaluateeRoles(db).map((r) => (
          <tr key={r.id}>
            <td>{r.id === 'COLLEGE_FACULTY' ? <b>{r.name}</b> : <SaveInput value={r.name} onSave={(v) => act('updateEvaluateeRole', { roleId: r.id, name: v })} />}<div className="muted small">{r.id}</div></td>
            <td>{Object.keys(db.rules[r.id] || {}).map((g) => groupName(db, g)).join(', ') || '—'}</td>
            <td>{peopleFor(r.id)}</td>
            <td>{r.active === false ? 'Archived' : r.builtIn ? 'Built in' : 'Active'}</td>
            <td>{r.id !== 'COLLEGE_FACULTY' && r.active === false && <button className="ghost" onClick={() => act('updateEvaluateeRole', { roleId: r.id, active: true })}>Restore</button>}
              {r.id !== 'COLLEGE_FACULTY' && r.active !== false && <button className="ghost" onClick={async () => {
              if (await ask(`Archive ${r.name}?`, 'New tasks will stop using this role. Existing accounts, formulas, tasks, and results are preserved.', { ok: 'Archive role', danger: true })) {
                const result = await act('deleteEvaluateeRole', { roleId: r.id });
                if (result) setMsg(result.archived ? `${r.name} archived; historical references are preserved.` : `${r.name} deleted because it was unused.`);
              }
            }}>Archive / delete</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="row">
        <input className="wide" placeholder="New evaluatee role, e.g. Department Head" value={evaluateeName} onChange={(e) => setEvaluateeName(e.target.value)} />
        <button onClick={addEvaluatee}>Add evaluatee role</button>
      </div>
      <div className="row">
        <span className="muted">Evaluated by:</span>
        {activeGroups.map((g) => <label key={g.id} className="inline"><input type="checkbox" checked={evaluatorGroupIds.includes(g.id)} onChange={() => toggleEvaluator(g.id)} /> {groupName(db, g.id)}</label>)}
      </div>
      {msg && <div className="note">{msg}</div>}
    </Card>
  );
}

function AccessRoles() {
  const { db, act } = useApp();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('TP');
  const [msg, setMsg] = useState('');
  const add = async () => {
    setMsg('');
    if (!name.trim()) return setMsg('Enter a name for the access role.');
    const result = await act('addAccessRole', { name, template });
    if (result) { setMsg(`${result.name} added using the ${ROLES[result.template]} permission profile.`); setName(''); }
  };
  const assigned = (id) => db.users.filter((u) => u.accessRoleId === id).length;
  return (
    <Card title="Access roles">
      <p className="muted">Each access role uses a predefined server-enforced permission profile. HR can create a clear label for a team, but cannot create arbitrary permissions or change a profile’s permission template. Student and built-in system profiles remain protected.</p>
      <table><thead><tr><th>Access role</th><th>Permission profile</th><th>Assigned people</th><th>Status</th><th /></tr></thead>
        <tbody>{db.accessRoles.map((r) => <tr key={r.id}>
          <td>{r.builtIn ? <b>{accessRoleName(db, r.id)}</b> : <SaveInput value={r.name} onSave={(v) => act('updateAccessRole', { roleId: r.id, name: v })} />}</td>
          <td>{ROLES[r.template]}</td><td>{assigned(r.id)}</td><td>{r.active === false ? 'Archived' : r.builtIn ? 'Built in' : 'Active'}</td>
          <td>{!r.builtIn && r.active !== false && <button className="ghost" onClick={async () => {
            if (await ask(`Archive ${r.name}?`, 'Accounts keep their current access. The role can no longer be assigned to new or edited accounts.', { ok: 'Archive role', danger: true })) {
              const result = await act('deleteAccessRole', { roleId: r.id });
              if (result) setMsg(result.archived ? `${r.name} archived; assigned accounts keep their existing permissions.` : `${r.name} deleted because it was unused.`);
            }
          }}>Archive / delete</button>}</td>
        </tr>)}</tbody>
      </table>
      <div className="row">
        <input className="wide" placeholder="New access role label" value={name} onChange={(e) => setName(e.target.value)} />
        <Select value={template} onChange={setTemplate}>{Object.entries(ROLES).filter(([id]) => id !== 'ST').map(([id, label]) => <option key={id} value={id}>{label} permissions</option>)}</Select>
        <button onClick={add}>Add access role</button>
      </div>
      {msg && <div className="note">{msg}</div>}
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
    </Card>
  );
}

export function Accounts() {
  const { db, user, act } = useApp();
  const [adding, setAdding] = useState(false);
  const args = useNavArgs(); // a department can open one person, or everyone in it
  const go = useNav();
  const [editing, setEditing] = useState(args.userId || null);
  const [temp, setTemp] = useState(null);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [dept, setDept] = useState(args.dept || '');
  const [showInactive, setShowInactive] = useState(true);
  const [notYet, setNotYet] = useState(false); // only the people who have not signed in yet

  const person = editing && db.users.find((u) => u.id === editing);
  const fromDept = !!args.deptId && editing === args.userId; // Back leads to the department it was opened from
  const close = () => (fromDept ? go('departments', { deptId: args.deptId }) : setEditing(null));

  const enrolled = (id) => db.sections.filter((s) => s.studentIds.includes(id)).map((s) => s.id);
  const create = async (f) => {
    setMsg('');
    const r = await act('createUser', f);
    if (r) { setTemp(r); setAdding(false); }
  };
  const update = async (f) => {
    setMsg('');
    if (await act('updateUser', { userId: editing, ...f })) { if (fromDept) return go('departments', { deptId: args.deptId }); setEditing(null); setMsg('Account updated.'); }
  };
  const reset = async (u) => {
    if (!(await ask('Reset password?', `Give ${u.name} a new temporary password? Their current password stops working and they are signed out.`, { ok: 'Reset password' }))) return;
    setMsg('');
    const r = await act('resetPassword', { userId: u.id });
    if (r) setTemp(r);
  };
  const setActive = async (u, active) => {
    if (!active && !(await ask(`Deactivate ${u.name}?`, "They are signed out and can't sign in until reactivated. Their past evaluations are kept.", { ok: 'Deactivate', danger: true }))) return;
    setMsg('');
    if (await act('setUserActive', { userId: u.id, active })) setMsg(`${u.name} was ${active ? 'reactivated' : 'deactivated'}.`);
  };

  const s = q.trim().toLowerCase();
<<<<<<< HEAD
  const list = newestFirst(db.users).filter((u) => (!role || u.role === role) && (!dept || u.dept === dept) && (showInactive || u.active) && (!notYet || (u.active && u.mustChangePassword))
=======
  const list = newestFirst(db.users).filter((u) => (!role || (u.accessRoleId || u.role) === role) && (!dept || u.dept === dept) && (showInactive || u.active)
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
    && (!s || u.name.toLowerCase().includes(s) || u.username.toLowerCase().includes(s) || (u.email || '').toLowerCase().includes(s)));
  const { rows, bar } = usePages(list, `${role}|${dept}|${showInactive}|${notYet}|${s}`, 10);
  const tabs = [['list', 'Accounts'], ['import', 'Import staff'], ['emails', 'Emails']];
  const resend = async (u) => { setMsg(''); const r = await act('resendAccountEmail', { userId: u.id }); if (r) setMsg(`The account email for ${r.name} (${r.email}) is in the outbox.`); };
  /** Everyone not signed in yet, with their first password: for a mail merge or printed slips. */
  const download = async () => {
    if (!(await ask('Download the first passwords?', 'The file has the name, UB email, username and first password of everyone who has not signed in yet. Keep it private and delete it after use. The download is recorded in Change history.', { ok: 'Download' }))) return;
    const r = await act('firstPasswordList');
    if (!r) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [['Name', 'UB email', 'Username', 'First password', 'Role', 'Department'], ...r.rows.map((x) => [x.name, x.email, x.username, x.password, x.role, x.department])].map((l) => l.map(esc).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `evalU-first-passwords-${localDay()}.csv`; a.click();
  };
  const [tab, setTab] = useTab(tabs, 'list');
  if (adding) return <Screen title="New account" backTo="All accounts" onBack={() => setAdding(false)}><AccountForm initial={EMPTY} onSave={create} onCancel={() => setAdding(false)} saveLabel="Create account" /></Screen>;
  if (person) {
    return (
      <Screen title={`Edit ${person.name}`} backTo={fromDept ? `Back to ${deptName(db, args.deptId)}` : 'All accounts'} onBack={close}>
        <AccountForm initial={{ name: person.name, username: person.username, email: person.email || '', role: person.role, position: person.position, dept: person.dept || '', sectionIds: enrolled(person.id), evaluatorGroupIds: person.evaluatorGroupIds || evaluatorGroups(person) }}
          onSave={update} onCancel={close} saveLabel="Save changes" />
      </Screen>
    );
  }

  return (
    <>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="note">
        <b>Most student and teacher accounts are created when you import a class list.</b> Use this page for one person at a time, or to update a name, or reset a password. A new account's first password is the person's ID (student number or username); an email tells them, and they must create their own password at the first sign-in.
      </div>
<<<<<<< HEAD
=======
      <Departments />
      <AccessRoles />
      <EvaluatorGroups />
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e

      {temp && <TempPasswordNote info={temp} onClose={() => setTemp(null)} />}
      {msg && <div className="note">{msg}</div>}

      {tab === 'import' && <StaffImport />}
      {tab === 'emails' && <Outbox />}

<<<<<<< HEAD
      {tab === 'list' && <Card title={`Accounts (${list.length})`} actions={<button onClick={() => { setAdding(true); setTemp(null); setMsg(''); }}>+ New account</button>}>
        <div className="row">
          <input placeholder="Search name, username or email" aria-label="Search accounts by name, username or email" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={role} onChange={setRole} aria-label="Filter by role"><option value="">All roles</option>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select value={dept} onChange={setDept} aria-label="Filter by department"><option value="">All departments</option>{db.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
=======
      <Card title={`Accounts (${list.length})`} actions={
        <div className="row" style={{ margin: 0 }}>
          <input placeholder="Search name, username or email" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={role} onChange={setRole}><option value="">All roles</option>{db.accessRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
          <Select value={dept} onChange={setDept}><option value="">All departments</option>{db.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
          <label className="inline muted"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show deactivated</label>
          <label className="inline muted"><input type="checkbox" checked={notYet} onChange={(e) => setNotYet(e.target.checked)} /> Only not signed in yet ({db.users.filter((u) => u.active && u.mustChangePassword).length})</label>
        </div>
        {notYet && <div className="row"><span className="muted">They still have their first password (their ID). Each gets an email when the account is made; you can send it again, or download the list for a mail merge or printed slips.</span><button className="ghost" onClick={download}>Download for mail merge</button></div>}
        <table>
          <thead><tr><th>Name</th><th>Username / email</th><th>Role</th><th>Department</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
<<<<<<< HEAD
            {rows.map((u) => (
=======
            {rows.map((u) => editing === u.id ? (
              <tr key={u.id}><td colSpan={6}>
                <AccountForm initial={{ name: u.name, username: u.username, email: u.email || '', role: u.role, accessRoleId: u.accessRoleId || u.role, position: u.position, dept: u.dept || '', sectionIds: enrolled(u.id), evaluatorGroupIds: u.evaluatorGroupIds || evaluatorGroups(u), evaluateeTypeIds: targetTypesOf(db, u) }}
                  onSave={update} onCancel={() => setEditing(null)} saveLabel="Save changes" />
              </td></tr>
            ) : (
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
              <tr key={u.id} className={u.active ? '' : 'inactive'}>
                <td><span className="who-cell"><Avatar name={u.name} size={30} />{u.name}{u.id === user.id && <span className="muted"> (you)</span>}</span></td>
                <td><code>{u.username}</code><br /><span className="muted">{u.email}</span></td>
                <td>{POSITIONS[u.role]?.[u.position] || u.position}<br /><span className="muted">{accessRoleName(db, u.accessRoleId || u.role)}</span></td>
                <td>{u.dept ? deptName(db, u.dept) : '—'}</td>
                <td>
                  {!u.active ? <Badge kind="overdue">deactivated</Badge>
                    : u.mustChangePassword ? <Badge kind="pending">not signed in yet</Badge>
                      : <Badge kind="completed">active</Badge>}
                </td>
                <td>
                  {/* compact actions, two per line (QA-26); each button names the person for screen readers */}
                  <div className="row-actions">
                    <button className="ghost" aria-label={`Edit ${u.name}`} onClick={() => { setEditing(u.id); setTemp(null); setMsg(''); }}>Edit</button>
                    {u.hasTempPassword && <button className="ghost" aria-label={`Show the first password of ${u.name}`} onClick={async () => { setMsg(''); const r = await act('showTempPassword', { userId: u.id }); if (r) setTemp(r); }}>Show first password</button>}
                    {u.active && u.mustChangePassword && u.email && <button className="ghost" aria-label={`Send the account email to ${u.name}`} onClick={() => resend(u)}>Send account email</button>}
                    {u.id !== user.id && u.active && <button className="ghost" aria-label={`Reset the password of ${u.name}`} onClick={() => reset(u)}>Reset password</button>}
                    {u.id !== user.id && (u.active
                      ? <button className="ghost" aria-label={`Deactivate ${u.name}`} onClick={() => setActive(u, false)}>Deactivate</button>
                      : <button className="ghost" aria-label={`Reactivate ${u.name}`} onClick={() => setActive(u, true)}>Reactivate</button>)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty icon="users" title="No accounts match">Change the filters above.</Empty>}
        {bar}
      </Card>}
    </>
  );
}
