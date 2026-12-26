/**
 * Cached wellness fetcher (Apple Health + Garmin merged).
 *
 * The dashboard wellness card, the Form & Fitness overlay, the weekly calendar
 * and the detail sheet all want the same recovery rows. This fetches both
 * sources, merges them per calendar day, and wraps the result in a short
 * in-memory TTL cache keyed by day-count so they don't each fire a request.
 *
 * A user typically has only one source (Apple from the iPhone OR a Garmin
 * watch), so per-day conflicts are rare; when both provide the same field we
 * keep whichever is present (Apple first, Garmin fills the gaps).
 */
import { getAppleHealthWellness, getGarminWellness } from './api';

const TTL_MS = 60 * 1000;
const cache = new Map(); // key -> { ts, promise }

const WELLNESS_FIELDS = [
  'restingHeartRate', 'sleepingHeartRate', 'sleepMinutes',
  'sleepStages', 'sleepSegments', 'hrvMs', 'respiratoryRate',
  'sleepScore', 'activeKcal', 'basalKcal',
];

// ─── This device's own Apple Health energy ──────────────────────────────────
// Kept on the phone as well as on the server, so the calories show the moment
// HealthKit is read — also against a server that does not store them yet.
const LOCAL_ENERGY_KEY = 'lc_apple_energy_v1';
const LOCAL_ENERGY_DAYS = 120;

/** Remember the active/basal kcal of the rows just read from HealthKit. */
export function saveLocalEnergy(rows = []) {
  try {
    const store = JSON.parse(localStorage.getItem(LOCAL_ENERGY_KEY) || '{}');
    for (const r of rows) {
      if (!r?.date || (r.activeKcal == null && r.basalKcal == null)) continue;
      store[r.date] = { ...store[r.date], ...(r.activeKcal != null ? { activeKcal: r.activeKcal } : {}), ...(r.basalKcal != null ? { basalKcal: r.basalKcal } : {}) };
    }
    const keep = Object.keys(store).sort().slice(-LOCAL_ENERGY_DAYS);
    localStorage.setItem(LOCAL_ENERGY_KEY, JSON.stringify(Object.fromEntries(keep.map((k) => [k, store[k]]))));
  } catch { /* storage full or blocked — the server copy still arrives */ }
}

function readLocalEnergyRows() {
  try {
    const store = JSON.parse(localStorage.getItem(LOCAL_ENERGY_KEY) || '{}');
    return Object.entries(store).map(([date, v]) => ({ date, ...v }));
  } catch {
    return [];
  }
}

/** The names behind a row's `sources`. */
export const WELLNESS_SOURCE_NAMES = { apple: 'Apple Health', garmin: 'Garmin' };

const isEmptyValue = (v) => v == null || (Array.isArray(v) && v.length === 0);

/**
 * Merge two per-day wellness lists into one sorted list, filling missing
 * fields. Each row says where its values came from in `sources`
 * ({ hrvMs: 'garmin', … }), so a screen can name the watch or the phone.
 */
export function mergeWellnessDays(a = [], b = [], sourceA = null, sourceB = null) {
  const byDate = new Map();
  const add = (rows, source) => {
    for (const row of rows) {
      if (!row?.date) continue;
      const existing = byDate.get(row.date);
      if (!existing) {
        const sources = { ...row.sources };
        if (source) WELLNESS_FIELDS.forEach((f) => { if (!isEmptyValue(row[f])) sources[f] = source; });
        byDate.set(row.date, { ...row, sources });
        continue;
      }
      // Fill only fields the first source left null/empty.
      for (const f of WELLNESS_FIELDS) {
        if (isEmptyValue(existing[f]) && row[f] != null) {
          existing[f] = row[f];
          if (source) existing.sources[f] = source;
        }
      }
    }
  };
  add(a, sourceA);
  add(b, sourceB);
  return Array.from(byDate.values()).sort((x, y) => x.date.localeCompare(y.date));
}

function sinceKey(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * @param {number} days
 * @param {string} [athleteId] coach viewing a linked athlete
 * @returns {Promise<{ connected: boolean, days: Array }>}
 */
export async function fetchWellness(days = 7, athleteId = null) {
  const key = athleteId ? `${days}:${athleteId}` : String(days);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL_MS) return hit.promise;

  const opts = { days, athleteId: athleteId || undefined };
  const promise = Promise.all([
    getAppleHealthWellness(opts).catch(() => ({ connected: false, days: [] })),
    getGarminWellness(opts).catch(() => ({ connected: false, days: [] })),
  ])
    .then(([apple, garmin]) => ({
      connected: Boolean(apple?.connected) || Boolean(garmin?.connected),
      // Own data only: the phone's HealthKit energy fills what the server lacks.
      days: mergeWellnessDays(
        mergeWellnessDays(apple?.days || [], garmin?.days || [], 'apple', 'garmin'),
        athleteId ? [] : readLocalEnergyRows().filter((r) => r.date >= sinceKey(days)),
      ),
    }))
    .catch((err) => {
      cache.delete(key);
      throw err;
    });

  cache.set(key, { ts: Date.now(), promise });
  return promise;
}

/** Drop all cached wellness (e.g. after a fresh sync). */
export function invalidateWellnessCache() {
  cache.clear();
}

// A new Apple Health / Garmin sync makes cached rows stale.
if (typeof window !== 'undefined') {
  window.addEventListener('appleHealth:synced', invalidateWellnessCache);
  window.addEventListener('garmin:synced', invalidateWellnessCache);
}
