import React, { useState, useEffect, useRef } from 'react';
import { formatDuration, formatDistance, formatSpeed, formatPace } from '../../utils/fitAnalysisUtils';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import LapsBarChart from './LapsBarChart';
import LactateModal from './LactateModal';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';

function exportLapsCSV(laps, training, user) {
  if (!laps?.length) return;
  const isRun = (training?.sport || '').toLowerCase().includes('run');
  const rows = laps.map((lap, i) => {
    const time = lap.moving_time || lap.totalTimerTime || lap.totalElapsedTime || lap.elapsed_time || 0;
    const dist = lap.totalDistance ?? lap.total_distance ?? lap.distance ?? 0;
    const power = lap.avgPower ?? lap.avg_power ?? lap.average_watts ?? '';
    const hr = lap.avgHeartRate ?? lap.avg_heart_rate ?? lap.average_heartrate ?? '';
    const cadence = lap.avgCadence ?? lap.avg_cadence ?? lap.average_cadence ?? '';
    const lactate = lap.lactate ?? '';
    const speedMps = lap.avgSpeed ?? lap.average_speed ?? lap.avg_speed ?? null;
    const pace = isRun && speedMps ? (1000 / speedMps / 60).toFixed(2) : '';
    return {
      lap: i + 1,
      duration_s: Math.round(time),
      distance_m: Math.round(dist),
      avg_power_w: power !== '' ? Math.round(Number(power)) : '',
      avg_hr_bpm: hr !== '' ? Math.round(Number(hr)) : '',
      avg_cadence: cadence !== '' ? Math.round(Number(cadence)) : '',
      pace_min_per_km: pace,
      lactate_mmol: lactate,
    };
  });
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(','),
    ...rows.map(r => headers.map(h => r[h] ?? '').join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const name = training?.titleManual || training?.titleAuto || training?.originalFileName || 'laps';
  a.href = url;
  a.download = `${name.replace(/[^a-z0-9]/gi, '_')}_laps.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Scroll only the laps rows — max height uses dvh so chart + zones fit better on small screens */
const LAPS_LIST_SCROLL_CLASS =
  'overflow-x-auto overflow-y-auto max-h-[min(34dvh,19rem)] sm:max-h-[min(38dvh,23rem)] md:max-h-[min(42dvh,28rem)] overscroll-y-contain touch-pan-y';

/** No internal scroll — parent container handles scrolling (e.g. bottom sheet portal) */
const LAPS_LIST_FULL_CLASS =
  'overflow-x-auto';

const METRIC_LABELS = {
  sprint5s: '5s', attack1min: '1min', vo2max5min: '5min',
  threshold20min: '20min', endurance60min: '60min',
};

// ── Interval-type colour coding (mirrors CalendarView heuristic) ──
const LAP_TYPE_COLORS = { warmup: '#fbbf24', work: 'var(--lc-brand-ink-2)', recovery: '#6ee7b7', cooldown: '#38bdf8', rest: 'var(--lc-line-300)' };

function detectLapTypeLocal(lap, index, total) {
  const it = lap?.intervalType;
  if (it && LAP_TYPE_COLORS[it]) return it;
  const name = String(lap?.name || '').toLowerCase();
  if (/warm.?up|rozeh/i.test(name)) return 'warmup';
  if (/cool.?down|zklidn/i.test(name)) return 'cooldown';
  if (/recov|odpoc|rest/i.test(name)) return 'recovery';
  if (/interval|work|int\s*\d/i.test(name)) return 'work';
  const dist = Number(lap?.distance || lap?.totalDistance || 0);
  const dur = Number(lap?.elapsed_time || lap?.totalElapsedTime || lap?.duration || 0);
  if (dist > 0 && dist < 200) return 'recovery';
  if (dist > 0 && dur > 0 && dur / (dist / 1000) > 480) return 'recovery';
  if (index === 0 && total > 2) return 'warmup';
  if (index === total - 1 && total > 2) return 'cooldown';
  if (total >= 5) return index % 2 === 1 ? 'work' : 'recovery';
  return 'work';
}

const LapsTable = ({ training, onUpdate, user, selectedLapNumber = null, onSelectLapNumber = null, fullHeight = false, onOpenLactateForm = null, disableZoom = false, hideChart = false, highlightMetric = null, radarWatts = null }) => {
  const { t: tr } = useTranslation('training');
  const [lactateModalOpen, setLactateModalOpen] = useState(false);
  const [initialLapIndex, setInitialLapIndex] = useState(null);
  const [lactateSaved, setLactateSaved] = useState(false);
  // Internal selection state — owns selection when parent doesn't provide a handler,
  // and mirrors parent selection when it does (so the scroll effect always works).
  const [internalSelectedLap, setInternalSelectedLap] = useState(null);
  const effectiveSelectedLap = selectedLapNumber ?? internalSelectedLap;
  const handleSelectLap = (lapNumber) => {
    setInternalSelectedLap(lapNumber);   // always update local (drives scroll effect)
    onSelectLapNumber?.(lapNumber);      // also propagate to parent if connected
  };
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);
  const sportLower = (training?.sport || '').toLowerCase();
  const isRun = sportLower.includes('run') || sportLower === 'walk' || sportLower === 'hike';
  const isSwim = sportLower.includes('swim');
  const unitSystem = user?.units?.distance === 'imperial' ? 'imperial' : 'metric';

  const formatSwimPace = (speedMps) => {
    const spd = Number(speedMps);
    if (!Number.isFinite(spd) || spd <= 0) return '-';

    const secondsPer100 = unitSystem === 'imperial'
      ? 109.361 / spd // s/100yd
      : 100 / spd; // s/100m

    const secRounded = Math.round(secondsPer100);
    const minutes = Math.floor(secRounded / 60);
    const secs = Math.max(0, secRounded % 60);
    return `${minutes}:${String(secs).padStart(2, '0')}/${unitSystem === 'imperial' ? '100y' : '100m'}`;
  };
  
  // Additional safety check - ensure no duplicates in the component
  const uniqueLaps = React.useMemo(() => {
    if (!training || !training.laps || !Array.isArray(training.laps)) return [];
    
    console.log('LapsTable: Processing laps, count:', training.laps.length);
    
    const seen = new Map();
    const unique = [];
    
    training.laps.forEach((lap, index) => {
      // Strategy 1: Use startTime or start_date as primary identifier
      const startTime = lap.startTime || lap.start_time || lap.start_date;
      if (startTime) {
        const key = `time_${startTime}`;
        if (seen.has(key)) {
          console.warn(`LapsTable: Duplicate lap by startTime at index ${index}:`, {
            index,
            startTime,
            elapsedTime: lap.moving_time || lap.totalTimerTime || lap.totalElapsedTime || lap.elapsed_time,
            distance: lap.totalDistance || lap.distance,
            power: lap.avgPower || lap.average_watts
          });
          return; // Skip this duplicate
        }
        seen.set(key, true);
        unique.push(lap);
        return;
      }
      
      // Strategy 2: Use _id if available
      if (lap._id) {
        const idStr = lap._id.toString();
        if (seen.has(`id_${idStr}`)) {
          console.warn(`LapsTable: Duplicate lap by _id at index ${index}`);
          return; // Skip this duplicate
        }
        seen.set(`id_${idStr}`, true);
        unique.push(lap);
        return;
      }
      
      // Strategy 3: Use combination of properties (without index to detect true duplicates)
      const elapsedTime = lap.moving_time || lap.totalTimerTime || lap.totalElapsedTime || lap.total_elapsed_time || lap.elapsed_time || 0;
      const distance = lap.totalDistance || lap.total_distance || lap.distance || 0;
      const power = lap.avgPower || lap.avg_power || lap.average_watts || 0;
      const hr = lap.avgHeartRate || lap.avg_heart_rate || lap.average_heartrate || 0;
      
      // Create a key without index - if two laps have same values, they're duplicates
      const key = `t${Math.round(elapsedTime)}_d${Math.round(distance)}_p${Math.round(power)}_hr${Math.round(hr)}`;
      
      if (seen.has(key)) {
        console.warn(`LapsTable: Duplicate lap at index ${index}:`, {
          index,
          elapsedTime,
          distance,
          power,
          hr,
          existingIndex: seen.get(key)
        });
        return; // Skip this duplicate
      }
      seen.set(key, index); // Store index for reference
      unique.push(lap);
    });
    
    if (unique.length !== training.laps.length) {
      console.log(`LapsTable: Removed ${training.laps.length - unique.length} duplicate laps. Original: ${training.laps.length}, Unique: ${unique.length}`);
    }
    
    return unique;
  }, [training]);

  const lapRefs = useRef({});
  const tableContainerRef = useRef(null);

  useEffect(() => {
    if (effectiveSelectedLap == null) return;
    const el = lapRefs.current[effectiveSelectedLap];
    if (!el) return;

    if (fullHeight) {
      // fullHeight mode: the inner div is not overflow-y scrollable;
      // the outer sheet/page container is. scrollIntoView walks up the DOM
      // to find the real scrollable ancestor automatically.
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      // Bounded inner container: scroll within the table's own overflow div
      const container = tableContainerRef.current;
      if (!container) return;
      const elRect = el.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const relativeTop = elRect.top - containerRect.top;
      const centerOffset = relativeTop - container.clientHeight / 2 + el.clientHeight / 2;
      container.scrollBy({ top: centerOffset, behavior: 'smooth' });
    }
  }, [effectiveSelectedLap, fullHeight]);

  if (!training || !training.laps || uniqueLaps.length === 0) return null;

  const handleLactateSaved = async (trainingId) => {
    if (onUpdate) await onUpdate(trainingId);
    setLactateSaved(true);
    setTimeout(() => setLactateSaved(false), 3000);
  };

  if (isMobile) {
    const scrollClass = fullHeight ? LAPS_LIST_FULL_CLASS : LAPS_LIST_SCROLL_CLASS;
    return (
      <div>
        <LactateModal
          isOpen={lactateModalOpen}
          onClose={() => { setLactateModalOpen(false); setInitialLapIndex(null); }}
          training={training}
          user={user}
          onSaved={handleLactateSaved}
          initialLapIndex={initialLapIndex}
        />

        <div className="flex justify-between items-center mb-3">
          <h3 className="text-sm font-bold text-gray-900">
            {tr('laps.title')}
            {lactateSaved && <span className="ml-2 text-xs font-normal text-green-600">{tr('laps.saved')}</span>}
          </h3>
          <div className="flex items-center gap-2">
            <button
              onClick={() => exportLapsCSV(uniqueLaps, training, user)}
              className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors"
              title={tr('laps.exportTip')}
            >
              <ArrowDownTrayIcon className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                if (onOpenLactateForm) { onOpenLactateForm(null); }
                else { setInitialLapIndex(null); setLactateModalOpen(true); }
              }}
              className="px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-medium shadow-sm transition-colors active:bg-primary-dark"
            >
              {tr('laps.addLactate')}
            </button>
          </div>
        </div>

        {/* Lap bar overview — sticky so it stays visible while scrolling laps */}
        {!hideChart && (
          <div className="sticky top-0 z-10 bg-white pb-2 -mx-1 px-1">
            <LapsBarChart
              laps={uniqueLaps}
              selectedLapNumber={effectiveSelectedLap}
              onSelect={handleSelectLap}
              sport={training?.sport}
              disableZoom={disableZoom}
            />
          </div>
        )}

        <div ref={tableContainerRef} className={`${scrollClass} rounded-xl border border-gray-200 bg-white`}>
          <div className="divide-y divide-gray-100">
            {uniqueLaps.map((lap, index) => {
              const lapNumber = lap?.lapNumber ?? (index + 1);
              const isSelected = effectiveSelectedLap != null && String(lapNumber) === String(effectiveSelectedLap);
              const lapType = detectLapTypeLocal(lap, index, uniqueLaps.length);
              const lapTypeColor = LAP_TYPE_COLORS[lapType] || 'var(--lc-line-300)';
              const time = formatDuration(lap.moving_time || lap.totalTimerTime || lap.totalElapsedTime || lap.elapsed_time);
              const distanceMeters =
                lap.totalDistance ?? lap.total_distance ?? lap.distance ?? lap.distanceMeters ?? lap.distance_meters ?? 0;
              const dist = formatDistance(distanceMeters, user, { swim: isSwim, assumeMeters: true });

              const speedMps =
                lap.avgSpeed ?? lap.average_speed ?? lap.avg_speed ?? lap.averageSpeed ?? lap.speed ?? null;

              const pace = isRun
                ? formatPace(speedMps)
                : isSwim
                  ? formatSwimPace(speedMps)
                  : formatSpeed(speedMps, user);

              const hr =
                lap.avgHeartRate ?? lap.avg_heart_rate ?? lap.average_heartrate ?? lap.averageHeartRate ?? lap.heartRate ?? 0;

              const power =
                lap.avgPower ?? lap.avg_power ?? lap.average_watts ?? lap.averageWatts ?? 0;

              const cadence =
                lap.avgCadence ?? lap.avg_cadence ?? lap.average_cadence ?? lap.averageCadence ?? lap.cadence ?? 0;

              const elevationGain = lap.total_elevation_gain ?? lap.elevation_gain ?? lap.totalAscent ?? lap.total_ascent ?? null;
              const elevationLoss = lap.total_descent ?? lap.elevation_loss ?? lap.descent ?? null;
              let elevation = null;
              if (Number.isFinite(Number(elevationGain)) && Number.isFinite(Number(elevationLoss))) {
                elevation = Math.round(Number(elevationGain) - Number(elevationLoss));
              } else if (Number.isFinite(Number(elevationGain))) {
                elevation = Math.round(Number(elevationGain));
              } else if (Number.isFinite(Number(elevationLoss))) {
                elevation = -Math.round(Math.abs(Number(elevationLoss)));
              }

              return (
                <div
                  key={index}
                  ref={el => { lapRefs.current[lapNumber] = el; }}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectLap(isSelected ? null : lapNumber)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') handleSelectLap(isSelected ? null : lapNumber); }}
                  className={`w-full text-left px-3 py-3.5 flex items-center gap-3 transition-colors touch-manipulation cursor-pointer ${
                    isSelected
                      ? 'bg-primary/10'
                      : lap.lactate
                        ? 'bg-primary/5'
                        : 'active:bg-gray-50'
                  }`}
                  style={{ WebkitTapHighlightColor: 'transparent', borderLeft: `4px solid ${isSelected ? 'var(--color-primary, var(--lc-brand-ink-2))' : lapTypeColor}` }}
                >
                  {/* Lap number + type dot */}
                  <div className="w-8 shrink-0 text-center">
                    <span className={`text-sm font-bold ${isSelected ? 'text-primary' : 'text-gray-500'}`}>
                      {index + 1}
                    </span>
                    <span className="block mx-auto mt-0.5 w-1.5 h-1.5 rounded-full" style={{ backgroundColor: lapTypeColor }} title={tr(`lapType.${lapType}`)} />
                  </div>

                  {/* Main info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      {dist && dist !== '0 m' && dist !== '0.0 km' && (
                        <span className="text-base font-bold text-gray-900">{dist}</span>
                      )}
                      <span className="text-base font-semibold text-gray-600">{time}</span>
                      {pace && pace !== '-' && (
                        <span className="text-sm text-gray-500">{pace}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-1 flex-wrap">
                      {hr > 0 && (
                        <span className="text-xs font-medium text-red-500">♥ {Math.round(hr)} bpm</span>
                      )}
                      {!isSwim && power > 0 && (
                        <span className="text-xs font-medium text-purple-600">{Math.round(power)} W</span>
                      )}
                      {!isSwim && isSelected && highlightMetric && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700 text-[10px] font-bold leading-none">
                          {tr('laps.best', { duration: METRIC_LABELS[highlightMetric] || '' })}
                          {radarWatts > 0 && ` · ${radarWatts}W`}
                        </span>
                      )}
                      {isSwim && cadence > 0 && (
                        <span className="text-xs font-medium text-gray-600">{Math.round(cadence)} rpm</span>
                      )}
                      {elevation !== null && elevation !== 0 && (
                        <span className="text-xs font-medium text-emerald-600">{elevation > 0 ? '+' : ''}{elevation} m</span>
                      )}
                      {lap.lactate && (
                        <span className="text-xs font-bold text-primary">{lap.lactate.toFixed(1)} mmol/L</span>
                      )}
                    </div>
                  </div>

                  {/* Lactate add button */}
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={e => {
                      e.stopPropagation();
                      if (onOpenLactateForm) { onOpenLactateForm(index); }
                      else { setInitialLapIndex(index); setLactateModalOpen(true); }
                    }}
                    className="shrink-0 px-2 py-1 rounded-lg border border-gray-200 text-[10px] font-semibold text-gray-500 hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-colors touch-manipulation"
                  >
                    {lap.lactate ? lap.lactate.toFixed(1) : '+ La'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <LactateModal
        isOpen={lactateModalOpen}
        onClose={() => setLactateModalOpen(false)}
        training={training}
        user={user}
        onSaved={handleLactateSaved}
      />

      {/* Discoverability nudge — many users don't realise they can attach
          blood-lactate samples to existing workout intervals. Show a slim
          banner above the table on the first workout where nothing has
          been recorded yet. Hidden once any lap has a value. */}
      {uniqueLaps.length > 0 &&
        !uniqueLaps.some((l) => Number.isFinite(Number(l?.lactate)) && Number(l.lactate) > 0) && (
          <div className="mb-3 flex items-start gap-2 p-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 text-xs sm:text-sm">
            <span className="text-base shrink-0" aria-hidden>🩸</span>
            <div className="flex-1">
              <div className="font-semibold text-gray-900">{tr('laps.nudgeTitle')}</div>
              <p className="text-xs text-gray-600 mt-0.5">
                <Trans i18nKey="training:laps.nudgeBody" components={{ 0: <span className="font-semibold text-primary" /> }} />
              </p>
            </div>
          </div>
        )}

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
        <div className="flex items-center gap-3">
          <h3 className="text-base sm:text-lg md:text-xl font-semibold text-gray-900">{tr('intervals')}</h3>
          {lactateSaved && <span className="text-xs font-medium text-green-600 bg-green-50 px-2 py-0.5 rounded-full">{tr('laps.lactateSaved')}</span>}
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => exportLapsCSV(uniqueLaps, training, user)}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors"
            title={tr('laps.exportIntervalsTip')}
          >
            <ArrowDownTrayIcon className="w-3.5 h-3.5" />
            {tr('laps.exportCsv')}
          </button>
          <button
            onClick={() => { if (onOpenLactateForm) { onOpenLactateForm(null); } else { setLactateModalOpen(true); } }}
            className="flex-1 sm:flex-none px-3 sm:px-4 py-1.5 sm:py-2 bg-primary text-white rounded-xl hover:bg-primary-dark text-xs sm:text-sm shadow-md transition-colors"
          >
            {tr('laps.addLactate')}
          </button>
        </div>
      </div>

      {/* Interval-type legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mb-3 text-[11px] text-gray-500">
        {['warmup', 'work', 'recovery', 'cooldown'].map((t) => (
          <span key={t} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: LAP_TYPE_COLORS[t] }} />
            {tr(`lapType.${t}`)}
          </span>
        ))}
      </div>

      {/* Lap bar overview */}
      <LapsBarChart
        laps={uniqueLaps}
        selectedLapNumber={effectiveSelectedLap}
        onSelect={handleSelectLap}
        sport={training?.sport}
        disableZoom={disableZoom}
      />

      <div
        ref={tableContainerRef}
        className={`${fullHeight ? LAPS_LIST_FULL_CLASS : LAPS_LIST_SCROLL_CLASS} rounded-2xl border border-white/40 bg-white/60 backdrop-blur-sm shadow-lg -mx-2 sm:mx-0 min-h-0`}
      >
        <table className="min-w-full divide-y divide-gray-200/50">
          <thead className="bg-white/80 backdrop-blur-sm sticky top-0 z-10">
            <tr>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">#</th>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('time')}</th>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('distance')}</th>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">
                {(isRun || isSwim) ? tr('avgPace') : tr('avgSpeed')}
              </th>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('avgHr')}</th>
              {!isSwim && (
                <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('avgPower')}</th>
              )}
              {isSwim && (
                <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('avgCadence')}</th>
              )}
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('elevation')}</th>
              <th className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-left text-xs font-medium text-gray-600 uppercase">{tr('lactate')}</th>
            </tr>
          </thead>
          <tbody className="bg-white/40 backdrop-blur-sm divide-y divide-gray-200/30">
            {uniqueLaps.map((lap, index) => {
              const lapNumber = lap?.lapNumber ?? (index + 1);
              const isSelected = effectiveSelectedLap != null && String(lapNumber) === String(effectiveSelectedLap);
              const lapType = detectLapTypeLocal(lap, index, uniqueLaps.length);
              const lapTypeColor = LAP_TYPE_COLORS[lapType] || 'var(--lc-line-300)';

              const distanceMeters =
                lap.totalDistance ??
                lap.total_distance ??
                lap.distance ??
                lap.distanceMeters ??
                lap.distance_meters ??
                0;
              const speedMps =
                lap.avgSpeed ??
                lap.average_speed ??
                lap.avg_speed ??
                lap.averageSpeed ??
                lap.speed ??
                null;
              const hr =
                lap.avgHeartRate ??
                lap.avg_heart_rate ??
                lap.average_heartrate ??
                lap.averageHeartRate ??
                lap.heartRate ??
                0;
              const power =
                lap.avgPower ??
                lap.avg_power ??
                lap.average_watts ??
                lap.averageWatts ??
                0;

              const cadence =
                lap.avgCadence ??
                lap.avg_cadence ??
                lap.average_cadence ??
                lap.averageCadence ??
                lap.cadence ??
                0;

              const elevationGain = lap.total_elevation_gain ?? lap.elevation_gain ?? lap.totalAscent ?? lap.total_ascent ?? null;
              const elevationLoss = lap.total_descent ?? lap.elevation_loss ?? lap.descent ?? null;
              let elevation = null;
              if (Number.isFinite(Number(elevationGain)) && Number.isFinite(Number(elevationLoss))) {
                elevation = Math.round(Number(elevationGain) - Number(elevationLoss));
              } else if (Number.isFinite(Number(elevationGain))) {
                elevation = Math.round(Number(elevationGain));
              } else if (Number.isFinite(Number(elevationLoss))) {
                elevation = -Math.round(Math.abs(Number(elevationLoss)));
              }

              const paceCell = isRun
                ? formatPace(speedMps)
                : isSwim
                  ? formatSwimPace(speedMps)
                  : formatSpeed(speedMps, user);

              return (
              <tr
                key={index}
                onClick={() => handleSelectLap(isSelected ? null : lapNumber)}
                ref={(el) => { if (el) lapRefs.current[lapNumber] = el; }}
                className={`transition-colors hover:bg-white/60 cursor-pointer ${lap.lactate ? 'bg-primary/10' : ''} ${isSelected ? 'ring-2 ring-primary/30 bg-primary/5' : ''}`}
                style={{ borderLeft: `4px solid ${lapTypeColor}` }}
                title={tr(`lapType.${lapType}`)}
              >
                <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm font-medium text-gray-900">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: lapTypeColor }} />
                    {index + 1}
                  </span>
                </td>
                <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">{formatDuration(lap.moving_time || lap.totalTimerTime || lap.totalElapsedTime || lap.elapsed_time)}</td>
                  <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">
                    {formatDistance(distanceMeters, user, { swim: isSwim, assumeMeters: true })}
                  </td>
                <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">
                  {paceCell}
                </td>
                  <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">{hr > 0 ? `${Math.round(hr)} bpm` : '-'}</td>
                {!isSwim && (
                  <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">
                    {power > 0 ? `${Math.round(power)} W` : '-'}
                    {isSelected && highlightMetric && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700 text-[10px] font-bold leading-none">
                        {tr('laps.best', { duration: METRIC_LABELS[highlightMetric] || '' })}
                        {radarWatts > 0 && ` · ${radarWatts}W`}
                      </span>
                    )}
                  </td>
                )}
                {isSwim && (
                  <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">{cadence > 0 ? `${Math.round(cadence)} rpm` : '-'}</td>
                )}
                <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm text-gray-700">
                  {elevation !== null && elevation !== 0 ? `${elevation > 0 ? '+' : ''}${elevation} m` : '-'}
                </td>
                <td className="px-2 sm:px-3 md:px-4 py-2 sm:py-3 text-xs sm:text-sm">
                  <span
                    className={lap.lactate
                      ? 'font-semibold text-primary-dark'
                      // Stronger styling on the empty state so it's obvious this is clickable
                      : 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium cursor-pointer hover:bg-primary/20 transition-colors'}
                    onClick={(e) => { e.stopPropagation(); if (onOpenLactateForm) { onOpenLactateForm(index); } else { setInitialLapIndex(index); setLactateModalOpen(true); } }}
                    title={lap.lactate ? undefined : tr('laps.clickAdd')}
                  >
                    {lap.lactate ? `${lap.lactate.toFixed(1)} mmol/L` : tr('laps.addDrop')}
                  </span>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default LapsTable;

