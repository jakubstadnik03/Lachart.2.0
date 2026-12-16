const assert = require('node:assert/strict');

process.env.CAMPAIGN_EMAIL_FROM = 'hello@mail.example.com';
const { withBackup, providerIsDown } = require('./createEmailTransporter');

const fail = (over) => Object.assign(new Error(over.message || 'x'), over);
const message = { from: { name: 'LaChart', address: 'main@example.com' }, to: 'a@example.com', subject: 's' };

(async () => {
  assert.equal(providerIsDown(fail({ code: 'ETIMEDOUT', command: 'CONN' })), true);
  assert.equal(providerIsDown(fail({ code: 'EAUTH' })), true);
  assert.equal(providerIsDown(fail({ responseCode: 550, response: '550 5.4.6 Unusual sending activity detected' })), true);
  // The recipient's fault, or a timeout after the message may have been taken.
  assert.equal(providerIsDown(fail({ code: 'EENVELOPE', responseCode: 550, response: '550 5.1.1 no such user' })), false);
  assert.equal(providerIsDown(fail({ code: 'ETIMEDOUT', command: 'DATA' })), false);
  assert.equal(providerIsDown(fail({ permanent: true, code: 'EAUTH' })), false);

  const sent = [];
  const backup = { sendMail: async (m) => { sent.push(m); return { accepted: [m.to] }; } };

  // A recipient's refusal is reported, not retried elsewhere.
  const refusing = withBackup({ sendMail: async () => { throw fail({ code: 'EENVELOPE' }); } }, backup);
  await assert.rejects(refusing.sendMail(message));
  assert.equal(sent.length, 0);

  let tries = 0;
  const down = withBackup({ sendMail: async () => { tries += 1; throw fail({ code: 'ETIMEDOUT', command: 'CONN' }); } }, backup);
  await down.sendMail(message);
  assert.deepEqual(sent[0].from, { name: 'LaChart', address: 'hello@mail.example.com' });
  assert.deepEqual(sent[0].replyTo, message.from);

  // The next one does not wait for the dead provider again.
  await down.sendMail(message);
  assert.equal(tries, 1);
  assert.equal(sent.length, 2);

  // Without a campaign provider nothing changes.
  const alone = { sendMail: async () => 'ok' };
  assert.equal(withBackup(alone, null), alone);
  console.log('emailBackup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
