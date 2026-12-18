/**
 * Pipeline guard: every package, test file, and gating line stays in a pipeline stage.
 *
 * Validates: 0-0-8-prune-tests-and-ensure-automation Requirements 15.1 to 15.11
 *
 * Reads files only: both buildspecs, .github/dependabot.yml, and each package's package.json
 * and jest.config.js (as text). No child process, no network, no test runner. In the Build
 * stage it runs before the Lambda loops, so it scans the full source there too, as in the
 * local gate and prepare-release. See docs/developer/testing.md.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join, relative, sep } from 'node:path';
import { describe, it, expect } from '@jest/globals';
import { load } from 'js-yaml';
import {
  ruleG1, ruleG2, ruleG3, ruleG4, ruleG5, ruleG6, ruleG7, ruleG8, ruleG9, extractArray
} from './helpers/pipeline-guard-rules.mjs';

// >! The repository root is a relative path from this file, as the skill-format test resolves it.
const REPO_ROOT = resolve(import.meta.dirname, '../../..');

// >! The skip pattern is assembled from parts so that this file and its fixtures never
// >! contain a skip call themselves. Token boundary: not preceded by a word character, $, or .
const SKIP_CALL = new RegExp(String.raw`(?<![\w$.])(?:(?:describe|it|test)\.skip|x(?:it|describe))\s*\(`);

/** Tests that no pipeline stage runs, each with its command and trigger (Requirement 15.4). */
const MANUAL_TESTS = [
  {
    path: 'application-infrastructure/src/lambda/layers/doc-ai-common/smoke/doc-ai-smoke.jest.js',
    command: 'From the layer directory, with the operator variables in DEPLOYMENT.md set: DOC_AI_SMOKE_TEST=1 npx jest --runInBand --testMatch "**/smoke/**/*.jest.js"',
    trigger: 'After a change to doc-ai-common embedding or vector-store code, or to its @aws-sdk/client-s3vectors version. Run by the owner against a deployed test stack.'
  }
];

const MANUAL_PATHS = MANUAL_TESTS.map((entry) => entry.path);
const TEST_FILE = /\.(?:test\.js|test\.mjs|jest\.mjs|jest\.js)$/;
const SOURCE_FILE = /\.(?:js|mjs|cjs)$/;

/**
 * Walk the repository from its root, skipping node_modules, .git, and every dot-directory
 * except .github and .kiro. Files are found by walking the file system, because the Build
 * source may have no .git directory.
 *
 * @param {string} dir - Absolute directory to walk
 * @returns {string[]} Paths relative to the repository root, with forward slashes
 */
function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skip = entry.name === 'node_modules'
        || (entry.name.startsWith('.') && entry.name !== '.github' && entry.name !== '.kiro');
      if (!skip) {
        found.push(...walk(join(dir, entry.name)));
      }
    } else if (entry.isFile()) {
      found.push(relative(REPO_ROOT, join(dir, entry.name)).split(sep).join('/'));
    }
  }
  return found;
}

/**
 * Read a repository file as text.
 *
 * @param {string} path - Path relative to the repository root
 * @returns {string} File contents
 */
function readText(path) {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

/**
 * Commands of the `pre_build` phase of a parsed buildspec.
 *
 * @param {Object} spec - Parsed buildspec
 * @returns {Array} Commands in order, as the parser returned them
 */
function preBuild(spec) {
  return (spec.phases && spec.phases.pre_build && spec.phases.pre_build.commands) || [];
}

/**
 * Commands of every phase of a parsed buildspec.
 *
 * @param {Object} spec - Parsed buildspec
 * @returns {Array} Commands of all phases, in order
 */
function allCommands(spec) {
  return Object.values(spec.phases || {}).flatMap((phase) => (phase && phase.commands) || []);
}

/**
 * Read the Jest settings of a package from its jest.config.js, as text.
 *
 * @param {string} dir - Package directory relative to the repository root
 * @returns {{testMatch: (string[]|null), ignore: (string[]|null)}} The two arrays, or null when not a literal array
 */
function jestSettings(dir) {
  const configPath = `${dir}/jest.config.js`;
  const text = existsSync(join(REPO_ROOT, configPath)) ? readText(configPath) : '';
  return { testMatch: extractArray(text, 'testMatch'), ignore: extractArray(text, 'testPathIgnorePatterns') };
}

const isLambdaPackage = (dir) => dir.startsWith('application-infrastructure/src/lambda/');
const REPO_CHECKS = 'application-infrastructure/tests/repo-checks';

describe('rule fixtures', () => {
  // Each rule must fail on a small inline input, so the guard cannot pass on empty input (Requirement 15.10).
  const CD_STATIC = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/src/static"';
  const CD_VERIFIER = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy-verify"';
  const CD_POSTDEPLOY = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"';
  const CD_REPO_CHECKS = `cd "$CODEBUILD_SRC_DIR/${REPO_CHECKS}"`;
  const FUNCTION_LOOP = 'for func_dir in application-infrastructure/src/lambda/*/; do\n  if [ "$(basename "$func_dir")" = "layers" ]; then continue; fi\ndone';
  const LAYER_LOOP = 'for layer_dir in application-infrastructure/src/lambda/layers/*/; do\n  echo x\ndone';
  const PYTHON = 'PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p \'test_*.py\'';
  const RELEASE = 'python3 application-infrastructure/build-scripts/write_release_version.py';
  const GOOD_BUILD = [PYTHON, CD_REPO_CHECKS, 'npm ci --include=dev --ignore-scripts', 'cd "$CODEBUILD_SRC_DIR"', RELEASE, FUNCTION_LOOP, LAYER_LOOP];
  const GOOD_POSTDEPLOY = [
    CD_STATIC, 'npm ci --include=dev --ignore-scripts', 'cd "$CODEBUILD_SRC_DIR"',
    CD_VERIFIER, 'npm ci --include=dev --ignore-scripts', 'cd "$CODEBUILD_SRC_DIR"',
    CD_POSTDEPLOY, 'npm ci --include=dev --ignore-scripts', 'cd "$CODEBUILD_SRC_DIR"'
  ];
  const PACKAGES = [
    'application-infrastructure/src/lambda/read-function',
    'application-infrastructure/src/lambda/layers/tier-common',
    'application-infrastructure/src/static',
    'application-infrastructure/tests/postdeploy',
    'application-infrastructure/tests/postdeploy-verify',
    REPO_CHECKS
  ];
  const DEPENDABOT = { updates: [{ 'package-ecosystem': 'npm', directories: PACKAGES.map((dir) => `/${dir}`) }] };

  /**
   * A failure must name the rule and the testing document.
   *
   * @param {string[]} failures - Failure lines
   * @param {string} id - Rule id expected in at least one line
   */
  function expectFailure(failures, id) {
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.some((line) => line.includes(` ${id} `))).toBe(true);
    expect(failures.every((line) => line.includes('docs/developer/testing.md'))).toBe(true);
  }

  it('the passing inputs of these fixtures produce no failure in G1, G2, and G8', () => {
    expect(ruleG1(PACKAGES, DEPENDABOT)).toEqual([]);
    expect(ruleG2(PACKAGES, GOOD_BUILD, GOOD_POSTDEPLOY)).toEqual([]);
    expect(ruleG8(GOOD_BUILD, GOOD_POSTDEPLOY)).toEqual([]);
  });

  it('G1 fails for a package directory the Dependabot list lacks', () => {
    expectFailure(ruleG1([...PACKAGES, 'application-infrastructure/tests/scratch'], DEPENDABOT), 'G1');
  });

  it('G1 fails for a Dependabot directory that has no package.json', () => {
    expectFailure(ruleG1(PACKAGES.slice(1), DEPENDABOT), 'G1');
  });

  it('G2 fails when the tests/postdeploy and tests/postdeploy-verify blocks are swapped', () => {
    const swapped = [...GOOD_POSTDEPLOY];
    swapped[3] = CD_POSTDEPLOY;
    swapped[6] = CD_VERIFIER;
    expectFailure(ruleG2(PACKAGES, GOOD_BUILD, swapped), 'G2');
  });

  it('G2 fails for a cd line with a trailing slash', () => {
    const slashed = GOOD_POSTDEPLOY.map((line) => (line === CD_POSTDEPLOY ? `${CD_POSTDEPLOY.slice(0, -1)}/"` : line));
    expectFailure(ruleG2(PACKAGES, GOOD_BUILD, slashed), 'G2');
  });

  it('G2 fails when the repo-checks entry runs after the Layer loop', () => {
    const late = [PYTHON, RELEASE, FUNCTION_LOOP, LAYER_LOOP, CD_REPO_CHECKS, 'cd "$CODEBUILD_SRC_DIR"'];
    expectFailure(ruleG2(PACKAGES, late, GOOD_POSTDEPLOY), 'G2');
  });

  it('G3 fails for a *.jest.mjs file in a package whose testMatch is only *.test.js', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js'], ignore: null } };
    expectFailure(ruleG3(['application-infrastructure/src/lambda/x/tests/unit/x.jest.mjs'], packages, []), 'G3');
  });

  it('G3 fails for a test file outside every package', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js'], ignore: null } };
    expectFailure(ruleG3(['application-infrastructure/tests/scratch/a.test.js'], packages, []), 'G3');
  });

  it('G3 fails for a test file that testPathIgnorePatterns excludes', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js'], ignore: ['/tests/performance/'] } };
    expectFailure(ruleG3(['application-infrastructure/src/lambda/x/tests/performance/a.test.js'], packages, []), 'G3');
  });

  it('G3 passes a matching test file and an allowlisted manual test', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js'], ignore: ['/node_modules/'] } };
    const manual = 'application-infrastructure/src/lambda/x/smoke/a.jest.js';
    expect(ruleG3(['application-infrastructure/src/lambda/x/tests/unit/a.test.js', manual], packages, [manual])).toEqual([]);
  });

  it('G4 fails for a Lambda test script without --experimental-vm-modules', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs'], testScript: 'jest' } };
    expectFailure(ruleG4(packages), 'G4');
  });

  it('G4 fails for a Lambda package that does not discover *.jest.mjs', () => {
    const packages = { 'application-infrastructure/src/lambda/x': { testMatch: ['**/tests/**/*.test.js'], testScript: 'node --experimental-vm-modules jest' } };
    expectFailure(ruleG4(packages), 'G4');
  });

  it('G5 fails for a loop entry with the test command and no suffix', () => {
    const entry = 'cd x\nNODE_ENV=test npm test\nrm -rf node_modules';
    expectFailure(ruleG5([{ path: 'b.yml', commands: [entry] }]), 'G5');
  });

  it('G5 fails for a critical audit that falls back to true', () => {
    const entry = 'cd x\nnpm audit --include=dev --audit-level=critical || true';
    expectFailure(ruleG5([{ path: 'b.yml', commands: [entry] }]), 'G5');
  });

  it('G5 fails for an all-scope audit line without --include=dev', () => {
    expectFailure(ruleG5([{ path: 'b.yml', commands: ['npm audit --audit-level=critical'] }]), 'G5');
  });

  it('G5 fails for a single-line gating command with ||', () => {
    expectFailure(ruleG5([{ path: 'b.yml', commands: ['NODE_ENV=test npm test || exit 1'] }]), 'G5');
  });

  it('G5 fails for a command entry that YAML parsed as a mapping', () => {
    const parsed = load('commands:\n  - npm audit --include=dev --audit-level=high || echo "WARN: x"\n').commands;
    expect(typeof parsed[0]).toBe('object');
    expectFailure(ruleG5([{ path: 'b.yml', commands: parsed }]), 'G5');
  });

  it('G5 passes the loop lines and the single-line commands the buildspecs use', () => {
    const loop = 'cd x\nnpm run lint || exit 1\nNODE_ENV=test npm test || exit 1\nnpm audit --include=dev --audit-level=critical || exit 1\nnpm audit --include=dev --audit-level=high || echo "WARN: x"\nnpm audit --omit=dev --audit-level=high || exit 1';
    const single = ['NODE_ENV=test npm test', 'npm run lint', 'npm audit --include=dev --audit-level=critical', PYTHON];
    expect(ruleG5([{ path: 'b.yml', commands: [loop, ...single] }])).toEqual([]);
  });

  it('G6 fails for a file text with a skip call built from parts', () => {
    const text = `${['it', 'skip'].join('.')}('x', () => {});`;
    expectFailure(ruleG6([{ path: 'a.test.js', text }], SKIP_CALL, []), 'G6');
  });

  it('G6 fails for the x-prefixed forms', () => {
    expectFailure(ruleG6([{ path: 'a.test.js', text: `${'x'}${'it'}('x', () => {});` }], SKIP_CALL, []), 'G6');
    expectFailure(ruleG6([{ path: 'a.test.js', text: `${'x'}${'describe'}('x', () => {});` }], SKIP_CALL, []), 'G6');
  });

  it('G6 passes process.exit(0); and a skip call in an allowlisted file', () => {
    expect(ruleG6([{ path: 'a.js', text: 'process.exit(0);' }], SKIP_CALL, [])).toEqual([]);
    expect(ruleG6([{ path: 'a.js', text: `${['it', 'skip'].join('.')}('x', () => {});` }], SKIP_CALL, ['a.js'])).toEqual([]);
  });

  it('G7 fails for a requirements.txt with no pip block', () => {
    expectFailure(ruleG7(['application-infrastructure/build-scripts/requirements.txt'], DEPENDABOT), 'G7');
  });

  it('G7 passes when a pip block covers the directory', () => {
    const dependabot = { updates: [{ 'package-ecosystem': 'pip', directory: '/application-infrastructure/build-scripts' }] };
    expect(ruleG7(['application-infrastructure/build-scripts/requirements.txt'], dependabot)).toEqual([]);
  });

  it('G8 fails for a verifier block whose install is npm ci --include=dev', () => {
    const weak = GOOD_POSTDEPLOY.map((line, i) => (i === 4 ? 'npm ci --include=dev' : line));
    expectFailure(ruleG8(GOOD_BUILD, weak), 'G8');
  });

  it('G9 fails for an allowlist entry with an empty trigger', () => {
    expectFailure(ruleG9([{ path: 'a.jest.js', command: 'run it', trigger: ' ' }], () => true), 'G9');
  });

  it('G9 fails for an allowlist entry whose file does not exist', () => {
    expectFailure(ruleG9([{ path: 'a.jest.js', command: 'run it', trigger: 'when' }], () => false), 'G9');
  });
});

describe('repository', () => {
  const files = walk(REPO_ROOT);
  const packageDirs = files
    .filter((file) => file.endsWith('/package.json') && !file.startsWith('.kiro/'))
    .map((file) => file.slice(0, -'/package.json'.length))
    .sort();
  const buildspec = load(readText('application-infrastructure/buildspec.yml'));
  const postdeploy = load(readText('application-infrastructure/buildspec-postdeploy.yml'));
  const dependabot = load(readText('.github/dependabot.yml'));
  const buildPreBuild = preBuild(buildspec);
  const postdeployPreBuild = preBuild(postdeploy);

  it('finds the 12 package directories and both buildspecs (floors, so an empty walk fails)', () => {
    expect(packageDirs.length).toBe(12);
    expect(buildPreBuild.length).toBeGreaterThan(0);
    expect(postdeployPreBuild.length).toBeGreaterThan(0);
  });

  it('has at least one test file in every package', () => {
    const testFiles = files.filter((file) => TEST_FILE.test(file));
    for (const dir of packageDirs) {
      expect(testFiles.some((file) => file.startsWith(`${dir}/`))).toBe(true);
    }
  });

  it('passes every rule on the real files', () => {
    const testFiles = files.filter((file) => TEST_FILE.test(file));
    const settings = Object.fromEntries(packageDirs.map((dir) => [dir, jestSettings(dir)]));
    settings['.kiro/skills/agent-deploy/tests'] = settings[REPO_CHECKS];
    const conventionPackages = Object.fromEntries(
      packageDirs
        .filter((dir) => isLambdaPackage(dir) || dir === REPO_CHECKS)
        .map((dir) => [dir, {
          testMatch: settings[dir].testMatch,
          testScript: JSON.parse(readText(`${dir}/package.json`)).scripts.test
        }])
    );
    const sources = files
      .filter((file) => SOURCE_FILE.test(file))
      .map((path) => ({ path, text: readText(path) }));
    const requirementsFiles = files.filter((file) => /(^|\/)requirements[^/]*\.txt$/.test(file));
    const buildspecs = [
      { path: 'application-infrastructure/buildspec.yml', commands: allCommands(buildspec) },
      { path: 'application-infrastructure/buildspec-postdeploy.yml', commands: allCommands(postdeploy) }
    ];

    const failures = [
      ...ruleG1(packageDirs, dependabot),
      ...ruleG2(packageDirs, buildPreBuild.map(String), postdeployPreBuild.map(String)),
      ...ruleG3(testFiles, settings, MANUAL_PATHS),
      ...ruleG4(conventionPackages),
      ...ruleG5(buildspecs),
      ...ruleG6(sources, SKIP_CALL, MANUAL_PATHS),
      ...ruleG7(requirementsFiles, dependabot),
      ...ruleG8(buildPreBuild.map(String), postdeployPreBuild.map(String)),
      ...ruleG9(MANUAL_TESTS, (path) => existsSync(join(REPO_ROOT, path)))
    ];
    expect(failures).toEqual([]);
  });
});
