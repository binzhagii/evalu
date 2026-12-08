// QA-04: how the browser keeps the data it already has. Plain functions (no React), so the tests run them too.

/* HR's evaluations are the biggest part of the data. With a change, the browser sends the stamps of the lists it has;
   the server leaves out the ones that did not change (`kept`), and they are taken from the data already here. */
export const haveHeader = (d) => (d?.stamps ? { 'X-Evalu-Have': Object.entries(d.stamps).map(([k, v]) => `${k}=${v}`).join(',') } : {});
export const withKept = (d, next) => (next?.kept?.length && d ? { ...next, ...Object.fromEntries(next.kept.map((k) => [k, d[k]])) } : next);

/* Finished periods come without their evaluations (archive.periods); a page that shows one loads it (usePeriods).
   loaded: the archived periods whose evaluations are here. New data keeps them, and a period that was just finished keeps
   the evaluations the browser had of it. (A finished period does not change any more.) */
export const isLoaded = (d, id) => !d?.archive?.periods.includes(id) || !!d.loaded?.includes(id);
export function withArchive(d, next) {
  if (!next || !d) return next && { ...next, loaded: [] };
  const keep = new Set((next.archive?.periods || []).filter((id) => isLoaded(d, id)));
  const sent = !next.kept?.includes('tasks'); // otherwise the list is the one already here, with them in it
  const add = (list, old) => (sent && keep.size && old ? [...(list || []), ...old.filter((t) => keep.has(t.periodId))] : list);
  return { ...next, loaded: [...keep], tasks: add(next.tasks, d.tasks), ...(next.assignments && { assignments: add(next.assignments, d.assignments) }) };
}
/** The evaluations of one finished period, from GET /api/period-data, added to the data. */
export const withPeriod = (d, data) => (!d || isLoaded(d, data.periodId) ? d : {
  ...d, loaded: [...(d.loaded || []), data.periodId], tasks: [...d.tasks, ...data.tasks],
  ...(d.assignments && { assignments: [...d.assignments, ...(data.assignments || [])] }),
});
