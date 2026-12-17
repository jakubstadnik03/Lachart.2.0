/**
 * Session verdict — how a finished session went, in the athlete's own lactate
 * zones, and a 0–100 score for how well it matched the plan.
 *
 * "Plan: 60 min below LT1. Done: 52 min below LT1, 8 min between LT1 and LT2."
 * Below LT1 is zones 1–2, LT1–LT2 is zone 3 and above LT2 is zones 4–5: the
 * profile's zone table starts zone 3 at LT1 and zone 4 at LT2, the same rule
 * utils/zoneContext uses.
 *
 * The score is half duration (did the session last as long as planned) and
 * half intensity (an easy plan stays below LT1; a hard plan spends real time
 * above it). No plan, or a lactate test, gets the breakdown and no score:
 * there is nothing to score it against.
 *
 * Pure: tested in sessionVerdict.test.js.
 */
import { activityCalendarDateKey, localCalendarDateKey } from './calendarDateKeys';
import { pairPlannedWithActivities } from './calendarDayOrdering';
import { completedSecs } from './completedSessionStats';
import { isHardPlan } from './dailyCoachCard';
import { plannedWorkoutDurationSecs } from './plannedDuration';
import { sportKey } from './morningReadiness';

export const VERDICT_BANDS = { onPlan: 85, good: 65, partial: 45 };

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** Duration against the plan: 90–115 % is full marks; short costs more than long. */
export function durationScore(actualSec, plannedSec) {
  if (!(actualSec > 0) || !(plannedSec > 0)) return null;
  const r = actualSec / plannedSec;
  if (r >= 0.9 && r <= 1.15) return 100;
  if (r < 0.9) return Math.round(clamp(100 - (0.9 - r) * 200));
  return Math.round(clamp(100 - (r - 1.15) * 90, 60));
}

/**
 * Intensity against the plan's intent.
 *  - easy: the share below LT1; 95 % or more is full marks, half of it none.
 *  - hard: the share above LT1; 15 % of the session is enough to have done
 *    the work (the rest is warm-up, recoveries and cool-down).
 */
export function intensityScore(split, intent) {
  const total = split.below + split.between + split.above;
  if (!(total > 0)) return null;
  if (intent === 'easy') return Math.round(clamp(((split.below / total) - 0.5) / 0.45 * 100));
  if (intent === 'hard') return Math.round(clamp(((split.between + split.above) / total) / 0.15 * 100));
  return null;
}

/** z1..z5 seconds → below LT1 / LT1–LT2 / above LT2. */
export function splitFromZones(zones) {
  if (!zones) return null;
  const z = (k) => Math.max(0, Number(zones[k]) || 0);
  const split = { below: z('z1') + z('z2'), between: z('z3'), above: z('z4') + z('z5') };
  return split.below + split.between + split.above > 0 ? split : null;
}

export function bandFor(score) {
  if (score == null) return null;
  if (score >= VERDICT_BANDS.onPlan) return 'onPlan';
  if (score >= VERDICT_BANDS.good) return 'good';
  if (score >= VERDICT_BANDS.partial) return 'partial';
  return 'off';
}

/** What the plan asked for. */
export function planIntent(plan) {
  if (!plan) return null;
  if (plan.isLactateTest) return 'test';
  return isHardPlan(plan) ? 'hard' : 'easy';
}

/**
 * The session the Home slide talks about: the latest of today, else the
 * latest of yesterday (the morning after is when an athlete looks back), with
 * the plan it was paired to by the calendar's own rule.
 *
 * @returns {null | { activity, plan, dayKey, sport, when:'today'|'yesterday' }}
 */
export function pickRecentSession({ activities = [], plannedWorkouts = [], now = new Date() } = {}) {
  const today = localCalendarDateKey(now);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const yesterday = localCalendarDateKey(y);

  for (const [dayKey, when] of [[today, 'today'], [yesterday, 'yesterday']]) {
    const acts = (activities || []).filter((a) => activityCalendarDateKey(a) === dayKey && sportKey(a?.sport));
    if (!acts.length) continue;
    const latest = acts.reduce((best, a) => {
      const t = new Date(a?.date ?? a?.timestamp ?? a?.startDate ?? 0).getTime() || 0;
      const bt = new Date(best?.date ?? best?.timestamp ?? best?.startDate ?? 0).getTime() || 0;
      return t >= bt ? a : best;
    }, acts[0]);
    const plans = (plannedWorkouts || [])
      .filter((p) => String(p?.date || '').slice(0, 10) === dayKey && p?.status !== 'skipped')
      .map((p) => (p._id ? p : { ...p, _id: p.id }));
    const { pwToAct } = pairPlannedWithActivities(plans, acts);
    let plan = null;
    pwToAct.forEach((act, pwId) => {
      if (act === latest) plan = plans.find((p) => String(p._id) === String(pwId)) || null;
    });
    return { activity: latest, plan, dayKey, sport: sportKey(latest.sport), when };
  }
  return null;
}

/**
 * @param {{ activity, plan?, zones?: {z1..z5} }} input  zones in seconds, for the session's sport and day
 * @returns {{
 *   actualSec:number, plannedSec:number|null, intent:'easy'|'hard'|'test'|null,
 *   split: null | { below, between, above },
 *   score:number|null, band:'onPlan'|'good'|'partial'|'off'|null,
 *   parts: { duration:number|null, intensity:number|null },
 * }}
 */
export function buildSessionVerdict({ activity, plan = null, zones = null } = {}) {
  const actualSec = Math.round(completedSecs(activity) || 0);
  const intent = planIntent(plan);
  const plannedSec = plan ? Math.round(plannedWorkoutDurationSecs(plan, actualSec) || 0) || null : null;
  const split = splitFromZones(zones);

  const duration = intent && intent !== 'test' ? durationScore(actualSec, plannedSec) : null;
  const intensity = intent && intent !== 'test' && split ? intensityScore(split, intent) : null;

  let score = null;
  if (duration != null && intensity != null) score = Math.round(0.5 * duration + 0.5 * intensity);
  else if (duration != null) score = Math.round(duration);

  return {
    actualSec,
    plannedSec,
    intent,
    split,
    score,
    band: bandFor(score),
    parts: { duration, intensity },
  };
}

/** "52 min" or "1 h 07" — the slide's one duration format. */
export function formatMinutes(sec) {
  const m = Math.round((Number(sec) || 0) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
