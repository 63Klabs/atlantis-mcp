// Git calls for the agent-deploy kit (design.md Section 13, Requirement 9.6).
//
// Every call goes through `execFile` with an argument array and a timeout, never a shell. The
// wrapper allows a short list of verbs and refuses the ones Requirement 9.6 names (`push`,
// `rebase`, `reset`, `commit --amend`, `stash`), and any argument that names a remote in the
// Manifest's `neverTouchRemotes`. `fetch` may name only the push remote.
import { execFile, execFileSync } from 'node:child_process';

/** Default timeout of one git call, in milliseconds. */
export const GIT_TIMEOUT_MS = 30000;
/** Timeout of `git fetch`, in milliseconds. */
export const GIT_FETCH_TIMEOUT_MS = 60000;

const MAX_BUFFER = 8 * 1024 * 1024;
const EXIT_SETUP = 3;

// >! The allowlist: a verb that is not here is refused. The read verbs serve `refs`, `ride-along`,
// >! and `prepush`; `write-tree`, `commit`, `check-ignore`, `log`, `status`, and `ls-files` serve the
// >! commit gate, preflight, and extensions (tasks 3.3, 3.5, and 3.8).
const ALLOWED_VERBS = new Set([
  'rev-parse', 'rev-list', 'diff', 'fetch', 'merge-base', 'log', 'status', 'ls-files',
  'check-ignore', 'write-tree', 'commit'
]);
// Verbs Requirement 9.6 names. They get their own refusal text, but any verb off the allowlist is refused.
const NAMED_REFUSED_VERBS = new Set(['push', 'rebase', 'reset', 'stash']);
const VERB_TEXT = /^[a-z][a-z-]{0,30}$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
const BRANCH_TEXT = /^[A-Za-z0-9._/-]{1,200}$/;

/**
 * A git call that failed to run, timed out, or answered in an unexpected form. `stopText` is the
 * text after `STOP: ` and never holds an argument or a git message.
 */
export class GitCallError extends Error {
  /**
   * @param {string} stopText - The text after `STOP: `
   * @param {number} [exitCode=3] - The exit code
   */
  constructor(stopText, exitCode = EXIT_SETUP) {
    super(stopText);
    this.name = 'GitCallError';
    this.stopText = stopText;
    this.exitCode = exitCode;
  }
}

/**
 * The wrapper refused a git call (Requirement 9.6). It is a defect of the kit, not of the user's
 * input, so the exit code is 3.
 */
export class GitRefusedError extends GitCallError {
  /**
   * @param {string} stopText - The text after `STOP: `
   */
  constructor(stopText) {
    super(stopText, EXIT_SETUP);
    this.name = 'GitRefusedError';
  }
}

function verbText(verb) {
  return typeof verb === 'string' && VERB_TEXT.test(verb) ? verb : '<invalid>';
}

// Split one argument into the pieces that could name a ref: `a..b`, `a...b`, `^a`, `a~1`,
// `a:b`, `--remotes=a/*`.
function refPieces(arg) {
  return arg.replace(/^\+/, '').split(/\.\.\.?|[\^~:=]/);
}

function namesRemote(arg, remote) {
  return refPieces(arg).some((piece) => piece === remote
    || piece.startsWith(`${remote}/`)
    || piece.includes(`remotes/${remote}/`));
}

// `--amend` can be abbreviated to any unambiguous prefix of at least `--am`.
function isAmendOption(arg) {
  if (!arg.startsWith('--')) {
    return false;
  }
  const name = arg.split('=')[0];
  return name.length >= 4 && '--amend'.startsWith(name);
}

/**
 * Check a git argument list before it runs.
 *
 * @param {Array<string>} args - The arguments after `git`; `args[0]` is the verb
 * @param {Object} [options] - Options
 * @param {string} [options.pushRemote] - The only remote `fetch` may name
 * @param {Array<string>} [options.neverTouchRemotes=[]] - Remotes no argument may name
 * @returns {void}
 * @throws {GitRefusedError} For a verb off the allowlist, an option in front of the verb,
 *   `commit --amend`, a `fetch` that is not `fetch [--quiet] <pushRemote>`, or any argument that
 *   names a remote in `neverTouchRemotes`
 * @example
 * checkGitArgs(['push', 'origin'], { pushRemote: 'origin' }); // throws: git push is not allowed
 */
export function checkGitArgs(args, { pushRemote, neverTouchRemotes = [] } = {}) {
  if (!Array.isArray(args) || args.length === 0 || args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
    throw new GitRefusedError('git arguments are not valid');
  }
  const [verb, ...rest] = args;
  // >! The verb comes first: an option such as `-c core.sshCommand=...` or `-C` is refused.
  if (verb.startsWith('-')) {
    throw new GitRefusedError('git option before the verb is not allowed');
  }
  if (NAMED_REFUSED_VERBS.has(verb)) {
    throw new GitRefusedError(`git ${verb} is not allowed`);
  }
  if (!ALLOWED_VERBS.has(verb)) {
    throw new GitRefusedError(`git ${verbText(verb)} is not allowed`);
  }
  if (verb === 'commit') {
    // >! Options end at `--`; before it, `--amend` and every abbreviation of it are refused.
    const end = rest.indexOf('--');
    const options = end === -1 ? rest : rest.slice(0, end);
    if (options.some(isAmendOption)) {
      throw new GitRefusedError('git commit --amend is not allowed');
    }
  }
  for (const remote of neverTouchRemotes) {
    if (rest.some((arg) => namesRemote(arg, remote))) {
      throw new GitRefusedError('git call names a remote that must not be touched');
    }
  }
  if (verb === 'fetch') {
    // >! `fetch` with no remote fetches the branch's upstream or `origin`, which could be a remote
    // >! the Manifest forbids. It must name the push remote, and nothing else.
    const names = rest.filter((arg) => arg !== '--quiet');
    if (typeof pushRemote !== 'string' || names.length !== 1 || names[0] !== pushRemote
      || rest.length - names.length > 1) {
      throw new GitRefusedError('git fetch may name only the push remote');
    }
  }
}

/**
 * Check that a ref resolves, with `git rev-parse --verify`.
 *
 * @param {string} ref - A ref that already matches the `ref` argument pattern
 * @param {Object} [options] - Options
 * @param {string} [options.cwd=process.cwd()] - Directory of the repository
 * @returns {boolean} `true` when git resolves the ref, `false` when it does not or git fails
 * @example
 * revParseVerify('dev', { cwd: '/path/to/project' }); // true
 */
export function revParseVerify(ref, { cwd = process.cwd() } = {}) {
  try {
    // >! execFileSync with an argument array: no shell interprets the ref. --end-of-options
    // >! keeps git from reading a ref as an option.
    execFileSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', ref], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 30000
    });
    return true;
  } catch {
    return false;
  }
}

// >! The child gets what git needs and nothing else. GIT_TERMINAL_PROMPT=0 makes a missing
// >! credential fail instead of waiting for input. LC_ALL=C keeps the output in one form.
function gitEnvironment(env) {
  const out = { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'XDG_CONFIG_HOME']) {
    if (typeof env[name] === 'string') {
      out[name] = env[name];
    }
  }
  return out;
}

/**
 * Create the git wrapper for one repository.
 *
 * @param {Object} options - Options
 * @param {string} options.cwd - The repository (the project root)
 * @param {string} [options.pushRemote] - The Manifest's `pushRemote`; the only remote `fetch` may name
 * @param {Array<string>} [options.neverTouchRemotes=[]] - The Manifest's `neverTouchRemotes`
 * @param {Object.<string, string>} [options.env=process.env] - Source of PATH, HOME, and TMPDIR
 * @param {Function} [options.execFileFn=execFile] - Replaces `execFile` (tests only)
 * @returns {{run: function(Array<string>, Object=): Promise<{code: number, stdout: string}>,
 *   currentBranch: function(): Promise<string>, resolveCommit: function(string): Promise<(string|null)>,
 *   localBranchSha: function(string): Promise<(string|null)>, remoteBranchSha: function(string, string): Promise<(string|null)>,
 *   countBetween: function(string, string): Promise<number>, isAncestor: function(string, string): Promise<boolean>,
 *   changedPaths: function(string, string): Promise<Array<string>>, fetchPushRemote: function(): Promise<void>}} The wrapper
 * @example
 * const git = createGit({ cwd: projectRoot, pushRemote: 'origin', neverTouchRemotes: ['github'] });
 * const branch = await git.currentBranch();
 */
export function createGit({ cwd, pushRemote, neverTouchRemotes = [], env = process.env, execFileFn = execFile }) {
  const childEnv = gitEnvironment(env);

  /**
   * Run one git call.
   *
   * @param {Array<string>} args - The arguments after `git`
   * @param {Object} [options] - Options
   * @param {number} [options.timeoutMs=GIT_TIMEOUT_MS] - Timeout
   * @param {Array<number>} [options.okCodes=[0]] - Exit codes that are answers and not failures
   * @returns {Promise<{code: number, stdout: string}>} The exit code and stdout
   * @throws {GitRefusedError} When {@link checkGitArgs} refuses the call
   * @throws {GitCallError} `git <verb> failed`, `git <verb> timeout`, or `git not found`
   */
  function run(args, { timeoutMs = GIT_TIMEOUT_MS, okCodes = [0] } = {}) {
    checkGitArgs(args, { pushRemote, neverTouchRemotes });
    const verb = verbText(args[0]);
    return new Promise((resolve, reject) => {
      // >! execFile with an argument array: no shell interprets an argument.
      execFileFn('git', args, {
        cwd, env: childEnv, timeout: timeoutMs, maxBuffer: MAX_BUFFER, encoding: 'utf8'
      }, (error, stdout) => {
        if (!error) {
          resolve({ code: 0, stdout });
          return;
        }
        if (error.code === 'ENOENT') {
          reject(new GitCallError('git not found'));
        } else if (error.killed === true || error.signal) {
          reject(new GitCallError(`git ${verb} timeout`));
        } else if (typeof error.code === 'number' && okCodes.includes(error.code)) {
          resolve({ code: error.code, stdout: typeof stdout === 'string' ? stdout : '' });
        } else {
          // >! Only the verb is reported: git's message may name a path, a URL, or a value.
          reject(new GitCallError(`git ${verb} failed`));
        }
      });
    });
  }

  async function resolveCommit(ref) {
    if (typeof ref !== 'string' || ref === '' || ref.startsWith('-')) {
      throw new GitRefusedError('git ref is not valid');
    }
    const { code, stdout } = await run(
      ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { okCodes: [0, 1] }
    );
    const sha = stdout.trim();
    if (code !== 0) {
      return null;
    }
    if (!FULL_SHA.test(sha)) {
      throw new GitCallError('git rev-parse failed');
    }
    return sha;
  }

  return {
    run,

    /**
     * The current branch name, or `HEAD` when HEAD is detached.
     *
     * @returns {Promise<string>} The branch name
     */
    async currentBranch() {
      const { stdout } = await run(['rev-parse', '--abbrev-ref', 'HEAD']);
      const name = stdout.trim();
      if (!BRANCH_TEXT.test(name)) {
        throw new GitCallError('git rev-parse failed');
      }
      return name;
    },

    /**
     * Resolve a ref to a commit SHA.
     *
     * @param {string} ref - A ref name or SHA that is not an option
     * @returns {Promise<(string|null)>} The 40-character SHA, or `null` when the ref does not name a commit
     */
    resolveCommit,

    /**
     * @param {string} branch - A branch name
     * @returns {Promise<(string|null)>} The SHA of `refs/heads/<branch>`, or `null`
     */
    localBranchSha(branch) {
      return resolveCommit(`refs/heads/${branch}`);
    },

    /**
     * @param {string} remote - A remote name
     * @param {string} branch - A branch name
     * @returns {Promise<(string|null)>} The SHA of the remote-tracking ref (as of the last fetch), or `null`
     */
    remoteBranchSha(remote, branch) {
      return resolveCommit(`refs/remotes/${remote}/${branch}`);
    },

    /**
     * Count the commits in `to` that are not in `from` (`git rev-list --count from..to`).
     *
     * @param {string} from - A 40-character SHA
     * @param {string} to - A 40-character SHA
     * @returns {Promise<number>} The count
     */
    async countBetween(from, to) {
      if (!FULL_SHA.test(from) || !FULL_SHA.test(to)) {
        throw new GitRefusedError('git ref is not valid');
      }
      const { stdout } = await run(['rev-list', '--count', `${from}..${to}`]);
      const text = stdout.trim();
      if (!/^\d{1,9}$/.test(text)) {
        throw new GitCallError('git rev-list failed');
      }
      return Number(text);
    },

    /**
     * @param {string} ancestor - A 40-character SHA
     * @param {string} descendant - A 40-character SHA
     * @returns {Promise<boolean>} Whether `ancestor` is an ancestor of (or equal to) `descendant`
     */
    async isAncestor(ancestor, descendant) {
      if (!FULL_SHA.test(ancestor) || !FULL_SHA.test(descendant)) {
        throw new GitRefusedError('git ref is not valid');
      }
      const { code } = await run(['merge-base', '--is-ancestor', ancestor, descendant], { okCodes: [0, 1] });
      return code === 0;
    },

    /**
     * The paths that differ between two commits, with renames shown as a delete and an add.
     *
     * @param {string} base - A 40-character SHA
     * @param {string} head - A 40-character SHA
     * @returns {Promise<Array<string>>} The paths, in git's order
     */
    async changedPaths(base, head) {
      if (!FULL_SHA.test(base) || !FULL_SHA.test(head)) {
        throw new GitRefusedError('git ref is not valid');
      }
      // >! -z: a path with a newline or a quote is one item and is never unquoted by a parser here.
      const { stdout } = await run(['diff', '--name-only', '-z', '--no-renames', base, head, '--']);
      return stdout.split('\0').filter((path) => path !== '');
    },

    /**
     * `git fetch --quiet <pushRemote>`.
     *
     * @returns {Promise<void>}
     * @throws {GitRefusedError} When the wrapper has no push remote, or it is a remote that must not be touched
     */
    async fetchPushRemote() {
      await run(['fetch', '--quiet', pushRemote], { timeoutMs: GIT_FETCH_TIMEOUT_MS });
    }
  };
}
