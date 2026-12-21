// Plain node: NODE_PATH=<server>/node_modules node utils/gaMeasurementProtocol.test.js
const assert = require('assert');
const { buildMpPayload, sendToGa } = require('./gaMeasurementProtocol');

const now = Date.parse('2026-12-20T20:00:00Z');
const base = { client_id: 'c1', session_id: 1797800000, user_properties: { app_platform: 'ios', app_mode: 'native_app' } };

// Browser traffic and empty batches are refused.
assert.strictEqual(buildMpPayload({ ...base, user_properties: { app_platform: 'web' }, events: [{ name: 'x' }] }, { now }), null);
assert.strictEqual(buildMpPayload({ ...base, events: [] }, { now }), null);
assert.strictEqual(buildMpPayload({ ...base, client_id: '', events: [{ name: 'x' }] }, { now }), null);
assert.strictEqual(buildMpPayload(null), null);

const p = buildMpPayload({
  ...base,
  events: [
    { name: 'store_unavailable', params: { plan: 'pro', ok: true, n: 3, obj: { a: 1 }, 'bad-key': 1, ga_x: 1, long: 'x'.repeat(300), timestamp: '2026-12-20T19:59:00Z' } },
    { name: 'ga_reserved' }, { name: '9starts_with_digit' }, { name: 'old', params: { timestamp: '2026-12-01T00:00:00Z' } },
  ],
}, { userId: 'u1', now });
assert.strictEqual(p.user_id, 'u1');
assert.deepStrictEqual(p.user_properties, { app_platform: { value: 'ios' }, app_mode: { value: 'native_app' } });
assert.deepStrictEqual(p.events.map((e) => e.name), ['store_unavailable', 'old']);
const e = p.events[0];
assert.deepStrictEqual(Object.keys(e.params).sort(), ['engagement_time_msec', 'long', 'n', 'ok', 'plan', 'session_id']);
assert.strictEqual(e.params.ok, 'true');
assert.strictEqual(e.params.long.length, 100);
assert.strictEqual(e.params.session_id, '1797800000');
assert.strictEqual(e.timestamp_micros, Date.parse('2026-12-20T19:59:00Z') * 1000);
// Too old for GA: sent without its own time rather than rejected.
assert.strictEqual(p.events[1].timestamp_micros, undefined);

// At most 25 events.
const many = buildMpPayload({ ...base, events: Array.from({ length: 40 }, () => ({ name: 'e' })) }, { now });
assert.strictEqual(many.events.length, 25);

(async () => {
  // No secret: dropped quietly, nothing sent.
  let called = false;
  const http = { post: async () => { called = true; return { data: {} }; } };
  assert.deepStrictEqual(await sendToGa(p, { http, apiSecret: '' }), { sent: false, reason: 'no_secret' });
  assert.strictEqual(called, false);
  // With a secret it posts to GA with the measurement id; failures never throw.
  let seen;
  const ok = await sendToGa(p, { apiSecret: 's', http: { post: async (url, body, cfg) => { seen = { url, cfg }; return { data: {} }; } } });
  assert.strictEqual(ok.sent, true);
  assert.ok(seen.url.endsWith('/mp/collect'));
  assert.strictEqual(seen.cfg.params.api_secret, 's');
  const bad = await sendToGa(p, { apiSecret: 's', http: { post: async () => { const er = new Error('x'); er.response = { status: 500 }; throw er; } } });
  assert.deepStrictEqual(bad, { sent: false, reason: 'http_500' });
  console.log('gaMeasurementProtocol: all passed');
})();
