import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { topicsOf, summarizeTopics, TOPICS } from '../lib/comments';
import {
<<<<<<< HEAD
  TARGET_TYPES, computeAll, computeTarget, canSeeAll, canSeeComments, canSeeDept, deptName, groupName, userById, sectionStats,
  itemStats, formOfTask, itemCategory, hasFinal, pendingApprovals, policyFor, ruleWords, approvalRuleText, formulaWords, howInWords, stageAtLeast, targetsOf, targetsInDept, officeDepts, countedSections, personIn, commentParts, periodMax, plural, commentsByForm,
=======
  computeAll, computeTarget, canSeeAll, canSeeComments, canSeeDept, deptName, groupName, userById,
  itemStats, formOfTask, itemCategory, hasFinal, pendingApprovals, policyFor, approvalRuleText, formulaWords, howInWords, isEvaluatee, stageAtLeast, targetsOf, commentParts, targetType, evaluateeRoleName, sectionStatsByRole,
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
} from '../lib/logic';
import { Card, Badge, RuleNote, PeriodPicker, Select, Meter, Stat, Stats, Empty, Avatar, ItemTable, PrintButton, fmt, pct, newestFirst, usePages, useNavArgs, useTab, ask, Tabs } from '../ui';
import { ReleaseSteps } from './Overview';
import { UbPrints, CommentText, SummarySheet as Sheet, ratingWord as rw, twoDp, UbPacket } from './CompReport';
import { FollowUp } from './Plans';

export const STATUS_TEXT = { complete: 'Complete', reweighted: 'Complete (a group had no rating)', incomplete: 'No valid result yet', 'weights-missing': 'Weights not set', separate: 'Separate evaluator-group results' };

export function visiblePeriods(db, user) {
  return db.periods.filter((p) => canSeeAll(user, p));
}

/** Category of each item, from the form version the answers were given on. */
function categoryLookup(db, tasks) {
  const ins = tasks.map((t) => t.response && formOfTask(db, t)).find(Boolean);
  if (!ins || !ins.items.some((it) => it.category)) return null;
  const m = Object.fromEntries(ins.items.map((it) => [it.criterionId, itemCategory(it)]));
  const f = (cid) => m[cid] || 'General';
  // the order of the questions on the UB form (so I, II, III come out like the printed sheet)
  f.order = Object.fromEntries(ins.items.map((it, i) => [it.criterionId, i]));
  return f;
}

/** A comment as plain text (the two boxes of supervisors joined), for finding its topics and for search. */
const plainComment = (c) => { const p = commentParts(c); return p ? (p.text ?? [p.plan, p.improve].filter(Boolean).join(' ')) : ''; };
/** What one comment mentions (topics found by evalU's word lists). It never says if a comment is good or bad. */
export function CommentTags({ c }) {
  const ks = topicsOf(plainComment(c));
  if (!ks.length) return <span className="muted small">—</span>;
  return <span className="c-tags">{ks.map((k) => <span key={k} className="c-topic">{TOPICS[k].label}</span>)}</span>;
}
/** One line summing up many comments: how many positive/negative, and the topics mentioned most. */
export function CommentSummary({ comments }) {
  const sum = summarizeTopics(comments.map(plainComment));
  if (!sum.total) return null;
  const top = sum.topics.slice(0, 3).map((t) => `${t.label} (${t.count})`).join('; ');
  return (
    <div className="note comment-sum">
      <b>Comment summary:</b> {plural(sum.total, 'comment')}.{top && <> Most mentioned: {top}.</>}
      <div className="muted small">Topics are found by evalU's built-in word lists (English and Filipino): a comment with "grade" or "quiz" mentions Feedback and grading. They say what a comment talks about, not whether it is good or bad, so read the comments themselves. Nothing is sent outside evalU.</div>
    </div>
  );
}

const versionsText = (g) => (g.versions.size > 1 ? ` (versions ${[...g.versions].sort((a, b) => a - b).join(', ')})` : '');

/** FR14: one person's comments word for word, grouped by evaluation form (Students lecture, Students lab, Dean…), never with a name. */
export function CommentsBySource({ tasks, db }) {
  const written = tasks.filter((t) => t.response?.comment);
  const hidden = tasks.filter((t) => !t.response?.comment && t.response?.commentHidden).length;
  // one row per comment, form by form; a teacher with many classes can have hundreds, so 25 a page
  const list = commentsByForm(db, written).flatMap((g) => g.items.map((t) => ({ g, t })));
  const { rows, bar } = usePages(list, written.map((t) => t.id).join('|'), 25);
  if (!written.length && !hidden) return null;
  return (
    <div className="comments">
      <h4>Comments (verbatim)</h4>
      <CommentSummary comments={written.map((t) => t.response.comment)} />
      {list.length > 0 && <table className="comment-table">
        <thead><tr><th>Evaluation form</th><th>Comment (word for word)</th><th>Mentions</th></tr></thead>
        <tbody>{rows.map(({ g, t }, i) => (
          <tr key={t.id}><td>{i === 0 || rows[i - 1].g !== g ? <><b>{g.name}{versionsText(g)}</b><div className="muted small">{plural(g.items.length, 'comment')}</div></> : <span className="muted small">〃</span>}</td>
            <td className="comment-cell"><CommentText c={t.response.comment} /></td><td><CommentTags c={t.response.comment} /></td></tr>
        ))}</tbody>
      </table>}
      {bar}
      {hidden > 0 && <p className="muted">{hidden} student comment(s) are hidden: this period was evaluated under the earlier rule that hid students' comments when too few of them answered.</p>}
      <p className="muted">Comments are shown exactly as written. The names of students are never shown.</p>
    </div>
  );
}

/** FR15: final breakdown + per-subject, dean and program chair reports with per-item rating distributions. */
/** How a final rating was computed: the formula version, each group's share and contribution, and the steps. */
/** One plain sentence about a missing group, e.g. "Program Chair has no rating yet, so only Students and Dean were used." */
function missingSentence(res, db) {
  const list = (gs) => gs.map((g) => groupName(db, g)).join(gs.length > 2 ? ', ' : ' and ');
  const miss = list(res.missing || []);
  const rest = list(Object.keys(res.groups).filter((g) => !res.missing.includes(g)));
  const rule = res.formula?.missing || 'REWEIGHT';
  if (rule === 'ZERO') return `${miss} has no rating yet, so it was counted as 0.`;
  if (rule === 'SUBSTITUTE_MEAN') return `${miss} has no rating yet, so it was given the average of ${rest}.`;
  return `${miss} has no rating yet, so only ${rest} ${res.missing.length === Object.keys(res.groups).length - 1 ? 'was' : 'were'} used.`;
}

export function Computation({ res, db }) {
  const f = res.formula || {};
  const separate = res.status === 'separate';
  // results stored before the whole formula was kept: rebuild the sentence from the breakdown
  const shownF = f.components ? f : { method: f.method, components: res.breakdown?.map((b) => ({ group: b.group, weight: b.weight })) || [], expression: '' };
  const points = res.breakdown?.some((b) => b.share && b.contribution != null); // only sums have "points" per group
  return (
    <details className="source computation">
      <summary>How this rating was computed</summary>
      <p><b>{formulaWords(shownF, Object.fromEntries((db.evaluatorGroups || []).map((g) => [g.id, g.name])))}</b></p>
      {separate && res.breakdown?.length > 0 && (
        <table>
          <thead><tr><th>Evaluator group</th><th>Separate average result</th></tr></thead>
          <tbody>{res.breakdown.map((b) => <tr key={b.group}><td>{groupName(db, b.group)}</td><td>{fmt(res.groupResults?.[b.group])}</td></tr>)}</tbody>
        </table>
      )}
      {!separate && res.breakdown?.length > 0 && f.method !== 'CUSTOM' && (
        <table>
          <thead><tr><th>Group</th><th>Rating</th><th>Counts for</th>{points && <th>Points</th>}</tr></thead>
          <tbody>{res.breakdown.map((b) => <tr key={b.group}><td>{groupName(db, b.group)}</td><td>{b.score == null ? <span className="muted">no rating</span> : b.score.toFixed(2)}</td><td>{b.share ? `${+(b.share * 100).toFixed(1)}%` : '—'}</td>{points && <td>{b.share && b.contribution != null ? b.contribution.toFixed(2) : '—'}</td>}</tr>)}
            {points
              ? <tr className="cat-total"><td>Final rating</td><td /><td /><td><b>{res.final == null ? '—' : res.final.toFixed(2)}</b></td></tr>
              : <tr className="cat-total"><td>Final rating</td><td><b>{res.final == null ? '—' : res.final.toFixed(2)}</b></td><td /></tr>}</tbody>
        </table>
      )}
      <p className="small muted">{howInWords(res)}{res.missing?.length > 0 && res.final != null ? ` · ${missingSentence(res, db)}` : ''} · {f.name}{f.version ? `, version ${f.version}` : ''}</p>
      {res.margin && <p className="small muted">{res.margin.moe < 0.005 ? 'How sure: everyone who could answer did, so there is no margin of error.' : `How sure: the students who answered are a sample of their classes, so the rating has a 95% margin of error of ± ${res.margin.moe.toFixed(2)} (it would very likely be between ${res.margin.low.toFixed(2)} and ${res.margin.high.toFixed(2)} if everyone had answered). The margin gets smaller when more students answer.`}</p>}
    </details>
  );
}

export function ResultCard({ res, db, periodId, own = false }) {
  const tasks = db.tasks.filter((t) => t.periodId === periodId && t.targetId === res.targetId);
  const validSecs = new Set(res.sections.filter((s) => s.valid).map((s) => s.section.id));
  const groupTasks = (g) => tasks.filter((t) => t.group === g && (g !== 'ST' || validSecs.has(t.sectionId)));
  const shown = hasFinal(res), separate = res.status === 'separate', top = periodMax(db, periodId);
  return (
    <div className="result">
      <div className="result-head">
        {!own && <Avatar name={res.target.name} size={44} />}
        <div className="result-who">
          {!own && <b>{res.target.name}</b>}
<<<<<<< HEAD
          <span className="muted">{TARGET_TYPES[res.type]} · {deptName(db, res.dept)}</span>
=======
          <span className="muted">{evaluateeRoleName(db, res.type)} · {deptName(db, res.target.dept)}</span>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
        </div>
        <div className={`score-box ${shown ? '' : 'none'}`}>
          <span className="score-num">{separate ? 'Separate' : shown ? fmt(res.final) : '—'}</span>
          <span className="muted">{separate ? 'No overall score is calculated' : res.status === 'complete' ? `final score / ${top}` : res.status === 'reweighted' ? `final score / ${top} · one group had no rating` : STATUS_TEXT[res.status]}</span>
          {shown && res.margin && <span className="score-margin" title="95% margin of error: the rating would very likely stay in this range if other students of the same classes had answered">{res.margin.moe < 0.005 ? 'exact: everyone answered' : `± ${res.margin.moe.toFixed(2)} · ${res.margin.confidence.toLowerCase()} confidence`}</span>}
        </div>
      </div>
      {shown && res.margin?.nearBand && <div className="note small">Close to a band limit: with its margin of error ({res.margin.low.toFixed(2)} to {res.margin.high.toFixed(2)}) this rating could be <b>{res.margin.nearBand[0]}</b> or <b>{res.margin.nearBand[1]}</b>. Read it with care before deciding on rewards or support.</div>}
      {res.status === 'reweighted' && <div className="note">{missingSentence(res, db)}</div>}
      {separate && <div className="note">Each evaluator group's mean is reported independently. Results are not combined into an overall score.</div>}
      {res.status === 'incomplete' && <div className="note warn">No final score yet: {res.steps?.[0] || 'none of the evaluator groups has a valid result yet.'}</div>}
      {res.status === 'weights-missing' && <div className="note warn">No final score yet. HR has not set the weight for: {res.missingW.map((g) => groupName(db, g)).join(', ')}.</div>}
      <div className="group-rows">
        {Object.entries(res.groups).map(([g, v]) => {
          const score = separate ? v.result : v.score;
          return (
            <div key={g} className="meter-row big">
            <span><b>{groupName(db, g)}</b> <span className="muted">{separate ? 'separate result' : v.weight == null ? (res.formula?.method === 'CUSTOM' ? 'in the custom formula' : 'weight not set') : `counts ${v.weight}%`} · {v.responded}/{v.required} responses{v.score != null && v.moe != null ? (v.moe === 0 ? ' · everyone answered' : ` · ± ${v.moe.toFixed(2)}`) : ''}</span></span>
            <Meter value={score == null ? 0 : score / top} tone="brand" />
            <b>{fmt(score)}</b>
            </div>
          );
        })}
      </div>
      <Computation res={res} db={db} />
      {res.sections.length > 0 && (
        <table>
          <thead><tr><th>Class</th><th>Students answered</th><th>Result</th><th>Score</th></tr></thead>
          <tbody>
            {res.sections.map((x) => (
              <tr key={x.section.id}>
                <td>{x.section.code} <span className="muted">{x.section.subject}</span></td>
                <td><div className="meter-row"><Meter value={x.rate} mark={0.5} /><span>{x.responded}/{x.required} <span className="muted">(needs {x.needed})</span></span></div></td>
                <td>{x.valid ? <Badge kind="completed">counted</Badge> : <Badge kind="overdue">left out (not enough answers)</Badge>}</td><td>{fmt(x.score)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="item-reports">
        {res.sections.filter((s) => s.valid).map((s) => {
          const ts = tasks.filter((t) => t.sectionId === s.section.id);
          return (
            <details key={s.section.id}><summary>Results per question · {s.section.code} {s.section.subject} <span className="muted">({s.responded} students)</span></summary>
              <ItemTable rows={itemStats(ts, policyFor(db, periodId).lowItem, periodMax(db, periodId))} criteria={db.criteria} categoryOf={categoryLookup(db, ts)} />
            </details>
          );
        })}
        {Object.keys(res.groups).filter((g) => g !== 'ST').map((g) => {
          const ts = groupTasks(g);
          if (!ts.some((t) => t.response)) return null;
          return (
            <details key={g}><summary>Results per question · {groupName(db, g)} <span className="muted">({ts.filter((t) => t.response).length} evaluation{ts.filter((t) => t.response).length > 1 ? 's' : ''})</span></summary>
              <ItemTable rows={itemStats(ts, policyFor(db, periodId).lowItem, periodMax(db, periodId))} criteria={db.criteria} categoryOf={categoryLookup(db, ts)} />
            </details>
          );
        })}
      </div>
      <CommentsBySource tasks={tasks} db={db} />
    </div>
  );
}

/** FR16: department-wide per-item summary: the department, number of respondents and results per item. */
export function DeptSummary({ db, periodId, dept }) {
  const people = new Set(targetsInDept(db, periodId, dept).map((u) => u.id));
  const tasks = db.tasks.filter((t) => t.periodId === periodId && people.has(t.targetId));
<<<<<<< HEAD
  const valid = countedSections(db, periodId);
  const counted = tasks.filter((t) => t.group !== 'ST' || valid.has(t.sectionId));
=======
  const valid = new Set(db.sections.filter((s) => s.dept === dept).flatMap((s) => sectionStatsByRole(db, periodId, s.id).filter((st) => st.valid).map((st) => `${s.id}|${st.targetRole}`)));
  const counted = tasks.filter((t) => t.group !== 'ST' || valid.has(`${t.sectionId}|${t.targetType || targetType(db, userById(db, t.targetId))}`));
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
  const groups = [...new Set(counted.map((t) => t.group))];
  const [gSel, setG] = useState('');
  const g1 = groups.includes(gSel) ? gSel : groups[0];
  const respondents = counted.filter((t) => t.response).length;
  const results = computeAll(db, periodId).filter((r) => r.dept === dept);
  const withScore = results.filter(hasFinal);
  const avg = withScore.length ? withScore.reduce((a, r) => a + r.final, 0) / withScore.length : null;
  const separateCount = results.filter((r) => r.status === 'separate').length;
  return (
    <div className="dept-summary">
      <Stats>
        <Stat icon="users" label="Department" value={deptName(db, dept)} sub={`${results.length} personnel evaluated`} />
        <Stat icon="check" label="Total respondents" value={respondents} sub="evaluations counted" tone="good" />
        <Stat icon="star" label="Average final score" value={fmt(avg)} sub={`${withScore.length} with a final score`} />
      </Stats>
      {separateCount > 0 && <p className="muted small">{separateCount} personnel have separate evaluator-group results; they are not included in the average final score.</p>}
      {groups.length === 0 && <Empty icon="report" title="No evaluations for this department in this period" />}
      <Tabs tabs={groups.map((g) => [g, groupName(db, g)])} value={g1} onChange={setG} label="Evaluator group" />
      {groups.map((g) => {
        const ts = counted.filter((t) => t.group === g);
        return (
          <div key={g} className={g === g1 ? undefined : 'paper-only'}>
            <h4>{groupName(db, g)} <span className="muted">· {ts.filter((t) => t.response).length} respondents</span></h4>
            <ItemTable rows={itemStats(ts, policyFor(db, periodId).lowItem, periodMax(db, periodId))} criteria={db.criteria} categoryOf={categoryLookup(db, ts)} />
          </div>
        );
      })}
    </div>
  );
}

/** FR17: VPs approve results before HR can release them to faculty. */
export function ApprovalPanel({ period }) {
  const { db, user, act } = useApp();
  if (period.releaseStage === 'hr') return null;
  const approvals = period.approvals || [];
  const waiting = pendingApprovals(db, period);
  const mine = approvals.some((a) => a.userId === user.id);
  const returned = period.rejections || [];
  return (
    <div className={`note ${waiting.length ? 'warn' : 'ok'} approval no-print`}>
      <div>
        <b>Vice President approval</b> <span className="muted">(needs {approvalRuleText(db, period)})</span>.{' '}
        {approvals.length ? `Approved by ${approvals.map((a) => userById(db, a.userId)?.name || 'a former account').join(', ')}.` : 'Not approved yet.'}{' '}
        {period.releaseStage === 'dir' && (waiting.length ? `Waiting for: ${waiting.map((u) => u.name).join(', ')}.` : 'Enough approvals: HR can release the results to faculty.')}
        {returned.length > 0 && <div className="small muted">Returned to HR before: {returned.map((r) => `${r.name} on ${new Date(r.at).toLocaleDateString()} ("${r.reason}")`).join('; ')}</div>}
      </div>
      {user.role === 'DIR' && period.releaseStage === 'dir' && !mine && (
        <span className="row" style={{ margin: 0 }}>
          <button className="ghost" onClick={async () => { const why = await ask('Return the results to HR?', `HR will be asked to check the results of ${period.name} and send them again. Write what needs checking.`, { ok: 'Return to HR', danger: true, input: 'e.g. The Dean’s rating for SIT looks incomplete' }); if (why) act('returnToHR', { periodId: period.id, reason: why }); }}>Return to HR</button>
          <button onClick={async () => { if (await ask('Approve for release to faculty?', `You approve the results of ${period.name}. HR can then release them to faculty.`, { ok: 'Approve' })) act('approveRelease', { periodId: period.id }); }}>Approve for release to faculty</button>
        </span>
      )}
    </div>
  );
}

/** FR21: final ratings imported from records kept before evalU. */
export function PastRecords({ userId }) {
  const { db, user, act } = useApp();
  const [csv, setCsv] = useState('');
  const [out, setOut] = useState(null);
  const all = newestFirst(db.pastResults.filter((r) => !userId || r.userId === userId));
  const { rows, bar } = usePages(all);
  const isHR = user.role === 'HR';
  return (
    <>
      {all.length === 0 ? <p className="muted">No earlier records.</p> : (<>
        <table>
          <thead><tr>{!userId && <th>Name</th>}<th>Period</th><th>Final score</th><th>Note</th>{isHR && <th />}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              {!userId && <td>{userById(db, r.userId)?.name}</td>}<td>{r.periodLabel}</td><td><b>{fmt(r.final)}</b>{r.scaleMax && <span className="muted small"> of {r.scaleMax}</span>}</td><td className="muted">{r.note || '—'}</td>
              {isHR && <td><button className="ghost" onClick={async () => { if (await ask('Delete this imported record?', 'This earlier final score is removed from the records.', { ok: 'Delete record', danger: true })) act('deletePastResult', { id: r.id }); }}>Delete</button></td>}
            </tr>
          ))}</tbody>
        </table>
        {bar}
      </>)}
      {isHR && !userId && (
        <div className="import-box">
          <h4>Import earlier records</h4>
          <p className="muted">Paste one result per line: <code>username or email, period, final score, note (optional)</code>. Example: <code>fac_a1@ubaguio.edu, AY 2022-23 Term 2, 4.05</code></p>
          <textarea rows={4} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="username or email, period, final score, note" />
          <div className="row"><button onClick={async () => { const r = await act('importPastResults', { csv }); if (r) { setOut(r); if (!r.errorCount) setCsv(''); } }}>Import</button></div>
          {out && <div className={`note ${out.errorCount ? 'warn' : 'ok'}`}>{out.added} record(s) imported.{out.errorCount > 0 && <> {out.errorCount} row(s) skipped:<ul>{out.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></>}</div>}
        </div>
      )}
    </>
  );
}

/** FR18: HR records a request from another office; the results go to the person's dean only. */
function ResultRequests({ periodId }) {
  const { db, act } = useApp();
  const [f, setF] = useState({ targetId: '', office: '' });
  const [msg, setMsg] = useState('');
  const period = db.periods.find((p) => p.id === periodId);
  const list = newestFirst(db.requests.filter((r) => r.periodId === periodId));
  const people = targetsOf(db, periodId);
  const [other, setOther] = useState(false);
  const pickOffice = (v) => { if (v === '__other') { setOther(true); setF({ ...f, office: '' }); } else setF({ ...f, office: v }); };
  return (
    <>
      <p className="muted">When another office asks for a person's evaluation results, HRMC releases them only to that person's dean (or principal), who is then responsible for any further release. The request is recorded and the dean is notified.</p>
      {!stageAtLeast(period, 'faculty') ? <div className="note warn">Results can be shared after they are released to faculty.</div> : (
        <div className="row">
          <Select value={f.targetId} onChange={(v) => setF({ ...f, targetId: v })}><option value="">Whose results…</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name} · {deptName(db, u.dept)}</option>)}</Select>
          {other
            ? <><input placeholder="Name of the requesting office" value={f.office} onChange={(e) => setF({ ...f, office: e.target.value })} className="wide" /><button className="ghost" onClick={() => { setOther(false); setF({ ...f, office: '' }); }}>Back to list</button></>
            : <Select value={f.office} onChange={pickOffice}><option value="">Requesting office…</option>{[...new Set([...officeDepts(db).map((d) => d.name), ...db.requests.map((r) => r.office)])].map((o) => <option key={o} value={o}>{o}</option>)}<option value="__other">Other office…</option></Select>}
          <button onClick={async () => { setMsg(''); const r = await act('recordResultRequest', { periodId, ...f }); if (r) { setMsg(`Released to ${r.sentTo.join(', ')}.`); setF({ targetId: '', office: '' }); setOther(false); } }}>Release through the dean</button>
        </div>
      )}
      {msg && <div className="note ok">{msg}</div>}
      {list.length > 0 && (
        <table>
          <thead><tr><th>When</th><th>Results of</th><th>Requested by</th><th>Released to</th></tr></thead>
          <tbody>{list.map((r) => <tr key={r.id}><td>{new Date(r.at).toLocaleString()}</td><td>{userById(db, r.targetId)?.name}</td><td>{r.office}</td><td>{userById(db, r.headId)?.name}</td></tr>)}</tbody>
        </table>
      )}
    </>
  );
}

// Comments are stored encrypted; the server decrypts them only for those allowed to read them.
const NO_FILTER = { dept: '', topic: '', q: '' };
/**
 * Every comment of a period. First a table of the evaluation forms (how many comments, and about how many people);
 * a form opens a table of its comments, by the person evaluated. Filters narrow both down.
 */
function Comments({ periodId }) {
  const { db } = useApp();
  const [f, setF] = useState(NO_FILTER);
  const [open, setOpen] = useState(null); // the form being read
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const all = useMemo(() => db.tasks.filter((t) => t.periodId === periodId && t.response?.comment).map((t) => {
    const text = plainComment(t.response.comment), u = userById(db, t.targetId);
    return { t, text, topics: topicsOf(text), name: u?.name || '', dept: personIn(db, periodId, u).dept };
  }), [db, periodId]);
  if (!all.length) return <p className="muted">No comments in this period.</p>;
  const s = f.q.trim().toLowerCase();
  const rows = all.filter((r) => (!f.dept || r.dept === f.dept) && (!f.topic || r.topics.includes(f.topic)) && (!s || r.name.toLowerCase().includes(s) || r.text.toLowerCase().includes(s)));
  const forms = commentsByForm(db, rows, (r) => r.t);
  const form = open && forms.find((g) => g.key === open);
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_FILTER);
  const depts = [...new Set(all.map((r) => r.dept).filter(Boolean))];
  const people = (g) => new Set(g.items.map((r) => r.t.targetId)).size;
  return (
    <>
      {open && <button className="ghost back" onClick={() => setOpen(null)}>‹ All evaluation forms</button>}
      <div className="row">
        {depts.length > 1 && <Select value={f.dept} onChange={set('dept')} aria-label="Department"><option value="">Every department</option>{depts.map((d) => <option key={d} value={d}>{deptName(db, d)}</option>)}</Select>}
        <Select value={f.topic} onChange={set('topic')} aria-label="Topic"><option value="">Any topic</option>{Object.entries(TOPICS).map(([k, x]) => <option key={k} value={k}>Mentions: {x.label}</option>)}</Select>
        <input placeholder="Search a name or words" aria-label="Search a name or words" value={f.q} onChange={(e) => set('q')(e.target.value)} />
        {filtered && <button className="ghost" onClick={() => setF(NO_FILTER)}>Clear filters</button>}
      </div>
      {open ? (form ? <FormComments g={form} resetKey={JSON.stringify(f)} /> : <Empty icon="report" title="No comments on this form match">Change or clear the filters above.</Empty>) : <>
        <CommentSummary comments={rows.map((r) => r.t.response.comment)} />
        {forms.length === 0 ? <Empty icon="report" title="No comments match">Change or clear the filters above.</Empty> : (
          <table className="comment-table">
            <thead><tr><th>Evaluation form</th><th>Comments</th><th>People evaluated</th><th /></tr></thead>
            <tbody>{forms.map((g) => (
              <tr key={g.key}>
                <td><button className="link" onClick={() => setOpen(g.key)}>{g.name}{versionsText(g)}</button></td>
                <td>{g.items.length}</td><td>{people(g)}</td>
                <td><button className="ghost" onClick={() => setOpen(g.key)}>Read</button></td>
              </tr>
            ))}</tbody>
            <tfoot><tr className="cat-total"><td>{filtered ? `Matching the filters (of ${all.length})` : 'Total'}</td><td>{rows.length}</td><td>{new Set(rows.map((r) => r.t.targetId)).size}</td><td /></tr></tfoot>
          </table>
        )}
      </>}
    </>
  );
}
/** The comments of one evaluation form, in a table by the person evaluated (25 rows a page). */
function FormComments({ g, resetKey }) {
  const list = useMemo(() => [...g.items].sort((a, b) => a.name.localeCompare(b.name)), [g]);
  const { rows, bar } = usePages(list, `${g.key}|${resetKey}`, 25);
  return (
    <>
      <h3 className="comment-form-title">{g.name}{versionsText(g)}</h3>
      <CommentSummary comments={g.items.map((r) => r.t.response.comment)} />
      <table className="comment-table">
        <thead><tr><th>Person evaluated</th><th>Comment (word for word)</th><th>Mentions</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={r.t.id}><td>{i === 0 || rows[i - 1].t.targetId !== r.t.targetId ? <b>{r.name}</b> : <span className="muted small">〃</span>}</td>
            <td className="comment-cell"><CommentText c={r.t.response.comment} /></td><td><CommentTags c={r.t.response.comment} /></td></tr>
        ))}</tbody>
      </table>
      {bar}
    </>
  );
}

/** Plain words for a comment on paper (the two-box comments are labelled). */
const commentWords = (c) => {
  const p = commentParts(c);
  if (!p) return '';
  return p.text != null ? p.text : [p.plan && `Development plan: ${p.plan}`, p.improve && `Areas to be improved: ${p.improve}`].filter(Boolean).join(' · ');
};

/** The formal printout of a Reports tab (only on paper / PDF): UB header + a bordered table. */
function FormalPrint({ tab, db, pid, period, all, secRows, bySubject, dept, selected, selectedType }) {
  const pol = policyFor(db, pid);
  const ratingWord = (x, ntp = false) => rw(x, ntp, pol);
  const ntpOf = (r) => String(r.type).startsWith('NTP');
  const remark = (r) => (r.status === 'complete' ? 'Complete' : r.status === 'reweighted' ? `Without ${(r.missing || []).map((g) => groupName(db, g)).join(', ') || 'one group'}` : STATUS_TEXT[r.status]);
  let sheet = null;
  if (tab === 'overall') {
    sheet = <Sheet policy={pol} title="Evaluation Summary of Personnel" period={period}
      info={[['Personnel evaluated', all.length], ['With a final rating', all.filter(hasFinal).length]]}
      sections={[{ columns: ['Name', 'Type', 'Department', 'Final rating', 'Interpretation', 'Remarks'],
<<<<<<< HEAD
        rows: all.map((r) => [r.target.name.toUpperCase(), TARGET_TYPES[r.type], deptName(db, r.dept), twoDp(r.final), ratingWord(r.final, ntpOf(r)), remark(r)]) }]} />;
=======
        rows: all.map((r) => [r.target.name.toUpperCase(), evaluateeRoleName(db, r.type), deptName(db, r.target.dept), twoDp(r.final), ratingWord(r.final, ntpOf(r)), remark(r)]) }]} />;
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
  } else if (tab === 'subject') {
    sheet = <Sheet policy={pol} title="Faculty Evaluation Summary per Subject" period={period}
      sections={[{ columns: ['Subject', 'Sections', 'Counted sections', 'Average rating', 'Interpretation'],
        rows: Object.entries(bySubject).map(([sub, list]) => {
          const v = list.filter((s) => s.valid);
          const a = v.length ? v.reduce((x, s) => x + s.score, 0) / v.length : null;
          return [sub, list.length, v.length, twoDp(a), ratingWord(a)];
        }) }]} />;
  } else if (tab === 'section') {
<<<<<<< HEAD
    sheet = <Sheet policy={pol} title="Faculty Evaluation Summary per Section" period={period}
      info={[['Rule', `A class counts when ${ruleWords(policyFor(db, pid))} answered`]]}
      sections={[{ columns: ['Section', 'Subject', 'Faculty', 'Respondents', 'Response rate', 'Result', 'Rating', 'Interpretation'],
        rows: secRows.map((s) => [s.section.code, s.section.subject, userById(db, s.section.facultyId)?.name.toUpperCase(), `${s.responded} of ${s.required}`, pct(s.rate), s.valid ? 'Counted' : 'Excluded', twoDp(s.score), s.valid ? ratingWord(s.score) : '—']) }]} />;
  } else if (tab === 'department') {
    const people = new Set(targetsInDept(db, pid, dept).map((u) => u.id));
    const valid = countedSections(db, pid);
    const counted = db.tasks.filter((t) => t.periodId === pid && people.has(t.targetId) && (t.group !== 'ST' || valid.has(t.sectionId)));
    const results = all.filter((r) => r.dept === dept);
=======
    sheet = <SummarySheet title="Faculty Evaluation Summary per Section" period={period}
      info={[['Rule', 'A class counts only if at least half of the class plus one answered']]}
      sections={[{ columns: ['Section', 'Subject', 'Faculty', 'Evaluatee role', 'Respondents', 'Response rate', 'Result', 'Rating', 'Interpretation'],
        rows: secRows.map((s) => [s.section.code, s.section.subject, userById(db, s.section.facultyId)?.name.toUpperCase(), evaluateeRoleName(db, s.targetRole), `${s.responded} of ${s.required}`, pct(s.rate), s.valid ? 'Counted' : 'Excluded', twoDp(s.score), s.valid ? ratingWord(s.score) : '—']) }]} />;
  } else if (tab === 'department') {
    const people = new Set(targetsOf(db).filter((u) => u.dept === dept).map((u) => u.id));
    const valid = new Set(db.sections.filter((s) => s.dept === dept).flatMap((s) => sectionStatsByRole(db, pid, s.id).filter((st) => st.valid).map((st) => `${s.id}|${st.targetRole}`)));
    const counted = db.tasks.filter((t) => t.periodId === pid && people.has(t.targetId) && (t.group !== 'ST' || valid.has(`${t.sectionId}|${t.targetType || targetType(db, userById(db, t.targetId))}`)));
    const results = all.filter((r) => r.target.dept === dept);
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
    const withScore = results.filter(hasFinal);
    const avg = withScore.length ? withScore.reduce((a, r) => a + r.final, 0) / withScore.length : null;
    // one table per evaluator group and form (e.g. the Program Chair rates the Dean and the faculty on different forms)
    const answered = counted.filter((t) => t.response);
    const keyOf = (t) => t.group + '|' + (formOfTask(db, t)?.id || '');
    const groupSections = [...new Set(answered.map(keyOf))].map((k) => {
      const ts = answered.filter((t) => keyOf(t) === k);
      const g = ts[0].group;
<<<<<<< HEAD
      const kinds = [...new Set(ts.map((t) => TARGET_TYPES[personIn(db, pid, userById(db, t.targetId)).type]))].join(', ');
=======
      const kinds = [...new Set(ts.map((t) => evaluateeRoleName(db, t.targetType || targetType(db, userById(db, t.targetId)))))].join(', ');
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
      const catOf = categoryLookup(db, ts);
      const order = catOf?.order || {};
      const stats = itemStats(ts, policyFor(db, pid).lowItem, periodMax(db, pid)).sort((a, b) => (order[a.criterionId] ?? 999) - (order[b.criterionId] ?? 999));
      const rows = []; let last = null; let ci = 0; let n = 0;
      for (const x of stats) {
        const c = catOf?.(x.criterionId);
        if (catOf && c !== last) { rows.push({ cat: `${ROMAN_N[ci] || ci + 1}. ${c}` }); ci++; last = c; n = 0; }
        rows.push([`${++n}. ${db.criteria.find((q) => q.id === x.criterionId)?.text || x.criterionId}`, x.max !== x.top ? `${twoDp(x.mean)} of ${x.max} (${twoDp(x.score)} of ${x.top})` : twoDp(x.mean), x.n]);
      }
      return { heading: `By the ${groupName(db, g)} · rating the ${kinds} · ${ts.length} respondent${ts.length === 1 ? '' : 's'}`, columns: ['Question', 'Average', 'Answers'], rows, num: false };
    });
    sheet = <Sheet policy={pol} title="Department Evaluation Summary" period={period}
      info={[['Department', deptName(db, dept)], ['Personnel evaluated', results.length], ['Total respondents', counted.filter((t) => t.response).length], ['Average final rating', `${twoDp(avg)} ${avg == null ? '' : `(${ratingWord(avg)})`}`]]}
      sections={[{ heading: 'Personnel', columns: ['Name', 'Final rating', 'Interpretation', 'Remarks'], rows: results.map((r) => [r.target.name.toUpperCase(), twoDp(r.final), ratingWord(r.final, ntpOf(r)), remark(r)]) }, ...groupSections]} />;
  } else if (tab === 'comments') {
    const name = (t) => userById(db, t.targetId)?.name || '';
    const forms = commentsByForm(db, db.tasks.filter((t) => t.periodId === pid && t.response?.comment));
    sheet = <Sheet policy={pol} title="Evaluation Comments (Verbatim)" period={period} showKey={false}
      info={[['Note', 'Comments are printed word for word, without the names of the evaluators, one section per evaluation form']]}
      sections={forms.map((g) => ({ heading: `${g.name}${versionsText(g)} · ${plural(g.items.length, 'comment')}`, columns: ['Evaluated', 'Comment'],
        rows: [...g.items].sort((a, b) => name(a).localeCompare(name(b))).map((t) => [name(t).toUpperCase(), commentWords(t.response.comment)]) }))} />;
  } else if (tab === 'individual' && selected) {
    // one person: UB's own printouts (Comprehensive, Performance Evaluation sheets, Verbatim)
    const res = computeTarget(db, pid, selected, { targetType: selectedType });
    return <div className="print-only"><div className="ub-mine"><UbPacket db={db} period={period} res={res} ctrl={all.findIndex((r) => r.targetId === selected && r.type === selectedType) + 1} what="all" /></div></div>;
  }
  return sheet && <div className="print-only sum-print">{sheet}</div>;
}
const ROMAN_N = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const FORMAL_TABS = ['overall', 'subject', 'section', 'department', 'comments', 'individual'];

export default function Reports() {
  const { db, user, act } = useApp();
  const periods = visiblePeriods(db, user);
  const args = useNavArgs();
  const [pidSel, setPid] = useState(args.periodId || periods[periods.length - 1]?.id);
  const pid = periods.some((p) => p.id === pidSel) ? pidSel : periods[periods.length - 1]?.id; // newest if none chosen yet
<<<<<<< HEAD
  const [tab, setTab] = useState(args.tab || (user.role === 'HR' ? 'ubprint' : 'overall'));
  const [tid, setTid] = useState('');
=======
  const [tab, setTab] = useState(user.role === 'HR' ? 'ubprint' : 'overall');
  const [resultKey, setResultKey] = useState('');
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
  const [deptSel, setDept] = useState(db.departments[0]?.id);
  const dept = db.departments.some((d) => d.id === deptSel) ? deptSel : db.departments[0]?.id;
  const all = useMemo(() => (pid ? computeAll(db, pid) : []), [db, pid]);
  const period = db.periods.find((p) => p.id === pid);
  const keyOfResult = (r) => `${r.targetId}|${r.type}`;
  const selectedResult = all.find((r) => keyOfResult(r) === resultKey) || all[0];
  const selected = selectedResult?.targetId;
  const selectedType = selectedResult?.type;
  // FR20: opening a person's result or a department summary is recorded in the audit log
  useEffect(() => {
    if (tab === 'individual' && selected && pid) act('logView', { periodId: pid, targetId: selected, what: 'individual' });
    if (tab === 'department' && dept && pid) act('logView', { periodId: pid, what: 'department' });
  }, [tab, selected, dept, pid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!periods.length) return <Card><Empty icon="clock" title="No results released to you yet">Results appear here after HR closes a period and releases them.</Empty></Card>;
  const secRows = db.sections.flatMap((s) => sectionStatsByRole(db, pid, s.id)).filter((s) => s.required);
  const bySubject = {};
  secRows.forEach((s) => { (bySubject[s.section.subject] ||= []).push(s); });
  const tabs = [['overall', 'Overall'], ['subject', 'Per subject'], ['section', 'Per section'], ['individual', 'Individual report'], ['department', 'Department summary']];
  if (canSeeComments(user, period)) tabs.push(['comments', 'All comments']);
  if (user.role === 'HR') { tabs.unshift(['ubprint', 'Print UB reports']); tabs.push(['requests', 'Requests from offices']); }
  if (user.role === 'HR' || user.role === 'DIR') tabs.push(['plans', 'Development plans']);
  tabs.push(['records', 'Earlier records']);
  const withFinal = all.filter(hasFinal);
  const avg = withFinal.length ? withFinal.reduce((x, y) => x + y.final, 0) / withFinal.length : null;
  const invalid = secRows.filter((x) => !x.valid).length;
  const separateCount = all.filter((r) => r.status === 'separate').length;

  return (
    <>
    {user.role === 'HR' && <div className="note"><b>For the standard UB printouts, leave “Print UB reports” selected.</b> Choose a period above first. Use the other tabs for a specific summary, person, department, or earlier records.</div>}
    <div className="row between no-print">
      <PeriodPicker periods={periods} value={pid} onChange={setPid} />
      <span className="row" style={{ margin: 0 }}><span className="muted">Who can see these results:</span><ReleaseSteps stage={period.releaseStage} /></span>
    </div>
    <ApprovalPanel period={period} />
    <Stats>
      <Stat icon="star" label="Average final score" value={fmt(avg)} sub="personnel with a final score" tone="good" />
      <Stat icon="users" label="With a final score" value={`${withFinal.length} / ${all.length}`} sub={`${all.filter((r) => r.status === 'reweighted').length} computed without one group (no rating)`} />
      <Stat icon="chart" label="Classes excluded" value={`${invalid} / ${secRows.length}`} sub="not enough students answered" tone={invalid ? 'warn' : ''} />
    </Stats>
    {separateCount > 0 && <p className="muted small">{separateCount} personnel have separate evaluator-group results. They are not combined or included in the average final score.</p>}
    <Card actions={tab !== 'ubprint' && <PrintButton label={tab === 'individual' ? 'Print UB report' : 'Print'} />}>
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Parts of this page" />
      {tab !== 'ubprint' && !FORMAL_TABS.includes(tab) && <h3 className="print-only">evalU · {period.name} · {tabs.find((t) => t[0] === tab)?.[1]}</h3>}
      {FORMAL_TABS.includes(tab) && <FormalPrint tab={tab} db={db} pid={pid} period={period} all={all} secRows={secRows} bySubject={bySubject} dept={dept} selected={selected} selectedType={selectedType} />}
      <div className={FORMAL_TABS.includes(tab) ? 'no-print' : undefined}>
      {tab === 'overall' && (
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Department</th><th>Final score / group results</th><th>Status</th></tr></thead>
          <tbody>{all.map((r) => (
<<<<<<< HEAD
            <tr key={r.targetId}><td><button className="link" onClick={() => { setTid(r.targetId); setTab('individual'); }}>{r.target.name}</button></td><td>{TARGET_TYPES[r.type]}</td><td>{deptName(db, r.dept)}</td>
              <td>{r.status === 'separate' ? <span>{Object.entries(r.groupResults || {}).map(([g, score]) => `${groupName(db, g)}: ${fmt(score)}`).join(' · ') || 'No group results yet'}</span> : <div className="meter-row"><Meter value={r.final == null ? 0 : r.final / periodMax(db, pid)} tone="brand" /><b>{fmt(r.final)}</b></div>}</td>
              <td>{r.status === 'complete' ? <Badge kind="completed">complete</Badge> : r.status === 'reweighted' ? <Badge kind="info">over {r.basis}%</Badge> : <Badge kind={r.status === 'separate' ? 'info' : 'pending'}>{STATUS_TEXT[r.status].toLowerCase()}</Badge>}</td></tr>
=======
            <tr key={keyOfResult(r)}><td><button className="link" onClick={() => { setResultKey(keyOfResult(r)); setTab('individual'); }}>{r.target.name}</button></td><td>{evaluateeRoleName(db, r.type)}</td><td>{deptName(db, r.target.dept)}</td>
              <td><div className="meter-row"><Meter value={r.final == null ? 0 : r.final / 4} tone="brand" /><b>{fmt(r.final)}</b></div></td>
              <td>{r.status === 'complete' ? <Badge kind="completed">complete</Badge> : r.status === 'reweighted' ? <Badge kind="info">over {r.basis}%</Badge> : <Badge kind="pending">{STATUS_TEXT[r.status].toLowerCase()}</Badge>}</td></tr>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
          ))}</tbody>
        </table>
      )}
      {tab === 'subject' && (
        <table>
          <thead><tr><th>Subject</th><th>Sections</th><th>Counted sections</th><th>Average score (counted sections)</th></tr></thead>
          <tbody>{Object.entries(bySubject).map(([sub, list]) => {
            const v = list.filter((s) => s.valid);
            return <tr key={sub}><td>{sub}</td><td>{list.length}</td><td>{v.length}</td><td>{fmt(v.length ? v.reduce((a, s) => a + s.score, 0) / v.length : null)}</td></tr>;
          })}</tbody>
        </table>
      )}
      {tab === 'section' && (
        <table>
          <thead><tr><th>Section</th><th>Faculty</th><th>Evaluatee role</th><th>Responded</th><th>Rate</th><th>Result</th><th>Score</th></tr></thead>
          <tbody>{secRows.map((s) => (
            <tr key={`${s.section.id}|${s.targetRole}`}><td>{s.section.code}</td><td>{userById(db, s.section.facultyId).name}</td><td>{evaluateeRoleName(db, s.targetRole)}</td><td><div className="meter-row"><Meter value={s.rate} mark={0.5} /><span>{s.responded}/{s.required} <span className="muted">(needs {s.needed})</span></span></div></td><td>{pct(s.rate)}</td>
              <td>{s.valid ? <Badge kind="completed">counted</Badge> : <Badge kind="overdue">excluded</Badge>}</td><td>{fmt(s.score)}</td></tr>
          ))}</tbody>
        </table>
      )}
      {tab === 'individual' && (
        <>
          <label className="inline no-print"><span className="muted">Person</span> <Select value={selectedResult ? keyOfResult(selectedResult) : ''} onChange={setResultKey}>{all.map((r) => <option key={keyOfResult(r)} value={keyOfResult(r)}>{r.target.name} — {evaluateeRoleName(db, r.type)}</option>)}</Select></label>
          {selected && <ResultCard res={computeTarget(db, pid, selected, { targetType: selectedType })} db={db} periodId={pid} />}
        </>
      )}
      {tab === 'department' && (
        <>
          <label className="inline no-print"><span className="muted">Department</span> <Select value={dept} onChange={setDept}>{db.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></label>
          <DeptSummary db={db} periodId={pid} dept={dept} />
        </>
      )}
      {tab === 'comments' && <Comments periodId={pid} />}
      </div>
      {tab === 'ubprint' && <UbPrints periodId={pid} />}
      {tab === 'requests' && <ResultRequests periodId={pid} />}
      {tab === 'plans' && <FollowUp periodId={pid} />}
      {tab === 'records' && <PastRecords />}
    </Card>
    <details className="note no-print"><summary>How results are calculated</summary><RuleNote policy={policyFor(db, pid)} /></details>
    </>
  );
}

/** FR16/FR18: a dean's (or principal's) view of their department's released results. */
export function DeptResults() {
  const { db, user, act } = useApp();
  const periods = db.periods.filter((p) => canSeeDept(user, p));
  const args = useNavArgs();
  const [pidSel, setPid] = useState(args.periodId || periods[periods.length - 1]?.id);
  const pid = periods.some((p) => p.id === pidSel) ? pidSel : periods[periods.length - 1]?.id; // newest if none chosen yet
<<<<<<< HEAD
  const [tid, setTid] = useState('');
  const people = useMemo(() => (pid ? computeAll(db, pid).filter((r) => r.dept === user.dept && r.targetId !== user.id) : []), [db, pid, user]);
  const requests = db.requests.filter((r) => r.headId === user.id);
  const selected = tid || '';
  const tabs = [['summary', 'Department summary'], ['people', 'Individual results'], ['plans', 'Development plans'], ...(requests.length ? [['requests', `Released on request (${requests.length})`]] : [])];
  const [tab, setTab] = useTab(tabs, 'summary');
=======
  const [resultKey, setResultKey] = useState('');
  const people = useMemo(() => (pid ? computeAll(db, pid).filter((r) => r.target.dept === user.dept && r.targetId !== user.id) : []), [db, pid, user]);
  const requests = db.requests.filter((r) => r.headId === user.id);
  const keyOfResult = (r) => `${r.targetId}|${r.type}`;
  const selectedResult = people.find((r) => keyOfResult(r) === resultKey);
  const selected = selectedResult?.targetId || '';
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
  useEffect(() => { if (pid) act('logView', { periodId: pid, what: 'department' }); }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pid && selected) act('logView', { periodId: pid, targetId: selected, what: 'individual' }); }, [pid, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!periods.length) return <Card><Empty icon="clock" title="No department results released yet">Department results appear after HR releases a period to faculty.</Empty></Card>;
  return (
    <>
      <div className="row between no-print"><Tabs tabs={tabs} value={tab} onChange={setTab} />{tab !== 'requests' && <PeriodPicker periods={periods} value={pid} onChange={(v) => { setPid(v); setTid(''); }} />}</div>
      {tab === 'requests' && (
        <Card title="Results released to you on request">
          <p className="muted">These results were requested by another office and released to you, as HRMC policy requires. Any further release is your responsibility.</p>
          <table><thead><tr><th>When</th><th>Results of</th><th>Period</th><th>Requested by</th><th /></tr></thead>
            <tbody>{requests.map((r) => <tr key={r.id}><td>{new Date(r.at).toLocaleDateString()}</td><td>{userById(db, r.targetId)?.name}</td><td>{db.periods.find((p) => p.id === r.periodId)?.name}</td><td>{r.office}</td>
<<<<<<< HEAD
              <td><button className="ghost" onClick={() => { setPid(r.periodId); setTid(r.targetId); setTab('people'); }}>Open</button></td></tr>)}</tbody></table>
        </Card>
      )}
      {tab === 'summary' && <Card title={`Department summary · ${deptName(db, user.dept)}`} actions={<PrintButton />}>
=======
              <td><button className="ghost" onClick={() => { setPid(r.periodId); const match = computeAll(db, r.periodId).find((x) => x.targetId === r.targetId); if (match) setResultKey(keyOfResult(match)); }}>Open</button></td></tr>)}</tbody></table>
        </Card>
      )}
      <Card title={`Department summary · ${deptName(db, user.dept)}`} actions={<><PeriodPicker periods={periods} value={pid} onChange={(v) => { setPid(v); setResultKey(''); }} /><PrintButton /></>}>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
        <DeptSummary db={db} periodId={pid} dept={user.dept} />
      </Card>}
      {tab === 'plans' && <FollowUp periodId={pid} dept={user.dept} />}
      {tab === 'people' && <Card title="Individual results in your department" actions={<PrintButton />}>
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Final score</th><th>Status</th></tr></thead>
          <tbody>{people.map((r) => (
<<<<<<< HEAD
            <tr key={r.targetId}><td><button className="link" onClick={() => setTid(r.targetId)}>{r.target.name}</button></td><td>{TARGET_TYPES[r.type]}</td>
              <td><div className="meter-row"><Meter value={r.final == null ? 0 : r.final / periodMax(db, pid)} tone="brand" /><b>{fmt(r.final)}</b></div></td><td>{STATUS_TEXT[r.status]}</td></tr>
          ))}</tbody>
        </table>
        {selected && people.some((r) => r.targetId === selected) && <ResultCard res={computeTarget(db, pid, selected)} db={db} periodId={pid} />}
      </Card>}
=======
            <tr key={keyOfResult(r)}><td><button className="link" onClick={() => setResultKey(keyOfResult(r))}>{r.target.name}</button></td><td>{evaluateeRoleName(db, r.type)}</td>
              <td><div className="meter-row"><Meter value={r.final == null ? 0 : r.final / 4} tone="brand" /><b>{fmt(r.final)}</b></div></td><td>{STATUS_TEXT[r.status]}</td></tr>
          ))}</tbody>
        </table>
        {selectedResult && <ResultCard res={computeTarget(db, pid, selected, { targetType: selectedResult.type })} db={db} periodId={pid} />}
      </Card>
>>>>>>> 3967e100e28dcaae36396b2a951e8897c6e5f28e
    </>
  );
}

