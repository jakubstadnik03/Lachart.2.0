/**
 * Scrolling the list while a step is being carried to a place off screen.
 *
 * A finger that holds a step cannot also scroll, so on a phone a step could
 * only be moved as far as the screen showed. Near the top or bottom edge of
 * what is visible the list now moves by itself, faster the closer to the edge.
 */

/** Pixels to scroll this frame for a finger at `y` between `top` and `bottom`. */
export function edgeScrollSpeed(y, top, bottom, { edge = 90, max = 14 } = {}) {
  const zone = Math.min(edge, (bottom - top) / 3);
  if (!(zone > 0)) return 0;
  if (y < top + zone) return -Math.ceil(Math.min(1, (top + zone - y) / zone) * max);
  if (y > bottom - zone) return Math.ceil(Math.min(1, (y - (bottom - zone)) / zone) * max);
  return 0;
}

/** The nearest ancestor that scrolls, or the page. */
export function scrollParentOf(el) {
  let node = el?.parentElement;
  while (node && node !== document.body) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}
