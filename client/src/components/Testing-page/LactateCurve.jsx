import React, { useState, useEffect, useRef, useCallback } from 'react';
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
import { HelpCircle, Info } from 'lucide-react';
import { InformationCircleIcon, PresentationChartLineIcon } from '@heroicons/react/24/outline';
import TrainingGlossary from '../DashboardPage/TrainingGlossary';
import TestSection from './TestSection';
import { useAuth } from '../../context/AuthProvider';
import { resolveDistanceUnitSystem } from '../../utils/unitsConverter';
import { getEffectiveLactateInputMode, getLactateDisplayMode } from '../../utils/lactateTestInputMode';
import { withShortenedLastLevel } from '../../utils/lactateThresholdEngine';
import { useTranslation } from '../../i18n';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);


// Info tooltip component
// const InfoTooltip = ({ content }) => {
//   const [isVisible, setIsVisible] = useState(false);
//   const [position, setPosition] = useState({ top: 0, left: 0 });
//   const buttonRef = useRef(null);

//   const updatePosition = () => {
//     if (buttonRef.current) {
//       const rect = buttonRef.current.getBoundingClientRect();
//       setPosition({
//         top: rect.top,
//         left: rect.left + rect.width / 2
//       });
//     }
//   };

//   useEffect(() => {
//     if (isVisible) {
//       updatePosition();
//       window.addEventListener('scroll', updatePosition);
//       window.addEventListener('resize', updatePosition);
//     }
//     return () => {
//       window.removeEventListener('scroll', updatePosition);
//       window.removeEventListener('resize', updatePosition);
//     };
//   }, [isVisible]);

//   return (
//     <div className="relative inline-block">
//       <button
//         ref={buttonRef}
//         onMouseEnter={() => {
//           updatePosition();
//           setIsVisible(true);
//         }}
//         onMouseLeave={() => setIsVisible(false)}
//         className="text-gray-400 hover:text-gray-600 transition-colors"
//       >
//         <Info size={16} />
//       </button>
//       {isVisible && (
//         <div 
//           className="absolute z-[9999] bg-white text-sm px-4 py-2 rounded-lg shadow-lg border border-gray-100"
//           style={{
//             position: 'fixed',
//             top: `${position.top}px`,
//             left: `${position.left}px`,
//             transform: 'translate(-50%, -100%)',
//             marginTop: '-8px',
//             minWidth: '200px',
//             maxWidth: '300px',
//             whiteSpace: 'normal',
//             wordWrap: 'break-word'
//           }}
//         >
//           {content}
//           <div 
//             className="absolute w-2 h-2 bg-white border-l border-b border-gray-100 transform rotate-45"
//             style={{
//               left: '50%',
//               bottom: '-6px',
//               transform: 'translateX(-50%) rotate(45deg)'
//             }}
//           />
//         </div>
//       )}
//     </div>
//   );
// };

const convertSecondsToPace = (seconds) => {
  if (!seconds && seconds !== 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
};

const convertSecondsToSpeed = (seconds, unitSystem, sport) => {
  if (!seconds || seconds <= 0) return 0;
  if (sport === 'swim') {
    const kmh = 360 / seconds;
    return unitSystem === 'imperial' ? kmh * 0.621371 : kmh;
  }
  // Run: sec/km (metric) or sec/mile (imperial)
  return 3600 / seconds;
};


const SPORT_NAME_KEY = { bike: 'lactateCurve.sport.bike', run: 'lactateCurve.sport.run', swim: 'lactateCurve.sport.swim' };

/**
 * The chart's card: same shell as every other block of the testing page,
 * a fixed height so the form beside it lines up, the glossary in the
 * header. The three "nothing to draw yet" states use it too, so the card
 * never changes shape while a test is being typed in.
 */
function CurveCard({ isMobile, meta, onGlossary, bodyClassName = '', children }) {
  const { t } = useTranslation('testAnalysis');
  return (
    <TestSection
      id="test-curve"
      icon={PresentationChartLineIcon}
      tint="sky"
      title={t('lactateCurve.title')}
      meta={meta}
      actions={onGlossary ? (
        <button
          onClick={onGlossary}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          aria-label={t('lactateCurve.showGlossary')}
          title={t('lactateCurve.glossary')}
        >
          <InformationCircleIcon className="w-4 h-4" />
        </button>
      ) : null}
      flush
      className={`flex flex-col overflow-hidden ${isMobile ? 'h-[420px]' : 'min-h-[500px] h-[600px]'}`}
      bodyClassName={`flex-1 min-h-0 flex flex-col ${bodyClassName}`}
    >
      {children}
    </TestSection>
  );
}

const LactateCurve = ({ mockData, demoMode = false }) => {
  const { user } = useAuth();
  const { t } = useTranslation('testAnalysis');
  const sportName = SPORT_NAME_KEY[mockData?.sport] ? t(SPORT_NAME_KEY[mockData.sport]) : null;
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [showGlossary, setShowGlossary] = useState(false);
  const [showGlucose, setShowGlucose] = useState(true);
  const [showVO2, setShowVO2] = useState(true);
  const [showRPE, setShowRPE] = useState(false);
  const chartRef = useRef(null);
  
  const safeResizeChart = useCallback(() => {
    const chart = chartRef.current;
    const canvas = chart?.canvas;
    if (!chart || typeof chart.resize !== 'function') return;
    if (!canvas || !canvas.ownerDocument) return;
    // Ignore detached canvas instances during fast unmount/remount cycles.
    if (!canvas.isConnected) return;
    chart.resize();
  }, []);

  // Detect mobile and force chart resize after layout changes.
  useEffect(() => {
    const forceChartResize = () => {
      window.requestAnimationFrame(() => safeResizeChart());
    };

    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
      forceChartResize();
    };

    forceChartResize();
    const timeoutId = window.setTimeout(forceChartResize, 120);
    window.addEventListener('resize', handleResize);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener('resize', handleResize);
    };
  }, [safeResizeChart]);

  useEffect(() => {
    window.requestAnimationFrame(() => safeResizeChart());
  }, [isMobile, mockData?.results?.length, safeResizeChart]);
  
  // Get unit system and input mode from user profile, mockData, or default
  // to metric/pace. User's live trainingPreferences.paceDisplay takes
  // priority for DISPLAY so switching the setting immediately updates every
  // chart without re-saving each test, except a test typed as speed, which
  // stays in speed (see getLactateDisplayMode).
  const unitSystem = resolveDistanceUnitSystem(user, mockData?.unitSystem || 'metric');
  const storageMode = getEffectiveLactateInputMode(mockData);
  const inputMode = getLactateDisplayMode(mockData, user);

  // ── Critical separation (2026-05) ────────────────────────────────────────
  // `inputMode` = axis label preference; `storageMode` = how `power` is stored.
  // Mismatch (pace-seconds shown as km/h) produced bogus axes like "500 km/h".
  const dataIsSpeed = storageMode === 'speed';

  // Always return the X value as a numeric speed (km/h or mph), regardless
  // of how it's stored. Two paths:
  //   1. dataIsSpeed → power IS the speed number (no maths needed)
  //   2. dataIsPace → power is sec/km (or sec/100m for swim); convert.
  const powerAsSpeed = (power) => {
    if (dataIsSpeed) {
      const n = Number(power);
      return Number.isFinite(n) ? n : 0;
    }
    return convertSecondsToSpeed(power, unitSystem, mockData.sport);
  };

  // Always return the X value as an MM:SS pace string, regardless of storage.
  // Symmetric counterpart to powerAsSpeed — when the test was recorded in
  // Speed mode but the user wants Pace display (or vice versa), we still
  // need a coherent label. Converts km/h → sec/km (or sec/100m for swim)
  // before formatting.
  const powerAsPaceStr = (power) => {
    if (!dataIsSpeed) return convertSecondsToPace(power);
    let kmh = Number(power);
    if (!Number.isFinite(kmh) || kmh <= 0) return '0:00';
    if (unitSystem === 'imperial') kmh = kmh * 1.609344; // mph → km/h
    const sec = mockData.sport === 'swim' ? 360 / kmh : 3600 / kmh;
    return convertSecondsToPace(sec);
  };

  if (!mockData || !mockData.results || mockData.results.length === 0) {
    return (
      <CurveCard isMobile={isMobile} meta={sportName} bodyClassName={isMobile ? 'p-3' : 'p-6'}>
        <div className="flex flex-col items-center justify-center flex-1">
          <HelpCircle size={isMobile ? 32 : 48} className="text-gray-300 mb-4" />
          <p className={`text-gray-500 text-center ${isMobile ? 'text-sm' : ''}`}>
            {t('lactateCurve.empty.addResults')}
          </p>
          {demoMode && (
            <p className={`text-gray-400 ${isMobile ? 'text-xs' : 'text-sm'} text-center mt-2`}>
              {t('lactateCurve.empty.fillForm')}
            </p>
          )}
        </div>
      </CurveCard>
    );
  }

  // Filter out rows with empty or invalid values
  const validResults = withShortenedLastLevel(mockData).filter(result => {
    if (!result || result.power === undefined || result.power === null || result.lactate === undefined || result.lactate === null) {
      console.log('Invalid result - missing power or lactate');
      return false;
    }

    // Check if power is valid
    const power = result.power.toString().replace(',', '.');
    
    if (mockData.sport === 'run' || mockData.sport === 'swim') {
      // For running and swimming, accept both MM:SS format and numbers (seconds)
      if (typeof power === 'string' && power.includes(':')) {
        const [minutes, seconds] = power.split(':').map(Number);
        if (isNaN(minutes) || isNaN(seconds)) {
          return false;
        }
        if (minutes < 0 || seconds < 0 || seconds >= 60) {
          return false;
        }
      } else if (!isNaN(Number(power)) && Number(power) > 0) {
        // If it's a number, accept it as seconds (valid pace)
        const totalSeconds = Math.floor(Number(power));
        if (totalSeconds <= 0) {
          return false;
        }
      } else {
        return false;
      }
    } else {
      // For cycling, check if it's a valid number
      const powerNum = Number(power);
      if (isNaN(powerNum) || powerNum <= 0) {
        return false;
      }
    }

    // Check if lactate is valid
    const lactate = result.lactate.toString().replace(',', '.');
    if (isNaN(Number(lactate))) {
      console.log('Invalid lactate value - not a number');
      return false;
    }

    return true;
  });


  if (validResults.length < 2) {
    console.log('Not enough valid results:', validResults.length);
    return (
      <CurveCard isMobile={isMobile} meta={sportName} bodyClassName={isMobile ? 'p-3' : 'p-6'}>
        <div className="flex flex-col items-center justify-center flex-1">
          <Info size={isMobile ? 32 : 48} className="text-yellow-400 mb-4" />
          <p className={`text-gray-600 text-center ${isMobile ? 'text-sm' : ''}`}>
            {t('lactateCurve.empty.needTwo')}
          </p>
          <p className={`text-gray-400 ${isMobile ? 'text-xs' : 'text-sm'} text-center mt-2`}>
            {mockData.sport === 'bike' ? t('lactateCurve.empty.enterBothPower') : t('lactateCurve.empty.enterBothPace')}
          </p>
          <p className={`text-gray-400 ${isMobile ? 'text-[10px]' : 'text-xs'} text-center mt-2`}>
            {t('lactateCurve.empty.currentSport', { sport: mockData.sport })}
          </p>
          <p className={`text-gray-400 ${isMobile ? 'text-[10px]' : 'text-xs'} text-center mt-2`}>
            {t('lactateCurve.empty.resultCount', { count: mockData.results?.length || 0 })}
          </p>
        </div>
      </CurveCard>
    );
  }

  try {
    const powerData = validResults.map((result) => {
      const power = result.power?.toString().replace(',', '.');
      if (mockData.sport === 'run' || mockData.sport === 'swim') {
        // Convert MM:SS format to seconds
        if (typeof power === 'string' && power.includes(':')) {
          const [minutes, seconds] = power.split(':').map(Number);
          const value = minutes * 60 + seconds;
          return isNaN(value) || !isFinite(value) ? 0 : value;
        }
      }
      const value = Number(power);
      return isNaN(value) || !isFinite(value) ? 0 : value;
    });

    const rawLactate = validResults.map((result) => {
      const value = Number(result.lactate.toString().replace(',', '.'));
      return isNaN(value) || !isFinite(value) ? 0 : value;
    });
    // V grafu zobrazit všechny naměřené hodnoty – nic se nevynechává, žádné body se nenahrazují nulami/mezery.
    const lactateData = rawLactate;
    const heartRateData = validResults.map((result) => {
      if (!result.heartRate) return 0;
      const value = Number(result.heartRate.toString().replace(',', '.'));
      return isNaN(value) || !isFinite(value) ? 0 : value;
    });

    // Extract Glucose and VO2 data
    const glucoseData = validResults.map((result) => {
      if (!result.glucose) return null;
      const value = Number(result.glucose.toString().replace(',', '.'));
      return isNaN(value) || !isFinite(value) ? null : value;
    });

    const vo2Data = validResults.map((result) => {
      if (!result.vo2) return null;
      const value = Number(result.vo2.toString().replace(',', '.'));
      return isNaN(value) || !isFinite(value) ? null : value;
    });

    // Extract RPE data
    const rpeData = validResults.map((result) => {
      if (!result.RPE) return null;
      const value = Number(result.RPE.toString().replace(',', '.'));
      return isNaN(value) || !isFinite(value) ? null : value;
    });

    // Check if we have any Glucose, VO2, or RPE data
    const hasGlucoseData = glucoseData.some(v => v !== null && v !== 0);
    const hasVO2Data = vo2Data.some(v => v !== null && v !== 0);
    const hasRPEData = rpeData.some(v => v !== null && v !== 0);
    
    // Get RPE scale from mockData
    const rpeScale = mockData?.rpeScale || 'rpe';

    // Dynamically determine heart rate axis limits based on entered values
    const nonZeroHeartRates = heartRateData.filter((v) => v > 0);
    const minHeartRate =
      nonZeroHeartRates.length > 0 ? Math.min(...nonZeroHeartRates) : 0;
    const maxHeartRate =
      nonZeroHeartRates.length > 0 ? Math.max(...nonZeroHeartRates) : 0;

    // Glucose and RPE use same Y-axis as Lactate, so we calculate max from all three

    // Determine VO2 axis limits
    const nonNullVO2 = vo2Data.filter((v) => v !== null && v > 0);
    const minVO2 = nonNullVO2.length > 0 ? Math.min(...nonNullVO2) : 0;
    const maxVO2 = nonNullVO2.length > 0 ? Math.max(...nonNullVO2) : 0;

    const datasets = [
      {
        seriesId: 'lactate',
        label: t('lactateCurve.series.lactate'),
        data: lactateData,
        borderColor: "#3F8CFE",
        backgroundColor: "#3F8CFE",
        pointStyle: "circle",
        pointRadius: isMobile ? 4 : 5,
        pointHoverRadius: isMobile ? 7 : 8,
        pointBackgroundColor: "#3F8CFE",
        hitRadius: isMobile ? 20 : 10, // Larger hit radius on mobile
        spanGaps: false,
      },
      {
        seriesId: 'heartRate',
        label: t('lactateCurve.series.heartRate'),
        data: heartRateData,
        borderColor: "#E7515A",
        backgroundColor: "#E7515A",
        pointStyle: "circle",
        pointRadius: isMobile ? 4 : 5,
        pointHoverRadius: isMobile ? 7 : 8,
        pointBackgroundColor: "#E7515A",
        hitRadius: isMobile ? 20 : 10, // Larger hit radius on mobile
        yAxisID: "y1",
        hidden: false,
      },
    ];

    // Add Glucose dataset if data exists - uses same Y-axis as Lactate
    if (hasGlucoseData) {
      datasets.push({
        seriesId: 'glucose',
        label: t('lactateCurve.series.glucose'),
        data: glucoseData,
        borderColor: "#f59e0b",
        backgroundColor: "#f59e0b",
        pointStyle: "circle",
        pointRadius: isMobile ? 4 : 5,
        pointHoverRadius: isMobile ? 7 : 8,
        pointBackgroundColor: "#f59e0b",
        hitRadius: isMobile ? 20 : 10, // Larger hit radius on mobile
        yAxisID: "y", // Same axis as Lactate
        hidden: !showGlucose,
      });
    }

    // Add VO2 dataset if data exists
    if (hasVO2Data) {
      datasets.push({
        seriesId: 'vo2',
        label: "VO₂ (ml/kg/min)",
        data: vo2Data,
        borderColor: "#8b5cf6",
        backgroundColor: "#8b5cf6",
        pointStyle: "circle",
        pointRadius: isMobile ? 4 : 5,
        pointHoverRadius: isMobile ? 7 : 8,
        pointBackgroundColor: "#8b5cf6",
        hitRadius: isMobile ? 20 : 10, // Larger hit radius on mobile
        yAxisID: "y3",
        hidden: !showVO2,
      });
    }

    // Add RPE/Borg dataset if data exists
    if (hasRPEData) {
      const rpeLabel = rpeScale === 'borg' ? t('lactateCurve.series.borg') : t('lactateCurve.series.rpe');
      datasets.push({
        seriesId: 'rpe',
        label: rpeLabel,
        data: rpeData,
        borderColor: "#10b981",
        backgroundColor: "#10b981",
        pointStyle: "circle",
        pointRadius: isMobile ? 4 : 5,
        pointHoverRadius: isMobile ? 7 : 8,
        pointBackgroundColor: "#10b981",
        hitRadius: isMobile ? 20 : 10, // Larger hit radius on mobile
        yAxisID: "y2",
        hidden: !showRPE,
      });
    }

    const data = { 
      labels: powerData.map(power => {
        if (mockData.sport === 'bike') {
          return `${power}W`;
        } else if (mockData.sport === 'run' || mockData.sport === 'swim') {
          if (inputMode === 'pace') {
            // Use powerAsPaceStr so we render correctly even when the test
            // was stored as Speed (km/h) but the user wants Pace display.
            return powerAsPaceStr(power);
          } else {
            // Speed mode - convert seconds to speed
            const speed = powerAsSpeed(power);
            const unit = unitSystem === 'imperial' ? 'mph' : 'km/h';
            return `${speed.toFixed(1)} ${unit}`;
          }
        }
        // fallback
        return power;
      }), 
      datasets 
    };

    const options = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "top",
          labels: {
            usePointStyle: true,
            pointStyle: "circle",
            pointRadius: isMobile ? 3 : 4,
            font: { size: isMobile ? 10 : 12 },
            boxWidth: isMobile ? 8 : 10,
            padding: isMobile ? 8 : 10,
          },
          onClick: (e, legendItem, legend) => {
            const index = legendItem.datasetIndex;
            const chart = legend.chart;
            const dataset = chart.data.datasets[index];
            
            if (chart.isDatasetVisible(index)) {
              chart.hide(index);
              legendItem.hidden = true;
              // Update state for Glucose, VO2, and RPE
              if (dataset.seriesId === 'glucose') {
                setShowGlucose(false);
              } else if (dataset.seriesId === 'vo2') {
                setShowVO2(false);
              } else if (dataset.seriesId === 'rpe') {
                setShowRPE(false);
              }
            } else {
              chart.show(index);
              legendItem.hidden = false;
              // Update state for Glucose, VO2, and RPE
              if (dataset.seriesId === 'glucose') {
                setShowGlucose(true);
              } else if (dataset.seriesId === 'vo2') {
                setShowVO2(true);
              } else if (dataset.seriesId === 'rpe') {
                setShowRPE(true);
              }
            }
            chart.update();
          },
        },
        tooltip: {
          enabled: true,
          mode: 'nearest',
          intersect: !isMobile, // On mobile use non-intersect for easier touch
          backgroundColor: 'rgba(255, 255, 255, 0.95)',
          titleColor: '#111827',
          titleFont: { weight: 'bold', size: isMobile ? 12 : 14 },
          bodyColor: '#111827',
          bodyFont: { size: isMobile ? 11 : 13 },
          borderColor: '#F3F4F6',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 12,
          displayColors: true,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true,
          callbacks: {
            label: (context) => {
              const label = context.dataset.label;
              const value = context.parsed.y;
              const power = powerData[context.dataIndex];
              const yAxisID = context.dataset.yAxisID;
              
              let valueUnit = 'mmol/L';
              let valueStr = value.toFixed(2);
              
              if (yAxisID === 'y1') {
                valueUnit = 'bpm';
                valueStr = Math.round(value).toString();
              } else if (yAxisID === 'y3') {
                valueUnit = 'ml/kg/min';
                valueStr = value.toFixed(1);
              } else if (yAxisID === 'y2') {
                valueUnit = rpeScale === 'borg' ? '6-20' : '1-10';
                valueStr = Math.round(value).toString();
              } else if (yAxisID === 'y' || !yAxisID) {
                // Same axis as Lactate - determine unit from label
                if (context.dataset.seriesId === 'glucose') {
                  valueUnit = 'mmol/L';
                  valueStr = value.toFixed(2);
                } else if (context.dataset.seriesId === 'rpe') {
                  valueUnit = rpeScale === 'borg' ? '6-20' : '1-10';
                  valueStr = Math.round(value).toString();
                } else {
                  // Lactate
                  valueUnit = 'mmol/L';
                  valueStr = value.toFixed(2);
                }
              }

              if (mockData.sport === 'bike') {
                return `${label}: ${valueStr} ${valueUnit} | ${power}W`;
              } else if (mockData.sport === 'run' || mockData.sport === 'swim') {
                if (inputMode === 'pace') {
                  const pace = powerAsPaceStr(power);
                  return `${label}: ${valueStr} ${valueUnit} | ${pace}`;
                } else {
                  const speed = powerAsSpeed(power);
                  const unit = unitSystem === 'imperial' ? 'mph' : 'km/h';
                  return `${label}: ${valueStr} ${valueUnit} | ${speed.toFixed(1)} ${unit}`;
                }
              } else {
                return `${label}: ${valueStr} ${valueUnit} | ${power}`;
              }
            }
          }
        }
      },
      scales: {
        y: {
          title: { display: !isMobile, text: t('lactateCurve.series.lactate') },
          min: 0,
          max: (() => {
            // Glucose shares this axis (yAxisID: "y") and frequently runs
            // higher than lactate at rest — 5-7 mmol/L is normal blood
            // glucose vs. <4 mmol/L resting lactate. If we scale only by
            // lactate, the glucose line gets clipped above the lactate
            // ceiling. Compute the max across both series — and clamp to a
            // sensible floor of 8 mmol/L whenever glucose is visible, so
            // even an unusually low test set still leaves room for the
            // glucose line without clipping.
            const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
            const maxLactate = Math.max(0, ...lactateData.filter(isFiniteNum));
            const glucoseVisible = hasGlucoseData && showGlucose;
            const maxGlucose = glucoseVisible
              ? Math.max(0, ...glucoseData.filter(isFiniteNum))
              : 0;
            const combinedMax = Math.max(maxLactate, maxGlucose);
            const floor = glucoseVisible ? 8 : 0;
            return Math.max(floor, Math.ceil(combinedMax + 1));
          })(),
          ticks: { display: true, font: { size: isMobile ? 9 : 11 } },
          position: "left",
          border: { dash: [6, 6] },
          grid: {
            color: "rgba(0, 0, 0, 0.15)",
            borderDash: [4, 4],
            drawTicks: true,
          },
        },
        y1: {
          title: { display: !isMobile, text: t('lactateCurve.series.heartRate') },
          // Start slightly below the minimum entered HR, but never below 0
          min: Math.max(0, Math.floor(minHeartRate - 10)),
          max: maxHeartRate > 0 ? Math.ceil(maxHeartRate + 10) : 200,
          position: "right",
          ticks: { display: true, font: { size: isMobile ? 9 : 11 } },
          grid: {
            drawOnChartArea: true,
            color: "rgba(0, 0, 0, 0)",
            borderDash: [4, 4],
          },
        },
        ...(hasRPEData ? {
          y2: {
            title: { display: !!showRPE, text: rpeScale === 'borg' ? t('lactateCurve.series.borg') : t('lactateCurve.series.rpe') },
            // Align axis height with lactate axis (starts at baseline).
            min: 0,
            max: rpeScale === 'borg' ? 20 : 10,
            bounds: 'ticks',
            reverse: false,
            grace: 0,
            position: "left",
            offset: true,
            ticks: {
              display: !!showRPE,
              stepSize: 1,
              includeBounds: true,
              autoSkip: false,
              callback: (value) => {
                const rounded = Math.round(value);
                if (rpeScale === 'borg') {
                  return rounded >= 6 ? `${rounded}` : '';
                }
                return rounded >= 1 ? `${rounded}` : '';
              }
            },
            border: {
              display: !!showRPE
            },
            grid: {
              drawOnChartArea: false,
              color: "rgba(0, 0, 0, 0)",
            },
          },
        } : {}),
        ...(hasVO2Data ? {
          y3: {
            title: { display: true, text: "VO₂ (ml/kg/min)" },
            min: Math.max(0, Math.floor(minVO2 - 5)),
            max: maxVO2 > 0 ? Math.ceil(maxVO2 + 5) : 80,
            position: "right",
            ticks: { display: true },
            grid: {
              drawOnChartArea: false,
              color: "rgba(0, 0, 0, 0)",
            },
          },
        } : {}),
        x: {
          title: {
            display: !isMobile,
            text: mockData.sport === 'bike' ? t('lactateCurve.axis.power') :
                  mockData.sport === 'swim' ? 
                    (inputMode === 'pace' ? 
                      (unitSystem === 'imperial' ? t('lactateCurve.axis.pace100yd') : t('lactateCurve.axis.pace100m')) :
                      (unitSystem === 'imperial' ? t('lactateCurve.axis.speedMph') : t('lactateCurve.axis.speedKmh'))
                    ) : 
                    (inputMode === 'pace' ? 
                      (unitSystem === 'imperial' ? t('lactateCurve.axis.paceMile') : t('lactateCurve.axis.paceKm')) :
                      (unitSystem === 'imperial' ? t('lactateCurve.axis.speedMph') : t('lactateCurve.axis.speedKmh'))
                    )
          },
          border: { dash: [6, 6] },
          grid: {
            color: "rgba(0, 0, 0, 0.15)",
            borderDash: [4, 4],
          },
          ticks: {
            maxRotation: isMobile ? 45 : 0,
            font: { size: isMobile ? 9 : 11 },
            callback: function(value, index) {
              const power = powerData[index];
              if (mockData.sport === 'bike') {
                // On mobile omit the "W" suffix to save space
                return isMobile ? `${power}` : `${power}W`;
              } else if (mockData.sport === 'swim') {
                if (inputMode === 'pace') {
                  // powerAsPaceStr handles both stored modes — for
                  // speed-stored data it converts km/h → sec/100m first
                  // instead of treating the km/h number as seconds.
                  const timeStr = powerAsPaceStr(power);
                  if (isMobile) return timeStr;
                  const unit = unitSystem === 'imperial' ? '/100yd' : '/100m';
                  return `${timeStr}${unit}`;
                } else {
                  const speed = powerAsSpeed(power);
                  const unit = unitSystem === 'imperial' ? 'mph' : 'km/h';
                  return isMobile ? `${speed.toFixed(1)}` : `${speed.toFixed(1)} ${unit}`;
                }
              } else {
                if (inputMode === 'pace') {
                  // See swim branch above for why we use powerAsPaceStr.
                  const timeStr = powerAsPaceStr(power);
                  if (isMobile) return timeStr;
                  const unit = unitSystem === 'imperial' ? '/mile' : '/km';
                  return `${timeStr}${unit}`;
                } else {
                  const speed = powerAsSpeed(power);
                  const unit = unitSystem === 'imperial' ? 'mph' : 'km/h';
                  return isMobile ? `${speed.toFixed(1)}` : `${speed.toFixed(1)} ${unit}`;
                }
              }
            }
          }
        },
      },
    };

    const curveMeta = t('lactateCurve.meta', { sport: sportName || mockData.sport || t('common:metrics.test'), count: validResults.length });
    return (
      <CurveCard
        isMobile={isMobile}
        meta={curveMeta}
        onGlossary={() => setShowGlossary(true)}
        bodyClassName={isMobile ? 'p-1.5' : 'p-2 md:p-3'}
      >
        <div className="flex-1 min-h-0" style={{ width: '100%', minWidth: 0, maxWidth: '100%' }}>
          <Line ref={chartRef} data={data} options={options} />
        </div>
        <TrainingGlossary 
          isOpen={showGlossary} 
          onClose={() => setShowGlossary(false)} 
          initialTerm="Lactate Curve"
          initialCategory="Lactate"
        />
      </CurveCard>
    );
  } catch (error) {
    console.error('Error calculating lactate curve:', error);
    return (
      <CurveCard isMobile={isMobile} meta={sportName} bodyClassName={isMobile ? 'p-3' : 'p-6'}>
        <div className="flex flex-col items-center justify-center flex-1">
          <div className={`text-red-500 mb-4 ${isMobile ? 'text-2xl' : 'text-4xl'}`}>⚠️</div>
        <p className={`text-red-500 text-center ${isMobile ? 'text-sm' : ''}`}>{t('lactateCurve.error.title')}</p>
          {demoMode && (
            <p className={`text-gray-400 ${isMobile ? 'text-xs' : 'text-sm'} text-center mt-2`}>
              {t('lactateCurve.error.hint')}
            </p>
          )}
        </div>
      </CurveCard>
    );
  }
};

export default LactateCurve;
