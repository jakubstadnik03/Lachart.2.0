const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  surname: {
    type: String,
    required: true
  },
  email: {
    type: String,
    required: false,
    unique: true,
    sparse: true, // Allows multiple null/undefined values while maintaining uniqueness for non-null values
    lowercase: true
  },
  password: {
    type: String,
    // Password is only required when the user signs up the classic way.
    // OAuth / Sign-in-with-Apple users have no password — without the
    // appleId exemption Apple Sign-In account creation failed with a
    // validation error, which surfaced to the user as "an error message"
    // (App Store review 2.1(a)).
    required: function() {
      return !this.googleId && !this.facebookId && !this.appleId;
    }
  },
  role: {
    type: String,
    enum: ['admin', 'coach', 'athlete', 'tester', 'testing'],
    default: 'athlete'
  },
  admin: {
    type: Boolean,
    default: false
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastLogin: {
    type: Date,
    default: null
  },
  loginCount: {
    type: Number,
    default: 0
  },
  googleId: {
    type: String,
    sparse: true,
    unique: true
  },
  appleId: {
    type: String,
    sparse: true,
    unique: true
  },
  facebookId: {
    type: String,
    sparse: true,
    unique: true
  },
  dateOfBirth: Date,
  address: String,
  phone: String,
  height: Number,
  weight: Number,
  sport: String,
  specialization: String,
  gender: {
    type: String,
    enum: ['male', 'female'],
    default: 'male'
  },
  bio: String,
  /** Privacy: when true, this athlete's lactate tests are excluded from the
   *  anonymous population benchmarks (they still see their own values). */
  excludeFromBenchmarks: { type: Boolean, default: false },
  coachBranding: {
    logoUrl:      { type: String, default: null },  // URL of coach's uploaded logo
    title:        { type: String, default: null },  // e.g. "Elite Triathlon Club"
    subtitle:     { type: String, default: null },  // e.g. "Lactate Testing Services"
    trademark:    { type: String, default: null },  // e.g. "© 2025 Coach John"
    primaryColor: { type: String, default: null },  // e.g. "#1D4ED8" — PDF header/accent color
    email:        { type: String, default: null },  // contact email shown in PDF footer
    web:          { type: String, default: null },  // website URL shown in PDF footer
    phone:        { type: String, default: null },  // phone number shown in PDF footer
  },
  avatar: {
    type: String,
    default: null
  },
  coachId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  /** Multiple coaches (coachId stays primary / legacy first coach). */
  coachIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  athletes: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  /** Coach-side list of athletes invited but not yet accepted. */
  pendingAthleteIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  resetPasswordToken: String,
  resetPasswordExpires: Date,
  isRegistrationComplete: {
    type: Boolean,
    default: false
  },
  registrationToken: String,
  registrationTokenExpires: Date,
  invitationToken: {
    type: String,
    default: null
  },
  invitationTokenExpires: {
    type: Date,
    default: null
  },
  /** True for stub accounts created when a coach invites an email with no existing account. */
  isPreRegistered: {
    type: Boolean,
    default: false
  },
  pendingCoachId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  pendingAthleteId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  // External integrations
  strava: {
    athleteId: { type: String, default: null },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    expiresAt: { type: Number, default: null },
    autoSync: { type: Boolean, default: false }, // Enable automatic sync
    lastSyncDate: { type: Date, default: null }, // Last successful sync date
    // When the profile picture was last re-read from Strava (see utils/stravaAvatar).
    avatarRefreshedAt: { type: Date, default: null },
    backfillState: { type: String, default: null },
    backfillCursorBefore: { type: Number, default: null },
    backfillStopBefore: { type: Number, default: null },
    backfillStartedAt: { type: Date, default: null },
    backfillLastProgressAt: { type: Date, default: null },
    backfillLastError: { type: String, default: null },
    backfillFinishedAt: { type: Date, default: null },
    // Real-time sync diagnostics: set every time Strava's push subscription
    // fires a webhook event for this athlete. Lets the UI surface whether
    // real-time sync is healthy or whether we're silently falling back to
    // the periodic polling scheduler.
    webhookLastEventAt: { type: Date, default: null }
  },
  garmin: {
    athleteId: { type: String, default: null },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    expiresAt: { type: Number, default: null },
    autoSync: { type: Boolean, default: false }, // Enable automatic sync
    lastSyncDate: { type: Date, default: null }, // Last successful sync date
    // Set every time a Garmin Push/Ping webhook delivers data for this user.
    // Mirrors strava.webhookLastEventAt — lets the UI show whether Garmin's
    // async delivery works at all, or whether backfill data silently never arrives.
    webhookLastEventAt: { type: Date, default: null },
    // Granted Garmin Connect Developer permissions, e.g. ACTIVITY_EXPORT,
    // HISTORICAL_DATA_EXPORT, HEALTH_EXPORT. Populated from /rest/user/permissions.
    permissions: { type: [String], default: undefined },
    permissionsCheckedAt: { type: Date, default: null },
    // When Garmin accepted the request for the wellness history before the connection.
    wellnessBackfillAt: { type: Date, default: null },
    // Last time a Garmin Health API wellness summary (sleep/RHR/HRV) landed.
    lastWellnessSyncAt: { type: Date, default: null }
  },
  // Polar Flow (AccessLink) and COROS (Open API). Tokens stay server-side;
  // the profile payload only exposes connected / autoSync / lastSyncDate.
  polar: {
    athleteId: { type: String, default: null },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    expiresAt: { type: Number, default: null },
    autoSync: { type: Boolean, default: false },
    connected: { type: Boolean, default: false },
    lastSyncDate: { type: Date, default: null },
  },
  coros: {
    athleteId: { type: String, default: null },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    expiresAt: { type: Number, default: null },
    autoSync: { type: Boolean, default: false },
    connected: { type: Boolean, default: false },
    lastSyncDate: { type: Date, default: null },
  },
  /**
   * "We lost your watch" — set when a provider revokes us.
   *
   * Deliberately NOT inside `strava` / `garmin`: the Strava refresh path wipes
   * `user.strava` wholesale when the athlete de-authorises us, so a flag living
   * there would be erased by the very event it records.
   */
  integrationAlerts: {
    strava: {
      needsReconnectAt: { type: Date, default: null },
      reason: { type: String, default: null },
      notifiedAt: { type: Date, default: null },
    },
    garmin: {
      needsReconnectAt: { type: Date, default: null },
      reason: { type: String, default: null },
      notifiedAt: { type: Date, default: null },
    },
    polar: {
      needsReconnectAt: { type: Date, default: null },
      reason: { type: String, default: null },
      notifiedAt: { type: Date, default: null },
    },
    coros: {
      needsReconnectAt: { type: Date, default: null },
      reason: { type: String, default: null },
      notifiedAt: { type: Date, default: null },
    },
  },
  appleHealth: {
    connectedAt: { type: Date, default: null },
    lastWellnessSyncAt: { type: Date, default: null },
    lastWorkoutSyncAt: { type: Date, default: null },
  },
  // Secret token for the read-only ICS training-calendar feed (Apple/Google
  // Calendar subscribe by URL and cannot send auth headers — the token IS the
  // auth). Created on first request from Settings; rotating it kills old URLs.
  calendarFeedToken: { type: String, default: null, index: true },
  // Power zones from lactate tests
  powerZones: {
    cycling: {
      zone1: { min: Number, max: Number, description: String },
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      lt1: Number, // LTP1 in watts
      lt2: Number, // LTP2 in watts
      lastUpdated: Date
    },
    running: {
      zone1: { min: Number, max: Number, description: String }, // pace in seconds
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      lt1: Number, // LTP1 in seconds (pace)
      lt2: Number, // LTP2 in seconds (pace)
      lastUpdated: Date
    },
    swimming: {
      zone1: { min: Number, max: Number, description: String }, // pace in seconds per 100m
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      lt1: Number, // LTP1 in seconds (pace per 100m)
      lt2: Number, // LTP2 in seconds (pace per 100m)
      lastUpdated: Date
    }
  },
  // Heart rate zones from lactate tests or generated from max HR
  heartRateZones: {
    cycling: {
      zone1: { min: Number, max: Number, description: String },
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      maxHeartRate: Number, // Max HR for cycling
      lastUpdated: Date
    },
    running: {
      zone1: { min: Number, max: Number, description: String },
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      maxHeartRate: Number, // Max HR for running
      lastUpdated: Date
    },
    swimming: {
      zone1: { min: Number, max: Number, description: String },
      zone2: { min: Number, max: Number, description: String },
      zone3: { min: Number, max: Number, description: String },
      zone4: { min: Number, max: Number, description: String },
      zone5: { min: Number, max: Number, description: String },
      maxHeartRate: Number, // Max HR for swimming
      lastUpdated: Date
    }
  },
  // History of power zones changes (for tracking progression over time)
  powerZonesHistory: [{
    zones: mongoose.Schema.Types.Mixed,
    source: { type: String, default: 'manual' },
    note: { type: String, default: null },
    createdAt: { type: Date, default: Date.now }
  }],
  // History of heart rate zones changes
  heartRateZonesHistory: [{
    zones: mongoose.Schema.Types.Mixed,
    source: { type: String, default: 'manual' },
    note: { type: String, default: null },
    createdAt: { type: Date, default: Date.now }
  }],
  // Onboarding modals dismissed/skipped (persisted in DB so it syncs across devices)
  onboarding: {
    basicProfileDone: { type: Boolean, default: false },
    unitsDone: { type: Boolean, default: false },
    trainingZonesDone: { type: Boolean, default: false },
    walkthroughDone: { type: Boolean, default: false },
    /** Release tag of the last "What's new" deck the user dismissed. Stored
     *  here rather than localStorage because logout wipes local storage
     *  wholesale, so the modal came back on every single sign-in. */
    whatsNewSeenTag: { type: String, default: null },
    featureTourDone: { type: Boolean, default: false },
    /** The last year whose full-screen recap this person has opened. */
    yearInSportSeen: { type: Number, default: null },
    welcomePaywallDone: { type: Boolean, default: false },
    /**
     * Which of the two coach products this account came for — 'testing'
     * (step tests for clients, a PDF back) or 'coaching' (a roster on a plan).
     * Chooses the first screen after signup; null means never asked or skipped.
     */
    coachUseCase: { type: String, enum: ['testing', 'coaching', null], default: null },
    iosLaunchDone: { type: Boolean, default: false }
  },
  // App language picked in the client (Settings → Language). null = follow
  // the device (pushes then use mobileApp.language); emails are still English.
  language: { type: String, enum: ['en', 'pt-BR', 'de', 'es', 'cs', null], default: null },
  // User preferences for units
  units: {
    distance: {
      type: String,
      enum: ['metric', 'imperial'],
      default: 'metric'
    },
    weight: {
      type: String,
      enum: ['kg', 'lbs'],
      default: 'kg'
    },
    temperature: {
      type: String,
      enum: ['celsius', 'fahrenheit'],
      default: 'celsius'
    }
  },
  // Training preferences
  trainingPreferences: {
    rpeScale: {
      type: String,
      enum: ['rpe', 'borg'],
      default: 'rpe'
    },
    paceDisplay: {
      type: String,
      enum: ['minpkm', 'kmh'],
      default: 'minpkm'
    },
    /** Prefer power/pace TSS or hrTSS when both are available (Form, Fitness, weekly totals). */
    tssDisplayMode: {
      type: String,
      enum: ['power', 'hr'],
      default: 'power'
    },
    /** Per-sport default for new workouts (activity.tssDisplayMode overrides when set). */
    tssDisplayModeBySport: {
      cycling: { type: String, enum: ['power', 'hr'], default: 'power' },
      running: { type: String, enum: ['power', 'hr'], default: 'power' },
      swimming: { type: String, enum: ['power', 'hr'], default: 'power' },
    },
    zonesMethod: {
      type: String,
      enum: ['lactate', 'hrmax', 'ftp'],
      default: 'lactate'
    },
    customZones: {
      enabled: { type: Boolean, default: false },
      zone1: { min: Number, max: Number, label: { type: String, default: 'Active Recovery' } },
      zone2: { min: Number, max: Number, label: { type: String, default: 'Endurance' } },
      zone3: { min: Number, max: Number, label: { type: String, default: 'Tempo' } },
      zone4: { min: Number, max: Number, label: { type: String, default: 'Threshold' } },
      zone5: { min: Number, max: Number, label: { type: String, default: 'VO2 Max' } },
    }
  },
  // Email/notification preferences
  notifications: {
    emailNotifications: { type: Boolean, default: true },
    trainingReminders: { type: Boolean, default: true },
    weeklyReports: { type: Boolean, default: true },
    achievementAlerts: { type: Boolean, default: true },
    /** Mobile push when Strava sync imports new activities (Expo token + optional local notification on Capacitor) */
    pushStravaImport: { type: Boolean, default: true },
    /** Mobile push + scheduled local reminders around lactate tests (Expo / Capacitor) */
    pushLactateTest: { type: Boolean, default: true },
    /** Race countdown, taper and race-day reminders (push + in-app) */
    pushRaceReminders: { type: Boolean, default: true },
    /** High-severity overreaching alerts (push) — phase 2 */
    pushOvertraining: { type: Boolean, default: true },
    /** Daily training reminder at 8:00 (local notification) */
    dailyTrainingReminder: { type: Boolean, default: true },
    /** Proactive daily coaching card (local notification at the athlete's chosen time) */
    dailyCard: { type: Boolean, default: true },
    /** Local wall-clock hour/minute the card is delivered. */
    dailyCardHour: { type: Number, default: 7, min: 0, max: 23 },
    dailyCardMinute: { type: Number, default: 0, min: 0, max: 59 },
    /** Coaching voice — see client constants/coachingStyles.js */
    dailyCardStyle: {
      type: String,
      enum: ['gentle', 'supportive', 'straight', 'direct', 'dark', 'nerd'],
      default: 'supportive',
    },
    /** Show the rotating lactate lesson at the foot of the card. */
    dailyCardLesson: { type: Boolean, default: true },
    /** Sunday evening weekly digest (push / email) */
    weeklyDigest: { type: Boolean, default: true },
    /** Sunday evening weekly digest by email (same summary as push) */
    weeklyDigestEmail: { type: Boolean, default: true },
    /** Coach plan changes, weekly review requests, comment push */
    pushCoachUpdates: { type: Boolean, default: true },
    /** Product news and feature updates (email) */
    marketingEmails: { type: Boolean, default: true },
    /** Product news and feature updates (push) */
    pushProductUpdates: { type: Boolean, default: true },
    /** Email when coach or athlete comments on a training */
    trainingComments: { type: Boolean, default: true },
    // Used to avoid duplicate weekly report sends
    weeklyReportsLastSentWeekStart: { type: Date, default: null }
  },
  /**
   * How often this athlete is asked for the daily wellness check-in
   * (models/WellnessCheckIn.js). Set by the coach per athlete; an athlete with
   * no coach may set their own. Off by default, so nobody is asked until
   * someone decides it is worth asking.
   */
  wellnessCheckIn: {
    mode: { type: String, enum: ['off', 'daily', 'interval'], default: 'off' },
    everyDays: { type: Number, min: 2, max: 14, default: 2 },
    setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: null },
  },
  /**
   * "Your threshold has moved" notices, per sport.
   *
   * Keyed by sport because an athlete's bike and run drift independently, and
   * a rider who has been told about one should still hear about the other.
   * `shiftPct` is what they were last told, so a threshold that keeps creeping
   * the same way does not generate the same sentence every three weeks.
   */
  thresholdShiftNotice: {
    lastCheckedAt: { type: Date, default: null },
    bike: {
      sentAt:   { type: Date, default: null },
      shiftPct: { type: Number, default: null },
      testId:   { type: String, default: null },
    },
    run: {
      sentAt:   { type: Date, default: null },
      shiftPct: { type: Number, default: null },
      testId:   { type: String, default: null },
    },
  },

  /** Last-sent timestamps per training alert type (acute_fatigue, hrv_load, …). */
  trainingAlertsLastSent: {
    type: mongoose.Schema.Types.Mixed,
    default: () => ({}),
  },
  /** ISO week-start key (YYYY-MM-DD) for last Sunday push digest. */
  weeklyDigestPushLastWeekStart: { type: String, default: null },
  /** ISO week-start key for last Sunday email digest. */
  weeklyDigestEmailLastWeekStart: { type: String, default: null },
  /** Friday ISO week key for coach weekly-review request. */
  fridayReviewLastSentWeekStart: { type: String, default: null },
  // Retention email tracking (sent dates prevent duplicates)
  /** Manual, human-triggered outreach (admin dashboard) — not a drip campaign.
   *  Recorded so the same coach is never contacted twice by accident. */
  /** Last authenticated request, stamped by verifyToken (throttled hourly).
   *  Unlike lastLogin this reflects actual usage, including long sessions and
   *  users who registered and never typed a password again. */
  lastSeenAt: { type: Date, default: null },

  outreach: {
    coachOutreachSentAt:        { type: Date, default: null },
    coachOutreachAthleteCount:  { type: Number, default: null },
    athleteOutreachSentAt:      { type: Date, default: null },
    untestedOutreachSentAt:     { type: Date, default: null },
    othersOutreachSentAt:       { type: Date, default: null },
  },

  retentionEmails: {
    weeklyProgressLastSent:  { type: Date, default: null },
    monthlyReportLastSent:   { type: Date, default: null },
    testReminderLastSent:    { type: Date, default: null },
    reengagementLastSent:    { type: Date, default: null },
    /** One-off product-update campaigns. Each key is the campaign code so
     *  re-running the same campaign is idempotent across server restarts. */
    whatsNewMay2026Sent:     { type: Date, default: null },
    iosLaunchJun2026Sent:    { type: Date, default: null },
    paidLaunchJul2026Sent:   { type: Date, default: null },
    /** Recurring product-update newsletter. Unlike the one-off campaigns above,
     *  this is keyed per ISSUE (e.g. "2026-08") so a new changelog can be sent
     *  to everyone again without a code/schema change. Map of issueId → sentAt.
     *  Mongoose Map keys must not contain "." or "$" — issue ids are limited to
     *  [A-Za-z0-9_-] (see productUpdateCampaignService.isValidIssueId). */
    productUpdates:          { type: Map, of: Date, default: undefined },
    /** Failed sends per issue, issueId → count. Enough of them and the recipient
     *  leaves that issue's queue. Counts rather than dates, because any date in
     *  retentionEmails reads to utils/marketingThrottle as a marketing send. */
    productUpdateFailures:   { type: Map, of: Number, default: undefined },
    /** The January "your year in sport" letter, year → sentAt, so it can come
     *  back every winter. Failures are counts, for the same reason as above. */
    yearInSport:             { type: Map, of: Date, default: undefined },
    yearInSportFailures:     { type: Map, of: Number, default: undefined },
    /** Automated web-only re-engagement drip (app → Strava → planning). */
    appReengagementStep1Sent: { type: Date, default: null },
    appReengagementStep2Sent: { type: Date, default: null },
    appReengagementStep3Sent: { type: Date, default: null },
    /** One-time win-back email (Pro upsell for test-runners / activation for
     *  dormant accounts). Sent once ever; segment recorded for analytics. */
    winBackSent:              { type: Date, default: null },
    winBackSegment:           { type: String, default: null },
    /** One-time "what was missing" email. Two segments: `churned` for accounts
     *  whose subscription ended, `never-started` for those that never began a
     *  plan at all — the mail cannot tell the second group their subscription
     *  ended, so the copy differs and the segment is recorded. Sent once ever.
     *
     *  These two keys have to be declared here or the subdocument is strict
     *  enough to drop them silently: the send would never mark anyone, and the
     *  scheduler would mail the same people on every tick. */
    cancelFeedbackSent:       { type: Date, default: null },
    cancelFeedbackSegment:    { type: String, default: null },
    /** The recurring premium letter — the only campaign here that comes back.
     *  Three sends, two months apart, then never again, so it needs a count
     *  as well as a date. Declared for the same reason the two keys above say
     *  they are: this subdocument is strict, and an undeclared path is dropped
     *  from writes as silently as from queries — the send would mark nobody
     *  and the scheduler would mail the same people on every tick. */
    premiumPitch: {
      count:  { type: Number, default: 0 },
      lastAt: { type: Date,   default: null },
    },
    /** One-time "zones ready — connect Strava/Garmin/Apple Health" email for
     *  athletes who have ≥1 test but no tracker. Sent once ever. */
    trackerConnectSent:       { type: Date, default: null },
    /** One-time "here is the curve your training implies" email, for athletes
     *  who have never tested. Sent once ever; the sport it spoke about is
     *  recorded so a later run cannot repeat itself for the other one. */
    predictedCurveSent:       { type: Date, default: null },
    predictedCurveSport:      { type: String, default: null },
    /** One-time "your coach saved a real test and you have never opened it"
     *  email, carrying that athlete's own curve. The mirror image of
     *  predictedCurve: that one is for people with no test, this one for
     *  people with a test and no account use. Sent once ever. */
    savedCurveSent:           { type: Date, default: null },
    milestones: {
      firstTestSent:              { type: Boolean, default: false },
      fiveTestsSent:              { type: Boolean, default: false },
      tenTestsSent:               { type: Boolean, default: false },
      twentyFiveTestsSent:        { type: Boolean, default: false },
      anniversarySixMonthsSent:   { type: Boolean, default: false },
      anniversaryOneYearSent:     { type: Boolean, default: false },
      lt2ImprovementBaseline:     { type: Number,  default: null  },
      lt2Improvement5Sent:        { type: Boolean, default: false },
      lt2Improvement10Sent:       { type: Boolean, default: false },
      inviteCoachSent:            { type: Boolean, default: false },
    }
  },
  // Thank you email tracking
  thankYouEmail: {
    sent: { type: Boolean, default: false },
    sentCount: { type: Number, default: 0 },
    lastSent: { type: Date, default: null }
  },
  reactivationEmail: {
    sent: { type: Boolean, default: false },
    sentCount: { type: Number, default: 0 },
    lastSent: { type: Date, default: null }
  },
  featureAnnouncementEmail: {
    sent: { type: Boolean, default: false },
    sentCount: { type: Number, default: 0 },
    lastSent: { type: Date, default: null }
  },
  stravaReminderEmail: {
    sent: { type: Boolean, default: false },
    sentCount: { type: Number, default: 0 },
    lastSent: { type: Date, default: null }
  },
  appDownloadEmail: {
    sent: { type: Boolean, default: false },
    sentCount: { type: Number, default: 0 },
    lastSent: { type: Date, default: null }
  },
  // Email verification
  emailVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: {
    type: String,
    default: null
  },
  emailVerificationTokenExpires: {
    type: Date,
    default: null
  },
  /**
   * How the account was first created (set for new signups; null for legacy users → inferred in API).
   * Must allow null: Mongoose enum does not treat null as “unset”, and legacy DB rows have null.
   */
  signupMethod: {
    type: String,
    required: false,
    default: null,
    validate: {
      validator(v) {
        return v == null || ['email', 'google', 'apple', 'facebook', 'coach_invite'].includes(v);
      },
      message: 'Invalid signupMethod'
    }
  },
  // Geolocation captured at registration time
  registrationLocation: {
    ip: { type: String, default: null },
    country: { type: String, default: null },
    countryCode: { type: String, default: null },
    city: { type: String, default: null },
    region: { type: String, default: null },
    timezone: { type: String, default: null },
    resolvedAt: { type: Date, default: null }
  },
  // Last resolved login location (updated on successful sign-in)
  lastLoginLocation: {
    ip: { type: String, default: null },
    country: { type: String, default: null },
    countryCode: { type: String, default: null },
    city: { type: String, default: null },
    region: { type: String, default: null },
    timezone: { type: String, default: null },
    resolvedAt: { type: Date, default: null }
  },
  // Mobile push notification tokens (Expo)
  expoPushTokens: {
    type: [String],
    default: []
  },
  /** Native iOS/Android app usage (updated on launch / foreground). */
  mobileApp: {
    platform: { type: String, enum: ['ios', 'android'] },
    appVersion: { type: String, default: null },
    firstSeenAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    // What the app is showing right now, for someone on "Automatic".
    language: { type: String, enum: ['en', 'pt-BR', 'de', 'es', 'cs', null], default: null },
  },
  // Subscription reference (populated when needed)
  subscriptionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Subscription',
    default: null
  },
  /**
   * Manual premium access (comp accounts, testing, support).
   * Effective premium = premium === true OR active paid Subscription (see server/utils/premiumAccess.js).
   */
  premium: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Legacy rows / partial updates can leave enum fields as null; Mongoose enum rejects null on save().
userSchema.pre('validate', function normalizeSignupMethod(next) {
  if (this.signupMethod === null) {
    this.set('signupMethod', undefined);
  }
  if (this.mobileApp?.platform === null) {
    this.set('mobileApp.platform', undefined);
  }
  next();
});

// Sport normalisation: the app uses the short keys 'bike' | 'run' | 'swim'
// everywhere downstream (charts, filtering, grouping). Some signup paths and
// historical records used the long form ("cycling" / "running" / "swimming"),
// which silently broke the coach dashboard for users like Andrea (her athlete
// "cycling" didn't match any of the bike/run/swim branches). Coerce to short
// form on every save so downstream code can rely on a single value.
function normaliseSport(s) {
  if (!s || typeof s !== 'string') return s;
  const v = s.trim().toLowerCase();
  if (v === 'cycling' || v === 'cycle' || v === 'ride' || v === 'mtb' || v === 'mountainbike' || v === 'mtbike') return 'bike';
  if (v === 'running') return 'run';
  if (v === 'swimming') return 'swim';
  return v;
}
userSchema.pre('validate', function normaliseUserSport(next) {
  if (this.sport) this.sport = normaliseSport(this.sport);
  next();
});
// findOneAndUpdate / updateOne paths bypass pre('validate'); cover them too.
userSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function normaliseUpdateSport(next) {
  const update = this.getUpdate();
  if (!update) return next();
  if (update.sport) update.sport = normaliseSport(update.sport);
  if (update.$set && update.$set.sport) update.$set.sport = normaliseSport(update.$set.sport);
  next();
});

// Odstranění starého indexu, pokud existuje; oprava email indexu na sparse (umožní více uživatelů bez emailu)
mongoose.connection.on('connected', async () => {
  try {
    await mongoose.connection.db.collection('users').dropIndex('id_1');
    console.log('Starý index byl odstraněn');
  } catch (error) {
    // index nemusí existovat
  }
  try {
    const coll = mongoose.connection.db.collection('users');
    const indexes = await coll.indexes();
    const emailIdx = indexes.find((i) => i.name === 'email_1');
    if (emailIdx && !emailIdx.sparse) {
      await coll.dropIndex('email_1');
      await mongoose.model('User').syncIndexes();
      console.log('Email index recreated with sparse: true (multiple users without email allowed)');
    }
  } catch (err) {
    console.warn('Email index migration:', err.message);
  }
});

module.exports = mongoose.model("User", userSchema);
