import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ClockIcon, MapPinIcon, HeartIcon, BoltIcon, PencilIcon, CheckIcon, XMarkIcon, CpuChipIcon } from '@heroicons/react/24/outline';
import ReactECharts from 'echarts-for-react';
import { formatDuration, formatDistance, prepareTrainingChartData } from '../../utils/fitAnalysisUtils';
import { updateFitTraining, getAllTitles } from '../../services/api';
import api from '../../services/api';
import { formatSpeedForUser } from '../../utils/unitsConverter';
import { useCategories } from '../../context/CategoryContext';
import { fmtViewerPaceBare, viewerPaceSuffix } from '../../utils/viewerUnits';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';
import tc from '../../i18n/content';
import { resolveThemeColors } from '../../utils/themeColors';

/** Display / edit string for training name (covers FIT + regular + model variants). */
function getTrainingTitleString(t) {
  if (!t) return '';
  return t.titleManual || t.titleAuto || t.title || t.originalFileName || '';
}

const TrainingStats = ({ training, onDelete, onUpdate, user, isMobile: isMobileProp, hideCategory = false, hideTitle = false }) => {
  const { t: tr } = useTranslation('training');
  const [isMobileLocal, setIsMobileLocal] = useState(typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const h = () => setIsMobileLocal(window.innerWidth < 768);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);
  const isMobile = isMobileProp !== undefined ? isMobileProp : isMobileLocal;
  const { categories, getCategoryStyle } = useCategories();
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [isEditingCategory, setIsEditingCategory] = useState(false);
  const [title, setTitle] = useState(() => getTrainingTitleString(training));
  const [description, setDescription] = useState(training?.description || '');
  const [category, setCategory] = useState(training?.category || '');
  const [saving, setSaving] = useState(false);
  const [allTitles, setAllTitles] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [filteredTitles, setFilteredTitles] = useState([]);
  const titleInputRef = useRef(null);
  const suggestionsRef = useRef(null);
  const [intervalModalOpen, setIntervalModalOpen] = useState(false);
  const [selectedLapIndices, setSelectedLapIndices] = useState([]);
  const [pendingPayload, setPendingPayload] = useState(null);
  const [modalError, setModalError] = useState('');
  const [userFTP, setUserFTP] = useState(null);
  const [userProfile, setUserProfile] = useState(null);

  // Load user profile for FTP and threshold pace
  useEffect(() => {
    const loadUserProfile = async () => {
      try {
        const response = await api.get('/user/profile');
        const profileData = response.data;
        setUserProfile(profileData);
        // Get FTP from power zones (LTP2) or zone5 min (which is typically FTP)
        const ftp = profileData.powerZones?.cycling?.lt2 || 
                   profileData.powerZones?.cycling?.zone5?.min || 
                   null;
        setUserFTP(ftp);
      } catch (error) {
        console.error('Error loading user profile:', error);
      }
    };
    if (training) {
      loadUserProfile();
    }
  }, [training]);

  // Update state when training changes
  useEffect(() => {
    if (training) {
      setTitle(getTrainingTitleString(training));
      setDescription(training.description || '');
      setCategory(training.category || '');
    }
  }, [training]);

  // Load all titles when editing starts
  useEffect(() => {
    if (isEditingTitle) {
      getAllTitles().then(titles => {
        setAllTitles(titles);
        setFilteredTitles(titles); // Zobrazit všechny titles na začátku
        setShowSuggestions(titles.length > 0); // Zobrazit dropdown hned
      }).catch(err => console.error('Error loading titles:', err));
    }
  }, [isEditingTitle]);

  // Filter titles based on input
  useEffect(() => {
    if (title.trim() === '') {
      setFilteredTitles(allTitles);
      setShowSuggestions(allTitles.length > 0);
    } else {
      const filtered = allTitles.filter(t => 
        t.toLowerCase().includes(title.toLowerCase())
      );
      setFilteredTitles(filtered);
      setShowSuggestions(filtered.length > 0);
    }
  }, [title, allTitles]);

  // Handle click outside to close suggestions
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target) &&
        titleInputRef.current &&
        !titleInputRef.current.contains(event.target)
      ) {
        setShowSuggestions(false);
      }
    };

    if (isEditingTitle) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isEditingTitle]);

  const getLapDurationSeconds = (lap = {}) => {
    // Prefer moving time (exclude stopped time) so stats reflect only time when moving
    const candidates = [
      lap.moving_time,
      lap.totalTimerTime,
      lap.total_timer_time,
      lap.totalElapsedTime,
      lap.total_elapsed_time,
      lap.elapsed_time,
      lap.duration
    ];

    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null) continue;
      const numeric = typeof candidate === 'number' ? candidate : parseFloat(candidate);
      if (!Number.isNaN(numeric) && numeric > 0) {
        return numeric;
      }
    }

    return 0;
  };

  const getLapPowerValue = (lap = {}) => {
    const candidates = [
      lap.avgPower,
      lap.avg_power,
      lap.average_watts,
      lap.average_watt,
      lap.power,
      lap.maxPower,
      lap.max_power,
      lap.max_watts,
      lap.normalizedPower
    ];

    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null) continue;
      const numeric = typeof candidate === 'number' ? candidate : parseFloat(candidate);
      if (!Number.isNaN(numeric)) {
        return numeric;
      }
    }

    return null;
  };

  const lapDetails = useMemo(() => {
    if (!training || !training.laps || training.laps.length === 0) return [];

    const laps = training.laps;
    const recordsStartMs = training?.records?.[0]?.timestamp
      ? new Date(training.records[0].timestamp).getTime()
      : training?.timestamp
        ? new Date(training.timestamp).getTime()
        : null;

    const details = [];
    let fallbackCumulative = 0;
    let lastEnd = 0;

    laps.forEach((lap, index) => {
      const duration = getLapDurationSeconds(lap);
      let start = fallbackCumulative;

      if (lap.startTime) {
        const lapStart = new Date(lap.startTime).getTime();
        if (recordsStartMs) {
          start = Math.max(0, (lapStart - recordsStartMs) / 1000);
        }
      }

      const end = start + duration;
      let rest = 0;
      if (index > 0) {
        rest = Math.max(0, start - lastEnd);
      }

      fallbackCumulative = end;
      lastEnd = end;

      details.push({
        index,
        duration,
        start,
        end,
        rest,
        power: getLapPowerValue(lap),
        heartRate: lap.avgHeartRate || lap.maxHeartRate || lap.average_heartrate || lap.max_heartrate || null,
        lactate: lap.lactate ?? null
      });
    });

    return details;
  }, [training]);

  const computeRecommendedLapSelection = useMemo(() => {
    return (laps = []) => {
      if (!Array.isArray(laps) || laps.length === 0 || lapDetails.length === 0) return [];

      const longCandidates = lapDetails.filter(lap => lap.duration >= 20 * 60);
      if (longCandidates.length > 0) {
        return longCandidates.map(lap => lap.index);
      }

      const durations = lapDetails.map(lap => lap.duration);
      const maxDuration = Math.max(...durations);
      const dynamicThreshold = Math.max(15 * 60, maxDuration * 0.6);
      const dynamicCandidates = lapDetails.filter(lap => lap.duration >= dynamicThreshold);
      if (dynamicCandidates.length > 0) {
        return dynamicCandidates.map(lap => lap.index);
      }

      const powered = lapDetails
        .filter(lap => lap.power !== null && lap.power > 0)
        .sort((a, b) => b.duration - a.duration);
      if (powered.length > 0) {
        return powered.slice(0, Math.min(10, powered.length)).map(lap => lap.index);
      }

      return lapDetails
        .slice(0, Math.min(5, lapDetails.length))
        .map(lap => lap.index);
    };
  }, [lapDetails]);

  const trainingChartOption = useMemo(() => {
    if (!training || !training.records || training.records.length === 0) return null;
    const chartData = prepareTrainingChartData(training);
    if (!chartData) return null;

    const times = chartData.records.map(r => r.timeFromStart / 60);
    const speedSeries = chartData.records.map((r, idx) => [times[idx], r.speed !== null ? r.speed : null]);
    const heartRateSeries = chartData.records.map((r, idx) => [times[idx], r.heartRate !== null ? r.heartRate : null]);
    const powerSeries = chartData.records.map((r, idx) => [times[idx], r.power !== null ? r.power : null]);

    const markAreas = selectedLapIndices
      .map(index => {
        const detail = lapDetails.find(l => l.index === index);
        if (!detail) return null;
        return [
          {
            name: `Interval ${index + 1}`,
            xAxis: (detail.start / 60).toFixed(3)
          },
          {
            xAxis: (detail.end / 60).toFixed(3)
          }
        ];
      })
      .filter(Boolean);

    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const lines = params
            .filter(p => p.value !== null && p.value !== undefined)
            .map(p => {
              if (p.seriesName === tr('speed')) {
                const speedMps = p.value[1] / 3.6; // Convert km/h to m/s
                const formatted = formatSpeedForUser(speedMps, user);
                return `${p.seriesName}: ${formatted}`;
              }
              if (p.seriesName === tr('log.heartRateCol')) {
                return `${p.seriesName}: ${Math.round(p.value[1])} bpm`;
              }
              if (p.seriesName === tr('power')) {
                return `${p.seriesName}: ${Math.round(p.value[1])} W`;
              }
              return '';
            })
            .filter(Boolean);
          const timeMinutes = params[0]?.value ? params[0].value[0] : 0;
          const minutes = Math.floor(timeMinutes);
          const seconds = Math.round((timeMinutes - minutes) * 60);
          const header = `Time: ${minutes}:${seconds.toString().padStart(2, '0')} min`;
          return [header, ...lines].join('<br />');
        }
      },
      legend: {
        data: [tr('speed'), tr('log.heartRateCol'), tr('power')]
      },
      grid: {
        left: 50,
        right: 70,
        top: 40,
        bottom: 50
      },
      xAxis: {
        type: 'value',
        name: tr('stats.timeMin'),
        min: 0,
        max: Math.ceil((chartData.maxTime || 0) / 60),
        boundaryGap: false
      },
      yAxis: [
        {
          type: 'value',
          name: user?.units?.distance === 'imperial' ? tr('stats.speedMph') : tr('stats.speedKmh'),
          position: 'left',
          min: 0,
          max: chartData.maxSpeed ? Math.ceil(chartData.maxSpeed * (user?.units?.distance === 'imperial' ? 0.621371 : 1) * 1.1) : (user?.units?.distance === 'imperial' ? 6 : 10)
        },
        {
          type: 'value',
          name: tr('stats.hrBpm'),
          position: 'right',
          offset: 50,
          min: 0,
          max: chartData.maxHeartRate ? Math.ceil(chartData.maxHeartRate * 1.1) : 200
        },
        {
          type: 'value',
          name: tr('log.powerW'),
          position: 'right',
          min: 0,
          max: chartData.maxPower ? Math.ceil(chartData.maxPower * 1.1) : 400
        }
      ],
      series: [
        {
          name: tr('speed'),
          type: 'line',
          showSymbol: false,
          smooth: true,
          data: speedSeries,
          yAxisIndex: 0
        },
        {
          name: tr('log.heartRateCol'),
          type: 'line',
          showSymbol: false,
          smooth: true,
          data: heartRateSeries,
          yAxisIndex: 1
        },
        {
          name: tr('power'),
          type: 'line',
          showSymbol: false,
          smooth: true,
          data: powerSeries,
          yAxisIndex: 2,
          areaStyle: {
            opacity: 0.1
          },
          markArea: markAreas.length > 0 ? { itemStyle: { opacity: 0.1, color: '#60a5fa' }, data: markAreas } : undefined
        }
      ]
    };
  }, [training, lapDetails, selectedLapIndices, user, tr]);

  // Calculate metrics (must be before early return)
  const calculateTSS = useMemo(() => {
    const seconds = training?.totalTimerTime || training?.moving_time || training?.totalElapsedTime || 0;
    if (seconds === 0) return null;
    
    const sport = training?.sport || '';
    const isRun = sport && (sport.toLowerCase().includes('run') || sport.toLowerCase() === 'running');
    const isSwim = sport && (sport.toLowerCase().includes('swim') || sport.toLowerCase() === 'swimming');
    
    // For running: calculate TSS from pace
    if (isRun && training?.avgSpeed && training.avgSpeed > 0) {
      const avgPaceSeconds = Math.round(1000 / training.avgSpeed); // seconds per km
      const thresholdPace = userProfile?.powerZones?.running?.lt2 || userProfile?.runningZones?.lt2 || null;
      let referencePace = thresholdPace;
      // If no threshold pace from profile, use average pace as reference (intensity = 1.0)
      if (!referencePace || referencePace <= 0) {
        referencePace = avgPaceSeconds;
      }
      // Running TSS formula: TSS = (seconds * (referencePace / avgPace)^2) / 3600 * 100
      const intensityRatio = referencePace / avgPaceSeconds; // > 1 if faster than reference
      const tss = Math.round((seconds * Math.pow(intensityRatio, 2)) / 3600 * 100);
      return { value: tss, estimated: !thresholdPace };
    }
    
    // For swimming: calculate TSS from pace
    if (isSwim && training?.avgSpeed && training.avgSpeed > 0) {
      const avgPaceSeconds = Math.round(100 / training.avgSpeed); // seconds per 100m
      const thresholdSwimPace = userProfile?.powerZones?.swimming?.lt2 || null;
      let referencePace = thresholdSwimPace;
      // If no threshold pace from profile, use average pace as reference (intensity = 1.0)
      if (!referencePace || referencePace <= 0) {
        referencePace = avgPaceSeconds;
      }
      // Swimming TSS formula: TSS = (seconds * (referencePace / avgPace)^2) / 3600 * 100
      const intensityRatio = referencePace / avgPaceSeconds; // > 1 if faster than reference
      const tss = Math.round((seconds * Math.pow(intensityRatio, 2)) / 3600 * 100);
      return { value: tss, estimated: !thresholdSwimPace };
    }
    
    // For cycling: calculate TSS from power (use NP when available)
    const npOrAvg = training?.normalizedPower ?? training?.avgPower;
    if (!npOrAvg) return null;
    
    // If FTP is available, calculate proper TSS
    if (userFTP && userFTP > 0) {
      // TSS formula: TSS = (seconds * NP^2) / (FTP^2 * 3600) * 100
      const tss = (seconds * Math.pow(npOrAvg, 2)) / (Math.pow(userFTP, 2) * 3600) * 100;
      return Math.round(tss);
    }
    
    // Fallback: estimate TSS using a default FTP estimate (e.g., 250W)
    const estimatedFTP = 250;
    const tss = (seconds * Math.pow(npOrAvg, 2)) / (Math.pow(estimatedFTP, 2) * 3600) * 100;
    return { value: Math.round(tss), estimated: true };
  }, [userFTP, userProfile, training?.normalizedPower, training?.avgPower, training?.avgSpeed, training?.totalTimerTime, training?.moving_time, training?.totalElapsedTime, training?.sport]);

  const calculateIF = useMemo(() => {
    const npOrAvg = training?.normalizedPower ?? training?.avgPower;
    if (!npOrAvg) return null;
    const ftp = userFTP || 250;
    // Intensity Factor = NP / FTP
    const ifValue = npOrAvg / ftp;
    return ifValue.toFixed(2);
  }, [userFTP, training?.normalizedPower, training?.avgPower]);

  const totalTime = training?.totalTimerTime || training?.moving_time || training?.totalElapsedTime || 0;
  const avgCadence = training?.avgCadence || null;
  const maxCadence = training?.maxCadence || null;
  const maxPower = training?.maxPower || null;
  const maxHeartRate = training?.maxHeartRate || null;
  const maxSpeed = training?.maxSpeed || null;
  // Use NP when available (backend may send normalizedPower); otherwise avgPower. Label accordingly.
  const displayPower = training?.normalizedPower ?? training?.avgPower ?? null;
  const isNormalizedPower = training?.normalizedPower != null && training.normalizedPower > 0;
  
  // Determine sport type
  const sport = training?.sport || '';
  const isRun = sport && (sport.toLowerCase().includes('run') || sport.toLowerCase() === 'running');
  // eslint-disable-next-line no-unused-vars
  const isSwim = sport && (sport.toLowerCase().includes('swim') || sport.toLowerCase() === 'swimming');
  
  // Convert speed (m/s) to pace (MM:SS/km) for running
  const formatPaceFromSpeed = (speedMps) => {
    if (!speedMps || speedMps <= 0) return null;
    // m/s → the viewer's minutes per km or per mile
    return fmtViewerPaceBare(1000 / speedMps, 'run') || null;
  };
  const runPaceUnit = viewerPaceSuffix('run');
  
  const avgPace = training?.avgSpeed ? formatPaceFromSpeed(training.avgSpeed) : null;
  const maxPace = maxSpeed ? formatPaceFromSpeed(maxSpeed) : null;

  const initiateSave = (payload) => {
    if (!training) return;

    const keys = Object.keys(payload || {});
    const onlyTitleOrDescription =
      keys.length > 0 && keys.every((k) => k === 'title' || k === 'description');
    if (onlyTitleOrDescription) {
      performSave(payload, null);
      return;
    }

    const laps = training?.laps || [];
    if (!laps.length) {
      performSave(payload, null);
      return;
    }

    const recommended = computeRecommendedLapSelection(laps);
    const sanitizedSelection = recommended.length > 0 ? recommended : laps.map((_, index) => index);

    setSelectedLapIndices(sanitizedSelection);
    setPendingPayload(payload);
    setModalError('');
    setIntervalModalOpen(true);
  };

  const performSave = async (payload, lapIndices) => {
    if (!training || !payload) return;

    try {
      setSaving(true);
      const body = { ...payload };
      if (Array.isArray(lapIndices) && lapIndices.length > 0) {
        body.selectedLapIndices = [...new Set(lapIndices)]
          .map(value => parseInt(value, 10))
          .filter(value => Number.isInteger(value) && value >= 0)
          .sort((a, b) => a - b);
      }

      await updateFitTraining(training._id, body);
      if (payload.title !== undefined) {
      setIsEditingTitle(false);
      }
      if (payload.description !== undefined) {
        setIsEditingDescription(false);
      }
      if (payload.category !== undefined) {
        setIsEditingCategory(false);
      }
      setIntervalModalOpen(false);
      setPendingPayload(null);
      setSelectedLapIndices([]);
      setModalError('');
      if (onUpdate) {
        await onUpdate(training._id);
      }
    } catch (error) {
      console.error('Error saving training changes:', error);
      alert(tr('stats.saveChangesFailed'));
    } finally {
      setSaving(false);
    }
  };

  if (!training) return null;

  /** Compact self-sizing stat chip — does not stretch to fill grid */
  const StatBox = ({ icon, iconBg, iconColor, label, value, sub }) => (
    <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 shadow-sm shrink-0">
      <div className={`flex items-center gap-1.5 text-[10px] font-semibold text-gray-500 uppercase`}>
        <span className={`inline-flex h-5 w-5 items-center justify-center rounded ${iconBg} ${iconColor}`}>{icon}</span>
        {label}
      </div>
      <div className="mt-0.5 text-sm font-bold text-gray-900 whitespace-nowrap">{value}</div>
      {sub && <div className="text-[10px] text-gray-400 leading-tight whitespace-nowrap">{sub}</div>}
    </div>
  );

  const handleSaveDescription = async () => {
    const trimmedDescription = description.trim();
    initiateSave({ description: trimmedDescription || null });
  };

  const handleModalConfirm = async () => {
    if (!pendingPayload) {
      setIntervalModalOpen(false);
      return;
    }
    if (!selectedLapIndices || selectedLapIndices.length === 0) {
      setModalError(tr('stats.selectOne'));
      return;
    }
    await performSave(pendingPayload, selectedLapIndices);
  };

  const handleModalCancel = () => {
    if (saving) return;
    setIntervalModalOpen(false);
    setPendingPayload(null);
    setSelectedLapIndices([]);
    setModalError('');
  };

  const toggleLapSelection = (index) => {
    setSelectedLapIndices((prev) => {
      if (prev.includes(index)) {
        return prev.filter(i => i !== index);
      }
      return [...prev, index].sort((a, b) => a - b);
    });
    setModalError('');
  };

  const handleSelectAllLaps = () => {
    if (!training?.laps) return;
    setSelectedLapIndices(training.laps.map((_, index) => index));
    setModalError('');
  };

  const handleSelectRecommended = () => {
    if (!training?.laps) return;
    const recommended = computeRecommendedLapSelection(training.laps);
    setSelectedLapIndices(recommended);
    setModalError('');
  };

  const handleClearSelection = () => {
    setSelectedLapIndices([]);
  };

  // Sport icon component
  const SportIcon = ({ sport, className = "w-5 h-5" }) => {
    const s = (sport || '').toLowerCase();
    if (s.includes('run') || s.includes('walk') || s.includes('hike')) {
      return (
        <div className={`${className} rounded-full bg-orange-100 p-0.5 flex items-center justify-center shrink-0`}>
          <img src="/icon/run.svg" alt="Run" className="w-full h-full" />
        </div>
      );
    }
    if (s.includes('swim') || s.includes('row')) {
      return (
        <div className={`${className} rounded-full bg-cyan-100 p-0.5 flex items-center justify-center shrink-0`}>
          <img src="/icon/swim.svg" alt="Swim" className="w-full h-full" />
        </div>
      );
    }
    return (
      <div className={`${className} rounded-full bg-blue-100 p-0.5 flex items-center justify-center shrink-0`}>
        <img src="/icon/bike.svg" alt="Bike" className="w-full h-full" />
      </div>
    );
  };

  const formatTrainingDate = (dateStr) => {
    if (!dateStr) return '';
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return '';
      return date.toLocaleDateString(getLocale('en-US'), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    } catch { return ''; }
  };

  // Direct save (bypasses interval-selection modal) for non-lap fields
  const performDirectSave = async (payload) => {
    if (!training) return;
    try {
      setSaving(true);
      await updateFitTraining(training._id, payload);
      if (payload.category !== undefined) setIsEditingCategory(false);
      if (onUpdate) await onUpdate(training._id);
    } catch (error) {
      console.error('Error saving training:', error);
      alert(tr('stats.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {intervalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4">
          <div className="w-full max-w-5xl max-h-[95vh] sm:max-h-[90vh] overflow-hidden rounded-xl sm:rounded-3xl bg-white shadow-2xl border border-gray-200 flex flex-col">
            <div className="px-3 sm:px-4 md:px-6 py-3 sm:py-4 border-b border-gray-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex-1">
                <h2 className="text-lg sm:text-xl font-semibold text-gray-900">{tr('stats.selectTitle')}</h2>
                <p className="text-xs sm:text-sm text-gray-600 mt-1">
                  {tr('stats.selectBody')}
                </p>
              </div>
              <button
                onClick={handleModalCancel}
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors self-end sm:self-auto"
                title={tr('close')}
              >
                <XMarkIcon className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
            </div>
            <div className="px-3 sm:px-4 md:px-6 py-3 sm:py-4 overflow-y-auto">
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row flex-wrap items-start sm:items-center gap-2 sm:gap-3">
                  <button
                    onClick={handleSelectRecommended}
                    className="px-3 py-1.5 bg-primary text-white rounded-lg text-xs sm:text-sm shadow hover:bg-primary-dark transition-colors w-full sm:w-auto"
                  >
                    {tr('stats.useRecommended')}
                  </button>
                  <button
                    onClick={handleSelectAllLaps}
                    className="px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg text-xs sm:text-sm hover:bg-blue-200 transition-colors w-full sm:w-auto"
                  >
                    {tr('stats.selectAll')}
                  </button>
                  <button
                    onClick={handleClearSelection}
                    className="px-3 py-1.5 bg-gray-100 text-gray-700 rounded-lg text-xs sm:text-sm hover:bg-gray-200 transition-colors w-full sm:w-auto"
                  >
                    {tr('stats.clearSelection')}
                  </button>
                  <div className="text-xs sm:text-sm text-gray-600 w-full sm:w-auto">
                    {tr('stats.selected', { n: selectedLapIndices.length, total: training?.laps?.length || 0 })}
                  </div>
                </div>

                <div className="bg-white rounded-xl sm:rounded-2xl border border-gray-200 shadow-sm p-2 sm:p-4">
                  {trainingChartOption ? (
                    <ReactECharts
                      option={resolveThemeColors(trainingChartOption)}
                      style={{ height: '320px', width: '100%' }}
                      className="min-h-[240px] sm:min-h-[320px]"
                      notMerge
                    />
                  ) : (
                    <div className="text-xs sm:text-sm text-gray-600">
                      {tr('stats.noRecords')}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl sm:rounded-2xl border border-gray-200 shadow-sm">
                  <div className="px-3 sm:px-4 py-2 sm:py-3 border-b border-gray-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <h3 className="text-base sm:text-lg font-semibold text-gray-900">{tr('intervals')}</h3>
                    <div className="text-xs sm:text-sm text-gray-600">
                      {tr('stats.clickInterval')}
                    </div>
                  </div>
                  <div className="max-h-48 sm:max-h-64 overflow-y-auto overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{tr('stats.use')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">#</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{tr('duration')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider hidden sm:table-cell">{tr('stats.start')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{tr('avgPower')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{tr('avgHr')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider hidden md:table-cell">{tr('lapType.rest')}</th>
                          <th className="px-2 sm:px-3 md:px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider hidden lg:table-cell">{tr('lactate')}</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-100">
                        {lapDetails.map((lap) => {
                          const isSelected = selectedLapIndices.includes(lap.index);
                          return (
                            <tr
                              key={lap.index}
                              className={`transition-colors cursor-pointer ${isSelected ? 'bg-primary/10' : 'hover:bg-gray-50'}`}
                              onClick={() => toggleLapSelection(lap.index)}
                            >
                              <td className="px-2 sm:px-3 md:px-4 py-2">
                                <input
                                  type="checkbox"
                                  className="form-checkbox h-4 w-4 text-primary"
                                  checked={isSelected}
                                  onChange={() => toggleLapSelection(lap.index)}
                                  onClick={(e) => e.stopPropagation()}
                                />
                              </td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-800 font-medium">{lap.index + 1}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-700">{formatDuration(Math.round(lap.duration))}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-500 hidden sm:table-cell">{formatDuration(Math.max(0, Math.round(lap.start)))}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-700">{lap.power ? `${Math.round(lap.power)} W` : '-'}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-700">{lap.heartRate ? `${Math.round(lap.heartRate)} bpm` : '-'}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-500 hidden md:table-cell">{lap.rest ? formatDuration(Math.round(lap.rest)) : '-'}</td>
                              <td className="px-2 sm:px-3 md:px-4 py-2 text-xs sm:text-sm text-gray-700 hidden lg:table-cell">{lap.lactate !== null && lap.lactate !== undefined ? `${lap.lactate.toFixed(1)} mmol/L` : '-'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {modalError && (
                  <div className="text-xs sm:text-sm text-red-600">{modalError}</div>
                )}
              </div>
            </div>
            <div className="px-3 sm:px-4 md:px-6 py-3 sm:py-4 border-t border-gray-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-3">
              <button
                onClick={handleModalCancel}
                className="px-3 sm:px-4 py-2 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors text-sm w-full sm:w-auto"
                disabled={saving}
              >
                {tr('cancel')}
              </button>
              <button
                onClick={handleModalConfirm}
                className="px-3 sm:px-4 py-2 rounded-lg bg-greenos text-white hover:opacity-90 transition-opacity disabled:opacity-50 text-sm w-full sm:w-auto"
                disabled={saving}
              >
                {saving ? tr('saving') : tr('stats.saveSelection')}
              </button>
            </div>
          </div>
        </div>
      )}     
      
      {/* ── Activity Header: title + meta (left), description (right on md+) ── */}
      <div className={`${isMobile ? 'mb-3 pb-3' : 'mb-5 pb-4'} border-b border-gray-100`}>
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between md:gap-6">
          <div className="min-w-0 flex-1">
            {/* Sport + Date + Category row */}
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <SportIcon sport={training.sport} className="w-5 h-5" />
              <span className={`${isMobile ? 'text-[11px]' : 'text-xs'} text-gray-400 font-medium`}>
                {formatTrainingDate(training.timestamp || training.uploadDate || training.date)}
              </span>
              {!hideCategory && (isEditingCategory ? (
                <div className="flex items-center gap-1">
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="px-2 py-0.5 text-xs border border-gray-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                    autoFocus
                  >
                    <option value="">{tr('none')}</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {tc(cat.label)}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => performDirectSave({ category: category || null })}
                    disabled={saving}
                    className="p-1 bg-emerald-500 text-white rounded-md hover:bg-emerald-600 disabled:opacity-50 transition-colors"
                  >
                    <CheckIcon className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => {
                      setIsEditingCategory(false);
                      setCategory(training?.category || '');
                    }}
                    className="p-1 bg-gray-400 text-white rounded-md hover:bg-gray-500 transition-colors"
                  >
                    <XMarkIcon className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setIsEditingCategory(true)}
                  title={tr('stats.clickCategory')}
                  className="flex items-center gap-1"
                >
                  <span
                    className="px-2 py-0.5 text-[10px] rounded-md font-medium border transition-opacity hover:opacity-80"
                    style={getCategoryStyle(category)}
                  >
                    {category ? tc(categories.find((c) => c.id === category)?.label) || category : tr('stats.addCategory')}
                  </span>
                </button>
              ))}
            </div>

            {!hideTitle && (isEditingTitle ? (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    ref={titleInputRef}
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                    }}
                    onFocus={() => {
                      if (allTitles.length > 0) setShowSuggestions(true);
                    }}
                    className={`w-full ${isMobile ? 'text-base' : 'text-xl'} font-bold border-2 border-primary/50 rounded-xl px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary bg-white/90 shadow-sm`}
                    placeholder={tr('stats.titlePlaceholder')}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') initiateSave({ title: title.trim() || null });
                      if (e.key === 'Escape') {
                        setIsEditingTitle(false);
                        setTitle(getTrainingTitleString(training));
                      }
                    }}
                  />
                  {showSuggestions && filteredTitles.length > 0 && (
                    <div
                      ref={suggestionsRef}
                      className="absolute top-full left-0 right-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-xl"
                    >
                      {filteredTitles.map((suggestion, index) => (
                        <div
                          key={index}
                          onClick={() => {
                            setTitle(suggestion);
                            setShowSuggestions(false);
                          }}
                          className="cursor-pointer px-3 py-2 text-sm transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-primary/10"
                        >
                          {suggestion}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => initiateSave({ title: title.trim() || null })}
                  disabled={saving}
                  className="rounded-lg bg-emerald-500 p-2 text-white shadow-sm transition-colors hover:bg-emerald-600 disabled:opacity-50"
                >
                  <CheckIcon className="h-4 w-4" />
                </button>
                <button
                  onClick={() => {
                    setIsEditingTitle(false);
                    setTitle(getTrainingTitleString(training));
                  }}
                  className="rounded-lg bg-gray-400 p-2 text-white shadow-sm transition-colors hover:bg-gray-500"
                >
                  <XMarkIcon className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="group flex items-center gap-2">
                <h1
                  className={`${isMobile ? 'text-base' : 'text-xl md:text-2xl'} flex-1 font-bold leading-tight text-gray-900`}
                >
                  {title || tr('stats.untitled')}
                </h1>
                <button
                  onClick={() => setIsEditingTitle(true)}
                  className={`${isMobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} flex-shrink-0 rounded-lg p-1.5 text-gray-400 transition-all hover:bg-gray-100 hover:text-gray-700`}
                  title={tr('stats.editTitle')}
                >
                  <PencilIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="w-full shrink-0 md:max-w-[min(100%,22rem)] lg:max-w-md">
            {isEditingDescription ? (
              <div className="flex items-start gap-2 rounded-xl border border-gray-200 bg-gray-50/90 p-3">
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="min-h-[5.5rem] flex-1 resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder={tr('stats.descPlaceholder')}
                  autoFocus
                />
                <div className="flex flex-shrink-0 flex-col gap-1.5">
                  <button
                    onClick={handleSaveDescription}
                    disabled={saving}
                    className="rounded-lg bg-emerald-500 p-2 text-white shadow-sm transition-all hover:bg-emerald-600 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50"
                    title={tr('stats.saveDesc')}
                  >
                    <CheckIcon className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => {
                      setIsEditingDescription(false);
                      setDescription(training?.description || '');
                    }}
                    className="rounded-lg bg-gray-400 p-2 text-white shadow-sm transition-all hover:bg-gray-500 hover:shadow-md"
                    title={tr('cancel')}
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : description ? (
              <div className="group relative rounded-xl border border-gray-100 bg-gray-50/80 p-3">
                <p className="whitespace-pre-wrap pr-8 text-sm leading-relaxed text-gray-800">{description}</p>
                <button
                  onClick={() => setIsEditingDescription(true)}
                  className={`absolute right-2 top-2 rounded-lg p-1.5 text-gray-500 transition-all hover:bg-gray-200 hover:text-gray-700 ${isMobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                  title={tr('stats.editDesc')}
                >
                  <PencilIcon className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsEditingDescription(true)}
                className="w-full rounded-xl border border-dashed border-gray-200 bg-gray-50/70 px-3 py-2.5 text-left text-sm text-gray-500 transition-colors hover:border-primary/35 hover:bg-white hover:text-gray-700"
              >
                {tr('stats.addDesc')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Summary cards — mobile: 3 columns, compact; desktop: icon grid */}
      {isMobile ? (
        <div className="grid grid-cols-3 gap-x-1.5 gap-y-1.5 px-0.5">
          {[
            { label: tr('duration'), value: formatDuration(totalTime) },
            { label: tr('distance'), value: formatDistance(training.totalDistance, user) },
            ...(training.avgHeartRate ? [{ label: tr('stats.avgHeartRate'), value: `${Math.round(training.avgHeartRate)} bpm`, sub: maxHeartRate ? tr('stats.max', { value: `${Math.round(maxHeartRate)}` }) : null }] : []),
            ...(displayPower != null && displayPower > 0 ? [{ label: isNormalizedPower ? tr('stats.normPower') : tr('avgPower'), value: `${Math.round(displayPower)} W`, sub: maxPower ? tr('stats.max', { value: `${Math.round(maxPower)}` }) : null }] : []),
            ...(isRun && avgPace ? [{ label: tr('avgPace'), value: `${avgPace} ${runPaceUnit}`, sub: maxPace ? tr('stats.max', { value: `${maxPace}` }) : null }] : []),
            ...(!isRun && training.avgSpeed ? [{ label: tr('avgSpeed'), value: formatSpeedForUser(training.avgSpeed, user) }] : []),
            ...(avgCadence ? [{ label: tr('cadence'), value: `${Math.round(avgCadence)} rpm` }] : []),
            ...(calculateTSS !== null ? [{ label: 'TSS', value: String(typeof calculateTSS === 'object' ? calculateTSS.value : calculateTSS), sub: calculateIF !== null ? `IF ${calculateIF}` : null }] : []),
            ...(training.totalAscent && training.totalAscent > 0 ? [{ label: tr('elevation'), value: `+${Math.round(training.totalAscent)} m` }] : []),
          ].map((item, idx) => (
            <div key={idx} className="min-w-0 rounded-lg border border-gray-100 bg-gray-50/90 px-1.5 py-1">
              <div className="text-[9px] leading-tight text-gray-500 font-medium truncate" title={item.label}>{item.label}</div>
              <div className="text-xs font-semibold text-gray-900 leading-tight break-words">{item.value}</div>
              {item.sub && <div className="text-[8px] leading-tight text-gray-400 truncate">{item.sub}</div>}
            </div>
          ))}
        </div>
      ) : (
      <div className="flex flex-nowrap gap-2 overflow-x-auto pb-0.5 scrollbar-hide">
        <StatBox icon={<ClockIcon className="h-3 w-3" />} iconBg="bg-primary/10" iconColor="text-primary" label={tr('duration')} value={formatDuration(totalTime)} />
        <StatBox icon={<MapPinIcon className="h-3 w-3" />} iconBg="bg-primary/10" iconColor="text-primary" label={tr('distance')} value={formatDistance(training.totalDistance, user)} />
        {training.avgHeartRate ? (
          <StatBox icon={<HeartIcon className="h-3 w-3" />} iconBg="bg-red-500/10" iconColor="text-red-500" label={tr('avgHr')} value={`${Math.round(training.avgHeartRate)} bpm`} sub={maxHeartRate ? tr('stats.max', { value: `${Math.round(maxHeartRate)}` }) : null} />
        ) : null}
        {displayPower != null && displayPower > 0 && (
          <StatBox icon={<BoltIcon className="h-3 w-3" />} iconBg="bg-purple-500/10" iconColor="text-purple-600" label={isNormalizedPower ? 'NP' : tr('avgPower')} value={`${Math.round(displayPower)} W`} sub={maxPower ? tr('stats.max', { value: `${Math.round(maxPower)} W` }) : null} />
        )}
        {avgCadence ? (
          <StatBox icon={<CpuChipIcon className="h-3 w-3" />} iconBg="bg-blue-500/10" iconColor="text-blue-600" label={tr('cadence')} value={`${Math.round(avgCadence)} rpm`} sub={maxCadence ? tr('stats.max', { value: `${Math.round(maxCadence)} rpm` }) : null} />
        ) : null}
        {calculateTSS !== null && (
          <StatBox
            icon={<BoltIcon className="h-3 w-3" />} iconBg="bg-purple-500/10" iconColor="text-purple-600"
            label={<>TSS{typeof calculateTSS === 'object' && calculateTSS.estimated && <span className="ml-0.5 text-gray-400" title={tr('stats.estTss')}>*</span>}</>}
            value={typeof calculateTSS === 'object' ? calculateTSS.value : calculateTSS}
            sub={calculateIF !== null ? `IF ${calculateIF}` : null}
          />
        )}
        {isRun && avgPace ? (
          <StatBox icon={<MapPinIcon className="h-3 w-3" />} iconBg="bg-greenos/10" iconColor="text-greenos" label={tr('avgPace')} value={`${avgPace} ${runPaceUnit}`} sub={maxPace ? tr('stats.max', { value: `${maxPace} ${runPaceUnit}` }) : null} />
        ) : training.avgSpeed && !isRun ? (
          <StatBox icon={<MapPinIcon className="h-3 w-3" />} iconBg="bg-greenos/10" iconColor="text-greenos" label={tr('avgSpeed')} value={formatSpeedForUser(training.avgSpeed, user)} />
        ) : null}
        {training.totalAscent && training.totalAscent > 0 ? (
          <StatBox icon={<MapPinIcon className="h-3 w-3" />} iconBg="bg-orange-500/10" iconColor="text-orange-600" label={tr('elevation')} value={`+${Math.round(training.totalAscent)} m`} />
        ) : null}
      </div>
      )}
    </>
  );
};

export default TrainingStats;