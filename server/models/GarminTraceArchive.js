const mongoose = require('mongoose');
const streamStorage = require('./streamStoragePlugin');

/**
 * The long-term copy of a Garmin trace, one averaged sample every few seconds.
 *
 * GarminStream expires after 60 days to keep the database inside its quota.
 * That is harmless for Strava, where a lost trace is fetched again on the next
 * open, but Garmin only ever pushes one: when it expired, the workout was left
 * with lap averages for good. This copy is a fraction of the size and has no
 * expiry. See services/garminTraceArchiveScheduler.
 */
const garminTraceArchiveSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  garminId: { type: String, required: true },
  streams:  { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true });

garminTraceArchiveSchema.index({ userId: 1, garminId: 1 }, { unique: true });
garminTraceArchiveSchema.plugin(streamStorage);

module.exports = mongoose.model('GarminTraceArchive', garminTraceArchiveSchema);
