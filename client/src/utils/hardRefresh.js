/**
 * Everything a pull on Home has to reach past and ask for again.
 *
 * Home is fed by several layers of saved copies (the api layer in memory and
 * in localStorage, the calendar, the tests, wellness, races), and by three
 * sources that send new data. Reading any one of them again refreshes only
 * the cards behind it, which is what made the gesture look dead.
 */
import {
  autoSyncGarminActivities, autoSyncStravaActivities, clearApiCache, clearRaceEventsCache, invalidateTrainingCaches,
} from '../services/api';
import { invalidateWellnessCache } from '../services/wellnessData';
import { autoSyncAppleHealth } from './appleHealthAutoSync';
import { garminLinked, stravaLinked } from './syncSources';
import { clearFormFitnessCache } from './uiPrefs';

/** Cards that load their own data, and the notification bell, start over on this. */
export const HARD_REFRESH_EVENT = 'lachart:hardRefresh';

/** A source that has not answered by then may finish on its own. */
export const SYNC_WAIT_MS = 25000;

// Strava's quota is shared by every athlete, so pulling again and again may not
// spend it each time. Garmin sends sessions by itself; asking it to send them
// again queues a backfill, which is dearer still.
const ASKED_KEY = 'pull_refresh_asked_';
const EVERY_MS = { strava: 60 * 1000, garmin: 15 * 60 * 1000 };

/** Drop every saved copy Home could be drawn from. */
export function clearHomeCaches(athleteId) {
  clearApiCache();
  clearRaceEventsCache();
  invalidateTrainingCaches();
  invalidateWellnessCache();
  clearFormFitnessCache();
  try {
    localStorage.removeItem(`athleteTests_v1_${athleteId}`);
    localStorage.removeItem(`athleteTests_v1_${athleteId}_ts`);
  } catch { /* storage blocked: nothing was saved either */ }
}

function due(source, now) {
  try {
    if (now - Number(sessionStorage.getItem(ASKED_KEY + source) || 0) < EVERY_MS[source]) return false;
    sessionStorage.setItem(ASKED_KEY + source, String(now));
  } catch { /* ask without remembering */ }
  return true;
}

/**
 * Ask every linked source for what is new. Never throws.
 *
 * @returns {Promise<{ changed: boolean, strava: object|null, timedOut: boolean }>}
 *   changed: the server now holds sessions it did not before
 */
export async function syncLinkedSources(user, { waitMs = SYNC_WAIT_MS, now = Date.now() } = {}) {
  const quiet = (p) => p.catch((e) => { console.warn('[refresh] sync failed:', e?.message); return null; });
  const all = Promise.all([
    stravaLinked(user) && due('strava', now) ? quiet(autoSyncStravaActivities({ force: true })) : null,
    garminLinked(user) && due('garmin', now) ? quiet(autoSyncGarminActivities()) : null,
    quiet(autoSyncAppleHealth({ force: true })),
  ]);
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  const done = await Promise.race([all, timeout]);
  clearTimeout(timer);
  const results = done || [];
  return {
    changed: results.some((r) => r?.imported > 0 || r?.updated > 0),
    strava: results[0] || null,
    timedOut: !done,
  };
}
