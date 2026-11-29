const mongoose = require('mongoose');
const streamStorage = require('./streamStoragePlugin');

/**
 * Stored Garmin activity streams (time / hr / power / cadence / speed /
 * altitude / distance / latlng), parsed from Garmin's Activity Details
 * webhook `samples` array.
 *
 * Mirrors StravaStream: streams are cached in MongoDB in the same
 * `{ key: { data: [...] } }` shape the frontend already reads for Strava,
 * so the training-detail chart renders Garmin activities with zero
 * frontend changes.
 */
const garminStreamSchema = new mongoose.Schema({
  userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  garminId:  { type: String, required: true, index: true },
  // Streams object — keys: time, velocity_smooth, heartrate, watts, altitude, latlng, distance, cadence
  // No default: setDefaultsOnInsert would emit $setOnInsert for this path
  // and collide with the storage plugin's $unset of it.
  streams:   { type: mongoose.Schema.Types.Mixed },
  fetchedAt: { type: Date, default: Date.now },
}, { timestamps: true });

garminStreamSchema.index({ userId: 1, garminId: 1 }, { unique: true });

// Stored packed (see utils/streamCodec) — the plugin keeps `streams` working
// for every reader and writer regardless of which form is on disk.
garminStreamSchema.plugin(streamStorage);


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
garminStreamSchema.index({ createdAt: 1 }, { expireAfterSeconds: STREAM_TTL_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('GarminStream', garminStreamSchema);
