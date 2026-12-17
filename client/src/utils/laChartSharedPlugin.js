/**
 * The one registration of the native LaChartShared plugin (widget cache,
 * haptics). Kept in a module of its own with no other imports, so the API
 * layer can reach it (haptics after a save) without importing widgetCache,
 * which imports the API layer back.
 */
import { registerPlugin } from '@capacitor/core';

// Capacitor warns "registered twice" if registerPlugin('LaChartShared') runs again.
export const LaChartShared = registerPlugin('LaChartShared');
