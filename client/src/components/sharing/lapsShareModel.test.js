import { buildLapShareEntries, formatLapSize, formatLapValue, layoutLapBars } from './lapsShareModel';

const lap = (distance, sec, extra) => ({ distance, moving_time: sec, ...extra });
const layout = (laps, sport, w = 1000) => layoutLapBars(buildLapShareEntries(laps, sport), w, sport);
const end = (bars) => bars[bars.length - 1].x + bars[bars.length - 1].w;

test('run and swim bars are as wide as the lap is long', () => {
  const run = layout([lap(1000, 200), lap(2000, 900)], 'Run');
  expect(run[1].w / run[0].w).toBeCloseTo(2, 5);
  const swim = layout([lap(100, 90), lap(0, 30), lap(500, 600)], 'Swim');
  expect(swim[2].w / swim[0].w).toBeCloseTo(5, 5);
  expect(swim[1].w).toBeLessThan(swim[0].w);
});

test('bike bars follow time', () => {
  const bike = layout([lap(9000, 300, { average_watts: 200 }), lap(1000, 900, { average_watts: 250 })], 'Ride');
  expect(bike[1].w / bike[0].w).toBeCloseTo(3, 5);
});

test('any number of laps fills the chart and none vanishes', () => {
  [1, 12, 80, 300].forEach((n) => {
    const bars = layout(Array.from({ length: n }, (_, i) => lap(i % 3 ? 50 : 4000, 60)), 'Run');
    expect(end(bars)).toBeCloseTo(1000, 3);
    bars.forEach((b) => expect(b.w).toBeGreaterThan(1));
  });
});

test('a lap without distance is sized by its time', () => {
  const bars = layout([lap(1000, 200), lap(0, 200), lap(1000, 200)], 'Run');
  expect(bars[1].w).toBeCloseTo(bars[0].w, 5);
});

test('labels', () => {
  const [a, b] = buildLapShareEntries([lap(1000, 215), lap(400, 80)], 'Run');
  expect(formatLapValue(a.value, a.metric)).toBe('3:35');
  expect([formatLapSize(a, 'Run'), formatLapSize(b, 'Run')]).toEqual(['1 km', '400 m']);
  expect(formatLapSize({ distanceM: 0, duration: 3725 }, 'Ride')).toBe('1:02:05');
});
