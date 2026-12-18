// Builds a temporary Consuming project for the agent-deploy kit tests.
//
// Every test that spawns the kit uses makeProject(). Nothing here reads the real ~/.kiro,
// ~/.aws, or a Stage file of this repository: the Stage files are written fresh with fake values.
import { execFile, execFileSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Absolute path of the kit folder under test (`.kiro/skills/agent-deploy`). */
export const KIT_DIR = resolve(HERE, '..', '..');

/** Absolute path of the folder holding the fake `aws`, `curl`, and `git`. */
export const FAKES_DIR = join(KIT_DIR, 'tests', 'fakes');

const SETTINGS_FILE = '.agent-deploy-fakes.json';

/**
 * The default Manifest: stages `test` and `beta`, shaped like design.md Section 22 with
 * fewer names. It holds no account ID, ARN, or URL.
 *
 * @returns {Object} A new Manifest object
 */
export function defaultManifest() {
  return {
    kit: 'agent-deploy@1',
    templates: { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' },
    pushRemote: 'origin',
    neverTouchRemotes: ['github'],
    devBranch: 'dev',
    stages: {
      test: { branch: 'test', file: '.env-test', stageId: '^test$', deployEnvironment: 'TEST' },
      beta: { branch: 'beta', file: '.env-beta', stageId: '^beta$', deployEnvironment: 'PROD' }
    },
    forbiddenStageIds: ['^p'],
    variables: {
      PREFIX: { class: 'identifier' },
      PROJECT_ID: { class: 'identifier' },
      STAGE_ID: { class: 'identifier' },
      REGION: { class: 'identifier' },
      ACCOUNT_ID: { class: 'identifier' },
      PROFILE: { class: 'identifier' },
      MCP_API_KEY: { class: 'secret', stages: ['test', 'beta'], source: 'ssm' },
      AGENT_TEST_EMAIL: { class: 'pii', stages: ['test'], source: 'ssm' }
    },
    overrides: ['PIPELINE_ARN', 'APPLICATION_STACK_NAME', 'NETWORK_STACK_NAME', 'CLOUDFRONT_DIST_ARN', 'CLOUDFRONT_DOMAIN', 'MCP_ENDPOINT'],
    ssmRoots: ['/DEV/'],
    names: {
      readFunction: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction',
      usersTable: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users'
    },
    endpoints: { mcp: { sources: ['customApiUrl', 'cloudfrontDomain'], path: '/mcp/v1' } },
    requests: { discover: { endpoint: 'mcp', method: 'POST', body: '.kiro/agent-deploy/requests/discover.json' } },
    gate: { environments: ['TEST', 'PROD'], packages: [] },
    knownFlakes: [],
    logPatterns: { build: ['Test Suites:', 'Tests:'], postDeploy: ['Outcome:'] },
    caps: { requestsPerStageHour: 45, correctivePushes: 3 },
    extensions: [],
    modules: ['core', 'traffic', 'aws-read-extra'],
    hookMode: 'observe'
  };
}

/**
 * The default Stage file values for one Stage. Every identifier is fake. The account IDs are
 * 12-digit fakes, and the secret and PII values are `ssm:` references.
 *
 * @param {string} stage - `test` or `beta`
 * @returns {Object.<string, string>} Variable names and values
 */
export function defaultStageValues(stage) {
  const values = {
    PREFIX: 'acme',
    PROJECT_ID: 'demoapp',
    STAGE_ID: stage,
    REGION: 'us-east-1',
    ACCOUNT_ID: stage === 'test' ? '111111111111' : '222222222222',
    PROFILE: `fake-${stage}-profile`,
    MCP_API_KEY: `ssm:/DEV/demoapp/${stage}/mcp-api-key`
  };
  if (stage === 'test') {
    values.AGENT_TEST_EMAIL = 'ssm:/DEV/demoapp/test/agent-test-email';
  }
  return values;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, patch) {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete out[key];
    } else if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function git(cwd, args) {
  execFileSync('git', args, { cwd, stdio: 'ignore', timeout: 30000 });
}

function readLines(file) {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0);
}

/**
 * Create a temporary project for one test.
 *
 * @param {Object} [overrides] - Changes to the defaults
 * @param {Object} [overrides.manifest] - Deep-merged into the default Manifest. A key set to `undefined` is removed
 * @param {Object.<string, Object.<string, string|null>>} [overrides.stageValues] - Per Stage, values merged into the Stage file. `null` removes a name
 * @param {Object.<string, number>} [overrides.stageModes] - Per Stage, the file mode (default 0o600)
 * @param {string} [overrides.gitignore] - Text of `.gitignore` (default `.env-*` and `.agent-run/`)
 * @param {boolean} [overrides.initialCommit=true] - Commit `.gitignore` and the Manifest on branch `dev`
 * @returns {{root: string, home: string, tmp: string, kitDir: string, shim: string, manifestPath: string,
 *   stageFile: function(string): string, fixturesDir: string, awsLog: function(): Array<Object>,
 *   curlLog: function(): Array<string>, gitLog: function(): Array<Object>,
 *   writeFixture: function(string, string): void, run: function(Array<string>, Object=): Promise<Object>,
 *   cleanup: function(): void}} Paths and helpers
 * @example
 * const project = makeProject();
 * project.writeFixture('sts.get-caller-identity.json', '"111111111111"');
 * const result = await project.run(['test', 'idle']);
 * project.cleanup();
 */
export function makeProject(overrides = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'ad-project-'));
  const root = join(tmp, 'project');
  const home = join(tmp, 'home');
  const fixturesDir = join(tmp, 'fixtures');
  const logsDir = join(tmp, 'logs');
  const awsLogPath = join(logsDir, 'aws.log');
  const curlLogPath = join(logsDir, 'curl.log');
  const gitLogPath = join(logsDir, 'git.log');
  for (const dir of [root, home, fixturesDir, logsDir, join(home, 'tmp')]) {
    mkdirSync(dir, { recursive: true });
  }

  // The project is a git repository with a local identity: the Shim's `env -i` drops GIT_*
  // variables, and CodeBuild has no global git identity.
  git(root, ['init', '-q', '-b', 'dev']);
  git(root, ['config', 'user.name', 'Kit Test']);
  git(root, ['config', 'user.email', 'kit-test@example.invalid']);
  git(root, ['config', 'commit.gpgsign', 'false']);

  writeFileSync(join(root, '.gitignore'), overrides.gitignore ?? '.env-*\n.agent-run/\n');

  const manifest = deepMerge(defaultManifest(), overrides.manifest ?? {});
  const manifestPath = join(root, '.kiro', 'agent-deploy.json');
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  // Stage files hold fake values only, at mode 0600.
  const stageFiles = {};
  for (const stage of Object.keys(manifest.stages)) {
    if (stage !== 'test' && stage !== 'beta') {
      continue;
    }
    const merged = deepMerge(defaultStageValues(stage), overrides.stageValues?.[stage] ?? {});
    const text = Object.entries(merged)
      .filter(([, value]) => value !== null)
      .map(([name, value]) => `${name}=${value}`)
      .join('\n') + '\n';
    const path = join(root, manifest.stages[stage].file);
    writeFileSync(path, text);
    chmodSync(path, overrides.stageModes?.[stage] ?? 0o600);
    stageFiles[stage] = path;
  }

  // The kit is reached through a symlink, as in a project that vendors it.
  mkdirSync(join(root, '.kiro', 'skills'), { recursive: true });
  symlinkSync(KIT_DIR, join(root, '.kiro', 'skills', 'agent-deploy'), 'dir');

  // The Shim exists from task 1.8. Until then the copy is skipped and run() reports exit 127.
  const shim = join(root, '.kiro', 'agent-deploy', 'ad');
  const shimSource = join(KIT_DIR, 'scripts', 'shim', 'ad');
  mkdirSync(dirname(shim), { recursive: true });
  if (existsSync(shimSource)) {
    copyFileSync(shimSource, shim);
    chmodSync(shim, 0o755);
  }

  // >! The fakes read FAKE_* settings from a file under the temporary HOME. The Shim's env -i
  // >! drops every other variable, so the settings cannot travel through the environment.
  writeFileSync(join(home, SETTINGS_FILE), JSON.stringify({
    FAKE_AWS_LOG: awsLogPath,
    FAKE_AWS_FIXTURES: fixturesDir,
    FAKE_CURL_LOG: curlLogPath,
    FAKE_CURL_FIXTURES: fixturesDir,
    FAKE_GIT_LOG: gitLogPath
  }));

  if (overrides.initialCommit !== false) {
    git(root, ['add', '.gitignore', '.kiro/agent-deploy.json']);
    git(root, ['commit', '-q', '-m', 'initial']);
  }

  const cleanEnv = (extra) => ({
    // >! Only these variables reach the Shim: no AWS_*, no inherited secrets from the test runner.
    PATH: `${FAKES_DIR}:${process.env.PATH}`,
    HOME: home,
    TMPDIR: join(home, 'tmp'),
    LANG: 'C.UTF-8',
    ...extra
  });

  return {
    root,
    home,
    tmp,
    kitDir: KIT_DIR,
    shim,
    manifestPath,
    fixturesDir,
    stageFile: (stage) => stageFiles[stage],
    awsLog: () => readLines(awsLogPath).map((line) => JSON.parse(line)),
    curlLog: () => readLines(curlLogPath),
    gitLog: () => readLines(gitLogPath).map((line) => JSON.parse(line)),
    writeFixture: (name, content) => writeFileSync(join(fixturesDir, name), content),

    /**
     * Run the Shim with the fakes first on PATH, a temporary HOME, and a 30 s timeout.
     *
     * @param {Array<string>} args - Arguments for the Shim
     * @param {Object} [options] - Options
     * @param {string} [options.stdin] - Text written to the Shim's stdin
     * @param {Object.<string, string>} [options.env] - Extra environment variables for the Shim
     * @returns {Promise<{code: number, stdout: string, stderr: string}>} Never rejects on a non-zero exit
     */
    run: (args, { stdin, env } = {}) => new Promise((resolvePromise) => {
      // >! execFile with an argument array: no shell interprets the arguments.
      const child = execFile(shim, args, {
        cwd: root,
        env: cleanEnv(env),
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024
      }, (error, stdout, stderr) => {
        let code = 0;
        if (error) {
          code = typeof error.code === 'number' ? error.code : 127;
        }
        resolvePromise({ code, stdout, stderr });
      });
      child.stdin?.on('error', () => {});
      child.stdin?.end(stdin ?? '');
    }),

    cleanup: () => rmSync(tmp, { recursive: true, force: true })
  };
}
