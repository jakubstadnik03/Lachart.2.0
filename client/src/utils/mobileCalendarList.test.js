import { dayUnderHeader, listDays, listStartFor, monthKey } from './mobileCalendarList';

const key = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

test('scrolling into the next month keeps every day above the reader', () => {
  const dec = new Date(2026, 11, 27);
  const before = listDays(listStartFor(dec, null), dec).map(key);
  const jan = new Date(2027, 0, 1);
  const start = listStartFor(dec, null);
  const after = listDays(listStartFor(jan, { start, month: monthKey(jan) }), jan).map(key);
  expect(before[0]).toBe('2026-12-1');
  expect(before[before.length - 1]).toBe('2027-1-31');
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after[after.length - 1]).toBe('2027-2-28');
});

test('a month picked by hand starts the list there', () => {
  const feb = new Date(2027, 1, 1);
  const stale = { start: new Date(2026, 11, 1), month: monthKey(new Date(2027, 0, 1)) };
  expect(key(listStartFor(feb, stale))).toBe('2027-2-1');
});

test('no day is lost or doubled over the clock change', () => {
  const days = listDays(new Date(2027, 2, 1), new Date(2027, 2, 1)).map(key);
  expect(days).toHaveLength(61);
  expect(new Set(days).size).toBe(61);
});

test('the day being read is the last one that reached the header', () => {
  const tops = [['a', -300], ['b', 150], ['c', 210], ['d', 400]];
  expect(dayUnderHeader(tops, 200)).toBe('c');
  expect(dayUnderHeader(tops, 180)).toBe('b');
  expect(dayUnderHeader([['a', 260]], 200)).toBe(null);
});
