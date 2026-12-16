const { channel } = require('../utils/streamChannel');
const FitTraining = require('../models/fitTraining');
const User = require('../models/UserModel');
const fs = require('fs');
const path = require('path');
const FitParser = require('fit-file-parser').default;
const TrainingAbl = require('../abl/trainingAbl');
const { notifyCoachesOfAthlete, notifyAthlete } = require('../utils/notificationHelper');
const { invalidateFitCacheForUser } = require('../utils/fitRouteCache');
const { sanitizeSavedAutoLaps } = require('../utils/sanitizeSavedAutoLaps');
const { normalizeSportForNotif } = require('../utils/sportNotif');
const { athleteHasCoachUser } = require('../utils/athleteCoachAccess');
const {
  resolveAnalysisSportKey,
  resolveFitSportKey,
  hrZoneProfileSport,
  addSportHrZone,
  addSportActivity,
} = require('../utils/analysisSportKey');

/**
 * Parse FIT file and extract training data
 */
async function parseFitFile(filePath) {
  try {
    const fileBuffer = fs.readFileSync(filePath);
    console.log(`Reading FIT file, size: ${fileBuffer.length} bytes`);
    
    if (fileBuffer.length === 0) {
      throw new Error('FIT file is empty');
    }
    
    const fitParser = new FitParser({
      force: true,
      speedUnit: 'm/s',  // Use m/s for consistency
      lengthUnit: 'm',
      temperatureUnit: 'celsius',
      elapsedRecordField: true,
      mode: 'list'
    });
    
    return new Promise((resolve, reject) => {
      fitParser.parse(fileBuffer, (error, data) => {
        if (error) {
          console.error('FIT parser error:', error);
          reject(error);
          return;
        }
        
        console.log('FIT parser success, data structure:', {
          hasActivity: !!data.activity,
          sessionsCount: data.sessions?.length || 0,
          lapsCount: data.laps?.length || 0,
          recordsCount: data.records?.length || 0,
          hasFileId: !!data.file_id
        });
        
        resolve({
          activity: data.activity || null,
          sessions: data.sessions || [],
          laps: data.laps || [],
          records: data.records || [],
          events: data.events || [],
          deviceInfo: data.file_id || null,
          metadata: {}
        });
      });
    });
  } catch (error) {
    console.error('Error parsing FIT file:', error);
    console.error('Error stack:', error.stack);
    throw new Error(`Failed to parse FIT file: ${error.message}`);
  }
}

/**
 * Convert FIT data to our schema format
 */
function convertFitToTraining(fitData, athleteId, originalFileName) {
  const session = fitData.sessions[0] || fitData.activity || {};
  const records = fitData.records || [];
  const laps = fitData.laps || [];
  
  // Helper to safely get values from FIT messages (fit-file-parser uses objects with value property)
  const getValue = (obj, prop, defaultValue = null) => {
    if (!obj) return defaultValue;
    
    // Try direct property access
    let value = obj[prop];
    
    // If value is an object with 'value' property, extract it
    if (value && typeof value === 'object' && 'value' in value) {
      value = value.value;
    }
    
    if (value !== undefined && value !== null) return value;
    
    // Try camelCase variations
    const camelCase = prop.replace(/_([a-z])/g, (g) => g[1].toUpperCase());
    value = obj[camelCase];
    if (value && typeof value === 'object' && 'value' in value) {
      value = value.value;
    }
    if (value !== undefined && value !== null) return value;
    
    // Try snake_case
    const snakeCase = prop.replace(/([A-Z])/g, '_$1').toLowerCase();
    value = obj[snakeCase];
    if (value && typeof value === 'object' && 'value' in value) {
      value = value.value;
    }
    if (value !== undefined && value !== null) return value;
    
    return defaultValue;
  };
  
  // Debug: Log session structure
  if (session && Object.keys(session).length > 0) {
    console.log('Session keys:', Object.keys(session).slice(0, 20));
    console.log('Session sample:', JSON.stringify(session, null, 2).substring(0, 1000));
  }

  // Determine sport
  let sport = 'generic';
  const sportValue = getValue(session, 'sport') || getValue(session, 'type') || getValue(fitData.activity, 'sport');
  if (sportValue !== null && sportValue !== undefined) {
    const sportStr = String(sportValue).toLowerCase().replace(/\s+/g, '');
    const sportMap = {
      'running': 'running',
      'running1': 'running',
      'cycling': 'cycling',
      'cycling2': 'cycling',
      'swimming': 'swimming',
      'swimming3': 'swimming',
      'walking': 'running',
      'hiking': 'running',
      'run': 'running',
      'bike': 'cycling',
      'swim': 'swimming',
      '0': 'generic',
      '1': 'running',
      '2': 'cycling',
      '3': 'swimming'
    };
    sport = sportMap[sportStr] || 'generic';
  }

  // Get session totals - fit-file-parser provides these directly in seconds/meters
  const totalElapsedTimeRaw = getValue(session, 'total_elapsed_time') || 
                               getValue(session, 'totalElapsedTime') || 0;
  // Value is already in seconds, no conversion needed
  const totalElapsedTime = typeof totalElapsedTimeRaw === 'number' ? totalElapsedTimeRaw : 0;
  
  const totalDistanceRaw = getValue(session, 'total_distance') || 
                           getValue(session, 'totalDistance') || 0;
  // Value is already in meters
  const totalDistance = typeof totalDistanceRaw === 'number' ? totalDistanceRaw : 0;
  
  // Calculate averages - fit-file-parser uses snake_case and provides values in different units
  const validRecords = records.filter(r => getValue(r, 'timestamp'));
  
  // Session values might be in different formats
  const avgSpeed = (getValue(session, 'avg_speed') || getValue(session, 'avgSpeed')) || 
                   calculateAverage(validRecords, 'speed');
  const maxSpeed = (getValue(session, 'max_speed') || getValue(session, 'maxSpeed')) || 
                   Math.max(...validRecords.map(r => getValue(r, 'speed', 0) || 0), 0);
  const avgHeartRate = (getValue(session, 'avg_heart_rate') || getValue(session, 'avgHeartRate')) || 
                       calculateAverage(validRecords, 'heart_rate');
  const maxHeartRate = (getValue(session, 'max_heart_rate') || getValue(session, 'maxHeartRate')) || 
                       Math.max(...validRecords.map(r => getValue(r, 'heart_rate', 0) || 0), 0);
  const avgPower = (getValue(session, 'avg_power') || getValue(session, 'avgPower')) || 
                   calculateAverage(validRecords, 'power');
  const maxPower = (getValue(session, 'max_power') || getValue(session, 'maxPower')) || 
                   Math.max(...validRecords.map(r => getValue(r, 'power', 0) || 0), 0);
  const avgCadence = (getValue(session, 'avg_cadence') || getValue(session, 'avgCadence')) || 
                     calculateAverage(validRecords, 'cadence');
  const maxCadence = (getValue(session, 'max_cadence') || getValue(session, 'maxCadence')) || 
                     Math.max(...validRecords.map(r => getValue(r, 'cadence', 0) || 0), 0);

  // Convert records to our format - fit-file-parser uses snake_case
  const convertedRecords = validRecords.map((record) => {
    const timestamp = getValue(record, 'timestamp');
    return {
      timestamp: timestamp ? (timestamp instanceof Date ? timestamp : new Date(timestamp)) : null,
      positionLat: getValue(record, 'position_lat') || getValue(record, 'positionLat'),
      positionLong: getValue(record, 'position_long') || getValue(record, 'positionLong'),
      distance: getValue(record, 'distance'),
      altitude: getValue(record, 'altitude'),
      speed: getValue(record, 'speed'),
      power: getValue(record, 'power'),
      heartRate: getValue(record, 'heart_rate') || getValue(record, 'heartRate'),
      cadence: getValue(record, 'cadence'),
      temperature: getValue(record, 'temperature'),
      grade: getValue(record, 'grade'),
    };
  }).filter(r => r.timestamp);

  // Convert laps to our format - fit-file-parser uses snake_case, values are already in correct units
  const convertedLaps = laps.map((lap, index) => {
    const startTime = getValue(lap, 'start_time') || getValue(lap, 'startTime');
    const totalElapsedTimeRaw = getValue(lap, 'total_elapsed_time') || 
                                getValue(lap, 'totalElapsedTime') || 0;
    const totalTimerTimeRaw = getValue(lap, 'total_timer_time') || 
                              getValue(lap, 'totalTimerTime') || 0;
    
    return {
      lapNumber: index + 1,
      startTime: startTime ? (startTime instanceof Date ? startTime : new Date(startTime)) : null,
      totalElapsedTime: typeof totalElapsedTimeRaw === 'number' ? totalElapsedTimeRaw : 0,
      totalTimerTime: typeof totalTimerTimeRaw === 'number' ? totalTimerTimeRaw : 0,
      totalDistance: getValue(lap, 'total_distance') || getValue(lap, 'totalDistance') || 0,
      totalCycles: getValue(lap, 'total_cycles') || getValue(lap, 'totalCycles') || 0,
      avgSpeed: getValue(lap, 'avg_speed') || getValue(lap, 'avgSpeed') || 0,
      maxSpeed: getValue(lap, 'max_speed') || getValue(lap, 'maxSpeed') || 0,
      avgHeartRate: getValue(lap, 'avg_heart_rate') || getValue(lap, 'avgHeartRate') || null,
      maxHeartRate: getValue(lap, 'max_heart_rate') || getValue(lap, 'maxHeartRate') || null,
      avgPower: getValue(lap, 'avg_power') || getValue(lap, 'avgPower') || null,
      maxPower: getValue(lap, 'max_power') || getValue(lap, 'maxPower') || null,
      avgCadence: getValue(lap, 'avg_cadence') || getValue(lap, 'avgCadence') || null,
      maxCadence: getValue(lap, 'max_cadence') || getValue(lap, 'maxCadence') || null,
      startPositionLat: getValue(lap, 'start_position_lat') || getValue(lap, 'startPositionLat') || null,
      startPositionLong: getValue(lap, 'start_position_long') || getValue(lap, 'startPositionLong') || null,
      endPositionLat: getValue(lap, 'end_position_lat') || getValue(lap, 'endPositionLat') || null,
      endPositionLong: getValue(lap, 'end_position_long') || getValue(lap, 'endPositionLong') || null,
    };
  });

  const sessionTimestamp = getValue(session, 'timestamp') || 
                           getValue(session, 'start_time') || 
                           getValue(session, 'startTime') ||
                           (records.length > 0 ? getValue(records[0], 'timestamp') : null);
  
  const totalTimerTimeRaw = getValue(session, 'total_timer_time') || 
                            getValue(session, 'totalTimerTime') || 0;
  const totalTimerTime = typeof totalTimerTimeRaw === 'number' ? totalTimerTimeRaw : 0;
  
  // Get sub_sport value (might be object with value property)
  let subSport = getValue(session, 'sub_sport') || getValue(session, 'subSport');
  if (subSport && typeof subSport === 'object' && 'value' in subSport) {
    subSport = subSport.value;
  }
  if (typeof subSport === 'string') {
    subSport = subSport.replace(/_/g, ' ');
  }
  
  return {
    athleteId,
    originalFileName,
    sport,
    subSport: subSport || null,
    timestamp: sessionTimestamp ? (sessionTimestamp instanceof Date ? sessionTimestamp : new Date(sessionTimestamp)) : new Date(),
    totalElapsedTime: totalElapsedTime || 0, // Already in seconds
    totalTimerTime: totalTimerTime || 0, // Already in seconds
    totalDistance: totalDistance || 0, // Already in meters
    totalAscent: getValue(session, 'total_ascent') || getValue(session, 'totalAscent') || 0,
    totalDescent: getValue(session, 'total_descent') || getValue(session, 'totalDescent') || 0,
    totalCalories: getValue(session, 'total_calories') || getValue(session, 'totalCalories') || null,
    avgSpeed: avgSpeed || 0, // Already in m/s
    maxSpeed: isFinite(maxSpeed) ? maxSpeed : 0,
    avgHeartRate: avgHeartRate || null,
    maxHeartRate: isFinite(maxHeartRate) ? maxHeartRate : null,
    avgPower: avgPower || null,
    maxPower: isFinite(maxPower) ? maxPower : null,
    avgCadence: avgCadence || null,
    maxCadence: isFinite(maxCadence) ? maxCadence : null,
    records: convertedRecords,
    laps: convertedLaps,
    manufacturer: fitData.deviceInfo ? (getValue(fitData.deviceInfo, 'manufacturer') || null) : null,
    product: fitData.deviceInfo ? (getValue(fitData.deviceInfo, 'product') || null) : null,
    serialNumber: fitData.deviceInfo ? (getValue(fitData.deviceInfo, 'serial_number') || getValue(fitData.deviceInfo, 'serialNumber') || null) : null,
    softwareVersion: fitData.deviceInfo ? (getValue(fitData.deviceInfo, 'software_version') || getValue(fitData.deviceInfo, 'softwareVersion') || null) : null,
  };
}

function calculateAverage(records, field) {
  const values = records
    .map(r => {
      // Try direct property
      let value = r[field];
      if (value !== undefined && value !== null) {
        // If it's an object with value property, extract it
        if (typeof value === 'object' && 'value' in value) {
          value = value.value;
        }
        if (typeof value === 'number' && isFinite(value)) return value;
      }
      
      // Try snake_case version
      const snakeField = field.replace(/([A-Z])/g, '_$1').toLowerCase();
      value = r[snakeField];
      if (value !== undefined && value !== null) {
        if (typeof value === 'object' && 'value' in value) {
          value = value.value;
        }
        if (typeof value === 'number' && isFinite(value)) return value;
      }
      
      return null;
    })
    .filter(v => v !== null && v !== undefined && !isNaN(v) && isFinite(v));
  if (values.length === 0) return null;
  return values.reduce((sum, val) => sum + val, 0) / values.length;
}

/**
 * Upload and parse FIT file
 */
async function uploadFitFile(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const filePath = req.file.path;
    const originalFileName = req.file.originalname;
    const fileSize = req.file.size;

    console.log(`Processing FIT file: ${originalFileName} (${fileSize} bytes)`);

    // Parse FIT file
    const fitData = await parseFitFile(filePath);
    console.log('Parsed FIT data structure:', {
      sessions: fitData.sessions?.length || 0,
      laps: fitData.laps?.length || 0,
      records: fitData.records?.length || 0,
      hasActivity: !!fitData.activity,
      hasDeviceInfo: !!fitData.deviceInfo
    });
    
    // Convert to our schema
    // Ensure athleteId is stored as string (schema expects String type)
    const trainingData = convertFitToTraining(fitData, String(userId), originalFileName);
    trainingData.fileSize = fileSize;
    
    console.log('Converted training data:', {
      sport: trainingData.sport,
      totalDistance: trainingData.totalDistance,
      totalElapsedTime: trainingData.totalElapsedTime,
      totalTimerTime: trainingData.totalTimerTime,
      avgSpeed: trainingData.avgSpeed,
      maxSpeed: trainingData.maxSpeed,
      avgHeartRate: trainingData.avgHeartRate,
      maxHeartRate: trainingData.maxHeartRate,
      avgPower: trainingData.avgPower,
      maxPower: trainingData.maxPower,
      recordsCount: trainingData.records?.length || 0,
      lapsCount: trainingData.laps?.length || 0,
      firstRecord: trainingData.records?.[0],
      firstLap: trainingData.laps?.[0]
    });

    // Auto-categorise from the FIT title before saving. Same rules as the
    // Strava sync path: title keywords ("VO2max", "LT2", "threshold", …)
    // map to a category and we set it on the doc when it's currently empty.
    // Bypasses the auto-classify modal so brand-new uploads land in the
    // right bucket immediately.
    try {
      if (!trainingData.category) {
        const { _acCategorizeByTitle } = require('../routes/integrationsRoutes');
        if (typeof _acCategorizeByTitle === 'function') {
          const titleText = trainingData.titleManual || trainingData.titleAuto
            || trainingData.title || trainingData.originalFileName || '';
          const { category: titleCat, matchedKeyword } = _acCategorizeByTitle(titleText);
          if (titleCat) {
            trainingData.category = titleCat;
            console.log(`[FIT upload] Auto-categorized "${titleText}" → ${titleCat} (keyword: ${matchedKeyword})`);
          }
        }
      }
    } catch (e) {
      // Non-fatal — upload continues without auto-category.
      console.warn('[FIT upload] auto-categorize from title failed:', e?.message);
    }

    // Save to database
    const fitTraining = new FitTraining(trainingData);
    await fitTraining.save();

    // Delete temporary file
    fs.unlinkSync(filePath);

    console.log(`Successfully processed FIT file: ${fitTraining._id}`);

    // In-app notification: confirm upload to the uploader + notify coach (fire-and-forget)
    const sportLabel = trainingData.sport ? ` (${trainingData.sport})` : '';
    const durationMin = trainingData.totalElapsedTime ? Math.round(trainingData.totalElapsedTime / 60) : null;
    const durationStr = durationMin ? ` · ${durationMin} min` : '';
    const notifBody = `FIT file uploaded${sportLabel}${durationStr}.`;

    const notifSport = normalizeSportForNotif(trainingData.sport);
    notifyAthlete(String(userId), {
      type: 'fit_uploaded',
      title: 'Training uploaded',
      body: notifBody,
      resourceId: String(fitTraining._id),
      resourceType: 'fit',
      sport: notifSport,
    }).catch(() => {});

    // Coaches are not notified on FIT upload — only lactate/comments trigger coach notifications.

    // Bust the server-side route cache so subsequent GET /api/fit/trainings returns fresh data
    invalidateFitCacheForUser(userId);

    res.status(201).json({
      success: true,
      training: fitTraining,
      message: 'FIT file uploaded and parsed successfully'
    });
  } catch (error) {
    console.error('Error uploading FIT file:', error);
    
    // Clean up file if it exists
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    res.status(500).json({
      error: 'Failed to process FIT file',
      message: error.message
    });
  }
}

/**
 * Get all FIT trainings for user
 */
async function getFitTrainings(req, res) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    // Get user to check role
    const User = require('../models/UserModel');
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Determine which athleteId to use
    let targetAthleteId = userId.toString(); // Always convert to string for consistency
    
    // Only process athleteId if it's provided and not empty/null/undefined
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && 
        athleteIdParam !== 'null' && 
        athleteIdParam !== 'undefined' && 
        String(athleteIdParam).trim() !== '' &&
        athleteIdParam !== null &&
        athleteIdParam !== undefined) {
      // If query parameter is provided, validate access (stejné role jako /api/integrations/activities)
      const requesterRole = String(user.role || '').toLowerCase();
      if (['coach', 'tester', 'testing'].includes(requesterRole)) {
        // Coach / tester může vlastní nebo svěřenecká data
        if (String(athleteIdParam) === String(userId)) {
          targetAthleteId = String(userId);
        } else {
          const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
          if (!athlete) {
            return res.status(404).json({ error: 'Athlete not found' });
          }
          // Support both coachId (singular) and coachIds (array)
          const athleteCoachIds = [
            ...(Array.isArray(athlete.coachIds) ? athlete.coachIds.map(String) : []),
            ...(athlete.coachId ? [String(athlete.coachId)] : []),
          ];
          if (!athleteCoachIds.includes(String(userId))) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetAthleteId = String(athleteIdParam);
        }
      } else if (requesterRole === 'athlete') {
        // Athlete can only view their own trainings - ignore athleteId parameter
        targetAthleteId = String(userId);
      }
    } else {
      // No athleteId provided - use user's own ID
      targetAthleteId = String(userId);
    }

    // Ensure targetAthleteId is a string
    // athleteId is stored as String in the schema, so we need to match it exactly
    // When userId is ObjectId, convert it to string
    const targetAthleteIdStr = targetAthleteId ? String(targetAthleteId) : String(userId);
    
    if (process.env.NODE_ENV !== 'production') {
      console.log('Fetching FIT trainings:', {
        userId: String(userId),
        userIdType: typeof userId,
        targetAthleteId: targetAthleteIdStr,
        userRole: user.role,
        athleteIdParam: req.query.athleteId
      });
    }
    
    try {
      // Optimize: Only fetch last 2 years of trainings (reduces query time significantly)
      const twoYearsAgo = new Date();
      twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
      
      // Find trainings with the athleteId as string
      // Try both userId.toString() and String(userId) to handle different formats
      // Some older / malformed FIT imports may have missing `timestamp`.
      // Include those by falling back to `uploadDate` so users still see their trainings list.
      let trainings = await FitTraining.find({
        athleteId: targetAthleteIdStr,
        $or: [
          { timestamp: { $gte: twoYearsAgo } },
          { timestamp: { $exists: false }, uploadDate: { $gte: twoYearsAgo } },
          { timestamp: null, uploadDate: { $gte: twoYearsAgo } },
        ]
      })
        .sort({ timestamp: -1, uploadDate: -1 })
        .limit(1000) // Limit to 1000 most recent trainings
        .select('-records'); // Don't send all records by default

      // If no results and userId is ObjectId, try with ObjectId.toString() format
      if (trainings.length === 0 && userId && userId.toString && userId.toString() !== targetAthleteIdStr) {
        trainings = await FitTraining.find({
          athleteId: userId.toString(),
          $or: [
            { timestamp: { $gte: twoYearsAgo } },
            { timestamp: { $exists: false }, uploadDate: { $gte: twoYearsAgo } },
            { timestamp: null, uploadDate: { $gte: twoYearsAgo } },
          ]
        })
          .sort({ timestamp: -1, uploadDate: -1 })
          .limit(1000)
          .select('-records');
      }

      console.log(`Found ${trainings.length} FIT trainings for athleteId: ${targetAthleteIdStr}`);

      res.json(trainings);
    } catch (dbError) {
      console.error('Database error fetching FIT trainings:', dbError);
      throw dbError;
    }
  } catch (error) {
    console.error('Error fetching FIT trainings:', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
}

/**
 * Which athlete's trainings may this request touch?
 *
 * Own data unless ?athleteId= names someone else; then the requester must be
 * coach-like and linked to that athlete (coachId/coachIds — the same link the
 * GET /trainings list checks) or an admin. Without this every coach edit of an
 * athlete's FIT training 404-ed on the `athleteId: userId` ownership match,
 * while the Strava/Garmin update routes accepted the same edit.
 *
 * @returns {Promise<{ ok: true, athleteId: string } | { ok: false, status: number, error: string }>}
 */
async function resolveTargetAthleteId(req) {
  const userId = req.user?.userId;
  const param = req.query.athleteId;
  const clean = param != null ? String(param).trim() : '';
  if (!clean || clean === 'null' || clean === 'undefined' || clean === String(userId)) {
    return { ok: true, athleteId: String(userId) };
  }
  const requester = await User.findById(userId).select('role admin').lean();
  if (!requester) return { ok: false, status: 404, error: 'User not found' };
  const role = String(requester.role || '').toLowerCase();
  const isAdmin = role === 'admin' || requester.admin === true;
  const isCoachLike = isAdmin || ['coach', 'tester', 'testing'].includes(role);
  if (!isCoachLike) return { ok: false, status: 403, error: 'Not authorised to manage this athlete' };
  const athlete = await User.findById(clean).select('coachId coachIds').lean();
  if (!athlete) return { ok: false, status: 404, error: 'Athlete not found' };
  const coachIds = [
    ...(Array.isArray(athlete.coachIds) ? athlete.coachIds.map(String) : []),
    ...(athlete.coachId ? [String(athlete.coachId)] : []),
  ];
  if (!coachIds.includes(String(userId)) && !isAdmin) {
    return { ok: false, status: 403, error: 'This athlete does not belong to your team' };
  }
  return { ok: true, athleteId: clean };
}

/**
 * Get single FIT training with records
 */
async function getFitTraining(req, res) {
  try {
    const trainingId = req.params.id;

    const target = await resolveTargetAthleteId(req);
    if (!target.ok) return res.status(target.status).json({ error: target.error });

    const training = await FitTraining.findOne({
      _id: trainingId,
      athleteId: target.athleteId
    });

    if (!training) {
      return res.status(404).json({ error: 'Training not found' });
    }

    res.json(training);
  } catch (error) {
    console.error('Error fetching FIT training:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * Update lactate values for intervals/records
 */
async function updateLactate(req, res) {
  try {
    const userId = req.user?.userId;
    const trainingId = req.params.id;
    const { lactateValues } = req.body; // { lapIndex: number, lactate: number } or { recordIndex: number, lactate: number }

    const target = await resolveTargetAthleteId(req);
    if (!target.ok) return res.status(target.status).json({ error: target.error });

    const training = await FitTraining.findOne({
      _id: trainingId,
      athleteId: target.athleteId
    });

    if (!training) {
      return res.status(404).json({ error: 'Training not found' });
    }

    // Update lactate values
    lactateValues.forEach(({ type, index, lactate }) => {
      if (type === 'lap' && training.laps[index]) {
        training.laps[index].lactate = lactate;
      } else if (type === 'record' && training.records[index]) {
        training.records[index].lactate = lactate;
      }
    });

    training.analysisComplete = true;
    await training.save();

    // Sync to Training model - sync all intervals (not just those with lactate)
    // Owner of the training, not the requester — a coach edit must not
    // re-assign the synced Training to the coach.
    try {
      await TrainingAbl.syncTrainingFromSource('fit', training, String(training.athleteId));
    } catch (syncError) {
      console.error('Error syncing to Training model:', syncError);
    }

    // Notify coaches (athlete just annotated their training with lactate) — fire-and-forget
    ;(async () => {
      try {
        const actor = await User.findById(userId).select('name surname role').lean();
        const actorName = actor ? `${actor.name} ${actor.surname}`.trim() : 'Your athlete';
        const trainingTitle = training.name || training.title || 'a training';

        if (!actor || actor.role !== 'coach') {
          // Athlete added lactate → notify their coaches
          await notifyCoachesOfAthlete(userId, {
            type: 'lactate_added',
            title: '💧 Lactate added to training',
            body: `${actorName} added lactate values to "${trainingTitle}"`,
            resourceId: String(training._id),
            resourceType: 'fit',
            fromName: actorName,
          });
        } else {
          // Coach added lactate on athlete's training → notify athlete
          await notifyAthlete(String(training.athleteId), {
            type: 'lactate_added',
            title: '💧 Lactate added to your training',
            body: `${actorName} added lactate values to "${trainingTitle}"`,
            resourceId: String(training._id),
            resourceType: 'fit',
            fromName: actorName,
          });
        }
      } catch (e) {
        console.error('[updateLactate] notification error:', e.message);
      }
    })();

    res.json({
      success: true,
      training
    });
  } catch (error) {
    console.error('Error updating lactate:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * Update training title and description
 */
async function updateFitTraining(req, res) {
  try {
    const trainingId = req.params.id;
    const { title, description, category, selectedLapIndices, movingTime, duration, elapsedTime, distance, calories, lactate, rpe, tss, tssDisplayMode, savedAutoLaps, startDate } = req.body;

    const target = await resolveTargetAthleteId(req);
    if (!target.ok) return res.status(target.status).json({ error: target.error });
    const ownerId = target.athleteId;

    const training = await FitTraining.findOne({
      _id: trainingId,
      athleteId: ownerId
    });

    if (!training) {
      return res.status(404).json({ error: 'Training not found' });
    }

    const oldTitle = training.titleManual || training.titleAuto || training.originalFileName;
    
    // Update title if provided
    if (title !== undefined) {
      training.titleManual = title || null;
    }

    // Update description if provided
    if (description !== undefined) {
      training.description = description || null;
    }

    // Update category if provided
    if (category !== undefined) {
      training.category = category || null;
    }

    const durationSecs = movingTime ?? duration ?? elapsedTime;
    if (durationSecs !== undefined && durationSecs !== null && durationSecs !== '') {
      const secs = Math.max(0, Math.round(Number(durationSecs)));
      if (Number.isFinite(secs)) {
        training.totalElapsedTime = secs;
        training.totalTimerTime = secs;
      }
    }
    if (distance !== undefined && distance !== null && distance !== '') {
      const metres = Math.max(0, Math.round(Number(distance)));
      if (Number.isFinite(metres)) training.totalDistance = metres;
    }
    if (calories !== undefined && calories !== null && calories !== '') {
      const kcal = Math.max(0, Math.round(Number(calories)));
      if (Number.isFinite(kcal)) training.totalCalories = kcal;
    }
    if (tss !== undefined && tss !== null && tss !== '') {
      const load = Math.max(0, Math.round(Number(tss)));
      if (Number.isFinite(load)) training.trainingStressScore = load;
    }
    if (tssDisplayMode !== undefined) {
      if (tssDisplayMode === null || tssDisplayMode === '') {
        training.tssDisplayMode = null;
      } else if (['manual', 'power', 'hr'].includes(String(tssDisplayMode))) {
        training.tssDisplayMode = String(tssDisplayMode);
      }
    }
    if (rpe !== undefined && rpe !== null && rpe !== '') {
      const rpeVal = Math.max(0, Math.round(Number(rpe)));
      if (Number.isFinite(rpeVal)) training.rpe = rpeVal;
    }
    if (lactate !== undefined && lactate !== null && lactate !== '') {
      const lac = Number(lactate);
      if (Number.isFinite(lac)) training.lactate = lac;
    }
    // Saved "Smart detect" laps: array to save, empty array / null to clear.
    if (savedAutoLaps !== undefined) {
      training.savedAutoLaps = sanitizeSavedAutoLaps(savedAutoLaps);
    }
    // User-edited start date/time.
    if (startDate !== undefined && startDate !== null && startDate !== '') {
      const d = new Date(startDate);
      if (!Number.isNaN(d.getTime())) training.timestamp = d;
    }

    await training.save();
    invalidateFitCacheForUser(ownerId);

    // Update Training records with the same title
    if (title !== undefined && title) {
      const Training = require('../models/training');
      const newTitle = title.trim();

      // Find Training records with the same title (old or new)
      const trainingRecords = await Training.find({
        athleteId: String(ownerId),
        title: { $in: [oldTitle, newTitle] }
      });
      
      // Update all matching Training records
      for (const trainingRecord of trainingRecords) {
        if (trainingRecord.title === oldTitle || trainingRecord.title === newTitle) {
          trainingRecord.title = newTitle;
          if (description !== undefined) {
            trainingRecord.description = description || null;
          }
          await trainingRecord.save();
        }
      }
    }

    try {
    let lapIndices = null;
    if (Array.isArray(selectedLapIndices)) {
      lapIndices = selectedLapIndices
        .map((value) => {
          const parsed = typeof value === 'number' ? value : parseInt(value, 10);
          return Number.isInteger(parsed) ? parsed : null;
        })
        .filter((value) => value !== null && value >= 0);

      if (lapIndices && training.laps && training.laps.length > 0) {
        const maxIndex = training.laps.length - 1;
        lapIndices = lapIndices.filter((value) => value <= maxIndex);
      }

      if (lapIndices.length === 0) {
        lapIndices = null;
      }
    }

    await TrainingAbl.syncTrainingFromSource('fit', training, ownerId, {
      selectedLapIndices: lapIndices
    });
    } catch (syncError) {
      console.error('Error syncing training after update:', syncError);
    }

    res.json({
      success: true,
      training
    });
  } catch (error) {
    console.error('Error updating training:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * Delete FIT training
 */
async function deleteFitTraining(req, res) {
  try {
    const trainingId = req.params.id;

    const target = await resolveTargetAthleteId(req);
    if (!target.ok) return res.status(target.status).json({ error: target.error });

    const training = await FitTraining.findOne({
      _id: trainingId,
      athleteId: target.athleteId
    });

    if (!training) {
      return res.status(404).json({ error: 'Training not found' });
    }

    await FitTraining.findByIdAndDelete(trainingId);

    res.json({
      success: true,
      message: 'Training deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting FIT training:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * Get all unique training titles available to the user
 */
async function getAllTitles(req, res) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const titles = await TrainingAbl.getTrainingTitles(userId);

    res.json(titles);
  } catch (error) {
    console.error('Error getting all titles:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * Create a new lap from time range selection
 */
async function createLap(req, res) {
  try {
    const trainingId = req.params.id;
    const { startTime, endTime } = req.body; // startTime and endTime in seconds from training start

    const target = await resolveTargetAthleteId(req);
    if (!target.ok) return res.status(target.status).json({ error: target.error });

    const training = await FitTraining.findOne({
      _id: trainingId,
      athleteId: target.athleteId
    });

    if (!training) {
      return res.status(404).json({ error: 'Training not found' });
    }

    if (!training.records || training.records.length === 0) {
      return res.status(400).json({ error: 'Training has no records' });
    }

    // Get training start time
    const trainingStartTime = training.records[0]?.timestamp 
      ? new Date(training.records[0].timestamp).getTime() 
      : training.timestamp 
        ? new Date(training.timestamp).getTime() 
        : Date.now();

    // Find records in the selected time range
    const selectedRecords = training.records.filter(record => {
      if (!record.timestamp) return false;
      const recordTime = new Date(record.timestamp).getTime();
      const timeFromStart = (recordTime - trainingStartTime) / 1000; // Convert to seconds
      return timeFromStart >= startTime && timeFromStart <= endTime;
    });

    if (selectedRecords.length === 0) {
      return res.status(400).json({ error: 'No records found in selected time range' });
    }

    // Calculate statistics from selected records
    const speeds = selectedRecords.map(r => r.speed).filter(v => v && v > 0);
    const heartRates = selectedRecords.map(r => r.heartRate).filter(v => v && v > 0);
    const powers = selectedRecords.map(r => r.power).filter(v => v && v > 0);
    const cadences = selectedRecords.map(r => r.cadence).filter(v => v && v > 0);
    const distances = selectedRecords.map(r => r.distance).filter(v => v && v > 0);

    const avgSpeed = speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null;
    const maxSpeed = speeds.length > 0 ? Math.max(...speeds) : null;
    const avgHeartRate = heartRates.length > 0 ? Math.round(heartRates.reduce((a, b) => a + b, 0) / heartRates.length) : null;
    const maxHeartRate = heartRates.length > 0 ? Math.max(...heartRates) : null;
    const avgPower = powers.length > 0 ? Math.round(powers.reduce((a, b) => a + b, 0) / powers.length) : null;
    const maxPower = powers.length > 0 ? Math.max(...powers) : null;
    const avgCadence = cadences.length > 0 ? Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length) : null;
    const maxCadence = cadences.length > 0 ? Math.max(...cadences) : null;

    // Calculate distance
    const firstRecord = selectedRecords[0];
    const lastRecord = selectedRecords[selectedRecords.length - 1];
    const totalDistance = lastRecord.distance && firstRecord.distance 
      ? lastRecord.distance - firstRecord.distance 
      : null;

    // Calculate elapsed time
    const totalElapsedTime = endTime - startTime;

    // Get positions
    const startPositionLat = firstRecord.positionLat || null;
    const startPositionLong = firstRecord.positionLong || null;
    const endPositionLat = lastRecord.positionLat || null;
    const endPositionLong = lastRecord.positionLong || null;

    // Create new lap
    const newLap = {
      lapNumber: (training.laps?.length || 0) + 1,
      startTime: new Date(trainingStartTime + startTime * 1000),
      totalElapsedTime: totalElapsedTime,
      totalTimerTime: totalElapsedTime,
      totalDistance: totalDistance || 0,
      avgSpeed: avgSpeed || 0,
      maxSpeed: maxSpeed || 0,
      avgHeartRate: avgHeartRate,
      maxHeartRate: maxHeartRate,
      avgPower: avgPower,
      maxPower: maxPower,
      avgCadence: avgCadence,
      maxCadence: maxCadence,
      startPositionLat: startPositionLat,
      startPositionLong: startPositionLong,
      endPositionLat: endPositionLat,
      endPositionLong: endPositionLong
    };

    // Add lap to training
    if (!training.laps) {
      training.laps = [];
    }
    training.laps.push(newLap);

    await training.save();

    res.json({
      success: true,
      lap: newLap,
      training
    });
  } catch (error) {
    console.error('Error creating lap:', error);
    res.status(500).json({ error: error.message });
  }
}

async function getTrainingsWithLactate(req, res) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const User = require('../models/UserModel');
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Determine which athleteId to use
    let targetAthleteId = userId.toString();
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && 
        athleteIdParam !== 'null' && 
        athleteIdParam !== 'undefined' && 
        String(athleteIdParam).trim() !== '' &&
        athleteIdParam !== null &&
        athleteIdParam !== undefined) {
      // Keep in sync with analyzeTrainingsByMonth: coach-like roles may view their athletes' data.
      const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(user.role) || user.admin;
      if (isCoachLike) {
        if (String(athleteIdParam) === String(userId)) {
          targetAthleteId = String(userId);
        } else {
          const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
          if (!athlete) {
            return res.status(404).json({ error: 'Athlete not found' });
          }
          // Support both coachId (singular) and coachIds (array)
          const athleteCoachIds = [
            ...(Array.isArray(athlete.coachIds) ? athlete.coachIds.map(String) : []),
            ...(athlete.coachId ? [String(athlete.coachId)] : []),
          ];
          if (!athleteCoachIds.includes(String(userId))) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetAthleteId = String(athleteIdParam);
        }
      } else {
        // Athletes (and any other role) can only ever see their own data.
        targetAthleteId = String(userId);
      }
    } else {
      targetAthleteId = String(userId);
    }

    const targetAthleteIdStr = targetAthleteId ? String(targetAthleteId) : String(userId);
    
    // Get FIT trainings with lactate
    let fitTrainings = [];
    try {
    const FitTraining = require('../models/fitTraining');
      fitTrainings = await FitTraining.find({ 
      athleteId: targetAthleteIdStr,
      'laps.lactate': { $exists: true, $ne: null }
    })
      .sort({ timestamp: -1 })
      .select('-records')
      .lean();

    // If no results, try with ObjectId format
    if (fitTrainings.length === 0 && userId && userId.toString && userId.toString() !== targetAthleteIdStr) {
      fitTrainings = await FitTraining.find({ 
        athleteId: userId.toString(),
        'laps.lactate': { $exists: true, $ne: null }
      })
        .sort({ timestamp: -1 })
        .select('-records')
        .lean();
    }

    // Filter to only include trainings that have at least one lap with lactate
    fitTrainings = fitTrainings.filter(training => 
      training.laps && training.laps.some(lap => lap.lactate != null && lap.lactate !== undefined)
    );
    } catch (fitError) {
      console.error('Error fetching FIT trainings:', fitError);
      // Continue with empty array
    }

    // Get Strava activities with lactate
    let filteredStrava = [];
    try {
    const StravaActivity = require('../models/StravaActivity');
    const stravaActivities = await StravaActivity.find({
      userId: targetAthleteIdStr,
      'laps.lactate': { $exists: true, $ne: null }
    })
      .sort({ startDate: -1 })
      .lean();

    // Filter Strava activities
      filteredStrava = stravaActivities.filter(activity => 
      activity.laps && activity.laps.some(lap => lap.lactate != null && lap.lactate !== undefined)
    );
    } catch (stravaError) {
      console.error('Error fetching Strava activities:', stravaError);
      // Continue with empty array
    }

    // Get Training model trainings with lactate
    let filteredTrainings = [];
    try {
    const Training = require('../models/training');
    const trainings = await Training.find({
      athleteId: targetAthleteIdStr,
      'results.lactate': { $exists: true, $ne: null }
    })
      .sort({ date: -1 })
      .lean();

    // Filter Training model trainings
      filteredTrainings = trainings.filter(training => 
      training.results && training.results.some(result => result.lactate != null && result.lactate !== undefined)
    );
    } catch (trainingError) {
      console.error('Error fetching Training model trainings:', trainingError);
      // Continue with empty array
    }

    // Combine all trainings
    const allTrainings = [
      ...fitTrainings.map(t => ({ ...t, type: 'fit', source: 'FIT Training' })),
      ...filteredStrava.map(t => ({ ...t, type: 'strava', source: 'Strava Activity' })),
      ...filteredTrainings.map(t => ({ ...t, type: 'training', source: 'Training' }))
    ].sort((a, b) => {
      try {
      const dateA = a.timestamp || a.startDate || a.date || new Date(0);
      const dateB = b.timestamp || b.startDate || b.date || new Date(0);
        const dateAObj = dateA instanceof Date ? dateA : new Date(dateA);
        const dateBObj = dateB instanceof Date ? dateB : new Date(dateB);
        return dateBObj - dateAObj;
      } catch (sortError) {
        console.error('Error sorting trainings:', sortError);
        return 0;
      }
    });

    res.json(allTrainings);
  } catch (error) {
    console.error('Error fetching trainings with lactate:', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
}

/**
 * Analyze FIT trainings by month with power zones and lactate prediction
 */
async function analyzeTrainingsByMonth(req, res) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const User = require('../models/UserModel');
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    console.log('User:', { userId: String(userId), role: user.role });

    // Determine which athleteId to use
    let targetAthleteId = userId.toString();
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && 
        athleteIdParam !== 'null' && 
        athleteIdParam !== 'undefined' && 
        String(athleteIdParam).trim() !== '' &&
        athleteIdParam !== null &&
        athleteIdParam !== undefined) {
      // Keep in sync with getRunMetrics: coach-like roles may view their athletes' data.
      const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(user.role) || user.admin;
      if (isCoachLike) {
        if (String(athleteIdParam) === String(userId)) {
          targetAthleteId = String(userId);
        } else {
          const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
          if (!athlete) {
            return res.status(404).json({ error: 'Athlete not found' });
          }
          // Support both coachId (singular) and coachIds (array)
          const athleteCoachIds = [
            ...(Array.isArray(athlete.coachIds) ? athlete.coachIds.map(String) : []),
            ...(athlete.coachId ? [String(athlete.coachId)] : []),
          ];
          if (!athleteCoachIds.includes(String(userId))) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetAthleteId = String(athleteIdParam);
        }
      } else {
        // Athletes (and any other role) can only ever see their own data.
        targetAthleteId = String(userId);
      }
    } else {
      targetAthleteId = String(userId);
    }

    const targetAthleteIdStr = targetAthleteId ? String(targetAthleteId) : String(userId);
    console.log('Target athlete ID:', targetAthleteIdStr);
    
    const monthKeyParam = req.query.monthKey;
    const startDateParam = req.query.startDate;
    const endDateParam   = req.query.endDate;
    const hasDateRange   = !!(startDateParam && endDateParam);
    const onlyMetadata   = !monthKeyParam && !hasDateRange; // If no month/range, return only metadata (list of months)

    console.log('Request params:', { monthKey: monthKeyParam, startDate: startDateParam, endDate: endDateParam, onlyMetadata });
    
    // Zones must come from the athlete whose trainings we analyze (not the coach's profile).
    // Skip DB load for metadata-only requests (no monthKey).
    let zoneProfile = null;
    let userPowerZones = null;
    if (!onlyMetadata) {
      zoneProfile = await User.findById(targetAthleteIdStr).select('powerZones heartRateZones').lean();
      const cyclingZones = zoneProfile?.powerZones?.cycling;
      if (cyclingZones && cyclingZones.zone1 && cyclingZones.zone1.min !== undefined) {
        userPowerZones = cyclingZones;
        console.log('Using athlete cycling power zones from profile:', {
          lt1: userPowerZones.lt1,
          lt2: userPowerZones.lt2,
          lastUpdated: userPowerZones.lastUpdated
        });
      } else {
        console.log('No cycling power zones in athlete profile (missing zone bounds), will estimate from max power');
      }
    }
    
    // Get FIT trainings with records (sekundu po sekundě data) - POUZE FIT SOUBORY
    // Pokud je specifikován měsíc, filtrujeme už v databázi pro rychlejší načítání
    let fitTrainings = [];
    try {
      const FitTraining = require('../models/fitTraining');
      
      // Pokud máme monthKey nebo date range, vytvoříme date filter pro DB dotaz
      let dateFilter = {};
      if (monthKeyParam) {
        const [year, month] = monthKeyParam.split('-').map(Number);
        const startDate = new Date(year, month - 1, 1);
        const endDate = new Date(year, month, 0, 23, 59, 59, 999);
        dateFilter = {
          timestamp: {
            $gte: startDate,
            $lte: endDate
          }
        };
        console.log(`Filtering FIT trainings for month ${monthKeyParam}: ${startDate.toISOString()} to ${endDate.toISOString()}`);
      } else if (hasDateRange) {
        dateFilter = {
          timestamp: {
            $gte: new Date(startDateParam),
            $lte: new Date(endDateParam)
          }
        };
        console.log(`Filtering FIT trainings for date range: ${startDateParam} to ${endDateParam}`);
      }
      
      const query = {
        athleteId: targetAthleteIdStr,
        sport: { $in: ['cycling', 'running', 'swimming'] }, // Include all sports
        records: { $exists: true, $ne: [] },
        ...dateFilter
      };
      
      console.log('Fetching FIT trainings for athleteId:', targetAthleteIdStr, monthKeyParam ? `(month: ${monthKeyParam})` : '(all months)');
      fitTrainings = await FitTraining.find(query)
        .select('timestamp records title titleManual sport')
        .limit(30) // Safety cap: max 30 trainings per month to avoid OOM on 512MB instances
        .lean();

      console.log(`Found ${fitTrainings.length} FIT trainings with records${monthKeyParam ? ` for month ${monthKeyParam}` : ''}`);

      // If no results, try with ObjectId format
      if (fitTrainings.length === 0 && userId && userId.toString && userId.toString() !== targetAthleteIdStr) {
        console.log('Trying with userId.toString():', userId.toString());
        const query2 = {
          athleteId: userId.toString(),
          sport: { $in: ['cycling', 'running', 'swimming'] }, // Include all sports
          records: { $exists: true, $ne: [] },
          ...dateFilter
        };
        fitTrainings = await FitTraining.find(query2)
          .select('timestamp records title titleManual')
          .limit(30) // Safety cap
          .lean();
        console.log(`Found ${fitTrainings.length} FIT trainings with userId.toString()${monthKeyParam ? ` for month ${monthKeyParam}` : ''}`);
      }
    } catch (fitError) {
      console.error('Error fetching FIT trainings:', fitError);
    }

    // Simple lactate prediction (optional - pouze pokud jsou data)
    // Pro optimalizaci: pokud máme monthKey, načteme lactate data jen z aktuálního měsíce
    const powerLactateMap = new Map();
    if (!onlyMetadata) {
      // Pro metadata nepotřebujeme lactate mapping
      fitTrainings.forEach(training => {
        if (training.records && training.records.length > 0) {
          training.records.forEach(record => {
            if (record.power && record.lactate != null && record.lactate !== undefined) {
              const power = Math.round(record.power);
              if (!powerLactateMap.has(power)) {
                powerLactateMap.set(power, []);
              }
              powerLactateMap.get(power).push(record.lactate);
            }
          });
        }
      });
    }

    const predictLactate = (power) => {
      if (powerLactateMap.size < 2) return null;
      const powerRounded = Math.round(power);
      if (powerLactateMap.has(powerRounded)) {
        const lactates = powerLactateMap.get(powerRounded);
        return lactates.reduce((a, b) => a + b, 0) / lactates.length;
      }
      const sortedPowers = Array.from(powerLactateMap.keys()).sort((a, b) => a - b);
      const lower = sortedPowers.filter(p => p < powerRounded).pop();
      const upper = sortedPowers.filter(p => p > powerRounded).shift();
      if (!lower && !upper) return null;
      if (!lower) {
        const lactates = powerLactateMap.get(upper);
        return lactates.reduce((a, b) => a + b, 0) / lactates.length;
      }
      if (!upper) {
        const lactates = powerLactateMap.get(lower);
        return lactates.reduce((a, b) => a + b, 0) / lactates.length;
      }
      const lowerLactates = powerLactateMap.get(lower);
      const upperLactates = powerLactateMap.get(upper);
      const lowerLactate = lowerLactates.reduce((a, b) => a + b, 0) / lowerLactates.length;
      const upperLactate = upperLactates.reduce((a, b) => a + b, 0) / upperLactates.length;
      const ratio = (powerRounded - lower) / (upper - lower);
      return lowerLactate + (upperLactate - lowerLactate) * ratio;
    };

    // No FTP estimation - zones must come from lactate test

    // Define heart rate zones - use from profile if available, otherwise estimate from max HR
    const getHeartRateZones = (maxHeartRate, sportType = 'cycling') => {
      // Try to get HR zones from athlete profile first
      const userHrZones = zoneProfile?.heartRateZones?.[sportType];
      if (userHrZones && userHrZones.zone1 && userHrZones.zone1.min !== undefined) {
        return {
          1: { min: userHrZones.zone1.min || 0, max: userHrZones.zone1.max || Infinity },
          2: { min: userHrZones.zone2?.min || 0, max: userHrZones.zone2?.max || Infinity },
          3: { min: userHrZones.zone3?.min || 0, max: userHrZones.zone3?.max || Infinity },
          4: { min: userHrZones.zone4?.min || 0, max: userHrZones.zone4?.max || Infinity },
          5: { min: userHrZones.zone5?.min || 0, max: userHrZones.zone5?.max || Infinity }
        };
      }
      
      // Fallback: Standard percentage-based HR zones
      // These are typical zones: 50-60%, 60-70%, 70-80%, 80-90%, 90-100% of max HR
      const safeMaxHR = Math.max(maxHeartRate, 150);
      return {
        1: { min: 0, max: safeMaxHR * 0.60 }, // 0-60% (Recovery)
        2: { min: safeMaxHR * 0.60, max: safeMaxHR * 0.70 }, // 60-70% (Aerobic)
        3: { min: safeMaxHR * 0.70, max: safeMaxHR * 0.80 }, // 70-80% (Tempo)
        4: { min: safeMaxHR * 0.80, max: safeMaxHR * 0.90 }, // 80-90% (Threshold)
        5: { min: safeMaxHR * 0.90, max: Infinity } // 90-100%+ (VO2max)
      };
    };

    // Define power zones - ONLY use zones from lactate test (profile), no FTP estimation
    const getPowerZones = (maxPower) => {
      // Use user's zones from profile (from lactate test) - REQUIRED
      if (userPowerZones && userPowerZones.zone1 && userPowerZones.zone1.min !== undefined) {
        const zones = {
          1: { min: userPowerZones.zone1.min || 0, max: userPowerZones.zone1.max || Infinity },
          2: { min: userPowerZones.zone2?.min || 0, max: userPowerZones.zone2?.max || Infinity },
          3: { min: userPowerZones.zone3?.min || 0, max: userPowerZones.zone3?.max || Infinity },
          4: { min: userPowerZones.zone4?.min || 0, max: userPowerZones.zone4?.max || Infinity },
          5: { min: userPowerZones.zone5?.min || 0, max: userPowerZones.zone5?.max || Infinity }
        };
        return zones;
      }
      
      // No zones from lactate test - use fallback (only if absolutely necessary)
      // This should rarely happen if user has completed a lactate test
      console.warn('No power zones from lactate test found in profile. Using fallback zones based on max power.');
      const safeMaxPower = Math.max(maxPower, 150);
      const fallbackFTP = safeMaxPower * 0.75;
      
      const zones = {
        1: { min: 0, max: fallbackFTP * 0.55 }, // Recovery
        2: { min: fallbackFTP * 0.55, max: fallbackFTP * 0.75 }, // Aerobic
        3: { min: fallbackFTP * 0.75, max: fallbackFTP * 0.90 }, // Tempo
        4: { min: fallbackFTP * 0.90, max: fallbackFTP * 1.05 }, // Threshold
        5: { min: fallbackFTP * 1.05, max: Infinity } // VO2max
      };
      console.warn('Using fallback zones (FTP estimated as 75% of max power):', zones);
      return zones;
    };

    // Define running pace zones - use from profile if available, otherwise use default zones
    const getRunningPaceZones = (avgPace = null) => {
      const userRunningZones = zoneProfile?.powerZones?.running;
      if (userRunningZones && userRunningZones.zone1 && userRunningZones.zone1.min !== undefined) {
        return {
          1: { min: userRunningZones.zone1.min || 0, max: userRunningZones.zone1.max || Infinity },
          2: { min: userRunningZones.zone2?.min || 0, max: userRunningZones.zone2?.max || Infinity },
          3: { min: userRunningZones.zone3?.min || 0, max: userRunningZones.zone3?.max || Infinity },
          4: { min: userRunningZones.zone4?.min || 0, max: userRunningZones.zone4?.max || Infinity },
          5: { min: userRunningZones.zone5?.min || 0, max: userRunningZones.zone5?.max || Infinity }
        };
      }
      
      // Default zones based on average pace if available, otherwise use generic zones
      // Typical running zones: Recovery (slow), Aerobic, Tempo, Threshold, VO2max
      // Default: assume 5:00/km average pace, zones are +/- percentages
      // For running: lower pace (faster) = lower seconds, so zone 5 is fastest (lowest seconds)
      // Zone 1 is slowest (highest seconds), Zone 5 is fastest (lowest seconds)
      const defaultAvgPace = avgPace || 300; // 5:00/km default
      return {
        1: { min: defaultAvgPace * 1.2, max: Infinity }, // Recovery: >20% slower than avg (slowest)
        2: { min: defaultAvgPace * 1.05, max: defaultAvgPace * 1.2 }, // Aerobic: 5-20% slower
        3: { min: defaultAvgPace * 0.95, max: defaultAvgPace * 1.05 }, // Tempo: ±5% of avg
        4: { min: defaultAvgPace * 0.85, max: defaultAvgPace * 0.95 }, // Threshold: 5-15% faster
        5: { min: 0, max: defaultAvgPace * 0.85 } // VO2max: >15% faster (fastest)
      };
    };

    // Define swimming pace zones - use from profile if available
    const getSwimmingPaceZones = () => {
      const userSwimmingZones = zoneProfile?.powerZones?.swimming;
      if (userSwimmingZones && userSwimmingZones.zone1 && userSwimmingZones.zone1.min !== undefined) {
        return {
          1: { min: userSwimmingZones.zone1.min || 0, max: userSwimmingZones.zone1.max || Infinity },
          2: { min: userSwimmingZones.zone2?.min || 0, max: userSwimmingZones.zone2?.max || Infinity },
          3: { min: userSwimmingZones.zone3?.min || 0, max: userSwimmingZones.zone3?.max || Infinity },
          4: { min: userSwimmingZones.zone4?.min || 0, max: userSwimmingZones.zone4?.max || Infinity },
          5: { min: userSwimmingZones.zone5?.min || 0, max: userSwimmingZones.zone5?.max || Infinity }
        };
      }
      return null;
    };

    // Peak bike power per month from FIT files — fallback FTP zones must stay fixed during classification (no profile).
    const monthPeakBikePowerFit = {};
    if (!onlyMetadata && fitTrainings.length) {
      for (const training of fitTrainings) {
        if (!training.timestamp || !training.records || training.records.length === 0) continue;
        const trainingDate = new Date(training.timestamp);
        const monthKey = `${trainingDate.getFullYear()}-${String(trainingDate.getMonth() + 1).padStart(2, '0')}`;
        if (monthKeyParam && monthKey !== monthKeyParam) continue;
        const trainingSport = training.sport || 'generic';
        if (trainingSport !== 'cycling') continue;
        for (const record of training.records) {
          const p = Number(record.power || 0);
          if (p > 0) {
            monthPeakBikePowerFit[monthKey] = Math.max(monthPeakBikePowerFit[monthKey] || 0, p);
          }
        }
      }
    }

    // Profile cycling zones must not use growing month.maxPower (that changes every record and shifts boundaries).
    const stableBikePowerZonesFromProfile = userPowerZones ? getPowerZones(0) : null;
    const monthPeakBikePower = { ...monthPeakBikePowerFit };
    const resolveBikePowerZonesForMonth = (monthKey) => {
      if (stableBikePowerZonesFromProfile) return stableBikePowerZonesFromProfile;
      const peak = monthPeakBikePower[monthKey] || 0;
      return getPowerZones(peak);
    };

    // Group trainings by month and analyze
    const monthlyAnalysis = {};
    let fitTrainingsProcessed = 0;
    let fitTrainingsSkipped = 0;

    // Treat very slow pace / near-zero speed as "paused" so it doesn't distort averages (FIT GPS noise while stopped).
    // Keep consistent with IntervalChart (20:00/km for running pauses).
    const RUN_PAUSE_PACE_SECONDS = 1200; // 20:00 /km
    const SWIM_PAUSE_PACE_SECONDS = 600; // 10:00 /100m (acts as "paused"/rest)

    // If onlyMetadata, we'll just collect month keys without full analysis
    if (onlyMetadata) {
      console.log('\n=== COLLECTING MONTH METADATA (no full analysis) ===');
    } else {
      console.log(`\n=== PROCESSING FIT TRAININGS FOR MONTH: ${monthKeyParam} ===`);
    }
    for (let idx = 0; idx < fitTrainings.length; idx++) {
      const training = fitTrainings[idx];
      if (!training.timestamp || !training.records || training.records.length === 0) {
        fitTrainingsSkipped++;
        continue;
      }

      const trainingDate = new Date(training.timestamp);
      const monthKey = `${trainingDate.getFullYear()}-${String(trainingDate.getMonth() + 1).padStart(2, '0')}`;
      
      // If onlyMetadata, just count trainings per month, skip full analysis
      if (onlyMetadata) {
        if (!monthlyAnalysis[monthKey]) {
          const monthName = trainingDate.toLocaleString('en-GB', { month: 'long', year: 'numeric' });
          monthlyAnalysis[monthKey] = {
            month: monthName,
            monthKey: monthKey,
            trainings: 0
          };
        }
        monthlyAnalysis[monthKey].trainings++;
        fitTrainingsProcessed++;
        continue;
      }
      
      // If specific month requested, skip other months (shouldn't happen if we filtered in DB, but keep as safety)
      if (monthKeyParam && monthKey !== monthKeyParam) {
        fitTrainingsSkipped++;
        continue;
      }
      
      fitTrainingsProcessed++;
      const monthName = trainingDate.toLocaleString('en-GB', { month: 'long', year: 'numeric' });

      if (!monthlyAnalysis[monthKey]) {
        monthlyAnalysis[monthKey] = {
          month: monthName,
          monthKey: monthKey,
          trainings: 0,
          totalTime: 0,
          zones: {
            1: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            2: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            3: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            4: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            5: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 }
          },
          hrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          // Separate HR zones for bike and run
          bikeHrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          runningHrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          runningZoneTimes: {
            1: { time: 0, avgPace: 0, paceCount: 0 },
            2: { time: 0, avgPace: 0, paceCount: 0 },
            3: { time: 0, avgPace: 0, paceCount: 0 },
            4: { time: 0, avgPace: 0, paceCount: 0 },
            5: { time: 0, avgPace: 0, paceCount: 0 }
          },
          swimmingZoneTimes: {
            1: { time: 0, avgPace: 0, paceCount: 0 },
            2: { time: 0, avgPace: 0, paceCount: 0 },
            3: { time: 0, avgPace: 0, paceCount: 0 },
            4: { time: 0, avgPace: 0, paceCount: 0 },
            5: { time: 0, avgPace: 0, paceCount: 0 }
          },
          maxPower: 0,
          avgPower: 0,
          totalPowerSum: 0,
          powerCount: 0,
          // Bike statistics (excluding running/swimming)
          bikeTotalPowerSum: 0,
          bikePowerCount: 0,
          bikeAvgPower: 0,
          bikeMaxPower: 0,
          bikeTime: 0,
          maxHeartRate: 0,
          avgHeartRate: 0,
          totalHeartRateSum: 0,
          heartRateCount: 0,
          totalTSS: 0,
          bikeTSS: 0,
          runningTSS: 0,
          swimmingTSS: 0,
          // Bike statistics
          bikeTrainings: 0,
          bikeTime: 0,
          // Running statistics
          runningTrainings: 0,
          runningTime: 0,
          runningDistance: 0,
          runningTotalPaceSum: 0,
          runningPaceCount: 0,
          runningMaxPace: Infinity, // Lower is faster
          runningAvgPace: 0,
          runningMaxHeartRate: 0,
          runningAvgHeartRate: 0,
          runningTotalHeartRateSum: 0,
          runningHeartRateCount: 0,
          // Swimming statistics
          swimmingTrainings: 0,
          swimmingTime: 0,
          swimmingDistance: 0,
          trainingList: [] // List of trainings in this month
        };
      }

      // Count total trainings (for metadata)
      monthlyAnalysis[monthKey].trainings++;

      // Analyze records/laps first to get accurate maxPower and heart rate
      let maxPowerInTraining = 0;
      let avgPowerInTraining = 0;
      let totalPowerSum = 0;
      let powerCount = 0;
      let maxHeartRateInTraining = 0;
      let avgHeartRateInTraining = 0;
      let totalHeartRateSum = 0;
      let heartRateCount = 0;

      // Get training sport type
      const trainingSport = training.sport || 'generic';
      const fitSportKey = resolveFitSportKey(trainingSport);
      const isRunning = trainingSport === 'running';
      const isSwimming = trainingSport === 'swimming';
      const isCycling = trainingSport === 'cycling';
      
      // Track running/swimming statistics
      let runningTimeInTraining = 0;
      let runningDistanceInTraining = 0;
      let runningTotalPaceSum = 0;
      let runningPaceCount = 0;
      let runningMaxPaceInTraining = Infinity;
      let runningMaxHeartRateInTraining = 0;
      let runningTotalHeartRateSum = 0;
      let runningHeartRateCount = 0;

      // Analyze records if available
      if (training.records && training.records.length > 0) {
        let previousTimestamp = null;
        let recordsWithPower = 0;
        let previousDistance = null;
        
        training.records.forEach((record, index) => {
        // Determine "moving" status for this record (avoid counting pauses / coasting)
        const recordPower = Number(record.power || 0);
        const recordSpeed = Number(record.speed || 0); // m/s
        const runPaceSeconds = (isRunning && recordSpeed > 0) ? (1000 / recordSpeed) : null;
        const swimPaceSeconds = (isSwimming && recordSpeed > 0) ? (100 / recordSpeed) : null;
        const isMovingRecord = isCycling
          ? (recordPower > 0) // count only when pedaling (power > 0)
          : isRunning
            ? (runPaceSeconds != null && runPaceSeconds > 0 && runPaceSeconds <= RUN_PAUSE_PACE_SECONDS)
            : isSwimming
              ? (swimPaceSeconds != null && swimPaceSeconds > 0 && swimPaceSeconds <= SWIM_PAUSE_PACE_SECONDS)
              : true;

        // Collect heart rate data (only when moving to avoid stopped/rest periods lowering averages)
        if (isMovingRecord && record.heartRate && record.heartRate > 0) {
          const hr = record.heartRate;
          maxHeartRateInTraining = Math.max(maxHeartRateInTraining, hr);
          totalHeartRateSum += hr;
          heartRateCount++;
          
          // Track heart rate in monthly analysis
          monthlyAnalysis[monthKey].maxHeartRate = Math.max(monthlyAnalysis[monthKey].maxHeartRate, hr);
          monthlyAnalysis[monthKey].totalHeartRateSum += hr;
          monthlyAnalysis[monthKey].heartRateCount++;
          
          // Track running heart rate separately
          if (isRunning) {
            runningMaxHeartRateInTraining = Math.max(runningMaxHeartRateInTraining, hr);
            runningTotalHeartRateSum += hr;
            runningHeartRateCount++;
            monthlyAnalysis[monthKey].runningMaxHeartRate = Math.max(monthlyAnalysis[monthKey].runningMaxHeartRate || 0, hr);
            monthlyAnalysis[monthKey].runningTotalHeartRateSum += hr;
            monthlyAnalysis[monthKey].runningHeartRateCount++;
          }
          
          // Determine HR zone (use same time increment as power if available)
          let hrTimeIncrement = 1;
          if (record.timestamp && previousTimestamp) {
            const timeDiff = (new Date(record.timestamp) - new Date(previousTimestamp)) / 1000;
            if (timeDiff > 0 && timeDiff < 10) {
              hrTimeIncrement = timeDiff;
            }
          }
          
          // Determine HR zone based on sport type
          const maxHR = isRunning 
            ? (monthlyAnalysis[monthKey].runningMaxHeartRate || monthlyAnalysis[monthKey].maxHeartRate)
            : monthlyAnalysis[monthKey].maxHeartRate;
          const sportType = hrZoneProfileSport(fitSportKey);
          const hrZones = getHeartRateZones(maxHR, sportType);
          let hrZone = 1;
          if (hr >= hrZones[5].min) hrZone = 5;
          else if (hr >= hrZones[4].min) hrZone = 4;
          else if (hr >= hrZones[3].min) hrZone = 3;
          else if (hr >= hrZones[2].min) hrZone = 2;
          
          // Add time to HR zone (both general and sport-specific)
          monthlyAnalysis[monthKey].hrZones[hrZone].time += hrTimeIncrement;
          monthlyAnalysis[monthKey].hrZones[hrZone].avgHeartRate += hr * hrTimeIncrement;
          monthlyAnalysis[monthKey].hrZones[hrZone].heartRateCount += hrTimeIncrement;
          
          addSportHrZone(monthlyAnalysis[monthKey], fitSportKey, hrZone, hrTimeIncrement, hr);
          
          // Add to sport-specific HR zones
          if (isRunning) {
            monthlyAnalysis[monthKey].runningHrZones[hrZone].time += hrTimeIncrement;
            monthlyAnalysis[monthKey].runningHrZones[hrZone].avgHeartRate += hr * hrTimeIncrement;
            monthlyAnalysis[monthKey].runningHrZones[hrZone].heartRateCount += hrTimeIncrement;
          } else if (isCycling) {
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].time += hrTimeIncrement;
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].avgHeartRate += hr * hrTimeIncrement;
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].heartRateCount += hrTimeIncrement;
          }
        }
        
        // Calculate time increment (1 second default, or actual difference)
        let timeIncrement = 1;
        if (record.timestamp && previousTimestamp) {
          const timeDiff = (new Date(record.timestamp) - new Date(previousTimestamp)) / 1000;
          if (timeDiff > 0 && timeDiff < 10) {
            timeIncrement = timeDiff;
          }
        }
        if (record.timestamp) {
          previousTimestamp = record.timestamp;
        }

        // Process power zones for cycling
        if (isCycling && record.power && record.power > 0) {
          recordsWithPower++;
          const power = record.power;
          maxPowerInTraining = Math.max(maxPowerInTraining, power);
          totalPowerSum += power;
          powerCount++;
          monthlyAnalysis[monthKey].totalPowerSum += power;
          monthlyAnalysis[monthKey].powerCount++;
          
          // Track bike-specific statistics (excluding running/swimming)
          monthlyAnalysis[monthKey].bikeTotalPowerSum += power * timeIncrement;
          monthlyAnalysis[monthKey].bikePowerCount += timeIncrement;
          monthlyAnalysis[monthKey].bikeMaxPower = Math.max(monthlyAnalysis[monthKey].bikeMaxPower || 0, power);
          monthlyAnalysis[monthKey].bikeTime += timeIncrement;

          monthlyAnalysis[monthKey].maxPower = Math.max(monthlyAnalysis[monthKey].maxPower, power);
          monthlyAnalysis[monthKey].totalTime += timeIncrement;

          // Fixed zone bounds for this month (profile or pre-scanned peak — not growing maxPower)
          const zones = resolveBikePowerZonesForMonth(monthKey);
          
          let zone = 1;
          if (power >= zones[5].min) zone = 5;
          else if (power >= zones[4].min) zone = 4;
          else if (power >= zones[3].min) zone = 3;
          else if (power >= zones[2].min) zone = 2;
          
          // Add time to zone
          monthlyAnalysis[monthKey].zones[zone].time += timeIncrement;
          monthlyAnalysis[monthKey].zones[zone].avgPower += power * timeIncrement;
          monthlyAnalysis[monthKey].zones[zone].powerCount += timeIncrement;

          // Predict lactate
          const predictedLactate = predictLactate(power);
          if (predictedLactate !== null) {
            monthlyAnalysis[monthKey].zones[zone].predictedLactate += predictedLactate * timeIncrement;
          }
        }
        // Process running pace zones
        else if (isRunning && record.speed && record.speed > 0) {
          // Calculate pace in seconds per km (pace = 1000 / speed in m/s)
          const paceSeconds = 1000 / record.speed;
          // Ignore pauses / GPS drift when stopped (extremely slow pace)
          if (paceSeconds > RUN_PAUSE_PACE_SECONDS) {
            return;
          }
          
          monthlyAnalysis[monthKey].totalTime += timeIncrement;
          runningTimeInTraining += timeIncrement;
          
          // Track running statistics (weighted by time)
          runningTotalPaceSum += paceSeconds * timeIncrement;
          runningPaceCount += timeIncrement;
          if (paceSeconds < runningMaxPaceInTraining) {
            runningMaxPaceInTraining = paceSeconds;
          }
          if (record.distance) {
            // record.distance in FIT is cumulative from start; use delta to avoid exploding totals
            if (previousDistance != null) {
              const delta = record.distance - previousDistance;
              if (delta > 0 && delta < 50) { // sanity: < 50m per record tick
                runningDistanceInTraining += delta;
              }
            }
            previousDistance = record.distance;
          }

          // Always calculate zones, even if not from profile (use default zones)
          // Use current average pace for default zones if no profile zones
          const currentAvgPace = monthlyAnalysis[monthKey].runningPaceCount > 0 
            ? monthlyAnalysis[monthKey].runningTotalPaceSum / monthlyAnalysis[monthKey].runningPaceCount 
            : paceSeconds;
          const runningZones = getRunningPaceZones(currentAvgPace);
          
          // Always calculate zones (will use default if no profile zones)
          if (runningZones) {
            let zone = 1; // Default to slowest zone
            // For running, lower pace (faster) = lower seconds
            // Zone 5 is fastest (lowest seconds), Zone 1 is slowest (highest seconds)
            // Check from fastest to slowest using min/max boundaries
            // Zone 5: pace >= min and <= max (fastest)
            if (paceSeconds >= runningZones[5].min && paceSeconds <= runningZones[5].max) {
              zone = 5; // Fastest
            } 
            // Zone 4: pace >= min and <= max
            else if (paceSeconds >= runningZones[4].min && paceSeconds <= runningZones[4].max) {
              zone = 4;
            } 
            // Zone 3: pace >= min and <= max
            else if (paceSeconds >= runningZones[3].min && paceSeconds <= runningZones[3].max) {
              zone = 3;
            } 
            // Zone 2: pace >= min and <= max
            else if (paceSeconds >= runningZones[2].min && paceSeconds <= runningZones[2].max) {
              zone = 2;
            }
            // Zone 1 is default (slowest - pace >= min or pace > max)
            
            // Add time to running zone
            monthlyAnalysis[monthKey].runningZoneTimes[zone].time += timeIncrement;
            monthlyAnalysis[monthKey].runningZoneTimes[zone].avgPace += paceSeconds * timeIncrement;
            monthlyAnalysis[monthKey].runningZoneTimes[zone].paceCount += timeIncrement;
          }
        }
        // Process swimming pace zones
        else if (isSwimming && record.speed && record.speed > 0) {
          // Calculate pace in seconds per 100m (pace = 100 / speed in m/s)
          const paceSeconds = 100 / record.speed;
          // Ignore rests / extremely slow speeds in pool/open water
          if (paceSeconds > SWIM_PAUSE_PACE_SECONDS) {
            return;
          }
          
          monthlyAnalysis[monthKey].totalTime += timeIncrement;

          // Get swimming pace zones from profile (if available in future)
          const swimmingZones = getSwimmingPaceZones();
          if (swimmingZones) {
            let zone = 1;
            // For swimming, lower pace (faster) = lower seconds
            if (paceSeconds <= swimmingZones[5].max) zone = 5;
            else if (paceSeconds <= swimmingZones[4].max) zone = 4;
            else if (paceSeconds <= swimmingZones[3].max) zone = 3;
            else if (paceSeconds <= swimmingZones[2].max) zone = 2;
            
            // Add time to swimming zone
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].time += timeIncrement;
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].avgPace += paceSeconds * timeIncrement;
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].paceCount += timeIncrement;
          }
        }
        else if (record.timestamp && previousTimestamp) {
          // Even without power/speed, track time
          // Do not count paused/rest time towards totals used for averages
          // (keeps pace/power/HR stats consistent with "moving only")
          // We still keep a training count; totals here are intended for "active" time.
          // monthlyAnalysis[monthKey].totalTime += timeIncrement;
        }
        });
      }

      // Only use laps for heart rate data if records don't have it, but don't use laps for zone time calculation
      // Zone time is calculated from records only (whole FIT file)
      if (training.laps && training.laps.length > 0 && heartRateCount === 0) {
        // Only use laps for heart rate if we don't have it from records
        training.laps.forEach(lap => {
          const lapHeartRate = lap.avgHeartRate || lap.maxHeartRate || 0;
          const lapMaxHeartRate = lap.maxHeartRate || lapHeartRate;
          const elapsedTime = lap.totalElapsedTime || lap.totalTimerTime || 0;

          if (lapHeartRate > 0 && elapsedTime > 0) {
            maxHeartRateInTraining = Math.max(maxHeartRateInTraining, lapMaxHeartRate || lapHeartRate);
            totalHeartRateSum += lapHeartRate * elapsedTime;
            heartRateCount += elapsedTime;
          }
        });
      }

      // Calculate averages
      avgPowerInTraining = powerCount > 0 ? totalPowerSum / powerCount : (training.avgPower || 0);
      avgHeartRateInTraining = heartRateCount > 0 ? totalHeartRateSum / heartRateCount : (training.avgHeartRate || 0);
      
      // Use calculated maxPower or fallback to training.maxPower
      maxPowerInTraining = maxPowerInTraining || training.maxPower || 0;
      maxHeartRateInTraining = maxHeartRateInTraining || training.maxHeartRate || 0;
      
      // Count trainings by sport type
      if (isRunning) {
        monthlyAnalysis[monthKey].runningTrainings++;
        // Always add running time (calculated from records/zone times)
        monthlyAnalysis[monthKey].runningTime += runningTimeInTraining;
        if (runningTimeInTraining > 0) {
          monthlyAnalysis[monthKey].runningDistance += runningDistanceInTraining || training.totalDistance || 0;
          monthlyAnalysis[monthKey].runningTotalPaceSum += runningTotalPaceSum;
          monthlyAnalysis[monthKey].runningPaceCount += runningPaceCount;
          if (runningMaxPaceInTraining < monthlyAnalysis[monthKey].runningMaxPace) {
            monthlyAnalysis[monthKey].runningMaxPace = runningMaxPaceInTraining;
          }
        }
        monthlyAnalysis[monthKey].runningMaxHeartRate = Math.max(monthlyAnalysis[monthKey].runningMaxHeartRate || 0, runningMaxHeartRateInTraining);
        // Also add total time if we have it from training and no records processed
        if (runningTimeInTraining === 0 && training.totalElapsedTime) {
          monthlyAnalysis[monthKey].runningTime += training.totalElapsedTime || training.totalTimerTime || 0;
        }
      } else if (isSwimming) {
        monthlyAnalysis[monthKey].swimmingTrainings++;
        // Swimming time is already added in the swimming pace processing section
      } else if (isCycling || !isRunning && !isSwimming) {
        // Count as bike if it's cycling or if it's not running/swimming (default to bike)
        monthlyAnalysis[monthKey].bikeTrainings++;
      }

      // Store training info for this month (after analysis to get accurate values)
      if (!monthlyAnalysis[monthKey].trainingList) {
        monthlyAnalysis[monthKey].trainingList = [];
      }
      const trainingInfo = {
        id: training._id?.toString() || training.id?.toString(),
        type: 'fit',
        timestamp: training.timestamp,
        date: trainingDate.toISOString(),
        title: training.title || `Training ${trainingDate.toLocaleDateString('en-GB')}`,
        avgPower: Math.round(avgPowerInTraining),
        maxPower: Math.round(maxPowerInTraining),
        avgHeartRate: Math.round(avgHeartRateInTraining) || 0,
        maxHeartRate: Math.round(maxHeartRateInTraining) || 0,
        totalTime: training.totalElapsedTime || training.totalTimerTime || 0,
        totalDistance: training.totalDistance || 0,
        cadence: training.avgCadence || 0,
        speed: training.avgSpeed || 0
      };
      monthlyAnalysis[monthKey].trainingList.push(trainingInfo);
      const fitActivityTime = training.totalElapsedTime || training.totalTimerTime || runningTimeInTraining || 0;
      addSportActivity(monthlyAnalysis[monthKey], fitSportKey, fitActivityTime);
    }

    // Get Strava activities from database (same as in calendar)
    let stravaActivities = [];
    try {
      const StravaActivity = require('../models/StravaActivity');
      const mongoose = require('mongoose');
      let userIdObj = null;
      try {
        userIdObj = new mongoose.Types.ObjectId(targetAthleteIdStr);
        console.log('Strava: Using ObjectId format:', userIdObj);
      } catch (e) {
        console.log('Strava: Using string format:', targetAthleteIdStr);
      }
      
      // Build date filter — for monthKey or date-range requests, limit to that window.
      // Without this, we'd fetch ALL activities from all time, processing potentially
      // hundreds of streams and timing out for week-range queries.
      let stravaDateFilter = {};
      if (monthKeyParam) {
        const [y, m] = monthKeyParam.split('-').map(Number);
        stravaDateFilter = { startDate: { $gte: new Date(y, m - 1, 1), $lte: new Date(y, m, 0, 23, 59, 59, 999) } };
      } else if (hasDateRange) {
        stravaDateFilter = { startDate: { $gte: new Date(startDateParam), $lte: new Date(endDateParam) } };
      }

      const query = userIdObj
        ? { userId: userIdObj, sport: { $in: ['Ride', 'VirtualRide', 'EBikeRide', 'Run', 'VirtualRun', 'Walk', 'Hike', 'Swim'] }, ...stravaDateFilter }
        : { userId: targetAthleteIdStr, sport: { $in: ['Ride', 'VirtualRide', 'EBikeRide', 'Run', 'VirtualRun', 'Walk', 'Hike', 'Swim'] }, ...stravaDateFilter };

      stravaActivities = await StravaActivity.find(query)
        .select('startDate stravaId averagePower averageHeartRate averageSpeed average_speed movingTime elapsedTime distance sport name raw')
        .lean();


      // If no results, try alternate userId format for the athlete (not the requester)
      if (stravaActivities.length === 0 && userIdObj) {
        try {
          stravaActivities = await StravaActivity.find({
            userId: targetAthleteIdStr,
            sport: { $in: ['Ride', 'VirtualRide', 'EBikeRide', 'Run', 'VirtualRun', 'Walk', 'Hike', 'Swim'] },
            ...stravaDateFilter,
          })
          .select('startDate stravaId averagePower averageHeartRate averageSpeed average_speed movingTime elapsedTime distance sport name raw')
          .lean();
          console.log(`Found ${stravaActivities.length} Strava activities with string userId`);
        } catch (e) {
          console.log('Strava: Error with string userId format:', e.message);
        }
      } else if (stravaActivities.length === 0 && !userIdObj) {
        try {
          const athleteObjId = new mongoose.Types.ObjectId(targetAthleteIdStr);
          stravaActivities = await StravaActivity.find({
            userId: athleteObjId,
            sport: { $in: ['Ride', 'VirtualRide', 'EBikeRide', 'Run', 'VirtualRun', 'Walk', 'Hike', 'Swim'] },
            ...stravaDateFilter,
          })
          .select('startDate stravaId averagePower averageHeartRate averageSpeed average_speed movingTime elapsedTime distance sport name raw')
          .lean();
          console.log(`Found ${stravaActivities.length} Strava activities with ObjectId userId`);
        } catch (e) {
          console.log('Strava: Error with ObjectId format:', e.message);
        }
      }
    } catch (stravaError) {
      console.error('Error fetching Strava activities:', stravaError);
    }

    // Process Strava activities (same logic as FIT files - second by second from streams)
    let stravaProcessed = 0;
    let stravaSkipped = 0;
    
    for (let idx = 0; idx < stravaActivities.length; idx++) {
      const activity = stravaActivities[idx];
      if (!activity.startDate) {
        stravaSkipped++;
        continue;
      }
      
      const activityDate = new Date(activity.startDate);
      const monthKey = `${activityDate.getFullYear()}-${String(activityDate.getMonth() + 1).padStart(2, '0')}`;
      
      // If onlyMetadata, just count activities per month
      if (onlyMetadata) {
        if (!monthlyAnalysis[monthKey]) {
          const monthName = activityDate.toLocaleString('en-GB', { month: 'long', year: 'numeric' });
          monthlyAnalysis[monthKey] = {
            month: monthName,
            monthKey: monthKey,
            trainings: 0
          };
        }
        monthlyAnalysis[monthKey].trainings++;
        stravaProcessed++;
        continue;
      }
      
      // If specific month requested, skip other months (shouldn't happen if we filtered in DB, but keep as safety)
      if (monthKeyParam && monthKey !== monthKeyParam) {
        stravaSkipped++;
        continue;
      }
      
      // Load streams — prefer the persisted MongoDB cache. Strava activities
      // are immutable, so once we've fetched the streams for an activity we
      // never need to call Strava for it again. This is essential for the
      // monthly-analysis loop, which can otherwise burn dozens of Strava
      // requests on a single page render and 429-lock the whole app.
      let streams = null;
      try {
        const axios = require('axios');
        const integrationsRoutes = require('../routes/integrationsRoutes');
        const getValidStravaToken = integrationsRoutes.getValidStravaToken;
        const User = require('../models/UserModel');
        const StravaStream = require('../models/StravaStream');
        const athleteUser = await User.findById(targetAthleteIdStr);

        if (!athleteUser || !getValidStravaToken || !activity.stravaId) {
          stravaSkipped++;
          continue;
        }

        const cached = await StravaStream.findOne({
          userId: athleteUser._id,
          stravaId: activity.stravaId,
        }).lean();
        if (cached?.streams && Object.keys(cached.streams).length > 0) {
          streams = cached.streams;
        } else {
          const token = await getValidStravaToken(athleteUser);
          if (!token) {
            stravaSkipped++;
            continue;
          }

          // Get sport type from activity
          const activitySport = activity.sport || activity.sport_type || 'Ride';
          const stravaSportKey = resolveAnalysisSportKey(activitySport);
          const isStravaRunning = stravaSportKey === 'run';
          const isStravaSwimming = stravaSportKey === 'swim';
          const isStravaCycling = stravaSportKey === 'bike';

          // Request appropriate streams based on sport
          const streamKeys = isStravaCycling
            ? 'time,watts,heartrate'
            : 'time,velocity_smooth,heartrate';

          const stravaBudget = require('../utils/stravaBudget');
          await stravaBudget.take();
          const streamsResp = await axios.get(`https://www.strava.com/api/v3/activities/${activity.stravaId}/streams`, {
            headers: { Authorization: `Bearer ${token}` },
            params: { keys: streamKeys, key_by_type: true },
            timeout: 5000 // Zkrácený timeout na 5 sekund
          });
          streams = streamsResp.data;
          if (streams && Object.keys(streams).length > 0) {
            StravaStream.updateOne(
              { userId: athleteUser._id, stravaId: activity.stravaId },
              { $set: { streams, fetchedAt: new Date() } },
              { upsert: true }
            ).catch(() => {});
          }
        }
      } catch (streamError) {
        // If streams fail, use database data as fallback
        streams = null;
      }
      
      // Get sport type from activity (need to check before using streams)
      const activitySport = activity.sport || activity.sport_type || 'Ride';
      const stravaSportKey = resolveAnalysisSportKey(activitySport);
      const isStravaRunning = stravaSportKey === 'run';
      const isStravaSwimming = stravaSportKey === 'swim';
      const isStravaCycling = stravaSportKey === 'bike';
      
      // Check if we have required streams based on sport type
      // Cached streams come back packed → unpacked as plain arrays; a fresh
      // Strava response is { data: [...] }. Checking only `.data` sent every
      // cached activity down the summary-only path, which never fills the
      // time-in-zone buckets — Lactate Statistics showed 0% in every zone.
      const hasPowerStream = channel(streams, 'watts').length > 0;
      const hasSpeedStream = channel(streams, 'velocity_smooth').length > 0;
      
      // If no streams, use database data (averagePower, averageHeartRate, movingTime)
      const useDatabaseData = !streams || (!hasPowerStream && !hasSpeedStream);
      
      if (!useDatabaseData) {
        if ((isStravaRunning || isStravaSwimming) && !hasSpeedStream) {
          stravaSkipped++;
          continue;
        }
        if (!isStravaRunning && !isStravaSwimming && !hasPowerStream) {
          stravaSkipped++;
          continue;
        }
      }
      
      const monthName = activityDate.toLocaleString('en-GB', { month: 'long', year: 'numeric' });

      if (!monthlyAnalysis[monthKey]) {
        monthlyAnalysis[monthKey] = {
          month: monthName,
          monthKey: monthKey,
          trainings: 0,
          totalTime: 0,
          zones: {
            1: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            2: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            3: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            4: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 },
            5: { time: 0, avgPower: 0, predictedLactate: 0, powerCount: 0 }
          },
          hrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          // Separate HR zones for bike and run
          bikeHrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          runningHrZones: {
            1: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            2: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            3: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            4: { time: 0, avgHeartRate: 0, heartRateCount: 0 },
            5: { time: 0, avgHeartRate: 0, heartRateCount: 0 }
          },
          runningZoneTimes: {
            1: { time: 0, avgPace: 0, paceCount: 0 },
            2: { time: 0, avgPace: 0, paceCount: 0 },
            3: { time: 0, avgPace: 0, paceCount: 0 },
            4: { time: 0, avgPace: 0, paceCount: 0 },
            5: { time: 0, avgPace: 0, paceCount: 0 }
          },
          swimmingZoneTimes: {
            1: { time: 0, avgPace: 0, paceCount: 0 },
            2: { time: 0, avgPace: 0, paceCount: 0 },
            3: { time: 0, avgPace: 0, paceCount: 0 },
            4: { time: 0, avgPace: 0, paceCount: 0 },
            5: { time: 0, avgPace: 0, paceCount: 0 }
          },
          maxPower: 0,
          avgPower: 0,
          totalPowerSum: 0,
          powerCount: 0,
          // Bike statistics (excluding running/swimming)
          bikeTotalPowerSum: 0,
          bikePowerCount: 0,
          bikeAvgPower: 0,
          bikeMaxPower: 0,
          bikeTime: 0,
          maxHeartRate: 0,
          avgHeartRate: 0,
          totalHeartRateSum: 0,
          heartRateCount: 0,
          totalTSS: 0,
          bikeTSS: 0,
          runningTSS: 0,
          swimmingTSS: 0,
          // Bike statistics (excluding running/swimming)
          bikeTrainings: 0,
          bikeTime: 0,
          bikeTotalPowerSum: 0,
          bikePowerCount: 0,
          bikeAvgPower: 0,
          bikeMaxPower: 0,
          // Running statistics
          runningTrainings: 0,
          runningTime: 0,
          runningDistance: 0,
          runningTotalPaceSum: 0,
          runningPaceCount: 0,
          runningMaxPace: Infinity, // Lower is faster
          runningAvgPace: 0,
          runningMaxHeartRate: 0,
          runningAvgHeartRate: 0,
          runningTotalHeartRateSum: 0,
          runningHeartRateCount: 0,
          // Swimming statistics
          swimmingTrainings: 0,
          swimmingTime: 0,
          swimmingDistance: 0,
          trainingList: []
        };
      }

      monthlyAnalysis[monthKey].trainings++;

      // Use database data if streams are not available
      if (useDatabaseData) {
        // Use data from database (averagePower, averageHeartRate, movingTime/elapsedTime)
        const stravaTotalTime = activity.movingTime || activity.elapsedTime || 0;
        const stravaAvgPower = activity.averagePower || 0;
        const stravaAvgHeartRate = activity.averageHeartRate || 0;
        
        // Try to get max power from raw data (max_watts or similar)
        let stravaMaxPower = stravaAvgPower;
        if (activity.raw) {
          // Check various possible locations for max power
          stravaMaxPower = activity.raw.max_watts || 
                          activity.raw.maxWatts || 
                          activity.raw.weighted_average_watts || 
                          (stravaAvgPower * 1.3); // Approximate max as 1.3x average if not available
        } else {
          // Approximate max power as 1.3x average if no raw data
          stravaMaxPower = stravaAvgPower > 0 ? stravaAvgPower * 1.3 : 0;
        }
        
        // Try to get max heart rate from raw data
        let stravaMaxHeartRate = stravaAvgHeartRate;
        if (activity.raw) {
          stravaMaxHeartRate = activity.raw.max_heartrate || 
                              activity.raw.maxHeartRate || 
                              (stravaAvgHeartRate * 1.15); // Approximate max as 1.15x average
        } else {
          stravaMaxHeartRate = stravaAvgHeartRate > 0 ? stravaAvgHeartRate * 1.15 : 0;
        }
        
        // Update statistics for Strava activities by sport type
        if (isStravaRunning) {
          // Ensure runningTrainings is initialized
          if (monthlyAnalysis[monthKey].runningTrainings === undefined) {
            monthlyAnalysis[monthKey].runningTrainings = 0;
          }
          monthlyAnalysis[monthKey].runningTrainings++;
          monthlyAnalysis[monthKey].runningTime += stravaTotalTime;
          // Finalisation derives bikeTime as totalTime − runningTime −
          // swimmingTime, so a run that is not in totalTime is subtracted from
          // the rides instead (summary-only path; the stream path adds it per record).
          monthlyAnalysis[monthKey].totalTime += stravaTotalTime;
          if (activity.distance) {
            monthlyAnalysis[monthKey].runningDistance += activity.distance;
          }
          
          // Calculate average pace from database (averageSpeed in m/s or from distance/time)
          let stravaAvgSpeed = activity.averageSpeed || activity.average_speed || 0;
          if (!stravaAvgSpeed && activity.distance && stravaTotalTime > 0) {
            // Calculate from distance and time: speed = distance / time (m/s)
            stravaAvgSpeed = activity.distance / stravaTotalTime;
          }
          
          if (stravaAvgSpeed > 0) {
            // Convert speed (m/s) to pace (seconds per km)
            const paceSeconds = 1000 / stravaAvgSpeed;
            monthlyAnalysis[monthKey].runningTotalPaceSum += paceSeconds * stravaTotalTime;
            monthlyAnalysis[monthKey].runningPaceCount += stravaTotalTime;
            // Update max pace (lower is faster, so we want the minimum pace value)
            if (paceSeconds < monthlyAnalysis[monthKey].runningMaxPace) {
              monthlyAnalysis[monthKey].runningMaxPace = paceSeconds;
            }
          }
          
          if (stravaMaxHeartRate > 0) {
            monthlyAnalysis[monthKey].runningMaxHeartRate = Math.max(monthlyAnalysis[monthKey].runningMaxHeartRate || 0, stravaMaxHeartRate);
            monthlyAnalysis[monthKey].runningTotalHeartRateSum += stravaAvgHeartRate * stravaTotalTime;
            monthlyAnalysis[monthKey].runningHeartRateCount += stravaTotalTime;
          }
        } else if (isStravaSwimming) {
          monthlyAnalysis[monthKey].swimmingTrainings++;
          monthlyAnalysis[monthKey].swimmingTime += stravaTotalTime;
          monthlyAnalysis[monthKey].totalTime += stravaTotalTime; // see the run branch above
          if (activity.distance) {
            monthlyAnalysis[monthKey].swimmingDistance += activity.distance;
          }
        } else if (isStravaCycling) {
          monthlyAnalysis[monthKey].bikeTrainings++;
          monthlyAnalysis[monthKey].bikeTime += stravaTotalTime;
          monthlyAnalysis[monthKey].totalTime += stravaTotalTime;
          
          // Use averagePower from database for bike statistics
          if (stravaAvgPower > 0) {
            monthlyAnalysis[monthKey].bikeTotalPowerSum += stravaAvgPower * stravaTotalTime;
            monthlyAnalysis[monthKey].bikePowerCount += stravaTotalTime;
            monthlyAnalysis[monthKey].bikeMaxPower = Math.max(monthlyAnalysis[monthKey].bikeMaxPower || 0, stravaMaxPower);
            monthlyAnalysis[monthKey].maxPower = Math.max(monthlyAnalysis[monthKey].maxPower || 0, stravaMaxPower);
            monthlyAnalysis[monthKey].totalPowerSum += stravaAvgPower * stravaTotalTime;
            monthlyAnalysis[monthKey].powerCount += stravaTotalTime;
          }
          
          // Use averageHeartRate from database
          if (stravaAvgHeartRate > 0) {
            monthlyAnalysis[monthKey].maxHeartRate = Math.max(monthlyAnalysis[monthKey].maxHeartRate || 0, stravaMaxHeartRate);
            monthlyAnalysis[monthKey].totalHeartRateSum += stravaAvgHeartRate * stravaTotalTime;
            monthlyAnalysis[monthKey].heartRateCount += stravaTotalTime;
          }
        } else {
          monthlyAnalysis[monthKey].totalTime += stravaTotalTime;
          if (stravaAvgHeartRate > 0) {
            monthlyAnalysis[monthKey].maxHeartRate = Math.max(monthlyAnalysis[monthKey].maxHeartRate || 0, stravaMaxHeartRate);
            monthlyAnalysis[monthKey].totalHeartRateSum += stravaAvgHeartRate * stravaTotalTime;
            monthlyAnalysis[monthKey].heartRateCount += stravaTotalTime;
          }
        }

        addSportActivity(monthlyAnalysis[monthKey], stravaSportKey, stravaTotalTime);
        
        // Store Strava activity info
        if (!monthlyAnalysis[monthKey].trainingList) {
          monthlyAnalysis[monthKey].trainingList = [];
        }
        const stravaTrainingInfo = {
          id: activity._id?.toString() || activity.id?.toString(),
          type: 'strava',
          timestamp: activity.startDate,
          date: activityDate.toISOString(),
          title: activity.name || `Strava Activity ${activityDate.toLocaleDateString('en-GB')}`,
          avgPower: Math.round(stravaAvgPower),
          maxPower: Math.round(stravaAvgPower), // Use avg as max if no stream data
          avgHeartRate: Math.round(stravaAvgHeartRate) || 0,
          maxHeartRate: Math.round(stravaAvgHeartRate) || 0,
          totalTime: stravaTotalTime
        };
        monthlyAnalysis[monthKey].trainingList.push(stravaTrainingInfo);
        stravaProcessed++;
        continue; // Skip stream processing
      }

      // Analyze Strava streams (sekundu po sekundě) stejně jako records pro FIT tréninky
      const timeStream = channel(streams, 'time');
      const powerStream = channel(streams, 'watts');
      const speedStream = channel(streams, 'velocity_smooth');
      const heartRateStream = channel(streams, 'heartrate');
      
      let stravaMaxPower = 0;
      let stravaAvgPower = 0;
      let stravaMaxHeartRate = 0;
      let stravaAvgHeartRate = 0;
      let stravaTotalTime = 0;
      let totalPowerSum = 0;
      let powerCount = 0;
      let totalHeartRateSum = 0;
      let heartRateCount = 0;
      let recordsWithPower = 0;
      
      // Determine which stream to use based on sport
      const dataStream = isStravaCycling ? powerStream : speedStream;
      const streamLength = Math.max(powerStream.length, speedStream.length);

      let stravaBikeZonesForActivity = null;
      if (isStravaCycling && powerStream && powerStream.length) {
        let streamPeak = 0;
        for (let si = 0; si < powerStream.length; si++) {
          const p = powerStream[si] || 0;
          if (p > 0) streamPeak = Math.max(streamPeak, p);
        }
        monthPeakBikePower[monthKey] = Math.max(monthPeakBikePower[monthKey] || 0, streamPeak);
        stravaBikeZonesForActivity = resolveBikePowerZonesForMonth(monthKey);
      }
      
      // Projdeme každý datový bod v streams (sekundu po sekundě)
      for (let i = 0; i < streamLength; i++) {
        const power = powerStream[i] || 0;
        const speed = speedStream[i] || 0; // m/s
        const heartRate = heartRateStream[i] || 0;
        
        // Calculate time increment
        let timeIncrement = 1;
        if (i > 0 && timeStream[i] && timeStream[i - 1]) {
          const timeDiff = timeStream[i] - timeStream[i - 1];
          if (timeDiff > 0 && timeDiff < 10) {
            timeIncrement = timeDiff;
          }
        }
        
        // Process cycling power zones
        if (isStravaCycling && power && power > 0) {
          recordsWithPower++;
          stravaMaxPower = Math.max(stravaMaxPower, power);
          totalPowerSum += power;
          powerCount++;
          
          monthlyAnalysis[monthKey].totalPowerSum += power;
          monthlyAnalysis[monthKey].powerCount++;
          
          // Track bike-specific statistics (excluding running/swimming)
          monthlyAnalysis[monthKey].bikeTotalPowerSum += power * timeIncrement;
          monthlyAnalysis[monthKey].bikePowerCount += timeIncrement;
          monthlyAnalysis[monthKey].bikeMaxPower = Math.max(monthlyAnalysis[monthKey].bikeMaxPower || 0, power);
          monthlyAnalysis[monthKey].bikeTime += timeIncrement;
          
          monthlyAnalysis[monthKey].maxPower = Math.max(monthlyAnalysis[monthKey].maxPower, power);
          monthlyAnalysis[monthKey].totalTime += timeIncrement;
          stravaTotalTime += timeIncrement;

          // Same fixed bounds as FIT (stravaBikeZonesForActivity set before this loop)
          const zones = stravaBikeZonesForActivity;
          let zone = 1;
          if (zones && power >= zones[5].min) zone = 5;
          else if (zones && power >= zones[4].min) zone = 4;
          else if (zones && power >= zones[3].min) zone = 3;
          else if (zones && power >= zones[2].min) zone = 2;

          // Add time to zone (sekundu po sekundě)
          monthlyAnalysis[monthKey].zones[zone].time += timeIncrement;
          monthlyAnalysis[monthKey].zones[zone].avgPower += power * timeIncrement;
          monthlyAnalysis[monthKey].zones[zone].powerCount += timeIncrement;

          // Predict lactate
          const predictedLactate = predictLactate(power);
          if (predictedLactate !== null) {
            monthlyAnalysis[monthKey].zones[zone].predictedLactate += predictedLactate * timeIncrement;
          }
        }
        // Process running pace zones
        else if (isStravaRunning && speed && speed > 0) {
          // Calculate pace in seconds per km (pace = 1000 / speed in m/s)
          const paceSeconds = 1000 / speed;
          if (paceSeconds > RUN_PAUSE_PACE_SECONDS) {
            continue;
          }
          
          monthlyAnalysis[monthKey].totalTime += timeIncrement;
          stravaTotalTime += timeIncrement;
          
          // Update running pace statistics for monthly analysis
          monthlyAnalysis[monthKey].runningTotalPaceSum += paceSeconds * timeIncrement;
          monthlyAnalysis[monthKey].runningPaceCount += timeIncrement;
          if (paceSeconds < monthlyAnalysis[monthKey].runningMaxPace) {
            monthlyAnalysis[monthKey].runningMaxPace = paceSeconds;
          }

          // Always calculate zones, even if not from profile (use default zones)
          // Use current average pace for default zones if no profile zones
          const currentAvgPace = monthlyAnalysis[monthKey].runningPaceCount > 0 
            ? monthlyAnalysis[monthKey].runningTotalPaceSum / monthlyAnalysis[monthKey].runningPaceCount 
            : paceSeconds;
          const runningZones = getRunningPaceZones(currentAvgPace);
          
          // Always calculate zones (will use default if no profile zones)
          if (runningZones) {
            let zone = 1; // Default to slowest zone
            // Check from fastest to slowest (lowest seconds to highest seconds)
            if (paceSeconds <= runningZones[5].max) { // Fastest zone
              zone = 5;
            } else if (paceSeconds <= runningZones[4].max) {
              zone = 4;
            } else if (paceSeconds <= runningZones[3].max) {
              zone = 3;
            } else if (paceSeconds <= runningZones[2].max) {
              zone = 2;
            }
            // Zone 1 is default (slowest)
            
            // Add time to running zone
            monthlyAnalysis[monthKey].runningZoneTimes[zone].time += timeIncrement;
            monthlyAnalysis[monthKey].runningZoneTimes[zone].avgPace += paceSeconds * timeIncrement;
            monthlyAnalysis[monthKey].runningZoneTimes[zone].paceCount += timeIncrement;
          }
        }
        // Process swimming pace zones
        else if (isStravaSwimming && speed && speed > 0) {
          // Calculate pace in seconds per 100m (pace = 100 / speed in m/s)
          const paceSeconds = 100 / speed;
          if (paceSeconds > SWIM_PAUSE_PACE_SECONDS) {
            continue;
          }
          
          monthlyAnalysis[monthKey].totalTime += timeIncrement;
          stravaTotalTime += timeIncrement;

          // Get swimming pace zones from profile
          const swimmingZones = getSwimmingPaceZones();
          if (swimmingZones) {
            let zone = 1;
            // For swimming, lower pace (faster) = lower seconds
            if (paceSeconds <= swimmingZones[5].max) zone = 5;
            else if (paceSeconds <= swimmingZones[4].max) zone = 4;
            else if (paceSeconds <= swimmingZones[3].max) zone = 3;
            else if (paceSeconds <= swimmingZones[2].max) zone = 2;
            
            // Add time to swimming zone
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].time += timeIncrement;
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].avgPace += paceSeconds * timeIncrement;
            monthlyAnalysis[monthKey].swimmingZoneTimes[zone].paceCount += timeIncrement;
          }
        }
        else if (timeStream[i] && !isStravaSwimming) {
          // Track time even without power/speed (but not for swimming - swimming only counts active time)
          monthlyAnalysis[monthKey].totalTime += timeIncrement;
          stravaTotalTime += timeIncrement;
        }
        
        // Collect heart rate data
        if (heartRate && heartRate > 0) {
          stravaMaxHeartRate = Math.max(stravaMaxHeartRate, heartRate);
          totalHeartRateSum += heartRate;
          heartRateCount++;
          
          // Track heart rate in monthly analysis
          monthlyAnalysis[monthKey].maxHeartRate = Math.max(monthlyAnalysis[monthKey].maxHeartRate, heartRate);
          monthlyAnalysis[monthKey].totalHeartRateSum += heartRate;
          monthlyAnalysis[monthKey].heartRateCount++;
          
          // Calculate time increment for HR zones (same as power)
          let hrTimeIncrement = 1;
          if (i > 0 && timeStream[i] && timeStream[i - 1]) {
            const timeDiff = timeStream[i] - timeStream[i - 1];
            if (timeDiff > 0 && timeDiff < 10) {
              hrTimeIncrement = timeDiff;
            }
          }
          
          // Determine HR zone based on sport type
          const maxHR = isStravaRunning
            ? (monthlyAnalysis[monthKey].runningMaxHeartRate || monthlyAnalysis[monthKey].maxHeartRate)
            : monthlyAnalysis[monthKey].maxHeartRate;
          const sportType = hrZoneProfileSport(stravaSportKey);
          const hrZones = getHeartRateZones(maxHR, sportType);
          let hrZone = 1;
          if (heartRate >= hrZones[5].min) hrZone = 5;
          else if (heartRate >= hrZones[4].min) hrZone = 4;
          else if (heartRate >= hrZones[3].min) hrZone = 3;
          else if (heartRate >= hrZones[2].min) hrZone = 2;
          
          // Add time to HR zone (both general and sport-specific)
          monthlyAnalysis[monthKey].hrZones[hrZone].time += hrTimeIncrement;
          monthlyAnalysis[monthKey].hrZones[hrZone].avgHeartRate += heartRate * hrTimeIncrement;
          monthlyAnalysis[monthKey].hrZones[hrZone].heartRateCount += hrTimeIncrement;

          addSportHrZone(monthlyAnalysis[monthKey], stravaSportKey, hrZone, hrTimeIncrement, heartRate);
          
          // Add to sport-specific HR zones
          if (isStravaRunning) {
            monthlyAnalysis[monthKey].runningHrZones[hrZone].time += hrTimeIncrement;
            monthlyAnalysis[monthKey].runningHrZones[hrZone].avgHeartRate += heartRate * hrTimeIncrement;
            monthlyAnalysis[monthKey].runningHrZones[hrZone].heartRateCount += hrTimeIncrement;
          } else if (isStravaCycling) {
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].time += hrTimeIncrement;
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].avgHeartRate += heartRate * hrTimeIncrement;
            monthlyAnalysis[monthKey].bikeHrZones[hrZone].heartRateCount += hrTimeIncrement;
          }
        }
      }
      
      // Calculate averages
      stravaAvgPower = powerCount > 0 ? totalPowerSum / powerCount : 0;
      stravaAvgHeartRate = heartRateCount > 0 ? totalHeartRateSum / heartRateCount : 0;

      // Update statistics for Strava activities by sport type
      if (isStravaRunning) {
        // Ensure runningTrainings is initialized
        if (monthlyAnalysis[monthKey].runningTrainings === undefined) {
          monthlyAnalysis[monthKey].runningTrainings = 0;
        }
        monthlyAnalysis[monthKey].runningTrainings++;
        monthlyAnalysis[monthKey].runningTime += stravaTotalTime;
        if (activity.distance) {
          monthlyAnalysis[monthKey].runningDistance += activity.distance;
        }
        // runningTotalPaceSum and runningPaceCount are already updated in the loop above
        monthlyAnalysis[monthKey].runningMaxHeartRate = Math.max(monthlyAnalysis[monthKey].runningMaxHeartRate || 0, stravaMaxHeartRate);
        if (stravaAvgHeartRate > 0) {
          monthlyAnalysis[monthKey].runningTotalHeartRateSum += stravaAvgHeartRate * stravaTotalTime;
          monthlyAnalysis[monthKey].runningHeartRateCount += stravaTotalTime;
        }
      } else if (isStravaSwimming) {
        monthlyAnalysis[monthKey].swimmingTrainings++;
        monthlyAnalysis[monthKey].swimmingTime += stravaTotalTime;
        if (activity.distance) {
          monthlyAnalysis[monthKey].swimmingDistance += activity.distance;
        }
      } else if (isStravaCycling) {
        // Default to bike for cycling activities
        monthlyAnalysis[monthKey].bikeTrainings++;
        monthlyAnalysis[monthKey].bikeTime += stravaTotalTime;
      }

      addSportActivity(monthlyAnalysis[monthKey], stravaSportKey, stravaTotalTime);

      // Store Strava activity info
      if (!monthlyAnalysis[monthKey].trainingList) {
        monthlyAnalysis[monthKey].trainingList = [];
      }
      const stravaTrainingInfo = {
        id: activity._id?.toString() || activity.id?.toString(),
        type: 'strava',
        timestamp: activity.startDate,
        date: activityDate.toISOString(),
        title: activity.name || `Strava Activity ${activityDate.toLocaleDateString('en-GB')}`,
        avgPower: Math.round(stravaAvgPower),
        maxPower: Math.round(stravaMaxPower),
        avgHeartRate: Math.round(stravaAvgHeartRate) || 0,
        maxHeartRate: Math.round(stravaMaxHeartRate) || 0,
        totalTime: stravaTotalTime
      };
      monthlyAnalysis[monthKey].trainingList.push(stravaTrainingInfo);
      stravaProcessed++;
    }

    // Finalize calculations (only if not onlyMetadata)
    if (!onlyMetadata) {
      Object.keys(monthlyAnalysis).forEach(monthKey => {
        const month = monthlyAnalysis[monthKey];
        month.avgPower = month.powerCount > 0 ? month.totalPowerSum / month.powerCount : 0;
        month.avgHeartRate = month.heartRateCount > 0 ? month.totalHeartRateSum / month.heartRateCount : 0;

        // Ensure all training counts are numbers (not undefined)
        month.trainings = Number(month.trainings) || 0;
        month.bikeTrainings = Number(month.bikeTrainings) || 0;
        month.runningTrainings = Number(month.runningTrainings) || 0;
        month.swimmingTrainings = Number(month.swimmingTrainings) || 0;
        month.totalTime = Number(month.totalTime) || 0;
        month.runningTime = Number(month.runningTime) || 0;
        month.swimmingTime = Number(month.swimmingTime) || 0;
        
        // Calculate bikeTime (total - running - swimming)
        month.bikeTime = Math.max(0, month.totalTime - month.runningTime - month.swimmingTime);

        // Same bounds as used when classifying power (profile or fixed monthly peak — not raw month.maxPower alone)
        const zones = resolveBikePowerZonesForMonth(monthKey);
        month.powerZones = zones;
        month.usesProfileZones = !!userPowerZones;
        
        // Get HR zones (general - for backward compatibility)
        const hrZones = getHeartRateZones(month.maxHeartRate, 'cycling');
        month.heartRateZones = hrZones;
        
        // Get separate HR zones for bike and run
        const bikeMaxHR = month.maxHeartRate || 0;
        const runningMaxHR = month.runningMaxHeartRate || month.maxHeartRate || 0;
        const bikeHrZones = getHeartRateZones(bikeMaxHR, 'cycling');
        const runningHrZones = getHeartRateZones(runningMaxHR, 'running');
        month.bikeHeartRateZones = bikeHrZones;
        month.runningHeartRateZones = runningHrZones;
        
        // Get running pace zones from profile or use default
        // Load zones if we have pace data OR if user has profile zones (even without pace data)
        const userRunningZones = zoneProfile?.powerZones?.running;
        const hasProfileRunningZones = !!(userRunningZones && userRunningZones.zone1 && userRunningZones.zone1.min !== undefined);
        
        if (month.runningPaceCount > 0 || hasProfileRunningZones) {
          const avgPace = month.runningPaceCount > 0 
            ? month.runningTotalPaceSum / month.runningPaceCount 
            : null; // Use null if no pace data, getRunningPaceZones will use profile zones or default
          const runningZones = getRunningPaceZones(avgPace);
          if (runningZones) {
            month.runningZones = runningZones;
            // Mark if using profile zones or default
            month.usesProfileRunningZones = hasProfileRunningZones;
          }
        }
        
        // Get swimming pace zones from profile (if available in future)
        const swimmingZones = getSwimmingPaceZones();
        if (swimmingZones) {
          month.swimmingZones = swimmingZones;
        }
        
        // Calculate FTP from zones for display (LTP2 from profile, or from zone 4)
        const ftpFromZones = userPowerZones?.lt2 || (zones[4].max / 1.05);
        
        // Finalize bike statistics
        if (month.bikePowerCount > 0) {
          month.bikeAvgPower = month.bikeTotalPowerSum / month.bikePowerCount;
        } else {
          month.bikeAvgPower = 0;
        }
        // Ensure bikeMaxPower is set
        month.bikeMaxPower = Number(month.bikeMaxPower) || 0;
        
        // Calculate bike TSS (using bike power)
        let bikeTSS = 0;
        if (month.bikeTime > 0 && month.bikeAvgPower > 0 && ftpFromZones > 0) {
          // TSS = (seconds * NP^2) / (FTP^2 * 3600) * 100
          // Using bikeAvgPower as NP approximation
          const np = month.bikeAvgPower;
          bikeTSS = Math.round((month.bikeTime * Math.pow(np, 2)) / (Math.pow(ftpFromZones, 2) * 3600) * 100);
        }
        month.bikeTSS = bikeTSS;

      // Finalize zone statistics
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const zone = month.zones[zoneNum];
        // Ensure all values are numbers
        zone.time = Number(zone.time) || 0;
        zone.avgPower = Number(zone.avgPower) || 0;
        zone.predictedLactate = Number(zone.predictedLactate) || 0;
        zone.powerCount = Number(zone.powerCount) || 0;
        
        if (zone.powerCount > 0) {
          zone.avgPower = zone.avgPower / zone.powerCount;
        }
        if (zone.time > 0 && zone.predictedLactate > 0) {
          zone.predictedLactate = zone.predictedLactate / zone.time;
        }
        zone.percentage = month.totalTime > 0 ? (zone.time / month.totalTime) * 100 : 0;
        
      });
      
      // Finalize HR zone statistics (general)
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const hrZone = month.hrZones[zoneNum];
        hrZone.time = Number(hrZone.time) || 0;
        hrZone.avgHeartRate = Number(hrZone.avgHeartRate) || 0;
        hrZone.heartRateCount = Number(hrZone.heartRateCount) || 0;
        
        if (hrZone.heartRateCount > 0) {
          hrZone.avgHeartRate = hrZone.avgHeartRate / hrZone.heartRateCount;
        }
        hrZone.percentage = month.totalTime > 0 ? (hrZone.time / month.totalTime) * 100 : 0;
      });
      
      // Finalize bike HR zone statistics
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const bikeHrZone = month.bikeHrZones[zoneNum];
        bikeHrZone.time = Number(bikeHrZone.time) || 0;
        bikeHrZone.avgHeartRate = Number(bikeHrZone.avgHeartRate) || 0;
        bikeHrZone.heartRateCount = Number(bikeHrZone.heartRateCount) || 0;
        
        if (bikeHrZone.heartRateCount > 0) {
          bikeHrZone.avgHeartRate = bikeHrZone.avgHeartRate / bikeHrZone.heartRateCount;
        }
        bikeHrZone.percentage = month.bikeTime > 0 ? (bikeHrZone.time / month.bikeTime) * 100 : 0;
      });
      
      // Finalize running HR zone statistics
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const runningHrZone = month.runningHrZones[zoneNum];
        runningHrZone.time = Number(runningHrZone.time) || 0;
        runningHrZone.avgHeartRate = Number(runningHrZone.avgHeartRate) || 0;
        runningHrZone.heartRateCount = Number(runningHrZone.heartRateCount) || 0;
        
        if (runningHrZone.heartRateCount > 0) {
          runningHrZone.avgHeartRate = runningHrZone.avgHeartRate / runningHrZone.heartRateCount;
        }
        runningHrZone.percentage = month.runningTime > 0 ? (runningHrZone.time / month.runningTime) * 100 : 0;
      });
      
      // Finalize running statistics
      if (month.runningPaceCount > 0) {
        month.runningAvgPace = month.runningTotalPaceSum / month.runningPaceCount;
      } else if (month.runningTime > 0 && month.runningDistance > 0) {
        // Fallback: calculate pace from total distance and time
        // Pace in seconds per km = (time in seconds * 1000) / (distance in meters)
        month.runningAvgPace = (month.runningTime * 1000) / month.runningDistance;
      } else {
        month.runningAvgPace = 0;
      }
      if (month.runningHeartRateCount > 0) {
        month.runningAvgHeartRate = month.runningTotalHeartRateSum / month.runningHeartRateCount;
      } else {
        month.runningAvgHeartRate = 0;
      }
      if (month.runningMaxPace === Infinity || month.runningMaxPace === undefined || month.runningMaxPace === null) {
        month.runningMaxPace = 0;
      }
      // Ensure all running statistics are numbers
      month.runningAvgPace = Number(month.runningAvgPace) || 0;
      month.runningMaxPace = Number(month.runningMaxPace) || 0;
      month.runningAvgHeartRate = Number(month.runningAvgHeartRate) || 0;
      month.runningMaxHeartRate = Number(month.runningMaxHeartRate) || 0;
      month.runningDistance = Number(month.runningDistance) || 0;
      
      // Calculate running TSS (using pace - similar formula but with threshold pace)
      // This must be done AFTER runningAvgPace is set
      let runningTSS = 0;
      if (month.runningTime > 0 && month.runningAvgPace > 0) {
        // For running, we use threshold pace (LTP2) as reference, or fallback to avg pace
        const thresholdPace = userRunningZones?.lt2; // Threshold pace in seconds per km
        let referencePace = thresholdPace;
        // If no threshold pace from profile, use average pace as reference (intensity = 1.0)
        if (!referencePace || referencePace <= 0) {
          referencePace = month.runningAvgPace;
        }
        // Running TSS formula: TSS = (seconds * (referencePace / avgPace)^2) / 3600 * 100
        // Faster pace (lower seconds) = higher intensity = higher TSS
        // If avgPace is faster than reference (lower seconds), intensity > 1.0
        const intensityRatio = referencePace / month.runningAvgPace; // > 1 if faster than reference
        runningTSS = Math.round((month.runningTime * Math.pow(intensityRatio, 2)) / 3600 * 100);
      }
      month.runningTSS = runningTSS;
      
      // Calculate total TSS (bike + run + swim)
      month.totalTSS = (month.bikeTSS || 0) + runningTSS + (month.swimmingTSS || 0);
      
      // Finalize running zone statistics
      // Calculate total running time from zone times if runningTime is 0
      const totalRunningZoneTime = [1, 2, 3, 4, 5].reduce((sum, zoneNum) => {
        return sum + (Number(month.runningZoneTimes[zoneNum]?.time) || 0);
      }, 0);
      if (month.runningTime === 0 && totalRunningZoneTime > 0) {
        month.runningTime = totalRunningZoneTime;
      }
      
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const runningZone = month.runningZoneTimes[zoneNum];
        runningZone.time = Number(runningZone.time) || 0;
        runningZone.avgPace = Number(runningZone.avgPace) || 0;
        runningZone.paceCount = Number(runningZone.paceCount) || 0;
        
        if (runningZone.paceCount > 0) {
          runningZone.avgPace = runningZone.avgPace / runningZone.paceCount;
        }
        runningZone.percentage = month.runningTime > 0 ? (runningZone.time / month.runningTime) * 100 : 0;
        
      });
      
      // Finalize swimming statistics
      // Calculate swimming average pace
      let swimmingAvgPace = 0;
      let swimmingTotalPaceSum = 0;
      let swimmingPaceCount = 0;
      
      // Sum up pace from zone times
      [1, 2, 3, 4, 5].forEach(zoneNum => {
        const swimmingZone = month.swimmingZoneTimes[zoneNum];
        swimmingZone.time = Number(swimmingZone.time) || 0;
        swimmingZone.avgPace = Number(swimmingZone.avgPace) || 0;
        swimmingZone.paceCount = Number(swimmingZone.paceCount) || 0;
        
        if (swimmingZone.paceCount > 0) {
          swimmingZone.avgPace = swimmingZone.avgPace / swimmingZone.paceCount;
          swimmingTotalPaceSum += swimmingZone.avgPace * swimmingZone.paceCount;
          swimmingPaceCount += swimmingZone.paceCount;
        }
        swimmingZone.percentage = month.swimmingTime > 0 ? (swimmingZone.time / month.swimmingTime) * 100 : 0;
      });
      
      if (swimmingPaceCount > 0) {
        swimmingAvgPace = swimmingTotalPaceSum / swimmingPaceCount;
      } else if (month.swimmingTime > 0 && month.swimmingDistance > 0) {
        // Fallback: calculate pace from total distance and time
        // Pace in seconds per 100m = (time in seconds * 100) / (distance in meters)
        swimmingAvgPace = (month.swimmingTime * 100) / month.swimmingDistance;
      }
      month.swimmingAvgPace = Number(swimmingAvgPace) || 0;
      
      // Calculate swimming TSS (using pace - similar to running)
      let swimmingTSS = 0;
      if (month.swimmingTime > 0 && month.swimmingAvgPace > 0) {
        // For swimming, we use threshold pace (LTP2) as reference, or fallback to avg pace
        const userSwimmingZones = zoneProfile?.powerZones?.swimming;
        const thresholdPace = userSwimmingZones?.lt2; // Threshold pace in seconds per 100m
        let referencePace = thresholdPace;
        // If no threshold pace from profile, use average pace as reference (intensity = 1.0)
        if (!referencePace || referencePace <= 0) {
          referencePace = month.swimmingAvgPace;
        }
        // Swimming TSS formula: TSS = (seconds * (referencePace / avgPace)^2) / 3600 * 100
        // Faster pace (lower seconds) = higher intensity = higher TSS
        const intensityRatio = referencePace / month.swimmingAvgPace; // > 1 if faster than reference
        swimmingTSS = Math.round((month.swimmingTime * Math.pow(intensityRatio, 2)) / 3600 * 100);
      }
      month.swimmingTSS = swimmingTSS;
      });
    }

    // Sort training lists by date and detect similar trainings (only if not onlyMetadata)
    if (!onlyMetadata) {
      Object.keys(monthlyAnalysis).forEach(monthKey => {
      if (monthlyAnalysis[monthKey].trainingList) {
        monthlyAnalysis[monthKey].trainingList.sort((a, b) => {
          return new Date(a.date) - new Date(b.date);
        });
        
        // Detect similar trainings (within 10% power difference and similar duration)
        monthlyAnalysis[monthKey].trainingList.forEach((training, idx) => {
          training.similarTrainings = [];
          monthlyAnalysis[monthKey].trainingList.forEach((otherTraining, otherIdx) => {
            if (idx !== otherIdx && training.avgPower > 0 && otherTraining.avgPower > 0) {
              const powerDiff = Math.abs(training.avgPower - otherTraining.avgPower) / Math.max(training.avgPower, otherTraining.avgPower);
              const timeDiff = Math.abs(training.totalTime - otherTraining.totalTime) / Math.max(training.totalTime || 1, otherTraining.totalTime || 1);
              
              // Similar if power difference < 10% and time difference < 20%
              if (powerDiff < 0.10 && timeDiff < 0.20) {
                training.similarTrainings.push({
                  id: otherTraining.id,
                  type: otherTraining.type,
                  title: otherTraining.title,
                  date: otherTraining.date,
                  avgPower: otherTraining.avgPower,
                  totalTime: otherTraining.totalTime
                });
              }
            }
          });
        });
      }
      });
    }

    // Convert to array and sort by month
    // If onlyMetadata, return just the list of months with training counts
    if (onlyMetadata) {
      const result = Object.values(monthlyAnalysis).sort((a, b) => {
        return a.monthKey.localeCompare(b.monthKey);
      });
      
      // Remove trainingList from response to reduce payload size (not used on frontend)
      result.forEach(month => {
        if (month.trainingList) {
          delete month.trainingList;
        }
      });
      
      return res.json(result);
    }
    
    // Full analysis for specific month
    const result = Object.values(monthlyAnalysis).sort((a, b) => {
      return a.monthKey.localeCompare(b.monthKey);
    });

    // Remove trainingList from response to reduce payload size (not used on frontend)
    result.forEach(month => {
      if (month.trainingList) {
        delete month.trainingList;
      }
    });

    res.json(result);
  } catch (error) {
    console.error('\n=== ERROR IN ANALYZE TRAININGS BY MONTH ===');
    console.error('Error message:', error.message);
    console.error('Error stack:', error.stack);
    console.error('Error details:', {
      name: error.name,
      code: error.code,
      userId: req.user?.userId
    });
    console.error('=== END ERROR ===\n');
    res.status(500).json({ 
      error: error.message || 'Internal server error',
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
}

/**
 * Calculate maximum average power for a given duration from records.
 * Includes zero-power samples so averages match standard MMP (mean maximal power) calculation.
 * Gaps > 5 s between consecutive records are treated as pauses (window resets).
 */
/**
 * Best power over `durationSeconds` from a lap array.
 * Used as fallback when per-second records don't carry power data.
 * Only considers laps whose duration is at least 80% of the target window.
 */
/**
 * The best average power held for at least this long, read off the laps.
 *
 * A lower bound on the real peak — a 20-minute lap at 370 W says the athlete
 * held 370 W for 20 minutes, not that they could not have held more — which is
 * why it is only ever a fallback for a per-second trace. But it is the whole
 * radar for a ride whose trace is not stored: a session synced yesterday has
 * laps immediately and a stream only once the backfill reaches it.
 *
 * Reads all three vocabularies. FIT parses to `totalTimerTime`/`avgPower`;
 * Strava and Garmin both store `moving_time`/`average_watts`, and looking for
 * the FIT names alone is why neither of them ever reached this fallback.
 */
function maxPowerFromLaps(laps, durationSeconds) {
  if (!laps || laps.length === 0) return 0;
  let best = 0;
  for (const lap of laps) {
    const dur = Number(
      lap.totalTimerTime || lap.totalElapsedTime || lap.moving_time || lap.elapsed_time || 0,
    );
    const avg = Number(lap.avgPower || lap.average_watts || 0);
    if (avg > 0 && dur >= durationSeconds * 0.8) {
      best = Math.max(best, avg);
    }
  }
  return Math.round(best);
}

function calculateMaxPowerForDuration(records, durationSeconds) {
  if (!records || records.length === 0) return 0;

  const MAX_GAP_S = 5;

  const sortedRecords = [...records]
    .filter(r => r.timestamp)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  if (sortedRecords.length === 0) return 0;

  const startTime = new Date(sortedRecords[0].timestamp).getTime();
  const pts = sortedRecords.map((r) => {
    const t = (new Date(r.timestamp).getTime() - startTime) / 1000;
    return { power: Number(r.power || 0), time: t };
  });

  let maxAvgPower = 0;
  let sum = 0;
  let count = 0;
  let start = 0;

  for (let end = 0; end < pts.length; end++) {
    // Detect pause/gap: reset window if gap between consecutive points > MAX_GAP_S
    if (end > 0 && pts[end].time - pts[end - 1].time > MAX_GAP_S) {
      sum = 0;
      count = 0;
      start = end;
    }

    sum += pts[end].power;
    count++;

    // Shrink window from left when it exceeds target duration
    while (start < end && (pts[end].time - pts[start].time) > durationSeconds) {
      sum -= pts[start].power;
      count--;
      start++;
    }

    if (count > 0) {
      const windowDuration = pts[end].time - pts[start].time;
      if (windowDuration >= durationSeconds * 0.8) {
        const avg = sum / count;
        if (avg > maxAvgPower) maxAvgPower = avg;
      }
    }
  }

  return Math.round(maxAvgPower);
}

/**
 * Get power metrics for Power Radar chart
 */
async function getPowerMetrics(req, res) {
  try {
    const userId = req.user?.userId;
    const athleteId = req.query.athleteId || userId;
    const comparePeriod = req.query.comparePeriod || '90days';
    const selectedMonths = req.query.selectedMonths ? (Array.isArray(req.query.selectedMonths) ? req.query.selectedMonths : [req.query.selectedMonths]) : [];
    
    // Get user for coach/athlete check
    const User = require('../models/UserModel');
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Check if coach/tester/admin is accessing athlete data
    const requesterRole = String(user.role || '').toLowerCase();
    const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(requesterRole) ||
      (user.admin === true && requesterRole !== 'athlete');
    if (isCoachLike && String(athleteId) !== String(userId)) {
      const athlete = await User.findById(athleteId);
      if (!athlete) {
        return res.status(404).json({ error: 'Athlete not found' });
      }
      // Admins may view any athlete; coaches/testers must be linked to them.
      // Reading the legacy coachId alone refused every athlete linked through
      // coachIds — the multi-coach field — so the coach's own athlete came
      // back as "Access denied" on their power card.
      if (requesterRole !== 'admin' && !athleteHasCoachUser(athlete, userId)) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }
    
    // Load FIT trainings with records + lap/session summary for fallback power
    const fitTrainings = await FitTraining.find({
      athleteId: athleteId,
      sport: 'cycling',
    })
      .select('_id timestamp sport records laps avgPower maxPower normalizedPower totalElapsedTime totalTimerTime')
      .lean();
    
    // Load Strava activities with power data
    const StravaActivity = require('../models/StravaActivity');
    // StravaActivity.userId is ObjectId in DB; athleteId may come as string. Query both forms for robustness.
    const athleteIdStr = String(athleteId);
    let athleteIdObj = null;
    try {
      // eslint-disable-next-line no-undef
      const mongoose = require('mongoose');
      if (mongoose.Types.ObjectId.isValid(athleteIdStr)) {
        athleteIdObj = new mongoose.Types.ObjectId(athleteIdStr);
      }
    } catch (e) {
      athleteIdObj = null;
    }

    let stravaActivities = await StravaActivity.find({
      userId: athleteIdStr,
      sport: { $in: ['Ride', 'VirtualRide'] }
    })
      // include extra predictors so we can pick better candidates for peak power without scanning all rides
      .select('_id startDate stravaId sport averagePower movingTime laps raw.max_watts raw.maxWatts raw.weighted_average_watts raw.weightedAverageWatts')
      .lean();

    if (stravaActivities.length === 0 && athleteIdObj) {
      stravaActivities = await StravaActivity.find({
        userId: athleteIdObj,
        sport: { $in: ['Ride', 'VirtualRide'] }
      })
        .select('_id startDate stravaId sport averagePower movingTime laps raw.max_watts raw.maxWatts raw.weighted_average_watts raw.weightedAverageWatts')
        .lean();
    }
    
    // Process FIT trainings — include any that have EITHER per-second power records
    // OR session/lap-level avgPower (some devices/parsers store power only at the lap level).
    const fitTrainingsProcessed = fitTrainings
      .filter(t => {
        if (!t.timestamp) return false;
        const hasRecordPower = t.records && t.records.length > 0 && t.records.some(r => r.power && r.power > 0);
        const hasSessionPower = t.avgPower && t.avgPower > 0;
        const hasLapPower = t.laps && t.laps.some(l => l.avgPower && l.avgPower > 0);
        return hasRecordPower || hasSessionPower || hasLapPower;
      })
      .map(t => ({
        ...t,
        timestamp: t.timestamp ? new Date(t.timestamp).getTime() : null,
        records: t.records || [],
      }));
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Processed ${fitTrainingsProcessed.length} FIT trainings with power data`);
    }
    
    // Log date ranges for FIT trainings
    if (fitTrainingsProcessed.length > 0) {
      const fitDates = fitTrainingsProcessed
        .filter(t => t.timestamp)
        .map(t => new Date(t.timestamp))
        .sort((a, b) => a - b);
      if (fitDates.length > 0) {
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[Power Metrics] FIT trainings date range: ${fitDates[0].toISOString()} to ${fitDates[fitDates.length - 1].toISOString()}`);
        }
      }
    }
    
    // Process Strava activities - load streams and convert to records format
    const stravaTrainingsProcessed = [];
    const integrationsRoutes = require('../routes/integrationsRoutes');
    const getValidStravaToken = integrationsRoutes.getValidStravaToken;
    const axios = require('axios');
    
    // Filter only activities with power data
    const stravaActivitiesWithPower = stravaActivities.filter(a => a.averagePower && a.averagePower > 0);
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Found ${fitTrainings.length} FIT trainings, ${stravaActivities.length} Strava activities (${stravaActivitiesWithPower.length} with power)`);
    }
    
    // Process Strava activities - process in batches to avoid rate limiting.
    // NOTE: Strava streams require API calls. We cannot realistically scan "all time" for accounts with lots of rides.
    // We therefore select a capped subset of activities designed to maximize chance of finding peaks.
    // All-time max must be computed from the same full pool regardless of comparePeriod.
    // We always select from full history (up to 60 activities); compare-period values are derived by filtering by date.
    const nowMs = Date.now();
    const compareStartMs =
      comparePeriod === '90days' ? nowMs - (90 * 24 * 60 * 60 * 1000) :
      comparePeriod === '30days' ? nowMs - (30 * 24 * 60 * 60 * 1000) :
      0;

    const MAX_STRAVA_ACTIVITIES = 60;
    const stravaPool = stravaActivitiesWithPower;

    const getWeighted = (a) => Number(a?.raw?.weighted_average_watts || a?.raw?.weightedAverageWatts || 0);
    const getMaxWatts = (a) => Number(a?.raw?.max_watts || a?.raw?.maxWatts || 0);
    const getAvg = (a) => Number(a?.averagePower || 0);
    const getTime = (a) => Number(a?.movingTime || a?.elapsedTime || 0);
    const getDateMs = (a) => a?.startDate ? new Date(a.startDate).getTime() : 0;

    const uniqByStravaId = (arr) => {
      const seen = new Set();
      const out = [];
      for (const x of arr) {
        const id = x?.stravaId;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(x);
      }
      return out;
    };

    const topN = (arr, n, scoreFn) => {
      return arr
      .slice()
      .sort((a, b) => {
          const sa = scoreFn(a);
          const sb = scoreFn(b);
          if (sb !== sa) return sb - sa;
          return getDateMs(b) - getDateMs(a);
        })
        .slice(0, n);
    };

    // Single selection from full history so allTime is correct; compare is filtered from same metrics by date below.
    const eligible = stravaPool.filter(a => getTime(a) >= 5 * 60);
    const picks = uniqByStravaId([
      ...topN(eligible, Math.ceil(MAX_STRAVA_ACTIVITIES * 0.35), (a) => Math.max(getWeighted(a), getAvg(a))),
      ...topN(eligible, Math.ceil(MAX_STRAVA_ACTIVITIES * 0.2), (a) => getMaxWatts(a) || (getAvg(a) * 1.3)),
      ...topN(eligible, Math.ceil(MAX_STRAVA_ACTIVITIES * 0.2), (a) => getTime(a)),
      ...topN(eligible, Math.ceil(MAX_STRAVA_ACTIVITIES * 0.35), (a) => getDateMs(a))
    ]);
    const stravaActivitiesToProcess = picks.slice(0, MAX_STRAVA_ACTIVITIES);

    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Processing ${stravaActivitiesToProcess.length}/${stravaPool.length} Strava activities (cap ${MAX_STRAVA_ACTIVITIES})...`);
    }
    
    let rateLimitHit = false;

    // One dashboard load must not become an unbounded upstream crawl.
    //
    // Every cache miss below costs a stravaBudget.take() — which waits up to
    // 30s for window headroom — plus a Strava request with a 10s timeout. With
    // 60 picks and a cold cache that is ~40 minutes inside a single request,
    // far past any proxy timeout, while it holds a Mongo connection and the
    // Strava budget the interactive syncs need. On 2026-12-01 the API went
    // unreachable with the dashboard refiring this endpoint eight times.
    //
    // So: cap the *fetches* and the total wall clock. Cache hits stay
    // uncapped — they are one findOne each and cost nothing upstream. Capping
    // loses nothing permanently either: streamBackfillScheduler fills the same
    // streams in overnight, so repeat loads sharpen on their own.
    const UPSTREAM_DEADLINE_MS = Number(process.env.POWER_METRICS_DEADLINE_MS || 20000);
    const MAX_STREAM_FETCHES = Number(process.env.POWER_METRICS_MAX_FETCHES || 8);
    const upstreamDeadline = Date.now() + UPSTREAM_DEADLINE_MS;
    let streamFetches = 0;
    let skippedForBudget = 0;
    let deadlineHit = false;

    // Only process Strava activities if we have any to process
    if (stravaActivitiesToProcess.length > 0) {
      for (let i = 0; i < stravaActivitiesToProcess.length; i++) {
        const activity = stravaActivitiesToProcess[i];

      // Out of time: return what we have rather than letting the caller hang.
      if (Date.now() > upstreamDeadline) {
        deadlineHit = true;
        break;
      }

      // Skip if we hit rate limit
      if (rateLimitHit) {
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[Power Metrics] Skipping remaining ${stravaActivitiesToProcess.length - i} activities due to rate limit`);
        }
        break;
      }
      
      try {
        // ── Cache hit: serve persisted streams from MongoDB.
        // Strava activities are immutable, so we never need to refetch.
        // This is the SINGLE biggest rate-limit win — the power-metrics
        // view used to fire one Strava request per activity in the window
        // (up to 60/page-load), which alone could exhaust the 200/15-min
        // app-wide quota and cascade into 429s on every other Strava call.
        const StravaStream = require('../models/StravaStream');
        let streams = null;
        const cached = await StravaStream.findOne({
          userId: user._id,
          stravaId: activity.stravaId,
        }).lean();
        if (cached?.streams && Object.keys(cached.streams).length > 0) {
          streams = cached.streams;
        } else {
          // Fetch budget spent — keep scanning for cache hits, but stop
          // reaching out to Strava inside a request someone is waiting on.
          if (streamFetches >= MAX_STREAM_FETCHES) {
            skippedForBudget += 1;
            continue;
          }
          streamFetches += 1;
          const stravaToken = await getValidStravaToken(user);
          if (!stravaToken) {
            if (process.env.NODE_ENV !== 'production') {
              console.log(`[Power Metrics] No valid Strava token, skipping remaining activities`);
            }
            break;
          }
          // Load streams from Strava API (cache-miss path)
          const stravaBudget = require('../utils/stravaBudget');
          await stravaBudget.take();
          const streamsResp = await axios.get(`https://www.strava.com/api/v3/activities/${activity.stravaId}/streams`, {
            headers: { Authorization: `Bearer ${stravaToken}` },
            params: { keys: 'time,watts', key_by_type: true },
            timeout: 10000 // 10 second timeout
          });
          streams = streamsResp.data;
          // Persist for future calls so this never costs another Strava request.
          if (streams && Object.keys(streams).length > 0) {
            StravaStream.updateOne(
              { userId: user._id, stravaId: activity.stravaId },
              { $set: { streams, fetchedAt: new Date() } },
              { upsert: true }
            ).catch(err => console.warn('[Power Metrics] failed to persist streams:', err.message));
          }
        }

        const timeStream = channel(streams, 'time');
        const powerStream = channel(streams, 'watts');
        
        if (timeStream.length === 0 || powerStream.length === 0) continue;
        
        // Convert streams to records format (timestamp in milliseconds)
        const activityStartTime = activity.startDate ? new Date(activity.startDate).getTime() : Date.now();
        const records = timeStream.map((timeSeconds, index) => ({
          timestamp: activityStartTime + (timeSeconds * 1000),
          power: Number(powerStream[index] || 0)
        }));
        
        if (records.length === 0 || !records.some(r => r.power > 0)) continue;
        
        stravaTrainingsProcessed.push({
          records: records,
          // Carried alongside the trace, not instead of it: `fromRecords ||
          // fromLaps` means the laps only speak for a duration the trace could
          // not cover — a stream that stops short, or one without watts.
          laps: activity.laps || [],
          avgPower: activity.averagePower || 0,
          totalTimerTime: activity.movingTime || 0,
          timestamp: activityStartTime,
          sport: activity.sport || 'Ride',
          stravaId: activity.stravaId ? activity.stravaId.toString() : null
        });
        
        // Inter-request delay only when we actually hit Strava — cache hits
        // are free. Without this guard a fully-cached window slept 60 s for
        // no reason and the loop was glacial.
        if (i < stravaActivitiesToProcess.length - 1 && !cached) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      } catch (error) {
        // Skip activities that fail (rate limit, no access, etc.)
        if (error.response?.status === 429) {
          // Rate limited, stop processing
          rateLimitHit = true;
          if (process.env.NODE_ENV !== 'production') {
            console.log(`[Power Metrics] Rate limited after processing ${stravaTrainingsProcessed.length} Strava activities`);
          }
          break;
        }
        // Log other errors but continue
        if (error.code !== 'ECONNABORTED' && process.env.NODE_ENV !== 'production') { // Don't log timeout errors
          console.warn(`[Power Metrics] Error loading Strava activity ${activity.stravaId}:`, error.message);
        }
        continue;
      }
      }
    }
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Processed ${stravaTrainingsProcessed.length} Strava activities with power data`);
    }

    // Logged in production as well, unlike the rest of this function's chatter:
    // when a request comes back thin, this is the line that says whether it was
    // the fetch cap or the clock, and neither was visible anywhere before.
    if (deadlineHit || skippedForBudget > 0) {
      console.warn(
        `[Power Metrics] bounded: ${streamFetches}/${MAX_STREAM_FETCHES} fetches used, `
        + `${skippedForBudget} rides left to their laps`
        + `${deadlineHit ? `, ${UPSTREAM_DEADLINE_MS}ms deadline reached` : ''}`,
      );
    }

    // Log date ranges for Strava activities
    if (stravaTrainingsProcessed.length > 0) {
      const stravaDates = stravaTrainingsProcessed
        .filter(t => t.timestamp)
        .map(t => new Date(t.timestamp))
        .sort((a, b) => a - b);
      if (stravaDates.length > 0) {
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[Power Metrics] Strava activities date range: ${stravaDates[0].toISOString()} to ${stravaDates[stravaDates.length - 1].toISOString()}`);
        }
      }
    }
    
    // Rides whose trace we do not have, read from their laps instead.
    //
    // A stream is fetched for at most 60 activities and skipped entirely on a
    // rate limit, and a session synced yesterday has laps immediately but a
    // stream only once the backfill reaches it. Those rides used to contribute
    // nothing at all, which is how a radar could say "nothing with power in
    // the past 90 days" over a week of rides that plainly had power.
    const streamedStravaIds = new Set(
      stravaTrainingsProcessed.map(t => String(t.stravaId || '')),
    );
    const stravaFromLaps = stravaActivitiesWithPower
      .filter(a => !streamedStravaIds.has(String(a.stravaId || '')))
      .map(a => ({
        records: [],
        laps: a.laps || [],
        avgPower: a.averagePower || 0,
        totalTimerTime: a.movingTime || 0,
        timestamp: a.startDate ? new Date(a.startDate).getTime() : 0,
        sport: a.sport || 'Ride',
        stravaId: a.stravaId ? a.stravaId.toString() : null,
      }));

    // Garmin, which this had never looked at.
    //
    // An athlete who records on a Garmin and does not also sync to Strava had
    // no radar at all — every ride they own was invisible to it. Read from
    // laps for the same reason as above; the per-second traces live in
    // GarminStream and reading those is a bigger job than this fix.
    const GarminActivity = require('../models/GarminActivity');
    let garminActivities = [];
    try {
      garminActivities = await GarminActivity.find({
        userId: athleteIdObj || athleteIdStr,
        sport: { $regex: /rid|bik|cycl/i },
      })
        .select('_id startDate garminId sport averagePower movingTime elapsedTime laps')
        .lean();
    } catch (garminErr) {
      console.warn('[Power Metrics] Garmin lookup failed:', garminErr.message);
    }
    const garminFromLaps = garminActivities
      .filter(a => Number(a.averagePower) > 0 || (a.laps || []).some(l => Number(l.average_watts) > 0))
      .map(a => ({
        records: [],
        laps: a.laps || [],
        avgPower: a.averagePower || 0,
        totalTimerTime: a.movingTime || a.elapsedTime || 0,
        timestamp: a.startDate ? new Date(a.startDate).getTime() : 0,
        sport: a.sport || 'Ride',
        garminId: a.garminId ? String(a.garminId) : null,
      }));

    // Combine FIT and Strava trainings
    const allTrainings = [
      ...fitTrainingsProcessed,
      ...stravaTrainingsProcessed,
      ...stravaFromLaps,
      ...garminFromLaps,
    ];
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Total trainings to process: ${allTrainings.length} (${fitTrainingsProcessed.length} FIT + ${stravaTrainingsProcessed.length} Strava)`);
    }
    
    // Calculate metrics for each training
    const allMetrics = allTrainings
      .filter(t => t.timestamp && t.timestamp > 0)
      .map(training => {
        const fromRecords = (dur) => calculateMaxPowerForDuration(training.records, dur);
        const fromLaps    = (dur) => maxPowerFromLaps(training.laps, dur);
        const totalTime   = Number(training.totalTimerTime || training.totalElapsedTime || 0);
        const metrics = {
          sprint5s:       fromRecords(5)    || Math.round(Number(training.maxPower || 0)),
          attack1min:     fromRecords(60)   || fromLaps(60),
          vo2max5min:     fromRecords(300)  || fromLaps(300),
          threshold20min: fromRecords(1200) || fromLaps(1200),
          endurance60min: fromRecords(3600) || fromLaps(3600) ||
            (totalTime >= 3200 ? Math.round(Number(training.avgPower || 0)) : 0),
        };
        return {
          ...metrics,
          timestamp: training.timestamp,
          date: new Date(training.timestamp),
          // Store training ID and type for navigation
          trainingId: training._id ? training._id.toString() : null,
          trainingType: training._id ? 'fit'
            : training.stravaId ? 'strava'
              : training.garminId ? 'garmin' : null,
          stravaId: training.stravaId ? training.stravaId.toString() : null,
          garminId: training.garminId ? String(training.garminId) : null
        };
      });
    
    // Calculate All Time maximums
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Calculating All Time from ${allMetrics.length} training metrics`);
    }
    
    // Debug: Log sample metrics
    if (allMetrics.length > 0 && process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Sample metrics (first 3):`, allMetrics.slice(0, 3).map(m => ({
        date: m.date.toISOString(),
        sprint5s: m.sprint5s,
        attack1min: m.attack1min,
        vo2max5min: m.vo2max5min,
        threshold20min: m.threshold20min,
        endurance60min: m.endurance60min
      })));
    }
    
    // Calculate max values more safely (handle empty arrays) with training ID
    const getMaxValue = (key) => {
      const values = allMetrics.map(m => ({ value: m[key] || 0, metric: m })).filter(v => v.value > 0);
      if (values.length === 0) return { value: 0, trainingId: null, trainingType: null, stravaId: null, garminId: null };
      const max = values.reduce((best, current) => current.value > best.value ? current : best);
      return {
        value: max.value,
        trainingId: max.metric.trainingId,
        trainingType: max.metric.trainingType,
        stravaId: max.metric.stravaId,
        garminId: max.metric.garminId || null
      };
    };
    
    const allTime = {
      sprint5s: getMaxValue('sprint5s'),
      attack1min: getMaxValue('attack1min'),
      vo2max5min: getMaxValue('vo2max5min'),
      threshold20min: getMaxValue('threshold20min'),
      endurance60min: getMaxValue('endurance60min')
    };
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] All Time values:`, allTime);
    }
    
    // Calculate compare period maximums
    const now = Date.now();
    let compareDate;
    if (comparePeriod === '90days') {
      compareDate = now - (90 * 24 * 60 * 60 * 1000);
    } else if (comparePeriod === '30days') {
      compareDate = now - (30 * 24 * 60 * 60 * 1000);
    } else {
      compareDate = 0;
    }
    
    let compareMetrics;
    if (comparePeriod === 'alltime' || comparePeriod === 'monthly') {
      compareMetrics = allMetrics;
    } else {
      compareMetrics = allMetrics.filter(m => m.timestamp >= compareDate);
    }
    
    // Calculate compare period max values more safely with training ID
    const getCompareMaxValue = (key) => {
      const values = compareMetrics.map(m => ({ value: m[key] || 0, metric: m })).filter(v => v.value > 0);
      if (values.length === 0) return { value: 0, trainingId: null, trainingType: null, stravaId: null };
      const max = values.reduce((best, current) => current.value > best.value ? current : best);
      return {
        value: max.value,
        trainingId: max.metric.trainingId,
        trainingType: max.metric.trainingType,
        stravaId: max.metric.stravaId
      };
    };
    
    const compare = compareMetrics.length > 0 ? {
      sprint5s: getCompareMaxValue('sprint5s'),
      attack1min: getCompareMaxValue('attack1min'),
      vo2max5min: getCompareMaxValue('vo2max5min'),
      threshold20min: getCompareMaxValue('threshold20min'),
      endurance60min: getCompareMaxValue('endurance60min')
    } : { 
      sprint5s: { value: 0, trainingId: null, trainingType: null, stravaId: null },
      attack1min: { value: 0, trainingId: null, trainingType: null, stravaId: null },
      vo2max5min: { value: 0, trainingId: null, trainingType: null, stravaId: null },
      threshold20min: { value: 0, trainingId: null, trainingType: null, stravaId: null },
      endurance60min: { value: 0, trainingId: null, trainingType: null, stravaId: null }
    };
    
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Power Metrics] Compare period (${comparePeriod}):`, compare);
      console.log(`[Power Metrics] Compare metrics count: ${compareMetrics.length}, date range: ${compareDate > 0 ? new Date(compareDate).toISOString() : 'all time'} to ${new Date(now).toISOString()}`);
    }
    
    // Find personal records with training ID
    const findMaxWithDate = (key) => {
      let maxValue = 0;
      let maxDate = null;
      let trainingId = null;
      let trainingType = null;
      let stravaId = null;
      allMetrics.forEach(m => {
        const value = m[key] || 0;
        if (value > maxValue) {
          maxValue = value;
          maxDate = m.date;
          trainingId = m.trainingId;
          trainingType = m.trainingType;
          stravaId = m.stravaId;
        }
      });
      return { 
        value: maxValue, 
        date: maxDate,
        trainingId: trainingId,
        trainingType: trainingType,
        stravaId: stravaId
      };
    };
    
    const personalRecords = {
      sprint5s: findMaxWithDate('sprint5s'),
      attack1min: findMaxWithDate('attack1min'),
      vo2max5min: findMaxWithDate('vo2max5min'),
      threshold20min: findMaxWithDate('threshold20min'),
      endurance60min: findMaxWithDate('endurance60min')
    };
    
    // Calculate improvements
    const calculateImprovement = (key) => {
      if (comparePeriod === 'alltime' || comparePeriod === 'monthly') return null;
      
      let previousDate;
      if (comparePeriod === '90days') {
        previousDate = now - (180 * 24 * 60 * 60 * 1000);
      } else if (comparePeriod === '30days') {
        previousDate = now - (60 * 24 * 60 * 60 * 1000);
      } else {
        return null;
      }
      
      const previousMetrics = allMetrics.filter(m => 
        m.timestamp >= previousDate && m.timestamp < compareDate
      );
      
      if (previousMetrics.length === 0) return null;
      
      const previousMax = Math.max(...previousMetrics.map(m => m[key]), 0);
      const currentMax = typeof compare[key] === 'object' ? compare[key].value : compare[key];
      const improvement = currentMax - previousMax;
      
      return {
        improvement,
        previousMax,
        currentMax,
        percentage: previousMax > 0 ? Math.round((improvement / previousMax) * 100) : 0
      };
    };
    
    const improvements = {
      sprint5s: calculateImprovement('sprint5s'),
      attack1min: calculateImprovement('attack1min'),
      vo2max5min: calculateImprovement('vo2max5min'),
      threshold20min: calculateImprovement('threshold20min'),
      endurance60min: calculateImprovement('endurance60min')
    };
    
    // Calculate monthly metrics if needed
    const monthlyMetrics = {};
    if (comparePeriod === 'monthly' && selectedMonths.length > 0) {
      selectedMonths.forEach(monthKey => {
        const [year, month] = monthKey.split('-').map(Number);
        const startDate = new Date(year, month - 1, 1).getTime();
        const endDate = new Date(year, month, 0, 23, 59, 59, 999).getTime();
        
        const monthTrainings = allTrainings.filter(t => {
          if (!t.timestamp) return false;
          return t.timestamp >= startDate && t.timestamp <= endDate;
        });
        
        if (monthTrainings.length > 0) {
          const monthAllMetrics = monthTrainings.map(training => {
            const fromRecords = (dur) => calculateMaxPowerForDuration(training.records, dur);
            const fromLaps    = (dur) => maxPowerFromLaps(training.laps, dur);
            const totalTime   = Number(training.totalTimerTime || training.totalElapsedTime || 0);
            return {
              sprint5s:       fromRecords(5)    || Math.round(Number(training.maxPower || 0)),
              attack1min:     fromRecords(60)   || fromLaps(60),
              vo2max5min:     fromRecords(300)  || fromLaps(300),
              threshold20min: fromRecords(1200) || fromLaps(1200),
              endurance60min: fromRecords(3600) || fromLaps(3600) ||
                (totalTime >= 3200 ? Math.round(Number(training.avgPower || 0)) : 0),
            };
          });
          
          monthlyMetrics[monthKey] = {
            sprint5s: Math.max(...monthAllMetrics.map(m => m.sprint5s || 0), 0),
            attack1min: Math.max(...monthAllMetrics.map(m => m.attack1min || 0), 0),
            vo2max5min: Math.max(...monthAllMetrics.map(m => m.vo2max5min || 0), 0),
            threshold20min: Math.max(...monthAllMetrics.map(m => m.threshold20min || 0), 0),
            endurance60min: Math.max(...monthAllMetrics.map(m => m.endurance60min || 0), 0)
          };
        }
      });
    }
    
    // Return response with both old format (for backward compatibility) and new format (with training IDs)
    const result = {
      allTime,
      compare,
      personalRecords,
      improvements,
      monthlyMetrics: Object.keys(monthlyMetrics).length > 0 ? monthlyMetrics : undefined,
      trainingsCount: allTrainings.length,
      sources: {
        fit: { processed: fitTrainingsProcessed.length },
        strava: {
          totalWithPower: stravaActivitiesWithPower.length,
          pool: stravaPool.length,
          processed: stravaTrainingsProcessed.length,
          requested: stravaActivitiesToProcess.length,
          limited: stravaPool.length > stravaActivitiesToProcess.length
        }
      }
    };
    
    res.json(result);
  } catch (error) {
    console.error('Error getting power metrics:', error);
    res.status(500).json({ 
      error: error.message || 'Internal server error',
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
}

// ── Run Metrics (Pace Radar) ─────────────────────────────────────────────────
// Distance category definitions (metres) — must match RUN_AXES in SpiderChart
const RUN_AXES = [
  { id: 'run400m',  minDist: 200,   maxDist: 700   },
  { id: 'run1km',   minDist: 700,   maxDist: 2500  },
  { id: 'run5km',   minDist: 2500,  maxDist: 9000  },
  { id: 'run10km',  minDist: 9000,  maxDist: 18000 },
  { id: 'runHalf',  minDist: 18000, maxDist: null  },
];

function lapToInterval(dist, dur, avgSpeed, date, trainingId, type) {
  const distM = Number(dist || 0);
  const durS  = Number(dur  || 0);
  let pace = 0;
  const spd = Number(avgSpeed || 0);
  if (spd > 0) {
    pace = 1000 / spd; // sec / km
  } else if (distM > 0 && durS > 0) {
    pace = (durS / distM) * 1000;
  }
  // Sanity: 2:00–15:00 /km = 120–900 sec/km, distance > 100m
  if (pace < 120 || pace > 900 || distM < 100) return null;
  return { pace, distM, date, trainingId, type };
}

async function getRunMetrics(req, res) {
  try {
    // verifyToken puts the raw JWT payload on req.user, and every place that
    // signs a token calls the field `userId` — never `id` or `_id`. Reading
    // `req.user.id` here yielded undefined, athleteIdStr became the string
    // "undefined", and the StravaActivity query below (userId is an ObjectId)
    // threw a CastError straight into the catch: every self-view request came
    // back 500 "Failed to compute run metrics" and the Run radar stayed empty.
    // Only coaches passing an explicit ?athleteId ever got a result.
    // getPowerMetrics reads req.user.userId, which is why Bike worked and Run
    // did not. The extra fallbacks cost nothing and survive a payload change.
    const userId = req.user?.userId || req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    let athleteId = userId;
    if (req.query.athleteId && String(req.query.athleteId) !== String(userId)) {
      const role = String(req.user?.role || '').toLowerCase();
      const isCoach = ['coach', 'tester', 'testing', 'admin'].includes(role) || req.user?.admin;
      if (!isCoach) {
        return res.status(403).json({ error: 'Access denied' });
      }
      // Being a coach is not the same as being THIS athlete's coach — the bike
      // endpoint checks the link and this one took the id on trust.
      const athlete = await User.findById(req.query.athleteId);
      if (!athlete) {
        return res.status(404).json({ error: 'Athlete not found' });
      }
      if (role !== 'admin' && !req.user?.admin && !athleteHasCoachUser(athlete, userId)) {
        return res.status(403).json({ error: 'Access denied' });
      }
      athleteId = req.query.athleteId;
    }
    const athleteIdStr = String(athleteId);

    const comparePeriod = req.query.comparePeriod || '90days';
    let selectedMonths = req.query.selectedMonths
      ? (Array.isArray(req.query.selectedMonths) ? req.query.selectedMonths : [req.query.selectedMonths])
      : [];

    // ── 1. FIT running activities ─────────────────────────────────────────────
    const fitRuns = await FitTraining.find({ athleteId: athleteIdStr, sport: { $in: ['running', 'run'] } })
      .select('_id timestamp sport laps avgSpeed totalDistance totalElapsedTime totalTimerTime')
      .lean();

    const intervals = []; // { pace, distM, date, trainingId, type }

    for (const t of fitRuns) {
      if (!t.timestamp) continue;
      const date = new Date(t.timestamp);
      const id = t._id.toString();

      if (t.laps && t.laps.length > 0) {
        for (const lap of t.laps) {
          const iv = lapToInterval(
            lap.totalDistance || lap.distance,
            lap.totalTimerTime || lap.totalElapsedTime || lap.elapsed_time,
            lap.avgSpeed || lap.averageSpeed,
            date, id, 'fit'
          );
          if (iv) intervals.push(iv);
        }
      } else {
        // No laps — use overall session summary
        const iv = lapToInterval(
          t.totalDistance, t.totalTimerTime || t.totalElapsedTime, t.avgSpeed,
          date, id, 'fit'
        );
        if (iv) intervals.push(iv);
      }
    }

    // ── 2. Strava running activities ──────────────────────────────────────────
    const StravaActivity = require('../models/StravaActivity');
    const stravaRuns = await StravaActivity.find({
      userId: athleteIdStr,
      sport: { $in: ['Run', 'running', 'run', 'VirtualRun'] },
    })
      .select('stravaId startDate sport distance averageSpeed elapsedTime movingTime laps')
      .lean();

    for (const a of stravaRuns) {
      if (!a.startDate) continue;
      const date = new Date(a.startDate);
      const id = String(a.stravaId || a._id);

      if (a.laps && a.laps.length > 0) {
        for (const lap of a.laps) {
          const iv = lapToInterval(
            lap.distance, lap.elapsed_time || lap.moving_time, lap.average_speed,
            date, id, 'strava'
          );
          if (iv) intervals.push(iv);
        }
      } else {
        // Use overall activity
        const iv = lapToInterval(
          a.distance, a.elapsedTime || a.movingTime, a.averageSpeed,
          date, id, 'strava'
        );
        if (iv) intervals.push(iv);
      }
    }

    if (intervals.length === 0) {
      return res.json({ allTime: {}, compare: {}, monthlyMetrics: {}, trainingsCount: 0 });
    }

    // ── 3. Helpers ────────────────────────────────────────────────────────────
    // "Best" for pace = lowest sec/km (fastest)
    const bestInList = (list) => {
      if (!list.length) return null;
      return list.reduce((a, b) => b.pace < a.pace ? b : a);
    };

    const now = Date.now();
    let compareFrom;
    if (comparePeriod === '30days') compareFrom = now - 30 * 86400000;
    else if (comparePeriod === '90days') compareFrom = now - 90 * 86400000;
    else compareFrom = 0;

    // ── 4. Compute allTime, compare, monthly ──────────────────────────────────
    const allTime = {};
    const compare = {};
    const monthlyMetrics = {};

    for (const axis of RUN_AXES) {
      const forAxis = intervals.filter(iv =>
        iv.distM >= axis.minDist && (axis.maxDist === null || iv.distM <= axis.maxDist)
      );
      const b = bestInList(forAxis);
      allTime[axis.id] = b ? { value: Math.round(b.pace), date: b.date, trainingId: b.trainingId, trainingType: b.type } : null;

      const forPeriod = forAxis.filter(iv => iv.date.getTime() >= compareFrom);
      const bc = bestInList(forPeriod);
      compare[axis.id] = bc ? { value: Math.round(bc.pace), trainingId: bc.trainingId, trainingType: bc.type } : null;
    }

    // Always compute the set of months that have ANY interval — so client can
    // populate the month picker even before the user selects months.
    const allMonthKeysSet = new Set();
    intervals.forEach(iv => {
      const d = iv.date;
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      allMonthKeysSet.add(mk);
    });
    const allMonthKeys = [...allMonthKeysSet].sort();

    // Monthly per-axis bests — compute for requested months (or all if none specified)
    const monthsToCompute = (comparePeriod === 'monthly' && selectedMonths.length > 0)
      ? selectedMonths
      : (comparePeriod === 'monthly' ? allMonthKeys : []);

    for (const mk of monthsToCompute) {
      const [yr, mo] = mk.split('-').map(Number);
      const start = new Date(yr, mo - 1, 1).getTime();
      const end   = new Date(yr, mo,     0, 23, 59, 59, 999).getTime();
      const monthIntervals = intervals.filter(iv => {
        const t = iv.date.getTime();
        return t >= start && t <= end;
      });
      if (!monthIntervals.length) continue;
      monthlyMetrics[mk] = {};
      for (const axis of RUN_AXES) {
        const forAxis = monthIntervals.filter(iv =>
          iv.distM >= axis.minDist && (axis.maxDist === null || iv.distM <= axis.maxDist)
        );
        const b = bestInList(forAxis);
        monthlyMetrics[mk][axis.id] = b ? Math.round(b.pace) : null;
      }
    }

    return res.json({
      allTime,
      compare,
      allMonthKeys,
      monthlyMetrics: Object.keys(monthlyMetrics).length ? monthlyMetrics : undefined,
      trainingsCount: fitRuns.length + stravaRuns.length,
    });
  } catch (err) {
    console.error('[RunMetrics]', err);
    return res.status(500).json({ error: 'Failed to compute run metrics' });
  }
}

/**
 * Real time-in-intensity histogram for an exact date range, computed from
 * second-by-second streams (FIT records + cached Strava streams) — not from
 * one average value per activity. Used by the dashboard Intensity Distribution
 * chart so the curve reflects how long you actually spent at each power / pace.
 *
 * Query: startDate, endDate (ISO), sport ('cycling' | 'running'), athleteId?
 * Returns: { sport, binW, totalSec, bins: [{ w, seconds }] }
 *   • cycling → w = power bin centre (W), binW = 10
 *   • running → w = pace bin centre (sec/km), binW = 5
 */
async function getIntensityHistogram(req, res) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ error: 'User not authenticated' });

    const User = require('../models/UserModel');
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Resolve target athlete (mirror analyzeTrainingsByMonth's access rules).
    let targetAthleteId = String(userId);
    const athleteIdParam = req.query.athleteId;
    if (athleteIdParam && !['null', 'undefined', ''].includes(String(athleteIdParam).trim())) {
      const isCoachLike = ['coach', 'tester', 'testing', 'admin'].includes(user.role) || user.admin;
      if (isCoachLike) {
        if (String(athleteIdParam) === String(userId)) {
          targetAthleteId = String(userId);
        } else {
          const athlete = await User.findById(athleteIdParam).select('coachId coachIds').lean();
          if (!athlete) return res.status(404).json({ error: 'Athlete not found' });
          const coachIds = [
            ...(Array.isArray(athlete.coachIds) ? athlete.coachIds.map(String) : []),
            ...(athlete.coachId ? [String(athlete.coachId)] : []),
          ];
          if (!coachIds.includes(String(userId))) {
            return res.status(403).json({ error: 'This athlete does not belong to your team' });
          }
          targetAthleteId = String(athleteIdParam);
        }
      }
    }
    const athleteIdStr = String(targetAthleteId);

    const startDate = new Date(req.query.startDate);
    const endDate = new Date(req.query.endDate);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      return res.status(400).json({ error: 'Invalid or missing startDate/endDate' });
    }
    const sport = (req.query.sport === 'running' || req.query.sport === 'run') ? 'running' : 'cycling';
    const isBike = sport === 'cycling';
    const binW = isBike ? 10 : 5; // 10 W or 5 s/km

    const hist = new Map(); // bin start → seconds
    let totalSec = 0;
    const add = (metricVal, dt) => {
      if (!(dt > 0) || dt > 10) return;                 // ignore gaps / paused stretches
      if (metricVal == null || !isFinite(metricVal) || metricVal <= 0) return;
      const bin = Math.floor(metricVal / binW) * binW;
      hist.set(bin, (hist.get(bin) || 0) + dt);
      totalSec += dt;
    };
    // running: convert speed (m/s) → pace (sec/km); ignore near-stationary
    const speedToPace = (mps) => (mps > 0.3 ? 1000 / mps : null);

    // ── 1. FIT trainings (per-second records) ──────────────────────────────────
    const FitTraining = require('../models/fitTraining');
    const fits = await FitTraining.find({
      athleteId: athleteIdStr,
      sport,
      timestamp: { $gte: startDate, $lte: endDate },
      records: { $exists: true, $ne: [] },
    }).select('records').limit(300).lean();

    for (const t of fits) {
      const recs = Array.isArray(t.records) ? t.records : [];
      let prev = null;
      for (const r of recs) {
        const ts = r.timestamp ? new Date(r.timestamp).getTime() : null;
        let dt = 1;
        if (ts != null && prev != null) dt = (ts - prev) / 1000;
        if (ts != null) prev = ts;
        const metric = isBike ? Number(r.power) : speedToPace(Number(r.speed));
        add(metric, dt);
      }
    }

    // ── 2. Strava cached streams ───────────────────────────────────────────────
    const StravaActivity = require('../models/StravaActivity');
    const StravaStream = require('../models/StravaStream');
    const stravaSports = isBike
      ? ['Ride', 'VirtualRide', 'EBikeRide', 'GravelRide', 'MountainBikeRide']
      : ['Run', 'VirtualRun', 'TrailRun'];
    const acts = await StravaActivity.find({
      userId: athleteIdStr,
      sport: { $in: stravaSports },
      startDate: { $gte: startDate, $lte: endDate },
    }).select('stravaId').limit(300).lean();
    const ids = acts.map(a => a.stravaId);
    if (ids.length) {
      const streamDocs = await StravaStream.find({
        userId: athleteIdStr,
        stravaId: { $in: ids },
      }).select('streams packed').lean();
      for (const sd of streamDocs) {
        const s = sd.streams || {};
        const metricArr = isBike ? s.watts : s.velocity_smooth;
        const timeArr = s.time;
        if (!Array.isArray(metricArr)) continue;
        let prevT = null;
        for (let i = 0; i < metricArr.length; i += 1) {
          let dt = 1;
          if (Array.isArray(timeArr) && timeArr[i] != null) {
            if (prevT != null) dt = timeArr[i] - prevT;
            prevT = timeArr[i];
          }
          const metric = isBike ? Number(metricArr[i]) : speedToPace(Number(metricArr[i]));
          add(metric, dt);
        }
      }
    }

    const bins = Array.from(hist.entries())
      .map(([w, seconds]) => ({ w: w + binW / 2, seconds }))
      .sort((a, b) => a.w - b.w);

    return res.json({ sport, binW, totalSec, bins });
  } catch (e) {
    console.error('getIntensityHistogram error:', e);
    return res.status(500).json({ error: 'Failed to compute intensity histogram' });
  }
}

module.exports = {
  uploadFitFile,
  getFitTrainings,
  getFitTraining,
  updateLactate,
  updateFitTraining,
  deleteFitTraining,
  getAllTitles,
  createLap,
  getTrainingsWithLactate,
  analyzeTrainingsByMonth,
  getPowerMetrics,
  getRunMetrics,
  getIntensityHistogram,
};

