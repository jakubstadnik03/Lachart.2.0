/**
 * Turns the laps of a finished session into the steps of a workout template,
 * so "Save as template" on an activity gives back the session that was ridden
 * or run — warm-up, the set, cool-down — rather than an empty builder.
 *
 * It reads the laps the way the title suggestion does (utils/workoutStructure
 * Title): the same intensity classifier decides what was work and what was
 * rest, and the same rounding turns 478 s into an 8-minute rep and 97 m into a
 * 100. Then:
 *
 *  - reps that are the same rep (within 15 % in length and 8 % in target) get
 *    one length and one target, so 5 × 8 min comes out as five identical steps
 *    and not five that differ by a few seconds and watts;
 *  - identical work + recovery pairs are folded into a repeat block, the shape
 *    the builder and every watch export already understand. The last rep of a
 *    set usually has no recovery lap of its own (the cool-down follows), so it
 *    is taken into the block too: a plan reads "5 × (8 min + 3 min)";
 *  - in a session without any recovery lap (a steady ride or a run with 1 km
 *    auto-laps) neighbouring laps at the same effort are one step: nobody
 *    plans an endurance run as ten separate kilometres.
 *
 * Targets are the exact values the athlete held — watts on the bike, pace on
 * foot and in the water (seconds per km / per 100 m, as every pace in the app
 * is stored). A lap with no usable effort (standing rest at the pool wall)
 * gets an open target.
 */
import { classifyLaps } from './lapClassify';
import { lapDurSec, lapDistM, roundDur, roundDist, cv } from './workoutStructureTitle';

const SIMILAR_LENGTH = 0.15;
const SIMILAR_TARGET = 0.08;
const MERGE_TARGET = 0.05;
const MIN_LAP_SEC = 5;

/** 'bike' | 'run' | 'swim' from whatever the activity calls its sport. */
export function templateSportOf(sport) {
  const s = String(sport || '').toLowerCase();
  if (/swim/.test(s)) return 'swim';
  if (/run|walk|hike|trail/.test(s)) return 'run';
  return 'bike';
}

const lapWatts = (l) => {
  const p = Number(l?.power ?? l?.average_watts ?? l?.avgPower ?? l?.averagePower ?? l?.watts);
  return Number.isFinite(p) && p > 0 ? p : null;
};

/** Pace in s/km (run) or s/100 m (swim); null when the lap barely moved. */
function paceOf(sec, metres, sport) {
  if (!(sec > 0) || !(metres > 0)) return null;
  const pace = sport === 'swim' ? sec / (metres / 100) : sec / (metres / 1000);
  // Slower than a walk (run) or than drifting at the wall (swim) is standing
  // still with a lap open, not an effort worth targeting.
  const slowest = sport === 'swim' ? 300 : 900;
  return pace > 0 && pace <= slowest ? pace : null;
}

const roundTarget = (v, sport) => {
  if (v == null) return null;
  if (sport === 'bike') return Math.max(5, Math.round(v / 5) * 5);
  if (sport === 'run') return Math.round(v / 5) * 5;
  return Math.round(v);
};

const close = (a, b, tol) => {
  if (a == null || b == null) return a == null && b == null;
  return Math.abs(a - b) <= tol * Math.max(a, b);
};

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * @param {Array} laps  the activity's laps (Strava, FIT or Garmin shape)
 * @param {{ sport?: string, nextId?: () => string }} [opts]
 * @returns {Array<object>} template steps; empty when the laps say nothing
 */
export function lapsToTemplateSteps(laps, opts = {}) {
  if (!Array.isArray(laps) || laps.length === 0) return [];
  const sport = templateSportOf(opts.sport);
  let idSeq = 0;
  const nextId = typeof opts.nextId === 'function'
    ? opts.nextId
    : () => `lap-${Date.now().toString(36)}-${(idSeq += 1)}`;

  const types = classifyLaps(laps, sport);
  let segs = laps
    .map((l, i) => {
      const s = lapDurSec(l);
      const m = lapDistM(l);
      return { type: types[i], s, m, watts: lapWatts(l) };
    })
    .filter((x) => x.s >= MIN_LAP_SEC);
  if (segs.length === 0) return [];

  const effort = (x) => (sport === 'bike' ? x.watts : paceOf(x.s, x.m, sport));

  // ── Neighbouring laps at one effort are one step ──
  const hasRecovery = segs.some((x) => x.type === 'recovery');
  const merged = [];
  segs.forEach((x) => {
    const prev = merged[merged.length - 1];
    const mergeable = prev && prev.type === x.type
      && (x.type !== 'work' || !hasRecovery)
      && close(effort(prev), effort(x), MERGE_TARGET);
    if (!mergeable) { merged.push({ ...x }); return; }
    const s = prev.s + x.s;
    prev.watts = prev.watts != null && x.watts != null ? (prev.watts * prev.s + x.watts * x.s) / s : null;
    prev.s = s;
    prev.m += x.m;
  });
  segs = merged;

  // ── Time or distance? The same question the title answers ──
  const work = segs.filter((x) => x.type === 'work');
  const isSwim = sport === 'swim';
  const haveDistance = sport !== 'bike' && work.length > 0
    && work.filter((x) => x.m > 0).length >= work.length * 0.6;
  const byDistance = haveDistance
    && (isSwim || work.length < 2 || cv(work.map((x) => x.m)) < cv(work.map((x) => x.s)) * 0.8);
  // In a pool every swum lap is a distance; a rest at the wall stays a time.
  const isDistanceStep = (x) => x.m > 0 && effort(x) != null
    && (isSwim ? byDistance : byDistance && x.type === 'work');

  // ── Same rep, same numbers ──
  const clusters = [];
  segs.forEach((x) => {
    x.dist = isDistanceStep(x);
    x.target = effort(x);
    if (x.type !== 'work' && x.type !== 'recovery') return;
    const len = x.dist ? x.m : x.s;
    const c = clusters.find((cl) => cl.type === x.type && cl.dist === x.dist
      && close(cl.len, len, SIMILAR_LENGTH) && close(cl.target, x.target, SIMILAR_TARGET));
    if (c) {
      c.members.push(x);
      c.len = mean(c.members.map((m) => (m.dist ? m.m : m.s)));
      const ts = c.members.map((m) => m.target).filter((v) => v != null);
      c.target = ts.length ? mean(ts) : null;
    } else {
      clusters.push({ type: x.type, dist: x.dist, len, target: x.target, members: [x] });
    }
  });
  clusters.forEach((c) => {
    const secs = Math.round(mean(c.members.map((m) => m.s)));
    c.members.forEach((m) => {
      if (c.dist) { m.m = roundDist(c.len, isSwim); m.s = secs; } else { m.s = roundDur(c.len); }
      m.target = c.target;
    });
  });

  // ── Steps ──
  const targetFor = (v) => {
    const value = roundTarget(v, sport);
    if (value == null) return { type: 'open' };
    return { type: sport === 'bike' ? 'watts' : 'pace', value };
  };
  const steps = segs.map((x) => {
    const step = {
      stepType: x.type === 'warmup' || x.type === 'cooldown' || x.type === 'recovery' ? x.type : 'work',
      durationSeconds: Math.max(1, x.dist ? Math.round(x.s) : roundDur(x.s) || Math.round(x.s)),
      powerTarget: targetFor(x.target),
    };
    if (x.dist) {
      step.durationType = 'distance';
      step.distanceMeters = x.type === 'work' || x.type === 'recovery' ? x.m : roundDist(x.m, isSwim);
    }
    return step;
  });

  return foldRepeats(steps, nextId);
}

const signature = (s) => JSON.stringify([
  s.stepType, s.durationType || 'time', s.durationType === 'distance' ? s.distanceMeters : s.durationSeconds,
  s.powerTarget?.type, s.powerTarget?.value ?? null,
]);

/** Identical work (+ recovery) runs → one repeat block. */
function foldRepeats(steps, nextId) {
  const out = [];
  let i = 0;
  while (i < steps.length) {
    let folded = false;
    for (const len of [2, 1]) {
      const pattern = steps.slice(i, i + len);
      if (pattern.length < len || pattern[0].stepType !== 'work') continue;
      if (len === 2 && pattern[1].stepType !== 'recovery') continue;
      const sig = pattern.map(signature).join('|');
      let reps = 1;
      while (steps.slice(i + reps * len, i + (reps + 1) * len).map(signature).join('|') === sig) reps += 1;
      let consumed = reps * len;
      // The last rep with no recovery behind it belongs to the set.
      if (len === 2 && reps >= 2 && steps[i + consumed] && signature(steps[i + consumed]) === signature(pattern[0])) {
        reps += 1;
        consumed += 1;
      }
      if (reps < 2) continue;
      const gid = nextId();
      pattern.forEach((s, k) => {
        out.push({
          ...s,
          clientId: nextId(),
          groupId: gid,
          ...(k === 0 ? { isGroupHeader: true, groupRepeat: reps } : {}),
        });
      });
      i += consumed;
      folded = true;
      break;
    }
    if (!folded) {
      out.push({ ...steps[i], clientId: nextId() });
      i += 1;
    }
  }
  return out;
}

/**
 * A first guess at the template's difficulty from the session's category, so
 * the picker starts somewhere sensible. The athlete changes it in one tap.
 */
export function suggestDifficulty(categoryId) {
  const c = String(categoryId || '').toLowerCase();
  if (['vo2max', 'race'].includes(c)) return 'hard';
  if (['tempo', 'lt2', 'hills'].includes(c)) return 'moderate';
  if (['endurance', 'zone2', 'lt1'].includes(c)) return 'easy';
  return 'moderate';
}

export const TEMPLATE_DIFFICULTIES = ['easy', 'moderate', 'hard'];

export default lapsToTemplateSteps;
