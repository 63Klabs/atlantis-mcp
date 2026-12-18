// The Rule snippet of the agent-deploy kit (Requirement 14, design.md Section 16).
//
// `requiredRules` builds the shell rules the workspace permission file must hold. `local preflight`
// (check 5) compares a permission file with that list. `local rules` prints the same list as the
// YAML block a person adds to the workspace permission file, the target file, and the candidate
// files already under `~/.kiro/workspace-roots/`.
//
// >! This module only reads. It lists directory names under `~/.kiro/workspace-roots/` and writes
// >! nothing under `~/.kiro/settings/`, `.kiro/settings/`, or `~/.kiro/workspace-roots/`
// >! (Requirement 14.3). Kiro does not let an agent write the permission file, and the kit does not
// >! try: a person adds the block.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT_OK, EXIT_STOP, line, stop } from './output.mjs';

/** The path of the Shim, as the permission rules name it. */
export const SHIM_COMMAND = '.kiro/agent-deploy/ad';

/** The target file as the snippet writes it. The hash directory is chosen by Kiro and is not documented. */
export const TARGET_PATH = '~/.kiro/workspace-roots/<hash>/permissions.yaml';

/** The line that tells a person to add the block (design.md Section 16). */
export const ADD_BLOCK_LINE = 'Add this block under rules: in that file. Agents cannot write it.';

// Commands whose use on a Stage file is denied (Requirement 14.1).
const READERS = Object.freeze(['cat', 'head', 'tail', 'grep', 'sed', 'awk', 'cut', 'sort', 'diff']);

/**
 * The AWS write list: the deny patterns of the reference application's AGENT-DEPLOY.md, lines 276
 * to 298 (`0-0-8-version-scoped-rollback-alarms`), without the two `git push` lines, which depend
 * on the Manifest and are built in `requiredRules`. Each group has the comment printed above it.
 *
 * @type {ReadonlyArray<{comment: string, patterns: ReadonlyArray<string>}>}
 */
export const AWS_WRITE_DENIES = Object.freeze([
  Object.freeze({
    comment: 'no AWS write, also after a drill stop',
    patterns: Object.freeze([
      'aws *start-pipeline-execution*',
      'aws *retry-stage-execution*',
      'aws *stop-pipeline-execution*',
      'aws *set-alarm-state*',
      'aws *stop-deployment*',
      'aws *create-deployment*',
      'aws *delete-stack*',
      'aws *update-stack*',
      'aws *create-stack*',
      'aws *execute-change-set*',
      'aws *continue-update-rollback*',
      'aws *cancel-update-stack*',
      'aws cloudformation deploy*',
      'aws *update-distribution*',
      'aws *create-invalidation*'
    ])
  }),
  Object.freeze({
    comment: 'no SSM, Secrets Manager, or Cognito',
    patterns: Object.freeze([
      'aws ssm get-parameter*',
      'aws secretsmanager get-secret-value*',
      'aws cognito-idp *'
    ])
  })
]);

// A Stage branch after the first is reached only from the Stage before it (RA AGENT-DEPLOY.md
// lines 296 to 298 for `beta`): deny a push of the dev branch or HEAD to it.
function laterStagePushDenies(manifest) {
  const { devBranch } = manifest;
  return manifest.stageNames().slice(1).flatMap((name) => {
    const { branch } = manifest.stage(name);
    return [`git push * ${devBranch}:${branch}*`, `git push * HEAD:${branch}*`];
  });
}

// The deny rules in order, as groups. A group with a `comment` prints it above its patterns.
function denyGroups(manifest) {
  const { pushRemote, neverTouchRemotes } = manifest;
  return [
    {
      patterns: [
        'git push *main*', 'git push *--force*', 'git push * -f*', 'git push * +*', 'git push *--mirror*',
        'git push *--delete*', 'git push *--all*', `git push ${pushRemote} :*`,
        ...neverTouchRemotes.map((remote) => `git push ${remote} *`),
        'git rebase *', 'git reset *--hard*', 'git commit --amend*',
        '. ./.env-*', 'source *.env-*',
        ...READERS.map((command) => `${command} *.env-*`),
        'env', 'printenv', 'printenv *',
        'aws ssm *', 'aws secretsmanager *'
      ]
    },
    ...AWS_WRITE_DENIES.map((group) => ({ comment: group.comment, patterns: [...group.patterns] })),
    { comment: 'a later stage is reached only from the one before it', patterns: laterStagePushDenies(manifest) }
  ].filter((group) => group.patterns.length > 0);
}

/**
 * The shell rules the Rule snippet holds, built from the Manifest.
 *
 * - Allow: the Shim for `local` and for each Stage, and the three pushes: the dev branch, the dev
 *   branch to the first Stage's branch, and any ref to each later Stage's branch.
 * - Deny: the push, rebase, reset, and amend denies, a push to each `neverTouchRemotes` remote,
 *   sourcing and reading Stage files, `env` and `printenv`, `aws ssm` and `aws secretsmanager`,
 *   the AWS write list, and a push of the dev branch or HEAD to a later Stage's branch.
 *
 * @param {Object} manifest - A {@​link Manifest}
 * @returns {Array<{effect: ('allow'|'deny'), pattern: string}>} The rules, allow first
 * @example
 * requiredRules(manifest)[0]; // { effect: 'allow', pattern: '.kiro/agent-deploy/ad local *' }
 */
export function requiredRules(manifest) {
  const { pushRemote, devBranch } = manifest;
  const stageNames = manifest.stageNames();
  const rules = [{ effect: 'allow', pattern: `${SHIM_COMMAND} local *` }];
  for (const name of stageNames) {
    rules.push({ effect: 'allow', pattern: `${SHIM_COMMAND} ${name} *` });
  }
  rules.push({ effect: 'allow', pattern: `git push ${pushRemote} ${devBranch}` });
  stageNames.forEach((name, index) => {
    const { branch } = manifest.stage(name);
    rules.push({
      effect: 'allow',
      pattern: index === 0 ? `git push ${pushRemote} ${devBranch}:${branch}` : `git push ${pushRemote} *:refs/heads/${branch}`
    });
  });
  for (const group of denyGroups(manifest)) {
    group.patterns.forEach((pattern) => rules.push({ effect: 'deny', pattern }));
  }
  return rules;
}

// One YAML rule entry, indented to sit under `rules:`. Each pattern is a double-quoted scalar made
// with JSON.stringify, so a pattern can never end the scalar or add a key. Comment lines come from
// the fixed table above and hold no value.
function yamlEntry(effect, groups) {
  const lines = ['  - capability: shell', `    effect: ${effect}`, '    match:'];
  for (const group of groups) {
    if (group.comment !== undefined) {
      lines.push(`      # ${group.comment}`);
    }
    group.patterns.forEach((pattern) => lines.push(`      - ${JSON.stringify(pattern)}`));
  }
  return lines;
}

/**
 * The deterministic part of the `local rules` output: the target, the line that tells a person to
 * add the block, and the YAML block. `references/rules-snippet.md` holds this text for this
 * repository's Manifest, and a test compares the two.
 *
 * @param {Object} manifest - A {@​link Manifest}
 * @returns {Array<string>} The lines, without newlines
 * @example
 * buildRulesSnippet(manifest)[0]; // 'target: ~/.kiro/workspace-roots/<hash>/permissions.yaml'
 */
export function buildRulesSnippet(manifest) {
  const allow = requiredRules(manifest).filter((rule) => rule.effect === 'allow').map((rule) => rule.pattern);
  return [
    `target: ${TARGET_PATH}`,
    ADD_BLOCK_LINE,
    ...yamlEntry('allow', [{ patterns: allow }]),
    ...yamlEntry('deny', denyGroups(manifest))
  ];
}

const HASH_DIRECTORY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_CANDIDATES = 20;

/**
 * List the folders under `<home>/.kiro/workspace-roots/` that hold a `permissions.yaml`. Read only:
 * it lists names and checks that the file is a regular file, and opens nothing.
 *
 * @param {string} homeDir - The home directory
 * @returns {Array<string>} The folder names (at most 20), sorted; names with other characters are skipped
 * @example
 * findCandidateTargets('/home/dev'); // ['a1b2c3d4e5f60718']
 */
export function findCandidateTargets(homeDir) {
  if (typeof homeDir !== 'string' || homeDir === '') {
    return [];
  }
  let entries;
  try {
    entries = readdirSync(join(homeDir, '.kiro', 'workspace-roots'), { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!HASH_DIRECTORY.test(entry.name)) {
      continue;
    }
    try {
      if (lstatSync(join(homeDir, '.kiro', 'workspace-roots', entry.name, 'permissions.yaml')).isFile()) {
        found.push(entry.name);
      }
    } catch {
      // A folder with no permission file is not a candidate.
    }
  }
  return found.slice(0, MAX_CANDIDATES);
}

/**
 * `local rules`: print the Rule snippet for the Manifest, then the candidate target files (folder
 * names only). It writes nothing. With an invalid Manifest it prints the Manifest's `STOP` lines and
 * exits 1, because the rules come from the Manifest.
 *
 * @param {Object} ctx - The operation context (`manifest`, `bootstrap`; tests may set `homeDir`)
 * @returns {Promise<number>} `0` after the snippet, `1` when the Manifest is not valid
 * @example
 * const code = await runRules(ctx);
 */
export async function runRules(ctx) {
  const { manifest, bootstrap } = ctx;
  const errors = bootstrap?.manifestErrors ?? [];
  if (manifest === null || manifest === undefined || errors.length > 0 || (bootstrap?.majorMismatch ?? null) !== null) {
    errors.forEach((text) => stop(text));
    if (bootstrap?.majorMismatch) {
      stop(bootstrap.majorMismatch);
    }
    stop('rules need a valid manifest (run local preflight)');
    return EXIT_STOP;
  }
  buildRulesSnippet(manifest).forEach((text) => line(text));
  const candidates = findCandidateTargets(ctx.homeDir ?? process.env.HOME);
  if (candidates.length === 0) {
    line('candidates: none found under ~/.kiro/workspace-roots/');
  } else {
    candidates.forEach((name) => line(`candidate: ~/.kiro/workspace-roots/${name}/permissions.yaml`));
    if (candidates.length > 1) {
      line('several candidates: add the block to the file of this workspace');
    }
  }
  return EXIT_OK;
}
