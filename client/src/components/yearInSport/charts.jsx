import React from 'react';
import { getFixedT } from '../../i18n';
import { monthNames, weekdayNames } from '../../i18n/format';
import { fmtThreshold } from './format';
import { CORAL, CYAN, LILAC, LINE, SPORT_COLOR, VIOLET } from './palette';

/**
 * The drawings, as plain SVG without motion or hooks: the same element is on
 * the screen and in the picture that gets shared. Each is `w` wide and `h` tall
 * in its own units and is scaled by whoever places it.
 */
const t = getFixedT('yearInSport');
export const W = 340;
const Label = (props) => <text fontSize="11" fill={LILAC} {...props} />;

/** The mark's own gradient; ids are per chart because a page may hold several. */
export const BrandGradient = ({ id, vertical = false }) => (
  <linearGradient id={id} x1="0" y1={vertical ? 1 : 0} x2={vertical ? 0 : 1} y2="0">
    <stop offset="0" stopColor={CYAN} />
    <stop offset="1" stopColor={VIOLET} />
  </linearGradient>
);

function Bars({ values, names, id, h = 118 }) {
  const max = Math.max(...values, 1);
  const step = W / values.length;
  const gap = values.length > 7 ? 7 : 12;
  return (
    <>
      <defs><BrandGradient id={id} vertical /></defs>
      {values.map((v, i) => {
        const height = v ? Math.max(4, (v / max) * (h - 20)) : 2;
        return (
          <g key={i}>
            <rect x={i * step + gap / 2} y={h - 18 - height} width={step - gap} height={height} rx="3" fill={v === max ? `url(#${id})` : 'rgba(255,255,255,.2)'} />
            <Label x={i * step + step / 2} y={h - 3} textAnchor="middle">{names[i]}</Label>
          </g>
        );
      })}
    </>
  );
}

export const monthBars = (story) => ({ h: 118, node: <Bars id="lcYisMonths" values={story.months.map((m) => m.seconds)} names={monthNames('narrow')} /> });
export const weekBars = (week) => ({ h: 118, node: <Bars id="lcYisWeek" values={week.days} names={weekdayNames('short')} /> });

/** Every day of the year, one row per month; the longest streak in coral. */
export function dayGrid(story) {
  const { days, year, records: { streak } } = story;
  const busiest = Math.max(...Object.values(days), 1);
  const cell = (W - 16) / 31;
  const cells = [];
  monthNames('narrow').forEach((name, m) => {
    cells.push(<Label key={m} x="0" y={m * cell + cell - 2} fontSize="8">{name}</Label>);
    const length = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    for (let d = 0; d < length; d += 1) {
      const key = `${year}-${String(m + 1).padStart(2, '0')}-${String(d + 1).padStart(2, '0')}`;
      const minutes = days[key];
      const hot = streak?.days > 1 && key >= streak.start && key <= streak.end;
      cells.push(
        <rect
          key={key} x={16 + d * cell} y={m * cell} width={cell - 2} height={cell - 2} rx="2"
          fill={!minutes ? 'rgba(255,255,255,.07)' : hot ? CORAL : '#8490FF'}
          opacity={minutes ? 0.4 + 0.6 * Math.sqrt(minutes / busiest) : 1}
        />,
      );
    }
  });
  return { h: cell * 12, node: cells };
}

export function shareBar(sports) {
  let x = 0;
  return {
    h: 16,
    node: sports.map((s) => {
      const width = Math.max(3, s.share * W);
      const bar = <rect key={s.sport} x={x} y="0" width={Math.max(2, width - 2)} height="16" rx="3" fill={SPORT_COLOR[s.sport]} />;
      x += width;
      return bar;
    }),
  };
}

const line = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');

/** What one heart rate bought, month by month. */
export function fitnessLine(f) {
  const H = 130;
  const values = f.months.map((m) => m.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.25, hi * 0.02);
  const up = (v) => (v - (lo - pad)) / (hi - lo + 2 * pad);
  const x = (m) => 10 + ((m - 1) / 11) * (W - 20);
  const y = (v) => 8 + (f.sport === 'bike' ? 1 - up(v) : up(v)) * (H - 34);
  const pts = f.months.map((m) => [x(m.month), y(m.value)]);
  return {
    h: H,
    node: (
      <>
        <defs><BrandGradient id="lcYisFit" /></defs>
        <line x1="0" x2={W} y1={H - 19} y2={H - 19} stroke={LINE} />
        <path d={line(pts)} fill="none" stroke="url(#lcYisFit)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3.5" fill="#fff" />)}
        {monthNames('narrow').map((n, i) => <Label key={i} x={x(i + 1)} y={H - 4} textAnchor="middle">{n}</Label>)}
      </>
    ),
  };
}

/** The last test's lactate curve over the first one's. */
export function lactateCurve({ first, last, sport }) {
  const H = 180;
  if (last.points.length < 2) return null;
  const all = [...(first?.points || []), ...last.points];
  const loads = all.map((p) => p.load);
  const lo = Math.min(...loads);
  const hi = Math.max(...loads);
  const top = Math.max(...all.map((p) => p.lactate), 4) * 1.08;
  // Pace is seconds, so the faster end is the smaller number: harder is always right.
  const x = (v) => { const k = (v - lo) / (hi - lo || 1); return 6 + (sport === 'bike' ? k : 1 - k) * (W - 12); };
  const y = (v) => H - 4 - (v / top) * (H - 12);
  const path = (pts) => line([...pts].sort((a, b) => x(a.load) - x(b.load)).map((p) => [x(p.load), y(p.lactate)]));
  const lt = x(Math.min(hi, Math.max(lo, last.lt2)));
  const left = lt > W / 2;
  return {
    h: H,
    node: (
      <>
        <defs><BrandGradient id="lcYisCurve" /></defs>
        <line x1="0" x2={W} y1={H - 4} y2={H - 4} stroke={LINE} />
        <line x1={lt} x2={lt} y1="0" y2={H - 4} stroke={CORAL} strokeDasharray="3 4" />
        <text x={left ? lt - 7 : lt + 7} y="11" textAnchor={left ? 'end' : 'start'} fontSize="13" fontWeight="600" fill="#fff">LT2</text>
        {first && <path d={path(first.points)} fill="none" stroke="rgba(255,255,255,.6)" strokeWidth="2.5" strokeDasharray="1 6" strokeLinecap="round" strokeLinejoin="round" />}
        <path d={path(last.points)} fill="none" stroke="url(#lcYisCurve)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        {last.points.map((p, i) => <circle key={i} cx={x(p.load)} cy={y(p.lactate)} r="4" fill="#fff" />)}
      </>
    ),
  };
}

/** LT1 and LT2 through the year: filled where blood was drawn, hollow and dashed where training is guessing. */
export function thresholdTrend({ history, estimate, sport }) {
  const H = 190;
  const ms = (d) => Date.parse(`${d}T00:00:00Z`);
  const from = ms(history[0].date);
  const to = ms(estimate ? estimate.date : history[history.length - 1].date);
  const x = (d) => 8 + ((ms(d) - from) / (to - from || 1)) * (W - 80);
  const lines = ['lt2', 'lt1'].map((key) => ({
    key,
    color: key === 'lt2' ? CORAL : CYAN,
    measured: history.filter((h) => h[key]).map((h) => ({ date: h.date, value: h[key] })),
    guess: estimate?.[key] ? { date: estimate.date, value: estimate[key].value } : null,
  })).filter((l) => l.measured.length);
  const values = lines.flatMap((l) => [...l.measured.map((p) => p.value), ...(l.guess ? [l.guess.value] : [])]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v) => { const k = (v - lo) / (hi - lo || 1); return 16 + (sport === 'bike' ? 1 - k : k) * (H - 50); };
  return {
    h: H,
    node: (
      <>
        {lines.map(({ key, color, measured, guess }) => {
          const pts = measured.map((p) => [x(p.date), y(p.value)]);
          const end = pts[pts.length - 1];
          const g = guess && [x(guess.date), y(guess.value)];
          const tip = g || end;
          return (
            <g key={key}>
              {pts.length > 1 && <path d={line(pts)} fill="none" stroke={color} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />}
              {g && <path d={line([end, g])} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray="2 7" strokeLinecap="round" />}
              {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="5.5" fill={color} />)}
              {g && <circle cx={g[0]} cy={g[1]} r="5" fill="#1B1836" stroke={color} strokeWidth="2.5" />}
              <text x={tip[0] + 12} y={tip[1] - 2} fontSize="11" fontWeight="600" fill={color}>{key.toUpperCase()}</text>
              <text x={tip[0] + 12} y={tip[1] + 13} fontSize="13" fontWeight="600" fill="#fff">{fmtThreshold((guess || measured[measured.length - 1]).value, sport)}</text>
            </g>
          );
        })}
        <circle cx="6" cy={H - 7} r="4.5" fill="#fff" />
        <Label x="17" y={H - 3}>{t('thresholds.measured')}</Label>
        {estimate && (
          <>
            <circle cx={W / 2 - 30} cy={H - 7} r="4" fill="none" stroke="#fff" strokeWidth="2" />
            <Label x={W / 2 - 19} y={H - 3}>{t('thresholds.fromTraining')}</Label>
          </>
        )}
      </>
    ),
  };
}
