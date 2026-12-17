import React, { useState, useMemo } from 'react';
import { Share2 } from 'lucide-react';
import FormFitnessHelpSheet from '../shared/FormFitnessHelpSheet';
import { mergeProfileZones } from '../../utils/inferThresholdsFromActivities';
import { activityCalendarDateKey, activityOnLocalDay, computePmcFromActivities } from '../../utils/formFitnessFromActivities';
import { plannedDistanceMetres } from '../../utils/plannedWorkoutDistance';
import { useAuth } from '../../context/AuthProvider';
import { formatDistance, resolveDistanceUnitSystem } from '../../utils/unitsConverter';
import { resolveWeekEndValues } from '../../utils/weekFormFitness';
import { TSS_DISPLAY_MODE_EVENT } from '../../utils/uiPrefs';
import { completedSecs, completedTss } from '../../utils/completedSessionStats';
import { useTranslation } from '../../i18n';
import { getLocale, weekdayNames } from '../../i18n/format';

// Loaded only when someone actually shares — the story renderer pulls in a
// canvas pipeline that has no business in the dashboard's first paint.
const ActivityShareSheet = React.lazy(() => import('../sharing/ActivityShareSheet'));

// ─── date helpers ─────────────────────────────────────────────────────────────

function getWeekBounds(refDate) {
  const dow = (refDate.getDay() + 6) % 7;
  const monday = new Date(refDate);
  monday.setDate(refDate.getDate() - dow);
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);
  return { monday, sunday };
}

function getWeekDays(refDate) {
  const { monday } = getWeekBounds(refDate);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

function isSameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
         a.getMonth()    === b.getMonth()    &&
         a.getDate()     === b.getDate();
}

function inWeek(date, monday, sunday) {
  return date >= monday && date <= sunday;
}

// ─── value extractors ─────────────────────────────────────────────────────────

// One definition of how long a session took — utils/completedSessionStats.
// The copy that lived here had no guard, so a hand-entered duration like
// "4:10:12" became NaN and printed the whole week as 0m.
function actSecs(a) {
  return completedSecs(a);
}

function actDist(a) {
  if (!a) return 0;
  return Number(a.distance || a.totalDistance || 0);
}

// One definition of how hard a session was — utils/completedSessionStats.
// This card used to hold two: the headline totalled computed TSS while the
// chart under it read whatever was stored on the activity, so the bars and the
// number above them described different weeks.
function tssOrCompute(a, profile, tssUser) {
  return completedTss(a, profile, tssUser || profile);
}

// Planned workout accessors
function pwSecs(p) {
  // planStepTotalSecs equivalent: sum steps durations or use plannedDuration
  if (Array.isArray(p.steps) && p.steps.length > 0) {
    const sum = p.steps.reduce((s, st) => {
      const d = st.durationSeconds || st.duration || 0;
      return s + Number(d);
    }, 0);
    if (sum > 0) return sum;
  }
  return Number(p.plannedDuration || 0);
}

function pwDist(p) {
  return plannedDistanceMetres(p);
}

function pwTss(p) {
  return Number(p.targetTss || 0);
}

// ─── formatters ───────────────────────────────────────────────────────────────

function fmtDuration(secs) {
  if (!secs) return '0m';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function fmtDist(m, user) {
  if (!m) return '0';
  const unitSystem = resolveDistanceUnitSystem(user);
  return formatDistance(m, unitSystem).formatted;
}

// ─── component ────────────────────────────────────────────────────────────────

const DOW_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const METRICS = ['TSS', 'Time', 'Distance'];

// Square chevron button used by the week navigator at the top of the card.
const navBtnStyle = {
  width: 28, height: 28, borderRadius: 8,
  background: 'rgba(var(--lc-brand-rgb),.12)', border: 'none',
  color: 'var(--lc-brand-ink)', cursor: 'pointer', fontFamily: 'inherit',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  padding: 0, flexShrink: 0,
  WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
};

export default function WeeklySummaryCard({ activities = [], plannedWorkouts = [], sparklineData = [], userProfile = null, todayMetrics = null, tests = [] }) {
  const { user } = useAuth() || {};
  const { t: tr } = useTranslation('nativeDashboard');
  const dowShort = weekdayNames('narrow', 'en');
  const profile = useMemo(
    () => mergeProfileZones(userProfile, user) || userProfile || user,
    [userProfile, user],
  );
  const [metric, setMetric] = useState('TSS');
  const [shareOpen, setShareOpen] = useState(false);
  const [metricsTick, setMetricsTick] = useState(0);
  React.useEffect(() => {
    const bump = () => setMetricsTick((t) => t + 1);
    window.addEventListener(TSS_DISPLAY_MODE_EVENT, bump);
    window.addEventListener('activityMetricsUpdated', bump);
    return () => {
      window.removeEventListener(TSS_DISPLAY_MODE_EVENT, bump);
      window.removeEventListener('activityMetricsUpdated', bump);
    };
  }, []);
  const [ffHelpOpen, setFfHelpOpen] = useState(false);
  // Week offset: 0 = current, +1 = next, -1 = previous, etc. Lets the user
  // peek at next-week planned totals without leaving the dashboard.
  const [weekOffset, setWeekOffset] = useState(0);
  // Horizontal swipe → change week. Threshold 45px and vertical lock so
  // it doesn't fight with vertical page scroll.
  const swipeRef = React.useRef({ x: 0, y: 0, active: false });
  const onTouchStart = (e) => {
    const t = e.touches?.[0]; if (!t) return;
    swipeRef.current = { x: t.clientX, y: t.clientY, active: true };
  };
  const onTouchEnd = (e) => {
    const s = swipeRef.current; if (!s.active) return;
    const t = e.changedTouches?.[0]; if (!t) { s.active = false; return; }
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    s.active = false;
    if (Math.abs(dx) < 45 || Math.abs(dy) > Math.abs(dx)) return; // not a horizontal swipe
    setWeekOffset(w => w + (dx < 0 ? 1 : -1));
  };
  const today    = new Date();
  const refDate  = new Date(today);
  refDate.setDate(today.getDate() + weekOffset * 7);
  const { monday, sunday } = getWeekBounds(refDate);
  const weekDays = getWeekDays(refDate);
  const isCurrentWeek = weekOffset === 0;

  // ── filter this week ───────────────────────────────────────────────────────
  const weekActs = activities.filter((a) => {
    const k = activityCalendarDateKey(a);
    if (!k) return false;
    const d = new Date(`${k}T12:00:00`);
    return inWeek(d, monday, sunday);
  });

  const weekPlanned = (plannedWorkouts || []).filter(p => {
    const d = new Date(p.date || 0);
    return inWeek(d, monday, sunday);
  });

  // PMC series — same calendar activities + TSS as web dashboard.
  const pmcSeries = useMemo(() => {
    if (!activities?.length || !profile) return sparklineData || [];
    const { series } = computePmcFromActivities(activities, profile, { tssUser: user });
    return series?.length ? series : (sparklineData || []);
  }, [activities, profile, user, sparklineData]);

  const sparkByDate = {};
  for (const pt of pmcSeries) {
    if (pt?.date) sparkByDate[pt.date.slice(0, 10)] = pt;
  }
  const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  // Walk back from Sunday (or today, whichever is sooner) until we hit a date with data
  const cutoff = sunday < today ? sunday : today;
  let endSnap = null;
  for (let i = 0; i < 14; i++) {
    const probe = new Date(cutoff);
    probe.setDate(cutoff.getDate() - i);
    const s = sparkByDate[dateKey(probe)];
    if (s) { endSnap = s; break; }
  }
  // Reference snapshot: day before this week's Monday
  const refProbe = new Date(monday);
  refProbe.setDate(monday.getDate() - 1);
  let startSnap = null;
  for (let i = 0; i < 14; i++) {
    const p = new Date(refProbe);
    p.setDate(refProbe.getDate() - i);
    const s = sparkByDate[dateKey(p)];
    if (s) { startSnap = s; break; }
  }
  // For the current week these tiles describe today, and the status card above
  // describes the same day — so they come from the same source. See
  // utils/weekFormFitness.js for the rule and why.
  const endValues = resolveWeekEndValues({ monday, sunday, today, todayMetrics, endSnap });

  const ffStats = endValues ? {
    fitness: Math.round(endValues.Fitness || 0),
    fatigue: Math.round(endValues.Fatigue || 0),
    form:    Math.round(endValues.Form    || 0),
    dFitness: startSnap ? Math.round((endValues.Fitness || 0) - (startSnap.Fitness || 0)) : 0,
    dFatigue: startSnap ? Math.round((endValues.Fatigue || 0) - (startSnap.Fatigue || 0)) : 0,
    dForm:    startSnap ? Math.round((endValues.Form    || 0) - (startSnap.Form    || 0)) : 0,
  } : null;

  // ── totals ─────────────────────────────────────────────────────────────────
  const totalSecs    = weekActs.reduce((s, a) => s + actSecs(a), 0);
  const totalDist    = weekActs.reduce((s, a) => s + actDist(a), 0);
  const totalTss     = Math.round(weekActs.reduce((s, a) => s + tssOrCompute(a, profile, user), 0)) + metricsTick * 0;
  const sessions     = weekActs.length;

  const plannedTotalTss  = weekPlanned.reduce((s, p) => s + pwTss(p), 0);
  const plannedTotalSecs = weekPlanned.reduce((s, p) => s + pwSecs(p), 0);
  const plannedTotalDist = weekPlanned.reduce((s, p) => s + pwDist(p), 0);

  // ── per-day values ─────────────────────────────────────────────────────────
  const getVal = (a) => metric === 'TSS' ? tssOrCompute(a, profile, user) : metric === 'Time' ? actSecs(a) : actDist(a);
  const getPw  = (p) => metric === 'TSS' ? pwTss(p)  : metric === 'Time' ? pwSecs(p)  : pwDist(p);

  const dayCompleted = weekDays.map((d) => {
    if (metric === 'TSS') {
      return weekActs
        .filter((a) => activityOnLocalDay(a, d))
        .reduce((s, a) => s + tssOrCompute(a, profile, user), 0);
    }
    return weekActs
      .filter((a) => activityOnLocalDay(a, d))
      .reduce((s, a) => s + getVal(a), 0);
  });
  const dayPlanned = weekDays.map(d =>
    weekPlanned.filter(p => isSameLocalDay(new Date(p.date || 0), d))
               .reduce((s, p) => s + getPw(p), 0)
  );

  // Bar height reference = max of (completed, planned) across the week
  const maxVal = Math.max(...dayCompleted, ...dayPlanned, 1);

  // ── KPI values depending on metric ────────────────────────────────────────
  const completedLabel = metric === 'TSS' ? Math.round(totalTss) || '—'
    : metric === 'Time' ? fmtDuration(totalSecs)
    : fmtDist(totalDist, user);

  const plannedLabel = metric === 'TSS'
    ? (plannedTotalTss > 0 ? Math.round(plannedTotalTss) : null)
    : metric === 'Time'
    ? (plannedTotalSecs > 0 ? fmtDuration(plannedTotalSecs) : null)
    : (plannedTotalDist > 0 ? fmtDist(plannedTotalDist, user) : null);

  // Progress % for current metric
  const progressPct = (() => {
    if (metric === 'TSS'      && plannedTotalTss  > 0) return Math.min(100, (totalTss  / plannedTotalTss)  * 100);
    if (metric === 'Time'     && plannedTotalSecs > 0) return Math.min(100, (totalSecs / plannedTotalSecs) * 100);
    if (metric === 'Distance' && plannedTotalDist > 0) return Math.min(100, (totalDist / plannedTotalDist) * 100);
    return null;
  })();

  // Label for the current week selection (shown in the navigator)
  const weekLabel = (() => {
    if (weekOffset === 0)  return tr('common:time.thisWeek');
    if (weekOffset === 1)  return tr('common:time.nextWeek');
    if (weekOffset === -1) return tr('common:time.lastWeek');
    const fmt = (d) => `${d.getDate()}.${d.getMonth()+1}.`;
    return `${fmt(monday)}–${fmt(sunday)}`;
  })();

  /**
   * The story card's payload, in the shape ActivityShareSheet already renders
   * for the summary carousel — so a shared week looks the same whichever card
   * it was shared from.
   */
  const shareSummary = useMemo(() => {
    const rangeShort = `${monday.toLocaleDateString(getLocale('en'), { month: 'short', day: 'numeric' })} - ${sunday.getDate()}`;
    return {
      label: tr('weekly.shareLabel'),
      title: weekLabel,
      subtitle: rangeShort,
      rangeShort,
      monday: monday.toISOString(),
      sunday: sunday.toISOString(),
      kpis: todayMetrics || null,
      totals: { count: sessions, secs: totalSecs, distM: totalDist, tss: totalTss },
      activities: weekActs,
      allActivities: activities,
      sparklineData,
      tests,
      allTests: tests,
    };
  }, [monday, sunday, weekLabel, todayMetrics, sessions, totalSecs, totalDist, totalTss, weekActs, activities, sparklineData, tests, tr]);

  return (
    <>
    {shareOpen && (
      <React.Suspense fallback={null}>
        <ActivityShareSheet
          open={shareOpen}
          summary={shareSummary}
          accent="var(--lc-brand-ink)"
          onClose={() => setShareOpen(false)}
        />
      </React.Suspense>
    )}
    <div
      style={styles.card}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* ── Week navigator ── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        marginBottom: 10, gap: 6,
      }}>
        <button
          onClick={() => setWeekOffset(w => w - 1)}
          aria-label={tr('weekStrip.prevWeek')}
          style={navBtnStyle}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={{
            fontSize: 12, fontWeight: 800, color: 'var(--lc-ink)',
            letterSpacing: '-0.01em', whiteSpace: 'nowrap',
          }}>
            {weekLabel}
          </span>
          {!isCurrentWeek && (
            <button
              onClick={() => setWeekOffset(0)}
              style={{
                fontSize: 9.5, fontWeight: 800, padding: '2px 7px', borderRadius: 9999,
                background: 'rgba(var(--lc-brand-rgb),.12)', color: 'var(--lc-brand-ink)', border: 'none',
                cursor: 'pointer', fontFamily: 'inherit',
                letterSpacing: '0.04em', textTransform: 'uppercase',
                WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
              }}
            >
              {tr('common:time.today')}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            onClick={() => setWeekOffset(w => w + 1)}
            aria-label={tr('weekStrip.nextWeek')}
            style={navBtnStyle}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
          {/* A week is the unit athletes actually post. The story card is the
              same one the summary carousel already builds — one design, not a
              second one that drifts. */}
          <button
            onClick={() => setShareOpen(true)}
            aria-label={tr('weekly.shareAria')}
            style={{ ...navBtnStyle, background: 'rgba(var(--lc-brand-rgb),.12)', color: 'var(--lc-brand-ink)' }}
          >
            <Share2 width={13} height={13} strokeWidth={2.3} />
          </button>
        </div>
      </div>

      {/* ── KPI row ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 7, marginBottom: 12 }}>
        {[
          { label: tr('weekly.time'),     value: fmtDuration(totalSecs) },
          { label: 'TSS',      value: totalTss > 0 ? Math.round(totalTss) : '—' },
          { label: tr('common:metrics.distance'), value: fmtDist(totalDist, user) },
          { label: tr('weekly.sessions'), value: sessions },
        ].map(({ label, value }, idx) => (
          <div
            key={label}
            style={{
              ...styles.kpi,
              animation: `ndPopIn .5s ${idx * 60}ms cubic-bezier(.22,1.4,.36,1) both`,
            }}
          >
            <span style={styles.kpiLabel}>{label}</span>
            <span
              key={`${label}-${value}`}
              style={{
                ...styles.kpiValue,
                animation: 'ndFadeIn .35s cubic-bezier(.22,1,.36,1) both',
              }}
            >
              {value}
            </span>
          </div>
        ))}
      </div>

      {/* ── Form / Fitness / Fatigue snapshot for this week ── */}
      {ffStats && (
        <div key={`ff-${weekOffset}`} style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--lc-text-400)' }}>
              {tr('weekly.balance')}
            </span>
            <button
              type="button"
              onClick={() => setFfHelpOpen(true)}
              aria-label={tr('weekly.helpAria')}
              style={{
                border: 'none', background: 'transparent', padding: '2px 4px',
                fontSize: 10, fontWeight: 700, color: 'var(--lc-brand-ink)', cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              {tr('weekly.whatIsThis')}
            </button>
          </div>
          <div
            style={{
              display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 7,
              animation: 'ndFadeIn .35s cubic-bezier(.22,1,.36,1) both',
            }}
          >
          {[
            { id: 'Form', label: tr('common:metrics.form'),    value: ffStats.form,    delta: ffStats.dForm,    accent: ffStats.form >= 0 ? 'var(--lc-green-ink-2)' : 'var(--lc-amber-ink)' },
            { id: 'Fitness', label: tr('common:metrics.fitness'), value: ffStats.fitness, delta: ffStats.dFitness, accent: 'var(--lc-brand-ink)' },
            { id: 'Fatigue', label: tr('common:metrics.fatigue'), value: ffStats.fatigue, delta: ffStats.dFatigue, accent: 'var(--lc-red-ink-3)' },
          ].map(({ id, label, value, delta, accent }) => {
            // Delta tinting:
            //  - Fitness ↑ = good (green), ↓ = warn (amber)
            //  - Fatigue ↑ = warn (red),   ↓ = good (green)
            //  - Form    ↑ = green,        ↓ = red
            const deltaGood =
              id === 'Fatigue' ? delta < 0 :
              id === 'Form'    ? delta >= 0 :
                                    delta >= 0;
            const deltaCol = delta === 0 ? 'var(--lc-text-400)' : (deltaGood ? 'var(--lc-green-ink-2)' : 'var(--lc-red-ink)');
            const sign = delta > 0 ? '+' : '';
            return (
              <div
                key={label}
                style={{
                  ...styles.kpi,
                  padding: '7px 8px',
                  display: 'flex', flexDirection: 'column', gap: 2,
                }}
              >
                <span style={{ ...styles.kpiLabel, color: accent }}>{label}</span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                  <span style={{ ...styles.kpiValue, color: accent }}>
                    {id === 'Form' && value > 0 ? `+${value}` : value}
                  </span>
                  {delta !== 0 && (
                    <span style={{
                      fontSize: 9.5, fontWeight: 800, color: deltaCol,
                      fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em',
                    }}>
                      {sign}{delta}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      )}

      <FormFitnessHelpSheet open={ffHelpOpen} onClose={() => setFfHelpOpen(false)} />

      {/* ── Divider + toggle ── */}
      <div style={{ borderTop: '1px solid rgba(var(--lc-brand-rgb),.14)', paddingTop: 10 }}>
        {/* Title row + toggle */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: plannedLabel ? 9 : 8 }}>
          <span style={styles.sectionLabel}>{metric === 'TSS' ? tr('weekly.dailyTss') : metric === 'Time' ? tr('weekly.dailyTime') : tr('weekly.dailyDistance')}</span>

          {/* Metric toggle */}
          <div style={styles.seg}>
            {METRICS.map(m => (
              <button
                key={m}
                onClick={() => setMetric(m)}
                onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
                onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.94)'; }}
                onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                style={{
                  ...styles.segBtn,
                  ...(metric === m ? styles.segBtnOn : {}),
                  transition: 'background .25s ease, color .25s ease, box-shadow .25s ease, transform .12s ease',
                }}
              >
                {m === 'Distance' ? tr('weekly.dist') : m === 'Time' ? tr('weekly.time') : m}
              </button>
            ))}
          </div>
        </div>

        {/* Modern planned vs completed indicator (only when target exists) */}
        {plannedLabel && (() => {
          const pct = progressPct ?? 0;
          // Status palette by progress state
          const status = pct >= 100
            ? { label: tr('weekly.status.achieved'),    fg: 'var(--lc-green-ink-2)', bg: 'var(--lc-green-tint-3)', grad: ['#4ade80','#22c55e'], track: 'rgba(34,197,94,.12)' }
            : pct >= 90
            ? { label: tr('weekly.status.onTarget'),   fg: 'var(--lc-green-ink-2)', bg: 'var(--lc-green-tint-3)', grad: ['#4ade80','#22c55e'], track: 'rgba(34,197,94,.12)' }
            : pct >= 60
            ? { label: tr('weekly.status.building'),    fg: 'var(--lc-orange-ink-2)', bg: 'var(--lc-orange-tint-2)', grad: ['#fbbf24','#f59e0b'], track: 'rgba(245,158,11,.12)' }
            : pct > 0
            ? { label: tr('weekly.status.below'),fg: 'var(--lc-red-ink-2)', bg: 'var(--lc-red-tint-2)', grad: ['#f87171','#ef4444'], track: 'rgba(239,68,68,.12)' }
            : { label: tr('weekly.status.notStarted'), fg: 'var(--lc-text-500)', bg: 'var(--lc-fill-100)', grad: ['#9CA3AF','#6B7280'], track: 'rgba(156,163,175,.12)' };

          const fillW = Math.max(0, Math.min(100, pct));

          return (
            <div
              key={`prog-${metric}`}
              style={{
                marginBottom: 10,
                animation: 'ndFadeIn .4s cubic-bezier(.22,1,.36,1) both',
              }}
            >
              {/* Stat row: completed · / planned · status pill */}
              <div style={{
                display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
                gap: 8, marginBottom: 6,
              }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, minWidth: 0 }}>
                  <span style={{
                    fontSize: 18, fontWeight: 800, color: 'var(--lc-ink)',
                    fontVariantNumeric: 'tabular-nums', lineHeight: 1,
                    letterSpacing: '-0.02em',
                  }}>
                    {completedLabel}
                  </span>
                  <span style={{
                    fontSize: 11, fontWeight: 600, color: 'var(--lc-text-400)',
                    fontVariantNumeric: 'tabular-nums',
                  }}>
                    / {plannedLabel}
                  </span>
                </div>

                {/* Status pill */}
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  padding: '3px 8px', borderRadius: 9999,
                  background: status.bg, color: status.fg,
                  fontSize: 9.5, fontWeight: 800,
                  letterSpacing: '0.04em', textTransform: 'uppercase',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap', flexShrink: 0,
                }}>
                  <span style={{
                    width: 5, height: 5, borderRadius: '50%',
                    background: `linear-gradient(160deg, ${status.grad[0]}, ${status.grad[1]})`,
                  }} />
                  {Math.round(pct)}% · {status.label}
                </span>
              </div>

              {/* Modern progress bar — taller, rounded, gradient fill, soft shadow */}
              <div style={{
                position: 'relative',
                height: 7, borderRadius: 9999,
                background: status.track,
                overflow: 'hidden',
                boxShadow: 'inset 0 1px 1px rgba(10,14,26,.04)',
              }}>
                <div style={{
                  position: 'absolute', left: 0, top: 0, bottom: 0,
                  width: `${fillW}%`,
                  borderRadius: 9999,
                  background: `linear-gradient(90deg, ${status.grad[0]}, ${status.grad[1]})`,
                  boxShadow: `0 0 0 1px rgba(255,255,255,.4) inset, 0 1px 4px -1px ${status.grad[1]}66`,
                  transition: 'width .55s cubic-bezier(.22,1,.36,1), background .25s ease',
                  transformOrigin: 'left center',
                  animation: fillW > 0 ? `ndBarWidthIn .8s cubic-bezier(.22,1,.36,1) both` : 'none',
                  '--nd-bar-w': `${fillW}%`,
                }} />
              </div>
            </div>
          );
        })()}

        {/* ── Daily bars (re-key on metric switch to retrigger grow animation) ── */}
        <div key={`bars-${metric}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 5, alignItems: 'flex-end' }}>
          {weekDays.map((d, i) => {
            const comp   = dayCompleted[i];
            const plan   = dayPlanned[i];
            const isToday = isSameLocalDay(d, today);
            const isPast  = d < today && !isToday;

            const compH = comp > 0 ? Math.max(5, (comp / maxVal) * 54) : 0;
            const planH = plan > 0 ? Math.max(5, (plan / maxVal) * 54) : 0;

            // Clean monochrome bars in the brand colour — per-day compliance is
            // already shown by the height vs the planned ghost bar behind, so we
            // skip the green/amber/red rainbow. Today gets a slightly brighter
            // tint for emphasis.
            const compColor = comp > 0
              ? (isToday
                ? 'linear-gradient(180deg,#9AA1D4,#6B73A6)'
                : 'linear-gradient(180deg,#868DC4,#5E6590)')
              : null;

            const dayDelay = i * 35; // staggered by weekday

            return (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                {/* Bar column */}
                <div style={{ width: '100%', height: 64, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', position: 'relative', gap: 2 }}>

                  {/* Planned ghost bar (behind) — grows from 0 height */}
                  {plan > 0 && (
                    <div style={{
                      position: 'absolute', bottom: 0, left: '50%',
                      transform: 'translateX(-50%)',
                      width: 18, height: planH, borderRadius: '4px 4px 2px 2px',
                      background: 'rgba(var(--lc-brand-rgb),.15)',
                      border: '1px dashed rgba(var(--lc-brand-rgb),.35)',
                      transformOrigin: 'bottom center',
                      animation: `ndBarGrow .55s ${dayDelay}ms cubic-bezier(.22,1,.36,1) both`,
                      transition: 'height .35s ease',
                    }} />
                  )}

                  {/* Completed bar (on top) — grows from 0 height */}
                  {comp > 0 && (
                    <div style={{
                      position: 'absolute', bottom: 0, left: '50%',
                      transform: 'translateX(-50%)',
                      width: 14, height: compH, borderRadius: '4px 4px 2px 2px',
                      background: compColor,
                      boxShadow: isToday ? '0 2px 8px -2px rgba(94,101,144,.45)' : 'none',
                      transformOrigin: 'bottom center',
                      animation: `ndBarGrow .65s ${dayDelay + 80}ms cubic-bezier(.22,1,.36,1) both`,
                      transition: 'height .35s ease, background .25s ease',
                    }} />
                  )}

                  {/* Empty placeholder */}
                  {comp === 0 && plan === 0 && (
                    <div style={{
                      width: 14, height: 4, borderRadius: 2,
                      background: 'rgba(var(--lc-brand-rgb),.15)',
                      opacity: isPast ? 0.7 : 0.35,
                    }} />
                  )}
                </div>

                {/* Day label */}
                <span style={{
                  fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
                  color: isToday ? 'var(--lc-brand-ink)' : 'var(--lc-text-400)',
                }}>
                  {dowShort[i] || DOW_SHORT[i]}
                </span>

                {/* Value */}
                <span style={{ fontSize: 9, fontWeight: 600, color: 'var(--lc-text-700)', fontVariantNumeric: 'tabular-nums', minHeight: 12 }}>
                  {comp > 0
                    ? (metric === 'TSS' ? Math.round(comp)
                      : metric === 'Time' ? fmtDuration(comp)
                      : fmtDist(comp, user))
                    : '·'}
                </span>
              </div>
            );
          })}
        </div>

        {/* Legend (only when there's planned data) */}
        {weekPlanned.length > 0 && (
          <div style={{ display: 'flex', gap: 12, marginTop: 8, justifyContent: 'center' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: 'var(--lc-text-400)', fontWeight: 600 }}>
              <span style={{ width: 10, height: 3, borderRadius: 1, background: 'rgba(var(--lc-brand-rgb),.4)', display: 'inline-block', border: '1px dashed rgba(var(--lc-brand-rgb),.5)' }} />
              {tr('common:status.planned')}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: 'var(--lc-text-400)', fontWeight: 600 }}>
              <span style={{ width: 10, height: 3, borderRadius: 1, background: '#767EB5', display: 'inline-block' }} />
              {tr('common:status.completed')}
            </span>
          </div>
        )}
      </div>
    </div>
    </>
  );
}

const styles = {
  card: {
    background: 'rgba(var(--lc-glass-rgb),.65)',
    backdropFilter: 'blur(22px) saturate(170%)',
    WebkitBackdropFilter: 'blur(22px) saturate(170%)',
    border: '1px solid rgba(var(--lc-glass-rgb),.7)',
    boxShadow: 'var(--lc-card-shadow)',
    borderRadius: 18,
    padding: '13px 14px',
  },
  kpi: {
    display: 'flex', flexDirection: 'column', gap: 1,
    padding: '7px 5px', borderRadius: 10,
    background: 'rgba(var(--lc-glass-rgb),.45)', border: '1px solid rgba(var(--lc-glass-rgb),.5)',
  },
  kpiLabel: { fontSize: 9, fontWeight: 700, color: 'var(--lc-text-500)', letterSpacing: '0.06em', textTransform: 'uppercase' },
  kpiValue: { fontSize: 13.5, fontWeight: 700, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' },
  sectionLabel: { fontSize: 10.5, fontWeight: 700, color: 'var(--lc-ink)', textTransform: 'uppercase', letterSpacing: '0.06em' },
  seg:      { display: 'inline-flex', padding: 2, borderRadius: 9, background: 'rgba(var(--lc-brand-rgb),.12)' },
  segBtn:   { border: 'none', background: 'transparent', fontFamily: 'inherit', fontSize: 10, fontWeight: 700, color: 'var(--lc-text-500)', padding: '3px 7px', borderRadius: 7, cursor: 'pointer' },
  segBtnOn: { background: '#5E6590', color: '#fff', boxShadow: '0 2px 6px -2px rgba(94,101,144,.5)' },
};
