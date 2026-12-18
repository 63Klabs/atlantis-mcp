// Branch positions for `local refs` and `local preflight` (design.md Section 13 and 15,
// Requirement 9.3). No network call: the remote side is the remote-tracking ref as of the last fetch.

const SHORT_SHA_LENGTH = 7;

/**
 * The short form of a SHA, or `missing` when there is none.
 *
 * @param {(string|null)} sha - A 40-character SHA or `null`
 * @returns {string} The first 7 characters, or `missing`
 * @example
 * shortSha('0123456789abcdef0123456789abcdef01234567'); // '0123456'
 */
export function shortSha(sha) {
  return sha === null ? 'missing' : sha.slice(0, SHORT_SHA_LENGTH);
}

/**
 * `level`, `behind <n>`, `ahead <n>`, or `ahead <a> behind <b>`, from the commit counts between a
 * local branch and its remote-tracking ref. `unknown` when either one is missing.
 *
 * @param {Object} git - The git wrapper of `createGit`
 * @param {(string|null)} local - SHA of the local branch
 * @param {(string|null)} remote - SHA of the remote-tracking ref
 * @returns {Promise<string>} The position
 * @example
 * await position(git, localSha, remoteSha); // 'level'
 */
export async function position(git, local, remote) {
  if (local === null || remote === null) {
    return 'unknown';
  }
  if (local === remote) {
    return 'level';
  }
  const behind = await git.countBetween(local, remote);
  const ahead = await git.countBetween(remote, local);
  if (ahead === 0) {
    return `behind ${behind}`;
  }
  return behind === 0 ? `ahead ${ahead}` : `ahead ${ahead} behind ${behind}`;
}

/**
 * Read the current branch and the positions of the dev branch and every Stage branch.
 *
 * @param {Object} git - The git wrapper of `createGit`
 * @param {Object} manifest - A {@link Manifest}
 * @returns {Promise<{current: string, rows: Array<{branch: string, local: (string|null), remote: (string|null), position: string}>}>}
 *   The current branch and one row per distinct branch, the dev branch first
 * @throws {GitCallError} When a git call fails or times out
 * @example
 * const { current, rows } = await collectRefs(git, manifest);
 */
export async function collectRefs(git, manifest) {
  const { pushRemote, devBranch } = manifest;
  const current = await git.currentBranch();
  const branches = [...new Set([devBranch, ...manifest.stageNames().map((name) => manifest.stage(name).branch)])];
  const rows = [];
  for (const branch of branches) {
    const local = await git.localBranchSha(branch);
    const remote = await git.remoteBranchSha(pushRemote, branch);
    rows.push({ branch, local, remote, position: await position(git, local, remote) });
  }
  return { current, rows };
}
