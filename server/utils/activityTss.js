/**
 * Server-side TSS resolution — mirrors client/src/utils/computeTss.js so
 * Form/Fitness and weekly totals respect per-workout power vs hrTSS vs manual.
 */

const TSS_DISPLAY_MODES = ['manual', 'power', 'hr'];

function activityDuration(activity) {
  return Number(
    activity.movingTime || activity.moving_time || activity.totalElapsedTime
    || activity.elapsedTime || activity.totalTime || activity.duration
    || activity.totalTimerTime || 0,
  );
}

const ESTIMATED_TSS_PER_HOUR = 40;

function activitySport(activity) {
  return String(activity.sport || activity.sport_type || activity.type || '').toLowerCase();
}

function ftpFromProfile(profile) {
  return Number(
    profile?.powerZones?.cycling?.lt2
    || profile?.powerZones?.cycling?.ftp
    || profile?.powerZones?.cycling?.zone4?.min
    || profile?.ftp
    || 0,
  );
}

function thresholdPaceFromProfile(profile) {
  const rz = profile?.powerZones?.running || profile?.runningZones;
  return Number(rz?.lt2 || rz?.zone4?.min || profile?.thresholdPace || 0);
}

function thresholdSwimPaceFromProfile(profile) {
  const sz = profile?.powerZones?.swimming || profile?.swimmingZones;
  return Number(sz?.lt2 || sz?.zone4?.min || profile?.thresholdSwimPace || 0);
}

function activityAvgSpeedMps(activity) {
  const stored = Number(activity.averageSpeed || activity.avgSpeed || activity.average_speed || 0);
  if (stored > 0) return stored;
  const dist = Number(activity.distance || activity.totalDistance || 0);
  const dur = activityDuration(activity);
  if (dist > 0 && dur > 0) return dist / dur;
  return 0;
}

function lthrFromProfile(profile, sport) {
  const key = sport.includes('swim') ? 'swimming'
    : (sport.includes('run') || sport.includes('walk') || sport.includes('hike')) ? 'running' : 'cycling';
  const hz = profile?.heartRateZones?.[key];
  return Number(hz?.lt2 || hz?.lt2Hr || hz?.threshold || hz?.zone4?.max || 0);
}

function maxHrFromProfile(profile, sport) {
  const key = sport.includes('swim') ? 'swimming'
    : (sport.includes('run') || sport.includes('walk') || sport.includes('hike')) ? 'running' : 'cycling';
  const hz = profile?.heartRateZones?.[key];
  return Number(
    profile?.maxHr
    || profile?.maxHeartRate
    || hz?.maxHeartRate
    || hz?.zone5?.max
    || hz?.zone4?.max
    || 0,
  );
}

function restingHrFromProfile(profile) {
  return Number(
    profile?.restingHr
    || profile?.restingHeartRate
    || profile?.heartRateZones?.cycling?.restingHeartRate
    || profile?.heartRateZones?.running?.restingHeartRate
    || profile?.heartRateZones?.swimming?.restingHeartRate
    || 60,
  );
}

function computePowerTss(activity, profile) {
  if (!activity) return 0;
  const sport = activitySport(activity);
  const duration = activityDuration(activity);
  if (!duration || duration <= 0) return 0;

  const ftp = ftpFromProfile(profile);
  const thresholdPace = thresholdPaceFromProfile(profile);
  const thresholdSwimPace = thresholdSwimPaceFromProfile(profile);

  if (sport.includes('ride') || sport.includes('cycl') || sport.includes('bike') || sport === 'cycling') {
    const np = Number(activity.normalizedPower || activity.weightedAveragePower || activity.weighted_average_watts || 0);
    const avg = Number(activity.averagePower || activity.avgPower || activity.average_watts || 0);
    const watts = np > 0 ? np : avg;
    if (watts > 0 && ftp > 0) {
      return Math.round((duration * watts * watts) / (ftp * ftp * 3600) * 100);
    }
  }

  if (sport.includes('run') || sport.includes('walk') || sport.includes('hike')) {
    const avgSpeed = activityAvgSpeedMps(activity);
    if (avgSpeed > 0 && thresholdPace > 0) {
      const avgPace = 1000 / avgSpeed;
      const intensity = thresholdPace / avgPace;
      return Math.round((duration * intensity * intensity) / 3600 * 100);
    }
  }

  if (sport.includes('swim')) {
    const avgSpeed = activityAvgSpeedMps(activity);
    if (avgSpeed > 0 && thresholdSwimPace > 0) {
      const avgPace = 100 / avgSpeed;
      const intensity = thresholdSwimPace / avgPace;
      return Math.round((duration * intensity * intensity) / 3600 * 100);
    }
  }

  return 0;
}

function computeHrTss(activity, profile) {
  if (!activity) return 0;
  const stored = Number(activity.hrTSS || activity.hrTss || 0);
  if (stored > 0) return Math.round(stored);

  const sport = activitySport(activity);
  const duration = activityDuration(activity);
  if (!duration || duration <= 0) return 0;

  const avgHr = Number(
    activity.averageHeartRate || activity.average_heartrate || activity.avgHR
    || activity.avgHeartRate || 0,
  );
  if (avgHr <= 0) return 0;

  const lthr = lthrFromProfile(profile, sport);
  if (lthr > 0) {
    const ratio = avgHr / lthr;
    return Math.round((duration * ratio * ratio) / 3600 * 100);
  }

  const maxHr = Number(
    maxHrFromProfile(profile, sport)
    || activity.maxHeartRate
    || activity.max_heartrate
    || 0,
  );
  const restHr = restingHrFromProfile(profile);
  if (maxHr > restHr) {
    const hrr = (avgHr - restHr) / (maxHr - restHr);
    if (hrr > 0) {
      return Math.round((duration / 3600) * hrr * hrr * 100);
    }
  }

  return 0;
}

function getManualTssValue(activity) {
  const userManual = Number(activity?.manualTss ?? 0);
  if (userManual > 0) return Math.round(userManual);
  const fileTss = Number(
    activity?.trainingStressScore || activity?.tss || activity?.TSS
    || activity?.totalTSS || activity?.trainingLoad || 0,
  );
  return fileTss > 0 ? Math.round(fileTss) : 0;
}

function defaultTssMode(powerTss, hrTss, manualTss = 0) {
  if (powerTss > 0 && hrTss > 0) {
    if (manualTss > 0) {
      const dPower = Math.abs(manualTss - powerTss);
      const dHr = Math.abs(manualTss - hrTss);
      return dPower <= dHr ? 'power' : 'hr';
    }
    return 'power';
  }
  if (powerTss > 0) return 'power';
  if (hrTss > 0) return 'hr';
  if (manualTss > 0) return 'manual';
  return 'hr';
}

function preferredTssModeForSport(profile, sport) {
  const s = String(sport || '').toLowerCase();
  let key = null;
  if (s.includes('swim')) key = 'swimming';
  else if (s.includes('run') || s.includes('walk') || s.includes('hike')) key = 'running';
  else if (s.includes('ride') || s.includes('bike') || s.includes('cycl')) key = 'cycling';
  if (key && profile?.tssDisplayModeBySport?.[key]) {
    const mode = profile.tssDisplayModeBySport[key];
    if (mode === 'power' || mode === 'hr') return mode;
  }
  return profile?.tssDisplayMode || 'power';
}

function getActivityTssDisplayMode(activity, profile) {
  const powerTss = computePowerTss(activity, profile);
  const hrTss = computeHrTss(activity, profile);
  const manualVal = getManualTssValue(activity);
  const available = [];
  if (manualVal > 0) available.push('manual');
  if (powerTss > 0) available.push('power');
  if (hrTss > 0) available.push('hr');
  if (!available.length) return 'manual';

  const saved = activity?.tssDisplayMode;
  if (TSS_DISPLAY_MODES.includes(saved) && available.includes(saved)) return saved;
  if (Number(activity?.manualTss ?? 0) > 0 && available.includes('manual')) return 'manual';

  const sportPref = preferredTssModeForSport(profile, activity?.sport);
  if (sportPref && available.includes(sportPref)) return sportPref;

  return defaultTssMode(powerTss, hrTss, manualVal);
}

function buildUserProfile(user) {
  if (!user) return null;
  return {
    powerZones: user.powerZones || {},
    runningZones: user.runningZones || user.powerZones?.running || {},
    swimmingZones: user.swimmingZones || user.powerZones?.swimming || {},
    heartRateZones: user.heartRateZones || {},
    ftp: user.ftp || user.powerZones?.cycling?.lt2 || user.powerZones?.cycling?.ftp || 0,
    maxHr: user.maxHr || user.maxHeartRate,
    restingHr: user.restingHr || user.restingHeartRate,
    thresholdPace: user.thresholdPace,
    thresholdSwimPace: user.thresholdSwimPace,
    tssDisplayMode: user.trainingPreferences?.tssDisplayMode || 'power',
    tssDisplayModeBySport: user.trainingPreferences?.tssDisplayModeBySport || {},
    timeZone: user.lastLoginLocation?.timezone || user.registrationLocation?.timezone || null,
  };
}

function normalizeSportBucket(sport) {
  const s = String(sport || '').toLowerCase();
  // 'cycl' (not 'cycle') so Garmin's 'cycling' lands in the bike bucket too —
  // the old 'cycle' substring never matched 'cycling', which made
  // Strava-vs-Garmin dedup miss the same ride and double-count its TSS.
  if (s.includes('ride') || s.includes('bike') || s.includes('cycl')) return 'bike';
  if (s.includes('run')) return 'run';
  if (s.includes('swim')) return 'swim';
  if (s.includes('walk') || s.includes('hike')) return 'walk';
  return 'other';
}

function localDateKey(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function activityDurationSec(activity) {
  return Number(
    activity.movingTime || activity.moving_time || activity.totalElapsedTime
    || activity.elapsedTime || activity.duration || 0,
  );
}

/** Whose record describes a session best, first wins. Same order as the list. */
const LOAD_SOURCE_PRIORITY = ['strava', 'garmin', 'coros', 'polar', 'fit', 'apple_health', 'training'];

/** Services that send their own record of a session, with its real start. */
const PROVIDER_SOURCES = new Set(['strava', 'garmin', 'coros', 'polar', 'apple_health']);

const CONFIDENT_SPORTS = new Set(['bike', 'run', 'swim']);

/** Strava's "Workout" says nothing about the sport; the watch usually knows. */
const isVagueSport = (sport) => /^(workout|other|generic|training|unknown)?$/i.test(String(sport || '').trim());

function sourceRank(source) {
  const i = LOAD_SOURCE_PRIORITY.indexOf(source);
  return i === -1 ? LOAD_SOURCE_PRIORITY.length : i;
}

/** The closest two durations either record offers; null when one has none. */
function durationGap(a, b) {
  const clocks = (r) => [r.movingTime, r.elapsedTime, activityDurationSec(r)]
    .map(Number).filter((n) => n > 0);
  const xs = clocks(a);
  const ys = clocks(b);
  if (!xs.length || !ys.length) return null;
  return Math.min(...xs.flatMap((x) => ys.map((y) => Math.abs(x - y))));
}

/**
 * Did these two provider records start together?
 *
 * Strava rows are saved from the local wall clock, Garmin and the rest hold
 * the real instant, so one session sits a whole time zone apart in the two.
 * Every UTC offset is a multiple of a quarter hour, none beyond 14 hours.
 */
function startsMatch(a, b) {
  const gap = Math.abs(new Date(a.startedAt || a.date) - new Date(b.startedAt || b.date)) / 60000;
  if (gap <= 5) return true;
  if ((a.source === 'strava') === (b.source === 'strava')) return false;
  if (gap > 14 * 60 + 5) return false;
  const off = gap % 30;
  return off <= 5 || off >= 25;
}

/** On the athlete's clock or on ours: a training may be dated by either. */
function shareADay(a, b) {
  const days = (r) => [localDateKey(r.date), localDateKey(r.startedAt || r.date)];
  const [x, y] = [days(a), days(b)];
  return x.some((d) => y.includes(d));
}

function isSameSession(a, b) {
  // The training was made from that very ride and says so.
  if (a.stravaId && a.stravaId === b.linkedStravaId) return true;
  if (b.stravaId && b.stravaId === a.linkedStravaId) return true;
  // One service never sends a session twice: two of its records are two
  // sessions, however alike — the morning and the evening commute.
  if (a.source && a.source === b.source) return false;
  const bucketA = normalizeSportBucket(a.sport);
  const bucketB = normalizeSportBucket(b.sport);
  const sameSport = bucketA === bucketB;
  // Garmin files a hike under "running". Only bike, run and swim against each
  // other are proof of two sports; anything vaguer needs the route to agree.
  if (!sameSport && CONFIDENT_SPORTS.has(bucketA) && CONFIDENT_SPORTS.has(bucketB)) return false;

  const sameDay = shareADay(a, b);
  const gap = durationGap(a, b);
  const longest = Math.max(activityDurationSec(a), activityDurationSec(b), 0);
  const lengthsAgree = gap != null && gap <= Math.max(180, 0.1 * longest);

  if (PROVIDER_SOURCES.has(a.source) && PROVIDER_SOURCES.has(b.source)) {
    if (!startsMatch(a, b)) return false;
    if (a.averageHeartRate > 0 && b.averageHeartRate > 0
      && Math.abs(a.averageHeartRate - b.averageHeartRate) > 12) return false;
    // Length alone is not enough to say no. In a pool Strava stops the clock
    // at the wall and Garmin does not: 61 minutes against 72 for one swim,
    // which counted it twice. The same metres from the same start settle it.
    const farthest = Math.max(a.distance || 0, b.distance || 0);
    const bothMeasured = a.distance > 200 && b.distance > 200;
    const routeGap = bothMeasured ? Math.abs(a.distance - b.distance) / farthest : null;
    if (routeGap != null && routeGap <= 0.035) return true;
    return sameSport && lengthsAgree && (routeGap == null || routeGap <= 0.05);
  }

  // A file upload or a hand-made training has no start worth comparing.
  if (!sameDay || !sameSport) return false;
  return gap == null ? activityDurationSec(a) === activityDurationSec(b) : lengthsAgree;
}

/** One session out of two records, keeping what the better one is missing. */
function mergeLoadRows(a, b) {
  const [best, other] = sourceRank(b.source) < sourceRank(a.source) ? [b, a] : [a, b];
  if (!best.input || !other.input) {
    return { ...a, tss: Math.max(Number(a.tss) || 0, Number(b.tss) || 0) };
  }
  // Fill the gaps, then work the load out again. Taking the larger of the two
  // TSS values, as this used to, threw away a number the athlete had typed
  // whenever the other copy of the session came out higher.
  const input = { ...best.input };
  for (const [k, v] of Object.entries(other.input)) {
    if (input[k] == null || input[k] === 0) input[k] = v;
  }
  if (isVagueSport(input.sport) && !isVagueSport(other.input.sport)) input.sport = other.input.sport;
  return {
    ...best,
    sport: input.sport || best.sport,
    distance: best.distance || other.distance,
    averageSpeed: best.averageSpeed || other.averageSpeed,
    averageHeartRate: best.averageHeartRate || other.averageHeartRate,
    stravaId: best.stravaId || other.stravaId,
    linkedStravaId: best.linkedStravaId || other.linkedStravaId,
    input,
    tss: resolveActivityTss(input, best.profile),
  };
}

/**
 * One row per session, so daily TSS is not counted twice in CTL / ATL.
 *
 * The app decides the same question for the calendar in
 * client/src/utils/calendarDayOrdering.js; the two have to agree, because the
 * athlete sees both answers on one screen.
 */
function dedupeActivitiesForLoad(activities) {
  // Best source first, so a ride's own records find each other before the
  // trainings made from it are attached. In date order a training could claim
  // the Garmin copy and leave the Strava one standing alone beside it.
  const ordered = activities
    .filter((act) => localDateKey(act.date))
    .map((act, i) => ({ act, i }))
    .sort((x, y) => (sourceRank(x.act.source) - sourceRank(y.act.source)) || (x.i - y.i));

  const sessions = [];
  for (const { act } of ordered) {
    // Compared with every record already folded in, so a merged row still
    // recognises a twin of either half — but never takes a second record from
    // a service it already has. Trainings are exempt: one ride synced from two
    // services can have left two of them behind.
    const match = sessions.find((s) => s.parts.some((r) => isSameSession(r, act))
      && (!act.source || act.source === 'training' || !s.parts.some((r) => r.source === act.source)));
    if (match) {
      match.row = mergeLoadRows(match.row, act);
      match.parts.push(act);
    } else {
      sessions.push({ row: { ...act }, parts: [act] });
    }
  }
  return sessions.map((s) => s.row).sort((a, b) => new Date(a.date) - new Date(b.date));
}

/**
 * Soft cap on very heavy days — keeps CTL/ATL in a realistic range for
 * multi-sport blocks without zeroing real training load.
 */
function effectiveDailyTss(total) {
  const tss = Number(total) || 0;
  if (tss <= 90) return tss;
  return Math.round(90 + (tss - 90) * 0.42);
}

/**
 * A session's load when nothing measured it.
 *
 * An hour in the pool is an hour of training whether or not the watch wrote a
 * heart rate to the file, and a swim with no strap and no threshold pace on
 * file was landing in the calendar as zero — invisible to CTL, to the week's
 * totals, and to every decision made from them. A rough number that is roughly
 * right beats a zero that is precisely wrong.
 *
 * 40 TSS an hour is the endurance rate, near IF 0.63: what a steady aerobic
 * session costs. It is deliberately not flattering — an easy hour reads about
 * right and a hard hour reads low, which is the safer direction for a number
 * nobody measured. Sessions under twenty minutes are left at zero; a ten-minute
 * warm-up walk is not training load.
 *
 * This used to be reserved for athletes whose thresholds had been guessed from
 * their history. But having zones for cycling does nothing for a swim, and it
 * was exactly the athletes with the most set up whose odd sessions vanished.
 */
function estimateTssFromDuration(activity) {
  const sport = activitySport(activity);
  const dur = activityDuration(activity);
  const endurance = sport.includes('ride') || sport.includes('cycl') || sport.includes('bike')
    || sport.includes('run') || sport.includes('walk') || sport.includes('hike')
    || sport.includes('swim') || sport.includes('row') || sport.includes('ski');
  if (!endurance || !(dur >= 1200)) return 0;
  return Math.round((dur / 3600) * ESTIMATED_TSS_PER_HOUR);
}

function resolveActivityTss(activity, profile) {
  if (!activity) return 0;

  const powerTss = computePowerTss(activity, profile);
  const hrTss = computeHrTss(activity, profile);
  const manualVal = getManualTssValue(activity);

  let mode = TSS_DISPLAY_MODES.includes(activity.tssDisplayMode) ? activity.tssDisplayMode : null;
  if (!mode) mode = getActivityTssDisplayMode(activity, profile);

  if (mode === 'power' && powerTss <= 0) mode = null;
  if (mode === 'hr' && hrTss <= 0) mode = null;
  if (!mode) mode = defaultTssMode(powerTss, hrTss, manualVal);

  if (mode === 'manual' && manualVal > 0) return manualVal;
  if (mode === 'power' && powerTss > 0) return powerTss;
  if (mode === 'hr' && hrTss > 0) return hrTss;
  if (manualVal > 0) return manualVal;

  return estimateTssFromDuration(activity);
}

/** Map Strava / FIT documents to the shape expected by resolveActivityTss. */
function mapActivityForTss(doc) {
  if (!doc) return null;
  return {
    sport: doc.sport,
    movingTime: doc.movingTime,
    elapsedTime: doc.elapsedTime,
    totalElapsedTime: doc.totalElapsedTime,
    distance: doc.distance || doc.totalDistance,
    averagePower: doc.averagePower || doc.avgPower,
    avgPower: doc.avgPower || doc.averagePower,
    normalizedPower: doc.normalizedPower,
    weightedAveragePower: doc.weightedAveragePower,
    weighted_average_watts: doc.weighted_average_watts || doc.weightedAveragePower,
    averageSpeed: doc.averageSpeed || doc.avgSpeed,
    avgSpeed: doc.avgSpeed || doc.averageSpeed,
    averageHeartRate: doc.averageHeartRate || doc.avgHeartRate,
    average_heartrate: doc.average_heartrate || doc.averageHeartRate || doc.avgHeartRate,
    avgHeartRate: doc.avgHeartRate || doc.averageHeartRate,
    maxHeartRate: doc.maxHeartRate,
    max_heartrate: doc.max_heartrate || doc.maxHeartRate,
    tss: doc.trainingStressScore || doc.tss,
    trainingStressScore: doc.trainingStressScore,
    manualTss: doc.manualTss,
    tssDisplayMode: doc.tssDisplayMode,
  };
}

/** @deprecated use resolveActivityTss */
function calculateActivityTSS(activity, userProfile = null) {
  return resolveActivityTss(activity, userProfile);
}

module.exports = {
  buildUserProfile,
  resolveActivityTss,
  calculateActivityTSS,
  computePowerTss,
  computeHrTss,
  dedupeActivitiesForLoad,
  effectiveDailyTss,
  mapActivityForTss,
  normalizeSportBucket,
  localDateKey,
  activityDurationSec,
};
