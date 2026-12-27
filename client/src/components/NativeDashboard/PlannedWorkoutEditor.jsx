// Bottom-sheet modal for viewing / editing / deleting a single PlannedWorkout.
// Opens when the user taps a planned (or paired) workout row on NativeDashboardPage.

import React, { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { updatePlannedWorkout, deletePlannedWorkout, exportPlannedWorkout } from '../../services/workoutPlannerApi';
import { notifyPlannedWorkoutUpdated, notifyPlannedWorkoutDeleted } from '../../utils/activityEventPatches';
import { SportTile, SPORT_TINT, normSport } from '../native/shared/Tiles';
import { useCategories } from '../../context/CategoryContext';
import { WorkoutChart, computeEstTSS } from '../WorkoutPlanner/WorkoutBuilder';
import { WorkoutSummary, WorkoutLapList, FieldSelect, SPORT_OPTIONS, SportOptIcon } from '../WorkoutPlanner/WorkoutPlanModal';
import PlanWhenFields from '../WorkoutPlanner/PlanWhenFields';
import PlanSeriesActions, { usePlanSeries } from '../WorkoutPlanner/PlanSeriesActions';
import { applyToFollowing, isPlanRefused, repeatPlan } from '../../services/planSeries';
import { newSeriesId, planDateKey, repeatDates } from '../../utils/planRepeat';
import api from '../../services/api';
import TrainingComments from '../TrainingComments';
import { plannedDistanceMetres } from '../../utils/plannedWorkoutDistance';
import { getActivityAppId } from '../../utils/activityEventPatches';
import { activityCompletedStats } from '../../utils/activityStatsLine';
import {
  distanceInputUnitLabel,
  formatDistanceInputFromMetres,
  formatPaceFromSpeedMps,
  formatRunPace,
  formatSpeed,
  getPaceDisplay,
  parseDistanceInputToMetres,
  resolveDistanceUnitSystem,
} from '../../utils/unitsConverter';
import { useTranslation } from '../../i18n';
import tc from '../../i18n/content';

/** Total seconds across all steps, respecting repeat groups. */
function planStepSecs(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return 0;
  const visited = new Set();
  let total = 0;
  for (const s of steps) {
    if (!s.groupId) { total += s.durationSeconds || 0; continue; }
    if (visited.has(s.groupId)) continue;
    visited.add(s.groupId);
    const group = steps.filter(x => x.groupId === s.groupId);
    const reps = (group.find(x => x.isGroupHeader)?.groupRepeat) || 1;
    for (const gs of group) total += (gs.durationSeconds || 0) * reps;
  }
  return total;
}

/** How long the sheet waits for typing to stop before it writes. */
const AUTOSAVE_QUIET_MS = 900;
const NO_REPEAT = { every: 0, until: '' };

// Local keyframes — sheet slides up, scrim fades in
const SHEET_KEYFRAMES = `
@keyframes ndSheetIn  { from { transform: translateY(100%); } to { transform: translateY(0); } }
@keyframes ndSheetOut { from { transform: translateY(0); }    to { transform: translateY(100%); } }
@keyframes ndScrimIn  { from { opacity: 0; } to { opacity: 1; } }
@keyframes ndScrimOut { from { opacity: 1; } to { opacity: 0; } }
`;

function secsToHM(secs) {
  if (!secs) return { h: '', m: '' };
  const total = Math.round(secs / 60);
  return { h: String(Math.floor(total / 60)), m: String(total % 60) };
}

function hmToSecs(h, m) {
  const hh = Number(h) || 0;
  const mm = Number(m) || 0;
  return (hh * 60 + mm) * 60;
}

/**
 * Average intensity implied by planned duration + planned distance.
 * Run/swim → pace, bike → speed (run follows the athlete's paceDisplay
 * preference, so a km/h-minded runner sees km/h here too).
 * Returns null when either input is missing or the sport has no distance.
 */
function plannedPaceReadout({ sport, metres, seconds, unitSystem, user }) {
  const m = Number(metres);
  const s = Number(seconds);
  if (!Number.isFinite(m) || !Number.isFinite(s) || m <= 0 || s <= 0) return null;
  const mps = m / s;
  if (sport === 'bike') {
    return { labelKey: 'editor.plannedAvgSpeed', value: formatSpeed(mps, unitSystem).formatted };
  }
  if (sport === 'swim') {
    const value = formatPaceFromSpeedMps(mps, unitSystem, 'swim');
    return value ? { labelKey: 'editor.plannedAvgPace', value } : null;
  }
  if (sport === 'run') {
    return {
      labelKey: getPaceDisplay(user) === 'kmh' ? 'editor.plannedAvgSpeed' : 'editor.plannedAvgPace',
      value: formatRunPace(1000 / mps, user),
    };
  }
  return null;
}

/** A textarea that is as tall as its text. */
function useAutoGrow(ref, value) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}

export default function PlannedWorkoutEditor({
  plannedWorkout,
  linkedActivity,
  athleteId,
  user = null,
  onClose,
  onSaved,
  onDeleted,
  onOpenLinkedActivity,
  /** The day's recorded sessions — the ones this plan could be paired with. */
  dayActivities = [],
  /** Opens the full builder for this plan: steps, typed session, templates. */
  onEditStructure = null,
}) {
  const isOpen = !!plannedWorkout;
  const navigate = useNavigate();
  const { t: tr } = useTranslation('nativeDashboard');
  const unitSystem = resolveDistanceUnitSystem(user);

  // ── Form state ─────────────────────────────────────────────────────────────
  const [title, setTitle]       = useState('');
  const [sport, setSport]       = useState('bike');
  const [date, setDate]         = useState('');
  const [startTime, setStartTime] = useState('');
  const [repeat, setRepeat]     = useState(NO_REPEAT);
  const [repeating, setRepeating] = useState(false);
  const [seriesNote, setSeriesNote] = useState(null); // { text, ok }
  // The plan as the server last returned it: what a repetition copies.
  const latestRef = useRef(null);
  // Kept here because the sheet is handed the plan as it was when tapped, and
  // that one knows nothing of a series started from this very sheet.
  const [seriesId, setSeriesId] = useState(null);
  const seriesPlan = plannedWorkout ? { ...plannedWorkout, athleteId: plannedWorkout.athleteId || athleteId, seriesId, date } : null;
  const series = usePlanSeries(seriesPlan);
  const { t: tp } = useTranslation('planner');
  const [durH, setDurH]         = useState('');
  const [durM, setDurM]         = useState('');
  const [plannedDist, setPlannedDist] = useState('');
  const [targetTss, setTargetTss] = useState('');
  const [description, setDescription] = useState('');
  const [comment, setComment] = useState('');
  // Both notes grow to fit what is in them, like the web editor: a few rows
  // behind a scrollbar is no way to write a session out in full, and the
  // comment did not grow at all. They open at four rows and follow the text.
  const descRef = useRef(null);
  const commentRef = useRef(null);
  useAutoGrow(descRef, description);
  useAutoGrow(commentRef, comment);
  const [category, setCategory] = useState('');
  const { categories } = useCategories();
  const [saving, setSaving]     = useState(false);
  const [savedAt, setSavedAt]   = useState(null);
  const [deleting, setDeleting] = useState(false);
  // The payload as last written to the server. Null until the sheet has
  // hydrated, which is how the first pass after a workout opens is told apart
  // from an edit — otherwise opening a session would save it straight back.
  const savedKeyRef = useRef(null);
  const autosaveRef = useRef(null);
  const persistRef = useRef(null);
  const buildPayloadRef = useRef(null);
  const [error, setError]       = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [closing, setClosing]   = useState(false);

  // ── Recording what actually happened ───────────────────────────────────────
  // Three fields, typed straight into the Completed column. TSS is entered
  // rather than derived: without power or heart rate there is nothing to
  // derive it from, and an invented number would be worse than the athlete's
  // own estimate. It is stored as manualTss, which resolveActivityTss checks
  // before anything else — so the figure typed here is the one Fitness and
  // Form use, not a different one computed behind it.
  const [enteringDone, setEnteringDone] = useState(false);
  const [doneH, setDoneH] = useState('');
  const [doneM, setDoneM] = useState('');
  const [doneDist, setDoneDist] = useState('');
  const [doneTss, setDoneTss] = useState('');
  const [savingDone, setSavingDone] = useState(false);
  const [doneError, setDoneError] = useState(null);
  const [pairing, setPairing] = useState(false);

  /** Prefill from the plan — most sessions land close to what was asked for. */
  const startEnteringDone = () => {
    setDoneH(String(durH || ''));
    setDoneM(String(durM || ''));
    setDoneDist(String(plannedDist || ''));
    setDoneTss(String(targetTss || ''));
    setDoneError(null);
    setEnteringDone(true);
  };

  const saveDone = async () => {
    const secs = (Number(doneH) || 0) * 3600 + (Number(doneM) || 0) * 60;
    const tssNum = Number(doneTss);
    if (secs <= 0) { setDoneError(tr('editor.errDuration')); return; }
    if (!(tssNum > 0)) { setDoneError(tr('editor.errTss')); return; }

    setSavingDone(true);
    setDoneError(null);
    try {
      const distM = Number(doneDist) || 0;
      // addTraining, not a raw POST: it calls invalidateTrainingCaches on the
      // way out. Posting directly left every cached activity list untouched,
      // so the session saved fine and then simply did not appear — the plan
      // still had nothing against it until the app was restarted.
      const { addTraining } = await import('../../services/api');
      const { data: created } = await addTraining({
        athleteId: athleteId || undefined,
        title: title || 'Untitled Training',
        sport: normSport(sport),
        // Midday, so a timezone shift can't move it to the previous day.
        date: `${date}T12:00:00`,
        type: 'manual',
        duration: secs,
        ...(distM > 0 ? { distance: distM } : {}),
        // manualTss, not tss: getManualTssValue reads it first, and
        // defaultTssMode falls to 'manual' when there is no power or HR — so
        // this number reaches the PMC engine unchanged.
        manualTss: Math.round(tssNum),
        results: [],
      });

      // Link it to the plan so the two stop being listed as separate sessions.
      const createdId = created?._id || created?.id;
      if (createdId && plannedWorkout?._id) {
        const updated = await updatePlannedWorkout(plannedWorkout._id, {
          completedTrainingId: String(createdId),
          status: 'completed',
        });
        notifyPlannedWorkoutUpdated(updated?.data || updated);
        onSaved && onSaved(updated?.data || updated);
      }
      setEnteringDone(false);
      onClose && onClose();
    } catch (e) {
      setDoneError(e?.response?.data?.error || e?.message || tr('editor.errSave'));
    } finally {
      setSavingDone(false);
    }
  };

  // Athlete power context: profile zone ranges (primary) + latest test (fallback).
  // WorkoutChart uses cyclingZones to show the same wattage as the Training Zones screen.
  const [athleteCtx, setAthleteCtx] = useState({ ftp: 250, lt1Power: null, lt2Power: null });
  useEffect(() => {
    if (!athleteId) return;
    Promise.all([
      api.get(`/test/list/${athleteId}`).catch(() => ({ data: [] })),
      api.get(`/user/athlete/${athleteId}/profile`).catch(() => ({ data: null })),
    ]).then(([testRes, profileRes]) => {
      // Test-derived thresholds
      const tests = Array.isArray(testRes.data) ? testRes.data : [];
      const sorted = [...tests].sort((a, b) => new Date(b.date) - new Date(a.date));
      const latest = sorted.find(t => t.lt2Power || t.ltPower || t.lt2?.power || t.ftp);

      // Profile zone ranges
      const pz = profileRes.data?.powerZones || {};
      const cyclingZones  = pz.cycling  || null;
      const runningZones  = pz.running  || null;
      const swimmingZones = pz.swimming || null;

      const lt2Power = cyclingZones?.lt2 || cyclingZones?.zone4?.min
        || latest?.lt2Power || latest?.lt2?.power || null;
      const lt1Power = cyclingZones?.lt1 || cyclingZones?.zone3?.min
        || latest?.ltPower  || latest?.lt1Power   || latest?.lt1?.power || null;

      setAthleteCtx({
        ftp:  lt2Power || latest?.ftp || 250,
        lt2Power,
        lt1Power,
        lt2Pace:  runningZones?.lt2  || runningZones?.zone4?.min  || null,
        lt1Pace:  runningZones?.lt1  || runningZones?.zone3?.min  || null,
        cyclingZones,
        runningZones,
        swimmingZones,
      });
    }).catch(() => {});
  }, [athleteId]);

  // Hydrate fields whenever a new workout opens.
  //
  // Keyed on the workout's id rather than the object: saving now happens as
  // the athlete types, and every save hands the parent a fresh object. Keyed
  // on identity, that object came straight back down as a prop and overwrote
  // the half-typed sentence that had just been saved.
  const hydratedIdRef = useRef(null);
  useEffect(() => {
    if (!plannedWorkout) return;
    const id = String(plannedWorkout._id || '');
    if (hydratedIdRef.current === id && savedKeyRef.current !== null) return;
    hydratedIdRef.current = id;
    savedKeyRef.current = null;
    setSavedAt(null);
    setTitle(plannedWorkout.title || plannedWorkout.name || '');
    // Keep the planner's own key when it is one — the picker now offers the
    // same twelve sports the other planner does, and normalising "brick" to
    // "other" on the way in would downgrade the plan on the next save. Only
    // legacy values ("Ride", "gym") still go through the normaliser.
    const raw = String(plannedWorkout.sport || 'bike');
    const ns = normSport(raw);
    const loadedSport = SPORT_OPTIONS.some(o => o.key === raw)
      ? raw
      : (ns === 'gym' ? 'strength' : ns);
    setSport(loadedSport);
    setDate(planDateKey(plannedWorkout.date));
    setStartTime(plannedWorkout.startTime || '');
    setRepeat(NO_REPEAT);
    setSeriesNote(null);
    setSeriesId(plannedWorkout.seriesId || null);
    latestRef.current = plannedWorkout;
    // Prefer explicit plannedDuration; fall back to computing from steps
    const durSecs = Number(plannedWorkout.plannedDuration) || planStepSecs(plannedWorkout.steps);
    const { h, m } = secsToHM(durSecs);
    setDurH(h);
    setDurM(m);
    const distSport = loadedSport;
    const distMetres = plannedDistanceMetres(plannedWorkout);
    setPlannedDist(
      distSport === 'swim'
        ? (distMetres ? String(Math.round(distMetres)) : '')
        : (distMetres ? formatDistanceInputFromMetres(distMetres, unitSystem) : ''),
    );
    setTargetTss(plannedWorkout.targetTss != null ? String(plannedWorkout.targetTss) : '');
    setDescription(plannedWorkout.description || plannedWorkout.coachNotes || plannedWorkout.notes || '');
    setComment(plannedWorkout.comment || '');
    setCategory(plannedWorkout.category || '');
    setError(null);
    setConfirmDelete(false);
  }, [plannedWorkout, unitSystem]);

  // Lock body scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [isOpen]);

  // ── Animated close ─────────────────────────────────────────────────────────
  // doClose() plays the slide-out animation, then calls onClose after 300ms.
  const doClose = useRef(null);
  doClose.current = () => {
    if (closing) return;
    // A change made in the last second is still sitting in the debounce. The
    // component is about to unmount and take it with it, so write it now.
    if (autosaveRef.current) {
      clearTimeout(autosaveRef.current);
      autosaveRef.current = null;
      persistRef.current && persistRef.current();
    }
    setClosing(true);
    setTimeout(() => { onClose && onClose(); }, 300);
  };

  // ── Swipe-down-to-close ────────────────────────────────────────────────────
  const sheetRef = useRef(null);
  const swipeRef = useRef({ startY: 0, currentY: 0, active: false });

  // Wire non-passive touch listeners directly on the sheet element so we can
  // call preventDefault() to block scroll while the swipe-to-close is active.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;

    const onStart = (e) => {
      const atTop = sheet.scrollTop <= 0;
      const touchY = e.touches[0].clientY;
      const sheetRect = sheet.getBoundingClientRect();
      const nearTop = (touchY - sheetRect.top) < 60;
      if (!atTop && !nearTop) return;
      swipeRef.current = { startY: touchY, currentY: touchY, active: true };
    };

    const onMove = (e) => {
      if (!swipeRef.current.active) return;
      const dy = e.touches[0].clientY - swipeRef.current.startY;
      if (dy < 0) { swipeRef.current.active = false; return; }
      if (dy < 5) return; // tiny movement — don't commit yet
      swipeRef.current.currentY = e.touches[0].clientY;
      e.preventDefault(); // block iOS rubber-band scroll while sheet is dragging
      sheet.style.transform = `translateY(${Math.min(dy, 300)}px)`;
      sheet.style.transition = 'none';
    };

    const onEnd = () => {
      if (!swipeRef.current.active) return;
      const dy = swipeRef.current.currentY - swipeRef.current.startY;
      swipeRef.current.active = false;
      // Reset inline transform so CSS animation can take over
      sheet.style.transform = '';
      sheet.style.transition = '';
      if (dy > 100) {
        doClose.current();
      }
    };

    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: false });
    sheet.addEventListener('touchend', onEnd, { passive: true });
    sheet.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', onEnd);
    };
  }, [isOpen]);

  // Write what changed, once the athlete has stopped changing it. A keystroke
  // is not a decision; a second of quiet after one is.
  useEffect(() => {
    if (!isOpen || !plannedWorkout?._id) return undefined;
    const key = JSON.stringify(buildPayloadRef.current());
    // First pass after hydration: this is the workout as it arrived, not an
    // edit of it. Record it as the baseline and write nothing.
    if (savedKeyRef.current === null) { savedKeyRef.current = key; return undefined; }
    if (key === savedKeyRef.current) return undefined;
    autosaveRef.current = setTimeout(() => {
      autosaveRef.current = null;
      persistRef.current && persistRef.current();
    }, AUTOSAVE_QUIET_MS);
    return () => { if (autosaveRef.current) { clearTimeout(autosaveRef.current); autosaveRef.current = null; } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, plannedWorkout?._id, title, sport, date, startTime, durH, durM, plannedDist, targetTss, description, comment, category]);

  // Unmounted without going through doClose — a parent that simply stopped
  // rendering the sheet. Whatever was still in the debounce is written anyway.
  useEffect(() => () => {
    if (autosaveRef.current) {
      clearTimeout(autosaveRef.current);
      autosaveRef.current = null;
      persistRef.current && persistRef.current();
    }
  }, []);

  if (!isOpen) return null;

  const isCompleted = !!linkedActivity;

  // Pairing by hand — the athlete taps which of the day's sessions this plan
  // stands for. Only same-sport sessions are offered though: a Bike plan must
  // never suggest a Swim. Activities whose sport can't be resolved are kept
  // rather than hidden, and an unknown plan sport disables the filter entirely.
  const linkedId = linkedActivity ? getActivityAppId(linkedActivity) : null;
  const planKind = normSport(sport);
  const activityKind = (a) => normSport(a?.sport ?? a?.sport_type ?? a?.type ?? a?.activityType ?? '');
  const pairOptions = (Array.isArray(dayActivities) ? dayActivities : [])
    .filter((a) => getActivityAppId(a) !== linkedId)
    .filter((a) => {
      if (planKind === 'other') return true;
      const k = activityKind(a);
      return k === 'other' || k === planKind;
    });
  const setPlanPairing = async (act) => {
    if (!plannedWorkout?._id || pairing) return;
    setPairing(true);
    try {
      const appId = act ? getActivityAppId(act) : null;
      const payload = appId
        ? {
          completedTrainingId: appId,
          unpaired: false,
          status: 'completed',
          stravaActivityId: act.stravaId ? String(act.stravaId) : null,
          fitTrainingId: (act.type === 'fit' || act.source === 'fit' || appId.startsWith('fit-')) && act._id ? String(act._id) : null,
        }
        : { completedTrainingId: null, unpaired: true, status: 'planned', stravaActivityId: null, fitTrainingId: null };
      const updated = await updatePlannedWorkout(plannedWorkout._id, payload, athleteId);
      const saved = updated?.data || updated;
      notifyPlannedWorkoutUpdated(saved);
      onSaved && onSaved(saved);
      onClose && onClose();
    } catch (e) {
      setDoneError(e?.response?.data?.error || e?.message || tr('editor.errPairing'));
    } finally {
      setPairing(false);
    }
  };
  const tint = SPORT_TINT[sport === 'strength' ? 'gym' : sport] || SPORT_TINT.other;

  // Planned vs completed, in the same three units so the columns line up.
  const dash = '—';
  const fmtHm = (secs) => {
    const s = Number(secs);
    if (!Number.isFinite(s) || s <= 0) return dash;
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  };
  const fmtKm = (metres) => {
    const m = Number(metres);
    if (!Number.isFinite(m) || m <= 0) return dash;
    return m < 2000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
  };
  const completedSummary = {
    time: fmtHm(linkedActivity?.movingTime || linkedActivity?.elapsedTime || linkedActivity?.duration),
    distance: fmtKm(linkedActivity?.distance),
    tss: Number(linkedActivity?.tss) > 0 ? String(Math.round(Number(linkedActivity.tss))) : dash,
  };

  // Live readout under the duration/distance pair — recalculates as either edits.
  const paceReadout = plannedPaceReadout({
    sport,
    metres: parseDistanceInputToMetres(plannedDist, unitSystem, { isSwim: sport === 'swim' }),
    seconds: hmToSecs(durH, durM),
    unitSystem,
    user,
  });

  // Build chart context: prefer freshly-fetched profile zones + test thresholds
  // so the wattage labels exactly match what the athlete sees on their Training
  // Zones screen. Legacy values stored on the planned workout doc are a fallback.
  const chartContext = {
    ftp:          athleteCtx.ftp          || plannedWorkout?.ftp  || plannedWorkout?.context?.ftp  || 250,
    lt1Power:     athleteCtx.lt1Power     || plannedWorkout?.lt1Power || plannedWorkout?.context?.lt1Power || null,
    lt2Power:     athleteCtx.lt2Power     || plannedWorkout?.lt2Power || plannedWorkout?.context?.lt2Power || null,
    lt1Pace:      athleteCtx.lt1Pace      || plannedWorkout?.lt1Pace  || plannedWorkout?.context?.lt1Pace  || null,
    lt2Pace:      athleteCtx.lt2Pace      || plannedWorkout?.lt2Pace  || plannedWorkout?.context?.lt2Pace  || null,
    cyclingZones: athleteCtx.cyclingZones || plannedWorkout?.cyclingZones || plannedWorkout?.context?.cyclingZones || null,
    runningZones: athleteCtx.runningZones || plannedWorkout?.runningZones || plannedWorkout?.context?.runningZones || null,
    swimmingZones: athleteCtx.swimmingZones || null,
  };

  const hasSteps = Array.isArray(plannedWorkout?.steps) && plannedWorkout.steps.length > 0;

  // ── Saving ────────────────────────────────────────────────────────────────
  //
  // The sheet writes as it is edited. Picking a category, changing the sport
  // or typing a note used to be worth nothing until "Save changes" was found
  // at the bottom of a long scroll — and a sheet that can be swiped away has
  // no business holding an edit hostage behind a button below the fold.
  //
  // Edits are debounced rather than sent per keystroke, compared against the
  // last thing written so a re-render cannot re-send it, and flushed on the
  // way out. The button stays as the deliberate way to finish, and says so.

  /** Exactly what the server is asked to store — also the comparison key. */
  const buildPayload = () => ({
    title: title.trim() || 'Planned workout',
    sport,
    date,                                    // YYYY-MM-DD
    startTime: startTime || null,            // HH:mm, or no set hour
    plannedDuration: hmToSecs(durH, durM),   // seconds
    plannedDistance: parseDistanceInputToMetres(plannedDist, unitSystem, { isSwim: sport === 'swim' }),
    targetTss: targetTss !== '' ? Number(targetTss) : null,
    description: description.trim(),
    // Sent even when empty: left out, a deleted comment came straight back.
    comment: comment.trim(),
    category: category || null,
  });

  const persist = async ({ close = false } = {}) => {
    if (!plannedWorkout?._id) { if (close) doClose.current(); return null; }
    const payload = buildPayload();
    const key = JSON.stringify(payload);
    // Nothing moved since the last write — closing is then just closing.
    if (key === savedKeyRef.current) { if (close) doClose.current(); return latestRef.current; }
    setSaving(true); setError(null);
    try {
      const updated = await updatePlannedWorkout(plannedWorkout._id, payload, athleteId);
      savedKeyRef.current = key;
      latestRef.current = updated;

      // If the plan is paired with a real activity, mirror the title and
      // category onto it too — the calendar pairs the two and the user
      // expects them to stay in sync. Best-effort, doesn't block the save.
      if (linkedActivity && (linkedActivity.id || linkedActivity._id)) {
        try {
          const actId = String(linkedActivity.id || linkedActivity._id || '');
          const isStrava = !!linkedActivity.stravaId
            || linkedActivity.source === 'strava' || linkedActivity.type === 'strava'
            || actId.startsWith('strava-');
          const isFit = linkedActivity.source === 'fit'
            || linkedActivity.type === 'fit'
            || actId.startsWith('fit-');
          const titleDiffers = payload.title && payload.title !== (linkedActivity.titleManual || linkedActivity.title || linkedActivity.name);
          const catDiffers = payload.category !== (linkedActivity.category || null);
          if (titleDiffers || catDiffers) {
            const actPayload = {};
            if (titleDiffers) {
              if (isStrava) actPayload.title = payload.title; else actPayload.titleManual = payload.title;
            }
            if (catDiffers) actPayload.category = payload.category;
            if (isStrava) {
              const { updateStravaActivity } = await import('../../services/api');
              const rawId = String(linkedActivity.stravaId || actId.replace(/^strava-/, ''));
              await updateStravaActivity(rawId, actPayload);
            } else if (isFit || linkedActivity._id) {
              const { updateFitTraining } = await import('../../services/api');
              const rawId = String(linkedActivity._id || actId.replace(/^fit-/, ''));
              await updateFitTraining(rawId, actPayload);
            }
            try {
              if (titleDiffers) window.dispatchEvent(new CustomEvent('activityTitleUpdated', { detail: { id: actId, title: payload.title } }));
              if (catDiffers)   window.dispatchEvent(new CustomEvent('activityCategoryUpdated', { detail: { id: actId, category: payload.category } }));
            } catch { /* ignore */ }
          }
        } catch (mirrorErr) {
          console.warn('Failed to mirror plan edits to linked activity', mirrorErr);
        }
      }

      onSaved && onSaved(updated);
      notifyPlannedWorkoutUpdated(updated);
      setSavedAt(Date.now());
      if (close) doClose.current();
      return updated;
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || tr('editor.errSaveFailed'));
      return null;
    } finally {
      setSaving(false);
    }
  };
  persistRef.current = persist;
  buildPayloadRef.current = buildPayload;

  /** What came of writing to several sessions at once, in one line. */
  const showSeriesResult = (kind, res) => {
    if (!res) return;
    if (res.refused) setSeriesNote({ ok: false, text: tp('modal.premiumRequired') });
    else if (res.failed) setSeriesNote({ ok: false, text: tp('when.partly', { done: res.done, count: res.done + res.failed }) });
    else setSeriesNote({ ok: true, text: tp(`when.done_${kind}`, { count: res.done }) });
  };

  // Everything typed so far is written first, so the copies are of what is on
  // the screen and not of the plan as it was opened.
  const flush = () => {
    if (autosaveRef.current) { clearTimeout(autosaveRef.current); autosaveRef.current = null; }
    return persist();
  };

  const upcoming = repeatDates(date, repeat.every, repeat.until);
  const planRepeats = async () => {
    if (!upcoming.length || repeating) return;
    setRepeating(true);
    setSeriesNote(null);
    try {
      const source = await flush();
      if (!source) return;
      const sid = source.seriesId || newSeriesId();
      const tagged = source.seriesId
        ? source
        : await updatePlannedWorkout(source._id, { seriesId: sid }, athleteId, { inline: true });
      latestRef.current = tagged;
      setSeriesId(tagged.seriesId || null);
      onSaved && onSaved(tagged);
      showSeriesResult('repeat', await repeatPlan({ athleteId, ...tagged }, upcoming, sid));
      setRepeat(NO_REPEAT);
      series.reload();
    } catch (e) {
      if (isPlanRefused(e)) showSeriesResult('repeat', { refused: true });
      else setSeriesNote({ ok: false, text: e?.response?.data?.error || e?.message || tr('editor.errSaveFailed') });
    } finally {
      setRepeating(false);
    }
  };

  const handleDelete = async () => {
    if (!plannedWorkout?._id) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setDeleting(true); setError(null);
    try {
      await deletePlannedWorkout(plannedWorkout._id, athleteId);
      onDeleted && onDeleted(plannedWorkout._id);
      notifyPlannedWorkoutDeleted(plannedWorkout._id);
      onClose && onClose();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || tr('editor.errDeleteFailed'));
      setDeleting(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  // Portal the whole thing into #app-modal-root (z-index 99999 in
  // NativeLayout) so the sheet sits on top of the bottom tab bar instead of
  // hiding behind it.
  const modalRoot = (typeof document !== 'undefined' && document.getElementById('app-modal-root')) || (typeof document !== 'undefined' ? document.body : null);
  if (!modalRoot) return null;

  const content = (
    <div style={{ position: 'fixed', inset: 0, zIndex: 200, pointerEvents: 'auto' }}>
      <style>{SHEET_KEYFRAMES}</style>
      {/* Scrim — fades out during close */}
      <div
        onClick={() => doClose.current()}
        style={{
          position: 'absolute', inset: 0,
          background: 'rgba(10,14,26,.45)',
          backdropFilter: 'blur(2px)',
          WebkitBackdropFilter: 'blur(2px)',
          animation: closing
            ? 'ndScrimOut .3s ease forwards'
            : 'ndScrimIn .25s ease both',
        }}
      />

      {/* Bottom sheet — slides out during close */}
      <div
        ref={sheetRef}
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          background: 'linear-gradient(180deg, rgba(var(--lc-glass-rgb),.95), var(--lc-page-a))',
          backdropFilter: 'blur(28px) saturate(170%)',
          WebkitBackdropFilter: 'blur(28px) saturate(170%)',
          borderTopLeftRadius: 22, borderTopRightRadius: 22,
          boxShadow: '0 -10px 32px -8px rgba(10,14,26,.18)',
          paddingBottom: 'env(safe-area-inset-bottom)',
          maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - 12px)',
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          animation: closing
            ? 'ndSheetOut .3s cubic-bezier(.4,0,1,1) forwards'
            : 'ndSheetIn .32s cubic-bezier(.22,1,.36,1) both',
          fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif',
          willChange: 'transform',
        }}
      >
        {/* Drag handle pill — visual indicator */}
        <div style={{ padding: '10px 0 4px', cursor: 'grab' }}>
          <div style={{
            width: 44, height: 4, borderRadius: 9999,
            background: 'rgba(var(--lc-brand-rgb),.3)', margin: '0 auto',
          }} />
        </div>

        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 18px 8px',
        }}>
          <SportTile sport={sport === 'strength' ? 'gym' : sport} size={36} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: tint, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              {isCompleted ? tr('editor.eyebrowLinked') : tr('editor.eyebrow')}
            </div>
            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--lc-ink)', letterSpacing: '-0.01em',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title || tr('editor.untitled')}
            </div>
          </div>
          {/* Edit in Planner button */}
          <button
            onClick={() => {
              doClose.current();
              setTimeout(() => navigate('/workout-planner', { state: { editWorkout: plannedWorkout } }), 310);
            }}
            style={{
              height: 32, borderRadius: 9999,
              padding: '0 12px',
              background: tint, border: 'none',
              display: 'flex', alignItems: 'center', gap: 5,
              color: '#fff', cursor: 'pointer', fontFamily: 'inherit',
              fontSize: 11, fontWeight: 800, letterSpacing: '0.04em',
              WebkitTapHighlightColor: 'transparent',
              boxShadow: `0 4px 10px -4px ${tint}99`,
            }}
            aria-label={tr('editor.editInPlanner')}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            {tr('common:actions.edit')}
          </button>

          <button
            onClick={() => doClose.current()}
            style={{
              width: 32, height: 32, borderRadius: '50%',
              background: 'rgba(var(--lc-brand-rgb),.12)', border: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--lc-brand-ink)', cursor: 'pointer', fontFamily: 'inherit',
              WebkitTapHighlightColor: 'transparent',
            }}
            aria-label={tr('common:actions.close')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </div>

        {/* Planned vs completed — shown whether or not anything has been done
            yet. An empty right-hand column is the point: it states what is
            still outstanding, and offers the way to record it when the session
            happened but never reached the app (pool swim, watch left at home).
            The manual entry opens the same TrainingForm used everywhere else;
            a second, simpler form would produce a different shape of Training
            and quietly skew TSS. */}
        <div style={{ padding: '0 18px 10px' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {/* The plan is edited here, in the card that shows it. It used to
                be shown here and edited in three more fields further down —
                Duration, Planned distance, Target TSS — so the same three
                numbers sat on the sheet twice and the sheet was a screen
                longer for it. */}
            <div style={{ flex: 1, padding: '10px 12px', borderRadius: 12, background: 'var(--lc-slate-50)', border: '1px solid var(--lc-fill-soft-4)' }}>
              <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: .6, color: 'var(--lc-slate-400)', textTransform: 'uppercase', marginBottom: 6 }}>{tr('common:status.planned')}</div>
              <DoneRow label={tr('weekly.time')}>
                <DoneInput value={durH} onChange={setDurH} suffix="h" width={34} />
                <DoneInput value={durM} onChange={setDurM} suffix="m" width={34} />
              </DoneRow>
              <DoneRow label={tr('weekly.dist')}>
                <DoneInput value={plannedDist} onChange={setPlannedDist} decimal
                  suffix={distanceInputUnitLabel(unitSystem, sport === 'swim')} width={62} />
              </DoneRow>
              <DoneRow label="TSS">
                <DoneInput value={targetTss} onChange={setTargetTss} width={44} />
              </DoneRow>
            </div>
            <div style={{
              flex: 1, padding: '10px 12px', borderRadius: 12,
              background: isCompleted ? 'rgba(34,197,94,.06)' : 'var(--lc-surface)',
              border: `1px solid ${isCompleted ? 'rgba(34,197,94,.25)' : 'var(--lc-fill-soft-4)'}`,
            }}>
              <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: .6, color: isCompleted ? 'var(--lc-green-ink-2)' : 'var(--lc-slate-400)', textTransform: 'uppercase', marginBottom: 6 }}>{tr('common:status.completed')}</div>
              {enteringDone ? (
                <>
                  <DoneRow label={tr('weekly.time')}>
                    <DoneInput value={doneH} onChange={setDoneH} suffix="h" width={34} />
                    <DoneInput value={doneM} onChange={setDoneM} suffix="m" width={34} />
                  </DoneRow>
                  <DoneRow label={tr('weekly.dist')}>
                    <DoneInput value={doneDist} onChange={setDoneDist} suffix="m" width={62} />
                  </DoneRow>
                  <DoneRow label="TSS">
                    <DoneInput value={doneTss} onChange={setDoneTss} width={44} />
                  </DoneRow>
                </>
              ) : (
                <>
                  <PvcRow label={tr('weekly.time')} value={completedSummary.time} muted={!isCompleted} />
                  <PvcRow label={tr('common:metrics.distance')} value={completedSummary.distance} muted={!isCompleted} />
                  <PvcRow label="TSS" value={completedSummary.tss} muted={!isCompleted} />
                </>
              )}
            </div>
          </div>

          {doneError && (
            <div style={{ marginTop: 8, fontSize: 11, fontWeight: 600, color: 'var(--lc-red-ink)' }}>{doneError}</div>
          )}

          {!isCompleted && !enteringDone && (
            <button
              onClick={startEnteringDone}
              style={{
                marginTop: 8, width: '100%', padding: '10px 12px', borderRadius: 12,
                background: 'var(--lc-surface)', border: '1px dashed var(--lc-line-slate)', color: 'var(--lc-slate-600)',
                fontFamily: 'inherit', fontSize: 12, fontWeight: 700, cursor: 'pointer',
                WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
              }}
            >
              {tr('editor.enterDone')}
            </button>
          )}

          {enteringDone && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                onClick={() => { setEnteringDone(false); setDoneError(null); }}
                style={{
                  flex: 1, padding: '10px 12px', borderRadius: 12, background: 'var(--lc-surface)',
                  border: '1px solid var(--lc-slate-200)', color: 'var(--lc-slate-500)',
                  fontFamily: 'inherit', fontSize: 12, fontWeight: 700, cursor: 'pointer',
                  WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                }}
              >
                {tr('common:actions.cancel')}
              </button>
              <button
                onClick={saveDone}
                disabled={savingDone}
                style={{
                  flex: 1.4, padding: '10px 12px', borderRadius: 12,
                  background: '#0f172a', border: 'none', color: '#fff',
                  fontFamily: 'inherit', fontSize: 12, fontWeight: 800,
                  opacity: savingDone ? .6 : 1, cursor: 'pointer',
                  WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                }}
              >
                {savingDone ? tr('common:actions.saving') : tr('editor.saveCompleted')}
              </button>
            </div>
          )}
        </div>

        {/* Linked activity quick-open */}
        {isCompleted && (
          <div style={{ padding: '0 18px 8px' }}>
            <button
              onClick={() => { onOpenLinkedActivity && onOpenLinkedActivity(linkedActivity); }}
              style={{
                width: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                padding: '10px 12px', borderRadius: 12,
                background: 'rgba(34,197,94,.08)',
                border: '1px solid rgba(34,197,94,.25)',
                color: 'var(--lc-green-ink-2)',
                fontFamily: 'inherit', fontSize: 12, fontWeight: 700,
                cursor: 'pointer',
                WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                {tr('editor.openCompleted')}
              </span>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          </div>
        )}

        {/* Which session this plan stands for */}
        {(isCompleted || pairOptions.length > 0) && (
          <div style={{ padding: '0 18px 8px' }}>
            <div style={{
              borderRadius: 14, background: 'rgba(var(--lc-glass-rgb),.7)',
              border: '1px solid rgba(var(--lc-brand-rgb),.15)', padding: '10px 12px',
            }}>
              <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--lc-text-400)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 6 }}>
                {isCompleted ? tr('editor.pairedSession') : tr('editor.pairWith')}
              </div>
              {isCompleted && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: pairOptions.length ? 8 : 0 }}>
                  <div style={{ minWidth: 0, fontSize: 12, fontWeight: 700, color: 'var(--lc-text-900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {linkedActivity.title || linkedActivity.name || linkedActivity.titleManual || tr('editor.activity')}
                  </div>
                  <button
                    type="button"
                    disabled={pairing}
                    onClick={() => setPlanPairing(null)}
                    style={{
                      flexShrink: 0, padding: '6px 10px', borderRadius: 999,
                      background: 'rgba(239,68,68,.08)', border: '1px solid rgba(239,68,68,.25)', color: 'var(--lc-red-ink)',
                      fontFamily: 'inherit', fontSize: 11, fontWeight: 800, cursor: 'pointer',
                      WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation', opacity: pairing ? .6 : 1,
                    }}
                  >
                    {tr('editor.unpair')}
                  </button>
                </div>
              )}
              {pairOptions.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {isCompleted && (
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--lc-text-400)' }}>{tr('editor.pairDifferent')}</div>
                  )}
                  {pairOptions.map((a) => {
                    const stats = activityCompletedStats(a);
                    return (
                      <button
                        key={getActivityAppId(a)}
                        type="button"
                        disabled={pairing}
                        onClick={() => setPlanPairing(a)}
                        style={{
                          width: '100%', textAlign: 'left', padding: '9px 11px', borderRadius: 12,
                          background: 'var(--lc-surface)', border: '1px solid rgba(var(--lc-brand-rgb),.22)',
                          fontFamily: 'inherit', cursor: 'pointer', opacity: pairing ? .6 : 1,
                          WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {a.title || a.name || a.titleManual || tr('editor.activity')}
                            </div>
                            {stats ? <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)' }}>{stats}</div> : null}
                          </div>
                          <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 800, color: '#4f46e5' }}>{tr('editor.pair')}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Workout structure chart — shown when the plan has structured steps */}
        {hasSteps && (
          <div style={{ padding: '0 18px 4px' }}>
            <div style={{
              borderRadius: 14,
              background: 'rgba(var(--lc-glass-rgb),.7)',
              border: '1px solid rgba(var(--lc-brand-rgb),.15)',
              padding: '10px 12px 6px',
              /* overflow must be visible so the hover/tap tooltip can appear above the bars */
              overflow: 'visible',
            }}>
              <div style={{
                fontSize: 9, fontWeight: 800, color: 'var(--lc-text-400)',
                letterSpacing: '0.08em', textTransform: 'uppercase',
                marginBottom: 6,
              }}>
                {tr('editor.structure')}
              </div>
              <WorkoutChart steps={plannedWorkout.steps} context={chartContext} />
            </div>

            {/* Same summary + lap-by-lap readout as the desktop edit modal. */}
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <WorkoutSummary
                steps={plannedWorkout.steps}
                context={{ ...chartContext, sport: plannedWorkout.sport }}
                sport={plannedWorkout.sport}
                estTss={computeEstTSS(plannedWorkout.steps, { ...chartContext, sport: plannedWorkout.sport })}
              />
              <WorkoutLapList
                steps={plannedWorkout.steps}
                context={{ ...chartContext, sport: plannedWorkout.sport }}
                sport={plannedWorkout.sport}
              />
            </div>
          </div>
        )}

        {/* Form fields */}
        <div style={{ padding: '4px 18px 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Title */}
          <Field label={tr('common:people.title')}>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tr('editor.titlePlaceholder')}
              style={input}
            />
          </Field>

          {/* Sport and category, the same control the other planner uses —
              tap, read a list, pick. This was four sport pills and a
              hand-rolled category dropdown, so the two planners asked the
              same question two different ways. */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <FieldSelect
              label={tr('common:people.sport')}
              value={sport === 'gym' ? 'strength' : sport}
              onChange={(k) => setSport(k)}
              options={SPORT_OPTIONS.filter(o => !o.isTest).map(opt => ({
                key: opt.key,
                label: tp(`sportOptions.${opt.key}`),
                color: opt.color,
                icon: <SportOptIcon opt={opt} size={14} />,
              }))}
            />
            <FieldSelect
              label={tr('editor.category')}
              value={category || ''}
              onChange={(k) => setCategory(k)}
              placeholder={tr('editor.noCategory')}
              options={[
                { key: '', label: tr('editor.noCategory') },
                ...categories.map(c => ({ key: c.id, label: tc(c.label), color: c.color, dot: c.color })),
              ]}
            />
          </div>

          {/* Day, hour and repetition */}
          <PlanWhenFields
            date={date}
            onDate={setDate}
            time={startTime}
            onTime={setStartTime}
            repeat={repeat}
            onRepeat={(r) => { setRepeat(r); setSeriesNote(null); }}
          >
            {/* The sheet saves as it is edited, but a dozen new sessions are
                not an edit — those wait for a button. */}
            {upcoming.length > 0 && (
              <button
                type="button"
                onClick={planRepeats}
                disabled={repeating}
                className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-primary text-white text-[13px] font-bold disabled:opacity-60"
              >
                {repeating ? tr('common:actions.saving') : tp('when.planRepeats', { count: upcoming.length })}
              </button>
            )}
            {seriesNote && (
              <p role="status" className={`text-[12px] font-semibold leading-snug ${seriesNote.ok ? 'text-emerald-600' : 'text-red-500'}`}>
                {seriesNote.text}
              </p>
            )}
            <PlanSeriesActions
              plan={seriesPlan}
              series={series}
              onApply={async (following) => {
                const source = await flush();
                return source ? applyToFollowing({ athleteId, ...source }, following) : null;
              }}
              onResult={showSeriesResult}
            />
          </PlanWhenFields>

          {/* Derived planned intensity — pace for run/swim, speed for bike.
              The numbers it is derived from live in the Planned card above. */}
          {paceReadout && (
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              padding: '9px 12px', borderRadius: 10,
              background: `${tint}12`,
              border: `1px solid ${tint}33`,
            }}>
              <span style={{
                fontSize: 9.5, fontWeight: 800, color: 'var(--lc-text-500)',
                letterSpacing: '0.08em', textTransform: 'uppercase',
              }}>
                {tr(paceReadout.labelKey)}
              </span>
              <span style={{
                fontSize: 14, fontWeight: 800, color: tint,
                fontVariantNumeric: 'tabular-nums',
              }}>
                {paceReadout.value}
              </span>
            </div>
          )}

          {/* Comment — short note shown on the calendar card */}
          <Field label={tr('editor.commentLabel')}>
            <textarea
              ref={commentRef}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={tr('editor.commentPlaceholder')}
              rows={4}
              style={{ ...input, resize: 'none', overflow: 'hidden', minHeight: 96, lineHeight: 1.5, padding: '10px 12px' }}
            />
          </Field>

          {/* Description / coach notes */}
          <Field label={tr('editor.descLabel')}>
            <textarea
              ref={descRef}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tr('editor.descPlaceholder')}
              rows={4}
              style={{ ...input, resize: 'none', overflow: 'hidden', minHeight: 96, lineHeight: 1.5, padding: '10px 12px' }}
            />
          </Field>

          {/* Coach ↔ athlete thread — works for planned workouts too */}
          {plannedWorkout?._id && (
            <div style={{
              padding: '12px 0 4px',
              borderTop: '1px solid rgba(var(--lc-brand-rgb),.12)',
            }}>
              <TrainingComments
                trainingId={String(plannedWorkout._id)}
                trainingType="planned"
                isMobile
              />
            </div>
          )}

          {/* Error */}
          {error && (
            <div style={{
              padding: '8px 12px', borderRadius: 10,
              background: 'var(--lc-red-tint)', border: '1px solid var(--lc-red-line)',
              color: 'var(--lc-red-ink)', fontSize: 12, fontWeight: 600,
            }}>
              {error}
            </div>
          )}

          {/* The structure itself — steps, a typed session, the template
              library — is edited in the same builder the web has. */}
          {onEditStructure && !linkedActivity && (
            <button
              type="button"
              onClick={() => onEditStructure(plannedWorkout)}
              style={{
                width: '100%', marginTop: 4, padding: '11px 12px', borderRadius: 12,
                border: '1px solid rgba(var(--lc-brand-rgb),.3)', background: 'rgba(var(--lc-brand-rgb),.08)', color: '#4f46e5',
                fontFamily: 'inherit', fontSize: 12.5, fontWeight: 800,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                cursor: 'pointer', WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19h16M4 15l4-4 4 4 8-8" />
              </svg>
              {hasSteps ? tr('editor.editSteps') : tr('editor.buildSession')}
            </button>
          )}

          {/* Export to .zwo / .tcx — visible whenever there are structured
              steps. ZWO covers Zwift / TrainerRoad / Wahoo SYSTM; TCX
              covers Garmin Connect + TrainingPeaks. Files trigger the
              system download — on iOS the share-sheet opens so the
              athlete can AirDrop / save to Files / mail it. */}
          {Array.isArray(plannedWorkout?.steps) && plannedWorkout.steps.length > 0 && (
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              {[
                { label: tr('editor.exportZwo'), tip: 'Zwift / TrainerRoad', format: 'zwo' },
                { label: tr('editor.exportTcx'), tip: 'Garmin / TrainingPeaks', format: 'tcx' },
              ].map((b) => (
                <button
                  key={b.format}
                  type="button"
                  onClick={async () => {
                    try {
                      await exportPlannedWorkout(plannedWorkout._id, {
                        format: b.format,
                        athleteId,
                        suggestedName: (plannedWorkout.title || 'workout').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 50),
                      });
                    } catch (err) {
                      const msg = err?.response?.data?.error || err?.message || tr('editor.exportFailed');
                      // eslint-disable-next-line no-alert
                      alert(tr('editor.exportFailedMsg', { msg }));
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '9px 8px',
                    borderRadius: 10,
                    border: '1px solid rgba(var(--lc-brand-rgb),.22)',
                    background: 'rgba(var(--lc-brand-rgb),.06)',
                    color: 'var(--lc-brand-ink)',
                    fontFamily: 'inherit',
                    fontSize: 11.5,
                    fontWeight: 700,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
                    cursor: 'pointer',
                    WebkitTapHighlightColor: 'transparent',
                    touchAction: 'manipulation',
                  }}
                  title={b.tip}
                >
                  <span>{b.label}</span>
                  <span style={{ fontSize: 9, color: 'var(--lc-text-400)', fontWeight: 500 }}>{b.tip}</span>
                </button>
              ))}
            </div>
          )}

          {/* Start workout — primary CTA for not-yet-completed bike plans
              with at least one step. Navigates to the full-screen execution
              page (which now opens to a Tacx-style pre-start hero). */}
          {!linkedActivity && Array.isArray(plannedWorkout?.steps) && plannedWorkout.steps.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const id = plannedWorkout._id;
                if (!id) return;
                const qs = athleteId ? `?athleteId=${athleteId}` : '';
                onClose && onClose();
                navigate(`/workout-execution/${id}${qs}`);
              }}
              style={{
                marginTop: 4,
                width: '100%',
                padding: '13px 14px',
                borderRadius: 14,
                background: 'linear-gradient(135deg,#0EA5E9 0%,#0284C7 100%)',
                border: 'none',
                color: '#fff',
                fontFamily: 'inherit',
                fontSize: 14,
                fontWeight: 800,
                letterSpacing: '0.02em',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                boxShadow: '0 8px 24px -6px rgba(14,165,233,.55)',
                cursor: 'pointer',
                WebkitTapHighlightColor: 'transparent',
                touchAction: 'manipulation',
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
              {tr('editor.startWorkout')}
            </button>
          )}

          {/* Action row */}
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              style={{
                flex: '0 0 auto',
                padding: '11px 14px', borderRadius: 12,
                background: confirmDelete ? '#ef4444' : 'rgba(239,68,68,.1)',
                border: confirmDelete ? '1px solid #ef4444' : '1px solid rgba(239,68,68,.25)',
                color: confirmDelete ? '#fff' : '#ef4444',
                fontFamily: 'inherit', fontSize: 12.5, fontWeight: 700,
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                transition: 'background .2s ease, color .2s ease, border-color .2s ease',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              </svg>
              {confirmDelete ? tr('editor.confirmDelete') : tr('common:actions.delete')}
            </button>

            <button
              type="button"
              onClick={() => persist({ close: true })}
              disabled={deleting}
              style={{
                flex: 1,
                padding: '11px 14px', borderRadius: 12,
                background: '#5E6590',
                border: '1px solid var(--lc-brand-ink)',
                color: '#fff',
                fontFamily: 'inherit', fontSize: 12.5, fontWeight: 700,
                cursor: 'pointer',
                opacity: saving ? 0.6 : 1,
                boxShadow: '0 4px 12px -4px rgba(94,101,144,.5)',
                WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                transition: 'opacity .2s ease, transform .12s ease',
              }}
            >
              {saving ? tr('common:actions.saving') : tr('common:actions.done')}
            </button>
          </div>

          {/* Said once, quietly: the button is a way out, not the thing that
              commits the edit. Without this the sheet looks like it lost the
              change it in fact already wrote. */}
          <div style={{
            marginTop: 6, textAlign: 'center',
            fontSize: 11, fontWeight: 600,
            color: saving ? 'var(--lc-ios-grey)' : savedAt ? '#34C759' : 'var(--lc-ios-grey)',
            transition: 'color .2s ease',
          }}>
            {saving ? tr('common:actions.saving') : savedAt ? tr('common:status.saved') : tr('editor.autosaveHint')}
          </div>
        </div>
      </div>
    </div>
  );

  return ReactDOM.createPortal(content, modalRoot);
}

// ─── Field wrapper ────────────────────────────────────────────────────────────

/** A row of the Completed column while it is being filled in. */
function DoneRow({ label, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '2px 0' }}>
      <span style={{ fontSize: 11, color: 'var(--lc-slate-400)', fontWeight: 600 }}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{children}</span>
    </div>
  );
}

function DoneInput({ value, onChange, suffix = null, width = 44, decimal = false }) {
  // Distances carry a decimal point; hours, minutes and TSS do not.
  const clean = decimal
    ? (v) => v.replace(/[^\d.,]/g, '').replace(',', '.').replace(/(\..*)\./g, '$1')
    : (v) => v.replace(/[^\d]/g, '');
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 2 }}>
      <input
        value={value}
        onChange={(e) => onChange(clean(e.target.value))}
        inputMode={decimal ? 'decimal' : 'numeric'}
        style={{
          width, padding: '2px 5px', borderRadius: 7, border: '1px solid var(--lc-line-slate)',
          background: 'var(--lc-surface)', color: 'var(--lc-slate-900)', fontFamily: 'inherit',
          // Matches the Planned column beside it: same size, same weight. The
          // inputs were bigger and bold, so the two halves of one comparison
          // did not read as a pair.
          fontSize: 11, fontWeight: 600, textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
        }}
      />
      {suffix ? <span style={{ fontSize: 10, color: 'var(--lc-slate-400)', fontWeight: 700 }}>{suffix}</span> : null}
    </span>
  );
}

/** One line of the planned/completed comparison. */
function PvcRow({ label, value, muted = false }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, padding: '2px 0' }}>
      <span style={{ fontSize: 11, color: 'var(--lc-slate-400)', fontWeight: 600 }}>{label}</span>
      <span style={{
        fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
        color: muted ? 'var(--lc-line-slate)' : 'var(--lc-slate-900)',
      }}>{value}</span>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{
        fontSize: 9.5, fontWeight: 800, color: 'var(--lc-text-500)',
        letterSpacing: '0.08em', textTransform: 'uppercase',
      }}>
        {label}
      </span>
      {children}
    </label>
  );
}

const input = {
  width: '100%',
  fontFamily: 'inherit', fontSize: 14, fontWeight: 600,
  color: 'var(--lc-ink)',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid rgba(var(--lc-brand-rgb),.22)',
  background: 'rgba(var(--lc-glass-rgb),.7)',
  outline: 'none',
  WebkitAppearance: 'none',
  appearance: 'none',
  fontVariantNumeric: 'tabular-nums',
  transition: 'border-color .15s ease, background .15s ease',
};

