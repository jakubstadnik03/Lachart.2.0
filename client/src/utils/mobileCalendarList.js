/**
 * Which days the phone calendar's list holds, and which one is being read.
 *
 * The header month follows the reader, but the list must not follow the header:
 * dropping the month above the reader moves everything under their thumb by a
 * month, which reads as the next month, and so on — one flick ran from
 * December to April. So a month reached by scrolling only adds days below.
 */
const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

export const monthKey = (d) => `${d.getFullYear()}-${d.getMonth()}`;

/**
 * The month the list starts with. `scrolled` is { start, month } left by the
 * last month change that came from scrolling; any other way of getting to a
 * month (arrows, picker, today) starts the list at that month.
 */
export function listStartFor(anchorDate, scrolled) {
  return scrolled && scrolled.month === monthKey(anchorDate) ? scrolled.start : monthStart(anchorDate);
}

/** Every day from `start` to the end of the month after the anchor's. */
export function listDays(start, anchorDate) {
  const end = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 2, 0);
  const days = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d);
  return days;
}

/**
 * The day under the sticky header: the last one whose top has reached it.
 * @param {Array<[string, number]>} tops [dayKey, top in the viewport]
 */
export function dayUnderHeader(tops, headerBottom, slack = 16) {
  let best = null;
  let bestTop = -Infinity;
  tops.forEach(([key, top]) => {
    if (top <= headerBottom + slack && top > bestTop) { best = key; bestTop = top; }
  });
  return best;
}
