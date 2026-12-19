import { effectiveScheme, getThemePreference, isDarkReadyRoute, resolveScheme, setThemePreference } from './themeMode';

test('the preference wins, System follows the phone', () => {
  expect(resolveScheme('dark', false)).toBe('dark');
  expect(resolveScheme('light', true)).toBe('light');
  expect(resolveScheme('system', true)).toBe('dark');
  expect(resolveScheme('system', false)).toBe('light');
});

test('dark only on screens drawn for it', () => {
  expect(isDarkReadyRoute('/dashboard')).toBe(true);
  expect(isDarkReadyRoute('/dashboard/abc123')).toBe(true);
  expect(isDarkReadyRoute('/testing')).toBe(true);
  expect(isDarkReadyRoute('/training-calendar/abc')).toBe(true);
  expect(isDarkReadyRoute('/training-comparison/x')).toBe(false);
  expect(isDarkReadyRoute('/workout-execution')).toBe(false);
  expect(effectiveScheme('dark', false, '/dashboard')).toBe('dark');
  expect(effectiveScheme('dark', false, '/lactate-statistics')).toBe('light');
});

test('the preference is kept, and junk reads as System', () => {
  setThemePreference('dark');
  expect(getThemePreference()).toBe('dark');
  window.localStorage.setItem('lachart_theme_v1', 'purple');
  expect(getThemePreference()).toBe('system');
});
