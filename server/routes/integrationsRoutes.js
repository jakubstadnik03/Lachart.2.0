const express = require('express');
const { channel } = require('../utils/streamChannel');
const { averagePowerFromLaps } = require('../utils/lapAveragePower');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { JWT_SECRET } = require('../config/jwt.config');
const verifyToken = require('../middleware/verifyToken');
const StravaActivity = require('../models/StravaActivity');
const AppleHealthActivity = require('../models/AppleHealthActivity');
const AppleHealthWellness = require('../models/AppleHealthWellness');
const StravaStream = require('../models/StravaStream');
const GarminActivity = require('../models/GarminActivity');
const WatchActivity = require('../models/WatchActivity');
const { stravaAvatarUrlFrom } = require('../utils/stravaAvatar');
const { classifyStravaAuthError, stravaScopeMissesActivities } = require('../utils/stravaAuthError');
const {
  SIMILAR_SELECT,
  buildStructureFilter,
  applySimilarExcludeId,
  normalizeSimilarActivity,
} = require('../utils/similarActivities');
const { usedTitlesPipeline, mergeUsedTitles } = require('../utils/usedTitles');
const GarminStream = require('../models/GarminStream');
const GarminTraceArchive = require('../models/GarminTraceArchive');
const GarminWellness = require('../models/GarminWellness');
const { resolveUserPlan } = require('../middleware/featureGate');
const { resolveCoachedAccess } = require('../utils/coachedAccess');
const User = require('../models/UserModel');
const Training = require('../models/training');
const TrainingAbl = require('../abl/trainingAbl');
const { athleteHasCoachUser } = require('../utils/athleteCoachAccess');
const { lapDurationCv, lapDurationSeconds } = require('../utils/lapDurationStats');
const { notifyCoachesOfAthlete, notifyAthlete, sendNotification } = require('../utils/notificationHelper');
const { recordStravaSyncLogSafe } = require('../services/stravaSyncLogService');
const { notifyStravaImportedPush } = require('../utils/stravaImportNotifications');
const { stravaHalfCadenceToSpm } = require('../utils/cadenceDisplay');
const { sanitizeSavedAutoLaps } = require('../utils/sanitizeSavedAutoLaps');
const { findExternalDuplicate } = require('../utils/appleHealthDuplicate');
const { mapGarminSportType, garminSportOf } = require('../utils/garminSport');
const { garminHeadline } = require('../utils/garminHeadline');
const { isAdminUser } = require('../utils/isAdminUser');
const { isGarminCallbackUrl } = require('../utils/garminCallbackUrl');
// Every Strava read goes through this so the shared budget sees it — see
// utils/stravaRequest for why hand-rolled axios.get calls were a problem.
const { stravaGetInteractive } = require('../utils/stravaRequest');
const {
  flagNeedsReconnect,
  clearNeedsReconnect,
  reconnectState,
  stravaReconnectReason,
  isReconnectableAuthError,
} = require('../utils/integrationReconnect');
const router = express.Router();

// Process-wide token bucket so no single hot path can drain Strava's quota.
// take() awaits a slot inside our SAFE-headroom window (500/15min, 1800/day).
const stravaBudget = require('../utils/stravaBudget');

// ────────────────────────────────────────────────────────────────────────────
// Global Strava rate-limit memo (process-local, single-instance).
//
// Strava's rate limit is per-app, not per-user. Once we get one 429, EVERY
// subsequent request from ANY user across our app will also 429 until the
// window resets. Without this guard each user retry produced another wasted
// outbound call to Strava — burning quota on the same 429s and slowing the
// recovery. We now remember the unlock timestamp from the first 429's
// Retry-After header and short-circuit every Strava-bound endpoint until
// that moment, returning 429 to the client instantly without contacting
// Strava at all.
// ────────────────────────────────────────────────────────────────────────────
// The lockout itself now lives in utils/stravaBudget so that background
// workers share it. These wrappers keep the call sites in this file unchanged.
const stravaIsLockedNow = () => stravaBudget.isLocked();
const stravaLockoutSecondsRemaining = () => stravaBudget.lockoutSecondsRemaining();
const stravaNoteRateLimit = (retryAfterSec) => stravaBudget.noteRateLimit(retryAfterSec);
const stravaClearRateLimit = () => stravaBudget.clearRateLimit();

/** Shared 429 short-circuit for Express handlers. Returns true if the
 *  handler should bail; the response is already sent. */
function bailIfStravaLocked(res) {
  if (!stravaIsLockedNow()) return false;
  const sec = stravaLockoutSecondsRemaining();
  // Without the header a client retry policy has to guess, and guessing short
  // means hammering an endpoint that is already saying "come back later".
  res.set('Retry-After', String(sec));
  res.status(429).json({
    error: 'Strava rate limit active',
    message: `Strava API quota was exhausted. Retry in about ${Math.max(1, Math.ceil(sec / 60))} min.`,
    retryAfter: sec,
    appLevelLockout: true,
  });
  return true;
}

/** Resolve athlete user id for integration routes (pending lactate, lactate form). */
async function resolveIntegrationTargetUserId(req) {
  const userId = req.user.userId;
  const user = await User.findById(userId);
  if (!user) {
    return { ok: false, status: 404, error: 'User not found' };
  }

  let targetUserId = userId;
  const requesterRole = String(user.role || '').toLowerCase();
  const isCoachLikeRequester = ['coach', 'tester', 'testing', 'admin'].includes(requesterRole) ||
    (user.admin === true && requesterRole !== 'athlete');
  if (req.query.athleteId) {
    if (isCoachLikeRequester) {
      if (String(req.query.athleteId) === String(userId)) {
        targetUserId = userId;
      } else {
        const athlete = await User.findById(req.query.athleteId);
        if (!athlete) {
          return { ok: false, status: 404, error: 'Athlete not found' };
        }
        // Admin can access any athlete; coaches/testers must be linked
        if (requesterRole !== 'admin' && !athleteHasCoachUser(athlete, userId)) {
          return { ok: false, status: 403, error: 'This athlete does not belong to your team' };
        }
        targetUserId = req.query.athleteId;
      }
    } else if (requesterRole === 'athlete') {
      if (String(req.query.athleteId) !== String(userId)) {
        return { ok: false, status: 403, error: 'You are not authorized to view these activities' };
      }
      targetUserId = userId;
    }
  } else if (requesterRole === 'athlete') {
    targetUserId = userId;
  }

  return { ok: true, user, targetUserId };
}

/** UI/calendar uses `strava-<numericId>`; routes expect numeric Strava id or Mongo _id. */
function stripStravaActivityIdPrefix(id) {
  if (id == null) return id;
  return String(id).replace(/^strava-/i, '');
}

/**
 * One imported activity, whichever id shape the caller happens to hold.
 *
 * A training records the activity it came from in `sourceStravaActivityId` /
 * `sourceGarminActivityId`, and the two paths that write it disagree about
 * what goes in there. Trainings built on the client store the provider's own
 * id; trainings the server builds from an imported activity store that
 * activity's Mongo `_id` (trainingAbl). Both are in the database already, so
 * a route that understands only one of them is broken for half the athletes.
 *
 * The activity detail route has always accepted both. The lactate routes
 * below did not: they ran `parseInt` over the parameter, and `parseInt` of an
 * ObjectId like '68f186d538a2540fd70d3aed' is 68 — a silent wrong answer, not
 * an error. Every reading mirrored from a server-created training therefore
 * looked up Strava activity 68, missed, and was swallowed by the mirror's
 * deliberate catch. The training kept the lactate; the activity never got it;
 * and the calendar, which draws laps rather than results, went on showing the
 * session as unmeasured.
 */
function looksLikeObjectId(id) {
  const s = String(id || '');
  if (s.length !== 24) return false;
  return require('mongoose').Types.ObjectId.isValid(s);
}

async function findStravaActivityByEitherId(userId, rawId) {
  const id = stripStravaActivityIdPrefix(rawId);
  if (looksLikeObjectId(id)) return StravaActivity.findOne({ _id: id, userId });
  const stravaId = parseInt(id, 10);
  if (!Number.isFinite(stravaId) || stravaId <= 0) return null;
  return StravaActivity.findOne({ userId, stravaId });
}

async function findGarminActivityByEitherId(userId, rawId) {
  const id = String(rawId || '').replace(/^garmin-/i, '').trim();
  if (!id) return null;
  // `garminId` is a string column, so an ObjectId-shaped value is not
  // impossible there — try the document id first, then fall back.
  if (looksLikeObjectId(id)) {
    const byObjectId = await GarminActivity.findOne({ _id: id, userId });
    if (byObjectId) return byObjectId;
  }
  return GarminActivity.findOne({ userId, garminId: id });
}

// Cache for activities endpoint (2 minutes cache)
const cache = require('node-cache');
const activitiesCache = new cache({ stdTTL: 120 }); // 2 minutes cache
const stravaBackfillLocks = new Set();
/**
 * Liveness heartbeat per held backfill lock (userId -> epoch ms).
 *
 * A backfill that is merely *waiting* — 429 backoff or budget exhaustion can
 * schedule the next batch up to 30 min out — writes no DB progress during the
 * wait. Without a heartbeat the stale-resume scan (20 min) mistakes that for a
 * dead job and force-steals the lock, so a SECOND batch chain starts for the
 * same user: both walk the same cursor, double the API spend, exhaust the
 * budget sooner, back off longer, and get force-stolen again. That feedback
 * loop is what wedged history imports and starved everyone else behind
 * MAX_CONCURRENT_BACKFILLS. The heartbeat lets us tell "waiting" from "dead".
 */
const stravaBackfillHeartbeat = new Map();
/** Only a lock silent for this long may be stolen — longer than the 30 min max backoff. */
const STRAVA_BACKFILL_LOCK_TTL_MS = Number(process.env.STRAVA_BACKFILL_LOCK_TTL_MS || 45 * 60 * 1000);

/** Mark a held lock as still alive (call before every scheduled continuation). */
function stravaBackfillTouch(lockKey) {
  stravaBackfillHeartbeat.set(String(lockKey), Date.now());
}
/** Release a lock and its heartbeat together — never leak one without the other. */
function stravaBackfillRelease(lockKey) {
  const k = String(lockKey);
  stravaBackfillLocks.delete(k);
  stravaBackfillHeartbeat.delete(k);
}
/** True when a lock is held by a chain that is still heartbeating. */
function stravaBackfillIsAlive(lockKey) {
  const hb = stravaBackfillHeartbeat.get(String(lockKey));
  return !!hb && (Date.now() - hb) < STRAVA_BACKFILL_LOCK_TTL_MS;
}

const stravaManualSyncLocks = new Set();
// Max simultaneous historical backfills — keeps total API calls predictable.
// Left at 2: the days-long stalls were caused by the lock fork above, not by
// slot scarcity (a typical user's 2-year import is only a few batches). Tunable
// via env if the recovery queue ever needs to drain faster.
const MAX_CONCURRENT_BACKFILLS = Number(process.env.STRAVA_MAX_CONCURRENT_BACKFILLS || 2);
const { STRAVA_BACKFILL_LOOKBACK_DAYS } = require('../config/stravaAutoSyncConfig');

function stravaBackfillStopBeforeUnix(lookbackDays = STRAVA_BACKFILL_LOOKBACK_DAYS) {
  const days = Math.max(1, Number(lookbackDays) || STRAVA_BACKFILL_LOOKBACK_DAYS);
  return Math.floor((Date.now() - days * 24 * 60 * 60 * 1000) / 1000);
}

// Cache middleware for activities
/**
 * Drop this user's cached Strava/Garmin activity-status pages.
 *
 * Without it, importing a missing activity leaves the row saying "Import" for
 * up to two minutes because the list is served from the response cache.
 */
function invalidateActivityStatusCache(userId) {
  if (!userId) return;
  const needle = `:${String(userId)}:`;
  try {
    activitiesCache.keys()
      .filter((k) => k.includes('activity-status') && k.includes(needle))
      .forEach((k) => activitiesCache.del(k));
  } catch (e) {
    console.warn('[cache] activity-status invalidation failed:', e?.message);
  }
}

const makeActivitiesCacheMiddleware = (ttlSeconds = 120, { probeParam = null } = {}) => (req, res, next) => {
  // User-scoped cache key (prevents cross-user status/activity leaks)
  const userId = req.user?.userId ? String(req.user.userId) : 'anonymous';
  const query = { ...(req.query || {}) };
  // The probe flag must not change the key — a probe has to be able to find
  // what a live request stored.
  if (probeParam) delete query[probeParam];
  const cacheKey = `${req.method}:${req.path}:${userId}:${JSON.stringify(query)}`;
  const cachedResponse = activitiesCache.get(cacheKey);

  if (cachedResponse) {
    res.set('X-Cache', 'HIT');
    res.set('Cache-Control', `private, max-age=${ttlSeconds}`);
    return res.json(cachedResponse);
  }

  // Cache-only probe: answer "not checked yet" instead of spending a provider
  // API call. Opening a settings screen must never cost Strava quota — that
  // quota is shared by every user of the app, and the screen paints far more
  // often than the answer changes.
  if (probeParam && String(req.query?.[probeParam]) === '1') {
    res.set('X-Cache', 'MISS');
    return res.json({ notChecked: true });
  }

  // Store original json method
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    // Only cache successful responses — never cache 4xx/5xx or error bodies
    const isErrorStatus = res.statusCode < 200 || res.statusCode >= 300;
    const isErrorBody = body && typeof body === 'object' && (body.error || body.errors);
    if (!isErrorStatus && !isErrorBody) {
      activitiesCache.set(cacheKey, body, ttlSeconds);
    }
    res.set('X-Cache', 'MISS');
    res.set('Cache-Control', `private, max-age=${ttlSeconds}`);
    return originalJson(body);
  };
  next();
};

const activitiesCacheMiddleware = makeActivitiesCacheMiddleware(120);
/**
 * Longer window for the "what is missing" lists. Every miss costs Strava API
 * calls out of a budget shared by every user of this app, and a settings screen
 * that quietly re-queries on each visit is exactly how that budget gets drained
 * — 10 minutes is far fresher than the data changes.
 */
const activityStatusCacheMiddleware = makeActivitiesCacheMiddleware(600, { probeParam: 'cachedOnly' });

// Bust every cached `/activities` response for a single user. Called from
// every mutation endpoint (title edit, category, lactate update, delete)
// so the next GET /activities returns fresh data immediately instead of
// the 2-min stale snapshot. Honza reported (2026-05): "v kalendáři jsem mu
// změnil titel ... ale v Training History ten trénink nevidím" — exactly
// the failure mode this guards against.
function invalidateActivitiesCacheForUser(userId) {
  if (!userId) return;
  const uid = String(userId);
  // The cache key format is `${method}:${path}:${userId}:${query}` — there's
  // no public "delete by prefix" so we walk every key and drop matches.
  const keys = activitiesCache.keys();
  for (const key of keys) {
    if (key.includes(`:${uid}:`)) activitiesCache.del(key);
  }
}

/** Keep user-edited duration/distance/TSS when Strava sync re-fetches the activity. */
function preserveManualStravaMetrics(existing, doc) {
  if (!existing?.metricsManualized || !doc) return doc;
  if (existing.startDate != null) doc.startDate = existing.startDate;
  if (existing.movingTime != null) doc.movingTime = existing.movingTime;
  if (existing.elapsedTime != null) doc.elapsedTime = existing.elapsedTime;
  if (existing.distance != null) doc.distance = existing.distance;
  if (existing.manualTss != null) doc.manualTss = existing.manualTss;
  if (existing.tssDisplayMode != null) doc.tssDisplayMode = existing.tssDisplayMode;
  return doc;
}

// Produkční API URL pro Strava redirect (callback musí směřovat na backend)
const getStravaRedirectBase = () => {
  if (process.env.STRAVA_REDIRECT_URI) return process.env.STRAVA_REDIRECT_URI;
  const backend = process.env.BACKEND_URL || process.env.API_URL || process.env.RENDER_EXTERNAL_URL;
  if (backend) {
    const base = backend.replace(/\/$/, '');
    return `${base}/api/integrations/strava/callback`;
  }
  if (process.env.NODE_ENV === 'production') return 'https://lachart.onrender.com/api/integrations/strava/callback';
  return null;
};

/** Must match the redirect_uri sent to Strava /oauth/authorize (required on token exchange too). */
function resolveStravaOAuthRedirectUri(req) {
  let redirectUri = getStravaRedirectBase();
  if (!redirectUri && req) {
    const protocol = req.protocol || 'https';
    const host = req.get('host') || 'localhost:8000';
    const isTunnel = /\.rtfd|\.ngrok|\.loca\.lt|\.trycloudflare\.com/i.test(host);
    if (isTunnel) {
      redirectUri = 'https://lachart.onrender.com/api/integrations/strava/callback';
    } else {
      redirectUri = `${protocol}://${host}/api/integrations/strava/callback`;
    }
  }
  return redirectUri || null;
}

function base64UrlEncode(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createPkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(48));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function getFrontendBaseUrl() {
  // FRONTEND_URL must be set explicitly in Render env vars to your frontend domain
  // (e.g. https://lachart.net). RENDER_EXTERNAL_URL is the BACKEND URL — do NOT
  // use it here or OAuth redirects will land on the API server instead of the React app.
  const url =
    process.env.FRONTEND_URL ||
    'http://localhost:3000';
  return url.replace(/\/$/, '');
}

function getGarminRedirectBase() {
  if (process.env.GARMIN_REDIRECT_URI) return process.env.GARMIN_REDIRECT_URI;
  const backend = process.env.BACKEND_URL || process.env.API_URL || process.env.RENDER_EXTERNAL_URL;
  if (backend) {
    const base = backend.replace(/\/$/, '');
    return `${base}/api/integrations/garmin/callback`;
  }
  if (process.env.NODE_ENV === 'production') return 'https://lachart.onrender.com/api/integrations/garmin/callback';
  return null;
}

function resolveGarminOAuthRedirectUri(req) {
  let redirectUri = getGarminRedirectBase();
  if (!redirectUri && req) {
    const protocol = req.protocol || 'https';
    const host = req.get('host') || 'localhost:8000';
    redirectUri = `${protocol}://${host}/api/integrations/garmin/callback`;
  }
  return redirectUri || null;
}

function signGarminOAuthState(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '15m' });
}

function verifyGarminOAuthState(state) {
  return jwt.verify(state, JWT_SECRET);
}

function getGarminAuthorizeUrl() {
  return process.env.GARMIN_AUTHORIZE_URL || 'https://connect.garmin.com/oauth2Confirm';
}

function getGarminTokenUrl() {
  return process.env.GARMIN_TOKEN_URL || process.env.GARMIN_OAUTH_TOKEN_URL || null;
}

function getGarminApiBaseUrl() {
  return (process.env.GARMIN_API_BASE_URL || 'https://apis.garmin.com').replace(/\/$/, '');
}

function getGarminWellnessApiBaseUrl() {
  return `${getGarminApiBaseUrl()}/wellness-api`;
}

function getGarminActivityApiBaseUrl() {
  return `${getGarminApiBaseUrl()}/activity-api`;
}

/**
 * Garmin's pull endpoints require a "pull token" alongside the user's bearer
 * token — the Health API spec documents the `token` query parameter as
 * "Pull token required for OAuth2 integrations". We were never sending it, so
 * every direct pull failed with InvalidPullTokenException and fell back to
 * backfill. Verified 2026-08-05: identical request with `token` returns HTTP
 * 200 and real activities; without it, HTTP 400.
 *
 * The token is minted in the developer portal (API Pull Token) and is
 * short-lived, so it lives in env rather than code. Without it we simply omit
 * the parameter and behave exactly as before.
 */
let pullTokenRejected = false;

function garminPullToken() {
  if (pullTokenRejected) return null;
  return process.env.GARMIN_PULL_TOKEN || null;
}

function notePullTokenRejected() {
  if (pullTokenRejected) return;
  pullTokenRejected = true;
  console.warn(
    '[Garmin] pull token missing or rejected. On-demand list calls are skipped; '
    + 'new activities arrive by push and history by backfill. No portal token to mint.'
  );
}

/** Merge the pull token into a pull request's query params when configured. */
function withGarminPullToken(params = {}) {
  const token = garminPullToken();
  return token ? { ...params, token } : params;
}

function isGarminPullTokenError(bodyOrMessage) {
  const s = typeof bodyOrMessage === 'string' ? bodyOrMessage : JSON.stringify(bodyOrMessage || '');
  return s.includes('InvalidPullTokenException')
    || s.includes('InvalidOAuthTokenException')
    || s.includes('InvalidPullToken')
    || s.includes('pull token');
}

function normalizeGarminActivityBatch(data) {
  const arr = Array.isArray(data)
    ? data
    : Array.isArray(data?.activities)
      ? data.activities
      : [];
  return arr.map((item) => {
    if (item?.summary && typeof item.summary === 'object') {
      const summary = item.summary;
      // Activity Details records carry samples and lap markers next to the
      // summary. Spreading only the summary used to throw those away, so a
      // successful pull stored the headline numbers and an empty chart.
      return {
        ...summary,
        activityId: summary.activityId || summary.summaryId || item.activityId,
        activityName: summary.activityName || summary.activityType || item.activityName,
        samples: item.samples || summary.samples,
        laps: item.laps || summary.laps,
      };
    }
    return item;
  });
}

async function fetchGarminUserPermissions(tokenData) {
  try {
    const r = await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/user/permissions`, {
      headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
      timeout: 15000,
    });
    const perms = r.data;
    return Array.isArray(perms) ? perms : (Array.isArray(perms?.permissions) ? perms.permissions : []);
  } catch (e) {
    console.warn('Garmin permissions lookup failed:', e?.response?.data || e.message);
    return null;
  }
}

/**
 * How many days a Settings "check" or a history import may read synchronously.
 * Garmin's pull API takes one day per request (24h max). Walking 90 of them
 * one after another outlives the browser call, so the button sits on
 * "Checking…" until the client gives up and it looks like nothing imported.
 */
const GARMIN_DIRECT_PULL_DAYS = 31;
const GARMIN_PULL_CONCURRENCY = 5;
// Settings → Check must answer while the athlete is still looking at the button.
// A full 31-day walk (and the second walk through /activityDetails) outlives the
// browser call, so the button sits on "Checking…" until the client gives up.
const GARMIN_STATUS_PULL_DAYS = 7;
const GARMIN_STATUS_PULL_MS = 12000;

async function fetchGarminWellnessActivitiesByDay(user, tokenData, path, startSec, endSec) {
  const CHUNK_SEC = 86400;
  const activitiesUrl = `${getGarminWellnessApiBaseUrl()}${path}`;
  const windows = [];
  for (let cursor = startSec; cursor < endSec; cursor += CHUNK_SEC) {
    windows.push([cursor, Math.min(cursor + CHUNK_SEC, endSec)]);
  }

  const pullError = (apiErr) => {
    const status = apiErr.response?.status;
    const body = apiErr.response?.data;
    const bodyStr = typeof body === 'object' ? JSON.stringify(body) : (body || '');
    console.error(`Garmin activity API error ${status} (${path}):`, body || apiErr.message);
    if (isGarminPullTokenError(bodyStr)) {
      notePullTokenRejected();
      // This is NOT a user consent problem — the old wording sent people off
      // to reconnect and toggle permissions that were already granted. Pull
      // needs the server-side pull token from the developer portal; nothing
      // the user can do from their side changes it.
      const err = new Error(
        garminPullToken()
          ? 'Garmin rejected our pull token (GARMIN_PULL_TOKEN). It is short-lived — '
            + 'generate a new one in the Garmin developer portal (API Pull Token) and update '
            + 'the server environment. Activities still arrive via Push/Ping webhooks meanwhile.'
          : 'Garmin pull is not configured on the server: the Health API requires a pull token '
            + '(query parameter "token") for OAuth2 integrations, and GARMIN_PULL_TOKEN is not set. '
            + 'Activities still arrive via Push/Ping webhooks; this only affects on-demand pulls.',
      );
      return err;
    }
    if (status === 401 || status === 403) {
      const err = new Error(
        `Garmin API access denied (${status}). Try reconnecting your Garmin account. ` +
        `Error: ${bodyStr || apiErr.message}`
      );
      err.needsReconnect = true;
      return err;
    }
    return new Error(`Garmin API returned ${status || 'network error'}: ${bodyStr || apiErr.message}`);
  };

  const batches = new Array(windows.length);
  let fatal = null;
  let next = 0;

  async function worker() {
    while (!fatal) {
      const i = next;
      next += 1;
      if (i >= windows.length) return;
      const [cursor, windowEnd] = windows[i];
      console.log(`Garmin OAuth: ${path} ${new Date(cursor * 1000).toISOString().slice(0, 10)} → ${new Date(windowEnd * 1000).toISOString().slice(0, 10)}`);
      try {
        const resp = await axios.get(activitiesUrl, {
          headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
          params: withGarminPullToken({
            uploadStartTimeInSeconds: cursor,
            uploadEndTimeInSeconds: windowEnd,
          }),
          timeout: 30000,
        });
        batches[i] = normalizeGarminActivityBatch(resp.data);
      } catch (apiErr) {
        // The summary walk and the details walk share one per-key budget.
        // A 429 on the first details day used to abandon every later day,
        // which is how a ride kept its averages and lost its laps.
        if (apiErr.response?.status === 429) {
          console.warn(`Garmin pull 429 on ${path}, waiting 65s`);
          await new Promise((r) => setTimeout(r, 65000));
          try {
            const retry = await axios.get(activitiesUrl, {
              headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
              params: withGarminPullToken({
                uploadStartTimeInSeconds: cursor,
                uploadEndTimeInSeconds: windowEnd,
              }),
              timeout: 30000,
            });
            batches[i] = normalizeGarminActivityBatch(retry.data);
            continue;
          } catch (retryErr) {
            fatal = pullError(retryErr);
            continue;
          }
        }
        fatal = pullError(apiErr);
      }
    }
  }

  const workers = Math.min(GARMIN_PULL_CONCURRENCY, windows.length || 1);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  if (fatal?.needsReconnect) {
    await flagNeedsReconnect(user?._id, 'garmin', 'unauthorized');
  }
  if (fatal) throw fatal;
  return batches.flat();
}

/**
 * Background backfill queue. Garmin's API is rate-limited (100 req/min shared
 * across the whole consumer key) and a 2-year history is ~9 chunks — firing
 * them back-to-back, possibly twice (sync-history + the pull-failure fallback
 * both used to trigger), ate the quota and most chunks died with HTTP 429, so
 * the history never arrived. This queue:
 *   - dedupes: one running job per user (a second trigger returns the job),
 *   - spaces chunk requests apart,
 *   - retries 429s after the rate-limit window instead of dropping the chunk.
 * Keyed by userId; exposed in /garmin/status for debugging.
 */
/**
 * Match a user id however it happens to be stored.
 *
 * stravaactivities.userId is an ObjectId for some users and a string for
 * others, so a query fixed on one form silently returns zero rows instead of
 * erroring. Measured: athlete 67ee3f1a… has 6229 activities as ObjectId and 0
 * as a string, which is why a coach opening that athlete saw no completed
 * trainings and an empty Form & Fitness while the athlete's own view was fine.
 */
function userIdMatch(id) {
  // mongoose is not required at module scope in this file (only inside a
  // couple of functions), so pull it in here — referencing the outer name
  // threw ReferenceError and turned every query using this helper into a 500.
  const mongooseRef = require('mongoose');
  const str = String(id);
  const forms = [str];
  if (mongooseRef.Types.ObjectId.isValid(str)) forms.push(new mongooseRef.Types.ObjectId(str));
  return forms.length > 1 ? { $in: forms } : str;
}

/**
 * Per-activity lap structure, as two scalars instead of the laps themselves.
 *
 * The activities list deliberately never ships `laps[]` — it is a list view and
 * those arrays are the bulk of the document. But a client that cannot see the
 * laps also cannot tell an interval session from a steady ride, which is what
 * the dashboard needs in order to decide which imports are worth charting. So
 * the shape is computed where the data already is and only the verdict travels:
 * how many laps, and how evenly timed they were.
 *
 * lapDurationCv is the coefficient of variation of lap durations — low means
 * regular repeats, high means a ride someone happened to lap at random. Same
 * definition the /strava/pending-lactate feed uses for its "Intervals?" badge.
 *
 * Returned as a Map keyed by `_id` string so callers can attach without
 * disturbing their own query.
 */
async function lapSignalsById(Model, match, limit) {
  const rows = await Model.aggregate([
    { $match: match },
    { $sort: { startDate: -1 } },
    { $limit: limit },
    {
      $project: {
        lapCount: { $size: { $ifNull: ['$laps', []] } },
        lapDurations: {
          $map: {
            input: { $ifNull: ['$laps', []] },
            as: 'l',
            in: {
              $ifNull: ['$$l.moving_time', { $ifNull: ['$$l.elapsed_time', 0] }],
            },
          },
        },
      },
    },
  ]).allowDiskUse(true);

  const out = new Map();
  for (const row of rows) {
    out.set(String(row._id), {
      lapCount: row.lapCount || 0,
      lapDurationCv: lapDurationCv(row.lapDurations || []),
    });
  }
  return out;
}

/**
 * Per-activity lap shape, small enough to travel with a list.
 *
 * The calendar draws the profile of a session that was done — the bars that
 * say "six by three" at a glance — and it can only do that from laps. The
 * list has always refused to ship `laps[]`, and rightly: the full array is
 * most of the document. But the card needs three numbers per lap, not twenty,
 * so the projection happens in Mongo and only `{d,m,w,s,h,l}` travels:
 * duration, distance, whichever of watts / speed / heart rate the device
 * recorded, and the lactate the athlete typed against that lap.
 *
 * Lactate rides along because a blood reading is the one number on a lap that
 * no device records and no average can replace: it belongs to that rep and
 * nothing else in the list carries it. Without it the calendar knew a session
 * had been measured only if the athlete opened it.
 *
 * Activities with fewer than three laps are dropped here rather than sent and
 * discarded — a two-lap ride has no shape to draw. Laps past `maxLaps` are cut
 * for the same reason a 300-lap swim tells the eye nothing extra; the cut is
 * plain truncation, so the bars stay honest about the part they show.
 *
 * Returned as a Map keyed by `_id` string, like lapSignalsById.
 */
async function lapProfilesById(Model, match, limit, maxLaps = 120) {
  const rows = await Model.aggregate([
    { $match: match },
    { $sort: { startDate: -1 } },
    { $limit: limit },
    {
      $project: {
        // A saved smart-detect split is the athlete's own reading of the
        // session and beats whatever the device happened to lap.
        src: {
          $cond: [
            { $gt: [{ $size: { $ifNull: ['$savedAutoLaps', []] } }, 0] },
            '$savedAutoLaps',
            { $ifNull: ['$laps', []] },
          ],
        },
      },
    },
    { $match: { $expr: { $gte: [{ $size: '$src' }, 3] } } },
    {
      $project: {
        laps: {
          $map: {
            input: { $slice: ['$src', maxLaps] },
            as: 'l',
            in: {
              d: { $ifNull: ['$$l.moving_time', { $ifNull: ['$$l.elapsed_time', 0] }] },
              // Metres. A run's set is written in distance and its lap chart
              // is drawn that way, so the card's thumbnail needs it too or the
              // two draw the same session with different proportions.
              m: { $ifNull: ['$$l.distance', 0] },
              w: { $ifNull: ['$$l.average_watts', null] },
              s: { $ifNull: ['$$l.average_speed', null] },
              h: { $ifNull: ['$$l.average_heartrate', null] },
              // mmol/L, typed by hand against this lap.
              l: { $ifNull: ['$$l.lactate', null] },
            },
          },
        },
      },
    },
  ]).allowDiskUse(true);

  const out = new Map();
  for (const row of rows) {
    // A null channel is a key the client will never read — drop it rather
    // than send "w":null on every lap of every run in the list.
    const laps = (row.laps || []).map((l) => {
      const lap = { d: Number(l.d) || 0 };
      if (l.m > 0) lap.m = Math.round(l.m);
      if (l.w > 0) lap.w = l.w;
      if (l.s > 0) lap.s = l.s;
      if (l.h > 0) lap.h = l.h;
      if (l.l > 0) lap.l = l.l;
      return lap;
    });
    if (laps.length >= 3) out.set(String(row._id), laps);
  }
  return out;
}

/**
 * Backfill asks Garmin to re-deliver a window of history to our webhook, and
 * the summaries and the traces are two separate requests:
 *
 *   activities       — the summary (sport, duration, distance, average HR)
 *   activityDetails  — the per-second samples, which become GarminStream
 *
 * Only the first was ever requested. Re-imported history therefore arrived with
 * no traces at all: one athlete had 76 Garmin activities and 13 streams, and
 * those 13 were only there because they happened to land as live pushes while
 * the webhook was up. Everything that reads a trace — time in zones, peak
 * efforts, threshold drift — was quietly working off a fifth of the training.
 *
 * Both are asked for per chunk. Garmin's rate limit is shared across the whole
 * consumer key, so the extra request is paced like any other rather than fired
 * alongside.
 */
const GARMIN_BACKFILL_ENDPOINTS = ['activities', 'activityDetails'];

const garminBackfillJobs = new Map();

/**
 * How far back a history import asks for.
 *
 * Garmin answers a window older than the key's minimum with HTTP 400 "start …
 * before min start time of <ISO>" — an evaluation key allowed 31 days
 * (verified 2026-08-03). The job below reads that minimum out of the refusal
 * and jumps straight to the allowed window, so asking for two years costs one
 * refused request per endpoint, not a chunk at a time. This used to default
 * to 31 as a pre-clamp, which meant that once the key was allowed more, the
 * import still stopped at a month and nobody knew. Ask for what the athlete
 * wants; let Garmin say what it permits. GARMIN_BACKFILL_MAX_DAYS narrows it
 * when there is a reason to.
 */
const GARMIN_BACKFILL_MAX_DAYS = Number(process.env.GARMIN_BACKFILL_MAX_DAYS || 730);
/** Margin: Garmin's minimum moves forward in real time, so never sit exactly on it. */
const GARMIN_BACKFILL_MIN_MARGIN_SEC = 600;

function garminBackfillEarliestStartSec() {
  return Math.floor(Date.now() / 1000)
    - GARMIN_BACKFILL_MAX_DAYS * 24 * 3600
    + GARMIN_BACKFILL_MIN_MARGIN_SEC;
}

function triggerGarminBackfillQueued(user, startSec, endSec) {
  const key = String(user._id);
  // Clamp to what the key allows. Callers still ask for 2 years (correct intent
  // once we're on a production key); this keeps the wire request legal today.
  const earliest = garminBackfillEarliestStartSec();
  const requestedStartSec = startSec;
  if (startSec < earliest) {
    startSec = earliest;
  }
  const clampedByKeyLimit = startSec !== requestedStartSec;
  if (clampedByKeyLimit) {
    console.log(
      `[Garmin backfill] requested history from ${new Date(requestedStartSec * 1000).toISOString().slice(0, 10)} ` +
      `but this key only allows ${GARMIN_BACKFILL_MAX_DAYS}d — starting at ${new Date(startSec * 1000).toISOString().slice(0, 10)}`,
    );
  }
  if (startSec >= endSec) {
    const noop = {
      running: false, total: 0, requested: 0, failed: 0, lastError: null,
      startedAt: new Date(), finishedAt: new Date(),
      clampedByKeyLimit, maxHistoryDays: GARMIN_BACKFILL_MAX_DAYS,
      historyFrom: new Date(startSec * 1000),
      firstSettled: Promise.resolve(),
    };
    garminBackfillJobs.set(key, noop);
    return noop;
  }

  const existing = garminBackfillJobs.get(key);
  if (existing?.running) {
    const existingStart = existing.historyFrom
      ? Math.floor(new Date(existing.historyFrom).getTime() / 1000)
      : null;
    // Already covering this window (or older) — keep the in-flight job.
    if (existingStart != null && existingStart <= startSec + 60) {
      console.log(`[Garmin backfill] job already running for user ${key} (${existing.requested}/${existing.total}) — not starting a duplicate`);
      return existing;
    }
    // Typical race: connect queues a 30-day "immediate" backfill, then the
    // full history import asks for 2 years and used to be refused because the
    // short job still held the slot. Release the slot so the wider window runs.
    console.log(
      `[Garmin backfill] superseding shorter job for user ${key} ` +
      `(from ${existing.historyFrom ? new Date(existing.historyFrom).toISOString().slice(0, 10) : '?'}` +
      ` → ${new Date(startSec * 1000).toISOString().slice(0, 10)})`,
    );
    existing.superseded = true;
    existing.running = false;
  }

  const MAX_CHUNK = 90 * 24 * 3600;
  const chunks = Math.max(1, Math.ceil((endSec - startSec) / MAX_CHUNK));
  // Each chunk is asked for once per endpoint, so progress counts requests.
  const total = chunks * GARMIN_BACKFILL_ENDPOINTS.length;
  const job = {
    running: true,
    total,
    chunks,
    endpoints: [...GARMIN_BACKFILL_ENDPOINTS],
    requested: 0,
    failed: 0,
    lastError: null,
    startedAt: new Date(),
    finishedAt: null,
    // Surfaced in /garmin/status so the UI can tell the user how much history
    // is actually obtainable instead of implying a full 2-year import.
    clampedByKeyLimit,
    maxHistoryDays: GARMIN_BACKFILL_MAX_DAYS,
    historyFrom: new Date(startSec * 1000),
    skipEndpoints: [],
  };
  let resolveFirst = () => {};
  job.firstSettled = new Promise((resolve) => { resolveFirst = resolve; });
  const noteFirst = () => {
    if (job._notedFirst) return;
    job._notedFirst = true;
    resolveFirst();
  };
  garminBackfillJobs.set(key, job);

  (async () => {
    const SPACING_MS = 2000;      // gentle pacing between chunk requests
    const RATE_LIMIT_WAIT_MS = 65_000; // Garmin limit window is 1 minute
    try {
      const tokenData = await getValidGarminToken(user);
      let cursor = startSec;
      /**
       * A refusal that is about the key, not the window.
       *
       * Garmin answers an activity backfill this consumer key is not entitled
       * to with 412 and `required HISTORICAL_DATA_EXPORT`. That verdict is
       * the same for every chunk, so grinding on asks the rest of the window
       * twice over and collects a 429 on most of them. A refusal of the
       * traces endpoint alone does not mean the summaries were refused.
       */
      let jobDenied = null;
      while (cursor < endSec && !jobDenied && !job.superseded) {
        const chunkEnd = Math.min(cursor + MAX_CHUNK, endSec);
        const rangeLabel = `${new Date(cursor * 1000).toISOString().slice(0, 10)} → ${new Date(chunkEnd * 1000).toISOString().slice(0, 10)}`;
        let nextCursor = chunkEnd;
        // A window older than the key's minimum is refused for every endpoint,
        // not just the one that discovered it — so the whole chunk moves on.
        let chunkOutOfRange = false;

        for (const endpoint of GARMIN_BACKFILL_ENDPOINTS) {
          if (chunkOutOfRange || jobDenied) break;
          if (job.skipEndpoints.includes(endpoint)) continue;
          const url = `${getGarminWellnessApiBaseUrl()}/rest/backfill/${endpoint}`;
          let attempt = 0;
          for (;;) {
            try {
              const resp = await axios.get(url, {
                headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
                params: {
                  summaryStartTimeInSeconds: cursor,
                  summaryEndTimeInSeconds: chunkEnd,
                },
                timeout: 30000,
                // 409 = Garmin already has this window queued — success for us.
                validateStatus: (s) => s === 202 || s === 200 || s === 409,
              });
              console.log(`[Garmin backfill] requested ${endpoint} ${rangeLabel} (HTTP ${resp.status}, ${job.requested + 1}/${job.total})`);
              job.requested += 1;
              noteFirst();
              break;
            } catch (e) {
              const status = e?.response?.status;
              const body = e?.response?.data;
              const bodyStr = typeof body === 'object' ? JSON.stringify(body) : String(body || e.message || '');
              // Garmin caps how far back this consumer key may backfill
              // (evaluation keys ≈ 1 month): HTTP 400 "start … before min start
              // time of <ISO>". Requesting anything older is pointless — parse
              // the minimum and jump the queue straight to the allowed window.
              //
              // The minimum is MOVING (computed as now-31d at request time), so
              // jumping exactly onto it loses the race forever: 2s later the
              // minimum is 2s further and the request 400s again, in a loop.
              // Jump PAST it with a healthy margin (losing 10 min of the oldest
              // data in a month-wide window is irrelevant), and cap the number
              // of skips as a belt-and-braces guard against any future loop.
              const MIN_START_MARGIN_SEC = 600;
              const MAX_MIN_START_SKIPS = 5;
              const minStart = status === 400
                ? bodyStr.match(/min start time of (\d{4}-\d{2}-\d{2}T[0-9:.]+Z)/)?.[1]
                : null;
              if (minStart) {
                const minSec = Math.floor(new Date(minStart).getTime() / 1000);
                const skips = (job.skippedBeforeMin || 0) + 1;
                if (Number.isFinite(minSec) && minSec > cursor && skips <= MAX_MIN_START_SKIPS) {
                  job.skippedBeforeMin = skips;
                  job.minBackfillStart = minStart;
                  console.warn(`[Garmin backfill] ${rangeLabel} is older than this key's minimum (${minStart}) — skipping ahead to the allowed window (+${MIN_START_MARGIN_SEC}s margin)`);
                  nextCursor = minSec + MIN_START_MARGIN_SEC;
                  chunkOutOfRange = true;
                  noteFirst();
                  break;
                }
                if (skips > MAX_MIN_START_SKIPS) {
                  job.failed += 1;
                  job.lastError = { status, body: `min-start skip limit reached (${bodyStr.slice(0, 200)})`, range: rangeLabel };
                  console.error(`[Garmin backfill] ${rangeLabel}: hit the min-start skip limit — giving up on this chunk to avoid a request loop`);
                  chunkOutOfRange = true;
                  break;
                }
              }
              if (status === 429 && attempt < 3) {
                attempt += 1;
                console.warn(`[Garmin backfill] HTTP 429 rate-limited on ${endpoint} ${rangeLabel} — waiting ${RATE_LIMIT_WAIT_MS / 1000}s, retry ${attempt}/3`);
                await new Promise((r) => setTimeout(r, RATE_LIMIT_WAIT_MS));
                continue;
              }
              job.failed += 1;
              job.lastError = { status: status || null, body: bodyStr.slice(0, 300), range: rangeLabel, endpoint };
              console.error(`[Garmin backfill] ${endpoint} ${rangeLabel} failed permanently (HTTP ${status || '?'}):`, body || e.message);
              noteFirst();
              // A missing traces endpoint is not a missing history. Garmin's
              // own spec backfills activity details through /backfill/activities;
              // a 412/404 on activityDetails used to abandon every later
              // summary chunk, so Import History reported success and then
              // delivered nothing past the first window.
              const historicalDenied = status === 412 && /HISTORICAL_DATA_EXPORT|Access denied/i.test(bodyStr);
              const endpointMissing = status === 404
                || (status === 400 && /not enabled|unknown summary|Endpoint not enabled|CONNECT_ACTIVITY/i.test(bodyStr));
              if (endpoint === 'activities' && (historicalDenied || endpointMissing)) {
                jobDenied = bodyStr.slice(0, 300);
                job.denied = jobDenied;
                console.error('[Garmin backfill] abandoning the run: activity history itself was refused, so every remaining chunk would be refused the same way');
              } else if (historicalDenied || endpointMissing) {
                if (!job.skipEndpoints.includes(endpoint)) job.skipEndpoints.push(endpoint);
                console.warn(`[Garmin backfill] ${endpoint} is not available on this key — activity summaries will still be requested`);
              }
              break;
            }
          }
          // Pace the sibling request the same as a chunk boundary — the rate
          // limit is per consumer key, shared with every other LaChart user.
          if (!chunkOutOfRange) await new Promise((r) => setTimeout(r, SPACING_MS));
        }

        cursor = nextCursor;
        if (cursor < endSec) await new Promise((r) => setTimeout(r, SPACING_MS));
      }
    } catch (e) {
      job.lastError = { status: null, body: String(e?.message || e).slice(0, 300) };
      console.error('[Garmin backfill] job crashed:', e?.message || e);
    } finally {
      noteFirst();
      job.running = false;
      job.finishedAt = new Date();
      console.log(`[Garmin backfill] finished for user ${key}: ${job.requested}/${job.total} requests sent `
        + `(${job.chunks} window(s) × ${job.endpoints.join('+')}), ${job.failed} failed` +
        (job.denied ? ' — ABANDONED: consumer key not entitled to backfill' : '') +
        (job.skippedBeforeMin ? `, ${job.skippedBeforeMin} skipped (older than this key's min backfill start ${job.minBackfillStart})` : '') +
        (job.lastError ? ` (last error HTTP ${job.lastError.status}: ${job.lastError.body})` : ''));
    }
  })();

  return job;
}

/**
 * Fetch Garmin activities for sync. On OAuth pull-token failure, triggers backfill
 * and returns empty activities with backfillPending instead of throwing.
 */
async function fetchGarminActivitiesForSync(user, since = null) {
  try {
    const activities = await getGarminActivities(user, since, { withDetails: true });
    return { activities, backfillPending: false, backfillChunks: 0, message: null };
  } catch (err) {
    if (!user?.garmin?.refreshToken || !isGarminPullTokenError(err.message)) {
      throw err;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    let startSec = nowSec - 7 * 24 * 3600;
    if (since) {
      const d = new Date(since);
      if (!Number.isNaN(d.getTime())) {
        startSec = Math.floor(d.getTime() / 1000);
      }
    }

    const job = triggerGarminBackfillQueued(user, startSec, nowSec);
    return {
      activities: [],
      backfillPending: true,
      backfillChunks: job.total,
      backfillError: job.lastError,
      // This message is read by athletes, not by whoever configures the server.
      // The old wording opened with "not configured on the server" and closed
      // with developer-portal instructions, so a working import read like a
      // fault report. The configuration detail belongs in the log above.
      message:
        `Garmin is sending your activities (${job.total} batch${job.total === 1 ? '' : 'es'} requested) — `
        + 'they usually arrive within a few minutes. Nothing else to do; '
        + 'your calendar fills in on its own.',
    };
  }
}

async function findUsersByGarminHealthId(healthUserId, userAccessToken = null) {
  if (!healthUserId && !userAccessToken) return [];
  const found = new Map();
  const remember = (user) => {
    if (user?._id) found.set(String(user._id), user);
  };
  // One Garmin account is sometimes connected on two LaChart logins. A push
  // names the Garmin user once; both calendars have to receive it.
  if (healthUserId) {
    const rows = await User.find({ 'garmin.athleteId': String(healthUserId) });
    for (const row of rows) remember(row);
  }
  // Newer pushes omit the access token. When one is present and the user id
  // is not one we stored, it is the only remaining link to the connection.
  if (!found.size && userAccessToken) {
    remember(await User.findOne({ 'garmin.accessToken': String(userAccessToken) }));
  }
  return [...found.values()];
}

// ---------------------------------------------------------------------------
// Garmin Health API wellness ingestion (dailies / sleeps / hrv).
// Dormant until the Garmin app is granted HEALTH_EXPORT — then these push
// payloads arrive and populate GarminWellness in the same shape as Apple
// Health, so the shared fetchWellness() UI works unchanged.
// ---------------------------------------------------------------------------

const GARMIN_WELLNESS_TYPES = new Set(['dailies', 'sleeps', 'sleep', 'hrv', 'stressDetails', 'respiration']);

/** Garmin gives a calendar date; fall back to deriving it from the start epoch. */
function garminCalendarDate(entry) {
  if (entry?.calendarDate && /^\d{4}-\d{2}-\d{2}$/.test(entry.calendarDate)) return entry.calendarDate;
  const startSec = Number(entry?.startTimeInSeconds);
  const offset = Number(entry?.startTimeOffsetInSeconds) || 0;
  if (Number.isFinite(startSec) && startSec > 0) {
    // Sleep that begins before midnight belongs to the wake-up day — shift by
    // +6h (local) before taking the date, matching the Apple aggregator.
    const local = new Date((startSec + offset + 6 * 3600) * 1000);
    return local.toISOString().slice(0, 10);
  }
  return null;
}

/** Map a Garmin `dailies` summary → wellness patch (RHR, overnight low, respiration). */
function mapGarminDaily(entry) {
  const patch = {};
  const rhr = Number(entry.restingHeartRateInBeatsPerMinute);
  if (Number.isFinite(rhr) && rhr > 0) patch.restingHeartRate = Math.round(rhr);
  const minHr = Number(entry.minHeartRateInBeatsPerMinute);
  if (Number.isFinite(minHr) && minHr >= 25 && minHr <= 120) patch.sleepingHeartRate = Math.round(minHr);
  const resp = Number(entry.averageRespirationValue ?? entry.avgRespirationValue);
  if (Number.isFinite(resp) && resp > 0) patch.respiratoryRate = Math.round(resp * 10) / 10;
  // Energy: Garmin splits the day into active and BMR kilocalories.
  const activeKcal = Number(entry.activeKilocalories);
  if (Number.isFinite(activeKcal) && activeKcal >= 0 && activeKcal < 20000) patch.activeKcal = Math.round(activeKcal);
  const bmrKcal = Number(entry.bmrKilocalories);
  if (Number.isFinite(bmrKcal) && bmrKcal > 0 && bmrKcal < 10000) patch.basalKcal = Math.round(bmrKcal);
  return patch;
}

/** Map a Garmin `sleeps` summary → wellness patch (sleep minutes, stages, hypnogram). */
function mapGarminSleep(entry) {
  const patch = {};
  const deep = Number(entry.deepSleepDurationInSeconds) || 0;
  const light = Number(entry.lightSleepDurationInSeconds) || 0;
  const rem = Number(entry.remSleepInSeconds ?? entry.remSleepDurationInSeconds) || 0;
  const awake = Number(entry.awakeDurationInSeconds) || 0;
  const unmeasurable = Number(entry.unmeasurableSleepInSeconds) || 0;
  // Devices without stage tracking send only durationInSeconds — without this
  // fallback their whole night was dropped (empty patch, no row saved).
  const asleepSec = (deep + light + rem + unmeasurable) || (Number(entry.durationInSeconds) || 0);
  if (asleepSec > 0) patch.sleepMinutes = Math.round(asleepSec / 60);
  const score = Number(entry.overallSleepScore?.value ?? entry.overallSleepScore);
  if (Number.isFinite(score) && score > 0 && score <= 100) patch.sleepScore = Math.round(score);
  const stages = {
    deepMin: Math.round(deep / 60),
    coreMin: Math.round(light / 60),
    remMin: Math.round(rem / 60),
    awakeMin: Math.round(awake / 60),
    unspecifiedMin: Math.round(unmeasurable / 60),
  };
  if (deep || light || rem || awake) patch.sleepStages = stages;

  // sleepLevelsMap: { deep:[{startTimeInSeconds,endTimeInSeconds}], light, rem, awake }
  const map = entry.sleepLevelsMap || entry.sleepLevels || null;
  if (map && typeof map === 'object') {
    const stageKey = { deep: 'deep', light: 'core', rem: 'rem', awake: 'awake' };
    const segments = [];
    for (const [gStage, intervals] of Object.entries(map)) {
      const stage = stageKey[gStage] || gStage;
      if (!Array.isArray(intervals)) continue;
      for (const iv of intervals) {
        const s = Number(iv.startTimeInSeconds);
        const e = Number(iv.endTimeInSeconds);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          segments.push({ stage, start: s * 1000, end: e * 1000 });
        }
      }
    }
    if (segments.length) {
      segments.sort((a, b) => a.start - b.start);
      patch.sleepSegments = segments;
    }
  }
  const resp = Number(entry.averageRespirationValue);
  if (Number.isFinite(resp) && resp > 0) patch.respiratoryRate = Math.round(resp * 10) / 10;
  const startSec = Number(entry.startTimeInSeconds);
  if (patch.sleepMinutes && Number.isFinite(startSec) && startSec > 0) {
    patch.sleepStart = startSec * 1000;
    patch.sleepEnd = (startSec + (Number(entry.durationInSeconds) || asleepSec + awake)) * 1000;
  }
  return patch;
}

/**
 * Is this sleep a nap beside the one already stored for the day?
 *
 * Garmin sends every sleep of a calendar day as its own record and the day has
 * one row, so an afternoon nap replaced the night. Only a shorter sleep at a
 * different time is a nap: one that overlaps the stored sleep is Garmin
 * revising that same night, and a revision may well be shorter.
 */
function isNapBeside(stored, patch) {
  if (!(stored?.sleepMinutes > patch.sleepMinutes)) return false;
  const segments = stored.sleepSegments || [];
  const start = stored.sleepStart ?? segments[0]?.start;
  const end = stored.sleepEnd ?? (segments.length ? Math.max(...segments.map((s) => s.end)) : null);
  if (start == null || end == null || patch.sleepStart == null) {
    // Nothing says when one of them was; only a clearly shorter one is a nap.
    return patch.sleepMinutes < stored.sleepMinutes / 2;
  }
  return patch.sleepStart >= end || patch.sleepEnd <= start;
}

/** Map a Garmin `hrv` summary → wellness patch (overnight average HRV in ms). */
function mapGarminHrv(entry) {
  const patch = {};
  const avg = Number(entry.lastNightAvg ?? entry.hrvSummary?.lastNightAvg);
  if (Number.isFinite(avg) && avg > 0) patch.hrvMs = Math.round(avg * 10) / 10;
  return patch;
}

function mapGarminWellnessEntry(summaryType, entry) {
  switch (summaryType) {
    case 'dailies': return mapGarminDaily(entry);
    case 'sleeps':
    case 'sleep': return mapGarminSleep(entry);
    case 'hrv': return mapGarminHrv(entry);
    case 'respiration': {
      const resp = Number(entry.averageRespirationValue ?? entry.avgRespirationValue);
      return Number.isFinite(resp) && resp > 0 ? { respiratoryRate: Math.round(resp * 10) / 10 } : {};
    }
    default: return {};
  }
}

/** Upsert one Garmin wellness day, setting only the fields present in `patch`. */
async function upsertGarminWellness(user, summaryType, entry) {
  const date = garminCalendarDate(entry);
  if (!date) return false;
  const patch = mapGarminWellnessEntry(summaryType, entry);
  if (!patch || Object.keys(patch).length === 0) return false;
  patch.source = 'garmin';
  const stored = patch.sleepMinutes
    ? await GarminWellness.findOne({ userId: user._id, date })
      .select('sleepMinutes sleepStart sleepEnd sleepSegments').lean()
    : null;
  if (!isNapBeside(stored, patch)) {
    await GarminWellness.updateOne(
      { userId: user._id, date },
      { $set: patch },
      { upsert: true }
    );
  }
  await User.updateOne(
    { _id: user._id },
    { $set: { 'garmin.lastWellnessSyncAt': new Date() } }
  ).catch(() => {});
  return true;
}

/**
 * Ask Garmin to backfill historical wellness (dailies / sleeps / hrv). Data is
 * delivered asynchronously via the same webhook, so this just queues requests.
 * No-op unless the account actually has HEALTH_EXPORT.
 */
async function triggerGarminWellnessBackfill(user, days = 30) {
  let permissions = Array.isArray(user?.garmin?.permissions) ? user.garmin.permissions : [];
  try {
    const tokenData = await getValidGarminToken(user);
    if (!permissions.includes('HEALTH_EXPORT')) {
      // Permissions may have never been stored (connected before wellness
      // support, or the callback-time lookup failed) — re-check before
      // deciding the account has no health access.
      const fresh = await fetchGarminUserPermissions(tokenData);
      if (Array.isArray(fresh)) {
        permissions = fresh;
        await User.updateOne(
          { _id: user._id },
          { $set: { 'garmin.permissions': fresh, 'garmin.permissionsCheckedAt': new Date() } }
        ).catch(() => {});
      }
    }
    if (!permissions.includes('HEALTH_EXPORT')) return { queued: false, reason: 'no_health_permission' };
    const endSec = Math.floor(Date.now() / 1000);
    const startSec = endSec - days * 24 * 3600;
    const base = getGarminWellnessApiBaseUrl();
    const types = ['dailies', 'sleeps', 'hrv'];
    let refused = 0;
    for (const t of types) {
      // Garmin caps each backfill request to ≤90 days; `days` default is well under.
      await axios.get(`${base}/rest/backfill/${t}`, {
        headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
        params: { summaryStartTimeInSeconds: startSec, summaryEndTimeInSeconds: endSec },
        timeout: 30000,
        validateStatus: (s) => s === 202 || s === 200 || s === 409,
      }).catch((e) => {
        refused += 1;
        console.warn(`[Garmin wellness backfill] ${t} failed:`, e?.response?.data || e.message);
      });
    }
    if (refused) return { queued: false, reason: 'request_failed' };
    await User.updateOne({ _id: user._id }, { $set: { 'garmin.wellnessBackfillAt': new Date() } });
    return { queued: true };
  } catch (e) {
    console.warn('[Garmin wellness backfill] token error:', e?.message);
    return { queued: false, reason: 'token_error' };
  }
}

async function processGarminWebhookPayload(payload) {
  if (!payload || typeof payload !== 'object') return { imported: 0, updated: 0, dropped: 0 };

  let imported = 0;
  let updated = 0;
  let dropped = 0;
  // Users whose activities changed — their cached /activities feed must be
  // dropped, otherwise the calendar keeps serving the stale (empty) snapshot
  // and freshly delivered activities look like they never arrived.
  const touchedUserIds = new Set();

  const isDetailsType = (t) => t === 'activityDetails' || t === 'activityDetailFiles';

  for (const [summaryType, items] of Object.entries(payload)) {
    if (!Array.isArray(items) || items.length === 0) continue;

    for (const entry of items) {
      const healthUserId = entry.userId || entry.userID || null;
      const users = await findUsersByGarminHealthId(healthUserId, entry.userAccessToken);
      if (!users.length) {
        // This is THE silent failure mode of Garmin delivery: backfill/push
        // arrives but no LaChart user matches (garmin.athleteId was never
        // stored, or the access token rotated). Without this log the server
        // just reports "0 imported" with no explanation.
        dropped += 1;
        console.warn(
          `[Garmin webhook] DROPPED ${summaryType} entry — no user matches ` +
          `garminUserId=${healthUserId || '(none)'} ` +
          `tokenPrefix=${entry.userAccessToken ? String(entry.userAccessToken).slice(0, 8) + '…' : '(none)'}. ` +
          'Fix: reconnect Garmin, or run a manual sync (it heals the stored athleteId).'
        );
        continue;
      }
      for (const user of users) {
      // Delivery diagnostic — surfaced in /garmin/status as webhookLastEventAt.
      User.updateOne({ _id: user._id }, { $set: { 'garmin.webhookLastEventAt': new Date() } })
        .catch(() => {});
      // Garmin is pushing us this athlete's data, so whatever failed earlier has
      // healed — a stale "reconnect Garmin" prompt would now be a lie. This is
      // also the only self-healing path for a 401 caused by something temporary.
      clearNeedsReconnect(user._id, 'garmin').catch(() => {});

      // Health API wellness push (dailies / sleeps / hrv). Inline summary or a
      // ping with callbackURL → fetch the array of summaries, then upsert each.
      if (GARMIN_WELLNESS_TYPES.has(summaryType)) {
        try {
          if (entry.callbackURL) {
            if (!isGarminCallbackUrl(entry.callbackURL)) {
              console.warn(`[Garmin webhook] wellness ${summaryType} ping REFUSED — callbackURL is not a Garmin host`);
              continue;
            }
            if (!garminPullToken()) {
              console.warn(`[Garmin webhook] wellness ${summaryType} ping skipped — push delivers this without a pull token`);
              continue;
            }
            const tokenData = await getValidGarminToken(user);
            // Ping callbacks are pulls too — without GARMIN_PULL_TOKEN they get
            // the same HTTP 400 InvalidPullTokenException as direct pulls.
            const resp = await axios.get(entry.callbackURL, {
              headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
              params: withGarminPullToken(),
              timeout: 30000,
            });
            const body = resp.data;
            const records = Array.isArray(body)
              ? body
              : (Array.isArray(body?.[summaryType]) ? body[summaryType] : [body]);
            for (const rec of records) {
              if (await upsertGarminWellness(user, summaryType, rec)) imported += 1;
            }
          } else if (await upsertGarminWellness(user, summaryType, entry)) {
            imported += 1;
          }
        } catch (e) {
          console.warn(`[Garmin webhook] wellness ${summaryType} failed:`, e?.response?.data || e.message);
        }
        continue;
      }

      // Activity Details push — carries samples[] + lap markers → laps + streams
      if (isDetailsType(summaryType) && (Array.isArray(entry.samples) || entry.summary) && !entry.callbackURL) {
        const r = await upsertGarminActivityDetails(user, entry);
        imported += r.imported;
        updated += r.updated;
        if (r.imported || r.updated) touchedUserIds.add(String(user._id));
        continue;
      }

      // Push payload — summary fields inline
      if ((summaryType === 'activities' || summaryType === 'manuallyUpdatedActivities')
          && (entry.summaryId || entry.activityType || entry.startTimeInSeconds)
          && !entry.callbackURL) {
        const r = await upsertGarminActivities(user, normalizeGarminActivityBatch([entry]));
        imported += r.imported;
        updated += r.updated;
        if (r.imported || r.updated) touchedUserIds.add(String(user._id));
        continue;
      }

      // Ping payload — fetch pre-formed callback URL. A ping is a pull, so
      // without a portal token there is nothing to fetch. Push sends the
      // activity in the body and never reaches this branch.
      if (entry.callbackURL) {
        if (!isGarminCallbackUrl(entry.callbackURL)) {
          console.warn(`[Garmin webhook] ${summaryType} ping REFUSED — callbackURL is not a Garmin host`);
          continue;
        }
        if (!garminPullToken()) {
          console.warn(`[Garmin webhook] ${summaryType} ping skipped — no pull token; push delivers the same data`);
          continue;
        }
        try {
          const tokenData = await getValidGarminToken(user);
          const resp = await axios.get(entry.callbackURL, {
            headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
            params: withGarminPullToken(),
            timeout: 30000,
          });
          // Details callback returns activityDetails records with samples;
          // activities callback returns plain summaries.
          const body = resp.data;
          const detailRecords = isDetailsType(summaryType)
            ? (Array.isArray(body) ? body : (Array.isArray(body?.activityDetails) ? body.activityDetails : [body]))
            : null;
          if (detailRecords && detailRecords.some((d) => Array.isArray(d?.samples) || d?.summary)) {
            for (const d of detailRecords) {
              const r = await upsertGarminActivityDetails(user, d);
              imported += r.imported;
              updated += r.updated;
              if (r.imported || r.updated) touchedUserIds.add(String(user._id));
            }
          } else {
            const acts = normalizeGarminActivityBatch(body);
            const r = await upsertGarminActivities(user, acts);
            imported += r.imported;
            updated += r.updated;
            if (r.imported || r.updated) touchedUserIds.add(String(user._id));
          }
        } catch (e) {
          console.warn('Garmin ping callback fetch failed:', e?.response?.data || e.message);
        }
      }
      }
    }
  }

  // Drop stale cached /activities responses so the new data is visible on the
  // next calendar/dashboard load instead of after the cache TTL runs out.
  for (const uid of touchedUserIds) {
    try { invalidateActivitiesCacheForUser(uid); } catch { /* cache only */ }
  }

  return { imported, updated, dropped };
}

// Apple Health is LAST so when the same workout exists in Strava/Garmin (very
// common — both feed Health) the better-quality source wins the merge.
const EXTERNAL_SOURCE_PRIORITY = ['strava', 'garmin', 'coros', 'polar', 'fit', 'apple_health'];

function getExternalSourcePriority(source) {
  const idx = EXTERNAL_SOURCE_PRIORITY.indexOf(String(source || '').toLowerCase());
  return idx === -1 ? EXTERNAL_SOURCE_PRIORITY.length : idx;
}

async function requestGarminToken({
  tokenUrl,
  clientId,
  clientSecret,
  params
}) {
  const formBase = new URLSearchParams(params || {});
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  try {
    return await axios.post(tokenUrl, formBase.toString(), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${basicAuth}`
      },
      timeout: 30000
    });
  } catch (err) {
    const status = err?.response?.status;
    // Garmin tools often send client credentials in form body.
    // Retry with body credentials for compatibility if Basic auth is rejected.
    if (status === 400 || status === 401 || status === 403) {
      const formWithClient = new URLSearchParams(formBase.toString());
      formWithClient.set('client_id', clientId);
      formWithClient.set('client_secret', clientSecret);
      return axios.post(tokenUrl, formWithClient.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        timeout: 30000
      });
    }
    throw err;
  }
}

// Import all Strava history progressively in background to avoid backend/API spikes.
//
// Backfill state is now persisted to `user.strava.backfillCursorBefore` and
// `user.strava.backfillState` on every successful batch. On server boot,
// `resumeInterruptedStravaBackfills()` (registered with the app) scans for
// users with `backfillState === 'running'` and reinvokes this function with
// their saved cursor — so a Render redeploy mid-backfill no longer silently
// drops the rest of someone's history.
async function startStravaHistoricalBackfill(userId, initialBefore = null, opts = {}) {
  // `authRetry` counts the one retry an unclear 401 is allowed. Without it,
  // the retry below restarts this function, which schedules another retry,
  // for ever — see the else branch in runBatch's catch.
  const { force = false, immediate = false, authRetry = 0 } = opts;
  const lockKey = String(userId);
  if (stravaBackfillLocks.has(lockKey)) {
    // `force` means "this looked stale, take it over" — but a chain that is
    // simply mid-backoff is NOT stale. Stealing from a live chain forks the
    // import in two, so only take over once the heartbeat has genuinely died.
    if (!force || stravaBackfillIsAlive(lockKey)) return;
    console.warn(`[StravaBackfill] taking over dead lock for user ${lockKey} (no heartbeat for >${Math.round(STRAVA_BACKFILL_LOCK_TTL_MS / 60000)}min)`);
    stravaBackfillRelease(lockKey);
  }
  // Global concurrency cap — prevent multiple simultaneous backfills from burning rate limits
  if (stravaBackfillLocks.size >= MAX_CONCURRENT_BACKFILLS) {
    // Retry after a delay so the backfill eventually starts once a slot opens up.
    // The 10-min stale-resume loop is the durable safety net if this timer is
    // lost to a restart, so no user is stranded by a dropped in-memory timer.
    setTimeout(() => startStravaHistoricalBackfill(userId, initialBefore), 5 * 60 * 1000);
    return;
  }
  stravaBackfillLocks.add(lockKey);
  stravaBackfillTouch(lockKey);

  // Determine the starting cursor: explicit param > persisted cursor > now.
  // Persisted cursor lets us pick up exactly where a previous (interrupted)
  // backfill left off.
  if (initialBefore == null) {
    try {
      const u = await User.findById(userId).select('strava.backfillCursorBefore').lean();
      initialBefore = u?.strava?.backfillCursorBefore || Math.floor(Date.now() / 1000);
    } catch (_) {
      initialBefore = Math.floor(Date.now() / 1000);
    }
  }
  // Mark running so a boot-time scanner knows to resume this user.
  try {
    await User.findByIdAndUpdate(userId, {
      'strava.backfillState': 'running',
      'strava.backfillCursorBefore': initialBefore,
      'strava.backfillStartedAt': new Date(),
      'strava.backfillLastProgressAt': new Date(),
    });
  } catch (e) {
    console.warn('[StravaBackfill] could not persist start state:', e?.message);
  }

  const perPage = 100;
  // Steady-state backfill stays conservative on Strava API budget; first
  // connect uses a faster profile so new users see history within minutes.
  const connectKickoff = !!immediate;
  const maxPagesPerBatch = connectKickoff
    ? Number(process.env.STRAVA_BACKFILL_CONNECT_MAX_PAGES || 10)
    : Number(process.env.STRAVA_BACKFILL_MAX_PAGES || 4);
  const delayBetweenPagesMs = connectKickoff
    ? Number(process.env.STRAVA_BACKFILL_CONNECT_PAGE_DELAY_MS || 2000)
    : Number(process.env.STRAVA_BACKFILL_PAGE_DELAY_MS || 4000);
  const delayBetweenBatchesMs = connectKickoff
    ? Number(process.env.STRAVA_BACKFILL_CONNECT_BATCH_DELAY_MS || 15000)
    : Number(process.env.STRAVA_BACKFILL_BATCH_DELAY_MS || 60000);
  // Hard ceiling on consecutive batches in one session — defence against
  // a cursor-stuck loop. 120 × 4 pages × 100 activities = 48 000 activities.
  // When hit, we schedule another session instead of stopping forever.
  const maxBatchesPerSession = Number(process.env.STRAVA_BACKFILL_MAX_BATCHES || 120);
  let batchesRun = 0;

  const runBatch = async (beforeCursor, retryDelay = delayBetweenBatchesMs) => {
    let nextCursor = beforeCursor;
    let shouldContinue = true;
    let reachedEnd = false;

    const finishBackfill = async (state, extra = {}) => {
      stravaBackfillRelease(lockKey);
      try {
        await User.findByIdAndUpdate(userId, {
          'strava.backfillState': state,
          ...extra,
        });
      } catch (_) { /* ignore */ }
    };

    batchesRun += 1;
    stravaBackfillTouch(lockKey); // this chain is demonstrably alive
    if (batchesRun > maxBatchesPerSession) {
      console.log(`[StravaBackfill] Session batch cap (${maxBatchesPerSession}) for user ${userId}; scheduling continuation.`);
      stravaBackfillRelease(lockKey);
      setTimeout(() => startStravaHistoricalBackfill(userId, beforeCursor), 3 * 60 * 1000);
      return;
    }

    try {
      const user = await User.findById(userId);
      if (!user || !user.strava?.accessToken) {
        await finishBackfill('error', { 'strava.backfillLastError': 'Strava not connected' });
        return;
      }

      const stopBefore = Math.min(
        user.strava?.backfillStopBefore || stravaBackfillStopBeforeUnix(),
        stravaBackfillStopBeforeUnix(),
      );
      if (user.strava?.backfillStopBefore !== stopBefore) {
        await User.findByIdAndUpdate(user._id, { 'strava.backfillStopBefore': stopBefore });
      }

      const token = await getValidStravaToken(user);
      if (!token) {
        await finishBackfill('error', { 'strava.backfillLastError': 'Invalid or expired Strava token' });
        return;
      }

      for (let page = 1; page <= maxPagesPerBatch; page += 1) {
        // History backfill is bulk: a page of 2024 rides is just as useful ten
        // minutes later, so it must never spend the quota a webhook bootstrap
        // or a "Sync now" click needs right now.
        await stravaBudget.take({ priority: 'bulk' });
        const resp = await axios.get('https://www.strava.com/api/v3/athlete/activities', {
          headers: { Authorization: `Bearer ${token}` },
          params: { per_page: perPage, page: 1, before: nextCursor },
          timeout: 30000
        });
        try { stravaBudget.reconcileFromHeaders(resp.headers); } catch (_) { /* swallow */ }

        const arr = Array.isArray(resp.data) ? resp.data : [];
        if (!arr.length) {
          shouldContinue = false;
          reachedEnd = true;
          break;
        }

        for (const a of arr) {
          const actUnix = Math.floor(new Date(a.start_date_local || a.start_date).getTime() / 1000);
          if (actUnix < stopBefore) {
            shouldContinue = false;
            reachedEnd = true;
            break;
          }

          const existing = await StravaActivity.findOne(
            { userId: user._id, stravaId: a.id },
            { movingTime: 1, elapsedTime: 1, distance: 1, manualTss: 1, metricsManualized: 1 },
          ).lean();
          const doc = {
            userId: user._id.toString(),
            stravaId: a.id,
            name: a.name || 'Untitled Activity',
            sport: a.sport_type || a.type || 'Ride',
            startDate: new Date(a.start_date_local || a.start_date),
            elapsedTime: a.elapsed_time || 0,
            movingTime: a.moving_time || 0,
            distance: a.distance || 0,
            averageSpeed: a.average_speed || null,
            averageHeartRate: a.average_heartrate || null,
            averagePower: a.average_watts || null,
            raw: a
          };
          preserveManualStravaMetrics(existing, doc);

          await StravaActivity.updateOne(
            { userId: user._id, stravaId: a.id },
            { $set: doc },
            { upsert: true }
          );
        }

        // Move cursor backwards in time by oldest activity from this page.
        const oldestUnix = Math.floor(new Date(arr[arr.length - 1].start_date_local || arr[arr.length - 1].start_date).getTime() / 1000);
        nextCursor = oldestUnix - 1;

        if (oldestUnix <= stopBefore) {
          shouldContinue = false;
          reachedEnd = true;
          break;
        }

        if (arr.length < perPage) {
          shouldContinue = false;
          reachedEnd = true;
          break;
        }

        if (page < maxPagesPerBatch) {
          await delay(delayBetweenPagesMs);
        }
      }

      // Persist the cursor + last-sync after every successful batch.
      // If the server is killed mid-backfill, the next boot resumes from
      // exactly this point instead of starting over (or worse, never
      // continuing).
      await User.findByIdAndUpdate(user._id, {
        'strava.lastSyncDate': new Date(),
        'strava.backfillCursorBefore': nextCursor,
        'strava.backfillLastProgressAt': new Date(),
      });
    } catch (error) {
      const status = error?.response?.status;
      console.error('[StravaBackfill] Batch failed:', status || error?.code || '', error?.response?.data || error?.message);

      if (error?.code === 'STRAVA_BUDGET_EXHAUSTED') {
        const retrySec = Math.max(30, Number(error.retryAfterSec) || 90);
        console.log(`[StravaBackfill] Local budget exhausted for user ${userId}, retry in ${retrySec}s (cursor preserved)`);
        stravaBackfillTouch(lockKey); // waiting, not dead — keep the lock ours
        setTimeout(() => {
          stravaBackfillTouch(lockKey);
          runBatch(nextCursor, Math.min(retryDelay * 2, 30 * 60 * 1000)).catch((e) => {
            console.error('[StravaBackfill] Budget retry error:', e?.message || e);
            stravaBackfillRelease(lockKey);
          });
        }, retrySec * 1000);
        return;
      }

      if (status === 429) {
        // Rate limited — exponential backoff: double the delay each time, cap at 30 minutes
        stravaBudget.noteRateLimitedResponse(error);
        const nextRetry = Math.min(retryDelay * 2, 30 * 60 * 1000);
        console.log(`[StravaBackfill] Rate limited for user ${userId}, backing off ${Math.round(nextRetry / 1000)}s`);
        stravaBackfillTouch(lockKey); // waiting, not dead — keep the lock ours
        setTimeout(() => {
          stravaBackfillTouch(lockKey);
          runBatch(nextCursor, nextRetry).catch((e) => {
            console.error('[StravaBackfill] Retry error:', e?.message || e);
            stravaBackfillRelease(lockKey);
          });
        }, nextRetry);
        return; // don't fall through to the normal continue/stop logic below
      } else if (status >= 500 && status < 600) {
        // Transient server error — retry after a pause
        shouldContinue = true;
      } else if (!status && (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT' || /timeout/i.test(error?.message || ''))) {
        // Network timeout — retry, keep backfill running
        shouldContinue = true;
      } else {
        const auth = classifyStravaAuthError(error);

        // The athlete withdrew the scope, or disconnected the app. Nothing
        // here can undo that and every attempt spends calls from a rate limit
        // the whole app shares. This branch used to say "will retry once" and
        // then call startStravaHistoricalBackfill, which schedules the same
        // retry again — one user failed every five minutes, indefinitely.
        if (auth.permanent) {
          console.warn(`[StravaBackfill] stopping for user ${userId}: ${auth.reason} — needs reconnecting`);
          try {
            await User.findByIdAndUpdate(userId, {
              'strava.backfillState': 'needs_reauth',
              'strava.backfillLastError': auth.reason,
              'strava.backfillLastProgressAt': new Date(),
            });
          } catch (e) {
            console.error('[StravaBackfill] could not record needs_reauth:', e?.message || e);
          }
          // Recording the state was the end of it, and Settings never showed
          // it: the card stayed "Connected" over an empty calendar. Say it.
          await flagNeedsReconnect(userId, 'strava', stravaReconnectReason(auth.reason));
          stravaBackfillRelease(lockKey);
          return;
        }

        // An unclear 401 is usually an expired access token, which a refresh
        // fixes — worth exactly one more go, and counted so it cannot become
        // the loop above by another route.
        if (authRetry >= 1) {
          console.warn(`[StravaBackfill] giving up for user ${userId} after a retry (${auth.reason || status || 'unknown'})`);
          try {
            await User.findByIdAndUpdate(userId, {
              'strava.backfillState': 'stopped',
              'strava.backfillLastError': auth.reason || String(status || 'unknown'),
              'strava.backfillLastProgressAt': new Date(),
            });
          } catch (e) {
            console.error('[StravaBackfill] could not record stop:', e?.message || e);
          }
          stravaBackfillRelease(lockKey);
          return;
        }

        console.warn(`[StravaBackfill] retrying once in 5 min for user ${userId} (${auth.reason || status || 'unknown'})`);
        stravaBackfillRelease(lockKey);
        setTimeout(() => startStravaHistoricalBackfill(userId, nextCursor, { authRetry: authRetry + 1 }), 5 * 60 * 1000);
        return;
      }
    }

    if (shouldContinue) {
      stravaBackfillTouch(lockKey);
      setTimeout(() => {
        stravaBackfillTouch(lockKey);
        runBatch(nextCursor, delayBetweenBatchesMs).catch((e) => {
          console.error('[StravaBackfill] Unhandled async error:', e?.message || e);
          stravaBackfillRelease(lockKey);
        });
      }, delayBetweenBatchesMs);
    } else if (reachedEnd) {
      stravaBackfillRelease(lockKey);
      try {
        await User.findByIdAndUpdate(userId, {
          'strava.backfillState': 'done',
          'strava.backfillFinishedAt': new Date(),
          $unset: { 'strava.backfillLastError': '' },
        });
      } catch (_) { /* ignore */ }
      console.log(`[StravaBackfill] Completed history import for user ${userId} (lookback ${STRAVA_BACKFILL_LOOKBACK_DAYS}d)`);
    } else {
      // Should not happen — treat as retryable stall
      stravaBackfillRelease(lockKey);
      setTimeout(() => startStravaHistoricalBackfill(userId, nextCursor), 5 * 60 * 1000);
    }
  };

  const kickoffDelayMs = immediate ? 0 : 4000;
  setTimeout(() => {
    runBatch(initialBefore).catch((e) => {
      console.error('[StravaBackfill] Initial async error:', e?.message || e);
      stravaBackfillRelease(lockKey);
    });
  }, kickoffDelayMs);
}

/**
 * Boot-time recovery: any user whose `strava.backfillState === 'running'`
 * had their backfill interrupted by a server restart. We resume each one,
 * starting from their persisted `backfillCursorBefore`. Concurrency cap
 * is enforced inside startStravaHistoricalBackfill so resumption can't
 * thunder-herd.
 *
 * Call this from server bootstrap, after the Mongo connection is ready.
 */
async function resumeInterruptedStravaBackfills() {
  try {
    const users = await User.find({ 'strava.backfillState': 'running' })
      .select('_id strava.backfillCursorBefore')
      .lean();
    if (!users.length) return;
    console.log(`[StravaBackfill] resuming ${users.length} interrupted backfills`);
    for (const u of users) {
      // Don't await — let the concurrency cap inside startStravaHistoricalBackfill
      // decide whether to defer.
      startStravaHistoricalBackfill(u._id, u.strava?.backfillCursorBefore || null, { force: true });
    }
  } catch (e) {
    console.error('[StravaBackfill] resume on boot failed:', e?.message || e);
  }
}

/** Resume backfills that are still marked running but haven't progressed recently. */
async function resumeStaleStravaBackfills() {
  const staleMs = Number(process.env.STRAVA_BACKFILL_STALE_MS || 20 * 60 * 1000);
  const cutoff = new Date(Date.now() - staleMs);
  try {
    const users = await User.find({
      'strava.backfillState': 'running',
      'strava.accessToken': { $exists: true, $ne: null },
      $or: [
        { 'strava.backfillLastProgressAt': { $lt: cutoff } },
        { 'strava.backfillLastProgressAt': { $exists: false } },
        { 'strava.backfillLastProgressAt': null },
        { 'strava.lastSyncDate': { $lt: cutoff } },
        { 'strava.lastSyncDate': { $exists: false } },
        { 'strava.lastSyncDate': null },
      ],
    })
      .select('_id strava.backfillCursorBefore')
      // Longest-stalled first. Unordered, this scan kept handing the only two
      // concurrency slots to whoever sat earliest in natural order, so the same
      // pair was re-nudged every pass while others starved for over a week
      // (observed: 8.8 days). Users who hit the cap return before their
      // timestamps are touched, so they stay at the front of this sort until
      // they actually get a slot.
      .sort({ 'strava.backfillLastProgressAt': 1 })
      .limit(5)
      .lean();
    if (!users.length) return;
    console.log(`[StravaBackfill] resuming ${users.length} stale running backfill(s)`);
    for (const u of users) {
      startStravaHistoricalBackfill(u._id, u.strava?.backfillCursorBefore || null, { force: true });
    }
  } catch (e) {
    console.error('[StravaBackfill] stale resume failed:', e?.message || e);
  }
}

/** Resume backfills marked done but stopped before the current 2-year lookback. */
async function resumeShallowStravaBackfills() {
  const targetStop = stravaBackfillStopBeforeUnix();
  try {
    const users = await User.find({
      'strava.backfillState': 'done',
      'strava.accessToken': { $exists: true, $ne: null },
      'strava.backfillStopBefore': { $gt: targetStop },
    })
      .select('_id strava.backfillCursorBefore strava.backfillStopBefore')
      .limit(8)
      .lean();
    if (!users.length) return;
    console.log(`[StravaBackfill] extending ${users.length} shallow completed backfill(s) to ${STRAVA_BACKFILL_LOOKBACK_DAYS}d`);
    for (const u of users) {
      const resumeBefore = u.strava?.backfillCursorBefore || u.strava?.backfillStopBefore || Math.floor(Date.now() / 1000);
      await User.findByIdAndUpdate(u._id, {
        'strava.backfillState': 'running',
        'strava.backfillStopBefore': targetStop,
        'strava.backfillCursorBefore': resumeBefore,
        'strava.backfillLastProgressAt': new Date(),
        $unset: { 'strava.backfillFinishedAt': '', 'strava.backfillLastError': '' },
      });
      startStravaHistoricalBackfill(u._id, resumeBefore, { force: true });
    }
  } catch (e) {
    console.error('[StravaBackfill] shallow resume failed:', e?.message || e);
  }
}

/** Per-user nudge — continue historical import on app/dashboard load (rate-limited). */
const stravaBackfillNudgePending = new Set();
const stravaBackfillNudgeLastAt = new Map();
const STRAVA_BACKFILL_NUDGE_GAP_MS = Number(process.env.STRAVA_BACKFILL_NUDGE_GAP_MS || 90 * 1000);

function maybeContinueStravaBackfillForUser(userId) {
  if (!userId) return;
  const id = String(userId);
  if (stravaBackfillNudgePending.has(id)) return;
  const now = Date.now();
  if (now - (stravaBackfillNudgeLastAt.get(id) || 0) < STRAVA_BACKFILL_NUDGE_GAP_MS) return;

  stravaBackfillNudgePending.add(id);
  stravaBackfillNudgeLastAt.set(id, now);

  setImmediate(async () => {
    try {
      const user = await User.findById(id).select(
        'strava.accessToken strava.backfillState strava.backfillCursorBefore strava.backfillStopBefore strava.backfillLastProgressAt',
      ).lean();
      if (!user?.strava?.accessToken) return;

      const s = user.strava;
      const targetStop = stravaBackfillStopBeforeUnix();
      const staleMs = Number(process.env.STRAVA_BACKFILL_STALE_MS || 20 * 60 * 1000);
      const lastProgressMs = s.backfillLastProgressAt
        ? new Date(s.backfillLastProgressAt).getTime()
        : 0;
      const isStaleRunning = s.backfillState === 'running'
        && (!lastProgressMs || Date.now() - lastProgressMs > staleMs);

      if (s.backfillState === 'running') {
        startStravaHistoricalBackfill(id, s.backfillCursorBefore || null, { force: isStaleRunning });
        return;
      }

      if (s.backfillState === 'done' && s.backfillStopBefore > targetStop) {
        const resumeBefore = s.backfillCursorBefore || s.backfillStopBefore || Math.floor(Date.now() / 1000);
        await User.findByIdAndUpdate(id, {
          'strava.backfillState': 'running',
          'strava.backfillStopBefore': targetStop,
          'strava.backfillCursorBefore': resumeBefore,
          'strava.backfillLastProgressAt': new Date(),
          $unset: { 'strava.backfillFinishedAt': '', 'strava.backfillLastError': '' },
        });
        startStravaHistoricalBackfill(id, resumeBefore, { force: true });
        return;
      }

      if (!s.backfillState || s.backfillState === 'error') {
        const cursor = s.backfillCursorBefore || Math.floor(Date.now() / 1000);
        await User.findByIdAndUpdate(id, {
          'strava.backfillState': 'running',
          'strava.backfillStopBefore': targetStop,
          'strava.backfillCursorBefore': cursor,
          'strava.backfillStartedAt': new Date(),
          'strava.backfillLastProgressAt': new Date(),
          $unset: { 'strava.backfillFinishedAt': '', 'strava.backfillLastError': '' },
        });
        startStravaHistoricalBackfill(id, cursor, { force: true });
      }
    } catch (e) {
      console.warn(`[StravaBackfill] nudge failed for ${id}:`, e?.message || e);
    } finally {
      stravaBackfillNudgePending.delete(id);
    }
  });
}

// GET /api/integrations/strava/auth-url
//
// `platform` query param:
//   - 'web' (default) → callback redirects back to lachart.net
//   - 'ios'           → callback redirects to com.lachart.app:// deep link
//     so the native Capacitor app receives the connection result instead
//     of leaving the user stranded on a web page.
router.get('/strava/auth-url', (req, res) => {
  const clientId = process.env.STRAVA_CLIENT_ID || 'STRAVA_CLIENT_ID';

  const redirectUri = resolveStravaOAuthRedirectUri(req);
  if (!redirectUri) {
    return res.status(500).json({ error: 'Strava redirect URI could not be determined; set STRAVA_REDIRECT_URI or BACKEND_URL.' });
  }

  const scope = 'activity:read_all,profile:read_all,read_all';
  // Forward current JWT in state so callback can identify user without Authorization header.
  // We prefix the JWT with the platform marker (ios|web) so the callback knows
  // whether to redirect to a web URL or to the iOS deep-link scheme.
  const platform = (req.query.platform === 'ios') ? 'ios' : 'web';
  const authHeader = req.headers.authorization || '';
  const jwt = authHeader.replace('Bearer ', '');
  const state = encodeURIComponent(`${platform}:${jwt}`);

  console.log('Strava auth URL generation:', {
    clientId,
    redirectUri,
    platform,
    host: req.get('host'),
    protocol: req.protocol
  });

  const url = `https://www.strava.com/oauth/authorize?client_id=${clientId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scope)}&approval_prompt=force&state=${state}`;
  res.json({ url });
});

// OAuth callback - exchange code for tokens and save to user
router.get('/strava/callback', async (req, res) => {
  // Track whether the original auth-url request came from iOS so we know
  // which URL to redirect back to at the end. Defaults to 'web' for
  // legacy state values that don't carry a platform prefix.
  let platform = 'web';
  try {
    const { code, state } = req.query;
    if (!code) return res.status(400).json({ error: 'Missing code' });
    // Extract user from state. New format: `<platform>:<jwt>`. Old format:
    // bare JWT (no colon). Detect by presence of a colon — if found and
    // the prefix is recognised, strip it before JWT verify.
    if (!state) return res.status(401).json({ error: 'Missing auth state' });
    let rawState = decodeURIComponent(state);
    const colonIdx = rawState.indexOf(':');
    if (colonIdx > 0 && colonIdx < 12) {
      const maybe = rawState.slice(0, colonIdx);
      if (maybe === 'ios' || maybe === 'web') {
        platform = maybe;
        rawState = rawState.slice(colonIdx + 1);
      }
    }
    let decoded;
    try {
      decoded = jwt.verify(rawState, JWT_SECRET);
    } catch (e) {
      return res.status(401).json({ error: 'Invalid auth state' });
    }
    const client_id = process.env.STRAVA_CLIENT_ID;
    const client_secret = process.env.STRAVA_CLIENT_SECRET;
    if (!client_id || !client_secret) {
      return res.status(500).json({ error: 'Strava credentials missing' });
    }
    const redirectUri = resolveStravaOAuthRedirectUri(req);
    if (!redirectUri) {
      return res.status(500).json({ error: 'Strava redirect URI not configured' });
    }
    const tokenResp = await axios.post('https://www.strava.com/oauth/token', {
      client_id,
      client_secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    });
    const { access_token, refresh_token, expires_at, athlete } = tokenResp.data || {};
    const user = await User.findById(decoded.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const backfillStopBefore = stravaBackfillStopBeforeUnix();
    user.strava = {
      athleteId: athlete?.id?.toString() || user.strava?.athleteId || null,
      accessToken: access_token,
      refreshToken: refresh_token,
      expiresAt: expires_at,
      // Enable auto-sync immediately after successful connect.
      autoSync: true,
      backfillState: null,
      backfillCursorBefore: null,
      backfillStopBefore,
      backfillStartedAt: null,
      backfillFinishedAt: null,
    };

    // Refresh athlete profile from Strava API so avatar is always current on connect.
    let freshAthlete = athlete || null;
    try {
      const athleteResp = await axios.get('https://www.strava.com/api/v3/athlete', {
        headers: { Authorization: `Bearer ${access_token}` },
        timeout: 15000
      });
      freshAthlete = athleteResp.data || athlete || null;
    } catch (profileErr) {
      console.warn('Strava callback profile refresh failed, using token athlete payload');
    }

    // Save Strava profile picture if available.
    const connectAvatar = stravaAvatarUrlFrom(freshAthlete);
    if (connectAvatar) user.avatar = connectAvatar;
    user.strava.avatarRefreshedAt = new Date();
    await user.save();
    // Strava's consent screen lets the athlete untick "view data about your
    // activities", and reports what was actually granted in `scope`. Without
    // it every read fails, so say so now rather than after an empty backfill.
    await clearNeedsReconnect(user._id, 'strava');
    if (stravaScopeMissesActivities(req.query.scope)) {
      await flagNeedsReconnect(user._id, 'strava', 'permission');
    }

    // Pull recent activities immediately so the calendar has data while the
    // year-long backfill runs progressively in the background.
    const { syncStravaForUser } = require('../services/stravaAutoSyncService');
    setTimeout(() => {
      User.findById(user._id)
        .then((freshUser) => {
          if (!freshUser?.strava?.accessToken) return null;
          return syncStravaForUser(freshUser, { force: true, source: 'connect' });
        })
        .catch((e) => console.warn('[Strava callback] immediate sync failed:', e?.message || e));
    }, 800);

    // Start historical import in background (progressive batches, up to 2 years).
    startStravaHistoricalBackfill(user._id, null, { immediate: true });

    // iOS flow: send the user back to the native LaChart app via custom
    // URL scheme. Safari prompts "Open in LaChart?" — the app's deep-link
    // listener (initCapacitorShell.js) intercepts and refreshes the
    // integration status so the Settings card flips to "Connected"
    // without the user having to relaunch the app manually.
    if (platform === 'ios') {
      const scheme = process.env.IOS_URL_SCHEME || 'com.lachart.app';
      return res.redirect(`${scheme}://strava-connected?ok=1`);
    }
    const frontend = getFrontendBaseUrl();
    // Web flow: redirect back to the training calendar with a flag.
    return res.redirect(`${frontend}/training-calendar?strava=connected`);
  } catch (err) {
    const stravaBody = err.response?.data;
    const stravaStatus = err.response?.status;
    console.error('Strava callback error', stravaStatus || '', stravaBody || err.message);
    if (stravaStatus && stravaBody != null) {
      return res.status(502).json({
        error: 'Strava token exchange failed',
        stravaStatus,
        details: stravaBody
      });
    }
    res.status(500).json({ error: 'Strava callback failed', message: err.message });
  }
});

// GET /api/integrations/strava/status — connection + real-time sync health
// Used by the Settings card to display "Real-time sync: active / inactive"
// and the last webhook event timestamp. A webhook event in the last 7 days
// is treated as "healthy" — Strava typically pushes within seconds of upload,
// so anything older means either the user hasn't uploaded recently or the
// push subscription has gone silently stale.
router.get('/strava/status', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('strava integrationAlerts').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const s = user.strava || {};
    const connected = !!s.accessToken && !!s.athleteId;
    const webhookLastEventAt = s.webhookLastEventAt || null;
    const webhookHealthy = !!webhookLastEventAt &&
      (Date.now() - new Date(webhookLastEventAt).getTime()) < 7 * 24 * 60 * 60 * 1000;
    // Webhook subscription health — exposes the boot bootstrap result so
    // the Settings card can tell users "real-time sync is dead" instead of
    // letting them assume webhook is fine when actually no subscription
    // was ever registered (e.g. missing SERVER_PUBLIC_URL on Render).
    let webhookSubscription = null;
    try {
      const { getWebhookStatus } = require('../services/stravaWebhookBootstrap');
      webhookSubscription = getWebhookStatus();
    } catch (_) { /* optional */ }
    // Stale auto-sync users: queue a background pull when they open Settings
    // (webhook "Never" + last sync hours ago is the common failure mode).
    if (connected && s.autoSync) {
      const lastMs = s.lastSyncDate ? new Date(s.lastSyncDate).getTime() : 0;
      const { STRAVA_AUTO_SYNC_STALE_USER_MS } = require('../config/stravaAutoSyncConfig');
      if (!lastMs || Date.now() - lastMs > STRAVA_AUTO_SYNC_STALE_USER_MS) {
        const { maybeQueueStravaAutoSync } = require('../services/stravaAutoSyncQueue');
        maybeQueueStravaAutoSync(req.user.userId);
      }
    }
    if (connected) {
      maybeContinueStravaBackfillForUser(req.user.userId);
    }

    res.json({
      connected,
      // Strava revoked our refresh token: the connection is gone and, until
      // now, nothing said so. `connected` is false in that case, which reads as
      // "never connected" — this distinguishes the two.
      ...reconnectState(user, 'strava'),
      autoSync: !!s.autoSync,
      lastSyncDate: s.lastSyncDate || null,
      backfillState: s.backfillState || null,
      backfillCursorBefore: s.backfillCursorBefore || null,
      backfillStopBefore: s.backfillStopBefore || null,
      backfillStartedAt: s.backfillStartedAt || null,
      backfillLastProgressAt: s.backfillLastProgressAt || null,
      backfillLastError: s.backfillLastError || null,
      backfillFinishedAt: s.backfillFinishedAt || null,
      webhookLastEventAt,
      webhookHealthy,
      webhookSubscription,
      // App-wide Strava rate-limit lockout — when this is non-zero, every
      // /strava/sync and /strava/auto-sync call will short-circuit with 429.
      // UI can show a "Strava API quota — retry in N min" banner.
      rateLimitedUntil: stravaIsLockedNow()
        ? new Date(Date.now() + stravaLockoutSecondsRemaining() * 1000).toISOString()
        : null,
      rateLimitedSecondsLeft: stravaLockoutSecondsRemaining(),
      // Live token-bucket usage — helpful for the diagnose-the-spike workflow.
      budget: stravaBudget.snapshot(),
    });
  } catch (error) {
    console.error('[Strava status] error:', error);
    res.status(500).json({ error: error.message || 'Failed to load Strava status' });
  }
});

// POST /api/integrations/strava/budget/reset — zero the local token bucket.
//
// When the soft estimator gets stuck at MAX (e.g. a backfill ran wild
// overnight and snapped windowUsed to 100, then reconcile never had a
// chance to snap back down), users can't manually sync until the day
// rolls over at UTC midnight. This endpoint clears the in-process
// counters so the next call goes straight to Strava — whose own
// rate-limit headers will then reconcile us to truth.
//
// Auth-gated to "admin" role so a regular user can't grief other
// tenants on the same instance. Any authenticated user can read the
// budget via /strava/status, but only admin can reset.
router.post('/strava/budget/reset', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('role admin email');
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!isAdminUser(user)) {
      return res.status(403).json({ error: 'Admin only' });
    }
    const before = stravaBudget.snapshot();
    stravaBudget.reset();
    const after = stravaBudget.snapshot();
    console.log(`[Strava] budget reset by ${user.email}: ${before.windowUsed}/${before.windowLimit} window, ${before.dayUsed}/${before.dayLimit} day → cleared`);
    res.json({ ok: true, before, after });
  } catch (error) {
    console.error('[Strava budget reset] error:', error);
    res.status(500).json({ error: error.message || 'Failed to reset budget' });
  }
});

// POST /api/integrations/strava/backfill/continue — lightweight nudge on page load.
// Continues the progressive 2-year import if still running, stale, shallow, or never started.
router.post('/strava/backfill/continue', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('strava.accessToken').lean();
    if (!user?.strava?.accessToken) {
      return res.status(400).json({ error: 'Strava not connected' });
    }
    maybeContinueStravaBackfillForUser(req.user.userId);
    res.json({ ok: true, queued: true });
  } catch (error) {
    console.error('[Strava backfill continue] error:', error);
    res.status(500).json({ error: error.message || 'Failed to queue history import' });
  }
});

// POST /api/integrations/strava/backfill — manually (re)start the full
// historical import. The same progressive backfill that runs automatically on
// connect; this lets a user pull their entire Strava history on demand (e.g.
// if they connected before backfill existed). Progress shows in the Settings
// banner via /strava/status (backfillState). Idempotent: imported activities
// are updated, not duplicated, and a concurrency lock prevents overlap.
router.post('/strava/backfill', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select(
      'strava.accessToken strava.backfillState strava.backfillCursorBefore strava.backfillLastProgressAt strava.backfillStartedAt',
    );
    if (!user || !user.strava?.accessToken) {
      return res.status(400).json({ error: 'Strava not connected' });
    }

    const force = req.body?.force === true;
    const fromNow = req.body?.force === true || req.body?.fromNow === true;
    const staleMs = Number(process.env.STRAVA_BACKFILL_STALE_MS || 20 * 60 * 1000);
    const lastProgressMs = user.strava?.backfillLastProgressAt
      ? new Date(user.strava.backfillLastProgressAt).getTime()
      : 0;
    const startedMs = user.strava?.backfillStartedAt
      ? new Date(user.strava.backfillStartedAt).getTime()
      : 0;
    const isStaleRunning = user.strava.backfillState === 'running'
      && (!lastProgressMs || Date.now() - lastProgressMs > staleMs)
      && (!startedMs || Date.now() - startedMs > staleMs);

    if (user.strava.backfillState === 'running' && !force && !isStaleRunning) {
      return res.json({ started: true, alreadyRunning: true });
    }

    const resumeBefore = fromNow
      ? Math.floor(Date.now() / 1000)
      : (user.strava?.backfillCursorBefore || Math.floor(Date.now() / 1000));
    const backfillStopBefore = stravaBackfillStopBeforeUnix();
    await User.findByIdAndUpdate(user._id, {
      'strava.backfillState': 'running',
      'strava.backfillStartedAt': new Date(),
      'strava.backfillCursorBefore': resumeBefore,
      'strava.backfillStopBefore': backfillStopBefore,
      'strava.backfillLastProgressAt': new Date(),
      $unset: { 'strava.backfillFinishedAt': '', 'strava.backfillLastError': '' },
    });
    startStravaHistoricalBackfill(user._id, resumeBefore, { force: true, immediate: true });
    res.json({ started: true, resumeBefore, restarted: force || isStaleRunning });
  } catch (error) {
    console.error('[Strava backfill] error:', error);
    res.status(500).json({ error: error.message || 'Failed to start historical import' });
  }
});

// POST /api/integrations/strava/disconnect - remove Strava tokens & disable auto-sync
router.post('/strava/disconnect', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Revoke at Strava first — while we still hold the tokens. Only erasing
    // them here left the authorisation live, and Strava kept pushing every
    // new activity to a webhook that no longer knew whose it was.
    const revoked = await revokeStravaAccess(user);

    // Remove Strava connection data (tokens, athleteId, autoSync, lastSyncDate)
    user.strava = undefined;
    await user.save();
    // A deliberate disconnect is not a broken connection: drop any old alert.
    await clearNeedsReconnect(user._id, 'strava');
    console.log(`[Strava disconnect] user ${user._id} — revoked at Strava: ${revoked}`);

    res.json({ success: true, message: 'Strava disconnected' });
  } catch (error) {
    console.error('Error disconnecting Strava:', error);
    res.status(500).json({ error: error.message || 'Failed to disconnect Strava' });
  }
});

// Token-refresh logic moved to server/utils/stravaToken.js so the routes
// and the auto-sync service share a single implementation. See that file
// for the invariant that we only wipe user.strava on invalid_grant.
const { getValidStravaToken, stravaExpiresAtSeconds, revokeStravaAccess } = require('../utils/stravaToken');

/**
 * Streams often fail with 400 for some activity types or stream key combos; detail still loads.
 * Strava returns 400 (not 404) when any requested key is unsupported for the activity —
 * this happens with older Garmin activities that don't expose `watts` or `velocity_smooth`.
 * We retry with progressively narrower key sets to get as much data as possible.
 */
async function fetchStravaActivityStreams(token, stravaId, { bypass = false } = {}) {
  const url = `https://www.strava.com/api/v3/activities/${stravaId}/streams`;
  const KEY_SETS = [
    // With latlng (outdoor activities — GPS available)
    'time,velocity_smooth,heartrate,watts,altitude,latlng,distance,cadence',
    'time,velocity_smooth,heartrate,altitude,latlng,distance,cadence',
    'time,heartrate,altitude,latlng,distance,cadence',
    'time,heartrate,latlng,distance',
    'time,latlng,distance',
    // Without latlng (indoor / trainer activities — GPS absent causes 400)
    'time,velocity_smooth,heartrate,watts,altitude,distance,cadence',
    'time,velocity_smooth,heartrate,altitude,distance,cadence',
    'time,heartrate,altitude,distance,cadence',
    'time,heartrate,distance',
    'time,heartrate',
    // Absolute minimum fallbacks — Garmin / third-party edge cases
    'time,watts',
    'time,distance',
    'time',
  ];

  // Helper: check whether a stream key has real array data
  const hasArr = (obj, key) => {
    if (!obj || !obj[key]) return false;
    const arr = Array.isArray(obj[key].data) ? obj[key].data : (Array.isArray(obj[key]) ? obj[key] : null);
    return arr && arr.length > 0;
  };

  let bestResult = null; // keep the richest partial result across retries

  for (const keys of KEY_SETS) {
    await stravaBudget.take({ bypass });
    try {
      const r = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 45000,
        params: { keys, key_by_type: true },
      });
      let data = r.data || {};

      // Strava should return an object when key_by_type=true, but some device
      // uploads (Garmin, certain third-party apps) occasionally return an array
      // even with that flag.  Normalise to object-keyed-by-type so the rest of
      // the code can assume a consistent shape.
      if (Array.isArray(data)) {
        const normalised = {};
        for (const stream of data) {
          if (stream?.type) normalised[stream.type] = stream;
        }
        console.log(`[Strava] streams: array response normalised for ${stravaId} — keys: ${Object.keys(normalised).join(',')}`);
        data = normalised;
      }

      console.log(`[Strava] streams: keys="${keys.split(',').slice(0,3).join(',')}…" response keys=[${Object.keys(data).join(',')}] hasTime=${hasArr(data,'time')} for ${stravaId}`);

      // Prefer result that has time-series data
      if (hasArr(data, 'time')) {
        if (keys !== KEY_SETS[0]) {
          console.log(`[Strava] streams: fell back to keys="${keys}" for activity ${stravaId}`);
        }
        return data;
      }

      // Some Apple Watch / HealthKit activities have distance-based streams (no time key).
      // Keep the richest partial result so we can still return heartrate/speed/altitude/latlng.
      const richness = ['heartrate','velocity_smooth','altitude','latlng','distance','watts'].filter(k => hasArr(data, k)).length;
      if (richness > 0 && (!bestResult || richness > Object.keys(bestResult).length)) {
        bestResult = data;
      }
      // Try narrower key set in case a specific key caused the missing time
    } catch (e) {
      const st = e.response?.status;
      if (st === 400 || st === 500 || st === 502 || st === 503) {
        // 400 = unsupported key — retry narrower
        // 5xx = Strava transient error for this key set (common with Garmin uploads) — retry narrower
        console.log(`[Strava] streams: ${st} for keys="${keys.split(',').slice(0,3).join(',')}…" activity ${stravaId} — retrying narrower`);
        continue;
      }
      if (st === 404) return {};
      // For 401 (expired token), 429 (rate limit) — don't hammer further; return best so far.
      console.warn(`[Strava] streams: non-retryable error ${st} for activity ${stravaId} — returning best partial`);
      return bestResult || {};
    }
  }

  // If we never got time data but have partial streams (e.g. latlng + heartrate),
  // return the best partial result — the client will synthesise time from distance.
  if (bestResult) {
    console.log(`[Strava] streams: no time data for ${stravaId}, returning best partial (keys: ${Object.keys(bestResult).join(',')})`);
    return bestResult;
  }
  console.warn(`[Strava] streams: all KEY_SETS exhausted with no data for activity ${stravaId}`);
  return {};
}

// Helper function to delay requests to respect rate limits
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// ── Per-activity cache for /strava/activities/:id (Strava 100/15min limit) ──
const STRAVA_ACTIVITY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min
const stravaActivityCache = new Map(); // key: `${userId}:${stravaId}` → { data, expiresAt }

function getCachedStravaActivity(key) {
  const hit = stravaActivityCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    stravaActivityCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedStravaActivity(key, data) {
  stravaActivityCache.set(key, { data, expiresAt: Date.now() + STRAVA_ACTIVITY_CACHE_TTL_MS });
  // Cap size to avoid unbounded growth on long-lived processes
  if (stravaActivityCache.size > 500) {
    const firstKey = stravaActivityCache.keys().next().value;
    stravaActivityCache.delete(firstKey);
  }
}

function invalidateStravaActivityCache(userId, stravaId) {
  if (userId && stravaId) stravaActivityCache.delete(`${userId}:${stravaId}`);
}


// ─── Strava webhook (push subscription) ──────────────────────────────────────
// Real-time activity sync. Strava sends a POST when an athlete creates or
// updates an activity; we fetch it and store it immediately so users don't
// have to wait for the periodic auto-sync tick.

async function fetchAndSaveStravaActivity(user, stravaActivityId, opts = {}) {
  const { bypassBudget = false } = opts;
  const token = await getValidStravaToken(user);
  if (!token) throw new Error('No valid Strava token');
  // Wait for a budget slot — a single morning upload burst from many users
  // used to fire ~300 of these in 15 min and tip us over Strava's limit.
  // Webhook calls pass `bypassBudget: true` because (a) they're 1 request
  // each, (b) Strava itself will return 429 if we're truly over, and (c) a
  // stuck conservative estimate was silently dropping real-time syncs even
  // though the actual quota was fine. Counters still increment so the next
  // non-bypass call sees the up-to-date estimate.
  await stravaBudget.take({ bypass: bypassBudget });
  const resp = await axios.get(
    `https://www.strava.com/api/v3/activities/${stravaActivityId}`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 30000 }
  );
  try { stravaBudget.reconcileFromHeaders(resp.headers); } catch (_) { /* swallow */ }
  const a = resp.data;
  const doc = {
    userId: user._id.toString(),
    stravaId: a.id,
    name: a.name || 'Untitled Activity',
    sport: a.sport_type || a.type || 'Ride',
    startDate: new Date(a.start_date_local || a.start_date),
    elapsedTime: a.elapsed_time || 0,
    movingTime: a.moving_time || 0,
    distance: a.distance || 0,
    averageSpeed: a.average_speed || null,
    averageHeartRate: a.average_heartrate || null,
    averagePower: a.average_watts || null,
    weightedAveragePower:
      a.weighted_average_watts != null && Number.isFinite(Number(a.weighted_average_watts))
        ? Number(a.weighted_average_watts) : null,
    raw: a,
  };

  // Title-based auto-categorisation on sync. We only set category when
  // it's currently empty (don't overwrite a user's manual choice on the
  // next webhook update), and only when the activity name contains an
  // explicit category keyword like "VO2max", "LT2", "threshold", …
  // Interval-based detection still needs the laps fetch to complete; that
  // runs separately via the auto-classify modal / backfill endpoint.
  try {
    const existing = await StravaActivity.findOne(
      { userId: user._id, stravaId: a.id },
      { category: 1, movingTime: 1, elapsedTime: 1, distance: 1, manualTss: 1, metricsManualized: 1 },
    ).lean();
    preserveManualStravaMetrics(existing, doc);
    if (!existing?.category) {
      const { category: titleCat, matchedKeyword } = _acCategorizeByTitle(a.name);
      if (titleCat) {
        doc.category = titleCat;
        console.log(`[Strava sync] Auto-categorized "${a.name}" → ${titleCat} (keyword: ${matchedKeyword})`);
      }
    }
  } catch (e) {
    // Non-fatal — sync continues without auto-category.
    console.warn('[Strava sync] auto-categorize from title failed:', e?.message);
  }

  const result = await StravaActivity.updateOne(
    { userId: user._id, stravaId: a.id },
    { $set: doc },
    { upsert: true }
  );

  // ── Pre-warm laps + streams so the activity modal renders fully on the
  // first open (no "loading…" round-trip to Strava when the user taps).
  // Best-effort — failures here don't block the upsert above, they'll be
  // retried lazily when the user opens the activity.
  prewarmStravaActivityExtras(user, stravaActivityId, token).catch((e) =>
    console.warn('[Strava] prewarm failed for', stravaActivityId, '-', e?.message || e)
  );

  return { activity: doc, isNew: result.upsertedCount > 0 };
}

/**
 * Fetch + cache laps and streams for a Strava activity in the background.
 *
 * Strava activity streams (HR, power, latlng) are usually unavailable for
 * 30–120 s after the upload completes — that's why webhook-imported
 * activities used to open with no map and no graphs: by the time the user
 * tapped, the lazy-fetch on /activities/:id called Strava and got 404
 * (silently swallowed), so streams stayed missing forever.
 *
 * This prewarmer retries the streams fetch on 404, with backoff up to ~5
 * minutes. Once Strava returns data we persist it into the StravaStream
 * collection so the next view of the activity is instant.
 */
async function prewarmStravaActivityExtras(user, stravaActivityId, token) {
  // 1) Laps — usually ready immediately. Persist onto the StravaActivity doc.
  //    Title-based auto-categorize already ran at upsert time (the title is
  //    available from the activity payload), but lap typing needs the laps
  //    array which we only have HERE. So we:
  //      a) Fetch & save laps as usual.
  //      b) If the activity ended up with a structured category (vo2max /
  //         lt2 / lt1 / tempo) — either from title or via a later modal apply
  //         — tag each lap with its intervalType in the same write.
  //    Best-effort: a failure in lap typing must not stop the prewarm.
  try {
    await stravaBudget.take({ bypass: true });
    const lapsResp = await axios.get(
      `https://www.strava.com/api/v3/activities/${stravaActivityId}/laps`,
      { headers: { Authorization: `Bearer ${token}` }, timeout: 30000 },
    );
    try { stravaBudget.reconcileFromHeaders(lapsResp.headers); } catch (_) { /* swallow */ }
    const laps = Array.isArray(lapsResp.data) ? lapsResp.data : [];
    if (laps.length > 0) {
      // Look up current category + sport so we know whether to lap-type.
      const existing = await StravaActivity.findOne(
        { userId: user._id, stravaId: stravaActivityId },
        { category: 1, sport: 1 },
      ).lean();
      const category = existing?.category || null;
      const normSport = _acNormSport(existing?.sport);

      let lapsToSave = laps;
      if (category && ['vo2max', 'lt2', 'lt1', 'tempo'].includes(category) && normSport) {
        try {
          // Need fresh zones — populate them from the user we already have.
          const userDoc = await User.findById(user._id, { powerZones: 1, heartRateZones: 1 }).lean();
          const pZones = userDoc?.powerZones?.[normSport] || {};
          const hZones = userDoc?.heartRateZones?.[normSport] || {};
          const lapTypes = _acClassifyLapTypes(laps, normSport, pZones, hZones, category);
          if (lapTypes) {
            lapsToSave = laps.map((l, i) =>
              lapTypes[i] ? { ...l, intervalType: lapTypes[i] } : l,
            );
            console.log(`[Strava] prewarm tagged ${lapTypes.filter(Boolean).length} laps on ${stravaActivityId} (${category})`);
          }
        } catch (e) {
          // Don't lose the laps over a lap-typing hiccup.
          console.warn('[Strava] prewarm lap-typing failed:', e?.message);
        }
      }

      await StravaActivity.updateOne(
        { userId: user._id, stravaId: stravaActivityId },
        { $set: { laps: lapsToSave } },
      );
    }
  } catch (e) {
    console.warn('[Strava] prewarm laps failed:', e?.response?.status || e?.message);
  }

  // 2) Streams — retry on 404 because Strava takes time to generate them.
  // Schedule: now, +60s, +180s, +300s. After the last try we give up and
  // the next manual user-open will retry lazily.
  const tryStreams = async () => {
    try {
      const streams = await fetchStravaActivityStreams(token, stravaActivityId, { bypass: true });
      if (streams && Object.keys(streams).length > 0) {
        await StravaStream.updateOne(
          { userId: user._id, stravaId: stravaActivityId },
          { $set: { streams, fetchedAt: new Date() } },
          { upsert: true },
        );
        return true;
      }
    } catch (e) {
      const status = e?.response?.status;
      if (status === 404) return false; // not ready yet — caller retries
      console.warn('[Strava] prewarm streams non-404 error:', status, e?.message);
    }
    return false;
  };

  // First attempt immediate.
  if (await tryStreams()) return;
  // Then exponential-ish backoff. Use setTimeout so we don't block the
  // webhook ack. Each attempt also re-validates the token in case 30 min
  // have passed.
  for (const delaySec of [60, 180, 300]) {
    setTimeout(async () => {
      try {
        const freshUser = await User.findById(user._id);
        if (!freshUser) return;
        const freshToken = await getValidStravaToken(freshUser);
        if (!freshToken) return;
        const streams = await fetchStravaActivityStreams(freshToken, stravaActivityId);
        if (streams && Object.keys(streams).length > 0) {
          await StravaStream.updateOne(
            { userId: user._id, stravaId: stravaActivityId },
            { $set: { streams, fetchedAt: new Date() } },
            { upsert: true },
          );
          console.log(`[Strava] prewarm streams ok after ${delaySec}s for ${stravaActivityId}`);
        }
      } catch (_) { /* swallow — final user-open will retry */ }
    }, delaySec * 1000);
  }
}

// GET /api/integrations/strava/webhook — subscription verification handshake
router.get('/strava/webhook', (req, res) => {
  const verifyToken = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN || 'lachart-strava-webhook';
  const mode = req.query['hub.mode'];
  const challenge = req.query['hub.challenge'];
  const token = req.query['hub.verify_token'];
  if (mode === 'subscribe' && token === verifyToken && challenge) {
    console.log('[StravaWebhook] subscription verified');
    return res.status(200).json({ 'hub.challenge': challenge });
  }
  console.warn('[StravaWebhook] verification failed', { mode, hasChallenge: !!challenge });
  res.sendStatus(403);
});

// POST /api/integrations/strava/webhook — receive activity events
router.post('/strava/webhook', async (req, res) => {
  // ACK fast (Strava expects 200 within 2 s; processing happens async)
  res.sendStatus(200);

  const event = req.body || {};
  const { aspect_type, object_type, object_id, owner_id } = event;
  const startedAt = new Date();
  let webhookUser = null;

  try {
    if (object_type !== 'activity') return; // ignore athlete events
    if (!owner_id || !object_id) return;

    // Map Strava owner_id → LaChart user. OAuth stores athleteId as a string,
    // but older docs may still contain a number, so match both forms.
    webhookUser = await User.findOne({ 'strava.athleteId': { $in: [String(owner_id), Number(owner_id)] } });
    if (!webhookUser) {
      console.warn('[StravaWebhook] no user for athlete', owner_id);
      recordStravaSyncLogSafe({
        source: 'webhook',
        status: 'error',
        startedAt,
        error: `No LaChart user found for Strava athlete ${owner_id}`,
        meta: { owner_id, object_id, aspect_type },
      });
      return;
    }

    if (aspect_type === 'create' || aspect_type === 'update') {
      const { activity, isNew } = await fetchAndSaveStravaActivity(webhookUser, object_id, { bypassBudget: true });
      // Update lastSyncDate so the scheduler doesn't redundantly re-fetch this
      // activity on its next tick (the webhook already handled it).
      // Also stamp webhookLastEventAt so the UI / /strava/status endpoint can
      // distinguish "real-time sync working" from "falling back to polling".
      const eventStamp = new Date();
      await User.findByIdAndUpdate(webhookUser._id, {
        'strava.lastSyncDate': eventStamp,
        'strava.webhookLastEventAt': eventStamp,
      });
      if (isNew) {
        notifyStravaImportedPush(webhookUser._id, 1, object_id, activity?.sport, activity);
      }
      recordStravaSyncLogSafe({
        userId: webhookUser._id,
        source: 'webhook',
        status: 'success',
        startedAt,
        imported: isNew ? 1 : 0,
        updated: isNew ? 0 : 1,
        totalFetched: 1,
        stravaActivityIds: [object_id],
        meta: { aspect_type, owner_id },
      });
      console.log(`[StravaWebhook] ${aspect_type} activity ${object_id} for user ${webhookUser._id} (new=${isNew})`);
    } else if (aspect_type === 'delete') {
      await StravaActivity.deleteOne({ userId: webhookUser._id, stravaId: Number(object_id) });
      await User.findByIdAndUpdate(webhookUser._id, { 'strava.webhookLastEventAt': new Date() });
      recordStravaSyncLogSafe({
        userId: webhookUser._id,
        source: 'webhook',
        status: 'success',
        startedAt,
        skipped: 1,
        stravaActivityIds: [object_id],
        message: 'Webhook delete event processed',
        meta: { aspect_type, owner_id },
      });
      console.log(`[StravaWebhook] deleted activity ${object_id} for user ${webhookUser._id}`);
    }
  } catch (err) {
    console.error('[StravaWebhook] processing error:', err.message || err);
    recordStravaSyncLogSafe({
      userId: webhookUser?._id || null,
      source: 'webhook',
      status: err.response?.status === 429 ? 'rate_limited' : 'error',
      startedAt,
      rateLimited: err.response?.status === 429,
      error: err.message || String(err),
      meta: { owner_id, object_id, aspect_type },
    });
  }
});

// POST /api/integrations/strava/webhook/subscribe — admin-only bootstrap helper
// curl -X POST https://lachart.onrender.com/api/integrations/strava/webhook/subscribe \
//   -H "Authorization: Bearer <admin-jwt>"
router.post('/strava/webhook/subscribe', verifyToken, async (req, res) => {
  try {
    const u = await User.findById(req.user.userId).select('admin role').lean();
    if (!isAdminUser(u)) {
      return res.status(403).json({ error: 'Admin only' });
    }
    const callbackUrl = process.env.STRAVA_WEBHOOK_CALLBACK_URL
      || `${(process.env.SERVER_PUBLIC_URL || '').replace(/\/+$/, '')}/api/integrations/strava/webhook`;
    const verifyTokenStr = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN || 'lachart-strava-webhook';
    if (!callbackUrl || !callbackUrl.startsWith('http')) {
      return res.status(400).json({ error: 'STRAVA_WEBHOOK_CALLBACK_URL or SERVER_PUBLIC_URL must be set' });
    }
    const params = new URLSearchParams({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      callback_url: callbackUrl,
      verify_token: verifyTokenStr,
    });
    const resp = await axios.post(
      `https://www.strava.com/api/v3/push_subscriptions?${params.toString()}`
    );
    res.json({ ok: true, subscription: resp.data, callbackUrl });
  } catch (e) {
    console.error('[StravaWebhook] subscribe error:', e.response?.data || e.message);
    res.status(500).json({ error: 'subscribe_failed', details: e.response?.data || e.message });
  }
});

// POST /api/integrations/strava/webhook/rebootstrap — re-run the boot-time
// bootstrap without restarting the Node process. Handy after fixing an env
// var on Render (SERVER_PUBLIC_URL etc.) when the initial bootstrap landed
// in `dead` state — you'd otherwise have to wait for the next deploy.
router.post('/strava/webhook/rebootstrap', verifyToken, async (req, res) => {
  try {
    const u = await User.findById(req.user.userId).select('admin role').lean();
    if (!isAdminUser(u)) {
      return res.status(403).json({ error: 'Admin only' });
    }
    const { bootstrapStravaWebhook, getWebhookStatus } = require('../services/stravaWebhookBootstrap');
    await bootstrapStravaWebhook();
    res.json({ ok: true, status: getWebhookStatus() });
  } catch (e) {
    console.error('[StravaWebhook] rebootstrap error:', e.message);
    res.status(500).json({ error: 'rebootstrap_failed', message: e.message });
  }
});

// GET /api/integrations/strava/webhook/subscriptions — list active subs (admin)
router.get('/strava/webhook/subscriptions', verifyToken, async (req, res) => {
  try {
    const u = await User.findById(req.user.userId).select('admin role').lean();
    if (!isAdminUser(u)) {
      return res.status(403).json({ error: 'Admin only' });
    }
    const params = new URLSearchParams({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
    });
    const resp = await axios.get(`https://www.strava.com/api/v3/push_subscriptions?${params.toString()}`);
    res.json(resp.data);
  } catch (e) {
    res.status(500).json({ error: e.response?.data || e.message });
  }
});

// POST /api/integrations/strava/sync (basic history fetch)
router.post('/strava/sync', verifyToken, async (req, res) => {
  const startedAt = new Date();
  let imported = 0;
  let updated = 0;
  let total = 0;
  const importedActivityIds = [];
  const lockKey = String(req.user?.userId || '');
  let user = null;

  // App-wide Strava lockout — return 429 immediately without touching Strava.
  if (bailIfStravaLocked(res)) {
    recordStravaSyncLogSafe({
      userId: req.user?.userId || null,
      source: 'manual',
      status: 'rate_limited',
      startedAt,
      rateLimited: true,
      retryAfterSec: stravaLockoutSecondsRemaining(),
      error: 'App-level Strava rate limit lockout active',
    });
    return;
  }

  try {
    if (stravaManualSyncLocks.has(lockKey)) {
      return res.status(200).json({
        imported: 0,
        updated: 0,
        totalFetched: 0,
        status: 'in_progress',
        message: 'Strava sync already in progress'
      });
    }
    stravaManualSyncLocks.add(lockKey);

    user = await User.findById(req.user.userId);
    if (!user || !user.strava?.accessToken) {
      recordStravaSyncLogSafe({
        userId: req.user?.userId || null,
        source: 'manual',
        status: 'error',
        startedAt,
        error: 'Strava not connected',
      });
      return res.status(400).json({ error: 'Strava not connected' });
    }
    
    const token = await getValidStravaToken(user);
    if (!token) {
      // Not app JWT failure — avoid 401 so the client does not log the user out.
      recordStravaSyncLogSafe({
        userId: user._id,
        source: 'manual',
        status: 'error',
        startedAt,
        error: 'Invalid or expired Strava token. Reconnect Strava in Settings.',
      });
      return res.status(400).json({ error: 'Invalid or expired Strava token. Reconnect Strava in Settings.' });
    }
    
    const per_page = 100;
    let page = 1;

    // Optional: support 'since' parameter to fetch activities after a specific date
    const { since } = req.body || {};
    const params = { per_page };
    if (since) {
      params.after = new Date(since).getTime() / 1000; // Strava expects Unix timestamp
    }

    // Page cap scales with the `since` window — there's no reason to scan
    // 200 pages (20 000 activities) for a 7-day refresh request. The old
    // blanket 200-page ceiling was the main reason a single user tapping
    // "Sync now" could burn through the entire Strava 600 req/15 min quota
    // and force everyone (including the webhook handler) into a 429 wall.
    // Heuristic: ~25 activities/day for the most active multi-sport athlete,
    // round generously to 50/day → 1 page per 2 days, floor 3, cap 20.
    let maxPages;
    if (since) {
      const days = Math.max(1, Math.ceil((Date.now() - new Date(since).getTime()) / (24 * 60 * 60 * 1000)));
      maxPages = Math.min(20, Math.max(3, Math.ceil(days / 2)));
    } else {
      maxPages = 50; // No `since` = full-history request, but still capped so one user can't drain quota.
    }
    console.log(`[/strava/sync] page cap=${maxPages} (since=${since || 'none'})`);
    
    // Strava rate limit: 600 requests per 15 minutes = ~1 request per 1.5 seconds
    // Add delay between requests to avoid hitting rate limit
    const delayBetweenRequests = 2000; // 2 seconds between requests (conservative)
    
    console.log(`Starting Strava sync for user ${user._id}, max pages: ${maxPages}`);
    
    // User-initiated sync = bypass the soft budget for the FIRST page.
    // A user clicking "Sync now" should never get rejected by our own
    // conservative estimator — Strava will return a real 429 if we're
    // truly over, and that's handled in the catch block below. The
    // bypass still increments the counter so subsequent automated
    // calls back off. Default is false (safe) so auto-sync / webhook
    // paths keep the normal soft-budget gate.
    const userInitiated = req.query.userInitiated === 'true' || req.body?.userInitiated === true;
    while (page <= maxPages) {
      try {
        console.log(`Fetching page ${page}...`);
        // Only the FIRST page uses bypass; if Strava lets that through
        // we know we're not actually rate-limited and subsequent pages
        // can use the normal budget gate. This keeps a manual click
        // from accidentally draining 50 pages in one shot.
        await stravaBudget.take({ bypass: userInitiated && page === 1 });

        const resp = await axios.get('https://www.strava.com/api/v3/athlete/activities', {
          headers: { Authorization: `Bearer ${token}` },
          params: { ...params, page },
          timeout: 30000 // 30 second timeout per request
        });
        // Snap our local counter to whatever Strava just told us in the
        // response headers — protects against drift from concurrent
        // processes sharing the same Strava app credentials.
        stravaBudget.reconcileFromHeaders(resp.headers);

        const arr = resp.data || [];
        
        if (arr.length === 0) {
          console.log(`No more activities at page ${page}`);
          break; // No more activities
        }
        
        total += arr.length;
        console.log(`Processing ${arr.length} activities from page ${page} (total so far: ${total})`);
        
        // Process activities in batch to avoid overwhelming the database
        for (const a of arr) {
          try {
            const existing = await StravaActivity.findOne(
              { userId: user._id, stravaId: a.id },
              { movingTime: 1, elapsedTime: 1, distance: 1, manualTss: 1, metricsManualized: 1 },
            ).lean();
            const doc = {
              userId: user._id.toString(),
              stravaId: a.id,
              name: a.name || 'Untitled Activity',
              sport: a.sport_type || a.type || 'Ride',
              startDate: new Date(a.start_date_local || a.start_date),
              elapsedTime: a.elapsed_time || 0,
              movingTime: a.moving_time || 0,
              distance: a.distance || 0,
              averageSpeed: a.average_speed || null,
              averageHeartRate: a.average_heartrate || null,
              averagePower: a.average_watts || null,
              weightedAveragePower:
                a.weighted_average_watts != null && Number.isFinite(Number(a.weighted_average_watts))
                  ? Number(a.weighted_average_watts)
                  : null,
              raw: a
            };
            preserveManualStravaMetrics(existing, doc);
            
            const resUp = await StravaActivity.updateOne(
              { userId: user._id, stravaId: a.id },
              { $set: doc },
              { upsert: true }
            );
            
            if (resUp.upsertedCount > 0) {
              imported += 1;
              importedActivityIds.push(a.id);
            } else if (resUp.modifiedCount > 0) updated += 1;
          } catch (dbErr) {
            console.error(`Error saving activity ${a.id}:`, dbErr.message);
            // Continue with next activity
          }
        }
        
        // If we got less than per_page, we've reached the end
        if (arr.length < per_page) {
          console.log(`Reached end of activities (got ${arr.length} < ${per_page})`);
          break;
        }
        
        page += 1;
        
        // Add delay between requests to respect rate limits (except for last page)
        if (page <= maxPages) {
          await delay(delayBetweenRequests);
        }
      } catch (requestErr) {
        console.error(`Error on page ${page}:`, requestErr.response?.data || requestErr.message);
        
        // Handle rate limit errors
        if (requestErr.response?.status === 429 ||
            (requestErr.response?.data?.message && requestErr.response.data.message.includes('Rate Limit'))) {
          const rateLimitData = requestErr.response?.data || {};
          const retryAfter = requestErr.response?.headers?.['retry-after'] || 900; // Default 15 minutes

          // Remember the lockout app-wide so every subsequent request
          // short-circuits without burning more quota on the same 429.
          stravaBudget.noteRateLimitedResponse(requestErr) || stravaNoteRateLimit(retryAfter);

          console.error('Strava rate limit exceeded', {
            retryAfter,
            errors: rateLimitData.errors,
            imported,
            updated,
            total
          });

          recordStravaSyncLogSafe({
            userId: user._id,
            source: 'manual',
            status: 'rate_limited',
            startedAt,
            imported,
            updated,
            totalFetched: total,
            rateLimited: true,
            retryAfterSec: Number(retryAfter) || 900,
            stravaActivityIds: importedActivityIds,
            error: 'Strava rate limit exceeded',
          });
          notifyStravaImportedPush(user._id, imported);
          return res.status(429).json({
            error: 'Strava rate limit exceeded',
            message: `Strava API rate limit has been exceeded. Please try again in ${Math.ceil(retryAfter / 60)} minutes.`,
            retryAfter,
            imported,
            updated,
            totalFetched: total,
            partial: true
          });
        }
        
        // For other errors, log and continue if we have some data, otherwise fail
        if (total === 0) {
          throw requestErr;
        }
        
        // If we have some data, return partial results
        console.warn(`Request error on page ${page}, but returning partial results`);
        break;
      }
    }
    
    console.log(`Strava sync completed: imported ${imported}, updated ${updated}, total ${total}`);
    // Successful path through the Strava API → quota window is healthy.
    // Clear any prior lockout so we don't keep short-circuiting.
    stravaClearRateLimit();

    // Update last sync date in user profile
    if (imported > 0 || updated > 0) {
      await User.findByIdAndUpdate(user._id, {
        'strava.lastSyncDate': new Date()
      });
    }

    notifyStravaImportedPush(user._id, imported);
    recordStravaSyncLogSafe({
      userId: user._id,
      source: 'manual',
      status: 'success',
      startedAt,
      imported,
      updated,
      totalFetched: total,
      stravaActivityIds: importedActivityIds,
    });
    // The "what is missing" list would otherwise keep offering activities this
    // sync just imported.
    invalidateActivityStatusCache(user._id);

    res.json({ imported, updated, totalFetched: total, status: 'ok' });
  } catch (err) {
    console.error('Strava sync error:', err);
    console.error('Error stack:', err.stack);

    // Handle rate limit errors in catch block too
    if (err.response?.status === 429 ||
        (err.response?.data?.message && err.response.data.message.includes('Rate Limit'))) {
      const retryAfter = err.response?.headers?.['retry-after'] || 900;
      stravaBudget.noteRateLimitedResponse(err) || stravaNoteRateLimit(retryAfter);
      recordStravaSyncLogSafe({
        userId: user?._id || req.user?.userId || null,
        source: 'manual',
        status: 'rate_limited',
        startedAt,
        imported,
        updated,
        totalFetched: total,
        rateLimited: true,
        retryAfterSec: Number(retryAfter) || 900,
        stravaActivityIds: importedActivityIds,
        error: 'Strava rate limit exceeded',
      });
      notifyStravaImportedPush(user?._id || req.user?.userId, imported);
      return res.status(429).json({
        error: 'Strava rate limit exceeded',
        message: `Strava API rate limit has been exceeded. Please try again in ${Math.ceil(retryAfter / 60)} minutes.`,
        retryAfter,
        imported,
        updated,
        totalFetched: total,
        partial: total > 0
      });
    }

    // Local-budget exhaustion (our own token bucket said "no" for longer than
    // MAX_WAIT_MS). Surface as a 429 with retryAfter so the client shows a
    // friendly "try again in N min" toast instead of a generic 500.
    if (err.code === 'STRAVA_BUDGET_EXHAUSTED') {
      const retryAfter = Number(err.retryAfterSec) || 60;
      recordStravaSyncLogSafe({
        userId: user?._id || req.user?.userId || null,
        source: 'manual',
        status: 'rate_limited',
        startedAt,
        imported,
        updated,
        totalFetched: total,
        rateLimited: true,
        retryAfterSec: retryAfter,
        stravaActivityIds: importedActivityIds,
        error: 'Strava local budget exhausted',
      });
      return res.status(429).json({
        error: 'Strava sync deferred',
        message: `Strava API budget is currently saturated (likely an in-progress historical backfill or a busy upload window). Please try again in ${Math.ceil(retryAfter / 60)} min.`,
        retryAfter,
        imported,
        updated,
        totalFetched: total,
        partial: total > 0,
      });
    }

    // Token-refresh wiped the connection mid-flight — return 400, not 500,
    // so the client doesn't keep retrying with stale credentials.
    if (/no valid strava token|invalid strava token/i.test(err.message || '')) {
      recordStravaSyncLogSafe({
        userId: user?._id || req.user?.userId || null,
        source: 'manual',
        status: 'error',
        startedAt,
        imported,
        updated,
        totalFetched: total,
        stravaActivityIds: importedActivityIds,
        error: 'Invalid or expired Strava token. Reconnect Strava in Settings.',
      });
      return res.status(400).json({
        error: 'Invalid or expired Strava token. Reconnect Strava in Settings.',
      });
    }

    // Return partial results if we have any
    if (total > 0) {
      notifyStravaImportedPush(user._id, imported);
      recordStravaSyncLogSafe({
        userId: user?._id || req.user?.userId || null,
        source: 'manual',
        status: 'partial',
        startedAt,
        imported,
        updated,
        totalFetched: total,
        stravaActivityIds: importedActivityIds,
        error: err.message || 'Sync completed with errors',
      });
      return res.json({
        imported,
        updated,
        totalFetched: total,
        status: 'partial',
        error: 'Sync completed with errors',
        message: err.message
      });
    }

    recordStravaSyncLogSafe({
      userId: user?._id || req.user?.userId || null,
      source: 'manual',
      status: 'error',
      startedAt,
      imported,
      updated,
      totalFetched: total,
      stravaActivityIds: importedActivityIds,
      error: err.response?.data?.message || err.message || 'Unknown error',
    });

    res.status(500).json({
      error: 'Strava sync failed',
      message: err.response?.data?.message || err.message || 'Unknown error',
      details: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  } finally {
    if (lockKey) stravaManualSyncLocks.delete(lockKey);
  }
});

/**
 * GET /api/integrations/strava/activity-status?days=90
 *
 * What Strava has vs. what LaChart has. A missed webhook or a sync window that
 * skipped a day leaves activities on Strava that never reached LaChart, and
 * until now nothing in the UI could show that — let alone fix it. Each entry
 * comes back as `imported` or `importable`, and the importable ones can be
 * pulled in one by one via POST /strava/activities/:id/import.
 *
 * Costs 1–2 Strava API calls, so it runs behind the 2 min response cache and
 * the shared request budget.
 */
router.get('/strava/activity-status', verifyToken, activityStatusCacheMiddleware, async (req, res) => {
  const PER_PAGE = 100;
  // Two pages covers ~200 activities; beyond that the list is a history import
  // job (Backfill history), not a gap to patch by hand.
  const MAX_PAGES = 2;

  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.strava?.accessToken) {
      return res.json({ connected: false, activities: [], counts: { imported: 0, importable: 0, total: 0 } });
    }
    if (bailIfStravaLocked(res)) return;

    const token = await getValidStravaToken(user);
    if (!token) {
      return res.status(400).json({ error: 'Invalid or expired Strava token. Reconnect Strava in Settings.' });
    }

    const days = Math.min(Math.max(Number(req.query.days) || 90, 1), 180);
    const after = Math.floor((Date.now() - days * 24 * 3600 * 1000) / 1000);

    const summaries = [];
    let truncated = false;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let resp;
      try {
        // The user is looking at this screen right now — same reasoning as the
        // manual sync: let the first page through and let Strava be the judge.
        await stravaBudget.take({ bypass: page === 1 });
        resp = await axios.get('https://www.strava.com/api/v3/athlete/activities', {
          headers: { Authorization: `Bearer ${token}` },
          params: { after, per_page: PER_PAGE, page },
          timeout: 30000,
        });
      } catch (e) {
        // Out of budget mid-listing: show what we already have rather than
        // failing the whole screen — a partial list still surfaces gaps.
        if (e?.code === 'STRAVA_BUDGET_EXHAUSTED' && summaries.length > 0) {
          truncated = true;
          break;
        }
        throw e;
      }
      try { stravaBudget.reconcileFromHeaders(resp.headers); } catch (_) { /* swallow */ }
      const arr = resp.data || [];
      summaries.push(...arr);
      if (arr.length < PER_PAGE) break;
      if (page === MAX_PAGES) truncated = true;
    }
    stravaClearRateLimit();

    const local = await StravaActivity.find({
      userId: user._id,
      stravaId: { $in: summaries.map((a) => a.id) },
    }).select('stravaId').lean();
    const importedIds = new Set(local.map((d) => String(d.stravaId)));

    const counts = { imported: 0, importable: 0, total: summaries.length };
    const activities = summaries.map((a) => {
      const imported = importedIds.has(String(a.id));
      if (imported) counts.imported += 1; else counts.importable += 1;
      return {
        id: String(a.id),
        name: a.name || 'Untitled Activity',
        sport: a.sport_type || a.type || 'Ride',
        startDate: a.start_date_local || a.start_date,
        distanceMeters: Number(a.distance) || 0,
        durationSeconds: Number(a.moving_time || a.elapsed_time) || 0,
        state: imported ? 'imported' : 'importable',
      };
    });

    res.json({ connected: true, days, truncated, activities, counts });
  } catch (err) {
    const status = err.response?.status;
    if (status === 429) {
      const retryAfter = err.response?.headers?.['retry-after'] || 900;
      stravaBudget.noteRateLimitedResponse(err) || stravaNoteRateLimit(retryAfter);
      return res.status(429).json({
        error: 'Strava rate limit exceeded',
        message: `Strava API quota is exhausted. Try again in about ${Math.ceil(retryAfter / 60)} min.`,
        retryAfter,
      });
    }
    if (err?.code === 'STRAVA_BUDGET_EXHAUSTED') {
      const retryAfter = Number(err.retryAfterSec) || 900;
      return res.status(429).json({
        error: 'Strava request budget exhausted',
        message: `LaChart is pacing its Strava requests. Try again in about ${Math.max(1, Math.ceil(retryAfter / 60))} min.`,
        retryAfter,
      });
    }
    console.error('[strava] activity-status error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Could not read the activity list from Strava', message: err.message });
  }
});

/**
 * POST /api/integrations/strava/activities/:id/import
 * Pull one activity that never made it into LaChart. Same code path the
 * webhook uses, so the activity arrives complete (laps + streams prewarmed).
 */
router.post('/strava/activities/:id/import', verifyToken, async (req, res) => {
  try {
    if (bailIfStravaLocked(res)) return;

    const user = await User.findById(req.user.userId);
    if (!user || !user.strava?.accessToken) {
      return res.status(400).json({ error: 'Strava not connected' });
    }

    const stravaId = Number(stripStravaActivityIdPrefix(req.params.id));
    if (!Number.isFinite(stravaId) || stravaId <= 0) {
      return res.status(400).json({ error: 'Invalid activity id' });
    }

    const { activity, isNew } = await fetchAndSaveStravaActivity(user, stravaId, { bypassBudget: true });
    stravaClearRateLimit();
    await User.findByIdAndUpdate(user._id, { 'strava.lastSyncDate': new Date() });
    invalidateActivityStatusCache(user._id);

    recordStravaSyncLogSafe({
      userId: user._id,
      source: 'manual',
      status: 'success',
      startedAt: new Date(),
      imported: isNew ? 1 : 0,
      updated: isNew ? 0 : 1,
      totalFetched: 1,
      stravaActivityIds: [stravaId],
      meta: { manualImport: true },
    });

    res.json({
      imported: isNew ? 1 : 0,
      updated: isNew ? 0 : 1,
      activity: { id: String(stravaId), name: activity?.name, startDate: activity?.startDate },
    });
  } catch (err) {
    const status = err.response?.status;
    if (status === 429) {
      const retryAfter = err.response?.headers?.['retry-after'] || 900;
      stravaBudget.noteRateLimitedResponse(err) || stravaNoteRateLimit(retryAfter);
      return res.status(429).json({
        error: 'Strava rate limit exceeded',
        message: `Strava API quota is exhausted. Try again in about ${Math.ceil(retryAfter / 60)} min.`,
        retryAfter,
      });
    }
    if (status === 404) {
      return res.status(404).json({ error: 'That activity no longer exists on Strava.' });
    }
    console.error('[strava] single activity import error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Import failed', message: err.message });
  }
});

// POST /api/integrations/strava/auto-sync (automatic sync for new activities only)
router.post('/strava/auto-sync', verifyToken, async (req, res) => {
  // App-wide Strava lockout — bail before doing anything that would call Strava.
  if (bailIfStravaLocked(res)) return;
  try {
    const user = await User.findById(req.user.userId);
    if (!user || !user.strava?.accessToken) {
      return res.status(400).json({ error: 'Strava not connected' });
    }

    // Server-side cooldown only applies to background / opportunistic syncs
    // (app cold-start, polling). User-initiated syncs — pull-to-refresh, a
    // "Sync now" button tap — set `force: true` and bypass the gap so the
    // user always sees fresh data, even right after a webhook event.
    const isForced = req.body && req.body.force === true;
    const { STRAVA_AUTO_SYNC_API_GAP_MS: MIN_AUTO_SYNC_GAP_MS } = require('../config/stravaAutoSyncConfig');
    if (!isForced && user.strava?.lastSyncDate) {
      const msSinceLast = Date.now() - new Date(user.strava.lastSyncDate).getTime();
      if (msSinceLast < MIN_AUTO_SYNC_GAP_MS) {
        return res.json({ imported: 0, updated: 0, skipped: true, message: 'Synced recently, skipping' });
      }
    }

    // Use the service function. Thread `force` through so the service skips
    // its own autoSync-disabled bail-out — a manual "Sync now" must always
    // pull, even for users who keep background auto-sync turned off.
    const { syncStravaForUser } = require('../services/stravaAutoSyncService');
    const result = await syncStravaForUser(user, { force: isForced, source: isForced ? 'manual' : 'auto-sync' });
    
    // Never use HTTP 401 here — the app treats 401 as "JWT invalid" and logs the user out.
    // Strava token / refresh failures are upstream auth issues; return 200 + error body (same as catch below).
    if (result.error && result.error !== 'Auto-sync is disabled') {
      return res.status(200).json({
        imported: result.imported ?? 0,
        updated: result.updated ?? 0,
        error: result.error,
        stravaReconnectNeeded: true
      });
    }
    
    res.json({
      imported: result.imported,
      updated: result.updated,
      message: result.message,
      latestActivityId: result.latestActivityId || null,
    });
  } catch (error) {
    console.error('Strava auto-sync error:', error);
    res.json({ imported: 0, updated: 0, error: error.message });
  }
});

// PUT /api/integrations/strava/auto-sync (update auto-sync setting)
router.put('/strava/auto-sync', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { autoSync } = req.body;
    
    if (typeof autoSync !== 'boolean') {
      return res.status(400).json({ error: 'autoSync must be a boolean' });
    }

    console.log('Updating auto-sync for user:', req.user.userId, 'to:', autoSync);
    console.log('Current user.strava before update:', JSON.stringify(user.strava, null, 2));

    // Use findByIdAndUpdate to ensure the update is saved properly
    const updateData = {
      'strava.autoSync': autoSync
    };

    // If strava object doesn't exist, we need to create it
    if (!user.strava) {
      updateData.strava = {
        autoSync: autoSync
      };
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.userId,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updatedUser) {
      return res.status(404).json({ error: 'User not found after update' });
    }

    // Verify the update was saved
    const verifyUser = await User.findById(req.user.userId);
    console.log('Auto-sync saved to database:', {
      userId: verifyUser._id,
      autoSync: verifyUser.strava?.autoSync,
      stravaObject: JSON.stringify(verifyUser.strava, null, 2)
    });

    res.json({ 
      success: true, 
      autoSync: verifyUser.strava?.autoSync || false,
      message: `Auto-sync ${autoSync ? 'enabled' : 'disabled'}` 
    });
  } catch (error) {
    console.error('Error updating auto-sync setting:', error);
    res.status(500).json({ error: error.message });
  }
});

// Garmin integration
// Note: Garmin has an official Activity API (https://developer.garmin.com/gc-developer-program/activity-api/)
// but it requires approval as a business developer and access to the evaluation environment
// For regular developers, we use the garmin-connect npm library which requires username/password
// This is the standard approach used by most third-party Garmin integrations
// The credentials are stored encrypted (base64) and only used for API calls
// 
// Future improvement: If approved for Garmin Connect Developer Program, migrate to official OAuth API

router.get('/garmin/auth-url', (req, res) => {
  try {
    const clientId = process.env.GARMIN_CLIENT_ID;
    const redirectUri = resolveGarminOAuthRedirectUri(req);

    if (!clientId) {
      return res.status(500).json({ error: 'Garmin client ID missing' });
    }
    if (!redirectUri) {
      return res.status(500).json({ error: 'Garmin redirect URI could not be determined' });
    }

    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.replace('Bearer ', '').trim();
    if (!bearer) {
      return res.status(401).json({ error: 'Missing auth token for Garmin connect flow' });
    }

    let decoded;
    try {
      decoded = jwt.verify(bearer, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid auth token for Garmin connect flow' });
    }

    const { verifier, challenge } = createPkcePair();
    const state = signGarminOAuthState({
      provider: 'garmin',
      userId: decoded.userId,
      verifier
    });

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      state,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    });

    const url = `${getGarminAuthorizeUrl()}?${params.toString()}`;
    res.json({ url });
  } catch (error) {
    console.error('Garmin auth-url error:', error);
    res.status(500).json({ error: error.message || 'Failed to start Garmin OAuth flow' });
  }
});

router.get('/garmin/callback', async (req, res) => {
  try {
    const { code, state, error, error_description } = req.query || {};
    const frontend = getFrontendBaseUrl();

    if (error) {
      const params = new URLSearchParams({
        garmin: 'error',
        message: String(error_description || error)
      });
      return res.redirect(`${frontend}/settings?tab=integrations&${params.toString()}`);
    }

    if (!code || !state) {
      return res.status(400).json({ error: 'Missing Garmin OAuth code or state' });
    }

    const clientId = process.env.GARMIN_CLIENT_ID;
    const clientSecret = process.env.GARMIN_CLIENT_SECRET;
    const tokenUrl = getGarminTokenUrl();
    const redirectUri = resolveGarminOAuthRedirectUri(req);

    if (!clientId || !clientSecret) {
      return res.status(500).json({ error: 'Garmin client credentials missing' });
    }
    if (!tokenUrl) {
      return res.status(500).json({ error: 'Garmin token URL missing. Set GARMIN_TOKEN_URL.' });
    }
    if (!redirectUri) {
      return res.status(500).json({ error: 'Garmin redirect URI not configured' });
    }

    let decodedState;
    try {
      decodedState = verifyGarminOAuthState(String(state));
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Garmin OAuth state' });
    }

    if (decodedState?.provider !== 'garmin' || !decodedState?.userId || !decodedState?.verifier) {
      return res.status(401).json({ error: 'Malformed Garmin OAuth state' });
    }

    const tokenParams = {
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: redirectUri,
      code_verifier: String(decodedState.verifier)
    };

    const tokenResp = await requestGarminToken({
      tokenUrl,
      clientId,
      clientSecret,
      params: tokenParams
    });

    const tokenData = tokenResp.data || {};
    console.log('Garmin OAuth token response keys:', Object.keys(tokenData));
    const accessToken = tokenData.access_token || tokenData.accessToken || null;
    const refreshToken = tokenData.refresh_token || tokenData.refreshToken || null;
    const expiresIn = Number(tokenData.expires_in || tokenData.expiresIn || 0) || null;
    const tokenType = tokenData.token_type || tokenData.tokenType || 'Bearer';

    if (!accessToken) {
      return res.status(502).json({ error: 'Garmin token exchange returned no access token', details: tokenData });
    }

    const user = await User.findById(decodedState.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    let athleteId = user.garmin?.athleteId || null;
    try {
      const profileResp = await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/user/id`, {
        headers: {
          Authorization: `${tokenType} ${accessToken}`
        },
        timeout: 15000
      });
      athleteId = String(profileResp.data?.userId || profileResp.data?.id || athleteId || '');
    } catch (profileError) {
      console.warn('Garmin profile lookup failed; storing OAuth tokens without athlete id');
    }

    user.garmin = {
      athleteId: athleteId || user.garmin?.athleteId || null,
      accessToken,
      refreshToken,
      expiresAt: expiresIn ? Math.floor(Date.now() / 1000) + expiresIn : null,
      autoSync: true,
      lastSyncDate: user.garmin?.lastSyncDate || null
    };

    try {
      const perms = await fetchGarminUserPermissions({ accessToken, tokenType });
      if (perms) {
        user.garmin.permissions = perms;
        user.garmin.permissionsCheckedAt = new Date();
      }
    } catch (_) { /* ignore */ }

    await user.save();
    // Whatever was broken, this connect is the fix — drop the "reconnect Garmin"
    // prompt so the card and the bell stop asking for something already done.
    await clearNeedsReconnect(user._id, 'garmin');

    // If the account has Health API access, queue a wellness backfill so the
    // recovery cards fill in immediately (no-op without HEALTH_EXPORT).
    triggerGarminWellnessBackfill(user, 30).catch(() => {});

    // Plans made before the connection: mirror upcoming structured workouts
    // into the freshly connected Garmin calendar (no-op without WORKOUT_IMPORT).
    require('../utils/garminWorkoutPush')
      .syncAllUpcomingPlannedWorkouts(user._id)
      .catch((e) => console.warn('[Garmin callback] workout mirror failed:', e?.message));

    // Pull recent activities immediately so the calendar has data while history import runs.
    // Important: do NOT call fetchGarminActivitiesForSync here — on OAuth that falls
    // through to a short backfill and used to occupy the per-user job slot, so the
    // full 2-year import below was refused as a "duplicate" (athletes saw history
    // from ~30 days only). Direct pull if the key allows it; otherwise wait for backfill.
    setTimeout(() => {
      User.findById(user._id)
        .then(async (freshUser) => {
          if (!freshUser?.garmin?.accessToken) return null;
          const thirtyDaysAgo = new Date();
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
          let activities = [];
          try {
            activities = await getGarminActivities(freshUser, thirtyDaysAgo);
          } catch (pullErr) {
            console.log(`[Garmin callback] immediate pull skipped (${pullErr?.message || pullErr}) — full history backfill will cover it`);
            return null;
          }
          const { imported, updated } = await upsertGarminActivities(freshUser, activities);
          if (imported > 0 || updated > 0) {
            await User.findByIdAndUpdate(freshUser._id, { 'garmin.lastSyncDate': new Date() });
          }
          console.log(`[Garmin callback] immediate sync: ${imported} imported, ${updated} updated`);
          return { imported, updated };
        })
        .catch((e) => console.warn('[Garmin callback] immediate sync failed:', e?.message || e));
    }, 800);

    // Full history import in background via Garmin backfill API (async delivery).
    // Queued soon after connect so a later "Import history" click does not race
    // a shorter job into the slot.
    setTimeout(() => {
      User.findById(user._id)
        .then(async (freshUser) => {
          if (!freshUser?.garmin?.accessToken || !freshUser?.garmin?.refreshToken) return null;
          const nowSec = Math.floor(Date.now() / 1000);
          const twoYearsAgo = nowSec - 2 * 365 * 24 * 3600;
          const job = triggerGarminBackfillQueued(freshUser, twoYearsAgo, nowSec);
          console.log(`[Garmin callback] backfill queued: ${job.total} chunk(s) from ${job.historyFrom ? new Date(job.historyFrom).toISOString().slice(0, 10) : '?'}`);
          return { chunks: job.total };
        })
        .catch((e) => console.warn('[Garmin callback] backfill failed:', e?.message || e));
    }, 1500);

    const params = new URLSearchParams({ garmin: 'connected' });
    return res.redirect(`${frontend}/settings?tab=integrations&${params.toString()}`);
  } catch (err) {
    const garminBody = err.response?.data;
    const garminStatus = err.response?.status;
    console.error('Garmin callback error', garminStatus || '', garminBody || err.message);
    if (garminStatus && garminBody != null) {
      return res.status(502).json({
        error: 'Garmin token exchange failed',
        garminStatus,
        details: garminBody
      });
    }
    res.status(500).json({ error: 'Garmin callback failed', message: err.message });
  }
});

// Garmin login endpoint (username/password based)
router.post('/garmin/login', verifyToken, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Note: Garmin OAuth is only available to official partners
    // We use garmin-connect npm library which requires username/password
    // Credentials are stored base64 encoded (in production, consider additional encryption)
    // This is the standard approach - same as used by other third-party Garmin integrations
    
    // Test credentials by attempting login
    try {
      const { GarminConnect } = require('garmin-connect');
      const testClient = new GarminConnect({
        username: username,
        password: password
      });
      await testClient.login(); // Verify credentials work
    } catch (loginError) {
      console.error('Garmin login verification failed:', loginError?.response?.data || loginError);
      // Surface the real reason — the garmin-connect library login can fail for
      // reasons other than a wrong password (2FA/MFA on the account, Garmin
      // challenging the login from a datacenter IP, an outdated library, …).
      const detail =
        (typeof loginError?.response?.data === 'string' ? loginError.response.data : null) ||
        loginError?.response?.data?.error ||
        loginError?.response?.data?.message ||
        loginError?.message ||
        String(loginError);
      const status = loginError?.response?.status;
      const lc = String(detail).toLowerCase();
      let hint = '';
      if (lc.includes('mfa') || lc.includes('2fa') || lc.includes('multi-factor') || lc.includes('verification code')) {
        hint = ' Your Garmin account has two-factor authentication enabled, which credential login cannot pass — disable 2FA on Garmin, or use OAuth Connect.';
      } else if (lc.includes('captcha') || lc.includes('challenge') || lc.includes('403') || status === 403) {
        hint = ' Garmin is challenging the login (likely bot/CAPTCHA protection on server logins). This is a Garmin-side block, not a wrong password.';
      } else if (status === 401 || lc.includes('401') || lc.includes('invalid') || lc.includes('password') || lc.includes('credential')) {
        hint = ' Double-check the email and password are exactly what you use on connect.garmin.com.';
      }
      return res.status(400).json({
        error: 'Garmin login failed.' + hint,
        detail: String(detail).slice(0, 400),
        status: status || null,
      });
    }
    
    // Store credentials (base64 encoded)
    user.garmin = {
      athleteId: username,
      accessToken: Buffer.from(`${username}:${password}`).toString('base64'),
      autoSync: user.garmin?.autoSync !== undefined ? user.garmin.autoSync : true,
      lastSyncDate: user.garmin?.lastSyncDate || null
    };
    
    await user.save();
    await clearNeedsReconnect(user._id, 'garmin');

    res.json({ success: true, message: 'Garmin account connected' });
  } catch (error) {
    console.error('Garmin login error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Garmin Push/Ping webhook — no auth (Garmin servers call this directly)
async function handleGarminWebhook(req, res) {
  res.status(200).json({ ok: true });
  const payload = req.body;
  // Log what Garmin actually delivered — summary types, counts, and which
  // Garmin user ids are present — so an empty import is debuggable from logs.
  try {
    const summary = Object.entries(payload || {})
      .filter(([, v]) => Array.isArray(v))
      .map(([k, v]) => {
        const ids = [...new Set(v.map((e) => e?.userId || e?.userID).filter(Boolean))];
        return `${k}×${v.length}${ids.length ? ` (garminUserIds: ${ids.join(', ')})` : ''}`;
      })
      .join('; ');
    console.log(`[Garmin webhook] received: ${summary || JSON.stringify(payload).slice(0, 300)}`);
  } catch { /* logging only */ }
  setImmediate(() => {
    processGarminWebhookPayload(payload)
      .then((r) => {
        const drop = r.dropped ? `, ${r.dropped} DROPPED (no matching user — see warnings above)` : '';
        console.log(`[Garmin webhook] processed: ${r.imported} imported, ${r.updated} updated${drop}`);
      })
      .catch((e) => console.error('[Garmin webhook] processing failed:', e?.response?.data || e?.message || e));
  });
}

router.post('/garmin/webhook', handleGarminWebhook);
router.post('/garmin/ping', handleGarminWebhook);

// Browser/health-check friendly: Garmin delivers via POST, but a GET should
// confirm the endpoint is alive instead of a confusing "Cannot GET" 404.
const garminWebhookGetInfo = (req, res) => {
  res.json({
    ok: true,
    endpoint: 'garmin-webhook',
    note: 'Alive. Garmin delivers data via POST to this URL — configure it in the Garmin Endpoint Configuration tool.',
  });
};
router.get('/garmin/webhook', garminWebhookGetInfo);
router.get('/garmin/ping', garminWebhookGetInfo);

// POST /api/integrations/garmin/disconnect - remove Garmin credentials & disable auto-sync
router.post('/garmin/disconnect', verifyToken, async (req, res) => {
  try {
    // Use $unset to cleanly remove the garmin subdocument from MongoDB.
    // Setting user.garmin = undefined via save() may leave the field in the DB.
    await User.findByIdAndUpdate(
      req.user.userId,
      { $unset: { garmin: '' } },
      { new: true }
    );

    res.json({ success: true, message: 'Garmin disconnected' });
  } catch (error) {
    console.error('Error disconnecting Garmin:', error);
    res.status(500).json({ error: error.message || 'Failed to disconnect Garmin' });
  }
});

/**
 * Webhook deliveries are matched on garmin.athleteId. The OAuth callback's
 * /rest/user/id lookup can fail and leave it empty, and then every backfill
 * payload is dropped with "no user matches". Heal it before a history import
 * so the activities Garmin sends back have somewhere to land.
 */
async function ensureGarminAthleteId(user, tokenData) {
  if (!user?.garmin || user.garmin.athleteId) return user?.garmin?.athleteId || null;
  try {
    const idResp = await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/user/id`, {
      headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
      timeout: 15000,
    });
    const healedId = String(idResp.data?.userId || idResp.data?.id || '');
    if (!healedId) return null;
    user.garmin = { ...user.garmin, athleteId: healedId };
    if (typeof user.save === 'function') await user.save();
    console.log(`Garmin: healed missing athleteId for user ${user._id} → ${healedId}`);
    return healedId;
  } catch (idErr) {
    console.error('Garmin: athleteId self-heal failed (webhook matching may not work):',
      idErr?.response?.status, idErr?.response?.data || idErr.message);
    return null;
  }
}

// Helper function to get Garmin activities using garmin-connect library
async function getGarminActivities(user, since = null, opts = {}) {
  const allowBackfill = opts.allowBackfill !== false;
  // ── OAuth path ────────────────────────────────────────────────────────────
  if (user?.garmin?.refreshToken) {
    const nowSec = Math.floor(Date.now() / 1000);
    let startSec = nowSec - 7 * 24 * 3600;
    if (since) {
      const d = new Date(since);
      if (!Number.isNaN(d.getTime())) {
        startSec = Math.floor(d.getTime() / 1000);
      }
    }

    const tokenData = await getValidGarminToken(user);
    const permissions = await fetchGarminUserPermissions(tokenData);
    if (permissions) {
      console.log(`Garmin permissions for user ${user._id}:`, JSON.stringify(permissions));
      user.garmin = { ...user.garmin, permissions, permissionsCheckedAt: new Date() };
      await user.save().catch(() => {});
    }

    await ensureGarminAthleteId(user, tokenData);

    // Garmin mints the pull token only from a button in the developer portal.
    // There is no API to create or refresh it, and it dies in a day. Push and
    // backfill do not use it, so an on-demand list is skipped instead of
    // waiting on a call Garmin will reject.
    if (!garminPullToken()) {
      if (!allowBackfill) {
        const err = new Error(
          'Garmin does not allow apps to list activities on demand. '
          + 'New sessions arrive via push within a few minutes; use Import History for older ones.'
        );
        err.pullUnsupported = true;
        throw err;
      }
      const job = triggerGarminBackfillQueued(user, startSec, nowSec);
      console.log('[Garmin] direct pull skipped (no pull token); '
        + `queued ${job.total} backfill chunk(s) — delivery goes through push.`);
      const err = new Error(
        `Garmin is sending your activities (${job.total} batch${job.total === 1 ? '' : 'es'} requested) — `
        + 'they usually arrive within a few minutes. Nothing else to do; '
        + 'your calendar fills in on its own.'
      );
      err.backfillPending = true;
      err.backfillChunks = job.total;
      err.backfillError = job.lastError;
      throw err;
    }

    try {
      const acts = await fetchGarminWellnessActivitiesByDay(
        user, tokenData, '/rest/activities', startSec, nowSec
      );
      console.log(`Garmin OAuth (/activities): fetched ${acts.length} activities`);
      // Summaries have no samples. Laps and the chart come from activityDetails,
      // which is a second pull over the same window. The settings check does
      // not ask for this — it only needs names and durations.
      if (opts.withDetails && acts.length && garminPullToken()) {
        try {
          const details = await fetchGarminWellnessActivitiesByDay(
            user, tokenData, '/rest/activityDetails', startSec, nowSec
          );
          console.log(`Garmin OAuth (/activityDetails): fetched ${details.length} detail records`);
          if (details.length) {
            const byId = new Map();
            for (const a of acts) {
              const id = String(a.activityId || a.summaryId || '');
              if (id) byId.set(id, a);
            }
            for (const d of details) {
              const id = String(d.activityId || d.summaryId || d.summary?.activityId || '').replace(/-detail$/, '');
              if (id) byId.set(id, d);
            }
            return [...byId.values()];
          }
        } catch (detailsErr) {
          console.warn('Garmin /activityDetails pull failed, keeping summaries:', detailsErr.message);
        }
      }
      return acts;
    } catch (activitiesErr) {
      if (!isGarminPullTokenError(activitiesErr.message)) throw activitiesErr;
      // A settings check must not start a second 31-day walk that the browser
      // will abandon. Sync can still try /activityDetails below.
      if (!allowBackfill) {
        const err = new Error(
          'Garmin does not allow apps to list activities on demand. '
          + 'New sessions arrive via push within a few minutes; use Import History for older ones.'
        );
        err.pullUnsupported = true;
        throw err;
      }
      console.warn('Garmin /activities pull failed, trying /activityDetails:', activitiesErr.message);
    }

    try {
      const details = await fetchGarminWellnessActivitiesByDay(
        user, tokenData, '/rest/activityDetails', startSec, nowSec
      );
      console.log(`Garmin OAuth (/activityDetails): fetched ${details.length} activities`);
      return details;
    } catch (detailsErr) {
      if (!isGarminPullTokenError(detailsErr.message)) throw detailsErr;
      console.warn('Garmin /activityDetails pull failed, requesting backfill:', detailsErr.message);
    }

    // Settings → activity-status must never queue a backfill: every page open
    // would start a short job and starve Import History. Sync endpoints leave
    // allowBackfill at its default (true).
    if (!allowBackfill) {
      const err = new Error(
        'Garmin does not allow apps to list activities on demand. '
        + 'New sessions arrive via push within a few minutes; use Import History for older ones.'
      );
      err.pullUnsupported = true;
      throw err;
    }

    const job = triggerGarminBackfillQueued(user, startSec, nowSec);
    console.log('[Garmin] direct pull unavailable (no GARMIN_PULL_TOKEN); '
      + `queued ${job.total} backfill chunk(s) — delivery goes through Push/Ping.`);
    const err = new Error(
      `Garmin is sending your activities (${job.total} batch${job.total === 1 ? '' : 'es'} requested) — `
      + 'they usually arrive within a few minutes. Nothing else to do; '
      + 'your calendar fills in on its own.'
    );
    err.backfillPending = true;
    err.backfillChunks = job.total;
    err.backfillError = job.lastError;
    throw err;
  }

  // ── Username/password path (legacy garmin-connect library) ────────────────
  try {
    const { GarminConnect } = require('garmin-connect');

    // Decode credentials from base64
    const credentials = Buffer.from(user.garmin.accessToken, 'base64').toString('utf-8');
    const [username, password] = credentials.split(':');

    if (!username || !password) {
      throw new Error('Invalid Garmin credentials format (base64 decode failed)');
    }

    const garminClient = new GarminConnect({ username, password });
    await garminClient.login();

    let activities = [];
    const startDate = since ? new Date(since) : null;
    let start = 0;
    const limit = 100;
    let hasMore = true;

    while (hasMore) {
      try {
        const batch = await garminClient.getActivities(start, limit);

        if (!batch || batch.length === 0) {
          hasMore = false;
          break;
        }

        if (startDate) {
          const filtered = batch.filter(a => {
            const d = new Date(a.startTimeGMT || a.startTimeLocal);
            return d >= startDate;
          });
          activities = activities.concat(filtered);
          if (batch.length < limit || filtered.length < batch.length) hasMore = false;
        } else {
          activities = activities.concat(batch);
        }

        if (batch.length < limit) {
          hasMore = false;
        } else {
          start += limit;
        }

        // Safety cap
        if (activities.length >= 1000) hasMore = false;
      } catch (batchError) {
        console.error('Error fetching Garmin activities batch:', batchError);
        hasMore = false;
      }
    }

    console.log(`Fetched ${activities.length} Garmin activities (username/password)`);
    return activities;
  } catch (error) {
    console.error('Error fetching Garmin activities (username/password path):', error);
    // If login fails, stored credentials are invalid — clear them
    if (error.message && (error.message.includes('login') || error.message.includes('credentials'))) {
      await User.findByIdAndUpdate(user._id, { $unset: { garmin: '' } });
    }
    throw new Error(`Garmin login failed: ${error.message}`);
  }
}

async function getValidGarminToken(user) {
  const tokenUrl = getGarminTokenUrl();
  const clientId = process.env.GARMIN_CLIENT_ID;
  const clientSecret = process.env.GARMIN_CLIENT_SECRET;
  const accessToken = user?.garmin?.accessToken || null;
  const refreshToken = user?.garmin?.refreshToken || null;
  const expiresAt = Number(user?.garmin?.expiresAt || 0) || null;
  const now = Math.floor(Date.now() / 1000);

  if (!accessToken) {
    throw new Error('Garmin access token missing');
  }

  if (!refreshToken || !expiresAt || expiresAt > now + 60) {
    return { accessToken, tokenType: 'Bearer' };
  }

  if (!tokenUrl) {
    throw new Error('Garmin token URL missing. Set GARMIN_TOKEN_URL.');
  }
  if (!clientId || !clientSecret) {
    throw new Error('Garmin client credentials missing');
  }

  const tokenParams = {
    grant_type: 'refresh_token',
    refresh_token: refreshToken
  };
  let tokenResp;
  try {
    tokenResp = await requestGarminToken({
      tokenUrl,
      clientId,
      clientSecret,
      params: tokenParams
    });
  } catch (refreshErr) {
    // A revoked refresh token is permanent: every later sync, scheduled or
    // manual, fails the same way. Say so once instead of failing in silence
    // until the athlete notices a fortnight of missing rides.
    if (isReconnectableAuthError(refreshErr)) {
      await flagNeedsReconnect(user._id, 'garmin', 'revoked');
    }
    throw refreshErr;
  }

  const tokenData = tokenResp.data || {};
  const nextAccessToken = tokenData.access_token || tokenData.accessToken || null;
  const nextRefreshToken = tokenData.refresh_token || tokenData.refreshToken || refreshToken;
  const expiresIn = Number(tokenData.expires_in || tokenData.expiresIn || 0) || null;
  const tokenType = tokenData.token_type || tokenData.tokenType || 'Bearer';

  if (!nextAccessToken) {
    throw new Error('Garmin token refresh returned no access token');
  }

  user.garmin = {
    ...user.garmin,
    accessToken: nextAccessToken,
    refreshToken: nextRefreshToken,
    expiresAt: expiresIn ? Math.floor(Date.now() / 1000) + expiresIn : user.garmin?.expiresAt || null
  };
  await user.save();
  await clearNeedsReconnect(user._id, 'garmin');

  return { accessToken: nextAccessToken, tokenType };
}

function mapGarminActivityToDoc(user, a) {
  const rawId = a.activityId || a.summaryId || a.activityUUID || a.activityUuid || String(a.startTimeInSeconds || a.startTimeGMT || a.startTimeLocal || Date.now());
  const garminId = String(rawId);
  const startDate = a.startTimeInSeconds
    ? new Date(Number(a.startTimeInSeconds) * 1000)
    : new Date(a.startTimeGMT || a.startTimeLocal || a.startDate || Date.now());
  const sport = mapGarminSportType(a.activityType?.typeKey || a.activityType || a.sportType?.typeKey || a.sport);

  return {
    userId: user._id.toString(),
    garminId,
    name: a.activityName || a.activityType || a.name || 'Untitled Activity',
    sport,
    startDate,
    elapsedTime: a.durationInSeconds || a.elapsedDuration || a.duration || 0,
    movingTime: a.movingDurationInSeconds || a.movingDuration || a.durationInSeconds || a.elapsedDuration || 0,
    distance: a.distanceInMeters || a.distance || 0,
    averageSpeed: a.averageSpeedInMetersPerSecond || a.averageSpeed || null,
    averageHeartRate: a.averageHeartRateInBeatsPerMinute || a.averageHR || a.averageHeartRate || null,
    averagePower: a.averagePowerInWatts || a.averagePower || a.averageWatts || null,
    raw: a
  };
}

async function upsertGarminActivities(user, activities = []) {
  let imported = 0;
  let updated = 0;
  let total = 0;

  for (const a of activities) {
    try {
      // Activity Details record (carries per-sample data) → parse laps + streams
      if (a && (Array.isArray(a.samples) || Array.isArray(a?.summary?.samples))) {
        const r = await upsertGarminActivityDetails(user, a);
        imported += r.imported;
        updated += r.updated;
        total += 1;
        continue;
      }

      const doc = mapGarminActivityToDoc(user, a);
      // A summary with no power must not wipe the power the details push
      // already worked out from the laps (see upsertGarminActivityDetails).
      if (doc.averagePower == null) delete doc.averagePower;
      const resUp = await GarminActivity.updateOne(
        { userId: user._id, garminId: doc.garminId },
        { $set: doc },
        { upsert: true }
      );

      if (resUp.upsertedCount > 0) imported += 1;
      else if (resUp.modifiedCount > 0) updated += 1;
      total += 1;
    } catch (dbErr) {
      console.error(`Error saving Garmin activity ${a?.activityId || a?.summaryId || a?.id || 'unknown'}:`, dbErr.message);
    }
  }

  if (imported > 0 || updated > 0) {
    await User.findByIdAndUpdate(user._id, {
      'garmin.lastSyncDate': new Date()
    });
  }

  return { imported, updated, total };
}

// ── Garmin Activity Details → laps + streams ────────────────────────────────
// Garmin's Activity Details payload carries a per-sample `samples[]` array
// (HR / power / cadence / speed / altitude / distance / GPS) and a `laps[]`
// array of START MARKERS only (`{ startTimeInSeconds }`). We turn the samples
// into Strava-shaped streams ({ key: { data: [...] } }) and compute per-lap
// aggregates from the samples between consecutive lap markers, so the existing
// (Strava-compatible) frontend renders Garmin activities with no FE changes.

const _num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const _avg = (arr) => {
  const xs = arr.filter((v) => Number.isFinite(v));
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};
const _max = (arr) => {
  const xs = arr.filter((v) => Number.isFinite(v));
  return xs.length ? Math.max(...xs) : null;
};

function buildGarminStreamsFromSamples(samples, activityStartSec) {
  if (!Array.isArray(samples) || samples.length === 0) return {};

  const time = [], heartrate = [], watts = [], cadence = [];
  const velocity_smooth = [], altitude = [], distance = [], latlng = [];
  let hasHr = false, hasWatts = false, hasCad = false, hasSpeed = false;
  let hasAlt = false, hasDist = false, hasLatlng = false;

  samples.forEach((s, i) => {
    const startSec = _num(s.startTimeInSeconds);
    const t = _num(s.timerDurationInSeconds);
    time.push(t != null ? t : (startSec != null && activityStartSec != null ? startSec - activityStartSec : i));

    const hr = _num(s.heartRate ?? s.heartRateInBeatsPerMinute);
    heartrate.push(hr); if (hr != null) hasHr = true;

    const w = _num(s.powerInWatts ?? s.power);
    watts.push(w); if (w != null) hasWatts = true;

    const cad = _num(s.bikeCadenceInRPM ?? s.directRunCadence ?? s.stepsPerMinute ?? s.runCadence);
    cadence.push(cad); if (cad != null) hasCad = true;

    const spd = _num(s.speedMetersPerSecond ?? s.speed);
    velocity_smooth.push(spd); if (spd != null) hasSpeed = true;

    const alt = _num(s.elevationInMeters ?? s.altitude);
    altitude.push(alt); if (alt != null) hasAlt = true;

    const dist = _num(s.totalDistanceInMeters ?? s.distanceInMeters);
    distance.push(dist); if (dist != null) hasDist = true;

    const lat = _num(s.latitudeInDegree ?? s.latitude);
    const lng = _num(s.longitudeInDegree ?? s.longitude);
    if (lat != null && lng != null) { latlng.push([lat, lng]); hasLatlng = true; }
    else latlng.push(null);
  });

  const streams = { time: { data: time } };
  if (hasHr) streams.heartrate = { data: heartrate };
  if (hasWatts) streams.watts = { data: watts };
  if (hasCad) streams.cadence = { data: cadence };
  if (hasSpeed) streams.velocity_smooth = { data: velocity_smooth };
  if (hasAlt) streams.altitude = { data: altitude };
  if (hasDist) streams.distance = { data: distance };
  if (hasLatlng) streams.latlng = { data: latlng };
  return streams;
}

function computeGarminLapsFromSamples(samples, lapMarkers, activityStartSec, activityEndSec) {
  if (!Array.isArray(lapMarkers) || lapMarkers.length === 0) return [];
  if (!Array.isArray(samples)) samples = [];

  const starts = lapMarkers
    .map((l) => _num(l?.startTimeInSeconds ?? l))
    .filter((v) => v != null)
    .sort((a, b) => a - b);
  if (starts.length === 0) return [];

  // Cumulative distance belongs to the activity, not to a lap window: every
  // sample carries metres since the start. Read it at each lap's boundaries
  // rather than differencing the samples that happen to land inside one.
  //
  // Differencing inside the window was wrong twice. It lost whatever was
  // covered between the previous lap's last sample and this lap's first, and
  // when a lap held a single sample it took that sample's cumulative figure as
  // the lap's own distance — so a lap late in the session reported the whole
  // session so far.
  //
  // A pool swim shows both, which is where this surfaced: the counter ticks
  // once per length, not once per second, so its laps hold few samples and
  // often exactly one. A ride at 1 Hz hid the same bug behind a rounding
  // error.
  const cumulative = samples
    .map((s) => ({ t: _num(s.startTimeInSeconds), d: _num(s.totalDistanceInMeters ?? s.distanceInMeters) }))
    .filter((p) => p.t != null && p.d != null)
    .sort((a, b) => a.t - b.t);

  /** Metres covered by `time`, from the last reading at or before it. */
  const cumAt = (time) => {
    if (!cumulative.length) return null;
    if (!Number.isFinite(time)) return cumulative[cumulative.length - 1].d;
    let best = null;
    for (const p of cumulative) {
      if (p.t > time) break;
      best = p.d;
    }
    // Before the first reading the athlete has covered nothing — which is the
    // honest answer for lap one, not "unknown".
    return best != null ? best : 0;
  };

  return starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : (activityEndSec ?? Infinity);
    const inLap = samples.filter((s) => {
      const t = _num(s.startTimeInSeconds);
      return t != null && t >= start && t < end;
    });

    const hr = inLap.map((s) => _num(s.heartRate ?? s.heartRateInBeatsPerMinute));
    const pw = inLap.map((s) => _num(s.powerInWatts ?? s.power));
    const cd = inLap.map((s) => _num(s.bikeCadenceInRPM ?? s.directRunCadence ?? s.stepsPerMinute ?? s.runCadence));
    const sp = inLap.map((s) => _num(s.speedMetersPerSecond ?? s.speed));
    const from = cumAt(start);
    const to = cumAt(end);
    const lapDistance = (from != null && to != null) ? Math.max(0, to - from) : null;
    const elapsed = Number.isFinite(end) ? Math.round(end - start) : null;

    return {
      lapNumber: i + 1,
      startTime: activityStartSec != null || start != null ? new Date(start * 1000) : null,
      elapsed_time: elapsed,
      moving_time: elapsed,
      distance: lapDistance,
      average_speed: _avg(sp),
      max_speed: _max(sp),
      average_heartrate: _avg(hr) != null ? Math.round(_avg(hr)) : null,
      max_heartrate: _max(hr),
      average_watts: _avg(pw) != null ? Math.round(_avg(pw)) : null,
      max_watts: _max(pw),
      average_cadence: _avg(cd) != null ? Math.round(_avg(cd)) : null,
      max_cadence: _max(cd),
      lactate: null,
    };
  });
}

// Normalise one Garmin Activity Details record (webhook item or pull result)
// into { garminId, summary, streams, laps }.
function parseGarminActivityDetails(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const summary = detail.summary || detail;
  const rawId = detail.activityId || detail.summaryId || summary.activityId || summary.summaryId;
  if (!rawId) return null;
  const garminId = String(rawId).replace(/-detail$/, '');

  const activityStartSec = _num(summary.startTimeInSeconds);
  const durationSec = _num(summary.durationInSeconds);
  const activityEndSec = activityStartSec != null && durationSec != null ? activityStartSec + durationSec : null;

  const samples = Array.isArray(detail.samples) ? detail.samples : [];
  const streams = buildGarminStreamsFromSamples(samples, activityStartSec);
  const laps = computeGarminLapsFromSamples(samples, detail.laps, activityStartSec, activityEndSec);

  return { garminId, summary, streams, laps };
}

const garminTraceRequests = new Map();
const GARMIN_TRACE_RETRY_MS = 24 * 3600 * 1000;

/** Ask Garmin to re-deliver one activity's samples, at most once a day each. */
async function requestGarminTrace(userId, activity) {
  const startSec = Math.floor(new Date(activity?.startDate).getTime() / 1000);
  if (!Number.isFinite(startSec)) return false;
  const key = `${userId}:${activity.garminId}`;
  const now = Date.now();
  if (now - (garminTraceRequests.get(key) || 0) < GARMIN_TRACE_RETRY_MS) return false;
  if (garminTraceRequests.size > 5000) garminTraceRequests.clear();
  garminTraceRequests.set(key, now);

  const user = await User.findById(userId);
  if (!user?.garmin?.accessToken) return false;
  try {
    const tokenData = await getValidGarminToken(user);
    await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/backfill/activityDetails`, {
      headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
      params: {
        summaryStartTimeInSeconds: startSec - 60,
        summaryEndTimeInSeconds: startSec + (Number(activity.elapsedTime) || 0) + 60,
      },
      timeout: 30000,
    });
    return true;
  } catch (e) {
    console.warn(`[Garmin] trace for ${activity.garminId} not re-sent:`, e?.response?.data || e.message);
    return false;
  }
}

/**
 * A details record for a workout we already have must not undo the athlete's
 * work: lactate typed against a lap, or a corrected duration. What is stored
 * wins; the delivery only fills gaps.
 */
function keepStoredGarminEdits(doc, existing) {
  if (!existing?.laps?.length) return doc;
  delete doc.laps;
  for (const field of ['startDate', 'movingTime', 'elapsedTime', 'distance', 'averagePower']) {
    if (existing[field] != null) delete doc[field];
  }
  return doc;
}

// Store parsed details: merge laps + summary onto the GarminActivity (keyed by
// garminId, so it updates the existing summary doc) and upsert the streams.
async function upsertGarminActivityDetails(user, detail) {
  const parsed = parseGarminActivityDetails(detail);
  if (!parsed) return { imported: 0, updated: 0 };
  const { garminId, summary, streams, laps } = parsed;

  // Reuse the summary mapper so a details-only webhook still creates a full doc
  // if the summary push hasn't arrived yet; then attach the computed laps.
  const doc = mapGarminActivityToDoc(user, { ...summary, activityId: garminId });
  if (laps.length) doc.laps = laps;
  // Garmin's summary often has no power for a ride whose laps all do (an
  // indoor Tacx session); lists that read the summary then showed "—".
  if (doc.averagePower == null) {
    const fromLaps = averagePowerFromLaps(laps);
    if (fromLaps != null) doc.averagePower = fromLaps;
    else delete doc.averagePower;
  }

  const existing = await GarminActivity.findOne({ userId: user._id, garminId })
    .select('laps startDate movingTime elapsedTime distance averagePower')
    .lean();
  keepStoredGarminEdits(doc, existing);

  const resUp = await GarminActivity.updateOne(
    { userId: user._id, garminId },
    { $set: doc },
    { upsert: true }
  );

  const streamKeys = Object.keys(streams).filter((k) => k !== 'time');
  if (streamKeys.length > 0) {
    await GarminStream.updateOne(
      { userId: user._id, garminId },
      { $set: { streams, fetchedAt: new Date() } },
      { upsert: true }
    );
  }

  console.log(`Garmin details stored for ${garminId}: ${laps.length} laps, streams [${streamKeys.join(', ')}]`);
  return {
    imported: resUp.upsertedCount > 0 ? 1 : 0,
    updated: resUp.modifiedCount > 0 ? 1 : 0,
  };
}

// POST /api/integrations/garmin/sync
router.post('/garmin/sync', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user || !user.garmin?.accessToken) {
      return res.status(400).json({ error: 'Garmin not connected' });
    }

    // Wellness backfill piggybacks on manual sync so accounts connected before
    // wellness support (or whose callback-time permission check failed) still
    // get sleep/RHR/HRV history. Asked until Garmin has accepted it once. The
    // last delivery says nothing about that: daily pushes keep it fresh while
    // the history before the connection is still missing.
    if (user.garmin?.refreshToken && !user.garmin?.wellnessBackfillAt) {
      triggerGarminWellnessBackfill(user, 30).catch(() => {});
    }

    const { since } = req.body || {};

    let syncResult;
    try {
      syncResult = await fetchGarminActivitiesForSync(user, since);
    } catch (apiErr) {
      console.error('Garmin API error during sync:', apiErr.message);
      // A pull-token error is EXPECTED with Garmin OAuth — Garmin doesn't
      // support synchronous pulls; activities are delivered asynchronously via
      // the Push/Ping webhook. Surface it as a normal "pending" state, not a
      // 502 that reads like a server crash.
      if (apiErr.backfillPending || isGarminPullTokenError(apiErr.message)) {
        return res.json({
          imported: 0,
          updated: 0,
          totalFetched: 0,
          status: 'webhook_pending',
          backfillPending: true,
          backfillChunks: apiErr.backfillChunks || 0,
          message: apiErr.backfillPending
            ? apiErr.message
            : 'Garmin delivers activities to LaChart automatically via webhook, not by direct sync. New activities appear within a few minutes; use Import History for past workouts.',
        });
      }
      return res.status(502).json({
        error: 'Garmin API error',
        message: apiErr.message
      });
    }

    const { activities, backfillPending, backfillChunks, message } = syncResult;
    console.log(`Garmin sync: fetched ${activities.length} activities for user ${user._id}` +
      (backfillPending ? ` (backfill pending, ${backfillChunks} chunks)` : ''));
    const { imported, updated, total } = await upsertGarminActivities(user, activities);
    console.log(`Garmin sync done: imported ${imported}, updated ${updated}, total ${total}`);

    if (imported > 0 || updated > 0) {
      await User.findByIdAndUpdate(user._id, { 'garmin.lastSyncDate': new Date() });
    }
    // Keep the "what is missing" list from offering what this sync just took.
    invalidateActivityStatusCache(user._id);

    if (imported > 0) {
      const body = imported === 1
        ? '1 new activity imported from Garmin.'
        : `${imported} new activities imported from Garmin.`;
      sendNotification(String(user._id), {
        type: 'garmin_import',
        title: 'New training synced 🎉',
        body,
        resourceType: 'garmin',
        pushData: { type: 'garmin_import', activityType: 'garmin' },
      }).catch(() => {});
    }

    res.json({
      imported,
      updated,
      totalFetched: total,
      status: backfillPending ? 'backfill_pending' : 'ok',
      backfillPending: !!backfillPending,
      backfillChunks: backfillChunks || 0,
      message: backfillPending ? message : undefined,
    });
  } catch (err) {
    console.error('Garmin sync error:', err);
    res.status(500).json({
      error: 'Garmin sync failed',
      message: err.message
    });
  }
});

// POST /api/integrations/garmin/sync-history
// OAuth: triggers Garmin backfill API (async delivery via Push/Ping webhook).
// Credentials: pulls full history via garmin-connect library.
router.post('/garmin/sync-history', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user || !user.garmin?.accessToken) {
      return res.status(400).json({ error: 'Garmin not connected' });
    }

    const twoYearsAgo = new Date(Date.now() - 2 * 365 * 24 * 3600 * 1000);

    // OAuth path. Backfill is how Garmin delivers anything older than the
    // short pull window, but it is asynchronous and used to return
    // imported: 0 immediately — so a refused backfill looked exactly like a
    // working import. Pull the window Garmin still serves directly and save
    // those workouts before answering, and say so when the history request
    // itself is refused.
    if (user.garmin.refreshToken) {
      try {
        const tokenData = await getValidGarminToken(user);
        await ensureGarminAthleteId(user, tokenData);
      } catch (healErr) {
        console.warn('[Garmin history] could not refresh token before backfill:', healErr?.message || healErr);
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const startSec = Math.floor(twoYearsAgo.getTime() / 1000);
      const job = triggerGarminBackfillQueued(user, startSec, nowSec);

      const recentPromise = (async () => {
        try {
          const since = new Date(Date.now() - GARMIN_DIRECT_PULL_DAYS * 24 * 3600 * 1000);
          const acts = await getGarminActivities(user, since, { allowBackfill: false, withDetails: true });
          return await upsertGarminActivities(user, acts);
        } catch (pullErr) {
          console.warn('[Garmin history] recent pull skipped:', pullErr?.message || pullErr);
          return { imported: 0, updated: 0 };
        }
      })();

      await Promise.race([
        job.firstSettled || Promise.resolve(),
        new Promise((resolve) => setTimeout(resolve, 12000)),
      ]);
      const recent = await recentPromise;
      const imported = recent.imported || 0;
      const updated = recent.updated || 0;
      if (imported > 0 || updated > 0) {
        invalidateActivityStatusCache(user._id);
        invalidateActivitiesCacheForUser(user._id);
      }

      console.log(`Garmin history backfill: queued ${job.total} chunk(s) (running=${job.running}, requested=${job.requested}, denied=${!!job.denied}); recent pull imported ${imported}, updated ${updated}`);
      const historyFromLabel = job.historyFrom
        ? new Date(job.historyFrom).toISOString().slice(0, 10)
        : null;
      const recentBit = imported > 0
        ? `Saved ${imported} workout${imported === 1 ? '' : 's'} from the last ${GARMIN_DIRECT_PULL_DAYS} days. `
        : '';

      if (job.denied) {
        return res.json({
          imported,
          updated,
          backfillPending: false,
          historyDenied: true,
          status: 'history_denied',
          message:
            `${recentBit}Garmin refused the older history export for this app`
            + (job.denied ? ` (${String(job.denied).slice(0, 180)})` : '')
            + '. Recent workouts can still arrive automatically. Older ones need the historical-data permission on the Garmin app.',
        });
      }

      return res.json({
        imported,
        updated,
        backfillChunks: job.total,
        backfillPending: true,
        maxHistoryDays: job.maxHistoryDays,
        historyLimited: !!job.clampedByKeyLimit,
        historyFrom: historyFromLabel,
        status: 'backfill_started',
        message:
          `${recentBit}Garmin is importing older activity history${historyFromLabel ? ` from ${historyFromLabel}` : ''} ` +
          `(${job.total} request(s) queued). Those arrive in the background over the next minutes — ` +
          'Garmin decides how far back it lets an app reach.' +
          (job.clampedByKeyLimit
            ? ` This import is limited to the last ${job.maxHistoryDays} days.`
            : ''),
      });
    }

    let syncResult;
    try {
      syncResult = await fetchGarminActivitiesForSync(user, twoYearsAgo);
    } catch (apiErr) {
      console.error('Garmin history sync API error:', apiErr.message);
      return res.status(502).json({ error: 'Garmin API error', message: apiErr.message });
    }

    console.log(`Garmin history: fetched ${syncResult.activities.length} activities over 2 years`);
    const { imported, updated, total } = await upsertGarminActivities(user, syncResult.activities);
    await User.findByIdAndUpdate(user._id, { 'garmin.lastSyncDate': new Date() });
    console.log(`Garmin history done: ${imported} imported, ${updated} updated`);
    res.json({ imported, updated, totalFetched: total, status: 'ok' });
  } catch (err) {
    console.error('Garmin history sync error:', err);
    res.status(500).json({ error: 'Garmin history sync failed', message: err.message });
  }
});

/**
 * GET /api/integrations/garmin/activity-status?days=90
 *
 * Garmin counterpart of /strava/activity-status. Note the honest degradation:
 * with plain OAuth, Garmin does not allow a synchronous pull (the Health API
 * pushes instead), so the answer is `pullSupported: false` plus the reason —
 * never a fabricated "nothing missing". Credential-connected accounts do get
 * a real list.
 *
 * Deliberately does NOT fall back to fetchGarminActivitiesForSync: that queues
 * a backfill job, which must not happen every time someone opens Settings.
 */
router.get('/garmin/activity-status', verifyToken, activityStatusCacheMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.garmin?.accessToken) {
      return res.json({
        connected: false,
        pullSupported: false,
        activities: [],
        counts: { imported: 0, importable: 0, total: 0 },
      });
    }

    const days = Math.min(Math.max(Number(req.query.days) || 90, 1), 180);
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);

    // OAuth without a pull token cannot list Garmin's side of the ledger.
    // Never call getGarminActivities with allowBackfill here — that used to
    // queue a short backfill on every Settings open and then 500 because the
    // thrown "sending your activities" error was not treated as pull-unsupported.
    const respondFromLocal = async (message) => {
      const local = await GarminActivity.find({
        userId: userIdMatch(user._id),
        startDate: { $gte: since },
      })
        .select('garminId name sport startDate distance movingTime elapsedTime')
        .sort({ startDate: -1 })
        .limit(200)
        .lean();
      const activities = local.map((d) => ({
        id: String(d.garminId),
        name: d.name,
        sport: d.sport,
        startDate: d.startDate,
        distanceMeters: Number(d.distance) || 0,
        durationSeconds: Number(d.movingTime || d.elapsedTime) || 0,
        state: 'imported',
      }));
      return res.json({
        connected: true,
        pullSupported: false,
        days,
        activities,
        counts: { imported: activities.length, importable: 0, total: activities.length },
        message: message
          || 'Garmin pushes activities to LaChart automatically instead of letting apps list them. '
            + 'New activities appear within minutes; use Import History to recover older ones.',
      });
    };

    if (user.garmin?.refreshToken) {
      // No pull token means every day-window returns InvalidPullTokenException.
      // Walking them anyway is what leaves "Checking…" on the screen.
      if (!garminPullToken()) {
        return respondFromLocal(
          'Garmin does not let LaChart list activities on demand. '
          + 'New sessions arrive via push within a few minutes; use Import History for older ones.'
        );
      }
      try {
        // A 90-day check is 90 sequential Garmin calls and the browser gives
        // up first, which is the "Checking…" that never finishes. Garmin's
        // direct list only covers a short upload window anyway; older
        // workouts are what Import History asks the backfill for.
        const pullDays = Math.min(days, GARMIN_STATUS_PULL_DAYS);
        const pullSince = new Date(Date.now() - pullDays * 24 * 3600 * 1000);
        const remote = await Promise.race([
          getGarminActivities(user, pullSince, { allowBackfill: false }),
          new Promise((_, reject) => {
            setTimeout(() => {
              const err = new Error('Garmin activity list timed out');
              err.pullTimeout = true;
              reject(err);
            }, GARMIN_STATUS_PULL_MS);
          }),
        ]);
        const docs = (remote || []).map((a) => mapGarminActivityToDoc(user, a));
        const local = await GarminActivity.find({
          userId: userIdMatch(user._id),
          startDate: { $gte: since },
        })
          .select('garminId name sport startDate distance movingTime elapsedTime')
          .sort({ startDate: -1 })
          .limit(200)
          .lean();
        const localIds = new Set(local.map((d) => String(d.garminId)));
        const remoteIds = new Set(docs.map((d) => String(d.garminId)));

        const counts = { imported: 0, importable: 0, total: 0 };
        const activities = docs.map((d) => {
          const imported = localIds.has(String(d.garminId));
          if (imported) counts.imported += 1; else counts.importable += 1;
          counts.total += 1;
          return {
            id: String(d.garminId),
            name: d.name,
            sport: d.sport,
            startDate: d.startDate,
            distanceMeters: Number(d.distance) || 0,
            durationSeconds: Number(d.movingTime || d.elapsedTime) || 0,
            state: imported ? 'imported' : 'importable',
          };
        });
        for (const d of local) {
          if (remoteIds.has(String(d.garminId))) continue;
          counts.imported += 1;
          counts.total += 1;
          activities.push({
            id: String(d.garminId),
            name: d.name,
            sport: d.sport,
            startDate: d.startDate,
            distanceMeters: Number(d.distance) || 0,
            durationSeconds: Number(d.movingTime || d.elapsedTime) || 0,
            state: 'imported',
          });
        }
        activities.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
        const shown = activities.slice(0, 200);

        return res.json({
          connected: true,
          pullSupported: true,
          days,
          activities: shown,
          counts,
          truncated: activities.length > 200,
          message: pullDays < days
            ? `Garmin only lets LaChart list about the last ${pullDays} days directly. Workouts already saved are shown below; use Import History for anything older.`
            : null,
        });
      } catch (err) {
        if (err?.pullUnsupported || err?.backfillPending || isGarminPullTokenError(err.message)) {
          return respondFromLocal(err.pullUnsupported ? err.message : undefined);
        }
        // Token/API glitch — still show what we already imported rather than a red 500.
        console.warn('[garmin] activity-status pull failed, falling back to local:', err.message);
        return respondFromLocal(
          'Could not refresh the list from Garmin right now. Showing activities already in LaChart.'
        );
      }
    }

    let remote = [];
    try {
      remote = await getGarminActivities(user, since, { allowBackfill: false });
    } catch (err) {
      if (isGarminPullTokenError(err.message) || err?.pullUnsupported) {
        return respondFromLocal();
      }
      throw err;
    }

    const docs = (remote || []).map((a) => mapGarminActivityToDoc(user, a));
    const local = await GarminActivity.find({
      userId: userIdMatch(user._id),
      garminId: { $in: docs.map((d) => d.garminId) },
    }).select('garminId').lean();
    const importedIds = new Set(local.map((d) => String(d.garminId)));

    const counts = { imported: 0, importable: 0, total: docs.length };
    const activities = docs.map((d) => {
      const imported = importedIds.has(String(d.garminId));
      if (imported) counts.imported += 1; else counts.importable += 1;
      return {
        id: String(d.garminId),
        name: d.name,
        sport: d.sport,
        startDate: d.startDate,
        distanceMeters: Number(d.distance) || 0,
        durationSeconds: Number(d.movingTime || d.elapsedTime) || 0,
        state: imported ? 'imported' : 'importable',
      };
    }).sort((a, b) => new Date(b.startDate) - new Date(a.startDate));

    res.json({ connected: true, pullSupported: true, days, activities, counts });
  } catch (err) {
    console.error('[garmin] activity-status error:', err.message);
    res.status(500).json({ error: 'Could not read the activity list from Garmin', message: err.message });
  }
});

/**
 * POST /api/integrations/garmin/activities/:id/import
 * Body: { days?: number } — how far back to look for the activity.
 *
 * Re-reads the window from Garmin and upserts only the requested activity, so
 * the client can never write an arbitrary payload into the database.
 */
router.post('/garmin/activities/:id/import', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user || !user.garmin?.accessToken) {
      return res.status(400).json({ error: 'Garmin not connected' });
    }

    const garminId = String(req.params.id || '').trim();
    if (!garminId) return res.status(400).json({ error: 'Invalid activity id' });

    const days = Math.min(Math.max(Number(req.body?.days) || 90, 1), 180);
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);

    let remote = [];
    try {
      remote = await getGarminActivities(user, since);
    } catch (err) {
      if (isGarminPullTokenError(err.message)) {
        return res.status(409).json({
          error: 'Garmin does not allow LaChart to pull single activities',
          message: 'Use Import History — Garmin delivers those activities to LaChart in the background.',
        });
      }
      throw err;
    }

    const match = (remote || []).find((a) => mapGarminActivityToDoc(user, a).garminId === garminId);
    if (!match) {
      return res.status(404).json({ error: 'That activity is no longer in the Garmin window we can read.' });
    }

    const { imported, updated } = await upsertGarminActivities(user, [match]);
    await User.findByIdAndUpdate(user._id, { 'garmin.lastSyncDate': new Date() });
    invalidateActivityStatusCache(user._id);

    res.json({ imported, updated });
  } catch (err) {
    console.error('[garmin] single activity import error:', err.message);
    res.status(500).json({ error: 'Import failed', message: err.message });
  }
});

// POST /api/integrations/garmin/auto-sync
router.post('/garmin/auto-sync', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user || !user.garmin?.accessToken) {
      return res.status(400).json({ error: 'Garmin not connected' });
    }

    if (!user.garmin?.autoSync) {
      return res.json({ imported: 0, updated: 0, message: 'Auto-sync is disabled' });
    }
    
    // Use lastSyncDate if available
    let since = null;
    if (user.garmin?.lastSyncDate) {
      since = user.garmin.lastSyncDate;
    } else {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      since = sevenDaysAgo;
    }
    
    const syncResult = await fetchGarminActivitiesForSync(user, since);
    const { imported, updated } = await upsertGarminActivities(user, syncResult.activities);
    console.log(`Garmin auto-sync completed: ${imported} imported, ${updated} updated` +
      (syncResult.backfillPending ? ` (backfill pending)` : ''));
    res.json({
      imported,
      updated,
      backfillPending: !!syncResult.backfillPending,
      message: syncResult.message || undefined,
    });
  } catch (error) {
    console.error('Garmin auto-sync error:', error);
    res.json({ imported: 0, updated: 0, error: error.message });
  }
});

// PUT /api/integrations/garmin/auto-sync
router.put('/garmin/auto-sync', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { autoSync } = req.body;
    
    if (typeof autoSync !== 'boolean') {
      return res.status(400).json({ error: 'autoSync must be a boolean' });
    }

    const updateData = {
      'garmin.autoSync': autoSync
    };

    if (!user.garmin) {
      updateData.garmin = {
        autoSync: autoSync
      };
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.userId,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updatedUser) {
      return res.status(404).json({ error: 'User not found after update' });
    }

    const verifyUser = await User.findById(req.user.userId);
    res.json({ 
      success: true, 
      autoSync: verifyUser.garmin?.autoSync || false,
      message: `Auto-sync ${autoSync ? 'enabled' : 'disabled'}` 
    });
  } catch (error) {
    console.error('Error updating Garmin auto-sync setting:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/integrations/garmin/workout-inspect?workoutId=123
 *
 * What Garmin actually KEPT, as opposed to what we sent. Read-only, and scoped
 * to the caller's own Garmin account by verifyToken — there is no parameter for
 * reading somebody else's.
 *
 * It exists because Garmin accepts a workout body and silently ignores parts of
 * it: nested `WorkoutRepeatStep.steps` were dropped once, with a 200 back and a
 * main set missing on the watch, and nothing in the response said so. The only
 * way to tell a successful write from an accepted-and-discarded one is to read
 * the workout back, so a push is never again called verified on the strength of
 * its status code.
 *
 * Note the asymmetry it is meant to settle: a workout is CREATED at
 * /workoutportal/workout/v2 and UPDATED at /training-api/workout/v2/{id} — two
 * different API families, one payload shape, and no test over the update path.
 */
router.get('/garmin/workout-inspect', verifyToken, async (req, res) => {
  try {
    const workoutId = String(req.query.workoutId || '').trim();
    if (!/^\d+$/.test(workoutId)) {
      return res.status(400).json({ error: 'workoutId must be the numeric Garmin id' });
    }
    const user = await User.findById(req.user.userId).select('garmin').lean();
    if (!user?.garmin?.accessToken) return res.status(400).json({ error: 'Garmin not connected' });

    let tokenData;
    try {
      tokenData = await getValidGarminToken(user);
    } catch (e) {
      return res.status(400).json({ error: `Token refresh failed: ${e.message}` });
    }

    const base = (process.env.GARMIN_API_BASE_URL || 'https://apis.garmin.com').replace(/\/$/, '');
    let stored;
    try {
      const r = await axios.get(`${base}/training-api/workout/v2/${workoutId}`, {
        headers: { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` },
        timeout: 20000,
      });
      stored = r.data;
    } catch (e) {
      return res.status(e.response?.status || 502).json({
        error: 'Garmin would not return the workout',
        status: e.response?.status || null,
        body: e.response?.data || e.message,
      });
    }

    // Steps can sit on the workout (V1) or under a segment (V2). Which of the
    // two came back is itself the answer to "did the update keep our steps".
    const topLevel = Array.isArray(stored?.steps) ? stored.steps : [];
    const segments = Array.isArray(stored?.segments) ? stored.segments : [];
    const segmentSteps = segments.flatMap((sg) => (Array.isArray(sg?.steps) ? sg.steps : []));
    const steps = segmentSteps.length ? segmentSteps : topLevel;

    const timeSecs = steps
      .filter((st) => st.durationType === 'TIME')
      .reduce((a, st) => a + (Number(st.durationValue) || 0), 0);

    res.json({
      workoutId,
      workoutName: stored?.workoutName ?? null,
      sport: stored?.sport ?? null,
      stepsLiveOn: segmentSteps.length ? 'segments[].steps' : (topLevel.length ? 'steps' : 'nowhere'),
      stepCount: steps.length,
      segmentCount: segments.length,
      withoutATarget: steps.filter((st) => !st.targetType || st.targetType === 'OPEN').length,
      distanceSteps: steps.filter((st) => st.durationType === 'DISTANCE').length,
      timeStepSeconds: timeSecs,
      steps: steps.map((st) => ({
        stepOrder: st.stepOrder,
        type: st.type,
        intensity: st.intensity,
        durationType: st.durationType,
        durationValue: st.durationValue,
        targetType: st.targetType,
        targetValueLow: st.targetValueLow,
        targetValueHigh: st.targetValueHigh,
      })),
      raw: req.query.raw === '1' ? stored : undefined,
    });
  } catch (error) {
    console.error('[garmin/workout-inspect]', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/integrations/garmin/status — connection + sync health for Settings card
router.get('/garmin/status', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('garmin integrationAlerts').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const g = user.garmin || {};
    const connected = !!g.accessToken;
    res.json({
      connected,
      // Garmin revoked us and nothing new is arriving. The card turns this into
      // a visible "Reconnect" prompt instead of an unexplained empty calendar.
      ...reconnectState(user, 'garmin'),
      autoSync: g.autoSync !== undefined ? !!g.autoSync : false,
      lastSyncDate: g.lastSyncDate || null,
      athleteId: g.athleteId || null,
      method: g.refreshToken ? 'oauth' : (g.accessToken ? 'credentials' : null),
      permissions: g.permissions || null,
      // When Garmin last delivered data for this user via Push/Ping. null +
      // pending backfill = webhook not configured or deliveries don't match
      // this user (check server logs for "[Garmin webhook] DROPPED").
      webhookLastEventAt: g.webhookLastEventAt || null,
      // Live state of the background backfill queue (chunks requested/failed).
      backfillJob: garminBackfillJobs.get(String(req.user.userId)) || null,
    });
  } catch (error) {
    console.error('Garmin status error:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/integrations/garmin/test-connection
// Validates the stored Garmin token by calling the Wellness user-id endpoint.
// Returns { ok: true, athleteId } or { ok: false, error, status }.
router.get('/garmin/test-connection', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user?.garmin?.accessToken) {
      return res.json({ ok: false, error: 'Garmin not connected' });
    }

    // OAuth path
    if (user.garmin.refreshToken) {
      let tokenData;
      try {
        tokenData = await getValidGarminToken(user);
      } catch (tokenErr) {
        return res.json({ ok: false, error: `Token refresh failed: ${tokenErr.message}` });
      }

      const authHeader = { Authorization: `${tokenData.tokenType} ${tokenData.accessToken}` };

      // 1. Test user/id (basic connectivity)
      let userIdResult = { ok: false, status: null, body: null };
      try {
        const r = await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/user/id`, {
          headers: authHeader, timeout: 15000
        });
        userIdResult = { ok: true, status: r.status, body: r.data };
      } catch (e) {
        userIdResult = {
          ok: false,
          status: e.response?.status || null,
          body: e.response?.data || e.message
        };
      }

      // 2. Check user permissions — shows exactly what this token is allowed to pull
      let permissionsResult = { ok: false, status: null, permissions: null };
      try {
        const r = await axios.get(`${getGarminWellnessApiBaseUrl()}/rest/user/permissions`, {
          headers: authHeader, timeout: 15000
        });
        permissionsResult = { ok: true, status: r.status, permissions: r.data };
        console.log('Garmin user permissions:', JSON.stringify(r.data));
      } catch (e) {
        permissionsResult = {
          ok: false,
          status: e.response?.status || null,
          body: e.response?.data || e.message
        };
      }

      // 3. Test activities endpoint — must send BOTH params, max window = 86400s (1 day)
      const activitiesUrl = `${getGarminWellnessApiBaseUrl()}/rest/activities`;
      const nowSec = Math.floor(Date.now() / 1000);
      let activitiesResult = { ok: false, status: null, body: null };
      try {
        const r = await axios.get(activitiesUrl, {
          headers: authHeader,
          params: withGarminPullToken({
            uploadStartTimeInSeconds: nowSec - 86400,
            uploadEndTimeInSeconds: nowSec
          }),
          timeout: 15000
        });
        const count = Array.isArray(r.data) ? r.data.length
          : Array.isArray(r.data?.activities) ? r.data.activities.length : 0;
        activitiesResult = { ok: true, status: r.status, count };
      } catch (e) {
        activitiesResult = {
          ok: false,
          status: e.response?.status || null,
          body: e.response?.data || e.message
        };
      }

      return res.json({
        ok: userIdResult.ok && activitiesResult.ok,
        method: 'oauth',
        athleteId: userIdResult.body?.userId || userIdResult.body?.id || null,
        userIdEndpoint: userIdResult,
        permissionsEndpoint: permissionsResult,
        activitiesEndpoint: { url: activitiesUrl, ...activitiesResult }
      });
    }

    // Username/password path — just check the token format
    try {
      const creds = Buffer.from(user.garmin.accessToken, 'base64').toString('utf-8');
      const [u] = creds.split(':');
      return res.json({ ok: !!u, athleteId: u || null, method: 'username_password', note: 'Credential format OK — login tested on next sync' });
    } catch {
      return res.json({ ok: false, error: 'Invalid credential format', method: 'username_password' });
    }
  } catch (err) {
    console.error('Garmin test-connection error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * Activities from the last N days where field lactate is still missing on at
 * least one lap, or where laps are not loaded yet — the feed behind the Field
 * Lactate panel.
 *
 * Strava AND Garmin, on identical terms. This read StravaActivity alone, so an
 * athlete whose watch talks to Garmin and not Strava opened the panel to
 * "Strava not connected" and an empty list, with no way to put a lap value
 * against a ride the app already held. Garmin laps carry the same field names
 * the lap readers below already fall back through, and the calendar has
 * addressed Garmin sessions as `garmin-<id>` for as long as it has addressed
 * Strava ones as `strava-<id>`.
 *
 * GET /api/integrations/pending-lactate?days=14&athleteId=...
 */

/** How many laps of this activity still have no blood value against them. */
function lapsMissingLactate(laps) {
  if (!Array.isArray(laps) || laps.length === 0) {
    // No laps cached yet is a reason to offer the activity, not to skip it —
    // opening it is what loads them.
    return { needed: true, missing: null };
  }
  let missing = 0;
  for (const l of laps) {
    const v = l.lactate;
    if (v == null || v === '') missing += 1;
  }
  return { needed: missing > 0, missing };
}

/** One activity in the shape the panel scores and renders, whichever service it came from. */
function toPendingLactateRow(a, source, athleteIdParam) {
  const laps = Array.isArray(a.laps) ? a.laps : [];
  const { needed, missing } = lapsMissingLactate(laps);
  if (!needed) return null;

  const externalId = source === 'garmin' ? a.garminId : a.stravaId;
  const openPath = athleteIdParam
    ? `/training-calendar/${athleteIdParam}/${source}-${externalId}`
    : `/training-calendar/${source}-${externalId}`;

  // Intensity signals for the client-side "Intervals?" / "Likely test" scoring.
  const lapHrs = laps
    .map(l => l.avgHeartRate ?? l.avg_heart_rate ?? l.average_heartrate ?? l.averageHeartRate ?? 0)
    .filter(v => Number(v) > 0).map(Number);
  const lapTimes = laps.map(lapDurationSeconds).filter(v => v > 0);
  const arrAvg = arr => arr.reduce((s2, v) => s2 + v, 0) / arr.length;

  return {
    _id: a._id,
    source,
    // Both ids travel: the panel keys rows off stravaId today, and a row that
    // answered null there would collide with every other Garmin row.
    stravaId: source === 'strava' ? a.stravaId : null,
    garminId: source === 'garmin' ? a.garminId : null,
    externalId: String(externalId ?? ''),
    name: a.titleManual || a.name || 'Activity',
    sport: a.sport,
    startDate: a.startDate,
    lapCount: laps.length,
    missingLactateCount: missing,
    openPath,
    avgHr: lapHrs.length ? Math.round(arrAvg(lapHrs)) : null,
    maxHr: lapHrs.length ? Math.max(...lapHrs) : null,
    // The ride's own average when it has one, else the laps weighted by
    // length — a plain mean of lap averages read 234 W for a 247 W ride.
    avgWatts: (() => {
      const own = Number(a.averagePower) > 0 ? Number(a.averagePower) : averagePowerFromLaps(laps);
      return own != null ? Math.round(own) : null;
    })(),
    // Shared with the activities list, so the "Intervals?" badge here and the
    // dashboard's admission rule can't disagree about what "structured" means.
    lapDurationCv: lapDurationCv(lapTimes),
    movingTime: a.movingTime || a.moving_time || null,
    distance: a.distance || null,
  };
}

/**
 * The same ride, twice.
 *
 * A Garmin watch that also pushes to Strava puts one session in both
 * collections, and offering it twice would be the training-log duplicate bug
 * again in a smaller window. Sessions starting within five minutes of each
 * other are the same session; the copy with more laps wins, because laps are
 * the entire point of this panel.
 */
const PENDING_SAME_SESSION_MS = 5 * 60 * 1000;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const MAX_TZ_OFFSET_MS = 14 * 60 * 60 * 1000;
const TZ_OFFSET_SLACK_MS = 3 * 60 * 1000;

function pendingSportBucket(sport) {
  const s = String(sport || '').toLowerCase();
  if (s.includes('ride') || s.includes('bike') || s.includes('cycl')) return 'bike';
  if (s.includes('run')) return 'run';
  if (s.includes('swim')) return 'swim';
  return s || 'other';
}

/**
 * Strava's startDate is the athlete's wall clock written as if it were UTC;
 * Garmin's is real UTC. So one ride sits a whole time-zone offset apart in
 * the two collections — an hour in Prague, five or six on the Florida coast —
 * and the five-minute window above never saw the pair (2026-11: every ride of
 * a race week listed twice). Across services, an offset that is a whole
 * number of quarter hours, with the same sport and the same length, is one
 * session. Within one service clocks agree, so this never joins two rows from
 * the same source.
 */
function samePendingSession(a, b) {
  const ta = a.startDate ? new Date(a.startDate).getTime() : NaN;
  const tb = b.startDate ? new Date(b.startDate).getTime() : NaN;
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return false;
  const dt = Math.abs(ta - tb);
  if (dt <= PENDING_SAME_SESSION_MS) return true;
  if (a.source === b.source || dt > MAX_TZ_OFFSET_MS) return false;
  const offBy = dt % QUARTER_HOUR_MS;
  if (Math.min(offBy, QUARTER_HOUR_MS - offBy) > TZ_OFFSET_SLACK_MS) return false;
  if (pendingSportBucket(a.sport) !== pendingSportBucket(b.sport)) return false;
  const da = Number(a.movingTime) || 0;
  const db = Number(b.movingTime) || 0;
  if (!da || !db) return false;
  return Math.abs(da - db) <= Math.max(180, 0.1 * Math.max(da, db));
}

function dedupePendingLactate(rows) {
  const kept = [];
  for (const row of rows) {
    const twin = kept.find((k) => samePendingSession(k, row)) || null;
    if (!twin) { kept.push(row); continue; }
    if ((row.lapCount || 0) > (twin.lapCount || 0)) kept[kept.indexOf(twin)] = row;
  }
  return kept;
}

async function handlePendingLactate(req, res) {
  try {
    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) {
      return res.status(resolved.status).json({ error: resolved.error });
    }
    const { targetUserId } = resolved;
    const userId = req.user.userId;

    const days = Math.min(30, Math.max(1, parseInt(req.query.days, 10) || 14));
    const since = new Date(Date.now() - days * 86400000);
    const where = { userId: userIdMatch(targetUserId), startDate: { $gte: since } };

    const [stravaRows, garminRows] = await Promise.all([
      StravaActivity.find(where)
        .sort({ startDate: -1 })
        .limit(150)
        .select('_id stravaId name titleManual sport startDate laps movingTime elapsedTime distance averagePower')
        .lean(),
      GarminActivity.find(where)
        .sort({ startDate: -1 })
        .limit(150)
        .select('_id garminId name titleManual sport startDate laps movingTime elapsedTime distance averagePower')
        .lean(),
    ]);

    const coachViewingAthlete =
      req.query.athleteId && String(req.query.athleteId) !== String(userId);
    const athleteIdParam = coachViewingAthlete ? req.query.athleteId : null;

    const activities = dedupePendingLactate(
      [
        ...stravaRows.map(a => toPendingLactateRow(a, 'strava', athleteIdParam)),
        ...garminRows.map(a => toPendingLactateRow(a, 'garmin', athleteIdParam)),
      ]
        .filter(Boolean)
        // Newest first across both services — the panel re-sorts by score, but
        // the 30-row cut has to be taken on one merged list or whichever
        // service happens to be second loses every slot.
        .sort((a, b) => new Date(b.startDate) - new Date(a.startDate)),
    ).slice(0, 30);

    return res.json({ activities, days });
  } catch (error) {
    console.error('[integrations] pending-lactate:', error);
    return res.status(500).json({ error: error.message || 'Server error' });
  }
}

router.get('/pending-lactate', verifyToken, handlePendingLactate);
// The old name, kept so a tab that has not reloaded through a deploy keeps
// working. It was never Strava-only in anything but its path.
router.get('/strava/pending-lactate', verifyToken, handlePendingLactate);

/**
 * Sync Strava activity → Training model and return training JSON for TrainingForm (field lactate).
 * POST /api/integrations/strava/training-for-lactate-form?athleteId=...
 * Body: { stravaActivityId: "<Mongo StravaActivity _id>" }
 */
router.post('/strava/training-for-lactate-form', verifyToken, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const activityId = req.body?.stravaActivityId;
    if (!activityId || !mongoose.Types.ObjectId.isValid(String(activityId))) {
      return res.status(400).json({ error: 'Invalid stravaActivityId' });
    }

    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) {
      return res.status(resolved.status).json({ error: resolved.error });
    }
    const { targetUserId } = resolved;
    const targetStr = targetUserId.toString();

    const activity = await StravaActivity.findOne({
      _id: activityId,
      userId: targetStr,
    }).lean();

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    let lapsForSync = Array.isArray(activity.laps) ? activity.laps : [];
    // List/sync often stores activities without laps; TrainingForm needs intervals from laps.
    if (!lapsForSync.length && activity.stravaId) {
      const targetUser =
        String(targetUserId) === String(resolved.user._id)
          ? resolved.user
          : await User.findById(targetUserId);
      if (!targetUser) {
        return res.status(404).json({ error: 'Athlete not found' });
      }
      let token = await getValidStravaToken(targetUser);
      if (!token) {
        return res.status(400).json({
          error: 'Strava not connected or token invalid',
          message:
            String(targetUserId) === String(resolved.user._id)
              ? 'Your Strava account is not connected or token expired. Please reconnect in Settings.'
              : "The athlete's Strava account is not connected or token expired. Please ask them to reconnect.",
        });
      }
      const fetchLaps = async (authToken) => {
        const lapsResp = await axios.get(
          `https://www.strava.com/api/v3/activities/${activity.stravaId}/laps`,
          { headers: { Authorization: `Bearer ${authToken}` }, timeout: 30000 }
        );
        let apiLaps = lapsResp.data || [];
        if (!Array.isArray(apiLaps)) apiLaps = [];
        return apiLaps.map((lap) => ({
          ...lap,
          startTime: lap.startTime || lap.start_date,
        }));
      };
      try {
        lapsForSync = await fetchLaps(token);
      } catch (apiError) {
        if (apiError.response?.status === 401) {
          const refreshedTargetUser = await User.findById(targetUserId);
          token = refreshedTargetUser ? await getValidStravaToken(refreshedTargetUser) : null;
          if (token) {
            try {
              lapsForSync = await fetchLaps(token);
            } catch (retryError) {
              console.error(
                '[integrations] training-for-lactate-form laps after refresh:',
                retryError.response?.data || retryError.message
              );
            }
          }
        } else {
          console.error(
            '[integrations] training-for-lactate-form laps:',
            apiError.response?.data || apiError.message
          );
        }
      }
      if (lapsForSync.length > 0) {
        try {
          await StravaActivity.updateOne(
            { _id: activity._id, userId: targetStr },
            { $set: { laps: lapsForSync } }
          );
        } catch (persistErr) {
          console.warn('[integrations] training-for-lactate-form: could not persist laps', persistErr.message);
        }
      }
    }

    const activityDurationSec = Math.round(activity.elapsedTime || activity.movingTime || 0);
    if (!lapsForSync.length && !activityDurationSec) {
      return res.status(400).json({
        error: 'no_laps',
        message:
          'No laps and no activity duration for this workout. Open the activity in the calendar once or reconnect Strava.',
      });
    }

    const activityData = {
      ...activity,
      name: activity.name,
      titleManual: activity.titleManual,
      description: activity.description,
      sport: activity.sport,
      startDate: activity.startDate,
      elapsedTime: activity.elapsedTime,
      movingTime: activity.movingTime,
      laps: lapsForSync,
    };

    const synced = await TrainingAbl.syncTrainingFromSource('strava', activityData, targetStr, {
      useAllStravaLapsForLactate: true,
    });
    let training = null;
    if (synced && synced._id) {
      training = await Training.findById(synced._id).lean();
    }
    if (!training) {
      training = await Training.findOne({
        athleteId: targetStr,
        sourceStravaActivityId: String(activity._id),
      }).lean();
    }
    if (!training) {
      return res.status(500).json({ error: 'Could not prepare training for this activity' });
    }

    // Filter laps to exactly match what syncTrainingFromSource used for results,
    // so the chart bars align 1-to-1 with table rows.
    const getLapDur = (lap) => {
      const t = lap.moving_time ?? lap.movingTime ?? lap.elapsed_time ?? lap.elapsedTime ?? lap.duration ?? 0;
      return typeof t === 'number' ? t : parseFloat(t) || 0;
    };
    const filteredLapsForChart = lapsForSync.filter((lap) => {
      const dur = getLapDur(lap);
      if (dur <= 0) return false;                                               // zero-duration
      if (dur < 10) return false;                                               // micro-lap / GPS artefact
      if (activityDurationSec > 0 && dur >= activityDurationSec * 0.95) return false; // full-activity single lap
      return true;
    });

    return res.json({ training, laps: filteredLapsForChart });
  } catch (error) {
    console.error('[integrations] training-for-lactate-form:', error);
    return res.status(500).json({ error: error.message || 'Server error' });
  }
});

// ── Similar activities (for Compare tab) ─────────────────────────────────────
// GET /api/integrations/activities/similar
// Must be declared BEFORE /activities to avoid the :id wildcard catching it.

const SIMILAR_TITLE_STOPWORDS = new Set([
  'morning', 'evening', 'afternoon', 'night', 'midday',
  'ride', 'run', 'swim', 'bike', 'cycling', 'running', 'swimming',
  'training', 'workout', 'session', 'activity', 'indoor', 'outdoor',
  'easy', 'long', 'hard', 'short', 'recovery', 'active', 'rest',
  'virtual', 'zwift', 'trainer', 'commute', 'lunch',
]);

function distinctiveTitleTokens(title) {
  return String(title || '').toLowerCase()
    .replace(/[·\-_,/;:!?@#()]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/gi, ''))
    .filter((t) => t.length >= 3 && !SIMILAR_TITLE_STOPWORDS.has(t));
}

function buildTitleOrConditions(title, titleKeywords) {
  const or = [];
  const addRegex = (field, pattern) => { or.push({ [field]: pattern }); };

  const keywordList = String(titleKeywords || '').split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);

  const tokens = keywordList.length > 0 ? keywordList : distinctiveTitleTokens(title);
  const raw = String(title || '').trim();

  if (raw) {
    const esc = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fullRegex = new RegExp(esc, 'i');
    ['titleManual', 'titleAuto', 'title', 'name'].forEach((f) => addRegex(f, fullRegex));
  }

  tokens.forEach((tok) => {
    const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = new RegExp(esc, 'i');
    ['titleManual', 'titleAuto', 'title', 'name'].forEach((f) => addRegex(f, r));
  });

  return or;
}

function similarSportQuery(sport) {
  const s = String(sport || '').toLowerCase();
  if (/bike|cycling|ride/.test(s)) return { $in: ['bike', 'cycling', 'ride', 'Bike', 'Ride', 'Cycling', 'VirtualRide', 'virtualride'] };
  if (/run/.test(s)) return { $in: ['run', 'running', 'Run', 'Running', 'TrailRun', 'trailrun'] };
  if (/swim/.test(s)) return { $in: ['swim', 'swimming', 'Swim', 'Swimming'] };
  return sport;
}

// GET /api/integrations/activities/titles?sport=bike&athleteId=...
// The names the athlete has used, for the suggestions under the title field.
router.get('/activities/titles', verifyToken, async (req, res) => {
  try {
    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) return res.status(resolved.status).json({ error: resolved.error });
    const owner = userIdMatch(resolved.targetUserId);
    const sport = req.query.sport ? similarSportQuery(String(req.query.sport)) : null;
    const models = {
      strava: StravaActivity,
      garmin: GarminActivity,
      watch: require('../models/WatchActivity'),
      fit: require('../models/fitTraining'),
      regular: Training,
    };
    const lists = await Promise.all(Object.entries(models).map(([source, Model]) => (
      Model.aggregate(usedTitlesPipeline(source, owner, sport)).option({ maxTimeMS: 8000 }))));
    return res.json(mergeUsedTitles(lists));
  } catch (error) {
    console.error('[integrations] activity titles:', error);
    return res.status(500).json({ error: error.message || 'Server error' });
  }
});

router.get('/activities/similar', verifyToken, async (req, res) => {
  try {
    const {
      title, titleKeywords, category, sport, lactate, excludeId,
      duration, distance, lapCount, structure,
      limit = 40,
    } = req.query;
    const limitNum = Math.min(parseInt(limit, 10) || 40, 100);
    const wantStructure = structure === '1' || structure === 'true';

    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) return res.status(resolved.status).json({ error: resolved.error });
    const { targetUserId } = resolved;

    const orConditions = buildTitleOrConditions(title, titleKeywords);
    if (category) orConditions.push({ category });
    if (lactate != null && !isNaN(parseFloat(lactate))) {
      const la = parseFloat(lactate);
      orConditions.push({ lactate: { $gte: la - 1.5, $lte: la + 1.5, $gt: 0 } });
    }

    const hasMetaSearch = orConditions.length > 0;
    const hasStructureSearch = wantStructure && (parseFloat(duration) > 0 || parseFloat(distance) > 0);

    if (!hasMetaSearch && !hasStructureSearch) {
      return res.json([]);
    }

    const FitTraining = require('../models/fitTraining');
    const uid = targetUserId.toString();

    const queryJobs = [];

    // Garmin sessions are compared too — an athlete on Garmin alone used to
    // get an empty Compare tab. The same ride synced from both providers
    // comes back twice here; the client collapses those pairs.
    if (hasMetaSearch) {
      const stravaFilter = { userId: uid, $or: orConditions };
      if (sport) stravaFilter.sport = similarSportQuery(sport);
      applySimilarExcludeId(stravaFilter, excludeId, 'strava');

      const garminFilter = { userId: uid, $or: orConditions };
      if (sport) garminFilter.sport = similarSportQuery(sport);
      applySimilarExcludeId(garminFilter, excludeId, 'garmin');

      const fitFilter = { athleteId: uid, $or: orConditions };
      if (sport) fitFilter.sport = similarSportQuery(sport);
      applySimilarExcludeId(fitFilter, excludeId, 'fit');

      const trainingFilter = { athleteId: uid, $or: orConditions.filter((c) => c.title || c.category) };
      if (sport) trainingFilter.sport = similarSportQuery(sport);
      applySimilarExcludeId(trainingFilter, excludeId, 'regular');

      queryJobs.push(
        { promise: StravaActivity.find(stravaFilter).sort({ startDate: -1 }).limit(limitNum).select(SIMILAR_SELECT.strava).lean(), source: 'strava' },
        { promise: GarminActivity.find(garminFilter).sort({ startDate: -1 }).limit(limitNum).select(SIMILAR_SELECT.garmin).lean(), source: 'garmin' },
        { promise: FitTraining.find(fitFilter).sort({ timestamp: -1 }).limit(limitNum).select(SIMILAR_SELECT.fit).lean(), source: 'fit' },
        trainingFilter.$or?.length
          ? { promise: Training.find(trainingFilter).sort({ date: -1 }).limit(limitNum).select(SIMILAR_SELECT.regular).lean(), source: 'regular' }
          : null,
      );
    }

    if (hasStructureSearch) {
      const stravaStruct = buildStructureFilter({ userId: uid }, duration, distance, lapCount, 'strava');
      const garminStruct = buildStructureFilter({ userId: uid }, duration, distance, lapCount, 'garmin');
      const fitStruct = buildStructureFilter({ athleteId: uid }, duration, distance, lapCount, 'fit');
      if (sport) {
        stravaStruct.sport = similarSportQuery(sport);
        garminStruct.sport = similarSportQuery(sport);
        fitStruct.sport = similarSportQuery(sport);
      }
      applySimilarExcludeId(stravaStruct, excludeId, 'strava');
      applySimilarExcludeId(garminStruct, excludeId, 'garmin');
      applySimilarExcludeId(fitStruct, excludeId, 'fit');

      queryJobs.push(
        { promise: StravaActivity.find(stravaStruct).sort({ startDate: -1 }).limit(limitNum).select(SIMILAR_SELECT.strava).lean(), source: 'strava' },
        { promise: GarminActivity.find(garminStruct).sort({ startDate: -1 }).limit(limitNum).select(SIMILAR_SELECT.garmin).lean(), source: 'garmin' },
        { promise: FitTraining.find(fitStruct).sort({ timestamp: -1 }).limit(limitNum).select(SIMILAR_SELECT.fit).lean(), source: 'fit' },
      );
    }

    const batches = await Promise.all(queryJobs.filter(Boolean).map((j) => j.promise));
    const seen = new Set();
    const unified = [];

    batches.forEach((batch, i) => {
      const source = queryJobs.filter(Boolean)[i].source;
      (Array.isArray(batch) ? batch : []).forEach((a) => {
        const norm = normalizeSimilarActivity(a, source);
        if (seen.has(norm.id)) return;
        seen.add(norm.id);
        unified.push(norm);
      });
    });

    unified.sort((a, b) => new Date(b.date) - new Date(a.date));
    return res.json(unified.slice(0, limitNum));
  } catch (err) {
    console.error('[integrations] similar activities:', err);
    return res.status(500).json({ error: err.message || 'Server error' });
  }
});

// List normalized activities
router.get('/activities', verifyToken, activitiesCacheMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const requesterRole = String(user.role || '').toLowerCase();
    const isCoachLikeActivities = ['coach', 'tester', 'testing', 'admin'].includes(requesterRole) ||
      (user.admin === true && requesterRole !== 'athlete');

    // Determine which userId to use
    let targetUserId = userId;
    if (req.query.athleteId) {
      // If query parameter is provided, validate access
      if (isCoachLikeActivities) {
        // Coach / tester / admin: own or linked athletes' activities
        if (req.query.athleteId === userId.toString()) {
          targetUserId = userId;
        } else {
          const athlete = await User.findById(req.query.athleteId);
          if (!athlete) {
            return res.status(404).json({ error: 'Athlete not found' });
          }
          // Admin can access any athlete; coaches/testers must be linked
          if (requesterRole !== 'admin' && !athleteHasCoachUser(athlete, userId)) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetUserId = req.query.athleteId;
        }
      } else if (requesterRole === 'athlete') {
        if (req.query.athleteId !== userId.toString()) {
          return res.status(403).json({ error: 'You are not authorized to view these activities' });
        }
        targetUserId = userId;
      }
    } else if (requesterRole === 'athlete') {
      targetUserId = userId;
    }

    // IMPORTANT: Keep this payload small for dashboard/calendar list views.
    // Full lap/raw data belongs on detail endpoints; list payloads are often thousands of rows.
    const isHRTestPlan = req.query.hrTestPlan === 'true';
    const summaryOnly = req.query.summaryOnly === 'true';
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const maxLimit = isHRTestPlan ? 5000 : 2000;
    const activityLimit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(requestedLimit, maxLimit))
      : (isHRTestPlan ? 5000 : 1000);
    const requestedFrom = req.query.from ? new Date(req.query.from) : null;
    const requestedTo = req.query.to ? new Date(req.query.to) : null;
    let dateCutoff = requestedFrom && !Number.isNaN(requestedFrom.getTime())
      ? requestedFrom
      : isHRTestPlan
      ? new Date(Date.now() - (180 * 24 * 60 * 60 * 1000)) // 180 days for HR test plan
      : (() => {
          const twoYearsAgo = new Date();
          twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
          return twoYearsAgo;
        })();

    // Free plan sees only the last 30 days of history — full calendar history
    // and the training-load charts that depend on it are a Pro feature. The
    // cap follows the REQUESTER's plan, so a (premium) coach viewing an athlete
    // still gets full history. resolveUserPlan returns a non-'free' plan for any
    // bypass (admin / SUBSCRIPTION_ENABLED off / manual premium / real sub).
    try {
      const { user: requester, plan } = await resolveUserPlan(req);
      // An athlete whose coach pays for them keeps full history too.
      const coveredByCoach = plan === 'free'
        && (await resolveCoachedAccess(requester)).active;
      if (plan === 'free' && !coveredByCoach) {
        const thirtyDaysAgo = new Date(Date.now() - (30 * 24 * 60 * 60 * 1000));
        if (dateCutoff < thirtyDaysAgo) dateCutoff = thirtyDaysAgo;
      }
    } catch (planErr) {
      console.warn('[activities] plan resolve failed, not capping history:', planErr.message);
    }

    const dateFilter = { $gte: dateCutoff };
    if (requestedTo && !Number.isNaN(requestedTo.getTime())) {
      dateFilter.$lte = requestedTo;
    }
    const stravaSelect = summaryOnly
      ? 'stravaId name titleManual category sport startDate elapsedTime movingTime distance averageSpeed averageHeartRate average_heartrate averagePower average_watts weightedAveragePower weighted_average_watts lactate manualTss tssDisplayMode metricsManualized calories raw.calories rpe'
      : 'stravaId name titleManual category sport startDate elapsedTime movingTime distance averageSpeed averageHeartRate average_heartrate averagePower average_watts weightedAveragePower weighted_average_watts lactate manualTss tssDisplayMode metricsManualized calories raw.calories rpe laps.lactate';
    // raw.activityType rides along (a few bytes) so a row stored as "other"
    // before the gym family was mapped still reads back as strength / yoga.
    // Lap watts and lengths ride along only so a ride whose summary has no
    // power (every Garmin ride in prod, 2026-11) can be given one below; they
    // are stripped again before the list goes out.
    const GARMIN_LAP_POWER = 'laps.average_watts laps.avgPower laps.moving_time laps.elapsed_time';
    const garminSelect = summaryOnly
      ? `garminId name titleManual category sport raw.activityType raw.activeKilocalories startDate elapsedTime movingTime distance averageSpeed averageHeartRate averagePower lactate manualTss tssDisplayMode metricsManualized ${GARMIN_LAP_POWER}`
      : `garminId name titleManual category sport raw.activityType raw.activeKilocalories startDate elapsedTime movingTime distance averageSpeed averageHeartRate averagePower lactate manualTss tssDisplayMode metricsManualized laps.lactate ${GARMIN_LAP_POWER}`;
    const appleSelect = summaryOnly
      ? 'healthKitId title name category sport startDate durationSeconds distanceMeters avgHeartRate lactate'
      : null;
    const watchSelect = 'watchId source name titleManual category sport startDate elapsedTime movingTime distance averageSpeed averageHeartRate averagePower lactate manualTss tssDisplayMode metricsManualized';

    const [stravaActs, garminActs, appleHealthActs, watchActs] = await Promise.all([
      StravaActivity.find({
        userId: userIdMatch(targetUserId),
        startDate: dateFilter
      })
      .sort({ startDate: -1 })
        .limit(activityLimit)
      .select(stravaSelect)
        .lean(),
      GarminActivity.find({
        userId: userIdMatch(targetUserId),
        startDate: dateFilter
      })
        .sort({ startDate: -1 })
        .limit(activityLimit)
        .select(garminSelect)
        .lean(),
      (appleSelect ? AppleHealthActivity.find({
        userId: userIdMatch(targetUserId),
        startDate: dateFilter,
      })
        .sort({ startDate: -1 })
        .limit(activityLimit)
        .select(appleSelect)
        .lean() : AppleHealthActivity.find({
          userId: userIdMatch(targetUserId),
          startDate: dateFilter,
        })
          .sort({ startDate: -1 })
          .limit(activityLimit)
          .lean()),
      WatchActivity.find({
        userId: userIdMatch(targetUserId),
        startDate: dateFilter,
      })
        .sort({ startDate: -1 })
        .limit(activityLimit)
        .select(watchSelect)
        .lean(),
    ]);

    // The kcal the device recorded live only in raw: Strava's detail payload
    // (raw.calories) and Garmin's summary (raw.activeKilocalories). Lift them
    // to deviceCalories so the client's daily energy can use the real figure
    // rather than estimate it, and keep the rest of raw out of the response.
    for (const a of stravaActs) {
      const kcal = Number(a.raw?.calories);
      if (Number.isFinite(kcal) && kcal > 0) a.deviceCalories = Math.round(kcal);
      delete a.raw;
    }
    for (const a of garminActs) {
      const kcal = Number(a.raw?.activeKilocalories);
      if (Number.isFinite(kcal) && kcal > 0) a.deviceCalories = Math.round(kcal);
      if (a.raw) delete a.raw.activeKilocalories;
    }

    // Opt-in: only the callers that score sessions for structure pay for this
    // extra pass. The calendar asks for a list and gets exactly what it always
    // got. Apple Health is left out — those workouts store a summary and no
    // laps at all, so there is no structure to report.
    if (req.query.withLapSignals === 'true') {
      const externalMatch = { userId: userIdMatch(targetUserId), startDate: dateFilter };
      const [stravaSignals, garminSignals] = await Promise.all([
        lapSignalsById(StravaActivity, externalMatch, activityLimit).catch(() => new Map()),
        lapSignalsById(GarminActivity, externalMatch, activityLimit).catch(() => new Map()),
      ]);
      const attach = (list, signals) => {
        for (const a of list) {
          const s = signals.get(String(a._id));
          if (!s) continue;
          a.lapCount = s.lapCount;
          a.lapDurationCv = s.lapDurationCv;
        }
      };
      attach(stravaActs, stravaSignals);
      attach(garminActs, garminSignals);
    }

    // Same opt-in shape as withLapSignals: the calendar asks for lap profiles
    // because it draws them on the cards; every other caller pays nothing.
    if (req.query.withLapProfiles === 'true') {
      const profileMatch = { userId: userIdMatch(targetUserId), startDate: dateFilter };
      const [stravaProfiles, garminProfiles] = await Promise.all([
        lapProfilesById(StravaActivity, profileMatch, activityLimit).catch(() => new Map()),
        lapProfilesById(GarminActivity, profileMatch, activityLimit).catch(() => new Map()),
      ]);
      const attachProfiles = (list, profiles) => {
        for (const a of list) {
          const laps = profiles.get(String(a._id));
          if (laps) a.lapProfile = laps;
        }
      };
      attachProfiles(stravaActs, stravaProfiles);
      attachProfiles(garminActs, garminProfiles);
    }

    // Deduplicate activities from Strava and Garmin
    // Activities are considered duplicates if they have:
    // - Same start date/time (within 5 minutes tolerance)
    // - Same sport type
    // - Similar duration (within 10% difference)
    // - Similar distance (within 5% difference)
    
    const deduplicatedActs = [];
    
    // Sport vocabularies differ per provider (Strava "Ride" vs Garmin
    // "cycling" vs Apple "Cycling") — dedup MUST compare normalized buckets,
    // otherwise the same ride from two providers never matches and shows twice.
    const coreSportForDedup = (sportRaw) => {
      const s = String(sportRaw || '').toLowerCase();
      if (/swim/.test(s)) return 'swim';
      if (/rid|bik|cycl/.test(s)) return 'bike';
      if (/run|walk|hik/.test(s)) return 'run';
      // Strava "WeightTraining", Garmin "strength": the same hour in the gym.
      if (/strength|weight|gym|yoga|pilates|crossfit|fitness|workout|cardio|hiit/.test(s)) return 'gym';
      return s || 'unknown';
    };

    // Every clock a provider offers for one session. Strava sends elapsed and
    // moving separately; Garmin sends one duration; Apple sends its own. The
    // closest pair is what "same length" has to mean across providers.
    const durationCandidates = (a) => [a?.elapsedTime, a?.movingTime, a?.durationSeconds]
      .map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const closestDurationGap = (a, b) => {
      const xs = durationCandidates(a);
      const ys = durationCandidates(b);
      if (!xs.length || !ys.length) return Infinity;
      let best = Infinity;
      for (const x of xs) for (const y of ys) best = Math.min(best, Math.abs(x - y));
      return best;
    };

    /** A YYYY-MM-DD key and its two neighbours, for lookups that cross midnight. */
    const neighbouringDayKeys = (dayKey) => {
      const t = Date.parse(`${dayKey}T00:00:00Z`);
      if (!Number.isFinite(t)) return [dayKey];
      const asKey = (ms) => new Date(ms).toISOString().slice(0, 10);
      return [dayKey, asKey(t - 86400000), asKey(t + 86400000)];
    };

    // Helper function to create a deduplication key
    const createDedupKey = (activity, source) => {
      const startDate = new Date(activity.startDate);
      // A corrupt/missing startDate would make toISOString() throw
      // ("RangeError: Invalid time value") and 500 the whole activities
      // endpoint — so fall back to a stable epoch key instead of crashing.
      const dateKey = Number.isNaN(startDate.getTime())
        ? 'invalid-date'
        : startDate.toISOString().slice(0, 16); // YYYY-MM-DDTHH:mm (minute precision)
      const sport = coreSportForDedup(activity.sport);
      const duration = Math.round((activity.elapsedTime || activity.movingTime || 0) / 60); // minutes
      const distance = Math.round((activity.distance || 0) / 100); // 100m precision
      return `${dateKey}_${sport}_${duration}_${distance}`;
    };
    
    // Keep preferred source by provider priority, but don't lose useful metrics from fallback providers.
    const mergePreferredActivity = (preferred, secondary) => {
      if (!preferred || !secondary) return preferred || secondary;
      const merged = { ...preferred };
      const pick = (primaryVal, secondaryVal) => (primaryVal == null ? secondaryVal : primaryVal);
      merged.averageHeartRate = pick(preferred.averageHeartRate, secondary.averageHeartRate);
      merged.averagePower = pick(preferred.averagePower, secondary.averagePower);
      merged.weightedAveragePower = pick(preferred.weightedAveragePower, secondary.weightedAveragePower);
      merged.averageSpeed = pick(preferred.averageSpeed, secondary.averageSpeed);
      merged.elapsedTime = pick(preferred.elapsedTime, secondary.elapsedTime);
      merged.movingTime = pick(preferred.movingTime, secondary.movingTime);
      merged.distance = pick(preferred.distance, secondary.distance);
      merged.manualTss = pick(preferred.manualTss, secondary.manualTss);
      merged.tssDisplayMode = pick(preferred.tssDisplayMode, secondary.tssDisplayMode);
      // Garmin laps a ride the athlete also synced from Strava, or the other
      // way round — whichever provider has the shape, keep it.
      merged.lapProfile = pick(preferred.lapProfile, secondary.lapProfile);
      return merged;
    };

    const choosePreferredActivity = (existing, candidate) => {
      const existingPriority = getExternalSourcePriority(existing?.source);
      const candidatePriority = getExternalSourcePriority(candidate?.source);
      return candidatePriority < existingPriority
        ? mergePreferredActivity(candidate, existing)
        : mergePreferredActivity(existing, candidate);
    };

    // Combine and normalize activities
    const allActs = [
      ...stravaActs.map(a => ({
        ...a,
        averageHeartRate: a.averageHeartRate ?? a.average_heartrate ?? null,
        source: 'strava',
        sourceId: a.stravaId
      })),
      ...garminActs.map(({ raw, laps, ...a }) => ({
        ...a,
        // Only lactate per lap was ever sent with the list; keep it that way.
        ...(summaryOnly ? {} : { laps: Array.isArray(laps) ? laps.map((l) => ({ lactate: l?.lactate })) : laps }),
        // Garmin's summary carries no power; the laps do. Without this the
        // Training Log and calendar showed "—" for every Garmin-only ride.
        averagePower: Number(a.averagePower) > 0 ? a.averagePower : averagePowerFromLaps(laps),
        // Re-map sport at read time: docs imported by older builds can hold a
        // raw Garmin typeKey (e.g. VIRTUAL_RIDE) that neither the client icon
        // helpers nor the dedup below understand, and rows synced before the
        // gym family was mapped say "other". Idempotent for good values.
        sport: garminSportOf({ ...a, raw }),
        averageHeartRate: a.averageHeartRate ?? a.averageHR ?? null,
        source: 'garmin',
        sourceId: a.garminId
      })),
      // Apple Health uses different field names — normalize to the same shape
      // the calendar/dedup expect (elapsedTime/movingTime/distance/averageHeartRate).
      ...appleHealthActs.map(a => ({
        ...a,
        elapsedTime:      a.durationSeconds ?? null,
        movingTime:       a.durationSeconds ?? null,
        distance:         a.distanceMeters ?? null,
        averageHeartRate: a.avgHeartRate ?? null,
        source: 'apple_health',
        sourceId: a.healthKitId,
      })),
      ...watchActs.map((a) => ({
        ...a,
        source: a.source,
        sourceId: a.watchId,
      })),
    ].sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
    
    // Deduplicate with bucketed lookups so large calendar payloads don't do an O(n²) scan.
    const dedupMap = new Map(); // key -> activity
    const similarBuckets = new Map(); // date+sport -> [{ key, activity }]
    
    // Deduplicate: prefer source based on EXTERNAL_SOURCE_PRIORITY.
    //
    // Hard rule: only ever collapse activities that come from DIFFERENT
    // providers. Strava/Garmin/Apple never return the same workout twice, so
    // two activities from the *same* source are by definition two distinct
    // sessions — merging them would make a real activity vanish from the
    // calendar (exactly the "activity missing" bug). Cross-source merging
    // (same ride synced from both Strava and Garmin) still works as before.
    const isCrossSource = (other, current) => other && current && other.source !== current.source;
    for (const act of allActs) {
      const key = createDedupKey(act, act.source);
      const [actDatePart, actSport, actDuration, actDistance] = key.split('_');
      // Bucket by DAY only (not exact minute, not sport): Strava and Garmin
      // timestamps for the same workout can differ by seconds crossing a
      // minute boundary, and legacy Garmin docs can carry junk sport values —
      // the fuzzy pass below applies the real ±5 min + sport checks.
      const bucketKey = actDatePart.slice(0, 10);

      // Exact-key match — only collapse if it came from another provider.
      if (dedupMap.has(key) && isCrossSource(dedupMap.get(key), act)) {
        const existing = dedupMap.get(key);
        const merged = choosePreferredActivity(existing, act);
        dedupMap.set(key, merged);
        const bucket = similarBuckets.get(bucketKey) || [];
        const bucketItem = bucket.find(item => item.key === key);
        if (bucketItem) bucketItem.activity = merged;
        const existingIndex = deduplicatedActs.findIndex(a => a === existing);
        if (existingIndex >= 0) {
          deduplicatedActs[existingIndex] = merged;
        }
        continue;
      }

      // Check only nearby candidates, not the full activity set. Nearby means
      // the day either side as well: a session that starts before the
      // athlete's UTC offset — 00:30 in Prague — is stamped on one date by
      // Strava's local clock and the date before by Garmin's UTC one, and a
      // strictly same-day lookup can never see the pair.
      let isDuplicate = false;
      const bucket = neighbouringDayKeys(bucketKey)
        .flatMap((k) => similarBuckets.get(k) || []);
      const actStartMs = new Date(act.startDate).getTime();
      const isConfidentSport = (s) => s === 'run' || s === 'bike' || s === 'swim';
      for (const candidate of bucket) {
        // Never fuzzy-merge two activities from the same provider.
        if (!isCrossSource(candidate.activity, act)) continue;
        // Same workout recorded by two providers starts within minutes —
        // unless the two stamps are not on the same clock at all. Strava
        // activities are stored from start_date_local (local wall time in a
        // UTC-shaped field) while Garmin stores real UTC, so one ride arrives
        // with its two records a whole timezone apart: 11:02 and 09:02 for the
        // same 11:02 start. Nothing gated on ±5 min can ever collapse those,
        // which is why the calendar listed the same ride twice all week.
        // When the clocks disagree the numbers have to carry the decision
        // alone, so the fingerprint below is required to be exact.
        const candStartMs = new Date(candidate.activity.startDate).getTime();
        if (!Number.isFinite(actStartMs) || !Number.isFinite(candStartMs)) continue;
        const startGapMs = Math.abs(actStartMs - candStartMs);
        const startsTogether = startGapMs <= 5 * 60 * 1000;
        // No timezone is further than 14h from UTC, and the bucket already
        // limits this to one day — so this is "same day, offset clocks",
        // never "two sessions a day apart".
        if (!startsTogether && startGapMs > 14 * 60 * 60 * 1000) continue;
        const [, candSport, duration, distance] = candidate.key.split('_');
        // Sports must agree when BOTH are confidently classified; an unknown/
        // junk sport on either side acts as a wildcard — start within 5 min +
        // matching duration + distance is a strong enough fingerprint.
        if (isConfidentSport(actSport) && isConfidentSport(candSport) && actSport !== candSport) continue;
        const durationDiff = Math.abs(parseInt(duration) - parseInt(actDuration)) / Math.max(parseInt(duration), parseInt(actDuration), 1);
        const distanceDiff = Math.abs(parseInt(distance) - parseInt(actDistance)) / Math.max(parseInt(distance), parseInt(actDistance), 1);

        // Strong distance match: Apple reports elapsed time while Strava/
        // Garmin report moving time, so durations for the same ride can be
        // hours apart — but start within ±5 min + distance within 3.5% is a
        // unique enough fingerprint on its own (distances are in 100m units;
        // provider GPS trimming shifts race distances by up to ~3%).
        const strongDistanceMatch = parseInt(actDistance) > 2 && parseInt(distance) > 2
          && distanceDiff <= 0.035;

        // Fingerprint for the offset-clock case: the same route and a duration
        // that agrees on some pair of clocks to within 3 min. Compared across
        // clocks because the providers do not mean the same thing by
        // "duration" — Strava's elapsed time counts the traffic lights,
        // Garmin's does not, so one ride through town reads 8948s against
        // 8062s while Strava's own moving time, 8147s, is 85s from Garmin's.
        const sameRouteExactly = parseInt(actDistance) > 2 && parseInt(distance) > 2
          && distanceDiff <= 0.01;

        // A gap of a whole or half hour is a clock offset, not two sessions.
        // Every UTC offset on earth is one of those, and two real sessions
        // landing on one by accident — to the minute, at the same length, over
        // the same route — is not something that happens. This is what lets
        // the distance rule below be honest about two devices: they disagree
        // about the route by more than 1%, 10.01 km against 10.18 km for one
        // run, and demanding 1% is why those pairs were listed twice.
        //
        // Only a Strava row can be on the offset clock — it is the one saved
        // from start_date_local; Garmin and Apple both store real instants, so
        // two of those drifting apart by hours means two sessions.
        const offsetMinutes = startGapMs / 60000;
        const offMinuteBoundary = offsetMinutes % 30;
        const oneSideIsStrava = (act.source === 'strava') !== (candidate.activity.source === 'strava');
        const looksLikeClockOffset = !startsTogether
          && oneSideIsStrava
          && offsetMinutes >= 20
          && (offMinuteBoundary <= 5 || offMinuteBoundary >= 25);

        // Heart rate only votes when both records carry one — a missing value
        // is not evidence either way. Loose, because two devices smooth and
        // start and stop differently; it is a guard against the pathological
        // case, not the deciding evidence.
        const hrA = Number(act?.averageHeartRate) || 0;
        const hrB = Number(candidate.activity?.averageHeartRate) || 0;
        const hrDoesNotVeto = !(hrA > 0 && hrB > 0) || Math.abs(hrA - hrB) <= 12;
        const bothSportsKnown = isConfidentSport(actSport) && isConfidentSport(candSport)
          && actSport === candSport;

        // Indoor rides are the exception to "lengths within 3 min": the
        // trainer app and the head unit start and stop on their own, so one
        // Tacx ride read 7151 s on Strava and 6650 s on Garmin over the same
        // 73.36 km. With the route the same to 1% over 5 km or more, the same
        // sport and a clock offset, a 10% length gap is still one ride — and
        // keeping it as two left the Garmin copy, which had no power, as a
        // row of dashes in the Training Log.
        const durationGap = closestDurationGap(act, candidate.activity);
        const longerSec = Math.max(...durationCandidates(act), ...durationCandidates(candidate.activity), 0);
        const lengthsAgree = durationGap <= 180
          || (sameRouteExactly && bothSportsKnown && hrDoesNotVeto
            && parseInt(actDistance) >= 50 && parseInt(distance) >= 50
            && durationGap <= 0.1 * longerSec);
        const offsetClockMatch = looksLikeClockOffset
          && lengthsAgree
          && (sameRouteExactly || (strongDistanceMatch && bothSportsKnown && hrDoesNotVeto));

        if ((startsTogether && ((durationDiff <= 0.1 && distanceDiff <= 0.05) || strongDistanceMatch))
          || offsetClockMatch) {
          isDuplicate = true;
          const seenAct = candidate.activity;
          const merged = choosePreferredActivity(seenAct, act);
          const preferredSourceChanged = merged.source !== seenAct.source;
          if (preferredSourceChanged) {
            dedupMap.delete(candidate.key);
            dedupMap.set(key, merged);
            candidate.key = key;
          } else {
            dedupMap.set(candidate.key, merged);
          }
          candidate.activity = merged;
          const existingIndex = deduplicatedActs.findIndex(a => a === seenAct);
          if (existingIndex >= 0) {
            deduplicatedActs[existingIndex] = merged;
          }
          break;
        }
      }
      
      if (!isDuplicate) {
        dedupMap.set(key, act);
        if (!similarBuckets.has(bucketKey)) similarBuckets.set(bucketKey, []);
        similarBuckets.get(bucketKey).push({ key, activity: act });
        deduplicatedActs.push(act);
      }
    }
    
    // Sort by date descending
    deduplicatedActs.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
    
    const limitedActs = deduplicatedActs.slice(0, activityLimit);

    // Cache-friendly headers (private because this is user-scoped)
    res.set('Cache-Control', 'private, max-age=60');
    res.json(limitedActs);
  } catch (error) {
    console.error('Error fetching external activities:', error);
    res.status(500).json({ error: error.message });
  }
});

// Connection status — NOT cached (connect/disconnect must be reflected immediately)
router.get('/status', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    let targetUser = requester;

    // Coach/admin can check an athlete's integration status via ?athleteId=
    if (req.query.athleteId && req.query.athleteId !== String(requester._id)) {
      const requesterRole = String(requester?.role || '').toLowerCase();
      const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(requesterRole) || requester?.admin === true;
      if (isCoachLike) {
        const athlete = await User.findById(req.query.athleteId).select('strava garmin appleHealth polar coros');
        if (athlete) targetUser = athlete;
      }
    }

    const stravaConnected = Boolean(targetUser?.strava?.accessToken);
    const garminConnected = Boolean(targetUser?.garmin?.accessToken);
    const appleHealthConnected = Boolean(targetUser?.appleHealth?.connectedAt);
    res.json({
      stravaConnected,
      garminConnected,
      garminAutoSync: Boolean(targetUser?.garmin?.autoSync),
      garminLastSync: targetUser?.garmin?.lastSyncDate || null,
      appleHealthConnected,
      appleHealthLastWellnessSync: targetUser?.appleHealth?.lastWellnessSyncAt || null,
      polarConnected: Boolean(targetUser?.polar?.accessToken),
      polarAutoSync: Boolean(targetUser?.polar?.autoSync),
      polarLastSync: targetUser?.polar?.lastSyncDate || null,
      corosConnected: Boolean(targetUser?.coros?.accessToken),
      corosAutoSync: Boolean(targetUser?.coros?.autoSync),
      corosLastSync: targetUser?.coros?.lastSyncDate || null,
    });
  } catch (e) {
    res.status(500).json({ error: 'status_failed' });
  }
});

// Detailed activity with streams (time, speed, HR, power)
// Supports both MongoDB _id and stravaId
// DELETE /api/integrations/strava/activities/:id — remove an imported
// Strava activity from LaChart. This does NOT touch the activity on
// Strava itself (we have no permission to delete from the user's
// Strava account), only our local copy. We also wipe the cached
// streams document so re-import via webhook/sync starts fresh.
//
// Coach scope: the activity is matched by (userId, stravaId). A coach
// can delete an athlete's activity only if they pass ?athleteId=<id>
// AND the athlete is linked to them via the coach relationship — same
// rule the GET path uses (see resolveStravaActivityScope below).
router.delete('/strava/activities/:id', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    if (!requester) return res.status(404).json({ error: 'User not found' });
    const role = String(requester.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(role) ||
      (requester.admin === true && role !== 'athlete');

    let id = req.params.id;
    if (typeof id === 'string') id = id.replace(/^strava-/i, '');
    const stravaId = Number(id);
    if (!Number.isFinite(stravaId)) {
      return res.status(400).json({ error: 'Invalid Strava activity id' });
    }

    // Determine target user — same logic as the detail GET handler.
    // The link lives on the athlete as coachId / coachIds; there has never
    // been a `coaches` field, and reading one refused every coach who was
    // not also an admin — an athlete's Garmin ride opened as a Summary with
    // no laps and no map, because the detail behind it had been a 403.
    let targetUserId = requester._id;
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && isCoachLike) {
      // Verify coach-athlete link before letting a coach delete.
      const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
      if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
      const isLinkedCoach = athleteHasCoachUser(athlete, requester._id);
      if (!isLinkedCoach && !isAdminUser(requester)) {
        return res.status(403).json({ error: 'Not authorised to manage this athlete' });
      }
      targetUserId = athlete._id;
    }

    const StravaStream = require('../models/StravaStream');
    const [actDel, streamDel] = await Promise.all([
      StravaActivity.deleteOne({ userId: targetUserId, stravaId }),
      StravaStream.deleteOne({ userId: targetUserId, stravaId }).catch(() => ({ deletedCount: 0 })),
    ]);

    if (actDel.deletedCount === 0) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    // Bust /activities list cache so the deleted activity disappears
    // from the calendar / training-history view immediately.
    invalidateActivitiesCacheForUser(targetUserId);

    // Bust the in-process detail cache so a subsequent GET doesn't
    // resurrect the doc from memory.
    invalidateStravaActivityCache(targetUserId, stravaId);

    console.log(`[Strava] user ${requester._id} deleted activity ${stravaId} for user ${targetUserId} (activity=${actDel.deletedCount}, streams=${streamDel.deletedCount})`);
    res.json({ ok: true, deleted: { activity: actDel.deletedCount, streams: streamDel.deletedCount } });
  } catch (err) {
    console.error('[Strava delete] error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Failed to delete activity' });
  }
});

/**
 * Delete an imported Garmin activity from LaChart (mirror of the Strava
 * delete above). Removes the local GarminActivity + cached streams; does not
 * touch the activity on the user's Garmin account. A later webhook/backfill
 * re-delivery can re-import it.
 */
router.delete('/garmin/activities/:id', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    if (!requester) return res.status(404).json({ error: 'User not found' });
    const role = String(requester.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(role) ||
      (requester.admin === true && role !== 'athlete');

    let id = req.params.id;
    if (typeof id === 'string') id = id.replace(/^garmin-/i, '');
    if (!id) return res.status(400).json({ error: 'Invalid Garmin activity id' });

    // Determine target user — same logic as the Strava delete handler.
    let targetUserId = requester._id;
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && isCoachLike) {
      const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
      if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
      const isLinkedCoach = athleteHasCoachUser(athlete, requester._id);
      if (!isLinkedCoach && !isAdminUser(requester)) {
        return res.status(403).json({ error: 'Not authorised to manage this athlete' });
      }
      targetUserId = athlete._id;
    }

    const [actDel, streamDel] = await Promise.all([
      GarminActivity.deleteOne({ userId: userIdMatch(targetUserId), garminId: String(id) }),
      GarminStream.deleteOne({ userId: targetUserId, garminId: String(id) }).catch(() => ({ deletedCount: 0 })),
      GarminTraceArchive.deleteOne({ userId: targetUserId, garminId: String(id) }).catch(() => null),
    ]);

    if (actDel.deletedCount === 0) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    invalidateActivitiesCacheForUser(targetUserId);

    console.log(`[Garmin] user ${requester._id} deleted activity ${id} for user ${targetUserId} (activity=${actDel.deletedCount}, streams=${streamDel.deletedCount})`);
    res.json({ ok: true, deleted: { activity: actDel.deletedCount, streams: streamDel.deletedCount } });
  } catch (err) {
    console.error('[Garmin delete] error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Failed to delete activity' });
  }
});

/** Strava's detail shape from our own columns, for a row stored without `raw`. */
function storedStravaDetail(activity) {
  return {
    id: activity.stravaId,
    name: activity.name,
    sport_type: activity.sport,
    type: activity.sport,
    start_date: activity.startDate,
    moving_time: activity.movingTime,
    elapsed_time: activity.elapsedTime,
    distance: activity.distance,
    average_speed: activity.averageSpeed,
    average_heartrate: activity.averageHeartRate,
    average_watts: activity.averagePower,
  };
}

router.get('/strava/activities/:id', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    let id = req.params.id;
    if (typeof id === 'string') {
      id = id.replace(/^strava-/i, '');
    }
    const detailRequesterRole = String(user.role || '').toLowerCase();
    const isCoachLikeDetail = ['coach', 'tester', 'testing', 'admin'].includes(detailRequesterRole) ||
      (user.admin === true && detailRequesterRole !== 'athlete');

    // Determine which userId to use (for coach viewing athlete's activities)
    let targetUserId = user._id.toString();
    if (req.query.athleteId) {
      if (isCoachLikeDetail) {
        if (req.query.athleteId === user._id.toString()) {
          targetUserId = user._id.toString();
        } else {
          const athlete = await User.findById(req.query.athleteId);
          if (!athlete) {
            return res.status(404).json({ error: 'Athlete not found' });
          }
          // Admin can access any athlete; coaches/testers must be linked
          if (detailRequesterRole !== 'admin' && !athleteHasCoachUser(athlete, user._id)) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetUserId = req.query.athleteId;
        }
      } else if (detailRequesterRole === 'athlete') {
        if (req.query.athleteId !== user._id.toString()) {
          return res.status(403).json({ error: 'You are not authorized to view these activities' });
        }
        targetUserId = user._id.toString();
      }
    } else if (detailRequesterRole === 'athlete') {
      targetUserId = user._id.toString();
    } else if (isCoachLikeDetail) {
      // Coach without athleteId query param - try to determine from activity
      // First try to find the activity to see which userId it belongs to
      const mongoose = require('mongoose');
      let testActivity = null;
      if (mongoose.Types.ObjectId.isValid(id) && id.length === 24) {
        testActivity = await StravaActivity.findOne({ _id: id });
      } else {
        const testStravaIdNum = parseInt(id, 10);
        if (Number.isFinite(testStravaIdNum) && testStravaIdNum > 0) {
          testActivity = await StravaActivity.findOne({ stravaId: testStravaIdNum });
        }
      }
      
      if (testActivity) {
        const activityUserId = testActivity.userId.toString();
        // Check if this activity belongs to one of coach's athletes
        const activityOwner = await User.findById(activityUserId);
        if (activityOwner) {
          if (athleteHasCoachUser(activityOwner, user._id)) {
            // Activity belongs to coach's athlete
            targetUserId = activityUserId;
          } else if (activityUserId === user._id.toString()) {
            // Coach's own activity
            targetUserId = user._id.toString();
          } else {
            // Activity doesn't belong to coach or their athletes
            return res.status(403).json({ error: 'You are not authorized to view this activity' });
          }
        }
      }
    }
    
    // Check if id is MongoDB ObjectId (24 hex characters)
    const mongoose = require('mongoose');
    let stravaId = null;
    let savedActivity = null;
    
    if (mongoose.Types.ObjectId.isValid(id) && id.length === 24) {
      // It's a MongoDB _id, find the activity by _id
      savedActivity = await StravaActivity.findOne({ _id: id });
      
      if (!savedActivity) {
        return res.status(404).json({ error: 'Strava activity not found' });
      }

      // The coach branch below checks the link; everyone else may open only
      // their own activity — someone else's answers like a missing one.
      if (!isCoachLikeDetail && !isAdminUser(user)
          && savedActivity.userId.toString() !== user._id.toString()) {
        return res.status(404).json({ error: 'Strava activity not found' });
      }
      
      // Verify access for coach/admin
      if (isCoachLikeDetail && savedActivity.userId.toString() !== user._id.toString()) {
        // Admin can view any activity; coaches/testers must be linked to the athlete
        if (detailRequesterRole !== 'admin') {
          const activityOwner = await User.findById(savedActivity.userId);
          if (!activityOwner || !athleteHasCoachUser(activityOwner, user._id)) {
            return res.status(403).json({ error: 'You are not authorized to view this activity' });
          }
        }
        // Update targetUserId to activity owner
        targetUserId = savedActivity.userId.toString();
      }
      
      stravaId = savedActivity.stravaId;
    } else {
      // It's a stravaId (numeric)
      stravaId = parseInt(id, 10);
      if (!Number.isFinite(stravaId) || stravaId < 1) {
        return res.status(400).json({ error: 'Invalid Strava activity id', id: String(id) });
      }
      // First try to find with targetUserId (if we already determined it)
      savedActivity = await StravaActivity.findOne({ 
        userId: targetUserId, 
        stravaId: stravaId 
      });
      
      // If not found and we're a coach/admin, try to find the activity and verify it belongs to coach or their athlete
      if (!savedActivity && isCoachLikeDetail) {
        const foundActivity = await StravaActivity.findOne({ stravaId: stravaId });
        if (foundActivity) {
          const activityOwner = await User.findById(foundActivity.userId);
          if (activityOwner) {
            if (athleteHasCoachUser(activityOwner, user._id)) {
              // Activity belongs to coach's athlete - update targetUserId
              targetUserId = foundActivity.userId.toString();
              savedActivity = foundActivity;
            } else if (foundActivity.userId.toString() === user._id.toString()) {
              // Coach's own activity
              targetUserId = user._id.toString();
              savedActivity = foundActivity;
            } else {
              return res.status(403).json({ error: 'You are not authorized to view this activity' });
            }
          }
        }
      }
      
      if (!savedActivity) {
        return res.status(404).json({ error: 'Strava activity not found' });
      }
    }
    
    // Get target user (athlete if coach selected one, otherwise requester)
    // Reload targetUser if targetUserId changed during activity lookup
    const targetUser = targetUserId === user._id.toString() ? user : await User.findById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'Target user not found' });
    }
    
    if (!stravaId) {
      return res.status(404).json({ error: 'Strava activity ID not found' });
    }
    
    // Use target user's Strava token (athlete's token if coach viewing athlete's activity)
    // This is critical: coach must use athlete's Strava token, not their own
    let token = await getValidStravaToken(targetUser);
    // Without a token nothing can be fetched, but the workout is still ours to
    // show: serve what is stored. Losing the connection must not lock history.
    const storedOnly = !token;
    if (storedOnly && !savedActivity) {
      // 401 would trigger app-wide logout; this is Strava OAuth state, not LaChart JWT.
      return res.status(400).json({ 
        error: 'Strava not connected or token invalid',
        message: targetUserId === user._id.toString() 
          ? 'Your Strava account is not connected or token expired. Please reconnect in Settings.'
          : 'The athlete\'s Strava account is not connected or token expired. Please ask them to reconnect.'
      });
    }
    
    // ── Cache check (avoid hammering Strava: 100 req / 15 min limit) ──
    const cacheKey = `${targetUserId}:${stravaId}`;
    // A refresh drops the stored copy first, so it needs a way to get a new one.
    const wantsRefreshEarly = !storedOnly && String(req.query?.refresh || '') === '1';
    // When the user force-refreshes, bust the in-memory cache so we go straight
    // to Strava instead of returning a stale (possibly streams-empty) cached copy.
    if (wantsRefreshEarly) invalidateStravaActivityCache(targetUserId, stravaId);
    const cached = wantsRefreshEarly ? null : getCachedStravaActivity(cacheKey);
    let detailResp = cached ? { data: cached.detail } : null;
    // Only use cached streams if they actually contain time-series data.
    const cachedStreamsHaveData = cached?.streams &&
      (channel(cached.streams, 'time').length > 0);
    let streamsData = cachedStreamsHaveData ? cached.streams : {};
    let laps = cached ? (cached.laps || []) : [];

    // Prefer the persisted Strava raw payload — activities are immutable once
    // recorded, and user-side title/description/category are stored separately.
    if (!cached && (storedOnly || !req.query?.refresh) && savedActivity?.raw && Object.keys(savedActivity.raw).length > 5) {
      detailResp = { data: savedActivity.raw };
    }
    if (!cached && !detailResp && storedOnly) {
      detailResp = { data: storedStravaDetail(savedActivity) };
    }
    if (!cached && !detailResp) try {
      detailResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 30000
      });
      // Persist for future reads
      try {
        await StravaActivity.updateOne(
          { userId: targetUser._id, stravaId },
          { $set: { raw: detailResp.data } }
        );
      } catch {}
    } catch (apiError) {
      if (apiError.response?.status === 401) {
        console.log('Got 401 from Strava activity detail, attempting token refresh...');
        const refreshedTargetUser = await User.findById(targetUserId);
        token = await getValidStravaToken(refreshedTargetUser);
        if (token) {
          try {
            detailResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}`, {
              headers: { Authorization: `Bearer ${token}` },
              timeout: 30000
            });
          } catch (retryError) {
            console.error('Strava activity detail after refresh:', retryError.response?.data || retryError.message);
            // Never forward Strava's 401 to the client — it would trigger app-wide logout.
            // Use 400 (bad request / token issue) or 502 (bad gateway) instead.
            const retryStatus = retryError.response?.status;
            const safeStatus = retryStatus === 401 ? 400 : (retryStatus || 500);
            return res.status(safeStatus).json({
              error: 'Failed to fetch activity from Strava after token refresh',
              details: retryError.response?.data || retryError.message
            });
          }
        } else {
          console.error('Could not refresh Strava token after 401 on activity detail');
          return res.status(400).json({
            error: 'Strava token expired and could not be refreshed. Please reconnect your Strava account.',
            requiresReconnect: true
          });
        }
      } else {
        console.error('Strava activity detail error:', apiError.response?.data || apiError.message);
        // Never forward Strava's 401 to the client — it would trigger app-wide logout.
        const errStatus = apiError.response?.status;
        const safeStatus = errStatus === 401 ? 400 : (errStatus || 500);
        return res.status(safeStatus).json({
          error: 'Failed to fetch activity from Strava',
          details: apiError.response?.data || apiError.message
        });
      }
    }

    if (!cached || !cachedStreamsHaveData) {
      // ── Streams: prefer persisted DB copy (Strava activities are immutable
      //    once recorded). Only call Strava when we don't have it yet, then
      //    write back to DB so future reads — even after a server restart —
      //    are free.
      const wantsRefresh = wantsRefreshEarly;
      let streamFromDb = null;
      if (!wantsRefresh) {
        streamFromDb = await StravaStream.findOne({ userId: targetUser._id, stravaId }).lean();
      } else {
        // On force-refresh, wipe any previously cached latlng-only stub so the
        // subsequent Strava fetch can write back a clean real-streams record.
        StravaStream.deleteOne({ userId: targetUser._id, stravaId }).catch(() => {});
      }
      // Use cached streams only when they contain time-series data (time key).
      // If the DB only has latlng (from the polyline fallback on a previous
      // failed fetch), we still need to re-fetch the full streams so the
      // TrainingChart (power/HR over time) can render.
      const dbStreamsHaveTimeSeries = streamFromDb?.streams &&
        Object.keys(streamFromDb.streams).length > 0 && (
          ((channel(streamFromDb.streams, 'time').length > 0)) ||
          ((channel(streamFromDb.streams, 'distance').length > 0)) ||
          ((channel(streamFromDb.streams, 'heartrate').length > 0))
        );

      // If the activity has heart-rate data (has_heartrate=true) but the cached
      // streams don't include a non-empty heartrate array, the prewarm job likely
      // ran before Strava finished processing the HR data. Treat the cache as
      // stale so we re-fetch and get the full stream set including heartrate.
      const activityHasHr = detailResp?.data?.has_heartrate === true;
      const dbStreamsHaveHr = channel(streamFromDb?.streams, 'heartrate')
        .some(v => v > 0);
      const dbStreamsMissingHr = dbStreamsHaveTimeSeries && activityHasHr && !dbStreamsHaveHr;

      if (dbStreamsHaveTimeSeries && !dbStreamsMissingHr) {
        streamsData = streamFromDb.streams;
      } else if (storedOnly) {
        streamsData = streamFromDb?.streams || {};
      } else {
        try {
          streamsData = await fetchStravaActivityStreams(token, stravaId, { bypass: wantsRefresh });
        } catch (streamErr) {
          console.warn('[Strava] streams failed (detail already loaded):', streamErr.response?.status || streamErr.message);
          // Fall back to whatever the DB had (might just be latlng from polyline)
          streamsData = streamFromDb?.streams || {};
        }
        const hasUsableStreams = streamsData && Object.keys(streamsData).length > 0 && (
          ((channel(streamsData, 'time').length > 0)) ||
          ((channel(streamsData, 'distance').length > 0)) ||
          ((channel(streamsData, 'heartrate').length > 0))
        );
        if (hasUsableStreams) {
          // Persist any streams that have at least one usable channel so future
          // reads don't re-fetch from Strava unnecessarily.
          StravaStream.updateOne(
            { userId: targetUser._id, stravaId },
            { $set: { streams: streamsData, fetchedAt: new Date() } },
            { upsert: true }
          ).catch(err => console.warn('[Strava] failed to persist streams:', err.message));
        }
      }

      // ── latlng fallback from polyline ────────────────────────────────
      // Strava's /streams endpoint sometimes omits the `latlng` key (very
      // short rides, transient 400/404, certain Garmin uploads). But the
      // activity detail almost always carries `map.summary_polyline` (or
      // `map.polyline` for full detail) as a Google-encoded polyline
      // string — that's what powers the map preview on strava.com itself.
      //
      // Decode it and slot it into streams.latlng so the client's map
      // renderer (CalendarView ActivityFullModal) doesn't have to know
      // there are two source formats. The decoded polyline has lower
      // resolution than the latlng stream (one point per ~10–50 m vs.
      // one per second) but it's plenty for drawing the route shape.
      if (!(channel(streamsData, 'latlng').length > 0)) {
        const poly = detailResp?.data?.map?.polyline || detailResp?.data?.map?.summary_polyline;
        if (poly && typeof poly === 'string') {
          try {
            const { decodePolyline } = require('../utils/polyline');
            const pts = decodePolyline(poly);
            if (pts.length > 0) {
              streamsData.latlng = { data: pts, original_size: pts.length, resolution: 'low', series_type: 'distance' };
              console.log(`[Strava] map: filled latlng from polyline fallback (${pts.length} points)`);
            }
          } catch (decodeErr) {
            console.warn('[Strava] polyline decode failed:', decodeErr.message);
          }
        }
      }

      // ── Laps: prefer the persisted savedActivity.laps when present.
      const persistedLaps = Array.isArray(savedActivity?.laps) && savedActivity.laps.length > 0
        ? savedActivity.laps : null;
      if (persistedLaps && !wantsRefresh) {
        laps = persistedLaps;
      } else if (!storedOnly) {
        try {
          const lapsResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}/laps`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          laps = lapsResp.data || [];
          // Persist a stripped copy of laps so we don't refetch them next time.
          if (laps.length > 0) {
            const stripped = laps.map(l => ({
              lapNumber: l.lap_index,
              startTime: l.start_date,
              elapsed_time: l.elapsed_time,
              moving_time: l.moving_time,
              distance: l.distance,
              average_speed: l.average_speed,
              max_speed: l.max_speed,
              average_heartrate: l.average_heartrate,
              max_heartrate: l.max_heartrate,
              average_watts: l.average_watts,
              max_watts: l.max_watts,
              average_cadence: l.average_cadence,
              total_elevation_gain: l.total_elevation_gain,
            }));
            StravaActivity.updateOne(
              { userId: targetUser._id, stravaId },
              { $set: { laps: stripped } }
            ).catch(err => console.warn('[Strava] failed to persist laps:', err.message));
          }
        } catch (e) {}
      }

      // Cache the Strava-side data; saved title/description/category come from DB
      // — but not a stored-only answer, which would outlive a reconnect.
      if (!storedOnly) setCachedStravaActivity(cacheKey, { detail: detailResp.data, streams: streamsData, laps });
    }
    
    // Get saved title, description and laps with lactate from database (if not already loaded)
    if (!savedActivity) {
      savedActivity = await StravaActivity.findOne({ userId: user._id, stravaId: stravaId });
    }
    
    // Merge saved laps with lactate values into laps from API
    // Always use saved laps from database as base (they include manually created laps)
    // Then enrich with API lap data where available
    let mergedLaps = laps;
    // Convert saved laps to plain objects so spreading works correctly with Mongoose subdocuments
    const savedLapsPlain = (savedActivity?.laps || []).map(l => (typeof l.toObject === 'function' ? l.toObject() : { ...l }));
    if (savedLapsPlain.length > 0) {
      // Build helper function for lap key matching (same as deduplication)
      // Must be defined before deduplication to use consistent key format
      // Stable UNIQUE id for laps that lack a reliable identity. Keyed by the
      // lap object so repeated calls on the same object return the same id.
      const lapUid = new WeakMap();
      let lapUidCounter = 0;
      const buildLapKeyForMatching = (lap) => {
        const startTime = lap.startTime || lap.start_date;
        if (startTime) {
          const time = new Date(startTime).getTime();
          // Exact ms (not floored to seconds) so two laps starting in the same
          // second never collapse into one.
          if (!Number.isNaN(time)) {
            return `time_${time}`;
          }
        }
        if (lap.lapNumber !== undefined && lap.lapNumber !== null) {
          return `lap_${lap.lapNumber}`;
        }
        // No reliable identity (e.g. a pool swim's 10×50 m where every lap has
        // identical distance/time/power and no per-lap timestamp). A
        // content-based key would make all of them collapse into one during
        // deduplication, which is exactly the "lost laps vs Strava" bug. Treat
        // each such lap as UNIQUE so none are ever dropped.
        if (lap && typeof lap === 'object') {
          if (!lapUid.has(lap)) lapUid.set(lap, `uid_${lapUidCounter++}`);
          return lapUid.get(lap);
        }
        return `uid_${lapUidCounter++}`;
      };
      
      // Deduplicate saved laps first to prevent duplicates using the same key format
      const seenSavedLaps = new Map();
      const uniqueSavedLaps = [];
      savedLapsPlain.forEach((savedLap) => {
        const key = buildLapKeyForMatching(savedLap);

        if (!seenSavedLaps.has(key)) {
          seenSavedLaps.set(key, true);
          uniqueSavedLaps.push(savedLap);
        }
      });

      if (uniqueSavedLaps.length !== savedLapsPlain.length) {
        console.log(`Backend: Removed ${savedLapsPlain.length - uniqueSavedLaps.length} duplicate saved laps. Original: ${savedLapsPlain.length}, Unique: ${uniqueSavedLaps.length}`);
      }
      
      // Track which API laps have been matched to avoid duplicates
      const matchedApiLapIndicesForMerge = new Set();
      
      // Start with deduplicated saved laps from database (they include manually created ones)
      mergedLaps = uniqueSavedLaps.map(savedLap => {
        const savedLapKey = buildLapKeyForMatching(savedLap);
        let matchedApiIdx = null;
        
        // Try to find matching API lap using key matching first (most reliable)
        const apiLapWithKey = laps.find((lap, idx) => {
          if (matchedApiLapIndicesForMerge.has(idx)) return false; // Already matched
          const apiLapKey = buildLapKeyForMatching(lap);
          if (apiLapKey === savedLapKey) {
            matchedApiIdx = idx;
            return true;
          }
          return false;
        });
        
        let apiLap = apiLapWithKey;
        
        // If no key match, try to find by elapsed_time, distance, and power
        if (!apiLap) {
          const apiLapWithProps = laps.find((lap, idx) => {
            if (matchedApiLapIndicesForMerge.has(idx)) return false; // Already matched
            
            // Match by elapsed_time, distance, and power (strict matching)
            const timeMatch = Math.abs((lap.elapsed_time || 0) - (savedLap.elapsed_time || 0)) < 1;
            const distMatch = Math.abs((lap.distance || 0) - (savedLap.distance || 0)) < 0.1;
            const powerMatch = Math.abs((lap.average_watts || 0) - (savedLap.average_watts || 0)) < 1;
            if (timeMatch && distMatch && powerMatch) {
              matchedApiIdx = idx;
              return true;
            }
            return false;
          });
          apiLap = apiLapWithProps;
        }
        
        // Mark API lap as matched if found
        if (matchedApiIdx !== null) {
          matchedApiLapIndicesForMerge.add(matchedApiIdx);
        }
        
        // If we found a matching API lap, merge the data (keep saved lap structure but add API data)
        if (apiLap) {
          return {
            ...savedLap,
            // Keep API lap fields that might be more up-to-date
            distance: apiLap.distance || savedLap.distance,
            average_speed: apiLap.average_speed || savedLap.average_speed,
            max_speed: apiLap.max_speed || savedLap.max_speed,
            average_heartrate: apiLap.average_heartrate || savedLap.average_heartrate,
            max_heartrate: apiLap.max_heartrate || savedLap.max_heartrate,
            average_watts: apiLap.average_watts || savedLap.average_watts,
            max_watts: apiLap.max_watts || savedLap.max_watts,
            average_cadence: apiLap.average_cadence || savedLap.average_cadence,
            max_cadence: apiLap.max_cadence || savedLap.max_cadence,
            // Preserve saved lap fields
            lactate: savedLap.lactate !== undefined ? savedLap.lactate : null,
            lapNumber: savedLap.lapNumber,
            startTime: savedLap.startTime,
            elapsed_time: savedLap.elapsed_time || apiLap.elapsed_time,
            moving_time: savedLap.moving_time || apiLap.moving_time
          };
        }
        // If no match, use saved lap as-is (manually created lap)
        return savedLap;
      });
      
      // Add any API laps that don't have matches in saved laps
      // Use the same key matching function
      const mergedLapKeys = new Set(mergedLaps.map(lap => buildLapKeyForMatching(lap)));
      
      laps.forEach((apiLap, apiIdx) => {
        // Skip if already matched during merge phase
        if (matchedApiLapIndicesForMerge.has(apiIdx)) return;
        
        // Check if this API lap is already represented (by reliable key only).
        // We must NOT fall back to content matching (time/distance/power) here:
        // repeated identical intervals — e.g. a swim's 10×50 m — share those
        // values and would be wrongly dropped as "duplicates". Key matching
        // (exact timestamp / lapNumber / unique id) is the source of truth.
        const apiLapKey = buildLapKeyForMatching(apiLap);
        if (mergedLapKeys.has(apiLapKey)) {
          return;
        }
        mergedLaps.push(apiLap);
        mergedLapKeys.add(apiLapKey);
      });
      
      // Sort laps by startTime to ensure chronological order
      mergedLaps.sort((a, b) => {
        const timeA = a.startTime ? new Date(a.startTime).getTime() : (a.start_date ? new Date(a.start_date).getTime() : 0);
        const timeB = b.startTime ? new Date(b.startTime).getTime() : (b.start_date ? new Date(b.start_date).getTime() : 0);
        return timeA - timeB;
      });
      
      // Final deduplication pass to ensure no duplicates using the same key function
      const seen = new Map();
      const deduplicatedLaps = [];
      mergedLaps.forEach((lap) => {
        const key = buildLapKeyForMatching(lap);
        
        if (key && !seen.has(key)) {
          seen.set(key, true);
          deduplicatedLaps.push(lap);
        } else if (!key) {
          // If no key can be generated, still add it (shouldn't happen often)
          deduplicatedLaps.push(lap);
        }
      });
      
      if (deduplicatedLaps.length !== mergedLaps.length) {
        console.log(`Backend deduplication: Removed ${mergedLaps.length - deduplicatedLaps.length} duplicate laps. Original: ${mergedLaps.length}, Unique: ${deduplicatedLaps.length}`);
      }
      
      mergedLaps = deduplicatedLaps;
    }
    
    res.json({ 
      detail: {
        ...detailResp.data,
        moving_time: savedActivity?.movingTime ?? detailResp.data?.moving_time,
        movingTime: savedActivity?.movingTime ?? detailResp.data?.moving_time ?? detailResp.data?.movingTime,
        elapsed_time: savedActivity?.elapsedTime ?? detailResp.data?.elapsed_time,
        distance: savedActivity?.distance ?? detailResp.data?.distance,
      },
      streams: streamsData, 
      laps: mergedLaps,
      titleManual: savedActivity?.titleManual || null,
      description: savedActivity?.description || null,
      category: savedActivity?.category || null,
      movingTime: savedActivity?.movingTime ?? null,
      elapsedTime: savedActivity?.elapsedTime ?? null,
      distance: savedActivity?.distance ?? null,
      manualTss: savedActivity?.manualTss ?? null,
      tssDisplayMode: savedActivity?.tssDisplayMode ?? null,
      metricsManualized: savedActivity?.metricsManualized ?? false,
      calories: savedActivity?.calories ?? null,
      rpe: savedActivity?.rpe ?? null,
      lactate: savedActivity?.lactate ?? null,
      savedAutoLaps: savedActivity?.savedAutoLaps || [],
    });
  } catch (e) {
    console.error('Strava activity detail error', e.response?.data || e.message);
    res.status(500).json({ error: 'activity_detail_failed' });
  }
});

// Update Strava activity title and description
router.put('/strava/activities/:id', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    if (!requester) {
      return res.status(404).json({ error: 'User not found' });
    }
    const role = String(requester.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(role) ||
      (requester.admin === true && role !== 'athlete');

    const stravaId = parseInt(stripStravaActivityIdPrefix(req.params.id), 10);
    if (!Number.isFinite(stravaId) || stravaId < 1) {
      return res.status(400).json({ error: 'Invalid Strava activity ID' });
    }

    let targetUserId = requester._id;
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && isCoachLike) {
      if (String(athleteIdParam) !== String(requester._id)) {
        const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
        if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
        const isLinkedCoach = athleteHasCoachUser(athlete, requester._id);
        if (!isLinkedCoach && !isAdminUser(requester)) {
          return res.status(403).json({ error: 'Not authorised to manage this athlete' });
        }
        targetUserId = athlete._id;
      }
    } else if (athleteIdParam && String(athleteIdParam) !== String(requester._id)) {
      return res.status(403).json({ error: 'You are not authorized to update this activity' });
    }
    
    const { title, description, category, movingTime, duration, elapsedTime, distance, calories, tss, rpe, lactate, tssDisplayMode, savedAutoLaps, startDate } = req.body;

    const activity = await StravaActivity.findOne({
      userId: userIdMatch(targetUserId),
      stravaId: stravaId
    });

    if (!activity) {
      return res.status(404).json({ error: 'Strava activity not found' });
    }

    const oldTitle = activity.titleManual || activity.name || null;
    
    // Update title if provided
    if (title !== undefined) {
      activity.titleManual = (title && typeof title === 'string' && title.trim()) ? title.trim() : null;
    }

    // Update description if provided
    if (description !== undefined) {
      activity.description = (description && typeof description === 'string' && description.trim()) ? description.trim() : null;
    }

    // Update category if provided.
    //
    // Originally this was a fixed enum of the seven built-in categories
    // (endurance / lt1 / tempo / lt2 / zone2 / vo2max / hills). But the
    // app lets users define their OWN categories via CategoryProvider
    // (stored in localStorage, with arbitrary nanoid-style ids), and
    // those don't match the enum — so picking a custom category in the
    // mobile modal 400'd silently and the user thought the save was lost.
    //
    // The Category model is purely client-side metadata (color + label),
    // and the activity.category field just stores a string tag. There's
    // no security risk in accepting any string — we cap length so it
    // can't be abused.
    if (category !== undefined) {
      if (category === null || category === '' || category === undefined) {
        activity.category = null;
      } else if (typeof category === 'string' && category.length > 0 && category.length <= 64) {
        activity.category = category;
      } else {
        return res.status(400).json({ error: 'Category must be a string up to 64 characters or null.' });
      }
    }

    const durationSecs = movingTime ?? duration ?? elapsedTime;
    if (durationSecs !== undefined && durationSecs !== null && durationSecs !== '') {
      const secs = Math.max(0, Math.round(Number(durationSecs)));
      if (Number.isFinite(secs)) {
        activity.movingTime = secs;
        activity.elapsedTime = secs;
        activity.metricsManualized = true;
      }
    }
    if (distance !== undefined && distance !== null && distance !== '') {
      const metres = Math.max(0, Math.round(Number(distance)));
      if (Number.isFinite(metres)) {
        activity.distance = metres;
        activity.metricsManualized = true;
      }
    }
    if (calories !== undefined && calories !== null && calories !== '') {
      const kcal = Math.max(0, Math.round(Number(calories)));
      if (Number.isFinite(kcal)) activity.calories = kcal;
    }
    if (tss !== undefined && tss !== null && tss !== '') {
      const load = Math.max(0, Math.round(Number(tss)));
      if (Number.isFinite(load)) {
        activity.manualTss = load;
        activity.metricsManualized = true;
      }
    }
    if (rpe !== undefined && rpe !== null && rpe !== '') {
      const rpeVal = Math.max(0, Math.round(Number(rpe)));
      if (Number.isFinite(rpeVal)) activity.rpe = rpeVal;
    }
    if (lactate !== undefined && lactate !== null && lactate !== '') {
      const lac = Number(lactate);
      if (Number.isFinite(lac)) activity.lactate = lac;
    }
    if (startDate !== undefined && startDate !== null && startDate !== '') {
      const d = new Date(startDate);
      if (!Number.isNaN(d.getTime())) activity.startDate = d;
    }
    if (tssDisplayMode !== undefined) {
      if (tssDisplayMode === null || tssDisplayMode === '') {
        activity.tssDisplayMode = null;
      } else if (['manual', 'power', 'hr'].includes(String(tssDisplayMode))) {
        activity.tssDisplayMode = String(tssDisplayMode);
      }
    }
    // Saved "Smart detect" laps: array to save, empty array / null to clear.
    if (savedAutoLaps !== undefined) {
      activity.savedAutoLaps = sanitizeSavedAutoLaps(savedAutoLaps);
    }
    // User-edited start date/time. metricsManualized guards it from being
    // overwritten by the next Strava re-sync (preserveManualStravaMetrics).
    if (startDate !== undefined && startDate !== null && startDate !== '') {
      const d = new Date(startDate);
      if (!Number.isNaN(d.getTime())) {
        activity.startDate = d;
        activity.metricsManualized = true;
      }
    }

    await activity.save();
    invalidateActivitiesCacheForUser(targetUserId);
    invalidateStravaActivityCache(targetUserId, stravaId);

    // Update Training records with the same title
    if (title !== undefined && title && typeof title === 'string' && title.trim()) {
      try {
        const Training = require('../models/training');
        const newTitle = title.trim();
        
        // Build query for finding Training records
        const titleQuery = [];
        if (oldTitle && typeof oldTitle === 'string') {
          titleQuery.push(oldTitle);
        }
        titleQuery.push(newTitle);
        
        // Find Training records with the same title (old or new)
        const trainingRecords = await Training.find({
          athleteId: targetUserId ? targetUserId.toString() : String(targetUserId),
          title: { $in: titleQuery.filter(t => t) }
        });
        
        // Update all matching Training records
        for (const trainingRecord of trainingRecords) {
          if (trainingRecord.title === oldTitle || trainingRecord.title === newTitle) {
            trainingRecord.title = newTitle;
            if (description !== undefined) {
              trainingRecord.description = description || null;
            }
            await trainingRecord.save();
          }
        }
      } catch (trainingError) {
        // Log error but don't fail the request if Training update fails
        console.error('Error updating Training records:', trainingError);
      }
    }

    res.json({
      success: true,
      activity
    });
  } catch (error) {
    console.error('Error updating Strava activity:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update Garmin activity metadata (title, duration, distance, etc.)
// GET /api/integrations/garmin/activities/:id — full detail + streams + laps
// Mirrors GET /strava/activities/:id so the training-detail chart renders the
// HR/power/cadence curves and per-lap table for Garmin activities.
router.get('/garmin/activities/:id', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    if (!requester) return res.status(404).json({ error: 'User not found' });
    const role = String(requester.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(role) ||
      (requester.admin === true && role !== 'athlete');

    const garminId = String(req.params.id || '').replace(/^garmin-/, '').trim();
    if (!garminId) return res.status(400).json({ error: 'Invalid Garmin activity ID' });

    let targetUserId = requester._id;
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && isCoachLike && String(athleteIdParam) !== String(requester._id)) {
      const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
      if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
      const isLinkedCoach = athleteHasCoachUser(athlete, requester._id);
      if (!isLinkedCoach && !isAdminUser(requester)) {
        return res.status(403).json({ error: 'Not authorised to view this athlete' });
      }
      targetUserId = athlete._id;
    } else if (athleteIdParam && !isCoachLike && String(athleteIdParam) !== String(requester._id)) {
      return res.status(403).json({ error: 'You are not authorized to view this activity' });
    }

    const activity = await GarminActivity.findOne({ userId: targetUserId, garminId }).lean();
    if (!activity) return res.status(404).json({ error: 'Garmin activity not found' });

    let streamDoc = await GarminStream.findOne({ userId: targetUserId, garminId }).lean();
    if (!streamDoc) {
      streamDoc = await GarminTraceArchive.findOne({ userId: targetUserId, garminId }).lean();
      // Expired before the archive existed: ask Garmin to send it again. It
      // arrives by webhook, so this answer goes out without it.
      if (!streamDoc) requestGarminTrace(targetUserId, activity).catch(() => {});
    }
    const headline = garminHeadline(activity, streamDoc?.streams);

    res.json({
      detail: {
        id: garminId,
        name: activity.titleManual || activity.name,
        sport: garminSportOf(activity),
        start_date: activity.startDate,
        distance: activity.distance,
        moving_time: activity.movingTime ?? activity.elapsedTime,
        movingTime: activity.movingTime ?? activity.elapsedTime,
        elapsed_time: activity.elapsedTime,
        average_heartrate: activity.averageHeartRate,
        average_speed: activity.averageSpeed,
        ...headline,
      },
      streams: streamDoc?.streams || {},
      laps: Array.isArray(activity.laps) ? activity.laps : [],
      titleManual: activity.titleManual || null,
      description: activity.description || null,
      category: activity.category || null,
      movingTime: activity.movingTime ?? null,
      elapsedTime: activity.elapsedTime ?? null,
      distance: activity.distance ?? null,
      manualTss: activity.manualTss ?? null,
      tssDisplayMode: activity.tssDisplayMode ?? null,
      lactate: activity.lactate ?? null,
    });
  } catch (e) {
    console.error('Garmin activity detail error:', e.message);
    res.status(500).json({ error: 'activity_detail_failed' });
  }
});

router.put('/garmin/activities/:id', verifyToken, async (req, res) => {
  try {
    const requester = await User.findById(req.user.userId);
    if (!requester) return res.status(404).json({ error: 'User not found' });
    const role = String(requester.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(role) ||
      (requester.admin === true && role !== 'athlete');

    const garminId = String(req.params.id || '').trim();
    if (!garminId) return res.status(400).json({ error: 'Invalid Garmin activity ID' });

    let targetUserId = requester._id;
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && isCoachLike) {
      if (String(athleteIdParam) !== String(requester._id)) {
        const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
        if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
        const isLinkedCoach = athleteHasCoachUser(athlete, requester._id);
        if (!isLinkedCoach && !isAdminUser(requester)) {
          return res.status(403).json({ error: 'Not authorised to manage this athlete' });
        }
        targetUserId = athlete._id;
      }
    } else if (athleteIdParam && String(athleteIdParam) !== String(requester._id)) {
      return res.status(403).json({ error: 'You are not authorized to update this activity' });
    }

    const GarminActivity = require('../models/GarminActivity');
    const activity = await GarminActivity.findOne({ userId: targetUserId, garminId });
    if (!activity) return res.status(404).json({ error: 'Garmin activity not found' });

    const { title, description, category, movingTime, duration, elapsedTime, distance, calories, rpe, lactate, tss, tssDisplayMode, startDate } = req.body;
    if (title !== undefined) {
      activity.titleManual = (title && typeof title === 'string' && title.trim()) ? title.trim() : null;
    }
    if (description !== undefined) {
      activity.description = (description && typeof description === 'string' && description.trim()) ? description.trim() : null;
    }
    if (category !== undefined) {
      activity.category = category || null;
    }
    const durationSecs = movingTime ?? duration ?? elapsedTime;
    if (durationSecs !== undefined && durationSecs !== null && durationSecs !== '') {
      const secs = Math.max(0, Math.round(Number(durationSecs)));
      if (Number.isFinite(secs)) {
        activity.movingTime = secs;
        activity.elapsedTime = secs;
      }
    }
    if (distance !== undefined && distance !== null && distance !== '') {
      const metres = Math.max(0, Math.round(Number(distance)));
      if (Number.isFinite(metres)) activity.distance = metres;
    }
    if (rpe !== undefined && rpe !== null && rpe !== '') {
      const rpeVal = Math.max(0, Math.round(Number(rpe)));
      if (Number.isFinite(rpeVal)) activity.rpe = rpeVal;
    }
    if (lactate !== undefined && lactate !== null && lactate !== '') {
      const lac = Number(lactate);
      if (Number.isFinite(lac)) activity.lactate = lac;
    }
    if (tss !== undefined && tss !== null && tss !== '') {
      const load = Math.max(0, Math.round(Number(tss)));
      if (Number.isFinite(load)) activity.manualTss = load;
    }
    if (tssDisplayMode !== undefined) {
      if (tssDisplayMode === null || tssDisplayMode === '') {
        activity.tssDisplayMode = null;
      } else if (['manual', 'power', 'hr'].includes(String(tssDisplayMode))) {
        activity.tssDisplayMode = String(tssDisplayMode);
      }
    }

    await activity.save();
    invalidateActivitiesCacheForUser(targetUserId);
    res.json({ success: true, activity });
  } catch (error) {
    console.error('Error updating Garmin activity:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * PUT /api/integrations/garmin/activities/:id/lactate
 * Body: { lactateValues: [{ lapIndex, lactate }] }
 *
 * The Garmin twin of the Strava route below. Lactate typed against a Garmin
 * ride used to have nowhere to go: the training saved, but the reading never
 * reached the ride's laps, so the calendar — which renders laps, not training
 * results — showed the session as unmeasured.
 *
 * Unlike Strava there is no fetching laps on demand: Garmin pushes what it has
 * at import time, so if the ride has no laps stored, nothing can be attached
 * to one and the caller is told so.
 */
router.put('/garmin/activities/:id/lactate', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (!String(req.params.id || '').trim()) {
      return res.status(400).json({ error: 'Invalid Garmin activity ID' });
    }

    const lactateValues = Array.isArray(req.body?.lactateValues) ? req.body.lactateValues : [];

    // Either id shape — see findGarminActivityByEitherId.
    const activity = await findGarminActivityByEitherId(user._id, req.params.id);
    if (!activity) return res.status(404).json({ error: 'Garmin activity not found' });
    const garminId = activity.garminId;
    if (!Array.isArray(activity.laps) || activity.laps.length === 0) {
      return res.status(400).json({ error: 'No laps available for this activity' });
    }

    let applied = 0;
    lactateValues.forEach(({ lapIndex, lactate }) => {
      const i = Number(lapIndex);
      if (!Number.isInteger(i) || i < 0 || i >= activity.laps.length) return;
      activity.laps[i].lactate = (lactate === '' || lactate == null) ? null : Number(lactate);
      applied += 1;
    });

    activity.markModified('laps');
    await activity.save();
    invalidateActivitiesCacheForUser(user._id);

    // Mirror into the Training collection, exactly as the Strava path does, so
    // the session appears wherever trainings are read rather than only where
    // activities are.
    try {
      const TrainingAbl = require('../abl/trainingAbl');
      await TrainingAbl.syncTrainingFromSource('garmin', {
        ...activity.toObject(),
        laps: activity.laps,
      }, user._id.toString());
    } catch (syncError) {
      console.error('[GarminLactate] Training sync failed:', syncError.message);
      // A failed mirror must not lose the reading that was just saved.
    }

    // Coaches hear about a measured session the same way they do for Strava.
    ;(async () => {
      try {
        const actorFull = await User.findById(user._id).select('name surname role').lean();
        const actorName = actorFull ? `${actorFull.name} ${actorFull.surname}`.trim() : 'Your athlete';
        const trainingTitle = activity.titleManual || activity.name || 'a Garmin activity';
        if (!actorFull || actorFull.role !== 'coach') {
          await notifyCoachesOfAthlete(String(user._id), {
            type: 'lactate_added',
            title: 'Lactate added to training',
            body: `${actorName} added lactate values to "${trainingTitle}"`,
            resourceId: `garmin-${garminId}`,
            resourceType: 'garmin',
            fromName: actorName,
          });
        } else if (activity.userId && String(activity.userId) !== String(user._id)) {
          await notifyAthlete(String(activity.userId), {
            type: 'lactate_added',
            title: 'Lactate added to your training',
            body: `${actorName} added lactate values to "${trainingTitle}"`,
            resourceId: `garmin-${garminId}`,
            resourceType: 'garmin',
            fromName: actorName,
          });
        }
      } catch (e) {
        console.error('[GarminLactate] notification error:', e.message);
      }
    })();

    res.json({ success: true, applied, activity });
  } catch (error) {
    console.error('Error updating Garmin activity lactate:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /api/integrations/garmin/activities/:id/laps/:lapIndex
 * Garmin twin of the Strava lap deletion — same renumbering, same cache bust.
 */
router.delete('/garmin/activities/:id/laps/:lapIndex', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const garminId = String(req.params.id || '').replace(/^garmin-/i, '').trim();
    const lapIndex = parseInt(req.params.lapIndex, 10);

    const activity = await GarminActivity.findOne({ userId: user._id, garminId });
    if (!activity) return res.status(404).json({ error: 'Garmin activity not found' });
    if (!Array.isArray(activity.laps) || activity.laps.length === 0) {
      return res.status(400).json({ error: 'No laps available for this activity' });
    }
    if (!Number.isInteger(lapIndex) || lapIndex < 0 || lapIndex >= activity.laps.length) {
      return res.status(400).json({ error: 'Invalid lap index' });
    }

    activity.laps.splice(lapIndex, 1);
    activity.laps.forEach((lap, index) => { lap.lapNumber = index + 1; });
    activity.markModified('laps');
    await activity.save();
    invalidateActivitiesCacheForUser(user._id);

    res.json({ success: true, message: 'Lap deleted successfully', activity });
  } catch (error) {
    console.error('Error deleting Garmin lap:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update Strava activity laps lactate values
router.put('/strava/activities/:id/lactate', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    const { lactateValues } = req.body; // [{ lapIndex: number, lactate: number }]

    // Either id shape — see findStravaActivityByEitherId for why both exist.
    const activity = await findStravaActivityByEitherId(user._id, req.params.id);

    if (!activity) {
      return res.status(404).json({ error: 'Strava activity not found' });
    }
    // Strava's own id, for talking to Strava. Taken off the document rather
    // than off the URL, which may have carried our _id instead.
    const stravaId = activity.stravaId;

    // Initialize laps array if it doesn't exist
    if (!activity.laps || activity.laps.length === 0) {
      // Try to get laps from Strava API
      const token = await getValidStravaToken(user);
      try {
        const lapsResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}/laps`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        activity.laps = lapsResp.data || [];
      } catch (e) {
        return res.status(400).json({ error: 'No laps available for this activity' });
      }
    }

    // Update lactate values
    console.log('Updating lactate values:', { lactateValues, lapsCount: activity.laps?.length });
    lactateValues.forEach(({ lapIndex, lactate }) => {
      console.log(`Setting lactate for lapIndex ${lapIndex}: ${lactate}, lap exists: ${!!activity.laps[lapIndex]}`);
      if (activity.laps[lapIndex]) {
        activity.laps[lapIndex].lactate = lactate || null;
        console.log(`Lactate set for lapIndex ${lapIndex}:`, activity.laps[lapIndex].lactate);
      } else {
        console.warn(`Lap at index ${lapIndex} does not exist. Total laps: ${activity.laps?.length}`);
      }
    });

    await activity.save();
    console.log('Activity saved. Laps with lactate:', activity.laps?.map((lap, idx) => ({ idx, lactate: lap.lactate })).filter(l => l.lactate !== null && l.lactate !== undefined));
    // Bust /activities cache so the activity-with-new-lactate shows up in
    // Training History / "ready for lactate" / wherever activities are
    // listed, without waiting 2 minutes for the cache to expire.
    invalidateActivitiesCacheForUser(user._id);

    // Sync to Training model - sync all intervals (not just those with lactate)
    try {
      const TrainingAbl = require('../abl/trainingAbl');
      // Merge activity data with detail for sync
      const activityData = {
        ...activity.toObject(),
        name: activity.name,
        titleManual: activity.titleManual,
        description: activity.description,
        sport: activity.sport,
        startDate: activity.startDate,
        elapsedTime: activity.elapsedTime,
        movingTime: activity.movingTime,
        laps: activity.laps
      };
      await TrainingAbl.syncTrainingFromSource('strava', activityData, user._id.toString());
    } catch (syncError) {
      console.error('Error syncing to Training model:', syncError);
      // Don't fail the request if sync fails
    }

    // Notify coaches (athlete annotated Strava training with lactate) — fire-and-forget
    ;(async () => {
      try {
        const actorFull = await User.findById(user._id).select('name surname role').lean();
        const actorName = actorFull ? `${actorFull.name} ${actorFull.surname}`.trim() : 'Your athlete';
        const trainingTitle = activity.name || activity.titleManual || 'a Strava activity';

        if (!actorFull || actorFull.role !== 'coach') {
          await notifyCoachesOfAthlete(String(user._id), {
            type: 'lactate_added',
            title: 'Lactate added to training',
            body: `${actorName} added lactate values to "${trainingTitle}"`,
            resourceId: `strava-${stravaId}`,
            resourceType: 'strava',
            fromName: actorName,
          });
        } else {
          // Coach adding on behalf of athlete — notify athlete (userId from activity)
          if (activity.userId && String(activity.userId) !== String(user._id)) {
            await notifyAthlete(String(activity.userId), {
              type: 'lactate_added',
              title: 'Lactate added to your training',
              body: `${actorName} added lactate values to "${trainingTitle}"`,
              resourceId: `strava-${stravaId}`,
              resourceType: 'strava',
              fromName: actorName,
            });
          }
        }
      } catch (e) {
        console.error('[StravaLactate] notification error:', e.message);
      }
    })();

    res.json({
      success: true,
      activity
    });
  } catch (error) {
    console.error('Error updating Strava activity lactate:', error);
    res.status(500).json({ error: error.message });
  }
});

// Create a new lap from time range selection for Strava activity
router.post('/strava/activities/:id/laps', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    const stravaId = parseInt(stripStravaActivityIdPrefix(req.params.id), 10);
    const { startTime, endTime } = req.body; // startTime and endTime in seconds from activity start

    const activity = await StravaActivity.findOne({
      userId: user._id,
      stravaId: stravaId
    });

    if (!activity) {
      return res.status(404).json({ error: 'Strava activity not found' });
    }

    // Get streams from Strava API to calculate statistics
    const token = await getValidStravaToken(user);
    let streams = null;
    try {
      const streamsResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}/streams`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { keys: 'time,velocity_smooth,heartrate,watts,altitude,cadence', key_by_type: true }
      });
      streams = streamsResp.data;
    } catch (e) {
      return res.status(400).json({ error: 'Could not fetch activity streams from Strava' });
    }

    // Find data points in the selected time range
    const timeStream = channel(streams, 'time');
    const speedStream = channel(streams, 'velocity_smooth');
    const hrStream = channel(streams, 'heartrate');
    const powerStream = channel(streams, 'watts');
    const cadenceStream = channel(streams, 'cadence');
    const altitudeStream = channel(streams, 'altitude');

    const selectedIndices = [];
    for (let i = 0; i < timeStream.length; i++) {
      const time = timeStream[i];
      if (time >= startTime && time <= endTime) {
        selectedIndices.push(i);
      }
    }

    if (selectedIndices.length === 0) {
      return res.status(400).json({ error: 'No data found in selected time range' });
    }

    // Calculate statistics from selected data points
    const speeds = selectedIndices.map(i => speedStream[i]).filter(v => v && v > 0);
    const heartRates = selectedIndices.map(i => hrStream[i]).filter(v => v && v > 0);
    const powers = selectedIndices.map(i => powerStream[i]).filter(v => v && v > 0);
    const cadences = selectedIndices.map(i => cadenceStream[i]).filter(v => v && v > 0);

    const avgSpeed = speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null;
    const maxSpeed = speeds.length > 0 ? Math.max(...speeds) : null;
    const avgHeartRate = heartRates.length > 0 ? Math.round(heartRates.reduce((a, b) => a + b, 0) / heartRates.length) : null;
    const maxHeartRate = heartRates.length > 0 ? Math.max(...heartRates) : null;
    const avgPower = powers.length > 0 ? Math.round(powers.reduce((a, b) => a + b, 0) / powers.length) : null;
    const maxPower = powers.length > 0 ? Math.max(...powers) : null;
    const avgCadence = cadences.length > 0 ? Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length) : null;
    const maxCadence = cadences.length > 0 ? Math.max(...cadences) : null;
    const activitySport = activity.sport || activity.type || '';

    // Calculate distance (approximate from speed)
    const totalDistance = speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) * (endTime - startTime) / selectedIndices.length : null;

    // Calculate elapsed time
    const elapsedTime = endTime - startTime;

    // Get activity start date from Strava API detail
    let activityStartDate = null;
    try {
      const detailResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      // Use start_date_local if available (more accurate), otherwise start_date
      const startDateStr = detailResp.data.start_date_local || detailResp.data.start_date;
      if (startDateStr) {
        activityStartDate = new Date(startDateStr);
      }
    } catch (e) {
      // Fallback to activity.startDate if API call fails
      activityStartDate = activity.startDate ? new Date(activity.startDate) : new Date();
    }
    
    // Final fallback if still no date
    if (!activityStartDate || isNaN(activityStartDate.getTime())) {
      activityStartDate = activity.startDate ? new Date(activity.startDate) : new Date();
    }

    // Create new lap with startTime relative to activity start_date
    const newLap = {
      lapNumber: (activity.laps?.length || 0) + 1,
      startTime: new Date(activityStartDate.getTime() + startTime * 1000),
      elapsed_time: elapsedTime,
      moving_time: elapsedTime,
      distance: totalDistance || 0,
      average_speed: avgSpeed || 0,
      max_speed: maxSpeed || 0,
      average_heartrate: avgHeartRate,
      max_heartrate: maxHeartRate,
      average_watts: avgPower,
      max_watts: maxPower,
      average_cadence: stravaHalfCadenceToSpm(avgCadence, activitySport) ?? avgCadence,
      max_cadence: stravaHalfCadenceToSpm(maxCadence, activitySport) ?? maxCadence
    };

    // Initialize laps array if it doesn't exist
    if (!activity.laps) {
      activity.laps = [];
    }
    activity.laps.push(newLap);

    await activity.save();

    res.json({
      success: true,
      lap: newLap,
      activity
    });
  } catch (error) {
    console.error('Error creating Strava lap:', error);
    res.status(500).json({ error: error.message });
  }
});

// Bulk create laps from detected intervals
router.post('/strava/activities/:id/laps/bulk', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    const stravaId = parseInt(stripStravaActivityIdPrefix(req.params.id), 10);
    const intervals = Array.isArray(req.body.intervals) ? req.body.intervals : [];
    
    if (!intervals.length) {
      return res.status(400).json({ error: 'No intervals provided' });
    }

    const activity = await StravaActivity.findOne({
      userId: user._id,
      stravaId: stravaId
    });

    if (!activity) {
      return res.status(404).json({ error: 'Strava activity not found' });
    }

    const token = await getValidStravaToken(user);
    let streams = null;
    try {
      const streamsResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}/streams`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { keys: 'time,velocity_smooth,heartrate,watts,altitude,cadence', key_by_type: true }
      });
      streams = streamsResp.data;
    } catch (e) {
      return res.status(400).json({ error: 'Could not fetch activity streams from Strava' });
    }

    // Fetch activity detail once to determine start date
    let activityStartDate = null;
    try {
      const detailResp = await stravaGetInteractive(`https://www.strava.com/api/v3/activities/${stravaId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const startDateStr = detailResp.data.start_date_local || detailResp.data.start_date;
      if (startDateStr) {
        activityStartDate = new Date(startDateStr);
      }
    } catch (e) {
      activityStartDate = activity.startDate ? new Date(activity.startDate) : new Date();
    }

    if (!activityStartDate || isNaN(activityStartDate.getTime())) {
      activityStartDate = activity.startDate ? new Date(activity.startDate) : new Date();
    }

    const activityStartMs = activityStartDate.getTime();

    const timeStream = channel(streams, 'time');
    const speedStream = channel(streams, 'velocity_smooth');
    const hrStream = channel(streams, 'heartrate');
    const powerStream = channel(streams, 'watts');
    const cadenceStream = channel(streams, 'cadence');

    if (!timeStream.length) {
      return res.status(400).json({ error: 'No time stream data available' });
    }

    const activitySport = activity.sport || activity.type || '';

    const buildLapKey = (lap) => {
      const startTime = lap.startTime || lap.start_date;
      if (startTime) {
        const time = new Date(startTime).getTime();
        if (!Number.isNaN(time)) {
          return `time_${Math.floor(time / 1000)}`;
        }
      }
      if (lap.lapNumber !== undefined && lap.lapNumber !== null) {
        return `lap_${lap.lapNumber}`;
      }
      const elapsedTime = Math.round(lap.elapsed_time || 0);
      const distance = Math.round((lap.distance || 0) * 10) / 10;
      const power = Math.round((lap.average_watts || 0) * 10) / 10;
      return `fallback_t${elapsedTime}_d${distance}_p${power}`;
    };

    const existingKeys = new Set();
    if (activity.laps && activity.laps.length > 0) {
      activity.laps.forEach(lap => {
        const key = buildLapKey(lap);
        if (key) existingKeys.add(key);
      });
    }

    const computeStatsForInterval = (startTime, endTime) => {
      if (endTime <= startTime) return null;
      const selectedIndices = [];
      for (let i = 0; i < timeStream.length; i++) {
        const time = timeStream[i];
        if (time >= startTime && time <= endTime) {
          selectedIndices.push(i);
        }
        if (time > endTime) {
          break;
        }
      }

      if (!selectedIndices.length) {
        return null;
      }

      const collectValues = (stream) => selectedIndices.map(i => stream[i]).filter(v => v && v > 0);

      const speeds = collectValues(speedStream);
      const heartRates = collectValues(hrStream);
      const powers = collectValues(powerStream);
      const cadences = collectValues(cadenceStream);

      const avg = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
      const max = (values) => values.length ? Math.max(...values) : null;

      const avgSpeed = avg(speeds);
      const avgHeartRate = heartRates.length ? Math.round(avg(heartRates)) : null;
      const avgPower = powers.length ? Math.round(avg(powers)) : null;
      const avgCadence = cadences.length ? Math.round(avg(cadences)) : null;
      const maxCadenceVal = max(cadences);

      const duration = endTime - startTime;
      const totalDistance = avgSpeed ? avgSpeed * duration : 0;

      return {
        elapsed_time: duration,
        moving_time: duration,
        distance: totalDistance || 0,
        average_speed: avgSpeed || 0,
        max_speed: max(speeds) || 0,
        average_heartrate: avgHeartRate,
        max_heartrate: max(heartRates) || null,
        average_watts: avgPower,
        max_watts: max(powers) || null,
        average_cadence: stravaHalfCadenceToSpm(avgCadence, activitySport) ?? avgCadence,
        max_cadence: stravaHalfCadenceToSpm(maxCadenceVal, activitySport) ?? maxCadenceVal
      };
    };

    const results = {
      created: 0,
      skipped: {
        duplicates: 0,
        invalid: 0,
        empty: 0
      }
    };

    const newLaps = [];

    intervals.forEach((interval) => {
      const start = typeof interval.startTime === 'number' ? interval.startTime : interval.start;
      const end = typeof interval.endTime === 'number' ? interval.endTime : interval.end;

      if (!isFinite(start) || !isFinite(end) || end <= start) {
        results.skipped.invalid += 1;
        return;
      }

      const duration = end - start;
      if (duration < 5) {
        results.skipped.invalid += 1;
        return;
      }

      const lapStartDate = new Date(activityStartMs + start * 1000);
      const lapKey = buildLapKey({ startTime: lapStartDate.toISOString(), elapsed_time: duration });

      if (lapKey && existingKeys.has(lapKey)) {
        results.skipped.duplicates += 1;
        return;
      }

      const stats = computeStatsForInterval(start, end);
      if (!stats) {
        results.skipped.empty += 1;
        return;
      }

      const newLap = {
        lapNumber: (activity.laps?.length || 0) + newLaps.length + 1,
        startTime: lapStartDate,
        ...stats
      };

      newLaps.push(newLap);
      if (lapKey) {
        existingKeys.add(lapKey);
      }
    });

    if (!newLaps.length) {
      return res.json({ success: false, created: 0, ...results });
    }

    activity.laps = activity.laps ? activity.laps.concat(newLaps) : newLaps;
    await activity.save();

    results.created = newLaps.length;

    res.json({
      success: true,
      created: newLaps.length,
      skipped: results.skipped,
      activity
    });
  } catch (error) {
    console.error('Error creating Strava laps in bulk:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete a lap from Strava activity
router.delete('/strava/activities/:id/laps/:lapIndex', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    const stravaId = parseInt(stripStravaActivityIdPrefix(req.params.id), 10);
    const lapIndex = parseInt(req.params.lapIndex);

    const activity = await StravaActivity.findOne({
      userId: user._id,
      stravaId: stravaId
    });

    if (!activity) {
      return res.status(404).json({ error: 'Strava activity not found' });
    }

    if (!activity.laps || activity.laps.length === 0) {
      return res.status(400).json({ error: 'No laps available for this activity' });
    }

    if (lapIndex < 0 || lapIndex >= activity.laps.length) {
      return res.status(400).json({ error: 'Invalid lap index' });
    }

    // Remove the lap at the specified index
    activity.laps.splice(lapIndex, 1);
    
    // Update lap numbers for remaining laps
    activity.laps.forEach((lap, index) => {
      lap.lapNumber = index + 1;
    });

    await activity.save();
    invalidateActivitiesCacheForUser(user._id);

    res.json({
      success: true,
      message: 'Lap deleted successfully',
      activity
    });
  } catch (error) {
    console.error('Error deleting Strava lap:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update user avatar from Strava
router.post('/strava/update-avatar', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const token = await getValidStravaToken(user);
    if (!token) {
      return res.status(400).json({ error: 'Strava not connected or token invalid. Reconnect in Settings.' });
    }

    // Get athlete profile from Strava
    const athleteResp = await axios.get('https://www.strava.com/api/v3/athlete', {
      headers: { Authorization: `Bearer ${token}` }
    });

    const athlete = athleteResp.data;
    console.log('Strava athlete data:', {
      profile: athlete?.profile,
      profile_large: athlete?.profile_large,
      profile_medium: athlete?.profile_medium
    });
    
    if (athlete?.profile && athlete.profile !== 'avatar/athlete/large.png') {
      const avatarUrl = stravaAvatarUrlFrom(athlete);

      if (avatarUrl) {
        // Use findByIdAndUpdate to ensure the update is saved properly
        const updatedUser = await User.findByIdAndUpdate(
          req.user.userId,
          { $set: { avatar: avatarUrl, 'strava.avatarRefreshedAt': new Date() } },
          { new: true, runValidators: true }
        );
        
        if (!updatedUser) {
          return res.status(404).json({ error: 'User not found after update' });
        }
        
        // Verify the update was saved
        const verifyUser = await User.findById(req.user.userId);
        console.log('Avatar saved to database:', {
          userId: verifyUser._id,
          avatar: verifyUser.avatar,
          avatarType: typeof verifyUser.avatar
        });
      
      return res.json({ 
        success: true, 
          avatar: verifyUser.avatar,
        message: 'Avatar updated from Strava'
      });
      } else {
        return res.status(404).json({ error: 'No valid Strava profile picture URL found' });
      }
    } else {
      return res.status(404).json({ error: 'No Strava profile picture available' });
    }
  } catch (error) {
    console.error('Error updating avatar from Strava:', error.response?.data || error.message);
    if (error.response?.status === 429) {
      return res.status(429).json({ error: 'Strava API rate limit exceeded' });
    }
    res.status(500).json({ error: error.message });
  }
});

// ─── Auto-classify Strava activities ────────────────────────────────────────

/** Normalise sport string to 'cycling' | 'running' | 'swimming' | null */
function _acNormSport(sport) {
  const s = String(sport || '').toLowerCase();
  if (s.includes('run') || s.includes('walk') || s.includes('hike')) return 'running';
  if (s.includes('swim')) return 'swimming';
  if (s.includes('ride') || s.includes('cycl') || s.includes('bike') || s.includes('virtual')) return 'cycling';
  return null;
}

function _acParseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Find which zone key a metric value falls in, using the same robust logic as the client */
function _acFindZone(metric, zonesObj) {
  if (!metric || !zonesObj) return null;
  const keys = ['zone1', 'zone2', 'zone3', 'zone4', 'zone5'];
  let prevMax = null;
  let lastValidKey = null;
  let lastValidMax = null;
  for (const zKey of keys) {
    const def = zonesObj[zKey];
    if (!def) continue;
    let min = _acParseNum(def.min);
    const max = def.max === undefined ? null : _acParseNum(def.max);
    if (min === null && prevMax !== null) min = prevMax;
    if (min === null) { prevMax = max ?? prevMax; continue; }
    if (max === null || max === Infinity) {
      if (metric >= min) return zKey;
      prevMax = min; continue;
    }
    const lo = Math.min(min, max), hi = Math.max(min, max);
    if (metric >= lo && metric <= hi) return zKey;
    prevMax = hi;
    lastValidKey = zKey;
    if (lastValidMax === null || hi > lastValidMax) lastValidMax = hi;
  }
  if (lastValidKey && lastValidMax !== null && metric > lastValidMax) return lastValidKey;
  return null;
}

const _AC_ZONE_CAT = { zone1: 'endurance', zone2: 'zone2', zone3: 'lt1', zone4: 'lt2', zone5: 'vo2max' };
const _AC_CAT_LABEL = { endurance: 'Endurance', zone2: 'Zone 2', lt1: 'LT1', lt2: 'LT2', vo2max: 'VO₂max', tempo: 'Tempo', hills: 'Hills' };
const _AC_SPORT_LABEL = { cycling: 'Ride', running: 'Run', swimming: 'Swim' };

/**
 * Interval-aware dominant zone detection.
 * If the activity has repeating lap intervals, classify based on the work laps
 * (not the overall average which is diluted by warmup/recovery laps).
 */
function _acFindDominantZone(act, normSport, pZones, hZones) {
  // Try interval-aware classification first
  if (Array.isArray(act.laps) && act.laps.length >= 3) {
    const significantLaps = act.laps.filter(l => (l.elapsed_time || l.moving_time || 0) >= 60);
    if (significantLaps.length >= 3) {
      const durations = significantLaps.map(l => l.elapsed_time || l.moving_time || 0).sort((a, b) => a - b);
      const medDur = durations[Math.floor(durations.length / 2)];
      // Work laps: within 70–130% of median duration
      const workLaps = significantLaps.filter(l => {
        const d = l.elapsed_time || l.moving_time || 0;
        return d >= medDur * 0.7 && d <= medDur * 1.3;
      });
      if (workLaps.length >= 2) {
        const avgPowers = workLaps.map(l => l.average_watts || null).filter(v => v != null && v > 0);
        const avgHRs = workLaps.map(l => l.average_heartrate || null).filter(v => v != null && v > 0);
        const workPower = avgPowers.length ? avgPowers.reduce((a, b) => a + b) / avgPowers.length : null;
        const workHR = avgHRs.length ? avgHRs.reduce((a, b) => a + b) / avgHRs.length : null;
        let zone = null;
        if (workPower && normSport === 'cycling') zone = _acFindZone(workPower, pZones);
        if (!zone && workHR) zone = _acFindZone(workHR, hZones);
        if (!zone && workPower && normSport !== 'cycling') zone = _acFindZone(workPower, pZones);
        if (zone) return zone;
      }
    }
  }
  // Fall back to overall averages
  const powerMetric = normSport === 'cycling'
    ? (act.weightedAveragePower || act.averagePower || null)
    : (act.averagePower || null);
  const hrMetric = act.averageHeartRate || null;
  let zone = null;
  if (powerMetric && normSport === 'cycling') zone = _acFindZone(powerMetric, pZones);
  if (!zone && hrMetric) zone = _acFindZone(hrMetric, hZones);
  if (!zone && powerMetric && normSport !== 'cycling') zone = _acFindZone(powerMetric, pZones);
  return zone;
}

/**
 * Title-based categorization — the highest-confidence signal we have.
 * If the user (or their device) explicitly named the workout "4x5 VO2max"
 * or "Threshold 3x10", we should respect that even when the interval data
 * disagrees (averaged-out HR, missing power meter, GPS noise, etc.).
 *
 * Matching is case-insensitive and tolerant of subscript glyphs (VO₂max),
 * spaces (VO2 max) and various separators. Order matters: more specific
 * patterns are checked first so "VO2max threshold mix" lands as vo2max
 * rather than lt2.
 *
 * Returns: { category: string|null, matchedKeyword: string|null }
 */
function _acCategorizeByTitle(title) {
  const raw = String(title || '').trim();
  if (!raw) return { category: null, matchedKeyword: null };

  // Normalise: lowercase + collapse runs of whitespace + drop subscript ₂.
  const t = raw
    .toLowerCase()
    .replace(/[₂]/g, '2')
    .replace(/\s+/g, ' ');

  // Ordered: most-specific first. Each entry returns the category if the
  // regex matches anywhere in the normalised title.
  const PATTERNS = [
    // VO2max — single most-recognisable keyword, also catch "z5" / "zone 5"
    { re: /\bvo\s?2\s?max\b/,                            cat: 'vo2max', kw: 'VO2max' },
    { re: /\bvo2\b/,                                     cat: 'vo2max', kw: 'VO2' },
    { re: /\b(zone\s?5|z\s?5|z5)\b/,                     cat: 'vo2max', kw: 'Z5' },

    // LT2 / threshold / FTP — same physiological intent
    { re: /\blt\s?2\b/,                                  cat: 'lt2',    kw: 'LT2' },
    { re: /\bthreshold\b/,                               cat: 'lt2',    kw: 'threshold' },
    { re: /\bsweet\s?spot\b/,                            cat: 'lt2',    kw: 'sweet spot' },
    { re: /\bftp\b/,                                     cat: 'lt2',    kw: 'FTP' },
    { re: /\b(práh|prah)\b/,                             cat: 'lt2',    kw: 'práh' },
    { re: /\b(zone\s?4|z\s?4|z4)\b/,                     cat: 'lt2',    kw: 'Z4' },

    // LT1 — aerobic threshold
    { re: /\blt\s?1\b/,                                  cat: 'lt1',    kw: 'LT1' },
    { re: /\baerobic\s+threshold\b/,                     cat: 'lt1',    kw: 'aerobic threshold' },
    { re: /\b(zone\s?3|z\s?3|z3)\b/,                     cat: 'lt1',    kw: 'Z3' },

    // Tempo — between LT1 and LT2 in many models; UI has its own category
    { re: /\btempo\b/,                                   cat: 'tempo',  kw: 'tempo' },

    // Hills
    { re: /\b(hill|hills|hilly|climb|climbs|climbing|kopc?[áa]ky|kopec)\b/, cat: 'hills', kw: 'hills' },

    // Easy / endurance / long
    { re: /\b(zone\s?2|z\s?2|z2)\b/,                     cat: 'zone2',     kw: 'Z2' },
    { re: /\bendurance\b/,                               cat: 'endurance', kw: 'endurance' },
    { re: /\b(long\s+ride|long\s+run|long\s+swim|dlouh[áy])\b/, cat: 'endurance', kw: 'long' },
    { re: /\b(recovery|spin|easy)\b/,                    cat: 'endurance', kw: 'easy' }, // recovery isn't in matrix → use endurance
    { re: /\b(zone\s?1|z\s?1|z1)\b/,                     cat: 'endurance', kw: 'Z1' },
  ];

  for (const { re, cat, kw } of PATTERNS) {
    if (re.test(t)) {
      return { category: cat, matchedKeyword: kw };
    }
  }
  return { category: null, matchedKeyword: null };
}

/**
 * Per-interval categorization.
 * Looks at each significant work lap individually and decides the category
 * based on how many fell into which zone — rather than picking the average
 * (which "endurance-rounds out" a VO2max session as Tempo, etc.).
 *
 * Rules (in priority order; first match wins, no auto-set otherwise):
 *   1. ANY work lap reached zone5  → 'vo2max'
 *      A single all-out interval is unambiguous. We don't require multiple
 *      because a 3×3' VO2max set always has the rest of the session at
 *      easier zones — averaging hides the intent.
 *   2. ≥2 work laps in zone4       → 'lt2'  (threshold)
 *   3. ≥2 work laps in zone3       → 'lt1'  (sweet-spot / tempo-lite)
 *   4. Otherwise                   → null   (let the user pick — endurance
 *      / recovery / zone2 are too easy to mis-detect from interval data
 *      alone; leaving it blank is friendlier than guessing wrong).
 *
 * Returns: { category: string|null, evidence: { vo2max, lt2, lt1, considered } }
 */
function _acCategorizeByIntervals(act, normSport, pZones, hZones) {
  if (!Array.isArray(act.laps) || act.laps.length === 0) {
    return { category: null, evidence: { vo2max: 0, lt2: 0, lt1: 0, considered: 0 } };
  }

  // Significant = at least 60s long — short laps are typically transitions
  // (start/stop of a hill, water break, lap-button taps).
  const significantLaps = act.laps.filter(
    (l) => (l.elapsed_time || l.moving_time || 0) >= 60,
  );
  if (significantLaps.length === 0) {
    return { category: null, evidence: { vo2max: 0, lt2: 0, lt1: 0, considered: 0 } };
  }

  // Identify "work" laps — within 70-130 % of the median lap duration of
  // significant laps. This filters out the long warm-up / cool-down so an
  // 8×3' threshold session isn't pulled down by a 20' easy spin at the end.
  // If lap structure is uniform (no warm-up/cool-down — e.g. group ride),
  // ALL significant laps count as work.
  const durations = significantLaps
    .map((l) => l.elapsed_time || l.moving_time || 0)
    .sort((a, b) => a - b);
  const medDur = durations[Math.floor(durations.length / 2)];
  let workLaps = significantLaps.filter((l) => {
    const d = l.elapsed_time || l.moving_time || 0;
    return d >= medDur * 0.7 && d <= medDur * 1.3;
  });
  // Safety: if filtering left us with <2 laps but the activity *has* lots
  // of structure, fall back to all significant laps — better to classify
  // off a noisier sample than to bail entirely.
  if (workLaps.length < 2 && significantLaps.length >= 3) {
    workLaps = significantLaps;
  }
  if (workLaps.length === 0) {
    return { category: null, evidence: { vo2max: 0, lt2: 0, lt1: 0, considered: 0 } };
  }

  // For each work lap, decide its zone by power (preferred for cycling) or HR.
  const zoneCounts = { zone1: 0, zone2: 0, zone3: 0, zone4: 0, zone5: 0 };
  let considered = 0;
  for (const lap of workLaps) {
    const power = lap.average_watts;
    const hr = lap.average_heartrate;
    let z = null;
    if (normSport === 'cycling' && power && power > 0) {
      z = _acFindZone(power, pZones);
    }
    if (!z && hr && hr > 0) {
      z = _acFindZone(hr, hZones);
    }
    if (!z && power && power > 0) {
      // Last-resort for run/swim where pZones is sometimes set.
      z = _acFindZone(power, pZones);
    }
    if (z && zoneCounts[z] !== undefined) {
      zoneCounts[z] += 1;
      considered += 1;
    }
  }

  const evidence = {
    vo2max: zoneCounts.zone5,
    lt2: zoneCounts.zone4,
    lt1: zoneCounts.zone3,
    considered,
  };

  if (zoneCounts.zone5 >= 1) return { category: 'vo2max', evidence };
  if (zoneCounts.zone4 >= 2) return { category: 'lt2',    evidence };
  if (zoneCounts.zone3 >= 2) return { category: 'lt1',    evidence };
  return { category: null, evidence };
}

/**
 * Per-lap interval-type classification for structured workouts.
 *
 * Given the laps of a workout that's already been categorised as vo2max /
 * lt2 / lt1 / tempo, decide for each lap whether it's a:
 *   - 'warmup'   — easier than the work effort, sits at the start
 *   - 'work'     — the target-intensity interval
 *   - 'recovery' — easier than work, sits between work laps
 *   - 'cooldown' — easier than work, sits at the end
 *
 * The classifier uses three signals in priority order:
 *   1. Lap zone vs the target zone for the category (zone5 for vo2max,
 *      zone4 for lt2, zone3 for lt1). Anything inside the target zone or
 *      higher counts as a work lap.
 *   2. Power / HR delta vs the work-lap mean — laps notably below work
 *      effort are warmup/recovery/cooldown.
 *   3. Position in the workout — first sub-work lap = warmup, last = cooldown,
 *      sub-work laps sandwiched between two work laps = recovery.
 *
 * For non-structured categories (endurance, zone2, hills, recovery) we
 * skip lap typing entirely — those are continuous efforts, not intervals.
 *
 * @param {Array}  laps        Strava lap shape (average_watts, average_heartrate, elapsed_time…)
 * @param {string} normSport   'cycling' | 'running' | 'swimming'
 * @param {object} pZones      Power zones for that sport
 * @param {object} hZones      HR zones for that sport
 * @param {string} category    'vo2max' | 'lt2' | 'lt1' | 'tempo' | …
 *
 * @returns {Array<string|null>} Parallel array of 'warmup'/'work'/'recovery'/
 *   'cooldown' or null when we can't decide for that lap. Same length as `laps`.
 *   Returns null (instead of an array) when the workout isn't structured.
 */
function _acClassifyLapTypes(laps, normSport, pZones, hZones, category) {
  if (!Array.isArray(laps) || laps.length < 2) return null;

  const STRUCTURED = new Set(['vo2max', 'lt2', 'lt1', 'tempo']);
  if (!STRUCTURED.has(category)) return null;

  // Which zone counts as "work" for this category.
  const TARGET_ZONE = {
    vo2max: 'zone5',
    lt2:    'zone4',
    lt1:    'zone3',
    tempo:  'zone3',  // tempo overlaps LT1 in most models
  }[category];

  // Pull a metric we can compare per lap. Cycling prefers power, running/swim
  // fall back to HR. Same priority chain as the existing zone-finder.
  const metricFor = (lap) => {
    if (normSport === 'cycling' && lap?.average_watts > 0) {
      return { val: lap.average_watts, kind: 'power' };
    }
    if (lap?.average_heartrate > 0) {
      return { val: lap.average_heartrate, kind: 'hr' };
    }
    if (lap?.average_watts > 0) {
      return { val: lap.average_watts, kind: 'power' };
    }
    return null;
  };

  // First pass — figure out which laps reached the target zone.
  // Laps with no usable metric stay null (we won't lie about them).
  const types = new Array(laps.length).fill(null);
  const isWork = new Array(laps.length).fill(false);

  for (let i = 0; i < laps.length; i++) {
    const m = metricFor(laps[i]);
    if (!m) continue;
    const zones = m.kind === 'power' ? pZones : hZones;
    const z = _acFindZone(m.val, zones);
    // Work = at or above target zone for the category. zone5 trumps zone4
    // trumps zone3 so an LT2 set with a couple of accidental VO2max bursts
    // still gets all hard laps marked as work.
    const ZONE_RANK = { zone1: 1, zone2: 2, zone3: 3, zone4: 4, zone5: 5 };
    const targetRank = ZONE_RANK[TARGET_ZONE] || 4;
    if (z && ZONE_RANK[z] >= targetRank) {
      isWork[i] = true;
      types[i] = 'work';
    }
  }

  const workCount = isWork.filter(Boolean).length;
  if (workCount === 0) return null; // not actually a structured workout

  // Second pass — assign warmup/cooldown/recovery to non-work laps.
  // Skip laps with no metric (stay null — better than guessing wrong).
  const firstWorkIdx = isWork.indexOf(true);
  const lastWorkIdx  = isWork.lastIndexOf(true);

  for (let i = 0; i < laps.length; i++) {
    if (types[i] !== null) continue; // already 'work'
    if (!metricFor(laps[i])) continue; // unknown — leave null

    if (i < firstWorkIdx) {
      types[i] = 'warmup';
    } else if (i > lastWorkIdx) {
      types[i] = 'cooldown';
    } else {
      // Between two work laps → recovery.
      types[i] = 'recovery';
    }
  }

  return types;
}

// ─── Title generation helpers ────────────────────────────────────────────────

/**
 * Round a distance to a human-friendly value used in workout titles.
 *
 *   991m  → "1km"
 *   850m  → "900m"
 *   2.3km → "2.5km"
 *   4.7km → "5km"
 *   18.5km → "19km"
 *
 * Granularity escalates with size — sub-1km rounds to nearest 100m,
 * 1-5km to nearest 0.5km, 5km+ to whole km. Anything close to a round
 * km gets bumped up (991m reads as "1km" not "990m").
 */
function _acFormatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 100) return null;
  // Bump up if within 5 % of the next whole km — "1km" reads much better
  // than "990m" or "1.0km" for an essentially-round value.
  if (meters >= 950 && meters < 1050) return '1km';
  if (meters < 1000) return `${Math.round(meters / 100) * 100}m`;

  const km = meters / 1000;
  if (km < 5) {
    // 1-5 km — nearest 0.5
    const half = Math.round(km * 2) / 2;
    return Number.isInteger(half) ? `${half}km` : `${half.toFixed(1)}km`;
  }
  // 5km+ — whole km
  return `${Math.round(km)}km`;
}

/**
 * Round an interval duration for the "5×N" title chunk.
 *
 *   45s  → "45s"
 *   90s  → "1:30'"
 *   180s → "3'"
 *   195s → "3:15'"   (rounded to nearest 15 s)
 *   600s → "10'"
 *
 * Sub-minute keeps seconds; 1-10 min uses MM:SS rounded to nearest 15 s
 * (cleans up watch-clipped intervals like 178 s = "3:00'"); 10 min+
 * collapses to whole minutes because the seconds don't help readability.
 */
function _acFormatIntervalDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 15) return null;
  if (seconds < 60) {
    return `${Math.round(seconds / 5) * 5}s`;
  }
  const min = seconds / 60;
  if (min < 10) {
    // Round to nearest 15-s grid so 178 s reads as 3:00 instead of 2:58.
    const rounded = Math.round(seconds / 15) * 15;
    const m = Math.floor(rounded / 60);
    const s = rounded % 60;
    if (s === 0) return `${m}'`;
    return `${m}:${String(s).padStart(2, '0')}'`;
  }
  return `${Math.round(min)}'`;
}

/**
 * Decide whether a set of laps look like a *real* interval workout vs the
 * watch's auto-distance / auto-time laps. Returns the count + duration of
 * the work laps, or null when the laps are uniform (= auto splits).
 *
 * Heuristic: real intervals show a clear bimodal split between long-ish
 * work and short rest (or sharp metric differences). Auto laps are all
 * roughly the same length (every-km splits in a 4:30/km run = 14 laps of
 * ~270 s each). We measure the duration coefficient of variation —
 * uniform laps stay below ~15 %.
 */
function _acDetectIntervalStructure(laps) {
  if (!Array.isArray(laps) || laps.length < 4) return null;
  const active = laps.filter((l) => (l.elapsed_time || l.moving_time || 0) > 20);
  if (active.length < 3 || active.length > 30) return null;

  const durations = active.map((l) => l.elapsed_time || l.moving_time || 0);
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
  const variance = durations.reduce((a, b) => a + (b - mean) ** 2, 0) / durations.length;
  const stddev = Math.sqrt(variance);
  const cv = mean > 0 ? stddev / mean : 0;

  // Uniform laps (auto-splits) → CV is tiny. Real intervals usually
  // alternate work/rest → CV > 0.25.
  if (cv < 0.2) return null;

  // Find work laps (cluster around the median duration ± 30 %).
  const sorted = [...durations].sort((a, b) => a - b);
  const medDur = sorted[Math.floor(sorted.length / 2)];
  const workLaps = active.filter((l) => {
    const d = l.elapsed_time || l.moving_time || 0;
    return d >= medDur * 0.7 && d <= medDur * 1.3;
  });
  if (workLaps.length < 2) return null;

  return { count: workLaps.length, medianSec: medDur };
}

/** Build a human-readable title for the activity */
function _acBuildTitle(category, sport, movingTimeSec, distanceM, laps) {
  const sLabel = _AC_SPORT_LABEL[sport] || 'Workout';
  const cLabel = _AC_CAT_LABEL[category] || '';

  // Cycling — prefer the time-interval pattern when the laps look like
  // structured intervals. Bike intervals are almost always defined by
  // time (3×8', 5×3', etc.), and a power meter set to 'auto-lap by km'
  // gives the same uniform-duration trap as runs but in time terms, so
  // the CV check filters those out too.
  if (sport === 'cycling') {
    const intervals = _acDetectIntervalStructure(laps);
    if (intervals) {
      const dStr = _acFormatIntervalDuration(intervals.medianSec);
      if (dStr) {
        const reps = `${intervals.count}×${dStr}`;
        return cLabel ? `${reps} ${cLabel} ${sLabel}` : `${reps} ${sLabel}`;
      }
    }
    // Fallback for cycling: distance for ≥10 km rides, otherwise duration.
    const distStr = distanceM >= 10000 ? _acFormatDistance(distanceM) : null;
    if (distStr) {
      return cLabel ? `${distStr} ${cLabel} ${sLabel}` : `${distStr} ${sLabel}`;
    }
    const mins = Math.round((movingTimeSec || 0) / 60);
    return cLabel ? `${mins}' ${cLabel} ${sLabel}` : `${mins}' ${sLabel}`;
  }

  // Running / Swimming — distance is the natural unit. Most run laps are
  // 1 km auto-splits (16 laps of 4:32 = uniform, NOT an interval workout).
  // Default to a rounded distance title; only fall back to interval-rep
  // format when the lap durations show real variance (work/rest).
  if (sport === 'running' || sport === 'swimming') {
    const minDist = sport === 'swimming' ? 400 : 1000;
    const distStr = distanceM >= minDist ? _acFormatDistance(distanceM) : null;
    if (distStr) {
      return cLabel ? `${distStr} ${cLabel} ${sLabel}` : `${distStr} ${sLabel}`;
    }
    // Short or unknown-distance — try interval pattern as a fallback.
    const intervals = _acDetectIntervalStructure(laps);
    if (intervals) {
      const dStr = _acFormatIntervalDuration(intervals.medianSec);
      if (dStr) {
        const reps = `${intervals.count}×${dStr}`;
        return cLabel ? `${reps} ${cLabel} ${sLabel}` : `${reps} ${sLabel}`;
      }
    }
    // Last resort — duration.
    const mins = Math.round((movingTimeSec || 0) / 60);
    return cLabel ? `${mins}' ${cLabel} ${sLabel}` : `${mins}' ${sLabel}`;
  }

  // Unknown sport — duration only.
  const mins = Math.round((movingTimeSec || 0) / 60);
  return cLabel ? `${mins}' ${cLabel} ${sLabel}` : `${mins}' ${sLabel}`;
}

/**
 * GET /api/integrations/strava/auto-classify
 * Returns proposed category + title for uncategorised activities.
 * Query params: sport (all|cycling|running|swimming), skipCategorized (true|false), limit (int)
 */
router.get('/strava/auto-classify', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).lean();
    if (!user) return res.status(401).json({ error: 'User not found' });

    const { sport = 'all', skipCategorized = 'true', limit = '300', skipTitle = 'false' } = req.query;
    // When the client passes ?skipTitle=true, every title-keyword match is
    // ignored. Interval analysis + dominant-zone fallback still run normally.
    // Lets the user say "classify purely from my zone data, don't trust
    // workout names" without having to flip every individual category in
    // Settings → Categories.
    const skipTitleAll = String(skipTitle) === 'true';

    const query = { userId: user._id };
    if (skipCategorized === 'true') query.category = { $in: [null, undefined, ''] };

    const activities = await StravaActivity.find(query)
      .select('_id stravaId name sport startDate movingTime elapsedTime distance averageHeartRate averagePower weightedAveragePower total_elevation_gain titleManual category laps')
      .sort({ startDate: -1 })
      .limit(Math.min(parseInt(limit) || 300, 1000))
      .lean();

    const powerZones = user.powerZones || {};
    const hrZones = user.heartRateZones || {};

    const proposals = [];
    for (const act of activities) {
      const normSport = _acNormSport(act.sport);
      if (!normSport) continue;
      if (sport !== 'all' && normSport !== sport) continue;

      const pZones = powerZones[normSport] || {};
      const hZones = hrZones[normSport] || {};

      // Elevation-based hills detection (>20m gain per km)
      const elevPerKm = act.total_elevation_gain && act.distance > 0
        ? (act.total_elevation_gain / (act.distance / 1000))
        : 0;
      const isHillsWorkout = elevPerKm > 20;

      // Step 0 — Title-based detection. Highest confidence: if the user
      // explicitly named the workout "4x5 VO2max" / "Threshold" we should
      // trust that even when the interval data is noisy or absent.
      //
      // Suppressed entirely when the request set ?skipTitle=true so the
      // user can deliberately classify by zone/lap data only (e.g. their
      // titles are auto-generated junk).
      const titleText = act.titleManual || act.name || '';
      const { category: titleCategory, matchedKeyword } = skipTitleAll
        ? { category: null, matchedKeyword: null }
        : _acCategorizeByTitle(titleText);

      // Step 1 — Per-interval categorization: VO2max if ANY lap reached
      // zone5, else LT2/LT1 if ≥2 laps in zone4/zone3. Returns null when
      // the evidence is inconclusive (rather than guessing "endurance"
      // and being wrong half the time).
      const { category: intervalCategory, evidence } = _acCategorizeByIntervals(
        act, normSport, pZones, hZones,
      );

      // Step 2 — Fall back to the dominant-zone heuristic only for clear
      // signals: hills (terrain-based) or for the legacy single-zone
      // workouts (zone1=endurance, zone2). We deliberately DON'T let the
      // fallback re-label something as lt1/lt2/vo2max — those should
      // come from the per-interval check or not at all.
      const dominantZone = (titleCategory || intervalCategory)
        ? null
        : _acFindDominantZone(act, normSport, pZones, hZones);

      // Priority: title > intervals > dominant-zone > hills > skip.
      let category = titleCategory || intervalCategory;
      if (!category) {
        if (isHillsWorkout && !dominantZone) {
          category = 'hills';
        } else if (dominantZone === 'zone1' || dominantZone === 'zone2') {
          // Only confidently low-intensity zones — don't auto-set lt1+
          // from the average.
          category = _AC_ZONE_CAT[dominantZone] || null;
          if (isHillsWorkout && elevPerKm > 35) category = 'hills';
        } else if (isHillsWorkout && elevPerKm > 35) {
          category = 'hills';
        }
      }

      if (!category) continue; // honest "don't know" — skip the proposal

      const title = _acBuildTitle(category, normSport, act.movingTime || act.elapsedTime, act.distance, act.laps);

      proposals.push({
        _id: String(act._id),
        stravaId: act.stravaId,
        name: act.name,
        titleManual: act.titleManual || null,
        sport: normSport,
        startDate: act.startDate,
        movingTime: act.movingTime || act.elapsedTime || 0,
        currentCategory: act.category || null,
        dominantZone: dominantZone
          || (titleCategory ? `title:${matchedKeyword}` : null)
          || (intervalCategory ? `intervals:${intervalCategory}` : 'hills'),
        // Surfaces *why* we proposed this category so the UI can show:
        //   - "Detected from name: VO2max"          (title match)
        //   - "Based on 3 work laps in VO2max zone" (interval match)
        // Both fields can be present (title wins, intervals confirm).
        titleMatch: titleCategory ? { keyword: matchedKeyword, category: titleCategory } : null,
        intervalEvidence: evidence,
        // Preview of how many laps would be auto-typed as work/recovery/etc
        // when the proposal is applied. UI uses this to show "+ types 8 laps".
        proposedLapTypes: (() => {
          const types = _acClassifyLapTypes(act.laps, normSport, pZones, hZones, category);
          if (!types) return null;
          const counts = { work: 0, warmup: 0, recovery: 0, cooldown: 0 };
          types.forEach((t) => { if (t && counts[t] !== undefined) counts[t] += 1; });
          return counts;
        })(),
        proposedCategory: category,
        proposedTitle: title,
      });
    }

    res.json({ proposals, total: activities.length });
  } catch (err) {
    console.error('[auto-classify] preview error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/integrations/strava/auto-classify/apply
 * Applies selected category + title changes.
 * Body: { items: [{ _id, category, title }] }
 */
/**
 * POST /api/integrations/strava/auto-classify/backfill
 *
 * Hands-off retrospective categorisation. Runs the same classifier
 * (title > intervals > dominant-zone-low-only) over every uncategorised
 * Strava activity belonging to the user and writes the result straight
 * into Mongo. Use this when:
 *   - User just added category keywords to their workout names and wants
 *     them propagated to existing activities.
 *   - You upgraded the classifier (this commit) and want old entries
 *     re-evaluated.
 *
 * Returns:
 *   { processed: N, updated: M, skipped: K, sample: [{ id, name, category, source }] }
 *
 * Body (all optional):
 *   - sport: 'cycling' | 'running' | 'swimming' | 'all' (default 'all')
 *   - dryRun: true → return what WOULD change without saving (handy for
 *             eyeballing before committing).
 *   - source: 'title'  → only apply title-based matches (safest)
 *             'all'    → apply title + intervals + dominant-zone (default)
 */
router.post('/strava/auto-classify/backfill', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).lean();
    if (!user) return res.status(401).json({ error: 'User not found' });

    const sportFilter = String(req.body?.sport || 'all').toLowerCase();
    const dryRun = req.body?.dryRun === true;
    const source = String(req.body?.source || 'all').toLowerCase();
    // Per-category opt-out from title-keyword detection. Client (CategoryManager
    // checkbox) ships the list of category IDs the user marked
    // "Skip auto-detection from workout name". We honour it by ignoring title
    // matches that map to those categories — intervals / dominant-zone fall-
    // back still run normally for them.
    const skipFromTitleIds = Array.isArray(req.body?.skipFromTitleIds)
      ? req.body.skipFromTitleIds.map((s) => String(s).toLowerCase())
      : [];
    const skipFromTitleSet = new Set(skipFromTitleIds);
    // Global "ignore titles entirely" flag. Setting source='intervals_only'
    // or skipAllTitles=true disables title detection across the board for
    // this backfill run.
    const skipAllTitles = req.body?.skipAllTitles === true || source === 'intervals_only';

    const query = {
      userId: user._id,
      $or: [{ category: null }, { category: '' }, { category: { $exists: false } }],
    };
    const activities = await StravaActivity.find(query)
      .select('_id stravaId name titleManual sport laps category averageHeartRate averagePower weightedAveragePower total_elevation_gain distance')
      .limit(2000)
      .lean();

    const powerZones = user.powerZones || {};
    const hrZones = user.heartRateZones || {};

    let processed = 0;
    let updated = 0;
    let skipped = 0;
    const sample = [];

    for (const act of activities) {
      processed++;
      const normSport = _acNormSport(act.sport);
      if (!normSport) { skipped++; continue; }
      if (sportFilter !== 'all' && normSport !== sportFilter) { skipped++; continue; }

      // 1) Title is the highest-confidence signal — unless the user has
      //    opted this specific category out of title-based detection or
      //    suppressed title detection globally for this run.
      const titleText = act.titleManual || act.name || '';
      const titleResult = skipAllTitles
        ? { category: null, matchedKeyword: null }
        : _acCategorizeByTitle(titleText);

      let category = null;
      let sourceUsed = null;
      if (titleResult.category && !skipFromTitleSet.has(titleResult.category)) {
        category = titleResult.category;
        sourceUsed = `title:${titleResult.matchedKeyword}`;
      } else if (source === 'all' || source === 'intervals_only') {
        // 2) Per-interval.
        const pZones = powerZones[normSport] || {};
        const hZones = hrZones[normSport] || {};
        const intervalResult = _acCategorizeByIntervals(act, normSport, pZones, hZones);
        if (intervalResult.category) {
          category = intervalResult.category;
          sourceUsed = `intervals:${intervalResult.category}`;
        } else {
          // 3) Dominant-zone fallback (only for confidently low intensity).
          const dz = _acFindDominantZone(act, normSport, pZones, hZones);
          if (dz === 'zone1' || dz === 'zone2') {
            category = _AC_ZONE_CAT[dz];
            sourceUsed = `dominantZone:${dz}`;
          }
        }
      }

      if (!category) { skipped++; continue; }

      // Lap-type classification — only meaningful for structured workouts
      // (vo2max/lt2/lt1/tempo). For continuous efforts (endurance, zone2,
      // hills) we leave laps alone.
      const pZones = powerZones[normSport] || {};
      const hZones = hrZones[normSport] || {};
      const lapTypes = _acClassifyLapTypes(act.laps, normSport, pZones, hZones, category);
      let nextLaps = null;
      if (lapTypes && Array.isArray(act.laps)) {
        nextLaps = act.laps.map((l, i) =>
          lapTypes[i] ? { ...l, intervalType: lapTypes[i] } : l,
        );
      }

      if (sample.length < 20) {
        sample.push({
          id: String(act._id),
          name: titleText,
          category,
          source: sourceUsed,
          lapsTyped: lapTypes ? lapTypes.filter(Boolean).length : 0,
        });
      }

      if (!dryRun) {
        const setOps = { category };
        if (nextLaps) setOps.laps = nextLaps;
        const result = await StravaActivity.updateOne(
          { _id: act._id, userId: user._id, $or: query.$or },
          { $set: setOps },
        );
        if (result.modifiedCount > 0) updated++;
      } else {
        updated++;
      }
    }

    console.log(`[auto-classify backfill] user=${user._id} processed=${processed} updated=${updated} skipped=${skipped} dryRun=${dryRun}`);
    res.json({ processed, updated, skipped, dryRun, sample });
  } catch (err) {
    console.error('[auto-classify] backfill error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.post('/strava/auto-classify/apply', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).lean();
    if (!user) return res.status(401).json({ error: 'User not found' });

    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.json({ updated: 0 });

    const powerZones = user.powerZones || {};
    const hrZones = user.heartRateZones || {};

    let updated = 0;
    let lapsTypedTotal = 0;
    for (const item of items) {
      if (!item._id) continue;
      const patch = {};
      if (item.applyCategory && item.category !== undefined) patch.category = item.category || null;
      if (item.applyTitle && item.title) patch.titleManual = item.title;

      // When applying a structured category (vo2max/lt2/lt1/tempo), also
      // tag each lap with intervalType so the activity detail view shows
      // proper warmup/work/recovery/cooldown labels right away — no need
      // to ask the user to manually mark them.
      if (patch.category && ['vo2max', 'lt2', 'lt1', 'tempo'].includes(patch.category)) {
        try {
          const activity = await StravaActivity.findOne(
            { _id: item._id, userId: user._id },
            { laps: 1, sport: 1 },
          ).lean();
          const normSport = _acNormSport(activity?.sport);
          if (normSport && Array.isArray(activity?.laps) && activity.laps.length > 0) {
            const pZones = powerZones[normSport] || {};
            const hZones = hrZones[normSport] || {};
            const lapTypes = _acClassifyLapTypes(activity.laps, normSport, pZones, hZones, patch.category);
            if (lapTypes) {
              patch.laps = activity.laps.map((l, i) =>
                lapTypes[i] ? { ...l, intervalType: lapTypes[i] } : l,
              );
              lapsTypedTotal += lapTypes.filter(Boolean).length;
            }
          }
        } catch (e) {
          // Lap-typing is best-effort — don't fail the category apply just
          // because we couldn't tag the laps.
          console.warn('[auto-classify apply] lap typing failed for', item._id, ':', e?.message);
        }
      }

      if (!Object.keys(patch).length) continue;
      const result = await StravaActivity.updateOne(
        { _id: item._id, userId: user._id },
        { $set: patch }
      );
      if (result.modifiedCount > 0) updated++;
    }

    res.json({ updated, lapsTyped: lapsTypedTotal });
  } catch (err) {
    console.error('[auto-classify] apply error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Apple Health ─────────────────────────────────────────────────────────────
// (AppleHealthActivity is required at the top of the file alongside Strava/Garmin
// so the /activities aggregator can use it.)

const APPLE_HEALTH_SPORT_MAP = {
  Running: 'running',
  Cycling: 'cycling',
  Swimming: 'swimming',
  Walking: 'running',
  Hiking: 'running',
  Rowing: 'other',
  Elliptical: 'other',
  StairClimbing: 'other',
  CrossTraining: 'other',
  Other: 'other',
};

/**
 * Loads the Strava/Garmin activities that could be duplicates of the given
 * Apple Health workouts and returns a matcher over them. Shared by the import
 * route and the status route so the workout list never offers an import that
 * the sync would silently skip. Matching rules live in
 * utils/appleHealthDuplicate (unit-tested there).
 *
 * @returns {Promise<(startMs: number, distMeters: number, durSec: number) => object | null>}
 *   matcher returning the duplicate external activity (with `source`) or null
 */
async function buildAppleHealthDuplicateMatcher(userId, workouts) {
  const startTimes = workouts
    .map((w) => new Date(w.startDate).getTime())
    .filter(Number.isFinite);
  let externalNearby = [];
  if (startTimes.length > 0) {
    const from = new Date(Math.min(...startTimes) - 15 * 60 * 1000);
    const to = new Date(Math.max(...startTimes) + 15 * 60 * 1000);
    const [stravaNearby, garminNearby] = await Promise.all([
      StravaActivity.find({ userId, startDate: { $gte: from, $lte: to } })
        .select('startDate distance movingTime elapsedTime name').lean().catch(() => []),
      GarminActivity.find({ userId, startDate: { $gte: from, $lte: to } })
        .select('startDate distance duration durationSeconds movingTime elapsedTime name').lean().catch(() => []),
    ]);
    externalNearby = [
      ...stravaNearby.map((a) => ({ ...a, source: 'strava' })),
      ...garminNearby.map((a) => ({ ...a, source: 'garmin' })),
    ];
  }

  return (startMs, distMeters, durSec) => findExternalDuplicate(externalNearby, {
    startMs,
    distanceMeters: distMeters,
    durationSeconds: durSec,
  });
}

/**
 * POST /api/integrations/apple-health/sync
 * Receives workouts from the iOS app and upserts them as StravaActivity-like docs.
 * Body: { workouts: HealthWorkout[] }
 */
router.post('/apple-health/sync', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { workouts } = req.body;

    if (!Array.isArray(workouts) || workouts.length === 0) {
      return res.json({ imported: 0, message: 'No workouts provided' });
    }

    const findExternalDuplicate = await buildAppleHealthDuplicateMatcher(userId, workouts);
    const duplicatesExternal = (startMs, distMeters, durSec) => Boolean(
      findExternalDuplicate(startMs, distMeters, durSec)
    );

    let imported = 0;
    let skippedDuplicates = 0;

    for (const w of workouts) {
      if (!w.id || !w.startDate) continue;

      const sport = APPLE_HEALTH_SPORT_MAP[w.type] ?? 'other';
      const startDate = new Date(w.startDate);
      const durationSec = Number(w.durationSeconds) || 0;
      const distanceMeters = Number(w.distanceMeters) || 0;

      if (duplicatesExternal(startDate.getTime(), distanceMeters, durationSec)) {
        skippedDuplicates += 1;
        continue;
      }

      // Identity / immutable fields — only written on first insert so we never
      // clobber the user's manual edits (title/category live on the doc too).
      const setOnInsert = {
        userId,
        healthKitId: w.id,
        name: w.type ? `${w.type} (Apple Health)` : 'Apple Health Workout',
        type: w.type ?? 'Other',
        sport,
        startDate,
        sourceName: w.sourceName ?? 'Apple Health',
      };
      // Derived metrics — refreshed on every sync so a later HR backfill
      // updates previously-imported workouts (avgHeartRate was null before).
      const setAlways = {
        endDate: w.endDate ? new Date(w.endDate) : null,
        durationSeconds: durationSec,
        distanceMeters,
        calories: Number(w.calories) || null,
      };
      if (w.avgHeartRate != null && Number(w.avgHeartRate) > 0) {
        setAlways.avgHeartRate = Math.round(Number(w.avgHeartRate));
      }

      const result = await AppleHealthActivity.updateOne(
        { userId, healthKitId: w.id },
        { $setOnInsert: setOnInsert, $set: setAlways },
        { upsert: true }
      );

      if (result.upsertedCount > 0) imported++;
    }

    // Notify athlete + coaches (fire-and-forget)
    if (imported > 0) {
      const body = imported === 1
        ? '1 Apple Health workout synced.'
        : `${imported} Apple Health workouts synced.`;
      notifyAthlete(String(userId), {
        type: 'apple_health_sync',
        title: 'Apple Health synced',
        body,
        resourceType: 'strava',
      }).catch(() => {});
      // Coaches are not notified on Apple Health sync — only lactate/comments trigger coach notifications.
    }

    await User.updateOne(
      { _id: userId },
      { $set: { 'appleHealth.lastWorkoutSyncAt': new Date(), 'appleHealth.connectedAt': new Date() } }
    );

    res.json({ imported, skippedDuplicates, total: workouts.length });
  } catch (err) {
    console.error('[apple-health] sync error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/integrations/apple-health/workout-status
 * Body: { workouts: [{ id, startDate, durationSeconds?, distanceMeters? }] }
 *
 * Tells the app, for every workout it can see in HealthKit, whether LaChart
 * already has it. Lets Settings render the Health workout list with a state
 * per row instead of a blind "Sync now":
 *   imported   — already stored as an Apple Health activity
 *   duplicate  — the same session is already here from Strava/Garmin, so
 *                importing it would only create a second copy
 *   importable — not in LaChart yet
 */
router.post('/apple-health/workout-status', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { workouts } = req.body;

    if (!Array.isArray(workouts)) {
      return res.status(400).json({ error: 'workouts array required' });
    }

    const candidates = workouts
      .filter((w) => w?.id && w?.startDate && Number.isFinite(new Date(w.startDate).getTime()))
      .slice(0, 500);

    if (candidates.length === 0) {
      return res.json({ statuses: [], counts: { imported: 0, duplicate: 0, importable: 0, total: 0 } });
    }

    const existing = await AppleHealthActivity.find({
      userId,
      healthKitId: { $in: candidates.map((w) => String(w.id)) },
    }).select('healthKitId createdAt startDate').lean();
    const importedById = new Map(existing.map((a) => [String(a.healthKitId), a]));

    // Only the not-yet-imported ones need the (more expensive) cross-source check.
    const unimported = candidates.filter((w) => !importedById.has(String(w.id)));
    const findExternalDuplicate = unimported.length > 0
      ? await buildAppleHealthDuplicateMatcher(userId, unimported)
      : () => null;

    const counts = { imported: 0, duplicate: 0, importable: 0, total: candidates.length };
    const statuses = candidates.map((w) => {
      const id = String(w.id);
      const already = importedById.get(id);
      if (already) {
        counts.imported += 1;
        return { id, state: 'imported', importedAt: already.createdAt ?? null };
      }
      const dup = findExternalDuplicate(
        new Date(w.startDate).getTime(),
        Number(w.distanceMeters) || 0,
        Number(w.durationSeconds) || 0
      );
      if (dup) {
        counts.duplicate += 1;
        return { id, state: 'duplicate', source: dup.source, name: dup.name ?? null };
      }
      counts.importable += 1;
      return { id, state: 'importable' };
    });

    res.json({ statuses, counts });
  } catch (err) {
    console.error('[apple-health] workout-status error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/integrations/apple-health/workouts
 * Removes imported Apple Health workouts only — keeps wellness rows
 * (sleep/RHR/HRV) and the connection itself. For users whose workouts
 * already come from Strava/Garmin and only want recovery data from Apple.
 */
router.delete('/apple-health/workouts', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const result = await AppleHealthActivity.deleteMany({ userId });
    await User.updateOne(
      { _id: userId },
      { $unset: { 'appleHealth.lastWorkoutSyncAt': 1 } }
    );
    res.json({ deleted: result.deletedCount || 0 });
  } catch (err) {
    console.error('[apple-health] workouts delete error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * One day of Apple Health wellness → a Mongo patch of ONLY what it carries.
 *
 * The absent fields must stay absent. HealthKit fills a day in over several
 * days — the overnight low and HRV land the same morning, sleep and resting HR
 * often a week later — so a sync whose window covers a fresh day comes back
 * with two of the four. Writing the other two as null erased what a wider sync
 * had already stored, and because the rolling window only ever moves forward,
 * no later sync visited that day to put it back: one account lost sleep and
 * resting HR for every day from 14 July to 3 September, exactly seven days
 * behind the 90-day sync that had filled them in.
 */
function appleWellnessPatch(row) {
  const patch = { source: 'apple_health' };
  const setNumber = (key, value) => {
    if (value == null) return;
    const n = Number(value);
    if (Number.isFinite(n)) patch[key] = n;
  };
  setNumber('restingHeartRate', row.restingHeartRate);
  setNumber('sleepingHeartRate', row.sleepingHeartRate);
  setNumber('sleepMinutes', row.sleepMinutes);
  setNumber('hrvMs', row.hrvMs);
  setNumber('respiratoryRate', row.respiratoryRate);
  setNumber('activeKcal', row.activeKcal);
  setNumber('basalKcal', row.basalKcal);
  if (row.sleepStages && typeof row.sleepStages === 'object') patch.sleepStages = row.sleepStages;
  if (Array.isArray(row.sleepSegments) && row.sleepSegments.length > 0) {
    patch.sleepSegments = row.sleepSegments;
  }
  return patch;
}

/**
 * POST /api/integrations/apple-health/wellness-sync
 * Body: { wellness: [{ date, restingHeartRate?, sleepMinutes?, hrvMs? }], markConnected?: boolean }
 */
router.post('/apple-health/wellness-sync', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { wellness, markConnected } = req.body;
    if (!Array.isArray(wellness)) {
      return res.status(400).json({ error: 'wellness array required' });
    }

    let upserted = 0;
    for (const row of wellness) {
      if (!row?.date || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
      const patch = appleWellnessPatch(row);
      // `source` on its own is not a measurement — a day the payload says
      // nothing about is left exactly as it was.
      if (Object.keys(patch).length <= 1) continue;
      const result = await AppleHealthWellness.updateOne(
        { userId, date: row.date },
        { $set: patch },
        { upsert: true }
      );
      if (result.upsertedCount > 0 || result.modifiedCount > 0) upserted++;
    }

    const userPatch = { 'appleHealth.lastWellnessSyncAt': new Date() };
    if (markConnected || upserted > 0) {
      userPatch['appleHealth.connectedAt'] = new Date();
    }
    await User.updateOne({ _id: userId }, { $set: userPatch });

    res.json({ upserted, total: wellness.length });
  } catch (err) {
    console.error('[apple-health] wellness-sync error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/integrations/apple-health/wellness?days=14&athleteId=...
 * Coaches may pass athleteId to read a linked athlete's synced wellness rows.
 */
router.get('/apple-health/wellness', verifyToken, async (req, res) => {
  try {
    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) return res.status(resolved.status).json({ error: resolved.error });
    const { targetUserId } = resolved;

    const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
    const user = await User.findById(targetUserId).select('appleHealth').lean();
    const connected = Boolean(user?.appleHealth?.connectedAt);

    const since = new Date();
    since.setDate(since.getDate() - days);
    const sinceKey = since.toISOString().slice(0, 10);

    const rows = await AppleHealthWellness.find({
      userId: userIdMatch(targetUserId),
      date: { $gte: sinceKey },
    })
      .sort({ date: 1 })
      .lean();

    res.json({
      connected,
      athleteId: String(targetUserId),
      lastWellnessSync: user?.appleHealth?.lastWellnessSyncAt ?? null,
      days: rows.map((r) => ({
        date: r.date,
        restingHeartRate: r.restingHeartRate,
        sleepingHeartRate: r.sleepingHeartRate ?? null,
        sleepMinutes: r.sleepMinutes,
        sleepStages: r.sleepStages || null,
        sleepSegments: r.sleepSegments || null,
        hrvMs: r.hrvMs,
        respiratoryRate: r.respiratoryRate ?? null,
        activeKcal: r.activeKcal ?? null,
        basalKcal: r.basalKcal ?? null,
      })),
    });
  } catch (err) {
    console.error('[apple-health] wellness get error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/integrations/garmin/wellness?days=14&athleteId=...
 * Garmin mirror of the Apple Health wellness feed — same response shape so the
 * client can merge both. Populated once the Garmin app has HEALTH_EXPORT.
 */
router.get('/garmin/wellness', verifyToken, async (req, res) => {
  try {
    const resolved = await resolveIntegrationTargetUserId(req);
    if (!resolved.ok) return res.status(resolved.status).json({ error: resolved.error });
    const { targetUserId } = resolved;

    const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
    const user = await User.findById(targetUserId).select('garmin').lean();

    const since = new Date();
    since.setDate(since.getDate() - days);
    const sinceKey = since.toISOString().slice(0, 10);

    const rows = await GarminWellness.find({
      userId: userIdMatch(targetUserId),
      date: { $gte: sinceKey },
    })
      .sort({ date: 1 })
      .lean();

    // "Connected" for wellness = we have actually received some Garmin health
    // rows (HEALTH_EXPORT granted). A Garmin token alone only covers activities.
    const connected = rows.length > 0;

    res.json({
      connected,
      athleteId: String(targetUserId),
      lastWellnessSync: user?.garmin?.lastWellnessSyncAt ?? null,
      days: rows.map((r) => ({
        date: r.date,
        restingHeartRate: r.restingHeartRate,
        sleepingHeartRate: r.sleepingHeartRate ?? null,
        sleepMinutes: r.sleepMinutes,
        sleepStages: r.sleepStages || null,
        sleepSegments: r.sleepSegments || null,
        hrvMs: r.hrvMs,
        sleepScore: r.sleepScore ?? null,
        respiratoryRate: r.respiratoryRate ?? null,
        activeKcal: r.activeKcal ?? null,
        basalKcal: r.basalKcal ?? null,
      })),
    });
  } catch (err) {
    console.error('[garmin] wellness get error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/integrations/apple-health/status
 * Returns last sync date and count for this user.
 */
router.get('/apple-health/status', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId).select('appleHealth').lean();
    const workoutCount = await AppleHealthActivity.countDocuments({ userId });
    const last = await AppleHealthActivity.findOne({ userId })
      .sort({ createdAt: -1 })
      .select('createdAt startDate')
      .lean();
    const wellnessCount = await AppleHealthWellness.countDocuments({ userId });
    res.json({
      connected: Boolean(user?.appleHealth?.connectedAt),
      workoutCount,
      wellnessCount,
      lastSync: last?.createdAt ?? null,
      lastActivity: last?.startDate ?? null,
      lastWellnessSync: user?.appleHealth?.lastWellnessSyncAt ?? null,
      lastWorkoutSync: user?.appleHealth?.lastWorkoutSyncAt ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/integrations/apple-health
 * Wipes every AppleHealthActivity record for this user. Used by the
 * "Disconnect" button in Settings — combined with the client clearing
 * its local sync-state, this returns the integration to its initial
 * "not connected" condition on the server side.
 *
 * iOS itself does not allow apps to revoke their own HealthKit
 * authorization — the user must do that in iOS Settings → Health →
 * Data Access & Devices → LaChart. The UI surfaces a button that
 * deep-links there.
 */
router.delete('/apple-health', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const [workouts, wellness] = await Promise.all([
      AppleHealthActivity.deleteMany({ userId }),
      AppleHealthWellness.deleteMany({ userId }),
    ]);
    await User.updateOne(
      { _id: userId },
      {
        $unset: {
          'appleHealth.connectedAt': '',
          'appleHealth.lastWellnessSyncAt': '',
          'appleHealth.lastWorkoutSyncAt': '',
        },
      }
    );
    res.json({
      deleted: (workouts?.deletedCount ?? 0) + (wellness?.deletedCount ?? 0),
      workoutsDeleted: workouts?.deletedCount ?? 0,
      wellnessDeleted: wellness?.deletedCount ?? 0,
    });
  } catch (err) {
    console.error('[apple-health] disconnect error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.invalidateActivitiesCacheForUser = invalidateActivitiesCacheForUser;
module.exports.getValidStravaToken = getValidStravaToken;
module.exports.getValidGarminToken = getValidGarminToken;
module.exports.fetchGarminUserPermissions = fetchGarminUserPermissions;
// Boot-time recovery for backfills interrupted by a restart.
module.exports.resumeInterruptedStravaBackfills = resumeInterruptedStravaBackfills;
module.exports.resumeStaleStravaBackfills = resumeStaleStravaBackfills;
module.exports.resumeShallowStravaBackfills = resumeShallowStravaBackfills;
// Exported so other ingest paths (FIT upload, Garmin sync, …) can reuse
// the same title-keyword detection without duplicating the regex table.
module.exports._acCategorizeByTitle = _acCategorizeByTitle;
// Exported for unit testing the Garmin Activity Details → laps/streams parser.
module.exports.parseGarminActivityDetails = parseGarminActivityDetails;
module.exports.getGarminActivities = getGarminActivities;
module.exports.upsertGarminActivities = upsertGarminActivities;
// Exported for unit testing the history backfill — in particular that a full
// backfill asks for activityDetails as well as activities, which is what puts
// per-second traces in GarminStream.
module.exports.triggerGarminBackfillQueued = triggerGarminBackfillQueued;
module.exports.GARMIN_BACKFILL_ENDPOINTS = GARMIN_BACKFILL_ENDPOINTS;

// Exported for unit testing the wellness upsert — specifically that a day the
// payload says nothing about is left alone rather than blanked.
module.exports.appleWellnessPatch = appleWellnessPatch;
module.exports.mapGarminDaily = mapGarminDaily;

// Exported for unit testing the Field Lactate feed — in particular that a
// Garmin activity reaches it on the same terms as a Strava one, and that a
// session held by both services is offered once.
module.exports.toPendingLactateRow = toPendingLactateRow;
module.exports.dedupePendingLactate = dedupePendingLactate;
module.exports.lapsMissingLactate = lapsMissingLactate;
// Exported for garminStoredData.test.js
module.exports.mapGarminSleep = mapGarminSleep;
module.exports.isNapBeside = isNapBeside;
module.exports.keepStoredGarminEdits = keepStoredGarminEdits;
