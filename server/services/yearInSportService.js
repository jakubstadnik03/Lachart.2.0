'use strict';

/**
 * "Your year in sport": the story behind the full-screen recap in the app and
 * the January letter. The sums live in utils/yearInSport.js and the letter in
 * utils/yearInSportEmail.js; this file reads the database and sends.
 */

const mongoose = require('mongoose');
const User = require('../models/UserModel');
const Test = require('../models/test');
const FieldLactateMeasurement = require('../models/FieldLactateMeasurement');
const ThresholdDriftRead = require('../models/ThresholdDriftRead');
const { fetchLoadSources, toLoadRows } = require('../utils/trainingLoadRows');
const { buildUserProfile, dedupeActivitiesForLoad } = require('../utils/activityTss');
const { buildYearInSport, defaultYear } = require('../utils/yearInSport');
const { estimateFromTraining } = require('../utils/yearInSportEstimate');
const { renderYearInSportEmail, subjectFor } = require('../utils/yearInSportEmail');
const { createCampaignTransporter, campaignSender } = require('../utils/createEmailTransporter');
const { unreachableAddressPattern } = require('../utils/emailReachability');
const { withinQuietPeriod } = require('../utils/marketingThrottle');
const { athleteHasOwnAccount } = require('../utils/athleteCoachAccess');
const { getClientUrl } = require('../utils/emailTemplate');
const { unsubscribeUrlFor } = require('./trackerConnectCampaignService');
const { blamesRecipient, MAX_SEND_ATTEMPTS } = require('./productUpdateCampaignService');

const SENT = 'retentionEmails.yearInSport';
const FAILED = 'retentionEmails.yearInSportFailures';
const QUIET_DAYS = 2;
const ADDRESS_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const USER_FIELDS = '_id email name isActive notifications retentionEmails appDownloadEmail units createdAt isPreRegistered signupMethod isRegistrationComplete '
  + 'powerZones heartRateZones ftp maxHr maxHeartRate restingHr restingHeartRate trainingPreferences lastLoginLocation registrationLocation';

/**
 * Estimates for tests, by test id. Only sessions the app has already read are
 * used: walking a year of traces belongs to the threshold page, not here.
 */
async function trainingEstimates(userId, tests, until) {
  if (!tests.length || !mongoose.Types.ObjectId.isValid(userId)) return {};
  const reads = await ThresholdDriftRead
    .find({ userId, activityDate: { $lt: until }, testId: { $in: tests.map((t) => String(t._id)) }, 'blocks.0': { $exists: true } })
    .select('testId activityDate anchorKey blocks.demand blocks.deltaHr blocks.sec').lean();
  const out = {};
  for (const test of tests) {
    const estimate = estimateFromTraining(test, reads.filter((r) => r.testId === String(test._id)), until);
    if (estimate) out[String(test._id)] = estimate;
  }
  return out;
}

async function yearInSportFor(user, year = defaultYear(), now = new Date()) {
  const id = String(user._id);
  // A day either side: rows are stored in UTC and filed by the athlete's clock.
  const from = new Date(Date.UTC(year - 1, 0, 0));
  const to = new Date(Date.UTC(year + 1, 0, 2));
  const [sources, tests, fieldSamples] = await Promise.all([
    fetchLoadSources(id, { $gte: from, $lt: to }),
    Test.find({ athleteId: id, date: { $lt: to } })
      .select('sport date results baseLactate unitSystem inputMode stageMeasureMode stageDurationSec stageDistance thresholdOverrides').lean(),
    mongoose.Types.ObjectId.isValid(id)
      ? FieldLactateMeasurement.find({ athleteId: id, recordedAt: { $gte: from, $lt: to } }).select('value recordedAt').lean()
      : [],
  ]);
  const rows = dedupeActivitiesForLoad(toLoadRows(sources, buildUserProfile(user)));
  const estimates = await trainingEstimates(id, tests, new Date(Date.UTC(year + 1, 0, 1)))
    // A bonus line on one page must not cost anyone the whole story.
    .catch((e) => { console.warn('[yearInSport] no estimate:', e?.message); return {}; });
  return buildYearInSport({ year, rows, tests, fieldSamples, estimates, now });
}

function emailFor(user, story) {
  const base = getClientUrl();
  const utm = `utm_source=email&utm_medium=lifecycle&utm_campaign=year-in-sport-${story.year}`;
  return {
    subject: subjectFor(story),
    html: renderYearInSportEmail({
      story,
      firstName: String(user.name || '').trim() || null,
      imperial: user.units?.distance === 'imperial',
      storyUrl: `${base}/year-in-sport?year=${story.year}&${utm}`,
      logoUrl: `${base}/about-design/lachart-logo.png`,
      settingsUrl: `${base}/settings?tab=notifications&${utm}`,
      unsubscribeUrl: unsubscribeUrlFor(user._id),
    }),
  };
}

/** Everyone still owed the letter for a year, before looking at their training. */
function pendingFilter(year) {
  return {
    email: { $exists: true, $nin: [null, ''], $regex: ADDRESS_SHAPE, $not: unreachableAddressPattern() },
    isActive: { $ne: false },
    'notifications.emailNotifications': { $ne: false },
    'notifications.marketingEmails': { $ne: false },
    [`${SENT}.${year}`]: null, // matches a missing field too
    [`${FAILED}.${year}`]: { $not: { $gte: MAX_SEND_ATTEMPTS } },
  };
}

/** Does this person want it, and is it a fair day to send it? */
function mayReceive(user) {
  return athleteHasOwnAccount(user) && !withinQuietPeriod(user, QUIET_DAYS);
}

/**
 * @param {boolean} [opts.preview] send to this address whatever its history,
 *   and leave no mark
 * @returns {Promise<{sent: boolean, reason?: string, outage?: boolean}>}
 */
async function sendYearInSport(user, year = defaultYear(), { preview = false } = {}) {
  const story = await yearInSportFor(user, year);
  if (!story.hasStory) return { sent: false, reason: 'no_story' };
  const transporter = createCampaignTransporter();
  if (!transporter) return { sent: false, reason: 'transporter_unavailable', outage: true };

  const { subject, html } = emailFor(user, story);
  const unsubscribe = unsubscribeUrlFor(user._id);
  try {
    const info = await transporter.sendMail({
      from: { ...campaignSender(), name: 'LaChart' },
      to: user.email,
      subject,
      html,
      headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (info?.rejected?.length) throw Object.assign(new Error('relay rejected the recipient'), { command: 'RCPT TO' });
  } catch (e) {
    console.error(`[yearInSport:${year}] failed for ${user._id}:`, e?.message || e);
    const theirs = blamesRecipient(e);
    if (theirs && !preview) await User.updateOne({ _id: user._id }, { $inc: { [`${FAILED}.${year}`]: 1 } });
    return { sent: false, reason: 'send_failed', outage: !theirs };
  }
  if (!preview) await User.updateOne({ _id: user._id }, { $set: { [`${SENT}.${year}`]: new Date() } });
  return { sent: true, subject };
}

async function campaignStats(year = defaultYear()) {
  const [sent, pending] = await Promise.all([
    User.countDocuments({ [`${SENT}.${year}`]: { $type: 'date' } }),
    User.countDocuments(pendingFilter(year)),
  ]);
  return { year, sent, pending };
}

module.exports = {
  yearInSportFor, emailFor, sendYearInSport, pendingFilter, mayReceive, campaignStats, SENT, USER_FIELDS,
};
