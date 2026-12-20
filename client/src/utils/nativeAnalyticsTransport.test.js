import { createNativeGtag, nextSession } from './nativeAnalyticsTransport';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

describe('nextSession', () => {
  it('keeps the session within 30 minutes and starts a new one after', () => {
    const t0 = 1_800_000_000_000;
    const s = nextSession(null, t0);
    expect(s.id).toBe(Math.floor(t0 / 1000));
    expect(nextSession(s, t0 + 29 * 60 * 1000).id).toBe(s.id);
    expect(nextSession({ ...s, last: t0 }, t0 + 31 * 60 * 1000).id).toBe(Math.floor((t0 + 31 * 60 * 1000) / 1000));
    expect(nextSession({ id: 'x' }, t0).id).toBe(Math.floor(t0 / 1000));
  });
});

describe('createNativeGtag', () => {
  function setup() {
    const sent = [];
    let pending = null;
    const gtag = createNativeGtag({
      clientId: 'cid',
      userProperties: { app_platform: 'ios', app_mode: 'native_app' },
      send: (p) => sent.push(p),
      storage: memoryStorage(),
      now: () => 1_800_000_000_000,
      schedule: (fn) => { pending = fn; return 1; },
    });
    return { gtag, sent, runTimer: () => pending && pending() };
  }

  it('batches events and sends them with client, session and user properties', () => {
    const { gtag, sent, runTimer } = setup();
    gtag('js', new Date());
    gtag('config', 'G-X', {});
    gtag('event', 'page_view', { page_path: '/settings' });
    gtag('set', 'user_properties', { plan: 'free' });
    gtag('event', 'store_unavailable', { reason: 'no_key' });
    expect(sent).toHaveLength(0);
    runTimer();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      client_id: 'cid',
      session_id: 1_800_000_000,
      user_properties: { app_platform: 'ios', app_mode: 'native_app', plan: 'free' },
      events: [
        { name: 'page_view', params: { page_path: '/settings' } },
        { name: 'store_unavailable', params: { reason: 'no_key' } },
      ],
    });
  });

  it('flushes at 25 events and on demand, and never throws from send', () => {
    const { gtag, sent } = setup();
    for (let i = 0; i < 26; i += 1) gtag('event', `e${i}`);
    expect(sent).toHaveLength(1);
    expect(sent[0].events).toHaveLength(25);
    gtag.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1].events.map((e) => e.name)).toEqual(['e25']);

    const throwing = createNativeGtag({ clientId: 'c', send: () => { throw new Error('x'); }, storage: memoryStorage(), schedule: () => 1 });
    throwing('event', 'a');
    expect(() => throwing.flush()).not.toThrow();
  });
});
