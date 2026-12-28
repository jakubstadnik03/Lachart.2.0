'use strict';

/**
 * Which day was it where the athlete stood?
 *
 * The server runs in UTC. Strava rows already carry the local wall clock in a
 * UTC-shaped field, so their day reads correctly; Garmin and the watch clouds
 * store the real instant, and a run at six in the evening in Denver is one in
 * the morning of the next day here. Everything below turns an instant into
 * that same Strava shape, so all sources can be read the same way.
 */

/** Minutes east of UTC for an IANA zone at a given moment; null if unknown. */
function zoneOffsetMinutes(timeZone, at = new Date()) {
  if (!timeZone) return null;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  try {
    const parts = {};
    for (const p of new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(when)) parts[p.type] = Number(p.value);
    const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    return Math.round((wall - Math.floor(when.getTime() / 60000) * 60000) / 60000);
  } catch {
    return null; // not a zone this runtime knows
  }
}

/** The instant as the athlete's wall clock, in the shape Strava rows have. */
function toWallClock(date, offsetMinutes) {
  const d = new Date(date);
  return Number.isFinite(offsetMinutes) ? new Date(d.getTime() + offsetMinutes * 60000) : d;
}

/** Garmin sends the offset with every activity, travel and summer time included. */
function garminOffsetMinutes(activity) {
  const sec = activity?.raw?.startTimeOffsetInSeconds;
  if (sec == null || !Number.isFinite(Number(sec))) return null;
  // No clock on earth is further than fourteen hours from UTC.
  return Math.abs(Number(sec)) <= 14 * 3600 ? Number(sec) / 60 : null;
}

const RECENT_MS = 14 * 86400000;

/**
 * The athlete's clock right now. A watch worn in the last fortnight knows
 * better than the address of the last login; without either it stays UTC.
 */
function athleteNow({ garmin = [], timeZone = null, now = new Date() } = {}) {
  let latest = null;
  for (const a of garmin) {
    if (garminOffsetMinutes(a) == null) continue;
    if (!latest || new Date(a.startDate) > new Date(latest.startDate)) latest = a;
  }
  const recent = latest && now - new Date(latest.startDate) <= RECENT_MS;
  return toWallClock(now, recent ? garminOffsetMinutes(latest) : zoneOffsetMinutes(timeZone, now));
}

module.exports = { zoneOffsetMinutes, toWallClock, garminOffsetMinutes, athleteNow };
