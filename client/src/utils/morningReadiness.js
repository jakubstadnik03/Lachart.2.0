/**
 * Morning readiness — one number (0–100) and one ceiling for the day.
 *
 * The dashboard already knew how recovered an athlete is (assessReadiness:
 * resting HR and HRV against their own baseline, sleep, Form) and what their
 * thresholds are (profile zones). It said so in five places, in five shapes.
 * The morning hero says it once, at the top: a score, the markers behind it,
 * and how hard today may go, in the athlete's own watts or pace from their
 * lactate thresholds.
 *
 * The score is a weighted mean of what is available. It never contradicts the
 * recovery model next door: when assessReadiness calls the day "watch" or
 * "overreaching", the score is capped below the band that would say "ready".
 *
 * Pure: no React, no fetching — tested in morningReadiness.test.js.
 */
import { assessReadiness, baselineStats } from './recovery';
import { readinessStateFrom } from '../constants/coachingStyles';
import { zoneContextFromProfile } from './zoneContext';
import { activityCalendarDateKey, localCalendarDateKey } from './calendarDateKeys';

/** How much each marker counts when it is there. Renormalised over what is. */
export const SCORE_WEIGHTS = { hrv: 0.3, rhr: 0.2, sleep: 0.25, form: 0.25 };

/** Score lines: at or above `ready` is a quality day, below `steady` an easy one. */
export const SCORE_BANDS = { ready: 75, steady: 50 };

/** Ceilings when the recovery model raises a flag, so the two never disagree. */
const CAP_FOR_LEVEL = { high: 45, watch: 69 };

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** Linear interpolation over [x, y] points sorted by x; flat beyond the ends. */
function interpolate(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

/** HRV against the athlete's usual: −20 % → 50, level → 75, +20 % → 100. */
export function hrvComponent(delta) {
  return clamp(75 + delta * 125);
}

/** Resting HR against the usual: +10 % → 50, level → 75, −10 % → 100. */
export function rhrComponent(delta) {
  return clamp(75 - delta * 250);
}

/** Sleep: 8 h or more → 100, 6 h → 55, 4 h → 10. */
export function sleepComponent(minutes) {
  return clamp(100 - (480 - minutes) * 0.375);
}

/**
 * Form (TSB), on the same lines readinessStateFrom draws, so a load-only score
 * lands in the band the coach card names: fresh (above +5) scores "ready",
 * neutral (−10 to +5) "steady", and the strain line — which moves with
 * Fitness — sits well inside "easy". Very high Form is rest, not sharpness,
 * so it eases back down.
 */
export function formComponent(form, fitness = 0) {
  const ctl = Number(fitness) || 0;
  const strainedAt = Math.max(-45, Math.min(-18, -(18 + ctl * 0.2)));
  const points = [
    [-60, 15],
    [Math.min(strainedAt, -11), 40],
    [-10, 55],
    [5, 75],
    [10, 88],
    [20, 92],
    [40, 80],
  ];
  return clamp(interpolate(points, Number(form) || 0));
}

const dayKey = localCalendarDateKey;

/**
 * The wearable rows worth scoring: chronological, and only when the latest
 * one is from today or last night. A Garmin that stopped syncing a week ago
 * says nothing about this morning.
 */
export function freshWellness(days, now = new Date()) {
  const rows = (Array.isArray(days) ? days : [])
    .filter((d) => d && d.date && (d.restingHeartRate > 0 || d.hrvMs > 0 || d.sleepMinutes > 0))
    .slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!rows.length) return [];
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const latest = String(rows[rows.length - 1].date).slice(0, 10);
  return latest >= dayKey(yesterday) ? rows.slice(-28) : [];
}

/**
 * A "resting" HR far above the athlete's norm is a daytime reading, not a
 * morning one: a Garmin row sent before the night is processed has carried
 * 86 against a 48 baseline. Illness lifts it 10–20 %, never by 40 %, so the
 * latest row loses that one field and the score goes on without it.
 */
export function dropImplausibleRhr(rows) {
  if (!rows.length) return rows;
  const latest = rows[rows.length - 1];
  if (!(latest.restingHeartRate > 0)) return rows;
  const { mean } = baselineStats(rows, 'restingHeartRate');
  if (!mean || latest.restingHeartRate <= mean * 1.4) return rows;
  const { restingHeartRate, ...rest } = latest;
  const keep = rest.hrvMs > 0 || rest.sleepMinutes > 0;
  return keep ? [...rows.slice(0, -1), rest] : rows.slice(0, -1);
}

/** 'bike' | 'run' | 'swim' | null from whatever a plan or activity calls its sport. */
export function sportKey(sport) {
  const s = String(sport || '').toLowerCase();
  if (s.includes('swim')) return 'swim';
  if (s.includes('run') || s.includes('walk') || s.includes('hike')) return 'run';
  if (s.includes('bik') || s.includes('cycl') || s.includes('ride')) return 'bike';
  return null;
}

/**
 * Which sport today's ceiling should speak in: the first plan of today, else
 * the sport the athlete trained most in the last 30 days, else whichever the
 * profile has thresholds for.
 */
export function pickSport({ plannedWorkouts = [], activities = [], zones = null, now = new Date() } = {}) {
  const today = dayKey(now);
  const planned = (plannedWorkouts || [])
    .filter((p) => String(p?.date || '').slice(0, 10) === today && p?.status !== 'skipped')
    .map((p) => sportKey(p?.sport))
    .find(Boolean);
  if (planned) return planned;

  const since = new Date(now);
  since.setDate(since.getDate() - 30);
  const sinceKey = dayKey(since);
  const counts = {};
  (activities || []).forEach((a) => {
    const k0 = activityCalendarDateKey(a);
    if (!k0 || k0 < sinceKey) return;
    const k = sportKey(a?.sport);
    if (k) counts[k] = (counts[k] || 0) + 1;
  });
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (top) return top[0];

  if (zones?.lt1Power || zones?.lt2Power) return 'bike';
  if (zones?.lt1Pace || zones?.lt2Pace) return 'run';
  if (zones?.lt1Swim || zones?.lt2Swim) return 'swim';
  return null;
}

/** m:ss, or null. */
function mmss(seconds) {
  const s = Math.round(Number(seconds));
  if (!(s > 0)) return null;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * A threshold as the athlete reads it: "240 W", "4:35/km", "1:42/100m".
 * Run and swim zones are stored in seconds per km and per 100 m.
 */
export function formatThreshold(sport, value, { imperial = false } = {}) {
  const v = Number(value);
  if (!(v > 0)) return null;
  if (sport === 'bike') return `${Math.round(v)} W`;
  if (sport === 'run') {
    const t = mmss(imperial ? v * 1.609344 : v);
    return t && `${t}${imperial ? '/mi' : '/km'}`;
  }
  if (sport === 'swim') {
    const t = mmss(imperial ? v * 0.9144 : v);
    return t && `${t}${imperial ? '/100yd' : '/100m'}`;
  }
  return null;
}

/**
 * Today's intensity ceiling in the athlete's own numbers. `kind` says which
 * threshold it is about: LT2 on a ready day (the work can go there), LT1 on
 * the others (the easy parts, or everything, stay below it).
 */
export function intensityCeiling(band, sport, zones, opts = {}) {
  if (!sport || !zones) return null;
  const lt1 = { bike: zones.lt1Power, run: zones.lt1Pace, swim: zones.lt1Swim }[sport];
  const lt2 = { bike: zones.lt2Power, run: zones.lt2Pace, swim: zones.lt2Swim }[sport];
  const useLt2 = band === 'ready' && lt2;
  const raw = useLt2 ? lt2 : (lt1 || null);
  const value = formatThreshold(sport, raw, opts);
  if (!value) return null;
  return { sport, threshold: useLt2 ? 'LT2' : 'LT1', value, band };
}

/**
 * Everything the morning hero draws.
 *
 * @returns {null | {
 *   score:number, band:'ready'|'steady'|'easy', hasWearable:boolean,
 *   level:'ok'|'watch'|'high'|null,
 *   markers: Array<{ key:'hrv'|'rhr'|'sleep'|'form', value:number, base:number|null, deltaPct:number|null, tone:'good'|'bad'|'neutral', points:number, share:number }>,
 *     points: what the marker scored, 0–100; share: its part of the mean, 0–1
 *   missing: Array<'hrv'|'rhr'|'sleep'>  wearable markers last night did not bring
 *   rawScore:number  the mean before any ceiling
 *   cap: null | { limit:number, reasons:string[] }  set only when it lowered the score
 *   night: null | { date, sleepScore, sleepStages, sources }
 *   ceiling: null | { sport, threshold, value, band },
 * }}
 */
export function buildMorningReadiness({
  wellness = [],
  todayMetrics = {},
  plannedWorkouts = [],
  activities = [],
  userProfile = null,
  imperial = false,
  now = new Date(),
} = {}) {
  const fitness = Number(todayMetrics?.fitness);
  const form = Number(todayMetrics?.form);
  const hasLoad = Number.isFinite(fitness) && Number.isFinite(form)
    && ((activities || []).length > 0 || (plannedWorkouts || []).length > 0);

  const rows = dropImplausibleRhr(freshWellness(wellness, now));
  const latest = rows.length ? rows[rows.length - 1] : null;
  if (!hasLoad && !latest) return null;

  const parts = [];
  const markers = [];

  if (latest?.hrvMs > 0) {
    const { mean } = baselineStats(rows, 'hrvMs');
    const delta = mean ? (latest.hrvMs - mean) / mean : 0;
    parts.push({ w: SCORE_WEIGHTS.hrv, v: hrvComponent(delta) });
    markers.push({
      key: 'hrv', value: Math.round(latest.hrvMs), base: mean ? Math.round(mean) : null,
      deltaPct: mean ? Math.round(delta * 100) : null,
      tone: !mean ? 'neutral' : delta >= 0.05 ? 'good' : delta <= -0.1 ? 'bad' : 'neutral',
    });
  }
  if (latest?.restingHeartRate > 0) {
    const { mean } = baselineStats(rows, 'restingHeartRate');
    const delta = mean ? (latest.restingHeartRate - mean) / mean : 0;
    parts.push({ w: SCORE_WEIGHTS.rhr, v: rhrComponent(delta) });
    markers.push({
      key: 'rhr', value: Math.round(latest.restingHeartRate), base: mean ? Math.round(mean) : null,
      deltaPct: mean ? Math.round(delta * 100) : null,
      tone: !mean ? 'neutral' : delta <= -0.03 ? 'good' : delta >= 0.05 ? 'bad' : 'neutral',
    });
  }
  if (latest?.sleepMinutes > 0) {
    parts.push({ w: SCORE_WEIGHTS.sleep, v: sleepComponent(latest.sleepMinutes) });
    markers.push({
      key: 'sleep', value: Math.round(latest.sleepMinutes), base: null, deltaPct: null,
      tone: latest.sleepMinutes >= 450 ? 'good' : latest.sleepMinutes < 360 ? 'bad' : 'neutral',
    });
  }
  if (hasLoad) {
    parts.push({ w: SCORE_WEIGHTS.form, v: formComponent(form, fitness) });
    const state = readinessStateFrom(form, fitness);
    markers.push({
      key: 'form', value: Math.round(form), base: null,
      deltaPct: Number.isFinite(Number(todayMetrics?.formChange)) ? Math.round(Number(todayMetrics.formChange)) : null,
      tone: state === 'fresh' || state === 'veryFresh' ? 'good' : state === 'strained' ? 'bad' : 'neutral',
    });
  }

  const totalW = parts.reduce((a, p) => a + p.w, 0);
  let score = totalW ? parts.reduce((a, p) => a + p.w * p.v, 0) / totalW : 0;
  // Every marker pushed its part right before itself, so the two line up.
  markers.forEach((m, i) => {
    m.points = Math.round(parts[i].v);
    m.share = parts[i].w / totalW;
  });
  const rawScore = Math.round(clamp(score));

  // The recovery model's verdict is the ceiling, so the hero and the coach
  // card under it can never say "ready" and "back off" on the same morning.
  const recovery = rows.length || hasLoad
    ? assessReadiness(rows, { tsb: hasLoad ? form : null })
    : null;
  const level = rows.length ? (recovery?.level || null) : null;
  let limit = (level && CAP_FOR_LEVEL[level]) || null;
  // Without a wearable, deep negative Form is the only warning there is.
  if (!rows.length && hasLoad && readinessStateFrom(form, fitness) === 'strained') {
    limit = CAP_FOR_LEVEL.high;
  }
  if (limit != null) score = Math.min(score, limit);

  score = Math.round(clamp(score));
  const band = score >= SCORE_BANDS.ready ? 'ready' : score >= SCORE_BANDS.steady ? 'steady' : 'easy';

  const zones = zoneContextFromProfile(userProfile);
  const sport = pickSport({ plannedWorkouts, activities, zones, now });
  const ceiling = intensityCeiling(band, sport, zones, { imperial });

  return {
    score,
    band,
    hasWearable: rows.length > 0,
    level,
    markers,
    missing: latest ? ['hrv', 'rhr', 'sleep'].filter((k) => !markers.some((m) => m.key === k)) : [],
    rawScore,
    cap: limit != null && rawScore > limit ? { limit, reasons: recovery?.reasons || [] } : null,
    night: latest ? {
      date: String(latest.date).slice(0, 10),
      sleepScore: latest.sleepScore > 0 ? latest.sleepScore : null,
      sleepStages: latest.sleepStages || null,
      sources: latest.sources || {},
    } : null,
    ceiling,
    hasZones: !!(zones && (zones.lt1Power || zones.lt2Power || zones.lt1Pace || zones.lt2Pace || zones.lt1Swim || zones.lt2Swim)),
  };
}

/** How far back the sheet goes: the 90 days of nights Home loads, less the 28 a baseline needs. */
export const HISTORY_DAYS = 60;

/**
 * The same score for the days before today, oldest first, today excluded.
 *
 * Each day is judged by what was known up to it, never by later nights, and a
 * day without its own night is scored on load alone: the "yesterday will do"
 * rule of freshWellness is for a morning that has not synced yet. There is no
 * ceiling, because only today's thresholds are at hand.
 *
 * @param {Array} load  form-fitness rows { date, Fitness, Fatigue, Form }
 * @returns {Array<{ date:string, metrics:object, model:object|null }>}
 */
export function buildReadinessHistory({ wellness = [], load = [], activities = [], days = HISTORY_DAYS, now = new Date() } = {}) {
  const nights = (wellness || []).filter((d) => d?.date).map((d) => ({ ...d, date: String(d.date).slice(0, 10) }));
  const loadByDay = new Map((load || []).map((r) => [String(r.date).slice(0, 10), r]));
  const out = [];
  for (let back = days; back >= 1; back -= 1) {
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12);
    const date = dayKey(noon);
    const row = loadByDay.get(date);
    const metrics = row ? { fitness: row.Fitness, fatigue: row.Fatigue, form: row.Form } : {};
    const model = buildMorningReadiness({
      wellness: nights.some((n) => n.date === date) ? nights.filter((n) => n.date <= date) : [],
      todayMetrics: metrics,
      activities,
      now: noon,
    });
    out.push({ date, metrics, model: model && { ...model, ceiling: null } });
  }
  return out;
}
