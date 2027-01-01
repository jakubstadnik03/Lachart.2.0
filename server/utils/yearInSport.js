'use strict';

/**
 * One athlete's year, worked out from their sessions and lactate tests.
 *
 * Pure: rows in, story out. The rows come from trainingLoadRows and have been
 * through dedupeActivitiesForLoad, the same path Fitness takes, so a ride
 * recorded by a watch and sent to Strava is one ride here too.
 *
 * Every `date` on a row is the athlete's wall clock in a UTC-shaped field,
 * which is why this file reads days with the UTC getters only.
 */

const { normalizeSportBucket } = require('./activityTss');
const { calculateThresholds } = require('./lactateThresholds');

const DAY_MS = 86400000;
const SPORTS = ['bike', 'run', 'swim', 'walk', 'other'];
const KM_PER_MILE = 1.609344;

/**
 * "At the same heart rate": winter against winter, so heat does not pass for
 * fitness. On 137 real season pairs the odd and the even sessions of one
 * athlete agreed to about 3 %, so a smaller change is called steady and one
 * past 20 % is a new power meter, not a new athlete.
 */
const FITNESS = {
  minSeconds: 20 * 60, minSessions: 8, hrBand: 12, hrAtRest: 50, steadyPct: 4, maxPct: 20,
  from: [0, 1, 2], to: [9, 10, 11],
  demand: { bike: [60, 450], run: [1.8, 6] },
};

/** Fewer sessions than this, and no test, is not a year worth telling. */
const MIN_SESSIONS = 5;
/** Last year is only a fair yardstick if it was recorded for most of itself. */
const MIN_COMPARABLE_MONTHS = 6;
/** Two tests closer than this say more about the day than about the athlete. */
const MIN_DAYS_BETWEEN_TESTS = 14;
/** Beyond this it is a different protocol or a typo, not a fitter athlete. */
const MAX_THRESHOLD_CHANGE = 0.15;
/**
 * Climbing is only added up when most of the sessions that could climb carry
 * it. Strava summaries are stored without it, so for someone with both Strava
 * and Garmin the sum would be a fraction of the truth said as the whole.
 */
const MIN_CLIMB_COVERAGE = 0.6;
const CLIMBING_SPORTS = ['bike', 'run', 'walk'];

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const inYear = (d, year) => new Date(d).getUTCFullYear() === year;

function sportOf(raw) {
  return /^mtb$/i.test(String(raw || '')) ? 'bike' : normalizeSportBucket(raw);
}

/** Faster than this over a whole session is a broken recording or a car. */
const MAX_MPS = { bike: 22, run: 7, swim: 2.5, walk: 4, other: 25 };

function toSession(row) {
  const input = row.input || row;
  const seconds = num(input.movingTime) || num(input.elapsedTime);
  // A watch left running over a weekend is not a 60-hour ride.
  if (!seconds || seconds > 36 * 3600) return null;
  const sport = sportOf(input.sport || row.sport);
  let distanceM = num(input.distance);
  if (distanceM / seconds > MAX_MPS[sport]) distanceM = 0;
  const watts = num(input.averagePower);
  return {
    date: new Date(row.date),
    source: row.source,
    sport,
    title: input.title ? String(input.title).trim() : null,
    seconds,
    distanceM,
    elevationM: Math.min(num(input.elevation), 15000),
    watts: sport === 'bike' && watts >= 30 && watts <= 600 ? watts : 0,
    hr: num(input.averageHeartRate) >= 60 && num(input.averageHeartRate) <= 220 ? num(input.averageHeartRate) : 0,
  };
}

const sum = (list, key) => list.reduce((total, s) => total + s[key], 0);

/** Averaged over time, so a three-hour ride counts three times a one-hour one. */
function timeWeighted(list, key) {
  const known = list.filter((s) => s[key] > 0);
  const seconds = sum(known, 'seconds');
  return seconds ? Math.round(known.reduce((t, s) => t + s[key] * s.seconds, 0) / seconds) : null;
}

/** Seconds per `unitM` metres over everything that has a distance. */
function averagePace(list, unitM) {
  const measured = list.filter((s) => s.distanceM > 0);
  const metres = sum(measured, 'distanceM');
  return metres >= unitM ? Math.round((sum(measured, 'seconds') / metres) * unitM) : null;
}

const describe = (s) => (s ? {
  title: s.title, sport: s.sport, date: dayKey(s.date), seconds: s.seconds, distanceM: Math.round(s.distanceM), elevationM: Math.round(s.elevationM),
} : null);

const maxBy = (list, key) => list.reduce((best, s) => (s[key] > (best ? best[key] : 0) ? s : best), null);

function sportSummary(sport, list, totalSeconds) {
  const seconds = sum(list, 'seconds');
  const metres = sum(list, 'distanceM');
  const moving = list.filter((s) => s.distanceM > 0);
  return {
    sport,
    sessions: list.length,
    seconds: Math.round(seconds),
    share: totalSeconds ? seconds / totalSeconds : 0,
    distanceM: Math.round(metres),
    elevationM: Math.round(sum(list, 'elevationM')),
    avgPower: sport === 'bike' ? timeWeighted(list, 'watts') : null,
    avgSpeedMps: sport === 'bike' && metres > 0 ? Number((metres / sum(moving, 'seconds')).toFixed(2)) : null,
    /** sec/km for running and walking, sec/100 m for swimming */
    avgPaceSec: sport === 'run' || sport === 'walk' ? averagePace(list, 1000) : sport === 'swim' ? averagePace(list, 100) : null,
    avgHr: timeWeighted(list, 'hr'),
    longest: describe(maxBy(list, 'distanceM') || maxBy(list, 'seconds')),
  };
}

function longestStreak(keys) {
  let best = null;
  let start = null;
  let prev = null;
  for (const key of keys) {
    if (!prev || Date.parse(key) - Date.parse(prev) !== DAY_MS) start = key;
    const days = (Date.parse(key) - Date.parse(start)) / DAY_MS + 1;
    if (!best || days > best.days) best = { days, start, end: key };
    prev = key;
  }
  return best;
}

function biggestWeek(sessions) {
  const weeks = new Map();
  for (const s of sessions) {
    const d = new Date(`${dayKey(s.date)}T00:00:00Z`);
    const weekday = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - weekday);
    const week = weeks.get(dayKey(d)) || { start: dayKey(d), seconds: 0, distanceM: 0, sessions: 0, days: [0, 0, 0, 0, 0, 0, 0] };
    week.seconds += s.seconds;
    week.distanceM += s.distanceM;
    week.sessions += 1;
    week.days[weekday] += s.seconds;
    weeks.set(week.start, week);
  }
  const best = maxBy([...weeks.values()], 'seconds');
  return best ? { ...best, seconds: Math.round(best.seconds), distanceM: Math.round(best.distanceM), days: best.days.map(Math.round) } : null;
}

function biggestDay(sessions) {
  const days = new Map();
  for (const s of sessions) {
    const date = dayKey(s.date);
    const day = days.get(date) || { date, seconds: 0, distanceM: 0, sessions: 0 };
    day.seconds += s.seconds;
    day.distanceM += s.distanceM;
    day.sessions += 1;
    days.set(date, day);
  }
  const best = maxBy([...days.values()], 'seconds');
  return best ? { ...best, seconds: Math.round(best.seconds), distanceM: Math.round(best.distanceM) } : null;
}

const median = (list) => {
  const sorted = [...list].sort((x, y) => x - y);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

/** What the same heart rate bought in the first three months and in the last three. */
function fitnessStory(sport, sessions) {
  const [lo, hi] = FITNESS.demand[sport];
  const usable = sessions
    .filter((s) => s.sport === sport && s.seconds >= FITNESS.minSeconds && s.hr >= 100 && s.hr <= 185)
    .map((s) => ({ month: s.date.getUTCMonth(), hr: s.hr, demand: sport === 'bike' ? s.watts : s.distanceM / s.seconds }))
    .filter((s) => s.demand >= lo && s.demand <= hi);
  const hr = median(usable.map((s) => s.hr));
  if (!hr) return null;
  const near = usable
    .filter((s) => Math.abs(s.hr - hr) <= FITNESS.hrBand)
    .map((s) => ({ month: s.month, at: (s.demand / (s.hr - FITNESS.hrAtRest)) * (hr - FITNESS.hrAtRest) }));
  const in3 = (months) => near.filter((s) => months.includes(s.month)).map((s) => s.at);
  const from = in3(FITNESS.from);
  const to = in3(FITNESS.to);
  if (from.length < FITNESS.minSessions || to.length < FITNESS.minSessions) return null;
  const changePct = (median(to) / median(from) - 1) * 100;
  if (Math.abs(changePct) > FITNESS.maxPct) return null;
  /** watts, or sec/km */
  const out = (v) => Math.round(sport === 'bike' ? v : 1000 / v);
  return {
    sport,
    hr: Math.round(hr),
    from: out(median(from)),
    to: out(median(to)),
    changePct: Number(changePct.toFixed(1)),
    steady: Math.abs(changePct) < FITNESS.steadyPct,
    months: Array.from({ length: 12 }, (_, month) => {
      const list = near.filter((s) => s.month === month).map((s) => s.at);
      return list.length >= 3 ? { month: month + 1, value: out(median(list)) } : null;
    }).filter(Boolean),
  };
}

/** LT1/LT2 in watts, or seconds per km / 100 m whatever unit it was typed in. */
function readTest(test) {
  let thr = {};
  try { thr = calculateThresholds(test) || {}; } catch { /* an unreadable test still counts as a test */ }
  const perMile = test.sport === 'run' && /^(imperial|us|mi|mile|miles|mph)$/i.test(String(test.unitSystem || ''));
  const load = (v) => {
    const n = num(v);
    if (!n) return null;
    return test.sport === 'bike' ? Math.round(n) : Math.round(perMile ? n / KM_PER_MILE : n);
  };
  return {
    id: String(test._id || ''),
    sport: test.sport,
    perMile,
    date: new Date(test.date),
    lt1: load(thr.LTP1),
    lt2: load(thr.LTP2),
    points: (test.results || [])
      .filter((r) => r && r.intervalType !== 'recovery')
      .map((r) => ({ load: load(r.power), lactate: num(r.lactate) }))
      .filter((p) => p.load && p.lactate),
  };
}

const publicTest = (t) => ({ date: dayKey(t.date), lt1: t.lt1, lt2: t.lt2, points: t.points });

function thresholdStory(sport, tests, year, estimates) {
  const all = tests.filter((t) => t.sport === sport).sort((a, b) => a.date - b.date);
  const readable = all.filter((t) => t.lt2);
  const thisYear = readable.filter((t) => inYear(t.date, year));
  const last = thisYear[thisYear.length - 1];
  if (!last) return null;
  // The first test of the year, or, when there was only one, the one before it.
  const earlier = thisYear.length > 1 ? thisYear : readable.filter((t) => t.date < last.date).slice(-1);
  const first = earlier.find((t) => last.date - t.date >= MIN_DAYS_BETWEEN_TESTS * DAY_MS) || null;
  const comparable = first && Math.abs(last.lt2 - first.lt2) / first.lt2 <= MAX_THRESHOLD_CHANGE;
  return {
    sport,
    tests: all.filter((t) => inYear(t.date, year)).length,
    first: comparable ? publicTest(first) : null,
    last: publicTest(last),
    /** Positive is always fitter: more watts, or fewer seconds. */
    lt2Gain: comparable ? (sport === 'bike' ? last.lt2 - first.lt2 : first.lt2 - last.lt2) : null,
    /** Every test that can share an axis with the last one. */
    history: [...(thisYear.length > 1 ? [] : [first].filter(Boolean)), ...thisYear]
      .filter((t) => Math.abs(last.lt2 - t.lt2) / last.lt2 <= MAX_THRESHOLD_CHANGE)
      .map((t) => ({ date: dayKey(t.date), lt1: t.lt1, lt2: t.lt2 })),
    /** Where training since the last test puts it: see yearInSportEstimate.js. */
    estimate: estimates[last.id] || null,
  };
}

function lactateStory(tests, fieldSamples, year, estimates) {
  const mine = tests.filter((t) => inYear(t.date, year) && Array.isArray(t.results));
  const readings = [
    ...mine.flatMap((t) => t.results.map((r) => ({ value: num(r?.lactate), date: t.date, sport: t.sport }))),
    ...fieldSamples.filter((f) => inYear(f.recordedAt, year)).map((f) => ({ value: num(f.value), date: f.recordedAt, sport: null })),
  ].filter((r) => r.value > 0 && r.value <= 30);
  if (!readings.length) return null;
  const peak = maxBy(readings, 'value');
  const read = tests.map(readTest);
  return {
    tests: mine.length,
    samples: readings.length,
    peak: { value: Number(peak.value.toFixed(1)), date: dayKey(peak.date), sport: peak.sport },
    thresholds: ['bike', 'run', 'swim'].map((s) => thresholdStory(s, read, year, estimates)).filter(Boolean)
      .sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first)) || b.tests - a.tests),
  };
}

/**
 * @param {number} year
 * @param {object[]} rows   deduplicated load rows, this year's and last year's
 * @param {object[]} tests  lean Test documents up to the end of the year
 * @param {object[]} fieldSamples  lean FieldLactateMeasurement documents
 * @param {Date} now
 */
function buildYearInSport({ year, rows = [], tests = [], fieldSamples = [], estimates = {}, now = new Date() }) {
  const sessions = rows.map(toSession).filter(Boolean).sort((a, b) => a.date - b.date);
  const recorded = sessions.filter((s) => inYear(s.date, year));
  const climbs = recorded.filter((s) => CLIMBING_SPORTS.includes(s.sport));
  const climbKnown = climbs.filter((s) => s.elevationM > 0).length >= climbs.length * MIN_CLIMB_COVERAGE;
  const mine = climbKnown ? recorded : recorded.map((s) => ({ ...s, elevationM: 0 }));
  const before = sessions.filter((s) => inYear(s.date, year - 1));
  const complete = now >= new Date(Date.UTC(year + 1, 0, 1));
  const lactate = lactateStory(tests, fieldSamples, year, estimates);

  const minutes = {};
  for (const s of mine) minutes[dayKey(s.date)] = (minutes[dayKey(s.date)] || 0) + s.seconds / 60;
  const activeDays = Object.keys(minutes).sort();
  const totalSeconds = sum(mine, 'seconds');

  const months = Array.from({ length: 12 }, (_, m) => {
    const list = mine.filter((s) => s.date.getUTCMonth() === m);
    return { month: m + 1, sessions: list.length, seconds: Math.round(sum(list, 'seconds')) };
  });
  const weekdays = Array.from({ length: 7 }, (_, i) => mine.filter((s) => (s.date.getUTCDay() + 6) % 7 === i).length);

  const comparable = complete && new Set(before.map((s) => s.date.getUTCMonth())).size >= MIN_COMPARABLE_MONTHS;

  return {
    year,
    complete,
    hasStory: mine.length >= MIN_SESSIONS || Boolean(lactate?.tests),
    totals: {
      sessions: mine.length,
      seconds: Math.round(totalSeconds),
      distanceM: Math.round(sum(mine, 'distanceM')),
      elevationM: Math.round(sum(mine, 'elevationM')),
      activeDays: activeDays.length,
    },
    previous: comparable ? { sessions: before.length, seconds: Math.round(sum(before, 'seconds')) } : null,
    sports: SPORTS
      .map((sport) => [sport, mine.filter((s) => s.sport === sport)])
      .filter(([, list]) => list.length)
      .map(([sport, list]) => sportSummary(sport, list, totalSeconds))
      .sort((a, b) => b.seconds - a.seconds),
    months,
    days: Object.fromEntries(activeDays.map((k) => [k, Math.round(minutes[k])])),
    records: {
      streak: longestStreak(activeDays),
      week: biggestWeek(mine),
      day: biggestDay(mine),
      /** What an ordinary week looked like, for scale. */
      averageWeekSeconds: Math.round(totalSeconds / (complete ? 52 : Math.max(1, (now - Date.UTC(year, 0, 1)) / (7 * DAY_MS)))),
      longest: describe(maxBy(mine, 'seconds')),
      climb: describe(maxBy(mine, 'elevationM')),
      /** 0 = Monday */
      weekday: mine.length ? weekdays.indexOf(Math.max(...weekdays)) : null,
    },
    fitness: ['bike', 'run'].map((sport) => fitnessStory(sport, mine)).filter(Boolean),
    lactate,
  };
}

/** The year people look back on: the last one that is over. */
const defaultYear = (now = new Date()) => now.getUTCFullYear() - 1;

module.exports = { buildYearInSport, defaultYear, MIN_SESSIONS };
