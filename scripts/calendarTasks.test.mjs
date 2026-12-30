import test from 'node:test';
import assert from 'node:assert/strict';
import {combineTasks} from '../src/utils/tasks.ts';

const task = {ref:'one',title:'Test   zadania',date:'2027-01-17',done:false};
const event = {id:'event',calendarId:'ics',title:'test zadania',date:task.date,startTime:'13:00',allDay:false};
const merge = (events, tasks, mode='all', hidden={}) => combineTasks(events,tasks,mode,hidden);

test('one exact pair uses the event time and does not mutate the ICS cache', () => {
  assert.deepEqual(merge([event],[task]), [{...event,task}]);
  assert.deepEqual(merge([event],[task],'events'), [event]);
  assert.equal(merge([event],[task],'tasks')[0].startTime,'13:00');
  assert.equal(event.task,undefined);
});
test('ambiguous, hidden, all-day and near matches remain independent', () => {
  const second = {...event,calendarId:'second'};
  for (const events of [[event,second],[{...event,allDay:true}],[{...event,date:'2027-01-18'}],[{...event,title:'Test'}]]) {
    const rows = merge(events,[task]);
    assert.equal(rows.length,events.length+1);
    assert.equal(rows[0].startTime,undefined);
  }
  assert.equal(merge([event,second],[task],'all',{second:true}).length,2);
  assert.equal(merge([event],[task,{...task,ref:'two'}]).length,3);
  assert.equal(merge([event],[task],'tasks',{ics:true})[0].startTime,undefined);
});
