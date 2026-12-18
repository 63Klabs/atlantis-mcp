// Extensions of the agent-deploy kit (design.md Section 18, Requirement 16, G8).
//
// `<stage> x <extension> <op> [args]` runs one operation of `.kiro/agent-deploy/ext/<name>.mjs`.
// An Extension is committed, reviewed code that a spec's agent wrote for a project-specific check.
// `runExtension` does these steps, in order, and stops at the first failure:
//   1. The names match their patterns and the Extension is listed in the Manifest.
//   2. The file is a regular file inside `.kiro/agent-deploy/ext/` (no link) of at most 256 KiB.
//   3. Git checks: tracked, no unstaged change, no staged change (`STOP: extension <name> not committed`).
//   4. Static refusal: the text must not hold any pattern of `REFUSED_PATTERNS`.
//   5. The module loads and exports `ops`; the operation exists; its `args` are argument types of
//      lib/args.mjs and the words after the operation name validate against them.
//   6. `run(ctx, args)` is called with a `ctx` limited to the functions below.
//
// >! The static refusal catches mistakes (an Extension that reads a file or the environment by
// >! accident). It does not sandbox the code: the AWS role (read-only, Stage-scoped) is the bound,
// >! and the commit gate scans the committed file for values. The review of the committed file is
// >! the control that keeps an Extension honest.
//
// The `ctx` an Extension receives (a frozen object; nothing else of the kit is passed):
//   aws(service, operation, params, query)  an AWS read through the `extensions` allowlist of Section 8
//   name(id)                                a Derived name of this Stage, for example `readFunction`
//   lookup(id)                              a Lookup of the Manifest's templates (`{found, value}`)
//   withSecret(name, fn)                    the Stage's `withSecret` (value masked while held)
//   request(requestId)                      the Manifest request, under the Stage lock; returns its exit code
//   print(text)                             one masked line on stdout
//   state.get(key), state.set(key, value)   the Run state keys of Section 10, and no others
//   sleep(ms)                               a wait of at most 60 000 ms
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { ArgError, validateArgs, validators } from './args.mjs';
import { createGit } from './git.mjs';
import { withLock } from './lock.mjs';
import {
  EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, line, refused, stop
} from './output.mjs';
import { currentRunDir, getStateValue, setStateValue } from './state.mjs';

/** Where Extensions live, relative to the project root. */
export const EXTENSION_DIR = '.kiro/agent-deploy/ext';
/** The name of an Extension (Requirement 16.1). */
export const EXTENSION_NAME_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
/** The name of an Extension operation (Requirement 16.2). */
export const EXTENSION_OP_PATTERN = /^[a-z][a-z0-9_]{1,30}$/;
/** Largest Extension file the kit reads, in bytes. */
export const MAX_EXTENSION_BYTES = 256 * 1024;
/** Longest wait `ctx.sleep` accepts, in milliseconds (design.md Section 18). */
export const MAX_SLEEP_MS = 60000;
/** Most arguments an Extension operation may declare. */
export const MAX_EXTENSION_ARGS = 8;

/**
 * The text an Extension must not contain (Requirement 16.5, design.md Section 18 step 2). The
 * first one found, in this order, is named in the `STOP` line.
 *
 * @type {ReadonlyArray<string>}
 */
export const REFUSED_PATTERNS = Object.freeze([
  'node:child_process', 'child_process', 'node:fs', '\'fs\'', '"fs"', 'process.env', 'process.binding',
  '.env-', 'eval(', 'new Function', 'import(', 'require('
]);

const CLASS_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/**
 * A call an Extension made to `ctx` was refused for a reason that the Extension's author can fix.
 * The message is a fixed phrase and never holds a value, so `runExtension` prints it.
 */
export class ContextError extends Error {
  /**
   * @param {string} message - A fixed phrase
   * @example
   * throw new ContextError('unknown name');
   */
  constructor(message) {
    super(message);
    this.name = 'ContextError';
  }
}

/**
 * Find the first refused pattern in an Extension's text.
 *
 * @param {string} text - The text of the Extension file
 * @returns {(string|null)} The first pattern of {@link REFUSED_PATTERNS} the text contains, or `null`
 * @example
 * findRefusedPattern('const x = process.env.HOME;'); // 'process.env'
 * findRefusedPattern('export const ops = {};'); // null
 */
export function findRefusedPattern(text) {
  return REFUSED_PATTERNS.find((pattern) => text.includes(pattern)) ?? null;
}

/**
 * The relative path of an Extension file.
 *
 * @param {string} name - An Extension name (checked against {@link EXTENSION_NAME_PATTERN})
 * @returns {string} `.kiro/agent-deploy/ext/<name>.mjs`
 * @throws {RangeError} When the name does not match the pattern (no path is built from it)
 * @example
 * extensionPath('schema-drift'); // '.kiro/agent-deploy/ext/schema-drift.mjs'
 */
export function extensionPath(name) {
  if (typeof name !== 'string' || !EXTENSION_NAME_PATTERN.test(name)) {
    throw new RangeError('invalid extension name');
  }
  return `${EXTENSION_DIR}/${name}.mjs`;
}

/**
 * The three git checks of design.md Section 18 step 1: the file is tracked, has no unstaged
 * change, and has no staged change.
 *
 * @param {{run: function(Array<string>, Object=): Promise<{code: number}>}} git - The wrapper of lib/git.mjs
 * @param {string} relativePath - The Extension's path relative to the project root
 * @returns {Promise<boolean>} `true` only when all three checks pass
 * @throws {GitCallError} When git fails to run
 * @example
 * const committed = await isCommitted(git, '.kiro/agent-deploy/ext/schema-drift.mjs');
 */
export async function isCommitted(git, relativePath) {
  const answers = { okCodes: [0, 1] };
  // >! `--` ends the options, so the path can never be read as one.
  const tracked = await git.run(['ls-files', '--error-unmatch', '--', relativePath], answers);
  if (tracked.code !== 0) {
    return false;
  }
  const unstaged = await git.run(['diff', '--quiet', '--', relativePath], answers);
  if (unstaged.code !== 0) {
    return false;
  }
  const staged = await git.run(['diff', '--cached', '--quiet', '--', relativePath], answers);
  return staged.code === 0;
}

// The class name of an error, or `Error`, for a `STOP` line. The message is never printed: it
// can hold a path or a value.
function classNameOf(error) {
  const name = error?.constructor?.name;
  return typeof name === 'string' && CLASS_NAME.test(name) ? name : 'Error';
}

function labelOf(text, pattern) {
  return typeof text === 'string' && pattern.test(text) ? text : '<invalid>';
}

// The real path of the Extension file when it is a regular file of the allowed size that sits
// directly in the ext directory after links are resolved. `null` when it does not exist, and a
// text for the STOP line otherwise.
function locateExtension(projectRoot, name) {
  const absolute = join(projectRoot, EXTENSION_DIR, `${name}.mjs`);
  let stat;
  try {
    stat = lstatSync(absolute);
  } catch {
    return { problem: `extension ${name} not found` };
  }
  // >! lstat, not stat: a link is refused, so the file git checked is the file that is loaded.
  if (!stat.isFile()) {
    return { problem: `extension ${name} is not a regular file` };
  }
  if (stat.size > MAX_EXTENSION_BYTES) {
    return { problem: `extension ${name} is larger than ${MAX_EXTENSION_BYTES} bytes` };
  }
  try {
    const real = realpathSync(absolute);
    // >! A link in a parent directory could move the file out of ext/ while git sees a path in it.
    if (real !== join(realpathSync(join(projectRoot, EXTENSION_DIR)), `${name}.mjs`)) {
      return { problem: `extension ${name} is not a regular file` };
    }
    return { real };
  } catch {
    return { problem: `extension ${name} not found` };
  }
}

// Check an operation entry of `ops` and return its argument types, or `null` after a STOP line.
function declaredArgTypes(name, opName, entry) {
  const where = `extension ${name} operation ${opName}`;
  if (entry === null || typeof entry !== 'object' || typeof entry.run !== 'function') {
    stop(`${where} must have a run function`);
    return null;
  }
  const types = entry.args === undefined ? [] : entry.args;
  if (!Array.isArray(types) || types.length > MAX_EXTENSION_ARGS) {
    stop(`${where} must declare at most ${MAX_EXTENSION_ARGS} args as a list`);
    return null;
  }
  // >! Each declared type must be one of the kit's own argument types (Section 3). The text of an
  // >! unknown type is not printed.
  if (!types.every((type) => typeof type === 'string' && Object.hasOwn(validators, type))) {
    stop(`${where} declares an unknown argument type`);
    return null;
  }
  return types;
}

function validateExtensionArgs(ctx, types, words) {
  const view = ctx.manifest.view();
  const argContext = { manifest: view, projectRoot: ctx.projectRoot };
  if (types.includes('msgFile')) {
    try {
      argContext.runStateDir = currentRunDir(ctx.projectRoot);
    } catch {
      argContext.runStateDir = undefined;
    }
  }
  return validateArgs(types, words, argContext);
}

/**
 * Build the `ctx` object an Extension receives (design.md Section 18 step 4).
 *
 * @param {Object} ctx - The operation context ad.mjs builds for the `x` operation. Uses `aws`,
 *   `naming`, `withSecret`, `manifest`, `stageName`, and `projectRoot`. Tests may also set
 *   `sleep(ms)` (replaces the real wait), `now()`, and `spawn` (both for `request`)
 * @returns {Readonly<Object>} The frozen object with `aws`, `name`, `lookup`, `withSecret`,
 *   `request`, `print`, `state` (`get` and `set`), and `sleep`
 * @example
 * const extensionCtx = createExtensionContext(ctx);
 * extensionCtx.print('deployment status=Stopped');
 */
export function createExtensionContext(ctx) {
  const stateOptions = { stages: ctx.manifest.stageNames() };
  const wait = typeof ctx.sleep === 'function' ? ctx.sleep : (ms) => sleepFor(ms);
  const requestIds = new Set(ctx.manifest.view().requestId);

  const state = Object.freeze({
    // >! Only the keys of Section 10, checked with their value patterns by lib/state.mjs.
    get: (key) => getStateValue(ctx.projectRoot, key, stateOptions),
    set: (key, value) => {
      setStateValue(ctx.projectRoot, key, value, stateOptions);
    }
  });

  return Object.freeze({
    // >! Module `extensions`: describe-, get-, list-, filter-, and batch-get- operations only, and
    // >! never ssm, secretsmanager, kms, iam, or sts (except get-caller-identity). The AWS layer
    // >! applies that rule (lib/aws-allow.mjs); nothing here widens it.
    aws: (service, operation, params = [], query = undefined) => (
      ctx.aws.call('extensions', service, operation, params, { query })
    ),
    name: (id) => {
      if (typeof id !== 'string' || !ctx.naming.has(id)) {
        throw new ContextError('unknown name');
      }
      return ctx.naming.value(id);
    },
    lookup: async (id) => {
      if (typeof id !== 'string' || !ctx.naming.lookupNames().includes(id)) {
        throw new ContextError('unknown lookup');
      }
      return ctx.naming.lookup(id);
    },
    withSecret: (name, fn) => {
      if (typeof fn !== 'function') {
        throw new ContextError('withSecret needs a function');
      }
      return ctx.withSecret(name, fn);
    },
    request: async (requestId) => {
      if (typeof requestId !== 'string' || !requestIds.has(requestId)) {
        throw new ContextError('unknown request id');
      }
      // The traffic module is loaded when it is first needed; the `x` operation holds no lock, so
      // the Stage lock of Requirement 5.7 is taken here, as it is for `<stage> request`.
      const traffic = await import('../modules/traffic.mjs');
      return withLock(ctx.projectRoot, ctx.stageName, `${ctx.stageName} x request`, () => traffic.run(ctx, [requestId]));
    },
    // >! Every line passes through the mask that output.mjs applies, so a value an Extension holds
    // >! (an AWS answer, a Secret) is printed as its Expression.
    print: (text) => {
      line(String(text));
    },
    state,
    sleep: async (ms) => {
      if (!Number.isInteger(ms) || ms < 0 || ms > MAX_SLEEP_MS) {
        throw new ContextError(`sleep takes whole milliseconds from 0 to ${MAX_SLEEP_MS}`);
      }
      await wait(ms);
    }
  });
}

/**
 * Run `<stage> x <extension> <op> [args]` (module `core`, operation `x`).
 *
 * @param {Object} ctx - The operation context ad.mjs builds for a Stage operation. Tests may set
 *   `gitEnv` (the environment the git calls use)
 * @param {Array<*>} args - `[extension, op, ...words]`; the first two were validated by ad.mjs, the
 *   words are text and are validated here against the operation's own `args`
 * @returns {Promise<number>} `0` or `1` as the operation returns them; `1` after a failed check
 *   (`STOP`); `2` after a refused argument; `3` when the operation returns another value
 * @throws {AwsCallError} When an AWS call of the Extension is refused or fails
 * @throws {SecretError} When a Secret cannot be read
 * @throws {StateError} When a Run state key or value is refused, or there is no current Run
 * @example
 * const code = await runExtension(ctx, ['schema-drift', 'drill_shift', 'd-ABCDEFGHI']);
 */
export async function runExtension(ctx, args) {
  const [name, opName, ...words] = args;
  const nameLabel = labelOf(name, EXTENSION_NAME_PATTERN);
  const opLabel = labelOf(opName, EXTENSION_OP_PATTERN);
  // Step 1.
  if (nameLabel === '<invalid>' || opLabel === '<invalid>') {
    refused('extension or operation name is not valid');
    return EXIT_REFUSED;
  }
  if (!ctx.manifest.extensions.includes(name)) {
    stop(`extension ${name} is not in the manifest`);
    return EXIT_STOP;
  }
  // Step 2.
  const located = locateExtension(ctx.projectRoot, name);
  if (located.problem !== undefined) {
    stop(located.problem);
    return EXIT_STOP;
  }
  // Step 3.
  const git = createGit({
    cwd: ctx.projectRoot,
    pushRemote: ctx.manifest.pushRemote,
    neverTouchRemotes: ctx.manifest.neverTouchRemotes,
    env: ctx.gitEnv ?? process.env
  });
  if (!await isCommitted(git, extensionPath(name))) {
    stop(`extension ${name} not committed`);
    return EXIT_STOP;
  }
  // Step 4.
  const found = findRefusedPattern(readFileSync(located.real, 'utf8'));
  if (found !== null) {
    stop(`extension ${name} contains ${found}`);
    return EXIT_STOP;
  }
  // Step 5.
  let loaded;
  try {
    loaded = await import(pathToFileURL(located.real).href);
  } catch (error) {
    stop(`extension ${name} failed to load (${classNameOf(error)})`);
    return EXIT_STOP;
  }
  const { ops } = loaded;
  if (ops === null || typeof ops !== 'object' || !Object.hasOwn(ops, opName)) {
    stop(`extension ${name} has no operation ${opName}`);
    return EXIT_STOP;
  }
  const types = declaredArgTypes(name, opName, ops[opName]);
  if (types === null) {
    return EXIT_STOP;
  }
  let parsed;
  try {
    parsed = validateExtensionArgs(ctx, types, words);
  } catch (error) {
    if (error instanceof ArgError) {
      // The position counts from the first word after `x`, as the command line shows it.
      refused(`argument ${error.position + 2}: ${error.type}`);
      return EXIT_REFUSED;
    }
    throw error;
  }
  // Step 6.
  let result;
  try {
    result = await ops[opName].run(createExtensionContext(ctx), parsed);
  } catch (error) {
    if (error instanceof ContextError) {
      stop(`extension ${name} ${opName}: ${error.message}`);
      return EXIT_STOP;
    }
    throw error;
  }
  if (result === undefined || result === EXIT_OK) {
    return EXIT_OK;
  }
  if (result === EXIT_STOP) {
    return EXIT_STOP;
  }
  stop(`extension ${name} ${opName} returned a value other than 0 or 1`);
  return EXIT_SETUP;
}
