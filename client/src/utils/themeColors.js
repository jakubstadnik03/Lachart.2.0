/**
 * Canvas charts (echarts, chart.js) cannot read CSS variables: they need a
 * real colour. resolveThemeColors walks a chart's option object and turns
 * every theme token in it — "var(--lc-text-400)", "rgba(var(--lc-glass-rgb),.7)"
 * — into the colour the page is drawing with right now. SVG and inline styles
 * read the tokens themselves and need none of this.
 */
const TOKEN = /var\((--lc-[\w-]+)\)/g;

function readVar(name) {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** One string, every token in it replaced by its current value. */
export function resolveThemeColor(value) {
  if (typeof value !== 'string' || value.indexOf('var(--lc-') === -1) return value;
  return value.replace(TOKEN, (whole, name) => readVar(name) || whole);
}

/** A copy of a chart option with every token resolved. Functions and class instances pass through. */
export function resolveThemeColors(option) {
  if (typeof option === 'string') return resolveThemeColor(option);
  if (Array.isArray(option)) return option.map(resolveThemeColors);
  if (!option || typeof option !== 'object') return option;
  const proto = Object.getPrototypeOf(option);
  if (proto !== Object.prototype && proto !== null) return option; // echarts graphic objects, Dates…
  const out = {};
  Object.keys(option).forEach((k) => { out[k] = resolveThemeColors(option[k]); });
  return out;
}
