/**
 * Near-black ink throughout, with the cyan-to-violet of the LaChart mark as the
 * one light in it. Coral is kept for what matters most on a page. The story is
 * dark in both themes, so its white is bg-[#fff]: dark mode repaints .bg-white.
 */
export const INK = '#0C1020';
export const LILAC = '#B9C0E0';
export const CORAL = '#FF7A5C';
export const LINE = 'rgba(255,255,255,.14)';
export const CYAN = '#66E9FB';
export const BLUE = '#6FA0FF';
export const VIOLET = '#7B82FF';
export const SPORT_COLOR = { bike: '#7B8CFF', run: '#FF7A5C', swim: '#66E9FB', walk: '#6FD3A4', other: '#8C95BD' };
/** What the ink warms or cools towards at the foot of each page. */
export const TINT = {
  intro: '#1B2352', hours: '#1D2760', week: '#133155', days: '#1E2250', sports: '#17264B', averages: '#0F3650',
  records: '#232554', fitness: '#0E3B45', lactate: '#45202B', thresholds: '#2C2152', end: '#1B2352',
};
export const field = (id) => `linear-gradient(180deg, ${INK} 30%, ${TINT[id] || TINT.intro} 100%)`;
