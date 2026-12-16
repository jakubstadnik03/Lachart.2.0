/**
 * LaChart translations — a small, dependency-free module with the same call
 * shape as i18next/react-i18next (`useTranslation`, `t('ns:key', { count })`,
 * `{{var}}` interpolation, `_one/_few/_many/_other` plural suffixes), so the
 * call sites would not change if we ever swap the engine.
 *
 * English is bundled and is the fallback for every missing key. The other
 * languages are separate chunks, loaded only when selected.
 *
 * How to add texts and the sport glossary: see src/locales/README.md.
 */
import { useCallback, useSyncExternalStore } from 'react';
import en from '../locales/en';
import { DEFAULT_LANGUAGE, LANGUAGES, LANGUAGE_CODES, matchLanguage } from './languages';

export const STORAGE_KEY = 'lachart_language';
/** Set when someone picks a language while logged out; see useLanguageSync. */
export const PENDING_KEY = 'lachart_language_pending';
/** Stored instead of a language code when the app should follow the device. */
export const AUTO = 'auto';
const DEFAULT_NS = 'common';

const loaders = {
  'pt-BR': () => import(/* webpackChunkName: "locale-pt-BR" */ '../locales/pt-BR'),
  de: () => import(/* webpackChunkName: "locale-de" */ '../locales/de'),
  es: () => import(/* webpackChunkName: "locale-es" */ '../locales/es'),
  cs: () => import(/* webpackChunkName: "locale-cs" */ '../locales/cs'),
};

const resources = { en };
const pluralRules = {};
const listeners = new Set();
const warned = new Set();
let language = DEFAULT_LANGUAGE;
let explicit = false; // true once the language came from a stored/explicit choice

function emit() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* a broken listener must not block the others */
    }
  });
}

function readPath(obj, path) {
  if (obj == null) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  let node = obj;
  for (const part of path.split('.')) {
    if (node == null || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

function pluralCategory(lng, count) {
  try {
    if (!pluralRules[lng]) pluralRules[lng] = new Intl.PluralRules(lng);
    return pluralRules[lng].select(count);
  } catch {
    return count === 1 ? 'one' : 'other';
  }
}

function resolve(lng, ns, key, count) {
  const bundle = resources[lng]?.[ns];
  if (!bundle) return undefined;
  if (typeof count === 'number' && Number.isFinite(count)) {
    const exact = readPath(bundle, `${key}_${pluralCategory(lng, count)}`);
    if (exact !== undefined) return exact;
    const other = readPath(bundle, `${key}_other`);
    if (other !== undefined) return other;
  }
  return readPath(bundle, key);
}

export function interpolate(text, vars) {
  if (typeof text !== 'string' || text.indexOf('{{') === -1) return text;
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name) => {
    const value = vars ? vars[name] : undefined;
    return value === undefined || value === null ? '' : String(value);
  });
}

/**
 * t('ns:some.key', { count, name, defaultValue, returnObjects })
 * Without a namespace prefix the key is looked up in `common` (or in the
 * namespace bound by useTranslation / getFixedT).
 */
export function translate(key, options, boundNs) {
  if (typeof key !== 'string' || !key) return '';
  const opts = options || {};
  let ns = boundNs || DEFAULT_NS;
  let path = key;
  const sep = key.indexOf(':');
  // "ns:key" — but not a sentence used as a key that happens to contain ": ".
  if (sep > 0 && key[sep + 1] !== ' ' && /^[\w-]+$/.test(key.slice(0, sep))) {
    ns = key.slice(0, sep);
    path = key.slice(sep + 1);
  }
  let value = resolve(language, ns, path, opts.count);
  if (value === undefined && language !== DEFAULT_LANGUAGE) {
    value = resolve(DEFAULT_LANGUAGE, ns, path, opts.count);
  }
  if (value === undefined) {
    if (process.env.NODE_ENV !== 'production' && !warned.has(`${ns}:${path}`)) {
      warned.add(`${ns}:${path}`);
      // eslint-disable-next-line no-console
      console.warn(`[i18n] missing key ${ns}:${path}`);
    }
    value = opts.defaultValue !== undefined ? opts.defaultValue : path;
  }
  if (typeof value !== 'string') return opts.returnObjects ? value : String(path);
  return interpolate(value, opts);
}

/** Raw namespace bundle of a loaded language (used by ./content). */
export function getResource(lng, ns) {
  return resources[lng]?.[ns];
}

export function getLanguage() {
  return language;
}

export function isExplicitChoice() {
  return explicit;
}

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* private mode / quota — the choice just lasts for this visit */
  }
}

/** Stored choice first, then the browser's preferred languages, then English. */
export function detectLanguage() {
  const stored = matchLanguage(safeGet(STORAGE_KEY));
  if (stored) return { code: stored, explicit: true };
  if (typeof navigator !== 'undefined') {
    const candidates = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const tag of candidates) {
      const match = matchLanguage(tag);
      if (match) return { code: match, explicit: false };
    }
  }
  return { code: DEFAULT_LANGUAGE, explicit: false };
}

/**
 * Inside the iOS/Android shell the web view reports the *app's* localisation
 * (English), not the phone's language, so ask the OS itself.
 */
async function detectNativeLanguage() {
  try {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    const { Device } = await import('@capacitor/device');
    const { value } = await Device.getLanguageTag();
    return matchLanguage(value);
  } catch {
    return null;
  }
}

async function ensureLoaded(code) {
  if (resources[code]) return true;
  const load = loaders[code];
  if (!load) return false;
  try {
    const mod = await load();
    resources[code] = mod.default || mod;
    return true;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[i18n] could not load "${code}", staying on English`, err);
    return false;
  }
}

/**
 * Switch language. `persist: true` (default) records it as the person's own
 * choice; detection passes false so a later explicit choice or the account's
 * saved language can still win.
 */
export async function setLanguage(code, { persist = true } = {}) {
  const target = matchLanguage(code) || DEFAULT_LANGUAGE;
  const ok = await ensureLoaded(target);
  const next = ok ? target : DEFAULT_LANGUAGE;
  if (persist && ok) {
    safeSet(STORAGE_KEY, next);
    explicit = true;
  }
  if (next !== language) {
    language = next;
    if (typeof document !== 'undefined') document.documentElement.lang = next;
    emit();
  }
  return next;
}

/** What the picker shows: 'auto' (follow the device, the default) or a language code. */
export function getLanguagePreference() {
  return matchLanguage(safeGet(STORAGE_KEY)) || AUTO;
}

/** True when the person picked "Automatic" here, rather than never choosing. */
export function isAutoChosen() {
  return safeGet(STORAGE_KEY) === AUTO;
}

async function deviceLanguage() {
  return (await detectNativeLanguage()) || detectLanguage().code;
}

/** Go back to following the browser's / phone's own language. */
export async function setAutoLanguage() {
  safeSet(STORAGE_KEY, AUTO);
  explicit = false;
  return setLanguage(await deviceLanguage(), { persist: false });
}

/** Call once before the first render; resolves when the start language is ready. */
export async function initI18n() {
  const detected = detectLanguage();
  explicit = detected.explicit;
  const code = detected.explicit ? detected.code : await deviceLanguage();
  if (code !== DEFAULT_LANGUAGE) await setLanguage(code, { persist: false });
  else if (typeof document !== 'undefined') document.documentElement.lang = DEFAULT_LANGUAGE;
  return language;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getFixedT(ns) {
  return (key, options) => translate(key, options, ns);
}

const fixedTCache = new Map();
function cachedT(ns, lng) {
  const id = `${lng}|${ns || ''}`;
  if (!fixedTCache.has(id)) fixedTCache.set(id, (key, options) => translate(key, options, ns));
  return fixedTCache.get(id);
}

const i18n = {
  t: (key, options) => translate(key, options),
  get language() {
    return language;
  },
  languages: LANGUAGE_CODES,
  changeLanguage: setLanguage,
  getFixedT,
};

/**
 * const { t, i18n } = useTranslation('planner');
 * Re-renders the component when the language changes. `t` keeps its identity
 * until then, so it is safe in dependency arrays.
 */
export function useTranslation(ns) {
  const lng = useSyncExternalStore(subscribe, getLanguage, getLanguage);
  const t = cachedT(ns, lng);
  const changeLanguage = useCallback((code, opts) => setLanguage(code, opts), []);
  return { t, i18n, language: lng, changeLanguage, languages: LANGUAGES };
}

/** Test helper: drop loaded languages and go back to English. */
export function __resetI18nForTests() {
  Object.keys(resources).forEach((k) => {
    if (k !== 'en') delete resources[k];
  });
  language = DEFAULT_LANGUAGE;
  explicit = false;
  fixedTCache.clear();
}

/** Test helper: register a language bundle without a dynamic import. */
export function __addResources(code, bundle) {
  resources[code] = bundle;
}

export { LANGUAGES, LANGUAGE_CODES, DEFAULT_LANGUAGE, matchLanguage };
export default i18n;
