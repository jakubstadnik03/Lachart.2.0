'use strict';

/**
 * Where training since the last test puts LT1 and LT2, for the yearly story.
 *
 * The engine is the app's own (hrPowerProfile.projectThresholdShift). What is
 * decided here is when its answer is good enough to print next to a measured
 * one. Checked on 2027-01-01 against real athletes who tested twice, by
 * predicting the second test from the training before it:
 *
 *   · running, with the gate below (7 pairs of tests, so a hint, not a proof):
 *     LT1 typically 2.4 % off, against 4.8 % for assuming nothing had changed;
 *     LT2 typically 3.4 % off, no better than that assumption, and one athlete
 *     who gained 11 % was told "no change". Hence "estimate" on the page, and
 *     hence it is left out of the letter;
 *   · cycling: worse than assuming nothing had changed, so it is not shown;
 *   · in the month right after a test, where the answer should be zero, the
 *     same gate reads 2–3 % either way. A smaller move is reported as none.
 */

const { projectThresholdShift, sportKind } = require('./hrPowerProfile');
const { extractAnchor } = require('./lactateAnchor');

const DAY_MS = 86400000;
const SPORTS = ['run'];
const MIN_SESSIONS = 8;
const MIN_MINUTES = 240;
const MIN_TEST_AGE_DAYS = 28;
const WINDOW_DAYS = 90;
const NOISE_PCT = 3;
/** The app and the server can read one test differently; then neither is quoted. */
const MAX_ANCHOR_GAP = 0.05;

const anchorLt2 = (key) => Number(String(key || '').split('/')[1]?.split('@')[0]) || 0;

/**
 * @param {object} test   Test document
 * @param {Array}  reads  ThresholdDriftRead rows taken against it
 * @param {Date}   until  nothing later counts
 * @returns {null | {date, sessions, lt1: {value, changePct}|null, lt2: {value, changePct}|null}}
 *   values in sec/km
 */
function estimateFromTraining(test, reads, until) {
  if (!SPORTS.includes(sportKind(test.sport))) return null;
  // Per-mile tests are stored in their own unit, which the engine reads as metric.
  if (/^(imperial|us|mi|mile|miles|mph)$/i.test(String(test.unitSystem || ''))) return null;
  const anchor = extractAnchor(test);
  if (!anchor?.lt2 || anchor.storageMode !== 'pace') return null;

  const sessions = reads
    .filter((r) => new Date(r.activityDate) < until && Math.abs(anchorLt2(r.anchorKey) / anchor.lt2 - 1) <= MAX_ANCHOR_GAP)
    .map((r) => ({ date: r.activityDate, blocks: r.blocks }));
  if (!sessions.length) return null;
  const last = new Date(Math.max(...sessions.map((s) => new Date(s.date).getTime())));
  if (last - new Date(test.date) < MIN_TEST_AGE_DAYS * DAY_MS) return null;

  const shift = projectThresholdShift(sessions, anchor, { now: last, windowDays: WINDOW_DAYS });
  if (!shift || shift.sessions < MIN_SESSIONS || shift.minutes < MIN_MINUTES) return null;
  const read = (est, measured) => {
    if (!est || est.confidence === 'low' || !(measured > 0)) return null;
    const moved = Math.abs(est.shiftPct) >= NOISE_PCT;
    return { value: Math.round(moved ? measured / (1 + est.shiftPct / 100) : measured), changePct: moved ? Number(est.shiftPct.toFixed(1)) : 0 };
  };
  const lt1 = read(shift.lt1, anchor.lt1);
  const lt2 = read(shift.lt2, anchor.lt2);
  // Two thresholds that trade places are two misreadings.
  if (!lt2 || (lt1 && lt1.value <= lt2.value)) return null;
  // So are two that run in opposite directions: one heart, one shift.
  if (lt1 && lt1.changePct * lt2.changePct < 0) return null;
  return { date: last.toISOString().slice(0, 10), sessions: shift.sessions, lt1, lt2 };
}

module.exports = { estimateFromTraining, NOISE_PCT };
