/**
 * Live motion for the native app: one director watches the page scroller and
 * brings things in as they reach the screen, so no screen has to wire its own
 * animations.
 *
 *  - Cards rise and fade in, staggered, the first time they come into view.
 *  - Charts draw themselves: SVG lines trace from left to right, bars grow up
 *    from the axis, dots pop in, filled areas fade in. ECharts, Chart.js and
 *    Recharts charts that were mounted off screen replay their own entrance
 *    animation when scrolled to (on screen they already animate on mount).
 *  - A new screen fades up when the route changes.
 *
 * Nothing here changes layout or data, and everything runs once per element.
 * With "Reduce Motion" on, none of it runs.
 */
import { useEffect, useRef, useState } from 'react';

const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)';
const CARD_SELECTOR = [
  '[data-reveal]',
  '[style*="--lc-card-shadow"]',
  '[style*="var(--lc-surface)"][style*="border-radius"]',
  '.rounded-2xl.bg-white',
  '.rounded-3xl.bg-white',
  '.rounded-xl.bg-white.shadow-sm',
].join(',');
const CHART_SELECTOR = 'svg, div[_echarts_instance_], canvas';

export function prefersReducedMotion() {
  // Tests read final values, not frames of an animation.
  if (process.env.NODE_ENV === 'test') return true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function canAnimate(el) {
  return el && typeof el.animate === 'function';
}

/** Inside a sideways scroller (a carousel)? Those slides keep their own motion. */
function inSidewaysScroller(el, stopAt) {
  for (let p = el.parentElement; p && p !== stopAt; p = p.parentElement) {
    if (p.scrollWidth > p.clientWidth + 4) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}

function isVisibleIn(el, root) {
  const r = el.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  return r.bottom > rr.top + 8 && r.top < rr.bottom - 8;
}

/* ── Cards ─────────────────────────────────────────────────────────────── */

function hideCard(el) {
  el.style.opacity = '0';
  el.style.transform = 'translateY(16px) scale(.985)';
}

function revealCard(el, delay) {
  if (!canAnimate(el)) { el.style.opacity = ''; el.style.transform = ''; return; }
  const anim = el.animate(
    [
      { opacity: 0, transform: 'translateY(16px) scale(.985)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 560, delay, easing: EASE_OUT, fill: 'backwards' },
  );
  // Drop the hidden state at once: the animation's backwards fill holds it
  // until the delay ends, and nothing is left behind once it finishes (a
  // lasting transform would trap position:fixed sheets inside the card).
  el.style.opacity = '';
  el.style.transform = '';
  return anim;
}

/* ── SVG charts ────────────────────────────────────────────────────────── */

function svgParts(svg) {
  const box = svg.getBoundingClientRect();
  const lines = [];
  const bars = [];
  const areas = [];
  const dots = [];
  svg.querySelectorAll('path, polyline, line, rect, circle').forEach((n) => {
    if (n.closest('defs, clipPath, mask, pattern, marker, text')) return;
    if (n.hasAttribute('transform')) return;
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const tag = n.tagName.toLowerCase();
    const fill = cs.fill;
    const noFill = !fill || fill === 'none' || fill === 'transparent' || cs.fillOpacity === '0' || /rgba\([^)]*,\s*0\)$/.test(fill);
    const stroked = cs.stroke && cs.stroke !== 'none' && parseFloat(cs.strokeWidth || '0') > 0;
    if (tag === 'circle') { dots.push(n); return; }
    if (tag === 'rect' || n.classList.contains('recharts-rectangle')) {
      const r = n.getBoundingClientRect();
      // Plot backgrounds, bands and tap targets are not bars.
      if (noFill || r.width >= box.width * 0.45 || r.height < 2 || cs.fillOpacity === '0') return;
      bars.push(n);
      return;
    }
    if (tag === 'line') {
      // Axis, grid and threshold lines stay put; they frame the drawing.
      return;
    }
    if (noFill && stroked) {
      if (cs.strokeDasharray && cs.strokeDasharray !== 'none') return; // dashed guides
      lines.push(n);
    } else if (!noFill) {
      areas.push(n);
    }
  });
  return { lines, bars, areas, dots };
}

function lengthOf(n) {
  try { return typeof n.getTotalLength === 'function' ? n.getTotalLength() : 0; } catch { return 0; }
}

function hideSvg(parts) {
  parts.lines.forEach((n) => {
    const len = lengthOf(n);
    if (!len) return;
    n.style.strokeDasharray = `${len}`;
    n.style.strokeDashoffset = `${len}`;
  });
  parts.bars.forEach((n) => {
    n.style.transformBox = 'fill-box';
    n.style.transformOrigin = '50% 100%';
    n.style.transform = 'scaleY(0)';
  });
  parts.areas.forEach((n) => { n.style.opacity = '0'; });
  parts.dots.forEach((n) => { n.style.opacity = '0'; });
}

function clearStyles(n, props) {
  props.forEach((p) => { n.style[p] = ''; });
}

function drawSvg(parts, baseDelay) {
  const { lines, bars, areas, dots } = parts;
  lines.forEach((n, i) => {
    const len = lengthOf(n);
    if (!len || !canAnimate(n)) { clearStyles(n, ['strokeDasharray', 'strokeDashoffset']); return; }
    n.style.strokeDasharray = `${len}`;
    n.style.strokeDashoffset = '';
    const a = n.animate(
      [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
      { duration: 1100, delay: baseDelay + i * 120, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'backwards' },
    );
    a.onfinish = () => clearStyles(n, ['strokeDasharray', 'strokeDashoffset']);
  });
  // Bars grow left to right, as the eye reads them.
  const ordered = bars
    .map((n) => ({ n, x: n.getBoundingClientRect().left }))
    .sort((a, b) => a.x - b.x);
  const step = ordered.length > 1 ? Math.min(40, 650 / ordered.length) : 0;
  ordered.forEach(({ n }, i) => {
    n.style.transformBox = 'fill-box';
    n.style.transformOrigin = '50% 100%';
    n.style.transform = '';
    if (!canAnimate(n)) return;
    const a = n.animate(
      [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }],
      { duration: 620, delay: baseDelay + i * step, easing: 'cubic-bezier(.34,1.4,.64,1)', fill: 'backwards' },
    );
    a.onfinish = () => clearStyles(n, ['transformBox', 'transformOrigin']);
  });
  areas.forEach((n) => {
    n.style.opacity = '';
    if (!canAnimate(n)) return;
    n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, delay: baseDelay + 250, easing: 'ease-out', fill: 'backwards' });
  });
  dots.forEach((n, i) => {
    n.style.opacity = '';
    if (!canAnimate(n)) return;
    n.style.transformBox = 'fill-box';
    n.style.transformOrigin = '50% 50%';
    const a = n.animate(
      [{ opacity: 0, transform: 'scale(0)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: 420, delay: baseDelay + 550 + Math.min(i * 45, 600), easing: 'cubic-bezier(.34,1.6,.64,1)', fill: 'backwards' },
    );
    a.onfinish = () => clearStyles(n, ['transformBox', 'transformOrigin']);
  });
}

/* ── Canvas charts: let the library replay its own entrance ───────────── */

async function replayEcharts(el) {
  try {
    const echarts = await import('echarts');
    const inst = echarts.getInstanceByDom(el);
    if (!inst) return;
    const opt = inst.getOption();
    inst.clear();
    inst.setOption(opt, true);
  } catch { /* chart gone or library missing: nothing to replay */ }
}

async function replayChartJs(canvas) {
  try {
    const { Chart } = await import('chart.js');
    const chart = Chart.getChart(canvas);
    if (!chart) return;
    chart.reset();
    chart.update();
  } catch { /* not a Chart.js canvas */ }
}

/* ── The director ─────────────────────────────────────────────────────── */

/**
 * Mount once in the native layout. `containerId` is the page scroller;
 * `routeKey` (the path) restarts the screen entrance.
 */
export function useLiveMotion(containerId, routeKey, enabled = true) {
  const seen = useRef(new WeakSet());
  const pending = useRef(new Map());

  // Screen entrance on every route change.
  useEffect(() => {
    if (!enabled || prefersReducedMotion()) return;
    const root = document.getElementById(containerId);
    const page = root && root.firstElementChild;
    if (!canAnimate(page)) return;
    page.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 320, easing: EASE_OUT },
    );
  }, [containerId, routeKey, enabled]);

  useEffect(() => {
    if (!enabled || prefersReducedMotion()) return undefined;
    const root = document.getElementById(containerId);
    if (!root || typeof IntersectionObserver === 'undefined') return undefined;
    document.documentElement.classList.add('lc-motion');

    let firstScan = true;
    let raf = 0;
    const visibleQueue = [];

    const run = (item, delay) => {
      const { kind, el, parts } = item;
      if (kind === 'card') revealCard(el, delay);
      else if (kind === 'svg') drawSvg(parts, delay + 120);
      else if (kind === 'echarts') replayEcharts(el);
      else if (kind === 'chartjs') replayChartJs(el);
    };

    const io = new IntersectionObserver((entries) => {
      let n = 0;
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const item = pending.current.get(e.target);
        if (!item) return;
        pending.current.delete(e.target);
        io.unobserve(e.target);
        run(item, Math.min(n, 5) * 70);
        n += 1;
      });
    }, { root, threshold: 0.12, rootMargin: '0px 0px -4% 0px' });

    const register = (item) => {
      const { el } = item;
      seen.current.add(el);
      if (isVisibleIn(el, root)) {
        // Already on screen. Canvas libraries and Recharts animate on mount
        // by themselves; everything else comes in now, staggered.
        if (item.kind === 'echarts' || item.kind === 'chartjs' || item.recharts) return;
        visibleQueue.push(item);
        return;
      }
      if (item.kind === 'card') hideCard(el);
      else if (item.kind === 'svg') hideSvg(item.parts);
      pending.current.set(el, item);
      io.observe(el);
    };

    const scan = () => {
      raf = 0;
      const rootWidth = root.clientWidth || window.innerWidth;
      root.querySelectorAll(CARD_SELECTOR).forEach((el) => {
        if (seen.current.has(el)) return;
        if (el.closest('[data-no-motion]')) { seen.current.add(el); return; }
        // A card inside a card comes in with its parent.
        const parentCard = el.parentElement && el.parentElement.closest(CARD_SELECTOR);
        if (parentCard && root.contains(parentCard)) { seen.current.add(el); return; }
        const r = el.getBoundingClientRect();
        if (r.height < 56 || r.width < rootWidth * 0.42) return; // chips, buttons, not laid out yet
        if (inSidewaysScroller(el, root)) { seen.current.add(el); return; }
        if (el.style.transform || el.style.opacity) { seen.current.add(el); return; } // has motion of its own
        register({ kind: 'card', el });
      });
      root.querySelectorAll(CHART_SELECTOR).forEach((el) => {
        if (seen.current.has(el)) return;
        if (el.closest('[data-no-motion], button, a')) { seen.current.add(el); return; }
        const tag = el.tagName.toLowerCase();
        if (tag === 'svg') {
          if (el.parentElement && el.parentElement.closest('svg')) { seen.current.add(el); return; }
          const r = el.getBoundingClientRect();
          if (r.width === 0) return; // not laid out yet: look again later
          if (r.width < 140 || r.height < 50) { seen.current.add(el); return; } // icons, rings, sparks
          const parts = svgParts(el);
          if (!parts.lines.length && !parts.bars.length && !parts.areas.length) return; // data not drawn yet
          register({ kind: 'svg', el, parts, recharts: Boolean(el.closest('.recharts-wrapper')) });
        } else if (tag === 'canvas') {
          if (el.closest('div[_echarts_instance_]')) { seen.current.add(el); return; }
          register({ kind: 'chartjs', el });
        } else {
          register({ kind: 'echarts', el });
        }
      });
      if (visibleQueue.length) {
        const step = firstScan ? 70 : 45;
        visibleQueue.splice(0).forEach((item, i) => run(item, Math.min(i, 7) * step));
      }
      firstScan = false;
    };

    const schedule = () => { if (!raf) raf = requestAnimationFrame(scan); };
    const mo = new MutationObserver(schedule);
    mo.observe(root, { childList: true, subtree: true });
    schedule();

    const pendingNow = pending.current;
    return () => {
      mo.disconnect();
      io.disconnect();
      if (raf) cancelAnimationFrame(raf);
      // Never leave anything hidden behind.
      pendingNow.forEach((item) => {
        if (item.kind === 'card') clearStyles(item.el, ['opacity', 'transform']);
        if (item.kind === 'svg') {
          item.parts.lines.forEach((n) => clearStyles(n, ['strokeDasharray', 'strokeDashoffset']));
          item.parts.bars.forEach((n) => clearStyles(n, ['transform', 'transformBox', 'transformOrigin']));
          item.parts.areas.concat(item.parts.dots).forEach((n) => clearStyles(n, ['opacity']));
        }
      });
      pendingNow.clear();
    };
  }, [containerId, enabled]);
}

/**
 * A number that counts up to its value — on first show and whenever it
 * changes. Returns the value to render. Non-numbers pass straight through.
 */
export function useCountUp(value, { duration = 900, decimals = 0 } = {}) {
  const target = typeof value === 'number' && Number.isFinite(value) ? value : null;
  const [shown, setShown] = useState(() => (target == null || prefersReducedMotion() ? value : 0));
  const from = useRef(0);

  useEffect(() => {
    if (target == null) { setShown(value); return undefined; }
    if (duration <= 0 || prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') { setShown(target); from.current = target; return undefined; }
    const start = performance.now();
    const a = from.current;
    let id = 0;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = a + (target - a) * eased;
      setShown(Number(v.toFixed(decimals)));
      if (t < 1) id = requestAnimationFrame(tick);
      else from.current = target;
    };
    id = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(id); from.current = target; };
  }, [target, duration, decimals, value]);

  return target == null ? value : shown;
}
