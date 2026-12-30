import { useEffect, useRef, useState } from 'preact/hooks';
import type { DatedTask } from '../types';
import type { TaskFilter } from '../utils/tasks';

const url = '/api/calendar?tasks=1';
const options = {credentials: 'same-origin', cache: 'no-store', redirect: 'error'} as const;
const filterKey = 'glance.calendar.filter';

export function useCalendarTasks(active: boolean, start: string, refreshing: boolean, unauthorized?: () => void) {
  const [filter, select] = useState<TaskFilter>(() => {
    try {
      const saved = sessionStorage.getItem(filterKey);
      if (saved === 'tasks' || saved === 'events') return saved;
    } catch { /* private browsing */ }
    return 'all';
  });
  const [data, setData] = useState<{start: string; enabled: boolean; items: DatedTask[]; revision: number}>(
    {start: '', enabled: false, items: [], revision: 0});
  const [error, report] = useState('');
  const [busy, setBusy] = useState('');
  const pending = useRef(false);
  const currentStart = useRef(start);
  currentStart.current = start;
  const version = useRef(0);
  const [retry, reload] = useState(0);

  useEffect(() => {
    if (!active || refreshing) return;
    let stopped = false;
    let request: AbortController | undefined;
    async function read() {
      if (document.hidden || request || pending.current) return;
      const seq = ++version.current;
      request = new AbortController();
      const timer = setTimeout(() => request?.abort(), 20000);
      try {
        const res = await fetch(url + '&start=' + start, {...options, signal: request.signal});
        if (res.status === 401) unauthorized?.();
        if (!res.ok) throw new Error();
        const response = await res.json();
        if (!stopped && seq === version.current) {
          setData({start, enabled: response.enabled, items: response.items || [], revision: seq});
          report('');
        }
      } catch {
        if (!stopped && seq === version.current) report('Nie udało się odświeżyć zadań.');
      } finally {
        clearTimeout(timer);
        request = undefined;
      }
    }
    read();
    const poll = window.setInterval(read, 300000);
    document.addEventListener('visibilitychange', read);
    return () => {
      stopped = true;
      request?.abort();
      clearInterval(poll);
      document.removeEventListener('visibilitychange', read);
    };
  }, [active, start, refreshing, retry]);

  async function toggle(task: DatedTask) {
    if (!active || error || pending.current || data.start !== start) return;
    pending.current = true;
    setBusy(task.ref);
    const seq = ++version.current;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, {...options, signal: controller.signal, method: 'PATCH',
        headers: {'Content-Type': 'application/json', 'X-Glance-Tasks': 'status'},
        body: JSON.stringify({ref: task.ref})});
      if (res.status === 401) unauthorized?.();
      if (!res.ok) throw new Error();
      const updated: DatedTask = await res.json();
      if (updated.done === task.done || !updated.ref) throw new Error();
      setData(prev => ({...prev, revision: seq, items: prev.items.map(t => t.ref === task.ref ? updated : t)}));
    } catch {
      report('Nie potwierdzono zmiany. Odśwież zadania.');
    } finally {
      clearTimeout(timer);
      pending.current = false;
      if (currentStart.current !== start) reload(n => n + 1);
      setBusy('');
    }
  }
  function choose(next: TaskFilter) {
    select(next);
    try { sessionStorage.setItem(filterKey, next); } catch { /* keep in memory */ }
  }
  return {filter: data.enabled ? filter : 'all' as TaskFilter, choose, toggle, busy, error,
    refresh: () => reload(n => n + 1), enabled: data.enabled, loading: data.enabled && data.start !== start && !error, revision: data.revision,
    items: data.start === start ? data.items : []};
}
