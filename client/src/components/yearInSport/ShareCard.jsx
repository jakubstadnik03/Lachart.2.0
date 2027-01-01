import React from 'react';
import { getFixedT } from '../../i18n';
import ShareBrandLogo from '../sharing/templates/ShareBrandLogo';
import { headlineThreshold } from '../../utils/yearInSport';
import { W, dayGrid } from './charts';
import { describe } from './describe';
import { fmtDistance, fmtThreshold, int, sportAverage } from './format';
import { CORAL, INK, LILAC, LINE, SPORT_COLOR, TINT } from './palette';

// Not the hook: these are also rendered to a string for the PNG.
const t = getFixedT('yearInSport');
const FONT = "-apple-system, 'Helvetica Neue', Roboto, Arial, sans-serif";
const PAD = 96;
const INNER = 1080 - 2 * PAD;

/** SVG text does not wrap by itself; half an em per letter is close enough to break lines by. */
function wrap(text, size, width = INNER) {
  const max = Math.floor(width / (size * 0.52));
  return String(text).split(' ').reduce((lines, word) => {
    const last = lines[lines.length - 1];
    if (last && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
    return lines;
  }, []);
}
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const fit = (text, most) => Math.min(most, INNER / (Math.max(2, text.length) * 0.56));

function Frame({ id, label, children }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="100%" height="100%" fontFamily={FONT} role="img" aria-label={label}>
      <defs>
        <linearGradient id="lcYisField" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.3" stopColor={INK} /><stop offset="1" stopColor={TINT[id] || TINT.intro} />
        </linearGradient>
      </defs>
      <rect width="1080" height="1920" fill="url(#lcYisField)" />
      {children}
      <line x1={PAD} x2={1080 - PAD} y1="1722" y2="1722" stroke={LINE} strokeWidth="2" />
      <ShareBrandLogo x={PAD} y={1754} height={72} />
      <text x={PAD + 126} y="1808" fontSize="46" fontWeight="700" letterSpacing="-1" fill="#fff">LaChart</text>
      <text x={1080 - PAD} y="1806" textAnchor="end" fontSize="34" fill={LILAC}>lachart.net</text>
    </svg>
  );
}

/** One page of the story as a picture. */
function PageCard({ id, story }) {
  const page = describe(id, story);
  const out = [];
  let y = 300;
  const put = (text, size, { weight = 400, fill = '#fff', gap = 1.3, spacing = 0 } = {}) => wrap(text, size).forEach((row) => {
    y += size * gap;
    out.push(<text key={`${y}${row}`} x={PAD} y={y} fontSize={size} fontWeight={weight} letterSpacing={spacing} fill={fill}>{row}</text>);
  });
  const chart = () => {
    if (!page.chart) return;
    y += 64;
    const h = (page.chart.h / W) * INNER;
    out.push(<svg key="chart" x={PAD} y={y} width={INNER} height={h} viewBox={`0 0 ${W} ${page.chart.h}`} overflow="visible">{page.chart.node}</svg>);
    y += h;
  };
  const lines = () => { if (page.lines.length) y += 22; page.lines.forEach((l) => put(l, 40, { fill: LILAC, gap: 1.35 })); };

  if (page.heading) put(page.heading, page.big ? 48 : 76, { weight: 600, spacing: page.big ? -0.5 : -2, gap: 1.12 });
  if (page.big) {
    const size = fit(page.big, 250);
    y += size * 0.98;
    out.push(<text key="big" x={PAD - size * 0.04} y={y} fontSize={size} fontWeight="700" letterSpacing={-size * 0.04} fill="#fff">{page.big}</text>);
    y += size * 0.08; // room for the comma in "1,050"
  }
  if (page.title) put(page.title, 56, { weight: 600, spacing: -1, gap: 1.35 });
  if (page.chartFirst) { chart(); lines(); } else { lines(); chart(); }
  if (page.rows) {
    y += 56;
    const step = Math.min(page.tall ? 220 : 180, (1650 - y) / page.rows.length);
    page.rows.forEach((r) => {
      const mid = y + step / 2;
      // The note ends where the value begins.
      const room = INNER - r.value.length * (page.tall ? 92 : 66) * 0.56;
      out.push(
        <g key={r.label}>
          <line x1={PAD} x2={1080 - PAD} y1={y} y2={y} stroke={LINE} strokeWidth="2" />
          {r.color && <circle cx={PAD + 13} cy={mid - (r.note ? 26 : 0)} r="13" fill={r.color} />}
          <text x={PAD + (r.color ? 46 : 0)} y={mid + (r.note ? -10 : 15)} fontSize="44" fontWeight="600" fill="#fff">{r.label}</text>
          {r.note && <text x={PAD} y={mid + 44} fontSize="33" fill={LILAC}>{clip(r.note, Math.floor(room / (33 * 0.5)))}</text>}
          <text x={1080 - PAD} y={mid + 24} textAnchor="end" fontSize={page.tall ? 92 : 66} fontWeight="700" letterSpacing="-2" fill="#fff">{r.value}</text>
        </g>,
      );
      y += step;
    });
  }
  if (page.foot) { y += 30; put(page.foot, 36, { fill: page.footMark ? CORAL : LILAC, gap: 1.35 }); }
  if (page.after) put(page.after, 36, { fill: LILAC, gap: 1.35 });
  return (
    <Frame id={id} label={t('end.cardAlt', { year: story.year })}>
      <text x={PAD} y="210" fontSize="50" fontWeight="600" letterSpacing="-1" fill={LILAC}>{t('aria.story', { year: story.year }).replace(/^./, (c) => c.toUpperCase())}</text>
      <g transform={`translate(0 ${Math.max(0, (1660 - y) * 0.42)})`}>{out}</g>
    </Frame>
  );
}

/** The whole year on one picture. */
function YearCard({ story }) {
  const sports = story.sports.filter((s) => s.sport !== 'other' && sportAverage(s)).slice(0, 3);
  const threshold = headlineThreshold(story);
  const grid = dayGrid(story);
  const rows = [
    ...sports.map((s) => ({ key: s.sport, color: SPORT_COLOR[s.sport], label: t(`sport.${s.sport}`), note: `${int(s.seconds / 3600)} h`, value: sportAverage(s) })),
    threshold && { key: 'lt2', color: '#fff', label: 'LT2', note: t(`sport.${threshold.sport}`), value: fmtThreshold(threshold.last.lt2, threshold.sport) },
  ].filter(Boolean);
  return (
    <Frame id="end" label={t('end.cardAlt', { year: story.year })}>
      <text x={PAD - 14} y="390" fontSize="330" fontWeight="700" letterSpacing="-16" fill="#fff">{story.year}</text>
      <text x={PAD} y="530" fontSize="96" fontWeight="700" letterSpacing="-3" fill="#fff">{int(story.totals.seconds / 3600)} h</text>
      <text x={PAD} y="594" fontSize="40" fill={LILAC}>
        {[t('sessions', { count: story.totals.sessions, n: int(story.totals.sessions) }), story.totals.distanceM ? fmtDistance(story.totals.distanceM) : null].filter(Boolean).join(', ')}
      </text>
      <svg x={PAD} y="660" width={INNER} height={(grid.h / W) * INNER} viewBox={`0 0 ${W} ${grid.h}`}>{grid.node}</svg>
      <text x={PAD} y="1064" fontSize="38" fill={LILAC}>{t('days.active', { count: story.totals.activeDays, n: int(story.totals.activeDays) })}</text>
      {rows.map((r, i) => (
        <g key={r.key} transform={`translate(${PAD} ${1124 + i * 144})`}>
          <line x1="0" x2={INNER} y1="0" y2="0" stroke={LINE} strokeWidth="2" />
          <circle cx="13" cy="50" r="13" fill={r.color} />
          <text x="46" y="65" fontSize="44" fontWeight="600" fill="#fff">{r.label}</text>
          <text x="46" y="110" fontSize="32" fill={LILAC}>{r.note}</text>
          <text x={INNER} y="92" textAnchor="end" fontSize="64" fontWeight="700" letterSpacing="-2" fill="#fff">{r.value}</text>
        </g>
      ))}
    </Frame>
  );
}

/** 1080 × 1920, pure SVG so it can become a PNG. */
export default function ShareCard({ id = 'end', story }) {
  return id === 'end' || id === 'intro' ? <YearCard story={story} /> : <PageCard id={id} story={story} />;
}
