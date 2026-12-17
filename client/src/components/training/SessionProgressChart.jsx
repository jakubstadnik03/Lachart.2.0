/**
 * SessionProgressChart — shared component extracted from NativeTrainingPage.
 *
 * Shows all sessions as a cluster-bar chart (one cluster per session, one bar
 * per lap). Older sessions left, newest right. Bars are coloured by lap type
 * (warmup amber, cooldown sky, recovery gray, work → per-session purple shade,
 * lactate-annotated work → violet).
 *
 * Props:
 *   sessions      – array of training/activity objects (same shape as what
 *                   getSimilarActivities returns, or raw trainings from the
 *                   Training collection). Each must have at least:
 *                   { id/_id, results|laps, sport, date/startDate }
 *   metric        – 'power' | 'heartRate' | 'lactate' | 'RPE'
 *   sport         – 'bike' | 'run' | 'swim'
 *   highlightId   – session id string to highlight (all others dimmed)
 *   onSessionTap  – (session) => void — called when user taps "Open" in info strip
 *   onEditSession – (session) => void — called when user taps "Edit" in info strip
 *   hideWarmCool  – boolean — strip warm-up / cool-down laps from chart
 */

import React, { useState, useMemo, useRef, useEffect } from 'react';
import useElementWidth from '../../hooks/useElementWidth';
import { classifyLaps } from '../../utils/lapClassify';
import { fmtViewerPace, viewerUnitSystem } from '../../utils/viewerUnits';
import { formatDistance } from '../../utils/unitsConverter';
import { getFixedT, useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

const tr = getFixedT('training');

// ─── helpers (mirrored from NativeTrainingPage) ───────────────────────────────

function parseResultDurationSec(r) {
  if (!r) return 0;
  if (r.durationSeconds > 0) return r.durationSeconds;
  if (r.durationType === 'distance') {
    const distM = Number(r.distanceMeters || r.distance || r.duration) || 0;
    if (distM > 0) {
      let paceSec = 0;
      const p = r.power;
      if (typeof p === 'string') {
        const mmss = p.trim().match(/^(\d+):(\d{2})$/);
        if (mmss) paceSec = Number(mmss[1]) * 60 + Number(mmss[2]);
        else if (/^\d+(\.\d+)?$/.test(p.trim())) paceSec = Number(p);
      } else if (typeof p === 'number') {
        paceSec = p;
      }
      if (paceSec > 0) return (distM / 1000) * paceSec;
      return distM;
    }
  }
  if (r.durationType === 'time' && typeof r.duration === 'number' && r.duration > 0) return r.duration;
  if (typeof r.duration === 'string') {
    const parts = r.duration.split(':');
    if (parts.length === 2) return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    if (parts.length === 3) return parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseInt(parts[2], 10);
  }
  if (typeof r.duration === 'number' && r.duration > 0) return r.duration;
  // Strava lap fields
  const dur = Number(r.elapsed_time || r.totalElapsedTime || r.moving_time || 0);
  if (dur > 0) return dur;
  return 0;
}

function getIntervals(t) {
  if (!t) return [];
  if (Array.isArray(t.results) && t.results.length > 0) return t.results;
  if (Array.isArray(t.laps)    && t.laps.length    > 0) return t.laps;
  return [];
}

function activityKey(a) {
  if (!a) return '';
  return String(a.stravaId || a._id || a.id || '');
}

function getDate(a) {
  if (!a) return new Date(0);
  return new Date(a.date || a.startDate || a.timestamp || 0);
}

// Per-metric colour ramps: light (oldest session) → saturated (newest).
// Power=violet, HR=red, Lactate=amber, RPE=green.
const METRIC_RAMP = {
  power:     [[196, 181, 253], [109,  88, 217]], // violet
  heartRate: [[254, 202, 202], [185,  28,  28]], // red
  lactate:   [[253, 230, 138], [180,  83,   9]], // amber
  RPE:       [[187, 247, 208], [ 22, 101,  52]], // green
};

function sessionShade(idx, total, metric = 'power') {
  const t = total <= 1 ? 1 : idx / (total - 1);
  const lerp = (a, b) => Math.round(a + (b - a) * t);
  const [lo, hi] = METRIC_RAMP[metric] || METRIC_RAMP.power;
  return `rgb(${lerp(lo[0], hi[0])},${lerp(lo[1], hi[1])},${lerp(lo[2], hi[2])})`;
}

// Saturated reference colour per metric (for line stroke + lactate accent).
function metricColor(metric) {
  const hi = (METRIC_RAMP[metric] || METRIC_RAMP.power)[1];
  return `rgb(${hi[0]},${hi[1]},${hi[2]})`;
}

// ── Colour helpers for value-shaded bars ──────────────────────────────────
function hexToRgb(h) {
  let s = String(h || '').replace('#', '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [118, 126, 181];
}
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}
function mixHex(h1, h2, t) {
  const a = hexToRgb(h1), b = hexToRgb(h2);
  return rgbToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}
/**
 * Shade a bar by its value: low → light tint, high → saturated/dark. For pace
 * (lower is faster/better) the scale inverts so faster laps read darker.
 */
function valueShade(value, lo, hi, base, invert = false) {
  let r = hi > lo ? (value - lo) / (hi - lo) : 0.5;
  r = Math.max(0, Math.min(1, r));
  if (invert) r = 1 - r;
  const light = mixHex('#ffffff', base, 0.32); // easy laps
  const dark = mixHex(base, '#1e1b4b', 0.18);  // hard laps
  return mixHex(light, dark, r);
}

function lapBarColor({ intervalType, lactate, sessionShade: shade, isSelected = false, metric = 'power' }) {
  const t = String(intervalType || '').toLowerCase();
  if (t === 'warmup')   return isSelected ? '#d97706' : '#fbbf24';
  if (t === 'cooldown') return isSelected ? '#0284c7' : '#38bdf8';
  if (t === 'recovery') return isSelected ? 'var(--lc-text-500)' : 'var(--lc-line-300)';
  if (lactate != null) {
    // Lactate-annotated lap: emphasise with metric's saturated colour so the
    // accent stays in the same colour family as the surrounding work bars
    // (red bars → darker red accent, violet bars → violet accent, etc.).
    return metricColor(metric);
  }
  return shade;
}

function intervalLactate(item) {
  const v = item?.lactate ?? item?.lactateValue ?? item?.mmol;
  return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
}

export function fmtPace(secPerUnit, sport = 'run') {
  if (!secPerUnit || !Number.isFinite(secPerUnit)) return '—';
  return fmtViewerPace(secPerUnit, sport);
}

function intervalPaceSec(item, sport) {
  if (!item) return null;
  const minSec = sport === 'swim' ? 25 : 100;
  const maxSec = sport === 'swim' ? 600 : 1200;
  const inRange = (n) => Number.isFinite(n) && n >= minSec && n <= maxSec;
  if (item.paceSeconds && inRange(item.paceSeconds)) return item.paceSeconds;
  const allowNumeric = sport === 'run' || sport === 'swim';
  const paceFromField = (v) => {
    if (v == null) return null;
    if (typeof v === 'string') {
      const s = v.trim();
      const mmss = s.match(/^(\d+):(\d{2})$/);
      if (mmss) {
        const total = Number(mmss[1]) * 60 + Number(mmss[2]);
        if (total >= minSec && total <= maxSec) return total;
        return null;
      }
      if (allowNumeric && /^\d+(\.\d+)?$/.test(s)) {
        const n = Number(s);
        if (n >= minSec && n <= maxSec) return n;
      }
    } else if (typeof v === 'number' && allowNumeric && v >= minSec && v <= maxSec) {
      return v;
    }
    return null;
  };
  for (const candidate of [item.pace, item.power]) {
    const p = paceFromField(candidate);
    if (p != null) return p;
  }
  const dist = Number(item.distanceMeters || item.distance) || 0;
  const dur  = parseResultDurationSec(item);
  if (dist > 0 && dur > 0) {
    const pace = (dur / dist) * 1000;
    if (sport === 'swim') {
      const pace100 = pace / 10;
      if (pace100 >= minSec && pace100 <= maxSec) return pace100;
      return null;
    }
    if (pace >= minSec && pace <= maxSec) return pace;
    return null;
  }
  const speed = Number(item.average_speed) || 0;
  if (speed > 0) {
    const sec = sport === 'swim' ? 100 / speed : 1000 / speed;
    if (sec >= minSec && sec <= maxSec) return sec;
  }
  return null;
}

function getIntervalMetric(item, metric) {
  if (!item) return null;
  const v = (
    metric === 'power'     ? (item.power ?? item.average_watts ?? item.avgPower) :
    metric === 'heartRate' ? (item.heartRate ?? item.average_heartrate ?? item.avgHeartRate) :
    metric === 'lactate'   ? (item.lactate ?? item.lactateValue ?? item.mmol) :
    metric === 'RPE'       ? (item.RPE ?? item.rpe) :
    null
  );
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ─── Metric — tiny label · value pair ────────────────────────────────────────

function Metric({ label, value, color }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 3, lineHeight: 1.1 }}>
      <span style={{ fontSize: 8.5, fontWeight: 800, color: 'var(--lc-text-400)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
        {label}
      </span>
      <span style={{ fontSize: 10.5, fontWeight: 700, color: color || 'var(--lc-ink)' }}>{value}</span>
    </span>
  );
}

// ─── SelectedLapInfo ──────────────────────────────────────────────────────────

function SelectedLapInfo({ selected, onOpen, onEdit, onClear, formatValue }) {
  const empty = !selected;
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        minHeight: 44, marginBottom: 6, padding: '6px 9px', borderRadius: 10,
        background: empty ? 'rgba(var(--lc-brand-rgb),.06)' : 'rgba(var(--lc-glass-rgb),.85)',
        border: `1px solid ${empty ? 'rgba(var(--lc-brand-rgb),.14)' : (selected.sessionColor + '55')}`,
        display: 'flex', alignItems: 'center', gap: 8,
        transition: 'background .2s ease, border-color .2s ease',
        backdropFilter: 'blur(4px)',
      }}
    >
      {empty ? (
        <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)', fontWeight: 600 }}>{tr('prog.tapBar')}</span>
      ) : (
        <>
          <div style={{ minWidth: 0, flex: 1, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', fontSize: 10, fontVariantNumeric: 'tabular-nums', color: 'var(--lc-text-500)' }}>
            {/* Primary value = the selected metric; the metrics below never repeat it. */}
            <span style={{ fontSize: 12, fontWeight: 800, color: selected.sessionColor }}>{formatValue(selected.value)}</span>
            {selected.dist > 0 && (
              <Metric label={tr('caps.dist')} value={formatDistance(selected.dist, viewerUnitSystem()).formatted} />
            )}
            {selected.durationSec > 0 && (
              <Metric label={tr('caps.time')} value={selected.durationSec >= 60
                ? `${Math.floor(selected.durationSec / 60)}:${String(Math.round(selected.durationSec % 60)).padStart(2, '0')}`
                : `${Math.round(selected.durationSec)}s`} />
            )}
            {selected.pace > 0 && selected.sport !== 'bike' && !selected.isPace && (
              <Metric label={tr('caps.pace')} value={fmtViewerPace(selected.pace, selected.sport)} />
            )}
            {selected.power > 0 && selected.metric !== 'power' && (
              <Metric label={tr('caps.power')} value={`${Math.round(selected.power)} W`} />
            )}
            {selected.hr > 0 && selected.metric !== 'heartRate' && (
              <Metric label={tr('caps.hr')} value={`${Math.round(selected.hr)} bpm`} color="var(--lc-red-ink-3)" />
            )}
            {selected.lactate != null && selected.metric !== 'lactate' && (
              <Metric label={tr('prog.lac')} value={`${Number(selected.lactate).toFixed(1)} mmol`} color="var(--lc-amber-ink)" />
            )}
            {selected.rpe > 0 && selected.metric !== 'RPE' && (
              <Metric label="RPE" value={String(Math.round(selected.rpe))} />
            )}
          </div>
          {/* Edit — icon only to save width */}
          {onEdit && (
            <button onClick={onEdit} title={tr('log.editTraining')} aria-label={tr('log.editTraining')} style={{
              flexShrink: 0, width: 26, height: 26, padding: 0, borderRadius: 8,
              background: 'var(--lc-sky-tint)', border: '1px solid #BAE6FD', color: '#0369A1',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              WebkitTapHighlightColor: 'transparent',
            }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </button>
          )}
          {/* Open full modal */}
          <button onClick={onOpen} style={{
            flexShrink: 0, padding: '5px 10px', borderRadius: 8,
            background: selected.sessionColor, border: 'none', color: '#fff',
            fontFamily: 'inherit', fontSize: 10.5, fontWeight: 800,
            cursor: 'pointer', boxShadow: `0 2px 6px -1px ${selected.sessionColor}66`,
            WebkitTapHighlightColor: 'transparent',
          }}>{tr('open')}</button>
          {/* Clear */}
          <button onClick={onClear} aria-label={tr('clear')} style={{
            flexShrink: 0, width: 22, height: 22, borderRadius: '50%',
            border: 'none', background: 'rgba(var(--lc-brand-rgb),.12)',
            color: 'var(--lc-brand-ink)', cursor: 'pointer', padding: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            WebkitTapHighlightColor: 'transparent',
          }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </>
      )}
    </div>
  );
}

// ─── SessionProgressChart ─────────────────────────────────────────────────────

export default function SessionProgressChart({
  sessions,
  metric = 'power',
  sport = 'bike',
  highlightId,
  onSessionTap,
  onEditSession,
  hideWarmCool = false,
  workOnly = false,
}) {
  useTranslation('training'); // re-render on a language change
  // Draw into a viewBox whose width equals the chart's real pixel width so the
  // bars / line fill the full width without horizontal stretch on iPad.
  const [wrapRef, measuredW] = useElementWidth(320);
  // Left gutter sized to its labels: "1:29/100m" needs more than "329".
  const H = 230, padRight = 14, padTop = 14, padBottom = 28;
  const padLeft = sport === 'swim' ? 58 : 46;
  const padX = padLeft; // clusters/time still start at the left gutter
  const W = measuredW > 0 ? measuredW : 320;
  const sportIsPace = sport === 'run' || sport === 'swim';
  const isPace = sportIsPace && metric === 'power';

  const [selected, setSelected] = useState(null);
  const [chartType, setChartType] = useState('bars'); // 'bars' | 'line'
  const [xMode, setXMode] = useState('laps'); // 'laps' (clusters) | 'time' (overlaid on shared time axis)
  const scrollRef = useRef(null);
  const clearSelection = () => setSelected(null);
  const metricStroke = metricColor(isPace ? 'power' : metric);

  const data = useMemo(() => {
    return sessions.map((s, i) => {
      const rawIntervals = getIntervals(s);
      // Intensity-based lap types over the FULL lap set (before filtering) so
      // "Work only" keeps the real hard efforts, not odd-indexed laps, and the
      // bar colours reflect the real classification.
      const lapTypes = classifyLaps(rawIntervals, sport);
      let intervals = rawIntervals.map((iv, idx) => ({ iv, type: lapTypes[idx] }));
      if (workOnly) {
        intervals = intervals.filter((x) => x.type === 'work');
      } else if (hideWarmCool) {
        intervals = intervals.filter((x) => x.type !== 'warmup' && x.type !== 'cooldown');
      }
      const laps = intervals.map(({ iv, type }, idx) => {
        let v = null;
        if (isPace) v = intervalPaceSec(iv, sport);
        else        v = getIntervalMetric(iv, metric);
        const durSec = parseResultDurationSec(iv) || Number(iv.moving_time || iv.elapsed_time) || 0;
        const hr     = Number(iv.heartRate ?? iv.average_heartrate ?? iv.avgHeartRate) || null;
        const dist   = Number(iv.distanceMeters ?? iv.distance) || null;
        const pace   = (sport === 'run' || sport === 'swim') ? intervalPaceSec(iv, sport) : null;
        const power  = sport === 'bike' ? Number(iv.power ?? iv.average_watts ?? iv.avgPower) || null : null;
        const rpe    = Number(iv.RPE ?? iv.rpe) || null;
        return { idx, value: v, lactate: intervalLactate(iv), intervalType: iv?.intervalType || type || null, durationSec: durSec, hr, dist, pace, power, rpe };
      }).filter(l => l.value != null && l.value > 0);
      return { id: activityKey(s), date: getDate(s), laps, color: sessionShade(i, sessions.length, isPace ? 'power' : metric), meta: s };
    }).filter(s => s.laps.length > 0);
  }, [sessions, metric, isPace, sport, hideWarmCool, workOnly]);

  // A pick outlives the session it was made in when the set changes (a
  // hidden session, a new filter) — every bar then stayed dimmed for a lap
  // nobody could see.
  useEffect(() => {
    if (selected && !data.some((s) => s.id === selected.sessionId)) setSelected(null);
  }, [data, selected]);

  const fmtTooltipValue = (v) => {
    if (isPace) return fmtPace(v, sport);
    const unit = metric === 'power' ? 'W' : metric === 'heartRate' ? 'bpm' : metric === 'lactate' ? 'mmol' : '';
    return `${Math.round(v)}${unit ? ' ' + unit : ''}`;
  };

  if (data.length === 0) {
    return (
      <div style={{ height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lc-text-400)', fontSize: 11 }}>
        {tr(isPace ? 'prog.noPaceData' : 'prog.noPowerData')}
      </div>
    );
  }

  // Avg-centered Y-axis across ALL visible laps so every bar type is in frame.
  // When workOnly=true the data already only has work laps, so the scale
  // stays tight automatically.
  const allVals = data.flatMap(s => s.laps.map(l => l.value));
  const avg    = allVals.reduce((a, b) => a + b, 0) / allVals.length;
  const valMin = Math.min(...allVals);
  const valMax = Math.max(...allVals);
  const maxDev = Math.max(...allVals.map(v => Math.abs(v - avg)));
  const spread = (maxDev || avg * 0.08 || (isPace ? 10 : 2)) * 1.3;
  const yLo = Math.max(0, avg - spread);
  const yHi = avg + spread;

  const py = (v) => isPace
    ? padTop + ((v - yLo) / (yHi - yLo || 1)) * (H - padTop - padBottom)
    : H - padBottom - ((v - yLo) / (yHi - yLo || 1)) * (H - padTop - padBottom);

  const innerW     = W - padLeft - padRight;
  const sessionGap = 8;

  // Every session gets the same slot, and at most four slots share the
  // width; beyond that the chart grows and scrolls sideways. Twelve sessions
  // used to be squeezed into one screen, each a sliver of bars nobody could
  // read or tap. A lone session still takes half the width, not all of it,
  // so it reads as one session rather than a wall.
  const MAX_VISIBLE = 4;
  const slots = Math.min(MAX_VISIBLE, Math.max(data.length, sessions.length > 1 ? 2 : 1));
  const slotW = (innerW - (slots - 1) * sessionGap) / slots;
  const lapGap     = 0.8;
  // A session with more laps than its slot has pixels for gets a wider slot:
  // three pixels a bar, or a 25-lap swim spilled across its neighbours. It
  // costs that session part of a screen, never its legibility.
  const minBarW = 3;
  const slotFor = (n) => Math.max(slotW, n * minBarW + Math.max(0, n - 1) * lapGap);
  const sessionWs = data.map((s) => slotFor(s.laps.length));
  const plotW = sessionWs.reduce((a, w) => a + w, 0) + (data.length - 1) * sessionGap;
  const scrollable = xMode === 'laps' && plotW > innerW + 0.5;
  const chartW = scrollable ? padLeft + plotW + padRight : W;

  const ticks = [yLo, yLo + (yHi - yLo) / 2, yHi];
  // Slots are wide enough to date every one of them.
  const labeledIdxs = data.map((_, i) => i);
  const fmtY = (v) => isPace ? fmtPace(v, sport) : Math.round(v).toString();

  // Time mode — shared elapsed-time X axis (0 → longest visible session), so
  // sessions overlay and you compare the metric minute-by-minute.
  const maxDurAll = Math.max(1, ...data.map(s => s.laps.reduce((a, l) => a + (l.durationSec || 0), 0)));
  const tx = (t) => padX + (t / maxDurAll) * innerW;
  const fmtClockSec = (s) => {
    const m = Math.floor(s / 60);
    const sec = Math.round(s % 60);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h}:${String(m % 60).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  };
  const timeTicks = [0, maxDurAll / 2, maxDurAll];

  return (
    <div style={{ position: 'relative', width: '100%' }}
      onClick={(e) => { if (e.target.tagName !== 'rect' && e.target.tagName !== 'circle') clearSelection(); }}
    >
      <ScrollToHighlighted scrollRef={scrollRef} highlightId={highlightId} data={data} sessionWs={sessionWs} sessionGap={sessionGap} padLeft={padLeft} enabled={scrollable} />
      <SelectedLapInfo
        selected={selected}
        onOpen={() => { if (!selected) return; clearSelection(); onSessionTap && onSessionTap(selected.session); }}
        onEdit={onEditSession ? () => { if (!selected) return; clearSelection(); onEditSession(selected.session); } : undefined}
        onClear={clearSelection}
        formatValue={fmtTooltipValue}
      />
      {/* Controls get their own row. They used to float over the plot and
          sat on the top tick label. */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, margin: '0 0 6px' }}>
        {/* X-axis mode toggle (per-lap clusters ↔ shared time axis) */}
        <div style={{ display: 'flex', gap: 2,
          padding: 2, borderRadius: 7, background: 'rgba(var(--lc-brand-rgb),.08)', border: '1px solid rgba(var(--lc-brand-rgb),.14)' }}>
          {[{ k: 'laps', label: 'Laps' }, { k: 'time', label: 'Time' }].map(opt => {
            const active = xMode === opt.k;
            return (
              <button key={opt.k} onClick={(e) => { e.stopPropagation(); setXMode(opt.k); clearSelection(); }}
                style={{
                  padding: '3px 7px', borderRadius: 5, border: 'none', cursor: 'pointer',
                  fontSize: 9.5, fontWeight: 700, fontFamily: 'inherit',
                  background: active ? 'var(--lc-surface)' : 'transparent',
                  color: active ? metricStroke : 'var(--lc-text-400)',
                  boxShadow: active ? '0 1px 2px rgba(10,14,26,.10)' : 'none',
                  WebkitTapHighlightColor: 'transparent',
                }}>
                {opt.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {scrollable && (
            <span style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--lc-text-400)', whiteSpace: 'nowrap' }}>
              {tr('prog.swipe', { n: data.length })}
            </span>
          )}
          {/* Chart-type toggle (bars ↔ line) — laps mode only */}
          {xMode === 'laps' && (
          <div style={{ display: 'flex', gap: 2,
            padding: 2, borderRadius: 7, background: 'rgba(var(--lc-brand-rgb),.08)', border: '1px solid rgba(var(--lc-brand-rgb),.14)' }}>
            {[
              { k: 'bars', label: 'Bars', d: 'M3 18V9 M9 18V4 M15 18V11 M21 18V7' },
              { k: 'line', label: 'Line', d: 'M3 16 L9 9 L14 13 L21 5' },
            ].map(opt => {
              const active = chartType === opt.k;
              return (
                <button key={opt.k} onClick={(e) => { e.stopPropagation(); setChartType(opt.k); clearSelection(); }}
                  title={opt.label}
                  style={{
                    padding: '3px 6px', borderRadius: 5, border: 'none', cursor: 'pointer',
                    background: active ? 'var(--lc-surface)' : 'transparent',
                    color: active ? metricStroke : 'var(--lc-text-400)',
                    boxShadow: active ? '0 1px 2px rgba(10,14,26,.10)' : 'none',
                    display: 'flex', alignItems: 'center', WebkitTapHighlightColor: 'transparent',
                  }}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d={opt.d} />
                  </svg>
                </button>
              );
            })}
          </div>
          )}
        </div>
      </div>
      <div ref={wrapRef} style={{ width: '100%', position: 'relative' }}>
      {/* The plot scrolls; the axis does not. The axis is a second SVG laid
          over the left gutter, so bars slide underneath it. */}
      <div ref={scrollRef} style={{ overflowX: scrollable ? 'auto' : 'hidden', overflowY: 'hidden', WebkitOverflowScrolling: 'touch', overscrollBehaviorX: 'contain' }}>
      <svg viewBox={`0 0 ${chartW} ${H}`} preserveAspectRatio="none"
        style={{ width: scrollable ? chartW : '100%', height: H, display: 'block' }}>
        {/* Y grid */}
        {ticks.map((t, i) => (
          <line key={`y-${i}`} x1={padLeft} y1={py(t)} x2={chartW - padRight} y2={py(t)} stroke="rgba(var(--lc-brand-rgb),.08)" strokeDasharray="2 4" />
        ))}
        {/* Baseline */}
        <line x1={padLeft} y1={H - padBottom} x2={chartW - padRight} y2={H - padBottom} stroke="rgba(var(--lc-brand-rgb),.18)" />

        {/* ── TIME MODE — sessions overlaid on a shared elapsed-time axis ── */}
        {xMode === 'time' && (
          <>
            {timeTicks.map((t, i) => (
              <text key={`tt-${i}`} x={tx(t)} y={H - 10}
                textAnchor={i === 0 ? 'start' : i === timeTicks.length - 1 ? 'end' : 'middle'}
                style={{ fontSize: 9, fontWeight: 700, fill: 'var(--lc-text-400)', fontVariantNumeric: 'tabular-nums' }}>
                {fmtClockSec(t)}
              </text>
            ))}
            {data.map((s) => {
              const isHighlight = highlightId && s.id === highlightId;
              const dimmed = highlightId && !isHighlight;
              let t = 0;
              const pts = [];
              const segs = [];
              s.laps.forEach((l, li) => {
                const tStart = t;
                const tEnd = t + (l.durationSec || 1);
                t = tEnd;
                const y = py(l.value);
                pts.push(`${tx(tStart)},${y}`, `${tx(tEnd)},${y}`);
                segs.push({ l, li, tStart, tEnd, y });
              });
              const selectLap = (l, li) => ({
                sessionId: s.id, session: s.meta, sessionDate: s.date,
                sessionTitle: s.meta?.title || s.meta?.titleManual || s.meta?.name || 'Training',
                sessionColor: s.color, lapIdx: li + 1, lapCount: s.laps.length,
                value: l.value, lactate: l.lactate, durationSec: l.durationSec,
                hr: l.hr, dist: l.dist, pace: l.pace, power: l.power, rpe: l.rpe,
                sport, isPace, metric,
              });
              return (
                <g key={s.id} style={{ opacity: dimmed ? 0.2 : 1, transition: 'opacity .25s ease' }}>
                  <polyline fill="none" stroke={s.color} strokeWidth={isHighlight ? 2.4 : 1.6}
                    strokeLinejoin="round" strokeLinecap="round" points={pts.join(' ')} pointerEvents="none" />
                  {segs.map((seg) => {
                    const isSel = selected && selected.sessionId === s.id && selected.lapIdx === seg.li + 1;
                    return (
                      <g key={seg.li}>
                        {/* full-height transparent hit target for the lap's time span */}
                        <rect x={tx(seg.tStart)} y={padTop} width={Math.max(1, tx(seg.tEnd) - tx(seg.tStart))} height={H - padTop - padBottom}
                          fill="transparent"
                          onClick={(e) => { e.stopPropagation(); if (isSel) { clearSelection(); return; } setSelected(selectLap(seg.l, seg.li)); }}
                          style={{ cursor: 'pointer' }} />
                        {isSel && (
                          <>
                            <line x1={(tx(seg.tStart) + tx(seg.tEnd)) / 2} y1={padTop} x2={(tx(seg.tStart) + tx(seg.tEnd)) / 2} y2={H - padBottom}
                              stroke={s.color} strokeWidth={1} strokeDasharray="2 3" pointerEvents="none" />
                            <circle cx={(tx(seg.tStart) + tx(seg.tEnd)) / 2} cy={seg.y} r={3.5} fill={s.color} stroke="#fff" strokeWidth={1} pointerEvents="none" />
                          </>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </>
        )}

        {/* Session clusters */}
        {xMode === 'laps' && (() => {
          let runningX = padX;
          return data.map((s, si) => {
            const sessionW = sessionWs[si];
            const clusterX = runningX;
            runningX += sessionW + sessionGap;
            const lapDurs  = s.laps.map(l => l.durationSec || 1);
            const lapTotal = lapDurs.reduce((a, b) => a + b, 0) || 1;
            const minLap   = 2;
            const availW   = sessionW - (s.laps.length - 1) * lapGap;
            let lapWs = lapDurs.map(d => (availW * d) / lapTotal);
            const undersized = lapWs.filter(w => w < minLap).length;
            if (undersized > 0) {
              const deficit  = lapWs.reduce((acc, w) => acc + Math.max(0, minLap - w), 0);
              const sumLarge = lapWs.reduce((acc, w) => acc + (w >= minLap ? w : 0), 0) || 1;
              lapWs = lapWs.map(w => w < minLap ? minLap : Math.max(minLap, w - deficit * (w / sumLarge)));
            }
            // Whatever the minimum widths added, the cluster ends where its
            // slot ends. Clamping at the minimum used to let the sum grow past
            // the slot, and the last bars ran under the next session.
            const lapSum = lapWs.reduce((a, b) => a + b, 0);
            if (lapSum > availW && lapSum > 0) lapWs = lapWs.map(w => (w * availW) / lapSum);
            const isHighlight = highlightId && s.id === highlightId;
            const dimmed      = highlightId && !isHighlight;
            // Pre-compute per-lap geometry (used by both bars and line modes).
            const lapGeom = s.laps.map((l, li) => {
              const lapW = lapWs[li];
              const x    = clusterX + lapWs.slice(0, li).reduce((a, b) => a + b + lapGap, 0);
              const cx   = x + lapW / 2;
              const top  = py(l.value);
              return { l, li, lapW, x, cx, top };
            });
            const selectLap = (l, li) => ({
              sessionId: s.id, session: s.meta,
              sessionDate: s.date,
              sessionTitle: s.meta?.title || s.meta?.titleManual || s.meta?.name || 'Training',
              sessionColor: s.color,
              lapIdx: li + 1, lapCount: s.laps.length,
              value: l.value, lactate: l.lactate,
              durationSec: l.durationSec, hr: l.hr, dist: l.dist,
              pace: l.pace, power: l.power, rpe: l.rpe,
              sport, isPace, metric,
            });
            return (
              <g key={s.id} style={{ opacity: dimmed ? 0.2 : 1, transition: 'opacity .25s ease' }}>
                {chartType === 'line' && lapGeom.length >= 2 && (
                  <polyline
                    fill="none" stroke={s.color} strokeWidth={isHighlight ? 2.2 : 1.6}
                    strokeLinejoin="round" strokeLinecap="round"
                    points={lapGeom.map(g => `${g.cx},${g.top}`).join(' ')}
                    pointerEvents="none"
                  />
                )}
                {lapGeom.map(({ l, li, lapW, x, cx, top }) => {
                  const baseY = H - padBottom;
                  const h     = Math.abs(baseY - top);
                  const isSel = selected && selected.sessionId === s.id && selected.lapIdx === li + 1;
                  // Colour each bar by its value: lighter = easier, darker =
                  // harder (faster pace / higher power). Lactate laps keep the
                  // metric accent; selected bar uses the full session colour.
                  const fill = l.lactate != null
                    ? lapBarColor({ intervalType: l.intervalType, lactate: l.lactate, sessionShade: s.color, isSelected: isSel, metric: isPace ? 'power' : metric })
                    : isSel
                      ? s.color
                      : valueShade(l.value, valMin, valMax, s.color, isPace);
                  if (chartType === 'line') {
                    const r = isSel ? 4 : (isHighlight ? 3 : 2.4);
                    return (
                      <g key={li}>
                        <circle cx={cx} cy={top} r={r} fill={fill} stroke="#fff" strokeWidth={1}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSel) { clearSelection(); return; }
                            setSelected(selectLap(l, li));
                          }}
                          style={{ cursor: 'pointer', filter: selected && !isSel ? 'opacity(0.45)' : 'none', transition: 'filter .2s ease' }}
                        />
                        {isSel && (
                          <circle cx={cx} cy={top} r={r + 3} fill="none" stroke={fill} strokeWidth={1.2} pointerEvents="none" />
                        )}
                      </g>
                    );
                  }
                  return (
                    <g key={li}>
                      <rect x={x} y={Math.min(top, baseY)} width={lapW} height={Math.max(1.5, h)} rx={Math.min(2, lapW / 2)}
                        fill={fill}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSel) { clearSelection(); return; }
                          setSelected(selectLap(l, li));
                        }}
                        style={{ cursor: 'pointer', filter: selected && !isSel ? 'opacity(0.45)' : 'none', transition: 'filter .2s ease' }}
                      />
                      {isSel && (
                        <g pointerEvents="none">
                          <rect x={x} y={baseY + 1.5} width={lapW} height={2.5} rx={1.25} fill={fill} />
                          <path d={`M ${x + lapW / 2 - 3} ${Math.max(Math.min(top, baseY) - 6, padTop)} L ${x + lapW / 2 + 3} ${Math.max(Math.min(top, baseY) - 6, padTop)} L ${x + lapW / 2} ${Math.max(Math.min(top, baseY) - 2, padTop + 4)} Z`} fill={fill} />
                        </g>
                      )}
                    </g>
                  );
                })}
                {labeledIdxs.includes(si) && (
                  <text x={clusterX + sessionW / 2} y={H - 10} textAnchor="middle"
                    style={{ fontSize: 9, fontWeight: 700, fill: isHighlight ? 'var(--lc-brand-ink)' : 'var(--lc-text-400)', fontVariantNumeric: 'tabular-nums', transition: 'fill .2s ease' }}>
                    {s.date.toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'numeric', year: '2-digit' })}
                  </text>
                )}
              </g>
            );
          });
        })()}
      </svg>
      </div>
      {/* Pinned Y axis */}
      <svg viewBox={`0 0 ${padLeft} ${H}`} preserveAspectRatio="none"
        style={{ position: 'absolute', left: 0, top: 0, width: padLeft, height: H, pointerEvents: 'none' }}>
        {scrollable && (
          <>
            <rect x={0} y={0} width={padLeft - 6} height={H} style={{ fill: 'var(--lc-surface)' }} />
            <rect x={padLeft - 6} y={0} width={6} height={H} fill="url(#spc-axis-fade)" />
            <defs>
              <linearGradient id="spc-axis-fade" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0" style={{ stopColor: 'var(--lc-surface)', stopOpacity: 1 }} />
                <stop offset="1" style={{ stopColor: 'var(--lc-surface)', stopOpacity: 0 }} />
              </linearGradient>
            </defs>
          </>
        )}
        {ticks.map((t, i) => (
          <text key={`yl-${i}`} x={padX - 4} y={py(t)} dy="3" textAnchor="end"
            style={{ fontSize: 8.5, fill: 'var(--lc-text-400)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {fmtY(t)}
          </text>
        ))}
      </svg>
    </div>
    </div>
  );
}

/**
 * Bring the highlighted session into view. A tap on a legend pill names a
 * session that may sit off to the right of a scrolling chart; without this
 * the highlight happened where the athlete could not see it.
 */
function ScrollToHighlighted({ scrollRef, highlightId, data, sessionWs, sessionGap, padLeft, enabled }) {
  // The widths arrive as a fresh array every render; only their values matter.
  const layoutKey = sessionWs.join('|');
  useEffect(() => {
    if (!enabled || !highlightId || !scrollRef.current) return;
    const idx = data.findIndex((s) => s.id === highlightId);
    if (idx < 0) return;
    const before = sessionWs.slice(0, idx).reduce((a, w) => a + w + sessionGap, 0);
    const x = padLeft + before;
    const el = scrollRef.current;
    const left = Math.max(0, x - padLeft - (el.clientWidth - padLeft - sessionWs[idx]) / 2);
    try { el.scrollTo({ left, behavior: 'smooth' }); } catch { el.scrollLeft = left; }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, highlightId, data, layoutKey, sessionGap, padLeft, scrollRef]);
  return null;
}
