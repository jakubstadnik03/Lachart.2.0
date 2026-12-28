/**
 * Manual LaChart trainings must carry load. Plain Node, no jest — run with:
 *
 *   node server/utils/trainingLoadTss.test.js
 *
 * Both fitness surfaces mapped these to tss: 0, so a hand-entered session
 * counted as a rest day and the dashboard (which computes client-side) drifted
 * away from the Training Calendar (which reads the server).
 */

'use strict';

const assert = require('assert');
const { resolveActivityTss, dedupeActivitiesForLoad } = require('./activityTss');
const {
  trainingDurationSeconds,
  mapTrainingToLoad,
} = require('../controllers/fitnessMetricsController');
const { mapStravaToLoad, mapGarminToLoad, mapFitToLoad } = require('./trainingLoadRows');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(`      ${err.message}`);
    process.exitCode = 1;
  }
}

const profile = {
  powerZones: { cycling: { lt2: 300 } },
  ftp: 300,
  maxHeartRate: 190,
  restingHeartRate: 50,
  lthr: 165,
};

/** Mirrors mapTrainingToLoad's shaping in fitnessMetricsController. */
const shape = (t) => ({
  sport: t.sport,
  movingTime: t.movingTime,
  distance: t.distance,
  avgPower: t.avgPower,
  averageHeartRate: t.avgHR,
  avgHeartRate: t.avgHR,
  maxHeartRate: t.maxHR,
  tss: t.tss,
  tssDisplayMode: t.tssDisplayMode,
});

console.log('a manual training is not a rest day');

test('a typed TSS is used as typed', () => {
  const tss = resolveActivityTss(shape({ sport: 'bike', movingTime: 3600, tss: 88 }), profile);
  assert.strictEqual(tss, 88);
});

test('no typed TSS: derived from power rather than dropped', () => {
  const tss = resolveActivityTss(shape({ sport: 'bike', movingTime: 3600, avgPower: 300 }), profile);
  assert.ok(tss > 0, `expected a positive TSS, got ${tss}`);
});

test('no power: derived from heart rate', () => {
  const tss = resolveActivityTss(shape({ sport: 'run', movingTime: 3600, avgHR: 160 }), profile);
  assert.ok(tss > 0, `expected a positive TSS, got ${tss}`);
});

test('an explicit hr mode is honoured over power', () => {
  const base = { sport: 'bike', movingTime: 3600, avgPower: 300, avgHR: 130 };
  const asPower = resolveActivityTss(shape({ ...base, tssDisplayMode: 'power' }), profile);
  const asHr = resolveActivityTss(shape({ ...base, tssDisplayMode: 'hr' }), profile);
  assert.notStrictEqual(asPower, asHr);
  assert.ok(asHr > 0 && asPower > 0);
});

test('a session with nothing to go on is still zero — no invented load', () => {
  assert.strictEqual(resolveActivityTss(shape({ sport: 'bike' }), profile), 0);
});

console.log('and it does not get counted twice');

test('a training mirroring a synced ride collapses into one, keeping the larger TSS', () => {
  const day = new Date('2026-08-20T09:00:00');
  const merged = dedupeActivitiesForLoad([
    { date: day, sport: 'Ride', tss: 95, movingTime: 3600 },
    { date: day, sport: 'bike', tss: 88, movingTime: 3600 },
  ]);
  assert.strictEqual(merged.length, 1, 'should have collapsed to one entry');
  assert.strictEqual(merged[0].tss, 95);
});

test('two genuinely different sessions on one day both survive', () => {
  const merged = dedupeActivitiesForLoad([
    { date: new Date('2026-08-20T07:00:00'), sport: 'bike', tss: 60, movingTime: 3600 },
    { date: new Date('2026-08-20T17:00:00'), sport: 'bike', tss: 40, movingTime: 1800 },
  ]);
  assert.strictEqual(merged.length, 2);
});

test('a swim and a ride on one day are not merged', () => {
  const day = new Date('2026-08-20T09:00:00');
  const merged = dedupeActivitiesForLoad([
    { date: day, sport: 'swim', tss: 50, movingTime: 3600 },
    { date: day, sport: 'bike', tss: 70, movingTime: 3600 },
  ]);
  assert.strictEqual(merged.length, 2);
});

console.log('one session from two services');

// Strava keeps the local wall clock, Garmin the real instant: an hour apart in
// a Czech winter, for the same swim.
const at = (iso) => new Date(iso);
const strava = (o) => mapStravaToLoad({ startDate: at('2026-12-27T09:15:00Z'), sport: 'Swim', ...o }, profile);
const garmin = (o) => mapGarminToLoad({ startDate: at('2026-12-27T08:15:00Z'), sport: 'swimming', ...o }, profile);

test('a swim whose clocks disagree on the rests at the wall is one swim', () => {
  const rows = dedupeActivitiesForLoad([
    garmin({ movingTime: 4320, elapsedTime: 4320, distance: 4625, averageHeartRate: 132 }),
    strava({ movingTime: 3660, elapsedTime: 4900, distance: 4625, averageHeartRate: 132 }),
  ]);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].source, 'strava');
  assert.strictEqual(rows[0].movingTime, 3660);
});

test('a TSS the athlete typed survives a copy that comes out higher', () => {
  const rows = dedupeActivitiesForLoad([
    strava({ movingTime: 5040, distance: 5600, averageHeartRate: 160, manualTss: 41, tssDisplayMode: 'manual' }),
    garmin({ movingTime: 5040, distance: 5600, averageHeartRate: 160 }),
  ]);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].tss, 41);
});

test('heart rate only the other service has is used', () => {
  const bare = strava({ movingTime: 3600, distance: 3000 });
  const withHr = garmin({ movingTime: 3600, distance: 3000, averageHeartRate: 150 });
  const [row] = dedupeActivitiesForLoad([bare, withHr]);
  assert.strictEqual(row.averageHeartRate, 150);
});

test('two alike sessions from one service are two sessions', () => {
  const commute = { sport: 'Ride', movingTime: 1500, distance: 9000 };
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ ...commute, startDate: at('2026-12-22T07:00:00Z') }),
    strava({ ...commute, startDate: at('2026-12-22T17:00:00Z') }),
  ]).length, 2);
});

test('both commutes from both services are still two sessions', () => {
  const s = { sport: 'Ride', movingTime: 1500, distance: 9000 };
  const g = { sport: 'cycling', movingTime: 1510, distance: 9020 };
  assert.strictEqual(dedupeActivitiesForLoad([
    garmin({ ...g, startDate: at('2026-12-22T06:00:00Z') }),
    strava({ ...s, startDate: at('2026-12-22T07:00:00Z') }),
    garmin({ ...g, startDate: at('2026-12-22T16:00:00Z') }),
    strava({ ...s, startDate: at('2026-12-22T17:00:00Z') }),
  ]).length, 2);
});

test('different routes from two services stay apart', () => {
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ sport: 'Run', movingTime: 1800, distance: 5000 }),
    garmin({ sport: 'running', movingTime: 1800, distance: 7000 }),
  ]).length, 2);
});

test('a heart rate far apart keeps them apart', () => {
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ movingTime: 3600, distance: 3000, averageHeartRate: 120 }),
    garmin({ movingTime: 3600, distance: 3000, averageHeartRate: 150 }),
  ]).length, 2);
});

test('an uploaded file joins the ride it is a copy of', () => {
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ sport: 'Ride', movingTime: 3600, distance: 30000 }),
    mapFitToLoad({ timestamp: at('2026-12-27T12:00:00Z'), sport: 'cycling', totalTimerTime: 3620, totalDistance: 30010 }, profile),
  ]).length, 1);
});

test('a training names the ride it was made from, whatever its length says', () => {
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ stravaId: 77, sport: 'Ride', movingTime: 7200, averageHeartRate: 140 }),
    mapTrainingToLoad({ date: at('2026-12-27T09:15:00Z'), sport: 'bike', movingTime: 1800, avgPower: 200, sourceStravaActivityId: '77' }, profile),
  ]).length, 1);
});

test('a ride from two services and the two trainings it left behind are one ride', () => {
  const rows = dedupeActivitiesForLoad([
    mapTrainingToLoad({ date: at('2026-12-15T14:07:00Z'), sport: 'bike' }, profile),
    garmin({ startDate: at('2026-12-15T14:07:00Z'), sport: 'cycling', movingTime: 8400, distance: 100974, averageHeartRate: 137 }),
    strava({ stravaId: 5, startDate: at('2026-12-15T15:07:00Z'), sport: 'VirtualRide', movingTime: 8460, distance: 100970, averageHeartRate: 137, manualTss: 155, tssDisplayMode: 'manual' }),
    mapTrainingToLoad({ date: at('2026-12-15T15:07:00Z'), sport: 'bike', movingTime: 8460, avgPower: 250 }, profile),
  ]).filter((r) => r.tss > 0);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].tss, 155);
});

test('a hike Garmin calls a run is the same hike', () => {
  assert.strictEqual(dedupeActivitiesForLoad([
    strava({ startDate: at('2026-12-20T09:44:00Z'), sport: 'Hike', movingTime: 8100, distance: 9861 }),
    garmin({ startDate: at('2026-12-20T17:44:00Z'), sport: 'running', movingTime: 9840, distance: 9861 }),
  ]).length, 1);
});

test('a Strava "Workout" takes its sport from the watch', () => {
  const [row] = dedupeActivitiesForLoad([
    strava({ sport: 'Workout', movingTime: 3060, averageHeartRate: 124 }),
    garmin({ sport: 'skiing', movingTime: 3060, distance: 12310, averageHeartRate: 125 }),
  ]);
  assert.strictEqual(row.sport, 'skiing');
});

test('Strava heart rate and normalised power are read under the names they are stored by', () => {
  assert.ok(strava({ movingTime: 3600, averageHeartRate: 150 }).tss > 0);
  const flat = strava({ sport: 'Ride', movingTime: 3600, averagePower: 200, tssDisplayMode: 'power' });
  const np = strava({ sport: 'Ride', movingTime: 3600, averagePower: 200, weightedAveragePower: 260, tssDisplayMode: 'power' });
  assert.ok(np.tss > flat.tss, `${np.tss} should beat ${flat.tss}`);
});

console.log('reading the duration Training actually stores');

// `duration` on the Training model is an "H:MM:SS" string, not seconds. Feeding
// that straight to the TSS maths yields NaN, which reads as "no duration" and
// silently drops the session back to zero — the bug wearing a different hat.
[
  [{ movingTime: 3600, duration: '9:99:99' }, 3600, 'movingTime wins over the text'],
  [{ duration: '1:30:00' }, 5400, 'H:MM:SS'],
  [{ duration: '45:00' }, 2700, 'MM:SS'],
  [{ duration: 1800 }, 1800, 'plain seconds'],
  [{ duration: '1800' }, 1800, 'seconds as a string'],
  [{ movingTime: 0, duration: '0:20:00' }, 1200, 'a zero movingTime falls through'],
  [{}, 0, 'nothing to read'],
  [{ duration: 'abc' }, 0, 'junk'],
  [{ duration: 'a:b:c' }, 0, 'junk that looks like a clock'],
  [null, 0, 'no training at all'],
].forEach(([input, want, name]) => {
  test(name, () => assert.strictEqual(trainingDurationSeconds(input), want));
});

test('an "H:MM:SS" training still earns a TSS end to end', () => {
  const row = mapTrainingToLoad(
    { date: new Date('2026-08-20'), sport: 'bike', duration: '1:00:00', avgPower: 300 },
    profile,
  );
  assert.ok(row.tss > 0, `expected a positive TSS, got ${row.tss}`);
  assert.strictEqual(row.movingTime, 3600, 'duration must travel for the dedupe to match on length');
});

console.log(`\n${passed} passed`);
