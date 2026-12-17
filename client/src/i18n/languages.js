/**
 * Languages LaChart ships. `code` is what we store (localStorage, user.language)
 * and the folder name under src/locales; `locale` is the BCP 47 tag handed to
 * Intl for dates and numbers.
 */
export const DEFAULT_LANGUAGE = 'en';

export const LANGUAGES = [
  { code: 'en', label: 'English', locale: 'en-US' },
  { code: 'pt-BR', label: 'Português (Brasil)', locale: 'pt-BR' },
  { code: 'de', label: 'Deutsch', locale: 'de-DE' },
  { code: 'es', label: 'Español', locale: 'es-ES' },
  { code: 'cs', label: 'Čeština', locale: 'cs-CZ' },
];

export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);

/**
 * Map any browser/device tag ("pt-PT", "de-AT", "es_419", "cs") onto a shipped
 * language, or null when we have nothing for it. Portuguese of any region gets
 * pt-BR: it is the only Portuguese we have and far better than English.
 */
export function matchLanguage(tag) {
  if (!tag || typeof tag !== 'string') return null;
  const normalized = tag.replace('_', '-').toLowerCase();
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === normalized);
  if (exact) return exact.code;
  const primary = normalized.split('-')[0];
  const byPrimary = LANGUAGES.find((l) => l.code.toLowerCase().split('-')[0] === primary);
  return byPrimary ? byPrimary.code : null;
}
