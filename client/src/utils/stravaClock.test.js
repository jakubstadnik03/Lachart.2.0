import { storedStartMs, stravaWallClock, toDateTimeInput, toStravaStorage, withStravaWallClock } from './stravaClock';
import { activityCalendarDateKey } from './calendarDateKeys';
import { mapExternalActivityToCalendar } from './mapExternalActivityToCalendar';
import { dedupeCalendarActivities } from './calendarDayOrdering';

const stored = { source: 'strava', stravaId: 1, sport: 'Run', startDate: '2026-12-27T23:46:31.000Z', movingTime: 1800, distance: 5000 };

describe('stravaClock', () => {
  it('keeps the hour and the day the athlete trained at, on any device', () => {
    // Late evening and early morning are what a device clock would push over
    // midnight, one east of Greenwich and the other west of it.
    for (const time of ['23:46:31', '00:20:00', '07:05:00']) {
      const [row] = withStravaWallClock([{ ...stored, startDate: `2026-12-27T${time}.000Z` }]);
      expect(new Date(row.startDate).getHours()).toBe(Number(time.slice(0, 2)));
      expect(activityCalendarDateKey(mapExternalActivityToCalendar(row))).toBe('2026-12-27');
    }
  });

  it('leaves the services that store real instants alone', () => {
    const garmin = { source: 'garmin', garminId: 'g', startDate: '2026-12-27T10:46:31.000Z' };
    expect(withStravaWallClock([garmin])[0]).toBe(garmin);
  });

  it('can run twice, and does not trip on odd values', () => {
    const once = withStravaWallClock([stored]);
    expect(withStravaWallClock(once)).toEqual(once);
    expect(stravaWallClock(null)).toBeNull();
    expect(stravaWallClock('2026-12-27T10:00:00+02:00')).toBe('2026-12-27T10:00:00+02:00');
    expect(withStravaWallClock({ activities: [stored] }).activities[0].startDate).toBe('2026-12-27T23:46:31.000');
    expect(withStravaWallClock(undefined)).toBeUndefined();
  });

  it('opens the training form at the hour the athlete started', () => {
    expect(toDateTimeInput(withStravaWallClock([stored])[0].startDate)).toBe('2026-12-27T23:46');
    expect(toDateTimeInput(stored.startDate)).toBe('2026-12-27T23:46');
    expect(toDateTimeInput(toDateTimeInput(stored.startDate))).toBe('2026-12-27T23:46');
    expect(toDateTimeInput('nonsense')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it('finds the saved training of an activity by its start', () => {
    const [row] = withStravaWallClock([stored]);
    expect(storedStartMs(row.startDate)).toBe(storedStartMs(stored.startDate));
    expect(storedStartMs(undefined)).toBeNaN();
  });

  it('saves an edited time back the way it was read', () => {
    const [row] = withStravaWallClock([stored]);
    expect(toStravaStorage(new Date(row.startDate).toISOString())).toBe(stored.startDate);
    expect(toStravaStorage('')).toBe('');
  });

  it('still pairs a Garmin copy whose watch sent the wall clock as well', () => {
    const [strava] = withStravaWallClock([{ ...stored, distance: undefined, averageHeartRate: 141 }]);
    const garmin = { source: 'garmin', garminId: 'g', sport: 'running', movingTime: 1800, distance: 5000, averageHeartRate: 142, startDate: stored.startDate };
    expect(dedupeCalendarActivities([strava, garmin].map((a) => mapExternalActivityToCalendar(a)))).toHaveLength(1);
  });

  it('pairs a swim whose rests one service counts and the other does not', () => {
    const [strava] = withStravaWallClock([{ ...stored, sport: 'Swim', movingTime: 2280, elapsedTime: 2280, distance: 1875, averageHeartRate: 98 }]);
    const garmin = { source: 'garmin', garminId: 'g', sport: 'swimming', movingTime: 3060, elapsedTime: 3060, distance: 1875, averageHeartRate: 102, startDate: new Date(strava.startDate).toISOString() };
    expect(dedupeCalendarActivities([strava, garmin].map((a) => mapExternalActivityToCalendar(a)))).toHaveLength(1);
  });

  it('still pairs a training that copied the stored form of the start', () => {
    const [strava] = withStravaWallClock([{ ...stored, startDate: '2026-12-27T07:05:00.000Z' }]);
    const training = { id: 'regular-1', type: 'regular', sport: 'run', date: '2026-12-27T07:05:00.000Z', totalTime: 1800, distance: 5000 };
    expect(dedupeCalendarActivities([mapExternalActivityToCalendar(strava), training])).toHaveLength(1);
  });

  it('still pairs the Garmin copy of the same run', () => {
    const [strava] = withStravaWallClock([stored]);
    const garmin = {
      source: 'garmin', garminId: 'g', sport: 'running', movingTime: 1810, distance: 5020,
      startDate: new Date(strava.startDate).toISOString(),
    };
    expect(dedupeCalendarActivities([strava, garmin].map((a) => mapExternalActivityToCalendar(a)))).toHaveLength(1);
  });
});
