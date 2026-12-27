/**
 * WorkoutPlanModal
 * ─────────────────
 * Portable portal-modal for creating / editing a planned workout.
 * Used from both the Training Calendar (FitAnalysisPage) and the
 * standalone WorkoutPlannerPage.
 *
 * Props:
 *  date        Date     – the day being planned
 *  workout     object?  – existing planned workout (edit mode) or null (create)
 *  context     { ftp, lt1Power, lt2Power }
 *  templates   array    – list of saved templates
 *  onSave(data)         – called with { date, sport, title, description, targetTss, steps }
 *  onDelete(workout)    – called when user deletes an existing workout
 *  onClose()            – close the modal
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence, useDragControls } from 'framer-motion';
import { XMarkIcon, TrashIcon, BookmarkIcon, MagnifyingGlassIcon, WrenchScrewdriverIcon, RectangleStackIcon, ArrowRightIcon, ArrowLeftIcon, BellIcon, CheckCircleIcon, PlayIcon, ChevronDownIcon, CheckIcon } from '@heroicons/react/24/outline';
import { Bike, WavesLadder, Dumbbell, PersonStanding, Repeat2, Sparkles, Waves, TestTube2, MoreHorizontal, Mountain, Snowflake } from 'lucide-react';
import { plannedTotals, stepTotalSecs, stepsToSave } from './plannedTotals';
import WorkoutBuilder, {
  PRESET_CATALOG, PRESET_CATEGORY_LABELS, buildPresetSteps, computeEstTSS,
  expandSteps, resolveTargetWatts, resolveTargetPace, resolveTargetSwimPace,
  resolveStepDistanceMeters,
  fmtDuration as fmtStepDuration, fmtPace, fmtDistance,
} from './WorkoutBuilder';
import api from '../../services/api';
import { createWorkoutTemplate, exportPlannedWorkout } from '../../services/workoutPlannerApi';
import SaveTemplateDialog from './SaveTemplateDialog';
import PlanWhenFields from './PlanWhenFields';
import PlanSeriesActions, { usePlanSeries } from './PlanSeriesActions';
import { applyToFollowing, isPlanRefused, repeatPlan } from '../../services/planSeries';
import { newSeriesId, planDateKey, repeatDates } from '../../utils/planRepeat';
import { useNotification } from '../../context/NotificationContext';
import { useCategories } from '../../context/CategoryContext';
import { useAuth } from '../../context/AuthProvider';
import { usePremium } from '../../hooks/usePremium';
import UpgradeModal from '../UpgradeModal';
import { trackEvent } from '../../utils/analytics';
import DailyMetricsCard from '../training/DailyMetricsCard';
import { plannedDistanceMetres } from '../../utils/plannedWorkoutDistance';
import { formatStartTime } from '../../utils/planTime';
import { viewerPaceSuffix } from '../../utils/viewerUnits';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';
import {
  distanceInputUnitLabel,
  formatDistanceInputFromMetres,
  getUserUnits,
  parseDistanceInputToMetres,
  resolveDistanceUnitSystem,
} from '../../utils/unitsConverter';
import tc from '../../i18n/content';

// Moved to ./plannedTotals so the totals can be tested without the modal;
// re-exported because three other modules import it from here.
export { stepTotalSecs };

// ─── Shared helpers ───────────────────────────────────────────────────────────
export const SPORT_ICONS  = { bike: '/icon/bike.svg', run: '/icon/run.svg', swim: '/icon/swim.svg' };
const STEP_COLORS = { warmup:'#fbbf24', work:'var(--lc-brand-ink-2)', recovery:'#6ee7b7', cooldown:'#38bdf8', rest:'var(--lc-line-300)' };

// ─── Sport SVG icons (lucide-react) ─────────────────────────────────────────
const SPORT_LUCIDE_ICONS = {
  bike:       Bike,
  swim:       WavesLadder,
  strength:   Dumbbell,
  walk:       PersonStanding,
  hike:       Mountain,
  ski:        Snowflake,
  brick:      Repeat2,
  crosstrain: Sparkles,
  mtbike:     Bike,
  rowing:     Waves,
  lactate:    TestTube2,
  other:      MoreHorizontal,
};

// Detailed runner figure — uses path data from /public/icon/run.svg
// Inlined so we can colorize via currentColor / `color` prop.
const RunnerSVG = ({ color, size }) => (
  <svg width={size} height={size} viewBox="0 0 36 38" fill={color} xmlns="http://www.w3.org/2000/svg">
    <path d="M29.0573 7.92361C31.0758 7.92361 32.718 6.28138 32.718 4.26283C32.718 2.24428 31.0759 0.602051 29.0573 0.602051C27.0386 0.602051 25.3965 2.24428 25.3965 4.26283C25.3965 6.28138 27.0387 7.92361 29.0573 7.92361ZM29.0573 1.67888C30.4821 1.67888 31.6412 2.83797 31.6412 4.26283C31.6412 5.68769 30.4821 6.84679 29.0573 6.84679C27.6324 6.84679 26.4733 5.68769 26.4733 4.26283C26.4733 2.83797 27.6325 1.67888 29.0573 1.67888Z"/>
    <path d="M34.4824 16.5063H31.6251C31.3277 16.5063 31.0867 16.7473 31.0867 17.0447C31.0867 17.3421 31.3277 17.5831 31.6251 17.5831H34.4824C34.5239 17.5831 34.5578 17.6168 34.5578 17.6583C34.5578 18.93 33.5231 19.9646 32.2515 19.9646H26.3534C25.5775 19.9646 24.9464 19.3334 24.9464 18.5575V16.2233L26.2083 14.0375C26.6322 13.3033 26.85 12.489 26.853 11.6636C27.1616 12.4179 27.3279 13.2347 27.3279 14.0726V16.9252C27.3279 17.288 27.6229 17.583 27.9857 17.583H29.1125C29.4099 17.583 29.6509 17.342 29.6509 17.0446C29.6509 16.7472 29.4099 16.5062 29.1125 16.5062H28.4047V14.0726C28.4047 11.4177 26.9764 8.94377 24.6771 7.61619C17.1788 3.28763 17.7985 3.64334 17.6201 3.54033C17.1815 3.28713 16.6877 3.17593 16.1935 3.21376H8.63931C8.34197 3.21376 8.1009 3.45475 8.1009 3.75217C8.1009 4.04959 8.34197 4.29059 8.63931 4.29059H14.3268C14.2359 4.42397 14.2171 4.4707 13.7658 5.24832H1.55566C1.29162 5.24832 1.07683 5.03353 1.07683 4.76949C1.07683 4.50538 1.29162 4.29059 1.55566 4.29059H6.12672C6.42406 4.29059 6.66513 4.04959 6.66513 3.75217C6.66513 3.45475 6.42406 3.21376 6.12672 3.21376H1.55566C0.697856 3.21376 0 3.91169 0 4.76949C0 5.62729 0.697856 6.32514 1.55566 6.32514H13.1441C11.3801 9.38053 11.5096 9.15433 11.4673 9.23394H7.45416C6.59636 9.23394 5.8985 9.9318 5.8985 10.7896C5.8985 11.6474 6.59636 12.3453 7.45416 12.3453H11.4398C11.7261 12.9129 12.175 13.4062 12.7655 13.7471C13.3156 14.0647 14.0217 13.8756 14.3392 13.3255L17.1289 8.49359L19.5392 9.88521C18.1881 12.2254 16.3897 15.3404 15.0219 17.7095H3.56236C2.70456 17.7095 2.0067 18.4074 2.0067 19.2652C2.0067 20.123 2.70456 20.8208 3.56236 20.8208H13.2256L11.5558 23.713H5.61084C3.90393 23.713 2.51525 25.1016 2.51525 26.8085C2.51525 27.6023 3.16106 28.2481 3.9549 28.2481H12.0357C13.3547 28.2481 14.5838 27.5385 15.2434 26.3962L17.2122 22.986L17.8964 24.171C18.045 24.4286 18.3745 24.5167 18.6318 24.3681C18.8893 24.2194 18.9776 23.8901 18.8289 23.6326C18.4069 22.9017 17.43 21.2097 17.0186 20.4971C16.2899 19.2349 16.2899 17.6666 17.0186 16.4045L20.7409 9.95728C20.8896 9.69978 20.8014 9.37048 20.5439 9.22181L17.3044 7.3515C16.9883 7.16916 16.5868 7.27871 16.406 7.59235L13.4068 12.787C13.386 12.8229 13.3397 12.8352 13.3039 12.8146C12.2026 12.1788 11.8239 10.7655 12.4598 9.66417C13.1616 8.44872 14.4584 6.20253 15.1596 4.98794C15.5475 4.316 16.4098 4.08499 17.0816 4.47286L23.9142 8.41764C25.695 9.44586 26.3037 11.7185 25.2758 13.499C24.7173 14.4664 21.414 20.1877 20.8663 21.1364C20.6416 21.5255 20.6416 22.0088 20.8663 22.398L23.2183 26.4718C23.6861 27.282 23.686 28.2887 23.2183 29.0989L19.1779 36.097C19.0783 36.2693 18.8609 36.3317 18.693 36.236C17.7203 35.6821 17.3824 34.4437 17.9434 33.4722C18.3119 32.834 20.8906 28.3676 21.0294 28.1271C21.1508 27.9162 21.1508 27.6544 21.0291 27.4432L20.0882 25.8134C19.9395 25.5558 19.6101 25.4678 19.3527 25.6164C19.0952 25.765 19.007 26.0943 19.1557 26.3518L19.9833 27.7854L17.5702 31.9651H7.63657C6.77877 31.9651 6.08092 32.663 6.08092 33.5208C6.08092 34.3786 6.77877 35.0765 7.63657 35.0765H16.6536C16.8263 35.9514 17.3571 36.7146 18.1602 37.1719C18.8407 37.5594 19.7157 37.3191 20.1104 36.6355L24.1508 29.6374C24.8104 28.495 24.8104 27.0757 24.1508 25.9334L21.7988 21.8597C21.7659 21.8027 21.7659 21.732 21.7988 21.675L23.8695 18.0884V18.5575C23.8695 19.9271 24.9838 21.0414 26.3534 21.0414H32.2515C34.1169 21.0414 35.6346 19.5237 35.6346 17.6583C35.6346 17.0231 35.1177 16.5063 34.4824 16.5063ZM3.56236 19.7441C3.29832 19.7441 3.08353 19.5293 3.08353 19.2652C3.08353 19.0012 3.29832 18.7864 3.56236 18.7864H14.4002L13.8473 19.7441H3.56236ZM16.5906 21.9093L14.3109 25.8579C13.8431 26.6681 12.9713 27.1714 12.0358 27.1714H3.95497C3.7549 27.1714 3.59215 27.0086 3.59215 26.8085C3.59215 25.6954 4.49776 24.7899 5.61092 24.7899H11.7825C12.0263 24.7899 12.2534 24.6587 12.3751 24.4476C12.7091 23.8691 15.1465 19.6475 15.4413 19.1368C15.5291 19.7967 15.744 20.4429 16.0863 21.0356L16.5906 21.9093ZM7.45416 11.2684C7.19012 11.2684 6.97533 11.0536 6.97533 10.7896C6.97533 10.5256 7.19012 10.3108 7.45416 10.3108H11.112C11.064 10.6304 11.0627 10.9529 11.1055 11.2684H7.45416ZM7.15774 33.5208C7.15774 33.2567 7.37253 33.0419 7.63657 33.0419H16.9512C16.7912 33.3458 16.6844 33.6687 16.6321 33.9997H7.63657C7.37253 33.9997 7.15774 33.7848 7.15774 33.5208Z"/>
  </svg>
);

const SportSVG = ({ name, color = 'currentColor', size = 22 }) => {
  if (name === 'run') return <RunnerSVG color={color} size={size} />;
  const Icon = SPORT_LUCIDE_ICONS[name];
  if (!Icon) return null;
  return <Icon size={size} color={color} strokeWidth={1.8} />;
};

export { SportSVG };

// ─── Sport picker options ────────────────────────────────────────────────────
export const SPORT_OPTIONS = [
  { key: 'bike',       label: 'Bike',         color: 'var(--lc-brand-ink-2)', svgName: 'bike' },
  { key: 'run',        label: 'Run',          color: '#f97316', svgName: 'run' },
  { key: 'swim',       label: 'Swim',         color: '#38bdf8', svgName: 'swim' },
  { key: 'strength',   label: 'Strength',     color: '#8b5cf6', svgName: 'strength' },
  { key: 'walk',       label: 'Walk',         color: '#22c55e', svgName: 'walk' },
  { key: 'hike',       label: 'Hike',         color: 'var(--lc-amber-ink-4)', svgName: 'hike' },
  { key: 'ski',        label: 'Ski',          color: '#0ea5e9', svgName: 'ski' },
  { key: 'brick',      label: 'Brick',        color: '#f59e0b', svgName: 'brick' },
  { key: 'crosstrain', label: 'Cross-train',  color: '#ec4899', svgName: 'crosstrain' },
  { key: 'mtbike',     label: 'MTB',          color: 'var(--lc-amber-ink-4)', svgName: 'mtbike' },
  { key: 'rowing',     label: 'Rowing',       color: '#06b6d4', svgName: 'rowing' },
  { key: 'lactate',    label: 'Lactate Test', color: '#ef4444', svgName: 'lactate', isTest: true },
  { key: 'other',      label: 'Other',        color: 'var(--lc-text-500)', svgName: 'other' },
];

export const SPORT_COLORS = Object.fromEntries(SPORT_OPTIONS.map((o) => [o.key, o.color]));

/** Normalise any sport string to a planner sport key. */
export function plannerSportKey(sport) {
  const v = String(sport || '').toLowerCase();
  if (v.includes('bike') || v.includes('ride') || v.includes('cycl') || v.includes('virtual')) return 'bike';
  if (v.includes('swim')) return 'swim';
  if (v.includes('strength') || v.includes('gym') || v.includes('weight') || v.includes('workout') || v.includes('crossfit') || v.includes('yoga') || v.includes('fitness')) return 'strength';
  if (v.includes('nordic') || v.includes('ski')) return 'ski';
  if (v.includes('hike')) return 'hike';
  if (v.includes('walk')) return 'walk';
  if (v.includes('run') || v.includes('trail')) return 'run';
  if (v.includes('brick')) return 'brick';
  if (v.includes('row')) return 'rowing';
  if (v.includes('mtb') || v.includes('mountain')) return 'mtbike';
  if (v.includes('cross') || v.includes('elliptical') || v.includes('yoga')) return 'crosstrain';
  if (v.includes('lactate')) return 'lactate';
  const exact = SPORT_OPTIONS.find((o) => o.key === v);
  if (exact) return exact.key;
  return v || 'other';
}

export function plannerSportColor(sport) {
  const key = plannerSportKey(sport);
  return SPORT_COLORS[key] || SPORT_COLORS.other;
}

export function plannerSportSvgName(sport) {
  const key = plannerSportKey(sport);
  return SPORT_OPTIONS.find((o) => o.key === key)?.svgName || 'other';
}

/** Match planned sport with a completed activity sport (Strava / FIT / manual). */
export function sportMatchesPlanner(pwSport, actSport) {
  const p = plannerSportKey(pwSport);
  const a = plannerSportKey(actSport);
  if (p === 'bike' && a === 'bike') return true;
  if (p === 'run' && a === 'run') return true;
  if (p === 'swim' && a === 'swim') return true;
  if ((p === 'walk' || p === 'hike') && (a === 'walk' || a === 'hike')) return true;
  if (p === 'ski' && a === 'ski') return true;
  if (p === 'strength' && a === 'strength') return true;
  if (p === 'mtbike' && (a === 'mtbike' || a === 'bike')) return true;
  if (p === 'brick' && (a === 'bike' || a === 'run')) return true;
  return p === a;
}

export function PlannerSportIcon({ sport, size = 14, color }) {
  const svgName = plannerSportSvgName(sport);
  const tint = color || plannerSportColor(sport);
  return <SportSVG name={svgName} color={tint} size={size} />;
}

// Helper: render sport icon (img or svg)
export function SportOptIcon({ opt, size = 22, className = '' }) {
  if (opt?.img) return <img src={opt.img} alt={opt.label} style={{ width: size, height: size }} className={className} />;
  if (opt?.svgName) return <SportSVG name={opt.svgName} color={opt.color} size={size} />;
  return null;
}




export function fmtDuration(s) {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function toLocalISO(d) {
  // Defensive: fall back to today if d is null/undefined/Invalid Date so we
  // never POST/PUT a "NaN-NaN-NaN" date that the server rejects with 500.
  const safe = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
  return `${safe.getFullYear()}-${String(safe.getMonth()+1).padStart(2,'0')}-${String(safe.getDate()).padStart(2,'0')}`;
}

// Mini SVG chart for template cards (with ramp + compressed group support)
export function MiniWorkoutChart({ steps, height = 20, width = 120 }) {
  if (!steps?.length) return null;
  const ZONE_COLORS = ['#93c5fd','#86efac','var(--lc-amber-line)','#fb923c','#f87171'];
  const W = width, H = height;
  const FLOOR = 0.12;

  // Build segments — groups → compressed blocks, others → individual
  const segments = [];
  const visited = new Set();
  steps.forEach(s => {
    if (!s.groupId) { segments.push({ kind:'step', step:s }); return; }
    if (visited.has(s.groupId)) return;
    visited.add(s.groupId);
    const group = steps.filter(x => x.groupId === s.groupId);
    const header = group.find(x => x.isGroupHeader);
    const reps = header?.groupRepeat || 1;
    const workDur = header?.durationSeconds || 0;
    const recDur  = group.filter(x => !x.isGroupHeader).reduce((a, g) => a + (g.durationSeconds || 0), 0);
    const workPt  = header?.powerTarget;
    segments.push({ kind:'group', workDur, recDur, reps, totalDur:(workDur+recDur)*reps, workPt });
  });

  const total = segments.reduce((s, seg) =>
    s + (seg.kind==='step' ? (seg.step.durationSeconds || 0) : seg.totalDur), 0);
  if (!total) return null;

  let cx = 0;
  const elems = [];

  segments.forEach((seg, si) => {
    if (seg.kind === 'step') {
      const s = seg.step;
      const w = Math.max(1, (s.durationSeconds / total) * W);
      let fill = STEP_COLORS[s.stepType] || 'var(--lc-slate-400)';
      if (s.powerTarget?.type === 'zone') fill = ZONE_COLORS[Math.min((s.powerTarget.value || 1) - 1, 4)];
      const intensity = s.stepType==='work' ? 1 : s.stepType==='warmup'||s.stepType==='cooldown' ? 0.55 : s.stepType==='recovery' ? 0.28 : 0.12;
      const barH = Math.max(FLOOR, intensity) * H;
      const bw = Math.max(1, w - 0.5);
      const x = cx; cx += w;
      let shape;
      if (s.isRamp && s.stepType === 'warmup') {
        shape = <polygon key={si} points={`${x},${H} ${x+bw},${H-barH} ${x+bw},${H}`} fill={fill} opacity={0.85} />;
      } else if (s.isRamp && s.stepType === 'cooldown') {
        shape = <polygon key={si} points={`${x},${H-barH} ${x},${H} ${x+bw},${H}`} fill={fill} opacity={0.85} />;
      } else {
        shape = <rect key={si} x={x} y={H - barH} width={bw} height={barH} fill={fill} rx={1} opacity={0.85} />;
      }
      elems.push(shape);
    } else {
      // Repeat group — compressed comb (same algorithm as PlanMiniChart)
      const { workDur, recDur, reps, totalDur, workPt } = seg;
      const gw = Math.max(6, totalDur / total * W);
      const sx = cx; cx += gw;
      let workFill = STEP_COLORS.work;
      if (workPt?.type === 'zone') workFill = ZONE_COLORS[Math.min((workPt.value || 1) - 1, 4)];
      const cycleTotalDur = workDur + (recDur || 0);
      const maxCycles = Math.max(1, Math.floor(gw / 2));
      const visCycles = Math.min(reps, maxCycles);
      const cycleW   = gw / visCycles;
      const workFrac = cycleTotalDur > 0 ? workDur / cycleTotalDur : 1;
      const workW    = cycleW * workFrac;
      const recW     = cycleW * (1 - workFrac);
      for (let r = 0; r < visCycles; r++) {
        const x0 = sx + r * cycleW;
        elems.push(<rect key={`${si}w${r}`} x={x0} y={0} width={Math.max(1, workW - 0.5)} height={H} fill={workFill} rx={0} opacity={0.85} />);
        if (recW >= 1 && recDur > 0) {
          const recH = Math.max(FLOOR * H, 0.32 * H);
          elems.push(<rect key={`${si}r${r}`} x={x0 + workW} y={H - recH} width={Math.max(1, recW - 0.5)} height={recH} fill={STEP_COLORS.recovery} rx={0} opacity={0.80} />);
        }
      }
    }
  });

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      {elems}
    </svg>
  );
}

// ─── Duration string parser (h:mm:ss or mm:ss or bare minutes) ──────────────
function parseDurStr(s) {
  if (!s) return 0;
  const t = String(s).trim().toLowerCase();
  if (t.endsWith('h')) return parseFloat(t) * 3600;
  if (t.endsWith('m')) return parseFloat(t) * 60;
  // Bare integer or decimal → minutes (35 = 35min, 1.5 = 1h30m)
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t) * 60;
  const parts = t.split(':').map(Number);
  if (parts.length === 2) {
    const [a, b] = [parts[0] || 0, parts[1] || 0];
    // "1:30" = 1h30m, "35:00" = 35min
    return a >= 10 ? a * 60 + b : a * 3600 + b * 60;
  }
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  return 0;
}
function secsToHMS(s) {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2,'0')}:00` : `${m}:00`;
}

// ─── Main modal ────────────────────────────────────────────────────────────────
const LAP_DOT = {
  warmup: '#fbbf24', work: 'var(--lc-brand-ink-2)', recovery: '#34d399',
  cooldown: '#38bdf8', rest: 'var(--lc-line-slate)',
};
const LAP_LABEL = {
  warmup: 'Warm up', work: 'Work', recovery: 'Recovery',
  cooldown: 'Cool down', rest: 'Rest',
};

/**
 * Left-column summary: totals + intensity numbers for the structured steps.
 * Power-based rows (avg W, IF, kJ→kcal) only make sense for bike; run/swim
 * show distance instead.
 */
/**
 * One control for every choice this sheet asks for: tap, read a list, pick.
 *
 * Sport was a grid of thirteen tiles and category a wrapping row of chips, so
 * the same question — "which one?" — was asked two different ways within an
 * inch of each other, and both grew as wide as the options happened to be. A
 * closed row that names what is chosen keeps the top of the sheet the same
 * height whether there are three categories or thirty.
 */
/**
 * A textarea that is as tall as what is in it.
 *
 * Both note fields opened at two rows and the description clipped whatever
 * did not fit, so a coach writing more than a sentence was doing it through
 * a slot the size of a stamp. The sheet around them already scrolls, so there
 * is nothing to protect by keeping them small: they start at four rows and
 * follow the text from there.
 */
function useAutoGrow(ref, value) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}

export function FieldSelect({ label, value, options, onChange, placeholder = 'Select…' }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  // Close on a tap anywhere else, or on Escape. Without the first, two of
  // these open at once and the second reads as part of the first.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selected = options.find(o => o.key === value);

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1">
      <label className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block">{label}</label>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-[12px] font-semibold text-left min-h-[38px] hover:border-slate-300 transition-colors"
      >
        {selected?.dot && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: selected.dot }} />}
        {selected?.icon}
        <span className="flex-1 truncate" style={{ color: selected ? (selected.color || 'var(--lc-slate-900)') : 'var(--lc-slate-400)' }}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDownIcon className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute z-30 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg py-1"
        >
          {options.map(opt => {
            const active = opt.key === value;
            return (
              <li key={opt.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => { onChange(opt.key); setOpen(false); }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-[12px] font-semibold text-left min-h-[38px] transition-colors ${active ? 'bg-slate-50' : 'hover:bg-slate-50'}`}
                >
                  {opt.dot && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: opt.dot }} />}
                  {opt.icon}
                  <span className="flex-1 truncate" style={{ color: opt.color || 'var(--lc-slate-900)' }}>{opt.label}</span>
                  {active && <CheckIcon className="w-3.5 h-3.5 text-primary flex-shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function WorkoutSummary({ steps, context, sport, estTss }) {
  const { t: tr } = useTranslation('planner');
  const expanded = expandSteps(Array.isArray(steps) ? steps : []);
  if (!expanded.length) return null;
  // The same distance the chart's own header reports. This row used to count
  // only the steps programmed AS a distance, so a run of 5×2 km with jogged
  // warm-up, recoveries and cool-down read "10 km" here and "15.5 km" six
  // pixels away in the preview header — two distances for one session, and
  // neither said which it meant. For bike the resolver still returns 0 on a
  // timed step, so nothing is invented where there is no pace to invent it.
  const distCtx = { ...(context || {}), sport: sport || context?.sport };

  let totalSecs = 0;
  let workSecs = 0;
  let distM = 0;
  let wattSum = 0;
  let wattSecs = 0;
  for (const s of expanded) {
    const dur = Number(s.durationSeconds) || 0;
    totalSecs += dur;
    if (s.stepType === 'work') workSecs += dur;
    distM += resolveStepDistanceMeters(s, distCtx) || 0;
    const w = resolveTargetWatts(s.powerTarget, context);
    if (w > 0) { wattSum += w * dur; wattSecs += dur; }
  }
  const isBike = sport === 'bike' || sport === 'mtbike';
  const avgW = isBike && wattSecs > 0 ? Math.round(wattSum / wattSecs) : null;
  const ftp = context?.lt2Power || context?.ftp || null;
  const intensityFactor = avgW && ftp ? avgW / ftp : null;
  // kJ ≈ kcal for cycling (~25 % mechanical efficiency cancels the 4.184).
  const kcal = avgW ? Math.round((avgW * totalSecs) / 1000) : null;

  const rows = [
    [tr('common:metrics.time'), fmtStepDuration(totalSecs)],
    workSecs > 0 && [tr('modal.workTime'), fmtStepDuration(workSecs)],
    distM > 0 && [tr('common:metrics.distance'), fmtDistance(distM)],
    avgW != null && [tr('modal.avgPower'), `~${avgW} W`],
    estTss != null && [tr('modal.estTss'), String(Math.round(estTss))],
    intensityFactor != null && ['IF', intensityFactor.toFixed(2)],
    kcal != null && [tr('modal.energy'), `~${kcal} kcal`],
  ].filter(Boolean);

  return (
    <div>
      <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block">{tr('modal.summary')}</label>
      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {rows.map(([label, val]) => (
          <div key={label} className="flex items-center justify-between px-3 py-1.5 text-[11px]">
            <span className="text-slate-500">{label}</span>
            <span className="font-semibold text-slate-700 tabular-nums">{val}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Left-column lap-by-lap readout: every expanded step on its own line with
 * the resolved target (watts for bike, pace for run/swim) — the same numbers
 * the watch will get.
 */
export function WorkoutLapList({ steps, context, sport }) {
  const { t: tr } = useTranslation('planner');
  const expanded = expandSteps(Array.isArray(steps) ? steps : []);
  if (!expanded.length) return null;
  const totalSecs = expanded.reduce((a, s) => a + (Number(s.durationSeconds) || 0), 0);
  const isRun = sport === 'run' || sport === 'walk';
  const isSwim = sport === 'swim';

  const targetLabel = (s) => {
    if (!s.powerTarget || s.powerTarget.type === 'open') return '';
    if (isRun) {
      const p = resolveTargetPace(s.powerTarget, context);
      return p > 0 ? `${fmtPace(p, 'run')}${viewerPaceSuffix('run')}` : '';
    }
    if (isSwim) {
      const p = resolveTargetSwimPace(s.powerTarget, context);
      return p > 0 ? `${fmtPace(p, 'swim')}${viewerPaceSuffix('swim')}` : '';
    }
    const w = resolveTargetWatts(s.powerTarget, context);
    return w > 0 ? `~${Math.round(w)} W` : '';
  };

  return (
    <div>
      <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block">
        {tr('common:metrics.laps')} <span className="normal-case font-normal text-slate-300">· {expanded.length} × · {tr('modal.lapsTotal', { duration: fmtStepDuration(totalSecs) })}</span>
      </label>
      {/* No own max-height — the sticky left column scrolls as one piece. */}
      <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
        {expanded.map((s, i) => {
          const isDist = s.durationType === 'distance' && Number(s.distanceMeters) > 0;
          const size = isDist ? fmtDistance(Number(s.distanceMeters)) : fmtStepDuration(Number(s.durationSeconds) || 0);
          const target = targetLabel(s);
          return (
            <div key={i} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] leading-tight">
              <span className="w-5 shrink-0 text-right tabular-nums text-slate-300 font-medium">{i + 1}</span>
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: LAP_DOT[s.stepType] || LAP_DOT.work }} />
              <span className="font-semibold text-slate-700 tabular-nums shrink-0">{size}</span>
              <span className="text-slate-500 truncate">{s.label || (LAP_LABEL[s.stepType] ? tr(`lapLabels.${s.stepType}`) : tr('common:metrics.step'))}</span>
              {target && <span className="ml-auto shrink-0 font-semibold text-slate-700 tabular-nums">{target}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function WorkoutPlanModal({ date, workout, onSave, onDelete, onClose, context = {}, templates = [], onTemplateSaved = null, onAddDayTheme = null, onAddPeriod = null, onLogInjury = null }) {
  const isEdit = Boolean(workout?._id);
  const { t: tr } = useTranslation('planner');
  const { user: authUser } = useAuth() || {};
  // Planning is the moment a free athlete wants the paid plan most: they have
  // just built a session. A refused save used to end in a line of text — and
  // on iOS in nothing at all, since the "see plans" link is web-only — so the
  // one offer that matched what they were doing was never made.
  const { isPremium, premiumResolved, gate: premiumGate, UpgradeModalProps } = usePremium();
  const showPlanUpsell = useCallback((source) => {
    if (premiumGate('Workout Planning', 'pro') === false) {
      trackEvent('plan_upsell_shown', { source });
    }
  }, [premiumGate]);
  // A free athlete creating their own session gets told before they invest in
  // it, not only after Save is refused. Coaches planning for athletes are paid
  // by definition, and edits of a coach's plan stay free (progress updates).
  const planHintVisible = premiumResolved && !isPremium && !isEdit;

  // ── Self-loaded target context ─────────────────────────────────────────
  // Callers like the Dashboard pass only { athleteId } (or nothing), so the
  // builder had no FTP/zones: intensity rows showed bare "LT2"/"Z2" with no
  // watts. When the caller didn't supply thresholds, load the same
  // profile-zones + latest-test context the Planner page builds.
  const [loadedCtx, setLoadedCtx] = useState(null);
  useEffect(() => {
    if (context?.ftp || context?.cyclingZones) return; // caller supplied it
    const athleteId = context?.athleteId || authUser?._id;
    if (!athleteId) return;
    let cancelled = false;
    (async () => {
      try {
        const isSelf = String(athleteId) === String(authUser?._id || '');
        const [testRes, profileRes] = await Promise.all([
          api.get(`/test/list/${athleteId}`).catch(() => ({ data: [] })),
          api.get(isSelf ? '/user/profile' : `/user/athlete/${athleteId}/profile`).catch(() => ({ data: null })),
        ]);
        const tests = Array.isArray(testRes.data) ? testRes.data : [];
        const latestTest = tests
          .filter(t => t.lt2Power || t.ltPower || t.lt2?.power || t.ftp)
          .sort((a, b) => new Date(b.date) - new Date(a.date))[0] || null;
        const pz = profileRes.data?.powerZones || {};
        const cyclingZones = pz.cycling || null;
        const runningZones = pz.running || null;
        const swimmingZones = pz.swimming || null;
        const lt2Power = cyclingZones?.lt2 || cyclingZones?.zone4?.min
          || latestTest?.lt2Power || latestTest?.lt2?.power || null;
        const lt1Power = cyclingZones?.lt1 || cyclingZones?.zone3?.min
          || latestTest?.ltPower || latestTest?.lt1Power || latestTest?.lt1?.power || null;
        if (!cancelled) {
          setLoadedCtx({
            ftp: lt2Power || latestTest?.ftp || 250,
            lt2Power,
            lt1Power,
            lt2Pace: runningZones?.lt2 || runningZones?.zone4?.min || null,
            lt1Pace: runningZones?.lt1 || runningZones?.zone3?.min || null,
            cyclingZones, runningZones, swimmingZones,
          });
        }
      } catch { /* builder falls back to labels only */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context?.athleteId, context?.ftp, context?.cyclingZones, authUser?._id]);

  // Caller-supplied fields win; the loaded thresholds fill the gaps.
  const effContext = loadedCtx ? { ...loadedCtx, ...context } : context;
  const unitSystem = resolveDistanceUnitSystem({ units: getUserUnits(authUser) });
  const workoutDistToStr = useCallback((w) => {
    if (!w?.plannedDistance) return '';
    if (w.sport === 'swim') return String(plannedDistanceMetres(w) || w.plannedDistance);
    const m = plannedDistanceMetres(w);
    return m ? formatDistanceInputFromMetres(m, unitSystem) : '';
  }, [unitSystem]);
  const navigate = useNavigate();
  const { categories } = useCategories();
  const dragControls = useDragControls();
  // 'pick' = sport selector (new workouts only), 'build' = full builder.
  // A workout that arrives with its sport and steps — a template from the
  // library — has nothing to pick; it opens on the builder, laps in place.
  const arrivesBuilt = !isEdit && !!workout?.sport && Array.isArray(workout?.steps) && workout.steps.length > 0;
  const [step, setStep]           = useState(isEdit || arrivesBuilt ? 'build' : 'pick');
  const [sport, setSport]         = useState(workout?.sport || 'bike');
  const [title, setTitle]         = useState(workout?.title || '');
  // The day the plan goes on. Opened from a day it is that day; opened from
  // the library it is today — and either way it can be changed here.
  // An existing plan carries its own day; `date` is that day read through the
  // local clock, which west of Greenwich is the one before.
  const openedDay = workout?._id ? planDateKey(workout.date) : toLocalISO(date);
  const [planDate, setPlanDate]   = useState(openedDay);
  // "" means "that day, no particular hour" — which the calendar feed turns
  // into a midnight block the athlete can drag, rather than an all-day banner
  // that cannot be moved to an hour at all.
  const [planTime, setPlanTime]   = useState(() => workout?.startTime || '');
  const [repeat, setRepeat]       = useState({ every: 0, until: '' });
  const series = usePlanSeries(workout);
  const [applyAll, setApplyAll]   = useState(false);
  const { addNotification } = useNotification();
  useEffect(() => { setPlanDate(openedDay); }, [openedDay]);
  const planDateObj = (() => { const d = new Date(`${planDate}T12:00:00`); return isNaN(d.getTime()) ? date : d; })();
  const [desc, setDesc]           = useState(workout?.description || '');
  // The coach's notes grow to fit what is in them.
  //
  // Two fixed rows with the overflow hidden meant a session written out in
  // full — warm-up, the set, what to feel — was read two lines at a time
  // through a scrollbar the size of a stamp. The panel around this already
  // scrolls, so there is nothing to protect by keeping the box small.
  const descRef = useRef(null);
  // "Plan it" used to sit greyed out with no title and no word as to why.
  // It now stays pressable and points at the field that is missing.
  const titleRef = useRef(null);
  const [titleMissing, setTitleMissing] = useState(false);
  const commentRef = useRef(null);
  useAutoGrow(descRef, desc);
  const [tss, setTss]             = useState(workout?.targetTss || '');
  const [steps, setSteps]         = useState(workout?.steps || []);
  const [category, setCategory]   = useState(workout?.category || '');
  const [saving, setSaving]       = useState(false);
  // Why the last save did not go through. A Free athlete may open a coach's
  // plan (reading is free); saving it is answered by the server with the
  // upgrade code, and the button must not stay on "Saving…" over that.
  const [saveError, setSaveError] = useState(null);
  // Inline "Plan a race" form (opened from the Or-mark-this-day tile).
  const [raceOpen, setRaceOpen]   = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [raceSaving, setRaceSaving] = useState(false);
  const [raceForm, setRaceForm]   = useState({ name: '', sport: 'run', priority: 'A', targetCTL: '' });
  const submitRace = async () => {
    if (!raceForm.name) return;
    setRaceSaving(true);
    try {
      const { createRaceEvent } = await import('../../services/api');
      await createRaceEvent({
        name: raceForm.name.trim(),
        date: toLocalISO(date),
        sport: raceForm.sport,
        priority: raceForm.priority,
        targetCTL: raceForm.targetCTL ? Number(raceForm.targetCTL) : null,
      }, context?.athleteId || undefined);
      setRaceOpen(false);
      onClose();
    } catch { /* ignore */ }
    finally { setRaceSaving(false); }
  };
  const [tab, setTab]             = useState('builder');
  const [presetSport, setPresetSport] = useState(workout?.sport || 'bike');
  // The page hands templates in; one saved here shows up at once, without a reload.
  const [myTemplates, setMyTemplates] = useState(templates);
  useEffect(() => { setMyTemplates(templates); }, [templates]);
  const [tplQuery, setTplQuery] = useState('');
  const [tplCat, setTplCat] = useState('all');
  // "Saved only" hides the built-in catalogue so the coach sees just their own.
  const [tplSavedOnly, setTplSavedOnly] = useState(false);
  const [savedTemplateName, setSavedTemplateName] = useState('');
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const categoryLabel = (id) => tc((categories || []).find((c) => c.id === id)?.label) || (PRESET_CATEGORY_LABELS[id] ? tr(`presetCategories.${id}`) : id);
  // Build workout section: collapsed until user clicks "Build Workout"
  const [showBuilder, setShowBuilder] = useState((isEdit || arrivesBuilt) && (workout?.steps?.length > 0));
  // The builder's composer draft (pre-filled, drawn in the chart before
  // "Build steps" is pressed). Cleared when the builder unmounts.
  const [pendingDraft, setPendingDraft] = useState(null);
  // Planned manual stats (used when no builder steps)
  const [plannedDurStr, setPlannedDurStr] = useState(
    workout?.plannedDuration ? secsToHMS(workout.plannedDuration) : ''
  );
  const [plannedDistStr, setPlannedDistStr] = useState(workoutDistToStr(workout));
  // Coach comment (visible note shown on calendar card)
  const [comment, setComment] = useState(workout?.comment || '');
  // After the declaration it grows, not before: hooks run in order, and a
  // const read above its own line is a ReferenceError at render.
  useAutoGrow(commentRef, comment);
  // Lactate test saved notification
  const [lactateSaved, setLactateSaved] = useState(false);

  // Re-sync form when the parent passes a new workout (e.g. reopen after save).
  useEffect(() => {
    setSport(workout?.sport || 'bike');
    setTitle(workout?.title || '');
    setDesc(workout?.description || '');
    setTss(workout?.targetTss || '');
    setSteps(workout?.steps || []);
    setCategory(workout?.category || '');
    setComment(workout?.comment || '');
    setPlannedDurStr(workout?.plannedDuration ? secsToHMS(workout.plannedDuration) : '');
    setPlannedDistStr(workoutDistToStr(workout));
    const built = !workout?._id && !!workout?.sport && Array.isArray(workout?.steps) && workout.steps.length > 0;
    setShowBuilder(Boolean((workout?._id || built) && (workout?.steps?.length > 0)));
    setStep(workout?._id || built ? 'build' : 'pick');
  }, [workout, workoutDistToStr]);

  const pickSport = (s) => {
    setSport(s);
    setPresetSport(s);
    setStep('build');
  };

  const showSeriesResult = (kind, res) => {
    if (!res) return;
    if (res.refused) addNotification(tr('modal.premiumRequired'), 'error');
    else if (res.failed) addNotification(tr('when.partly', { done: res.done, count: res.done + res.failed }), 'error');
    else addNotification(tr(`when.done_${kind}`, { count: res.done }), 'success');
  };

  const handleSave = async () => {
    if (!title.trim()) return;
    setSaving(true);
    setSaveError(null);
    // What is saved has to be what the screen just showed. The TSS box prints
    // the figure computed from the steps and the duration box printed whatever
    // was stored, while the save took the stored TSS and the computed
    // duration — so a session edited from 3h/120 down to 1:25/102 went back to
    // the calendar as 1:25/120, and the card went on claiming a number the
    // builder had already contradicted.
    // Nothing built yet but a draft on the chart → the draft is what was shown.
    const savedSteps = stepsToSave({ builderOpen: showBuilder, steps, draft: pendingDraft });
    const totals = plannedTotals({
      steps: savedSteps, context: effContext, sport,
      typedTss: tss, typedDurationSecs: parseDurStr(plannedDurStr),
    });
    const dates = repeatDates(planDate, repeat.every, repeat.until);
    const seriesId = workout?.seriesId || (dates.length ? newSeriesId() : undefined);
    let saved;
    try {
      saved = await onSave({
        date: planDate,
        startTime: planTime || null,
        ...(seriesId ? { seriesId } : {}),
        sport,
        title: title.trim(),
        description: desc,
        comment: comment.trim(),
        targetTss:       totals.tss,
        steps:           savedSteps,
        category:        category || null,
        plannedDuration: totals.durationSecs,
        plannedDistance: plannedDistStr
          ? (sport === 'swim'
            ? parseFloat(plannedDistStr)
            : parseDistanceInputToMetres(plannedDistStr, unitSystem))
          : undefined,
        isLactateTest:   sport === 'lactate' || undefined,
      });
    } catch (err) {
      const refused = isPlanRefused(err);
      setSaveError(refused
        ? { text: tr('modal.premiumRequired'), upgrade: true }
        : { text: err?.response?.data?.error || err?.message || tr('modal.saveFailed') });
      setSaving(false);
      // Keep the session they built; the sheet sells (or, on iOS, buys) the
      // plan on top of it, and Save works once they come back.
      if (refused) showPlanUpsell('workout_save');
      return;
    }
    setSaving(false);
    // The session itself is saved; its repetitions follow on their own. The
    // window does not wait for them — a dozen writes would hold it open — so
    // the outcome is a notification.
    if (saved?._id) {
      if (applyAll && series.following.length) {
        applyToFollowing(saved, series.following).then((res) => showSeriesResult('apply', res)).catch(() => {});
      }
      if (dates.length) {
        repeatPlan(saved, dates, seriesId).then((res) => showSeriesResult('repeat', res)).catch(() => {});
      }
    }
    // Show in-app notification for lactate test
    if (sport === 'lactate') {
      setLactateSaved(true);
    } else {
      onClose();
    }
  };

  const loadTemplate = (tpl) => {
    const newSteps = tpl.steps || [];
    setSteps(newSteps);
    if (!title) setTitle(tpl.name);
    // A template carries its description and category; a plan built from it
    // starts with both, unless the coach has already written their own.
    const tplDescription = tpl.description || '';
    const tplCategory = tpl.category || (Array.isArray(tpl.tags) && tpl.tags[0]) || '';
    if (!desc && tplDescription) setDesc(tplDescription);
    // The template's calendar-card comment comes across too, unless the coach
    // has already written one for this plan.
    if (!comment && tpl.comment) setComment(tpl.comment);
    if (!category && tplCategory) setCategory(tplCategory);
    const newSport = tpl.sport || sport || 'bike';
    if (!sport) setSport(newSport);
    if (tpl.targetTss) {
      setTss(String(tpl.targetTss));
    } else if (newSteps.length > 0) {
      const est = computeEstTSS(newSteps, { ...effContext, sport: newSport });
      if (est > 0) setTss(String(est));
    }
    setShowBuilder(true);
    setTab('builder');
  };

  // Auto-compute TSS when steps change
  const stepsDuration = steps.length > 0 ? stepTotalSecs(steps) : 0;
  const estTssFromSteps = steps.length > 0 ? computeEstTSS(steps, { ...effContext, sport }) : null;

  const selectedSportMeta = SPORT_OPTIONS.find(o => o.key === sport);

  return (<>
  {ReactDOM.createPortal(
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      style={{ zIndex: 99998 }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        exit={{ y: '110%', opacity: 0 }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        className="w-full sm:max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        style={{ maxHeight: '92vh' }}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0 }}
        dragElastic={{ top: 0, bottom: 0.35 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 90 || info.velocity.y > 450) onClose?.();
        }}
      >
        {/* ── Drag handle — swipe down to close ─────────────────────────── */}
        <div
          className="flex-shrink-0 pt-3 pb-1 flex justify-center cursor-grab active:cursor-grabbing select-none sm:hidden"
          style={{ touchAction: 'none' }}
          onPointerDown={e => dragControls.start(e)}
        >
          <div className="w-10 h-[5px] rounded-full bg-gray-300" />
        </div>

        {/* ─── Lactate saved notification screen ─── */}
        {lactateSaved ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-5 p-8 text-center">
            <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center">
              <BellIcon className="w-8 h-8 text-red-500" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 mb-1">{tr('modal.lactateScheduled')}</h3>
              <p className="text-sm text-slate-500">
                {date.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}
              </p>
              <p className="text-sm text-slate-500 mt-3 max-w-xs leading-relaxed">
                {tr('modal.lactatePrep')}
              </p>
            </div>
            <div className="flex flex-col gap-2 w-full max-w-xs">
              <div className="flex items-center gap-2 px-3 py-2 bg-red-50 rounded-xl text-xs text-red-700 font-medium">
                <CheckCircleIcon className="w-4 h-4 text-red-400 flex-shrink-0" />
                {tr('modal.lactateSaved')}
              </div>
              <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 rounded-xl text-xs text-amber-700 font-medium">
                <BellIcon className="w-4 h-4 text-amber-400 flex-shrink-0" />
                {tr('modal.lactateReminder')}
              </div>
            </div>
            <button
              onClick={onClose}
              className="mt-2 px-6 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:opacity-90 transition-opacity min-h-[44px] w-full sm:w-auto"
            >
              {tr('common:actions.done')}
            </button>
          </div>
        ) : (<>

        {/* ─── Shared header — also acts as extended swipe-down zone ─── */}
        <div
          className="flex items-center gap-3 px-4 py-3 border-b border-slate-100 shrink-0 sm:touch-auto"
          style={{ touchAction: 'none' }}
          onPointerDown={e => dragControls.start(e)}
        >
          {step === 'build' && !isEdit && (
            <button onClick={() => setStep('pick')} className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-slate-400 hover:bg-gray-200 transition-all flex-shrink-0">
              <ArrowLeftIcon className="w-4 h-4" />
            </button>
          )}
          <div className="flex-1 min-w-0 flex items-center gap-2">
            {step === 'build' && selectedSportMeta && (
              <span className="w-5 h-5 flex-shrink-0">
                <SportOptIcon opt={selectedSportMeta} size={20} />
              </span>
            )}
            <div className="min-w-0">
              {step === 'build' ? (
                <p className="text-[11px] text-slate-400 font-medium">
                  {planDateObj.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}
                  {planTime ? ` · ${formatStartTime({ startTime: planTime })}` : ''}
                </p>
              ) : (
                <p className="text-[11px] text-slate-400 font-medium">
                  {date.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}
                </p>
              )}
              <h2 className="text-[15px] font-bold text-slate-900 leading-tight">
                {step === 'pick' ? tr('modal.addWorkout') : isEdit ? tr('modal.editWorkout') : tr('modal.planSportWorkout', { sport: selectedSportMeta ? tr(`sportOptions.${selectedSportMeta.key}`) : sport })}
              </h2>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-slate-400 hover:bg-gray-200 active:scale-95 transition-all flex-shrink-0">
            <XMarkIcon className="w-4 h-4" />
          </button>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {/* ─── STEP 1: Sport picker ─── */}
          {step === 'pick' && (
            <motion.div
              key="pick"
              initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.18 }}
              className="overflow-y-auto flex-1 p-5 flex flex-col gap-5"
            >
              {/* Sport grid */}
              <div>
                <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest mb-3">{tr('modal.chooseSport')}</p>
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5">
                  {SPORT_OPTIONS.map(opt => (
                    <button
                      key={opt.key}
                      onClick={() => pickSport(opt.key)}
                      className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white active:scale-95 transition-all touch-manipulation min-h-[72px] justify-between"
                      onMouseEnter={e => { e.currentTarget.style.borderColor = opt.color + '60'; e.currentTarget.style.backgroundColor = opt.color + '0d'; }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor = ''; e.currentTarget.style.backgroundColor = ''; }}
                    >
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center"
                        style={{ backgroundColor: opt.color + '18' }}
                      >
                        <SportOptIcon opt={opt} size={22} />
                      </div>
                      <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr(`sportOptions.${opt.key}`)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Or mark this day — day theme / race / multi-day period ── */}
              {/* Metrics is always here — the day's own numbers need no caller
                  wiring — so the row shows whenever the modal does. */}
              {true && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest mb-3">{tr('modal.orMarkDay')}</p>
                  <div className="grid grid-cols-3 gap-2.5">
                    {onAddDayTheme && (
                      <button
                        onClick={() => { onAddDayTheme(toLocalISO(date), null); onClose(); }}
                        className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-indigo-300 hover:bg-indigo-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                      >
                        {/* Target — day theme */}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="2" strokeLinecap="round">
                          <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.4" fill="#6366f1" stroke="none" />
                        </svg>
                        <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('modal.dayTheme')}</span>
                      </button>
                    )}
                    {onAddDayTheme && (
                      <button
                        onClick={() => { onAddDayTheme(toLocalISO(date), 'Recovery'); onClose(); }}
                        className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-teal-300 hover:bg-teal-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                      >
                        {/* Moon — a recovery day. This is a day theme with the
                            title filled in: Recovery is already one of the
                            presets, with its own colour, and reaching it took
                            opening the theme editor and picking it. */}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0d9488" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.8 6.8 0 0 0 11 11Z" />
                        </svg>
                        <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('common:metrics.recovery')}</span>
                      </button>
                    )}
                    <button
                      onClick={() => setRaceOpen(true)}
                      className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-red-300 hover:bg-red-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                    >
                      {/* Checkered flag — race */}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 21V4" /><path d="M5 4c3-1.5 6 1.5 9 0s4 0 5 0v9c-1 0-2.5-1.5-5 0s-6-1.5-9 0" />
                      </svg>
                      <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('common:metrics.race')}</span>
                    </button>
                    <button
                      onClick={() => setMetricsOpen(true)}
                      className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-emerald-300 hover:bg-emerald-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                    >
                      {/* Scale — the day's own numbers */}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v3M7 6h10l3 9a5 5 0 0 1-10 0l3-9M4 21h16" />
                      </svg>
                      <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('modal.metrics')}</span>
                    </button>
                    {onLogInjury && (
                      <button
                        onClick={() => { onLogInjury(toLocalISO(date)); onClose(); }}
                        className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-amber-300 hover:bg-amber-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                      >
                        {/* Plaster — injury or illness */}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)" />
                          <path d="M12 10v4M10 12h4" />
                        </svg>
                        <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('modal.injury')}</span>
                      </button>
                    )}
                    {onAddPeriod && (
                      <button
                        onClick={() => { onAddPeriod(toLocalISO(date)); onClose(); }}
                        className="flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 border-slate-100 bg-white hover:border-sky-300 hover:bg-sky-50/40 active:scale-95 transition-all min-h-[72px] justify-center"
                      >
                        {/* Calendar range — multi-day period */}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0ea5e9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 9h18M8 3v4M16 3v4M8 14h8" />
                        </svg>
                        <span className="text-[11px] font-semibold text-slate-600 leading-tight text-center">{tr('modal.period')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Templates shortcut */}
              {templates.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest mb-3">{tr('library.myTemplates')}</p>
                  <div className="flex flex-col gap-2">
                    {templates.slice(0, 4).map(tpl => {
                      const opt = SPORT_OPTIONS.find(o => o.key === tpl.sport) || SPORT_OPTIONS[SPORT_OPTIONS.length - 1];
                      return (
                        <button
                          key={tpl._id}
                          onClick={() => { setSport(tpl.sport); setPresetSport(tpl.sport); loadTemplate(tpl); setStep('build'); }}
                          className="flex items-center gap-3 p-3 rounded-xl border border-slate-100 bg-white hover:border-primary/40 hover:bg-primary/5 transition-all text-left min-h-[52px]"
                        >
                          <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                            style={{ backgroundColor: opt.color + '18' }}>
                            <SportOptIcon opt={opt} size={18} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-slate-800 truncate">{tpl.name}</p>
                            <p className="text-[11px] text-slate-400">{fmtDuration(stepTotalSecs(tpl.steps))}</p>
                          </div>
                          {tpl.steps?.length > 0 && (
                            <MiniWorkoutChart steps={tpl.steps} width={60} height={14} />
                          )}
                          <ArrowRightIcon className="w-4 h-4 text-slate-300 flex-shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* ─── STEP 2: Builder ─── */}
          {step === 'build' && (
            <motion.div
              key="build"
              initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.18 }}
              className="overflow-y-auto flex-1 flex flex-col"
            >
              {/* ── Big title input ── */}
              <div className="px-5 pt-5 pb-3">
                <input
                  ref={titleRef}
                  type="text" value={title}
                  onChange={e => { setTitle(e.target.value); if (e.target.value.trim()) setTitleMissing(false); }}
                  placeholder={tr('modal.untitled')}
                  aria-invalid={titleMissing || undefined}
                  className={`w-full text-xl font-bold text-slate-900 border-0 border-b-2 pb-2 focus:outline-none bg-transparent placeholder:text-slate-300 transition-colors ${titleMissing ? 'border-red-400 focus:border-red-400' : 'border-slate-100 focus:border-primary'}`}
                  autoFocus={step === 'build'}
                />
                {titleMissing && (
                  <p className="mt-1.5 text-xs font-medium text-red-500" role="alert">{tr('modal.titleMissing')}</p>
                )}
              </div>

              {/* ── Day, hour, repetition ── */}
              <div className="px-5 pb-3">
                <PlanWhenFields
                  date={planDate}
                  onDate={setPlanDate}
                  time={planTime}
                  onTime={setPlanTime}
                  repeat={repeat}
                  onRepeat={setRepeat}
                >
                  <PlanSeriesActions
                    plan={workout}
                    series={series}
                    apply={applyAll}
                    onApplyChange={setApplyAll}
                    onResult={showSeriesResult}
                  />
                </PlanWhenFields>
              </div>

              {/* ── Sport + planned stats row ── */}
              <div className="px-5 py-3 border-b border-slate-100">
                {/* Sport and category, asked the same way — see FieldSelect.
                    The sport was fixed once a workout existed (the same pill,
                    rendered as a plain div instead of a button), so a session
                    planned under the wrong sport had to be deleted and typed in
                    again. Both are editable now, and neither grows the sheet as
                    the option list grows. */}
                <div className="flex items-start gap-2 mb-3">
                  <FieldSelect
                    label={tr('common:people.sport')}
                    value={sport}
                    onChange={(k) => { setSport(k); setPresetSport(k); }}
                    options={SPORT_OPTIONS.map(opt => ({
                      key: opt.key,
                      label: tr(`sportOptions.${opt.key}`),
                      color: opt.color,
                      icon: <SportOptIcon opt={opt} size={14} />,
                    }))}
                  />
                  <FieldSelect
                    label={tr('saveTemplate.category')}
                    value={category || ''}
                    onChange={(k) => setCategory(k)}
                    placeholder={tr('saveTemplate.noCategory')}
                    options={[
                      { key: '', label: tr('saveTemplate.noCategory') },
                      ...categories.map(cat => ({
                        key: cat.id, label: tc(cat.label), color: cat.color, dot: cat.color,
                      })),
                    ]}
                  />
                </div>


                {/* Planned stats table */}
                <div className="grid grid-cols-3 gap-2">
                  {/* Duration — read from the steps while there are steps, the
                      way the TSS box beside it already does. It used to show
                      the stored figure and save the computed one, which is a
                      field that tells you 3:00:00 and writes 1:25:00. */}
                  <div className="bg-slate-50 rounded-xl p-3 min-h-[70px]">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide block mb-1">{tr('common:metrics.duration')}</span>
                    {stepsDuration > 0 ? (
                      <span className="block text-base font-bold text-primary">{secsToHMS(stepsDuration)}</span>
                    ) : (
                    <input
                      type="text"
                      value={plannedDurStr}
                      onChange={e => setPlannedDurStr(e.target.value)}
                      onBlur={() => { const s = parseDurStr(plannedDurStr); if (s > 0) setPlannedDurStr(secsToHMS(s)); else if (!plannedDurStr && stepsDuration > 0) setPlannedDurStr(secsToHMS(stepsDuration)); }}
                      onFocus={() => { if (!plannedDurStr && stepsDuration > 0) setPlannedDurStr(secsToHMS(stepsDuration)); }}
                      placeholder={stepsDuration > 0 ? secsToHMS(stepsDuration) : tr('modal.durationPlaceholder')}
                      className="w-full text-base font-bold text-slate-800 bg-transparent border-0 focus:outline-none placeholder:text-slate-400 placeholder:font-normal"
                    />
                    )}
                    <span className="text-[10px] text-slate-400">
                      {stepsDuration > 0 ? tr('modal.fromSteps') : tr('modal.durationFormat')}
                    </span>
                  </div>

                  {/* Distance */}
                  <div className="bg-slate-50 rounded-xl p-3 min-h-[70px]">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide block mb-1">{tr('common:metrics.distance')}</span>
                    <div className="flex items-baseline gap-1">
                      <input
                        type="text" value={plannedDistStr} onChange={e => setPlannedDistStr(e.target.value)}
                        placeholder="--"
                        className="w-full text-base font-bold text-slate-800 bg-transparent border-0 focus:outline-none placeholder:text-slate-300 placeholder:font-normal"
                      />
                    </div>
                    <span className="text-[10px] text-slate-400">{distanceInputUnitLabel(unitSystem, sport === 'swim')}</span>
                  </div>

                  {/* TSS */}
                  <div className="bg-slate-50 rounded-xl p-3 min-h-[70px]">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide block mb-1">TSS</span>
                    {estTssFromSteps ? (
                      <span className="text-base font-bold text-primary">{Math.round(estTssFromSteps)}</span>
                    ) : (
                      <input
                        type="number" value={tss} onChange={e => setTss(e.target.value)}
                        placeholder="--"
                        className="w-full text-base font-bold text-slate-800 bg-transparent border-0 focus:outline-none placeholder:text-slate-300 placeholder:font-normal"
                      />
                    )}
                    <span className="text-[10px] text-slate-400">TSS</span>
                  </div>
                </div>
              </div>

              {/* ── Build Workout section — 2-col on lg+ ── */}
              <div className="px-5 py-4 flex-1 flex flex-col lg:flex-row gap-4 lg:gap-6">

                {/* On lg+: comment/desc/summary/laps go in the left column,
                    builder in the right. Sticky with its own scrollbar so the
                    summary stays put while the (much taller) builder scrolls. */}
                <div className="lg:w-72 xl:w-80 shrink-0 flex flex-col gap-3 order-2 lg:order-1 lg:sticky lg:top-2 lg:self-start lg:max-h-[calc(100vh-16rem)] lg:overflow-y-auto lg:pr-1">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block">
                      {tr('common:people.comment')} <span className="normal-case font-normal text-slate-300">{tr('modal.commentHint')}</span>
                    </label>
                    <textarea
                      ref={commentRef} rows={4} value={comment} onChange={e => setComment(e.target.value)}
                      placeholder={tr('modal.commentPlaceholder')}
                      className="w-full text-sm leading-relaxed border border-slate-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none overflow-hidden"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block">{tr('modal.descriptionLabel')}</label>
                    <textarea ref={descRef} rows={4} value={desc} onChange={e => setDesc(e.target.value)}
                      placeholder={tr('modal.descriptionPlaceholder')}
                      className="w-full text-sm leading-relaxed border border-slate-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none overflow-hidden"
                    />
                  </div>

                  {/* Totals + lap-by-lap readout of the structured steps (watch numbers) */}
                  <WorkoutSummary steps={steps} context={{ ...effContext, sport }} sport={sport} estTss={estTssFromSteps} />
                  <WorkoutLapList steps={steps} context={{ ...effContext, sport }} sport={sport} />
                </div>

                <div className="flex-1 min-w-0 flex flex-col gap-4 order-1 lg:order-2">
                {!showBuilder ? (
                  /* Collapsed. This was a full-width dashed panel six lines
                     tall, which on a phone pushed the comment and the Update
                     button below the fold — a lot of room to advertise
                     something most planned sessions never use. A session that
                     was never built does not need the offer shouted at it. */
                  <button
                    onClick={() => setShowBuilder(true)}
                    className="self-start flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-slate-500 text-[12px] font-semibold hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-all min-h-[38px]"
                  >
                    <svg className="w-4 h-4 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                      <rect x="2" y="16" width="4" height="6" rx="1" />
                      <rect x="7" y="11" width="4" height="11" rx="1" />
                      <rect x="12" y="7" width="4" height="15" rx="1" />
                      <rect x="17" y="3" width="4" height="19" rx="1" />
                    </svg>
                    {tr('modal.buildWorkout')}
                  </button>
                ) : (
                  /* Expanded: tabs + builder/templates */
                  <div className="flex flex-col gap-3">
                    {/* Tab bar */}
                    <div className="flex items-center justify-between">
                      <div className="flex gap-1">
                        {[
                          { k: 'builder',   label: tr('modal.tabBuilder'),   Icon: WrenchScrewdriverIcon },
                          { k: 'templates', label: tr('modal.tabTemplates'),  Icon: RectangleStackIcon },
                        ].map(({ k, label, Icon }) => (
                          <button key={k} onClick={() => setTab(k)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors touch-manipulation min-h-[36px] ${tab === k ? 'bg-primary text-white' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'}`}>
                            <Icon className="w-3.5 h-3.5" />
                            {label}
                          </button>
                        ))}
                      </div>
                      {/* Collapse button */}
                      <button
                        onClick={() => { setShowBuilder(false); setSteps([]); }}
                        className="text-xs text-slate-400 hover:text-red-400 transition-colors px-3 py-1.5 rounded-lg hover:bg-red-50 touch-manipulation"
                      >
                        {tr('modal.removeStructure')}
                      </button>
                    </div>

                    {tab === 'builder' && (
                      <WorkoutBuilder initialSteps={steps} context={effContext} sport={sport} onChange={setSteps} onDraftChange={setPendingDraft} />
                    )}

                    {tab === 'templates' && (
                      <div className="flex flex-col gap-4">
                        {/* Sport switcher */}
                        <div className="flex gap-1.5 p-1 bg-slate-100 rounded-xl">
                          {['bike','run','swim'].map(s => {
                            const lbl = { bike: tr('sports.bike'), run: tr('sports.run'), swim: tr('sports.swim') };
                            const clr = { bike: 'var(--lc-brand-ink-2)', run: '#f97316', swim: '#38bdf8' };
                            const isActive = presetSport === s;
                            return (
                              <button key={s} onClick={() => setPresetSport(s)}
                                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${isActive ? 'bg-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                style={isActive ? { color: clr[s] } : {}}>
                                <img src={SPORT_ICONS[s]} alt={s} className="w-3.5 h-3.5" />
                                {lbl[s]}
                              </button>
                            );
                          })}
                        </div>

                        {/* Find one: by name, and by what kind of session it is */}
                        {(() => {
                          const q = tplQuery.trim().toLowerCase();
                          const tplCategory = (t) => (Array.isArray(t.tags) && t.tags[0]) || null;
                          const mine = myTemplates.filter((t) => t.sport === presetSport && !t.isDefault);
                          const presets = PRESET_CATALOG.filter((p) => p.sport === presetSport);
                          const cats = [...new Set([...presets.map((p) => p.cat), ...mine.map(tplCategory)].filter(Boolean))];
                          const matches = (name, desc, cat) => (tplCat === 'all' || cat === tplCat)
                            && (!q || `${name} ${desc || ''} ${categoryLabel(cat || '')}`.toLowerCase().includes(q));
                          const mineShown = mine.filter((t) => matches(t.name, t.description, tplCategory(t)));
                          const presetsShown = tplSavedOnly ? [] : presets.filter((p) => matches(p.name, p.desc, p.cat));
                          return (
                            <>
                              <div className="flex flex-col gap-2">
                                <div className="relative">
                                  <MagnifyingGlassIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                  <input
                                    type="search"
                                    value={tplQuery}
                                    onChange={(e) => setTplQuery(e.target.value)}
                                    placeholder={tr('modal.searchWorkouts')}
                                    className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                                  />
                                </div>
                                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 select-none cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={tplSavedOnly}
                                    onChange={(e) => setTplSavedOnly(e.target.checked)}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-primary focus:ring-primary/30"
                                  />
                                  {tr('library.savedOnly')}
                                </label>
                                {cats.length > 1 && (
                                  <div className="flex gap-1.5 overflow-x-auto pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
                                    {[{ id: 'all', label: tr('modal.all') }, ...cats.map((c) => ({ id: c, label: categoryLabel(c) }))].map((c) => (
                                      <button key={c.id} type="button" onClick={() => setTplCat(c.id)}
                                        className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${tplCat === c.id ? 'bg-primary text-white border-primary' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}>
                                        {c.label}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Saved templates first — they are the coach's own */}
                              {mineShown.length > 0 && (
                                <div>
                                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-2">{tr('library.myTemplates')}</p>
                                  <div className="grid grid-cols-2 gap-2">
                                    {mineShown.map((tpl) => (
                                      <button key={tpl._id} onClick={() => { setSport(tpl.sport); loadTemplate(tpl); }}
                                        className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-white hover:bg-primary/5 hover:border-primary/40 transition-all text-left group"
                                        style={{ borderLeftColor: 'var(--lc-brand-ink-2)', borderLeftWidth: 3 }}>
                                        <div className="flex-1 min-w-0">
                                          <p className="text-xs font-semibold text-slate-800 leading-tight truncate">{tpl.name}</p>
                                          <p className="text-[10px] text-slate-400 mt-0.5">
                                            {fmtDuration(stepTotalSecs(tpl.steps))}
                                            {tplCategory(tpl) ? ` · ${categoryLabel(tplCategory(tpl))}` : ''}
                                          </p>
                                          {tpl.steps?.length > 0 && <div className="mt-1.5"><MiniWorkoutChart steps={tpl.steps} width={100} height={16} /></div>}
                                        </div>
                                        <ArrowRightIcon className="w-3 h-3 text-slate-300 group-hover:text-slate-600 shrink-0 mt-0.5 transition-colors" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {tplSavedOnly && mineShown.length === 0 && (
                                <p className="text-xs text-slate-400 py-4 text-center">
                                  {presetSport === 'run' ? tr('modal.noSavedRun') : presetSport === 'swim' ? tr('modal.noSavedSwim') : tr('modal.noSavedBike')}
                                </p>
                              )}

                              {/* Built-in presets */}
                              {!tplSavedOnly && (
                              <div>
                                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-2">{tr('modal.builtInWorkouts')}</p>
                                {presetsShown.length === 0 && mineShown.length === 0 ? (
                                  <p className="text-xs text-slate-400 py-4 text-center">{tr('modal.nothingMatches')}</p>
                                ) : null}
                                <div className="grid grid-cols-2 gap-2">
                                  {presetsShown.map(preset => {
                                    const pSteps = buildPresetSteps(preset.key);
                                    return (
                                      <button key={preset.key}
                                        onClick={() => { setSport(preset.sport); loadTemplate({ name: preset.name, sport: preset.sport, steps: pSteps }); }}
                                        className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-all text-left group"
                                        style={{ borderLeftColor: preset.color, borderLeftWidth: 3 }}>
                                        <div className="flex-1 min-w-0">
                                          <p className="text-xs font-semibold text-slate-800 leading-tight">{preset.name}</p>
                                          <p className="text-[10px] text-slate-400 mt-0.5">{preset.desc} · {categoryLabel(preset.cat)}</p>
                                          <div className="mt-1.5"><MiniWorkoutChart steps={pSteps} width={100} height={16} /></div>
                                        </div>
                                        <ArrowRightIcon className="w-3 h-3 text-slate-300 group-hover:text-slate-600 shrink-0 mt-0.5 transition-colors" />
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}
                </div>{/* end flex-1 builder column */}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ─── Footer (only in build step) ─── */}
        {step === 'build' && (
          <div className="shrink-0 bg-white border-t border-slate-100">
            {/* Secondary tools — scroll horizontally so nothing overlaps */}
            {(isEdit || steps.length > 0) && (
              <div
                className="flex gap-2 px-4 py-2 overflow-x-auto border-b border-slate-50"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {isEdit && (
                  <button
                    type="button"
                    onClick={() => onDelete(workout)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 text-red-500 text-sm whitespace-nowrap shrink-0"
                  >
                    <TrashIcon className="w-4 h-4" />
                    {tr('common:actions.delete')}
                  </button>
                )}
                {steps.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSaveTemplateOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm whitespace-nowrap shrink-0"
                  >
                    <BookmarkIcon className="w-4 h-4" />
                    {savedTemplateName ? tr('modal.savedTemplate', { name: savedTemplateName }) : tr('saveTemplate.save')}
                  </button>
                )}
                {saveTemplateOpen && (
                  <SaveTemplateDialog
                    initialName={title}
                    initialCategory={category || ''}
                    initialDescription={desc}
                    initialComment={comment}
                    categories={categories || []}
                    saving={savingTemplate}
                    onClose={() => setSaveTemplateOpen(false)}
                    onSave={async ({ name, category: tplCategory, description, comment: tplComment }) => {
                      setSavingTemplate(true);
                      try {
                        const saved = await createWorkoutTemplate({ name, sport, steps, description, comment: tplComment, tags: tplCategory ? [tplCategory] : [] });
                        if (saved?._id) setMyTemplates((prev) => [saved, ...prev.filter((t) => t._id !== saved._id)]);
                        onTemplateSaved?.(saved);
                        setSavedTemplateName(name);
                        setTimeout(() => setSavedTemplateName(''), 3500);
                        setSaveTemplateOpen(false);
                      } catch (_) {
                        window.alert(tr('modal.templateSaveFailed'));
                      } finally {
                        setSavingTemplate(false);
                      }
                    }}
                  />
                )}
                {isEdit && steps.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await exportPlannedWorkout(workout._id, {
                            format: 'zwo',
                            athleteId: context?.athleteId,
                            suggestedName: (title || 'workout').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 50),
                          });
                        } catch (err) {
                          alert(tr('modal.exportFailed', { error: err?.response?.data?.error || err?.message || tr('modal.unknown') }));
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm whitespace-nowrap shrink-0"
                      title={tr('modal.downloadZwo')}
                    >
                      .zwo
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await exportPlannedWorkout(workout._id, {
                            format: 'tcx',
                            athleteId: context?.athleteId,
                            suggestedName: (title || 'workout').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 50),
                          });
                        } catch (err) {
                          alert(tr('modal.exportFailed', { error: err?.response?.data?.error || err?.message || tr('modal.unknown') }));
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm whitespace-nowrap shrink-0"
                      title={tr('modal.downloadTcx')}
                    >
                      .tcx
                    </button>
                  </>
                )}
              </div>
            )}

            {saveError && (
              <p className="mx-4 mb-1 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800" role="alert">
                {saveError.text}
                {saveError.upgrade && (
                  <button
                    type="button"
                    onClick={() => showPlanUpsell('workout_save_link')}
                    className="ml-1.5 font-semibold text-primary underline underline-offset-2"
                  >
                    {tr('modal.seePlans')}
                  </button>
                )}
              </p>
            )}
            {planHintVisible && !saveError && (
              <p className="mx-4 mb-1 rounded-lg bg-primary/5 border border-primary/15 px-3 py-2 text-xs text-slate-600">
                {tr('modal.planIsPro')}
                <button
                  type="button"
                  onClick={() => showPlanUpsell('workout_hint')}
                  className="ml-1.5 font-semibold text-primary underline underline-offset-2"
                >
                  {tr('modal.seePlans')}
                </button>
              </p>
            )}
            {/* Primary actions */}
            <div className="flex items-center gap-2 px-4 py-3" style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
              {isEdit && steps.length > 0 && sport !== 'lactate' && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      if (title.trim()) {
                        setSaving(true);
                        await onSave({
                          _id: workout._id, date: planDate, startTime: planTime || null,
                          sport, title: title.trim(),
                          description: desc, targetTss: Number(tss) || 0,
                          steps, category: category || null,
                          plannedDuration: 0, plannedDistance: 0,
                          comment,
                        });
                      }
                    } catch (_) { /* fall through */ }
                    finally { setSaving(false); }
                    const qs = context?.athleteId ? `?athleteId=${context.athleteId}` : '';
                    onClose && onClose();
                    navigate(`/workout-execution/${workout._id}${qs}`);
                  }}
                  disabled={saving}
                  className="flex items-center justify-center gap-1.5 flex-1 min-w-0 px-4 py-3 rounded-xl bg-sky-500 text-white text-sm font-semibold disabled:opacity-40 min-h-[48px]"
                >
                  <PlayIcon className="w-4 h-4 shrink-0" />
                  {tr('common:actions.start')}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-w-0 px-4 py-3 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold min-h-[48px]"
              >
                {tr('common:actions.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!title.trim()) { setTitleMissing(true); titleRef.current?.focus(); return; }
                  handleSave();
                }}
                disabled={saving}
                className={`flex-[1.2] min-w-0 px-4 py-3 rounded-xl text-white text-sm font-semibold disabled:opacity-40 min-h-[48px] ${sport === 'lactate' ? 'bg-red-500' : 'bg-primary'}`}
              >
                {saving ? tr('common:actions.saving') : isEdit ? tr('common:actions.update') : sport === 'lactate' ? tr('modal.planTest') : tr('modal.planIt')}
              </button>
            </div>
          </div>
        )}
        </>)}
      </motion.div>

      {/* Inline daily metrics — the same card the dashboard uses, for this day */}
      {metricsOpen && (
        <div
          className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setMetricsOpen(false); }}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl"
            style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900">{toLocalISO(date)}</h3>
              <button onClick={() => setMetricsOpen(false)} className="text-sm font-semibold text-slate-400">{tr('common:actions.done')}</button>
            </div>
            <DailyMetricsCard date={toLocalISO(date)} athleteId={context?.athleteId || null} compact />
          </div>
        </div>
      )}

      {/* Inline "Plan a race" form */}
      {raceOpen && (
        <div
          className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setRaceOpen(false); }}
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl" style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900">{tr('modal.planRace')}</h3>
              <button onClick={() => setRaceOpen(false)} className="text-sm font-semibold text-slate-400">{tr('common:actions.cancel')}</button>
            </div>
            <div className="flex flex-col gap-3">
              <input autoFocus placeholder={tr('modal.raceName')} value={raceForm.name}
                onChange={e => setRaceForm(f => ({ ...f, name: e.target.value }))}
                className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 outline-none focus:border-primary/40" />
              <div className="flex gap-3">
                <select value={raceForm.sport} onChange={e => setRaceForm(f => ({ ...f, sport: e.target.value }))}
                  className="flex-1 text-sm px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 outline-none">
                  {['run', 'bike', 'swim', 'triathlon', 'hyrox', 'other'].map(s => <option key={s} value={s}>{tr(`raceSports.${s}`)}</option>)}
                </select>
                <select value={raceForm.priority} onChange={e => setRaceForm(f => ({ ...f, priority: e.target.value }))}
                  className="flex-1 text-sm px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 outline-none">
                  <option value="A">{tr('modal.priorityA')}</option>
                  <option value="B">{tr('modal.priorityB')}</option>
                  <option value="C">{tr('modal.priorityC')}</option>
                </select>
              </div>
              <input type="number" placeholder={tr('modal.targetCtl')} value={raceForm.targetCTL}
                onChange={e => setRaceForm(f => ({ ...f, targetCTL: e.target.value }))}
                className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 outline-none focus:border-primary/40" />
              <button onClick={submitRace} disabled={raceSaving || !raceForm.name}
                className="w-full py-3 rounded-xl bg-primary text-white text-sm font-semibold disabled:opacity-50">
                {raceSaving ? tr('common:actions.saving') : tr('modal.addRace')}
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>,
    document.body
  )}
  {/* Outside the planner's portal and any AnimatePresence a caller wraps
      this in — a portal there is silently dropped. */}
  <UpgradeModal {...UpgradeModalProps} />
  </>);
}
