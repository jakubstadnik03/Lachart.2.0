/**
 * The promises the race-plan wizard makes, checked over the combinations an
 * athlete can actually enter rather than over one tidy example.
 */
import {
  LEVELS, MAX_PLAN_WEEKS, RACE_LENGTHS, buildRacePlanDraft, defaultStart, estimateLevel,
  layOutPhases, placeWeek, planWarnings, weeksToRace,
} from './racePlan';
import { draftToPlannedWorkouts } from './planDraft';
import { attachStepsToPlannedWorkouts, stepsTotalSeconds } from './planSessionSteps';

const START = '2027-01-04'; // a Monday
const addDays = (key, n) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hoursOf = (w) => w.sessions.reduce((s, x) => s + x.plannedDuration, 0) / 3600;
const RUN = [{ sport: 'run', share: 100, sessions: 5 }];
const TRI = [
  { sport: 'bike', share: 50, sessions: 3 },
  { sport: 'run', share: 30, sessions: 3 },
  { sport: 'swim', share: 20, sessions: 2 },
];
const build = (over = {}) => buildRacePlanDraft({
  startDate: START, raceDate: addDays(START, 7 * 15 + 6), raceName: 'Half', raceSport: 'run',
  level: 'intermediate', minHours: 4, maxHours: 7, currentHours: 4.5, sports: RUN, restDays: [0], longDay: 6,
  ...over,
});

describe('estimateLevel', () => {
  const profile = (hours, tss, weeks = 12) => ({ weeksTrained: weeks, weeksAnalysed: 12, perWeek: { hours, tss } });

  it('reads the level from hours and load together', () => {
    expect(estimateLevel(profile(2, 90), 13).level).toBe('beginner');
    expect(estimateLevel(profile(5, 260), 38).level).toBe('intermediate');
    expect(estimateLevel(profile(9, 480), 68).level).toBe('advanced');
    expect(estimateLevel(profile(16, 800), 115).level).toBe('elite');
  });

  it('takes the easier reading when hours and load disagree', () => {
    expect(estimateLevel(profile(9, 480), 40).level).toBe('intermediate');
  });

  it('uses weekly TSS when there is no fitness series, and hours when there is no TSS', () => {
    expect(estimateLevel(profile(9, 480)).level).toBe('advanced');
    expect(estimateLevel(profile(9, 0)).level).toBe('advanced');
  });

  it('does not call two big weeks a habit', () => {
    const e = estimateLevel(profile(15, 800, 2), 90);
    expect(e.confident).toBe(false);
    expect(['beginner', 'intermediate']).toContain(e.level);
  });

  it('says nothing without training', () => {
    expect(estimateLevel(null, 50)).toBeNull();
  });
});

describe('the weeks', () => {
  it('ends in race week, with a taper before it and the base first', () => {
    const p = layOutPhases(16, 'intermediate');
    expect(p).toHaveLength(16);
    expect(p[15]).toBe('race');
    expect(p[14]).toBe('taper');
    expect(p[13]).toBe('peak');
    expect(p[0]).toBe('base');
    for (let n = 1; n <= MAX_PLAN_WEEKS; n += 1) LEVELS.forEach((l) => expect(layOutPhases(n, l)).toHaveLength(n));
  });

  it('counts the race week in', () => {
    expect(weeksToRace(START, START)).toBe(1);
    expect(weeksToRace(START, addDays(START, 6))).toBe(1);
    expect(weeksToRace(START, addDays(START, 7))).toBe(2);
  });

  it('starts on a Monday, today included', () => {
    expect(defaultStart(new Date(2027, 0, 4, 22))).toBe('2027-01-04');
    expect(defaultStart(new Date(2027, 0, 5, 1))).toBe('2027-01-11');
    expect(defaultStart(new Date(2027, 0, 10))).toBe('2027-01-11');
  });
});

describe('placeWeek', () => {
  it('keeps hard days apart and the long one where it was asked for', () => {
    const s = (key, extra) => ({ sport: 'run', key, hard: false, isLong: false, ...extra });
    const w = placeWeek([
      s('threshold', { hard: true }), s('tempo', { hard: true }), s('long', { isLong: true, main: true }), s('easy'), s('easy'),
    ], { days: [1, 2, 3, 4, 5, 6], longDay: 6 });
    const hard = w.filter((x) => x.hard).map((x) => x.dayOffset);
    expect(Math.abs(hard[0] - hard[1])).toBeGreaterThan(1);
    expect(w.find((x) => x.isLong).dayOffset).toBe(6);
    expect(new Set(w.map((x) => x.dayOffset)).size).toBe(5);
  });
});

describe('every plan an athlete can ask for', () => {
  const cases = [];
  LEVELS.forEach((level) => RACE_LENGTHS.forEach((raceLength) => [3, 6, 11, 24, 40].forEach((weeks) => {
    [[RUN, 'run'], [TRI, 'triathlon'], [TRI, 'run'], [[{ sport: 'bike', share: 100, sessions: 4 }], 'bike']].forEach(([sports, raceSport]) => {
      [[3, 5, 3], [6, 12, 5], [10, 16, 0]].forEach(([minHours, maxHours, currentHours]) => {
        [[[0], 6], [[0, 4], 5], [[0, 2, 4, 6], 5]].forEach(([restDays, longDay]) => {
          [0, 3, 6].forEach((raceDow) => cases.push({
            level, raceLength, raceSport, sports, minHours, maxHours, currentHours, restDays, longDay,
            raceDate: addDays(START, 7 * (weeks - 1) + raceDow),
          }));
        });
      });
    });
  })));

  it(`holds over ${cases.length} combinations`, () => {
    const broken = [];
    const check = (ok, what, c, w) => { if (!ok && broken.length < 10) broken.push({ what, ...c, week: w?.index }); };
    cases.forEach((c) => {
      const d = build(c);
      const rows = draftToPlannedWorkouts(d);
      check(rows.every((r) => r.date >= START && r.date < c.raceDate), 'outside start…race', c);
      check(rows.every((r) => Number.isFinite(r.targetTss) && r.targetTss > 0 && r.plannedDuration >= 1100), 'empty session', c);
      d.weeks.forEach((w) => {
        const hours = hoursOf(w);
        check(hours <= c.maxHours * 1.08 + 0.25, `over max: ${hours}`, c, w);
        check(w.sessions.every((s) => !c.restDays.includes(s.dayOffset)), 'on a rest day', c, w);
        check(w.sessions.filter((s) => s.hard).length <= 3, 'too many hard', c, w);
        if (w.isRecovery) check(w.sessions.every((s) => !s.hard || s.key === 'test'), 'hard recovery week', c, w);
        const hardDays = w.sessions.filter((s) => s.hard).map((s) => s.dayOffset);
        check(new Set(hardDays).size === hardDays.length, 'two hard on one day', c, w);
      });
      // Volume comes down before the race.
      const loadWeeks = d.weeks.filter((w) => !w.isRecovery && w.phase !== 'taper').map(hoursOf);
      if (d.weeks.length >= 6) check(hoursOf(d.weeks[d.weeks.length - 1]) < Math.max(...loadWeeks) * 0.7, 'no taper', c);
    });
    expect(broken).toEqual([]);
  });
});

describe('the plan', () => {
  it('starts where the athlete is and climbs no faster than asked, up to the maximum', () => {
    const d = build({ ramp: 0.08, level: 'advanced', sports: [{ sport: 'run', share: 100, sessions: 6 }], maxHours: 6 });
    const load = d.weeks.filter((w) => !w.isRecovery && ['base', 'build'].includes(w.phase)).map(hoursOf);
    expect(load[0]).toBeCloseTo(4.5, 0);
    expect(Math.max(...load)).toBeLessThanOrEqual(6.3);
    expect(Math.max(...load)).toBeGreaterThan(5.4);
  });

  it('gives a stronger athlete more hard work', () => {
    const tssHard = (level) => build({ level, tests: false }).weeks.flatMap((w) => w.sessions).filter((s) => s.hard).reduce((n, s) => n + s.targetTss, 0);
    expect(tssHard('beginner')).toBeLessThan(tssHard('intermediate'));
    expect(tssHard('intermediate')).toBeLessThan(tssHard('advanced'));
  });

  it('suggests a test at the start when the last one is old, and never close to the race', () => {
    const testsIn = (d) => d.weeks.filter((w) => w.sessions.some((s) => s.key === 'test')).map((w) => w.index);
    expect(testsIn(build({ lastTestDate: null }))[0]).toBe(0);
    expect(testsIn(build({ lastTestDate: addDays(START, -7) }))[0]).toBeGreaterThan(1);
    expect(testsIn(build({ tests: false }))).toEqual([]);
    testsIn(build()).forEach((i) => expect(i).toBeLessThan(13));
  });

  it('leaves the day of a B race free and nothing hard the day before', () => {
    const b = addDays(START, 7 * 8 + 5);
    const week = build({ otherRaces: [{ date: b, priority: 'B' }] }).weeks[8];
    expect(week.sessions.some((s) => s.dayOffset === 5)).toBe(false);
    expect(week.sessions.some((s) => s.dayOffset === 4 && (s.hard || s.isLong))).toBe(false);
  });

  it('commits sessions whose steps last exactly as long as planned', () => {
    const rows = attachStepsToPlannedWorkouts(draftToPlannedWorkouts(build({ sports: TRI, raceSport: 'triathlon', maxHours: 9 })));
    rows.forEach((r) => {
      ['racePlan', 'key', 'level', 'step'].forEach((k) => expect(r).not.toHaveProperty(k));
    });
    const tests = rows.filter((r) => r.sport === 'lactate');
    const rest = rows.filter((r) => r.sport !== 'lactate');
    expect(tests.length).toBeGreaterThan(0);
    expect(tests.every((r) => r.isLactateTest)).toBe(true);
    expect(rest.filter((r) => Math.abs(stepsTotalSeconds(r.steps) - r.plannedDuration) > 120)).toEqual([]);
  });

  it('refuses a race in the past and a week with no days', () => {
    expect(build({ raceDate: addDays(START, -1) })).toBeNull();
    expect(build({ restDays: [0, 1, 2, 3, 4, 5, 6] })).toBeNull();
    expect(build({ sports: [] })).toBeNull();
  });

  it('warns when the hours asked for do not match the athlete or the sessions', () => {
    const codes = (o) => planWarnings(build(o), o).map((w) => w.code);
    expect(codes({ minHours: 8, maxHours: 10, currentHours: 3 })).toContain('startsHigh');
    expect(codes({ minHours: 12, maxHours: 14, currentHours: 12, sports: [{ sport: 'run', share: 100, sessions: 3 }] })).toContain('needsSessions');
  });
});

test('nothing else is put on the day of a lactate test while another day is free', () => {
  const draft = buildRacePlanDraft({
    startDate: '2026-12-28', raceDate: '2027-04-03', raceSport: 'run', level: 'intermediate',
    minHours: 6, maxHours: 9, currentHours: 7, restDays: [0], longDay: 5, lastTestDate: null,
    sports: [{ sport: 'run', share: 45, sessions: 3 }, { sport: 'bike', share: 55, sessions: 3 }],
  });
  const tests = draft.weeks.flatMap((w) => w.sessions.filter((s) => s.key === 'test').map((s) => [w, s]));
  expect(tests.length).toBeGreaterThan(0);
  tests.forEach(([w, s]) => expect(w.sessions.filter((x) => x.dayOffset === s.dayOffset)).toHaveLength(1));
});
