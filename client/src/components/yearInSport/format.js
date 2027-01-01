import { formatDate, formatNumber } from '../../i18n/format';
import { fmtViewerPace, viewerIsImperial } from '../../utils/viewerUnits';

const KM_PER_MILE = 1.609344;
const FT_PER_M = 3.28084;

export const int = (n) => formatNumber(Math.round(n));

export function fmtDistance(m) {
  const v = m / 1000 / (viewerIsImperial() ? KM_PER_MILE : 1);
  return `${formatNumber(v, { maximumFractionDigits: v < 100 ? 1 : 0 })} ${viewerIsImperial() ? 'mi' : 'km'}`;
}

export const fmtClimb = (m) => (viewerIsImperial() ? `${int(m * FT_PER_M)} ft` : `${int(m)} m`);

export function fmtTime(seconds) {
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60);
  if (!h) return `${minutes} min`;
  // Past a hundred hours the minutes are noise.
  if (h >= 100) return `${int(seconds / 3600)} h`;
  return minutes % 60 ? `${h} h ${minutes % 60} min` : `${h} h`;
}

/** 'YYYY-MM-DD' is a calendar day, not a moment: never shift it by the time zone. */
export const fmtDay = (day, options = { day: 'numeric', month: 'long' }) =>
  formatDate(`${day}T12:00:00Z`, { ...options, timeZone: 'UTC' }, 'en-GB');

const paceSport = (sport) => (sport === 'swim' ? 'swim' : 'run');

/** What a sport is measured by: watts on the bike, pace on foot and in the water. */
export function sportAverage(s) {
  if (s.avgPower) return `${int(s.avgPower)} W`;
  if (s.avgPaceSec) return fmtViewerPace(s.avgPaceSec, paceSport(s.sport));
  if (s.avgSpeedMps) {
    const v = s.avgSpeedMps * 3.6;
    return viewerIsImperial()
      ? `${formatNumber(v / KM_PER_MILE, { maximumFractionDigits: 1 })} mph`
      : `${formatNumber(v, { maximumFractionDigits: 1 })} km/h`;
  }
  return s.avgHr ? `${s.avgHr} bpm` : null;
}

export const fmtThreshold = (value, sport) => (sport === 'bike' ? `${int(value)} W` : fmtViewerPace(value, paceSport(sport)));
