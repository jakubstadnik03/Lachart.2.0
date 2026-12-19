/**
 * Morning readiness → the iOS Readiness widget (Home and Lock Screen).
 *
 * The widget draws what it is handed: the score, the verdict, today's ceiling
 * and the marker line, all already translated here, plus the local day the
 * reading belongs to so the widget can refuse to show yesterday's score as
 * today's. Written to its own App Group key through LaChartShared.setReadiness.
 *
 * Only the athlete's own Home writes it — a coach looking at an athlete must
 * not put that athlete's morning on the coach's lock screen.
 */
import { Capacitor } from '@capacitor/core';
import { LaChartShared } from './laChartSharedPlugin';
import { localCalendarDateKey } from './calendarDateKeys';

function formatSleep(minutes) {
  const m = Math.round(Number(minutes) || 0);
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

/** The slide's marker line as plain text: "RHR 86 ▲78% · Form −55". */
export function markersText(markers, tr) {
  return (markers || []).map((m) => {
    const value = m.key === 'sleep' ? formatSleep(m.value)
      : m.key === 'form' ? `${m.value > 0 ? '+' : ''}${m.value}`
        : String(m.value);
    const delta = (m.key === 'hrv' || m.key === 'rhr') && m.deltaPct
      ? ` ${m.deltaPct > 0 ? '▲' : '▼'}${Math.abs(m.deltaPct)}%`
      : '';
    return `${tr(`morning.short.${m.key}`)} ${value}${delta}`;
  }).join(' · ');
}

/** The payload setReadiness takes, or null when there is nothing to show. */
export function readinessWidgetPayload(model, tr, now = new Date()) {
  if (!model) return null;
  const c = model.ceiling;
  return {
    score: model.score,
    band: model.band,
    title: tr('morning.title'),
    bandLabel: tr(`morning.band.${model.band}`),
    ceilingLabel: c
      ? tr(`morning.ceiling.${c.band}`, { sport: tr(`morning.sport.${c.sport}`), threshold: c.threshold })
      : '',
    ceilingValue: c ? c.value : '',
    markers: markersText(model.markers, tr),
    dateKey: localCalendarDateKey(now),
    openHint: tr('morning.widgetOpen'),
  };
}

let lastWritten = null;

/** Write (or clear) the widget's reading. Never throws; iOS only. */
export async function writeReadinessToWidget(model, tr) {
  try {
    if (Capacitor.getPlatform() !== 'ios' || !Capacitor.isPluginAvailable('LaChartShared')) return;
    const payload = readinessWidgetPayload(model, tr) || { clear: true };
    const key = JSON.stringify(payload);
    if (key === lastWritten) return; // the dashboard re-renders far more often than the reading changes
    lastWritten = key;
    await LaChartShared.setReadiness(payload);
  } catch {
    lastWritten = null; // an older build without setReadiness — try again next time
  }
}
