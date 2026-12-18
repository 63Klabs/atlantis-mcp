// Locks for the agent-deploy kit (design.md Section 10, Requirements 5.7 and 12).
//
// A lock is the file `.agent-run/lock-<scope>`, created with O_EXCL at mode 0600 and holding
// `{ "pid", "op", "since" }`. `local commit`, `local gate`, and `<stage> request` hold one for
// their scope (`local` or the Stage name). A lock whose process no longer exists is removed.
import {
  closeSync, constants, fchmodSync, openSync, readFileSync, statSync, unlinkSync, writeSync
} from 'node:fs';
import { join } from 'node:path';
import { warn } from './output.mjs';
import { StateError, ensureRunRoot } from './state.mjs';
import { formatUtc } from './time.mjs';

const SCOPE = /^[a-z][a-z0-9-]{0,30}$/;
const OPERATION = /^[A-Za-z][A-Za-z0-9 :-]{0,63}$/;

/** A lock file with no readable content is treated as still being written for this long. */
export const FRESH_LOCK_MS = 5000;

/**
 * Another live process holds the lock. `message` is `busy <scope>`, the text after `STOP: `.
 */
export class LockBusyError extends StateError {
  /**
   * @param {string} scope - The scope that is busy
   */
  constructor(scope) {
    super(`busy ${scope}`, 1);
    this.name = 'LockBusyError';
    this.scope = scope;
  }
}

/**
 * Whether a process exists, with `process.kill(pid, 0)`, which sends no signal. `EPERM` means the
 * process exists and belongs to another user.
 *
 * @param {number} pid - A process ID
 * @returns {boolean} `true` when the process exists. A value that is not a positive safe
 *   integer is never a process (0 and negative numbers would address process groups)
 * @example
 * isProcessAlive(process.pid); // true
 */
export function isProcessAlive(pid) {
  // >! kill(0, ...) and kill(-n, ...) address process groups, not one process. Refuse them.
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Path of the lock file for a scope. Creates nothing.
 *
 * @param {string} runRoot - The path of `.agent-run/`
 * @param {string} scope - `local` or a Stage name
 * @returns {string} The path
 * @throws {StateError} `lock scope not allowed` (exit 2) when `scope` is not a name
 * @example
 * lockPath('/work/project/.agent-run', 'test'); // '/work/project/.agent-run/lock-test'
 */
export function lockPath(runRoot, scope) {
  // >! The scope becomes part of a file name: only a plain lowercase name is allowed.
  if (typeof scope !== 'string' || !SCOPE.test(scope)) {
    throw new StateError('lock scope not allowed', 2);
  }
  return join(runRoot, `lock-${scope}`);
}

function tryCreate(path, body) {
  let fd;
  try {
    // >! O_EXCL makes creation fail if the file exists, so two processes cannot both win.
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') {
      return false;
    }
    throw error;
  }
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, body);
  } finally {
    closeSync(fd);
  }
  return true;
}

// The holder of an existing lock: { alive, pid }. A file that cannot be parsed counts as alive
// while it is young, because its creator may be between open and write.
function inspect(path, isAlive, now) {
  let parsed = null;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { gone: true };
    }
  }
  if (parsed !== null && typeof parsed === 'object' && Number.isSafeInteger(parsed.pid)) {
    return { alive: isAlive(parsed.pid) };
  }
  try {
    return { alive: now - statSync(path).mtimeMs < FRESH_LOCK_MS };
  } catch {
    return { gone: true };
  }
}

function removeIfPresent(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * A lock this process holds.
 *
 * @typedef {Object} HeldLock
 * @property {string} scope - The scope
 * @property {string} path - The lock file
 * @property {function(): void} release - Remove the lock file if this process still owns it
 */

/**
 * Take the lock for a scope. If a live process holds it, throw {@link LockBusyError}. If the
 * holder is gone, remove the file, print `WARN: stale lock removed`, and take the lock.
 *
 * @param {string} projectRoot - The project root, a git repository that ignores `.agent-run/`
 * @param {string} scope - `local` or a Stage name
 * @param {string} operation - The operation name, written to the lock (for example `local commit`)
 * @param {Object} [options] - Options
 * @param {number} [options.pid=process.pid] - The process ID to record
 * @param {number} [options.now=Date.now()] - Epoch milliseconds, for `since`
 * @param {function(number): boolean} [options.isAlive] - Replaces {@link isProcessAlive} (tests)
 * @returns {HeldLock} The held lock
 * @throws {LockBusyError} `busy <scope>` when a live process holds the lock
 * @throws {StateError} When `.agent-run/` is not ignored, or the scope or operation is not a plain name
 * @example
 * const lock = acquireLock(root, 'local', 'local gate');
 * try { runGate(); } finally { lock.release(); }
 */
export function acquireLock(projectRoot, scope, operation, options = {}) {
  const { pid = process.pid, now = Date.now(), isAlive = isProcessAlive } = options;
  if (typeof operation !== 'string' || !OPERATION.test(operation)) {
    throw new StateError('lock operation not allowed', 2);
  }
  const runRoot = ensureRunRoot(projectRoot);
  const path = lockPath(runRoot, scope);
  const body = `${JSON.stringify({ pid, op: operation, since: formatUtc(now) })}\n`;

  // Two attempts: the second follows the removal of a stale lock. Losing the second race means
  // another process took the lock first, which is busy.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (tryCreate(path, body)) {
      return {
        scope,
        path,
        release() {
          releaseOwned(path, pid);
        }
      };
    }
    const holder = inspect(path, isAlive, now);
    if (holder.alive) {
      throw new LockBusyError(scope);
    }
    if (!holder.gone) {
      removeIfPresent(path);
      warn('stale lock removed');
    }
  }
  throw new LockBusyError(scope);
}

// Remove the lock only if it still names this process. A lock that another process took after a
// stale-lock removal is not ours to delete.
function releaseOwned(path, pid) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed?.pid === pid) {
      removeIfPresent(path);
    }
  } catch {
    // Missing or unreadable: nothing of ours to remove.
  }
}

/**
 * Run a function while holding the lock for a scope. The lock is released when the function
 * returns or throws.
 *
 * @param {string} projectRoot - The project root
 * @param {string} scope - `local` or a Stage name
 * @param {string} operation - The operation name
 * @param {function(): (Promise<*>|*)} fn - The work to do under the lock
 * @param {Object} [options] - Options passed to {@link acquireLock}
 * @returns {Promise<*>} What `fn` returns
 * @throws {LockBusyError} `busy <scope>` when a live process holds the lock
 * @example
 * await withLock(root, 'test', 'test request', async () => sendRequest());
 */
export async function withLock(projectRoot, scope, operation, fn, options = {}) {
  const lock = acquireLock(projectRoot, scope, operation, options);
  try {
    return await fn();
  } finally {
    lock.release();
  }
}
