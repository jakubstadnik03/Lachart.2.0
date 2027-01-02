import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { haptic } from '../../utils/haptics';

/** How far the page follows the finger, and how far it has to come to let go. */
const FOLLOW = 0.5;
const ARM_PX = 45;
/** The gap the wheel turns in until everything has been read again. */
const HOLD_PX = 56;
/** A refresh the server answers at once still has to be seen. */
const MIN_SHOWN_MS = 700;

/**
 * Pull down at the top of the page to read everything again. Goes first inside
 * the scrolled page; the wheel sits in the gap above the cards, never on them.
 *
 * The finger moves the DOM directly: a render per touch move would redraw all
 * of Home under it.
 */
export default function PullToRefresh({ onRefresh }) {
  const gapRef = useRef(null);
  const wheelRef = useRef(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const [refreshing, setRefreshing] = useState(false);
  const enabled = Boolean(onRefresh);

  useEffect(() => {
    const gap = gapRef.current;
    const wheel = wheelRef.current;
    const scroller = gap?.closest('#nl-content-scroll') || gap?.parentElement?.parentElement;
    if (!enabled || !scroller) return undefined;
    // iOS opens the gap itself by bouncing the page; elsewhere it is made here.
    const bounces = Capacitor.getPlatform() === 'ios';
    let start = null;
    let pull = 0;
    let busy = false;
    let alive = true;

    const draw = (px, animated) => {
      const reach = Math.min(px / ARM_PX, 1);
      gap.style.transition = animated ? 'height .25s ease-out' : 'none';
      if (!bounces || busy || animated) gap.style.height = `${busy ? HOLD_PX : px}px`;
      wheel.style.opacity = busy ? '1' : String(reach);
      wheel.style.transform = busy ? 'none' : `rotate(${reach * 270}deg) scale(${0.7 + reach * 0.3})`;
    };
    const letGo = () => { start = null; pull = 0; draw(0, true); };

    const onStart = (e) => {
      if (busy || e.touches.length !== 1 || scroller.scrollTop > 0 || e.target.closest?.('[role="dialog"]')) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, down: false };
    };
    const onMove = (e) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!start.down) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // A carousel being swiped, or the page going up.
        if (Math.abs(dx) > Math.abs(dy) || dy < 0) { start = null; return; }
        start.down = true;
      }
      if (scroller.scrollTop > 0) { letGo(); return; }
      const before = pull;
      pull = Math.max(0, Math.min(dy * FOLLOW, ARM_PX * 2));
      if (before < ARM_PX && pull >= ARM_PX) haptic('medium');
      draw(pull, false);
    };
    const onEnd = async () => {
      if (!start) return;
      if (pull < ARM_PX) { letGo(); return; }
      start = null;
      pull = 0;
      busy = true;
      setRefreshing(true);
      draw(0, true);
      try {
        await Promise.all([
          onRefreshRef.current(),
          new Promise((resolve) => { setTimeout(resolve, MIN_SHOWN_MS); }),
        ]);
      } catch (e) {
        console.warn('[pullToRefresh]', e?.message);
      }
      busy = false;
      if (!alive) return;
      setRefreshing(false);
      haptic('light');
      letGo();
    };

    const passive = { passive: true };
    scroller.addEventListener('touchstart', onStart, passive);
    scroller.addEventListener('touchmove', onMove, passive);
    scroller.addEventListener('touchend', onEnd, passive);
    scroller.addEventListener('touchcancel', letGo, passive);
    return () => {
      alive = false;
      scroller.removeEventListener('touchstart', onStart);
      scroller.removeEventListener('touchmove', onMove);
      scroller.removeEventListener('touchend', onEnd);
      scroller.removeEventListener('touchcancel', letGo);
    };
  }, [enabled]);

  return (
    <div ref={gapRef} aria-busy={refreshing} data-testid="pull-to-refresh" style={{ position: 'relative', height: 0, flexShrink: 0, pointerEvents: 'none' }}>
      <div
        ref={wheelRef}
        style={{ position: 'absolute', left: '50%', bottom: 14, width: 28, height: 28, marginLeft: -14, opacity: 0, color: 'var(--lc-brand-ink)' }}
      >
        <svg
          width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"
          style={refreshing ? { animation: 'ndSpin .8s linear infinite' } : undefined}
        >
          <circle cx="12" cy="12" r="9" opacity=".2" />
          <path d="M12 3a9 9 0 0 1 9 9" />
        </svg>
      </div>
    </div>
  );
}
