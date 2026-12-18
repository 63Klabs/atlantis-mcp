// Run state for the agent-deploy kit (design.md Section 10, Requirements 5.7 and 12).
//
// Layout under the project root:
//   .agent-run/                 0700, must be git-ignored before anything is created
//     current                   0600, the current Run ID (one line)
//     <run-id>/                 0700
//       state.json              0600, { runId, specDir, kitVersion, startedAt, values }
//
// `values` holds only the keys of STATE_KEY_TYPES, each checked against its argument pattern.
// That check is how "no Identifier and no Secret in state.json" is enforced (Requirement 12.3).
import {
  chmodSync, closeSync, constants, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, writeSync
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { validateArg } from './args.mjs';
import { isIgnoredByGit } from './stagefile.mjs';
import { RUN_ID_PATTERN, formatUtc, makeRunId } from './time.mjs';
import { warn } from './output.mjs';

/** Name of the Run state root, relative to the project root. */
export const RUN_ROOT_NAME = '.agent-run';

/** Exit code a {@link StateError} carries when the call itself failed a check (`STOP`). */
const EXIT_STOP = 1;
/** Exit code a {@link StateError} carries when the call was refused. */
const EXIT_REFUSED = 2;
/** Exit code a {@link StateError} carries for a setup or environment error. */
const EXIT_SETUP = 3;

/**
 * Argument type each state key checks its value against. A key is `<base>` or `<base>:<stage>`;
 * a `true` flag means the key carries a Stage name.
 *
 * @type {Object.<string, {type: string, perStage: boolean}>}
 */
export const STATE_KEY_TYPES = Object.freeze({
  execId: Object.freeze({ type: 'execId', perStage: true }),
  execStart: Object.freeze({ type: 'time', perStage: true }),
  commitSha: Object.freeze({ type: 'sha', perStage: false }),
  deploymentId: Object.freeze({ type: 'deploymentId', perStage: true }),
  first5xx: Object.freeze({ type: 'time', perStage: true }),
  pushedSha: Object.freeze({ type: 'sha', perStage: true })
});

const STAGE_NAME = /^[a-z][a-z0-9-]{0,30}$/;
const KIT_VERSION = /^\d+\.\d+\.\d+$/;
const NO_RUN_TEXT = 'no run (run local run-start)';

/**
 * A Run state check failed. `message` is the text for `STOP: <message>` and never holds a
 * value from a Stage file, a Secret, or an argument.
 */
export class StateError extends Error {
  /**
   * @param {string} message - The text that follows `STOP: `
   * @param {number} [exitCode=1] - 1 for a failed check, 2 for a refused call, 3 for a setup error
   */
  constructor(message, exitCode = EXIT_STOP) {
    super(message);
    this.name = 'StateError';
    this.exitCode = exitCode;
  }
}

function hasGroupOrOtherBits(mode) {
  return (mode & 0o077) !== 0;
}

// >! Write to a new file created with O_EXCL and mode 0600, then rename over the target. A reader
// >! never sees a partial file, and the file is never wider than 0600, even for an instant.
function writePrivateFile(path, text) {
  const temp = `${path}.${process.pid}.tmp`;
  rmSync(temp, { force: true });
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}

/**
 * Absolute path of the Run state root (`.agent-run/`) of a project. Creates nothing.
 *
 * @param {string} projectRoot - The project root
 * @returns {string} The path
 * @example
 * runRootPath('/work/project'); // '/work/project/.agent-run'
 */
export function runRootPath(projectRoot) {
  return join(projectRoot, RUN_ROOT_NAME);
}

/**
 * Create `.agent-run/` at mode 0700 if it does not exist, after `git check-ignore` confirms it
 * is ignored (Requirement 12.1). An existing directory is checked and set to 0700.
 *
 * @param {string} projectRoot - The project root, a git repository
 * @returns {string} The path of `.agent-run/`
 * @throws {StateError} When git does not ignore `.agent-run/` (exit 3), or the path is a
 *   symbolic link or not a directory (exit 3)
 * @example
 * const root = ensureRunRoot(process.env.AD_PROJECT_ROOT);
 */
export function ensureRunRoot(projectRoot) {
  // >! Nothing is created until git confirms the directory is ignored, so a missing ignore rule
  // >! can never lead to Run state (IDs, request logs) being committed.
  if (!isIgnoredByGit(projectRoot, `${RUN_ROOT_NAME}/`)) {
    throw new StateError(`${RUN_ROOT_NAME}/ is not ignored by git`, EXIT_SETUP);
  }
  const root = runRootPath(projectRoot);
  let stat = null;
  try {
    stat = lstatSync(root);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new StateError(`${RUN_ROOT_NAME}/ cannot be read`, EXIT_SETUP);
    }
  }
  if (stat === null) {
    mkdirSync(root, { mode: 0o700 });
  } else if (!stat.isDirectory()) {
    // >! lstat does not follow links: a symlink in place of the directory is refused.
    throw new StateError(`${RUN_ROOT_NAME}/ is not a directory`, EXIT_SETUP);
  }
  // mkdir's mode is reduced by the umask and an older directory may be wider: set it explicitly.
  chmodSync(root, 0o700);
  return root;
}

/**
 * Read the current Run ID from `.agent-run/current`.
 *
 * @param {string} projectRoot - The project root
 * @returns {string|null} The Run ID, or `null` when there is no current Run (no file, or a
 *   file that does not hold a Run ID)
 * @example
 * currentRunId('/work/project'); // '20261216t101500z'
 */
export function currentRunId(projectRoot) {
  try {
    const text = readFileSync(join(runRootPath(projectRoot), 'current'), 'utf8').trim();
    return RUN_ID_PATTERN.test(text) ? text : null;
  } catch {
    return null;
  }
}

/**
 * Path of the directory of the current Run. Creates nothing.
 *
 * @param {string} projectRoot - The project root
 * @returns {string} `.agent-run/<run-id>`
 * @throws {StateError} `no run (run local run-start)` when there is no current Run
 * @example
 * const dir = currentRunDir('/work/project');
 */
export function currentRunDir(projectRoot) {
  const runId = currentRunId(projectRoot);
  if (runId === null) {
    throw new StateError(NO_RUN_TEXT);
  }
  return join(runRootPath(projectRoot), runId);
}

/**
 * Create a Run: `.agent-run/<run-id>/` at 0700, `state.json` at 0600, and `current`.
 *
 * @param {string} projectRoot - The project root
 * @param {string} specDir - The spec directory (the real path from the `specDir` validator, or a
 *   path relative to the project root). Stored relative to the project root
 * @param {Object} options - Options
 * @param {string} options.kitVersion - The Kit version, `major.minor.patch`
 * @param {number} [options.now=Date.now()] - Epoch milliseconds, for the Run ID and `startedAt`
 * @returns {{runId: string, dir: string}} The new Run ID and its directory
 * @throws {StateError} When `.agent-run/` is not ignored (exit 3), the spec directory is outside
 *   the project (exit 2), the Kit version is malformed (exit 3), or a Run with this ID exists
 *   because two Runs started in the same second (exit 1)
 * @example
 * const { runId } = startRun('/work/project', '.kiro/specs/0-0-8-x', { kitVersion: '1.0.0' });
 */
export function startRun(projectRoot, specDir, { kitVersion, now = Date.now() } = {}) {
  if (typeof kitVersion !== 'string' || !KIT_VERSION.test(kitVersion)) {
    throw new StateError('kit version is malformed', EXIT_SETUP);
  }
  const rootReal = realpathSync(projectRoot);
  const specRelative = relative(rootReal, resolve(rootReal, String(specDir)));
  if (specRelative === '' || specRelative === '..' || specRelative.startsWith(`..${sep}`) || isAbsolute(specRelative)) {
    throw new StateError('spec directory is outside the project', EXIT_REFUSED);
  }
  const root = ensureRunRoot(projectRoot);
  const runId = makeRunId(now);
  const dir = join(root, runId);
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new StateError('a run with this id exists (wait one second)');
    }
    throw error;
  }
  chmodSync(dir, 0o700);
  const state = {
    runId,
    specDir: specRelative.split(sep).join('/'),
    kitVersion,
    startedAt: formatUtc(now),
    values: {}
  };
  writePrivateFile(join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
  writePrivateFile(join(root, 'current'), `${runId}\n`);
  return { runId, dir };
}

/**
 * Check a state key against the allowlist and return the argument type its value must match.
 *
 * @param {string} key - `execId:<stage>`, `execStart:<stage>`, `commitSha`, `deploymentId:<stage>`,
 *   `first5xx:<stage>`, or `pushedSha:<stage>`
 * @param {Object} [options] - Options
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names. When given, `<stage>`
 *   must be one of them; otherwise it must look like a Stage name
 * @returns {string} The argument type of the value (`execId`, `time`, `sha`, or `deploymentId`)
 * @throws {StateError} `state key not allowed` (exit 2) for any other key
 * @example
 * stateKeyType('execId:test'); // 'execId'
 */
export function stateKeyType(key, { stages } = {}) {
  if (typeof key !== 'string') {
    throw new StateError('state key not allowed', EXIT_REFUSED);
  }
  const colon = key.indexOf(':');
  const base = colon === -1 ? key : key.slice(0, colon);
  // >! Object.hasOwn: a key such as `__proto__` or `constructor` is not on the allowlist.
  if (!Object.hasOwn(STATE_KEY_TYPES, base)) {
    throw new StateError('state key not allowed', EXIT_REFUSED);
  }
  const { type, perStage } = STATE_KEY_TYPES[base];
  if (!perStage) {
    if (colon !== -1) {
      throw new StateError('state key not allowed', EXIT_REFUSED);
    }
    return type;
  }
  const stage = colon === -1 ? '' : key.slice(colon + 1);
  const known = stages === undefined ? STAGE_NAME.test(stage) : new Set(stages).has(stage);
  if (!known) {
    throw new StateError('state key not allowed', EXIT_REFUSED);
  }
  return type;
}

/**
 * Check a value for a state key and return the text to store. A `time` value is stored as UTC
 * `YYYY-MM-DDTHH:MM:SSZ`. The refusal never holds the value.
 *
 * @param {string} key - A state key
 * @param {string} value - The value text
 * @param {Object} [options] - Options passed to {@link stateKeyType}
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names
 * @returns {string} The text to store
 * @throws {StateError} `state key not allowed` or `state value for <key> is not valid` (exit 2)
 * @example
 * normalizeStateValue('execStart:test', '2026-12-16T10:15:00+00:00'); // '2026-12-16T10:15:00Z'
 */
export function normalizeStateValue(key, value, options = {}) {
  const type = stateKeyType(key, options);
  const result = validateArg(type, value);
  if (!result.ok) {
    throw new StateError(`state value for ${key} is not valid`, EXIT_REFUSED);
  }
  return type === 'time' ? formatUtc(result.value) : String(result.value);
}

function readRunStateFile(projectRoot) {
  const dir = currentRunDir(projectRoot);
  const path = join(dir, 'state.json');
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    throw new StateError('run state is missing (run local run-start)');
  }
  // >! Run state is private: a wider mode means someone else may have read or edited it.
  if (!stat.isFile() || hasGroupOrOtherBits(stat.mode) || hasGroupOrOtherBits(lstatSync(dir).mode)) {
    throw new StateError('run state mode allows group or other access', EXIT_SETUP);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new StateError('run state is not valid JSON', EXIT_SETUP);
  }
  const values = parsed?.values;
  if (parsed === null || typeof parsed !== 'object' || values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw new StateError('run state is not valid', EXIT_SETUP);
  }
  return { path, state: parsed };
}

/**
 * Read the current Run's `state.json`. Every stored key and value is checked again against the
 * allowlist, so a hand-edited file cannot carry anything else into an operation.
 *
 * @param {string} projectRoot - The project root
 * @param {Object} [options] - Options
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names
 * @returns {{runId: string, specDir: string, kitVersion: string, startedAt: string, values: Object.<string, string>}}
 *   The state
 * @throws {StateError} `no run (run local run-start)` (exit 1); the file's mode is wider than
 *   0600 or its content is invalid (exit 3)
 * @example
 * const { values } = readState('/work/project');
 */
export function readState(projectRoot, options = {}) {
  const { state } = readRunStateFile(projectRoot);
  for (const [key, value] of Object.entries(state.values)) {
    let valid = false;
    try {
      valid = typeof value === 'string' && normalizeStateValue(key, value, options) === value;
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new StateError('run state is not valid', EXIT_SETUP);
    }
  }
  return state;
}

/**
 * Store one carried value in the current Run's `state.json`.
 *
 * @param {string} projectRoot - The project root
 * @param {string} key - A key of the state allowlist
 * @param {string} value - The value; it must match its key's argument pattern
 * @param {Object} [options] - Options
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names
 * @returns {string} The text stored
 * @throws {StateError} For a key not on the allowlist or a value that fails its pattern
 *   (exit 2, nothing written), or when there is no current Run (exit 1)
 * @example
 * setStateValue('/work/project', 'commitSha', 'a'.repeat(40));
 */
export function setStateValue(projectRoot, key, value, options = {}) {
  // >! Checked before the file is touched: a refused key or value never reaches the disk.
  const text = normalizeStateValue(key, value, options);
  const { path, state } = readRunStateFile(projectRoot);
  const next = { ...state, values: { ...state.values, [key]: text } };
  writePrivateFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return text;
}

/**
 * Read one carried value from the current Run.
 *
 * @param {string} projectRoot - The project root
 * @param {string} key - A key of the state allowlist
 * @param {Object} [options] - Options
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names
 * @returns {string|null} The value, or `null` when the key is not set
 * @throws {StateError} For a key not on the allowlist, or when there is no current Run
 * @example
 * getStateValue('/work/project', 'execId:test');
 */
export function getStateValue(projectRoot, key, options = {}) {
  stateKeyType(key, options);
  const { values } = readState(projectRoot, options);
  return Object.hasOwn(values, key) ? values[key] : null;
}

/**
 * Choose between an explicit argument and the stored value (Requirement 12.4). With an explicit
 * argument, the argument is used, and `WARN: <key> differs from state` is printed when a stored
 * value exists and is different. With no argument, the stored value is used.
 *
 * @param {string} projectRoot - The project root
 * @param {string} key - A key of the state allowlist
 * @param {string|undefined} explicit - The argument text, or `undefined` when none was given
 * @param {Object} [options] - Options
 * @param {Iterable<string>} [options.stages] - The Manifest's Stage names
 * @returns {string|null} The value to use, or `null` when there is neither an argument nor a stored value
 * @throws {StateError} For a key not on the allowlist, an invalid argument, or no current Run
 * @example
 * const execId = resolveStateValue(root, 'execId:test', argv[0]);
 */
export function resolveStateValue(projectRoot, key, explicit, options = {}) {
  const stored = getStateValue(projectRoot, key, options);
  if (explicit === undefined || explicit === null) {
    return stored;
  }
  const given = normalizeStateValue(key, explicit, options);
  if (stored !== null && stored !== given) {
    warn(`${key} differs from state`);
  }
  return given;
}
// Files directly under `.agent-run/` (outside any Run) that the kit appends to: one request log
// per Stage, the host hashes, and the Guard hook's log (`hook.log`, Requirement 15.6). A fixed
// allowlist of names, so a caller can never choose a path.
const RUN_ROOT_LOG_NAME = /^(requests-[a-z][a-z0-9-]{0,30}\.log|hosts\.sha256|hook\.log)$/;
const RUN_ROOT_LINE = /^[\x20-\x7e]{1,300}$/;
function checkRunRootLogName(name) {
  if (typeof name !== 'string' || !RUN_ROOT_LOG_NAME.test(name)) {
    throw new StateError('run log name not allowed', EXIT_REFUSED);
  }
}
/**
 * Name of a Stage's request log under `.agent-run/` (Requirement 8.1).
 *
 * @param {string} stageName - A Stage name from the Manifest
 * @returns {string} `requests-<stage>.log`
 * @throws {StateError} When the Stage name is not a plain lower-case name (exit 2)
 * @example
 * requestLogName('test'); // 'requests-test.log'
 */
export function requestLogName(stageName) {
  const name = `requests-${stageName}.log`;
  checkRunRootLogName(name);
  return name;
}
/**
 * Read the lines of a log directly under `.agent-run/`. A missing file or a missing
 * `.agent-run/` gives no lines. Nothing is created.
 *
 * @param {string} projectRoot - The project root
 * @param {string} name - `requests-<stage>.log` or `hosts.sha256`
 * @returns {Array<string>} The non-empty lines
 * @throws {StateError} For a name not on the allowlist (exit 2); a file that is not a regular
 *   file or whose mode allows group or other access (exit 3)
 * @example
 * const lines = readRunRootLines('/work/project', 'requests-test.log');
 */
export function readRunRootLines(projectRoot, name) {
  checkRunRootLogName(name);
  const path = join(runRootPath(projectRoot), name);
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw new StateError(`${name} cannot be read`, EXIT_SETUP);
  }
  // >! A link, a special file, or a file others can read or write is not trusted as a record.
  if (!stat.isFile() || hasGroupOrOtherBits(stat.mode)) {
    throw new StateError(`${name} is not a private regular file`, EXIT_SETUP);
  }
  return readFileSync(path, 'utf8').split('\n').filter((entry) => entry !== '');
}
/**
 * Append one line to a log directly under `.agent-run/`, at mode 0600, after the ignore check.
 *
 * @param {string} projectRoot - The project root
 * @param {string} name - `requests-<stage>.log` or `hosts.sha256`
 * @param {string} text - One line of printable ASCII, at most 300 characters
 * @returns {void}
 * @throws {StateError} For a name or line that is not allowed (exit 2); `.agent-run/` not ignored
 *   or the file not a regular file (exit 3)
 * @example
 * appendRunRootLine('/work/project', 'requests-test.log', '2026-12-16T10:00:00Z test discover http=200 curl_exit=0');
 */
export function appendRunRootLine(projectRoot, name, text) {
  checkRunRootLogName(name);
  if (typeof text !== 'string' || !RUN_ROOT_LINE.test(text)) {
    throw new StateError('run log line not allowed', EXIT_REFUSED);
  }
  const root = ensureRunRoot(projectRoot);
  let fd;
  try {
    // >! O_NOFOLLOW: a symbolic link in place of the log is refused, not followed.
    fd = openSync(join(root, name), constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  } catch {
    throw new StateError(`${name} cannot be written`, EXIT_SETUP);
  }
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, `${text}\n`);
  } finally {
    closeSync(fd);
  }
}

// Summaries the kit writes into the current Run's directory. A fixed allowlist of names, so a
// caller can never choose a path.
const RUN_SUMMARY_NAME = /^preflight\.txt$/;
const MAX_SUMMARY_BYTES = 64 * 1024;

/**
 * Write a summary file (`preflight.txt`) into the current Run's directory, at mode 0600. The text
 * is the masked report, which holds no value (Requirement 10.5). Nothing is created when there is
 * no current Run.
 *
 * @param {string} projectRoot - The project root
 * @param {string} name - `preflight.txt`
 * @param {string} text - The text, printable ASCII and line breaks, at most 64 KiB
 * @returns {boolean} `true` when the file was written, `false` when there is no current Run
 * @throws {StateError} For a name or text that is not allowed (exit 2); a Run directory that is
 *   not a private directory (exit 3)
 * @example
 * writeRunSummary('/work/project', 'preflight.txt', 'ok    kit 1.0.0\n'); // true
 */
export function writeRunSummary(projectRoot, name, text) {
  if (typeof name !== 'string' || !RUN_SUMMARY_NAME.test(name)) {
    throw new StateError('run summary name not allowed', EXIT_REFUSED);
  }
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_SUMMARY_BYTES || /[^\x09\x0a\x20-\x7e]/.test(text)) {
    throw new StateError('run summary text not allowed', EXIT_REFUSED);
  }
  const runId = currentRunId(projectRoot);
  if (runId === null) {
    return false;
  }
  const dir = join(runRootPath(projectRoot), runId);
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return false;
  }
  // >! A link or a directory others can read or write is not trusted to hold run state.
  if (!stat.isDirectory() || hasGroupOrOtherBits(stat.mode)) {
    throw new StateError('run state is not a private directory', EXIT_SETUP);
  }
  writePrivateFile(join(dir, name), text);
  return true;
}
