// QA-04: the evaluations of finished periods come when a page shows one.
import { useEffect } from 'react';
import { useApp } from './store';
import { isLoaded } from './archive.js';

/** Are the evaluations of these periods here? If not, they are loaded (once); the page shows "Loading" until then. */
export function usePeriods(ids) {
  const { db, loadPeriods } = useApp();
  const need = [...new Set((ids || []).filter((id) => id && !isLoaded(db, id)))];
  const key = need.join(',');
  useEffect(() => { if (key) loadPeriods(key.split(',')); }, [key, loadPeriods]);
  return !need.length;
}
