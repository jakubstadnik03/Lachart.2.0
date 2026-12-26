/**
 * Names to offer under the title field of a finished session.
 *
 * Two kinds, and both are offered whatever the session is called now, a name
 * the athlete typed included:
 *  - from the training: what the laps show ("Bike LT2 5×8min"), else how long
 *    or how far it was ("Bike 2h13", "Run 12km");
 *  - from the name: names the athlete has used before. While they type, the
 *    ones that match what is typed; before that, the ones that share the set
 *    or a real word with this session.
 * The plan's name and the one the watch gave close the list.
 *
 * Suggested names are stored as titles, so they stay in English like the ones
 * in utils/workoutStructureTitle. Pure; tested in titleSuggestions.test.js.
 */
import { buildStructureTitle } from './workoutStructureTitle';
import { distinctiveTitleTokens, isGenericTitle } from './compareSimilarity';

const SPORT_NAME = { bike: 'Bike', run: 'Run', swim: 'Swim' };

/** Lower case, no accents, "5 × 8 min" and "5x8min" alike. */
export function foldTitle(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/×/g, 'x')
    .replace(/(\d)\s*x\s*(\d)/g, '$1x$2')
    .replace(/(\d)\s+(min|s|m|km|h)\b/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The sets in a name: "Bike LT2 5×8min + 3x30s" → ["5x8min", "3x30s"]. */
const setsIn = (title) => foldTitle(title).match(/\d+x\d+(?:[.,]\d+)?(?:min|km|m|s)?/g) || [];

/** "Bike 2h13", "Run 12km", "Swim 3200m" — for a session without a set. */
export function sizeTitle({ sport, categoryLabel = null, durationSec = 0, distanceM = 0 }) {
  const name = SPORT_NAME[sport];
  if (!name) return null;
  let size = null;
  if (sport === 'swim' && distanceM > 0) size = `${Math.round(distanceM / 100) * 100}m`;
  else if (sport === 'run' && distanceM >= 1000) size = `${Math.round(distanceM / 1000)}km`;
  else if (durationSec >= 60) {
    const min = Math.round(durationSec / 60);
    size = min < 60 ? `${min}min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
  }
  return size ? [name, categoryLabel, size].filter(Boolean).join(' ') : null;
}

/** How well a used name fits what is being typed; 0 is not at all. */
function typedScore(title, query) {
  const t = foldTitle(title);
  if (t.startsWith(query)) return 3;
  if (t.includes(` ${query}`)) return 2;
  return query.split(' ').every((w) => t.includes(w)) ? 1 : 0;
}

/**
 * @param {object} o
 * @param {'bike'|'run'|'swim'|null} o.sport null for anything else, which gets no name from its laps
 * @param {string} o.current what the field holds now — never offered back
 * @param {string|null} o.query what the athlete typed; null while the field is untouched
 * @param {Array<{ title: string, count?: number }>} o.used names used before, newest first
 * @returns {string[]}
 */
export function titleSuggestions({
  current = '', query = null, laps = [], sport = 'bike', categoryLabel = null,
  durationSec = 0, distanceM = 0, planTitle = null, originalTitle = null, used = [], max = 6,
}) {
  const structure = SPORT_NAME[sport] ? buildStructureTitle(laps, { sport }) : null;
  const training = structure
    ? [SPORT_NAME[sport], categoryLabel, structure].filter(Boolean).join(' ')
    : sizeTitle({ sport, categoryLabel, durationSec, distanceM });

  const names = (used || []).filter((u) => u?.title && !isGenericTitle(u.title));
  const typed = foldTitle(query);
  let byName;
  if (typed) {
    byName = names.map((u) => ({ ...u, score: typedScore(u.title, typed) }));
  } else {
    const sets = new Set(setsIn(structure));
    const words = new Set([current, originalTitle, planTitle, categoryLabel]
      .flatMap((x) => distinctiveTitleTokens(foldTitle(x))));
    byName = names.map((u) => ({
      ...u,
      score: (setsIn(u.title).some((x) => sets.has(x)) ? 4 : 0)
        + distinctiveTitleTokens(foldTitle(u.title)).filter((w) => words.has(w)).length,
    }));
  }
  // Equal fits keep the order they came in: the name used last comes first.
  byName = byName.filter((u) => u.score > 0).sort((a, b) => b.score - a.score).map((u) => u.title);

  const seen = new Set([foldTitle(current)]);
  const out = [];
  const add = (title, room = max) => {
    const clean = String(title || '').trim();
    const key = foldTitle(clean);
    if (!key || seen.has(key) || out.length >= room) return;
    seen.add(key);
    out.push(clean);
  };
  // What is typed is answered first; the plan and the watch keep a place.
  if (!typed) add(training);
  byName.forEach((x) => add(x, max - 2));
  add(training);
  add(planTitle);
  add(originalTitle);
  return out;
}
