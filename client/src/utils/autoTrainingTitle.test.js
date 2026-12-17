import { generateTrainingTitle } from './autoTrainingTitle';
import { sessionGroup } from './sessionMatching';

const ride = [340, 350, 355, 365, 370, 380, 385, 390].flatMap((power) => [
  { intervalType: 'work', duration: '8:05', durationType: 'time', distanceMeters: 5900, power },
  { intervalType: 'recovery', duration: '2:00', durationType: 'time', power: 150 },
]);

describe('generateTrainingTitle', () => {
  test('the zone names the session, without watts', () => {
    expect(generateTrainingTitle('bike', 'lt2', ride)).toBe('Bike LT2 8x8min');
  });

  test('without a zone it gives the whole range, not the first interval', () => {
    expect(generateTrainingTitle('bike', '', ride)).toBe('Bike 8x8min 340-390W');
  });

  test('it lands in the group of the plain name', () => {
    const key = (title) => sessionGroup({ title }, { sport: 'bike' }).key;
    expect(key(generateTrainingTitle('bike', 'lt2', ride))).toBe(key('Bike LT2'));
  });

  test('runs and swims keep distance and pace', () => {
    const run = ['3:45', '3:30'].map((power) => ({ distanceMeters: 1000, duration: '3:40', power }));
    expect(generateTrainingTitle('run', 'lt2', run)).toBe('Run LT2 2x1km');
    expect(generateTrainingTitle('run', '', run)).toBe('Run 2x1km 3:30-3:45/km');
    expect(generateTrainingTitle('swim', '', [{ repeatCount: 6, distanceMeters: 100, power: 90 }])).toBe('Swim 6x100m 1:30/100m');
  });

  test('no intervals, or intervals with nothing measured', () => {
    expect(generateTrainingTitle('bike', 'recovery', [])).toBe('Bike Recovery');
    expect(generateTrainingTitle('bike', '', [])).toBe('Bike');
    expect(generateTrainingTitle('bike', 'lt2', [{ power: '' }])).toBe('Bike LT2 1x int');
  });
});
