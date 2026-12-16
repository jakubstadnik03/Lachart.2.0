import React, { useRef, useState, useEffect } from 'react';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { calculateThresholds, calculatePolynomialRegression, calculatePolynomialRegressionLactateToHR } from './DataTable';
import { withShortenedLastLevel } from '../../utils/lactateThresholdEngine';
import { convertPowerToPace } from '../../utils/paceConverter';
import { calculateZonesFromTest } from './zoneCalculator';
import { ArrowsRightLeftIcon } from '@heroicons/react/24/outline';
import TestSection from './TestSection';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import { getLocale } from '../../i18n/format';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
);

const TestComparison = ({ tests = [] }) => {
  const { t } = useTranslation('testAnalysis');
  const chartRef = useRef(null);
  const [showThresholdPoints, setShowThresholdPoints] = useState(true);
  const [showHeartRateGraph, setShowHeartRateGraph] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 640);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Early return if no tests or tests array is empty
  if (!tests || !Array.isArray(tests) || tests.length === 0) {
    return (
      <TestSection id="test-comparison" icon={ArrowsRightLeftIcon} tint="sky" title={t('comparison.title')}>
        <div className="text-center py-4 text-slate-500">
          {t('comparison.empty.noTests')}
        </div>
      </TestSection>
    );
  }

  // Ensure all tests have required data and sort by date (oldest first)
  const validTests = tests
    .filter(test => 
    test && 
    test.results && 
    Array.isArray(test.results) && 
    test.results.length > 0
    )
    .sort((a, b) => {
      // Sort by date: oldest first (ascending)
      return new Date(a.date) - new Date(b.date);
    });

  if (validTests.length === 0) {
    return (
      <TestSection id="test-comparison" icon={ArrowsRightLeftIcon} tint="sky" title={t('comparison.title')}>
        <div className="text-center py-4 text-slate-500">
          {t('comparison.empty.noValid')}
        </div>
      </TestSection>
    );
  }

  const normalizeSportKey = (sportRaw) => {
    const s = String(sportRaw || '').toLowerCase();
    if (s === 'bike' || s === 'cycling' || s === 'cycle' || s.includes('bike') || s.includes('ride')) return 'bike';
    if (s === 'run' || s === 'running' || s.includes('run')) return 'run';
    if (s === 'swim' || s === 'swimming' || s.includes('swim')) return 'swim';
    return s;
  };
  const sport = normalizeSportKey(validTests[0]?.sport);
  const isBikeSport = sport === 'bike';

  // Pomocná funkce pro převod hex na rgb
  const hexToRgb = (hex) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? 
      `${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)}` 
      : '0, 0, 0';
  };

  // Definice barev pro zóny
  const zoneColors = {
    'Measured data': '#000000',
    'Log-log': '#52525b',
    'OBLA 2.0': '#86efac',
    'OBLA 2.5': '#fdba74',
    'OBLA 3.0': '#818cf8',
    'OBLA 3.5': '#fda4af',
    'Bsln + 0.5': '#0d9488',
    'Bsln + 1.0': '#c026d3',
    'Bsln + 1.5': '#99f6e4',
    'LTP1': '#16a34a',
    'LTP2': '#dc2626',
    'LTRatio': '#94a3b8'
  };

  // Distinct shades for LT1/LT2 dashed lines per test so each test is recognizable
  const ltp1Shades = ['22, 163, 74', '34, 197, 94', '74, 222, 128', '134, 239, 172', '187, 247, 208']; // zelené: tmavší → světlejší
  const ltp2Shades = ['220, 38, 38', '248, 113, 113', '252, 165, 165', '254, 202, 202', '254, 226, 226'];  // červené: tmavší → světlejší
  const getLtp1Color = (testIndex) => `rgba(${ltp1Shades[Math.min(testIndex, ltp1Shades.length - 1)]}, 0.9)`;
  const getLtp2Color = (testIndex) => `rgba(${ltp2Shades[Math.min(testIndex, ltp2Shades.length - 1)]}, 0.9)`;

  // Vypočítáme thresholds pro každý test + HR polynom pro HR view
  const testsWithThresholds = validTests.map(test => {
    const results = withShortenedLastLevel(test);
    const thresholds = calculateThresholds(test);
    const polyPoints = calculatePolynomialRegression(results);
    const polyPointsLactateToHR = calculatePolynomialRegressionLactateToHR(results);
    const resultsWithHR = results.filter(r => {
      const hr = r.heartRate;
      if (hr == null || hr === '') return false;
      const n = Number(String(hr).replace(',', '.'));
      return !isNaN(n) && n >= 40 && n <= 220;
    });
    return {
      ...test,
      results,
      thresholds,
      polyPoints,
      polyPointsLactateToHR,
      resultsWithHR
    };
  });

  // Vytvoříme datasety pro křivky (power/pace view)
  const datasetsPower = testsWithThresholds.map((test, testIndex) => {
    const opacity = validTests.length === 1 ? 1 : 0.3 + ((0.7 * (validTests.length - 1 - testIndex)) / (validTests.length - 1));

    const measuredDataset = {
      label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - Data points`,
      data: test.results.map((result, pointIndex) => ({
        x: result.power,
        y: result.lactate,
        pointIndex: pointIndex + 1,
        testIndex: testIndex
      })),
      borderColor: `rgba(33, 150, 243, ${opacity})`,
      backgroundColor: 'transparent',
      pointRadius: 6,
      pointBorderColor: `rgba(0, 0, 0, ${opacity})`,
      pointBackgroundColor: `rgba(255, 255, 255, ${opacity})`,
      pointBorderWidth: 2,
      borderWidth: 2,
      tension: 0.4,
      showLine: false,
      order: testIndex * 3
    };

    const polyDataset = {
      label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - Polynomial Fit`,
      data: test.polyPoints.map(point => ({ ...point, testIndex: testIndex })),
      borderColor: `rgba(33, 150, 243, ${opacity})`,
      backgroundColor: 'transparent',
      pointRadius: 0,
      pointBorderWidth: 0,
      borderWidth: 2,
      tension: 0.4,
      showLine: true,
      order: testIndex * 3 + 1,
      hitRadius: 10 // Allow hovering over the line
    };

    const thresholdDatasets = Object.entries(test.thresholds)
      .filter(([key]) => !['heartRates', 'lactates', 'LTRatio', 'testAnalysis'].includes(key))
      .map(([key, value]) => {
        const color = zoneColors[key];
        const rgbaColor = `rgba(${hexToRgb(color)}, ${opacity})`;
        return {
          label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - ${key}`,
          data: [{ x: value, y: test.thresholds.lactates[key] || 0, label: key, testIndex: testIndex }],
          borderColor: rgbaColor,
          backgroundColor: rgbaColor,
          pointRadius: 8,
          pointStyle: 'circle',
          showLine: false,
          order: testIndex * 3 + 2
        };
      });

    return [measuredDataset, polyDataset, ...thresholdDatasets];
  }).flat();

  // Datasety pro HR view: X = lactate (mmol/L), Y = tepy (heart rate bpm), červená křivka
  const datasetsHR = testsWithThresholds.map((test, testIndex) => {
    const opacity = validTests.length === 1 ? 1 : 0.3 + ((0.7 * (validTests.length - 1 - testIndex)) / (validTests.length - 1));
    const redRgba = `rgba(220, 38, 38, ${opacity})`;

    const measuredDataset = {
      label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - Data points`,
      data: test.resultsWithHR.map((r, pointIndex) => ({
        x: Number(String(r.lactate).replace(',', '.')),
        y: Number(String(r.heartRate).replace(',', '.')),
        pointIndex: pointIndex + 1,
        testIndex: testIndex
      })),
      borderColor: redRgba,
      backgroundColor: 'transparent',
      pointRadius: 6,
      pointBorderColor: `rgba(0, 0, 0, ${opacity})`,
      pointBackgroundColor: `rgba(254, 242, 242, ${opacity})`,
      pointBorderWidth: 2,
      borderWidth: 2,
      tension: 0.4,
      showLine: false,
      order: testIndex * 3
    };

    const polyDataset = {
      label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - Polynomial Fit`,
      data: test.polyPointsLactateToHR.map(point => ({ ...point, testIndex: testIndex })),
      borderColor: redRgba,
      backgroundColor: 'transparent',
      pointRadius: 0,
      pointBorderWidth: 0,
      borderWidth: 2,
      tension: 0.4,
      showLine: true,
      order: testIndex * 3 + 1,
      hitRadius: 10 // Allow hovering over the line
    };

    const thresholdDatasets = (test.thresholds?.heartRates && test.thresholds?.lactates)
      ? (['LTP1', 'LTP2', 'IAT', 'Log-log']).filter(key => {
          const hr = test.thresholds.heartRates[key];
          const la = test.thresholds.lactates[key];
          return hr != null && !isNaN(Number(hr)) && la != null && !isNaN(Number(la));
        }).map(key => {
          const color = zoneColors[key];
          const rgbaColor = `rgba(${hexToRgb(color)}, ${opacity})`;
          return {
            label: `${new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })} - ${key}`,
            data: [{ x: Number(test.thresholds.lactates[key]), y: Number(test.thresholds.heartRates[key]), label: key, testIndex: testIndex }],
            borderColor: rgbaColor,
            backgroundColor: rgbaColor,
            pointRadius: 8,
            pointStyle: 'circle',
            showLine: false,
            order: testIndex * 3 + 2
          };
        })
      : [];

    return [measuredDataset, polyDataset, ...thresholdDatasets];
  }).flat();

  const datasets = showHeartRateGraph ? datasetsHR : datasetsPower;
  const hasAnyHRData = testsWithThresholds.some(t => (t.resultsWithHR || []).length >= 2);

  const displayDatasets = showThresholdPoints
    ? datasets
    : datasets.filter(ds => {
        const suffix = ds.label.split(' - ')[1];
        return suffix === 'Data points' || suffix === 'Polynomial Fit';
      });

  const allPowerValues = validTests.flatMap(test => test.results.map(result => result.power));
  const minPower = Math.min(...allPowerValues);
  const maxPower = Math.max(...allPowerValues);
  const powerRange = maxPower - minPower;
  const axisLimitsPower = {
    min: minPower - (powerRange * 0.1),
    max: maxPower + (powerRange * 0.1)
  };

  const allHRValues = validTests.flatMap(test =>
    (test.results || []).map(r => Number(String(r.heartRate).replace(',', '.'))).filter(n => !isNaN(n) && n >= 40 && n <= 220)
  ).concat(
    testsWithThresholds.flatMap(t => Object.values(t.thresholds?.heartRates || {}).filter(v => v != null && !isNaN(Number(v))).map(Number))
  );
  const minHR = allHRValues.length ? Math.min(...allHRValues) : 80;
  const maxHR = allHRValues.length ? Math.max(...allHRValues) : 180;
  const hrRange = maxHR - minHR || 50;
  const axisLimitsHRY = {
    min: Math.max(0, minHR - hrRange * 0.1),
    max: Math.min(250, maxHR + hrRange * 0.1)
  };

  const allLactateValuesHR = validTests.flatMap(test =>
    (test.results || []).map(r => Number(String(r.lactate).replace(',', '.'))).filter(n => !isNaN(n))
  ).concat(
    testsWithThresholds.flatMap(t => Object.values(t.thresholds?.lactates || {}).filter(v => v != null && !isNaN(Number(v))).map(Number))
  );
  const minLactateHR = allLactateValuesHR.length ? Math.min(...allLactateValuesHR) : 0;
  const maxLactateHR = allLactateValuesHR.length ? Math.max(...allLactateValuesHR) : 4;
  const lactateRangeHR = maxLactateHR - minLactateHR || 1;
  const axisLimitsHRX = {
    min: Math.max(0, minLactateHR - lactateRangeHR * 0.1),
    max: maxLactateHR + lactateRangeHR * 0.1
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'nearest', intersect: false },
    scales: {
      y: {
        beginAtZero: showHeartRateGraph ? false : true,
        min: showHeartRateGraph ? axisLimitsHRY.min : undefined,
        max: showHeartRateGraph ? axisLimitsHRY.max : undefined,
        grid: { color: "rgba(0, 0, 0, 0.1)", borderDash: [5, 5] },
        title: {
          display: !isMobile,
          text: showHeartRateGraph ? t('comparison.axis.hr') : t('comparison.axis.lactate'),
          font: { size: isMobile ? 11 : 13 }
        },
        ticks: showHeartRateGraph ? { callback: (value) => Math.round(value) } : undefined
      },
      x: {
        type: 'linear',
        min: showHeartRateGraph ? axisLimitsHRX.min : axisLimitsPower.min,
        max: showHeartRateGraph ? axisLimitsHRX.max : axisLimitsPower.max,
        reverse: !showHeartRateGraph && !isBikeSport,
        grid: { color: "rgba(0, 0, 0, 0.1)", borderDash: [5, 5] },
        title: {
          display: !isMobile,
          text: showHeartRateGraph ? t('comparison.axis.lactate') : (isBikeSport ? t('comparison.axis.power') : t('comparison.axis.pace')),
          font: { size: isMobile ? 11 : 13 }
        },
        ticks: {
          callback: function(value) {
            if (showHeartRateGraph) return value.toFixed(1);
            return convertPowerToPace(value, sport);
          }
        }
      },
    },
    plugins: {
      tooltip: {
        enabled: true,
        mode: 'nearest',
        intersect: false,
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        titleColor: '#111827',
        titleFont: { weight: 'bold', size: 14 },
        bodyColor: '#111827',
        bodyFont: { size: 13 },
        borderColor: '#F3F4F6',
        borderWidth: 1,
        padding: 12,
        cornerRadius: 12,
        displayColors: true,
        boxWidth: 8,
        boxHeight: 8,
        usePointStyle: true,
        callbacks: {
          title: function(tooltipItems) {
            const item = tooltipItems[0];
            const date = item.dataset.label.split(' - ')[0];
            return date;
          },
          label: function(context) {
            const point = context.raw;
            const testIndex = point.testIndex;
            const currentTest = testsWithThresholds[testIndex];
            const datasetLabel = context.dataset.label.split(' - ')[1];
            // The dataset label stays the stable id; only the shown name is translated.
            const shownLabel = datasetLabel === 'Data points' ? t('comparison.tooltip.dataPoints') : datasetLabel === 'Polynomial Fit' ? t('comparison.tooltip.polyFit') : datasetLabel;

            if (showHeartRateGraph) {
              const lactateStr = `${point.x.toFixed(1)} mmol/L`;
              const hrStr = `${Math.round(point.y)} bpm`;
              if (datasetLabel === 'Data points' || datasetLabel === 'Polynomial Fit') {
                return t('comparison.tooltip.hrPoint', { lactate: lactateStr, hr: hrStr });
              }
              return t('comparison.tooltip.hrThreshold', { label: datasetLabel, lactate: lactateStr, hr: hrStr });
            }

            const xValue = isBikeSport ? `${Math.round(point.x)} W` : convertPowerToPace(point.x, sport);

            if (datasetLabel === 'Data points' || datasetLabel === 'Polynomial Fit') {
              return t(isBikeSport ? 'comparison.tooltip.pointPower' : 'comparison.tooltip.pointPace', { label: shownLabel, value: xValue, lactate: point.y.toFixed(1) });
            }

            if (datasetLabel === 'LTRatio') {
              return t('comparison.tooltip.ratio', { label: datasetLabel, ratio: currentTest.thresholds.LTRatio || t('comparison.na') });
            }

            const hr = currentTest.thresholds.heartRates[datasetLabel];
            return t(isBikeSport ? 'comparison.tooltip.thresholdPower' : 'comparison.tooltip.thresholdPace', { label: datasetLabel, value: xValue, lactate: point.y.toFixed(1), hr: hr ? Math.round(hr) : t('comparison.na') });
          }
        }
      },
      legend: { display: false }
    },
  };

  const compareActions = (
    <>
      <button
        type="button"
        onClick={() => setShowHeartRateGraph(s => !s)}
        className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
          showHeartRateGraph ? 'bg-primary border-primary text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
        title={showHeartRateGraph ? t('comparison.actions.toPower') : t('comparison.actions.toHr')}
      >
        {t('comparison.actions.hrVsLa')}
      </button>
      <button
        type="button"
        onClick={() => setShowThresholdPoints(s => !s)}
        className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
          showThresholdPoints ? 'bg-primary border-primary text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
        title={showThresholdPoints ? t('comparison.actions.hideThresholds') : t('comparison.actions.showThresholds')}
      >
        {t('comparison.actions.thresholds')}
      </button>
    </>
  );

  const dateSpan = validTests.length > 1
    ? `${new Date(validTests[0].date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: 'short', year: 'numeric' })} → ${new Date(validTests[validTests.length - 1].date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: 'short', year: 'numeric' })}`
    : new Date(validTests[0].date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <TestSection
      id="test-comparison"
      icon={ArrowsRightLeftIcon}
      tint="sky"
      title={t('comparison.title')}
      meta={t('comparison.meta', { count: validTests.length, span: dateSpan })}
      subtitle={t('comparison.subtitle')}
      actions={compareActions}
      collapsible
      bodyClassName="!px-2 sm:!px-4"
    >
      {/* Horizontal scroll only around the chart — avoid root overflow-x-auto (forces overflow-y: auto and can clip content below). */}
      <div className="relative w-full min-h-0 overflow-x-auto -mx-1 px-1">
      <div className="relative w-full h-[300px] sm:h-[450px] md:h-[450px] min-w-[280px]">
        {showHeartRateGraph && !hasAnyHRData ? (
          <div className="h-full flex items-center justify-center rounded-xl border border-gray-200 bg-gray-50 text-center p-6">
            <p className="text-gray-600">{t('comparison.empty.noHr')}</p>
          </div>
        ) : (
          <Line 
            key={`${validTests.map(t => t._id).join(',')}|thr:${showThresholdPoints}|hr:${showHeartRateGraph}`}
            ref={chartRef}
            options={options} 
            data={{ datasets: displayDatasets }}
            plugins={[{
              id: 'ltpLinesPlugin',
              afterDraw: (chart) => {
                if (showHeartRateGraph || !showThresholdPoints) return;
                const ctx = chart.ctx;
                const chartArea = chart.chartArea;
                const xScale = chart.scales.x;
                const testsList = testsWithThresholds;
                const dateStr = (d) => d ? new Date(d).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' }) : '';
                for (let testIndex = 0; testIndex < testsList.length; testIndex++) {
                  const test = testsList[testIndex];
                  const ltp1 = test.thresholds != null ? test.thresholds['LTP1'] : null;
                  const ltp2 = test.thresholds != null ? test.thresholds['LTP2'] : null;
                  const ltp1Lactate = test.thresholds?.lactates?.['LTP1'];
                  const ltp2Lactate = test.thresholds?.lactates?.['LTP2'];
                  const testDate = dateStr(test.date);
                  const linesToDraw = [];
                  if (ltp1 != null && ltp1 !== '') linesToDraw.push({ value: ltp1, lactate: ltp1Lactate, label: 'LT1', color: getLtp1Color(testIndex) });
                  if (ltp2 != null && ltp2 !== '') linesToDraw.push({ value: ltp2, lactate: ltp2Lactate, label: 'LT2', color: getLtp2Color(testIndex) });
                  for (let i = 0; i < linesToDraw.length; i++) {
                    const ltp = linesToDraw[i];
                    const xPixel = xScale.getPixelForValue(ltp.value);
                    if (xPixel < chartArea.left || xPixel > chartArea.right) continue;
                    ctx.save();
                    ctx.strokeStyle = ltp.color;
                    ctx.lineWidth = 2;
                    ctx.setLineDash([5, 5]);
                    ctx.beginPath();
                    ctx.moveTo(xPixel, chartArea.top);
                    ctx.lineTo(xPixel, chartArea.bottom);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    const valueText = isBikeSport ? `${Math.round(ltp.value)}W` : convertPowerToPace(ltp.value, sport);
                    const lactateText = ltp.lactate != null ? `${Number(ltp.lactate).toFixed(1)}` : '';
                    const mobileMode = chart.width < 480;
                    ctx.font = mobileMode ? '9px sans-serif' : '11px sans-serif';
                    ctx.fillStyle = '#1f2937';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    const labelX = xPixel + 5;
                    const rowH = mobileMode ? 20 : 28;
                    const labelY = chartArea.top + 12 + testIndex * rowH + i * (mobileMode ? 10 : 14);
                    const fullLabel = mobileMode
                      ? `${ltp.label}: ${valueText}${lactateText ? ' ' + lactateText : ''}`
                      : testDate ? `${ltp.label} (${testDate}): ${valueText}${lactateText ? ' | ' + lactateText + ' mmol/L' : ''}` : `${ltp.label}: ${valueText}${lactateText ? ' | ' + lactateText + ' mmol/L' : ''}`;
                    ctx.fillText(fullLabel, labelX, labelY);
                    ctx.restore();
                  }
                }
              }
            }]}
          />
        )}
      </div>
      </div>

      {/* Zones Comparison Table */}
      {validTests.length > 0 && (() => {
        const zonesForTests = validTests.map(test => calculateZonesFromTest(test));
        const hasValidZones = zonesForTests.some(z => z !== null);
        
        if (!hasValidZones) return null;
        
        const parsePaceToSeconds = (val) => {
          if (val == null) return 0;
          if (typeof val === 'number' && !isNaN(val)) return val;
          if (typeof val === 'string' && val.includes(':')) {
            const parts = val.split(':').map(Number);
            return (parts[0] || 0) * 60 + (parts[1] || 0);
          }
          return parseFloat(val) || 0;
        };
        const formatChangeValue = (change, isPace = false) => {
          if (change == null || Math.abs(change) < 0.1) return '0';
          const sign = change > 0 ? '+' : '';
          if (isPace && sport !== 'bike') {
            const secs = Math.abs(change);
            const mins = Math.floor(secs / 60);
            const sec = Math.round(secs % 60);
            return `${sign}${mins}:${sec.toString().padStart(2, '0')}`;
          }
          return `${sign}${Math.round(change)}`;
        };
        const renderChangeCell = (prevZones, currZones, zoneKey) => {
          if (!prevZones || !currZones) {
            return (
              <td className="px-2 py-1.5 text-gray-400 text-xs border-l border-gray-200 bg-gray-50">−</td>
            );
          }
          const prevZone = (prevZones.power || prevZones.pace)?.[zoneKey];
          const currZone = (currZones.power || currZones.pace)?.[zoneKey];
          const prevHR = prevZones.heartRate?.[zoneKey];
          const currHR = currZones.heartRate?.[zoneKey];
          if (!prevZone || !currZone) return <td className="px-2 py-1.5 text-gray-400">−</td>;
          const prevMin = isBikeSport ? prevZone.min : parsePaceToSeconds(prevZone.min);
          const currMin = isBikeSport ? currZone.min : parsePaceToSeconds(currZone.min);
          const prevMax = isBikeSport ? prevZone.max : parsePaceToSeconds(prevZone.max);
          const currMax = isBikeSport ? currZone.max : parsePaceToSeconds(currZone.max);
          const changeMin = isBikeSport ? currMin - prevMin : prevMin - currMin;
          const changeMax = isBikeSport ? currMax - prevMax : prevMax - currMax;
          const isImprove = changeMin > 0;
          const hrChangeMin = currHR?.min != null && prevHR?.min != null ? currHR.min - prevHR.min : null;
          const hrChangeMax = currHR?.max != null && prevHR?.max != null ? currHR.max - prevHR.max : null;
          const hrImprove = hrChangeMin != null && hrChangeMin > 0;
          const noChange = Math.abs(changeMin) < 0.1 && (hrChangeMin == null || Math.abs(hrChangeMin) < 1);
          const bgClass = noChange ? 'bg-gray-50' : isImprove ? 'bg-emerald-50' : 'bg-red-50';
          const arrow = noChange ? '−' : isImprove ? '↑' : '↓';
          const textClass = noChange ? 'text-gray-500' : isImprove ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold';
          return (
            <td className={`px-2 py-1.5 text-xs border-l border-gray-200 ${bgClass}`} title={noChange ? t('comparison.zones.noChange') : isImprove ? t('comparison.zones.improvement') : t('comparison.zones.decline')}>
              <div className="space-y-0.5">
                <div className={textClass}>
                  <span className="mr-1" aria-hidden>{arrow}</span>
                  {isBikeSport ? `${formatChangeValue(changeMin)} / ${formatChangeValue(changeMax)} W` : `${formatChangeValue(changeMin, true)} / ${formatChangeValue(changeMax, true)}`}
                </div>
                {hrChangeMin != null && (hrChangeMin !== 0 || hrChangeMax !== 0) && (
                  <div className={hrImprove ? 'text-emerald-600 text-xs' : 'text-red-600 text-xs'}>
                    <span aria-hidden>{hrImprove ? '↑' : '↓'}</span> {t('common:metrics.hr')} {formatChangeValue(hrChangeMin)} / {formatChangeValue(hrChangeMax)}
                  </div>
                )}
              </div>
            </td>
          );
        };

        return (
          <div className="mt-5 overflow-x-auto pb-2">
            <h3 className="text-[13.5px] font-bold text-slate-900">{t('comparison.zones.title')}</h3>
            <p className="text-[11px] text-slate-500 mt-0.5 mb-2.5">
              <Trans i18nKey="testAnalysis:comparison.zones.legend" components={{ up: <span className="text-emerald-600 font-semibold" />, down: <span className="text-rose-600 font-semibold" /> }} />
            </p>
            <table className="min-w-full text-xs sm:text-sm border-collapse border border-slate-200 rounded-lg overflow-hidden">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="px-3 py-2 text-left font-semibold border-r border-gray-200">{t('common:metrics.zone')}</th>
                  {validTests.map((test, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && (
                        <th className="px-2 py-1.5 text-center font-medium text-gray-600 bg-gray-50 border-r border-gray-200 whitespace-nowrap" colSpan={1}>
                          {t('comparison.zones.change')}
                        </th>
                      )}
                      <th className="px-3 py-2 text-left font-semibold border-r border-gray-200" colSpan={2}>
                        {new Date(test.date).toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: '2-digit', year: '2-digit' })}
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-600 border-r border-gray-200"></th>
                  {validTests.map((_, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && <th className="px-2 py-1 text-center text-xs font-medium text-gray-500 bg-gray-50 border-r border-gray-200">{t('comparison.zones.vsPrev')}</th>}
                      <th className="px-2 py-1 text-left text-xs font-medium text-gray-600 border-r border-gray-200">{isBikeSport ? t('comparison.axis.power') : t('common:metrics.pace')}</th>
                      <th className="px-2 py-1 text-left text-xs font-medium text-gray-600 border-r border-gray-200">{t('common:metrics.hr')}</th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/*
                  Use a stable zone key list instead of relying on the first test.
                  Some tests can miss threshold anchors => null zones, which previously
                  hid the whole table body when the first selected test was invalid.
                */}
                {[1, 2, 3, 4, 5].map(zoneNum => {
                  const zoneKey = `zone${zoneNum}`;
                  return (
                    <tr key={zoneNum} className="border-b border-gray-100 hover:bg-gray-50/80">
                      <td className="px-3 py-2 font-medium border-r border-gray-200">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${
                          zoneNum === 1 ? 'bg-blue-100 text-blue-700' :
                          zoneNum === 2 ? 'bg-green-100 text-green-700' :
                          zoneNum === 3 ? 'bg-yellow-100 text-yellow-700' :
                          zoneNum === 4 ? 'bg-orange-100 text-orange-700' :
                          'bg-red-100 text-red-700'
                        }`}>
                          {zoneNum}
                        </span>
                      </td>
                      {zonesForTests.map((zones, testIndex) => {
                        if (testIndex > 0) {
                          return (
                            <React.Fragment key={`ch-${testIndex}`}>
                              {renderChangeCell(zonesForTests[testIndex - 1], zones, zoneKey)}
                              <td className="px-2 py-2 border-r border-gray-200">
                                {zones && (zones.power || zones.pace)?.[zoneKey]
                                  ? (isBikeSport ? `${(zones.power || zones.pace)[zoneKey].min}-${(zones.power || zones.pace)[zoneKey].max} W` : `${(zones.power || zones.pace)[zoneKey].min}–${(zones.power || zones.pace)[zoneKey].max}`)
                                  : '−'}
                              </td>
                              <td className="px-2 py-2 border-r border-gray-200">
                                {zones?.heartRate?.[zoneKey] ? `${zones.heartRate[zoneKey].min}-${zones.heartRate[zoneKey].max}` : '−'}
                              </td>
                            </React.Fragment>
                          );
                        }
                        return (
                          <React.Fragment key={testIndex}>
                            <td className="px-2 py-2 border-r border-gray-200">
                              {zones && (zones.power || zones.pace)?.[zoneKey]
                                ? (isBikeSport ? `${(zones.power || zones.pace)[zoneKey].min}-${(zones.power || zones.pace)[zoneKey].max} W` : `${(zones.power || zones.pace)[zoneKey].min}–${(zones.power || zones.pace)[zoneKey].max}`)
                                : '−'}
                            </td>
                            <td className="px-2 py-2 border-r border-gray-200">
                              {zones?.heartRate?.[zoneKey] ? `${zones.heartRate[zoneKey].min}-${zones.heartRate[zoneKey].max}` : '−'}
                            </td>
                          </React.Fragment>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })()}
    </TestSection>
  );
};

export default TestComparison; 