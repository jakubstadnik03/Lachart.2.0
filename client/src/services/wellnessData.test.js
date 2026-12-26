import { mergeWellnessDays } from './wellnessData';

jest.mock('./api', () => ({ getAppleHealthWellness: jest.fn(), getGarminWellness: jest.fn() }));

describe('mergeWellnessDays', () => {
  const apple = [{ date: '2026-12-26', hrvMs: 98, sleepMinutes: 459, restingHeartRate: null, sleepSegments: [] }];
  const garmin = [
    { date: '2026-12-25', hrvMs: 90 },
    { date: '2026-12-26', hrvMs: 80, restingHeartRate: 49, sleepScore: 84, sleepSegments: [{ stage: 'deep' }] },
  ];

  it('fills the gaps from Garmin and says which value came from where', () => {
    const [first, second] = mergeWellnessDays(apple, garmin, 'apple', 'garmin');
    expect(first.sources).toEqual({ hrvMs: 'garmin' });
    expect(second).toMatchObject({ hrvMs: 98, restingHeartRate: 49, sleepScore: 84 });
    expect(second.sources).toEqual({
      hrvMs: 'apple', sleepMinutes: 'apple', restingHeartRate: 'garmin', sleepScore: 'garmin', sleepSegments: 'garmin',
    });
  });

  it('keeps the sources through a later merge and does not touch the input', () => {
    const once = mergeWellnessDays(apple, garmin, 'apple', 'garmin');
    const twice = mergeWellnessDays(once, [{ date: '2026-12-26', activeKcal: 500 }]);
    expect(twice[1].sources).toEqual(once[1].sources);
    expect(twice[1].activeKcal).toBe(500);
    expect(apple[0].sources).toBeUndefined();
  });
});
