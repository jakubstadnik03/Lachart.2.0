/**
 * Strava's start times, read as what they are.
 *
 * A Strava session is stored by its local wall clock, in a field that ends in
 * "Z" and so claims to be UTC: a run at 17:46 in Bangkok is saved as 17:46Z.
 * Read as an instant on that athlete's phone it becomes 00:46 the next day,
 * and every evening run sat on the wrong date; in Prague the day was mostly
 * right and the hour was not. Garmin and Apple store real instants.
 *
 * Dropping the "Z" says the true thing. JavaScript reads a date-time without
 * a zone as local time, so 17:46 stays 17:46 wherever it is opened.
 */

const CLAIMS_UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)Z$/;

/** "2026-12-27T17:46:31.000Z" -> "2026-12-27T17:46:31.000"; anything else as is. */
export function stravaWallClock(value) {
  if (typeof value !== 'string') return value;
  const m = value.match(CLAIMS_UTC);
  return m ? m[1] : value;
}

function isStravaRow(row) {
  if (!row || typeof row !== 'object') return false;
  return row.source ? row.source === 'strava' : (row.stravaId != null && row.garminId == null);
}

/** The activity list as the API sends it, Strava rows put on the local clock. */
export function withStravaWallClock(data) {
  if (Array.isArray(data)) {
    return data.map((row) => (isStravaRow(row) && row.startDate
      ? { ...row, startDate: stravaWallClock(row.startDate) }
      : row));
  }
  if (Array.isArray(data?.activities)) return { ...data, activities: withStravaWallClock(data.activities) };
  return data;
}

/** The same trip back: a time picked on this device, in the shape Strava rows are stored. */
export function toStravaStorage(value) {
  const d = new Date(value);
  if (value == null || value === '' || Number.isNaN(d.getTime())) return value;
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString();
}

/**
 * "YYYY-MM-DDTHH:mm" for a date-and-time field in the training form.
 *
 * The form sends that text back as it stands and the server files it as UTC,
 * so a saved training holds the wall clock, the way Strava rows do. A start
 * that is already a plain local time is therefore passed on untouched: through
 * toISOString() a 7:05 run in Prague would open as 6:05.
 */
export function toDateTimeInput(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) {
    return value.slice(0, 16);
  }
  const d = new Date(value);
  return (value == null || Number.isNaN(d.getTime()) ? new Date() : d).toISOString().slice(0, 16);
}

/**
 * A start in the form trainings are stored in, as milliseconds, for telling
 * whether a saved training belongs to an activity: both sides then hold the
 * wall clock. NaN when there is no readable start.
 */
export function storedStartMs(value) {
  const plainLocal = typeof value === 'string' && /T[\d:.]+$/.test(value);
  return value == null ? NaN : new Date(plainLocal ? `${value}Z` : value).getTime();
}
