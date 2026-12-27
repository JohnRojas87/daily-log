import test from 'node:test';
import assert from 'node:assert/strict';
import * as r from './rules.js';
import { emptyState, isValidState } from './store.js';

// All numbers here are invented.
const TODAY = '2030-03-10';
const make = (readings, night = 10, extra = {}) => ({
  ...emptyState(),
  settings: { morningDose: 7, nightDose: night },
  fasting: Object.fromEntries(Object.entries(readings)
    .map(([d, value]) => [`2030-03-${d}`, { value, time: '07:00' }])),
  ...extra,
});
const status = (s, day = TODAY) => r.checkNightDose(s, day).status;

test('two high mornings in a row suggest exactly 2 more units', () => {
  const x = r.checkNightDose(make({ '09': 96, 10: 101 }), TODAY);
  assert.deepEqual([x.status, x.from, x.to], ['suggest', 10, 12]);
});
test('95 is not high', () => {
  assert.equal(status(make({ '09': 95, 10: 120 })), 'none');
  assert.equal(status(make({ '09': 120, 10: 95 })), 'none');
});
test('one morning, a gap, or old readings do not count', () => {
  assert.equal(status(make({ 10: 120 })), 'none');
  assert.equal(status(make({ '08': 120, 10: 120 })), 'none');
  assert.equal(status(make({ '08': 120, '09': 120 })), 'none');
});
test('never passes 16', () => {
  const high = { '09': 120, 10: 120 };
  assert.equal(r.checkNightDose(make(high, 14), TODAY).to, 16);
  assert.equal(status(make(high, 15)), 'limit');
  assert.equal(status(make(high, 16)), 'limit');
  assert.throws(() => r.setDosesByHand(make({}), TODAY, { morningDose: 7, nightDose: 17 }));
});
test('checking changes nothing; confirming changes only the night dose', () => {
  const s = make({ '09': 120, 10: 120 });
  const before = structuredClone(s);
  const shown = r.checkNightDose(s, TODAY);
  assert.deepEqual(s, before);
  const next = r.confirmNightIncrease(s, TODAY, shown);
  assert.deepEqual(next.settings, { morningDose: 7, nightDose: 12 });
  assert.deepEqual(s, before);
  assert.ok(isValidState(next));
  assert.throws(() => r.confirmNightIncrease(next, TODAY, shown));
});
test('after an increase, two new mornings are needed', () => {
  let s = make({ '09': 120, 10: 120 });
  s = r.confirmNightIncrease(s, TODAY, r.checkNightDose(s, TODAY));
  s.fasting['2030-03-11'] = { value: 120, time: '07:00' };
  assert.equal(status(s, '2030-03-11'), 'none');
  s.fasting['2030-03-12'] = { value: 120, time: '07:00' };
  assert.equal(r.checkNightDose(s, '2030-03-12').to, 14);
});
test('a manual night change also restarts the count', () => {
  const s = make({ '09': 120, 10: 120 });
  assert.equal(status(r.setDosesByHand(s, TODAY, { morningDose: 7, nightDose: 8 })), 'none');
  assert.equal(status(r.setDosesByHand(s, TODAY, { morningDose: 9, nightDose: 10 })), 'suggest');
});
test('no suggestion after tonight\'s dose, after "Not today", or without a dose', () => {
  const high = { '09': 120, 10: 120 };
  assert.equal(status(make(high, 10, { doses: { [TODAY]: { night: { units: 10, time: '22:00' } } } })), 'none');
  assert.equal(status(make(high, 10, { dismissedOn: TODAY })), 'none');
  assert.equal(status(make(high, null)), 'none');
});
test('a recent low adds a warning', () => {
  const s = make({ '09': 120, 10: 120 });
  assert.equal(r.checkNightDose(s, TODAY).recentLow, false);
  s.meals.push({ id: 'a', date: '2030-03-09', type: 'Snack', time: '16:00', food: '', before: 69, after: null });
  assert.equal(r.checkNightDose(s, TODAY).recentLow, true);
});
test('correcting a reading behind an increase asks for review', () => {
  let s = make({ '09': 120, 10: 120 });
  s = r.confirmNightIncrease(s, TODAY, r.checkNightDose(s, TODAY));
  assert.equal(r.increaseNeedsReview(s), false);
  s.fasting[TODAY] = { value: 90, time: '07:00' };
  assert.equal(r.increaseNeedsReview(s), true);
});
test('sensor is due after 15 days', () => {
  const at = (d) => r.sensorStatus('2030-03-01', d).status;
  assert.equal(r.sensorStatus('2030-03-01', '2030-03-01').due, '2030-03-16');
  assert.deepEqual(['2030-03-14', '2030-03-15', '2030-03-16', '2030-03-17'].map(at),
    ['ok', 'soon', 'due', 'overdue']);
});
test('days cross months, leap years and clock changes', () => {
  assert.equal(r.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(r.addDays('2030-01-01', -1), '2029-12-31');
  assert.equal(r.daysBetween('2030-03-09', '2030-03-11'), 2);
});
test('bad backups are rejected', () => {
  assert.ok(isValidState(emptyState()));
  assert.ok(!isValidState(null));
  assert.ok(!isValidState(make({}, 18)));
  assert.ok(!isValidState(make({ 10: 'high' })));
});
