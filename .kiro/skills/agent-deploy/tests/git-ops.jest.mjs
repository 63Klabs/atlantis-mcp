// Tests for task 3.1 (Requirements 9.3, 9.4, 9.5, 9.6): `lib/git.mjs` (the wrapper and its refused
// verbs), `lib/runfile.mjs` (the `rideAlong` globs), `local refs`, `local ride-along`, and
// `<stage> prepush`.
//
// Every test works on a temporary repository with a local identity and local bare remotes
// (`origin` is the push remote, `github` stands for a `neverTouchRemotes` remote and must stay
// empty). The `git` the kit runs is the logging fake in tests/fakes, which records each argv and
// then runs the real git. The test's own setup runs git directly, outside the kit. The AWS layer
// is the real `aws.mjs` against the fake `aws` (the idle check of `prepush`). No test touches this
// repository's remotes, a Stage file of this repository, or real AWS.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { createAws } from '../scripts/lib/aws.mjs';
import { GitCallError, GitRefusedError, checkGitArgs, createGit, revParseVerify } from '../scripts/lib/git.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { StateError, getStateValue, startRun } from '../scripts/lib/state.mjs';
import { globToRegExp, outsideRideAlong, rideAlongStopTexts, readRunFile } from '../scripts/lib/runfile.mjs';
import { run as runCore } from '../scripts/modules/core.mjs';
import { run as runLocal } from '../scripts/modules/local.mjs';

function fcOptions(numRuns = 50) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const SPEC_DIR = '.kiro/specs/0-0-8-example';
const EXEC_ID = '11111111-1111-1111-1111-111111111111';
const TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const TABLE = loadNamingTable();
const FORBIDDEN_VERBS = ['push', 'rebase', 'reset', 'stash'];

const projects = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

// The test's own git, for setting up temporary repositories (never the kit's).
function sh(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function commitFile(cwd, file, text = 'content\n', message = 'change') {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, ['add', '--', file]);
  sh(cwd, ['commit', '-q', '-m', message]);
  return sh(cwd, ['rev-parse', 'HEAD']);
}

// A project whose `origin` and `github` remotes are local bare repositories. `dev`, `test`, and
// `beta` are level with `origin` at the initial commit. `github` holds nothing.
function makeRepos(overrides) {
  const project = makeProject(overrides);
  projects.push(project);
  const origin = join(project.tmp, 'origin.git');
  const github = join(project.tmp, 'github.git');
  sh(project.tmp, ['init', '--bare', '-q', '-b', 'dev', origin]);
  sh(project.tmp, ['init', '--bare', '-q', '-b', 'dev', github]);
  sh(project.root, ['remote', 'add', 'origin', origin]);
  sh(project.root, ['remote', 'add', 'github', github]);
  sh(project.root, ['branch', 'test']);
  sh(project.root, ['branch', 'beta']);
  sh(project.root, ['push', '-q', 'origin', 'dev', 'test', 'beta']);
  return { project, origin, github };
}

// A second clone of `origin`, for commits another person pushed.
function otherClone(repos) {
  const dir = join(repos.project.tmp, 'other');
  sh(repos.project.tmp, ['clone', '-q', repos.origin, dir]);
  sh(dir, ['config', 'user.name', 'Other Dev']);
  sh(dir, ['config', 'user.email', 'other@example.invalid']);
  sh(dir, ['config', 'commit.gpgsign', 'false']);
  return dir;
}

function writeRunFile(project, rideAlong = ['docs/**']) {
  mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
  writeFileSync(join(project.root, SPEC_DIR, 'agent-run.json'), JSON.stringify({ policy: '@1', commitPrefix: 'x:', rideAlong }));
}

function withRun(project, rideAlong) {
  writeRunFile(project, rideAlong);
  startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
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
  return { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp') };
}

function localCtx(project, name, extra = {}) {
  return {
    op: findOperation('local', name),
    projectRoot: project.root,
    manifest: loadManifest({ projectRoot: project.root }).manifest,
    gitEnv: gitEnv(project),
    ...extra
  };
}

function stageCtx(project, stageName = 'test') {
  const operation = findOperation('stage', 'prepush');
  return {
    op: operation,
    stageName,
    projectRoot: project.root,
    manifest: loadManifest({ projectRoot: project.root }).manifest,
    gitEnv: gitEnv(project),
    naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: { ...IDS, S: stageName } }),
    aws: createAws({
      operation,
      profile: 'fake-test-profile',
      region: 'us-east-1',
      env: { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' },
      sleep: async () => {}
    }),
    sleep: async () => {},
    now: () => 1797416100000
  };
}

function idleFixture(project, status = 'Succeeded') {
  project.writeFixture('codepipeline.list-pipeline-executions.json', JSON.stringify([[EXEC_ID, status, '2026-12-16T10:15:00+00:00']]));
}

// Every argv the kit's git ran (the fake `git` logs them), as one string each.
function gitCalls(project) {
  return project.gitLog().map((entry) => entry.argv.join(' '));
}

describe('checkGitArgs (Requirement 9.6)', () => {
  const options = { pushRemote: 'origin', neverTouchRemotes: ['github'] };
  const refusal = (args, opts = options) => {
    try {
      checkGitArgs(args, opts);
    } catch (error) {
      return error;
    }
    return null;
  };

  it.each(FORBIDDEN_VERBS)('refuses `git %s`', (verb) => {
    const error = refusal([verb, 'origin', 'dev']);
    expect(error).toBeInstanceOf(GitRefusedError);
    expect(error.stopText).toBe(`git ${verb} is not allowed`);
    expect(error.exitCode).toBe(3);
  });

  it.each([
    [['commit', '--amend', '-m', 'x']],
    [['commit', '--amend']],
    [['commit', '--am']],
    [['commit', '-F', 'msg.txt', '--amend']],
    [['commit', '--amend=x']]
  ])('refuses `commit --amend` and its abbreviations: %j', (args) => {
    expect(refusal(args).stopText).toBe('git commit --amend is not allowed');
  });

  it('allows `commit -F <file>` and a file named like the option after `--`', () => {
    expect(refusal(['commit', '-q', '-F', 'msg.txt'])).toBeNull();
    expect(refusal(['commit', '-q', '-F', 'msg.txt', '--', '--amend'])).toBeNull();
  });

  it.each([
    [['-c', 'core.sshCommand=x', 'rev-parse', 'HEAD']],
    [['-C', '/tmp', 'rev-parse', 'HEAD']],
    [['remote', 'add', 'x', 'y']],
    [['config', 'user.name', 'x']],
    [['pull']],
    [['clone', 'x']],
    [['ls-remote', 'origin']],
    [['filter-branch']],
    [[]],
    [['rev-parse', 'a\0b']]
  ])('refuses a verb that is not on the allowlist, and bad shapes: %j', (args) => {
    expect(refusal(args)).toBeInstanceOf(GitRefusedError);
  });

  it('never repeats an unknown verb that is not plain text', () => {
    expect(refusal(['x; touch /tmp/marker']).stopText).toBe('git <invalid> is not allowed');
  });

  it.each([
    [['rev-parse', 'github/main']],
    [['rev-parse', 'refs/remotes/github/main']],
    [['rev-list', '--count', 'origin/dev..github/dev']],
    [['rev-list', '--remotes=github/*']],
    [['diff', '--name-only', 'github', 'HEAD']],
    [['fetch', 'github']],
    [['fetch', '+refs/heads/*:refs/remotes/github/*']]
  ])('refuses any argument that names a neverTouchRemotes remote: %j', (args) => {
    expect(refusal(args).stopText).toMatch(/remote that must not be touched|fetch may name only/);
  });

  it('lets `fetch` name only the push remote', () => {
    expect(refusal(['fetch', 'origin'])).toBeNull();
    expect(refusal(['fetch', '--quiet', 'origin'])).toBeNull();
    for (const args of [['fetch'], ['fetch', '--quiet'], ['fetch', 'origin', 'upstream'], ['fetch', '--all'], ['fetch', '--quiet', '--quiet', 'origin']]) {
      expect(refusal(args).stopText).toBe('git fetch may name only the push remote');
    }
    expect(refusal(['fetch', 'origin'], { neverTouchRemotes: [] }).stopText).toBe('git fetch may name only the push remote');
  });

  it('allows the read verbs the operations use', () => {
    for (const args of [
      ['rev-parse', '--abbrev-ref', 'HEAD'], ['rev-list', '--count', 'a..b'], ['merge-base', '--is-ancestor', 'a', 'b'],
      ['diff', '--name-only', '-z', 'a', 'b', '--'], ['write-tree'], ['check-ignore', '-q', '--', '.agent-run/']
    ]) {
      expect(refusal(args)).toBeNull();
    }
  });

  it('property: the four named verbs are refused whatever follows, and any other verb outside the allowlist too', () => {
    fc.assert(
      fc.property(fc.constantFrom(...FORBIDDEN_VERBS), fc.array(fc.string({ maxLength: 20 }).filter((text) => !text.includes('\0')), { maxLength: 5 }), (verb, rest) => {
        const error = refusal([verb, ...rest]);
        return error instanceof GitRefusedError && error.stopText === `git ${verb} is not allowed`;
      }),
      fcOptions()
    );
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }).filter((text) => !/^(rev-parse|rev-list|diff|fetch|merge-base|log|status|ls-files|check-ignore|write-tree|commit)$/.test(text) && !text.includes('\0')), (verb) => (
        refusal([verb]) instanceof GitRefusedError
      )),
      fcOptions()
    );
  });
});

describe('createGit against a real temporary repository', () => {
  it('answers the branch, commits, counts, ancestry, and changed paths, and keeps a path with a newline whole', async () => {
    const { project } = makeRepos();
    const git = createGit({ cwd: project.root, pushRemote: 'origin', neverTouchRemotes: ['github'], env: gitEnv(project) });
    const base = sh(project.root, ['rev-parse', 'HEAD']);
    const head = commitFile(project.root, 'docs/odd\nname.md');
    commitFile(project.root, 'docs/second file.md', 'x\n', 'second');
    const tip = sh(project.root, ['rev-parse', 'HEAD']);

    await expect(git.currentBranch()).resolves.toBe('dev');
    await expect(git.resolveCommit('HEAD')).resolves.toBe(tip);
    await expect(git.resolveCommit('no-such-ref')).resolves.toBeNull();
    await expect(git.localBranchSha('dev')).resolves.toBe(tip);
    await expect(git.remoteBranchSha('origin', 'dev')).resolves.toBe(base);
    await expect(git.remoteBranchSha('origin', 'missing')).resolves.toBeNull();
    await expect(git.countBetween(base, tip)).resolves.toBe(2);
    await expect(git.countBetween(tip, base)).resolves.toBe(0);
    await expect(git.isAncestor(base, tip)).resolves.toBe(true);
    await expect(git.isAncestor(tip, base)).resolves.toBe(false);
    await expect(git.changedPaths(base, head)).resolves.toEqual(['docs/odd\nname.md']);
    await expect(git.changedPaths(base, tip)).resolves.toEqual(['docs/odd\nname.md', 'docs/second file.md']);
  }, 60000);

  it('refuses a ref that starts with a dash, and a bad SHA, before any git call', async () => {
    const { project } = makeRepos();
    const git = createGit({ cwd: project.root, pushRemote: 'origin', env: gitEnv(project) });
    await expect(git.resolveCommit('--output=/tmp/x')).rejects.toBeInstanceOf(GitRefusedError);
    await expect(git.countBetween('abc', 'def')).rejects.toBeInstanceOf(GitRefusedError);
    expect(project.gitLog()).toEqual([]);
  });

  it('reports a failed call as `git <verb> failed`, with no git message', async () => {
    const { project } = makeRepos();
    sh(project.root, ['remote', 'set-url', 'origin', join(project.tmp, 'not-there.git')]);
    const git = createGit({ cwd: project.root, pushRemote: 'origin', env: gitEnv(project) });
    const error = await git.fetchPushRemote().then(() => null, (caught) => caught);
    expect(error).toBeInstanceOf(GitCallError);
    expect(error.stopText).toBe('git fetch failed');
    expect(error.exitCode).toBe(3);
    expect(error.message).not.toContain('not-there');
  }, 60000);

  it('reports a timeout as `git <verb> timeout`, and a missing binary as `git not found`', async () => {
    const timeoutError = Object.assign(new Error('x'), { killed: true, signal: 'SIGTERM', code: null });
    const git = createGit({ cwd: '/', env: {}, execFileFn: (cmd, args, opts, cb) => cb(timeoutError, '') });
    await expect(git.run(['rev-parse', 'HEAD'])).rejects.toMatchObject({ stopText: 'git rev-parse timeout' });
    const missing = createGit({ cwd: '/', env: {}, execFileFn: (cmd, args, opts, cb) => cb(Object.assign(new Error('x'), { code: 'ENOENT' }), '') });
    await expect(missing.run(['rev-parse', 'HEAD'])).rejects.toMatchObject({ stopText: 'git not found' });
  });

  it('starts git with an argument array, a timeout, and a small environment', async () => {
    const calls = [];
    const git = createGit({
      cwd: '/work',
      env: { PATH: '/bin', HOME: '/home/x', AWS_PROFILE: 'leak', GITHUB_TOKEN: 'leak' },
      execFileFn: (cmd, args, opts, cb) => {
        calls.push({ cmd, args, opts });
        cb(null, 'out');
      }
    });
    await git.run(['rev-parse', 'HEAD']);
    expect(calls[0].cmd).toBe('git');
    expect(calls[0].args).toEqual(['rev-parse', 'HEAD']);
    expect(calls[0].opts.timeout).toBe(30000);
    expect(Object.keys(calls[0].opts.env).sort()).toEqual(['GIT_OPTIONAL_LOCKS', 'GIT_TERMINAL_PROMPT', 'HOME', 'LC_ALL', 'PATH']);
  });

  it('keeps `revParseVerify` working for the `ref` argument type', () => {
    const { project } = makeRepos();
    expect(revParseVerify('dev', { cwd: project.root })).toBe(true);
    expect(revParseVerify('no-such-ref', { cwd: project.root })).toBe(false);
  });
});

describe('rideAlong globs (design.md Section 13)', () => {
  it('matches `*` within a segment and `**` across segments, anchored', () => {
    expect(globToRegExp('docs/*.md').test('docs/a.md')).toBe(true);
    expect(globToRegExp('docs/*.md').test('docs/sub/a.md')).toBe(false);
    expect(globToRegExp('docs/**').test('docs/a/b/c.md')).toBe(true);
    expect(globToRegExp('docs/**').test('docsx/a.md')).toBe(false);
    expect(globToRegExp('**/AGENT-DEPLOY.md').test('AGENT-DEPLOY.md')).toBe(true);
    expect(globToRegExp('**/AGENT-DEPLOY.md').test('a/b/AGENT-DEPLOY.md')).toBe(true);
    expect(globToRegExp('**/AGENT-DEPLOY.md').test('a/NOT-AGENT-DEPLOY.md')).toBe(false);
    expect(globToRegExp('.gitignore').test('.gitignore')).toBe(true);
    expect(globToRegExp('.gitignore').test('xgitignore')).toBe(false);
    expect(globToRegExp('CHANGELOG.md').test('CHANGELOG.md.bak')).toBe(false);
  });

  it('treats every other character literally', () => {
    expect(globToRegExp('a+b.md').test('a+b.md')).toBe(true);
    expect(globToRegExp('a+b.md').test('aab.md')).toBe(false);
    expect(globToRegExp('v1.0').test('v1x0')).toBe(false);
  });

  it.each([
    [''], ['/abs/**'], ['../x'], ['a/../b'], ['a b'], ['a;b'], ['$(x)'], ['a\\b'], ['a?b'], ['[a]'], ['*'.repeat(9)], ['a'.repeat(201)], [42], [null]
  ])('refuses the glob %j', (glob) => {
    expect(() => globToRegExp(glob)).toThrow(RangeError);
  });

  it('returns the paths outside every glob, in order', () => {
    expect(outsideRideAlong(['docs/a.md', 'src/b.js', 'CHANGELOG.md', 'x/y.js'], ['docs/**', 'CHANGELOG.md'])).toEqual(['src/b.js', 'x/y.js']);
    expect(outsideRideAlong(['a'], [])).toEqual(['a']);
  });

  it('limits the STOP lines to 50 and masks non-printable characters in a path', () => {
    const many = Array.from({ length: 53 }, (unused, index) => `src/f${index}.js`);
    const texts = rideAlongStopTexts(many);
    expect(texts).toHaveLength(51);
    expect(texts[0]).toBe('ride-along src/f0.js');
    expect(texts[50]).toBe('ride-along (3 more paths)');
    expect(rideAlongStopTexts(['a\nb\u00e9'])).toEqual(['ride-along a?b?']);
  });

  it('property: `dir/**` matches everything below dir, and `dir/*` matches no deeper path', () => {
    const segment = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
    fc.assert(
      fc.property(segment, fc.array(segment, { minLength: 1, maxLength: 4 }), (dir, rest) => {
        const path = [dir, ...rest].join('/');
        const deep = globToRegExp(`${dir}/**`).test(path);
        const shallow = globToRegExp(`${dir}/*`).test(path);
        return deep && shallow === (rest.length === 1);
      }),
      fcOptions()
    );
  });

  it('is linear on a long path', () => {
    const regex = globToRegExp('**/*/**/*.js');
    const started = Date.now();
    regex.test(`${'a/'.repeat(500)}b.md`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('readRunFile', () => {
  it('needs a Run, the Run file, and a rideAlong list of valid globs', () => {
    const { project } = makeRepos();
    expect(() => readRunFile(project.root)).toThrow(new StateError('no run (run local run-start)'));
    startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
    expect(() => readRunFile(project.root)).toThrow('run file not found');
    mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
    const file = join(project.root, SPEC_DIR, 'agent-run.json');
    writeFileSync(file, '{not json');
    expect(() => readRunFile(project.root)).toThrow('run file is not valid JSON');
    writeFileSync(file, JSON.stringify({ policy: '@1' }));
    expect(() => readRunFile(project.root)).toThrow('run file has no rideAlong list');
    writeFileSync(file, JSON.stringify({ rideAlong: ['docs/**', 'bad glob;'] }));
    const error = (() => {
      try {
        readRunFile(project.root);
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error.message).toBe('run file rideAlong[1] is not valid');
    expect(error.message).not.toContain('bad glob');
    writeFileSync(file, JSON.stringify({ rideAlong: ['docs/**', 'CHANGELOG.md'] }));
    expect(readRunFile(project.root)).toEqual({ specDir: SPEC_DIR, rideAlong: ['docs/**', 'CHANGELOG.md'] });
  });

  it('refuses a spec directory in state.json that is outside `.kiro/specs/`', () => {
    const { project } = makeRepos();
    withRun(project);
    const runId = readFileSync(join(project.root, '.agent-run', 'current'), 'utf8').trim();
    const statePath = join(project.root, '.agent-run', runId, 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    for (const specDir of ['../outside', '/etc', '.kiro', '.kiro/specs', 'docs']) {
      writeFileSync(statePath, JSON.stringify({ ...state, specDir }), { mode: 0o600 });
      expect(() => readRunFile(project.root)).toThrow('run state is not valid');
    }
  });
});

describe('local refs (Requirement 9.3)', () => {
  it('prints the branch and, for dev and each Stage branch, the SHAs and `level`', async () => {
    const { project } = makeRepos();
    const output = capture();
    await expect(runLocal(localCtx(project, 'refs'), [])).resolves.toBe(0);
    const sha = sh(project.root, ['rev-parse', '--short=7', 'HEAD']);
    expect(output.out()).toEqual([
      'branch dev',
      `dev local ${sha} remote ${sha} level`,
      `test local ${sha} remote ${sha} level`,
      `beta local ${sha} remote ${sha} level`
    ]);
    expect(output.err()).toEqual([]);
  }, 60000);

  it('prints `behind <n>`, `ahead <n>`, and `ahead <a> behind <b>`, and makes no network call', async () => {
    const repos = makeRepos();
    const { project } = repos;
    const clone = otherClone(repos);
    // origin/dev gets two commits that the project has fetched: dev is behind 2.
    commitFile(clone, 'docs/one.md');
    commitFile(clone, 'docs/two.md');
    sh(clone, ['push', '-q', 'origin', 'dev']);
    sh(project.root, ['fetch', '-q', 'origin']);
    // test: one local commit not pushed: ahead 1.
    sh(project.root, ['checkout', '-q', 'test']);
    commitFile(project.root, 'docs/local.md');
    sh(project.root, ['checkout', '-q', 'dev']);
    // beta: one commit on each side: ahead 1 behind 1.
    sh(clone, ['checkout', '-q', 'beta']);
    commitFile(clone, 'docs/remote-beta.md');
    sh(clone, ['push', '-q', 'origin', 'beta']);
    sh(project.root, ['fetch', '-q', 'origin']);
    sh(project.root, ['checkout', '-q', 'beta']);
    commitFile(project.root, 'docs/local-beta.md');
    sh(project.root, ['checkout', '-q', 'dev']);

    const output = capture();
    await expect(runLocal(localCtx(project, 'refs'), [])).resolves.toBe(0);
    const lines = output.out();
    expect(lines[1]).toMatch(/^dev local [0-9a-f]{7} remote [0-9a-f]{7} behind 2$/);
    expect(lines[2]).toMatch(/^test local [0-9a-f]{7} remote [0-9a-f]{7} ahead 1$/);
    expect(lines[3]).toMatch(/^beta local [0-9a-f]{7} remote [0-9a-f]{7} ahead 1 behind 1$/);
    const calls = gitCalls(project);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => /^(fetch|push|pull|ls-remote)\b/.test(call))).toEqual([]);
  }, 60000);

  it('prints `missing` and `unknown` for a branch that is not on the remote', async () => {
    const { project } = makeRepos();
    sh(project.root, ['branch', '-q', '-D', 'beta']);
    sh(project.root, ['update-ref', '-d', 'refs/remotes/origin/test']);
    const output = capture();
    await expect(runLocal(localCtx(project, 'refs'), [])).resolves.toBe(0);
    const sha = sh(project.root, ['rev-parse', '--short=7', 'HEAD']);
    expect(output.out().slice(1)).toEqual([
      `dev local ${sha} remote ${sha} level`,
      `test local ${sha} remote missing unknown`,
      'beta local missing remote ' + sha + ' unknown'
    ]);
  }, 60000);

  it('prints the positions, then `STOP: not on dev` and exits 1 on another branch or a detached HEAD', async () => {
    const { project } = makeRepos();
    sh(project.root, ['checkout', '-q', 'test']);
    let output = capture();
    await expect(runLocal(localCtx(project, 'refs'), [])).resolves.toBe(1);
    expect(output.out()[0]).toBe('branch test');
    expect(output.out()).toHaveLength(4);
    expect(output.err()).toEqual(['STOP: not on dev']);
    jest.restoreAllMocks();

    sh(project.root, ['checkout', '-q', '--detach']);
    output = capture();
    await expect(runLocal(localCtx(project, 'refs'), [])).resolves.toBe(1);
    expect(output.out()[0]).toBe('branch HEAD');
    expect(output.err()).toEqual(['STOP: not on dev']);
  }, 60000);
});

describe('local ride-along (Requirement 9.4)', () => {
  function twoCommits(project) {
    const base = sh(project.root, ['rev-parse', 'HEAD']);
    commitFile(project.root, 'docs/guide.md');
    commitFile(project.root, 'src/code.js');
    commitFile(project.root, 'CHANGELOG.md');
    return { base, head: sh(project.root, ['rev-parse', 'HEAD']) };
  }

  it('prints `ride-along ok` when every changed path is inside the globs', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**', 'src/**', 'CHANGELOG.md']);
    const { base, head } = twoCommits(project);
    const output = capture();
    await expect(runLocal(localCtx(project, 'ride-along'), [base, head])).resolves.toBe(0);
    expect(output.out()).toEqual(['ride-along ok']);
    expect(output.err()).toEqual([]);
  }, 60000);

  it('prints `STOP: ride-along <path>` for each path outside the globs, and exits 1', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    const { base, head } = twoCommits(project);
    const output = capture();
    await expect(runLocal(localCtx(project, 'ride-along'), [base, head])).resolves.toBe(1);
    expect(output.out()).toEqual([]);
    expect(output.err()).toEqual(['STOP: ride-along CHANGELOG.md', 'STOP: ride-along src/code.js']);
  }, 60000);

  it('accepts branch names and prints `ride-along ok` for an empty diff', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    const output = capture();
    await expect(runLocal(localCtx(project, 'ride-along'), ['dev', 'dev'])).resolves.toBe(0);
    expect(output.out()).toEqual(['ride-along ok']);
  }, 60000);

  it('stops with no Run, and with a ref that is not a commit, before reading the diff', async () => {
    const { project } = makeRepos();
    await expect(runLocal(localCtx(project, 'ride-along'), ['dev', 'dev'])).rejects.toThrow('no run (run local run-start)');
    expect(project.gitLog()).toEqual([]);
    withRun(project);
    const output = capture();
    sh(project.root, ['tag', 'tree-tag', 'HEAD^{tree}']);
    await expect(runLocal(localCtx(project, 'ride-along'), ['dev', 'tree-tag'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ref does not name a commit']);
  }, 60000);
});

describe('<stage> prepush (Requirement 9.5)', () => {
  const state = (project, stage = 'test') => getStateValue(project.root, `pushedSha:${stage}`, { stages: ['test', 'beta'] });

  // Two commits on dev inside the globs; origin/test is still at the initial commit.
  function ahead(project) {
    commitFile(project.root, 'docs/one.md');
    return commitFile(project.root, 'docs/two.md');
  }

  it('prints `prepush ok` and stores the resolved ref as pushedSha:<stage>', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    idleFixture(project);
    const head = ahead(project);
    const output = capture();
    await expect(runCore(stageCtx(project), ['dev'])).resolves.toBe(0);
    expect(output.out()).toEqual([`${EXEC_ID} Succeeded 2026-12-16T10:15:00Z`, 'idle', 'prepush ok']);
    expect(state(project)).toBe(head);
    // It fetched the push remote and did nothing else to a remote.
    const calls = gitCalls(project);
    expect(calls).toContain('fetch --quiet origin');
    expect(calls.filter((call) => /^(push|rebase|reset|stash|pull)\b|--amend/.test(call))).toEqual([]);
  }, 60000);

  it('accepts a ref that equals the remote Stage branch (nothing to push)', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    idleFixture(project);
    const output = capture();
    await expect(runCore(stageCtx(project), ['test'])).resolves.toBe(0);
    expect(output.out().at(-1)).toBe('prepush ok');
  }, 60000);

  it('stops when the pipeline is busy, after one check and no wait, and stores nothing', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    idleFixture(project, 'InProgress');
    ahead(project);
    const ctx = stageCtx(project);
    ctx.sleep = jest.fn();
    const output = capture();
    await expect(runCore(ctx, ['dev'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: pipeline busy']);
    expect(ctx.sleep).not.toHaveBeenCalled();
    expect(project.awsLog()).toHaveLength(1);
    expect(state(project)).toBeNull();
  }, 60000);

  it('stops when the remote Stage branch is not an ancestor of the ref', async () => {
    const repos = makeRepos();
    const { project } = repos;
    withRun(project, ['docs/**']);
    idleFixture(project);
    ahead(project);
    const clone = otherClone(repos);
    sh(clone, ['checkout', '-q', 'test']);
    commitFile(clone, 'docs/someone-else.md');
    sh(clone, ['push', '-q', 'origin', 'test']);
    const output = capture();
    await expect(runCore(stageCtx(project), ['dev'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: origin/test is not an ancestor of ref']);
    expect(state(project)).toBeNull();
  }, 60000);

  it('stops when the Stage branch is not on the push remote, before the idle check', async () => {
    const { project } = makeRepos({ manifest: { stages: { test: { branch: 'gone' } } } });
    withRun(project, ['docs/**']);
    idleFixture(project);
    const output = capture();
    await expect(runCore(stageCtx(project), ['dev'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: target origin/gone not found']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('stops, without any git or AWS call, when the push remote is one that must not be touched', async () => {
    const { project } = makeRepos({ manifest: { neverTouchRemotes: ['origin'] } });
    withRun(project, ['docs/**']);
    idleFixture(project);
    const output = capture();
    await expect(runCore(stageCtx(project), ['dev'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: target push remote must not be touched']);
    expect(project.gitLog()).toEqual([]);
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('stops when a changed path is outside the Run file globs, one line per path', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    idleFixture(project);
    commitFile(project.root, 'docs/ok.md');
    commitFile(project.root, 'src/extra.js');
    commitFile(project.root, 'package.json');
    const output = capture();
    await expect(runCore(stageCtx(project), ['dev'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ride-along package.json', 'STOP: ride-along src/extra.js']);
    expect(output.out()).not.toContain('prepush ok');
    expect(state(project)).toBeNull();
  }, 60000);

  describe('for beta', () => {
    it('passes only when the ref equals the tip of the remote test branch', async () => {
      const { project } = makeRepos();
      withRun(project, ['docs/**']);
      idleFixture(project);
      const head = ahead(project);

      let output = capture();
      await expect(runCore(stageCtx(project, 'beta'), ['dev'])).resolves.toBe(1);
      expect(output.err()).toEqual(['STOP: ref is not the tip of origin/test']);
      expect(state(project, 'beta')).toBeNull();
      jest.restoreAllMocks();

      // The test branch reaches the same commit (the owner's own push, set up here).
      sh(project.root, ['push', '-q', 'origin', 'dev:test']);
      output = capture();
      await expect(runCore(stageCtx(project, 'beta'), ['dev'])).resolves.toBe(0);
      expect(output.out().at(-1)).toBe('prepush ok');
      expect(state(project, 'beta')).toBe(head);
    }, 60000);
  });

  it('needs a Run and a Run file, and uses no git or AWS before it knows it has them', async () => {
    const { project } = makeRepos();
    idleFixture(project);
    await expect(runCore(stageCtx(project), ['dev'])).rejects.toThrow('no run (run local run-start)');
    startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
    await expect(runCore(stageCtx(project), ['dev'])).rejects.toThrow('run file not found');
    expect(project.gitLog()).toEqual([]);
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('reports a failed fetch as `git fetch failed` (exit 3) and stores nothing', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    idleFixture(project);
    sh(project.root, ['remote', 'set-url', 'origin', join(project.tmp, 'not-there.git')]);
    await expect(runCore(stageCtx(project), ['dev'])).rejects.toMatchObject({ stopText: 'git fetch failed', exitCode: 3 });
    expect(state(project)).toBeNull();
  }, 60000);

  it('never runs a forbidden verb or names the neverTouchRemotes remote, whatever the outcome', async () => {
    const repos = makeRepos();
    const { project, github } = repos;
    withRun(project, ['docs/**']);
    idleFixture(project);
    ahead(project);
    capture();
    await runCore(stageCtx(project), ['dev']);
    await runLocal(localCtx(project, 'refs'), []);
    await runLocal(localCtx(project, 'ride-along'), ['test', 'dev']);
    const calls = gitCalls(project);
    expect(calls.length).toBeGreaterThan(5);
    for (const call of calls) {
      expect(call).not.toMatch(/(^| )(push|rebase|reset|stash|pull|clone|remote)( |$)|--amend/);
      expect(call).not.toMatch(/github/);
    }
    // The github remote was never contacted: it holds no ref.
    expect(sh(github, ['for-each-ref'])).toBe('');
  }, 60000);
});

describe('through the Shim', () => {
  it('runs `local refs` and `local ride-along` as the agent would', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    commitFile(project.root, 'docs/a.md');
    commitFile(project.root, 'src/b.js');
    const refs = await project.run(['local', 'refs']);
    expect(refs.code).toBe(0);
    expect(refs.stdout).toMatch(/^branch dev\ndev local [0-9a-f]{7} remote [0-9a-f]{7} ahead 2\n/);
    const outside = await project.run(['local', 'ride-along', 'origin/dev', 'HEAD']);
    expect(outside.code).toBe(1);
    expect(outside.stderr).toBe('STOP: ride-along src/b.js\n');
    const refused = await project.run(['local', 'ride-along', 'origin/dev', '--output=x']);
    expect(refused.code).toBe(2);
    expect(refused.stdout).toContain('refused: argument 2: ref');
  }, 120000);

  it('runs `test prepush <ref>` end to end and records the pushed SHA in the Run state', async () => {
    const { project } = makeRepos();
    withRun(project, ['docs/**']);
    project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
    idleFixture(project);
    const head = commitFile(project.root, 'docs/a.md');
    const result = await project.run(['test', 'prepush', 'dev']);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    expect(result.stdout.trim().split('\n').at(-1)).toBe('prepush ok');
    expect(state(project)).toBe(head);
    expect(gitCalls(project)).toContain('fetch --quiet origin');
  }, 120000);

  function state(project) {
    return getStateValue(project.root, 'pushedSha:test', { stages: ['test', 'beta'] });
  }
});
