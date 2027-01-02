/** What a saved lactate test may hold: values past these are typing mistakes, not measurements. */
export const MAX_LACTATE_MMOL = 30;
const EARLIEST_YEAR = 1980;

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const toNumber = (v) => Number(String(v).trim().replace(',', '.'));

export const isPlausibleLactate = (value) => {
  const n = toNumber(value);
  return Number.isFinite(n) && n >= 0 && n <= MAX_LACTATE_MMOL;
};

/** A day is allowed past today: the athlete's date can be ahead of this clock's. */
export function isPlausibleTestDate(value, now = Date.now()) {
  const date = new Date(value);
  return !Number.isNaN(date.getTime())
    && date.getUTCFullYear() >= EARLIEST_YEAR
    && date.getTime() <= now + 24 * 3600 * 1000;
}

/** "M:SS" with real seconds, or whole seconds as stored. "3.61" is neither. */
export function isReadablePace(value) {
  const raw = String(value).trim();
  const mmss = raw.match(/^(\d+):(\d{1,2})$/);
  if (mmss) return Number(mmss[2]) <= 59;
  return toNumber(raw) >= 60;
}

/**
 * The stages that cannot be saved as typed.
 * Rows without both a load and a lactate are not saved at all, so they pass.
 *
 * @returns {Array<{ index: number, field: 'power'|'lactate', value: string }>}
 */
export function stageEntryErrors(rows, { sport, inputMode }) {
  const paceTyped = (sport === 'run' || sport === 'swim') && inputMode === 'pace';
  const errors = [];
  (rows || []).forEach((row, index) => {
    if (!filled(row?.power) || !filled(row?.lactate)) return;
    if (paceTyped && !isReadablePace(row.power)) errors.push({ index, field: 'power', value: String(row.power) });
    if (!isPlausibleLactate(row.lactate)) errors.push({ index, field: 'lactate', value: String(row.lactate) });
  });
  return errors;
}
