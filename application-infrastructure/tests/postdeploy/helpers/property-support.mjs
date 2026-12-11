/**
 * Shared support for the property suites that run real post-deploy scripts.
 *
 * Validates: 0-0-8-revive-postdeploy-tests Requirements 4.7, 3.6
 */
import fc from 'fast-check';

/** Largest run count for a property that spawns a process (workspace test rules). */
export const MAX_SPAWNING_RUNS = 10;

/**
 * Names that a generated directory or file name must not use, because the scripts or the
 * static site already use them under `docs/` (for example `css` is written by script 03 and
 * `rate-limits` is a page under the static site's `public/docs/`).
 */
export const RESERVED_NAMES = Object.freeze(['css', 'api', 'rate-limits', 'deployment', 'maintainer']);

/**
 * Options for a property that spawns a process.
 *
 * Sets `seed` when `FC_SEED` is set in the Jest process, so a failure that fast-check reports
 * with its seed can be replayed. `FC_SEED` is not read by any child process.
 *
 * @param {number} numRuns - Number of runs, at most MAX_SPAWNING_RUNS
 * @returns {{numRuns: number, seed?: number}} Options for fc.assert
 * @throws {Error} If numRuns is above MAX_SPAWNING_RUNS
 * @example
 * fc.assert(fc.property(arb, fn), spawningOptions(10));
 */
export function spawningOptions(numRuns) {
  if (!Number.isInteger(numRuns) || numRuns < 1 || numRuns > MAX_SPAWNING_RUNS) {
    throw new Error(`property-support: numRuns must be 1 to ${MAX_SPAWNING_RUNS}`);
  }
  const options = { numRuns };
  if (process.env.FC_SEED) {
    options.seed = Number(process.env.FC_SEED);
  }
  return options;
}

// >! Safe alphabet: script 03 passes directory names and titles into sed replacement text,
// >! so generated names are lowercase letters, digits, and inner hyphens only.
const SAFE_NAME = /^[a-z][a-z0-9-]{0,8}[a-z0-9]$/;

/**
 * Arbitrary for a safe directory or file base name that is not in RESERVED_NAMES.
 *
 * @param {string[]} [extraReserved] - More names to exclude
 * @returns {fc.Arbitrary<string>} Arbitrary of names
 */
export function safeNameArb(extraReserved = []) {
  const reserved = new Set([...RESERVED_NAMES, ...extraReserved]);
  return fc.stringMatching(SAFE_NAME).filter((name) => !reserved.has(name) && !name.includes('--'));
}

/**
 * Arbitrary for 1 to `maxCount` unique safe names.
 *
 * @param {number} maxCount - Largest array length
 * @param {string[]} [extraReserved] - More names to exclude
 * @returns {fc.Arbitrary<string[]>} Arbitrary of unique names
 */
export function uniqueNamesArb(maxCount, extraReserved = []) {
  return fc.uniqueArray(safeNameArb(extraReserved), { minLength: 1, maxLength: maxCount });
}
