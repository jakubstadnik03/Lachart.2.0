/**
 * A warm-up in five steps came out for Zwift as five separate ramps, each
 * starting again from half power — a saw instead of stairs.
 */

'use strict';

const assert = require('assert');
const { buildZwo } = require('./workoutExporters');

const ctx = { ftp: 400, lt1Power: 332, lt2Power: 384 };
const st = (stepType, value) => ({ stepType, durationSeconds: 300, powerTarget: { type: 'watts', value } });
const lines = (steps) => buildZwo({ title: 't', sport: 'bike', steps }, ctx).match(/<(Warmup|SteadyState|Cooldown)[^>]*>/g);

// Steps climb by their own watts and hold them.
assert.deepStrictEqual(lines([st('warmup', 120), st('warmup', 160), st('warmup', 200), st('work', 380)]), [
  '<SteadyState Duration="300" Power="0.30"/>',
  '<SteadyState Duration="300" Power="0.40"/>',
  '<SteadyState Duration="300" Power="0.50"/>',
  '<SteadyState Duration="300" Power="0.95"/>',
]);
assert.ok(lines([st('work', 380), st('cooldown', 200), st('cooldown', 120)]).every((l) => l.startsWith('<SteadyState')));

// A warm-up or cool-down that is one step is still a ramp.
const single = lines([st('warmup', 200), st('work', 380), st('cooldown', 200)]);
assert.ok(single[0].startsWith('<Warmup') && single[2].startsWith('<Cooldown'));

console.log('steppedWarmupZwo: all passed');
