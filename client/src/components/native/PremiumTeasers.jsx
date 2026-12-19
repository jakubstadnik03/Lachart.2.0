import React from 'react';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

/**
 * The free user's own numbers, one per locked card on the native testing and
 * training pages — the "teaser" half of PremiumLock's personal preview.
 *
 * Every component here is dumb: the page hands it numbers it has already
 * loaded, and nothing fetches. The point is to show something true about the
 * athlete next to the price, not a blurred stand-in for what they might get.
 */

/** Days between a test and now, or null when the date is unusable. */
export function daysSince(date, now = Date.now()) {
  const t = new Date(date).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / 86400000));
}

/**
 * The best thing the training list says about the radar's sport, without the
 * radar: highest session average power on the bike, fastest average pace over
 * a run of 3 km or more. A session average is not a 20-minute best, so the
 * teaser calls it what it is.
 */
export function bestSessionFor(trainings, sport, { getSecs, getDist }) {
  let best = null;
  let count = 0;
  for (const t of Array.isArray(trainings) ? trainings : []) {
    if (String(t?.sport || '').toLowerCase() !== sport) continue;
    count += 1;
    if (sport === 'bike') {
      const w = Number(t.avgPower ?? t.averagePower ?? t.average_watts);
      if (Number.isFinite(w) && w > 0 && (!best || w > best.value)) best = { value: w, training: t };
    } else if (sport === 'run') {
      const dist = getDist(t);
      const secs = getSecs(t);
      if (dist >= 3000 && secs > 0) {
        const pace = secs / (dist / 1000);
        if (!best || pace < best.value) best = { value: pace, training: t };
      }
    }
  }
  return { count, best };
}

export function TeaserStat({ value, label, headline, hint, color = 'var(--lc-brand-ink)' }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 14,
      background: 'var(--lc-fill-soft)', borderRadius: 14, padding: '12px 14px',
    }}>
      <div style={{ textAlign: 'center', minWidth: 56 }}>
        <div style={{ fontSize: 24, fontWeight: 800, color, lineHeight: 1, whiteSpace: 'nowrap' }}>
          {value}
        </div>
        <div style={{
          fontSize: 10, fontWeight: 700, color: 'var(--lc-text-400)', marginTop: 4,
          textTransform: 'uppercase', letterSpacing: '.05em',
        }}>
          {label}
        </div>
      </div>
      <div style={{ minWidth: 0 }}>
        {headline && <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--lc-ink)' }}>{headline}</div>}
        {hint && <div style={{ fontSize: 12, color: 'var(--lc-text-600)', lineHeight: 1.4, marginTop: 2 }}>{hint}</div>}
      </div>
    </div>
  );
}

const fmtDay = (date) => {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'short', year: 'numeric' });
};

const sportWord = (sport) => (sport === 'run' ? 'run' : sport === 'swim' ? 'swim' : 'bike');
// One whole sentence per sport: the sport word changes form in most languages.
const LIMIT_HINT = { bike: 'teasers.limitHintBike', run: 'teasers.limitHintRun', swim: 'teasers.limitHintSwim' };
const BENCH_EMPTY = { bike: 'teasers.benchEmptyBike', run: 'teasers.benchEmptyRun', swim: 'teasers.benchEmptySwim' };
const BENCH_HINT = { bike: 'teasers.benchHintBike', run: 'teasers.benchHintRun', swim: 'teasers.benchHintSwim' };

/** The free test quota, used up — with the threshold those tests produced. */
export function TestLimitTeaser({ testCount, limit, lt2Label, sport, testDate }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const hasLt2 = lt2Label && lt2Label !== '—';
  return (
    <TeaserStat
      value={`${testCount}/${limit}`}
      label={tr('teasers.freeTests')}
      headline={hasLt2 ? tr('teasers.yourLt2Value', { value: lt2Label }) : tr('teasers.allUsed')}
      hint={hasLt2
        ? tr(LIMIT_HINT[sportWord(sport)], { date: fmtDay(testDate) })
        : tr('teasers.limitHintNone')}
    />
  );
}

/** How long ago the selected test was, and what it measured then. */
export function SinceTestTeaser({ testDate, lt2Label }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const days = daysSince(testDate);
  if (days == null) return null;
  const hasLt2 = lt2Label && lt2Label !== '—';
  return (
    <TeaserStat
      value={days}
      label={tr('teasers.daysAgoLabel', { count: days })}
      headline={hasLt2 ? tr('teasers.lt2OnTestDay', { value: lt2Label }) : tr('teasers.yourLastTest')}
      hint={days >= 14
        ? tr('teasers.sinceMoved')
        : tr('teasers.sinceFresh')}
    />
  );
}

/** The athlete's own thresholds, before any comparison. */
export function BenchmarkTeaser({ lt1Label, lt2Label, sport }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const hasLt2 = lt2Label && lt2Label !== '—';
  if (!hasLt2) {
    return (
      <div style={{ fontSize: 13, color: 'var(--lc-text-500)', lineHeight: 1.45 }}>
        {tr(BENCH_EMPTY[sportWord(sport)])}
      </div>
    );
  }
  const hasLt1 = lt1Label && lt1Label !== '—';
  return (
    <TeaserStat
      value={lt2Label}
      label={tr('teasers.yourLt2')}
      headline={hasLt1 ? `LT1 ${lt1Label}` : null}
      hint={tr(BENCH_HINT[sportWord(sport)])}
    />
  );
}

/** One real number from the sessions the radar would be drawn from. */
export function PerformanceProfileTeaser({ sport, count, bestLabel, bestDate }) {
  const { t: tr } = useTranslation('nativeDashboard');
  if (!count) {
    return (
      <div style={{ fontSize: 13, color: 'var(--lc-text-500)', lineHeight: 1.45 }}>
        {tr('teasers.profileEmpty')}
      </div>
    );
  }
  const isRun = sport === 'run';
  return (
    <TeaserStat
      value={bestLabel || count}
      label={bestLabel ? (isRun ? tr('teasers.bestAvgPace') : tr('teasers.bestAvg')) : (isRun ? tr('teasers.runs') : tr('teasers.rides'))}
      headline={isRun ? tr('teasers.runsInView', { count }) : tr('teasers.ridesInView', { count })}
      hint={bestLabel
        ? (bestDate
          ? (isRun ? tr('teasers.bestHintRunDate', { date: fmtDay(bestDate) }) : tr('teasers.bestHintRideDate', { date: fmtDay(bestDate) }))
          : (isRun ? tr('teasers.bestHintRun') : tr('teasers.bestHintRide')))
        : tr('teasers.profileEnough')}
    />
  );
}
