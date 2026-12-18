// Argument validators for the agent-deploy kit (design.md Section 3, Requirements 5.4 and 5.5).
//
// One validator per argument type. A validator returns `{ ok: true, value }` or `{ ok: false }`,
// where `value` is the parsed value (a number for `time` and `polls`, a real path for
// `msgFile` and `specDir`, the text for the rest). A refusal names the argument's position and
// type and never holds the argument (an argument can be a pasted value).
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep, join } from 'node:path';
import { revParseVerify } from './git.mjs';
import { parseTime } from './time.mjs';

/**
 * The Manifest view the Manifest-keyed types read. Each property lists the keys of the
 * matching Manifest map. `lib/manifest.mjs` builds it. A missing property accepts nothing.
 *
 * @typedef {Object} ManifestView
 * @property {Iterable<string>} [package] - Keys for `package`
 * @property {Iterable<string>} [requestId] - Keys of `requests`
 * @property {Iterable<string>} [patternSet] - Keys of `logPatterns`
 * @property {Iterable<string>} [extension] - Names in `extensions`
 * @property {Iterable<string>} [namespaceId] - Keys of `namespaces`
 * @property {Iterable<string>} [dimensionSetId] - Keys of `dimensionSets`
 * @property {Iterable<string>} [keySetId] - Keys of `keySets`
 */

/**
 * What the validators need from the running process.
 *
 * @typedef {Object} ArgContext
 * @property {ManifestView} [manifest] - The Manifest view
 * @property {string} [projectRoot] - Project root (default `AD_PROJECT_ROOT`, then the current directory)
 * @property {string} [runStateDir] - The current Run state directory, for `msgFile`
 * @property {function(string): boolean} [verifyRef] - Replaces `git rev-parse --verify` for `ref` (tests)
 */

const SHA = /^[0-9a-f]{40}$/;
const EXEC_ID = /^[0-9a-f-]{36}$/;
const DEPLOYMENT_ID = /^d-[A-Z0-9]{9}$/;
const POLLS = /^(?:[1-9]|1[0-5])$/;
const LOGICAL_ID = /^[A-Za-z][A-Za-z0-9]{0,254}$/;
const REF = /^[A-Za-z0-9._/-]{1,200}$/;

// Types the registry (lib/ops.mjs) needs beyond the table of design.md Section 3: the metric name
// of `metric-points` (Requirement 8.4), the `<TEST|PROD>` argument and `all` of `local gate`
// (Requirement 9.1), and the operation name of `x` (Requirement 16.2).
const METRIC_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const EXTENSION_OP = /^[a-z][a-z0-9_]{1,30}$/;

const ACTIONS = new Set(['Build', 'PostDeploy']);
const STACK_KINDS = new Set(['application', 'network', 'pipeline']);
const DEPLOY_ENVIRONMENTS = new Set(['TEST', 'PROD']);

/** Argument types whose value must be a key of the matching Manifest map. */
export const MANIFEST_KEYED_TYPES = Object.freeze([
  'package', 'requestId', 'patternSet', 'extension', 'namespaceId', 'dimensionSetId', 'keySetId'
]);

const OK = (value) => ({ ok: true, value });
const NO = Object.freeze({ ok: false });

function matches(pattern, value) {
  return typeof value === 'string' && pattern.test(value) ? OK(value) : NO;
}

function inSet(set, value) {
  return typeof value === 'string' && set.has(value) ? OK(value) : NO;
}

function keyOf(type) {
  return (value, ctx = {}) => {
    const keys = ctx.manifest?.[type];
    if (typeof value !== 'string' || keys === undefined || keys === null) {
      return NO;
    }
    // >! Membership in a Set of the Manifest's own keys. A name like __proto__ or constructor
    // >! is refused unless the Manifest lists it, which the schema's key patterns do not allow.
    return new Set(keys).has(value) ? OK(value) : NO;
  };
}

function projectRootOf(ctx) {
  return ctx.projectRoot ?? process.env.AD_PROJECT_ROOT ?? process.cwd();
}

// >! Resolve symlinks first, then require the real path to sit strictly inside the real base
// >! directory. A `..` segment or a symlink that points out of the base is refused.
function realPathUnder(base, candidate, projectRoot, wantDirectory) {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.includes('\0') || typeof base !== 'string') {
    return NO;
  }
  try {
    const realBase = realpathSync(base);
    const real = realpathSync(resolve(projectRoot, candidate));
    const rel = relative(realBase, real);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      return NO;
    }
    const stat = statSync(real);
    return (wantDirectory ? stat.isDirectory() : stat.isFile()) ? OK(real) : NO;
  } catch {
    return NO;
  }
}

/**
 * One validator per argument type of design.md Section 3. Each takes the argument text and
 * the context and returns `{ ok, value }`.
 *
 * @type {Object.<string, function(*, ArgContext=): {ok: boolean, value?: *}>}
 */
export const validators = Object.freeze({
  sha: (value) => matches(SHA, value),
  execId: (value) => matches(EXEC_ID, value),
  deploymentId: (value) => matches(DEPLOYMENT_ID, value),
  time: (value) => {
    const ms = parseTime(value);
    return ms === null ? NO : OK(ms);
  },
  polls: (value) => (typeof value === 'string' && POLLS.test(value) ? OK(Number(value)) : NO),
  action: (value) => inSet(ACTIONS, value),
  stackKind: (value) => inSet(STACK_KINDS, value),
  logicalId: (value) => matches(LOGICAL_ID, value),
  package: keyOf('package'),
  requestId: keyOf('requestId'),
  patternSet: keyOf('patternSet'),
  extension: keyOf('extension'),
  namespaceId: keyOf('namespaceId'),
  dimensionSetId: keyOf('dimensionSetId'),
  keySetId: keyOf('keySetId'),
  metricName: (value) => matches(METRIC_NAME, value),
  deployEnvironment: (value) => inSet(DEPLOY_ENVIRONMENTS, value),
  extensionOp: (value) => matches(EXTENSION_OP, value),
  packageOrAll: (value, ctx = {}) => (value === 'all' ? OK(value) : keyOf('package')(value, ctx)),
  msgFile: (value, ctx = {}) => realPathUnder(ctx.runStateDir, value, projectRootOf(ctx), false),
  specDir: (value, ctx = {}) => {
    const root = projectRootOf(ctx);
    return realPathUnder(join(root, '.kiro', 'specs'), value, root, true);
  },
  ref: (value, ctx = {}) => {
    // >! The pattern runs first: only a plain ref name reaches git, and a leading dash is refused.
    if (typeof value !== 'string' || !REF.test(value) || value.startsWith('-')) {
      return NO;
    }
    const verify = ctx.verifyRef ?? ((ref) => revParseVerify(ref, { cwd: projectRootOf(ctx) }));
    return verify(value) ? OK(value) : NO;
  }
});

/** The argument type names, in the order of design.md Section 3. */
export const ARG_TYPES = Object.freeze(Object.keys(validators));

/**
 * An argument was refused. The message is `argument <n>: <type>` and never holds the argument.
 */
export class ArgError extends Error {
  /**
   * @param {number} position - 1-based position among the operation's arguments
   * @param {string} type - The argument type, or `missing` or `unexpected`
   */
  constructor(position, type) {
    super(`argument ${position}: ${type}`);
    this.name = 'ArgError';
    this.position = position;
    this.type = type;
  }
}

/**
 * Validate one argument.
 *
 * @param {string} type - One of {@link ARG_TYPES}
 * @param {*} value - The argument text
 * @param {ArgContext} [ctx] - Context for Manifest, path, and ref checks
 * @returns {{ok: boolean, value?: *}} The result and the parsed value
 * @throws {RangeError} When `type` is not a known argument type (a registry error, not user input)
 * @example
 * validateArg('polls', '5'); // { ok: true, value: 5 }
 * validateArg('sha', 'nope'); // { ok: false }
 */
export function validateArg(type, value, ctx = {}) {
  if (!Object.hasOwn(validators, type)) {
    throw new RangeError(`unknown argument type ${type}`);
  }
  return validators[type](value, ctx);
}

/**
 * Validate an operation's arguments against its registry `args` list. Every argument is
 * required and none may be added.
 *
 * @param {Array<string>} types - The registry entry's argument types, in order
 * @param {Array<string>} values - The arguments after the operation name
 * @param {ArgContext} [ctx] - Context for Manifest, path, and ref checks
 * @returns {Array<*>} The parsed values, in order
 * @throws {ArgError} For the first argument that fails, with its 1-based position and type.
 *   A missing argument has type `missing`, and one past the end has type `unexpected`
 * @example
 * validateArgs(['execId', 'polls'], ['0123456789abcdef0123456789abcdef0123', '3']);
 */
export function validateArgs(types, values, ctx = {}) {
  const parsed = [];
  for (let index = 0; index < types.length; index += 1) {
    if (index >= values.length) {
      throw new ArgError(index + 1, 'missing');
    }
    const result = validateArg(types[index], values[index], ctx);
    if (!result.ok) {
      throw new ArgError(index + 1, types[index]);
    }
    parsed.push(result.value);
  }
  if (values.length > types.length) {
    throw new ArgError(types.length + 1, 'unexpected');
  }
  return parsed;
}
