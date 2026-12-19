/**
 * LastSessionSlide — the latest session, judged in the athlete's own lactate
 * zones: what the plan asked for, how the time actually split below LT1,
 * between LT1 and LT2 and above LT2, and a 0–100 score for how well the two
 * matched. A page of the Home carousel, after Today and Readiness.
 *
 * Time in zones comes from the per-second traces the server already reads
 * for the zone cards (GET /api/timeline/zones, one day, one sport), so the
 * split is the session as ridden, not lap averages.
 *
 * Everything else is buildSessionVerdict; this file draws it.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { getTimelineZones } from '../../services/api';
import { buildSessionVerdict, formatMinutes } from '../../utils/sessionVerdict';
import { useTranslation } from '../../i18n';
import { ScoreRing, SLIDE_BODY, SLIDE_CARD } from './ReadinessSlide';

const SPLIT_COLOR = { below: '#10B981', between: '#F59E0B', above: '#EF4444' };

const BAND = {
  onPlan:  { from: '#10B981', to: '#34D399', text: 'var(--lc-green-ink)', bg: 'var(--lc-green-tint)' },
  good:    { from: '#7C6CF0', to: '#A5B4FC', text: 'var(--lc-brand-ink)', bg: 'var(--lc-brand-tint)' },
  partial: { from: '#F59E0B', to: '#F97316', text: 'var(--lc-amber-ink)', bg: 'var(--lc-amber-tint)' },
  off:     { from: '#EF4444', to: '#F97316', text: 'var(--lc-red-ink)', bg: 'var(--lc-red-tint)' },
  none:    { from: '#CBD5E1', to: '#CBD5E1', text: 'var(--lc-text-500)', bg: 'var(--lc-fill-100)' },
};

function SplitBar({ split }) {
  const total = split.below + split.between + split.above;
  return (
    <div style={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 5, background: 'rgba(var(--lc-brand-rgb),.14)' }}>
      {['below', 'between', 'above'].map((k) => (split[k] > 0 ? (
        <div key={k} style={{ width: `${(split[k] / total) * 100}%`, background: SPLIT_COLOR[k] }} />
      ) : null))}
    </div>
  );
}

export default function LastSessionSlide({ session, athleteId = null }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const [zones, setZones] = useState(null);

  const sessionKey = session ? `${session.dayKey}|${session.sport}|${session.activity?._id || session.activity?.id || ''}` : '';
  useEffect(() => {
    if (!session) return undefined;
    let cancelled = false;
    setZones(null);
    getTimelineZones(athleteId, session.dayKey, session.dayKey, session.sport, 'power')
      .then((res) => {
        if (cancelled) return;
        const day = (res?.days || []).find((d) => d.date === session.dayKey);
        setZones(day?.zones || null);
      })
      .catch(() => { if (!cancelled) setZones(null); });
    return () => { cancelled = true; };
    // sessionKey stands in for the session object, which is rebuilt on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, athleteId]);

  const v = useMemo(
    () => (session ? buildSessionVerdict({ activity: session.activity, plan: session.plan, zones }) : null),
    [session, zones],
  );
  if (!session || !v) return null;

  const band = BAND[v.band || 'none'];
  const title = session.activity?.title || tr(`morning.sport.${session.sport}`);

  let planLine;
  if (v.intent === 'test') planLine = tr('session.plan.test');
  else if (v.intent && v.plannedSec) planLine = tr(`session.plan.${v.intent}`, { dur: formatMinutes(v.plannedSec) });
  else planLine = tr('session.plan.none', { dur: formatMinutes(v.actualSec) });

  const doneLine = v.split
    ? ['below', 'between', 'above']
      .filter((k) => v.split[k] >= 60)
      .map((k) => tr(`session.done.${k}`, { dur: formatMinutes(v.split[k]) }))
      .join(' · ')
    : tr('session.noZones');

  return (
    <div style={SLIDE_CARD} role="group" aria-label={tr('session.aria', { title, score: v.score ?? '–' })}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span style={{
            width: 22, height: 22, borderRadius: 8, flexShrink: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: `${band.from}24`,
          }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: band.from }} />
          </span>
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--lc-text-900)', whiteSpace: 'nowrap' }}>
            {tr('session.title')}
          </span>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--lc-text-400)', whiteSpace: 'nowrap' }}>
            {tr(`session.when.${session.when}`)}
          </span>
        </div>
        {v.band ? (
          <span style={{
            fontSize: 11, fontWeight: 700, color: band.text, background: band.bg, borderRadius: 999,
            padding: '3px 9px', whiteSpace: 'nowrap',
          }}>
            {tr(`session.band.${v.band}`)}
          </span>
        ) : null}
      </div>

      <div style={SLIDE_BODY}>
        <ScoreRing score={v.score} colors={band} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--lc-ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {title}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--lc-text-500)', marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {planLine}
          </div>
          {v.split ? <SplitBar split={v.split} /> : null}
          <div style={{
            fontSize: 11, color: 'var(--lc-text-700)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden',
            textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums',
          }}>
            {doneLine}
          </div>
        </div>
      </div>
    </div>
  );
}
