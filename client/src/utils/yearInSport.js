/**
 * When the yearly story offers itself, and which pages it has.
 *
 * It opens by itself once, in January, on the athlete's own Home. Whether it
 * was seen is kept on the account (onboarding.yearInSportSeen), because logout
 * wipes localStorage and the phone never knew about the web; the local copy
 * covers the moment before that save returns.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** A brand-new account has its own welcome; its first days are not a year. */
const MIN_ACCOUNT_AGE_DAYS = 3;

/** The year people look back on: the last one that is over. */
export const storyYear = (now = new Date()) => now.getFullYear() - 1;

const key = (userId, year) => `yearInSport:${userId}:${year}`;

export function readStoryState(userId, year) {
  try {
    return JSON.parse(localStorage.getItem(key(userId, year)) || '{}') || {};
  } catch {
    return {};
  }
}

export function writeStoryState(userId, year, patch) {
  try {
    localStorage.setItem(key(userId, year), JSON.stringify({ ...readStoryState(userId, year), ...patch }));
  } catch {
    /* private mode: it may offer itself once more */
  }
}

/** @returns {{ card: boolean, autoOpen: boolean, year: number }} */
export function storyOffer({ user, ownDashboard, impersonating = false, search = '', now = new Date() }) {
  const year = storyYear(now);
  const none = { card: false, autoOpen: false, year };
  if (!user?._id || !ownDashboard || now.getMonth() !== 0) return none;
  const created = user.createdAt ? new Date(user.createdAt).getTime() : 0;
  if (created && now.getTime() - created < MIN_ACCOUNT_AGE_DAYS * DAY_MS) return none;
  const state = readStoryState(user._id, year);
  const seen = state.seen || Number(user.onboarding?.yearInSportSeen) >= year;
  return {
    year,
    card: !state.dismissed,
    // A link that asks for something else on Home came first.
    autoOpen: !seen && !impersonating && !/[?&]open/i.test(search),
  };
}

/** Pages with nothing to say are left out. */
export function storySlides(story) {
  if (!story?.hasStory) return [];
  const { totals, sports, records, lactate } = story;
  return [
    'intro',
    totals.seconds > 0 && 'hours',
    records.week?.days && 'week',
    totals.activeDays > 0 && 'days',
    sports.length > 1 && 'sports',
    sports.some((s) => s.avgPower || s.avgPaceSec || s.avgHr) && 'averages',
    Boolean(records.longest) && 'records',
    story.fitness?.length > 0 && 'fitness',
    Boolean(lactate && (lactate.tests || lactate.samples)) && 'lactate',
    Boolean(trendThreshold(story)) && 'thresholds',
    'end',
  ].filter(Boolean);
}

/** The threshold worth drawing first: one that moved, then the most tested. */
export function headlineThreshold(story) {
  const list = story?.lactate?.thresholds || [];
  return list.find((t) => t.first) || list[0] || null;
}

/** A threshold with a line to draw: two tests, or a test and what training says since. */
export function trendThreshold(story) {
  const list = (story?.lactate?.thresholds || []).filter((t) => t.history?.length);
  return list.find((t) => t.estimate) || list.find((t) => t.history.length > 1) || null;
}
