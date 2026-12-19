import { resolveThemeColor, resolveThemeColors } from './themeColors';

beforeEach(() => {
  document.documentElement.style.setProperty('--lc-text-400', '#737A89');
  document.documentElement.style.setProperty('--lc-glass-rgb', '28,31,40');
});

test('tokens become colours, everything else is left alone', () => {
  expect(resolveThemeColor('var(--lc-text-400)')).toBe('#737A89');
  expect(resolveThemeColor('rgba(var(--lc-glass-rgb),.7)')).toBe('rgba(28,31,40,.7)');
  expect(resolveThemeColor('#ff0000')).toBe('#ff0000');
  const fmt = (v) => v;
  const out = resolveThemeColors({ axisLabel: { color: 'var(--lc-text-400)', formatter: fmt }, data: [1, 2], when: new Date(0) });
  expect(out.axisLabel.color).toBe('#737A89');
  expect(out.axisLabel.formatter).toBe(fmt);
  expect(out.data).toEqual([1, 2]);
  expect(out.when).toBeInstanceOf(Date);
});
