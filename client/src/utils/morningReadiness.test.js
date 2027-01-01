import {
  buildMorningReadiness,
  buildReadinessHistory,
  dropImplausibleRhr,
  formComponent,
  formatThreshold,
  freshWellness,
  hrvComponent,
  pickSport,
  rhrComponent,
  sleepComponent,
} from './morningReadiness';

const NOW = new Date(2026, 11, 17, 7, 30); // 17 Dec 2026, 07:30 local

/** n chronological wellness rows ending today, every one equal to `base`, the last one `today`. */
function rows(n, base, today = base) {
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(NOW);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ date: key, ...(i === 0 ? today : base) });
  }
  return out;
}

const PROFILE = {
  powerZones: {
    cycling: { lt1: 240, lt2: 310 },
    running: { lt1: 300, lt2: 255 },
  },
};

const ride = { sport: 'cycling', date: '2026-12-15T08:00:00' };

describe('components', () => {
  test('HRV and resting HR are scored against the usual', () => {
    expect(hrvComponent(0)).toBe(75);
    expect(hrvComponent(-0.2)).toBe(50);
    expect(hrvComponent(0.3)).toBe(100);
    expect(rhrComponent(0)).toBe(75);
    expect(rhrComponent(0.1)).toBe(50);
  });

  test('sleep: 8 h is full marks, 6 h is half', () => {
    expect(sleepComponent(480)).toBe(100);
    expect(sleepComponent(360)).toBe(55);
    expect(sleepComponent(600)).toBe(100);
  });

  test('Form: fresh is best, deep negative is low, very fresh eases back', () => {
    expect(formComponent(10, 50)).toBe(88);
    expect(formComponent(5, 50)).toBe(75);
    expect(formComponent(-10, 50)).toBe(55);
    expect(formComponent(-40, 50)).toBeLessThan(40);
    expect(formComponent(40, 50)).toBe(80);
  });
});

describe('freshWellness', () => {
  test('ignores a wearable that stopped syncing days ago', () => {
    const old = [{ date: '2026-12-10', hrvMs: 60, restingHeartRate: 48, sleepMinutes: 420 }];
    expect(freshWellness(old, NOW)).toEqual([]);
  });

  test('keeps last night, sorted, at most 28 rows', () => {
    const r = rows(40, { hrvMs: 60 }).reverse();
    const kept = freshWellness(r, NOW);
    expect(kept).toHaveLength(28);
    expect(kept[27].date).toBe('2026-12-17');
  });
});

describe('ceiling in the athlete\'s own numbers', () => {
  test('formats watts and pace', () => {
    expect(formatThreshold('bike', 240.4)).toBe('240 W');
    expect(formatThreshold('run', 275)).toBe('4:35/km');
    expect(formatThreshold('swim', 102)).toBe('1:42/100m');
    expect(formatThreshold('run', 300, { imperial: true })).toBe('8:03/mi');
  });

  test('today\'s plan decides the sport, else the last month', () => {
    expect(pickSport({ plannedWorkouts: [{ sport: 'run', date: '2026-12-17' }], activities: [ride], now: NOW })).toBe('run');
    expect(pickSport({ activities: [ride, ride, { sport: 'run', date: '2026-12-14' }], now: NOW })).toBe('bike');
  });
});

describe('buildMorningReadiness', () => {
  test('nothing to say: no load, no wearable', () => {
    expect(buildMorningReadiness({ now: NOW })).toBeNull();
  });

  test('a good night and fresh Form make a ready day with an LT2 ceiling', () => {
    const m = buildMorningReadiness({
      wellness: rows(21, { hrvMs: 60, restingHeartRate: 48, sleepMinutes: 450 }, { hrvMs: 70, restingHeartRate: 46, sleepMinutes: 480 }),
      todayMetrics: { fitness: 60, form: 8 },
      activities: [ride],
      userProfile: PROFILE,
      now: NOW,
    });
    expect(m.band).toBe('ready');
    expect(m.score).toBeGreaterThanOrEqual(75);
    expect(m.hasWearable).toBe(true);
    expect(m.markers.map((x) => x.key)).toEqual(['hrv', 'rhr', 'sleep', 'form']);
    expect(m.ceiling).toEqual({ sport: 'bike', threshold: 'LT2', value: '310 W', band: 'ready' });
  });

  test('never says ready when the recovery model raises a flag', () => {
    const m = buildMorningReadiness({
      // HRV a third down and resting HR 14 % up: the recovery model calls this overreaching.
      wellness: rows(21, { hrvMs: 60, restingHeartRate: 50, sleepMinutes: 480 }, { hrvMs: 40, restingHeartRate: 57, sleepMinutes: 480 }),
      todayMetrics: { fitness: 60, form: 10 },
      activities: [ride],
      userProfile: PROFILE,
      now: NOW,
    });
    expect(m.level).toBe('high');
    expect(m.score).toBeLessThanOrEqual(45);
    expect(m.band).toBe('easy');
    expect(m.ceiling.threshold).toBe('LT1');
    expect(m.ceiling.value).toBe('240 W');
  });

  test('says what each marker scored, and why the score is held down', () => {
    const m = buildMorningReadiness({
      // A good night on deep fatigue: the parts say "ready", the ceiling says otherwise.
      wellness: rows(21, { hrvMs: 87, restingHeartRate: 48, sleepMinutes: 460 }, {
        hrvMs: 98, restingHeartRate: 49, sleepMinutes: 459, sleepScore: 84, sources: { hrvMs: 'garmin' },
      }),
      todayMetrics: { fitness: 149, form: -26 },
      activities: [ride],
      userProfile: PROFILE,
      now: NOW,
    });
    expect(m.score).toBe(69);
    expect(m.rawScore).toBe(76);
    expect(m.cap.limit).toBe(69);
    expect(m.cap.reasons.join(' ')).toContain('-26');
    const mean = m.markers.reduce((a, x) => a + x.points * x.share, 0);
    expect(Math.abs(mean - m.rawScore)).toBeLessThan(1);
    expect(m.markers.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1);
    expect(m.night).toMatchObject({ date: '2026-12-17', sleepScore: 84, sources: { hrvMs: 'garmin' } });
    expect(m.missing).toEqual([]);
  });

  test('a marker the night did not bring is named, and its share goes to the others', () => {
    const m = buildMorningReadiness({
      wellness: rows(21, { hrvMs: 60, restingHeartRate: 48, sleepMinutes: 480 }, { restingHeartRate: 48, sleepMinutes: 480 }),
      todayMetrics: { fitness: 60, form: 0 },
      activities: [ride],
      userProfile: PROFILE,
      now: NOW,
    });
    expect(m.missing).toEqual(['hrv']);
    expect(m.cap).toBeNull();
    expect(m.score).toBe(m.rawScore);
    expect(m.markers.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1);
  });

  test('load only: deep negative Form caps the day without a wearable', () => {
    const m = buildMorningReadiness({
      todayMetrics: { fitness: 60, form: -40 },
      activities: [ride],
      userProfile: PROFILE,
      now: NOW,
    });
    expect(m.hasWearable).toBe(false);
    expect(m.band).toBe('easy');
    expect(m.markers.map((x) => x.key)).toEqual(['form']);
  });

  test('load only: neutral Form is a steady day, as the coach card calls it', () => {
    const m = buildMorningReadiness({ todayMetrics: { fitness: 50, form: 0 }, activities: [ride], userProfile: PROFILE, now: NOW });
    expect(m.band).toBe('steady');
    expect(m.ceiling).toEqual({ sport: 'bike', threshold: 'LT1', value: '240 W', band: 'steady' });
  });

  test('no thresholds: no ceiling, and says so', () => {
    const m = buildMorningReadiness({
      todayMetrics: { fitness: 40, form: 2 },
      activities: [ride],
      userProfile: {},
      now: NOW,
    });
    expect(m.ceiling).toBeNull();
    expect(m.hasZones).toBe(false);
  });
});

describe('dropImplausibleRhr', () => {
  const nights = Array.from({ length: 10 }, (_, i) => ({
    date: `2026-12-${String(7 + i).padStart(2, '0')}`, restingHeartRate: 48, hrvMs: 80, sleepMinutes: 450,
  }));

  it('drops a daytime "resting" HR far above the norm, keeping the rest of the row', () => {
    const rows = [...nights, { date: '2026-12-17', restingHeartRate: 86, hrvMs: 82 }];
    const out = dropImplausibleRhr(rows);
    expect(out).toHaveLength(rows.length);
    expect(out[out.length - 1].restingHeartRate).toBeUndefined();
    expect(out[out.length - 1].hrvMs).toBe(82);
  });

  it('drops the row entirely when RHR was all it had', () => {
    const rows = [...nights, { date: '2026-12-17', restingHeartRate: 86 }];
    expect(dropImplausibleRhr(rows)).toHaveLength(nights.length);
  });

  it('keeps a raised but believable RHR', () => {
    const rows = [...nights, { date: '2026-12-17', restingHeartRate: 56 }];
    expect(dropImplausibleRhr(rows)[rows.length - 1].restingHeartRate).toBe(56);
  });

  it('never shows the bogus value as a marker', () => {
    const now = new Date('2026-12-17T15:00:00');
    const model = buildMorningReadiness({
      wellness: [...nights, { date: '2026-12-17', restingHeartRate: 86, sleepingHeartRate: 55 }],
      now,
    });
    expect(model.markers.find((m) => m.key === 'rhr')?.value).toBe(48);
  });
});

describe('buildReadinessHistory', () => {
  const load = [{ date: '2026-12-15', Fitness: 60, Fatigue: 70, Form: -10 }, { date: '2026-12-16', Fitness: 61, Fatigue: 52, Form: 9 }];

  test('a past day scores as it did on its own morning', () => {
    const wellness = rows(40, { hrvMs: 60, restingHeartRate: 48, sleepMinutes: 450 });
    wellness[wellness.length - 2].hrvMs = 75; // 16 Dec
    wellness[wellness.length - 1].hrvMs = 20; // today must not reach back
    const history = buildReadinessHistory({ wellness, load, activities: [ride], days: 3, now: NOW });
    expect(history.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
    const then = buildMorningReadiness({
      wellness: wellness.slice(0, -1), todayMetrics: { fitness: 61, form: 9 }, activities: [ride], now: new Date(2026, 11, 16, 8),
    });
    expect(history[2].model.score).toBe(then.score);
    expect(history[2].model.markers).toEqual(then.markers);
    expect(history[2].model.ceiling).toBeNull();
    expect(history[2].metrics.fatigue).toBe(52);
    expect(history[0].model.markers.map((m) => m.key)).toEqual(['hrv', 'rhr', 'sleep']);
  });

  test('a day without its own night does not borrow the one before', () => {
    const wellness = rows(20, { hrvMs: 60 }).filter((r) => r.date !== '2026-12-16' && r.date !== '2026-12-14');
    const history = buildReadinessHistory({ wellness, load, activities: [ride], days: 3, now: NOW });
    expect(history[2].model.markers.map((m) => m.key)).toEqual(['form']);
    expect(history[0].model).toBeNull();
  });
});
