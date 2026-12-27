/**
 * The taper before a goal race. Plain Node, no jest — run with:
 *
 *   node server/utils/taperPlannerUtils.test.js
 */

'use strict';

const assert = require('assert');
const { buildTaperPlan, hasTaperFor } = require('./taperPlannerUtils');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
}

const day = (n) => new Date(Date.UTC(2027, 0, 1 + n));
const session = (n) => ({
  _id: `d${n}`, title: 'Session', date: day(n), status: 'planned', targetTss: 100, plannedDuration: 3600, steps: [],
});
const RACE_IN = 28;
const tssByDay = (days) => {
  const { changes } = buildTaperPlan(days.map(session), day(RACE_IN), day(0));
  return Object.fromEntries(changes.map((c) => [Number(c.id.slice(1)), c.after.targetTss]));
};

test('a session weeks before the race is left alone', () => {
  assert.deepStrictEqual(tssByDay([1, 3, 6]), {});
});

test('the closer to the race, the less is left', () => {
  const t = tssByDay([8, 15, 22, 27]);
  assert.deepStrictEqual(t, { 8: 90, 15: 80, 22: 67, 27: 50 });
});

test('race day and anything after it are not touched', () => {
  assert.deepStrictEqual(tssByDay([28, 30]), {});
});

test('done and skipped sessions stay as they were', () => {
  const list = [{ ...session(27), status: 'completed' }, { ...session(26), status: 'skipped' }];
  assert.strictEqual(buildTaperPlan(list, day(RACE_IN), day(0)).changes.length, 0);
});

test('a taper already marked for this race is recognised, another one is not', () => {
  const race = { name: 'Half', date: day(28) };
  const p = (over) => ({ type: 'Taper', notes: 'Half', endDate: '2027-01-28', ...over });
  assert.strictEqual(hasTaperFor(race, [p()]), true);
  assert.strictEqual(hasTaperFor(race, [p({ notes: 'Other race' })]), false);
  assert.strictEqual(hasTaperFor(race, [p({ endDate: '2026-06-01' })]), false);
  assert.strictEqual(hasTaperFor(race, [p({ type: 'Vacation' })]), false);
  assert.strictEqual(hasTaperFor(race, []), false);
});

console.log(`${passed} passed`);
