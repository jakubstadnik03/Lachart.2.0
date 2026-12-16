/**
 * Lap normalisation, sizing and colours for the share cards. Widths follow the
 * in-app LapsBarChart (distance for run and swim, time for the bike); colours
 * are stronger than there, because a card is read on a phone over a photo.
 */
import { fmtViewerPaceBare } from '../../utils/viewerUnits';

export function resolveLapSport(sport) {
  const v = String(sport || '').toLowerCase();
  const isRun = v.includes('run') || v === 'walk' || v.includes('hike');
  const isSwim = v.includes('swim');
  const isBike = !isRun && !isSwim && (v.includes('ride') || v.includes('bike') || v.includes('cycl') || v.includes('virtual'));
  return { isRun, isSwim, isBike, key: isSwim ? 'swim' : isBike ? 'bike' : isRun ? 'run' : 'other' };
}

function lapDurSec(lap) {
  return Number(lap?.moving_time || lap?.movingTime || lap?.totalMovingTime
    || lap?.elapsed_time || lap?.totalElapsedTime || lap?.totalTimerTime
    || lap?.duration || lap?.durationSeconds || 0);
}

function lapDistM(lap) {
  return Number(lap?.distance || lap?.totalDistance || lap?.distanceMeters || 0);
}

function lapPower(lap) {
  return Number(lap?.avgPower || lap?.avg_power || lap?.average_watts || lap?.averageWatts || 0);
}

function lapHr(lap) {
  return Number(lap?.avgHeartRate || lap?.avg_heart_rate || lap?.average_heartrate || lap?.averageHeartRate || 0);
}

function lapSpeedMps(lap, isRun, isSwim) {
  const raw = Number(lap?.avgSpeed || lap?.average_speed || lap?.avg_speed || lap?.averageSpeed
    || lap?.enhancedAvgSpeed || lap?.enhanced_avg_speed || lap?.speed || 0);
  const dist = lapDistM(lap);
  const dur = lapDurSec(lap);
  if (raw > 0.05) return raw;
  if ((isRun || isSwim) && dist > 0 && dur > 0) return dist / dur;
  return 0;
}

/** `metricChoice` 'hr' draws heart rate; anything else is the sport's own measure. */
export function buildLapShareEntries(laps = [], sport = '', metricChoice = 'main') {
  const { isRun, isSwim, isBike } = resolveLapSport(sport);
  return (laps || []).map((lap, i) => {
    const lapNumber = lap?.lapNumber ?? (i + 1);
    const power = lapPower(lap);
    const hr = lapHr(lap);
    const speedMps = lapSpeedMps(lap, isRun, isSwim);
    const distanceM = lapDistM(lap);
    const duration = lapDurSec(lap) || 1;
    const lactate = lap?.lactate != null && Number.isFinite(Number(lap.lactate))
      ? Number(lap.lactate) : null;
    const isPause = isSwim && distanceM < 10;
    const intervalType = lap?.intervalType ?? null;

    let value = 0;
    let metric = 'hr';
    if (isPause) { value = 0; metric = 'pause'; }
    else if (metricChoice === 'hr') { value = hr; }
    else if (isBike && power > 0) { value = power; metric = 'power'; }
    else if ((isRun || isSwim) && speedMps > 0) {
      value = speedMps;
      metric = isSwim ? 'pace' : 'speed';
    } else if (hr > 0) { value = hr; metric = 'hr'; }

    return {
      lapNumber, value, metric, hr, power, speedMps, lactate, duration,
      distanceM, isPause, intervalType, lap,
    };
  });
}

/** Laps between the efforts: rest, warm-up, cool-down. */
export function isEasyLap(entry) {
  return entry.isPause || ['recovery', 'rest', 'warmup', 'cooldown'].includes(entry.intervalType);
}

export function lapShareScales(entries) {
  const active = entries.filter((e) => !e.isPause && e.value > 0);
  const maxVal = Math.max(...active.map((e) => e.value), 1);
  const minVal = active.length ? Math.min(...active.map((e) => e.value)) : 0;
  const chartFloor = minVal > 0 ? minVal * 0.92 : 0;
  return { active, maxVal, minVal, chartFloor };
}

/**
 * Bar widths that fill `plotW` exactly. A 500 m rep is five times as wide as a
 * 100 m one in run and swim; on the bike the same goes for minutes. Short laps
 * keep a visible minimum, paid for by the long ones.
 */
export function layoutLapBars(entries, plotW, sport) {
  const { isRun, isSwim } = resolveLapSport(sport);
  const n = entries.length;
  if (!n) return [];
  const gap = n > 60 ? 2 : n > 30 ? 4 : n > 14 ? 7 : 10;
  const room = plotW - gap * (n - 1);
  const min = Math.min(n > 30 ? 6 : 14, room / n);
  const byDistance = (isRun || isSwim) && entries.some((e) => e.distanceM >= 10);
  // A lap without a distance (a treadmill rest) is sized by what it would have
  // covered at the pace of the others.
  const timed = entries.filter((e) => e.distanceM >= 10);
  const mps = timed.reduce((sum, e) => sum + e.distanceM, 0) / (timed.reduce((sum, e) => sum + e.duration, 0) || 1);
  const weights = entries.map((e) => {
    if (e.isPause) return 0;
    if (!byDistance) return e.duration;
    return e.distanceM >= 10 ? e.distanceM : e.duration * mps;
  });

  const widths = new Array(n).fill(null);
  for (;;) {
    const open = weights.map((_, i) => i).filter((i) => widths[i] == null);
    const left = room - widths.reduce((sum, w) => sum + (w || 0), 0);
    const total = open.reduce((sum, i) => sum + weights[i], 0);
    const tooThin = open.filter((i) => !total || (weights[i] / total) * left < min);
    if (!tooThin.length || tooThin.length === open.length) {
      open.forEach((i) => { widths[i] = total ? Math.max(min, (weights[i] / total) * left) : left / open.length; });
      break;
    }
    tooThin.forEach((i) => { widths[i] = min; });
  }
  let x = 0;
  return widths.map((w) => {
    const bar = { x, w };
    x += w + gap;
    return bar;
  });
}

const BAR = {
  warmup: '#FFB020', cooldown: '#22B8E6', recovery: '#8794AB', rest: '#8794AB', pause: '#8794AB',
  lactate: '#9B7BFF', power: '#3B9BFF', pace: '#2FCB7A', hr: '#FF6B6B',
};

export function lapShareBarColor(entry, { isSwim, minVal, maxVal }) {
  if (entry.isPause) return BAR.pause;
  if (entry.metric === 'hr') return BAR.hr;
  if (isSwim) {
    // Faster is deeper, but never so deep it sinks into a dark card.
    const k = maxVal > minVal ? (entry.value - minVal) / (maxVal - minVal) : 0.5;
    const mix = (from, to) => Math.round(from + (to - from) * k);
    return `rgb(${mix(125, 37)},${mix(211, 99)},${mix(252, 235)})`;
  }
  if (BAR[entry.intervalType]) return BAR[entry.intervalType];
  if (entry.lactate != null) return BAR.lactate;
  return entry.metric === 'power' ? BAR.power : BAR.pace;
}

/** The number on a bar or an axis, without its unit (the chart title has it). */
export function formatLapValue(value, metric) {
  if (!(value > 0)) return '';
  if (metric === 'speed') return fmtViewerPaceBare(1000 / value, 'run');
  if (metric === 'pace') return fmtViewerPaceBare(100 / value, 'swim');
  return `${Math.round(value)}`;
}

/** "500 m", "1.2 km", "4:00": how long a lap was, the way its width was set. */
export function formatLapSize(entry, sport) {
  const { isRun, isSwim } = resolveLapSport(sport);
  if ((isRun || isSwim) && entry.distanceM >= 10) {
    return entry.distanceM < 1000 || isSwim
      ? `${Math.round(entry.distanceM)} m`
      : `${Number((entry.distanceM / 1000).toFixed(entry.distanceM < 10000 ? 2 : 1))} km`;
  }
  const sec = Math.round(entry.duration);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
