/**
 * Sends "your year in sport" through January, a few at a time.
 *
 * Off unless ENABLE_YEAR_IN_SPORT_SCHEDULER=true, like the newsletter: it
 * writes to everybody, so it starts when the founder says so and not with a
 * deploy. Left on, it comes back by itself every January.
 *
 *   YEAR_IN_SPORT_INTERVAL_MS=1800000   30 min between ticks
 *   YEAR_IN_SPORT_EMAILS_PER_TICK=3
 *   YEAR_IN_SPORT_EMAIL_GAP_MS=60000    between two letters of one tick
 *   YEAR_IN_SPORT_DAILY_CAP=80          Brevo allows 300 a day for everything
 */

'use strict';

const User = require('../models/UserModel');
const { defaultYear } = require('../utils/yearInSport');
const { claimSchedulerLock } = require('../utils/schedulerLock');
const { sendYearInSport, pendingFilter, mayReceive, SENT, USER_FIELDS } = require('./yearInSportService');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const setting = (name, fallback) => Number(process.env[`YEAR_IN_SPORT_${name}`] || fallback);

/** Working out a year reads two years of sessions, so look at few per tick. */
const MAX_LOOKED_AT = 40;
/** People with nothing to tell, so the queue moves past them. */
const noStory = new Set();
let running = false;

async function tick(now = new Date()) {
  if (running || now.getUTCMonth() !== 0) return;
  running = true;
  try {
    const interval = setting('INTERVAL_MS', 30 * 60 * 1000);
    if (!(await claimSchedulerLock('year-in-sport', interval - 60 * 1000))) return;

    const year = defaultYear(now);
    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);
    // Counted in the database: a restart must not hand out a second day's worth.
    const sentToday = await User.countDocuments({ [`${SENT}.${year}`]: { $gte: today } });
    let slots = Math.min(setting('EMAILS_PER_TICK', 3), setting('DAILY_CAP', 80) - sentToday);
    if (slots <= 0) return;

    const users = (await User.find({ ...pendingFilter(year), _id: { $nin: [...noStory] } })
      .select(USER_FIELDS).sort({ createdAt: 1 }).lean())
      .filter(mayReceive).slice(0, MAX_LOOKED_AT);

    let sent = 0;
    for (const user of users) {
      const result = await sendYearInSport(user, year);
      if (result.reason === 'no_story') { noStory.add(String(user._id)); continue; }
      if (result.outage) break;
      if (!result.sent) continue;
      sent += 1;
      slots -= 1;
      if (slots <= 0) break;
      await sleep(setting('EMAIL_GAP_MS', 60 * 1000));
    }
    console.log(`[YearInSport] ${year}: sent ${sent}, today ${sentToday + sent}`);
  } catch (e) {
    console.error('[YearInSport] tick failed:', e?.message || e);
  } finally {
    running = false;
  }
}

function startYearInSportScheduler() {
  if (process.env.ENABLE_YEAR_IN_SPORT_SCHEDULER !== 'true') {
    console.log('[YearInSport] Disabled. Set ENABLE_YEAR_IN_SPORT_SCHEDULER=true to send it in January.');
    return;
  }
  setTimeout(() => tick(), 150_000);
  setInterval(() => tick(), setting('INTERVAL_MS', 30 * 60 * 1000));
}

module.exports = { startYearInSportScheduler, tick };
