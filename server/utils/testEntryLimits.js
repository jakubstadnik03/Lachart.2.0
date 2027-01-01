'use strict';

/** Mirrors client/src/utils/testEntryLimits.js, for app versions without the form check. */
const MAX_LACTATE_MMOL = 30;
const EARLIEST_YEAR = 1980;

/** @returns {string|null} why this new test cannot be saved */
function testEntryError(test, now = Date.now()) {
  if (test?.date) {
    const date = new Date(test.date);
    if (!Number.isNaN(date.getTime())
        && (date.getUTCFullYear() < EARLIEST_YEAR || date.getTime() > now + 24 * 3600 * 1000)) {
      return 'The test date is not valid. Check the year.';
    }
  }
  const results = Array.isArray(test?.results) ? test.results : [];
  const index = results.findIndex((r) => Number(r?.lactate) > MAX_LACTATE_MMOL);
  if (index >= 0) return `Lactate in stage ${index + 1} is above ${MAX_LACTATE_MMOL} mmol/L. Check the value.`;
  return null;
}

module.exports = { testEntryError, MAX_LACTATE_MMOL };
