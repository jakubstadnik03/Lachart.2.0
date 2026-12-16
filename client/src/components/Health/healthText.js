/**
 * The injury catalogue and the stage gate are written on the server, in
 * English. Fixed lines are looked up in the content dictionary; lines with a
 * number in them are matched here. Anything unknown stays in English, so a new
 * server text never disappears.
 */
import tc from '../../i18n/content';
import { getFixedT, getLanguage } from '../../i18n';

const tr = getFixedT('health');

const PATTERNS = [
  [/^(\d+) consecutive pain-free days$/, (m) => tr('g.painFree', { n: m[1] })],
  [/^(\d+) consecutive symptom-free days$/, (m) => tr('g.symptomFree', { n: m[1] })],
  [/^(.+) at or below (\S+) for (\d+) days$/, (m) => tr('g.atMost', { what: tc(m[1]), x: m[2], n: m[3] })],
  [/^(.+) at or above (\S+) for (\d+) days$/, (m) => tr('g.atLeast', { what: tc(m[1]), x: m[2], n: m[3] })],
  [/^Cleared ([\d.]+)% of pre-injury speed$/, (m) => tr('g.speed', { n: m[1] })],
  [/^Training at ([\d.]+)% of pre-injury volume$/, (m) => tr('g.volume', { n: m[1] })],
  [/^(\d+) min continuous running$/, (m) => tr('g.contRun', { n: m[1] })],
  [/^Resting HR within (\d+) bpm of baseline$/, (m) => tr('g.rhr', { n: m[1] })],
  [/^(\d+) h fever-free$/, (m) => tr('g.feverFree', { n: m[1] })],
  [/^Pain (\d+)\/10 during training$/, (m) => tr('g.painTraining', { n: m[1] })],
  [/^No check-in for (\d+) days$/, (m) => tr('g.noCheckIn', { n: m[1] })],
  [/^Resting HR up (\d+) bpm$/, (m) => tr('g.rhrUp', { n: m[1] })],
  [/^(\d+)% over this week's ceiling$/, (m) => tr('g.overCap', { n: m[1] })],
  [/^(\d+) session\(s\) over the weekly count$/, (m) => tr('g.overCount', { n: m[1] })],
];

export default function healthText(text) {
  if (typeof text !== 'string' || getLanguage() === 'en') return text;
  const fixed = tc(text);
  if (fixed !== text) return fixed;
  for (const [re, build] of PATTERNS) {
    const m = text.match(re);
    if (m) return build(m);
  }
  return text;
}
