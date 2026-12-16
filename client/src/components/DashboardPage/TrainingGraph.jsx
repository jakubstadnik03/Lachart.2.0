"use client";
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from "chart.js";
import { useAuth } from '../../context/AuthProvider';
import { resolveDistanceUnitSystem } from '../../utils/unitsConverter';
import { SearchableSelect } from '../SearchableSelect';
import { getStravaActivityDetail, getGarminActivityDetail } from '../../services/api';
import { classifyWorkLaps } from '../../utils/workLapFilter';
import {
  canChartTraining, getChartIntervals,
  isStravaBackedTraining, isGarminBackedTraining,
  resolveStravaNumericId, resolveGarminNumericId,
} from '../../utils/trainingChartIntervals';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

// Label for a stored sport value; unknown sports keep their capitalised name.
const SPORT_LABEL_KEYS = {
  cycling: 'common:sports.bike', running: 'common:sports.run', swimming: 'common:sports.swim',
  bike: 'sportShort.bike', run: 'sportShort.run', swim: 'sportShort.swim',
};
const sportLabel = (s, t) => (
  SPORT_LABEL_KEYS[s] ? t(SPORT_LABEL_KEYS[s]) : String(s).charAt(0).toUpperCase() + String(s).slice(1)
);

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);

// ── Custom tooltip overlay ──────────────────────────────────────────────────
const CustomTooltip = ({ tooltip, datasets, sport, unitSystem = 'metric' }) => {
  const { t } = useTranslation('dashboardCharts');
  if (!tooltip?.dataPoints) return null;
  const index = tooltip.dataPoints[0]?.dataIndex;
  if (index === undefined) return null;
  const label = tooltip.dataPoints[0]?.label;
  const dataPoint = datasets[index];
  if (!dataPoint) return null;

  const formatPace = (seconds) => {
    if (!seconds) return null;
    const secPerUnit = unitSystem === 'imperial' ? seconds * 1.60934 : seconds;
    const minutes = Math.floor(secPerUnit / 60);
    const remainingSeconds = Math.floor(secPerUnit % 60);
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}${unitSystem === 'imperial' ? '/mi' : '/km'}`;
  };
  const formatSwimPace = (seconds) => {
    if (!seconds) return null;
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}${unitSystem === 'imperial' ? '/100yd' : '/100m'}`;
  };

  const formatDistance = (distance) => {
    if (!distance && distance !== 0) return null;
    let numDistance, isInMeters = false;
    if (typeof distance === 'string') {
      const c = distance.trim().toLowerCase();
      if (c.includes('km')) { const m = c.match(/^([\d.]+)\s*km$/); if (m) { numDistance = parseFloat(m[1]); } }
      else if (c.includes('m')) { const m = c.match(/^([\d.]+)\s*m$/); if (m) { numDistance = parseFloat(m[1]); isInMeters = true; } }
      else { numDistance = parseFloat(c.replace(/km|m| /gi, '').trim()); if (!isNaN(numDistance) && numDistance > 100 && numDistance % 1 === 0) isInMeters = true; }
    } else { numDistance = parseFloat(distance); if (!isNaN(numDistance) && numDistance > 100 && numDistance % 1 === 0) isInMeters = true; }
    if (isNaN(numDistance)) return null;
    const km = isInMeters ? numDistance / 1000 : numDistance;
    if (km < 1) { const m = isInMeters ? Math.round(numDistance) : Math.round(km * 1000); return unitSystem === 'imperial' ? `${Math.round(m * 3.28084)} ft` : `${m} m`; }
    return unitSystem === 'imperial' ? `${(km * 0.621371).toFixed(2)} mi` : `${km.toFixed(2)} km`;
  };

  const formatLength = (duration) => {
    if (!duration) return null;
    if (typeof duration === 'string' && (duration.includes('km') || duration.includes('m') || duration.includes('min') || duration.includes(':'))) return duration;
    const n = parseFloat(duration);
    if (!isNaN(n)) return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
    return null;
  };

  const metrics = [];
  if (dataPoint.power && dataPoint.power !== 0) {
    const isRun  = sport === 'run'  || sport === 'running';
    const isSwim = sport === 'swim' || sport === 'swimming';
    const isPace = isRun || isSwim;
    metrics.push({
      label: isPace ? t('common:metrics.pace') : t('common:metrics.power'),
      formattedValue: isSwim ? formatSwimPace(dataPoint.power) : isPace ? formatPace(dataPoint.power) : `${dataPoint.power}W`,
      color: '#3B82F6',
    });
  }
  if (dataPoint.heartRate && dataPoint.heartRate !== 0)
    metrics.push({ label: t('graph.heartRate'), formattedValue: `${dataPoint.heartRate} bpm`, color: '#EF4444' });
  if (dataPoint.duration && dataPoint.duration !== 0) {
    const durationType = dataPoint.durationType || 'time';
    const fmt = durationType === 'distance' ? formatDistance(dataPoint.duration) : formatLength(dataPoint.duration);
    if (fmt) metrics.push({ label: durationType === 'distance' ? t('common:metrics.distance') : t('common:metrics.duration'), formattedValue: fmt, color: '#10B981' });
  }
  if (dataPoint.lactate && dataPoint.lactate !== 0)
    metrics.push({ label: t('common:metrics.lactate'), formattedValue: `${dataPoint.lactate} mmol/L`, color: '#8B5CF6' });
  if (dataPoint.rpe && dataPoint.rpe !== 0)
    metrics.push({ label: t('common:metrics.rpe'), formattedValue: `${dataPoint.rpe}`, color: '#F97316' });

  // Edge-aware horizontal anchoring so the tooltip never overflows the chart
  // card (which has overflow-hidden and would otherwise clip it). caretX is
  // relative to the chart canvas; compare it against the chart width to decide
  // whether to grow right (near left edge), left (near right edge) or center.
  const chartWidth = tooltip.chart?.width ?? tooltip.chart?.chartArea?.right ?? 0;
  const ratio = chartWidth ? tooltip.caretX / chartWidth : 0.5;
  let translateX = '-50%';
  let arrowLeft = '50%';
  if (ratio < 0.22)      { translateX = '0%';    arrowLeft = '14px'; }
  else if (ratio > 0.78) { translateX = '-100%'; arrowLeft = 'calc(100% - 14px)'; }

  return (
    <div
      className="absolute bg-white/95 backdrop-blur-sm shadow-lg p-3 rounded-xl text-xs border border-slate-100"
      style={{ left: tooltip.caretX, top: tooltip.caretY, transform: `translate(${translateX}, -120%)`, position: 'absolute', pointerEvents: 'none', whiteSpace: 'nowrap', zIndex: 50 }}
    >
      <div className="font-semibold text-slate-800 mb-1.5">{t('graph.intervalN', { n: label })}</div>
      {metrics.map((m, i) => (
        <div key={i} className="flex items-center gap-1.5 text-slate-600 mb-0.5">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: m.color }} />
          <span className="text-slate-500">{m.label}:</span>
          <span className="font-medium text-slate-800">{m.formattedValue}</span>
        </div>
      ))}
      <div className="absolute w-0 h-0" style={{ left: arrowLeft, bottom: '-6px', transform: 'translateX(-50%)', borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderTop: '6px solid white' }} />
    </div>
  );
};

// ── Compact pill select ─────────────────────────────────────────────────────
// ── Settings dropdown ───────────────────────────────────────────────────────
const SettingsDropdown = ({ isOpen, availableSports, currentSelectedSport, onSportChange, titleOptions, selectedTitle, onTitleChange, trainingOptions, selectedTraining, onTrainingChange }) => {
  const { t } = useTranslation('dashboardCharts');
  if (!isOpen) return null;
  return (
    <div className="absolute right-0 top-full mt-1.5 w-56 bg-white rounded-xl shadow-lg border border-slate-200 z-50 p-3 flex flex-col gap-3">
      {/* Sport */}
      {availableSports.length > 1 && (
        <div>
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">{t('common:people.sport')}</p>
          <div className="flex flex-wrap gap-1">
            {['all', ...availableSports].map(s => {
              const active = currentSelectedSport === s;
              const label = s === 'all' ? t('filters.all') : sportLabel(s, t);
              return (
                <button
                  key={s}
                  onClick={() => onSportChange(s)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors ${active ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Training title */}
      {titleOptions.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">{t('common:metrics.training')}</p>
          <SearchableSelect
            value={selectedTitle}
            onChange={onTitleChange}
            options={titleOptions}
            placeholder={t('graph.selectTraining')}
          />
        </div>
      )}

      {/* Date */}
      {trainingOptions.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">{t('common:time.date')}</p>
          <SearchableSelect
            value={selectedTraining}
            onChange={onTrainingChange}
            options={trainingOptions}
            placeholder={t('graph.selectDate')}
          />
        </div>
      )}
    </div>
  );
};

// ── Parse "MM:SS" pace string → seconds (or return numeric value as-is) ───
function parsePowerToNumber(value, isRun) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string') {
    if (value.includes(':')) {
      const parts = value.split(':');
      if (parts.length === 2) {
        const m = parseInt(parts[0], 10);
        const s = parseFloat(parts[1]);
        if (!isNaN(m) && !isNaN(s)) return m * 60 + s;
      }
    }
    const n = parseFloat(value);
    return isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

// ── Main component ──────────────────────────────────────────────────────────
const TrainingGraph = ({
  trainingList = [],
  selectedTitle,
  setSelectedTitle,
  selectedTraining,
  setSelectedTraining,
  selectedSport,
  setSelectedSport,
  // Coach viewing another athlete: passed through to the Strava detail
  // endpoint so it resolves the athlete's tokens, not the coach's.
  integrationAthleteId = null,
}) => {
  const { user } = useAuth();
  // `tr`: the training objects below are called `t`.
  const { t: tr, language } = useTranslation('dashboardCharts');
  const unitSystem = resolveDistanceUnitSystem(user, 'metric');
  const settingsRef = useRef(null);

  const normalizeSport = useCallback((sport) => {
    const value = String(sport || '').toLowerCase();
    if (!value) return '';
    if (value.includes('run') || value.includes('běh') || value.includes('beh')) return 'running';
    if (value.includes('swim') || value.includes('plav')) return 'swimming';
    if (value.includes('ride') || value.includes('bike') || value.includes('cycl') || value.includes('kolo')) return 'cycling';
    return value;
  }, []);

  // Resolve a training's sport with fallbacks (sport → sport_type → type → title)
  const resolveTrainingSport = useCallback((t) => {
    if (!t) return '';
    const candidates = [t.sport, t.sport_type, t.activityType, t.type, t.title, t.titleManual, t.name];
    for (const c of candidates) {
      const n = normalizeSport(c);
      if (n === 'running' || n === 'swimming' || n === 'cycling') return n;
    }
    return '';
  }, [normalizeSport]);

  const trainingSport = useCallback((training) => resolveTrainingSport(training), [resolveTrainingSport]);
  const matchesSport = useCallback(
    (training, sport) => sport === 'all' || trainingSport(training) === normalizeSport(sport),
    [trainingSport, normalizeSport]
  );

  // Strava activities use `id`, FIT/regular use `_id` — match either (+ stravaId).
  const matchesId = useCallback((t, id) => {
    if (t == null || id == null) return false;
    const sid = String(id);
    for (const key of [t._id, t.id, t.stravaId]) {
      if (key != null && String(key) === sid) return true;
    }
    const raw = String(t.id || '');
    if (raw.startsWith('strava-') && raw.slice(7) === sid) return true;
    return false;
  }, []);
  // Strava: startDate/start_date, FIT: timestamp, regular: date.
  const trainingDateMs = useCallback((t) => {
    const v = t?.date || t?.timestamp || t?.startDate || t?.start_date || t?.startDateLocal;
    const ms = v ? new Date(v).getTime() : 0;
    return Number.isFinite(ms) ? ms : 0;
  }, []);

  const availableSports = [...new Set((trainingList || []).map((t) => trainingSport(t)))].filter(Boolean);

  const [internalSelectedSport, setInternalSelectedSport] = useState(() => {
    if (selectedSport) return normalizeSport(selectedSport);
    const saved = localStorage.getItem('trainingGraph_selectedSport');
    const normalizedSaved = normalizeSport(saved);
    if (normalizedSaved && (normalizedSaved === 'all' || availableSports.includes(normalizedSaved))) return normalizedSaved;
    return 'all';
  });

  const currentSelectedSport = selectedSport ? normalizeSport(selectedSport) : internalSelectedSport;

  /**
   * Drop sessions this chart has nothing to plot — the same rule the Training
   * History picker applies. Listing one only to answer "No interval data for
   * this training" is worse than not listing it at all.
   *
   * `cache` holds whatever Strava laps have already been fetched; a session
   * still waiting on that fetch counts as unknown and stays listed.
   */
  const chartable = useCallback(
    (list, cache = {}, garminCache = {}) => (list || []).filter(
      (t) => canChartTraining(
        t, cache, resolveTrainingSport(t) || normalizeSport(currentSelectedSport), garminCache,
      ),
    ),
    [resolveTrainingSport, normalizeSport, currentSelectedSport],
  );

  const setCurrentSelectedSport = (value) => {
    const v = normalizeSport(value);
    if (setSelectedSport) setSelectedSport(v); else setInternalSelectedSport(v);
    localStorage.setItem('trainingGraph_selectedSport', v);
  };

  const [loading, setLoading] = useState(true);
  const [tooltip, setTooltip] = useState(null);
  const [ranges, setRanges] = useState({ power: { min: 0, max: 0 }, heartRate: { min: 0, max: 0 } });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [fetchedLaps, setFetchedLaps] = useState(null); // { id, source, results } — lazy-loaded laps
  const [lapsLoading, setLapsLoading] = useState(false);

  // This panel fetches laps one activity at a time; getChartIntervals and
  // canChartTraining both expect the keyed caches Training History keeps. Same
  // contents, shape they can read. Two of them, because both services number
  // their activities and a Strava id could collide with a Garmin one.
  const stravaLapsCache = useMemo(
    () => (fetchedLaps?.id && fetchedLaps.source !== 'garmin'
      ? { [fetchedLaps.id]: fetchedLaps.results } : {}),
    [fetchedLaps],
  );
  const garminLapsCache = useMemo(
    () => (fetchedLaps?.id && fetchedLaps.source === 'garmin'
      ? { [fetchedLaps.id]: fetchedLaps.results } : {}),
    [fetchedLaps],
  );

  // Convert Strava lap to TrainingGraph results format
  const stravaLapToResult = useCallback((lap, idx, sport) => {
    const normalized = normalizeSport(sport);
    const isRun  = normalized === 'running';
    const isSwim = normalized === 'swimming';
    let power = null;
    if (isRun || isSwim) {
      // Use speed → pace (sec/km or sec/100m)
      const speedMps = lap.average_speed ?? 0;
      if (speedMps > 0) {
        power = isSwim ? (100 / speedMps) : (1000 / speedMps); // sec/100m or sec/km
      }
    } else {
      power = lap.average_watts ?? lap.watts ?? null;
    }
    return {
      interval: idx + 1,
      power,
      heartRate: lap.average_heartrate ?? lap.heartrate ?? null,
      duration: lap.elapsed_time ?? lap.moving_time ?? null,
      distance: lap.distance ?? null,
      moving_time: lap.moving_time ?? null,
    };
  }, [normalizeSport]);

  // Lazy-fetch detail laps when the selected activity has no results — from
  // whichever service it came from. Garmin ships the same lactate-only stubs
  // Strava does, so without this half a Garmin ride charted as a flat row of
  // empty laps.
  useEffect(() => {
    const t = trainingList?.find(t => matchesId(t, selectedTraining));
    if (!t) { setFetchedLaps(null); return; }
    if (Array.isArray(t.results) && t.results.length > 0) { setFetchedLaps(null); return; }
    // Activities surface as { source: 'strava' | 'garmin', stravaId | garminId }
    // from /api/integrations/activities. `t.type` on those is the activity
    // sport (Ride/Swim/Run), not the source — checking it broke the lazy-fetch.
    const strava = isStravaBackedTraining(t);
    const garmin = !strava && isGarminBackedTraining(t);
    if (!strava && !garmin) { setFetchedLaps(null); return; }
    const source = garmin ? 'garmin' : 'strava';
    const rawId = garmin ? resolveGarminNumericId(t) : resolveStravaNumericId(t);
    if (!rawId) { setFetchedLaps(null); return; }
    // Already fetched for this activity
    if (fetchedLaps?.id === String(rawId) && fetchedLaps?.source === source) return;
    let cancelled = false;
    setLapsLoading(true);
    setFetchedLaps(null);
    const fetchDetail = garmin ? getGarminActivityDetail : getStravaActivityDetail;
    fetchDetail(rawId, integrationAthleteId).then(raw => {
      if (cancelled) return;
      const laps = raw?.laps ?? [];
      const results = laps.map((lap, idx) => stravaLapToResult(lap, idx, t.sport));
      setFetchedLaps({ id: String(rawId), source, results });
    }).catch(() => {
      if (!cancelled) setFetchedLaps({ id: String(rawId), source, results: [] });
    }).finally(() => {
      if (!cancelled) setLapsLoading(false);
    });
    return () => { cancelled = true; };
  }, [selectedTraining, trainingList, fetchedLaps, matchesId, stravaLapToResult, integrationAthleteId]);

  const formatPace = (seconds) => {
    const secPerUnit = unitSystem === 'imperial' ? seconds * 1.60934 : seconds;
    const minutes = Math.floor(secPerUnit / 60);
    const remainingSeconds = Math.floor(secPerUnit % 60);
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}${unitSystem === 'imperial' ? '/mi' : '/km'}`;
  };

  const formatSwimPace = (seconds) => {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}${unitSystem === 'imperial' ? '/100yd' : '/100m'}`;
  };

  const formatPowerValue = (value, sport) => {
    const normalized = normalizeSport(sport);
    if (normalized === 'cycling') return `${value}W`;
    if (normalized === 'swimming') return formatSwimPace(value);
    return formatPace(value);
  };

  const handleSportChange = (newSport) => {
    setCurrentSelectedSport(newSport);
    const sportTrainings = newSport === 'all' ? trainingList : trainingList.filter((t) => matchesSport(t, newSport));
    const uniqueTitles = [...new Set(sportTrainings.map(t => t.title))];
    if (sportTrainings.length > 0) {
      const firstTitle = uniqueTitles[0];
      const firstObj = sportTrainings.find(t => t.title === firstTitle);
      const firstTraining = firstObj?._id || firstObj?.id;
      if (firstTitle) { setSelectedTitle(firstTitle); if (firstTraining) setSelectedTraining(firstTraining); }
    } else { setSelectedTitle(null); setSelectedTraining(null); }
  };

  const handleTitleChange = (newTitle) => {
    const sportTrainings = currentSelectedSport === 'all' ? trainingList : trainingList.filter((t) => matchesSport(t, currentSelectedSport));
    const trainingsWithTitle = sportTrainings.filter(t => t.title === newTitle).sort((a, b) => new Date(b.date || b.startDate || 0) - new Date(a.date || a.startDate || 0));
    if (setSelectedTitle) setSelectedTitle(newTitle);
    if (setSelectedTraining && trainingsWithTitle[0]) setSelectedTraining((trainingsWithTitle[0]._id || trainingsWithTitle[0].id));
  };

  const handleTrainingChange = (trainingId) => {
    setSelectedTraining(trainingId);
    const training = trainingList.find(t => matchesId(t, trainingId));
    if (training && setSelectedTitle) setSelectedTitle(training.title);
  };

  // Sync selection when trainings or sport changes.
  // Important: selectedTitle is shared with sibling components that may have
  // a wider trainings set (e.g. LapComparison sees Strava exports we don't).
  // If a user sets a title that isn't in our list, leave the shared state
  // alone — otherwise we'd overwrite their pick and the dropdown would
  // appear "stuck".
  useEffect(() => {
    if (!trainingList || trainingList.length === 0) return;
    setLoading(false);
    // Same chartable filter the dropdowns use, so the default selection can't
    // land on a session that renders "No interval data". Deliberately called
    // with an empty lap cache: pending Strava fetches stay eligible here, which
    // also keeps fetchedLaps out of this effect's dependencies.
    const sportTrainings = chartable(
      currentSelectedSport === 'all' ? trainingList : trainingList.filter((t) => matchesSport(t, currentSelectedSport)),
    );
    if (sportTrainings.length === 0) {
      // Don't reset selectedTitle — a sibling may still have a valid match.
      if (setSelectedTraining) setSelectedTraining(null);
      return;
    }
    const hasResults = (t) => Array.isArray(t?.results) && t.results.length > 0;

    // Trust explicit id from parent (TrainingStats) when it resolves in our list.
    if (selectedTraining) {
      const byId = trainingList.find(t => matchesId(t, selectedTraining));
      if (byId && matchesSport(byId, currentSelectedSport)) {
        if (setSelectedTitle && byId.title && byId.title !== selectedTitle) {
          setSelectedTitle(byId.title);
        }
        return;
      }
    }

    // Title set — look it up in our list.
    if (selectedTitle) {
      const trainingsWithTitle = sportTrainings.filter(t => t.title === selectedTitle).sort((a, b) => trainingDateMs(b) - trainingDateMs(a));
      if (trainingsWithTitle.length > 0) {
        const pick = (selectedTraining && trainingsWithTitle.find(t => matchesId(t, selectedTraining)))
          || trainingsWithTitle.find(hasResults)
          || trainingsWithTitle[0];
        const pickId = pick._id || pick.id;
        if (!selectedTraining || !matchesId(pick, selectedTraining)) {
          if (setSelectedTraining) setSelectedTraining(pickId);
        }
        return;
      }
      // Title not in our narrower list — DO NOT clobber it. A sibling owns it.
      // Just drop our local selectedTraining so the chart goes blank instead
      // of showing the wrong training.
      if (selectedTraining) {
        const stillMatches = trainingList.find(t => matchesId(t, selectedTraining));
        if (!stillMatches && setSelectedTraining) setSelectedTraining(null);
      }
      return;
    }

    // No title yet — pick newest with results.
    const sortedTrainings = [...sportTrainings].sort((a, b) => trainingDateMs(b) - trainingDateMs(a));
    const newest = sortedTrainings.find(hasResults) ?? sortedTrainings[0];
    if (newest) {
      if (setSelectedTitle) setSelectedTitle(newest.title);
      if (setSelectedTraining) setSelectedTraining(newest._id || newest.id);
    }
  }, [currentSelectedSport, trainingList, selectedTraining, selectedTitle, setSelectedTitle, setSelectedTraining, matchesSport, matchesId, trainingDateMs, chartable]);

  const computeRanges = useCallback((resultsArr, sport) => {
    const sportKey = normalizeSport(sport);
    const isRun  = sportKey === 'running' || sportKey === 'run';
    const isSwim = sportKey === 'swimming' || sportKey === 'swim';
    const isPace = isRun || isSwim;
    const powers = resultsArr.map(r => parsePowerToNumber(r.power, isPace)).filter(v => v !== null && v > 0);
    const heartRates = resultsArr.map(r => { const n = Number(r.heartRate); return isFinite(n) && n > 0 ? n : null; }).filter(v => v !== null);

    const niceBounds = (min, max, stepHint) => {
      const span = max - min || stepHint;
      const step = Math.max(stepHint, Math.pow(10, Math.floor(Math.log10(span / 4))) * Math.ceil(span / 4 / Math.pow(10, Math.floor(Math.log10(span / 4)))));
      const niceMin = Math.floor(min / step) * step;
      const niceMax = Math.ceil(max / step) * step;
      return { min: niceMin, max: Math.max(niceMax, niceMin + step) };
    };

    const newRanges = { power: { min: 0, max: 100 }, heartRate: { min: 60, max: 200 } };
    if (powers.length > 0) {
      const pad = isPace ? 30 : 20;
      const rawMin = Math.min(...powers) - pad;
      const rawMax = Math.max(...powers) + pad;
      newRanges.power = niceBounds(rawMin, rawMax, isPace ? 15 : 10);
    }
    if (heartRates.length > 0) {
      newRanges.heartRate = niceBounds(Math.min(...heartRates) - 5, Math.max(...heartRates) + 5, 5);
    }
    return newRanges;
  }, [normalizeSport]);

  // Update ranges + close-on-outside-click
  useEffect(() => {
    if (selectedTraining && trainingList?.length > 0) {
      const selectedData = trainingList.find(t => matchesId(t, selectedTraining));
      const sport = resolveTrainingSport(selectedData);
      // Must resolve the same laps effectiveResults does, or the axes get
      // scaled to the work intervals while the chart also draws the recoveries
      // — and every rest lap lands below the floor.
      const resultsArr = classifyWorkLaps(
        getChartIntervals(selectedData, stravaLapsCache, sport, garminLapsCache),
        sport,
      );
      if (resultsArr.length > 0) {
        setRanges(computeRanges(resultsArr, selectedData?.sport));
      } else {
        setRanges({ power: { min: 0, max: 100 }, heartRate: { min: 60, max: 200 } });
      }
    }
    const handleClickOutside = (e) => { if (settingsRef.current && !settingsRef.current.contains(e.target)) setIsSettingsOpen(false); };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [selectedTraining, trainingList, stravaLapsCache, garminLapsCache, normalizeSport, matchesId, computeRanges, resolveTrainingSport]);

  // ── Shared header button ────────────────────────────────────────────────
  const SettingsButton = () => (
    <div className="relative shrink-0" ref={settingsRef}>
      <button
        onClick={() => setIsSettingsOpen(o => !o)}
        className={`p-1.5 rounded-lg transition-colors ${isSettingsOpen ? 'bg-slate-200 text-slate-700' : 'hover:bg-slate-100 text-slate-400 hover:text-slate-600'}`}
        title={tr('common:actions.filter')}
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z" />
        </svg>
      </button>
      <SettingsDropdown
        isOpen={isSettingsOpen}
        availableSports={availableSports}
        currentSelectedSport={currentSelectedSport}
        onSportChange={(s) => { handleSportChange(s); }}
        titleOptions={[]}
        selectedTitle={selectedTitle}
        onTitleChange={handleTitleChange}
        trainingOptions={[]}
        selectedTraining={selectedTraining}
        onTrainingChange={handleTrainingChange}
      />
    </div>
  );

  // ── Loading / no data states ────────────────────────────────────────────
  if (!trainingList) return (
    <div className="flex flex-col h-full min-h-[260px] sm:min-h-[280px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
        <h3 className="text-sm font-bold text-slate-900">{tr('graph.title')}</h3>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center"><div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary" /></div>
    </div>
  );

  if (loading) return (
    <div className="flex flex-col h-full min-h-[260px] sm:min-h-[280px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
        <h3 className="text-sm font-bold text-slate-900">{tr('graph.title')}</h3>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center"><div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary" /></div>
    </div>
  );

  const sportTrainings = chartable(
    currentSelectedSport === 'all'
      ? (trainingList || [])
      : (trainingList || []).filter((t) => matchesSport(t, currentSelectedSport)),
    stravaLapsCache,
    garminLapsCache,
  );
  const uniqueTitles = [...new Set(sportTrainings.map(t => t.title))];

  if (trainingList.length === 0 || sportTrainings.length === 0) return (
    <div className="flex flex-col h-full min-h-[260px] sm:min-h-[280px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 leading-tight">{tr('graph.title')}</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">{tr('graph.subtitle')}</p>
        </div>
        <SettingsButton />
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center text-sm text-slate-400">
        {currentSelectedSport !== 'all'
          ? tr('graph.noDataFor', { sport: language === 'en' ? currentSelectedSport : sportLabel(currentSelectedSport, tr) })
          : tr('graph.noData')}
      </div>
    </div>
  );

  const selectedTrainingData = trainingList.find(t => matchesId(t, selectedTraining));

  // Resolved by getChartIntervals — the same function Training History uses.
  //
  // This panel used to roll its own precedence: own `results`, else fetched
  // Strava laps, and nothing else. Training History meanwhile merges results,
  // the local `laps[]` and the fetch cache and keeps whichever is fullest. Same
  // session, same array, two answers — which is why a training could draw
  // sixteen bars on the left and read "No interval data for this training" on
  // the right. One resolver removes the possibility rather than patching the
  // symptom, and canChartTraining (which gates the dropdowns) is built on it
  // too, so all three now agree by construction.
  //
  // The whole session is plotted, not just the work intervals: dropping the
  // recoveries made sense while this only showed hand-entered sessions, where
  // they were never typed in. Now that a Strava interval session can land here,
  // the rests are half of what the session was — classifyWorkLaps tags them
  // instead, and the bar colours and the Work/Recovery chip do the explaining.
  const selectedTrainingSport = resolveTrainingSport(selectedTrainingData);
  const effectiveResults = classifyWorkLaps(
    getChartIntervals(selectedTrainingData, stravaLapsCache, selectedTrainingSport, garminLapsCache),
    selectedTrainingSport,
  );

  // Sentinel option that lists every lactate-tagged training regardless of
  // its title — same idea as the mobile "Lactate-tested" panel.
  const LACTATE_OPTION = '__lactate__';
  const hasLactateTag = (t) => {
    if (!t) return false;
    if (t.lactate != null && Number(t.lactate) > 0) return true;
    if (Array.isArray(t.results) && t.results.some(r => r && (r.lactate != null || r.mmol != null))) return true;
    if (Array.isArray(t.laps)    && t.laps.some(l => l && (l.lactate != null || l.lactateValue != null))) return true;
    return false;
  };
  const lactateTrainings = sportTrainings.filter(hasLactateTag);
  const trainingsWithSelectedTitle = selectedTitle === LACTATE_OPTION
    ? lactateTrainings
    : sportTrainings.filter(t => t.title === selectedTitle);
  const trainingOptions = trainingsWithSelectedTitle
    .sort((a, b) => new Date(b.date || b.startDate || 0) - new Date(a.date || a.startDate || 0))
    .map(training => ({
      value: training._id || training.id,
      label: new Date(training.date || training.startDate).toLocaleDateString(getLocale('en-US'), { day: '2-digit', month: '2-digit', year: 'numeric' })
    }));
  const titleOptions = [
    ...(lactateTrainings.length > 0
      ? [{ value: LACTATE_OPTION, label: tr('graph.lactateTrainings', { n: lactateTrainings.length }) }]
      : []),
    ...uniqueTitles.filter(Boolean).map(t => ({ value: t, label: t })),
  ];

  if (!effectiveResults.length) return (
    <div className="flex flex-col h-full min-h-[260px] sm:min-h-[280px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 leading-tight">{tr('graph.title')}</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">{tr('graph.subtitle')}</p>
        </div>
        <div className="relative shrink-0" ref={settingsRef}>
          <button
            onClick={() => setIsSettingsOpen(o => !o)}
            className={`p-1.5 rounded-lg transition-colors ${isSettingsOpen ? 'bg-slate-200 text-slate-700' : 'hover:bg-slate-100 text-slate-400 hover:text-slate-600'}`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z" />
            </svg>
          </button>
          <SettingsDropdown
            isOpen={isSettingsOpen}
            availableSports={availableSports}
            currentSelectedSport={currentSelectedSport}
            onSportChange={handleSportChange}
            titleOptions={titleOptions}
            selectedTitle={selectedTitle}
            onTitleChange={handleTitleChange}
            trainingOptions={trainingOptions}
            selectedTraining={selectedTraining}
            onTrainingChange={handleTrainingChange}
          />
        </div>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center text-sm text-slate-400">
        {lapsLoading
          ? <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary" />
          : selectedTrainingData ? tr('graph.noIntervalData') : tr('graph.selectToView')}
      </div>
    </div>
  );

  // Trust the actual training's sport so a run with the bike-sport dropdown
  // still scales as pace.
  const sportForScale = resolveTrainingSport(selectedTrainingData) || currentSelectedSport;
  const isRunScale  = normalizeSport(sportForScale) === 'running'  || sportForScale === 'run';
  const isSwimScale = normalizeSport(sportForScale) === 'swimming' || sportForScale === 'swim';
  const isPaceScale = isRunScale || isSwimScale;

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { left: 4, right: 8, top: 4, bottom: 0 },
    },
    plugins: {
      legend: {
        position: "top",
        align: "center",
        labels: {
          usePointStyle: true,
          pointStyle: "circle",
          boxWidth: 8,
          padding: 10,
          font: { size: 11, family: 'inherit' },
          color: '#64748b',
        }
      },
      tooltip: {
        enabled: false,
        external: (context) => {
          if (context.tooltip.opacity === 0) setTooltip(null);
          else setTooltip(context.tooltip);
        },
      },
    },
    scales: {
      y: {
        position: 'left',
        title: { display: false },
        min: ranges.power.min,
        max: ranges.power.max,
        reverse: isPaceScale,
        grace: 0,
        ticks: {
          count: 5,
          callback: (value) => formatPowerValue(value, sportForScale),
          display: true,
          autoSkip: false,
          font: { size: 10, family: 'inherit' },
          color: '#94a3b8',
        },
        border: { dash: [4, 4], color: 'transparent' },
        grid: { color: 'rgba(148,163,184,0.15)', borderDash: [4, 4] },
      },
      y1: {
        position: 'right',
        title: { display: false },
        min: ranges.heartRate.min,
        max: ranges.heartRate.max,
        grace: 0,
        ticks: {
          count: 5,
          callback: (value) => `${value}`,
          display: true,
          autoSkip: false,
          font: { size: 10, family: 'inherit' },
          color: '#94a3b8',
        },
        grid: { display: false },
        border: { display: false },
      },
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: { font: { size: 11, family: 'inherit' }, color: '#94a3b8' },
      }
    },
  };

  const hasSpecifics = selectedTrainingData.specifics?.specific || selectedTrainingData.specifics?.weather;
  const hasComment = selectedTrainingData.comments || selectedTrainingData.description;

  return (
    <div className="flex flex-col h-full min-h-[260px] sm:min-h-[280px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">

      {/* ── Header — single row ── */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-100 shrink-0">
        {/* Title select — searchable dropdown */}
        <SearchableSelect
          value={selectedTitle || ''}
          onChange={handleTitleChange}
          options={titleOptions}
          placeholder={tr('graph.selectTrainingEllipsis')}
        />

        {/* Date select */}
        {trainingOptions.length > 0 && (
          <SearchableSelect
            value={selectedTraining || ''}
            onChange={handleTrainingChange}
            options={trainingOptions}
            placeholder={tr('graph.selectDateEllipsis')}
          />
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* Filter button — sport + anything else */}
        <div className="relative shrink-0" ref={settingsRef}>
          <button
            onClick={() => setIsSettingsOpen(o => !o)}
            className={`p-1.5 rounded-lg transition-colors ${isSettingsOpen ? 'bg-slate-200 text-slate-700' : 'hover:bg-slate-100 text-slate-400 hover:text-slate-600'}`}
            title={tr('common:actions.filter')}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z" />
            </svg>
          </button>
          <SettingsDropdown
            isOpen={isSettingsOpen}
            availableSports={availableSports}
            currentSelectedSport={currentSelectedSport}
            onSportChange={handleSportChange}
            titleOptions={titleOptions}
            selectedTitle={selectedTitle}
            onTitleChange={handleTitleChange}
            trainingOptions={trainingOptions}
            selectedTraining={selectedTraining}
            onTrainingChange={handleTrainingChange}
          />
        </div>
      </div>

      {/* ── Chart — fills remaining height ── */}
      <div className="flex-1 min-h-0 relative px-3 pt-1 pb-1">
        <Line
          data={{
            labels: effectiveResults.map((_r, i) => String(i + 1)),
            datasets: [
              {
                label: isPaceScale ? tr('common:metrics.pace') : tr('common:metrics.power'),
                data: effectiveResults.map(r =>
                  parsePowerToNumber(r.power, isPaceScale)
                ),
                borderColor: "#3B82F6",
                backgroundColor: "#3B82F6",
                pointStyle: "circle",
                pointRadius: 5,
                pointHoverRadius: 8,
                borderWidth: 2,
                tension: 0,
                spanGaps: false,
              },
              {
                label: tr('graph.heartRate'),
                data: effectiveResults.map(r => {
                  const n = Number(r.heartRate);
                  return isFinite(n) && n > 0 ? n : null;
                }),
                borderColor: "#EF4444",
                backgroundColor: "#EF4444",
                pointStyle: "circle",
                pointRadius: 5,
                pointHoverRadius: 8,
                borderWidth: 2,
                yAxisID: "y1",
                tension: 0,
                spanGaps: false,
              }
            ]
          }}
          options={chartOptions}
        />
        {tooltip && (
          <CustomTooltip
            tooltip={tooltip}
            datasets={effectiveResults.map(r => ({
              ...r,
              duration: r.moving_time ?? r.totalTimerTime ?? r.duration ?? r.durationSeconds
            }))}
            sport={resolveTrainingSport(selectedTrainingData) || normalizeSport(currentSelectedSport !== 'all' ? currentSelectedSport : '')}
            unitSystem={unitSystem}
          />
        )}
      </div>

      {/* ── Footer — specifics / comment ── */}
      {(hasSpecifics || hasComment) && (
        <div className="px-4 py-2.5 border-t border-slate-100 shrink-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {selectedTrainingData.specifics?.specific && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                <span className="font-medium text-slate-400">{tr('graph.condition')}</span>
                <span className="bg-slate-100 rounded px-1.5 py-0.5">{selectedTrainingData.specifics.specific}</span>
              </span>
            )}
            {selectedTrainingData.specifics?.weather && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                <span className="font-medium text-slate-400">{tr('graph.weather')}</span>
                <span className="bg-slate-100 rounded px-1.5 py-0.5">{selectedTrainingData.specifics.weather}</span>
              </span>
            )}
            {(selectedTrainingData.comments || selectedTrainingData.description) && (
              <span className="text-[11px] text-slate-500 italic truncate max-w-xs">
                {selectedTrainingData.comments || selectedTrainingData.description}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TrainingGraph;
