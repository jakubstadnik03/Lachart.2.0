/**
 * Light / dark appearance for the native app.
 *
 * The athlete picks System (follow the iPhone), Light or Dark; the choice is
 * kept on the device. Dark is applied only on screens already drawn with the
 * theme tokens (src/styles/themeTokens.css) — the rest of the app still has
 * its colours written in, and a dark frame around a white Testing page looks
 * broken, not premium. A screen joins by adding its route to DARK_READY_ROUTES
 * once its colours read from the tokens.
 *
 * The result is one attribute, <html data-theme="dark">, which the token
 * sheet keys off, plus the status bar text colour and the colour iOS shows
 * while scrolling past the page's edge.
 */
import { useEffect, useState } from 'react';

export const THEME_PREFERENCES = ['system', 'light', 'dark'];
const STORAGE_KEY = 'lachart_theme_v1';
const CHANGE_EVENT = 'lachart-theme-change';

/** Screens whose colours come from the tokens. */
export const DARK_READY_ROUTES = [
  /^\/dashboard(\/|$)/,
  /^\/testing(\/|$)/,
  /^\/training(\/|$)/,
  /^\/training-calendar(\/|$)/,
  /^\/profile(\/|$)/,
  /^\/health(\/|$)/,
  /^\/workout-planner(\/|$)/,
  /^\/settings(\/|$)/,
];

// The page colour behind everything, for the html background and iOS overscroll.
const PAGE_BG = { light: '#f3f4f6', dark: '#0B0D12' };

export function getThemePreference() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return THEME_PREFERENCES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function setThemePreference(pref) {
  const value = THEME_PREFERENCES.includes(pref) ? pref : 'system';
  try { window.localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: value }));
}

function systemPrefersDark() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** 'light' | 'dark' for a preference, before the route is considered. */
export function resolveScheme(pref, prefersDark) {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

export function isDarkReadyRoute(pathname) {
  return DARK_READY_ROUTES.some((re) => re.test(pathname || ''));
}

/** What a screen is drawn in: dark only where the screen can be. */
export function effectiveScheme(pref, prefersDark, pathname) {
  return resolveScheme(pref, prefersDark) === 'dark' && isDarkReadyRoute(pathname) ? 'dark' : 'light';
}

let statusBarScheme = null;

/** Status bar text: light text over dark pages, dark text over light ones. */
export async function applyStatusBar(scheme = currentScheme()) {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return;
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: scheme === 'dark' ? Style.Dark : Style.Light });
    statusBarScheme = scheme;
  } catch {
    /* plugin missing on web */
  }
}

export function currentScheme() {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyScheme(scheme) {
  const root = document.documentElement;
  if (scheme === 'dark') root.dataset.theme = 'dark';
  else delete root.dataset.theme;
  root.style.colorScheme = scheme;
  root.style.backgroundColor = PAGE_BG[scheme];
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', scheme === 'dark' ? PAGE_BG.dark : '#EEF2FF');
  if (statusBarScheme !== scheme) applyStatusBar(scheme);
}

/**
 * Before React paints: in the native app, put the right background behind the
 * first frame, so a dark phone sees no white flash when the launch screen
 * fades. The web keeps its light pages; NativeLayout takes over from here.
 */
export function applyInitialTheme(isNative) {
  if (!isNative || typeof window === 'undefined') return;
  let path = window.location.pathname;
  // The app opens at "/", which sends a signed-in athlete straight to Home.
  if (path === '/' || path === '') {
    let signedIn = false;
    try { signedIn = Boolean(localStorage.getItem('token') || localStorage.getItem('authToken')); } catch { /* private mode */ }
    if (signedIn) path = '/dashboard';
  }
  applyScheme(effectiveScheme(getThemePreference(), systemPrefersDark(), path));
}

/** The athlete's preference, kept in step with the profile switch. */
export function useThemePreference() {
  const [pref, setPref] = useState(getThemePreference);
  useEffect(() => {
    const onChange = (e) => setPref(e.detail || getThemePreference());
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, []);
  return [pref, setThemePreference];
}

/**
 * Keep <html data-theme> right for the screen on show. Mounted once, in the
 * native layout, with the current path.
 */
export function useAppliedTheme(pathname) {
  const [pref] = useThemePreference();
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setPrefersDark(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, []);

  const scheme = effectiveScheme(pref, prefersDark, pathname);
  useEffect(() => { applyScheme(scheme); }, [scheme]);

  // Leaving the native layout (logout, web routes) goes back to light.
  useEffect(() => () => applyScheme('light'), []);
  return scheme;
}
