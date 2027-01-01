/**
 * ReadinessSheet — what the morning readiness score is made of.
 *
 * Opens from the readiness page of the Home carousel. Each marker says what it
 * was, how it compares with the athlete's usual, how many points it scored and
 * how much of the score it carries; when a warning sign held the score down,
 * that is said first, because the parts alone would not add up. Tapping a
 * marker opens its own detail: the trend and the night for HRV, resting HR and
 * sleep, the form card for Form. All numbers come from buildMorningReadiness.
 *
 * The strip on top goes back through the days: tap one, use the arrows, or
 * swipe the sheet sideways. Days nobody measured anything on are skipped.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import BottomSheet from '../shared/BottomSheet';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';
import tc from '../../i18n/content';
import { WELLNESS_SOURCE_NAMES } from '../../services/wellnessData';
import { localCalendarDateKey } from '../../utils/calendarDateKeys';
import { haptic } from '../../utils/haptics';
import { SCORE_BANDS } from '../../utils/morningReadiness';
import { ScoreRing, bandColors, formatSleep } from './ReadinessSlide';

const FIELD = { hrv: 'hrvMs', rhr: 'restingHeartRate', sleep: 'sleepMinutes' };
const UNIT = { hrv: 'ms', rhr: 'bpm', sleep: '', form: '' };

const barColor = (points) => {
  if (points >= SCORE_BANDS.ready) return '#10B981';
  return points >= SCORE_BANDS.steady ? '#7C6CF0' : '#F59E0B';
};

function Row({ name, value, unit, note, points = null, share = null, source = null, children = null, onClick }) {
  const { t: tr } = useTranslation('nativeDashboard');
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '12px 0', border: 0,
        borderTop: '1px solid rgba(var(--lc-ink-rgb),.08)', background: 'none', fontFamily: 'inherit', cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--lc-text-700)', flex: 1, minWidth: 0 }}>{name}</span>
          <span style={{ fontSize: 17, fontWeight: 800, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' }}>
            {value}{unit ? <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--lc-text-500)' }}> {unit}</span> : null}
          </span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--lc-text-500)', marginTop: 2, lineHeight: 1.35 }}>
          {[note, source].filter(Boolean).join(' · ')}
        </div>
        {children}
        {points != null ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 }}>
            <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'rgba(var(--lc-ink-rgb),.08)', overflow: 'hidden' }}>
              <div style={{ width: `${points}%`, height: '100%', borderRadius: 3, background: barColor(points) }} />
            </div>
            <span style={{ fontSize: 11.5, color: 'var(--lc-text-500)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              <span style={{ fontWeight: 800, color: 'var(--lc-ink)' }}>{points}</span>/100 · {tr('morning.sheet.share', { pct: Math.round(share * 100) })}
            </span>
          </div>
        ) : null}
      </div>
      <ChevronRightIcon width={16} height={16} aria-hidden="true" style={{ color: 'var(--lc-text-400)', flexShrink: 0 }} />
    </button>
  );
}

const dateOf = (key) => new Date(`${key}T00:00:00`);
const longDate = (key) => dateOf(key).toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' });

const DAY_W = 44;
const BAR_H = 40;

/** One bar per day, today at the right end, scrolled back by hand. */
function DayStrip({ days, selected, onSelect }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const strip = useRef(null);
  const settled = useRef(false);
  const index = days.findIndex((d) => d.date === selected);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!el || index < 0) return;
    const left = index * DAY_W - (el.clientWidth - DAY_W) / 2;
    // Jump on opening and when the history arrives; glide when a day is picked.
    if (settled.current && el.scrollTo) el.scrollTo({ left, behavior: 'smooth' });
    else el.scrollLeft = left;
    settled.current = days.length > 1;
  }, [index, days.length]);

  return (
    <div ref={strip} data-day-strip="" style={{ display: 'flex', overflowX: 'auto', margin: '0 -20px', padding: '0 20px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
      {days.map(({ date, model }) => {
        const on = date === selected;
        const d = dateOf(date);
        return (
          <button
            key={date}
            type="button"
            disabled={!model}
            aria-pressed={on}
            aria-label={`${longDate(date)}, ${model ? tr('morning.aria', { score: model.score }) : tr('morning.sheet.noData')}`}
            onClick={() => onSelect(date)}
            style={{
              flex: `0 0 ${DAY_W}px`, padding: '6px 0', border: 0, borderRadius: 12, fontFamily: 'inherit', cursor: model ? 'pointer' : 'default',
              background: on ? 'rgba(var(--lc-brand-rgb),.14)' : 'none', WebkitTapHighlightColor: 'transparent',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', height: BAR_H }}>
              <span style={{
                width: 14, borderRadius: 4, height: model ? Math.max(4, (model.score / 100) * BAR_H) : 3,
                background: model ? bandColors(model.band, model.score).from : 'rgba(var(--lc-ink-rgb),.12)', opacity: on || !model ? 1 : 0.6,
              }} />
            </span>
            <span style={{ display: 'block', marginTop: 5, fontSize: 10.5, lineHeight: 1.2, color: 'var(--lc-text-500)' }}>
              {d.toLocaleDateString(getLocale('en-GB'), { weekday: 'short' })}
            </span>
            <span style={{ display: 'block', fontSize: 13, lineHeight: 1.25, fontWeight: on ? 800 : 600, color: model ? 'var(--lc-ink)' : 'var(--lc-text-400)' }}>{d.getDate()}</span>
          </button>
        );
      })}
    </div>
  );
}

function Arrow({ label, onClick, disabled, children }) {
  return (
    <button
      type="button" aria-label={label} onClick={onClick} disabled={disabled}
      style={{
        width: 44, height: 44, flexShrink: 0, display: 'grid', placeItems: 'center', border: 0, background: 'none', padding: 0,
        color: 'var(--lc-text-700)', opacity: disabled ? 0.25 : 1, cursor: disabled ? 'default' : 'pointer', WebkitTapHighlightColor: 'transparent',
      }}
    >
      {children}
    </button>
  );
}

/**
 * @param {object} model          today
 * @param {Array}  history        buildReadinessHistory(): the days before today, oldest first
 * @param {Function} onOpenMetric (metric, date|null)
 */
export default function ReadinessSheet({ open, model: todayModel, todayMetrics = {}, history = [], onClose, onOpenMetric, onOpenForm }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const todayKey = localCalendarDateKey(new Date());
  const [picked, setPicked] = useState(null); // null = today
  useEffect(() => { if (open) setPicked(null); }, [open]);
  const touch = useRef(null);

  const days = useMemo(() => {
    // Empty days before the first measured one are not history.
    const first = history.findIndex((d) => d.model);
    return [...(first < 0 ? [] : history.slice(first)), { date: todayKey, metrics: todayMetrics, model: todayModel }];
  }, [history, todayKey, todayMetrics, todayModel]);

  if (!todayModel) return null;
  const past = picked ? days.find((d) => d.date === picked && d.model) : null;
  const day = past || days[days.length - 1];
  const { model, metrics } = day;
  const isToday = !past;
  const at = days.indexOf(day);
  const before = days.slice(0, at).reverse().find((d) => d.model);
  const after = days.slice(at + 1).find((d) => d.model);
  const go = (target) => {
    if (!target) return;
    haptic('light');
    setPicked(target.date === todayKey ? null : target.date);
  };
  const onTouchStart = (e) => {
    const p = e.touches[0];
    touch.current = e.touches.length === 1 && !e.target.closest('[data-day-strip]') ? { x: p.clientX, y: p.clientY } : null;
  };
  const onTouchEnd = (e) => {
    const from = touch.current;
    touch.current = null;
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(dx > 0 ? before : after);
  };

  const { ceiling, cap, night } = model;
  const colors = bandColors(model.band, model.score);
  const s = (key, opts) => tr(`morning.sheet.${key}`, opts);
  const sourceOf = (key) => WELLNESS_SOURCE_NAMES[night?.sources?.[FIELD[key]]] || null;

  // Last night in one line: the watch's own score, deep sleep and REM.
  const stage = (label, minutes) => (minutes > 0 ? `${tc(label)} ${formatSleep(minutes)}` : null);
  const nightText = [
    night?.sleepScore ? `${WELLNESS_SOURCE_NAMES[night.sources?.sleepScore] || 'Garmin'} ${s('sleepScore', { score: night.sleepScore })}` : null,
    stage('Deep', night?.sleepStages?.deepMin),
    stage('REM', night?.sleepStages?.remMin),
  ].filter(Boolean).join(' · ');

  const noteFor = (m) => {
    if (m.key === 'form') {
      return s('form', { fitness: Math.round(Number(metrics?.fitness) || 0), fatigue: Math.round(Number(metrics?.fatigue) || 0) });
    }
    if (m.key === 'sleep') return s('sleepGoal');
    if (m.base == null) return s('noBase');
    if (!m.deltaPct) return s('level', { base: m.base });
    return s(m.deltaPct > 0 ? 'above' : 'below', { pct: Math.abs(m.deltaPct), base: m.base });
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={tr('morning.title')} className="lc-themed">
      <div
        // One height for every day, so the arrows stay under the thumb.
        style={{ padding: '10px 20px 20px', boxSizing: 'border-box', minHeight: days.length > 1 ? 'min(690px, 78vh)' : undefined }}
        onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null; }}>
        {days.length > 1 ? (
          <>
            <DayStrip days={days} selected={day.date} onSelect={(date) => go(days.find((d) => d.date === date))} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '4px -12px 6px' }}>
              <Arrow label={s('prevDay')} onClick={() => go(before)} disabled={!before}><ChevronLeftIcon width={18} height={18} aria-hidden="true" /></Arrow>
              <div aria-live="polite" style={{ fontSize: 14, fontWeight: 700, color: 'var(--lc-ink)', textAlign: 'center' }}>{longDate(day.date)}</div>
              <Arrow label={s('nextDay')} onClick={() => go(after)} disabled={!after}><ChevronRightIcon width={18} height={18} aria-hidden="true" /></Arrow>
            </div>
          </>
        ) : null}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <ScoreRing score={model.score} colors={colors} size={68} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 800, color: colors.text, lineHeight: 1.2 }}>{tr(`morning.band.${model.band}`)}</div>
            {ceiling ? (
              <div style={{ fontSize: 13, color: 'var(--lc-text-700)', marginTop: 3 }}>
                {tr(`morning.ceiling.${ceiling.band}`, { sport: tr(`morning.sport.${ceiling.sport}`), threshold: ceiling.threshold })}{' '}
                <span style={{ fontWeight: 800, color: 'var(--lc-ink)' }}>{ceiling.value}</span>
              </div>
            ) : null}
            {night && (days.length === 1 || night.date !== day.date) ? (
              <div style={{ fontSize: 12, color: 'var(--lc-text-500)', marginTop: 3 }}>
                {longDate(night.date)}
              </div>
            ) : null}
          </div>
        </div>

        {cap ? (
          <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: 'rgba(245,158,11,.12)' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--lc-amber-ink)' }}>{s(isToday ? 'capTitle' : 'capTitlePast', { limit: cap.limit })}</div>
            <div style={{ fontSize: 12.5, color: 'var(--lc-text-700)', marginTop: 2, lineHeight: 1.4 }}>
              {s('capBody', { raw: model.rawScore, reasons: cap.reasons.join(', ') })}
            </div>
          </div>
        ) : null}

        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-500)', margin: '18px 0 8px' }}>{s('made')}</div>
        {model.markers.map((m) => (
          <Row
            key={m.key}
            name={s(`names.${m.key}`)}
            value={m.key === 'sleep' ? formatSleep(m.value) : m.key === 'form' && m.value > 0 ? `+${m.value}` : m.value}
            unit={UNIT[m.key]}
            note={noteFor(m)}
            source={sourceOf(m.key)}
            points={m.points}
            share={m.share}
            onClick={() => (m.key === 'form' ? onOpenForm?.() : onOpenMetric?.(m.key, past?.date || null))}
          >
            {m.key === 'sleep' && nightText ? (
              <div style={{ fontSize: 12, color: 'var(--lc-text-700)', marginTop: 2 }}>{nightText}</div>
            ) : null}
          </Row>
        ))}
        {(model.missing || []).map((key) => (
          <Row key={key} name={s(`names.${key}`)} value="–" note={s(isToday ? 'missing' : 'missingPast')} onClick={() => onOpenMetric?.(key, past?.date || null)} />
        ))}

        <p style={{ fontSize: 12, color: 'var(--lc-text-500)', lineHeight: 1.5, margin: '14px 0 0' }}>{s('how')}</p>
      </div>
    </BottomSheet>
  );
}
