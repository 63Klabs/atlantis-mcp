// Tests for lib/state.mjs and lib/lock.mjs (task 1.7, Requirements 5.7, 12.1, 12.3, 12.4).
//
// Every test runs in a temporary git project from makeProject(). The tests start no Jest and
// call no AWS. The lock tests use this process's own PID as the live holder, and the PID of a
// child that has already exited as the dead one.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { FRESH_LOCK_MS, LockBusyError, acquireLock, isProcessAlive, lockPath, withLock } from '../scripts/lib/lock.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { stop } from '../scripts/lib/output.mjs';
import { run as runLocal } from '../scripts/modules/local.mjs';
import {
  STATE_KEY_TYPES, StateError, currentRunDir, currentRunId, ensureRunRoot, getStateValue,
  normalizeStateValue, readState, resolveStateValue, runRootPath, setStateValue, startRun, stateKeyType
} from '../scripts/lib/state.mjs';
import { makeProject } from './helpers/project.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const EXEC_ID = '0123abcd-0123-abcd-0123-0123abcd0123';
const NOW = Date.UTC(2026, 11, 16, 10, 15, 0);
const STAGES = ['test', 'beta'];

const projects = [];
const originalUmask = process.umask();

function newProject(overrides) {
  const project = makeProject(overrides);
  projects.push(project);
  return project;
}

function mode(path) {
  return statSync(path).mode & 0o777;
}

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

// Capture what the kit writes to stderr. The spy stays until jest.restoreAllMocks().
function captureStderr() {
  const chunks = [];
  jest.spyOn(process.stderr, 'write').mockImplementation((text) => {
    chunks.push(String(text));
    return true;
  });
  return chunks;
}

function exitedPid() {
  // The child has exited when spawnSync returns, so its PID is not a live process.
  return spawnSync(process.execPath, ['-e', '0'], { timeout: 30000 }).pid;
}

afterEach(() => {
  jest.restoreAllMocks();
  process.umask(originalUmask);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

describe('ensureRunRoot and the ignore check', () => {
  it('creates .agent-run/ at 0700 when git ignores it', () => {
    const { root } = newProject();
    const path = ensureRunRoot(root);
    expect(path).toBe(runRootPath(root));
    expect(mode(path)).toBe(0o700);
  });

  it('sets 0700 even when the umask would allow more', () => {
    const { root } = newProject();
    process.umask(0);
    expect(mode(ensureRunRoot(root))).toBe(0o700);
  });

  it('tightens an existing wider directory', () => {
    const { root } = newProject();
    mkdirSync(join(root, '.agent-run'), { mode: 0o755 });
    chmodSync(join(root, '.agent-run'), 0o755);
    ensureRunRoot(root);
    expect(mode(join(root, '.agent-run'))).toBe(0o700);
  });

  it('creates nothing when .agent-run/ is not ignored', () => {
    const { root } = newProject({ gitignore: '.env-*\n' });
    expect(() => ensureRunRoot(root)).toThrow(StateError);
    expect(() => ensureRunRoot(root)).toThrow('.agent-run/ is not ignored by git');
    expect(existsSync(join(root, '.agent-run'))).toBe(false);
  });

  it('refuses startRun and acquireLock when .agent-run/ is not ignored, without creating it', () => {
    const { root } = newProject({ gitignore: '.env-*\n' });
    mkdirSync(join(root, '.kiro', 'specs', 'demo'), { recursive: true });
    expect(() => startRun(root, '.kiro/specs/demo', { kitVersion: '1.0.0' })).toThrow('not ignored');
    expect(() => acquireLock(root, 'local', 'local gate')).toThrow('not ignored');
    expect(existsSync(join(root, '.agent-run'))).toBe(false);
  });

  it('reports the ignore failure as a setup error (exit 3)', () => {
    const { root } = newProject({ gitignore: '' });
    try {
      ensureRunRoot(root);
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(StateError);
      expect(error.exitCode).toBe(3);
    }
  });

  it('refuses a symbolic link in place of .agent-run/', () => {
    const { root, tmp } = newProject();
    const elsewhere = join(tmp, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, '.agent-run'), 'dir');
    // Git's `.agent-run/` rule matches directories only, so the ignore check already refuses a
    // link. The lstat check behind it is a second guard. Either way nothing is written through it.
    expect(() => ensureRunRoot(root)).toThrow(StateError);
    expect(() => acquireLock(root, 'local', 'local gate')).toThrow(StateError);
    expect(readdirSync(elsewhere)).toEqual([]);
  });
});

describe('startRun and current', () => {
  function started(project, now = NOW) {
    mkdirSync(join(project.root, '.kiro', 'specs', 'demo'), { recursive: true });
    return startRun(project.root, join(project.root, '.kiro', 'specs', 'demo'), { kitVersion: '1.0.0', now });
  }

  it('creates the Run directory at 0700 and state.json and current at 0600', () => {
    const project = newProject();
    const { runId, dir } = started(project);
    expect(runId).toBe('20261216t101500z');
    expect(mode(runRootPath(project.root))).toBe(0o700);
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, 'state.json'))).toBe(0o600);
    expect(mode(join(runRootPath(project.root), 'current'))).toBe(0o600);
  });

  it('writes modes of 0700 and 0600 even with a umask of 0', () => {
    const project = newProject();
    process.umask(0);
    const { dir } = started(project);
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, 'state.json'))).toBe(0o600);
    expect(mode(join(runRootPath(project.root), 'current'))).toBe(0o600);
  });

  it('records the spec directory (relative), the Kit version, and the start time, with no values', () => {
    const project = newProject();
    const { dir } = started(project);
    const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(state).toEqual({
      runId: '20261216t101500z',
      specDir: '.kiro/specs/demo',
      kitVersion: '1.0.0',
      startedAt: '2026-12-16T10:15:00Z',
      values: {}
    });
  });

  it('points current at the new Run and leaves no temporary file', () => {
    const project = newProject();
    started(project);
    expect(currentRunId(project.root)).toBe('20261216t101500z');
    expect(currentRunDir(project.root)).toBe(join(runRootPath(project.root), '20261216t101500z'));
    expect(readdirSync(runRootPath(project.root)).sort()).toEqual(['20261216t101500z', 'current']);
  });

  it('prints no Run ID of its own and refuses a second Run in the same second', () => {
    const project = newProject();
    started(project);
    expect(() => started(project)).toThrow('a run with this id exists');
    expect(started(project, NOW + 1000).runId).toBe('20261216t101501z');
  });

  it('refuses a spec directory outside the project and a malformed Kit version', () => {
    const project = newProject();
    const refusal = () => startRun(project.root, '../outside', { kitVersion: '1.0.0', now: NOW });
    expect(refusal).toThrow('spec directory is outside the project');
    expect(() => startRun(project.root, '.kiro/specs/demo', { kitVersion: 'v1', now: NOW })).toThrow('kit version');
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  });

  it('reports no run before run-start', () => {
    const { root } = newProject();
    expect(currentRunId(root)).toBeNull();
    expect(() => currentRunDir(root)).toThrow('no run (run local run-start)');
    expect(() => setStateValue(root, 'commitSha', SHA_A)).toThrow('no run (run local run-start)');
    expect(() => getStateValue(root, 'commitSha')).toThrow('no run (run local run-start)');
  });

  it('ignores a current file that does not hold a Run ID', () => {
    const project = newProject();
    ensureRunRoot(project.root);
    writeFileSync(join(runRootPath(project.root), 'current'), '../../etc\n');
    expect(currentRunId(project.root)).toBeNull();
  });
});

describe('the state-key allowlist', () => {
  function runningProject() {
    const project = newProject();
    mkdirSync(join(project.root, '.kiro', 'specs', 'demo'), { recursive: true });
    startRun(project.root, '.kiro/specs/demo', { kitVersion: '1.0.0', now: NOW });
    return project;
  }

  const statePath = (project) => join(currentRunDir(project.root), 'state.json');

  it.each([
    ['execId:test', EXEC_ID, EXEC_ID],
    ['execStart:beta', '2026-12-16T10:15:00+00:00', '2026-12-16T10:15:00Z'],
    ['commitSha', SHA_A, SHA_A],
    ['deploymentId:test', 'd-ABC123XYZ', 'd-ABC123XYZ'],
    ['first5xx:test', '1797416100000', '2026-12-16T10:15:00Z'],
    ['pushedSha:beta', SHA_B, SHA_B]
  ])('stores %s', (key, value, stored) => {
    const project = runningProject();
    expect(setStateValue(project.root, key, value, { stages: STAGES })).toBe(stored);
    expect(getStateValue(project.root, key, { stages: STAGES })).toBe(stored);
    expect(readState(project.root, { stages: STAGES }).values[key]).toBe(stored);
    expect(mode(statePath(project))).toBe(0o600);
  });

  it('allows exactly the six key families of design.md Section 10', () => {
    expect(Object.keys(STATE_KEY_TYPES).sort()).toEqual(
      ['commitSha', 'deploymentId', 'execId', 'execStart', 'first5xx', 'pushedSha']
    );
  });

  it.each([
    'PREFIX', 'ACCOUNT_ID', 'MCP_API_KEY', 'hostId', 'secret', 'execId', 'execId:', 'execId:prod',
    'execId:Test', 'execId:test:extra', 'commitSha:test', '__proto__', 'constructor', 'toString',
    'values', 'runId', '', 'execId:../x'
  ])('refuses the key %j', (key) => {
    const project = runningProject();
    const before = readFileSync(statePath(project), 'utf8');
    expect(() => setStateValue(project.root, key, SHA_A, { stages: STAGES })).toThrow('state key not allowed');
    expect(readFileSync(statePath(project), 'utf8')).toBe(before);
  });

  it('refuses a key of a stage the Manifest does not list', () => {
    expect(() => stateKeyType('execId:prod', { stages: STAGES })).toThrow('state key not allowed');
    expect(stateKeyType('execId:prod')).toBe('execId');
  });

  it.each([
    ['commitSha', 'not-a-sha'],
    ['commitSha', SHA_A.toUpperCase()],
    ['commitSha', `${SHA_A}0`],
    ['pushedSha:test', '111111111111'],
    ['execId:test', 'ssm:/DEV/demoapp/test/mcp-api-key'],
    ['deploymentId:test', 'd-abc'],
    ['execStart:test', '2026-13-01T00:00:00Z'],
    ['first5xx:test', 'AKIAIOSFODNN7EXAMPLE'],
    ['commitSha', '']
  ])('refuses the value for %s without writing or echoing it', (key, value) => {
    const project = runningProject();
    const before = readFileSync(statePath(project), 'utf8');
    let message = '';
    try {
      setStateValue(project.root, key, value, { stages: STAGES });
    } catch (error) {
      message = error.message;
      expect(error.exitCode).toBe(2);
    }
    expect(message).toBe(`state value for ${key} is not valid`);
    if (value.length > 0) {
      expect(message).not.toContain(value);
    }
    expect(readFileSync(statePath(project), 'utf8')).toBe(before);
  });

  it('keeps earlier values when it stores another', () => {
    const project = runningProject();
    setStateValue(project.root, 'commitSha', SHA_A);
    setStateValue(project.root, 'execId:test', EXEC_ID, { stages: STAGES });
    expect(readState(project.root, { stages: STAGES }).values).toEqual({ commitSha: SHA_A, 'execId:test': EXEC_ID });
  });

  it('returns null for a key that is allowed but not set', () => {
    const project = runningProject();
    expect(getStateValue(project.root, 'commitSha')).toBeNull();
  });

  it('refuses to read a state.json that was edited to hold another key or value', () => {
    const project = runningProject();
    const path = statePath(project);
    const state = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...state, values: { ACCOUNT_ID: '111111111111' } }), { mode: 0o600 });
    expect(() => readState(project.root)).toThrow('run state is not valid');
    writeFileSync(path, JSON.stringify({ ...state, values: { commitSha: 'AKIAIOSFODNN7EXAMPLE' } }), { mode: 0o600 });
    expect(() => readState(project.root)).toThrow('run state is not valid');
    writeFileSync(path, '{ not json', { mode: 0o600 });
    expect(() => readState(project.root)).toThrow('run state is not valid JSON');
  });

  it('refuses to read run state that others can read', () => {
    const project = runningProject();
    chmodSync(statePath(project), 0o644);
    expect(() => readState(project.root)).toThrow('run state mode allows group or other access');
  });

  it('property: a commitSha value that is not 40 lowercase hex characters is refused', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (value) => {
        let refused = false;
        try {
          normalizeStateValue('commitSha', value);
        } catch (error) {
          refused = error instanceof StateError;
        }
        return /^[0-9a-f]{40}$/.test(value) ? !refused : refused;
      }),
      fcOptions()
    );
  });

  it('property: a key outside the six families is refused', () => {
    const families = /^(execId|execStart|commitSha|deploymentId|first5xx|pushedSha)(:[a-z][a-z0-9-]{0,30})?$/;
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (key) => {
        let allowed = true;
        try {
          stateKeyType(key);
        } catch {
          allowed = false;
        }
        return allowed === families.test(key);
      }),
      fcOptions()
    );
  });
});

describe('an explicit argument against the stored value', () => {
  function runningProject() {
    const project = newProject();
    mkdirSync(join(project.root, '.kiro', 'specs', 'demo'), { recursive: true });
    startRun(project.root, '.kiro/specs/demo', { kitVersion: '1.0.0', now: NOW });
    return project;
  }

  it('prints WARN: <name> differs from state and uses the argument', () => {
    const project = runningProject();
    setStateValue(project.root, 'commitSha', SHA_A);
    const stderr = captureStderr();
    expect(resolveStateValue(project.root, 'commitSha', SHA_B)).toBe(SHA_B);
    expect(stderr.join('')).toBe('WARN: commitSha differs from state\n');
    expect(getStateValue(project.root, 'commitSha')).toBe(SHA_A);
  });

  it('prints no warning when the argument equals the stored value, in any accepted time form', () => {
    const project = runningProject();
    setStateValue(project.root, 'execStart:test', '2026-12-16T10:15:00Z', { stages: STAGES });
    const stderr = captureStderr();
    expect(resolveStateValue(project.root, 'execStart:test', '2026-12-16T10:15:00+00:00', { stages: STAGES }))
      .toBe('2026-12-16T10:15:00Z');
    expect(stderr).toEqual([]);
  });

  it('uses the stored value when there is no argument, and the argument when nothing is stored', () => {
    const project = runningProject();
    const stderr = captureStderr();
    expect(resolveStateValue(project.root, 'commitSha', undefined)).toBeNull();
    expect(resolveStateValue(project.root, 'commitSha', SHA_B)).toBe(SHA_B);
    setStateValue(project.root, 'commitSha', SHA_A);
    expect(resolveStateValue(project.root, 'commitSha', undefined)).toBe(SHA_A);
    expect(stderr).toEqual([]);
  });

  it('refuses an argument that fails the key pattern', () => {
    const project = runningProject();
    expect(() => resolveStateValue(project.root, 'commitSha', 'nope')).toThrow('state value for commitSha is not valid');
  });
});

describe('locks', () => {
  it('creates lock-<scope> at 0600 holding pid, op, and since', () => {
    const { root } = newProject();
    const lock = acquireLock(root, 'local', 'local commit', { now: NOW });
    const path = join(runRootPath(root), 'lock-local');
    expect(lock.path).toBe(path);
    expect(mode(path)).toBe(0o600);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      pid: process.pid, op: 'local commit', since: '2026-12-16T10:15:00Z'
    });
    lock.release();
    expect(existsSync(path)).toBe(false);
  });

  it('writes the lock at 0600 even with a umask of 0', () => {
    const { root } = newProject();
    process.umask(0);
    const lock = acquireLock(root, 'test', 'test request');
    expect(mode(lock.path)).toBe(0o600);
    lock.release();
  });

  it('prints STOP: busy <scope> when a live process holds the lock', () => {
    const { root } = newProject();
    const first = acquireLock(root, 'test', 'test request');
    let caught = null;
    try {
      acquireLock(root, 'test', 'test request');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LockBusyError);
    expect(caught.message).toBe('busy test');
    expect(caught.exitCode).toBe(1);
    const stderr = captureStderr();
    stop(caught.message);
    expect(stderr.join('')).toBe('STOP: busy test\n');
    // The holder's file is untouched.
    expect(JSON.parse(readFileSync(first.path, 'utf8')).pid).toBe(process.pid);
    first.release();
  });

  it('keeps scopes apart', () => {
    const { root } = newProject();
    const local = acquireLock(root, 'local', 'local gate');
    const test = acquireLock(root, 'test', 'test request');
    expect(() => acquireLock(root, 'beta', 'beta request')).not.toThrow();
    local.release();
    test.release();
  });

  it('can be taken again after release', () => {
    const { root } = newProject();
    acquireLock(root, 'local', 'local gate').release();
    expect(() => acquireLock(root, 'local', 'local gate').release()).not.toThrow();
  });

  it('removes a lock whose process is gone, prints WARN: stale lock removed, and takes it', () => {
    const { root } = newProject();
    ensureRunRoot(root);
    const path = join(runRootPath(root), 'lock-local');
    const dead = exitedPid();
    expect(isProcessAlive(dead)).toBe(false);
    writeFileSync(path, `${JSON.stringify({ pid: dead, op: 'local commit', since: '2026-12-16T09:00:00Z' })}\n`, { mode: 0o600 });
    const stderr = captureStderr();
    const lock = acquireLock(root, 'local', 'local gate');
    expect(stderr.join('')).toBe('WARN: stale lock removed\n');
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(process.pid);
    expect(JSON.parse(readFileSync(path, 'utf8')).op).toBe('local gate');
    lock.release();
  });

  it.each([0, -1])('treats the pid %p as no process', (pid) => {
    const { root } = newProject();
    ensureRunRoot(root);
    const path = join(runRootPath(root), 'lock-local');
    writeFileSync(path, JSON.stringify({ pid, op: 'x', since: 'y' }), { mode: 0o600 });
    const stderr = captureStderr();
    acquireLock(root, 'local', 'local gate').release();
    expect(stderr.join('')).toBe('WARN: stale lock removed\n');
  });

  it('treats an old lock file that holds no pid as stale', () => {
    const { root } = newProject();
    ensureRunRoot(root);
    const path = join(runRootPath(root), 'lock-local');
    writeFileSync(path, '', { mode: 0o600 });
    const old = new Date(Date.now() - FRESH_LOCK_MS - 60000);
    utimesSync(path, old, old);
    const stderr = captureStderr();
    acquireLock(root, 'local', 'local gate').release();
    expect(stderr.join('')).toBe('WARN: stale lock removed\n');
  });

  it('treats a young lock file that holds no pid as busy (its creator may be writing it)', () => {
    const { root } = newProject();
    ensureRunRoot(root);
    writeFileSync(join(runRootPath(root), 'lock-local'), '', { mode: 0o600 });
    expect(() => acquireLock(root, 'local', 'local gate')).toThrow('busy local');
  });

  it('does not remove a lock another process took after this one was released', () => {
    const { root } = newProject();
    const lock = acquireLock(root, 'local', 'local gate', { pid: process.pid });
    writeFileSync(lock.path, JSON.stringify({ pid: process.pid + 1, op: 'other', since: 'x' }), { mode: 0o600 });
    lock.release();
    expect(existsSync(lock.path)).toBe(true);
  });

  it('allows release twice', () => {
    const { root } = newProject();
    const lock = acquireLock(root, 'local', 'local gate');
    lock.release();
    expect(() => lock.release()).not.toThrow();
  });

  it.each(['', '../x', 'Test', 'a/b', 'a b', '-x', 'a'.repeat(40)])('refuses the scope %j', (scope) => {
    const { root } = newProject();
    expect(() => acquireLock(root, scope, 'local gate')).toThrow('lock scope not allowed');
    expect(() => lockPath(runRootPath(root), scope)).toThrow('lock scope not allowed');
  });

  it('refuses an operation name that is not a plain name', () => {
    const { root } = newProject();
    expect(() => acquireLock(root, 'local', 'x"\n')).toThrow('lock operation not allowed');
  });

  it('withLock releases the lock when the function returns and when it throws', async () => {
    const { root } = newProject();
    await expect(withLock(root, 'local', 'local gate', async () => 'done')).resolves.toBe('done');
    expect(existsSync(join(runRootPath(root), 'lock-local'))).toBe(false);
    await expect(withLock(root, 'local', 'local gate', async () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(existsSync(join(runRootPath(root), 'lock-local'))).toBe(false);
  });

  it('withLock reports busy while the function runs', async () => {
    const { root } = newProject();
    await withLock(root, 'test', 'test request', async () => {
      await expect(withLock(root, 'test', 'test request', async () => 'never')).rejects.toThrow('busy test');
    });
  });

  it('isProcessAlive is true for this process and false for an exited child', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(exitedPid())).toBe(false);
  });

  it('cleans up: no temporary directory or lock file remains in the project after release', () => {
    const { root } = newProject();
    acquireLock(root, 'local', 'local gate').release();
    expect(readdirSync(runRootPath(root))).toEqual([]);
  });
});

describe('local run-start and local state (task 3.4)', () => {
  const SPEC = '.kiro/specs/demo';
  const KIT_VERSION = readFileSync(new URL('../scripts/VERSION', import.meta.url), 'utf8').trim();

  function projectWithSpec(overrides) {
    const project = newProject(overrides);
    mkdirSync(join(project.root, SPEC), { recursive: true });
    return project;
  }

  function captureStdout() {
    const chunks = [];
    jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      chunks.push(String(text));
      return true;
    });
    return () => chunks.join('');
  }

  function localCtx(project, name) {
    return {
      op: findOperation('local', name),
      projectRoot: project.root,
      kitVersion: KIT_VERSION,
      manifest: loadManifest({ projectRoot: project.root }).manifest
    };
  }

  function stateFile(project) {
    return join(currentRunDir(project.root), 'state.json');
  }

  it('creates the Run, prints only the Run ID, and records the spec directory and Kit version', async () => {
    const project = projectWithSpec();
    const result = await project.run(['local', 'run-start', SPEC]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const runId = result.stdout.trim();
    expect(runId).toMatch(/^\d{8}t\d{6}z$/);
    expect(result.stdout).toBe(`${runId}\n`);
    expect(currentRunId(project.root)).toBe(runId);
    const state = JSON.parse(readFileSync(stateFile(project), 'utf8'));
    expect(state).toMatchObject({ runId, specDir: SPEC, kitVersion: KIT_VERSION, values: {} });
    expect(state.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(mode(runRootPath(project.root))).toBe(0o700);
    expect(mode(join(runRootPath(project.root), runId))).toBe(0o700);
    expect(mode(stateFile(project))).toBe(0o600);
    expect(mode(join(runRootPath(project.root), 'current'))).toBe(0o600);
  }, 60000);

  it('accepts an absolute spec directory and stores it relative to the project', async () => {
    const project = projectWithSpec();
    const result = await project.run(['local', 'run-start', join(project.root, SPEC)]);
    expect(result.code).toBe(0);
    expect(readState(project.root).specDir).toBe(SPEC);
  }, 60000);

  it('refuses a spec directory outside .kiro/specs/ or missing, and creates nothing', async () => {
    const project = projectWithSpec();
    mkdirSync(join(project.root, 'docs'), { recursive: true });
    for (const bad of ['docs', '../..', '.kiro/specs/missing', '.kiro/specs']) {
      const result = await project.run(['local', 'run-start', bad]);
      expect({ bad, code: result.code }).toEqual({ bad, code: 2 });
      expect(result.stdout).toBe('refused: argument 1: specDir\n');
    }
    expect(existsSync(runRootPath(project.root))).toBe(false);
  }, 120000);

  it('stops with exit 3 and creates nothing when git does not ignore .agent-run/', async () => {
    const project = projectWithSpec({ gitignore: '.env-*\n' });
    const result = await project.run(['local', 'run-start', SPEC]);
    expect(result.code).toBe(3);
    expect(result.stderr).toBe('STOP: .agent-run/ is not ignored by git\n');
    expect(existsSync(runRootPath(project.root))).toBe(false);
  }, 60000);

  it('makes a later Run the current one and keeps the earlier Run directory', async () => {
    const project = projectWithSpec();
    const first = (await project.run(['local', 'run-start', SPEC])).stdout.trim();
    await new Promise((done) => setTimeout(done, 1100));
    const second = (await project.run(['local', 'run-start', SPEC])).stdout.trim();
    expect(second).not.toBe(first);
    expect(currentRunId(project.root)).toBe(second);
    expect(existsSync(join(runRootPath(project.root), first, 'state.json'))).toBe(true);
  }, 60000);

  it('prints none when there is no Run', async () => {
    const project = projectWithSpec();
    const result = await project.run(['local', 'state']);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('none\n');
    expect(result.stderr).toBe('');
    expect(existsSync(runRootPath(project.root))).toBe(false);
  }, 60000);

  it('prints the current Run state.json, carried values included', async () => {
    const project = projectWithSpec();
    const runId = (await project.run(['local', 'run-start', SPEC])).stdout.trim();
    setStateValue(project.root, 'execId:test', EXEC_ID, { stages: STAGES });
    setStateValue(project.root, 'commitSha', SHA_A);
    const result = await project.run(['local', 'state']);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const printed = JSON.parse(result.stdout);
    expect(printed).toEqual(JSON.parse(readFileSync(stateFile(project), 'utf8')));
    expect(printed.runId).toBe(runId);
    expect(printed.values).toEqual({ 'execId:test': EXEC_ID, commitSha: SHA_A });
    expect(Object.keys(printed)).toEqual(['runId', 'specDir', 'kitVersion', 'startedAt', 'values']);
  }, 60000);

  it('makes a stateful operation stop with `no run` until run-start has been called', async () => {
    const project = projectWithSpec();
    const before = await project.run(['local', 'ride-along', 'dev', 'dev']);
    expect(before.code).toBe(1);
    expect(before.stderr).toBe('STOP: no run (run local run-start)\n');
    expect(existsSync(runRootPath(project.root))).toBe(false);
    await project.run(['local', 'run-start', SPEC]);
    const after = await project.run(['local', 'ride-along', 'dev', 'dev']);
    expect(after.stderr).toBe('STOP: run file not found\n');
  }, 120000);

  it('prints only the documented fields and refuses a state file that is not valid', async () => {
    const project = projectWithSpec();
    const out = captureStdout();
    await runLocal(localCtx(project, 'run-start'), [join(project.root, SPEC)]);
    const path = stateFile(project);
    const good = JSON.parse(readFileSync(path, 'utf8'));
    // An extra field a hand edit added is never printed.
    writeFileSync(path, JSON.stringify({ ...good, extra: 'hand-written' }));
    chmodSync(path, 0o600);
    const before = out().length;
    await expect(runLocal(localCtx(project, 'state'), [])).resolves.toBe(0);
    const printed = out().slice(before);
    expect(printed).not.toContain('hand-written');
    expect(Object.keys(JSON.parse(printed))).toEqual(['runId', 'specDir', 'kitVersion', 'startedAt', 'values']);
    // A header field that is not what run-start writes is refused, not printed.
    for (const change of [{ kitVersion: 'abc' }, { startedAt: 'yesterday' }, { specDir: '../x y' }, { runId: 'nope' }]) {
      writeFileSync(path, JSON.stringify({ ...good, ...change }));
      chmodSync(path, 0o600);
      await expect(runLocal(localCtx(project, 'state'), [])).rejects.toMatchObject({
        message: 'run state is not valid', exitCode: 3
      });
    }
  }, 60000);

  it('refuses a state file with a value off the allowlist or a wider mode (exit 3)', async () => {
    const project = projectWithSpec();
    captureStdout();
    await runLocal(localCtx(project, 'run-start'), [join(project.root, SPEC)]);
    const path = stateFile(project);
    const good = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...good, values: { ACCOUNT_ID: '123456789012' } }));
    chmodSync(path, 0o600);
    await expect(runLocal(localCtx(project, 'state'), [])).rejects.toMatchObject({
      message: 'run state is not valid', exitCode: 3
    });
    writeFileSync(path, JSON.stringify(good));
    chmodSync(path, 0o644);
    await expect(runLocal(localCtx(project, 'state'), [])).rejects.toMatchObject({
      message: 'run state mode allows group or other access', exitCode: 3
    });
  }, 60000);
});
