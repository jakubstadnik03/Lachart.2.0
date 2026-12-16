/**
 * The name LaChart proposes for a session: "Bike LT2 8x8min".
 *
 * The zone says what the session was for. Watts or pace are added only when no
 * zone is set, and then as the range of the work intervals ("Bike 8x8min
 * 340-390W"): the first interval alone misdescribed every progressive set.
 * The set goes behind the name so that utils/sessionMatching puts the session
 * with the other "Bike LT2" ones. Titles are stored, so they stay in English.
 */

const SPORT_NAME = { bike: 'Bike', run: 'Run', swim: 'Swim' };

const ZONE_NAME = {
  recovery: 'Recovery', endurance: 'Endurance', zone2: 'Z2', lt1: 'LT1', tempo: 'Tempo', lt2: 'LT2',
  threshold: 'Threshold', vo2max: 'VO₂max', anaerobic: 'Anaerobic', hills: 'Hills', race: 'Race',
};

export function fmtDist(d) {
  if (!d) return null;
  const s = String(d).trim().toLowerCase().replace(/\s/g, '');
  if (s.endsWith('km')) return s;
  if (s.endsWith('m') && !s.endsWith('km')) return s;
  const n = parseFloat(s);
  if (isNaN(n)) return null;
  if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}km`;
  return `${Math.round(n)}m`;
}

function metersFromResult(r) {
  const raw = r?.distanceMeters ?? r?.distance;
  if (raw == null || raw === '') return 0;
  if (typeof raw === 'string') {
    const parsed = fmtDist(raw);
    if (!parsed) return 0;
    const s = parsed.toLowerCase();
    if (s.endsWith('km')) return parseFloat(s) * 1000;
    if (s.endsWith('m')) return parseFloat(s);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n >= 100 ? n : n * 1000;
}

function fmtDistMeters(meters, sport) {
  if (!meters || meters <= 0) return null;
  if (sport === 'swim') {
    if (meters >= 1000) return `${(meters / 1000).toFixed(meters % 1000 === 0 ? 0 : 1)}km`;
    return `${Math.round(meters)}m`;
  }
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)}km`;
  }
  return `${Math.round(meters)}m`;
}

function parseDurationToSeconds(dur) {
  if (dur == null || dur === '') return null;
  if (typeof dur === 'string' && dur.includes(':')) {
    const parts = dur.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
  }
  const n = parseFloat(dur);
  return Number.isFinite(n) ? n : null;
}

const repsOf = (r) => Number(r?.repeatCount) || 1;

function median(ns) {
  const v = [...ns].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** 478 s was set as 8 minutes: short reps to 5 s, longer ones to half a minute. */
function fmtRepTime(secs) {
  const s = secs < 90 ? Math.round(secs / 5) * 5 : Math.round(secs / 30) * 30;
  if (s <= 0) return null;
  return s < 60 ? `${s}s` : `${Number((s / 60).toFixed(1))}min`;
}

/** "8x8min", "6x800m", or the total distance when the run or swim reps differ. */
function setText(sport, work) {
  const reps = work.reduce((n, r) => n + repsOf(r), 0);
  const metres = work.map(metersFromResult).filter((m) => m > 0);
  const secs = work
    .filter((r) => r.durationType !== 'distance')
    .map((r) => parseDurationToSeconds(r.duration))
    .filter((v) => v > 0);
  const byTime = secs.length ? fmtRepTime(median(secs)) : null;

  // Bike intervals are set in time; how far they went is only wind and hills.
  if (sport === 'bike' && byTime) return `${reps}x${byTime}`;
  if (metres.length) {
    const uniform = metres.every((m) => Math.abs(m - metres[0]) <= Math.max(5, metres[0] * 0.02));
    if (uniform || sport === 'bike') return `${reps}x${fmtDistMeters(uniform ? metres[0] : median(metres), sport)}`;
    return fmtDistMeters(metres.reduce((a, b) => a + b, 0), sport);
  }
  const first = work[0];
  const planned = first.durationType === 'distance' ? fmtDist(first.duration) : null;
  if (planned) return `${reps}x${planned}`;
  return byTime ? `${reps}x${byTime}` : `${reps}x int`;
}

/** "340-390W", "3:30-3:45/km", or one value when the intervals agree. */
function rangeText(sport, work) {
  const bike = sport === 'bike';
  const values = work
    .map((r) => (bike ? parseFloat(r.power) : parseDurationToSeconds(r.power)))
    .filter((v) => Number.isFinite(v) && v > 0)
    .map((v) => (bike ? Math.round(v / 10) * 10 : Math.round(v)));
  if (!values.length) return null;
  const fmt = (v) => (bike ? String(v) : `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const unit = bike ? 'W' : sport === 'swim' ? '/100m' : '/km';
  return `${lo === hi ? fmt(lo) : `${fmt(lo)}-${fmt(hi)}`}${unit}`;
}

export function generateTrainingTitle(sport, category, results) {
  const name = SPORT_NAME[sport] || 'Workout';
  const zone = ZONE_NAME[category] || null;
  const work = (results || []).filter((r) => !r.intervalType || r.intervalType === 'work');
  if (!work.length) return zone ? `${name} ${zone}` : name;
  const set = setText(sport, work);
  return (zone ? [name, zone, set] : [name, set, rangeText(sport, work)]).filter(Boolean).join(' ');
}
