// Tests for the registry (lib/ops.mjs), the bootstrap (ad.mjs), the Shim, and the checksum helper
// (tasks.md task 1.8; Requirements 1.4, 5.1, 5.2, 5.4, 5.5, 5.8, 21.3, 21.4, 21.6).
//
// Every spawning test runs the Shim in a temporary project with the fakes first on PATH. The
// operations of the modules are still stubs (tasks 2 and 3 fill them), so tests that need a module
// to return a chosen exit code, call `aws`, or print the environment copy the kit into the
// project and replace the `core` and `local` modules with small test modules. The copy gets its
// own CHECKSUMS from the same helper the kit uses.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFile } from 'node:child_process';
import {
  accessSync, appendFileSync, chmodSync, constants, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync,
  writeFileSync
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ARG_TYPES } from '../scripts/lib/args.mjs';
import { acquireLock } from '../scripts/lib/lock.mjs';
import {
  OPERATIONS, TIMEOUT_DEFAULT_MS, TIMEOUT_EXEC_FOR_SHA_MS, TIMEOUT_GATE_MS, TIMEOUT_LONG_MS,
  argumentLists, chooseArgumentList, findOperation, publicOperations
} from '../scripts/lib/ops.mjs';
import { runSelftest } from '../scripts/lib/selftest.mjs';
import { stateKeyType } from '../scripts/lib/state.mjs';
import { verifyChecksums } from '../scripts/ad.mjs';
import { FAKES_DIR, KIT_DIR, makeProject } from './helpers/project.mjs';
import { buildChecksums, writeChecksums } from './tools/write-checksums.mjs';

const EXEC_ID = '0123abcd-4567-89ab-cdef-0123456789ab';
const RUN_ID = '20261216t101500z';
const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();

const projects = [];
afterEach(() => {
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function track(project) {
  projects.push(project);
  return project;
}

// A Manifest that gives every Manifest-keyed argument type one key.
const FULL_MANIFEST = {
  gate: { environments: ['TEST', 'PROD'], packages: [{ kind: 'npm', path: 'pkg' }] },
  extensions: ['schema-drift'],
  namespaces: { app: 'AWS/Lambda' },
  dimensionSets: { fn: [{ name: 'FunctionName', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction' }] },
  keySets: { readEnv: ['LOG_LEVEL'] },
  logPatterns: { build: ['Tests:'] }
};

// The modules a test kit uses in place of the stubs. `poll <exec-id> <n>` picks the behavior by `n`.
const TEST_CORE_MODULE = `
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { line } from '../lib/output.mjs';
import { StateError } from '../lib/state.mjs';

const execFileAsync = promisify(execFile);

export async function run(ctx, args) {
  if (ctx.op.name !== 'poll') {
    return 0;
  }
  switch (args[1]) {
    case 1: return 0;
    case 2: return 1;
    case 3: return 2;
    case 4: return 3;
    case 5: throw new TypeError('leaky-secret-value-0001');
    case 6: throw new StateError('state refused', 2);
    case 7:
      await execFileAsync('aws', ['sts', 'get-caller-identity'], { env: process.env, timeout: 30000 });
      return 0;
    case 8: return 9;
    case 9: return undefined;
    case 10: line(JSON.stringify(process.env)); return 0;
    case 11:
      line('prefix=' + ctx.stage.identifiers.get('PREFIX') + ' stage=' + ctx.stage.name);
      return 0;
    case 12:
      line('pipeline=' + ctx.naming.value('pipeline'));
      line('read=' + ctx.naming.value('readFunction'));
      return 0;
    default: return 3;
  }
}
`;

const TEST_LOCAL_MODULE = `
import { line } from '../lib/output.mjs';

export async function run(ctx) {
  line('parent=' + JSON.stringify(ctx.parentEnvNames));
  line('manifest=' + (ctx.manifest === null ? 'none' : 'loaded'));
  line('errors=' + ctx.bootstrap.manifestErrors.length);
  line('environment=' + JSON.stringify(process.env));
  return 0;
}
`;

// The stub every core operation had before tasks 2.4 to 2.6, and `request` (module `traffic`) had
// before task 2.7, and every `aws-read-extra` operation had before task 2.8. Tests that check the dispatcher and the Stage pre-checks (not an operation) use
// it, so they do not change when an operation is built.
const STUB_CORE_MODULE = `
import { EXIT_SETUP, stop } from '../lib/output.mjs';
export async function run(ctx) {
  stop(ctx.op.name + ' is not implemented yet');
  return EXIT_SETUP;
}
`;
// Replace the project's symlink to the kit with a copy whose `core` module is the stub. Returns
// the copy's directory.
function useStubCore(project) {
  const kit = join(project.root, '.kiro', 'skills', 'agent-deploy');
  unlinkSync(kit);
  mkdirSync(kit);
  cpSync(join(KIT_DIR, 'scripts'), join(kit, 'scripts'), { recursive: true });
  cpSync(join(KIT_DIR, 'references'), join(kit, 'references'), { recursive: true });
  writeFileSync(join(kit, 'scripts', 'modules', 'core.mjs'), STUB_CORE_MODULE);
  writeFileSync(join(kit, 'scripts', 'modules', 'traffic.mjs'), STUB_CORE_MODULE);
  writeFileSync(join(kit, 'scripts', 'modules', 'aws-read-extra.mjs'), STUB_CORE_MODULE);
  // `local refs` and `local ride-along` are built (task 3.1); the arity test checks the dispatcher
  // for every entry, so the `local` module is the stub too.
  writeFileSync(join(kit, 'scripts', 'modules', 'local.mjs'), STUB_CORE_MODULE);
  writeChecksums(kit);
  return kit;
}
function makeKitProject(overrides) {
  const project = track(makeProject(overrides));
  const kit = join(project.root, '.kiro', 'skills', 'agent-deploy');
  unlinkSync(kit); // the symlink to the real kit
  mkdirSync(kit);
  cpSync(join(KIT_DIR, 'scripts'), join(kit, 'scripts'), { recursive: true });
  cpSync(join(KIT_DIR, 'references'), join(kit, 'references'), { recursive: true });
  writeFileSync(join(kit, 'scripts', 'modules', 'core.mjs'), TEST_CORE_MODULE);
  writeFileSync(join(kit, 'scripts', 'modules', 'local.mjs'), TEST_LOCAL_MODULE);
  writeChecksums(kit);
  allowIdentity(project);
  return { project, kit };
}

// The identity pre-check (Requirement 5.3) asks the fake `aws` for the caller's account. The
// default Stage file of `test` holds ACCOUNT_ID 111111111111, and `beta` holds 222222222222.
function allowIdentity(project, account = '111111111111') {
  project.writeFixture('sts.get-caller-identity.json', JSON.stringify(account));
}

function identityCalls(project) {
  return project.awsLog().filter((call) => call.argv[0] === 'sts' && call.argv[1] === 'get-caller-identity');
}

function runNode(args, env) {
  return new Promise((resolvePromise) => {
    const child = execFile('node', args, { env, timeout: 30000 }, (error, stdout, stderr) => {
      resolvePromise({ code: error ? error.code : 0, stdout, stderr });
    });
    // An empty stdin: a child that reads its payload from stdin (`__scan`) must see the end of input.
    child.stdin.on('error', () => {});
    child.stdin.end();
  });
}

describe('registry', () => {
  const byName = (scope) => OPERATIONS.filter((operation) => operation.scope === scope).map((operation) => operation.name);

  it('holds every operation of design.md Sections 11 to 18 and the hidden __scan and __preflight', () => {
    expect(byName('stage').sort()).toEqual([
      'actions', 'alarm-check', 'alarm-history', 'alarms', 'build-failure', 'build-lines', 'deployments-since',
      'dg-check', 'exec-for-sha', 'exec-start', 'function-config', 'idle', 'log-scan', 'metric-points', 'names',
      'poll', 'prepush', 'probe', 'request', 'stack-status', 'x'
    ]);
    expect(byName('local').sort()).toEqual([
      'commit', 'gate', 'hook', 'preflight', 'refs', 'ride-along', 'rules', 'run-start', 'selftest', 'state'
    ]);
    expect(byName('internal')).toEqual(['__scan', '__preflight']);
    expect(publicOperations().map((operation) => operation.name)).not.toContain('__scan');
    expect(publicOperations().map((operation) => operation.name)).not.toContain('__preflight');
  });

  it('gives every entry the shape of Section 2, with known argument types and module files', () => {
    const modules = new Set(['core', 'local', 'traffic', 'aws-read-extra']);
    const seen = new Set();
    for (const operation of OPERATIONS) {
      expect(Object.keys(operation).sort()).toEqual(
        ['argVariants', 'args', 'aws', 'lock', 'module', 'name', 'scope', 'timeoutMs', 'variadic', 'writes']
      );
      expect(seen.has(`${operation.scope}:${operation.name}`)).toBe(false);
      seen.add(`${operation.scope}:${operation.name}`);
      expect(modules.has(operation.module)).toBe(true);
      expect(existsSync(join(KIT_DIR, 'scripts', 'modules', `${operation.module}.mjs`))).toBe(true);
      for (const list of argumentLists(operation)) {
        list.forEach((type) => expect(ARG_TYPES).toContain(type));
      }
      expect([null, 'local', 'stage']).toContain(operation.lock);
      operation.aws.forEach((action) => expect(action).toMatch(/^[a-z]+:[A-Z][A-Za-z]+$/));
      expect(Object.isFrozen(operation)).toBe(true);
    }
  });

  it('uses the timeouts of Requirement 19.3', () => {
    const expected = (operation) => {
      if (operation.scope === 'stage' && ['idle', 'poll'].includes(operation.name)) {
        return TIMEOUT_LONG_MS;
      }
      if (operation.scope === 'stage' && operation.name === 'exec-for-sha') {
        return TIMEOUT_EXEC_FOR_SHA_MS;
      }
      if (operation.scope === 'local' && ['gate', 'preflight'].includes(operation.name)) {
        return TIMEOUT_GATE_MS;
      }
      return TIMEOUT_DEFAULT_MS;
    };
    for (const operation of OPERATIONS) {
      expect(operation.timeoutMs).toBe(expected(operation));
    }
    expect([TIMEOUT_LONG_MS, TIMEOUT_EXEC_FOR_SHA_MS, TIMEOUT_GATE_MS, TIMEOUT_DEFAULT_MS]).toEqual([960000, 360000, 600000, 120000]);
  });

  it('declares only state keys that state.mjs allows', () => {
    for (const operation of OPERATIONS) {
      for (const key of operation.writes) {
        expect(() => stateKeyType(key.replace('<stage>', 'test'), { stages: ['test', 'beta'] })).not.toThrow();
      }
    }
  });

  it('finds an operation by scope and name, and chooses the argument list by count', () => {
    expect(findOperation('stage', 'poll').name).toBe('poll');
    expect(findOperation('local', 'poll')).toBeNull();
    expect(findOperation('stage', 'nope')).toBeNull();
    expect(findOperation('stage', '__proto__')).toBeNull();
    const logScan = findOperation('stage', 'log-scan');
    expect(chooseArgumentList(logScan, 3)).toEqual(['logicalId', 'time', 'patternSet']);
    expect(chooseArgumentList(logScan, 4)).toEqual(['logicalId', 'time', 'time', 'patternSet']);
    expect(chooseArgumentList(logScan, 2)).toEqual(logScan.args);
  });
});

describe('checksum helper and CHECKSUMS', () => {
  it('writes sorted `sha256  path` lines for every file under scripts/ except CHECKSUMS', () => {
    const text = buildChecksums(KIT_DIR);
    const lines = text.split('\n').filter((line) => line !== '');
    const paths = lines.map((line) => line.slice(66));
    expect(lines.every((line) => /^[0-9a-f]{64} {2}\S/.test(line))).toBe(true);
    expect(paths).toEqual([...paths].sort());
    expect(paths).not.toContain('CHECKSUMS');
    expect(paths).toContain('ad.mjs');
    expect(paths).toContain('shim/ad');
    expect(paths).toContain('lib/ops.mjs');
  });

  it('keeps the committed CHECKSUMS current (run tests/tools/write-checksums.mjs after editing scripts/)', () => {
    expect(readFileSync(join(KIT_DIR, 'scripts', 'CHECKSUMS'), 'utf8')).toBe(buildChecksums(KIT_DIR));
    expect(verifyChecksums()).toBeNull();
  });
});

describe('the Shim', () => {
  it('is mode 0755, passes bash -n, and keeps the env -i, parent-names, and extra-array lines', async () => {
    const path = join(KIT_DIR, 'scripts', 'shim', 'ad');
    expect(statSync(path).mode & 0o777).toBe(0o755);
    const result = await new Promise((resolvePromise) => {
      execFile('bash', ['-n', path], { timeout: 30000 }, (error, stdout, stderr) => resolvePromise({ error, stderr }));
    });
    expect(result.error).toBeNull();
    expect(result.stderr).toBe('');
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('# >! env -i');
    expect(text).toContain('AD_PARENT_ENV_NAMES="$parent_names"');
    expect(text).toContain('"${extra[@]}"');
    expect(text).toContain('compgen -e');
  });

  it('exits 3 with `STOP: agent-deploy kit not found` when no kit is installed', async () => {
    const project = track(makeProject());
    unlinkSync(join(project.root, '.kiro', 'skills', 'agent-deploy'));
    const result = await project.run(['local', 'refs']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: agent-deploy kit not found');
  }, 60000);
});

describe('exit codes and dispatch', () => {
  it('maps the module result to exit codes 0, 1, 2, and 3', async () => {
    const { project } = makeKitProject();
    const run = (polls) => project.run(['test', 'poll', EXEC_ID, String(polls)]);
    expect((await run(1)).code).toBe(0);
    expect((await run(2)).code).toBe(1);
    expect((await run(3)).code).toBe(2);
    expect((await run(4)).code).toBe(3);
    expect((await run(9)).code).toBe(0); // no return value: success
    expect((await run(8)).code).toBe(3); // a number outside 0 to 3 is a setup error
  }, 120000);

  it('prints `STOP: internal <class>` with no message for an unexpected exception', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '5']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: internal TypeError');
    expect(result.stderr + result.stdout).not.toContain('leaky-secret-value');
    expect(result.stderr).not.toContain('    at ');
  }, 60000);

  it('prints a StateError as `STOP: <message>` with its own exit code', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '6']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('STOP: state refused');
  }, 60000);

  it('exits 1 with `STOP: busy <scope>` when a live process holds the lock', async () => {
    const project = track(makeProject());
    const held = acquireLock(project.root, 'local', 'local gate'); // this test process is alive
    try {
      const result = await project.run(['local', 'gate', 'all', 'TEST']);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('STOP: busy local');
    } finally {
      held.release();
    }
  }, 60000);

  it('refuses an unknown first argument, no arguments, and an unknown or missing operation with exit 2', async () => {
    const project = track(makeProject());
    for (const args of [[], ['prod', 'idle'], ['TEST', 'idle'], ['constructor', 'idle'], ['--help'], ['test'], ['test', 'nope'],
      ['local'], ['local', 'nope'], ['local', 'idle'], ['test', 'gate', 'all', 'TEST'], ['test', '__scan'], ['test', 'hasOwnProperty']]) {
      const result = await project.run(args);
      expect({ args, code: result.code }).toEqual({ args, code: 2 });
    }
    expect(project.awsLog()).toEqual([]);
  }, 120000);

  it('refuses `__scan` at the top level, and accepts it only with the parent token and a Stage', async () => {
    const project = track(makeProject());
    const viaShim = await project.run(['__scan', 'test']);
    expect(viaShim.code).toBe(2);
    const env = { PATH: process.env.PATH, HOME: project.home, AD_PROJECT_ROOT: project.root };
    const adPath = join(KIT_DIR, 'scripts', 'ad.mjs');
    expect((await runNode([adPath, '__scan', 'test'], env)).code).toBe(2);
    expect((await runNode([adPath, '__scan', 'prod'], { ...env, AD_INTERNAL: 'token' })).code).toBe(2);
    // Task 3.3: the environment token is not enough. The same token must arrive on stdin (empty here),
    // and `commit.jest.mjs` covers the accepted call with a payload.
    const noPayload = await runNode([adPath, '__scan', 'test'], { ...env, AD_INTERNAL: 'token' });
    expect(noPayload.code).toBe(2);
    expect(noPayload.stdout).toContain('refused: internal operation');
  }, 120000);

  it('refuses an operation of a module the Manifest does not enable', async () => {
    const project = track(makeProject({ manifest: { modules: ['core'] } }));
    const result = await project.run(['test', 'request', 'discover']);
    expect(result.code).toBe(2);
    expect(result.stdout).toContain('refused: module traffic is not enabled');
  }, 60000);

  it('runs a Stage operation only after its Stage file parses, and prints STOP with exit 1 otherwise', async () => {
    const project = track(makeProject({ stageModes: { test: 0o644 } }));
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: stage file mode allows group or other access');
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('reaches a stub with a clear STOP and exit 3 when a valid call names an operation not built yet', async () => {
    const project = track(makeProject());
    useStubCore(project);
    allowIdentity(project);
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: poll is not implemented yet');
  }, 60000);
});

describe('bootstrap checks', () => {
  it('exits 3 with `STOP: kit checksum <path>` for a changed file, an empty or missing CHECKSUMS, and a bad path', async () => {
    const { project, kit } = makeKitProject();
    const args = ['test', 'poll', EXEC_ID, '1'];
    expect((await project.run(args)).code).toBe(0);

    const file = join(kit, 'scripts', 'lib', 'time.mjs');
    const original = readFileSync(file, 'utf8');
    appendFileSync(file, '// edited\n');
    let result = await project.run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit checksum lib/time.mjs');
    writeFileSync(file, original);
    expect((await project.run(args)).code).toBe(0);

    // A changed ad.mjs is caught too, because ad.mjs is listed in CHECKSUMS.
    const adFile = join(kit, 'scripts', 'ad.mjs');
    const adOriginal = readFileSync(adFile, 'utf8');
    appendFileSync(adFile, '// edited\n');
    result = await project.run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit checksum ad.mjs');
    writeFileSync(adFile, adOriginal);

    const sums = join(kit, 'scripts', 'CHECKSUMS');
    const goodSums = readFileSync(sums, 'utf8');
    writeFileSync(sums, '');
    expect((await project.run(args)).code).toBe(3);
    writeFileSync(sums, `${'0'.repeat(64)}  ../../outside.txt\n`);
    result = await project.run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit checksum CHECKSUMS');
    writeFileSync(sums, goodSums.split('\n').filter((line) => !line.endsWith('  ad.mjs')).join('\n'));
    result = await project.run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit checksum ad.mjs');
    rmSync(sums);
    result = await project.run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit checksum CHECKSUMS');
    // Only the two successful runs reached the identity pre-check; no refused bootstrap made a call.
    expect(project.awsLog()).toHaveLength(2);
    expect(identityCalls(project)).toHaveLength(2);
  }, 120000);

  it('exits 3 when the Manifest names a different major version than VERSION', async () => {
    const project = track(makeProject({ manifest: { kit: 'agent-deploy@2' } }));
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)');
  }, 60000);

  it('refuses every operation on an invalid Manifest with exit 3 and each failing pointer', async () => {
    const project = track(makeProject());
    writeFileSync(project.manifestPath, JSON.stringify({ kit: 'agent-deploy@1' }));
    for (const args of [['local', 'refs'], ['local', 'state'], ['test', 'idle'], ['local', 'gate', 'all', 'TEST'], ['prod', 'idle']]) {
      const result = await project.run(args);
      expect({ args, code: result.code }).toEqual({ args, code: 3 });
      expect(result.stderr).toContain('STOP: manifest ');
    }
  }, 120000);

  it('lets `local preflight`, `local rules`, and `local hook` run on an invalid Manifest (G6)', async () => {
    const { project } = makeKitProject();
    writeFileSync(project.manifestPath, JSON.stringify({ kit: 'agent-deploy@1' }));
    for (const name of ['preflight', 'rules', 'hook']) {
      const result = await project.run(['local', name]);
      expect({ name, code: result.code }).toEqual({ name, code: 0 });
      expect(result.stdout).toContain('manifest=none');
      expect(result.stdout).not.toMatch(/errors=0/);
    }
    writeFileSync(project.manifestPath, '{ not json');
    expect((await project.run(['local', 'rules'])).code).toBe(0);
    expect((await project.run(['local', 'state'])).code).toBe(3);
  }, 120000);

  it('lets the three exempt operations run on a Manifest with the wrong major version', async () => {
    const { project } = makeKitProject({ manifest: { kit: 'agent-deploy@2' } });
    for (const name of ['preflight', 'rules', 'hook']) {
      const result = await project.run(['local', name]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('manifest=loaded');
    }
    expect((await project.run(['local', 'refs'])).code).toBe(3);
  }, 120000);
});

describe('the clean environment (Requirement 5.2)', () => {
  const PARENT = {
    AWS_PROFILE: 'parent-profile-value',
    AWS_REGION: 'eu-west-1',
    AWS_DEFAULT_REGION: 'eu-west-2',
    MCP_API_KEY: 'parent-api-key-value',
    PREFIX: 'parentprefix',
    PROJECT_ID: 'parentproject'
  };

  it('never lets a parent AWS_PROFILE, AWS_REGION, or Manifest variable reach a fake aws', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '7'], { env: PARENT });
    expect(result.code).toBe(0);
    // The identity pre-check and the test module's own call.
    const calls = project.awsLog();
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const names = call.env;
      for (const name of Object.keys(PARENT)) {
        expect(names).not.toContain(name);
      }
      expect(names).toEqual(expect.arrayContaining(['PATH', 'HOME', 'LANG', 'TMPDIR']));
    }
    // The pre-check's child gets the AWS layer's own allowlisted environment; the test module's
    // call passes the kit process environment as is.
    expect(calls[0].env).toEqual(['HOME', 'LANG', 'PATH', 'TMPDIR']);
    expect(calls[1].env).toEqual(expect.arrayContaining(['AD_PROJECT_ROOT', 'AD_KIT_DIR']));
    expect(JSON.stringify(calls)).not.toContain('parent-profile-value');
  }, 60000);

  it('keeps AWS_CONFIG_FILE and AWS_SHARED_CREDENTIALS_FILE, and nothing else from AWS_*', async () => {
    const { project } = makeKitProject();
    const env = { ...PARENT, AWS_CONFIG_FILE: '/nonexistent/config', AWS_SHARED_CREDENTIALS_FILE: '/nonexistent/credentials' };
    await project.run(['test', 'poll', EXEC_ID, '7'], { env });
    const calls = project.awsLog();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.env).toContain('AWS_CONFIG_FILE');
      expect(call.env).toContain('AWS_SHARED_CREDENTIALS_FILE');
      expect(call.env.filter((name) => name.startsWith('AWS_')).sort()).toEqual(['AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE']);
    }
  }, 60000);

  it('holds no inherited value in the kit process environment', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '10'], { env: PARENT });
    expect(result.code).toBe(0);
    const env = JSON.parse(result.stdout.split('\n')[0]);
    for (const name of Object.keys(PARENT)) {
      expect(env).not.toHaveProperty(name);
    }
    for (const value of Object.values(PARENT)) {
      expect(result.stdout + result.stderr).not.toContain(value);
    }
    expect(Object.keys(env).sort()).toEqual([
      'AD_KIT_DIR', 'AD_PARENT_ENV_NAMES', 'AD_PROJECT_ROOT', 'HOME', 'LANG', 'PATH', 'TMPDIR'
    ]);
  }, 60000);

  it('passes the names, never the values, of the inherited environment to `local preflight` only (G1)', async () => {
    const { project } = makeKitProject();
    const preflight = await project.run(['local', 'preflight'], { env: PARENT });
    expect(preflight.code).toBe(0);
    const names = JSON.parse(preflight.stdout.split('\n').find((line) => line.startsWith('parent=')).slice('parent='.length));
    expect(names).toEqual(expect.arrayContaining(Object.keys(PARENT)));
    for (const value of Object.values(PARENT)) {
      expect(preflight.stdout + preflight.stderr).not.toContain(value);
    }
    const state = await project.run(['local', 'state'], { env: PARENT });
    expect(state.stdout).toContain('parent=null');
  }, 60000);

  it('masks Stage identifiers in everything a Stage operation prints', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '11']);
    expect(result.code).toBe(0);
    // Stage values are masked: the STAGE_ID value `test` prints as its variable name.
    expect(result.stdout).toContain('prefix=${PREFIX} stage=${STAGE_ID}');
    expect(result.stdout).not.toContain('acme');
  }, 60000);
});

describe('the Manifest refusal and its exceptions', () => {
  it('is listed in the three exemptions only', async () => {
    const { project } = makeKitProject();
    writeFileSync(project.manifestPath, '[]');
    const exempt = ['preflight', 'rules', 'hook'];
    const others = ['refs', 'state', 'selftest', 'commit', 'run-start', 'gate', 'ride-along'];
    for (const name of exempt) {
      expect((await project.run(['local', name])).code).toBe(0);
    }
    for (const name of others) {
      expect((await project.run(['local', name])).code).toBe(3);
    }
  }, 120000);
});

describe('local selftest (task 3.9, G5, Requirement 1.6)', () => {
  const COMMANDS = ['node', 'bash', 'env', 'aws', 'git', 'curl', 'python3', 'ps'];

  // The first file called `name` on the real PATH, or null.
  function findOnPath(name) {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      const candidate = join(dir, name);
      try {
        // An executable file only: a PATH entry may hold a directory with the command's name.
        accessSync(candidate, constants.X_OK);
        if (dir !== '' && dir !== FAKES_DIR && statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Not here; try the next PATH entry.
      }
    }
    return null;
  }

  // A PATH folder that holds links to what the Shim and the selftest need, and nothing named in `leave`.
  function limitedPath(project, leave) {
    const dir = join(project.tmp, 'limited-bin');
    mkdirSync(dir, { recursive: true });
    for (const name of [...COMMANDS, 'dirname', 'tr']) {
      const source = name === 'node' ? process.execPath : findOnPath(name);
      if (source !== null && !leave.includes(name)) {
        symlinkSync(source, join(dir, name));
      }
    }
    return dir;
  }

  it('prints a version line or missing for each command, then gnu-only: none, without a Stage file or AWS call', async () => {
    const project = track(makeProject());
    // A Stage file that cannot be read: the operation must not open it.
    chmodSync(project.stageFile('test'), 0o000);
    chmodSync(project.stageFile('beta'), 0o000);
    const result = await project.run(['local', 'selftest']);
    chmodSync(project.stageFile('test'), 0o600);
    chmodSync(project.stageFile('beta'), 0o600);
    expect(result.code).toBe(0);
    const lines = result.stdout.split('\n').filter((entry) => entry !== '');
    expect(lines).toHaveLength(COMMANDS.length + 1);
    COMMANDS.forEach((name, index) => {
      expect(lines[index]).toMatch(new RegExp(`^${name}: \\S`));
    });
    expect(lines[0]).toBe(`node: ${process.version}`);
    expect(lines[1]).toMatch(/^bash: .*\d+\.\d+/);
    expect(lines[lines.length - 1]).toBe('gnu-only: none');
    expect(result.stderr).toBe('');
    // The fake `aws` is first on PATH, and `--version` is the only call a command receives: the AWS log stays empty.
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('reports a present command without a version line as found, and never as missing', async () => {
    const written = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      written.push(String(text));
      return true;
    });
    try {
      const answers = { node: 'v99.0.0', ps: '', curl: null };
      const code = await runSelftest({}, [], {
        commandVersion: async (name) => (name in answers
          ? { found: answers[name] !== null, text: answers[name] ?? '' }
          : { found: true, text: `${name} 1.0` })
      });
      expect(code).toBe(0);
    } finally {
      spy.mockRestore();
    }
    const lines = written.join('').split('\n').filter((entry) => entry !== '');
    expect(lines).toEqual([
      'node: v99.0.0', 'bash: bash 1.0', 'env: env 1.0', 'aws: aws 1.0', 'git: git 1.0', 'curl: missing',
      'python3: python3 1.0', 'ps: found (no version line)', 'gnu-only: none'
    ]);
  });

  it('prints missing for a command that is not on PATH and still ends with gnu-only: none', async () => {
    const project = track(makeProject());
    const bin = limitedPath(project, ['curl']);
    const result = await project.run(['local', 'selftest'], { env: { PATH: bin } });
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    const lines = result.stdout.split('\n').filter((entry) => entry !== '');
    expect(lines).toContain('curl: missing');
    expect(lines).toContain(`node: ${process.version}`);
    expect(lines.filter((entry) => entry.endsWith(': missing')).every((entry) => !entry.startsWith('node:'))).toBe(true);
    expect(lines[lines.length - 1]).toBe('gnu-only: none');
  }, 60000);
});

describe('arity for every registry entry (Requirement 5.4)', () => {
  const VALID = {
    sha: 'a'.repeat(40),
    execId: EXEC_ID,
    deploymentId: 'd-ABCDEFGHI',
    time: '1700000000000',
    polls: '3',
    action: 'Build',
    stackKind: 'application',
    logicalId: 'ReadFunction',
    package: 'pkg',
    requestId: 'discover',
    patternSet: 'build',
    extension: 'schema-drift',
    namespaceId: 'app',
    dimensionSetId: 'fn',
    keySetId: 'readEnv',
    metricName: 'Invocations',
    deployEnvironment: 'TEST',
    extensionOp: 'drill_shift',
    packageOrAll: 'all',
    ref: 'dev',
    msgFile: `.agent-run/${RUN_ID}/msg.txt`,
    specDir: '.kiro/specs/0-0-8-example'
  };

  function arityProject() {
    const project = track(makeProject({ manifest: FULL_MANIFEST }));
    useStubCore(project);
    allowIdentity(project);
    mkdirSync(join(project.root, '.agent-run', RUN_ID), { recursive: true, mode: 0o700 });
    chmodSync(join(project.root, '.agent-run'), 0o700);
    writeFileSync(join(project.root, '.agent-run', 'current'), `${RUN_ID}\n`, { mode: 0o600 });
    writeFileSync(join(project.root, '.agent-run', RUN_ID, 'msg.txt'), 'message\n', { mode: 0o600 });
    mkdirSync(join(project.root, '.kiro', 'specs', '0-0-8-example'), { recursive: true });
    return project;
  }

  const commandOf = (operation) => (operation.scope === 'local' ? ['local', operation.name] : ['test', operation.name]);

  it('has a valid sample for every argument type the registry uses', () => {
    const used = new Set(OPERATIONS.flatMap((operation) => argumentLists(operation).flat()));
    for (const type of used) {
      expect(VALID).toHaveProperty(type);
    }
  });

  it('accepts a well-formed call for each argument list, and refuses one argument fewer or more with exit 2', async () => {
    const project = arityProject();
    for (const operation of publicOperations()) {
      const lists = argumentLists(operation);
      const accepted = new Set(lists.map((list) => list.length));
      for (const list of lists) {
        const words = list.map((type) => VALID[type]);
        const ok = await project.run([...commandOf(operation), ...words]);
        expect({ name: operation.name, words: list, code: ok.code }).toEqual({ name: operation.name, words: list, code: 3 });
        expect(ok.stderr).toContain('is not implemented yet');
      }
      const longest = operation.args.map((type) => VALID[type]);
      const counts = [];
      if (Math.min(...accepted) > 0) {
        counts.push(Math.min(...accepted) - 1);
      }
      if (!operation.variadic) {
        counts.push(Math.max(...accepted) + 1);
      } else {
        counts.push(operation.args.length - 1);
      }
      for (const count of counts) {
        if (accepted.has(count) && !operation.variadic) {
          continue;
        }
        const words = Array.from({ length: count }, (unused, index) => longest[index] ?? 'extra');
        const refusedCall = await project.run([...commandOf(operation), ...words]);
        expect({ name: operation.name, count, code: refusedCall.code }).toEqual({ name: operation.name, count, code: 2 });
        expect(refusedCall.stdout).toMatch(/^refused: argument \d+: (missing|unexpected)$/m);
      }
      // An argument of the wrong form in each position is refused and names that position.
      for (let index = 0; index < operation.args.length; index += 1) {
        const words = operation.args.map((type) => VALID[type]);
        words[index] = 'bad value;';
        const bad = await project.run([...commandOf(operation), ...words]);
        expect({ name: operation.name, index, code: bad.code }).toEqual({ name: operation.name, index, code: 2 });
        expect(bad.stdout).toContain(`refused: argument ${index + 1}: ${operation.args[index]}`);
        expect(bad.stdout).not.toContain('bad value');
      }
    }
    // The only AWS calls are the identity pre-checks of the accepted Stage calls.
    expect(project.awsLog().length).toBe(identityCalls(project).length);
  }, 120000);
});

describe('Stage pre-checks (Requirements 5.2 and 5.3)', () => {
  const NO_AWS = [];

  // Each pre-check is made to fail alone: the file is otherwise valid, so exactly one STOP prints.
  function stopLines(result) {
    return result.stderr.split('\n').filter((entry) => entry.startsWith('STOP:'));
  }

  it('lets a valid Stage reach the operation after one `sts get-caller-identity` call for its own profile and region', async () => {
    const project = track(makeProject());
    useStubCore(project);
    allowIdentity(project);
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.stderr).toContain('STOP: poll is not implemented yet');
    const calls = project.awsLog();
    expect(calls).toHaveLength(1);
    expect(calls[0].argv.slice(0, 2)).toEqual(['sts', 'get-caller-identity']);
    expect(calls[0].argv).toEqual(expect.arrayContaining(['--profile', 'fake-test-profile', '--region', 'us-east-1']));
  }, 60000);

  it('refuses a STAGE_ID that does not match the Stage pattern, alone, before any AWS call', async () => {
    const project = track(makeProject({ stageValues: { test: { STAGE_ID: 'other' } } }));
    allowIdentity(project);
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: STAGE_ID does not match the stage pattern']);
    expect(project.awsLog()).toEqual(NO_AWS);
  }, 60000);

  it('refuses a STAGE_ID that matches a forbidden pattern, alone, before any AWS call', async () => {
    // The Stage pattern accepts `prod`, so only the forbidden pattern `^p` fails.
    const project = track(makeProject({
      manifest: { stages: { test: { stageId: '^[a-z]+$' } } },
      stageValues: { test: { STAGE_ID: 'prod' } }
    }));
    allowIdentity(project);
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: STAGE_ID matches a forbidden stage id pattern']);
    expect(project.awsLog()).toEqual(NO_AWS);
  }, 60000);

  it('refuses a prod-like StageId in either Stage file before any AWS call', async () => {
    for (const [stage, account] of [['test', '111111111111'], ['beta', '222222222222']]) {
      for (const stageId of ['prod', 'p', 'preprod', 'p1']) {
        const project = track(makeProject({ stageValues: { [stage]: { STAGE_ID: stageId } } }));
        allowIdentity(project, account);
        const result = await project.run([stage, 'poll', EXEC_ID, '3']);
        expect({ stage, stageId, code: result.code }).toEqual({ stage, stageId, code: 1 });
        expect(stopLines(result)).toEqual([
          'STOP: STAGE_ID does not match the stage pattern',
          'STOP: STAGE_ID matches a forbidden stage id pattern'
        ]);
        expect(project.awsLog()).toEqual(NO_AWS);
      }
    }
  }, 120000);

  it('refuses a Secret that the Manifest assigns only to another Stage, alone, before any AWS call', async () => {
    const project = track(makeProject({
      stageValues: { beta: { AGENT_TEST_EMAIL: 'ssm:/DEV/demoapp/test/agent-test-email' } }
    }));
    allowIdentity(project, '222222222222');
    const result = await project.run(['beta', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: AGENT_TEST_EMAIL is assigned to another stage']);
    expect(project.awsLog()).toEqual(NO_AWS);
    // The Secret that applies to both Stages is not refused.
    const both = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(both.stderr).not.toContain('is assigned to another stage');
  }, 60000);

  it('refuses a caller identity that is not ACCOUNT_ID, alone, and prints neither account', async () => {
    const project = track(makeProject());
    allowIdentity(project, '999999999999');
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: caller identity does not match ACCOUNT_ID']);
    expect(identityCalls(project)).toHaveLength(1);
    expect(project.awsLog()).toHaveLength(1);
    for (const account of ['999999999999', '111111111111']) {
      expect(result.stdout + result.stderr).not.toContain(account);
    }
  }, 60000);

  it('refuses an answer that is not a string, and uses the Stage\'s own ACCOUNT_ID for beta', async () => {
    const project = track(makeProject());
    useStubCore(project);
    project.writeFixture('sts.get-caller-identity.json', '{"Account":"111111111111"}');
    const notString = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(notString.code).toBe(1);
    expect(stopLines(notString)).toEqual(['STOP: caller identity does not match ACCOUNT_ID']);
    // `beta` is checked against its own account, so `test`'s account is a mismatch for it.
    allowIdentity(project, '111111111111');
    const wrongStage = await project.run(['beta', 'poll', EXEC_ID, '3']);
    expect(wrongStage.code).toBe(1);
    expect(stopLines(wrongStage)).toEqual(['STOP: caller identity does not match ACCOUNT_ID']);
    allowIdentity(project, '222222222222');
    const right = await project.run(['beta', 'poll', EXEC_ID, '3']);
    expect(right.stderr).toContain('STOP: poll is not implemented yet');
  }, 60000);

  it('prints the AWS layer\'s STOP and exit code when the identity call itself fails', async () => {
    const project = track(makeProject());
    writeFileSync(join(project.fixturesDir, 'sts.get-caller-identity.error'), 'ExpiredToken\nthe security token has expired for arn:aws:iam::111111111111:role/x');
    const expired = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(expired.code).toBe(3);
    expect(stopLines(expired)).toEqual(['STOP: aws sts get-caller-identity: ExpiredToken']);
    expect(expired.stdout + expired.stderr).not.toContain('arn:aws');
    writeFileSync(join(project.fixturesDir, 'sts.get-caller-identity.error'), 'AccessDenied\ndenied');
    const denied = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(denied.code).toBe(1);
    expect(stopLines(denied)).toEqual(['STOP: aws sts get-caller-identity: AccessDenied']);
  }, 60000);

  it('refuses a malformed identifier, and an unknown template, before any AWS call', async () => {
    const badAccount = track(makeProject({ stageValues: { test: { ACCOUNT_ID: '12345' } } }));
    allowIdentity(badAccount);
    let result = await badAccount.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: ACCOUNT_ID is not a valid identifier']);
    expect(badAccount.awsLog()).toEqual(NO_AWS);

    const badRegion = track(makeProject({ stageValues: { test: { REGION: 'not a region' } } }));
    allowIdentity(badRegion);
    result = await badRegion.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: REGION is not a valid identifier']);
    expect(badRegion.awsLog()).toEqual(NO_AWS);

    const unknownTemplate = track(makeProject({ manifest: { templates: { network: 'network@0.9' } } }));
    allowIdentity(unknownTemplate);
    result = await unknownTemplate.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: unknown template network@0.9']);
    expect(unknownTemplate.awsLog()).toEqual(NO_AWS);
  }, 120000);

  it('refuses a profile name that is not valid, and never prints it', async () => {
    const project = track(makeProject({ stageValues: { test: { PROFILE: 'bad profile!' } } }));
    allowIdentity(project);
    const result = await project.run(['test', 'poll', EXEC_ID, '3']);
    expect(result.code).toBe(1);
    expect(stopLines(result)).toEqual(['STOP: PROFILE is not a valid profile name']);
    expect(result.stdout + result.stderr).not.toContain('bad profile');
    expect(project.awsLog()).toEqual(NO_AWS);
  }, 60000);

  it('derives the names and masks them before the operation runs', async () => {
    const { project } = makeKitProject();
    const result = await project.run(['test', 'poll', EXEC_ID, '12']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('pipeline=${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline');
    expect(result.stdout).toContain('read=${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction');
    expect(result.stdout).not.toContain('acme-demoapp');
  }, 60000);

  describe('only the named Stage\'s file is opened (Requirement 5.2)', () => {
    it('runs a `test` operation with the beta file absent or unreadable, and a `beta` operation with the test file absent', async () => {
      const { project } = makeKitProject();
      rmSync(project.stageFile('beta'));
      expect((await project.run(['test', 'poll', EXEC_ID, '1'])).code).toBe(0);

      writeFileSync(project.stageFile('beta'), 'not a stage file at all\n', { mode: 0o000 });
      chmodSync(project.stageFile('beta'), 0o000);
      expect((await project.run(['test', 'poll', EXEC_ID, '1'])).code).toBe(0);

      allowIdentity(project, '222222222222');
      chmodSync(project.stageFile('beta'), 0o600);
      // A `beta` file: `test`'s file with its own StageId and account, and without the `test`-only Secret.
      writeFileSync(project.stageFile('beta'), readFileSync(project.stageFile('test'), 'utf8')
        .split('\n').filter((entry) => !entry.startsWith('AGENT_TEST_EMAIL='))
        .join('\n')
        .replace('STAGE_ID=test', 'STAGE_ID=beta')
        .replace('111111111111', '222222222222'));
      rmSync(project.stageFile('test'));
      expect((await project.run(['beta', 'poll', EXEC_ID, '1'])).code).toBe(0);
    }, 120000);

    it('never calls readFileSync, statSync, openSync, or any other file call on the other Stage\'s path', async () => {
      const project = track(makeProject());
      const kit = useStubCore(project);
      allowIdentity(project);
      // A preload module wraps the fs functions the kit may use and logs each path. The kit's own
      // imports of `node:fs` see the wrappers because of syncBuiltinESMExports().
      const hook = join(project.tmp, 'access-hook.mjs');
      const accessLog = join(project.tmp, 'access.log');
      writeFileSync(hook, [
        "import fs from 'node:fs';",
        "import { syncBuiltinESMExports } from 'node:module';",
        'const logFile = process.env.AD_TEST_ACCESS_LOG;',
        "for (const name of ['readFileSync', 'statSync', 'lstatSync', 'openSync', 'existsSync', 'accessSync', 'readdirSync', 'realpathSync', 'createReadStream', 'opendirSync']) {",
        '  const original = fs[name];',
        '  const wrapper = function (...args) {',
        '    fs.appendFileSync(logFile, `${name} ${String(args[0])}\\n`);',
        '    return original.apply(this, args);',
        '  };',
        '  Object.assign(wrapper, original);',
        '  fs[name] = wrapper;',
        '}',
        'syncBuiltinESMExports();',
        ''
      ].join('\n'));
      const env = {
        PATH: `${FAKES_DIR}:${process.env.PATH}`,
        HOME: project.home,
        AD_PROJECT_ROOT: project.root,
        AD_TEST_ACCESS_LOG: accessLog
      };
      const adPath = join(kit, 'scripts', 'ad.mjs');
      const result = await runNode(['--import', pathToFileURL(hook).href, adPath, 'test', 'poll', EXEC_ID, '3'], env);
      // The prechecks passed and the stub ran, so the whole pre-check path was exercised.
      expect(result.stderr).toContain('STOP: poll is not implemented yet');
      const log = readFileSync(accessLog, 'utf8');
      expect(log).toMatch(/readFileSync .*\.env-test\n/);
      expect(log).toMatch(/statSync .*\.env-test\n/);
      expect(log).not.toContain('.env-beta');
      expect(project.awsLog()).toHaveLength(1);
    }, 60000);
  });
});

describe('spawning properties', () => {
  const options = { numRuns: 10, seed, verbose: 1 };

  // P3 (spawning half): an argument with a shell metacharacter is refused with exit 2, makes no
  // AWS call, and runs no command.
  it('P3: refuses arguments that hold shell metacharacters, with exit 2 and an empty fake aws log', async () => {
    const operations = publicOperations().filter((operation) => operation.args.length > 0);
    const piece = fc.stringOf(fc.char(), { maxLength: 10 });
    const risky = fc.tuple(piece, fc.constantFrom(';', '$(', '`', '|', '&', '\n', '$(touch MARKER)', '`touch MARKER`'), piece)
      .map((parts) => parts.join(''));
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...operations), risky, async (operation, word) => {
        const project = makeProject({ manifest: FULL_MANIFEST });
        try {
          const marker = join(project.tmp, 'marker');
          const value = word.replaceAll('MARKER', marker);
          const args = operation.args.map(() => value);
          const result = await project.run([...(operation.scope === 'local' ? ['local'] : ['test']), operation.name, ...args]);
          return result.code === 2 && project.awsLog().length === 0 && !existsSync(marker);
        } finally {
          project.cleanup();
        }
      }),
      options
    );
  }, 120000);

  // P4 (spawning half): a Stage file line with command syntax never runs anything.
  it('P4: never runs a command from a Stage file line', async () => {
    const payload = fc.array(
      fc.constantFrom('$(touch MARKER)', '`touch MARKER`', ';touch MARKER', '; touch MARKER;', '"', "'", 'x', '${X}', ' ', '$(', '|', '&&'),
      { minLength: 1, maxLength: 5 }
    ).map((parts) => parts.join(''));
    const lineOf = fc.tuple(fc.constantFrom('PIPELINE_ARN', 'UNKNOWN_NAME', 'PREFIX', 'export PREFIX', 'MCP_API_KEY', 'AGENT_TEST_EMAIL', 'x'), payload);
    await fc.assert(
      fc.asyncProperty(lineOf, async ([name, text]) => {
        const project = makeProject();
        try {
          const marker = join(project.tmp, 'marker');
          appendFileSync(project.stageFile('test'), `${name}=${text.replaceAll('MARKER', marker)}\n`);
          const result = await project.run(['test', 'poll', EXEC_ID, '3']);
          // A line that parses reaches the identity pre-check (no fixture here, so exit 3); no other call is made.
          return !existsSync(marker) && (result.code === 1 || result.code === 3)
            && project.awsLog().length === identityCalls(project).length;
        } finally {
          project.cleanup();
        }
      }),
      options
    );
  }, 120000);
});
