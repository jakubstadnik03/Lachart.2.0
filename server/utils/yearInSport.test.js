'use strict';

const assert = require('assert');
const { buildYearInSport, defaultYear } = require('./yearInSport');
const { renderYearInSportEmail, subjectFor } = require('./yearInSportEmail');
const { estimateFromTraining } = require('./yearInSportEstimate');
const { extractAnchor } = require('./lactateAnchor');
const { toLoadRows } = require('./trainingLoadRows');
const { dedupeActivitiesForLoad } = require('./activityTss');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); } catch (e) { failed += 1; console.error(`FAIL  ${name}\n      ${e.message}`); }
}

const NOW = new Date('2027-01-05T10:00:00Z');
const row = (date, sport, seconds, distance, extra = {}) => ({
  source: 'strava', date: new Date(date), input: { sport, movingTime: seconds, distance, ...extra },
});
const story = (rows, rest = {}) => buildYearInSport({ year: 2026, rows, now: NOW, ...rest });
const bikeTest = (date, shift = 0) => ({
  sport: 'bike', date: new Date(date), baseLactate: 1,
  results: [[120, 1.1], [160, 1.3], [200, 1.8], [240, 2.9], [280, 4.8], [320, 8.2]].map(([power, lactate]) => ({ power: power + shift, lactate, heartRate: 100 + power / 4 })),
});

test('in January the year to look back on is the one that just ended', () => {
  assert.strictEqual(defaultYear(NOW), 2026);
});

test('only the sessions of the year count, by the athlete\'s own clock', () => {
  const s = story([
    row('2025-12-31T23:30:00Z', 'Run', 1800, 5000),
    row('2026-01-01T00:10:00Z', 'Run', 1800, 5000),
    row('2026-12-31T23:50:00Z', 'Run', 1800, 5000),
    row('2027-01-01T00:05:00Z', 'Run', 1800, 5000),
  ]);
  assert.strictEqual(s.totals.sessions, 2);
  assert.deepStrictEqual(Object.keys(s.days), ['2026-01-01', '2026-12-31']);
});

test('average power is weighted by time and ignores rides without a meter', () => {
  const s = story([
    row('2026-03-01T08:00:00Z', 'Ride', 3 * 3600, 90000, { averagePower: 200 }),
    row('2026-03-02T08:00:00Z', 'Ride', 3600, 40000, { averagePower: 280 }),
    row('2026-03-03T08:00:00Z', 'Ride', 7200, 50000),
  ]);
  assert.strictEqual(s.sports[0].avgPower, 220);
});

test('average pace is total time over total distance, per 100 m in the water', () => {
  const s = story([
    row('2026-03-01T08:00:00Z', 'Run', 3000, 10000),
    row('2026-03-02T08:00:00Z', 'Run', 600, 2000),
    row('2026-03-03T08:00:00Z', 'Run', 1800, 0), // treadmill, no distance
    row('2026-03-04T08:00:00Z', 'Swim', 1200, 1000),
  ]);
  const by = Object.fromEntries(s.sports.map((x) => [x.sport, x]));
  assert.strictEqual(by.run.avgPaceSec, 300);
  assert.strictEqual(by.swim.avgPaceSec, 120);
});

test('a broken recording does not become the record of the year', () => {
  const s = story([
    row('2026-03-01T08:00:00Z', 'Run', 3600, 12000),
    row('2026-03-02T08:00:00Z', 'Run', 90 * 3600, 12000),
    row('2026-03-03T08:00:00Z', 'Run', 600, 90000),
  ]);
  assert.strictEqual(s.totals.sessions, 2);
  assert.strictEqual(s.totals.distanceM, 12000);
  assert.strictEqual(s.records.longest.seconds, 3600);
});

test('streak and biggest week', () => {
  const s = story(['02', '03', '04', '06'].map((d) => row(`2026-03-${d}T08:00:00Z`, 'Run', 3600, 10000)));
  assert.deepStrictEqual(s.records.streak, { days: 3, start: '2026-03-02', end: '2026-03-04' });
  assert.strictEqual(s.records.week.start, '2026-03-02');
  assert.strictEqual(s.records.week.sessions, 4);
});

test('last year is compared only when most of it was recorded', () => {
  const now = row('2026-03-01T08:00:00Z', 'Run', 3600, 10000);
  const months = (n) => Array.from({ length: n }, (_, m) => row(`2025-${String(m + 1).padStart(2, '0')}-10T08:00:00Z`, 'Run', 3600, 10000));
  assert.strictEqual(story([now, ...months(2)]).previous, null);
  assert.strictEqual(story([now, ...months(7)]).previous.sessions, 7);
});

test('the same ride from Garmin and Strava is one ride, and keeps title and climb', () => {
  const rows = dedupeActivitiesForLoad(toLoadRows({
    fit: [], apple: [], watch: [], training: [],
    strava: [{ stravaId: 1, name: 'Long one', sport: 'Ride', startDate: new Date('2026-05-01T10:00:00Z'), movingTime: 7200, distance: 60000, total_elevation_gain: 900 }],
    garmin: [{ garminId: 'a', name: 'Cycling', sport: 'cycling', startDate: new Date('2026-05-01T08:00:00Z'), movingTime: 7200, distance: 60000, averagePower: 190, raw: { startTimeOffsetInSeconds: 7200 } }],
  }, {}));
  const s = story(rows);
  assert.strictEqual(s.totals.sessions, 1);
  assert.strictEqual(s.totals.elevationM, 900);
  assert.strictEqual(s.sports[0].avgPower, 190);
  assert.strictEqual(s.records.longest.title, 'Long one');
});

test('climbing known for only some of the sessions is not added up', () => {
  const ride = (day, elevation) => {
    const r = row(`2026-05-${day}T08:00:00Z`, 'Ride', 3600, 30000);
    return { ...r, input: { ...(r.input || r), elevation } };
  };
  assert.strictEqual(story([ride('01', 500), ride('02', 0), ride('03', 0)]).totals.elevationM, 0);
  assert.strictEqual(story([ride('01', 500), ride('02', 300), ride('03', 0)]).totals.elevationM, 800);
});

test('first against last test of the year', () => {
  const s = story([], { tests: [bikeTest('2026-02-01'), bikeTest('2026-10-01', 20)] });
  const [t] = s.lactate.thresholds;
  assert.strictEqual(s.hasStory, true);
  assert.strictEqual(s.lactate.tests, 2);
  assert.strictEqual(s.lactate.samples, 12);
  assert.ok(Math.abs(t.lt2Gain - 20) <= 2, `gain ${t.lt2Gain}`);
});

test('a single test is measured against the one before it, two in a week are not', () => {
  const one = story([], { tests: [bikeTest('2025-08-01'), bikeTest('2026-02-01', 10)] });
  assert.strictEqual(one.lactate.thresholds[0].first.date, '2025-08-01');
  assert.strictEqual(one.lactate.tests, 1);
  const week = story([], { tests: [bikeTest('2026-02-01'), bikeTest('2026-02-06', 10)] });
  assert.strictEqual(week.lactate.thresholds[0].first, null);
});

test('a faster running threshold is a gain, and per-mile tests read per km', () => {
  const run = (date, faster, unitSystem) => ({
    sport: 'run', date: new Date(date), unitSystem,
    results: [[360, 1.1], [330, 1.3], [300, 1.9], [275, 3.2], [255, 5.6], [240, 9]].map(([p, lactate]) => ({ power: (p - faster) * (unitSystem === 'imperial' ? 1.609344 : 1), lactate })),
  });
  const [t] = story([], { tests: [run('2026-02-01', 0, 'metric'), run('2026-09-01', 8, 'imperial')] }).lactate.thresholds;
  assert.ok(t.lt2Gain >= 6 && t.lt2Gain <= 10, `gain ${t.lt2Gain}`);
});

test('the biggest week comes with its days, and the biggest day with its sessions', () => {
  const s = story([
    row('2026-03-02T08:00:00Z', 'Ride', 7200, 60000), row('2026-03-04T08:00:00Z', 'Run', 3600, 12000),
    row('2026-03-04T17:00:00Z', 'Ride', 5400, 40000), row('2026-05-04T08:00:00Z', 'Run', 3600, 10000),
  ]);
  assert.deepStrictEqual(s.records.week.days, [7200, 0, 9000, 0, 0, 0, 0]);
  assert.deepStrictEqual(s.records.day, { date: '2026-03-04', seconds: 9000, distanceM: 52000, sessions: 2 });
});

const season = (spring, autumn, n = 10) => [...Array(n).keys()].flatMap((i) => [
  row(`2026-02-${String(i + 1).padStart(2, '0')}T08:00:00Z`, 'Ride', 3600, 30000, { averagePower: spring, averageHeartRate: 140 }),
  row(`2026-11-${String(i + 1).padStart(2, '0')}T08:00:00Z`, 'Ride', 3600, 30000, { averagePower: autumn, averageHeartRate: 140 }),
]);

test('more power at the same heart rate is progress, a little is steady, too much is a new meter', () => {
  const [f] = story(season(200, 220)).fitness;
  assert.deepStrictEqual([f.hr, f.from, f.to, f.changePct, f.steady], [140, 200, 220, 10, false]);
  assert.strictEqual(story(season(200, 205)).fitness[0].steady, true);
  assert.deepStrictEqual(story(season(200, 300)).fitness, []);
  assert.deepStrictEqual(story(season(200, 220, 5)).fitness, []);
});

const runTest = {
  _id: 'r1', sport: 'run', date: new Date('2026-06-01'), baseLactate: 1, unitSystem: 'metric', inputMode: 'pace',
  results: [[330, 1.1, 130], [310, 1.2, 138], [290, 1.5, 147], [270, 2.3, 157], [250, 3.9, 168], [230, 7.4, 180]]
    .map(([power, lactate, heartRate]) => ({ power, lactate, heartRate })),
};
const readsOf = (test, deltaHr, n = 12) => {
  const a = extractAnchor(test);
  return [...Array(n).keys()].map((i) => ({
    activityDate: new Date(Date.UTC(2026, 8, 1 + i * 3)), anchorKey: `${a.lt1}/${a.lt2}@1/1`,
    blocks: [1000 / a.lt2, 1000 / a.lt1].map((demand) => ({ demand: demand * 0.99, deltaHr, sec: 1200 })),
  }));
};
const END = new Date('2027-01-01');

test('a lower heart rate since the test moves the estimate, noise does not', () => {
  const lt2 = extractAnchor(runTest).lt2;
  const faster = estimateFromTraining(runTest, readsOf(runTest, -6), END);
  assert.ok(faster.lt2.value < lt2 && faster.lt2.changePct > 3, JSON.stringify(faster));
  const same = estimateFromTraining(runTest, readsOf(runTest, -1), END);
  assert.deepStrictEqual(same.lt2, { value: Math.round(lt2), changePct: 0 });
});

test('no estimate from thin evidence, for cycling, or against another reading of the test', () => {
  assert.strictEqual(estimateFromTraining(runTest, readsOf(runTest, -6, 5), END), null);
  assert.strictEqual(estimateFromTraining({ ...bikeTest('2026-06-01'), _id: 'b' }, readsOf(runTest, -6), END), null);
  assert.strictEqual(estimateFromTraining(runTest, readsOf(runTest, -6).map((r) => ({ ...r, anchorKey: '300/200@1/1' })), END), null);
  assert.strictEqual(estimateFromTraining({ ...runTest, unitSystem: 'imperial' }, readsOf(runTest, -6), END), null);
});

test('too little to tell', () => {
  assert.strictEqual(story([row('2026-03-01T08:00:00Z', 'Run', 3600, 10000)]).hasStory, false);
  assert.strictEqual(story([]).hasStory, false);
});

const links = { storyUrl: 'https://x/s', unsubscribeUrl: 'https://x/u', settingsUrl: 'https://x/n' };

test('the letter escapes what people typed and speaks their units', () => {
  const s = story([row('2026-03-01T08:00:00Z', 'Run', 3000, 10000, { title: '<b>Race</b>' })]);
  const html = renderYearInSportEmail({ story: s, firstName: '<i>Jo</i>', imperial: true, ...links });
  assert.ok(!html.includes('<b>Race') && !html.includes('<i>Jo'));
  assert.ok(html.includes('8:03 /mi'));
  assert.ok(html.includes('https://x/u'));
});

test('the letter survives every thin year', () => {
  for (const s of [story([]), story([], { tests: [bikeTest('2026-02-01')] }), story([row('2026-03-01T08:00:00Z', 'Yoga', 3600, 0)]),
    story([], { fieldSamples: [{ value: 3.1, recordedAt: new Date('2026-04-01') }] })]) {
    const html = renderYearInSportEmail({ story: s, ...links });
    assert.ok(!/undefined|NaN|null|Infinity/.test(html), html.match(/.{40}(undefined|NaN|null|Infinity).{40}/)?.[0]);
    assert.ok(subjectFor(s).includes('2026'));
  }
});

test('the letter shows the season at one heart rate, and no estimated threshold', () => {
  const estimates = { r1: estimateFromTraining(runTest, readsOf(runTest, -6), END) };
  assert.ok(estimates.r1);
  const html = renderYearInSportEmail({ story: story(season(200, 220), { tests: [runTest], estimates }), ...links });
  assert.ok(html.includes('200 W &rarr; 220 W'));
  assert.ok(!/estimate/i.test(html));
});

process.exit(failed ? 1 : 0);
