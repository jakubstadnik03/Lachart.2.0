// Native mobile training page — focused on visual comparison of repeated workouts.
//
//   1. Add lactate card     — quick annotation queue (most-used job)
//   2. Workout progress     — pick a repeated workout, see all instances overlaid
//                             on a multi-series chart (Power / HR / Lactate / RPE),
//                             and a session list with delta vs first session
//   3. Interval trainings   — exported / structured sessions with lap bars (with or without lactate)
//
// Tapping any activity opens the same ActivityFullModal CalendarView uses
// (Summary / Laps / Edit · stats · map · chart · Lactate button).

import React, { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from 'react';
import { storedStartMs, toDateTimeInput } from '../utils/stravaClock';
import ReactDOM from 'react-dom';
import useNativeTabScrollToTop from '../hooks/useNativeTabScrollToTop';
import PremiumLock from '../components/PremiumLock';
import { hasRadar, dominantRadarSport } from '../utils/radarSport';
import { PerformanceProfileTeaser, bestSessionFor } from '../components/native/PremiumTeasers';
import { fmtViewerPace } from '../utils/viewerUnits';
import { resolveActivitySource, seedForLinkedSource } from '../utils/activitySourceId';

import {
  GlassCard, SectionTitle, SportTile,
  normSport, SPORT_TINT, SPORT_ICONS,
} from '../components/native/shared/Tiles';
import {
  NATIVE_DASHBOARD_KEYFRAMES, cardEntry,
} from '../components/NativeDashboard/animations';
import api from '../services/api';
import { buildActivityMatcher, metricsPatchFromDetail } from '../utils/activityEventPatches';
import { addTraining, updateTraining, getStravaActivityDetail, getGarminActivityDetail, createFieldLactateMeasurement, getFieldLactateMeasurements, deleteFieldLactateMeasurement, assignFieldLactateMeasurement } from '../services/api';
import { useCategories, hexToRgba } from '../context/CategoryContext';
import { normalizeCategoryKey } from '../utils/trainingCategory';
import { avgPaceSecOf, sessionWidthWeights } from '../utils/trainingCardSummary';
import { sessionGroup } from '../utils/sessionMatching';
import { summariseSession, workLaps, isAutoLapped } from '../utils/trainingTrends';
import TrainingHub from '../components/training/TrainingHub';
import { resolveActivityTss } from '../utils/computeTss';
import { mergeProfileZones } from '../utils/inferThresholdsFromActivities';
import { resultsByLapIndex } from '../utils/trainingChartIntervals';
import {
  formatActivityDistance,
  formatPaceSeconds,
  paceSecondsToDisplaySeconds,
  resolveDistanceUnitSystem,
} from '../utils/unitsConverter';
import { lapDetailStats } from '../utils/lapDetailStats';
import RecordLactateModal from '../components/training/RecordLactateModal';
import { SearchableSelect } from '../components/SearchableSelect';
import NativeComparisonVerdict from '../components/native/NativeComparisonVerdict';
import InteractiveChart from '../components/charts/InteractiveChart';
import { mirrorLactateToSource } from '../utils/mirrorLactateToSource';
import { getFixedT, useTranslation } from '../i18n';
import Trans from '../i18n/Trans';
import { getLocale } from '../i18n/format';
import tc from '../i18n/content';

// Heavy: chart.js radial scale plus its own metric fetches. Only mounted when
// the athlete is looking at a sport the radar can actually draw.
const SpiderChart = lazy(() => import('../components/DashboardPage/SpiderChart'));
// Lazy-load — keeps the heavy editor/modal chunks out of this page's bundle
const ActivityFullModal = lazy(() =>
  import('../components/Calendar/CalendarView').then(m => ({ default: m.ActivityFullModal }))
);
const TrainingForm = lazy(() => import('../components/TrainingForm'));

// ─── helpers ──────────────────────────────────────────────────────────────────

function fmtDuration(secs) {
  if (!secs) return '0m';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function fmtDist(meters, user) {
  return formatActivityDistance(meters, user);
}

function fmtPace(sec, unitSystem = 'metric', sport = 'run') {
  if (!sec || !Number.isFinite(sec)) return '—';
  const displaySec = paceSecondsToDisplaySeconds(sec, { sport, unitSystem, testRunPerMileStorage: false });
  return formatPaceSeconds(displaySec, unitSystem, sport);
}

function fmtRelativeDate(date) {
  const d = new Date(date);
  // Calendar days, not elapsed hours. Dividing the raw gap by 86400000 counts
  // 24-hour blocks, so a ride on Monday evening read "2d ago" on Thursday
  // afternoon — 2 days and 22 hours, floored. It broke "Yesterday" the same
  // way: a session at 22:00 read "Today" at 08:00 the next morning. Both dates
  // are flattened to local midnight first, so the answer matches a calendar.
  const startOfDay = (x) => {
    const c = new Date(x);
    c.setHours(0, 0, 0, 0);
    return c.getTime();
  };
  const days = Math.round((startOfDay(Date.now()) - startOfDay(d)) / 86400000);
  if (days === 0) return tr('today');
  if (days === 1) return tr('yesterday');
  if (days < 7)  return tr('short.days', { n: days });
  if (days < 30) return tr('short.weeks', { n: Math.floor(days / 7) });
  if (days < 365) return tr('short.months', { n: Math.floor(days / 30) });
  return d.toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'short', year: '2-digit' });
}

function getSecs(a) {
  if (!a) return 0;
  return Number(
    a.totalTime || a.duration || a.movingTime || a.moving_time ||
    a.elapsedTime || a.elapsed_time || a.totalTimerTime || 0
  );
}

function getDist(a) { if (!a) return 0;     return Number(a.distance || a.totalDistance || 0); }
function getDate(a) { if (!a) return new Date(0); return new Date(a.date || a.startDate || a.timestamp || 0); }

function hasLactate(a) {
  if (!a) return false;
  if (Number(a.lactate) > 0) return true;
  if (Array.isArray(a.laps) && a.laps.some(l => l && (Number(l.lactate) > 0 || Number(l.lactateValue) > 0))) return true;
  if (Array.isArray(a.results) && a.results.some(r => r && (Number(r.lactate) > 0 || Number(r.mmol) > 0))) return true;
  return false;
}

function hasLaps(a) {
  if (!a) return false;
  return (Array.isArray(a.laps) && a.laps.length > 1) ||
         (Array.isArray(a.results) && a.results.length > 1);
}

/**
 * Was this session explicitly marked up as intervals?
 *
 * Only the hard signal: an intervalType or isRecovery flag on a lap, which a
 * structured or hand-edited session carries and Strava's raw auto-laps never
 * do.
 *
 * An earlier version also guessed from uneven lap lengths — work and rest
 * differ, auto-laps do not. It guessed wrong: it skipped past a three-day-old
 * interval run to land on a six-day-old ride, because real sessions are not as
 * tidy as the rule assumed. A wrong guess here is worse than no guess, since
 * it silently opens the page on the wrong workout. So the guess is gone: with
 * evidence this returns true, without it the caller falls back to the plain
 * newest session, which is at least predictable.
 */
function looksLikeIntervals(a) {
  const laps = (Array.isArray(a?.results) && a.results.length > 1)
    ? a.results
    : (Array.isArray(a?.laps) ? a.laps : []);
  if (laps.length < 3) return false;
  return laps.some((l) => String(l?.intervalType || '').trim() !== '' || l?.isRecovery === true);
}

/** List API returns laps with lactate only — not enough for TrainingForm. */
function lapHasMetrics(lap) {
  if (!lap || typeof lap !== 'object') return false;
  const dur = Number(lap.moving_time ?? lap.totalTimerTime ?? lap.totalElapsedTime ?? lap.elapsed_time ?? lap.duration ?? 0);
  const dist = Number(lap.distance ?? lap.totalDistance ?? lap.distanceMeters ?? 0);
  const pow = Number(lap.average_watts ?? lap.avgPower ?? lap.average_power ?? 0);
  const hr = Number(lap.average_heartrate ?? lap.avgHeartRate ?? lap.avg_heart_rate ?? 0);
  const speed = Number(lap.average_speed ?? lap.avgSpeed ?? lap.avg_speed ?? 0);
  return dur > 0 || dist > 0 || pow > 0 || hr > 0 || speed > 0.05;
}

function hasDetailedLaps(a) {
  const laps = a?.laps;
  if (!Array.isArray(laps) || laps.length <= 1) return false;
  const sample = laps.slice(0, Math.min(6, laps.length));
  return sample.some(lapHasMetrics);
}

function resultsHaveContent(results) {
  if (!Array.isArray(results) || results.length === 0) return false;
  return results.some((r) => {
    if (!r) return false;
    if (Number(r.durationSeconds) > 0 || Number(r.distanceMeters) > 0) return true;
    const p = r.power;
    if (p != null && String(p).trim() !== '' && String(p) !== '0') return true;
    if (Number(r.lactate) > 0 || Number(r.mmol) > 0) return true;
    return false;
  });
}

function resolveStravaNumericId(act) {
  if (!act) return '';
  if (act.source === 'strava' && act.sourceId) {
    return String(act.sourceId).replace(/^strava-/i, '');
  }
  return String(act.stravaId || act.id || act._id || '').replace(/^strava-/i, '');
}

function isStravaActivityShape(act) {
  if (!act) return false;
  const idStr = String(act.id || act._id || '');
  return act.type === 'strava' ||
    act.source === 'strava' ||
    !!act.stravaId ||
    /^strava-/i.test(idStr) ||
    (act.source === 'strava' && !!act.sourceId);
}

function isGarminActivityShape(act) {
  if (!act) return false;
  const idStr = String(act.id || act._id || '');
  return act.type === 'garmin' ||
    act.source === 'garmin' ||
    !!act.garminId ||
    /^garmin-/i.test(idStr);
}

function resolveGarminActivityId(act) {
  if (!act) return '';
  if (act.source === 'garmin' && act.sourceId) {
    return String(act.sourceId).replace(/^garmin-/i, '');
  }
  return String(act.garminId || act.id || act._id || '').replace(/^garmin-/i, '');
}

function mergeLapsPreserveLactate(freshLaps, stubLaps) {
  if (!Array.isArray(stubLaps) || stubLaps.length === 0) return freshLaps;
  return freshLaps.map((lap, i) => {
    const stub = stubLaps[i];
    const lac = lap.lactate ?? stub?.lactate ?? stub?.lactateValue;
    return lac != null && lap.lactate == null ? { ...lap, lactate: lac } : lap;
  });
}

function activityKey(a) { if (!a) return ''; return String(a.stravaId || a._id || a.id || ''); }

const tr = getFixedT('training');

const INTERVAL_CAT_ALL = '__all__';
const INTERVAL_CAT_UNCATEGORIZED = '__uncategorized__';

function filterTrainingsByCategory(list, categoryId) {
  if (categoryId === INTERVAL_CAT_ALL) return list;
  if (categoryId === INTERVAL_CAT_UNCATEGORIZED) {
    return list.filter(t => !normalizeCategoryKey(t.category));
  }
  return list.filter(t => normalizeCategoryKey(t.category) === categoryId);
}

function buildCategoryCounts(trainings) {
  const counts = { [INTERVAL_CAT_ALL]: trainings.length, [INTERVAL_CAT_UNCATEGORIZED]: 0 };
  trainings.forEach((t) => {
    const cat = normalizeCategoryKey(t.category);
    if (cat) counts[cat] = (counts[cat] || 0) + 1;
    else counts[INTERVAL_CAT_UNCATEGORIZED] += 1;
  });
  return counts;
}

/**
 * Compare titles the way someone typing on a phone expects.
 *
 * An athlete searching for "beh" should find "Běh", and nobody reaches for the
 * shift key mid-search. Accents are stripped and case folded on both sides.
 */
function foldForSearch(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function CategoryFilterChips({ categories, categoryCounts, categoryId, onChange, style }) {
  const chips = [
    { id: INTERVAL_CAT_ALL, label: tr('all'), color: 'var(--lc-text-500)', count: categoryCounts[INTERVAL_CAT_ALL] },
    ...categories
      .filter(c => (categoryCounts[c.id] || 0) > 0)
      .map(c => ({ id: c.id, label: tc(c.label), color: c.color, count: categoryCounts[c.id] })),
    ...(categoryCounts[INTERVAL_CAT_UNCATEGORIZED] > 0
      ? [{ id: INTERVAL_CAT_UNCATEGORIZED, label: tr('uncategorized'), color: 'var(--lc-text-400)', count: categoryCounts[INTERVAL_CAT_UNCATEGORIZED] }]
      : []),
  ];
  return (
    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', ...style }}>
      {chips.map((c) => {
        const active = categoryId === c.id;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onChange(c.id)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '3px 9px', borderRadius: 9999,
              border: active ? `1px solid ${c.color}` : '1px solid rgba(var(--lc-brand-rgb),.18)',
              background: active ? hexToRgba(c.color, 0.16) : 'rgba(var(--lc-glass-rgb),.55)',
              color: active ? c.color : 'var(--lc-text-500)',
              fontFamily: 'inherit', fontSize: 10, fontWeight: 700,
              cursor: 'pointer',
              WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.color, flexShrink: 0 }} />
            {c.label}
            <span style={{ fontVariantNumeric: 'tabular-nums', opacity: 0.75 }}>{c.count}</span>
          </button>
        );
      })}
    </div>
  );
}

// Parse a "result" interval's duration (seconds). Mirrors TrainingComparison.
// Handles both time-based intervals (duration is seconds) and distance-based
// intervals (duration field actually holds the distance — e.g. "800" for 800m
// — so we derive time from distance × pace).
function parseResultDurationSec(r) {
  if (!r) return 0;
  if (r.durationSeconds > 0) return r.durationSeconds;
  const stravaDur = Number(r.moving_time ?? r.elapsed_time ?? r.totalTimerTime ?? r.totalElapsedTime ?? 0);
  if (stravaDur > 0) return stravaDur;
  // Distance-type intervals: derive time from distance + pace (power field
  // stores pace as sec/km for run / sec/100m for swim).
  if (r.durationType === 'distance') {
    const distM = Number(r.distanceMeters || r.distance || r.duration) || 0;
    if (distM > 0) {
      // Pace can be MM:SS string or numeric string of seconds
      let paceSec = 0;
      const p = r.power;
      if (typeof p === 'string') {
        const mmss = p.trim().match(/^(\d+):(\d{2})$/);
        if (mmss) paceSec = Number(mmss[1]) * 60 + Number(mmss[2]);
        else if (/^\d+(\.\d+)?$/.test(p.trim())) paceSec = Number(p);
      } else if (typeof p === 'number') {
        paceSec = p;
      }
      if (paceSec > 0) {
        // Pace assumed sec/km unless distance suggests swim (≤ 1000m laps usually)
        // — bar width doesn't need to be exact, just proportional.
        return (distM / 1000) * paceSec;
      }
      // No pace info — fall back to distance as a relative weight so the
      // bars at least get sized proportionally to the lap's distance.
      return distM;
    }
  }
  if (r.durationType === 'time' && typeof r.duration === 'number' && r.duration > 0) return r.duration;
  if (typeof r.duration === 'string') {
    const parts = r.duration.split(':');
    if (parts.length === 2) return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    if (parts.length === 3) return parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseInt(parts[2], 10);
  }
  if (typeof r.duration === 'number' && r.duration > 0) return r.duration;
  return 0;
}

// Average over an array of numbers, ignoring null/0
function avgOf(arr, key) {
  const vals = arr.map(x => Number(x?.[key])).filter(v => Number.isFinite(v) && v > 0);
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}


// Enrich a training before passing to ActivityFullModal — fills in summary
// stats from the `results` interval array when no execution data exists, so
// the Summary tab is useful for regular (manually-logged) trainings too.
// Also sets the prefixed `id` (`strava-…` / `fit-…` / `regular-…`) so the
// modal's detail-loader hits the right endpoint.
function enrichForModal(t) {
  if (!t) return t;
  const results = Array.isArray(t.results) ? t.results : [];
  const hasResults = results.length > 0;

  const totalSecsFromResults = hasResults
    ? results.reduce((s, r) => s + parseResultDurationSec(r), 0)
    : 0;
  const totalDistFromResults = hasResults
    ? results.reduce((s, r) => s + (Number(r.distanceMeters || r.distance) || 0), 0)
    : 0;

  const { kind, id } = resolveActivitySource(t);
  const prefixedId = id ? `${kind}-${id}` : (t.id || t._id);

  return {
    ...t,
    // CRITICAL: ActivityFullModal fetches detail by parsing the prefix on `id`
    id: prefixedId,
    type: t.type || kind,
    // Duration: prefer existing actual values, else sum of intervals
    totalTime: t.totalTime || t.movingTime || t.elapsedTime || t.totalElapsedTime || (totalSecsFromResults > 0 ? totalSecsFromResults : undefined),
    movingTime: t.movingTime || (totalSecsFromResults > 0 ? totalSecsFromResults : undefined),
    duration:   t.duration   || (totalSecsFromResults > 0 ? totalSecsFromResults : undefined),
    // Distance
    distance: t.distance || t.totalDistance || (totalDistFromResults > 0 ? totalDistFromResults : undefined),
    // Aggregates
    avgPower:     t.avgPower     ?? t.averagePower     ?? avgOf(results, 'power'),
    avgHeartRate: t.avgHeartRate ?? t.averageHeartRate ?? avgOf(results, 'heartRate'),
    maxHeartRate: t.maxHeartRate ?? t.maxHr            ?? (results.length ? Math.max(...results.map(r => Number(r.heartRate) || 0)) : null),
    maxPower:     t.maxPower     ?? (results.length ? Math.max(...results.map(r => Number(r.power) || 0)) : null),
    // Surface intervals as laps so the Laps tab appears
    laps: (Array.isArray(t.laps) && t.laps.length > 0)
      ? t.laps
      : results.map((r, i) => ({
          lapNumber: i + 1,
          moving_time:       parseResultDurationSec(r),
          elapsed_time:      parseResultDurationSec(r),
          distance:          Number(r.distanceMeters || r.distance) || 0,
          average_watts:     Number(r.power)     || null,
          average_heartrate: Number(r.heartRate) || null,
          lactate:           r.lactate != null ? Number(r.lactate) : null,
          intervalType:      r.intervalType,
        })),
    // Keep the original results array too — some renderers prefer it
    results,
  };
}

// Get a numeric metric from an interval/lap (handles regular trainings + Strava laps)
function getIntervalMetric(item, metric) {
  if (!item) return null;
  const v = (
    metric === 'power'     ? (item.power ?? item.average_watts ?? item.avgPower) :
    metric === 'heartRate' ? (item.heartRate ?? item.average_heartrate ?? item.avgHeartRate) :
    metric === 'lactate'   ? (item.lactate ?? item.lactateValue ?? item.mmol) :
    metric === 'RPE'       ? (item.RPE ?? item.rpe) :
    null
  );
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Returns an array of intervals (or laps) from a training
function getIntervals(t) {
  if (!t) return [];                      // ← guard against undefined activity
  if (Array.isArray(t.results) && t.results.length > 0) return t.results;
  if (Array.isArray(t.laps) && t.laps.length > 0) return t.laps;
  return [];
}

// Training History chart: list API often ships lactate-only stub laps. Pull the
// cached Strava detail laps when available and merge saved lactate/RPE edits.
function getIntervalsForChart(t, stravaLapsCache = {}, garminLapsCache = {}) {
  if (!t) return [];

  let intervals = [];
  if (isStravaActivityShape(t)) {
    const rawId = resolveStravaNumericId(t);
    const cached = rawId ? stravaLapsCache[rawId] : null;
    if (Array.isArray(cached) && cached.length > 0) {
      const stubLaps = Array.isArray(t.laps) ? t.laps : [];
      intervals = mergeLapsPreserveLactate(cached, stubLaps);
    }
  } else if (isGarminActivityShape(t)) {
    // Garmin ships the same lactate-only stubs in the list as Strava does, so
    // it needs the same detail fetch behind it — without one, a Garmin ride
    // charted as a flat row of empty laps.
    const rawId = resolveGarminActivityId(t);
    const cached = rawId ? garminLapsCache[rawId] : null;
    if (Array.isArray(cached) && cached.length > 0) {
      const stubLaps = Array.isArray(t.laps) ? t.laps : [];
      intervals = mergeLapsPreserveLactate(cached, stubLaps);
    }
  }

  if (intervals.length === 0) {
    if (Array.isArray(t.results) && t.results.length > 0 && resultsHaveContent(t.results)) {
      intervals = t.results;
    } else if (Array.isArray(t.laps) && t.laps.length > 0 && hasDetailedLaps(t)) {
      intervals = t.laps;
    } else if (Array.isArray(t.results) && t.results.length > 0) {
      intervals = t.results;
    } else if (Array.isArray(t.laps) && t.laps.length > 0) {
      intervals = t.laps;
    }
  } else if (Array.isArray(t.results) && t.results.length > 0) {
    // Which row belongs to which lap. A training's results are usually a
    // subset — recoveries deselected, warm-up dropped — so the row at position
    // 10 is not the eleventh lap, and merging by position put a reading taken
    // after the eighth rep onto the fifth. Same rule the web charts use, from
    // the same place, so the two cannot drift apart again.
    const byLap = resultsByLapIndex(t.results);
    intervals = intervals.map((lap, i) => {
      const r = byLap ? byLap.get(i) : t.results[i];
      if (!r) return lap;
      const merged = { ...lap };
      if (r.lactate != null && merged.lactate == null) merged.lactate = r.lactate;
      if (r.mmol != null && merged.lactate == null) merged.lactate = r.mmol;
      if (r.RPE != null && merged.RPE == null) merged.RPE = r.RPE;
      if (r.rpe != null && merged.rpe == null) merged.rpe = r.rpe;
      if (r.intervalType) merged.intervalType = r.intervalType;
      return merged;
    });
  }

  return intervals;
}

// Laps are fetched in the background for this many days back; older
// sessions load theirs only when opened.
const BACKGROUND_LAP_DAYS = 120;

function needsStravaLapFetch(t, stravaLapsCache = {}) {
  if (!isStravaActivityShape(t)) return false;
  if (hasDetailedLaps(t)) return false;
  const rawId = resolveStravaNumericId(t);
  if (!rawId) return false;
  return !(rawId in stravaLapsCache);
}

function needsGarminLapFetch(t, garminLapsCache = {}) {
  if (!isGarminActivityShape(t)) return false;
  if (hasDetailedLaps(t)) return false;
  const rawId = resolveGarminActivityId(t);
  if (!rawId) return false;
  return !(rawId in garminLapsCache);
}

// ─── chart palette ────────────────────────────────────────────────────────────

const SERIES_COLORS = ['var(--lc-brand-ink)', '#22C55E', '#F97316', '#06B6D4', '#A855F7', '#EAB308', '#EF4444'];

// Per-session purple-ish shades (chronological — older lighter, newer darker)
function sessionShade(idx, total) {
  const t = total <= 1 ? 1 : idx / (total - 1);
  // Lerp from soft lavender to deep purple
  const lerp = (a, b) => Math.round(a + (b - a) * t);
  const r = lerp(196, 109);
  const g = lerp(181, 88);
  const b = lerp(253, 217);
  return `rgb(${r},${g},${b})`;
}

// True when a lap should be treated as warm-up or cool-down for the
// "Hide warm-up & cool-down" comparison-chart toggle. We trust an explicit
// intervalType / isRecovery flag, and fall back to a position heuristic for
// raw Strava laps (which have no intervalType): the first and last lap of a
// session with ≥ 3 laps are almost always warm-up / cool-down for the
// repeated-workout use case the comparison chart is built around.
function isWarmupOrCooldown(iv, idx, total) {
  const t = String(iv?.intervalType || '').toLowerCase();
  if (t === 'warmup' || t === 'cooldown') return true;
  if (iv?.isRecovery === true) return true;
  // Heuristic fallback for laps without intervalType.
  if (total >= 3 && (idx === 0 || idx === total - 1)) return true;
  return false;
}

// Bar colour mirrors the LapsBarChart palette inside TrainingForm so the two
// charts read as the same kind of visualisation:
//   warmup  → amber
//   cooldown → sky
//   recovery → gray
//   work / unknown + lactate → red
//   work / unknown (no lactate) → fall back to per-session purple shade
//
// Red and not violet: the session shades are themselves purples, so a measured
// interval in violet read as one more shade of the same scale rather than a
// mark. The web charts made the same move for the same reason.
function lapBarColor({ intervalType, lactate, sessionShade: shade, isSelected = false }) {
  const t = String(intervalType || '').toLowerCase();
  if (t === 'warmup')   return isSelected ? '#d97706' : '#fbbf24';
  if (t === 'cooldown') return isSelected ? '#0284c7' : '#38bdf8';
  if (t === 'recovery') return isSelected ? 'var(--lc-text-500)' : 'var(--lc-line-300)';
  // work or untyped
  if (lactate != null)  return isSelected ? 'var(--lc-red-ink)' : '#ef4444';
  return shade;
}

// Get lactate from an interval / lap
function intervalLactate(item) {
  const v = item?.lactate ?? item?.lactateValue ?? item?.mmol;
  return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
}

// Compute pace seconds/km from a result interval (run/swim)
function intervalPaceSec(item, sport) {
  if (!item) return null;
  // Realistic pace bounds upfront so every branch can validate.
  const minSec = sport === 'swim' ? 25 : 100;
  const maxSec = sport === 'swim' ? 600 : 1200;
  const inRange = (n) => Number.isFinite(n) && n >= minSec && n <= maxSec;
  // Direct pace fields
  if (item.paceSeconds && inRange(item.paceSeconds)) return item.paceSeconds;
  // Try to read pace from `pace` first, then `power`. Run/swim Training
  // records store pace inside `power` — TrainingForm submits it either as
  // "MM:SS" (free-text) OR as a plain numeric string of seconds. We must
  // ONLY accept a raw number when we know the sport is run/swim, otherwise
  // a wattage value (e.g. 250 W) would be mistaken for "4:10/km".
  const allowNumeric = sport === 'run' || sport === 'swim';
  const paceFromField = (v) => {
    if (v == null) return null;
    if (typeof v === 'string') {
      const s = v.trim();
      const mmss = s.match(/^(\d+):(\d{2})$/);
      if (mmss) {
        const m = Number(mmss[1]);
        const sec = Number(mmss[2]);
        if (Number.isFinite(m) && Number.isFinite(sec)) {
          const total = m * 60 + sec;
          // Always require realistic pace bounds. A "48:19" value on a 28 m
          // recovery lap is not a real pace; without this guard it blows up
          // the bar-chart Y axis.
          if (total >= minSec && total <= maxSec) return total;
          return null;
        }
      }
      if (allowNumeric && /^\d+(\.\d+)?$/.test(s)) {
        const n = Number(s);
        if (n >= minSec && n <= maxSec) return n;
      }
    } else if (typeof v === 'number' && allowNumeric && v >= minSec && v <= maxSec) {
      return v;
    }
    return null;
  };
  for (const candidate of [item.pace, item.power]) {
    const p = paceFromField(candidate);
    if (p != null) return p;
  }
  // Derived: distance + duration
  const dist = Number(item.distanceMeters || item.distance) || 0;
  const dur  = parseResultDurationSec(item);
  if (dist > 0 && dur > 0) {
    const pace = (dur / dist) * 1000; // sec per km
    // Convert to sec/100m for swim
    if (sport === 'swim') {
      const pace100 = pace / 10;
      if (pace100 >= minSec && pace100 <= maxSec) return pace100;
      return null;
    }
    if (pace >= minSec && pace <= maxSec) return pace;
    return null;
  }
  const speed = Number(item.average_speed) || 0; // m/s
  if (speed > 0) {
    const sec = sport === 'swim' ? 100 / speed : 1000 / speed;
    if (sec >= minSec && sec <= maxSec) return sec;
  }
  return null;
}

/**
 * Y-domain for pace charts (fast edge = yLo, slow edge = yHi).
 * Outlier slow laps still render — clamp values to this range when plotting.
 */
function computePaceYDomain(laps, sport) {
  const valOf = (l) => l.value ?? l.y;
  const allVals = laps.map(valOf).filter(v => v != null && v > 0);
  if (allVals.length === 0) return { yLo: 180, yHi: 420 };

  const isRun = sport === 'run';
  const isSwim = sport === 'swim';
  const absurdSlow = isSwim ? 600 : 900;
  const maxSlowCap = isSwim ? 360 : 300;

  const scaleVals = laps
    .map(l => ({
      v: valOf(l),
      durationSec: l.durationSec || 0,
      dist: l.dist || 0,
      intervalType: l.intervalType,
    }))
    .filter(({ v, durationSec, dist, intervalType }) => {
      if (!v || v <= 0) return false;
      const lapType = String(intervalType || '').toLowerCase();
      if (lapType && lapType !== 'work') return false;
      if (isRun || isSwim) {
        if (durationSec > 0 && durationSec < 30) return false;
        if (dist > 0 && dist < 100) return false;
        if (v > absurdSlow) return false;
      }
      return true;
    })
    .map(x => x.v);

  let scaleValues = scaleVals.length >= 2 ? scaleVals : allVals.filter(v => v <= absurdSlow);
  if (scaleValues.length === 0) {
    const sorted = [...allVals].sort((a, b) => a - b);
    scaleValues = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.9)));
  }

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

  const avg = scaleValues.reduce((a, b) => a + b, 0) / scaleValues.length;
  const globalSlow = Math.max(...scaleValues);

  const plausibleFast = allVals.filter(v => v <= absurdSlow);
  const globalFast = plausibleFast.length ? Math.min(...plausibleFast) : Math.min(...scaleValues);

  const fastPad = isSwim ? 3 : 8;
  const slowPad = isSwim ? 5 : 12;

  // Fast edge (top): only slightly faster than the quickest lap.
  let yLo = Math.max(isSwim ? 25 : 60, globalFast - fastPad);
  yLo = Math.floor(yLo / 5) * 5;

  // Slow edge: symmetric around average, capped at a sensible walk/jog ceiling.
  const halfSpan = Math.max(avg - yLo, globalSlow - avg + slowPad, 20);
  let yHi = Math.min(maxSlowCap, avg + halfSpan);
  yHi = Math.max(yHi, yLo + 25);

  return { yLo, yHi };
}

// ─── session bar chart (the new TrainingPeaks-style view) ────────────────────
// Each session is a CLUSTER of bars on the X-axis (one bar per lap).
// Older sessions are on the LEFT, newest on the RIGHT.
// Bars with a recorded lactate value are highlighted in warm tones.
// X-axis labels show every Nth session date.

// Colour a bar by its value: lighter = easier, darker = harder (pace inverts
// so a faster lap reads darker). Mirrors SessionProgressChart.
function _hexToRgb(h) {
  let s = String(h || '').replace('#', '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [118, 126, 181];
}
function _rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}
function _mixHex(h1, h2, t) {
  const a = _hexToRgb(h1), b = _hexToRgb(h2);
  return _rgbToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}
function valueShade(value, lo, hi, base, invert = false) {
  let r = hi > lo ? (value - lo) / (hi - lo) : 0.5;
  r = Math.max(0, Math.min(1, r));
  if (invert) r = 1 - r;
  return _mixHex(_mixHex('#ffffff', base, 0.32), _mixHex(base, '#1e1b4b', 0.18), r);
}

function SessionBarChart({ sessions, metric, sport, user = null, unitSystem = 'metric', highlightId, onSessionTap, onLapEditLactate, hideWarmCool = false, stravaLapsCache = {}, garminLapsCache = {} }) {
  // Wider left gutter so pace ("4:35/km") and 3-digit power Y labels fit.
  const W = 320, H = 230, padLeft = 46, padRight = 14, padTop = 14, padBottom = 28;
  const padX = padLeft;
  // For run/swim: ALWAYS use pace, regardless of metric tab (it's the natural unit).
  // For bike: use the chosen metric.
  const sportIsPace = sport === 'run' || sport === 'swim';
  const isPace = sportIsPace && metric === 'power';

  // Selection state — tapped lap shows its details ABOVE the chart in a fixed
  // info row instead of a floating popup. Tap the same bar (or empty area)
  // to deselect.
  const [selected, setSelected] = useState(null);
  // { sessionId, lapIdx, sessionTitle, sessionDate, sessionColor,
  //   value, lactate, durationSec, session }
  const clearSelection = () => setSelected(null);

  // Build per-session data with full per-lap details so the SelectedLapInfo
  // strip can show distance, time, HR, lactate, RPE alongside the active metric.
  const data = useMemo(() => {
    return sessions.map((s, i) => {
      let intervals = getIntervalsForChart(s, stravaLapsCache, garminLapsCache);
      if (hideWarmCool) {
        // Drop warm-up + cool-down (and recovery) intervals from the
        // comparison chart so we only compare the meat of the workout.
        const total = intervals.length;
        intervals = intervals.filter((iv, i) => !isWarmupOrCooldown(iv, i, total));
      }
      const laps = intervals.map((iv, idx) => {
        let v = null;
        if (isPace) v = intervalPaceSec(iv, sport);
        else        v = getIntervalMetric(iv, metric);
        const durSec = parseResultDurationSec(iv) ||
                       Number(iv.moving_time || iv.elapsed_time) || 0;
        const hr = Number(iv.heartRate ?? iv.average_heartrate ?? iv.avgHeartRate) || null;
        const dist = Number(iv.distanceMeters ?? iv.distance) || null;
        const pace = (sport === 'run' || sport === 'swim') ? intervalPaceSec(iv, sport) : null;
        const power = sport === 'bike'
          ? Number(iv.power ?? iv.average_watts ?? iv.avgPower) || null
          : null;
        const rpe = Number(iv.RPE ?? iv.rpe) || null;
        return {
          idx,
          value: v,
          lactate: intervalLactate(iv),
          intervalType: iv?.intervalType || null,
          durationSec: durSec,
          hr, dist, pace, power, rpe,
          // The interval as it arrived, so the info strip can read cadence,
          // normalized power and the rest without every field being lifted
          // onto this object one at a time.
          raw: iv,
          sport,
          // Strava halves run cadence; the source is a property of the
          // activity, not of the lap, so it has to be carried down here.
          isStrava: String(activityKey(s) || '').startsWith('strava-'),
        };
      }).filter(l => l.value != null && l.value > 0);
      return {
        id: activityKey(s),
        date: getDate(s),
        laps,
        color: sessionShade(i, sessions.length),
        meta: s,
      };
    }).filter(s => s.laps.length > 0);
  }, [sessions, metric, isPace, sport, hideWarmCool, stravaLapsCache, garminLapsCache]);

  if (data.length === 0) {
    return (
      <div style={{ height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11 }}>
        {tr('list.noMetric', { metric: tr(`metric.${isPace && metric !== 'RPE' ? 'pace' : metric}`) })}
      </div>
    );
  }

  // Y-domain — for pace, ignore absurdly slow laps so one standing segment
  // doesn't squash every real interval into the top sliver of the chart.
  const allLaps = data.flatMap(s => s.laps);
  const _allV = allLaps.map(l => l.value);
  const valMin = _allV.length ? Math.min(..._allV) : 0;
  const valMax = _allV.length ? Math.max(..._allV) : 1;
  let yLo;
  let yHi;
  if (isPace) {
    ({ yLo, yHi } = computePaceYDomain(allLaps, sport));
  } else {
    const allVals = allLaps.map(l => l.value);
    const yMin = Math.min(...allVals);
    const yMax = Math.max(...allVals);
    const yPad = (yMax - yMin) * 0.1 || 1;
    yLo = Math.max(0, yMin - yPad);
    yHi = yMax + yPad;
  }

  // For pace: faster (smaller seconds) at TOP, slower at BOTTOM.
  // For power/HR/lactate/RPE: higher value at TOP.
  const py = (v) => {
    if (isPace) {
      const clamped = Math.max(yLo, Math.min(yHi, v));
      return padTop + ((clamped - yLo) / (yHi - yLo || 1)) * (H - padTop - padBottom);
    }
    return H - padBottom - ((v - yLo) / (yHi - yLo || 1)) * (H - padTop - padBottom);
  };

  // X geometry — sessions are sized PROPORTIONAL to total session duration,
  // and within each session, lap widths are proportional to the lap's duration
  // (so a 30-min interval reads as wider than a 1-min recovery).
  const innerW = W - padLeft - padRight;
  const sessionGap = 8;
  const totalGaps = sessionGap * (data.length - 1);
  // Duration per session, or lap count for every session when any one of them
  // is untimed — never the two mixed, which handed an untimed 10-lap session
  // a weight of 10 against a timed one's 3000 and squashed it to a few pixels.
  // See utils/trainingCardSummary.
  const sessionTotals = sessionWidthWeights(data);
  const grandTotal = sessionTotals.reduce((a, b) => a + b, 0) || 1;
  // Each session gets width proportional to its total duration
  const sessionWs = sessionTotals.map(d => (innerW - totalGaps) * (d / grandTotal));
  const lapGap = 0.8;

  // Y-axis labels (3 ticks)
  const ticks = [yLo, yLo + (yHi - yLo) / 2, yHi];

  // X labels — pick ~3 evenly spaced session dates
  const labelStep = Math.max(1, Math.ceil(data.length / 3));
  const labeledIdxs = data.map((_, i) => i).filter(i =>
    i === 0 || i === data.length - 1 || i % labelStep === 0
  );

  const fmtY = (v) => isPace ? fmtPace(v, unitSystem, sport) : Math.round(v).toString();

  // Format the tapped value for the tooltip
  const fmtTooltipValue = (v) => {
    if (isPace) return fmtPace(v, unitSystem, sport);
    const unit = metric === 'power' ? 'W' : metric === 'heartRate' ? 'bpm' : metric === 'lactate' ? 'mmol' : '';
    return `${Math.round(v)}${unit ? ' ' + unit : ''}`;
  };

  return (
    <div style={{ position: 'relative', width: '100%' }}
      onClick={(e) => {
        // Tap on chart background (not a bar) → clear selection
        if (e.target.tagName !== 'rect') clearSelection();
      }}
    >
    {/* Selected-lap info row — sits ABOVE the chart so the user always sees
        which lap they tapped without a popup obscuring the bars. */}
    <SelectedLapInfo
      selected={selected}
      user={user}
      unitSystem={unitSystem}
      onOpen={() => {
        if (!selected) return;
        const s = selected.session;
        clearSelection();
        onSessionTap && onSessionTap(s);
      }}
      onEditLactate={onLapEditLactate ? () => {
        if (!selected) return;
        const sessionMeta = selected.session;
        const lapIdx = selected.lapIdx;
        clearSelection();
        onLapEditLactate(sessionMeta, lapIdx);
      } : undefined}
      onClear={clearSelection}
      formatValue={fmtTooltipValue}
    />
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      style={{ width: '100%', height: H, display: 'block' }}>

      {/* Y grid lines + labels */}
      {ticks.map((t, i) => (
        <g key={`y-${i}`}>
          <line x1={padLeft} y1={py(t)} x2={W - padRight} y2={py(t)}
            stroke="rgba(var(--lc-brand-rgb),.08)" strokeDasharray="2 4" />
          <text x={padLeft - 4} y={py(t)} dy="3"
            textAnchor="end"
            style={{ fontSize: 8.5, fill: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {fmtY(t)}
          </text>
        </g>
      ))}

      {/* Baseline */}
      <line x1={padLeft} y1={H - padBottom} x2={W - padRight} y2={H - padBottom}
        stroke="rgba(var(--lc-brand-rgb),.18)" />

      {/* Session clusters — each session's width is proportional to its total
          duration; each lap's width within a session is proportional to lap duration. */}
      {(() => {
        let runningX = padX;
        return data.map((s, si) => {
          const sessionW = sessionWs[si];
          const clusterX = runningX;
          runningX += sessionW + sessionGap;

          // Lap widths inside this session, on the axis the sport is written
          // in: a ride is read in time, a run and a swim in distance. Time for
          // everything drew a pool set and an interval run in proportions
          // neither was written in — and it is the rule the calendar
          // thumbnails and the web charts already use, so one session keeps
          // its shape wherever it is drawn. Falls back to the other measure
          // for a session that only carries one of the two.
          const lapDists = s.laps.map(l => Number(l.dist) || 0);
          const lapTimes = s.laps.map(l => l.durationSec || 0);
          const sumOf = (xs) => xs.reduce((a, b) => a + (b > 0 ? b : 0), 0);
          const primaryMeasure = sportIsPace ? lapDists : lapTimes;
          const lapMeasure = sumOf(primaryMeasure) > 0
            ? primaryMeasure
            : (sportIsPace ? lapTimes : lapDists);
          const lapDurs = lapMeasure.map(v => (v > 0 ? v : 1));
          const lapTotal = lapDurs.reduce((a, b) => a + b, 0) || 1;
          const innerLapW = sessionW - (s.laps.length - 1) * lapGap;
          // Per-lap widths (with a sane minimum so very short recoveries are still visible)
          const minLap = 2;
          let lapWs = lapDurs.map(d => (innerLapW * d) / lapTotal);
          // Enforce minimum, then redistribute extra from larger bars
          const undersized = lapWs.filter(w => w < minLap).length;
          if (undersized > 0) {
            const deficit = lapWs.reduce((acc, w) => acc + Math.max(0, minLap - w), 0);
            const sumLarge = lapWs.reduce((acc, w) => acc + (w >= minLap ? w : 0), 0) || 1;
            lapWs = lapWs.map(w => w < minLap ? minLap : Math.max(minLap, w - deficit * (w / sumLarge)));
          }

          const isHighlight = highlightId && s.id === highlightId;
          const dimmed      = highlightId && !isHighlight;

          return (
            <g key={s.id}
              style={{
                opacity: dimmed ? 0.2 : 1,
                transition: 'opacity .25s ease',
              }}
            >
              {s.laps.map((l, li) => {
                const lapW = lapWs[li];
                const xOffset = lapWs.slice(0, li).reduce((a, b) => a + b + lapGap, 0);
                const x = clusterX + xOffset;
                const top = py(l.value);
                const baselineY = H - padBottom;
                const barTop = Math.min(top, baselineY);
                const h = Math.abs(baselineY - top);

                const isSelectedBar = selected
                  && selected.sessionId === s.id
                  && selected.lapIdx === li + 1;

                // Colour by value (light = easy, dark = hard; pace inverts).
                // Lactate laps keep the accent; selected bar the full colour.
                const fill = l.lactate != null
                  ? lapBarColor({ intervalType: l.intervalType, lactate: l.lactate, sessionShade: s.color, isSelected: isSelectedBar })
                  : isSelectedBar
                    ? s.color
                    : valueShade(l.value, valMin, valMax, s.color, isPace);

                // Tap a bar → select (or deselect on second tap of same bar)
                const handleBarTap = (e) => {
                  e.stopPropagation();
                  if (isSelectedBar) { clearSelection(); return; }
                  setSelected({
                    sessionId: s.id,
                    session: s.meta,
                    sessionDate: s.date,
                    sessionTitle: s.meta?.title || s.meta?.name || s.meta?.titleManual || 'Training',
                    sessionColor: s.color,
                    lapIdx: li + 1,
                    lapCount: s.laps.length,
                    value: l.value,
                    lactate: l.lactate,
                    durationSec: l.durationSec,
                    hr: l.hr,
                    dist: l.dist,
                    pace: l.pace,
                    power: l.power,
                    rpe: l.rpe,
                    raw: l.raw,
                    isStrava: l.isStrava,
                    sport,
                    isPace,
                    metric,
                  });
                };

                // Selected bar: keep the bar clean (no harsh black outline)
                // and instead drop a small caret + value label above it. The
                // caret + label sit on TOP of the bar so the user can see
                // exactly which bar is active without occluding the colour.
                const caretX = x + lapW / 2;
                return (
                  <g key={li}>
                    <rect
                      x={x}
                      y={barTop}
                      width={lapW}
                      height={Math.max(1.5, h)}
                      rx={Math.min(2, lapW / 2)}
                      fill={fill}
                      onClick={handleBarTap}
                      style={{
                        transformOrigin: `${x + lapW / 2}px ${baselineY}px`,
                        animation: `ndBarGrow .55s ${100 + si * 50 + li * 25}ms cubic-bezier(.22,1,.36,1) both`,
                        cursor: 'pointer',
                        filter: selected && !isSelectedBar ? 'opacity(0.45)' : 'none',
                        transition: 'filter .2s ease',
                      }}
                    />
                    {isSelectedBar && (
                      <g pointerEvents="none">
                        {/* Bottom underline pip — same colour as the bar so it
                            reads as part of it, not a foreign black border. */}
                        <rect
                          x={x}
                          y={baselineY + 1.5}
                          width={lapW}
                          height={2.5}
                          rx={1.25}
                          fill={fill}
                        />
                        {/* Caret hovering just above the bar */}
                        <path
                          d={`M ${caretX - 3} ${Math.max(barTop - 6, padTop)} L ${caretX + 3} ${Math.max(barTop - 6, padTop)} L ${caretX} ${Math.max(barTop - 2, padTop + 4)} Z`}
                          fill={fill}
                        />
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Session date label below cluster — only on labeled positions */}
              {labeledIdxs.includes(si) && (
                <text
                  x={clusterX + sessionW / 2}
                  y={H - 10}
                  textAnchor="middle"
                  style={{
                    fontSize: 9, fontWeight: 700,
                    fill: isHighlight ? 'var(--lc-brand-ink)' : 'var(--lc-text-400)',
                    fontVariantNumeric: 'tabular-nums',
                    transition: 'fill .2s ease',
                  }}
                >
                  {s.date.toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'numeric', year: '2-digit' })}
                </text>
              )}
            </g>
          );
        });
      })()}
    </svg>

    </div>
  );
}

// Which of the lap's own numbers the strip adds. DIST, TIME, PACE, PWR, HR,
// LAC and RPE are already chips above, lifted off the interval by this page —
// listing them again would print each one twice.
const STRIP_EXTRA_LABELS = ['speed', 'NP', 'max', 'cad', 'elev'];

// ─── Metric — tiny LABEL · VALUE pair used inside SelectedLapInfo ──────────

function Metric({ label, value, color }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 3, lineHeight: 1.1 }}>
      <span style={{
        fontSize: 8.5, fontWeight: 800, color: 'var(--lc-text-400)',
        letterSpacing: '0.04em', textTransform: 'uppercase',
      }}>{label}</span>
      <span style={{
        fontSize: 10.5, fontWeight: 700,
        color: color || 'var(--lc-ink)',
      }}>{value}</span>
    </span>
  );
}

// ─── SelectedLapInfo — fixed strip above the chart showing tapped lap ────────
// Replaces the floating popup so the chart stays unobscured. Always reserves
// vertical space; shows a hint when nothing is selected.

function SelectedLapInfo({ selected, onOpen, onEditLactate, onClear, formatValue, user = null, unitSystem = 'metric' }) {
  const empty = !selected;
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        minHeight: 44,
        marginBottom: 6,
        padding: '6px 9px',
        borderRadius: 10,
        background: empty ? 'rgba(var(--lc-brand-rgb),.06)' : 'rgba(var(--lc-glass-rgb),.7)',
        border: `1px solid ${empty ? 'rgba(var(--lc-brand-rgb),.14)' : (selected.sessionColor + '55')}`,
        display: 'flex', alignItems: 'center', gap: 8,
        transition: 'background .2s ease, border-color .2s ease',
      }}
    >
      {empty ? (
        <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)', fontWeight: 600 }}>
          {tr('list.tapBar')}
        </span>
      ) : (
        <>
          <div style={{
            minWidth: 0, flex: 1, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap',
            fontSize: 10, fontVariantNumeric: 'tabular-nums', color: 'var(--lc-text-500)',
          }}>
            {/* Primary value = the selected metric; chips never repeat it. */}
            <span style={{ fontSize: 12, fontWeight: 800, color: selected.sessionColor }}>{formatValue(selected.value)}</span>
            {selected.dist > 0 && (
              <Metric label={tr('caps.dist')} value={formatActivityDistance(selected.dist, user) || '—'} />
            )}
            {selected.durationSec > 0 && (
              <Metric label={tr('caps.time')} value={
                selected.durationSec >= 60
                  ? `${Math.floor(selected.durationSec / 60)}:${String(Math.round(selected.durationSec % 60)).padStart(2, '0')}`
                  : `${Math.round(selected.durationSec)}s`
              } />
            )}
            {selected.pace > 0 && selected.sport !== 'bike' && !selected.isPace && (
              <Metric label={tr('caps.pace')} value={fmtPace(selected.pace, unitSystem, selected.sport || 'run')} />
            )}
            {selected.power > 0 && selected.metric !== 'power' && (
              <Metric label={tr('caps.power')} value={`${Math.round(selected.power)} W`} />
            )}
            {selected.hr > 0 && selected.metric !== 'heartRate' && (
              <Metric label={tr('caps.hr')} value={`${Math.round(selected.hr)} bpm`} color="var(--lc-red-ink-3)" />
            )}
            {selected.lactate != null && selected.metric !== 'lactate' && (
              <Metric label={tr('caps.lactate')} value={`${Number(selected.lactate).toFixed(1)} mmol`} color="var(--lc-amber-ink)" />
            )}
            {selected.rpe > 0 && selected.metric !== 'RPE' && (
              <Metric label="RPE" value={String(Math.round(selected.rpe))} />
            )}
            {/* The rest of what the lap recorded — speed, normalized power,
                peak power, cadence, climbing. The chips above cover what this
                page already lifted off the interval; these come straight off
                the lap, so a tapped interval reads the same here as it does in
                the calendar's detail view. */}
            {lapDetailStats(selected.raw, {
              movingSecs: selected.durationSec,
              unitSystem,
              sport: selected.sport,
              isStravaActivity: !!selected.isStrava,
              isRun: selected.sport === 'run',
              isSwim: selected.sport === 'swim',
            })
              .filter(([label]) => STRIP_EXTRA_LABELS.includes(label))
              .map(([label, value]) => (
                <Metric key={label} label={label} value={value} />
              ))}
          </div>
          {/* Lactate quick-edit — opens the TrainingForm for this session so
              the user can add/edit the lactate value for this specific lap
              without going through the preview modal. */}
          {onEditLactate && (
            <button
              onClick={onEditLactate}
              aria-label={tr('editLactate')}
              title={tr('editLactate')}
              style={{
                flexShrink: 0,
                padding: '5px 8px', borderRadius: 8,
                background: '#FEF3C7', border: '1px solid #FCD34D', color: 'var(--lc-amber-ink-2)',
                fontFamily: 'inherit', fontSize: 10.5, fontWeight: 800,
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 3h6v4l4 8a3 3 0 0 1-2.7 4H7.7A3 3 0 0 1 5 15l4-8V3z" />
                <line x1="9" y1="3" x2="15" y2="3" />
              </svg>
              {selected.lactate != null ? tr('edit') : tr('addLacShort')}
            </button>
          )}
          {/* Open + close */}
          <button
            onClick={onOpen}
            style={{
              flexShrink: 0,
              padding: '5px 10px', borderRadius: 8,
              background: selected.sessionColor, border: 'none', color: '#fff',
              fontFamily: 'inherit', fontSize: 10.5, fontWeight: 800,
              cursor: 'pointer',
              boxShadow: `0 2px 6px -1px ${selected.sessionColor}66`,
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {tr('open')}
          </button>
          <button
            onClick={onClear}
            aria-label={tr('clearSelection')}
            style={{
              flexShrink: 0,
              width: 22, height: 22, borderRadius: '50%',
              border: 'none', background: 'rgba(var(--lc-brand-rgb),.12)',
              color: 'var(--lc-brand-ink)', cursor: 'pointer', padding: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </>
      )}
    </div>
  );
}

// ─── grouped bar chart (legacy lap-grouped view) ─────────────────────────────
// For each interval/lap (X), show one bar per session side-by-side.
// Older sessions on the LEFT of each group, newest on the RIGHT (and bolder).

// eslint-disable-next-line no-unused-vars
function BarGroupChart({ sessions, metric, highlightId, onBarTap }) {
  const W = 320, H = 190, padX = 28, padTop = 14, padBottom = 22;

  // For each lap index, collect a value per session
  const maxLaps = useMemo(
    () => Math.max(...sessions.map(s => getIntervals(s).length), 0),
    [sessions]
  );

  if (maxLaps === 0) {
    return (
      <div style={{ height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11 }}>
        {tr('list.noIntervals')}
      </div>
    );
  }

  // Per-session colors
  const colorOf = (i) => SERIES_COLORS[i % SERIES_COLORS.length];

  // Collect all values for y-domain
  const allVals = [];
  sessions.forEach(s => {
    getIntervals(s).forEach(iv => {
      const v = getIntervalMetric(iv, metric);
      if (v != null) allVals.push(v);
    });
  });
  if (allVals.length === 0) {
    return (
      <div style={{ height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11 }}>
        {tr('list.noMetricSessions', { metric: tr(`metric.${metric}`) })}
      </div>
    );
  }
  const yMax = Math.max(...allVals);
  const yLo = 0;
  const yHi = yMax * 1.1;

  const py = (y) => H - padBottom - (y / (yHi - yLo || 1)) * (H - padTop - padBottom);

  // Group geometry
  const innerW   = W - padX * 2;
  const groupW   = innerW / maxLaps;
  const groupGap = Math.min(6, groupW * 0.18);
  const barsW    = groupW - groupGap;
  const barW     = Math.max(2, (barsW - (sessions.length - 1) * 1.5) / Math.max(sessions.length, 1));

  // Y-axis ticks (3)
  const ticks = [yLo, yHi / 2, yHi];

  // X-axis labels — pick 1, mid, max for compactness
  const xTicks = maxLaps >= 4
    ? [1, Math.round(maxLaps / 2), maxLaps]
    : Array.from({ length: maxLaps }, (_, i) => i + 1);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      style={{ width: '100%', height: H, display: 'block' }}>
      <defs>
        {sessions.map((_, i) => (
          <linearGradient key={`bg-grad-${i}`} id={`bg-grad-${i}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={colorOf(i)} stopOpacity="1" />
            <stop offset="1" stopColor={colorOf(i)} stopOpacity=".7" />
          </linearGradient>
        ))}
      </defs>

      {/* Y grid lines + labels */}
      {ticks.map((t, i) => (
        <g key={`y-${i}`}>
          <line x1={padX} y1={py(t)} x2={W - padX} y2={py(t)}
            stroke="rgba(var(--lc-brand-rgb),.08)" strokeDasharray="2 4" />
          <text x={padX - 4} y={py(t)} dy="3"
            textAnchor="end"
            style={{ fontSize: 8.5, fill: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(t)}
          </text>
        </g>
      ))}

      {/* X-axis baseline */}
      <line x1={padX} y1={H - padBottom} x2={W - padX} y2={H - padBottom}
        stroke="rgba(var(--lc-brand-rgb),.18)" />

      {/* Bars per lap */}
      {Array.from({ length: maxLaps }).map((_, lapIdx) => {
        const groupX = padX + lapIdx * groupW + groupGap / 2;

        return (
          <g key={`group-${lapIdx}`}>
            {sessions.map((s, si) => {
              const intervals = getIntervals(s);
              const iv = intervals[lapIdx];
              const v = iv ? getIntervalMetric(iv, metric) : null;
              if (v == null) return null;

              const id          = activityKey(s);
              const isHighlight = highlightId && id === highlightId;
              const dimmed      = highlightId && !isHighlight;
              const isLast      = si === sessions.length - 1;

              const x = groupX + si * (barW + 1.5);
              const top = py(v);
              const bottomY = H - padBottom;
              const h = bottomY - top;

              return (
                <g key={`bar-${si}`} style={{
                  opacity: dimmed ? 0.18 : 1,
                  transition: 'opacity .25s ease',
                  cursor: onBarTap ? 'pointer' : 'default',
                }}
                  onClick={() => onBarTap && onBarTap(s)}
                >
                  {/* Bar */}
                  <rect
                    x={x}
                    y={top}
                    width={barW}
                    height={h}
                    rx={Math.min(2, barW / 2)}
                    fill={`url(#bg-grad-${si})`}
                    stroke={isLast || isHighlight ? colorOf(si) : 'none'}
                    strokeWidth={isLast || isHighlight ? 1 : 0}
                    style={{
                      transformOrigin: `${x + barW / 2}px ${bottomY}px`,
                      animation: `ndBarGrow .55s ${100 + lapIdx * 35 + si * 25}ms cubic-bezier(.22,1,.36,1) both`,
                    }}
                  />
                  {/* Newest bar value above */}
                  {isLast && barW >= 12 && (
                    <text
                      x={x + barW / 2}
                      y={top - 3}
                      textAnchor="middle"
                      style={{
                        fontSize: 8.5, fontWeight: 800, fill: colorOf(si),
                        fontVariantNumeric: 'tabular-nums',
                        animation: `ndFadeIn .35s ${300 + lapIdx * 35}ms ease both`,
                      }}
                    >
                      {Math.round(v)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* X-axis labels (lap numbers) */}
      {xTicks.map((t, i) => {
        const groupX = padX + (t - 1) * groupW + groupW / 2;
        return (
          <text key={`x-${i}`} x={groupX} y={H - 4}
            textAnchor="middle"
            style={{ fontSize: 9, fill: 'var(--lc-text-400)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
            L{t}
          </text>
        );
      })}
    </svg>
  );
}

// ─── multi-line SVG chart ─────────────────────────────────────────────────────
// Each session is a colored polyline; X = interval index (1..n), Y = metric.

function MultiLineChart({ sessions, metric, sport = 'bike', user = null, unitSystem = 'metric', highlightId, onPointTap, hideWarmCool = false, stravaLapsCache = {}, garminLapsCache = {} }) {
  const W = 320, H = 170, padX = 26, padY = 18;

  // For run/swim the 'power' slot stores pace in seconds — same logic as SessionBarChart.
  const isPace = (sport === 'run' || sport === 'swim') && metric === 'power';

  const [selected, setSelected] = useState(null);
  const clearSelection = () => setSelected(null);
  const fmtTooltipValue = (v) => {
    if (isPace) return fmtPace(v, unitSystem, sport);
    const unit = metric === 'heartRate' ? 'bpm' : metric === 'lactate' ? 'mmol' : metric === 'power' ? 'W' : '';
    return `${Math.round(v)}${unit ? ' ' + unit : ''}`;
  };

  // Build per-session data points carrying full per-lap details so the
  // SelectedLapInfo strip can show distance / time / pace / HR / lactate.
  const series = useMemo(() => {
    return sessions.map((s, i) => {
      const sportKey = normSport(s.sport);
      let intervals = getIntervalsForChart(s, stravaLapsCache, garminLapsCache);
      if (hideWarmCool) {
        const total = intervals.length;
        intervals = intervals.filter((iv, i) => !isWarmupOrCooldown(iv, i, total));
      }
      const points = intervals.map((iv, idx) => {
        const v = isPace ? intervalPaceSec(iv, sportKey) : getIntervalMetric(iv, metric);
        if (v == null) return null;
        return {
          x: idx + 1,
          y: v,
          intervalType: iv?.intervalType || null,
          lactate: intervalLactate(iv),
          durationSec: parseResultDurationSec(iv) || Number(iv.moving_time || iv.elapsed_time) || 0,
          hr: Number(iv.heartRate ?? iv.average_heartrate ?? iv.avgHeartRate) || null,
          dist: Number(iv.distanceMeters ?? iv.distance) || null,
          pace: (sportKey === 'run' || sportKey === 'swim') ? intervalPaceSec(iv, sportKey) : null,
          power: sportKey === 'bike'
            ? Number(iv.power ?? iv.average_watts ?? iv.avgPower) || null
            : null,
          rpe: Number(iv.RPE ?? iv.rpe) || null,
          sport: sportKey,
          raw: iv,
          isStrava: String(activityKey(s) || '').startsWith('strava-'),
        };
      }).filter(Boolean);
      return {
        id: activityKey(s),
        date: getDate(s),
        color: SERIES_COLORS[i % SERIES_COLORS.length],
        points,
        meta: s,
      };
    }).filter(s => s.points.length >= 1);
  }, [sessions, metric, hideWarmCool, isPace, stravaLapsCache, garminLapsCache]);

  // Domain
  const allXs = series.flatMap(s => s.points.map(p => p.x));
  const allYs = series.flatMap(s => s.points.map(p => p.y));
  if (allXs.length === 0 || allYs.length === 0) {
    return (
      <div style={{ height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11 }}>
        {tr('list.noMetricSessions', { metric: tr(`metric.${isPace && metric !== 'RPE' ? 'pace' : metric}`) })}
      </div>
    );
  }

  const xMin = 1;
  const xMax = Math.max(...allXs, 2);
  let yLo;
  let yHi;
  if (isPace) {
    const paceLaps = series.flatMap(s => s.points.map(p => ({
      value: p.y,
      durationSec: p.durationSec,
      dist: p.dist,
      intervalType: p.intervalType,
    })));
    ({ yLo, yHi } = computePaceYDomain(paceLaps, sport));
  } else {
    const yMin = Math.min(...allYs);
    const yMax = Math.max(...allYs);
    const yPad = (yMax - yMin) * 0.1 || 1;
    yLo = Math.max(0, yMin - yPad);
    yHi = yMax + yPad;
  }

  const px = (x) => padX + ((x - xMin) / (xMax - xMin || 1)) * (W - padX * 2);
  // For pace: invert Y so faster (lower seconds) = higher on chart, same as SessionBarChart
  const py = isPace
    ? (y) => {
      const clamped = Math.max(yLo, Math.min(yHi, y));
      return padY + ((clamped - yLo) / (yHi - yLo || 1)) * (H - padY * 2);
    }
    : (y) => H - padY - ((y - yLo) / (yHi - yLo || 1)) * (H - padY * 2);

  // Y-axis ticks (3)
  const ticks = [yLo, (yLo + yHi) / 2, yHi];
  // X-axis ticks (1, mid, max — only if integer)
  const xTicks = xMax >= 4
    ? [xMin, Math.round((xMin + xMax) / 2), xMax]
    : Array.from({ length: xMax }, (_, i) => i + 1);

  return (
    <div style={{ position: 'relative', width: '100%' }}
      onClick={(e) => { if (e.target.tagName !== 'circle') clearSelection(); }}
    >
    <SelectedLapInfo
      selected={selected}
      user={user}
      unitSystem={unitSystem}
      onOpen={() => {
        if (!selected) return;
        const s = selected.session;
        clearSelection();
        onPointTap && onPointTap(s);
      }}
      onClear={clearSelection}
      formatValue={fmtTooltipValue}
    />
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      style={{ width: '100%', height: H, display: 'block' }}>
      <defs>
        {series.map((s, i) => (
          <linearGradient key={s.id + '-g'} id={`mlc-fill-${i}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={s.color} stopOpacity=".18" />
            <stop offset="1" stopColor={s.color} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>

      {/* Y grid lines */}
      {ticks.map((t, i) => (
        <g key={`y-${i}`}>
          <line x1={padX} y1={py(t)} x2={W - padX} y2={py(t)}
            stroke="rgba(var(--lc-brand-rgb),.08)" strokeDasharray="2 4" />
          <text x={padX - 4} y={py(t)} dy="3"
            textAnchor="end"
            style={{ fontSize: 8.5, fill: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {isPace ? fmtPace(t, unitSystem, sport) : Math.round(t)}
          </text>
        </g>
      ))}

      {/* X axis labels */}
      {xTicks.map((t, i) => (
        <text key={`x-${i}`} x={px(t)} y={H - 3}
          textAnchor="middle"
          style={{ fontSize: 8.5, fill: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          {t}
        </text>
      ))}

      {/* Series — older sessions less prominent, newest bold */}
      {series.map((s, i) => {
        const isLast      = i === series.length - 1;
        const isHighlight = highlightId && s.id === highlightId;
        const dimmed      = highlightId && !isHighlight;
        const opacity     = dimmed ? 0.18 : 1;
        const strokeWidth = isHighlight ? 2.6 : (isLast ? 2.2 : 1.6);

        const pathD = s.points.length >= 2
          ? s.points.reduce((acc, p, idx) => acc + (idx === 0 ? `M${px(p.x)},${py(p.y)}` : ` L${px(p.x)},${py(p.y)}`), '')
          : '';

        return (
          <g key={s.id} style={{
            transition: 'opacity .25s ease',
            opacity,
          }}>
            {/* Soft fill below newest / highlighted line */}
            {(isLast || isHighlight) && pathD && (
              <path
                d={`${pathD} L${px(s.points[s.points.length - 1].x)},${H - padY} L${px(s.points[0].x)},${H - padY} Z`}
                fill={`url(#mlc-fill-${i})`}
                style={{ animation: 'ndFadeIn .55s ease both' }}
              />
            )}
            {/* Line */}
            {pathD && (
              <path
                d={pathD}
                fill="none"
                stroke={s.color}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  strokeDasharray: 800,
                  strokeDashoffset: 800,
                  animation: `ndDrawLine .9s ${i * 80}ms cubic-bezier(.22,1,.36,1) forwards`,
                }}
              />
            )}
            {/* Points */}
            {s.points.map((p, pi) => {
              const isSelectedPoint = selected
                && selected.sessionId === s.id
                && selected.lapIdx === p.x;
              return (
                <circle
                  key={pi}
                  cx={px(p.x)} cy={py(p.y)}
                  r={isSelectedPoint ? 5.5 : (isHighlight ? 4 : 3.2)}
                  fill={isSelectedPoint ? s.color : 'var(--lc-surface)'}
                  stroke={s.color}
                  strokeWidth={isSelectedPoint ? 2.4 : (isHighlight ? 1.8 : 1.4)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isSelectedPoint) { clearSelection(); return; }
                    setSelected({
                      sessionId: s.id,
                      session: s.meta,
                      sessionDate: s.date,
                      sessionTitle: s.meta?.title || s.meta?.name || s.meta?.titleManual || 'Training',
                      sessionColor: s.color,
                      lapIdx: p.x,
                      lapCount: s.points.length,
                      value: p.y,
                      lactate: p.lactate,
                      durationSec: p.durationSec,
                      hr: p.hr,
                      dist: p.dist,
                      pace: p.pace,
                      power: p.power,
                      rpe: p.rpe,
                      raw: p.raw,
                      isStrava: p.isStrava,
                      sport: p.sport,
                      metric,
                    });
                  }}
                  style={{
                    cursor: 'pointer',
                    animation: `ndPopIn .3s ${300 + i * 80 + pi * 30}ms cubic-bezier(.22,1.4,.36,1) both`,
                    transition: 'r .15s ease, fill .15s ease',
                  }}
                />
              );
            })}
          </g>
        );
      })}
    </svg>

    </div>
  );
}

// ─── component ────────────────────────────────────────────────────────────────


// ─── Training hub data ────────────────────────────────────────────────────────
// The hub (components/training/TrainingHub) works on plain laps:
// { secs, num, hr, la, type, dist } — num is pace in seconds for run/swim and
// watts for bike, read with the same helpers the comparison charts use.
function hubLaps(t, sport, stravaLapsCache, garminLapsCache) {
  const ivs = getIntervalsForChart(t, stravaLapsCache, garminLapsCache);
  const laps = ivs.map((iv) => {
    const num = sport === 'bike' ? getIntervalMetric(iv, 'power') : intervalPaceSec(iv, sport);
    return {
      secs: parseResultDurationSec(iv) || Number(iv?.duration) || 0,
      dist: Number(iv?.distanceMeters ?? iv?.distance ?? 0) || 0,
      num: Number.isFinite(num) && num > 0 ? num : null,
      hr: getIntervalMetric(iv, 'heartRate'),
      la: intervalLactate(iv),
      type: iv?.intervalType ? String(iv.intervalType) : null,
      isRecovery: iv?.isRecovery === true,
    };
  });
  if (laps.some((l) => l.num != null)) return laps;
  // No usable laps: the session as one lap, from its own averages.
  const secs = getSecs(t);
  const dist = getDist(t);
  let num = null;
  if (sport === 'bike') num = Number(t.avgPower ?? t.average_watts ?? t.averagePower) || null;
  else if (secs > 0 && dist > 0) num = sport === 'swim' ? (secs / dist) * 100 : (secs / dist) * 1000;
  if (!num) return [];
  return [{ secs, dist, num, hr: Number(t.avgHeartRate ?? t.average_heartrate ?? t.averageHeartRate) || null, la: null, type: null, whole: true }];
}

/** "6 × 1 km", "3 × 12 min" — from the work laps of a session. */
function hubShape(laps, sport) {
  if (isAutoLapped(laps)) return null;
  const work = workLaps(laps, sport);
  if (work.length < 2) return null;
  const med = (ns) => { const a = [...ns].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  if (work.every((l) => l.dist > 0)) {
    const raw = med(work.map((l) => l.dist));
    // 25 m steps for pool lengths, 100 m above a kilometre.
    const m = raw < 1000 ? Math.round(raw / 25) * 25 : Math.round(raw / 100) * 100;
    if (m > 0) return `${work.length} × ${m >= 1000 ? `${Number((m / 1000).toFixed(1))} km` : `${m} m`}`;
  }
  if (work.every((l) => l.secs > 0)) {
    const m = Math.round(med(work.map((l) => l.secs)) / 30) * 30;
    if (m > 0) return `${work.length} × ${m >= 60 ? `${Number((m / 60).toFixed(1))} min` : `${m} s`}`;
  }
  return null;
}

/**
 * The session's TSS, the way the rest of the app works it out
 * (utils/computeTss): what the training stores, else what its own record or
 * its Strava/Garmin twin says, else from the laps — duration, a normalised
 * power over lap averages for bike, distance for run and swim, heart rate.
 */
function hubTss(t, full, laps, sport, profile, user) {
  const stored = Number(t.tss ?? t.trainingStressScore ?? t.TSS);
  if (stored > 0) return Math.round(stored);
  for (const a of [t, full]) {
    if (!a) continue;
    const v = resolveActivityTss(a, profile, { user });
    if (v > 0) return Math.round(v);
  }
  const rows = (laps || []).filter((l) => l.secs > 0);
  const secs = rows.reduce((a, l) => a + l.secs, 0);
  if (!secs) return null;
  const synthetic = { sport, moving_time: secs };
  const dist = rows.reduce((a, l) => a + (l.dist || 0), 0);
  if (dist > 0) synthetic.distance = dist;
  if (sport === 'bike') {
    const p4 = rows.filter((l) => l.num > 0).reduce((a, l) => a + l.secs * l.num ** 4, 0);
    if (p4 > 0) synthetic.weighted_average_watts = (p4 / secs) ** 0.25;
  }
  const hrRows = rows.filter((l) => l.hr > 0);
  if (hrRows.length) synthetic.average_heartrate = hrRows.reduce((a, l) => a + l.hr * l.secs, 0) / hrRows.reduce((a, l) => a + l.secs, 0);
  const v = resolveActivityTss(synthetic, profile, { user });
  return v > 0 ? Math.round(v) : null;
}

export default function NativeTrainingPage({
  user,
  trainings = [],
  trainingsLoaded = true,
  athleteId = null,
  onPlannedWorkoutChanged,
  onTrainingsChanged,
}) {
  // Re-renders the tab when the language changes; `tr` reads the language per call.
  useTranslation('training');
  useNativeTabScrollToTop('training');
  const unitSystem = resolveDistanceUnitSystem(user);
  const { categories } = useCategories();
  const [selectedSport, setSelectedSport] = useState('all');
  const [categoryFilterId, setCategoryFilterId] = useState(INTERVAL_CAT_ALL);
  const [showRecordLactate, setShowRecordLactate] = useState(false);

  // ── Field lactate measurements (Record button) ─────────────────────────────
  // Loaded once on mount and refreshed after each Record. Drives both the
  // "fresh measurement" hero card at the top of the page and the lactate
  // log table near the bottom.
  const [fieldLactates, setFieldLactates] = useState([]);
  const loadFieldLactates = useCallback(async () => {
    try {
      const r = await getFieldLactateMeasurements(athleteId || null, null);
      const list = Array.isArray(r) ? r : (Array.isArray(r?.data) ? r.data : []);
      setFieldLactates(list);
    } catch (e) {
      // Silent: list just stays empty.
    }
  }, [athleteId]);
  useEffect(() => { loadFieldLactates(); }, [loadFieldLactates]);

  const handleRecordLactate = async (data) => {
    await createFieldLactateMeasurement({
      ...data,
      athleteId: athleteId || undefined,
    });
    loadFieldLactates();
  };
  const handleDeleteFieldLactate = async (id) => {
    try {
      await deleteFieldLactateMeasurement(id);
      setFieldLactates(prev => prev.filter(m => String(m._id) !== String(id)));
    } catch (e) {
      console.warn('[field-lactate] delete failed:', e?.message);
    }
  };

  // Tap "Just measured" / a Lactate-log row → open the assignment sheet:
  // pick training, pick lap, server writes the value into that lap.
  const [assignSheet, setAssignSheet] = useState({ open: false, measurement: null });
  const openAssignSheet = (measurement) => setAssignSheet({ open: true, measurement });
  const closeAssignSheet = () => setAssignSheet({ open: false, measurement: null });
  const [assignBusy, setAssignBusy] = useState(false);
  // Set when the user picks "Open in chart" on the assignment sheet — the
  // measurement is held aside so handleTrainingFormSubmit can reassign it
  // to whichever lap the user filled in.
  const [pendingFieldLactate, setPendingFieldLactate] = useState(null);
  // Cache Strava lap fetches between renders / re-opens of the sheet — the
  // assignment list shows compact summaries, the laps are pulled lazily once.
  const [stravaLapsCache, setStravaLapsCache] = useState({});
  const [garminLapsCache, setGarminLapsCache] = useState({});

  const handleAssignField = async ({ measurement, training, lapIndex }) => {
    if (!measurement || !training) return;
    setAssignBusy(true);
    try {
      const stravaIdRaw = String(training.stravaId || training.id || '').replace(/^strava-/i, '');
      const isStrava = training.type === 'strava' || !!training.stravaId
                       || String(training.id || '').toLowerCase().startsWith('strava-');
      const payload = {
        lapIndex,
        lapNumber: lapIndex + 1,
        trainingTitle: training.title || training.name || training.titleManual || 'Training',
        trainingDate: getDate(training)?.toISOString?.() || training.date || null,
      };
      if (isStrava && stravaIdRaw) payload.stravaActivityId = stravaIdRaw;
      else if (training._id) payload.trainingId = training._id;
      else return;
      await assignFieldLactateMeasurement(measurement._id, payload);
      await loadFieldLactates();
      closeAssignSheet();
      onPlannedWorkoutChanged && onPlannedWorkoutChanged({ type: 'lactate-assigned' });
    } catch (e) {
      console.warn('[field-lactate] assign failed:', e?.message);
    } finally {
      setAssignBusy(false);
    }
  };
  const [selectedMetric, setSelectedMetric] = useState('power');
  const [selectedTitle, setSelectedTitle] = useState(null); // workout title to compare
  const [highlightSessionId, setHighlightSessionId] = useState(null);
  const [chartType, setChartType] = useState('bars'); // 'bars' | 'line'
  // Training-history filters
  const [hideWarmCool, setHideWarmCool] = useState(false); // hide warmup + cooldown bars
  const [dateFrom, setDateFrom] = useState('');            // 'YYYY-MM-DD' (empty = no min)
  const [dateTo, setDateTo]     = useState('');            // 'YYYY-MM-DD' (empty = no max)
  const [showFilters, setShowFilters] = useState(false);   // toggles the filter row
  const [titleQuery, setTitleQuery] = useState('');        // free-text title search
  // Pagination for the session list under the chart
  const SESSION_PAGE_SIZE = 2;
  const [sessionPage, setSessionPage] = useState(0);
  // Sessions hidden from the chart (tap a Progress row to toggle visibility)
  const [hiddenSessionIds, setHiddenSessionIds] = useState(new Set());
  const toggleSessionVisibility = (id) => {
    // Clear hover-highlight too — otherwise the chart keeps `highlightId`
    // pointing at a now-hidden session and dims every remaining bar.
    setHighlightSessionId(prev => (String(prev) === String(id) ? null : prev));
    setHiddenSessionIds(prev => {
      const next = new Set(prev);
      if (next.has(String(id))) next.delete(String(id));
      else next.add(String(id));
      return next;
    });
  };
  // Reset session page + visibility whenever the workout title changes
  useEffect(() => {
    setSessionPage(0);
    setHiddenSessionIds(new Set());
  }, [selectedTitle]);

  // ── Filtered list (sport + date range + sort) ────────────────────────────
  const filtered = useMemo(() => {
    let list = trainings.slice().sort((a, b) => getDate(b) - getDate(a));
    if (selectedSport !== 'all') {
      list = list.filter(t => normSport(t.sport) === selectedSport);
    }
    if (dateFrom) {
      const from = new Date(dateFrom + 'T00:00:00').getTime();
      if (Number.isFinite(from)) list = list.filter(t => getDate(t).getTime() >= from);
    }
    if (dateTo) {
      const to = new Date(dateTo + 'T23:59:59').getTime();
      if (Number.isFinite(to)) list = list.filter(t => getDate(t).getTime() <= to);
    }
    const q = foldForSearch(titleQuery);
    if (q) list = list.filter(t => foldForSearch(t.title || t.name).includes(q));
    return list;
  }, [trainings, selectedSport, dateFrom, dateTo, titleQuery]);

  // ── Pagination state (declared early — used by the slicing logic below) ───
  const PAGE_SIZE = 4;
  const [annotateLimit, setAnnotateLimit] = useState(PAGE_SIZE);   // "Add lactate" → Show More
  const [intervalPage, setIntervalPage] = useState(0);             // "Interval trainings" → prev/next pages
  const [expandedIntervalId, setExpandedIntervalId] = useState(null);
  const toggleExpanded = (id) => setExpandedIntervalId(prev => (String(prev) === String(id) ? null : String(id)));
  useEffect(() => {
    setAnnotateLimit(PAGE_SIZE);
    setIntervalPage(0);
  }, [selectedSport, categoryFilterId, titleQuery]);

  // ── Lactate annotation queue (full list — pagination happens at render) ──
  //
  // De-duplicate first. A single workout can land in `trainings` twice when
  // the Strava import created one record and the user later renamed it
  // (which writes a fresh training row instead of updating the existing
  // one). `activityKey()` returns a different key for each so the basic
  // filter shows both. Group by "same start time (within 90 s) + same
  // sport", keep the most recently updated copy. Without this, renaming a
  // workout caused the list to show the OLD title AND the NEW title side
  // by side until the user manually deleted one.
  const dedupBySession = (rows) => {
    const buckets = new Map();
    for (const t of rows) {
      const when  = storedStartMs(t.date || t.startDate || t.timestamp) || 0;
      const bucket = `${normSport(t.sport)}|${Math.round(when / 90000)}`; // 90 s window
      const score = new Date(t.updatedAt || t.modifiedAt || t.createdAt || when).getTime();
      const prev = buckets.get(bucket);
      if (!prev || score > prev.score) buckets.set(bucket, { row: t, score });
    }
    return [...buckets.values()].map(b => b.row);
  };

  const annotateQueueAll = useMemo(
    () => dedupBySession(filtered.filter(t => hasLaps(t) && !hasLactate(t))),
    [filtered]
  );
  const annotateQueue = annotateQueueAll.slice(0, annotateLimit);

  // ── Group by title — used for the comparison chart ────────────────────────
  const intervalTrainingsBase = useMemo(
    () => dedupBySession(filtered.filter(t => hasLaps(t))),
    [filtered]
  );

  const categoryCounts = useMemo(
    () => buildCategoryCounts(intervalTrainingsBase),
    [intervalTrainingsBase]
  );

  const categoryFilteredTrainings = useMemo(
    () => filterTrainingsByCategory(intervalTrainingsBase, categoryFilterId),
    [intervalTrainingsBase, categoryFilterId]
  );

  const grouped = useMemo(() => {
    // "The same training" is not the same string. A name the athlete chose
    // identifies the session and is compared loosely enough to survive being
    // retyped; a name Strava chose identifies nothing, so those are matched on
    // the shape of the session instead. See utils/sessionMatching — this was an
    // exact match on the raw title, which both split "10x1km LT2" from
    // "10×1km LT2" and charted every "Evening Run" against every other one.
    const m = {};
    const labels = {};
    for (const t of categoryFilteredTrainings) {
      const { key, label } = sessionGroup(t, {
        sport: normSport(t.sport),
        intervals: getIntervalsForChart(t, stravaLapsCache, garminLapsCache),
      });
      if (!m[key]) m[key] = [];
      m[key].push(t);
      // The newest spelling wins the label, since the list is read by recency.
      const at = getDate(t).getTime();
      if (!labels[key] || at >= labels[key].at) labels[key] = { at, label };
    }
    // Downstream code — the dropdown, the chevrons, the session list — treats
    // the group's first element as both identity and display text, so the key
    // becomes the label. Labels are unique per group by construction: a chosen
    // title keys on itself, a shape keys on the shape that is printed in it.
    Object.keys(m).forEach((k) => {
      let label = labels[k].label;
      if (label === k) return;
      // Only reachable if somebody titles a workout exactly like a shape label
      // ("Evening Run (10×1km)"). Rare, but a silent merge of two groups is
      // worse than a slightly odd name.
      while (m[label] !== undefined) label = `${label} `;
      m[label] = m[k];
      delete m[k];
    });
    // Sort each group chronologically (oldest → newest), then pick groups with ≥2 sessions
    Object.keys(m).forEach(k => {
      m[k].sort((a, b) => getDate(a) - getDate(b));
    });
    return Object.entries(m)
      // Show every titled session with laps — even single occurrences. The
      // chart still works with 1 session (just one bar cluster), and dropping
      // single-session titles confused users who expected to see every recent
      // workout listed (e.g. a fresh "5×10min LT2" that they only did once).
      .filter(([, arr]) => arr.length >= 1)
      // Newest first, full stop.
      //
      // This used to lead with titles that had lactate, then with the most
      // repeated — "most valuable to compare". But the list is walked with
      // prev/next arrows and counted "1 of 156", and both of those only make
      // sense against an order the athlete can predict. Under the old sort,
      // tapping next from the newest session landed somewhere arbitrary in the
      // archive. Recency is the one order nobody has to be told.
      .sort((a, b) => {
        const aLatest = Math.max(...a[1].map(getDate).map(d => d.getTime()));
        const bLatest = Math.max(...b[1].map(getDate).map(d => d.getTime()));
        return bLatest - aLatest;
      });
  }, [categoryFilteredTrainings, stravaLapsCache, garminLapsCache]);

  // Open on the session you just did, not the one with the most history.
  //
  // The dropdown is ordered by what is most worth comparing — lactate first,
  // then repeats — and the default followed that order. So the page opened on
  // a workout last done months ago while the ride from this morning sat
  // several taps away, which is backwards: you come here to see how the last
  // one went. The ordering of the list is still the comparison-value one; only
  // where it starts has changed.
  useEffect(() => {
    if (grouped.length === 0) {
      setSelectedTitle(null);
      return;
    }
    if (selectedTitle && grouped.find(([t]) => t === selectedTitle)) return;

    // Newest session that is actually structured. A ride auto-lapped every
    // kilometre passes hasLaps but has nothing to compare — the chart wants a
    // session with work and rest in it. Falls back to the plain newest, and
    // then to the list's own order, so the page is never left empty.
    let best = null;
    let bestAt = -Infinity;
    let newestTitle = grouped[0][0];
    let newestAt = -Infinity;
    for (const [title, arr] of grouped) {
      for (const t of arr) {
        const at = getDate(t).getTime();
        if (!Number.isFinite(at)) continue;
        if (at > newestAt) { newestAt = at; newestTitle = title; }
        if (looksLikeIntervals(t) && at > bestAt) { bestAt = at; best = title; }
      }
    }
    // Only prefer a marked-up interval session if it is roughly as recent as
    // the newest. Without this bound the page reached back into the archive
    // for the last workout that happened to carry lap markers, which reads as
    // simply opening on the wrong session — the complaint that started this.
    const WITHIN_MS = 14 * 86400000;
    const useBest = best && (newestAt - bestAt) <= WITHIN_MS;
    setSelectedTitle(useBest ? best : newestTitle);
  }, [grouped, selectedTitle, categoryFilterId]);

  const sessions = useMemo(() => {
    if (!selectedTitle) return [];
    const g = grouped.find(([t]) => t === selectedTitle);
    if (!g) return [];
    // chronological (oldest → newest) so newest line is "on top"
    return g[1].slice().sort((a, b) => getDate(a) - getDate(b));
  }, [grouped, selectedTitle]);

  // Laps to fetch: every listed session, plus the Strava/Garmin record behind
  // a saved training — the record is where its recoveries are (fullLapSource).
  // Each session next to its record, newest first: appending every record
  // after all the sessions put the newest session's own laps behind the
  // whole archive, and the hub waited on them for minutes.
  const lapFetchTargets = useMemo(
    () => intervalTrainingsBase.flatMap((t) => [t, fullLapSource(t)].filter(Boolean)),
    [intervalTrainingsBase, trainings], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Lazy-fetch full Strava/Garmin laps — the activities list only carries
  // lactate stubs, so the charts would otherwise have nothing to draw.
  //
  // One queue for both, four requests at a time. It used to fire every fetch
  // at once from an effect that re-ran on each answer and cancelled the rest:
  // hundreds of requests, answers thrown away and re-asked, and any failure
  // cached as "no laps" for good — a run with fifteen laps on Strava opened
  // with none. Now a failure is retried twice before it counts as a miss, and
  // opening a session puts it at the front of the queue (prioritiseLaps).
  const lapQueue = useRef({ queue: [], inFlight: new Set(), tries: {}, running: 0 });
  const lapCtx = useRef({});
  const isCoachViewingLaps = athleteId && user && String(athleteId) !== String(user._id || user.id || '');
  lapCtx.current = { integAthleteId: isCoachViewingLaps ? String(athleteId) : null };

  const pumpLapQueue = useCallback(() => {
    const q = lapQueue.current;
    // Two background fetches at a time; a session the athlete just opened
    // (job.now) starts immediately rather than waiting behind them.
    while (q.queue.length && (q.running < 2 || q.queue[0].now)) {
      const job = q.queue.shift();
      const key = `${job.kind}:${job.id}`;
      if (q.inFlight.has(key)) continue;
      q.inFlight.add(key);
      q.running += 1;
      const fetcher = job.kind === 'strava' ? getStravaActivityDetail : getGarminActivityDetail;
      const setCache = job.kind === 'strava' ? setStravaLapsCache : setGarminLapsCache;
      fetcher(job.id, lapCtx.current.integAthleteId)
        .then((data) => {
          const laps = Array.isArray(data?.laps) ? data.laps : [];
          setCache((prev) => ({ ...prev, [job.id]: laps }));
        })
        .catch(() => {
          q.tries[key] = (q.tries[key] || 0) + 1;
          if (q.tries[key] < 3) q.queue.push(job);
          else setCache((prev) => ({ ...prev, [job.id]: [] }));
        })
        .finally(() => {
          q.inFlight.delete(key);
          q.running -= 1;
          pumpLapQueue();
        });
    }
  }, []);

  const lapJobFor = (t) => {
    if (needsStravaLapFetch(t, stravaLapsCache)) {
      const id = resolveStravaNumericId(t);
      return id ? { kind: 'strava', id } : null;
    }
    if (needsGarminLapFetch(t, garminLapsCache)) {
      const id = resolveGarminActivityId(t);
      return id ? { kind: 'garmin', id } : null;
    }
    return null;
  };

  useEffect(() => {
    const q = lapQueue.current;
    const queued = new Set(q.queue.map((j) => `${j.kind}:${j.id}`));
    // Background fetching covers the last four months — what the trends and
    // lists are read from. Each fetch can reach Strava for streams, and the
    // whole archive at once ran into its rate limit. Older sessions load
    // when opened.
    const since = Date.now() - BACKGROUND_LAP_DAYS * 86400000;
    lapFetchTargets.filter((t) => getDate(t).getTime() >= since).forEach((t) => {
      const job = lapJobFor(t);
      if (!job) return;
      const key = `${job.kind}:${job.id}`;
      if (queued.has(key) || q.inFlight.has(key)) return;
      queued.add(key);
      q.queue.push(job);
    });
    pumpLapQueue();
  }, [lapFetchTargets, stravaLapsCache, garminLapsCache, pumpLapQueue]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Fetch this session's laps next — called when its sheet opens. */
  const prioritiseLaps = (t) => {
    const q = lapQueue.current;
    [t, fullLapSource(t)].filter(Boolean).forEach((x) => {
      const job = lapJobFor(x);
      if (!job) return;
      const key = `${job.kind}:${job.id}`;
      q.queue = q.queue.filter((j) => `${j.kind}:${j.id}` !== key);
      q.tries[key] = 0;
      if (!q.inFlight.has(key)) q.queue.unshift({ ...job, now: true });
    });
    pumpLapQueue();
  };

  const intervalTrainingsAll = categoryFilteredTrainings;

  const intervalTotalPages = Math.max(1, Math.ceil(intervalTrainingsAll.length / PAGE_SIZE));
  const intervalPageClamped = Math.min(intervalPage, intervalTotalPages - 1);
  const intervalTrainings = intervalTrainingsAll.slice(
    intervalPageClamped * PAGE_SIZE,
    intervalPageClamped * PAGE_SIZE + PAGE_SIZE
  );

  // ── Activity full modal ───────────────────────────────────────────────────
  const [activityModal, setActivityModal] = useState(null);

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
    const onPlanned = (e) => {
      const planned = e?.detail?.planned;
      if (!planned?._id) return;
      setActivityModal((prev) => {
        if (!prev?.plannedWorkout || String(prev.plannedWorkout._id) !== String(planned._id)) return prev;
        return { ...prev, plannedWorkout: planned };
      });
    };
    window.addEventListener('activityMetricsUpdated', onMetrics);
    window.addEventListener('plannedWorkoutUpdated', onPlanned);
    return () => {
      window.removeEventListener('activityMetricsUpdated', onMetrics);
      window.removeEventListener('plannedWorkoutUpdated', onPlanned);
    };
  }, []);

  // ── TrainingForm sheet — opens directly when user taps "Add" lactate pill ──
  const [trainingFormActivity, setTrainingFormActivity] = useState(null);
  const [trainingFormLoading, setTrainingFormLoading] = useState(false);
  const [trainingFormError, setTrainingFormError] = useState(null);
  const openTrainingForm = async (act) => {
    if (!act) return;
    setTrainingFormLoading(true);
    setTrainingFormError(null);
    try {
    // Strip native-only / runtime fields and ensure date is parseable
    const { _animDelay, _ndKey, ...clean } = act;

    // Stamp `sourceStravaActivityId` BEFORE the saved-training lookup so
    // even the very first save persists the cross-reference. Without this
    // the first save created a Training row with no sourceStravaActivityId
    // → next time the user opened the same Strava activity, our lookup
    // couldn't find the saved record by the strongest key and the user's
    // edits silently disappeared behind a freshly-mapped laps→results.
    {
      const sid = String(clean.stravaId || clean.id || clean._id || '').replace(/^strava-/i, '');
      const looksLikeStrava =
        clean.type === 'strava' || clean.source === 'strava' || !!clean.stravaId || /^strava-/i.test(String(clean.id || clean._id || ''));
      if (sid && looksLikeStrava && !clean.sourceStravaActivityId) {
        clean.sourceStravaActivityId = sid;
      }
      // Same stamp for Garmin, for the same reason: without the link the next
      // open of the same ride cannot find what was already saved.
      if (!looksLikeStrava && isGarminActivityShape(clean) && !clean.sourceGarminActivityId) {
        const gid = resolveGarminActivityId(clean);
        if (gid) clean.sourceGarminActivityId = gid;
      }
    }

    // Re-hydrate from a previously saved Training when one matches.
    //
    // Without this step, tapping a Strava activity row in "Add lactate" or
    // "Lactate-tested" always rebuilt `results` from the raw Strava laps,
    // which silently threw away any lactate / RPE / power overrides the user
    // had already typed and saved on a previous visit. Look up the saved
    // Training that corresponds to this activity by:
    //   1. `sourceStravaActivityId` — strongest signal (only the form saves
    //      this on its way to the backend, so a match means "yes, this
    //      Strava activity has already been annotated").
    //   2. Fallback: stravaId match on the same record (older trainings).
    //   3. Last-resort: same sport + start within 90 s (covers FIT imports
    //      + manual trainings created via the calendar).
    // The matched Training carries `results` with the user's edits, so we
    // splice it on top of the activity payload — keeping the rich Strava
    // laps array for re-import if the user wants to refresh metrics.
    let linkedTrainingId = null;
    if (Array.isArray(trainings) && trainings.length > 0) {
      const actStravaId = String(clean.stravaId || clean.id || clean._id || '').replace(/^strava-/i, '');
      const actStart    = storedStartMs(clean.date || clean.startDate || clean.timestamp) || 0;
      const actSport    = normSport(clean.sport || clean.sportType);
      const saved = trainings.find(t => {
        if (!t) return false;
        if (actStravaId && String(t.sourceStravaActivityId || '').replace(/^strava-/i, '') === actStravaId) return true;
        if (actStravaId && String(t.stravaId || '').replace(/^strava-/i, '') === actStravaId) return true;
        const tStart = storedStartMs(t.date || t.startDate || t.timestamp) || 0;
        return tStart && actStart && Math.abs(tStart - actStart) < 90_000 && normSport(t.sport) === actSport;
      });
      if (saved && Array.isArray(saved.results) && saved.results.length > 0 && resultsHaveContent(saved.results)) {
        // The saved record IS what the user worked on before. Use its _id
        // so the form's submit handler goes down the `updateTraining` path
        // instead of trying to create a new duplicate.
        linkedTrainingId = saved._id || null;
        clean._id      = linkedTrainingId || clean._id;
        clean.results  = saved.results;
        clean.title    = saved.title || clean.title;
        clean.description = saved.description ?? clean.description;
        clean.category = saved.category || clean.category;
        clean.specifics = saved.specifics || clean.specifics;
        clean.sport    = saved.sport || clean.sport;
        if (saved.sourceStravaActivityId && !clean.sourceStravaActivityId) {
          clean.sourceStravaActivityId = saved.sourceStravaActivityId;
        }
      }
    }

    const rawId = resolveStravaNumericId(clean);
    const isStravaActivity = isStravaActivityShape(clean);
    const stubLaps = Array.isArray(clean.laps) ? clean.laps : [];
    const hasUsableLaps = hasDetailedLaps(clean);
    const hasUsableResults = resultsHaveContent(clean.results);
    if (isStravaActivity && rawId) {
      clean.stravaId = rawId;
      clean.type = clean.type || 'strava';
      clean.source = clean.source || 'strava';
    }
    if (isStravaActivity && rawId && (!hasUsableLaps || !hasUsableResults)) {
      try {
        const isCoachViewing = athleteId && user && String(athleteId) !== String(user._id || user.id || '');
        const integAthleteId = isCoachViewing ? String(athleteId) : null;
        const data = await getStravaActivityDetail(rawId, integAthleteId);
        if (Array.isArray(data?.laps) && data.laps.length > 0) {
          clean.laps = mergeLapsPreserveLactate(data.laps, stubLaps);
          // Fresh detail → rebuild results from full laps unless saved edits exist.
          if (!hasUsableResults) clean.results = undefined;
        } else {
          console.warn('[openTrainingForm] Strava detail returned no laps for id', rawId, data);
          setTrainingFormError('No intervals found — try opening the activity in Calendar first.');
        }
        const detail = data?.detail || {};
        if (data?.titleManual && !clean.titleManual) clean.titleManual = data.titleManual;
        if (data?.category && !clean.category) clean.category = data.category;
        if (data?.description && !clean.description) clean.description = data.description;
        if (detail.sport && !clean.sport) clean.sport = detail.sport;
        if (detail.sport_type && !clean.sport) clean.sport = detail.sport_type;
        if (detail.start_date_local && !clean.date) clean.date = detail.start_date_local;
        if (detail.start_date && !clean.date) clean.date = detail.start_date;
      } catch (e) {
        console.error('[openTrainingForm] Failed to fetch Strava detail:', e?.message || e);
        setTrainingFormError(
          e?.response?.data?.error || e?.response?.data?.message || e?.message || tr('list.stravaFailed')
        );
      }
    }

    // TrainingForm needs `results` (intervals). Strava/FIT activities arrive
    // with `laps` instead — map them so the form has rows to annotate.
    if (!resultsHaveContent(clean.results)) {
      const laps = Array.isArray(clean.laps) ? clean.laps : [];
      const sportRaw = String(clean.sport || clean.sportType || '').toLowerCase();
      const sport = sportRaw.includes('swim') ? 'swim' : sportRaw.includes('run') ? 'run' : 'bike';
      const isRun = sport === 'run';
      const isSwim = sport === 'swim';
      const fmtDur = (sec) => {
        const s = Number(sec) || 0;
        const m = Math.floor(s / 60);
        const ss = Math.round(s % 60);
        return `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      };
      clean.sport = sport;
      clean.results = laps.map((lap, idx) => {
        const durationSec = Math.round(
          lap.moving_time ?? lap.totalTimerTime ?? lap.totalElapsedTime ?? lap.elapsed_time ?? lap.duration ?? 0
        );
        const distM = Math.round(lap.distance ?? lap.totalDistance ?? lap.distanceMeters ?? 0);
        const speed = lap.average_speed ?? lap.avgSpeed ?? lap.avg_speed ?? lap.enhancedAvgSpeed ?? 0;
        let powerValue = '';
        if (isRun || isSwim) {
          const eff = speed > 0.05 ? speed : (distM > 0 && durationSec > 0 ? distM / durationSec : 0);
          if (eff > 0.05) {
            const paceSec = isSwim ? Math.round(100 / eff) : Math.round(1000 / eff);
            powerValue = fmtDur(paceSec);
          }
        } else {
          const w = lap.average_watts ?? lap.avgPower ?? lap.average_power ?? 0;
          powerValue = w > 0 ? String(Math.round(w)) : '';
        }
        const isSwimRest = isSwim && distM < 10;
        return {
          interval: idx + 1,
          power: powerValue,
          heartRate: String(Math.round(lap.average_heartrate ?? lap.avgHeartRate ?? lap.avg_heart_rate ?? 0) || ''),
          lactate: lap.lactate != null ? String(lap.lactate) : '',
          RPE: '',
          elevation: (() => {
            const g = lap.total_elevation_gain ?? lap.elevation_gain ?? null;
            return g != null && Number.isFinite(Number(g)) ? String(Math.round(Number(g))) : '';
          })(),
          duration: fmtDur(durationSec),
          durationSeconds: durationSec,
          durationType: 'time',
          distanceMeters: distM > 0 ? distM : undefined,
          repeatCount: 1,
          isRecovery: isSwimRest,
          isSelected: !isSwimRest,
        };
      });
    }

    if (!resultsHaveContent(clean.results)) {
      setTrainingFormError((prev) => prev || 'No intervals to annotate — check Strava sync or open this workout in Calendar.');
      return;
    }

    // Strava activities carry a Mongo _id from the integrations collection —
    // that is NOT a Training document id. Passing it to updateTraining 404s.
    // Only keep _id when we matched a saved Training row above.
    if (isStravaActivityShape(clean)) {
      if (linkedTrainingId) {
        clean._id = linkedTrainingId;
        clean._fromSavedTraining = true;
      } else {
        delete clean._id;
      }
    }

    setTrainingFormActivity(clean);
    } finally {
      setTrainingFormLoading(false);
    }
  };
  const closeTrainingForm = () => {
    setTrainingFormActivity(null);
    setTrainingFormError(null);
    // Drop any pending field-lactate context — user cancelled without
    // assigning, so the measurement stays in the log for them to
    // re-pick later from the hero / log.
    setPendingFieldLactate(null);
  };
  const handleTrainingFormSubmit = async (formData) => {
    const targetAthleteId = athleteId || user?._id || user?.id;

    // Normalise lactate strings → Number so mongoose stores them cleanly and
    // downstream code (LapChart, calendar lap table) can compare numerically.
    const cleanedResults = Array.isArray(formData.results)
      ? formData.results.map((r) => {
          const out = { ...r };
          if (out.lactate === '' || out.lactate == null) {
            delete out.lactate;
          } else {
            const num = parseFloat(out.lactate);
            if (Number.isFinite(num)) out.lactate = num;
            else delete out.lactate;
          }
          return out;
        })
      : formData.results;

    const { _fromSavedTraining, laps: _laps, ...formFields } = formData;
    const cleanedFormData = { ...formFields, results: cleanedResults };

    // Never PUT /training/:id with a Strava activity's integrations _id.
    const trainingRecordId =
      formData._fromSavedTraining && formData._id
        ? formData._id
        : (!isStravaActivityShape(formData) && formData._id ? formData._id : null);

    if (trainingRecordId) {
      await updateTraining(trainingRecordId, { ...cleanedFormData, athleteId: targetAthleteId });
    } else {
      // Check for existing training by sourceStravaActivityId (primary) or title+date (fallback)
      // to avoid duplicates when re-exporting / re-adding lactate to an already-saved training.
      let existingId = null;
      try {
        const resp = await api.get(`/user/athlete/${targetAthleteId}/trainings`);
        const allTrainings = resp.data || [];
        const existing = allTrainings.find(t =>
          (formData.sourceStravaActivityId &&
            t.sourceStravaActivityId &&
            String(t.sourceStravaActivityId) === String(formData.sourceStravaActivityId)) ||
          (t.title === formData.title &&
           new Date(t.date).toDateString() === new Date(formData.date).toDateString())
        );
        existingId = existing?._id || null;
      } catch (_) { /* non-blocking — fall through to addTraining */ }

      if (existingId) {
        await updateTraining(existingId, { ...cleanedFormData, athleteId: targetAthleteId });
      } else {
        await addTraining({ ...cleanedFormData, athleteId: targetAthleteId });
      }
    }

    // Mirror lactate onto the source activity's laps so the calendar (which
    // renders laps, not Training results) shows them. Strava or Garmin —
    // see utils/mirrorLactateToSource.
    await mirrorLactateToSource(formData, cleanedResults);

    // If the user came in here via "Just measured → Chart" the pending
    // FieldLactateMeasurement is still 'pending'. Find which lap the user
    // just put the value on and mark the measurement assigned so the
    // hero card / log row update to "→ Training · Lap N" and the
    // measurement disappears from the hero (no longer < 24h fresh-unassigned).
    if (pendingFieldLactate && Array.isArray(cleanedResults)) {
      const target = Number(pendingFieldLactate.value);
      // Closest match within ±0.05 mmol/L tolerance (parseFloat rounding).
      let bestIdx = -1, bestDiff = Infinity;
      cleanedResults.forEach((r, i) => {
        const v = Number(r?.lactate);
        if (!Number.isFinite(v)) return;
        const diff = Math.abs(v - target);
        if (diff <= 0.05 && diff < bestDiff) { bestDiff = diff; bestIdx = i; }
      });
      if (bestIdx >= 0) {
        try {
          const isStrava = formData.type === 'strava' || !!formData.sourceStravaActivityId;
          const payload = {
            lapIndex: bestIdx,
            lapNumber: bestIdx + 1,
            trainingTitle: formData.title || 'Training',
            trainingDate: formData.date || null,
          };
          if (isStrava && formData.sourceStravaActivityId) {
            payload.stravaActivityId = String(formData.sourceStravaActivityId);
          } else if (formData._id) {
            payload.trainingId = formData._id;
          }
          await assignFieldLactateMeasurement(pendingFieldLactate._id, payload);
          loadFieldLactates();
        } catch (e) {
          console.warn('[field-lactate] post-form assign failed:', e?.message);
        }
      }
      setPendingFieldLactate(null);
    }

    closeTrainingForm();
    onPlannedWorkoutChanged && onPlannedWorkoutChanged({ type: 'training-updated' });
    // Re-fetch the trainings list in the parent so the very next
    // openTrainingForm() call sees the row we just wrote — including the
    // updated title, work/rest toggles and sourceStravaActivityId link.
    // Without this the user would re-open the same activity and the
    // saved-training lookup would still see the pre-save snapshot.
    onTrainingsChanged && onTrainingsChanged();
  };

  // When the user taps a training in the workout-progress chart, prefer to open
  // the matching Strava/FIT activity (which has GPS/streams/laps from the actual
  // ride) over the bare regular training (which only has the manually logged
  // intervals). Match by SAME DAY + SAME SPORT.
  // Where a training's full lap list lives. A training saved from the lap form
  // keeps only the laps it was given — usually the reps, recoveries left out —
  // while its Strava/Garmin record has every lap. Returns that record with the
  // training's results attached (they carry lactate and interval marks, laid
  // onto the laps by lap index), or null when the training is the record.
  function fullLapSource(t) {
    if (!t) return null;
    // Results are laid onto laps only when they say which lap they came from;
    // by position, a reading after the eighth rep would land on the fifth lap.
    const results = resultsByLapIndex(t.results) ? t.results : undefined;
    const src = resolveActivitySource(t);
    if (src.kind === 'regular') {
      const rich = findRelatedRichActivity(t);
      return rich ? { ...rich, results } : null;
    }
    if (!src.linked) return null;
    const base = { sport: t.sport, date: t.date, laps: [], results };
    if (src.kind === 'strava') return { ...base, stravaId: src.id };
    if (src.kind === 'garmin') return { ...base, garminId: src.id };
    return null;
  }

  function findRelatedRichActivity(t) {
    if (!t) return null;
    const tDate = getDate(t);
    if (isNaN(tDate)) return null;
    const tSport = normSport(t.sport);
    const storedDay = (row) => toDateTimeInput(row.date || row.startDate || row.timestamp).slice(0, 10);
    const tDayKey = storedDay(t);

    // Skip only if this IS already a Strava/FIT activity (not a manual Training record).
    // Manual training records may have laps[] from TrainingForm but still lack
    // Strava streams/GPS — we want to find the linked Strava activity in that case.
    const isAlreadyRich = !!(t.type === 'strava' || t.source === 'strava' ||
                              t.type === 'fit' ||
                              String(t.id || t._id || '').match(/^(strava|fit)-/i));
    if (isAlreadyRich) return null;

    // Find candidates: trainings on the same calendar day, same sport, that
    // have actual execution data (Strava/FIT laps).
    const sameDay = trainings.filter(other => {
      if (other === t) return false;
      if (storedDay(other) !== tDayKey) return false;
      if (normSport(other.sport) !== tSport) return false;
      // Has rich execution data?
      const isRich = !!(other.stravaId || other.type === 'fit' || other.type === 'strava' ||
                        (Array.isArray(other.laps) && other.laps.length > 0) ||
                        (Array.isArray(other.records) && other.records.length > 0));
      return isRich;
    });
    if (sameDay.length === 0) return null;
    // Prefer Strava (richest detail with GPS), then FIT, then anything else
    sameDay.sort((a, b) => {
      const score = (x) => x.stravaId ? 3 : x.type === 'fit' ? 2 : 1;
      return score(b) - score(a);
    });
    return sameDay[0];
  }

  const openActivity = (act) => {
    // Always the modal, never a route. Navigating opened the calendar's own
    // full-page activity view underneath it, so closing the modal left the
    // athlete on a second, near-identical screen with a "‹ Calendar" back
    // link — a page they never asked for and could not get out of in one tap.

    // A logged training is often just the shell — a title and empty lap rows.
    // The session with laps, streams and a map is the Strava, Garmin or FIT
    // record it came from, so open that when the training points at one, and
    // fall back to a same-day twin for older records that never stored a link.
    const source = resolveActivitySource(act);
    if (source.kind !== 'regular') {
      // Identity only. The modal merges what it is given over what it fetched,
      // and a row from a list is always the poorer copy: trimmed laps, missing
      // averages, no streams. Handing over the whole row is what left the Laps
      // tab full of dashes while the Summary above it was complete.
      setActivityModal({ activity: seedForLinkedSource(act, source), plannedWorkout: null });
      return;
    }

    // A manual training with no source: the fetch returns the same document,
    // so the enriched row is the better starting point.
    const subject = findRelatedRichActivity(act) || act;
    const richSource = resolveActivitySource(subject);
    if (richSource.kind !== 'regular') {
      setActivityModal({ activity: seedForLinkedSource(subject, richSource), plannedWorkout: null });
      return;
    }
    setActivityModal({ activity: enrichForModal(subject), plannedWorkout: null });
  };
  const closeActivityModal = () => setActivityModal(null);


  // ── Training hub: groups with trends, search, session sheet ──────────────
  const [showClassic, setShowClassic] = useState(false);
  // Score sessions against the athlete being viewed. In coach view this used
  // the coach's own profile, so an athlete's swim fell back to a duration
  // estimate ("31 TSS (est.)") although the athlete has a swim LT2.
  const viewingOtherAthlete = Boolean(athleteId && user && String(athleteId) !== String(user._id || user.id || ''));
  const [viewedAthleteProfile, setViewedAthleteProfile] = useState(null);
  useEffect(() => {
    if (!viewingOtherAthlete) { setViewedAthleteProfile(null); return undefined; }
    let cancelled = false;
    api.get(`/user/athlete/${athleteId}/profile`)
      .then((r) => { if (!cancelled) setViewedAthleteProfile(r?.data || null); })
      .catch(() => { if (!cancelled) setViewedAthleteProfile(null); });
    return () => { cancelled = true; };
  }, [viewingOtherAthlete, athleteId]);
  const tssProfile = useMemo(() => {
    if (viewingOtherAthlete) return viewedAthleteProfile ? (mergeProfileZones(viewedAthleteProfile, viewedAthleteProfile) || viewedAthleteProfile) : null;
    return mergeProfileZones(user, user) || user;
  }, [user, viewingOtherAthlete, viewedAthleteProfile]);
  const hubSession = useCallback((t) => {
    const sport = normSport(t.sport);
    // Chart the full lap list (recoveries included) when the training has a
    // Strava/Garmin record behind it; its own laps otherwise.
    const full = fullLapSource(t);
    let laps = full ? hubLaps(full, sport, stravaLapsCache, garminLapsCache) : [];
    const ownLaps = hubLaps(t, sport, stravaLapsCache, garminLapsCache);
    if (!laps.some((l) => l.num != null) || laps.length < 2) laps = ownLaps;
    const summary = summariseSession(laps, sport);
    // Lactate the training holds but could not be placed on a lap.
    if (summary.lactate == null) {
      const own = ownLaps.map((l) => l.la).filter((v) => Number.isFinite(v) && v > 0);
      if (own.length) summary.lactate = Math.max(...own);
    }
    return {
      id: String(t._id || t.id || t.stravaId || `${t.date}-${t.title}`),
      raw: t,
      sport,
      title: t.title || t.name || t.titleManual || 'Training',
      date: getDate(t),
      // A training saved from the lap form carries laps but no totals.
      secs: getSecs(t) || laps.reduce((a, l) => a + (l.secs || 0), 0),
      dist: getDist(t) || laps.reduce((a, l) => a + (l.dist || 0), 0),
      tss: hubTss(t, full, laps, sport, tssProfile, user),
      avgHr: Number(t.avgHeartRate ?? t.average_heartrate ?? t.averageHeartRate) || null,
      laps,
      lapsPending: [t, full].filter(Boolean).some((x) => needsStravaLapFetch(x, stravaLapsCache) || needsGarminLapFetch(x, garminLapsCache)),
      // Pending AND on its way: inside the background window, so its laps
      // will arrive without the athlete opening it. The hub waits on these
      // before it prints a number that would otherwise change under them.
      lapsLoading: getDate(t).getTime() >= Date.now() - BACKGROUND_LAP_DAYS * 86400000
        && [t, full].filter(Boolean).some((x) => needsStravaLapFetch(x, stravaLapsCache) || needsGarminLapFetch(x, garminLapsCache)),
      summary,
      // Measured from the session's own averages, not its laps — not comparable with lap-based ones.
      wholeOnly: laps.length === 1 && laps[0].whole === true,
    };
  }, [stravaLapsCache, garminLapsCache, trainings, tssProfile, user]); // eslint-disable-line react-hooks/exhaustive-deps -- findRelatedRichActivity reads only `trainings`

  const hub = useMemo(() => {
    const groups = grouped.map(([label, arr]) => {
      const sessionsInGroup = arr.map(hubSession);
      const last = sessionsInGroup[sessionsInGroup.length - 1];
      // Shape-matched groups already print it in their label; a named one gets it here.
      const shape = /\(.+\)$/.test(label.trim()) ? null : hubShape(last.laps, last.sport);
      return { key: label, label: label.trim(), shape, sport: last.sport, sessions: sessionsInGroup };
    });
    const inGroup = new Map();
    groups.forEach((g) => g.sessions.forEach((x) => inGroup.set(x.raw, x)));
    const all = dedupBySession(filtered).map((t) => inGroup.get(t) || hubSession(t));
    const weekAgo = Date.now() - 7 * 86400000;
    const lactateReady = annotateQueueAll
      .filter((t) => getDate(t).getTime() >= weekAgo)
      .map((t) => inGroup.get(t) || hubSession(t))
      // Interval sessions only — an easy run has no lap worth a finger prick.
      .filter((x) => hubShape(x.laps, x.sport) != null);
    // A picked category compared as one: every LT2 run against every other,
    // whatever each was called. One group per sport, oldest first.
    const categoryGroups = [];
    if (categoryFilterId !== INTERVAL_CAT_ALL && categoryFilterId !== INTERVAL_CAT_UNCATEGORIZED) {
      const cat = categories.find((c) => c.id === categoryFilterId);
      const bySport = {};
      categoryFilteredTrainings.forEach((t) => {
        const x = inGroup.get(t) || hubSession(t);
        (bySport[x.sport] = bySport[x.sport] || []).push(x);
      });
      const allKey = { run: 'list.allRuns', bike: 'list.allRides', swim: 'list.allSwims' };
      Object.entries(bySport).forEach(([sport, list]) => {
        list.sort((a, b) => a.date - b.date);
        categoryGroups.push({
          key: `cat:${categoryFilterId}:${sport}`,
          label: tr(allKey[sport] || 'list.allSessions', { category: tc(cat?.label) || tr('list.category') }),
          shape: null,
          sport,
          sessions: list,
        });
      });
    }
    return { groups, all, lactateReady, categoryGroups };
  }, [grouped, filtered, annotateQueueAll, hubSession, categoryFilterId, categoryFilteredTrainings, categories]); // eslint-disable-line react-hooks/exhaustive-deps

  const hubCategories = useMemo(() => [
    { id: INTERVAL_CAT_ALL, label: tr('all'), color: 'var(--lc-text-500)', count: categoryCounts[INTERVAL_CAT_ALL] || 0 },
    ...categories
      .filter((c) => (categoryCounts[c.id] || 0) > 0)
      .map((c) => ({ id: c.id, label: tc(c.label), color: c.color, count: categoryCounts[c.id] })),
  ], [categories, categoryCounts]);

  const hubFmt = useCallback((num, sport, bare = false) => {
    if (!Number.isFinite(num)) return '–';
    if (sport === 'bike') return bare ? `${Math.round(num)}` : `${Math.round(num)} W`;
    const txt = fmtPace(num, unitSystem, sport);
    return bare ? txt.replace(/\/.*$/, '') : txt;
  }, [unitSystem]);

  // (Pagination state moved above — declared before slicing logic uses it)

  // ── Scroll-snap ────────────────────────────────────────────────────────────
  const pageRef = useRef(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = window.getComputedStyle(node);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') break;
      node = node.parentElement;
    }
    if (!node || node === document.body) return;
    const prev = {
      st: node.style.scrollSnapType,
      sp: node.style.scrollPaddingTop,
      sb: node.style.scrollBehavior,
    };
    // No snapping: the hub is a list you read and tap through, and snapping
    // moved rows out from under the finger as a scroll settled.
    node.style.scrollSnapType   = 'none';
    node.style.scrollPaddingTop = '8px';
    node.style.scrollBehavior   = 'smooth';
    node.scrollTop = 0;
    return () => {
      node.style.scrollSnapType   = prev.st || '';
      node.style.scrollPaddingTop = prev.sp || '';
      node.style.scrollBehavior   = prev.sb || '';
    };
  }, []);
  const snap = { scrollSnapAlign: 'start', scrollSnapStop: 'normal' };

  // Fixed set — only the three triathlon sports plus All
  const sportToggles = ['all', 'swim', 'bike', 'run'];
  const METRICS = [
    { id: 'power',     label: tr('power') },
    { id: 'heartRate', label: tr('hr') },
    { id: 'lactate',   label: tr('lactate') },
    { id: 'RPE',       label: 'RPE' },
  ];

  // For the metric label color in the chart legend
  const metricUnit = (m) => m === 'power' ? 'W' : m === 'heartRate' ? 'bpm' : m === 'lactate' ? 'mmol' : '';

  // Compute per-session summary for the legend (mean of the metric across intervals)
  function sessionAvg(s, metric) {
    if (!s) return null;
    const sportKey = normSport(s.sport);
    const isPace = (sportKey === 'run' || sportKey === 'swim') && metric === 'power';
    const ivs = getIntervalsForChart(s, stravaLapsCache, garminLapsCache);
    const vals = ivs.map(iv => (isPace ? intervalPaceSec(iv, sportKey) : getIntervalMetric(iv, metric))).filter(v => v != null);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }

  return (
    <>
      <style>{NATIVE_DASHBOARD_KEYFRAMES}</style>
      <div ref={pageRef} style={styles.page}>
        {/* The page opens on its own content. The title, the session count and
            the two header buttons were removed at the athlete's request — with
            them went the only entry points to the lactate Record sheet and to
            the full training page (/training?full=1). The sheet below is left
            wired up so restoring a way in is a one-line change. */}

        {/* Record Lactate modal */}
        {showRecordLactate && (
          <RecordLactateModal
            onClose={() => setShowRecordLactate(false)}
            onSave={async (data) => { await handleRecordLactate(data); setShowRecordLactate(false); }}
          />
        )}

        {/* Lactate-assignment sheet — pick training, then lap, then assign. */}
        {assignSheet.open && assignSheet.measurement && ReactDOM.createPortal(
          <LactateAssignmentSheet
            measurement={assignSheet.measurement}
            trainings={trainings}
            user={user}
            stravaLapsCache={stravaLapsCache}
            getStravaLaps={async (stravaId) => {
              const key = String(stravaId);
              if (stravaLapsCache[key]) return stravaLapsCache[key];
              try {
                const data = await getStravaActivityDetail(stravaId, athleteId || null);
                const laps = Array.isArray(data?.laps) ? data.laps : [];
                setStravaLapsCache(prev => ({ ...prev, [key]: laps }));
                return laps;
              } catch { return []; }
            }}
            busy={assignBusy}
            onClose={closeAssignSheet}
            onAssign={(args) => handleAssignField({ measurement: assignSheet.measurement, ...args })}
            onOpenInForm={(t) => {
              // Stash the measurement so TrainingForm save can mark it
              // assigned to whichever lap the user tagged.
              setPendingFieldLactate(assignSheet.measurement);
              closeAssignSheet();
              openTrainingForm(t);
            }}
          />,
          document.getElementById('app-modal-root') || document.body
        )}

        <div style={styles.body}>
          <TrainingHub
            loading={!trainingsLoaded && trainings.length === 0}
            groups={hub.groups}
            sessions={hub.all}
            lactateReady={hub.lactateReady}
            sport={selectedSport}
            onSport={setSelectedSport}
            fmt={hubFmt}
            fmtDur={fmtDuration}
            fmtDist={(m) => fmtDist(m, user)}
            unitSystem={unitSystem}
            categories={hubCategories}
            categoryId={categoryFilterId}
            onCategory={setCategoryFilterId}
            categoryGroups={hub.categoryGroups}
            onOpenFull={openActivity}
            onSessionOpen={(raw) => prioritiseLaps(raw)}
            onAddLactate={openTrainingForm}
            onOpenClassic={() => setShowClassic((v) => !v)}
          />
          {showClassic && (<>
          {/* ─── Fresh field-lactate hero (<24h old) ──────────────────────── */}
          {(() => {
            if (!fieldLactates.length) return null;
            const fresh = fieldLactates
              .map(m => ({ ...m, _ts: new Date(m.recordedAt || m.createdAt || 0).getTime() }))
              .sort((a, b) => b._ts - a._ts)
              .filter(m => (Date.now() - m._ts) < 24 * 60 * 60 * 1000);
            if (!fresh.length) return null;
            const m = fresh[0];
            const minsAgo = Math.max(0, Math.round((Date.now() - m._ts) / 60000));
            const ago = minsAgo < 1 ? tr('list.justNow')
                      : minsAgo < 60 ? tr('list.minAgo', { n: minsAgo })
                      : tr('list.hAgo', { n: Math.round(minsAgo / 60) });
            const val = Number(m.value || 0);
            const valStr = Number.isFinite(val) ? val.toFixed(1) : '—';
            const isAssigned = m.status === 'assigned' && m.assignment?.trainingTitle;
            return (
              <div style={{ ...cardEntry(0), ...snap }}>
                <button
                  type="button"
                  onClick={() => openAssignSheet(m)}
                  onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.985)'; }}
                  onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                  onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                  onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.985)'; }}
                  onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                  style={{
                    border: 'none', background: 'transparent', padding: 0,
                    width: '100%', textAlign: 'left', cursor: 'pointer',
                    transition: 'transform .12s ease',
                    WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                  }}
                >
                  <GlassCard style={{ padding: '12px 14px', background: 'linear-gradient(135deg, var(--lc-violet-tint) 0%, var(--lc-violet-tint-2) 100%)', border: '1px solid rgba(124,58,237,.25)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 36, height: 36, borderRadius: 12, background: 'var(--lc-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 2px 6px -2px rgba(124,58,237,.3)' }}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M9 3h6M10 3v6.5L4.5 19a2 2 0 001.7 3h11.6a2 2 0 001.7-3L14 9.5V3" />
                        </svg>
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 9.5, fontWeight: 800, color: '#7c3aed', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                          {tr('list.justMeasured')}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                          <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--lc-ink)', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                            {valStr}
                          </span>
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#7c3aed' }}>mmol/L</span>
                          <span style={{ fontSize: 10.5, color: 'var(--lc-text-500)', marginLeft: 'auto' }}>{ago}</span>
                        </div>
                        <div style={{ fontSize: 10.5, color: isAssigned ? '#5b21b6' : 'var(--lc-text-500)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: isAssigned ? 600 : 400 }}>
                          {isAssigned
                            ? `→ ${m.assignment.trainingTitle}${m.assignment.lapNumber ? ` · ${tr('list.lapN', { n: m.assignment.lapNumber })}` : ''}  ·  ${tr('list.tapReassign')}`
                            : (m.notes ? `${m.notes}  ·  ${tr('list.tapAssignLapLower')}` : tr('list.tapAssignLap'))}
                        </div>
                      </div>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </div>
                  </GlassCard>
                </button>
              </div>
            );
          })()}

          {/* Sport filter — fixed: All / Swim / Bike / Run */}
          {(
            <div style={{ ...cardEntry(1), ...snap }}>
              <GlassCard style={{ padding: '10px 12px' }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <SectionTitle style={{ marginRight: 4 }}>{tr('filter')}</SectionTitle>
                  {sportToggles.map((sp, idx) => {
                    const on = selectedSport === sp;
                    const tint = sp === 'all' ? 'var(--lc-brand-ink)' : (SPORT_TINT[sp] || SPORT_TINT.other);
                    const icon = SPORT_ICONS[sp];
                    return (
                      <button
                        key={sp}
                        onClick={() => { setSelectedSport(sp); setSelectedTitle(null); }}
                        onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
                        onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                        onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                        onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.94)'; }}
                        onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          padding: icon ? '4px 10px 4px 7px' : '4px 12px',
                          borderRadius: 9999,
                          border: on ? `1px solid ${tint}` : '1px solid rgba(var(--lc-brand-rgb),.18)',
                          background: on ? tint : 'rgba(255,255,255,.55)',
                          color: on ? '#fff' : 'var(--lc-text-500)',
                          fontFamily: 'inherit', fontSize: 10.5, fontWeight: 700,
                          cursor: 'pointer',
                          transition: 'background .25s ease, color .25s ease, border-color .25s ease, transform .12s ease',
                          animation: `ndPopIn .4s ${idx * 50}ms cubic-bezier(.22,1.4,.36,1) both`,
                          WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                        }}
                      >
                        {icon && (
                          <span style={{
                            width: 13, height: 13, display: 'block', flexShrink: 0,
                            background: on ? 'var(--lc-surface)' : tint,
                            WebkitMaskImage: `url(${icon})`, maskImage: `url(${icon})`,
                            WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat',
                            WebkitMaskPosition: 'center', maskPosition: 'center',
                            WebkitMaskSize: 'contain', maskSize: 'contain',
                          }} />
                        )}
                        {sp === 'all' ? tr('all') : tr(`planner:sports.${sp}`)}
                      </button>
                    );
                  })}
                </div>

                {/* Search by title.
                    The workout picker further down can be typed into, but it
                    is below the fold and behind a category row, so an athlete
                    looking for one session walked the prev/next arrows through
                    a hundred and eighty titles instead. This filters the page
                    itself — history, comparison and the lactate queue all read
                    the same list. */}
                <div style={{ position: 'relative', marginTop: 8 }}>
                  <svg
                    width="13" height="13" viewBox="0 0 24 24" fill="none"
                    stroke="var(--lc-text-400)" strokeWidth="2.4" strokeLinecap="round"
                    style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                  <input
                    type="search"
                    value={titleQuery}
                    onChange={(e) => { setTitleQuery(e.target.value); setSelectedTitle(null); }}
                    placeholder={tr('list.searchTitle')}
                    aria-label={tr('list.searchTitleAria')}
                    style={{
                      width: '100%', boxSizing: 'border-box',
                      padding: titleQuery ? '7px 30px 7px 29px' : '7px 12px 7px 29px',
                      borderRadius: 9999,
                      border: '1px solid rgba(var(--lc-brand-rgb),.18)',
                      background: 'rgba(var(--lc-glass-rgb),.55)',
                      fontFamily: 'inherit', fontSize: 12, color: 'var(--lc-text-700)',
                      outline: 'none', WebkitAppearance: 'none',
                    }}
                  />
                  {titleQuery && (
                    <button
                      type="button"
                      onClick={() => { setTitleQuery(''); setSelectedTitle(null); }}
                      aria-label={tr('clearSearch')}
                      style={{
                        position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)',
                        width: 20, height: 20, borderRadius: 9999, border: 'none',
                        background: 'rgba(var(--lc-brand-rgb),.14)', color: 'var(--lc-text-500)',
                        fontSize: 12, lineHeight: 1, cursor: 'pointer', padding: 0,
                        WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
                {titleQuery && (
                  <div style={{ marginTop: 6, fontSize: 10, fontWeight: 700, color: 'var(--lc-text-400)' }}>
                    {filtered.length === 0
                      ? `Nothing titled “${titleQuery}”`
                      : `${filtered.length} session${filtered.length === 1 ? '' : 's'} matching “${titleQuery}”`}
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {/* ─── Training History — the visual comparison card ─── */}
          {intervalTrainingsBase.length > 0 && (() => {
            // Workout title navigation (prev/next chevrons)
            // findIndex returns -1 when the selected title is no longer in the
            // list — a filter changed, or the grouping key did. An effect
            // re-selects on the next tick, but until it runs this index is
            // clamped to 0, so everything below must read the title back out
            // of the group it actually landed on. Printing `selectedTitle`
            // instead showed group 0's chart under the old group's name.
            const titleIdx = Math.max(0, grouped.findIndex(([t]) => t === selectedTitle));
            const currentTitle = grouped[titleIdx]?.[0] ?? null;
            const goPrev = () => { const i = (titleIdx - 1 + grouped.length) % grouped.length; setSelectedTitle(grouped[i][0]); };
            const goNext = () => { const i = (titleIdx + 1) % grouped.length; setSelectedTitle(grouped[i][0]); };
            const totalTitles = grouped.length;
            const currentList = grouped[titleIdx]?.[1] || [];
            const currentSport = normSport(currentList[0]?.sport);

            return (
            <div style={{ ...cardEntry(2), ...snap }}>
              <GlassCard>
                {/* Header row — eyebrow + title chevrons */}
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  marginBottom: 4,
                }}>
                  <span style={{
                    fontSize: 9.5, fontWeight: 800, color: 'var(--lc-text-400)',
                    letterSpacing: '0.08em', textTransform: 'uppercase',
                  }}>
                    {tr('list.history')}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setShowFilters(v => !v)}
                      aria-label={tr('filters')}
                      style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        width: 22, height: 22, borderRadius: 6,
                        border: 'none',
                        background: (showFilters || hideWarmCool || dateFrom || dateTo)
                          ? 'rgba(var(--lc-brand2-rgb),.18)' : 'transparent',
                        color: (showFilters || hideWarmCool || dateFrom || dateTo)
                          ? 'var(--lc-brand-ink)' : 'var(--lc-text-400)',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 5h18M6 12h12M10 19h4" />
                      </svg>
                    </button>
                    {totalTitles > 0 && (
                      <>
                        <span style={{ fontSize: 10, color: 'var(--lc-text-400)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {titleIdx + 1}/{totalTitles}
                        </span>
                        <ChevronBtn dir="prev" onClick={goPrev} disabled={totalTitles <= 1} small />
                        <ChevronBtn dir="next" onClick={goNext} disabled={totalTitles <= 1} small />
                      </>
                    )}
                  </div>
                </div>

                <CategoryFilterChips
                  categories={categories}
                  categoryCounts={categoryCounts}
                  categoryId={categoryFilterId}
                  onChange={setCategoryFilterId}
                  style={{ marginBottom: 10 }}
                />

                {grouped.length === 0 ? (
                  <p style={{ fontSize: 11, color: 'var(--lc-text-400)', margin: 0, padding: '4px 2px 8px' }}>
                    {tr('list.noneInCategory')}
                  </p>
                ) : (
                <>

                {/* Workout selector — searchable dropdown shared with the
                    Training Comparison block, so a coach with hundreds of
                    titled workouts can just type "LT2" and pick. Native
                    <select> hit the iOS picker which couldn't filter. */}
                <div style={{ marginBottom: 10 }}>
                  <SearchableSelect
                    value={currentTitle || ''}
                    onChange={(val) => setSelectedTitle(val)}
                    // The date of the most recent one in each group. With the
                    // list ordered by recency, the repeat count alone gave no
                    // clue where in the archive a title sat — "×11" reads the
                    // same whether it was last done yesterday or last winter.
                    options={grouped.map(([title, list]) => {
                      const last = list.reduce(
                        (acc, t) => Math.max(acc, getDate(t).getTime()), -Infinity,
                      );
                      const when = Number.isFinite(last) ? fmtRelativeDate(new Date(last)) : null;
                      return {
                        value: title,
                        label: `${title} · ×${list.length}${when ? ` · ${when}` : ''}`,
                      };
                    })}
                    placeholder={tr('list.pickTitle')}
                  />
                </div>

                {/* Filter row — date range + hide warmup/cooldown toggle */}
                {showFilters && (
                  <div style={{
                    display: 'flex', flexDirection: 'column', gap: 8,
                    padding: '8px 10px', marginBottom: 8,
                    background: 'rgba(var(--lc-brand-rgb),.07)',
                    border: '1px solid rgba(var(--lc-brand-rgb),.14)',
                    borderRadius: 10,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--lc-text-500)', minWidth: 32 }}>{tr('from')}</label>
                      <input
                        type="date"
                        value={dateFrom}
                        max={dateTo || undefined}
                        onChange={(e) => setDateFrom(e.target.value)}
                        style={{
                          flex: 1, minWidth: 110,
                          fontFamily: 'inherit', fontSize: 11, fontWeight: 600,
                          padding: '4px 8px', borderRadius: 6,
                          border: '1px solid rgba(var(--lc-brand-rgb),.25)',
                          background: 'var(--lc-surface)', color: 'var(--lc-ink)',
                        }}
                      />
                      <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--lc-text-500)', minWidth: 22 }}>{tr('to')}</label>
                      <input
                        type="date"
                        value={dateTo}
                        min={dateFrom || undefined}
                        onChange={(e) => setDateTo(e.target.value)}
                        style={{
                          flex: 1, minWidth: 110,
                          fontFamily: 'inherit', fontSize: 11, fontWeight: 600,
                          padding: '4px 8px', borderRadius: 6,
                          border: '1px solid rgba(var(--lc-brand-rgb),.25)',
                          background: 'var(--lc-surface)', color: 'var(--lc-ink)',
                        }}
                      />
                      {(dateFrom || dateTo) && (
                        <button
                          type="button"
                          onClick={() => { setDateFrom(''); setDateTo(''); }}
                          style={{
                            border: 'none', background: 'transparent',
                            color: 'var(--lc-brand-ink)', fontSize: 10, fontWeight: 700,
                            cursor: 'pointer', padding: '4px 6px',
                          }}
                        >{tr('clear')}</button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setHideWarmCool(v => !v)}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                        alignSelf: 'flex-start',
                        border: 'none', background: 'transparent',
                        color: 'var(--lc-ink)', fontSize: 11, fontWeight: 600,
                        cursor: 'pointer', padding: 0,
                      }}
                    >
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        width: 16, height: 16, borderRadius: 4,
                        border: `1.5px solid ${hideWarmCool ? 'var(--lc-brand-ink)' : 'rgba(var(--lc-brand-rgb),.4)'}`,
                        background: hideWarmCool ? '#5E6590' : 'transparent',
                        transition: 'background .15s ease, border-color .15s ease',
                      }}>
                        {hideWarmCool && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M5 12l5 5 9-11" />
                          </svg>
                        )}
                      </span>
                      {tr('list.hideWarm')}
                    </button>
                  </div>
                )}

                {/* Metric toggle + chart-type toggle */}
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  gap: 8, marginTop: 4, marginBottom: 8, flexWrap: 'wrap',
                }}>
                  {/* Metric */}
                  <div style={{
                    display: 'inline-flex', padding: 2, borderRadius: 10,
                    background: 'rgba(var(--lc-brand-rgb),.12)',
                  }}>
                    {METRICS.map(m => {
                      const on = selectedMetric === m.id;
                      // For run/swim the "power" slot represents PACE (sec/km
                      // or sec/100m). Show that as the label so the runners
                      // don't see "Power" with no values.
                      const label = m.id === 'power' && (currentSport === 'run' || currentSport === 'swim')
                        ? tr('pace')
                        : m.label;
                      return (
                        <button
                          key={m.id}
                          onClick={() => setSelectedMetric(m.id)}
                          onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
                          onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                          onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                          onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.94)'; }}
                          onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                          style={{
                            border: 'none', background: on ? '#5E6590' : 'transparent',
                            color: on ? '#fff' : 'var(--lc-text-500)',
                            fontFamily: 'inherit', fontSize: 10.5, fontWeight: 700,
                            padding: '4px 10px', borderRadius: 8, cursor: 'pointer',
                            boxShadow: on ? '0 2px 6px -2px rgba(94,101,144,.5)' : 'none',
                            transition: 'background .25s ease, color .25s ease, transform .12s ease',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Chart type — bars vs lines */}
                  <div style={{
                    display: 'inline-flex', padding: 2, borderRadius: 10,
                    background: 'rgba(var(--lc-brand-rgb),.12)',
                  }}>
                    {[
                      { id: 'bars', label: tr('list.bars'), icon: 'M3 20h2V10H3v10zm4 0h2V4H7v16zm4 0h2v-7h-2v7zm4 0h2V7h-2v13zm4 0h2v-4h-2v4z' },
                      { id: 'line', label: tr('list.line'), icon: 'M3 17l6-6 4 4 8-8' },
                      { id: 'trace', label: tr('list.trace'), icon: 'M3 12h3l2-6 3 12 3-9 2 3h5' },
                    ].map(({ id, label, icon }) => {
                      const on = chartType === id;
                      return (
                        <button
                          key={id}
                          onClick={() => setChartType(id)}
                          onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
                          onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                          onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                          onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.94)'; }}
                          onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                          aria-label={label}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            border: 'none', background: on ? '#5E6590' : 'transparent',
                            color: on ? '#fff' : 'var(--lc-text-500)',
                            fontFamily: 'inherit', fontSize: 10.5, fontWeight: 700,
                            padding: '4px 10px', borderRadius: 8, cursor: 'pointer',
                            boxShadow: on ? '0 2px 6px -2px rgba(94,101,144,.5)' : 'none',
                            transition: 'background .25s ease, color .25s ease, transform .12s ease',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d={icon} />
                          </svg>
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Answer first, then the chart. Same verdict and confidence
                    line as the web comparison — intervals come from this page's
                    own merged Strava-lap cache rather than the training doc. */}
                <NativeComparisonVerdict
                  trainings={sessions}
                  metric={selectedMetric}
                  workOnly={hideWarmCool}
                  intervalsFor={(t) => getIntervalsForChart(t, stravaLapsCache, garminLapsCache)}
                  sport={currentSport}
                />

                {/* Chart — re-keys on type/title/metric change so each swap fades+animates in */}
                <div
                  key={`chart-${chartType}-${selectedTitle}-${selectedMetric}`}
                  style={{
                    background: 'rgba(var(--lc-glass-rgb),.5)',
                    border: '1px solid rgba(var(--lc-brand-rgb),.12)',
                    borderRadius: 12, padding: '8px 6px',
                    animation: 'ndFadeIn .35s cubic-bezier(.22,1,.36,1) both',
                  }}
                >
                  {(() => {
                    // Filter out sessions the user has hidden via the Progress list
                    const visibleSessions = sessions.filter(s => !hiddenSessionIds.has(activityKey(s)));
                    if (visibleSessions.length === 0) {
                      return (
                        <div style={{ height: 230, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11, fontWeight: 600 }}>
                          {tr('list.allHidden')}
                        </div>
                      );
                    }
                    // Only pass highlightId if it matches something visible —
                    // otherwise the chart dims everything (no match = nothing
                    // to highlight, all bars treated as "other").
                    const safeHighlight = visibleSessions.some(s => activityKey(s) === highlightSessionId)
                      ? highlightSessionId : null;
                    // One session's profile, laid out on real elapsed time —
                    // the only view here where panning and zooming mean
                    // anything, since the other two are indexed by interval
                    // number rather than by time.
                    if (chartType === 'trace') {
                      const target = visibleSessions.find(s => activityKey(s) === safeHighlight)
                        || visibleSessions[visibleSessions.length - 1];
                      const ivs = getIntervalsForChart(target, stravaLapsCache, garminLapsCache);
                      const isPace = currentSport === 'run' || currentSport === 'swim';

                      // Each interval becomes a step at its own elapsed offset:
                      // lap resolution rather than per-second, but built from
                      // data already loaded — no extra request to read a session.
                      const points = [];
                      const bands = [];
                      let t = 0;
                      ivs.forEach((iv, i) => {
                        const dur = Math.max(1, parseResultDurationSec(iv));
                        const value = isPace && selectedMetric === 'power'
                          ? intervalPaceSec(iv, currentSport)
                          : getIntervalMetric(iv, selectedMetric);
                        if (value != null) {
                          points.push({ x: t, y: value });
                          points.push({ x: t + dur, y: value });
                        }
                        bands.push({ start: t, end: t + dur, hard: iv?.intervalType === 'work' });
                        t += dur;
                      });

                      if (points.length < 2) {
                        return (
                          <div style={{ height: 230, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11, fontWeight: 600, textAlign: 'center', padding: '0 20px' }}>
                            {tr('list.noMetricSession', { metric: selectedMetric === 'power' && isPace ? tr('pace') : (METRICS.find((m) => m.id === selectedMetric)?.label || selectedMetric) })}
                          </div>
                        );
                      }

                      return (
                        <InteractiveChart
                          series={[{
                            key: selectedMetric === 'power' && isPace ? 'pace' : selectedMetric,
                            label: selectedMetric === 'power' && isPace ? tr('pace') : (METRICS.find((m) => m.id === selectedMetric)?.label || selectedMetric),
                            unit: isPace && selectedMetric === 'power' ? '' : metricUnit(selectedMetric),
                            points,
                            decimals: selectedMetric === 'lactate' ? 1 : 0,
                          }]}
                          laps={bands}
                          title={target?.title || target?.name || 'Session'}
                          height={210}
                          valueFormat={isPace && selectedMetric === 'power'
                            ? (v) => (v == null ? '—' : `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`)
                            : null}
                        />
                      );
                    }

                    return chartType === 'bars'
                      ? <SessionBarChart
                          sessions={visibleSessions}
                          metric={selectedMetric}
                          sport={currentSport}
                          user={user}
                          unitSystem={unitSystem}
                          highlightId={safeHighlight}
                          hideWarmCool={hideWarmCool}
                          stravaLapsCache={stravaLapsCache}
                          garminLapsCache={garminLapsCache}
                          onSessionTap={(s) => openActivity(s)}
                          onLapEditLactate={(s) => openTrainingForm(s)}
                        />
                      : <MultiLineChart
                          sessions={visibleSessions}
                          metric={selectedMetric}
                          sport={currentSport}
                          user={user}
                          unitSystem={unitSystem}
                          highlightId={safeHighlight}
                          hideWarmCool={hideWarmCool}
                          stravaLapsCache={stravaLapsCache}
                          garminLapsCache={garminLapsCache}
                          onPointTap={(s) => openActivity(s)}
                        />;
                  })()}
                </div>

                {/* ── Progress header + session pagination ── */}
                {(() => {
                  // Sessions are oldest → newest. Show NEWEST first in the list.
                  const reversed = sessions.slice().reverse();
                  const total = reversed.length;
                  const totalPages = Math.max(1, Math.ceil(total / SESSION_PAGE_SIZE));
                  const page = Math.min(sessionPage, totalPages - 1);
                  const start = page * SESSION_PAGE_SIZE;
                  const end   = Math.min(total, start + SESSION_PAGE_SIZE);
                  const slice = reversed.slice(start, end);
                  const goPrevPage = () => setSessionPage(p => Math.max(0, p - 1));
                  const goNextPage = () => setSessionPage(p => Math.min(totalPages - 1, p + 1));

                  // For delta vs first session of the workout
                  const baselineSession = sessions[0] || null;
                  const firstAvg = baselineSession ? sessionAvg(baselineSession, selectedMetric) : null;
                  const isPaceMetric = (currentSport === 'run' || currentSport === 'swim') && selectedMetric === 'power';

                  return (
                    <>
                      <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        marginTop: 12, marginBottom: 6,
                      }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                          <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--lc-ink)' }}>{tr('list.progress')}</span>
                          <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                            {tr('list.rangeOf', { start: start + 1, end, total })}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <ChevronBtn dir="prev" onClick={goPrevPage} disabled={page === 0} small />
                          <ChevronBtn dir="next" onClick={goNextPage} disabled={page >= totalPages - 1} small />
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {slice.map((s) => {
                          const id = activityKey(s);
                          const avg = isPaceMetric
                            ? (() => {
                                const ivs = getIntervalsForChart(s, stravaLapsCache, garminLapsCache);
                                const vals = ivs.map(iv => intervalPaceSec(iv, currentSport)).filter(v => v != null);
                                return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                              })()
                            : sessionAvg(s, selectedMetric);
                          const baseAvg = isPaceMetric
                            ? (() => {
                                if (!baselineSession) return null;
                                const ivs = getIntervalsForChart(baselineSession, stravaLapsCache, garminLapsCache);
                                const vals = ivs.map(iv => intervalPaceSec(iv, currentSport)).filter(v => v != null);
                                return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                              })()
                            : firstAvg;
                          const delta = (avg != null && baseAvg != null) ? avg - baseAvg : null;
                          // For pace: lower = improvement. For power/HR: higher = improvement.
                          // Lactate is contextual; we show neutral arrow for it.
                          const better = delta == null ? null
                                       : isPaceMetric ? delta < 0
                                       : selectedMetric === 'lactate' ? null
                                       : delta > 0;
                          // SVG arrow direction: 'up' / 'down' / 'flat' / null
                          const arrowDir = delta == null ? null : better == null ? 'flat' : better ? 'up' : 'down';
                          const arrowColor = better == null ? 'var(--lc-text-400)' : better ? 'var(--lc-green-ink)' : 'var(--lc-red-ink-3)';
                          const display = avg == null
                            ? '—'
                            : isPaceMetric
                              ? fmtPace(avg, unitSystem, currentSport)
                              : `${Math.round(avg)} ${metricUnit(selectedMetric)}`.trim();
                          const isHidden = hiddenSessionIds.has(id);
                          return (
                            <div
                              key={id}
                              onMouseEnter={() => setHighlightSessionId(id)}
                              onMouseLeave={() => setHighlightSessionId(null)}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '20px 60px 1fr auto auto',
                                alignItems: 'center', gap: 8,
                                padding: '6px 8px', borderRadius: 10,
                                background: 'transparent',
                                opacity: isHidden ? 0.45 : 1,
                                transition: 'background .15s ease, opacity .2s ease',
                              }}
                            >
                              {/* Visibility checkbox — tap to hide/show in chart */}
                              <button
                                onClick={() => toggleSessionVisibility(id)}
                                aria-label={isHidden ? tr('list.showInChart') : tr('list.hideFromChart')}
                                style={{
                                  width: 20, height: 20, borderRadius: '50%',
                                  background: isHidden ? 'rgba(var(--lc-brand-rgb),.12)' : '#5E6590',
                                  border: isHidden ? '1.5px solid rgba(var(--lc-brand-rgb),.3)' : '1.5px solid var(--lc-brand-ink)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  color: '#fff', cursor: 'pointer',
                                  transition: 'all .15s ease',
                                  WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
                                  padding: 0,
                                }}
                              >
                                {!isHidden && (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                )}
                              </button>

                              {/* Date — tap row body opens the activity */}
                              <button
                                onClick={() => openActivity(s)}
                                style={{
                                  background: 'transparent', border: 'none', padding: 0,
                                  fontFamily: 'inherit', cursor: 'pointer',
                                  fontSize: 11, fontWeight: 600, color: 'var(--lc-text-400)',
                                  fontVariantNumeric: 'tabular-nums',
                                  textAlign: 'left',
                                  WebkitTapHighlightColor: 'transparent',
                                  textDecoration: isHidden ? 'line-through' : 'none',
                                }}
                              >
                                {getDate(s).toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'numeric', year: '2-digit' })}
                              </button>

                              <button
                                onClick={() => openActivity(s)}
                                style={{
                                  background: 'transparent', border: 'none', padding: 0,
                                  fontFamily: 'inherit', cursor: 'pointer',
                                  fontSize: 12, fontWeight: 600, color: 'var(--lc-text-700)',
                                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                  textAlign: 'left', minWidth: 0,
                                  WebkitTapHighlightColor: 'transparent',
                                  textDecoration: isHidden ? 'line-through' : 'none',
                                }}
                              >
                                {currentTitle}
                              </button>

                              <button
                                onClick={() => openActivity(s)}
                                style={{
                                  background: 'transparent', border: 'none', padding: 0,
                                  fontFamily: 'inherit', cursor: 'pointer',
                                  display: 'inline-flex', alignItems: 'center', gap: 4,
                                  fontSize: 13, fontWeight: 800, color: 'var(--lc-ink)',
                                  fontVariantNumeric: 'tabular-nums',
                                  WebkitTapHighlightColor: 'transparent',
                                }}
                              >
                                {display}
                                {arrowDir && (
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={arrowColor} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                    {arrowDir === 'up' && (<><line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" /></>)}
                                    {arrowDir === 'down' && (<><line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" /></>)}
                                    {arrowDir === 'flat' && (<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="14 7 19 12 14 17" /></>)}
                                  </svg>
                                )}
                              </button>

                              {/* Open chevron */}
                              <button
                                onClick={() => openActivity(s)}
                                aria-label={tr('open')}
                                style={{
                                  background: 'transparent', border: 'none', padding: 4,
                                  color: 'var(--lc-text-400)', cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  WebkitTapHighlightColor: 'transparent',
                                }}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="9 18 15 12 9 6" />
                                </svg>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
                </>
                )}
              </GlassCard>
            </div>
            );
          })()}

          {/* ─── Add lactate queue ─── */}
          <div style={{ ...cardEntry(3), ...snap }}>
            <GlassCard>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10, gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {/* Beaker icon — "Add lactate" */}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <path d="M9 2v6L4 18a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3L15 8V2" />
                    <line x1="6.5" y1="13" x2="17.5" y2="13" />
                    <line x1="9" y1="2" x2="15" y2="2" />
                  </svg>
                  <SectionTitle>{tr('addLactate')}</SectionTitle>
                </div>
                {annotateQueueAll.length > 0 && (
                  <span style={{
                    fontSize: 9.5, fontWeight: 800,
                    padding: '3px 8px', borderRadius: 9999,
                    background: 'var(--lc-purple-tint)', color: '#7C3AED',
                    letterSpacing: '0.04em', textTransform: 'uppercase',
                  }}>
                    {tr('list.ready', { n: annotateQueueAll.length })}
                  </span>
                )}
              </div>

              {annotateQueueAll.length === 0 ? (
                <div style={{ padding: '14px 0', textAlign: 'center' }}>
                  {/* Sparkles "all caught up" — clean outline */}
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: 6 }}>
                    <circle cx="12" cy="12" r="9" />
                    <polyline points="8 12 11 15 16 9" />
                  </svg>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--lc-text-500)' }}>{tr('list.caughtUp')}</div>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {annotateQueue.map((t, idx) => (
                      <ActivityRow
                        key={activityKey(t) + '-' + idx}
                        activity={t}
                        user={user}
                        // Tapping the row OR the "Add" pill jumps straight
                        // to the TrainingForm so the user can record lactate
                        // without going through the read-only preview modal.
                        onTap={() => openTrainingForm(t)}
                        onAddLactate={(act) => openTrainingForm(act)}
                        delay={idx * 45}
                        showLactateAction
                      />
                    ))}
                  </div>
                  {/* Render the button whenever the list could be paginated
                      (more than one page worth of items). When the user has
                      grown it past the first page a tr('showLess') appears
                      beside it, so there is always a way back to a tight
                      list. */}
                  {annotateQueueAll.length > PAGE_SIZE && (
                    <ShowMoreButton
                      shown={annotateQueue.length}
                      total={annotateQueueAll.length}
                      pageSize={PAGE_SIZE}
                      onClick={() => setAnnotateLimit(l => l + PAGE_SIZE * 2)}
                      onCollapse={() => setAnnotateLimit(PAGE_SIZE)}
                    />
                  )}
                </>
              )}
            </GlassCard>
          </div>

          {/* ─── Interval trainings — paginated, with inline lap strips ─── */}
          {intervalTrainingsBase.length > 0 && (
            <div style={{ ...cardEntry(4), ...snap }}>
              <GlassCard>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--lc-brand-ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                      <rect x="3" y="12" width="3" height="8" rx="1" />
                      <rect x="9" y="8" width="3" height="12" rx="1" />
                      <rect x="15" y="4" width="3" height="16" rx="1" />
                    </svg>
                    <SectionTitle>{tr('list.intervalTrainings')}</SectionTitle>
                    <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      ({intervalTrainingsAll.length}{categoryFilterId !== INTERVAL_CAT_ALL ? ` / ${intervalTrainingsBase.length}` : ''})
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, color: 'var(--lc-text-400)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {intervalTotalPages > 1 ? `${intervalPageClamped + 1}/${intervalTotalPages}` : ''}
                    </span>
                    <ChevronBtn dir="prev"
                      onClick={() => setIntervalPage(p => Math.max(0, p - 1))}
                      disabled={intervalPageClamped === 0} small
                    />
                    <ChevronBtn dir="next"
                      onClick={() => setIntervalPage(p => Math.min(intervalTotalPages - 1, p + 1))}
                      disabled={intervalPageClamped >= intervalTotalPages - 1} small
                    />
                  </div>
                </div>

                <CategoryFilterChips
                  categories={categories}
                  categoryCounts={categoryCounts}
                  categoryId={categoryFilterId}
                  onChange={setCategoryFilterId}
                  style={{ marginBottom: 10 }}
                />

                {intervalTrainingsAll.length === 0 ? (
                  <p style={{ fontSize: 11, color: 'var(--lc-text-400)', margin: 0, padding: '4px 2px 8px' }}>
                    {tr('list.noneInCategory')}
                  </p>
                ) : (
                  <div
                    key={`interval-page-${intervalPageClamped}-${categoryFilterId}`}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 6,
                      animation: 'ndFadeIn .3s cubic-bezier(.22,1,.36,1) both',
                    }}
                  >
                    {intervalTrainings.map((t, idx) => {
                      const id = activityKey(t);
                      const isExpanded = String(expandedIntervalId) === String(id);
                      return (
                        <ExpandableLactateRow
                          key={id + '-' + idx}
                          activity={t}
                          user={user}
                          delay={idx * 30}
                          expanded={isExpanded}
                          onToggle={() => toggleExpanded(id)}
                          onOpenFull={() => openActivity(t)}
                          stravaLapsCache={stravaLapsCache}
                          garminLapsCache={garminLapsCache}
                        />
                      );
                    })}
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {/* ─── Lactate log — all field-lactate measurements ──────────── */}
          {fieldLactates.length > 0 && (() => {
            const log = fieldLactates
              .map(m => ({ ...m, _ts: new Date(m.recordedAt || m.createdAt || 0).getTime() }))
              .sort((a, b) => b._ts - a._ts);
            const fmtDate = (ts) => {
              const d = new Date(ts);
              const today = new Date();
              const sameDay = d.toDateString() === today.toDateString();
              const dayPart = sameDay
                ? tr('today')
                : d.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' });
              const timePart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              return `${dayPart} · ${timePart}`;
            };
            return (
              <div style={{ ...cardEntry(5), ...snap }}>
                <GlassCard>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                      <path d="M9 3h6M10 3v6.5L4.5 19a2 2 0 001.7 3h11.6a2 2 0 001.7-3L14 9.5V3" />
                    </svg>
                    <SectionTitle>{tr('list.lactateLog')}</SectionTitle>
                    <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      ({log.length})
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {log.slice(0, 12).map((m) => {
                      const val = Number(m.value || 0);
                      const valStr = Number.isFinite(val) ? val.toFixed(1) : '—';
                      const assigned = m.status === 'assigned' && m.assignment?.trainingTitle;
                      return (
                        <div key={m._id} style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '8px 10px', borderRadius: 10,
                          background: 'rgba(var(--lc-glass-rgb),.55)',
                          border: '1px solid rgba(var(--lc-brand-rgb),.12)',
                        }}>
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 48, padding: '4px 6px', borderRadius: 8,
                            background: lapBarColor({ intervalType: null, lactate: val, sessionShade: '#a78bfa' }) + '22',
                            color: '#5b21b6',
                            fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
                          }}>
                            {valStr}
                          </span>
                          <button
                            type="button"
                            onClick={() => openAssignSheet(m)}
                            style={{
                              flex: 1, minWidth: 0, textAlign: 'left',
                              border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
                              WebkitTapHighlightColor: 'transparent',
                            }}
                            aria-label={assigned ? tr('list.reassign') : tr('list.assignLap')}
                          >
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--lc-ink)' }}>
                              {fmtDate(m._ts)}
                            </div>
                            <div style={{ fontSize: 10, color: assigned ? '#5b21b6' : 'var(--lc-text-500)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: assigned ? 600 : 400 }}>
                              {assigned
                                ? `→ ${m.assignment.trainingTitle}${m.assignment.lapNumber ? ` · ${tr('list.lapN', { n: m.assignment.lapNumber })}` : ''}`
                                : (m.notes ? `${m.notes} · ${tr('list.tapAssignLower')}` : tr('list.tapAssign'))}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFieldLactate(m._id)}
                            aria-label={tr('list.deleteMeasurement')}
                            style={{
                              border: 'none', background: 'transparent',
                              padding: 6, color: 'var(--lc-text-400)', cursor: 'pointer',
                              borderRadius: 6,
                            }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M6 6l12 12M6 18L18 6" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </GlassCard>
              </div>
            );
          })()}

          {/* ─── Power / Pace radar — last, because it is a summary of
                 everything above it rather than something to scroll past.
                 It follows the sport filter; on "all" it shows whichever of
                 bike or run the listed sessions are mostly made of, so the
                 chart never needs a sport switch of its own. ─── */}
          <div style={{ ...cardEntry(3), ...snap }}>
            <PremiumLock
              feature="Performance Profile"
              coachCovered
              plan="pro"
              title={tr('list.profile')}
              teaser={(() => {
                // The sport the radar would draw, and one real number from it.
                const sp = hasRadar(selectedSport) ? selectedSport : dominantRadarSport(filtered, 'bike');
                const { count, best } = bestSessionFor(filtered, sp, { getSecs, getDist });
                const bestLabel = best
                  ? (sp === 'run' ? fmtViewerPace(best.value, 'run') : `${Math.round(best.value)} W`)
                  : null;
                return (
                  <PerformanceProfileTeaser
                    sport={sp}
                    count={count}
                    bestLabel={bestLabel}
                    bestDate={best ? getDate(best.training) : null}
                  />
                );
              })()}
              unlocks={[
                tr('list.unlock1'),
                tr('list.unlock2'),
                tr('list.unlock3'),
              ]}
            >
              <Suspense fallback={<div style={{ height: 280 }} />}>
                <SpiderChart
                  trainings={filtered}
                  /* Only a real filter pins the radar. On "all" (or swim) it
                     picks its own sport — the dominant one in this list, and
                     the one that actually has data once that is known. */
                  sport={hasRadar(selectedSport) ? selectedSport : null}
                  athleteId={athleteId || null}
                />
              </Suspense>
            </PremiumLock>
          </div>

          </>)}
          <div style={{ height: 16 }} />
        </div>
      </div>

      {/* Activity full modal — lazy-loaded so CalendarView stays out of this chunk */}
      {activityModal && (
        <Suspense fallback={null}>
          <ActivityFullModal
            activity={activityModal.activity}
            plannedWorkout={activityModal.plannedWorkout}
            athleteId={athleteId || user?._id || user?.id}
            onClose={closeActivityModal}
            onPlannedSaved={(saved) => {
              setActivityModal(prev => prev ? { ...prev, plannedWorkout: saved } : prev);
              onPlannedWorkoutChanged && onPlannedWorkoutChanged({ type: 'updated', planned: saved });
            }}
            onAddLactate={(act) => {
              // ActivityFullModal calls this with the merged activity, then
              // its own onClose() runs right after — no need to call
              // closeActivityModal here. Doing both caused a double-render
              // race that occasionally swallowed the openTrainingForm state.
              openTrainingForm(act || activityModal.activity);
            }}
            // No onOpenFull: the only thing it opened was that same
            // full-page activity view, and the modal already carries Summary,
            // Laps and Edit. Nothing on this page routes there any more.
          />
        </Suspense>
      )}

      {/* Loading overlay while Strava laps are fetched for Add lactate */}
      {trainingFormLoading && ReactDOM.createPortal(
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: 'rgba(10,14,26,.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          pointerEvents: 'auto',
        }}>
          <div style={{
            padding: '16px 22px', borderRadius: 14,
            background: 'var(--lc-surface)', boxShadow: '0 8px 32px rgba(0,0,0,.12)',
            display: 'flex', alignItems: 'center', gap: 10,
            fontSize: 13, fontWeight: 600, color: 'var(--lc-text-700)',
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" style={{ animation: 'spin 1s linear infinite' }}>
              <circle cx="12" cy="12" r="10" stroke="#7C3AED" strokeWidth="3" fill="none" strokeDasharray="31.4 31.4" strokeLinecap="round" />
            </svg>
            {tr('list.loadingIntervals')}
          </div>
        </div>,
        document.body,
      )}

      {trainingFormError && !trainingFormActivity && ReactDOM.createPortal(
        <div style={{
          position: 'fixed', left: 16, right: 16, bottom: 'calc(72px + env(safe-area-inset-bottom))',
          zIndex: 9997, padding: '12px 14px', borderRadius: 12,
          background: 'var(--lc-red-tint)', border: '1px solid var(--lc-red-line)',
          color: 'var(--lc-red-ink)', fontSize: 12, fontWeight: 600,
          boxShadow: '0 4px 16px rgba(0,0,0,.08)',
        }}>
          {trainingFormError}
          <button
            type="button"
            onClick={() => setTrainingFormError(null)}
            style={{ float: 'right', marginLeft: 8, border: 'none', background: 'transparent', color: 'var(--lc-red-ink)', fontWeight: 800, cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>,
        document.body,
      )}

      {/* TrainingForm sheet — opens directly from the "Add lactate" pill so
          users can record values without going through the preview modal.
          TrainingForm itself reserves space for the native tab bar in its
          sticky footer, so the modal container can stay full-viewport. */}
      {trainingFormActivity && ReactDOM.createPortal(
        <div
          onClick={closeTrainingForm}
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: 'rgba(10,14,26,.5)',
            display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
            animation: 'ndFadeIn .2s ease both',
            pointerEvents: 'auto',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 640 }}
          >
            {pendingFieldLactate && (
              <div style={{
                margin: '0 0 -2px',
                padding: '10px 14px',
                background: 'linear-gradient(135deg, var(--lc-violet-tint), var(--lc-violet-tint-2))',
                borderTopLeftRadius: 14, borderTopRightRadius: 14,
                border: '1px solid rgba(124,58,237,.25)',
                borderBottom: 'none',
                display: 'flex', alignItems: 'center', gap: 10,
                fontSize: 12, color: '#5b21b6',
              }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                  <path d="M9 3h6M10 3v6.5L4.5 19a2 2 0 001.7 3h11.6a2 2 0 001.7-3L14 9.5V3" />
                </svg>
                <span style={{ flex: 1 }}>
                  <Trans i18nKey="training:list.adding" values={{ value: Number(pendingFieldLactate.value).toFixed(1) }} components={{ 0: <b /> }} />
                </span>
              </div>
            )}
            <Suspense fallback={null}>
              <TrainingForm
                onClose={closeTrainingForm}
                onSubmit={handleTrainingFormSubmit}
                initialData={trainingFormActivity}
                isEditing={!!(trainingFormActivity._fromSavedTraining || (
                  trainingFormActivity._id && !isStravaActivityShape(trainingFormActivity)
                ))}
              />
            </Suspense>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── ActivityRow ──────────────────────────────────────────────────────────────

function ActivityRow({ activity, user = null, onTap, onAddLactate, delay = 0, showLactateAction = false, showLactateBadge = false, showLapStrip = false }) {
  const t = activity;
  const sport = normSport(t.sport);
  const tint = SPORT_TINT[sport] || SPORT_TINT.other;

  const { getCategory } = useCategories();
  const catInfo = t.category ? getCategory(t.category) : null;
  const catBadge = catInfo ? {
    label: tc(catInfo.label),
    style: {
      fontSize: 9, fontWeight: 700, textTransform: 'uppercase',
      letterSpacing: '0.04em', padding: '2px 6px', borderRadius: 6,
      flexShrink: 0, whiteSpace: 'nowrap',
      background: hexToRgba(catInfo.color, 0.14),
      color: catInfo.color,
      border: `1px solid ${hexToRgba(catInfo.color, 0.32)}`,
    },
  } : null;
  const date = getDate(t);
  const secs = getSecs(t);
  const dist = getDist(t);
  const distStr = fmtDist(dist, user);
  const lapsCount = Array.isArray(t.laps) ? t.laps.length
                  : Array.isArray(t.results) ? t.results.length : 0;
  const title = t.title || t.name || t.titleManual || `${sport.charAt(0).toUpperCase() + sport.slice(1)} workout`;
  const lactateValue = (() => {
    if (t.lactate != null) return Number(t.lactate);
    if (Array.isArray(t.laps)) {
      const v = t.laps.find(l => l.lactate != null || l.lactateValue != null);
      if (v) return Number(v.lactate ?? v.lactateValue);
    }
    if (Array.isArray(t.results)) {
      const v = t.results.find(r => r.lactate != null || r.mmol != null);
      if (v) return Number(v.lactate ?? v.mmol);
    }
    return null;
  })();

  return (
    <button
      onClick={onTap}
      onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.985)'; }}
      onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
      onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
      onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.985)'; }}
      onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
      style={{
        display: 'flex', alignItems: 'center', gap: 10,
        width: '100%', padding: '10px 11px', borderRadius: 13,
        background: 'rgba(var(--lc-glass-rgb),.55)',
        border: '1px solid rgba(var(--lc-brand-rgb),.14)',
        borderLeft: `3px solid ${tint}`,
        textAlign: 'left',
        cursor: 'pointer', fontFamily: 'inherit',
        animation: `ndFadeIn .35s ${delay}ms cubic-bezier(.22,1,.36,1) both`,
        transition: 'transform .12s ease',
        WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
      }}
    >
      <SportTile sport={sport} size={32} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Title + category badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <div style={{
            fontSize: 12.5, fontWeight: 700, color: 'var(--lc-ink)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
          }}>
            {title}
          </div>
          {catBadge && <span style={catBadge.style}>{catBadge.label}</span>}
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)', marginTop: 1, fontVariantNumeric: 'tabular-nums' }}>
          {fmtRelativeDate(date)} · {fmtDuration(secs)}
          {distStr ? ` · ${distStr}` : ''}
          {lapsCount > 1 ? ` · ${lapsCount} laps` : ''}
        </div>
      </div>

      {/* Right side: action / lap strip + badge */}
      {showLactateAction && (
        <span
          // Render as a span (not a nested <button>) but make it act as one —
          // browsers don't allow <button> inside <button>. stopPropagation so
          // the outer row's onTap doesn't fire.
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            (onAddLactate || onTap)?.(activity);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              (onAddLactate || onTap)?.(activity);
            }
          }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '5px 9px 5px 8px', borderRadius: 9999,
            background: 'var(--lc-violet-tint)', border: '1.5px solid #7C3AED',
            color: '#7C3AED', fontSize: 10.5, fontWeight: 800,
            flexShrink: 0, cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 2v6L4 18a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3L15 8V2" />
            <line x1="6.5" y1="13" x2="17.5" y2="13" />
          </svg>
          {tr('add')}
        </span>
      )}

      {/* Inline lap strip + lactate badge — for the Interval trainings card */}
      {showLapStrip && (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3,
          flexShrink: 0,
        }}>
          {showLactateBadge && lactateValue != null && (
            <span style={{
              fontSize: 10, fontWeight: 800, color: '#7C3AED',
              padding: '2px 7px', borderRadius: 9999,
              background: 'var(--lc-purple-tint)', fontVariantNumeric: 'tabular-nums',
            }}>
              {lactateValue.toFixed(1)} mmol
            </span>
          )}
          <LapStrip activity={activity} sport={sport} width={120} height={34} />
        </div>
      )}

      {/* Standalone lactate badge when no strip */}
      {!showLapStrip && showLactateBadge && lactateValue != null && (
        <span style={{
          fontSize: 11, fontWeight: 800, color: '#7C3AED',
          padding: '4px 9px', borderRadius: 9999,
          background: 'var(--lc-purple-tint)', fontVariantNumeric: 'tabular-nums',
          flexShrink: 0,
        }}>
          {lactateValue.toFixed(1)} mmol
        </span>
      )}
      {!showLactateAction && !showLactateBadge && !showLapStrip && (
        // Chevron-right SVG — replaces › char
        <span style={{ flexShrink: 0, color: 'var(--lc-text-400)', display: 'flex', alignItems: 'center' }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </span>
      )}
    </button>
  );
}

// ─── ExpandableLactateRow — tap to expand inline lap details ─────────────────
// Used in the "Interval trainings" card. Tap header → expands showing per-lap
// values + lactate. Tap "Open full training" → opens activity modal.

function ExpandableLactateRow({ activity, user = null, delay = 0, expanded, onToggle, onOpenFull, stravaLapsCache = {}, garminLapsCache = {} }) {
  const unitSystem = resolveDistanceUnitSystem(user);
  const t = activity;
  const sport = normSport(t.sport);
  const tint = SPORT_TINT[sport] || SPORT_TINT.other;
  const date = getDate(t);
  const secs = getSecs(t);
  const dist = getDist(t);
  const distStr = fmtDist(dist, user);
  const lapsCount = Array.isArray(t.laps) ? t.laps.length
                  : Array.isArray(t.results) ? t.results.length : 0;
  const title = t.title || t.name || t.titleManual || `${sport.charAt(0).toUpperCase() + sport.slice(1)} workout`;
  const isPaceSport = sport === 'run' || sport === 'swim';

  // Interval trainings often have no totalTime/duration on the activity
  // itself — derive the duration by summing the intervals/laps instead so the
  // card shows the real workout length instead of "0m".
  const intervalsAll = getIntervalsForChart(t, stravaLapsCache, garminLapsCache);
  const summedSecs = intervalsAll.reduce(
    (a, iv) => a + parseResultDurationSec(iv),
    0
  );
  const displaySecs = secs > 0 ? secs : summedSecs;

  // Get headline lactate value
  const lactateValue = (() => {
    if (t.lactate != null) return Number(t.lactate);
    if (Array.isArray(t.laps)) {
      const v = t.laps.find(l => l && (l.lactate != null || l.lactateValue != null));
      if (v) return Number(v.lactate ?? v.lactateValue);
    }
    if (Array.isArray(t.results)) {
      const v = t.results.find(r => r && (r.lactate != null || r.mmol != null));
      if (v) return Number(v.lactate ?? v.mmol);
    }
    return null;
  })();

  // Build lap details list for the expanded view
  const lapDetails = (() => {
    const intervals = intervalsAll;
    // Preserve original 1-based interval number even after filtering — so the
    // user sees real lap positions (e.g. "4, 6, 8, 12, 14") not a re-numbered
    // "1, 2, 3, 4, 5" sequence that hides the warm-up / rest context.
    const all = intervals.map((iv, i) => {
      const power = Number(iv.power || iv.average_watts || iv.avgPower) || null;
      const hr    = Number(iv.heartRate || iv.average_heartrate || iv.avgHeartRate) || null;
      const lac   = intervalLactate(iv);
      const dur   = parseResultDurationSec(iv);
      const pace  = isPaceSport ? intervalPaceSec(iv, sport) : null;
      const intervalType = iv.intervalType || null;
      // Distance in metres — supports both Strava (distance) and FIT
      // (distanceMeters / totalDistance) field names, and the in-app
      // workout form (distanceMeters). Coerced to integer metres so the
      // formatter below can do a single km-vs-m switch.
      const dist  = Math.round(
        Number(iv.distance ?? iv.distanceMeters ?? iv.totalDistance ?? 0) || 0
      );
      return { idx: i + 1, power, hr, lac, dur, pace, dist, intervalType };
    });
    // Hide warm-up / cool-down / rest / recovery laps from the summary
    // card — Honza's feedback: "ať tam ani nejsou ty rest a warmup a
    // cooldown lapy, ať se to dá pak rozkliknout ten trénink kde je vše".
    // The "Open full training" button below still shows everything.
    const isNonWork = (lap) => {
      const t = String(lap.intervalType || '').toLowerCase();
      return t === 'warmup' || t === 'cooldown' || t === 'rest' || t === 'recovery';
    };
    const workOnly = all.filter(lap => !isNonWork(lap));
    // Safety net: if NO laps were tagged with intervalType (raw Strava
    // imports often arrive untyped) keep showing everything — otherwise
    // the card would render an empty table.
    return workOnly.length > 0 ? workOnly : all;
  })();

  // Headline number for the collapsed card: watts on a bike, pace on a run.
  //
  // These must not share a code path. A run or swim written in TrainingForm
  // keeps its PACE in the `power` field — intervalPaceSec is the decoder, and
  // the lap table below already switches its column header on isPaceSport.
  // This line did not, so it read `avgPower` straight out and stuck "W" on
  // it: a 3:59/km LT2 run displayed as "239 W".
  const avgW = (() => {
    if (isPaceSport) return null;
    if (t.avgPower != null && Number(t.avgPower) > 0) return Math.round(Number(t.avgPower));
    if (t.averagePower != null && Number(t.averagePower) > 0) return Math.round(Number(t.averagePower));
    const ps = intervalsAll
      .map(iv => Number(iv.power || iv.average_watts || iv.avgPower) || null)
      .filter(v => v != null && v > 0);
    return ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null;
  })();

  // Weighted by time, so the recoveries do not outvote the work.
  const avgPaceSec = isPaceSport
    ? avgPaceSecOf(intervalsAll, (iv) => intervalPaceSec(iv, sport), parseResultDurationSec)
    : null;

  return (
    <div
      style={{
        borderRadius: 13,
        background: expanded ? 'rgba(var(--lc-glass-rgb),.7)' : 'rgba(var(--lc-glass-rgb),.55)',
        border: '1px solid rgba(var(--lc-brand-rgb),.14)',
        borderLeft: `3px solid ${tint}`,
        animation: `ndFadeIn .35s ${delay}ms cubic-bezier(.22,1,.36,1) both`,
        overflow: 'hidden',
        transition: 'background .2s ease',
      }}
    >
      {/* Header (always visible) — tap to toggle */}
      <button
        onClick={onToggle}
        onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.99)'; }}
        onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
        onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
        onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.99)'; }}
        onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
        style={{
          display: 'flex', alignItems: 'center', gap: 10,
          width: '100%', padding: '10px 11px',
          background: 'transparent', border: 'none',
          textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer',
          transition: 'transform .12s ease',
          WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
        }}
      >
        <SportTile sport={sport} size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 12.5, fontWeight: 700, color: 'var(--lc-ink)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {title}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)', marginTop: 1, fontVariantNumeric: 'tabular-nums' }}>
            {fmtRelativeDate(date)} · {fmtDuration(displaySecs)}
            {distStr ? ` · ${distStr}` : ''}
            {lapsCount > 1 ? ` · ${lapsCount} laps` : ''}
            {avgW != null ? ` · ${avgW} W` : ''}
            {avgPaceSec != null ? ` · ${fmtPace(avgPaceSec, unitSystem, sport)}` : ''}
          </div>
        </div>

        {/* Right-side: lap strip + lactate badge */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
          {lactateValue != null && (
            <span style={{
              fontSize: 10, fontWeight: 800, color: '#7C3AED',
              padding: '2px 7px', borderRadius: 9999,
              background: 'var(--lc-purple-tint)', fontVariantNumeric: 'tabular-nums',
            }}>
              {lactateValue.toFixed(1)} mmol
            </span>
          )}
          <LapStrip activity={activity} sport={sport} width={120} height={34} stravaLapsCache={stravaLapsCache} garminLapsCache={garminLapsCache} />
        </div>

        {/* Chevron — rotates 90° when expanded */}
        <span style={{
          fontSize: 14, color: tint, flexShrink: 0,
          marginLeft: 4,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 20, height: 20,
          transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
          transition: 'transform .25s cubic-bezier(.22,1,.36,1)',
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </span>
      </button>

      {/* Expanded lap details */}
      {expanded && (
        <div style={{
          padding: '0 11px 11px',
          animation: 'ndFadeIn .25s cubic-bezier(.22,1,.36,1) both',
        }}>
          {lapDetails.length > 0 ? (
            <>
              {/* Header row */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: '20px 1fr 44px 44px 38px 40px',
                gap: 6, padding: '6px 4px 4px',
                fontSize: 8.5, fontWeight: 800, color: 'var(--lc-text-400)',
                letterSpacing: '0.06em', textTransform: 'uppercase',
                borderTop: '1px solid rgba(var(--lc-brand-rgb),.14)',
                marginTop: 2,
              }}>
                <span>#</span>
                <span>{tr('dur')}</span>
                <span style={{ textAlign: 'right' }}>{tr('dist')}</span>
                <span style={{ textAlign: 'right' }}>{isPaceSport ? tr('pace') : 'W'}</span>
                <span style={{ textAlign: 'right' }}>{tr('hr')}</span>
                <span style={{ textAlign: 'right', color: 'var(--lc-amber-ink)' }}>mmol</span>
              </div>

              {/* Lap rows */}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {lapDetails.map((l) => {
                  const isWork = l.intervalType === 'work';
                  const isRecovery = l.intervalType === 'recovery';
                  const labelColor = isWork ? 'var(--lc-ink)' : isRecovery ? 'var(--lc-text-400)' : 'var(--lc-text-700)';
                  const value = isPaceSport && l.pace ? fmtPace(l.pace, unitSystem, sport) : (l.power ? `${Math.round(l.power)}` : '—');
                  return (
                    <div
                      key={l.idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '20px 1fr 44px 44px 38px 40px',
                        gap: 6, padding: '5px 4px',
                        fontSize: 11, fontWeight: 600,
                        color: labelColor,
                        fontVariantNumeric: 'tabular-nums',
                        borderBottom: '1px solid rgba(var(--lc-brand-rgb),.06)',
                      }}
                    >
                      <span style={{ fontWeight: 800, color: 'var(--lc-text-400)' }}>{l.idx}</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {l.dur > 0
                          ? (l.dur >= 60
                              ? `${Math.floor(l.dur / 60)}:${String(Math.round(l.dur % 60)).padStart(2, '0')}`
                              : `${Math.round(l.dur)}s`)
                          : '—'}
                        {isWork && <span style={{ marginLeft: 4, fontSize: 9, color: tint, fontWeight: 800 }}>{tr('list.work')}</span>}
                        {isRecovery && <span style={{ marginLeft: 4, fontSize: 9, color: 'var(--lc-text-400)', fontWeight: 700 }}>{tr('list.rec')}</span>}
                      </span>
                      <span style={{ textAlign: 'right', color: 'var(--lc-text-500)' }}>
                        {l.dist > 0 ? (formatActivityDistance(l.dist, user) || '—') : '—'}
                      </span>
                      <span style={{ textAlign: 'right', fontWeight: 800 }}>{value}</span>
                      <span style={{ textAlign: 'right' }}>{l.hr ? Math.round(l.hr) : '—'}</span>
                      <span style={{
                        textAlign: 'right',
                        fontWeight: 800,
                        color: l.lac != null ? 'var(--lc-amber-ink)' : 'var(--lc-line-300)',
                      }}>
                        {l.lac != null ? Number(l.lac).toFixed(1) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : needsStravaLapFetch(t, stravaLapsCache) ? (
            <p style={{ fontSize: 11, color: 'var(--lc-text-400)', margin: '8px 0 0', padding: '6px 4px 0' }}>
              {tr('list.loadingLapData')}
            </p>
          ) : null}

          {/* Open full training CTA */}
          <button
            onClick={(e) => { e.stopPropagation(); onOpenFull && onOpenFull(); }}
            onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.985)'; }}
            onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
            onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
            onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.985)'; }}
            onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
            style={{
              marginTop: 10,
              width: '100%',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              padding: '9px 14px', borderRadius: 11,
              background: tint,
              border: 'none', color: '#fff',
              fontFamily: 'inherit', fontSize: 12, fontWeight: 800,
              cursor: 'pointer',
              boxShadow: `0 3px 10px -3px ${tint}66`,
              transition: 'transform .12s ease',
              WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
            }}
          >
            {tr('list.openTraining')}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

// ─── LapStrip — inline mini bar chart showing a training's laps (TrainingLog-style) ──
// Bars colored by relative intensity (low=blue, mid=green/yellow, high=orange/red),
// with a small lactate badge floating above any lap that has a measured value.

function LapStrip({ activity, sport, height = 38, width = 130, stravaLapsCache = {}, garminLapsCache = {} }) {
  const intervals = getIntervalsForChart(activity, stravaLapsCache, garminLapsCache);
  if (intervals.length < 2) return null;

  const sportIsPace = sport === 'run' || sport === 'swim';

  // Pick the metric that's actually populated: power for bike, pace for run/swim, HR fallback
  const lapData = intervals.map(iv => {
    let intensityValue = null;
    if (sportIsPace) {
      // Faster pace = higher intensity. Convert pace (sec/km) → "lower is harder".
      intensityValue = intervalPaceSec(iv, sport);
    } else {
      intensityValue = getIntervalMetric(iv, 'power') ?? getIntervalMetric(iv, 'heartRate');
    }
    return {
      v: intensityValue,
      lac: intervalLactate(iv),
      durationSec: parseResultDurationSec(iv),
    };
  }).filter(l => l.v != null && l.v > 0);

  if (lapData.length < 1) return null;

  // Domain — for pace, INVERT (faster = higher bar)
  const vMin = Math.min(...lapData.map(l => l.v));
  const vMax = Math.max(...lapData.map(l => l.v));
  const range = (vMax - vMin) || 1;

  // Normalize to 0..1 (1 = highest intensity)
  const intensityOf = (v) => {
    if (sportIsPace) return 1 - (v - vMin) / range; // smaller seconds → harder
    return (v - vMin) / range;                       // bigger watts/HR → harder
  };

  // 5-stop intensity color ramp (blue → green → yellow → orange → red)
  const colorAt = (t) => {
    if (t < 0.2) return '#60a5fa'; // blue
    if (t < 0.4) return '#34d399'; // green
    if (t < 0.6) return '#fbbf24'; // yellow
    if (t < 0.8) return '#fb923c'; // orange
    return '#ef4444';              // red
  };

  // Width per lap proportional to duration
  const totalDur = lapData.reduce((a, l) => a + (l.durationSec || 1), 0) || 1;
  const gap = 1;
  const innerW = width - gap * (lapData.length - 1);
  const minBarW = 2;
  let bars = lapData.map(l => (innerW * (l.durationSec || 1)) / totalDur);
  // Enforce min, redistribute
  const undersized = bars.filter(b => b < minBarW).length;
  if (undersized > 0) {
    const deficit = bars.reduce((acc, b) => acc + Math.max(0, minBarW - b), 0);
    const sumLarge = bars.reduce((acc, b) => acc + (b >= minBarW ? b : 0), 0) || 1;
    bars = bars.map(b => b < minBarW ? minBarW : Math.max(minBarW, b - deficit * (b / sumLarge)));
  }

  return (
    <div style={{
      position: 'relative', width, height,
      flexShrink: 0,
    }}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
        style={{ width: '100%', height: '100%', display: 'block', overflow: 'visible' }}>
        {(() => {
          let runX = 0;
          return lapData.map((l, i) => {
            const w = bars[i];
            const t = intensityOf(l.v);
            // Bar height: scale by intensity, min 25% so even the lightest bar is visible
            const minH = height * 0.25;
            const h = minH + (height - minH) * t;
            const x = runX;
            runX += w + gap;
            const fill = colorAt(t);
            return (
              <g key={i}>
                <rect
                  x={x}
                  y={height - h}
                  width={w}
                  height={h}
                  rx={Math.min(1.5, w / 2)}
                  fill={fill}
                  style={{
                    transformOrigin: `${x + w / 2}px ${height}px`,
                    animation: `ndBarGrow .45s ${i * 18}ms cubic-bezier(.22,1,.36,1) both`,
                  }}
                />
                {l.lac != null && (
                  <g style={{ animation: `ndPopIn .35s ${100 + i * 18}ms cubic-bezier(.22,1.4,.36,1) both` }}>
                    <circle
                      cx={x + w / 2}
                      cy={height - h - 6}
                      r="6"
                      fill="var(--lc-surface)"
                      stroke="#ef4444"
                      strokeWidth="1.2"
                    />
                    <text
                      x={x + w / 2}
                      y={height - h - 6}
                      dy="2"
                      textAnchor="middle"
                      style={{
                        fontSize: 7, fontWeight: 800, fill: '#ef4444',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {Number(l.lac).toFixed(1)}
                    </text>
                  </g>
                )}
              </g>
            );
          });
        })()}
      </svg>
    </div>
  );
}


// ─── ChevronBtn — small circular prev/next arrow used in the training history header ──

function ChevronBtn({ dir, onClick, disabled, small }) {
  const size = small ? 26 : 30;
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      onMouseDown={(e) => { if (!disabled) e.currentTarget.style.transform = 'scale(.92)'; }}
      onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
      onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
      onTouchStart={(e)=> { if (!disabled) e.currentTarget.style.transform = 'scale(.92)'; }}
      onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
      style={{
        width: size, height: size, borderRadius: 9999,
        border: '1px solid rgba(var(--lc-brand-rgb),.2)',
        background: 'rgba(var(--lc-glass-rgb),.6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: disabled ? 'var(--lc-line-300)' : 'var(--lc-brand-ink)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        fontFamily: 'inherit',
        transition: 'transform .12s ease, background .15s ease, color .2s ease',
        WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
      }}
      aria-label={dir === 'prev' ? tr('previous') : tr('next')}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {dir === 'prev'
          ? <polyline points="15 18 9 12 15 6" />
          : <polyline points="9 18 15 12 9 6" />}
      </svg>
    </button>
  );
}

// ─── ShowMoreButton — pagination footer for the lactate cards ────────────────
//
// "Show less" used to appear only once `shown >= total`. With a page of four
// and 263 sessions behind it, that was thirty-two taps away — so in practice
// the list only ever grew, and the way back was to reload the app. It now
// appears as soon as the list has grown past its first page, beside the button
// that grew it.

const showMoreBtnStyle = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  padding: '9px 12px', borderRadius: 11,
  background: 'rgba(var(--lc-glass-rgb),.55)',
  border: '1px dashed rgba(var(--lc-brand-rgb),.3)',
  color: 'var(--lc-brand-ink)',
  fontFamily: 'inherit', fontSize: 11, fontWeight: 700,
  cursor: 'pointer',
  transition: 'transform .12s ease, background .15s ease',
  WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
};

const pressProps = {
  onMouseDown: (e) => { e.currentTarget.style.transform = 'scale(.985)'; },
  onMouseUp: (e) => { e.currentTarget.style.transform = ''; },
  onMouseLeave: (e) => { e.currentTarget.style.transform = ''; },
  onTouchStart: (e) => { e.currentTarget.style.transform = 'scale(.985)'; },
  onTouchEnd: (e) => { e.currentTarget.style.transform = ''; },
};

const Chevron = ({ up }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    {up ? <polyline points="6 15 12 9 18 15" /> : <polyline points="6 9 12 15 18 9" />}
  </svg>
);

function ShowMoreButton({ shown, total, pageSize, onClick, onCollapse }) {
  const canCollapse = typeof onCollapse === 'function' && shown > pageSize;
  const canExpand = shown < total;

  const less = (
    <button key="less" onClick={onCollapse} {...pressProps}
      style={{ ...showMoreBtnStyle, flex: canExpand ? '0 0 auto' : 1, width: canExpand ? 'auto' : '100%' }}>
      <Chevron up />
      {tr('showLess')}
    </button>
  );

  const more = (
    <button key="more" onClick={onClick} {...pressProps} style={{ ...showMoreBtnStyle, flex: 1 }}>
      <Chevron />
      {tr('showMoreDot')} <span style={{ color: 'var(--lc-text-400)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
        {tr('list.shownOf', { shown, total })}
      </span>
    </button>
  );

  return (
    <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
      {canExpand && more}
      {canCollapse && less}
    </div>
  );
}

const styles = {
  page: {
    display: 'flex', flexDirection: 'column', minHeight: '100%',
    background: 'linear-gradient(160deg, var(--lc-page-a) 0%, var(--lc-page-b) 100%)',
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif',
  },
  body: {
    flex: 1, padding: '8px 14px 0',
    display: 'flex', flexDirection: 'column', gap: 10,
  },
};

/* ─── Lactate Assignment Sheet ──────────────────────────────────────────────
   Bottom-sheet picker shown when the user taps the tr('list.justMeasured') hero or
   any row in the Lactate log. Step 1 — pick a training (recent sessions with
   laps). Step 2 — pick a lap inside that training. The chosen lap is the
   target the server writes the measurement's value into. */
function LactateAssignmentSheet({ measurement, trainings, user = null, getStravaLaps, busy, onClose, onAssign, onOpenInForm }) {
  const [pickedTraining, setPickedTraining] = useState(null);
  const [pickedLaps, setPickedLaps] = useState([]);
  const [lapsLoading, setLapsLoading] = useState(false);
  const [search, setSearch] = useState('');

  // Trainings with usable laps (results OR cached strava laps), sorted newest
  // first and capped so the list stays short on mobile.
  const candidates = useMemo(() => {
    const arr = Array.isArray(trainings) ? trainings : [];
    return arr
      .filter(t => {
        const hasResults = Array.isArray(t.results) && t.results.length > 0;
        const isStrava = t.type === 'strava' || !!t.stravaId
                         || String(t.id || '').toLowerCase().startsWith('strava-');
        const hasLaps = Array.isArray(t.laps) && t.laps.length > 0;
        return hasResults || hasLaps || isStrava;
      })
      .slice()
      .sort((a, b) => {
        const ad = new Date(a.date || a.timestamp || a.startDate || 0).getTime();
        const bd = new Date(b.date || b.timestamp || b.startDate || 0).getTime();
        return bd - ad;
      })
      .filter(t => {
        if (!search.trim()) return true;
        const hay = `${t.title || ''} ${t.name || ''} ${t.titleManual || ''}`.toLowerCase();
        return hay.includes(search.trim().toLowerCase());
      })
      .slice(0, 30);
  }, [trainings, search]);

  const handlePickTraining = async (t) => {
    setPickedTraining(t);
    const direct = Array.isArray(t.results) && t.results.length > 0
      ? t.results
      : Array.isArray(t.laps) && t.laps.length > 0 ? t.laps : null;
    if (direct) { setPickedLaps(direct); return; }
    // Strava activity without cached laps — fetch lazily.
    const stravaIdRaw = String(t.stravaId || t.id || '').replace(/^strava-/i, '');
    if (!stravaIdRaw) { setPickedLaps([]); return; }
    setLapsLoading(true);
    try {
      const laps = await getStravaLaps(stravaIdRaw);
      setPickedLaps(Array.isArray(laps) ? laps : []);
    } finally {
      setLapsLoading(false);
    }
  };

  const fmtLapMeta = (lap, idx) => {
    const dur = Number(lap.duration ?? lap.durationSeconds
                       ?? lap.moving_time ?? lap.elapsed_time ?? 0);
    const dist = Number(lap.distance ?? lap.distanceMeters ?? lap.totalDistance ?? 0);
    const parts = [];
    if (dur > 0) {
      const m = Math.floor(dur / 60), s = Math.round(dur % 60);
      parts.push(`${m}:${String(s).padStart(2, '0')}`);
    }
    if (dist > 0) parts.push(formatActivityDistance(dist, user) || `${Math.round(dist)} m`);
    const t = String(lap.intervalType || '').toLowerCase();
    if (t && t !== 'work') parts.push(t);
    return parts.join(' · ') || `Lap ${idx + 1}`;
  };

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'auto' }}>
      {/* Scrim */}
      <div
        onClick={onClose}
        style={{
          position: 'absolute', inset: 0,
          background: 'rgba(10,14,26,.45)',
          backdropFilter: 'blur(2px)',
          WebkitBackdropFilter: 'blur(2px)',
          animation: 'ndFadeIn .2s ease both',
        }}
      />
      {/* Sheet */}
      <div style={{
        position: 'absolute', left: 0, right: 0, bottom: 0,
        background: 'linear-gradient(180deg, rgba(var(--lc-glass-rgb),.96), var(--lc-page-a))',
        backdropFilter: 'blur(20px) saturate(160%)',
        WebkitBackdropFilter: 'blur(20px) saturate(160%)',
        borderTopLeftRadius: 22, borderTopRightRadius: 22,
        boxShadow: '0 -10px 32px -8px rgba(10,14,26,.18)',
        maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - 24px)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        display: 'flex', flexDirection: 'column',
        animation: 'ndFadeIn .25s ease both',
      }}>
        {/* Drag handle */}
        <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 0' }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(var(--lc-brand-rgb),.35)' }} />
        </div>

        {/* Header */}
        <div style={{ padding: '8px 16px 6px', display: 'flex', alignItems: 'center', gap: 10 }}>
          {pickedTraining ? (
            <button
              type="button"
              onClick={() => { setPickedTraining(null); setPickedLaps([]); }}
              style={{
                border: 'none', background: 'rgba(var(--lc-brand-rgb),.12)',
                width: 28, height: 28, borderRadius: 14,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--lc-brand-ink)', cursor: 'pointer', flexShrink: 0,
              }}
              aria-label={tr('list.backToPicker')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          ) : null}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 9.5, fontWeight: 800, color: '#7c3aed', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {pickedTraining ? tr('list.pickLap') : tr('list.assignLactate')}
            </div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--lc-ink)', display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span>{Number(measurement?.value || 0).toFixed(1)}</span>
              <span style={{ fontSize: 11, color: '#7c3aed', fontWeight: 700 }}>mmol/L</span>
              {pickedTraining && (
                <span style={{ fontSize: 11, color: 'var(--lc-text-500)', fontWeight: 500, marginLeft: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  → {pickedTraining.title || pickedTraining.name || 'Training'}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: 'none', background: 'rgba(var(--lc-brand-rgb),.12)',
              width: 28, height: 28, borderRadius: 14,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--lc-brand-ink)', cursor: 'pointer', flexShrink: 0,
            }}
            aria-label={tr('close')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 6l12 12M6 18L18 6" />
            </svg>
          </button>
        </div>

        {/* Step 1 — training picker */}
        {!pickedTraining && (
          <>
            <div style={{ padding: '4px 16px 8px' }}>
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={tr('list.searchTrainings')}
                style={{
                  width: '100%', padding: '8px 10px',
                  fontFamily: 'inherit', fontSize: 13,
                  border: '1px solid rgba(var(--lc-brand-rgb),.25)',
                  borderRadius: 10, background: 'var(--lc-surface)', color: 'var(--lc-ink)',
                  outline: 'none',
                }}
              />
            </div>
            <div style={{ overflowY: 'auto', flex: 1, padding: '0 12px 12px', WebkitOverflowScrolling: 'touch' }}>
              {candidates.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--lc-text-400)', fontSize: 12 }}>
                  {tr('list.noTrainingsWithLaps')}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {candidates.map((t) => {
                    const d = new Date(t.date || t.timestamp || t.startDate || 0);
                    const dStr = isNaN(d.getTime()) ? '' : d.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short', year: '2-digit' });
                    const sport = normSport(t.sport);
                    const tint = SPORT_TINT[sport] || SPORT_TINT.other;
                    const title = t.title || t.name || t.titleManual || 'Untitled';
                    return (
                      <div
                        key={t._id || t.id || String(d.getTime())}
                        style={{
                          display: 'flex', alignItems: 'stretch', gap: 6,
                          borderRadius: 12,
                          border: '1px solid rgba(var(--lc-brand-rgb),.14)',
                          background: 'rgba(var(--lc-glass-rgb),.7)',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handlePickTraining(t)}
                          style={{
                            flex: 1, minWidth: 0,
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '10px 8px 10px 12px',
                            border: 'none', background: 'transparent',
                            cursor: 'pointer', textAlign: 'left',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                          title={tr('list.browseLaps')}
                        >
                          <span style={{
                            width: 6, height: 36, borderRadius: 3, background: tint, flexShrink: 0,
                          }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--lc-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {title}
                            </div>
                            <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)' }}>
                              {dStr} · {sport.charAt(0).toUpperCase() + sport.slice(1)}
                            </div>
                          </div>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--lc-text-400)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="9 18 15 12 9 6" />
                          </svg>
                        </button>
                        {onOpenInForm && (
                          <button
                            type="button"
                            onClick={() => onOpenInForm(t)}
                            title={tr('list.openWithChart')}
                            style={{
                              padding: '0 12px',
                              border: 'none',
                              borderLeft: '1px solid rgba(var(--lc-brand-rgb),.14)',
                              background: 'rgba(124,58,237,.06)',
                              color: '#7c3aed',
                              cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              fontSize: 10.5, fontWeight: 700,
                              WebkitTapHighlightColor: 'transparent',
                            }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 20h18" /><path d="M5 16l4-6 4 4 6-9" />
                            </svg>
                            {tr('chart')}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Step 2 — lap picker */}
        {pickedTraining && (
          <div style={{ overflowY: 'auto', flex: 1, padding: '4px 12px 12px', WebkitOverflowScrolling: 'touch' }}>
            {lapsLoading ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--lc-text-400)', fontSize: 12 }}>{tr('loadingLaps')}</div>
            ) : pickedLaps.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--lc-text-400)', fontSize: 12 }}>
                {tr('list.noLaps')}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {pickedLaps.map((lap, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={busy}
                    onClick={() => onAssign({ training: pickedTraining, lapIndex: idx })}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '10px 12px', borderRadius: 12,
                      border: '1px solid rgba(var(--lc-brand-rgb),.14)',
                      background: 'rgba(var(--lc-glass-rgb),.7)',
                      cursor: busy ? 'wait' : 'pointer', textAlign: 'left',
                      opacity: busy ? 0.6 : 1,
                      WebkitTapHighlightColor: 'transparent',
                    }}
                  >
                    <span style={{
                      width: 28, height: 28, borderRadius: 14,
                      background: 'rgba(124,58,237,.12)',
                      color: '#7c3aed', fontWeight: 800, fontSize: 12,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0,
                    }}>
                      {idx + 1}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--lc-ink)' }}>
                        {tr('list.lapN', { n: idx + 1 })}
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {fmtLapMeta(lap, idx)}
                      </div>
                    </div>
                    {Number(lap?.lactate) > 0 && (
                      <span style={{ fontSize: 10, color: '#7c3aed', fontWeight: 700 }}>
                        {tr('list.was', { value: Number(lap.lactate).toFixed(1) })}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
