// Stage file parser for the agent-deploy kit (design.md Section 5, Requirements 3.1 to 3.5).
//
// A Stage file is data. This module reads it as UTF-8 text, checks each line against a fixed
// grammar, and never sources, evals, or expands it. A refused line is reported by its line
// number only, so a value never reaches the output.
//
// Order of checks in `readStageFile`: the file is a regular file, its mode has no group or other
// bits, git ignores it, and it is small. Only then is it read. Each parsed name is classed from the
// Manifest: identifier, secret or pii (an `ssm:<path>` reference), override, or unknown.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { line, stop as printStop, warn } from './output.mjs';

/** The identifiers every Stage file defines (Requirement 3.2). */
export const REQUIRED_IDENTIFIERS = Object.freeze([
  'PREFIX', 'PROJECT_ID', 'STAGE_ID', 'REGION', 'ACCOUNT_ID', 'PROFILE'
]);

/** Largest Stage file the parser reads, in bytes. */
export const MAX_STAGE_FILE_BYTES = 64 * 1024;

/** The prefix of a Secret reference (Requirement 3.3). */
export const SSM_PREFIX = 'ssm:';

// >! Requirement 3.4. The path of a Secret reference uses only these characters.
const SSM_PATH_PATTERN = /^\/[A-Za-z0-9_.\-/]+$/;

// >! Requirement 3.1.1. Every line is a comment, blank, or exactly NAME=value.
const LINE_PATTERN = /^([A-Z][A-Z0-9_]*)=(.*)$/;

function hasControlCharacter(text) {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    // Tab is the only control character a value may hold.
    if ((code < 0x20 && code !== 0x09) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Parse one Stage file line that is not blank and not a comment.
 *
 * The line is refused (the result is `null`) when it does not match `NAME=value`, when the value
 * holds `$(`, a backtick, `${`, or a control character, when a quote opens but is not closed by
 * the last character, when a quoted value holds its own quote character, or when an unquoted value
 * holds `;`. A line that starts with `export ` never matches `NAME=value`, so it is refused too.
 *
 * @param {string} text - One line without its line break
 * @returns {{name: string, value: string}|null} The name and the unquoted value, or `null` when the line is refused
 * @example
 * parseAssignment('REGION="us-east-1"'); // { name: 'REGION', value: 'us-east-1' }
 * parseAssignment('REGION=$(whoami)'); // null
 */
export function parseAssignment(text) {
  const match = LINE_PATTERN.exec(text);
  if (match === null) {
    return null;
  }
  const [, name, raw] = match;
  // >! Command substitution, expansion, and control characters are refused even inside quotes,
  // >! so nothing that a shell would act on can sit in a value.
  if (raw.includes('$(') || raw.includes('`') || raw.includes('${') || hasControlCharacter(raw)) {
    return null;
  }
  const quote = raw[0];
  if (quote === '"' || quote === "'") {
    // >! A value that opens a quote must be wrapped by exactly one pair, with none inside.
    if (raw.length < 2 || !raw.endsWith(quote)) {
      return null;
    }
    const inner = raw.slice(1, -1);
    if (inner.includes(quote)) {
      return null;
    }
    return { name, value: inner };
  }
  // >! An unquoted `;` would end a command if a shell ever read this value.
  if (raw.includes(';')) {
    return null;
  }
  return { name, value: raw };
}

/**
 * Split Stage file text into assignments. Blank lines (empty or only spaces and tabs) and lines
 * that start with `#` are skipped. A line that is refused, or that defines a name twice, is
 * listed by its 1-based line number and never by its content.
 *
 * @param {string} text - The file text
 * @returns {{assignments: Array<{lineNumber: number, name: string, value: string}>, badLines: Array<number>}}
 *   The accepted assignments in file order, and the line numbers that were refused
 * @example
 * scanStageText('A=1\nB=$(x)\n'); // { assignments: [{ lineNumber: 1, name: 'A', value: '1' }], badLines: [2] }
 */
export function scanStageText(text) {
  const assignments = [];
  const badLines = [];
  const seen = new Set();
  text.split(/\r?\n/).forEach((content, index) => {
    const lineNumber = index + 1;
    if (content.trim() === '' || content.startsWith('#')) {
      return;
    }
    const parsed = parseAssignment(content);
    // >! A repeated name is refused, so the file never has two answers for one variable.
    if (parsed === null || seen.has(parsed.name)) {
      badLines.push(lineNumber);
      return;
    }
    seen.add(parsed.name);
    assignments.push({ lineNumber, ...parsed });
  });
  return { assignments, badLines };
}

/**
 * Check the path of a Secret reference against the Manifest's SSM roots (Requirement 3.4): it
 * starts with a root, has at least one character after the root, matches
 * `^/[A-Za-z0-9_.\-/]+$`, and has no `..` segment. The `TEST` and `PROD` segment check belongs to
 * `secrets.mjs` (Requirement 4.6).
 *
 * @param {string} path - The path after `ssm:`
 * @param {Array<string>} ssmRoots - The Manifest's SSM roots, each like `/DEV/`
 * @returns {boolean} `true` when the path is allowed
 * @example
 * checkSecretPath('/DEV/app/test/KEY', ['/DEV/']); // true
 * checkSecretPath('/DEV/../PROD/KEY', ['/DEV/']); // false
 */
export function checkSecretPath(path, ssmRoots) {
  if (typeof path !== 'string' || !SSM_PATH_PATTERN.test(path)) {
    return false;
  }
  // >! `..` is refused as a segment and anywhere else, so no path walks out of its root.
  if (path.includes('..')) {
    return false;
  }
  return ssmRoots.some((root) => path.startsWith(root) && path.length > root.length);
}

/**
 * Class the accepted assignments from the Manifest.
 *
 * - A required identifier, or a Manifest variable of class `identifier`, is kept as a string.
 * - A Manifest variable of class `secret` or `pii` must be `ssm:<path>` with an allowed path, and is
 *   kept as a reference. Otherwise the result names a `STOP`.
 * - A name the Manifest lists under `overrides` is kept and flagged.
 * - Any other name is a warning and is dropped.
 *
 * The result holds no value when it is not `ok`.
 *
 * @param {Array<{lineNumber: number, name: string, value: string}>} assignments - From {@link scanStageText}
 * @param {Object} manifest - A {@link Manifest} (needs `variables`, `overrides`, and `ssmRoots`)
 * @returns {{ok: boolean, stops: Array<string>, warnings: Array<string>, identifiers: Map<string, string>,
 *   references: Map<string, {class: string, path: string}>, overrides: Map<string, string>}}
 *   `stops` and `warnings` hold the text after `STOP: ` and `WARN: `
 * @example
 * const result = classifyAssignments(scanStageText(text).assignments, manifest);
 * result.identifiers.get('REGION'); // 'us-east-1'
 */
export function classifyAssignments(assignments, manifest) {
  const stops = [];
  const warnings = [];
  const identifiers = new Map();
  const references = new Map();
  const overrides = new Map();
  const variables = manifest.variables;
  for (const { name, value } of assignments) {
    const variable = Object.hasOwn(variables, name) ? variables[name] : undefined;
    const cls = REQUIRED_IDENTIFIERS.includes(name) ? 'identifier' : variable?.class;
    if (cls === 'identifier') {
      identifiers.set(name, value);
    } else if (cls === 'secret' || cls === 'pii') {
      if (!value.startsWith(SSM_PREFIX)) {
        stops.push(`${name} must be an ssm: reference`);
      } else if (!checkSecretPath(value.slice(SSM_PREFIX.length), manifest.ssmRoots)) {
        stops.push(`${name} is not an allowed SSM path`);
      } else {
        references.set(name, { class: cls, path: value.slice(SSM_PREFIX.length) });
      }
    } else if (manifest.overrides.includes(name)) {
      overrides.set(name, value);
    } else {
      warnings.push(`unknown name ${name}`);
    }
  }
  for (const name of REQUIRED_IDENTIFIERS) {
    if (!identifiers.has(name) || identifiers.get(name) === '') {
      stops.push(`${name} is not defined`);
    }
  }
  if (stops.length > 0) {
    return {
      ok: false, stops, warnings, identifiers: new Map(), references: new Map(), overrides: new Map()
    };
  }
  return { ok: true, stops, warnings, identifiers, references, overrides };
}

/**
 * Parse Stage file text without touching the file system: the grammar of {@link scanStageText}
 * and the classes of {@link classifyAssignments}.
 *
 * @param {string} text - The file text
 * @param {Object} manifest - A {@link Manifest}
 * @returns {{ok: boolean, stops: Array<string>, warnings: Array<string>, identifiers: Map<string, string>,
 *   references: Map<string, {class: string, path: string}>, overrides: Map<string, string>}}
 *   A refused line gives `stage file line <n> is not allowed`, with the number and no content
 * @example
 * parseStageText('PREFIX=acme\n', manifest).ok; // false: the other identifiers are missing
 */
export function parseStageText(text, manifest) {
  const { assignments, badLines } = scanStageText(text);
  if (badLines.length > 0) {
    return {
      ok: false,
      stops: badLines.map((lineNumber) => `stage file line ${lineNumber} is not allowed`),
      warnings: [],
      identifiers: new Map(),
      references: new Map(),
      overrides: new Map()
    };
  }
  return classifyAssignments(assignments, manifest);
}

function refusal(stopText) {
  return {
    ok: false,
    stops: [stopText],
    warnings: [],
    identifiers: new Map(),
    references: new Map(),
    overrides: new Map()
  };
}

/**
 * Ask git whether a path is ignored, with `git check-ignore -q`.
 *
 * @param {string} projectRoot - The repository root
 * @param {string} relativePath - The path relative to `projectRoot`
 * @returns {boolean} `true` only when git exits 0. A tracked file, an unignored file, a missing
 *   repository, and any git failure give `false`
 * @example
 * isIgnoredByGit('/work/project', '.env-test'); // true
 */
export function isIgnoredByGit(projectRoot, relativePath) {
  // >! No GIT_* variable from the caller can point git at another repository or index.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  try {
    // >! execFileSync with an argument array: no shell reads the path. `--` ends option parsing.
    execFileSync('git', ['check-ignore', '-q', '--', relativePath], {
      cwd: projectRoot,
      env,
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 30000
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Read and parse a Stage's file. The file is read only after it passes these checks, in order:
 * it lies inside the project, it is a regular file, its mode has no group or other bits
 * (Requirement 3.5), git ignores it (Requirement 3.5), and it is at most
 * {@link MAX_STAGE_FILE_BYTES} bytes.
 *
 * @param {Object} options - Options
 * @param {Object} options.manifest - A {@link Manifest}
 * @param {string} options.stageName - A Stage name from the Manifest
 * @param {string} [options.projectRoot] - The project root (default `AD_PROJECT_ROOT`, then the current directory)
 * @returns {{ok: boolean, stops: Array<string>, warnings: Array<string>, identifiers: Map<string, string>,
 *   references: Map<string, {class: string, path: string}>, overrides: Map<string, string>}}
 *   Never throws for a file problem. Texts never hold a value or the file text
 * @throws {RangeError} When `stageName` is not a Stage in the Manifest
 * @example
 * const result = readStageFile({ manifest, stageName: 'test', projectRoot: '/work/project' });
 * if (!result.ok) {
 *   result.stops.forEach((text) => stop(text));
 * }
 */
export function readStageFile({ manifest, stageName, projectRoot = process.env.AD_PROJECT_ROOT ?? process.cwd() }) {
  const { file } = manifest.stage(stageName);
  const root = resolve(projectRoot);
  const path = resolve(root, file);
  const relativePath = relative(root, path);
  // >! The Stage file must lie inside the project, so the Manifest cannot point at another file.
  if (relativePath === '' || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    return refusal('stage file is outside the project');
  }
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return refusal('stage file not found');
  }
  if (!stats.isFile()) {
    return refusal('stage file is not a regular file');
  }
  // >! Requirement 3.5. Group or other access to a file that names secrets is refused.
  if ((stats.mode & 0o077) !== 0) {
    return refusal('stage file mode allows group or other access');
  }
  if (!isIgnoredByGit(root, relativePath)) {
    return refusal('stage file is not ignored by git');
  }
  if (stats.size > MAX_STAGE_FILE_BYTES) {
    return refusal('stage file is too large');
  }
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return refusal('stage file could not be read');
  }
  return parseStageText(text, manifest);
}

/**
 * Print the findings of a parse: each `STOP`, each `WARN`, and, when the parse is `ok`,
 * `override: <NAME>` once for each override. Call it once per operation, so each override is
 * printed once. The line holds the name and never the value. It does not exit.
 *
 * @param {{ok: boolean, stops: Array<string>, warnings: Array<string>, overrides: Map<string, string>}} result - From {@link readStageFile}
 * @returns {boolean} `result.ok`
 * @example
 * if (!reportStageFile(result)) {
 *   exitStop();
 * }
 */
export function reportStageFile(result) {
  result.stops.forEach((text) => printStop(text));
  result.warnings.forEach((text) => warn(text));
  if (result.ok) {
    for (const name of result.overrides.keys()) {
      line(`override: ${name}`);
    }
  }
  return result.ok;
}
