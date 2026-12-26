'use strict';

const assert = require('assert');
const { usedTitlesPipeline, mergeUsedTitles } = require('./usedTitles');

// The same name from two providers is one entry, spelled as it was last.
assert.deepStrictEqual(
  mergeUsedTitles([
    [{ _id: 'bike LT2 5x8min', count: 2, last: new Date('2026-10-01') }, { _id: '  ', count: 9 }],
    [{ _id: 'Bike LT2 5x8min', count: 1, last: new Date('2026-12-01') }, { _id: 'Long ride', count: 4, last: null }],
  ]),
  [
    { title: 'Bike LT2 5x8min', count: 3, last: '2026-12-01T00:00:00.000Z' },
    { title: 'Long ride', count: 4, last: null },
  ],
);
assert.strictEqual(mergeUsedTitles([[{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }]], 2).length, 2);
assert.deepStrictEqual(mergeUsedTitles([]), []);

// Only the athlete's own sessions, and their own name before the provider's.
const [match, project] = usedTitlesPipeline('strava', 'u1', { $in: ['Ride'] });
assert.deepStrictEqual(match, { $match: { userId: 'u1', sport: { $in: ['Ride'] } } });
assert.deepStrictEqual(project.$project.title, { $ifNull: ['$titleManual', { $ifNull: ['$name', null] }] });
assert.deepStrictEqual(usedTitlesPipeline('regular', 'u1')[0], { $match: { athleteId: 'u1' } });

console.log('usedTitles ok');
