/**
 * Repeating a planned workout: every day, every week or every other week, up
 * to a chosen day.
 *
 * Each repetition is a real planned workout of its own rather than a rule the
 * calendar expands. That is what lets one of them be moved, skipped, paired
 * with a ride or pushed to a watch without touching the rest. What ties them
 * together is `seriesId`, so "this one and the following" can still be found.
 */

/** More than a year of weeks, two months of days — past that it is a typo. */
export const MAX_REPEATS = 60;

/** Days between repetitions; 0 = does not repeat. */
export const REPEAT_EVERY = [0, 1, 7, 14];

/** What a copy takes from the original. Status, pairing and sync state stay behind. */
const COPIED_FIELDS = [
  'startTime', 'sport', 'title', 'description', 'steps', 'coachNotes', 'comment',
  'targetTss', 'plannedDuration', 'plannedDistance', 'isLactateTest', 'category', 'templateId',
];

/** What "change the following too" writes. An emptied field has to go out as empty, not missing. */
const SHARED_FIELDS = {
  startTime: null, sport: undefined, title: undefined, description: '', steps: [], coachNotes: '',
  comment: '', targetTss: null, plannedDuration: null, plannedDistance: null, category: null,
};

const pad = (n) => String(n).padStart(2, '0');

/**
 * The calendar day a plan sits on, as YYYY-MM-DD.
 *
 * The server hands back midnight UTC. Read through local getters that is the
 * day before anywhere west of Greenwich, so a string keeps its own first ten
 * characters.
 */
export function planDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A day key moved by whole days. UTC arithmetic, so no daylight-saving hour to lose. */
export function addDays(dateKey, days) {
  const key = planDateKey(dateKey);
  if (!key) return '';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The days the copies land on: after the original, up to and including `until`. */
export function repeatDates(dateKey, every, until) {
  const start = planDateKey(dateKey);
  const end = planDateKey(until);
  const step = Number(every);
  if (!start || !end || !(step > 0)) return [];
  const out = [];
  for (let day = addDays(start, step); day <= end && out.length < MAX_REPEATS; day = addDays(day, step)) {
    out.push(day);
  }
  return out;
}

/** The same weekday for the next `weeks` weeks. */
export function weeklyDates(dateKey, weeks) {
  return repeatDates(dateKey, 7, addDays(dateKey, 7 * weeks));
}

/** Where the end date starts out: two weeks of days, eight weeks of weeks. */
export function defaultUntil(dateKey, every) {
  const step = Number(every);
  if (!(step > 0)) return '';
  return addDays(dateKey, step === 1 ? 14 : 56);
}

export function newSeriesId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function repeatPayload(plan, date, seriesId) {
  const next = { date, seriesId };
  COPIED_FIELDS.forEach((f) => {
    if (plan?.[f] !== undefined && plan[f] !== null) next[f] = plan[f];
  });
  return next;
}

export function sharedPayload(plan) {
  const next = {};
  Object.entries(SHARED_FIELDS).forEach(([f, empty]) => {
    const v = plan?.[f] ?? empty;
    if (v !== undefined) next[f] = v;
  });
  return next;
}

/** The rest of the series: later days, not done and not skipped. */
export function followingInSeries(plans, plan) {
  const day = planDateKey(plan?.date);
  if (!plan?.seriesId || !day) return [];
  return (Array.isArray(plans) ? plans : [])
    .filter((p) => p?.seriesId === plan.seriesId
      && String(p._id) !== String(plan._id)
      && (p.status || 'planned') === 'planned'
      && !p.completedTrainingId
      && planDateKey(p.date) > day)
    .sort((a, b) => planDateKey(a.date).localeCompare(planDateKey(b.date)));
}

/** Days that already hold this very session, so pressing twice does not double the plan. */
export function takenDays(plans, plan) {
  const title = String(plan?.title || '').trim();
  return new Set((Array.isArray(plans) ? plans : [])
    .filter((p) => String(p?.title || '').trim() === title && p?.sport === plan?.sport)
    .map((p) => planDateKey(p.date)));
}
