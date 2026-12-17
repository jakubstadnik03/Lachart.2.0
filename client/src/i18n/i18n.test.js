import i18n, {
  translate, setLanguage, getLanguage, detectLanguage, matchLanguage,
  setAutoLanguage, getLanguagePreference, __resetI18nForTests, __addResources, STORAGE_KEY,
} from './index';
import { formatDate, formatNumber, getLocale } from './format';

const cs = {
  common: {
    actions: { save: 'Uložit' },
    time: { days_one: '{{count}} den', days_few: '{{count}} dny', days_other: '{{count}} dní' },
  },
};

beforeEach(() => {
  __resetI18nForTests();
  localStorage.clear();
});

describe('translate', () => {
  test('English by default, with namespace prefix and bound namespace', () => {
    expect(i18n.t('actions.save')).toBe('Save');
    expect(translate('common:actions.save')).toBe('Save');
    expect(translate('actions.cancel', null, 'common')).toBe('Cancel');
  });

  test('interpolates and pluralises', () => {
    expect(i18n.t('time.days', { count: 1 })).toBe('1 day');
    expect(i18n.t('time.days', { count: 5 })).toBe('5 days');
  });

  test('a key missing in the active language falls back to English', async () => {
    __addResources('cs', cs);
    await setLanguage('cs');
    expect(getLanguage()).toBe('cs');
    expect(i18n.t('actions.save')).toBe('Uložit');
    expect(i18n.t('actions.cancel')).toBe('Cancel');
  });

  test('Czech uses its own plural categories', async () => {
    __addResources('cs', cs);
    await setLanguage('cs');
    expect(i18n.t('time.days', { count: 1 })).toBe('1 den');
    expect(i18n.t('time.days', { count: 3 })).toBe('3 dny');
    expect(i18n.t('time.days', { count: 8 })).toBe('8 dní');
  });

  test('a key missing everywhere returns defaultValue, else the key', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(i18n.t('nope.missing', { defaultValue: 'Fallback' })).toBe('Fallback');
    expect(i18n.t('nope.other')).toBe('nope.other');
    warn.mockRestore();
  });
});

describe('language choice', () => {
  test('matches regional variants onto shipped languages', () => {
    expect(matchLanguage('pt-PT')).toBe('pt-BR');
    expect(matchLanguage('pt_BR')).toBe('pt-BR');
    expect(matchLanguage('de-AT')).toBe('de');
    expect(matchLanguage('es-419')).toBe('es');
    expect(matchLanguage('fr-FR')).toBeNull();
  });

  test('a stored choice beats the browser language', () => {
    localStorage.setItem(STORAGE_KEY, 'de');
    expect(detectLanguage()).toEqual({ code: 'de', explicit: true });
  });

  test('automatic is the default and can be picked again', async () => {
    expect(getLanguagePreference()).toBe('auto');
    __addResources('cs', cs);
    await setLanguage('cs');
    expect(getLanguagePreference()).toBe('cs');
    await setAutoLanguage(); // jsdom reports en-US
    expect(getLanguagePreference()).toBe('auto');
    expect(getLanguage()).toBe('en');
    expect(detectLanguage()).toEqual({ code: 'en', explicit: false });
  });

  test('setLanguage persists and an unknown code stays on English', async () => {
    __addResources('cs', cs);
    await setLanguage('cs');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('cs');
    await setLanguage('xx');
    expect(getLanguage()).toBe('en');
  });
});

describe('format', () => {
  test('English keeps the locale the call site used; other languages use their own', async () => {
    expect(getLocale('en-GB')).toBe('en-GB');
    __addResources('cs', cs);
    await setLanguage('cs');
    expect(getLocale('en-GB')).toBe('cs-CZ');
  });

  test('formatDate and formatNumber never throw on bad input', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate('not a date')).toBe('');
    expect(formatNumber('abc')).toBe('');
    expect(formatNumber(1234.5, { maximumFractionDigits: 1 })).toBe('1,234.5');
  });
});
