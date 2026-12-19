/**
 * Daily energy: how many kcal a day burned, split the way watches split it.
 *
 *   basal     resting metabolism — what the body burns doing nothing
 *   active    everything on top: training plus everyday movement
 *   training  the logged sessions (part of active)
 *
 * The watch wins whenever it measured a part (Apple Health active / basal
 * energy, Garmin active / BMR kilocalories). Without one, basal comes from the
 * Mifflin-St Jeor equation on the profile and active from the sessions plus a
 * light everyday allowance, and the result says so (`estimated`). Today is
 * "so far": an estimated basal counts only the hours already gone, the way a
 * watch's running total does.
 */
import { activitySportBucket } from './calendarDayOrdering';

/** Rough MET per sport, for a session that arrived without calories or power. */
const SPORT_MET = { run: 9.8, bike: 7.5, swim: 8.3, walk: 3.8, hike: 6, row: 7, ski: 8, strength: 5 };

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Metabolic kcal of one session and what the number rests on:
 *   'device'    the kcal the watch recorded (Garmin / Strava detail)
 *   'recorded'  the calories stored on the activity (or typed in)
 *   'power'     mechanical work — kJ of work ≈ kcal burned (the cyclists'
 *               rule: ~24 % muscle efficiency cancels the 4.184 kJ/kcal)
 *   'estimate'  MET × body weight × time for the sport
 * A recorded figure far below the estimate is not trusted: Strava stores
 * 142 kcal for a 47-minute 10 km run when it has no weight to go on.
 * @returns {{ kcal: number, basis: 'device'|'recorded'|'power'|'estimate'|null }}
 */
export function sessionEnergy(activity, weightKg = 70) {
  if (!activity || typeof activity !== 'object') return { kcal: 0, basis: null };
  const secs = num(activity.movingTime ?? activity.moving_time ?? activity.duration ?? activity.elapsedTime
    ?? activity.elapsed_time ?? activity.totalElapsedTime);
  const sport = activitySportBucket(activity);
  // Work-to-kcal holds for pedalling only; running power is a different model.
  const kj = sport === 'bike'
    ? (num(activity.kilojoules ?? activity.raw?.kilojoules)
      || (num(activity.averagePower ?? activity.avgPower ?? activity.average_watts) * secs) / 1000)
    : 0;
  const kg = num(weightKg) || 70;
  const km = num(activity.distance ?? activity.totalDistance) / 1000;
  // On foot, distance says more than time: ~1 kcal per kg per km, whatever the pace.
  const estimate = (sport === 'run' || sport === 'walk' || sport === 'hike') && km > 0.5
    ? kg * km * (sport === 'run' ? 1.0 : 0.8)
    : (secs ? (SPORT_MET[sport] ?? 6) * kg * (secs / 3600) : 0);
  const reference = kj || estimate;

  // What the watch measured (Garmin active kcal, Strava's detail calories).
  const device = num(activity.deviceCalories);
  const recorded = num(activity.calories ?? activity.totalCalories ?? activity.kcal);
  const anchor = device || reference;
  if (recorded && !(anchor && recorded < anchor * 0.4)) {
    return { kcal: Math.round(recorded), basis: device && Math.round(recorded) === Math.round(device) ? 'device' : 'recorded' };
  }
  if (device) return { kcal: Math.round(device), basis: 'device' };
  if (kj) return { kcal: Math.round(kj), basis: 'power' };
  if (estimate) return { kcal: Math.round(estimate), basis: 'estimate' };
  return { kcal: 0, basis: null };
}

export function sessionKcal(activity, weightKg = 70) {
  return sessionEnergy(activity, weightKg).kcal;
}

/** Light everyday movement as a share of basal when no watch measured it. */
const EVERYDAY_SHARE = 0.2;

function ageOn(birth, at) {
  const b = birth ? new Date(birth) : null;
  if (!b || Number.isNaN(b.getTime())) return null;
  let age = at.getFullYear() - b.getFullYear();
  const m = at.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < b.getDate())) age -= 1;
  return age > 5 && age < 110 ? age : null;
}

/**
 * Resting kcal per full day (Mifflin-St Jeor). Height and age fall back to
 * typical adult values so a profile with only a weight still gets a number.
 * @returns {number|null} null without a usable weight
 */
export function estimateBasalKcal(profile, at = new Date()) {
  const weight = Number(profile?.weight);
  if (!Number.isFinite(weight) || weight < 30 || weight > 250) return null;
  const female = String(profile?.gender || '').toLowerCase().startsWith('f');
  const heightRaw = Number(profile?.height);
  const height = Number.isFinite(heightRaw) && heightRaw > 120 && heightRaw < 230 ? heightRaw : (female ? 166 : 178);
  const age = ageOn(profile?.dateOfBirth || profile?.birthDate, at) ?? 35;
  return Math.round(10 * weight + 6.25 * height - 5 * age + (female ? -161 : 5));
}

function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Share of the given calendar day already gone (1 for past days, 0 for future). */
export function dayFraction(dayKey, now = new Date()) {
  const today = dateKey(now);
  if (dayKey < today) return 1;
  if (dayKey > today) return 0;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.min(1, Math.max(0, (now - midnight) / 86400000));
}

const positive = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * @param {object} args
 * @param {string} args.dayKey            YYYY-MM-DD
 * @param {object|null} args.wellness     merged wellness row for that day
 * @param {Array} args.activities         that day's completed activities
 * @param {object|null} args.profile      user (weight, height, dateOfBirth, gender)
 * @param {Date} [args.now]
 * @returns {null | { total, basal, active, training, everyday, basalMeasured, activeMeasured, estimated, partial }}
 */
export function buildDailyEnergy({ dayKey, wellness = null, activities = [], profile = null, now = new Date() }) {
  const fraction = dayFraction(dayKey, now);
  if (fraction <= 0) return null;

  const weight = num(profile?.weight) || 70;
  const sessions = (activities || []).map((a) => ({
    activity: a,
    name: a?.titleManual || a?.name || a?.title || '',
    ...sessionEnergy(a, weight),
  })).filter((x) => x.kcal > 0);
  const training = Math.round(sessions.reduce((sum, x) => sum + x.kcal, 0));

  const basalWatch = positive(wellness?.basalKcal);
  const bmr = estimateBasalKcal(profile, now);
  const basal = basalWatch != null ? Math.round(basalWatch) : (bmr != null ? Math.round(bmr * fraction) : null);

  const activeWatch = positive(wellness?.activeKcal);
  let active;
  if (activeWatch != null) {
    // A ride recorded on a bike computer while the watch stayed home is not in
    // the watch's active energy — never show less than the logged training.
    active = Math.round(Math.max(activeWatch, training));
  } else if (bmr != null) {
    active = Math.round(training + bmr * EVERYDAY_SHARE * fraction);
  } else {
    active = training > 0 ? training : null;
  }

  if (basal == null && active == null) return null;
  const b = basal || 0;
  const a = active || 0;
  return {
    total: b + a,
    basal: b,
    active: a,
    training: Math.min(training, a),
    everyday: Math.max(0, a - training),
    basalMeasured: basalWatch != null,
    activeMeasured: activeWatch != null,
    estimated: basalWatch == null || activeWatch == null,
    partial: fraction < 1,
    sessions,
  };
}
