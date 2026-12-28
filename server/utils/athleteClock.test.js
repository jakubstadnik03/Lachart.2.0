/**
 * The day a session belongs to is the athlete's day, not the server's.
 *
 *   node server/utils/athleteClock.test.js
 */
'use strict';

process.env.TZ = 'UTC'; // what production runs in

const assert = require('assert');
const { zoneOffsetMinutes, toWallClock, garminOffsetMinutes, athleteNow } = require('./athleteClock');
const { mapGarminToLoad, mapStravaToLoad, mapAppleHealthToLoad, mapTrainingToLoad } = require('./trainingLoadRows');
const { dedupeActivitiesForLoad, localDateKey } = require('./activityTss');

const at = (iso) => new Date(iso);
const garmin = (startDate, offsetHours, extra = {}) => ({
  startDate: at(startDate), sport: 'running', movingTime: 1800, distance: 5000,
  raw: { startTimeOffsetInSeconds: offsetHours * 3600 }, ...extra,
});

// Zones, with and without summer time.
assert.strictEqual(zoneOffsetMinutes('Europe/Prague', at('2026-12-28T12:00:00Z')), 60);
assert.strictEqual(zoneOffsetMinutes('Europe/Prague', at('2026-07-01T12:00:00Z')), 120);
assert.strictEqual(zoneOffsetMinutes('Asia/Kolkata', at('2026-07-01T23:59:30Z')), 330);
assert.strictEqual(zoneOffsetMinutes('Not/AZone'), null);
assert.strictEqual(zoneOffsetMinutes(null), null);
assert.strictEqual(toWallClock(at('2026-12-28T12:00:00Z'), null).toISOString(), '2026-12-28T12:00:00.000Z');

// A missing offset is not an offset of zero, and nonsense is not one either.
assert.strictEqual(garminOffsetMinutes({}), null);
assert.strictEqual(garminOffsetMinutes({ raw: { startTimeOffsetInSeconds: null } }), null);
assert.strictEqual(garminOffsetMinutes({ raw: { startTimeOffsetInSeconds: 999999 } }), null);
assert.strictEqual(garminOffsetMinutes({ raw: { startTimeOffsetInSeconds: 0 } }), 0);

// An evening run in Denver, one in the morning of the next day in UTC.
const evening = mapGarminToLoad(garmin('2026-12-08T01:02:00Z', -7), {});
assert.strictEqual(localDateKey(evening.date), '2026-12-07');
// The watch's own offset beats the address of the last login.
assert.strictEqual(localDateKey(mapGarminToLoad(garmin('2026-12-08T01:02:00Z', -7), { timeZone: 'Europe/Prague' }).date), '2026-12-07');
// Without one the account's zone decides; without either, UTC as before.
const apple = { startDate: at('2026-12-08T01:02:00Z'), sport: 'running', durationSeconds: 1800 };
assert.strictEqual(localDateKey(mapAppleHealthToLoad(apple, { timeZone: 'America/Denver' }).date), '2026-12-07');
assert.strictEqual(localDateKey(mapAppleHealthToLoad(apple, {}).date), '2026-12-08');

// Moving the day must not break the pairing, which compares the instants.
const strava = mapStravaToLoad({ startDate: at('2026-12-07T18:02:00Z'), sport: 'Run', movingTime: 1800, distance: 5000 }, {});
assert.strictEqual(dedupeActivitiesForLoad([strava, evening]).length, 1);
// A training made from the watch carries the instant, dated a day later here.
const training = mapTrainingToLoad({ date: at('2026-12-08T01:02:00Z'), sport: 'run', movingTime: 1800 }, {});
const merged = dedupeActivitiesForLoad([evening, training]);
assert.strictEqual(merged.length, 1);
assert.strictEqual(localDateKey(merged[0].date), '2026-12-07');

// The athlete's today.
const now = at('2026-12-28T02:00:00Z');
const today = (o) => localDateKey(athleteNow({ now, ...o }));
assert.strictEqual(today({}), '2026-12-28');
assert.strictEqual(today({ timeZone: 'America/Denver' }), '2026-12-27');
assert.strictEqual(today({ timeZone: 'Europe/Prague', garmin: [garmin('2026-12-27T01:00:00Z', -7)] }), '2026-12-27');
// A watch last worn in the summer says nothing about now.
assert.strictEqual(today({ timeZone: 'Europe/Prague', garmin: [garmin('2026-07-01T01:00:00Z', -7)] }), '2026-12-28');

console.log('athleteClock.test.js passed');
