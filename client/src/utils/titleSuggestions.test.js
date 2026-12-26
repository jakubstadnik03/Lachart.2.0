import { foldTitle, sizeTitle, titleSuggestions } from './titleSuggestions';

const lap = (sec, hard) => ({ elapsed_time: sec, distance: sec * 9, average_watts: hard ? 320 : 150 });
const LAPS = [lap(600), ...[0, 1, 2, 3, 4].flatMap(() => [lap(480, true), lap(180)]), lap(600)];
const used = [
  { title: 'Morning Ride' }, { title: 'Bike LT2 5x8min' }, { title: 'Ježíšek ride s klukama' },
  { title: 'Threshold 4x10min' }, { title: 'Dlouhá do kopců' },
];

test('names compare without accents and with either times sign', () => {
  expect(foldTitle('Ježíšek 5 × 8 min')).toBe('jezisek 5x8min');
});

test('a session the athlete already named still gets a name from its laps', () => {
  const out = titleSuggestions({ current: 'Dneska nohy dobrý 👍', laps: LAPS, sport: 'bike', categoryLabel: 'LT2', used: [] });
  expect(out).toEqual(['Bike LT2 5×8min']);
});

test('before typing: past names with the same set or a shared word', () => {
  const out = titleSuggestions({ current: 'Těšení na Ježíšek', laps: LAPS, sport: 'bike', used });
  expect(out).toEqual(['Bike 5×8min', 'Bike LT2 5x8min', 'Ježíšek ride s klukama']);
});

test('while typing: the names that match come first, the training stays', () => {
  const out = titleSuggestions({ current: 'jez', query: 'jez', laps: LAPS, sport: 'bike', used });
  expect(out).toEqual(['Ježíšek ride s klukama', 'Bike 5×8min']);
  expect(titleSuggestions({ current: 'kopcu dl', query: 'kopcu dl', used })).toEqual(['Dlouhá do kopců']);
});

test('no set: how long or how far, with the category', () => {
  expect(titleSuggestions({ current: 'x', sport: 'bike', durationSec: 7980 })).toEqual(['Bike 2h13']);
  expect(sizeTitle({ sport: 'run', categoryLabel: 'Endurance', distanceM: 12100, durationSec: 3600 })).toBe('Run Endurance 12km');
  expect(sizeTitle({ sport: 'swim', distanceM: 3180 })).toBe('Swim 3200m');
  expect(sizeTitle({ sport: 'bike', durationSec: 0 })).toBeNull();
  expect(sizeTitle({ sport: 'yoga', durationSec: 3600 })).toBeNull();
});

test('never offers the name it already has, nor the same one twice', () => {
  const out = titleSuggestions({
    current: 'bike 5x8min', laps: LAPS, sport: 'bike', planTitle: 'Bike LT2 5×8min', originalTitle: 'Morning Ride', used,
  });
  expect(out).toEqual(['Bike LT2 5x8min', 'Morning Ride']);
});

test('keeps the list short and a place for the plan and the watch', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ title: `Tempo number ${i}` }));
  const out = titleSuggestions({ current: 'tempo', query: 'tempo', used: many, planTitle: 'Plan A', originalTitle: 'Afternoon Ride' });
  expect(out).toHaveLength(6);
  expect(out.slice(-2)).toEqual(['Plan A', 'Afternoon Ride']);
});
