import { lapsToTemplateSteps, suggestDifficulty, templateSportOf } from './lapsToTemplateSteps';
import { expandSteps } from '../components/WorkoutPlanner/WorkoutBuilder';

let n = 0;
const nextId = () => `id${(n += 1)}`;
beforeEach(() => { n = 0; });

const ride = (sec, watts) => ({ elapsed_time: sec, average_watts: watts, distance: sec * 9 });
const run = (sec, metres) => ({ elapsed_time: sec, distance: metres });

describe('lapsToTemplateSteps', () => {
  test('a bike interval session becomes warm-up, one repeat block and cool-down', () => {
    const laps = [
      ride(900, 170),
      ...[0, 1, 2, 3, 4].flatMap((i) => [ride(478 + i, 318 + i), ride(178 + i, 140)]),
      ride(600, 150),
    ];
    const steps = lapsToTemplateSteps(laps, { sport: 'Ride', nextId });

    expect(steps.map((s) => s.stepType)).toEqual(['warmup', 'work', 'recovery', 'cooldown']);
    const [wu, w, r, cd] = steps;
    expect(wu).toMatchObject({ durationSeconds: 900, powerTarget: { type: 'watts', value: 170 } });
    expect(w).toMatchObject({ isGroupHeader: true, groupRepeat: 5, durationSeconds: 480, powerTarget: { type: 'watts', value: 320 } });
    expect(r).toMatchObject({ groupId: w.groupId, durationSeconds: 180, powerTarget: { type: 'watts', value: 140 } });
    expect(r.isGroupHeader).toBeUndefined();
    expect(cd.durationSeconds).toBe(600);
    expect(new Set(steps.map((s) => s.clientId)).size).toBe(steps.length);
  });

  test('the last rep without its own recovery lap still belongs to the set', () => {
    // 23 × (40 s on, 20 s off) with the cool-down straight after rep 23.
    const laps = [
      ride(600, 160),
      ...Array.from({ length: 22 }, () => [ride(40, 420), ride(20, 120)]).flat(),
      ride(40, 420),
      ride(600, 150),
    ];
    const steps = lapsToTemplateSteps(laps, { sport: 'bike', nextId });
    const header = steps.find((s) => s.isGroupHeader);
    expect(header.groupRepeat).toBe(23);
    expect(steps.map((s) => s.stepType)).toEqual(['warmup', 'work', 'recovery', 'cooldown']);
    // The plan is as long as the ride, give or take the extra 20 s recovery.
    const planned = expandSteps(steps).reduce((a, s) => a + s.durationSeconds, 0);
    const ridden = laps.reduce((a, l) => a + l.elapsed_time, 0);
    expect(Math.abs(planned - ridden)).toBeLessThanOrEqual(20);
  });

  test('run reps set in distance come back as distance steps with a pace', () => {
    const laps = [
      run(900, 2500),
      ...[0, 1, 2, 3, 4, 5].flatMap((i) => [run(212 + i * 3, 998 + i), run(90, 200)]),
      run(600, 1600),
    ];
    const steps = lapsToTemplateSteps(laps, { sport: 'Run', nextId });
    const work = steps.find((s) => s.stepType === 'work');
    expect(work).toMatchObject({
      durationType: 'distance',
      distanceMeters: 1000,
      groupRepeat: 6,
      powerTarget: { type: 'pace' },
    });
    // ~3:40/km, rounded to 5 s.
    expect(work.powerTarget.value % 5).toBe(0);
    expect(work.powerTarget.value).toBeGreaterThanOrEqual(210);
    expect(work.powerTarget.value).toBeLessThanOrEqual(225);
    const rec = steps.find((s) => s.stepType === 'recovery');
    expect(rec.durationType).toBeUndefined();
    expect(rec.durationSeconds).toBe(90);
  });

  test('a steady run with auto-laps is one block, not ten kilometres', () => {
    const laps = Array.from({ length: 10 }, (_, i) => run(300 + (i % 2) * 4, 1000));
    const steps = lapsToTemplateSteps(laps, { sport: 'run', nextId });
    expect(steps.length).toBeLessThanOrEqual(3);
    expect(steps.some((s) => s.isGroupHeader)).toBe(false);
    const total = steps.reduce((a, s) => a + s.durationSeconds, 0);
    expect(Math.abs(total - 3020)).toBeLessThanOrEqual(60);
  });

  test('a swim set keeps the pool distances and leaves wall rest open', () => {
    const laps = [
      run(360, 300),
      ...[0, 1, 2, 3, 4, 5].flatMap((i) => [run(88 + i, 97 + (i % 3)), { elapsed_time: 20, distance: 0 }]),
      run(300, 200),
    ];
    const steps = lapsToTemplateSteps(laps, { sport: 'swim', nextId });
    const work = steps.find((s) => s.stepType === 'work');
    expect(work).toMatchObject({ durationType: 'distance', distanceMeters: 100, groupRepeat: 6 });
    const rest = steps.find((s) => s.stepType === 'recovery');
    expect(rest).toMatchObject({ durationSeconds: 20, powerTarget: { type: 'open' } });
    expect(steps[0]).toMatchObject({ stepType: 'warmup', durationType: 'distance', distanceMeters: 300 });
  });

  test('nothing usable gives no steps', () => {
    expect(lapsToTemplateSteps([], { sport: 'bike' })).toEqual([]);
    expect(lapsToTemplateSteps(null)).toEqual([]);
    expect(lapsToTemplateSteps([{ elapsed_time: 2 }], { sport: 'bike' })).toEqual([]);
  });

  test('every step is valid for the template model', () => {
    const laps = [ride(900, 0), ride(300, 250), ride(300, 0)];
    lapsToTemplateSteps(laps, { sport: 'bike', nextId }).forEach((s) => {
      expect(s.durationSeconds).toBeGreaterThanOrEqual(1);
      expect(['warmup', 'work', 'recovery', 'cooldown', 'rest']).toContain(s.stepType);
      expect(s.powerTarget.type).toBeTruthy();
    });
  });
});

describe('helpers', () => {
  test('templateSportOf maps activity sports onto the template enum', () => {
    expect(templateSportOf('VirtualRide')).toBe('bike');
    expect(templateSportOf('TrailRun')).toBe('run');
    expect(templateSportOf('Swim')).toBe('swim');
    expect(templateSportOf('')).toBe('bike');
  });

  test('suggestDifficulty reads the category', () => {
    expect(suggestDifficulty('vo2max')).toBe('hard');
    expect(suggestDifficulty('lt2')).toBe('moderate');
    expect(suggestDifficulty('zone2')).toBe('easy');
    expect(suggestDifficulty(null)).toBe('moderate');
  });
});
