'use strict';

/**
 * The names an athlete has given their sessions, for the suggestions under the
 * title field. Each provider keeps the name in its own field, so the pipeline
 * is built per collection and the answers are merged here: the same name used
 * on a Strava ride and a Garmin one is one entry.
 */

/** Where each collection keeps the owner, the day and the name (first wins). */
const TITLE_SOURCES = {
  strava: { owner: 'userId', day: 'startDate', names: ['titleManual', 'name'] },
  garmin: { owner: 'userId', day: 'startDate', names: ['titleManual', 'name'] },
  watch: { owner: 'userId', day: 'startDate', names: ['titleManual', 'name'] },
  fit: { owner: 'athleteId', day: 'timestamp', names: ['titleManual', 'titleAuto'] },
  regular: { owner: 'athleteId', day: 'date', names: ['title'] },
};

function usedTitlesPipeline(source, ownerMatch, sportMatch = null, limit = 300) {
  const { owner, day, names } = TITLE_SOURCES[source];
  const match = { [owner]: ownerMatch };
  if (sportMatch) match.sport = sportMatch;
  return [
    { $match: match },
    { $project: { day: `$${day}`, title: names.reduceRight((rest, f) => ({ $ifNull: [`$${f}`, rest] }), null) } },
    { $match: { title: { $type: 'string', $ne: '' } } },
    { $group: { _id: '$title', count: { $sum: 1 }, last: { $max: '$day' } } },
    { $sort: { last: -1 } },
    { $limit: limit },
  ];
}

/** @returns {Array<{ title: string, count: number, last: string|null }>} newest first */
function mergeUsedTitles(lists, limit = 300) {
  const byKey = new Map();
  for (const row of (lists || []).flat()) {
    const title = String(row?._id || '').trim();
    if (!title) continue;
    const at = row.last ? new Date(row.last).getTime() : NaN;
    const last = Number.isFinite(at) ? at : 0;
    const key = title.toLowerCase();
    const seen = byKey.get(key);
    if (!seen) { byKey.set(key, { title, count: row.count || 1, last }); continue; }
    seen.count += row.count || 1;
    // The spelling used last is the one to offer.
    if (last > seen.last) { seen.last = last; seen.title = title; }
  }
  return [...byKey.values()]
    .sort((a, b) => b.last - a.last)
    .slice(0, limit)
    .map((r) => ({ ...r, last: r.last ? new Date(r.last).toISOString() : null }));
}

module.exports = { usedTitlesPipeline, mergeUsedTitles };
