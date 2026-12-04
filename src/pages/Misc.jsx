import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../lib/store';
<<<<<<< HEAD
import { computeTarget, canSeeOwn, sectionStats, STAGE_LABEL, policyFor, currentPolicy, hasRule, ruleWords, ruleMark, inTerm, isExemptSection, participationForecast, forecastText } from '../lib/logic';
import { linkFor } from '../lib/cycle';
import { Card, Badge, Meter, Empty, Icon, RuleNote, Tabs, useNav, useTab } from '../ui';
=======
import { computeTarget, canSeeOwn, sectionStats, sectionStatsByRole, STAGE_LABEL, THRESHOLD, isExemptSection, targetTypesOf, evaluateeRoleName } from '../lib/logic';
import { Card, Badge, Meter, Empty, Icon, RuleNote } from '../ui';
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
import { ResultCard, PastRecords } from './Reports';
import { QrButton } from './ClassQr';
import { MyPlans } from './Plans';
import { CompSheet, EvalSheet, VerbatimSheet, evalSheetsOf } from './CompReport';

const KIND = {
  invalidated: { icon: 'alert', tone: 'bad', title: 'Class left out (not enough answers)' },
  participation: { icon: 'chart', tone: 'warn', title: 'Low participation' },
  release: { icon: 'report', tone: '', title: 'Results' },
  overdue: { icon: 'clock', tone: 'bad', title: 'Overdue' },
  reminder: { icon: 'bell', tone: 'warn', title: 'Reminder' },
};
function ago(at) {
  const m = Math.round((Date.now() - new Date(at)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function Notifications({ pages = [] }) {
  const { db, user, act } = useApp();
  const go = useNav();
  const open = async (n, link) => {
    if (!n.read) await act('markNotificationRead', { id: n.id });
    if (link) go(link.page, link.args);
  };
  const mine = db.notifications.filter((n) => n.userId === user.id).sort((a, b) => b.at.localeCompare(a.at));
  const unread = mine.filter((n) => !n.read).length;
  return (
    <Card title={unread ? `${unread} unread` : 'All caught up'} actions={unread > 0 && <button className="ghost" onClick={() => act('markNotificationsRead')}>Mark all as read</button>}>
      {mine.length === 0 ? <Empty icon="bell" title="No notifications yet">Reminders and updates about your evaluations will appear here.</Empty> : (
        <ul className="notifs">
          {mine.map((n) => {
            const k = String(n.key).startsWith('fx|') ? { icon: 'scale', tone: '', title: 'Rating formula' } : KIND[n.kind] || { icon: 'bell', tone: '', title: n.kind };
            const link = linkFor(n, db, user, pages);
            return (
              <li key={n.id} className={n.read ? '' : 'unread'}>
                <button type="button" className="n-open" onClick={() => open(n, link)}>
                  <span className={`n-icon ${k.tone}`}><Icon name={k.icon} size={18} /></span>
                  <span className="n-body">
                    <span className="n-title"><b>{k.title}</b><span className="muted">{ago(n.at)}</span></span>
                    <span>{n.text}</span>
                  </span>
                  {link && <Icon name="arrow" size={16} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** One released period: UB's printed sheets first (what HR would print), then the details on screen. */
/** UB's printouts, one button each: overall (Comprehensive), per question (Performance Evaluation sheets), comments (Verbatim). */
const PRINTS = [['comp', 'Print overall result'], ['eval', 'Print per-question result'], ['verb', 'Print comments']];
function MyPeriodResult({ period }) {
  const { db, user } = useApp();
  const results = targetTypesOf(db, user).map((type) => computeTarget(db, period.id, user.id, { targetType: type }));
  const [what, setWhat] = useState(null); // which UB printout is being printed right now
  const print = (kind, type) => {
    flushSync(() => setWhat({ kind, type }));
    document.body.classList.add('print-one'); // print only this period
    window.print();
    document.body.classList.remove('print-one');
    setWhat(null);
  };
  const show = (kind, type) => !what || (what.kind === kind && what.type === type); // Ctrl+P on the page still prints everything
  return (
    <div className={'my-period' + (what ? ' print-this' : '')}>
      {results.map((res) => {
        const sheets = evalSheetsOf(db, period.id, res);
        const buttons = <div className="print-btns no-print">{PRINTS.map(([kind, label]) => <button key={kind} className="ghost" onClick={() => print(kind, res.type)} disabled={kind === 'eval' && !sheets.length}>{label}</button>)}</div>;
        return <Card key={res.type} title={`${period.name} · ${evaluateeRoleName(db, res.type)}`} actions={buttons}>
          <div className="no-print"><ResultCard res={res} db={db} periodId={period.id} own /></div>
          <div className="ub-mine screen-hidden">
            {show('comp', res.type) && <div className="ub-page"><CompSheet res={res} period={period} ctrl="—" db={db} /></div>}
            {show('eval', res.type) && sheets.map((sh) => <EvalSheet key={sh.group + (sh.section?.id || '')} db={db} period={period} res={res} sheet={sh} />)}
            {show('verb', res.type) && <div><VerbatimSheet db={db} period={period} res={res} /></div>}
          </div>
        </Card>;
      })}
    </div>
  );
}

export function MyResults() {
  const { db, user, act } = useApp();
  const myClasses = db.sections.filter((s) => s.facultyId === user.id && !isExemptSection(s));
  const open = db.periods.filter((p) => p.status === 'open');
  const released = db.periods.filter((p) => canSeeOwn(user, p));
  const hidden = db.periods.filter((p) => !canSeeOwn(user, p) && p.status === 'closed');
  const mine = db.pastResults.filter((r) => r.userId === user.id);
  const classesNow = myClasses.length > 0 && open.length > 0, plans = (db.plans || []).some((p) => p.targetId === user.id);
  const tabs = [['results', 'My results'], ...(classesNow ? [['classes', 'My classes']] : []), ...(plans ? [['plans', 'Development plan']] : []), ...(mine.length ? [['earlier', 'Earlier records']] : [])];
  const [tab, setTab] = useTab(tabs, 'results');
  // FR20: viewing your own results is recorded
  useEffect(() => { for (const p of released) act('logView', { periodId: p.id, targetId: user.id, what: 'own' }); }, [released.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'classes' && (
        <div className="no-print"><Card title="Student response progress for my classes">
<<<<<<< HEAD
          <p className="muted">{hasRule(policyFor(db, open.at(-1).id)) ? `${ruleWords(policyFor(db, open.at(-1).id)).replace(/^./, (x) => x.toUpperCase())} must answer, or that class is left out of your result. ` : ''}Tip: show the class QR code in class so students can answer on their phones right away.</p>
          {open.flatMap((p) => myClasses.filter((s) => inTerm(p, s)).map((s) => {
            const st = sectionStats(db, p.id, s.id);
            const fc = participationForecast(db, p.id, s.id);
            return (
              <div key={p.id + s.id}>
              <div className="meter-row big">
                <span><b>{s.code}</b> <span className="muted">{s.subject}{open.length > 1 ? ` · ${p.name}` : ''}</span></span>
                <Meter value={st.rate} mark={ruleMark(policyFor(db, p.id))} tone={st.valid ? 'good' : 'bad'} />
=======
          <p className="muted">At least half of the class plus one must answer, or that class is left out of your result. Tip: show the class QR code in class so students can answer on their phones right away.</p>
          {open.flatMap((p) => myClasses.flatMap((s) => {
            const stats = sectionStatsByRole(db, p.id, s.id);
            const rows = stats.length ? stats : [sectionStats(db, p.id, s.id)];
            return rows.map((st) => (
              <div key={`${p.id}|${s.id}|${st.targetRole || ''}`} className="meter-row big">
                <span><b>{s.code}</b> <span className="muted">{s.subject}{st.targetRole ? ` · ${evaluateeRoleName(db, st.targetRole)}` : ''}{open.length > 1 ? ` · ${p.name}` : ''}</span></span>
                <Meter value={st.rate} mark={THRESHOLD} />
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
                <b>{st.responded}/{st.required}</b>
                {!st.required ? <span className="muted">no tasks yet</span> : st.belowHalf ? <Badge kind="overdue">needs {st.needed - st.responded} more</Badge> : <Badge kind="completed">enough responses</Badge>}
                <QrButton sections={[s]} label="Show QR code" />
              </div>
<<<<<<< HEAD
              {fc && fc.status !== 'reached' && <p className={`small ${fc.status === 'at-risk' ? 'warn-text' : 'muted'} forecast-line`}>{forecastText(fc, p.deadline)}</p>}
              </div>
            );
=======
            ));
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
          }))}
        </Card></div>
      )}
      {tab === 'plans' && <MyPlans />}
      {tab === 'results' && released.length === 0 && (
        <Card><Empty icon="clock" title="Your results have not been released yet">HR releases results to you after the Vice Presidents have reviewed and approved them.</Empty></Card>
      )}
      {tab === 'results' && [...released].reverse().map((p) => (
        <MyPeriodResult key={p.id} period={p} />
      ))}
      {tab === 'results' && hidden.length > 0 && <p className="muted no-print">Not yet released to you: {hidden.map((p) => `${p.name} (${STAGE_LABEL[p.releaseStage]})`).join('; ')}.</p>}
      {tab === 'earlier' && <div className="no-print"><Card title="Earlier records (before evalU)"><PastRecords userId={user.id} /></Card></div>}
      <details className="note no-print"><summary>How scores are calculated</summary><RuleNote policy={open.length ? policyFor(db, open.at(-1).id) : currentPolicy(db)} /><p>Your final score combines each evaluator group's average using the weights set by HR. If a group has no valid result (for example, the dean did not evaluate), its weight is removed and the score is computed over the remaining groups. The final score is rounded to two decimal places.</p></details>
    </>
  );
}
