const assert = require('assert');
const { translateNotification, translateNotificationText, notificationLanguage } = require('./notificationTranslate');
const { retestReminderCopy } = require('./retestPlan');
const race = require('./raceReminderUtils');

// ── whose language ───────────────────────────────────────────────────────────
assert.strictEqual(notificationLanguage({ language: 'de', mobileApp: { language: 'cs' } }), 'de', 'a choice beats the phone');
assert.strictEqual(notificationLanguage({ language: null, mobileApp: { language: 'cs' } }), 'cs', 'Automatic follows the phone');
assert.strictEqual(notificationLanguage({}), 'en', 'an app too old to say gets English');

// ── the wording the senders really produce ───────────────────────────────────
const known = (text) => ['cs', 'de', 'es', 'pt-BR'].forEach((lang) => {
  assert.notStrictEqual(translateNotificationText(text, lang), text, `${lang} has no translation for "${text}"`);
});
for (const sport of ['bike', 'run', 'swim', null]) {
  for (const daysOverdue of [0, 7]) {
    const copy = retestReminderCopy({ sport, daysOverdue });
    known(copy.title); known(copy.body);
  }
}
for (const targetCTL of [null, 80]) {
  for (const metrics of [{}, { form: -4, fitness: 70 }, { form: 3 }]) {
    for (const days of [1, 3, 14]) known(race.buildCountdownBody({ name: 'Livigno', targetCTL }, days, metrics));
  }
}
known(race.buildTaperBody({ name: 'Livigno' }, 500));
known(race.buildPostRaceBody({ name: 'Livigno' }));
known(race.buildCtlGapBody({ name: 'Livigno', targetCTL: 80 }, 10, 70));
known(race.buildCtlGapBody({ name: 'Livigno', targetCTL: 80 }, 10, 80));

// ── the rest of the payload survives ─────────────────────────────────────────
const push = translateNotification({ title: 'LaChart', body: 'New activity imported — open your training.', data: { type: 'x' } }, 'cs');
assert.deepStrictEqual(push.data, { type: 'x' });
assert.strictEqual(push.title, 'LaChart');

console.log('notificationTranslate: pushes in the reader\'s language');
