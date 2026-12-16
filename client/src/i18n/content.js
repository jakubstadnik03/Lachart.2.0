/**
 * Translations for prose that lives in data modules and pure helpers
 * (coaching voices, plan features, verdicts) rather than in components.
 *
 * Here the English sentence IS the key: those modules stay readable, testable
 * and identical in English, and a sentence edited without its translation
 * simply shows in English. Interface text belongs in `t()` keys instead.
 *
 *   tc('HRV {{pct}}% below your usual', { pct: 12 })
 *
 * Reads the language at call time; a memo that calls it (directly or through a
 * helper) needs `language` from useTranslation in its dependencies.
 */
import { getLanguage, getResource, interpolate } from './index';

export default function tc(text, vars) {
  if (typeof text !== 'string' || !text) return text;
  const lng = getLanguage();
  const translated = lng === 'en' ? null : getResource(lng, 'content')?.[text];
  return interpolate(translated || text, vars);
}

/** For lines built by a function: `tcFn((s) => `${s} today`, 'title', x)`. */
export function tcFn(fn, names, ...values) {
  if (typeof fn !== 'function') return tc(fn);
  const keys = [].concat(names);
  const template = fn(...keys.map((k) => `{{${k}}}`));
  return tc(template, Object.fromEntries(keys.map((k, i) => [k, values[i]])));
}
