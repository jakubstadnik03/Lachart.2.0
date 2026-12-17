/**
 * Haptic feedback — a short tap of the Taptic Engine at the moments an
 * athlete should feel: a page of the Home carousel turning, a check-in or an
 * RPE saved, a lactate test stored.
 *
 * iOS only, through the app's own LaChartShared plugin. Everywhere else
 * (web, Android, an older iOS build without the method) it does nothing and
 * never throws: feedback is a nicety, never a reason for a save to fail.
 */
import { Capacitor } from '@capacitor/core';
import { LaChartShared } from './laChartSharedPlugin';

/** 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error' */
export function haptic(kind = 'light') {
  try {
    if (Capacitor.getPlatform() !== 'ios') return;
    const p = LaChartShared.haptic({ kind });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    /* plugin missing in this build — stay silent */
  }
}
