// Module `local` of the agent-deploy kit (design.md Sections 2 and 13).
//
// Implemented here: `refs` and `ride-along` (task 3.1), `gate` (task 3.2, in lib/gate.mjs), and
// `commit` and the hidden `__scan` (task 3.3, in lib/commit.mjs and lib/scan.mjs), and `run-start`
// and `state` (task 3.4, on lib/state.mjs), `preflight` (task 3.5, in lib/preflight.mjs),
// `rules` (task 3.6, in lib/rules.mjs), `hook` (task 3.7, in hooks/pretooluse-guard.mjs), and
// `selftest` (task 3.9, in lib/selftest.mjs). An operation without a handler prints a clear STOP
// and exits with the setup code, so a call never looks like a pass.
//
// Context also used by `preflight`: ctx.bootstrap, ctx.kitDir, ctx.parentEnvNames (G1).
//
// Context used (set by ad.mjs):
//   ctx.manifest     `pushRemote`, `neverTouchRemotes`, `devBranch`, and the Stage branches
//   ctx.projectRoot  the repository and the Run state
//   ctx.kitVersion   the Kit version `run-start` records
// Tests may also set `ctx.gitEnv`, the environment git takes PATH and HOME from.
import { runCommit } from '../lib/commit.mjs';
import { runGate } from '../lib/gate.mjs';
import { createGit } from '../lib/git.mjs';
import { currentMask } from '../lib/mask.mjs';
import { runPreflight } from '../lib/preflight.mjs';
import { collectRefs, shortSha } from '../lib/refs.mjs';
import { runRules } from '../lib/rules.mjs';
import { runSelftest } from '../lib/selftest.mjs';
import {
  EXIT_OK, EXIT_SETUP, EXIT_STOP, line, stop
} from '../lib/output.mjs';
import { outsideRideAlong, readRunFile, rideAlongStopTexts } from '../lib/runfile.mjs';
import { collectScanValues, findMatches } from '../lib/scan.mjs';
import { StateError, currentRunId, readState, startRun } from '../lib/state.mjs';
import { RUN_ID_PATTERN, parseTime } from '../lib/time.mjs';

function gitOf(ctx) {
  const { pushRemote, neverTouchRemotes } = ctx.manifest;
  return createGit({ cwd: ctx.projectRoot, pushRemote, neverTouchRemotes, env: ctx.gitEnv ?? process.env });
}

/**
 * `local refs`: print the current branch, then for the dev branch and every Stage branch the short
 * SHAs of the local branch and of `<pushRemote>/<branch>` (as of the last fetch), and their
 * position. It makes no network call. When the current branch is not the dev branch it prints
 * `STOP: not on <devBranch>` last.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @returns {Promise<number>} `0` on the dev branch, `1` after `STOP: not on <devBranch>`
 * @throws {GitCallError} When a git call fails or times out
 * @example
 * const code = await refs(ctx);
 */
async function refs(ctx) {
  const { devBranch } = ctx.manifest;
  const { current, rows } = await collectRefs(gitOf(ctx), ctx.manifest);
  line(`branch ${current}`);
  for (const row of rows) {
    line(`${row.branch} local ${shortSha(row.local)} remote ${shortSha(row.remote)} ${row.position}`);
  }
  if (current !== devBranch) {
    stop(`not on ${devBranch}`);
    return EXIT_STOP;
  }
  return EXIT_OK;
}

/**
 * `local ride-along <base> <head>`: print `ride-along ok`, or `STOP: ride-along <path>` for each
 * path changed between the two refs that is outside the Run file's `rideAlong` globs.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[base, head]`
 * @returns {Promise<number>} `0` after `ride-along ok`, `1` after a `STOP`
 * @throws {StateError} When there is no current Run or no usable Run file
 * @throws {GitCallError} When a git call fails or times out
 * @example
 * const code = await rideAlong(ctx, ['origin/test', 'HEAD']);
 */
async function rideAlong(ctx, [base, head]) {
  const { rideAlong: globs } = readRunFile(ctx.projectRoot);
  const git = gitOf(ctx);
  const baseSha = await git.resolveCommit(base);
  const headSha = await git.resolveCommit(head);
  if (baseSha === null || headSha === null) {
    stop('ref does not name a commit');
    return EXIT_STOP;
  }
  const outside = outsideRideAlong(await git.changedPaths(baseSha, headSha), globs);
  if (outside.length === 0) {
    line('ride-along ok');
    return EXIT_OK;
  }
  rideAlongStopTexts(outside).forEach((text) => stop(text));
  return EXIT_STOP;
}

/**
 * `ad __scan <stage>` (the commit gate's child, design.md Section 14): build this Stage's value
 * list, compare each value with the added text and the message from stdin, and print `scan ok`
 * or `MATCH <NAME> in <path|message>`. ad.mjs has already checked the token, run the Stage
 * pre-checks, and put the payload in `ctx.scanInput`.
 *
 * @param {Object} ctx - The operation context (`stage`, `naming`, `withSecret`, `scanInput`)
 * @returns {Promise<number>} `0` after `scan ok`, `1` after at least one `MATCH`
 * @throws {SecretError} When a Secret cannot be read
 * @throws {AwsCallError} When a Lookup's stack cannot be described
 * @example
 * const code = await scan(ctx);
 */
async function scan(ctx) {
  const values = await collectScanValues(ctx);
  // >! Each value is registered with the masker for the rest of this process, so a path or a name
  // >! that holds a value prints as `${NAME}` and never raw. The Secret's own entry ended with
  // >! `withSecret`. A PII value is masked as a plain value here: a withheld line would hide a MATCH.
  const mask = currentMask();
  for (const { name, value } of values) {
    mask?.addValue(name, value);
  }
  const matches = findMatches(values, ctx.scanInput);
  if (matches.length === 0) {
    line('scan ok');
    return EXIT_OK;
  }
  matches.forEach(({ name, where }) => line(`MATCH ${name} in ${where}`));
  return EXIT_STOP;
}

/**
 * `local run-start <spec-dir>`: create a Run (`.agent-run/<run-id>/`, `state.json`, `current`)
 * for the spec directory and print the Run ID (Requirement 12.2). The spec directory has already
 * passed the `specDir` validator, which returns its real path under `.kiro/specs/`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`projectRoot`, `kitVersion`)
 * @param {Array<string>} args - `[specDir]`, the real path of the spec directory
 * @returns {Promise<number>} `0` after the Run ID is printed
 * @throws {StateError} When `.agent-run/` is not ignored by git (exit 3), or a Run with this ID
 *   already exists because two Runs started in the same second (exit 1)
 * @example
 * await runStart(ctx, ['/work/project/.kiro/specs/0-0-8-agent-deploy-kit']); // prints 20261216t101500z
 */
async function runStart(ctx, [specDir]) {
  const { runId } = startRun(ctx.projectRoot, specDir, { kitVersion: ctx.kitVersion });
  line(runId);
  return EXIT_OK;
}

// >! `state.json` is hand-editable, so each field is checked again before it is printed. The
// >! carried values were already checked against the allowlist by `readState`.
function checkedStateHeader(state) {
  const { runId, specDir, kitVersion, startedAt } = state;
  const valid = RUN_ID_PATTERN.test(runId)
    && typeof specDir === 'string' && /^[A-Za-z0-9_./-]{1,200}$/.test(specDir)
    && typeof kitVersion === 'string' && /^\d+\.\d+\.\d+$/.test(kitVersion)
    && parseTime(startedAt) !== null;
  if (!valid) {
    throw new StateError('run state is not valid', EXIT_SETUP);
  }
  return { runId, specDir, kitVersion, startedAt };
}

/**
 * `local state`: print the current Run's `state.json` (Requirement 12.5), or `none` when there is
 * no current Run. Only the five documented fields are printed, as JSON.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`projectRoot`, `manifest`)
 * @returns {Promise<number>} `0`, also after `none`
 * @throws {StateError} When the Run state is missing, too widely readable, or not valid (exit 3)
 * @example
 * await showState(ctx); // prints the JSON of .agent-run/<run-id>/state.json
 */
async function showState(ctx) {
  if (currentRunId(ctx.projectRoot) === null) {
    line('none');
    return EXIT_OK;
  }
  const state = readState(ctx.projectRoot, { stages: ctx.manifest.stageNames() });
  const printed = { ...checkedStateHeader(state), values: state.values };
  JSON.stringify(printed, null, 2).split('\n').forEach((text) => line(text));
  return EXIT_OK;
}

/**
 * `local hook` (Requirement 15.1): run `scripts/hooks/pretooluse-guard.mjs` of this Kit with the
 * event on stdin. The script is loaded here, not at start-up, so the other operations do not
 * depend on it. A failure to load it reaches ad.mjs, which reports a kit error for `local hook`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} [args=[]] - No arguments
 * @returns {Promise<number>} The hook's exit code: `0` to allow, `2` to block or for a kit error in `enforce` mode
 * @example
 * const code = await runGuardHook(ctx);
 */
async function runGuardHook(ctx, args = []) {
  const { runHook } = await import('../hooks/pretooluse-guard.mjs');
  return runHook(ctx, args);
}

// An operation of this module without a handler (a safeguard: every registry entry has one).
async function notImplemented(ctx) {
  stop(`${ctx.op.name} is not implemented yet`);
  return EXIT_SETUP;
}

const HANDLERS = Object.freeze({
  __scan: scan,
  commit: runCommit,
  gate: runGate,
  hook: runGuardHook,
  preflight: runPreflight,
  refs,
  'ride-along': rideAlong,
  rules: runRules,
  selftest: runSelftest,
  'run-start': runStart,
  state: showState
});

/**
 * Run one operation of this module.
 *
 * @param {Object} ctx - The context ad.mjs builds; `ctx.op` is the registry entry
 * @param {Array} [args=[]] - The validated arguments
 * @returns {Promise<number>} The exit code: 0 ok, 1 a failed check, 3 for an operation not implemented yet
 * @example
 * await run({ op: { name: 'refs' }, manifest, projectRoot }); // prints the branch positions
 */
export async function run(ctx, args = []) {
  const handler = Object.hasOwn(HANDLERS, ctx.op.name) ? HANDLERS[ctx.op.name] : notImplemented;
  return handler(ctx, args);
}
