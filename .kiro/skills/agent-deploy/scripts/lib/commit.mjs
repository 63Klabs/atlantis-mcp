// `local commit <msg-file>` (design.md Section 14, Requirement 11).
//
//   1 refuse: nothing staged, prefix mismatch (the lock is taken by ad.mjs)
//   2 tree0 = git write-tree
//   3 the added lines of git diff --cached --no-renames -U0, with their paths
//   4 for each Stage: start `ad.mjs __scan <stage>` in a clean environment, stdin = the added text
//   5 any MATCH or failed child: no commit, exit 1
//   6 tree1 = git write-tree; a change since tree0 stops the commit
//   7 git commit -F <msg-file>; print and store the commit SHA
//
// The parent never holds a Stage value. Each child reads one Stage file and its Secrets, compares
// fixed strings, and prints only `scan ok` or `MATCH <NAME> in <path|message>`.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGit } from './git.mjs';
import {
  EXIT_OK, EXIT_STOP, line, stop, warn
} from './output.mjs';
import { readCommitPrefix } from './runfile.mjs';
import { parseAddedLines, parseScanOutput } from './scan.mjs';
import { setStateValue } from './state.mjs';

/** The time one Stage's scan child may run, in milliseconds. */
export const SCAN_CHILD_TIMEOUT_MS = 90000;
/** The most stdout the parent keeps from a scan child, in bytes. */
export const SCAN_CHILD_MAX_STDOUT = 1024 * 1024;
/** The time `git commit` may run (hooks included), in milliseconds. */
export const COMMIT_TIMEOUT_MS = 100000;

const MAX_MESSAGE_BYTES = 64 * 1024;
const TREE_ID = /^[0-9a-f]{40,64}$/;
// >! The child gets the names the Shim set and nothing else, plus the token.
const CHILD_ENV_NAMES = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AD_KIT_DIR'];

function gitOf(ctx) {
  const { pushRemote, neverTouchRemotes } = ctx.manifest;
  return createGit({ cwd: ctx.projectRoot, pushRemote, neverTouchRemotes, env: ctx.gitEnv ?? process.env });
}

// The message file is a regular file of at most 64 KiB. `msgFile` already passed the argument
// check (a real path inside the Run state), and the file is checked again here.
function readMessage(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_MESSAGE_BYTES) {
    return null;
  }
  const text = readFileSync(path, 'utf8');
  return { text, digest: createHash('sha256').update(text).digest('hex') };
}

function firstLine(text) {
  const end = text.search(/\r?\n/);
  return end === -1 ? text : text.slice(0, end);
}

/**
 * Start one Stage's scan child and collect what it prints. The payload goes to the child's stdin
 * and nothing is put in the arguments.
 *
 * @param {Object} options - Options
 * @param {string} options.nodePath - The Node binary
 * @param {string} options.adPath - Path of `ad.mjs`
 * @param {string} options.stageName - A Stage name from the Manifest
 * @param {Object.<string, string>} options.env - The child's environment, token included
 * @param {string} options.input - The JSON payload for stdin
 * @param {number} [options.timeoutMs=SCAN_CHILD_TIMEOUT_MS] - Timeout
 * @param {Function} [options.spawnFn=spawn] - Replaces `spawn` (tests only)
 * @returns {Promise<{code: (number|null), stdout: string}>} The exit code (`null` after a timeout, a signal,
 *   or a failure to start) and stdout. stderr is discarded
 * @example
 * const { code, stdout } = await runScanChild({ nodePath, adPath, stageName: 'test', env, input });
 */
export function runScanChild({
  nodePath, adPath, stageName, env, input, timeoutMs = SCAN_CHILD_TIMEOUT_MS, spawnFn = spawn
}) {
  return new Promise((resolve) => {
    let stdout = '';
    let overflow = false;
    let settled = false;
    const finish = (code) => {
      if (!settled) {
        settled = true;
        // Nothing more is read from the child, so its pipes are closed at once.
        child.stdout?.destroy();
        child.stdin?.destroy();
        resolve({ code: overflow ? null : code, stdout });
      }
    };
    let child;
    try {
      // >! spawn with an argument array and no shell: the Stage name is the only argument.
      child = spawnFn(nodePath, [adPath, '__scan', stageName], {
        env, stdio: ['pipe', 'pipe', 'ignore'], timeout: timeoutMs, killSignal: 'SIGKILL'
      });
    } catch {
      // A call that cannot start is an incomplete scan, and the error text is dropped.
      settled = true;
      resolve({ code: null, stdout: '' });
      return;
    }
    child.on('error', () => finish(null));
    child.stdout.on('data', (chunk) => {
      if (stdout.length + chunk.length > SCAN_CHILD_MAX_STDOUT) {
        overflow = true;
        child.kill('SIGKILL');
        return;
      }
      stdout += chunk.toString('utf8');
    });
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// The child's environment: the Shim's allowlisted names, the project root, and the token.
function childEnvironment(ctx, token) {
  const source = ctx.childEnv ?? process.env;
  const env = {};
  for (const name of CHILD_ENV_NAMES) {
    if (typeof source[name] === 'string') {
      env[name] = source[name];
    }
  }
  env.AD_PROJECT_ROOT = ctx.projectRoot;
  env.AD_INTERNAL = token;
  return env;
}

/**
 * The default scan of one Stage: a child process (design.md Section 14, step 4).
 *
 * @param {Object} ctx - The operation context (needs `kitDir`, `projectRoot`)
 * @param {string} stageName - A Stage name
 * @param {{files: Array<{path: string, text: string}>, message: string}} payload - The added text and the message
 * @returns {Promise<{kind: string, matches?: Array<{name: string, where: string}>}>} See {@link parseScanOutput}
 * @example
 * const result = await scanStageInChild(ctx, 'test', { files, message });
 */
export async function scanStageInChild(ctx, stageName, payload) {
  const token = randomBytes(32).toString('hex');
  const { code, stdout } = await runScanChild({
    nodePath: process.execPath,
    adPath: join(ctx.kitDir, 'scripts', 'ad.mjs'),
    stageName,
    env: childEnvironment(ctx, token),
    input: JSON.stringify({ token, files: payload.files, message: payload.message }),
    spawnFn: ctx.spawnFn ?? spawn
  });
  return parseScanOutput(stdout, code);
}

async function writeTree(git) {
  const { stdout } = await git.run(['write-tree']);
  const tree = stdout.trim();
  if (!TREE_ID.test(tree)) {
    stop('index could not be read');
    return null;
  }
  return tree;
}

/**
 * `local commit <msg-file>`: scan the staged diff and the message against every Stage's values,
 * and commit only when every scan is clean and the index did not change meanwhile.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`manifest`, `projectRoot`, `kitDir`)
 * @param {Array<string>} args - `[msgFile]`, a real path inside the current Run's state directory
 * @param {Object} [deps] - Test hooks
 * @param {function(Object, string, Object): Promise<Object>} [deps.scanStage=scanStageInChild] - Scans one Stage
 * @returns {Promise<number>} `0` after a commit, `1` after a `STOP` or a `MATCH`
 * @throws {StateError} When there is no Run, no Run file, or no commit prefix
 * @throws {GitCallError} When a git call fails or times out
 * @example
 * const code = await runCommit(ctx, ['/work/project/.agent-run/20261216t101500z/msg.txt']);
 */
export async function runCommit(ctx, [msgFile], { scanStage = scanStageInChild } = {}) {
  const git = gitOf(ctx);

  // Step 1.
  const staged = await git.run(['diff', '--cached', '--quiet'], { okCodes: [0, 1] });
  if (staged.code === 0) {
    stop('nothing staged');
    return EXIT_STOP;
  }
  const prefix = readCommitPrefix(ctx.projectRoot);
  const message = readMessage(msgFile);
  if (message === null) {
    stop('message file is not a regular file of at most 64 KiB');
    return EXIT_STOP;
  }
  // >! The refusal never prints the message.
  if (!firstLine(message.text).startsWith(prefix)) {
    stop('message does not start with the commit prefix');
    return EXIT_STOP;
  }

  // Steps 2 and 3.
  const tree0 = await writeTree(git);
  if (tree0 === null) {
    return EXIT_STOP;
  }
  const diff = await git.run([
    'diff', '--cached', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '-U0',
    '--src-prefix=a/', '--dst-prefix=b/'
  ]);
  const { files, binaryCount } = parseAddedLines(diff.stdout);
  if (binaryCount > 0) {
    warn(`${binaryCount} binary file(s) not scanned`);
  }
  const payload = { files, message: message.text };

  // Steps 4 and 5: each Stage in its own child, one after the other.
  let clean = true;
  for (const stageName of ctx.manifest.stageNames()) {
    const result = await scanStage(ctx, stageName, payload);
    if (result.kind === 'ok') {
      line(`scan ok ${stageName}`);
    } else if (result.kind === 'match') {
      clean = false;
      result.matches.forEach(({ name, where }) => line(`MATCH ${stageName} ${name} in ${where}`));
    } else {
      clean = false;
      stop(`scan incomplete ${stageName}`);
    }
  }
  if (!clean) {
    return EXIT_STOP;
  }

  // Step 6: the index and the message are what the scans saw.
  const tree1 = await writeTree(git);
  if (tree1 === null) {
    return EXIT_STOP;
  }
  if (tree1 !== tree0) {
    stop('index changed');
    return EXIT_STOP;
  }
  const again = readMessage(msgFile);
  if (again === null || again.digest !== message.digest) {
    stop('message changed');
    return EXIT_STOP;
  }

  // Step 7. No `--no-verify`, no `--amend`: hooks run, and the wrapper refuses an amend.
  await git.run(['commit', '--quiet', '-F', msgFile], { timeoutMs: COMMIT_TIMEOUT_MS });
  const sha = await git.resolveCommit('HEAD');
  if (sha === null) {
    stop('commit could not be read');
    return EXIT_STOP;
  }
  line(`commit ${sha}`);
  setStateValue(ctx.projectRoot, 'commitSha', sha);
  return EXIT_OK;
}
