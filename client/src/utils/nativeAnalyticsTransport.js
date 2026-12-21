/**
 * Analytics transport for the native app.
 *
 * gtag.js sends nothing from inside the iOS app: the page is served from
 * capacitor://localhost and gtag drops hits from a non-http(s) page. Measured
 * 2026-12-20, GA had 0 iOS users in 30 days against 68 in our database, so
 * every event the app fires (store_*, premium_gate_shown, page views) was lost.
 *
 * In the app, window.gtag is replaced by this queue. It batches events and posts
 * them to our server (/api/analytics/collect), which forwards them to GA4 over
 * the Measurement Protocol. Call sites keep calling trackEvent/gtag as before.
 */

const SESSION_KEY = 'lachart_ga_session';
// GA's own session timeout.
const SESSION_GAP_MS = 30 * 60 * 1000;
// GA accepts 25 events per request.
const MAX_BATCH = 25;

/** GA session: a new one after 30 min of silence, as gtag would start. */
export function nextSession(stored, now) {
  if (stored && Number.isFinite(stored.id) && Number.isFinite(stored.last) && now - stored.last < SESSION_GAP_MS) {
    return { id: stored.id, last: now };
  }
  return { id: Math.floor(now / 1000), last: now };
}

function readSession(storage) {
  try { return JSON.parse(storage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
}

function writeSession(storage, s) {
  try { storage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

/**
 * A gtag-compatible function that queues events and hands batches to `send`.
 * Returns the function with `.flush()` attached.
 */
export function createNativeGtag({
  clientId,
  userProperties = {},
  send,
  storage = window.localStorage,
  now = () => Date.now(),
  flushDelayMs = 3000,
  schedule = (fn, ms) => setTimeout(fn, ms),
}) {
  const props = { ...userProperties };
  let queue = [];
  let timer = null;
  let sessionId = null;

  const flush = () => {
    timer = null;
    while (queue.length) {
      const events = queue.splice(0, MAX_BATCH);
      try {
        send({ client_id: clientId, session_id: sessionId, user_properties: { ...props }, events });
      } catch { /* analytics never breaks the app */ }
    }
  };

  const gtag = (command, a, b) => {
    if (command === 'set' && a === 'user_properties' && b && typeof b === 'object') {
      Object.assign(props, b);
      return;
    }
    if (command !== 'event' || typeof a !== 'string') return; // 'js', 'config': nothing to send
    const s = nextSession(readSession(storage), now());
    writeSession(storage, s);
    sessionId = s.id;
    queue.push({ name: a, params: b && typeof b === 'object' ? { ...b } : {} });
    if (queue.length >= MAX_BATCH) flush();
    else if (!timer) timer = schedule(flush, flushDelayMs);
  };
  gtag.flush = flush;
  return gtag;
}

/** POST a batch to the relay; keepalive lets it finish while the app backgrounds. */
export function postToRelay(apiBaseUrl, payload) {
  let token = null;
  try { token = localStorage.getItem('token') || localStorage.getItem('authToken'); } catch { /* ignore */ }
  return fetch(`${apiBaseUrl}/api/analytics/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

/** Install the queue as window.gtag and flush when the app leaves the screen. */
export function installNativeGtag({ apiBaseUrl, clientId, userProperties }) {
  const gtag = createNativeGtag({
    clientId,
    userProperties,
    send: (payload) => postToRelay(apiBaseUrl, payload),
  });
  window.gtag = gtag;
  const flushNow = () => gtag.flush();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow();
  });
  window.addEventListener('pagehide', flushNow);
  return gtag;
}
