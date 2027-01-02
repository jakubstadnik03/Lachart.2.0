import { clearHomeCaches, syncLinkedSources } from './hardRefresh';
import { autoSyncGarminActivities, autoSyncStravaActivities, clearApiCache, clearRaceEventsCache } from '../services/api';
import { autoSyncAppleHealth } from './appleHealthAutoSync';

jest.mock('../services/api', () => ({
  autoSyncGarminActivities: jest.fn(), autoSyncStravaActivities: jest.fn(), clearApiCache: jest.fn(),
  clearRaceEventsCache: jest.fn(), invalidateTrainingCaches: jest.fn(),
}));
jest.mock('../services/wellnessData', () => ({ invalidateWellnessCache: jest.fn() }));
jest.mock('./appleHealthAutoSync', () => ({ autoSyncAppleHealth: jest.fn() }));

const NOW = 1_800_000_000_000;
// What the server sends: who the Strava athlete is, never the token.
const both = { strava: { athleteId: 1 }, garmin: { athleteId: 'g' } };

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  autoSyncStravaActivities.mockReset().mockResolvedValue({ imported: 0, updated: 0 });
  autoSyncGarminActivities.mockReset().mockResolvedValue({ imported: 0, updated: 0 });
  autoSyncAppleHealth.mockReset().mockResolvedValue({ skipped: 'unsupported' });
});

it('asks Strava for a profile that carries no access token', async () => {
  autoSyncStravaActivities.mockResolvedValue({ imported: 2, updated: 0 });
  const r = await syncLinkedSources({ strava: { athleteId: 1 } }, { now: NOW });
  expect(autoSyncStravaActivities).toHaveBeenCalledWith({ force: true });
  expect(autoSyncGarminActivities).not.toHaveBeenCalled();
  expect(autoSyncAppleHealth).toHaveBeenCalledWith({ force: true });
  expect(r).toEqual({ changed: true, strava: { imported: 2, updated: 0 }, timedOut: false });
});

it('spares Strava for a minute and Garmin for a quarter of an hour', async () => {
  await syncLinkedSources(both, { now: NOW });
  await syncLinkedSources(both, { now: NOW + 30_000 });
  expect(autoSyncStravaActivities).toHaveBeenCalledTimes(1);
  await syncLinkedSources(both, { now: NOW + 61_000 });
  expect(autoSyncStravaActivities).toHaveBeenCalledTimes(2);
  expect(autoSyncGarminActivities).toHaveBeenCalledTimes(1);
  await syncLinkedSources(both, { now: NOW + 16 * 60_000 });
  expect(autoSyncGarminActivities).toHaveBeenCalledTimes(2);
});

it('survives a source that fails, and does not wait for one that hangs', async () => {
  autoSyncStravaActivities.mockRejectedValue(new Error('down'));
  await expect(syncLinkedSources(both, { now: NOW })).resolves.toMatchObject({ changed: false, strava: null });
  autoSyncAppleHealth.mockReturnValue(new Promise(() => {}));
  await expect(syncLinkedSources({}, { now: NOW, waitMs: 5 })).resolves.toMatchObject({ changed: false, timedOut: true });
});

it('drops the saved tests of this athlete and the api copies', () => {
  localStorage.setItem('athleteTests_v1_a', '[]');
  localStorage.setItem('athleteTests_v1_b', '[]');
  clearHomeCaches('a');
  expect(localStorage.getItem('athleteTests_v1_a')).toBeNull();
  expect(localStorage.getItem('athleteTests_v1_b')).toBe('[]');
  expect(clearApiCache).toHaveBeenCalled();
  expect(clearRaceEventsCache).toHaveBeenCalled();
});
