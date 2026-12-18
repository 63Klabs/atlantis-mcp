// Time parsing and formatting for the agent-deploy kit (design.md Section 3).
//
// All date arithmetic runs here, in Node, so the kit needs no GNU `date -d` (Requirement 1.6).

const EPOCH_MS_PATTERN = /^[0-9]{13}$/;
const ISO_PATTERN = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:Z|\+00:00)$/;

/** Pattern of a Run ID, for example `20261216t101500z`. */
export const RUN_ID_PATTERN = /^\d{8}t\d{6}z$/;

/**
 * Parse a time argument to epoch milliseconds. Accepts 13 digits of epoch milliseconds, or
 * `YYYY-MM-DDTHH:MM:SS` followed by `Z` or `+00:00`. The date must exist on the calendar
 * (no month 13, no 30 February, no hour 24, no second 60).
 *
 * @param {string} text - The time text
 * @returns {number|null} Epoch milliseconds, or `null` when the text is not one of the two forms
 * @example
 * parseTime('2026-12-16T10:15:00Z');      // 1797416100000
 * parseTime('2026-12-16T10:15:00+00:00'); // 1797416100000
 * parseTime('1797416100000');             // 1797416100000
 * parseTime('2026-13-01T00:00:00Z');      // null
 */
export function parseTime(text) {
  if (typeof text !== 'string') {
    return null;
  }
  if (EPOCH_MS_PATTERN.test(text)) {
    return Number(text);
  }
  const match = ISO_PATTERN.exec(text);
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  // >! Date.UTC rolls an impossible date over (31 February becomes 3 March). Reading the parts
  // >! back and comparing them refuses every date that is not on the calendar.
  const check = new Date(ms);
  if (
    Number.isNaN(ms) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return ms;
}

/**
 * Format epoch milliseconds as UTC `YYYY-MM-DDTHH:MM:SSZ`. Milliseconds are dropped.
 *
 * @param {number} ms - Epoch milliseconds
 * @returns {string} The UTC time
 * @throws {RangeError} When `ms` is not a finite time value
 * @example
 * formatUtc(1797416100000); // '2026-12-16T10:15:00Z'
 */
export function formatUtc(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) {
    throw new RangeError('time value is not finite');
  }
  // toISOString throws RangeError for a value outside the Date range.
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

/**
 * Build a Run ID, `YYYYMMDDtHHMMSSz`, from epoch milliseconds.
 *
 * @param {number} [ms=Date.now()] - Epoch milliseconds
 * @returns {string} The Run ID
 * @throws {RangeError} When `ms` is not a finite time value
 * @example
 * makeRunId(1797416100000); // '20261216t101500z'
 */
export function makeRunId(ms = Date.now()) {
  return formatUtc(ms).replace(/[-:]/g, '').replace('T', 't').replace('Z', 'z');
}
