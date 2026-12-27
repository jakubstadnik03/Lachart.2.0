/**
 * The interval sets a race plan is made of.
 *
 * A set is stored in the draft as sport + key + level + step, not as finished
 * steps: forty weeks of drafts live in localStorage, and four fields say the
 * same thing as forty objects. The steps are built when the plan is committed,
 * in the workout builder's own vocabulary, so a planned session opens, edits
 * and reaches the watch like one made by hand.
 */

const LEVEL_INDEX = { beginner: 0, intermediate: 1, advanced: 2, elite: 3 };

/** reps per level; work and rest in seconds, or metres for swimming. */
const SETS = {
  bike: {
    tempo: { reps: [2, 2, 3, 3], work: 720, rest: 240, target: { type: 'percent_lt2', value: 90 } },
    threshold: { reps: [3, 4, 4, 5], work: 480, rest: 180, target: { type: 'lt2' } },
    vo2: { reps: [3, 4, 5, 6], work: 240, rest: 240, target: { type: 'zone', value: 5 } },
  },
  run: {
    tempo: { reps: [2, 2, 3, 3], work: 600, rest: 120, target: { type: 'percent_lt2', value: 90 } },
    threshold: { reps: [2, 3, 4, 4], work: 480, rest: 120, target: { type: 'lt2' } },
    vo2: { reps: [4, 5, 5, 6], work: 180, rest: 150, target: { type: 'zone', value: 5 } },
  },
  swim: {
    tempo: { reps: [4, 5, 6, 8], metres: 200, rest: 20, target: { type: 'percent_lt2', value: 90 } },
    threshold: { reps: [8, 8, 10, 14], metres: 100, rest: 20, target: { type: 'lt2' }, perStep: 2 },
    vo2: { reps: [10, 10, 12, 16], metres: 50, rest: 30, target: { type: 'zone', value: 5 }, perStep: 2 },
  },
};

const WARMUP = {
  time: [[1, 2], [1, 2, 2, 3], [1, 2, 2, 3], [1, 2, 2, 3]],
  seconds: [600, 900, 900, 1200],
  metres: [300, 400, 400, 400],
};
const COOLDOWN = { seconds: [300, 600, 600, 600], metres: [200, 200, 200, 200] };

/** The builder's own estimate for a swim: two minutes per hundred. */
const swimSeconds = (m) => Math.round(m * 1.2);

/** Intensity relative to threshold — load is time × intensity². */
const INTENSITY = { easy: 0.7, warm: 0.6, tempo: 0.9, threshold: 1, vo2: 1.12 };
const tssOf = (secs, intensity) => (secs / 3600) * intensity * intensity * 100;

export const steadyLoad = (secs) => Math.round(tssOf(secs, INTENSITY.easy));

function resolve({ sport, key, level, step = 0 }) {
  const spec = SETS[sport]?.[key];
  if (!spec) return null;
  const lv = LEVEL_INDEX[level] ?? 1;
  const least = Math.min(2, spec.reps[0]);
  const reps = Math.max(least, spec.reps[lv] + step * (spec.perStep || 1));
  const swim = spec.metres != null;
  const work = swim ? swimSeconds(spec.metres) : spec.work;
  const warm = swim ? swimSeconds(WARMUP.metres[lv]) : WARMUP.seconds[lv];
  const cool = swim ? swimSeconds(COOLDOWN.metres[lv]) : COOLDOWN.seconds[lv];
  return { spec, lv, reps, swim, work, warm, cool };
}

export function setSeconds(session) {
  const r = resolve(session);
  return r ? r.warm + r.cool + r.reps * (r.work + r.spec.rest) : 0;
}

export function setLoad(session) {
  const r = resolve(session);
  if (!r) return 0;
  return Math.round(
    tssOf(r.warm + r.cool + r.reps * r.spec.rest, INTENSITY.warm)
    + tssOf(r.reps * r.work, INTENSITY[session.key]),
  );
}

/** "4×8 min" or "8×100 m". Null for a session without repeats. */
export function setLabel(session) {
  const r = resolve(session);
  if (!r) return null;
  return r.swim ? `${r.reps}×${r.spec.metres} m` : `${r.reps}×${Math.round(r.work / 60)} min`;
}

let seq = 0;
const uid = (prefix) => { seq += 1; return `${prefix}-${Date.now()}-${seq}`; };

/** A named ramp of steps — the shape the builder's warm-up block has. */
function ramp(kind, zones, total, swim) {
  const blockId = uid('blk');
  return zones.map((z) => {
    const base = { clientId: uid('rp'), blockId, blockKind: kind, stepType: kind, powerTarget: { type: 'zone', value: z } };
    if (!swim) return { ...base, durationSeconds: Math.round(total / zones.length) };
    const metres = Math.max(25, Math.round(total / zones.length / 25) * 25);
    return { ...base, durationType: 'distance', distanceMeters: metres, durationSeconds: swimSeconds(metres) };
  });
}

/** The workout behind a planned race-plan session, or null when there is none. */
export function buildRaceSteps(session) {
  const total = Number(session?.plannedDuration) || 0;
  if (session?.key === 'easy' || session?.key === 'long') {
    if (total < 600) return null;
    const settle = 300;
    return [
      { clientId: uid('rp'), stepType: 'warmup', durationSeconds: settle, powerTarget: { type: 'zone', value: 1 } },
      { clientId: uid('rp'), stepType: 'work', durationSeconds: total - settle, powerTarget: { type: 'zone', value: 2 } },
    ];
  }
  const r = resolve(session || {});
  if (!r) return null;
  const groupId = uid('grp');
  const work = r.swim
    ? { durationType: 'distance', distanceMeters: r.spec.metres, durationSeconds: r.work }
    : { durationSeconds: r.work };
  return [
    ...ramp('warmup', WARMUP.time[r.lv], r.swim ? WARMUP.metres[r.lv] : r.warm, r.swim),
    { clientId: uid('rp'), groupId, isGroupHeader: true, groupRepeat: r.reps, stepType: 'work', ...work, powerTarget: { ...r.spec.target } },
    r.swim
      ? { clientId: uid('rp'), groupId, stepType: 'rest', durationSeconds: r.spec.rest, powerTarget: { type: 'open' } }
      : { clientId: uid('rp'), groupId, stepType: 'recovery', durationSeconds: r.spec.rest, powerTarget: { type: 'zone', value: 1 } },
    ...ramp('cooldown', [2, 1], r.swim ? COOLDOWN.metres[r.lv] : r.cool, r.swim),
  ];
}
