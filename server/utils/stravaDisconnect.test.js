/**
 * Plain Node, no jest:
 *
 *   node server/utils/stravaDisconnect.test.js
 *
 * Two silent Strava failures found in the 2026-12-20 production audit:
 *
 * 1. Disconnecting only erased our copy of the tokens. Strava kept the
 *    authorisation and pushed ~1300 activities a month for 31 athletes to a
 *    webhook that no longer knew whose they were.
 * 2. Athletes who unticked activity access on Strava's consent screen saw
 *    "Connected" over an empty calendar: the backfill wrote `needs_reauth`
 *    and nothing ever showed it.
 */

'use strict';

const assert = require('assert');
const { revokeStravaAccess } = require('./stravaToken');
const { stravaScopeMissesActivities } = require('./stravaAuthError');
const { reconnectState, stravaReconnectReason } = require('./integrationReconnect');

const future = () => Math.floor(Date.now() / 1000) + 3600;
const past = () => Math.floor(Date.now() / 1000) - 3600;

/** Records every call and answers from `routes` (url → fn returning data, or throwing). */
function fakeHttp(routes = {}) {
  const calls = [];
  return {
    calls,
    async post(url, body, config) {
      calls.push({ url, body, config });
      const handler = routes[url];
      if (!handler) return { data: {} };
      return { data: handler(body, config) };
    },
  };
}

(async () => {
  // --- granted scope on the OAuth callback ---------------------------------
  assert.strictEqual(stravaScopeMissesActivities('read,activity:read_all,profile:read_all'), false);
  assert.strictEqual(stravaScopeMissesActivities('read,activity:read'), false, 'plain activity:read is enough');
  assert.strictEqual(stravaScopeMissesActivities('read,profile:read_all'), true, 'activity box unticked');
  assert.strictEqual(stravaScopeMissesActivities('read'), true);
  assert.strictEqual(stravaScopeMissesActivities(undefined), false, 'absent scope proves nothing');
  assert.strictEqual(stravaScopeMissesActivities(''), false);

  // --- auth failure → reconnect reason --------------------------------------
  assert.strictEqual(stravaReconnectReason('scope_missing:activity:read_permission'), 'permission');
  assert.strictEqual(stravaReconnectReason('token_invalid:access_token'), 'unauthorized');
  assert.strictEqual(stravaReconnectReason(null), 'refresh_failed');

  // --- status endpoint reads a stopped backfill as "reconnect" -------------
  const since = new Date('2026-12-01T10:00:00Z');
  const stuck = {
    strava: {
      accessToken: 'tok',
      backfillState: 'needs_reauth',
      backfillLastError: 'scope_missing:activity:read_permission',
      backfillLastProgressAt: since,
    },
  };
  assert.deepStrictEqual(reconnectState(stuck, 'strava'), {
    needsReconnect: true, reconnectReason: 'permission', needsReconnectSince: since,
  });
  assert.strictEqual(
    reconnectState({ strava: { accessToken: 'tok', backfillState: 'done' } }, 'strava').needsReconnect,
    false,
    'a healthy backfill raises nothing',
  );
  assert.strictEqual(
    reconnectState({ strava: { backfillState: 'needs_reauth' } }, 'strava').needsReconnect,
    false,
    'no token left means the card already says Not connected',
  );
  assert.strictEqual(
    reconnectState({ garmin: { backfillState: 'needs_reauth' } }, 'garmin').needsReconnect,
    false,
    'Strava-only rule',
  );
  // An explicit alert still wins over the derived one.
  const alerted = { ...stuck, integrationAlerts: { strava: { needsReconnectAt: since, reason: 'revoked' } } };
  assert.strictEqual(reconnectState(alerted, 'strava').reconnectReason, 'revoked');

  // --- disconnect revokes at Strava -----------------------------------------
  {
    const http = fakeHttp();
    const ok = await revokeStravaAccess({ strava: { accessToken: 'live', refreshToken: 'r', expiresAt: future() } }, { http });
    assert.strictEqual(ok, true);
    assert.strictEqual(http.calls.length, 1, 'a live token needs no refresh');
    assert.strictEqual(http.calls[0].url, 'https://www.strava.com/oauth/deauthorize');
    assert.strictEqual(http.calls[0].config.params.access_token, 'live');
  }
  {
    process.env.STRAVA_CLIENT_ID = 'id';
    process.env.STRAVA_CLIENT_SECRET = 'secret';
    const http = fakeHttp({ 'https://www.strava.com/oauth/token': () => ({ access_token: 'fresh' }) });
    const ok = await revokeStravaAccess({ strava: { accessToken: 'stale', refreshToken: 'r', expiresAt: past() } }, { http });
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(http.calls.map((c) => c.url), [
      'https://www.strava.com/oauth/token',
      'https://www.strava.com/oauth/deauthorize',
    ], 'an expired token is refreshed first');
    assert.strictEqual(http.calls[1].config.params.access_token, 'fresh');
  }
  {
    const http = fakeHttp({
      'https://www.strava.com/oauth/deauthorize': () => { throw Object.assign(new Error('boom'), { response: { status: 500 } }); },
    });
    const ok = await revokeStravaAccess({ strava: { accessToken: 'live', expiresAt: future() } }, { http });
    assert.strictEqual(ok, false, 'a Strava failure is reported, never thrown — disconnect must still go through');
  }
  {
    const http = fakeHttp();
    assert.strictEqual(await revokeStravaAccess({ strava: {} }, { http }), false);
    assert.strictEqual(await revokeStravaAccess(null, { http }), false);
    assert.strictEqual(http.calls.length, 0, 'nothing to revoke, nothing sent');
  }

  console.log('stravaDisconnect tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
