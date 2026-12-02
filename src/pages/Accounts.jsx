import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { ROLES, POSITIONS, needsDept, deptName, isNursingDept, nursingDepts, activeDepts, schoolDepts, isPastClass, evaluatorGroups, defaultEvaluatorGroups } from '../lib/logic';
import { Card, Select, Badge, Avatar, Empty, newestFirst, useNav, useNavArgs, usePages, useTab, Tabs, Screen, ask } from '../ui';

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
          <h1>Choose a new password</h1>
          <p className="muted">Hi {user.name}. You signed in with a temporary password from HR. Choose your own password to continue.</p>
          <PasswordForm submitLabel="Save and continue" askCurrent={false} />
          <p className="lc-foot"><button type="button" className="ghost" onClick={logout}>Log out</button></p>
        </div>
      </main>
    </div>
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
            <tr><th>Role</th><td>{ROLES[user.role]}{Object.keys(POSITIONS[user.role] || {}).length > 1 && ` — ${POSITIONS[user.role][user.position] || user.position}`}</td></tr>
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
const EMPTY = { name: '', username: '', email: '', role: 'ST', position: 'student', dept: '', sectionIds: [], evaluatorGroupIds: [] };

const ClassBox = ({ s, on, onChange, where }) => <label className="inline"><input type="checkbox" checked={on} onChange={() => onChange(s.id)} /> {s.code} <span className="muted small">{s.subject}{where ? ` · ${where}` : ''}</span></label>;

function AccountForm({ initial, onSave, onCancel, saveLabel }) {
  const { db } = useApp();
  const [f, setF] = useState(initial);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setRole = (role) => {
    const position = Object.keys(POSITIONS[role])[0];
    setF((x) => ({ ...x, role, position, dept: needsDept(role) ? x.dept : '', sectionIds: role === 'ST' ? x.sectionIds : [], evaluatorGroupIds: defaultEvaluatorGroups(role, position) }));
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
    return { ...x, position: v, dept: keep ? x.dept : (nursingDepts(db)[0]?.id || ''), sectionIds: keep ? x.sectionIds : [], evaluatorGroupIds };
  });
  const toggle = (id) => set('sectionIds', f.sectionIds.includes(id) ? f.sectionIds.filter((x) => x !== id) : [...f.sectionIds, id]);
  const toggleEvaluatorGroup = (id) => set('evaluatorGroupIds', (f.evaluatorGroupIds || []).includes(id) ? f.evaluatorGroupIds.filter((x) => x !== id) : [...(f.evaluatorGroupIds || []), id]);
  const groups = (db.evaluatorGroups || []).filter((g) => g.active !== false && g.id !== 'ST');
  return (
    <div className="acc-form">
      <div className="row">
        <label>Full name<br /><input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Juan Dela Cruz" /></label>
        <label>Username<br /><input value={f.username} onChange={(e) => set('username', e.target.value.toLowerCase())} placeholder="e.g. 20226699" /></label>
        <label>Official UB email<br /><input type="email" value={f.email} onChange={(e) => set('email', e.target.value.toLowerCase())} placeholder={f.role === 'ST' ? 'e.g. 20226699@s.ubaguio.edu' : 'e.g. jdelacruz@ubaguio.edu'} /></label>
      </div>
      <p className="muted">People sign in with this email. Only official UB addresses (ending in ubaguio.edu) are accepted.</p>
      <div className="row">
        <label>Role<br /><Select value={f.role} onChange={setRole}>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></label>
        <label>Position<br /><Select value={f.position} onChange={setPosition}>{positions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></label>
        {needsDept(f.role) && (
          <label>Department<br />
            <Select value={f.dept} onChange={(v) => setF((x) => ({ ...x, dept: v }))}>
              <option value="">Choose…</option>
              {deptChoices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </label>
        )}
      </div>
      {f.position === 'ci' && <p className="muted">Clinical Instructors are only in the School of Nursing, so only Nursing students evaluate them.</p>}
      {f.position === 'ci' && !nursingDepts(db).length && <div className="note warn">Add the School of Nursing under Departments & offices first.</div>}
      {['TP', 'NTP'].includes(f.role) && (
        <div className="row">
          <span className="muted">Evaluation role(s):</span>
          {groups.map((g) => <label key={g.id} className="inline"><input type="checkbox" checked={(f.evaluatorGroupIds || []).includes(g.id)} onChange={() => toggleEvaluatorGroup(g.id)} /> {g.name}</label>)}
          {!groups.length && <span className="muted">No evaluator groups are configured yet.</span>}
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
        Temporary password for <b>{info.username}</b>: <code className="temp-pw">{info.tempPassword}</code><br />
        <span className="muted">Give it to them privately. They must choose their own password when they first sign in. Until then you can see it again with <b>Show temporary password</b> in the list of accounts.</span>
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
  const list = newestFirst(db.users).filter((u) => (!role || u.role === role) && (!dept || u.dept === dept) && (showInactive || u.active)
    && (!s || u.name.toLowerCase().includes(s) || u.username.toLowerCase().includes(s) || (u.email || '').toLowerCase().includes(s)));
  const { rows, bar } = usePages(list, `${role}|${dept}|${showInactive}|${s}`, 10);
  const tabs = [['list', 'Accounts'], ['import', 'Import staff']];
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
        <b>Most student and teacher accounts are created when you import a class list.</b> Use this page for one person at a time, or to update a name, or reset a password. New accounts get a temporary password that must be changed at first sign-in.
      </div>

      {temp && <TempPasswordNote info={temp} onClose={() => setTemp(null)} />}
      {msg && <div className="note">{msg}</div>}

      {tab === 'import' && <StaffImport />}

      {tab === 'list' && <Card title={`Accounts (${list.length})`} actions={<button onClick={() => { setAdding(true); setTemp(null); setMsg(''); }}>+ New account</button>}>
        <div className="row">
          <input placeholder="Search name, username or email" aria-label="Search accounts by name, username or email" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={role} onChange={setRole} aria-label="Filter by role"><option value="">All roles</option>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select value={dept} onChange={setDept} aria-label="Filter by department"><option value="">All departments</option>{db.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          <label className="inline muted"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show deactivated</label>
        </div>
        <table>
          <thead><tr><th>Name</th><th>Username / email</th><th>Role</th><th>Department</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={u.active ? '' : 'inactive'}>
                <td><span className="who-cell"><Avatar name={u.name} size={30} />{u.name}{u.id === user.id && <span className="muted"> (you)</span>}</span></td>
                <td><code>{u.username}</code><br /><span className="muted">{u.email}</span></td>
                <td>{POSITIONS[u.role]?.[u.position] || u.position}<br /><span className="muted">{ROLES[u.role]}</span></td>
                <td>{u.dept ? deptName(db, u.dept) : '—'}</td>
                <td>
                  {!u.active ? <Badge kind="overdue">deactivated</Badge>
                    : u.mustChangePassword ? <Badge kind="pending">temporary password</Badge>
                      : <Badge kind="completed">active</Badge>}
                </td>
                <td>
                  {/* one compact row of actions (QA-26); each button names the person for screen readers */}
                  <div className="row-actions">
                    <button className="ghost" aria-label={`Edit ${u.name}`} onClick={() => { setEditing(u.id); setTemp(null); setMsg(''); }}>Edit</button>
                    {u.hasTempPassword && <button className="ghost" aria-label={`Show the temporary password of ${u.name}`} onClick={async () => { setMsg(''); const r = await act('showTempPassword', { userId: u.id }); if (r) setTemp(r); }}>Temp. password</button>}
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
