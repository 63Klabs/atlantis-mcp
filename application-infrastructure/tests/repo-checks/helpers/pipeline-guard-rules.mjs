/**
 * Pure rule functions for the pipeline guard test (pipeline-guard.jest.mjs).
 *
 * Each rule takes parsed inputs and returns failure lines of the form
 * `<path>: <rule id> <rule text> (see docs/developer/testing.md)`. A rule that finds nothing wrong
 * returns an empty array. No rule reads a file, starts a process, or uses the network; the suite
 * gathers the inputs. This file is not named like a test, so Jest does not collect it.
 *
 * Rules (0-0-8-prune-tests-and-ensure-automation Requirement 15):
 *   G1 Dependabot coverage   G2 Placement             G3 Test files discovered
 *   G4 Conventions           G5 Gating suffixes       G6 No skipped tests
 *   G7 Python manifests      G8 Install flags         G9 Allowlist entries
 *
 * @module helpers/pipeline-guard-rules
 */

const DOCS = 'see docs/developer/testing.md';

/** The command that leaves a package's block and returns to the repository root. */
export const ROOT_CD = 'cd "$CODEBUILD_SRC_DIR"';
/** The install command the test packages must use (Requirement 15.9). */
export const INSTALL = 'npm ci --include=dev --ignore-scripts';

const BUILD_PATH = 'application-infrastructure/buildspec.yml';
const POSTDEPLOY_PATH = 'application-infrastructure/buildspec-postdeploy.yml';
const DEPENDABOT_PATH = '.github/dependabot.yml';
const FUNCTION_LOOP_MARKER = 'for func_dir in application-infrastructure/src/lambda/*/; do';
const LAYER_LOOP_MARKER = 'application-infrastructure/src/lambda/layers/*/';
const PYTHON_ENTRY_MARKER = 'python3 -m unittest discover -s application-infrastructure/build-scripts';
const RELEASE_VERSION_MARKER = 'build-scripts/write_release_version.py';
const REPO_CHECKS_DIR = 'application-infrastructure/tests/repo-checks';
const POSTDEPLOY_DIRS = [
  'application-infrastructure/src/static',
  'application-infrastructure/tests/postdeploy-verify',
  'application-infrastructure/tests/postdeploy'
];

/**
 * Build one failure line.
 *
 * @param {string} path - File the failure belongs to, relative to the repository root
 * @param {string} id - Rule id, for example `G5`
 * @param {string} text - What is wrong
 * @returns {string} The failure line
 */
function failure(path, id, text) {
  return `${path}: ${id} ${text} (${DOCS})`;
}

/**
 * The exact `cd` line of a package block in a buildspec.
 *
 * @param {string} packageDir - Package directory relative to the repository root
 * @returns {string} The `cd` line
 */
export function cdLine(packageDir) {
  return `cd "$CODEBUILD_SRC_DIR/${packageDir}"`;
}

/**
 * Index of the first install command (`npm ci` or `npm install`) after a block's `cd` line and
 * before the block's closing `cd` to the repository root. Returns -1 when the block has none.
 *
 * @param {string[]} commands - `pre_build` commands in order
 * @param {number} cdIndex - Index of the block's `cd` line
 * @returns {number} Index of the install command, or -1
 */
export function installAfter(commands, cdIndex) {
  for (let i = cdIndex + 1; i < commands.length && commands[i] !== ROOT_CD; i += 1) {
    if (/^npm (ci|install)\b/.test(commands[i])) {
      return i;
    }
  }
  return -1;
}

/**
 * Convert a Jest `testMatch` glob to a regular expression. Only `**` followed by a slash, `*`,
 * and `.` are supported; anything else returns null.
 *
 * @param {string} glob - Glob such as `**\/tests/**\/*.test.js`
 * @returns {RegExp|null} Anchored expression, or null for unsupported syntax
 */
export function globToRegExp(glob) {
  if (/[?[\]{}()!+@|]/.test(glob)) {
    return null;
  }
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    if (glob.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (glob[i] === '*') {
      source += '[^/]*';
    } else if (glob[i] === '.') {
      source += '\\.';
    } else if (/[\w/-]/.test(glob[i])) {
      source += glob[i];
    } else {
      return null;
    }
  }
  return new RegExp(`^${source}$`);
}

/**
 * Collect the quoted strings of the array literal that follows `key:` in a Jest config text.
 * The array is found by bracket depth, with string contents skipped.
 *
 * @param {string} text - Contents of `jest.config.js`
 * @param {string} key - Property name, for example `testMatch`
 * @returns {string[]|null} The strings, or null when the property is not a literal array
 */
export function extractArray(text, key) {
  const start = new RegExp(`\\b${key}\\s*:\\s*\\[`).exec(text);
  if (!start) {
    return null;
  }
  const items = [];
  let depth = 1;
  let i = start.index + start[0].length;
  while (i < text.length && depth > 0) {
    const char = text[i];
    if (char === '\'' || char === '"') {
      const end = text.indexOf(char, i + 1);
      if (end === -1) {
        return null;
      }
      items.push(text.slice(i + 1, end));
      i = end + 1;
    } else {
      if (char === '[') {
        depth += 1;
      } else if (char === ']') {
        depth -= 1;
      }
      i += 1;
    }
  }
  return depth === 0 ? items : null;
}

/**
 * G1 Dependabot coverage (Requirement 15.2): the package directories equal the `directories`
 * list of the single npm block, and each listed directory has a `package.json`.
 *
 * @param {string[]} packageDirs - Directories with a package.json, relative to the repository root
 * @param {Object} dependabot - Parsed `.github/dependabot.yml`
 * @returns {string[]} Failure lines
 */
export function ruleG1(packageDirs, dependabot) {
  const failures = [];
  const updates = Array.isArray(dependabot && dependabot.updates) ? dependabot.updates : [];
  const npmBlocks = updates.filter((u) => u['package-ecosystem'] === 'npm');
  if (npmBlocks.length !== 1) {
    return [failure(DEPENDABOT_PATH, 'G1', `Dependabot coverage: expected one npm block, found ${npmBlocks.length}`)];
  }
  const listed = new Set(npmBlocks[0].directories || []);
  const actual = new Set(packageDirs.map((dir) => `/${dir}`));
  for (const dir of actual) {
    if (!listed.has(dir)) {
      failures.push(failure(DEPENDABOT_PATH, 'G1', `Dependabot coverage: ${dir} has a package.json but is not in the npm directories list`));
    }
  }
  for (const dir of listed) {
    if (!actual.has(dir)) {
      failures.push(failure(DEPENDABOT_PATH, 'G1', `Dependabot coverage: ${dir} is listed but has no package.json`));
    }
  }
  return failures;
}

/**
 * G2 Placement (Requirement 15.3): each package runs where the pipeline puts it, matched by its
 * exact `cd` line or by the loop that visits it.
 *
 * @param {string[]} packageDirs - Directories with a package.json, relative to the repository root
 * @param {string[]} buildCommands - `pre_build` commands of `buildspec.yml`
 * @param {string[]} postdeployCommands - `pre_build` commands of `buildspec-postdeploy.yml`
 * @returns {string[]} Failure lines
 */
export function ruleG2(packageDirs, buildCommands, postdeployCommands) {
  const failures = [];
  const functionLoop = buildCommands.findIndex((c) => c.includes(FUNCTION_LOOP_MARKER) && c.includes('"layers"'));
  const layerLoop = buildCommands.findIndex((c) => c.includes(LAYER_LOOP_MARKER));
  const pythonEntry = buildCommands.findIndex((c) => c.includes(PYTHON_ENTRY_MARKER));
  const releaseVersion = buildCommands.findIndex((c) => c.includes(RELEASE_VERSION_MARKER));
  const repoChecksCd = buildCommands.indexOf(cdLine(REPO_CHECKS_DIR));
  for (const dir of packageDirs) {
    if (dir.startsWith('application-infrastructure/src/lambda/layers/')) {
      if (layerLoop === -1) {
        failures.push(failure(BUILD_PATH, 'G2', `Placement: ${dir} needs the Layer loop entry, which is missing`));
      }
    } else if (dir.startsWith('application-infrastructure/src/lambda/')) {
      if (functionLoop === -1) {
        failures.push(failure(BUILD_PATH, 'G2', `Placement: ${dir} needs the Function loop entry, which is missing`));
      }
    } else if (dir === REPO_CHECKS_DIR) {
      if (repoChecksCd === -1) {
        failures.push(failure(BUILD_PATH, 'G2', `Placement: ${dir} has no exact line ${cdLine(dir)} in pre_build`));
      }
    } else if (POSTDEPLOY_DIRS.includes(dir)) {
      if (postdeployCommands.indexOf(cdLine(dir)) === -1) {
        failures.push(failure(POSTDEPLOY_PATH, 'G2', `Placement: ${dir} has no exact line ${cdLine(dir)} in pre_build`));
      }
    } else {
      failures.push(failure(`${dir}/package.json`, 'G2', 'Placement: package is not run by either buildspec'));
    }
  }
  const postdeployIndexes = POSTDEPLOY_DIRS.map((dir) => postdeployCommands.indexOf(cdLine(dir)));
  if (postdeployIndexes.every((i) => i !== -1) && postdeployIndexes.some((value, n) => n > 0 && value < postdeployIndexes[n - 1])) {
    failures.push(failure(POSTDEPLOY_PATH, 'G2', 'Placement: pre_build blocks must run src/static, tests/postdeploy-verify, tests/postdeploy in that order'));
  }
  if (pythonEntry === -1) {
    failures.push(failure(BUILD_PATH, 'G2', 'Placement: the Python unit tests entry is missing from pre_build'));
  }
  if (releaseVersion === -1 || functionLoop === -1 || layerLoop === -1) {
    failures.push(failure(BUILD_PATH, 'G2', 'Placement: write_release_version.py, the Function loop, and the Layer loop must all be in pre_build'));
  } else if (pythonEntry !== -1 && repoChecksCd !== -1
    && !(pythonEntry < repoChecksCd && repoChecksCd < releaseVersion && releaseVersion < functionLoop && functionLoop < layerLoop)) {
    failures.push(failure(BUILD_PATH, 'G2', 'Placement: pre_build must run the Python unit tests, then the repo-checks block, then write_release_version.py, then the Function loop, then the Layer loop'));
  }
  return failures;
}

/**
 * G3 Test files discovered (Requirement 15.4): every test-named file is inside a package, matches
 * that package's `testMatch`, and is not excluded by its `testPathIgnorePatterns`, or is allowlisted.
 *
 * @param {string[]} testFiles - Test-named files, relative to the repository root
 * @param {Object<string, {testMatch: (string[]|null), ignore: (string[]|null)}>} packages - Jest settings by package directory
 * @param {string[]} manualPaths - Paths of the allowlisted manual tests
 * @returns {string[]} Failure lines
 */
export function ruleG3(testFiles, packages, manualPaths) {
  const failures = [];
  const packageDirs = Object.keys(packages);
  for (const [dir, settings] of Object.entries(packages)) {
    if (!settings.testMatch) {
      failures.push(failure(`${dir}/jest.config.js`, 'G3', 'Test files discovered: keep testMatch a literal array'));
    } else if (settings.testMatch.some((glob) => globToRegExp(glob) === null)) {
      failures.push(failure(`${dir}/jest.config.js`, 'G3', 'Test files discovered: unsupported testMatch syntax'));
    }
  }
  for (const file of testFiles) {
    if (manualPaths.includes(file)) {
      continue;
    }
    const owner = packageDirs
      .filter((dir) => file.startsWith(`${dir}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (!owner) {
      failures.push(failure(file, 'G3', 'Test files discovered: test file is outside every package'));
      continue;
    }
    const { testMatch, ignore } = packages[owner];
    if (!testMatch || testMatch.some((glob) => globToRegExp(glob) === null)) {
      continue;
    }
    const relative = file.slice(owner.length + 1);
    if (!testMatch.some((glob) => globToRegExp(glob).test(relative))) {
      failures.push(failure(file, 'G3', `Test files discovered: no ${owner} testMatch entry matches this file, so no pipeline stage runs it`));
    } else if ((ignore || ['/node_modules/']).some((pattern) => new RegExp(pattern).test(`/${relative}`))) {
      failures.push(failure(file, 'G3', `Test files discovered: ${owner} testPathIgnorePatterns excludes this file`));
    }
  }
  return failures;
}

/**
 * G4 Lambda and repo-checks conventions (Requirement 15.5): both test file patterns are
 * discovered and the `test` script passes `--experimental-vm-modules`.
 *
 * @param {Object<string, {testMatch: (string[]|null), testScript: (string|undefined)}>} packages - Settings by package directory (Lambda packages and repo-checks only)
 * @returns {string[]} Failure lines
 */
export function ruleG4(packages) {
  const failures = [];
  for (const [dir, settings] of Object.entries(packages)) {
    const testMatch = settings.testMatch || [];
    if (!testMatch.some((glob) => glob.endsWith('.test.js'))) {
      failures.push(failure(`${dir}/jest.config.js`, 'G4', 'Conventions: testMatch has no *.test.js entry'));
    }
    if (!testMatch.some((glob) => glob.endsWith('.jest.mjs'))) {
      failures.push(failure(`${dir}/jest.config.js`, 'G4', 'Conventions: testMatch has no *.jest.mjs entry'));
    }
    if (!String(settings.testScript || '').includes('--experimental-vm-modules')) {
      failures.push(failure(`${dir}/package.json`, 'G4', 'Conventions: the test script must pass --experimental-vm-modules'));
    }
  }
  return failures;
}

const GATING_LINES = [
  /^NODE_ENV=test npm test\b/,
  /^npm run lint\b/,
  /^npm audit --omit=dev --audit-level=high\b/,
  /^npm audit --include=dev --audit-level=critical\b/,
  /\bunittest\b/
];

/**
 * G5 Gating suffixes (Requirement 15.6): inside a multi-line entry each gating line ends with
 * `|| exit 1`; a single-line gating command has no `||`; the only other `npm audit` fallback is the
 * all-scope high line that ends in `|| echo "WARN`; every all-scope audit carries `--include=dev`;
 * and every entry is a string (an unquoted `: ` in a command makes YAML parse a mapping).
 *
 * @param {Array<{path: string, commands: Array}>} buildspecs - Commands of every phase of each buildspec
 * @returns {string[]} Failure lines
 */
export function ruleG5(buildspecs) {
  const failures = [];
  for (const { path, commands } of buildspecs) {
    for (const entry of commands) {
      if (typeof entry !== 'string') {
        failures.push(failure(path, 'G5', `Gating suffixes: a command entry is not a string (quote it): ${JSON.stringify(entry).slice(0, 80)}`));
        continue;
      }
      const isMultiLine = entry.includes('\n');
      const lines = entry.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
      for (const line of lines) {
        const isGating = GATING_LINES.some((pattern) => pattern.test(line));
        if (isGating && isMultiLine && !line.endsWith('|| exit 1')) {
          failures.push(failure(path, 'G5', `Gating suffixes: a gating line in a multi-line entry must end with || exit 1: ${line}`));
        }
        if (isGating && !isMultiLine && line.includes('||')) {
          failures.push(failure(path, 'G5', `Gating suffixes: a single-line gating command must not have ||: ${line}`));
        }
        if (/^npm audit\b/.test(line) && !/^npm audit fix\b/.test(line)) {
          if (!line.includes('--omit=dev') && !line.includes('--include=dev')) {
            failures.push(failure(path, 'G5', `Gating suffixes: an all-scope npm audit needs --include=dev: ${line}`));
          }
          if (line.includes('||')) {
            const gatedWithExit = isGating && line.endsWith('|| exit 1');
            const warnLine = /^npm audit --include=dev --audit-level=high \|\| echo "WARN/.test(line);
            if (!gatedWithExit && !warnLine) {
              failures.push(failure(path, 'G5', `Gating suffixes: an npm audit fallback must be || exit 1 on a gating line, or || echo "WARN on the all-scope high line: ${line}`));
            }
          }
        }
      }
    }
  }
  return failures;
}

/**
 * G6 No skipped tests (Requirement 15.7): no source file outside the allowlist contains a skip call.
 *
 * @param {Array<{path: string, text: string}>} files - Source files (.js, .mjs, .cjs) with their text
 * @param {RegExp} skipCall - Pattern for a skip call, matched as a token
 * @param {string[]} manualPaths - Paths of the allowlisted manual tests
 * @returns {string[]} Failure lines
 */
export function ruleG6(files, skipCall, manualPaths) {
  return files
    .filter(({ path }) => !manualPaths.includes(path))
    .filter(({ text }) => skipCall.test(text))
    .map(({ path }) => failure(path, 'G6', 'No skipped tests: the file contains a skip call; remove it or run the test'));
}

/**
 * G7 Python manifests (Requirement 15.8): each `requirements*.txt` is covered by a `pip` block.
 *
 * @param {string[]} requirementsFiles - Paths of `requirements*.txt` files
 * @param {Object} dependabot - Parsed `.github/dependabot.yml`
 * @returns {string[]} Failure lines
 */
export function ruleG7(requirementsFiles, dependabot) {
  const updates = Array.isArray(dependabot && dependabot.updates) ? dependabot.updates : [];
  const covered = new Set();
  for (const block of updates.filter((u) => u['package-ecosystem'] === 'pip')) {
    for (const dir of [block.directory, ...(block.directories || [])].filter(Boolean)) {
      covered.add(dir.replace(/\/$/, ''));
    }
  }
  return requirementsFiles
    .filter((file) => !covered.has(`/${file.split('/').slice(0, -1).join('/')}`))
    .map((file) => failure(file, 'G7', 'Python manifests: no pip block in .github/dependabot.yml covers this directory'));
}

/**
 * G8 Install flags (Requirement 15.9): the test packages install with `npm ci --include=dev
 * --ignore-scripts`, found after their own `cd` line.
 *
 * @param {string[]} buildCommands - `pre_build` commands of `buildspec.yml`
 * @param {string[]} postdeployCommands - `pre_build` commands of `buildspec-postdeploy.yml`
 * @returns {string[]} Failure lines
 */
export function ruleG8(buildCommands, postdeployCommands) {
  const failures = [];
  const targets = [
    { dir: REPO_CHECKS_DIR, commands: buildCommands, path: BUILD_PATH },
    ...POSTDEPLOY_DIRS.map((dir) => ({ dir, commands: postdeployCommands, path: POSTDEPLOY_PATH }))
  ];
  for (const { dir, commands, path } of targets) {
    const cdIndex = commands.indexOf(cdLine(dir));
    if (cdIndex === -1) {
      continue;
    }
    const install = installAfter(commands, cdIndex);
    if (install === -1 || commands[install] !== INSTALL) {
      failures.push(failure(path, 'G8', `Install flags: the first install after ${cdLine(dir)} must be ${INSTALL}`));
    }
  }
  return failures;
}

/**
 * G9 Allowlist entries (Requirement 15.4): each manual test exists, names its command and its
 * trigger, and the list holds exactly one entry.
 *
 * @param {Array<{path: string, command: string, trigger: string}>} manualTests - Allowlist
 * @param {function(string): boolean} exists - Whether a path exists in the repository
 * @returns {string[]} Failure lines
 */
export function ruleG9(manualTests, exists) {
  const failures = [];
  if (manualTests.length !== 1) {
    failures.push(failure('application-infrastructure/tests/repo-checks/pipeline-guard.jest.mjs', 'G9', `Allowlist entries: expected exactly one entry, found ${manualTests.length}`));
  }
  for (const entry of manualTests) {
    if (!exists(entry.path)) {
      failures.push(failure(entry.path, 'G9', 'Allowlist entries: the file does not exist'));
    }
    if (!String(entry.command || '').trim()) {
      failures.push(failure(entry.path, 'G9', 'Allowlist entries: the entry has no command'));
    }
    if (!String(entry.trigger || '').trim()) {
      failures.push(failure(entry.path, 'G9', 'Allowlist entries: the entry has no trigger'));
    }
  }
  return failures;
}
