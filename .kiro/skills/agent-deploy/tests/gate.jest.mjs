// Tests for task 3.2 (Requirements 9.1, 9.2, 5.7): `local gate` (`lib/gate.mjs`).
//
// NO TEST STARTS A REAL JEST. The "Jest" of every fixture package is a small script written at
// test time to `node_modules/jest/bin/jest.js` that prints fixed `Test Suites:` and `Tests:` lines
// (and `FAIL <path>` lines) and exits with a chosen code. The `lint` script of an npm fixture runs
// `node -e`. The Python fixture has one passing `test_ok.py`. Cases that need to see or control a
// command (`npm ci`, timeouts, process counts, a missing command) inject `ctx.gateExec`, a fake
// `execFile` that records each call and never starts `npm test`, `npx`, or a real Jest.
//
// Fixture packages live in the temporary project, so no test reads this repository's packages,
// the real ~/.kiro, ~/.aws, or a Stage file of this repository.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeProject } from './helpers/project.mjs';
import {
  FAIL_LINES_MAX, GATE_STEP_TIMEOUT_MS, LINT_TAIL_LINES, PS_TIMEOUT_MS, countJestProcesses, parseJestOutput, runGate
} from '../scripts/lib/gate.mjs';
import { acquireLock } from '../scripts/lib/lock.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';

function fcOptions(numRuns = 50) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

// The fixture "Jest". It records each call in calls.log, then prints and exits as behavior.json says.
// A re-run (`--testPathPatterns=<escaped path>`) takes its exit code from `behavior.rerun[<path>]`.
const FAKE_JEST = String.raw`'use strict';
const fs = require('node:fs');
const argv = process.argv.slice(2);
const behavior = JSON.parse(fs.readFileSync('behavior.json', 'utf8'));
fs.appendFileSync('calls.log', JSON.stringify({ argv, seed: process.env.FC_SEED || null, nodeEnv: process.env.NODE_ENV || null, deployEnv: process.env.DEPLOY_ENVIRONMENT || null }) + '\n');
const flag = argv.find((a) => a.startsWith('--testPathPatterns='));
let spec = behavior;
if (flag) {
  const file = flag.slice('--testPathPatterns='.length).replace(/\\(.)/g, '$1');
  const exit = (behavior.rerun || {})[file];
  spec = { exit: exit === undefined ? 0 : exit, fail: exit ? [file] : [] };
}
const finish = () => {
  const out = [];
  for (const f of spec.fail || []) out.push('FAIL ' + f);
  out.push('Test Suites: ' + (spec.exit ? '1 failed, 1 total' : '1 passed, 1 total'));
  out.push('Tests:       ' + (spec.exit ? '1 failed, 1 total' : '3 passed, 3 total'));
  process.stderr.write(out.join('\n') + '\n');
  process.exit(spec.exit || 0);
};
if (spec.sleepMs) setTimeout(finish, spec.sleepMs); else finish();
`;

const TEST_OK_PY = `import os
import unittest


class FixtureTest(unittest.TestCase):
    def test_ok(self):
        self.assertEqual(os.environ.get('PYTHONDONTWRITEBYTECODE'), '1')
        self.assertNotIn('AWS_PROFILE', os.environ)


if __name__ == '__main__':
    unittest.main()
`;

const TEST_FAIL_PY = `import unittest


class FixtureTest(unittest.TestCase):
    def test_fails(self):
        self.assertEqual(1, 2)
`;

const projects = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function newProject(manifest) {
  const project = makeProject({ manifest });
  projects.push(project);
  return project;
}

function npmEntry(path) {
  return { kind: 'npm', path };
}

// An npm fixture package with the fake Jest. `lint` is `ok` or `fail`. `behavior` goes to behavior.json.
function writeNpmPackage(project, rel, { lint = 'ok', behavior = {}, nodeModules = true } = {}) {
  const dir = join(project.root, rel);
  mkdirSync(dir, { recursive: true });
  const lintScript = lint === 'ok'
    ? 'node -e "process.exit(0)"'
    : 'node -e "console.error(\'lint problem\'); process.exit(1)"';
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', private: true, scripts: { lint: lintScript } }));
  writeFileSync(join(dir, 'behavior.json'), JSON.stringify({ exit: 0, fail: [], ...behavior }));
  if (nodeModules) {
    const bin = join(dir, 'node_modules', 'jest', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'jest.js'), FAKE_JEST);
  }
  return dir;
}

// A package that only has to exist (the injected exec never starts anything in it).
function writeStubPackage(project, rel, { nodeModules = true } = {}) {
  const dir = join(project.root, rel);
  mkdirSync(dir, { recursive: true });
  if (nodeModules) {
    mkdirSync(join(dir, 'node_modules', 'jest', 'bin'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'jest', 'bin', 'jest.js'), '');
  }
  return dir;
}

function writePythonPackage(project, rel, source = TEST_OK_PY) {
  const dir = join(project.root, rel);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'test_ok.py'), source);
  return dir;
}

function callsOf(dir) {
  try {
    return readFileSync(join(dir, 'calls.log'), 'utf8').split('\n').filter((entry) => entry !== '').map((entry) => JSON.parse(entry));
  } catch {
    return [];
  }
}

function gateCtx(project, extra = {}) {
  return {
    op: findOperation('local', 'gate'),
    projectRoot: project.root,
    manifest: loadManifest({ projectRoot: project.root }).manifest,
    // AWS_PROFILE stands for anything inherited that must not reach a child.
    gateEnv: { PATH: process.env.PATH, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8', AWS_PROFILE: 'leak' },
    ...extra
  };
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

// Process counts depend on what else runs on the machine, so they print as N here.
function normalize(lines) {
  return lines.map((entry) => entry.replace(/^(jest processes (?:before|after))=(?:\d+|unknown)$/, '$1=N'));
}

// A fake `execFile`. `handler(command, args, options)` returns `{ stdout, stderr, error }` or nothing.
// It records every call, and never runs anything.
function fakeExec(handler = () => undefined) {
  const calls = [];
  const exec = (command, args, options, callback) => {
    calls.push({ command, args, cwd: options.cwd, env: options.env, timeout: options.timeout });
    const answer = handler(command, args, options) ?? {};
    setImmediate(() => callback(answer.error ?? null, answer.stdout ?? '', answer.stderr ?? ''));
  };
  return { exec, calls };
}

function exitError(code) {
  return Object.assign(new Error('failed'), { code });
}

const TIMEOUT_ERROR = Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM', code: null });
const NOT_FOUND_ERROR = Object.assign(new Error('missing'), { code: 'ENOENT' });

function psAnswer(count) {
  return { stdout: `bash\n${Array.from({ length: count }, () => 'node ./node_modules/jest/bin/jest.js').join('\n')}\nps -eo args\n` };
}

// The commands a gate run may start: `ps`, `npm ci`, `npm run lint`, and the fake Jest by `node`.
function isAllowedCall(call) {
  if (call.command === 'ps') {
    return true;
  }
  if (call.command === 'npm') {
    return call.args.join(' ') === 'ci --include=dev --ignore-scripts' || call.args.join(' ') === 'run lint';
  }
  if (call.command === 'node') {
    return call.args[0] === '--experimental-vm-modules' && call.args[1] === './node_modules/jest/bin/jest.js';
  }
  return call.command === 'python3';
}

describe('registry entry (Requirement 19.3)', () => {
  it('holds the `local` lock and a 600 s tool timeout', () => {
    const entry = findOperation('local', 'gate');
    expect(entry.lock).toBe('local');
    expect(entry.timeoutMs).toBe(600000);
    expect(entry.args).toEqual(['packageOrAll', 'deployEnvironment']);
  });
});

describe('parseJestOutput and countJestProcesses', () => {
  it('reads the last summary lines and each FAIL path once, ignoring colour and timings', () => {
    const text = [
      '\u001b[31mFAIL\u001b[0m tests/a.test.js (1.2 s)',
      'FAIL tests/a.test.js',
      'FAIL   tests/sub/b.test.mjs',
      'Test Suites: 9 failed, 9 total',
      '\u001b[1mTest Suites:\u001b[22m 2 failed, 3 total',
      'Tests:       4 failed, 20 passed, 24 total'
    ].join('\n');
    const parsed = parseJestOutput(text);
    expect(parsed.failed).toEqual(['tests/a.test.js', 'tests/sub/b.test.mjs']);
    expect(parsed.suites).toBe('Test Suites: 2 failed, 3 total');
    expect(parsed.tests).toBe('Tests:       4 failed, 20 passed, 24 total');
  });

  it('returns nulls and no failures for output with no summary', () => {
    expect(parseJestOutput('Segmentation fault')).toEqual({ suites: null, tests: null, failed: [] });
  });

  it('counts the ps lines that contain jest', () => {
    expect(countJestProcesses('bash\nnode ./node_modules/jest/bin/jest.js\nnode jest-worker\nps -eo args\n')).toBe(2);
    expect(countJestProcesses('')).toBe(0);
  });

  it('Property: every FAIL path comes back once, in order', () => {
    const name = fc.array(fc.constantFrom(...'abcdefgh0123._-'.split('')), { minLength: 1, maxLength: 12 })
      .map((parts) => `tests/${parts.join('')}.test.js`);
    fc.assert(fc.property(fc.uniqueArray(name, { minLength: 0, maxLength: 10 }), (paths) => {
      const text = [...paths, ...paths].map((entry) => `FAIL ${entry}`).join('\n');
      return JSON.stringify(parseJestOutput(text).failed) === JSON.stringify(paths);
    }), fcOptions());
  });
});

describe('npm packages against the fixture Jest (Requirement 9.1)', () => {
  it('passes: lint, the fake Jest with NODE_ENV and DEPLOY_ENVIRONMENT, and the printed lines', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg');
    const io = capture();
    const code = await runGate(gateCtx(project), ['pkg', 'PROD']);
    expect(code).toBe(0);
    expect(normalize(io.out())).toEqual([
      'package pkg (npm)',
      'jest processes before=N',
      'lint exit=0',
      'Test Suites: 1 passed, 1 total',
      'Tests:       3 passed, 3 total',
      'jest exit=0',
      'jest processes after=N',
      'gate ok'
    ]);
    // Only the kit's own lines count: the test process may print its own Node warnings to stderr.
    expect(io.err().filter((entry) => /^(STOP|WARN): /.test(entry) && !entry.startsWith('WARN: jest processes grew'))).toEqual([]);
    const calls = callsOf(dir);
    expect(calls).toEqual([{ argv: [], seed: null, nodeEnv: 'test', deployEnv: 'PROD' }]);
  });

  it('skips `npm ci` when node_modules exists', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeNpmPackage(project, 'pkg');
    const io = capture();
    await runGate(gateCtx(project), ['pkg', 'TEST']);
    expect(io.out().some((entry) => entry.startsWith('npm ci'))).toBe(false);
  });

  it('a lint failure still runs Jest, prints the lint tail, and fails the gate', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg', { lint: 'fail' });
    const io = capture();
    const code = await runGate(gateCtx(project), ['pkg', 'TEST']);
    expect(code).toBe(1);
    const out = io.out();
    expect(out).toContain('lint exit=1');
    expect(out.some((entry) => entry.startsWith('lint> ') && entry.includes('lint problem'))).toBe(true);
    expect(out).toContain('jest exit=0');
    expect(callsOf(dir)).toHaveLength(1);
    expect(io.err()).toContain('STOP: gate failed pkg');
  });

  it('a Jest failure prints the FAIL path and jest exit=1, and a failure outside knownFlakes is not re-run', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/flaky.test.js', seed: 1 }] });
    const dir = writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: ['tests/b.test.js'] } });
    const io = capture();
    const code = await runGate(gateCtx(project), ['pkg', 'TEST']);
    expect(code).toBe(1);
    const out = io.out();
    expect(out).toContain('FAIL tests/b.test.js');
    expect(out).toContain('Test Suites: 1 failed, 1 total');
    expect(out).toContain('jest exit=1');
    expect(out.some((entry) => entry.startsWith('flake re-run'))).toBe(false);
    expect(callsOf(dir)).toHaveLength(1);
  });

  it('does not re-run when only some failing files are known flakes', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: 1 }] });
    const dir = writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: ['tests/a.test.js', 'tests/b.test.js'] } });
    const io = capture();
    expect(await runGate(gateCtx(project), ['pkg', 'TEST'])).toBe(1);
    expect(io.out().some((entry) => entry.startsWith('flake re-run'))).toBe(false);
    expect(callsOf(dir)).toHaveLength(1);
  });

  it('does not re-run a crash with no FAIL line', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: 1 }] });
    const dir = writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: [] } });
    capture();
    expect(await runGate(gateCtx(project), ['pkg', 'TEST'])).toBe(1);
    expect(callsOf(dir)).toHaveLength(1);
  });

  it('re-runs a known flake alone with its seed: `flake re-run <file>: pass`', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: -1585084864 }] });
    const dir = writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: ['tests/a.test.js'], rerun: { 'tests/a.test.js': 0 } } });
    const io = capture();
    const code = await runGate(gateCtx(project), ['pkg', 'TEST']);
    const out = io.out();
    expect(out).toContain('flake re-run pkg/tests/a.test.js: pass');
    expect(out.indexOf('jest exit=1')).toBeLessThan(out.indexOf('flake re-run pkg/tests/a.test.js: pass'));
    const calls = callsOf(dir);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({
      argv: ['--testPathPatterns=tests/a\\.test\\.js'], seed: '-1585084864', nodeEnv: 'test', deployEnv: 'TEST'
    });
    // The re-run is information: the first run failed, and the Build stage would fail on it.
    expect(code).toBe(1);
  });

  it('prints `flake re-run <file>: fail` when the re-run fails', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: 7 }] });
    writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: ['tests/a.test.js'], rerun: { 'tests/a.test.js': 1 } } });
    const io = capture();
    expect(await runGate(gateCtx(project), ['pkg', 'TEST'])).toBe(1);
    expect(io.out()).toContain('flake re-run pkg/tests/a.test.js: fail');
  });

  it('a Jest run that exceeds the step timeout prints `jest exit=timeout` and is not re-run', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: 7 }] });
    const dir = writeNpmPackage(project, 'pkg', { behavior: { exit: 1, fail: ['tests/a.test.js'], sleepMs: 20000 } });
    const io = capture();
    const code = await runGate(gateCtx(project, { gateTimeoutMs: 1500 }), ['pkg', 'TEST']);
    expect(code).toBe(1);
    expect(io.out()).toContain('jest exit=timeout');
    expect(io.out().some((entry) => entry.startsWith('flake re-run'))).toBe(false);
    expect(callsOf(dir)).toHaveLength(1);
  }, 30000);
});

describe('python-unittest packages (Requirement 9.1)', () => {
  it('runs `python3 -m unittest discover` from the project root without bytecode or inherited variables', async () => {
    const project = newProject({ gate: { packages: [{ kind: 'python-unittest', path: 'py', pattern: 'test_*.py' }] } });
    writePythonPackage(project, 'py');
    const io = capture();
    const code = await runGate(gateCtx(project), ['py', 'TEST']);
    expect(io.err().filter((entry) => /^(STOP|WARN): /.test(entry))).toEqual([]);
    expect(code).toBe(0);
    const out = io.out();
    expect(out[0]).toBe('package py (python-unittest)');
    expect(out[1]).toMatch(/^Ran 1 test in /);
    expect(out.slice(2)).toEqual(['OK', 'unittest exit=0', 'gate ok']);
  });

  it('a failing test prints FAILED and unittest exit=1', async () => {
    const project = newProject({ gate: { packages: [{ kind: 'python-unittest', path: 'py', pattern: 'test_*.py' }] } });
    writePythonPackage(project, 'py', TEST_FAIL_PY);
    const io = capture();
    expect(await runGate(gateCtx(project), ['py', 'TEST'])).toBe(1);
    expect(io.out().some((entry) => /^FAILED \(failures=1\)/.test(entry))).toBe(true);
    expect(io.out()).toContain('unittest exit=1');
    expect(io.err()).toContain('STOP: gate failed py');
  });

  it('builds the command from the entry (argument array, project root, bytecode off)', async () => {
    const project = newProject({ gate: { packages: [{ kind: 'python-unittest', path: 'py', pattern: 'test_*.py' }] } });
    writePythonPackage(project, 'py');
    const { exec, calls } = fakeExec();
    capture();
    await runGate(gateCtx(project, { gateExec: exec }), ['py', 'TEST']);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('python3');
    expect(calls[0].args).toEqual(['-m', 'unittest', 'discover', '-s', 'py', '-p', 'test_*.py']);
    expect(calls[0].cwd).toBe(project.root);
    expect(calls[0].timeout).toBe(GATE_STEP_TIMEOUT_MS);
    expect(calls[0].env.PYTHONDONTWRITEBYTECODE).toBe('1');
  });
});

describe('`all` and package selection', () => {
  it('runs every package in Manifest order, and keeps going after a failure', async () => {
    const project = newProject({
      gate: {
        packages: [
          { kind: 'python-unittest', path: 'py', pattern: 'test_*.py' },
          npmEntry('pkg-b'),
          npmEntry('pkg-a')
        ]
      }
    });
    writePythonPackage(project, 'py');
    writeNpmPackage(project, 'pkg-b', { behavior: { exit: 1, fail: ['tests/x.test.js'] } });
    writeNpmPackage(project, 'pkg-a');
    const io = capture();
    const code = await runGate(gateCtx(project), ['all', 'TEST']);
    expect(code).toBe(1);
    const out = io.out();
    const headers = out.filter((entry) => entry.startsWith('package '));
    expect(headers).toEqual(['package py (python-unittest)', 'package pkg-b (npm)', 'package pkg-a (npm)']);
    expect(out.filter((entry) => entry === 'jest exit=0')).toHaveLength(1);
    expect(io.err()).toEqual(expect.arrayContaining(['STOP: gate failed pkg-b']));
    expect(io.err()).not.toContain('STOP: gate failed pkg-a');
    expect(out).not.toContain('gate ok');
  });

  it('refuses an environment the Manifest does not list, and a package it does not list, starting nothing', async () => {
    const project = newProject({ gate: { environments: ['TEST'], packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    const { exec, calls } = fakeExec();
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'PROD'])).toBe(2);
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['other', 'TEST'])).toBe(2);
    expect(io.out()).toEqual([
      'refused: environment is not in gate.environments',
      'refused: package is not in gate.packages'
    ]);
    expect(calls).toEqual([]);
  });
});

describe('commands, environment, timeouts, and counts (injected exec)', () => {
  it('runs `npm ci --include=dev --ignore-scripts` only when node_modules is missing, then lint, then the Jest binary', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeStubPackage(project, 'pkg', { nodeModules: false });
    const { exec, calls } = fakeExec((command, args) => {
      if (command === 'npm' && args[0] === 'ci') {
        mkdirSync(join(dir, 'node_modules', 'jest', 'bin'), { recursive: true });
        writeFileSync(join(dir, 'node_modules', 'jest', 'bin', 'jest.js'), '');
      }
      return command === 'ps' ? psAnswer(0) : undefined;
    });
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(0);
    expect(calls.filter((call) => call.command !== 'ps').map((call) => `${call.command} ${call.args.join(' ')}`)).toEqual([
      'npm ci --include=dev --ignore-scripts',
      'npm run lint',
      'node --experimental-vm-modules ./node_modules/jest/bin/jest.js'
    ]);
    expect(io.out()).toContain('npm ci exit=0');
    expect(calls.every(isAllowedCall)).toBe(true);
  });

  it('stops the package when `npm ci` fails', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg', { nodeModules: false });
    const { exec, calls } = fakeExec((command, args) => (command === 'npm' && args[0] === 'ci' ? { error: exitError(1) } : psAnswer(0)));
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(1);
    expect(io.out()).toContain('npm ci exit=1');
    expect(io.err()).toContain('STOP: npm ci failed in pkg');
    expect(calls.some((call) => call.args.join(' ') === 'run lint')).toBe(false);
  });

  it('gives every child a clean environment, 300 s timeouts (10 s for ps), and the right variables', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeStubPackage(project, 'pkg');
    const { exec, calls } = fakeExec();
    capture();
    await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'PROD']);
    const byStep = Object.fromEntries(calls.map((call) => [`${call.command} ${call.args.join(' ')}`, call]));
    const lint = byStep['npm run lint'];
    const jestStep = byStep['node --experimental-vm-modules ./node_modules/jest/bin/jest.js'];
    expect(Object.keys(lint.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'TMPDIR']);
    expect(Object.keys(jestStep.env).sort()).toEqual(['DEPLOY_ENVIRONMENT', 'HOME', 'LANG', 'NODE_ENV', 'PATH', 'TMPDIR']);
    expect(jestStep.env.NODE_ENV).toBe('test');
    expect(jestStep.env.DEPLOY_ENVIRONMENT).toBe('PROD');
    expect(JSON.stringify(calls.map((call) => call.env))).not.toContain('leak');
    expect(lint.cwd).toBe(realpathSync(dir));
    expect(jestStep.cwd).toBe(realpathSync(dir));
    expect(lint.timeout).toBe(300000);
    expect(jestStep.timeout).toBe(300000);
    expect(calls.filter((call) => call.command === 'ps').map((call) => call.timeout)).toEqual([PS_TIMEOUT_MS, PS_TIMEOUT_MS]);
    expect(calls.filter((call) => call.command === 'ps').map((call) => call.args)).toEqual([['-eo', 'args'], ['-eo', 'args']]);
  });

  it('never starts `npm test`, `npm run test`, or `npx`', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg-a'), npmEntry('pkg-b'), { kind: 'python-unittest', path: 'py', pattern: 'test_*.py' }] } });
    writeStubPackage(project, 'pkg-a');
    writeStubPackage(project, 'pkg-b', { nodeModules: false });
    writePythonPackage(project, 'py');
    const { exec, calls } = fakeExec((command, args) => {
      if (command === 'npm' && args[0] === 'ci') {
        mkdirSync(join(project.root, 'pkg-b', 'node_modules', 'jest', 'bin'), { recursive: true });
        writeFileSync(join(project.root, 'pkg-b', 'node_modules', 'jest', 'bin', 'jest.js'), '');
      }
      return undefined;
    });
    capture();
    await runGate(gateCtx(project, { gateExec: exec }), ['all', 'TEST']);
    expect(calls.length).toBeGreaterThan(6);
    expect(calls.every(isAllowedCall)).toBe(true);
  });

  it('reports Jest processes before and after, and warns when the count grew', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    let psCalls = 0;
    const { exec } = fakeExec((command) => {
      if (command !== 'ps') {
        return undefined;
      }
      psCalls += 1;
      return psAnswer(psCalls === 1 ? 2 : 3);
    });
    const io = capture();
    await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST']);
    expect(io.out()).toContain('jest processes before=2');
    expect(io.out()).toContain('jest processes after=3');
    expect(io.err()).toContain('WARN: jest processes grew (2 to 3)');
  });

  it('prints `unknown` when ps fails', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    const { exec } = fakeExec((command) => (command === 'ps' ? { error: exitError(1) } : undefined));
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(0);
    expect(io.out()).toContain('jest processes before=unknown');
    expect(io.out()).toContain('jest processes after=unknown');
    expect(io.err().filter((entry) => /^(STOP|WARN): /.test(entry))).toEqual([]);
  });

  it('prints `jest exit=timeout` for a timed-out Jest, and `lint exit=timeout` for a timed-out lint', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] }, knownFlakes: [{ file: 'pkg/tests/a.test.js', seed: 1 }] });
    writeStubPackage(project, 'pkg');
    const { exec, calls } = fakeExec((command, args) => {
      if (command === 'npm' && args[0] === 'run') {
        return { error: TIMEOUT_ERROR };
      }
      return command === 'node' ? { error: TIMEOUT_ERROR, stderr: 'FAIL tests/a.test.js\n' } : undefined;
    });
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(1);
    expect(io.out()).toContain('lint exit=timeout');
    expect(io.out()).toContain('jest exit=timeout');
    expect(calls.filter((call) => call.command === 'node')).toHaveLength(1);
  });

  it('stops with exit 3 when a needed command is not installed', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    const { exec } = fakeExec((command) => (command === 'npm' ? { error: NOT_FOUND_ERROR } : undefined));
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(3);
    expect(io.err()).toEqual(['STOP: npm not found']);
  });

  it('stops the package when the Jest binary is missing from an existing node_modules', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeStubPackage(project, 'pkg', { nodeModules: false });
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    const { exec, calls } = fakeExec();
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST'])).toBe(1);
    expect(io.err()).toContain('STOP: jest binary not found in pkg');
    expect(calls.some((call) => call.command === 'node')).toBe(false);
  });

  it('stops when the package folder is missing, or a link leaves the project', async () => {
    const project = newProject({ gate: { packages: [npmEntry('missing'), npmEntry('escape')] } });
    symlinkSync(dirname(project.root), join(project.root, 'escape'), 'dir');
    const { exec, calls } = fakeExec();
    const io = capture();
    expect(await runGate(gateCtx(project, { gateExec: exec }), ['all', 'TEST'])).toBe(1);
    expect(io.err()).toEqual(['STOP: package missing not found', 'STOP: package escape not found', 'STOP: gate failed missing', 'STOP: gate failed escape']);
    expect(calls).toEqual([]);
  });

  it('caps the FAIL and lint lines it prints', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    const failLines = Array.from({ length: FAIL_LINES_MAX + 5 }, (_, index) => `FAIL tests/f${index}.test.js`).join('\n');
    const lintLines = Array.from({ length: LINT_TAIL_LINES + 10 }, (_, index) => `problem ${index}`).join('\n');
    const { exec } = fakeExec((command, args) => {
      if (command === 'npm' && args[0] === 'run') {
        return { error: exitError(1), stderr: lintLines };
      }
      return command === 'node' ? { error: exitError(1), stderr: failLines } : undefined;
    });
    const io = capture();
    await runGate(gateCtx(project, { gateExec: exec }), ['pkg', 'TEST']);
    const out = io.out();
    expect(out.filter((entry) => entry.startsWith('FAIL tests/'))).toHaveLength(FAIL_LINES_MAX);
    expect(out).toContain('FAIL (5 more)');
    expect(out.filter((entry) => entry.startsWith('lint> '))).toHaveLength(LINT_TAIL_LINES);
    expect(out).toContain(`lint> problem ${LINT_TAIL_LINES + 9}`);
  });

  it('Property: the re-run pattern matches exactly the failing file, with the entry\'s seed', () => {
    const name = fc.array(fc.constantFrom(...'abcdefgh0123._-'.split('')), { minLength: 1, maxLength: 12 })
      .map((parts) => `tests/${parts.join('')}.test.js`);
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    writeStubPackage(project, 'pkg');
    return fc.assert(fc.asyncProperty(name, fc.integer({ min: -2147483648, max: 2147483647 }), async (path, seed) => {
      // The first `node` call is the Jest run; it fails on the known flake.
      const { exec, calls } = fakeExec((command) => (command === 'node' && calls.filter((call) => call.command === 'node').length === 1
        ? { error: exitError(1), stderr: `FAIL ${path}\n` }
        : undefined));
      jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      const ctx = {
        op: findOperation('local', 'gate'),
        projectRoot: project.root,
        manifest: {
          gate: { environments: ['TEST', 'PROD'], packages: [npmEntry('pkg')] },
          knownFlakes: [{ file: `pkg/${path}`, seed }]
        },
        gateEnv: { PATH: process.env.PATH, HOME: project.home },
        gateExec: exec
      };
      await runGate(ctx, ['pkg', 'TEST']);
      jest.restoreAllMocks();
      const reruns = calls.filter((call) => call.command === 'node');
      if (reruns.length !== 2) {
        return false;
      }
      const flag = reruns[1].args.find((entry) => entry.startsWith('--testPathPatterns='));
      const pattern = flag.slice('--testPathPatterns='.length);
      // Anchored, the pattern matches the file and not the same name with a dot changed (an unescaped dot would).
      const altered = path.replace('.', 'X');
      return new RegExp(`^${pattern}$`).test(path)
        && !new RegExp(`^${pattern}$`).test(altered)
        && reruns[1].env.FC_SEED === String(seed);
    }), fcOptions());
  }, 60000);
});

describe('through the Shim (lock, arguments, clean environment)', () => {
  it('runs `local gate` end to end on fixture packages', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg');
    const result = await project.run(['local', 'gate', 'pkg', 'TEST']);
    expect(result.code).toBe(0);
    expect(normalize(result.stdout.split('\n').filter((entry) => entry !== ''))).toEqual([
      'package pkg (npm)',
      'jest processes before=N',
      'lint exit=0',
      'Test Suites: 1 passed, 1 total',
      'Tests:       3 passed, 3 total',
      'jest exit=0',
      'jest processes after=N',
      'gate ok'
    ]);
    expect(callsOf(dir)).toEqual([{ argv: [], seed: null, nodeEnv: 'test', deployEnv: 'TEST' }]);
  }, 60000);

  it('prints `STOP: busy local` and runs nothing while another gate holds the lock', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg');
    const lock = acquireLock(project.root, 'local', 'local gate');
    try {
      const result = await project.run(['local', 'gate', 'pkg', 'TEST']);
      expect(result.code).toBe(1);
      expect(result.stderr).toBe('STOP: busy local\n');
      expect(callsOf(dir)).toEqual([]);
    } finally {
      lock.release();
    }
    const after = await project.run(['local', 'gate', 'pkg', 'TEST']);
    expect(after.code).toBe(0);
  }, 60000);

  it('refuses an unknown package and an environment other than TEST or PROD with exit 2', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg');
    const unknown = await project.run(['local', 'gate', 'nope', 'TEST']);
    const badEnvironment = await project.run(['local', 'gate', 'pkg', 'STAGING']);
    expect(unknown.code).toBe(2);
    expect(unknown.stdout).toContain('refused: argument 1');
    expect(badEnvironment.code).toBe(2);
    expect(badEnvironment.stdout).toContain('refused: argument 2');
    expect(callsOf(dir)).toEqual([]);
  }, 60000);

  it('does not pass inherited variables to the fixture Jest', async () => {
    const project = newProject({ gate: { packages: [npmEntry('pkg')] } });
    const dir = writeNpmPackage(project, 'pkg');
    const result = await new Promise((done) => {
      execFile(project.shim, ['local', 'gate', 'pkg', 'TEST'], {
        cwd: project.root,
        env: {
          PATH: process.env.PATH, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8', AWS_PROFILE: 'leak', AWS_SECRET_ACCESS_KEY: 'leak'
        },
        timeout: 30000
      }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr }));
    });
    expect(result.code).toBe(0);
    expect(callsOf(dir)).toHaveLength(1);
    expect(result.stdout + result.stderr).not.toContain('leak');
  }, 60000);
});
