// Tests for the test helpers and fakes (task 1.1 coverage, kept when task 1.2 deleted the
// skeleton smoke test): makeProject, and the fake aws, curl, and git.
import { afterEach, describe, expect, it } from '@jest/globals';
import fc from 'fast-check';
import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { FAKES_DIR, KIT_DIR, makeProject } from './helpers/project.mjs';

const execFileAsync = promisify(execFile);
const projects = [];

afterEach(() => {
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

describe('test helpers and fakes', () => {
  it('is found by the repo-checks Jest configuration and imports fast-check', () => {
    expect(typeof fc.assert).toBe('function');
    expect(readFileSync(join(KIT_DIR, 'scripts', 'VERSION'), 'utf8').trim()).toBe('1.0.0');
  });

  it('spawns bash', async () => {
    const { stdout } = await execFileAsync('bash', ['-c', 'echo ok'], { timeout: 30000 });
    expect(stdout.trim()).toBe('ok');
  });

  it('makes a project with 0600 Stage files, ignored by git, and the fakes first on PATH', async () => {
    const project = makeProject();
    projects.push(project);
    for (const stage of ['test', 'beta']) {
      expect(statSync(project.stageFile(stage)).mode & 0o777).toBe(0o600);
    }
    const { stdout } = await execFileAsync('git', ['check-ignore', '.env-test'], { cwd: project.root, timeout: 30000 });
    expect(stdout.trim()).toBe('.env-test');
    expect(statSync(join(project.root, '.kiro', 'skills', 'agent-deploy', 'scripts', 'VERSION')).isFile()).toBe(true);
    for (const name of ['aws', 'curl', 'git']) {
      expect(statSync(join(FAKES_DIR, name)).mode & 0o777).toBe(0o755);
    }
  });

  it('answers from fixtures, logs argv and environment names, and fails with an error code', async () => {
    const project = makeProject();
    projects.push(project);
    const env = { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home };
    project.writeFixture('sts.get-caller-identity.json', '"111111111111"');
    project.writeFixture('s3.list-objects-v2.error', 'AccessDenied\nsecret detail');
    const ok = await execFileAsync('aws', ['sts', 'get-caller-identity'], { env, timeout: 30000 });
    expect(ok.stdout).toBe('"111111111111"');
    await expect(execFileAsync('aws', ['s3', 'list-objects-v2'], { env, timeout: 30000 })).rejects.toMatchObject({
      code: 254,
      stderr: expect.stringContaining('An error occurred (AccessDenied)')
    });
    const log = project.awsLog();
    expect(log.map((entry) => entry.argv.slice(0, 2).join(' '))).toEqual(['sts get-caller-identity', 's3 list-objects-v2']);
    expect(log[0].env).toEqual(expect.arrayContaining(['HOME', 'PATH']));
  });

  it('logs only the header count for curl and wraps the real git', async () => {
    const project = makeProject();
    projects.push(project);
    const env = { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home };
    project.writeFixture('curl.status', '401');
    const child = execFileAsync('curl', ['--config', '-', '--output', join(project.tmp, 'body'), '--write-out', '%{http_code}', 'https://example.invalid/'], { env, timeout: 30000 });
    child.child.stdin.end('header = "x-api-key: not-a-real-key"\n');
    expect((await child).stdout).toBe('401');
    expect(project.curlLog()).toEqual(['header-count=1']);
    expect(readFileSync(join(project.tmp, 'logs', 'curl.log'), 'utf8')).not.toContain('not-a-real-key');

    const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: project.root, env, timeout: 30000 });
    expect(stdout.trim()).toBe('dev');
    expect(project.gitLog()[0].argv).toEqual(['rev-parse', '--abbrev-ref', 'HEAD']);
  });
});
