/**
 * POST /api/analytics/collect — the native app's analytics events, relayed to
 * GA4 (see utils/gaMeasurementProtocol for why the app cannot send them itself).
 *
 * Anonymous calls are accepted: a signed-out app still has a funnel. A valid
 * token only adds user_id. The answer is always 204 and never waits for Google.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/jwt.config');
const { buildMpPayload, sendToGa } = require('../utils/gaMeasurementProtocol');

const router = express.Router();

// The app sends a batch every few seconds at most; this is a ceiling for abuse.
const collectLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

function optionalUserId(req) {
  const h = req.headers.authorization;
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(h.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
    return decoded?.userId || decoded?.id || null;
  } catch {
    return null;
  }
}

router.post('/collect', collectLimiter, express.json({ limit: '64kb' }), (req, res) => {
  const payload = buildMpPayload(req.body, { userId: optionalUserId(req) });
  res.status(204).end();
  if (payload) sendToGa(payload).catch(() => {});
});

module.exports = router;
