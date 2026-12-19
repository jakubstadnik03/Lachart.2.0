import { buildDailyEnergy, estimateBasalKcal, dayFraction, sessionKcal, sessionEnergy } from './dailyEnergy';

const NOW = new Date(2026, 11, 19, 12, 0, 0); // 19 Dec 2026, noon local
const PROFILE = { weight: 70, height: 180, dateOfBirth: '1996-01-01', gender: 'male' };

describe('estimateBasalKcal', () => {
  it('uses Mifflin-St Jeor on weight, height, age and sex', () => {
    // 10·70 + 6.25·180 − 5·30 + 5 = 1680
    expect(estimateBasalKcal(PROFILE, NOW)).toBe(1680);
    expect(estimateBasalKcal({ ...PROFILE, gender: 'female' }, NOW)).toBe(1514);
  });

  it('needs a weight, and only a weight', () => {
    expect(estimateBasalKcal({ height: 180 }, NOW)).toBeNull();
    expect(estimateBasalKcal({ weight: 70 }, NOW)).toBeGreaterThan(1500);
  });
});

describe('dayFraction', () => {
  it('is whole for past days, part of today, none for the future', () => {
    expect(dayFraction('2026-12-18', NOW)).toBe(1);
    expect(dayFraction('2026-12-19', NOW)).toBeCloseTo(0.5, 2);
    expect(dayFraction('2026-12-20', NOW)).toBe(0);
  });
});

describe('buildDailyEnergy', () => {
  it('takes basal and active straight from the watch', () => {
    const e = buildDailyEnergy({
      dayKey: '2026-12-18', wellness: { basalKcal: 1790, activeKcal: 1250 },
      activities: [{ calories: 800 }], profile: PROFILE, now: NOW,
    });
    expect(e).toMatchObject({ total: 3040, basal: 1790, active: 1250, training: 800, everyday: 450, estimated: false, partial: false });
  });

  it('never shows less active energy than the logged training', () => {
    const e = buildDailyEnergy({
      dayKey: '2026-12-18', wellness: { basalKcal: 1790, activeKcal: 300 },
      activities: [{ calories: 1100 }], profile: PROFILE, now: NOW,
    });
    expect(e.active).toBe(1100);
    expect(e.everyday).toBe(0);
  });

  it('estimates a day without a watch from the profile and the sessions', () => {
    const e = buildDailyEnergy({ dayKey: '2026-12-18', activities: [{ calories: 600 }], profile: PROFILE, now: NOW });
    expect(e.basal).toBe(1680);
    expect(e.active).toBe(600 + 336);
    expect(e.estimated).toBe(true);
  });

  it('counts only the hours gone for an estimated today', () => {
    const e = buildDailyEnergy({ dayKey: '2026-12-19', profile: PROFILE, now: NOW });
    expect(e.basal).toBe(840);
    expect(e.partial).toBe(true);
  });

  it('gives nothing for a future day or with nothing to go on', () => {
    expect(buildDailyEnergy({ dayKey: '2026-12-20', profile: PROFILE, now: NOW })).toBeNull();
    expect(buildDailyEnergy({ dayKey: '2026-12-18', now: NOW })).toBeNull();
  });
});

describe('sessionKcal', () => {
  it('does not trust a recorded figure far below the effort', () => {
    // Strava: 142 kcal for 47 min / 10 km of running
    expect(sessionKcal({ sport: 'Run', calories: 142, movingTime: 2826, distance: 10000 }, 83)).toBe(830);
  });

  it('uses what the watch recorded over a bad stored figure', () => {
    // Stored 142 (kJ ÷ 4.184 slip), Strava detail says 692.
    expect(sessionEnergy({ sport: 'Run', calories: 142, deviceCalories: 692, movingTime: 2826, distance: 10000 }, 83))
      .toEqual({ kcal: 692, basis: 'device' });
    expect(sessionEnergy({ sport: 'Swim', deviceCalories: 917, movingTime: 3908 }, 83)).toEqual({ kcal: 917, basis: 'device' });
  });

  it('keeps a typed-in figure that is in the watch\'s range', () => {
    expect(sessionEnergy({ sport: 'Swim', calories: 850, deviceCalories: 917, movingTime: 3908 }, 83)).toEqual({ kcal: 850, basis: 'recorded' });
  });

  it('trusts recorded calories first', () => {
    expect(sessionKcal({ calories: 640, averagePower: 300, movingTime: 3600 })).toBe(640);
  });

  it('turns cycling work into kcal one to one', () => {
    expect(sessionKcal({ sport: 'Ride', averagePower: 250, movingTime: 3600 })).toBe(900);
    expect(sessionKcal({ sport: 'Ride', kilojoules: 1500 })).toBe(1500);
  });

  it('does not read running power as pedalling work', () => {
    expect(sessionKcal({ sport: 'Run', averagePower: 210, movingTime: 2826, distance: 10000 }, 83)).toBe(830);
  });

  it('falls back to MET × weight × time for the sport', () => {
    expect(sessionKcal({ sport: 'Swim', movingTime: 3600 }, 70)).toBe(581);
    expect(sessionKcal({ sport: 'Run', movingTime: 1800 }, 70)).toBe(343);
    expect(sessionKcal({ sport: 'Run', movingTime: 1800, distance: 6000 }, 70)).toBe(420);
  });
});
