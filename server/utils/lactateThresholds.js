/**
 * Lactate thresholds calculation (server-side port of client Testing-page/DataTable.jsx logic)
 * - No React/UI
 * - Focuses on deterministic threshold values for reports/emails
 */

const { analyzeLactateTest, lowestBikeWatts, withShortenedLastLevel } = require('./lactateThresholdEngine');

// Linear interpolation helper
function interpolate(x0, y0, x1, y1, targetY) {
  if (y1 === y0) return x0;
  return x0 + ((targetY - y0) * (x1 - x0)) / (y1 - y0);
}

function filterOutliersAndCreateMonotonic(points, isPaceSport = false) {
  if (!points || points.length < 2) return points;

  const sortedPoints = [...points].sort((a, b) => {
    if (isPaceSport) return b.power - a.power; // pace: slower->faster (sec desc)
    return a.power - b.power; // bike: low->high
  });

  const filtered = [sortedPoints[0]];
  for (let i = 1; i < sortedPoints.length; i++) {
    const prev = filtered[filtered.length - 1];
    const curr = sortedPoints[i];

    const intensityDiff = isPaceSport
      ? (prev.power - curr.power) / (prev.power || 1)
      : (curr.power - prev.power) / (prev.power || 1);

    const lactateDiff = (Number(curr.lactate) || 0) - (Number(prev.lactate) || 0);

    // Drop obvious outlier drops (see client logic)
    if (lactateDiff < -0.5 && Math.abs(intensityDiff) < 0.1) continue;
    filtered.push(curr);
  }

  return filtered;
}

function calculateDmax(points, isPaceSport = false) {
  if (!points || points.length < 3) return null;

  const filteredPoints = filterOutliersAndCreateMonotonic(points, isPaceSport);
  const sortedPoints = (filteredPoints && filteredPoints.length >= 3)
    ? filteredPoints
    : [...points].sort((a, b) => (isPaceSport ? (b.power - a.power) : (a.power - b.power)));

  const firstPoint = sortedPoints[0];
  const lastPoint = sortedPoints[sortedPoints.length - 1];
  if ((Number(firstPoint.power) || 0) === (Number(lastPoint.power) || 0)) return null;

  const slope = ((Number(lastPoint.lactate) || 0) - (Number(firstPoint.lactate) || 0)) /
    ((Number(lastPoint.power) || 0) - (Number(firstPoint.power) || 0));
  const intercept = (Number(firstPoint.lactate) || 0) - slope * (Number(firstPoint.power) || 0);

  let maxDistance = 0;
  let dmaxPoint = null;
  for (let i = 1; i < sortedPoints.length - 1; i++) {
    const p = sortedPoints[i];
    const x = Number(p.power) || 0;
    const y = Number(p.lactate) || 0;
    const distance = Math.abs(y - (slope * x + intercept)) / Math.sqrt(1 + slope * slope);
    if (distance > maxDistance) {
      maxDistance = distance;
      dmaxPoint = p;
    }
  }

  if (!dmaxPoint && sortedPoints.length >= 2) {
    dmaxPoint = sortedPoints[Math.floor(sortedPoints.length / 2)];
  }

  return dmaxPoint;
}

function calculateIAT(points) {
  if (!points || points.length < 3) return null;
  const sortedPoints = [...points].sort((a, b) => (a.power - b.power));

  let maxIncrease = 0;
  let iatPoint = null;
  for (let i = 1; i < sortedPoints.length; i++) {
    const dp = (Number(sortedPoints[i].power) || 0) - (Number(sortedPoints[i - 1].power) || 0);
    if (dp === 0) continue;
    const dl = (Number(sortedPoints[i].lactate) || 0) - (Number(sortedPoints[i - 1].lactate) || 0);
    const increase = dl / dp;
    if (increase > maxIncrease) {
      maxIncrease = increase;
      iatPoint = sortedPoints[i];
    }
  }
  return iatPoint;
}

function calculateDerivatives(points) {
  if (!points || points.length < 3) return { firstDerivative: [], secondDerivative: [] };

  const firstDerivative = [];
  const secondDerivative = [];

  for (let i = 1; i < points.length - 1; i++) {
    const dp = (Number(points[i + 1].power) || 0) - (Number(points[i - 1].power) || 0);
    if (dp === 0) continue;
    const d1 = ((Number(points[i + 1].lactate) || 0) - (Number(points[i - 1].lactate) || 0)) / dp;
    firstDerivative.push({ power: points[i].power, value: d1 });
  }

  for (let i = 0; i < firstDerivative.length - 1; i++) {
    const dp = (Number(firstDerivative[i + 1].power) || 0) - (Number(firstDerivative[i].power) || 0);
    if (dp === 0) continue;
    const d2 = (firstDerivative[i + 1].value - firstDerivative[i].value) / dp;
    secondDerivative.push({ power: firstDerivative[i].power, value: d2 });
  }

  return { firstDerivative, secondDerivative };
}

function calculateLogLogThreshold(results) {
  if (!results || results.length < 3) return null;
  try {
    const logData = results.map(r => ({
      logPower: Math.log(Number(r.power) || 0.000001),
      logLactate: Math.log(Number(r.lactate) || 0.000001),
      originalPoint: r
    }));

    let maxDeltaSlope = -Infinity;
    let breakpointIndex = 0;
    for (let i = 1; i < logData.length - 1; i++) {
      const slopeBefore = (logData[i].logLactate - logData[i - 1].logLactate) /
        (logData[i].logPower - logData[i - 1].logPower || 1e-9);
      const slopeAfter = (logData[i + 1].logLactate - logData[i].logLactate) /
        (logData[i + 1].logPower - logData[i].logPower || 1e-9);
      const deltaSlope = slopeAfter - slopeBefore;
      if (deltaSlope > maxDeltaSlope) {
        maxDeltaSlope = deltaSlope;
        breakpointIndex = i;
      }
    }
    return logData[breakpointIndex]?.originalPoint || null;
  } catch {
    return null;
  }
}

function findLactateThresholds(results, baseLactate, sport = 'bike') {
  if (!results || results.length < 3) {
    return { ltp1: null, ltp2: null, ltp1Point: null, ltp2Point: null };
  }

  const isPaceSport = sport === 'run' || sport === 'swim';
  const effectiveBaseLactate = Number(baseLactate) || 1.0;

  let ltp2Point = calculateDmax(results, isPaceSport);
  if (!ltp2Point) return { ltp1: null, ltp2: null, ltp1Point: null, ltp2Point: null };

  // LTP1 heuristic from client (after lactate minimum)
  const sortedForLTP1 = [...results].sort((a, b) => (isPaceSport ? (b.power - a.power) : (a.power - b.power)));
  let minLactate = Infinity;
  let minIdx = -1;
  for (let i = 0; i < sortedForLTP1.length; i++) {
    const la = Number(sortedForLTP1[i].lactate);
    if (!Number.isFinite(la)) continue;
    if (la < minLactate) {
      minLactate = la;
      minIdx = i;
    }
  }

  let ltp1Point = null;
  for (let i = Math.max(0, minIdx + 1); i < sortedForLTP1.length; i++) {
    const p = sortedForLTP1[i];
    if ((Number(p.lactate) || 0) >= effectiveBaseLactate * 0.9) {
      let stable = true;
      for (let j = i + 1; j < Math.min(i + 3, sortedForLTP1.length); j++) {
        if ((Number(sortedForLTP1[j].lactate) || 0) < (Number(p.lactate) || 0) - 0.3) {
          stable = false;
          break;
        }
      }
      if (stable) {
        ltp1Point = p;
        break;
      }
    }
  }

  if (!ltp1Point) {
    const { secondDerivative } = calculateDerivatives(results);
    const cand = secondDerivative.find(d => d.value > 0.0005);
    if (cand) {
      const match = results.find(r => Math.abs((Number(r.power) || 0) - (Number(cand.power) || 0)) < 0.1) || results[0];
      return { ltp1: Number(cand.power) || null, ltp2: Number(ltp2Point.power) || null, ltp1Point: match, ltp2Point };
    }
    ltp1Point = results[0];
  }

  // Validate ordering / swap if needed (same as client)
  if (isPaceSport) {
    if ((Number(ltp1Point.power) || 0) <= (Number(ltp2Point.power) || 0)) {
      return {
        ltp1: Number(ltp2Point.power) || null,
        ltp2: Number(ltp1Point.power) || null,
        ltp1Point: ltp2Point,
        ltp2Point: ltp1Point
      };
    }
  } else {
    if ((Number(ltp1Point.power) || 0) >= (Number(ltp2Point.power) || 0)) {
      return {
        ltp1: Number(ltp2Point.power) || null,
        ltp2: Number(ltp1Point.power) || null,
        ltp1Point: ltp2Point,
        ltp2Point: ltp1Point
      };
    }
  }

  return {
    ltp1: Number(ltp1Point.power) || null,
    ltp2: Number(ltp2Point.power) || null,
    ltp1Point,
    ltp2Point
  };
}

function parseNum(val) {
  if (val == null) return NaN;
  const s = String(val).trim().replace(',', '.');
  return Number(s);
}

function interpolateHR(x, sortedResults, sport) {
  const isPace = sport === 'run' || sport === 'swim';
  for (let i = 0; i < sortedResults.length - 1; i++) {
    const a = Number(sortedResults[i].power);
    const b = Number(sortedResults[i + 1].power);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (x >= lo && x <= hi && a !== b) {
      const hrA = sortedResults[i].heartRate != null ? Number(sortedResults[i].heartRate) : null;
      const hrB = sortedResults[i + 1].heartRate != null ? Number(sortedResults[i + 1].heartRate) : null;
      if (hrA != null && hrB != null && Number.isFinite(hrA) && Number.isFinite(hrB)) {
        return hrA + (hrB - hrA) * (x - a) / (b - a);
      }
      if (hrA != null && Number.isFinite(hrA)) return hrA;
      if (hrB != null && Number.isFinite(hrB)) return hrB;
    }
  }
  const nearest = sortedResults.reduce((best, r) =>
    Math.abs(Number(r.power) - x) < Math.abs(Number(best.power) - x) ? r : best
  );
  return nearest.heartRate != null && Number.isFinite(Number(nearest.heartRate)) ? Number(nearest.heartRate) : null;
}

function calculateThresholds(testData) {
  const baseLactate = Number(testData?.baseLactate) || 0;
  const sport = testData?.sport || 'bike';
  const isPaceSport = sport === 'run' || sport === 'swim';
  const resultsRaw = withShortenedLastLevel(testData);
  const lowestWatts = lowestBikeWatts(resultsRaw);

  let validResults = resultsRaw
    .map(r => {
      const power = parseNum(r.power);
      const lactate = parseNum(r.lactate);
      const heartRate = parseNum(r.heartRate);
      return {
        power,
        heartRate: Number.isFinite(heartRate) ? heartRate : null,
        lactate,
        glucose: parseNum(r.glucose),
        RPE: parseNum(r.RPE),
        interval: parseNum(r.interval)
      };
    })
    .filter(r => {
      if (!Number.isFinite(r.power) || !Number.isFinite(r.lactate)) return false;
      if (isPaceSport) {
        if (r.power <= 0 || r.power < 60) return false;
      } else {
        if (r.power <= 0 || r.power < lowestWatts) return false;
      }
      if (r.lactate <= 0 || r.lactate > 20) return false;
      return true;
    });

  // The engine reads every stage the athlete measured (its isotonic step
  // pools a dip instead of deleting it, and a final all-out stage is data);
  // the pruning below is for the method table, which interpolates raw stages.
  const stagesForEngine = validResults.map((r) => ({ power: r.power, lactate: r.lactate, heartRate: r.heartRate }));

  // Filter unrealistic lactate spikes (matching client logic): a reading over
  // 10 mmol/L that drops by more than 3 on the very next stage is a bad
  // sample. A jump from the previous stage on its own is not — 4.7 → 10.5
  // is what the last stage of a test looks like.
  if (validResults.length > 2) {
    const sortedByPower = [...validResults].sort((a, b) =>
      isPaceSport ? (b.power - a.power) : (a.power - b.power)
    );
    const filteredResults = [];
    for (let i = 0; i < sortedByPower.length; i++) {
      const currentLactate = sortedByPower[i].lactate;
      if (currentLactate > 10 && i < sortedByPower.length - 1) {
        const nextLactate = sortedByPower[i + 1].lactate;
        if (currentLactate - nextLactate > 3) continue;
      }
      filteredResults.push(sortedByPower[i]);
    }
    const filteredIds = new Set(filteredResults.map(r => `${r.power}_${r.lactate}`));
    validResults = validResults.filter(r => filteredIds.has(`${r.power}_${r.lactate}`));
  }

  if (validResults.length < 3) return { heartRates: {}, lactates: {} };

  const sortedResults = [...validResults].sort((a, b) =>
    isPaceSport ? (b.power - a.power) : (a.power - b.power)
  );

  const thresholds = { heartRates: {}, lactates: {} };

  const logLog = calculateLogLogThreshold(sortedResults);
  if (logLog) {
    thresholds['Log-log'] = logLog.power;
    thresholds.heartRates['Log-log'] = logLog.heartRate;
    thresholds.lactates['Log-log'] = logLog.lactate;
  }

  const iat = calculateIAT(sortedResults);
  if (iat) {
    thresholds['IAT'] = iat.power;
    thresholds.heartRates['IAT'] = iat.heartRate;
    thresholds.lactates['IAT'] = iat.lactate;
  }

  const { ltp1, ltp2, ltp1Point, ltp2Point } = findLactateThresholds(sortedResults, baseLactate, sport);

  if (ltp1Point && ltp1Point.lactate != null && ltp2Point && ltp2Point.lactate != null) {
    let finalLtp1 = ltp1;
    let finalLtp2 = ltp2;
    let finalLtp1Lactate = ltp1Point.lactate;
    let finalLtp2Lactate = ltp2Point.lactate;
    let finalLtp1HR = ltp1Point.heartRate || null;
    let finalLtp2HR = ltp2Point.heartRate || null;

    // Ensure LT1 has lower lactate than LT2 (matching client validation)
    if (finalLtp1Lactate > finalLtp2Lactate) {
      finalLtp1 = ltp2;
      finalLtp2 = ltp1;
      finalLtp1Lactate = ltp2Point.lactate;
      finalLtp2Lactate = ltp1Point.lactate;
      finalLtp1HR = ltp2Point.heartRate || null;
      finalLtp2HR = ltp1Point.heartRate || null;
    }

    thresholds['LTP1'] = finalLtp1;
    thresholds.heartRates['LTP1'] = finalLtp1HR;
    thresholds.lactates['LTP1'] = finalLtp1Lactate;

    thresholds['LTP2'] = finalLtp2;
    thresholds.heartRates['LTP2'] = finalLtp2HR;
    thresholds.lactates['LTP2'] = finalLtp2Lactate;
  } else {
    if (ltp1 && ltp1Point) {
      thresholds['LTP1'] = ltp1;
      thresholds.heartRates['LTP1'] = ltp1Point.heartRate || null;
      thresholds.lactates['LTP1'] = ltp1Point.lactate || null;
    }
    if (ltp2 && ltp2Point) {
      thresholds['LTP2'] = ltp2;
      thresholds.heartRates['LTP2'] = ltp2Point.heartRate || null;
      thresholds.lactates['LTP2'] = ltp2Point.lactate || null;
    }
  }

  const effectiveBase = baseLactate || 1.0;
  const targets = [
    2.0, 2.5, 3.0, 3.5,
    effectiveBase + 0.5, effectiveBase + 1.0, effectiveBase + 1.5
  ];
  const keys = [
    'OBLA 2.0', 'OBLA 2.5', 'OBLA 3.0', 'OBLA 3.5',
    'Bsln + 0.5', 'Bsln + 1.0', 'Bsln + 1.5'
  ];

  for (let i = 1; i < sortedResults.length; i++) {
    const prev = sortedResults[i - 1];
    const curr = sortedResults[i];
    for (let t = 0; t < targets.length; t++) {
      const target = targets[t];
      if ((Number(prev.lactate) || 0) <= target && (Number(curr.lactate) || 0) >= target) {
        const key = keys[t];
        thresholds[key] = interpolate(prev.power, prev.lactate, curr.power, curr.lactate, target);
        thresholds.heartRates[key] = interpolate(prev.heartRate, prev.lactate, curr.heartRate, curr.lactate, target);
        thresholds.lactates[key] = target;
      }
    }
  }

  // HR interpolation fallback for LTP1 (matching client DataTable.jsx)
  if (thresholds['LTP1'] && !thresholds.heartRates['LTP1']) {
    const hrVal = interpolateHR(thresholds['LTP1'], sortedResults, sport);
    if (hrVal != null) thresholds.heartRates['LTP1'] = hrVal;
  }

  // HR interpolation fallback for LTP2
  if (thresholds['LTP2'] && !thresholds.heartRates['LTP2']) {
    const hrVal = interpolateHR(thresholds['LTP2'], sortedResults, sport);
    if (hrVal != null) thresholds.heartRates['LTP2'] = hrVal;
  }

  // Pace: pokud jsou LT1 a LT2 příliš blízko v sekundách tempa, posunout LT1 na nižší laktát (soulad s client DataTable)
  const MIN_LT2_LT1_GAP_PACE_SEC = 22;
  const MIN_LTP1_LA_PACE = 1.5;
  const MAX_LTP1_LA_PACE = 2.5;
  if (isPaceSport && thresholds['LTP1'] != null && thresholds['LTP2'] != null) {
    const gapPace = thresholds['LTP1'] - thresholds['LTP2'];
    if (gapPace < MIN_LT2_LT1_GAP_PACE_SEC) {
      const tryLas = [1.85, 1.9, 1.95, 2.0, 2.05, 2.1];
      let fixed = false;
      for (const targetLa of tryLas) {
        if (targetLa < MIN_LTP1_LA_PACE || targetLa > MAX_LTP1_LA_PACE) continue;
        let pAt = null;
        for (let i = 0; i < sortedResults.length - 1; i++) {
          const la = Number(sortedResults[i].lactate);
          const lb = Number(sortedResults[i + 1].lactate);
          const pa = Number(sortedResults[i].power);
          const pb = Number(sortedResults[i + 1].power);
          if (!Number.isFinite(la) || !Number.isFinite(lb) || !Number.isFinite(pa) || !Number.isFinite(pb)) continue;
          if ((la <= targetLa && lb >= targetLa) || (la >= targetLa && lb <= targetLa)) {
            pAt = interpolate(pa, la, pb, lb, targetLa);
            break;
          }
        }
        if (pAt != null && Number.isFinite(pAt) && pAt > thresholds['LTP2'] + MIN_LT2_LT1_GAP_PACE_SEC) {
          thresholds['LTP1'] = pAt;
          thresholds.lactates['LTP1'] = targetLa;
          thresholds.heartRates['LTP1'] = interpolateHR(pAt, sortedResults, sport);
          fixed = true;
          break;
        }
      }
      if (!fixed && logLog && Number.isFinite(Number(logLog.power)) && Number.isFinite(Number(logLog.lactate))) {
        const p = Number(logLog.power);
        const la = Number(logLog.lactate);
        if (la >= MIN_LTP1_LA_PACE && la <= MAX_LTP1_LA_PACE && p > thresholds['LTP2'] + MIN_LT2_LT1_GAP_PACE_SEC) {
          thresholds['LTP1'] = p;
          thresholds.lactates['LTP1'] = la;
          thresholds.heartRates['LTP1'] =
            logLog.heartRate != null && Number.isFinite(Number(logLog.heartRate))
              ? Number(logLog.heartRate)
              : interpolateHR(p, sortedResults, sport);
        }
      }
    }
  }

  // Bike: pokud je LTP2 příliš blízko LTP1 nebo s příliš nízkým laktátem, použít OBLA 3.5
  const MIN_LTP2_LACTATE = 2.5;
  const MIN_LT2_LT1_GAP_W = 25;
  if (sport === 'bike' && thresholds['LTP1'] != null && thresholds['LTP2'] != null) {
    const ltp2La = thresholds.lactates?.['LTP2'];
    const gap = thresholds['LTP2'] - thresholds['LTP1'];
    if ((ltp2La != null && ltp2La < MIN_LTP2_LACTATE) || gap < MIN_LT2_LT1_GAP_W) {
      const obla35 = thresholds['OBLA 3.5'];
      if (obla35 != null && obla35 > thresholds['LTP1'] + MIN_LT2_LT1_GAP_W) {
        thresholds['LTP2'] = obla35;
        thresholds.heartRates['LTP2'] = thresholds.heartRates['OBLA 3.5'] ?? thresholds.heartRates['LTP2'];
        thresholds.lactates['LTP2'] = 3.5;
      }
    }
  }

  // The thresholds themselves come from the shared engine (the generated
  // copy of client/src/utils/lactateThresholdEngine.js), so a report e-mail
  // and the calculator name the same LT1 and LT2. Everything above still
  // fills the method table and stands in when the engine has nothing to
  // read (fewer than three usable stages, lactate falling with intensity).
  const engine = analyzeLactateTest({ sport, stages: stagesForEngine, baseLactate });
  if (engine) {
    thresholds['LTP1'] = engine.lt1.value;
    thresholds.lactates['LTP1'] = engine.lt1.lactate;
    thresholds.heartRates['LTP1'] = engine.lt1.heartRate;
    thresholds['LTP2'] = engine.lt2.value;
    thresholds.lactates['LTP2'] = engine.lt2.lactate;
    thresholds.heartRates['LTP2'] = engine.lt2.heartRate;
    thresholds.confidence = engine.confidence;
    thresholds.engine = { notes: engine.notes, heartRateCurve: engine.heartRateCurve };
    delete thresholds['LTRatio'];
    if (Number.isFinite(engine.ratio) && engine.ratio >= 1.03 && engine.ratio <= (isPaceSport ? 2.5 : 1.5)) {
      thresholds['LTRatio'] = engine.ratio.toFixed(2);
    }
  } else {
    if (thresholds['LTP1'] && thresholds['LTP2'] && thresholds['LTP1'] > 0 && thresholds['LTP2'] > 0) {
      const ratio = isPaceSport
        ? (thresholds['LTP1'] / thresholds['LTP2'])
        : (thresholds['LTP2'] / thresholds['LTP1']);
      if (Number.isFinite(ratio) && ratio >= 1.05 && ratio <= (isPaceSport ? 2.5 : 1.5)) {
        thresholds['LTRatio'] = ratio.toFixed(2);
      }
    }
    applyLt2UpperGuard(thresholds, sortedResults, isPaceSport);
  }

  // Manual override: if coach/athlete pinned LT1 or LT2, apply over auto-calculation
  const ovr = testData?.thresholdOverrides;
  if (ovr) {
    if (ovr.LTP1 != null && Number.isFinite(Number(ovr.LTP1))) thresholds['LTP1'] = Number(ovr.LTP1);
    if (ovr.LTP2 != null && Number.isFinite(Number(ovr.LTP2))) thresholds['LTP2'] = Number(ovr.LTP2);
  }

  return thresholds;
}

/** Below this gap LT2 has collapsed onto LT1 and the replacement is not an improvement. */
const MIN_LT2_LT1_GAP_W = 25;
const MIN_LT2_LT1_GAP_PACE_SEC = 10;
/** Raw lactate above this at LT2 means the curve was smoothed past the threshold. */
const LT2_RAW_CAP = 5.0;
const LT2_RAW_TARGET = 4.0;

/** Measured lactate at an intensity, interpolated between the stages either side. */
function rawLactateAt(sortedResults, P) {
  if (!Number.isFinite(P)) return null;
  const pairs = (sortedResults || [])
    .map((r) => ({ p: Number(r.power), l: Number(r.lactate) }))
    .filter((x) => Number.isFinite(x.p) && Number.isFinite(x.l))
    .sort((a, b) => a.p - b.p);
  if (!pairs.length) return null;
  for (let i = 0; i < pairs.length - 1; i += 1) {
    const a = pairs[i];
    const b = pairs[i + 1];
    if (P >= a.p && P <= b.p && b.p !== a.p) {
      return a.l + ((b.l - a.l) * (P - a.p)) / (b.p - a.p);
    }
  }
  if (P <= pairs[0].p) return pairs[0].l;
  if (P >= pairs[pairs.length - 1].p) return pairs[pairs.length - 1].l;
  return null;
}

/** The intensity at which the measured curve crosses a lactate value. */
function intensityAtRawLactate(sortedResults, targetLa) {
  const pairs = (sortedResults || [])
    .map((r) => ({ p: Number(r.power), l: Number(r.lactate) }))
    .filter((x) => Number.isFinite(x.p) && Number.isFinite(x.l))
    .sort((a, b) => a.p - b.p);
  for (let i = 0; i < pairs.length - 1; i += 1) {
    const a = pairs[i];
    const b = pairs[i + 1];
    if ((targetLa >= a.l && targetLa <= b.l) || (targetLa >= b.l && targetLa <= a.l)) {
      if (b.l === a.l) return (a.p + b.p) / 2;
      return a.p + ((b.p - a.p) * (targetLa - a.l)) / (b.l - a.l);
    }
  }
  return null;
}

/**
 * Pull LT2 back when the fitted curve has smoothed past it.
 *
 * The caps above this check the POLYNOMIAL lactate at LT2. On a test with a
 * flat aerobic baseline and a sharp finish, the polynomial smooths the curve
 * enough that the fitted value passes the cap while the RAW measured lactate at
 * that intensity is well over 5 mmol — VO2max territory, not a threshold. So
 * the measured value is checked too, and LT2 rewinds to OBLA 4.0.
 *
 * Ported from the client's calculateThresholds, which has had this guard for
 * some time. Without it the two implementations disagreed by 45 s/km on one
 * real test, and 131 of 685 tests in the database came out with a threshold
 * their own numbers contradict — which is what the population benchmark was
 * built on.
 */
function applyLt2UpperGuard(thresholds, sortedResults, isPaceSport) {
  const lt2 = Number(thresholds['LTP2']);
  if (!Number.isFinite(lt2)) return;

  const rawLa = rawLactateAt(sortedResults, lt2);
  if (!Number.isFinite(rawLa) || rawLa <= LT2_RAW_CAP) return;

  const replacement = intensityAtRawLactate(sortedResults, LT2_RAW_TARGET);
  if (!Number.isFinite(replacement)) return;

  // Never collapse LT2 onto LT1: a threshold pair a few watts apart describes
  // nobody, and the original at least kept them separate.
  const lt1 = Number(thresholds['LTP1']);
  const minGap = isPaceSport ? MIN_LT2_LT1_GAP_PACE_SEC : MIN_LT2_LT1_GAP_W;
  const gapOk = !Number.isFinite(lt1)
    || (isPaceSport ? (lt1 - replacement) >= minGap : (replacement - lt1) >= minGap);
  if (!gapOk) return;

  thresholds['LTP2'] = replacement;
  if (thresholds.lactates) thresholds.lactates['LTP2'] = LT2_RAW_TARGET;

  // The heart rate has to follow the intensity it belongs to.
  for (let i = 0; i < sortedResults.length - 1; i += 1) {
    const a = sortedResults[i];
    const b = sortedResults[i + 1];
    const pa = Number(a.power);
    const pb = Number(b.power);
    if (pa === pb) continue;
    if (replacement >= Math.min(pa, pb) && replacement <= Math.max(pa, pb)) {
      const hrA = a.heartRate != null ? Number(a.heartRate) : null;
      const hrB = b.heartRate != null ? Number(b.heartRate) : null;
      if (hrA != null && hrB != null && thresholds.heartRates) {
        thresholds.heartRates['LTP2'] = hrA + ((hrB - hrA) * (replacement - pa)) / (pb - pa);
      }
      break;
    }
  }
}

module.exports = {
  calculateThresholds
};


