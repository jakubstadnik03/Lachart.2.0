'use strict';

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const User = require('../models/UserModel');
const { isAdminUser } = require('../utils/isAdminUser');
const { defaultYear } = require('../utils/yearInSport');
const { yearInSportFor, emailFor, sendYearInSport, campaignStats, USER_FIELDS } = require('../services/yearInSportService');

const router = express.Router();

/** ?year=2026, or the last finished year. Null when it is not a year we could have data for. */
function yearFrom(req, now = new Date()) {
  const raw = req.query.year ?? req.body?.year;
  if (raw == null || raw === '') return defaultYear(now);
  const year = Number(raw);
  return Number.isInteger(year) && year >= 2000 && year <= now.getUTCFullYear() ? year : null;
}

const handle = (work, { admin = false } = {}) => async (req, res) => {
  try {
    const year = yearFrom(req);
    if (!year) return res.status(400).json({ error: 'Invalid year' });
    const user = await User.findById(req.user.userId).select(`${USER_FIELDS} admin role`).lean();
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (admin && !isAdminUser(user)) return res.status(403).json({ error: 'Admin only' });
    return await work({ user, year, res });
  } catch (e) {
    console.error('[yearInSport]', e);
    return res.status(500).json({ error: 'Could not put the year together' });
  }
};

/** GET /api/year-in-sport?year=2026: the signed-in athlete's own year. */
router.get('/', verifyToken, handle(async ({ user, year, res }) => res.json(await yearInSportFor(user, year))));

/** The letter as this admin would get it, in the browser. */
router.get('/email/preview', verifyToken, handle(async ({ user, year, res }) => {
  const { html } = emailFor(user, await yearInSportFor(user, year));
  res.type('html').send(html);
}, { admin: true }));

/** The same letter sent to the admin who asked; leaves no mark. */
router.post('/email/test', verifyToken, handle(async ({ user, year, res }) => {
  res.json({ to: user.email, ...(await sendYearInSport(user, year, { preview: true })) });
}, { admin: true }));

router.get('/email/status', verifyToken, handle(async ({ year, res }) => {
  res.json({ enabled: process.env.ENABLE_YEAR_IN_SPORT_SCHEDULER === 'true', ...(await campaignStats(year)) });
}, { admin: true }));

module.exports = router;
