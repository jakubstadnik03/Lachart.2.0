/**
 * DailyCoachCard — the day's coaching in one card.
 *
 * Sits at the top of the dashboard because it answers the question an athlete
 * actually opens the app with ("what am I doing today, and should I?") before
 * they have to read a chart to find out.
 *
 * All content comes from buildDailyCard() so this file stays presentational —
 * the same card model drives the native shell, the Expo app and the morning
 * push, and none of them can drift from each other.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { AnimatePresence, animate, motion, useDragControls, useMotionValue } from 'framer-motion';
import {
  AdjustmentsHorizontalIcon,
  Battery0Icon,
  Battery50Icon,
  Battery100Icon,
  BoltIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ExclamationTriangleIcon,
  FireIcon,
  LightBulbIcon,
  MinusIcon,
} from '@heroicons/react/24/outline';
import { buildDailyCard, HARD_TSS_PER_HOUR } from '../../utils/dailyCoachCard';
import { fetchWellness } from '../../services/wellnessData';
import { READINESS_BASELINE_DAYS } from '../../utils/recovery';
import { SportGlyph } from '../shared/SportIcon';
import RpeCapture from '../training/RpeCapture';
import { assessFeltVsData } from '../../utils/feltVsData';
import { saveSessionRpe } from '../../utils/saveSessionRpe';
import {
  COACHING_STYLES,
  styleAtIndex,
  styleIndex,
} from '../../constants/coachingStyles';
import {
  isCardExpanded,
  readDailyCardPrefs,
  saveDailyCardPrefs,
  setCardExpanded,
} from '../../utils/dailyCardPrefs';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import tc from '../../i18n/content';

/** One glyph per readiness band, so the collapsed card reads at a glance. */
const READINESS_ICON = {
  veryFresh: Battery100Icon,
  fresh: BoltIcon,
  neutral: Battery50Icon,
  productive: FireIcon,
  strained: Battery0Icon,
};

/**
 * The state, in colour, on the collapsed card — one chip, so "how ready am
 * I" is answered without opening it. When a wearable disagrees with the
 * load model the body's verdict is the chip, because that is what decided
 * the headline.
 */
function ReadinessChip({ readiness, recovery }) {
  const bodyWorried = recovery && recovery.level !== 'ok';
  if (bodyWorried) {
    return (
      <span
        className="inline-flex items-center gap-1 pl-1.5 pr-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap"
        style={{ background: `${recovery.hex}14`, color: recovery.hex, border: `1px solid ${recovery.hex}55` }}
      >
        <ExclamationTriangleIcon className="w-3.5 h-3.5" aria-hidden="true" />
        {recovery.label}
      </span>
    );
  }
  const Icon = READINESS_ICON[readiness.state] || Battery50Icon;
  return (
    <span
      className="inline-flex items-center gap-1 pl-1.5 pr-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap"
      style={{ background: readiness.bg, color: readiness.color, border: `1px solid ${readiness.border}` }}
    >
      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
      {readiness.label}
    </span>
  );
}

/** Today's sessions as sport glyphs; a dot marks the hard ones. */
function PlannedGlyphs({ items, done = [] }) {
  const { t } = useTranslation('dashboard');
  // "Rest day" sat on the card of a day the athlete had already trained.
  if (!items.length && done.length) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-emerald-600" aria-label={t('daily.doneTodayAria', { titles: done.map((i) => i.title).join(', ') })}>
        {done.slice(0, 3).map((it, i) => <SportGlyph key={it.id || i} sport={it.sport} size={15} />)}
        {t('common:actions.done')}
      </span>
    );
  }
  if (!items.length) return <span className="text-[10px] font-semibold text-gray-400">{t('daily.restDay')}</span>;
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={items.map((i) => i.title).join(', ')}>
      {items.slice(0, 4).map((it) => (
        <span key={it.id} className="relative inline-flex" title={it.title}>
          <SportGlyph sport={it.sport} size={15} />
          {it.hard ? <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-orange-500" /> : null}
        </span>
      ))}
      {items.length > 4 ? <span className="text-[10px] font-semibold text-gray-400">+{items.length - 4}</span> : null}
    </span>
  );
}

/** Form gauge: the five readiness bands laid out left (strained) → right (very fresh). */
function ReadinessGauge({ readiness, compact }) {
  const { t } = useTranslation('dashboard');
  const pct = Math.round(readiness.gauge * 100);
  return (
    <div className={compact ? 'mt-3' : 'mt-4'}>
      <div className="flex items-end justify-between gap-2 mb-2">
        {[
          { label: t('common:metrics.fitness'), value: readiness.fitness, hint: 'CTL' },
          { label: t('common:metrics.fatigue'), value: readiness.fatigue, hint: 'ATL' },
          {
            label: t('common:metrics.form'),
            value: `${readiness.form > 0 ? '+' : ''}${readiness.form}`,
            hint: 'TSB',
            accent: readiness.color,
          },
        ].map((m) => (
          <div key={m.label} className="flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
              {m.label}
            </div>
            <div
              className={`${compact ? 'text-lg' : 'text-xl'} font-bold leading-tight`}
              style={{ color: m.accent || 'var(--lc-text-900)' }}
            >
              {m.value}
            </div>
          </div>
        ))}
        <div className="text-right">
          <div
            className="inline-flex items-center px-2 py-1 rounded-full text-[11px] font-bold"
            style={{ background: readiness.bg, color: readiness.color, border: `1px solid ${readiness.border}` }}
          >
            {readiness.label}
          </div>
        </div>
      </div>

      <div className="relative h-2 rounded-full overflow-hidden bg-gray-100">
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg,#FCA5A5 0%,#FCD34D 28%,var(--lc-line-slate) 52%,#6EE7B7 74%,#7DD3FC 100%)',
          }}
        />
      </div>
      <div className="relative h-0">
        <motion.div
          initial={false}
          animate={{ left: `${pct}%` }}
          transition={{ type: 'spring', stiffness: 220, damping: 26 }}
          className="absolute -top-[13px] -ml-[7px] w-3.5 h-3.5 rounded-full border-2 border-white shadow"
          style={{ background: readiness.color }}
        />
      </div>
      <div className="flex justify-between mt-2 text-[9px] font-medium uppercase tracking-wide text-gray-400">
        <span>{t('daily.gauge.strained')}</span>
        <span>{t('daily.gauge.neutral')}</span>
        <span>{t('daily.gauge.fresh')}</span>
      </div>
    </div>
  );
}

function formatSleep(minutes) {
  const m = Number(minutes) || 0;
  if (m <= 0) return null;
  return `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;
}

/**
 * What the body says, next to what the load model predicts.
 *
 * Deliberately shows the delta against the athlete's own baseline rather than
 * the raw number: 52 bpm means nothing on its own, "+7% on your normal" means
 * something. Renders nothing without a wearable, which is most athletes.
 */
function RecoveryStrip({ recovery }) {
  const { t } = useTranslation('dashboard');
  if (!recovery) return null;

  const sleep = formatSleep(recovery.sleepMinutes);
  const hasAny = sleep || recovery.restingHeartRate || recovery.hrvMs;
  if (!hasAny) return null;

  const items = [
    {
      label: t('common:metrics.sleep'),
      value: sleep || '—',
      // The reasons list is the source of truth for what counts as a problem.
      bad: recovery.reasons.some((r) => r.includes('short sleep')),
      delta: null,
    },
    {
      label: t('common:metrics.restingHr'),
      value: recovery.restingHeartRate ? `${Math.round(recovery.restingHeartRate)}` : '—',
      unit: 'bpm',
      bad: recovery.reasons.some((r) => r.startsWith('resting HR')),
      delta: recovery.restingHeartRateDeltaPct,
    },
    {
      label: t('common:metrics.hrv'),
      value: recovery.hrvMs ? `${Math.round(recovery.hrvMs)}` : '—',
      unit: 'ms',
      bad: recovery.reasons.some((r) => r.startsWith('HRV')),
      delta: recovery.hrvDeltaPct,
    },
  ];

  return (
    <div className="mt-3 rounded-xl border px-3 py-2" style={{ borderColor: `${recovery.hex}40`, background: `${recovery.hex}0D` }}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{t('daily.body')}</span>
        <span className="text-[10px] font-bold" style={{ color: recovery.hex }}>{recovery.label}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {items.map((it) => (
          <div key={it.label}>
            <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">{it.label}</div>
            <div className={`text-sm font-bold ${it.bad ? '' : 'text-gray-900'}`} style={it.bad ? { color: recovery.hex } : undefined}>
              {it.value}
              {it.unit && it.value !== '—' ? <span className="text-[10px] font-medium text-gray-400"> {it.unit}</span> : null}
            </div>
            {it.delta !== null && it.delta !== undefined && it.value !== '—' ? (
              <div className="text-[9px] text-gray-500">
                {t('daily.vsNormal', { delta: `${it.delta > 0 ? '+' : ''}${it.delta}` })}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {recovery.disagreesWithLoad ? (
        <p className="mt-1.5 text-[10px] text-gray-600 leading-snug">
          {t('daily.trustBody')}
        </p>
      ) : null}
    </div>
  );
}

/** Already-rated sessions get the comparison without the ten buttons. */
function FeltVsDataLine({ activity, userProfile }) {
  const { t } = useTranslation('dashboard');
  const felt = assessFeltVsData(activity, userProfile);
  if (!felt) return null;
  const color = felt.direction === 'harder' ? 'var(--lc-amber-ink)' : felt.direction === 'easier' ? 'var(--lc-green-ink)' : 'var(--lc-text-500)';
  return (
    <div className="text-[11px] mt-0.5">
      <span style={{ color }} className="font-semibold">{felt.verdict}</span>
      <span className="text-gray-500">
        {' '}{felt.expected !== null
          ? t('daily.felt.ratedExpected', { rpe: felt.rpe, expected: felt.expected })
          : t('daily.felt.rated', { rpe: felt.rpe })}
      </span>
    </div>
  );
}

const isNerdStyle = (id) => id === 'nerd';

function SessionRow({ item, muted = false, prefix = null, done = false, onOpen = null }) {
  const { t } = useTranslation('dashboard');
  const body = (
    <>
      <span className="shrink-0 mt-0.5 relative" aria-hidden="true">
        <SportGlyph sport={item.sport} size={16} />
        {done ? <span className="absolute -right-1 -bottom-0.5 w-2 h-2 rounded-full bg-green-500 ring-2 ring-white" /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`text-sm font-semibold truncate ${muted ? 'text-gray-600' : 'text-gray-900'}`}>
          {prefix ? <span className="text-gray-400 font-medium">{prefix} </span> : null}
          {done ? <span className="text-green-700 font-medium">{t('daily.donePrefix')}</span> : null}
          {item.title}
          {item.hard ? (
            <span className="ml-1.5 align-middle inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-100 text-orange-700">
              {t('daily.hard')}
            </span>
          ) : null}
        </div>
        {item.detail ? <div className="text-xs text-gray-500 truncate">{item.detail}</div> : null}
      </div>
    </>
  );
  if (!onOpen) return <div className="flex items-start gap-2.5 py-1.5">{body}</div>;
  // The row opens the session. The card used to name it and stop there.
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-start gap-2.5 py-1.5 -mx-1.5 px-1.5 rounded-lg text-left hover:bg-gray-50 active:bg-gray-100"
    >
      {body}
      <ChevronRightIcon className="w-4 h-4 text-gray-300 shrink-0 mt-0.5" aria-hidden="true" />
    </button>
  );
}

/** What the badge means, said once, where the badges are. */
function HardLegend({ items }) {
  if (!items.some((i) => i?.hard)) return null;
  return (
    <div className="text-[10px] text-gray-400 leading-snug mt-1">
      <Trans i18nKey="dashboard:daily.hardLegend" values={{ tss: HARD_TSS_PER_HOUR }} components={{ b: <span className="font-bold text-orange-600" /> }} />
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-0.5">{title}</div>
      {children}
    </div>
  );
}

function StyleSlider({ value, onChange }) {
  const { t } = useTranslation('dashboard');
  const idx = styleIndex(value);
  const current = COACHING_STYLES[idx];
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-xs font-semibold text-gray-700">{t('daily.settings.voice')}</span>
        <span className="text-xs font-bold text-gray-900">{tc(current.label)}</span>
      </div>
      <input
        type="range"
        min={0}
        max={COACHING_STYLES.length - 1}
        step={1}
        value={idx}
        onChange={(e) => onChange(styleAtIndex(e.target.value).id)}
        className="w-full accent-primary cursor-pointer"
        aria-label={t('daily.settings.voice')}
      />
      <div className="flex justify-between text-[9px] text-gray-400 font-medium mt-0.5">
        <span>{tc(COACHING_STYLES[0].label)}</span>
        <span>{tc(COACHING_STYLES[COACHING_STYLES.length - 1].label)}</span>
      </div>
      <p className="text-[11px] text-gray-500 mt-1.5">{tc(current.blurb)}</p>
    </div>
  );
}

export default function DailyCoachCard({
  athleteId = null,
  user = null,
  todayMetrics = {},
  plannedWorkouts = [],
  activities = [],
  userProfile = null,
  weather = null,
  /** Pass to skip the fetch when the parent already holds wellness rows. */
  wellnessDays = undefined,
  loading = false,
  compact = false,
  /** 'slide': drawn as a page of the Home insights carousel — the same glass
   *  card, header and height as the pages beside it. */
  variant = null,
  /** Coaches viewing an athlete get the facts without the second-person voice. */
  readOnly = false,
  /** Tap on a planned session — receives the raw planned workout. */
  onOpenPlanned = null,
  /** Tap on a done session — receives the raw activity. */
  onOpenActivity = null,
}) {
  const { t: tr, language } = useTranslation('dashboard');
  const [prefs, setPrefs] = useState(() => readDailyCardPrefs(user));
  const [showSettings, setShowSettings] = useState(false);
  const [showMore, setShowMore] = useState(false);
  // Drag is started by the grab handle alone — see the sheet below for why.
  const dragControls = useDragControls();
  // The sheet's own offset, so a pull on the content can move it too.
  const sheetY = useMotionValue(0);
  const scrollRef = useRef(null);
  // Starts collapsed, before the stored state is read — otherwise the sheet
  // flashes open on every mount and closes itself a frame later.
  const [minimised, setMinimised] = useState(true);
  const [saving, setSaving] = useState(false);
  const [wellness, setWellness] = useState(wellnessDays || []);
  const [ratedYesterday, setRatedYesterday] = useState(null);

  useEffect(() => { setPrefs(readDailyCardPrefs(user)); }, [user]);

  // Resting HR, HRV and sleep. fetchWellness has its own short TTL cache, so
  // sharing it with the insights card costs one request, not two.
  useEffect(() => {
    if (wellnessDays !== undefined) { setWellness(wellnessDays); return undefined; }
    if (!athleteId) return undefined;
    let cancelled = false;
    fetchWellness(READINESS_BASELINE_DAYS, athleteId)
      .then((data) => { if (!cancelled) setWellness(data.days || []); })
      .catch(() => { if (!cancelled) setWellness([]); });
    return () => { cancelled = true; };
  }, [athleteId, wellnessDays]);

  const card = useMemo(
    () => buildDailyCard({
      todayMetrics,
      plannedWorkouts,
      activities,
      userProfile,
      user,
      styleId: prefs.style,
      weather,
      wellness,
      now: new Date(),
    }),
    // `language` because the card's sentences are built here, already translated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayMetrics, plannedWorkouts, activities, userProfile, user, prefs.style, weather, wellness, language],
  );

  // Collapsed by default. The card carries a lot, and on a phone it pushed the
  // rest of the dashboard off the screen — so it leads with the one line that
  // matters and opens on demand, the way the insight banner it replaces did.
  useEffect(() => {
    setMinimised(!isCardExpanded(athleteId, card.dateKey));
  }, [athleteId, card.dateKey]);

  const persist = useCallback(async (next) => {
    setPrefs(next);
    setSaving(true);
    try {
      await saveDailyCardPrefs(next, user?.notifications);
    } catch {
      /* localStorage mirror already holds it — a failed sync shouldn't undo the choice */
    } finally {
      setSaving(false);
    }
  }, [user?.notifications]);

  const handleRateYesterday = useCallback(async (rpe) => {
    await saveSessionRpe(card.yesterdayActivity, rpe, athleteId);
    setRatedYesterday(rpe);
  }, [card.yesterdayActivity, athleteId]);

  const minimise = useCallback(() => {
    setMinimised(true);
    setCardExpanded(athleteId, card.dateKey, false);
  }, [athleteId, card.dateKey]);

  const restore = useCallback(() => {
    setMinimised(false);
    setCardExpanded(athleteId, card.dateKey, true);
  }, [athleteId, card.dateKey]);

  // Pull the content down from its top and the sheet follows; let go past
  // ninety pixels and it closes. The grab handle alone was too small a
  // target, and a swipe down on the list — the gesture every sheet on the
  // phone answers to — did nothing here, or fought the scroll.
  useEffect(() => {
    const el = scrollRef.current;
    if (minimised || !el) return undefined;
    const pull = { startY: 0, active: false, dy: 0 };
    const onStart = (e) => {
      const t = e.touches && e.touches[0];
      if (!t) return;
      pull.startY = t.clientY;
      pull.dy = 0;
      pull.active = el.scrollTop <= 0;
    };
    const onMove = (e) => {
      if (!pull.active) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      const dy = t.clientY - pull.startY;
      if (dy <= 0 || el.scrollTop > 0) { pull.dy = 0; sheetY.set(0); if (dy < 0) pull.active = false; return; }
      pull.dy = dy;
      sheetY.set(dy * 0.6);
      if (e.cancelable) e.preventDefault();
    };
    const onEnd = () => {
      if (pull.active && pull.dy > 90) { pull.active = false; minimise(); return; }
      pull.active = false;
      animate(sheetY, 0, { type: 'spring', stiffness: 320, damping: 32 });
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [minimised, minimise, sheetY]);

  // The sheet sits above everything; whatever it opens must not land
  // underneath it, so it folds away first.
  const openPlannedItem = onOpenPlanned || onOpenActivity
    ? (item) => {
        const pw = (plannedWorkouts || []).find((p) => String(p?._id || p?.id) === String(item.id));
        // Done already: the session is the more useful thing to open.
        const done = item.doneId ? (activities || []).find((a) => String(a?.id || a?._id) === String(item.doneId)) : null;
        if (done && onOpenActivity) { minimise(); onOpenActivity(done, pw || null); return; }
        if (!pw || !onOpenPlanned) return;
        minimise();
        onOpenPlanned(pw);
      }
    : null;
  const openActivityItem = onOpenActivity
    ? (item, raw = null) => {
        const act = raw || (activities || []).find((a) => String(a?.id || a?._id) === String(item.id));
        if (!act) return;
        minimise();
        onOpenActivity(act);
      }
    : null;

  if (loading) {
    return (
      <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg animate-pulse">
        <div className="h-4 w-28 bg-gray-200 rounded mb-3" />
        <div className="h-6 w-2/3 bg-gray-200 rounded mb-2" />
        <div className="h-3 w-full bg-gray-100 rounded mb-1.5" />
        <div className="h-3 w-4/5 bg-gray-100 rounded" />
      </div>
    );
  }

  // Nothing computed yet (no activities, no profile) — a card of zeroes would
  // read as "Form 0, you're neutral", which is a claim we haven't earned.
  const hasSignal = Number.isFinite(Number(todayMetrics?.fitness)) && (activities?.length || plannedWorkouts?.length);
  if (!hasSignal) return null;

  if (minimised && variant === 'slide') {
    return (
      <button
        type="button"
        onClick={restore}
        className="w-full text-left"
        style={{
          background: 'rgba(var(--lc-glass-rgb),.65)',
          backdropFilter: 'blur(22px) saturate(170%)',
          WebkitBackdropFilter: 'blur(22px) saturate(170%)',
          border: '1px solid rgba(var(--lc-glass-rgb),.7)',
          boxShadow: 'var(--lc-card-shadow)',
          borderRadius: 18,
          padding: '10px 14px 18px',
          height: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          WebkitTapHighlightColor: 'transparent',
        }}
      >
        {/* Header row, laid out like "Performance Insights" next door */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="flex items-center justify-center rounded-lg shrink-0"
              style={{ width: 22, height: 22, background: `${card.readiness.color}1f` }}
            >
              <span className="rounded-full" style={{ width: 8, height: 8, background: card.readiness.color }} />
            </span>
            <span className="text-[15px] font-bold text-gray-900">{tr('common:time.today')}</span>
            <ReadinessChip readiness={card.readiness} recovery={card.recovery} />
          </div>
          <PlannedGlyphs items={card.todayPlanned} done={card.todayCompleted || []} />
        </div>
        {/* Body fills the card so it is as tall as the other pages */}
        <div
          className="flex-1 flex flex-col justify-center mt-2 rounded-xl px-3 py-2.5"
          style={{ background: 'rgba(var(--lc-glass-rgb),.55)', border: '1px solid rgba(var(--lc-brand-rgb),.14)' }}
        >
          <div className="text-[15px] font-bold leading-tight" style={{ color: card.readiness.color }}>{card.headline}</div>
          <p className="text-xs text-gray-600 leading-snug line-clamp-2 mt-1">
            {isNerdStyle(prefs.style) ? card.readiness.readout : card.directive}
          </p>
        </div>
      </button>
    );
  }

  if (minimised) {
    return (
      <motion.button
        type="button"
        onClick={restore}
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full text-left bg-white rounded-2xl shadow-lg px-4 py-3 flex items-start gap-3"
        style={{ borderLeft: `3px solid ${card.readiness.color}` }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: card.readiness.color }}>
                {tr('common:time.today')}
              </div>
              <ReadinessChip readiness={card.readiness} recovery={card.recovery} />
            </div>
            <PlannedGlyphs items={card.todayPlanned} done={card.todayCompleted || []} />
          </div>
          <div className="text-sm font-bold text-gray-900 truncate mt-1">{card.headline}</div>
          {/* Two lines, then it stops — the rest is behind the tap. */}
          <p className="text-xs text-gray-600 leading-snug line-clamp-2 mt-0.5">
            {isNerdStyle(prefs.style) ? card.readiness.readout : card.directive}
          </p>
        </div>
        <ChevronDownIcon className="w-4 h-4 text-gray-300 shrink-0 mt-1" />
      </motion.button>
    );
  }

  const isNerd = prefs.style === 'nerd';

  // Opens as a sheet from the bottom, matching the insight banner it replaces.
  return ReactDOM.createPortal(
    <div
      className="fixed inset-0 z-[10050] flex flex-col justify-end"
      style={{ background: 'rgba(15,23,42,0.45)' }}
      onClick={minimise}
      role="presentation"
    >
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '110%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        drag="y"
        // Only the grab handle starts a drag. With the whole sheet listening,
        // the drag gesture claimed every vertical touch — including the ones
        // meant for the list — and a sheet taller than the screen could not be
        // scrolled at all: it just resisted, because dragging up is
        // constrained. The card is well past 88vh on a phone, so everything
        // below "How did it feel?" was unreachable.
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0 }}
        dragElastic={{ top: 0, bottom: 0.35 }}
        onDragEnd={(_, info) => { if (info.offset.y > 90 || info.velocity.y > 450) minimise(); }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        className="bg-white rounded-t-2xl shadow-2xl max-h-[88vh] flex flex-col"
        style={{ borderTop: `3px solid ${card.readiness.color}`, y: sheetY }}
    >
      {/* Grab handle — the affordance that says this drags away, and now the
          only thing that does. touch-action: none keeps iOS from treating the
          same gesture as a page scroll. */}
      <div
        className="flex justify-center pt-2 pb-1 bg-white rounded-t-2xl shrink-0 cursor-grab active:cursor-grabbing"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => dragControls.start(e)}
      >
        <div className="w-9 h-1 rounded-full bg-gray-300" />
      </div>
      <div
        ref={scrollRef}
        className="overflow-y-auto overscroll-contain flex-1 min-h-0"
        style={{
          WebkitOverflowScrolling: 'touch',
          paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
        }}
      >
      <div className={compact ? 'p-3.5 pt-1' : 'p-4 sm:p-5 pt-1'}>
        {/* Header */}
        <div className="flex items-start justify-between gap-2 mb-1">
          <div className="min-w-0">
            {card.greeting && !readOnly ? (
              <div className="text-[11px] font-semibold text-gray-400">{card.greeting}</div>
            ) : (
              <div className="text-[11px] font-semibold text-gray-400">{tr('common:time.today')}</div>
            )}
            <h3 className={`${compact ? 'text-base' : 'text-lg'} font-bold text-gray-900 leading-snug`}>
              {card.headline}
            </h3>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors"
              aria-label={tr('daily.settings.open')}
            >
              <AdjustmentsHorizontalIcon className="w-4 h-4 text-gray-400" />
            </button>
            <button
              type="button"
              onClick={minimise}
              className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors"
              aria-label={tr('daily.minimise')}
            >
              <MinusIcon className="w-4 h-4 text-gray-400" />
            </button>
          </div>
        </div>

        {/* The directive — the one line worth reading if they read nothing else */}
        <p className={`${compact ? 'text-xs' : 'text-sm'} text-gray-700 leading-relaxed`}>
          {isNerd ? card.readiness.readout : card.directive}
        </p>
        {isNerd ? (
          <p className="text-xs text-gray-500 mt-1 leading-relaxed">{card.directive}</p>
        ) : null}

        <ReadinessGauge readiness={card.readiness} compact={compact} />
        <RecoveryStrip recovery={card.recovery} />

        {/* Settings */}
        <AnimatePresence initial={false}>
          {showSettings && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-4 pt-4 border-t border-gray-100 space-y-4">
                <StyleSlider value={prefs.style} onChange={(style) => persist({ ...prefs, style })} />

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-gray-700">{tr('daily.settings.morningCard')}</div>
                    <div className="text-[11px] text-gray-500">{tr('daily.settings.morningCardHint')}</div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      className="sr-only peer"
                      checked={prefs.enabled}
                      onChange={(e) => persist({ ...prefs, enabled: e.target.checked })}
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:bg-primary transition-colors" />
                    <div className="absolute left-0.5 top-0.5 w-4 h-4 bg-white rounded-full transition-transform peer-checked:translate-x-5" />
                  </label>
                </div>

                {prefs.enabled ? (
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-gray-700">{tr('daily.settings.deliveryTime')}</div>
                      <div className="text-[11px] text-gray-500">{tr('daily.settings.localTime')}</div>
                    </div>
                    <input
                      type="time"
                      value={`${String(prefs.hour).padStart(2, '0')}:${String(prefs.minute).padStart(2, '0')}`}
                      onChange={(e) => {
                        const [h, m] = String(e.target.value || '07:00').split(':');
                        persist({ ...prefs, hour: Number(h) || 0, minute: Number(m) || 0 });
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-gray-200 text-sm font-semibold text-gray-900"
                    />
                  </div>
                ) : null}

                {saving ? <div className="text-[11px] text-gray-400">{tr('common:actions.saving')}</div> : null}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Today / yesterday / weather */}
        <div className="mt-4 pt-3.5 border-t border-gray-100 space-y-3">
          <Section title={tr('common:time.today')}>
            {card.todayPlanned.map((p) => (
              <SessionRow key={p.id} item={p} done={!!p.doneId} onOpen={openPlannedItem ? () => openPlannedItem(p) : null} />
            ))}
            {(card.todayPlanned.length ? card.todayUnplanned : card.todayCompleted).map((a) => (
              <SessionRow key={a.id} item={a} done onOpen={openActivityItem ? () => openActivityItem(a) : null} />
            ))}
            {!card.todayPlanned.length && !card.todayCompleted.length ? (
              <div className="text-sm text-gray-500 py-1.5">{tr('daily.nothingPlanned')}</div>
            ) : null}
            <HardLegend items={[...card.todayPlanned, ...card.tomorrowPlanned]} />
          </Section>

          <AnimatePresence initial={false}>
            {showMore && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden space-y-3"
              >
                {card.yesterday ? (
                  <Section title={tr('common:time.yesterday')}>
                    <SessionRow
                      item={card.yesterday}
                      muted
                      onOpen={openActivityItem ? () => openActivityItem(card.yesterday, card.yesterdayActivity) : null}
                    />
                    {/* The morning after is the one moment an athlete will
                        actually rate a session, so the prompt lives here rather
                        than behind a tap on the session detail page. */}
                    {!readOnly && (card.needsRpe || ratedYesterday) ? (
                      <div className="mt-1.5">
                        <RpeCapture
                          activity={{ ...card.yesterdayActivity, rpe: ratedYesterday || card.yesterdayActivity?.rpe }}
                          userProfile={userProfile}
                          scale={user?.trainingPreferences?.rpeScale || 'rpe'}
                          onSave={handleRateYesterday}
                          compact
                        />
                      </div>
                    ) : card.yesterday.rpe ? (
                      <FeltVsDataLine activity={card.yesterdayActivity} userProfile={userProfile} />
                    ) : null}
                  </Section>
                ) : null}

                {card.tomorrowPlanned.length ? (
                  <Section title={tr('common:time.tomorrow')}>
                    {card.tomorrowPlanned.map((p) => (
                      <SessionRow key={p.id} item={p} muted onOpen={openPlannedItem ? () => openPlannedItem(p) : null} />
                    ))}
                  </Section>
                ) : null}

                <Section title={tr('daily.last7.title')}>
                  <div className="text-sm text-gray-700 py-1">
                    <Trans
                      i18nKey="dashboard:daily.last7.summary"
                      count={Number(card.load.sessions7) || 0}
                      values={{ tss: card.load.last7 }}
                      components={{ b: <span className="font-bold text-gray-900" />, m: <span className="text-gray-500" /> }}
                    />
                    {card.load.changePct !== null ? (
                      <span className={card.load.changePct >= 0 ? 'text-orange-600' : 'text-blue-600'}>
                        {' '}{tr('daily.last7.change', { pct: `${card.load.changePct >= 0 ? '+' : ''}${card.load.changePct}` })}
                      </span>
                    ) : null}
                  </div>
                </Section>

                {card.weather ? (
                  <Section title={tr('daily.conditions')}>
                    <div className="text-sm text-gray-700 py-1">
                      {card.weather.tempC != null ? `${Math.round(card.weather.tempC)}°C` : ''}
                      {card.weather.description ? ` · ${card.weather.description}` : ''}
                      {card.weather.place ? <span className="text-gray-500"> · {card.weather.place}</span> : null}
                    </div>
                  </Section>
                ) : null}
              </motion.div>
            )}
          </AnimatePresence>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-gray-700"
          >
            {showMore ? tr('daily.less') : tr('daily.more')}
            {showMore ? <ChevronUpIcon className="w-3.5 h-3.5" /> : <ChevronDownIcon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Daily lesson — the one part of the card that isn't about them */}
      {prefs.lesson && card.lesson ? (
        <div className="px-4 sm:px-5 py-3 bg-gray-50 border-t border-gray-100">
          <div className="flex items-start gap-2">
            <LightBulbIcon className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-gray-900">
                {card.lesson.title}
                <span className="ml-1.5 text-[9px] font-bold uppercase tracking-wide text-gray-400">
                  {card.lesson.tag}
                </span>
              </div>
              <p className="text-[11px] text-gray-600 leading-relaxed mt-0.5">{card.lesson.body}</p>
            </div>
          </div>
        </div>
      ) : null}
      </div>
      </motion.div>
    </div>,
    document.body,
  );
}
