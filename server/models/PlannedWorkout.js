const mongoose = require('mongoose');

/** Same step schema as WorkoutTemplate (copy, not shared ref) */
const stepTargetSchema = new mongoose.Schema({
  type: {
    type: String,
    // 'pace' carries seconds per km (run) or per 100 m (swim) in `value`, the
    // way every other pace in the app is stored. It was added to the builder
    // without being added here, so a run planned with an exact pace — or any
    // run whose warm-up ramp was generated, since those are pace targets now —
    // failed to save with a 500 and a validation error the athlete could do
    // nothing about.
    enum: ['watts', 'pace', 'percent_ftp', 'percent_lt1', 'percent_lt2',
           'zone', 'lt1', 'lt2', 'open'],
    default: 'open',
  },
  value:    Number,
  useRange: { type: Boolean, default: false },
  rangeMin: Number,
  rangeMax: Number,

  // The exact watts an athlete pinned on a calculated target (a zone, LT1/LT2,
  // a percentage). Without it here Mongoose dropped the field on save: the
  // builder kept showing the number because the client resolver honours it, so
  // the save looked green and the value was gone on the next load.
  override: Number,
}, { _id: false });

const workoutStepSchema = new mongoose.Schema({
  clientId:        String,
  stepType: {
    type: String,
    enum: ['warmup', 'work', 'recovery', 'cooldown', 'rest'],
    default: 'work',
  },
  label:           String,
  durationSeconds: { type: Number, required: true, min: 1 },
  // Distance-based steps (run/swim intervals like 10×1 km): durationType
  // 'distance' + distanceMeters, with durationSeconds keeping the e-pace
  // estimate for the charts. Without these here Mongoose silently dropped
  // them on save and every 1 km repeat degraded into its time estimate.
  durationType:    { type: String, enum: ['time', 'distance'], default: 'time' },
  distanceMeters:  Number,
  powerTarget:     stepTargetSchema,
  hrTarget:        stepTargetSchema,
  cadenceMin:      Number,
  cadenceMax:      Number,
  notes:           String,
  groupId:         String,
  isGroupHeader:   { type: Boolean, default: false },
  groupRepeat:     { type: Number, default: 1 },
  // Which palette block a step came from. Purely descriptive — the exporters
  // and the execution page ignore it — but it is what lets the chart say
  // "Ramp up in 4 steps" and list them, instead of showing four unrelated
  // bars. Mongoose strips fields it does not know, so a block that lived only
  // in the client would look right until the first save and then come back
  // as loose steps.
  blockId:         String,
  blockKind:       String,

}, { _id: false });

const plannedWorkoutSchema = new mongoose.Schema({
  athleteId:  { type: String, required: true, index: true },
  createdBy:  { type: String, required: true },   // coach or self
  date: {
    type: Date,
    required: true,
    index: true,
  },
  /**
   * Wall-clock start, "HH:mm", or null when the session is simply "that day".
   *
   * Kept apart from `date` rather than folded into it: of 329 planned workouts
   * 321 sit at exactly 00:00, so a time inside `date` cannot tell "the athlete
   * chose midnight" from "nobody chose anything" — and the calendar feed has to
   * know the difference. Local wall-clock, not UTC: a session planned for 06:30
   * is 06:30 wherever the athlete wakes up, which is also why the ICS event is
   * written as floating time.
   */
  startTime: {
    type: String,
    default: null,
    validate: {
      validator: (v) => v == null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      message: 'startTime must be HH:mm',
    },
  },
  /**
   * Shared by the copies of a repeated workout. Each one is a plan of its own;
   * this only lets "the following ones" be found again.
   */
  seriesId: { type: String, default: null, maxlength: 64 },
  /** Manual stack order within a calendar day (0 = top). */
  dayOrder: { type: Number, default: 0 },
  sport: {
    type: String,
    enum: ['run', 'bike', 'swim', 'strength', 'gym', 'walk', 'brick', 'crosstrain', 'mtbike', 'rowing', 'lactate', 'other'],
    required: true,
  },
  title:       { type: String, required: true, trim: true },
  description: String,
  templateId:  String,   // WorkoutTemplate _id if created from library
  steps:       [workoutStepSchema],

  // ── Status ────────────────────────────────────────────────────
  status: {
    type: String,
    enum: ['planned', 'completed', 'skipped'],
    default: 'planned',
    index: true,
  },
  completedTrainingId: String,   // Training._id when marked complete
  // The athlete said this plan was not the session the calendar paired it
  // with — and not the next one of the same sport either. Cleared when they
  // pair it by hand.
  unpaired: { type: Boolean, default: false },
  coachNotes:  String,
  comment:     String,
  targetTss:   Number,
  plannedDuration: Number,       // seconds — used when no structured steps
  plannedDistance: Number,       // metres — used when no structured steps
  isLactateTest:   Boolean,
  category:        String,       // category id from CategoryContext
  // Completed workout payload from live execution (time series, per-step averages).
  executionData:   { type: mongoose.Schema.Types.Mixed, default: null },
  fitTrainingId:   String,
  stravaActivityId: String,

  // ── Garmin Connect calendar mirror (Training API) ───────────────
  // Set by utils/garminWorkoutPush when the workout is pushed to the athlete's
  // Garmin calendar; used to update/unschedule instead of duplicating.
  garminWorkoutId:     String,
  garminScheduleId:    String,
  garminScheduledDate: String,  // YYYY-MM-DD the schedule row points at
  garminSyncedAt:      Date,
  garminSyncError:     String,
}, { timestamps: true });

plannedWorkoutSchema.index({ athleteId: 1, date: -1 });
plannedWorkoutSchema.index({ athleteId: 1, status: 1, date: -1 });

module.exports = mongoose.model('PlannedWorkout', plannedWorkoutSchema);
