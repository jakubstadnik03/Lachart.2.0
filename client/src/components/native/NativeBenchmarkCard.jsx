/**
 * NativeBenchmarkCard — mobile-optimised Community Benchmark for the native
 * testing page. Same data source as the desktop PopulationInsights
 * (/test/population-stats — real lactate tests, one per athlete per sport)
 * but rendered as compact hand-drawn SVG histograms instead of recharts, to
 * match the native page style and keep the chunk light.
 */
import React, { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import { GlassCard, SectionTitle } from './shared/Tiles';
import { fmtViewerPace } from '../../utils/viewerUnits';
import { useTranslation } from '../../i18n';

// Whole sentences per sport: the sport word changes form in most languages.
const INSUFFICIENT_KEY = { bike: 'benchmark.insufficientBike', run: 'benchmark.insufficientRun', swim: 'benchmark.insufficientSwim' };

const C = {
  primary: 'var(--lc-brand-ink-2)',
  red: '#E05347',
  green: '#4BA87D',
  blue: '#599FD0',
  text: 'var(--lc-navy-text)',
  lighter: 'var(--lc-navy-muted)',
  grey: 'var(--lc-text-400)',
};

function fmtPace(sec, sport) {
  if (!sec || sec <= 0) return '—';
  return fmtViewerPace(sec, sport);
}

// Empirical percentile via quartile-based piecewise interpolation (same as web)
function empiricalPercentile(value, stat) {
  if (value == null || !stat) return null;
  const { min, max, p25, median: med, p75 } = stat;
  if (!Number.isFinite(value) || !Number.isFinite(min)) return null;
  if (value <= min) return 1;
  if (value >= max) return 99;
  const segs = [[min, 0], [p25, 25], [med, 50], [p75, 75], [max, 100]];
  for (let i = 0; i < segs.length - 1; i++) {
    const [x0, p0] = segs[i];
    const [x1, p1] = segs[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (x1 - x0) > 0 ? (value - x0) / (x1 - x0) : 0;
      return Math.round(p0 + t * (p1 - p0));
    }
  }
  return 50;
}

/** rank = share of athletes you beat (pace/ratio invert: lower value = better) */
function rankLabel(rank, t) {
  if (rank == null) return null;
  if (rank >= 90) return { label: t('benchmark.top', { pct: Math.max(1, 100 - rank) }), color: C.green };
  if (rank >= 70) return { label: t('benchmark.top', { pct: 100 - rank }), color: C.blue };
  return { label: t('benchmark.betterThan', { pct: rank }), color: rank >= 40 ? C.primary : C.lighter };
}

// ─── Compact histogram block ─────────────────────────────────────────────────

function MetricBlock({ title, stat, refVal, fmt, lowerIsBetter = false }) {
  const { t } = useTranslation('nativeDashboard');
  if (!stat || !stat.count) return null;
  const dist = stat.distribution || [];
  const maxBin = Math.max(...dist, 1);
  const span = stat.max - stat.min || 1;
  const hasRef = refVal != null && Number.isFinite(refVal);
  const pct = hasRef ? empiricalPercentile(refVal, stat) : null;
  const rank = pct == null ? null : (lowerIsBetter ? 100 - pct : pct);
  const badge = rankLabel(rank, t);
  const refX = hasRef
    ? Math.min(99, Math.max(1, ((refVal - stat.min) / span) * 100))
    : null;

  const H = 44;
  const barW = 100 / dist.length;

  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 5 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: C.text }}>{title}</span>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          {hasRef && (
            <span style={{ fontSize: 11, fontWeight: 700, color: C.red }}>{fmt(refVal)}</span>
          )}
          {badge && (
            <span style={{
              fontSize: 9.5, fontWeight: 700, color: badge.color,
              background: `${badge.color}16`, padding: '2px 7px', borderRadius: 999,
            }}>
              {badge.label}
            </span>
          )}
        </span>
      </div>

      <svg
        viewBox={`0 0 100 ${H}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height: H, display: 'block' }}
      >
        {dist.map((v, i) => {
          const h = (v / maxBin) * (H - 4);
          return (
            <rect
              key={i}
              x={i * barW + 0.4}
              y={H - h}
              width={barW - 0.8}
              height={Math.max(h, 0.5)}
              rx={0.8}
              fill={C.primary}
              opacity={0.55}
            />
          );
        })}
        {refX != null && (
          <line x1={refX} y1={0} x2={refX} y2={H} stroke={C.red} strokeWidth={1.2} strokeDasharray="3 2" />
        )}
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3, fontSize: 9, color: C.grey }}>
        <span>{fmt(stat.min)}</span>
        <span style={{ color: C.primary, fontWeight: 600 }}>{t('benchmark.median', { value: fmt(stat.median) })}</span>
        <span>{fmt(stat.max)}</span>
      </div>
    </div>
  );
}

// ─── Main card ───────────────────────────────────────────────────────────────

export default function NativeBenchmarkCard({ athleteId, sport, user }) {
  const { t } = useTranslation('nativeDashboard');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const isSelf = !athleteId || String(athleteId) === String(user?._id || user?.id || '');
  const [gender, setGender] = useState(
    isSelf && ['male', 'female'].includes(user?.gender) ? user.gender : 'all'
  );

  const load = useCallback(async () => {
    if (!athleteId || !['bike', 'run', 'swim'].includes(sport)) return;
    setLoading(true);
    try {
      const res = await api.get('/test/population-stats', {
        params: { gender, sport, athleteId },
      });
      setStats(res.data);
    } catch (e) {
      console.error('Benchmark load error:', e);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, [athleteId, sport, gender]);

  useEffect(() => { load(); }, [load]);

  if (!['bike', 'run', 'swim'].includes(sport)) return null;

  const s = stats?.[sport];
  const insufficient = s?.insufficient === true;
  const n = s?.sampleSize
    ?? (s ? Math.max(s.lt1?.count || 0, s.lt2?.count || 0) : 0);
  const av = stats?.athlete;
  const isPaceSport = sport !== 'bike';
  const sportLabel = sport === 'bike' ? t('common:sports.bike') : sport === 'run' ? t('common:sports.run') : t('common:sports.swim');

  // Bike prefers W/kg when the population has it; falls back to absolute W.
  const useWkg = sport === 'bike' && s?.lt2Wkg?.count > 0;
  const fmtVal = isPaceSport
    ? (v) => fmtPace(v, sport === 'swim' ? 'swim' : 'run')
    : useWkg
      ? (v) => `${Number(v).toFixed(2)} W/kg`
      : (v) => `${Math.round(v)} W`;

  return (
    <GlassCard>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
        <SectionTitle>{t('benchmark.title')}</SectionTitle>
        {/* Gender segment */}
        <div style={{ display: 'flex', borderRadius: 9, overflow: 'hidden', border: '1px solid var(--lc-line-200)' }}>
          {[['all', t('benchmark.all')], ['male', '♂'], ['female', '♀']].map(([g, label]) => (
            <button
              key={g}
              onClick={() => setGender(g)}
              style={{
                padding: '4px 10px', fontSize: 10.5, fontWeight: 700, border: 'none',
                background: gender === g ? '#767EB5' : 'var(--lc-fill-50)',
                color: gender === g ? '#fff' : C.lighter,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 10, color: C.grey, marginBottom: 10 }}>
        {loading
          ? t('common:status.loading')
          : n > 0
            ? t('benchmark.subtitleCount', { sport: sportLabel, count: n })
            : t('benchmark.subtitle', { sport: sportLabel })}
      </div>

      {loading && (
        <div style={{ padding: '14px 0', textAlign: 'center', fontSize: 11, color: C.lighter }}>
          {t('benchmark.loading')}
        </div>
      )}

      {!loading && insufficient && (
        <div style={{ padding: '10px 0 4px', textAlign: 'center' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--lc-text-500)' }}>{t('benchmark.notEnough')}</div>
          <div style={{ fontSize: 10.5, color: C.grey, marginTop: 3 }}>
            {t(INSUFFICIENT_KEY[sport === 'bike' ? 'bike' : sport === 'run' ? 'run' : 'swim'], { count: Number(n) || 0, min: stats?.minSampleSize || 10 })}
          </div>
        </div>
      )}

      {!loading && !insufficient && (!s || n === 0) && (
        <div style={{ padding: '10px 0 4px', textAlign: 'center', fontSize: 11, color: C.grey }}>
          {t('benchmark.pending')}
        </div>
      )}

      {!loading && !insufficient && s && n > 0 && (
        <div>
          <MetricBlock
            title={`${t('benchmark.lt2Title')}${useWkg ? ' (W/kg)' : ''}`}
            stat={useWkg ? s.lt2Wkg : s.lt2}
            refVal={useWkg ? av?.lt2Wkg : av?.lt2}
            fmt={fmtVal}
            lowerIsBetter={isPaceSport}
          />
          <MetricBlock
            title={`${t('benchmark.lt1Title')}${useWkg ? ' (W/kg)' : ''}`}
            stat={useWkg ? s.lt1Wkg : s.lt1}
            refVal={useWkg ? av?.lt1Wkg : av?.lt1}
            fmt={fmtVal}
            lowerIsBetter={isPaceSport}
          />
          <MetricBlock
            title={t('benchmark.ratioTitle')}
            stat={s.lt1Lt2Ratio}
            refVal={av?.ratio}
            fmt={(v) => `${(v * 100).toFixed(0)}%`}
          />
          {!av && (
            <div style={{ fontSize: 9.5, color: C.grey, textAlign: 'center', marginTop: 2 }}>
              {t('benchmark.saveTest')}
            </div>
          )}
        </div>
      )}
    </GlassCard>
  );
}
