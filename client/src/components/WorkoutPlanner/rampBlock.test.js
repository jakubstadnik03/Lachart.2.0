import { readRamp, writeRamp, adoptOldRamps } from './rampBlock';
import {
  buildPaletteSteps, buildPresetSteps, resolveTargetWatts, resolveTargetPace, unitsOf, moveUnitAt, moveStepOrGroup,
  dropRange, addStepAfter, materializeParsedWorkout, barWatts, computeEstTSS, formatTargetLabel,
} from './WorkoutBuilder';

/**
 * A warm-up of four steps was four cards, each with its own arrows, and the
 * arrows walked them through the session one at a time. It is one thing: how
 * many steps, from what to what — and it moves as one.
 */
const CTX = { sport: 'bike', ftp: 300, lt1Power: 220, lt2Power: 300 };
const resolve = (t) => resolveTargetWatts(t, CTX);
let n = 0;
const opts = { resolve, nextId: () => `new-${n += 1}` };
const watts = (steps) => steps.map((s) => s.powerTarget.value);
const step = (id, extra = {}) => ({
  clientId: id, stepType: 'work', durationSeconds: 300, powerTarget: { type: 'zone', value: 3 }, ...extra,
});
const ramp = (id, values, extra = {}) => values.map((v, i) => step(`${id}${i}`, {
  stepType: 'warmup', blockId: id, blockKind: 'warmup', powerTarget: { type: 'watts', value: v }, ...extra,
}));
const ids = (list) => list.map((s) => s.clientId);

describe('reading a run of steps as one box', () => {
  it('describes what the palette makes', () => {
    ['warmup', 'rampup', 'rampdown', 'cooldown'].forEach((key) => {
      const r = readRamp(buildPaletteSteps(key), resolve);
      expect(r).toMatchObject({ count: 4, even: true, zoned: true });
    });
  });

  it('describes the warm-up and cool-down of a built-in template', () => {
    const steps = buildPresetSteps('threshold_intervals');
    const boxes = unitsOf(steps).filter((u) => u.blockId);
    expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach((u) => expect(readRamp(steps.slice(u.from, u.to + 1), resolve).even).toBe(true));
  });

  it('stops claiming to be even once a step inside was tuned', () => {
    const tuned = ramp('w', [100, 150, 200, 250]);
    tuned[1].powerTarget = { type: 'watts', value: 240 };
    expect(readRamp(tuned, resolve).even).toBe(false);
    const longer = ramp('w', [100, 150, 200, 250]);
    longer[2].durationSeconds = 900;
    expect(readRamp(longer, resolve).even).toBe(false);
  });

  it('is nothing for a single step', () => {
    expect(readRamp([step('a')], resolve)).toBeNull();
    expect(readRamp(null, resolve)).toBeNull();
  });
});

describe('changing the box', () => {
  it('spreads new watts over every step', () => {
    const out = writeRamp(buildPaletteSteps('warmup'), { from: 100 }, opts);
    expect(watts(writeRamp(out, { to: 250 }, opts))).toEqual([100, 150, 200, 250]);
  });

  it('redraws the line when the number of steps changes', () => {
    const six = writeRamp(ramp('w', [100, 150, 200, 250]), { count: 6 }, opts);
    expect(watts(six)).toEqual([100, 130, 160, 190, 220, 250]);
    expect(new Set(ids(six)).size).toBe(6);
    expect(six.every((s) => s.blockId === 'w')).toBe(true);
    expect(watts(writeRamp(six, { count: 2 }, opts))).toEqual([100, 250]);
  });

  it('keeps zones as zones while only the count or the length changes', () => {
    const out = writeRamp(writeRamp(buildPaletteSteps('warmup'), { count: 3 }, opts), { each: 240 }, opts);
    expect(out.map((s) => s.powerTarget)).toEqual([1, 2, 3].map((value) => ({ type: 'zone', value })));
    expect(out.every((s) => s.durationSeconds === 240)).toBe(true);
  });

  it('refuses a silly count', () => {
    expect(writeRamp(ramp('w', [100, 200]), { count: 0 }, opts)).toHaveLength(2);
    expect(writeRamp(ramp('w', [100, 200]), { count: 99 }, opts)).toHaveLength(12);
  });

  it('leaves tuned steps alone when one is added, and straightens them on request', () => {
    const tuned = ramp('w', [100, 240, 200, 250]);
    expect(watts(writeRamp(tuned, { count: 5 }, opts))).toEqual([100, 240, 200, 250, 250]);
    expect(watts(writeRamp(tuned, { even: true }, opts))).toEqual([100, 150, 200, 250]);
  });

  it('renumbers labels and does not copy a note onto a new step', () => {
    const labelled = ramp('w', [100, 200]).map((s, i) => ({ ...s, label: `Warmup ${i + 1}`, notes: i ? 'spin' : undefined }));
    const out = writeRamp(labelled, { count: 3 }, opts);
    expect(out.map((s) => s.label)).toEqual(['Warmup 1', 'Warmup 2', 'Warmup 3']);
    expect(out[1].notes).toBe('spin');
    expect(out[2].notes).toBeUndefined();
  });

  it('works in pace for a runner, distance included', () => {
    const RUN = { sport: 'run', lt1Pace: 260, lt2Pace: 230 };
    const steps = materializeParsedWorkout(
      [{ build: { count: 3, metres: 3000, to: { type: 'lt2' } } }],
      { context: RUN, nextId: opts.nextId },
    );
    const o = { ...opts, isPace: true, resolve: (t) => resolveTargetPace(t, RUN), estimateSeconds: (m, t) => Math.round((m / 1000) * t.value) };
    // The server refuses a step without a duration, so a distance needs its time.
    expect(steps.every((s) => s.durationSeconds > 0)).toBe(true);
    expect(readRamp(steps, o.resolve)).toMatchObject({ even: true, byDistance: true, each: 1000, to: 230 });
    const out = writeRamp(steps, { from: 330, to: 270 }, o);
    expect(out.map((s) => s.powerTarget)).toEqual([330, 300, 270].map((value) => ({ type: 'pace', value })));
    expect(out.map((s) => s.durationSeconds)).toEqual([330, 300, 270]);
  });

  it('writes the one end it was given when the other cannot be worked out', () => {
    const out = writeRamp(buildPaletteSteps('warmup', 'run'), { from: 330 }, { ...opts, isPace: true, resolve: (t) => (t.type === 'pace' ? t.value : null) });
    expect(out[0].powerTarget).toEqual({ type: 'pace', value: 330 });
    expect(out[3].powerTarget).toEqual({ type: 'zone', value: 3 });
  });
});

describe('moving it as one', () => {
  const list = () => [...ramp('w', [100, 150, 200]), step('x'), step('g0', { groupId: 'g', isGroupHeader: true, groupRepeat: 4 }), step('g1', { groupId: 'g' })];

  it('is one unit for the arrows', () => {
    expect(unitsOf(list()).map((u) => [u.from, u.to])).toEqual([[0, 2], [3, 3], [4, 5]]);
    const once = moveUnitAt(list(), 0, 1);
    expect(ids(once)).toEqual(['x', 'w0', 'w1', 'w2', 'g0', 'g1']);
    expect(ids(moveUnitAt(once, 1, 1))).toEqual(['x', 'g0', 'g1', 'w0', 'w1', 'w2']);
    expect(ids(moveUnitAt(list(), 0, -1))).toEqual(ids(list()));
  });

  it('is stepped over whole by its neighbour', () => {
    expect(ids(moveStepOrGroup(list(), 3, -1))).toEqual(['x', 'w0', 'w1', 'w2', 'g0', 'g1']);
  });

  it('lands after what it is dragged down onto, and before what it is dragged up onto', () => {
    expect(ids(dropRange(list(), [0, 1, 2], [3]))).toEqual(['x', 'w0', 'w1', 'w2', 'g0', 'g1']);
    expect(ids(dropRange(list(), [0, 1, 2], [4, 5]))).toEqual(['x', 'g0', 'g1', 'w0', 'w1', 'w2']);
    expect(ids(dropRange(list(), [3], [0, 1, 2]))).toEqual(['x', 'w0', 'w1', 'w2', 'g0', 'g1']);
  });

  it('a step added in the middle joins it, one added after the last does not', () => {
    expect(addStepAfter(list(), 0, () => 'z')[1].blockId).toBe('w');
    expect(addStepAfter(list(), 2, () => 'z')[3].blockId).toBeUndefined();
  });
});

describe('ramps saved the old way', () => {
  const old = (reps = 1, values = [100, 150, 200]) => ramp('w', values).map((s, i) => {
    const { blockId, blockKind, ...rest } = s;
    return { ...rest, groupId: 'g', isGroupHeader: i === 0, groupRepeat: i === 0 ? reps : 1 };
  });

  it('come back as a box instead of "Repeat 1x"', () => {
    const out = adoptOldRamps(old(), opts);
    expect(new Set(out.map((s) => s.blockId)).size).toBe(1);
    expect(out[0]).toMatchObject({ blockKind: 'warmup' });
    expect(out.every((s) => s.groupId === undefined && s.groupRepeat === undefined)).toBe(true);
  });

  it('leaves real repeats, flat blocks and uneven blocks as they are', () => {
    [old(3), old(1, [200, 200, 200]), old(1, [100, 240, 200])].forEach((list) => {
      expect(adoptOldRamps(list, opts)).toBe(list);
    });
  });
});

describe('an exact pace in the chart and the load', () => {
  const RUN = { sport: 'run', ftp: 250, lt1Pace: 260, lt2Pace: 230 };

  it('is as tall as the same effort given as a threshold', () => {
    expect(barWatts({ type: 'pace', value: 230 }, RUN)).toBeCloseTo(barWatts({ type: 'lt2' }, RUN));
    expect(barWatts({ type: 'pace', value: 300 }, RUN)).toBeLessThan(barWatts({ type: 'pace', value: 250 }, RUN));
  });

  it('counts towards TSS: an hour at threshold pace is 100', () => {
    expect(computeEstTSS([step('a', { durationSeconds: 3600, powerTarget: { type: 'pace', value: 230 } })], RUN)).toBe(100);
  });

  it('reads as a pace, not as a percentage', () => {
    expect(formatTargetLabel({ type: 'pace', value: 251 })).toBe('4:11');
  });
});
