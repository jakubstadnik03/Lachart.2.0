/**
 * Locale-aware dates and numbers. These read the current language at call
 * time, so call them while rendering (in a component that uses
 * useTranslation), never once at module load.
 */
import { getLanguage } from './index';
import { LANGUAGES } from './languages';

/**
 * BCP 47 tag for Intl / toLocale*String.
 * `englishLocale` keeps what a call site used before translations existed
 * ('en-US' or 'en-GB'), so English output does not change.
 */
export function getLocale(englishLocale = 'en-US') {
  const code = getLanguage();
  if (code === 'en') return englishLocale;
  const entry = LANGUAGES.find((l) => l.code === code);
  return entry ? entry.locale : englishLocale;
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** formatDate(date, { day: 'numeric', month: 'short' }) → "15 Dec" / "15. 12." … */
export function formatDate(value, options = { day: 'numeric', month: 'short', year: 'numeric' }, englishLocale) {
  const d = toDate(value);
  if (!d) return '';
  try {
    return new Intl.DateTimeFormat(getLocale(englishLocale), options).format(d);
  } catch {
    return d.toDateString();
  }
}

export function formatTime(value, options = { hour: '2-digit', minute: '2-digit' }, englishLocale) {
  return formatDate(value, options, englishLocale);
}

/** formatNumber(4.25, { maximumFractionDigits: 1 }) → "4.3" / "4,3" */
export function formatNumber(value, options, englishLocale) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  try {
    return new Intl.NumberFormat(getLocale(englishLocale), options).format(n);
  } catch {
    return String(n);
  }
}

/** Weekday names starting Monday. width: 'long' | 'short' | 'narrow'. */
export function weekdayNames(width = 'short', englishLocale) {
  const fmt = new Intl.DateTimeFormat(getLocale(englishLocale), { weekday: width, timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
}

/** Month names January…December. width: 'long' | 'short' | 'narrow'. */
export function monthNames(width = 'long', englishLocale) {
  const fmt = new Intl.DateTimeFormat(getLocale(englishLocale), { month: width, timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))));
}
