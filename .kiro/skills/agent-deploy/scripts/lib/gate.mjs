// The local gate of the agent-deploy kit (design.md Section 13, Requirements 9.1 and 9.2).
//
// `local gate <package|all> <TEST|PROD>` runs, for each `gate.packages` entry of the Manifest:
//   npm              `npm ci --include=dev --ignore-scripts` only when `node_modules` is missing,
//                    `npm run lint`, then the Jest binary directly (never `npm test`)
//   python-unittest  `python3 -m unittest discover -s <path> -p <pattern>` from the project root
// Every step is an `execFile` call with an argument array and a 300 s timeout. The child gets a
// clean environment: PATH, HOME, LANG, TMPDIR, and the variables the step needs.
//
// The lock (`local`) is taken by ad.mjs around `run`, as the registry entry says.
//
// A caller (the tests) may inject `execFileFn`, `timeoutMs`, and `env`; ad.mjs injects nothing.
import { execFile as nodeExecFile } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, line, refused, stop, warn } from './output.mjs';

/** Timeout of each gate step, in milliseconds (Requirement 9.1). */
export const GATE_STEP_TIMEOUT_MS = 300000;
/** Timeout of the `ps` call that counts Jest processes, in milliseconds. */
export const PS_TIMEOUT_MS = 10000;
/** Largest output of one step, in bytes. */
export const GATE_MAX_BUFFER = 32 * 1024 * 1024;
/** `FAIL <path>` lines printed for one Jest run, at most. */
export const FAIL_LINES_MAX = 20;
/** Lint output lines printed after a failed lint, at most. */
export const LINT_TAIL_LINES = 20;

const JEST_BINARY = './node_modules/jest/bin/jest.js';
const ANSI_SEQUENCE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL_CHARS = /[\x00-\x08\x0b-\x1f\x7f]/g;
const FAIL_LINE = /^\s*FAIL\s+(\S.*?)\s*(?:\(\d+(?:\.\d+)?\s*m?s\))?\s*$/;
const SUMMARY_LINE = /^\s*(Test Suites|Tests):\s/;
const UNITTEST_RAN = /^Ran \d+ tests? in /;
const UNITTEST_RESULT = /^(OK|FAILED)\b/;

/** A command the gate needs is not installed. The message names the command only. */
class GateSetupError extends Error {}

// The clean environment of every child (the Shim already ran `env -i`; this is the second guard).
function baseEnv(env) {
  const out = {};
  for (const name of ['PATH', 'HOME', 'LANG', 'TMPDIR']) {
    if (typeof env[name] === 'string' && env[name] !== '') {
      out[name] = env[name];
    }
  }
  return out;
}

// Run one command to its end. A failure is described in the result; only a command that is not
// installed throws (GateSetupError).
async function runCommand(execFileFn, command, args, { cwd, env, timeoutMs }) {
  const result = await new Promise((done) => {
    // >! execFile with an argument array: no shell interprets an argument, a path, or a pattern.
    execFileFn(command, args, {
      cwd, env, timeout: timeoutMs, maxBuffer: GATE_MAX_BUFFER, encoding: 'utf8', windowsHide: true
    }, (error, stdout, stderr) => {
      const outcome = {
        code: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: false, overflow: false, missing: false
      };
      if (error) {
        outcome.missing = error.code === 'ENOENT';
        outcome.overflow = error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
        outcome.timedOut = error.killed === true && !outcome.overflow;
        outcome.code = typeof error.code === 'number' ? error.code : 1;
      }
      done(outcome);
    });
  });
  if (result.missing) {
    throw new GateSetupError(`${command} not found`);
  }
  return result;
}

// The exit text a line prints: the number, or `timeout` or `output-too-large`.
function exitText(result) {
  if (result.timedOut) {
    return 'timeout';
  }
  return result.overflow ? 'output-too-large' : String(result.code);
}

function succeeded(result) {
  return result.code === 0 && !result.timedOut && !result.overflow;
}

function cleanLines(text) {
  return text
    .replace(ANSI_SEQUENCE, '')
    .replace(CONTROL_CHARS, '')
    .split('\n')
    .map((entry) => entry.trimEnd())
    .filter((entry) => entry !== '');
}

/**
 * Count the Jest processes in a `ps -eo args` listing: the lines that contain `jest`.
 *
 * @param {string} text - The listing
 * @returns {number} The number of lines that contain `jest`
 * @example
 * countJestProcesses('node jest.js\nbash\n'); // 1
 */
export function countJestProcesses(text) {
  return String(text).split('\n').filter((entry) => entry.includes('jest')).length;
}

/**
 * Read what the gate prints from Jest's output: the last `Test Suites:` and `Tests:` lines, and
 * the paths of the `FAIL <path>` lines (once each, in order).
 *
 * @param {string} text - Jest's stdout and stderr together
 * @returns {{suites: (string|null), tests: (string|null), failed: Array<string>}} The parsed parts
 * @example
 * parseJestOutput('FAIL tests/a.test.js\nTests:       1 failed, 1 total').failed; // ['tests/a.test.js']
 */
export function parseJestOutput(text) {
  let suites = null;
  let tests = null;
  const failed = [];
  for (const entry of cleanLines(String(text))) {
    const summary = SUMMARY_LINE.exec(entry);
    if (summary !== null) {
      if (summary[1] === 'Tests') {
        tests = entry.trim();
      } else {
        suites = entry.trim();
      }
      continue;
    }
    const fail = FAIL_LINE.exec(entry);
    if (fail !== null && !failed.includes(fail[1])) {
      failed.push(fail[1]);
    }
  }
  return { suites, tests, failed };
}

// Escape a path for Jest's `--testPathPatterns` (a regular expression).
function escapeForPattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toPosix(path) {
  return path.split(sep).join('/');
}

// The package directory: under the project root after symbolic links are resolved, and a directory.
function resolvePackageDir(projectRoot, packagePath) {
  const root = realpathSync(projectRoot);
  const target = resolve(root, packagePath);
  let real;
  try {
    real = realpathSync(target);
  } catch {
    return null;
  }
  // >! The real path must lie inside the project, so a link cannot point the gate elsewhere.
  if (real !== root && !real.startsWith(root + sep)) {
    return null;
  }
  return statSync(real).isDirectory() ? real : null;
}

async function countProcesses(execFileFn, env, timeoutMs) {
  try {
    const result = await runCommand(execFileFn, 'ps', ['-eo', 'args'], { cwd: undefined, env, timeoutMs: Math.min(timeoutMs, PS_TIMEOUT_MS) });
    return succeeded(result) ? countJestProcesses(result.stdout) : null;
  } catch (error) {
    if (error instanceof GateSetupError) {
      return null;
    }
    throw error;
  }
}

function countText(count) {
  return count === null ? 'unknown' : String(count);
}

// Run each failing known-flake file once alone with its seed. Returns true when every one passed.
async function rerunFlakes(deps, packageDir, jestEnv, flakes) {
  let allPassed = true;
  for (const flake of flakes) {
    const pattern = escapeForPattern(toPosix(relative(packageDir, resolve(deps.realRoot, flake.file))));
    const result = await runCommand(deps.execFileFn, 'node', [
      '--experimental-vm-modules', JEST_BINARY, `--testPathPatterns=${pattern}`
    ], {
      cwd: packageDir, env: { ...jestEnv, FC_SEED: String(flake.seed) }, timeoutMs: deps.timeoutMs
    });
    const passed = succeeded(result);
    allPassed = allPassed && passed;
    line(`flake re-run ${flake.file}: ${passed ? 'pass' : 'fail'}`);
  }
  return allPassed;
}

// The `knownFlakes` entries for the failing paths, or null when any failing path is not a known
// flake (or nothing failed by name, as with a crash).
function matchFlakes(deps, packageDir, failedPaths) {
  if (failedPaths.length === 0) {
    return null;
  }
  const matched = [];
  for (const failedPath of failedPaths) {
    const repoPath = toPosix(relative(deps.realRoot, resolve(packageDir, failedPath)));
    const flake = deps.knownFlakes.find((entry) => entry.file === repoPath);
    if (flake === undefined) {
      return null;
    }
    matched.push(flake);
  }
  return matched;
}

async function gateNpm(deps, entry, environment) {
  const packageDir = resolvePackageDir(deps.projectRoot, entry.path);
  if (packageDir === null) {
    stop(`package ${entry.path} not found`);
    return false;
  }
  const before = await countProcesses(deps.execFileFn, deps.baseEnv, deps.timeoutMs);
  line(`jest processes before=${countText(before)}`);
  let ok = true;

  if (!existsSync(join(packageDir, 'node_modules'))) {
    const ci = await runCommand(deps.execFileFn, 'npm', ['ci', '--include=dev', '--ignore-scripts'], {
      cwd: packageDir, env: deps.baseEnv, timeoutMs: deps.timeoutMs
    });
    line(`npm ci exit=${exitText(ci)}`);
    if (!succeeded(ci)) {
      stop(`npm ci failed in ${entry.path}`);
      return false;
    }
  }

  const lint = await runCommand(deps.execFileFn, 'npm', ['run', 'lint'], {
    cwd: packageDir, env: deps.baseEnv, timeoutMs: deps.timeoutMs
  });
  line(`lint exit=${exitText(lint)}`);
  if (!succeeded(lint)) {
    ok = false;
    // Masked by output.mjs like every line. The tail shows what failed without a log of the run.
    cleanLines(`${lint.stdout}\n${lint.stderr}`).slice(-LINT_TAIL_LINES).forEach((entryLine) => line(`lint> ${entryLine}`));
  }

  if (!existsSync(join(packageDir, JEST_BINARY))) {
    stop(`jest binary not found in ${entry.path}`);
    return false;
  }
  const jestEnv = { ...deps.baseEnv, NODE_ENV: 'test', DEPLOY_ENVIRONMENT: environment };
  const jest = await runCommand(deps.execFileFn, 'node', ['--experimental-vm-modules', JEST_BINARY], {
    cwd: packageDir, env: jestEnv, timeoutMs: deps.timeoutMs
  });
  const parsed = parseJestOutput(`${jest.stdout}\n${jest.stderr}`);
  if (parsed.suites !== null) {
    line(parsed.suites);
  }
  if (parsed.tests !== null) {
    line(parsed.tests);
  }
  if (!succeeded(jest)) {
    ok = false;
    parsed.failed.slice(0, FAIL_LINES_MAX).forEach((failedPath) => line(`FAIL ${failedPath}`));
    if (parsed.failed.length > FAIL_LINES_MAX) {
      line(`FAIL (${parsed.failed.length - FAIL_LINES_MAX} more)`);
    }
  }
  line(`jest exit=${exitText(jest)}`);

  // Known flakes (Requirement 9.2): only when every failing file is listed. The re-run is
  // information; the gate still fails, because the Build stage would fail on the same run.
  if (!succeeded(jest) && !jest.timedOut && !jest.overflow) {
    const flakes = matchFlakes(deps, packageDir, parsed.failed);
    if (flakes !== null) {
      await rerunFlakes(deps, packageDir, jestEnv, flakes);
    }
  }

  const after = await countProcesses(deps.execFileFn, deps.baseEnv, deps.timeoutMs);
  line(`jest processes after=${countText(after)}`);
  if (before !== null && after !== null && after > before) {
    warn(`jest processes grew (${before} to ${after})`);
  }
  return ok;
}

async function gatePython(deps, entry) {
  const packageDir = resolvePackageDir(deps.projectRoot, entry.path);
  if (packageDir === null) {
    stop(`package ${entry.path} not found`);
    return false;
  }
  const result = await runCommand(deps.execFileFn, 'python3', [
    '-m', 'unittest', 'discover', '-s', entry.path, '-p', entry.pattern
  ], {
    cwd: deps.projectRoot, env: { ...deps.baseEnv, PYTHONDONTWRITEBYTECODE: '1' }, timeoutMs: deps.timeoutMs
  });
  const lines = cleanLines(`${result.stdout}\n${result.stderr}`);
  const ran = lines.findLast((entryLine) => UNITTEST_RAN.test(entryLine));
  const outcome = lines.findLast((entryLine) => UNITTEST_RESULT.test(entryLine));
  if (ran !== undefined) {
    line(ran);
  }
  if (outcome !== undefined) {
    line(outcome);
  }
  line(`unittest exit=${exitText(result)}`);
  return succeeded(result);
}

/**
 * Run `local gate <package|all> <TEST|PROD>`.
 *
 * For each selected `gate.packages` entry (Manifest order for `all`) it prints `package <path>
 * (<kind>)`, then the lines of its kind: for `npm` the Jest process counts, `npm ci exit=<n>`
 * when it ran, `lint exit=<n>`, Jest's `Test Suites:` and `Tests:` lines, `FAIL <path>` lines,
 * `jest exit=<n>`, and `flake re-run <file>: pass|fail`; for `python-unittest` the `Ran` and
 * result lines and `unittest exit=<n>`. It runs every selected package even after a failure, then
 * prints `gate ok`, or `STOP: gate failed <path>` for each failed package.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Object} ctx.manifest - The Manifest (`gate` and `knownFlakes`)
 * @param {string} ctx.projectRoot - The project root
 * @param {Function} [ctx.gateExec] - Replaces `execFile` (tests)
 * @param {number} [ctx.gateTimeoutMs=300000] - Replaces the step timeout (tests)
 * @param {Object} [ctx.gateEnv=process.env] - The environment PATH, HOME, LANG, and TMPDIR come from
 * @param {Array<string>} args - `[packageOrAll, deployEnvironment]`
 * @returns {Promise<number>} `0` when every package passed, `1` after a failure, `2` for an
 *   environment the Manifest does not list, `3` when a needed command is not installed
 * @example
 * const code = await runGate(ctx, ['all', 'TEST']);
 */
export async function runGate(ctx, [selection, environment]) {
  const { manifest, projectRoot } = ctx;
  if (!manifest.gate.environments.includes(environment)) {
    refused('environment is not in gate.environments');
    return EXIT_REFUSED;
  }
  const entries = selection === 'all'
    ? manifest.gate.packages
    : manifest.gate.packages.filter((entry) => entry.path === selection);
  if (entries.length === 0) {
    refused('package is not in gate.packages');
    return EXIT_REFUSED;
  }
  const deps = {
    projectRoot,
    // The package directories are real paths, so paths between them and the root use the real root.
    realRoot: realpathSync(projectRoot),
    execFileFn: ctx.gateExec ?? nodeExecFile,
    timeoutMs: ctx.gateTimeoutMs ?? GATE_STEP_TIMEOUT_MS,
    baseEnv: baseEnv(ctx.gateEnv ?? process.env),
    knownFlakes: manifest.knownFlakes
  };
  const failed = [];
  try {
    for (const entry of entries) {
      line(`package ${entry.path} (${entry.kind})`);
      const ok = entry.kind === 'npm' ? await gateNpm(deps, entry, environment) : await gatePython(deps, entry);
      if (!ok) {
        failed.push(entry.path);
      }
    }
  } catch (error) {
    if (error instanceof GateSetupError) {
      stop(error.message);
      return EXIT_SETUP;
    }
    throw error;
  }
  if (failed.length === 0) {
    line('gate ok');
    return EXIT_OK;
  }
  failed.forEach((path) => stop(`gate failed ${path}`));
  return EXIT_STOP;
}
