// The Run file (`.kiro/specs/<spec>/agent-run.json`) and its `rideAlong` globs (design.md
// Section 13, Requirement 9.4). Task 5.1 adds `references/run-file.schema.json`; until then this
// module checks only what `ride-along` and `prepush` need.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StateError, readState } from './state.mjs';

const MAX_RUN_FILE_BYTES = 64 * 1024;
const MAX_GLOBS = 200;
const MAX_GLOB_LENGTH = 200;
const MAX_STARS = 8;
// >! A glob is a path made of plain characters and `*`. Nothing here is special to a regular
// >! expression, a shell, or git, and the pattern has no `..` segment.
const GLOB_CHARS = /^[A-Za-z0-9_.@+~/*-]+$/;
const SPECS_PREFIX = '.kiro/specs/';

/**
 * Convert one `rideAlong` glob to an anchored regular expression. `*` matches within a path
 * segment, `**` matches across segments, and `**` followed by `/` matches zero or more whole
 * directories (so `**` `/x` matches `x`).
 *
 * @param {string} glob - A glob such as `docs/developer/**`
 * @returns {RegExp} The anchored expression
 * @throws {RangeError} When the glob is empty, too long, has characters outside the allowed set,
 *   starts with `/`, has a `..` segment, or has more than 8 `*` characters
 * @example
 * globToRegExp('docs/**').test('docs/a/b.md'); // true
 * globToRegExp('*.md').test('docs/a.md'); // false
 */
export function globToRegExp(glob) {
  if (typeof glob !== 'string' || glob.length === 0 || glob.length > MAX_GLOB_LENGTH || !GLOB_CHARS.test(glob)
    || glob.startsWith('/') || glob.split('/').includes('..') || (glob.match(/\*/g) ?? []).length > MAX_STARS) {
    throw new RangeError('glob is not valid');
  }
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      if (glob[index + 2] === '/') {
        // Zero or more whole directories. Each repeat ends in `/`, so the match is not ambiguous.
        source += '(?:[^/]+/)*';
        index += 2;
      } else {
        source += '.*';
        index += 1;
      }
    } else if (char === '*') {
      source += '[^/]*';
    } else {
      source += char.replace(/[.+~@\\^$|?()[\]{}-]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

/**
 * The paths that no glob matches.
 *
 * @param {Array<string>} paths - Repository-relative paths with `/` separators
 * @param {Array<string>} globs - `rideAlong` globs
 * @returns {Array<string>} The paths outside every glob, in the order given
 * @throws {RangeError} When a glob is not valid
 * @example
 * outsideRideAlong(['docs/a.md', 'src/b.js'], ['docs/**']); // ['src/b.js']
 */
export function outsideRideAlong(paths, globs) {
  const expressions = globs.map(globToRegExp);
  return paths.filter((path) => !expressions.some((expression) => expression.test(path)));
}

/** Most `STOP: ride-along <path>` lines one call prints. */
export const RIDE_ALONG_MAX_LINES = 50;

/**
 * The `STOP` texts for the paths outside the `rideAlong` globs: one `ride-along <path>` each, at
 * most 50, then `ride-along (<n> more paths)`. A character outside printable ASCII prints as `?`.
 *
 * @param {Array<string>} outside - Paths outside every glob
 * @returns {Array<string>} The texts that follow `STOP: `
 * @example
 * rideAlongStopTexts(['src/b.js']); // ['ride-along src/b.js']
 */
export function rideAlongStopTexts(outside) {
  const texts = outside.slice(0, RIDE_ALONG_MAX_LINES).map((path) => `ride-along ${path.replace(/[^\x20-\x7e]/g, '?')}`);
  if (outside.length > RIDE_ALONG_MAX_LINES) {
    texts.push(`ride-along (${outside.length - RIDE_ALONG_MAX_LINES} more paths)`);
  }
  return texts;
}

function insideSpecs(projectRoot, specDir) {
  if (typeof specDir !== 'string' || isAbsolute(specDir)) {
    return false;
  }
  const relativePath = relative(resolve(projectRoot), resolve(projectRoot, specDir)).split(sep).join('/');
  return `${relativePath}/`.startsWith(SPECS_PREFIX) && relativePath !== SPECS_PREFIX.slice(0, -1)
    && !relativePath.split('/').includes('..');
}

// Read and parse the current Run's Run file. The shape checks of each key are the callers'.
function loadRunFile(projectRoot) {
  const { specDir } = readState(projectRoot);
  // >! state.json is private, but the spec directory in it is checked again: it must stay under
  // >! `.kiro/specs/`, so a hand-edited value cannot make the kit read another file.
  if (!insideSpecs(projectRoot, specDir)) {
    throw new StateError('run state is not valid', 3);
  }
  const path = join(projectRoot, specDir, 'agent-run.json');
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    throw new StateError('run file not found');
  }
  if (!stat.isFile()) {
    throw new StateError('run file not found');
  }
  if (stat.size > MAX_RUN_FILE_BYTES) {
    throw new StateError('run file is too large');
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new StateError('run file is not valid JSON');
  }
  return { specDir, parsed };
}

/**
 * Read the current Run's Run file and return its `rideAlong` globs.
 *
 * @param {string} projectRoot - The project root
 * @returns {{specDir: string, rideAlong: Array<string>}} The spec directory (relative) and the globs
 * @throws {StateError} `no run (run local run-start)`; `run file not found`, `run file is not valid JSON`,
 *   `run file is too large`, `run file has no rideAlong list`, or `run file rideAlong[<n>] is not valid`
 *   (exit 1); a spec directory outside `.kiro/specs/` (exit 3)
 * @example
 * const { rideAlong } = readRunFile(process.env.AD_PROJECT_ROOT);
 */
export function readRunFile(projectRoot) {
  const { specDir, parsed } = loadRunFile(projectRoot);
  const list = parsed?.rideAlong;
  if (!Array.isArray(list) || list.length > MAX_GLOBS) {
    throw new StateError('run file has no rideAlong list');
  }
  list.forEach((glob, index) => {
    try {
      globToRegExp(glob);
    } catch {
      // >! The index is reported, never the glob.
      throw new StateError(`run file rideAlong[${index}] is not valid`);
    }
  });
  return { specDir, rideAlong: list };
}

// >! The commit prefix is printable ASCII on one line, so a message check cannot be bent by a
// >! control character, and the refusal text never has to hold it.
const COMMIT_PREFIX = /^[\x20-\x7e]{1,100}$/;

/**
 * Read the current Run's commit prefix (Requirement 11.1). The first line of a commit message
 * must start with it.
 *
 * @param {string} projectRoot - The project root
 * @returns {string} The prefix, for example `0-0-8-agent-deploy-kit:`
 * @throws {StateError} The errors of {@link readRunFile}, and `run file has no commitPrefix` or
 *   `run file commitPrefix is not valid` (exit 1) when the key is missing or not 1 to 100 printable ASCII characters
 * @example
 * const prefix = readCommitPrefix(process.env.AD_PROJECT_ROOT);
 */
export function readCommitPrefix(projectRoot) {
  const { parsed } = loadRunFile(projectRoot);
  const prefix = parsed?.commitPrefix;
  if (prefix === undefined) {
    throw new StateError('run file has no commitPrefix');
  }
  if (typeof prefix !== 'string' || !COMMIT_PREFIX.test(prefix)) {
    throw new StateError('run file commitPrefix is not valid');
  }
  return prefix;
}
