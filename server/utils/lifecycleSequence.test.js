const assert = require('node:assert/strict');
const { STEP, nextStep, isReady } = require('./lifecycleSequence');

const ago = (d) => new Date(Date.now() - d * 864e5);
const user = (over = {}) => ({
  _id: 'u1', email: 'a@example.com', createdAt: ago(30), retentionEmails: {}, ...over,
});
const strava = { strava: { athleteId: 1 } };
const app = { mobileApp: { lastSeenAt: ago(1) } };

// Strava, then the app, then Premium, then nothing.
assert.equal(nextStep(user()), STEP.TRACKER);
assert.equal(nextStep(user({ retentionEmails: { appReengagementStep2Sent: ago(8) } })), STEP.APP);
const both = { appReengagementStep2Sent: ago(16), appReengagementStep1Sent: ago(8) };
assert.equal(nextStep(user({ retentionEmails: both })), STEP.PREMIUM);
assert.equal(nextStep(user({ retentionEmails: { ...both, premiumPitch: { count: 1, lastAt: ago(1) } } })), null);

// What they already have is skipped.
assert.equal(nextStep(user(strava)), STEP.APP);
assert.equal(nextStep(user(app)), STEP.TRACKER);
assert.equal(nextStep(user({ ...strava, ...app })), STEP.PREMIUM);

// A week between letters, two days for a new account, two after any other mail.
assert.equal(isReady(user(), STEP.TRACKER), true);
assert.equal(isReady(user({ createdAt: ago(1) }), STEP.TRACKER), false);
assert.equal(isReady(user({ retentionEmails: { appReengagementStep2Sent: ago(6) } }), STEP.APP), false);
assert.equal(isReady(user({ retentionEmails: { appReengagementStep2Sent: ago(8) } }), STEP.APP), true);
assert.equal(isReady(user({ retentionEmails: { weeklyProgressLastSent: ago(1) } }), STEP.TRACKER), false);

// Premium never goes to somebody who pays, or when we do not know.
const ready = user({ retentionEmails: both });
assert.equal(isReady(ready, STEP.PREMIUM, { isPaying: false }), true);
assert.equal(isReady(ready, STEP.PREMIUM, { isPaying: true }), false);
assert.equal(isReady(ready, STEP.PREMIUM), false);

console.log('lifecycleSequence: ok');
