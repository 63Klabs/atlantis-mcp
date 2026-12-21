// Tests for task 3.5 (Requirement 10, G1, G9, Requirement 6.7): `local preflight` (lib/preflight.mjs),
// `<stage> probe` (lib/probe.mjs), and the hidden `__preflight` child (lib/stage-checks.mjs).
//
// Three layers:
//   1. In-process tests of `runPreflight` with scripted child results (every check's `ok`, `WARN`,
//      and `STOP`), against a temporary project, a temporary `HOME` that holds the fixture
//      `~/.kiro/workspace-roots/*/permissions.yaml` files, and local bare remotes.
//   2. In-process tests of `probe` and the Stage checks against the fake `aws` binary.
//   3. Tests that start the real `ad.mjs` as the children (`__preflight`, `probe`) and through the Shim.
// No test reads the real `~/.kiro`, `~/.aws`, or a Stage file of this repository, and none calls AWS.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FAKES_DIR, KIT_DIR, makeProject } from './helpers/project.mjs';
import { createAws } from '../scripts/lib/aws.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import {
  compareTemplateVersion, createNaming, findTemplateVersion, loadNamingTable
} from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { parsePermissionRules, runKitChild, runPreflight } from '../scripts/lib/preflight.mjs';
import { runProbe, SIMULATED_SSM_READS, SIMULATED_WRITES } from '../scripts/lib/probe.mjs';
import { requiredRules } from '../scripts/lib/rules.mjs';
import { createSecrets } from '../scripts/lib/secrets.mjs';
import { startRun } from '../scripts/lib/state.mjs';
import { runStageChecks } from '../scripts/lib/stage-checks.mjs';

function fcOptions(numRuns = 10) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const SPEC_DIR = '.kiro/specs/0-0-8-example';
const EXEC_ID = '11111111-1111-1111-1111-111111111111';
const TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const TABLE = loadNamingTable();
const HOOK_PATH = '.kiro/hooks/agent-deploy-guard.json';
const AGENT_ARN = 'arn:aws:sts::111111111111:assumed-role/acme-demoapp-test-AgentReadOnly/agent-session';
// One Stage (`test`). The Secret paths have no segment named TEST or PROD, which `withSecret` refuses.
const ONE_STAGE = {
  manifest: {
    stages: { beta: undefined },
    variables: { MCP_API_KEY: { class: 'secret', stages: ['test'], source: 'ssm' } },
    hookMode: 'enforce'
  },
  stageValues: {
    test: {
      MCP_API_KEY: 'ssm:/DEV/demoapp/agent/mcp-api-key',
      AGENT_TEST_EMAIL: 'ssm:/DEV/demoapp/agent/agent-test-email'
    }
  }
};

const projects = [];

afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function sh(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function commitFile(cwd, file, text, message = 'change') {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, ['add', '--', file]);
  sh(cwd, ['commit', '-q', '-m', message]);
  return sh(cwd, ['rev-parse', 'HEAD']);
}

// A project whose `origin` is a local bare repository, with `dev`, `test`, and `beta` level with it.
function makeRepos(overrides = {}) {
  const project = makeProject(overrides);
  projects.push(project);
  const origin = join(project.tmp, 'origin.git');
  sh(project.tmp, ['init', '--bare', '-q', '-b', 'dev', origin]);
  sh(project.root, ['remote', 'add', 'origin', origin]);
  sh(project.root, ['branch', 'test']);
  sh(project.root, ['branch', 'beta']);
  sh(project.root, ['push', '-q', 'origin', 'dev', 'test', 'beta']);
  return project;
}

function writeHook(project, { enabled = true, command = '.kiro/agent-deploy/ad local hook' } = {}) {
  mkdirSync(join(project.root, '.kiro', 'hooks'), { recursive: true });
  writeFileSync(join(project.root, HOOK_PATH), JSON.stringify({
    version: 'v1',
    hooks: [{
      name: 'agent-deploy guard', trigger: 'PreToolUse', matcher: 'shell', action: { type: 'command', command }, timeout: 10, enabled
    }]
  }));
}

function manifestOf(project) {
  return loadManifest({ projectRoot: project.root }).manifest;
}

// The permission file the setup skill asks a person to write, built from the same rules.
function permissionsYaml(manifest, { omit = [] } = {}) {
  const rules = requiredRules(manifest).filter((rule) => !omit.includes(rule.pattern));
  const block = (effect) => {
    const items = rules.filter((rule) => rule.effect === effect).map((rule) => `      - ${JSON.stringify(rule.pattern)}`);
    return items.length === 0 ? '' : `  - capability: shell\n    effect: ${effect}\n    match:\n${items.join('\n')}\n`;
  };
  return `rules:\n  - capability: skill\n    effect: allow\n    match:\n      - update-lambda-layers\n${block('allow')}${block('deny')}`;
}

function writePermissions(project, name = 'a1b2c3d4e5f60718', options = {}) {
  const dir = join(project.home, '.kiro', 'workspace-roots', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'permissions.yaml'), options.text ?? permissionsYaml(manifestOf(project), options));
}

const TOOL_VERSIONS = {
  bash: 'GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu)',
  node: 'v24.15.0',
  aws: 'aws-cli/2.34.50 Python/3.14.4 Linux/5.15 exe/x86_64.ubuntu.24',
  git: 'git version 2.43.0',
  curl: 'curl 8.5.0 (x86_64-pc-linux-gnu)',
  python3: 'Python 3.12.3'
};

function toolVersion(overrides = {}) {
  const table = { ...TOOL_VERSIONS, ...overrides };
  return async (name) => (table[name] === null || table[name] === undefined
    ? { found: false, text: '' }
    : { found: true, text: table[name] });
}

const OK_PRE = [
  'ok account',
  'ok templates: pipeline@2: template pipeline v2.0.15; network@0.2: template network v0.2.4',
  'ok secrets: 2 resolved',
  'ok idle'
].join('\n');
const OK_NAMES = [
  '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline exists',
  '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build exists',
  '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application exists'
].join('\n');
const OK_PROBE = [
  'codepipeline list-pipeline-executions: ok',
  'codepipeline get-pipeline-execution: skipped (no execution)',
  'cloudformation describe-stacks: ok',
  ...SIMULATED_WRITES.map((action) => `${action}: denied`),
  ...SIMULATED_SSM_READS.map((action) => `${action}: denied`)
].join('\n');

// Scripted children: the table maps `<words joined by a space>` to a result. A key the table lacks
// is a child that failed to start.
function scriptedChildren(overrides = {}, stages = ['test']) {
  const table = {};
  for (const stage of stages) {
    table[`__preflight ${stage}`] = { code: 0, stdout: `${OK_PRE}\n`, stderr: '' };
    table[`${stage} names`] = { code: 0, stdout: `${OK_NAMES}\n`, stderr: '' };
    table[`${stage} probe`] = { code: 0, stdout: `${OK_PROBE}\n`, stderr: '' };
  }
  Object.assign(table, overrides);
  const calls = [];
  const runChild = async (words, token) => {
    calls.push({ words, token });
    return table[words.join(' ')] ?? { code: null, stdout: '', stderr: '' };
  };
  return { runChild, calls };
}

function capture() {
  const out = [];
  const err = [];
  const sink = (target) => (text) => {
    target.push(String(text));
    return true;
  };
  jest.spyOn(process.stdout, 'write').mockImplementation(sink(out));
  jest.spyOn(process.stderr, 'write').mockImplementation(sink(err));
  return {
    out: () => out.join('').split('\n').filter((entry) => entry !== ''),
    err: () => err.join('').split('\n').filter((entry) => entry !== '')
  };
}

function gitEnv(project) {
  return { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' };
}

function preflightCtx(project, extra = {}) {
  return {
    op: findOperation('local', 'preflight'),
    projectRoot: project.root,
    manifest: manifestOf(project),
    kitDir: KIT_DIR,
    kitVersion: '1.0.0',
    bootstrap: { manifestErrors: [], majorMismatch: null },
    parentEnvNames: ['PATH', 'HOME', 'LANG'],
    gitEnv: gitEnv(project),
    childEnv: gitEnv(project),
    ...extra
  };
}

// A project in which every check of `preflight` passes: one Stage, hook, permission file, and refs.
function readyProject(overrides = ONE_STAGE) {
  const project = makeRepos(overrides);
  writeHook(project);
  writePermissions(project);
  return project;
}

async function preflight(project, { children = scriptedChildren(), deps = {}, ctx = {} } = {}) {
  const output = capture();
  const code = await runPreflight(preflightCtx(project, ctx), [], {
    toolVersion: toolVersion(), homeDir: project.home, runChild: children.runChild, ...deps
  });
  return { code, lines: output.out(), stderr: output.err() };
}

const has = (lines, level, fragment) => lines.some((entry) => entry.startsWith(level.padEnd(6)) && entry.includes(fragment));

describe('Rule snippet helpers (Requirement 14.1)', () => {
  it('parses the block style Kiro writes, quoted and plain items', () => {
    const text = [
      'rules:',
      '  - capability: skill',
      '    effect: allow',
      '    match:',
      '      - update-lambda-layers',
      '  - capability: shell',
      '    effect: allow',
      '    match:',
      '      - . ./.env',
      '      - "git push origin dev"',
      "      - 'it''s'",
      '      - aws codepipeline *',
      '  - effect: deny',
      '    capability: shell',
      '    match:',
      '      - "env"',
      '      - "a \\"quoted\\" word"'
    ].join('\n');
    expect(parsePermissionRules(text)).toEqual([
      { capability: 'skill', effect: 'allow', matches: ['update-lambda-layers'] },
      { capability: 'shell', effect: 'allow', matches: ['. ./.env', 'git push origin dev', "it's", 'aws codepipeline *'] },
      { capability: 'shell', effect: 'deny', matches: ['env', 'a "quoted" word'] }
    ]);
  });

  it('builds one allow rule per Stage and the denies of Requirement 14.1', () => {
    const project = makeProject();
    projects.push(project);
    const rules = requiredRules(manifestOf(project));
    const patterns = (effect) => rules.filter((rule) => rule.effect === effect).map((rule) => rule.pattern);
    expect(patterns('allow')).toEqual([
      '.kiro/agent-deploy/ad local *', '.kiro/agent-deploy/ad test *', '.kiro/agent-deploy/ad beta *',
      'git push origin dev', 'git push origin dev:test', 'git push origin *:refs/heads/beta'
    ]);
    expect(patterns('deny')).toEqual(expect.arrayContaining([
      'git push *main*', 'git push * +*', 'git push origin :*', 'git push github *', 'git rebase *',
      'git reset *--hard*', 'git commit --amend*', '. ./.env-*', 'source *.env-*', 'cat *.env-*',
      'env', 'printenv', 'printenv *', 'aws ssm *', 'aws secretsmanager *'
    ]));
  });
});

describe('local preflight: checks 1 to 7 (Requirement 10.2)', () => {
  it('prints an `ok` line for every check and exits 0 when everything is in place', async () => {
    const project = readyProject();
    const { code, lines } = await preflight(project);
    expect(code).toBe(0);
    expect(lines).toEqual(expect.arrayContaining([
      'ok    kit 1.0.0 checksum, manifest agent-deploy@1',
      'ok    tools bash 5.2 node 24 aws 2 git 2.43 curl 8.5',
      'ok    .env-test mode 0600 ignored names match',
      'ok    agent environment holds no manifest variable',
      expect.stringMatching(/^ok {4}rule snippet installed \(\d+ rules\)$/),
      'ok    hook enabled mode enforce',
      'ok    refs on dev; dev level with origin/dev; test level with origin/test',
      'ok    test account check',
      'ok    extensions: no earlier run'
    ]));
    expect(lines.some((entry) => entry.startsWith('STOP'))).toBe(false);
  });

  it('prints the checks of one Stage in the order of Requirement 10.2.8', async () => {
    const project = readyProject();
    const { lines } = await preflight(project);
    const order = ['test account check', 'test names', 'test templates', 'test secrets', 'test probe', 'test identity', 'test idle'];
    const positions = order.map((fragment) => lines.findIndex((entry) => entry.includes(fragment)));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  describe('check 1: kit, version, Manifest', () => {
    it('prints each failing Manifest pointer, runs nothing else, and exits 1', async () => {
      const project = readyProject();
      const children = scriptedChildren();
      const { code, lines } = await preflight(project, {
        children, ctx: { bootstrap: { manifestErrors: ['manifest /caps: must be of type object'], majorMismatch: null } }
      });
      expect(code).toBe(1);
      expect(lines).toEqual(['STOP  manifest /caps: must be of type object']);
      expect(children.calls).toEqual([]);
    });

    it('prints the major mismatch', async () => {
      const project = readyProject();
      const { code, lines } = await preflight(project, {
        ctx: { bootstrap: { manifestErrors: [], majorMismatch: 'kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)' } }
      });
      expect(code).toBe(1);
      expect(lines).toEqual(['STOP  kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)']);
    });

    it('handles an invalid Manifest that gave no Manifest object', async () => {
      const project = readyProject();
      const { code, lines } = await preflight(project, {
        ctx: { manifest: null, bootstrap: { manifestErrors: ['manifest (root): is not valid JSON'], majorMismatch: null } }
      });
      expect(code).toBe(1);
      expect(lines).toEqual(['STOP  manifest (root): is not valid JSON']);
    });
  });

  describe('check 2: tools', () => {
    it('stops for a missing tool, naming it', async () => {
      const project = readyProject();
      const { code, lines } = await preflight(project, { deps: { toolVersion: toolVersion({ aws: null }) } });
      expect(code).toBe(1);
      expect(has(lines, 'STOP', 'tools aws missing')).toBe(true);
    });

    it('stops for a bash older than 4.4 and a node older than 20', async () => {
      const project = readyProject();
      const { lines } = await preflight(project, {
        deps: { toolVersion: toolVersion({ bash: 'GNU bash, version 4.3.48(1)-release', node: 'v18.19.0' }) }
      });
      expect(has(lines, 'STOP', 'tools bash 4.3 is older than 4.4')).toBe(true);
      expect(has(lines, 'STOP', 'tools node 18.19 is older than 20.0')).toBe(true);
    });

    it('stops when a version line cannot be read', async () => {
      const project = readyProject();
      const { lines } = await preflight(project, { deps: { toolVersion: toolVersion({ git: 'something else' }) } });
      expect(has(lines, 'STOP', 'tools git version not readable')).toBe(true);
    });

    it('checks python3 only when the gate has a python-unittest package', async () => {
      const project = readyProject({
        manifest: { ...ONE_STAGE.manifest, gate: { packages: [{ kind: 'python-unittest', path: 'application-infrastructure/build-scripts', pattern: 'test_*.py' }] } }
      });
      const missing = await preflight(project, { deps: { toolVersion: toolVersion({ python3: null }) } });
      expect(has(missing.lines, 'STOP', 'tools python3 missing')).toBe(true);
      const found = await preflight(project);
      expect(found.lines).toContain('ok    tools bash 5.2 node 24 aws 2 git 2.43 curl 8.5 python3 3.12');
    });
  });

  describe('check 3: Stage files (names only)', () => {
    it('stops when the file is missing, and skips that Stage\'s children', async () => {
      const project = readyProject();
      execFileSync('rm', ['-f', project.stageFile('test')]);
      const children = scriptedChildren();
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(has(lines, 'STOP', '.env-test not found')).toBe(true);
      expect(has(lines, 'STOP', 'test checks skipped (stage file)')).toBe(true);
      expect(children.calls).toEqual([]);
    });

    it('stops for a mode that allows group access, and prints the mode', async () => {
      const project = readyProject({ ...ONE_STAGE, stageModes: { test: 0o640 } });
      const { lines } = await preflight(project);
      expect(has(lines, 'STOP', '.env-test mode 0640 allows group or other access')).toBe(true);
    });

    it('accepts a stricter mode than 0600', async () => {
      const project = readyProject({ ...ONE_STAGE, stageModes: { test: 0o400 } });
      const { lines } = await preflight(project);
      expect(lines).toContain('ok    .env-test mode 0400 ignored names match');
    });

    it('stops when git does not ignore the file', async () => {
      const project = readyProject({ ...ONE_STAGE, gitignore: '.agent-run/\n' });
      const { lines } = await preflight(project);
      expect(has(lines, 'STOP', '.env-test is not ignored by git')).toBe(true);
    });

    it('reports a refused line by number only', async () => {
      const project = readyProject({ ...ONE_STAGE, stageValues: { test: { ...ONE_STAGE.stageValues.test, MCP_API_KEY: '$(touch /tmp/marker)' } } });
      const { lines } = await preflight(project);
      const finding = lines.find((entry) => entry.includes('is not allowed'));
      expect(finding).toMatch(/^STOP {2}\.env-test line \d+ is not allowed$/);
      expect(lines.join('\n')).not.toContain('marker');
    });

    it('warns for a Secret that is not an ssm: reference, and prints the name only', async () => {
      const project = readyProject({ ...ONE_STAGE, stageValues: { test: { ...ONE_STAGE.stageValues.test, AGENT_TEST_EMAIL: 'person-at-example-value' } } });
      const { code, lines } = await preflight(project);
      expect(code).toBe(0);
      expect(lines).toContain('WARN  .env-test AGENT_TEST_EMAIL not an ssm: reference');
      expect(lines.join('\n')).not.toContain('person-at-example-value');
    });

    it('stops for a Secret path outside the SSM roots', async () => {
      const project = readyProject({ ...ONE_STAGE, stageValues: { test: { ...ONE_STAGE.stageValues.test, MCP_API_KEY: 'ssm:/PROD/other/key' } } });
      const { lines } = await preflight(project);
      expect(has(lines, 'STOP', '.env-test MCP_API_KEY is not an allowed SSM path')).toBe(true);
    });

    it('stops when a Stage-only Secret appears in another Stage\'s file', async () => {
      const project = readyProject({
        manifest: { hookMode: 'enforce', variables: { AGENT_TEST_EMAIL: { class: 'pii', stages: ['test'], source: 'ssm' } } },
        stageValues: { beta: { AGENT_TEST_EMAIL: 'ssm:/DEV/demoapp/beta/email' } }
      });
      const children = scriptedChildren({}, ['test', 'beta']);
      const { lines } = await preflight(project, { children });
      expect(has(lines, 'STOP', '.env-beta AGENT_TEST_EMAIL is assigned to another stage')).toBe(true);
      expect(has(lines, 'STOP', 'beta checks skipped (stage file)')).toBe(true);
      expect(children.calls.map((call) => call.words.join(' '))).not.toContain('beta names');
    });

    it('stops for a missing identifier and warns for a missing Secret, an unknown name, and an override', async () => {
      const project = readyProject({
        ...ONE_STAGE,
        stageValues: { test: { PROFILE: null, MCP_API_KEY: null, AGENT_TEST_EMAIL: ONE_STAGE.stageValues.test.AGENT_TEST_EMAIL, SOMETHING_ELSE: 'x', PIPELINE_ARN: 'y' } }
      });
      const { lines } = await preflight(project);
      expect(has(lines, 'STOP', '.env-test PROFILE is not defined')).toBe(true);
      expect(has(lines, 'WARN', '.env-test MCP_API_KEY not defined')).toBe(true);
      expect(has(lines, 'WARN', '.env-test SOMETHING_ELSE unknown name')).toBe(true);
      expect(has(lines, 'WARN', '.env-test override PIPELINE_ARN is still defined')).toBe(true);
    });
  });

  describe('check 4: the agent\'s own environment (G1)', () => {
    it('stops for each Manifest variable and override name in the inherited environment', async () => {
      const project = readyProject();
      const { code, lines } = await preflight(project, { ctx: { parentEnvNames: ['PATH', 'MCP_API_KEY', 'PIPELINE_ARN'] } });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  agent environment holds MCP_API_KEY');
      expect(lines).toContain('STOP  agent environment holds PIPELINE_ARN');
    });

    it('warns when the Shim passed no environment names', async () => {
      const project = readyProject();
      const { lines } = await preflight(project, { ctx: { parentEnvNames: null } });
      expect(has(lines, 'WARN', 'agent environment not checked')).toBe(true);
    });
  });

  describe('check 5: the Rule snippet in the workspace permission file', () => {
    it('stops when there is no workspace permission file', async () => {
      const project = makeRepos(ONE_STAGE);
      writeHook(project);
      const { code, lines } = await preflight(project);
      expect(code).toBe(1);
      expect(lines).toContain('STOP  rule snippet not installed (run local rules)');
    });

    it('stops when no file holds the Shim\'s `local` rule', async () => {
      const project = makeRepos(ONE_STAGE);
      writeHook(project);
      writePermissions(project, 'ffffffffffffffff', { text: 'rules:\n  - capability: shell\n    effect: allow\n    match:\n      - aws codepipeline *\n' });
      const { lines } = await preflight(project);
      expect(lines).toContain('STOP  rule snippet not installed (run local rules)');
    });

    it('prints each missing line', async () => {
      const project = makeRepos(ONE_STAGE);
      writeHook(project);
      writePermissions(project, 'a1b2c3d4e5f60718', { omit: ['printenv', 'aws ssm *', 'git push origin dev:test'] });
      const { code, lines } = await preflight(project);
      expect(code).toBe(1);
      expect(lines).toContain('STOP  rule snippet: 3 lines missing in workspace permission file');
      expect(lines).toContain('STOP  rule snippet missing deny printenv');
      expect(lines).toContain('STOP  rule snippet missing deny aws ssm *');
      expect(lines).toContain('STOP  rule snippet missing allow git push origin dev:test');
    });

    it('does not accept a rule that is present with the other effect', async () => {
      const project = makeRepos(ONE_STAGE);
      writeHook(project);
      const text = permissionsYaml(manifestOf(project), { omit: ['env'] })
        + '  - capability: shell\n    effect: allow\n    match:\n      - env\n';
      writePermissions(project, 'a1b2c3d4e5f60718', { text });
      const { lines } = await preflight(project);
      expect(lines).toContain('STOP  rule snippet missing deny env');
    });

    it('checks every file that holds the rule and warns when there are several', async () => {
      const project = makeRepos(ONE_STAGE);
      writeHook(project);
      writePermissions(project, 'a1b2c3d4e5f60718');
      writePermissions(project, 'b1b2c3d4e5f60718', { omit: ['env'] });
      const { code, lines } = await preflight(project);
      expect(code).toBe(1);
      expect(has(lines, 'WARN', 'rule snippet found in 2 workspace permission files')).toBe(true);
      expect(has(lines, 'ok', 'rule snippet installed in a1b2c3d4e5f60718')).toBe(true);
      expect(has(lines, 'STOP', 'rule snippet: 1 lines missing in workspace permission file in b1b2c3d4e5f60718')).toBe(true);
    });

    it('reads only the temporary HOME it is given and writes nothing under .kiro', async () => {
      const project = readyProject();
      const before = readFileSync(join(project.home, '.kiro', 'workspace-roots', 'a1b2c3d4e5f60718', 'permissions.yaml'), 'utf8');
      await preflight(project);
      const after = readFileSync(join(project.home, '.kiro', 'workspace-roots', 'a1b2c3d4e5f60718', 'permissions.yaml'), 'utf8');
      expect(after).toBe(before);
      expect(sh(project.root, ['status', '--short', '--', '.kiro/settings'])).toBe('');
    });
  });

  describe('check 6: the Guard hook file and its mode', () => {
    it('stops when the hook file is missing', async () => {
      const project = makeRepos(ONE_STAGE);
      writePermissions(project);
      const { code, lines } = await preflight(project);
      expect(code).toBe(1);
      expect(has(lines, 'STOP', `hook file ${HOOK_PATH} missing or not valid JSON`)).toBe(true);
    });

    it('stops when the file does not run the hook command on PreToolUse', async () => {
      const project = makeRepos(ONE_STAGE);
      writePermissions(project);
      writeHook(project, { command: 'echo hi' });
      const { lines } = await preflight(project);
      expect(has(lines, 'STOP', 'hook file does not run .kiro/agent-deploy/ad local hook on PreToolUse')).toBe(true);
    });

    it('warns when the hook is disabled', async () => {
      const project = makeRepos(ONE_STAGE);
      writePermissions(project);
      writeHook(project, { enabled: false });
      const { code, lines } = await preflight(project);
      expect(code).toBe(0);
      expect(has(lines, 'WARN', 'hook disabled')).toBe(true);
    });

    it('warns "hook not enforcing" in observe mode', async () => {
      const project = readyProject({ manifest: { ...ONE_STAGE.manifest, hookMode: 'observe' } });
      const { code, lines } = await preflight(project);
      expect(code).toBe(0);
      expect(lines).toContain('WARN  hook mode observe (hook not enforcing)');
    });
  });

  describe('check 7: refs', () => {
    it('stops when the current branch is not the dev branch', async () => {
      const project = readyProject();
      sh(project.root, ['checkout', '-q', 'test']);
      const { code, lines } = await preflight(project);
      expect(code).toBe(1);
      expect(has(lines, 'STOP', 'refs on test;')).toBe(true);
      expect(has(lines, 'STOP', 'not on dev')).toBe(true);
    });

    it('prints a position other than level without a failure', async () => {
      const project = readyProject();
      commitFile(project.root, 'docs/a.md', 'a\n');
      const { code, lines } = await preflight(project);
      expect(code).toBe(0);
      expect(has(lines, 'ok', 'dev ahead 1;')).toBe(true);
    });

    it('warns when a Stage branch is missing locally or on the remote', async () => {
      const project = readyProject();
      sh(project.root, ['branch', '-q', '-D', 'test']);
      const { lines } = await preflight(project);
      expect(has(lines, 'WARN', 'test unknown')).toBe(true);
    });
  });
});

describe('local preflight: check 8, each Stage in child processes', () => {
  it('starts the three children of each Stage in turn, the internal one with a token', async () => {
    const project = readyProject();
    const children = scriptedChildren();
    await preflight(project, { children });
    expect(children.calls.map((call) => call.words)).toEqual([
      ['__preflight', 'test'], ['test', 'names'], ['test', 'probe']
    ]);
    expect(children.calls[0].token).toMatch(/^[0-9a-f]{64}$/);
    expect(children.calls[1].token).toBeNull();
    expect(children.calls[2].token).toBeNull();
  });

  it('runs every Stage in Manifest order and prints each Stage\'s lines', async () => {
    const project = readyProject({ manifest: { hookMode: 'enforce' } });
    const children = scriptedChildren({}, ['test', 'beta']);
    const { code, lines } = await preflight(project, { children });
    expect(code).toBe(0);
    expect(children.calls.map((call) => call.words.join(' '))).toEqual([
      '__preflight test', 'test names', 'test probe', '__preflight beta', 'beta names', 'beta probe'
    ]);
    expect(lines.findIndex((entry) => entry.includes('beta account check')))
      .toBeGreaterThan(lines.findIndex((entry) => entry.includes('test idle')));
  });

  it('prints ok lines from the children\'s answers, with counts and no values', async () => {
    const project = readyProject();
    const { lines } = await preflight(project);
    expect(lines).toEqual(expect.arrayContaining([
      'ok    test account check',
      'ok    test names: 3 exist',
      'ok    test templates: pipeline@2: template pipeline v2.0.15; network@0.2: template network v0.2.4',
      'ok    test secrets: 2 resolved',
      'ok    test probe: 2 reads ok, 1 skipped, 13 writes denied',
      'ok    test identity: AgentReadOnly role',
      'ok    test idle'
    ]));
  });

  describe('the account check', () => {
    it('stops with the identity mismatch and starts no other child for the Stage', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        '__preflight test': { code: 1, stdout: '', stderr: 'STOP: caller identity does not match ACCOUNT_ID\n' }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  test account check: caller identity does not match ACCOUNT_ID');
      expect(children.calls.map((call) => call.words.join(' '))).toEqual(['__preflight test']);
    });

    it('labels another Stage setup failure as such', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        '__preflight test': { code: 1, stdout: '', stderr: 'STOP: MCP_API_KEY is assigned to another stage\n' }
      });
      const { lines } = await preflight(project, { children });
      expect(lines).toContain('STOP  test stage setup: MCP_API_KEY is assigned to another stage');
    });

    it('stops when a child could not run at all', async () => {
      const project = readyProject();
      const children = scriptedChildren({ '__preflight test': { code: null, stdout: '', stderr: '' } });
      const { lines } = await preflight(project, { children });
      expect(lines).toContain('STOP  test stage setup: child exit none');
    });
  });

  describe('names', () => {
    it('stops and lists each missing Expression', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        'test names': {
          code: 1,
          stdout: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline exists\n${CLOUDFRONT_DOMAIN} missing\n${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build missing\n',
          stderr: ''
        }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  test names: missing ${CLOUDFRONT_DOMAIN}, ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build');
    });

    it('warns for an override that differs and ignores one that matches', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        'test names': {
          code: 0,
          stdout: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline exists\n${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline override differs\n${MCP_ENDPOINT} override matches\n',
          stderr: ''
        }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(0);
      expect(lines).toContain('WARN  test names: override differs ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline');
      expect(lines).toContain('ok    test names: 1 exist');
    });

    it('stops with the child\'s STOP text when it printed no names', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        'test names': { code: 3, stdout: '', stderr: 'STOP: aws cloudformation describe-stacks: AccessDenied\n' }
      });
      const { lines } = await preflight(project, { children });
      expect(lines).toContain('STOP  test names: not reported (aws cloudformation describe-stacks: AccessDenied)');
    });
  });

  describe('template versions, Secret references, and idle (from the `__preflight` child)', () => {
    it('relays a WARN and a STOP, and a check the child did not report', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        '__preflight test': {
          code: 1,
          stdout: [
            'ok account',
            'WARN templates: network@0.2: template network minor version differs (manifest network@0.2, stack v0.3.1)',
            'STOP secrets: secret MCP_API_KEY unavailable (ParameterNotFound)'
          ].join('\n'),
          stderr: 'STOP: aws codepipeline list-pipeline-executions: AccessDenied\n'
        }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(has(lines, 'WARN', 'test templates: network@0.2: template network minor version differs')).toBe(true);
      expect(lines).toContain('STOP  test secrets: secret MCP_API_KEY unavailable (ParameterNotFound)');
      expect(lines).toContain('STOP  test idle: not reported (aws codepipeline list-pipeline-executions: AccessDenied)');
    });

    it('stops when the pipeline is busy', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        '__preflight test': { code: 1, stdout: `${OK_PRE.replace('ok idle', 'STOP idle: pipeline busy')}\n`, stderr: '' }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  test idle: pipeline busy');
    });
  });

  describe('probe and the identity kind', () => {
    it('stops with the code of each failed read', async () => {
      const project = readyProject();
      const probe = ['codepipeline list-pipeline-executions: AccessDenied', 'logs filter-log-events: ResourceNotFoundException',
        'cloudformation describe-stacks: ok', ...SIMULATED_WRITES.map((action) => `${action}: denied`)].join('\n');
      const children = scriptedChildren({ 'test probe': { code: 1, stdout: `${probe}\n`, stderr: '' } });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  test probe: codepipeline list-pipeline-executions: AccessDenied; logs filter-log-events: ResourceNotFoundException');
    });

    it('stops for a write the role is allowed to make', async () => {
      const project = readyProject();
      const probe = ['cloudformation describe-stacks: ok', 'codepipeline:StartPipelineExecution: denied'].join('\n');
      const children = scriptedChildren({
        'test probe': { code: 1, stdout: `${probe}\n`, stderr: 'STOP: cloudformation:UpdateStack allowed\n' }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(1);
      expect(lines).toContain('STOP  test probe: cloudformation:UpdateStack allowed');
    });

    it('warns "owner profile (transition mode)" and keeps the reads', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        'test probe': {
          code: 0,
          stdout: 'cloudformation describe-stacks: ok\n',
          stderr: 'WARN: owner profile (transition mode)\nWARN: simulation skipped (owner profile)\n'
        }
      });
      const { code, lines } = await preflight(project, { children });
      expect(code).toBe(0);
      expect(lines).toContain('ok    test probe: 1 reads ok');
      expect(lines).toContain('WARN  test identity: owner profile (transition mode)');
    });

    it('warns when the simulation was skipped for a role with a path', async () => {
      const project = readyProject();
      const children = scriptedChildren({
        'test probe': {
          code: 0,
          stdout: 'cloudformation describe-stacks: ok\n',
          stderr: 'WARN: simulation skipped (role not found; a role with a path is not supported)\n'
        }
      });
      const { lines } = await preflight(project, { children });
      expect(has(lines, 'WARN', 'test identity: simulation skipped (role not found')).toBe(true);
    });

    it('stops when the probe child printed nothing', async () => {
      const project = readyProject();
      const children = scriptedChildren({ 'test probe': { code: null, stdout: '', stderr: '' } });
      const { lines } = await preflight(project, { children });
      expect(lines).toContain('STOP  test probe: not reported (child exit none)');
      expect(lines).toContain('STOP  test identity: not reported');
    });
  });
});

describe('local preflight: check 9, Extensions changed since the last Run (G9)', () => {
  function recordWithRunId(project) {
    return commitFile(project.root, `${SPEC_DIR}/VERIFICATION.md`, '# Record\n\nRun ID: 20261216t101500z\n', 'record');
  }

  it('prints "no earlier run" when no Record names a Run ID', async () => {
    const project = readyProject();
    commitFile(project.root, `${SPEC_DIR}/VERIFICATION.md`, '# Record\n\nNo run yet.\n', 'record');
    const { lines } = await preflight(project);
    expect(lines).toContain('ok    extensions: no earlier run');
  });

  it('prints "none changed" when no Extension changed since the Record', async () => {
    const project = readyProject();
    commitFile(project.root, '.kiro/agent-deploy/ext/drill.mjs', 'export const ops = {};\n', 'ext before');
    recordWithRunId(project);
    commitFile(project.root, 'docs/other.md', 'x\n');
    const { lines } = await preflight(project);
    expect(lines).toContain('ok    extensions: none changed');
  });

  it('warns once for each Extension changed after the Record', async () => {
    const project = readyProject();
    commitFile(project.root, '.kiro/agent-deploy/ext/drill.mjs', 'export const ops = {};\n', 'ext before');
    const record = recordWithRunId(project);
    commitFile(project.root, '.kiro/agent-deploy/ext/drill.mjs', 'export const ops = { a: 1 };\n', 'ext changed');
    commitFile(project.root, '.kiro/agent-deploy/ext/shift.mjs', 'export const ops = {};\n', 'ext new');
    commitFile(project.root, '.kiro/agent-deploy/ext/notes.txt', 'not an extension\n', 'not ext');
    const { code, lines } = await preflight(project);
    expect(code).toBe(0);
    expect(lines).toContain(`WARN  extension drill changed since ${record.slice(0, 7)}`);
    expect(lines).toContain(`WARN  extension shift changed since ${record.slice(0, 7)}`);
    expect(lines.filter((entry) => entry.includes('extension '))).toHaveLength(2);
  });
});

describe('local preflight: the summary in the Run state (Requirement 10.5)', () => {
  it('writes preflight.txt, mode 0600, with the printed lines and a result', async () => {
    const project = readyProject();
    mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
    const { runId } = startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
    const { lines } = await preflight(project);
    const path = join(project.root, '.agent-run', runId, 'preflight.txt');
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const text = readFileSync(path, 'utf8');
    lines.forEach((entry) => expect(text).toContain(entry));
    expect(text).toMatch(/result ok at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\n$/);
  });

  it('records a STOP result, and writes nothing when there is no Run', async () => {
    const project = readyProject();
    const none = await preflight(project, { ctx: { parentEnvNames: ['MCP_API_KEY'] } });
    expect(none.code).toBe(1);
    expect(() => statSync(join(project.root, '.agent-run'))).toThrow();
    mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
    const { runId } = startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
    await preflight(project, { ctx: { parentEnvNames: ['MCP_API_KEY'] } });
    expect(readFileSync(join(project.root, '.agent-run', runId, 'preflight.txt'), 'utf8')).toMatch(/result STOP at /);
  });

  it('Property: no Stage value reaches the output or the summary', async () => {
    await fc.assert(fc.asyncProperty(
      fc.stringMatching(/^[a-z]{8,12}$/), fc.stringMatching(/^[a-z]{8,12}$/), fc.stringMatching(/^[a-z]{8,12}$/),
      async (prefix, projectId, profile) => {
        const project = readyProject({
          ...ONE_STAGE,
          stageValues: { test: { ...ONE_STAGE.stageValues.test, PREFIX: `zq${prefix}`, PROJECT_ID: `zq${projectId}`, PROFILE: `zq${profile}`, AGENT_TEST_EMAIL: `zq${prefix}at${profileSafe(profile)}` } }
        });
        mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
        const { runId } = startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
        const { lines, stderr } = await preflight(project);
        const printed = [...lines, ...stderr].join('\n') + readFileSync(join(project.root, '.agent-run', runId, 'preflight.txt'), 'utf8');
        for (const value of [`zq${prefix}`, `zq${projectId}`, `zq${profile}`]) {
          expect(printed).not.toContain(value);
        }
        project.cleanup();
        projects.pop();
      }
    ), fcOptions(10));
  }, 120000);
});

function profileSafe(value) {
  return value.slice(0, 4);
}

// ------------------------------------------------------------------------------------------------
// Template versions (Requirement 6.7): the functions of task 2.6, wired into the `__preflight` child.

describe('template versions are wired into preflight (Requirement 6.7)', () => {
  it('uses findTemplateVersion and compareTemplateVersion for each template of the Manifest', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    project.writeFixture('cloudformation.describe-stacks.1.json', JSON.stringify(['Atlantis pipeline v2.0.15', []]));
    project.writeFixture('cloudformation.describe-stacks.2.json', JSON.stringify([null, [{ Key: 'atlantis:TemplateVersion', Value: 'v0.3.1' }]]));
    project.writeFixture('cloudformation.describe-stacks.3.json', JSON.stringify(['A storage stack', []]));
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(0);
    expect(output.out()).toEqual([
      'ok account',
      'WARN templates: pipeline@2: template pipeline v2.0.15; network@0.2: template network minor version differs (manifest network@0.2, stack v0.3.1); storage-s3-artifacts@2: no template version exposed',
      'ok secrets: 2 resolved',
      'ok idle'
    ]);
    // The same text the pure functions produce.
    expect(compareTemplateVersion('network@0.2', findTemplateVersion(null, [{ Key: 'atlantis:TemplateVersion', Value: 'v0.3.1' }])).level).toBe('warn');
  });

  it('reads `atlantis:TemplateVersion` of the storage stack for storage-s3-oac-for-cloudfront@0.2 (V13)', async () => {
    const project = makeProject({
      ...ONE_STAGE,
      manifest: { ...ONE_STAGE.manifest, templates: { storage: 'storage-s3-oac-for-cloudfront@0.2' } }
    });
    projects.push(project);
    const ctx = stageCtx(project);
    expect(ctx.manifest.templates.storage).toBe('storage-s3-oac-for-cloudfront@0.2');
    const tags = [
      { Key: 'atlantis:TemplateFile', Value: 's3://example-bucket/atlantis/templates/v2/storage/template-storage-s3-oac-for-cloudfront.yml' },
      { Key: 'atlantis:TemplateVersion', Value: 'v0.2.0/2026-09-23 b3ae07' }
    ];
    project.writeFixture('cloudformation.describe-stacks.1.json', JSON.stringify(['Atlantis pipeline v2.0.15', []]));
    project.writeFixture('cloudformation.describe-stacks.2.json', JSON.stringify(['Network v0.2.1', []]));
    project.writeFixture('cloudformation.describe-stacks.3.json', JSON.stringify(['A storage stack', tags]));
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(0);
    expect(output.out()[1]).toBe(
      'ok templates: pipeline@2: template pipeline v2.0.15; network@0.2: template network v0.2.1; storage-s3-oac-for-cloudfront@0.2: template storage-s3-oac-for-cloudfront v0.2.0'
    );
  });
  it('prints STOP for a different major version', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    project.writeFixture('cloudformation.describe-stacks.1.json', JSON.stringify(['Atlantis pipeline v3.0.0', []]));
    project.writeFixture('cloudformation.describe-stacks.2.json', JSON.stringify(['Network v0.2.0', []]));
    project.writeFixture('cloudformation.describe-stacks.3.json', JSON.stringify(['Storage v2.0.0', []]));
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(1);
    expect(output.out()[1]).toMatch(/^STOP templates: pipeline@2: template pipeline major version differs \(manifest pipeline@2, stack v3\.0\.0\);/);
  });

  it('prints WARN for a stack that does not exist and STOP for another AWS error', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    project.writeFixture('cloudformation.describe-stacks.1.error', 'ValidationError');
    project.writeFixture('cloudformation.describe-stacks.2.error', 'AccessDenied');
    project.writeFixture('cloudformation.describe-stacks.3.json', JSON.stringify(['Storage v2.0.0', []]));
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(1);
    expect(output.out()[1]).toBe('STOP templates: pipeline@2: stack not found; network@0.2: aws cloudformation describe-stacks: AccessDenied; storage-s3-artifacts@2: template storage-s3-artifacts v2.0.0');
  });
});

// A context like the one ad.mjs builds for a Stage operation, over the fake `aws`. `operationName` is
// `__preflight` (the hidden child) or `probe`: the AWS layer applies that operation's registry entry.
function stageCtx(project, { operationName = '__preflight', references } = {}) {
  const operation = operationName === '__preflight' ? findOperation('internal', operationName) : findOperation('stage', operationName);
  const manifest = manifestOf(project);
  const identifiers = new Map(Object.entries({
    PREFIX: 'acme', PROJECT_ID: 'demoapp', STAGE_ID: 'test', REGION: 'us-east-1', ACCOUNT_ID: '111111111111', PROFILE: 'fake-test-profile'
  }));
  const aws = createAws({
    operation, profile: 'fake-test-profile', region: 'us-east-1', env: gitEnv(project), sleep: async () => {}
  });
  const refs = references ?? new Map([
    ['MCP_API_KEY', { class: 'secret', path: '/DEV/demoapp/agent/mcp-api-key' }],
    ['AGENT_TEST_EMAIL', { class: 'pii', path: '/DEV/demoapp/agent/agent-test-email' }]
  ]);
  project.writeFixture('ssm.get-parameter.json', JSON.stringify(['SecureString', 'zz-secret-value']));
  return {
    op: operation,
    stageName: 'test',
    projectRoot: project.root,
    manifest,
    naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS }),
    stage: { identifiers, references: refs, overrides: new Map() },
    aws,
    withSecret: createSecrets({ aws, references: refs, ssmRoots: manifest.ssmRoots }).withSecret
  };
}

// ------------------------------------------------------------------------------------------------
// `<stage> probe` (Requirement 10.3, design.md Section 15)

const PROBE_READS = [
  'codepipeline list-pipeline-executions', 'codepipeline get-pipeline-state', 'codepipeline get-pipeline-execution',
  'codepipeline list-action-executions', 'codebuild batch-get-projects', 'codebuild batch-get-builds',
  'logs describe-log-groups', 'logs describe-log-streams', 'logs filter-log-events', 'cloudformation describe-stacks',
  'cloudformation describe-stack-resources', 'cloudformation describe-stack-resource',
  'cloudformation describe-stack-events', 'cloudwatch describe-alarms'
];

// Template versions that match the Manifest: pipeline@2, network@0.2, storage-s3-artifacts@2.
function writeVersionFixtures(project) {
  project.writeFixture('cloudformation.describe-stacks.1.json', JSON.stringify(['Pipeline v2.0.1', []]));
  project.writeFixture('cloudformation.describe-stacks.2.json', JSON.stringify(['Network v0.2.1', []]));
  project.writeFixture('cloudformation.describe-stacks.3.json', JSON.stringify(['Storage v2.0.1', []]));
}

function writeProbeFixtures(project, options = {}) {
  const { arn = AGENT_ARN, writes = 'implicitDeny', ssmReads = 'explicitDeny', executions = [EXEC_ID] } = options;
  const put = (name, value) => project.writeFixture(name, JSON.stringify(value));
  put('codepipeline.list-pipeline-executions.json', executions);
  put('codepipeline.get-pipeline-state.json', 'acme-demoapp-test-Pipeline');
  put('codepipeline.get-pipeline-execution.json', 'Succeeded');
  put('codepipeline.list-action-executions.json', ['Build']);
  put('codebuild.batch-get-projects.json', ['acme-demoapp-test-Build']);
  put('codebuild.batch-get-builds.json', []);
  put('logs.describe-log-groups.json', ['/aws/codebuild/acme-demoapp-test-Build']);
  put('logs.describe-log-streams.json', ['stream']);
  put('logs.filter-log-events.json', []);
  put('cloudformation.describe-stacks.json', 'CREATE_COMPLETE');
  put('cloudformation.describe-stack-resources.json', ['ReadFunction']);
  put('cloudformation.describe-stack-resource.json', 'CREATE_COMPLETE');
  put('cloudformation.describe-stack-events.json', ['event1']);
  put('cloudwatch.describe-alarms.json', []);
  put('sts.get-caller-identity.json', arn);
  put('iam.simulate-principal-policy.1.json', SIMULATED_WRITES.map((action) => [action, writes]));
  put('iam.simulate-principal-policy.2.json', SIMULATED_SSM_READS.map((action) => [action, ssmReads]));
}

async function probeOf(project, fixtureOptions) {
  writeProbeFixtures(project, fixtureOptions);
  const output = capture();
  const code = await runProbe(stageCtx(project, { operationName: 'probe' }));
  return { code, lines: output.out(), stderr: output.err() };
}

function awsCalls(project) {
  return project.awsLog().map((entry) => `${entry.argv[0]} ${entry.argv[1]}`);
}

describe('<stage> probe (Requirement 10.3)', () => {
  it('reads once per allowed call, then simulates every write as denied', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const { code, lines, stderr } = await probeOf(project);
    expect(code).toBe(0);
    expect(lines.slice(0, PROBE_READS.length)).toEqual(PROBE_READS.map((read) => `${read}: ok`));
    expect(lines.slice(PROBE_READS.length)).toEqual([...SIMULATED_WRITES, ...SIMULATED_SSM_READS].map((action) => `${action}: denied`));
    expect(stderr).toEqual([]);
  });

  it('makes only read and simulate calls, each once, and passes the role and the resources to the simulation', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    await probeOf(project);
    const calls = awsCalls(project);
    expect(calls.filter((call) => !call.startsWith('iam ') && !call.startsWith('sts '))).toEqual(PROBE_READS);
    expect(calls.every((call) => /^\S+ (describe-|get-|list-|filter-|batch-get-|simulate-)/.test(call))).toBe(true);
    const simulations = project.awsLog().filter((entry) => entry.argv[0] === 'iam').map((entry) => entry.argv);
    expect(simulations).toHaveLength(2);
    const [writes, reads] = simulations;
    expect(writes[writes.indexOf('--policy-source-arn') + 1]).toBe('arn:aws:iam::111111111111:role/acme-demoapp-test-AgentReadOnly');
    expect(writes.slice(writes.indexOf('--action-names') + 1, writes.indexOf('--resource-arns'))).toEqual(SIMULATED_WRITES);
    expect(writes.slice(writes.indexOf('--resource-arns') + 1, writes.indexOf('--resource-arns') + 3)).toEqual([
      'arn:aws:cloudformation:us-east-1:111111111111:stack/acme-demoapp-test-application/*',
      'arn:aws:codepipeline:us-east-1:111111111111:acme-demoapp-test-Pipeline'
    ]);
    expect(reads.slice(reads.indexOf('--action-names') + 1, reads.indexOf('--resource-arns'))).toEqual(SIMULATED_SSM_READS);
    expect(reads.slice(reads.indexOf('--resource-arns') + 1, reads.indexOf('--resource-arns') + 3)).toEqual([
      'arn:aws:ssm:us-east-1:111111111111:parameter/PROD/x', 'arn:aws:ssm:us-east-1:111111111111:parameter/x/TEST/y'
    ]);
  });

  it('reads alarms by one exact Stage name, because a prefix query is authorized against alarm:*', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    await probeOf(project);
    const alarms = project.awsLog().filter((entry) => entry.argv[0] === 'cloudwatch').map((entry) => entry.argv);
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).not.toContain('--alarm-name-prefix');
    const names = alarms[0][alarms[0].indexOf('--alarm-names') + 1];
    expect(names).toBe('acme-demoapp-test-AgentProbe-00000000');
  });

  it('skips the two reads that need an execution when the pipeline has none', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const { code, lines } = await probeOf(project, { executions: [] });
    expect(code).toBe(0);
    expect(lines).toContain('codepipeline get-pipeline-execution: skipped (no execution)');
    expect(lines).toContain('codepipeline list-action-executions: skipped (no execution)');
  });

  it('prints the error code of a failed read, keeps reading, and exits 1', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    writeProbeFixtures(project);
    project.writeFixture('logs.filter-log-events.error', 'AccessDeniedException\nUser: arn:aws:iam::111111111111:role/x is not authorized');
    const output = capture();
    const code = await runProbe(stageCtx(project, { operationName: 'probe' }));
    const text = [...output.out(), ...output.err()].join('\n');
    expect(code).toBe(1);
    expect(text).toContain('logs filter-log-events: AccessDeniedException');
    expect(text).toContain('cloudformation describe-stack-events: ok');
    expect(text).not.toContain('is not authorized');
    expect(text).not.toContain('arn:aws:iam');
  });

  it('prints `STOP: <action> allowed` for a write the role may make, and denies the rest', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    writeProbeFixtures(project);
    project.writeFixture('iam.simulate-principal-policy.1.json', JSON.stringify(
      SIMULATED_WRITES.map((action) => [action, action === 'lambda:UpdateFunctionCode' ? 'allowed' : 'implicitDeny'])
    ));
    const output = capture();
    const code = await runProbe(stageCtx(project, { operationName: 'probe' }));
    expect(code).toBe(1);
    expect(output.err()).toEqual(['STOP: lambda:UpdateFunctionCode allowed']);
    expect(output.out()).toContain('cloudformation:UpdateStack: denied');
    expect(output.out()).not.toContain('lambda:UpdateFunctionCode: denied');
  });

  it('stops for an action that has no usable answer, and for an unknown decision', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    writeProbeFixtures(project);
    project.writeFixture('iam.simulate-principal-policy.2.json', JSON.stringify([['ssm:GetParameter', 'maybe']]));
    const output = capture();
    const code = await runProbe(stageCtx(project, { operationName: 'probe' }));
    expect(code).toBe(1);
    expect(output.err()).toEqual(['STOP: ssm:GetParameter has no usable answer', 'STOP: ssm:GetParametersByPath has no usable answer']);
  });

  it.each([
    ['an SSO role', 'arn:aws:sts::111111111111:assumed-role/AWSReservedSSO_Admin_0123456789abcdef/someone'],
    ['an IAM user', 'arn:aws:iam::111111111111:user/someone'],
    ['the agent role of another account', 'arn:aws:sts::999999999999:assumed-role/acme-demoapp-test-AgentReadOnly/s'],
    ['the agent role of another Stage', 'arn:aws:sts::111111111111:assumed-role/acme-demoapp-beta-AgentReadOnly/s']
  ])('warns "owner profile" and skips the simulation for %s', async (_label, arn) => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const { code, lines, stderr } = await probeOf(project, { arn });
    expect(code).toBe(0);
    expect(stderr).toEqual(['WARN: owner profile (transition mode)', 'WARN: simulation skipped (owner profile)']);
    expect(lines.filter((entry) => entry.endsWith(': denied'))).toEqual([]);
    expect(awsCalls(project).some((call) => call.startsWith('iam '))).toBe(false);
  });

  it('warns and skips the simulation when the role cannot be found (a role with a path)', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    writeProbeFixtures(project);
    project.writeFixture('iam.simulate-principal-policy.1.error', 'NoSuchEntity');
    const output = capture();
    const code = await runProbe(stageCtx(project, { operationName: 'probe' }));
    expect(code).toBe(0);
    expect(output.err()).toEqual(['WARN: simulation skipped (role not found; a role with a path is not supported)']);
  });

  it('prints no account ID, ARN, or session name', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const { lines, stderr } = await probeOf(project);
    const text = [...lines, ...stderr].join('\n');
    expect(text).not.toMatch(/\d{12}/);
    expect(text).not.toContain('agent-session');
    expect(text).not.toContain('arn:');
  });
});

describe('the Stage checks of the `__preflight` child', () => {
  it('prints account, templates, secrets, and idle lines, and no Secret value', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    writeVersionFixtures(project);
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(0);
    expect(output.out()[0]).toBe('ok account');
    expect(output.out().slice(2)).toEqual(['ok secrets: 2 resolved', 'ok idle']);
    expect([...output.out(), ...output.err()].join('\n')).not.toContain('zz-secret-value');
    expect(awsCalls(project).filter((call) => call === 'ssm get-parameter')).toHaveLength(2);
  });

  it('prints `ok secrets: none` for a Stage with no Secret reference', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project, { references: new Map() });
    writeVersionFixtures(project);
    const output = capture();
    await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(output.out()).toContain('ok secrets: none');
  });

  it('stops for each Secret that cannot be read, naming it and the AWS code', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    project.writeFixture('cloudformation.describe-stacks.json', JSON.stringify(['Stack v2.0.1', []]));
    project.writeFixture('ssm.get-parameter.error', 'ParameterNotFound');
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 0 });
    expect(code).toBe(1);
    expect(output.out()).toContain('STOP secrets: secret MCP_API_KEY unavailable (ParameterNotFound); secret AGENT_TEST_EMAIL unavailable (ParameterNotFound)');
  });

  it('stops when the pipeline is busy', async () => {
    const project = makeProject(ONE_STAGE);
    projects.push(project);
    const ctx = stageCtx(project);
    project.writeFixture('cloudformation.describe-stacks.json', JSON.stringify(['Stack v2.0.1', []]));
    const output = capture();
    const code = await runStageChecks(ctx, { idleCheck: async () => 1 });
    expect(code).toBe(1);
    expect(output.out().at(-1)).toBe('STOP idle: pipeline busy');
  });
});

// ------------------------------------------------------------------------------------------------
// The real children, `ad.mjs` as `local preflight` starts them, and the Shim. The fake `aws` answers.

function childRunner(project, namesResult) {
  return async (words, token) => {
    if (words[1] === 'names' && namesResult !== undefined) {
      return namesResult;
    }
    return runKitChild({
      nodePath: process.execPath,
      adPath: join(KIT_DIR, 'scripts', 'ad.mjs'),
      args: words,
      env: { ...gitEnv(project), AD_PROJECT_ROOT: project.root, ...(token === null ? {} : { AD_INTERNAL: token }) },
      timeoutMs: 30000
    });
  };
}

// Fixtures for a whole one-Stage preflight, in the order the children call the fake `aws`:
// `__preflight` (identity, three stacks, two Secrets, idle), then `probe` (identity, reads, identity, simulation).
function writeWholeRunFixtures(project) {
  writeProbeFixtures(project);
  const put = (name, value) => project.writeFixture(name, JSON.stringify(value));
  put('sts.get-caller-identity.1.json', '111111111111');
  put('sts.get-caller-identity.2.json', '111111111111');
  put('sts.get-caller-identity.3.json', AGENT_ARN);
  put('cloudformation.describe-stacks.1.json', ['Atlantis pipeline v2.0.15', []]);
  put('cloudformation.describe-stacks.2.json', ['Network v0.2.4', []]);
  put('cloudformation.describe-stacks.3.json', ['Storage v2.0.1', []]);
  put('ssm.get-parameter.json', ['SecureString', 'zz-secret-value-never-printed']);
  put('codepipeline.list-pipeline-executions.1.json', [[EXEC_ID, 'Succeeded', '2026-12-16T10:15:00+00:00']]);
  put('codepipeline.list-pipeline-executions.2.json', [EXEC_ID]);
}

const NAMES_OK = { code: 0, stdout: `${OK_NAMES}\n`, stderr: '' };

describe('local preflight with the real children', () => {
  it('runs `__preflight` and `probe` through ad.mjs and reports every Stage check as ok', async () => {
    const project = readyProject();
    writeWholeRunFixtures(project);
    const { code, lines, stderr } = await preflight(project, { children: { runChild: childRunner(project, NAMES_OK) } });
    expect(stderr).toEqual([]);
    expect(lines.filter((entry) => entry.startsWith('STOP') || entry.startsWith('WARN'))).toEqual([]);
    expect(code).toBe(0);
    expect(lines).toEqual(expect.arrayContaining([
      'ok    test account check',
      'ok    test templates: pipeline@2: template pipeline v2.0.15; network@0.2: template network v0.2.4; storage-s3-artifacts@2: template storage-s3-artifacts v2.0.1',
      'ok    test secrets: 2 resolved',
      'ok    test probe: 14 reads ok, 13 writes denied',
      'ok    test identity: AgentReadOnly role',
      'ok    test idle'
    ]));
    expect([...lines, ...stderr].join('\n')).not.toContain('zz-secret-value-never-printed');
  }, 120000);

  it('stops at the account check when the profile belongs to another account, after one child', async () => {
    const project = readyProject();
    writeWholeRunFixtures(project);
    project.writeFixture('sts.get-caller-identity.1.json', JSON.stringify('999999999999'));
    const runs = [];
    const inner = childRunner(project, NAMES_OK);
    const { code, lines } = await preflight(project, {
      children: {
        runChild: async (words, token) => {
          runs.push(words.join(' '));
          return inner(words, token);
        }
      }
    });
    expect(code).toBe(1);
    expect(lines).toContain('STOP  test account check: caller identity does not match ACCOUNT_ID');
    expect(runs).toEqual(['__preflight test']);
    expect(lines.join('\n')).not.toMatch(/999999999999|111111111111/);
  }, 120000);

  it('reports an Owner profile as WARN and a write the role may make as STOP', async () => {
    const project = readyProject();
    writeWholeRunFixtures(project);
    project.writeFixture('sts.get-caller-identity.3.json', JSON.stringify('arn:aws:sts::111111111111:assumed-role/AWSReservedSSO_Admin_0123/me'));
    const owner = await preflight(project, { children: { runChild: childRunner(project, NAMES_OK) } });
    expect(owner.code).toBe(0);
    expect(owner.lines).toContain('WARN  test identity: owner profile (transition mode)');

    const second = readyProject();
    writeWholeRunFixtures(second);
    second.writeFixture('iam.simulate-principal-policy.1.json', JSON.stringify(
      SIMULATED_WRITES.map((action) => [action, action === 'ssm:PutParameter' ? 'allowed' : 'implicitDeny'])
    ));
    const allowed = await preflight(second, { children: { runChild: childRunner(second, NAMES_OK) } });
    expect(allowed.code).toBe(1);
    expect(allowed.lines).toContain('STOP  test probe: ssm:PutParameter allowed');
  }, 120000);

  it('starts the real `names` child too, and stops for a stack that does not exist', async () => {
    const project = readyProject();
    writeWholeRunFixtures(project);
    project.writeFixture('cloudformation.describe-stacks.error', 'ValidationError');
    for (const number of [1, 2, 3]) {
      project.writeFixture(`cloudformation.describe-stacks.${number}.json`, JSON.stringify(['Stack v2.0.1', []]));
    }
    const { lines } = await preflight(project, { children: { runChild: childRunner(project) } });
    expect(lines.some((entry) => entry.startsWith('STOP') && entry.includes('test names:'))).toBe(true);
  }, 120000);
});

describe('local preflight through the Shim', () => {
  it('reports the Stage file, the inherited environment, the rule snippet, and the hook, and exits 1', async () => {
    const project = makeProject({ ...ONE_STAGE, stageModes: { test: 0o640 } });
    projects.push(project);
    const result = await project.run(['local', 'preflight'], { env: { MCP_API_KEY: 'zz-inherited-value' } });
    const lines = result.stdout.split('\n');
    expect(result.code).toBe(1);
    expect(lines).toContain('STOP  agent environment holds MCP_API_KEY');
    expect(lines).toContain('STOP  .env-test mode 0640 allows group or other access');
    expect(lines).toContain('STOP  rule snippet not installed (run local rules)');
    expect(has(lines, 'STOP', `hook file ${HOOK_PATH} missing`)).toBe(true);
    expect(has(lines, 'ok', 'kit 1.0.0 checksum, manifest agent-deploy@1')).toBe(true);
    expect(has(lines, 'ok', 'tools bash')).toBe(true);
    expect(has(lines, 'STOP', 'test checks skipped (stage file)')).toBe(true);
    expect(result.stdout + result.stderr).not.toContain('zz-inherited-value');
  }, 120000);

  it('exits 1 with the failing pointers when the Manifest is invalid, without the Manifest refusal of other operations', async () => {
    const project = makeProject();
    projects.push(project);
    writeFileSync(project.manifestPath, JSON.stringify({ kit: 'agent-deploy@1' }));
    const preflightResult = await project.run(['local', 'preflight']);
    expect(preflightResult.code).toBe(1);
    expect(preflightResult.stdout).toMatch(/^STOP {2}manifest /m);
    const other = await project.run(['local', 'refs']);
    expect(other.code).toBe(3);
  }, 120000);

  it('refuses the hidden `__preflight` child without the token of its parent', async () => {
    const project = makeProject();
    projects.push(project);
    const result = await project.run(['__preflight', 'test']);
    expect(result.code).toBe(2);
    expect(result.stdout).toContain('refused: internal operation');
    expect(project.awsLog()).toEqual([]);
  }, 120000);
});
