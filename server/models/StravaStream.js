const mongoose = require('mongoose');
const streamStorage = require('./streamStoragePlugin');

/**
 * Stored Strava activity streams (time / hr / power / speed / altitude / latlng).
 * Strava activities are immutable once recorded, so we cache the streams
 * indefinitely after first fetch and serve subsequent reads from MongoDB
 * instead of hitting Strava's 100-req/15-min rate-limited bucket.
 */
const stravaStreamSchema = new mongoose.Schema({
  userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  stravaId:  { type: Number, required: true, index: true },
  // Streams object — keys: time, velocity_smooth, heartrate, watts, altitude, latlng, distance, cadence
  // No default: setDefaultsOnInsert would emit $setOnInsert for this path
  // and collide with the storage plugin's $unset of it.
  streams:   { type: mongoose.Schema.Types.Mixed },
  fetchedAt: { type: Date, default: Date.now },
}, { timestamps: true });

stravaStreamSchema.index({ userId: 1, stravaId: 1 }, { unique: true });

// Stored packed (see utils/streamCodec) — the plugin keeps `streams` working
// for every reader and writer regardless of which form is on disk.
stravaStreamSchema.plugin(streamStorage);


/**
 * The cache may not outlive the window the backfill scheduler re-warms.
 *
 * These documents are a cache of Strava's per-second traces, roughly 80 KB
 * each, and nothing ever removed them. They reached 2.95 GB — 59 % of the
 * whole database — and filled the 5 GB Atlas quota on 2026-11-28, which blocks
 * every write in the product: no saved workouts, no syncs, no signups.
 *
 * 60 days, against the scheduler's 45-day window (STREAM_BACKFILL_DAYS), so an
 * expiring trace is always for an activity the scheduler has stopped pre-warming
 * and will not immediately fetch again. Losing one costs a single Strava call
 * the next time somebody opens that activity — integrationsRoutes refetches on a
 * miss and writes the trace back.
 */
const STREAM_TTL_DAYS = Number(process.env.STREAM_CACHE_TTL_DAYS || 60);
stravaStreamSchema.index({ createdAt: 1 }, { expireAfterSeconds: STREAM_TTL_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('StravaStream', stravaStreamSchema);
