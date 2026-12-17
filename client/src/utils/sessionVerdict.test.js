import {
  buildSessionVerdict, durationScore, intensityScore, pickRecentSession, splitFromZones, formatMinutes, bandFor,
} from './sessionVerdict';

const NOW = new Date(2026, 11, 17, 18, 0);

describe('parts', () => {
  test('duration: 90–115 % is full marks, short costs more than long', () => {
    expect(durationScore(3600, 3600)).toBe(100);
    expect(durationScore(3300, 3600)).toBe(100);
    expect(durationScore(1800, 3600)).toBe(20);
    expect(durationScore(7200, 3600)).toBe(60);
    expect(durationScore(0, 3600)).toBeNull();
  });

  test('easy plans want time below LT1, hard ones time above it', () => {
    expect(intensityScore({ below: 3420, between: 180, above: 0 }, 'easy')).toBe(100);
    expect(intensityScore({ below: 1800, between: 1800, above: 0 }, 'easy')).toBe(0);
    expect(intensityScore({ below: 3000, between: 300, above: 300 }, 'hard')).toBe(100);
    expect(intensityScore({ below: 3600, between: 0, above: 0 }, 'hard')).toBe(0);
  });

  test('zones 1–2 are below LT1, 3 between, 4–5 above LT2', () => {
    expect(splitFromZones({ z1: 600, z2: 2520, z3: 480, z4: 0, z5: 0 })).toEqual({ below: 3120, between: 480, above: 0 });
    expect(splitFromZones({ z1: 0, z2: 0, z3: 0, z4: 0, z5: 0 })).toBeNull();
  });

  test('bands and minutes', () => {
    expect(bandFor(90)).toBe('onPlan');
    expect(bandFor(70)).toBe('good');
    expect(bandFor(50)).toBe('partial');
    expect(bandFor(10)).toBe('off');
    expect(formatMinutes(3120)).toBe('52 min');
    expect(formatMinutes(4020)).toBe('1 h 07');
  });
});

describe('buildSessionVerdict', () => {
  const ride = { title: 'Easy spin', sport: 'cycling', movingTime: 3600, date: '2026-12-17T08:00:00' };
  const easyPlan = { _id: 'p1', title: 'Endurance', sport: 'bike', plannedDuration: 3600, date: '2026-12-17' };

  test('an easy ride held below LT1 scores high', () => {
    const v = buildSessionVerdict({ activity: ride, plan: easyPlan, zones: { z1: 900, z2: 2400, z3: 300 } });
    expect(v.intent).toBe('easy');
    expect(v.plannedSec).toBe(3600);
    expect(v.split).toEqual({ below: 3300, between: 300, above: 0 });
    expect(v.score).toBeGreaterThanOrEqual(85);
    expect(v.band).toBe('onPlan');
  });

  test('an easy plan ridden hard loses the intensity half', () => {
    const v = buildSessionVerdict({ activity: ride, plan: easyPlan, zones: { z2: 1500, z3: 1500, z4: 600 } });
    expect(v.parts.duration).toBe(100);
    expect(v.parts.intensity).toBe(0);
    expect(v.score).toBe(50);
  });

  test('without zone data it scores the duration alone', () => {
    const v = buildSessionVerdict({ activity: { ...ride, movingTime: 1800 }, plan: easyPlan });
    expect(v.split).toBeNull();
    expect(v.score).toBe(20);
  });

  test('no plan, or a lactate test: breakdown, no score', () => {
    expect(buildSessionVerdict({ activity: ride, zones: { z2: 3600 } }).score).toBeNull();
    const test = buildSessionVerdict({ activity: ride, plan: { ...easyPlan, isLactateTest: true }, zones: { z2: 3600 } });
    expect(test.intent).toBe('test');
    expect(test.score).toBeNull();
  });
});

describe('pickRecentSession', () => {
  test('today first, with the plan it was paired to', () => {
    const acts = [
      { _id: 'a1', title: 'Morning ride', sport: 'cycling', movingTime: 3600, date: '2026-12-17T07:00:00' },
      { _id: 'a0', title: 'Run', sport: 'run', movingTime: 2400, date: '2026-12-16T07:00:00' },
    ];
    const plans = [{ _id: 'p1', sport: 'bike', plannedDuration: 3600, date: '2026-12-17' }];
    const s = pickRecentSession({ activities: acts, plannedWorkouts: plans, now: NOW });
    expect(s.when).toBe('today');
    expect(s.activity._id).toBe('a1');
    expect(s.plan?._id).toBe('p1');
    expect(s.sport).toBe('bike');
  });

  test('falls back to yesterday, and to nothing', () => {
    const acts = [{ _id: 'a0', title: 'Run', sport: 'run', movingTime: 2400, date: '2026-12-16T07:00:00' }];
    expect(pickRecentSession({ activities: acts, now: NOW }).when).toBe('yesterday');
    expect(pickRecentSession({ activities: [], now: NOW })).toBeNull();
  });
});
