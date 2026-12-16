/**
 * Laps share card, as columns or as a list. Column widths follow the in-app
 * laps chart (distance for run and swim, time for the bike), with the elevation
 * profile behind them and lactate above. `options` come from the share sheet.
 */

import React, { useMemo } from 'react';
import { fmtViewerPace, viewerPaceUnitLabel } from '../../../utils/viewerUnits';
import {
  ACT_W as W,
  ACT_H as H,
  ACT_FONT as FONT,
  ActivityShareBackground,
  ActivityShareHeader,
  sharePanel,
  shareText,
} from './activityShareChrome';
import {
  buildLapShareEntries,
  formatLapSize,
  formatLapValue,
  isEasyLap,
  lapShareBarColor,
  lapShareScales,
  layoutLapBars,
  resolveLapSport,
} from '../lapsShareModel';
import { getFixedT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import tc from '../../../i18n/content';

const tr = getFixedT('sharing');

const PANEL_X = 44;
const PANEL_PAD = 40;
const Y_AXIS_W = 92;
const LIST_MAX = 14;
const LACTATE = '#7C3AED';

function fmtDist(m) { return m ? `${(m / 1000).toFixed(2)} km` : '—'; }
function fmtDur(s) {
  if (!s) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h === 0 ? `${m} min` : `${h}h ${m}min`;
}
/** Rough width of a number in this font; close enough to decide whether it fits. */
const textW = (text, size) => String(text).length * size * 0.6;

/** Altitudes as { at: 0..1 along the activity, alt }, thinned to a light path. */
function elevationProfile(records, byDistance) {
  const pts = (Array.isArray(records) ? records : [])
    .map((r) => ({ alt: Number(r?.altitude ?? r?.elevation ?? r?.alt), dist: Number(r?.distance) }))
    .filter((p) => Number.isFinite(p.alt));
  if (pts.length < 8) return null;
  let lo = Infinity;
  let hi = -Infinity;
  pts.forEach((p) => { lo = Math.min(lo, p.alt); hi = Math.max(hi, p.alt); });
  // A few metres of drift is noise, not a profile.
  if (!(hi - lo > 5)) return null;
  const first = pts[0].dist;
  const length = pts[pts.length - 1].dist - first;
  const useDist = byDistance && length > 0 && pts.every((p) => Number.isFinite(p.dist));
  const step = Math.max(1, Math.floor(pts.length / 160));
  return pts
    .map((p, i) => ({ at: useDist ? (p.dist - first) / length : i / (pts.length - 1), h: (p.alt - lo) / (hi - lo) }))
    .filter((_, i) => i % step === 0 || i === pts.length - 1);
}

export default function LapsElevationLactateTemplate({
  activity = {},
  laps = [],
  records = [],
  accent = '#FC4C02',
  transparent = false,
  theme = 'dark',
  options = {},
}) {
  const {
    style = 'bars', metric: metricChoice = 'main', values = true, lactate = true,
    elevation = true, workOnly = false, tall = false,
  } = options;
  const { isSwim, isBike, isRun } = resolveLapSport(activity.sport);
  const isLight = theme === 'light';
  const strong = shareText(theme).fill;
  const quiet = transparent ? strong : shareText(theme, false, true).fill;
  const panel = sharePanel(theme, transparent);

  const entries = useMemo(() => {
    const all = buildLapShareEntries(laps, activity.sport, metricChoice);
    const work = workOnly ? all.filter((e) => !isEasyLap(e)) : all;
    return work.length ? work : all;
  }, [laps, activity.sport, metricChoice, workOnly]);
  const { active, chartFloor, minVal, maxVal } = useMemo(() => lapShareScales(entries), [entries]);
  const profile = useMemo(
    // The profile belongs to the whole activity: with laps left out it would not line up.
    () => (elevation && !isSwim && !workOnly ? elevationProfile(records, isRun) : null),
    [records, elevation, isSwim, isRun, workOnly],
  );
  const color = (e) => lapShareBarColor(e, { isSwim, minVal, maxVal });
  const share = (e) => (maxVal > chartFloor ? Math.max((e.value - chartFloor) / (maxVal - chartFloor), 0.07) : 0.5);

  const distance = Number(activity.distance || 0);
  const dur = Number(activity.movingTime || activity.moving_time || activity.duration || activity.elapsed_time || 0);
  const elev = Number(activity.totalElevationGain ?? activity.total_elevation_gain ?? activity.elevationGain ?? 0);
  const mps = Number(activity.averageSpeed || activity.average_speed || activity.avgSpeed || 0) || (distance / Math.max(1, dur));
  const title = activity.titleManual || activity.title || activity.name || '';

  const metric = active[0]?.metric || 'hr';
  const metricTitle = {
    power: `${tc('Power')} · W`,
    speed: `${tc('Pace')} · ${viewerPaceUnitLabel('run')}`,
    pace: `${tc('Pace')} · ${viewerPaceUnitLabel('swim')}`,
    hr: `${tc('Heart rate')} · bpm`,
  }[metric];

  const powers = entries.filter((e) => e.power > 0);
  const avgPower = powers.reduce((s, e) => s + e.power * e.duration, 0) / (powers.reduce((s, e) => s + e.duration, 0) || 1);
  let thirdStat;
  if (isBike && elev > 0) thirdStat = { label: 'Elevation', value: `${Math.round(elev).toLocaleString(getLocale('en'))} m` };
  else if (isBike && avgPower > 0) thirdStat = { label: 'Avg power', value: `${Math.round(avgPower)} W` };
  else if (isSwim) thirdStat = { label: 'Pace', value: mps ? fmtViewerPace(100 / mps, 'swim') : '—' };
  else thirdStat = { label: 'Pace', value: mps ? fmtViewerPace(1000 / mps, 'run') : '—' };

  const hasLactate = lactate && entries.some((e) => e.lactate != null);
  const isList = style === 'list';

  // ── list rows ────────────────────────────────────────────────────────────
  const listed = isList ? entries.filter((e) => !e.isPause) : [];
  const rows = listed.length > LIST_MAX ? listed.slice(0, LIST_MAX - 1) : listed;
  const rowH = rows.length > 9 ? 70 : 84;
  const showHr = metric !== 'hr' && rows.some((e) => e.hr > 0);

  // ── vertical layout: header, panel, stats, centred in what is left ───────
  const plotH = tall ? 700 : 400;
  const badgeRoom = !isList && hasLactate ? 64 : 0;
  const bodyH = isList
    ? 64 + rows.length * rowH + (listed.length > rows.length ? 50 : 0)
    : badgeRoom + plotH + 52;
  const panelH = 108 + bodyH + PANEL_PAD - 12;
  const STATS_H = 210;
  const panelY = 350 + Math.max(0, (H - 350 - 90 - panelH - STATS_H) * 0.42);
  const bodyY = panelY + 108;

  const plotX = PANEL_X + PANEL_PAD + Y_AXIS_W;
  const plotW = W - PANEL_X - PANEL_PAD - plotX;
  const plotTop = bodyY + badgeRoom;
  const baseline = plotTop + plotH;

  const bars = layoutLapBars(entries, plotW, activity.sport).map(({ x, w }, i) => {
    const entry = entries[i];
    const h = entry.isPause || !(entry.value > 0) ? 10 : Math.round(share(entry) * plotH);
    return { entry, x: plotX + x, w, h, y: baseline - h, r: Math.min(w / 2, h / 2, 20) };
  });

  // Lactate sits above its bar; neighbours too close together step up.
  const badges = [];
  if (hasLactate && !isList) {
    const fits = bars.filter((b) => b.entry.lactate != null);
    fits.forEach((b) => {
      const bw = 74;
      const x = Math.min(Math.max(b.x + b.w / 2 - bw / 2, plotX), plotX + plotW - bw);
      const hit = badges.some((o) => x < o.x + bw + 4);
      if (hit) return;
      badges.push({ x, w: bw, y: b.y - 56, value: b.entry.lactate.toFixed(1), key: b.entry.lapNumber });
    });
  }

  const labelStyle = (size, weight = 700, fill = strong) => ({ fontFamily: FONT, fontSize: size, fontWeight: weight, fill });
  let lastLabelEnd = -Infinity;

  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block' }}>
      <ActivityShareBackground transparent={transparent} theme={theme} />
      <ActivityShareHeader accent={accent} title={title} theme={theme} transparent={transparent} />

      <rect x={PANEL_X} y={panelY} width={W - PANEL_X * 2} height={panelH} rx="44" strokeWidth="2" {...panel} />
      <text x={PANEL_X + PANEL_PAD} y={panelY + 66} style={{ ...labelStyle(32, 800), letterSpacing: '0.08em' }}>
        {tr('laps.title')}
      </text>
      <text x={W - PANEL_X - PANEL_PAD} y={panelY + 66} textAnchor="end" style={labelStyle(30, 700, quiet)}>
        {metricTitle}
      </text>

      {!isList && (
        <>
          {[0, 0.5, 1].map((f) => {
            const y = plotTop + f * plotH;
            return (
              <g key={f}>
                <line x1={plotX} x2={plotX + plotW} y1={y} y2={y} stroke={isLight ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.20)'} strokeWidth="2" />
                <text x={plotX - 16} y={y + 10} textAnchor="end" style={labelStyle(28, 700, quiet)}>
                  {formatLapValue(maxVal - (maxVal - chartFloor) * f, metric)}
                </text>
              </g>
            );
          })}

          {/* Behind the bars and in the lower half: context, not the subject. */}
          {profile && (() => {
            const d = profile.map((p, i) => `${i ? 'L' : 'M'}${(plotX + p.at * plotW).toFixed(1)},${(baseline - p.h * plotH * 0.5).toFixed(1)}`).join(' ');
            return (
              <g>
                <path d={`${d} L${plotX + plotW},${baseline} L${plotX},${baseline} Z`} fill={isLight ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.20)'} />
                <path d={d} fill="none" stroke={isLight ? 'rgba(15,23,42,0.40)' : 'rgba(255,255,255,0.55)'} strokeWidth="3" strokeLinejoin="round" />
              </g>
            );
          })()}

          {bars.map((b, i) => {
            const text = values && !b.entry.isPause ? formatLapValue(b.entry.value, metric) : '';
            const flat = textW(text, 28) + 8 <= b.w && b.h >= 54;
            const upright = !flat && b.w >= 30 && b.h >= textW(text, 26) + 28;
            const cx = b.x + b.w / 2;
            const size = b.entry.isPause ? '' : formatLapSize(b.entry, activity.sport);
            const sizeW = textW(size, 24);
            const showSize = size && sizeW <= b.w + 14 && cx - sizeW / 2 > lastLabelEnd + 8;
            if (showSize) lastLabelEnd = cx + sizeW / 2;
            return (
              <g key={i}>
                <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={b.r} fill={color(b.entry)} />
                {text && flat && <text x={cx} y={b.y + 42} textAnchor="middle" style={labelStyle(28, 800, '#0A0E1A')}>{text}</text>}
                {text && upright && (
                  <text transform={`translate(${cx + 9}, ${b.y + 18}) rotate(-90)`} textAnchor="end" style={labelStyle(26, 800, '#0A0E1A')}>{text}</text>
                )}
                {showSize && <text x={cx} y={baseline + 40} textAnchor="middle" style={labelStyle(24, 700, quiet)}>{size}</text>}
              </g>
            );
          })}

          {badges.map((b) => (
            <g key={b.key}>
              <rect x={b.x} y={b.y} width={b.w} height="46" rx="23" fill={LACTATE} stroke="#fff" strokeWidth="2.5" />
              <text x={b.x + b.w / 2} y={b.y + 33} textAnchor="middle" style={labelStyle(28, 800, '#fff')}>{b.value}</text>
            </g>
          ))}
        </>
      )}

      {isList && (() => {
        const x0 = PANEL_X + PANEL_PAD;
        const x1 = W - PANEL_X - PANEL_PAD;
        const lacX = x1;
        const hrX = x1 - (hasLactate ? 130 : 0);
        const barX = x0 + 250;
        const barW = hrX - (showHr ? 120 : 0) - barX;
        return (
          <g>
            {showHr && <text x={hrX} y={bodyY + 24} textAnchor="end" style={labelStyle(24, 700, quiet)}>bpm</text>}
            {hasLactate && <text x={lacX} y={bodyY + 24} textAnchor="end" style={labelStyle(24, 700, quiet)}>mmol/l</text>}
            {rows.map((e, i) => {
              const y = bodyY + 44 + i * rowH;
              const mid = y + rowH / 2;
              const bh = rowH - 18;
              const w = Math.max(bh + 80, (0.35 + 0.65 * share(e)) * barW);
              return (
                <g key={i}>
                  <text x={x0} y={mid + 11} style={labelStyle(30, 800)}>{i + 1}</text>
                  <text x={barX - 22} y={mid + 10} textAnchor="end" style={labelStyle(28, 700, quiet)}>{formatLapSize(e, activity.sport)}</text>
                  <rect x={barX} y={mid - bh / 2} width={w} height={bh} rx={bh / 2} fill={e.value > 0 ? color(e) : '#8794AB'} />
                  <text x={barX + 26} y={mid + 12} style={labelStyle(34, 800, '#0A0E1A')}>{formatLapValue(e.value, metric) || '—'}</text>
                  {showHr && e.hr > 0 && <text x={hrX} y={mid + 11} textAnchor="end" style={labelStyle(30, 700)}>{Math.round(e.hr)}</text>}
                  {hasLactate && e.lactate != null && (
                    <>
                      <rect x={lacX - 92} y={mid - 25} width="92" height="50" rx="25" fill={LACTATE} />
                      <text x={lacX - 46} y={mid + 11} textAnchor="middle" style={labelStyle(30, 800, '#fff')}>{e.lactate.toFixed(1)}</text>
                    </>
                  )}
                </g>
              );
            })}
            {listed.length > rows.length && (
              <text x={W / 2} y={bodyY + 44 + rows.length * rowH + 40} textAnchor="middle" style={labelStyle(28, 700, quiet)}>
                {tr('more', { n: listed.length - rows.length })}
              </text>
            )}
          </g>
        );
      })()}

      <g transform={`translate(0, ${panelY + panelH + 90})`}>
        {[
          { label: 'Distance', value: fmtDist(distance) },
          { label: 'Time', value: fmtDur(dur) },
          thirdStat,
        ].map(({ label, value }, i) => (
          <g key={label} transform={`translate(${PANEL_X + ((W - PANEL_X * 2) / 3) * (i + 0.5)}, 0)`}>
            <text textAnchor="middle" style={{ ...labelStyle(28), letterSpacing: '0.05em', ...shareText(theme, transparent, true) }}>
              {tc(label).toUpperCase()}
            </text>
            <text y="62" textAnchor="middle" style={{ ...labelStyle(54, 800), ...shareText(theme, transparent) }}>
              {value}
            </text>
          </g>
        ))}
        {hasLactate && !isList && (
          <g transform={`translate(${W / 2}, 128)`}>
            <circle cx={-textW(tr('lacUnit'), 28) / 2 - 8} cy="-10" r="13" fill={LACTATE} stroke="#fff" strokeWidth="3" />
            <text x="16" textAnchor="middle" style={{ ...labelStyle(28), ...shareText(theme, transparent, true) }}>
              {tr('lacUnit')}
            </text>
          </g>
        )}
      </g>
    </svg>
  );
}
