/**
 * WorkoutBuilder
 * ──────────────
 * Full workout step editor with:
 *  - Add / edit / delete / reorder steps
 *  - Power targets: watts, % FTP, % LT1, % LT2, zone Z1-Z5, LT1, LT2, open
 *  - HR targets (same types)
 *  - Repeat groups (wrap steps in "repeat N times")
 *  - Quick Interval Block builder (e.g. 10×5min LT2 + 1min recovery)
 *  - Live SVG chart preview with hover tooltips, power labels, drag-to-resize bars
 *  - Workout summary: duration, estimated TSS, zone time breakdown
 *
 * Exports:
 *  - default WorkoutBuilder
 *  - PRESET_CATALOG  – metadata for built-in presets (used in Templates tab)
 *  - buildPresetSteps(key) – returns step array for a given preset key
 */
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { paceToViewer, paceFromViewer, viewerPaceSuffix } from '../../utils/viewerUnits';
import { parseWorkoutText } from '../../utils/workoutText';
import { zoneTargetFromThresholds, TOP_FACTOR } from '../../utils/trainingZoneBounds';
import { useTranslation } from '../../i18n';
import { readRamp, writeRamp, adoptOldRamps, rampKind } from './rampBlock';
import RampBlockCard from './RampBlockCard';
import useNarrow from './useNarrow';
import { edgeScrollSpeed, scrollParentOf } from './dragScroll';
import { PlusIcon, TrashIcon, ChevronDownIcon, ChevronUpIcon,
         ArrowPathIcon, XMarkIcon, Bars3Icon } from '@heroicons/react/24/outline';

/**
 * Keep repeat blocks coherent after a step has been dragged.
 *
 * Steps inside a repeat block can now be reordered by dragging, which means a
 * step can also be dragged out of one. Membership is a `groupId` on the step
 * rather than nesting, so nothing stops a step from keeping the id while
 * sitting somewhere else entirely — it would still be drawn inside the block
 * it had visibly left, and expandSteps would repeat it there.
 *
 * So membership follows position: a step whose neighbours are not in its block
 * has left it. And every surviving block keeps exactly one header, because the
 * header carries groupRepeat — drag the header out and the repeat count would
 * leave with it, silently turning 4x into 1x.
 */
export function repairGroupMembership(list) {
  const out = list.map((s) => ({ ...s }));

  out.forEach((s, i) => {
    if (!s.groupId) return;
    const prev = out[i - 1];
    const next = out[i + 1];
    const touching = (prev && prev.groupId === s.groupId) || (next && next.groupId === s.groupId);
    if (!touching) {
      delete s.groupId;
      delete s.isGroupHeader;
      delete s.groupRepeat;
    }
  });

  const blocks = new Map();
  out.forEach((s) => {
    if (!s.groupId) return;
    if (!blocks.has(s.groupId)) blocks.set(s.groupId, []);
    blocks.get(s.groupId).push(s);
  });
  blocks.forEach((members) => {
    const reps = members.find((m) => m.groupRepeat > 1)?.groupRepeat
      || members.find((m) => m.isGroupHeader)?.groupRepeat || 1;
    members.forEach((m, i) => {
      m.isGroupHeader = i === 0;
      if (i === 0) m.groupRepeat = reps; else delete m.groupRepeat;
    });
  });

  return out;
}

/**
 * The list as the eye reads it: a repeat block is one thing, not four.
 *
 * Every reorder in the builder used to work on single steps, which is right
 * for a loose step and wrong for anything in a block. Nudging a repeat block
 * down meant nudging each of its steps past each of its neighbour's steps, and
 * the intermediate states were incoherent — half a block sitting inside
 * another one — so a mis-timed render could show a block that no longer
 * existed. Reordering by unit means the invalid states never occur.
 *
 * A stepped warm-up is one thing too. Its steps share a blockId rather than a
 * groupId, and leaving that out meant the arrows walked its four steps through
 * the rest of the session one by one.
 *
 * @returns {Array<{from:number, to:number, groupId:string|null, blockId?:string}>} inclusive ranges
 */
export function unitsOf(list) {
  const units = [];
  let i = 0;
  while (i < list.length) {
    const gid = list[i]?.groupId;
    if (!gid) {
      const bid = list[i]?.blockId;
      let j = i;
      while (bid && j + 1 < list.length && !list[j + 1]?.groupId && list[j + 1]?.blockId === bid) j += 1;
      units.push({ from: i, to: j, groupId: null, ...(bid && j > i ? { blockId: bid } : {}) });
      i = j + 1;
      continue;
    }
    let j = i;
    while (j + 1 < list.length && list[j + 1]?.groupId === gid) j += 1;
    units.push({ from: i, to: j, groupId: gid });
    i = j + 1;
  }
  return units;
}

/** Swap two whole units, so a block hops a block instead of landing inside it. */
function swapUnits(list, ui, dir) {
  const units = unitsOf(list);
  const target = ui + dir;
  if (ui < 0 || target < 0 || target >= units.length) return list;
  const a = units[Math.min(ui, target)];
  const b = units[Math.max(ui, target)];
  return repairGroupMembership([
    ...list.slice(0, a.from),
    ...list.slice(b.from, b.to + 1),
    ...list.slice(a.from, a.to + 1),
    ...list.slice(b.to + 1),
  ]);
}

/** Move a whole repeat block one place up or down. */
export function moveGroup(list, groupId, dir) {
  const ui = unitsOf(list).findIndex((u) => u.groupId === groupId);
  if (ui < 0) return list;
  return swapUnits(list, ui, dir);
}

/** Move whatever starts at `index` — a step, a repeat, a warm-up — one place. */
export function moveUnitAt(list, index, dir) {
  return swapUnits(list, unitsOf(list).findIndex((u) => index >= u.from && index <= u.to), dir);
}

/**
 * Put one stretch of the list where another one is, and leave both whole.
 *
 * Dropped on something further down, it lands after it; further up, before it.
 * It used to land before it either way, so dragging a block onto the one right
 * below put it back where it had been, and nothing could be dragged to the end.
 */
export function dropRange(list, src, dst) {
  if (!src?.length || !dst?.length) return list;
  const moving = new Set(src);
  if (dst.every((i) => moving.has(i))) return list;
  const anchor = src[0] < dst[0] ? dst[dst.length - 1] + 1 : dst[0];
  const remaining = list.filter((_, i) => !moving.has(i));
  remaining.splice(anchor - src.filter((i) => i < anchor).length, 0, ...src.map((i) => list[i]));
  return repairGroupMembership(remaining);
}

/**
 * Move one step, reading the arrow the way the athlete meant it.
 *
 * Inside a block the arrows reorder that block's own steps, and stop at its
 * edges: pushing the last step of a block downwards means "this block goes
 * after the next one", not "this step leaves the block", because leaving is
 * what dragging is for and an arrow press is too cheap to be destructive.
 *
 * Outside a block, a step steps over the whole of its neighbour. Landing in
 * the middle of somebody's 5x8min is never what one press of an arrow meant.
 *
 * Membership is repaired either way — the old version swapped raw array
 * entries and told nobody, so an arrow could leave a step carrying the groupId
 * of a block it was no longer next to, and expandSteps would go on repeating
 * it there.
 */
/**
 * A copy of the step at `index`, right after it. Inside a repeat block it is
 * one more member; it never inherits the header flags, or a 4x would become
 * two 4x headers with the count on each.
 */
export function duplicateStepAt(list, index, nextId) {
  const src = list[index];
  if (!src) return list;
  const copy = { ...src, clientId: nextId() };
  delete copy.isGroupHeader;
  delete copy.groupRepeat;
  const next = [...list];
  next.splice(index + 1, 0, copy);
  return next;
}

/**
 * A fresh step after this one, rather than a copy of it.
 *
 * Duplicate is the right tool for a 5x5 and the wrong one for "and then an
 * easy kilometre": the copy arrives carrying the interval's distance, target
 * and note, and all three have to be cleared before the step is the one you
 * wanted. This starts blank, in the same units as its neighbour so the first
 * thing you type is the number and not the unit.
 */
export function addStepAfter(list, index, nextId) {
  const src = list[index];
  if (!src) return list;
  const isDist = src.durationType === 'distance';
  const step = {
    clientId: nextId(),
    stepType: src.stepType === 'work' ? 'recovery' : 'work',
    ...(isDist
      ? { durationType: 'distance', distanceMeters: src.distanceMeters || 400 }
      : { durationSeconds: src.durationSeconds || 300 }),
    powerTarget: src.stepType === 'work' ? { type: 'zone', value: 1 } : { type: 'lt2' },
    ...(src.groupId ? { groupId: src.groupId } : {}),
    // Between two steps of a warm-up it belongs to the warm-up; after the last
    // one it is the next thing in the session.
    ...(!src.groupId && src.blockId && list[index + 1]?.blockId === src.blockId
      ? { blockId: src.blockId, blockKind: src.blockKind } : {}),
  };
  const next = [...list];
  next.splice(index + 1, 0, step);
  return next;
}

export function moveStepOrGroup(list, index, dir) {
  if (!Array.isArray(list) || !dir || !list[index]) return list;
  const units = unitsOf(list);
  const ui = units.findIndex((u) => index >= u.from && index <= u.to);
  if (ui < 0) return list;
  const unit = units[ui];

  if (unit.to > unit.from) {
    const target = index + dir;
    if (target >= unit.from && target <= unit.to) {
      const out = [...list];
      [out[index], out[target]] = [out[target], out[index]];
      return repairGroupMembership(out);
    }
    return swapUnits(list, ui, dir);
  }

  return swapUnits(list, ui, dir);
}

/**
 * A progressive ramp, described rather than enumerated.
 *
 * The ramp builder used to emit four independent steps with the watts already
 * baked in, and then forget it had ever been a ramp. Changing "start at Z1" or
 * "make it six steps" meant editing every step by hand and recomputing the
 * interpolation in your head — for a shape whose entire definition is four
 * numbers.
 *
 * The steps it makes carry a shared blockId, and the builder shows such a run as
 * one box with those four numbers in it (see rampBlock.js).
 *
 * @param {object} spec  {rampType, count, durationSeconds, from:{type,value}, to:{type,value}}
 * @param {object} context  zone/threshold context for resolveTargetWatts
 * @returns {Array} steps, without ids or group fields — the caller owns those
 */
export function buildRampSteps(spec, context) {
  const count = Math.max(2, Math.min(12, Number(spec?.count) || 0));
  const dur = Number(spec?.durationSeconds) || 0;
  const metres = Number(spec?.distanceMeters) || 0;
  if ((!dur && !metres) || !spec?.from || !spec?.to) return [];

  // Interpolate in the unit the sport is run in. This used to interpolate
  // watts whatever the sport, so "3 km building to LT2" on a RUN came out as
  // five steps of 150–250 W — a number no runner has, on a warm-up whose
  // distance had been thrown away for a duration nobody asked for.
  const isPace = context?.sport === 'run' || context?.sport === 'swim';
  const resolve = isPace
    ? (t) => (context.sport === 'swim' ? resolveTargetSwimPace(t, context) : resolveTargetPace(t, context))
    : (t) => resolveTargetWatts(t, context);

  const fromVal = resolve(spec.from);
  const toVal = resolve(spec.to);
  if (!Number.isFinite(fromVal) || !Number.isFinite(toVal)) return [];

  const label = String(spec.rampType || 'warmup');
  // A distance ramp splits the distance; a time ramp splits the time. Either
  // way the athlete gets back the unit they wrote the warm-up in.
  const perStepMetres = metres ? Math.round(metres / count) : 0;

  return Array.from({ length: count }, (_, i) => {
    const frac = count > 1 ? i / (count - 1) : 1;
    // Warm-up climbs from `from` to `to`; a cool-down runs the same line
    // backwards, so the two share one description instead of two.
    const v = label === 'cooldown'
      ? toVal + (fromVal - toVal) * frac
      : fromVal + (toVal - fromVal) * frac;
    const length = perStepMetres
      ? { durationType: 'distance', distanceMeters: perStepMetres }
      : { durationSeconds: dur };
    return {
      stepType: label,
      isRamp: false,
      ...length,
      powerTarget: isPace
        ? { type: 'pace', value: Math.round(v) }
        : { type: 'watts', value: Math.round(v) },
      label: `${label.charAt(0).toUpperCase()}${label.slice(1)} ${i + 1}`,
    };
  });
}

/**
 * Builder steps from a typed session (see utils/workoutText). Repeats become
 * blocks, a "build" becomes a ramp made with the athlete's thresholds, and a
 * distance step gets the time it would take.
 */
export function materializeParsedWorkout(items, { context = {}, nextId }) {
  const out = [];
  const withTime = (st) => {
    const step = { ...st, clientId: nextId() };
    if (step.durationType === 'distance' && step.distanceMeters > 0) {
      step.durationSeconds = estimateSecondsFromDistance(step.distanceMeters, step.powerTarget, context) || Math.round(step.distanceMeters / 3);
    }
    return step;
  };
  (items || []).forEach((it) => {
    if (it.step) { out.push(withTime(it.step)); return; }
    if (it.repeat) {
      const gid = nextId();
      it.members.forEach((m, i) => {
        out.push({ ...withTime(m), groupId: gid, ...(i === 0 ? { isGroupHeader: true, groupRepeat: it.repeat } : {}) });
      });
      return;
    }
    if (it.build) {
      // A warm-up written as a distance stays a distance. It used to be
      // converted to an estimated duration here, so "3 km build" came back as
      // 5 × 2:31 and the kilometres the athlete had typed were gone.
      // A build with a recovery between the steps, or any build in a lactate
      // test, is a ladder of work stages, not a warm-up: the stages were
      // listed as "Warmup 1…6" and drawn in warm-up colours.
      const rec = it.build.rec || null;
      const isLadder = Boolean(rec) || context?.sport === 'lactate';
      const spec = {
        rampType: isLadder ? 'work' : 'warmup',
        count: it.build.count,
        from: { type: 'zone', value: 1 },
        to: it.build.to || { type: 'zone', value: 3 },
        ...(it.build.metres > 0
          ? { distanceMeters: it.build.metres }
          : { durationSeconds: it.build.secs || 180 }),
      };
      const ramp = buildRampSteps(spec, context);
      const label = (i) => (isLadder ? { label: `Stage ${i + 1}` } : {});
      if (rec) {
        // Stages with a pause between them are not one even line, so they stay
        // a block of ordinary steps.
        const gid = nextId();
        ramp.forEach((st, i) => {
          out.push({
            ...withTime(st), ...label(i), groupId: gid,
            ...(i === 0 ? { isGroupHeader: true, groupRepeat: 1 } : {}),
          });
          if (i < ramp.length - 1) out.push({ ...withTime(rec), groupId: gid });
        });
        return;
      }
      const block = { blockId: nextId(), blockKind: isLadder ? 'rampup' : 'warmup' };
      ramp.forEach((st, i) => out.push({ ...withTime(st), ...label(i), ...block }));
    }
  });
  return out;
}

/** A target in the unit the sport is run in: watts, or seconds of pace. */
export function resolveIntensity(target, context) {
  if (context?.sport === 'run') return resolveTargetPace(target, context);
  if (context?.sport === 'swim') return resolveTargetSwimPace(target, context);
  return resolveTargetWatts(target, context);
}

const isPaceSport = (context) => context?.sport === 'run' || context?.sport === 'swim';

/** What rampBlock.js needs to know about this athlete and sport. */
function rampOptions(context) {
  const isPace = isPaceSport(context);
  return {
    resolve: (t) => resolveIntensity(t, context),
    nextId: uid,
    isPace,
    estimateSeconds: (m, t) => estimateSecondsFromDistance(m, t, context),
  };
}

/** Normalize drag/drop ids — dataset attrs are always strings. */
function normalizeReorderId(id) {
  if (id == null || id === '') return null;
  if (typeof id === 'string' && /^[gu]:/.test(id)) return id;
  const n = Number(id);
  return Number.isNaN(n) ? id : n;
}

function DragHandle({ dragHandleProps = {}, label = 'Drag to reorder' }) {
  const { t: tr } = useTranslation('planner');
  const { onDragStart, onDragEnd, onTouchStart, ...rest } = dragHandleProps;
  return (
    <div
      {...rest}
      draggable={rest.draggable ?? true}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onTouchStart={(e) => {
        onTouchStart?.(e);
        onDragStart?.(e);
      }}
      className="cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-400 shrink-0 touch-none select-none flex items-center justify-center w-11 h-11 -ml-2.5 -my-1.5 sm:w-8 sm:h-8 sm:-ml-1 sm:my-0"
      style={{ touchAction: 'none' }}
      title={label === 'Drag to reorder' ? tr('builder.dragToReorder') : label}
      aria-label={label === 'Drag to reorder' ? tr('builder.dragToReorder') : label}
    >
      <Bars3Icon className="w-5 h-5" />
    </div>
  );
}

function ReorderButtons({ index, total, onMoveUp, onMoveDown, onDelete, deleteLabel = null }) {
  const { t: tr } = useTranslation('planner');
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <div className="flex sm:flex-col border border-slate-100 rounded-lg overflow-hidden bg-slate-50">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={index <= 0}
          className="w-11 h-11 sm:w-8 sm:h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-25"
          aria-label={tr('builder.moveUp')}
        >
          <ChevronUpIcon className="w-4 h-4" />
        </button>
        <div className="w-px sm:w-auto sm:h-px bg-slate-100" />
        <button
          type="button"
          onClick={onMoveDown}
          disabled={index >= total - 1}
          className="w-11 h-11 sm:w-8 sm:h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-25"
          aria-label={tr('builder.moveDown')}
        >
          <ChevronDownIcon className="w-4 h-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={onDelete}
        className="w-11 h-11 sm:w-8 sm:h-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition-colors flex items-center justify-center"
        aria-label={deleteLabel || tr('builder.deleteStep')}
      >
        <TrashIcon className="w-4 h-4" />
      </button>
    </div>
  );
}

// ─── Colours ────────────────────────────────────────────────────────────────
const STEP_COLORS = {
  warmup:   { bg: '#fbbf24', light: '#fef3c7', text: 'var(--lc-amber-ink-2)' },
  work:     { bg: '#767EB5', light: 'var(--lc-violet-tint-2)', text: 'var(--lc-violet-ink)' },
  recovery: { bg: '#6ee7b7', light: '#d1fae5', text: 'var(--lc-green-ink-3)' },
  cooldown: { bg: '#38bdf8', light: 'var(--lc-sky-tint-2)', text: 'var(--lc-sky-ink-2)' },
  rest:     { bg: 'var(--lc-line-300)', light: 'var(--lc-fill-100)', text: 'var(--lc-text-700)' },
};

const ZONE_COLORS = ['#93c5fd','#86efac','var(--lc-amber-line)','#fb923c','#f87171'];

/** Chart viewBox. Module-level so the window-drag handlers can use it without
 *  reaching forward to a const declared later in the component body. */
const SVG_W = 600, SVG_H = 120;
/** On a phone the same 600 units were squeezed to half size, which left the bars
 *  65 px tall in a 120 px box and their labels at 5 px. Drawn at the width it is
 *  shown at, the chart fills its box and can be read. */
const SVG_W_NARROW = 340;

/**
 * The block palette — the row of shapes at the top of the builder.
 *
 * A workout is built by picking a shape, not by filling in a form: the picture
 * says what the block does, so a four-step warm-up is one click rather than
 * four rows typed in. Each shape can also be dragged into the workout, which
 * is the gesture already used to reorder.
 *
 * `steps` is what a block starts with, and min/max is how far it can be nudged
 * before adding. Everything produced is plain steps in the existing model — a
 * repeat block is still a groupId with a header carrying groupRepeat, so
 * WorkoutExecutionPage and the .zwo / .tcx exports need to know nothing.
 */
const PALETTE_BLOCKS = [
  { key: 'warmup',    label: 'Warm up',   hint: 'Ramp into the session',       steps: 4, minSteps: 2, maxSteps: 8 },
  { key: 'steady',    label: 'Steady',    hint: 'One block at one target',     steps: 1 },
  { key: 'intervals', label: 'Repeats',   hint: 'Repeated efforts + recovery', steps: 2, minSteps: 2, maxSteps: 6, unitLabel: 'per rep' },
  { key: 'rampup',    label: 'Ramp up',   hint: 'Stepped build',               steps: 4, minSteps: 2, maxSteps: 8 },
  { key: 'rampdown',  label: 'Ramp down', hint: 'Stepped ease-down',           steps: 4, minSteps: 2, maxSteps: 8 },
  { key: 'cooldown',  label: 'Cool down', hint: 'Ramp out of the session',     steps: 4, minSteps: 2, maxSteps: 8 },
];

const PALETTE_COLORS = {
  warmup: STEP_COLORS.warmup.bg,
  steady: STEP_COLORS.work.bg,
  intervals: STEP_COLORS.work.bg,
  rampup: STEP_COLORS.work.bg,
  rampdown: STEP_COLORS.cooldown.bg,
  cooldown: STEP_COLORS.cooldown.bg,
};

/** Silhouette drawn from the step count, so the icon shows what you will get. */
function paletteShape(key, steps) {
  const n = Math.max(1, steps || 1);
  const span = Math.max(1, n - 1);
  switch (key) {
    case 'warmup':   return Array.from({ length: n }, (_, i) => 0.25 + (0.45 * i) / span);
    case 'rampup':   return Array.from({ length: n }, (_, i) => 0.30 + (0.60 * i) / span);
    case 'rampdown': return Array.from({ length: n }, (_, i) => 0.90 - (0.60 * i) / span);
    case 'cooldown': return Array.from({ length: n }, (_, i) => 0.70 - (0.45 * i) / span);
    case 'intervals': {
      const unit = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 0.85 : 0.30));
      return [...unit, ...unit];
    }
    default: return [0.6, 0.6, 0.6, 0.6];
  }
}

/**
 * Turn a palette pick into steps.
 *
 * blockId / blockKind ride along so the chart can name a block and list its
 * steps; nothing computes from them, and both are in the Mongoose schema so a
 * saved workout comes back as blocks rather than loose steps.
 */
export function buildPaletteSteps(key, sport = 'bike', stepCount = null) {
  const def = PALETTE_BLOCKS.find((b) => b.key === key);
  if (!def) return [];

  const newId = () => `pb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const blockId = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const n = Math.max(1, stepCount ?? def.steps ?? 1);
  const stamp = (step) => ({ ...step, clientId: newId(), blockId, blockKind: key });
  const span = Math.max(1, n - 1);

  const ramp = (type, from, to, secs) => Array.from({ length: n }, (_, i) => stamp({
    stepType: type,
    durationSeconds: secs,
    powerTarget: { type: 'zone', value: Math.round(from + ((to - from) * i) / span) },
  }));

  switch (key) {
    case 'warmup':   return ramp('warmup', 1, 3, 300);
    case 'rampup':   return ramp('work', 2, 5, 180);
    case 'rampdown': return ramp('work', 5, 2, 180);
    case 'cooldown': return ramp('cooldown', 3, 1, 200);
    case 'steady':
      return [stamp({ stepType: 'work', durationSeconds: 1200, powerTarget: { type: 'zone', value: 2 } })];
    case 'intervals': {
      const gid = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      return Array.from({ length: n }, (_, i) => stamp({
        groupId: gid,
        ...(i === 0 ? { isGroupHeader: true, groupRepeat: 4 } : {}),
        stepType: i % 2 === 0 ? 'work' : 'recovery',
        durationSeconds: i % 2 === 0 ? 300 : 180,
        powerTarget: { type: 'zone', value: i % 2 === 0 ? 4 : 1 },
      }));
    }
    default: return [];
  }
}

/** Human name for a block, used by the chart tooltip and the step card. */
const BLOCK_LABELS = {
  warmup: 'Warm up', steady: 'Steady', intervals: 'Repeats',
  rampup: 'Ramp up', rampdown: 'Ramp down', cooldown: 'Cool down',
};

/**
 * Consecutive steps that came from one palette pick, grouped back together.
 *
 * The builder stores a flat list — that is what the exports and the execution
 * page read — but a ramp is one thing an athlete added and one thing they want
 * to read, hover and edit. blockId is what remembers that; this turns it back
 * into a shape the UI can show.
 *
 * Only runs of adjacent steps count, so a step dragged into the middle of a
 * ramp splits it rather than being silently swallowed by it. Steps without a
 * blockId come back as blocks of one, so callers need no special case.
 */
export function groupIntoBlocks(steps = []) {
  const blocks = [];
  let elapsed = 0;
  steps.forEach((step, index) => {
    const prev = blocks[blocks.length - 1];
    const sameRun = prev && step.blockId && prev.blockId === step.blockId;
    if (sameRun) {
      prev.steps.push(step);
      prev.indices.push(index);
      prev.endSec += step.durationSeconds || 0;
    } else {
      blocks.push({
        blockId: step.blockId || null,
        blockKind: step.blockKind || null,
        label: BLOCK_LABELS[step.blockKind] || null,
        steps: [step],
        indices: [index],
        startSec: elapsed,
        endSec: elapsed + (step.durationSeconds || 0),
      });
    }
    elapsed += step.durationSeconds || 0;
  });
  return blocks;
}

/**
 * Every index belonging to the same component as `index`.
 *
 * A warm-up is four steps and a repeat block is a header plus its members, but
 * both are one thing the athlete added and one thing they drag. Membership is
 * blockId for a palette block and groupId for a repeat; a step with neither is
 * its own unit, so callers need no special case.
 *
 * Only the adjacent run counts, so a step someone has since moved elsewhere
 * does not drag its old neighbours along with it.
 */
export function unitIndicesAt(steps, index) {
  const step = steps[index];
  if (!step) return [];
  const key = step.blockId ? 'blockId' : (step.groupId ? 'groupId' : null);
  if (!key) return [index];

  const id = step[key];
  let first = index;
  while (first > 0 && steps[first - 1]?.[key] === id) first -= 1;
  let last = index;
  while (last < steps.length - 1 && steps[last + 1]?.[key] === id) last += 1;

  const out = [];
  for (let i = first; i <= last; i += 1) out.push(i);
  return out;
}

/** The block a given step belongs to, or null when it stands alone. */
export function blockForStep(steps, step) {
  if (!step?.clientId) return null;
  const index = steps.findIndex((x) => x.clientId === step.clientId);
  if (index < 0) return null;

  // The same unit the drag moves, so hovering describes exactly what dragging
  // would pick up. That includes a repeat block grouped by hand, which has a
  // groupId but no blockId and used to describe only the single bar.
  const idxs = unitIndicesAt(steps, index);
  if (idxs.length <= 1) return null;

  const members = idxs.map((i) => steps[i]);
  const startSec = steps.slice(0, idxs[0]).reduce((sum, x) => sum + (x.durationSeconds || 0), 0);
  const lapSec = members.reduce((sum, x) => sum + (x.durationSeconds || 0), 0);
  const reps = members.find((m) => m.isGroupHeader)?.groupRepeat || 1;

  return {
    blockId: members[0].blockId || null,
    blockKind: members[0].blockKind || null,
    label: BLOCK_LABELS[members[0].blockKind] || (reps > 1 ? 'Repeats' : 'Block'),
    reps,
    steps: members,
    indices: idxs,
    startSec,
    endSec: startSec + lapSec * reps,
  };
}

function PaletteBlock({ block, onAdd, onDragStart, onDragEnd }) {
  const { t: tr } = useTranslation('planner');
  const [count, setCount] = useState(block.steps ?? 1);
  const adjustable = block.minSteps != null && block.maxSteps != null;
  const bars = paletteShape(block.key, count);
  const color = PALETTE_COLORS[block.key] || STEP_COLORS.work.bg;
  const nudge = (d) => setCount((c) => Math.min(block.maxSteps, Math.max(block.minSteps, c + d)));

  return (
    <div className="shrink-0 w-[104px]">
      <button
        type="button"
        draggable
        onDragStart={(e) => {
          // Some browsers refuse to start a drag without a payload.
          try { e.dataTransfer.setData('text/plain', `palette:${block.key}`); } catch { /* ignore */ }
          e.dataTransfer.effectAllowed = 'copy';
          onDragStart?.({ key: block.key, steps: count });
        }}
        onDragEnd={() => onDragEnd?.()}
        onClick={() => onAdd(block.key, count)}
        title={tr('builder.paletteTitle', { label: tr(`blocks.${block.key}`), hint: tr(`paletteHints.${block.key}`) })}
        className="w-full rounded-xl border border-slate-200 bg-white px-2 pt-2 pb-1.5 text-left hover:border-primary hover:shadow-sm active:cursor-grabbing cursor-grab transition-all"
      >
        <div className="flex items-end gap-[2px] h-9 mb-1.5" aria-hidden>
          {bars.map((h, i) => (
            <div key={i} className="flex-1 rounded-[2px]"
              style={{ height: `${Math.round(h * 100)}%`, backgroundColor: color, opacity: 0.85 }}/>
          ))}
        </div>
        <div className="text-[11px] font-semibold text-slate-700 leading-tight">{tr(`blocks.${block.key}`)}</div>
      </button>

      {adjustable && (
        <div className="mt-1 flex items-center justify-center gap-1">
          <button type="button" aria-label={tr('builder.stepFewerIn', { label: tr(`blocks.${block.key}`) })}
            disabled={count <= block.minSteps} onClick={() => nudge(-1)}
            className="w-6 h-6 rounded-md border border-slate-200 text-slate-500 text-sm font-bold leading-none hover:bg-slate-50 disabled:text-slate-300">
            −
          </button>
          <span className="text-[10px] text-slate-500 tabular-nums min-w-[52px] text-center">
            {block.unitLabel ? tr('builder.perRep', { count }) : tr('builder.stepsCount', { count })}
          </span>
          <button type="button" aria-label={tr('builder.stepMoreIn', { label: tr(`blocks.${block.key}`) })}
            disabled={count >= block.maxSteps} onClick={() => nudge(1)}
            className="w-6 h-6 rounded-md border border-slate-200 text-slate-500 text-sm font-bold leading-none hover:bg-slate-50 disabled:text-slate-300">
            +
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────
let _uid = 0;
const uid = () => `step-${Date.now()}-${++_uid}`;

export function fmtDuration(secs) {
  if (!secs) return '0:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return `${m}:${String(s).padStart(2,'0')}`;
}

export function fmtShort(secs) {
  if (!secs) return '0m';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h}h${m > 0 ? ` ${m}m` : ''}`;
  return `${m}m`;
}

export function parseDuration(str) {
  if (!str) return 0;
  const trimmed = String(str).trim();
  // Bare number → treat as minutes (e.g. "35" = 35min, "90" = 1h30m)
  if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10) * 60;
  const parts = trimmed.split(':').map(Number);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  return 0;
}

/** Mid-point of a zone object {min, max} — falls back to min when max is absent/Infinity */
function zoneMid(z) {
  if (!z) return null;
  const min = z.min ?? 0;
  const max = (z.max != null && z.max !== Infinity && z.max > 0) ? z.max : min * 1.08;
  return (min + max) / 2;
}

export function resolveTargetWatts(target, context) {
  if (!target || target.type === 'open') return context.ftp ? context.ftp * 0.5 : 150;
  const { ftp = 250, lt1Power = null, lt2Power = null, cyclingZones = null } = context;
  const mid = (t) => t.useRange ? (t.rangeMin + t.rangeMax) / 2 : (t.value || 0);
  // A pinned value beats the calculation, whatever the target is aimed by.
  // This used to be checked only for zone / LT1 / LT2, yet the intensity box
  // offers the override for percentages too — so a pinned percentage read back
  // as the calculated number here while the exports sent the pinned one.
  const pinned = Number(target.override);
  if (Number.isFinite(pinned) && pinned > 0 && target.type !== 'watts') return pinned;
  if (target.type === 'watts')        return mid(target);
  // A pace target says nothing about watts. Returning 0 keeps it out of the
  // bike maths rather than inventing a figure for a chart to draw.
  if (target.type === 'pace')         return 0;
  if (target.type === 'percent_ftp')  return ftp * (mid(target) / 100);
  if (target.type === 'percent_lt1')  return (lt1Power || ftp * 0.75) * (mid(target) / 100);
  if (target.type === 'percent_lt2')  return (lt2Power || ftp) * (mid(target) / 100);
  if (target.type === 'lt1')          return lt1Power || cyclingZones?.lt1 || ftp * 0.75;
  if (target.type === 'lt2')          return lt2Power || cyclingZones?.lt2 || ftp;
  if (target.type === 'zone') {
    const z = target.value || 2;
    // Use actual profile zone midpoint when available
    const profileMid = cyclingZones ? zoneMid(cyclingZones[`zone${z}`]) : null;
    if (profileMid != null && profileMid > 0) return profileMid;
    // Fallback: calculate from thresholds
    const lt2 = lt2Power || ftp;
    const lt1 = lt1Power || ftp * 0.75;
    return [lt1 * 0.8, lt1, lt2 * 0.95, lt2, lt2 * 1.1][Math.min(z - 1, 4)];
  }
  return 0;
}

/**
 * Resolve a power target to pace (sec/km) for running.
 * Returns null if no pace context is available.
 * Note: for pace, higher value = slower. Zones from profile are stored as sec/km.
 */
export function resolveTargetPace(target, context) {
  const { lt1Pace = null, lt2Pace = null, runningZones = null } = context;
  // Need at least one reference point
  const lt2p = lt2Pace || runningZones?.lt2 || null;
  if (!lt2p) return null;
  if (!target || target.type === 'open') return lt2p * 1.25; // easy jog
  const mid = (t) => t.useRange ? (t.rangeMin + t.rangeMax) / 2 : (t.value || 0);
  // A pace typed in outright is the answer; nothing to resolve it against.
  if (target.type === 'pace') return mid(target) || null;
  const lt1p = lt1Pace || runningZones?.lt1 || lt2p * 1.12;
  if (target.type === 'lt1')         return target.override ?? lt1p;
  if (target.type === 'lt2')         return target.override ?? lt2p;
  // For % targets: 100% LT2 = lt2Pace, 105% LT2 means 5% faster (÷1.05 to get sec/km)
  if (target.type === 'percent_lt1') return lt1p / (mid(target) / 100);
  if (target.type === 'percent_lt2') return lt2p / (mid(target) / 100);
  if (target.type === 'percent_ftp') return lt2p / (mid(target) / 100);
  if (target.type === 'zone') {
    if (target.override != null) return target.override;
    const z = target.value || 2;
    // Use actual profile zone midpoint when available
    const pz = runningZones?.[`zone${z}`];
    if (pz) {
      const min = pz.min ?? 0;
      const max = (pz.max != null && pz.max !== Infinity && pz.max > 0) ? pz.max : min * 1.08;
      return (min + max) / 2;
    }
    // Fallback: calculate from thresholds
    return zoneTargetFromThresholds(z, {
      lt1: lt1p, lt2: lt2p, ascending: false, topFactor: TOP_FACTOR.pace,
    });
  }
  return null;
}

/**
 * Resolve a power target to pace (sec/100m) for swimming.
 */
export function resolveTargetSwimPace(target, context) {
  const { lt1Swim = null, lt2Swim = null, swimmingZones = null } = context;
  const lt2p = lt2Swim || swimmingZones?.lt2 || null;
  if (!lt2p) return null;
  if (!target || target.type === 'open') return lt2p * 1.2;
  const mid = (t) => t.useRange ? (t.rangeMin + t.rangeMax) / 2 : (t.value || 0);
  if (target.type === 'pace') return mid(target) || null;
  const lt1p = lt1Swim || swimmingZones?.lt1 || lt2p * 1.10;
  if (target.type === 'lt1')         return target.override ?? lt1p;
  if (target.type === 'lt2')         return target.override ?? lt2p;
  if (target.type === 'percent_lt1') return lt1p / (mid(target) / 100);
  if (target.type === 'percent_lt2') return lt2p / (mid(target) / 100);
  if (target.type === 'percent_ftp') return lt2p / (mid(target) / 100);
  if (target.type === 'zone') {
    if (target.override != null) return target.override;
    const z = target.value || 2;
    const pz = swimmingZones?.[`zone${z}`];
    if (pz) {
      const min = pz.min ?? 0;
      const max = (pz.max != null && pz.max !== Infinity && pz.max > 0) ? pz.max : min * 1.08;
      return (min + max) / 2;
    }
    return zoneTargetFromThresholds(z, {
      lt1: lt1p, lt2: lt2p, ascending: false, topFactor: TOP_FACTOR.pace,
    });
  }
  return null;
}

/** Stored sec/km (or sec/100 m) → "M:SS" in the viewer's unit. */
export function fmtPace(sec, sport = 'run') {
  if (!sec || sec <= 0) return '--:--';
  const v = paceToViewer(sec, sport);
  const m = Math.floor(v / 60);
  const s = Math.round(v % 60);
  return `${m}:${String(s).padStart(2,'0')}`;
}

/** Parse distance string like "400m", "1.5km", "400" → meters */
export function parseDistance(str) {
  if (!str) return 0;
  const s = String(str).trim().toLowerCase();
  if (s.endsWith('km')) return Math.round(parseFloat(s) * 1000);
  if (s.endsWith('m'))  return Math.round(parseFloat(s));
  return Math.round(parseFloat(s)) || 0;
}

/** Format meters → "400m" / "1.5 km" */
export function fmtDistance(m) {
  if (!m || m <= 0) return '0m';
  if (m >= 1000) {
    const km = m / 1000;
    return km === Math.floor(km) ? `${km} km` : `${km.toFixed(1)} km`;
  }
  return `${m}m`;
}

/**
 * Get the sport-specific pace/unit label for a resolved pace value.
 * Returns { label: string, unit: string } or null if not applicable.
 */
export function resolvePaceForSport(target, context) {
  const sport = context.sport;
  if (sport === 'run') {
    const p = resolveTargetPace(target, context);
    return p ? { pace: p, unit: viewerPaceSuffix('run'), label: fmtPace(p, 'run') } : null;
  }
  if (sport === 'swim') {
    const p = resolveTargetSwimPace(target, context);
    return p ? { pace: p, unit: viewerPaceSuffix('swim'), label: fmtPace(p, 'swim') } : null;
  }
  return null;
}

/**
 * The LT1 / LT2 reference as the athlete reads it: watts on the bike, pace
 * for running and swimming. The preview used to print "LT2 = 402W" over a
 * swim set — the pseudo-watts its bars are scaled by, not a number anyone
 * swims to. Null when the sport has no reference to show.
 */
export function ltReferenceLabels(context) {
  const sport = context?.sport;
  if (sport === 'run' || sport === 'swim') {
    const lt2 = sport === 'run' ? (context.lt2Pace || context.runningZones?.lt2) : (context.lt2Swim || context.swimmingZones?.lt2);
    const lt1 = sport === 'run' ? (context.lt1Pace || context.runningZones?.lt1) : (context.lt1Swim || context.swimmingZones?.lt1);
    const unit = viewerPaceSuffix(sport);
    return {
      lt2: lt2 > 0 ? `${fmtPace(lt2, sport)}${unit}` : null,
      lt1: lt1 > 0 ? `${fmtPace(lt1, sport)}${unit}` : null,
    };
  }
  return {
    lt2: context?.lt2Power ? `${Math.round(context.lt2Power)}W` : null,
    lt1: context?.lt1Power ? `${Math.round(context.lt1Power)}W` : null,
  };
}

/** Estimate chart duration from distance + intensity target (run/swim). */
export function estimateSecondsFromDistance(meters, target, context) {
  if (!meters || meters <= 0) return 0;
  const pi = resolvePaceForSport(target, context);
  if (pi?.pace) {
    const unitM = context.sport === 'swim' ? 100 : 1000;
    return Math.round((meters / unitM) * pi.pace);
  }
  return Math.round(meters * (context.sport === 'swim' ? 1.2 : 0.36));
}

/** Estimate distance from duration + e-pace (run/swim time-based steps). */
export function estimateDistanceFromDuration(durationSeconds, target, context) {
  if (!durationSeconds || durationSeconds <= 0) return 0;
  const pi = resolvePaceForSport(target, context);
  if (!pi?.pace) return 0;
  const unitM = context.sport === 'swim' ? 100 : 1000;
  return Math.round((durationSeconds / pi.pace) * unitM);
}

/** Actual distance on step, or e-pace estimate for time-based run/swim intervals. */
export function resolveStepDistanceMeters(step, context, durationSeconds = null) {
  const dur = durationSeconds ?? step?.durationSeconds ?? 0;
  if (step?.durationType === 'distance' && Number(step.distanceMeters) > 0) {
    return Number(step.distanceMeters);
  }
  if (context?.sport === 'run' || context?.sport === 'swim') {
    return estimateDistanceFromDuration(dur, step?.powerTarget, context);
  }
  return 0;
}

function isDistancePreviewSport(context) {
  return context?.sport === 'run' || context?.sport === 'swim';
}

/** Primary label on preview bars — distance for run/swim, duration for bike. */
export function formatStepPreviewLabel(step, context, durationSeconds = null) {
  const dur = durationSeconds ?? step?.durationSeconds ?? 0;
  if (isDistancePreviewSport(context)) {
    const meters = resolveStepDistanceMeters(step, context, dur);
    if (meters > 0) return fmtDistance(meters);
  }
  return fmtDuration(dur);
}

/** Secondary label under bar — elapsed time for run/swim distance preview. */
export function formatStepPreviewSubLabel(step, context, durationSeconds = null) {
  const dur = durationSeconds ?? step?.durationSeconds ?? 0;
  if (!isDistancePreviewSport(context) || dur <= 0) return null;
  return fmtDuration(dur);
}

export function formatTargetLabel(target, sport = 'run') {
  if (!target || target.type === 'open') return '';
  if (target.type === 'lt1') return 'LT1';
  if (target.type === 'lt2') return 'LT2';
  if (target.type === 'zone') return `Z${target.value}`;
  if (target.type === 'watts') return target.useRange ? `${target.rangeMin}-${target.rangeMax}W` : `${target.value}W`;
  if (target.type === 'pace') return target.value > 0 ? fmtPace(target.value, sport) : '';
  const sfx = { percent_ftp:'FTP', percent_lt1:'LT1', percent_lt2:'LT2' }[target.type] || '';
  if (target.useRange) return `${target.rangeMin}-${target.rangeMax}%`;
  return `${target.value}%${sfx}`;
}

/**
 * How hard an exact pace is, as a share of threshold. Null when the target is
 * not a pace or the athlete has no threshold pace to hold it against.
 */
function paceIntensity(target, context) {
  if (target?.type !== 'pace' || !isPaceSport(context)) return null;
  const pace = resolveIntensity(target, context);
  const lt2 = resolveIntensity({ type: 'lt2' }, context);
  return pace > 0 && lt2 > 0 ? lt2 / pace : null;
}

/**
 * Height of a bar. An exact pace has no watts, so it was drawn as a flat sliver
 * next to zone steps of the same effort; it is scaled off threshold like them.
 */
export function barWatts(target, context) {
  const share = paceIntensity(target, context);
  return share ? share * resolveTargetWatts({ type: 'lt2' }, context) : resolveTargetWatts(target, context);
}

/** Compute estimated TSS for a set of steps given a context (ftp, lt1Power, lt2Power, cyclingZones…) */
export function computeEstTSS(steps, context) {
  const ftp = context?.lt2Power || context?.cyclingZones?.lt2 || context?.ftp || 250;
  const exp = expandSteps(steps);
  let tss = 0;
  exp.forEach(s => {
    const dur = s.durationSeconds || 0;
    const share = paceIntensity(s.powerTarget, context) ?? resolveTargetWatts(s.powerTarget, context) / ftp;
    tss += (dur / 3600) * share ** 2 * 100;
  });
  return Math.round(tss);
}

export function expandSteps(steps) {
  const expanded = [];
  const visited = new Set();
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s.groupId) { expanded.push({ ...s, repeat: 1 }); continue; }
    if (visited.has(s.groupId)) continue;
    visited.add(s.groupId);
    const group = steps.filter(x => x.groupId === s.groupId);
    const header = group.find(x => x.isGroupHeader) || group[0];
    const reps = header.groupRepeat || 1;
    for (let r = 0; r < reps; r++) group.forEach(gs => expanded.push({ ...gs, repeat: reps }));
  }
  return expanded;
}

function totalDuration(steps) {
  return expandSteps(steps).reduce((sum, s) => sum + (s.durationSeconds || 0), 0);
}

// ─── Built-in preset catalog (exported for Templates tab) ────────────────────
export const PRESET_CATALOG = [
  // ── Bike ────────────────────────────────────────────────────────────────────
  { key: 'threshold_intervals', name: 'Threshold Intervals', sport: 'bike', cat: 'lt2',       desc: '5×8min @LT2',                 color: 'var(--lc-brand-ink-2)' },
  { key: 'bike_2x20',           name: '2×20 Threshold',      sport: 'bike', cat: 'lt2',       desc: '2×20min @LT2 + 5min easy',    color: '#5b21b6' },
  { key: 'sweet_spot',          name: 'Sweet Spot',          sport: 'bike', cat: 'tempo',     desc: '3×15min @88-93%FTP',          color: '#f97316' },
  { key: 'bike_ss_4x10',        name: 'Sweet Spot 4×10',     sport: 'bike', cat: 'tempo',     desc: '4×10min @90%FTP + 3min',      color: '#fb923c' },
  { key: 'tempo',               name: 'Tempo',               sport: 'bike', cat: 'tempo',     desc: '2×20min @90%LT2',             color: '#dc2626' },
  { key: 'bike_z3_hour',        name: 'Zone 3 Hour',         sport: 'bike', cat: 'tempo',     desc: '60min steady Z3',             color: '#f59e0b' },
  { key: 'vo2max',              name: 'VO2max Bike',         sport: 'bike', cat: 'vo2max',    desc: '6×4min @Z5',                  color: '#ef4444' },
  { key: 'bike_5x5',            name: 'VO2max 5×5',          sport: 'bike', cat: 'vo2max',    desc: '5×5min @Z5 + 5min easy',      color: 'var(--lc-red-ink)' },
  { key: 'bike_3030',           name: '30/30s',              sport: 'bike', cat: 'vo2max',    desc: '2×10×(30s Z5 + 30s Z1)',      color: '#e11d48' },
  { key: 'bike_4020',           name: '40/20s',              sport: 'bike', cat: 'vo2max',    desc: '3×8×(40s Z5 + 20s Z1)',       color: '#f43f5e' },
  { key: 'bike_anaerobic',      name: 'Anaerobic 8×1',       sport: 'bike', cat: 'sprint',    desc: '8×1min @130%LT2 + 3min',      color: '#9f1239' },
  { key: 'bike_tabata',         name: 'Tabata',              sport: 'bike', cat: 'sprint',    desc: '2×8×(20s all-out + 10s)',     color: '#be123c' },
  { key: 'bike_sprints',        name: 'Sprint Set',          sport: 'bike', cat: 'sprint',    desc: '8×15s max + 4min spin',       color: '#7f1d1d' },
  { key: 'over_under',          name: 'Over-Unders',         sport: 'bike', cat: 'lt2',       desc: '3×(3+2min)',                  color: '#a855f7' },
  { key: 'pyramid',             name: 'Pyramid',             sport: 'bike', cat: 'lt2',       desc: '2-4-6-4-2min @LT2',           color: '#f59e0b' },
  { key: 'bike_race_pace',      name: 'Race Pace 3×15',      sport: 'bike', cat: 'race',      desc: '3×15min @LT2 + 5min',         color: '#ec4899' },
  { key: 'lactate',             name: 'Lactate Staircase',   sport: 'bike', cat: 'lt1',       desc: 'Z2→Z5 steps',                 color: '#6366f1' },
  { key: 'bike_lt1_hour',       name: 'LT1 Hour',            sport: 'bike', cat: 'lt1',       desc: '60min @LT1',                  color: '#0ea5e9' },
  { key: 'zone2',               name: 'Zone 2 Ride',         sport: 'bike', cat: 'zone2',     desc: '60min steady Z2',             color: '#22c55e' },
  { key: 'bike_long',           name: 'Long Ride',           sport: 'bike', cat: 'endurance', desc: '2h Z2 + 3×10min tempo',       color: '#16a34a' },
  { key: 'bike_3h',             name: 'Endurance 3h',        sport: 'bike', cat: 'endurance', desc: '3h Z2 with 2×20min Z3',       color: 'var(--lc-green-ink-2)' },
  { key: 'bike_big_gear',       name: 'Big Gear Strength',   sport: 'bike', cat: 'strength',  desc: '5×5min low-cadence @85%LT2',  color: '#0ea5e9' },
  { key: 'bike_cadence',        name: 'Cadence Drills',      sport: 'bike', cat: 'technique', desc: '6×3min high cadence Z2',      color: '#06b6d4' },
  { key: 'bike_ramp_test',      name: 'Ramp Test',           sport: 'bike', cat: 'race',      desc: '+20W every minute to failure', color: 'var(--lc-slate-500)' },
  { key: 'bike_recovery',       name: 'Recovery Spin',       sport: 'bike', cat: 'recovery',  desc: '45min @Z1',                   color: '#86efac' },

  // ── Run ─────────────────────────────────────────────────────────────────────
  { key: 'run_easy',            name: 'Easy Run',            sport: 'run',  cat: 'zone2',     desc: '45min @Z2',                   color: '#86efac' },
  { key: 'run_long',            name: 'Long Run',            sport: 'run',  cat: 'endurance', desc: '90min @Z1-Z2',                color: '#22c55e' },
  { key: 'run_long_progression', name: 'Progression Long Run', sport: 'run', cat: 'endurance', desc: '60min Z2 + 30min Z3 + 10min LT2', color: 'var(--lc-green-ink-2)' },
  { key: 'run_threshold',       name: 'Threshold Run',       sport: 'run',  cat: 'lt2',       desc: '2×15min @LT2',                color: '#f97316' },
  { key: 'run_tempo',           name: 'Tempo Run',           sport: 'run',  cat: 'tempo',     desc: '20min @90%LT2',               color: '#dc2626' },
  { key: 'run_cruise',          name: 'Cruise Intervals',    sport: 'run',  cat: 'lt2',       desc: '5×2km @LT2 + 90s jog',        color: '#7c3aed' },
  { key: 'run_marathon_pace',   name: 'Marathon Pace',       sport: 'run',  cat: 'race',      desc: '2×5km @LT1 + 3min jog',       color: '#ec4899' },
  { key: 'run_vo2max',          name: 'VO2max Run',          sport: 'run',  cat: 'vo2max',    desc: '6×3min @Z5 + jog',            color: '#ef4444' },
  { key: 'run_5x2',             name: 'Intervals 5×2',       sport: 'run',  cat: 'vo2max',    desc: '5×2min @Z5 + 2min jog',       color: 'var(--lc-red-ink)' },
  { key: 'run_yasso',           name: 'Yasso 800s',          sport: 'run',  cat: 'vo2max',    desc: '8×800m @Z4 + 400m jog',       color: '#f43f5e' },
  { key: 'run_mile_repeats',    name: 'Mile Repeats',        sport: 'run',  cat: 'lt2',       desc: '4×1600m @LT2 + 3min jog',     color: '#8b5cf6' },
  { key: 'run_fartlek',         name: 'Fartlek',             sport: 'run',  cat: 'tempo',     desc: '10×1min fast + 1min jog',     color: '#a855f7' },
  { key: 'run_hills',           name: 'Hill Repeats',        sport: 'run',  cat: 'hills',     desc: '8×60sec @Z5 + 2min',          color: '#6366f1' },
  { key: 'run_kenyan_hills',    name: 'Kenyan Hills',        sport: 'run',  cat: 'hills',     desc: '3×5min rolling @Z4 + 3min',   color: '#4f46e5' },
  { key: 'run_progressive',     name: 'Progressive Run',     sport: 'run',  cat: 'tempo',     desc: 'Z2→LT2 build',                color: '#f59e0b' },
  { key: 'run_1k_repeats',      name: '1 km Repeats',        sport: 'run',  cat: 'lt2',       desc: '10×1km @LT2 + 90s jog',       color: '#fb923c' },
  { key: 'run_400s',            name: '400m Repeats',        sport: 'run',  cat: 'sprint',    desc: '12×400m @Z5 + 90s jog',       color: '#e11d48' },
  { key: 'run_200s',            name: '200m Speed',          sport: 'run',  cat: 'sprint',    desc: '10×200m fast + 200m walk',    color: '#9f1239' },
  { key: 'run_strides',         name: 'Easy + Strides',      sport: 'run',  cat: 'technique', desc: '40min Z2 + 6×20s strides',    color: '#14b8a6' },
  { key: 'run_recovery',        name: 'Recovery Jog',        sport: 'run',  cat: 'recovery',  desc: '30min @Z1',                   color: '#86efac' },

  // ── Swim ────────────────────────────────────────────────────────────────────
  { key: 'swim_endurance',      name: 'Endurance Set',       sport: 'swim', cat: 'endurance', desc: '30min steady @Z2',            color: '#38bdf8' },
  { key: 'swim_aerobic_200s',   name: 'Aerobic 200s',        sport: 'swim', cat: 'zone2',     desc: '10×200m @Z2 + 20s rest',      color: '#22c55e' },
  { key: 'swim_open_water',     name: 'Open Water Prep',     sport: 'swim', cat: 'endurance', desc: '3×500m @Z2 + 45s rest',       color: '#0891b2' },
  { key: 'swim_threshold',      name: 'Threshold Set',       sport: 'swim', cat: 'lt2',       desc: '10×100m @LT2',                color: '#0ea5e9' },
  { key: 'swim_css_20x100',     name: 'CSS 20×100',          sport: 'swim', cat: 'lt2',       desc: '20×100m @LT2 + 10s rest',     color: '#2563eb' },
  { key: 'swim_5x400',          name: 'Threshold 5×400',     sport: 'swim', cat: 'lt2',       desc: '5×400m @LT2 + 30s rest',      color: '#1d4ed8' },
  { key: 'swim_200s',           name: '200s Set',            sport: 'swim', cat: 'lt2',       desc: '5×200m @LT2 + 30s rest',      color: '#2563eb' },
  { key: 'swim_broken_400s',    name: 'Broken 400s',         sport: 'swim', cat: 'race',      desc: '4×(4×100m @Z4 + 10s)',         color: '#ec4899' },
  { key: 'swim_descending',     name: 'Descending 4×200',    sport: 'swim', cat: 'tempo',     desc: '200m Z2→Z3→Z4→Z5 + 30s',      color: '#f59e0b' },
  { key: 'swim_pyramid',        name: 'Pyramid',             sport: 'swim', cat: 'lt2',       desc: '400-300-200-100m @LT2',       color: '#6366f1' },
  { key: 'swim_pull',           name: 'Pull Set',            sport: 'swim', cat: 'tempo',     desc: '3×400m @90%LT2',              color: '#a855f7' },
  { key: 'swim_sprint',         name: 'Sprint Set',          sport: 'swim', cat: 'sprint',    desc: '12×25m @Z5 + 30s rest',       color: '#ef4444' },
  { key: 'swim_16x25',          name: 'Sprint 16×25',        sport: 'swim', cat: 'sprint',    desc: '16×25m max + 40s rest',       color: 'var(--lc-red-ink)' },
  { key: 'swim_vo2_8x50',       name: 'VO2max 8×50',         sport: 'swim', cat: 'vo2max',    desc: '8×50m @Z5 + 30s rest',        color: '#f43f5e' },
  { key: 'swim_warmup_drills',  name: 'Drill Focus',         sport: 'swim', cat: 'technique', desc: 'WU + 8×50m drills + CD',      color: '#22c55e' },
  { key: 'swim_kick',           name: 'Kick Set',            sport: 'swim', cat: 'technique', desc: '8×50m kick + 20s rest',       color: '#f59e0b' },
  { key: 'swim_recovery',       name: 'Recovery Swim',       sport: 'swim', cat: 'recovery',  desc: '1200m easy @Z1',              color: '#86efac' },
];

/** Labels for preset / template categories that are not one of the athlete's own. */
export const PRESET_CATEGORY_LABELS = {
  endurance: 'Endurance', zone2: 'Zone 2', lt1: 'LT1', tempo: 'Tempo', lt2: 'LT2', vo2max: 'VO₂max',
  hills: 'Hills', race: 'Race pace', sprint: 'Sprint', recovery: 'Recovery', strength: 'Strength', technique: 'Technique',
};

export function buildPresetSteps(preset) {
  const p = () => `ps-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
  const blk = () => `blk-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;

  // 4-step progressive warm-up / cool-down — the same shape the palette blocks
  // produce (blockId + blockKind), so the chart shows one named block with
  // editable steps and the watch gets real laps instead of one long ramp.
  const rampBlock = (kind, stepType, zones, totalSecs) => {
    const id = blk();
    const per = Math.max(30, Math.round(totalSecs / zones.length));
    return zones.map((z) => ({
      clientId: p(), blockId: id, blockKind: kind, stepType,
      durationSeconds: per, powerTarget: { type: 'zone', value: z },
    }));
  };
  // Warm-up is the same in every preset: 4 warmup steps of 5 min (Z1→Z2→Z2→Z3).
  const WU  = ()         => rampBlock('warmup',   'warmup',   [1,2,2,3], 1200);
  const CD  = (dur=600)  => rampBlock('cooldown', 'cooldown', [3,2,2,1], dur);
  // Settle-in spin between the warm-up ramp and the first interval.
  const EZ  = (dur=300)  => ({ clientId:p(), stepType:'recovery', label:'Easy Z1', durationSeconds:dur, powerTarget:{type:'zone',value:1} });
  const WRK = (dur, pt)  => ({ clientId:p(), stepType:'work',                  durationSeconds:dur, powerTarget:pt });
  const REC = (dur=120)  => ({ clientId:p(), stepType:'recovery',              durationSeconds:dur, powerTarget:{type:'zone',value:1} });

  // Helper: build a repeat group (header + work + optional recovery)
  const GROUP = (reps, workDur, workPt, recDur=null, recPt={type:'zone',value:1}, workExtra={}) => {
    const gid = p();
    const out = [
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:reps, stepType:'work', durationSeconds:workDur, powerTarget:workPt, ...workExtra },
    ];
    if (recDur) out.push({ clientId:p(), groupId:gid, stepType:'recovery', durationSeconds:recDur, powerTarget:recPt });
    return out;
  };

  // Run distance repeats (10×1 km): distance-based work + time-based jog.
  // ~4:30/km estimate for chart sizing; the step editor re-estimates from the
  // athlete's own pace once a target is touched.
  const runDist = (m) => Math.round(m * 0.27);
  const RGROUP = (reps, meters, workPt, recSecs=90) => {
    const gid = p();
    return [
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:reps, stepType:'work',
        durationType:'distance', distanceMeters:meters, durationSeconds:runDist(meters), powerTarget:workPt },
      { clientId:p(), groupId:gid, stepType:'recovery', durationSeconds:recSecs, powerTarget:{type:'zone',value:1} },
    ];
  };

  // ── Bike ────────────────────────────────────────────────────────────────────
  if (preset === 'threshold_intervals')
    return [...WU(), EZ(), ...GROUP(5, 480, {type:'lt2'}, 180), ...CD(600)];
  if (preset === 'sweet_spot')
    return [...WU(), EZ(), ...GROUP(3, 900, {type:'percent_ftp',useRange:true,rangeMin:88,rangeMax:93}, 300), ...CD(600)];
  if (preset === 'vo2max')
    return [...WU(), EZ(), ...GROUP(6, 240, {type:'zone',value:5}, 240), ...CD(600)];
  if (preset === 'zone2')
    return [...WU(), WRK(3600,{type:'zone',value:2}), ...CD(600)];
  if (preset === 'over_under') {
    // Each set: 3×(3min under + 2min over), 3 sets with 5min rest
    const gid = p();
    const set = [
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:3, stepType:'work', durationSeconds:180, powerTarget:{type:'percent_lt2',value:95} },
      { clientId:p(), groupId:gid, stepType:'work', durationSeconds:120, powerTarget:{type:'percent_lt2',value:105} },
    ];
    return [...WU(), EZ(), ...set, REC(300), ...set, REC(300), ...set, ...CD(600)];
  }
  if (preset === 'pyramid') {
    // Each effort is standalone (different durations) — use individual steps
    const steps = [...WU(), EZ()];
    [120,240,360,240,120].forEach((dur,i,arr) => { steps.push(WRK(dur,{type:'lt2'})); if(i<arr.length-1) steps.push(REC(120)); });
    steps.push(...CD(600)); return steps;
  }
  if (preset === 'tempo')
    return [...WU(), EZ(), ...GROUP(2, 1200, {type:'percent_lt2',value:90}, 300), ...CD(600)];
  if (preset === 'lactate') {
    // Staircase — different zones, no grouping possible (each is different)
    const steps = [...WU(), EZ()];
    [2,2,3,3,4,5].forEach(z => { steps.push(WRK(360,{type:'zone',value:z})); steps.push(REC(60)); });
    steps.push(...CD(600)); return steps;
  }
  if (preset === 'bike_3030')
    return [...WU(), EZ(),
      ...GROUP(10, 30, {type:'zone',value:5}, 30), REC(300),
      ...GROUP(10, 30, {type:'zone',value:5}, 30), ...CD(600)];
  if (preset === 'bike_long')
    return [...WU(), WRK(1800,{type:'zone',value:2}),
      ...GROUP(3, 600, {type:'percent_lt2',value:90}, 300),
      WRK(1800,{type:'zone',value:2}), ...CD(600)];
  if (preset === 'bike_big_gear')
    // Low-cadence strength work — cadence range rides on the work step.
    return [...WU(), EZ(),
      ...GROUP(5, 300, {type:'percent_lt2',value:85}, 180, {type:'zone',value:1}, { cadenceMin:50, cadenceMax:60 }),
      ...CD(600)];
  if (preset === 'bike_recovery')
    return [WRK(2700,{type:'zone',value:1})];
  if (preset === 'bike_2x20')
    return [...WU(), EZ(), ...GROUP(2, 1200, {type:'lt2'}, 300), ...CD(600)];
  if (preset === 'bike_ss_4x10')
    return [...WU(), EZ(), ...GROUP(4, 600, {type:'percent_ftp',value:90}, 180), ...CD(600)];
  if (preset === 'bike_z3_hour')
    return [...WU(), WRK(3600,{type:'zone',value:3}), ...CD(600)];
  if (preset === 'bike_5x5')
    return [...WU(), EZ(), ...GROUP(5, 300, {type:'zone',value:5}, 300), ...CD(600)];
  if (preset === 'bike_4020')
    return [...WU(), EZ(),
      ...GROUP(8, 40, {type:'zone',value:5}, 20), REC(300),
      ...GROUP(8, 40, {type:'zone',value:5}, 20), REC(300),
      ...GROUP(8, 40, {type:'zone',value:5}, 20), ...CD(600)];
  if (preset === 'bike_anaerobic')
    return [...WU(), EZ(), ...GROUP(8, 60, {type:'percent_lt2',value:130}, 180), ...CD(600)];
  if (preset === 'bike_tabata')
    return [...WU(), EZ(),
      ...GROUP(8, 20, {type:'percent_lt2',value:170}, 10), REC(300),
      ...GROUP(8, 20, {type:'percent_lt2',value:170}, 10), ...CD(600)];
  if (preset === 'bike_sprints')
    return [...WU(), EZ(), ...GROUP(8, 15, {type:'percent_lt2',value:200}, 240), ...CD(600)];
  if (preset === 'bike_race_pace')
    return [...WU(), EZ(), ...GROUP(3, 900, {type:'lt2'}, 300), ...CD(600)];
  if (preset === 'bike_lt1_hour')
    return [...WU(), WRK(3600,{type:'lt1'}), ...CD(600)];
  if (preset === 'bike_3h')
    return [...WU(), WRK(3600,{type:'zone',value:2}),
      ...GROUP(2, 1200, {type:'zone',value:3}, 600),
      WRK(2400,{type:'zone',value:2}), ...CD(600)];
  if (preset === 'bike_cadence')
    return [...WU(), EZ(),
      ...GROUP(6, 180, {type:'zone',value:2}, 120, {type:'zone',value:1}, { cadenceMin:100, cadenceMax:110 }),
      ...CD(600)];
  if (preset === 'bike_ramp_test') {
    // +20 W a minute from 100 W; the athlete stops when the legs do.
    const steps = [...WU(), EZ()];
    for (let w = 100; w <= 460; w += 20) steps.push(WRK(60, {type:'watts', value:w}));
    steps.push(...CD(600)); return steps;
  }

  // ── Run ─────────────────────────────────────────────────────────────────────
  if (preset === 'run_easy')
    return [...WU(), WRK(2700,{type:'zone',value:2}), ...CD(300)];
  if (preset === 'run_long')
    return [...WU(), WRK(4800,{type:'zone',value:2}), WRK(600,{type:'zone',value:1}), ...CD(600)];
  if (preset === 'run_threshold')
    return [...WU(), EZ(), ...GROUP(2, 900, {type:'lt2'}, 300), ...CD(600)];
  if (preset === 'run_tempo')
    return [...WU(), EZ(), WRK(1200,{type:'percent_lt2',value:90}), ...CD(600)];
  if (preset === 'run_vo2max')
    return [...WU(), EZ(), ...GROUP(6, 180, {type:'zone',value:5}, 180), ...CD(600)];
  if (preset === 'run_fartlek')
    return [...WU(), EZ(), ...GROUP(10, 60, {type:'zone',value:4}, 60), ...CD(300)];
  if (preset === 'run_hills') {
    const steps = [...WU(), EZ()];
    for (let i = 0; i < 8; i++) { steps.push(WRK(60,{type:'zone',value:5})); if(i<7) steps.push(REC(120)); }
    steps.push(...CD(600)); return steps;
  }
  if (preset === 'run_progressive') {
    const steps = [...WU()];
    // 4 progressive blocks: Z2 → Z3 → Z4 → LT2
    [{type:'zone',value:2},{type:'zone',value:3},{type:'zone',value:4},{type:'lt2'}].forEach(pt => {
      steps.push(WRK(600, pt));
    });
    steps.push(...CD(300)); return steps;
  }
  if (preset === 'run_1k_repeats')
    return [...WU(), EZ(), ...RGROUP(10, 1000, {type:'lt2'}, 90), ...CD(600)];
  if (preset === 'run_400s')
    return [...WU(), EZ(), ...RGROUP(12, 400, {type:'zone',value:5}, 90), ...CD(600)];
  if (preset === 'run_strides')
    return [...WU(), WRK(2400,{type:'zone',value:2}), ...GROUP(6, 20, {type:'zone',value:5}, 60), ...CD(300)];
  if (preset === 'run_recovery')
    return [WRK(1800,{type:'zone',value:1})];
  if (preset === 'run_long_progression')
    return [...WU(), WRK(3600,{type:'zone',value:2}), WRK(1800,{type:'zone',value:3}), WRK(600,{type:'lt2'}), ...CD(600)];
  if (preset === 'run_cruise')
    return [...WU(), EZ(), ...RGROUP(5, 2000, {type:'lt2'}, 90), ...CD(600)];
  if (preset === 'run_marathon_pace')
    return [...WU(), EZ(), ...RGROUP(2, 5000, {type:'lt1'}, 180), ...CD(600)];
  if (preset === 'run_5x2')
    return [...WU(), EZ(), ...GROUP(5, 120, {type:'zone',value:5}, 120), ...CD(600)];
  if (preset === 'run_yasso') {
    const gid = p();
    return [...WU(), EZ(),
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:8, stepType:'work',
        durationType:'distance', distanceMeters:800, durationSeconds:runDist(800), powerTarget:{type:'zone',value:4} },
      { clientId:p(), groupId:gid, stepType:'recovery',
        durationType:'distance', distanceMeters:400, durationSeconds:Math.round(400 * 0.4), powerTarget:{type:'zone',value:1} },
      ...CD(600)];
  }
  if (preset === 'run_mile_repeats')
    return [...WU(), EZ(), ...RGROUP(4, 1600, {type:'lt2'}, 180), ...CD(600)];
  if (preset === 'run_kenyan_hills')
    return [...WU(), EZ(), ...GROUP(3, 300, {type:'zone',value:4}, 180), ...CD(600)];
  if (preset === 'run_200s') {
    const gid = p();
    return [...WU(), EZ(),
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:10, stepType:'work',
        durationType:'distance', distanceMeters:200, durationSeconds:runDist(200), powerTarget:{type:'zone',value:5} },
      { clientId:p(), groupId:gid, stepType:'recovery',
        durationType:'distance', distanceMeters:200, durationSeconds:Math.round(200 * 0.6), powerTarget:{type:'zone',value:1} },
      ...CD(600)];
  }

  // ── Swim (distance-based: durationType='distance', distanceMeters) ──────────
  // Estimate ~2:00/100m = 120 sec/100m for chart sizing
  const swDist = (m) => Math.round(m * 1.2); // approx durationSeconds from meters
  // 4-step distance ramps, mirroring the bike/run WU/CD blocks (400m → 4×100m).
  const swimRamp = (kind, stepType, zones, totalDist) => {
    const id = blk();
    const per = Math.max(25, Math.round(totalDist / zones.length / 25) * 25);
    return zones.map((z) => ({
      clientId: p(), blockId: id, blockKind: kind, stepType,
      durationType: 'distance', distanceMeters: per, durationSeconds: swDist(per),
      powerTarget: { type: 'zone', value: z },
    }));
  };
  const SWU = (dist=400) => swimRamp('warmup',   'warmup',   [1,2,2,3], dist);
  const SCD = (dist=200) => swimRamp('cooldown', 'cooldown', [3,2,2,1], dist);
  const SWRK = (dist, pt) => ({
    clientId:p(), stepType:'work',
    durationType:'distance', distanceMeters:dist, durationSeconds:swDist(dist), powerTarget:pt,
  });
  // Rest between reps stays time-based (e.g. 20s, 30s)
  const SRST = (secs=20) => ({ clientId:p(), stepType:'rest', durationSeconds:secs, powerTarget:{type:'open'} });

  // Swim group helper (distance-based work + time-based rest)
  const SGROUP = (reps, dist, workPt, restSecs=20) => {
    const gid = p();
    return [
      { clientId:p(), groupId:gid, isGroupHeader:true, groupRepeat:reps, stepType:'work',
        durationType:'distance', distanceMeters:dist, durationSeconds:swDist(dist), powerTarget:workPt },
      { clientId:p(), groupId:gid, stepType:'rest', durationSeconds:restSecs, powerTarget:{type:'open'} },
    ];
  };

  if (preset === 'swim_endurance')
    return [...SWU(400), SWRK(1600,{type:'zone',value:2}), ...SCD(200)];

  if (preset === 'swim_threshold')
    return [...SWU(400), ...SGROUP(10, 100, {type:'lt2'}, 20), ...SCD(200)];

  if (preset === 'swim_sprint')
    return [...SWU(400), ...SGROUP(12, 25, {type:'zone',value:5}, 30), ...SCD(200)];

  if (preset === 'swim_pyramid') {
    const steps = [...SWU(400)];
    [400,300,200,100].forEach((dist,i,arr) => {
      steps.push(SWRK(dist,{type:'lt2'}));
      if (i < arr.length-1) steps.push(SRST(20));
    });
    steps.push(...SCD(200)); return steps;
  }

  if (preset === 'swim_pull')
    return [...SWU(400), ...SGROUP(3, 400, {type:'percent_lt2',value:90}, 30), ...SCD(200)];

  if (preset === 'swim_warmup_drills')
    return [...SWU(400), ...SGROUP(8, 50, {type:'zone',value:2}, 20), ...SCD(200)];

  if (preset === 'swim_200s')
    return [...SWU(400), ...SGROUP(5, 200, {type:'lt2'}, 30), ...SCD(200)];

  if (preset === 'swim_kick')
    return [...SWU(400), ...SGROUP(8, 50, {type:'zone',value:3}, 20), ...SCD(200)];
  if (preset === 'swim_aerobic_200s')
    return [...SWU(400), ...SGROUP(10, 200, {type:'zone',value:2}, 20), ...SCD(200)];
  if (preset === 'swim_open_water')
    return [...SWU(400), ...SGROUP(3, 500, {type:'zone',value:2}, 45), ...SCD(200)];
  if (preset === 'swim_css_20x100')
    return [...SWU(400), ...SGROUP(20, 100, {type:'lt2'}, 10), ...SCD(200)];
  if (preset === 'swim_5x400')
    return [...SWU(400), ...SGROUP(5, 400, {type:'lt2'}, 30), ...SCD(200)];
  if (preset === 'swim_broken_400s') {
    // Four 400s, each broken into 4×100 with 10 s — held at race effort.
    const steps = [...SWU(400)];
    for (let i = 0; i < 4; i++) { steps.push(...SGROUP(4, 100, {type:'zone',value:4}, 10)); if (i < 3) steps.push(SRST(60)); }
    steps.push(...SCD(200)); return steps;
  }
  if (preset === 'swim_descending') {
    const steps = [...SWU(400)];
    [2,3,4,5].forEach((z, i) => { steps.push(SWRK(200,{type:'zone',value:z})); if (i < 3) steps.push(SRST(30)); });
    steps.push(...SCD(200)); return steps;
  }
  if (preset === 'swim_16x25')
    return [...SWU(400), ...SGROUP(16, 25, {type:'zone',value:5}, 40), ...SCD(200)];
  if (preset === 'swim_vo2_8x50')
    return [...SWU(400), ...SGROUP(8, 50, {type:'zone',value:5}, 30), ...SCD(200)];
  if (preset === 'swim_recovery')
    return [SWRK(1200,{type:'zone',value:1})];
  return [];
}

// ─── Power Target Editor ────────────────────────────────────────────────────
const TARGET_TYPES = [
  { value: 'open',        label: 'Open / Easy' },
  { value: 'zone',        label: 'Zone (Z1-Z5)' },
  { value: 'lt1',         label: 'LT1' },
  { value: 'lt2',         label: 'LT2 / Threshold' },
  { value: 'percent_lt1', label: '% of LT1' },
  { value: 'percent_lt2', label: '% of LT2' },
  { value: 'percent_ftp', label: '% of FTP' },
  { value: 'watts',       label: 'Exact watts' },
  { value: 'pace',        label: 'Exact pace' },
];

/**
 * The exact-value target the sport is actually ridden or run in.
 *
 * "Exact watts" was the only way to pin a number, which on a run is not a
 * number anybody uses — a coach writing 4x800 writes the pace they want held,
 * and the only way to say it here was to pick a zone and hope. Pace targets
 * are stored the way every other pace in the app is, seconds per kilometre or
 * per hundred metres.
 */
export function exactTargetTypeFor(sport) {
  return sport === 'run' || sport === 'swim' ? 'pace' : 'watts';
}

export function targetTypesFor(sport) {
  const drop = exactTargetTypeFor(sport) === 'pace' ? 'watts' : 'pace';
  return TARGET_TYPES.filter((t) => t.value !== drop);
}

// ─── Workout Preview Chart – hover tooltips, power labels, drag-to-resize ────
export function WorkoutChart({ steps, context, onStepResize, onStepClick, onStepPower, onStepMove }) {
  const { t: tr } = useTranslation('planner');
  const svgRef = useRef(null);
  const chartW = useNarrow() ? SVG_W_NARROW : SVG_W;
  const [hoveredInfo, setHoveredInfo]   = useState(null);
  const [dragState,   setDragState]     = useState(null);  // { clientId, startX, startDur, initTotal, svgPxW }
  const [dragPreview, setDragPreview]   = useState(null);  // { clientId, newDur }
  // Vertical drag on a bar = change that step's power. A repeat block draws one
  // step several times, so pulling any of its bars moves the whole lap — which
  // is what "grab the lap and raise it" means.
  const [powerDrag,   setPowerDrag]   = useState(null);  // { clientId, startY, startWatts, wattsPerPx }
  const [powerPreview, setPowerPreview] = useState(null); // { clientId, watts }
  // Grabbing a bar anywhere but its top edge moves it. The top edge is the one
  // place power changes, so the two gestures never fight over the same pixels.
  const [moveDrag, setMoveDrag] = useState(null);         // { clientId, overClientId }
  const barGeomRef = useRef([]);                          // [{ clientId, x, w }] in SVG units

  const expanded = useMemo(() => expandSteps(steps), [steps]);

  // Apply drag override when computing durations
  const getDur = useCallback((s) =>
    dragPreview?.clientId === s.clientId ? dragPreview.newDur : (s.durationSeconds || 0)
  , [dragPreview]);

  const total = useMemo(() => expanded.reduce((sum, s) => sum + getDur(s), 0), [expanded, getDur]);

  // Window-level drag handlers
  useEffect(() => {
    if (!dragState) return;
    const move = (e) => {
      const dx = e.clientX - dragState.startX;
      const secsPerPx = dragState.initTotal / dragState.svgPxW;
      const newDur = Math.max(15, Math.round(dragState.startDur + dx * secsPerPx));
      setDragPreview({ clientId: dragState.clientId, newDur });
      setHoveredInfo(null);
    };
    const up = (e) => {
      const dx = e.clientX - dragState.startX;
      const secsPerPx = dragState.initTotal / dragState.svgPxW;
      const newDur = Math.max(15, Math.round(dragState.startDur + dx * secsPerPx));
      onStepResize?.(dragState.clientId, newDur);
      setDragState(null);
      setDragPreview(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [dragState, onStepResize]);

  useEffect(() => {
    if (!moveDrag) return;
    // Which bar the pointer is over, from the x position — the bars are laid
    // out left to right in `barGeom`, so this needs no hit-testing per element.
    const barAt = (clientX) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || !rect.width) return null;
      const xSvg = ((clientX - rect.left) / rect.width) * chartW;
      const hit = barGeomRef.current.find((b) => xSvg >= b.x && xSvg <= b.x + b.w);
      return hit ? hit.clientId : null;
    };
    const move = (e) => {
      const over = barAt(e.clientX);
      if (over) setMoveDrag((d) => (d && d.overClientId !== over ? { ...d, overClientId: over } : d));
    };
    const up = (e) => {
      const over = barAt(e.clientX);
      if (over && over !== moveDrag.clientId) onStepMove?.(moveDrag.clientId, over);
      setMoveDrag(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [moveDrag, onStepMove, chartW]);

  useEffect(() => {
    if (!powerDrag) return;
    // Up is more, which is why dy is subtracted rather than added.
    const wattsAt = (clientY) => {
      const dy = clientY - powerDrag.startY;
      return Math.max(1, Math.round(powerDrag.startWatts - dy * powerDrag.wattsPerPx));
    };
    const move = (e) => {
      setPowerPreview({ clientId: powerDrag.clientId, watts: wattsAt(e.clientY) });
      setHoveredInfo(null);
    };
    const up = (e) => {
      onStepPower?.(powerDrag.clientId, wattsAt(e.clientY));
      setPowerDrag(null);
      setPowerPreview(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [powerDrag, onStepPower]);

  if (!total || expanded.length === 0) return (
    <div className="flex items-center justify-center h-24 text-xs text-slate-300">{tr('chart.empty')}</div>
  );

  const W = chartW, H = SVG_H;
  const allWatts = expanded.map(s => barWatts(s.powerTarget, context));
  const maxW = Math.max(...allWatts, 1);
  const ltLabels = ltReferenceLabels(context);
  const FLOOR = 0.06;

  let cx = 0;
  const bars = expanded.map((s, i) => {
    const dur = getDur(s);
    const w   = Math.max(1, (dur / total) * W);
    const watts = barWatts(s.powerTarget, context);
    const barH  = Math.max(FLOOR, watts / maxW) * H;
    const x = cx; cx += w;
    const bw = Math.max(1, w - 1);
    let fill = STEP_COLORS[s.stepType]?.bg || 'var(--lc-slate-400)';
    if (s.powerTarget?.type === 'zone') fill = ZONE_COLORS[Math.min((s.powerTarget.value||1)-1, 4)];
    return { s, i, x, w, bw, barH, watts: Math.round(watts), fill, dur, powerLabel: formatTargetLabel(s.powerTarget, context?.sport) };
  });

  // The window-level move handler runs outside React's render, so it reads the
  // geometry from a ref rather than closing over a stale `bars`.
  barGeomRef.current = bars.map(({ s, x, w }) => ({ clientId: s.clientId, x, w }));

  return (
    <div className="relative select-none">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height: 120, cursor: dragState ? 'ew-resize' : 'default' }}
        onMouseLeave={() => { if (!dragState) setHoveredInfo(null); }}
      >
        {bars.map(({ s, i, x, w, bw, barH: barHRaw, watts: wattsRaw, fill, dur, powerLabel: powerLabelRaw }) => {
          const xc = x + w / 2;
          const isDragging = dragState?.clientId === s.clientId;
          const isPowerDragging = powerPreview?.clientId === s.clientId;
          const isBeingMoved = moveDrag?.clientId === s.clientId;
          const isMoveTarget = moveDrag && moveDrag.overClientId === s.clientId && moveDrag.clientId !== s.clientId;
          // While a lap is being pulled, every bar drawn from that step follows
          // — the whole repeat rises together, which is the point.
          const watts = isPowerDragging ? powerPreview.watts : wattsRaw;
          const barH = isPowerDragging ? Math.max(FLOOR, watts / maxW) * H : barHRaw;
          const powerLabel = isPowerDragging ? `${Math.round(watts)}W` : powerLabelRaw;

          // A step the composer is still describing is drawn faintly and
          // outlined, never as a solid bar among the real ones.
          const isDraft = Boolean(s.isDraft);
          const solid = isDragging ? 1 : 0.85;
          const baseOpacity = isDraft ? 0.3 : solid;

          let shape;
          if (s.isRamp && s.stepType === 'warmup') {
            shape = <polygon key={`sh${i}`} points={`${x},${H} ${x+bw},${H-barH} ${x+bw},${H}`} fill={fill} opacity={baseOpacity} />;
          } else if (s.isRamp && s.stepType === 'cooldown') {
            shape = <polygon key={`sh${i}`} points={`${x},${H-barH} ${x},${H} ${x+bw},${H}`} fill={fill} opacity={baseOpacity} />;
          } else {
            shape = <rect key={`sh${i}`} x={x} y={H-barH} width={bw} height={barH} fill={fill} rx={2}
              opacity={isBeingMoved ? 0.35 : baseOpacity}
              stroke={isDraft ? fill : (isMoveTarget ? 'var(--lc-brand-ink-2)' : 'none')}
              strokeDasharray={isDraft ? '3 2' : undefined}
              strokeWidth={isDraft ? 1.5 : (isMoveTarget ? 2 : 0)} />;
          }

          return (
            <g
              key={i}
              style={{ cursor: onStepMove ? (isBeingMoved ? 'grabbing' : 'grab') : (onStepClick ? 'pointer' : 'default') }}
              onMouseDown={(e) => {
                if (!onStepMove || e.button !== 0) return;
                e.preventDefault();
                setMoveDrag({ clientId: s.clientId, overClientId: s.clientId });
                setHoveredInfo(null);
              }}
              onMouseEnter={() => {
                if (dragState) return;
                const distM = resolveStepDistanceMeters(s, context, dur);
                setHoveredInfo({
                  xPct: (xc / W) * 100,
                  s,
                  watts,
                  powerLabel,
                  dur: fmtDuration(dur),
                  distM,
                  previewLabel: formatStepPreviewLabel(s, context, dur),
                  barH,
                });
              }}
              onTouchStart={(e) => {
                // Show tooltip on tap (mobile)
                e.preventDefault();
                const distM = resolveStepDistanceMeters(s, context, dur);
                setHoveredInfo({
                  xPct: (xc / W) * 100,
                  s,
                  watts,
                  powerLabel,
                  dur: fmtDuration(dur),
                  distM,
                  previewLabel: formatStepPreviewLabel(s, context, dur),
                  barH,
                });
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                // Brief delay so tooltip is visible, then dismiss
                setTimeout(() => setHoveredInfo(null), 1800);
                if (!dragState && onStepClick) onStepClick(s.clientId);
              }}
              onClick={() => { if (!dragState && onStepClick) onStepClick(s.clientId); }}
            >
              {shape}

              {/* Duration / distance label above bar */}
              {w > 32 && (() => {
                const primary = formatStepPreviewLabel(s, context, dur);
                const sub = formatStepPreviewSubLabel(s, context, dur);
                return (
                  <>
                    <text x={xc} y={Math.max(H - barH - (sub ? 12 : 4), 10)} textAnchor="middle" fontSize={10} fill={isDragging ? 'var(--lc-slate-800)' : 'var(--lc-slate-600)'} fontWeight="600" fontFamily="system-ui,sans-serif">
                      {primary}
                    </text>
                    {sub && w > 44 && (
                      <text x={xc} y={Math.max(H - barH - 2, 18)} textAnchor="middle" fontSize={8} fill={isDragging ? 'var(--lc-slate-500)' : 'var(--lc-slate-400)'} fontWeight="500" fontFamily="system-ui,sans-serif">
                        {sub}
                      </text>
                    )}
                  </>
                );
              })()}

              {/* Power label inside bar */}
              {w > 28 && barH > 18 && powerLabel && (
                <text x={xc} y={H-barH/2+4} textAnchor="middle" fontSize={9} fill="rgba(255,255,255,0.97)" fontWeight="bold" fontFamily="system-ui,sans-serif">
                  {powerLabel}
                </text>
              )}

              {/* Power grip — the top edge only. Dragging the body moves the
                  bar instead, so the gesture you get is the one you aimed at. */}
              {onStepPower && barH > 6 && (
                <rect
                  x={x} y={Math.max(0, H - barH - 4)} width={bw} height={9}
                  fill="transparent"
                  style={{ cursor: 'ns-resize' }}
                  onMouseEnter={() => setHoveredInfo(null)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = svgRef.current?.getBoundingClientRect();
                    const pxH = rect?.height || 120;
                    setPowerDrag({
                      clientId: s.clientId,
                      startY: e.clientY,
                      startWatts: watts,
                      // SVG units per screen pixel, then watts per SVG unit.
                      wattsPerPx: (maxW / H) * (H / pxH),
                    });
                  }}
                />
              )}

              {/* Resize handle – right edge of bar */}
              {onStepResize && (
                <rect
                  x={x + w - 5} y={0} width={10} height={H}
                  fill="transparent"
                  style={{ cursor: 'ew-resize' }}
                  onMouseEnter={() => setHoveredInfo(null)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const svgPxW = svgRef.current?.getBoundingClientRect().width || 600;
                    setDragState({ clientId: s.clientId, startX: e.clientX, startDur: dur, initTotal: total, svgPxW });
                  }}
                />
              )}
            </g>
          );
        })}

        {/* LT reference lines — watts on the bike, pace for run and swim */}
        {context.lt2Power && ltLabels.lt2 && (() => {
          const y = H - (context.lt2Power / maxW) * H;
          const lw = Math.max(50, ltLabels.lt2.length * 5.2 + 24);
          const ly = Math.max(y, 9);   // at the very top the label was cut in half
          return (
            <g>
              <line x1={0} y1={y} x2={W} y2={y} stroke="#f87171" strokeWidth={1} strokeDasharray="5 4" opacity={0.7}/>
              <rect x={W - lw - 2} y={ly - 9} width={lw} height={12} rx={3} fill="var(--lc-red-tint)" opacity={0.9}/>
              <text x={W - 2 - lw / 2} y={ly + 0.5} textAnchor="middle" fontSize={8} fill="#ef4444" fontWeight="700" fontFamily="system-ui,sans-serif">
                LT2 {ltLabels.lt2}
              </text>
            </g>
          );
        })()}
        {context.lt1Power && ltLabels.lt1 && (() => {
          const y = H - (context.lt1Power / maxW) * H;
          const lw = Math.max(50, ltLabels.lt1.length * 5.2 + 24);
          const ly = Math.max(y, 9);   // at the very top the label was cut in half
          return (
            <g>
              <line x1={0} y1={y} x2={W} y2={y} stroke="#34d399" strokeWidth={1} strokeDasharray="5 4" opacity={0.7}/>
              <rect x={W - lw - 2} y={ly - 9} width={lw} height={12} rx={3} fill="var(--lc-green-tint-2)" opacity={0.9}/>
              <text x={W - 2 - lw / 2} y={ly + 0.5} textAnchor="middle" fontSize={8} fill="#16a34a" fontWeight="700" fontFamily="system-ui,sans-serif">
                LT1 {ltLabels.lt1}
              </text>
            </g>
          );
        })()}
      </svg>

      {/* Hover tooltip (hidden during drag) */}
      {hoveredInfo && !dragState && (() => {
        const stepCol = STEP_COLORS[hoveredInfo.s.stepType] || STEP_COLORS.work;
        const hoveredBlock = blockForStep(steps, hoveredInfo.s);

        // Where the tooltip sits, decided once. The arrow used to be nailed to
        // the bottom pointing down, which was right only while the tooltip
        // floated above the bar — once it hung below, it pointed away from the
        // thing it was describing.
        const CHART_H = 120;
        const TOOLTIP_H = 88;
        const GAP = 6;
        const barH = hoveredInfo.barH ?? 40;
        const above = !hoveredBlock && barH + GAP + TOOLTIP_H <= CHART_H;
        const tooltipStyle = {
          left: `${Math.min(Math.max(hoveredInfo.xPct, 8), 92)}%`,
          transform: 'translateX(-50%)',
          whiteSpace: 'nowrap',
          ...(above
            ? { bottom: `${barH + GAP}px` }
            // A block list is taller than the chart, so there is no "inside" to
            // fit it in — it hangs below, the direction the modal scrolls.
            : { top: hoveredBlock ? `${CHART_H + GAP}px` : `${Math.max(GAP, CHART_H - barH + GAP)}px` }),
        };
        return (
          <div
            className="absolute pointer-events-none z-20"
            style={tooltipStyle}
          >
            {!above && (
              <div className="flex justify-center">
                <div className="w-3 h-2 overflow-hidden">
                  <div className="w-3 h-3 bg-white border-l border-t border-slate-200 rotate-45 translate-y-1.5 mx-auto"/>
                </div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden min-w-[120px]"
              style={{ boxShadow: '0 4px 20px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.06)' }}>
              {/* Colored accent top */}
              <div className="h-1.5 w-full" style={{ backgroundColor: stepCol.bg }}/>

              {/* A hovered bar belongs to a block more often than it stands
                  alone — a ramp is one thing the athlete added. Reading one bar
                  of eight says nothing about the shape, so the whole block is
                  listed and the hovered step is marked within it. */}
              {hoveredBlock && (
                <div className="px-3 pt-2.5 pb-1 border-b border-slate-100">
                  <div className="text-xs font-bold text-slate-800 mb-1.5">
                    {tr('chart.blockInSteps', { count: hoveredBlock.steps.length, label: BLOCK_LABELS[hoveredBlock.blockKind] ? tr(`blocks.${hoveredBlock.blockKind}`) : hoveredBlock.reps > 1 ? tr('blocks.intervals') : tr('blocks.generic') })}
                    {hoveredBlock.reps > 1 ? ` · ${hoveredBlock.reps}×` : ''}
                  </div>
                  <div className="max-h-[168px] overflow-y-auto -mx-1 px-1">
                    {hoveredBlock.steps.map((bs, i) => {
                      const bw = resolveTargetWatts(bs.powerTarget, context);
                      const bp = resolvePaceForSport(bs.powerTarget, context);
                      const isHovered = bs.clientId === hoveredInfo.s.clientId;
                      return (
                        <div
                          key={bs.clientId || i}
                          className={`flex items-baseline gap-2 py-0.5 rounded px-1 ${isHovered ? 'bg-slate-100' : ''}`}
                        >
                          <span className="text-[10px] text-slate-400 tabular-nums w-3 shrink-0">{i + 1}</span>
                          <span className="text-[11px] text-slate-700 tabular-nums">
                            {fmtDuration(bs.durationSeconds || 0)}
                          </span>
                          {bp ? (
                            <span className="text-[11px] font-semibold text-slate-900 tabular-nums ml-auto">
                              {bp.label}{bp.unit}
                            </span>
                          ) : (context.sport === 'run' || context.sport === 'swim') ? null : bw > 0 && (
                            <span className="text-[11px] font-semibold text-slate-900 tabular-nums ml-auto">
                              {Math.round(bw)} W
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1.5 mb-0.5">
                    {tr('chart.startEnd', { start: fmtShort(hoveredBlock.startSec), end: fmtShort(hoveredBlock.endSec) })}
                  </div>
                </div>
              )}
              <div className="px-3 py-2.5">
                <div className="flex items-center gap-1.5 mb-1.5">
                  <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: stepCol.bg }}/>
                  <span className="text-xs font-bold capitalize" style={{ color: stepCol.text }}>
                    {hoveredInfo.s.label || tr(`stepTypes.${hoveredInfo.s.stepType}`, { defaultValue: hoveredInfo.s.stepType })}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  {(() => {
                    const isDistSport = context.sport === 'run' || context.sport === 'swim';
                    const distM = hoveredInfo.distM || 0;
                    const showDist = isDistSport && distM > 0;
                    return (
                      <>
                        {showDist && (
                          <div className="text-center">
                            <div className="text-[10px] text-slate-400 font-medium">{tr('common:metrics.distance')}</div>
                            <div className="font-bold text-slate-800 text-sm">{fmtDistance(distM)}</div>
                          </div>
                        )}
                        <div className="text-center">
                          <div className="text-[10px] text-slate-400 font-medium">
                            {showDist ? tr('common:metrics.duration') : (hoveredInfo.s.durationType === 'distance' ? tr('common:metrics.distance') : tr('common:metrics.duration'))}
                          </div>
                          <div className="font-bold text-slate-800 text-sm">
                            {showDist
                              ? hoveredInfo.dur
                              : hoveredInfo.s.durationType === 'distance'
                                ? fmtDistance(hoveredInfo.s.distanceMeters || 0)
                                : hoveredInfo.dur}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                  {hoveredInfo.powerLabel && (() => {
                    const paceInfo = resolvePaceForSport(hoveredInfo.s.powerTarget, context);
                    const isBike = !paceInfo && (context.sport === 'bike' || !context.sport);
                    return (
                      <div className="text-center border-l border-slate-100 pl-3">
                        <div className="text-[10px] text-slate-400 font-medium">
                          {paceInfo ? tr('common:metrics.pace') : tr('common:metrics.power')}
                        </div>
                        <div className="font-bold text-sm" style={{ color: stepCol.bg }}>{hoveredInfo.powerLabel}</div>
                        {paceInfo
                          ? <div className="text-[10px] text-slate-400">~{paceInfo.label} {paceInfo.unit}</div>
                          : isBike && hoveredInfo.watts > 0 && <div className="text-[10px] text-slate-400">~{hoveredInfo.watts} W</div>
                        }
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
            {/* Arrow — points at the bar, whichever side the card ended up on. */}
            {above && (
              <div className="flex justify-center">
                <div className="w-3 h-2 overflow-hidden">
                  <div className="w-3 h-3 bg-white border-r border-b border-slate-100 rotate-45 -translate-y-1.5 mx-auto"/>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Live drag label */}
      {dragState && dragPreview && (() => {
        const step = expanded.find((x) => x.clientId === dragPreview.clientId);
        return (
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 mb-1 bg-violet-700 text-white text-[10px] font-bold rounded px-2 py-0.5 pointer-events-none z-20">
            {step
              ? formatStepPreviewLabel(step, context, dragPreview.newDur)
              : fmtDuration(dragPreview.newDur)}
          </div>
        );
      })()}
    </div>
  );
}

// ─── Workout Summary (duration, TSS, zone time) ──────────────────────────────
function WorkoutSummary({ steps, context }) {
  const { t: tr } = useTranslation('planner');
  const { ftp = 250, lt1Power, lt2Power, cyclingZones, sport } = context;
  const isDistSport = sport === 'run' || sport === 'swim';
  // Prefer profile lt1/lt2, then explicit context values, then calculated fallback
  const lt1 = cyclingZones?.lt1 || lt1Power || ftp * 0.75;
  const lt2 = cyclingZones?.lt2 || lt2Power || ftp;

  const stats = useMemo(() => {
    const exp = expandSteps(steps);
    let totalSecs = 0, totalDist = 0, tssSum = 0, workSecs = 0, belowLt1 = 0, lt1Zone = 0, lt2Zone = 0, wattsSec = 0;
    exp.forEach(s => {
      const dur = s.durationSeconds || 0; totalSecs += dur;
      if (isDistSport) totalDist += resolveStepDistanceMeters(s, context);
      const w   = resolveTargetWatts(s.powerTarget, context);
      tssSum   += (dur / 3600) * (w / (ftp||250)) ** 2 * 100;
      wattsSec += w * dur;
      if (s.stepType === 'work') workSecs += dur;
      if (w >= lt2) lt2Zone += dur; else if (w >= lt1) lt1Zone += dur; else belowLt1 += dur;
    });
    const avgPower = totalSecs > 0 ? Math.round(wattsSec / totalSecs) : null;
    return { totalSecs, totalDist, tss: Math.round(tssSum), workSecs, belowLt1, lt1Zone, lt2Zone, avgPower };
  }, [steps, ftp, lt1, lt2, context, isDistSport]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!stats.totalSecs) return null;
  const T = stats.totalSecs;

  const summaryTiles = isDistSport
    ? [
        [tr('common:metrics.distance'), stats.totalDist > 0 ? fmtDistance(stats.totalDist) : '—'],
        [tr('common:metrics.duration'), fmtShort(stats.totalSecs)],
        [tr('modal.estTss'), `~${stats.tss}`],
        [tr('modal.workTime'), fmtShort(stats.workSecs)],
      ]
    : [
        [tr('common:metrics.duration'), fmtShort(stats.totalSecs)],
        [tr('modal.estTss'), `~${stats.tss}`],
        [tr('modal.workTime'), fmtShort(stats.workSecs)],
        [tr('modal.avgPower'), stats.avgPower ? `~${stats.avgPower} W` : '—'],
      ];

  return (
    <div>
      {/* 2×2 on phones — four columns squeeze the numbers unreadably small. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-2 gap-y-1.5 text-center mb-2">
        {summaryTiles.map(([label, val]) => (
          <div key={label}>
            <div className="text-[9px] text-slate-400 uppercase tracking-wide">{label}</div>
            <div className="text-sm font-bold text-slate-700">{val}</div>
          </div>
        ))}
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100">
        {stats.belowLt1 > 0 && <div style={{ width:`${(stats.belowLt1/T)*100}%`, backgroundColor:'#93c5fd' }}/>}
        {stats.lt1Zone  > 0 && <div style={{ width:`${(stats.lt1Zone/T)*100}%`,  backgroundColor:'#fbbf24' }}/>}
        {stats.lt2Zone  > 0 && <div style={{ width:`${(stats.lt2Zone/T)*100}%`,  backgroundColor:'#f87171' }}/>}
      </div>
      <div className="flex justify-between mt-1 text-[9px]">
        <span className="text-blue-400">{tr('chart.belowLt1', { time: fmtShort(stats.belowLt1) })}</span>
        <span className="text-amber-400">{tr('chart.betweenLt', { time: fmtShort(stats.lt1Zone) })}</span>
        <span className="text-red-400">{tr('chart.aboveLt2', { time: fmtShort(stats.lt2Zone) })}</span>
      </div>
    </div>
  );
}

function buildQuickIntervalStep({ stepType, durMode, durStr, distStr, target, context, groupMeta = {} }) {
  const base = {
    clientId: uid(),
    stepType,
    powerTarget: { ...target },
    ...groupMeta,
  };
  if (durMode === 'distance') {
    const meters = parseDistance(distStr);
    const durationSeconds = estimateSecondsFromDistance(meters, target, context);
    if (!meters || !durationSeconds) return null;
    return { ...base, durationType: 'distance', distanceMeters: meters, durationSeconds };
  }
  const durationSeconds = parseDuration(durStr);
  if (!durationSeconds) return null;
  return { ...base, durationSeconds };
}

function intervalStepSeconds(durMode, durStr, distStr, target, context) {
  if (durMode === 'distance') {
    return estimateSecondsFromDistance(parseDistance(distStr), target, context);
  }
  return parseDuration(durStr);
}

function formatIntervalStepLabel(durMode, durStr, distStr) {
  if (durMode === 'distance') {
    const m = parseDistance(distStr);
    return m > 0 ? fmtDistance(m) : distStr;
  }
  const s = parseDuration(durStr);
  return s > 0 ? fmtDuration(s) : durStr;
}

// ─── Quick Interval Block Builder ────────────────────────────────────────────

/**
 * TargetRow renders the "Work / Recovery" line in the Quick Interval Block
 * builder. CRITICAL: this component MUST live at module scope, not inside
 * QuickIntervalAdder. When it was nested as a local function, every keystroke
 * triggered a parent re-render, which created a brand-new TargetRow function
 * reference, which React treated as a different component type → it
 * unmounted the entire row and remounted it. Each remount blew away the
 * focused <input>, so after typing one character the cursor jumped out.
 * Hoisting it here keeps the function identity stable across renders, so
 * inputs keep their focus and selection while you type.
 */
function TargetRow({ context, label, color, dur, setDur, dist, setDist, durMode, setDurMode, target, setTarget }) {
  const { t: tr } = useTranslation('planner');
  const canDist = context.sport === 'run' || context.sport === 'swim';
  const isDistMode = canDist && durMode === 'distance';
  const showOverride = ['lt1', 'lt2', 'zone', 'percent_ftp', 'percent_lt1', 'percent_lt2'].includes(target.type);
  const calcW = showOverride ? Math.round(resolveTargetWatts(target, context)) : null;
  const paceInfo = showOverride ? resolvePaceForSport(target, context) : null;
  const hasOverride = target.override != null;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className={`text-xs font-semibold w-16 shrink-0 ${color}`}>{label}</span>
      <div className="flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
        {isDistMode ? (
          <input type="text" value={dist} onChange={e=>setDist(e.target.value)}
            className="w-20 text-xs text-center border-0 px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-violet-300 bg-white" placeholder="400m"/>
        ) : (
          <input type="text" value={dur} onChange={e=>setDur(e.target.value)}
            className="w-16 text-xs text-center border-0 px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-violet-300 bg-white" placeholder="mm:ss"/>
        )}
      </div>
      {canDist && (
        <button
          type="button"
          onClick={() => setDurMode(isDistMode ? 'time' : 'distance')}
          title={isDistMode ? tr('builder.switchToTime') : tr('builder.switchToDistance')}
          className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition-all ${
            isDistMode ? 'bg-sky-50 border-sky-300 text-sky-600' : 'border-slate-200 text-slate-500'
          }`}
        >
          {isDistMode ? tr('builder.modeDist') : tr('builder.modeTime')}
        </button>
      )}
      <span className="text-xs text-slate-400">@</span>
      <select value={target.type} onChange={e=>setTarget({type:e.target.value, value:target.value||4, override:undefined})}
        className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white focus:outline-none">
        {TARGET_TYPES.filter(t=>t.value!=='open').map(tt=><option key={tt.value} value={tt.value}>{tr(`targetTypes.${tt.value}`)}</option>)}
      </select>
      {target.type==='zone' && (
        <select value={target.value||4} onChange={e=>setTarget({...target,value:Number(e.target.value),override:undefined})}
          className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white focus:outline-none">
          {[1,2,3,4,5].map(z=><option key={z} value={z}>Z{z}</option>)}
        </select>
      )}
      {['percent_ftp','percent_lt1','percent_lt2'].includes(target.type) && (
        <div className="flex items-center gap-1">
          <input type="number" step={1} min={1} max={300} value={target.value||90} onChange={e=>setTarget({...target,value:Number(e.target.value),override:undefined})}
            className="w-14 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none bg-white" placeholder="%"/>
          <span className="text-xs text-slate-400">%</span>
        </div>
      )}
      {target.type==='watts' && (
        <div className="flex items-center gap-1">
          <input type="number" step={1} min={1} value={target.value||''} onChange={e=>setTarget({...target,value:Number(e.target.value)})}
            className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none bg-white" placeholder="W"/>
          <span className="text-xs text-slate-400">W</span>
        </div>
      )}
      {/* Editable exact-watts override for calculated targets (bike) or pace override (run/swim) */}
      {showOverride && calcW != null && calcW > 0 && !paceInfo && (
        <div className="flex items-center gap-1">
          <input
            type="number"
            step={1}
            min={1}
            value={hasOverride ? target.override : ''}
            placeholder={String(calcW)}
            onChange={e => {
              const v = e.target.value;
              setTarget({ ...target, override: v === '' ? undefined : Number(v) });
            }}
            className={`w-16 text-xs text-center rounded-lg px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-violet-300 bg-white transition-colors ${
              hasOverride
                ? 'border-2 border-violet-400 font-semibold text-violet-700'
                : 'border border-dashed border-slate-300 text-slate-400 placeholder:text-slate-300'
            }`}
          />
          <span className="text-xs text-slate-400">W</span>
          {hasOverride && (
            <button
              onClick={() => setTarget({ ...target, override: undefined })}
              title={tr('builder.resetCalculated')}
              className="text-[10px] text-slate-400 hover:text-violet-600 leading-none"
            >↺</button>
          )}
        </div>
      )}
      {showOverride && paceInfo && (
        <span className="text-[10px] text-slate-400">~{paceInfo.label}{paceInfo.unit}</span>
      )}
    </div>
  );
}

function QuickIntervalAdder({ context, onAdd, open: openProp, onOpenChange }) {
  const { t: tr } = useTranslation('planner');
  const isDistSport = context.sport === 'run' || context.sport === 'swim';
  const [openInternal, setOpenInternal] = useState(false);
  const open = openProp ?? openInternal;
  const setOpen = onOpenChange ?? setOpenInternal;
  const [reps, setReps] = useState(5);
  const [workDur, setWorkDur] = useState('5:00');
  const [workDist, setWorkDist] = useState(context.sport === 'swim' ? '100m' : '1 km');
  const [workDurMode, setWorkDurMode] = useState(isDistSport ? 'distance' : 'time');
  const [workTarget, setWorkTarget] = useState({ type: 'lt2' });
  const [recDur, setRecDur] = useState('2:00');
  const [recDist, setRecDist] = useState(context.sport === 'swim' ? '100m' : '400m');
  const [recDurMode, setRecDurMode] = useState('time');
  const [recTarget, setRecTarget] = useState({ type: 'zone', value: 1 });

  const wSecs = intervalStepSeconds(workDurMode, workDur, workDist, workTarget, context);
  const rSecs = intervalStepSeconds(recDurMode, recDur, recDist, recTarget, context);

  const handleAdd = () => {
    if (!wSecs || reps < 1) return;
    const gid = uid();
    const workStep = buildQuickIntervalStep({
      stepType: 'work',
      durMode: workDurMode,
      durStr: workDur,
      distStr: workDist,
      target: workTarget,
      context,
      groupMeta: { groupId: gid, isGroupHeader: true, groupRepeat: reps },
    });
    if (!workStep) return;
    const newSteps = [workStep];
    if (rSecs > 0) {
      const recStep = buildQuickIntervalStep({
        stepType: 'recovery',
        durMode: recDurMode,
        durStr: recDur,
        distStr: recDist,
        target: recTarget,
        context,
        groupMeta: { groupId: gid },
      });
      if (recStep) newSteps.push(recStep);
    }
    onAdd(newSteps);
    setOpen(false);
  };

  if (!open) return (
    <button onClick={()=>setOpen(true)}
      className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-violet-200 text-violet-500 text-xs font-semibold hover:bg-violet-50 hover:border-violet-300 transition-colors w-full justify-center">
      <ArrowPathIcon className="w-3.5 h-3.5"/>
      {tr('quick.open')}
    </button>
  );

  return (
    <div className="rounded-xl border-2 border-violet-200 bg-violet-50/30 p-3 flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <ArrowPathIcon className="w-3.5 h-3.5 text-violet-500 shrink-0"/>
        <span className="text-xs font-bold text-violet-700">{tr('quick.title')}</span>
        <button onClick={()=>setOpen(false)} className="ml-auto p-0.5 rounded hover:bg-violet-100 text-slate-400 hover:text-slate-600">
          <XMarkIcon className="w-3.5 h-3.5"/>
        </button>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-600 font-medium w-16 shrink-0">{tr('common:metrics.repeat')}</span>
        <input type="number" min={1} max={99} step={1} value={reps} onChange={e=>setReps(Math.max(1,Number(e.target.value)))}
          className="w-14 text-xs text-center border border-violet-200 rounded-lg px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-violet-400 bg-white"/>
        <span className="text-xs text-slate-400">{tr('quick.times')}</span>
      </div>
      <TargetRow context={context} label={tr('stepTypes.work')} color="text-violet-600" dur={workDur} setDur={setWorkDur} dist={workDist} setDist={setWorkDist} durMode={workDurMode} setDurMode={setWorkDurMode} target={workTarget} setTarget={setWorkTarget}/>
      <TargetRow context={context} label={tr('stepTypes.recovery')} color="text-emerald-600" dur={recDur} setDur={setRecDur} dist={recDist} setDist={setRecDist} durMode={recDurMode} setDurMode={setRecDurMode} target={recTarget} setTarget={setRecTarget}/>
      {wSecs > 0 && (() => {
        const wW = resolveTargetWatts(workTarget, context);
        const rW = resolveTargetWatts(recTarget, context);
        const wPace = resolvePaceForSport(workTarget, context);
        const totalSecs = wSecs + (rSecs > 0 ? rSecs : 0);
        const avgW = totalSecs > 0 ? Math.round((wW * wSecs + (rSecs > 0 ? rW * rSecs : 0)) / totalSecs) : null;
        const workLbl = formatIntervalStepLabel(workDurMode, workDur, workDist);
        const recLbl = rSecs > 0 ? formatIntervalStepLabel(recDurMode, recDur, recDist) : null;
        return (
          <div className="text-[10px] text-violet-500 bg-violet-50 rounded-lg px-2 py-1.5 flex items-center gap-2 flex-wrap">
            <span>{recLbl ? tr('quick.formulaRec', { reps, work: workLbl, rec: recLbl }) : tr('quick.formula', { reps, work: workLbl })} <strong>{fmtShort(reps * totalSecs)}</strong> {tr('builder.total')}</span>
            {wPace ? (
              <span className="ml-auto text-violet-600 font-semibold">~{wPace.label}{wPace.unit}</span>
            ) : avgW != null && avgW > 0 ? (
              <span className="ml-auto text-violet-600 font-semibold">{tr('quick.avgWatts', { watts: avgW })}</span>
            ) : null}
          </div>
        );
      })()}
      <div className="flex gap-2 justify-end pt-0.5">
        <button onClick={()=>setOpen(false)} className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50">{tr('common:actions.cancel')}</button>
        <button onClick={handleAdd} disabled={!wSecs||reps<1}
          className="px-4 py-1.5 text-xs font-semibold text-white bg-violet-500 hover:bg-violet-600 disabled:opacity-40 rounded-lg flex items-center gap-1.5 transition-colors">
          <PlusIcon className="w-3 h-3"/>
          {tr('quick.addIntervals', { count: Number(reps) || 0 })}
        </button>
      </div>
    </div>
  );
}

// ─── Progressive Ramp Builder (warmup / cooldown in N steps) ─────────────────
function QuickProgressiveAdder({ context, onAdd }) {
  const { t: tr } = useTranslation('planner');
  const [open, setOpen] = useState(false);
  const [rampType, setRampType] = useState('warmup'); // 'warmup' | 'cooldown'
  const [steps, setSteps] = useState(4);
  const [stepDur, setStepDur] = useState('3:00');
  const [fromType, setFromType] = useState('zone');
  const [fromVal, setFromVal] = useState(1);
  const [toType, setToType] = useState('lt2');
  const [toVal, setToVal] = useState(4);

  const durSecs = parseDuration(stepDur);

  const fromWatts = resolveTargetWatts({ type: fromType, value: fromVal }, context);
  const toWatts   = resolveTargetWatts({ type: toType,   value: toVal   }, context);

  const handleAdd = () => {
    if (!durSecs || steps < 2) return;
    // The ramp arrives as a block that remembers its own description, so the
    // four numbers that defined it stay editable instead of being dissolved
    // into N hand-tuned steps the moment it is added.
    const spec = {
      rampType,
      count: steps,
      durationSeconds: durSecs,
      from: { type: fromType, value: fromVal },
      to: { type: toType, value: toVal },
    };
    const blockId = uid();
    const newSteps = buildRampSteps(spec, context).map((st) => ({
      ...st, clientId: uid(), blockId, blockKind: rampKind(rampType),
    }));
    if (!newSteps.length) return;
    onAdd(newSteps);
    setOpen(false);
  };

  const ZoneSelect = ({ val, setVal, type, setType }) => (
    <div className="flex items-center gap-1.5 flex-wrap">
      <select value={type} onChange={e => { setType(e.target.value); setVal(type === 'zone' ? 1 : null); }}
        className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white focus:outline-none">
        {TARGET_TYPES.filter(t => !['open','percent_ftp','percent_lt1','percent_lt2'].includes(t.value))
          .map(tt => <option key={tt.value} value={tt.value}>{tr(`targetTypes.${tt.value}`)}</option>)}
      </select>
      {type === 'zone' && (
        <select value={val || 1} onChange={e => setVal(Number(e.target.value))}
          className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white focus:outline-none">
          {[1,2,3,4,5].map(z => <option key={z} value={z}>Z{z}</option>)}
        </select>
      )}
      {type === 'watts' && (
        <input type="number" value={val || ''} onChange={e => setVal(Number(e.target.value))} placeholder="W"
          className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none bg-white"/>
      )}
      {context.ftp && (type === 'lt1' || type === 'lt2' || type === 'zone') && (
        <span className="text-[10px] text-slate-400">~{Math.round(resolveTargetWatts({ type, value: val }, context))} W</span>
      )}
    </div>
  );

  const col = rampType === 'warmup' ? { border:'border-amber-200', bg:'bg-amber-50/40', text:'text-amber-700', accent:'bg-amber-500' } : { border:'border-blue-200', bg:'bg-blue-50/40', text:'text-blue-700', accent:'bg-blue-500' };

  if (!open) return (
    <button onClick={() => setOpen(true)}
      className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-amber-200 text-amber-600 text-xs font-semibold hover:bg-amber-50 hover:border-amber-300 transition-colors w-full justify-center">
      <svg viewBox="0 0 14 10" className="w-3.5 h-2.5" fill="currentColor"><polygon points="0,10 14,0 14,10"/></svg>
      {tr('ramp.open')}
    </button>
  );

  return (
    <div className={`rounded-xl border-2 ${col.border} ${col.bg} p-3 flex flex-col gap-2.5`}>
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 14 10" className="w-3.5 h-2.5 shrink-0 text-amber-500" fill="currentColor"><polygon points="0,10 14,0 14,10"/></svg>
        <span className={`text-xs font-bold ${col.text}`}>{tr('ramp.title')}</span>
        <button onClick={() => setOpen(false)} className="ml-auto p-0.5 rounded hover:bg-amber-100 text-slate-400 hover:text-slate-600">
          <XMarkIcon className="w-3.5 h-3.5"/>
        </button>
      </div>

      {/* Type toggle */}
      <div className="flex gap-1">
        {['warmup','cooldown'].map(t => (
          <button key={t} onClick={() => setRampType(t)}
            className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all capitalize ${rampType === t ? `${col.accent} text-white` : 'bg-white border border-slate-200 text-slate-500'}`}>
            {tr(`stepTypes.${t}`)}
          </button>
        ))}
      </div>

      {/* Steps count + duration */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-slate-600 font-medium shrink-0">{tr('builder.steps')}</span>
          <input type="number" min={2} max={10} value={steps} onChange={e => setSteps(Math.max(2, Number(e.target.value)))}
            className="w-14 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none bg-white"/>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-slate-600 font-medium shrink-0">{tr('ramp.each')}</span>
          <input type="text" value={stepDur} onChange={e => setStepDur(e.target.value)} placeholder="mm:ss"
            className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none bg-white"/>
          <span className="text-[10px] text-slate-400">min</span>
        </div>
      </div>

      {/* From → To power */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500 font-medium w-10 shrink-0">{tr('ramp.start')}</span>
          <ZoneSelect type={fromType} setType={setFromType} val={fromVal} setVal={setFromVal}/>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500 font-medium w-10 shrink-0">{tr('ramp.end')}</span>
          <ZoneSelect type={toType} setType={setToType} val={toVal} setVal={setToVal}/>
        </div>
      </div>

      {/* Preview */}
      {durSecs > 0 && steps >= 2 && (
        <div className={`text-[10px] ${col.text} bg-white/70 rounded-lg px-2 py-1.5 border ${col.border}`}>
          {tr('builder.stepsCount', { count: Number(steps) || 0 })} × {fmtDuration(durSecs)} = <strong>{fmtShort(steps * durSecs)}</strong>
          {' · '}~{Math.round(fromWatts)} W {rampType === 'warmup' ? '→' : '→'} ~{Math.round(toWatts)} W
        </div>
      )}

      <div className="flex gap-2 justify-end pt-0.5">
        <button onClick={() => setOpen(false)} className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50">{tr('common:actions.cancel')}</button>
        <button onClick={handleAdd} disabled={!durSecs || steps < 2}
          className={`px-4 py-1.5 text-xs font-semibold text-white ${col.accent} hover:opacity-90 disabled:opacity-40 rounded-lg flex items-center gap-1.5 transition-colors`}>
          <PlusIcon className="w-3 h-3"/>
          {tr('ramp.addSteps', { count: Number(steps) || 0 })}
        </button>
      </div>
    </div>
  );
}

// ─── Inline power / zone editor ─────────────────────────────────────────────
function InlinePowerEditor({ value = {}, onChange, onClose, context, focusFirst = true }) {
  const { t: tr } = useTranslation('planner');
  const t = value || {};
  const set = (k, v) => onChange({ ...t, [k]: v });
  const isSwim = context.sport === 'swim';
  const isRun  = context.sport === 'run';
  // Pace targets are stored per km / per 100 m and edited in the viewer's unit.
  const paceKind = isSwim ? 'swim' : 'run';
  const paceView = (sec) => (isSwim || isRun ? Math.round(paceToViewer(sec, paceKind)) : sec);
  const paceStore = (sec) => (isSwim || isRun ? Math.round(paceFromViewer(sec, paceKind)) : sec);
  const unitLabel = isSwim || isRun ? viewerPaceSuffix(paceKind) : 'W';

  // Override: for zone/lt1/lt2 the user can pin a custom value (pace or watts)
  const isOverridable = t.type === 'zone' || t.type === 'lt1' || t.type === 'lt2';
  const [overrideInput, setOverrideInput] = useState(() => {
    if (t.override == null) return '';
    if (isSwim || isRun) return fmtPace(t.override, isSwim ? 'swim' : 'run');
    return String(Math.round(t.override));
  });

  const commitOverride = (raw) => {
    const s = String(raw).trim();
    if (!s) { const n = { ...t }; delete n.override; onChange(n); return; }
    // Accept mm:ss as pace, or plain number as watts
    if (s.includes(':')) {
      const secs = parseDuration(s);
      if (secs > 0) { onChange({ ...t, override: paceStore(secs) }); return; }
    }
    const num = parseFloat(s);
    if (!isNaN(num) && num > 0) onChange({ ...t, override: isSwim || isRun ? paceStore(num) : num });
    else { const n = { ...t }; delete n.override; onChange(n); }
  };

  const paceInfo = resolvePaceForSport(t, context);
  const watts    = Math.round(resolveTargetWatts(t, context));

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-primary/5 border-t border-primary/10">
      {/* Type selector */}
      <select
        value={t.type || 'open'}
        onChange={e => onChange({ type: e.target.value, value: null, useRange: false })}
        className="text-xs border border-slate-200 rounded-lg px-2 py-2.5 sm:py-1 bg-white focus:outline-none focus:ring-1 focus:ring-primary"
        autoFocus={focusFirst}
      >
        {targetTypesFor(context.sport).map(tt => <option key={tt.value} value={tt.value}>{tr(`targetTypes.${tt.value}`)}</option>)}
      </select>

      {/* Zone picker */}
      {t.type === 'zone' && (
        <div className="flex gap-1">
          {[1,2,3,4,5].map(z => (
            <button key={z} onClick={() => set('value', z)}
              className={`w-11 h-11 sm:w-7 sm:h-7 rounded-lg text-sm sm:text-xs font-bold border transition-all ${t.value===z ? 'bg-primary text-white border-primary' : 'bg-white border-slate-200 text-slate-600 hover:border-primary/50'}`}>
              Z{z}
            </button>
          ))}
        </div>
      )}

      {/* Percent inputs */}
      {['percent_ftp','percent_lt1','percent_lt2'].includes(t.type) && (
        <div className="flex items-center gap-1.5">
          {t.useRange ? (
            <>
              <input type="number" autoFocus={focusFirst} value={t.rangeMin ? paceView(t.rangeMin) : ''} onChange={e=>set('rangeMin',paceStore(Number(e.target.value)))}
                className="w-14 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white" placeholder="min"/>
              <span className="text-slate-400 text-xs">-</span>
              <input type="number" value={t.rangeMax ? paceView(t.rangeMax) : ''} onChange={e=>set('rangeMax',paceStore(Number(e.target.value)))}
                className="w-14 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white" placeholder="max"/>
              <span className="text-xs text-slate-400">%</span>
            </>
          ) : (
            <>
              <input type="number" autoFocus={focusFirst} value={t.value ? paceView(t.value) : ''} onChange={e=>set('value',paceStore(Number(e.target.value)))}
                className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white" placeholder="%"/>
              <span className="text-xs text-slate-400">%</span>
            </>
          )}
          <button onClick={()=>set('useRange',!t.useRange)}
            className="text-[10px] text-primary border border-primary/30 rounded px-1.5 py-0.5 hover:bg-primary/10">
            {t.useRange ? tr('builder.single') : tr('builder.range')}
          </button>
        </div>
      )}

      {/* Exact pace — typed the way a pace is spoken, not as a count of
          seconds. 4:11 is a pace; 251 is a number you have to convert. */}
      {t.type === 'pace' && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            inputMode="numeric"
            autoFocus={focusFirst}
            defaultValue={t.value ? fmtPace(t.value, isSwim ? 'swim' : 'run') : ''}
            onBlur={(e) => {
              const secs = parseDuration(e.target.value);
              if (secs > 0) set('value', paceStore(secs));
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="w-20 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white tabular-nums"
            placeholder="m:ss"
          />
          <span className="text-xs text-slate-400">{unitLabel}</span>
        </div>
      )}

      {/* Exact watts */}
      {t.type === 'watts' && (
        <div className="flex items-center gap-1.5">
          {t.useRange ? (
            <>
              <input type="number" autoFocus={focusFirst} value={t.rangeMin ? paceView(t.rangeMin) : ''} onChange={e=>set('rangeMin',paceStore(Number(e.target.value)))}
                className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white"
                placeholder={isSwim || isRun ? tr('builder.fast') : 'min W'}/>
              <span className="text-slate-400 text-xs">-</span>
              <input type="number" value={t.rangeMax ? paceView(t.rangeMax) : ''} onChange={e=>set('rangeMax',paceStore(Number(e.target.value)))}
                className="w-16 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white"
                placeholder={isSwim || isRun ? tr('builder.slow') : 'max W'}/>
              <span className="text-xs text-slate-400">{unitLabel}</span>
            </>
          ) : (
            <>
              <input type="number" autoFocus={focusFirst} value={t.value ? paceView(t.value) : ''} onChange={e=>set('value',paceStore(Number(e.target.value)))}
                className="w-20 text-xs text-center border border-slate-200 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white"
                placeholder={isSwim || isRun ? 'mm:ss' : tr('builder.wattsPlaceholder')}/>
              <span className="text-xs text-slate-400">{unitLabel}</span>
            </>
          )}
          <button onClick={()=>set('useRange',!t.useRange)}
            className="text-[10px] text-primary border border-primary/30 rounded px-1.5 py-0.5 hover:bg-primary/10">
            {t.useRange ? tr('builder.single') : tr('builder.range')}
          </button>
        </div>
      )}

      {/* Override input for zone/lt1/lt2 — keep the label, pin custom pace/watts */}
      {isOverridable && (
        <div className="flex items-center gap-1 border-l border-primary/20 pl-2 ml-1">
          <span className="text-[10px] text-slate-400">{tr('builder.override')}</span>
          <input
            type="text"
            value={overrideInput}
            onChange={e => setOverrideInput(e.target.value)}
            onBlur={e => commitOverride(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && commitOverride(overrideInput)}
            placeholder={isSwim || isRun ? 'mm:ss' : 'W'}
            className="w-16 text-xs text-center border border-primary/30 rounded-lg px-1.5 py-2.5 sm:py-1 focus:outline-none focus:ring-1 focus:ring-primary bg-white"
          />
          <span className="text-[10px] text-slate-400">{unitLabel}</span>
          {t.override != null && (
            <button onClick={() => { const n={...t}; delete n.override; onChange(n); setOverrideInput(''); }}
              className="text-[10px] text-slate-400 hover:text-red-400 leading-none" title={tr('builder.resetAuto')}>×</button>
          )}
        </div>
      )}

      {/* Resolved preview — skip for watts (value already shown in the label) */}
      {t.type !== 'open' && t.type !== 'watts' && (
        paceInfo
          ? <span className="text-[10px] text-slate-400 ml-1">~{paceInfo.label}{paceInfo.unit}</span>
          : context.ftp && <span className="text-[10px] text-slate-400 ml-1">~{watts} W</span>
      )}

      {/* Done */}
      <button onClick={onClose}
        className="ml-auto px-5 py-2.5 text-sm sm:px-3 sm:py-1 sm:text-[10px] font-bold bg-primary text-white rounded-lg hover:opacity-90 transition-opacity">
        {tr('common:actions.done')}
      </button>
    </div>
  );
}

// ─── Fields of the ramp box ─────────────────────────────────────────────────
const RAMP_TIME_FIELD = {
  format: fmtDuration, parse: parseDuration, isComplete: (t) => /^\d{1,3}:\d\d$/.test(t.trim()), step: 30, min: 30,
};
const RAMP_DISTANCE_FIELD = {
  format: fmtDistance, parse: parseDistance, isComplete: (t) => /^\d+(\.\d+)?\s*(km|m)$/i.test(t.trim()), step: 100, min: 50,
};

/** Watts on the bike; a pace in the viewer's own unit for running and swimming. */
function rampIntensityField(context) {
  if (!isPaceSport(context)) {
    return {
      unit: 'W', inputMode: 'numeric', format: (v) => String(Math.round(v)),
      parse: (t) => parseInt(t, 10) || 0, isComplete: (t) => /^\d{2,4}$/.test(t.trim()),
    };
  }
  const kind = context.sport;
  return {
    unit: viewerPaceSuffix(kind), inputMode: 'text', format: (v) => fmtPace(v, kind),
    // A bare "5" is five minutes per kilometre, the way it is said aloud.
    parse: (t) => { const secs = parseDuration(t); return secs > 0 ? Math.round(paceFromViewer(secs, kind)) : 0; },
    isComplete: (t) => /^\d{1,2}:\d\d$/.test(t.trim()),
  };
}

// ─── Single step row ────────────────────────────────────────────────────────
function DurationStepper({ value, display, onDisplayChange, onCommit, onBump, isDistMode, distDisplay, onDistChange, onDistCommit, onToggleMode }) {
  const { t: tr } = useTranslation('planner');
  return (
    <div className="flex items-center gap-1 shrink-0">
      <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
        <button
          type="button"
          onClick={() => onBump(-30)}
          className="px-2 py-2.5 sm:py-2 text-lg sm:text-sm font-bold text-slate-500 active:bg-slate-200 min-w-[48px] sm:min-w-[36px]"
          aria-label={tr('builder.shorter')}
        >
          −
        </button>
        {isDistMode ? (
          <input
            type="text"
            value={distDisplay}
            onChange={(e) => onDistChange(e.target.value)}
            onBlur={onDistCommit}
            onKeyDown={(e) => e.key === 'Enter' && onDistCommit()}
            className="w-[4.5rem] text-sm text-center border-0 bg-transparent py-2 focus:outline-none tabular-nums"
            placeholder="400m"
          />
        ) : (
          <input
            type="text"
            value={display}
            onChange={(e) => onDisplayChange(e.target.value)}
            onBlur={onCommit}
            onKeyDown={(e) => e.key === 'Enter' && onCommit()}
            className="w-[4.5rem] text-sm text-center border-0 bg-transparent py-2 focus:outline-none tabular-nums"
            placeholder="mm:ss"
          />
        )}
        <button
          type="button"
          onClick={() => onBump(30)}
          className="px-2 py-2.5 sm:py-2 text-lg sm:text-sm font-bold text-slate-500 active:bg-slate-200 min-w-[48px] sm:min-w-[36px]"
          aria-label={tr('builder.longer')}
        >
          +
        </button>
      </div>
      <button
        type="button"
        onClick={onToggleMode}
        title={isDistMode ? tr('builder.switchToTime') : tr('builder.switchToDistance')}
        className={`text-xs sm:text-[10px] font-bold px-3 py-3 sm:px-2 sm:py-1.5 rounded-lg border transition-all ${
          isDistMode ? 'bg-sky-50 border-sky-300 text-sky-600' : 'border-slate-200 text-slate-500'
        }`}
      >
        {isDistMode ? tr('builder.modeDist') : tr('builder.modeTime')}
      </button>
    </div>
  );
}

function StepRow({ step, index, total, onUpdate, onDelete, onDuplicate = null, onAddAfter = null, onMoveUp, onMoveDown, context, highlighted = false, dragHandleProps = {}, narrow = false, open = false, onToggle = null }) {
  const { t: tr } = useTranslation('planner');
  const [powerOpen, setPowerOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const col = STEP_COLORS[step.stepType] || STEP_COLORS.work;

  const isDistMode = step.durationType === 'distance';
  const [durInput, setDurInput] = useState(fmtDuration(step.durationSeconds));
  const [distInput, setDistInput] = useState(fmtDistance(step.distanceMeters || 0));

  useEffect(() => { setDurInput(fmtDuration(step.durationSeconds)); }, [step.durationSeconds]);
  useEffect(() => { setDistInput(fmtDistance(step.distanceMeters || 0)); }, [step.distanceMeters]);

  const commitDur = () => {
    const secs = parseDuration(durInput);
    if (secs > 0) onUpdate({ ...step, durationSeconds: secs });
    else setDurInput(fmtDuration(step.durationSeconds));
  };

  const commitDist = () => {
    const meters = parseDistance(distInput);
    if (meters > 0) {
      const pi = resolvePaceForSport(step.powerTarget, context);
      const estSecs = pi ? Math.round((meters / (context.sport === 'swim' ? 100 : 1000)) * pi.pace) : Math.round(meters * 0.36);
      onUpdate({ ...step, distanceMeters: meters, durationSeconds: estSecs });
    } else setDistInput(fmtDistance(step.distanceMeters || 0));
  };

  const toggleDurType = () => {
    onUpdate({ ...step, durationType: isDistMode ? 'time' : 'distance' });
  };

  const bumpDur = (delta) => {
    if (isDistMode) return;
    const secs = Math.max(30, (step.durationSeconds || 0) + delta);
    onUpdate({ ...step, durationSeconds: secs });
  };

  const STEP_TYPES = ['warmup', 'work', 'recovery', 'cooldown', 'rest'];
  const watts = resolveTargetWatts(step.powerTarget, context);
  const powerLabel = formatTargetLabel(step.powerTarget, context.sport);
  const paceInfo = resolvePaceForSport(step.powerTarget, context);
  const isBike = context.sport === 'bike' || !context.sport;
  const hasTarget = step.powerTarget && step.powerTarget.type !== 'open';
  // On a phone the step is one line until it is tapped, and then everything
  // about it is open at once: no second tap to reach the watts.
  const showPower = narrow ? step.stepType !== 'rest' || hasTarget : powerOpen;
  const targetHint = !hasTarget || step.powerTarget.type === 'watts' ? ''
    : paceInfo ? `${step.powerTarget.type === 'pace' ? '' : `${paceInfo.label} `}${paceInfo.unit}`
      : isBike && context.ftp ? `${Math.round(watts)} W` : '';

  const line = narrow && (
    <div className="flex items-center gap-1 pl-3 min-h-[56px]">
      <DragHandle dragHandleProps={dragHandleProps} />
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex-1 min-w-0 self-stretch flex items-center gap-2 pr-3 text-left"
      >
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold truncate" style={{ color: col.text }}>{tr(`stepTypes.${step.stepType}`)}</span>
          {step.notes && !open && <span className="block text-xs text-slate-500 truncate">{step.notes}</span>}
        </span>
        <span className="text-base font-bold text-slate-800 tabular-nums shrink-0">
          {isDistMode ? fmtDistance(step.distanceMeters || 0) : fmtDuration(step.durationSeconds)}
        </span>
        {hasTarget && (
          <span className="text-right shrink-0 min-w-[56px]">
            <span className="block text-sm font-semibold text-slate-800 tabular-nums">{powerLabel}</span>
            {targetHint && <span className="block text-xs text-slate-500 tabular-nums">{targetHint}</span>}
          </span>
        )}
        <ChevronDownIcon className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
    </div>
  );

  const extras = (
    <>
      {/* Optional note — collapsed by default */}
      {(noteOpen || step.notes) && (
        <div className="rounded-lg border border-amber-100 bg-amber-50/40 p-2">
          {!noteOpen && step.notes ? (
            <button type="button" onClick={() => setNoteOpen(true)} className="w-full text-left text-xs text-slate-500 truncate">
              📝 {step.notes}
            </button>
          ) : (
            <textarea
              autoFocus={noteOpen}
              value={step.notes || ''}
              onChange={(e) => onUpdate({ ...step, notes: e.target.value })}
              rows={2}
              placeholder={tr('builder.notePlaceholder')}
              className="w-full text-xs border border-amber-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-300 resize-none bg-white"
            />
          )}
        </div>
      )}
      <div className="flex items-center gap-x-3 flex-wrap">
        {!noteOpen && !step.notes && (
          <button
            type="button"
            onClick={() => setNoteOpen(true)}
            className="text-sm sm:text-[11px] py-2.5 sm:py-0 text-slate-500 sm:text-slate-400 hover:text-slate-600 text-left"
          >
            {tr('builder.addNote')}
          </button>
        )}
        {/* A copy lands right under this step — the usual way a 5×5 gets typed. */}
        {onDuplicate && (
          <button
            type="button"
            onClick={onDuplicate}
            className="text-sm sm:text-[11px] py-2.5 sm:py-0 text-slate-500 sm:text-slate-400 hover:text-slate-600 text-left inline-flex items-center gap-1"
            title={tr('builder.duplicateTitle')}
          >
            <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6}>
              <rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M3 11V4a1 1 0 0 1 1-1h7" strokeLinecap="round" />
            </svg>
            {tr('builder.duplicateInterval')}
          </button>
        )}
        {onAddAfter && (
          <button
            type="button"
            onClick={onAddAfter}
            className="text-sm sm:text-[11px] py-2.5 sm:py-0 text-slate-500 sm:text-slate-400 hover:text-slate-600 text-left inline-flex items-center gap-1"
            title={tr('builder.addAfterTitle')}
          >
            <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8}>
              <path d="M8 3v10M3 8h10" strokeLinecap="round" />
            </svg>
            {tr('builder.addAfter')}
          </button>
        )}
      </div>
    </>
  );

  if (narrow && !open) {
    return (
      <div
        data-step-id={step.clientId}
        className={`rounded-xl border bg-white overflow-hidden shadow-xs transition-all duration-300 ${
          highlighted ? 'ring-2 ring-primary ring-offset-1' : 'border-slate-200'
        }`}
        style={{ borderLeft: `4px solid ${col.bg}` }}
      >
        {line}
      </div>
    );
  }

  return (
    <div
      data-step-id={step.clientId}
      className={`rounded-xl border bg-white overflow-hidden shadow-xs transition-all duration-300 ${
        highlighted ? 'ring-2 ring-primary ring-offset-1 shadow-md border-primary/30' : 'border-slate-100'
      }`}
    >
      <div className="h-1" style={{ backgroundColor: col.bg }} />
      {line}
      <div className={`px-3 flex flex-col gap-2 ${narrow ? 'pt-1 pb-3' : 'py-2.5'}`}>
        {/* Row 1 — drag, type, reorder (duration on its own row so controls don't overlap) */}
        <div className="flex items-center gap-1.5 min-w-0">
          {!narrow && <DragHandle dragHandleProps={dragHandleProps} />}
          <select
            aria-label={tr('builder.stepType')}
            value={step.stepType}
            onChange={(e) => onUpdate({ ...step, stepType: e.target.value })}
            className="text-xs font-semibold px-2.5 py-3 sm:py-2 rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-primary/30 cursor-pointer flex-1 min-w-0 sm:max-w-[8.5rem]"
            style={{ backgroundColor: col.light, color: col.text }}
          >
            {STEP_TYPES.map((t) => (
              <option key={t} value={t} style={{ backgroundColor: 'var(--lc-surface)', color: 'var(--lc-text-700)' }}>
                {tr(`stepTypes.${t}`)}
              </option>
            ))}
          </select>
          <ReorderButtons
            index={index}
            total={total}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            onDelete={onDelete}
          />
        </div>
        <div className="pl-1">
          <DurationStepper
            value={step.durationSeconds}
            display={durInput}
            onDisplayChange={setDurInput}
            onCommit={commitDur}
            onBump={bumpDur}
            isDistMode={isDistMode}
            distDisplay={distInput}
            onDistChange={setDistInput}
            onDistCommit={commitDist}
            onToggleMode={toggleDurType}
          />
        </div>

        {/* Row 2 — intensity target (full width, easy tap) */}
        {!narrow && <button
          type="button"
          onClick={() => { setPowerOpen((v) => !v); setNoteOpen(false); }}
          className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-all ${
            powerOpen
              ? 'bg-primary text-white border-primary'
              : step.powerTarget && step.powerTarget.type !== 'open'
                ? 'bg-primary/5 border-primary/20 hover:bg-primary/10'
                : 'bg-slate-50 border-slate-200 hover:border-slate-300'
          }`}
        >
          <span className={`text-[10px] font-bold uppercase tracking-wide ${powerOpen ? 'text-white/80' : 'text-slate-400'}`}>
            {tr('common:metrics.intensity')}
          </span>
          <span className={`text-sm font-semibold truncate ${powerOpen ? 'text-white' : 'text-slate-800'}`}>
            {step.powerTarget && step.powerTarget.type !== 'open' ? (
              <>
                {powerLabel}
                {paceInfo && (
                  <span className={`font-normal ml-1 ${powerOpen ? 'text-white/70' : 'text-slate-400'}`}>
                    {step.powerTarget?.type === 'pace' ? paceInfo.unit : <>· ~{paceInfo.label}{paceInfo.unit}</>}
                  </span>
                )}
                {!paceInfo && isBike && context.ftp && step.powerTarget?.type !== 'watts' && (
                  <span className={`font-normal ml-1 ${powerOpen ? 'text-white/70' : 'text-slate-400'}`}>
                    · ~{Math.round(watts)}W
                  </span>
                )}
              </>
            ) : (
              <span className={powerOpen ? 'text-white/90' : 'text-slate-400'}>{tr('builder.tapToSetTarget')}</span>
            )}
          </span>
          <ChevronDownIcon className={`w-4 h-4 shrink-0 transition-transform ${powerOpen ? 'rotate-180 text-white' : 'text-slate-400'}`} />
        </button>}

        {!narrow && extras}
      </div>

      {showPower && (
        <InlinePowerEditor
          value={step.powerTarget}
          onChange={(pt) => onUpdate({ ...step, powerTarget: pt })}
          onClose={() => (narrow ? onToggle?.() : setPowerOpen(false))}
          focusFirst={!narrow}
          context={context}
        />
      )}
      {narrow && <div className="px-3 py-1 flex flex-col gap-1">{extras}</div>}
    </div>
  );
}

/** The intensity choices of the fill-in form, and what each means to the builder. */
const RECIPE_TARGETS = [
  { key: 'zone1', label: 'Z1', target: { type: 'zone', value: 1 } },
  { key: 'zone2', label: 'Z2', target: { type: 'zone', value: 2 } },
  { key: 'zone3', label: 'Z3', target: { type: 'zone', value: 3 } },
  { key: 'zone4', label: 'Z4', target: { type: 'zone', value: 4 } },
  { key: 'zone5', label: 'Z5', target: { type: 'zone', value: 5 } },
  { key: 'lt1', label: 'LT1', target: { type: 'lt1' } },
  { key: 'lt2', label: 'LT2', target: { type: 'lt2' } },
  { key: 'ss', label: 'Sweet spot', target: { type: 'percent_ftp', value: 90 } },
];
const recipeTarget = (key) => (RECIPE_TARGETS.find((t) => t.key === key) || RECIPE_TARGETS[0]).target;

/** Runs are written in km or m, swims in m, rides in time. */
function recipeUnitsFor(sport) {
  if (sport === 'swim') return ['min', 'm'];
  if (sport === 'run') return ['min', 'km', 'm'];
  return ['min', 'km'];
}

/** A quantity + unit → the step's length fields; null when there is none. */
function recipeLength(qty, unit) {
  const n = Number(String(qty).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (unit === 'km') return { durationType: 'distance', distanceMeters: Math.round(n * 1000) };
  if (unit === 'm') return { durationType: 'distance', distanceMeters: Math.round(n) };
  return { durationSeconds: Math.round(n * 60) };
}

/**
 * Warm-up, main sets, cool-down as fields — the same session the text box
 * takes, for whoever would rather pick than type. Produces the parser's
 * items, so both roads end in materializeParsedWorkout.
 */
export function recipeToItems({ warm, sets, cool }) {
  const items = [];
  const warmLen = warm?.on ? recipeLength(warm.qty, warm.unit) : null;
  if (warmLen) {
    if (warm.build) {
      const secs = warmLen.durationSeconds || null;
      const count = Math.max(3, Math.min(8, Math.round((secs || 900) / 180)));
      items.push({ build: { count, secs: secs ? Math.round(secs / count) : null, metres: warmLen.distanceMeters || null, to: recipeTarget(warm.buildTo || 'zone3') } });
    } else {
      items.push({ step: { stepType: 'warmup', powerTarget: recipeTarget(warm.target || 'zone1'), ...warmLen } });
    }
  }
  (sets || []).forEach((set) => {
    const workLen = recipeLength(set.qty, set.unit);
    if (!workLen) return;
    const reps = Math.max(1, Math.round(Number(set.reps) || 1));
    const members = [{ stepType: 'work', powerTarget: recipeTarget(set.target || 'lt2'), ...workLen }];
    const recLen = recipeLength(set.recQty, set.recUnit);
    if (recLen) members.push({ stepType: 'recovery', powerTarget: recipeTarget(set.recTarget || 'zone1'), ...recLen });
    if (reps > 1) items.push({ repeat: reps, members });
    else members.forEach((step) => items.push({ step }));
  });
  const coolLen = cool?.on ? recipeLength(cool.qty, cool.unit) : null;
  if (coolLen) items.push({ step: { stepType: 'cooldown', powerTarget: recipeTarget(cool.target || 'zone1'), ...coolLen } });
  return items;
}

const recipeInput = 'w-14 text-sm border border-slate-200 rounded-lg px-2 py-1.5 text-center focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white';
const recipeSelect = 'text-sm border border-slate-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30';

function RecipeLength({ qty, unit, units, onChange }) {
  return (
    <span className="inline-flex items-center gap-1">
      <input type="number" min="0" step="any" value={qty} onChange={(e) => onChange({ qty: e.target.value })} className={recipeInput} />
      <select value={unit} onChange={(e) => onChange({ unit: e.target.value })} className={recipeSelect}>
        {units.map((u) => <option key={u} value={u}>{u}</option>)}
      </select>
    </span>
  );
}

function RecipeTarget({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={recipeSelect}>
      {RECIPE_TARGETS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
    </select>
  );
}

function SessionRecipeForm({ sport, onBuild, onDraft }) {
  const { t: tr } = useTranslation('planner');
  const units = recipeUnitsFor(sport);
  const [warm, setWarm] = useState({ on: true, qty: 15, unit: 'min', target: 'zone1', build: false, buildTo: 'zone3' });
  const [sets, setSets] = useState([{ reps: 4, qty: 10, unit: 'min', target: 'lt2', recQty: 2, recUnit: 'min', recTarget: 'zone1' }]);
  const [cool, setCool] = useState({ on: true, qty: 10, unit: 'min', target: 'zone1' });
  const patchSet = (i, patch) => setSets((prev) => prev.map((st, j) => (j === i ? { ...st, ...patch } : st)));
  const items = recipeToItems({ warm, sets, cool });

  // The chart follows the form as it is filled in. Until now the preview sat
  // empty until "Build steps" was pressed, so the one thing that tells you
  // whether the session you are describing is the session you meant only
  // appeared once it was too late to be a preview.
  const draftKey = JSON.stringify(items);
  useEffect(() => { onDraft?.(items); }, [draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDraft?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const label = 'w-[5.5rem] shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap';
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <label className={`${label} flex items-center gap-1.5 cursor-pointer`}>
          <input type="checkbox" checked={warm.on} onChange={(e) => setWarm({ ...warm, on: e.target.checked })} className="accent-primary" />
          {tr('common:metrics.warmup')}
        </label>
        <RecipeLength qty={warm.qty} unit={warm.unit} units={units} onChange={(p) => setWarm({ ...warm, ...p })} />
        {!warm.build && <><span className="text-xs text-slate-400">@</span><RecipeTarget value={warm.target} onChange={(v) => setWarm({ ...warm, target: v })} /></>}
        <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer ml-1">
          <input type="checkbox" checked={warm.build} onChange={(e) => setWarm({ ...warm, build: e.target.checked })} className="accent-primary" />
          {tr('composer.buildUpTo')}
        </label>
        {warm.build && <RecipeTarget value={warm.buildTo} onChange={(v) => setWarm({ ...warm, buildTo: v })} />}
      </div>

      {sets.map((set, i) => (
        <div key={i} className="flex items-center gap-2 flex-wrap">
          <span className={label}>{i === 0 ? tr('composer.mainSet') : tr('composer.setN', { n: i + 1 })}</span>
          <span className="inline-flex items-center gap-1">
            <input type="number" min="1" value={set.reps} onChange={(e) => patchSet(i, { reps: e.target.value })} className={recipeInput} />
            <span className="text-xs text-slate-400">×</span>
          </span>
          <RecipeLength qty={set.qty} unit={set.unit} units={units} onChange={(p) => patchSet(i, p)} />
          <span className="text-xs text-slate-400">@</span>
          <RecipeTarget value={set.target} onChange={(v) => patchSet(i, { target: v })} />
          <span className="text-xs text-slate-400 ml-1">{tr('composer.rec')}</span>
          <RecipeLength qty={set.recQty} unit={set.recUnit} units={units} onChange={(p) => patchSet(i, { recQty: p.qty ?? set.recQty, recUnit: p.unit ?? set.recUnit })} />
          {sets.length > 1 && (
            <button type="button" onClick={() => setSets((prev) => prev.filter((_, j) => j !== i))}
              className="text-slate-300 hover:text-red-500 p-1" title={tr('composer.removeSet')}>
              <XMarkIcon className="w-4 h-4" />
            </button>
          )}
        </div>
      ))}
      <button type="button"
        onClick={() => setSets((prev) => [...prev, { ...prev[prev.length - 1] }])}
        className="self-start text-[11px] font-semibold text-slate-500 hover:text-slate-700 pl-[5.5rem]">
        {tr('composer.addSet')}
      </button>

      <div className="flex items-center gap-2 flex-wrap">
        <label className={`${label} flex items-center gap-1.5 cursor-pointer`}>
          <input type="checkbox" checked={cool.on} onChange={(e) => setCool({ ...cool, on: e.target.checked })} className="accent-primary" />
          {tr('common:metrics.cooldown')}
        </label>
        <RecipeLength qty={cool.qty} unit={cool.unit} units={units} onChange={(p) => setCool({ ...cool, ...p })} />
        <span className="text-xs text-slate-400">@</span>
        <RecipeTarget value={cool.target} onChange={(v) => setCool({ ...cool, target: v })} />
      </div>

      <div className="flex justify-end">
        <button type="button" onClick={() => onBuild(items)} disabled={!items.length}
          className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-primary hover:opacity-90 disabled:opacity-40">
          {tr('composer.buildSteps')}
        </button>
      </div>
    </div>
  );
}

/**
 * Compose the session: fill in warm-up / sets / cool-down, or type it the
 * way a coach writes it on a whiteboard — "15min WU + 4x10min LT2 2min rec
 * + 10min CD". Both end as the same steps.
 */
/** Default step test: six 4-minute stages from easy to above LT2, a minute
 *  between them for the blood sample. Used to seed the composer for a test. */
export const LACTATE_TEST_PROTOCOL_TEXT = '10min WU + 6x4min build Z5 1min rec + 10min CD';

function SessionComposer({ context, sport, onAdd, onDraft, defaultOpen }) {
  const { t: tr } = useTranslation('planner');
  // React renders the children of a <details> whether or not it is open — the
  // browser only hides them. So the recipe form stayed mounted while collapsed
  // and kept pushing its DEFAULT recipe into the preview: a coach opened a
  // saved 5×2 km session and the chart drew his five intervals followed by
  // 15 min Z1, 4×10 min LT2 and 10 min Z1 that he had never asked for, while
  // the lap list beside it showed the session he actually had. He reported it
  // as "the graph displays four additional 2.2 km work blocks" — 10 min at his
  // athlete's LT2 is 2.2 km. Mounting the body only while open means closing
  // the composer unmounts the form, and its cleanup clears the draft.
  const [open, setOpen] = useState(Boolean(defaultOpen));
  // A lactate test is a step ladder, which the fill-in form (warm-up, sets,
  // cool-down) cannot describe — it offered 4×10 min LT2 for a test. Start a
  // test in the typed mode with a standard protocol instead.
  const isTest = sport === 'lactate';
  const [mode, setMode] = useState(isTest ? 'text' : 'form');
  const [text, setText] = useState(isTest ? LACTATE_TEST_PROTOCOL_TEXT : '');
  const [warnings, setWarnings] = useState([]);
  const add = (items, parseWarnings = []) => {
    const steps = materializeParsedWorkout(items, { context, nextId: uid });
    setWarnings(steps.length ? parseWarnings : [...parseWarnings, tr('composer.nothingToBuild')]);
    if (steps.length) onAdd(steps);
    return steps.length > 0;
  };
  const buildFromText = () => {
    const parsed = parseWorkoutText(text);
    if (add(parsed.items, parsed.warnings)) setText('');
  };
  /** Items → steps for the ghosted preview. Never touches the real list. */
  const draft = (items) => {
    if (!onDraft) return;
    onDraft(items && items.length ? materializeParsedWorkout(items, { context, nextId: uid }) : null);
  };
  // Typing it out previews too, on every keystroke that still parses.
  useEffect(() => {
    if (mode !== 'text') return;
    draft(text.trim() ? parseWorkoutText(text).items : null);
  }, [text, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const tab = (key, labelText) => (
    <button type="button" onClick={() => setMode(key)}
      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${mode === key ? 'bg-white text-primary shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}>
      {labelText}
    </button>
  );
  const unitsHint = sport === 'swim' ? '400m, 1.5km' : sport === 'run' ? '2km, 400m' : '2km';
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-xl border border-slate-100 bg-slate-50/50 open:bg-white open:border-slate-200">
      <summary className="px-3 py-2.5 text-xs font-semibold text-slate-500 cursor-pointer list-none flex items-center justify-between">
        <span>{tr('composer.title')}</span>
        <ChevronDownIcon className="w-4 h-4 text-slate-400" />
      </summary>
      {open && (
      <div className="px-3 pb-3 flex flex-col gap-3 border-t border-slate-100 pt-2.5">
        <div className="inline-flex self-start items-center gap-0.5 p-0.5 rounded-lg bg-slate-100">
          {tab('form', tr('composer.fillIn'))}
          {tab('text', tr('composer.typeIt'))}
        </div>
        {mode === 'form' ? (
          <SessionRecipeForm sport={sport} onBuild={(items) => { draft(null); add(items); }} onDraft={draft} />
        ) : (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); buildFromText(); } }}
              rows={2}
              placeholder="15min WU + 5x3min build + 4x10min LT2 2min rec + 10min CD"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none bg-white"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">{tr('composer.syntaxHint', { units: unitsHint })}</span>
              <button type="button" onClick={buildFromText} disabled={!text.trim()}
                className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-primary hover:opacity-90 disabled:opacity-40">
                {tr('composer.buildSteps')}
              </button>
            </div>
          </>
        )}
        {warnings.length > 0 && (
          <ul className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 space-y-0.5">
            {warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        )}
      </div>
      )}
    </details>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Main WorkoutBuilder
// ═══════════════════════════════════════════════════════════════════════════
export default function WorkoutBuilder({ initialSteps = [], context = {}, sport = 'bike', onChange, onDraftChange, stickyPreview = true }) {
  const { t: tr } = useTranslation('planner');
  const [quickBlocksOpen, setQuickBlocksOpen] = useState(false);
  const [quickIntervalOpen, setQuickIntervalOpen] = useState(false);
  const quickBlocksRef = useRef(null);
  // Merge sport into context so sub-components can detect run/swim/bike
  const ctx = useMemo(() => ({ ...context, sport }), [context, sport]);
  const [steps, setSteps] = useState(() => adoptOldRamps(initialSteps, rampOptions(ctx)));

  const notify = useCallback((newSteps) => { setSteps(newSteps); onChange?.(newSteps); }, [onChange]);

  const narrow = useNarrow();
  const listRef = useRef(null);
  const chartBoxRef = useRef(null);
  /** The one step whose controls are open on a phone. */
  const [openStepId, setOpenStepId] = useState(null);
  /** Repeat blocks folded down to one line, by groupId. */
  const [folded, setFolded] = useState(() => new Set());
  const toggleFolded = (gid) => setFolded((prev) => {
    const next = new Set(prev);
    if (!next.delete(gid)) next.add(gid);
    return next;
  });
  const lineProps = (step) => ({
    narrow,
    open: narrow && openStepId === step.clientId,
    onToggle: () => setOpenStepId((id) => (id === step.clientId ? null : step.clientId)),
  });

  /** Palette block being dragged, so the list can show where it would land. */
  const [paletteDrag, setPaletteDrag] = useState(null);

  const addPaletteBlock = useCallback((key, stepCount = null) => {
    const fresh = buildPaletteSteps(key, sport, stepCount);
    if (!fresh.length) return;
    setSteps((prev) => {
      const next = [...prev, ...fresh];
      // Defer the parent update out of the updater — calling it inline made
      // React warn "Cannot update WorkoutPlanModal while rendering WorkoutBuilder".
      queueMicrotask(() => onChange?.(next));
      return next;
    });
  }, [sport, onChange]);

  // Drag-and-drop reorder state.
  //
  // `dragIdx` is either:
  //   • a number — dragging a single (non-group) step at that index
  //   • a string "g:<groupId>" — dragging an entire repeat block as one unit
  //   • a string "u:<index>" — a warm-up or ramp box, by its first step
  //
  // Treating groups as a single draggable block keeps `groupId` cohesion
  // intact — if we only moved the header step, the recovery sibling would
  // get left behind and the group would silently fall apart.
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);

  const handleDragStart = useCallback((id) => setDragIdx(normalizeReorderId(id)), []);
  const handleDragOver  = useCallback((id) => setDragOverIdx(normalizeReorderId(id)), []);
  const handleDrop      = useCallback((dropId) => {
    const drop = normalizeReorderId(dropId);
    if (dragIdx == null || dragIdx === drop) { setDragIdx(null); setDragOverIdx(null); return; }

    // Every index a drag target covers: one step, a repeat, or a ramp box.
    const idsOf = (target) => {
      if (typeof target === 'string' && target.startsWith('g:')) {
        const gid = target.slice(2);
        return steps.map((x, i) => x.groupId === gid ? i : -1).filter(i => i >= 0);
      }
      if (typeof target === 'string' && target.startsWith('u:')) return unitIndicesAt(steps, Number(target.slice(2)));
      return [Number(target)];
    };

    const src = idsOf(dragIdx);
    let dst = idsOf(drop);
    // Something from outside dropped on a step of an opened-up warm-up goes
    // beside the warm-up. Landing between its steps would cut it in two.
    const target = steps[dst[0]];
    if (target?.blockId && !target.groupId) {
      const whole = unitIndicesAt(steps, dst[0]);
      if (!whole.includes(src[0])) dst = whole;
    }
    const next = dropRange(steps, src, dst);
    if (next !== steps) notify(next);
    setDragIdx(null);
    setDragOverIdx(null);
  }, [dragIdx, steps, notify]);
  const handleDragEnd   = useCallback(() => { setDragIdx(null); setDragOverIdx(null); }, []);

  // What the finger is over, and what to do when it lifts. Read through refs so
  // the listeners below stay put for the whole drag: re-attaching them on every
  // new target forgot where the finger was and stopped the list scrolling.
  const touchRef = useRef({});
  touchRef.current = { dragIdx, dragOverIdx, handleDrop, handleDragEnd };

  // Touch drag on iOS — HTML5 draggable doesn't fire there; track finger globally.
  const dragging = dragIdx != null;
  useEffect(() => {
    if (!dragging) return undefined;
    let finger = null;
    let frame = 0;
    const scroller = scrollParentOf(listRef.current);
    const markTarget = () => {
      const el = document.elementFromPoint(finger.x, finger.y);
      const zone = el?.closest('[data-reorder-id]');
      if (zone) handleDragOver(zone.getAttribute('data-reorder-id'));
    };
    // Carried to the edge of the screen, the list follows. The chart is pinned
    // over the top of it, so the visible part starts underneath the chart.
    const follow = () => {
      frame = 0;
      if (!finger) return;
      const page = scroller === document.scrollingElement;
      const box = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const top = Math.max(box.top, stickyPreview ? (chartBoxRef.current?.getBoundingClientRect().bottom ?? 0) : 0);
      const speed = edgeScrollSpeed(finger.y, top, Math.min(box.bottom, window.innerHeight));
      if (!speed) return;
      const before = scroller.scrollTop;
      scroller.scrollTop += speed;
      if (scroller.scrollTop === before) return;
      markTarget();
      frame = requestAnimationFrame(follow);
    };
    const onTouchMove = (e) => {
      const touch = e.touches[0];
      if (!touch) return;
      e.preventDefault();
      finger = { x: touch.clientX, y: touch.clientY };
      markTarget();
      if (!frame) frame = requestAnimationFrame(follow);
    };
    const finishTouch = () => {
      const now = touchRef.current;
      if (now.dragOverIdx != null && now.dragIdx !== now.dragOverIdx) now.handleDrop(now.dragOverIdx);
      else now.handleDragEnd();
    };
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', finishTouch, { passive: true });
    document.addEventListener('touchcancel', finishTouch, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', finishTouch);
      document.removeEventListener('touchcancel', finishTouch);
    };
  }, [dragging, handleDragOver, stickyPreview]);

  /** First step a drag id stands for, to tell whether a drop lands above or below. */
  const firstIndexOf = (id) => {
    if (typeof id === 'string' && id.startsWith('g:')) return steps.findIndex((x) => x.groupId === id.slice(2));
    if (typeof id === 'string' && id.startsWith('u:')) return Number(id.slice(2));
    return Number(id);
  };
  /** A line on the edge where the carried step would land. */
  const dropMark = (id) => {
    if (dragIdx == null || dragOverIdx !== id || dragIdx === id) return undefined;
    const below = firstIndexOf(dragIdx) < firstIndexOf(id);
    return { boxShadow: `0 ${below ? 5 : -5}px 0 0 var(--lc-brand-ink-2)`, borderRadius: 4 };
  };

  const addStep = (type='work') => {
    // Swim and run default to distance-based steps; bike defaults to time
    const distMode = sport === 'swim' || sport === 'run' ? 'distance' : undefined;
    const distDefaults = {
      warmup:   { distanceMeters: sport==='swim' ? 400 : 1000 },
      work:     { distanceMeters: sport==='swim' ? 100 : 1000 },
      recovery: { distanceMeters: sport==='swim' ? 100 : 400  },
      cooldown: { distanceMeters: sport==='swim' ? 200 : 800  },
      rest:     { distanceMeters: 0 },
    };
    const defaults = {
      warmup:   { durationSeconds:600,  powerTarget:{type:'zone',value:1} },
      work:     { durationSeconds:300,  powerTarget:{type:'zone',value:4} },
      recovery: { durationSeconds:120,  powerTarget:{type:'zone',value:1} },
      cooldown: { durationSeconds:600,  powerTarget:{type:'zone',value:1} },
      rest:     { durationSeconds:60,   powerTarget:{type:'open'} },
    };
    const extra = distMode ? { durationType: distMode, ...distDefaults[type] } : {};
    const newStep = { clientId: uid(), stepType: type, ...defaults[type], ...extra };
    if (distMode && newStep.distanceMeters) {
      newStep.durationSeconds = estimateSecondsFromDistance(
        newStep.distanceMeters,
        newStep.powerTarget,
        ctx,
      ) || newStep.durationSeconds;
    }
    notify([...steps, newStep]);
    setOpenStepId(newStep.clientId);
  };

  const updateStep   = (idx, u)  => { const n=[...steps]; n[idx]=u; notify(n); };

  const deleteStep   = (idx)     => notify(steps.filter((_,i)=>i!==idx));
  // Steps the composer is still describing: drawn behind the real ones so the
  // chart answers "is this the session I meant" while it is still a question.
  const [draftSteps, setDraftSteps] = useState(null);
  // The parent saves `steps`, but on a fresh session the chart shows only the
  // composer's draft (it is pre-filled, so it draws the moment the builder
  // opens). Saving then sent `steps: []` — an empty session behind a chart of
  // 4×10 min LT2. Report the draft so the parent can save what was on screen.
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  useEffect(() => {
    onDraftChangeRef.current?.(draftSteps?.length ? draftSteps : null);
  }, [draftSteps]);
  useEffect(() => () => onDraftChangeRef.current?.(null), []);
  const duplicateStep = (idx) => notify(duplicateStepAt(steps, idx, uid));
  const addAfterStep = (idx) => {
    const next = addStepAfter(steps, idx, uid);
    notify(next);
    if (next !== steps) setOpenStepId(next[idx + 1].clientId);
  };
  const moveStep = (idx, dir) => {
    const next = moveStepOrGroup(steps, idx, dir);
    if (next !== steps) notify(next);
  };

  /** The repeat header's own arrows: the whole block, one place. */
  const moveWholeGroup = (groupId, dir) => {
    const next = moveGroup(steps, groupId, dir);
    if (next !== steps) notify(next);
  };

  /** Edit a warm-up, cool-down or build by its description (see rampBlock.js). */
  const updateRamp = useCallback((idxs, patch) => {
    if (!idxs.length) return;
    const built = writeRamp(idxs.map((i) => steps[i]), patch, rampOptions(ctx));
    notify([...steps.slice(0, idxs[0]), ...built, ...steps.slice(idxs[idxs.length - 1] + 1)]);
  }, [steps, ctx, notify]);

  /** The even ramp a chart bar belongs to, or null when the bar stands for itself. */
  const evenRampAt = useCallback((clientId) => {
    const index = steps.findIndex((s) => s.clientId === clientId);
    if (index < 0 || !steps[index].blockId || steps[index].groupId) return null;
    const idxs = unitIndicesAt(steps, index);
    const ramp = readRamp(idxs.map((i) => steps[i]), (t) => resolveIntensity(t, ctx));
    return ramp?.even ? { ramp, idxs, at: idxs.indexOf(index) } : null;
  }, [steps, ctx]);

  // Drag-resize callback from WorkoutChart
  const handleStepResize = useCallback((clientId, newDur) => {
    const hit = evenRampAt(clientId);
    // The steps of a warm-up are the same length; stretching one stretches all.
    if (hit && !hit.ramp.byDistance) { updateRamp(hit.idxs, { each: newDur }); return; }
    notify(steps.map(s => s.clientId===clientId ? {...s, durationSeconds:newDur} : s));
  }, [steps, notify, evenRampAt, updateRamp]);

  /**
   * A lap pulled up or down in the chart.
   *
   * Where the watts land depends on how the step was aimed. A step already in
   * watts takes the new number directly. A calculated one — a zone, LT1/LT2, a
   * percentage — keeps its meaning and pins the number as an override, so the
   * step still reads "Z3" while going out at the watts that were dragged to.
   * That is the same field the intensity box writes, so both routes agree, and
   * it is now in the schema and honoured by the exports.
   */
  /**
   * A bar dragged onto another one.
   *
   * The chart draws expanded steps — a 4x block is eight bars from two steps —
   * so the bar is not the thing that moves. Its underlying step is, to where
   * the step under the drop sits. Dropping onto another bar of the same step is
   * a no-op, which is what makes dragging within a repeat harmless.
   *
   * repairGroupMembership runs afterwards for the same reason the list drag
   * needs it: a step dragged clear of its repeat block has left it, and the
   * block must keep exactly one header or its repeat count goes with it.
   */
  const handleStepMove = useCallback((fromClientId, toClientId) => {
    const from = steps.findIndex((s) => s.clientId === fromClientId);
    const to   = steps.findIndex((s) => s.clientId === toClientId);
    if (from < 0 || to < 0) return;

    // Whole components move, not single bars. A warm-up is four steps and a
    // repeat is a header plus its members; dragging one bar out of either would
    // take the block apart, which is never what the gesture meant.
    const src = unitIndicesAt(steps, from);
    const dst = unitIndicesAt(steps, to);
    if (!src.length || !dst.length) return;
    if (src[0] === dst[0]) return;   // same component — nothing to do
    notify(dropRange(steps, src, dst));
  }, [steps, notify]);

  const handleStepPower = useCallback((clientId, watts) => {
    const w = Math.max(1, Math.round(watts));
    // Pulling the first or last bar of a ramp moves that end and the steps in
    // between follow; pulling one from the middle lifts the whole line.
    const hit = isPaceSport(ctx) ? null : evenRampAt(clientId);
    if (hit && hit.ramp.from != null && hit.ramp.to != null) {
      const { ramp, idxs, at } = hit;
      if (at === 0) { updateRamp(idxs, { from: w }); return; }
      if (at === idxs.length - 1) { updateRamp(idxs, { to: w }); return; }
      const lift = w - resolveIntensity(steps[idxs[at]].powerTarget, ctx);
      updateRamp(idxs, { from: Math.max(1, ramp.from + lift), to: Math.max(1, ramp.to + lift) });
      return;
    }
    notify(steps.map((s) => {
      if (s.clientId !== clientId) return s;
      const t = s.powerTarget || { type: 'open' };
      if (t.type === 'watts') return { ...s, powerTarget: { ...t, value: w, useRange: false } };
      if (t.type === 'open')  return { ...s, powerTarget: { type: 'watts', value: w } };
      return { ...s, powerTarget: { ...t, override: w } };
    }));
  }, [steps, notify, ctx, evenRampAt, updateRamp]);

  // Click-to-scroll: highlight the step row when clicking a chart bar
  const [highlightedStepId, setHighlightedStepId] = useState(null);
  const handleChartStepClick = useCallback((clientId) => {
    setHighlightedStepId(clientId);
    setOpenStepId(clientId);
    // A bar of a folded repeat has no row to go to until the repeat is unfolded.
    const gid = steps.find((x) => x.clientId === clientId)?.groupId;
    if (gid) setFolded((prev) => (prev.has(gid) ? new Set([...prev].filter((x) => x !== gid)) : prev));
    // Find the step element and scroll it into view, once it has been drawn
    setTimeout(() => {
      const el = document.querySelector(`[data-step-id="${clientId}"]`)
        || document.querySelector(`[data-block-steps~="${clientId}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
    // Clear highlight after 1.5s
    setTimeout(() => setHighlightedStepId(null), 1500);
  }, [steps]);

  // Repeat groups
  const [selectedIndices, setSelectedIndices] = useState(new Set());
  // On a phone the tick boxes appear when somebody wants a repeat, instead of
  // taking a column from every step all the time.
  const [picking, setPicking] = useState(false);
  const looseCount = steps.filter((x) => !x.groupId && !x.blockId).length;
  const toggleSelect = (idx) => setSelectedIndices(prev => { const n=new Set(prev); n.has(idx)?n.delete(idx):n.add(idx); return n; });
  const groupSelected = () => {
    if (selectedIndices.size < 2) return;
    const gid = uid();
    const sorted = [...selectedIndices].sort((a,b)=>a-b);
    notify(steps.map((s,i) => sorted.includes(i) ? {...s, groupId:gid, isGroupHeader:i===sorted[0], groupRepeat:i===sorted[0]?3:s.groupRepeat} : s));
    setSelectedIndices(new Set());
    setPicking(false);
  };
  const ungroupGroup     = (gid) => notify(steps.map(s=>s.groupId===gid?{...s,groupId:undefined,blockId:undefined,blockKind:undefined,isGroupHeader:false,groupRepeat:1}:s));
  const updateGroupRepeat = (gid,reps) => notify(steps.map(s=>s.groupId===gid&&s.isGroupHeader?{...s,groupRepeat:reps}:s));

  const totalSecs = useMemo(() => totalDuration(steps), [steps]);
  // With nothing built yet the chart shows only the draft, and that draft is
  // what gets saved — so the total describes it instead of reading "0:00".
  const labelSteps = useMemo(() => (steps.length ? steps : (draftSteps || [])), [steps, draftSteps]);
  const previewTotalLabel = useMemo(() => {
    const secs = steps.length ? totalSecs : totalDuration(labelSteps);
    if (ctx.sport === 'run' || ctx.sport === 'swim') {
      const dist = expandSteps(labelSteps).reduce((sum, s) => sum + resolveStepDistanceMeters(s, ctx), 0);
      if (dist > 0) return `${fmtDistance(dist)} · ${fmtDuration(secs)}`;
    }
    return tr('builder.durationTotal', { duration: fmtDuration(secs) });
  }, [steps, labelSteps, ctx, totalSecs, tr]);

  return (
    <div className="flex flex-col gap-4">
      {/* Sticky chart preview — stays visible while scrolling through steps */}
      <div className={stickyPreview
        ? 'sticky top-0 z-20 -mx-5 px-5 py-2 bg-white/95 backdrop-blur-md border-b border-slate-100 shadow-sm'
        : ''}>
        <div ref={chartBoxRef} className="rounded-xl border border-slate-100 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">{tr('builder.preview')}</span>
            <span className="text-[10px] text-slate-400">{previewTotalLabel}</span>
          </div>
          {/* A draft is flagged, not merged: drawn as the same bars it would
              become, but ghosted, so "what I am describing" can never be read
              as "what this session is". */}
          <WorkoutChart steps={draftSteps?.length ? [...steps, ...draftSteps.map((d) => ({ ...d, isDraft: true }))] : steps} context={ctx} onStepResize={handleStepResize}
            onStepClick={handleChartStepClick} onStepPower={handleStepPower}
            onStepMove={handleStepMove}/>
          <div className="hidden sm:flex flex-wrap gap-x-3 gap-y-1 mt-2">
            {Object.entries(STEP_COLORS).map(([k,v])=>(
              <span key={k} className="flex items-center gap-1 text-[10px] text-slate-500">
                <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{backgroundColor:v.bg}}/>{tr(`stepLegend.${k}`)}
              </span>
            ))}
            {(() => {
              const lt = ltReferenceLabels(ctx);
              if (!lt.lt2 && !lt.lt1) return null;
              return (
                <span className="flex items-center gap-2 ml-auto text-[10px] text-slate-400">
                  {ctx.lt2Power && lt.lt2 && <span className="flex items-center gap-1"><span className="inline-block w-4 border-t-2 border-red-400 border-dashed"/><span className="text-red-400">LT2 = {lt.lt2}</span></span>}
                  {ctx.lt1Power && lt.lt1 && <span className="flex items-center gap-1"><span className="inline-block w-4 border-t-2 border-emerald-400 border-dashed"/><span className="text-emerald-600">LT1 = {lt.lt1}</span></span>}
                </span>
              );
            })()}
          </div>
        </div>
      </div>

      {steps.length > 0 && (
        <div className="rounded-xl border border-slate-100 bg-white p-3 shadow-xs -mt-2">
          <WorkoutSummary steps={steps} context={ctx}/>
        </div>
      )}

      <SessionComposer
        context={ctx}
        sport={sport}
        onAdd={(ns) => { setDraftSteps(null); notify([...steps, ...ns]); }}
        onDraft={setDraftSteps}
        defaultOpen={steps.length === 0}
      />

      {/* Quick builders — collapsed when steps already exist */}
      <details
        ref={quickBlocksRef}
        open={quickBlocksOpen}
        onToggle={(e) => setQuickBlocksOpen(e.currentTarget.open)}
        className="rounded-xl border border-slate-100 bg-slate-50/50 open:bg-white open:border-slate-200"
      >
        <summary className="px-3 py-2.5 text-xs font-semibold text-slate-500 cursor-pointer list-none flex items-center justify-between">
          <span>{tr('builder.quickAdd')}</span>
          <ChevronDownIcon className="w-4 h-4 text-slate-400" />
        </summary>
        <div className="px-3 pb-3 flex flex-col gap-2 border-t border-slate-100">
          <QuickIntervalAdder
            context={ctx}
            onAdd={(ns) => notify([...steps, ...ns])}
            open={quickIntervalOpen}
            onOpenChange={setQuickIntervalOpen}
          />
          <QuickProgressiveAdder context={ctx} onAdd={(ns) => notify([...steps, ...ns])} />
        </div>
      </details>

      {/* Block palette */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-500">
            <span className="sm:hidden">{tr('builder.tapBlock')}</span>
            <span className="hidden sm:inline">{tr('builder.clickOrDrag')}</span>
          </span>
          {steps.length > 0 && (
            <button type="button" onClick={() => notify([])}
              className="text-xs font-semibold text-slate-400 hover:text-red-500 px-2 py-1 rounded-lg hover:bg-red-50">
              {tr('builder.clearBlocks')}
            </button>
          )}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1" style={{ WebkitOverflowScrolling: 'touch' }}>
          {PALETTE_BLOCKS.map((b) => (
            <PaletteBlock key={b.key} block={b} onAdd={addPaletteBlock}
              onDragStart={setPaletteDrag} onDragEnd={() => setPaletteDrag(null)}/>
          ))}
        </div>
      </div>

      {narrow && looseCount >= 2 && (
        <div className="flex items-center justify-between gap-3 -mb-2">
          <span className="text-xs text-slate-500">{picking ? tr('builder.pickHint') : ''}</span>
          <button type="button"
            onClick={() => { setPicking((v) => !v); setSelectedIndices(new Set()); setOpenStepId(null); }}
            className="flex items-center gap-1.5 text-sm font-semibold text-violet-700 px-3 min-h-[44px] rounded-lg hover:bg-violet-50 shrink-0">
            {!picking && <ArrowPathIcon className="w-4 h-4"/>}
            {picking ? tr('common:actions.cancel') : tr('builder.makeRepeat')}
          </button>
        </div>
      )}

      {/* Step list */}
      <div
        ref={listRef}
        className="flex flex-col gap-2"
        onDragOver={(e) => { if (paletteDrag) e.preventDefault(); }}
        onDrop={(e) => {
          if (!paletteDrag) return;
          e.preventDefault();
          addPaletteBlock(paletteDrag.key, paletteDrag.steps);
          setPaletteDrag(null);
        }}
      >
        {steps.length === 0 && (
          <div className={`text-center py-8 text-sm border-2 border-dashed rounded-xl transition-colors ${
            paletteDrag ? 'border-primary/50 bg-primary/5 text-primary' : 'border-slate-100 text-slate-300'
          }`}>
            {paletteDrag ? tr('builder.dropHere') : tr('builder.emptyHint')}
          </div>
        )}
        {(() => {
          const rendered = [];
          const renderedGroups = new Set();
          const units = unitsOf(steps);
          steps.forEach((s, idx) => {
            // A warm-up, cool-down or build is one box, not a row per step: it is
            // one thing the athlete added and one thing they move. Repeat groups
            // keep their own card below — that one carries the repeat count.
            const ui = units.findIndex((u) => idx >= u.from && idx <= u.to);
            const unit = units[ui];
            if (unit?.blockId) {
              if (idx !== unit.from) return;
              const bIdxs = unitIndicesAt(steps, idx);
              const members = bIdxs.map((bi) => steps[bi]);
              const ramp = readRamp(members, (t) => resolveIntensity(t, ctx));
              const dragId = `u:${idx}`;
              const secs = members.reduce((sum, m) => sum + (m.durationSeconds || 0), 0);
              const metres = ramp.byDistance ? members.reduce((sum, m) => sum + (m.distanceMeters || 0), 0) : 0;
              const total = metres ? `${fmtDistance(metres)} · ${fmtDuration(secs)}` : fmtDuration(secs);
              rendered.push(
                <div
                  key={`blk-${s.clientId || idx}`}
                  data-reorder-id={dragId}
                  className={`transition-opacity ${dragIdx === dragId ? 'opacity-40' : ''}`}
                          style={dropMark(dragId)}
                  onDragOver={(e) => { e.preventDefault(); handleDragOver(dragId); }}
                  onDrop={() => handleDrop(dragId)}
                >
                  <RampBlockCard
                    title={BLOCK_LABELS[s.blockKind] ? tr(`blocks.${s.blockKind}`) : tr('blocks.generic')}
                    summary={tr('builder.durationTotal', { duration: total })}
                    color={STEP_COLORS[s.stepType] || STEP_COLORS.work}
                    ramp={ramp}
                    intensity={rampIntensityField(ctx)}
                    length={ramp.byDistance ? RAMP_DISTANCE_FIELD : RAMP_TIME_FIELD}
                    onChange={(patch) => updateRamp(bIdxs, patch)}
                    highlighted={members.some((m) => m.clientId === highlightedStepId)}
                    stepIds={members.map((m) => m.clientId)}
                    dragHandle={(
                      <DragHandle dragHandleProps={{
                        onDragStart: () => handleDragStart(dragId),
                        onDragEnd: handleDragEnd,
                        onTouchStart: (e) => { e.stopPropagation(); },
                      }}/>
                    )}
                    reorder={(
                      <ReorderButtons
                        index={ui} total={units.length} deleteLabel={tr('builder.deleteBlock')}
                        onMoveUp={() => notify(moveUnitAt(steps, idx, -1))}
                        onMoveDown={() => notify(moveUnitAt(steps, idx, 1))}
                        onDelete={() => notify(steps.filter((_, i) => !bIdxs.includes(i)))}
                      />
                    )}
                  >
                    {bIdxs.map((bi) => (
                      <div
                        key={steps[bi].clientId || bi}
                        data-reorder-id={bi}
                        className={`transition-opacity ${dragIdx === bi ? 'opacity-40' : ''}`}
                          style={dropMark(bi)}
                        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); handleDragOver(bi); }}
                        onDrop={(e) => { e.stopPropagation(); handleDrop(bi); }}
                      >
                        <StepRow step={steps[bi]} index={bi} total={steps.length}
                          onUpdate={u=>updateStep(bi,u)} onDelete={()=>deleteStep(bi)} onDuplicate={()=>duplicateStep(bi)} onAddAfter={()=>addAfterStep(bi)}
                          onMoveUp={()=>moveStep(bi,-1)} onMoveDown={()=>moveStep(bi,1)} context={ctx}
                          highlighted={highlightedStepId === steps[bi].clientId} {...lineProps(steps[bi])}
                          dragHandleProps={{
                            draggable: true,
                            onDragStart: (e) => { e.stopPropagation(); handleDragStart(bi); },
                            onDragEnd: handleDragEnd,
                            onTouchStart: (e) => { e.stopPropagation(); handleDragStart(bi); },
                          }}
                        />
                      </div>
                    ))}
                  </RampBlockCard>
                </div>
              );
              return;
            }
            if (s.groupId) {
              if (!renderedGroups.has(s.groupId)) {
                renderedGroups.add(s.groupId);
                const gIdxs = steps.map((x,i)=>x.groupId===s.groupId?i:-1).filter(i=>i>=0);
                const reps  = steps.find(x=>x.groupId===s.groupId&&x.isGroupHeader)?.groupRepeat||1;
                const lapSecs = gIdxs.reduce((sum,gi)=>sum+(steps[gi].durationSeconds||0),0);
                {
                  const lapText = lapSecs > 0 && (
                    <span className="text-xs text-slate-500">
                      {tr('builder.perLap', { duration: fmtDuration(lapSecs) })} · <span className="font-semibold text-slate-700">{fmtShort(reps * lapSecs)}</span>{narrow ? '' : ` ${tr('builder.total')}`}
                    </span>
                  );
                  const isFolded = folded.has(s.groupId);
                  const dragId = `g:${s.groupId}`;
                  const isBeingDragged = dragIdx === dragId;
                  rendered.push(
                  <div
                    key={`g-${s.groupId}`}
                    data-reorder-id={dragId}
                    className={`rounded-xl border-2 border-dashed border-violet-200 bg-violet-50/20 transition-opacity ${isBeingDragged ? 'opacity-40' : ''}`}
                    style={dropMark(dragId)}
                    onDragOver={e => { e.preventDefault(); handleDragOver(dragId); }}
                    onDrop={() => handleDrop(dragId)}
                  >
                    {/* Repeat header IS the drag handle for the whole group with a mouse. */}
                    <div
                      className="flex flex-col gap-2 py-2 px-3 cursor-grab active:cursor-grabbing select-none border-b border-violet-100"
                      draggable
                      onDragStart={() => handleDragStart(dragId)}
                      onDragEnd={handleDragEnd}
                      title={tr('builder.dragRepeatBlock')}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* By finger the block is carried by its grip only: with the
                            whole header catching touches, the list could not be
                            scrolled from here. */}
                        <DragHandle label={tr('builder.dragRepeatBlock')} dragHandleProps={{
                          onDragStart: (e) => { e.stopPropagation(); handleDragStart(dragId); },
                          onDragEnd: handleDragEnd,
                        }}/>
                        <ArrowPathIcon className="w-4 h-4 text-violet-500 shrink-0" />
                        <span className="text-sm font-bold text-violet-600">
                          {tr('common:metrics.repeat')}
                        </span>
                        {/* A stepper, not a bare number field: a repeat count is
                            nudged far more often than typed, and the buttons
                            work on a phone without a number keypad. */}
                        <div className="flex items-center gap-1 bg-white border border-violet-200 rounded-lg px-1 py-0.5" draggable={false}>
                          <button type="button" aria-label={tr('builder.repeatFewer')} disabled={reps <= 1}
                            onClick={() => updateGroupRepeat(s.groupId, Math.max(1, reps - 1))}
                            className="w-10 h-10 sm:w-7 sm:h-7 rounded-md text-violet-600 font-bold hover:bg-violet-50 disabled:text-slate-300 disabled:hover:bg-transparent">
                            −
                          </button>
                          <input type="number" min={1} max={99} value={reps} aria-label={tr('builder.repeatCount')}
                            onChange={(e) => updateGroupRepeat(s.groupId, Math.min(99, Math.max(1, Number(e.target.value) || 1)))}
                            className="w-9 text-sm font-bold text-center text-violet-700 bg-transparent focus:outline-none"/>
                          <button type="button" aria-label={tr('builder.repeatMore')} disabled={reps >= 99}
                            onClick={() => updateGroupRepeat(s.groupId, Math.min(99, reps + 1))}
                            className="w-10 h-10 sm:w-7 sm:h-7 rounded-md text-violet-600 font-bold hover:bg-violet-50 disabled:text-slate-300 disabled:hover:bg-transparent">
                            +
                          </button>
                        </div>
                        <span className="text-sm font-bold text-violet-500">×</span>
                        {/* Dragging the header moves the block too, but a block
                            is a big target to drag on a phone and a nudge is
                            what people actually want. */}
                        <div className="w-full sm:w-auto sm:ml-auto flex items-center gap-1 -my-1 sm:my-0" draggable={false}>
                          <span className="flex-1 sm:hidden min-w-0">{lapText}</span>
                          <button
                            type="button"
                            aria-label={tr('builder.moveBlockUp')}
                            disabled={gIdxs[0] === 0}
                            onClick={() => moveWholeGroup(s.groupId, -1)}
                            className="w-11 h-11 sm:w-7 sm:h-7 rounded-md flex items-center justify-center text-violet-600 hover:bg-violet-50 disabled:text-slate-300 disabled:hover:bg-transparent"
                          >
                            <ChevronUpIcon className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={tr('builder.moveBlockDown')}
                            disabled={gIdxs[gIdxs.length - 1] === steps.length - 1}
                            onClick={() => moveWholeGroup(s.groupId, 1)}
                            className="w-11 h-11 sm:w-7 sm:h-7 rounded-md flex items-center justify-center text-violet-600 hover:bg-violet-50 disabled:text-slate-300 disabled:hover:bg-transparent"
                          >
                            <ChevronDownIcon className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => ungroupGroup(s.groupId)}
                            className="text-xs font-semibold text-slate-400 hover:text-red-500 px-2 min-h-[44px] sm:min-h-0 sm:py-1 rounded-lg hover:bg-red-50"
                          >
                            {tr('builder.ungroup')}
                          </button>
                        </div>
                      </div>
                      {lapText && <div className="hidden sm:block pl-7">{lapText}</div>}
                    </div>
                    {/* Folded, the block still says what is in it. */}
                    <button
                      type="button"
                      aria-expanded={!isFolded}
                      onClick={() => toggleFolded(s.groupId)}
                      className="w-full flex items-center gap-x-3 gap-y-1 px-3 py-2 min-h-[44px] sm:min-h-[36px] text-left rounded-lg hover:bg-violet-50"
                    >
                      <span className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {isFolded && gIdxs.map((gi) => {
                          const m = steps[gi];
                          const size = m.durationType === 'distance' ? fmtDistance(m.distanceMeters || 0) : fmtDuration(m.durationSeconds);
                          return (
                            <span key={m.clientId || gi} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 tabular-nums">
                              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: (STEP_COLORS[m.stepType] || STEP_COLORS.work).bg }}/>
                              {size} {formatTargetLabel(m.powerTarget, ctx.sport) || tr(`stepTypes.${m.stepType}`)}
                            </span>
                          );
                        })}
                      </span>
                      <span className="flex items-center gap-1 shrink-0 text-xs font-semibold text-violet-700">
                        {isFolded ? tr('builder.showSteps') : tr('builder.hideSteps')}
                        <ChevronDownIcon className={`w-4 h-4 transition-transform ${isFolded ? '' : 'rotate-180'}`} />
                      </span>
                    </button>
                    {!isFolded && <div className="px-2 pb-2 flex flex-col gap-1.5">
                      {/* Steps inside a repeat block reorder by dragging too.
                          They used to render without dragHandleProps, so the
                          grip appeared and did nothing — the one place in the
                          builder where it was decoration. */}
                      {gIdxs.map(gi=>(
                        <div
                          key={steps[gi].clientId||gi}
                          data-reorder-id={gi}
                          className={`transition-opacity ${dragIdx === gi ? 'opacity-40' : ''}`}
                          style={dropMark(gi)}
                          onDragOver={e => { e.preventDefault(); e.stopPropagation(); handleDragOver(gi); }}
                          onDrop={e => { e.stopPropagation(); handleDrop(gi); }}
                        >
                          <StepRow step={steps[gi]} index={gi} total={steps.length}
                            onUpdate={u=>updateStep(gi,u)} onDelete={()=>deleteStep(gi)} onDuplicate={()=>duplicateStep(gi)} onAddAfter={()=>addAfterStep(gi)}
                            onMoveUp={()=>moveStep(gi,-1)} onMoveDown={()=>moveStep(gi,1)} context={ctx}
                            highlighted={highlightedStepId === steps[gi].clientId} {...lineProps(steps[gi])}
                            dragHandleProps={{
                              draggable: true,
                              onDragStart: (e) => { e.stopPropagation(); handleDragStart(gi); },
                              onDragEnd: handleDragEnd,
                              onTouchStart: (e) => { e.stopPropagation(); handleDragStart(gi); },
                            }}
                          />
                        </div>
                      ))}
                    </div>}
                  </div>
                );
                }
              }
            } else {
              rendered.push(
                <div
                  key={s.clientId||idx}
                  data-reorder-id={idx}
                  className={`flex gap-2 items-start transition-opacity ${dragIdx === idx ? 'opacity-40' : ''}`}
                  style={dropMark(idx)}
                  onDragOver={e => { e.preventDefault(); handleDragOver(idx); }}
                  onDrop={() => handleDrop(idx)}
                >
                  {(!narrow || picking) && (
                    <input type="checkbox" aria-label={tr('builder.pickStep', { number: idx + 1 })}
                      className={`accent-violet-500 shrink-0 cursor-pointer ${narrow ? 'self-center w-6 h-6' : 'mt-3 w-3.5 h-3.5'}`}
                      checked={selectedIndices.has(idx)} onChange={()=>toggleSelect(idx)}/>
                  )}
                  <div className="flex-1 min-w-0">
                    <StepRow step={s} index={idx} total={steps.length}
                      onUpdate={u=>updateStep(idx,u)} onDelete={()=>deleteStep(idx)} onDuplicate={()=>duplicateStep(idx)} onAddAfter={()=>addAfterStep(idx)}
                      onMoveUp={()=>moveStep(idx,-1)} onMoveDown={()=>moveStep(idx,1)} context={ctx}
                      highlighted={highlightedStepId === s.clientId} {...lineProps(s)}
                      dragHandleProps={{
                        draggable: true,
                        onDragStart: () => handleDragStart(idx),
                        onDragEnd: handleDragEnd,
                        onTouchStart: (e) => { e.stopPropagation(); },
                      }}
                    />
                  </div>
                </div>
              );
            }
          });
          return rendered;
        })()}
      </div>

      {selectedIndices.size >= 2 && (
        <div className="flex justify-center">
          <button onClick={groupSelected}
            className="flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl bg-violet-50 border border-violet-200 text-violet-700 text-sm font-semibold hover:bg-violet-100 transition-colors">
            <ArrowPathIcon className="w-4 h-4"/>
            {tr('builder.groupSelected', { count: selectedIndices.size })}
          </button>
        </div>
      )}

      {/* Add step buttons — horizontal scroll on mobile */}
      <div className="border-t border-slate-100 pt-3 -mx-1 px-1 overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
        <div className="flex gap-2 min-w-max pb-1">
          {['warmup', 'work', 'recovery', 'cooldown', 'rest'].map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => addStep(type)}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors bg-white min-h-[44px]"
              style={{ borderColor: `${STEP_COLORS[type]?.bg}99`, color: STEP_COLORS[type]?.text }}
            >
              <PlusIcon className="w-4 h-4" />
              {tr(`stepTypes.${type}`)}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setQuickBlocksOpen(true);
              setQuickIntervalOpen(true);
              requestAnimationFrame(() => {
                quickBlocksRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              });
            }}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors bg-white min-h-[44px] border-violet-200 text-violet-600 hover:bg-violet-50"
          >
            <ArrowPathIcon className="w-4 h-4" />
            {tr('builder.intervalBlock')}
          </button>
        </div>
      </div>
    </div>
  );
}
