const User = require('../models/UserModel');
const mongoose = require('mongoose');
const { buildUserProfile, resolveActivityTss, dedupeActivitiesForLoad } = require('../utils/activityTss');
const { enrichProfileForTss } = require('../utils/inferThresholdsFromActivities');
const {
  fetchLoadSources,
  importedSessions,
  toLoadRows,
  trainingDurationSeconds,
  mapTrainingToLoad,
} = require('../utils/trainingLoadRows');
const { athleteNow } = require('../utils/athleteClock');

function localDateKey(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Calculate Fitness, Fatigue, and Form over time
 * Fitness builds up with training, Fatigue accumulates, Form = Fitness - Fatigue
 */
// Helper function to map sport to filter
function matchesSportFilter(sport, filter) {
  if (filter === 'all') return true;
  const sportLower = (sport || '').toLowerCase();
  if (filter === 'bike') {
    return sportLower === 'cycling' || sportLower.includes('ride') || sportLower.includes('bike') || sportLower.includes('cycl');
  }
  if (filter === 'run') {
    return sportLower === 'running' || sportLower.includes('run') || sportLower === 'run'
      || sportLower.includes('walk') || sportLower.includes('hike');
  }
  if (filter === 'swim') {
    return sportLower === 'swimming' || sportLower.includes('swim');
  }
  return true;
}

// Legacy alias — prefer resolveActivityTss from ../utils/activityTss
function calculateActivityTSS(activity, userProfile = null) {
  return resolveActivityTss(activity, userProfile);
}

/**
 * How many days of history every headline PMC read uses.
 *
 * CTL and ATL are exponential averages seeded at zero, and the loop starts at
 * the earliest activity inside the queried range — so the requested window
 * still sets how long the average has had to converge, and two callers asking
 * for different windows get different numbers for the same day. Every surface
 * that shows or acts on *today's* Form therefore asks for the same one: the
 * dashboard, the readiness card and the overreach alert must not disagree
 * about whether an athlete is at -31 or -47.
 */
const PMC_WINDOW_DAYS = 90;

async function calculateFormFitnessData(athleteId, days = 60, sportFilter = 'all') {
  try {
    console.log('calculateFormFitnessData called with athleteId:', athleteId, 'days:', days, 'sportFilter:', sportFilter);
    
    // Limit days to prevent excessive memory usage (max 180 days)
    const maxDays = 180;
    const effectiveDays = Math.min(days, maxDays);
    
    // Calculate date range. CTL has a 42-day time constant, so the EMA is
    // warmed up over 6x CTL_TC = 252 days of history before the displayed
    // window; with under 60 days of warmup the series was only ~76% converged
    // and the values drifted between views.
    //
    // The warmup runs from a point that does not depend on `days`. It used to
    // start 252 days before the *requested* window, so a caller asking for 7
    // days and one asking for 90 warmed up over different spans and came back
    // with different values for the same day — the dashboard's headline and
    // the chart under it read one engine at two window widths and disagreed by
    // seventeen points of Form. Every window now warms up over the same span,
    // which costs the widest query's worth of history on every call and buys
    // one answer for today.
    const WARMUP_DAYS = 252;
    const queryStartDate = new Date();
    queryStartDate.setDate(queryStartDate.getDate() - (maxDays + WARMUP_DAYS));
    queryStartDate.setHours(0, 0, 0, 0);
    
    // Get user profile for TSS calculation
    let user = null;
    try {
      user = await User.findById(athleteId);
    } catch (userError) {
      console.error('Error fetching user:', userError);
      // Try with ObjectId if athleteId is string
      try {
        const athleteIdObj = new mongoose.Types.ObjectId(athleteId);
        user = await User.findById(athleteIdObj);
      } catch (e) {
        console.error('Error fetching user with ObjectId:', e);
      }
    }
    
    const userProfile = buildUserProfile(user);

    // Load every source the calendar uses so CTL/ATL match displayed TSS.
    const sources = await fetchLoadSources(athleteId, { $gte: queryStartDate });
    // The athlete's today, not the server's: late evening in Denver is already
    // tomorrow in UTC, and an extra empty day costs a seventh of the fatigue.
    const today = athleteNow({ garmin: sources.garmin, timeZone: userProfile?.timeZone });
    today.setHours(23, 59, 59, 999);
    const effectiveProfile = enrichProfileForTss(userProfile, importedSessions(sources));
    const allActivities = toLoadRows(sources, effectiveProfile)
      .filter((row) => matchesSportFilter(row.sport, sportFilter));

    const dedupedActivities = dedupeActivitiesForLoad(allActivities);
    if (dedupedActivities.length < allActivities.length) {
      console.log(`[FormFitness] deduped ${allActivities.length - dedupedActivities.length} duplicate activities for athlete ${athleteId}`);
    }

    if (dedupedActivities.length === 0) {
      console.log('No activities found for athleteId:', athleteId);
      return [];
    }

    // Calculate Fitness, Fatigue, and Form over time
    // Use the queryStartDate as calculation start (we already limited queries to this date)
    // Find the earliest activity date from loaded data
    const earliestActivityDate = new Date(dedupedActivities[0].date);
    earliestActivityDate.setHours(0, 0, 0, 0);
    
    // Calculate start date: either (today - effectiveDays) or earliest activity, whichever is later
    const requestedStartDate = new Date(today);
    requestedStartDate.setDate(requestedStartDate.getDate() - effectiveDays);
    requestedStartDate.setHours(0, 0, 0, 0);
    
    // Start from earliest activity to ensure accurate calculation
    // But only show data from requestedStartDate onwards
    // The loop starts at the earliest activity the query returned — and the
    // query now reaches a fixed span back rather than one that moves with
    // `days`, which is what makes today's value the same whatever window asked
    // for it. It still starts earlier when the display window does, so a new
    // athlete's chart is not cut short.
    const calculationStartDate = earliestActivityDate < requestedStartDate
      ? earliestActivityDate
      : requestedStartDate;
    
    const displayStartDate = requestedStartDate;

    // Group activities by date for easier lookup
    const dailyTSS = {};
    dedupedActivities.forEach(activity => {
      const dateStr = localDateKey(activity.date);
      if (!dateStr) return;
      if (!dailyTSS[dateStr]) {
        dailyTSS[dateStr] = 0;
      }
      dailyTSS[dateStr] += activity.tss || 0;
    });

    const data = [];

    // TrainingPeaks-like model:
    // - CTL (Fitness): exponential moving average of daily TSS with time constant 42 days
    // - ATL (Fatigue): exponential moving average of daily TSS with time constant 7 days
    // - TSB (Form): yesterday's CTL - yesterday's ATL (i.e., before applying today's TSS)
    const CTL_TC = 42;
    const ATL_TC = 7;
    const alphaCTL = 1 / CTL_TC;
    const alphaATL = 1 / ATL_TC;

    let ctl = 0;
    let atl = 0;

    // Calculate from earliest activity to ensure accurate CTL/ATL values
    // Use a more memory-efficient approach: calculate in batches and clear intermediate data
    const daysToCalculate = Math.ceil((today - calculationStartDate) / (1000 * 60 * 60 * 24));
    
    // If calculating more than 200 days, suggest garbage collection periodically
    if (daysToCalculate > 200 && global.gc) {
      // Force garbage collection every 100 days if available
      let gcCounter = 0;
      for (let d = new Date(calculationStartDate); d <= today; d.setDate(d.getDate() + 1)) {
        const dateStr = localDateKey(d);
        const tssToday = dailyTSS[dateStr] || 0; // rest days are 0

        // Form for this day is yesterday's balance (before updating today)
        const form = ctl - atl;

        // Update CTL/ATL with today's TSS (EMA)
        ctl = ctl + alphaCTL * (tssToday - ctl);
        atl = atl + alphaATL * (tssToday - atl);

        // Debug logging for today's values
        if (dateStr === localDateKey(today)) {
          console.log(`[Fitness/Fatigue Debug TP] Date: ${dateStr}`);
          console.log(`  TSS: ${tssToday}`);
          console.log(`  CTL(Fitness): ${ctl.toFixed(1)}`);
          console.log(`  ATL(Fatigue): ${atl.toFixed(1)}`);
          console.log(`  TSB(Form): ${form.toFixed(1)} (yesterday CTL-ATL)`);
        }

        if (d >= displayStartDate) {
          data.push({
            date: dateStr,
            dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
            Fitness: Math.round(ctl),
            Form: Math.round(form),
            Fatigue: Math.round(atl),
            TSS: Math.round(tssToday)
          });
        }

        // Suggest GC every 100 days
        gcCounter++;
        if (gcCounter % 100 === 0 && global.gc) {
          global.gc();
        }
      }
    } else {
      // Normal calculation for smaller date ranges
      for (let d = new Date(calculationStartDate); d <= today; d.setDate(d.getDate() + 1)) {
        const dateStr = localDateKey(d);
        const tssToday = dailyTSS[dateStr] || 0; // rest days are 0

        // Form for this day is yesterday's balance (before updating today)
        const form = ctl - atl;

        // Update CTL/ATL with today's TSS (EMA)
        ctl = ctl + alphaCTL * (tssToday - ctl);
        atl = atl + alphaATL * (tssToday - atl);

        // Debug logging for today's values
        if (dateStr === localDateKey(today)) {
          console.log(`[Fitness/Fatigue Debug TP] Date: ${dateStr}`);
          console.log(`  TSS: ${tssToday}`);
          console.log(`  CTL(Fitness): ${ctl.toFixed(1)}`);
          console.log(`  ATL(Fatigue): ${atl.toFixed(1)}`);
          console.log(`  TSB(Form): ${form.toFixed(1)} (yesterday CTL-ATL)`);
        }

        if (d >= displayStartDate) {
          data.push({
            date: dateStr,
            dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
            Fitness: Math.round(ctl),
            Form: Math.round(form),
            Fatigue: Math.round(atl),
            TSS: Math.round(tssToday)
          });
        }
      }
    }

    // Clear dailyTSS object to free memory before returning
    Object.keys(dailyTSS).forEach(key => delete dailyTSS[key]);
    
    console.log('calculateFormFitnessData returning', data.length, 'data points');
    return data;
  } catch (error) {
    console.error('Error calculating form fitness data:', error);
    console.error('Error stack:', error.stack);
    throw error;
  }
}

/**
 * Calculate today's metrics (Fitness, Fatigue, Form)
 */
async function calculateTodayMetrics(athleteId) {
  try {
    const data = await calculateFormFitnessData(athleteId, PMC_WINDOW_DAYS);
    
    if (data.length === 0) {
      return {
        fitness: 0,
        fatigue: 0,
        form: 0,
        fitnessChange: 0,
        fatigueChange: 0,
        formChange: 0
      };
    }

    const today = data[data.length - 1];
    const yesterday = data.length > 1 ? data[data.length - 2] : today;

    return {
      fitness: today.Fitness,
      fatigue: today.Fatigue,
      form: today.Form,
      fitnessChange: today.Fitness - yesterday.Fitness,
      fatigueChange: today.Fatigue - yesterday.Fatigue,
      formChange: today.Form - yesterday.Form
    };
  } catch (error) {
    console.error('Error calculating today metrics:', error);
    throw error;
  }
}

/**
 * Calculate training status based on weekly training load
 */
async function calculateTrainingStatus(athleteId) {
  try {
    console.log('calculateTrainingStatus called with athleteId:', athleteId);
    
    // Get user profile for TSS calculation
    let user = null;
    try {
      if (mongoose.Types.ObjectId.isValid(athleteId)) {
        user = await User.findById(athleteId);
      } else {
        user = await User.findById(String(athleteId));
      }
    } catch (userError) {
      console.error('Error fetching user:', userError);
    }
    
    const userProfile = buildUserProfile(user);

    // A day of slack, because the window below runs on the athlete's clock.
    const fourWeeksAgo = new Date();
    fourWeeksAgo.setDate(fourWeeksAgo.getDate() - 29);

    const sources = await fetchLoadSources(athleteId, { $gte: fourWeeksAgo });
    const today = athleteNow({ garmin: sources.garmin, timeZone: userProfile?.timeZone });
    const allActivities = toLoadRows(sources, enrichProfileForTss(userProfile, importedSessions(sources)));

    const dedupedActivities = dedupeActivitiesForLoad(allActivities);

    // Calculate weekly TSS for last 4 weeks
    const weeklyTSSArray = [];
    for (let i = 0; i < 4; i++) {
      const weekStart = new Date(today);
      weekStart.setDate(weekStart.getDate() - (i + 1) * 7);
      const weekEnd = new Date(today);
      weekEnd.setDate(weekEnd.getDate() - i * 7);
      
      const weekTSS = dedupedActivities
        .filter(a => {
          const activityDate = new Date(a.date);
          return activityDate >= weekStart && activityDate < weekEnd;
        })
        .reduce((sum, a) => sum + (a.tss || 0), 0);
      
      if (weekTSS > 0 || i === 0) {
        weeklyTSSArray.push(weekTSS);
      }
    }

    // Current week TSS
    const currentWeekTSS = weeklyTSSArray[0] || 0;

    // Calculate average TSS from last 4 weeks (excluding current week)
    const pastWeeksTSS = weeklyTSSArray.slice(1).filter(tss => tss > 0);
    const averageTSS = pastWeeksTSS.length > 0
      ? pastWeeksTSS.reduce((sum, tss) => sum + tss, 0) / pastWeeksTSS.length
      : currentWeekTSS;

    const optimalMin = averageTSS * 0.8;
    const optimalMax = averageTSS * 1.2;

    // Determine status
    let status = 'Maintaining';
    let statusColor = 'bg-blue-500';
    let statusText = 'Maintaining';

    if (currentWeekTSS > optimalMax * 1.3) {
      status = 'Overreaching';
      statusColor = 'bg-red-500';
      statusText = 'Overreaching';
    } else if (currentWeekTSS >= optimalMin && currentWeekTSS <= optimalMax) {
      status = 'Productive';
      statusColor = 'bg-green-500';
      statusText = 'Productive';
    } else if (currentWeekTSS >= optimalMin * 0.5 && currentWeekTSS < optimalMin) {
      status = 'Maintaining';
      statusColor = 'bg-blue-500';
      statusText = 'Maintaining';
    } else if (currentWeekTSS > 0 && currentWeekTSS < optimalMin * 0.5) {
      status = 'Recovery';
      statusColor = 'bg-orange-500';
      statusText = 'Recovery';
    } else if (currentWeekTSS === 0) {
      status = 'Detraining';
      statusColor = 'bg-gray-800';
      statusText = 'Detraining';
    }

    return {
      status,
      statusText,
      statusColor,
      weeklyTSS: currentWeekTSS,
      optimalMin: Math.round(optimalMin),
      optimalMax: Math.round(optimalMax)
    };
  } catch (error) {
    console.error('Error calculating training status:', error);
    throw error;
  }
}

function localWeekStartKey(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return localDateKey(d);
}

/**
 * Calculate weekly training load
 */
async function calculateWeeklyTrainingLoad(athleteId, months = 3, sportFilter = 'all') {
  try {
    console.log('calculateWeeklyTrainingLoad called with athleteId:', athleteId, 'months:', months, 'sportFilter:', sportFilter);

    let user = null;
    try {
      if (mongoose.Types.ObjectId.isValid(athleteId)) {
        user = await User.findById(athleteId);
      } else {
        user = await User.findById(String(athleteId));
      }
    } catch (userError) {
      console.error('Error fetching user:', userError);
    }

    const userProfile = buildUserProfile(user);

    const today = new Date();
    today.setHours(23, 59, 59, 999);
    const startDate = new Date(today);
    startDate.setMonth(startDate.getMonth() - months);
    startDate.setHours(0, 0, 0, 0);

    const sources = await fetchLoadSources(athleteId, { $gte: startDate });
    const effectiveProfile = enrichProfileForTss(userProfile, importedSessions(sources));
    const allActivities = toLoadRows(sources, effectiveProfile)
      .filter((row) => matchesSportFilter(row.sport, sportFilter));

    const dedupedActivities = dedupeActivitiesForLoad(allActivities);

    const weeklyData = {};

    dedupedActivities.forEach((activity) => {
      const activityDate = new Date(activity.date);
      if (Number.isNaN(activityDate.getTime()) || activityDate < startDate) return;

      const weekKey = localWeekStartKey(activityDate);
      if (!weekKey) return;

      if (!weeklyData[weekKey]) {
        const ws = new Date(`${weekKey}T12:00:00`);
        weeklyData[weekKey] = {
          weekStart: weekKey,
          weekLabel: ws.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          tss: 0,
        };
      }

      weeklyData[weekKey].tss += activity.tss || 0;
    });

    const data = Object.values(weeklyData).sort(
      (a, b) => a.weekStart.localeCompare(b.weekStart),
    );

    const calculateOptimalLoad = (index) => {
      if (index < 3) return Math.round(data[index]?.tss || 0);
      const last4Weeks = data.slice(Math.max(0, index - 3), index + 1);
      const avgTSS = last4Weeks.reduce((sum, w) => sum + (w.tss || 0), 0) / last4Weeks.length;
      return Math.round(avgTSS || 0);
    };

    return {
      data: data.map((week, index) => ({
        ...week,
        weekLabel: week.weekLabel || '',
        trainingLoad: Math.round(week.tss || 0),
        optimalLoad: calculateOptimalLoad(index),
      })),
    };
  } catch (error) {
    console.error('Error calculating weekly training load:', error);
    throw error;
  }
}

module.exports = {
  calculateFormFitnessData,
  calculateTodayMetrics,
  calculateTrainingStatus,
  calculateWeeklyTrainingLoad,
  // Exported so the load mapping can be tested without a database.
  trainingDurationSeconds,
  mapTrainingToLoad,
  PMC_WINDOW_DAYS,
};


