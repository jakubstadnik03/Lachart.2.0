/**
 * The order of the automatic letters: connect Strava, get the app, go Premium.
 *
 * Each one goes out once, a week apart, and is skipped when it has nothing to
 * offer: no Strava letter for somebody with a tracker, no app letter for
 * somebody who has the app. The numbers are the old step numbers, because that
 * is what the sent dates are stored under (retentionEmails.appReengagementStepN).
 * Premium keeps its own record in utils/premiumPitchEligibility, which also
 * decides who may be asked at all and spaces out the later letters.
 */

'use strict';

const { withinQuietPeriod, daysSince } = require('./marketingThrottle');
const { shouldPitchPremium, pitchState } = require('./premiumPitchEligibility');

const STEP = { APP: 1, TRACKER: 2, PREMIUM: 3 };
/** Let a new account look around before the first letter. */
const MIN_ACCOUNT_AGE_DAYS = 2;
/** Never on the heels of a newsletter or a weekly report. */
const QUIET_DAYS = 2;

const stepGapDays = () => Number(process.env.APP_REENGAGEMENT_STEP_GAP_DAYS || 7);

const hasApp = (user) => Boolean(user?.mobileApp?.lastSeenAt || user?.expoPushTokens?.length);
const hasTracker = (user) => Boolean(
  user?.strava?.athleteId || user?.garmin?.accessToken || user?.appleHealth?.connectedAt,
);

const appLetterAt = (user) => user?.retentionEmails?.appReengagementStep1Sent
  || user?.retentionEmails?.iosLaunchJun2026Sent
  || user?.appDownloadEmail?.lastSent
  || null;
const trackerLetterAt = (user) => user?.retentionEmails?.appReengagementStep2Sent
  || user?.retentionEmails?.trackerConnectSent
  || null;

/** The next letter for this person, or null when the sequence is done. */
function nextStep(user) {
  if (!hasTracker(user) && !trackerLetterAt(user)) return STEP.TRACKER;
  if (!hasApp(user) && !appLetterAt(user)) return STEP.APP;
  if (pitchState(user).count === 0) return STEP.PREMIUM;
  return null;
}

/** Is it time for it? `isPaying` matters only for the premium letter. */
function isReady(user, step, { isPaying } = {}) {
  if (daysSince(user?.createdAt) < MIN_ACCOUNT_AGE_DAYS) return false;
  if (withinQuietPeriod(user, QUIET_DAYS)) return false;
  const previous = [
    appLetterAt(user), trackerLetterAt(user), user?.retentionEmails?.appReengagementStep3Sent,
  ];
  if (previous.some((at) => at && daysSince(at) < stepGapDays())) return false;
  if (step !== STEP.PREMIUM) return true;
  return shouldPitchPremium({ user, isPaying, quietDays: QUIET_DAYS }).ok;
}

module.exports = { STEP, QUIET_DAYS, nextStep, isReady, hasApp, hasTracker, stepGapDays };
