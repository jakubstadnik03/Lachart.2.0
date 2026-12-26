import { buildRampSteps } from './WorkoutBuilder';

/**
 * A progressive ramp is four numbers — start, end, how many steps, how long
 * each — but it used to be stored as N independent steps with the watts baked
 * in and no memory of where they came from. Changing "start at Z1" or "make it
 * six" meant editing every step and redoing the interpolation by hand.
 */
const ctx = { ftp: 300, lt1Power: 220, lt2Power: 300 };

const spec = (extra = {}) => ({
  rampType: 'warmup',
  count: 4,
  durationSeconds: 180,
  from: { type: 'watts', value: 100 },
  to: { type: 'watts', value: 250 },
  ...extra,
});

const watts = (steps) => steps.map((s) => s.powerTarget.value);

describe('buildRampSteps', () => {
  it('spreads the watts evenly from start to end, endpoints included', () => {
    expect(watts(buildRampSteps(spec(), ctx))).toEqual([100, 150, 200, 250]);
  });

  it('runs the same line backwards for a cool-down', () => {
    expect(watts(buildRampSteps(spec({ rampType: 'cooldown' }), ctx))).toEqual([250, 200, 150, 100]);
  });

  it('re-interpolates when the step count changes, rather than repeating', () => {
    expect(watts(buildRampSteps(spec({ count: 6 }), ctx))).toEqual([100, 130, 160, 190, 220, 250]);
  });

  it('resolves zones and thresholds, not just raw watts', () => {
    const s = buildRampSteps(spec({ from: { type: 'zone', value: 1 }, to: { type: 'lt2' } }), ctx);
    expect(s[0].powerTarget.value).toBeLessThan(s[3].powerTarget.value);
    expect(s[3].powerTarget.value).toBe(300);   // lt2Power
  });

  it('carries the step type through, so the chart colours it right', () => {
    expect(buildRampSteps(spec({ rampType: 'cooldown' }), ctx).every((s) => s.stepType === 'cooldown')).toBe(true);
  });

  it('gives every step the same duration', () => {
    expect(buildRampSteps(spec({ durationSeconds: 240 }), ctx).every((s) => s.durationSeconds === 240)).toBe(true);
  });

  it('clamps a silly step count instead of producing a silly ramp', () => {
    expect(buildRampSteps(spec({ count: 1 }), ctx)).toHaveLength(2);
    expect(buildRampSteps(spec({ count: 99 }), ctx)).toHaveLength(12);
  });

  it('produces nothing without a duration or endpoints', () => {
    expect(buildRampSteps(spec({ durationSeconds: 0 }), ctx)).toEqual([]);
    expect(buildRampSteps({ ...spec(), from: null }, ctx)).toEqual([]);
    expect(buildRampSteps(null, ctx)).toEqual([]);
  });
});
