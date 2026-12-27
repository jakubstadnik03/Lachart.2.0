import {
  MAX_REPEATS, addDays, defaultUntil, followingInSeries, planDateKey, repeatDates, repeatPayload,
  sharedPayload, takenDays,
} from './planRepeat';
import { formatStartTime, startMinutes } from './planTime';
import { buildChronologicalDayItems, pairPlannedWithActivities, sortPlannedWorkoutsForDay } from './calendarDayOrdering';

describe('repeatDates', () => {
  it('keeps the weekday across a new year and the change to summer time', () => {
    const days = repeatDates('2026-12-28', 7, '2027-04-05');
    expect(days[0]).toBe('2027-01-04');
    expect(days[days.length - 1]).toBe('2027-04-05');
    expect(days).toHaveLength(14);
    expect(new Set(days.map((d) => new Date(`${d}T00:00:00Z`).getUTCDay()))).toEqual(new Set([1]));
  });

  it('reads the day of a plan as the server sends it', () => {
    expect(planDateKey('2026-12-28T00:00:00.000Z')).toBe('2026-12-28');
    expect(repeatDates('2026-12-28T00:00:00.000Z', 14, '2027-01-25')).toEqual(['2027-01-11', '2027-01-25']);
  });

  it('gives nothing without a rhythm, an end, or room for one repetition', () => {
    expect(repeatDates('2026-12-28', 0, '2027-02-01')).toEqual([]);
    expect(repeatDates('2026-12-28', 7, '')).toEqual([]);
    expect(repeatDates('2026-12-28', 7, '2027-01-03')).toEqual([]);
  });

  it('stops at the limit', () => {
    expect(repeatDates('2026-12-28', 1, '2030-01-01')).toHaveLength(MAX_REPEATS);
  });

  it('starts with an end that fits the rhythm', () => {
    expect(defaultUntil('2026-12-28', 7)).toBe('2027-02-22');
    expect(defaultUntil('2026-12-28', 1)).toBe('2027-01-11');
    expect(defaultUntil('2026-12-28', 0)).toBe('');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
});

describe('what a repetition carries', () => {
  const done = {
    _id: 'a', athleteId: 'x', date: '2026-12-28T00:00:00.000Z', startTime: '06:30', sport: 'bike', title: 'Tempo',
    steps: [{ type: 'work' }], targetTss: 70, comment: null, status: 'completed', completedTrainingId: 't1',
    executionData: {}, garminWorkoutId: 'g', stravaActivityId: '9', seriesId: 'old',
  };

  it('copies the session and none of what happened to it', () => {
    expect(repeatPayload(done, '2027-01-04', 's1')).toEqual({
      date: '2027-01-04', seriesId: 's1', startTime: '06:30', sport: 'bike', title: 'Tempo', steps: [{ type: 'work' }], targetTss: 70,
    });
  });

  it('sends emptied fields to the following ones, and never the day', () => {
    const p = sharedPayload({ ...done, startTime: null, targetTss: null });
    expect(p).toMatchObject({ title: 'Tempo', startTime: null, targetTss: null, comment: '', description: '' });
    ['date', 'status', 'seriesId', 'completedTrainingId'].forEach((k) => expect(p).not.toHaveProperty(k));
  });
});

describe('finding the rest of a series', () => {
  const at = (id, date, extra = {}) => ({ _id: id, date: `${date}T00:00:00.000Z`, seriesId: 's', status: 'planned', title: 'Tempo', sport: 'bike', ...extra });
  const plans = [
    at('4', '2027-01-18'), at('1', '2026-12-21'), at('2', '2026-12-28'), at('3', '2027-01-04'),
    at('5', '2027-01-11', { status: 'completed' }), at('6', '2027-01-04', { seriesId: 'other' }),
    at('7', '2027-01-25', { status: 'skipped' }), at('8', '2027-01-04', { seriesId: undefined }),
  ];

  it('takes only later, open sessions of the same series', () => {
    expect(followingInSeries(plans, plans[2]).map((p) => p._id)).toEqual(['3', '4']);
    expect(followingInSeries(plans, { ...plans[2], seriesId: null })).toEqual([]);
  });

  it('knows which days already hold the session', () => {
    expect(takenDays([...plans, at('9', '2027-02-01', { title: 'Easy' })], plans[2]).has('2027-01-04')).toBe(true);
    expect(takenDays([at('9', '2027-02-01', { title: 'Easy' })], plans[2]).size).toBe(0);
  });
});

describe('start time', () => {
  it('reads and prints it', () => {
    expect(startMinutes({ startTime: '06:30' })).toBe(390);
    expect(startMinutes({ startTime: '' })).toBeNull();
    expect(formatStartTime({ startTime: '06:30' })).toBe('06:30');
    expect(formatStartTime({})).toBe('');
  });

  it('puts timed sessions in time order and leaves the others where they were dragged', () => {
    const day = [
      { _id: 'evening', dayOrder: 0, startTime: '18:00' },
      { _id: 'any', dayOrder: 1 },
      { _id: 'morning', dayOrder: 2, startTime: '06:30' },
    ];
    const order = ['morning', 'any', 'evening'];
    expect(sortPlannedWorkoutsForDay(day).map((p) => p._id)).toEqual(order);
    expect(buildChronologicalDayItems(day, [], pairPlannedWithActivities).items.map((i) => i.pw._id)).toEqual(order);
  });
});
