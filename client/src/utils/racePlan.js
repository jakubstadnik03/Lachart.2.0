/**
 * A plan to a race — from the date backwards.
 *
 * planDraft builds a block of N weeks from now; this builds the weeks that
 * lead to one particular day. It produces the same draft shape, so the
 * preview, the fitness projection, the commit and its undo are all shared.
 *
 * What the athlete says: which race, how many hours at least and at most, which
 * sports, which days. What is read from their training: where to start, and
 * how much hard work they are used to (their level).
 */
import { localCalendarDateKey } from './calendarDateKeys';
import { setSeconds, setLoad, steadyLoad } from './raceSessionSets';

// ── Level ──────────────────────────────────────────────────────────

export const LEVELS = ['beginner', 'intermediate', 'advanced', 'elite'];

/** Fitness (CTL) and weekly hours from which each level starts. */
const LEVEL_FROM_CTL = [0, 28, 55, 85];
const LEVEL_FROM_HOURS = [0, 3.5, 7.5, 13];

/** Fewer trained weeks than this is a glimpse, not a habit. */
const MIN_WEEKS_FOR_LEVEL = 4;

const bandOf = (value, from) => from.reduce((band, start, i) => (value >= start ? i : band), 0);

/**
 * What level the athlete's own training says they are at.
 *
 * Load and hours are read separately because either can mislead: TSS needs
 * thresholds that may be missing or stale, and hours say nothing about how
 * hard they were. When the two disagree the lower half wins — a plan that
 * starts a little easy is a good week, one that starts too hard is an injury.
 *
 * @param {object|null} profile  from buildTrainingHistoryProfile
 * @param {number|null} ctl      today's fitness, when there is a series
 * @returns {{ level: string, confident: boolean, ctl: number|null, hours: number, tss: number, weeks: number } | null}
 */
export function estimateLevel(profile, ctl = null) {
  const weeks = Number(profile?.weeksTrained) || 0;
  if (!weeks) return null;
  const hours = Number(profile.perWeek?.hours) || 0;
  const tss = Number(profile.perWeek?.tss) || 0;
  const window = Math.max(weeks, Number(profile.weeksAnalysed) || weeks);
  const fitness = Number(ctl) > 0 ? Number(ctl) : tss / 7;

  const byHours = bandOf(hours * (weeks / window), LEVEL_FROM_HOURS);
  const byLoad = fitness > 0 ? bandOf(fitness, LEVEL_FROM_CTL) : byHours;
  const confident = weeks >= MIN_WEEKS_FOR_LEVEL;
  let band = Math.floor((byHours + byLoad) / 2);
  if (!confident) band = Math.min(band, 1);

  return {
    level: LEVELS[band],
    confident,
    ctl: Number(ctl) > 0 ? Math.round(Number(ctl)) : null,
    hours,
    tss,
    weeks,
  };
}

/** What a level means for the plan until the athlete says otherwise. */
export const LEVEL_DEFAULTS = {
  beginner: { ramp: 0.05, recoveryEvery: 3, hours: [2.5, 5] },
  intermediate: { ramp: 0.07, recoveryEvery: 4, hours: [4, 8] },
  advanced: { ramp: 0.08, recoveryEvery: 4, hours: [7, 12] },
  elite: { ramp: 0.08, recoveryEvery: 4, hours: [11, 18] },
};

/** How fast the hours climb, per loading week. */
export const RAMPS = { careful: 0.05, normal: 0.08, fast: 0.1 };

/** Hard sessions a week, across all sports together. */
const HARD_PER_WEEK = {
  beginner: { base: 1, build: 1, peak: 1, taper: 1 },
  intermediate: { base: 1, build: 2, peak: 2, taper: 1 },
  advanced: { base: 2, build: 2, peak: 3, taper: 1 },
  elite: { base: 2, build: 3, peak: 3, taper: 2 },
};

/** The longest single session, in hours. */
const LONG_CAP = {
  bike: { beginner: 2, intermediate: 3.5, advanced: 5, elite: 6 },
  run: { beginner: 1.25, intermediate: 1.75, advanced: 2.25, elite: 2.5 },
  swim: { beginner: 1, intermediate: 1.25, advanced: 1.5, elite: 1.75 },
};

/** The longest easy day, in hours: past it the week needs another session. */
const EASY_CAP = {
  bike: { beginner: 1.25, intermediate: 1.75, advanced: 2.25, elite: 3 },
  run: { beginner: 0.75, intermediate: 1.1, advanced: 1.25, elite: 1.5 },
  swim: { beginner: 0.75, intermediate: 1, advanced: 1, elite: 1.25 },
};

/**
 * Which hard work each phase leans on, by how long the race lasts. An hour is
 * decided at and above threshold, five hours well under it.
 */
const KEY_SESSIONS = {
  short: {
    base: ['tempo', 'threshold'],
    build: ['threshold', 'vo2', 'tempo'],
    peak: ['vo2', 'threshold', 'vo2'],
  },
  medium: {
    base: ['tempo', 'threshold'],
    build: ['threshold', 'tempo', 'threshold'],
    peak: ['vo2', 'threshold', 'tempo'],
  },
  long: {
    base: ['tempo', 'tempo'],
    build: ['tempo', 'threshold', 'tempo'],
    peak: ['threshold', 'tempo', 'tempo'],
  },
};
export const RACE_LENGTHS = Object.keys(KEY_SESSIONS);

export const PLAN_SPORTS = ['bike', 'run', 'swim'];
export const MIN_PLAN_WEEKS = 3;
export const MAX_PLAN_WEEKS = 40;

/** Weeks between suggested lactate tests, and how close to a race one may sit. */
const RETEST_WEEKS = 8;
const NO_TEST_LAST_WEEKS = 3;

const MIN_SESSION_HOURS = 0.5;

// ── Dates ──────────────────────────────────────────────────────────

function noon(dateish) {
  const d = dateish instanceof Date
    ? new Date(dateish)
    : new Date(`${String(dateish || '').slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(12, 0, 0, 0);
  return d;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

const dayOf = (date) => (date.getDay() + 6) % 7; // Monday = 0
const daysBetween = (a, b) => Math.round((b - a) / 86400000);

/** Weeks the plan covers, the race week included. */
export function weeksToRace(startDate, raceDate) {
  const start = noon(startDate);
  const race = noon(raceDate);
  if (!start || !race) return 0;
  const from = addDays(start, -dayOf(start));
  const to = addDays(race, -dayOf(race));
  return Math.max(0, Math.round(daysBetween(from, to) / 7) + 1);
}

/** The Monday a plan starts on: today if it is one, else the next. */
export function defaultStart(now = new Date()) {
  const d = noon(now);
  return localCalendarDateKey(addDays(d, (7 - dayOf(d)) % 7));
}

/** The phase of every week, laid out backwards from the race. */
export function layOutPhases(totalWeeks, level = 'intermediate') {
  const experienced = level === 'advanced' || level === 'elite';
  const taper = totalWeeks >= 12 && experienced ? 2 : totalWeeks >= 4 ? 1 : 0;
  const peak = totalWeeks >= 10 ? 2 : totalWeeks >= 6 ? 1 : 0;
  const rest = Math.max(0, totalWeeks - 1 - taper - peak);
  const build = Math.min(8, Math.ceil(rest / 2));
  return [
    ...Array(rest - build).fill('base'),
    ...Array(build).fill('build'),
    ...Array(peak).fill('peak'),
    ...Array(taper).fill('taper'),
    'race',
  ].slice(-totalWeeks);
}

// ── Days ───────────────────────────────────────────────────────────

/**
 * Put a week's sessions on the days the athlete can train.
 *
 * Every rule is a cost rather than a veto, because a week with three free days
 * and five sessions has to break one of them: the cheapest to break goes first.
 * Rest days and race days are the exception — nothing is ever put there.
 */
export function placeWeek(sessions, { days = [0, 1, 2, 3, 4, 5, 6], longDay = 5, eveOf = [] } = {}) {
  if (!days.length) return [];
  const placed = [];
  const on = (d) => placed.filter((p) => p.dayOffset === d);
  const rank = (s) => (s.isLong && s.main ? 0 : s.key === 'test' ? 1 : s.hard ? 2 : s.isLong ? 3 : 4);

  const cost = (s, d) => {
    const there = on(d);
    let c = there.reduce((sum, p) => sum + (p.sport === 'swim' || s.sport === 'swim' ? 8 : 14), 0);
    if (there.length >= 2) c += 60;
    if (there.some((p) => p.sport === s.sport)) c += 120;
    // Nothing before or after a lactate test: it needs fresh legs.
    if (there.some((p) => p.key === 'test')) c += 80;
    if (eveOf.includes(d)) c += s.hard || s.isLong ? 150 : 15;
    if (s.hard) {
      if (there.some((p) => p.hard)) c += 90;
      if (there.some((p) => p.isLong)) c += 60;
      if (on(d - 1).some((p) => p.hard) || on(d + 1).some((p) => p.hard)) c += 45;
      if (on(d + 1).some((p) => p.isLong)) c += 6;
      // Tuesday or Wednesday opens the hard work; Monday follows the weekend.
      c += [6, 0, 1, 2, 4, 5, 6][d];
    } else if (s.isLong) {
      if (s.main) c += d === longDay ? 0 : 40 + Math.abs(d - longDay);
      else {
        if (there.some((p) => p.hard || p.isLong)) c += 50;
        c += d >= 5 ? 0 : 4;
      }
    } else {
      if (there.some((p) => p.isLong)) c += 10;
      if (on(d - 1).some((p) => p.sport === s.sport && !p.hard)) c += 2;
      if (on(d + 1).some((p) => p.sport === s.sport && !p.hard)) c += 2;
    }
    return c;
  };

  [...sessions].sort((a, b) => rank(a) - rank(b)).forEach((s) => {
    let best = days[0];
    let bestCost = Infinity;
    days.forEach((d) => {
      const c = cost(s, d);
      if (c < bestCost) { best = d; bestCost = c; }
    });
    placed.push({ ...s, dayOffset: best });
  });
  return placed.sort((a, b) => a.dayOffset - b.dayOffset || Number(b.hard) - Number(a.hard));
}

// ── Weeks ──────────────────────────────────────────────────────────

const round1 = (x) => Math.round(x * 10) / 10;
const toFiveMin = (hours) => Math.round((hours * 60) / 5) * 300;

/** Sports in the order they get the week's hard work. */
function hardOrder(plan, raceSport, weekIndex) {
  if (raceSport === 'triathlon') {
    // Everyone gets a turn first; over the weeks the turns even out.
    return plan.map((_, i) => plan[(i + weekIndex) % plan.length]);
  }
  return [...plan].sort((a, b) => Number(b.sport === raceSport) - Number(a.sport === raceSport)
    || b.share - a.share);
}

/** How many of each sport's sessions are hard, and which kind. */
function pickHard({ plan, counts, hardCount, keys, raceSport, weekIndex }) {
  const chosen = [];
  const used = new Map();
  const order = hardOrder(plan, raceSport, weekIndex);
  // One easy session per sport always stays, so no sport is only intervals.
  const room = (s) => (counts.get(s.sport) || 0) - 1 - (used.get(s.sport) || 0);
  for (let i = 0; i < hardCount; i += 1) {
    const pool = raceSport === 'triathlon' ? [order[i % order.length], ...order] : order;
    const target = pool.find((s) => room(s) > 0);
    if (!target) break;
    used.set(target.sport, (used.get(target.sport) || 0) + 1);
    chosen.push({ sport: target.sport, key: keys[i % keys.length] });
  }
  return chosen;
}

function sessionsForSport({
  sport, hours, count, hard, level, step, allowLong, main,
}) {
  const out = [];
  let left = hours;
  let easy = count;

  hard.forEach(({ key }) => {
    // Repeats come off until the set fits what the sport has this week; a set
    // that will not fit at all is an easy session instead.
    const room = left - (easy - 1) * MIN_SESSION_HOURS;
    let set = null;
    for (let s = step; s >= -2 && !set; s -= 1) {
      const secs = setSeconds({ sport, key, level, step: s });
      if (secs / 3600 <= room) set = { step: s, secs };
    }
    if (!set) return;
    out.push({
      sport, key, hard: true, isLong: false, level, step: set.step,
      plannedDuration: set.secs,
      targetTss: setLoad({ sport, key, level, step: set.step }),
    });
    left -= set.secs / 3600;
    easy -= 1;
  });

  const steady = (h, isLong) => {
    const secs = Math.max(MIN_SESSION_HOURS * 3600, toFiveMin(h));
    out.push({
      sport, key: isLong ? 'long' : 'easy', hard: false, isLong, main: isLong && main,
      plannedDuration: secs, targetTss: steadyLoad(secs),
    });
  };

  if (easy > 0 && left > 0) {
    const cap = LONG_CAP[sport][level];
    const withLong = allowLong && count >= 2;
    const weights = withLong ? easy + 0.8 : easy;
    let long = withLong ? Math.min(cap, (left * 1.8) / weights) : 0;
    let each = withLong && easy > 1 ? (left - long) / (easy - 1) : left / easy;
    const easyCap = EASY_CAP[sport][level];
    if (withLong && each > easyCap) long = Math.min(cap, left - easyCap * (easy - 1));
    each = Math.min(each, easyCap);
    if (withLong && easy === 1) long = Math.min(cap, left);
    if (withLong) steady(long, true);
    for (let i = withLong ? 1 : 0; i < easy; i += 1) steady(each, false);
  }
  return out;
}

/** Fewer sessions when the hours would leave each one too short to be worth it. */
function sessionCounts(plan, hours, { reduce = 0, maxPerSport = 7 } = {}) {
  const counts = new Map();
  plan.forEach((s) => {
    const mine = hours * s.share;
    const most = Math.max(1, Math.floor(mine / MIN_SESSION_HOURS));
    const wanted = s.sessions > 3 ? s.sessions - reduce : s.sessions;
    counts.set(s.sport, Math.max(1, Math.min(wanted, most, maxPerSport)));
  });
  return counts;
}

/**
 * Build the plan.
 *
 * @param {object} o
 * @param {string} o.startDate, o.raceDate       'YYYY-MM-DD'
 * @param {string} o.raceName
 * @param {string} o.raceSport                   run | bike | swim | triathlon | other
 * @param {'short'|'medium'|'long'} o.raceLength
 * @param {string} o.level                       one of LEVELS
 * @param {number} o.minHours, o.maxHours        a normal week, all sports together
 * @param {number|null} o.currentHours           what the athlete trains now
 * @param {number} o.ramp, o.recoveryEvery
 * @param {Array<{sport: string, share: number, sessions: number}>} o.sports
 * @param {number[]} o.restDays                  Monday = 0
 * @param {number} o.longDay
 * @param {Array<{date: string, priority: string}>} [o.otherRaces]
 * @param {boolean} [o.tests]                    suggest lactate tests
 * @param {string|null} [o.lastTestDate]
 * @param {(s: object) => string} [o.titleOf]    names a session in the athlete's language
 * @returns {object|null} a draft in planDraft's shape
 */
export function buildRacePlanDraft({
  startDate, raceDate, raceName = 'Race', raceSport = 'other', raceLength = 'medium',
  level = 'intermediate', minHours = 4, maxHours = 8, currentHours = null,
  ramp = RAMPS.normal, recoveryEvery = 4, sports = [], restDays = [], longDay = 5,
  otherRaces = [], tests = true, lastTestDate = null, titleOf = defaultTitle, name = null,
} = {}) {
  const start = noon(startDate);
  const race = noon(raceDate);
  const total = weeksToRace(startDate, raceDate);
  if (!start || !race || total < 1 || race < start) return null;

  const chosen = sports.filter((s) => PLAN_SPORTS.includes(s?.sport) && Number(s.share) > 0);
  const shareSum = chosen.reduce((n, s) => n + Number(s.share), 0);
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => !restDays.includes(d));
  if (!chosen.length || !days.length) return null;
  const plan = chosen
    .map((s) => ({
      sport: s.sport,
      share: Number(s.share) / shareSum,
      sessions: Math.max(1, Math.min(days.length, Math.round(Number(s.sessions) || 1))),
    }))
    .sort((a, b) => b.share - a.share);
  const mainSport = plan.some((s) => s.sport === raceSport) ? raceSport : plan[0].sport;

  const top = Math.max(0.5, Number(maxHours) || 0);
  const floor = Math.min(top, Math.max(0.5, Number(minHours) || 0));
  // Start where they are, inside what they asked for.
  let load = Math.min(top, Math.max(floor, Number(currentHours) || 0));

  const monday = addDays(start, -dayOf(start));
  const phases = layOutPhases(total, level);
  const firstPeak = phases.findIndex((p) => p === 'peak' || p === 'taper' || p === 'race');

  // Which weeks carry a test: the first one when the last test is old, then
  // the recovery week nearest to every eight weeks — rested legs, honest curve.
  let sinceTest = lastTestDate && noon(lastTestDate)
    ? Math.max(0, daysBetween(noon(lastTestDate), monday) / 7)
    : Infinity;

  // What the weeks really came to. The hours asked for may not fit in the
  // sessions, and a taper cut from hours nobody trained is no taper.
  let done = 0;
  let loading = 0;
  let sinceRecovery = 0;
  const phaseWeek = {};
  const weeks = phases.map((stage, i) => {
    const weekStart = addDays(monday, i * 7);
    const isRace = stage === 'race';
    const phase = isRace ? 'taper' : stage;
    const isRecovery = recoveryEvery > 0 && i < firstPeak
      && sinceRecovery >= recoveryEvery - 1 && i !== firstPeak - 1;

    let hours;
    const from = done > 0 ? Math.min(load, done) : load;
    if (isRecovery) {
      hours = from * 0.6;
      sinceRecovery = 0;
    } else if (stage === 'base' || stage === 'build') {
      if (loading > 0) load = Math.min(top, load * (1 + ramp));
      loading += 1;
      sinceRecovery += 1;
      hours = load;
    } else if (stage === 'peak') hours = from * 0.88;
    else if (stage === 'taper') hours = from * (phases[i + 1] === 'taper' ? 0.75 : 0.58);
    else hours = from * 0.38;

    // ── Races inside this week ──
    const raceDay = isRace ? dayOf(race) : null;
    const small = (otherRaces || []).map((r) => {
      const d = noon(r?.date);
      const offset = d ? daysBetween(weekStart, d) : -1;
      return { offset, priority: r?.priority };
    }).filter((r) => r.offset >= 0 && r.offset <= 6 && !(isRace && r.offset >= raceDay));
    if (small.some((r) => r.priority === 'B') && !isRace) hours *= 0.85;

    const firstDay = i === 0 ? dayOf(start) : 0;
    const open = days.filter((d) => d >= firstDay
      && (raceDay == null || d < raceDay)
      && !small.some((r) => r.offset === d));
    const eveOf = [
      ...small.map((r) => r.offset - 1),
      ...(raceDay != null ? [raceDay - 1] : []),
    ];
    // Fewer days to train on is fewer hours, not the same hours crammed in.
    if (days.length > 0) hours *= Math.min(1, open.length / days.length + (isRace ? 0.35 : 0));

    phaseWeek[phase] = isRecovery ? phaseWeek[phase] || 0 : (phaseWeek[phase] || 0) + 1;

    let sessions = [];
    if (open.length > 0) {
      const counts = sessionCounts(plan, hours, {
        reduce: isRecovery || phase === 'taper' ? 1 : 0,
        maxPerSport: open.length,
      });
      const totalSessions = [...counts.values()].reduce((a, b) => a + b, 0);

      const wantsTest = tests && !isRace && phase !== 'taper'
        && i < total - NO_TEST_LAST_WEEKS
        && ((i <= 1 && sinceTest >= RETEST_WEEKS) || (isRecovery && sinceTest >= RETEST_WEEKS - 2));

      let hardCount = isRecovery ? 0 : HARD_PER_WEEK[level][phase];
      if (isRace) hardCount = raceDay >= 4 ? 1 : 0;
      else hardCount -= small.length + (wantsTest && !isRecovery ? 1 : 0);
      hardCount = Math.max(0, Math.min(hardCount, Math.floor(totalSessions / 2), Math.ceil(open.length / 2)));

      const hard = pickHard({
        plan, counts, hardCount, raceSport, weekIndex: i,
        keys: phase === 'taper' ? ['threshold', 'vo2'] : KEY_SESSIONS[raceLength][phase],
      });

      plan.forEach((s) => {
        const mine = sessionsForSport({
          sport: s.sport,
          hours: hours * s.share,
          count: counts.get(s.sport),
          hard: hard.filter((h) => h.sport === s.sport),
          level,
          // One more repeat every other week of the phase, back to the start
          // when the phase changes; the taper keeps the pace and drops the reps.
          step: phase === 'taper' ? -1 : Math.min(2, Math.floor(((phaseWeek[phase] || 1) - 1) / 2)),
          allowLong: !isRecovery && phase !== 'taper' && !small.some((r) => r.offset >= 5),
          main: s.sport === mainSport,
        });
        sessions.push(...mine);
      });

      if (wantsTest) {
        // The test takes an easy session's place instead of adding a day.
        const own = sessions.findIndex((x) => x.sport === mainSport && x.key === 'easy');
        const swap = own >= 0 ? own : sessions.findIndex((x) => x.key === 'easy');
        if (swap >= 0) sessions.splice(swap, 1);
        sessions.push({
          sport: 'lactate', key: 'test', hard: true, isLong: false,
          plannedDuration: 3600, targetTss: 60, testSport: mainSport,
        });
        sinceTest = 0;
      }
      sessions = placeWeek(sessions, { days: open, longDay, eveOf });
    }
    sinceTest += 1;
    if (!isRecovery && (stage === 'base' || stage === 'build')) {
      done = Math.max(done, sessions.reduce((n, x) => n + x.plannedDuration, 0) / 3600);
    }

    return {
      index: i,
      startDate: localCalendarDateKey(weekStart),
      phase,
      isRecovery,
      label: isRace ? 'Race week' : isRecovery ? 'Recovery' : { base: 'Base', build: 'Build', peak: 'Peak', taper: 'Taper' }[phase],
      sessions: sessions.map((s, n) => ({ ...s, id: `w${i}-${s.sport}-${n}`, title: titleOf(s) })),
    };
  });

  return {
    id: `race-${localCalendarDateKey(race)}-${total}w`,
    kind: 'race',
    name: name || raceName,
    sport: mainSport,
    sports: plan,
    startDate: localCalendarDateKey(start),
    race: { name: raceName, date: localCalendarDateKey(race), sport: raceSport },
    level,
    weeks,
    createdAt: new Date().toISOString(),
    committedAt: null,
  };
}

/**
 * What the athlete should know before believing the plan.
 *
 * @returns {Array<{ code: string, values?: object }>}
 */
export function planWarnings(draft, { minHours, maxHours, currentHours } = {}) {
  if (!draft?.weeks?.length) return [];
  const out = [];
  const hoursOf = (w) => w.sessions.reduce((s, x) => s + x.plannedDuration, 0) / 3600;
  const peak = Math.max(...draft.weeks.map(hoursOf));
  const now = Number(currentHours) || 0;
  if (now > 0 && Number(minHours) > now * 1.3) {
    out.push({ code: 'startsHigh', values: { min: Number(minHours), now: round1(now) } });
  }
  const loadingWeeks = draft.weeks.filter((w) => !w.isRecovery && (w.phase === 'base' || w.phase === 'build'));
  // The hours asked for do not fit in the sessions: more of them, not longer.
  if (loadingWeeks.length && loadingWeeks.every((w) => hoursOf(w) < Number(minHours) * 0.9)) {
    out.push({ code: 'needsSessions', values: { hours: round1(peak) } });
  } else if (loadingWeeks.length >= 2 && peak < Number(maxHours) * 0.85) {
    out.push({ code: 'belowMax', values: { hours: round1(peak), max: Number(maxHours) } });
  }
  return out;
}

export function defaultTitle(s) {
  if (s.key === 'test') return 'Lactate test';
  return `${s.sport} ${s.key}`;
}
