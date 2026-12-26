/**
 * ReadinessSheet — what the morning readiness score is made of.
 *
 * Opens from the readiness page of the Home carousel. Each marker says what it
 * was, how it compares with the athlete's usual, how many points it scored and
 * how much of the score it carries; when a warning sign held the score down,
 * that is said first, because the parts alone would not add up. Tapping a
 * marker opens its own detail: the trend and the night for HRV, resting HR and
 * sleep, the form card for Form. All numbers come from buildMorningReadiness.
 */
import React from 'react';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import BottomSheet from '../shared/BottomSheet';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';
import tc from '../../i18n/content';
import { WELLNESS_SOURCE_NAMES } from '../../services/wellnessData';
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

export default function ReadinessSheet({ open, model, todayMetrics = {}, onClose, onOpenMetric, onOpenForm }) {
  const { t: tr } = useTranslation('nativeDashboard');
  if (!model) return null;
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
      return s('form', { fitness: Math.round(Number(todayMetrics?.fitness) || 0), fatigue: Math.round(Number(todayMetrics?.fatigue) || 0) });
    }
    if (m.key === 'sleep') return s('sleepGoal');
    if (m.base == null) return s('noBase');
    if (!m.deltaPct) return s('level', { base: m.base });
    return s(m.deltaPct > 0 ? 'above' : 'below', { pct: Math.abs(m.deltaPct), base: m.base });
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={tr('morning.title')} className="lc-themed">
      <div style={{ padding: '14px 20px 20px' }}>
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
            {night ? (
              <div style={{ fontSize: 12, color: 'var(--lc-text-500)', marginTop: 3 }}>
                {new Date(`${night.date}T00:00:00`).toLocaleDateString(getLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long' })}
              </div>
            ) : null}
          </div>
        </div>

        {cap ? (
          <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: 'rgba(245,158,11,.12)' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--lc-amber-ink)' }}>{s('capTitle', { limit: cap.limit })}</div>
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
            onClick={() => (m.key === 'form' ? onOpenForm?.() : onOpenMetric?.(m.key))}
          >
            {m.key === 'sleep' && nightText ? (
              <div style={{ fontSize: 12, color: 'var(--lc-text-700)', marginTop: 2 }}>{nightText}</div>
            ) : null}
          </Row>
        ))}
        {(model.missing || []).map((key) => (
          <Row key={key} name={s(`names.${key}`)} value="–" note={s('missing')} onClick={() => onOpenMetric?.(key)} />
        ))}

        <p style={{ fontSize: 12, color: 'var(--lc-text-500)', lineHeight: 1.5, margin: '14px 0 0' }}>{s('how')}</p>
      </div>
    </BottomSheet>
  );
}
