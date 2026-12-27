import { formatDate } from '../i18n/format';

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "06:30" → minutes past midnight; null when the plan has no set time. */
export function startMinutes(plan) {
  const m = HHMM.exec(String(plan?.startTime || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** A plan's start time the way the reader writes times ("06:30", "6:30"); '' when none is set. */
export function formatStartTime(plan) {
  const mins = startMinutes(plan);
  if (mins == null) return '';
  return formatDate(
    new Date(Date.UTC(2024, 0, 1, Math.floor(mins / 60), mins % 60)),
    { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' },
    'en-GB',
  );
}
