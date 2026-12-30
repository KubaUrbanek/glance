import type { CalendarEvent, DatedTask } from '../types';

export type TaskFilter = 'all' | 'events' | 'tasks';

function matchKey(item: {date: string; title: string}) {
  return item.date + '|' + item.title.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Count before filtering calendars. Hiding one of two matches must never
// silently associate a checkbox with the other event.
export function combineTasks(events: CalendarEvent[], tasks: DatedTask[], filter: TaskFilter,
  hidden: Record<string, boolean>): CalendarEvent[] {
  const result: CalendarEvent[] = [];
  const byKey = new Map<string, CalendarEvent[]>();
  const counts = new Map<string, number>();
  const pairs = new Map<CalendarEvent, DatedTask>();
  for (const event of events) {
    const key = matchKey(event);
    const group = byKey.get(key) || [];
    group.push(event);
    byKey.set(key, group);
  }
  if (filter !== 'events') {
    for (const task of tasks) counts.set(matchKey(task), (counts.get(matchKey(task)) || 0) + 1);
    for (const task of tasks) {
      const key = matchKey(task);
      const matches = byKey.get(key) || [];
      const event = matches[0];
      if (task.title.trim() && counts.get(key) === 1 && matches.length === 1 &&
          !event.allDay && event.startTime && !hidden[event.calendarId]) {
        pairs.set(event, task);
      } else {
        result.push({id: 'task-' + task.ref, title: task.title || 'Bez tytułu', date: task.date,
          allDay: true, startMs: 0, endMs: 0, calendarId: 'tasks', calendarName: 'Google Tasks',
          color: '#58dfc9', task});
      }
    }
  }
  for (const event of events) {
    const task = pairs.get(event);
    if (!hidden[event.calendarId] && (filter !== 'tasks' || task)) {
      result.push(task ? {...event, task} : event);
    }
  }
  return result;
}
