import { markersText, readinessWidgetPayload } from './widgetReadiness';

const tr = (key, vars = {}) => {
  const text = {
    'morning.title': 'Readiness',
    'morning.band.easy': 'Easy day',
    'morning.sport.bike': 'Bike',
    'morning.ceiling.easy': '{{sport}}: easy, below {{threshold}}',
    'morning.short.rhr': 'RHR',
    'morning.short.form': 'Form',
    'morning.short.sleep': 'Sleep',
    'morning.widgetOpen': 'Open LaChart for today',
  }[key] || key;
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k]);
};

const model = {
  score: 13,
  band: 'easy',
  markers: [
    { key: 'rhr', value: 86, deltaPct: 78, tone: 'bad' },
    { key: 'sleep', value: 455, deltaPct: null, tone: 'good' },
    { key: 'form', value: -55, deltaPct: 3, tone: 'bad' },
  ],
  ceiling: { sport: 'bike', threshold: 'LT1', value: '318 W', band: 'easy' },
};

test('markers read as one line, deltas only on HRV and resting HR', () => {
  expect(markersText(model.markers, tr)).toBe('RHR 86 ▲78% · Sleep 7h35 · Form -55');
});

test('payload carries translated text and the day it is for', () => {
  const p = readinessWidgetPayload(model, tr, new Date(2026, 11, 17, 7));
  expect(p).toEqual({
    score: 13,
    band: 'easy',
    title: 'Readiness',
    bandLabel: 'Easy day',
    ceilingLabel: 'Bike: easy, below LT1',
    ceilingValue: '318 W',
    markers: 'RHR 86 ▲78% · Sleep 7h35 · Form -55',
    dateKey: '2026-12-17',
    openHint: 'Open LaChart for today',
  });
});

test('nothing to show: no payload (the writer clears the widget)', () => {
  expect(readinessWidgetPayload(null, tr)).toBeNull();
});
