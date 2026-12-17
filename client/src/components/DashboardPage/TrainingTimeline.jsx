/**
 * TrainingTimeline — the shape of a block, three ways.
 *
 * Drawn with plain SVG rather than a chart library: the three views need very
 * different marks (bars, stacked bars, diverging bars) sharing one axis and one
 * hover state, and wiring that through a generic chart API costs more than
 * drawing it.
 *
 * The plan overlay is off by default on purpose. Most athletes are looking at
 * what they did; comparing it to what was planned is a separate question, and
 * showing both at once makes the common case harder to read.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import { motion } from 'framer-motion';
import {
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline';
import { getTimelineZones } from '../../services/api';
import {
  SPORT_FILTERS,
  TIMELINE_VIEWS,
  ZONE_META,
  buildTrainingTimeline,
  formatHours,
} from '../../utils/trainingTimeline';
import { localCalendarDateKey } from '../../utils/calendarDateKeys';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import { getLocale } from '../../i18n/format';

const WINDOWS = [
  { id: 14, labelKey: 'timeline.windows.w2' },
  { id: 42, labelKey: 'timeline.windows.w6' },
  { id: 90, labelKey: 'timeline.windows.m3' },
];

// The timeline builder formats its day labels in English; redo them from the
// date key in the current language.
function pointDate(p, options, fallback) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(p?.date || '')) ? new Date(`${p.date}T12:00:00`) : null;
  if (!d || Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString(getLocale('en-GB'), options);
}
const pointLabel = (p) => pointDate(p, { day: 'numeric', month: 'short' }, p?.label);
const pointWeekday = (p) => pointDate(p, { weekday: 'short' }, p?.weekday);

const PREFS_KEY = 'lachart:timelinePrefs';

function readPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw);
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

function writePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

// ── Chart ──────────────────────────────────────────────────────────

const CHART_H = 150;
const PAD_TOP = 8;

function FlowChart({ timeline, showPlan, onHover, hovered }) {
  const { points, maxDailyTss, maxRolling } = timeline;
  const n = points.length;
  const slot = 100 / n;
  const barW = Math.max(0.8, slot * 0.62);

  // The rolling line uses its own scale — a 7-day total dwarfs a single day,
  // and forcing them onto one axis flattens the daily bars into nothing.
  const rollingY = (v) => PAD_TOP + (1 - v / maxRolling) * (CHART_H - PAD_TOP);
  const linePoints = points
    .map((p, idx) => (p.rolling7Complete ? `${idx * slot + slot / 2},${rollingY(p.rolling7)}` : null))
    .filter(Boolean)
    .join(' ');

  return (
    <svg viewBox={`0 0 100 ${CHART_H}`} preserveAspectRatio="none" className="w-full" style={{ height: CHART_H }}>
      {points.map((p, i) => {
        const x = i * slot + (slot - barW) / 2;
        const h = (p.actual / maxDailyTss) * (CHART_H - PAD_TOP);
        const planH = (p.planned / maxDailyTss) * (CHART_H - PAD_TOP);
        return (
          <g key={p.date} onMouseEnter={() => onHover(i)} onMouseLeave={() => onHover(null)}>
            {/* Full-height hit area — a 3px bar is impossible to hover */}
            <rect x={i * slot} y={0} width={slot} height={CHART_H} fill="transparent" />
            {p.isWeekStart ? (
              <line x1={i * slot} y1={0} x2={i * slot} y2={CHART_H} stroke="var(--lc-line-200)" strokeWidth="0.15" />
            ) : null}
            {showPlan && p.planned > 0 ? (
              <rect
                x={x - barW * 0.18}
                y={CHART_H - planH}
                width={barW * 1.36}
                height={planH}
                fill="var(--lc-line-slate)"
                opacity={hovered === i ? 0.9 : 0.55}
                rx="0.4"
              />
            ) : null}
            <rect
              x={x}
              y={CHART_H - h}
              width={barW}
              height={h}
              fill={p.isToday ? '#4F46E5' : '#818CF8'}
              opacity={hovered === null || hovered === i ? 1 : 0.45}
              rx="0.4"
            />
          </g>
        );
      })}
      {linePoints ? (
        <polyline
          points={linePoints}
          fill="none"
          stroke="#F97316"
          strokeWidth="0.6"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}

function BalanceChart({ timeline, onHover, hovered }) {
  const { points } = timeline;
  const n = points.length;
  const slot = 100 / n;
  const barW = Math.max(0.8, slot * 0.62);
  const maxSec = Math.max(600, ...points.map((p) => p.zoneTotalSec + p.unmeasuredSec));

  return (
    <svg viewBox={`0 0 100 ${CHART_H}`} preserveAspectRatio="none" className="w-full" style={{ height: CHART_H }}>
      {points.map((p, i) => {
        const x = i * slot + (slot - barW) / 2;
        let y = CHART_H;
        const segments = [];

        // Unmeasured sits at the bottom in grey, so a day with no HR strap
        // never masquerades as a day spent entirely in Z1.
        if (p.unmeasuredSec > 0) {
          const h = (p.unmeasuredSec / maxSec) * (CHART_H - PAD_TOP);
          y -= h;
          segments.push({ key: 'unmeasured', y, h, color: 'var(--lc-line-200)' });
        }
        for (const z of ZONE_META) {
          const secs = p.zones?.[z.key] || 0;
          if (secs <= 0) continue;
          const h = (secs / maxSec) * (CHART_H - PAD_TOP);
          y -= h;
          segments.push({ key: z.key, y, h, color: z.color });
        }

        return (
          <g key={p.date} onMouseEnter={() => onHover(i)} onMouseLeave={() => onHover(null)}>
            <rect x={i * slot} y={0} width={slot} height={CHART_H} fill="transparent" />
            {p.isWeekStart ? (
              <line x1={i * slot} y1={0} x2={i * slot} y2={CHART_H} stroke="var(--lc-line-200)" strokeWidth="0.15" />
            ) : null}
            {segments.map((s) => (
              <rect
                key={s.key}
                x={x}
                y={s.y}
                width={barW}
                height={s.h}
                fill={s.color}
                opacity={hovered === null || hovered === i ? 1 : 0.45}
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function PlanChart({ timeline, onHover, hovered }) {
  const { points } = timeline;
  const n = points.length;
  const slot = 100 / n;
  const barW = Math.max(0.8, slot * 0.62);
  const maxDelta = Math.max(20, ...points.map((p) => Math.abs(p.delta)));
  const mid = CHART_H / 2;

  return (
    <svg viewBox={`0 0 100 ${CHART_H}`} preserveAspectRatio="none" className="w-full" style={{ height: CHART_H }}>
      <line x1="0" y1={mid} x2="100" y2={mid} stroke="var(--lc-line-slate)" strokeWidth="0.2" />
      {points.map((p, i) => {
        const x = i * slot + (slot - barW) / 2;
        const h = (Math.abs(p.delta) / maxDelta) * (mid - PAD_TOP);
        const over = p.delta > 0;
        return (
          <g key={p.date} onMouseEnter={() => onHover(i)} onMouseLeave={() => onHover(null)}>
            <rect x={i * slot} y={0} width={slot} height={CHART_H} fill="transparent" />
            {p.delta !== 0 ? (
              <rect
                x={x}
                y={over ? mid - h : mid}
                width={barW}
                height={h}
                fill={over ? '#F97316' : '#60A5FA'}
                opacity={hovered === null || hovered === i ? 1 : 0.45}
                rx="0.4"
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

// ── Card ───────────────────────────────────────────────────────────

function Legend({ view }) {
  const { t } = useTranslation('dashboardCharts');
  if (view === 'balance') {
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
        {ZONE_META.map((z) => (
          <span key={z.key} className="inline-flex items-center gap-1 text-[10px] text-gray-500">
            <span className="w-2 h-2 rounded-sm" style={{ background: z.color }} />
            {z.label} {t(`zoneNames.${z.key}`, { defaultValue: z.name })}
          </span>
        ))}
        <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
          <span className="w-2 h-2 rounded-sm bg-gray-200" /> {t('timeline.noHrData')}
        </span>
      </div>
    );
  }
  if (view === 'plan') {
    return (
      <div className="flex gap-3 mt-2">
        <span className="inline-flex items-center gap-1 text-[10px] text-gray-500">
          <span className="w-2 h-2 rounded-sm bg-orange-500" /> {t('timeline.didMore')}
        </span>
        <span className="inline-flex items-center gap-1 text-[10px] text-gray-500">
          <span className="w-2 h-2 rounded-sm bg-blue-400" /> {t('timeline.didLess')}
        </span>
      </div>
    );
  }
  return (
    <div className="flex gap-3 mt-2">
      <span className="inline-flex items-center gap-1 text-[10px] text-gray-500">
        <span className="w-2 h-2 rounded-sm bg-indigo-400" /> {t('timeline.dailyTss')}
      </span>
      <span className="inline-flex items-center gap-1 text-[10px] text-gray-500">
        <span className="w-3 h-[2px] bg-orange-500" /> {t('timeline.rolling7')}
      </span>
    </div>
  );
}

function HoverDetail({ point }) {
  const { t } = useTranslation('dashboardCharts');
  if (!point) return null;
  return (
    <div className="mt-2 rounded-lg bg-gray-50 px-2.5 py-2 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="font-bold text-gray-900">
          {pointWeekday(point)} {pointLabel(point)}
          {point.isToday ? <span className="ml-1 text-indigo-600">· {t('timeline.todayAxis')}</span> : null}
        </span>
        <span className="text-gray-500">
          {point.actual} TSS
          {point.planned > 0 ? <span className="text-gray-400"> / {t('timeline.plannedValue', { value: point.planned })}</span> : null}
        </span>
      </div>
      {point.sessions.length ? (
        <div className="text-gray-600 mt-0.5 truncate">
          {point.sessions.map((s) => s.title).join(' · ')}
        </div>
      ) : (
        <div className="text-gray-400 mt-0.5">{t('timeline.noSession')}</div>
      )}
      {point.zones ? (
        <div className="flex flex-wrap gap-x-2 mt-1">
          {ZONE_META.filter((z) => (point.zones[z.key] || 0) > 0).map((z) => (
            <span key={z.key} style={{ color: z.color }} className="font-semibold">
              {z.label} {formatHours(point.zones[z.key])}
            </span>
          ))}
        </div>
      ) : null}
      {point.rolling7Complete ? (
        <div className="text-gray-400 mt-0.5">{t('timeline.carrying7', { tss: point.rolling7 })}</div>
      ) : null}
    </div>
  );
}

function Summary({ timeline, view, zoneReason = null, backfill = null }) {
  const { t } = useTranslation('dashboardCharts');
  if (view === 'balance') {
    if (!timeline.split) {
      // Two different problems, two different fixes — telling someone to set
      // zones they already have is how a message stops being read.
      // The server says which of these it is; earlier versions guessed and got
      // it wrong twice.
      const MESSAGES = {
        'no-zones': t('timeline.noZones'),
        'no-sessions': t('timeline.noSessions'),
      };
      return (
        <p className="text-[11px] text-gray-500 mt-2">
          {MESSAGES[zoneReason]
            || (timeline.coverage.unmeasuredSec > 0
              ? t('timeline.noHrRecorded')
              : t('timeline.noSessions'))}
        </p>
      );
    }
    return (
      <div className="mt-2">
        <div className="flex items-baseline gap-3 text-xs">
          <span><span className="font-bold text-emerald-600">{timeline.split.easyPct}%</span> <span className="text-gray-500">{t('timeline.easy')}</span></span>
          <span><span className="font-bold text-amber-600">{timeline.split.greyPct}%</span> <span className="text-gray-500">{t('timeline.grey')}</span></span>
          <span><span className="font-bold text-rose-600">{timeline.split.hardPct}%</span> <span className="text-gray-500">{t('timeline.hard')}</span></span>
        </div>
        {/* An average never reaches Z4, so an estimated week always reports no
            hard work. Saying 0% without that caveat is worse than saying
            nothing — an athlete could read it as a training problem. */}
        {timeline.split.hardPct === 0 && timeline.coverage.estimatedPct > 50 ? (
          <p className="text-[10px] text-amber-700 mt-1">
            {t('timeline.zeroHardNote')}
          </p>
        ) : null}
        {timeline.coverage.estimatedPct > 0 ? (
          <p className="text-[10px] text-gray-400 mt-1">
            {t('timeline.estimatedNote', { pct: timeline.coverage.estimatedPct })}
            {' '}
            {backfill?.remaining > 0
              ? t('timeline.backfillRemaining', { remaining: backfill.remaining })
              : backfill?.fetched > 0
                ? t('timeline.backfillFetched', { fetched: backfill.fetched })
                : t('timeline.backfillWaiting')}
          </p>
        ) : timeline.coverage.pct < 90 ? (
          <p className="text-[10px] text-gray-400 mt-1">
            {t('timeline.basedOn', { pct: timeline.coverage.pct })}
          </p>
        ) : null}
      </div>
    );
  }

  if (view === 'plan') {
    if (!timeline.compliance) {
      return <p className="text-[11px] text-gray-500 mt-2">{t('timeline.nothingPlanned')}</p>;
    }
    const c = timeline.compliance;
    return (
      <div className="mt-2 text-xs text-gray-600">
        <Trans
          i18nKey="dashboardCharts:timeline.compliance"
          values={{ pct: c.pct, actual: c.actualTss, planned: c.plannedTss }}
          components={{ b: <span className="font-bold text-gray-900" />, muted: <span className="text-gray-400" /> }}
        />
        {c.missedDays > 0 ? <span className="text-blue-600"> · {t('timeline.missed', { days: c.missedDays })}</span> : null}
        {c.extraDays > 0 ? <span className="text-orange-600"> · {t('timeline.unplanned', { days: c.extraDays })}</span> : null}
      </div>
    );
  }

  return (
    <div className="mt-2 text-xs text-gray-600">
      <Trans
        i18nKey="dashboardCharts:timeline.carryingLast7"
        values={{ tss: timeline.rolling7 }}
        components={{ b: <span className="font-bold text-gray-900" /> }}
      />
      {timeline.rolling7Change !== null ? (
        <span className={timeline.rolling7Change >= 0 ? 'text-orange-600' : 'text-blue-600'}>
          {' '}{t('timeline.vsWeekAgo', { change: `${timeline.rolling7Change >= 0 ? '+' : ''}${timeline.rolling7Change}` })}
        </span>
      ) : null}
    </div>
  );
}

export default function TrainingTimeline({
  athleteId = null,
  activities = [],
  plannedWorkouts = [],
  userProfile = null,
  user = null,
  loading = false,
}) {
  const { t } = useTranslation('dashboardCharts');
  const saved = useMemo(readPrefs, []);
  const [view, setView] = useState(saved.view || 'flow');
  const [sportFilter, setSportFilter] = useState(saved.sportFilter || 'all');
  const [days, setDays] = useState(saved.days || 42);
  // Opt-in, off by default — see the file header.
  const [showPlan, setShowPlan] = useState(saved.showPlan === true);
  const [fullscreen, setFullscreen] = useState(false);
  const [hovered, setHovered] = useState(null);
  const [zoneDays, setZoneDays] = useState([]);
  const [zonesLoading, setZonesLoading] = useState(false);
  /** Why the zone view is empty, straight from the server rather than guessed. */
  const [zoneReason, setZoneReason] = useState(null);
  /** How many traces are still missing — the chart sharpens as they arrive. */
  const [backfill, setBackfill] = useState(null);
  /** Balance can read heart rate or power/pace — different zones, same chart. */
  const [zoneMetric, setZoneMetric] = useState(saved.zoneMetric || 'hr');

  useEffect(() => {
    writePrefs({ view, sportFilter, days, showPlan, zoneMetric });
  }, [view, sportFilter, days, showPlan, zoneMetric]);

  // Zone data is the only part that needs the server, so it is fetched only
  // when the Balance view actually asks for it.
  useEffect(() => {
    if (view !== 'balance' || !athleteId) return undefined;
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    let cancelled = false;
    setZonesLoading(true);
    getTimelineZones(athleteId, localCalendarDateKey(start), localCalendarDateKey(end), sportFilter, zoneMetric)
      .then((data) => {
        if (cancelled) return;
        setZoneDays(data?.days || []);
        setZoneReason(data?.reason || null);
        setBackfill(data?.backfill || null);
      })
      .catch(() => { if (!cancelled) { setZoneDays([]); setZoneReason(null); } })
      .finally(() => { if (!cancelled) setZonesLoading(false); });
    return () => { cancelled = true; };
  }, [view, athleteId, days, sportFilter, zoneMetric]);

  const timeline = useMemo(
    () => buildTrainingTimeline({
      activities, plannedWorkouts, zoneDays, userProfile, user, days, sportFilter,
    }),
    [activities, plannedWorkouts, zoneDays, userProfile, user, days, sportFilter],
  );

  const onHover = useCallback((i) => setHovered(i), []);
  const hoveredPoint = hovered !== null ? timeline.points[hovered] : null;

  const body = (
    <div className={fullscreen ? 'p-4 sm:p-6' : ''}>
      {/* View tabs + fullscreen */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="inline-flex p-0.5 rounded-lg bg-gray-100">
          {TIMELINE_VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              title={t(`timeline.viewHint.${v.id}`, { defaultValue: v.hint })}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                view === v.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {t(`timeline.viewLabel.${v.id}`, { defaultValue: v.label })}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setFullscreen((f) => !f)}
          className="p-1.5 hover:bg-gray-100 rounded-lg"
          aria-label={fullscreen ? t('timeline.exitFullScreen') : t('timeline.fullScreen')}
        >
          {fullscreen
            ? <ArrowsPointingInIcon className="w-4 h-4 text-gray-400" />
            : <ArrowsPointingOutIcon className="w-4 h-4 text-gray-400" />}
        </button>
      </div>

      {/* Settings row — its own set in full screen, same controls either way */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
        <div className="inline-flex gap-1">
          {SPORT_FILTERS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSportFilter(s.id)}
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                sportFilter === s.id
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
              }`}
            >
              {s.id === 'all' ? t('filters.all') : t(`sportShort.${s.id}`, { defaultValue: s.label })}
            </button>
          ))}
        </div>
        <div className="inline-flex gap-1">
          {WINDOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setDays(w.id)}
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                days === w.id
                  ? 'border-gray-800 bg-gray-800 text-white'
                  : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
              }`}
            >
              {t(w.labelKey)}
            </button>
          ))}
        </div>
        {view === 'balance' ? (
          <div className="inline-flex p-0.5 rounded-lg bg-gray-100">
            {[{ id: 'hr', label: t('common:metrics.hr') }, { id: 'power', label: t('timeline.powerPace') }].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setZoneMetric(m.id)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                  zoneMetric === m.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        ) : null}
        {view === 'flow' ? (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showPlan}
              onChange={(e) => setShowPlan(e.target.checked)}
              className="rounded border-gray-300 text-primary focus:ring-primary w-3.5 h-3.5"
            />
            {t('timeline.overlayPlan')}
          </label>
        ) : null}
      </div>

      {/* Chart */}
      <div className="relative">
        {loading || (view === 'balance' && zonesLoading) ? (
          <div className="animate-pulse bg-gray-100 rounded-lg" style={{ height: CHART_H }} />
        ) : view === 'flow' ? (
          <FlowChart timeline={timeline} showPlan={showPlan} onHover={onHover} hovered={hovered} />
        ) : view === 'balance' ? (
          <BalanceChart timeline={timeline} onHover={onHover} hovered={hovered} />
        ) : (
          <PlanChart timeline={timeline} onHover={onHover} hovered={hovered} />
        )}
      </div>

      {/* Axis — a label on each week start, positioned over its own bar rather
          than only marking the ends, which said nothing about the middle. */}
      <div className="relative h-3 mt-1">
        {timeline.points.map((p, i) => {
          const last = timeline.points.length - 1;
          const isLast = i === last;
          if (!p.isWeekStart && !isLast) return null;
          // A week starting within a few days of the end collides with the
          // pinned 'today' label — which is how "10.today" ended up on screen.
          if (p.isWeekStart && !isLast && last - i < 4) return null;
          // Weeks sit at their bar; the final label is pinned to the right edge
          // so it cannot run off the end of the card.
          const pct = (i / Math.max(1, last)) * 100;
          return (
            <span
              key={p.date}
              className={`absolute text-[9px] whitespace-nowrap ${p.isToday || isLast ? 'text-gray-600 font-semibold' : 'text-gray-400'}`}
              style={isLast
                ? { right: 0 }
                : { left: `${pct}%`, transform: 'translateX(-50%)' }}
            >
              {isLast ? t('timeline.todayAxis') : pointLabel(p)}
            </span>
          );
        })}
      </div>

      <Legend view={view} />
      <Summary timeline={timeline} view={view} zoneReason={zoneReason} backfill={backfill} />
      <HoverDetail point={hoveredPoint} />
    </div>
  );

  if (fullscreen) {
    return ReactDOM.createPortal(
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="fixed inset-0 z-[60] bg-white overflow-y-auto"
      >
        <div className="max-w-4xl mx-auto">
          <div className="flex items-center justify-between px-4 sm:px-6 pt-4">
            <h3 className="text-lg font-bold text-gray-900">{t('timeline.title')}</h3>
          </div>
          {body}
        </div>
      </motion.div>,
      document.body,
    );
  }

  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h3 className="text-base font-bold text-gray-900 whitespace-nowrap">{t('timeline.title')}</h3>
        {/* Hidden on phones: at that width it wraps the title onto two lines and
            squeezes itself onto two more, for a sentence the view tabs and the
            summary line underneath already convey. */}
        <span className="hidden sm:flex text-[10px] text-gray-400 items-center gap-1 text-right">
          <InformationCircleIcon className="w-3.5 h-3.5 shrink-0" />
          {t(`timeline.viewHint.${view}`, { defaultValue: TIMELINE_VIEWS.find((v) => v.id === view)?.hint })}
        </span>
      </div>
      {body}
    </div>
  );
}
