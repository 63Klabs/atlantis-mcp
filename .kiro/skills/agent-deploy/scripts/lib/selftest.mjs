// `local selftest` of the agent-deploy kit (Requirement 1.6, design gap G5, runtime verification V6).
//
// For each external command the kit runs it prints `<command>: <version line>` or
// `<command>: missing`, then `gnu-only: none`. The last line states that the kit uses no GNU-only
// tool: its date arithmetic runs in Node (`lib/time.mjs`), so there is nothing else to list.
//
// >! The operation reads no Stage file, makes no AWS call, and starts each command only with
// >! `--version` through `execFile` (an argument array, no shell), a clean environment, and a
// >! timeout. The fixed argument means nothing from the Manifest or the caller reaches a command line.
import { execFile } from 'node:child_process';
import { EXIT_OK, line } from './output.mjs';

/** The external commands the kit runs, in the order `local selftest` prints them (design gap G5). */
export const SELFTEST_COMMANDS = Object.freeze(['node', 'bash', 'env', 'aws', 'git', 'curl', 'python3', 'ps']);

/** The line printed after the commands. */
export const GNU_ONLY_LINE = 'gnu-only: none';

const VERSION_TIMEOUT_MS = 10000;
const MAX_VERSION_CHARS = 120;
const NO_VERSION_LINE = 'found (no version line)';

// >! The version line is printed, so it is reduced to printable ASCII and a fixed length.
function firstLine(text) {
  const first = text.split('\n').map((entry) => entry.trim()).find((entry) => entry !== '');
  if (first === undefined) {
    return '';
  }
  return first.replace(/[^\x20-\x7e]/g, '').slice(0, MAX_VERSION_CHARS).trim();
}

/**
 * Ask one command for its version with `<command> --version`. `node` answers from the running
 * process, so it is never reported missing.
 *
 * @param {string} name - One of {@link SELFTEST_COMMANDS}
 * @returns {Promise<{found: boolean, text: string}>} `found: false` only when the command is not on
 *   PATH (`ENOENT`). `text` is the first line of its output, or empty when it printed none
 * @example
 * const { found, text } = await commandVersion('git'); // { found: true, text: 'git version 2.43.0' }
 */
export function commandVersion(name) {
  if (name === 'node') {
    return Promise.resolve({ found: true, text: process.version });
  }
  return new Promise((resolve) => {
    // >! execFile with an argument array, a clean environment, and a timeout: no shell, no inherited secret.
    execFile(name, ['--version'], {
      timeout: VERSION_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C.UTF-8' }
    }, (error, stdout, stderr) => {
      if (error && error.code === 'ENOENT') {
        resolve({ found: false, text: '' });
        return;
      }
      // A command that is present but rejects `--version` (for example a minimal `ps`) is not missing.
      resolve({ found: true, text: firstLine(`${stdout ?? ''}\n${stderr ?? ''}`) });
    });
  });
}

/**
 * `local selftest`: print the version line or `missing` of each external command, then
 * `gnu-only: none`. It is informational and exits 0 also when a command is missing, because the
 * `missing` text is the report; `local preflight` check 2 is the one that stops on a tool the
 * kit needs. It reads no Stage file and makes no AWS call.
 *
 * @param {Object} _ctx - The operation context built by ad.mjs (not used)
 * @param {Array} [_args=[]] - No arguments
 * @param {Object} [deps] - Test seam
 * @param {function(string): Promise<{found: boolean, text: string}>} [deps.commandVersion] - Replaces {@link commandVersion}
 * @returns {Promise<number>} `0`
 * @example
 * await runSelftest(ctx); // prints `node: v24.1.0`, `bash: GNU bash, version 5.2.21(1)-release ...`, ..., `gnu-only: none`
 */
export async function runSelftest(_ctx, _args = [], deps = {}) {
  const versionOf = deps.commandVersion ?? commandVersion;
  for (const name of SELFTEST_COMMANDS) {
    const { found, text } = await versionOf(name);
    if (!found) {
      line(`${name}: missing`);
    } else {
      line(`${name}: ${text === '' ? NO_VERSION_LINE : text}`);
    }
  }
  line(GNU_ONLY_LINE);
  return EXIT_OK;
}
