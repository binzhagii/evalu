// Comment topics: what each written comment talks about (clarity, grading, punctuality…), found by built-in word lists
// in English and Filipino/Taglish. It runs inside evalU, so the confidential comments are never sent to an outside service.
// evalU does not judge whether a comment is positive or negative: word lists can't tell sarcasm ("magaling talaga magturo
// para bumagsak"), so a complaint could be shown as praise. Topics only say what a comment mentions; people read the comments.

export const TOPICS = {
  clarity: { label: 'Clarity of teaching', words: ['explain', 'explanation', 'clear', 'unclear', 'understand', 'confusing', 'discussion', 'lesson', 'lecture', 'teach', 'malinaw', 'paliwanag', 'intindi', 'turo', 'magturo'] },
  feedback: { label: 'Feedback and grading', words: ['feedback', 'grade', 'grading', 'score', 'checked', 'return', 'corrected', 'rubric', 'quiz', 'quizzes', 'exam', 'test', 'marka', 'output'] },
  punctuality: { label: 'Punctuality and attendance', words: ['late', 'absent', 'on time', 'punctual', 'attendance', 'early', 'huli', 'pumapasok'] },
  preparation: { label: 'Preparation and materials', words: ['prepared', 'unprepared', 'module', 'material', 'slides', 'ppt', 'handout', 'organized', 'disorganized', 'syllabus', 'handa'] },
  approach: { label: 'Approachability and respect', words: ['kind', 'approachable', 'respect', 'rude', 'patient', 'friendly', 'strict', 'consult', 'mabait', 'masungit', 'sungit', 'yell', 'shout', 'favoritism', 'intimidating'] },
  pace: { label: 'Pace and workload', words: ['fast', 'slow', 'pace', 'workload', 'homework', 'requirement', 'deadline', 'too many', 'mabilis', 'marami', 'dami'] },
  activities: { label: 'Class activities and engagement', words: ['activity', 'activities', 'classroom', 'engaging', 'interactive', 'boring', 'fun', 'interesting', 'group', 'recitation', 'participation', 'masaya', 'nakakainip'] },
  language: { label: 'Language and communication', words: ['english', 'filipino', 'voice', 'speak', 'communication', 'loud', 'boses', 'salita'] },
  growth: { label: 'Professional growth', words: ['research', 'seminar', 'training', 'graduate', 'masters', 'doctorate', 'degree', 'studies', 'publication', 'workshop'] },
};

const norm = (t) => String(t || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9ñ' ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** A word matches the same word, or a longer form of it ("explain" → "explained", "explanation"). */
const wordHit = (tok, kw) => tok === kw || (kw.length >= 4 && tok.startsWith(kw));
const mentions = (text, toks, kw) => (kw.includes(' ') ? ` ${text} `.includes(` ${kw} `) : toks.some((t) => wordHit(t, kw)));

/** The topics a comment mentions (keys of TOPICS), in the order of TOPICS. A comment can mention several, or none. */
export function topicsOf(text) {
  const t = norm(text), toks = t.split(' ').filter(Boolean);
  return Object.entries(TOPICS).filter(([, x]) => x.words.some((k) => mentions(t, toks, k))).map(([k]) => k);
}
/** Many comments: how many there are, and how many mention each topic (most mentioned first). */
export function summarizeTopics(texts) {
  const list = texts.filter((x) => x && String(x).trim()).map(topicsOf);
  const topics = Object.keys(TOPICS).map((k) => ({ key: k, label: TOPICS[k].label, count: list.filter((x) => x.includes(k)).length }))
    .filter((x) => x.count).sort((a, b) => b.count - a.count);
  return { total: list.length, topics };
}
