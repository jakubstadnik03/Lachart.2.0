/**
 * GA4 Measurement Protocol relay for the native app.
 *
 * gtag.js sends nothing from the iOS app: the WebView serves the app from
 * capacitor://localhost, and gtag drops hits from a non-http(s) page. Measured
 * 2026-12-20: 68 iOS users in the database over 30 days, 0 in GA. Every funnel
 * event the app fires (store_unavailable, store_purchase_*, premium_gate_shown,
 * page views) was lost.
 *
 * The app now posts its events to us and we forward them to GA here. The API
 * secret stays on the server (GA4_API_SECRET); without it the relay accepts
 * and drops, so an unset secret can never break the app.
 */
const axios = require('axios');

const MEASUREMENT_ID = process.env.GA4_MEASUREMENT_ID || 'G-HNHPQH30BL';
const MP_URL = 'https://www.google-analytics.com/mp/collect';
const MP_DEBUG_URL = 'https://www.google-analytics.com/debug/mp/collect';

// GA4 limits: 25 events a request, 40-char names, 100-char string values,
// 25 params an event, 24-char user property names, 36-char values.
const MAX_EVENTS = 25;
const MAX_PARAMS = 25;
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const USER_PROP_RE = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;
// GA reserves these prefixes; an event that uses one is rejected whole.
const RESERVED_PREFIX = /^(ga_|google_|firebase_)/i;
// Older than 72 h, GA drops the event; keep what we can and stamp the rest now.
const MAX_AGE_MS = 72 * 60 * 60 * 1000;

const APP_PLATFORMS = new Set(['ios', 'android']);

function cleanValue(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v.slice(0, 100);
  return undefined; // objects, arrays, null: GA has no use for them
}

function cleanParams(params) {
  const out = {};
  if (!params || typeof params !== 'object') return out;
  for (const [k, v] of Object.entries(params)) {
    if (Object.keys(out).length >= MAX_PARAMS - 2) break; // room for session_id + engagement
    if (!NAME_RE.test(k) || RESERVED_PREFIX.test(k)) continue;
    const c = cleanValue(v);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

/** The event's own time, if it is a usable one. */
function eventMicros(raw, now) {
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return undefined;
  if (t > now + 60 * 1000 || now - t > MAX_AGE_MS) return undefined;
  return t * 1000;
}

/**
 * Turn what the app sent into a Measurement Protocol body, or null when there is
 * nothing GA would accept. Pure, so it can be tested without a network.
 */
function buildMpPayload(body, { userId = null, now = Date.now() } = {}) {
  if (!body || typeof body !== 'object') return null;
  const clientId = typeof body.client_id === 'string' ? body.client_id.slice(0, 100) : '';
  if (!clientId) return null;

  const props = body.user_properties && typeof body.user_properties === 'object' ? body.user_properties : {};
  // This relay exists for the app; a browser has gtag.
  if (!APP_PLATFORMS.has(props.app_platform)) return null;

  const sessionId = Number(body.session_id);
  const events = [];
  for (const e of Array.isArray(body.events) ? body.events : []) {
    if (events.length >= MAX_EVENTS) break;
    const name = e && typeof e.name === 'string' ? e.name : '';
    if (!NAME_RE.test(name) || RESERVED_PREFIX.test(name)) continue;
    const params = cleanParams(e.params);
    const micros = eventMicros(params.timestamp, now);
    delete params.timestamp;
    if (Number.isFinite(sessionId) && sessionId > 0) params.session_id = String(Math.floor(sessionId));
    // Without engagement time GA counts the user but not as active.
    if (params.engagement_time_msec === undefined) params.engagement_time_msec = 1;
    events.push({ name, params, ...(micros ? { timestamp_micros: micros } : {}) });
  }
  if (!events.length) return null;

  const userProperties = {};
  for (const [k, v] of Object.entries(props)) {
    if (!USER_PROP_RE.test(k) || RESERVED_PREFIX.test(k)) continue;
    const c = cleanValue(v);
    if (c !== undefined) userProperties[k] = { value: typeof c === 'string' ? c.slice(0, 36) : c };
  }

  return {
    client_id: clientId,
    ...(userId ? { user_id: String(userId) } : {}),
    user_properties: userProperties,
    events,
  };
}

let warnedNoSecret = false;

/**
 * Send to GA. Resolves to { sent, reason } and never throws: analytics must not
 * cost the app a request. `debug` uses GA's validation endpoint, which answers
 * with what it would reject and records nothing.
 */
async function sendToGa(payload, { http = axios, apiSecret = process.env.GA4_API_SECRET, debug = false } = {}) {
  if (!payload) return { sent: false, reason: 'empty' };
  if (!apiSecret && !debug) {
    if (!warnedNoSecret) {
      warnedNoSecret = true;
      console.warn('[ga-relay] GA4_API_SECRET is not set; native app events are dropped.');
    }
    return { sent: false, reason: 'no_secret' };
  }
  try {
    const res = await http.post(debug ? MP_DEBUG_URL : MP_URL, payload, {
      params: { measurement_id: MEASUREMENT_ID, api_secret: apiSecret || 'debug' },
      timeout: 5000,
    });
    return { sent: true, ...(debug ? { validation: res.data } : {}) };
  } catch (err) {
    return { sent: false, reason: err?.response?.status ? `http_${err.response.status}` : 'network' };
  }
}

module.exports = { buildMpPayload, sendToGa, MEASUREMENT_ID };
