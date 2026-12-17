import fs from 'fs';
import path from 'path';
import data from './notificationTexts.json';
import { translateNotification, translateNotificationText as t } from './notificationTranslate';

const LANGS = ['cs', 'de', 'es', 'pt-BR'];
const slots = (s) => [...new Set(s.match(/\{\{\w+\}\}/g) || [])].sort().join();

test('every text has all languages, with the parts that vary', () => {
  Object.entries(data.texts).forEach(([en, byLang]) => LANGS.forEach((l) => {
    expect(byLang[l]).toBeTruthy();
    expect(`${en}: ${slots(byLang[l])}`).toBe(`${en}: ${slots(en)}`);
  }));
});

test('the server carries the same texts and the same logic', () => {
  const server = path.resolve(__dirname, '../../../server');
  const read = (p) => fs.readFileSync(p, 'utf8');
  expect(read(`${server}/data/notificationTexts.json`)).toBe(read(path.join(__dirname, 'notificationTexts.json')));
  const body = (s) => s.slice(s.indexOf('const NUMBERS'), s.indexOf('/** The language somebody') > 0 ? s.indexOf('/** The language somebody') : s.indexOf('export {')).trim();
  expect(body(read(`${server}/utils/notificationTranslate.js`))).toBe(body(read(path.join(__dirname, 'notificationTranslate.js'))));
});

test('the Strava list from the app', () => {
  expect(t('Ride · 119.1 km · Tap to add lactate', 'cs')).toBe('Jízda · 119.1 km · Klepnutím přidáte laktát');
  expect(t('New run synced', 'de')).toBe('Synchronisiert: Lauf');
  expect(t('2 new activities imported from Strava.', 'cs')).toBe('Z Stravy se načetly 2 nové aktivity.'.replace('Z S', 'Ze S'));
  expect(t('5 new activities imported from Garmin.', 'cs')).toBe('Z Garminu se načetlo 5 nových aktivit.');
});

test('what a person wrote stays as they wrote it', () => {
  expect(t('Morning Ride', 'cs')).toBe('Morning Ride');
  const n = { type: 'training_comment', title: 'Jana commented on "Morning Run"', body: 'Weekly review' };
  expect(translateNotification(n, 'cs')).toEqual({ ...n, title: 'Jana: komentář k „Morning Run“' });
});

test('dates, races and optional parts', () => {
  expect(t('Coach added Livigno Trail (12 Dec)', 'de')).toMatch(/^Coach hat Livigno Trail hinzugefügt \(12\. Dez\.?\)$/);
  expect(t('In 3 days: Livigno — Form -4, target CTL 165 (yours 167)', 'cs')).toBe('Za 3 dny: Livigno, forma -4, cílové CTL 165 (vaše 167)');
  expect(t('In 14 days: Livigno', 'pt-BR')).toBe('Em 14 dias: Livigno');
  const f = { type: 'race_feedback', title: 'Race reflection', body: 'Jana — Livigno: 1:42:10, RPE 8/10, felt good 👍 · “felt OK 😐”' };
  expect(translateNotification(f, 'es').body).toBe('Jana — Livigno: 1:42:10, RPE 8/10, sensación: buena 👍 · “felt OK 😐”');
});

test('English and unknown languages are left alone', () => {
  const n = { title: 'Weekly summary', body: 'x' };
  expect(translateNotification(n, 'en')).toBe(n);
  expect(t('Weekly summary', 'fr')).toBe('Weekly summary');
});
