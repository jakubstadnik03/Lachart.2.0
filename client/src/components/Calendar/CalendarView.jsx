import React, { useMemo, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import MoveCostDialog, { shouldConfirm } from './MoveCostDialog';
import { assessMoveCost } from '../../utils/moveCost';
import { resolveSportKey } from '../../utils/sportKey';
import ReactDOM from 'react-dom';
import TrainingFormComponent from '../TrainingForm';
import SessionProgressChart from '../training/SessionProgressChart';
import CompareSessionsMenu from '../training/CompareSessionsMenu';
import { comparedSessionStub } from '../../utils/comparedSessionStub';
import TimeInZonesBar from '../training/TimeInZonesBar';
import { PeakValuesPanel, SPEED_CEILING_MPS } from '../training/PeakValuesChart';
import WorkoutStepsCompliance from '../training/WorkoutStepsCompliance';
import ActivityPeaksTab from '../training/ActivityPeaksTab';
import SessionVsTestPanel from '../training/SessionVsTestPanel';
import RunSplitsTable from '../training/RunSplitsTable';
import { buildRunSplits } from '../../utils/runKmSplits';
import ActivityShareSheet from '../sharing/ActivityShareSheet';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  BoltIcon,
  FireIcon,
  PlayIcon,
  CheckCircleIcon,
  XMarkIcon,
  TrashIcon,
  PencilIcon,
  ArrowTopRightOnSquareIcon,
  BeakerIcon,
  HeartIcon,
  FlagIcon,
  MoonIcon,
  BookmarkIcon,
} from '@heroicons/react/24/outline';
import SportIcon, { SportGlyph } from '../shared/SportIcon';
import HoverCard from '../shared/HoverCard';
import { DurationPickerField, DurationPickerSheet } from '../shared/DurationWheelPicker.jsx';
import { zoneContextFromProfile } from '../../utils/zoneContext';
import api, { getSimilarActivities, getRaceEvents, getUsedActivityTitles, fetchWeeklyReviews, saveWeeklyReview , updateAthleteTraining } from '../../services/api';
import {
  formatDistance,
  formatDistanceFieldDisplay,
  formatDistanceForUser,
  formatDistanceInputFromMetres,
  formatElevation,
  distanceInputPlaceholder,
  distanceInputUnitLabel,
  formatPaceFromDistanceAndDuration,
  formatPaceFromSpeedMps,
  formatPaceMMSS,
  formatPaceSeconds,
  formatSpeed,
  parseDistanceInputToMetres,
  paceSecondsFromDistanceAndDuration,
  paceSecondsFromSpeedMps,
  paceSecondsToDisplaySeconds,
  paceUnitShort,
} from '../../utils/unitsConverter';
import { resolveAvgPace, avgSpeedFrom } from '../../utils/activityAvgPace';
import { distinctiveTitleTokens, isGenericTitle } from '../../utils/compareSimilarity';
import { buildStructureTitle } from '../../utils/workoutStructureTitle';
import { titleSuggestions } from '../../utils/titleSuggestions';
import { dayUnderHeader, listDays, listStartFor, monthKey } from '../../utils/mobileCalendarList';
import { lapsToTemplateSteps, suggestDifficulty, templateSportOf, TEMPLATE_DIFFICULTIES } from '../../utils/lapsToTemplateSteps';
import SaveTemplateDialog from '../WorkoutPlanner/SaveTemplateDialog';
import { createWorkoutTemplate } from '../../services/workoutPlannerApi';
import { plannedWorkoutDurationSecs } from '../../utils/planCompliance';
import { formatStartTime } from '../../utils/planTime';
import { weeklyDates } from '../../utils/planRepeat';
import { activityCompletedStats, fmtPlanDuration, userUnitSystem } from '../../utils/activityStatsLine';
import WeekSummaryCell, { SPORT_COLORS_CELL } from '../training/WeekSummaryCell';
import { axisLabelValues, paceAxisBounds, powerAxisBounds } from '../../utils/lapChartScale';
import { PlanMiniChart, activityProfileBars, activityLactateMarks, ActivityMiniChart, CardProfileBand, LACTATE_INK, MAX_LACTATE_BADGES } from '../training/WorkoutProfile';
import { classifyLaps } from '../../utils/lapClassify';
import {
  buildActivityMatcher,
  getActivityAppId,
  metricsPatchFromDetail,
  patchCalendarCache,
  resolveActivityCaloriesKcal,
  resolveActivitySaveKind,
} from '../../utils/activityEventPatches';
import { sanitizeDecimalInput, parseLactateValue } from '../../utils/lactateInput';
import { summarizeTrace } from '../../utils/traceSummary';
import { fetchWellness } from '../../services/wellnessData';
import { baseline, dayRecoveryStatus } from '../../utils/recovery';
import WellnessDetailSheet from '../shared/WellnessDetailSheet';
import DailyMetricsCard from '../training/DailyMetricsCard';
import { localCalendarDateKey } from '../../utils/calendarDateKeys';
import { useAuth } from '../../context/AuthProvider';
import ZonesNudgeSheet, { zonesNudgeDismissedThisSession } from '../training/ZonesNudgeSheet';
import { ATHLETE_PROFILE_UPDATED_EVENT, profileNeedsTrainingZones, zonesProfileFor } from '../../utils/trainingZonesSetup';
import { useCategories, hexToRgba } from '../../context/CategoryContext';
import { activityAccentColor } from '../../utils/activityAccentColor';
import { DAY_THEME_PRESETS, dayThemePresetColor, PERIOD_TYPES, periodColor, buildPeriodsByDate } from '../../utils/calendarThemes';
import { computePowerTss, computeHrTss, canToggleTss, resolveActivityTss, getAvailableTssModes, getActivityTssDisplayMode, cycleTssMode, tssModeLabel, tssToggleDisabledReason } from '../../utils/computeTss';
import { compareActivitiesChronologically, buildChronologicalDayItems, sortPlannedWorkoutsForDay, reorderPlannedWorkoutIds, pairPlannedWithActivities, planSportMatchesActivity, plannedForActivity, isActivityClaimed, dedupeCalendarActivities, looksLikeSameSession } from '../../utils/calendarDayOrdering';
import { stravaHalfCadenceToSpm, cadenceDisplayUnit } from '../../utils/cadenceDisplay';
import { lapDetailStats } from '../../utils/lapDetailStats';
import { completedSecs } from '../../utils/completedSessionStats';
import { notifyTssDisplayModeChanged, clearFormFitnessCache } from '../../utils/uiPrefs';
import { motion, AnimatePresence } from 'framer-motion';
import TrainingComments from '../TrainingComments';
import ActivityWeather from '../training/ActivityWeather';
import { MapContainer, TileLayer, Polyline, CircleMarker, Tooltip as LeafletTooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import TrainingChart from '../FitAnalysis/TrainingChart';
import RaceDetailModal from './RaceDetailModal';
import i18n, { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import { getLocale, weekdayNames, monthNames } from '../../i18n/format';
import tc from '../../i18n/content';

// Swim stroke rate tops out well under 100/min; higher readings are glitches.
const SWIM_CADENCE_CEILING = 100;

function MapInvalidator() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => {
      try { map.invalidateSize(); } catch (_) { /* map already destroyed */ }
    }, 100);
    return () => clearTimeout(t);
  }, [map]);
  return null;
}

/** Auto-fits the Leaflet map viewport to show every GPS point. */
function FitBoundsToRoute({ positions }) {
  const map = useMap();
  useEffect(() => {
    if (!positions || positions.length < 2) return;
    try {
      map.fitBounds(positions, { padding: [16, 16], maxZoom: 15 });
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);  // run once on mount — positions don't change after load
  return null;
}

// ─── Planned workout helpers ──────────────────────────────────────────────────
const SPORT_PLAN_COLORS = { bike: 'var(--lc-brand-ink-2)', run: '#f97316', swim: '#38bdf8' };

/**
 * Lap time in seconds, excluding stopped time.
 * Devices record both a moving/timer clock and a wall clock per lap —
 * FIT: totalTimerTime vs totalElapsedTime, Strava: moving_time vs
 * elapsed_time. We always prefer the moving one so a coffee stop or an
 * auto-paused Garmin doesn't stretch the lap. Falls back to the wall clock
 * when the source has no timer field at all.
 */
function lapMovingSecs(lap) {
  if (!lap) return 0;
  const pick = (...keys) => {
    for (const k of keys) {
      const n = Number(lap[k]);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
  };
  return pick('moving_time', 'movingTime', 'totalMovingTime', 'totalTimerTime', 'total_timer_time')
      || pick('elapsed_time', 'elapsedTime', 'totalElapsedTime', 'total_elapsed_time', 'duration');
}

/** Lap clock: h:mm:ss once past an hour, m:ss below it. */
function fmtLapClock(secs) {
  const total = Math.round(Number(secs) || 0);
  if (total <= 0) return '—';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Longhand borders only — avoids React warning when mixing border + borderLeft*. */
function outlineBorder({ color, leftColor, leftWidth = 2, width = 1, style = 'solid' }) {
  const lc = leftColor ?? color;
  return {
    borderTopWidth: width,
    borderRightWidth: width,
    borderBottomWidth: width,
    borderLeftWidth: leftWidth,
    borderTopStyle: style,
    borderRightStyle: style,
    borderBottomStyle: style,
    borderLeftStyle: 'solid',
    borderTopColor: color,
    borderRightColor: color,
    borderBottomColor: color,
    borderLeftColor: lc,
  };
}

/** Split distance into table { val, unit } for planned/completed rows. */
function distDisplayParts(meters, unitSystem) {
  if (!meters || meters <= 0) return { val: null, unit: '' };
  const { value, unit } = formatDistance(meters, unitSystem);
  let val;
  if (unit === 'mi') val = value >= 10 ? value.toFixed(1) : value.toFixed(2);
  else if (unit === 'km') val = value % 1 === 0 ? String(value) : value.toFixed(1);
  else val = String(Math.round(value));
  return { val, unit };
}

function plannedWorkoutPreviewStats(pw, sportKey) {
  if (!pw) return null;
  const dur = plannedWorkoutDurationSecs(pw);
  const distM = (() => {
    const n = Number(pw.plannedDistance || 0);
    return n > 0 && n < 100 ? n * 1000 : n;
  })();
  const sp = String(sportKey || pw.sport || '').toLowerCase();
  const distStr = distM > 0
    ? (sp.includes('swim') || distM < 1000 ? `${Math.round(distM)} m` : `${(distM / 1000).toFixed(1)} km`)
    : null;
  const parts = [formatStartTime(pw) || null, dur > 0 ? fmtPlanDuration(dur) : null, distStr, Number(pw.targetTss) > 0 ? `${Math.round(Number(pw.targetTss))} TSS` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}


// Coerce any input to a *valid* Date. A bad activity/plan date (null, '',
// malformed string) otherwise yields an Invalid Date whose .toISOString()
// throws "RangeError: Invalid time value" and takes down the whole calendar.
function safeDate(date, fallback = new Date()) {
  const d = new Date(date);
  return isNaN(d.getTime()) ? new Date(fallback) : d;
}

function startOfWeek(date) {
  const d = safeDate(date);
  const day = (d.getDay() + 6) % 7; // Monday=0
  d.setDate(d.getDate() - day);
  d.setHours(0,0,0,0);
  return d;
}

function startOfMonth(date) {
  const d = safeDate(date);
  d.setDate(1);
  d.setHours(0,0,0,0);
  return d;
}

function endOfMonth(date) {
  const d = safeDate(date);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

function addDays(date, n) { const d = safeDate(date); d.setDate(d.getDate()+n); return d; }
function addMonths(date, n) {
  const d = safeDate(date);
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function isSameDay(a,b){ return a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate(); }

/** Month grid with only the weeks that contain days from `anchorDate`'s month (4–6 rows, never a trailing all-grey week). */
function getCompactMonthDays(anchorDate) {
  const monthEnd = endOfMonth(anchorDate);
  let weekStart = startOfWeek(startOfMonth(anchorDate));
  const result = [];
  while (true) {
    for (let i = 0; i < 7; i++) result.push(addDays(weekStart, i));
    if (addDays(weekStart, 6) >= monthEnd) break;
    weekStart = addDays(weekStart, 7);
  }
  return result;
}

// Helper function to get local date string (YYYY-MM-DD) without timezone issues
function getLocalDateString(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// SportIcon and RunnerSvg are imported from shared/SportIcon

// ─── Sport color helper ───────────────────────────────────────────────────────
function sportColor(sport) {
  const s = String(sport || '').toLowerCase();
  if (s.includes('run')) return '#f97316';
  if (s.includes('ride') || s.includes('cycl') || s.includes('bike')) return '#3b82f6';
  if (s.includes('swim')) return '#06b6d4';
  if (s.includes('elliptical') || s.includes('cross-trainer') || s.includes('crosstrainer')) return '#a855f7';
  return '#8b5cf6';
}

// ─── Compliance helpers ────────────────────────────────────────────────────────
function getCompliance(plannedSecs, actualSecs) {
  if (!plannedSecs || !actualSecs) return null;
  const r = actualSecs / plannedSecs;
  // Green from 0.85 so it matches the compliance gauge's green band (~86%+):
  // when the marker is green, the rows and calendar read green too.
  if (r >= 0.85) return { color: '#22c55e', bg: 'var(--lc-green-tint-2)', label: 'On target',  labelKey: 'compliance.onTarget', ring: '#22c55e' };
  if (r >= 0.75) return { color: '#eab308', bg: 'var(--lc-yellow-tint)', label: 'Good',        labelKey: 'compliance.good', ring: '#eab308' };
  if (r >= 0.55) return { color: '#f97316', bg: 'var(--lc-orange-tint)', label: 'Short',       labelKey: 'compliance.short', ring: '#f97316' };
  return           { color: '#ef4444', bg: 'var(--lc-red-tint)', label: 'Missed',       labelKey: 'compliance.missed', ring: '#ef4444' };
}

/** Table cell colour — aligned with the duration compliance gauge (rounded %). */
function getMetricComparisonColor(planned, actual, { durationCompliancePct = null, isDuration = false } = {}) {
  if (!(planned > 0) || !(actual > 0)) return null;
  if (isDuration && durationCompliancePct != null && durationCompliancePct >= 85) {
    return '#059669';
  }
  const tier = getCompliance(planned, actual);
  if (!tier) return null;
  const TIER_TEXT = {
    '#22c55e': '#059669',
    '#eab308': '#ca8a04',
    '#f97316': '#ea580c',
    '#ef4444': '#dc2626',
  };
  // Gauge shows rounded duration % — when it's in the green band, don't flag rows red.
  if (durationCompliancePct != null && durationCompliancePct >= 85) {
    if (tier.color === '#ef4444' || tier.color === '#f97316') return 'var(--lc-text-500)';
    return TIER_TEXT[tier.color] || tier.color;
  }
  return TIER_TEXT[tier.color] || tier.color;
}

function findCompliance(pw, acts) {
  if (!acts || acts.length === 0) return null;
  const plannedSecs = plannedWorkoutDurationSecs(pw);
  if (!plannedSecs) return null;
  const match = acts.find(a => planSportMatchesActivity(pw.sport, a.sport || a.type || ''));
  if (!match) return null;
  // Judged on the number the card prints, not a second reading of the same
  // session: a card saying 2h29m against a 2h15m plan cannot be coloured as
  // if it were short.
  return getCompliance(plannedSecs, completedSecs(match));
}

/** Pairing state for a planned workout vs. the day's recorded activities.
 *  - 'completed' → any same-sport activity recorded today, or pw.status === 'completed'
 *  - 'missed'    → date strictly in the past, no match, status !== 'completed'
 *  - null        → today/future or otherwise neutral
 */
function pairingStateFor(pw, acts, todayDateStr) {
  if (!pw) return null;
  if (pw.status === 'completed') return 'completed';
  const matched = (acts || []).some(a => planSportMatchesActivity(pw.sport, a.sport || a.type || ''));
  if (matched) return 'completed';
  const pwDateStr = String(pw.date || '').slice(0, 10);
  if (!pwDateStr) return null;
  if (pwDateStr < todayDateStr) return 'missed';
  return null;
}

/**
 * MonthYearPicker — the calendar's title, and the fastest way off this month.
 *
 * Stepping to next March with the arrows is seven clicks; the title has always
 * been the obvious place to click and did nothing. A year stepper and twelve
 * months is the whole control: no day grid, because the calendar below is the
 * day grid and picking a day here would only fight it.
 */
function MonthYearPicker({ date, onPick, label }) {
  const { t } = useTranslation('calendar');
  const [open, setOpen] = React.useState(false);
  const [year, setYear] = React.useState(date.getFullYear());
  const ref = React.useRef(null);

  React.useEffect(() => {
    if (!open) return;
    setYear(date.getFullYear());
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open, date]);

  const months = monthNames('short', 'en-GB');
  const now = new Date();

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex items-center gap-1.5 rounded-lg px-2 py-1 -mx-2 text-base md:text-lg lg:text-xl font-semibold text-gray-900 hover:bg-gray-50 transition-colors"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {label}
        <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-2 z-30 w-64 rounded-2xl border border-gray-200 bg-white shadow-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => setYear(y => y - 1)}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"
              aria-label={t('monthPicker.prevYear')}
            >
              <ChevronLeftIcon className="w-4 h-4" />
            </button>
            <span className="text-sm font-bold text-gray-800 tabular-nums">{year}</span>
            <button
              type="button"
              onClick={() => setYear(y => y + 1)}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"
              aria-label={t('monthPicker.nextYear')}
            >
              <ChevronRightIcon className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {months.map((m, i) => {
              const isShown = year === date.getFullYear() && i === date.getMonth();
              const isNow = year === now.getFullYear() && i === now.getMonth();
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => { onPick(new Date(year, i, 1)); setOpen(false); }}
                  className={`py-2 rounded-lg text-sm font-semibold transition-colors ${
                    isShown ? 'bg-primary text-white'
                      : isNow ? 'text-primary hover:bg-primary/10'
                        : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A session's lactate, split into what the profile chart can carry and what
 * has to be written out.
 *
 * Both answers come from one place because the calendar asks the question on
 * two screens that cannot share a layout: the desktop's hover card, and the
 * mobile day list, where there is no hover at all — a tap opens the session,
 * so a phone that answered the tap with a tooltip would have swallowed the
 * gesture. Same rule on both, or the same ride reads as measured on one and
 * unmeasured on the other.
 *
 * @returns {{marks: Array, line: string|null}} marks to draw over the bars,
 *   and the line to print when the chart cannot say it
 */
function sessionLactateDisplay(activity, bars) {
  const marks = activity ? activityLactateMarks(activity) : [];
  // The session's own single reading, for the sessions that have one number
  // rather than a set — a hand-logged training, or a ride with too few laps
  // for the list to send a profile at all.
  const sessionValue = Number(activity?.lactate) > 0 ? Number(activity.lactate) : null;
  // The chart carries them when it has a profile to put them on and few enough
  // to label; a set measured every rep is more badges than a thumbnail this
  // wide can hold apart.
  const onChart = !!bars && marks.length > 0 && marks.length <= MAX_LACTATE_BADGES;
  // Printing the same numbers under a chart that already labels them is noise.
  // Printing them nowhere — a session whose laps carry lactate and no power, or
  // one measured only as a whole — is how the reading went missing to begin
  // with.
  const line = onChart
    ? null
    : marks.length > 0
      ? `${marks.map(m => m.value.toFixed(1)).join(' · ')} mmol`
      : sessionValue != null ? `${sessionValue.toFixed(1)} mmol` : null;
  return { marks: onChart ? marks : [], line };
}

/**
 * What a session says when there is room to say it.
 *
 * The card in the grid has space for a name and two numbers; this is the rest
 * of what the calendar already knows about that day — the instruction, how it
 * went against the plan, the shape of it.
 */
function SessionHoverContent({ planned, activity, profile, getCategory }) {
  const { t } = useTranslation('calendar');
  const source = activity || planned;
  if (!source) return null;
  const sport = String(activity?.sport || planned?.sport || '');
  const title = planned?.title || activity?.title || activity?.name || t('hover.sessionFallback');
  const when = activity?.date || activity?.timestamp || planned?.date;
  const dateStr = when
    ? new Date(when).toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })
    : null;

  const category = activity?.category || planned?.category || null;
  const catLabel = category && getCategory ? tc(getCategory(category)?.label) : null;

  const done = activity ? activityCompletedStats(activity, profile) : null;
  const plannedLine = planned ? plannedWorkoutPreviewStats(planned, sport || planned.sport) : null;
  const bars = activity ? activityProfileBars(activity) : null;
  const color = SPORT_PLAN_COLORS[(sport || 'bike').toLowerCase()] || 'var(--lc-brand-ink-2)';
  const description = planned?.description || activity?.description || null;

  // The blood, over the reps it was drawn after. A card in the grid has no
  // room for it and the profile alone cannot say it, so a measured session
  // read exactly like an unmeasured one until it was opened.
  const { marks: lactateMarks, line: lactateLine } = sessionLactateDisplay(activity, bars);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 min-w-0">
        <SportIcon sport={sport} className="w-4 h-4 flex-shrink-0" />
        <span className="text-[13px] font-bold text-gray-900 truncate flex-1">{title}</span>
        {catLabel && (
          <span className="text-[9px] font-bold uppercase tracking-wide text-gray-400 flex-shrink-0">{catLabel}</span>
        )}
      </div>
      {dateStr && <div className="text-[11px] text-gray-400 -mt-1">{dateStr}</div>}

      {description && (
        <p className="text-[11px] leading-snug text-gray-600 whitespace-pre-line">{description}</p>
      )}

      {(plannedLine || done || lactateLine) && (
        <div className="flex flex-col gap-0.5 pt-1 border-t border-gray-100">
          {plannedLine && (
            <div className="flex items-baseline gap-1.5 text-[11px]">
              <span className="text-gray-400 w-[54px] flex-shrink-0">{t('common:status.planned')}</span>
              <span className="tabular-nums text-gray-600">{plannedLine}</span>
            </div>
          )}
          {done && (
            <div className="flex items-baseline gap-1.5 text-[11px]">
              <span className="text-gray-400 w-[54px] flex-shrink-0">{t('common:actions.done')}</span>
              <span className="tabular-nums font-semibold text-gray-800">{done}</span>
            </div>
          )}
          {lactateLine && (
            <div className="flex items-baseline gap-1.5 text-[11px]">
              <span className="text-gray-400 w-[54px] flex-shrink-0">{t('common:metrics.lactate')}</span>
              <span className="tabular-nums font-semibold" style={{ color: LACTATE_INK }}>{lactateLine}</span>
            </div>
          )}
        </div>
      )}

      {(bars || planned?.steps?.length > 0) && (
        <div className="pt-1 border-t border-gray-100">
          {bars
            ? <ActivityMiniChart bars={bars} color={color} height={26} lactate={lactateMarks} />
            : <PlanMiniChart steps={planned.steps} color={color} width={140} height={26} fluid />}
        </div>
      )}
    </div>
  );
}

/** A race's own line: what it is, when, and how far off it still is. */
function RaceHoverContent({ race, color }) {
  const { t } = useTranslation('calendar');
  if (!race) return null;
  const day = String(race.date || '').slice(0, 10);
  const [y, m, d] = day.split('-').map(Number);
  const when = y ? new Date(y, m - 1, d) : null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = when ? Math.round((when - today) / 86400000) : null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: color }} />
        <span className="text-[13px] font-bold text-gray-900 flex-1 truncate">{race.name}</span>
        {race.priority && (
          <span className="text-[9px] font-bold uppercase tracking-wide text-white px-1.5 py-0.5 rounded"
            style={{ background: color }}>{race.priority}</span>
        )}
      </div>
      {when && (
        <div className="text-[11px] text-gray-500">
          {when.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          {days != null && (
            <span className="text-gray-400">
              {days > 0 ? t('hover.raceInDays', { count: days }) : days === 0 ? t('hover.raceToday') : t('hover.raceDaysAgo', { count: -days })}
            </span>
          )}
        </div>
      )}
      {race.sport && <div className="text-[11px] text-gray-500 capitalize">{race.sport}</div>}
      {race.notes && <p className="text-[11px] text-gray-600 whitespace-pre-line">{race.notes}</p>}
      <div className="text-[10px] text-gray-400 pt-0.5">{t('hover.raceClick')}</div>
    </div>
  );
}

/** A period band's own line: what it is, and how long it runs. */
function PeriodHoverContent({ periods }) {
  const { t } = useTranslation('calendar');
  if (!periods?.length) return null;
  const fmt = (key) => {
    const [y, m, d] = String(key).split('-').map(Number);
    if (!y) return key;
    return new Date(y, m - 1, d).toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' });
  };
  return (
    <div className="flex flex-col gap-2">
      {periods.map((p, i) => (
        <div key={p._id || i} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: periodColor(p) }} />
            <span className="text-[13px] font-bold text-gray-900">{tc(p.type)}</span>
            {p.source === 'atp' && (
              <span className="text-[9px] font-bold uppercase tracking-wide text-gray-400">{t('hover.seasonPlan')}</span>
            )}
          </div>
          <div className="text-[11px] text-gray-500 tabular-nums pl-4">
            {fmt(p.startDate)} – {fmt(p.endDate)}
          </div>
          {p.notes && <p className="text-[11px] text-gray-600 pl-4 whitespace-pre-line">{p.notes}</p>}
          {p.source === 'atp' && (
            <div className="text-[10px] text-gray-400 pl-4 pt-0.5">{t('hover.periodClick')}</div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * "Pair with a session" for the phone's day list, where there is no hover
 * menu. Folded to one line until tapped; each candidate is one tap.
 */
function PairWithSession({ pw, options, onPair, color = 'var(--lc-brand-ink-2)' }) {
  const { t } = useTranslation('calendar');
  const [open, setOpen] = React.useState(false);
  if (!onPair || !options?.length) return null;
  return (
    <div className="-mt-0.5">
      <button type="button"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-[11px] font-semibold touch-manipulation"
        style={{ color, backgroundColor: color + '0d', WebkitTapHighlightColor: 'transparent' }}>
        <span>{t('pair.withSession')}</span>
        <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-1">
          {options.map((a) => {
            const stats = activityCompletedStats(a);
            return (
              <button key={getActivityAppId(a)} type="button"
                onClick={(e) => { e.stopPropagation(); setOpen(false); onPair(pw, a); }}
                className="w-full text-left px-3 py-2 rounded-lg border border-gray-200 bg-white active:bg-gray-50 touch-manipulation"
                style={{ WebkitTapHighlightColor: 'transparent' }}>
                <div className="flex items-center gap-2 min-w-0">
                  <SportGlyph sport={a.sport || a.type} size={13} />
                  <span className="text-[12px] font-semibold text-gray-800 truncate flex-1">{a.title || a.name || a.titleManual || t('activityFallback')}</span>
                  <span className="text-[11px] font-bold" style={{ color }}>{t('pair.pair')}</span>
                </div>
                {stats ? <div className="text-[10.5px] text-gray-400 truncate pl-5">{stats}</div> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Planned workout card (desktop) ──────────────────────────────────────────
function PlannedWorkoutCard({ pw, onSelect, onStart, compact = false, showDescription = false, onDragStart, onDragEnd, isDragging = false, compliance = null, pairingState = null, linkedActivity = null, onSelectLinked = null, onDuplicate = null, onDelete = null, onRepeat = null, pairCandidates = null, onUnpair = null, onPair = null, onReorderDragOver = null, onReorderDrop = null, reorderHint = null }) {
  const { t } = useTranslation('calendar');
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [repeatOpen, setRepeatOpen] = React.useState(false);
  const [pairOpen, setPairOpen] = React.useState(false);
  // Sessions this plan could stand for: the day's, minus the one it has, and
  // only in the plan's own sport — a Bike plan must never suggest a Swim.
  // Unresolvable-sport activities are kept; an unknown plan sport skips the filter.
  const pairOptions = React.useMemo(() => {
    if (!onPair || !Array.isArray(pairCandidates)) return [];
    const linkedId = linkedActivity ? getActivityAppId(linkedActivity) : null;
    const planKind = resolveSportKey(pw?.sport);
    const activityKind = (a) => resolveSportKey(a?.sport ?? a?.sport_type ?? a?.type ?? a?.activityType ?? '');
    return pairCandidates.filter((a) => {
      if (getActivityAppId(a) === linkedId) return false;
      if (planKind === 'other') return true;
      const k = activityKind(a);
      return k === 'other' || k === planKind;
    });
  }, [onPair, pairCandidates, linkedActivity, pw?.sport]);
  const [menuPos, setMenuPos] = React.useState({ top: 0, right: 0 });
  const menuBtnRef = React.useRef(null);
  const { getCategory, getCategoryStyle: getCatStyle } = useCategories();

  React.useEffect(() => {
    if (!menuOpen) return;
    const handler = (e) => { if (!e.target.closest('[data-pw-menu]')) { setMenuOpen(false); setRepeatOpen(false); setPairOpen(false); } };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  const openMenu = (e) => {
    e.stopPropagation();
    const rect = menuBtnRef.current?.getBoundingClientRect();
    if (rect) setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    setMenuOpen(v => !v);
    setRepeatOpen(false);
    setPairOpen(false);
  };

  const plannedSport = (pw.sport || 'bike').toLowerCase();
  const color = SPORT_PLAN_COLORS[plannedSport] || 'var(--lc-brand-ink-2)';
  // Fall back to plannedDuration (seconds) when workout has no structured steps
  const plannedDur = plannedWorkoutDurationSecs(pw);
  const isCompleted = pw.status === 'completed';
  const isSkipped   = pw.status === 'skipped';

  // When merged with an actual activity, prefer real metrics for the card
  // The whole session, the clock the week summary sums.
  const actSecs = linkedActivity ? completedSecs(linkedActivity) : 0;
  const sport = linkedActivity ? (linkedActivity.sport || linkedActivity.type || plannedSport) : plannedSport;
  const duration = linkedActivity ? actSecs : plannedDur;
  // Category: prefer linked activity's category (user may set it after completing)
  // over the planned workout's category
  const effectiveCategory = linkedActivity?.category || pw.category || null;
  const completedStats = linkedActivity ? activityCompletedStats(linkedActivity) : null;
  const plannedStats = !linkedActivity ? plannedWorkoutPreviewStats(pw, sport) : null;
  const startsAt = formatStartTime(pw);
  // Once a plan has a ride against it, the card should show the shape that
  // was ridden, not the one that was asked for.
  const actualBars = linkedActivity ? activityProfileBars(linkedActivity) : null;
  const actualLactate = linkedActivity ? activityLactateMarks(linkedActivity) : [];

  if (compact) {
    const isCompletedPair = pairingState === 'completed' || isCompleted;
    const isMissedPair    = pairingState === 'missed' && !isCompletedPair;
    const isPurelyPlanned = !isCompletedPair && !isMissedPair && !compliance;

    // ── Card appearance ────────────────────────────────────────────────────
    // completed pair  → green tint, solid border
    // missed          → red tint, solid border
    // pure planned    → very light sport-tint bg, dashed border (ghost style)
    // compliance      → white bg, solid border (legacy)
    let cardBgColor, cardBorderStyle, cardBorderColor;
    if (isCompletedPair) {
      cardBgColor   = 'var(--lc-green-tint-2)';
      cardBorderColor = 'var(--lc-green-line)';
      cardBorderStyle = 'solid';
    } else if (isMissedPair) {
      cardBgColor   = 'var(--lc-red-tint)';
      cardBorderColor = 'var(--lc-red-line)';
      cardBorderStyle = 'solid';
    } else if (isPurelyPlanned) {
      // Ghost style: very faint sport-color tint + dashed border
      cardBgColor   = color + '10'; // ~6% opacity
      cardBorderColor = color + '55'; // ~33% opacity
      cardBorderStyle = 'dashed';
    } else {
      cardBgColor   = 'var(--lc-surface)';
      cardBorderColor = 'var(--lc-line-200)';
      cardBorderStyle = 'solid';
    }

    return (
      <HoverCard content={
        <SessionHoverContent
          planned={pw}
          activity={linkedActivity}
          getCategory={getCategory}
        />
      }>
      <div
        className="relative group/plan w-full max-w-full"
        style={{ minWidth: 0, opacity: isDragging ? 0.4 : isSkipped ? 0.45 : 1, transition: 'opacity 0.15s' }}
        draggable={!isCompleted && !isSkipped}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOver={onReorderDragOver || undefined}
        onDrop={onReorderDrop || undefined}
        title={!isCompleted && !isSkipped && onReorderDragOver
          ? t('plannedCard.dragHint')
          : undefined}
      >
        {reorderHint === 'before' && (
          <div className="absolute top-0 left-0 right-0 h-0.5 bg-primary z-10 pointer-events-none rounded-full" />
        )}
        {reorderHint === 'after' && (
          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary z-10 pointer-events-none rounded-full" />
        )}
        <button
          onClick={() => {
            if (linkedActivity && onSelectLinked) onSelectLinked(linkedActivity);
            else if (onSelect) onSelect(pw);
          }}
          className="w-full max-w-full text-left rounded-lg transition-all px-2 py-1.5 flex flex-col gap-1 hover:brightness-95"
          style={{
            backgroundColor: cardBgColor,
            ...outlineBorder({ color: cardBorderColor, leftColor: color, leftWidth: 2, style: cardBorderStyle }),
            minWidth: 0, overflow: 'hidden',
            cursor: (!isCompleted && !isSkipped) ? 'grab' : 'pointer',
          }}
          title={pw.title}
        >
          <div className="flex items-center gap-1 min-w-0">
            <SportIcon sport={sport} className="w-3.5 h-3.5 flex-shrink-0" />
            <span
              className="text-[11px] font-bold truncate flex-1 leading-tight"
              style={{ color: isCompletedPair ? '#166534' : isMissedPair ? 'var(--lc-red-ink-2)' : isSkipped ? 'var(--lc-text-400)' : isPurelyPlanned ? color : 'var(--lc-slate-800)' }}
            >
              {pw.title || t('common:status.planned')}
            </span>
            {effectiveCategory && getCategory(effectiveCategory) && (
              <span
                className="text-[8px] uppercase tracking-wide px-1 py-0 rounded font-bold border leading-none flex-shrink-0 max-w-[64px] truncate"
                style={getCatStyle(effectiveCategory)}
                title={tc(getCategory(effectiveCategory)?.label)}
              >
                {tc(getCategory(effectiveCategory)?.label)}
              </span>
            )}
          </div>
          {/* The coach's instruction. Week view only — a month cell is not
              tall enough to carry two lines of prose without pushing the
              rest of the day out of sight. */}
          {showDescription && pw.description && (
            <div
              className="text-[10px] leading-snug text-gray-500"
              style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
            >
              {pw.description}
            </div>
          )}
          {(completedStats || plannedStats) && (
            <div className={`text-[10px] leading-tight truncate tabular-nums ${isCompletedPair ? 'text-green-800' : 'text-gray-500'}`}>
              {completedStats || plannedStats}
            </div>
          )}
          {/* Interval profile — drawn for a session that was done as well as
              one still ahead. The shape identifies the workout faster than
              its title does, and it is just as worth having afterwards. */}
          {!isSkipped && (actualBars || pw.steps?.length > 0) && (
            <CardProfileBand>
              {actualBars
                ? <ActivityMiniChart bars={actualBars} color={color} height={showDescription ? 20 : 14} lactate={actualLactate} chartWidthPx={150} />
                : <PlanMiniChart steps={pw.steps} color={color} width={140} height={showDescription ? 20 : 14} fluid />}
            </CardProfileBand>
          )}
        </button>
        {/* Three-dot menu */}
        <button
          ref={menuBtnRef}
          onClick={openMenu}
          className="absolute top-0.5 right-0.5 z-20 opacity-0 group-hover/plan:opacity-100 w-5 h-5 flex items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-all"
        >
          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="currentColor">
            <circle cx="8" cy="3" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="8" cy="13" r="1.3"/>
          </svg>
        </button>
        {menuOpen && ReactDOM.createPortal(
          <div
            data-pw-menu
            style={{ position: 'fixed', top: menuPos.top, right: menuPos.right, zIndex: 9999 }}
            className={`${pairOpen ? 'w-64' : 'w-40'} bg-white rounded-xl shadow-xl border border-gray-100 py-1.5 text-sm overflow-hidden`}
          >
            {pairOpen ? (
              <div className="px-3 py-2">
                <button className="flex items-center gap-1 text-[10px] text-gray-400 hover:text-gray-600 mb-2 transition-colors"
                  onClick={e => { e.stopPropagation(); setPairOpen(false); }}>
                  {t('backArrow')}
                </button>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('pair.withSession')}</div>
                <div className="flex flex-col gap-1 max-h-56 overflow-y-auto">
                  {pairOptions.map((a) => {
                    const title = a.title || a.name || a.titleManual || t('activityFallback');
                    const stats = activityCompletedStats(a);
                    return (
                      <button key={getActivityAppId(a)}
                        className="text-left px-2 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 hover:border-gray-300 transition-colors"
                        onClick={e => { e.stopPropagation(); setMenuOpen(false); setPairOpen(false); onPair(pw, a); }}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <SportGlyph sport={a.sport || a.type} size={12} />
                          <span className="text-xs font-semibold text-gray-800 truncate">{title}</span>
                        </div>
                        {stats ? <div className="text-[10px] text-gray-400 truncate">{stats}</div> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : !repeatOpen ? (
              <>
                <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                  onClick={e => { e.stopPropagation(); setMenuOpen(false); onSelect?.(pw); }}>
                  <PencilIcon className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" /> {t('common:actions.edit')}
                </button>
                {onDuplicate && (
                  <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                    onClick={e => { e.stopPropagation(); setMenuOpen(false); onDuplicate(pw); }}>
                    <svg className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8}>
                      <rect x="4" y="4" width="9" height="9" rx="1.5"/><path d="M3 12V3h9" strokeLinecap="round"/>
                    </svg>
                    {t('common:actions.copy')}
                  </button>
                )}
                {onRepeat && (
                  <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                    onClick={e => { e.stopPropagation(); setRepeatOpen(true); }}>
                    <svg className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8}>
                      <path d="M2 8a6 6 0 1 0 6-6" strokeLinecap="round"/><path d="M2 3v5h5" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                    {t('common:metrics.repeat')}
                  </button>
                )}
                {!isCompleted && !isSkipped && onStart && (
                  <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                    onClick={e => { e.stopPropagation(); setMenuOpen(false); onStart(pw); }}>
                    <PlayIcon className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" /> {t('common:actions.start')}
                  </button>
                )}
                {/* Which session this plan stands for is the athlete's call, not the sport matcher's. */}
                {(linkedActivity && onUnpair) || pairOptions.length > 0 ? <div className="border-t border-gray-100 my-1" /> : null}
                {linkedActivity && onUnpair && (
                  <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                    onClick={e => { e.stopPropagation(); setMenuOpen(false); onUnpair(pw); }}>
                    <svg className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
                      <path d="M6.5 9.5 3.8 12.2a2 2 0 0 0 2.8 2.8l2.7-2.7M9.5 6.5l2.7-2.7a2 2 0 0 0-2.8-2.8L6.7 3.7M2 2l12 12"/>
                    </svg>
                    {t('pair.unpair')}
                  </button>
                )}
                {pairOptions.length > 0 && (
                  <button className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2.5 text-gray-700 transition-colors"
                    onClick={e => { e.stopPropagation(); setPairOpen(true); }}>
                    <svg className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
                      <path d="M6.5 9.5 3.8 12.2a2 2 0 0 0 2.8 2.8l2.7-2.7M9.5 6.5l2.7-2.7a2 2 0 0 0-2.8-2.8L6.7 3.7M6 10l4-4"/>
                    </svg>
                    {t('pair.pairWith')}
                  </button>
                )}
                {onDelete && (
                  <>
                    <div className="border-t border-gray-100 my-1" />
                    <button className="w-full text-left px-3 py-2 hover:bg-red-50 flex items-center gap-2.5 text-red-500 transition-colors"
                      onClick={e => { e.stopPropagation(); setMenuOpen(false); onDelete(pw); }}>
                      <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8}>
                        <path d="M3 4h10M6 4V3h4v1M5 4l.5 9h5L11 4" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                      {t('common:actions.delete')}
                    </button>
                  </>
                )}
              </>
            ) : (
              <div className="px-3 py-2">
                <button className="flex items-center gap-1 text-[10px] text-gray-400 hover:text-gray-600 mb-2 transition-colors"
                  onClick={e => { e.stopPropagation(); setRepeatOpen(false); }}>
                  {t('backArrow')}
                </button>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('plannedCard.repeatWeeks')}</div>
                <div className="grid grid-cols-3 gap-1">
                  {[2, 3, 4, 6, 8, 12].map(w => (
                    <button key={w}
                      className="py-1.5 rounded-lg text-xs font-bold text-gray-700 border border-gray-200 hover:bg-gray-50 hover:border-gray-300 transition-colors"
                      onClick={e => { e.stopPropagation(); setMenuOpen(false); setRepeatOpen(false); onRepeat(pw, w); }}>
                      {w}×
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
      </div>
      </HoverCard>
    );
  }

  // full card for mobile selected-day view — matches activity card style
  const isCompletedFull = pairingState === 'completed' || isCompleted;
  const isMissedFull    = pairingState === 'missed' && !isCompletedFull;
  const isGreenFull = compliance?.color === '#22c55e' || isCompletedFull;
  const leftBorderFull = isGreenFull ? '#22c55e' : isMissedFull ? '#ef4444' : compliance ? compliance.color : color;
  const fullCardBg = isGreenFull ? 'bg-green-50 border-green-200' : isMissedFull ? 'bg-red-50 border-red-200' : 'bg-white border-gray-200';
  return (
    <div
      className={`w-full rounded-xl border overflow-hidden transition-all shadow-sm ${fullCardBg}`}
      style={{ borderLeftColor: leftBorderFull, borderLeftWidth: 4 }}
    >
      {/* Clickable header — opens edit modal */}
      <button
        onClick={() => onSelect && onSelect(pw)}
        className="w-full text-left p-3 flex items-start gap-3 active:bg-black/5 transition-colors touch-manipulation"
        style={{ WebkitTapHighlightColor: 'transparent' }}
      >
        {pw.sport && (
          <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: color + '20' }}>
            <img src={`/icon/${sport}.svg`} alt={sport} className="w-4 h-4" onError={e => { e.target.style.display='none'; }} />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="text-sm font-semibold text-gray-900 truncate flex-1">{pw.title || t('plannedCard.fallbackTitle')}</span>
            {!compliance && isCompleted && <CheckCircleIcon className="w-4 h-4 text-green-500 flex-shrink-0" />}
            {isSkipped && <span className="text-xs text-gray-400 flex-shrink-0">{t('plannedCard.skipped')}</span>}
            {!isCompleted && !isSkipped && (
              <PencilIcon className="w-3.5 h-3.5 flex-shrink-0 opacity-40" style={{ color }} />
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-gray-500">
            {!linkedActivity && startsAt && <span className="font-semibold tabular-nums">{startsAt}</span>}
            {duration > 0 && <span>{fmtPlanDuration(duration)}</span>}
            {pw.steps?.length > 0 && <span>{t('plannedCard.steps', { count: pw.steps.filter(s => !s.isGroupHeader).length })}</span>}
            {pw.targetTss > 0 && <span>{pw.targetTss} TSS</span>}
          </div>
          {pw.steps?.length > 0 && (
            <div className="mt-2">
              <PlanMiniChart steps={pw.steps} color={color} width={160} height={22} />
            </div>
          )}
        </div>
      </button>

      {/* Action buttons row */}
      {!isSkipped && (
        <div className="flex border-t" style={{ borderColor: color + '30' }}>
          {!isCompleted && onSelect && (
            <button
              onClick={() => onSelect(pw)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-colors touch-manipulation min-h-[44px]"
              style={{ color, backgroundColor: color + '08', WebkitTapHighlightColor: 'transparent' }}
            >
              <PencilIcon className="w-3.5 h-3.5" /> {t('common:actions.edit')}
            </button>
          )}
          {isCompleted && onSelect && (
            <button
              onClick={() => onSelect(pw)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-colors touch-manipulation min-h-[44px]"
              style={{ color, backgroundColor: color + '08', WebkitTapHighlightColor: 'transparent' }}
            >
              <CheckCircleIcon className="w-3.5 h-3.5 text-green-500" /> {t('plannedCard.viewResults')}
            </button>
          )}
          {!isCompleted && !isSkipped && onStart && (
            <button
              onClick={() => onStart(pw)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-colors touch-manipulation border-l min-h-[44px]"
              style={{ color: '#fff', backgroundColor: color, borderColor: color + '40', WebkitTapHighlightColor: 'transparent' }}
            >
              <PlayIcon className="w-3.5 h-3.5" /> {t('common:actions.start')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Week view activity card (richer, TrainingPeaks style) ───────────────────
/** Small speech-bubble badge shown on an activity that has coach/athlete comments. */
function CommentBadge({ count, isSelected = false, className = '' }) {
  const { t } = useTranslation('calendar');
  if (!count || count <= 0) return null;
  return (
    <span
      className={`flex items-center gap-0.5 flex-shrink-0 text-[9px] font-bold leading-none ${className}`}
      style={{ color: isSelected ? 'rgba(255,255,255,0.9)' : 'var(--lc-brand-ink-2)' }}
      title={t('commentCount', { count: Number(count) })}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
      </svg>
      {count > 1 ? count : ''}
    </span>
  );
}

/** Comment count for an activity from a `commentCounts` map keyed by id. */
function activityCommentCount(a, commentCounts) {
  if (!a || !commentCounts) return 0;
  return commentCounts[a._id] || commentCounts[a.id] || commentCounts[String(a._id)] || 0;
}

function WeekActivityCard({ a, isSelected, onSelect, onActivityClick, onAddLactate, catBadgeStyle, catLabel, userProfile = null, commentCount = 0 }) {
  const { getCategory } = useCategories();
  const { t } = useTranslation('calendar');
  const title = a.title || a.name || a.originalFileName || t('activityFallback');
  const statsLine = activityCompletedStats(a, userProfile);
  // Category first, sport as the fallback — the same rule the dashboard's week
  // strip uses. Colouring by sport alone here is why a red "heat" session read
  // blue on this page and red on that one.
  const color = activityAccentColor(a, getCategory);
  const bars = React.useMemo(() => activityProfileBars(a), [a]);
  // The blood on the card itself, not only behind a hover: a phone has no
  // hover at all, and on a desktop a measured session should be findable in
  // the month without going looking for it.
  const cardLactate = React.useMemo(() => activityLactateMarks(a), [a]);
  const description = a.description || null;

  const handleClick = (e) => {
    if (onActivityClick) {
      // Capture rect immediately — React nullifies e.currentTarget after the handler returns
      const rect = e.currentTarget ? e.currentTarget.getBoundingClientRect() : null;
      onActivityClick(a, rect);
    } else {
      onSelect(a);
    }
  };

  return (
    <HoverCard content={<SessionHoverContent activity={a} profile={userProfile} getCategory={getCategory} />}>
    <div className="relative group/act w-full">
      <button
        onClick={handleClick}
        className={`w-full text-left rounded-lg transition-all px-2 py-1.5 flex flex-col gap-1 ${
          isSelected
            ? 'bg-gradient-to-br from-primary to-primary-dark text-white shadow-md ring-2 ring-primary/20'
            : 'bg-white hover:bg-gray-50 text-gray-800 shadow-sm hover:shadow-md'
        }`}
        style={outlineBorder({ color: isSelected ? 'transparent' : 'var(--lc-line-200)', leftColor: color, leftWidth: 2 })}
      >
        <div className="flex items-center gap-1 min-w-0">
          <SportIcon sport={a.sport} className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="text-[11px] font-bold truncate flex-1 leading-tight">{title}</span>
          {a.category && catBadgeStyle && catLabel && (
            <span
              className="text-[8px] font-bold uppercase tracking-wide px-1 py-0 rounded border flex-shrink-0 leading-none max-w-[64px] truncate"
              style={isSelected
                ? { backgroundColor: 'rgba(var(--lc-glass-rgb),.18)', color: '#fff', borderColor: 'rgba(var(--lc-glass-rgb),.35)' }
                : catBadgeStyle(a.category)}
              title={catLabel(a.category)}
            >
              {catLabel(a.category)}
            </span>
          )}
        </div>
        {description && (
          <div
            className={`text-[10px] leading-snug ${isSelected ? 'text-white/75' : 'text-gray-500'}`}
            style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
          >
            {description}
          </div>
        )}
        {statsLine && (
          <div className={`text-[10px] leading-tight truncate tabular-nums ${isSelected ? 'text-white/80' : 'text-gray-500'}`}>
            {statsLine}
          </div>
        )}
        {/* What the session actually looked like, from its laps. */}
        {bars && (
          <CardProfileBand>
            <ActivityMiniChart
              bars={bars}
              color={isSelected ? '#ffffff' : color}
              height={18}
              lactate={cardLactate}
              // A day cell is about this wide; the badges thin out to suit.
              chartWidthPx={150}
            />
          </CardProfileBand>
        )}
      </button>
      {onAddLactate && a.type === 'strava' && (
        <button
          onClick={(e) => { e.stopPropagation(); onAddLactate(a); }}
          title={t('addLactate')}
          className="absolute top-0.5 right-0.5 hidden group-hover/act:flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-violet-100 text-violet-700 hover:bg-violet-200 border border-violet-200 leading-none z-10"
        >
          {t('addLaShort')}
        </button>
      )}
      {commentCount > 0 && (
        <span
          className="absolute right-1.5 pointer-events-none"
          // Clear the profile band when there is one, rather than sitting on it.
          style={{ bottom: bars ? 26 : 4 }}
        >
          <CommentBadge count={commentCount} isSelected={isSelected} />
        </span>
      )}
    </div>
    </HoverCard>
  );
}

// ─── Lap Chart ────────────────────────────────────────────────────────────────
/** Sport colour, eased back so a bar stays in the same hue and a little softer. */
function solidBarColor(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length < 6) return '#7dd3fc';
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  const tone = (c) => Math.max(0, Math.min(255, Math.round(c * 0.78 + 40)));
  return `#${[tone(n(0)), tone(n(2)), tone(n(4))].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function LapChart({ laps, color, isBike, isRun, isSwim, unitSystem = 'metric', selectedLap, onSelectLap, chartScrollRef, onScrollCenter, scaleOverride = null, records = null, sport = '', isStravaActivity = false }) {
  const { t } = useTranslation('calendar');
  const CHART_H   = 200;
  const Y_AXIS_W  = 54;
  const X_LABEL_H = 16;

  // X-axis zoom: enable horizontal scroll when a lap is selected so the
  // selected bar gets more breathing room. Threshold = 0 means zoom always
  // activates on selection. On deselect the chart snaps back to full-width.
  const ZOOM_THRESHOLD = 0;
  // Target: when zoomed, roughly TARGET_VISIBLE_LAPS show on screen at
  // once — wide enough to read the focused lap clearly, narrow enough to
  // give the neighbours context. Honza's feedback (2026-05): when a
  // 5×10min workout had one short 0:40 reset lap alongside a 24-minute
  // endurance block, the old "MIN_BAR_PX × longest/shortest" formula made
  // the container so wide that only ONE lap was visible after zoom. New
  // formula sizes the container so the AVERAGE lap takes 1/TARGET_VISIBLE
  // of the viewport, with capped weights so a single huge lap can't
  // monopolise the row.
  const TARGET_VISIBLE_LAPS = 20;
  // Bar widths are STRICTLY proportional to weight — no capping. Honza's
  // feedback (2026-05): "vždy at je to poměrově prostě" — capping made
  // dominant endurance laps fit a bit better but it broke the "scale read"
  // of the chart.
  //
  // The weight is TIME, for every sport. It used to be distance for swim and
  // run and duration only for the bike, which meant the x-axis measured a
  // different thing depending on what you had done that day, and a rest lap —
  // sixteen seconds of hanging on the wall, no distance at all — was given a
  // width of one, so the rests between a set of fifties simply were not there.
  // Read as time the row is the session as it happened, rests included, which
  // is what the same chart on Strava shows and what makes the two comparable.
  //
  // When a single lap really is dominant (e.g. a 4-hour ride with one
  // 1-min sprint), it still gets scrolled into view via the zoom logic
  // below — just no longer compressed to a fake size.

  const entries = laps.map((lap) => {
    // Moving time throughout: pace must not count stopped time, and the bike
    // bar widths should match the durations printed in the laps table.
    const dur  = lapMovingSecs(lap);
    const dist = Number(lap.distance || lap.totalDistance || 0);
    const pow  = Number(lap.average_watts || lap.avgPower || 0);
    const lactate = lap.lactate != null ? Number(lap.lactate) : null;
    let value = 0;
    if (isBike)                             value = pow;
    else if (isRun  && dist > 0 && dur > 0) value = dur / (dist / 1000);
    else if (isSwim && dist > 0 && dur > 0) value = dur / (dist / 100);
    const isPause = !isBike && dist <= 0;
    // A rest is still on the clock, but drawing it at full duration opened a
    // gap almost as wide as the rep beside it. A fraction of that time keeps
    // the pause visible without splitting the set apart.
    const weight = Math.max(isPause ? dur * 0.35 : dur, 1);
    return { value, weight, dur, dist, isPause, lactate };
  });

  // Zoom activates only when a lap is selected AND there are many laps.
  // On deselect → isZoomed goes false → bars automatically fit the full width
  // again (proportionally), no scrolling needed.
  const isZoomed = entries.length > ZOOM_THRESHOLD && selectedLap != null;

  // ── Strict-proportional weights (2026-05) ─────────────────────────────────
  // No capping: bar widths are 1:1 proportional to weight (distance for
  // swim/run, duration for bike). `capWeight` is kept as an identity
  // function so scroll-to-lap math reads from the same helper and stays
  // self-consistent if we ever re-introduce capping in the future.
  const capWeight   = (w) => Math.max(w, 1);
  const totalWeight = entries.reduce((a, e) => a + capWeight(e.weight), 0) || 1;

  // ── Zoom-width calculation ────────────────────────────────────────────────
  // Old formula: container = (totalWeight / shortestLapWeight) × MIN_BAR_PX
  // → broke badly when shortestLapWeight was tiny (a rest or stop lap),
  //   producing a container 30-60× wider than the viewport so only one
  //   bar fit at a time after zoom.
  // New formula: viewport-driven. Sized so the average non-pause lap takes
  // 1 / TARGET_VISIBLE_LAPS of the visible width. Falls back to 360 px (a
  // typical phone width) when we don't have a measured container yet —
  // the auto-scroll useEffect below re-measures once mounted.
  const viewportEstimate = Math.max(chartScrollRef?.current?.clientWidth || 360, 280);
  // entries.length / TARGET_VISIBLE_LAPS = number of viewport-widths to
  // span the whole row. Multiply by viewport to get total container width.
  const zoomedTotalW = isZoomed
    ? Math.round(Math.max(1, entries.length / TARGET_VISIBLE_LAPS) * viewportEstimate)
    : 0;


  // Auto-scroll: center the selected lap when zoomed.
  // On deselect, reset scroll to 0 before the container shrinks back.
  useEffect(() => {
    if (!chartScrollRef?.current) return;
    const container = chartScrollRef.current;
    if (!isZoomed || selectedLap == null) {
      container.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }
    const containerW = container.clientWidth;
    const innerW     = Math.max(zoomedTotalW, containerW);
    // Use the CAPPED weight here too — layout flex uses capWeight() per bar,
    // so a cumulative-sum of raw weights would land the scroll on the wrong
    // pixel for any row where capping kicked in. Both numerator and
    // denominator must come from the same scale.
    const cumW       = entries.slice(0, selectedLap).reduce((a, e) => a + capWeight(e.weight), 0);
    // Bars are offset right by the Y_AXIS_W spacer; the weighted area spans the
    // remaining width. Account for both so the selected lap centres accurately.
    const barsW      = Math.max(1, innerW - Y_AXIS_W);
    const barCenterX = Y_AXIS_W + (cumW + capWeight(entries[selectedLap].weight) / 2) / totalWeight * barsW;
    container.scrollTo({ left: Math.max(0, barCenterX - containerW / 2), behavior: 'smooth' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLap, isZoomed]);

  const nonZero = entries.filter(e => !e.isPause && e.value > 0).map(e => e.value);
  if (!nonZero.length) return null;

  const isInverted = isRun || isSwim; // lower pace value = faster = taller bar

  // ── Build the y-axis range ──
  // Fast (top) edge: work laps only — keeps the quickest intervals readable.
  // Slow (bottom) edge: all plausible laps incl. warmup/recovery/rest so an
  // easy jog at 8–10 min/km still fits; only drop GPS junk (short segments or
  // >20 min/km standing still).
  const isPaceEligible = (e) => {
    if (e.isPause || !e.value || e.value <= 0) return false;
    if (isRun || isSwim) {
      // These floors are here to drop GPS junk, and they were dropping reps.
      // Thirty seconds and a hundred metres excludes every stride and hill
      // sprint there is: a 10x20s set is 80 m a rep, so the scale was built
      // from the float recoveries alone and every rep drew clipped off the top
      // of the chart — an axis of 5:05-5:40 over laps that ran 3:51.
      //
      // A rep is not junk for being short. What makes a segment junk is a pace
      // no one runs or swims, so that is what is tested now: standing still at
      // one end, a GPS jump at the other. 2:00/km is 30 km/h and 0:25/100m is
      // inside the world record — nothing real sits past either.
      if ((e.dur || 0) < 8) return false;
      if ((e.dist || 0) < (isSwim ? 20 : 30)) return false;
      if (isRun && (e.value > 1200 || e.value < 120)) return false;
      if (isSwim && (e.value > 900 || e.value < 25)) return false;
    }
    return true;
  };

  const scaleEntries = entries.filter((e, i) => {
    if (!isPaceEligible(e)) return false;
    const lapType = laps[i]?.intervalType;
    if (lapType && lapType !== 'work') return false;
    return true;
  }).map(e => e.value);

  const slowScaleEntries = entries.filter(isPaceEligible).map(e => e.value);

  // The laps that carry a real share of the session.
  //
  // A warm-up block is not "work" to any interval classifier and it is not
  // junk either — it is half the session, and the axis has to leave it a bar
  // worth looking at. Time is the measure: a lap holding a tenth of the
  // session, or two unbroken minutes of it, is one the athlete would name if
  // asked what they did. A sixteen-second float passes neither test and goes
  // on clamping to a stub, which is the truth about it.
  const totalMovingSec = entries.reduce((a, e) => a + (e.dur || 0), 0);
  const significantValues = entries.filter((e) => {
    if (!isPaceEligible(e)) return false;
    const dur = e.dur || 0;
    return dur >= 120 || (totalMovingSec > 0 && dur >= totalMovingSec * 0.1);
  }).map(e => e.value);

  // IQR-based outlier clamp: removes recovery/cooldown laps whose pace
  // would collapse the scale (e.g. 2:00/100m when all intervals are 1:14–1:46).
  let scaleValues = scaleEntries.length > 0 ? scaleEntries : slowScaleEntries;
  if (scaleValues.length >= 4) {
    const sorted = [...scaleValues].sort((a, b) => a - b);
    const q1 = sorted[Math.floor(sorted.length * 0.25)];
    const q3 = sorted[Math.floor(sorted.length * 0.75)];
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    const filtered = scaleValues.filter(v => v >= lo && v <= hi);
    if (filtered.length >= 2) scaleValues = filtered;
  }

  // Session average (distance-weighted for run/swim, time-weighted for bike) —
  // drawn as a dashed reference line, like Strava's "Workout Analysis".
  const valuedEntries = entries.filter(e => !e.isPause && e.value > 0);
  const weightTot = valuedEntries.reduce((a, e) => a + (e.weight || 0), 0) || 1;
  const avgValue = valuedEntries.length
    ? valuedEntries.reduce((a, e) => a + e.value * (e.weight || 0), 0) / weightTot
    : scaleValues.reduce((a, b) => a + b, 0) / (scaleValues.length || 1);

  let chartMin, chartMax, chartStep;
  if (scaleOverride) {
    chartMin = scaleOverride.min;
    chartMax = scaleOverride.max;
    chartStep = scaleOverride.step || null;
  } else {
    // Size the Y-axis from work laps (scaleValues), not every raw segment.
    // Outlier / pause laps still render — getBarH clamps them to the edge, and
    // the bounds helper makes sure nothing plausible gets clamped at the FAST
    // edge, where a clipped bar silently misreports the best lap of the session.
    const bounds = isInverted
      ? paceAxisBounds({ work: scaleValues, plausible: slowScaleEntries, significant: significantValues, isSwim })
      : powerAxisBounds({ work: scaleValues, plausible: slowScaleEntries });
    chartMin = bounds ? bounds.min : 0;
    chartMax = bounds ? bounds.max : 1;
    chartStep = bounds ? bounds.step : null;
  }
  const range    = chartMax - chartMin || 1;

  // Y-position (px from top) of the dashed session-average reference line.
  const avgLineTop = isInverted
    ? ((avgValue - chartMin) / range) * CHART_H
    : ((chartMax - avgValue) / range) * CHART_H;
  const showAvgLine = !scaleOverride && avgValue > 0 && avgLineTop > 4 && avgLineTop < CHART_H - 4;

  const getBarH = (val) => {
    if (!val) return 3;
    const h = isInverted
      ? ((chartMax - val) / range) * CHART_H
      : ((val - chartMin) / range) * CHART_H;
    // Clamp both ends — a lap outside the axis draws as a stub or a full bar
    // rather than a negative height.
    return Math.max(3, Math.min(CHART_H, h));
  };

  const fmtTick = (v) => {
    if (isBike) return `${Math.round(v)}`;
    let sec = v;
    if (isRun && unitSystem === 'imperial') {
      sec = paceSecondsToDisplaySeconds(v, { sport: 'run', unitSystem: 'imperial' });
    } else if (isSwim && unitSystem === 'imperial') {
      sec = paceSecondsToDisplaySeconds(v, { sport: 'swim', unitSystem: 'imperial' });
    }
    const m = Math.floor(sec / 60), s = Math.round(sec % 60);
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
  };
  const unitLabel = isSwim ? paceUnitShort(unitSystem, 'swim') : isRun ? paceUnitShort(unitSystem, 'run') : 'W';
  // Round steps — 1:20, 1:25, 1:30 — with the fast end at the top. Five equal
  // slices of whatever the range happened to be produced 1:15, 1:28, 1:40.
  const yTicks = chartStep
    ? axisLabelValues(chartMin, chartMax, chartStep)
    : Array.from({ length: 5 }, (_, i) => (
      isInverted ? chartMin + (range * i) / 4 : chartMax - (range * i) / 4
    ));
  const tickTop = (v) => (isInverted
    ? (v - chartMin) / range
    : (chartMax - v) / range) * CHART_H;

  // ── Elevation outline ────────────────────────────────────────────────────────
  const hasElevation = laps.some(l =>
    Number(l.total_ascent ?? l.totalAscent ?? 0) > 0 ||
    (l.start_altitude != null && !isNaN(Number(l.start_altitude)))
  );

  // The denominator for ALL x-positions must be the SAME total the bars use
  // (sum of lap weights = total distance for run/swim, total duration for bike).
  // Using the raw max of the record axis instead would stretch/shift the
  // elevation relative to the bars whenever record time ≠ Σ lap durations.
  const totalElevW = entries.reduce((s, e) => s + (e.weight || 0), 0) || 1;

  let elevPathD = null;

  // Same vertical axis as the bars. The bottom of the chart is the lowest
  // point, the top is the highest, with a little air above the peak — the
  // 35% shrink used to leave the hill floating in the middle of the frame.
  const elevationY = (alt, lo, hi) => {
    const span = Math.max(hi - lo, 1);
    const max = hi + span * 0.08;
    return ((max - alt) / (max - lo)) * CHART_H;
  };

  // ── Preferred: detailed elevation from raw records, mapped through the SAME
  //    cumulative-weight x-axis as the bars so the terrain sits under the right
  //    laps (and shows real within-lap shape, not just straight lines).
  if (Array.isArray(records) && records.length > 0) {
    const altRecs = records.filter(r => r.altitude != null);
    if (altRecs.length >= 4) {
      const altValues = altRecs.map(r => r.altitude);
      const altMin = Math.min(...altValues);
      const altMax = Math.max(...altValues);
      if (altMax - altMin >= 1) {
        // Put every record on the SAME axis the bars use. The bars are laid out
        // by cumulative lap weight (distance for run/swim, moving time for bike),
        // so a record's x is found by locating which lap it fell in and
        // interpolating within that lap's bar slot. The previous version drew the
        // terrain on a linear elapsed-time axis normalised to the record extent,
        // which drifts away from the weight-based bars whenever a lap's elapsed
        // span ≠ its bar weight (stops, moving time) — the visible misalignment.
        const useDist = (isRun || isSwim);
        // Bar-edge x (0..100), one per lap boundary, from the exact weights the
        // bars render with — barEdges[i]..barEdges[i+1] is lap i's slot.
        const barEdges = [0];
        { let c = 0; for (const e of entries) { c += capWeight(e.weight); barEdges.push((c / totalWeight) * 100); } }
        // Lap boundaries in the record's own dimension, so records bucket into
        // the right lap: distance for run/swim, elapsed seconds for bike.
        const lapCum = [0];
        { let c = 0; for (const l of laps) { c += Math.max(0, useDist ? Number(l.distance || l.totalDistance || 0) : Number(l.elapsed_time || lapMovingSecs(l) || 0)); lapCum.push(c); } }
        const t0ms = altRecs[0].timestamp != null ? new Date(altRecs[0].timestamp).getTime() : NaN;
        const recVal = useDist
          ? (r) => Number(r.distance ?? 0)
          : altRecs[0].timeFromStart != null
            ? (r) => Number(r.timeFromStart ?? 0)
            : (!isNaN(t0ms) ? (r) => (new Date(r.timestamp).getTime() - t0ms) / 1000 : (_r, i) => i);
        const xForVal = (v) => {
          let i = 0;
          while (i < laps.length - 1 && v > lapCum[i + 1]) i += 1;
          const seg = (lapCum[i + 1] - lapCum[i]) || 1;
          const f = Math.max(0, Math.min(1, (v - lapCum[i]) / seg));
          return barEdges[i] + f * (barEdges[i + 1] - barEdges[i]);
        };
        const step = Math.max(1, Math.floor(altRecs.length / 300));
        const sampled = altRecs.filter((_, i) => i % step === 0 || i === altRecs.length - 1);
        const clamp = (v) => Math.max(0, Math.min(100, v));
        const pts = sampled.map((r, si) => {
          const x = clamp(xForVal(recVal(r, si * step))).toFixed(1);
          const y = elevationY(r.altitude, altMin, altMax).toFixed(1);
          return `${x},${y}`;
        });
        const firstX = pts[0].split(',')[0];
        const lastX = pts[pts.length - 1].split(',')[0];
        elevPathD = `M ${pts[0]} ${pts.slice(1).map(p => `L ${p}`).join(' ')} L ${lastX},${CHART_H} L ${firstX},${CHART_H} Z`;
      }
    }
  }

  // ── Fallback: coarse lap-level elevation (one point per lap) when records
  //    aren't available. Already aligned (uses the same cumulative weight).
  if (!elevPathD && hasElevation) {
    let alts;
    const firstSA = Number(laps[0]?.start_altitude ?? NaN);
    if (!isNaN(firstSA)) {
      alts = laps.map(l => Number(l.start_altitude ?? 0));
      alts.push(Number(laps[laps.length - 1]?.end_altitude ?? alts[alts.length - 1]));
    } else {
      let cum = 0;
      alts = [0, ...laps.map(l => {
        cum += Number(l.total_ascent ?? l.totalAscent ?? 0) - Number(l.total_descent ?? l.totalDescent ?? 0);
        return cum;
      })];
    }
    const altMin = Math.min(...alts);
    const altMax = Math.max(...alts);
    if (altMax - altMin >= 2) {
      let cumW = 0;
      const pts = alts.map((alt, i) => {
        const x = (cumW / totalElevW * 100).toFixed(1);
        if (i < entries.length) cumW += entries[i].weight;
        const y = elevationY(alt, altMin, altMax).toFixed(1);
        return `${x},${y}`;
      });
      const lastX = (cumW / totalElevW * 100).toFixed(1);
      elevPathD = `M ${pts[0]} ${pts.slice(1).map(p => `L ${p}`).join(' ')} L ${lastX},${CHART_H} L 0,${CHART_H} Z`;
    }
  }

  // Selected header data
  const sel       = selectedLap != null ? laps[selectedLap] : null;
  const selEnt    = selectedLap != null ? entries[selectedLap] : null;
  const selPace   = selEnt?.value ? `${fmtTick(selEnt.value)} ${unitLabel}` : null;
  const selLapNum = sel ? (sel.lapNumber ?? (selectedLap + 1)) : null;
  const selDistStr = selEnt && selEnt.dist > 0
    ? formatDistance(selEnt.dist, unitSystem).formatted
    : null;
  const selDurStr = sel ? (() => {
    const d = lapMovingSecs(sel);
    return d > 0 && d < 60 ? `${Math.round(d)}s` : fmtLapClock(d);
  })() : null;

  // Everything else the lap recorded — speed, NP, max power, HR, cadence,
  // elevation, IF, lap TSS, lactate — whichever of them the file actually has.
  const selStats = sel
    ? lapDetailStats(sel, {
      movingSecs: lapMovingSecs(sel),
      unitSystem, sport, isStravaActivity, isRun, isSwim,
    })
    : [];

  const handleChartScroll = () => {};

  return (
    <div className="px-4 pb-2">
      {/* Header row */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 px-3 py-2 bg-gray-50 rounded-lg flex-1 mr-2 min-h-[30px]">
          {sel != null ? (
            <>
              <span className="text-xs font-bold text-gray-900">{t('lapChart.lapN', { n: selLapNum })}</span>
              <span className="text-gray-300 text-xs">·</span>
              <span className="text-xs font-semibold text-gray-600">{selDurStr}</span>
              {selDistStr && <><span className="text-gray-300 text-xs">·</span><span className="text-xs text-gray-500">{selDistStr}</span></>}
              {selPace && <><span className="text-gray-300 text-xs">·</span><span className="text-xs font-semibold" style={{ color }}>{selPace}</span></>}
              {/* Everything else the lap knows. Labelled, because "355 W · 39.7
                  km/h · 80 rpm · 142 bpm" read as a run-on line of numbers. */}
              {selStats.map(([label, value]) => (
                <span key={label} className="inline-flex items-baseline gap-1 text-[11px] leading-none">
                  <span className="text-gray-400 uppercase tracking-wide font-semibold">{label}</span>
                  <span className="text-gray-700 font-semibold tabular-nums">{value}</span>
                </span>
              ))}
            </>
          ) : (
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">
              {isSwim ? t('lapChart.lapsPace', { unit: paceUnitShort(unitSystem, 'swim') }) : isRun ? t('lapChart.lapsPace', { unit: paceUnitShort(unitSystem, 'run') }) : isBike ? t('lapChart.lapsPower') : t('common:metrics.laps')}
            </span>
          )}
        </div>
        {selectedLap != null && (
          <button
            onClick={() => onSelectLap(null)}
            className="flex-shrink-0 text-[10px] px-2 py-1.5 rounded-lg bg-gray-100 text-gray-500 hover:bg-gray-200 font-semibold leading-none transition-colors"
          >
            {t('lapChart.deselect')}
          </button>
        )}
      </div>

      <div className="relative">
        {/* Bars — full width; scroll horizontally when zoomed. The Y-axis
            labels float on top (rendered after this block) so the bars stay
            full-width and slide BEHIND the labels as you scroll — like Strava. */}
        <div
          ref={chartScrollRef}
          className="w-full"
          style={{ overflowX: isZoomed ? 'auto' : 'hidden', overflowY: 'hidden' }}
          onScroll={handleChartScroll}
        >
          <div
            style={{
              position: 'relative',
              height: CHART_H + X_LABEL_H,
              /* When zoomed: at least zoomedTotalW px wide so every bar has
                 room; minWidth:100% ensures it still fills the container when
                 there are few laps (non-zoomed path). */
              width: isZoomed ? Math.max(zoomedTotalW, 0) : '100%',
              minWidth: '100%',
            }}
          >
            {/* Dashed session-average reference line (Strava-style) */}
            {showAvgLine && (
              <div style={{
                position: 'absolute', left: 0, right: 0,
                top: avgLineTop, height: 0,
                borderTop: `1.5px dashed ${solidBarColor(color)}`,
                zIndex: 3, pointerEvents: 'none',
              }} />
            )}
            {/* Elevation background — emerald green fill behind bars */}
            {elevPathD && (
              <svg
                viewBox={`0 0 100 ${CHART_H}`}
                preserveAspectRatio="none"
                /* Offset by the Y-axis spacer so the elevation lines up with the
                   bars (which start after that spacer), not 38px to the left. */
                style={{ position: 'absolute', top: 0, left: Y_AXIS_W, width: `calc(100% - ${Y_AXIS_W}px)`, height: CHART_H, pointerEvents: 'none', zIndex: 1, opacity: 0.55 }}
              >
                <defs>
                  <linearGradient id="lapElevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.55" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.08" />
                  </linearGradient>
                </defs>
                <path d={elevPathD} fill="url(#lapElevGrad)" />
              </svg>
            )}
            {/* Bars */}
            <div
              className="flex items-end"
              style={{
                height: CHART_H + X_LABEL_H,
                gap: 1,
                width: '100%',
                position: 'relative',
                zIndex: 2,
              }}
            >
            {/* Left spacer = Y-axis label width, so the first lap clears the
                floating axis labels and can be scrolled fully into view when
                zoomed (otherwise lap 1 hides behind the labels). */}
            <div style={{ flex: `0 0 ${Y_AXIS_W}px`, height: 1 }} />
            {entries.map((ent, i) => {
              const isSelected = selectedLap === i;
              const barH = getBarH(ent.value);

              // Intensity-based color shading — all bars keep some transparency
              // so the elevation background always shows through.
              const hasLactate = ent.lactate != null && !isNaN(ent.lactate);
              let barBg;
              if (ent.isPause) {
                barBg = isSelected ? color + '77' : '#D1D5DBcc';
              } else if (hasLactate) {
                barBg = isSelected ? '#7c3aedcc' : '#a78bfaaa';
              } else {
                const dimmed = selectedLap != null && !isSelected;
                // One colour for the set. Light enough that the elevation
                // hill shows through the bar, still opaque enough to read
                // the pace off the height.
                const alpha = isSelected ? 'e6' : dimmed ? '73' : 'b3';
                barBg = solidBarColor(color) + alpha;
              }

              // Use the CAPPED weight for layout so one giant lap can't push
              // the rest of the row into a 2-pixel hairline. Raw `ent.weight`
              // is still preserved for tooltips, scroll-to-lap math (above)
              // and any downstream consumers that care about actual time/dist.
              const layoutWeight = capWeight(ent.weight);
              const itemStyle = { flex: `${layoutWeight} 0 0px`, minWidth: ent.isPause ? 0 : 2, height: CHART_H + X_LABEL_H, transition: 'flex-basis 0.25s ease' };

              return (
                <div
                  key={i}
                  className="flex flex-col cursor-pointer select-none"
                  style={itemStyle}
                  onClick={() => onSelectLap(isSelected ? null : i)}
                >
                  {/* ── Bar area — exactly CHART_H tall, bar grows from the bottom ── */}
                  <div style={{ height: CHART_H, position: 'relative', width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
                  {ent.isPause ? (
                      <div style={{ width: 3, height: 3, borderRadius: '50%', backgroundColor: barBg, marginBottom: 2 }} />
                  ) : (
                      <div style={{ position: 'relative', width: '100%' }}>
                        {hasLactate && (
                    <div style={{
                            position: 'absolute', bottom: barH + 2, left: 0, right: 0,
                            textAlign: 'center', fontSize: 8, fontWeight: 800,
                            color: '#7c3aed', lineHeight: 1, pointerEvents: 'none',
                          }}>
                            {ent.lactate.toFixed(1)}
                          </div>
                        )}
                        <div style={{
                      width: '100%',
                      height: barH,
                      backgroundColor: barBg,
                      borderRadius: '10px 10px 0 0',
                          boxShadow: isSelected ? `0 0 0 2px ${hasLactate ? '#7c3aed' : color}, 0 2px 8px ${hasLactate ? '#7c3aed' : color}60` : undefined,
                      transition: 'height 0.2s ease, opacity 0.15s ease',
                          position: 'relative', overflow: 'hidden',
                        }}>
                          {hasLactate && (
                            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: '#5b21b6', borderRadius: '3px 3px 0 0' }} />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  {/* ── X-axis indicator — sits in its own X_LABEL_H strip below ── */}
                  <div className="relative w-full flex items-center justify-center flex-shrink-0" style={{ height: X_LABEL_H }}>
                    {isSelected && (
                      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full" style={{ width: 6, height: 3, backgroundColor: color }} />
                    )}
                  </div>
                </div>
              );
            })}
            </div>{/* end flex items-end bars */}
          </div>{/* end relative elevation wrapper */}
        </div>{/* end scroll container */}
        {/* Y-axis labels — float above the scrolling bars (Strava-style). A
            soft white gradient keeps them legible over the bars underneath. */}
        <div
          className="absolute left-0 top-0 pointer-events-none"
          style={{
            width: Y_AXIS_W, height: CHART_H + X_LABEL_H, zIndex: 5,
            background: 'linear-gradient(to right, rgba(var(--lc-glass-rgb),0.9) 55%, rgba(var(--lc-glass-rgb),0))',
          }}
        >
          {yTicks.map((v) => {
            const top = tickTop(v);
            const shift = top < 8 ? 'translateY(0)' : top > CHART_H - 8 ? 'translateY(-100%)' : 'translateY(-50%)';
            return (
              <span key={v} className="absolute left-0 text-[12px] font-semibold text-slate-600 leading-none select-none tabular-nums"
                style={{ top: `${top}px`, transform: shift }}>
                {fmtTick(v)}
              </span>
            );
          })}
          <span className="absolute left-0 text-[12px] font-semibold text-slate-500 leading-none select-none" style={{ top: CHART_H + 4 }}>{unitLabel}</span>
        </div>
      </div>{/* end relative wrapper */}
    </div>
  );
}

// ─── Activity Full Modal ──────────────────────────────────────────────────────
// Standalone Category picker — drops into both the desktop and mobile modal.
function CategoryPicker({ value, onChange }) {
  const { t } = useTranslation('calendar');
  const { categories, getCategoryStyle } = useCategories();
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState(null);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);

  /**
   * Where the list goes, measured from the button.
   *
   * It used to be an absolutely positioned box inside the card, which on a
   * phone meant it was clipped by whatever scrolled around it: the picker sits
   * near the bottom of the activity sheet, so the list opened off the end of
   * the page with half the categories unreachable and no way to scroll them.
   *
   * Now it floats above everything and takes the side with more room, opening
   * upward when it is near the bottom. Whatever height is left over after a
   * margin becomes its own scroll area, so a long list of categories always
   * ends somewhere the thumb can reach.
   */
  const placePanel = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const GAP = 6;
    const MARGIN = 12;
    const width = Math.min(240, vw - MARGIN * 2);
    const below = vh - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    const openUp = below < 200 && above > below;
    // Right-aligned to the button, then pulled back inside the viewport.
    const left = Math.max(MARGIN, Math.min(r.right - width, vw - width - MARGIN));
    setPanelPos(openUp
      ? { left, bottom: vh - r.top + GAP, width, maxHeight: Math.max(160, above) }
      : { left, top: r.bottom + GAP, width, maxHeight: Math.max(160, below) });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    placePanel();
    // The sheet under it scrolls; the panel is fixed, so it has to follow.
    const onMove = () => placePanel();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, placePanel]);
  // `click` (not mousedown) so we run AFTER the option button's onClick has
  // already fired — otherwise on iOS the synthesised mousedown was closing
  // the panel before the tap registered on a child button, and the picked
  // category never made it through.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, [open]);

  const current = categories.find(c => c.id === value);

  // One handler for both mouse and touch so iOS never has to wait for the
  // synthesised click. stopPropagation prevents the outside-click listener
  // above from running before our state updates land.
  const pick = (e, nextValue) => {
    e?.stopPropagation?.();
    e?.preventDefault?.();
    onChange(nextValue);
    setOpen(false);
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors hover:bg-gray-50"
        style={current ? { ...getCategoryStyle(current.id), borderStyle: 'solid' } : { borderColor: 'var(--lc-line-200)', color: 'var(--lc-text-400)', borderStyle: 'dashed' }}
      >
        {current ? (
          <>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: current.color }} />
            {tc(current.label)}
          </>
        ) : (
          <>
            <span className="w-2 h-2 rounded-full border border-gray-300" />
            {t('category.set')}
          </>
        )}
        <svg className="w-3 h-3 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && panelPos && ReactDOM.createPortal(
        <>
          {/* A tap anywhere else closes it. On a phone the list floats over
              the page, so there is no edge of a card to tap past.

              Above the activity modal, not merely above the page: the picker
              only ever opens from inside that modal, and the modal and this
              share a portal root. At a lower layer the list rendered behind
              it — invisible, and with the modal swallowing every tap meant
              for it, indistinguishable from a picker that had stopped
              opening at all. */}
          {/* pointerEvents: the portal root is `pointer-events: none` so the
              rest of the app stays clickable through it, and that inherits.
              Every child of it has to hand its own taps back. */}
          <div className="fixed inset-0 z-[10050]"
               style={{ background: 'rgba(15,23,42,.18)', pointerEvents: 'auto' }}
               onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div
            className="fixed z-[10051] bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-y-auto overscroll-contain"
            style={{ ...panelPos, pointerEvents: 'auto', WebkitOverflowScrolling: 'touch' }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => pick(e, null)}
              onTouchEnd={(e) => pick(e, null)}
              className="w-full px-3.5 py-2.5 text-left text-[13px] text-gray-500 hover:bg-gray-50 flex items-center gap-2.5 touch-manipulation"
              style={{ WebkitTapHighlightColor: 'transparent' }}
            >
              <span className="w-2.5 h-2.5 rounded-full border border-gray-300" />
              <span>{t('category.none')}</span>
            </button>
            <div className="border-t border-gray-100" />
            {categories.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={(e) => pick(e, c.id)}
                onTouchEnd={(e) => pick(e, c.id)}
                className={`w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-gray-50 touch-manipulation ${value === c.id ? 'bg-gray-50 font-bold' : 'text-gray-700'}`}
                style={{ WebkitTapHighlightColor: 'transparent' }}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                <span>{tc(c.label)}</span>
              </button>
            ))}
          </div>
        </>,
        document.getElementById('app-modal-root') || document.body,
      )}
    </div>
  );
}

// Stable row shell for Planned | Completed grid — must live at module scope so
// React doesn't remount inputs on every parent re-render (mobile keyboard drop).
function PlannedVsCompletedRow({ label, labelCol, plannedInput, children, accent, compact = false }) {
  return (
    <div
      className={`grid items-center ${compact ? 'gap-1 py-0.5' : 'gap-2 py-1.5'}`}
      style={{ gridTemplateColumns: `${labelCol} 1fr 1fr` }}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wide leading-tight" style={{ color: accent || 'var(--lc-text-500)' }}>{label}</div>
      <div>{plannedInput || <div className="text-sm text-gray-300 text-right pr-1">—</div>}</div>
      <div>{children}</div>
    </div>
  );
}

// Small dropdown filter for the calendar toolbar — choose a category and
// hide every activity that isn't tagged with it (or leave "All" to keep them).
function CalendarCategoryFilter({ value, onChange, activities }) {
  const { t } = useTranslation('calendar');
  const { categories, getCategoryStyle } = useCategories();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const counts = useMemo(() => {
    const m = new Map();
    (activities || []).forEach(a => { if (a.category) m.set(a.category, (m.get(a.category) || 0) + 1); });
    return m;
  }, [activities]);

  const active = value && value !== 'all' ? categories.find(c => c.id === value) : null;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex items-center gap-1 px-2 md:px-2.5 py-1 md:py-1.5 rounded-lg md:rounded-xl text-sm font-semibold border transition-all bg-white text-gray-500 border-gray-200 hover:bg-gray-50"
        style={active ? { ...getCategoryStyle(active.id), borderStyle: 'solid' } : {}}
      >
        {active ? (
          <>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: active.color }} />
            <span>{tc(active.label)}</span>
          </>
        ) : (
          <span>{t('category.categories')}</span>
        )}
        <svg className="w-3 h-3 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="absolute right-0 mt-1 z-50 w-48 bg-white rounded-xl shadow-lg border border-gray-100 overflow-hidden">
          <button
            type="button"
            onClick={() => { onChange('all'); setOpen(false); }}
            className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-gray-50 ${value === 'all' ? 'bg-gray-50 font-bold text-gray-900' : 'text-gray-600'}`}
          >
            <span>{t('category.all')}</span>
            <span className="ml-auto text-[10px] text-gray-400">{activities?.length || 0}</span>
          </button>
          <div className="border-t border-gray-100" />
          {categories.map(c => {
            const n = counts.get(c.id) || 0;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => { onChange(c.id); setOpen(false); }}
                disabled={n === 0}
                className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2 ${n === 0 ? 'opacity-40 cursor-not-allowed' : 'hover:bg-gray-50'} ${value === c.id ? 'bg-gray-50 font-bold' : 'text-gray-700'}`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.color }} />
                <span>{tc(c.label)}</span>
                <span className="ml-auto text-[10px] text-gray-400">{n}</span>
              </button>
            );
          })}
          {/* Settings shortcut — opens the CategoryManager directly so the
              user can add / rename / re-colour categories without hunting
              for the right tab in Settings. Anchor (not Link) because we
              don't import react-router here; full-document navigation is
              fine for a one-shot jump into Settings. */}
          <div className="border-t border-gray-100" />
          <a
            href="/settings?tab=categories"
            onClick={() => setOpen(false)}
            className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-gray-50 text-primary font-medium"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M12 5v14M5 12h14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t('category.setup')}</span>
          </a>
        </div>
      )}
    </div>
  );
}

// ─── CompareContent ───────────────────────────────────────────────────────────
const COMPARE_STEP_COLORS = { warmup:'#fbbf24', work:'var(--lc-brand-ink-2)', recovery:'#6ee7b7', cooldown:'#38bdf8', rest:'var(--lc-line-300)' };
const COMPARE_STEP_BG     = { warmup:'#fef3c7', work:'var(--lc-brand-tint-2)', recovery:'#d1fae5', cooldown:'var(--lc-sky-tint-2)', rest:'var(--lc-fill-100)' };
const COMPARE_STEP_TEXT   = { warmup:'var(--lc-amber-ink-2)', work:'#3730a3', recovery:'var(--lc-green-ink-3)', cooldown:'#0369a1', rest:'var(--lc-text-600)' };
const COMPARE_TYPE_LABELS = { warmup:'Warm-up', work:'Work', recovery:'Recovery', cooldown:'Cool-down', rest:'Rest' };


function CompareLapTable({ laps, isBike, isRun, isSwim, workOnly, unitSystem = 'metric' }) {
  const { t } = useTranslation('calendar');
  if (!Array.isArray(laps) || laps.length === 0) return (
    <div className="text-[10px] text-gray-400 italic px-1 py-2">{t('compare.noLaps')}</div>
  );
  const fmtSec = s => {
    if (!s || s <= 0) return '—';
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = Math.round(s%60);
    return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
  };
  const fmtDistCol = lap => {
    const d = Number(lap.distance || lap.totalDistance || 0);
    if (!d) return '—';
    return formatDistance(d, unitSystem).formatted;
  };
  const fmtPace = lap => {
    const moving = lapMovingSecs(lap);
    const dist = Number(lap.distance || lap.totalDistance || 0);
    const pow  = Number(lap.average_watts || lap.avgPower || 0);
    if (isBike) return pow > 0 ? `${Math.round(pow)} W` : '—';
    if (isRun && dist > 0 && moving > 0) return formatPaceFromDistanceAndDuration(dist, moving, unitSystem, 'run');
    if (isSwim && dist > 0 && moving > 0) return formatPaceFromDistanceAndDuration(dist, moving, unitSystem, 'swim');
    return '—';
  };
  const tableSport = isBike ? 'bike' : isRun ? 'run' : isSwim ? 'swim' : 'bike';
  const lapTypes = classifyLaps(laps, tableSport);
  const rows = laps.map((lap, i) => ({ lap, i, type: lapTypes[i] }))
    .filter(({ type }) => !workOnly || type === 'work');

  return (
    <table className="w-full text-[10px] border-collapse">
      <thead>
        <tr className="border-b border-gray-100">
          <th className="text-left font-bold text-gray-400 py-1 pr-1 w-5">#</th>
          <th className="text-left font-bold text-gray-400 py-1 pr-1">{t('common:people.type')}</th>
          <th className="text-right font-bold text-gray-400 py-1 pr-1">{t('common:metrics.time')}</th>
          {(isRun || isSwim) && <th className="text-right font-bold text-gray-400 py-1 pr-1">{t('cols.dist')}</th>}
          <th className="text-right font-bold text-gray-400 py-1 pr-1">{isBike ? t('common:metrics.power') : t('common:metrics.pace')}</th>
          <th className="text-right font-bold text-gray-400 py-1"><HeartIcon className="w-3 h-3 inline" /></th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ lap, i, type }) => {
          const hr = Number(lap.average_heartrate || lap.avgHeartRate || lap.heartRate || 0);
          const dur = lapMovingSecs(lap);
          const color  = COMPARE_STEP_COLORS[type] || 'var(--lc-text-500)';
          const bg     = COMPARE_STEP_BG[type]     || 'var(--lc-fill-50)';
          const txtCol = COMPARE_STEP_TEXT[type]   || 'var(--lc-text-700)';
          const label  = COMPARE_TYPE_LABELS[type] ? t(`lapTypes.${type}`) : type;
          return (
            <tr key={i} style={{ backgroundColor: bg }} className="border-b border-white">
              <td className="py-0.5 pr-1 font-bold tabular-nums" style={{ color: txtCol }}>{i+1}</td>
              <td className="py-0.5 pr-1">
                <span className="inline-flex items-center gap-0.5 font-semibold" style={{ color: txtCol }}>
                  <span className="w-1.5 h-1.5 rounded-full inline-block flex-shrink-0" style={{ backgroundColor: color }} />
                  {label}
                </span>
              </td>
              <td className="py-0.5 pr-1 text-right tabular-nums text-gray-700">{fmtSec(dur)}</td>
              {(isRun || isSwim) && <td className="py-0.5 pr-1 text-right tabular-nums text-gray-600">{fmtDistCol(lap)}</td>}
              <td className="py-0.5 pr-1 text-right tabular-nums font-semibold" style={{ color: txtCol }}>{fmtPace(lap)}</td>
              <td className="py-0.5 text-right tabular-nums text-gray-600">{hr > 0 ? hr : '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function WorkLapCompareTable({ currentLaps, results, isBike, isRun, isSwim, unitSystem = 'metric' }) {
  const { t } = useTranslation('calendar');
  const [showAllRows, setShowAllRows] = useState(false);
  const sessions = [
    { label: t('compare.thisCol'), laps: currentLaps, isRef: true },
    ...results.map(r => ({
      label: r.date ? new Date(r.date).toLocaleDateString(getLocale('en-US'), { day: 'numeric', month: 'short' }) : '?',
      year: r.date ? new Date(r.date).toLocaleDateString(getLocale('en-US'), { year: '2-digit' }) : '',
      laps: Array.isArray(r.laps) ? r.laps : [], isRef: false, id: r.id,
    })),
  ];

  const fmtTime = (lap) => {
    const s = lapMovingSecs(lap);
    return s > 0 ? fmtLapClock(s) : null;
  };
  const fmtDist = (lap) => {
    const d = Number(lap.distance || lap.totalDistance || 0);
    if (!d) return null;
    return formatDistance(d, unitSystem).formatted;
  };
  // The number the row is about: watts, or the pace in the athlete's unit.
  // `raw` is kept comparable across sessions (W, or seconds per unit).
  const primary = (lap) => {
    const dur  = lapMovingSecs(lap);
    const dist = Number(lap.distance || lap.totalDistance || 0);
    const pow  = Number(lap.average_watts || lap.avgPower || 0);
    if (isBike) return pow > 0 ? { text: `${Math.round(pow)} W`, raw: pow, lowerIsBetter: false } : null;
    if ((isRun || isSwim) && dist > 0 && dur > 0) {
      const sec = paceSecondsFromDistanceAndDuration(dist, dur, unitSystem, isSwim ? 'swim' : 'run');
      return sec ? { text: formatPaceSeconds(sec, unitSystem, isSwim ? 'swim' : 'run'), raw: sec, lowerIsBetter: true } : null;
    }
    return null;
  };
  const fmtHr = lap => { const h = Number(lap.average_heartrate || lap.avgHeartRate || lap.heartRate || 0); return h > 0 ? `${Math.round(h)}` : null; };

  const tableSport = isBike ? 'bike' : isRun ? 'run' : isSwim ? 'swim' : 'bike';
  const sessWorkLaps = sessions.map(s => {
    const types = classifyLaps(s.laps, tableSport);
    return s.laps.map((lap, i) => ({ lap, origIdx: i, type: types[i] }))
                 .filter(({ type }) => type === 'work');
  });
  const maxWork = Math.max(...sessWorkLaps.map(w => w.length), 0);
  // The rows this session has are the comparison; a compared ride's extra
  // laps are rows of dashes and used to run to the bottom of the screen.
  // They stay behind "Show more", as does anything past ten laps.
  const thisCount = sessWorkLaps[0].length;
  const defaultRows = Math.min(maxWork, Math.max(1, Math.min(thisCount || 5, 10)));
  const rowCount = showAllRows ? maxWork : defaultRows;
  if (maxWork === 0) return null;

  // How each lap compares with the same lap of this session: a small signed
  // difference, green when it is the better of the two.
  const delta = (mine, ref) => {
    if (!mine || !ref) return null;
    const d = mine.raw - ref.raw;
    if (Math.abs(d) < (isBike ? 1 : 1)) return { text: '=', good: null };
    const good = mine.lowerIsBetter ? d < 0 : d > 0;
    const text = isBike
      ? `${d > 0 ? '+' : '−'}${Math.round(Math.abs(d))} W`
      : `${d > 0 ? '+' : '−'}${Math.round(Math.abs(d))} s`;
    return { text, good };
  };

  return (
    <div className="mt-3 rounded-2xl bg-white overflow-hidden" style={{ boxShadow: '0 0 0 0.5px rgba(60,60,67,0.14)' }}>
      <div className="px-3 py-2.5 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-gray-900">{t('compare.workLapsTitle')}</span>
        <span className="text-[10.5px] text-gray-400">{isBike ? t('compare.workLapsSubWatts') : t('compare.workLapsSubPace')}</span>
      </div>
      <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
        <table className="border-collapse text-[11px]" style={{ minWidth: '100%' }}>
          <thead>
            <tr className="border-b border-gray-100">
              <th className="sticky left-0 z-10 bg-white text-left font-semibold text-gray-400 py-1.5 pl-3 pr-2 text-[10px] uppercase tracking-wide">{t('common:metrics.lap')}</th>
              {sessions.map((sess, si) => (
                <th key={si} className={`text-right font-semibold py-1.5 px-2 whitespace-nowrap ${sess.isRef ? 'text-blue-600' : 'text-gray-600'}`} style={{ minWidth: 76 }}>
                  <div>{sess.label}</div>
                  {!sess.isRef && <div className="text-[9px] font-medium text-gray-400">{sess.year ? `’${sess.year}` : ''}</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }, (_, wi) => {
              const ref = sessWorkLaps[0][wi] ? primary(sessWorkLaps[0][wi].lap) : null;
              return (
                <tr key={wi} className="border-b border-gray-50 last:border-0">
                  <td className="sticky left-0 z-10 bg-white py-2 pl-3 pr-2 align-top">
                    <div className="font-semibold text-gray-800 tabular-nums">{wi + 1}</div>
                  </td>
                  {sessWorkLaps.map((workLaps, si) => {
                    const entry = workLaps[wi];
                    if (!entry) return <td key={si} className="text-right text-gray-300 py-2 px-2 align-top">—</td>;
                    const p  = primary(entry.lap);
                    const hr = fmtHr(entry.lap);
                    const isRef = sessions[si].isRef;
                    const d  = isRef ? null : delta(p, ref);
                    // Each lap's own clock: the same lap is rarely the same length in two sessions.
                    const when = [fmtTime(entry.lap), (isRun || isSwim) ? fmtDist(entry.lap) : null].filter(Boolean).join(' · ');
                    return (
                      <td key={si} className="text-right py-2 px-2 align-top whitespace-nowrap">
                        <div className={`text-[12px] font-semibold tabular-nums ${isRef ? 'text-blue-700' : 'text-gray-800'}`}>{p ? p.text : '—'}</div>
                        {/* The difference sits right under the number it belongs to; heart rate follows. */}
                        <div className="text-[10px] tabular-nums text-gray-400">
                          {d ? <span className={`font-semibold ${d.good == null ? 'text-gray-400' : d.good ? 'text-emerald-600' : 'text-rose-500'}`}>{d.text}</span> : null}
                          {d && hr ? ' · ' : ''}
                          {hr ? `${hr} bpm` : ''}
                        </div>
                        {when ? <div className="text-[9.5px] tabular-nums text-gray-400">{when}</div> : null}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {maxWork > defaultRows && (
        <button
          type="button"
          onClick={() => setShowAllRows((v) => !v)}
          className="w-full py-2 text-[11px] font-semibold text-blue-600 border-t border-gray-50 active:bg-gray-50"
        >
          {showAllRows ? t('compare.showFewerLaps') : t('compare.showMoreLaps', { count: maxWork - defaultRows })}
        </button>
      )}
    </div>
  );
}

function CompareContent({ merged, athleteId, onOpen }) {
  const { t } = useTranslation('calendar');
  const { user: authUser } = useAuth() || {};
  const unitSystem = userUnitSystem(authUser);
  const hasTitle    = !!(merged?.titleManual || (merged?.title && String(merged.title).trim()));
  const hasCategory = !!(merged?.category);
  const hasLactate  = Number(merged?.lactate) > 0;
  const sport       = String(merged?.sport || '');
  const isBike = /bike|cycling|ride/i.test(sport);
  const isRun  = /run/i.test(sport);
  const isSwim = /swim/i.test(sport);
  const normSport = isBike ? 'bike' : isRun ? 'run' : isSwim ? 'swim' : 'bike';

  const currentTitleStr = String(merged?.titleManual || merged?.title || merged?.name || '').trim();
  const hasDistinctTitle = distinctiveTitleTokens(currentTitleStr).length > 0;
  const hasLapsForCompare = Array.isArray(merged?.laps) && merged.laps.length > 0;

  const [activeFilters, setActiveFilters] = useState(() => {
    const init = [];
    if (hasTitle && hasDistinctTitle) init.push('title');
    if (hasCategory) init.push('category');
    if (hasLactate) init.push('lactate');
    if (hasLapsForCompare || isGenericTitle(currentTitleStr)) init.push('structure');
    return init.length ? init : ['structure'];
  });
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);
  const [workOnly, setWorkOnly] = useState(false); // every lap, until the athlete asks for work only
  const [expandedCards, setExpandedCards] = useState({});
  // Which lap is picked in which card's chart — LapChart shows the lap's
  // numbers in its header once one is. Cards used to swallow the tap.
  const [pickedLaps, setPickedLaps] = useState({});
  const pickLap = (cardId, idx) => setPickedLaps((prev) => ({ ...prev, [cardId]: idx }));
  // One stable scroll ref per card, so a zoomed chart can centre the lap.
  const lapScrollRefs = useRef({});
  const lapScrollRef = (cardId) => {
    if (!lapScrollRefs.current[cardId]) lapScrollRefs.current[cardId] = { current: null };
    return lapScrollRefs.current[cardId];
  };
  // Session-progress chart state
  const [metric, setMetric]           = useState('power');
  const [hideWarmCool, setHideWarmCool] = useState(false);
  const [highlightId, setHighlightId]  = useState(null);
  const [hiddenSessions, setHiddenSessions] = useState(new Set());
  // Edit training form
  const [editTarget, setEditTarget]   = useState(null); // training to open in form

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const currentLaps = useMemo(() => Array.isArray(merged?.laps) ? merged.laps : [], [merged?.laps]);

  // Similarity helpers — used to rank fetched results
  const currentDurSec = Number(merged?.duration || merged?.elapsed_time || merged?.totalElapsedTime || 0);
  const currentWorkLapCount = useMemo(() => {
    const types = classifyLaps(currentLaps, normSport);
    return types.filter((t) => t === 'work').length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLaps, normSport]);

  // Title token-overlap helper: only DISTINCTIVE words (skips generic
  // auto-generated labels like "Morning Ride" / "Afternoon Run" via stopwords).
  const currentTitle      = currentTitleStr;
  const currentCategory   = merged?.category || null;
  const currentTokens     = useMemo(() => new Set(distinctiveTitleTokens(currentTitle)), [currentTitle]);
  const currentTitleGeneric = useMemo(() => isGenericTitle(currentTitle), [currentTitle]);
  const currentDistM      = Number(merged?.distance || merged?.totalDistance || 0);

  const similarityScore = useCallback((r) => {
    let score = 0;

    // ── Title match — strongest signal that this is the same workout, BUT
    //    only when the title is meaningful. Auto-generated names ("Morning
    //    Ride", "Afternoon Run", "Ride"…) carry no signal, so a generic title
    //    on either side scores nothing here — similarity then falls back to
    //    structure/duration/category. Token overlap uses DISTINCTIVE tokens
    //    only, so a shared "ride"/"run" never counts.
    const rTitle = String(r.titleManual || r.title || r.name || '').trim();
    if (currentTitle && rTitle && !currentTitleGeneric && !isGenericTitle(rTitle)) {
      const a = currentTitle.toLowerCase();
      const b = rTitle.toLowerCase();
      if (a === b) {
        score += 0.40;                                       // exact
      } else if (a.includes(b) || b.includes(a)) {
        score += 0.25;                                       // substring
      } else if (currentTokens.size > 0) {
        const rTok = new Set(distinctiveTitleTokens(rTitle));
        let common = 0;
        currentTokens.forEach(t => { if (rTok.has(t)) common += 1; });
        const overlap = common / currentTokens.size;         // 0..1
        if (overlap >= 0.5) score += 0.15 * overlap;         // ≥50% distinctive tokens shared
      }
    }

    // ── Category match — second-strongest signal (e.g. both LT2 sessions).
    if (currentCategory && r.category && currentCategory === r.category) {
      score += 0.20;
    }

    // ── Duration similarity.
    const dur = Number(r.duration || r.elapsed_time || r.totalElapsedTime || 0);
    if (currentDurSec > 0 && dur > 0) {
      const durScore = Math.max(0, 1 - Math.abs(currentDurSec - dur) / Math.max(currentDurSec, dur));
      score += durScore * 0.18;
    }

    // ── Distance similarity (endurance rides/runs with similar length).
    const rDist = Number(r.distance || 0);
    if (currentDistM > 0 && rDist > 0) {
      const distScore = Math.max(0, 1 - Math.abs(currentDistM - rDist) / Math.max(currentDistM, rDist));
      score += distScore * 0.15;
    }

    // ── Work-lap-count similarity.
    const laps = Array.isArray(r.laps) ? r.laps : [];
    const rTypes = classifyLaps(laps, normSport);
    const wlCount = rTypes.filter((t) => t === 'work').length;
    if (currentWorkLapCount > 0 && wlCount > 0) {
      const lapScore = Math.max(0, 1 - Math.abs(currentWorkLapCount - wlCount) / Math.max(currentWorkLapCount, wlCount));
      score += lapScore * 0.15;
    }

    // ── Typical work-lap duration similarity (new). Two "5×10min" workouts
    //    score higher than a "5×10min" + "10×5min" combo even though both
    //    have 5 (or 10) work laps — captures the workout STRUCTURE.
    if (currentWorkLapCount > 0 && wlCount > 0 && currentLaps.length > 0 && laps.length > 0) {
      const avgDur = (arr) => {
        const types = classifyLaps(arr, normSport);
        const works = arr.filter((l, i) => types[i] === 'work');
        if (works.length === 0) return 0;
        const sum = works.reduce((a, l) => a + Number(l.elapsed_time || l.totalElapsedTime || l.duration || 0), 0);
        return sum / works.length;
      };
      const myAvg = avgDur(currentLaps);
      const rAvg  = avgDur(laps);
      if (myAvg > 0 && rAvg > 0) {
        const avgScore = Math.max(0, 1 - Math.abs(myAvg - rAvg) / Math.max(myAvg, rAvg));
        score += avgScore * 0.10;
      }
    }

    return score;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDurSec, currentWorkLapCount, currentTitle, currentTitleGeneric, currentCategory, currentTokens, currentLaps, currentDistM, normSport]);

  const matchLabel = (score) => {
    if (score >= 0.65) return t('compare.match.strong');
    if (score >= 0.40) return t('compare.match.good');
    if (score >= 0.22) return t('compare.match.similar');
    return t('compare.match.weak');
  };

  useEffect(() => {
    if (activeFilters.length === 0) { setResults([]); return; }
    let cancelled = false;
    setLoading(true); setError(null);
    const params = { athleteId, sport: normSport || undefined, limit: 50 };
    const rawId = merged?.id || merged?._id || merged?.stravaId;
    if (rawId) params.excludeId = String(rawId);

    if (activeFilters.includes('title')) {
      const tokens = distinctiveTitleTokens(currentTitle);
      if (tokens.length > 0) {
        params.titleKeywords = tokens.join(',');
        params.title = tokens.join(' ');
      } else if (currentTitle) {
        params.title = currentTitle;
      }
    }
    if (activeFilters.includes('category') && merged?.category) params.category = merged.category;
    if (activeFilters.includes('lactate') && Number(merged?.lactate) > 0) params.lactate = Number(merged.lactate);
    if (activeFilters.includes('structure')) {
      params.structure = true;
      if (currentDurSec > 0) params.duration = currentDurSec;
      if (currentDistM > 0) params.distance = currentDistM;
      if (currentLaps.length > 0) params.lapCount = currentLaps.length;
    }

    getSimilarActivities(params)
      .then(d => {
        if (cancelled) return;
        const minScore = activeFilters.includes('structure') && !activeFilters.includes('title') ? 0.18 : 0.12;
        // The same ride reaches the app from Strava and from Garmin as two
        // records. One of them may be the session that is open — a perfect
        // match with itself — and the rest would be listed twice.
        const withoutTwins = dedupeCalendarActivities(
          (Array.isArray(d) ? d : []).filter((r) => !looksLikeSameSession(merged, r)),
        );
        const sorted = withoutTwins
          .map((r) => ({ ...r, _matchScore: similarityScore(r) }))
          .filter((r) => r._matchScore >= minScore)
          .sort((a, b) => {
            const sd = b._matchScore - a._matchScore;
            if (Math.abs(sd) > 0.02) return sd;
            return new Date(b.date) - new Date(a.date);
          });
        setResults(sorted);
        setLoading(false);
      })
      .catch(e => { if (!cancelled) { setError(e?.message || t('compare.failed')); setLoading(false); } });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilters, merged?.id, merged?._id, currentDurSec, currentDistM, currentLaps.length]);

  const toggleFilter = id => setActiveFilters(p => p.includes(id) ? p.filter(f => f !== id) : [...p, id]);
  const toggleCard   = id => setExpandedCards(p => ({ ...p, [id]: !p[id] }));

  const fmtSec = s => {
    if (!s || s <= 0) return '—';
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = Math.round(s%60);
    return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
  };
  const fmtDist = m => (!m || m <= 0) ? '—' : formatDistance(m, unitSystem).formatted;
  const fmtDate = d => { if (!d) return '—'; const dt = new Date(d); return `${dt.getDate()}. ${dt.getMonth()+1}. ${dt.getFullYear()}`; };
  // "1:32:10 · 48.2 km · 231 W" — this session and the compared ones store
  // their numbers under different names.
  const describeSession = (s) => {
    const dur  = Number(s?.duration || s?.elapsed_time || s?.totalElapsedTime || 0);
    const dist = Number(s?.distance || s?.totalDistance || 0);
    const pow  = Number(s?.avgPower || s?.average_watts || 0);
    const hr   = Number(s?.avgHr || s?.average_heartrate || s?.avgHeartRate || 0);
    return [
      dur > 0 ? fmtSec(dur) : null,
      dist > 0 ? fmtDist(dist) : null,
      isBike && pow > 0 ? `${Math.round(pow)} W` : null,
      hr > 0 ? `${Math.round(hr)} bpm` : null,
    ].filter(Boolean).join(' · ');
  };

  const getLapValue = (lap, b, r, s) => {
    const dur  = Number(lap.elapsed_time || lap.totalElapsedTime || lap.duration || 0);
    const dist = Number(lap.distance || lap.totalDistance || 0);
    const pow  = Number(lap.average_watts || lap.avgPower || 0);
    if (b) return pow;
    if (r && dist > 0 && dur > 0) return dur / (dist / 1000);
    if (s && dist > 0 && dur > 0) return dur / (dist / 100);
    return 0;
  };

  const allValues = useMemo(() => {
    const vals = [];
    [...currentLaps, ...results.flatMap(r => r.laps || [])].forEach(l => {
      const v = getLapValue(l, isBike, isRun, isSwim);
      if (v > 0) vals.push(v);
    });
    return vals;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLaps, results, isBike, isRun, isSwim]);

  const sharedScale = useMemo(() => {
    if (allValues.length < 2) return null;
    const sorted = [...allValues].sort((a, b) => a - b);
    const q1 = sorted[Math.floor(sorted.length * 0.25)];
    const q3 = sorted[Math.floor(sorted.length * 0.75)];
    const iqr = q3 - q1;
    const filtered = allValues.filter(v => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr);
    const values = filtered.length >= 2 ? filtered : allValues;
    return (isRun || isSwim)
      ? paceAxisBounds({ work: values, plausible: values, isSwim })
      : powerAxisBounds({ work: values, plausible: values });
  }, [allValues, isRun, isSwim]);

  const sportColor = isBike ? 'var(--lc-brand-ink-2)' : isRun ? '#f97316' : isSwim ? '#38bdf8' : 'var(--lc-text-500)';

  // Build the "current training" as a session object for SessionProgressChart
  const currentSession = useMemo(() => {
    if (!merged) return null;
    return {
      ...merged,
      id: String(merged.id || merged._id || '__current'),
      laps: currentLaps,
      results: Array.isArray(merged.results) ? merged.results : [],
    };
  }, [merged, currentLaps]);

  // All sessions for the chart: current first, then compared (oldest → newest)
  const allSessions = useMemo(() => {
    const compared = [...results].sort((a, b) => new Date(a.date) - new Date(b.date));
    return currentSession ? [currentSession, ...compared] : compared;
  }, [currentSession, results]);

  // Sessions visible in the chart (excluding ones the user has closed)
  const visibleSessions = useMemo(
    () => allSessions.filter(s => !hiddenSessions.has(String(s.id || s._id || ''))),
    [allSessions, hiddenSessions]
  );

  // Build edit target data shape for TrainingForm
  const buildEditTarget = act => {
    // Map normalized laps back to TrainingForm `results` format
    const laps = Array.isArray(act.laps) ? act.laps : [];
    const actSport = String(act.sport || normSport || '').toLowerCase();
    const actIsRun  = /run/.test(actSport);
    const actIsSwim = /swim/.test(actSport);

    const results = Array.isArray(act.results) ? act.results : laps.map(l => {
      const durSec  = Number(l.elapsed_time || l.totalElapsedTime || l.duration || 0);
      const distM   = Number(l.distance || l.totalDistance || l.distanceMeters || 0);

      // For run/swim: derive pace (sec/km or sec/100m) from dist÷elapsed_dur.
      // We use elapsed_time (same value stored in durationSeconds) so the pace
      // shown in TrainingForm is always consistent with the displayed duration.
      // average_speed (Strava) uses moving_time which can differ significantly
      // for Garmin bike-computer activities with auto-pause — causing the form
      // to show e.g. 8:07/km for a lap that elapsed in 2:59 over 921m.
      // Never use average_watts for runs — Strava emits estimated power in watts
      // which TrainingForm would misinterpret as pace seconds.
      let powerValue;
      if (actIsRun || actIsSwim) {
        const unit = actIsSwim ? 100 : 1000; // sec per unit distance
        let secPerUnit = null;
        // 1. Prefer elapsed dist÷dur (consistent with durationSeconds field)
        if (distM > 0 && durSec > 0) secPerUnit = (durSec / distM) * unit;
        // 2. Fallback: from stored average_speed (m/s) when no dist/dur data
        if (!secPerUnit) {
          const spd = Number(l.average_speed || 0);
          if (spd > 0) secPerUnit = unit / spd;
        }
        if (secPerUnit && secPerUnit >= 60 && secPerUnit <= 1800) {
          const m = Math.floor(secPerUnit / 60);
          const s = Math.round(secPerUnit % 60);
          powerValue = `${m}:${String(s).padStart(2, '0')}`;
        }
      } else {
        // Bike: use watts
        const w = Number(l.average_watts || l.avgPower || 0);
        if (w > 0) powerValue = w;
      }

      return {
        intervalType: l.intervalType,
        durationType: distM > 0 && (actIsRun || actIsSwim) ? 'distance' : 'time',
        durationSeconds: durSec,
        distanceMeters: distM || undefined,
        distance: distM ? (distM >= 1000
          ? `${(distM / 1000).toFixed(distM % 1000 === 0 ? 0 : 1)}km`
          : `${Math.round(distM)}m`) : undefined,
        power: powerValue,
        heartRate: Number(l.average_heartrate || l.avgHeartRate || l.heartRate || 0) || undefined,
        lactate: l.lactate != null ? Number(l.lactate) : undefined,
      };
    });
    return {
      _id: act._id || act.id,
      sport: act.sport || normSport,
      title: act.title || act.titleManual,
      titleManual: act.titleManual || act.title,
      category: act.category,
      lactate: act.lactate,
      date: act.date,
      results,
    };
  };

  return (
    <div className="space-y-3">
      {/* TrainingForm edit modal — portaled into app-modal-root (z:99999)
          so it sits above the NativeLayout bottom tab bar */}
      {editTarget && ReactDOM.createPortal(
        <div className="fixed inset-0 flex items-end justify-center" style={{ background: 'rgba(0,0,0,0.45)', zIndex: 99999, pointerEvents: 'auto' }}>
          <TrainingFormComponent
            initialData={editTarget}
            isEditing={true}
            onClose={() => setEditTarget(null)}
            onSubmit={async (data) => {
              try {
                const id = editTarget._id;
                if (id) await updateAthleteTraining(athleteId, id, data);
                setEditTarget(null);
                setResults(prev => prev.map(r => (String(r.id) === String(id) || String(r._id) === String(id)) ? { ...r, ...data } : r));
              } catch (e) { console.warn('save training failed', e); }
            }}
          />
        </div>,
        document.getElementById('app-modal-root') || document.body
      )}

      {/* ── Filter chips ── */}
      <div className="flex flex-wrap gap-2 items-center">
        {(hasTitle && hasDistinctTitle) && (
          <button onClick={() => toggleFilter('title')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${activeFilters.includes('title') ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-200'}`}>
            {t('compare.filters.sameName')}
          </button>
        )}
        {hasLapsForCompare && (
          <button onClick={() => toggleFilter('structure')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${activeFilters.includes('structure') ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-500 border-gray-200'}`}>
            {t('compare.filters.structure')}
          </button>
        )}
        {hasCategory && (
          <button onClick={() => toggleFilter('category')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${activeFilters.includes('category') ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-200'}`}>
            {t('compare.filters.category')}
          </button>
        )}
        {hasLactate && (
          <button onClick={() => toggleFilter('lactate')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${activeFilters.includes('lactate') ? 'bg-purple-600 text-white border-purple-600' : 'bg-white text-gray-500 border-gray-200'}`}>
            {t('compare.filters.lactate')}
          </button>
        )}
      </div>

      {/* ── SessionProgressChart — all sessions overlaid ── */}
      {allSessions.length >= 2 && visibleSessions.length >= 1 && (
        <div className="rounded-xl border border-gray-100 bg-white overflow-hidden shadow-sm">
          {/* Metric selector */}
          <div className="flex items-center gap-0 px-3 pt-2.5 pb-0 border-b border-gray-100">
            {[
              { id: 'power',     label: isBike ? t('common:metrics.power') : t('common:metrics.pace') },
              { id: 'heartRate', label: t('common:metrics.hr') },
              { id: 'lactate',   label: t('compare.lacShort') },
              { id: 'RPE',       label: t('common:metrics.rpe') },
            ].map(m => (
              <button key={m.id} onClick={() => setMetric(m.id)}
                className={`px-2.5 py-1.5 text-[11px] font-bold border-b-2 transition-colors -mb-px shrink-0 ${metric === m.id ? 'border-[#767EB5] text-[#767EB5]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}>
                {m.label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-1 pr-1 shrink-0">
              {/* Both lap filters sit together: they decide what the chart and the tables show. */}
              {(currentLaps.length > 0 || results.some(r => r.laps?.length)) && (
                <button onClick={() => setWorkOnly(w => !w)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold border transition-colors whitespace-nowrap ${workOnly ? 'bg-[#767EB5] text-white border-[#767EB5]' : 'bg-white text-gray-400 border-gray-200'}`}>
                  <BoltIcon className="w-3 h-3" />
                  {t('compare.workOnly')}
                </button>
              )}
              <button onClick={() => setHideWarmCool(h => !h)}
                className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold border transition-colors whitespace-nowrap ${hideWarmCool ? 'bg-gray-700 text-white border-gray-700' : 'bg-white text-gray-400 border-gray-200'}`}>
                {hideWarmCool ? 'WU/CD off' : 'WU/CD'}
              </button>
            </div>
          </div>
          {/* Chart */}
          <div className="px-2 py-2">
            <SessionProgressChart
              sessions={visibleSessions}
              metric={metric}
              sport={normSport}
              highlightId={highlightId}
              onSessionTap={s => onOpen && onOpen(s)}
              onEditSession={s => {
                const id = String(s.id || s._id || '');
                if (id.startsWith('strava-')) { onOpen && onOpen(s); return; }
                setEditTarget(buildEditTarget(s));
              }}
              hideWarmCool={hideWarmCool}
              workOnly={workOnly}
            />
          </div>
          {/* Which sessions are in the chart — one button, the list behind it */}
          <CompareSessionsMenu
            sessions={allSessions}
            currentId={currentSession?.id || '__current'}
            hidden={hiddenSessions}
            highlightId={highlightId}
            describe={describeSession}
            onToggleHidden={(sid) => {
              setHiddenSessions((prev) => {
                const next = new Set(prev);
                if (next.has(sid)) next.delete(sid); else next.add(sid);
                return next;
              });
              if (highlightId === sid) setHighlightId(null);
            }}
            onShowAll={() => setHiddenSessions(new Set())}
            onHideOthers={() => {
              setHiddenSessions(new Set(results.map((r) => String(r.id || r._id || ''))));
              setHighlightId(null);
            }}
            onHighlight={setHighlightId}
          />
        </div>
      )}

      {/* ── Work lap comparison matrix ── */}
      {!loading && !error && results.length > 0 && (
        <WorkLapCompareTable
          currentLaps={currentLaps}
          results={results.filter(r => !hiddenSessions.has(String(r.id || r._id || '')))}
          isBike={isBike} isRun={isRun} isSwim={isSwim}
          unitSystem={unitSystem}
        />
      )}

      {/* ── Loading / error / empty ── */}
      {loading && (
        <div className="flex items-center justify-center py-8">
          <svg className="w-5 h-5 animate-spin text-blue-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
          </svg>
        </div>
      )}
      {!loading && error && <div className="text-xs text-red-500 py-2">{error}</div>}
      {!loading && !error && results.length === 0 && activeFilters.length > 0 && (
        <div className="text-xs text-gray-400 py-4 text-center space-y-1">
          <div>{t('compare.empty')}</div>
          {activeFilters.includes('title') && !activeFilters.includes('structure') && (
            <div className="text-[10px]"><Trans i18nKey="calendar:compare.emptyHint" components={{ b: <span className="font-semibold text-emerald-600" /> }} /></div>
          )}
        </div>
      )}

      {/* ── Current activity reference card ── */}
      {currentLaps.length > 0 && (
        <div className="rounded-xl border-2 bg-white overflow-hidden" style={{ borderColor: sportColor }}>
          <div className="px-3 pt-2.5 pb-1 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: sportColor }}>{t('compare.thisSession')}</span>
              <span className="text-[10px] text-gray-400">{fmtDate(merged?.start_date || merged?.startDate || merged?.date)}</span>
            </div>
            <button onClick={() => toggleCard('__current')}
              className="text-[10px] text-gray-400 hover:text-gray-600 transition-colors flex items-center gap-0.5">
              {expandedCards['__current'] ? t('compare.hide') : t('compare.lapsToggle')}
              <ChevronDownIcon className={`w-3 h-3 transition-transform ${expandedCards['__current'] ? 'rotate-180' : ''}`} />
            </button>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0 px-3 pb-1.5">
            {Number(merged?.distance || merged?.totalDistance || 0) > 0 && <span className="text-[10px] font-semibold text-gray-700">{fmtDist(Number(merged.distance || merged.totalDistance))}</span>}
            {Number(merged?.elapsed_time || merged?.totalElapsedTime || merged?.duration || 0) > 0 && <span className="text-[10px] font-semibold text-gray-700">{fmtSec(Number(merged.elapsed_time || merged.totalElapsedTime || merged.duration))}</span>}
            {Number(merged?.average_watts || merged?.avgPower || 0) > 0 && <span className="text-[10px] font-semibold text-gray-700">{Math.round(merged.average_watts || merged.avgPower)}W</span>}
            {Number(merged?.average_heartrate || merged?.avgHeartRate || 0) > 0 && <span className="text-[10px] font-semibold text-gray-700">{Math.round(merged.average_heartrate || merged.avgHeartRate)} bpm</span>}
            {Number(merged?.lactate) > 0 && <span className="text-[10px] font-bold" style={{ color:'#7c3aed' }}>{Number(merged.lactate).toFixed(1)} mmol</span>}
          </div>
          <LapChart laps={currentLaps} color={sportColor} isBike={isBike} isRun={isRun} isSwim={isSwim} unitSystem={unitSystem}
            selectedLap={pickedLaps.__current ?? null} onSelectLap={(i) => pickLap('__current', i)}
            chartScrollRef={lapScrollRef('__current')} onScrollCenter={() => {}} scaleOverride={sharedScale} />
          {expandedCards['__current'] && (
            <div className="px-3 pb-3 border-t border-gray-50 pt-2">
              <CompareLapTable laps={currentLaps} isBike={isBike} isRun={isRun} isSwim={isSwim} workOnly={workOnly} unitSystem={unitSystem} />
            </div>
          )}
        </div>
      )}

      {/* ── Compared session cards ── */}
      {!loading && !error && results.map(act => {
        const actIsBike = /bike|cycling|ride/i.test(act.sport || '');
        const actIsRun  = /run/i.test(act.sport || '');
        const actIsSwim = /swim/i.test(act.sport || '');
        const actColor  = actIsBike ? 'var(--lc-brand-ink-2)' : actIsRun ? '#f97316' : actIsSwim ? '#38bdf8' : 'var(--lc-text-500)';
        const compLaps  = Array.isArray(act.laps) ? act.laps : [];
        const isExpanded = !!expandedCards[act.id];
        const isStrava  = String(act.id || '').startsWith('strava-') || act.type === 'strava';
        const matchScore = act._matchScore ?? similarityScore(act);

        return (
          <div key={act.id} className="rounded-xl border border-gray-200 bg-white overflow-hidden shadow-sm">
            {/* Card header */}
            <div className="px-3 pt-2.5 pb-1 flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold text-gray-400 tabular-nums">{fmtDate(act.date)}</span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${matchScore >= 0.4 ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                    {Math.round(matchScore * 100)}% · {matchLabel(matchScore)}
                  </span>
                  {act.category && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600">{act.category}</span>
                  )}
                  {act.lactate > 0 && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor:'var(--lc-violet-tint)', color:'#7c3aed' }}>
                      {Number(act.lactate).toFixed(1)} mmol
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold text-gray-800 truncate mt-0.5">{act.title}</div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {compLaps.length > 0 && (
                  <button onClick={() => toggleCard(act.id)}
                    className="flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-bold border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors">
                    {isExpanded ? t('compare.hide') : t('compare.lapsToggle')}
                    <ChevronDownIcon className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  </button>
                )}
                {/* Edit button — TrainingForm for regular trainings, full modal for Strava */}
                {!isStrava && (
                  <button onClick={() => setEditTarget(buildEditTarget(act))}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border border-gray-200 text-gray-600 hover:bg-gray-50 active:bg-gray-100 transition-colors">
                    <PencilIcon className="w-3 h-3" />
                    {t('common:actions.edit')}
                  </button>
                )}
                {onOpen && (
                  <button onClick={() => onOpen(act)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold border border-gray-200 text-gray-600 hover:bg-gray-50 active:bg-gray-100 transition-colors">
                    <ArrowTopRightOnSquareIcon className="w-3 h-3" />
                    {t('common:actions.open')}
                  </button>
                )}
              </div>
            </div>
            {/* Stats */}
            <div className="flex flex-wrap gap-x-3 gap-y-0 px-3 pb-1.5">
              {act.distance > 0 && <span className="text-[10px] font-semibold text-gray-700">{fmtDist(act.distance)}</span>}
              {act.duration > 0 && <span className="text-[10px] font-semibold text-gray-700">{fmtSec(act.duration)}</span>}
              {act.avgPower > 0 && <span className="text-[10px] font-semibold text-gray-700">{Math.round(act.avgPower)}W</span>}
              {act.avgHr   > 0 && <span className="text-[10px] font-semibold text-gray-700">{Math.round(act.avgHr)} bpm</span>}
            </div>
            {/* LapChart — shared Y-scale */}
            {compLaps.length > 0 && (
              <LapChart laps={compLaps} color={actColor} isBike={actIsBike} isRun={actIsRun} isSwim={actIsSwim} unitSystem={unitSystem}
                selectedLap={pickedLaps[act.id] ?? null} onSelectLap={(i) => pickLap(act.id, i)}
                chartScrollRef={lapScrollRef(act.id)} onScrollCenter={() => {}} scaleOverride={sharedScale} />
            )}
            {compLaps.length === 0 && (
              <div className="px-3 pb-3 text-[10px] text-gray-400 italic">{t('compare.noLapsAvailable')}</div>
            )}
            {/* Expandable lap detail table */}
            {isExpanded && compLaps.length > 0 && (
              <div className="px-3 pb-3 border-t border-gray-50 pt-2">
                <CompareLapTable laps={compLaps} isBike={actIsBike} isRun={actIsRun} isSwim={actIsSwim} workOnly={workOnly} unitSystem={unitSystem} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Min / avg / max from per-second records. AVG prefers the activity summary
 *  (Strava/FIT header) so it matches the Completed table above. */
function mamFromRecords(recs, key, mult = 1, summaryAvg = null) {
  const vals = recs.map(r => r[key]).filter(v => v != null && v > 0).map(v => v * mult);
  if (vals.length < 3) return null;
  const streamAvg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return {
    min: Math.min(...vals),
    avg: summaryAvg != null && summaryAvg > 0 ? summaryAvg : streamAvg,
    max: Math.max(...vals),
  };
}

/**
 * Pace is a reciprocal, so it detonates near zero: one sample at 0.03 m/s —
 * waiting at a crossing, a lost GPS fix — becomes 476:11/km and takes the
 * "max" column with it. The fast end fails the same way, one spike reading as
 * a 2:32/km mile inside an easy run.
 *
 * So: ignore samples slower than walking (the athlete was not running, and a
 * pace for standing still is not a pace), then trim the outermost 2% at each
 * end. What is left is the range actually run. The trim is why these are
 * "fastest/slowest sustained" rather than literal extremes — a single bad
 * sample should not define a column an athlete reads as fact.
 */
function mamPaceFromRecords(recs, { isSwim, avgSpeed }) {
  // Below this nobody is moving under their own power in this sport; above
  // the ceiling nobody is either — a pool swim's push-off and watch glitches
  // read as 0:23/100m, twice world-record speed (see SPEED_CEILING_MPS).
  const movingFloorMs = isSwim ? 0.25 : 0.5;
  const ceilingMs = SPEED_CEILING_MPS[isSwim ? 'swim' : 'run'];
  const speedVals = recs
    .map(r => r.speed)
    .filter(v => v != null && v > movingFloorMs && v <= ceilingMs);
  if (speedVals.length < 3) return null;

  const toPace = (s) => (isSwim ? 100 / s : 1000 / s);
  const paces = speedVals.map(toPace).sort((x, y) => x - y);
  // Ascending pace: index 0 is the fastest, the last is the slowest.
  const cut = Math.floor(paces.length * 0.02);
  const trimmed = paces.length > 50 ? paces.slice(cut, paces.length - cut) : paces;

  const summaryPace = avgSpeed > 0 ? toPace(avgSpeed) : null;
  const streamAvg = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  return {
    min: trimmed[0],
    avg: summaryPace != null && summaryPace > 0 ? summaryPace : streamAvg,
    max: trimmed[trimmed.length - 1],
  };
}

function buildWorkoutMamRows({ recs, isBike, isRun, isSwim, sport, power, hr, cadence, avgSpeed, includeElevation = false, unitSystem = 'metric' }) {
  const rows = [];
  if (isBike) {
    const speedMult = unitSystem === 'imperial' ? 3.6 * 0.621371 : 3.6;
    const summarySpeed = avgSpeed > 0 ? avgSpeed * speedMult : null;
    const d = mamFromRecords(recs, 'speed', speedMult, summarySpeed);
    if (d) rows.push({ label: i18n.t('common:metrics.speed'), unit: unitSystem === 'imperial' ? 'mph' : 'km/h', d, dec: 1 });
  } else if (isRun || isSwim) {
    const d = mamPaceFromRecords(recs, { isSwim, avgSpeed });
    if (d) {
      const paceSport = isSwim ? 'swim' : 'run';
      rows.push({
        label: i18n.t('common:metrics.pace'),
        unit: paceUnitShort(unitSystem, paceSport),
        d,
        dec: 0,
        format: (totalSec) => {
          const displaySec = paceSecondsToDisplaySeconds(totalSec, {
            sport: paceSport,
            unitSystem,
            testRunPerMileStorage: false,
          });
          return formatPaceMMSS(displaySec) || '—';
        },
      });
    }
  }
  const hrD = mamFromRecords(recs, 'heartRate', 1, hr > 0 ? hr : null);
  if (hrD) rows.push({ label: i18n.t('calendar:mam.heartRate'), unit: 'bpm', d: hrD, dec: 0 });
  if (isBike) {
    const d = mamFromRecords(recs, 'power', 1, power > 0 ? power : null);
    if (d) rows.push({ label: i18n.t('common:metrics.power'), unit: 'W', d, dec: 0 });
  }
  // Swim stroke rate tops out well under 100/min; 176 in a pool is a glitch.
  const cadRecs = isSwim ? recs.filter(r => !(Number(r.cadence) > SWIM_CADENCE_CEILING)) : recs;
  const cadD = mamFromRecords(cadRecs, 'cadence', 1, cadence > 0 ? cadence : null);
  if (cadD) rows.push({ label: i18n.t('common:metrics.cadence'), unit: isSwim ? 'spm' : cadenceDisplayUnit(sport), d: cadD, dec: 0 });
  if (includeElevation) {
    const d = mamFromRecords(recs, 'altitude', 1, null);
    if (d) rows.push({ label: i18n.t('common:metrics.elevation'), unit: 'm', d, dec: 0 });
  }
  return rows;
}

function formatMamValue(row, value) {
  if (row.format) return row.format(value);
  return value.toFixed(row.dec);
}

function plannedCommentText(pw) {
  return pw ? String(pw.comment || '').trim() : '';
}

function plannedDescriptionOnly(pw) {
  if (!pw) return '';
  return String(pw.description || pw.coachNotes || pw.notes || '').trim();
}

function resolveCommentsTarget(activity, plannedWorkout) {
  if (plannedWorkout?._id) {
    return { trainingId: String(plannedWorkout._id), trainingType: 'planned' };
  }
  const id = String(activity?.id || activity?._id || '');
  const isStrava = id.startsWith('strava-') || activity?.source === 'strava' || activity?.type === 'strava' || !!activity?.stravaId;
  const isFit = id.startsWith('fit-') || activity?.source === 'fit' || activity?.type === 'fit';
  if (isStrava) {
    const raw = String(activity?.stravaId || id.replace(/^strava-/, ''));
    return { trainingId: raw, trainingType: 'strava' };
  }
  if (isFit) {
    return { trainingId: String(activity?._id || id.replace(/^fit-/, '')), trainingType: 'fitTraining' };
  }
  return { trainingId: id, trainingType: 'training' };
}

/** Goes up when that athlete's profile is saved, so what was loaded is reloaded. */
function useAthleteProfileVersion(athleteId) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!athleteId) return undefined;
    const onUpdated = (e) => {
      if (String(e?.detail?.athleteId || '') === String(athleteId)) setVersion((v) => v + 1);
    };
    window.addEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onUpdated);
  }, [athleteId]);
  return version;
}

export function ActivityFullModal({ activity, plannedWorkout: initialPlannedWorkout, onClose, onEditPlanned, onAddLactate, onPlannedSaved, onCompletedSaved = null, onOpenFull = null, athleteId = null, onDeleted = null, highlightMetric: highlightMetricProp = null, radarWatts: radarWattsProp = null, profile: profileProp = null }) {
  const a = activity;
  const { t } = useTranslation('calendar');
  const { getCategory, categories: allCategories } = useCategories();

  // Read highlightMetric + radarWatts from props (passed by SpiderChart navigation) or URL params
  const _urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const highlightMetric = highlightMetricProp || _urlParams.get('highlightMetric') || null;
  const radarWatts = radarWattsProp != null ? radarWattsProp : (Number(_urlParams.get('radarWatts')) || null);

  // Full detail loaded async (for laps)
  const [detail, setDetail] = useState(null);
  // Two-tap delete confirm — first tap turns the icon red and changes the
  // label to "Confirm?", second tap actually runs the delete. Reverts
  // after 4 s if the user moves on.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Deletable imported activities: Strava and Garmin (both keep the source
  // account untouched — we only remove LaChart's local copy).
  const deletableActivity = (() => {
    const raw = String(a?.id || a?._id || '');
    if (raw.startsWith('strava-')) return { type: 'strava', id: raw.replace('strava-', '') };
    if (raw.startsWith('garmin-')) return { type: 'garmin', id: raw.replace('garmin-', '') };
    if (raw.startsWith('polar-')) return { type: 'polar', id: raw.replace('polar-', '') };
    if (raw.startsWith('coros-')) return { type: 'coros', id: raw.replace('coros-', '') };
    return null;
  })();
  const stravaIdForDelete = deletableActivity ? deletableActivity.id : null;
  const handleDeleteTap = async () => {
    if (deleting || !deletableActivity) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 4000);
      return;
    }
    setDeleting(true);
    try {
      if (deletableActivity.type === 'garmin') {
        const { deleteGarminActivity } = await import('../../services/api.js');
        await deleteGarminActivity(deletableActivity.id, athleteId);
      } else if (deletableActivity.type === 'polar' || deletableActivity.type === 'coros') {
        const { deleteWatchActivity } = await import('../../services/api.js');
        await deleteWatchActivity(deletableActivity.type, deletableActivity.id, athleteId);
      } else {
        const { deleteStravaActivity } = await import('../../services/api.js');
        await deleteStravaActivity(deletableActivity.id, athleteId);
      }
      if (onDeleted) onDeleted({ type: deletableActivity.type, id: deletableActivity.id });
      onClose();
    } catch (e) {
      console.error('Activity delete failed:', e);
      // Reset confirm state on failure so user can retry.
      setConfirmDelete(false);
      // eslint-disable-next-line no-alert
      window.alert(t('activity.deleteFailed', { error: e?.response?.data?.error || e?.message || t('activity.unknownError') }));
    } finally {
      setDeleting(false);
    }
  };

  // Resolve sport from BOTH the summary and the freshly-loaded detail. FIT
  // uploads sometimes reach this modal with `a.sport` empty because the
  // dashboard activity-feed assembler doesn't propagate it — but the FIT
  // training document does. Without this fallback the icon shows generic
  // (bolt) and `isBike` checks fail so power/cadence columns hide.
  const sport = String(a.sport || detail?.sport || '').toLowerCase();
  const color = sportColor(sport);
  const isRun  = sport.includes('run') || sport.includes('walk') || sport.includes('hike');
  const isSwim = sport.includes('swim');
  const isBike = sport.includes('ride') || sport.includes('cycl') || sport.includes('bike') || sport === 'cycling';
  const { user: authUser } = useAuth() || {};

  /**
   * Ask for zones the moment an activity opens without them.
   *
   * Everything below — time in zones, TSS, the read against the test — is
   * blank until the profile has LT1 and LT2, and an athlete looking at a blank
   * panel does not know that two numbers would fill it. So the question is
   * asked here, on the session they just opened, in that session's sport.
   * Not for a coach looking at someone else's ride: those zones are not
   * theirs to set. Not for a sport the zone model does not cover.
   */
  const zoneSport = isSwim ? 'swim' : isRun ? 'run' : isBike ? 'bike' : null;
  const viewingSomeoneElse = !!athleteId && String(athleteId) !== String(authUser?._id || '');
  const [showZonesNudge, setShowZonesNudge] = useState(false);
  useEffect(() => {
    if (!authUser?._id || !zoneSport || viewingSomeoneElse) return;
    if (!profileNeedsTrainingZones(authUser)) return;
    if (zonesNudgeDismissedThisSession(authUser._id)) return;
    setShowZonesNudge(true);
    // Once per opened activity — the athlete's decision on it lasts the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?._id]);

  const [detailLoading, setDetailLoading] = useState(true);
  /**
   * Why the session behind this activity did not load, when it did not.
   *
   * The fetch used to fail into a console.warn and nothing else, so a 403
   * or a dropped connection produced a Summary with no Laps, no Map and no
   * chart — indistinguishable from an activity that simply has none. That
   * is how a coach's athletes looked "broken in the app" for a week.
   */
  const [detailError, setDetailError] = useState(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [streams, setStreams] = useState(null);
  const [streamsRefreshing, setStreamsRefreshing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Reset streams immediately so stale data from a previous activity
    // doesn't bleed into the new one while the async fetch runs.
    setStreams(null);
    setDetailError(null);
    const load = async () => {
      setDetailLoading(true);
      try {
        const id = String(a.id || a._id || '');
        let data = null;
        if (id.startsWith('strava-')) {
          const { getStravaActivityDetail } = await import('../../services/api.js');
          const raw = await getStravaActivityDetail(id.replace('strava-', ''), athleteId || null);
          data = {
            ...raw.detail,
            laps: raw.laps || [],
            description: raw.description,
            titleManual: raw.titleManual,
            category: raw.category,
            movingTime: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            moving_time: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            distance: raw.distance ?? raw.detail?.distance,
            manualTss: raw.manualTss ?? raw.detail?.manualTss,
            tssDisplayMode: raw.tssDisplayMode ?? raw.detail?.tssDisplayMode,
            tss: raw.manualTss ?? raw.tss ?? raw.detail?.manualTss,
            metricsManualized: raw.metricsManualized ?? false,
            calories: raw.calories ?? raw.detail?.calories ?? null,
            kilojoules: raw.detail?.kilojoules ?? null,
            rpe: raw.rpe ?? null,
            lactate: raw.lactate ?? null,
            savedAutoLaps: raw.savedAutoLaps || [],
          };
          // Helper: any array regardless of whether it's {data:[...]} or a flat array
          const arrLen = a => Array.isArray(a?.data) ? a.data.length : Array.isArray(a) ? a.length : 0;
          // "chart data" = time/distance/heartrate that drives the Training Overview chart
          const chartHasData = s => s && (arrLen(s.time) > 0 || arrLen(s.distance) > 0 || arrLen(s.heartrate) > 0);

          // Always set whatever streams we received — even latlng-only gives the map its GPS track.
          if (!cancelled && raw.streams && Object.keys(raw.streams).length > 0) {
            setStreams(raw.streams);
          }

          // If the cached streams don't have chart data, background-fetch from Strava to get
          // per-second time/power/HR. This runs even if we already set latlng-only streams above.
          if (!cancelled && !chartHasData(raw.streams)) {
            setStreamsRefreshing(true);
            getStravaActivityDetail(id.replace('strava-', ''), athleteId || null, true)
              .then(r => {
                if (!cancelled && chartHasData(r.streams)) {
                  setStreams(r.streams); // upgrade to full streams including latlng
                }
              })
              .catch(e => console.warn('auto-fetch streams failed:', e))
              .finally(() => { if (!cancelled) setStreamsRefreshing(false); });
          }
        } else if (id.startsWith('polar-') || id.startsWith('coros-')) {
          const { getWatchActivityDetail } = await import('../../services/api.js');
          const source = id.startsWith('coros-') ? 'coros' : 'polar';
          const raw = await getWatchActivityDetail(source, id.replace(/^(polar|coros)-/, ''), athleteId || null);
          data = {
            ...raw.detail,
            laps: raw.laps || [],
            description: raw.description,
            titleManual: raw.titleManual,
            category: raw.category,
            movingTime: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            moving_time: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            distance: raw.distance ?? raw.detail?.distance,
            manualTss: raw.manualTss ?? raw.detail?.manualTss,
            tssDisplayMode: raw.tssDisplayMode ?? raw.detail?.tssDisplayMode,
            tss: raw.manualTss ?? raw.tss ?? raw.detail?.manualTss,
            lactate: raw.lactate ?? null,
          };
        } else if (id.startsWith('garmin-')) {
          const { getGarminActivityDetail } = await import('../../services/api.js');
          const raw = await getGarminActivityDetail(id.replace('garmin-', ''), athleteId || null);
          data = {
            ...raw.detail,
            laps: raw.laps || [],
            description: raw.description,
            titleManual: raw.titleManual,
            category: raw.category,
            movingTime: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            moving_time: raw.movingTime ?? raw.detail?.moving_time ?? raw.detail?.movingTime,
            distance: raw.distance ?? raw.detail?.distance,
            manualTss: raw.manualTss ?? raw.detail?.manualTss,
            tssDisplayMode: raw.tssDisplayMode ?? raw.detail?.tssDisplayMode,
            tss: raw.manualTss ?? raw.tss ?? raw.detail?.manualTss,
            lactate: raw.lactate ?? null,
          };
          if (!cancelled && raw.streams && Object.keys(raw.streams).length > 0) {
            setStreams(raw.streams);
          }
        } else if (id.startsWith('fit-')) {
          const { getFitTraining } = await import('../../services/api.js');
          data = await getFitTraining(id.replace('fit-', ''), athleteId || null);
        } else if (id.startsWith('regular-')) {
          const { getTrainingById } = await import('../../services/api.js');
          data = await getTrainingById(id.replace('regular-', ''));
        } else if (id) {
          const { getFitTraining } = await import('../../services/api.js');
          data = await getFitTraining(id, athleteId || null);
        }
        if (!cancelled) setDetail(data);
      } catch (e) {
        console.warn('ActivityFullModal: failed to load detail', e);
        if (!cancelled) {
          const status = e?.response?.status;
          setDetailError(
            e?.response?.data?.error
            || e?.response?.data?.message
            || (status ? t('activity.detailError.status', { status }) : null)
            || (e?.message === 'Network Error' ? t('activity.detailError.noConnection') : null)
            || t('activity.detailError.generic')
          );
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [a.id, a._id, athleteId, detailRetry, t]);

  /** The one line both layouts show when the session did not come. */
  const detailErrorNote = detailError && !detailLoading ? (
    <div className="mx-4 mt-3 rounded-xl px-3 py-2.5 text-xs leading-snug" style={{ background: 'rgba(255,149,0,.12)', color: '#B25000' }}>
      <span className="font-semibold">{t('activity.detailError.title')}</span> {detailError}
      <button
        type="button"
        onClick={() => setDetailRetry((n) => n + 1)}
        className="ml-2 font-bold underline underline-offset-2"
      >
        {t('common:actions.retry')}
      </button>
    </div>
  ) : null;

  // Force-refresh Strava streams from Strava API (bypass DB cache)
  const refreshStreams = useCallback(async () => {
    const id = String(a.id || a._id || '');
    if (!id.startsWith('strava-')) return;
    setStreamsRefreshing(true);
    try {
      const { getStravaActivityDetail } = await import('../../services/api.js');
      const raw = await getStravaActivityDetail(id.replace('strava-', ''), athleteId || null, true);
      // Always upgrade streams if we got anything — preserves latlng for map
      if (raw.streams && Object.keys(raw.streams).length > 0) setStreams(raw.streams);
    } catch (e) {
      console.warn('refreshStreams failed:', e);
    } finally {
      setStreamsRefreshing(false);
    }
  }, [a.id, a._id, athleteId]);

  // Merge summary + detail. When the user has manually overridden duration /
  // distance / TSS, prefer the detail snapshot (just saved to DB) over the
  // calendar list row — otherwise a stale list entry wins until the parent
  // re-renders and the modal keeps showing Strava's original values.
  const merged = useMemo(() => {
    if (!detail) return a;
    const pickNum = (...vals) => {
      for (const v of vals) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) return n;
      }
      return undefined;
    };
    const pickFrom = (sources, keys) => {
      for (const src of sources) {
        if (!src) continue;
        for (const key of keys) {
          // A list row without a length carries null, which Number() reads as 0
          // and which then hid the real one on the detail.
          const n = Number(src[key]);
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
      return undefined;
    };
    const metricsManualized = Boolean(a?.metricsManualized || detail?.metricsManualized);
    const metricSources = metricsManualized ? [detail, a] : [a, detail];
    const timeKeys = [
      'movingTime', 'moving_time', 'totalTimerTime', 'duration',
      'elapsed_time', 'totalElapsedTime', 'elapsedTime', 'totalTime',
    ];
    const moving = pickFrom(metricSources, timeKeys);
    const distVal = pickFrom(metricSources, ['distance', 'totalDistance']);
    const userManualTss = metricsManualized
      ? pickNum(detail.manualTss, a.manualTss)
      : pickNum(a.manualTss, detail.manualTss);
    const fileTss = pickNum(
      a.trainingStressScore, a.trainingLoad, a.tss,
      detail.trainingStressScore, detail.tss,
    );
    const displayTss = userManualTss ?? fileTss;
    const caloriesVal = resolveActivityCaloriesKcal({ ...detail, ...a });
    // The list row is a summary. Spreading it over the detail used to replace
    // a loaded lap array with the summary's empty one, so the chart under a
    // Garmin ride — and any ride whose laps live only on the detail — opened
    // blank while the same session from Strava did not.
    const laps = (Array.isArray(detail?.laps) && detail.laps.length)
      ? detail.laps
      : (Array.isArray(a?.laps) && a.laps.length ? a.laps : []);
    return {
      ...detail,
      ...a,
      laps,
      id: getActivityAppId(a),
      stravaId: a.stravaId ?? detail.stravaId,
      garminId: a.garminId ?? detail.garminId,
      source: a.source || detail.source,
      type: a.type || detail.type,
      titleManual: detail.titleManual ?? a.titleManual,
      title: detail.titleManual ?? a.title ?? detail.title ?? detail.name,
      category: detail.category ?? a.category,
      description: detail.description ?? a.description ?? a.notes,
      movingTime: moving,
      moving_time: moving,
      duration: moving,
      elapsed_time: moving,
      totalElapsedTime: moving,
      totalTime: moving,
      distance: distVal,
      totalDistance: distVal,
      manualTss: userManualTss,
      tss: displayTss,
      tssDisplayMode: detail.tssDisplayMode ?? a.tssDisplayMode ?? null,
      trainingStressScore: fileTss ?? userManualTss,
      metricsManualized,
      ...(caloriesVal > 0 ? { calories: caloriesVal, totalCalories: caloriesVal } : {}),
    };
  }, [a, detail]);

  // Build GPS points from streams (Strava) or FIT records
  const gpsData = useMemo(() => {
    const latlngArr = streams?.latlng?.data || streams?.latlng || [];
    if (latlngArr.length > 0) return latlngArr.filter(p => Array.isArray(p) && p[0] != null);
    const records = merged?.records || [];
    const fromRecords = records.map(r => {
      const lat = r.positionLat ?? r.position_lat ?? r.lat ?? r.latitude;
      const lng = r.positionLong ?? r.position_long ?? r.lng ?? r.longitude;
      if (lat == null || lng == null) return null;
      const lt = Math.abs(lat) > 180 ? lat / 11930464.711111111 : lat;
      const ln = Math.abs(lng) > 180 ? lng / 11930464.711111111 : lng;
      return (Math.abs(lt) <= 90 && Math.abs(ln) <= 180) ? [lt, ln] : null;
    }).filter(Boolean);
    return fromRecords;
  }, [merged, streams]);

  // Build records for TrainingChart from Strava streams (or use FIT records directly)
  // Fallback 3: synthesise a step-function time-series from laps so every
  // sport shows the Training Overview curves even without per-second streams.
  const chartTraining = useMemo(() => {
    const fromStrava = String(merged?.id || merged?._id || a?.id || a?._id || '').startsWith('strava-');
    const normCad = (v) => {
      const n = Number(v);
      if (!(n > 0)) return null;
      return fromStrava ? (stravaHalfCadenceToSpm(n, sport) ?? n) : n;
    };

    // Priority 1 — FIT file has per-second records already
    if (merged?.records?.length > 0) return merged;

    // Priority 2 — Strava streams with time-series data
    if (streams) {
      let time = streams.time?.data || streams.time || [];

      // Apple Watch / HealthKit: no `time` key — synthesise from distance.
      if (time.length === 0) {
        const distArrRaw = streams.distance?.data || streams.distance || [];
        const totalDurSec = Number(merged?.elapsed_time || merged?.elapsedTime || merged?.movingTime || 0);
        const totalDistM  = Number(merged?.distance || 0);
        if (distArrRaw.length > 0 && totalDurSec > 0 && totalDistM > 0) {
          time = distArrRaw.map(d => Math.round((d / totalDistM) * totalDurSec));
        }
      }

      // Garmin / partial streams: no `time` and no `distance`, but heartrate exists.
      // Build a 1-second time array from activity total duration.
      if (time.length === 0) {
        const hrArr = streams.heartrate?.data || streams.heartrate || [];
        const totalDurSec = Number(merged?.elapsed_time || merged?.elapsedTime || merged?.movingTime || 0);
        if (hrArr.length > 0 && totalDurSec > 0) {
          // Distribute samples evenly across the activity duration
          const step = hrArr.length > 1 ? Math.round(totalDurSec / (hrArr.length - 1)) : 1;
          time = hrArr.map((_, k) => k * step);
        }
      }

      if (time.length > 0) {
    const watts     = streams.watts?.data || streams.watts || [];
    const heartrate = streams.heartrate?.data || streams.heartrate || [];
        let   velocity  = streams.velocity_smooth?.data || streams.velocity_smooth || [];
    const cadence   = streams.cadence?.data || streams.cadence || [];
    const altitude  = streams.altitude?.data || streams.altitude || [];
    const distArr   = streams.distance?.data || streams.distance || [];
    const startDate = merged?.start_date || merged?.startDate || merged?.date || new Date().toISOString();
    const startMs   = safeDate(startDate).getTime();

        // If velocity_smooth is absent (Garmin KEY_SET fallback returned time+heartrate+
        // distance but not speed), derive it from consecutive distance+time samples.
        // Result is in m/s, matching Strava's velocity_smooth unit so the chart
        // conversion (× 3.6 in prepareTrainingChartData) will produce km/h.
        if (velocity.length === 0 && distArr.length > 0 && distArr.length === time.length) {
          velocity = new Array(time.length).fill(0);
          for (let k = 1; k < time.length; k++) {
            const dt = time[k] - time[k - 1];
            const dd = distArr[k] - distArr[k - 1];
            velocity[k] = dt > 0 ? Math.max(0, dd / dt) : 0;
          }
          velocity[0] = velocity[1] || 0; // first point = second point
        }
        // Build a lookup: for each second offset → HR from laps (used as fallback
        // when heartrate stream is missing from cached DB copy).
        let lapHrBySecond = null;
        const rawLapsForHr = Array.isArray(merged?.laps) ? merged.laps : [];
        const hasLapHr = rawLapsForHr.some(l => Number(l.average_heartrate || l.avgHeartRate || 0) > 0);
        const noStreamHr = heartrate.length === 0 || heartrate.every(v => !(v > 0));
        if (noStreamHr && hasLapHr) {
          lapHrBySecond = new Float32Array(time.length); // default 0 = no data
          let lapOffset = 0;
          rawLapsForHr.forEach(lap => {
            const dur = Number(lap.elapsed_time || lap.totalElapsedTime || lap.duration || 0);
            const hr  = Number(lap.average_heartrate || lap.avgHeartRate || 0);
            if (dur > 0 && hr > 0) {
              // Find the indices in the time array that fall within this lap
              const lapStart = lapOffset;
              const lapEnd   = lapOffset + dur;
              for (let k = 0; k < time.length; k++) {
                if (time[k] >= lapStart && time[k] < lapEnd) lapHrBySecond[k] = hr;
              }
            }
            lapOffset += dur;
          });
        }

        // Same lap-step fallback for cadence when the cadence stream is missing.
        let lapCadBySecond = null;
        const hasLapCad = rawLapsForHr.some(l => Number(l.average_cadence || l.avgCadence || 0) > 0);
        const noStreamCad = cadence.length === 0 || cadence.every(v => !(v > 0));
        if (noStreamCad && hasLapCad) {
          lapCadBySecond = new Float32Array(time.length);
          let lapOffset = 0;
          rawLapsForHr.forEach(lap => {
            const dur = Number(lap.elapsed_time || lap.totalElapsedTime || lap.duration || 0);
            const cad = normCad(Number(lap.average_cadence || lap.avgCadence || 0));
            if (dur > 0 && cad > 0) {
              const lapStart = lapOffset;
              const lapEnd = lapOffset + dur;
              for (let k = 0; k < time.length; k++) {
                if (time[k] >= lapStart && time[k] < lapEnd) lapCadBySecond[k] = cad;
              }
            }
            lapOffset += dur;
          });
        }

    const records = time.map((t, i) => ({
      timestamp: new Date(startMs + t * 1000).toISOString(),
          distance:  distArr[i] != null ? distArr[i] : undefined,
      power:     watts[i] > 0 ? watts[i] : null,
          heartRate: heartrate[i] > 0 ? heartrate[i]
                    : (lapHrBySecond && lapHrBySecond[i] > 0 ? lapHrBySecond[i] : null),
      speed:     velocity[i] > 0 ? velocity[i] : null,
      cadence:   cadence[i] > 0 ? normCad(cadence[i])
                : (lapCadBySecond && lapCadBySecond[i] > 0 ? lapCadBySecond[i] : null),
      altitude:  altitude[i] != null ? altitude[i] : null,
    }));
        return { ...merged, records };
      }
    }

    // Priority 3 — synthesise step-function records from laps so every sport
    // (pool swim, indoor bike, manual trainings with laps) shows curves.
    const rawLaps = Array.isArray(merged?.laps) ? merged.laps : [];
    // Need at least one lap with some time-series-able data
    const usableLaps = rawLaps.filter(l => {
      const dur = Number(l.elapsed_time || l.totalElapsedTime || l.duration || 0);
      return dur > 0 && (
        Number(l.average_watts || l.avgPower || 0) > 0 ||
        Number(l.average_heartrate || l.avgHeartRate || 0) > 0 ||
        Number(l.average_speed || l.avgSpeed || 0) > 0
      );
    });
    if (usableLaps.length === 0) return null;

    const activityStart = merged?.start_date || merged?.startDate || merged?.date || new Date().toISOString();
    const actStartMs = safeDate(activityStart).getTime();
    const STEP_SEC = 5; // one synthetic record every 5 s — light enough for mobile
    const records = [];
    let cumSec = 0;
    let cumDist = 0;
    let cumAlt = 0; // running altitude estimate built from per-lap elevation gain

    usableLaps.forEach(lap => {
      const durSec    = Number(lap.elapsed_time || lap.totalElapsedTime || lap.duration || 0);
      const power     = Number(lap.average_watts || lap.avgPower || 0) || null;
      const hr        = Number(lap.average_heartrate || lap.avgHeartRate || 0) || null;
      const speedMs   = Number(lap.average_speed || lap.avgSpeed || 0) || null; // m/s
      const cad       = normCad(Number(lap.average_cadence || lap.avgCadence || 0));
      const lapDist   = Number(lap.distance || 0);
      // total_elevation_gain is always ≥0 (Strava doesn't expose per-lap descent)
      // We linearly add it across the lap to give a rough altitude profile.
      const elevGain  = Number(lap.total_elevation_gain || lap.elevationGain || 0);
      const altStart  = cumAlt;
      const altEnd    = cumAlt + elevGain;

      for (let t = 0; t < durSec; t += STEP_SEC) {
        const fracDone = t / durSec;
        records.push({
          timestamp: new Date(actStartMs + (cumSec + t) * 1000).toISOString(),
          distance:  lapDist > 0 ? cumDist + lapDist * fracDone : undefined,
          power:     power > 0 ? power : null,
          heartRate: hr > 0 ? hr : null,
          speed:     speedMs > 0 ? speedMs : null,
          cadence:   cad > 0 ? cad : null,
          altitude:  elevGain > 0 ? altStart + elevGain * fracDone : null,
        });
      }
      cumSec  += durSec;
      cumDist += lapDist;
      cumAlt   = altEnd;
    });

    if (records.length === 0) return null;
    return { ...merged, records };
  }, [merged, streams, sport, a]);

  // Detect when we're showing synthetic (lap-average step-function) data
  // instead of real per-second Strava streams so we can offer a reload button.
  const isStravaActivity = String(a.id || a._id || '').startsWith('strava-');
  // "Real" streams = has chart data (time/distance/heartrate), not just latlng from polyline fallback.
  const _arrLen = a => Array.isArray(a?.data) ? a.data.length : Array.isArray(a) ? a.length : 0;
  const hasRealStreams = isStravaActivity && streams && (
    _arrLen(streams.time) > 0 || _arrLen(streams.distance) > 0 || _arrLen(streams.heartrate) > 0
  );
  const isSyntheticData = isStravaActivity && !hasRealStreams && chartTraining !== null && !merged?.records?.length;


  // Lap selection
  const [selectedLap, setSelectedLap] = useState(null);
  const lapRowRefs = useRef([]);
  const lapChartScrollRef = useRef(null);
  const tableScrollingRef = useRef(false); // true while user is manually scrolling the table
  const tableScrollTimerRef = useRef(null);

  // ── Auto-lap: virtual laps computed from per-second records ──────────────────
  const [autoLaps, setAutoLaps] = useState(null); // null = not active; array = virtual laps
  const [autoLapLactates, setAutoLapLactates] = useState({}); // { [lapIndex]: mmol/L }
  const [autoLapLaInput, setAutoLapLaInput] = useState(null); // index of open inline input
  const [savingAutoLaps, setSavingAutoLaps] = useState(false);
  // Smart-detect laps the user has persisted (so the activity reopens with them).
  const [persistedAutoLaps, setPersistedAutoLaps] = useState([]);
  const [savingLapsSet, setSavingLapsSet] = useState(false);
  const didInitAutoLaps = useRef(false);

  // One-shot: when the detail loads, adopt any saved Smart-detect laps so the
  // Laps tab opens showing them. Fresh mount per activity → runs once.
  useEffect(() => {
    if (didInitAutoLaps.current || !detail) return;
    didInitAutoLaps.current = true;
    const saved = Array.isArray(detail.savedAutoLaps) ? detail.savedAutoLaps : [];
    setPersistedAutoLaps(saved);
    if (saved.length >= 2) setAutoLaps(saved);
  }, [detail]);

  // Compact signature so we can tell "current laps differ from what's saved".
  const lapsSig = useCallback((laps) => (Array.isArray(laps) && laps.length
    ? laps.map(l => `${Math.round(l.elapsed_time || 0)}:${Math.round(l.distance || 0)}`).join('|')
    : ''), []);
  const autoLapsUnsaved = !!autoLaps && autoLaps.length >= 2 && lapsSig(autoLaps) !== lapsSig(persistedAutoLaps);

  // Persist / clear the current Smart-detect laps on the right source model.
  const saveAutoLapsSet = useCallback(async (laps) => {
    const id = String(merged?.id || merged?._id || '');
    const payloadLaps = Array.isArray(laps) ? laps.map(l => ({
      lapNumber: l.lapNumber, elapsed_time: l.elapsed_time, moving_time: l.moving_time,
      distance: l.distance, average_watts: l.average_watts,
      average_heartrate: l.average_heartrate, average_speed: l.average_speed,
      // The reading goes with the split it was taken against. Left out of this
      // payload, saving a split was how an athlete lost every lactate value on
      // it — the calendar reads the saved laps once they exist, so the session
      // went back to looking unmeasured everywhere outside the open workout.
      lactate: l.lactate ?? null,
    })) : [];
    const isStrava = id.startsWith('strava-') || merged?.source === 'strava' || merged?.type === 'strava' || !!merged?.stravaId;
    const isFit = id.startsWith('fit-') || merged?.source === 'fit' || merged?.type === 'fit';
    const isGarmin = id.startsWith('garmin-') || merged?.source === 'garmin' || merged?.type === 'garmin';
    const isWatch = id.startsWith('polar-') || id.startsWith('coros-') || merged?.source === 'polar' || merged?.source === 'coros';
    if (isGarmin) throw new Error(t('activity.laps.saveUnsupportedGarmin'));
    if (isWatch) throw new Error(t('activity.laps.saveUnsupported'));
    setSavingLapsSet(true);
    try {
      if (isStrava) {
        const { updateStravaActivity } = await import('../../services/api.js');
        const stravaId = String(merged?.stravaId || id.replace(/^strava-/, ''));
        await updateStravaActivity(stravaId, { savedAutoLaps: payloadLaps }, athleteId || null);
      } else if (isFit) {
        const { updateFitTraining } = await import('../../services/api.js');
        await updateFitTraining(String(merged?._id || id.replace(/^fit-/, '')), { savedAutoLaps: payloadLaps }, athleteId || null);
      } else {
        const { updateTraining } = await import('../../services/api.js');
        await updateTraining(String(merged?._id || id.replace(/^regular-/, '')), { savedAutoLaps: payloadLaps });
      }
      setPersistedAutoLaps(payloadLaps);
    } finally {
      setSavingLapsSet(false);
    }
  }, [merged, athleteId, t]);

  const computeAutoLaps = useCallback((records, splitMinutes = null) => {
    if (!Array.isArray(records) || records.length < 30) return;
    const recs = records.filter(r => r != null);
    if (recs.length < 30) return;

    // Raw value: power for bike, speed (m/s) for run/swim
    const getVal = (r) => {
      const pw = Number(r.power ?? r.watts ?? 0);
      if (pw > 0) return pw;
      const spd = Number(r.speed ?? r.speed_ms ?? 0);
      return spd > 0 ? spd : 0;
    };

    // Time of a record (seconds from start)
    const getTime = (r, i) => Number(r.timeFromStart ?? r.timestamp ?? i);
    const t0 = getTime(recs[0], 0);

    // ── Fixed-time split ──────────────────────────────────────────────────────
    if (splitMinutes) {
      const splitSec = splitMinutes * 60;
      const tEnd = getTime(recs[recs.length - 1], recs.length - 1) - t0;
      const numSplits = Math.ceil(tEnd / splitSec);
      if (numSplits < 2 || numSplits > 200) return;
      const buckets = Array.from({ length: numSplits }, () => []);
      recs.forEach((r, i) => {
        const bi = Math.min(numSplits - 1, Math.floor((getTime(r, i) - t0) / splitSec));
        buckets[bi].push(r);
      });
      const built = buckets.filter(b => b.length > 5).map((b, bi) => buildLapFromRecs(b, bi));
      if (built.length >= 2) { setAutoLaps(built); return; }
    }

    // ── Smart split: ON/OFF interval detection ────────────────────────────────
    // 1. Smooth with a 20-second rolling window to kill noise
    const WIN = 20;
    const vals = recs.map(getVal);
    const smoothed = vals.map((_, i) => {
      const lo = Math.max(0, i - WIN), hi = Math.min(vals.length - 1, i + WIN);
      let sum = 0, cnt = 0;
      for (let j = lo; j <= hi; j++) { if (vals[j] > 0) { sum += vals[j]; cnt++; } }
      return cnt > 0 ? sum / cnt : 0;
    });

    // 2. k-means(2) on non-zero smoothed values to find work vs rest cluster centers.
    //    Start seeds at P25 and P75 so we always split the distribution.
    const nonZero = smoothed.filter(v => v > 0).sort((a, b) => a - b);
    if (nonZero.length < 30) return;
    let c1 = nonZero[Math.floor(nonZero.length * 0.25)]; // rest center seed
    let c2 = nonZero[Math.floor(nonZero.length * 0.75)]; // work center seed
    for (let iter = 0; iter < 30; iter++) {
      let s1 = 0, n1 = 0, s2 = 0, n2 = 0;
      for (const v of nonZero) {
        if (Math.abs(v - c1) <= Math.abs(v - c2)) { s1 += v; n1++; } else { s2 += v; n2++; }
      }
      const nc1 = n1 > 0 ? s1 / n1 : c1;
      const nc2 = n2 > 0 ? s2 / n2 : c2;
      if (Math.abs(nc1 - c1) < 0.1 && Math.abs(nc2 - c2) < 0.1) break;
      c1 = nc1; c2 = nc2;
    }
    // Ensure c1 < c2 (c1 = rest, c2 = work)
    if (c1 > c2) { const tmp = c1; c1 = c2; c2 = tmp; }
    const threshold = (c1 + c2) / 2;
    const separation = c2 > 0 ? (c2 - c1) / c2 : 0;

    // 3. If the two clusters are very close (< 15% apart) the training is
    //    steady-state — fall back to 10-minute fixed splits.
    if (separation < 0.15) {
      const fallbackMin = 10;
      const splitSec = fallbackMin * 60;
      const tEnd = getTime(recs[recs.length - 1], recs.length - 1) - t0;
      const numSplits = Math.ceil(tEnd / splitSec);
      if (numSplits < 2) return;
      const buckets = Array.from({ length: numSplits }, () => []);
      recs.forEach((r, i) => {
        const bi = Math.min(numSplits - 1, Math.floor((getTime(r, i) - t0) / splitSec));
        buckets[bi].push(r);
      });
      const built = buckets.filter(b => b.length > 5).map((b, bi) => buildLapFromRecs(b, bi));
      if (built.length >= 2) setAutoLaps(built);
      return;
    }

    // 4. Binary classify each second: true = work, false = rest
    const isWork = smoothed.map(v => v >= threshold);

    // 5. Group consecutive same-state seconds into raw segments
    const rawSegs = [];
    let segWork = isWork[0], segStart = 0;
    for (let i = 1; i <= recs.length; i++) {
      const w = i < recs.length ? isWork[i] : !segWork;
      if (w !== segWork) {
        rawSegs.push({ start: segStart, end: i, isWork: segWork });
        segStart = i; segWork = w;
      }
    }

    // 6. Merge short noise segments (< 30 s) into their neighbor
    const MIN_SEG = 30;
    const merged2 = [...rawSegs];
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < merged2.length; i++) {
        if (merged2[i].end - merged2[i].start < MIN_SEG) {
          if (i > 0) {
            merged2[i - 1].end = merged2[i].end;
          } else if (i < merged2.length - 1) {
            merged2[i + 1].start = merged2[i].start;
            merged2[i + 1].isWork = merged2[i + 1].isWork;
          }
          merged2.splice(i, 1);
          changed = true;
          break;
        }
      }
    }

    if (merged2.length < 2) return;

    // 7. Build lap objects
    const built = merged2.map((seg, i) => {
      const segRecs = recs.slice(seg.start, seg.end);
      const lap = buildLapFromRecs(segRecs, i);
      lap.intervalType = seg.isWork ? 'work' : 'recovery';
      return lap;
    });
    if (built.length >= 2) setAutoLaps(built);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBike]);

  // Build a synthetic lap object from a slice of records
  function buildLapFromRecs(segRecs, index) {
    // Parse a record's time value to seconds-from-epoch (or index fallback).
    // Strava records store timestamp as ISO string → Number() = NaN, so we must
    // detect and parse ISO strings explicitly.  FIT records use numeric timeFromStart.
    const getT = (r, i) => {
      if (r.timeFromStart != null) { const v = Number(r.timeFromStart); if (!isNaN(v)) return v; }
      if (r.timestamp != null) {
        const raw = r.timestamp;
        const v = typeof raw === 'string'
          ? new Date(raw).getTime() / 1000          // ISO → unix seconds
          : Number(raw) > 1e10 ? Number(raw) / 1000 // ms  → unix seconds
          : Number(raw);                             // already seconds
        if (!isNaN(v) && v > 0) return v;
      }
      return i; // fallback: record index (assumes ~1 rec/s)
    };
    // Duration = sum of sample-to-sample deltas, skipping recording gaps.
    // A paused Garmin simply stops writing records, so the timestamps jump —
    // (last − first) would bill the whole coffee stop to the lap. Anything
    // longer than PAUSE_GAP_S is treated as a pause and contributes 1 s (the
    // sample itself) instead of the gap.
    const PAUSE_GAP_S = 10;
    let dur = 0;
    let prevT = getT(segRecs[0], 0);
    for (let i = 1; i < segRecs.length; i++) {
      const t = getT(segRecs[i], i);
      const dt = t - prevT;
      if (dt > 0) dur += dt <= PAUSE_GAP_S ? dt : 1;
      prevT = t;
    }
    dur = Math.max(1, Math.round(dur) + 1);
    // Distance: prefer cumulative distance field diff, fallback to per-record deltas
    const d0 = Number(segRecs[0].distance ?? 0);
    const d1 = Number(segRecs[segRecs.length - 1].distance ?? 0);
    const dist = d1 > d0 ? d1 - d0
      : segRecs.reduce((s, r) => s + Number(r.distance_delta ?? 0), 0);
    const pwr  = segRecs.filter(r => Number(r.power ?? r.watts ?? 0) > 0);
    const hrs  = segRecs.filter(r => Number(r.heartRate ?? r.heart_rate ?? 0) > 0);
    const spds = segRecs.filter(r => Number(r.speed ?? r.speed_ms ?? 0) > 0);
    const avg  = (arr, fn) => arr.length > 0 ? arr.reduce((s, r) => s + fn(r), 0) / arr.length : 0;
    return {
      lapNumber: index + 1,
      elapsed_time: dur,
      moving_time: dur,
      distance: Math.abs(dist),
      average_watts: Math.round(avg(pwr, r => Number(r.power ?? r.watts ?? 0))),
      average_heartrate: Math.round(avg(hrs, r => Number(r.heartRate ?? r.heart_rate ?? 0))),
      average_speed: avg(spds, r => Number(r.speed ?? r.speed_ms ?? 0)),
      _isAutoLap: true,
    };
  }

  // Mobile detection + view tabs (TrainingPeaks-style)
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [mobileView, setMobileView] = useState('summary'); // 'summary' | 'laps' | 'edit'
  const [peaksFocus, setPeaksFocus] = useState(null);
  const [tssMode, setTssMode] = useState('power');

  useEffect(() => {
    setPeaksFocus(null);
  }, [a?.id, a?._id]);

  // Planned workout editing state
  const [plannedWorkout, setPlannedWorkout] = useState(initialPlannedWorkout || null);

  // Completed metadata edit state
  const [completedForm, setCompletedForm] = useState({ title: '', description: '', distanceKm: '', durationDisplay: '', tss: '', calories: '', rpe: '', lactate: '', whenDate: '', whenTime: '' });
  // Seeded date/time snapshot — startDate is only sent on save when the user
  // actually changed one of the two fields.
  const initialWhenRef = useRef({ whenDate: '', whenTime: '' });
  const [savingCompleted, setSavingCompleted] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [editingCompleted, setEditingCompleted] = useState(false); // desktop inline edit of the completed activity
  const [durationPickerField, setDurationPickerField] = useState(null); // 'planned' | 'completed' | null (mobile wheel)

  useEffect(() => {
    if (mobileView !== 'edit') setDurationPickerField(null);
  }, [mobileView]);

  // Smart duration parser: "2" → 120 min, "2:30" → 150 min, "90" → 90 min, "1:30:00" → 90 min
  const parseDurationToMinutes = (raw) => {
    const s = String(raw).trim().toLowerCase();
    if (!s) return null;
    if (s.includes(':')) {
      const parts = s.split(':').map(Number);
      if (parts.length === 2) return parts[0] * 60 + (parts[1] || 0);
      if (parts.length === 3) return parts[0] * 60 + (parts[1] || 0) + Math.round((parts[2] || 0) / 60);
      return null;
    }
    if (s.endsWith('h')) return parseFloat(s) * 60;
    if (s.endsWith('m')) return parseFloat(s);
    const n = parseFloat(s);
    if (isNaN(n)) return null;
    // ≤9 plain number → hours (user typed "2" → 2 h)
    return n <= 9 ? n * 60 : n;
  };
  const formatMinutes = (mins) => {
    if (!mins) return '';
    const h = Math.floor(mins / 60), m = Math.round(mins % 60);
    return `${h}:${String(m).padStart(2, '0')}`;
  };

  // Swim sessions are entered in metres (pool distances: 1500, 3000…), so a
  // bare number should be read as metres, not kilometres.
  const formSport = String(
    plannedWorkout?.sport || initialPlannedWorkout?.sport || activity?.sport || activity?.type || ''
  ).toLowerCase();
  const isSwimForm = formSport.includes('swim');
  const unitSystem = userUnitSystem(authUser || profileProp);

  const initDurMins = initialPlannedWorkout?.plannedDuration
    ? Math.round(initialPlannedWorkout.plannedDuration / 60) : null;

  // Smart distance parser → metres (respects imperial / swim).
  const parsePlanDistanceToMetres = (raw) => parseDistanceInputToMetres(raw, unitSystem, { isSwim: isSwimForm });

  const planDistanceMetresToDisplay = (raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    const metres = n >= 100 ? n : n * 1000;
    return formatDistanceFieldDisplay(metres, unitSystem, { isSwim: isSwimForm });
  };

  const initDistMetres = (() => {
    const n = Number(initialPlannedWorkout?.plannedDistance);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n >= 100 ? n : n * 1000;
  })();

  const [planForm, setPlanForm] = useState({
    title: initialPlannedWorkout?.title || '',
    comment: plannedCommentText(initialPlannedWorkout),
    description: plannedDescriptionOnly(initialPlannedWorkout),
    durationDisplay: initDurMins ? formatMinutes(initDurMins) : '',
    durationMins: initDurMins,
    distanceDisplay: initDistMetres ? formatDistanceFieldDisplay(initDistMetres, unitSystem, { isSwim: isSwimForm }) : '',
    distanceKm: initDistMetres ? formatDistanceInputFromMetres(initDistMetres, unitSystem, { isSwim: isSwimForm }) : '',
    targetTss: initialPlannedWorkout?.targetTss ? String(initialPlannedWorkout.targetTss) : '',
  });
  const [savingPlan, setSavingPlan] = useState(false);

  // Strava-style share sheet — opens from the header arrow-up icon. Carousel
  // of 1080×1920 templates → PNG → Capacitor Share / Web Share API.
  const [shareOpen, setShareOpen] = useState(false);

  // Compare panel (desktop)
  const [showCompareDesktop, setShowCompareDesktop] = useState(false);
  const [nestedActivity, setNestedActivity] = useState(null);

  // Escape to close
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  // ── Activity data (use merged = summary + full detail) ──
  const [loadedProfile, setLoadedProfile] = useState(null);
  const profileVersion = useAthleteProfileVersion(athleteId);

  useEffect(() => {
    if (profileProp) {
      setLoadedProfile(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const selfId = String(authUser?._id || authUser?.id || '');
        const aid = String(athleteId || selfId || '');
        const path = aid && aid !== selfId ? `/user/athlete/${aid}/profile` : '/user/profile';
        const { data } = await api.get(path);
        if (!cancelled) setLoadedProfile(data);
      } catch (e) {
        console.warn('ActivityFullModal: profile load failed, using auth user', e);
        if (!cancelled) setLoadedProfile(null);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [profileProp, athleteId, authUser?._id, authUser?.id, profileVersion]);

  const athleteProfile = profileProp || loadedProfile;
  const tssProfile = athleteProfile || (viewingSomeoneElse ? null : authUser);
  const zonesProfile = zonesProfileFor({ viewingSomeoneElse, athleteProfile, viewer: authUser });
  const zonesAthleteId = viewingSomeoneElse ? athleteId : null;

  // The editor opens at the top of the left column, and the button that opens
  // it can be most of a column further down — so from the Planned section it
  // looked like Edit had done nothing at all.
  const editorRef = useRef(null);
  useEffect(() => {
    if (!editingCompleted) return;
    // A timeout, because the column needs a beat to take the editor's height
    // into its own scroll height. And an instant jump rather than a smooth
    // one: a smooth scroll is animated by the compositor and quietly does
    // nothing when the tab is not compositing, which is a strange failure to
    // leave in a control that is supposed to be reliable.
    const id = setTimeout(() => {
      editorRef.current?.scrollIntoView({ block: 'start' });
    }, 60);
    return () => clearTimeout(id);
  }, [editingCompleted]);
  const title = merged.titleManual || merged.title || merged.name || merged.originalFileName || t('activityFallback');
  const displayTitle = (() => {
    const fromPlan = String(plannedWorkout?.title || '').trim();
    if (fromPlan) return fromPlan;
    const linked = String(merged.linkedTrainingTitle || '').trim();
    if (linked) return linked;
    return String(title || t('activityFallback')).trim() || t('activityFallback');
  })();
  // Prefer *moving* time (excludes pauses / auto-stop) over elapsed time so
  // a Strava ride with 30 min of coffee-stop pauses reports the actual saddle
  // time. Falls back to elapsed only when moving is missing (very old uploads,
  // some manually-logged trainings). Matters for pace / TSS / Edit-form prefill.
  const dur = Number(
    merged.movingTime || merged.moving_time || merged.totalTimerTime ||
    merged.duration || merged.elapsed_time || merged.totalElapsedTime || merged.elapsedTime ||
    0
  );
  const dist = Number(merged.distance || merged.totalDistance || 0);
  const powerTss = computePowerTss(merged, tssProfile);
  const hrTss = computeHrTss(merged, tssProfile);
  const availableTssModes = getAvailableTssModes(merged, tssProfile);
  const tssToggleable = canToggleTss(merged, tssProfile);
  const tssLabel = tssModeLabel(tssMode, { isBike, isRun, isSwim, activity: merged });
  const nextTssLabel = tssModeLabel(cycleTssMode(tssMode, availableTssModes), { isBike, isRun, isSwim, activity: merged });
  const tssToggleHint = tssToggleable ? t('activity.switchTo', { label: nextTssLabel }) : tssToggleDisabledReason(merged, tssProfile);
  const tss = resolveActivityTss(merged, tssProfile, { user: tssProfile, mode: tssMode });
  const activityKey = getActivityAppId(a);
  useEffect(() => {
    setTssMode(getActivityTssDisplayMode(merged, tssProfile, tssProfile));
    // Granular deps — avoid resetting mode on every merged object reference change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityKey, powerTss, hrTss, merged.tssDisplayMode, merged.manualTss, merged.trainingStressScore, tssProfile?.powerZones, tssProfile?.trainingPreferences?.tssDisplayMode, tssProfile?.trainingPreferences?.tssDisplayModeBySport]);

  const persistTssMode = async (nextMode) => {
    const { kind, externalId } = resolveActivitySaveKind(merged);
    if (!kind || !externalId) return;
    const payload = { tssDisplayMode: nextMode };
    if (kind === 'strava') {
      const { updateStravaActivity } = await import('../../services/api.js');
      await updateStravaActivity(externalId, payload, athleteId);
    } else if (kind === 'garmin') {
      const { updateGarminActivity } = await import('../../services/api.js');
      await updateGarminActivity(externalId, payload, athleteId);
    } else if (kind === 'polar' || kind === 'coros') {
      const { updateWatchActivity } = await import('../../services/api.js');
      await updateWatchActivity(kind, externalId, payload, athleteId);
    } else if (kind === 'fit') {
      const { updateFitTraining } = await import('../../services/api.js');
      await updateFitTraining(externalId, payload, athleteId || null);
    }
    setDetail((prev) => ({ ...(prev || {}), tssDisplayMode: nextMode }));
  };

  const flipTssMode = () => {
    if (!tssToggleable) return;
    const next = cycleTssMode(tssMode, availableTssModes);
    setTssMode(next);
    clearFormFitnessCache();
    notifyTssDisplayModeChanged(next);
    const appId = getActivityAppId(merged);
    const mergedNext = { ...merged, tssDisplayMode: next };
    const computed = resolveActivityTss(mergedNext, tssProfile, { user: tssProfile, mode: next });
    propagateCompletedSave({
      id: appId,
      tssDisplayMode: next,
      ...(computed > 0 ? { tss: Math.round(computed) } : {}),
    });
    persistTssMode(next).catch((err) => {
      console.error('Failed to save per-workout TSS mode', err);
      setTssMode(tssMode);
    });
  };

  // Keep edit-form TSS in sync when toggling power ↔ hr (computed only, not manual override).
  useEffect(() => {
    if (tssMode === 'manual') return;
    const computed = resolveActivityTss(merged, tssProfile, { user: tssProfile, mode: tssMode });
    if (computed > 0) {
      setCompletedForm((p) => ({ ...p, tss: String(Math.round(computed)) }));
    }
  }, [tssMode, activityKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Use actual average power for `power` — don't fall through to NP, otherwise
  // np === power and the NP label is never shown (the condition below checks ≠).
  //
  // A Garmin summary stores the heart rate and leaves the rest on the trace.
  // The chart was already drawing power, cadence and the climb; the pills
  // beside it only read the summary, so they stayed empty. The trace fills
  // whatever the summary did not bring.
  const trace = useMemo(() => summarizeTrace(chartTraining?.records), [chartTraining]);
  const power = Number(merged.avgPower || merged.averagePower || merged.average_watts || 0) || trace.avgPower || 0;
  const np    = Number(merged.normalizedPower || merged.weightedAveragePower || merged.weighted_average_watts || 0) || trace.normalizedPower || 0;
  const hr    = Number(merged.averageHeartRate || merged.average_heartrate || merged.avgHR || merged.avgHeartRate || 0);
  const maxHR = Number(merged.maxHeartRate || merged.max_heartrate || merged.maxHr || 0) || trace.maxHeartRate || 0;
  const maxPower = Number(merged.maxPower || merged.max_watts || merged.maxWatts || 0) || trace.maxPower || 0;
  const calories = resolveActivityCaloriesKcal(merged);
  const rpe = Number(merged.rpe || merged.RPE || 0);
  const sessionLactate = merged.lactate != null ? Number(merged.lactate) : null;
  const elevation = Number(merged.totalElevationGain || merged.elevationGain || merged.total_elevation_gain || 0) || trace.elevationGain || 0;
  // Strava reports running cadence as strides/min — one foot. The per-second
  // records are already doubled to spm when they are built (normCad, above),
  // so taking this average raw printed 84 next to a min of 100 and a max of
  // 180: three numbers, two different units, one of them impossible. FIT files
  // already store full spm and must not be doubled again.
  const cadenceRaw = Number(merged.averageCadence || merged.average_cadence || merged.avgCadence || 0) || trace.avgCadence || 0;
  const cadence = String(merged?.id || merged?._id || a?.id || a?._id || '').startsWith('strava-')
    ? (stravaHalfCadenceToSpm(cadenceRaw, sport) ?? cadenceRaw)
    : cadenceRaw;
  const avgSpeed  = Number(merged.avgSpeed || merged.averageSpeed || merged.average_speed || 0);
  const actDate   = merged.date || merged.timestamp || merged.startDate || merged.start_time;
  const dateStr   = actDate ? new Date(actDate).toLocaleDateString(getLocale('en-GB'), { weekday:'long', month:'long', day:'numeric', year:'numeric' }) : '';
  const notes = merged.description || merged.notes || '';
  const planComment = plannedCommentText(plannedWorkout);
  const planDescription = plannedDescriptionOnly(plannedWorkout);
  const commentsTarget = resolveCommentsTarget(merged, plannedWorkout);

  // Weather keys off the completed activity, not off commentsTarget — that
  // points at the planned workout when there is one, and a plan has no GPS.
  // Manual entries return null: nothing to look a location up from.
  const activityWeatherKey = useMemo(() => {
    const id = String(merged?.id || merged?._id || '');
    if (id.startsWith('strava-') || merged?.source === 'strava' || merged?.type === 'strava' || merged?.stravaId) {
      const raw = String(merged?.stravaId || id.replace(/^strava-/, ''));
      return raw ? `strava-${raw}` : null;
    }
    if (id.startsWith('fit-') || merged?.source === 'fit' || merged?.type === 'fit') {
      const raw = String(merged?._id || id.replace(/^fit-/, ''));
      return raw ? `fit-${raw}` : null;
    }
    if (id.startsWith('garmin-') || merged?.source === 'garmin' || merged?.type === 'garmin' || merged?.garminId) {
      const raw = String(merged?.garminId || id.replace(/^garmin-/, ''));
      return raw ? `garmin-${raw}` : null;
    }
    return null;
  }, [merged]);

  const fmtDur = (s) => {
    if (!s) return '—';
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = Math.floor(s%60);
    return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
  };
  const fmtDist = (d) => (d > 0 ? formatDistance(d, unitSystem).formatted : '—');
  const fmtElev = (e) => (e > 0 ? formatElevation(e, unitSystem).formatted : '—');
  // Distance ÷ duration first, so an edited distance moves the pace with it.
  const paceStr = resolveAvgPace({
    sport: isRun ? 'run' : (isSwim ? 'swim' : null),
    avgSpeed, distance: dist, durationSec: dur, unitSystem,
  });

  // Laps. Memoized so the empty fallback is not a new array every render —
  // CI treats that as an error in the split memo below.
  const laps = useMemo(
    () => (Array.isArray(merged.laps) ? merged.laps : []),
    [merged.laps],
  );
  const fmtLapDur = (s) => fmtLapClock(s);
  const hasRunSplits = useMemo(() => {
    if (!isRun) return false;
    return buildRunSplits(laps, chartTraining?.records || [], {
      lapTimeSource: isStravaActivity ? 'strava' : 'fit',
      unitSystem,
    }).length >= 1;
  }, [isRun, laps, chartTraining?.records, isStravaActivity, unitSystem]);

  // ── Title suggested from the detected interval structure ──
  // When an activity still has a generic name ("Morning Ride", "Afternoon
  // Swim"…) and no manual title, and its laps reveal a repeated structure, we
  // offer a name such as "Bike LT2 5×8min". It used to be SAVED the moment the
  // activity was opened — by whoever opened it, a coach included — so simply
  // looking at a swim renamed it, and the calendar went on showing the old
  // name until a reload. Now it is only offered; one tap applies it.
  const [suggestedTitle, setSuggestedTitle] = useState(null);
  const [applyingTitle, setApplyingTitle] = useState(false);
  useEffect(() => {
    setSuggestedTitle(null);
    if (!Array.isArray(merged?.laps) || merged.laps.length < 3) return;
    if (merged.titleManual) return; // respect manual names
    const curTitle = String(merged.title || merged.name || '').trim();
    if (curTitle && !isGenericTitle(curTitle)) return; // keep meaningful names
    const catLabel = merged.category ? (getCategory?.(merged.category)?.label || null) : null;
    const sportKey = /run/i.test(merged.sport || '') ? 'run' : /swim/i.test(merged.sport || '') ? 'swim' : 'bike';
    const structured = buildStructureTitle(merged.laps, { categoryLabel: catLabel, sport: sportKey });
    if (!structured || structured === curTitle) return;
    setSuggestedTitle(structured);
    // Keyed on identity + the fields that decide the suggestion; the rest are
    // read for the payload only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged?.id, merged?._id, merged?.laps, merged?.titleManual, merged?.title, merged?.category, getCategory]);

  // ── Names offered under the title field ──
  // From the laps and from the names used before, whatever the session is
  // called now. Picking one only fills the field; Save changes stores it.
  const [titleQuery, setTitleQuery] = useState(null); // what was typed; null until then
  const [usedTitles, setUsedTitles] = useState([]);
  const titleFieldOpen = editingCompleted || mobileView === 'edit';
  // Null for a gym session or yoga: those must not be offered "Bike 1h".
  const titleSport = isSwim ? 'swim' : isRun ? 'run' : isBike ? 'bike' : null;
  useEffect(() => { setTitleQuery(null); }, [activityKey, titleFieldOpen]);
  useEffect(() => {
    if (!titleFieldOpen) return undefined;
    let cancelled = false;
    getUsedActivityTitles({ sport: titleSport, athleteId })
      .then((list) => { if (!cancelled) setUsedTitles(list); })
      .catch(() => { if (!cancelled) setUsedTitles([]); }); // the ones from the laps still show
    return () => { cancelled = true; };
  }, [titleFieldOpen, titleSport, athleteId]);
  const titleOptions = useMemo(() => {
    if (!titleFieldOpen) return [];
    return titleSuggestions({
      current: completedForm.title,
      query: titleQuery,
      laps,
      sport: titleSport,
      categoryLabel: merged.category ? (getCategory?.(merged.category)?.label || null) : null,
      durationSec: dur,
      distanceM: dist,
      planTitle: plannedWorkout?.title || null,
      originalTitle: detail?.name || a?.name || null,
      used: usedTitles,
    });
  }, [titleFieldOpen, completedForm.title, titleQuery, laps, titleSport, merged.category, getCategory, dur, dist, plannedWorkout?.title, detail?.name, a?.name, usedTitles]);
  const setFormTitle = (v) => {
    setCompletedForm((p) => ({ ...p, title: v }));
    setPlanForm((p) => ({ ...p, title: v }));
  };

  const applySuggestedTitle = async () => {
    const structured = suggestedTitle;
    if (!structured || applyingTitle) return;
    setApplyingTitle(true);
    try {
      const id = String(merged.id || merged._id || '');
      const isStrava = !!merged.stravaId || merged.source === 'strava' || merged.type === 'strava' || id.startsWith('strava-');
      const isFit    = merged.source === 'fit' || merged.type === 'fit' || id.startsWith('fit-') || (!!merged.timestamp && !isStrava && !merged._id);
      const { updateStravaActivity, updateFitTraining, updateTraining } = await import('../../services/api.js');
      if (isStrava) {
        await updateStravaActivity(String(merged.stravaId || id.replace(/^strava-/, '')), { title: structured }, athleteId || null);
      } else if (isFit) {
        await updateFitTraining(String(merged._id || id.replace(/^fit-/, '')), { titleManual: structured }, athleteId || null);
      } else if (merged._id) {
        await updateTraining(String(merged._id), { title: structured });
      } else {
        return;
      }
      setDetail((prev) => ({ ...(prev || {}), titleManual: structured, title: structured }));
      setSuggestedTitle(null);
      try {
        window.dispatchEvent(new CustomEvent('activityTitleUpdated', { detail: { id: String(merged.id || merged._id || ''), title: structured } }));
      } catch { /* ignore */ }
    } catch { /* keep the suggestion so it can be tried again */ }
    finally { setApplyingTitle(false); }
  };

  // ── Save as template ──
  // The session that was actually ridden, filed with the athlete's own
  // templates: its laps become the steps (utils/lapsToTemplateSteps), and the
  // name, sport, category and difficulty are asked in a small sheet first.
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateStatus, setTemplateStatus] = useState(null); // 'saved' | 'failed' | null
  const templateSport = templateSportOf(merged?.sport || a?.sport);
  const templateSteps = useMemo(
    () => (templateDialogOpen ? lapsToTemplateSteps(laps, { sport: templateSport }) : []),
    [templateDialogOpen, laps, templateSport],
  );
  const templateInitialName = () => {
    const catLabel = merged?.category ? (getCategory?.(merged.category)?.label || null) : null;
    return suggestedTitle
      || buildStructureTitle(laps, { categoryLabel: catLabel ? tc(catLabel) : null, sport: templateSport })
      || displayTitle;
  };
  useEffect(() => {
    if (templateStatus !== 'saved') return undefined;
    const id = setTimeout(() => setTemplateStatus(null), 3500);
    return () => clearTimeout(id);
  }, [templateStatus]);
  const saveAsTemplate = async ({ name, sport, category, description, comment, difficulty }) => {
    if (savingTemplate) return;
    setSavingTemplate(true);
    try {
      const sportKey = sport || templateSport;
      // Steps follow the sport picked in the sheet: watts for a ride, pace on foot.
      const steps = sportKey === templateSport ? templateSteps : lapsToTemplateSteps(laps, { sport: sportKey });
      const saved = await createWorkoutTemplate({
        name, sport: sportKey, steps, description, comment,
        tags: category ? [category] : [],
        ...(difficulty ? { difficulty } : {}),
      });
      try { window.dispatchEvent(new CustomEvent('workoutTemplateSaved', { detail: saved })); } catch { /* ignore */ }
      setTemplateDialogOpen(false);
      setTemplateStatus('saved');
    } catch {
      setTemplateStatus('failed');
    } finally {
      setSavingTemplate(false);
    }
  };
  const templateDialog = templateDialogOpen ? (
    <SaveTemplateDialog
      initialName={templateInitialName()}
      initialCategory={merged?.category || ''}
      categories={allCategories || []}
      initialSport={templateSport}
      sportOptions={['bike', 'run', 'swim']}
      initialDifficulty={suggestDifficulty(merged?.category)}
      difficulties={TEMPLATE_DIFFICULTIES}
      saving={savingTemplate}
      note={[
        templateSteps.length > 0
          ? t('planner:saveTemplate.stepsFromLaps', { count: templateSteps.length })
          : t('planner:saveTemplate.noLaps'),
        templateStatus === 'failed' ? t('activity.saveTemplate.failed') : null,
      ].filter(Boolean).join(' · ')}
      onSave={saveAsTemplate}
      onClose={() => { setTemplateDialogOpen(false); setTemplateStatus(null); }}
    />
  ) : null;
  const templateSavedNote = templateStatus === 'saved' ? (
    <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600" role="status">
      <BookmarkIcon className="w-3.5 h-3.5" />
      {t('activity.saveTemplate.saved')}
    </div>
  ) : null;

  const titleSuggestion = suggestedTitle && !plannedWorkout?.title ? (
    <div className="mt-1 flex items-center gap-1.5 min-w-0">
      <button
        type="button"
        onClick={applySuggestedTitle}
        disabled={applyingTitle}
        className="inline-flex items-center gap-1 min-w-0 px-2 py-0.5 rounded-full border border-primary/30 bg-primary/5 text-primary text-[11px] font-semibold hover:bg-primary/10 disabled:opacity-50"
        title={t('activity.rename.title')}
      >
        <span className="shrink-0">{t('activity.rename.to')}</span>
        <span className="truncate">“{suggestedTitle}”</span>
      </button>
      <button
        type="button"
        onClick={() => setSuggestedTitle(null)}
        className="shrink-0 text-[11px] text-gray-400 hover:text-gray-600 px-1"
        aria-label={t('activity.rename.dismiss')}
      >
        ×
      </button>
    </div>
  ) : null;

  // Planned workout data
  const plannedDur  = plannedWorkout ? plannedWorkoutDurationSecs(plannedWorkout, dur) : 0;
  const plannedTss  = plannedWorkout ? Number(plannedWorkout.targetTss || 0) : 0;
  // Treat plannedDistance as metres, but heal legacy km-stored values
  // (< 100 means it's km from the old buggy build).
  const plannedDist = plannedWorkout
    ? (() => { const n = Number(plannedWorkout.plannedDistance || 0); return n > 0 && n < 100 ? n * 1000 : n; })()
    : 0;
  // Skip duration-ratio compliance for implausibly long plans (legacy bad data
  // where '30:00' was parsed as 30 hours). The merged-card pairing covers the
  // 'completed' signal already, so we don't want a false 'Missed' here.
  const complianceRow = (plannedDur > 0 && plannedDur < 24 * 3600 && dur > 0)
    ? getCompliance(plannedDur, dur) : null;

  const handleSavePlan = async () => {
    setSavingPlan(true);
    try {
      const { createPlannedWorkout, updatePlannedWorkout } = await import('../../services/workoutPlannerApi.js');
      // Prefer the (possibly just edited) date field so a moved workout takes
      // its linked plan along to the new day.
      const dateForPlan = completedForm.whenDate
        || (actDate ? new Date(actDate).toISOString().slice(0,10) : new Date().toISOString().slice(0,10));
      const sportForPlan = isBike ? 'bike' : isRun ? 'run' : isSwim ? 'swim' : 'bike';
      const durSecsFromForm = parseDurationToSeconds(planForm.durationDisplay, 'hm');
      const durMins = planForm.durationMins || parseDurationToMinutes(planForm.durationDisplay);
      // Fall back to re-parsing the display (e.g. user typed "3000" and hit
      // Save before the field blurred) so swim metres still convert to km.
      const distMetresRaw = planForm.distanceKm !== '' && planForm.distanceKm != null
        ? parsePlanDistanceToMetres(String(planForm.distanceKm))
        : parsePlanDistanceToMetres(planForm.distanceDisplay);
      const distMetres = Number.isFinite(distMetresRaw) && distMetresRaw > 0 ? distMetresRaw : null;
      const payload = {
        title: planForm.title || title,
        comment: (planForm.comment || '').trim() || undefined,
        description: planForm.description,
        coachNotes: '',
        sport: sportForPlan,
        date: dateForPlan,
        plannedDuration: (durSecsFromForm != null && durSecsFromForm > 0)
          ? durSecsFromForm
          : (durMins ? Math.round(durMins * 60) : (plannedWorkoutDurationSecs(plannedWorkout) || undefined)),
        ...(distMetres != null && { plannedDistance: Math.round(distMetres) }),
        ...(planForm.targetTss !== '' && { targetTss: Number(planForm.targetTss) || 0 }),
      };
      // Link this plan to the open completed activity so planner/calendar pairing stays stable.
      const activityId = getActivityAppId(merged);
      if (activityId && dur > 0) {
        payload.status = 'completed';
        payload.completedTrainingId = activityId;
        if (merged.stravaId) payload.stravaActivityId = String(merged.stravaId);
        const isFitLink = merged.source === 'fit' || merged.type === 'fit'
          || activityId.startsWith('fit-') || (!!merged.timestamp && !merged.stravaId && merged._id);
        if (isFitLink && merged._id) payload.fitTrainingId = String(merged._id);
      }
      let saved;
      if (plannedWorkout?._id) {
        saved = await updatePlannedWorkout(plannedWorkout._id, payload, athleteId);
      } else {
        saved = await createPlannedWorkout(payload, athleteId);
      }
      setPlannedWorkout(saved);
      const savedDistDisplay = planDistanceMetresToDisplay(saved.plannedDistance);
      const savedDistMetres = (() => {
        const n = Number(saved.plannedDistance);
        if (!Number.isFinite(n) || n <= 0) return null;
        return n >= 100 ? n : n * 1000;
      })();
      setPlanForm({
        title: saved.title || '',
        comment: plannedCommentText(saved),
        description: plannedDescriptionOnly(saved),
        durationDisplay: saved.plannedDuration ? fmtDur(saved.plannedDuration) : '',
        durationMins: saved.plannedDuration ? saved.plannedDuration / 60 : null,
        distanceKm: savedDistMetres ? formatDistanceInputFromMetres(savedDistMetres, unitSystem, { isSwim: isSwimForm }) : '',
        distanceDisplay: savedDistDisplay || '',
        targetTss: saved.targetTss != null ? String(saved.targetTss) : '',
      });
      if (onPlannedSaved) onPlannedSaved(saved);
      try {
        window.dispatchEvent(new CustomEvent('plannedWorkoutUpdated', { detail: { planned: saved } }));
      } catch { /* ignore */ }
      clearFormFitnessCache();

      // Propagate the title change to the underlying activity (Strava / FIT / regular)
      // so it shows up in TrainingStats, FitAnalysis, calendar lists, etc.
      const newTitle = (planForm.title || '').trim();
      if (newTitle && newTitle !== title) {
        try {
          const id = String(merged.id || merged._id || '');
          // Detect source from multiple signals — bare numeric Strava ids
          // (no "strava-" prefix) used to fall through to updateTraining and
          // 500'd because they aren't valid Mongo ObjectIds.
          const isStrava = !!merged.stravaId || merged.source === 'strava' || merged.type === 'strava' || id.startsWith('strava-');
          const isFit    = merged.source === 'fit' || merged.type === 'fit' || id.startsWith('fit-') || (!!merged.timestamp && !isStrava && !merged._id);
          if (isStrava) {
            const stravaId = String(merged.stravaId || id.replace(/^strava-/, ''));
            const { updateStravaActivity } = await import('../../services/api.js');
            await updateStravaActivity(stravaId, { title: newTitle }, athleteId || null);
          } else if (isFit) {
            const fitId = String(merged._id || id.replace(/^fit-/, ''));
            const { updateFitTraining } = await import('../../services/api.js');
            await updateFitTraining(fitId, { titleManual: newTitle }, athleteId || null);
          } else if (merged._id) {
            const { updateTraining } = await import('../../services/api.js');
            await updateTraining(String(merged._id), { title: newTitle });
          }
          setDetail(prev => ({ ...(prev || {}), titleManual: newTitle, title: newTitle }));
          setCompletedForm(p => ({ ...p, title: newTitle }));
          try {
            const evtId = String(merged.id || merged._id || '');
            window.dispatchEvent(new CustomEvent('activityTitleUpdated', { detail: { id: evtId, title: newTitle } }));
          } catch { /* ignore */ }
        } catch (titleErr) {
          console.error('Failed to propagate planned title to activity', titleErr);
        }
      }
    } catch (err) {
      console.error('Failed to save planned workout', err);
      throw err;
    } finally {
      setSavingPlan(false);
    }
  };

  const planSteps = Array.isArray(plannedWorkout?.steps) ? plannedWorkout.steps : [];
  // "@ 88-93% FTP" is only a number once the athlete's thresholds are known.
  const zoneContext = useMemo(() => zoneContextFromProfile(tssProfile), [tssProfile]);

  // ── Seed completed-metadata form when opening a different activity ──
  useEffect(() => {
    // Written the way the Planned box beside it writes distance — with its
    // unit. A bare number in one column and "5 km" in the other left the
    // athlete to guess which unit the empty-looking box wanted, and a 5 km
    // swim typed as 5000 into a field that meant kilometres is a session a
    // thousand times too long.
    const distDisplayVal = dist > 0
      ? formatDistanceFieldDisplay(dist, unitSystem, { isSwim: isSwimForm })
      : '';
    const durDisplay = dur > 0 ? fmtDur(dur) : '';
    const formTitle = String(plannedWorkout?.title || '').trim() || title || '';
    // Local wall-clock date + time of the activity (editable in the form).
    let whenDate = '';
    let whenTime = '';
    const d = actDate ? new Date(actDate) : null;
    if (d && !Number.isNaN(d.getTime())) {
      const pad = (n) => String(n).padStart(2, '0');
      whenDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      whenTime = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    initialWhenRef.current = { whenDate, whenTime };
    setCompletedForm({
      title: formTitle,
      description: notes || '',
      distanceKm: distDisplayVal,
      durationDisplay: durDisplay,
      tss: tss > 0 ? String(Math.round(tss)) : '',
      calories: calories > 0 ? String(Math.round(calories)) : '',
      rpe: rpe > 0 ? String(rpe) : '',
      lactate: sessionLactate != null ? String(sessionLactate) : '',
      whenDate,
      whenTime,
    });
  }, [activityKey, plannedWorkout?.title, plannedWorkout?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Strava detail (kilojoules, saved calories, rpe) loads after the modal opens —
  // back-fill completed fields when they arrive without clobbering user edits.
  useEffect(() => {
    if (!detail) return;
    const kcal = resolveActivityCaloriesKcal(merged);
    const detailRpe = Number(merged.rpe || merged.RPE || 0);
    const detailLactate = merged.lactate != null ? Number(merged.lactate) : null;
    setCompletedForm((p) => {
      const next = { ...p };
      if (kcal > 0 && p.calories === '') next.calories = String(kcal);
      if (dur > 0 && p.durationDisplay === '') next.durationDisplay = fmtDur(dur);
      if (dist > 0 && p.distanceKm === '') {
        next.distanceKm = formatDistanceFieldDisplay(dist, unitSystem, { isSwim: isSwimForm });
      }
      if (detailRpe > 0 && p.rpe === '') next.rpe = String(detailRpe);
      if (detailLactate != null && Number.isFinite(detailLactate) && p.lactate === '') {
        next.lactate = String(detailLactate);
      }
      return next;
    });
  }, [activityKey, detail, merged]); // eslint-disable-line react-hooks/exhaustive-deps -- dur and dist come from merged

  // Persist a category change immediately (no submit button — quick tag).
  const handleCategoryChange = useCallback(async (nextCategory) => {
    try {
      const appId = getActivityAppId(merged);
      const { kind, externalId } = resolveActivitySaveKind(merged);
      const value = nextCategory || null;
      setDetail(prev => ({ ...(prev || {}), category: value }));

      if (!kind || !externalId) return;

      if (kind === 'strava') {
        const { updateStravaActivity } = await import('../../services/api.js');
        await updateStravaActivity(externalId, { category: value }, athleteId);
      } else if (kind === 'garmin') {
        const { updateGarminActivity } = await import('../../services/api.js');
        await updateGarminActivity(externalId, { category: value }, athleteId);
      } else if (kind === 'polar' || kind === 'coros') {
        const { updateWatchActivity } = await import('../../services/api.js');
        await updateWatchActivity(kind, externalId, { category: value }, athleteId);
      } else if (kind === 'fit') {
        const { updateFitTraining } = await import('../../services/api.js');
        await updateFitTraining(externalId, { category: value }, athleteId || null);
      } else if (kind === 'regular') {
        const { updateTraining } = await import('../../services/api.js');
        await updateTraining(externalId, { category: value });
      }
      try {
        window.dispatchEvent(new CustomEvent('activityCategoryUpdated', { detail: { id: appId, category: value } }));
      } catch { /* ignore */ }

      // Mirror the category to the linked planned workout so the plan card
      // and the activity stay in sync. Only sync when the plan's existing
      // category differs to avoid a needless PUT on every save.
      if (plannedWorkout?._id && plannedWorkout.category !== value) {
        try {
          const { updatePlannedWorkout } = await import('../../services/workoutPlannerApi.js');
          const saved = await updatePlannedWorkout(plannedWorkout._id, { category: value }, athleteId);
          setPlannedWorkout(saved);
          if (onPlannedSaved) onPlannedSaved(saved);
        } catch (planErr) {
          console.error('Failed to mirror category to planned workout', planErr);
        }
      }
    } catch (err) {
      console.error('Failed to save category', err);
    }
  }, [merged, plannedWorkout, athleteId, onPlannedSaved]);

  // This session was not that plan. The plan goes back to planned and
  // stays unpaired until the athlete points it at a session by hand.
  const [unpairing, setUnpairing] = useState(false);
  const unpairPlan = useCallback(async () => {
    if (!plannedWorkout?._id || unpairing) return;
    setUnpairing(true);
    try {
      const { updatePlannedWorkout } = await import('../../services/workoutPlannerApi.js');
      const saved = await updatePlannedWorkout(
        plannedWorkout._id,
        { completedTrainingId: null, unpaired: true, status: 'planned', stravaActivityId: null, fitTrainingId: null },
        athleteId,
      );
      setPlannedWorkout(null);
      if (onPlannedSaved) onPlannedSaved(saved);
      try { window.dispatchEvent(new CustomEvent('plannedWorkoutUpdated', { detail: { planned: saved } })); } catch { /* ignore */ }
      clearFormFitnessCache();
    } catch (err) {
      console.error('Failed to unpair the plan', err);
    } finally {
      setUnpairing(false);
    }
  }, [plannedWorkout, athleteId, onPlannedSaved, unpairing]);

  // Accept "1:30:00", "1:30", "90", "90m", "1h30", "1h 30m" → seconds.
  // style 'hm' → H:MM (planned editor). style 'ms' → M:SS.
  //
  // The Completed box used to ask for 'ms', so "1:20" meant 1h20m in the
  // Planned column and 1m20s in the Completed one — the same four characters,
  // side by side in one row, saved as two lengths eighty seconds apart. It
  // reads 'auto' now: three parts are exact, "45:30" is still forty-five
  // minutes, and anything else is read as hours and minutes, the way the box
  // next to it reads. The blur then rewrites it as H:MM:SS, so what was meant
  // is on screen before it is saved.
  const parseDurationToSeconds = (raw, style = 'auto') => {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (s.includes(':')) {
      const parts = s.split(':').map(p => Number(p.trim()));
      if (parts.some(n => !Number.isFinite(n) || n < 0)) return null;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) {
        if (style === 'hm') return parts[0] * 3600 + parts[1] * 60;
        if (style === 'ms') return parts[0] * 60 + parts[1];
        // auto: 45:30 → M:SS; 1:20 / 0:45 → H:MM
        if (parts[0] >= 10) return parts[0] * 60 + parts[1];
        if (parts[0] === 0) return parts[1] * 60;
        return parts[0] * 3600 + parts[1] * 60;
      }
      if (parts.length === 1) return parts[0] * 60;
      return null;
    }
    // "1h30" / "1h 30m" / "45m" / "90" (assume minutes).
    const m = s.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m?)?$/i);
    if (m) {
      const h = Number(m[1] || 0);
      const min = Number(m[2] || 0);
      if (h > 0 || min > 0) return h * 3600 + min * 60;
    }
    return null;
  };

  const propagateCompletedSave = (eventDetail) => {
    try {
      window.dispatchEvent(new CustomEvent('activityMetricsUpdated', { detail: eventDetail }));
    } catch { /* ignore */ }
    try {
      const matches = buildActivityMatcher(eventDetail.id);
      const listPatch = metricsPatchFromDetail(eventDetail);
      if (Object.keys(listPatch).length) patchCalendarCache(matches, listPatch);
    } catch { /* ignore */ }
    onCompletedSaved?.(eventDetail);
  };

  const handleSaveCompleted = async () => {
    setSavingCompleted(true);
    try {
      const appId = getActivityAppId(merged);
      const { kind, externalId } = resolveActivitySaveKind(merged);
      const extraFields = {};
      if (completedForm.calories !== '') extraFields.calories = Number(completedForm.calories) || 0;
      if (completedForm.rpe !== '')      extraFields.rpe = Number(completedForm.rpe) || 0;
      if (completedForm.lactate !== '') {
        const la = parseLactateValue(completedForm.lactate);
        if (la != null) extraFields.lactate = la;
      }
      if (completedForm.tss !== '') {
        extraFields.tss = Number(completedForm.tss) || 0;
        extraFields.tssDisplayMode = 'manual';
      }

      if (String(completedForm.durationDisplay || '').trim()) {
        const secs = parseDurationToSeconds(completedForm.durationDisplay, 'auto');
        if (secs == null) throw new Error(t('editor.errors.duration'));
        extraFields.movingTime = secs;
        extraFields.duration = secs;
      }
      if (String(completedForm.distanceKm || '').trim()) {
        const metres = parseDistanceInputToMetres(completedForm.distanceKm, unitSystem, { isSwim: isSwimForm });
        if (metres == null) throw new Error(t('editor.errors.distance', { unit: distanceInputUnitLabel(unitSystem, isSwimForm), example: unitSystem === 'imperial' ? '26.2' : '42.2' }));
        extraFields.distance = Math.round(metres);
      }

      // A hand-edited distance or duration makes the stored avgSpeed describe
      // numbers that are no longer there, and avgSpeed is read in more places
      // than this card. Recompute it from whichever values the activity ends
      // up with, so nothing downstream is left contradicting itself.
      if (extraFields.distance != null || extraFields.movingTime != null) {
        const effDist = extraFields.distance ?? dist;
        const effSecs = extraFields.movingTime ?? dur;
        const speed = avgSpeedFrom(effDist, effSecs);
        if (speed != null) extraFields.avgSpeed = speed;
      }

      // Date/time — sent only when the user changed either field. The string
      // is local wall-clock; new Date() interprets it in the local timezone.
      const whenChanged = completedForm.whenDate
        && (completedForm.whenDate !== initialWhenRef.current.whenDate
          || completedForm.whenTime !== initialWhenRef.current.whenTime);
      if (whenChanged) {
        const when = new Date(`${completedForm.whenDate}T${completedForm.whenTime || '00:00'}:00`);
        if (Number.isNaN(when.getTime())) throw new Error(t('editor.errors.dateTime'));
        extraFields.startDate = when.toISOString();
      }

      const basePayload = { title: completedForm.title, description: completedForm.description };

      const buildDetailPatch = (fields) => {
        const patch = { titleManual: completedForm.title, title: completedForm.title, description: completedForm.description };
        const secs = fields.movingTime ?? fields.duration;
        if (secs != null) {
          patch.movingTime = secs;
          patch.moving_time = secs;
          patch.duration = secs;
          patch.elapsedTime = secs;
          patch.elapsed_time = secs;
          patch.totalElapsedTime = secs;
          patch.totalTimerTime = secs;
          patch.totalTime = secs;
        }
        if (fields.distance != null) {
          patch.distance = fields.distance;
          patch.totalDistance = fields.distance;
        }
        if (fields.avgSpeed != null) {
          patch.avgSpeed = fields.avgSpeed;
          patch.averageSpeed = fields.avgSpeed;
          patch.average_speed = fields.avgSpeed;
        }
        if (fields.calories != null) {
          patch.calories = fields.calories;
          patch.totalCalories = fields.calories;
        }
        if (fields.tss != null) {
          patch.tss = fields.tss;
          patch.trainingStressScore = fields.tss;
          patch.manualTss = fields.tss;
        }
        if (fields.tssDisplayMode) patch.tssDisplayMode = fields.tssDisplayMode;
        if (fields.rpe != null) patch.rpe = fields.rpe;
        if (fields.lactate != null) patch.lactate = fields.lactate;
        if (
          fields.movingTime != null
          || fields.distance != null
          || fields.tss != null
          || fields.tssDisplayMode === 'manual'
        ) {
          patch.metricsManualized = true;
        }
        return patch;
      };

      if (!kind || !externalId) {
        throw new Error(t('editor.errors.unknownType'));
      }

      let savedResponse = null;
      if (kind === 'strava') {
        const { updateStravaActivity } = await import('../../services/api.js');
        savedResponse = await updateStravaActivity(externalId, { ...basePayload, ...extraFields }, athleteId);
      } else if (kind === 'garmin') {
        const { updateGarminActivity } = await import('../../services/api.js');
        savedResponse = await updateGarminActivity(externalId, { ...basePayload, ...extraFields }, athleteId);
      } else if (kind === 'polar' || kind === 'coros') {
        const { updateWatchActivity } = await import('../../services/api.js');
        savedResponse = await updateWatchActivity(kind, externalId, { ...basePayload, ...extraFields }, athleteId);
      } else if (kind === 'fit') {
        const { updateFitTraining } = await import('../../services/api.js');
        savedResponse = await updateFitTraining(externalId, { ...basePayload, ...extraFields }, athleteId || null);
      } else if (kind === 'regular') {
        const { updateTraining } = await import('../../services/api.js');
        const trainingPayload = { ...basePayload, ...extraFields };
        if (extraFields.movingTime != null) {
          trainingPayload.duration = fmtDur(extraFields.movingTime);
        }
        // Training model stores its date under `date` (not startDate).
        if (extraFields.startDate) trainingPayload.date = extraFields.startDate;
        savedResponse = await updateTraining(externalId, trainingPayload);
      }

      const savedAct = savedResponse?.activity || savedResponse || {};
      const savedMoving = savedAct.movingTime ?? savedAct.totalElapsedTime ?? savedAct.totalTimerTime ?? extraFields.movingTime;
      const savedDist = savedAct.distance ?? savedAct.totalDistance ?? extraFields.distance;
      const savedTss = savedAct.manualTss ?? savedAct.trainingStressScore ?? savedAct.tss ?? extraFields.tss;

      const detailPatch = buildDetailPatch({
        ...extraFields,
        movingTime: savedMoving,
        distance: savedDist,
        tss: savedTss,
      });
      setDetail((prev) => ({ ...(prev || {}), ...detailPatch }));
      if (extraFields.startDate) {
        // Reflect the moved date in the open modal (header, day pairing) and
        // reset the change-detection baseline so a follow-up save without
        // touching the fields doesn't resend it.
        setDetail((prev) => ({
          ...(prev || {}),
          date: extraFields.startDate,
          startDate: extraFields.startDate,
          timestamp: extraFields.startDate,
        }));
        initialWhenRef.current = { whenDate: completedForm.whenDate, whenTime: completedForm.whenTime };
      }
      if (savedMoving != null) {
        setCompletedForm((p) => ({
          ...p,
          durationDisplay: fmtDur(savedMoving),
        }));
      }
      if (savedDist != null) {
        setCompletedForm((p) => ({
          ...p,
          distanceKm: formatDistanceFieldDisplay(savedDist, unitSystem, { isSwim: isSwimForm }),
        }));
      }
      if (savedTss != null && Number.isFinite(Number(savedTss)) && Number(savedTss) > 0) {
        setCompletedForm((p) => ({
          ...p,
          tss: String(Math.round(Number(savedTss))),
        }));
      }

      const effectiveMode = savedAct.tssDisplayMode
        ?? (extraFields.tss != null ? 'manual' : merged.tssDisplayMode);
      const eventDetail = {
        id: appId,
        stravaId: merged.stravaId ?? (kind === 'strava' ? externalId : null),
        garminId: merged.garminId ?? (kind === 'garmin' ? externalId : null),
        _id: kind === 'fit' || kind === 'regular' ? externalId : merged._id || null,
        title: completedForm.title,
        description: completedForm.description,
        movingTime: savedMoving,
        duration: savedMoving,
        distance: savedDist,
        ...(extraFields.startDate ? { date: extraFields.startDate, startDate: extraFields.startDate } : {}),
        tssDisplayMode: effectiveMode,
        metricsManualized: Boolean(
          savedAct.metricsManualized
          || extraFields.movingTime != null
          || extraFields.distance != null
          || extraFields.tss != null
        ),
        calories: savedAct.calories ?? extraFields.calories,
        rpe: savedAct.rpe ?? extraFields.rpe,
        lactate: savedAct.lactate ?? extraFields.lactate,
      };
      if (extraFields.tss != null) {
        eventDetail.tss = savedTss;
        eventDetail.manualTss = savedTss;
      } else {
        const patchedForTss = { ...merged, ...metricsPatchFromDetail(eventDetail) };
        const computed = resolveActivityTss(patchedForTss, tssProfile, {
          user: tssProfile,
          mode: effectiveMode || tssMode,
        });
        if (computed > 0) eventDetail.tss = Math.round(computed);
      }
      propagateCompletedSave(eventDetail);
      clearFormFitnessCache();
      if (extraFields.tssDisplayMode === 'manual') setTssMode('manual');
      notifyTssDisplayModeChanged(effectiveMode || tssMode);
      if (completedForm.title) {
        try {
          window.dispatchEvent(new CustomEvent('activityTitleUpdated', { detail: { id: appId, title: completedForm.title } }));
        } catch { /* ignore */ }
      }

      const completedTitle = (completedForm.title || '').trim();
      if (plannedWorkout?._id && completedTitle && completedTitle !== plannedWorkout.title) {
        try {
          const { updatePlannedWorkout } = await import('../../services/workoutPlannerApi.js');
          const planSaved = await updatePlannedWorkout(plannedWorkout._id, { title: completedTitle }, athleteId);
          setPlannedWorkout(planSaved);
          if (onPlannedSaved) onPlannedSaved(planSaved);
        } catch (planErr) {
          console.error('Failed to mirror title to planned workout', planErr);
        }
      }
    } catch (err) {
      console.error('Failed to save completed metadata', err);
      throw err;
    } finally {
      setSavingCompleted(false);
    }
  };

  // Shared Planned | Completed editor (mobile Edit tab + desktop inline edit).
  const renderPlannedVsCompletedEditor = ({ mobile = false, onCancel, onSaved } = {}) => {
    const inputCls = mobile
      ? 'w-full px-2 py-1.5 rounded-md border border-gray-200 text-[13px] bg-white text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500'
      : 'w-full px-2.5 py-1.5 rounded-md border border-gray-200 text-sm bg-white text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500';
    const plannedCls = mobile
      ? 'w-full px-2 py-1.5 rounded-md border border-gray-200 text-[13px] bg-gray-50 text-right tabular-nums text-gray-700 focus:outline-none focus:ring-2 focus:ring-slate-400'
      : 'w-full px-2.5 py-1.5 rounded-md border border-gray-200 text-sm bg-gray-50 text-right tabular-nums text-gray-600 focus:outline-none focus:ring-2 focus:ring-slate-400';
    const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isNaN(n) ? null : n; };
    const durMins = (s) => { const m = parseDurationToMinutes(s); return (m != null && m > 0) ? m : null; };
    const ratioColor = (c, p) => {
      if (!(c > 0) || !(p > 0)) return null;
      const r = c / p;
      if (r < 0.9) return '#dc2626';
      if (r > 1.25) return '#d97706';
      return '#059669';
    };
    const durColor = ratioColor(durMins(completedForm.durationDisplay), planForm.durationMins || durMins(planForm.durationDisplay));
    // Both sides in metres. Comparing the two boxes as typed compared "5" with
    // "5 km" — and now that the completed box spells its unit out, comparing
    // them as bare numbers would not survive the first blur.
    const distColor = ratioColor(
      parseDistanceInputToMetres(completedForm.distanceKm, unitSystem, { isSwim: isSwimForm }),
      parsePlanDistanceToMetres(planForm.distanceDisplay)
        ?? parseDistanceInputToMetres(planForm.distanceKm, unitSystem, { isSwim: isSwimForm }),
    );
    const tssColor = ratioColor(num(completedForm.tss), num(planForm.targetTss));
    const doneStyle = (c) => (c ? { color: c, fontWeight: 700 } : undefined);
    const labelCol = mobile ? '56px' : '78px';

    const plannedDurationSecs = () => {
      const parsed = parseDurationToSeconds(planForm.durationDisplay, 'hm');
      if (parsed != null && parsed >= 0) return parsed;
      if (planForm.durationMins > 0) return Math.round(planForm.durationMins * 60);
      return 0;
    };
    const completedDurationSecs = () => {
      const parsed = parseDurationToSeconds(completedForm.durationDisplay, 'auto');
      return (parsed != null && parsed >= 0) ? parsed : 0;
    };
    const applyPlannedDurationSecs = (secs) => {
      const s = Math.max(0, Math.floor(secs));
      // ALWAYS H:MM:SS. fmtDur emits "45:30" (M:SS) for sub-hour values, but
      // plannedDurationSecs() parses the display with style 'hm' — "45:30"
      // read back as 45 HOURS 30 min, so the wheel jumped wildly mid-edit.
      // A 3-part string round-trips exactly regardless of parse style.
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      setPlanForm((p) => ({
        ...p,
        durationDisplay: `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`,
        durationMins: s / 60,
      }));
    };
    const applyCompletedDurationSecs = (secs) => {
      const s = Math.max(0, Math.floor(secs));
      setCompletedForm((p) => ({ ...p, durationDisplay: fmtDur(s) }));
    };

    const saveAll = async () => {
      setSaveError('');
      const planNeedsCreate = !plannedWorkout?._id && (
        planForm.durationDisplay || planForm.distanceDisplay || planForm.targetTss
        || planForm.title || planForm.description
      );
      const baselineDur = plannedWorkout?.plannedDuration ? fmtDur(plannedWorkout.plannedDuration) : '';
      const baselineDistKm = (() => {
        const n = Number(plannedWorkout?.plannedDistance || 0);
        const metres = n > 0 && n < 100 ? n * 1000 : n;
        return metres > 0 ? formatDistanceInputFromMetres(metres, unitSystem, { isSwim: isSwimForm }) : '';
      })();
      const planDirty = Boolean(plannedWorkout?._id && (
        (planForm.title || '') !== (plannedWorkout.title || '')
        || (planForm.comment || '') !== plannedCommentText(plannedWorkout)
        || (planForm.description || '') !== plannedDescriptionOnly(plannedWorkout)
        || (planForm.durationDisplay || '') !== baselineDur
        || (planForm.distanceKm || '') !== baselineDistKm
        || (planForm.targetTss !== '' && Number(planForm.targetTss) !== Number(plannedWorkout.targetTss || 0))
      ));
      try {
        await handleSaveCompleted();
        if (planDirty || planNeedsCreate) {
          try {
            await handleSavePlan();
          } catch (planErr) {
            console.error('Failed to save planned workout (completed was saved)', planErr);
          }
        }
        onSaved?.();
      } catch (err) {
        const msg = err?.response?.data?.error || err?.message || t('editor.errors.saveFailed');
        setSaveError(String(msg));
        throw err;
      }
    };

    return (
      <>
      <div className={mobile ? 'px-4 py-3 space-y-2.5' : 'px-5 py-4 border-b border-gray-100 bg-gray-50/60'}>
        {!mobile && (
          <div className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">{t('editor.title')}</div>
        )}

        <div>
          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.title')}</div>
          <input
            type="text"
            value={completedForm.title}
            onChange={(e) => {
              setTitleQuery(e.target.value);
              setFormTitle(e.target.value);
            }}
            placeholder={t('editor.titlePlaceholder')}
            className={`w-full px-3 rounded-xl border border-gray-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 ${mobile ? 'py-2' : 'py-2.5'}`}
          />
          {titleOptions.length > 0 && (
            <div className="mt-1.5" role="group" aria-label={t('editor.suggestedTitles')}>
              <div className="text-[11px] text-gray-500 mb-1">{t('editor.suggestedTitles')}</div>
              <div className="flex flex-wrap gap-1.5">
                {titleOptions.map((name) => (
                  <button
                    key={name}
                    type="button"
                    // Keeps the keyboard up, so the name can be finished by hand.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { setTitleQuery(null); setFormTitle(name); }}
                    className={`max-w-full truncate px-3 rounded-full border border-primary/30 bg-primary/5 text-primary text-xs font-semibold hover:bg-primary/10 ${mobile ? 'min-h-[36px]' : 'py-1'}`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Date & time — one full-width row (no planned counterpart, so it
            lives outside the Planned/Completed grid where the inputs
            overflowed the narrow column). */}
        <div className={`flex gap-2 ${mobile ? '' : 'mt-3 mb-3'}`}>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:time.date')}</div>
            <input
              type="date"
              value={completedForm.whenDate}
              onChange={(e) => setCompletedForm((p) => ({ ...p, whenDate: e.target.value }))}
              className={`w-full px-3 rounded-xl border border-gray-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 ${mobile ? 'py-2' : 'py-2.5'}`}
              style={{ WebkitAppearance: 'none', minWidth: 0 }}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:metrics.time')}</div>
            <input
              type="time"
              value={completedForm.whenTime}
              onChange={(e) => setCompletedForm((p) => ({ ...p, whenTime: e.target.value }))}
              className={`w-full px-3 rounded-xl border border-gray-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 ${mobile ? 'py-2' : 'py-2.5'}`}
              style={{ WebkitAppearance: 'none', minWidth: 0 }}
            />
          </div>
        </div>

        <div className={`rounded-xl border border-gray-200 bg-white divide-y divide-gray-100 ${mobile ? 'px-2 py-0.5' : 'px-3 py-1'}`}>
          <div className={`grid ${mobile ? 'gap-1 pb-0.5 pt-0.5' : 'gap-2 pb-1.5 pt-1'}`} style={{ gridTemplateColumns: `${labelCol} 1fr 1fr` }}>
            <div />
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wide text-right pr-1">{t('common:status.planned')}</div>
            <div className="text-[10px] font-bold text-blue-500 uppercase tracking-wide text-right pr-1">{t('common:status.completed')}</div>
          </div>
          <PlannedVsCompletedRow
            labelCol={labelCol}
            label={t('common:metrics.duration')}
            compact={mobile}
            plannedInput={mobile ? (
              <DurationPickerField
                value={planForm.durationDisplay}
                placeholder="0:00"
                active={durationPickerField === 'planned'}
                onOpen={() => setDurationPickerField('planned')}
                className={plannedCls}
              />
            ) : (
              <input
                type="text"
                value={planForm.durationDisplay}
                onChange={(e) => setPlanForm((p) => ({ ...p, durationDisplay: e.target.value, durationMins: null }))}
                onBlur={() => {
                  const mins = parseDurationToMinutes(planForm.durationDisplay);
                  if (mins != null && mins > 0) setPlanForm((p) => ({ ...p, durationMins: mins, durationDisplay: formatMinutes(mins) }));
                }}
                placeholder="1:30"
                className={plannedCls}
              />
            )}
          >
            {mobile ? (
              <DurationPickerField
                value={completedForm.durationDisplay}
                placeholder="0:00"
                active={durationPickerField === 'completed'}
                onOpen={() => setDurationPickerField('completed')}
                className={inputCls}
                style={doneStyle(durColor)}
              />
            ) : (
              <input
                type="text"
                value={completedForm.durationDisplay}
                onChange={(e) => setCompletedForm((p) => ({ ...p, durationDisplay: e.target.value }))}
                onBlur={() => {
                  const secs = parseDurationToSeconds(completedForm.durationDisplay, 'auto');
                  if (secs != null && secs > 0) {
                    setCompletedForm((p) => ({ ...p, durationDisplay: fmtDur(secs) }));
                  }
                }}
                placeholder="3:34:53"
                className={inputCls}
                style={doneStyle(durColor)}
              />
            )}
          </PlannedVsCompletedRow>
          <PlannedVsCompletedRow
            labelCol={labelCol}
            label={t('common:metrics.distance')}
            compact={mobile}
            plannedInput={(
              <input
                type="text"
                value={planForm.distanceDisplay}
                onChange={(e) => setPlanForm((p) => ({ ...p, distanceDisplay: e.target.value, distanceKm: null }))}
                onBlur={() => {
                  const metres = parsePlanDistanceToMetres(planForm.distanceDisplay);
                  if (metres != null && metres > 0) {
                    setPlanForm((p) => ({
                      ...p,
                      distanceKm: formatDistanceInputFromMetres(metres, unitSystem, { isSwim: isSwimForm }),
                      distanceDisplay: formatDistanceFieldDisplay(metres, unitSystem, { isSwim: isSwimForm }),
                    }));
                  }
                }}
                placeholder={distanceInputPlaceholder(unitSystem, isSwimForm)}
                className={plannedCls}
              />
            )}
          >
            <input
              type="text"
              inputMode="decimal"
              value={completedForm.distanceKm}
              onChange={(e) => setCompletedForm((p) => ({ ...p, distanceKm: e.target.value }))}
              onBlur={() => {
                // Normalised the same way as the Planned box, so the two
                // columns always read in the same unit. Typing a bare number
                // still works — it comes back with the unit spelled out.
                const metres = parseDistanceInputToMetres(completedForm.distanceKm, unitSystem, { isSwim: isSwimForm });
                if (metres != null && metres > 0) {
                  setCompletedForm((p) => ({
                    ...p,
                    distanceKm: formatDistanceFieldDisplay(metres, unitSystem, { isSwim: isSwimForm }),
                  }));
                }
              }}
              placeholder={distanceInputPlaceholder(unitSystem, isSwimForm)}
              className={inputCls}
              style={doneStyle(distColor)}
            />
          </PlannedVsCompletedRow>
          <PlannedVsCompletedRow
            labelCol={labelCol}
            label={(
              tssToggleable ? (
                <button
                  type="button"
                  onClick={flipTssMode}
                  className="text-left text-[10px] font-semibold uppercase tracking-wide text-blue-600 active:opacity-70"
                  title={t('activity.switchTo', { label: nextTssLabel })}
                >
                  {tssLabel} ⇄
                </button>
              ) : (
                <span>{tssLabel}</span>
              )
            )}
            compact={mobile}
            plannedInput={(
              <input
                type="number"
                inputMode="numeric"
                value={planForm.targetTss}
                onChange={(e) => setPlanForm((p) => ({ ...p, targetTss: e.target.value }))}
                placeholder="—"
                min="0"
                className={plannedCls}
              />
            )}
          >
            <input
              type="number"
              inputMode="numeric"
              value={completedForm.tss}
              onChange={(e) => setCompletedForm((p) => ({ ...p, tss: e.target.value }))}
              placeholder="—"
              min="0"
              className={inputCls}
              style={doneStyle(tssColor)}
            />
          </PlannedVsCompletedRow>
          <PlannedVsCompletedRow labelCol={labelCol} label={t('common:metrics.calories')} compact={mobile}>
            <input
              type="number"
              inputMode="numeric"
              value={completedForm.calories}
              onChange={(e) => setCompletedForm((p) => ({ ...p, calories: e.target.value }))}
              placeholder="kcal"
              className={inputCls}
            />
          </PlannedVsCompletedRow>
          <PlannedVsCompletedRow labelCol={labelCol} label={t('common:metrics.rpe')} compact={mobile}>
            <input
              type="number"
              inputMode="numeric"
              value={completedForm.rpe}
              onChange={(e) => setCompletedForm((p) => ({ ...p, rpe: e.target.value }))}
              placeholder="1–10"
              min="1"
              max="10"
              className={inputCls}
            />
          </PlannedVsCompletedRow>
          <PlannedVsCompletedRow labelCol={labelCol} label={t('common:metrics.lactate')} accent="#7c3aed" compact={mobile}>
            <input
              type="text"
              inputMode="decimal"
              value={completedForm.lactate}
              onChange={(e) => setCompletedForm((p) => ({ ...p, lactate: sanitizeDecimalInput(e.target.value) }))}
              placeholder="mmol/L"
              className={inputCls}
            />
          </PlannedVsCompletedRow>
        </div>

        <div className={`grid grid-cols-1 sm:grid-cols-2 ${mobile ? 'gap-2' : 'gap-3'}`}>
          <div>
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">{t('editor.commentCard')}</div>
            <textarea
              value={planForm.comment}
              onChange={(e) => setPlanForm((p) => ({ ...p, comment: e.target.value }))}
              rows={mobile ? 2 : 2}
              placeholder={t('editor.commentPlaceholder')}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-gray-50 resize-none focus:outline-none focus:ring-2 focus:ring-slate-400"
            />
          </div>
          <div>
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">{t('activity.plannedDescription')}</div>
            <textarea
              value={planForm.description}
              onChange={(e) => setPlanForm((p) => ({ ...p, description: e.target.value }))}
              rows={mobile ? 2 : 3}
              placeholder={t('editor.plannedPlaceholder')}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-gray-50 resize-none focus:outline-none focus:ring-2 focus:ring-slate-400"
            />
          </div>
        </div>

        <div>
          <div className="text-[10px] font-bold text-blue-500 uppercase tracking-wide mb-1">{t('activity.completedNotes')}</div>
          <textarea
            value={completedForm.description}
            onChange={(e) => setCompletedForm((p) => ({ ...p, description: e.target.value }))}
            rows={mobile ? 2 : 3}
            placeholder={t('editor.notesPlaceholder')}
            className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {!mobile && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">{t('category.label')}</span>
            <CategoryPicker value={merged.category || null} onChange={handleCategoryChange} />
          </div>
        )}

        <div className={`flex gap-2 ${mobile ? '' : 'mt-1'}`}>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className={`${mobile ? 'flex-1 py-2.5' : 'px-4 py-2'} rounded-xl border border-gray-200 text-sm font-semibold text-gray-500 active:bg-gray-50`}
            >
              {t('common:actions.cancel')}
            </button>
          )}
          <button
            type="button"
            onClick={saveAll}
            disabled={savingCompleted || savingPlan}
            className={`${mobile ? 'flex-[2] py-2.5' : 'px-5 py-2'} rounded-xl text-sm font-bold text-white disabled:opacity-50`}
            style={{ backgroundColor: color }}
          >
            {(savingCompleted || savingPlan) ? t('common:actions.saving') : t('editor.saveChanges')}
          </button>
        </div>
        {stravaIdForDelete && (
          <div className={`${mobile ? 'mt-4 pt-4' : 'mt-3 pt-3'} border-t border-gray-100`}>
            <button
              type="button"
              onClick={handleDeleteTap}
              disabled={deleting}
              className={`w-full flex items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors ${
                confirmDelete
                  ? 'border-red-500 bg-red-500 text-white active:bg-red-600'
                  : 'border-red-200 bg-red-50 text-red-600 active:bg-red-100'
              } ${deleting ? 'opacity-60 pointer-events-none' : ''}`}
              style={{ padding: mobile ? '10px 12px' : '8px 12px' }}
            >
              <TrashIcon className="w-4 h-4" />
              {deleting ? t('common:actions.deleting') : confirmDelete ? t('editor.deleteConfirm') : t('editor.delete')}
            </button>
            <p className={`text-[10px] text-gray-400 mt-1.5 ${mobile ? 'text-center' : ''}`}>
              {t('editor.deleteHint')}
            </p>
          </div>
        )}
        {saveError && (
          <div className={`text-xs text-red-600 font-medium ${mobile ? 'mt-2' : 'mt-1'}`}>
            {saveError}
          </div>
        )}
      </div>

      {mobile && (
        <DurationPickerSheet
          open={!!durationPickerField}
          title={durationPickerField === 'planned' ? t('editor.plannedDuration') : t('editor.completedDuration')}
          seconds={durationPickerField === 'planned' ? plannedDurationSecs() : completedDurationSecs()}
          onChange={durationPickerField === 'planned' ? applyPlannedDurationSecs : applyCompletedDurationSecs}
          onClose={() => setDurationPickerField(null)}
        />
      )}
      </>
    );
  };

  // ── Compare tab visibility ──
  const hasCategory  = !!(merged?.category);
  const hasTitle     = !!(merged?.titleManual || (merged?.title && String(merged.title).trim()));
  const hasLactateVal = Number(merged?.lactate) > 0;
  const hasLapsCompare = Array.isArray(merged?.laps) && merged.laps.length > 0;
  const showCompare  = hasCategory || hasTitle || hasLactateVal || hasLapsCompare;

  // ── MOBILE LAYOUT ──
  if (isMobile) {
    const hasLaps = laps.length > 0;

    const mobilePortal = ReactDOM.createPortal(
      // When the share sheet is open we disable pointer-events on the
      // underlying activity modal — iOS WKWebView occasionally lets the
      // touch hit-test land on the lower of two stacked position:fixed
      // overlays even when the higher one has a bigger z-index, which
      // was making Copy/Save/Share buttons unresponsive.
      <div className="fixed inset-0 z-[10001] bg-white flex flex-col" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', pointerEvents: shareOpen || templateDialogOpen ? 'none' : 'auto' }}>
        {/* Header — title + actions kept together on one top row */}
        <div className="px-4 py-3 border-b border-gray-100 flex-shrink-0" style={{ borderLeftWidth: 4, borderLeftColor: color }}>
          <div className="flex items-center gap-2">
            <SportIcon sport={a.sport} className="w-6 h-6 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-gray-900 text-base leading-snug truncate">{displayTitle}</div>
              <div className="text-xs text-gray-400 mt-0.5 truncate">{dateStr}</div>
              {titleSuggestion}
              {templateSavedNote}
            </div>
            {detailLoading && (
              <svg className="w-4 h-4 animate-spin text-gray-300 flex-shrink-0" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
            )}
            {onAddLactate && hasLaps && (
              <button onClick={() => { onAddLactate(merged); onClose(); }}
                title={t('addLactate')}
                className="flex items-center gap-1 px-2 py-1.5 rounded-lg border-2 text-xs font-bold flex-shrink-0 active:opacity-70"
                style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: 'var(--lc-violet-tint)' }}>
                <BeakerIcon className="w-4 h-4" />
                <span>{t('common:metrics.lactate')}</span>
              </button>
            )}
            {/* Edit — opens the Planned | Completed editor (Edit tab; not on tab bar) */}
            <button
              type="button"
              onClick={() => {
                if (mobileView === 'edit') {
                  setDurationPickerField(null);
                  setMobileView('summary');
                } else {
                  setMobileView('edit');
                }
              }}
              title={t('editor.title')}
              className={`p-2 rounded-lg active:bg-gray-200 flex-shrink-0 hover:bg-gray-100 touch-manipulation ${
                mobileView === 'edit' ? 'bg-blue-50 text-blue-700' : 'text-gray-500'
              }`}
              style={{ WebkitTapHighlightColor: 'transparent' }}
            >
              <PencilIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => { setTemplateStatus(null); setTemplateDialogOpen(true); }}
              title={t('activity.saveTemplate.button')}
              aria-label={t('activity.saveTemplate.button')}
              className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 active:bg-gray-200 flex-shrink-0 touch-manipulation"
              style={{ WebkitTapHighlightColor: 'transparent' }}
            >
              <BookmarkIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShareOpen(true)}
              title={t('activity.share')}
              className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 active:bg-gray-200 flex-shrink-0"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                <polyline points="16 6 12 2 8 6" />
                <line x1="12" y1="2" x2="12" y2="15" />
              </svg>
            </button>
            <button onClick={onClose} className="p-2 -mr-1 rounded-lg hover:bg-gray-100 text-gray-500 active:bg-gray-200 flex-shrink-0">
              <XMarkIcon className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab bar — Summary · Map/Graph · Laps · Peaks (edit via pencil only) */}
        <div className="flex border-b border-gray-100 flex-shrink-0">
          {[
            { id: 'summary', label: t('activity.tabs.summary') },
            ...((gpsData.length > 0 || chartTraining?.records?.length > 0) ? [{ id: 'mapgraph', label: t('activity.tabs.mapGraph') }] : []),
            ...(hasLaps ? [{ id: 'laps', label: t('common:metrics.laps') }] : []),
            ...((chartTraining?.records?.length > 10) ? [{ id: 'peaks', label: t('activity.tabs.peaks') }] : []),
            ...(showCompare ? [{ id: 'compare', label: t('common:actions.compare') }] : []),
          ].map(tab => (
            <button key={tab.id} onClick={() => setMobileView(tab.id)}
              className={`flex-1 py-2.5 text-[13px] font-semibold transition-colors whitespace-nowrap ${mobileView === tab.id ? 'border-b-2 border-blue-600 text-blue-600' : 'text-gray-500'}`}>
              {tab.label}
            </button>
          ))}
        </div>

        {/* ── SUMMARY TAB ── */}
        {mobileView === 'summary' && (
          <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            {detailErrorNote}

            {/* Stats — TrainingPeaks-style Planned | Completed comparison */}
            <div className="px-4 pt-3 pb-3 space-y-3 border-b border-gray-50">
              {(() => {
                const elapsedTime = Number(merged.elapsed_time || merged.totalElapsedTime || merged.elapsedTime || merged.totalTimerTime || 0);
                const plDur  = plannedWorkout ? Number(plannedDur || 0) : 0;
                const plDist = plannedWorkout ? Number(plannedDist || 0) : 0;
                const plTss  = plannedWorkout ? Number(plannedTss || 0) : 0;
                // IF derived from TSS: TSS = IF² × hours × 100  ⇒  IF = √(TSS / (100·h))
                const hrs    = dur > 0 ? dur / 3600 : 0;
                const ifVal  = (tss > 0 && hrs > 0) ? Math.sqrt(tss / (100 * hrs)) : 0;
                const plHrs  = plDur > 0 ? plDur / 3600 : 0;
                const plIf   = (plTss > 0 && plHrs > 0) ? Math.sqrt(plTss / (100 * plHrs)) : 0;
                const workKj = Number(merged.kilojoules || merged.work || 0) || (power > 0 && dur > 0 ? (power * dur / 1000) : 0);

                const deltaPct = (c, p) => (c > 0 && p > 0) ? Math.round((c / p - 1) * 100) : null;
                const compliancePct = (plDur > 0 && dur > 0) ? Math.round(dur / plDur * 100) : null;
                const durCompliant = compliancePct != null && compliancePct >= 85;
                const rowColor = (c, p, isDuration = false) => getMetricComparisonColor(p, c, { durationCompliancePct: compliancePct, isDuration });

                const paceTable = paceStr
                  ? {
                      co: paceStr.replace(/\s*\/\s*\S+$/, '').trim(),
                      unit: (paceStr.match(/(\/\S+)\s*$/) || [])[1] || '',
                    }
                  : { co: null, unit: '' };

                const distPl = distDisplayParts(plDist, unitSystem);
                const distCo = distDisplayParts(dist, unitSystem);
                const elevCo = elevation > 0 ? formatElevation(elevation, unitSystem) : null;
                const speedCo = isBike && avgSpeed > 0 ? formatSpeed(avgSpeed, unitSystem) : null;

                // Planned pace = planned distance ÷ planned duration (run/swim
                // only, mirroring the completed-pace logic above), so the
                // Planned column shows a real target instead of a bare "—".
                const plPaceSport = isRun ? 'run' : isSwim ? 'swim' : null;
                const plPaceFull = (plPaceSport && plDist > 0 && plDur > 0)
                  ? formatPaceFromDistanceAndDuration(plDist, plDur, unitSystem, plPaceSport)
                  : null;
                const plPaceVal = plPaceFull ? plPaceFull.replace(/\s*\/\s*\S+$/, '').trim() : null;
                const plPaceUnit = plPaceFull ? ((plPaceFull.match(/(\/\S+)\s*$/) || [])[1] || '') : '';

                const speedRow = isBike
                  ? { label: t('stats.avgSpeed'), pl: null, co: speedCo ? speedCo.value.toFixed(1) : null, unit: speedCo?.unit || '' }
                  : { label: t('stats.avgPace'), pl: plPaceVal, co: paceTable.co, unit: paceTable.unit || plPaceUnit };

                const rows = [
                  { label: t('common:metrics.duration'), pl: plDur > 0 ? fmtDur(plDur) : null, co: dur > 0 ? fmtDur(dur) : null, unit: 'h:m:s', color: rowColor(dur, plDur, true), delta: deltaPct(dur, plDur) },
                  (elapsedTime > 0 && Math.abs(elapsedTime - dur) > 1) ? { label: t('stats.totalTime'), pl: null, co: fmtDur(elapsedTime), unit: 'h:m:s' } : null,
                  { label: t('common:metrics.distance'), pl: distPl.val, co: distCo.val, unit: distCo.unit || distPl.unit || '', color: rowColor(dist, plDist), delta: deltaPct(dist, plDist) },
                  (speedRow.co || speedRow.pl) ? { label: speedRow.label, pl: speedRow.pl, co: speedRow.co, unit: speedRow.unit } : null,
                  calories > 0 ? { label: t('common:metrics.calories'), pl: null, co: Math.round(calories), unit: 'kcal' } : null,
                  elevCo ? { label: t('stats.elGain'), pl: null, co: Math.round(elevCo.value).toLocaleString(), unit: elevCo.unit } : null,
                  { label: tssLabel, pl: plTss > 0 ? Math.round(plTss) : null, co: tss > 0 ? Math.round(tss) : null, unit: 'TSS', color: rowColor(tss, plTss), delta: deltaPct(tss, plTss), tssToggle: true },
                  (ifVal > 0 || plIf > 0) ? { label: 'IF', pl: plIf > 0 ? plIf.toFixed(2) : null, co: ifVal > 0 ? ifVal.toFixed(2) : null, unit: '', color: rowColor(ifVal, plIf), delta: deltaPct(ifVal, plIf) } : null,
                  (isBike && np > 0) ? { label: t('stats.nPower'), pl: null, co: Math.round(np), unit: 'W' } : null,
                  (isBike && power > 0) ? { label: t('stats.avgPower'), pl: null, co: Math.round(power), unit: 'W' } : null,
                  (isBike && workKj > 0) ? { label: t('stats.work'), pl: null, co: Math.round(workKj).toLocaleString(), unit: 'kJ' } : null,
                ].filter(Boolean).filter(r => r.co != null || r.pl != null);

                // ── Min / Avg / Max from per-second records ──
                const recs = chartTraining?.records || [];
                const mamRows = buildWorkoutMamRows({
                  recs, isBike, isRun, isSwim, sport, power, hr, cadence, avgSpeed, unitSystem,
                });

                const hasPlanned = rows.some(r => r.pl != null);
                // Compliance bar marker: 50%→left, 150%→right (100% centred).
                const markerLeft = compliancePct != null ? Math.max(2, Math.min(98, (compliancePct - 50) / 100 * 100)) : null;
                // Show Normalized Power as a 4th KPI on the top strip (bikes only).
                const showNp = isBike && np > 0;
                const kpiNum = showNp ? 'text-[17px]' : 'text-[19px]';

                return (
                  <>
                    {/* Top KPI strip: Duration (green when on plan) · Distance · hrTSS · NP */}
                    <div className={`grid ${showNp ? 'grid-cols-4' : 'grid-cols-3'} items-start gap-2 pt-1`}>
                      <div>
                        <span className="inline-flex items-baseline gap-1 px-2 py-0.5 rounded-lg tabular-nums"
                          style={durCompliant ? { backgroundColor: 'var(--lc-green-tint-3)', border: '1px solid #86efac' } : {}}>
                          <span className={`${kpiNum} font-extrabold`} style={{ color: durCompliant ? 'var(--lc-green-ink-2)' : 'var(--lc-text-800)' }}>{fmtDur(dur)}</span>
                        </span>
                      </div>
                      <div className="text-center">
                        <span className={`${kpiNum} font-extrabold text-gray-900 tabular-nums`}>{dist > 0 ? fmtDist(dist) : '—'}</span>
                      </div>
                      <div className={showNp ? 'text-center' : 'text-right'}>
                        <button
                          type="button"
                          onClick={flipTssMode}
                          disabled={!tssToggleable}
                          className={`${showNp ? 'text-center' : 'text-right'} ${tssToggleable ? 'cursor-pointer active:opacity-70' : 'cursor-default'}`}
                          title={tssToggleHint || undefined}
                        >
                          <span className={`${kpiNum} font-extrabold text-gray-900 tabular-nums`}>{tss > 0 ? Math.round(tss) : '—'}</span>
                          <span className={`text-[11px] font-semibold ml-1 ${tssToggleable ? 'text-blue-600' : 'text-gray-400'}`}>
                            {tssLabel}{tssToggleable ? ' ⇄' : ''}
                          </span>
                        </button>
                      </div>
                      {showNp && (
                        <div className="text-right">
                          <span className={`${kpiNum} font-extrabold text-gray-900 tabular-nums`}>{Math.round(np)}</span>
                          <span className="text-[11px] font-semibold ml-1 text-gray-400">NP</span>
                        </div>
                      )}
                    </div>
                    {!tssToggleable && tssToggleHint && (
                      <p className="text-[10px] text-gray-400 text-right leading-snug">{tssToggleHint}</p>
                    )}

                    {/* Compliance bar — TrainingPeaks gauge */}
                    {compliancePct != null && (
                      <div className="pt-1 pb-0.5">
                        <div className="relative">
                          <div className="flex gap-1 h-2.5">
                            <div className="rounded-l-full" style={{ flex: 1, backgroundColor: '#f97316' }} />
                            <div style={{ flex: 1, backgroundColor: '#fbbf24' }} />
                            <div style={{ flex: 1.5, backgroundColor: '#22c55e' }} />
                            <div style={{ flex: 1, backgroundColor: '#fbbf24' }} />
                            <div className="rounded-r-full" style={{ flex: 1, backgroundColor: '#f97316' }} />
                          </div>
                          <div className="absolute top-[-3px] w-[3px] h-[17px] rounded-full bg-gray-900"
                            style={{ left: `${markerLeft}%`, transform: 'translateX(-50%)' }} />
                        </div>
                        <div className="text-center mt-1.5">
                          <div className="text-2xl font-extrabold text-gray-900 leading-none">{compliancePct}%</div>
                          <div className="text-[11px] font-semibold text-gray-400 mt-0.5">{t('activity.basedOnDuration')}</div>
                        </div>
                      </div>
                    )}

                    {/* Planned vs Completed table — hide Planned column when no plan */}
                    <div className="rounded-xl border border-gray-200 overflow-hidden">
                      {hasPlanned ? (
                        <>
                          <div className="grid grid-cols-[1fr_58px_62px_24px_42px] items-center px-3 py-1.5 bg-gray-50/80">
                            <div>
                              {plannedWorkout?._id ? (
                                <button type="button" onClick={unpairPlan} disabled={unpairing}
                                  className="text-[10px] font-semibold text-gray-400 active:text-red-500">
                                  {t('pair.unpair')}
                                </button>
                              ) : null}
                            </div>
                            <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wide text-right">{t('common:status.planned')}</div>
                            <div className="text-[9px] font-bold text-blue-500 uppercase tracking-wide text-right">{t('common:status.completed')}</div>
                            <div />
                            <div />
                          </div>
                          {rows.map((r, i) => (
                            <div key={r.label} className={`grid grid-cols-[1fr_58px_62px_24px_42px] items-center px-3 py-1.5 ${i > 0 ? 'border-t border-gray-50' : ''}`}>
                              <div className="text-[12px] font-semibold text-gray-700">
                                {r.tssToggle ? (
                                  <button type="button" onClick={flipTssMode} disabled={!tssToggleable}
                                    className={`text-left ${tssToggleable ? 'text-blue-600 active:opacity-70' : 'text-gray-700'}`}>
                                    {r.label}{tssToggleable ? ' ⇄' : ''}
                                  </button>
                                ) : r.label}
                              </div>
                              <div className="text-[13px] font-medium text-gray-400 tabular-nums text-right">{r.pl != null ? r.pl : '—'}</div>
                              <div className="text-[13px] font-bold tabular-nums text-right" style={{ color: r.color || 'var(--lc-text-800)' }}>{r.co != null ? r.co : '—'}</div>
                              <div className="text-[9px] text-gray-400 font-medium pl-1">{r.unit}</div>
                              <div className="text-[11px] font-bold tabular-nums text-right" style={{
                                color: r.delta == null ? 'transparent'
                                  : r.delta >= 0 ? (r.color || '#059669')
                                  : (r.color === '#dc2626' ? '#dc2626' : (r.color || 'var(--lc-text-400)')),
                              }}>
                                {r.delta != null ? `${r.delta >= 0 ? '+' : ''}${r.delta}%` : ''}
                              </div>
                            </div>
                          ))}
                        </>
                      ) : (
                        <>
                          <div className="grid grid-cols-[1fr_auto_28px] items-center px-3 py-1.5 bg-gray-50/80">
                            <div />
                            <div className="text-[9px] font-bold text-blue-500 uppercase tracking-wide text-right">{t('common:status.completed')}</div>
                            <div />
                          </div>
                          {rows.map((r, i) => (
                            <div key={r.label} className={`grid grid-cols-[1fr_auto_28px] items-center px-3 py-1.5 ${i > 0 ? 'border-t border-gray-50' : ''}`}>
                              <div className="text-[12px] font-semibold text-gray-700">
                                {r.tssToggle ? (
                                  <button type="button" onClick={flipTssMode} disabled={!tssToggleable}
                                    className={`text-left ${tssToggleable ? 'text-blue-600 active:opacity-70' : 'text-gray-700'}`}>
                                    {r.label}{tssToggleable ? ' ⇄' : ''}
                                  </button>
                                ) : r.label}
                              </div>
                              <div className="text-[13px] font-bold tabular-nums text-right text-gray-900">{r.co != null ? r.co : '—'}</div>
                              <div className="text-[9px] text-gray-400 font-medium pl-1">{r.unit}</div>
                            </div>
                          ))}
                        </>
                      )}
                    </div>

                    {/* Workout Metrics — Min / Avg / Max */}
                    {mamRows.length > 0 && (
                      <div>
                        <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-1 px-1">{t('activity.workoutMetrics')}</div>
                        <div className="rounded-xl border border-gray-200 overflow-hidden">
                          <div className="grid grid-cols-[1fr_52px_52px_52px_30px] items-center px-3 py-1.5 bg-gray-50/80">
                            <div></div>
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide text-right">{t('common:metrics.min')}</div>
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide text-right">{t('common:metrics.avg')}</div>
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide text-right">{t('common:metrics.max')}</div>
                            <div></div>
                          </div>
                          {mamRows.map((r, i) => (
                            <div key={r.label} className={`grid grid-cols-[1fr_52px_52px_52px_30px] items-center px-3 py-1.5 ${i > 0 ? 'border-t border-gray-50' : ''}`}>
                              <div className="text-[12px] font-semibold text-gray-700">{r.label}</div>
                              <div className="text-[13px] font-medium text-gray-600 tabular-nums text-right">{formatMamValue(r, r.d.min)}</div>
                              <div className="text-[13px] font-bold text-gray-800 tabular-nums text-right">{formatMamValue(r, r.d.avg)}</div>
                              <div className="text-[13px] font-medium text-gray-600 tabular-nums text-right">{formatMamValue(r, r.d.max)}</div>
                              <div className="text-[9px] text-gray-400 font-medium pl-1">{r.unit}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* RPE + Lactate chips */}
                    {(rpe > 0 || sessionLactate != null) && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {rpe > 0 && (
                          <div className="rounded-xl bg-gray-50 px-3 py-2">
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">{t('common:metrics.rpe')}</div>
                            <div className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{rpe} / 10</div>
                          </div>
                        )}
                        {sessionLactate != null && (
                          <div className="rounded-xl bg-gray-50 px-3 py-2">
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">{t('common:metrics.lactate')}</div>
                            <div className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{sessionLactate.toFixed(1)} mmol</div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}

              {/* Category */}
              <div className="flex items-center gap-2 px-1 pt-0.5">
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">{t('category.label')}</span>
                <CategoryPicker value={merged.category || null} onChange={handleCategoryChange} />
              </div>
            </div>

            {/* Map · Training Overview · Time-in-zones moved → Map/Graph tab */}

            {/* Description / notes */}
            {(notes || planComment || planDescription) && (
              <div className="px-4 py-3 space-y-2 border-b border-gray-50">
                {planComment && (
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.comment')}</div>
                    <p className="text-sm text-gray-700 whitespace-pre-line">{planComment}</p>
                  </div>
                )}
                {planDescription && (
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('activity.plannedDescription')}</div>
                    <p className="text-sm text-gray-600 whitespace-pre-line">{planDescription}</p>
                  </div>
                )}
                {notes && (
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('activity.completedNotes')}</div>
                    <p className="text-sm text-gray-700 whitespace-pre-line">{notes}</p>
                  </div>
                )}
              </div>
            )}

            {/* Comments */}
            {commentsTarget.trainingId && (
            <div className="px-4 py-4 border-b border-gray-100">
              <TrainingComments
                trainingId={commentsTarget.trainingId}
                trainingType={commentsTarget.trainingType}
                isMobile={true}
              />
            </div>
            )}

            {/* Conditions — context for everything above, so it sits last. */}
            {activityWeatherKey && (
              <div className="px-4 py-4 border-b border-gray-100">
                <ActivityWeather activityKey={activityWeatherKey} />
              </div>
            )}

            {/* The session read against the lactate test: zones, blood, threshold.
                On Summary, because that is the tab the athlete lands on. Below
                the comments and the conditions, which are short and are what
                someone opening a session reads first — this is the long read. */}
            {chartTraining?.records?.length > 60 && (
              <div className="px-4 py-4 border-b border-gray-100">
                <SessionVsTestPanel
                  records={chartTraining.records}
                  laps={laps}
                  sport={merged?.sport || sport}
                  athleteId={athleteId}
                  activityKey={activityWeatherKey}
                  activityDate={merged?.start_date || merged?.startDate || merged?.date}
                  sessionTitle={merged?.titleManual || merged?.name || merged?.title || ''}
                  plannedTarget={plannedWorkout?.category || plannedWorkout?.title || null}
                />
              </div>
            )}


            {/* What the session was asked to be, graded step by step. The
                phone's Edit tab holds the plan's numbers; this is the plan as
                the athlete reads it on the day — targets, and whether each
                one landed. */}
            {planSteps.length > 0 && (
              <div className="px-4 py-4 border-b border-gray-100">
                <WorkoutStepsCompliance
                  steps={planSteps}
                  records={chartTraining?.records}
                  sport={merged?.sport || sport}
                  context={zoneContext}
                />
              </div>
            )}

            {/* Planned section moved → Edit tab. Quick "Add planned" shortcut
                when there's no plan yet, so Summary doesn't lose discoverability. */}
            {!plannedWorkout && (
              <div className="px-4 py-3 border-t border-gray-100">
                <button onClick={() => setMobileView('edit')}
                  className="w-full text-sm font-semibold px-4 py-2.5 rounded-xl border border-dashed border-gray-300 text-gray-500 active:bg-gray-50">
                  {t('activity.addPlanned')}
                </button>
              </div>
            )}

            {/* Lactate footer — only shown when no laps tab (button moves to header when laps exist) */}
          {onAddLactate && !hasLaps && (
            <div className="px-4 pb-6">
              <button onClick={() => { onAddLactate(merged); onClose(); }}
                className="w-full py-3 rounded-xl text-sm font-semibold border-2"
                style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: 'var(--lc-violet-tint)' }}>
                {t('activity.addLactatePlus')}
              </button>
            </div>
          )}

          </div>
        )}

        {/* ── MAP / GRAPH TAB ── */}
        {mobileView === 'mapgraph' && (
          <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            {/* Route Map */}
            {gpsData.length > 0 && (
              <div className="border-b border-gray-50">
                <div className="relative overflow-hidden" style={{ height: 260 }}>
                  <MapContainer
                    key={`modal-map-mg-${gpsData[0]?.[0]}-${gpsData[0]?.[1]}`}
                    center={gpsData[Math.floor(gpsData.length / 2)]}
                    zoom={12}
                    style={{ height: '100%', width: '100%', zIndex: 0 }}
                    scrollWheelZoom={false}
                    zoomControl={true}
                    attributionControl={false}
                  >
                    <MapInvalidator />
                    <FitBoundsToRoute positions={gpsData} />
                    <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}" />
                    <Polyline positions={gpsData} pathOptions={{ color, weight: 4, opacity: 0.9, lineCap: 'round', lineJoin: 'round' }} />
                    <CircleMarker center={gpsData[0]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#22c55e', fillOpacity: 1 }}>
                      <LeafletTooltip permanent direction="top" offset={[0, -10]}>{t('common:actions.start')}</LeafletTooltip>
                    </CircleMarker>
                    <CircleMarker center={gpsData[gpsData.length - 1]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#ef4444', fillOpacity: 1 }}>
                      <LeafletTooltip permanent direction="top" offset={[0, -10]}>{t('common:actions.finish')}</LeafletTooltip>
                    </CircleMarker>
                  </MapContainer>
                </div>
              </div>
            )}

            {/* Graph */}
            {detailLoading ? (
              <div className="px-4 py-3 border-b border-gray-50">
                <div className="rounded-xl bg-gray-100 animate-pulse" style={{ height: 160 }} />
              </div>
            ) : chartTraining?.records?.length > 0 ? (
              <div className="px-4 py-3 border-b border-gray-50">
                {peaksFocus && (
                  <div className="mb-2 flex items-center justify-between px-3 py-2 rounded-xl bg-violet-50 border border-violet-100">
                    <span className="text-[12px] text-violet-800">
                      <Trans i18nKey="calendar:activity.peakAt" values={{ label: peaksFocus.label }} components={{ b: <strong /> }} />
                    </span>
                    <button type="button" onClick={() => setPeaksFocus(null)} className="text-[11px] font-semibold text-violet-600 px-3 py-1 rounded-lg hover:bg-violet-100 active:bg-violet-200" style={{ touchAction: 'manipulation' }}>
                      {t('activity.dismiss')}
                    </button>
                  </div>
                )}
                {isSyntheticData && (
                  <div className="flex justify-end mb-2">
                    <button onClick={refreshStreams} disabled={streamsRefreshing}
                      className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 border border-amber-200 text-amber-700 active:bg-amber-100 disabled:opacity-60">
                      <svg className={`w-3 h-3 ${streamsRefreshing ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                      {streamsRefreshing ? t('common:status.loading') : t('activity.reloadStreams')}
                    </button>
                  </div>
                )}
                <TrainingChart
                  training={chartTraining}
                  user={null}
                  userProfile={null}
                  onHover={() => {}}
                  onLeave={() => {}}
                  highlightMetric={highlightMetric}
                  radarWatts={radarWatts}
                  focusTimeSec={peaksFocus?.focusTimeSec ?? null}
                  focusWindowSec={peaksFocus?.focusWindowSec ?? null}
                  focusLabel={peaksFocus?.label ?? null}
                  focusMetric={peaksFocus?.metric ?? null}
                  onFocusDismiss={() => setPeaksFocus(null)}
                />
              </div>
            ) : laps.length > 0 ? (
              <div className="px-4 py-3 border-b border-gray-50">
                <LapChart laps={laps} color={color} isBike={isBike} isRun={isRun} isSwim={isSwim} unitSystem={unitSystem} selectedLap={null} onSelectLap={() => {}} chartScrollRef={{ current: null }} onScrollCenter={() => {}} records={chartTraining?.records} />
              </div>
            ) : (
              <div className="px-4 py-10 text-center text-sm text-gray-400">{t('activity.noGraphData')}</div>
            )}

            {hasRunSplits && (
              <RunSplitsTable
                laps={laps}
                records={chartTraining?.records || []}
                lapTimeSource={isStravaActivity ? 'strava' : 'fit'}
                unitSystem={unitSystem}
              />
            )}

            {chartTraining?.records?.length > 30 && (
              <div className="px-4 py-3 border-b border-gray-50">
                <PeakValuesPanel
                  records={chartTraining.records}
                  isBike={isBike}
                  isSwim={isSwim}
                  unitSystem={unitSystem}
                  formatPaceFromSpeedMps={formatPaceFromSpeedMps}
                  formatPaceMMSS={formatPaceMMSS}
                  paceSecondsFromSpeedMps={paceSecondsFromSpeedMps}
                  paceUnitShort={paceUnitShort}
                />
              </div>
            )}

            {/* Time in zones */}
            {chartTraining?.records?.length > 30 && zonesProfile && (
              <TimeInZonesBar records={chartTraining.records} sport={merged?.sport} authUser={zonesProfile} athleteId={zonesAthleteId} />
            )}


            {/* Entire Workout — extended stats + Min/Avg/Max */}
            {chartTraining?.records?.length > 5 && (() => {
              const recs = chartTraining.records;
              const hrs = dur > 0 ? dur / 3600 : 0;
              const ifVal = (tss > 0 && hrs > 0) ? Math.sqrt(tss / (100 * hrs)) : 0;
              const workKj = Number(merged.kilojoules || merged.work || 0) || (power > 0 && dur > 0 ? (power * dur / 1000) : 0);
              // Elevation gain/loss from altitude record deltas.
              let gain = 0, loss = 0;
              for (let i = 1; i < recs.length; i++) {
                const a0 = recs[i - 1].altitude, a1 = recs[i].altitude;
                if (a0 != null && a1 != null) { const d = a1 - a0; if (d > 0) gain += d; else loss -= d; }
              }
              if (gain < 1 && elevation > 0) gain = elevation;
              const mamRows = buildWorkoutMamRows({
                recs, isBike, isRun, isSwim, sport, power, hr, cadence, avgSpeed, includeElevation: true, unitSystem,
              });
              const facts = [
                workKj > 0 ? { k: t('stats.work'), v: `${Math.round(workKj).toLocaleString()} kJ` } : null,
                ifVal > 0 ? { k: 'IF', v: ifVal.toFixed(2) } : null,
                gain > 0 ? { k: t('stats.elGain'), v: formatElevation(gain, unitSystem).formatted } : null,
                loss > 0 ? { k: t('stats.elLoss'), v: formatElevation(loss, unitSystem).formatted } : null,
              ].filter(Boolean);
              return (
                <div className="px-4 py-3">
                  <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">{t('activity.entireWorkout')}</div>
                  {facts.length > 0 && (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 mb-3">
                      {facts.map(f => (
                        <div key={f.k} className="flex items-baseline justify-between border-b border-gray-50 pb-1">
                          <span className="text-[12px] text-gray-500">{f.k}</span>
                          <span className="text-[13px] font-bold text-gray-800 tabular-nums">{f.v}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {mamRows.length > 0 && (
                    <div className="rounded-xl border border-gray-200 overflow-hidden">
                      <div className="grid grid-cols-[1fr_52px_52px_52px_30px] items-center px-3 py-1.5 bg-gray-50/80">
                        <div></div>
                        <div className="text-[9px] font-bold text-gray-400 uppercase text-right">{t('common:metrics.min')}</div>
                        <div className="text-[9px] font-bold text-gray-400 uppercase text-right">{t('common:metrics.avg')}</div>
                        <div className="text-[9px] font-bold text-gray-400 uppercase text-right">{t('common:metrics.max')}</div>
                        <div></div>
                      </div>
                      {mamRows.map((r, i) => (
                        <div key={r.label} className={`grid grid-cols-[1fr_52px_52px_52px_30px] items-center px-3 py-1.5 ${i > 0 ? 'border-t border-gray-50' : ''}`}>
                          <div className="text-[12px] font-semibold text-gray-700">{r.label}</div>
                          <div className="text-[13px] font-medium text-gray-600 tabular-nums text-right">{formatMamValue(r, r.d.min)}</div>
                          <div className="text-[13px] font-bold text-gray-800 tabular-nums text-right">{formatMamValue(r, r.d.avg)}</div>
                          <div className="text-[13px] font-medium text-gray-600 tabular-nums text-right">{formatMamValue(r, r.d.max)}</div>
                          <div className="text-[9px] text-gray-400 font-medium pl-1">{r.unit}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* ── PEAKS TAB ── */}
        {mobileView === 'peaks' && chartTraining?.records?.length > 10 && (
          <ActivityPeaksTab
            records={chartTraining.records}
            sport={merged?.sport || sport}
            authUser={zonesProfile}
            durationSec={dur}
            onPeakFocus={(sel) => {
              if (sel?.type === 'peak' && sel.focusTimeSec != null) {
                setPeaksFocus({
                  focusTimeSec: sel.focusTimeSec,
                  focusWindowSec: sel.seconds,
                  metric: sel.metric,
                  label: sel.label,
                });
              } else {
                setPeaksFocus(null);
              }
            }}
            onNavigateToGraph={(sel) => {
              if (sel?.type === 'peak' && sel.focusTimeSec != null) {
                setPeaksFocus({
                  focusTimeSec: sel.focusTimeSec,
                  focusWindowSec: sel.seconds,
                  metric: sel.metric,
                  label: sel.label,
                });
                setMobileView('mapgraph');
              }
            }}
          />
        )}

        {/* ── LAPS TAB ── */}
        {mobileView === 'laps' && hasLaps && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Auto-lap bar — show only when records are available */}
            {chartTraining?.records?.length > 30 && (
              <div className="flex-shrink-0 flex items-center gap-2 px-4 pt-2.5 pb-1.5 bg-transparent">
                {autoLaps ? (
                  <>
                    <span className="text-[10px] font-bold text-primary">{t('laps.autoCount', { count: autoLaps.length })}</span>
                    <div className="flex gap-1.5 ml-auto items-center">
                      <button
                        onClick={() => { setSelectedLap(null); setAutoLapLactates({}); computeAutoLaps(chartTraining.records, null); }}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold border border-primary/40 bg-primary/5 text-primary active:bg-primary/10 flex items-center gap-1">
                        <BoltIcon className="w-3 h-3" />{t('laps.smart')}
                      </button>
                      {autoLapsUnsaved ? (
                        <button
                          disabled={savingLapsSet}
                          onClick={async () => {
                            try { await saveAutoLapsSet(autoLaps); }
                            catch (e) {
                              console.error('Save auto-lap set failed:', e);
                              // eslint-disable-next-line no-alert
                              window.alert(e?.response?.data?.error || e?.message || t('laps.saveFailed'));
                            }
                          }}
                          className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white active:bg-emerald-700 disabled:opacity-50 touch-manipulation flex items-center gap-1"
                          style={{ WebkitTapHighlightColor: 'transparent' }}>
                          {savingLapsSet ? t('common:actions.saving') : t('laps.save')}
                        </button>
                      ) : (persistedAutoLaps.length >= 2 && (
                        <span className="text-[10px] font-bold text-emerald-600 flex items-center gap-0.5">{t('laps.saved')}</span>
                      ))}
                      {Object.keys(autoLapLactates).length > 0 && (
                        <button
                          disabled={savingAutoLaps}
                          onClick={async () => {
                            setSavingAutoLaps(true);
                            try {
                              const { createFieldLactateMeasurement } = await import('../../services/api.js');
                              const trainingDate = merged?.date || merged?.startDate || new Date().toISOString();
                              const trainingTitle = merged?.titleManual || merged?.title || 'Activity';
                              const stravaId = merged?.type === 'strava' ? String(merged?.id ?? merged?.stravaId ?? '') : null;
                              const trainingId = merged?.type === 'training' ? (merged?._id ? String(merged._id) : null) : null;
                              await Promise.all(
                                Object.entries(autoLapLactates).map(([idxStr, val]) => {
                                  const idx = Number(idxStr);
                                  return createFieldLactateMeasurement({
                                    value: Number(val),
                                    recordedAt: trainingDate,
                                    notes: `Auto lap ${idx + 1}`,
                                    athleteId: athleteId || undefined,
                                    status: 'assigned',
                                    assignment: {
                                      stravaActivityId: stravaId || undefined,
                                      trainingId: trainingId || undefined,
                                      lapIndex: idx,
                                      lapNumber: idx + 1,
                                      trainingTitle,
                                      trainingDate: new Date(trainingDate).toISOString(),
                                    },
                                  });
                                })
                              );
                              // Mark saved: move lactate values into the autoLaps objects so they display
                              setAutoLaps(prev => prev.map((l, i) =>
                                autoLapLactates[i] != null ? { ...l, lactate: autoLapLactates[i] } : l
                              ));
                              setAutoLapLactates({});
                            } catch (e) {
                              console.error('Save auto-lap lactate failed:', e);
                            } finally {
                              setSavingAutoLaps(false);
                            }
                          }}
                          className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-violet-600 text-white active:bg-violet-700 disabled:opacity-50 touch-manipulation"
                          style={{ WebkitTapHighlightColor: 'transparent' }}
                        >
                          {savingAutoLaps ? t('common:actions.saving') : t('laps.saveLa', { count: Object.keys(autoLapLactates).length })}
                        </button>
                      )}
                      <button
                        disabled={savingLapsSet}
                        onClick={async () => {
                          setAutoLaps(null); setSelectedLap(null); setAutoLapLactates({}); setAutoLapLaInput(null);
                          // If a saved set exists, clear it too so the activity
                          // reverts to its device laps on the next open.
                          if (persistedAutoLaps.length) {
                            try { await saveAutoLapsSet([]); }
                            catch (e) { console.error('Clear saved laps failed:', e); }
                          }
                        }}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold border border-gray-200 bg-white text-gray-400 active:bg-gray-100 disabled:opacity-50 flex items-center gap-0.5">
                        <XMarkIcon className="w-3 h-3" />{t('common:actions.reset')}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2 w-full">
                    <span className="text-[10px] text-gray-400">{t('laps.autoLabel')}</span>
                    <button
                      onClick={() => { setSelectedLap(null); computeAutoLaps(chartTraining.records, null); }}
                      className="px-3 py-1 rounded-full text-[11px] font-bold border border-primary/40 bg-primary/5 text-primary active:bg-primary/10 flex items-center gap-1 touch-manipulation"
                      style={{ WebkitTapHighlightColor: 'transparent' }}>
                      <BoltIcon className="w-3.5 h-3.5" />{t('laps.smartDetect')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {/* LapChart — sticky at top */}
            <div className="flex-shrink-0 border-b border-gray-100">
              <LapChart sport={sport} isStravaActivity={isStravaActivity} laps={autoLaps ?? laps} color={color} isBike={isBike} isRun={isRun} isSwim={isSwim} unitSystem={unitSystem}
                selectedLap={selectedLap}
                chartScrollRef={lapChartScrollRef}
                records={chartTraining?.records}
                onSelectLap={(i) => {
                  setSelectedLap(i);
                  lapRowRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }}
                onScrollCenter={(i) => {
                  setSelectedLap(i);
                  if (!tableScrollingRef.current) {
                    lapRowRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }
                }}
              />
            </div>
            {/* Laps table — scrollable */}
            <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}
              onScroll={() => {
                // Mark that user is scrolling the table so chart settle doesn't fight back
                tableScrollingRef.current = true;
                clearTimeout(tableScrollTimerRef.current);
                tableScrollTimerRef.current = setTimeout(() => { tableScrollingRef.current = false; }, 400);
              }}
            >
              <div className="px-4 py-3">
                {(() => {
                  const displayLaps = autoLaps ?? laps;
                  const hasLactate = displayLaps.some(l => (l.lactate ?? l.lactateValue) != null)
                    || Object.keys(autoLapLactates).length > 0;
                  const showLactate = hasLactate || !!onAddLactate || !!autoLaps;
                  const hasPower = isBike && displayLaps.some(l => Number(l.average_watts || l.avgPower || l.avg_power || 0) > 0);
                  const showSwimPace = isSwim && displayLaps.some(l => Number(l.distance || 0) > 0);
                  const hasPace = (isRun || showSwimPace) && displayLaps.some(l => Number(l.distance || 0) > 0 && lapMovingSecs(l) > 0);
                  const hasCadence = displayLaps.some(l => Number(l.average_cadence || l.avgCadence || l.avg_cadence || 0) > 0);
                  const hasSpeed = isBike && displayLaps.some(l => {
                    if (Number(l.average_speed || l.avgSpeed || l.avg_speed || 0) > 0) return true;
                    return Number(l.distance || l.totalDistance || 0) > 0 && lapMovingSecs(l) > 0;
                  });
                  const colTokens = ['1.5rem', '1fr', '1fr'];
                  if (hasPower || hasPace) colTokens.push('1fr');
                  colTokens.push('1fr');
                  if (hasSpeed) colTokens.push('1fr');
                  if (hasCadence) colTokens.push('1fr');
                  if (showLactate) colTokens.push('1fr');
                  const cols = colTokens.join(' ');
                  const paceHeader = isBike ? t('cols.pwr') : paceUnitShort(unitSystem, isSwim ? 'swim' : 'run');
                  const speedHeader = unitSystem === 'imperial' ? 'mph' : 'km/h';
                  return (
                    <div className="rounded-xl border border-gray-100 overflow-hidden">
                      <div className="grid text-[11px] font-bold text-gray-400 uppercase tracking-wide bg-gray-50 px-3 py-2 border-b border-gray-100"
                        style={{ gridTemplateColumns: cols }}>
                        <span>#</span>
                        <span className="text-right">{t('common:metrics.time')}</span>
                        <span className="text-right">{t('cols.dist')}</span>
                        {(hasPower || hasPace) && <span className="text-right">{paceHeader}</span>}
                        <span className="text-right">{t('common:metrics.hr')}</span>
                        {hasSpeed && <span className="text-right">{speedHeader}</span>}
                        {hasCadence && <span className="text-right">{isSwim ? 'SPM' : cadenceDisplayUnit(sport)}</span>}
                        {showLactate && <span className="text-right">{t('cols.la')}</span>}
                      </div>
                      <div className="divide-y divide-gray-50">
                        {displayLaps.map((lap, i) => {
                          // Moving time for both the time column and pace —
                          // paused/standing stretches never count.
                          const lapMoving = lapMovingSecs(lap);
                          const lapDur = lapMoving;
                          const lapDist = Number(lap.distance || lap.totalDistance || 0);
                          const lapSpeed = lap.average_speed || lap.avgSpeed || lap.avg_speed || null;
                          const lapHr = Number(lap.average_heartrate || lap.avgHeartRate || lap.averageHeartRate || lap.avgHR || 0);
                          const lapPower = Number(lap.average_watts || lap.avgPower || lap.avg_power || 0);
                          const lapCadRaw = Number(lap.average_cadence || lap.avgCadence || lap.avg_cadence || 0);
                          const lapCad = lapCadRaw > 0
                            ? (isStravaActivity ? (stravaHalfCadenceToSpm(lapCadRaw, sport) ?? Math.round(lapCadRaw)) : Math.round(lapCadRaw))
                            : 0;
                          const lapLa = lap.lactate ?? lap.lactateValue;
                          const lapNum = lap.lapNumber ?? (i + 1);
                          // Detect lap type for color-coding (intensity-based)
                          const lapType = classifyLaps(displayLaps, /run/i.test(sport) ? 'run' : /swim/i.test(sport) ? 'swim' : 'bike')[i];
                          const isRestLap = lapType === 'recovery' || lapType === 'rest';
                          // Pace — use moving time to exclude stopped time; suppress crazy values
                          let lapPaceStr = '—';
                          let paceIsNormal = true;
                          if (isSwim) {
                            const spd = lapSpeed || (lapDist > 0 && lapMoving > 0 ? lapDist / lapMoving : 0);
                            if (spd > 0) lapPaceStr = formatPaceFromSpeedMps(spd, unitSystem, 'swim');
                          } else if (isRun && lapDist > 0 && lapMoving > 0) {
                            lapPaceStr = formatPaceFromDistanceAndDuration(lapDist, lapMoving, unitSystem, 'run');
                            const secPerKm = lapMoving / (lapDist / 1000);
                            if (isRestLap && secPerKm > 480) paceIsNormal = false;
                          } else if (isBike) {
                            lapPaceStr = lapPower > 0 ? `${Math.round(lapPower)}W` : '—';
                          }
                          const isSelected = selectedLap === i;
                          // Type-based row styling
                          const typeDot  = COMPARE_STEP_COLORS[lapType] || 'var(--lc-text-400)';
                          const typeRowBg = isSelected ? 'var(--lc-blue-tint)'
                            : lapType === 'warmup'   ? 'var(--lc-amber-tint)'
                            : lapType === 'cooldown' ? 'var(--lc-sky-tint)'
                            : lapType === 'recovery' || lapType === 'rest' ? 'var(--lc-fill-50)'
                            : undefined; // work = default white
                          const paceColor = isSelected ? '#2563EB'
                            : !paceIsNormal ? 'var(--lc-text-400)'
                            : isRestLap ? 'var(--lc-text-400)'
                            : lapType === 'warmup' ? '#d97706'
                            : lapType === 'cooldown' ? '#0284c7'
                            : '#2563EB'; // work = blue
                          return (
                            <div key={i} ref={el => lapRowRefs.current[i] = el}
                              onClick={() => setSelectedLap(isSelected ? null : i)}
                              className="grid items-center px-3 py-3 text-[13px] cursor-pointer"
                              style={{ gridTemplateColumns: cols, backgroundColor: typeRowBg, borderLeft: `3px solid ${isSelected ? '#2563EB' : typeDot}` }}>
                              <span className="font-bold" style={{ color: isSelected ? '#2563EB' : typeDot }}>{lapNum}</span>
                              <span className="text-right tabular-nums font-semibold text-gray-700">{fmtLapDur(lapDur)}</span>
                              <span className="text-right tabular-nums text-gray-500">{lapDist > 0 ? formatDistance(lapDist, unitSystem).formatted : '—'}</span>
                              {(hasPower || hasPace) && <span className="text-right tabular-nums font-semibold" style={{ color: paceColor }}>{lapPaceStr}</span>}
                              <span className="text-right tabular-nums text-gray-500">{lapHr > 0 ? Math.round(lapHr) : '—'}</span>
                              {hasSpeed && (() => {
                                const spd = Number(lapSpeed) || (lapDist > 0 && lapMoving > 0 ? lapDist / lapMoving : 0);
                                return <span className="text-right tabular-nums text-gray-500">{spd > 0 ? formatSpeed(spd, unitSystem).value.toFixed(1) : '—'}</span>;
                              })()}
                              {hasCadence && <span className="text-right tabular-nums text-gray-500">{lapCad > 0 ? Math.round(lapCad) : '—'}</span>}
                              {showLactate && (() => {
                                // Auto-lap: show inline input when active, saved value when set
                                if (autoLaps) {
                                  const savedInLap = lapLa != null ? Number(lapLa) : null;
                                  const pendingVal = autoLapLactates[i];
                                  const displayVal = savedInLap ?? pendingVal;
                                  if (autoLapLaInput === i) {
                                    return (
                                      <div className="flex items-center justify-end gap-0.5" onClick={e => e.stopPropagation()}>
                                        <input
                                          autoFocus
                                          type="number"
                                          step="0.1"
                                          min="0.1"
                                          max="30"
                                          placeholder="0.0"
                                          defaultValue={displayVal ?? ''}
                                          onKeyDown={e => {
                                            if (e.key === 'Enter') {
                                              const v = parseFloat(e.target.value);
                                              if (!isNaN(v) && v > 0) setAutoLapLactates(p => ({ ...p, [i]: v }));
                                              else setAutoLapLactates(p => { const n = { ...p }; delete n[i]; return n; });
                                              setAutoLapLaInput(null);
                                            }
                                            if (e.key === 'Escape') setAutoLapLaInput(null);
                                          }}
                                          onBlur={e => {
                                            const v = parseFloat(e.target.value);
                                            if (!isNaN(v) && v > 0) setAutoLapLactates(p => ({ ...p, [i]: v }));
                                            else setAutoLapLactates(p => { const n = { ...p }; delete n[i]; return n; });
                                            setAutoLapLaInput(null);
                                          }}
                                          className="w-12 text-center text-[11px] font-bold rounded-lg border border-violet-300 bg-violet-50 px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-violet-400"
                                          style={{ color: '#7c3aed' }}
                                        />
                                      </div>
                                    );
                                  }
                                  if (displayVal != null) {
                                    return (
                                      <button
                                        onClick={e => { e.stopPropagation(); setAutoLapLaInput(i); }}
                                        className="text-right tabular-nums font-semibold w-full touch-manipulation"
                                        style={{ color: '#7c3aed', WebkitTapHighlightColor: 'transparent' }}>
                                        {Number(displayVal).toFixed(1)}
                                      </button>
                                    );
                                  }
                                  return (
                                    <button
                                      onClick={e => { e.stopPropagation(); setAutoLapLaInput(i); }}
                                      className="flex items-center justify-center w-6 h-6 rounded-full ml-auto active:opacity-60 touch-manipulation"
                                      style={{ backgroundColor: 'var(--lc-violet-tint)', color: '#7c3aed', WebkitTapHighlightColor: 'transparent' }}>
                                      <span className="text-sm font-bold leading-none">+</span>
                                    </button>
                                  );
                                }
                                // Normal laps
                                if (lapLa != null) {
                                  return <span className="text-right tabular-nums font-semibold" style={{ color: '#7c3aed' }}>{Number(lapLa).toFixed(1)}</span>;
                                }
                                if (onAddLactate) {
                                  return (
                                  <button onClick={e => { e.stopPropagation(); onAddLactate(merged, i); onClose(); }}
                                    className="flex items-center justify-center w-6 h-6 rounded-full ml-auto active:opacity-60 touch-manipulation"
                                    style={{ backgroundColor: 'var(--lc-violet-tint)', color: '#7c3aed', WebkitTapHighlightColor: 'transparent' }}>
                                    <span className="text-sm font-bold leading-none">+</span>
                                  </button>
                                  );
                                }
                                return <span className="text-right tabular-nums text-gray-400">—</span>;
                              })()}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {/* ── COMPARE TAB ── */}
        {mobileView === 'compare' && showCompare && (
          <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            <div className="px-4 py-4">
              <CompareContent merged={merged} athleteId={athleteId} onOpen={act => setNestedActivity(act)} />
            </div>
          </div>
        )}

        {/* ── EDIT TAB ── */}
        {mobileView === 'edit' && (
          <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            {renderPlannedVsCompletedEditor({
              mobile: true,
              onCancel: () => { setDurationPickerField(null); setMobileView('summary'); },
              onSaved: () => { setDurationPickerField(null); setMobileView('summary'); },
            })}
            <div className="px-4 pb-6">
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('category.label')}</div>
              <CategoryPicker value={merged.category || null} onChange={handleCategoryChange} />
            </div>
          </div>
        )}

      </div>,
      document.getElementById('app-modal-root') || document.body
    );
    return <>
      {mobilePortal}
      {templateDialog}
      <ActivityShareSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        activity={merged}
        gpsPoints={gpsData}
        laps={laps}
        records={chartTraining?.records}
        accent={color}
      />
      {nestedActivity && (
        <ActivityFullModal activity={comparedSessionStub(nestedActivity, merged)} athleteId={athleteId} onClose={() => setNestedActivity(null)} />
      )}
    </>;
  }

  const desktopPortal = ReactDOM.createPortal(
    <div className="fixed inset-0 z-[10001] flex items-center justify-center p-2 md:p-4 bg-black/50 backdrop-blur-sm" style={{ pointerEvents: shareOpen || templateDialogOpen ? 'none' : 'auto' }}>
      {/* A session's analysis is a wide thing — a lap table, a chart with an
          hour on its x-axis, a map. Capping it at 1024px left every one of
          them squeezed while two thirds of a laptop screen sat empty behind
          the backdrop. It takes the screen it is given, up to a width where
          the chart stops gaining anything from more of it. */}
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-[1680px] h-[96vh] md:h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100 flex-shrink-0" style={{ borderLeftWidth: 4, borderLeftColor: color }}>
          <SportIcon sport={a.sport} className="w-6 h-6 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="font-bold text-gray-900 text-base leading-snug break-words">{displayTitle}</div>
            <div className="text-xs text-gray-400 mt-0.5">{dateStr}</div>
            {titleSuggestion}
            {templateSavedNote}
          </div>
          {detailLoading && (
            <svg className="w-4 h-4 animate-spin text-gray-300 flex-shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
            </svg>
          )}
          {onAddLactate && laps.length > 0 && (
            <button onClick={() => { onAddLactate(merged); onClose(); }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border-2 text-xs font-bold flex-shrink-0 hover:opacity-80 transition-opacity"
              style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: 'var(--lc-violet-tint)' }}>
              <BeakerIcon className="w-4 h-4" />
              <span>{t('common:metrics.lactate')}</span>
            </button>
          )}
          {/* Edit the completed activity (title / distance / duration / TSS …) */}
          <button
            onClick={() => setEditingCompleted(v => !v)}
            title={t('activity.editDetails')}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex-shrink-0 transition-colors ${
              editingCompleted ? 'bg-blue-50 border-blue-300 text-blue-700' : 'border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700'
            }`}>
            <PencilIcon className="w-4 h-4" />
            <span>{t('common:actions.edit')}</span>
          </button>
          <button
            type="button"
            onClick={() => { setTemplateStatus(null); setTemplateDialogOpen(true); }}
            title={t('activity.saveTemplate.button')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex-shrink-0 transition-colors"
          >
            <BookmarkIcon className="w-4 h-4" />
            <span>{t('activity.saveTemplate.button')}</span>
          </button>
          {onOpenFull && (
            <button onClick={onOpenFull} title={t('activity.openFull')} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors flex-shrink-0">
              <ArrowTopRightOnSquareIcon className="w-5 h-5" />
            </button>
          )}
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors flex-shrink-0">
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Body — one scroll container, two columns inside it.
            The LapChart sticks while the laps table under it is scrolled, so
            the athlete can still see which lap is selected. That means its
            wrapper has to be the tall one: it sits in the right column, which
            is the laps table itself, and unsticks only once that table has
            been scrolled past — which is exactly when it stops being useful.
            WebkitOverflowScrolling/overscrollBehavior enable iOS native
            momentum scroll and prevent the lap-chart horizontal scroller
            from hijacking vertical touch events on mobile. */}
        <div
          className="flex-1 min-h-0 overflow-y-auto"
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            touchAction: 'pan-y',
          }}
        >
          {detailErrorNote}
          {/* Two columns once there is room for them: what the session was
              on the left — its numbers, its instructions, where it went, what
              was said about it — and what it looked like on the right. The
              single column this replaces put a 1000px-wide lap table and a
              320px map in the same 1024px sleeve, so both were cramped and
              neither was near the other thing you read it against.

              The lap chart keeps its sticky behaviour: it is now sticky within
              the right column rather than the whole body, and the right column
              is exactly the laps table it needs to stay visible for. */}
          <div className="xl:grid xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)] xl:items-start">
            {/* The left column stays put while the trace and the laps scroll
                past it: the numbers and the prescription are what you read the
                right-hand side against, and having to scroll back for them
                defeats the point of putting them side by side. It scrolls
                inside itself only when it is taller than the modal. */}
            <div
              className="min-w-0 xl:border-r xl:border-gray-100 xl:sticky xl:top-0 xl:self-start xl:max-h-[calc(94vh-64px)] xl:overflow-y-auto"
              // Scroll anchoring keeps what you are looking at still when
              // content appears above it — which for the editor means the
              // column jumps down by exactly the editor's height, and the
              // scroll that should reveal it gets overridden a frame later.
              style={{ overflowAnchor: 'none' }}
            >

              {/* ── Stats row — compact grouped ── */}
              <div className="px-5 pt-3 pb-3 flex flex-wrap gap-1.5 items-start border-b border-gray-50">
                {/* Duration */}
                <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                  <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('common:metrics.duration')}</span>
                  <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{fmtDur(dur)}</span>
                  </div>
                {/* Distance */}
                {dist > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('common:metrics.distance')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{fmtDist(dist)}</span>
                  </div>
                )}
                {/* TSS — tap to switch Power / hr when both are available */}
                <button
                  type="button"
                  onClick={flipTssMode}
                  disabled={!tssToggleable}
                  className={`rounded-xl bg-gray-50 px-3 py-2 flex flex-col text-left ${tssToggleable ? 'hover:bg-gray-100 active:bg-gray-200' : ''}`}
                  title={tssToggleHint || undefined}
                >
                  <span className={`text-[9px] font-bold uppercase tracking-wide leading-none ${tssToggleable ? 'text-blue-600' : 'text-gray-400'}`}>
                    {tssLabel}{tssToggleable ? ' ⇄' : ''}
                  </span>
                  <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{tss > 0 ? Math.round(tss) : '—'}</span>
                </button>
                {/* Pace/Speed */}
                {paceStr && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('common:metrics.pace')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{paceStr}</span>
                  </div>
                )}
                {isBike && avgSpeed > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('common:metrics.speed')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{formatSpeed(avgSpeed, unitSystem).formatted}</span>
                  </div>
                )}
                {/* Power group — avg + NP + max in one pill */}
                {isBike && power > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none mb-1">{t('common:metrics.power')}</span>
                    <div className="flex items-baseline gap-3">
                      <span className="text-sm font-bold text-gray-800 tabular-nums">{Math.round(power)}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">{t('stats.wAvg')}</span></span>
                      {np > 0 && np !== power && <span className="text-sm font-bold text-gray-600 tabular-nums">{Math.round(np)}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">NP</span></span>}
                      {maxPower > 0 && <span className="text-sm font-bold text-gray-600 tabular-nums">{Math.round(maxPower)}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">{t('stats.maxLower')}</span></span>}
                    </div>
                  </div>
                )}
                {/* HR group — avg + max in one pill */}
                {hr > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none mb-1">{t('common:metrics.hr')}</span>
                    <div className="flex items-baseline gap-3">
                      <span className="text-sm font-bold text-gray-800 tabular-nums">{Math.round(hr)}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">{t('stats.avgLower')}</span></span>
                      {maxHR > 0 && <span className="text-sm font-bold text-gray-600 tabular-nums">{Math.round(maxHR)}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">{t('stats.maxLower')}</span></span>}
                    </div>
                  </div>
                )}
                {/* Elev / Cad */}
                {elevation > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('stats.elev')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{fmtElev(elevation)}</span>
                  </div>
                )}
                {cadence > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{isSwim ? 'SPM' : t('stats.cad')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{Math.round(cadence)}</span>
                  </div>
                )}
                {calories > 0 && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 flex flex-col">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wide leading-none">{t('common:metrics.calories')}</span>
                    <span className="text-sm font-bold text-gray-800 tabular-nums mt-0.5">{Math.round(calories).toLocaleString()}<span className="text-[10px] font-semibold text-gray-400 ml-0.5">kcal</span></span>
                  </div>
                )}
                {/* Category picker + Compliance badge */}
                <div className="ml-auto flex items-center gap-2">
                  <CategoryPicker value={merged.category || null} onChange={handleCategoryChange} />
                  {complianceRow && (
                    <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gray-50">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: complianceRow.color }} />
                      <span className="text-xs font-bold" style={{ color: complianceRow.color }}>{t(complianceRow.labelKey)}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* ── Inline edit panel (completed activity) ── */}
              {editingCompleted && (
                <div ref={editorRef}>
                  {renderPlannedVsCompletedEditor({
                    onCancel: () => setEditingCompleted(false),
                    onSaved: () => setEditingCompleted(false),
                  })}
                </div>
              )}

              {/* ── Description + notes ── */}
              {(notes || planComment || planDescription) && (
                <div className="px-5 py-3 border-b border-gray-50 flex flex-wrap gap-4">
                  {planComment && (
                    <div className="flex-1 min-w-[200px]">
                      <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.comment')}</div>
                      <p className="text-sm text-gray-700 whitespace-pre-line">{planComment}</p>
                    </div>
                  )}
                  {planDescription && (
                    <div className="flex-1 min-w-[200px]">
                      <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('activity.plannedDescription')}</div>
                      <p className="text-sm text-gray-600 whitespace-pre-line">{planDescription}</p>
                    </div>
                  )}
                  {notes && (
                    <div className="flex-1 min-w-[200px]">
                      <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('activity.completedNotes')}</div>
                      <p className="text-sm text-gray-700 whitespace-pre-line">{notes}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Conditions — context for everything above, so it sits last. */}
              {activityWeatherKey && (
                <div className="px-5 py-4 border-b border-gray-100">
                  <ActivityWeather activityKey={activityWeatherKey} />
                </div>
              )}

              {/* ── Route Map ── */}
              {gpsData.length > 0 && (
                <div className="border-b border-gray-50">
                  <div className="relative overflow-hidden" style={{ height: 320 }}>
                    <MapContainer
                      key={`modal-map-desktop-${gpsData[0]?.[0]}-${gpsData[0]?.[1]}`}
                      center={gpsData[Math.floor(gpsData.length / 2)]}
                      zoom={12}
                      style={{ height: '100%', width: '100%', zIndex: 0 }}
                      scrollWheelZoom={false}
                      zoomControl={true}
                      attributionControl={false}
                    >
                      <MapInvalidator />
                      <FitBoundsToRoute positions={gpsData} />
                      <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}" />
                      <Polyline positions={gpsData} pathOptions={{ color, weight: 4, opacity: 0.9, lineCap: 'round', lineJoin: 'round' }} />
                      <CircleMarker center={gpsData[0]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#22c55e', fillOpacity: 1 }}>
                        <LeafletTooltip permanent direction="top" offset={[0, -10]}>{t('common:actions.start')}</LeafletTooltip>
                      </CircleMarker>
                      <CircleMarker center={gpsData[gpsData.length - 1]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#ef4444', fillOpacity: 1 }}>
                        <LeafletTooltip permanent direction="top" offset={[0, -10]}>{t('common:actions.finish')}</LeafletTooltip>
                      </CircleMarker>
                    </MapContainer>
                  </div>
                </div>
              )}

              {/* ── Comments ── */}
              {commentsTarget.trainingId && (
              <div className="px-5 py-4 border-b border-gray-100">
                <TrainingComments
                  trainingId={commentsTarget.trainingId}
                  trainingType={commentsTarget.trainingType}
                />
              </div>
              )}

              {/* ── Planned section (edit / view) ── */}
              <div className="border-t border-gray-100 px-5 py-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">{plannedWorkout && dur > 0 ? t('activity.plannedVsCompleted') : t('common:status.planned')}</span>
                  {/* One Edit for the session, not one per side. There used to be
                      a second form here that could only touch the plan, so
                      correcting a duration on both sides meant finding two
                      pencils and saving twice. */}
                  {plannedWorkout && !editingCompleted && (
                    <button
                      onClick={() => setEditingCompleted(true)}
                      className="flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors"
                    >
                      <PencilIcon className="w-3 h-3" /> {t('common:actions.edit')}
                    </button>
                  )}
                </div>

                {(
                  plannedWorkout ? (
                    <div className="flex flex-wrap gap-4 items-start">
                      {/* Planned vs Completed comparison — TrainingPeaks-style two
                          columns so the athlete/coach sees target vs actual at a glance. */}
                      {(() => {
                        const fmtPaceDD = (distM, durS) => {
                          if (!(distM > 0 && durS > 0)) return '—';
                          const full = formatPaceFromDistanceAndDuration(distM, durS, unitSystem, isSwim ? 'swim' : 'run');
                          return full ? full.replace(/\s*\/\s*\S+$/, '').trim() : '—';
                        };
                        const stripUnit = (s) => (s ? s.replace(/\s*\/\s*\S+$/, '').trim() : '—');
                        const rows = [];
                        rows.push([t('common:metrics.duration'), plannedDur > 0 ? fmtDur(plannedDur) : '—', dur > 0 ? fmtDur(dur) : '—']);
                        if (plannedDist > 0 || dist > 0) {
                          rows.push([t('common:metrics.distance'), plannedDist > 0 ? fmtDist(plannedDist) : '—', dist > 0 ? fmtDist(dist) : '—']);
                        }
                        if (isBike) {
                          if (power > 0) rows.push([t('stats.avgPower'), '—', `${Math.round(power)} W`]);
                        } else if (isRun || isSwim) {
                          rows.push([t('stats.paceUnit', { unit: paceUnitShort(unitSystem, isSwim ? 'swim' : 'run') }), fmtPaceDD(plannedDist, plannedDur), stripUnit(paceStr)]);
                        }
                        if (plannedTss > 0 || tss > 0) {
                          rows.push(['TSS', plannedTss > 0 ? String(Math.round(plannedTss)) : '—', tss > 0 ? String(Math.round(tss)) : '—']);
                        }
                        if (hr > 0) rows.push([t('stats.avgHr'), '—', `${Math.round(hr)} bpm`]);
                        return (
                          <div className="w-full sm:w-auto sm:min-w-[280px] rounded-xl border border-gray-100 overflow-hidden">
                            <div className="grid grid-cols-[1fr_5.5rem_5.5rem] bg-gray-50 border-b border-gray-100 text-[9px] font-bold uppercase tracking-wide text-gray-400">
                              <span className="px-3 py-1.5">
                                {plannedWorkout?._id ? (
                                  <button type="button" onClick={unpairPlan} disabled={unpairing}
                                    className="normal-case tracking-normal text-[10px] font-semibold text-gray-400 hover:text-red-500 transition-colors"
                                    title={t('pair.unpairTitle')}>
                                    {t('pair.unpair')}
                                  </button>
                                ) : '\u00a0'}
                              </span>
                              <span className="px-3 py-1.5 text-right">{t('common:status.planned')}</span>
                              <span className="px-3 py-1.5 text-right text-emerald-600">{t('common:status.completed')}</span>
                            </div>
                            <div className="divide-y divide-gray-50">
                              {rows.map(([label, p, c]) => (
                                <div key={label} className="grid grid-cols-[1fr_5.5rem_5.5rem] items-center text-[11px]">
                                  <span className="px-3 py-2 text-gray-500 font-medium">{label}</span>
                                  <span className="px-3 py-2 text-right tabular-nums text-gray-500">{p}</span>
                                  <span className="px-3 py-2 text-right tabular-nums font-bold text-gray-800">{c}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                      {/* The steps as chips said only how long each one was,
                          which the athlete already knew — they wrote it. What
                          the plan is actually asking is whether the target was
                          hit, so each step now carries its band and what was
                          ridden in its window. */}
                      {planSteps.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <WorkoutStepsCompliance
                            steps={planSteps}
                            records={chartTraining?.records}
                            sport={merged?.sport || sport}
                            context={zoneContext}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <button onClick={() => setEditingCompleted(true)} className="text-sm font-semibold px-4 py-2 rounded-xl border border-dashed border-gray-300 text-gray-400 hover:border-gray-400 hover:text-gray-600 transition-colors">
                      {t('activity.addPlanned')}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="min-w-0">
              {/* ── Training Overview (desktop) ── */}
              {detailLoading ? (
                <div className="px-5 py-3 border-b border-gray-50">
                  <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-2">{t('activity.trainingOverview')}</div>
                  <div className="rounded-xl bg-gray-100 animate-pulse" style={{ height: 120 }} />
                </div>
              ) : chartTraining?.records?.length > 0 ? (
                <div className="px-5 py-3 border-b border-gray-50">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">{t('activity.trainingOverview')}</div>
                    {isSyntheticData && (
                      streamsRefreshing ? (
                        <span className="flex items-center gap-1.5 text-xs text-gray-400">
                          <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                          {t('activity.loadingStrava')}
                        </span>
                      ) : (
                        <button
                          onClick={refreshStreams}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 border border-amber-200 text-amber-700 hover:bg-amber-100 transition-colors"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                          {t('activity.loadStrava')}
                        </button>
                      )
                    )}
                  </div>
                  <TrainingChart
                    training={chartTraining}
                    user={null}
                    userProfile={null}
                    onHover={() => {}}
                    onLeave={() => {}}
                    focusTimeSec={peaksFocus?.focusTimeSec ?? null}
                    focusWindowSec={peaksFocus?.focusWindowSec ?? null}
                    focusLabel={peaksFocus?.label ?? null}
                    focusMetric={peaksFocus?.metric ?? null}
                    onFocusDismiss={() => setPeaksFocus(null)}
                  />
                </div>
              ) : null}

              {/* Splits + a compact peaks/zones column — both sized to content,
                  not stretched across the whole modal. Without splits, peaks
                  and zones sit side by side at the same compact width. */}
              {(hasRunSplits || chartTraining?.records?.length > 30) && (() => {
                const showPeaks = chartTraining?.records?.length > 30;
                return (
                  <div className="px-5 py-4 border-b border-gray-50 flex flex-col md:flex-row flex-wrap gap-5 items-start">
                    {hasRunSplits && (
                      <RunSplitsTable
                        laps={laps}
                        records={chartTraining?.records || []}
                        lapTimeSource={isStravaActivity ? 'strava' : 'fit'}
                        unitSystem={unitSystem}
                        className="w-full md:w-[17.5rem] shrink-0"
                      />
                    )}
                    {showPeaks && hasRunSplits && (
                      <div className="flex flex-col gap-3 w-full md:w-[20rem] shrink-0">
                        <PeakValuesPanel
                          records={chartTraining.records}
                          isBike={isBike}
                          isSwim={isSwim}
                          unitSystem={unitSystem}
                          formatPaceFromSpeedMps={formatPaceFromSpeedMps}
                          formatPaceMMSS={formatPaceMMSS}
                          paceSecondsFromSpeedMps={paceSecondsFromSpeedMps}
                          paceUnitShort={paceUnitShort}
                        />
                        {zonesProfile && (
                          <TimeInZonesBar
                            records={chartTraining.records}
                            sport={merged?.sport}
                            authUser={zonesProfile}
                            athleteId={zonesAthleteId}
                            className="pt-1"
                          />
                        )}
                      </div>
                    )}
                    {showPeaks && !hasRunSplits && (
                      <>
                        <div className="w-full md:w-[20rem] shrink-0">
                          <PeakValuesPanel
                            records={chartTraining.records}
                            isBike={isBike}
                            isSwim={isSwim}
                            unitSystem={unitSystem}
                            formatPaceFromSpeedMps={formatPaceFromSpeedMps}
                            formatPaceMMSS={formatPaceMMSS}
                            paceSecondsFromSpeedMps={paceSecondsFromSpeedMps}
                            paceUnitShort={paceUnitShort}
                          />
                        </div>
                        <div className="w-full md:w-[20rem] shrink-0">
                          {zonesProfile && (
                            <TimeInZonesBar
                              records={chartTraining.records}
                              sport={merged?.sport}
                              authUser={zonesProfile}
                              athleteId={zonesAthleteId}
                              className="min-w-0"
                            />
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* ── Lap chart — sticky on desktop so the bars stay visible
                  while the user scrolls through the laps table below. Mobile
                  keeps natural flow (sticky steals too much height). ── */}
              {laps.length > 1 && (
                <div className="border-b border-gray-50 md:sticky md:top-0 md:z-10 bg-white">
                  <LapChart
                    sport={sport} isStravaActivity={isStravaActivity}
                    laps={laps} color={color} isBike={isBike} isRun={isRun} isSwim={isSwim} unitSystem={unitSystem}
                    selectedLap={selectedLap}
                    chartScrollRef={lapChartScrollRef}
                    records={chartTraining?.records}
                    onSelectLap={(i) => {
                      setSelectedLap(i);
                      lapRowRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    // Horizontal chart scroll only highlights — does NOT pull the
                    // laps table. Auto-scrolling the table while the user is
                    // scrolling it themselves caused the jittery "fights me back"
                    // behaviour.
                    onScrollCenter={(i) => setSelectedLap(i)}
                  />
                </div>
              )}

              {/* ── Laps table — full width ── */}
              {laps.length > 0 && (
                <div className="px-5 py-3">
                  {(() => {
                    const hasLactate = laps.some(l => (l.lactate ?? l.lactateValue) != null);
                    const showLactate = hasLactate || !!onAddLactate;
                    const showPace = isBike || isRun || isSwim;
                    const hasCadence = laps.some(l => Number(l.average_cadence || l.avgCadence || l.avg_cadence || 0) > 0);
                    const hasSpeed = isBike && laps.some(l => {
                      if (Number(l.average_speed || l.avgSpeed || l.avg_speed || 0) > 0) return true;
                      return Number(l.distance || l.totalDistance || 0) > 0 && lapMovingSecs(l) > 0;
                    });
                    const cols = ['1.5rem', '1fr', '1fr', ...(showPace ? ['1fr'] : []), '1fr', ...(hasSpeed ? ['1fr'] : []), ...(hasCadence ? ['1fr'] : []), ...(showLactate ? ['1fr'] : [])].join(' ');
                    const paceHeader = isBike ? t('cols.pwr') : paceUnitShort(unitSystem, isSwim ? 'swim' : 'run');
                    const speedHeader = unitSystem === 'imperial' ? 'mph' : 'km/h';
                    return (
                      <div className="rounded-xl overflow-hidden border border-gray-100">
                        <div className="grid text-[9px] font-bold text-gray-400 uppercase tracking-wide bg-gray-50 px-3 py-1.5 border-b border-gray-100"
                          style={{ gridTemplateColumns: cols }}>
                          <span>#</span>
                          <span className="text-right">{t('cols.dist')}</span>
                          <span className="text-right">{t('common:metrics.time')}</span>
                          {showPace && <span className="text-right">{paceHeader}</span>}
                          <span className="text-right">{t('common:metrics.hr')}</span>
                          {hasSpeed && <span className="text-right">{speedHeader}</span>}
                          {hasCadence && <span className="text-right">{isSwim ? 'SPM' : cadenceDisplayUnit(sport)}</span>}
                          {showLactate && <span className="text-right">{t('cols.la')}</span>}
                        </div>
                        <div className="divide-y divide-gray-50">
                          {laps.map((lap, i) => {
                            // Mirror the mobile block: accept both Strava
                            // (snake_case) and FIT (camelCase, e.g. totalDistance,
                            // avgHeartRate) field names so FIT uploads don't
                            // render every column blank.
                            const lapDur   = lapMovingSecs(lap);
                            const lapDist  = Number(lap.distance || lap.totalDistance || 0);
                            const lapSpeed = lap.average_speed || lap.avgSpeed || lap.avg_speed || null;
                            const lapPower = Number(lap.average_watts || lap.avgPower || 0);
                            const lapHr    = Number(lap.average_heartrate || lap.avgHeartRate || lap.averageHeartRate || lap.avgHR || 0);
                            const lapCadRaw = Number(lap.average_cadence || lap.avgCadence || lap.avg_cadence || 0);
                            const lapCad = lapCadRaw > 0
                              ? (isStravaActivity ? (stravaHalfCadenceToSpm(lapCadRaw, sport) ?? Math.round(lapCadRaw)) : Math.round(lapCadRaw))
                              : 0;
                            const lapLa    = lap.lactate ?? lap.lactateValue;
                            const lapNum   = lap.lapNumber ?? (i + 1);
                            // Detect lap type for color-coding (intensity-based)
                            const lapType  = classifyLaps(laps, /run/i.test(sport) ? 'run' : /swim/i.test(sport) ? 'swim' : 'bike')[i];
                            const isRestLap = lapType === 'recovery' || lapType === 'rest';

                            let lapPaceStr = '—';
                            let paceIsNormal = true;
                            if (isSwim) {
                              const spd = lapSpeed || (lapDist > 0 && lapDur > 0 ? lapDist / lapDur : 0);
                              if (spd > 0) lapPaceStr = formatPaceFromSpeedMps(spd, unitSystem, 'swim');
                            } else if (isRun) {
                              if (lapDist > 0 && lapDur > 0) {
                                lapPaceStr = formatPaceFromDistanceAndDuration(lapDist, lapDur, unitSystem, 'run');
                                const secPerKm = lapDur / (lapDist / 1000);
                                if (isRestLap && secPerKm > 480) paceIsNormal = false;
                              }
                            } else if (isBike) {
                              lapPaceStr = lapPower > 0 ? `${Math.round(lapPower)}W` : '—';
                            }

                            const isSelected = selectedLap === i;
                            const typeDot  = COMPARE_STEP_COLORS[lapType] || 'var(--lc-text-400)';
                            const typeRowBg = isSelected ? 'var(--lc-blue-tint)'
                              : lapType === 'warmup'   ? 'var(--lc-amber-tint)'
                              : lapType === 'cooldown' ? 'var(--lc-sky-tint)'
                              : lapType === 'recovery' || lapType === 'rest' ? 'var(--lc-fill-50)'
                              : undefined;
                            const paceColor = isSelected ? '#2563EB'
                              : !paceIsNormal ? 'var(--lc-text-400)'
                              : isRestLap ? 'var(--lc-text-400)'
                              : lapType === 'warmup' ? '#d97706'
                              : lapType === 'cooldown' ? '#0284c7'
                              : '#2563EB';
                            return (
                              <div
                                key={i}
                                ref={el => lapRowRefs.current[i] = el}
                                onClick={() => setSelectedLap(isSelected ? null : i)}
                                className="grid items-center px-3 py-2.5 text-[11px] cursor-pointer transition-colors"
                                style={{
                                  gridTemplateColumns: cols,
                                  backgroundColor: typeRowBg,
                                  borderLeft: `3px solid ${isSelected ? '#2563EB' : typeDot}`,
                                }}
                              >
                                <span className="font-bold" style={{ color: isSelected ? '#2563EB' : typeDot }}>{lapNum}</span>
                                <span className="text-gray-500 text-right tabular-nums">{lapDist > 0 ? formatDistance(lapDist, unitSystem).formatted : '—'}</span>
                                <span className="font-semibold text-gray-700 text-right tabular-nums">{fmtLapDur(lapDur)}</span>
                                {showPace && <span className="text-right tabular-nums font-semibold" style={{ color: paceColor }}>{lapPaceStr}</span>}
                                <span className="text-gray-500 text-right tabular-nums">{lapHr > 0 ? Math.round(lapHr) : '—'}</span>
                                {hasSpeed && (() => {
                                  const spd = Number(lapSpeed) || (lapDist > 0 && lapDur > 0 ? lapDist / lapDur : 0);
                                  return <span className="text-gray-500 text-right tabular-nums">{spd > 0 ? formatSpeed(spd, unitSystem).value.toFixed(1) : '—'}</span>;
                                })()}
                                {hasCadence && <span className="text-gray-500 text-right tabular-nums">{lapCad > 0 ? Math.round(lapCad) : '—'}</span>}
                                {showLactate && (
                                  lapLa != null ? (
                                    <span className="text-right font-semibold tabular-nums" style={{ color: '#7c3aed' }}>{Number(lapLa).toFixed(1)}</span>
                                  ) : onAddLactate ? (
                                    <div className="flex justify-end">
                                      <button onClick={e => { e.stopPropagation(); onAddLactate(merged, i); onClose(); }}
                                        className="flex items-center justify-center w-5 h-5 rounded-full hover:opacity-80 transition-opacity"
                                        style={{ backgroundColor: 'var(--lc-violet-tint)', color: '#7c3aed' }}
                                        title={t('laps.addLactateForLap', { n: lapNum })}>
                                        <span className="text-xs font-bold leading-none">+</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-right tabular-nums text-gray-400">—</span>
                                  )
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* ── Against the lactate test (desktop) ──
                  The modal renders twice: a mobile layout of tabbed views and this
                  desktop one. Mounting a section in only one of them makes it
                  invisible to half the users and, worse, invisible in a way that
                  looks like it was never built. */}
              {chartTraining?.records?.length > 60 && (
                <div className="px-5 py-4 border-t border-gray-100">
                  <SessionVsTestPanel
                    records={chartTraining.records}
                    laps={laps}
                    sport={merged?.sport || sport}
                    athleteId={athleteId}
                    activityKey={activityWeatherKey}
                    activityDate={merged?.start_date || merged?.startDate || merged?.date}
                    sessionTitle={merged?.titleManual || merged?.name || merged?.title || ''}
                    plannedTarget={plannedWorkout?.category || plannedWorkout?.title || null}
                  />
                </div>
              )}
            </div>

            {/* Full width — a comparison of two sessions is a wide table. */}
            <div className="min-w-0 xl:col-span-2">
              {/* ── Compare with past sessions (desktop collapsible) ── */}
              {showCompare && (
                <div className="px-5 py-3 border-t border-gray-100">
                  <button
                    onClick={() => setShowCompareDesktop(v => !v)}
                    className="flex items-center gap-2 text-xs font-bold text-gray-500 uppercase tracking-wide w-full text-left mb-3"
                  >
                    <span>{t('activity.compareWithPast')}</span>
                    <ChevronDownIcon className={`w-4 h-4 transition-transform ${showCompareDesktop ? 'rotate-180' : ''}`} />
                  </button>
                  {showCompareDesktop && <CompareContent merged={merged} athleteId={athleteId} onOpen={act => setNestedActivity(act)} />}
                </div>
              )}
            </div>
          </div>

        </div>{/* end scrollable body */}
      </div>
    </div>,
    document.getElementById('app-modal-root') || document.body
  );

  // ── Nested modal for opening a compared activity ──
  // We render an ActivityFullModal on top when user clicks "Otevřít" in Compare
  // tab, normalising the compare-result shape to the expected activity shape.
  return <>
    {desktopPortal}
    {templateDialog}
    {showZonesNudge && zoneSport && (
      <ZonesNudgeSheet
        sport={zoneSport}
        user={authUser}
        onClose={() => setShowZonesNudge(false)}
      />
    )}
    <ActivityShareSheet
      open={shareOpen}
      onClose={() => setShareOpen(false)}
      activity={merged}
      gpsPoints={gpsData}
      laps={laps}
      records={chartTraining?.records}
      accent={color}
    />
    {nestedActivity && (
      <ActivityFullModal
        activity={comparedSessionStub(nestedActivity, merged)}
        athleteId={athleteId}
        onClose={() => setNestedActivity(null)}
      />
    )}
  </>;
}

// ─── Activity Detail Popup ────────────────────────────────────────────────────
function ActivityDetailPopup({ activity, anchorRect, onClose, onSelectActivity, onAddLactate, plannedWorkout = null, onEditPlanned = null, onOpenFull = null }) {
  const { t } = useTranslation('calendar');
  const { user: authUser } = useAuth() || {};
  const unitSystem = userUnitSystem(authUser);
  const popupRef = useRef(null);
  const a = activity;
  const isMobilePopup = window.innerWidth < 768;

  // Escape key + click outside
  useEffect(() => {
    const handleKeyDown = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (popupRef.current && !popupRef.current.contains(e.target)) onClose();
    };
    // Delay so the click that opened the popup doesn't immediately close it
    const timer = setTimeout(() => document.addEventListener('mousedown', handleClickOutside), 50);
    return () => { clearTimeout(timer); document.removeEventListener('mousedown', handleClickOutside); };
  }, [onClose]);

  // Duration first — plannedDur heal needs completed seconds. Whole session,
  // like the card underneath it and the week total beside it.
  const dur = completedSecs(a);

  // Planned vs completed — computed early so POPUP_W/H can depend on hasPlanned
  const plannedDur = plannedWorkout ? plannedWorkoutDurationSecs(plannedWorkout, dur) : 0;
  const plannedDist = plannedWorkout
    ? (() => { const n = Number(plannedWorkout.plannedDistance || 0); return n > 0 && n < 100 ? n * 1000 : n; })()
    : 0;
  const plannedTss  = plannedWorkout ? (Number(plannedWorkout.targetTss || 0)) : 0;
  const hasPlanned = !!plannedWorkout && (plannedDur > 0 || plannedTss > 0);

  // Desktop positioning: right of element if space, else left; always inside viewport
  const POPUP_W = hasPlanned ? 320 : 288;
  const POPUP_H = hasPlanned ? 460 : 380;
  const MARGIN = 8;
  const vpW = window.innerWidth;
  const vpH = window.innerHeight;

  let left, top;
  if (!isMobilePopup) {
    if (anchorRect) {
      if (anchorRect.right + POPUP_W + MARGIN <= vpW) {
        left = anchorRect.right + MARGIN;
      } else {
        left = anchorRect.left - POPUP_W - MARGIN;
      }
      left = Math.max(MARGIN, Math.min(left, vpW - POPUP_W - MARGIN));
      top = anchorRect.top;
      top = Math.max(MARGIN, Math.min(top, vpH - POPUP_H - MARGIN));
    } else {
      left = vpW / 2 - POPUP_W / 2;
      top = vpH / 2 - POPUP_H / 2;
    }
  }

  // Data extraction
  const { getCategory } = useCategories();
  const title = a.title || a.name || a.originalFileName || t('activityFallback');
  const color = activityAccentColor(a, getCategory);
  const sport = String(a.sport || '').toLowerCase();
  const isRun = sport.includes('run') || sport.includes('walk') || sport.includes('hike');
  const isSwim = sport.includes('swim');
  const isBike = sport.includes('ride') || sport.includes('cycl') || sport.includes('bike');

  const fmtDur = (s) => s > 0
    ? `${Math.floor(s/3600)}:${String(Math.floor((s%3600)/60)).padStart(2,'0')}:${String(Math.floor(s%60)).padStart(2,'0')}`
    : '-';
  const durStr = fmtDur(dur);

  const dist = Number(a.distance || a.totalDistance || 0);
  const distStr = dist > 0 ? formatDistance(dist, unitSystem).formatted : '-';

  const tss  = Number(a.tss || a.trainingLoad || 0);
  const hrTss = Number(a.hrTSS || a.hrTss || 0);
  const power = Number(a.avgPower || a.averagePower || a.average_watts || 0);
  const np    = Number(a.normalizedPower || a.weightedAveragePower || a.weighted_average_watts || 0);
  const hr    = Number(a.averageHeartRate || a.average_heartrate || a.avgHR || 0);
  const elevation = Number(a.totalElevationGain || a.elevationGain || a.total_elevation_gain || 0);
  const cadence   = Number(a.averageCadence || a.average_cadence || a.avgCadence || 0);

  // Average pace for run/swim
  const avgSpeed = Number(a.avgSpeed || a.average_speed || 0); // m/s
  // Distance ÷ duration first, so an edited distance moves the pace with it.
  const paceStr = resolveAvgPace({
    sport: isRun ? 'run' : (isSwim ? 'swim' : null),
    avgSpeed, distance: dist, durationSec: dur, unitSystem,
  });

  const actDate = a.date || a.timestamp || a.startDate || a.start_time;
  const dateStr = actDate
    ? new Date(actDate).toLocaleDateString(getLocale('en-GB'), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    : '';

  const notes = a.description || a.notes || '';
  const isStrava = a.type === 'strava' || !!a.stravaId || !!a.strava_id;

  // Build stats — only include rows with actual data
  const stats = [
    { label: t('common:metrics.duration'),  value: durStr },
    { label: t('common:metrics.distance'),  value: distStr },
    ...(tss > 0  ? [{ label: 'TSS',      value: Math.round(tss) }] : []),
    ...(hrTss > 0 && hrTss !== tss ? [{ label: 'hrTSS', value: Math.round(hrTss) }] : []),
    ...(paceStr  ? [{ label: t('stats.avgPace'), value: paceStr }]  : []),
    ...(isBike && power > 0 ? [{ label: t('stats.avgPower'), value: `${Math.round(power)} W` }] : []),
    ...(isBike && np > 0 ? [{ label: 'NP', value: `${Math.round(np)} W` }] : []),
    ...(hr > 0   ? [{ label: t('stats.avgHr'),   value: `${Math.round(hr)} bpm` }] : []),
    ...(elevation > 0 ? [{ label: t('common:metrics.elevation'), value: formatElevation(elevation, unitSystem).formatted }] : []),
    ...(cadence > 0   ? [{ label: isSwim ? t('stats.strokesMin') : t('common:metrics.cadence'), value: `${Math.round(cadence)}` }] : []),
  ];

  const fmtDurShort = (s) => {
    if (!s) return '—';
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60);
    return h > 0 ? `${h}:${String(m).padStart(2,'0')}` : `${m}m`;
  };

  const complianceRow = hasPlanned && plannedDur < 24 * 3600 && dur > 0 ? getCompliance(plannedDur, dur) : null;
  const plannedDistFmt = plannedDist > 0 ? distDisplayParts(plannedDist, unitSystem) : { val: null, unit: '' };
  const completedDistFmt = dist > 0 ? distDisplayParts(dist, unitSystem) : { val: null, unit: '' };
  const compRows = hasPlanned ? [
    { label: t('common:metrics.duration'), planned: fmtDurShort(plannedDur), completed: fmtDurShort(dur), unit: 'h:mm' },
    ...(plannedDist > 0 || dist > 0 ? [{ label: t('common:metrics.distance'), planned: plannedDistFmt.val || '—', completed: completedDistFmt.val || '—', unit: completedDistFmt.unit || plannedDistFmt.unit || '' }] : []),
    ...(plannedTss > 0 || tss > 0 ? [{ label: 'TSS', planned: plannedTss > 0 ? plannedTss : '—', completed: tss > 0 ? Math.round(tss) : '—', unit: '' }] : []),
  ] : [];

  // Shared inner content
  const innerContent = (
    <>
      {/* Colored top accent bar */}
      <div className="h-1.5 w-full flex-shrink-0" style={{ backgroundColor: color }} />

      {/* Header */}
      <div className="px-4 pt-3 pb-2 flex items-start gap-2">
        <SportIcon sport={a.sport} className="w-7 h-7 flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-bold text-gray-900 truncate">{title}</div>
          {dateStr && <div className="text-[10px] text-gray-400 mt-0.5">{dateStr}</div>}
        </div>
        <button
          onClick={onClose}
          className="flex-shrink-0 p-1 rounded-lg hover:bg-gray-100 active:bg-gray-200 text-gray-400 hover:text-gray-600 transition-colors touch-manipulation"
          style={{ WebkitTapHighlightColor: 'transparent' }}
        >
          <XMarkIcon className="w-5 h-5" />
        </button>
      </div>

      {/* Planned vs Completed comparison — shown when a planned workout matches */}
      {hasPlanned && (
        <div className="mx-4 mb-3 rounded-xl overflow-hidden border border-gray-100">
          {/* Header row */}
          <div className="grid grid-cols-[1fr_auto_auto] bg-gray-50 px-3 py-1.5 border-b border-gray-100">
            <div />
            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide w-14 text-right">{t('common:status.planned')}</div>
            <div className="text-[9px] font-bold uppercase tracking-wide w-14 text-right" style={{ color }}>{t('common:actions.done')}</div>
          </div>
          {compRows.map(({ label, planned, completed, unit }) => (
            <div key={label} className="grid grid-cols-[1fr_auto_auto] px-3 py-2 border-b border-gray-50 last:border-0">
              <div className="text-[10px] font-medium text-gray-500">{label}</div>
              <div className="text-[10px] font-semibold text-gray-400 w-14 text-right tabular-nums">{planned}{unit && planned !== '—' ? <span className="text-gray-300 ml-0.5">{unit}</span> : ''}</div>
              <div className="text-[10px] font-bold w-14 text-right tabular-nums" style={{ color: complianceRow?.color || color }}>{completed}{unit && completed !== '—' ? <span className="font-normal ml-0.5" style={{ color: 'var(--lc-line-300)' }}>{unit}</span> : ''}</div>
            </div>
          ))}
          {/* Compliance summary row */}
          {complianceRow && (
            <div className="flex items-center gap-2 px-3 py-2 bg-gray-50">
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: complianceRow.color }} />
              <span className="text-[10px] font-bold" style={{ color: complianceRow.color }}>{t(complianceRow.labelKey)}</span>
              {plannedWorkout?.title && <span className="text-[9px] text-gray-400 truncate flex-1 text-right">{plannedWorkout.title}</span>}
            </div>
          )}
        </div>
      )}

      {/* Stats grid */}
      <div className={`px-4 pb-3 grid grid-cols-2 gap-x-3 gap-y-2.5 ${hasPlanned ? 'pt-1' : ''}`}>
        {stats.filter(s => hasPlanned ? ![t('common:metrics.duration'), t('common:metrics.distance'), 'TSS'].includes(s.label) : true).map(({ label, value }) => (
          <div key={label}>
            <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wide">{label}</div>
            <div className="text-xs font-bold text-gray-800">{value}</div>
          </div>
        ))}
      </div>

      {/* Notes */}
      {notes && (
        <div className="mx-4 mb-3 p-2.5 bg-gray-50 rounded-xl">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.notes')}</div>
          <p className="text-xs text-gray-600 line-clamp-3">{notes}</p>
        </div>
      )}

      {/* Footer buttons */}
      <div className="px-4 pb-4 flex flex-col gap-2">
        <button
          onClick={() => { onClose(); if (onOpenFull) onOpenFull(); else if (onSelectActivity) onSelectActivity(a); }}
          className="w-full py-2.5 rounded-xl text-sm font-semibold text-white transition-colors touch-manipulation"
          style={{ backgroundColor: color, WebkitTapHighlightColor: 'transparent' }}
        >
          {t('popup.openActivity')}
        </button>
        {hasPlanned && onEditPlanned && (
          <button
            onClick={() => { onEditPlanned(plannedWorkout); onClose(); }}
            className="w-full py-2.5 rounded-xl text-sm font-semibold border transition-colors touch-manipulation flex items-center justify-center gap-1.5"
            style={{ borderColor: color + '60', color, backgroundColor: color + '08', WebkitTapHighlightColor: 'transparent' }}
          >
            <PencilIcon className="w-3.5 h-3.5" /> {t('popup.editPlanned')}
          </button>
        )}
        {isStrava && onAddLactate && (
          <button
            onClick={() => { onAddLactate(a); onClose(); }}
            className="w-full py-2.5 rounded-xl text-sm font-semibold border-2 transition-colors touch-manipulation"
            style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: 'var(--lc-violet-tint)', WebkitTapHighlightColor: 'transparent' }}
          >
            {t('popup.addLactateTest')}
          </button>
        )}
      </div>
    </>
  );

  if (isMobilePopup) {
    // Mobile: bottom sheet with backdrop
    return ReactDOM.createPortal(
      <div className="fixed inset-0 z-[10000] flex flex-col justify-end">
        {/* Backdrop */}
        <div
          className="absolute inset-0 bg-black/40"
          onClick={onClose}
        />
        {/* Bottom sheet */}
        <div
          ref={popupRef}
          className="relative bg-white rounded-t-2xl shadow-2xl overflow-y-auto"
          style={{ maxHeight: '85vh' }}
        >
          {/* Drag handle */}
          <div className="flex justify-center pt-3 pb-1">
            <div className="w-10 h-1 rounded-full bg-gray-300" />
          </div>
          {innerContent}
          {/* Safe area bottom padding */}
          <div className="h-safe-area-inset-bottom" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} />
        </div>
      </div>,
      document.body
    );
  }

  // Desktop: floating popup
  return ReactDOM.createPortal(
    <div
      ref={popupRef}
      className="fixed z-[10000] w-72 max-w-xs bg-white rounded-2xl shadow-2xl overflow-hidden"
      style={{ left, top, maxHeight: '90vh', overflowY: 'auto' }}
    >
      {innerContent}
    </div>,
    document.body
  );
}

// ─── Add Completed Workout Sheet ──────────────────────────────────────────────
const SPORT_OPTIONS_COMPLETED = [
  { key: 'bike',     labelKey: 'common:sports.bike', label: 'Cycling',   icon: '/icon/bike.svg',   color: 'var(--lc-brand-ink-2)' },
  { key: 'run',      labelKey: 'common:sports.run', label: 'Running',   icon: '/icon/run.svg',    color: '#f97316' },
  { key: 'swim',     labelKey: 'common:sports.swim', label: 'Swimming',  icon: '/icon/swim.svg',   color: '#599FD0' },
  { key: 'strength', labelKey: 'common:sports.strength', label: 'Strength',  icon: null,               color: 'var(--lc-text-400)' },
  { key: 'other',    labelKey: 'common:sports.other', label: 'Other',     icon: null,               color: 'var(--lc-text-400)' },
];

function AddCompletedSheet({ date, onClose, onSaved, athleteId, onPlanWorkout, initialStep = null, onAddDayTheme = null, onAddPeriod = null, user = null }) {
  const { t } = useTranslation('calendar');
  const sheetUnitSystem = userUnitSystem(user);
  // step: 'menu' (when plan option available) | 'pick' | 'manual' | 'fit' | 'race'
  const [step, setStep]     = useState(initialStep || (onPlanWorkout ? 'menu' : 'pick'));
  const [saving, setSaving] = useState(false);
  const [fitError, setFitError] = useState(null);
  const fitInputRef = useRef(null);

  // ── Manual form state ─────────────────────────────────────────────────────
  const dateStr = date ? [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-') : '';

  const [form, setForm] = useState({
    sport: 'bike',
    title: '',
    date: dateStr,
    duration: '',   // hh:mm or mm:ss
    distanceKm: '',
    elevationM: '',
    tss: '',
    avgHr: '',
    notes: '',
  });

  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  // ── Race / goal event form (from the day "+" → Plan a race, or header + Race)
  const [raceForm, setRaceForm] = useState({ name: '', date: dateStr || '', sport: 'run', priority: 'A', targetCTL: '' });
  const handleRaceSubmit = async () => {
    if (!raceForm.name || !raceForm.date) return;
    setSaving(true);
    try {
      const { createRaceEvent } = await import('../../services/api.js');
      await createRaceEvent({
        name: raceForm.name.trim(),
        date: raceForm.date,
        sport: raceForm.sport,
        priority: raceForm.priority,
        targetCTL: raceForm.targetCTL ? Number(raceForm.targetCTL) : null,
      }, athleteId || undefined);
      onSaved?.();
      onClose();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  // Parse "h:mm:ss", "mm:ss", or plain minutes → seconds
  const parseDuration = (s) => {
    const parts = String(s).trim().split(':').map(Number);
    if (parts.length === 3) return parts[0]*3600 + parts[1]*60 + parts[2];
    if (parts.length === 2) return parts[0]*60  + parts[1];
    return (Number(s) || 0) * 60; // bare number = minutes
  };

  const handleManualSubmit = async () => {
    if (!form.date || !form.sport) return;
    setSaving(true);
    try {
      const { addTraining } = await import('../../services/api.js');
      const durSec = parseDuration(form.duration);
      const dist = parseDistanceInputToMetres(form.distanceKm, sheetUnitSystem, { isSwim: String(form.sport).includes('swim') }) || 0;
      const payload = {
        date: form.date,
        sport: form.sport,
        title: form.title || (SPORT_OPTIONS_COMPLETED.some(s => s.key === form.sport) ? t(SPORT_OPTIONS_COMPLETED.find(s => s.key === form.sport).labelKey) : form.sport),
        duration: durSec || undefined,
        elapsed_time: durSec || undefined,
        distance: dist || undefined,
        elevationGain: Number(form.elevationM) || undefined,
        tss: Number(form.tss) || undefined,
        averageHeartRate: Number(form.avgHr) || undefined,
        description: form.notes || undefined,
        athleteId: athleteId || undefined,
        source: 'manual',
      };
      await addTraining(payload);
      onSaved?.();
      onClose();
    } catch (e) {
      console.error('Manual workout save error:', e);
      setSaving(false);
    }
  };

  const handleFitChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFitError(null);
    setSaving(true);
    try {
      const { uploadFitFile } = await import('../../services/api.js');
      await uploadFitFile(file);
      onSaved?.();
      onClose();
    } catch (err) {
      setFitError(err?.response?.data?.message || err?.message || t('addSheet.uploadFailed'));
      setSaving(false);
    }
  };

  const sportOpt = SPORT_OPTIONS_COMPLETED.find(s => s.key === form.sport) || SPORT_OPTIONS_COMPLETED[0];

  return ReactDOM.createPortal(
    <AnimatePresence>
      <motion.div
        key="add-completed-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[300] flex items-end justify-center"
        style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 30, stiffness: 300 }}
          className="w-full max-w-lg bg-white rounded-t-2xl overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Handle */}
          <div className="flex justify-center pt-2 pb-1">
            <div className="w-10 h-1 bg-gray-200 rounded-full" />
          </div>

          {/* ── Step: menu (plan vs log) ── */}
          {step === 'menu' && (
            <div className="px-5 pb-8 pt-2">
              <p className="text-xs text-gray-400 mb-5 text-center">{date?.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => { onClose(); setTimeout(() => onPlanWorkout(date), 50); }}
                  className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                >
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-800">{t('addSheet.plan.title')}</div>
                    <div className="text-[11px] text-gray-400">{t('addSheet.plan.sub')}</div>
                  </div>
                </button>
                <button
                  onClick={() => setStep('pick')}
                  className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                >
                  <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
                    <CheckCircleIcon className="w-5 h-5 text-green-500" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-800">{t('addSheet.log.title')}</div>
                    <div className="text-[11px] text-gray-400">{t('addSheet.log.sub')}</div>
                  </div>
                </button>
                <button
                  onClick={() => setStep('race')}
                  className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                >
                  <div className="w-10 h-10 rounded-xl bg-red-100 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 21V5a2 2 0 012-2h11l-2 4 2 4H5" /></svg>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-800">{t('addSheet.race.title')}</div>
                    <div className="text-[11px] text-gray-400">{t('addSheet.race.sub')}</div>
                  </div>
                </button>
                {onAddDayTheme && (
                  <button
                    onClick={() => { onClose(); setTimeout(() => onAddDayTheme(dateStr), 50); }}
                    className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                  >
                    <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center flex-shrink-0 text-lg">🎯</div>
                    <div>
                      <div className="text-sm font-semibold text-gray-800">{t('addSheet.theme.title')}</div>
                      <div className="text-[11px] text-gray-400">{t('addSheet.theme.sub')}</div>
                    </div>
                  </button>
                )}
                {onAddPeriod && (
                  <button
                    onClick={() => { onClose(); setTimeout(() => onAddPeriod(dateStr), 50); }}
                    className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                  >
                    <div className="w-10 h-10 rounded-xl bg-sky-100 flex items-center justify-center flex-shrink-0 text-lg">🏝️</div>
                    <div>
                      <div className="text-sm font-semibold text-gray-800">{t('addSheet.period.title')}</div>
                      <div className="text-[11px] text-gray-400">{t('addSheet.period.sub')}</div>
                    </div>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── Step: race ── */}
          {step === 'race' && (
            <div className="px-5 pb-8 pt-2">
              <div className="flex items-center justify-between mb-1">
                <button onClick={() => setStep('menu')} className="text-xs text-gray-400 flex items-center gap-1">
                  <ChevronLeftIcon className="w-3.5 h-3.5" />{t('common:actions.back')}
                </button>
                <h2 className="text-base font-bold text-gray-800">{t('addSheet.race.title')}</h2>
                <div className="w-10" />
              </div>
              <p className="text-xs text-gray-400 mb-4">{date?.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <div className="flex flex-col gap-3">
                <input
                  autoFocus placeholder={t('race.edit.namePlaceholder')} value={raceForm.name}
                  onChange={e => setRaceForm(f => ({ ...f, name: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 outline-none focus:border-primary/40"
                />
                <input
                  type="date" value={raceForm.date}
                  onChange={e => setRaceForm(f => ({ ...f, date: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 outline-none focus:border-primary/40"
                />
                <div className="flex gap-3">
                  <select value={raceForm.sport} onChange={e => setRaceForm(f => ({ ...f, sport: e.target.value }))}
                    className="flex-1 text-sm px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 outline-none">
                    {['run', 'bike', 'swim', 'triathlon', 'hyrox', 'other'].map(s => <option key={s} value={s}>{t(`race.sports.${s}`)}</option>)}
                  </select>
                  <select value={raceForm.priority} onChange={e => setRaceForm(f => ({ ...f, priority: e.target.value }))}
                    className="flex-1 text-sm px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 outline-none">
                    <option value="A">{t('addSheet.race.priorityA')}</option>
                    <option value="B">{t('race.edit.priorityB')}</option>
                    <option value="C">{t('race.edit.priorityC')}</option>
                  </select>
                </div>
                <input
                  type="number" placeholder={t('addSheet.race.targetCtl')} value={raceForm.targetCTL}
                  onChange={e => setRaceForm(f => ({ ...f, targetCTL: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 outline-none focus:border-primary/40"
                />
                <button
                  onClick={handleRaceSubmit}
                  disabled={saving || !raceForm.name}
                  className="w-full py-3 rounded-xl bg-primary text-white text-sm font-semibold disabled:opacity-50"
                >
                  {saving ? t('common:actions.saving') : t('addSheet.race.add')}
                </button>
              </div>
            </div>
          )}

          {/* ── Step: pick type ── */}
          {step === 'pick' && (
            <div className="px-5 pb-8 pt-2">
              <div className="flex items-center justify-between mb-1">
                {onPlanWorkout ? (
                  <button onClick={() => setStep('menu')} className="text-xs text-gray-400 flex items-center gap-1">
                    <ChevronLeftIcon className="w-3.5 h-3.5" />{t('common:actions.back')}
                  </button>
                ) : <div />}
                <h2 className="text-base font-bold text-gray-800">{t('addSheet.log.title')}</h2>
                <div className="w-10" />
              </div>
              <p className="text-xs text-gray-400 mb-5">{date?.toLocaleDateString(getLocale('en-GB'), { weekday: 'short', day: 'numeric', month: 'short' })}</p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => { setStep('fit'); setTimeout(() => fitInputRef.current?.click(), 50); }}
                  className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                >
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1M12 12V4m0 8l-3-3m3 3l3-3" /></svg>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-800">{t('addSheet.fit.title')}</div>
                    <div className="text-[11px] text-gray-400">{t('addSheet.fit.sub')}</div>
                  </div>
                </button>

                <button
                  onClick={() => setStep('manual')}
                  className="flex items-center gap-4 px-4 py-4 rounded-xl border border-gray-200 bg-gray-50 active:bg-gray-100 touch-manipulation text-left"
                >
                  <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-orange-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-6-6l6 6M13 3l4 4-9 9H4v-4l9-9z" /></svg>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-800">{t('addSheet.manual.title')}</div>
                    <div className="text-[11px] text-gray-400">{t('addSheet.manual.sub')}</div>
                  </div>
                </button>
              </div>

              {/* Hidden FIT input */}
              <input
                ref={fitInputRef}
                type="file"
                accept=".fit,.FIT"
                className="hidden"
                onChange={handleFitChange}
              />
              {fitError && <p className="mt-3 text-xs text-red-500">{fitError}</p>}
              {saving && <p className="mt-3 text-xs text-primary text-center">{t('addSheet.uploading')}</p>}
            </div>
          )}

          {/* ── Step: FIT upload (file picker launched; just show spinner if saving) ── */}
          {step === 'fit' && (
            <div className="px-5 pb-8 pt-2 text-center">
              <h2 className="text-base font-bold text-gray-800 mb-2">{t('addSheet.fit.title')}</h2>
              <input
                ref={fitInputRef}
                type="file"
                accept=".fit,.FIT"
                className="hidden"
                onChange={handleFitChange}
              />
              {saving ? (
                <p className="text-sm text-primary py-6">{t('addSheet.uploading')}</p>
              ) : (
                <>
                  {fitError && <p className="text-xs text-red-500 mb-3">{fitError}</p>}
                  <button
                    onClick={() => fitInputRef.current?.click()}
                    className="w-full py-3 rounded-xl bg-primary text-white text-sm font-semibold mb-2"
                  >{t('addSheet.fit.choose')}</button>
                  <button onClick={() => setStep('pick')} className="text-xs text-gray-400">{t('backArrow')}</button>
                </>
              )}
            </div>
          )}

          {/* ── Step: manual form ── */}
          {step === 'manual' && (
            <div className="px-4 pb-6 pt-2 max-h-[80vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-3">
                <button onClick={() => setStep('pick')} className="text-xs text-gray-400 flex items-center gap-1">
                  <ChevronLeftIcon className="w-3.5 h-3.5" />{t('common:actions.back')}
                </button>
                <h2 className="text-sm font-bold text-gray-800">{t('addSheet.manual.heading')}</h2>
                <div className="w-10" />
              </div>

              {/* Sport picker */}
              <div className="flex gap-2 mb-4 flex-wrap">
                {SPORT_OPTIONS_COMPLETED.map(s => (
                  <button
                    key={s.key}
                    onClick={() => set('sport', s.key)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all touch-manipulation ${form.sport === s.key ? 'text-white border-transparent' : 'bg-gray-50 text-gray-500 border-gray-200'}`}
                    style={form.sport === s.key ? { backgroundColor: s.color, borderColor: s.color } : {}}
                  >
                    {s.icon
                      ? <img src={s.icon} alt={s.key} className="w-3.5 h-3.5" style={form.sport === s.key ? { filter: 'brightness(10)' } : { opacity: 0.6 }} />
                      : <BoltIcon className="w-3.5 h-3.5" />
                    }
                    {t(s.labelKey)}
                  </button>
                ))}
              </div>

              {/* Title */}
              <div className="mb-3">
                <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('addSheet.manual.titleLabel')}</label>
                <input
                  type="text"
                  value={form.title}
                  onChange={e => set('title', e.target.value)}
                  placeholder={t('addSheet.manual.titlePlaceholder', { sport: t(sportOpt.labelKey) })}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                />
              </div>

              {/* Date */}
              <div className="mb-3">
                <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('common:time.date')}</label>
                <input
                  type="date"
                  value={form.date}
                  onChange={e => set('date', e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                />
              </div>

              {/* Duration + Distance row */}
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('common:metrics.duration')}</label>
                  <input
                    type="text"
                    value={form.duration}
                    onChange={e => set('duration', e.target.value)}
                    placeholder={t('addSheet.manual.durationPlaceholder')}
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">
                    {t('addSheet.manual.distance', { unit: distanceInputUnitLabel(sheetUnitSystem, String(form.sport).includes('swim')) })}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.distanceKm}
                    onChange={e => set('distanceKm', sanitizeDecimalInput(e.target.value))}
                    placeholder="0.0"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              {/* Elevation + TSS row */}
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('addSheet.manual.elevation')}</label>
                  <input
                    type="number"
                    value={form.elevationM}
                    onChange={e => set('elevationM', e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">TSS</label>
                  <input
                    type="number"
                    value={form.tss}
                    onChange={e => set('tss', e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              {/* Avg HR */}
              <div className="mb-3">
                <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('addSheet.manual.avgHr')}</label>
                <input
                  type="number"
                  value={form.avgHr}
                  onChange={e => set('avgHr', e.target.value)}
                  placeholder="—"
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary"
                />
              </div>

              {/* Notes */}
              <div className="mb-5">
                <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1 block">{t('common:people.notes')}</label>
                <textarea
                  value={form.notes}
                  onChange={e => set('notes', e.target.value)}
                  placeholder={t('addSheet.manual.notesPlaceholder')}
                  rows={2}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm bg-gray-50 focus:outline-none focus:border-primary resize-none"
                />
              </div>

              <button
                onClick={handleManualSubmit}
                disabled={saving || !form.date}
                className="w-full py-3.5 rounded-2xl text-white font-bold text-sm disabled:opacity-50 transition-opacity"
                style={{ backgroundColor: sportOpt.color }}
              >
                {saving ? t('common:actions.saving') : t('addSheet.manual.save')}
              </button>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.getElementById('app-modal-root') || document.body
  );
}

// ─── Richer Summary Column ────────────────────────────────────────────────────


/**
 * The athlete's note about a training week, pinned under that week's Sunday.
 *
 * This is where the Friday "your coach is waiting for your week" notification
 * lands. Before this the request had nowhere to go — it opened the dashboard
 * and the athlete had no place to answer it.
 */
function WeeklyReviewNote({ weekKey, review, onSave, highlight, canEdit = true }) {
  const { t } = useTranslation('calendar');
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(review?.text || '');
  const [rating, setRating] = React.useState(review?.rating || null);
  const [saving, setSaving] = React.useState(false);
  const ref = React.useRef(null);

  React.useEffect(() => { setText(review?.text || ''); setRating(review?.rating || null); }, [review]);

  // Deep link from the notification: open this week straight into edit mode.
  React.useEffect(() => {
    if (!highlight) return;
    setEditing(true);
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight]);

  const commit = async () => {
    setSaving(true);
    try { await onSave(weekKey, { text: text.trim(), rating }); setEditing(false); }
    finally { setSaving(false); }
  };

  const hasContent = !!(review?.text?.trim() || review?.rating);

  return (
    <div ref={ref} className={`px-4 py-3 border-t border-primary/10 ${highlight ? 'bg-amber-50' : 'bg-white'}`}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-bold uppercase tracking-wide text-gray-500">{t('weekReview.title')}</span>
        {!editing && canEdit && (
          <button
            onClick={(e) => { e.stopPropagation(); setEditing(true); }}
            className="text-xs font-semibold text-primary hover:underline"
          >{hasContent ? t('common:actions.edit') : t('weekReview.addNote')}</button>
        )}
      </div>

      {editing ? (
        <div onClick={(e) => e.stopPropagation()}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            autoFocus
            placeholder={t('weekReview.placeholder')}
            className="w-full text-sm border border-gray-300 rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          <div className="flex items-center justify-between mt-2">
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => setRating(rating === n ? null : n)}
                  className={`w-7 h-7 rounded-full text-xs font-bold transition ${rating >= n ? 'bg-primary text-white' : 'bg-gray-100 text-gray-400'}`}
                  title={`${n}/5`}
                >{n}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={() => { setEditing(false); setText(review?.text || ''); setRating(review?.rating || null); }}
                className="text-xs px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600">{t('common:actions.cancel')}</button>
              <button onClick={commit} disabled={saving}
                className="text-xs px-3 py-1.5 rounded-lg bg-primary text-white font-semibold disabled:opacity-50">
                {saving ? t('common:actions.saving') : t('common:actions.save')}
              </button>
            </div>
          </div>
        </div>
      ) : hasContent ? (
        <div className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">
          {review.rating && (
            <span className="inline-block mr-2 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-xs font-bold align-middle">
              {review.rating}/5
            </span>
          )}
          {review.text}
        </div>
      ) : (
        <div className="text-sm text-gray-400">{t('weekReview.empty')}</div>
      )}
    </div>
  );
}


// ─── DayPlanEditSheet — bottom sheet to assign / clear a day-level theme ───
// Lightweight (no FIT pickers, no steps), portal'd so it sits above the
// activity modal stack. Used by the mobile day-list header.
export function DayPlanEditSheet({ date, plan, onClose, onSave, onDelete }) {
  const { t } = useTranslation('calendar');
  const { categories } = useCategories();
  const [title, setTitle]       = useState(plan?.title || '');
  const [category, setCategory] = useState(plan?.category || null);
  const [notes, setNotes]       = useState(plan?.notes || '');
  // Weekly repeat: 0 = this day only. >0 = also apply to the same weekday for
  // the next N weeks (materialised as individual day-plans, no schema rule).
  const [repeatWeeks, setRepeatWeeks] = useState(0);
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState(null);
  // Drag-to-dismiss state — same pattern as ActivityShareSheet.
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false); // true while finger is down (disables transition so the sheet tracks the finger)
  const dragRef = useRef({ y: 0, active: false });

  const dateObj = useMemo(() => {
    const [y, m, d] = String(date).split('-').map(Number);
    return new Date(y, m - 1, d);
  }, [date]);
  const niceDate = dateObj.toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' });
  const weekdayName = dateObj.toLocaleDateString(getLocale('en-GB'), { weekday: 'long' });

  // Build the list of YYYY-MM-DD target dates: the base day plus one per week
  // for `repeatWeeks` weeks ahead (same weekday).
  const buildTargetDates = () => {
    const fmt = (dt) => {
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    };
    const dates = [date];
    for (let i = 1; i <= repeatWeeks; i++) {
      const dt = new Date(dateObj);
      dt.setDate(dt.getDate() + 7 * i);
      dates.push(fmt(dt));
    }
    return dates;
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = { title: title.trim(), category: category || null, notes: notes.trim() };
      const targetDates = buildTargetDates();
      console.log('[DayPlan] saving', { dates: targetDates, ...payload });
      // onSave receives (payload, datesArray) — the parent upserts each date.
      const result = await onSave(payload, targetDates);
      console.log('[DayPlan] save result', result);
    } catch (e) {
      // Surface API errors inline so the user knows WHY nothing changed
      // instead of just watching the sheet stay open.
      console.error('[DayPlan] save failed', e);
      setError(e?.response?.data?.error || e?.message || t('dayPlan.saveFailed'));
    } finally {
      setSaving(false);
    }
  };
  const handleDelete = async () => {
    setSaving(true);
    setError(null);
    try { await onDelete(); }
    catch (e) {
      console.error('[DayPlan] delete failed', e);
      setError(e?.response?.data?.error || e?.message || t('dayPlan.deleteFailed'));
    }
    finally { setSaving(false); }
  };

  // Swipe-down-to-close. Past the threshold the sheet animates fully off-screen
  // (slide-down "close" effect) before unmounting, instead of vanishing.
  const onDragStart = (e) => {
    const t = e.touches?.[0]; if (!t) return;
    dragRef.current = { y: t.clientY, active: true };
    setDragging(true);
  };
  const onDragMove = (e) => {
    const s = dragRef.current; if (!s.active) return;
    const t = e.touches?.[0]; if (!t) return;
    const dy = t.clientY - s.y;
    if (dy > 0) setDragY(dy);
  };
  const onDragEnd = (e) => {
    const s = dragRef.current; if (!s.active) return;
    s.active = false;
    setDragging(false);
    const t = e.changedTouches?.[0];
    const dy = t ? t.clientY - s.y : dragY;
    if (dy > 120) {
      // Animate the sheet sliding down off-screen, then close.
      setDragY(typeof window !== 'undefined' ? window.innerHeight : 800);
      setTimeout(() => onClose(), 260);
      return;
    }
    setDragY(0); // snap back
  };

  return ReactDOM.createPortal(
    <div
      onClick={onClose}
      style={{
        // Force the sheet above EVERYTHING — the calendar uses position:fixed
        // headers/sticky elements that iOS WKWebView occasionally hit-tests
        // before the portal layer, swallowing taps that should land on the
        // sheet. pointerEvents + touchAction are explicit so iOS routes
        // touches here directly without the synthesised-click 300 ms delay.
        position: 'fixed', inset: 0, zIndex: 2147483646,
        pointerEvents: 'auto',
        background: 'rgba(0,0,0,.55)', WebkitBackdropFilter: 'blur(4px)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
        touchAction: 'manipulation',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        onTouchStart={e => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-t-3xl flex flex-col"
        style={{
          padding: '14px 0 calc(28px + env(safe-area-inset-bottom, 0px))',
          maxHeight: '90vh',
          fontFamily: '-apple-system, "SF Pro Display", system-ui, sans-serif',
          pointerEvents: 'auto',
          touchAction: 'manipulation',
          transform: `translateY(${dragY}px)`,
          transition: dragging ? 'none' : 'transform .28s cubic-bezier(.22,1,.36,1)',
        }}
      >
        {/* Drag handle — swipe down to close */}
        <div
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          style={{
            alignSelf: 'stretch', display: 'flex', justifyContent: 'center',
            paddingTop: 4, paddingBottom: 8, cursor: 'grab',
            touchAction: 'none',
          }}
        >
          <div className="w-11 h-[5px] rounded-full bg-gray-300" />
        </div>
        <div
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          className="px-5 pb-3 border-b border-gray-100 flex items-center justify-between"
          style={{ touchAction: 'none' }}
        >
          <button onClick={onClose} className="text-sm font-semibold text-gray-700">{t('common:actions.cancel')}</button>
          <div className="text-center">
            <div className="text-base font-bold text-gray-900">{t('addSheet.theme.title')}</div>
            <div className="text-xs text-gray-400">{niceDate}</div>
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-sm font-bold text-primary disabled:opacity-50"
          >{saving ? t('common:actions.saving') : t('common:actions.save')}</button>
        </div>
        {error && (
          <div className="mx-5 mt-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">
            {error}
          </div>
        )}

        <div className="px-5 py-4 overflow-y-auto space-y-4">
          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">{t('dayPlan.theme')}</div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {DAY_THEME_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTitle(preset)}
                  className={`text-[11px] uppercase tracking-wide px-2.5 py-1 rounded-md font-bold border leading-none ${title === preset ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40'}`}
                >{tc(preset)}</button>
              ))}
            </div>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder={t('dayPlan.themePlaceholder')}
              className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">{t('category.label')}</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setCategory(null)}
                className={`text-[11px] uppercase tracking-wide px-2.5 py-1 rounded-md font-bold border leading-none ${category === null ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}
              >{t('common:status.none')}</button>
              {(categories || []).filter(c => c && c.id).map(c => (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className="text-[11px] uppercase tracking-wide px-2.5 py-1 rounded-md font-bold border leading-none"
                  style={category === c.id ? { background: c.color, color: '#fff', borderColor: c.color } : { background: hexToRgba(c.color, 0.1), color: c.color, borderColor: hexToRgba(c.color, 0.3) }}
                >{tc(c.label) || c.id}</button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.notes')} <span className="text-gray-300 normal-case font-medium">({t('common:status.optional')})</span></div>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={3}
              placeholder={t('dayPlan.notesPlaceholder')}
              className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">{t('dayPlan.repeatWeekly')}</div>
            <div className="flex flex-wrap gap-1.5">
              {[{ w: 0, label: t('dayPlan.repeatNo') }, { w: 4, label: t('dayPlan.repeatWks', { count: 4 }) }, { w: 8, label: t('dayPlan.repeatWks', { count: 8 }) }, { w: 12, label: t('dayPlan.repeatWks', { count: 12 }) }].map(opt => (
                <button
                  key={opt.w}
                  type="button"
                  onClick={() => setRepeatWeeks(opt.w)}
                  className={`text-[11px] uppercase tracking-wide px-2.5 py-1 rounded-md font-bold border leading-none ${repeatWeeks === opt.w ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}
                >{opt.label}</button>
              ))}
            </div>
            {repeatWeeks > 0 && (
              <div className="mt-1.5 text-[11px] text-gray-400">
                {t('dayPlan.repeatHint', { weekday: weekdayName, count: repeatWeeks })}
              </div>
            )}
          </div>

          {plan && (
            <button
              onClick={handleDelete}
              disabled={saving}
              className="w-full py-2.5 text-sm font-semibold text-red-500 rounded-xl border border-red-200 bg-red-50/50 active:bg-red-50 disabled:opacity-50"
            >{t('dayPlan.remove')}</button>
          )}
        </div>
      </div>
    </div>,
    document.getElementById('app-modal-root') || document.body
  );
}

// ─── PeriodEditSheet — create/edit a multi-day calendar period ───────────────
// (Vacation, Training camp, Work trip, Illness, Race week). Bottom-sheet UI
// mirroring DayPlanEditSheet. onSave receives a single payload object with
// { _id?, startDate, endDate, type, color, notes }.
export function PeriodEditSheet({ period, defaultDate, onClose, onSave, onDelete }) {
  const { t } = useTranslation('calendar');
  const initialStart = period?.startDate || defaultDate || '';
  const initialEnd   = period?.endDate   || defaultDate || '';
  const [type, setType]           = useState(period?.type || PERIOD_TYPES[0].type);
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate]     = useState(initialEnd);
  const [notes, setNotes]         = useState(period?.notes || '');
  const [saving, setSaving]       = useState(false);
  const [error, setError]         = useState(null);
  // Swipe-down-to-close (same pattern as DayPlanEditSheet).
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef({ y: 0, active: false });
  const onDragStart = (e) => { const t = e.touches?.[0]; if (!t) return; dragRef.current = { y: t.clientY, active: true }; setDragging(true); };
  const onDragMove = (e) => { const s = dragRef.current; if (!s.active) return; const t = e.touches?.[0]; if (!t) return; const dy = t.clientY - s.y; if (dy > 0) setDragY(dy); };
  const onDragEnd = (e) => {
    const s = dragRef.current; if (!s.active) return;
    s.active = false; setDragging(false);
    const t = e.changedTouches?.[0];
    const dy = t ? t.clientY - s.y : dragY;
    if (dy > 120) { setDragY(typeof window !== 'undefined' ? window.innerHeight : 800); setTimeout(() => onClose(), 260); return; }
    setDragY(0);
  };

  const selectedColor = (PERIOD_TYPES.find(p => p.type === type) || PERIOD_TYPES[0]).color;

  const handleSave = async () => {
    if (!startDate || !endDate) { setError(t('period.pickDates')); return; }
    setSaving(true);
    setError(null);
    try {
      // Keep start <= end.
      const s = startDate <= endDate ? startDate : endDate;
      const e = startDate <= endDate ? endDate : startDate;
      await onSave({
        ...(period?._id ? { _id: period._id } : {}),
        startDate: s, endDate: e, type, color: selectedColor, notes: notes.trim(),
      });
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || t('period.saveFailed'));
    } finally {
      setSaving(false);
    }
  };
  const handleDelete = async () => {
    if (!period?._id || !onDelete) return;
    setSaving(true); setError(null);
    try { await onDelete(period._id); }
    catch (err) { setError(err?.response?.data?.error || err?.message || t('period.deleteFailed')); }
    finally { setSaving(false); }
  };

  return ReactDOM.createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4"
      style={{
        zIndex: 2147483646, pointerEvents: 'auto',
        background: 'rgba(0,0,0,.55)', WebkitBackdropFilter: 'blur(4px)', backdropFilter: 'blur(4px)',
        touchAction: 'manipulation',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col"
        style={{
          padding: '14px 0 calc(28px + env(safe-area-inset-bottom, 0px))', maxHeight: '90vh',
          fontFamily: '-apple-system, "SF Pro Display", system-ui, sans-serif', pointerEvents: 'auto',
          transform: `translateY(${dragY}px)`,
          transition: dragging ? 'none' : 'transform .28s cubic-bezier(.22,1,.36,1)',
        }}
      >
        <div
          className="sm:hidden"
          onTouchStart={onDragStart} onTouchMove={onDragMove} onTouchEnd={onDragEnd}
          style={{ alignSelf: 'stretch', display: 'flex', justifyContent: 'center', paddingTop: 4, paddingBottom: 8, touchAction: 'none' }}
        >
          <div style={{ width: 44, height: 5, borderRadius: 999, background: 'var(--lc-line-300)' }} />
        </div>
        <div
          onTouchStart={onDragStart} onTouchMove={onDragMove} onTouchEnd={onDragEnd}
          style={{ touchAction: 'none' }}
          className="px-5 pb-3 border-b border-gray-100 flex items-center justify-between"
        >
          <button onClick={onClose} className="text-sm font-semibold text-gray-700">{t('common:actions.cancel')}</button>
          <div className="text-base font-bold text-gray-900">{period ? t('period.edit') : t('period.add')}</div>
          <button onClick={handleSave} disabled={saving} className="text-sm font-bold text-primary disabled:opacity-50">
            {saving ? t('common:actions.saving') : t('common:actions.save')}
          </button>
        </div>
        {error && (
          <div className="mx-5 mt-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">{error}</div>
        )}

        <div className="px-5 py-4 overflow-y-auto space-y-4">
          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">{t('common:people.type')}</div>
            <div className="flex flex-wrap gap-1.5">
              {PERIOD_TYPES.map(pt => (
                <button
                  key={pt.type}
                  type="button"
                  onClick={() => setType(pt.type)}
                  className="text-[11px] uppercase tracking-wide px-2.5 py-1 rounded-md font-bold border leading-none"
                  style={type === pt.type
                    ? { background: pt.color, color: '#fff', borderColor: pt.color }
                    : { background: hexToRgba(pt.color, 0.1), color: pt.color, borderColor: hexToRgba(pt.color, 0.3) }}
                >{tc(pt.label)}</button>
              ))}
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:time.from')}</div>
              <input
                type="date" value={startDate}
                onChange={e => { setStartDate(e.target.value); if (!endDate || e.target.value > endDate) setEndDate(e.target.value); }}
                className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
              />
            </div>
            <div className="flex-1">
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:time.to')}</div>
              <input
                type="date" value={endDate} min={startDate || undefined}
                onChange={e => setEndDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
              />
            </div>
          </div>

          <div>
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{t('common:people.notes')} <span className="text-gray-300 normal-case font-medium">({t('common:status.optional')})</span></div>
            <textarea
              value={notes} onChange={e => setNotes(e.target.value)} rows={2}
              placeholder={t('period.notesPlaceholder')}
              className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          {period && onDelete && (
            <button
              onClick={handleDelete} disabled={saving}
              className="w-full py-2.5 text-sm font-semibold text-red-500 rounded-xl border border-red-200 bg-red-50/50 active:bg-red-50 disabled:opacity-50"
            >{t('period.remove')}</button>
          )}
        </div>
      </div>
    </div>,
    document.getElementById('app-modal-root') || document.body
  );
}

/**
 * Compact per-day Apple Health recovery strip for calendar day cells:
 * sleep duration, resting HR and (space permitting) HRV, with a small
 * recovery-status dot colored like the dashboard WeeklyCalendar badges.
 */
function DayWellnessStrip({ w, status, className = '', onOpen = null }) {
  const { t } = useTranslation('calendar');
  if (!w) return null;
  const hasSleep = w.sleepMinutes > 0;
  const hasRhr = w.restingHeartRate > 0;
  const hasHrv = w.hrvMs > 0;
  if (!hasSleep && !hasRhr && !hasHrv) return null;
  const sleepLabel = hasSleep
    ? `${Math.floor(w.sleepMinutes / 60)}:${String(Math.round(w.sleepMinutes % 60)).padStart(2, '0')}`
    : null;
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag
      type={onOpen ? 'button' : undefined}
      onClick={onOpen ? (e) => { e.stopPropagation(); onOpen(); } : undefined}
      className={`flex items-center gap-1.5 text-[10px] leading-none text-gray-400 ${onOpen ? 'cursor-pointer active:opacity-60' : ''} ${className}`}
      title={t('wellness.stripTitle')}
      style={onOpen ? { WebkitTapHighlightColor: 'transparent' } : undefined}
    >
      {status && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: status.hex }} />}
      {hasRhr && (
        <span className="flex items-center gap-0.5">
          <HeartIcon className="w-3 h-3 flex-shrink-0" />
          <span className="font-semibold text-gray-500">{Math.round(w.restingHeartRate)}</span>
        </span>
      )}
      {sleepLabel && (
        <span className="flex items-center gap-0.5 min-w-0">
          <MoonIcon className="w-3 h-3 flex-shrink-0" />
          <span className="font-semibold text-gray-500">{sleepLabel}</span>
        </span>
      )}
      {hasHrv && (
        <span className="flex items-center gap-0.5">
          <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M1 8h2.2l1.3-3.2L7 12l1.6-4H15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="font-semibold text-gray-500">{Math.round(w.hrvMs)}</span>
          <span>ms</span>
        </span>
      )}
    </Tag>
  );
}

export default function CalendarView({
  activities = [],
  onSelectActivity,
  selectedActivityId,
  /** When true, the first time `selectedActivityId` matches an activity
   *  open ActivityFullModal automatically — used by deep-links from
   *  push notifications so tap opens the same modal as a calendar tap. */
  autoOpenSelectedActivity = false,
  initialAnchorDate,
  user = null,
  onMonthChange = null,
  onVisiblePeriodChange = null,
  onAddLactate = null,
  commentCounts = {},
  /** Opens the injury/illness wizard — rendered in the header next to + Period. */
  onLogInjury = null,
  /** Array of PlannedWorkout objects: { _id, date (YYYY-MM-DD), title, sport, steps, status } */
  plannedWorkouts = [],
  /** Array of DayPlan objects: { _id, date (YYYY-MM-DD), title, category, notes }
   *  Day-level themes ("Threshold day", "Recovery") rendered as a small
   *  badge next to the day header. Independent of planned workouts so
   *  a coach can outline the week before filling in specific sessions. */
  dayPlans = [],
  /** Called with (dateStr, { title, category, notes }) to upsert the day theme. */
  onDayPlanSave = null,
  /** Called with dateStr to remove the day theme. */
  onDayPlanDelete = null,
  /** Array of CalendarPeriod objects: { _id, startDate, endDate, type, color, notes }
   *  Multi-day spans (Vacation, Training camp, …) rendered as colored bands. */
  periods = [],
  /** weekStart → { period, periodWeek, targetTss } from the season plan. */
  atpWeeks = {},
  /** Called with the band when a season-plan period is clicked. */
  onOpenSeasonPlan = null,
  /** Called with a payload { _id?, startDate, endDate, type, color, notes } to upsert a period. */
  onPeriodSave = null,
  /** Called with periodId to remove a period. */
  onPeriodDelete = null,
  /** Called with the PlannedWorkout object when the user clicks on a planned card */
  onSelectPlannedWorkout = null,
  /** Called with the PlannedWorkout object when the user clicks "Start" */
  onStartWorkout = null,
  /** Called with a Date when the user wants to plan a workout for that day */
  onPlanWorkout = null,
  /** Called (with no args) after a completed workout is saved — parent should refresh */
  onAddCompletedWorkout = null,
  /** Called with (id, newDateStr) when a workout is moved via drag */
  onMovePlannedWorkout = null,
  /** Called with (pw, newDateStr) when a workout is copied via Alt+drag */
  onCopyPlannedWorkout = null,
  /** Called with (dateKey, orderedIds) when workouts are reordered within one day */
  onReorderPlannedWorkouts = null,
  /** Called with (pw) to delete a planned workout */
  onDeletePlannedWorkout = null,
  /** Optional: called with (activity, element) to open custom popup */
  onActivityClick = null,
  /** Optional: called with activity object to navigate to full detail page */
  onOpenActivity = null,
  /** Optional: content to render in the mobile Charts tab (replaces built-in simple charts) */
  mobileChartsContent = null,
  /** Optional: athleteId for coach context — forwarded to planned workout API calls */
  athleteId = null,
  /** Optional: called with updated activity object when CalendarView renames an activity */
  onActivityUpdate = null,
  /** Optional: called with { type, id } when the user deletes an activity from
   *  ActivityFullModal — parent should refresh its activity list. */
  onActivityDeleted = null,
  /** Called with the saved PlannedWorkout after edits in ActivityFullModal. */
  onPlannedSaved = null,
  /** Called after completed metrics are saved — parent should patch its activity list. */
  onCompletedSaved = null,
}) {
  const { t } = useTranslation('calendar');
  const { getCategory } = useCategories();

  /** Returns inline style for a category tag badge. */
  const catBadgeStyle = (catId) => {
    const cat = getCategory(catId);
    if (!cat) return { backgroundColor: 'var(--lc-fill-100)', color: 'var(--lc-text-500)', borderColor: 'var(--lc-line-300)' };
    return {
      backgroundColor: hexToRgba(cat.color, 0.15),
      color: cat.color,
      borderColor: hexToRgba(cat.color, 0.35),
    };
  };

  /** Returns the border color for an activity card. */
  const catBorderColor = (catId) => {
    const cat = getCategory(catId);
    return cat ? cat.color : null;
  };

  /** Returns the display label for a category. */
  const catLabel = (catId) => {
    const cat = getCategory(catId);
    return cat ? tc(cat.label) : (catId ? catId.charAt(0).toUpperCase() + catId.slice(1) : t('category.uncategorized'));
  };

  const plannedEffectiveCategory = (pw, act) => act?.category || pw?.category || null;

  const renderCategoryBadge = (catId, className = 'text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-md flex-shrink-0 font-bold border leading-none') => {
    if (!catId) return null;
    return (
      <span className={className} style={catBadgeStyle(catId)} title={catLabel(catId)}>
        {catLabel(catId)}
      </span>
    );
  };

  // Initialize anchorDate: explicit prop (deep-link to a training) or today.
  const getInitialAnchorDate = () => {
    // safeDate guards against an Invalid Date prop (truthy but unusable) that
    // would otherwise crash every anchorDate.toISOString() downstream.
    if (initialAnchorDate) return safeDate(initialAnchorDate);
    // Always open on today. Restoring the last browsed month from
    // localStorage made every return to the calendar land on whatever old
    // month the user had scrolled to days ago.
    return new Date();
  };

  // Initialize view from localStorage or default to 'month'
  const getInitialView = () => {
    const saved = localStorage.getItem('calendarView_view');
    return (saved === 'week' || saved === 'month') ? saved : 'month';
  };

  const [view, setView] = useState(getInitialView);
  const [anchorDate, setAnchorDate] = useState(getInitialAnchorDate);
  const initialDate = getInitialAnchorDate();
  const lastMonthRef = useRef(`${initialDate.getFullYear()}-${initialDate.getMonth()}`);
  const fullscreenScrollRef = useRef(null);
  const pendingScrollRestore = useRef(null); // { prevScrollHeight } — set before anchor shift, consumed in useLayoutEffect

  const [categoryFilter, setCategoryFilter] = useState(() => localStorage.getItem('calendarView_categoryFilter') || 'all');
  const [expandedDays, setExpandedDays] = useState(new Set());

  // Apple Health wellness (sleep / resting HR / HRV) rendered as a small strip
  // in every day cell. 90 days is the server-side max window; refetched after
  // each Apple Health sync via the global `appleHealth:synced` event.
  const [wellnessDays, setWellnessDays] = useState([]);
  /** Which day's own numbers are being written, if any. */
  const [metricsDay, setMetricsDay] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const w = await fetchWellness(90, athleteId || null);
        if (!cancelled) setWellnessDays(w.days || []);
      } catch {
        if (!cancelled) setWellnessDays([]);
      }
    };
    load();
    window.addEventListener('appleHealth:synced', load);
    return () => { cancelled = true; window.removeEventListener('appleHealth:synced', load); };
  }, [athleteId]);

  const wellnessByDate = useMemo(() => {
    const map = new Map();
    if (!wellnessDays || wellnessDays.length === 0) return map;
    const rhrBase = baseline(wellnessDays, 'restingHeartRate', false);
    const hrvBase = baseline(wellnessDays, 'hrvMs', false);
    wellnessDays.forEach((d) => {
      if (!d?.date) return;
      map.set(d.date, { w: d, status: dayRecoveryStatus(d, rhrBase, hrvBase) });
    });
    return map;
  }, [wellnessDays]);

  // Which wellness metric detail is open ('sleep' | 'rhr' | 'hrv' | null).
  const [wellnessDetailMetric, setWellnessDetailMetric] = useState(null);

  /** Small sleep/RHR/HRV strip for a day cell; null when the day has no data. */
  const renderWellness = (key, opts = {}) => {
    const entry = wellnessByDate.get(key);
    if (!entry) return null;
    return (
      <DayWellnessStrip
        w={entry.w}
        status={entry.status}
        className={opts.className || ''}
        onOpen={() => setWellnessDetailMetric('sleep')}
      />
    );
  };
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  // A phone on its side is wider than the desktop breakpoint, but it is still
  // a phone: short, touched with a finger. The desktop month grid and its
  // two-row toolbar do not fit there.
  const [isPhoneLandscape, setIsPhoneLandscape] = useState(() => {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    return coarse && window.innerWidth >= 768 && window.innerHeight < 540;
  });
  // Optimistic selection — marks activity immediately on click, before parent updates selectedActivityId
  const [optimisticSelectedId, setOptimisticSelectedId] = useState(null);
  // Mobile-specific state
  // ?tab=charts lets the planner's switcher land on the right panel — the two
  // are one page, so without this a tap on Charts from there opened Calendar.
  const [mobileTab, setMobileTab] = useState(() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      return t === 'charts' ? 'charts' : 'calendar';
    } catch {
      return 'calendar';
    }
  });
  const navigate = useNavigate();

  /**
   * Planner sits beside Calendar and Charts in the switcher but is a page of
   * its own, so tapping it navigates instead of swapping the panel. It never
   * reads as the selected segment — by the time it would, this view is gone.
   */
  const goToPlanner = useCallback(() => {
    const to = athleteId ? `/workout-planner?athleteId=${athleteId}` : '/workout-planner';
    navigate(to);
  }, [navigate, athleteId]);
  const [showMiniCal, setShowMiniCal] = useState(true);
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());
  // In Charts mode the mini-cal is collapsed by default so the chart gets full
  // viewport height; user can pull it open to jump to a date.
  const [showMiniCalCharts, setShowMiniCalCharts] = useState(false);
  const [chartType, setChartType] = useState('volume');
  const [selectedMobileDay, setSelectedMobileDay] = useState(() => getLocalDateString(new Date()));
  const dayListRef = useRef(null);
  const dayRefs = useRef({});
  const weekSummaryRefs = useRef({});
  const mobileStickyHeaderRef = useRef(null);
  const [mobileHeaderHeight, setMobileHeaderHeight] = useState(0);
  const selectedMobileDayRef = useRef(selectedMobileDay);

  // Charts opens at the top. Calendar keeps its own "today" scroll, so a tab
  // change must not yank that list back to the first of the month.
  const scrollMobileToTop = useCallback((behavior = 'auto') => {
    const header = mobileStickyHeaderRef.current;
    let el = header ? header.parentElement : null;
    while (el) {
      const oy = (typeof getComputedStyle !== 'undefined') ? getComputedStyle(el).overflowY : '';
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
        el.scrollTo({ top: 0, behavior });
        return;
      }
      el = el.parentElement;
    }
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior });
  }, []);

  useEffect(() => {
    if (!isMobile || mobileTab !== 'charts') return;
    scrollMobileToTop('auto');
  }, [mobileTab, isMobile, scrollMobileToTop]);
  const isAutoScrollingRef = useRef(false);
  const monthSentinelBottomRef = useRef(null);
  const monthSentinelTopRef = useRef(null);
  const miniCalScrollRef = useRef(null);
  const miniCalScrollLockRef = useRef(false);
  const miniCalGestureRef = useRef(false); // a finger moved the grid since it was last centred
  // The day the list was sent to ('' = the top of the list, 'week:<Monday>' =
  // that week's summary). It is held there while sessions load in above it,
  // until the reader touches the screen.
  const pinnedDayRef = useRef(null);
  const [scrolledList, setScrolledList] = useState(null); // see listStartFor
  const miniCalCenterPanelRef = useRef(null);
  const [miniCalPanelHeight, setMiniCalPanelHeight] = useState(0);
  const miniCalScrollTimerRef = useRef(null);

  // ── Weekly reviews (the note shown under each Sunday) ────────────────────
  const [weeklyReviews, setWeeklyReviews] = useState({});   // weekKey -> review
  // Week to open in edit mode, from ?weeklyReview=YYYY-MM-DD on a notification tap.
  const [highlightReviewWeek, setHighlightReviewWeek] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('weeklyReview'); }
    catch { return null; }
  });

  const loadWeeklyReviews = useCallback(async () => {
    try {
      const rows = await fetchWeeklyReviews({ athleteId: athleteId || undefined });
      const map = {};
      rows.forEach((r) => { map[r.weekStart] = r; });
      setWeeklyReviews(map);
    } catch (e) {
      // A failed note fetch must never take the calendar down with it.
      console.warn('[Calendar] weekly reviews unavailable:', e?.message || e);
    }
  }, [athleteId]);

  useEffect(() => { loadWeeklyReviews(); }, [loadWeeklyReviews]);

  const handleSaveWeeklyReview = useCallback(async (weekKey, payload) => {
    const saved = await saveWeeklyReview(weekKey, { ...payload, athleteId: athleteId || undefined });
    setWeeklyReviews((prev) => {
      const next = { ...prev };
      if (saved?.deleted) delete next[weekKey]; else next[weekKey] = saved;
      return next;
    });
    setHighlightReviewWeek(null);
  }, [athleteId]);
  // Day-theme editor — open by tapping the badge area in the day header
  // (or via the "+" menu when no theme is set yet). Holds the date string
  // that's being edited; null means closed.
  const [dayPlanEditDate, setDayPlanEditDate] = useState(null);
  /** Title to open the day-theme editor with, when a shortcut named one. */
  const [dayPlanPreset, setDayPlanPreset] = useState(null);
  // Lookup: dateStr (YYYY-MM-DD) → dayPlan object. Built once per dayPlans
  // change so each day-header render is O(1).
  const dayPlanByDate = useMemo(() => {
    const m = new Map();
    (dayPlans || []).forEach(p => { if (p?.date) m.set(p.date, p); });
    return m;
  }, [dayPlans]);
  // Period editor state: holds { period } when editing, { defaultDate } when
  // creating, or null when closed.
  const [periodEdit, setPeriodEdit] = useState(null);
  // Lookup: dateStr → array of periods covering that day (for the band).
  const periodsByDate = useMemo(() => buildPeriodsByDate(periods), [periods]);

  /**
   * The season's weeks, re-keyed the way this calendar keys weeks.
   *
   * The plan stores a local Monday ('2026-08-03'); the calendar's weekKey is
   * that Monday put through toISOString(), which east of Greenwich is the
   * Sunday before it. Converting once here beats making every lookup guess,
   * and beats changing weekKey, which a dozen other maps already agree on.
   */
  const atpWeeksByKey = useMemo(() => {
    const out = {};
    Object.entries(atpWeeks || {}).forEach(([localMonday, v]) => {
      const [y, m, d] = String(localMonday).split('-').map(Number);
      if (!y || !m || !d) return;
      out[new Date(y, m - 1, d).toISOString().slice(0, 10)] = v;
    });
    return out;
  }, [atpWeeks]);

  // Thin colored band(s) for any periods covering `key` (YYYY-MM-DD). Clicking
  // a segment opens the period editor. Returns null when no period applies.
  const renderPeriodBand = (key, { height = 4, showLabel = false } = {}) => {
    const ps = periodsByDate.get(key);
    if (!ps || !ps.length) return null;
    // A band from the season plan has no document behind it to edit; clicking
    // it goes to the plan, which is where its period is decided. A band the
    // athlete made here opens its own editor.
    const isAtp = (p) => p?.source === 'atp';
    const editable = (p) => onPeriodSave && !isAtp(p);
    const clickable = (p) => editable(p) || (isAtp(p) && onOpenSeasonPlan);
    const activate = (p) => (e) => {
      e.stopPropagation();
      if (isAtp(p)) onOpenSeasonPlan?.(p);
      else setPeriodEdit({ period: p });
    };
    // Label only on the day a period STARTS, so the name reads once at the
    // left edge of the band (notes/destination if set, else the type).
    const starting = showLabel ? ps.filter(p => p.startDate === key) : [];
    return (
      <HoverCard content={<PeriodHoverContent periods={ps} />}>
      <div className="mb-1">
        <div
          className="flex gap-px"
          style={{ height }}
        >
          {ps.slice(0, 3).map((p, i) => (
            <div
              key={p._id || i}
              onClick={clickable(p) ? activate(p) : undefined}
              style={{ flex: 1, background: periodColor(p), borderRadius: 2, cursor: clickable(p) ? 'pointer' : 'default' }}
            />
          ))}
        </div>
        {starting.map(p => (
          <div
            key={`lbl-${p._id}`}
            onClick={clickable(p) ? activate(p) : undefined}
            className="mt-0.5 text-[10px] font-bold uppercase tracking-wide leading-none truncate pl-3"
            style={{ color: periodColor(p), cursor: clickable(p) ? 'pointer' : 'default' }}
            title={`${tc(p.type)}${p.notes ? ` — ${p.notes}` : ''}`}
          >
            {(p.notes && p.notes.trim()) || tc(p.type)}
          </div>
        ))}
      </div>
      </HoverCard>
    );
  };
  // Compact period indicator for the mini month grid — a short colored
  // underline (one segment per period, up to 2) so an illness / camp / travel
  // block is visible at a glance, not just in the agenda list below.
  const renderMiniPeriodBar = (key) => {
    const ps = periodsByDate.get(key);
    if (!ps || !ps.length) return null;
    return (
      <span className="flex gap-px mt-0.5" style={{ width: 16, height: 2 }} title={ps.map(p => `${tc(p.type)}${p.notes ? ` — ${p.notes}` : ''}`).join(', ')}>
        {ps.slice(0, 2).map((p, i) => (
          <span key={p._id || i} style={{ flex: 1, background: periodColor(p), borderRadius: 2 }} />
        ))}
      </span>
    );
  };

  // Renders the day-theme chip for `key` (or null).
  const renderDayThemeChip = (key) => {
    const dp = dayPlanByDate.get(key);
    if (!dp || (!dp.title && !dp.category)) return null;
    const themeColor = dayThemePresetColor(dp.title);
    const catColor = dp.category ? (getCategory(dp.category)?.color) : null;
    const color = themeColor || catColor || 'var(--lc-brand-ink)';
    const open = (e) => { e.stopPropagation(); if (onDayPlanSave) setDayPlanEditDate(key); };
    return (
      <button
        onClick={open}
        title={dp.notes || tc(dp.title) || catLabel(dp.category)}
        className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded font-bold border leading-none truncate max-w-[90px] flex-shrink-0"
        style={{ background: hexToRgba(color, 0.12), color, borderColor: hexToRgba(color, 0.35), cursor: onDayPlanSave ? 'pointer' : 'default' }}
      >
        {tc(dp.title) || catLabel(dp.category)}
      </button>
    );
  };

  // ── Race events (existing race-planning system) — loaded here and rendered
  // as a big badge on the race day in every calendar layout. ─────────────────
  const [races, setRaces] = useState([]);
  const reloadRaces = useCallback(() => {
    getRaceEvents(athleteId || undefined, { from: '2000-01-01' })
      .then(({ data }) => setRaces(Array.isArray(data) ? data : []))
      .catch(() => setRaces([]));
  }, [athleteId]);
  useEffect(() => { reloadRaces(); }, [reloadRaces]);
  const racesByDate = useMemo(() => {
    const m = new Map();
    (races || []).forEach(r => {
      const d = String(r.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(r);
    });
    return m;
  }, [races]);
  const RACE_PRIORITY_COLOR = { A: '#dc2626', B: '#ea580c', C: '#d97706' };
  // Big, prominent race badge for a given day key (or null).
  const renderRaceBadge = (key, { big = false } = {}) => {
    const rs = racesByDate.get(key);
    if (!rs || !rs.length) return null;
    return (
      <div className="flex flex-col gap-0.5 mb-1">
        {rs.map((r, i) => {
          const color = RACE_PRIORITY_COLOR[r.priority] || '#dc2626';
          return (
            <HoverCard key={r._id || i} content={<RaceHoverContent race={r} color={color} />}>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setSelectedRace(r); }}
              className={`inline-flex items-center gap-1 rounded-md font-extrabold uppercase tracking-wide leading-none text-white truncate max-w-full cursor-pointer hover:brightness-110 active:scale-[0.98] transition-all text-left ${big ? 'px-2 py-1 text-[13px]' : 'px-1.5 py-0.5 text-[11px]'}`}
              style={{ background: color }}
            >
              <FlagIcon className={`shrink-0 ${big ? 'w-3.5 h-3.5' : 'w-3 h-3'}`} aria-hidden />
              <span className="truncate">{r.name}</span>
            </button>
            </HoverCard>
          );
        })}
      </div>
    );
  };

  // "+ theme" affordance for empty days (desktop parity with mobile).
  const renderAddThemeBtn = (key, { className = '' } = {}) => {
    if (!onDayPlanSave || dayPlanByDate.get(key)) return null;
    return (
      <button
        onClick={(e) => { e.stopPropagation(); setDayPlanEditDate(key); }}
        className={`text-[10px] font-bold uppercase tracking-wide text-gray-300 hover:text-primary px-1 ${className}`}
        title={t('grid.addDayTheme')}
      >{t('grid.addThemeShort')}</button>
    );
  };

  // Add completed workout sheet
  const [addCompletedDate, setAddCompletedDate] = useState(null); // Date | null
  // Mobile day "+" when logging a completed workout is not wired: plan + theme.
  const [addMenuKey, setAddMenuKey] = useState(null);
  const [addRaceOpen, setAddRaceOpen] = useState(false);          // header "+ Race" → race form
  const [selectedRace, setSelectedRace] = useState(null);       // click race badge → detail modal

  // User profile data for TSS calculation
  const [userProfile, setUserProfile] = useState(null);
  const [tssRecalcTick, setTssRecalcTick] = useState(0);

  useEffect(() => {
    const onTssModeChange = () => setTssRecalcTick((t) => t + 1);
    window.addEventListener('lachart:tssDisplayModeChanged', onTssModeChange);
    return () => window.removeEventListener('lachart:tssDisplayModeChanged', onTssModeChange);
  }, []);

  useEffect(() => {
    if (!addMenuKey) return undefined;
    const close = () => setAddMenuKey(null);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [addMenuKey]);

  // Drag & drop state for planned workout rescheduling
  const [draggedPw, setDraggedPw] = useState(null); // { pw, isCopy }
  const [dragOverKey, setDragOverKey] = useState(null); // date key being hovered
  const [reorderDrop, setReorderDrop] = useState(null); // { targetId, position: 'before'|'after' }

  const handlePlanReorderDragOver = useCallback((e, targetPw, dateKey) => {
    if (!draggedPw || draggedPw.isCopy) return;
    const drag = draggedPw.pw;
    const dragDate = String(drag?.date || '').slice(0, 10);
    if (dragDate !== dateKey) return;
    if (String(drag._id) === String(targetPw._id)) return;
    if (drag.status === 'completed' || drag.status === 'skipped') return;
    if (targetPw.status === 'completed' || targetPw.status === 'skipped') return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY >= rect.top + rect.height / 2 ? 'after' : 'before';
    setReorderDrop({ targetId: String(targetPw._id), position });
  }, [draggedPw]);

  const handlePlanReorderDrop = useCallback((e, targetPw, dateKey, dayPlanned) => {
    e.preventDefault();
    e.stopPropagation();
    const drop = reorderDrop;
    setReorderDrop(null);
    if (!draggedPw || draggedPw.isCopy || !onReorderPlannedWorkouts) return;
    const drag = draggedPw.pw;
    const dragDate = String(drag?.date || '').slice(0, 10);
    if (dragDate !== dateKey) return;
    const position = drop?.targetId === String(targetPw._id) ? drop.position : 'before';
    const orderedIds = reorderPlannedWorkoutIds(dayPlanned, drag._id, targetPw._id, position);
    onReorderPlannedWorkouts(dateKey, orderedIds);
    setDraggedPw(null);
    setDragOverKey(null);
  }, [draggedPw, reorderDrop, onReorderPlannedWorkouts]);

  const planReorderProps = useCallback((pw, dateKey, dayPlanned) => {
    if (!onReorderPlannedWorkouts) return {};
    const targetId = String(pw._id);
    const hint = reorderDrop?.targetId === targetId ? reorderDrop.position : null;
    return {
      reorderHint: hint,
      onReorderDragOver: (e) => handlePlanReorderDragOver(e, pw, dateKey),
      onReorderDrop: (e) => handlePlanReorderDrop(e, pw, dateKey, dayPlanned),
    };
  }, [onReorderPlannedWorkouts, reorderDrop, handlePlanReorderDragOver, handlePlanReorderDrop]);

  // Pending move awaiting confirmation: { id, toKey, assessment }
  const [pendingMove, setPendingMove] = useState(null);

  /**
   * Route every date-changing drop through the cost check. Free moves commit
   * straight away; only a move that actually costs something interrupts.
   */
  const requestMovePlannedWorkout = useCallback((pw, toKey) => {
    if (!onMovePlannedWorkout) return;
    const assessment = assessMoveCost({
      workout: pw,
      toDate: toKey,
      plannedWorkouts,
      races: (races || []).map((r) => ({ date: String(r.date || '').slice(0, 10), name: r.name || r.title })),
    });
    if (!shouldConfirm(assessment)) {
      onMovePlannedWorkout(pw._id, toKey);
      return;
    }
    setPendingMove({ id: pw._id, toKey, assessment });
  }, [onMovePlannedWorkout, plannedWorkouts, races]);

  const confirmPendingMove = useCallback(() => {
    if (pendingMove && onMovePlannedWorkout) onMovePlannedWorkout(pendingMove.id, pendingMove.toKey);
    setPendingMove(null);
  }, [pendingMove, onMovePlannedWorkout]);

  const endPlanDrag = useCallback(() => {
    setDraggedPw(null);
    setDragOverKey(null);
    setReorderDrop(null);
  }, []);

  // Activity detail popup state: { activity, rect }
  const [activityPopup, setActivityPopup] = useState(null);
  // Full activity modal state: { activity, plannedWorkout }
  const [activityModal, setActivityModal] = useState(null);

  // Keep the open modal's activity snapshot in sync after Completed edits.
  useEffect(() => {
    const onMetrics = (e) => {
      const detail = e?.detail || {};
      if (!detail.id) return;
      const matches = buildActivityMatcher(detail.id);
      const patch = metricsPatchFromDetail(detail);
      if (!Object.keys(patch).length) return;
      setActivityModal((prev) => {
        if (!prev?.activity || !matches(prev.activity)) return prev;
        return { ...prev, activity: { ...prev.activity, ...patch } };
      });
    };
    window.addEventListener('activityMetricsUpdated', onMetrics);
    return () => window.removeEventListener('activityMetricsUpdated', onMetrics);
  }, []);

  // Detect mobile
  useEffect(() => {
    const handleResize = () => {
      const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
      setIsMobile(window.innerWidth < 768);
      setIsPhoneLandscape(coarse && window.innerWidth >= 768 && window.innerHeight < 540);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  // Keep ref in sync so scroll spy closure stays fresh
  useEffect(() => { selectedMobileDayRef.current = selectedMobileDay; }, [selectedMobileDay]);

  // Mobile scroll spy — highlight day in mini-calendar as user scrolls
  useEffect(() => {
    if (!isMobile || mobileTab !== 'calendar') return;
    const listEl = dayListRef.current;
    if (!listEl) return;

    // Find the nearest scrollable ancestor (works for both browser <main> and NativeLayout content area)
    let scrollEl = listEl.parentElement;
    while (scrollEl && scrollEl !== document.documentElement) {
      const cs = getComputedStyle(scrollEl);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') break;
      scrollEl = scrollEl.parentElement;
    }
    const scrollTarget = (scrollEl && scrollEl !== document.documentElement) ? scrollEl : window;

    const onScroll = () => {
      if (isAutoScrollingRef.current || pinnedDayRef.current != null) return;
      // The sticky header's bottom stays put while each day's top moves.
      const headerBottom = mobileStickyHeaderRef.current?.getBoundingClientRect().bottom || 0;
      const best = dayUnderHeader(
        Object.entries(dayRefs.current).filter(([, el]) => el).map(([key, el]) => [key, el.getBoundingClientRect().top]),
        headerBottom,
      );
      if (!best || best === selectedMobileDayRef.current) return;
      selectedMobileDayRef.current = best;
      setSelectedMobileDay(best);
      const [y, m] = best.split('-').map(Number);
      const month = new Date(y, m - 1, 1);
      if (monthKey(month) === monthKey(anchorDate)) return;
      // Same start, so nothing above the reader goes away.
      setScrolledList({ start: listStartFor(anchorDate, scrolledList), month: monthKey(month) });
      setAnchorDate(month);
    };

    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollTarget.removeEventListener('scroll', onScroll);
  }, [isMobile, mobileTab, anchorDate, scrolledList]);

  // Put the pinned day (or the top of the list) right under the header.
  const alignPinnedDay = useCallback(() => {
    const pin = pinnedDayRef.current;
    if (pin == null) return;
    let el = dayRefs.current[pin];
    if (pin === '') el = dayListRef.current;
    else if (pin.startsWith('week:')) el = weekSummaryRefs.current[pin.slice(5)];
    if (!el) return;
    const headerBottom = mobileStickyHeaderRef.current?.getBoundingClientRect().bottom || 0;
    const offset = el.getBoundingClientRect().top - headerBottom - (pin === '' ? 0 : 12);
    if (Math.abs(offset) < 1) return;
    let s = el.parentElement;
    while (s && s !== document.documentElement) {
      const { overflowY } = getComputedStyle(s);
      if (overflowY === 'auto' || overflowY === 'scroll') break;
      s = s.parentElement;
    }
    (s && s !== document.documentElement ? s : window).scrollBy({ top: offset, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (!isMobile || mobileTab !== 'calendar') return undefined;
    const release = () => { pinnedDayRef.current = null; };
    const events = ['touchstart', 'pointerdown', 'wheel', 'keydown'];
    events.forEach((name) => window.addEventListener(name, release, { capture: true, passive: true }));
    const listEl = dayListRef.current;
    const ro = listEl && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => { if (!isAutoScrollingRef.current) alignPinnedDay(); })
      : null;
    if (ro) ro.observe(listEl);
    return () => {
      events.forEach((name) => window.removeEventListener(name, release, { capture: true }));
      ro?.disconnect();
    };
  }, [isMobile, mobileTab, alignPinnedDay]);

  // A month picked by hand opens at its first day; one reached by scrolling
  // leaves the list where the reader has it.
  const listMonthRef = useRef(monthKey(safeDate(anchorDate)));
  useLayoutEffect(() => {
    const month = monthKey(safeDate(anchorDate));
    if (listMonthRef.current === month) return;
    listMonthRef.current = month;
    if (scrolledList?.month === month) return;
    if (scrolledList) setScrolledList(null);
    if (!isMobile || mobileTab !== 'calendar' || pinnedDayRef.current != null) return;
    pinnedDayRef.current = '';
    alignPinnedDay();
  }, [anchorDate, scrolledList, isMobile, mobileTab, alignPinnedDay]);

  // Scroll-to-bottom/top → advance to next/prev month using IntersectionObserver
  useEffect(() => {
    if (!isMobile || mobileTab !== 'calendar') return;
    const bottomEl = monthSentinelBottomRef.current;
    const topEl    = monthSentinelTopRef.current;
    if (!bottomEl && !topEl) return;

    let lastBottom = Date.now();
    let lastTop    = Date.now();
    const DEBOUNCE = 800; // ms between auto-advances

    const obs = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting || isAutoScrollingRef.current) return;
        const now = Date.now();
        if (entry.target === bottomEl && now - lastBottom > DEBOUNCE) {
          lastBottom = now;
          setAnchorDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1));
        }
        if (entry.target === topEl && now - lastTop > DEBOUNCE) {
          lastTop = now;
          setAnchorDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1));
        }
      });
    }, { threshold: 0.5 });

    if (bottomEl) obs.observe(bottomEl);
    if (topEl)    obs.observe(topEl);
    return () => obs.disconnect();
  }, [isMobile, mobileTab]);

  // Track sticky header height for scroll-margin and scrollToEl offsets.
  useLayoutEffect(() => {
    if (!isMobile) return;
    const headerEl = mobileStickyHeaderRef.current;
    if (!headerEl) return;
    const measure = () => setMobileHeaderHeight(headerEl.offsetHeight || 0);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(headerEl);
    return () => ro?.disconnect();
  }, [isMobile, mobileTab, showMiniCal, showMiniCalCharts]);

  const mobileScrollMargin = mobileHeaderHeight > 0 ? mobileHeaderHeight + 12 : undefined;

  // Scroll to a day or week-summary element accounting for the sticky header height
  const scrollToEl = useCallback((el) => {
    if (!el) return;
    const headerEl = mobileStickyHeaderRef.current;
    // Use .bottom so safe-area-inset and any above-fold space is included
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 0;
    const elTop = el.getBoundingClientRect().top;
    const scrollEl = (() => {
      let s = el.parentElement;
      while (s && s !== document.documentElement) {
        const cs = getComputedStyle(s);
        if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return s;
        s = s.parentElement;
      }
      return window;
    })();
    const offset = elTop - headerBottom - 12;
    scrollEl.scrollBy({ top: offset, behavior: 'smooth' });
  }, []);

  const scrollToTodayCard = useCallback(() => {
    const today = new Date();
    const todayKey = getLocalDateString(today);
    setAnchorDate(new Date(today.getFullYear(), today.getMonth(), 1));
    setMobileTab('calendar');
    setSelectedMobileDay(todayKey);
    setShowMiniCal(true);
    isAutoScrollingRef.current = true;
    pinnedDayRef.current = todayKey;
    const tryScroll = (attempt = 0) => {
      const el = dayRefs.current[todayKey];
      if (el) {
        scrollToEl(el);
        setTimeout(() => { isAutoScrollingRef.current = false; alignPinnedDay(); }, 700);
        return;
      }
      if (attempt < 15) setTimeout(() => tryScroll(attempt + 1), 60);
      else isAutoScrollingRef.current = false;
    };
    requestAnimationFrame(() => tryScroll());
  }, [scrollToEl, alignPinnedDay]);

  // Load the profile whose thresholds score these sessions (FTP, threshold
  // pace, swim LT2). In coach view that is the ATHLETE's profile: it always
  // loaded the logged-in user's, so a coach saw an athlete's swim as
  // "31 TSS (est.) — set swim LT2 in profile" while the athlete's own profile
  // gave 54. It is also handed to the activity modal, which then skips its
  // own athlete-aware fetch.
  const { user: calendarAuthUser } = useAuth() || {};
  const selfId = String(user?._id || user?.id || calendarAuthUser?._id || calendarAuthUser?.id || '');
  const profileAthleteId = athleteId && selfId && String(athleteId) !== selfId ? String(athleteId) : null;
  const profileVersion = useAthleteProfileVersion(profileAthleteId);
  useEffect(() => {
    let cancelled = false;
    setUserProfile(null);
    const loadUserProfile = async () => {
      try {
        const response = await api.get(profileAthleteId ? `/user/athlete/${profileAthleteId}/profile` : '/user/profile');
        if (!cancelled) setUserProfile(response.data);
      } catch (error) {
        console.error('Error loading user profile:', error);
      }
    };
    loadUserProfile();
    return () => { cancelled = true; };
  }, [profileAthleteId, profileVersion]);

  useEffect(() => {
    localStorage.setItem('calendarView_categoryFilter', categoryFilter || 'all');
  }, [categoryFilter]);

  // Track Alt key during drag to toggle copy mode
  useEffect(() => {
    if (!draggedPw) return;
    const handleKey = (e) => {
      setDraggedPw(prev => prev ? { ...prev, isCopy: e.altKey } : null);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
    };
  }, [draggedPw != null]); // eslint-disable-line

  // Native bottom bar: scroll to today when Calendar tab is tapped.
  useEffect(() => {
    const onNavigated = (e) => {
      if (e?.detail?.key === 'calendar') scrollToTodayCard();
    };
    window.addEventListener('nl-tab-navigated', onNavigated);
    return () => window.removeEventListener('nl-tab-navigated', onNavigated);
  }, [scrollToTodayCard]);

  // Auto-scroll to today on first mobile-calendar render (e.g. deep-link).
  const didInitialScrollToTodayRef = useRef(false);
  useEffect(() => {
    if (!isMobile || mobileTab !== 'calendar') return;
    if (didInitialScrollToTodayRef.current) return;
    didInitialScrollToTodayRef.current = true;
    scrollToTodayCard();
  }, [isMobile, mobileTab, scrollToTodayCard]);

  // Save anchorDate to localStorage when it changes (but not when initialAnchorDate prop changes)
  // Also detect month change and notify parent
  useEffect(() => {
    const safeAnchor = safeDate(anchorDate);
    if (!initialAnchorDate) {
      // Only save if we're not being controlled by initialAnchorDate prop
      localStorage.setItem('calendarView_anchorDate', safeAnchor.toISOString());
    }

    // Check if month changed and notify parent
    const currentMonth = `${safeAnchor.getFullYear()}-${safeAnchor.getMonth()}`;
    if (lastMonthRef.current !== null && lastMonthRef.current !== currentMonth && onMonthChange) {
      console.log('Month changed, calling onMonthChange:', { year: anchorDate.getFullYear(), month: anchorDate.getMonth() });
      onMonthChange({ year: anchorDate.getFullYear(), month: anchorDate.getMonth() });
    }
    lastMonthRef.current = currentMonth;
  }, [anchorDate, initialAnchorDate, onMonthChange]);

  // Notify parent about the stats period (week view or calendar month)
  useEffect(() => {
    if (!onVisiblePeriodChange) return;
    const useWeek = view === 'week';
    let periodStart;
    let periodEnd;
    let label;
    if (useWeek) {
      periodStart = startOfWeek(anchorDate);
      periodEnd = new Date(periodStart);
      periodEnd.setDate(periodEnd.getDate() + 6);
      periodEnd.setHours(23, 59, 59, 999);
      const endLabel = new Date(periodStart);
      endLabel.setDate(endLabel.getDate() + 6);
      const opt = { month: 'short', day: 'numeric' };
      label = `${periodStart.toLocaleDateString(getLocale('en-GB'), opt)} – ${endLabel.toLocaleDateString(getLocale('en-GB'), {
        ...opt,
        year: 'numeric',
      })}`;
    } else {
      periodStart = startOfMonth(anchorDate);
      periodEnd = endOfMonth(anchorDate);
      label = anchorDate.toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' });
    }
    onVisiblePeriodChange({
      view: useWeek ? 'week' : 'month',
      periodStart,
      periodEnd,
      label,
    });
  }, [view, anchorDate, isMobile, onVisiblePeriodChange, t]);

  // Save view to localStorage when it changes
  useEffect(() => {
    localStorage.setItem('calendarView_view', view);
  }, [view]);

  // Update anchorDate when initialAnchorDate changes (e.g., when navigating to a specific training)
  useEffect(() => {
    if (initialAnchorDate) {
      // An Invalid Date is still a truthy object, so coerce it — otherwise
      // .toISOString() throws "RangeError: Invalid time value" and the
      // ErrorBoundary blanks the whole calendar (e.g. opening an activity
      // whose date is corrupt passes Invalid Date in as initialAnchorDate).
      const d = safeDate(initialAnchorDate);
      setAnchorDate(d);
      // Also save to localStorage when navigating to specific training
      localStorage.setItem('calendarView_anchorDate', d.toISOString());
    }
  }, [initialAnchorDate]);

  // When parent confirms selection, clear the optimistic state
  useEffect(() => {
    if (selectedActivityId) {
      setOptimisticSelectedId(null);
    }
  }, [selectedActivityId]);

  // effectiveSelectedId: use optimistic value immediately, fall back to confirmed prop
  const effectiveSelectedId = optimisticSelectedId ?? selectedActivityId;

  // Auto-expand the day containing the selected activity AND scroll it
  // into view (used when navigating from the dashboard's "open in calendar"
  // button so the user sees their activity without scrolling manually).
  // Once per activity: every sync hands over a new list of sessions, and each
  // one used to drag the calendar back to the selected session.
  const scrolledToSelectedRef = useRef(null);
  useEffect(() => {
    if (!effectiveSelectedId) { scrolledToSelectedRef.current = null; return; }
    if (scrolledToSelectedRef.current === String(effectiveSelectedId)) return;
    if (activities.length > 0) {
      const selectedActivity = activities.find(a => {
        const id = a.id || a._id;
        return String(id) === String(effectiveSelectedId);
      });
      if (selectedActivity) {
        const activityDate = new Date(selectedActivity.date || selectedActivity.timestamp || selectedActivity.startDate || Date.now());
        const dateKey = getLocalDateString(activityDate);
        setExpandedDays(prev => new Set([...prev, dateKey]));
        scrolledToSelectedRef.current = String(effectiveSelectedId);
        pinnedDayRef.current = null;
        // Defer to next paint so the day cell is mounted/expanded
        requestAnimationFrame(() => {
          const el = dayRefs.current[dateKey];
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      }
    }
  }, [effectiveSelectedId, activities]);

  // Track of which selected id has already triggered the auto-open below.
  // Lives up here (above plannedByDay declaration) because the effect
  // itself needs to sit after plannedByDay is defined.
  const autoOpenedIdRef = useRef(null);

  // Optimistic handler — mark selected immediately, then call parent
  // Pairing by hand. "Unpair" leaves the plan alone — it will not take the
  // next session of its sport either; "Pair with" points it at one session.
  const setPlanPairing = useCallback(async (pw, act) => {
    if (!pw?._id) return;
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
    try {
      const { updatePlannedWorkout } = await import('../../services/workoutPlannerApi.js');
      const saved = await updatePlannedWorkout(pw._id, payload, athleteId);
      onPlannedSaved?.(saved);
      try { window.dispatchEvent(new CustomEvent('plannedWorkoutUpdated', { detail: { planned: saved } })); } catch { /* ignore */ }
      clearFormFitnessCache();
    } catch (e) {
      console.warn('plan pairing failed', e);
    }
  }, [athleteId, onPlannedSaved]);
  const handleUnpairPlan = useCallback((pw) => setPlanPairing(pw, null), [setPlanPairing]);
  const handlePairPlan = useCallback((pw, act) => setPlanPairing(pw, act), [setPlanPairing]);

  const handleRepeatWorkout = useCallback((pw, weeks) => {
    if (!onCopyPlannedWorkout || !pw.date) return;
    weeklyDates(pw.date, weeks).forEach((day) => onCopyPlannedWorkout(pw, day));
  }, [onCopyPlannedWorkout]);

  const handleSelectActivity = (a) => {
    const id = a.id || a._id;
    if (id) setOptimisticSelectedId(String(id));
    if (onSelectActivity) onSelectActivity(a);
  };

  const [direction, setDirection] = useState(0); // -1 = going back, 1 = going forward
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Phone landscape fullscreen mounts the day list after the desktop grid, so
  // the portrait "open on today" effect never sees it.
  useEffect(() => {
    if (!isFullscreen || !isPhoneLandscape) return undefined;
    const t = setTimeout(() => scrollToTodayCard(), 60);
    return () => clearTimeout(t);
  }, [isFullscreen, isPhoneLandscape, scrollToTodayCard]);

  useEffect(() => {
    if (!isFullscreen || !isPhoneLandscape || mobileTab !== 'charts') return;
    scrollMobileToTop('auto');
  }, [isFullscreen, isPhoneLandscape, mobileTab, scrollMobileToTop]);

  const filteredActivities = useMemo(() => {
    // Deduped first. The week summary sums this list, and one session that
    // reached the app twice — a Strava sync plus the Training created by
    // adding lactate — would otherwise be counted twice in both the hours and
    // the TSS. Same function the day rows and the planner use, so a week's
    // total agrees with the days it is made of.
    let list = dedupeCalendarActivities(activities);
    if (categoryFilter && categoryFilter !== 'all') {
      list = list.filter(a => a.category === categoryFilter);
    }
    return list;
  }, [activities, categoryFilter]);

  const filteredPlannedWorkouts = useMemo(() => {
    let list = plannedWorkouts;
    if (categoryFilter && categoryFilter !== 'all') {
      list = list.filter((pw) => pw.category === categoryFilter);
    }
    return list;
  }, [plannedWorkouts, categoryFilter]);

  const activitiesByDay = useMemo(() => {
    const map = new Map();
    filteredActivities.forEach(act => {
      const dateValue = act.date || act.timestamp || act.startDate || act.start_time;
      if (!dateValue) {
        console.warn('Activity missing date:', act);
        return;
      }
      const d = new Date(dateValue);
      if (isNaN(d.getTime())) {
        console.warn('Invalid date for activity:', { act, dateValue, parsed: d });
        return;
      }
      // Use local date string instead of ISO to avoid timezone offset issues
      const key = getLocalDateString(d);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(act);
    });
    // Sort each day's activities chronologically (earliest first) so that the
    // pairing logic always claims the FIRST activity of the day for that sport,
    // matching the user's expectation. Without this the API's newest-first order
    // would cause the LATEST same-sport activity to be paired instead.
    map.forEach((arr) => arr.sort(compareActivitiesChronologically));
    return map;
  }, [filteredActivities]);

  // Map planned workouts by local date string. Honours the same sport +
  // category filters as activities.
  const plannedByDay = useMemo(() => {
    const map = new Map();
    filteredPlannedWorkouts.forEach(pw => {
      if (!pw.date) return;
      // date is stored as YYYY-MM-DD string — use as-is (no timezone conversion needed)
      const key = String(pw.date).slice(0, 10);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(pw);
    });
    map.forEach((arr, key) => map.set(key, sortPlannedWorkoutsForDay(arr)));
    return map;
  }, [filteredPlannedWorkouts]);

  // `rectOrEvent` can be a DOMRect (from WeekActivityCard) or a React event (from month-view inline buttons)
  const handleActivityClick = (a, rectOrEvent) => {
    if (onActivityClick) {
      const el = rectOrEvent instanceof Element ? rectOrEvent : null;
      onActivityClick(a, el);
    } else {
      const actDate = a.date || a.timestamp || a.startDate || a.start_time;
      const dayKey = actDate ? getLocalDateString(new Date(actDate)) : null;
      const dayPws = dayKey ? (plannedByDay.get(dayKey) || []) : [];
      const dayActs = dayKey ? (activitiesByDay.get(dayKey) || [a]) : [a];
      const matchPw = plannedForActivity(dayPws, dayActs, a);
      setActivityModal({ activity: a, plannedWorkout: matchPw });
    }
  };

  const renderMobileMiniCalMonth = (monthDate, variant = 'calendar') => {
    const gridDays = getCompactMonthDays(monthDate);
    const monthIdx = monthDate.getMonth();
    const monthYear = monthDate.getFullYear();
    const dotColors = { run: '#f97316', bike: '#3b82f6', swim: '#06b6d4', elliptical: '#a855f7', other: '#8b5cf6' };

    return (
      <div className="grid grid-cols-7">
        {gridDays.map((dayDate) => {
          const key = getLocalDateString(dayDate);
          const isCurrentMonth = dayDate.getMonth() === monthIdx && dayDate.getFullYear() === monthYear;
          const isToday = isSameDay(dayDate, new Date());
          const isSelected = variant === 'calendar' && key === selectedMobileDay;
          const acts = activitiesByDay.get(key) || [];
          const planned = plannedByDay.get(key) || [];
          const dots = [...new Set(acts.map((a) => {
            const s = (a.sport || '').toLowerCase();
            if (s.includes('run') || s.includes('walk')) return 'run';
            if (s.includes('ride') || s.includes('bike') || s.includes('cycl') || s.includes('virtual')) return 'bike';
            if (s.includes('swim')) return 'swim';
            if (s.includes('elliptical') || s.includes('cross-trainer') || s.includes('crosstrainer')) return 'elliptical';
            return 'other';
          }))].slice(0, 3);
          const hasPlanOnly = planned.length > 0 && acts.length === 0;
          const isSunday = dayDate.getDay() === 0;
          const weekKey = startOfWeek(dayDate).toISOString().slice(0, 10);

          return (
            <button
              key={`${monthYear}-${monthIdx}-${key}`}
              onClick={() => {
                if (variant === 'charts') {
                  const targetMonth = new Date(dayDate.getFullYear(), dayDate.getMonth(), 1);
                  setAnchorDate(targetMonth);
                  setSelectedMobileDay(key);
                  setMobileTab('calendar');
                  setShowMiniCal(true);
                  isAutoScrollingRef.current = true;
                  pinnedDayRef.current = key;
                  setTimeout(() => {
                    const el = dayRefs.current[key];
                    if (el) scrollToEl(el);
                    setTimeout(() => { isAutoScrollingRef.current = false; }, 700);
                  }, 150);
                  return;
                }
                if (!isCurrentMonth) {
                  setAnchorDate(new Date(dayDate.getFullYear(), dayDate.getMonth(), 1));
                }
                setSelectedMobileDay(key);
                isAutoScrollingRef.current = true;
                pinnedDayRef.current = isSunday && weekSummaryRefs.current[weekKey] ? `week:${weekKey}` : key;
                setTimeout(() => {
                  const targetEl = (isSunday && weekSummaryRefs.current[weekKey])
                    ? weekSummaryRefs.current[weekKey]
                    : dayRefs.current[key];
                  scrollToEl(targetEl);
                  setTimeout(() => { isAutoScrollingRef.current = false; }, 700);
                }, isCurrentMonth ? 50 : 150);
              }}
              className="flex flex-col items-center py-px touch-manipulation"
              style={{ WebkitTapHighlightColor: 'transparent' }}
            >
              <span className={`w-6 h-6 flex items-center justify-center text-[11px] font-semibold rounded-full transition-all ${
                isToday && isSelected ? 'bg-primary text-white ring-2 ring-primary/30 ring-offset-1' :
                isToday ? 'bg-primary text-white' :
                isSelected ? 'bg-gray-200 text-gray-900' :
                isCurrentMonth ? 'text-gray-700' : 'text-gray-400'
              }`}>
                {dayDate.getDate()}
              </span>
              {renderMiniPeriodBar(key)}
              <div className="flex gap-0.5 h-1 mt-px items-center">
                {hasPlanOnly && <span className="w-1 h-1 rounded-full bg-gray-300" />}
                {dots.map((sport, si) => (
                  <span key={si} className="w-1 h-1 rounded-full" style={{ backgroundColor: dotColors[sport] }} />
                ))}
                {isSunday && isCurrentMonth && (
                  <span className="w-1 h-1 rounded-full" style={{ backgroundColor: '#8b5cf6' }} />
                )}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  // Deep-link mode: when called via push-notification deep-link the parent
  // sets `autoOpenSelectedActivity` so we open ActivityFullModal the moment
  // the activity is found in the loaded list. Only fires once per selected
  // id so navigating elsewhere afterwards doesn't reopen the modal.
  useEffect(() => {
    if (!autoOpenSelectedActivity) return;
    if (!effectiveSelectedId || activities.length === 0) return;
    if (autoOpenedIdRef.current === effectiveSelectedId) return;
    const match = activities.find(a => {
      const id = a.id || a._id;
      return String(id) === String(effectiveSelectedId);
    });
    if (!match) return;
    const actDate = match.date || match.timestamp || match.startDate || match.start_time;
    const dayKey  = actDate ? getLocalDateString(new Date(actDate)) : null;
    const dayPws  = dayKey ? (plannedByDay.get(dayKey) || []) : [];
    const dayActs = dayKey ? (activitiesByDay.get(dayKey) || [match]) : [match];
    const matchPw = plannedForActivity(dayPws, dayActs, match);
    setActivityModal({ activity: match, plannedWorkout: matchPw });
    autoOpenedIdRef.current = effectiveSelectedId;
  }, [autoOpenSelectedActivity, effectiveSelectedId, activities, plannedByDay, activitiesByDay]);

  // Auto-rename activities when they get paired with a planned workout
  const autoRenamedRef = useRef(new Set()); // track activity IDs already renamed this session
  const autoCategorizedRef = useRef(new Set()); // and which ones we've also tagged
  useEffect(() => {
    if (!plannedWorkouts.length || !filteredActivities.length) return;
    plannedByDay.forEach((pws, dateKey) => {
      const acts = activitiesByDay.get(dateKey) || [];
      if (!acts.length) return;
      const { pwToAct } = pairPlannedWithActivities(pws, acts);
      pwToAct.forEach((act, pwId) => {
        const pw = pws.find(p => String(p._id) === pwId);
        if (!pw) return;
        const actId = String(act.id || act._id || '');
        if (!actId) return;

        // ── 1. Title auto-rename (existing behaviour) ──
        const needsTitle = !!pw.title && !act.titleManual && !autoRenamedRef.current.has(actId);
        // ── 2. Category propagation (new) — copy planned category to the
        //      paired activity once, only when the activity has no category
        //      set yet. The flag is per-session so a manual unset isn't
        //      auto-re-applied.
        const needsCategory = !!pw.category && !act.category && !autoCategorizedRef.current.has(actId);

        if (!needsTitle && !needsCategory) return;
        if (needsTitle) autoRenamedRef.current.add(actId);
        if (needsCategory) autoCategorizedRef.current.add(actId);
        const newTitle = needsTitle ? pw.title : undefined;
        const newCategory = needsCategory ? pw.category : undefined;
        // Fire-and-forget API patch
        (async () => {
          try {
            if (act.type === 'strava' || act.stravaId) {
              const { updateStravaActivity } = await import('../../services/api.js');
              const rawId = String(act.stravaId || act.id || '').replace(/^strava-/, '');
              const payload = {};
              if (newTitle != null) payload.title = newTitle;
              if (newCategory != null) payload.category = newCategory;
              // athleteId matters here: without it the server looks the
              // activity up under the requester, so a coach propagating a
              // category onto an athlete's ride got "not found" for every one.
              await updateStravaActivity(rawId, payload, athleteId || null);
            } else if (act.type === 'polar' || act.type === 'coros' || act.source === 'polar' || act.source === 'coros'
                || /^(polar|coros)-/.test(String(act.id || ''))) {
              const { updateWatchActivity } = await import('../../services/api.js');
              const source = act.source === 'coros' || act.type === 'coros' || String(act.id || '').startsWith('coros-') ? 'coros' : 'polar';
              const rawId = String(act.watchId || act.sourceId || act.id || '').replace(/^(polar|coros)-/, '');
              const payload = {};
              if (newTitle != null) payload.title = newTitle;
              if (newCategory != null) payload.category = newCategory;
              await updateWatchActivity(source, rawId, payload, athleteId || null);
            } else if (act.type === 'garmin' || act.source === 'garmin' || act.garminId
                || String(act.id || '').startsWith('garmin-')) {
              const { updateGarminActivity } = await import('../../services/api.js');
              const rawId = String(act.garminId || act.id || '').replace(/^garmin-/, '');
              const payload = {};
              if (newTitle != null) payload.title = newTitle;
              if (newCategory != null) payload.category = newCategory;
              await updateGarminActivity(rawId, payload, athleteId || null);
            } else if (act.type === 'fit' || act.source === 'fit'
                || String(act.id || '').startsWith('fit-')) {
              // Strictly fit-sourced only — the old `|| act._id` catch-all sent
              // Garmin/Apple activity ids to the FIT endpoint, a guaranteed 404
              // on every calendar load.
              const { updateFitTraining } = await import('../../services/api.js');
              const rawId = String(act._id || act.id || '').replace(/^fit-/, '');
              const payload = {};
              if (newTitle != null) payload.titleManual = newTitle;
              if (newCategory != null) payload.category = newCategory;
              await updateFitTraining(rawId, payload, athleteId || null);
            }
            // Notify the in-memory list + emit the standard events so every
            // dashboard / list re-renders with the new fields without a refetch.
            if (onActivityUpdate) {
              onActivityUpdate({
                ...act,
                ...(newTitle != null ? { titleManual: newTitle, title: newTitle } : {}),
                ...(newCategory != null ? { category: newCategory } : {}),
              });
            }
            try {
              const evtId = String(act.id || act._id || '');
              if (newTitle != null) window.dispatchEvent(new CustomEvent('activityTitleUpdated', { detail: { id: evtId, title: newTitle } }));
              if (newCategory != null) window.dispatchEvent(new CustomEvent('activityCategoryUpdated', { detail: { id: evtId, category: newCategory } }));
            } catch { /* ignore */ }
          } catch (err) {
            // A 404 means this activity is not there to update — a stale row in
            // the cached calendar, or one that has since been removed. Retrying
            // cannot fix it, and this effect reruns on every render, so the
            // request repeated for as long as the page stayed open. Leave the
            // flag set: the attempt is over.
            //
            // Anything else — offline, a timeout, a 500 — may well work next
            // time, so those still clear the flag and retry.
            const status = err?.response?.status;
            if (status === 404 || status === 403) return;
            if (needsTitle) autoRenamedRef.current.delete(actId);
            if (needsCategory) autoCategorizedRef.current.delete(actId);
          }
        })();
      });
    });
  }, [activitiesByDay, plannedByDay, filteredActivities, plannedWorkouts, onActivityUpdate]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => {
    if (view === 'week' && !isMobile) {
      const start = startOfWeek(anchorDate);
      return Array.from({ length: 7 }).map((_, i) => addDays(start, i));
    }
    return getCompactMonthDays(anchorDate);
  }, [view, anchorDate, isMobile]);

  // Mobile day list: up to the end of the month after the header's, so there is
  // always more to scroll into (the header follows via the scroll spy).
  const mobileCalendarListDays = useMemo(() => {
    if (!isMobile) {
      return days.filter((d) => d.getMonth() === anchorDate.getMonth());
    }
    return listDays(listStartFor(anchorDate, scrolledList), anchorDate);
  }, [anchorDate, scrolledList, isMobile, days]);

  // Fullscreen: 16 weeks starting 2 weeks before anchor
  const fullscreenWeeks = useMemo(() => {
    if (isMobile) return [];
    const anchorWeekStart = startOfWeek(anchorDate);
    const start = addDays(anchorWeekStart, -6 * 7); // 6 weeks back from anchor
    return Array.from({ length: 24 }, (_, i) => {   // 24 total = 6 back + 18 forward
      const wStart = addDays(start, i * 7);
      return Array.from({ length: 7 }, (_, j) => addDays(wStart, j));
    });
  }, [anchorDate, isMobile]);

  // Mobile: 10 weeks starting 1 week before anchor
  const mobileWeeks = useMemo(() => {
    if (!isMobile) return [];
    const anchorWeekStart = startOfWeek(anchorDate);
    const start = addDays(anchorWeekStart, -1 * 7);
    return Array.from({ length: 10 }, (_, i) => {
      const wStart = addDays(start, i * 7);
      return Array.from({ length: 7 }, (_, j) => addDays(wStart, j));
    });
  }, [anchorDate, isMobile]);

  const prev = () => {
    setDirection(-1);
    if (isFullscreen) {
      setAnchorDate(d => addDays(d, -4 * 7)); // jump 4 weeks back in fullscreen
    } else if (isMobile && view === 'week') {
      setAnchorDate(d => addDays(d, -7));
    } else if (view === 'week' && !isMobile) {
      setAnchorDate(d => addDays(d, -7));
    } else {
      setAnchorDate(d => new Date(d.getFullYear(), d.getMonth()-1, 1));
    }
  };
  const next = () => {
    setDirection(1);
    if (isFullscreen) {
      setAnchorDate(d => addDays(d, 4 * 7)); // jump 4 weeks forward in fullscreen
    } else if (isMobile && view === 'week') {
      setAnchorDate(d => addDays(d, 7));
    } else if (view === 'week' && !isMobile) {
      setAnchorDate(d => addDays(d, 7));
    } else {
      setAnchorDate(d => new Date(d.getFullYear(), d.getMonth()+1, 1));
    }
  };
  const today = () => setAnchorDate(new Date());

  // Swipe left/right on the mini-calendar grid to navigate months
  const calSwipeTouchRef = useRef({ x: 0, y: 0 });
  const handleCalSwipeStart = (e) => {
    const t = e.touches[0];
    calSwipeTouchRef.current = { x: t.clientX, y: t.clientY };
  };
  const handleCalSwipeEnd = (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - calSwipeTouchRef.current.x;
    const dy = t.clientY - calSwipeTouchRef.current.y;
    // Only fire if horizontal movement dominates and exceeds 40px threshold
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) next(); else prev();
    }
  };

  const miniCalScrollMonths = useMemo(() => {
    const center = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    return [addMonths(center, -1), center, addMonths(center, 1)];
  }, [anchorDate]);

  const miniCalViewportRows = useMemo(
    () => Math.ceil(getCompactMonthDays(anchorDate).length / 7),
    [anchorDate],
  );

  // Keep the scroll stack centred on the middle (current) month panel.
  useLayoutEffect(() => {
    if (!isMobile) return;
    const calVisible = (mobileTab === 'calendar' && showMiniCal) || (mobileTab === 'charts' && showMiniCalCharts);
    if (!calVisible) return;
    const el = miniCalScrollRef.current;
    const center = miniCalCenterPanelRef.current;
    if (center) setMiniCalPanelHeight(center.offsetHeight);
    if (!el?.children?.[0]) return;
    miniCalScrollLockRef.current = true;
    miniCalGestureRef.current = false;
    // Snapping and momentum both pull the grid back to the month it was on, so
    // they are off while it is centred.
    el.style.scrollSnapType = 'none';
    el.style.overflowY = 'hidden';
    el.scrollTop = el.children[0].offsetHeight;
    requestAnimationFrame(() => {
      el.style.scrollSnapType = 'y mandatory';
      el.style.overflowY = '';
      miniCalScrollLockRef.current = false;
    });
  }, [anchorDate, isMobile, mobileTab, showMiniCal, showMiniCalCharts]);

  // Only a finger (or wheel) on the grid changes the month: the grid also
  // scrolls when it is re-centred, and that used to count as a swipe back.
  const handleMiniCalScroll = useCallback(() => {
    if (miniCalScrollLockRef.current || !miniCalGestureRef.current) return;
    const el = miniCalScrollRef.current;
    if (!el || el.children.length < 3) return;
    if (miniCalScrollTimerRef.current) clearTimeout(miniCalScrollTimerRef.current);
    miniCalScrollTimerRef.current = setTimeout(() => {
      if (miniCalScrollLockRef.current || !miniCalGestureRef.current) return;
      const prevH = el.children[0].offsetHeight;
      const curH = el.children[1].offsetHeight;
      const st = el.scrollTop;
      if (st <= 12) {
        setDirection(-1);
        setAnchorDate((d) => addMonths(d, -1));
      } else if (st > prevH + 12 && st >= Math.min(prevH + curH, el.scrollHeight - el.clientHeight) - 12) {
        setDirection(1);
        setAnchorDate((d) => addMonths(d, 1));
      }
    }, 100);
  }, []);

  useEffect(() => () => {
    if (miniCalScrollTimerRef.current) clearTimeout(miniCalScrollTimerRef.current);
  }, []);

  // Fullscreen infinite scroll: restore scroll position after prepending past weeks
  useLayoutEffect(() => {
    if (pendingScrollRestore.current && fullscreenScrollRef.current) {
      const { prevScrollHeight } = pendingScrollRestore.current;
      const newScrollHeight = fullscreenScrollRef.current.scrollHeight;
      fullscreenScrollRef.current.scrollTop += (newScrollHeight - prevScrollHeight);
      pendingScrollRestore.current = null;
    }
  }, [anchorDate]);

  // Scroll handler for fullscreen: auto-extend when near top or bottom
  const handleFullscreenScroll = useCallback(() => {
    if (!fullscreenScrollRef.current || pendingScrollRestore.current) return;
    const { scrollTop, scrollHeight, clientHeight } = fullscreenScrollRef.current;

    if (scrollTop < 400) {
      // Near top → prepend 4 past weeks, then restore scroll position
      pendingScrollRestore.current = { prevScrollHeight: scrollHeight };
      setAnchorDate(d => addDays(d, -4 * 7));
    } else if (scrollTop + clientHeight > scrollHeight - 400) {
      // Near bottom → append 4 future weeks (no position restore needed)
      setAnchorDate(d => addDays(d, 4 * 7));
    }
  }, []);

  // Weekly summary (last 4 weeks)
  // Weekly summary only for weeks currently visible in the calendar grid
  // In week view, show only the current week
  const weeklySummary = useMemo(() => {
    void tssRecalcTick; // bust cache when per-workout TSS mode changes
    if (!days || days.length === 0) return [];

    let visibleWeekKeys;
    if (view === 'week') {
      const currentWeekStart = startOfWeek(anchorDate);
      visibleWeekKeys = new Set([currentWeekStart.toISOString().slice(0,10)]);
    } else {
      visibleWeekKeys = new Set(days.map(d => startOfWeek(d).toISOString().slice(0,10)));
      fullscreenWeeks.forEach(wk => visibleWeekKeys.add(startOfWeek(wk[0]).toISOString().slice(0,10)));
      mobileWeeks.forEach(wk => visibleWeekKeys.add(startOfWeek(wk[0]).toISOString().slice(0,10)));
      if (isMobile) {
        mobileCalendarListDays.forEach((d) => visibleWeekKeys.add(startOfWeek(d).toISOString().slice(0, 10)));
      }
    }

    // Get FTP and threshold pace from user profile — used by resolveActivityTss
    const summary = filteredActivities.reduce((acc, act) => {
      // Every date spelling, not just `date`. Strava activities carry
      // startDate and FIT ones timestamp, and this read only `date` — so those
      // were dropped from the week entirely, taking their time and their TSS
      // with them. It showed as 24.1h / 1281 TSS against the dashboard's
      // 25h27m / 1425 for the same seven days, with nothing to say which was
      // right. Same fallback chain the rest of the app uses.
      const rawDate = act.date || act.startDate || act.start_date || act.timestamp;
      const actDate = rawDate ? new Date(rawDate) : null;
      if (!actDate || isNaN(actDate.getTime())) return acc;
      const weekStart = startOfWeek(actDate);
      const key = weekStart.toISOString().slice(0,10);
      if (!visibleWeekKeys.has(key)) return acc; // skip weeks not visible now

      if (!acc[key]) {
        acc[key] = {
          weekStart,
          totalSeconds: 0,
          runSeconds: 0,
          bikeSeconds: 0,
          swimSeconds: 0,
          strengthSeconds: 0,
          distanceRun: 0,
          distanceBike: 0,
          distanceSwim: 0,
          tssRun: 0,
          tssBike: 0,
          tssSwim: 0,
          tssStrength: 0,
          totalTSS: 0,
          // How many sessions this total is made of. The dashboard shows its
          // own count and the two have been disagreeing on hours and TSS with
          // nothing on screen to say why — a count separates "a session is
          // missing" from "a session scored zero", which need different fixes.
          sessionCount: 0,
          hasTss: false
        };
      }

      const entry = acc[key];
      const sport = (act.sport || act.sport_type || act.type || '').toLowerCase();
      // completedSecs, not a local chain. This one was missing elapsed_time
      // and durationSeconds, so an activity carrying only those contributed
      // zero to the week's hours — silently, since it still contributed its
      // TSS. That is why the calendar read 24.1h against the dashboard's
      // 25h28m for the same seven days.
      const duration = completedSecs(act);
      const distance = Number(act.distance || 0);

      // The real user, not the profile. options.user is what
      // getActivityTssDisplayMode reads to decide power / hr / manual, and
      // passing the profile in its place meant this sum could score an
      // activity by a different mode than the one the athlete picked on it —
      // including zero, where the rest of the app shows a number.
      const tssVal = resolveActivityTss(act, userProfile, { user: user || userProfile });

      entry.totalSeconds += duration;
      entry.sessionCount += 1;
      if (sport.includes('run') || sport.includes('walk') || sport.includes('hike')) {
        entry.runSeconds += duration;
        entry.distanceRun += distance;
        if (!isNaN(tssVal) && tssVal > 0) {
          entry.tssRun += tssVal;
          entry.totalTSS += tssVal;
        }
      } else if (sport.includes('swim')) {
        entry.swimSeconds += duration;
        entry.distanceSwim += distance;
        if (!isNaN(tssVal) && tssVal > 0) {
          entry.tssSwim += tssVal;
          entry.totalTSS += tssVal;
        }
      } else if (sport.includes('ride') || sport.includes('cycl') || sport.includes('bike')) {
        entry.bikeSeconds += duration;
        entry.distanceBike += distance;
        if (!isNaN(tssVal) && tssVal > 0) {
          entry.tssBike += tssVal;
          entry.totalTSS += tssVal;
        }
      } else if (
        sport.includes('strength') || sport.includes('gym') || sport.includes('weight') ||
        sport.includes('crossfit') || sport.includes('workout') || sport.includes('yoga') ||
        sport.includes('pilates') || sport.includes('hiit') || sport.includes('elliptical') ||
        sport.includes('rowing') || sport.includes('alpineski') || sport.includes('nordicski') ||
        sport.includes('iceskate') || sport.includes('inlineskate') || sport.includes('skateboard') ||
        sport.includes('soccer') || sport.includes('football') || sport.includes('basketball') ||
        sport.includes('tennis') || sport.includes('volleyball') || sport.includes('handball') ||
        sport.includes('boxing') || sport.includes('martial') || sport.includes('climbing')
      ) {
        entry.strengthSeconds += duration;
        if (!isNaN(tssVal) && tssVal > 0) {
          entry.tssStrength += tssVal;
          entry.totalTSS += tssVal;
        }
      } else if (!isNaN(tssVal) && tssVal > 0) {
        entry.totalTSS += tssVal;
      }
      if (!isNaN(tssVal) && tssVal > 0) {
        entry.hasTss = true;
      }
      return acc;
    }, {});

    // Planned totals per week
    const plannedByWeek = {};
    filteredPlannedWorkouts.forEach(pw => {
      if (!pw.date) return;
      const d = new Date(pw.date);
      if (isNaN(d.getTime())) return;
      const weekStart = startOfWeek(d);
      const key = weekStart.toISOString().slice(0, 10);
      // Only count weeks the calendar is currently rendering — keeps the
      // summary fast and matches what the user can see.
      if (!visibleWeekKeys.has(key)) return;
      if (!plannedByWeek[key]) plannedByWeek[key] = { weekStart, plannedSeconds: 0, plannedTSS: 0 };
      const secs = plannedWorkoutDurationSecs(pw);
      plannedByWeek[key].plannedSeconds += secs;
      plannedByWeek[key].plannedTSS += Number(pw.targetTss || 0);
    });

    // Seed empty summary entries for visible weeks that have ONLY planned
    // workouts (no activities yet). Without this, future weeks render no
    // weekly-summary column at all even when plans exist.
    Object.keys(plannedByWeek).forEach(key => {
      if (!summary[key]) {
        summary[key] = {
          weekStart: plannedByWeek[key].weekStart,
          totalSeconds: 0,
          runSeconds: 0, bikeSeconds: 0, swimSeconds: 0, strengthSeconds: 0,
          distanceRun: 0, distanceBike: 0, distanceSwim: 0,
          tssRun: 0, tssBike: 0, tssSwim: 0, tssStrength: 0,
          totalTSS: 0, hasTss: false,
        };
      }
    });

    const sorted = Object.values(summary)
      .sort((a, b) => b.weekStart - a.weekStart);

    // Add comparison with previous week + planned totals
    return sorted.map((week, index) => {
      const prevWeek = index < sorted.length - 1 ? sorted[index + 1] : null;
      let volumeChange = null;
      if (prevWeek) {
        if (week.totalSeconds > prevWeek.totalSeconds) volumeChange = 'up';
        else if (week.totalSeconds < prevWeek.totalSeconds) volumeChange = 'down';
        else volumeChange = 'same';
      }
      const wk = week.weekStart.toISOString().slice(0, 10);
      return {
        ...week,
        volumeChange,
        prevWeekTotalSeconds: prevWeek?.totalSeconds || null,
        plannedSeconds: plannedByWeek[wk]?.plannedSeconds || 0,
        plannedTSS: plannedByWeek[wk]?.plannedTSS || 0,
      };
    });
  }, [
    filteredActivities,
    filteredPlannedWorkouts,
    days,
    mobileCalendarListDays,
    fullscreenWeeks,
    mobileWeeks,
    userProfile,
    user,
    view,
    anchorDate,
    isMobile,
    tssRecalcTick,
  ]);

  const formatHours = (seconds) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    // h:mm, not a decimal hour. "24.1h" needs converting in your head before
    // it can be compared with the 25h28m the dashboard prints, and a tenth of
    // an hour is six minutes — precision the number does not really carry.
    const total = Math.round(Number(seconds) / 60);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };

  const formatKm = (meters) => {
    if (!meters || isNaN(meters)) return '0 km';
    if (user) {
      return formatDistanceForUser(meters, user);
    }
    // Fallback to metric
    return `${(meters / 1000).toFixed(1)} km`;
  };

  // Fullscreen on a phone keeps the day list: it scrolls and a training opens
  // on tap. The desktop week grid is only for a real wide screen.
  const showMobileCalendar = isMobile || (isFullscreen && isPhoneLandscape);

  const calendarContent = (
    // overflow-x-clip rather than overflow-hidden: the header below sticks to
    // the top of the page's scroller, and an `overflow: hidden` ancestor would
    // make it stick to a box that never scrolls — i.e. not stick at all. Clip
    // still trims the grid to the card's rounded corners.
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }} className={`${isFullscreen ? `fixed inset-0 z-[9998] bg-white flex flex-col overflow-hidden ${showMobileCalendar ? 'pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)]' : 'p-4 md:p-5'}` : (isMobile ? 'bg-white' : 'bg-white rounded-2xl border border-gray-200 shadow-sm p-4 md:p-5 mb-4 md:mb-6 overflow-x-clip')}`}>
      {/* Header — desktop only.
          The controls follow the grid down. A month of training is taller than
          the screen, and having to scroll back up to change the month or the
          view is what a header is for. The negative margins let it cover the
          card's own padding, so nothing slides through the gap. */}
      {!showMobileCalendar && (
      <div className={`${isPhoneLandscape ? 'flex flex-nowrap items-center gap-1.5 mb-2 overflow-x-auto [&_button]:!text-xs [&_button]:!px-2 [&_button]:!py-1' : 'flex flex-col sm:flex-row flex-wrap items-start sm:items-center justify-between gap-2 md:gap-3 mb-3 md:mb-4'} ${isFullscreen ? '' : 'sticky top-0 z-20 bg-white -mx-4 md:-mx-5 px-4 md:px-5 -mt-4 md:-mt-5 pt-4 md:pt-5 pb-2 border-b border-gray-100'}`}>
        <div className={`flex items-center gap-1.5 md:gap-2 ${isPhoneLandscape ? 'shrink-0' : ''}`}>
          <button
            onClick={prev}
            className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 shadow-sm transition-colors flex items-center justify-center"
            aria-label={t('toolbar.previous')}
          >
            <ChevronLeftIcon className="w-4 h-4 md:w-5 md:h-5" />
          </button>
          <button
            onClick={today}
            className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 shadow-sm transition-colors text-sm md:text-base"
          >
            {t('common:time.today')}
          </button>
          <button
            onClick={next}
            className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 shadow-sm transition-colors flex items-center justify-center"
            aria-label={t('common:actions.next')}
          >
            <ChevronRightIcon className="w-4 h-4 md:w-5 md:h-5" />
          </button>
        </div>
        {isFullscreen ? (
          <div className={`text-base md:text-lg lg:text-xl font-semibold text-gray-900 ${isPhoneLandscape ? 'shrink-0' : ''}`}>
            {(() => {
              const ws = startOfWeek(anchorDate);
              const we = addDays(addDays(ws, -2*7), 16*7 - 1);
              return `${ws.toLocaleDateString(getLocale('en-GB'),{month:'short',year:'numeric'})} – ${we.toLocaleDateString(getLocale('en-GB'),{month:'short',year:'numeric'})}`;
            })()}
          </div>
        ) : (
          <span className={isPhoneLandscape ? 'shrink-0' : undefined}>
            <MonthYearPicker
              date={anchorDate}
              onPick={setAnchorDate}
              label={anchorDate.toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' })}
            />
          </span>
        )}
        <div className={`flex items-center gap-1.5 md:gap-2 ${isPhoneLandscape ? 'shrink-0' : ''}`}>
          {/* Category filter */}
          <CalendarCategoryFilter value={categoryFilter} onChange={setCategoryFilter} activities={activities} />
          {!isFullscreen && !isPhoneLandscape && (
            <button
              onClick={() => setView('week')}
              className={`px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-sm md:text-base ${view==='week'?'bg-primary text-white border-primary hover:bg-primary-dark':'bg-white border-gray-200 hover:bg-gray-50 text-gray-700'}`}
            >
              {t('common:time.week')}
            </button>
          )}
          {!isFullscreen && !isPhoneLandscape && (
            <button
              onClick={() => setView('month')}
              className={`px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-sm md:text-base ${view==='month'?'bg-primary text-white border-primary hover:bg-primary-dark':'bg-white border-gray-200 hover:bg-gray-50 text-gray-700'}`}
            >
              {t('common:time.month')}
            </button>
          )}
          {onPeriodSave && (
            <button
              onClick={() => setPeriodEdit({ defaultDate: getLocalDateString(new Date()) })}
              title={t('toolbar.periodTitle')}
              className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-xs md:text-sm bg-white border-gray-200 hover:bg-gray-50 text-gray-700"
            >
              {t('toolbar.period')}
            </button>
          )}
          {/* An injury is something that happens to a week, like a camp or a
              race — it belongs with the other things you add to the calendar,
              not on a line of its own above it. */}
          {onLogInjury && (
            <button
              onClick={onLogInjury}
              title={t('toolbar.injuryTitle')}
              className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-xs md:text-sm bg-white border-amber-200 hover:bg-amber-50 text-amber-700"
            >
              {t('toolbar.injury')}
            </button>
          )}
          <button
            onClick={() => setMetricsDay(localCalendarDateKey(new Date()))}
            title={t('toolbar.metricsTitle')}
            className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-xs md:text-sm bg-white border-emerald-200 hover:bg-emerald-50 text-emerald-700"
          >
            {t('toolbar.metrics')}
          </button>
          <button
            onClick={() => setAddRaceOpen(true)}
            title={t('toolbar.raceTitle')}
            className="px-2 md:px-3 py-1 md:py-1.5 rounded-lg md:rounded-xl border shadow-sm transition-colors text-xs md:text-sm bg-white border-red-200 hover:bg-red-50 text-red-600"
          >
            {t('toolbar.race')}
          </button>
          <button
            onClick={() => setIsFullscreen(v => !v)}
            title={isFullscreen ? t('toolbar.exitFullscreen') : t('toolbar.fullscreen')}
            className="p-1.5 md:p-2 rounded-lg md:rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-500 shadow-sm transition-colors"
          >
            {isFullscreen ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" /></svg>
            )}
          </button>
        </div>
      </div>
      )}

      {/* Mobile: native app-style layout — mini calendar + scrollable day list */}
      {showMobileCalendar ? (
        <div className={isFullscreen ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain' : undefined}>
          {/* ── Sticky header: tab bar + calendar/charts nav ── */}
          <div ref={mobileStickyHeaderRef} className="sticky top-0 z-10 bg-white border-b border-gray-100 shadow-sm">
            {/* Tab switcher */}
            <div className="flex items-center gap-1 mx-3 mt-2 mb-2">
            <div className="flex flex-1 bg-gray-100 rounded-xl p-0.5">
              {[['calendar', t('mobile.tabs.calendar')], ['charts', t('mobile.tabs.charts')], ['planner', t('mobile.tabs.planner')]].map(([tab, label]) => (
                <button
                  key={tab}
                  onClick={() => {
                    if (tab === 'planner') { goToPlanner(); return; }
                    if (tab === 'charts') {
                      if (mobileTab === 'charts') scrollMobileToTop('smooth');
                      else setMobileTab('charts');
                      return;
                    }
                    scrollToTodayCard();
                  }}
                  className={`flex-1 py-1.5 text-sm font-semibold rounded-lg transition-all touch-manipulation ${mobileTab === tab ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
                  style={{ WebkitTapHighlightColor: 'transparent' }}
                >{label}</button>
              ))}
            </div>
            {isFullscreen && (
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                title={t('toolbar.exitFullscreen')}
                aria-label={t('toolbar.exitFullscreen')}
                className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg border border-gray-200 text-gray-500 active:bg-gray-50"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>
              </button>
            )}
            </div>

            {mobileTab === 'calendar' && (<>
              {/* ── Month nav + mini-cal toggle ── */}
              <div className="flex items-center justify-between px-3 mb-1">
                <button onClick={prev} className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation" style={{ WebkitTapHighlightColor: 'transparent' }}>
                  <ChevronLeftIcon className="w-5 h-5 text-gray-600" />
                </button>
                <button
                  onClick={() => { setPickerYear(anchorDate.getFullYear()); setShowMonthPicker(true); }}
                  className="flex items-center gap-1 text-sm font-bold text-primary uppercase tracking-wide touch-manipulation active:opacity-70"
                  style={{ WebkitTapHighlightColor: 'transparent' }}
                >
                  {anchorDate.toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' })}
                  <ChevronDownIcon className="w-3.5 h-3.5 text-primary/60" />
                </button>
                <div className="flex items-center gap-1">
                  <button onClick={next} className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation" style={{ WebkitTapHighlightColor: 'transparent' }}>
                    <ChevronRightIcon className="w-5 h-5 text-gray-600" />
                  </button>
                  <button
                    onClick={() => setShowMiniCal(v => !v)}
                    className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation transition-transform"
                    style={{ WebkitTapHighlightColor: 'transparent' }}
                    title={showMiniCal ? t('mobile.hideCalendar') : t('mobile.showCalendar')}
                  >
                    <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${showMiniCal ? '' : 'rotate-180'}`} />
                  </button>
                </div>
              </div>

              {/* ── Mini month grid (collapsible) ── */}
              {showMiniCal && (
                <div className="px-3 pb-2">
                  <div className="grid grid-cols-7 mb-0.5">
                    {['M','T','W','T','F','S','S'].map((d, i) => (
                      <div key={i} className="text-[10px] font-bold text-gray-400 text-center py-0.5">{d}</div>
                    ))}
                  </div>
                  <div
                    ref={miniCalScrollRef}
                    onScroll={handleMiniCalScroll}
                    onWheel={() => { miniCalGestureRef.current = true; }}
                    onTouchStart={(e) => { miniCalGestureRef.current = true; handleCalSwipeStart(e); }}
                    onTouchEnd={handleCalSwipeEnd}
                    className="overflow-y-auto overscroll-contain touch-pan-y"
                    style={{
                      maxHeight: miniCalPanelHeight > 0
                        ? `${miniCalPanelHeight}px`
                        : `${miniCalViewportRows * 38 + 4}px`,
                      scrollSnapType: 'y mandatory',
                      WebkitOverflowScrolling: 'touch',
                    }}
                  >
                    {miniCalScrollMonths.map((monthDate, i) => (
                      <div
                        key={`${monthDate.getFullYear()}-${monthDate.getMonth()}`}
                        ref={i === 1 ? miniCalCenterPanelRef : undefined}
                        className="snap-start snap-always"
                      >
                        {renderMobileMiniCalMonth(monthDate, 'calendar')}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>)}

            {mobileTab === 'charts' && (<>
              {/* ── Month nav + mini-cal toggle (matches Calendar tab) ── */}
              <div className="flex items-center justify-between px-3 mb-1">
                <button onClick={prev} className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation" style={{ WebkitTapHighlightColor: 'transparent' }}>
                  <ChevronLeftIcon className="w-5 h-5 text-gray-600" />
                </button>
                <button
                  onClick={() => { setPickerYear(anchorDate.getFullYear()); setShowMonthPicker(true); }}
                  className="flex items-center gap-1 text-sm font-bold text-primary uppercase tracking-wide touch-manipulation active:opacity-70"
                  style={{ WebkitTapHighlightColor: 'transparent' }}
                >
                  {anchorDate.toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' })}
                  <ChevronDownIcon className="w-3.5 h-3.5 text-primary/60" />
                </button>
                <div className="flex items-center gap-1">
                  <button onClick={next} className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation" style={{ WebkitTapHighlightColor: 'transparent' }}>
                    <ChevronRightIcon className="w-5 h-5 text-gray-600" />
                  </button>
                  <button
                    onClick={() => setShowMiniCalCharts(v => !v)}
                    className="p-1.5 rounded-full active:bg-gray-100 touch-manipulation transition-transform"
                    style={{ WebkitTapHighlightColor: 'transparent' }}
                    title={showMiniCalCharts ? t('mobile.hideCalendar') : t('mobile.showCalendar')}
                  >
                    <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${showMiniCalCharts ? '' : 'rotate-180'}`} />
                  </button>
                </div>
              </div>

              {/* ── Mini month grid (collapsed by default in Charts) ── */}
              {showMiniCalCharts && (
                <div className="px-3 pb-2">
                  <div className="grid grid-cols-7 mb-0.5">
                    {['M','T','W','T','F','S','S'].map((d, i) => (
                      <div key={i} className="text-[10px] font-bold text-gray-400 text-center py-0.5">{d}</div>
                    ))}
                  </div>
                  <div
                    ref={miniCalScrollRef}
                    onScroll={handleMiniCalScroll}
                    onWheel={() => { miniCalGestureRef.current = true; }}
                    onTouchStart={(e) => { miniCalGestureRef.current = true; handleCalSwipeStart(e); }}
                    onTouchEnd={handleCalSwipeEnd}
                    className="overflow-y-auto overscroll-contain touch-pan-y"
                    style={{
                      maxHeight: miniCalPanelHeight > 0
                        ? `${miniCalPanelHeight}px`
                        : `${miniCalViewportRows * 38 + 4}px`,
                      scrollSnapType: 'y mandatory',
                      WebkitOverflowScrolling: 'touch',
                    }}
                  >
                    {miniCalScrollMonths.map((monthDate, i) => (
                      <div
                        key={`${monthDate.getFullYear()}-${monthDate.getMonth()}`}
                        ref={i === 1 ? miniCalCenterPanelRef : undefined}
                        className="snap-start snap-always"
                      >
                        {renderMobileMiniCalMonth(monthDate, 'charts')}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Sub-controls: week/month view + chart type ── */}
              <div className="pb-2">
                <div className="flex items-center justify-center px-3 mb-2">
                  <div className="flex bg-gray-100 rounded-lg p-0.5 gap-0.5">
                    {[['month', t('common:time.month')], ['week', t('common:time.week')]].map(([v, lbl]) => (
                      <button key={v} onClick={() => setView(v)}
                        className={`px-3 py-0.5 text-xs font-semibold rounded-md transition-all touch-manipulation ${view === v ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
                        style={{ WebkitTapHighlightColor: 'transparent' }}
                      >{lbl}</button>
                    ))}
                  </div>
                  {view === 'week' && (
                    <span className="ml-2 text-[11px] font-medium text-gray-500">
                      {`${startOfWeek(anchorDate).toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' })} – ${addDays(startOfWeek(anchorDate), 6).toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' })}`}
                    </span>
                  )}
                </div>
                {/* Chart type switcher */}
                {!mobileChartsContent && (
                  <div className="flex gap-1.5 px-3">
                    {[['volume', t('mobile.charts.volume')], ['tss', 'TSS'], ['sports', t('mobile.charts.sports')]].map(([type, label]) => (
                      <button
                        key={type}
                        onClick={() => setChartType(type)}
                        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg border transition-all touch-manipulation ${chartType === type ? 'bg-primary text-white border-primary shadow-sm' : 'bg-white text-gray-500 border-gray-200 active:bg-gray-50'}`}
                        style={{ WebkitTapHighlightColor: 'transparent' }}
                      >{label}</button>
                    ))}
                  </div>
                )}
              </div>
            </>)}
          </div>

          {/* ── Calendar tab: day list (page scrolls) ──
              Swipe left/right on the list to flip months — same gesture as
              the mini grid above, so the user doesn't have to scroll back
              up to navigate when they're deep in a long day list. */}
          {mobileTab === 'calendar' && (
            <div
              ref={dayListRef}
              className="px-3 pt-2 pb-24"
              onTouchStart={handleCalSwipeStart}
              onTouchEnd={handleCalSwipeEnd}
            >
              {mobileCalendarListDays.map((dayDate, dayIdx) => {
                const key = getLocalDateString(dayDate);
                const acts = activitiesByDay.get(key) || [];
                const planned = plannedByDay.get(key) || [];
                const isToday = isSameDay(dayDate, new Date());
                const isSelected = key === selectedMobileDay;
                const isCurrentMonth = dayDate.getMonth() === anchorDate.getMonth() && dayDate.getFullYear() === anchorDate.getFullYear();
                const hasItems = acts.length > 0 || planned.length > 0;
                const dayNames = (() => { const wd = weekdayNames('short', 'en-GB'); return [wd[6], ...wd.slice(0, 6)]; })();
                const isSunday = dayDate.getDay() === 0;
                const weekKey = startOfWeek(dayDate).toISOString().slice(0, 10);
                const wkSummary = isSunday ? weeklySummary.find(w => w.weekStart.toISOString().slice(0, 10) === weekKey) : null;
                const showMonthHeader = dayIdx === 0
                  || dayDate.getMonth() !== mobileCalendarListDays[dayIdx - 1].getMonth()
                  || dayDate.getFullYear() !== mobileCalendarListDays[dayIdx - 1].getFullYear();
                return (
                  <React.Fragment key={key}>
                  {showMonthHeader && (
                    <div className="flex items-center gap-2 py-2 mt-1 mb-0.5">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-primary">
                        {dayDate.toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' })}
                      </span>
                      <div className="flex-1 h-px bg-gray-200" />
                    </div>
                  )}
                  <div
                    ref={el => { dayRefs.current[key] = el; }}
                    className={`mb-1.5 rounded-xl border overflow-hidden ${isSelected ? 'border-primary/40 shadow-sm' : isToday ? 'border-primary/20' : isCurrentMonth ? 'border-gray-100' : 'border-gray-100/80'}`}
                    style={mobileScrollMargin ? { scrollMarginTop: mobileScrollMargin } : undefined}
                    onClick={() => setSelectedMobileDay(key)}
                  >
                    {/* Period band(s) — colored stripe across the top */}
                    {renderPeriodBand(key, { height: 5, showLabel: true })}
                    {/* Race day — big badge */}
                    <div className="px-3">{renderRaceBadge(key, { big: true })}</div>
                    {/* Day header. The theme, when there is one, sits in front
                        of the night's resting HR, sleep and HRV. A new theme
                        is added from the + menu, not from a label in the row. */}
                    <div className={`flex items-center justify-between gap-2 px-3 py-2 ${isToday ? 'bg-primary/5' : 'bg-gray-50/80'}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-xs font-bold flex-shrink-0 ${isToday ? 'text-primary' : isCurrentMonth ? 'text-gray-400' : 'text-gray-300'}`}>{dayNames[dayDate.getDay()]}</span>
                        <span className={`text-base font-extrabold flex-shrink-0 ${isToday ? 'text-primary' : isCurrentMonth ? 'text-gray-800' : 'text-gray-500'}`}>{dayDate.getDate()}</span>
                        {isToday && <span className="text-[9px] bg-primary text-white px-1.5 py-0.5 rounded-full font-bold flex-shrink-0">{t('common:time.today')}</span>}
                        {renderDayThemeChip(key)}
                        {renderWellness(key, { className: 'min-w-0 overflow-hidden' })}
                      </div>
                      {(onPlanWorkout || onAddCompletedWorkout || onDayPlanSave) && (
                        onAddCompletedWorkout ? (
                          <div className="relative flex-shrink-0" onClick={e => e.stopPropagation()}>
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setAddCompletedDate(dayDate);
                              }}
                              className="w-6 h-6 flex items-center justify-center text-gray-300 active:text-primary text-lg leading-none touch-manipulation"
                              style={{ WebkitTapHighlightColor: 'transparent' }}
                            >+</button>
                          </div>
                        ) : (onPlanWorkout && onDayPlanSave) ? (
                          <button
                            onPointerDown={e => e.stopPropagation()}
                            onClick={e => { e.stopPropagation(); setAddMenuKey(k => (k === key ? null : key)); }}
                            className={`w-6 h-6 flex-shrink-0 flex items-center justify-center text-lg leading-none touch-manipulation ${addMenuKey === key ? 'text-primary' : 'text-gray-300'} active:text-primary`}
                            style={{ WebkitTapHighlightColor: 'transparent' }}
                            aria-label={t('mobile.addToDay')}
                          >+</button>
                        ) : onPlanWorkout ? (
                        <button
                          onClick={e => { e.stopPropagation(); onPlanWorkout(dayDate); }}
                          className="w-6 h-6 flex-shrink-0 flex items-center justify-center text-gray-300 active:text-primary text-lg leading-none touch-manipulation"
                          style={{ WebkitTapHighlightColor: 'transparent' }}
                        >+</button>
                        ) : (
                        <button
                          onClick={e => { e.stopPropagation(); setDayPlanEditDate(key); }}
                          className="w-6 h-6 flex-shrink-0 flex items-center justify-center text-gray-300 active:text-primary text-lg leading-none touch-manipulation"
                          style={{ WebkitTapHighlightColor: 'transparent' }}
                          aria-label={t('grid.addDayTheme')}
                        >+</button>
                        )
                      )}
                    </div>
                    {addMenuKey === key && onPlanWorkout && onDayPlanSave && !onAddCompletedWorkout && (
                      <div className="flex border-t border-gray-100 bg-white" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => { setAddMenuKey(null); onPlanWorkout(dayDate); }}
                          className="flex-1 px-3 py-2.5 text-left text-sm font-semibold text-gray-800 active:bg-gray-50"
                        >{t('addSheet.plan.title')}</button>
                        <button
                          type="button"
                          onClick={() => { setAddMenuKey(null); setDayPlanEditDate(key); }}
                          className="flex-1 px-3 py-2.5 text-left text-sm font-semibold text-gray-800 border-l border-gray-100 active:bg-gray-50"
                        >{t('addSheet.theme.title')}</button>
                      </div>
                    )}
                    {/* Content */}
                    {hasItems ? (
                      <div className="px-3 pb-2.5 pt-1.5 flex flex-col gap-1.5">
                        {(() => {
                          // Use the shared pairPlannedWithActivities() so we get:
                          // 1) completedTrainingId respected (explicit links win)
                          // 2) greedy first-match on sport for the rest
                          // 3) consistent key logic with the rest of the calendar
                          const { items: dayItems } = buildChronologicalDayItems(planned, acts, pairPlannedWithActivities);

                          return (
                            <>
                              {dayItems.map((item, pi) => {
                                if (item.kind === 'activity') {
                                  const a = item.act;
                                  const activityId = a.id || a._id;
                                  const isActSelected = effectiveSelectedId && String(activityId) === String(effectiveSelectedId);
                                  const color = activityAccentColor(a, getCategory);
                                  const title = a.title || a.name || a.originalFileName || t('activityFallback');
                                  const statsLine = activityCompletedStats(a, userProfile);
                                  const actBars = activityProfileBars(a);
                                  // No hover on a phone, so the card itself has to carry the blood.
                                  const actLa = sessionLactateDisplay(a, actBars);
                                  return (
                                    <button key={`act-${pi}`}
                                      onClick={e => { e.stopPropagation(); const r = e.currentTarget?.getBoundingClientRect() || null; handleActivityClick(a, r); }}
                                      className={`relative w-full text-left flex flex-col gap-1 px-3 py-2.5 rounded-xl border transition-all touch-manipulation ${isActSelected ? 'bg-primary/10 border-primary/30' : 'bg-white border-gray-100 active:bg-gray-50'}`}
                                      style={{ borderLeftColor: color, borderLeftWidth: 4, WebkitTapHighlightColor: 'transparent' }}>
                                      {activityCommentCount(a, commentCounts) > 0 && (
                                        <span className="absolute bottom-1.5 right-2 pointer-events-none">
                                          <CommentBadge count={activityCommentCount(a, commentCounts)} />
                                        </span>
                                      )}
                                      <div className="flex items-center gap-2 min-w-0">
                                        <SportIcon sport={a.sport} className="w-5 h-5 flex-shrink-0" />
                                        <span className="text-sm font-bold text-gray-800 flex-1 truncate min-w-0">{title}</span>
                                        {a.category && (
                                          <span
                                            className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-md flex-shrink-0 font-bold border leading-none"
                                            style={catBadgeStyle(a.category)}
                                            title={catLabel(a.category)}
                                          >
                                            {catLabel(a.category)}
                                          </span>
                                        )}
                                      </div>
                                      {a.description && (
                                        <div
                                          className="text-[12px] leading-snug text-gray-500 pl-7"
                                          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                                        >
                                          {a.description}
                                        </div>
                                      )}
                                      {statsLine && (
                                        <div className="text-[12px] text-gray-600 font-semibold pl-7 truncate tabular-nums">
                                          {statsLine}
                                        </div>
                                      )}
                                      {/* No truncate: an ellipsis would eat the readings at the end of the
                                          set, which is the loss this line exists to stop. */}
                                      {actLa.line && (
                                        <div className="text-[12px] font-semibold pl-7 leading-snug tabular-nums" style={{ color: LACTATE_INK }}>
                                          {actLa.line}
                                        </div>
                                      )}
                                      {actBars && (
                                        <CardProfileBand bleed="-mx-3 -mb-2.5">
                                          <ActivityMiniChart bars={actBars} color={color} height={22} lactate={actLa.marks} chartWidthPx={320} />
                                        </CardProfileBand>
                                      )}
                                    </button>
                                  );
                                }

                                const pw = item.pw;
                                const act = item.act;
                                const pwSport = (pw.sport || 'bike').toLowerCase();
                                const planColor = SPORT_PLAN_COLORS[pwSport] || 'var(--lc-brand-ink-2)';
                                const pwCategory = plannedEffectiveCategory(pw, act);
                                const isSkipped = pw.status === 'skipped';
                                const compliance = act ? findCompliance(pw, [act]) : null;

                                if (act) {
                                  const actStats = activityCompletedStats(act, userProfile);
                                  const pairBars = activityProfileBars(act);
                                  const pairLa = sessionLactateDisplay(act, pairBars);
                                  const cc = compliance || { color: '#22c55e', bg: 'var(--lc-green-tint-2)', label: 'Done', labelKey: 'common:actions.done' };
                                  return (
                                    <button key={`pw-${pi}`}
                                      onClick={e => { e.stopPropagation(); handleActivityClick(act, null); }}
                                      className="w-full text-left flex flex-col px-3 py-2.5 rounded-xl touch-manipulation active:opacity-70 gap-1.5"
                                      style={{
                                        ...outlineBorder({ color: cc.color, leftColor: planColor, leftWidth: 4 }),
                                        backgroundColor: cc.bg,
                                        WebkitTapHighlightColor: 'transparent',
                                      }}>
                                      <div className="flex items-center gap-2">
                                        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: cc.color }} />
                                        <span className="text-sm font-bold flex-1 truncate" style={{ color: planColor }}>{pw.title || t('plannedCard.fallbackTitle')}</span>
                                        <span className="text-[11px] font-bold flex-shrink-0" style={{ color: cc.color }}>{t(cc.labelKey)}</span>
                                      </div>
                                      {/* The coach's instruction, whole and unclamped.
                                          On a planned session this is the
                                          workout — the title is a label for it —
                                          so two lines behind an ellipsis was
                                          hiding the part worth reading. Line
                                          breaks are the coach's own. */}
                                      {pw.description && (
                                        <div className="text-[13px] leading-snug text-gray-700 whitespace-pre-line">
                                          {pw.description}
                                        </div>
                                      )}
                                      <div className="flex items-center gap-2 pl-0.5">
                                        <SportIcon sport={act.sport || pwSport} className="w-4 h-4 flex-shrink-0" />
                                        {actStats && (
                                          <div className="text-[12px] text-gray-600 font-semibold flex-1 min-w-0 truncate tabular-nums">
                                            {actStats}
                                          </div>
                                        )}
                                        {renderCategoryBadge(pwCategory)}
                                      </div>
                                      {pairLa.line && (
                                        <div className="text-[12px] font-semibold pl-0.5 leading-snug tabular-nums" style={{ color: LACTATE_INK }}>
                                          {pairLa.line}
                                        </div>
                                      )}
                                      {/* What was ridden, not what was asked for. */}
                                      {pairBars && (
                                        <CardProfileBand bleed="-mx-3 -mb-2.5">
                                          <ActivityMiniChart bars={pairBars} color={cc.color} height={22} lactate={pairLa.marks} chartWidthPx={320} />
                                        </CardProfileBand>
                                      )}
                                    </button>
                                  );
                                }

                                const isMissed = !isSkipped && !isToday && dayDate < new Date();
                                const plannedPreview = plannedWorkoutPreviewStats(pw, pwSport);
                                return (
                                  <button key={`pw-${pi}`}
                                    onClick={e => { e.stopPropagation(); onSelectPlannedWorkout && onSelectPlannedWorkout(pw); }}
                                    className="w-full text-left flex flex-col gap-1.5 px-3 py-2.5 rounded-xl touch-manipulation active:opacity-70"
                                    style={{
                                      ...outlineBorder({
                                        color: isMissed ? '#fca5a5' : planColor + '55',
                                        leftColor: isMissed ? '#ef4444' : (pwCategory ? (catBorderColor(pwCategory) || planColor) : planColor),
                                        leftWidth: 4,
                                        style: isMissed ? 'solid' : 'dashed',
                                      }),
                                      backgroundColor: isMissed ? 'var(--lc-red-tint)' : planColor + '10',
                                      WebkitTapHighlightColor: 'transparent'
                                    }}>
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SportIcon sport={pwSport} className="w-4 h-4 flex-shrink-0 opacity-80" style={{ color: isMissed ? '#ef4444' : planColor }} />
                                      <span className="text-sm font-bold flex-1 truncate" style={{ color: isSkipped ? 'var(--lc-text-400)' : isMissed ? 'var(--lc-red-ink-2)' : planColor }}>{pw.title || t('plannedCard.fallbackTitle')}</span>
                                      {renderCategoryBadge(pwCategory, 'text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded-md flex-shrink-0 font-bold border leading-none max-w-[88px] truncate')}
                                      {isMissed && (
                                        <span className="text-[11px] font-bold flex-shrink-0" style={{ color: '#ef4444' }}>{t('common:status.missed')}</span>
                                      )}
                                    </div>
                                    {/* Whole, for the same reason as the paired
                                        card above. */}
                                    {pw.description && (
                                      <div className="text-[13px] leading-snug text-gray-700 whitespace-pre-line pl-0.5">
                                        {pw.description}
                                      </div>
                                    )}
                                    {plannedPreview && (
                                      <div className="text-[12px] font-semibold pl-0.5 truncate tabular-nums" style={{ color: isMissed ? '#ef444488' : planColor + 'bb' }}>
                                        {plannedPreview}
                                      </div>
                                    )}
                                    {pw.steps?.length > 0 && !isSkipped && (
                                      <CardProfileBand bleed="-mx-3 -mb-2.5">
                                        <PlanMiniChart steps={pw.steps} color={isMissed ? '#ef4444' : planColor} width={140} height={22} fluid />
                                      </CardProfileBand>
                                    )}
                                  </button>
                                );
                              })}
                              {/* Plans with no session yet, and sessions no plan claimed:
                                  the athlete can join them by hand here, where there is no menu. */}
                              {(() => {
                                const { pwToAct, claimed } = pairPlannedWithActivities(planned, acts);
                                const free = acts.filter((a) => !isActivityClaimed(claimed, a));
                                if (!free.length) return null;
                                return planned
                                  .filter((pw) => pw?._id && !pwToAct.has(String(pw._id)) && pw.status !== 'skipped')
                                  .map((pw) => (
                                    <PairWithSession key={`pair-${pw._id}`} pw={pw} options={free} onPair={handlePairPlan}
                                      color={SPORT_PLAN_COLORS[(pw.sport || 'bike').toLowerCase()] || 'var(--lc-brand-ink-2)'} />
                                  ));
                              })()}
                            </>
                          );
                        })()}
                      </div>
                    ) : (
                      <div className="px-4 py-3 text-sm text-gray-300">{t('mobile.restDay')}</div>
                    )}
                  </div>
                  {/* Weekly summary card — shown after each Sunday */}
                  {isSunday && (
                    <div
                      ref={el => { weekSummaryRefs.current[weekKey] = el; }}
                      className="mb-3 rounded-xl border border-primary/20 overflow-hidden"
                      style={mobileScrollMargin ? { scrollMarginTop: mobileScrollMargin } : undefined}
                    >
                      <div className="flex items-center justify-between px-4 py-2.5 bg-primary/5">
                        <span className="text-base font-bold text-primary">{t('mobile.weekSummary')}</span>
                        {wkSummary?.plannedSeconds > 0 && (
                          <span className="text-[11px] font-semibold text-primary/60 uppercase tracking-wide">{t('mobile.donePlan')}</span>
                        )}
                      </div>
                      <WeekSummaryCell
                        weekSummary={wkSummary}
                        formatHours={formatHours}
                        formatKm={formatKm}
                        atpWeek={atpWeeksByKey[weekKey] || null}
                        user={user}
                        large
                        weekPlannedWorkouts={filteredPlannedWorkouts.filter(pw => {
                          if (!pw.date) return false;
                          return startOfWeek(new Date(pw.date)).toISOString().slice(0,10) === weekKey;
                        })}
                      />
                      <WeeklyReviewNote
                        weekKey={weekKey}
                        review={weeklyReviews[weekKey]}
                        onSave={handleSaveWeeklyReview}
                        highlight={highlightReviewWeek === weekKey}
                      />
                    </div>
                  )}
                  </React.Fragment>
                );
              })}
              <div className="h-4" />
            </div>
          )}

          {/* ── Charts tab: content (page scrolls) ── */}
          {mobileTab === 'charts' && (
            <div className="px-3 pt-2">
              {mobileChartsContent ? (
                <div>
                  {mobileChartsContent}
                  <div className="h-4" />
                </div>
              ) : (<>
              {weeklySummary.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-10">{t('common:status.noData')}</div>
              ) : (() => {
                const sorted = [...weeklySummary].reverse();
                const maxVal = chartType === 'tss'
                  ? Math.max(...sorted.map(w => w.totalTSS), 1)
                  : chartType === 'volume'
                  ? Math.max(...sorted.map(w => w.totalSeconds), 1)
                  : 1;

                return (
                  <div>
                    {/* Bar chart area */}
                    {(chartType === 'volume' || chartType === 'tss') && (
                      <div className="bg-white rounded-xl border border-gray-100 p-3 mb-3">
                        <div className="text-xs font-bold text-gray-500 mb-3">
                          {chartType === 'volume' ? t('mobile.charts.weeklyVolume') : t('mobile.charts.weeklyTss')}
                        </div>
                        <div className="flex items-end gap-1.5 h-28">
                          {sorted.map(wk => {
                            const weekEnd = addDays(wk.weekStart, 6);
                            const isCurrentWeek = new Date() >= wk.weekStart && new Date() <= weekEnd;
                            const val = chartType === 'tss' ? wk.totalTSS : wk.totalSeconds;
                            const pct = maxVal > 0 ? (val / maxVal) * 100 : 0;
                            const label = chartType === 'tss'
                              ? (val > 0 ? Math.round(val) : '')
                              : (val > 0 ? `${(val / 3600).toFixed(1)}` : '');
                            return (
                              <div key={wk.weekStart.toISOString()} className="flex-1 flex flex-col items-center gap-0.5">
                                <span className="text-[8px] text-gray-400 font-medium">{label}</span>
                                <div className="w-full flex flex-col justify-end" style={{ height: '80px' }}>
                                  {chartType === 'volume' && wk.totalSeconds > 0 ? (
                                    <div className="w-full rounded-t-sm overflow-hidden flex flex-col-reverse" style={{ height: `${pct}%` }}>
                                      {wk.bikeSeconds > 0 && <div style={{ flex: wk.bikeSeconds, backgroundColor: SPORT_COLORS_CELL.bike }} />}
                                      {wk.runSeconds > 0 && <div style={{ flex: wk.runSeconds, backgroundColor: SPORT_COLORS_CELL.run }} />}
                                      {wk.swimSeconds > 0 && <div style={{ flex: wk.swimSeconds, backgroundColor: SPORT_COLORS_CELL.swim }} />}
                                      {wk.strengthSeconds > 0 && <div style={{ flex: wk.strengthSeconds, backgroundColor: SPORT_COLORS_CELL.other }} />}
                                    </div>
                                  ) : (
                                    <div
                                      className="w-full rounded-t-sm"
                                      style={{ height: `${pct}%`, backgroundColor: isCurrentWeek ? '#767EB5' : '#c7cae8', minHeight: val > 0 ? 3 : 0 }}
                                    />
                                  )}
                                </div>
                                <span className={`text-[8px] font-bold ${isCurrentWeek ? 'text-primary' : 'text-gray-400'}`}>
                                  {wk.weekStart.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'numeric' })}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Sports breakdown */}
                    {chartType === 'sports' && (
                      <div className="bg-white rounded-xl border border-gray-100 p-3 mb-3">
                        <div className="text-xs font-bold text-gray-500 mb-3">{t('mobile.charts.sportDistribution')}</div>
                        {(() => {
                          const totals = { bike: 0, run: 0, swim: 0, strength: 0 };
                          sorted.forEach(wk => {
                            totals.bike += wk.bikeSeconds;
                            totals.run += wk.runSeconds;
                            totals.swim += wk.swimSeconds;
                            totals.strength += wk.strengthSeconds;
                          });
                          const total = totals.bike + totals.run + totals.swim + totals.strength;
                          const sports = [
                            { key: 'bike', label: t('trainingLog.sports.bike'), color: SPORT_COLORS_CELL.bike, sec: totals.bike },
                            { key: 'run', label: t('trainingLog.sports.run'), color: SPORT_COLORS_CELL.run, sec: totals.run },
                            { key: 'swim', label: t('trainingLog.sports.swim'), color: SPORT_COLORS_CELL.swim, sec: totals.swim },
                            { key: 'strength', label: t('common:sports.strength'), color: SPORT_COLORS_CELL.other, sec: totals.strength },
                          ].filter(s => s.sec > 0);
                          return (<>
                            <div className="flex h-4 rounded-full overflow-hidden gap-px mb-3">
                              {sports.map(s => (
                                <div key={s.key} style={{ flex: s.sec, backgroundColor: s.color }} />
                              ))}
                            </div>
                            <div className="flex flex-col gap-2">
                              {sports.map(s => (
                                <div key={s.key} className="flex items-center gap-2">
                                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: s.color }} />
                                  <span className="text-xs font-semibold text-gray-700 flex-1">{s.label}</span>
                                  <span className="text-xs text-gray-500">{(s.sec / 3600).toFixed(1)}h</span>
                                  <span className="text-xs font-bold text-gray-400">{total > 0 ? Math.round((s.sec / total) * 100) : 0}%</span>
                                </div>
                              ))}
                            </div>
                          </>);
                        })()}
                      </div>
                    )}

                    {/* Weekly summary cards */}
                    {sorted.map(wk => {
                      const weekEnd = addDays(wk.weekStart, 6);
                      const isCurrentWeek = new Date() >= wk.weekStart && new Date() <= weekEnd;
                      const totalDist = wk.distanceBike + wk.distanceRun + wk.distanceSwim;
                      return (
                        <div key={wk.weekStart.toISOString()} className={`mb-2 rounded-xl border p-3 ${isCurrentWeek ? 'border-primary/30' : 'border-gray-100 bg-white'}`}
                          style={{ backgroundColor: isCurrentWeek ? 'rgba(var(--lc-brand-rgb),0.04)' : undefined }}>
                          <div className="flex items-center justify-between mb-2">
                            <span className={`text-xs font-bold ${isCurrentWeek ? 'text-primary' : 'text-gray-500'}`}>
                              {wk.weekStart.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' })} – {weekEnd.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' })}
                            </span>
                            {isCurrentWeek && <span className="text-[9px] bg-primary text-white px-1.5 py-0.5 rounded-full font-bold">{t('common:time.thisWeek')}</span>}
                          </div>
                          <div className="grid grid-cols-3 gap-2 mb-2">
                            {[
                              { label: t('common:metrics.time'), value: formatHours(wk.totalSeconds) },
                              { label: t('common:metrics.distance'), value: formatKm(totalDist) },
                              { label: 'TSS', value: wk.totalTSS > 0 ? Math.round(wk.totalTSS) : '–', highlight: true },
                            ].map(({ label, value, highlight }) => (
                              <div key={label} className="bg-gray-50 rounded-lg p-1.5 text-center">
                                <div className={`text-sm font-bold ${highlight ? 'text-primary' : 'text-gray-800'}`}>{value}</div>
                                <div className="text-[10px] text-gray-400">{label}</div>
                              </div>
                            ))}
                          </div>
                          {wk.totalSeconds > 0 && (
                            <div className="flex h-1.5 rounded-full overflow-hidden gap-px">
                              {wk.bikeSeconds > 0 && <div style={{ flex: wk.bikeSeconds, backgroundColor: SPORT_COLORS_CELL.bike }} />}
                              {wk.runSeconds > 0 && <div style={{ flex: wk.runSeconds, backgroundColor: SPORT_COLORS_CELL.run }} />}
                              {wk.swimSeconds > 0 && <div style={{ flex: wk.swimSeconds, backgroundColor: SPORT_COLORS_CELL.swim }} />}
                              {wk.strengthSeconds > 0 && <div style={{ flex: wk.strengthSeconds, backgroundColor: SPORT_COLORS_CELL.other }} />}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div className="h-4" />
                  </div>
                );
              })()}
              </>)}
              {/* Sentinel: scrolling to the bottom advances to next month */}
              <div ref={monthSentinelBottomRef} className="flex items-center justify-center py-4 gap-2 text-gray-300 text-xs select-none">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5l7 7-7 7"/></svg>
                <span>{new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1).toLocaleString(getLocale('en-GB'), { month: 'long', year: 'numeric' })}</span>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5l7 7-7 7"/></svg>
              </div>
            </div>
          )}
        </div>
      ) : isFullscreen ? (
        /* ── Fullscreen: stacked week-by-week layout ── */
        <div ref={fullscreenScrollRef} onScroll={handleFullscreenScroll} className="flex-1 overflow-y-auto -mx-4 md:-mx-5 px-0">
          {/* Sticky column headers */}
          <div className="sticky top-0 z-20 grid gap-px bg-gray-200 shadow-sm" style={{ gridTemplateColumns: 'repeat(7, 1fr) minmax(145px,185px)' }}>
            {[...weekdayNames('short', 'en-GB'), t('grid.summary')].map(d => (
              <div key={d} className="bg-gray-50 text-xs font-semibold text-center py-2.5 text-gray-500">{d}</div>
            ))}
          </div>

          {fullscreenWeeks.map((weekDays) => {
            const weekStart = startOfWeek(weekDays[0]);
            const weekEnd = weekDays[6];
            const weekKey = weekStart.toISOString().slice(0, 10);
            const wkSummary = weeklySummary.find(w => w.weekStart.toISOString().slice(0, 10) === weekKey);
            const isCurrentWeek = weekDays.some(d => isSameDay(d, new Date()));
            const weekLabel = `${weekStart.toLocaleDateString(getLocale('en-GB'),{day:'numeric',month:'short'})} – ${weekEnd.toLocaleDateString(getLocale('en-GB'),{day:'numeric',month:'short',year:'numeric'})}`;

            return (
              <div key={weekKey} className={`border-b border-gray-100 ${isCurrentWeek ? 'border-l-4 border-l-primary' : 'border-l-4 border-l-transparent'}`}>
                {/* Week header */}
                <div className={`flex items-center gap-3 px-4 py-2 text-sm ${isCurrentWeek ? 'bg-primary/5' : 'bg-gray-50'}`}>
                  <span className={`font-bold ${isCurrentWeek ? 'text-primary' : 'text-gray-500'}`}>{weekLabel}</span>
                  {isCurrentWeek && <span className="bg-primary text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold">{t('common:time.now')}</span>}
                  {wkSummary && wkSummary.totalSeconds > 0 && (
                    <div className="flex items-center gap-2 ml-auto text-gray-500">
                      <span className="font-semibold text-gray-700">{formatHours(wkSummary.totalSeconds)}</span>
                      {wkSummary.totalTSS > 0 && (
                        <span className="flex items-center gap-0.5 text-primary font-bold">
                          <FireIcon className="w-3.5 h-3.5" />{Math.round(wkSummary.totalTSS)} TSS
                        </span>
                      )}
                      {wkSummary.volumeChange === 'up' && <ArrowUpIcon className="w-3 h-3 text-green-500" />}
                      {wkSummary.volumeChange === 'down' && <ArrowDownIcon className="w-3 h-3 text-red-500" />}
                    </div>
                  )}
                </div>

                {/* Day columns */}
                <div className="grid gap-px bg-gray-100" style={{ gridTemplateColumns: 'repeat(7, 1fr) minmax(145px,185px)' }}>
                  {weekDays.map((dayDate, dayIdx) => {
                    const key = getLocalDateString(dayDate);
                    const allActs = activitiesByDay.get(key) || [];
                    const planned = plannedByDay.get(key) || [];
                    const { items: dayItems, pwToAct } = buildChronologicalDayItems(planned, allActs, pairPlannedWithActivities);
                    const isToday = isSameDay(dayDate, new Date());
                    const isDragTarget = dragOverKey === key && draggedPw && draggedPw.pw.date !== key;

                    return (
                      <div
                        key={key}
                        className={`bg-white p-2.5 min-h-[210px] flex flex-col gap-1.5 group/day ${isToday ? 'ring-2 ring-primary/30 ring-inset bg-primary/5' : 'hover:bg-gray-50/60'} ${isDragTarget ? 'ring-2 ring-primary/40 bg-primary/5' : ''}`}
                        onDragOver={e => { if (!draggedPw) return; e.preventDefault(); setDragOverKey(key); }}
                        onDragLeave={() => { if (dragOverKey === key) setDragOverKey(null); }}
                        onDrop={e => {
                          e.preventDefault(); setDragOverKey(null);
                          if (!draggedPw) return;
                          const { pw, isCopy } = draggedPw;
                          if (pw.date === key) return;
                          if (isCopy && onCopyPlannedWorkout) onCopyPlannedWorkout(pw, key);
                          else if (!isCopy) requestMovePlannedWorkout(pw, key);
                          setDraggedPw(null);
                        }}
                      >
                        {/* Period band(s) — colored stripe across the top */}
                        {renderPeriodBand(key, { height: 4, showLabel: true })}
                        {renderRaceBadge(key, { big: true })}
                        {/* Day number */}
                        <div className="flex items-center justify-between mb-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`text-sm font-bold leading-none ${isToday ? 'w-6 h-6 rounded-full bg-primary text-white flex items-center justify-center text-[11px]' : 'text-gray-700'}`}>
                              {dayDate.getDate()}
                            </span>
                            {renderDayThemeChip(key)}
                            {renderAddThemeBtn(key, { className: 'opacity-0 group-hover/day:opacity-100 transition-opacity' })}
                          </div>
                          {isDragTarget && <span className="text-[10px] font-semibold text-primary/70">{draggedPw?.isCopy ? t('common:actions.copy') : t('grid.move')}</span>}
                          {!isDragTarget && onPlanWorkout && (
                            <button
                              onClick={e => { e.stopPropagation(); onPlanWorkout(dayDate); }}
                              className="opacity-0 group-hover/day:opacity-100 w-5 h-5 rounded flex items-center justify-center text-gray-400 hover:text-primary hover:bg-primary/10 transition-all"
                            >
                              <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" d="M8 3v10M3 8h10" /></svg>
                            </button>
                          )}
                        </div>

                        {/* Apple Health recovery (sleep / resting HR / HRV) */}
                        {renderWellness(key, { className: 'mb-1' })}

                        {dayItems.map((item, pi) => {
                          if (item.kind === 'pair' || item.kind === 'planned') {
                            const pw = item.pw;
                            return (
                              <PlannedWorkoutCard
                                key={`fs-plan-${pi}`}
                                pw={pw}
                                compact
                                showDescription={view === 'week'}
                                onSelect={onSelectPlannedWorkout}
                                onStart={onStartWorkout}
                                isDragging={draggedPw?.pw?._id === pw._id}
                                onDragStart={e => { e.dataTransfer.effectAllowed = 'copyMove'; setDraggedPw({ pw, isCopy: e.altKey }); }}
                                onDragEnd={endPlanDrag}
                                compliance={(() => {
                                  // Grade against the paired ride, not against
                                  // whatever else shares the day: a planned
                                  // session nobody did was reading as done
                                  // because some other ride matched its sport.
                                  const linked = item.act || pwToAct.get(String(pw._id)) || null;
                                  return linked ? findCompliance(pw, [linked]) : null;
                                })()}
                                pairingState={(() => {
                                  // Same scope as the grade above: with two bike
                                  // plans on one day and a single ride done, asking
                                  // the whole day marked BOTH complete.
                                  const linked = item.act || pwToAct.get(String(pw._id)) || null;
                                  return pairingStateFor(pw, linked ? [linked] : [], getLocalDateString(new Date()));
                                })()}
                                linkedActivity={item.act || pwToAct.get(String(pw._id)) || null}
                                onSelectLinked={(act) => handleActivityClick(act, null)}
                                onDuplicate={onCopyPlannedWorkout ? (p) => onCopyPlannedWorkout(p, p.date) : null}
                                onDelete={onDeletePlannedWorkout}
                                onRepeat={onCopyPlannedWorkout ? handleRepeatWorkout : null}
                                pairCandidates={allActs}
                                onUnpair={handleUnpairPlan}
                                onPair={handlePairPlan}
                                {...planReorderProps(pw, key, planned)}
                              />
                            );
                          }

                          const a = item.act;
                          const activityId = a.id || a._id;
                          const isSelected = effectiveSelectedId && String(activityId) === String(effectiveSelectedId);
                          return (
                            <WeekActivityCard
                              key={`fs-act-${pi}`}
                              a={a}
                              isSelected={isSelected}
                              onSelect={handleSelectActivity}
                              onActivityClick={handleActivityClick}
                              onAddLactate={onAddLactate}
                              catBadgeStyle={catBadgeStyle}
                              catLabel={catLabel}
                              userProfile={userProfile}
                              commentCount={activityCommentCount(a, commentCounts)}
                            />
                          );
                        })}
                      </div>
                    );
                  })}

                  {/* Summary column */}
                  <div className="flex flex-col">
                    <WeekSummaryCell
                      weekSummary={wkSummary}
                      formatHours={formatHours}
                      formatKm={formatKm}
                      atpWeek={atpWeeksByKey[weekKey] || null}
                      user={user}
                      weekPlannedWorkouts={filteredPlannedWorkouts.filter(pw => {
                        if (!pw.date) return false;
                        return startOfWeek(new Date(pw.date)).toISOString().slice(0,10) === weekKey;
                      })}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Desktop: compact month/week grid */
        <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={anchorDate.toISOString().slice(0, 7)}
          initial={{ opacity: 0, x: direction * 30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: direction * -30 }}
          transition={{ duration: 0.22, ease: 'easeInOut' }}
          className="grid gap-px bg-gray-100 rounded-xl overflow-hidden"
          style={{ gridTemplateColumns: 'repeat(7, 1fr) minmax(155px,195px)' }}
        >
        {[...weekdayNames('short', 'en-GB'), t('grid.summary')].map((d) => (
          <div key={d} className="bg-gray-50 text-sm md:text-base font-medium p-1.5 md:p-3 text-center text-gray-600">{d}</div>
        ))}
        {(() => {
          // Group days into weeks
          const weeks = [];
          for (let i = 0; i < days.length; i += 7) {
            weeks.push(days.slice(i, i + 7));
          }

          return weeks.flatMap((weekDays, weekIdx) => {
            const weekStart = startOfWeek(weekDays[0]);
            const weekKey = weekStart.toISOString().slice(0, 10);
            const weekSummary = weeklySummary.find(w => w.weekStart.toISOString().slice(0, 10) === weekKey);

            return [
              // Week days
              ...weekDays.map((dayDate, dayIdx) => {
                const key = getLocalDateString(dayDate);
                const isCurrentMonth = dayDate.getMonth() === anchorDate.getMonth();
                const allActs = activitiesByDay.get(key) || [];
                const plannedForDay = plannedByDay.get(key) || [];
                const { items: dayItems, pwToAct } = buildChronologicalDayItems(plannedForDay, allActs, pairPlannedWithActivities);
                const isToday = isSameDay(dayDate, new Date());
                const isExpanded = expandedDays.has(key);
                const maxCollapsedItems = view === 'month' ? 3 : Number.POSITIVE_INFINITY;
                const totalDayItems = dayItems.length;
                const hasOverflow = view === 'month' && totalDayItems > maxCollapsedItems;
                const visibleItems = isExpanded ? dayItems : dayItems.slice(0, maxCollapsedItems);
                const remainingCount = hasOverflow ? totalDayItems - maxCollapsedItems : 0;

                const toggleExpand = (e) => {
                  e.stopPropagation();
                  setExpandedDays(prev => {
                    const newSet = new Set(prev);
                    if (newSet.has(key)) {
                      newSet.delete(key);
                    } else {
                      newSet.add(key);
                    }
                    return newSet;
                  });
                };

                const cellIdx = weekIdx * 7 + dayIdx;
                const isDragTarget = dragOverKey === key && draggedPw && draggedPw.pw.date !== key;
                return (
                  <motion.div
                    key={`day-${weekIdx}-${dayIdx}`}
                    layout
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{
                      layout: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
                      opacity: { duration: 0.18, delay: cellIdx * 0.008 },
                      scale: { duration: 0.18, delay: cellIdx * 0.008 },
                    }}
                    className={`bg-white p-1.5 md:p-3 ${view === 'week' ? 'min-h-[175px]' : 'min-h-[150px]'} transition-all group ${isCurrentMonth ? '' : 'opacity-40'} ${isToday ? 'ring-2 ring-primary/30 ring-inset bg-primary/5' : 'hover:bg-gray-50'} ${isDragTarget ? 'ring-2 ring-primary/40 bg-primary/5' : ''}`}
                    style={{ width: '100%', maxWidth: '100%', overflow: 'hidden' }}
                    onDragOver={e => { if (!draggedPw) return; e.preventDefault(); setDragOverKey(key); }}
                    onDragLeave={e => { if (dragOverKey === key) setDragOverKey(null); }}
                    onDrop={e => {
                      e.preventDefault();
                      setDragOverKey(null);
                      if (!draggedPw) return;
                      const { pw, isCopy } = draggedPw;
                      if (pw.date === key) return;
                      if (isCopy && onCopyPlannedWorkout) onCopyPlannedWorkout(pw, key);
                      else if (!isCopy) requestMovePlannedWorkout(pw, key);
                      setDraggedPw(null);
                    }}
                  >
                    {/* Period band(s) — colored stripe across the top */}
                    {renderPeriodBand(key, { height: 4, showLabel: true })}
                    {renderRaceBadge(key, { big: true })}
                    <div className={`flex items-center justify-between mb-1.5`}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`text-sm md:text-base font-semibold ${isToday ? 'text-primary font-bold' : 'text-gray-700'}`}>
                          {view === 'week' ? `${weekdayNames('short', 'en-GB')[dayIdx]} ${dayDate.getDate()}` : dayDate.getDate()}
                        </span>
                        {renderDayThemeChip(key)}
                        {renderAddThemeBtn(key, { className: 'opacity-0 group-hover:opacity-100 transition-opacity hidden md:inline-block' })}
                      </div>
                      {isDragTarget && (
                        <span className="text-[10px] font-semibold text-primary/70 ml-1">{draggedPw?.isCopy ? t('grid.copyHere') : t('grid.moveHere')}</span>
                      )}
                      {!isDragTarget && onPlanWorkout && (
                        <button
                          onClick={e => { e.stopPropagation(); onPlanWorkout(dayDate); }}
                          title={t('addSheet.plan.title')}
                          className="opacity-0 group-hover:opacity-100 transition-opacity w-5 h-5 rounded flex items-center justify-center text-gray-400 hover:text-primary hover:bg-primary/10"
                        >
                          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" d="M8 3v10M3 8h10" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {/* Apple Health recovery (sleep / resting HR / HRV) */}
                    {renderWellness(key, { className: 'mb-1' })}
                    <motion.div
                      layout
                      className="space-y-1 w-full"
                      style={{ maxWidth: '100%', overflow: 'hidden' }}
                      transition={{ layout: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } }}
                    >
                      {visibleItems.map((item, pi) => {
                        if (item.kind === 'pair' || item.kind === 'planned') {
                          const pw = item.pw;
                          return (
                            <PlannedWorkoutCard
                              key={`plan-${pi}`}
                              pw={pw}
                              compact
                              showDescription={view === 'week'}
                              onSelect={onSelectPlannedWorkout}
                              onStart={onStartWorkout}
                              isDragging={draggedPw?.pw?._id === pw._id}
                              onDragStart={e => { e.dataTransfer.effectAllowed = 'copyMove'; setDraggedPw({ pw, isCopy: e.altKey }); }}
                              onDragEnd={endPlanDrag}
                              compliance={(() => {
                                const linked = item.act || pwToAct.get(String(pw._id)) || null;
                                return linked ? findCompliance(pw, [linked]) : null;
                              })()}
                              pairingState={(() => {
                                  // Same scope as the grade above: with two bike
                                  // plans on one day and a single ride done, asking
                                  // the whole day marked BOTH complete.
                                  const linked = item.act || pwToAct.get(String(pw._id)) || null;
                                  return pairingStateFor(pw, linked ? [linked] : [], getLocalDateString(new Date()));
                                })()}
                              linkedActivity={item.act || pwToAct.get(String(pw._id)) || null}
                              onSelectLinked={(act) => handleActivityClick(act, null)}
                              onDuplicate={onCopyPlannedWorkout ? (p) => onCopyPlannedWorkout(p, p.date) : null}
                              onDelete={onDeletePlannedWorkout}
                              onRepeat={onCopyPlannedWorkout ? handleRepeatWorkout : null}
                              pairCandidates={allActs}
                              onUnpair={handleUnpairPlan}
                              onPair={handlePairPlan}
                              {...planReorderProps(pw, key, plannedForDay)}
                            />
                          );
                        }

                        const a = item.act;
                        const activityId = a.id || a._id;
                        const isSelected = effectiveSelectedId && String(activityId) === String(effectiveSelectedId);
                        const activityTitle = a.title || a.name || a.originalFileName || t('activityFallback');
                        if (view === 'week') {
                          return (
                            <WeekActivityCard
                              key={pi}
                              a={a}
                              isSelected={isSelected}
                              onSelect={handleSelectActivity}
                              onActivityClick={handleActivityClick}
                              onAddLactate={onAddLactate}
                              catBadgeStyle={catBadgeStyle}
                              catLabel={catLabel}
                              userProfile={userProfile}
                              commentCount={activityCommentCount(a, commentCounts)}
                            />
                          );
                        }
                        // Month view card — enriched with duration + distance + TSS
                        const dur = completedSecs(a);
                        const durStr = dur > 0 ? `${Math.floor(dur/3600)}:${String(Math.floor((dur%3600)/60)).padStart(2,'0')}` : null;
                        const dist = a.distance || a.totalDistance || 0;
                        const distStr = dist > 0 ? formatDistanceForUser(dist, user) : null;
                        const tssVal = Number(a.tss || a.trainingLoad || 0);
                        const monthBars = activityProfileBars(a);

                        return (
                          <HoverCard key={pi} content={<SessionHoverContent activity={a} profile={userProfile} getCategory={getCategory} />}>
                          <div className="relative group/act w-full max-w-full" style={{ minWidth: 0 }}>
                            <button
                              onClick={(e) => { const r = e.currentTarget?.getBoundingClientRect() || null; handleActivityClick(a, r); }}
                              className={`w-full max-w-full text-left text-[11px] md:text-xs px-2 md:px-2.5 py-2 rounded-lg transition-all flex flex-col gap-1 ${
                                isSelected
                                  ? 'bg-gradient-to-r from-primary to-primary-dark text-white shadow-md hover:shadow-lg ring-2 ring-primary/20'
                                  : 'bg-white hover:bg-gray-50 text-gray-800 shadow-sm hover:shadow-md'
                              }`}
                              style={{
                                minWidth: 0,
                                overflow: 'hidden',
                                ...outlineBorder({
                                  color: a.category
                                    ? (catBorderColor(a.category) || 'var(--lc-line-200)')
                                    : (isSelected ? 'transparent' : 'var(--lc-line-200)'),
                                  leftColor: a.category ? (catBorderColor(a.category) || sportColor(a.sport)) : sportColor(a.sport),
                                  leftWidth: 3,
                                }),
                              }}
                              title={activityTitle}
                            >
                              {/* Title row */}
                              <div className="flex items-center gap-1.5 min-w-0">
                                <SportIcon sport={a.sport} className="w-4 h-4 flex-shrink-0" />
                                <span className="truncate min-w-0 flex-1 font-semibold" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activityTitle}</span>
                                {tssVal > 0 && (
                                  <span className={`flex-shrink-0 text-[10px] font-bold ${isSelected ? 'text-white/80' : 'text-gray-500'}`}>{Math.round(tssVal)}</span>
                                )}
                              </div>
                              {/* Category + duration + distance row — category gets its
                                  own breathing room here so it's readable in narrow month cells. */}
                              {(a.category || durStr || distStr) && (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {a.category && (
                                    <span
                                      className="text-[10px] uppercase tracking-wide px-1.5 py-[1px] rounded-md flex-shrink-0 font-bold border leading-tight"
                                      style={isSelected
                                        ? { backgroundColor: 'rgba(var(--lc-glass-rgb),.20)', color: '#fff', borderColor: 'rgba(var(--lc-glass-rgb),.4)' }
                                        : catBadgeStyle(a.category)}
                                      title={catLabel(a.category)}
                                    >
                                      {catLabel(a.category)}
                                    </span>
                                  )}
                                  {(durStr || distStr) && (
                                    <span className={`text-[10px] truncate ${isSelected ? 'text-white/70' : 'text-gray-400'}`}>
                                      {durStr}{durStr && distStr ? ' · ' : ''}{distStr}
                                    </span>
                                  )}
                                </div>
                              )}
                              {/* The session's shape, from its laps. */}
                              {monthBars && (
                                <CardProfileBand bleed="-mx-2 md:-mx-2.5 -mb-2">
                                  <ActivityMiniChart
                                    bars={monthBars}
                                    color={isSelected ? '#ffffff' : (a.category ? (catBorderColor(a.category) || sportColor(a.sport)) : sportColor(a.sport))}
                                    height={14}
                                  />
                                </CardProfileBand>
                              )}
                            </button>
                            {onAddLactate && a.type === 'strava' && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onAddLactate(a); }}
                                title={t('addLactate')}
                                className="absolute top-0.5 right-0.5 hidden group-hover/act:flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-violet-100 text-violet-700 hover:bg-violet-200 border border-violet-200 leading-none z-10"
                              >
                                {t('addLaShort')}
                              </button>
                            )}
                            {activityCommentCount(a, commentCounts) > 0 && (
                              <span
                                className="absolute right-1.5 pointer-events-none"
                                style={{ bottom: monthBars ? 24 : 4 }}
                              >
                                <CommentBadge count={activityCommentCount(a, commentCounts)} isSelected={isSelected} />
                              </span>
                            )}
                          </div>
                          </HoverCard>
                        );
                      })}
                      {hasOverflow && (
                        <button
                          onClick={toggleExpand}
                          className="w-full text-left text-[11px] md:text-xs px-2 md:px-2.5 py-2 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 shadow-sm transition-all font-medium flex items-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-primary/20"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronDownIcon className="w-3 h-3 flex-shrink-0 text-gray-500 rotate-180 transition-transform duration-300" />
                              <span className="text-gray-600">{t('common:actions.showLess')}</span>
                            </>
                          ) : (
                            <>
                              <span className="text-primary font-bold">+</span>
                              <span className="text-gray-600">{t('grid.showMore', { count: remainingCount })}</span>
                            </>
                          )}
                        </button>
                      )}
                    </motion.div>
                  </motion.div>
                );
              }),
              // Week summary column — richer redesign
              <div key={`summary-${weekIdx}`} className="flex flex-col bg-white">
                <WeekSummaryCell
                  weekSummary={weekSummary}
                  formatHours={formatHours}
                  formatKm={formatKm}
                  atpWeek={atpWeeksByKey[weekKey] || null}
                  user={user}
                  weekPlannedWorkouts={filteredPlannedWorkouts.filter(pw => {
                    if (!pw.date) return false;
                    return startOfWeek(new Date(pw.date)).toISOString().slice(0,10) === weekKey;
                  })}
                />
              </div>
            ].filter(Boolean);
          });
        })()}
      </motion.div>
      </AnimatePresence>
      )}

      {/* Activity detail popup */}
      {activityPopup && (
        <ActivityDetailPopup
          activity={activityPopup.activity}
          anchorRect={activityPopup.rect}
          onClose={() => setActivityPopup(null)}
          onSelectActivity={onSelectActivity}
          onAddLactate={onAddLactate}
          plannedWorkout={activityPopup.plannedWorkout || null}
          onEditPlanned={onSelectPlannedWorkout}
          onOpenFull={() => setActivityModal({ activity: activityPopup.activity, plannedWorkout: activityPopup.plannedWorkout || null })}
        />
      )}

      {/* Activity full modal */}
      {activityModal && (
        <ActivityFullModal
          activity={activityModal.activity}
          plannedWorkout={activityModal.plannedWorkout}
          athleteId={athleteId}
          profile={userProfile}
          onClose={() => setActivityModal(null)}
          onEditPlanned={onSelectPlannedWorkout}
          onAddLactate={onAddLactate}
          onPlannedSaved={(saved) => {
            setActivityModal(prev => prev ? { ...prev, plannedWorkout: saved } : prev);
            onPlannedSaved?.(saved);
          }}
          onCompletedSaved={(detail) => {
            setActivityModal((prev) => {
              if (!prev?.activity) return prev;
              const patch = metricsPatchFromDetail(detail);
              return { ...prev, activity: { ...prev.activity, ...patch } };
            });
            onCompletedSaved?.(detail);
          }}
          onOpenFull={onOpenActivity ? () => { setActivityModal(null); onOpenActivity(activityModal.activity); } : null}
          onDeleted={onActivityDeleted}
        />
      )}

      {/* ── Month / Year picker modal (mobile) ── */}
      {showMonthPicker && ReactDOM.createPortal(
        <div
          className="fixed inset-0 z-[10001] flex items-end justify-center"
          style={{ pointerEvents: 'auto', backgroundColor: 'rgba(0,0,0,0.35)' }}
          onClick={() => setShowMonthPicker(false)}
        >
          <div
            className="w-full bg-white rounded-t-2xl pb-safe"
            style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 16px)' }}
            onClick={e => e.stopPropagation()}
          >
            {/* Handle bar */}
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-10 h-1 rounded-full bg-gray-300" />
            </div>

            {/* Year row */}
            <div className="flex items-center justify-between px-6 py-3">
              <button
                className="p-2 rounded-full active:bg-gray-100 touch-manipulation"
                style={{ WebkitTapHighlightColor: 'transparent' }}
                onClick={() => setPickerYear(y => y - 1)}
              >
                <ChevronLeftIcon className="w-5 h-5 text-gray-600" />
              </button>
              <span className="text-base font-bold text-gray-800">{pickerYear}</span>
              <button
                className="p-2 rounded-full active:bg-gray-100 touch-manipulation"
                style={{ WebkitTapHighlightColor: 'transparent' }}
                onClick={() => setPickerYear(y => y + 1)}
              >
                <ChevronRightIcon className="w-5 h-5 text-gray-600" />
              </button>
            </div>

            {/* Month grid */}
            <div className="grid grid-cols-3 gap-2 px-4 pb-4">
              {Array.from({ length: 12 }, (_, i) => {
                const isSelected = pickerYear === anchorDate.getFullYear() && i === anchorDate.getMonth();
                const isCurrentMonth = pickerYear === new Date().getFullYear() && i === new Date().getMonth();
                const label = new Date(pickerYear, i, 1).toLocaleString(getLocale('en-GB'), { month: 'short' });
                return (
                  <button
                    key={i}
                    className={`py-2.5 rounded-xl text-sm font-semibold touch-manipulation active:scale-95 transition-all ${
                      isSelected
                        ? 'bg-primary text-white shadow-sm'
                        : isCurrentMonth
                          ? 'bg-primary/10 text-primary'
                          : 'bg-gray-50 text-gray-700 active:bg-gray-100'
                    }`}
                    style={{ WebkitTapHighlightColor: 'transparent' }}
                    onClick={() => {
                      setAnchorDate(new Date(pickerYear, i, 1));
                      setShowMonthPicker(false);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>,
        document.getElementById('app-modal-root') || document.body
      )}
    </motion.div>
  );
  return (
    <>
      {isFullscreen ? ReactDOM.createPortal(calendarContent, document.body) : calendarContent}
      {/* Add completed workout sheet */}
      {addCompletedDate && (
        <AddCompletedSheet
          date={addCompletedDate}
          athleteId={athleteId}
          user={user}
          onPlanWorkout={onPlanWorkout}
          onAddDayTheme={onDayPlanSave ? (d, preset) => { setAddCompletedDate(null); setDayPlanPreset(preset || null); setDayPlanEditDate(d); } : null}
          onAddPeriod={onPeriodSave ? (d) => { setAddCompletedDate(null); setPeriodEdit({ defaultDate: d }); } : null}
          onClose={() => setAddCompletedDate(null)}
          onSaved={() => {
            setAddCompletedDate(null);
            onAddCompletedWorkout?.();
            reloadRaces();
          }}
        />
      )}
      {addRaceOpen && (
        <AddCompletedSheet
          date={new Date()}
          athleteId={athleteId}
          user={user}
          initialStep="race"
          onClose={() => setAddRaceOpen(false)}
          onSaved={() => {
            setAddRaceOpen(false);
            onAddCompletedWorkout?.();
            reloadRaces();
          }}
        />
      )}
      {/* Day-theme editor (mobile) */}
      {dayPlanEditDate && onDayPlanSave && (
        <DayPlanEditSheet
          date={dayPlanEditDate}
          plan={dayPlanByDate.get(dayPlanEditDate) || (dayPlanPreset ? { title: dayPlanPreset } : undefined)}
          onClose={() => { setDayPlanEditDate(null); setDayPlanPreset(null); }}
          onSave={async (payload, dates) => {
            // `dates` includes the base day plus any weekly-repeat occurrences.
            const list = Array.isArray(dates) && dates.length ? dates : [dayPlanEditDate];
            let result = null;
            for (const d of list) {
              result = await onDayPlanSave(d, payload);
            }
            setDayPlanEditDate(null);
            setDayPlanPreset(null);
            return result;
          }}
          onDelete={async () => {
            if (onDayPlanDelete) await onDayPlanDelete(dayPlanEditDate);
            setDayPlanEditDate(null);
          }}
        />
      )}
      {/* Wellness (sleep / RHR / HRV) trend detail */}
      {metricsDay && (
        <div
          className="fixed inset-0 z-[10040] flex items-start justify-center bg-black/40 p-4 pt-[10vh]"
          onClick={() => setMetricsDay(null)}
        >
          <div
            className="w-full max-w-[520px] rounded-2xl bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center gap-2">
              <input
                type="date"
                value={metricsDay}
                onChange={(e) => setMetricsDay(e.target.value || metricsDay)}
                className="rounded-lg border border-gray-200 px-2 py-1 text-sm font-semibold"
              />
              <button
                type="button"
                onClick={() => setMetricsDay(null)}
                className="ml-auto rounded-lg px-2 py-1 text-sm font-semibold text-gray-400 hover:bg-gray-100"
              >
                {t('common:actions.done')}
              </button>
            </div>
            <DailyMetricsCard key={metricsDay} date={metricsDay} athleteId={athleteId || null} />
          </div>
        </div>
      )}
      <WellnessDetailSheet
        open={Boolean(wellnessDetailMetric)}
        initialMetric={wellnessDetailMetric || 'sleep'}
        athleteId={athleteId}
        onClose={() => setWellnessDetailMetric(null)}
      />
      {/* Calendar period editor */}
      {periodEdit && onPeriodSave && (
        <PeriodEditSheet
          period={periodEdit.period || null}
          defaultDate={periodEdit.defaultDate || null}
          onClose={() => setPeriodEdit(null)}
          onSave={async (payload) => {
            const result = await onPeriodSave(payload);
            setPeriodEdit(null);
            return result;
          }}
          onDelete={onPeriodDelete ? async (id) => {
            await onPeriodDelete(id);
            setPeriodEdit(null);
          } : null}
        />
      )}

      {selectedRace && (
        <RaceDetailModal
          race={selectedRace}
          activities={activities}
          plannedWorkouts={plannedWorkouts}
          userProfile={userProfile}
          user={user}
          onClose={() => setSelectedRace(null)}
          onOpenActivity={(act) => {
            setSelectedRace(null);
            setActivityModal({ activity: act, plannedWorkout: null });
          }}
          onFeedbackSaved={(updated) => {
            if (!updated?._id) return;
            setSelectedRace((prev) =>
              prev && String(prev._id) === String(updated._id) ? { ...prev, ...updated } : prev
            );
          }}
          // editable defaults to false, which left this sheet read-only — a
          // race opened from the calendar had no way to be edited or deleted.
          editable
          onSave={async (payload) => {
            const { updateRaceEvent } = await import('../../services/api');
            const { data } = await updateRaceEvent(selectedRace._id, payload);
            setRaces((prev) => prev.map((r) =>
              String(r._id) === String(selectedRace._id) ? { ...r, ...(data || payload) } : r
            ));
            setSelectedRace(null);
          }}
          onDelete={async () => {
            const { deleteRaceEvent } = await import('../../services/api');
            await deleteRaceEvent(selectedRace._id);
            setRaces((prev) => prev.filter((r) => String(r._id) !== String(selectedRace._id)));
            setSelectedRace(null);
          }}
        />
      )}

      {/* What the move costs — shown before it is committed, never for a free move. */}
      {pendingMove && (
        <MoveCostDialog
          assessment={pendingMove.assessment}
          onConfirm={confirmPendingMove}
          onCancel={() => setPendingMove(null)}
        />
      )}
    </>
  );
}


