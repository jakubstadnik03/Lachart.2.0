import { headlineThreshold, storyOffer, storySlides, trendThreshold, writeStoryState } from './yearInSport';

const JAN = new Date(2027, 0, 5);
const user = { _id: 'u1', createdAt: '2026-03-01T00:00:00Z' };
const offer = (over = {}) => storyOffer({ user, ownDashboard: true, now: JAN, ...over });

beforeEach(() => localStorage.clear());

test('opens by itself once, in January, on your own Home', () => {
  expect(offer()).toEqual({ year: 2026, card: true, autoOpen: true });
  expect(offer({ now: new Date(2027, 1, 1) })).toMatchObject({ card: false, autoOpen: false });
  expect(offer({ ownDashboard: false })).toMatchObject({ card: false, autoOpen: false });
  expect(offer({ user: null })).toMatchObject({ card: false, autoOpen: false });
});

test('seen on another device counts, and next year starts again', () => {
  const seen = { ...user, onboarding: { yearInSportSeen: 2026 } };
  expect(offer({ user: seen })).toMatchObject({ card: true, autoOpen: false });
  expect(offer({ user: seen, now: new Date(2028, 0, 2) })).toMatchObject({ year: 2027, autoOpen: true });
});

test('the card stays after the story was seen, also for those who once put it away', () => {
  writeStoryState('u1', 2026, { seen: true });
  expect(offer()).toMatchObject({ card: true, autoOpen: false });
  writeStoryState('u1', 2026, { dismissed: true });
  expect(offer()).toMatchObject({ card: true, autoOpen: false });
});

test('a new account, a deep link and an admin looking in are left alone', () => {
  expect(offer({ user: { ...user, createdAt: '2027-01-04T00:00:00Z' } })).toMatchObject({ card: false, autoOpen: false });
  expect(offer({ search: '?openTest=1' }).autoOpen).toBe(false);
  expect(offer({ impersonating: true }).autoOpen).toBe(false);
});

const year = (over = {}) => ({
  hasStory: true, totals: { seconds: 3600, activeDays: 5 }, sports: [{ sport: 'run', avgPaceSec: 300 }], records: {}, lactate: null, ...over,
});

test('pages with nothing to say are left out', () => {
  expect(storySlides({ hasStory: false })).toEqual([]);
  expect(storySlides(year())).toEqual(['intro', 'hours', 'days', 'averages', 'end']);
  expect(storySlides(year({ totals: { seconds: 0, activeDays: 0 }, sports: [], lactate: { tests: 1, samples: 6 } }))).toEqual(['intro', 'lactate', 'end']);
  const full = year({
    sports: [{ sport: 'run', avgPaceSec: 300 }, { sport: 'bike' }], records: { week: { days: [] }, longest: {} }, fitness: [{}],
    lactate: { tests: 1, samples: 6, thresholds: [{ history: [{}], estimate: {} }] },
  });
  expect(storySlides(full)).toEqual(['intro', 'hours', 'week', 'days', 'sports', 'averages', 'records', 'fitness', 'lactate', 'thresholds', 'end']);
});

test('the threshold with a before and after leads', () => {
  const thresholds = [{ sport: 'bike', first: null }, { sport: 'run', first: {} }];
  expect(headlineThreshold({ lactate: { thresholds } }).sport).toBe('run');
  expect(headlineThreshold({ lactate: null })).toBe(null);
});

test('a threshold line needs two points', () => {
  const pick = (thresholds) => trendThreshold({ lactate: { thresholds } });
  expect(pick([{ history: [{}], estimate: null }])).toBe(null);
  expect(pick([{ sport: 'bike', history: [{}, {}] }, { sport: 'run', history: [{}], estimate: {} }]).sport).toBe('run');
  expect(pick([{ sport: 'bike', history: [{}, {}] }]).sport).toBe('bike');
});
