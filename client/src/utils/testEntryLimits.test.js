import { isPlausibleTestDate, stageEntryErrors } from './testEntryLimits';
import { lowestBikeWatts } from './lactateThresholdEngine';

const rows = (...pairs) => pairs.map(([power, lactate]) => ({ power, lactate }));
const swim = { sport: 'swim', inputMode: 'pace' };

describe('stageEntryErrors', () => {
  it('names the stage whose pace has more than 59 seconds', () => {
    expect(stageEntryErrors(rows(['3:50', 1.2], ['3.61', 1.4], ['3:61', 2]), swim))
      .toEqual([{ index: 1, field: 'power', value: '3.61' }, { index: 2, field: 'power', value: '3:61' }]);
  });
  it('accepts paces as typed and as stored seconds', () => {
    expect(stageEntryErrors(rows(['0:58', 1.2], [235, '1,4']), swim)).toEqual([]);
  });
  it('reads speeds and watts as numbers', () => {
    expect(stageEntryErrors(rows(['13.5', 1.2]), { sport: 'run', inputMode: 'speed' })).toEqual([]);
    expect(stageEntryErrors(rows(['20', 1.2]), { sport: 'bike', inputMode: 'pace' })).toEqual([]);
  });
  it('refuses a lactate with a lost decimal point, not a high one', () => {
    expect(stageEntryErrors(rows([300, '18.6'], [320, '186']), { sport: 'bike' }))
      .toEqual([{ index: 1, field: 'lactate', value: '186' }]);
  });
  it('ignores rows that are not saved', () => {
    expect(stageEntryErrors(rows(['3.61', ''], ['', 186]), swim)).toEqual([]);
  });
});

it('isPlausibleTestDate refuses years nobody tested in', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  expect(isPlausibleTestDate('2626-04-24', now)).toBe(false);
  expect(isPlausibleTestDate('0026-04-24', now)).toBe(false);
  expect(isPlausibleTestDate('2027-01-02', now)).toBe(true);
  expect(isPlausibleTestDate('1997-06-03', now)).toBe(true);
});

describe('lowestBikeWatts', () => {
  const stages = (...watts) => watts.map((power) => ({ power, lactate: 2 }));
  it('keeps low stages that follow the steps of the test', () => {
    expect(lowestBikeWatts(stages(20, 30, 40, 50, 60, 70))).toBe(20);
    expect(lowestBikeWatts(stages(10, 21, 32, 43, 54, 65))).toBe(10);
    expect(lowestBikeWatts(stages(20, 40, 50))).toBe(20);
    expect(lowestBikeWatts(stages(40, 80, 120, 160))).toBe(40);
  });
  it('still leaves out typos and the resting sample', () => {
    expect(lowestBikeWatts(stages(170, 190, 21, 230, 250, 270))).toBe(50);
    expect(lowestBikeWatts(stages(133, 148, 177, 207, 221, 236, 2.6, 295))).toBe(50);
    expect(lowestBikeWatts(stages(0, 100, 120, 140))).toBe(50);
  });
  it('does not take a recovery sample for a stage', () => {
    expect(lowestBikeWatts([...stages(60, 90, 120), { power: 40, lactate: 6, intervalType: 'recovery' }])).toBe(50);
  });
});
