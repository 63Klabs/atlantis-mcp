// Output for the agent-deploy kit (design.md Section 9, Requirement 5.5 and 5.6).
//
// Kit code never calls console.log. Every printed line passes through the mask function the
// bootstrap sets. Until mask.mjs exists, and in a process that has not set one, the mask is
// the identity.
//
// Streams: `line`, `kv`, and `refused` write to stdout. `warn` and `stop` write to stderr,
// and stderr receives nothing else.

/** Exit code for success. */
export const EXIT_OK = 0;
/** Exit code for a failed check (`STOP`). */
export const EXIT_STOP = 1;
/** Exit code for a refused or invalid call. */
export const EXIT_REFUSED = 2;
/** Exit code for a setup or environment error. */
export const EXIT_SETUP = 3;

const identity = (text) => text;

let maskFn = identity;
let exitFn = (code) => process.exit(code);

/**
 * Set the mask function. The bootstrap calls this once the masker exists. Passing `null`
 * (or anything that is not a function) restores the identity.
 *
 * @param {function(string): string|null} fn - Function that returns the masked text
 * @returns {void}
 * @example
 * setMask((text) => text.replaceAll('secret', '<redacted>'));
 */
export function setMask(fn) {
  maskFn = typeof fn === 'function' ? fn : identity;
}

/**
 * Replace the function the exit helpers call. Tests use this so a helper does not end the
 * Jest process. Passing a non-function restores `process.exit`.
 *
 * @param {function(number): void|null} fn - Function called with the exit code
 * @returns {void}
 */
export function setExitHandler(fn) {
  exitFn = typeof fn === 'function' ? fn : (code) => process.exit(code);
}

// >! Every write goes through the mask, so one place decides what may leave the process.
function emit(stream, text) {
  stream.write(`${maskFn(String(text))}\n`);
}

/**
 * Print one masked line to stdout.
 *
 * @param {string} text - The line, without a newline
 * @returns {void}
 * @example
 * line('idle');
 */
export function line(text) {
  emit(process.stdout, text);
}

/**
 * Print `WARN: <text>`, masked, to stderr.
 *
 * @param {string} text - The warning text
 * @returns {void}
 * @example
 * warn('stale lock removed'); // stderr: WARN: stale lock removed
 */
export function warn(text) {
  emit(process.stderr, `WARN: ${text}`);
}

/**
 * Print `STOP: <text>`, masked, to stderr. It does not exit; call an exit helper after it.
 *
 * @param {string} text - The reason, holding no value
 * @returns {void}
 * @example
 * stop('busy test'); // stderr: STOP: busy test
 */
export function stop(text) {
  emit(process.stderr, `STOP: ${text}`);
}

/**
 * Print `refused: <text>`, masked, to stdout. Callers pass the position and type of the
 * argument, never the argument.
 *
 * @param {string} text - For example `argument 2: sha`
 * @returns {void}
 * @example
 * refused('argument 2: sha'); // stdout: refused: argument 2: sha
 */
export function refused(text) {
  emit(process.stdout, `refused: ${text}`);
}

/**
 * Print `key=value` lines, masked, to stdout, one per own property in insertion order.
 * A value that is not a string is converted with `String()`; `undefined` and `null` print
 * as an empty value.
 *
 * @param {Object.<string, *>} obj - The fields to print
 * @returns {void}
 * @example
 * kv({ stage: 'test', status: 'idle' }); // stdout: stage=test, then status=idle
 */
export function kv(obj) {
  for (const [key, value] of Object.entries(obj)) {
    emit(process.stdout, `${key}=${value === undefined || value === null ? '' : value}`);
  }
}

/**
 * Exit with code 0 (success).
 *
 * @returns {void}
 */
export function exitOk() {
  exitFn(EXIT_OK);
}

/**
 * Exit with code 1 (a failed check; print `STOP` first).
 *
 * @returns {void}
 */
export function exitStop() {
  exitFn(EXIT_STOP);
}

/**
 * Exit with code 2 (a refused or invalid call).
 *
 * @returns {void}
 */
export function exitRefused() {
  exitFn(EXIT_REFUSED);
}

/**
 * Exit with code 3 (a setup or environment error).
 *
 * @returns {void}
 */
export function exitSetup() {
  exitFn(EXIT_SETUP);
}
