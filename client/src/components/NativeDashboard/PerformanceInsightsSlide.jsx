/**
 * First slide of the native dashboard carousel — Fitness / Form / Fatigue KPIs.
 * Day navigator: past actuals + future projection from planned workouts.
 */
import React, { useMemo, useState } from 'react';
import { NativeSkeleton } from '../native/shared/Tiles';
import { buildExtendedPmcSeries, localCalendarDateKey, computePmcFromActivities } from '../../utils/formFitnessFromActivities';
import { resolveActivityTss } from '../../utils/computeTss';
import { enrichProfileForTss, mergeProfileZones } from '../../utils/inferThresholdsFromActivities';
import { requestTrainingZonesModal, profileNeedsTrainingZones } from '../../utils/trainingZonesSetup';
import { useAuth } from '../../context/AuthProvider';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

const CARD = {
  background: 'rgba(var(--lc-glass-rgb),.65)',
  backdropFilter: 'blur(22px) saturate(170%)',
  WebkitBackdropFilter: 'blur(22px) saturate(170%)',
  border: '1px solid rgba(var(--lc-glass-rgb),.7)',
  boxShadow: 'var(--lc-card-shadow)',
  borderRadius: 18,
  padding: '12px 14px 14px',
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
};

const dateNavBtn = {
  width: 22,
  height: 22,
  borderRadius: '50%',
  background: 'rgba(var(--lc-brand-rgb),.12)',
  border: 'none',
  color: 'var(--lc-brand-ink)',
  fontFamily: 'inherit',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  flexShrink: 0,
  WebkitTapHighlightColor: 'transparent',
  touchAction: 'manipulation',
};

function readField(d, ...keys) {
  for (const k of keys) {
    const v = d[k] ?? d[k.toLowerCase()] ?? d[k.toUpperCase()];
    if (v !== undefined && v !== null) return Number(v);
  }
  return 0;
}

function DeltaArrow({ value }) {
  if (value == null || value === 0) return null;
  const up = value > 0;
  const color = up ? '#10b981' : 'var(--lc-text-400)';
  return (
    <span style={{ fontSize: 10, fontWeight: 800, color, marginLeft: 2 }} aria-hidden>
      {up ? '▲' : '▼'}
    </span>
  );
}

function MetricTile({ label, value, color, delta, highlight = false, dimmed = false, signed = false }) {
  const display = typeof value === 'number' && signed && value > 0 ? `+${value}` : value;
  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        borderRadius: 12,
        padding: '8px 8px 6px',
        background: 'rgba(var(--lc-glass-rgb),.55)',
        border: highlight ? `1.5px solid ${color}` : '1px solid rgba(var(--lc-brand-rgb),.14)',
        textAlign: 'center',
        opacity: dimmed ? 0.72 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span
          style={{
            fontSize: 22,
            fontWeight: 900,
            color,
            fontVariantNumeric: 'tabular-nums',
            letterSpacing: '-0.02em',
            lineHeight: 1,
          }}
        >
          {display}
        </span>
        <DeltaArrow value={delta} />
      </div>
      <div
        style={{
          marginTop: 6,
          paddingTop: 5,
          borderTop: `2px solid ${color}`,
          fontSize: 11,
          fontWeight: 800,
          color,
          letterSpacing: '0.02em',
        }}
      >
        {label}
      </div>
    </div>
  );
}

function formatDayLabel(selectedDate, dayOffset, isProjected, t) {
  if (dayOffset === 0) return t('common:time.today');
  if (dayOffset === -1) return t('common:time.yesterday');
  if (dayOffset === 1) return t('common:time.tomorrow');
  const base = selectedDate.toLocaleDateString(getLocale('en'), { weekday: 'short', month: 'short', day: 'numeric' });
  return isProjected ? t('insights.plannedDay', { date: base }) : base;
}

export default function PerformanceInsightsSlide({
  activities = [],
  userProfile = null,
  todayMetrics = {},
  sparklineData = [],
  plannedWorkouts = [],
  loading = false,
}) {
  const { user } = useAuth() || {};
  const { t } = useTranslation('nativeDashboard');
  const profile = useMemo(
    () => mergeProfileZones(userProfile, user) || userProfile || user,
    [userProfile, user],
  );

  const derived = useMemo(() => {
    if (!activities?.length || !profile) return null;
    return computePmcFromActivities(activities, profile, { tssUser: user });
  }, [activities, profile, user]);

  const effTodayMetrics = useMemo(() => {
    // Server first. This used to prefer the locally derived numbers whenever
    // activities were loaded, so the same athlete read differently here than
    // on the dashboard — Form differed by 29 points on a real account. The
    // server's calculateFormFitnessData is the agreed truth; the local
    // derivation is only a fallback for when it hasn't answered.
    if (todayMetrics?.fitness != null || todayMetrics?.form != null || todayMetrics?.fatigue != null) {
      return todayMetrics;
    }
    return derived?.todayMetrics || todayMetrics;
  }, [todayMetrics, derived]);

  const effSparkline = useMemo(() => {
    if (derived?.series?.length && activities?.length) return derived.series;
    return sparklineData?.length ? sparklineData : (derived?.series || []);
  }, [sparklineData, derived, activities]);

  const [dayOffset, setDayOffset] = useState(0);

  const extendedSeries = useMemo(
    () => buildExtendedPmcSeries(effSparkline, plannedWorkouts),
    [effSparkline, plannedWorkouts],
  );

  const sparkByDate = useMemo(() => {
    const map = {};
    (extendedSeries || []).forEach((d) => {
      const key = d?.date ? String(d.date).slice(0, 10) : null;
      if (key) map[key] = d;
    });
    return map;
  }, [extendedSeries]);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const todayKey = localCalendarDateKey(today);
  const oldestKey = effSparkline.length > 0 ? String(effSparkline[0].date || '').slice(0, 10) : null;
  const lastExtendedKey = extendedSeries.length > 0
    ? String(extendedSeries[extendedSeries.length - 1].date || '').slice(0, 10)
    : todayKey;

  const maxDayOffset = useMemo(() => {
    const end = new Date(`${lastExtendedKey}T12:00:00`);
    return Math.max(0, Math.round((end - today) / 86400000));
  }, [lastExtendedKey, today]);

  const selectedDate = useMemo(() => {
    const d = new Date(today);
    d.setDate(today.getDate() + dayOffset);
    return d;
  }, [today, dayOffset]);

  const selectedKey = localCalendarDateKey(selectedDate);
  const selectedPt = sparkByDate[selectedKey];
  const isToday = dayOffset === 0;
  const isProjected = Boolean(selectedPt?.projected);
  const canGoBack = !!oldestKey && selectedKey > oldestKey;
  const canGoForward = dayOffset < maxDayOffset;

  const lastPt = effSparkline.length > 0 ? effSparkline[effSparkline.length - 1] : null;

  const canResolveAnyTss = useMemo(() => {
    if (!activities?.length || !profile) return false;
    const enriched = enrichProfileForTss(profile, activities);
    return activities.some((a) => resolveActivityTss(a, enriched, { user }) > 0);
  }, [activities, profile, user]);

  const { fitness, fatigue, form, fitnessDelta, fatigueDelta, formDelta, noData } = useMemo(() => {
    const fit = Math.round(
      isToday
        ? (effTodayMetrics.fitness ?? (lastPt ? readField(lastPt, 'Fitness', 'fitness', 'ctl') : 0))
        : (selectedPt ? readField(selectedPt, 'Fitness', 'fitness', 'ctl') : 0),
    );
    const fat = Math.round(
      isToday
        ? (effTodayMetrics.fatigue ?? (lastPt ? readField(lastPt, 'Fatigue', 'fatigue', 'atl') : 0))
        : (selectedPt ? readField(selectedPt, 'Fatigue', 'fatigue', 'atl') : 0),
    );
    const frm = Math.round(
      isToday
        ? (effTodayMetrics.form != null
          ? effTodayMetrics.form
          : lastPt
            ? readField(lastPt, 'Form', 'form', 'tsb')
            : 0)
        : (selectedPt ? readField(selectedPt, 'Form', 'form', 'tsb') : 0),
    );

    const prev = new Date(selectedDate);
    prev.setDate(selectedDate.getDate() - 1);
    const prevKey = localCalendarDateKey(prev);
    const prevPt = sparkByDate[prevKey];

    const computeDelta = (curr, todayKey, prevKeys) => {
      if (isToday && effTodayMetrics[todayKey] != null) return effTodayMetrics[todayKey];
      if (!prevPt) return null;
      const prevVal = readField(prevPt, ...prevKeys);
      return Math.round(curr - prevVal);
    };

    const metricsUnset = !canResolveAnyTss
      && (activities?.length > 0)
      && !effSparkline.length
      && effTodayMetrics.fitness == null
      && effTodayMetrics.fatigue == null
      && effTodayMetrics.form == null;

    return {
      fitness: fit,
      fatigue: fat,
      form: frm,
      fitnessDelta: computeDelta(fit, 'fitnessChange', ['Fitness', 'fitness', 'ctl']),
      fatigueDelta: computeDelta(fat, 'fatigueChange', ['Fatigue', 'fatigue', 'atl']),
      formDelta: computeDelta(frm, 'formChange', ['Form', 'form', 'tsb']),
      noData: metricsUnset,
    };
  }, [isToday, effTodayMetrics, lastPt, selectedPt, selectedDate, sparkByDate, effSparkline.length, canResolveAnyTss, activities?.length]);

  const shiftDay = (delta) => {
    setDayOffset((o) => {
      const next = o + delta;
      if (next > maxDayOffset) return maxDayOffset;
      if (oldestKey) {
        const d = new Date(today);
        d.setDate(today.getDate() + next);
        if (localCalendarDateKey(d) < oldestKey) {
          const oldest = new Date(`${oldestKey}T12:00:00`);
          return Math.round((oldest - today) / 86400000);
        }
      }
      return next;
    });
  };

  // Wait for the server's numbers rather than showing the local derivation as
  // if it were final.
  //
  // This used to paint as soon as activities had loaded, on the reasoning that
  // a local figure beats a skeleton. But the local derivation and the server's
  // calculateFormFitnessData do not agree — they read 157/+11/128 against
  // 145/+9/119 on a real account — so the card showed one set of numbers and
  // then silently swapped them for another, and the only way to get the right
  // ones was to pull-to-refresh. A number an athlete has to distrust is worth
  // less than a skeleton that resolves in a moment.
  //
  // Only the first load waits: once server metrics are in hand a background
  // refresh keeps showing them, and if the server genuinely has nothing the
  // local derivation still renders below as the fallback it was meant to be.
  const awaitingServerMetrics = loading
    && todayMetrics?.fitness == null
    && todayMetrics?.form == null
    && todayMetrics?.fatigue == null;

  if (awaitingServerMetrics || (loading && !activities?.length)) {
    return (
      <div style={CARD}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <NativeSkeleton width={22} height={22} radius={6} />
          <NativeSkeleton width={140} height={14} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <NativeSkeleton height={72} radius={12} style={{ flex: 1 }} />
          <NativeSkeleton height={72} radius={12} style={{ flex: 1 }} />
          <NativeSkeleton height={72} radius={12} style={{ flex: 1 }} />
        </div>
      </div>
    );
  }

  return (
    <div style={CARD}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="3" y="12" width="4" height="9" rx="1" fill="#599FD0" />
            <rect x="10" y="7" width="4" height="14" rx="1" fill="var(--lc-brand-ink)" />
            <rect x="17" y="3" width="4" height="18" rx="1" fill="#599FD0" opacity="0.55" />
          </svg>
          <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--lc-ink)', letterSpacing: '-0.02em' }}>
            {t('insights.title')}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => canGoBack && shiftDay(-1)}
            disabled={!canGoBack}
            aria-label={t('insights.prevDay')}
            style={{ ...dateNavBtn, opacity: canGoBack ? 1 : 0.35, cursor: canGoBack ? 'pointer' : 'not-allowed' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: isProjected ? '#7c6cf0' : 'var(--lc-text-500)',
              whiteSpace: 'nowrap',
              maxWidth: 118,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {formatDayLabel(selectedDate, dayOffset, isProjected, t)}
          </span>
          <button
            type="button"
            onClick={() => canGoForward && shiftDay(1)}
            disabled={!canGoForward}
            aria-label={t('insights.nextDay')}
            style={{ ...dateNavBtn, opacity: canGoForward ? 1 : 0.35, cursor: canGoForward ? 'pointer' : 'not-allowed' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
          {!isToday && (
            <button
              type="button"
              onClick={() => setDayOffset(0)}
              style={{
                fontSize: 9,
                fontWeight: 800,
                padding: '2px 6px',
                borderRadius: 9999,
                background: 'rgba(var(--lc-brand-rgb),.12)',
                color: 'var(--lc-brand-ink)',
                border: 'none',
                cursor: 'pointer',
                fontFamily: 'inherit',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                WebkitTapHighlightColor: 'transparent',
                touchAction: 'manipulation',
              }}
            >
              {t('common:time.today')}
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <MetricTile label={t('common:metrics.fitness')} value={fitness} color="#3b82f6" delta={fitnessDelta} dimmed={isProjected} />
        <MetricTile label={t('common:metrics.form')} signed value={form} color="#f97316" delta={formDelta} highlight dimmed={isProjected} />
        <MetricTile label={t('common:metrics.fatigue')} value={fatigue} color="#ec4899" delta={fatigueDelta} dimmed={isProjected} />
      </div>

      {isProjected && selectedPt?.PlannedTSS > 0 && (
        <p style={{ margin: '8px 0 0', fontSize: 10, lineHeight: 1.4, color: '#7c6cf0', textAlign: 'center', fontWeight: 600 }}>
          {t('insights.basedOnPlanned', { tss: Math.round(selectedPt.PlannedTSS) })}
        </p>
      )}

      {noData && profileNeedsTrainingZones(profile) && (
        <div style={{ margin: '10px 0 0', textAlign: 'center' }}>
          <p style={{ margin: 0, fontSize: 11, lineHeight: 1.4, color: 'var(--lc-text-500)' }}>
            {t('insights.needZones')}
          </p>
          <button
            type="button"
            onClick={() => requestTrainingZonesModal({ force: true, source: 'performance-insights' })}
            style={{
              marginTop: 8,
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--lc-brand-ink)',
              background: 'rgba(var(--lc-brand-rgb),.12)',
              border: 'none',
              borderRadius: 999,
              padding: '6px 14px',
            }}
          >
            {t('insights.setUpZones')}
          </button>
        </div>
      )}
    </div>
  );
}
