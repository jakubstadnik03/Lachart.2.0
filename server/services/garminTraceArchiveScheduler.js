'use strict';

/**
 * Copies Garmin traces into GarminTraceArchive before the cache expires them.
 *
 * A trace is archived once it is ARCHIVE_AFTER_DAYS old: long before the 60-day
 * expiry, so weeks of downtime lose nothing, and late enough that the workouts
 * people look at most are served in full resolution from the cache.
 *
 * Env: ENABLE_GARMIN_TRACE_ARCHIVE=false opts out.
 */

const GarminStream = require('../models/GarminStream');
const GarminTraceArchive = require('../models/GarminTraceArchive');
const { thinStreams } = require('../utils/thinStreams');
const { claimSchedulerLock } = require('../utils/schedulerLock');

const INTERVAL_MS = 60 * 60 * 1000;
const ARCHIVE_AFTER_DAYS = 20;
const PER_TICK = 500;

const keyOf = (d) => `${d.userId}:${d.garminId}`;

/** Oldest first: those are the ones about to expire. */
async function archiveDueTraces({ limit = PER_TICK, now = Date.now() } = {}) {
  const due = await GarminStream.find({ createdAt: { $lte: new Date(now - ARCHIVE_AFTER_DAYS * 86400000) } })
    .select('userId garminId')
    .sort({ createdAt: 1 })
    .lean();
  if (!due.length) return { archived: 0, failed: 0 };

  const have = await GarminTraceArchive.find({ garminId: { $in: due.map((d) => d.garminId) } })
    .select('userId garminId')
    .lean();
  const done = new Set(have.map(keyOf));
  const todo = due.filter((d) => !done.has(keyOf(d))).slice(0, limit);

  const stats = { archived: 0, failed: 0 };
  for (const { _id, userId, garminId } of todo) {
    try {
      const doc = await GarminStream.findById(_id).select('streams packed').lean();
      if (!doc?.streams || !Object.keys(doc.streams).length) continue;
      await GarminTraceArchive.updateOne(
        { userId, garminId },
        { $set: { streams: thinStreams(doc.streams) } },
        { upsert: true },
      );
      stats.archived += 1;
    } catch (e) {
      // One unreadable trace must not stop the ones behind it from being saved.
      stats.failed += 1;
      console.warn(`[GarminTraceArchive] ${garminId} failed:`, e?.message || e);
    }
  }
  return stats;
}

async function tick() {
  try {
    if (!await claimSchedulerLock('garmin-trace-archive', INTERVAL_MS / 2)) return;
    const { archived, failed } = await archiveDueTraces();
    if (archived || failed) console.log(`[GarminTraceArchive] archived=${archived} failed=${failed}`);
  } catch (e) {
    console.error('[GarminTraceArchive] tick error:', e?.message || e);
  }
}

function startGarminTraceArchiveScheduler() {
  if (process.env.ENABLE_GARMIN_TRACE_ARCHIVE === 'false') {
    console.log('[GarminTraceArchive] Disabled via ENABLE_GARMIN_TRACE_ARCHIVE=false.');
    return;
  }
  setTimeout(tick, 120_000);
  setInterval(tick, INTERVAL_MS);
}

module.exports = { startGarminTraceArchiveScheduler, archiveDueTraces, ARCHIVE_AFTER_DAYS };
