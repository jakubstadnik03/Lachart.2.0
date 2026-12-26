/**
 * ReadinessSlide — morning readiness as a page of the Home insights carousel,
 * right after today's coaching card.
 *
 * Same glass card and height as the pages beside it: a score ring, a short
 * verdict, today's intensity ceiling in the athlete's own watts or pace from
 * their lactate thresholds, and the markers behind the score. The model comes
 * from buildMorningReadiness (the page builds it, so a day with nothing to say
 * gets no empty page at all); this file only draws it.
 */
import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';
import { useCountUp } from '../../utils/liveMotion';

// Glass card, as WeeklySummaryCarousel and the Today slide draw it.
export const SLIDE_CARD = {
  background: 'rgba(var(--lc-glass-rgb),.65)',
  backdropFilter: 'blur(22px) saturate(170%)',
  WebkitBackdropFilter: 'blur(22px) saturate(170%)',
  border: '1px solid rgba(var(--lc-glass-rgb),.7)',
  boxShadow: 'var(--lc-card-shadow)',
  borderRadius: 18,
  padding: '10px 14px 12px',
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
};

export const SLIDE_BODY = {
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  marginTop: 7,
  padding: '6px 10px',
  borderRadius: 12,
  background: 'rgba(var(--lc-glass-rgb),.55)',
  border: '1px solid rgba(var(--lc-brand-rgb),.14)',
  minWidth: 0,
  overflow: 'hidden',
};

/** Ring gradient and text colour per band; a very low score reads red, like the Overreaching chip. */
export function bandColors(band, score) {
  if (band === 'ready') return { from: '#10B981', to: '#34D399', text: 'var(--lc-green-ink)' };
  if (band === 'steady') return { from: '#7C6CF0', to: '#A5B4FC', text: 'var(--lc-brand-ink)' };
  if (score < 35) return { from: '#EF4444', to: '#F97316', text: 'var(--lc-red-ink)' };
  return { from: '#F59E0B', to: '#F97316', text: 'var(--lc-amber-ink)' };
}

const TONE = { good: 'var(--lc-green-ink)', bad: 'var(--lc-red-ink)', neutral: 'var(--lc-text-500)' };

export function ScoreRing({ score, colors, size = 48 }) {
  const reduce = useReducedMotion();
  const stroke = 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gid = `nd-rs-${colors.from.slice(1)}`;
  const shown = useCountUp(score == null ? null : Math.round(score), { duration: 1000 });
  return (
    <div className={score == null ? undefined : 'lc-breathe'} style={{ position: 'relative', width: size, height: size, flexShrink: 0, borderRadius: '50%' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colors.from} />
            <stop offset="100%" stopColor={colors.to} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(var(--lc-brand-rgb),.16)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={`url(#${gid})`} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: reduce ? c * (1 - (score || 0) / 100) : c }}
          animate={{ strokeDashoffset: c * (1 - (score || 0) / 100) }}
          transition={{ duration: reduce ? 0 : 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
        />
      </svg>
      <div style={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 17, fontWeight: 800, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em',
      }}>
        {score == null ? '–' : shown}
      </div>
    </div>
  );
}

export function formatSleep(minutes) {
  const m = Math.round(Number(minutes) || 0);
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

/** "HRV 72 ▲13%  Tep 46  Spánek 7h55  Forma +6" — wraps to a second line rather than cut off, coloured where it matters. */
function MarkerLine({ markers, tr }) {
  if (!markers?.length) return null;
  return (
    <div style={{
      fontSize: 10.5, color: 'var(--lc-text-500)', marginTop: 3, lineHeight: 1.3,
      display: 'flex', flexWrap: 'wrap', columnGap: 7, rowGap: 1, fontVariantNumeric: 'tabular-nums',
    }}>
      {markers.map((m) => {
        const value = m.key === 'sleep' ? formatSleep(m.value)
          : m.key === 'form' ? `${m.value > 0 ? '+' : ''}${m.value}`
            : m.value;
        const delta = (m.key === 'hrv' || m.key === 'rhr') && m.deltaPct ? m.deltaPct : null;
        return (
          <span key={m.key} style={{ whiteSpace: 'nowrap' }}>
            {tr(`morning.short.${m.key}`)}{' '}
            <span style={{ fontWeight: 700, color: m.tone === 'neutral' ? 'var(--lc-ink)' : TONE[m.tone] }}>{value}</span>
            {delta ? (
              <span style={{ color: TONE[m.tone], fontWeight: 700 }}>
                {' '}{delta > 0 ? '▲' : '▼'}{Math.abs(delta)}%
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

export default function ReadinessSlide({ model, onOpenTesting = null, onOpen = null }) {
  const { t: tr } = useTranslation('nativeDashboard');
  if (!model) return null;
  const colors = bandColors(model.band, model.score);
  const { ceiling } = model;

  return (
    <div
      style={{ ...SLIDE_CARD, ...(onOpen ? { cursor: 'pointer', WebkitTapHighlightColor: 'transparent' } : null) }}
      role="group"
      aria-label={tr('morning.aria', { score: model.score })}
      // The whole card takes the tap; the chevron is the control a screen reader finds.
      onClick={onOpen || undefined}
    >
      {/* Header row, laid out like "Today" and "Performance Insights" next door */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span style={{
            width: 22, height: 22, borderRadius: 8, flexShrink: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: `${colors.from}1f`,
          }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: colors.from }} />
          </span>
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--lc-text-900)' }}>{tr('morning.title')}</span>
        </div>
        {!model.hasWearable ? (
          <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--lc-text-400)', whiteSpace: 'nowrap' }}>
            {tr('morning.loadOnly')}
          </span>
        ) : null}
        {onOpen ? (
          <button
            type="button"
            aria-label={tr('morning.sheet.open')}
            onClick={(e) => { e.stopPropagation(); onOpen(); }}
            style={{
              marginLeft: model.hasWearable ? 'auto' : 0, width: 28, height: 28, marginTop: -4, marginBottom: -4, padding: 0, border: 0, background: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', flexShrink: 0,
            }}
          >
            <ChevronRightIcon width={16} height={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div style={SLIDE_BODY}>
        <ScoreRing score={model.score} colors={colors} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.2, color: colors.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {tr(`morning.band.${model.band}`)}
          </div>
          {ceiling ? (
            <div style={{ fontSize: 11.5, color: 'var(--lc-text-700)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {tr(`morning.ceiling.${ceiling.band}`, { sport: tr(`morning.sport.${ceiling.sport}`), threshold: ceiling.threshold })}{' '}
              <span style={{ fontWeight: 800, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' }}>{ceiling.value}</span>
            </div>
          ) : !model.hasZones && onOpenTesting ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onOpenTesting(); }}
              style={{
                display: 'block', padding: 0, marginTop: 3, border: 0, background: 'none', fontFamily: 'inherit',
                fontSize: 12, fontWeight: 700, color: 'var(--lc-brand-ink)', cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
              }}
            >
              {tr('morning.noZones')}
            </button>
          ) : null}
          {/* Form has its own page next door; keep it only when nothing else is measured. */}
          <MarkerLine markers={model.markers?.some((m) => m.key !== 'form') ? model.markers.filter((m) => m.key !== 'form') : model.markers} tr={tr} />
        </div>
      </div>
    </div>
  );
}
