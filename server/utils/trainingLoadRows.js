'use strict';

/**
 * The athlete's sessions as rows a load can be summed from.
 *
 * Fitness, the weekly load and the injury baseline each used to carry their
 * own list of fields to read, and all three asked Strava documents for
 * `average_heartrate` and `weighted_average_watts`. Those are the names on
 * Strava's wire; the document stores `averageHeartRate` and
 * `weightedAveragePower`. So no Strava session ever had a heart rate here, and
 * the server's Fitness drifted from the one the app works out from the same
 * calendar — 149 against 140 for one athlete, 57 against 80 for another.
 * One list of fields, read in one place.
 */

const mongoose = require('mongoose');
const FitTraining = require('../models/fitTraining');
const StravaActivity = require('../models/StravaActivity');
const GarminActivity = require('../models/GarminActivity');
const AppleHealthActivity = require('../models/AppleHealthActivity');
const WatchActivity = require('../models/WatchActivity');
const Training = require('../models/training');
const { resolveActivityTss } = require('./activityTss');
const { averagePowerFromLaps } = require('./lapAveragePower');
const { garminOffsetMinutes, toWallClock, zoneOffsetMinutes } = require('./athleteClock');

// Titles and the climb carry no load; the year in sport tells its story with them.
const SELECT = {
  fit: 'titleManual titleAuto totalAscent timestamp trainingStressScore totalElapsedTime totalTimerTime totalDistance sport avgPower avgSpeed normalizedPower avgHeartRate maxHeartRate tssDisplayMode manualTss',
  strava: 'name titleManual total_elevation_gain stravaId startDate movingTime elapsedTime distance averagePower weightedAveragePower averageSpeed averageHeartRate sport manualTss tssDisplayMode',
  // Garmin's ride summary has no power; the laps do. See lapAveragePower.js.
  garmin: 'name titleManual garminId startDate movingTime elapsedTime distance averageSpeed sport averageHeartRate averagePower manualTss tssDisplayMode laps.average_watts laps.avgPower laps.moving_time laps.elapsed_time raw.startTimeOffsetInSeconds raw.totalElevationGainInMeters',
  apple: 'name titleManual startDate durationSeconds distanceMeters sport type avgHeartRate',
  watch: 'name titleManual source startDate movingTime elapsedTime distance averageSpeed sport averageHeartRate averagePower manualTss tssDisplayMode',
  // `duration` on Training is an "H:MM:SS" string and `movingTime` the same
  // length in seconds, so both come along.
  training: 'title elevation date sport duration movingTime distance avgPower avgHR maxHR tss tssDisplayMode sourceStravaActivityId',
};

/** "H:MM:SS" / "MM:SS" -> seconds. Training stores duration as text. */
function trainingDurationSeconds(t) {
  const stored = Number(t?.movingTime);
  if (Number.isFinite(stored) && stored > 0) return stored;
  const raw = t?.duration;
  if (typeof raw === 'number') return raw > 0 ? raw : 0;
  if (typeof raw !== 'string') return 0;
  if (!raw.includes(':')) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  const parts = raw.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

/**
 * @param {string} source which collection it came from
 * @param {Date}   date   the athlete's wall clock: decides the day
 * @param {object} input  the fields a TSS is worked out from
 */
function loadRow(source, date, input, profile, ids = {}) {
  return {
    source,
    date,
    startedAt: date,
    sport: input.sport || 'generic',
    movingTime: input.movingTime,
    elapsedTime: input.elapsedTime,
    distance: Number(input.distance) || 0,
    averageSpeed: Number(input.averageSpeed) || 0,
    averageHeartRate: Number(input.averageHeartRate) || 0,
    ...ids,
    // Kept so that merging two records of one session can work the TSS out
    // again from what both of them know.
    input,
    profile,
    tss: resolveActivityTss(input, profile),
  };
}

const mapFitToLoad = (t, profile) => loadRow('fit', t.timestamp, {
  sport: t.sport,
  movingTime: t.totalTimerTime || t.totalElapsedTime,
  elapsedTime: t.totalElapsedTime,
  distance: t.totalDistance,
  averagePower: t.avgPower,
  normalizedPower: t.normalizedPower,
  averageHeartRate: t.avgHeartRate,
  maxHeartRate: t.maxHeartRate,
  averageSpeed: t.avgSpeed,
  trainingStressScore: t.trainingStressScore,
  manualTss: t.manualTss,
  tssDisplayMode: t.tssDisplayMode,
  title: t.titleManual || t.titleAuto,
  elevation: t.totalAscent,
}, profile);

/** Strava, Garmin and the watch clouds share one document shape. */
const mapExternalToLoad = (source, a, profile, ids) => loadRow(source, a.startDate, {
  sport: a.sport,
  movingTime: a.movingTime || a.elapsedTime,
  elapsedTime: a.elapsedTime,
  distance: a.distance,
  averagePower: a.averagePower,
  weightedAveragePower: a.weightedAveragePower,
  averageSpeed: a.averageSpeed,
  averageHeartRate: a.averageHeartRate,
  manualTss: a.manualTss,
  tssDisplayMode: a.tssDisplayMode,
  title: a.titleManual || a.name,
  elevation: a.total_elevation_gain || a.raw?.totalElevationGainInMeters,
}, profile, ids);

const mapStravaToLoad = (a, profile) => mapExternalToLoad('strava', a, profile, {
  stravaId: a.stravaId != null ? String(a.stravaId) : null,
});

/** Sources that store the real instant, moved to the day the athlete lived it. */
const onAthleteClock = (row, instant, offsetMinutes) => ({
  ...row,
  startedAt: instant,
  date: toWallClock(instant, offsetMinutes),
});

const mapGarminToLoad = (a, profile) => onAthleteClock(
  mapExternalToLoad('garmin', a, profile),
  a.startDate,
  garminOffsetMinutes(a) ?? zoneOffsetMinutes(profile?.timeZone, a.startDate),
);

const mapWatchToLoad = (a, profile) => onAthleteClock(
  mapExternalToLoad(a.source || 'watch', a, profile),
  a.startDate,
  zoneOffsetMinutes(profile?.timeZone, a.startDate),
);

const mapAppleHealthToLoad = (a, profile) => onAthleteClock(loadRow('apple_health', a.startDate, {
  sport: a.sport || a.type,
  movingTime: a.durationSeconds,
  distance: a.distanceMeters,
  averageHeartRate: a.avgHeartRate,
  title: a.titleManual || a.name,
}, profile), a.startDate, zoneOffsetMinutes(profile?.timeZone, a.startDate));

/**
 * A manual training carries load like anything else: a session typed by hand,
 * synced off the watch or recorded as a lactate test is not a rest day.
 *
 * Double counting is not the risk it looks like: a training made from a synced
 * ride names it in sourceStravaActivityId, and one that does not still
 * collapses into it on day, sport and length.
 */
const mapTrainingToLoad = (t, profile) => loadRow('training', t.date, {
  sport: t.sport,
  movingTime: trainingDurationSeconds(t),
  distance: t.distance,
  averagePower: t.avgPower,
  averageHeartRate: t.avgHR,
  maxHeartRate: t.maxHR,
  tss: t.tss,
  tssDisplayMode: t.tssDisplayMode,
  title: t.title,
  elevation: t.elevation,
}, profile, {
  linkedStravaId: t.sourceStravaActivityId != null ? String(t.sourceStravaActivityId) : null,
});

async function findByUserIdBothFormats(Model, idStr, idObj, filter, select) {
  let rows = await Model.find({ userId: idStr, ...filter }).select(select).lean();
  if (!rows.length && idObj) {
    rows = await Model.find({ userId: idObj, ...filter }).select(select).lean();
  }
  return rows;
}

/**
 * Everything the calendar is built from, straight from the database.
 * @param {string|ObjectId} athleteId
 * @param {object} range a Mongo date condition, e.g. { $gte: from }
 */
async function fetchLoadSources(athleteId, range) {
  const idStr = String(athleteId);
  const idObj = mongoose.Types.ObjectId.isValid(idStr) ? new mongoose.Types.ObjectId(idStr) : null;
  const byStart = { startDate: range };
  const [fit, strava, garmin, apple, watch, training] = await Promise.all([
    FitTraining.find({ athleteId: idStr, timestamp: range }).select(SELECT.fit).lean(),
    findByUserIdBothFormats(StravaActivity, idStr, idObj, byStart, SELECT.strava),
    findByUserIdBothFormats(GarminActivity, idStr, idObj, byStart, SELECT.garmin),
    findByUserIdBothFormats(AppleHealthActivity, idStr, idObj, byStart, SELECT.apple),
    findByUserIdBothFormats(WatchActivity, idStr, idObj, byStart, SELECT.watch),
    Training.find({ athleteId: idStr, date: range }).select(SELECT.training).lean(),
  ]);
  for (const a of garmin) {
    if (!(Number(a.averagePower) > 0)) a.averagePower = averagePowerFromLaps(a.laps);
    delete a.laps;
  }
  return { fit, strava, garmin, apple, watch, training };
}

/** The imported sessions thresholds may be guessed from, in one list. */
const importedSessions = (s) => [...s.fit, ...s.strava, ...s.garmin, ...s.apple, ...s.watch];

/** Rows in date order, not yet deduplicated. */
function toLoadRows(sources, profile) {
  return [
    ...sources.fit.map((t) => mapFitToLoad(t, profile)),
    ...sources.strava.map((a) => mapStravaToLoad(a, profile)),
    ...sources.garmin.map((a) => mapGarminToLoad(a, profile)),
    ...sources.apple.map((a) => mapAppleHealthToLoad(a, profile)),
    ...sources.watch.map((a) => mapWatchToLoad(a, profile)),
    ...sources.training.map((t) => mapTrainingToLoad(t, profile)),
  ].filter((r) => r.date).sort((a, b) => new Date(a.date) - new Date(b.date));
}

module.exports = {
  fetchLoadSources,
  importedSessions,
  toLoadRows,
  trainingDurationSeconds,
  mapFitToLoad,
  mapStravaToLoad,
  mapGarminToLoad,
  mapWatchToLoad,
  mapAppleHealthToLoad,
  mapTrainingToLoad,
};
