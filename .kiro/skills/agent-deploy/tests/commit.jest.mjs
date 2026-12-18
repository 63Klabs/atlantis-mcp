// Tests for task 3.3 (Requirements 11.1 to 11.5, 23.6): `lib/scan.mjs` (diff parsing, the value
// matcher, the child's stdin check), `lib/commit.mjs` (`local commit`), and the hidden `__scan`
// operation.
//
// Every commit happens in a temporary repository made by makeProject() with a local identity. The
// kit's `git` is the logging fake in tests/fakes, which runs the real git. Scanning uses the fake
// `aws` and fake Stage values only: the account IDs are 12-digit fakes, the Secrets are made-up
// strings, and no Stage file of this repository is read. Nothing here stages, commits, or pushes in
// the real repository, and no test runs Jest or `npm`.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { FAKES_DIR, KIT_DIR, makeProject } from './helpers/project.mjs';
import { SCAN_CHILD_TIMEOUT_MS, runCommit, runScanChild } from '../scripts/lib/commit.mjs';
import { GitCallError } from '../scripts/lib/git.mjs';
import { acquireLock } from '../scripts/lib/lock.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { readCommitPrefix } from '../scripts/lib/runfile.mjs';
import {
  SCAN_MAX_MATCH_LINES, findMatches, localPart, parseAddedLines, parseScanOutput, readScanInput
} from '../scripts/lib/scan.mjs';
import { StateError, currentRunDir, getStateValue, startRun } from '../scripts/lib/state.mjs';

function fcOptions(numRuns = 10) {
  // >! The seed is printed on failure (verbose), so a failing run can be repeated with FC_SEED.
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const SPEC_DIR = '.kiro/specs/0-0-8-example';
const PREFIX = 'x:';
const ACCOUNT_TEST = '111111111111';
const ACCOUNT_BETA = '222222222222';
const KEY_TEST = 'KeyValueForTestStage9x';
const KEY_BETA = 'KeyValueForBetaStage7q';
const EMAIL_TEST = 'agent.tester@example.invalid';
const CLOUDFRONT_DOMAIN = 'd1a2b3c4e5f6g7.cdn.example.invalid';

const projects = [];
const directories = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
  while (directories.length > 0) {
    rmSync(directories.pop(), { recursive: true, force: true });
  }
});

// The test's own git, for setting up and inspecting temporary repositories (never the kit's).
function sh(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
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

// A project with a Run, a Run file with the commit prefix `x:`, fixtures for both Stages, and a
// message file in the Run state. The Secrets live outside a `test` path segment (Requirement 4.6).
function makeCommitProject() {
  const project = makeProject({
    stageValues: {
      test: { MCP_API_KEY: 'ssm:/DEV/demoapp/mcp-api-key', AGENT_TEST_EMAIL: 'ssm:/DEV/demoapp/agent-test-email' },
      beta: { MCP_API_KEY: 'ssm:/DEV/demoapp/mcp-api-key' }
    }
  });
  projects.push(project);
  mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
  writeFileSync(
    join(project.root, SPEC_DIR, 'agent-run.json'),
    JSON.stringify({ policy: '@1', commitPrefix: PREFIX, rideAlong: ['docs/**'] })
  );
  startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
  // The Stage children run in order: `test`, then `beta`. Numbered fixtures answer in call order.
  project.writeFixture('sts.get-caller-identity.1.json', JSON.stringify(ACCOUNT_TEST));
  project.writeFixture('sts.get-caller-identity.2.json', JSON.stringify(ACCOUNT_BETA));
  project.writeFixture('cloudformation.describe-stacks.json', JSON.stringify({
    Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: CLOUDFRONT_DOMAIN }],
    Parameters: []
  }));
  // `test` reads MCP_API_KEY then AGENT_TEST_EMAIL (Stage file order), then `beta` reads MCP_API_KEY.
  setSecrets(project, [KEY_TEST, EMAIL_TEST, KEY_BETA]);
  return project;
}

function setSecrets(project, values) {
  values.forEach((value, index) => {
    project.writeFixture(`ssm.get-parameter.${index + 1}.json`, JSON.stringify(['SecureString', value]));
  });
}

function messagePath(project) {
  return join(currentRunDir(project.root), 'msg.txt');
}

function writeMessage(project, text = `${PREFIX} add docs\n`) {
  writeFileSync(messagePath(project), text, { mode: 0o600 });
  return messagePath(project);
}

// Write a file and stage it by explicit path, in the temporary repository.
function stageFile(project, file, text) {
  mkdirSync(dirname(join(project.root, file)), { recursive: true });
  writeFileSync(join(project.root, file), text);
  sh(project.root, ['add', '--', file]);
}

function head(project) {
  return sh(project.root, ['rev-parse', 'HEAD']);
}

function commitCount(project) {
  return Number(sh(project.root, ['rev-list', '--count', 'HEAD']));
}

function outputOf(result) {
  return `${result.stdout}\n${result.stderr}`;
}

describe('parseAddedLines', () => {
  const header = (path) => `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n`;

  it('groups added lines by file and ignores removed lines and context headers', () => {
    const diff = `${header('a.txt')}@@ -1 +1,2 @@\n-old\n+new one\n+new two\n${header('dir/b.txt')}@@ -3,0 +4 @@\n+only\n`;
    expect(parseAddedLines(diff)).toEqual({
      files: [{ path: 'a.txt', text: 'new one\nnew two' }, { path: 'dir/b.txt', text: 'only' }],
      binaryCount: 0
    });
  });

  it('reads a hunk by its counts, so an added line that looks like a file header is still an added line', () => {
    const diff = `${header('a.txt')}@@ -0,0 +1,2 @@\n+++ b/inner.txt\n+second\n`;
    expect(parseAddedLines(diff).files).toEqual([{ path: 'a.txt', text: '++ b/inner.txt\nsecond' }]);
  });

  it('skips deleted files, binary files, no-newline markers, and files with no added lines', () => {
    const diff = [
      'diff --git a/old.txt b/old.txt', 'deleted file mode 100644', '--- a/old.txt', '+++ /dev/null',
      '@@ -1,2 +0,0 @@', '-a', '-b',
      'diff --git a/img.png b/img.png', 'Binary files a/img.png and b/img.png differ',
      `${header('c.txt').trimEnd()}`, '@@ -1 +1 @@', '-x', '\\ No newline at end of file', '+y', '\\ No newline at end of file',
      'diff --git a/mode.sh b/mode.sh', 'old mode 100644', 'new mode 100755', ''
    ].join('\n');
    expect(parseAddedLines(diff)).toEqual({ files: [{ path: 'c.txt', text: 'y' }], binaryCount: 1 });
  });

  it('keeps a quoted path in its printable form, drops the tab git adds after a path with a space', () => {
    const diff = '--- /dev/null\n+++ "b/d\\303\\251.txt"\n@@ -0,0 +1 @@\n+v\n--- /dev/null\n+++ b/my file.txt\t\n@@ -0,0 +1 @@\n+w\n';
    expect(parseAddedLines(diff).files.map((file) => file.path)).toEqual(['d\\303\\251.txt', 'my file.txt']);
  });

  it('reads a hunk header with no counts as one line each', () => {
    expect(parseAddedLines('+++ b/a\n@@ -3 +3 @@\n-x\n+y\n').files).toEqual([{ path: 'a', text: 'y' }]);
  });

  it('throws when a hunk does not match its counts', () => {
    expect(() => parseAddedLines('+++ b/a\n@@ -0,0 +1,2 @@\n+only one\n')).toThrow(GitCallError);
    expect(() => parseAddedLines('+++ b/a\n@@ -0,0 +1 @@\nnot a diff line\n')).toThrow('git diff output is not valid');
    expect(() => parseAddedLines('+++ b/a\n@@ nonsense @@\n')).toThrow(GitCallError);
  });

  it('prints a label in printable ASCII and at most 300 characters', () => {
    const diff = `+++ b/${'x'.repeat(400)}\n@@ -0,0 +1 @@\n+v\n+++ b/caf\u00e9\n@@ -0,0 +1 @@\n+v\n`;
    const [long, accent] = parseAddedLines(diff).files;
    expect(long.path).toHaveLength(300);
    expect(accent.path).toBe('caf?');
  });
});

describe('parseScanOutput', () => {
  it('reads `scan ok` with exit 0, and MATCH lines with exit 1', () => {
    expect(parseScanOutput('override: PIPELINE_ARN\nscan ok\n', 0)).toEqual({ kind: 'ok' });
    expect(parseScanOutput('MATCH ACCOUNT_ID in docs/a.md\nMATCH MCP_API_KEY in message\n', 1)).toEqual({
      kind: 'match',
      matches: [{ name: 'ACCOUNT_ID', where: 'docs/a.md' }, { name: 'MCP_API_KEY', where: 'message' }]
    });
  });

  it('is incomplete for every other combination', () => {
    for (const [text, code] of [
      ['scan ok\n', 1], ['scan ok\n', null], ['', 0], ['', 1], ['MATCH ACCOUNT_ID in a\n', 0], ['MATCH ACCOUNT_ID in a\n', null],
      ['scan ok\nMATCH ACCOUNT_ID in a\n', 0], ['match ACCOUNT_ID in a\n', 1], ['MATCH lower in a\n', 1], ['STOP: x\n', 3]
    ]) {
      expect({ text, code, kind: parseScanOutput(text, code).kind }).toEqual({ text, code, kind: 'incomplete' });
    }
  });
});

describe('findMatches', () => {
  it('reports the variable and the path or `message`, and skips values shorter than 4 characters', () => {
    const input = { files: [{ path: 'a.txt', text: 'one abcd1234 two' }, { path: 'b.txt', text: 'abc' }], message: 'with abcd1234' };
    expect(findMatches([{ name: 'TOKEN', value: 'abcd1234' }, { name: 'SHORT', value: 'abc' }, { name: 'EMPTY', value: '' }], input))
      .toEqual([{ name: 'TOKEN', where: 'a.txt' }, { name: 'TOKEN', where: 'message' }]);
  });

  it('compares fixed strings: regular expression characters and shell text are literals', () => {
    const input = { files: [{ path: 'a', text: 'x $(touch y) .* [a-z]+' }], message: '' };
    const names = (value) => findMatches([{ name: 'V', value }], input).length;
    expect([names('$(touch y)'), names('.*'), names('[a-z]+'), names('a.*z')]).toEqual([1, 0, 1, 0]);
  });

  it('keeps one entry per variable and place, and at most 50 entries', () => {
    const files = Array.from({ length: 80 }, (_, index) => ({ path: `f${index}.txt`, text: 'abcd1234' }));
    expect(findMatches([{ name: 'A', value: 'abcd1234' }, { name: 'B', value: 'abcd1234' }], { files, message: '' }))
      .toHaveLength(SCAN_MAX_MATCH_LINES);
    expect(findMatches([{ name: 'A', value: 'abcd1234' }, { name: 'A', value: 'abcd1234' }], { files: [files[0]], message: '' }))
      .toHaveLength(1);
  });

  it('computes the local part of an address', () => {
    expect(localPart('agent.tester@example.invalid')).toBe('agent.tester');
    expect(localPart('a@b@c')).toBe('a@b');
    expect(localPart('no-at-sign')).toBe('no-at-sign');
  });
});

describe('readScanInput', () => {
  const payload = (extra = {}) => JSON.stringify({ token: 'tok123', files: [{ path: 'a', text: 'b' }], message: 'm', ...extra });
  const read = (text, token = 'tok123', max) => readScanInput(Readable.from([text]), token, max);

  it('accepts the payload when its token equals the environment token', async () => {
    await expect(read(payload())).resolves.toEqual({ status: 'ok', value: { files: [{ path: 'a', text: 'b' }], message: 'm' } });
  });

  it('refuses a wrong token, no token, an empty environment token, and text that is not JSON', async () => {
    for (const [text, token] of [[payload(), 'other'], [payload({ token: undefined }), 'tok123'], [payload(), ''], [payload(), null],
      ['not json', 'tok123'], ['', 'tok123'], ['null', 'tok123'], ['[]', 'tok123']]) {
      await expect(read(text, token)).resolves.toEqual({ status: 'refused' });
    }
  });

  it('calls a payload with the right token but the wrong shape, or too large, invalid', async () => {
    for (const extra of [{ files: 'x' }, { message: 3 }, { files: [{ path: 'a' }] }, { files: [null] }]) {
      await expect(read(payload(extra))).resolves.toEqual({ status: 'invalid' });
    }
    await expect(read(payload(), 'tok123', 10)).resolves.toEqual({ status: 'invalid' });
  });
});

describe('readCommitPrefix', () => {
  it('reads the prefix of the current Run file and refuses a missing or odd one', () => {
    const project = makeCommitProject();
    expect(readCommitPrefix(project.root)).toBe(PREFIX);
    const file = join(project.root, SPEC_DIR, 'agent-run.json');
    writeFileSync(file, JSON.stringify({ rideAlong: [] }));
    expect(() => readCommitPrefix(project.root)).toThrow(new StateError('run file has no commitPrefix'));
    for (const bad of ['', 7, 'a\nb', 'x'.repeat(101), 'caf\u00e9']) {
      writeFileSync(file, JSON.stringify({ commitPrefix: bad }));
      expect(() => readCommitPrefix(project.root)).toThrow(new StateError('run file commitPrefix is not valid'));
    }
  });
});

describe('runScanChild', () => {
  function script(body) {
    const dir = mkdtempSync(join(tmpdir(), 'ad-scan-child-'));
    directories.push(dir);
    const path = join(dir, 'child.mjs');
    writeFileSync(path, body);
    return path;
  }
  const options = (adPath, extra = {}) => ({
    nodePath: process.execPath, adPath, stageName: 'test', env: { PATH: process.env.PATH }, input: 'payload', timeoutMs: 20000, ...extra
  });

  it('passes the payload on stdin and the Stage name as the only extra argument, and returns stdout and the exit code', async () => {
    const path = script(`
      let text = '';
      process.stdin.on('data', (chunk) => { text += chunk; });
      process.stdin.on('end', () => {
        process.stdout.write('args=' + process.argv.slice(2).join(',') + ' stdin=' + text + '\\n');
        process.exit(1);
      });
    `);
    await expect(runScanChild(options(path))).resolves.toEqual({ code: 1, stdout: 'args=__scan,test stdin=payload\n' });
  }, 30000);

  it('gives no exit code for a child that cannot start (an error event, or a spawn that throws)', async () => {
    // Stand-ins with no real process: the streams are in memory.
    const failing = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stdin = new PassThrough();
      child.kill = () => {};
      setImmediate(() => child.emit('error', new Error('spawn failed with /private/path')));
      return child;
    };
    const throwing = () => {
      throw new Error('spawn threw');
    };
    await expect(runScanChild(options('/x/ad.mjs', { spawnFn: failing }))).resolves.toEqual({ code: null, stdout: '' });
    await expect(runScanChild(options('/x/ad.mjs', { spawnFn: throwing }))).resolves.toEqual({ code: null, stdout: '' });
  }, 30000);

  it('gives no exit code for a child that runs too long', async () => {
    const slow = script('setTimeout(() => {}, 20000);');
    await expect(runScanChild(options(slow, { timeoutMs: 300 }))).resolves.toMatchObject({ code: null });
  }, 30000);

  it('gives no exit code for a child that prints too much', async () => {
    const loud = script(`
      const chunk = 'x'.repeat(65536);
      for (let index = 0; index < 40; index += 1) { process.stdout.write(chunk); }
    `);
    await expect(runScanChild(options(loud))).resolves.toMatchObject({ code: null });
  }, 30000);

  it('has a timeout shorter than the 120 s tool call of `local commit`', () => {
    expect(SCAN_CHILD_TIMEOUT_MS * 2).toBeLessThan(findOperation('local', 'commit').timeoutMs * 2);
  });
});

describe('local commit through the Shim', () => {
  it('commits when nothing matches: `scan ok` for each Stage, then the commit SHA, which is stored in the Run state', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'Clean text with nothing to hide.\n');
    const before = head(project);
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    const lines = result.stdout.split('\n').filter((entry) => entry !== '' && !entry.startsWith('override:'));
    const after = head(project);
    expect(lines).toEqual(['scan ok test', 'scan ok beta', `commit ${after}`]);
    expect(after).not.toBe(before);
    expect(commitCount(project)).toBe(2);
    expect(sh(project.root, ['log', '-1', '--format=%s'])).toBe(`${PREFIX} add docs`);
    expect(sh(project.root, ['show', '--name-only', '--format=', 'HEAD'])).toBe('docs/a.md');
    expect(getStateValue(project.root, 'commitSha')).toBe(after);
  }, 60000);

  it('runs only the verbs the commit gate needs, and the Secrets are read by path with decryption', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'Clean.\n');
    await project.run(['local', 'commit', writeMessage(project)]);
    const verbs = new Set(project.gitLog().map((call) => call.argv[0]));
    // `check-ignore` is the Run state's ignore check (task 1.7).
    expect([...verbs].sort()).toEqual(['check-ignore', 'commit', 'diff', 'rev-parse', 'write-tree']);
    const ssm = project.awsLog().filter((call) => call.argv[0] === 'ssm');
    expect(ssm).toHaveLength(3);
    for (const call of ssm) {
      expect(call.argv).toEqual(expect.arrayContaining(['get-parameter', '--with-decryption']));
      expect(JSON.stringify(call.argv)).not.toContain(KEY_TEST);
    }
  }, 60000);

  it('stops with nothing staged, before any scan or AWS call', async () => {
    const project = makeCommitProject();
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: nothing staged');
    expect(project.awsLog()).toEqual([]);
    expect(commitCount(project)).toBe(1);
  }, 60000);

  it('stops when the first line of the message does not start with the Run file prefix, and never prints the message', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'Clean.\n');
    const result = await project.run(['local', 'commit', writeMessage(project, 'wrong prefix PRIVATE-WORDS\n')]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: message does not start with the commit prefix');
    expect(outputOf(result)).not.toContain('PRIVATE-WORDS');
    expect(project.awsLog()).toEqual([]);
    expect(commitCount(project)).toBe(1);
  }, 60000);

  it('refuses a message file outside the Run state before anything else', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'Clean.\n');
    writeFileSync(join(project.root, 'msg.txt'), `${PREFIX} x\n`);
    const result = await project.run(['local', 'commit', join(project.root, 'msg.txt')]);
    expect(result.code).toBe(2);
    expect(project.awsLog()).toEqual([]);
    expect(project.gitLog()).toEqual([]);
  }, 60000);

  it('stops with `busy local` when another process holds the lock, and starts no child', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'Clean.\n');
    const held = acquireLock(project.root, 'local', 'local commit');
    try {
      const result = await project.run(['local', 'commit', writeMessage(project)]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('STOP: busy local');
      expect(project.awsLog()).toEqual([]);
    } finally {
      held.release();
    }
  }, 60000);

  it('reports MATCH with the variable and the path for each kind of value, and does not commit', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/ids.md', [
      `account ${ACCOUNT_TEST}`, 'prefix acme-demoapp-test-Thing', `cdn ${CLOUDFRONT_DOMAIN}`, `key ${KEY_TEST}`, `mail ${EMAIL_TEST}`
    ].join('\n'));
    stageFile(project, 'docs/other.md', `beta account ${ACCOUNT_BETA}`);
    const before = head(project);
    const result = await project.run(['local', 'commit', writeMessage(project, `${PREFIX} note ${KEY_BETA}\n`)]);
    expect(result.code).toBe(1);
    const lines = result.stdout.split('\n').filter((entry) => entry.startsWith('MATCH'));
    expect(lines).toEqual(expect.arrayContaining([
      'MATCH test ACCOUNT_ID in docs/ids.md',
      'MATCH test STAGE_PREFIX in docs/ids.md',
      'MATCH test CLOUDFRONT_DOMAIN in docs/ids.md',
      'MATCH test MCP_API_KEY in docs/ids.md',
      'MATCH test AGENT_TEST_EMAIL in docs/ids.md',
      'MATCH test AGENT_TEST_EMAIL_LOCAL in docs/ids.md',
      'MATCH beta ACCOUNT_ID in docs/other.md',
      'MATCH beta CLOUDFRONT_DOMAIN in docs/ids.md',
      'MATCH beta MCP_API_KEY in message'
    ]));
    expect(lines).not.toContain('MATCH test ACCOUNT_ID in docs/other.md');
    expect(result.stdout).not.toContain('scan ok test');
    expect(head(project)).toBe(before);
    expect(commitCount(project)).toBe(1);
    expect(sh(project.root, ['diff', '--cached', '--name-only'])).toBe('docs/ids.md\ndocs/other.md');
    // No value in any output.
    const text = outputOf(result);
    for (const value of [ACCOUNT_TEST, ACCOUNT_BETA, KEY_TEST, KEY_BETA, EMAIL_TEST, 'agent.tester', CLOUDFRONT_DOMAIN, 'acme-demoapp-test']) {
      expect(text).not.toContain(value);
    }
  }, 60000);

  it('prints `scan ok` for a Stage whose values are absent while another Stage matches', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/other.md', `beta only ${ACCOUNT_BETA}`);
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('scan ok test');
    expect(result.stdout).toContain('MATCH beta ACCOUNT_ID in docs/other.md');
  }, 60000);

  it('finds a value in an added line that begins with `++ `, which the diff shows as `+++ `', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/odd.md', `++ b/inner ${KEY_TEST}\n`);
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('MATCH test MCP_API_KEY in docs/odd.md');
  }, 60000);

  it('does not scan a line the commit removes: only added lines count', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/old.md', `key ${KEY_TEST}\n`);
    // The value is committed here by the test itself, in the temporary repository, to set up the removal.
    sh(project.root, ['commit', '-q', '-m', 'seed']);
    stageFile(project, 'docs/old.md', 'key removed\n');
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    expect(result.stdout).toContain('scan ok test');
  }, 60000);

  it('prints `STOP: scan incomplete <stage>` for each Stage whose Secret cannot be read, and does not commit', async () => {
    const project = makeCommitProject();
    for (const index of [1, 2, 3]) {
      rmSync(join(project.fixturesDir, `ssm.get-parameter.${index}.json`));
    }
    project.writeFixture('ssm.get-parameter.error', 'ParameterNotFound\nParameter /DEV/demoapp/mcp-api-key not found');
    stageFile(project, 'docs/a.md', 'Clean.\n');
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: scan incomplete test');
    expect(result.stderr).toContain('STOP: scan incomplete beta');
    expect(result.stdout).not.toContain('scan ok');
    expect(commitCount(project)).toBe(1);
  }, 60000);

  it('prints `scan incomplete` when a Stage file is missing, and the other Stage still reports', async () => {
    const project = makeCommitProject();
    rmSync(project.stageFile('beta'));
    stageFile(project, 'docs/a.md', 'Clean.\n');
    const result = await project.run(['local', 'commit', writeMessage(project)]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('scan ok test');
    expect(result.stderr).toContain('STOP: scan incomplete beta');
    expect(commitCount(project)).toBe(1);
  }, 60000);

  it('P2: a planted Secret in an added line or in the message is always reported, never printed, and never committed', async () => {
    const valueArb = fc.stringMatching(/^[A-Za-z0-9]{8,24}$/).filter((value) => (
      !ACCOUNT_TEST.includes(value) && !ACCOUNT_BETA.includes(value) && !/test|acme|demoapp|beta|docs/i.test(value)
    ));
    const textArb = fc.stringMatching(/^[a-z ]{0,40}$/);
    await fc.assert(
      fc.asyncProperty(valueArb, fc.constantFrom('file', 'message'), textArb, textArb, async (value, place, before, after) => {
        const project = makeCommitProject();
        try {
          setSecrets(project, [value, EMAIL_TEST, KEY_BETA]);
          const planted = `${before}${value}${after}`;
          stageFile(project, 'docs/note.md', place === 'file' ? `${planted}\n` : 'Clean.\n');
          const message = place === 'message' ? `${PREFIX} ${planted}\n` : `${PREFIX} clean\n`;
          const result = await project.run(['local', 'commit', writeMessage(project, message)]);
          const where = place === 'file' ? 'docs/note.md' : 'message';
          return result.code === 1
            && result.stdout.split('\n').includes(`MATCH test MCP_API_KEY in ${where}`)
            && result.stdout.split('\n').includes('scan ok beta')
            && !outputOf(result).includes(value)
            && commitCount(project) === 1;
        } finally {
          project.cleanup();
          projects.splice(projects.indexOf(project), 1);
        }
      }),
      fcOptions(10)
    );
  }, 120000);
});

describe('the hidden `__scan` operation', () => {
  // `envToken: null` leaves AD_INTERNAL out of the environment.
  function directScan(project, { token = 'tok', envToken = 'tok', stage = 'test', files = [{ path: 'a.md', text: 'clean' }], message = '', raw } = {}) {
    return new Promise((resolve) => {
      const env = {
        PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8',
        AD_PROJECT_ROOT: project.root
      };
      if (envToken !== null) {
        env.AD_INTERNAL = envToken;
      }
      const child = execFile(process.execPath, [join(KIT_DIR, 'scripts', 'ad.mjs'), '__scan', stage], {
        cwd: project.root, env, timeout: 30000
      }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
      child.stdin.on('error', () => {});
      child.stdin.end(raw ?? JSON.stringify({ token, files, message }));
    });
  }

  it('is refused at the top level, with no token in the environment, and with a wrong or missing token on stdin', async () => {
    const project = makeCommitProject();
    expect((await project.run(['__scan', 'test'])).code).toBe(2);
    expect((await project.run(['local', '__scan'])).code).toBe(2);
    expect((await directScan(project, { envToken: null })).code).toBe(2);
    expect((await directScan(project, { token: 'other' })).code).toBe(2);
    expect((await directScan(project, { raw: '' })).code).toBe(2);
    expect((await directScan(project, { stage: 'prod' })).code).toBe(2);
    // Nothing reached AWS, and no Stage file was needed for any of these.
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('refuses a payload of the wrong shape (the token is right) with `STOP: scan input is not valid`', async () => {
    const project = makeCommitProject();
    const result = await directScan(project, { raw: JSON.stringify({ token: 'tok', files: 'x', message: '' }) });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: scan input is not valid');
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('prints `scan ok`, or one `MATCH` line per value and place, for the token the commit gate gave it', async () => {
    const project = makeCommitProject();
    const clean = await directScan(project);
    expect({ code: clean.code, stdout: clean.stdout.split('\n').filter((entry) => entry === 'scan ok') }).toEqual({ code: 0, stdout: ['scan ok'] });
    // A second project: the fake `aws` counts its calls per HOME, and the numbered fixtures answer in call order.
    const second = makeCommitProject();
    const match = await directScan(second, { files: [{ path: 'docs/x.md', text: `has ${KEY_TEST}` }], message: `and ${ACCOUNT_TEST}` });
    expect(match.code).toBe(1);
    const lines = match.stdout.split('\n').filter((entry) => entry.startsWith('MATCH'));
    expect(lines).toEqual(['MATCH ACCOUNT_ID in message', 'MATCH MCP_API_KEY in docs/x.md']);
    expect(outputOf(match)).not.toContain(KEY_TEST);
  }, 60000);
});

describe('runCommit in process', () => {
  function makeCtx(project) {
    return {
      op: findOperation('local', 'commit'),
      projectRoot: project.root,
      manifest: loadManifest({ projectRoot: project.root }).manifest,
      kitDir: KIT_DIR,
      gitEnv: { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp') }
    };
  }
  const okScan = async () => ({ kind: 'ok' });

  it('commits when every scan is `ok`, prints the SHA, and stores it', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/b.md', 'text two\n');
    const calls = [];
    const scanStage = async (ctx, stageName, payload) => {
      calls.push({ stageName, files: payload.files.map((file) => file.path), message: payload.message });
      return { kind: 'ok' };
    };
    const out = capture();
    const status = await runCommit(makeCtx(project), [writeMessage(project)], { scanStage });
    expect(status).toBe(0);
    expect(calls.map((call) => call.stageName)).toEqual(['test', 'beta']);
    expect(calls[0].files).toEqual(['docs/b.md']);
    expect(calls[0].message).toBe(`${PREFIX} add docs\n`);
    const sha = head(project);
    expect(out.out()).toEqual(['scan ok test', 'scan ok beta', `commit ${sha}`]);
    expect(getStateValue(project.root, 'commitSha')).toBe(sha);
  }, 60000);

  it('stops with `index changed` when the index changes between the scans and the commit, and does not commit', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'text\n');
    const before = head(project);
    const scanStage = async (ctx, stageName) => {
      if (stageName === 'beta') {
        // Another file is staged after the `test` scan and before the commit.
        stageFile(project, 'docs/sneaky.md', 'added after the scan\n');
      }
      return { kind: 'ok' };
    };
    const out = capture();
    const status = await runCommit(makeCtx(project), [writeMessage(project)], { scanStage });
    expect(status).toBe(1);
    expect(out.err()).toEqual(['STOP: index changed']);
    expect(head(project)).toBe(before);
    expect(getStateValue(project.root, 'commitSha')).toBeNull();
  }, 60000);

  it('stops with `message changed` when the message file changes after the scans', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'text\n');
    const before = head(project);
    const path = writeMessage(project);
    const scanStage = async () => {
      writeFileSync(path, `${PREFIX} different words\n`);
      return { kind: 'ok' };
    };
    const out = capture();
    expect(await runCommit(makeCtx(project), [path], { scanStage })).toBe(1);
    expect(out.err()).toEqual(['STOP: message changed']);
    expect(head(project)).toBe(before);
  }, 60000);

  it('does not commit when any Stage is incomplete or has a match, and still reports every Stage', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'text\n');
    const before = head(project);
    const scanStage = async (ctx, stageName) => (stageName === 'test'
      ? { kind: 'match', matches: [{ name: 'ACCOUNT_ID', where: 'docs/a.md' }] }
      : { kind: 'incomplete' });
    const out = capture();
    expect(await runCommit(makeCtx(project), [writeMessage(project)], { scanStage })).toBe(1);
    expect(out.out()).toEqual(['MATCH test ACCOUNT_ID in docs/a.md']);
    expect(out.err()).toEqual(['STOP: scan incomplete beta']);
    expect(head(project)).toBe(before);
  }, 60000);

  it('needs a Run: with none, it stops before any scan and commits nothing', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'text\n');
    rmSync(join(project.root, '.agent-run'), { recursive: true, force: true });
    const scanStage = jest.fn(okScan);
    capture();
    await expect(runCommit(makeCtx(project), [join(project.root, 'msg.txt')], { scanStage }))
      .rejects.toThrow('no run (run local run-start)');
    expect(scanStage).not.toHaveBeenCalled();
    expect(commitCount(project)).toBe(1);
  }, 60000);

  it('never runs git add, push, reset, or amend, and never touches the real repository', async () => {
    const project = makeCommitProject();
    stageFile(project, 'docs/a.md', 'text\n');
    capture();
    await runCommit(makeCtx(project), [writeMessage(project)], { scanStage: okScan });
    const argvs = project.gitLog().map((call) => call.argv);
    expect(argvs.map((argv) => argv[0]).sort()).toEqual(['commit', 'diff', 'diff', 'rev-parse', 'write-tree', 'write-tree']);
    const commit = argvs.find((argv) => argv[0] === 'commit');
    expect(commit).toEqual(['commit', '--quiet', '-F', messagePath(project)]);
    expect(existsSync(project.root)).toBe(true);
    expect(project.root.startsWith(tmpdir())).toBe(true);
  }, 60000);
});
