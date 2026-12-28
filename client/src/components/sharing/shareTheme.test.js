/* eslint-disable testing-library/render-result-naming-convention -- a string of SVG, not a rendered tree */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shareAccent, sharePalette } from './shareTheme';
import SharePaletteProvider from './SharePaletteProvider';
import { WEEKLY_STORIES, SAMPLE_WEEK } from './templates/WeeklySummaryStories';
import { toWeek } from './weeklySummaryToWeek';

describe('shareAccent', () => {
  it('passes a real colour through', () => {
    expect(shareAccent('#FC4C02', 'dark')).toBe('#FC4C02');
  });

  it('gives way to the theme for anything only the page could resolve', () => {
    for (const theme of ['dark', 'light']) {
      for (const bad of ['var(--lc-brand-ink)', 'currentColor', '', null, undefined]) {
        expect(shareAccent(bad, theme)).toBe(sharePalette(theme).accent);
      }
    }
  });
});

describe('the weekly cards', () => {
  it.each(WEEKLY_STORIES.map((s) => [s.id, s.Comp]))('%s paints no colour a standalone image cannot resolve', (id, Comp) => {
    for (const theme of ['dark', 'light']) {
      const markup = renderToStaticMarkup(
        <SharePaletteProvider theme={theme}>
          <Comp week={SAMPLE_WEEK} theme={theme} accent={shareAccent('var(--lc-brand-ink)', theme)} />
        </SharePaletteProvider>,
      );
      expect(markup).not.toMatch(/var\(|undefined|NaN/);
      expect(markup).toContain(sharePalette(theme).accent);
    }
  });

  it('names both months of a week that crosses into the next', () => {
    const range = (monday, sunday) => toWeek({ monday, sunday, activities: [], tests: [] }).rangeShort;
    expect(range('2026-12-28T00:00:00', '2027-01-03T00:00:00')).toMatch(/28.*(Jan|1\.).*3|28.*3.*(Jan|1\.)/);
    expect(range('2026-12-14T00:00:00', '2026-12-20T00:00:00')).toMatch(/14 – 20$/);
  });

  it('names the week that was on screen', () => {
    const { Comp } = WEEKLY_STORIES[0];
    const markup = renderToStaticMarkup(
      <SharePaletteProvider theme="dark"><Comp week={{ ...SAMPLE_WEEK, title: 'Last week' }} /></SharePaletteProvider>,
    );
    expect(markup).toContain('Last week');
  });
});
