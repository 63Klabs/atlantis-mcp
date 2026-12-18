// Tests for `lib/ext.mjs` and the `x` operation (task 3.8, Requirements 16.1 to 16.5, design.md Section 18).
//
// Most tests call `runExtension(ctx, args)` with a context like the one ad.mjs builds for a Stage
// operation: the real AWS layer against the fake `aws` binary (tests/fakes/aws), a real Naming, and
// a temporary git repository that holds the Extension files. An Extension file is committed, staged,
// modified, or left untracked as the test needs. A module that loads bumps a counter on `globalThis`,
// so a test can prove that a refused Extension was never loaded. The spawning tests run the real Shim.
// Every value here is fake. No test calls AWS, sends a request, or reads a Stage file of this repository.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, mkdirSync, symlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { AwsRefusedError, createAws } from '../scripts/lib/aws.mjs';
import {
  EXTENSION_DIR, EXTENSION_NAME_PATTERN, EXTENSION_OP_PATTERN, MAX_EXTENSION_BYTES, MAX_SLEEP_MS, REFUSED_PATTERNS,
  createExtensionContext, extensionPath, findRefusedPattern, runExtension
} from '../scripts/lib/ext.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { installMask, uninstallMask } from '../scripts/lib/mask.mjs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { StateError, getStateValue, startRun } from '../scripts/lib/state.mjs';
import { writeChecksums } from './tools/write-checksums.mjs';

function fcOptions(numRuns = 50) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const EXT = 'drift-check';
const TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const TABLE = loadNamingTable();
const EXEC_ID = '0123abcd-4567-89ab-cdef-0123456789ab';
const KEY_VALUE = 'Zk3Qm8vLw2Xp9TrBn5Yd7';
const BODY_PATH = '.kiro/agent-deploy/requests/discover.json';
const COUNTER = '__adExtLoads';

const projects = [];

beforeEach(() => {
  delete globalThis[COUNTER];
});

afterEach(() => {
  jest.restoreAllMocks();
  uninstallMask();
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function track(project) {
  projects.push(project);
  return project;
}

function sh(cwd, args) {
  // >! execFileSync with an argument array: no shell interprets an argument.
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30000 });
}

// A project whose Manifest lists the given Extensions. The Extension folder exists.
function makeExtProject({ extensions = [EXT], manifest = {}, stageValues } = {}) {
  const project = track(makeProject({ manifest: { extensions, ...manifest }, stageValues }));
  mkdirSync(join(project.root, EXTENSION_DIR), { recursive: true });
  return project;
}

// The text of an Extension module: one marker line, then the `ops` map from the given body.
function extensionText(body) {
  return `globalThis.${COUNTER} = (globalThis.${COUNTER} ?? 0) + 1;\nexport const ops = {\n${body}\n};\n`;
}

function writeExtension(project, name, text) {
  writeFileSync(join(project.root, EXTENSION_DIR, `${name}.mjs`), text);
}

function commitExtension(project, name, text = null) {
  if (text !== null) {
    writeExtension(project, name, text);
  }
  sh(project.root, ['add', `${EXTENSION_DIR}/${name}.mjs`]);
  sh(project.root, ['commit', '-q', '-m', `add ${name}`]);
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
  // Node prints the VM Modules warning on stderr at the first dynamic import of a Jest run. It is
  // not kit output, so it is left out.
  const notWarning = (entry) => entry !== '' && !entry.startsWith('(node:') && !entry.startsWith('(Use `node');
  return {
    out: () => out.join('').split('\n').filter((entry) => entry !== ''),
    err: () => err.join('').split('\n').filter(notWarning)
  };
}

// A context like the one ad.mjs builds for `x`: the real AWS layer against the fake binary.
function makeCtx(project, { withSecret, describeStack, sleep } = {}) {
  const loaded = loadManifest({ projectRoot: project.root });
  expect(loaded.ok).toBe(true);
  const operation = findOperation('stage', 'x');
  const env = { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' };
  return {
    op: operation,
    stageName: 'test',
    projectRoot: project.root,
    manifest: loaded.manifest,
    gitEnv: env,
    naming: createNaming({
      table: TABLE,
      templates: TEMPLATES,
      names: loaded.manifest.names,
      endpoints: loaded.manifest.endpoints,
      ids: IDS,
      describeStack
    }),
    aws: createAws({ operation, profile: 'fake-test-profile', region: 'us-east-1', env, sleep: async () => {} }),
    withSecret,
    sleep: sleep ?? jest.fn(async () => {})
  };
}

// Commit one Extension with the given `ops` body and run `op` of it.
async function runCommitted(project, body, words = ['go'], ctxOptions = {}) {
  commitExtension(project, EXT, extensionText(body));
  const ctx = makeCtx(project, ctxOptions);
  const code = await runExtension(ctx, [EXT, ...words]);
  return { code, ctx };
}

const GO = '  go: { args: [], async run(ctx) { ctx.print("ran"); return 0; } }';

describe('names and files (Requirements 16.1 and 16.2)', () => {
  it('has the name patterns of the requirements and builds the path from a valid name only', () => {
    expect(EXTENSION_NAME_PATTERN.test('schema-drift')).toBe(true);
    expect(EXTENSION_NAME_PATTERN.test('a')).toBe(false);
    expect(EXTENSION_NAME_PATTERN.test('Schema')).toBe(false);
    expect(EXTENSION_OP_PATTERN.test('drill_shift')).toBe(true);
    expect(EXTENSION_OP_PATTERN.test('drill-shift')).toBe(false);
    expect(extensionPath('schema-drift')).toBe('.kiro/agent-deploy/ext/schema-drift.mjs');
    for (const bad of ['../x', 'a/b', 'UPPER', '', 'x'.repeat(32), 5, null]) {
      expect(() => extensionPath(bad)).toThrow(RangeError);
    }
  });

  it('refuses a name or operation that does not match its pattern with exit 2, before any git call', async () => {
    const project = makeExtProject();
    const output = capture();
    const ctx = makeCtx(project);
    for (const words of [['Bad_Name', 'go'], ['../escape', 'go'], [EXT, 'Bad-Op'], [EXT, 'x'], [EXT, '__proto__'], [undefined, undefined]]) {
      await expect(runExtension(ctx, words)).resolves.toBe(2);
    }
    expect(output.out()).toEqual(Array(6).fill('refused: extension or operation name is not valid'));
    expect(project.gitLog()).toEqual([]);
  });

  it('refuses an Extension that the Manifest does not list', async () => {
    const project = makeExtProject({ extensions: ['other-ext'] });
    commitExtension(project, EXT, extensionText(GO));
    const output = capture();
    await expect(runExtension(makeCtx(project), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} is not in the manifest`]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('stops when the file does not exist, is a link, or is larger than the limit', async () => {
    const project = makeExtProject();
    const output = capture();
    const ctx = makeCtx(project);
    await expect(runExtension(ctx, [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} not found`]);

    // A committed link to a file in the project: git tracks it, the kit does not load it.
    writeFileSync(join(project.root, 'real.mjs'), extensionText(GO));
    symlinkSync(join(project.root, 'real.mjs'), join(project.root, EXTENSION_DIR, `${EXT}.mjs`));
    sh(project.root, ['add', 'real.mjs', `${EXTENSION_DIR}/${EXT}.mjs`]);
    sh(project.root, ['commit', '-q', '-m', 'link']);
    await expect(runExtension(ctx, [EXT, 'go'])).resolves.toBe(1);
    expect(output.err().at(-1)).toBe(`STOP: extension ${EXT} is not a regular file`);

    const big = makeExtProject();
    commitExtension(big, EXT, `${extensionText(GO)}// ${'x'.repeat(MAX_EXTENSION_BYTES)}\n`);
    await expect(runExtension(makeCtx(big), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err().at(-1)).toBe(`STOP: extension ${EXT} is larger than ${MAX_EXTENSION_BYTES} bytes`);
    expect(globalThis[COUNTER]).toBeUndefined();
  });
});

describe('the three git checks (Requirement 16.3)', () => {
  const NOT_COMMITTED = `STOP: extension ${EXT} not committed`;

  it('refuses an untracked file', async () => {
    const project = makeExtProject();
    writeExtension(project, EXT, extensionText(GO));
    const output = capture();
    await expect(runExtension(makeCtx(project), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([NOT_COMMITTED]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('refuses a file that is staged but not committed', async () => {
    const project = makeExtProject();
    writeExtension(project, EXT, extensionText(GO));
    sh(project.root, ['add', `${EXTENSION_DIR}/${EXT}.mjs`]);
    const output = capture();
    await expect(runExtension(makeCtx(project), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([NOT_COMMITTED]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('refuses a committed file with an unstaged change', async () => {
    const project = makeExtProject();
    commitExtension(project, EXT, extensionText(GO));
    appendFileSync(join(project.root, EXTENSION_DIR, `${EXT}.mjs`), '// changed\n');
    const output = capture();
    await expect(runExtension(makeCtx(project), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([NOT_COMMITTED]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('refuses a committed file with a staged change, and one whose change was staged and then undone on disk', async () => {
    const project = makeExtProject();
    commitExtension(project, EXT, extensionText(GO));
    const original = extensionText(GO);
    appendFileSync(join(project.root, EXTENSION_DIR, `${EXT}.mjs`), '// changed\n');
    sh(project.root, ['add', `${EXTENSION_DIR}/${EXT}.mjs`]);
    const output = capture();
    const ctx = makeCtx(project);
    await expect(runExtension(ctx, [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([NOT_COMMITTED]);
    // The index holds the change and the file is back to the committed text: the staged check alone catches it.
    writeExtension(project, EXT, original);
    await expect(runExtension(ctx, [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([NOT_COMMITTED, NOT_COMMITTED]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('runs a committed, unchanged file, and never calls a git verb outside the read list', async () => {
    const project = makeExtProject();
    const output = capture();
    const { code } = await runCommitted(project, GO);
    expect(code).toBe(0);
    expect(output.out()).toEqual(['ran']);
    expect(globalThis[COUNTER]).toBe(1);
  });
});

describe('the static refusal list (Requirement 16.5)', () => {
  it('is the list of the requirement, in the order of the design', () => {
    expect(REFUSED_PATTERNS).toEqual([
      'node:child_process', 'child_process', 'node:fs', "'fs'", '"fs"', 'process.env', 'process.binding',
      '.env-', 'eval(', 'new Function', 'import(', 'require('
    ]);
  });

  it.each(REFUSED_PATTERNS.map((pattern) => [pattern]))('refuses an Extension whose text holds %s, and never loads it', async (pattern) => {
    const project = makeExtProject();
    commitExtension(project, EXT, `${extensionText(GO)}// ${pattern}\n`);
    const output = capture();
    await expect(runExtension(makeCtx(project), [EXT, 'go'])).resolves.toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} contains ${pattern}`]);
    expect(globalThis[COUNTER]).toBeUndefined();
  });

  it('names the first pattern of the list when the text holds several', () => {
    expect(findRefusedPattern('const a = require("x"); const b = process.env.X;')).toBe('process.env');
    expect(findRefusedPattern('import fs from "node:fs"')).toBe('node:fs');
    expect(findRefusedPattern('export const ops = {};')).toBeNull();
  });

  it('P: finds a pattern when the text holds one and none when it holds none (Requirement 16.5)', () => {
    // The alphabet has none of the characters a refused pattern needs, so a joined text holds none.
    const safe = fc.array(fc.constantFrom(...'abc XYZ019_=;{}\n'.split('')), { maxLength: 60 }).map((chars) => chars.join(''));
    fc.assert(fc.property(safe, safe, fc.constantFrom(...REFUSED_PATTERNS), (before, after, pattern) => {
      expect(findRefusedPattern(before + after)).toBeNull();
      const found = findRefusedPattern(`${before}${pattern}${after}`);
      expect(found).not.toBeNull();
      expect(`${before}${pattern}${after}`).toContain(found);
    }), fcOptions());
  });
});

describe('loading and arguments (Requirement 16.2, Section 3 types)', () => {
  it('stops on a module that does not load, naming the class and not the message', async () => {
    const project = makeExtProject();
    const output = capture();
    const { code } = await runCommitted(project, '  go: {');
    expect(code).toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} failed to load (SyntaxError)`]);
  });

  it('stops when the operation or `ops` is missing, or an operation is not valid', async () => {
    const project = makeExtProject();
    const output = capture();
    await expect(runCommitted(project, GO, ['missing_op'])).resolves.toMatchObject({ code: 1 });
    expect(output.err()).toEqual([`STOP: extension ${EXT} has no operation missing_op`]);

    const other = makeExtProject({ extensions: ['no-ops'] });
    commitExtension(other, 'no-ops', 'export const value = 1;\n');
    await expect(runExtension(makeCtx(other), ['no-ops', 'go'])).resolves.toBe(1);
    expect(output.err().at(-1)).toBe('STOP: extension no-ops has no operation go');

    for (const [body, text] of [
      ['  go: { args: [] }', 'must have a run function'],
      ['  go: { args: "x", run() {} }', 'must declare at most 8 args as a list'],
      ['  go: { args: ["nonsense"], run() {} }', 'declares an unknown argument type'],
      ['  go: { args: ["toString"], run() {} }', 'declares an unknown argument type'],
      [`  go: { args: ${JSON.stringify(Array(9).fill('sha'))}, run() {} }`, 'must declare at most 8 args as a list']
    ]) {
      // A new project each time, so a loaded module is never reused.
      const fresh = makeExtProject();
      commitExtension(fresh, EXT, extensionText(body));
      await expect(runExtension(makeCtx(fresh), [EXT, 'go'])).resolves.toBe(1);
      expect(output.err().at(-1)).toBe(`STOP: extension ${EXT} operation go ${text}`);
    }
  });

  it('validates the words after the operation against the declared types and counts positions from `x`', async () => {
    const project = makeExtProject();
    const output = capture();
    const body = '  show: { args: ["deploymentId", "polls"], async run(ctx, args) { ctx.print(JSON.stringify(args)); return 0; } }';
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project);
    await expect(runExtension(ctx, [EXT, 'show', 'd-ABCDEFGHI', '3'])).resolves.toBe(0);
    expect(output.out()).toEqual(['["d-ABCDEFGHI",3]']);

    const cases = [
      [['bad value;', '3'], 'refused: argument 3: deploymentId'],
      [['d-ABCDEFGHI', '16'], 'refused: argument 4: polls'],
      [['d-ABCDEFGHI'], 'refused: argument 4: missing'],
      [['d-ABCDEFGHI', '3', 'extra'], 'refused: argument 5: unexpected'],
      [[], 'refused: argument 3: missing']
    ];
    for (const [words, text] of cases) {
      await expect(runExtension(ctx, [EXT, 'show', ...words])).resolves.toBe(2);
      expect(output.out().at(-1)).toBe(text);
    }
    // The refused words never print, and the operation ran once.
    expect(output.out()).toHaveLength(1 + cases.length);
    expect(output.out().join('\n')).not.toContain('bad value');
  });

  it('validates a Manifest-keyed type against the Manifest', async () => {
    const project = makeExtProject();
    const output = capture();
    const body = '  send: { args: ["requestId"], async run(ctx, [id]) { ctx.print(id); return 0; } }';
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project);
    await expect(runExtension(ctx, [EXT, 'send', 'discover'])).resolves.toBe(0);
    await expect(runExtension(ctx, [EXT, 'send', 'other'])).resolves.toBe(2);
    expect(output.out()).toEqual(['discover', 'refused: argument 3: requestId']);
  });

  it('maps the return value: 0 and undefined pass, 1 passes, anything else is exit 3', async () => {
    const project = makeExtProject();
    const output = capture();
    const body = [
      '  zero: { args: [], async run() { return 0; } }',
      '  one: { args: [], async run() { return 1; } }',
      '  none: { args: [], async run() {} }',
      '  two: { args: [], async run() { return 2; } }',
      '  text: { args: [], async run() { return "0"; } }'
    ].join(',\n');
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project);
    const codes = [];
    for (const op of ['zero', 'one', 'none', 'two', 'text']) {
      codes.push(await runExtension(ctx, [EXT, op]));
    }
    expect(codes).toEqual([0, 1, 0, 3, 3]);
    expect(output.err()).toEqual([
      `STOP: extension ${EXT} two returned a value other than 0 or 1`,
      `STOP: extension ${EXT} text returned a value other than 0 or 1`
    ]);
  });
});

describe('ctx is limited to the allowlist (Requirement 16.4)', () => {
  it('holds exactly the nine functions, frozen, and nothing of the kit', async () => {
    const project = makeExtProject();
    const output = capture();
    const body = [
      '  shape: { args: [], async run(ctx) {',
      '    ctx.print(JSON.stringify(Object.keys(ctx).sort()));',
      '    ctx.print(JSON.stringify(Object.keys(ctx.state).sort()));',
      '    ctx.print(String(Object.isFrozen(ctx)) + String(Object.isFrozen(ctx.state)));',
      '    return 0;',
      '  } }'
    ].join('\n');
    const { code } = await runCommitted(project, body, ['shape']);
    expect(code).toBe(0);
    expect(output.out()).toEqual([
      '["aws","lookup","name","print","request","sleep","state","withSecret"]',
      '["get","set"]',
      'truetrue'
    ]);
    const direct = createExtensionContext(makeCtx(project));
    expect(Object.keys(direct)).not.toEqual(expect.arrayContaining(['manifest', 'stage', 'projectRoot', 'naming']));
  });

  it('ctx.aws allows read verbs and sts get-caller-identity, and refuses ssm, kms, iam, secretsmanager, other sts calls, and write verbs', async () => {
    const project = makeExtProject();
    for (const name of ['sts.get-caller-identity', 'ec2.describe-instances', 's3api.list-objects-v2', 'dynamodb.batch-get-item', 'logs.filter-log-events']) {
      project.writeFixture(`${name}.json`, '[]');
    }
    const allowed = [
      ['sts', 'get-caller-identity'], ['ec2', 'describe-instances'], ['s3api', 'list-objects-v2'],
      ['dynamodb', 'batch-get-item'], ['logs', 'filter-log-events']
    ];
    const denied = [
      ['ssm', 'get-parameter'], ['ssm', 'describe-parameters'], ['ssm', 'get-parameters-by-path'],
      ['kms', 'list-keys'], ['kms', 'describe-key'], ['kms', 'decrypt'],
      ['iam', 'get-role'], ['iam', 'list-roles'], ['iam', 'simulate-principal-policy'],
      ['secretsmanager', 'get-secret-value'], ['secretsmanager', 'list-secrets'], ['secretsmanager', 'describe-secret'],
      ['sts', 'assume-role'], ['sts', 'get-session-token'], ['sts', 'get-access-key-info'],
      ['ec2', 'terminate-instances'], ['s3api', 'put-object'], ['lambda', 'invoke'], ['dynamodb', 'delete-item'],
      ['cloudformation', 'update-stack'], ['codepipeline', 'start-pipeline-execution'], ['ec2', 'describe-'],
      ['ec2', 'undescribe-instances'], ['ec2', 'Describe-Instances']
    ];
    const body = [
      '  try_all: { args: [], async run(ctx) {',
      `    const allowed = ${JSON.stringify(allowed)};`,
      `    const denied = ${JSON.stringify(denied)};`,
      '    for (const [service, operation] of [...allowed, ...denied]) {',
      '      try {',
      '        await ctx.aws(service, operation, [], "x");',
      '        ctx.print("allowed " + service + " " + operation);',
      '      } catch (error) {',
      '        ctx.print("refused " + service + " " + operation + " " + error.name);',
      '      }',
      '    }',
      '    return 0;',
      '  } }'
    ].join('\n');
    const output = capture();
    const { code } = await runCommitted(project, body, ['try_all']);
    expect(code).toBe(0);
    expect(output.out()).toEqual([
      ...allowed.map(([service, operation]) => `allowed ${service} ${operation}`),
      ...denied.map(([service, operation]) => `refused ${service} ${operation} AwsRefusedError`)
    ]);
    // Only the allowed calls reached the fake `aws`.
    expect(project.awsLog().map((call) => `${call.argv[0]} ${call.argv[1]}`)).toEqual(allowed.map(([service, operation]) => `${service} ${operation}`));
  });

  it('ctx.aws refuses a global option in the parameters and a missing query, and passes the answer back', async () => {
    const project = makeExtProject();
    project.writeFixture('cloudformation.describe-stacks.json', JSON.stringify('UPDATE_COMPLETE'));
    const output = capture();
    const body = [
      '  reads: { args: [], async run(ctx) {',
      '    const status = await ctx.aws("cloudformation", "describe-stacks", ["--stack-name", "x"], "Stacks[0].StackStatus");',
      '    ctx.print("status=" + status);',
      '    for (const params of [["--profile", "other"], ["--region=eu-west-1"], ["--endpoint-url", "x"], "text", null]) {',
      '      try { await ctx.aws("cloudformation", "describe-stacks", params, "x"); } catch (error) { ctx.print("refused " + error.name); }',
      '    }',
      '    try { await ctx.aws("cloudformation", "describe-stacks", []); } catch (error) { ctx.print("refused " + error.name); }',
      '    return 0;',
      '  } }'
    ].join('\n');
    const { code } = await runCommitted(project, body, ['reads']);
    expect(code).toBe(0);
    expect(output.out()).toEqual(['status=UPDATE_COMPLETE', ...Array(6).fill('refused AwsRefusedError')]);
    expect(project.awsLog()).toHaveLength(1);
  });

  it('an AWS refusal that the Extension does not catch ends the operation with the AWS layer\'s error', async () => {
    const project = makeExtProject();
    capture();
    const body = '  bad: { args: [], async run(ctx) { await ctx.aws("ssm", "get-parameter", ["--name", "/x"], "Parameter.Value"); return 0; } }';
    commitExtension(project, EXT, extensionText(body));
    await expect(runExtension(makeCtx(project), [EXT, 'bad'])).rejects.toMatchObject({
      constructor: AwsRefusedError, stopText: 'aws ssm get-parameter is not allowed', exitCode: 3
    });
    expect(project.awsLog()).toEqual([]);
  });

  it('ctx.print masks: a Derived name, a Stage value, and a held Secret print as Expressions', async () => {
    const project = makeExtProject();
    const output = capture();
    const ctx = makeCtx(project, {
      // The stand-in registers the value while `fn` runs, as secrets.mjs does.
      withSecret: async (name, fn) => {
        mask.addValue(name, KEY_VALUE);
        try {
          return await fn(KEY_VALUE);
        } finally {
          mask.removeValue(name);
        }
      }
    });
    const mask = installMask({ derived: ctx.naming.entries });
    mask.addValue('ACCOUNT_ID', '111111111111');
    const body = [
      '  say: { args: [], async run(ctx) {',
      '    ctx.print("pipeline " + ctx.name("pipeline"));',
      '    ctx.print("read " + ctx.name("readFunction"));',
      '    ctx.print("account 111111111111");',
      '    await ctx.withSecret("MCP_API_KEY", (value) => { ctx.print("key " + value); });',
      '    return 0;',
      '  } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    await expect(runExtension(ctx, [EXT, 'say'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'pipeline ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline',
      'read ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction',
      'account ${ACCOUNT_ID}',
      'key ${MCP_API_KEY}'
    ]);
    expect(output.out().join('\n')).not.toContain(KEY_VALUE);
  });

  it('ctx.name and ctx.lookup refuse an unknown id with a STOP that holds no value', async () => {
    const project = makeExtProject();
    const output = capture();
    const describeStack = jest.fn(async () => ({ Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd111.cloudfront.example.net' }] }));
    const body = [
      '  names: { args: [], async run(ctx) {',
      '    ctx.print("read " + ctx.name("readFunction"));',
      '    const found = await ctx.lookup("cloudfrontDomain");',
      '    ctx.print("lookup " + found.found);',
      '    const missing = await ctx.lookup("customApiUrl");',
      '    ctx.print("lookup " + missing.found);',
      '    return 0;',
      '  } },',
      '  unknown_name: { args: [], async run(ctx) { ctx.name("nope"); } },',
      '  unknown_lookup: { args: [], async run(ctx) { await ctx.lookup("nope"); } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project, { describeStack });
    await expect(runExtension(ctx, [EXT, 'names'])).resolves.toBe(0);
    expect(output.out()).toEqual(['read acme-demoapp-test-ReadFunction', 'lookup true', 'lookup false']);
    expect(describeStack).toHaveBeenCalledTimes(1);
    await expect(runExtension(ctx, [EXT, 'unknown_name'])).resolves.toBe(1);
    await expect(runExtension(ctx, [EXT, 'unknown_lookup'])).resolves.toBe(1);
    expect(output.err()).toEqual([
      `STOP: extension ${EXT} unknown_name: unknown name`,
      `STOP: extension ${EXT} unknown_lookup: unknown lookup`
    ]);
  });

  it('ctx.withSecret passes through to the Stage withSecret and needs a function', async () => {
    const project = makeExtProject();
    const output = capture();
    const withSecret = jest.fn(async (name, fn) => fn('fake-value'));
    const body = [
      '  secret: { args: [], async run(ctx) {',
      '    const length = await ctx.withSecret("MCP_API_KEY", (value) => value.length);',
      '    ctx.print("length " + length);',
      '    return 0;',
      '  } },',
      '  no_function: { args: [], async run(ctx) { await ctx.withSecret("MCP_API_KEY", "text"); } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project, { withSecret });
    await expect(runExtension(ctx, [EXT, 'secret'])).resolves.toBe(0);
    expect(output.out()).toEqual(['length 10']);
    expect(withSecret.mock.calls.map(([name]) => name)).toEqual(['MCP_API_KEY']);
    await expect(runExtension(ctx, [EXT, 'no_function'])).resolves.toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} no_function: withSecret needs a function`]);
    expect(withSecret).toHaveBeenCalledTimes(1);
  });

  it('ctx.request refuses an id the Manifest does not list, before any request or lock', async () => {
    const project = makeExtProject();
    const output = capture();
    const body = '  send: { args: [], async run(ctx) { await ctx.request("other"); } }';
    commitExtension(project, EXT, extensionText(body));
    await expect(runExtension(makeCtx(project), [EXT, 'send'])).resolves.toBe(1);
    expect(output.err()).toEqual([`STOP: extension ${EXT} send: unknown request id`]);
    expect(project.curlLog()).toEqual([]);
  });
});

describe('ctx.sleep is capped (design.md Section 18)', () => {
  it('waits for a whole number of milliseconds from 0 to 60 000, and refuses anything else', async () => {
    const project = makeExtProject();
    const output = capture();
    const sleep = jest.fn(async () => {});
    const body = [
      '  ok: { args: [], async run(ctx) { await ctx.sleep(0); await ctx.sleep(1500); await ctx.sleep(60000); return 0; } },',
      '  over: { args: [], async run(ctx) { await ctx.sleep(60001); } },',
      '  negative: { args: [], async run(ctx) { await ctx.sleep(-1); } },',
      '  fraction: { args: [], async run(ctx) { await ctx.sleep(0.5); } },',
      '  text: { args: [], async run(ctx) { await ctx.sleep("5"); } },',
      '  missing: { args: [], async run(ctx) { await ctx.sleep(); } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    const ctx = makeCtx(project, { sleep });
    await expect(runExtension(ctx, [EXT, 'ok'])).resolves.toBe(0);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([0, 1500, 60000]);
    for (const op of ['over', 'negative', 'fraction', 'text', 'missing']) {
      await expect(runExtension(ctx, [EXT, op])).resolves.toBe(1);
    }
    expect(output.err()).toEqual(['over', 'negative', 'fraction', 'text', 'missing'].map(
      (op) => `STOP: extension ${EXT} ${op}: sleep takes whole milliseconds from 0 to ${MAX_SLEEP_MS}`
    ));
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it('P: ctx.sleep accepts a value if and only if it is an integer from 0 to 60 000 (Requirement 16.4)', async () => {
    const sleep = jest.fn(async () => {});
    const stub = {
      manifest: { stageNames: () => ['test'], view: () => ({ requestId: [] }) },
      sleep
    };
    const ctx = createExtensionContext(stub);
    await fc.assert(fc.asyncProperty(
      fc.oneof(fc.integer({ min: -100000, max: 200000 }), fc.double({ noNaN: false }), fc.string({ maxLength: 6 })),
      async (ms) => {
        sleep.mockClear();
        const valid = Number.isInteger(ms) && ms >= 0 && ms <= MAX_SLEEP_MS;
        if (valid) {
          await ctx.sleep(ms);
          expect(sleep).toHaveBeenCalledWith(ms);
        } else {
          await expect(ctx.sleep(ms)).rejects.toThrow(`sleep takes whole milliseconds from 0 to ${MAX_SLEEP_MS}`);
          expect(sleep).not.toHaveBeenCalled();
        }
      }
    ), fcOptions());
  });
});

describe('ctx.state is limited to the Run state keys (Requirement 16.4)', () => {
  it('reads and writes the keys of Section 10 and refuses every other key', async () => {
    const project = makeExtProject();
    startRun(project.root, '.kiro/specs/0-0-8-example', { kitVersion: '1.0.0' });
    const output = capture();
    const body = [
      '  keep: { args: [], async run(ctx) {',
      '    ctx.print("before " + ctx.state.get("execId:test"));',
      `    ctx.state.set("execId:test", ${JSON.stringify(EXEC_ID)});`,
      '    ctx.print("after " + ctx.state.get("execId:test"));',
      '    ctx.state.set("first5xx:test", "2026-12-16T10:15:00Z");',
      '    for (const key of ["token", "execId:nostage", "execId", "__proto__", "state.json", "../x"]) {',
      '      try { ctx.state.set(key, "x"); ctx.print("set " + key); } catch (error) { ctx.print("refused " + error.name + " " + error.message); }',
      '    }',
      '    try { ctx.state.set("execId:test", "not-an-id"); } catch (error) { ctx.print("refused " + error.message); }',
      '    return 0;',
      '  } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    await expect(runExtension(makeCtx(project), [EXT, 'keep'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'before null',
      `after ${EXEC_ID}`,
      ...Array(6).fill('refused StateError state key not allowed'),
      'refused state value for execId:test is not valid'
    ]);
    expect(getStateValue(project.root, 'execId:test')).toBe(EXEC_ID);
    expect(getStateValue(project.root, 'first5xx:test')).toBe('2026-12-16T10:15:00Z');
  });

  it('ends with the state error when there is no current Run', async () => {
    const project = makeExtProject();
    capture();
    const body = '  keep: { args: [], async run(ctx) { ctx.state.get("execId:test"); } }';
    commitExtension(project, EXT, extensionText(body));
    await expect(runExtension(makeCtx(project), [EXT, 'keep'])).rejects.toBeInstanceOf(StateError);
  });
});

describe('P: a name or operation outside its pattern is always refused (Requirements 16.1, 16.2)', () => {
  it('refuses with exit 2, prints the same fixed line, and calls neither git nor AWS', async () => {
    const project = makeExtProject();
    const output = capture();
    const ctx = makeCtx(project);
    const outside = fc.string({ maxLength: 40 }).filter((text) => !EXTENSION_NAME_PATTERN.test(text));
    await fc.assert(fc.asyncProperty(outside, async (name) => {
      await expect(runExtension(ctx, [name, 'go'])).resolves.toBe(2);
    }), fcOptions());
    const badOps = fc.string({ maxLength: 40 }).filter((text) => !EXTENSION_OP_PATTERN.test(text));
    await fc.assert(fc.asyncProperty(badOps, async (op) => {
      await expect(runExtension(ctx, [EXT, op])).resolves.toBe(2);
    }), fcOptions());
    expect(new Set(output.out())).toEqual(new Set(['refused: extension or operation name is not valid']));
    expect(project.gitLog()).toEqual([]);
    expect(project.awsLog()).toEqual([]);
  });
});

// ---- Through the Shim ----

function writeBody(project) {
  mkdirSync(join(project.root, '.kiro', 'agent-deploy', 'requests'), { recursive: true });
  writeFileSync(join(project.root, BODY_PATH), '{"jsonrpc":"2.0","id":1,"method":"server/discover"}');
}

function prepareShim(project) {
  writeChecksums(project.kitDir);
  project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
}

describe('the x operation through the Shim (Requirements 16.2 to 16.5)', () => {
  it('runs a committed Extension: aws, name, request under the Stage lock, and masked output', async () => {
    const project = makeExtProject();
    writeBody(project);
    prepareShim(project);
    // The Extension's own describe-stacks is call 1; the network stack read of `request` is call 2.
    project.writeFixture('cloudformation.describe-stacks.1.json', JSON.stringify('UPDATE_COMPLETE'));
    project.writeFixture('cloudformation.describe-stacks.2.json', JSON.stringify({
      Outputs: [{ OutputKey: 'CustomURLForApi', OutputValue: 'https://api.example.com/' }],
      Parameters: [{ ParameterKey: 'ApiOriginProtection', ParameterValue: 'false' }]
    }));
    const body = [
      '  report: { args: ["requestId"], async run(ctx, [requestId]) {',
      '    const status = await ctx.aws("cloudformation", "describe-stacks", ["--stack-name", ctx.name("applicationStack")], "Stacks[0].StackStatus");',
      '    ctx.print("stack status=" + status);',
      '    ctx.print("read function=" + ctx.name("readFunction"));',
      '    const code = await ctx.request(requestId);',
      '    ctx.print("request exit=" + code);',
      '    return 0;',
      '  } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    const result = await project.run(['test', 'x', EXT, 'report', 'discover']);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(lines[0]).toBe('stack status=UPDATE_COMPLETE');
    expect(lines[1]).toBe('read function=${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction');
    expect(lines[2]).toMatch(/ \$\{STAGE_ID\} discover http=200 curl_exit=0$/);
    expect(lines[3]).toBe('request exit=0');
    expect(project.curlLog()).toEqual(['header-count=0']);
    const services = project.awsLog().map((call) => `${call.argv[0]} ${call.argv[1]}`);
    expect(services).toEqual(['sts get-caller-identity', 'cloudformation describe-stacks', 'cloudformation describe-stacks']);
  }, 60000);

  it('reads a Secret through ctx.withSecret and prints it masked', async () => {
    // A path with a `test` segment is refused (Requirement 4.6), so the key lives outside it.
    const project = makeExtProject({ stageValues: { test: { MCP_API_KEY: 'ssm:/DEV/demoapp/mcp-api-key' } } });
    prepareShim(project);
    project.writeFixture('ssm.get-parameter.json', JSON.stringify(['SecureString', KEY_VALUE]));
    const body = [
      '  secret: { args: [], async run(ctx) {',
      '    await ctx.withSecret("MCP_API_KEY", (value) => { ctx.print("key=" + value); });',
      '    return 0;',
      '  } }'
    ].join('\n');
    commitExtension(project, EXT, extensionText(body));
    const result = await project.run(['test', 'x', EXT, 'secret']);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    expect(result.stdout.trim()).toBe('key=${MCP_API_KEY}');
    expect(result.stdout + result.stderr).not.toContain(KEY_VALUE);
  }, 60000);

  it('refuses an untracked Extension with exit 1 and makes no AWS call beyond the identity check', async () => {
    const project = makeExtProject();
    prepareShim(project);
    writeExtension(project, EXT, extensionText(GO));
    const result = await project.run(['test', 'x', EXT, 'go']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`STOP: extension ${EXT} not committed`);
    expect(result.stdout).toBe('');
    expect(project.awsLog().map((call) => `${call.argv[0]} ${call.argv[1]}`)).toEqual(['sts get-caller-identity']);
  }, 60000);

  it('ends with exit 3 and the AWS layer\'s text when an Extension calls ssm', async () => {
    const project = makeExtProject();
    prepareShim(project);
    const body = '  bad: { args: [], async run(ctx) { await ctx.aws("ssm", "get-parameter", ["--name", "/DEV/x", "--with-decryption"], "Parameter.Value"); } }';
    commitExtension(project, EXT, extensionText(body));
    const result = await project.run(['test', 'x', EXT, 'bad']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: aws ssm get-parameter is not allowed');
    expect(project.awsLog().map((call) => `${call.argv[0]} ${call.argv[1]}`)).toEqual(['sts get-caller-identity']);
  }, 60000);

  it('refuses an Extension argument of the wrong form with exit 2, naming position and type only', async () => {
    const project = makeExtProject();
    prepareShim(project);
    const body = '  show: { args: ["deploymentId"], async run(ctx, [id]) { ctx.print(id); return 0; } }';
    commitExtension(project, EXT, extensionText(body));
    const bad = await project.run(['test', 'x', EXT, 'show', 'bad value;']);
    expect(bad.code).toBe(2);
    expect(bad.stdout.trim()).toBe('refused: argument 3: deploymentId');
    const good = await project.run(['test', 'x', EXT, 'show', 'd-ABCDEFGHI']);
    expect({ code: good.code, stdout: good.stdout.trim() }).toEqual({ code: 0, stdout: 'd-ABCDEFGHI' });
  }, 60000);
});
