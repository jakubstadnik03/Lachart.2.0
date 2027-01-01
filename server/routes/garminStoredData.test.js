/**
 * What a Garmin delivery may not destroy: the night, when a nap follows it, and
 * the athlete's own edits, when an old workout is sent again.
 */
'use strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const assert = require('assert');
const { mapGarminSleep, isNapBeside, keepStoredGarminEdits } = require('./integrationsRoutes');
const { thinStreams } = require('../utils/thinStreams');
const { testEntryError } = require('../utils/testEntryLimits');

const H = 3600;
const MIDNIGHT = 1798750800;
const sleep = (startHour, hours) => mapGarminSleep({
  startTimeInSeconds: MIDNIGHT + startHour * H,
  durationInSeconds: hours * H,
  deepSleepDurationInSeconds: hours * H,
});

const night = sleep(-1, 8);
assert.strictEqual(night.sleepMinutes, 480);
assert.ok(isNapBeside(night, sleep(14, 0.5)), 'an afternoon nap leaves the night alone');
assert.ok(!isNapBeside(night, sleep(0, 6)), 'a shorter revision of the same night replaces it');
assert.ok(!isNapBeside(sleep(14, 0.5), night), 'the night replaces a nap that arrived first');
assert.ok(!isNapBeside(null, night), 'the first sleep of the day is stored');
// Rows from before sleepStart existed: the hypnogram says when, or nothing does.
const old = { sleepMinutes: 480, sleepSegments: [{ start: night.sleepStart, end: night.sleepEnd }] };
assert.ok(isNapBeside(old, sleep(14, 0.5)));
assert.ok(!isNapBeside(old, sleep(0, 3)));
assert.ok(isNapBeside({ sleepMinutes: 480 }, sleep(14, 0.5)));
assert.ok(!isNapBeside({ sleepMinutes: 480 }, sleep(0, 6)));

const delivered = () => ({ name: 'Run', movingTime: 100, laps: [{ lapNumber: 1 }], averagePower: 200 });
assert.deepStrictEqual(
  keepStoredGarminEdits(delivered(), { laps: [{ lapNumber: 1, lactate: 2.4 }], movingTime: 90 }),
  { name: 'Run', averagePower: 200 },
  'typed lactate and duration stay, a missing average is filled in',
);
assert.deepStrictEqual(keepStoredGarminEdits(delivered(), { laps: [] }), delivered(), 'the first details record is stored whole');
assert.deepStrictEqual(keepStoredGarminEdits(delivered(), null), delivered());

const n = 1200;
const trace = {
  time: Array.from({ length: n }, (_, i) => i),
  watts: Array.from({ length: n }, (_, i) => (i % 10 < 5 ? 100 : 300)),
  heartrate: Array.from({ length: n }, () => null),
  distance: Array.from({ length: n }, (_, i) => i * 10),
  latlng: Array.from({ length: n }, (_, i) => [50 + i / 1e5, 14]),
};
const thin = thinStreams(trace);
assert.strictEqual(thin.time.length, 240);
assert.ok(Object.values(thin).every((c) => c.length === 240), 'channels stay aligned');
assert.strictEqual(thin.watts.reduce((a, b) => a + b) / 240, 200, 'the average survives');
assert.strictEqual(thin.heartrate[0], null, 'a missing reading is not zero');
assert.deepStrictEqual([thin.time[1], thin.distance[1], thin.latlng[1]], [5, 50, [50.00005, 14]]);

const test = (lactate, date = '2026-12-01') => ({ date, results: [{ lactate: 1 }, { lactate }] });
assert.strictEqual(testEntryError(test(18.6)), null);
assert.match(testEntryError(test(186)), /stage 2/);
assert.match(testEntryError(test(4, '2626-04-24')), /date/);
assert.strictEqual(testEntryError({}), null);

console.log('garminStoredData: naps, edits, thinned traces and entry limits ok');
process.exit(0);
