import React, { useMemo, useState, useEffect, useRef, useCallback } from "react";
import ReactDOM from "react-dom";
import { useNavigate } from "react-router-dom";
import { EllipsisVerticalIcon } from "@heroicons/react/24/outline";
import { resolveDistanceUnitSystem, formatDistance, formatPaceMMSS, paceSecondsToDisplaySeconds, paceUnitShort, parseLapDistanceToMeters } from "../../utils/unitsConverter";
import { getStravaActivityDetail, getGarminActivityDetail } from "../../services/api";
import { useCategories } from "../../context/CategoryContext";
import { filterWorkResults, classifyWorkLaps, getWorkLapMetricValue } from "../../utils/workLapFilter";
import { enrichTrainingsWithCategory, normalizeCategoryKey } from "../../utils/trainingCategory";
import {
  getChartIntervals, needsStravaLapFetch, resolveStravaNumericId,
  needsGarminLapFetch, resolveGarminNumericId, canChartTraining,
} from "../../utils/trainingChartIntervals";
import { sameSession } from "../../utils/dedupeTrainingRows";
import { useTranslation } from "../../i18n";
import { getLocale } from "../../i18n/format";

// Label for a stored sport value; unknown sports keep their capitalised name.
const SPORT_LABEL_KEYS = {
  cycling: "common:sports.bike", running: "common:sports.run", swimming: "common:sports.swim",
  bike: "sportShort.bike", run: "sportShort.run", swim: "sportShort.swim",
};
const sportLabel = (s, t) => (
  SPORT_LABEL_KEYS[s] ? t(SPORT_LABEL_KEYS[s]) : String(s).charAt(0).toUpperCase() + String(s).slice(1)
);

const CATEGORY_OPTION_PREFIX = '__category__:';
const PICKER_ALL = "__all__";
const PICKER_LACTATE = "__lactate__";
const PICKER_UNCATEGORIZED = "__uncategorized__";
const CHART_SCROLL_LAP_THRESHOLD = 12;
const CHART_MIN_BAR_PX = 6;

function trainingKey(t) {
  if (!t) return "";
  return String(t._id || t.id || t.stravaId || `${t.title || "training"}-${t.date || t.timestamp || ""}`);
}

function trainingTitleNorm(t) {
  return String(t?.title || t?.titleManual || t?.name || "").trim().toLowerCase();
}

function keysWithSameTitle(trainings, key) {
  const clicked = trainings.find(t => trainingKey(t) === key);
  const norm = trainingTitleNorm(clicked);
  if (!norm) return [key];
  return trainings.filter(t => trainingTitleNorm(t) === norm).map(trainingKey);
}

function formatTrainingPickerDate(t) {
  const d = t?.date || t?.startDate || t?.timestamp;
  if (!d) return "—";
  return new Date(d).toLocaleDateString(getLocale("en-US"), { day: "numeric", month: "short", year: "2-digit" });
}

/** Matches LapsBarChart / TrainingItem palette exactly. */
const INTERVAL_TYPE_BAR = {
  warmup:   { normal: '#fbbf24', hovered: '#f59e0b' },
  recovery: { normal: '#d1d5db', hovered: '#9ca3af' },
  cooldown: { normal: '#38bdf8', hovered: '#0ea5e9' },
};

/* ── tiny helpers ──────────────────────────────────────────────────────────── */
function axisTickPercent(i, n) {
  return n <= 1 ? 50 : (i / (n - 1)) * 100;
}
/** Pin top/bottom ticks to chart edges so 0 aligns with the bar baseline. */
function axisTickStyle(i, n) {
  if (n <= 1) return { top: "50%", transform: "translateY(-50%)" };
  if (i === 0) return { top: "0%", transform: "translateY(0)" };
  if (i === n - 1) return { top: "100%", transform: "translateY(-100%)" };
  return { top: `${axisTickPercent(i, n)}%`, transform: "translateY(-50%)" };
}
function trainingResultsOf(t) {
  return Array.isArray(t?.results) ? t.results : [];
}
function parsePaceSecs(v) {
  if (!v) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const p = v.split(":");
    if (p.length === 2) {
      const m = parseInt(p[0], 10), s = parseInt(p[1], 10);
      if (!isNaN(m) && !isNaN(s)) return m * 60 + s;
    }
    const n = Number(v);
    if (!isNaN(n)) return n;
  }
  return null;
}
function isPlausiblePaceSec(sec, sport) {
  if (!Number.isFinite(sec) || sec <= 0) return false;
  if (sport === "swim") return sec >= 25 && sec <= 600;
  if (sport === "run") return sec >= 100 && sec <= 900;
  return sec >= 60 && sec <= 1200;
}
function lapPaceSecs(r, sport) {
  const parsed = parsePaceSecs(r?.power);
  if (parsed && isPlausiblePaceSec(parsed, sport)) return parsed;
  const dur = parseDurationSecs(r);
  const dist = parseDistMeters(r?.distance || (r?.durationType === "distance" ? r?.duration : null), sport);
  if (dur >= 30 && dist >= 100) {
    const pace = sport === "swim" ? (dur / dist) * 100 : (dur / dist) * 1000;
    if (isPlausiblePaceSec(pace, sport)) return Math.round(pace);
  }
  return null;
}
function filterPaceIqr(paces, mult = 1.5) {
  if (paces.length < 4) return paces;
  const sorted = [...paces].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)];
  const q3 = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;
  const lo = q1 - mult * iqr;
  const hi = q3 + mult * iqr;
  const filtered = paces.filter((p) => p >= lo && p <= hi);
  return filtered.length >= 2 ? filtered : paces;
}

function computePaceAxisFromPaces(workPaces, slowPaces, sport) {
  const isSwim = sport === "swim";
  const maxSlowCap = isSwim ? 600 : 720;
  const fastPad = isSwim ? 3 : 8;
  const slowPad = isSwim ? 5 : 15;

  const workSet = filterPaceIqr(workPaces, 1.5);
  const slowSet = filterPaceIqr(slowPaces.length ? slowPaces : workSet, 2);

  const globalFast = Math.min(...workSet);
  const globalSlow = Math.max(...slowSet);

  let minP = Math.max(isSwim ? 25 : 60, globalFast - fastPad);
  minP = Math.floor(minP / 5) * 5;

  let maxP = Math.min(maxSlowCap, globalSlow + slowPad);
  maxP = Math.ceil(maxP / 5) * 5;
  maxP = Math.max(maxP, minP + 30);

  return {
    minPace: minP,
    maxPace: maxP,
    // Ticks run top to bottom. A faster lap is a taller bar, so the fast
    // edge (fewest seconds) is the top tick and the slow edge the bottom one.
    paceValues: Array.from({ length: 6 }, (_, i) => Math.round(minP + (i * (maxP - minP)) / 5)),
  };
}

/** Pace Y-axis from lap rows — work laps set the fast edge, all laps set the slow edge. */
function computePaceAxisFromResults(rows, sport) {
  const workPaces = [];
  const allPaces = [];
  for (const { r, sport: rowSport } of rows) {
    const s = rowSport || sport;
    const dur = parseDurationSecs(r);
    const dist = parseDistMeters(r.distance || (r.durationType === "distance" ? r.duration : null), s);
    if ((s === "run" || s === "swim") && (dur < 30 || dist < 100)) continue;
    const pace = lapPaceSecs(r, s);
    if (!pace || !isPlausiblePaceSec(pace, s)) continue;
    if (s === "run" && pace > 1200) continue;
    allPaces.push(pace);
    const type = String(r?.intervalType || "").toLowerCase();
    if (!type || type === "work") workPaces.push(pace);
  }
  const fastSet = workPaces.length >= 2 ? workPaces : allPaces;
  if (!fastSet.length) {
    return { minPace: 180, maxPace: 330, paceValues: [180, 210, 240, 270, 300, 330] };
  }
  return computePaceAxisFromPaces(fastSet, allPaces.length ? allPaces : fastSet, sport);
}
/**
 * Lap distance in metres. Swim laps always arrive in metres; the generic
 * "small number = km" guess turned a 25 m pool length into 25 km, which the
 * tooltip printed and the chart drew as one bar the width of the session.
 */
function parseDistMeters(d, sport) {
  if (normalizeSport(sport) === 'swim') {
    const n = typeof d === 'number' ? d : Number(String(d ?? '').trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  return parseLapDistanceToMeters(d);
}
/** Normalize sport string → 'run' | 'bike' | 'swim' | original lowercase | '' */
function normalizeSport(sport) {
  const s = String(sport || '').toLowerCase();
  if (!s) return '';
  if (s.includes('run') || s.includes('běh') || s.includes('beh')) return 'run';
  if (s.includes('swim') || s.includes('plav')) return 'swim';
  if (s.includes('ride') || s.includes('bike') || s.includes('cycl') || s.includes('kolo')) return 'bike';
  return s;
}

/** Resolve a training's sport with fallbacks (sport → type → activityType → title). */
function resolveTrainingSport(t) {
  if (!t) return '';
  const candidates = [t.sport, t.sport_type, t.activityType, t.type, t.title, t.titleManual, t.name];
  for (const c of candidates) {
    const n = normalizeSport(c);
    if (n === 'run' || n === 'swim' || n === 'bike') return n;
  }
  return '';
}

function parseDurationSecs(r) {
  if (!r || typeof r !== "object") return 0;
  for (const k of ["moving_time","totalTimerTime","total_timer_time","totalElapsedTime","total_elapsed_time","elapsed_time","duration"]) {
    const v = r[k];
    if (v == null) continue;
    if (typeof v === "number") return v;
    if (typeof v === "string") {
      if (v.includes(":")) {
        const p = v.split(":").map(Number);
        if (p.length === 2) return p[0]*60+p[1];
        if (p.length === 3) return p[0]*3600+p[1]*60+p[2];
      }
      const n = parseFloat(v);
      if (!isNaN(n) && n > 0) return n;
    }
  }
  return 0;
}

/* ── Bar tooltip ───────────────────────────────────────────────────────────── */
function BarTooltip({ barRef, visible, index, power, heartRate, lactate, duration, durationType, durationSeconds, distance, sport, user, intervalType = null }) {
  // `tr` throughout this file: sessions and interval types are called `t`.
  const { t: tr } = useTranslation("dashboardCharts");
  const [pos, setPos] = useState({ top: 0, left: 0, barCenterX: 0 });
  const tooltipRef = useRef(null);
  const unitSystem = resolveDistanceUnitSystem(user, "metric");

  useEffect(() => {
    if (!visible || !barRef.current) return;
    const upd = () => {
      const r = barRef.current?.getBoundingClientRect();
      if (!r) return;
      const TIP_W = 170, GAP = 8, MARGIN = 8;
      const fillEl = barRef.current?.querySelector('[data-bar-fill]');
      const fillRect = fillEl?.getBoundingClientRect();
      const barTop = fillRect?.top ?? r.top;
      const top = barTop - GAP;
      const idealLeft = r.left + r.width / 2;
      const left = Math.max(TIP_W / 2 + MARGIN, Math.min(idealLeft, window.innerWidth - TIP_W / 2 - MARGIN));
      setPos({ top, left, barCenterX: idealLeft });
    };
    upd();
    window.addEventListener("scroll", upd, true);
    window.addEventListener("resize", upd);
    return () => { window.removeEventListener("scroll", upd, true); window.removeEventListener("resize", upd); };
  }, [visible, barRef]);

  if (!visible || !pos.top) return null;

  const fmtDur = (v) => {
    if (!v && v !== 0) return null;
    if (typeof v === "string" && /[km]/i.test(v)) return null;
    const sec = typeof v === "number" ? v : parseDurationSecs({ duration: v });
    if (!sec || sec <= 0) return null;
    if (sec >= 3600) {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = Math.round(sec % 60);
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
  };
  const fmtPace = (v) => {
    const s = parsePaceSecs(v);
    if (!s) return null;
    const displaySec = paceSecondsToDisplaySeconds(s, { sport: 'run', unitSystem, testRunPerMileStorage: false });
    return `${formatPaceMMSS(displaySec)}${paceUnitShort(unitSystem, 'run')}`;
  };
  const fmtSwimPace = (v) => {
    const s = parsePaceSecs(v);
    if (!s) return null;
    const displaySec = paceSecondsToDisplaySeconds(s, { sport: 'swim', unitSystem, testRunPerMileStorage: false });
    return `${formatPaceMMSS(displaySec)}${paceUnitShort(unitSystem, 'swim')}`;
  };
  const fmtDist = (v) => {
    const m = typeof v === "number" ? v : parseDistMeters(v, sport);
    if (!m) return null;
    return formatDistance(m, unitSystem).formatted;
  };

  const durSec = (() => {
    if (Number(durationSeconds) > 0) return Number(durationSeconds);
    if (durationType === "distance") {
      return parseDurationSecs({ duration: distance, moving_time: distance });
    }
    return parseDurationSecs({ duration, durationType, moving_time: duration, elapsed_time: duration });
  })();
  const distM = parseDistMeters(distance, sport)
    || (durationType === "distance" ? parseDistMeters(duration, sport) : 0);

  const rows = [
    durSec > 0 ? { label: tr("common:metrics.time"),     value: fmtDur(durSec) } : null,
    distM > 0  ? { label: tr("common:metrics.distance"), value: fmtDist(distM) } : null,
    sport === "run"                     && power ? { label: tr("common:metrics.pace"),  value: fmtPace(power)     } : null,
    sport === "swim"                    && power ? { label: tr("common:metrics.pace"),  value: fmtSwimPace(power) } : null,
    sport !== "run" && sport !== "swim" && power ? { label: tr("common:metrics.power"), value: `${power} W`       } : null,
    heartRate                 ? { label: tr("common:metrics.hr"),      value: `${heartRate} bpm`  } : null,
    lactate                   ? { label: tr("common:metrics.lactate"), value: `${lactate} mmol/L`, isLactate: true } : null,
  ].filter(Boolean);

  // Arrow offset: use actual measured tooltip width so the arrow points exactly at the bar center
  const tipW = tooltipRef.current?.offsetWidth || 160;
  const arrowLeft = Math.max(10, Math.min(pos.barCenterX - (pos.left - tipW / 2), tipW - 10));

  const tooltip = (
    <div
      ref={tooltipRef}
      className="pointer-events-none fixed z-[99999]"
      style={{
        top:  `${pos.top}px`,
        left: `${pos.left}px`,
        transform: "translate(-50%, -100%)", // always above
      }}
    >
      <div className="relative bg-white rounded-xl shadow-2xl border border-gray-100 overflow-visible"
           style={{ minWidth: 150, maxWidth: 190 }}>

        {/* Arrow pointing down toward the bar top */}
        <div style={{
          position: "absolute", bottom: -7, left: `${arrowLeft}px`,
          width: 0, height: 0,
          borderLeft: "7px solid transparent",
          borderRight: "7px solid transparent",
          borderTop: "7px solid white",
          filter: "drop-shadow(0 2px 2px rgba(0,0,0,0.08))",
          transform: "translateX(-50%)",
        }} />

        {/* Header — interval number + (when set) the work/warmup/cooldown/recovery tag */}
        <div className="px-3 pt-2.5 pb-1.5 border-b border-gray-100 flex items-center justify-between gap-2">
          <span className="text-[13px] font-bold text-gray-700 tracking-wide">
            {tr("stats.intervalNumber", { n: index + 1 })}
          </span>
          {intervalType && (() => {
            const META = {
              warmup:   { label: tr('common:metrics.warmup'),  bg: '#fef3c7', fg: '#92400e' },
              work:     { label: tr('stats.work'),     bg: '#ede9fe', fg: '#6d28d9' },
              recovery: { label: tr('common:metrics.recovery'), bg: '#f3f4f6', fg: '#4b5563' },
              cooldown: { label: tr('common:metrics.cooldown'),bg: '#e0f2fe', fg: '#0369a1' },
            };
            const m = META[String(intervalType).toLowerCase()];
            if (!m) return null;
            return (
              <span
                className="text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded"
                style={{ backgroundColor: m.bg, color: m.fg }}
              >
                {m.label}
              </span>
            );
          })()}
        </div>

        {/* Rows */}
        <div className="px-3 py-2 space-y-1">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center justify-between gap-3">
              <span className="text-xs text-gray-400 whitespace-nowrap">{row.label}</span>
              <span className={`text-[13px] font-semibold whitespace-nowrap ${
                row.isLactate ? "text-orange-500" : "text-gray-800"
              }`}>
                {row.value}
              </span>
            </div>
          ))}
          {rows.length === 0 && (
            <span className="text-xs text-gray-400">{tr("common:status.noData")}</span>
          )}
        </div>
      </div>
    </div>
  );

  // Render via portal so position: fixed is always relative to the viewport,
  // regardless of any CSS transform on ancestor elements.
  return ReactDOM.createPortal(tooltip, document.body);
}

/* ── VerticalBar ───────────────────────────────────────────────────────────── */
// Violet shades from darkest (rank 0 = highest value) to lightest
const BAR_COLORS = ["#4c1d95","#5b21b6","#6d28d9","#7c3aed","#8b5cf6","#a78bfa","#c4b5fd"];
// Red shades for bars with lactate data — red-700 through red-400, with the
// midpoints between them, darkest first like the violet ramp.
//
// Amber before this, and its darkest step (#92400e) is a brown: against the
// violets it read as a muted variant rather than a mark, so the one interval
// in the session that had been pricked was the hardest bar in the row to pick
// out.
//
// Deliberately a narrow band rather than the full red-900→red-300 spread the
// violet uses. Bars are drawn at 0.75 opacity on white, which takes the dark
// end back to brick — the very brown this replaces — and washes the light end
// to a pink that disappears. A measured interval has to read as measured
// whether it was the session's hardest rep or its easiest, and rank is already
// carried by the bar's height.
const BAR_LACTATE_COLORS = ["#b91c1c","#cb2020","#dc2626","#e63535","#ef4444","#f45a5a","#f87171"];

function VerticalBar({ heightPercent, colorIdx, intervalType, power, pace, distance, heartRate, lactate, duration, durationType, durationSeconds, index, isHovered, onHover, sport, user = null, widthPercent = null }) {
  const barRef = useRef(null);

  /* intervalType-based color overrides (warmup / recovery / cooldown) */
  let bg;
  if (intervalType && INTERVAL_TYPE_BAR[intervalType]) {
    bg = isHovered ? INTERVAL_TYPE_BAR[intervalType].hovered : INTERVAL_TYPE_BAR[intervalType].normal;
  } else {
    const palette = lactate ? BAR_LACTATE_COLORS : BAR_COLORS;
    bg = palette[Math.min(Math.max(colorIdx, 0), palette.length - 1)];
  }

  const hoverOpacity = (intervalType && INTERVAL_TYPE_BAR[intervalType]) ? 1 : (isHovered ? 1 : 0.75);

  const style = widthPercent != null
    ? { flexGrow: Math.max(widthPercent, 0.05), flexShrink: 1, flexBasis: 0, minWidth: "2px" }
    : { flex: "1 1 0", minWidth: "2px" };

  return (
    <>
      <div
        ref={barRef}
        className="relative h-full shrink-0 cursor-pointer"
        style={style}
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
        onTouchStart={(e) => { e.preventDefault(); onHover(true); }}
        onTouchEnd={() => setTimeout(() => onHover(false), 1800)}
      >
        <div
          data-bar-fill
          className="absolute bottom-0 w-full rounded-t-sm"
          style={{
            height: heightPercent > 0 ? `${Math.max(heightPercent, 0.8)}%` : "0%",
            backgroundColor: bg,
            opacity: hoverOpacity,
            transition: "opacity 0.15s",
          }}
        />
      </div>
      <BarTooltip
        barRef={barRef}
        visible={isHovered}
        index={index}
        intervalType={intervalType}
        power={power}
        heartRate={heartRate}
        lactate={lactate}
        duration={duration}
        durationType={durationType}
        durationSeconds={durationSeconds}
        distance={distance}
        sport={sport}
        user={user}
      />
    </>
  );
}

/* ── Y-axis scale ──────────────────────────────────────────────────────────── */
function Scale({ values, formatValue }) {
  return (
    <div className="relative shrink-0 w-9 sm:w-11 text-right h-full min-h-[128px] self-stretch">
      {values.map((v, i) => (
        <div
          key={i}
          className="absolute right-0 left-0 flex items-center justify-end pr-1"
          style={axisTickStyle(i, values.length)}
        >
          <span className="text-[11px] text-gray-400 bg-white pl-0.5 leading-none whitespace-nowrap">
            {formatValue ? formatValue(v) : v}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── Training comparison row ───────────────────────────────────────────────── */
function TrainingComparison({ training, trainingResults, previousTraining, previousResults, sport, onTrainingClick, user }) {
  const unitSystem = resolveDistanceUnitSystem(user, "metric");
  const results    = trainingResults ?? trainingResultsOf(training);
  const prevRes    = previousResults ?? trainingResultsOf(previousTraining);

  const normSport = normalizeSport(sport);
  const isRun  = normSport === "run";
  const isSwim = normSport === "swim";
  const workResults  = filterWorkResults(results, sport);
  const workPrevRes  = filterWorkResults(prevRes, sport);

  const avg = (arr, fn) => {
    const vals = arr.map(fn).filter(x => x != null && x > 0);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b) / vals.length) : 0;
  };

  const lapPower = (r) => getWorkLapMetricValue(r);
  const curPow  = avg(workResults, lapPower);
  const prevPow = avg(workPrevRes, lapPower);
  const curPace  = avg(workResults, r => parsePaceSecs(r.power));
  const prevPace = avg(workPrevRes, r => parsePaceSecs(r.power));

  const fmtPace = (s) => {
    if (!s) return "—";
    const displaySec = paceSecondsToDisplaySeconds(s, { sport, unitSystem, testRunPerMileStorage: false });
    return `${formatPaceMMSS(displaySec)}${paceUnitShort(unitSystem, sport)}`;
  };
  const fmtSwimPace = (s) => {
    if (!s) return "—";
    const displaySec = paceSecondsToDisplaySeconds(s, { sport: 'swim', unitSystem, testRunPerMileStorage: false });
    return `${formatPaceMMSS(displaySec)}${paceUnitShort(unitSystem, 'swim')}`;
  };

  const stravaSpdMs = Number(training.average_speed || training.avgSpeed || 0);
  const swimPaceFromStrava = isSwim && stravaSpdMs > 0 ? Math.round(100 / stravaSpdMs) : 0;
  const metricStr = isRun
    ? fmtPace(curPace || 0)
    : isSwim
      ? fmtSwimPace(curPace || swimPaceFromStrava)
      : `${curPow} W`;

  const isPaceMetric = isRun || isSwim;
  const rawDiff  = isPaceMetric ? (prevPace ? curPace - prevPace : null) : (prevPow ? curPow - prevPow : null);
  const improved = rawDiff == null ? null : isPaceMetric ? rawDiff < 0 : rawDiff > 0;
  const icon     = rawDiff == null || rawDiff === 0 ? null : improved ? "↑" : "↓";
  const iconCls  = improved == null ? "" : improved ? "text-green-500" : "text-red-400";

  return (
    <button
      type="button"
      onClick={() => onTrainingClick?.(training)}
      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left hover:bg-gray-50 transition-colors"
    >
      <span className="shrink-0 text-[13px] text-gray-400 w-14 tabular-nums">
        {new Date(training.date).toLocaleDateString(getLocale("en-US"), { day: "numeric", month: "numeric", year: "2-digit" })}
      </span>
      <span className="flex-1 min-w-0 text-[13px] text-gray-600 truncate">{training.title}</span>
      <span className="shrink-0 text-[13px] font-semibold text-gray-800 flex items-center gap-0.5">
        {metricStr}
        {icon && <span className={`text-xs ${iconCls}`}>{icon}</span>}
      </span>
    </button>
  );
}

/* ── Category + multi-select session picker ───────────────────────────────── */
function TrainingHistoryPicker({
  categories = [],
  categoryCounts = {},
  trainings = [],
  selectedCategoryId,
  onCategoryChange,
  selectedKeys = [],
  onSelectionChange,
}) {
  const { t: tr } = useTranslation("dashboardCharts");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [dropPos, setDropPos] = useState({ top: 0, left: 0, width: 320 });
  const btnRef = useRef(null);
  const panelRef = useRef(null);

  const DROPDOWN_W = 320;
  const MARGIN = 8;

  useEffect(() => {
    if (!open) return;
    const onMouse = (e) => {
      if (
        btnRef.current && !btnRef.current.contains(e.target) &&
        panelRef.current && !panelRef.current.contains(e.target)
      ) setOpen(false);
    };
    const onScroll = (e) => {
      if (panelRef.current?.contains(e.target)) return;
      if (panelRef.current?.contains(document.activeElement)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onMouse);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const dropW = Math.max(r.width, DROPDOWN_W);
    const wouldOverflowRight = r.left + dropW > window.innerWidth - MARGIN;
    let left = wouldOverflowRight
      ? r.right + window.scrollX - dropW
      : r.left + window.scrollX;
    setDropPos({
      top: r.bottom + window.scrollY + 4,
      left: Math.max(MARGIN + window.scrollX, left),
      width: dropW,
    });
  }, [open]);

  const categoryOptions = useMemo(() => {
    const opts = [{ id: PICKER_ALL, label: tr("stats.allSessions"), color: "#6b7280", count: categoryCounts[PICKER_ALL] }];
    categories.forEach((c) => {
      opts.push({ id: c.id, label: c.label, color: c.color, count: categoryCounts[c.id] || 0 });
    });
    if (categoryCounts[PICKER_LACTATE] > 0) {
      opts.push({ id: PICKER_LACTATE, label: tr("stats.lactateTested"), color: "#f97316", count: categoryCounts[PICKER_LACTATE] });
    }
    if (categoryCounts[PICKER_UNCATEGORIZED] > 0) {
      opts.push({ id: PICKER_UNCATEGORIZED, label: tr("stats.uncategorized"), color: "#9ca3af", count: categoryCounts[PICKER_UNCATEGORIZED] });
    }
    return opts;
  }, [categories, categoryCounts, tr]);

  const activeCategory = categoryOptions.find(c => c.id === selectedCategoryId) || categoryOptions[0];

  const pickerTrainings = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return trainings;
    return trainings.filter(t =>
      String(t.title || "").toLowerCase().includes(q) ||
      formatTrainingPickerDate(t).toLowerCase().includes(q)
    );
  }, [trainings, query]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const someSelected = selectedKeys.length > 0;

  const toggleKey = (key) => {
    const titleKeys = keysWithSameTitle(trainings, key);
    const titleKeySet = new Set(titleKeys);
    const anySelected = titleKeys.some(k => selectedSet.has(k));
    if (anySelected) {
      onSelectionChange(selectedKeys.filter(k => !titleKeySet.has(k)));
    } else {
      const merged = new Set(selectedKeys);
      titleKeys.forEach(k => merged.add(k));
      onSelectionChange([...merged]);
    }
  };

  const selectAllVisible = () => {
    const merged = new Set(selectedKeys);
    pickerTrainings.forEach(t => merged.add(trainingKey(t)));
    onSelectionChange([...merged]);
  };

  const buttonLabel = someSelected
    ? `${activeCategory?.label || tr("stats.sessions")} · ${selectedKeys.length}`
    : (activeCategory?.label || tr("stats.selectSessions"));

  const dropdown = open ? ReactDOM.createPortal(
    <div
      ref={panelRef}
      className="bg-white rounded-xl shadow-2xl border border-gray-200 overflow-hidden"
      style={{ position: "absolute", top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 99999 }}
    >
      <div className="p-2.5 border-b border-gray-100 bg-gray-50/80">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">{tr("filters.category")}</p>
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
          {categoryOptions.map((c) => {
            const active = c.id === selectedCategoryId;
            return (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onCategoryChange(c.id)}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  active
                    ? "bg-white border-gray-300 text-gray-900 shadow-sm"
                    : "bg-white/60 border-transparent text-gray-600 hover:bg-white hover:border-gray-200"
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                <span className="truncate max-w-[120px]">{c.label}</span>
                {c.count != null && (
                  <span className="text-[10px] text-gray-400 tabular-nums">{c.count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-2 border-b border-gray-100 flex items-center gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("stats.searchSessions")}
          className="flex-1 text-xs px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-200 outline-none focus:ring-2 focus:ring-violet-400/30 placeholder-gray-400"
        />
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={selectAllVisible}
          className="text-[11px] font-medium text-violet-600 hover:text-violet-800 whitespace-nowrap">{tr("filters.all")}</button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onSelectionChange([])}
          className="text-[11px] font-medium text-gray-400 hover:text-gray-600 whitespace-nowrap">{tr("common:actions.clear")}</button>
      </div>

      <div className="px-2.5 py-1.5 text-[10px] text-gray-400 border-b border-gray-50 flex justify-between">
        <span>{tr("stats.inCategory", { n: pickerTrainings.length })}</span>
        <span className="tabular-nums">{tr("stats.selected", { n: selectedKeys.length })}</span>
      </div>

      <div className="overflow-y-auto max-h-56 py-1">
        {pickerTrainings.length === 0 ? (
          <div className="px-3 py-6 text-xs text-gray-400 text-center">{tr("stats.noSessionsInCategory")}</div>
        ) : pickerTrainings.map((t) => {
          const key = trainingKey(t);
          const checked = selectedSet.has(key);
          return (
            <label
              key={key}
              className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                checked ? "bg-violet-50/80" : "hover:bg-gray-50"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleKey(key)}
                className="mt-0.5 w-3.5 h-3.5 rounded border-gray-300 text-violet-600 focus:ring-violet-400"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-gray-800 truncate">{t.title || tr("table.untitled")}</span>
                <span className="block text-[10px] text-gray-400 mt-0.5 tabular-nums">
                  {formatTrainingPickerDate(t)}
                  {t.sport ? ` · ${t.sport}` : ""}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      {trainings.length > 0 && (
        <div className="p-2 border-t border-gray-100 bg-gray-50/50 flex justify-end">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!someSelected) selectAllVisible();
              setOpen(false);
            }}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors"
          >
            {someSelected ? tr("common:actions.done") : tr("stats.selectAllClose")}
          </button>
        </div>
      )}
    </div>,
    document.body
  ) : null;

  return (
    <div className="relative inline-block">
      <button
        ref={btnRef}
        type="button"
        onClick={() => { setOpen(o => !o); setQuery(""); }}
        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-xs font-medium text-gray-700 max-w-[220px] transition-colors"
      >
        {activeCategory?.color && (
          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: activeCategory.color }} />
        )}
        <span className="truncate">{buttonLabel}</span>
        {someSelected && (
          <span className="shrink-0 text-[10px] font-semibold text-violet-600 bg-violet-100 px-1.5 py-0.5 rounded-full tabular-nums">
            {selectedKeys.length}
          </span>
        )}
        <svg className="w-3 h-3 shrink-0 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {dropdown}
    </div>
  );
}

/* ── Main component ────────────────────────────────────────────────────────── */
export function TrainingStats({
  trainings, selectedSport, onSportChange,
  selectedTitle, setSelectedTitle,
  selectedTrainingId, setSelectedTrainingId,
  isFullWidth = false, user = null,
  // Coach viewing another athlete: pass the athlete's id so the Strava
  // detail endpoint resolves their token, not the coach's.
  integrationAthleteId = null,
  /** Full trainings list (incl. Strava/FIT) — used to inherit calendar category tags. */
  categoryCatalog = null,
  /**
   * A session another panel wants shown — the Field Lactate list sits beside
   * this chart, and picking a ride there should point the chart at it rather
   * than leave the athlete to find the same session again in the picker.
   */
  focusSession = null,
}) {
  const navigate   = useNavigate();
  const { t: tr } = useTranslation("dashboardCharts");
  const unitSystem = resolveDistanceUnitSystem(user, "metric");
  const { categories } = useCategories();

  const trainingsList = useMemo(
    () => enrichTrainingsWithCategory(
      Array.isArray(trainings) ? trainings : [],
      categoryCatalog || trainings
    ),
    [trainings, categoryCatalog]
  );

  const availableSports = [...new Set(trainingsList.map(t => t.sport))].filter(Boolean);

  const [internalSelectedSport, setInternalSelectedSport] = useState(() => {
    if (selectedSport != null) return selectedSport;
    return localStorage.getItem("trainingStats_selectedSport") || "all";
  });
  const currentSelectedSport = selectedSport != null ? selectedSport : internalSelectedSport;

  const handleSportChange = (sport) => {
    if (selectedSport == null) {
      localStorage.setItem("trainingStats_selectedSport", sport);
      setInternalSelectedSport(sport);
    }
    onSportChange?.(sport);
  };

  const [, setInternalSelectedTitle] = useState(null);
  const setCurrentSelectedTitle = setSelectedTitle || setInternalSelectedTitle;

  const [pickerCategoryId, setPickerCategoryId] = useState(() => {
    try { return localStorage.getItem("trainingStats_category") || PICKER_ALL; } catch { return PICKER_ALL; }
  });
  const [selectedTrainingKeys, setSelectedTrainingKeys] = useState(null);
  const categorySelectionRef = useRef({ categoryId: null, sport: null });

  useEffect(() => {
    try { localStorage.setItem("trainingStats_category", pickerCategoryId); } catch {}
  }, [pickerCategoryId]);

  const [hoveredBar,          setHoveredBar]          = useState(null);
  const [visibleTrainingIndex, setVisibleTrainingIndex] = useState(0);
  const [isSettingsOpen,      setIsSettingsOpen]      = useState(false);
  const [displayCount,        setDisplayCount]        = useState(() => window.innerWidth < 768 ? 3 : 6);
  const [hideWarmCool,        setHideWarmCool]        = useState(() => {
    try { return localStorage.getItem('trainingStats_hideWarmCool') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('trainingStats_hideWarmCool', hideWarmCool ? '1' : '0'); } catch {}
  }, [hideWarmCool]);
  const [progressIndex,       setProgressIndex]       = useState(0);

  const settingsRef  = useRef(null);
  const containerRef = useRef(null);
  const chartBarsRef = useRef(null);

  /* close settings on outside click */
  useEffect(() => {
    const h = (e) => { if (settingsRef.current && !settingsRef.current.contains(e.target)) setIsSettingsOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const LACTATE_OPTION = '__lactate__';
  const hasLactateValue = useCallback((t) => {
    if (!t) return false;
    if (t.lactate != null && Number(t.lactate) > 0) return true;
    if (Array.isArray(t.results)) {
      if (t.results.some(r => r && (r.lactate != null || r.mmol != null))) return true;
    }
    if (Array.isArray(t.laps)) {
      if (t.laps.some(l => l && (l.lactate != null || l.lactateValue != null))) return true;
    }
    return false;
  }, []);

  // Lazy-fetch Strava laps for filtered trainings that have no results.
  // Declared up here because the picker pool below reads it: whether a session
  // is worth offering depends on whether its laps have arrived yet.
  const [stravaLapsCache, setStravaLapsCache] = useState({}); // { stravaId: [...results] }
  // Separate map, not one shared by raw id: both services number their
  // activities, and nothing says a Strava id and a Garmin id cannot collide.
  const [garminLapsCache, setGarminLapsCache] = useState({}); // { garminId: [...results] }

  /**
   * The picker used to list every training in the category, including ones the
   * chart has nothing to plot — pick one and both the history chart and the
   * Training Graph go blank ("No interval data for this training"). Offering a
   * session that renders as an empty panel is worse than not offering it.
   *
   * Both lap caches are dependencies, so a session kept while its laps are in
   * flight drops out by itself once the fetch lands empty — from either
   * service. Garmin was missing here entirely: it had no detail fetch behind
   * it, so every Garmin ride failed this check, never entered the pool, and
   * could not be picked from the panel beside it.
   */
  const hasChartIntervals = useCallback((t) => {
    const sport = resolveTrainingSport(t) || normalizeSport(currentSelectedSport) || 'bike';
    return canChartTraining(t, stravaLapsCache, sport, garminLapsCache);
  }, [stravaLapsCache, garminLapsCache, currentSelectedSport]);

  const sportFilteredTrainings = useMemo(() => {
    return trainingsList.filter(t =>
      (currentSelectedSport === "all" || normalizeSport(t.sport) === normalizeSport(currentSelectedSport))
      && hasChartIntervals(t)
    );
  }, [trainingsList, currentSelectedSport, hasChartIntervals]);

  const categoryCounts = useMemo(() => {
    const counts = { [PICKER_ALL]: sportFilteredTrainings.length };
    sportFilteredTrainings.forEach(t => {
      const cat = normalizeCategoryKey(t.category);
      if (cat) counts[cat] = (counts[cat] || 0) + 1;
      else counts[PICKER_UNCATEGORIZED] = (counts[PICKER_UNCATEGORIZED] || 0) + 1;
    });
    const lactateN = sportFilteredTrainings.filter(hasLactateValue).length;
    if (lactateN > 0) counts[PICKER_LACTATE] = lactateN;
    return counts;
  }, [sportFilteredTrainings, hasLactateValue]);

  // Built from sportFilteredTrainings, not trainingsList, so the pool and the
  // per-category counts above are filtered identically — otherwise the chip
  // reads "40" over a list of 12.
  const categoryPool = useMemo(() => {
    let list;
    if (pickerCategoryId === PICKER_LACTATE) {
      list = sportFilteredTrainings.filter(hasLactateValue);
    } else if (pickerCategoryId === PICKER_UNCATEGORIZED) {
      list = sportFilteredTrainings.filter(t => !normalizeCategoryKey(t.category));
    } else if (pickerCategoryId === PICKER_ALL) {
      list = sportFilteredTrainings;
    } else {
      list = sportFilteredTrainings.filter(t => normalizeCategoryKey(t.category) === pickerCategoryId);
    }
    return [...list].sort((a, b) => new Date(b.date || b.startDate || 0) - new Date(a.date || a.startDate || 0));
  }, [sportFilteredTrainings, pickerCategoryId, hasLactateValue]);

  /* Default: only the newest session in the pool. */
  useEffect(() => {
    if (categoryPool.length === 0) return;
    const prev = categorySelectionRef.current;
    const filterChanged = prev.categoryId !== pickerCategoryId || prev.sport !== currentSelectedSport;
    // A selected session can leave the pool underneath us: a Strava-linked one
    // is offered while its laps are still in flight, then the fetch comes back
    // empty and hasChartIntervals drops it. Without this the chart would sit on
    // a selection that no longer exists and render nothing.
    const poolKeys = new Set(categoryPool.map(trainingKey));
    const selectionStranded = Array.isArray(selectedTrainingKeys)
      && selectedTrainingKeys.length > 0
      && !selectedTrainingKeys.some(k => poolKeys.has(k));
    if (!filterChanged && !selectionStranded && selectedTrainingKeys !== null) return;

    categorySelectionRef.current = { categoryId: pickerCategoryId, sport: currentSelectedSport };
    const newest = categoryPool[0];
    const keys = newest ? [trainingKey(newest)] : [];
    setSelectedTrainingKeys(keys);
    setVisibleTrainingIndex(0);
    setProgressIndex(0);
    if (newest) {
      if (newest.title) setCurrentSelectedTitle(newest.title);
      if (setSelectedTrainingId) setSelectedTrainingId(newest._id || newest.id || newest.stravaId || null);
    }
  }, [pickerCategoryId, currentSelectedSport, categoryPool, selectedTrainingKeys, setSelectedTrainingId, setCurrentSelectedTitle]);

  /**
   * Show the session a neighbouring panel asked for.
   *
   * Held in state rather than acted on directly, because the wanted session may
   * not be in the current pool at all — a category or lactate filter can hide
   * it. In that case the filter is widened and the request survives to the next
   * pass, when the pool has been rebuilt and the session is in it.
   *
   * State and not a ref: a ref does not re-run this effect, so the click set it
   * and nothing read it until something else happened to change the pool. It
   * looked exactly like a button that does nothing.
   *
   * `categorySelectionRef` is stamped on the way through so the default-
   * selection effect above does not read the widened filter as a change and
   * immediately reset the chart to the newest session instead.
   */
  const [pendingFocus, setPendingFocus] = useState(null);
  useEffect(() => { if (focusSession) setPendingFocus(focusSession); }, [focusSession]);

  useEffect(() => {
    const want = pendingFocus;
    if (!want) return;

    const inPool = categoryPool.find(t => sameSession(t, want));
    if (inPool) {
      setPendingFocus(null);
      categorySelectionRef.current = { categoryId: pickerCategoryId, sport: currentSelectedSport };
      setSelectedTrainingKeys([trainingKey(inPool)]);
      setVisibleTrainingIndex(0);
      setProgressIndex(0);
      if (inPool.title) setCurrentSelectedTitle(inPool.title);
      if (setSelectedTrainingId) setSelectedTrainingId(inPool._id || inPool.id || inPool.stravaId || null);
      return;
    }

    // Somewhere in this sport but behind a category filter — widen and retry.
    // Nowhere at all is the end of it: dropping the request stops this effect
    // from re-running against every pool for the rest of the session.
    const anywhere = sportFilteredTrainings.find(t => sameSession(t, want));
    if (anywhere && pickerCategoryId !== PICKER_ALL) setPickerCategoryId(PICKER_ALL);
    else setPendingFocus(null);
  }, [pendingFocus, categoryPool, sportFilteredTrainings, pickerCategoryId, currentSelectedSport, setSelectedTrainingId, setCurrentSelectedTitle]);

  const filteredTrainings = useMemo(() => {
    const keys = selectedTrainingKeys === null
      ? (categoryPool[0] ? [trainingKey(categoryPool[0])] : [])
      : selectedTrainingKeys;
    if (!keys.length) return [];
    const selected = new Set(keys);
    return categoryPool.filter(t => selected.has(trainingKey(t)));
  }, [categoryPool, selectedTrainingKeys]);

  const effectiveSelectedKeys = selectedTrainingKeys === null
    ? (categoryPool[0] ? [trainingKey(categoryPool[0])] : [])
    : selectedTrainingKeys;

  const handleCategoryChange = (catId) => {
    setPickerCategoryId(catId);
    if (catId === PICKER_LACTATE) {
      setCurrentSelectedTitle(LACTATE_OPTION);
    } else if (catId !== PICKER_ALL) {
      setCurrentSelectedTitle(`${CATEGORY_OPTION_PREFIX}${catId}`);
    }
  };

  const handleSelectionChange = (keys) => {
    setSelectedTrainingKeys(keys);
    setVisibleTrainingIndex(0);
    setProgressIndex(0);
    if (keys.length >= 1) {
      const t = categoryPool.find(x => trainingKey(x) === keys[0]);
      if (t?.title) {
        setCurrentSelectedTitle(t.title);
        if (setSelectedTrainingId) setSelectedTrainingId(t._id || t.id || t.stravaId || null);
      }
    }
  };

  const stravaLapToResult = useCallback((lap, sport) => {
    const s = String(sport || '').toLowerCase();
    const isRun  = s === 'run' || s === 'running';
    const isSwim = s === 'swim' || s === 'swimming';
    let power = null;
    const speedMps = lap.average_speed ?? 0;
    if (isRun  && speedMps > 0) power = Math.round(1000  / speedMps);
    else if (isSwim && speedMps > 0) power = Math.round(100 / speedMps);
    else power = lap.average_watts ?? lap.watts ?? null;
    return {
      power,
      heartRate: lap.average_heartrate ?? null,
      distance: lap.distance ?? null,
      durationSeconds: lap.elapsed_time ?? lap.moving_time ?? null,
      moving_time: lap.moving_time ?? null,
      intervalType: null,
    };
  }, []);

  useEffect(() => {
    const stravaNeeded = filteredTrainings.filter(t => needsStravaLapFetch(t, stravaLapsCache));
    if (!stravaNeeded.length) return;
    let cancelled = false;
    stravaNeeded.forEach(t => {
      const rawId = resolveStravaNumericId(t);
      if (!rawId) return;
      getStravaActivityDetail(rawId, integrationAthleteId).then(raw => {
        if (cancelled) return;
        const laps = raw?.laps ?? [];
        const results = laps.map(lap => stravaLapToResult(lap, t.sport));
        setStravaLapsCache(prev => ({ ...prev, [rawId]: results }));
      }).catch(() => {
        if (!cancelled) setStravaLapsCache(prev => ({ ...prev, [rawId]: [] }));
      });
    });
    return () => { cancelled = true; };
  }, [filteredTrainings, stravaLapsCache, stravaLapToResult, integrationAthleteId]);

  // The same for Garmin. Its laps carry the same field names Strava's do, so
  // the mapper above reads both without knowing which it was handed.
  useEffect(() => {
    const garminNeeded = filteredTrainings.filter(t => needsGarminLapFetch(t, garminLapsCache));
    if (!garminNeeded.length) return;
    let cancelled = false;
    garminNeeded.forEach(t => {
      const rawId = resolveGarminNumericId(t);
      if (!rawId) return;
      getGarminActivityDetail(rawId, integrationAthleteId).then(raw => {
        if (cancelled) return;
        const laps = raw?.laps ?? [];
        const results = laps.map(lap => stravaLapToResult(lap, t.sport));
        setGarminLapsCache(prev => ({ ...prev, [rawId]: results }));
      }).catch(() => {
        // Cache the miss too, so a ride Garmin cannot detail is asked about once.
        if (!cancelled) setGarminLapsCache(prev => ({ ...prev, [rawId]: [] }));
      });
    });
    return () => { cancelled = true; };
  }, [filteredTrainings, garminLapsCache, stravaLapToResult, integrationAthleteId]);

  // Enrich a training's results with fetched Strava laps when needed.
  // When "Hide warm-up & cool-down" is on, drop explicit warmup/recovery/
  // cooldown intervals AND apply a first/last-lap heuristic for raw Strava
  // laps (which have no intervalType field), so the bar chart focuses on
  // the work portion of the session.
  const filterWarmCool = useCallback((arr) => {
    if (!hideWarmCool || !Array.isArray(arr) || arr.length === 0) return arr;
    const total = arr.length;
    const filtered = arr.filter((r, i) => {
      const t = String(r?.intervalType || '').toLowerCase();
      if (t === 'warmup' || t === 'cooldown' || t === 'recovery') return false;
      if (r?.isRecovery === true) return false;
      // Heuristic for laps lacking intervalType: drop first + last of 3+-lap sessions.
      const anyTyped = arr.some(x => x && x.intervalType);
      if (!anyTyped && total >= 3 && (i === 0 || i === total - 1)) return false;
      return true;
    });
    // Don't return an empty array — keep originals so the chart doesn't blank.
    return filtered.length > 0 ? filtered : arr;
  }, [hideWarmCool]);

  // classifyWorkLaps tags each lap work/recovery without dropping any. This
  // chart already drew the whole session, so nothing disappears — what changes
  // is that raw Strava/Garmin laps, which carry no intervalType of their own,
  // now get one. That lights up the grey recovery bars and the tooltip's
  // Work/Recovery chip that were already built for hand-tagged sessions, and it
  // gives filterWarmCool below real tags to read instead of falling back to its
  // "drop the first and last lap" guess.
  const getAllIntervals = useCallback((t) => {
    const sport = resolveTrainingSport(t) || normalizeSport(currentSelectedSport) || 'bike';
    return classifyWorkLaps(getChartIntervals(t, stravaLapsCache, sport, garminLapsCache), sport);
  }, [stravaLapsCache, garminLapsCache, currentSelectedSport]);

  const getResults = useCallback((t) => {
    return filterWarmCool(getAllIntervals(t));
  }, [getAllIntervals, filterWarmCool]);

  const getWorkResults = useCallback((t) => {
    const sport = resolveTrainingSport(t) || normalizeSport(currentSelectedSport) || 'bike';
    return filterWorkResults(getResults(t), sport);
  }, [getResults, currentSelectedSport]);

  useEffect(() => { setProgressIndex(0); }, [filteredTrainings.length, pickerCategoryId, effectiveSelectedKeys.length]);

  const visibleTrainings = useMemo(
    () => filteredTrainings.slice(visibleTrainingIndex, visibleTrainingIndex + displayCount),
    [filteredTrainings, visibleTrainingIndex, displayCount]
  );

  /* navigation */
  const canLeft  = visibleTrainingIndex > 0;
  const canRight = visibleTrainingIndex + displayCount < filteredTrainings.length;
  const canProgL = progressIndex > 0;
  const canProgR = progressIndex + 2 < filteredTrainings.length;

  /* scale values — decide pace vs power from the *filtered* trainings.
     The sport dropdown may say "bike" while the title filter pulls a run
     (e.g. selectedSport='bike' but selectedTitle='Ranní běh'), so trust the
     actual sport of the trainings being charted. */
  const sportCounts = filteredTrainings.reduce((acc, t) => {
    const s = resolveTrainingSport(t);
    if (s) acc[s] = (acc[s] || 0) + 1;
    return acc;
  }, {});
  const normSelectedSport = normalizeSport(currentSelectedSport);
  // Use the dominant sport of the filtered set; fall back to the dropdown.
  const dominantSport = Object.entries(sportCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || normSelectedSport;
  const isRun  = dominantSport === "run";
  const isSwim = dominantSport === "swim";
  const isPaceSport = isRun || isSwim;

  const formatPaceVal = (s) => {
    const displaySec = paceSecondsToDisplaySeconds(s, {
      sport: isSwim ? 'swim' : 'run',
      unitSystem,
      testRunPerMileStorage: false,
    });
    return formatPaceMMSS(displaySec) || '—';
  };

  const { powerValues, paceValues, minPower, maxPower, minPace, maxPace } = useMemo(() => {
    if (!filteredTrainings.length) return { powerValues:[], paceValues:[], minPower:0, maxPower:100, minPace:0, maxPace:600 };

    if (isPaceSport) {
      const paceSport = isSwim ? "swim" : "run";
      const allRows = filteredTrainings.flatMap((t) => {
        const sport = resolveTrainingSport(t) || paceSport;
        return getResults(t).map((r) => ({ r, sport }));
      });
      if (!allRows.length) {
        return {
          powerValues: [],
          paceValues: [180, 210, 240, 270, 300, 330],
          minPower: 0, maxPower: 100, minPace: 180, maxPace: 330,
        };
      }
      const { minPace, maxPace, paceValues } = computePaceAxisFromResults(allRows, paceSport);
      return {
        powerValues: [],
        paceValues,
        minPower: 0, maxPower: 100, minPace, maxPace,
      };
    } else {
      const allPowers = filteredTrainings.flatMap(t =>
        getResults(t).map(r => { const p = Number(r.power); return !isNaN(p) && p > 0 ? p : null; })
      ).filter(Boolean);
      const rawMin = allPowers.length ? Math.min(...allPowers) : 0;
      const rawMax = allPowers.length ? Math.max(...allPowers) : 100;
      const minP = Math.max(0, Math.floor((rawMin - 50) / 10) * 10);
      const maxP = Math.ceil((rawMax + 15) / 10) * 10;
      return {
        powerValues: Array.from({ length: 6 }, (_, i) => Math.round(minP + (i * (maxP - minP)) / 5)).reverse(),
        paceValues: [],
        minPower: minP, maxPower: maxP, minPace: 0, maxPace: 600,
      };
    }
  }, [filteredTrainings, isPaceSport, isSwim, getResults]);

  /* navigate to training detail */
  const handleTrainingClick = (t) => {
    if (t.type === "fit" && t._id)               return navigate(`/training-calendar/${encodeURIComponent(`fit-${t._id}`)}`);
    if (t.type === "strava" && (t.stravaId||t.id)) return navigate(`/training-calendar/${encodeURIComponent(`strava-${t.stravaId||t.id}`)}`);
    if (t.type === "regular" && t._id)           return navigate(`/training-calendar/${encodeURIComponent(`regular-${t._id}`)}`);
    if (t.stravaId || t.id)                      return navigate(`/training-calendar/${encodeURIComponent(`strava-${t.stravaId||t.id}`)}`);
    if (t._id)                                   return navigate(`/training-calendar/${encodeURIComponent(`training-${t._id}`)}`);
  };

  /* ── render ── */
  return (
    <div className="flex flex-col h-full min-h-[280px] sm:min-h-[300px] p-4 sm:p-4 bg-white rounded-2xl shadow-sm border border-gray-100 gap-3">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base sm:text-lg font-semibold text-gray-900 leading-none">
            {tr("stats.title")}
          </h2>
          {filteredTrainings.length > 0 && (
            <span className="text-[13px] text-gray-400 font-normal">({filteredTrainings.length})</span>
          )}
          {/* chart navigation */}
          <div className="flex items-center gap-0.5 ml-1">
            <button onClick={() => canLeft && setVisibleTrainingIndex(i => Math.max(0, i-1))} disabled={!canLeft}
              className={`p-1 rounded-full transition-colors ${canLeft ? "hover:bg-gray-100 text-gray-600" : "text-gray-300 cursor-not-allowed"}`}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
            </button>
            <button onClick={() => canRight && setVisibleTrainingIndex(i => i+1)} disabled={!canRight}
              className={`p-1 rounded-full transition-colors ${canRight ? "hover:bg-gray-100 text-gray-600" : "text-gray-300 cursor-not-allowed"}`}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7"/></svg>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <TrainingHistoryPicker
            categories={categories}
            categoryCounts={categoryCounts}
            trainings={categoryPool}
            selectedCategoryId={pickerCategoryId}
            onCategoryChange={handleCategoryChange}
            selectedKeys={effectiveSelectedKeys}
            onSelectionChange={handleSelectionChange}
          />
          {/* settings gear */}
          <div className="relative" ref={settingsRef}>
            <button onClick={() => setIsSettingsOpen(o => !o)} className="p-1.5 hover:bg-gray-100 rounded-full transition-colors">
              <EllipsisVerticalIcon className="w-4 h-4 text-gray-500" />
            </button>
            {isSettingsOpen && (
              <div className="absolute right-0 mt-2 w-44 bg-white rounded-xl shadow-lg border border-gray-100 z-50 p-3 flex flex-col gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-gray-500 mb-1 uppercase tracking-wide">{tr("common:people.sport")}</label>
                  <select
                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-violet-400"
                    value={currentSelectedSport || "all"}
                    onChange={e => handleSportChange(e.target.value)}
                  >
                    <option value="all">{tr("filters.allSports")}</option>
                    {availableSports.map(s => (
                      <option key={s} value={s}>{sportLabel(s, tr)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-gray-500 mb-1 uppercase tracking-wide">{tr("stats.visible")}</label>
                  <select
                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-violet-400"
                    value={displayCount}
                    onChange={e => { setDisplayCount(Number(e.target.value)); setVisibleTrainingIndex(0); }}
                  >
                    {[1,3,6,9,12].map(n => <option key={n} value={n}>{tr("stats.nTrainings", { count: n })}</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hideWarmCool}
                    onChange={(e) => setHideWarmCool(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 rounded border-gray-300 text-violet-500 focus:ring-violet-400"
                  />
                  <span className="text-[13px] text-gray-700 leading-tight">
                    {tr("stats.hideWarmCool")}
                  </span>
                </label>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Chart */}
      {filteredTrainings.length === 0 ? (
        <div className="flex flex-1 min-h-[120px] items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50/50 px-4 text-center">
          <p className="text-sm text-gray-400">
            {categoryPool.length === 0
              ? tr("stats.noSessionsInCategory")
              : tr("stats.selectInPicker")}
          </p>
        </div>
      ) : (
      <div className="flex flex-1 min-h-0 flex-col gap-0 w-full min-w-0">
        <div className="flex flex-1 min-h-0 gap-1 sm:gap-2 items-stretch w-full min-w-0">
        <Scale
          values={isPaceSport ? paceValues : powerValues}
          formatValue={isPaceSport ? formatPaceVal : null}
        />

        <div ref={containerRef} className="relative flex flex-1 min-w-0 min-h-0 flex-col" style={{ overflow: "visible" }}>
          <div ref={chartBarsRef} className="relative flex-1 min-h-[128px] min-w-0">
          <div className="pointer-events-none absolute left-0 right-0 top-0 bottom-0 z-0">
            {(isPaceSport ? paceValues : powerValues).map((_, i, arr) => (
              <div
                key={i}
                className="absolute left-0 right-0 border-t border-gray-100"
                style={axisTickStyle(i, arr.length)}
              />
            ))}
          </div>

          {/* bar columns — full chart height; dates live in the row below */}
          <div
            className="relative z-10 flex h-full w-full items-stretch gap-1 sm:gap-1.5"
            style={{ overflow: "visible" }}
          >
            {visibleTrainings.map((training, tIdx) => {
              const results = getResults(training);

              const sportKey = resolveTrainingSport(training) || normalizeSport(currentSelectedSport) || "bike";
              const isRunSport  = sportKey === "run";
              const isSwimSport = sportKey === "swim";
              // Bar width: run/swim → distance, bike → duration (matches Calendar LAPS chart)
              const widthByDistance = isRunSport || isSwimSport;

              const lapWidthVal = (r) => {
                if (widthByDistance) {
                  const d = r.distance || (r.durationType === "distance" ? r.duration : null);
                  return parseDistMeters(d, sportKey);
                }
                return parseDurationSecs(r);
              };

              const widthVals = results.map(lapWidthVal);
              const totalVal = widthVals.reduce((s, v) => s + (v > 0 ? v : 0), 0);

              const gapPx = 2;
              const intervalWidths = totalVal > 0
                ? widthVals.map((v) => (v > 0 ? (v / totalVal) * 100 : 0))
                : results.map(() => 100 / Math.max(results.length, 1));
              const widthSum = intervalWidths.reduce((s, w) => s + w, 0) || 1;
              const normalizedWidths = intervalWidths.map((w) => (w / widthSum) * 100);
              // Proportional bars always fill the column — scroll only when we lack sizing data
              const scrollMinPx = totalVal <= 0 && results.length > CHART_SCROLL_LAP_THRESHOLD
                ? results.length * CHART_MIN_BAR_PX + Math.max(0, results.length - 1) * gapPx
                : null;

              const storedResults = trainingResultsOf(training);
              const intervalTypesAlign = storedResults.length > 0
                && storedResults.length === results.length
                && storedResults.some((row) => row?.intervalType);

              /* color ranking: highest power/pace = darkest */
              const powerPaceVals = results.map((r, i) => {
                const val = isPaceSport ? lapPaceSecs(r, sportKey) : Number(r.power);
                return { val: val != null && val > 0 && !isNaN(val) ? val : null, i };
              }).filter(x => x.val != null && x.val > 0);
              if (isPaceSport) powerPaceVals.sort((a,b) => a.val - b.val); // lowest pace = fastest = darkest
              else             powerPaceVals.sort((a,b) => b.val - a.val); // highest power = darkest
              const colorMap = new Map(powerPaceVals.map((x, rank) => [x.i, rank]));

              return (
                <div key={training._id || tIdx} className="flex flex-1 basis-0 min-w-0 h-full items-end overflow-visible">
                  <div
                    className={`h-full w-full min-w-0 ${scrollMinPx ? "overflow-x-auto overflow-y-visible" : "overflow-visible"}`}
                    style={{ WebkitOverflowScrolling: "touch" }}
                  >
                  <div
                    className="relative flex h-full min-w-0 items-end justify-stretch overflow-visible"
                    style={{
                      gap: `${gapPx}px`,
                      minWidth: scrollMinPx ? `${scrollMinPx}px` : "100%",
                    }}
                  >
                    {results.map((r, rIdx) => {
                      let heightPercent = 0;
                      const denom = isPaceSport ? (maxPace - minPace) : (maxPower - minPower);
                      if (denom > 0) {
                        if (isPaceSport) {
                          const pace = lapPaceSecs(r, sportKey);
                          if (pace && pace > 0) {
                            const clamped = Math.min(maxPace, Math.max(minPace, pace));
                            heightPercent = ((maxPace - clamped) / denom) * 100;
                          }
                        } else {
                          const pow = Number(r.power);
                          if (!isNaN(pow) && pow > 0) heightPercent = ((pow - minPower) / denom) * 100;
                        }
                        if (heightPercent <= 0) {
                          const hasLapData = parseDurationSecs(r) > 0
                            || parseDistMeters(r.distance || (r.durationType === "distance" ? r.duration : null)) > 0
                            || Number(r.heartRate) > 0;
                          if (hasLapData) {
                            const t = String(r.intervalType || "").toLowerCase();
                            heightPercent = (t === "recovery" || r.isRecovery) ? 4 : 6;
                          }
                        }
                      }

                      return (
                        <VerticalBar
                          key={`${training._id||tIdx}-${rIdx}`}
                          heightPercent={heightPercent}
                          colorIdx={colorMap.get(rIdx) ?? rIdx}
                          intervalType={intervalTypesAlign ? (r.intervalType || null) : null}
                          power={r.power}
                          pace={isPaceSport ? r.power : r.pace}
                          distance={r.distance || r.distanceMeters || (r.durationType === "distance" ? r.duration : null)}
                          lactate={r.lactate}
                          heartRate={r.heartRate}
                          duration={r.duration}
                          durationType={r.durationType || "time"}
                          durationSeconds={r.durationSeconds ?? r.moving_time ?? r.elapsed_time ?? null}
                          index={rIdx}
                          isHovered={hoveredBar?.tIdx === tIdx && hoveredBar?.rIdx === rIdx}
                          onHover={h => setHoveredBar(h ? { tIdx, rIdx } : null)}
                          sport={resolveTrainingSport(training) || normalizeSport(currentSelectedSport) || "bike"}
                          user={user}
                          widthPercent={normalizedWidths[rIdx]}
                        />
                      );
                    })}
                  </div>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
        </div>

        {/* Date labels — below chart so Y-axis 0 lines up with bar baseline */}
        <div className="flex gap-1 sm:gap-2 w-full min-w-0 pl-9 sm:pl-11 shrink-0">
          {visibleTrainings.map((training, tIdx) => (
            <div
              key={`date-${training._id || tIdx}`}
              className="flex-1 basis-0 min-w-0 text-center text-xs text-gray-400 tabular-nums leading-tight"
            >
              {new Date(training.date).toLocaleDateString(getLocale("en-US"), { day: "numeric", month: "numeric", year: "2-digit" })}
            </div>
          ))}
        </div>
        {visibleTrainings.length === 1 && (() => {
          const t = visibleTrainings[0];
          const all = getAllIntervals(t);
          const shown = getResults(t);
          if (all.length < 2) return null;
          return (
            <div className="flex items-center justify-between pl-9 sm:pl-11 pr-1 mt-0.5 text-[11px] text-gray-400 tabular-nums shrink-0">
              <span>
                {shown.length === all.length
                  ? tr("stats.intervalsCount", { count: all.length })
                  : tr("stats.intervalsShown", { shown: shown.length, total: all.length })}
              </span>
              {shown.length > CHART_SCROLL_LAP_THRESHOLD && !shown.some((r) => {
                const sk = resolveTrainingSport(t) || normalizeSport(currentSelectedSport) || "bike";
                return (sk === "run" || sk === "swim")
                  ? parseDistMeters(r.distance || (r.durationType === "distance" ? r.duration : null), sk) > 0
                  : parseDurationSecs(r) > 0;
              }) && (
                <span className="text-gray-300">{tr("stats.scrollChart")}</span>
              )}
            </div>
          );
        })()}
      </div>
      )}

      {/* Training Progress */}
      {filteredTrainings.length > 0 && (
        <div className="mt-auto shrink-0">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-gray-700">
              {tr("stats.progress")}
              {filteredTrainings.length > 2 && (
                <span className="ml-1.5 text-[13px] font-normal text-gray-400">
                  {tr("stats.rangeOf", { from: progressIndex + 1, to: Math.min(progressIndex + 2, filteredTrainings.length), total: filteredTrainings.length })}
                </span>
              )}
            </span>
            {filteredTrainings.length > 2 && (
              <div className="flex items-center gap-0.5">
                <button onClick={() => canProgL && setProgressIndex(i => Math.max(0,i-2))} disabled={!canProgL}
                  className={`p-1 rounded transition-colors ${canProgL ? "hover:bg-gray-100 text-gray-500" : "text-gray-300 cursor-not-allowed"}`}>
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
                </button>
                <button onClick={() => canProgR && setProgressIndex(i => Math.min(filteredTrainings.length-2,i+2))} disabled={!canProgR}
                  className={`p-1 rounded transition-colors ${canProgR ? "hover:bg-gray-100 text-gray-500" : "text-gray-300 cursor-not-allowed"}`}>
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7"/></svg>
                </button>
              </div>
            )}
          </div>
          <div className="divide-y divide-gray-50">
            {filteredTrainings.slice(progressIndex, progressIndex + 2).map((t, i) => (
              <TrainingComparison
                key={t._id || t.id || i}
                training={t}
                trainingResults={getWorkResults(t)}
                previousTraining={filteredTrainings[progressIndex + i + 1] ?? null}
                previousResults={getWorkResults(filteredTrainings[progressIndex + i + 1] ?? null)}
                sport={resolveTrainingSport(t) || normalizeSport(currentSelectedSport) || "bike"}
                onTrainingClick={handleTrainingClick}
                user={user}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default TrainingStats;
