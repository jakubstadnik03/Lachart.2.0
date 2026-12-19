/**
 * App-wide tap feedback: every button, tab, link, switch and chip the athlete
 * taps answers with a light Taptic tick, the way native iOS controls do.
 *
 * One delegated listener on the document instead of a call in each of a few
 * hundred onClick handlers, so new screens get it for free. It listens to
 * `click`, not `pointerdown`: a finger that starts a scroll on a button must
 * not tick. Tabs and segmented controls give the softer "selection" tick;
 * saves keep their own "success" from the code that saves.
 */
import { haptic } from './haptics';

const TAPPABLE = [
  'button',
  'a[href]',
  '[role="button"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'summary',
  '[data-haptic]',
].join(',');

const SELECTION_ROLES = new Set(['tab', 'option', 'radio', 'switch', 'checkbox']);

/** The kind of tick a tap on `target` deserves, or null for none. */
export function tapHapticKind(target) {
  const el = target && typeof target.closest === 'function' ? target.closest(TAPPABLE) : null;
  if (!el) return null;
  if (el.getAttribute('data-haptic') === 'off') return null;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return null;
  const explicit = el.getAttribute('data-haptic');
  if (explicit) return explicit;
  const role = el.getAttribute('role');
  const type = el.getAttribute('type');
  if (SELECTION_ROLES.has(role) || type === 'checkbox' || type === 'radio') return 'selection';
  if (el.getAttribute('aria-selected') != null || el.getAttribute('aria-pressed') != null) return 'selection';
  return 'light';
}

/**
 * Start listening. Returns the function that stops it. Taps closer than
 * 60 ms together (a synthetic second click, a label forwarding to its input)
 * tick once.
 */
export function installTapHaptics(doc = typeof document !== 'undefined' ? document : null, fire = haptic) {
  if (!doc) return () => {};
  let last = 0;
  const onClick = (e) => {
    const kind = tapHapticKind(e.target);
    if (!kind) return;
    const now = Date.now();
    if (now - last < 60) return;
    last = now;
    fire(kind);
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
