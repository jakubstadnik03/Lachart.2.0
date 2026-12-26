/**
 * A stepped warm-up, cool-down or build as ONE thing.
 *
 * It is stored as ordinary steps that share a blockId, because that is what
 * the watch exports, the totals and the execution page read. But nobody plans
 * "5:00 at 120, 5:00 at 150, 5:00 at 180": they plan "warm up in three steps,
 * 120 to 180". So the description — how many, how long, from, to — is read off
 * the steps, and an edit to it writes the steps back.
 *
 * Reading it off the steps rather than storing it beside them means the two
 * cannot disagree, and that sessions saved before this existed get the box too.
 *
 * Pure: `resolve(target)` turns a target into watts (or seconds of pace) and is
 * supplied by the caller, who knows the athlete.
 */

export const RAMP_MIN_STEPS = 2;
export const RAMP_MAX_STEPS = 12;

const clampCount = (n) => Math.max(RAMP_MIN_STEPS, Math.min(RAMP_MAX_STEPS, Math.round(Number(n) || 0)));

const known = (v) => (Number.isFinite(v) && v > 0 ? v : null);

const isPlainZone = (t) => t?.type === 'zone' && Number(t.value) > 0 && !(Number(t.override) > 0) && !t.useRange;

const isDistance = (s) => s?.durationType === 'distance' && Number(s.distanceMeters) > 0;

const lengthOf = (s) => (isDistance(s) ? Number(s.distanceMeters) : Number(s?.durationSeconds) || 0);

/** The i-th of n evenly spread values from a to b. */
const along = (a, b, i, n) => (n > 1 ? a + ((b - a) * i) / (n - 1) : b);

/**
 * What the box shows for a run of steps.
 *
 * @returns {null | {count, from, to, each, byDistance, zoned, even}}
 *   `from`/`to` are in the resolver's unit, null when it cannot tell.
 *   `even` is false once a step inside has been tuned by hand: its ends and
 *   length no longer describe it, so it has to be shown step by step.
 */
export function readRamp(members, resolve) {
  if (!Array.isArray(members) || members.length < RAMP_MIN_STEPS) return null;
  const n = members.length;
  const first = members[0];
  const last = members[n - 1];
  const values = members.map((m) => known(resolve(m.powerTarget)));
  const [from, to] = [values[0], values[n - 1]];

  const sameShape = members.every((m) => (
    m.stepType === first.stepType
    && isDistance(m) === isDistance(first)
    && lengthOf(m) === lengthOf(first)
  ));

  const zoned = members.every((m) => isPlainZone(m.powerTarget));
  const zonesOnLine = zoned && members.every((m, i) => (
    Number(m.powerTarget.value) === Math.round(along(Number(first.powerTarget.value), Number(last.powerTarget.value), i, n))
  ));
  // One unit of slack: the values were rounded when they were written.
  const valuesOnLine = from != null && to != null
    && values.every((v, i) => v != null && Math.abs(v - along(from, to, i, n)) <= 1);

  return {
    count: n,
    from,
    to,
    each: lengthOf(first),
    byDistance: isDistance(first),
    zoned,
    even: sameShape && (zonesOnLine || valuesOnLine),
  };
}

/** "Warmup 3" keeps its number honest when the count changes; other labels are left alone. */
const relabel = (label, i) => (typeof label === 'string' ? label.replace(/\s\d+$/, ` ${i + 1}`) : label);

/**
 * The same block with its description changed.
 *
 * Zones stay zones until somebody types a number. A coach's template that says
 * Z1 to Z3 has to go on meaning the next athlete's Z1 to Z3, so changing only
 * the number of steps or their length must not bake one rider's watts into it.
 *
 * @param {Array} members  the block's steps, in order
 * @param {{count?, each?, from?, to?, even?}} patch
 *   `even: true` puts a hand-tuned block back on a straight line.
 * @param {{resolve, nextId, isPace?, estimateSeconds?}} opts
 */
export function writeRamp(members, patch, { resolve, nextId, isPace = false, estimateSeconds = null }) {
  const now = readRamp(members, resolve);
  if (!now) return members;
  const count = patch.count != null ? clampCount(patch.count) : now.count;
  const first = members[0];
  const last = members[members.length - 1];

  const out = Array.from({ length: count }, (_, i) => {
    if (members[i]) return { ...members[i] };
    // A step that did not exist: like its neighbours, without their notes.
    const copy = { ...last, clientId: nextId() };
    delete copy.notes;
    return copy;
  });

  const newEnds = patch.from != null || patch.to != null;
  const redraw = newEnds || patch.even || (count !== now.count && now.even);
  if (redraw) {
    if (!newEnds && isPlainZone(first.powerTarget) && isPlainZone(last.powerTarget)) {
      out.forEach((s, i) => {
        s.powerTarget = {
          type: 'zone',
          value: Math.round(along(Number(first.powerTarget.value), Number(last.powerTarget.value), i, count)),
        };
      });
    } else {
      const from = known(patch.from) ?? now.from;
      const to = known(patch.to) ?? now.to;
      const target = (v) => ({ type: isPace ? 'pace' : 'watts', value: Math.round(v) });
      if (from != null && to != null) {
        out.forEach((s, i) => { s.powerTarget = target(along(from, to, i, count)); });
      } else {
        // A runner without a threshold: one end is known, the other is not, and
        // a line cannot be drawn to a guess. Write the end that was given.
        if (from != null) out[0].powerTarget = target(from);
        if (to != null) out[count - 1].powerTarget = target(to);
      }
    }
  }

  const each = known(patch.each) ?? (patch.even ? now.each : null);
  out.forEach((s, i) => {
    if (patch.even) s.stepType = first.stepType;
    if (each) {
      if (now.byDistance) {
        s.durationType = 'distance';
        s.distanceMeters = Math.round(each);
      } else {
        s.durationType = 'time';
        delete s.distanceMeters;
        s.durationSeconds = Math.round(each);
      }
    }
    // A distance step carries the time it takes, for the chart and the totals.
    if (isDistance(s) && estimateSeconds) {
      s.durationSeconds = estimateSeconds(s.distanceMeters, s.powerTarget) || s.durationSeconds;
    }
    if (s.label) s.label = relabel(s.label, i);
  });
  return out;
}

/** Which kind of block a generated ramp is, so the box and the chart can name it. */
export function rampKind(stepType, from, to, isPace = false) {
  if (stepType === 'warmup') return 'warmup';
  if (stepType === 'cooldown') return 'cooldown';
  const harder = isPace ? to < from : to > from;
  return harder ? 'rampup' : 'rampdown';
}

/**
 * Ramps saved the old way, as a repeat block that repeats once.
 *
 * "15 min build" and the progressive-ramp form used to make those, with the
 * description on the header — and the server dropped the description, so the
 * session came back as "Repeat 1×" with loose steps in it. A block that repeats
 * once and climbs or falls in even steps is a ramp and nothing else.
 */
export function adoptOldRamps(steps, { resolve, nextId, isPace = false }) {
  if (!Array.isArray(steps)) return steps;
  const groups = new Map();
  steps.forEach((s) => {
    if (!s?.groupId) return;
    if (!groups.has(s.groupId)) groups.set(s.groupId, []);
    groups.get(s.groupId).push(s);
  });

  const kinds = new Map();
  groups.forEach((members, gid) => {
    const header = members.find((m) => m.isGroupHeader) || members[0];
    if ((header.groupRepeat || 1) !== 1 || members[0].blockKind === 'intervals') return;
    const ramp = readRamp(members, resolve);
    if (!ramp?.even || ramp.from == null || ramp.to == null || Math.abs(ramp.from - ramp.to) < 2) return;
    kinds.set(gid, { blockId: nextId(), blockKind: rampKind(members[0].stepType, ramp.from, ramp.to, isPace) });
  });
  if (!kinds.size) return steps;

  return steps.map((s) => {
    const block = kinds.get(s?.groupId);
    if (!block) return s;
    const next = { ...s, ...block };
    delete next.groupId;
    delete next.isGroupHeader;
    delete next.groupRepeat;
    delete next.rampSpec;
    return next;
  });
}
