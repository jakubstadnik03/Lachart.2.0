'use strict';

const ARCHIVE_STEP_SEC = 5;

const numbers = (values) => values.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);

/**
 * One sample per `stepSec` of a { channel: [...] } trace, for the archive.
 *
 * Effort channels are averaged over the window, so a 20-minute average reads
 * the same as in the original; peaks shorter than a window are smoothed out.
 * Cumulative channels and position take the window's first sample instead,
 * because the average of two places is not where the athlete was.
 */
function thinStreams(streams, stepSec = ARCHIVE_STEP_SEC) {
  const series = {};
  for (const [key, value] of Object.entries(streams || {})) {
    const arr = Array.isArray(value) ? value : value?.data;
    if (Array.isArray(arr)) series[key] = arr;
  }
  const time = series.time;
  if (!time?.length) return series;

  const windows = [];
  let current = null;
  time.forEach((t, i) => {
    if (!Number.isFinite(t)) return;
    const slot = Math.floor(t / stepSec);
    if (!current || current.slot !== slot) {
      current = { slot, rows: [] };
      windows.push(current);
    }
    current.rows.push(i);
  });

  const FIRST = new Set(['time', 'distance', 'latlng', 'moving']);
  const out = {};
  for (const [key, arr] of Object.entries(series)) {
    out[key] = windows.map(({ rows }) => {
      if (FIRST.has(key)) return rows.map((i) => arr[i]).find((v) => v !== null && v !== undefined) ?? null;
      const vals = numbers(rows.map((i) => arr[i]));
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    });
  }
  return out;
}

module.exports = { thinStreams, ARCHIVE_STEP_SEC };
