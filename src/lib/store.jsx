import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { haveHeader, withKept, withArchive, withPeriod } from './archive.js';

// All data now lives on the server (server/api.js). This file:
//  - signs in/out (session is an HttpOnly cookie the browser sends automatically)
//  - loads the data this user may see:  GET /api/data
//  - makes changes through server actions:  act('submitEvaluation', {...})
const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// The short confirmation shown after a change is saved. Actions not listed here stay quiet
// (opening a page, reading notifications, drafts saved in the background, or pages with their own message).
const DONE = {
  createPeriod: 'Evaluation period created', closePeriod: 'Period closed', reopenPeriod: 'Period reopened',
  releaseNext: 'Results released', withdrawRelease: 'Release step withdrawn', checkThreshold: 'Participation alerts sent',
  setPeriodDeadline: 'Deadline changed', importStaff: 'Staff list imported', applyClassTypes: 'Class types set', generateTasks: 'Evaluation tasks created', sendReminders: 'Reminders sent',
  addAssignment: 'Evaluation added', removeTask: 'Evaluation removed',
  importClassList: 'Class list imported', setStudentDepts: 'Departments confirmed', createSection: 'Class added', deleteSection: 'Class deleted', setSectionEvaluated: 'Class saved', setExemptWords: 'Words saved', setClassType: 'Class type changed',
  importPastResults: 'Earlier records imported', deletePastResult: 'Record deleted',
  createUser: 'Account created', updateUser: 'Changes saved', resetPassword: 'Password reset', resendAccountEmail: 'Email added to the outbox', retryEmails: 'Failed emails will be sent again', setUserActive: 'Account updated',
  addDepartment: 'Department added', updateDepartment: 'Department saved', deleteDepartment: 'Department deleted',
  addUbDepartments: 'UB departments added', addEvaluatorGroup: 'Evaluator group created', followAllDepartments: 'Sent to the VP for approval',
  createForm: 'Draft created', reviseForm: 'Draft created', useForm: 'Tool saved', unscheduleForm: 'Back to draft', discardForm: 'Draft discarded', renameForm: 'Name saved', setFormScale: 'Rating scale saved', addClassTeacher: 'Teacher added to the class',
  addFormItem: 'Indicator added', addNewFormItem: 'Indicator added', editFormItem: 'Indicator saved', removeFormItem: 'Indicator removed',
  addFormPart: 'Part added', renameFormPart: 'Part renamed', removeFormPart: 'Part removed', addGroupWithFormula: 'Evaluator group added to a draft', updateEvaluatorGroup: 'Evaluator group saved', deleteEvaluatorGroup: 'Evaluator group removed', restoreEvaluatorGroup: 'Evaluator group restored',
  setDepartmentActive: 'Department saved', moveDepartment: 'Everyone moved',
  addCriterion: 'Question added', renameCriterion: 'Question saved', deleteCriterion: 'Question deleted',
  setFormItemWeight: 'Weight saved', setFormItemCategory: 'Question moved', setFormCategoryWeight: 'Weight saved',
  submitFormula: 'Sent to the VP for approval', approveFormula: 'Formula approved', rejectFormula: 'Formula returned to HR',
  activateFormula: 'Formula put in use', deleteFormulaDraft: 'Draft deleted', setPolicy: 'Rules saved',
  approveRelease: 'Results approved', returnToHR: 'Results returned to HR', recordResultRequest: 'Request recorded',
  createPlan: 'Development plan saved', updatePlan: 'Plan updated', acknowledgePlan: 'Marked as read', closePlan: 'Plan closed',
  saveDraft: 'Saved. You can finish it later.',
};

const ENDED = 'Your session has ended. Please sign in again.';

async function api(path, body, extra = {}) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json', ...extra } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [db, setDb] = useState(null);
  const [checking, setChecking] = useState(true); // asking the server "am I still signed in?"
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(''); // good news shown on the sign-in screen, e.g. "You have logged out"
  const [done, setDone] = useState(null); // { id, text }: the short confirmation after a change is saved
  const [idleMinutes, setIdleMinutes] = useState(30); // the server signs out a session not used for this long
  const dbRef = useRef(null); // the data now, for the stamps sent with a change
  useEffect(() => { dbRef.current = db; }, [db]);

  const session = useRef(0); // a period that arrives after a sign-out is not put in the next person's data
  const loading = useRef(new Set()); // the finished periods being loaded now
  const signedOut = useCallback((msg = '', ok = '') => {
    session.current++;
    loading.current = new Set();
    setUser(null); setDb(null); setError(msg); setNotice(ok);
    // the page of the person who signed out is not kept in the address for the next one
    try { if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the address just stays */ }
  }, []);

  const loadData = useCallback(async () => {
    const r = await api('/api/data');
    if (r.ok) setDb((d) => withArchive(d, r.data));
    else if (r.status === 401) signedOut(r.data.error || ENDED);
    else setError(r.data.error || 'Could not load data.');
  }, [signedOut]);

  useEffect(() => {
    (async () => {
      try {
        const r = await api('/api/auth/me');
        if (r.ok) { setUser(r.data.user); setIdleMinutes(r.data.idleMinutes || 30); if (!r.data.user.mustChangePassword) await loadData(); }
        else if (r.status === 401 && r.data.error && r.data.error !== 'Not signed in.') setError(r.data.error); // e.g. signed out while away
      } catch { /* server offline: show the login screen */ }
      setChecking(false);
    })();
  }, [loadData]);

  // Idle sign-out. Using the page (click, key, scroll, touch) is activity; the server is told at most every 5 minutes,
  // also when nothing is saved (reading results). Once this tab was unused for the idle time, it asks the server each
  // minute without counting as activity: if the session ended (another tab may still be in use), the screen is cleared,
  // so the next person at a shared computer sees nothing.
  useEffect(() => {
    if (!user) return undefined;
    let last = Date.now(), told = Date.now();
    const active = () => {
      last = Date.now();
      if (last - told > 5 * 60000) { told = last; fetch('/api/auth/me', { credentials: 'same-origin' }).catch(() => {}); }
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];
    for (const e of events) window.addEventListener(e, active, { passive: true, capture: true });
    const timer = setInterval(async () => {
      if (Date.now() - last < idleMinutes * 60000) return;
      try {
        const r = await fetch('/api/auth/me', { headers: { 'X-Evalu-Check': 'idle' }, credentials: 'same-origin' });
        if (r.status === 401) { const d = await r.json().catch(() => ({})); signedOut(d.error || ENDED); }
      } catch { /* server offline: try again next minute */ }
    }, 60000);
    return () => { for (const e of events) window.removeEventListener(e, active, { capture: true }); clearInterval(timer); };
  }, [user, idleMinutes, signedOut]);

  // Returns { ok: true, user, enter } or { ok: false, error: 'message to show', wait: seconds before the next try }.
  // The data is loaded first; enter() then opens the app (the sign-in screen shows "Welcome" in between).
  const login = async (username, password) => {
    try {
      const r = await api('/api/auth/login', { username, password });
      if (!r.ok) return { ok: false, error: r.data.error || 'Sign-in failed. Please try again.', wait: Number(r.data.wait) || 0 };
      setError(''); setNotice('');
      const u = r.data.user;
      setIdleMinutes(r.data.idleMinutes || 30);
      if (!u.mustChangePassword) await loadData(); // otherwise: choose a new password first
      return { ok: true, user: u, enter: () => setUser(u) };
    } catch {
      return { ok: false, error: "Can't reach the server. Check that it is running." };
    }
  };

  // Returns { ok: true } or { ok: false, error }. Errors are shown in the form, not the page banner.
  const changePassword = async (currentPassword, newPassword) => {
    try {
      const r = await api('/api/actions/changePassword', { currentPassword, newPassword });
      if (r.status === 401) { signedOut(r.data.error || ENDED); return { ok: false, error: '' }; }
      if (!r.ok) return { ok: false, error: r.data.error || 'Could not change the password.' };
      setUser((u) => ({ ...u, mustChangePassword: false }));
      setDb((d) => withArchive(d, r.data.data));
      return { ok: true };
    } catch {
      return { ok: false, error: "Can't reach the server. Your password was not changed." };
    }
  };

  const logout = async () => {
    signedOut('', 'You have successfully logged out.');
    try { await api('/api/auth/logout', {}); } catch { /* ignore */ }
  };

  /**
   * Ask the server to make a change. On success the page data is refreshed and
   * the action's result is returned (an object). On failure the error is shown
   * at the top of the page and null is returned.
   */
  const act = useCallback(async (name, args = {}) => {
    try {
      const r = await api(`/api/actions/${name}`, args, haveHeader(dbRef.current));
      if (r.ok) {
        const next = r.data.data;
        setError('');
        // a list the server left out that is not here any more (signed out meanwhile): load everything again
        if (next?.kept?.some((k) => !dbRef.current || !(k in dbRef.current))) loadData();
        else setDb((d) => withArchive(d, withKept(d, next)));
        if (DONE[name] && !args?.preview) setDone({ id: Date.now(), text: DONE[name] }); // a short "done" message slides in
        return r.data.result;
      }
      if (r.status === 401) signedOut(r.data.error || ENDED);
      else setError(r.data.error || 'Something went wrong. Please try again.');
    } catch {
      setError("Can't reach the server. Your change was not saved.");
    }
    return null;
  }, [signedOut, loadData]);

  // the evaluations of finished periods, loaded when a page shows one (each once; a failed one is tried again on the next page)
  const loadPeriods = useCallback((ids) => {
    for (const id of ids) {
      if (loading.current.has(id)) continue;
      loading.current.add(id);
      const s = session.current;
      api(`/api/period-data?periodId=${encodeURIComponent(id)}`).then((r) => {
        if (s !== session.current) return;
        if (r.ok) setDb((d) => withPeriod(d, r.data));
        else if (r.status === 401) signedOut(r.data.error || ENDED);
        else setError(r.data.error || 'Could not load the evaluations of this period.');
      }, () => setError("Can't reach the server. The evaluations of this period could not be loaded."))
        .finally(() => { if (s === session.current) loading.current.delete(id); });
    }
  }, [signedOut]);

  /** Autosave of an evaluation: no message, no page reload; the saved draft is kept in the page's data. */
  const autosave = useCallback(async (taskId, draft, { keepalive = false } = {}) => {
    try {
      const res = await fetch('/api/actions/saveDraft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId, ...draft }), credentials: 'same-origin', keepalive });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { setDb((d) => (d ? { ...d, tasks: d.tasks.map((t) => (t.id === taskId ? { ...t, draft } : t)) } : d)); return { ok: true }; }
      if (res.status === 401) signedOut(data.error || ENDED);
      return { ok: false, error: data.error || 'Not saved.' };
    } catch {
      return { ok: false, error: "Can't reach the server." };
    }
  }, [signedOut]);

  return (
    <Ctx.Provider value={{ db, user, checking, error, clearError: () => setError(''), notice, clearNotice: () => setNotice(''), done, clearDone: () => setDone(null), act, autosave, login, logout, changePassword, reload: loadData, loadPeriods }}>
      {children}
    </Ctx.Provider>
  );
}
