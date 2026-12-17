/**
 * Shared chrome for single-activity share cards (Stats, Route, Laps…).
 * Matches the navy → black gradient, logo, accent bar, and glass stat tiles.
 */
import React from 'react';
import ShareBrandLogo from './ShareBrandLogo';

export const ACT_W = 1080;
export const ACT_H = 1920;
export const ACT_FONT = '-apple-system, "SF Pro Display", system-ui, sans-serif';

export const ACTIVITY_BG = {
  dark: { top: '#1E2A45', bottom: '#0A0E1A', glow: 'rgba(118,126,181,0.18)' },
  light: { top: '#E8ECF5', bottom: '#F4F6FB', glow: 'rgba(94,101,144,0.12)' },
};

/**
 * Text on a share card. Without a background the card ends up on somebody's
 * photo, so there the text is solid and carries an outline in the opposite tone.
 */
export function shareText(theme = 'dark', transparent = false, quiet = false) {
  const isLight = theme === 'light';
  const strong = isLight ? '#0F172A' : '#FFFFFF';
  if (!transparent) return { fill: quiet ? (isLight ? '#475569' : '#C3CBDD') : strong };
  return {
    fill: strong,
    stroke: isLight ? 'rgba(255,255,255,0.9)' : 'rgba(10,14,26,0.75)',
    strokeWidth: 7,
    strokeLinejoin: 'round',
    paintOrder: 'stroke',
  };
}

/** Fill for a panel that has to keep text readable over anything behind it. */
export function sharePanel(theme = 'dark', transparent = false) {
  const isLight = theme === 'light';
  if (transparent) return { fill: isLight ? 'rgba(255,255,255,0.82)' : 'rgba(10,14,26,0.66)', stroke: 'none' };
  return {
    fill: isLight ? 'rgba(15,23,42,0.05)' : 'rgba(255,255,255,0.06)',
    stroke: isLight ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.18)',
  };
}

export function activityCanvasColor(theme = 'dark') {
  return ACTIVITY_BG[theme]?.bottom || ACTIVITY_BG.dark.bottom;
}

export function ActivityShareBackground({ transparent, theme = 'dark' }) {
  if (transparent) return null;
  const bg = ACTIVITY_BG[theme] || ACTIVITY_BG.dark;
  return (
    <>
      <defs>
        <linearGradient id="asBg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={bg.top} />
          <stop offset="100%" stopColor={bg.bottom} />
        </linearGradient>
        <radialGradient id="asGlow" cx="50%" cy="32%" r="78%">
          <stop offset="0%" stopColor={bg.glow} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <rect width={ACT_W} height={ACT_H} fill="url(#asBg)" />
      <rect width={ACT_W} height={ACT_H} fill="url(#asGlow)" />
    </>
  );
}

export function ActivityShareHeader({ accent, title, theme = 'dark', transparent = false }) {
  const isLight = theme === 'light';
  const logoH = 58;
  const logoW = Math.round(logoH * (600 / 418));
  const accentY = 198;
  const titleY = title ? 280 : 0;

  return (
    <g>
      {/* Logo plus the wordmark. The mark alone is not yet recognisable enough
          to carry the brand on a card that lands in somebody else's feed. */}
      {(() => {
        const wordSize = Math.round(logoH * 0.62);
        const wordW = wordSize * 3.6;          // "LaChart" at this weight
        const gap = 16;
        const totalW = logoW + gap + wordW;
        const startX = ACT_W / 2 - totalW / 2;
        return (
          <>
            <ShareBrandLogo x={startX} y={118} height={logoH} />
            <text
              x={startX + logoW + gap}
              y={118 + logoH * 0.78}
              style={{
                fontFamily: ACT_FONT,
                fontSize: wordSize,
                fontWeight: 800,
                letterSpacing: '-0.02em',
                ...shareText(theme, transparent),
                ...(isLight ? { fill: '#5E6590' } : {}),
              }}
            >
              LaChart
            </text>
          </>
        );
      })()}
      <rect x={ACT_W / 2 - 60} y={accentY} width="120" height="6" rx="3" fill={accent} />
      {title && (
        <text
          x={ACT_W / 2}
          y={titleY}
          textAnchor="middle"
          style={{ fontFamily: ACT_FONT, fontSize: 44, fontWeight: 700, ...shareText(theme, transparent) }}
        >
          {String(title).slice(0, 28)}
        </text>
      )}
    </g>
  );
}

export function ActivityStatTile({
  x, y, w = 440, h = 300, label, value, theme = 'dark', transparent = false,
}) {
  const isLight = theme === 'light';
  const { fill, stroke } = sharePanel(theme, transparent);
  const labelFill = shareText(theme, false, true).fill;
  const valueFill = isLight ? '#0F172A' : '#FFFFFF';

  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect x="0" y="0" width={w} height={h} rx="28" fill={fill} stroke={stroke} strokeWidth="2" />
      <text
        x="32"
        y="68"
        style={{
          fontFamily: ACT_FONT, fontSize: 30, fontWeight: 600,
          fill: labelFill, letterSpacing: '0.06em',
        }}
      >
        {String(label).toUpperCase()}
      </text>
      <text
        x="32"
        y="200"
        style={{ fontFamily: ACT_FONT, fontSize: 72, fontWeight: 800, fill: valueFill }}
      >
        {value}
      </text>
    </g>
  );
}
