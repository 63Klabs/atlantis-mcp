// Tests for `lib/request.mjs`, `modules/traffic.mjs`, and the run-log helpers of `lib/state.mjs`
// (task 2.7, Requirements 4.2, 5.7, 8.1, 8.2, 8.3, and P9).
//
// Most tests call `run(ctx, ['discover'])` with a context like the one ad.mjs builds, a stand-in
// `naming` (so a URL such as `http://...` can be tried), and an injected `spawn` that plays curl:
// it records the arguments, the environment names, and what was written to its stdin, and writes
// a response file to the `--output` path. The spawning tests run the real Shim against the fake
// `aws` and the fake `curl` (tests/fakes). Every value here is fake. No test sends a request,
// calls AWS, or reads a Stage file of this repository.
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { makeProject } from './helpers/project.mjs';
import { acquireLock } from '../scripts/lib/lock.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import {
  ACCEPT_HEADER, CURL_MAX_TIME_SECONDS, buildCurlArgs, buildCurlConfig, curlConfigEscape, isHttpsUrl, sendRequest
} from '../scripts/lib/request.mjs';
import { SecretError } from '../scripts/lib/secrets.mjs';
import {
  StateError, appendRunRootLine, ensureRunRoot, getStateValue, readRunRootLines, requestLogName,
  startRun
} from '../scripts/lib/state.mjs';
import { formatUtc } from '../scripts/lib/time.mjs';
import {
  HOSTS_FILE, MAX_BODY_BYTES, ORIGIN_NOTE, capReached, countHourLines, hourOf, isExecuteApiHost, resolveBodyFile, run
} from '../scripts/modules/traffic.mjs';

function fcOptions(numRuns = 50) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const NOW = Date.UTC(2026, 11, 16, 10, 15, 30);
const BODY = '{"jsonrpc":"2.0","id":1,"method":"server/discover"}';
const BODY_PATH = '.kiro/agent-deploy/requests/discover.json';
const KEY_VALUE = 'Zk3Qm8vLw2Xp9TrBn5Yd7';
const HOST = 'api.example.com';
const URL_TEXT = `https://${HOST}/mcp/v1`;
const EXECUTE_API_HOST = 'abc123def4.execute-api.us-east-1.amazonaws.com';
const LOG_LINE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ test discover http=\d{3} curl_exit=\d+$/;

const projects = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function track(project) {
  projects.push(project);
  return project;
}

// A project whose request body file exists, as in this repository.
function makeTrafficProject(overrides = {}) {
  const project = track(makeProject(overrides));
  mkdirSync(join(project.root, '.kiro', 'agent-deploy', 'requests'), { recursive: true });
  writeFileSync(join(project.root, BODY_PATH), BODY);
  return project;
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

// The part of the Naming object the module uses: `endpoint` and `parameter`.
function stubNaming({ url = URL_TEXT, host = HOST, found = true, parameters = {} } = {}) {
  return {
    endpoint: jest.fn(async () => (found
      ? { name: 'mcp', found: true, source: 'customApiUrl', host, url }
      : {
        name: 'mcp',
        found: false,
        lines: ['SKIPPED (no output): customApiUrl', 'SKIPPED (no output): cloudfrontDomain']
      })),
    parameter: jest.fn(async (kind, key) => (
      Object.hasOwn(parameters, key) ? { found: true, value: parameters[key] } : { found: false }
    ))
  };
}

// A curl that never runs. It records each call and plays the answer the test chose.
function makeSpawn({ status = '200', exit = 0, mode = 'normal' } = {}) {
  const calls = [];
  const spawnFn = (command, args, options) => {
    if (mode === 'throws') {
      throw new Error('spawn failed');
    }
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = jest.fn();
    const record = {
      command, args, options, stdin: '', outputPath: args[args.indexOf('--output') + 1]
    };
    calls.push(record);
    child.stdin.on('data', (chunk) => {
      record.stdin += chunk;
    });
    child.stdin.on('end', () => {
      setImmediate(() => {
        if (mode === 'enoent') {
          child.emit('error', Object.assign(new Error('not found'), { code: 'ENOENT' }));
          return;
        }
        // The real curl writes the response body to --output.
        writeFileSync(record.outputPath, 'response body that must not outlive the call');
        // Like a real child process, `close` follows the end of stdout.
        child.stdout.once('end', () => child.emit('close', exit));
        child.stdout.end(status);
      });
    });
    return child;
  };
  return { spawnFn, calls };
}

function makeCtx(project, { naming = stubNaming(), spawn, now = NOW, withSecret, caps } = {}) {
  const loaded = loadManifest({ projectRoot: project.root });
  expect(loaded.ok).toBe(true);
  const real = loaded.manifest;
  // A plain object, because the Manifest class keeps its data in private fields.
  const manifest = {
    requests: real.requests,
    caps: caps ?? real.caps,
    stageNames: () => real.stageNames()
  };
  return {
    op: findOperation('stage', 'request'),
    stageName: 'test',
    projectRoot: project.root,
    manifest,
    naming,
    spawn: spawn ?? makeSpawn().spawnFn,
    now: () => now,
    withSecret
  };
}

function logPath(project, stage = 'test') {
  return join(project.root, '.agent-run', `requests-${stage}.log`);
}

function readLog(project, stage = 'test') {
  return existsSync(logPath(project, stage))
    ? readFileSync(logPath(project, stage), 'utf8').split('\n').filter((entry) => entry !== '')
    : [];
}

function withRun(project) {
  startRun(project.root, '.kiro/specs/0-0-8-example', { kitVersion: '1.0.0' });
}

describe('request.mjs (Requirements 4.2 and 8.1)', () => {
  it('isHttpsUrl accepts https URLs of the plain form and refuses everything else', () => {
    for (const good of ['https://api.example.com', 'https://api.example.com/mcp/v1', 'https://api.example.com:8443/a/b-c_d.e~f']) {
      expect(isHttpsUrl(good)).toBe(true);
    }
    for (const bad of [
      'http://api.example.com/mcp/v1', 'ftp://api.example.com', 'api.example.com/mcp/v1', 'https://', 'https://user@api.example.com',
      'https://api.example.com/a b', 'https://api.example.com/a;b', 'https://api.example.com/a?x=1', 'https://api.example.com/a\nb',
      'HTTPS://api.example.com', ' https://api.example.com', 'https://-bad.example.com/x', '', undefined, null, 5
    ]) {
      expect(isHttpsUrl(bad)).toBe(false);
    }
  });

  it('buildCurlArgs gives the arguments of Section 6, with --disable first and the URL last', () => {
    const args = buildCurlArgs({ url: URL_TEXT, method: 'POST', outputPath: '/tmp/x/response', dataFile: '/work/body.json' });
    expect(args[0]).toBe('--disable');
    expect(args.slice(1, 4)).toEqual(['--config', '-', '--silent']);
    expect(args).toEqual(expect.arrayContaining([
      '--show-error', '--max-time', String(CURL_MAX_TIME_SECONDS), '--proto', '=https', '--max-redirs', '0',
      '--request', 'POST', '--output', '/tmp/x/response', '--write-out', '%{http_code}',
      '--header', ACCEPT_HEADER, '--header', 'Content-Type: application/json', '--data-binary', '@/work/body.json'
    ]));
    expect(args.at(-1)).toBe(URL_TEXT);
    expect(CURL_MAX_TIME_SECONDS).toBe(30);
    // No redirect option, and no verbose or trace option that could print a header.
    for (const forbidden of ['-L', '--location', '--verbose', '-v', '--trace', '--trace-ascii', '--insecure', '-k']) {
      expect(args).not.toContain(forbidden);
    }
  });

  it('buildCurlArgs sends no body arguments without a body file, and refuses a bad URL or method', () => {
    const args = buildCurlArgs({ url: URL_TEXT, method: 'GET', outputPath: '/tmp/x/response' });
    expect(args).not.toContain('--data-binary');
    expect(args).not.toContain('Content-Type: application/json');
    expect(() => buildCurlArgs({ url: 'http://api.example.com/x', method: 'GET', outputPath: '/tmp/x' })).toThrow(RangeError);
    expect(() => buildCurlArgs({ url: URL_TEXT, method: 'DELETE', outputPath: '/tmp/x' })).toThrow(RangeError);
  });

  it('writes the key only as one escaped `header` line of the curl config', () => {
    expect(buildCurlConfig(null)).toBe('');
    expect(buildCurlConfig('abc')).toBe('header = "x-api-key: abc"\n');
    expect(curlConfigEscape('a"b\\c')).toBe('a\\"b\\\\c');
    for (const bad of ['a\nb', 'a\rb', 'a\u0000b', 'a\u007fb']) {
      expect(() => curlConfigEscape(bad)).toThrow(RangeError);
    }
    let message = '';
    try {
      curlConfigEscape('secret\nvalue');
    } catch (error) {
      message = error.message;
    }
    expect(message).not.toContain('secret');
  });

  it('sendRequest returns the status and exit code, and removes the response file after success', async () => {
    const { spawnFn, calls } = makeSpawn({ status: '200', exit: 0 });
    const result = await sendRequest({ url: URL_TEXT, method: 'GET' }, { spawnFn });
    expect(result).toEqual({ httpCode: '200', curlExit: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('curl');
    const responseDir = calls[0].outputPath.replace(/\/response$/, '');
    expect(existsSync(responseDir)).toBe(false);
  });

  it('sendRequest removes the response file after a curl failure, a missing curl, and a spawn error', async () => {
    const failed = makeSpawn({ status: '000', exit: 7 });
    await expect(sendRequest({ url: URL_TEXT, method: 'GET' }, { spawnFn: failed.spawnFn })).resolves.toEqual({ httpCode: '000', curlExit: 7 });
    expect(existsSync(failed.calls[0].outputPath)).toBe(false);
    const missing = makeSpawn({ mode: 'enoent' });
    await expect(sendRequest({ url: URL_TEXT, method: 'GET' }, { spawnFn: missing.spawnFn })).resolves.toEqual({ httpCode: '000', curlExit: 127 });
    expect(existsSync(missing.calls[0].outputPath.replace(/\/response$/, ''))).toBe(false);
    const throwing = makeSpawn({ mode: 'throws' });
    await expect(sendRequest({ url: URL_TEXT, method: 'GET' }, { spawnFn: throwing.spawnFn })).resolves.toEqual({ httpCode: '000', curlExit: 127 });
  });

  it('sendRequest reads a status that is not three digits as 000', async () => {
    const { spawnFn } = makeSpawn({ status: 'oops', exit: 0 });
    await expect(sendRequest({ url: URL_TEXT, method: 'GET' }, { spawnFn })).resolves.toEqual({ httpCode: '000', curlExit: 0 });
  });

  it('sendRequest starts no process for an http URL', async () => {
    const { spawnFn, calls } = makeSpawn();
    await expect(sendRequest({ url: 'http://api.example.com/x', method: 'GET' }, { spawnFn })).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });

  it('passes curl only PATH, HOME, LANG, and TMPDIR', async () => {
    const { spawnFn, calls } = makeSpawn();
    await sendRequest({ url: URL_TEXT, method: 'GET' }, {
      spawnFn, env: { PATH: '/bin', HOME: '/home/x', LANG: 'C.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp', AWS_PROFILE: 'p', HTTPS_PROXY: 'http://proxy', MCP_API_KEY: KEY_VALUE }
    });
    expect(Object.keys(calls[0].options.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'TMPDIR']);
    expect(calls[0].options.stdio).toEqual(['pipe', 'pipe', 'ignore']);
  });
});

describe('the run-log helpers of state.mjs (Requirement 8.1)', () => {
  it('requestLogName and the allowlist refuse a name that is not a Stage log or hosts.sha256', () => {
    expect(requestLogName('test')).toBe('requests-test.log');
    for (const bad of ['../x', 'Test', 'a b', '', 'x/y']) {
      expect(() => requestLogName(bad)).toThrow(StateError);
    }
    const project = track(makeProject());
    for (const name of ['state.json', '../outside', 'lock-test', 'requests-.log', 'current']) {
      expect(() => readRunRootLines(project.root, name)).toThrow(StateError);
      expect(() => appendRunRootLine(project.root, name, 'x')).toThrow(StateError);
    }
  });

  it('reads no lines when .agent-run/ or the file is missing, and creates nothing', () => {
    const project = track(makeProject());
    expect(readRunRootLines(project.root, 'requests-test.log')).toEqual([]);
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  });

  it('appends one line per call at mode 0600 and refuses a line with a newline or a control character', () => {
    const project = track(makeProject());
    appendRunRootLine(project.root, 'requests-test.log', 'one');
    appendRunRootLine(project.root, 'requests-test.log', 'two');
    expect(readRunRootLines(project.root, 'requests-test.log')).toEqual(['one', 'two']);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
    expect(statSync(join(project.root, '.agent-run')).mode & 0o777).toBe(0o700);
    for (const bad of ['a\nb', 'a\u0000b', '', 'é', 'x'.repeat(301)]) {
      expect(() => appendRunRootLine(project.root, 'requests-test.log', bad)).toThrow(StateError);
    }
    expect(readRunRootLines(project.root, 'requests-test.log')).toEqual(['one', 'two']);
  });

  it('refuses to append when .agent-run/ is not ignored by git, and creates nothing', () => {
    const project = track(makeProject({ gitignore: '.env-*\n' }));
    expect(() => appendRunRootLine(project.root, 'requests-test.log', 'x')).toThrow(StateError);
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  });

  it('refuses a log whose mode is wider than 0600 and a log that is a symbolic link', () => {
    const project = track(makeProject());
    ensureRunRoot(project.root);
    writeFileSync(logPath(project), 'x\n', { mode: 0o644 });
    expect(() => readRunRootLines(project.root, 'requests-test.log')).toThrow(StateError);
    rmSync(logPath(project));
    writeFileSync(join(project.root, 'elsewhere'), 'x\n', { mode: 0o600 });
    symlinkSync(join(project.root, 'elsewhere'), logPath(project));
    expect(() => readRunRootLines(project.root, 'requests-test.log')).toThrow(StateError);
    expect(() => appendRunRootLine(project.root, 'requests-test.log', 'y')).toThrow(StateError);
    expect(readFileSync(join(project.root, 'elsewhere'), 'utf8')).toBe('x\n');
  });
});

describe('Naming#parameter (G3: the network stack ApiOriginProtection parameter)', () => {
  const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
  const templates = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
  function naming(describeStack) {
    return createNaming({ table: loadNamingTable(), templates, ids: IDS, describeStack });
  }

  it('reads a parameter of the stack, describing the stack once for a Lookup and a parameter together', async () => {
    const describeStack = jest.fn(async () => ({
      Outputs: [{ OutputKey: 'CustomURLForApi', OutputValue: URL_TEXT }],
      Parameters: [{ ParameterKey: 'ApiOriginProtection', ParameterValue: 'true' }]
    }));
    const subject = naming(describeStack);
    await expect(subject.parameter('network', 'ApiOriginProtection')).resolves.toEqual({ found: true, value: 'true' });
    await expect(subject.lookup('customApiUrl')).resolves.toMatchObject({ found: true });
    await subject.parameter('network', 'ApiOriginProtection');
    expect(describeStack).toHaveBeenCalledTimes(1);
  });

  it('finds nothing for a missing stack, a missing parameter, or a value that is not printable text', async () => {
    await expect(naming(async () => null).parameter('network', 'ApiOriginProtection')).resolves.toEqual({ found: false });
    await expect(naming(async () => ({ Parameters: [] })).parameter('network', 'ApiOriginProtection')).resolves.toEqual({ found: false });
    await expect(naming(async () => ({ Parameters: [{ ParameterKey: 'ApiOriginProtection', ParameterValue: 'a b' }] }))
      .parameter('network', 'ApiOriginProtection')).resolves.toEqual({ found: false });
    await expect(createNaming({ table: loadNamingTable(), templates: { pipeline: 'pipeline@2' }, ids: IDS })
      .parameter('network', 'ApiOriginProtection')).resolves.toEqual({ found: false });
  });
});

describe('request: HTTPS only (Requirement 8.1)', () => {
  it('refuses an http:// endpoint, sends nothing, and records nothing', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    const output = capture();
    const ctx = makeCtx(project, { naming: stubNaming({ url: 'http://api.example.com/mcp/v1' }), spawn: spawnFn });
    await expect(run(ctx, ['discover'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: endpoint is not an https URL']);
    expect(calls).toHaveLength(0);
    expect(readLog(project)).toEqual([]);
    expect(existsSync(join(project.root, '.agent-run', HOSTS_FILE))).toBe(false);
  });

  it('refuses every URL that is not of the plain https form', async () => {
    const project = makeTrafficProject();
    for (const url of ['ftp://api.example.com/x', 'https://user@api.example.com/x', 'https://api.example.com/x y', 'https://api.example.com/x?a=1']) {
      const { spawnFn, calls } = makeSpawn();
      capture();
      await expect(run(makeCtx(project, { naming: stubNaming({ url }), spawn: spawnFn }), ['discover'])).resolves.toBe(1);
      expect(calls).toHaveLength(0);
      jest.restoreAllMocks();
    }
  });

  it('prints the SKIPPED lines and stops when the endpoint has no host', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    const output = capture();
    await expect(run(makeCtx(project, { naming: stubNaming({ found: false }), spawn: spawnFn }), ['discover'])).resolves.toBe(1);
    expect(output.out()).toEqual(['SKIPPED (no output): customApiUrl', 'SKIPPED (no output): cloudfrontDomain']);
    expect(output.err()).toEqual(['STOP: no endpoint for request discover']);
    expect(calls).toHaveLength(0);
  });
});

describe('request: the request, the log line, and the host hash (Requirements 8.1 and Section 12)', () => {
  it('sends the Manifest request and prints and appends `<utc> <stage> <request-id> http=<code> curl_exit=<n>`', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn({ status: '200', exit: 0 });
    const output = capture();
    await expect(run(makeCtx(project, { spawn: spawnFn }), ['discover'])).resolves.toBe(0);
    const expected = `${formatUtc(NOW)} test discover http=200 curl_exit=0`;
    expect(expected).toMatch(LOG_LINE);
    expect(output.out()).toEqual([expected]);
    expect(readLog(project)).toEqual([expected]);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
    // The request: POST to the endpoint URL with the body file, both headers, no key.
    expect(calls).toHaveLength(1);
    const { args } = calls[0];
    expect(args.at(-1)).toBe(URL_TEXT);
    expect(args[args.indexOf('--request') + 1]).toBe('POST');
    expect(args[args.indexOf('--data-binary') + 1]).toBe(`@${join(project.root, BODY_PATH)}`);
    expect(args).toEqual(expect.arrayContaining(['--header', ACCEPT_HEADER]));
    expect(calls[0].stdin).toBe('');
  });

  it('records curl_exit and a 000 status when curl got no response, and exits 1', async () => {
    const project = makeTrafficProject();
    const { spawnFn } = makeSpawn({ status: '000', exit: 28 });
    const output = capture();
    await expect(run(makeCtx(project, { spawn: spawnFn }), ['discover'])).resolves.toBe(1);
    expect(output.out()).toEqual([`${formatUtc(NOW)} test discover http=000 curl_exit=28`]);
    expect(readLog(project)).toEqual([`${formatUtc(NOW)} test discover http=000 curl_exit=28`]);
  });

  it('exits 0 for a 5xx answer, because curl got a response, and the line shows the status', async () => {
    const project = makeTrafficProject();
    const { spawnFn } = makeSpawn({ status: '503', exit: 0 });
    capture();
    await expect(run(makeCtx(project, { spawn: spawnFn }), ['discover'])).resolves.toBe(0);
    expect(readLog(project)[0]).toMatch(/http=503 curl_exit=0$/);
  });

  it('writes sha256(host) to hosts.sha256 once, however many requests go to the host', async () => {
    const project = makeTrafficProject();
    capture();
    await run(makeCtx(project), ['discover']);
    await run(makeCtx(project), ['discover']);
    const lines = readRunRootLines(project.root, HOSTS_FILE);
    expect(lines).toEqual([createHash('sha256').update(HOST).digest('hex')]);
    expect(statSync(join(project.root, '.agent-run', HOSTS_FILE)).mode & 0o777).toBe(0o600);
    await run(makeCtx(project, { naming: stubNaming({ host: 'other.example.com', url: 'https://other.example.com/x' }) }), ['discover']);
    expect(readRunRootLines(project.root, HOSTS_FILE)).toHaveLength(2);
  });

  it('keeps the response body in a file that is gone when the call ends', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn({ status: '200', exit: 0 });
    capture();
    await run(makeCtx(project, { spawn: spawnFn }), ['discover']);
    expect(existsSync(calls[0].outputPath)).toBe(false);
    expect(existsSync(calls[0].outputPath.replace(/\/response$/, ''))).toBe(false);
  });

  it('removes the response body after a failed request and after a missing curl', async () => {
    const project = makeTrafficProject();
    for (const options of [{ status: '000', exit: 6 }, { mode: 'enoent' }]) {
      const { spawnFn, calls } = makeSpawn(options);
      capture();
      await run(makeCtx(project, { spawn: spawnFn }), ['discover']);
      expect(existsSync(calls[0].outputPath.replace(/\/response$/, ''))).toBe(false);
      jest.restoreAllMocks();
    }
  });

  it('never deletes the request body file, which is a tracked file of the project', async () => {
    const project = makeTrafficProject();
    capture();
    await run(makeCtx(project), ['discover']);
    expect(readFileSync(join(project.root, BODY_PATH), 'utf8')).toBe(BODY);
  });

  it('refuses a body file that is not a regular file under .kiro/, and a body on a GET request', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    const output = capture();
    const ctx = makeCtx(project, { spawn: spawnFn });
    ctx.manifest.requests = { discover: { endpoint: 'mcp', method: 'POST', body: '.kiro/agent-deploy/requests/missing.json' } };
    await expect(run(ctx, ['discover'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: body file of request discover is not a regular file under .kiro/']);
    jest.restoreAllMocks();
    const second = capture();
    ctx.manifest.requests = { discover: { endpoint: 'mcp', method: 'GET', body: BODY_PATH } };
    await expect(run(ctx, ['discover'])).resolves.toBe(1);
    expect(second.err()).toEqual(['STOP: request discover has a body but its method is not POST']);
    expect(calls).toHaveLength(0);
  });

  it('resolveBodyFile accepts a regular file under .kiro/ and refuses links out of .kiro/, directories, and large files', () => {
    const project = makeTrafficProject();
    expect(resolveBodyFile(project.root, BODY_PATH)).toBe(join(project.root, BODY_PATH));
    writeFileSync(join(project.root, 'outside.json'), '{}');
    symlinkSync(join(project.root, 'outside.json'), join(project.root, '.kiro', 'agent-deploy', 'requests', 'link.json'));
    expect(resolveBodyFile(project.root, '.kiro/agent-deploy/requests/link.json')).toBeNull();
    expect(resolveBodyFile(project.root, '.kiro/agent-deploy/requests')).toBeNull();
    expect(resolveBodyFile(project.root, '.kiro/agent-deploy/requests/none.json')).toBeNull();
    expect(resolveBodyFile(project.root, 'outside.json')).toBeNull();
    writeFileSync(join(project.root, '.kiro', 'big.json'), 'x'.repeat(MAX_BODY_BYTES + 1));
    expect(resolveBodyFile(project.root, '.kiro/big.json')).toBeNull();
  });
});

describe('request: the origin-protection note (Requirement 8.3)', () => {
  async function runWith(status, { host = EXECUTE_API_HOST, parameters = { ApiOriginProtection: 'true' } } = {}) {
    const project = makeTrafficProject();
    const naming = stubNaming({ host, url: `https://${host}/mcp/v1`, parameters });
    const output = capture();
    const { spawnFn } = makeSpawn({ status });
    const code = await run(makeCtx(project, { naming, spawn: spawnFn }), ['discover']);
    return { code, output, project, naming };
  }

  it.each(['401', '403'])('prints note: origin protection for a %s from an execute-api host, and counts it as a request', async (status) => {
    const { code, output, project } = await runWith(status);
    expect(code).toBe(0);
    expect(output.out()).toEqual([`${formatUtc(NOW)} test discover http=${status} curl_exit=0 ${ORIGIN_NOTE}`]);
    expect(ORIGIN_NOTE).toBe('note: origin protection');
    // The log line has the plain form, and the request counts toward the cap.
    expect(readLog(project)).toEqual([`${formatUtc(NOW)} test discover http=${status} curl_exit=0`]);
    expect(countHourLines(readLog(project), NOW)).toBe(1);
  });

  it('adds no note for a 401 or 403 from a host that is not an execute-api host', async () => {
    for (const status of ['401', '403']) {
      const { output } = await runWith(status, { host: 'd111111abcdef8.cloudfront.net' });
      expect(output.out()[0]).toMatch(/curl_exit=0$/);
      jest.restoreAllMocks();
    }
  });

  it('adds no note for other statuses, and does not look up the parameter for them', async () => {
    for (const status of ['200', '404', '500', '000']) {
      const { output, naming } = await runWith(status);
      expect(output.out()[0]).not.toContain('note:');
      expect(naming.parameter).not.toHaveBeenCalled();
      jest.restoreAllMocks();
    }
  });

  it('adds no note when origin protection is off or the parameter is absent', async () => {
    for (const parameters of [{ ApiOriginProtection: 'false' }, {}]) {
      const { output, naming } = await runWith('401', { parameters });
      expect(output.out()[0]).not.toContain('note:');
      expect(naming.parameter).toHaveBeenCalledWith('network', 'ApiOriginProtection');
      jest.restoreAllMocks();
    }
  });

  it('isExecuteApiHost matches only <id>.execute-api.<region>.amazonaws.com', () => {
    expect(isExecuteApiHost(EXECUTE_API_HOST)).toBe(true);
    expect(isExecuteApiHost(`${EXECUTE_API_HOST}:443`)).toBe(true);
    for (const bad of ['api.example.com', 'execute-api.us-east-1.amazonaws.com', `evil.com/${EXECUTE_API_HOST}`,
      'abc.execute-api.us-east-1.amazonaws.com.evil.com', 'abc.execute-api.us-east-1.example.com', '', undefined]) {
      expect(isExecuteApiHost(bad)).toBe(false);
    }
  });
});

describe('request: a keyed request (Requirement 4.2)', () => {
  function keyedCtx(project, spawn, withSecret) {
    const ctx = makeCtx(project, { spawn, withSecret });
    ctx.manifest.requests = { discover: { ...ctx.manifest.requests.discover, apiKeyVariable: 'MCP_API_KEY' } };
    return ctx;
  }

  it('reads the Secret by name and gives it to curl on stdin only', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    const withSecret = jest.fn(async (name, fn) => fn(KEY_VALUE));
    const output = capture();
    await expect(run(keyedCtx(project, spawnFn, withSecret), ['discover'])).resolves.toBe(0);
    expect(withSecret).toHaveBeenCalledTimes(1);
    expect(withSecret.mock.calls[0][0]).toBe('MCP_API_KEY');
    const [call] = calls;
    expect(call.stdin).toBe(`header = "x-api-key: ${KEY_VALUE}"\n`);
    // >! The value is nowhere else a process could see it: argv, environment, output, log, files.
    expect(JSON.stringify(call.args)).not.toContain(KEY_VALUE);
    expect(JSON.stringify(call.options)).not.toContain(KEY_VALUE);
    expect(JSON.stringify(output.out())).not.toContain(KEY_VALUE);
    expect(JSON.stringify(output.err())).not.toContain(KEY_VALUE);
    expect(readLog(project).join('\n')).not.toContain(KEY_VALUE);
    expect(readFileSync(join(project.root, '.agent-run', HOSTS_FILE), 'utf8')).not.toContain(KEY_VALUE);
    expect(call.args).toContain('--config');
    expect(call.args[call.args.indexOf('--config') + 1]).toBe('-');
  });

  it('escapes a quote and a backslash in the key, and refuses a key with a control character', async () => {
    const project = makeTrafficProject();
    const quoted = makeSpawn();
    capture();
    await run(keyedCtx(project, quoted.spawnFn, async (name, fn) => fn('a"b\\c')), ['discover']);
    expect(quoted.calls[0].stdin).toBe('header = "x-api-key: a\\"b\\\\c"\n');
    jest.restoreAllMocks();
    const refused = makeSpawn();
    const output = capture();
    await expect(run(keyedCtx(project, refused.spawnFn, async (name, fn) => fn('a\nheader = "x: y"')), ['discover'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: MCP_API_KEY cannot be sent as a header']);
    expect(refused.calls).toHaveLength(0);
    expect(JSON.stringify(output.err())).not.toContain('x: y');
  });

  it('sends nothing and records nothing when the Secret cannot be read', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    capture();
    const withSecret = async () => {
      throw new SecretError('MCP_API_KEY is not defined', 1);
    };
    await expect(run(keyedCtx(project, spawnFn, withSecret), ['discover'])).rejects.toBeInstanceOf(SecretError);
    expect(calls).toHaveLength(0);
    expect(readLog(project)).toEqual([]);
  });

  it('sends an unkeyed request with an empty stdin and never asks for a Secret', async () => {
    const project = makeTrafficProject();
    const { spawnFn, calls } = makeSpawn();
    const withSecret = jest.fn();
    capture();
    await run(makeCtx(project, { spawn: spawnFn, withSecret }), ['discover']);
    expect(withSecret).not.toHaveBeenCalled();
    expect(calls[0].stdin).toBe('');
  });
});

describe('request: the first 5xx of a Run (Requirement 12.3)', () => {
  it('stores first5xx:<stage> once, only when a Run exists', async () => {
    const project = makeTrafficProject();
    capture();
    // No Run: a 503 is printed and nothing else happens.
    await expect(run(makeCtx(project, { spawn: makeSpawn({ status: '503' }).spawnFn }), ['discover'])).resolves.toBe(0);
    jest.restoreAllMocks();
    withRun(project);
    const options = { stages: ['test', 'beta'] };
    capture();
    await run(makeCtx(project, { spawn: makeSpawn({ status: '200' }).spawnFn, now: NOW + 1000 }), ['discover']);
    expect(getStateValue(project.root, 'first5xx:test', options)).toBeNull();
    await run(makeCtx(project, { spawn: makeSpawn({ status: '503' }).spawnFn, now: NOW + 2000 }), ['discover']);
    expect(getStateValue(project.root, 'first5xx:test', options)).toBe(formatUtc(NOW + 2000));
    await run(makeCtx(project, { spawn: makeSpawn({ status: '502' }).spawnFn, now: NOW + 3000 }), ['discover']);
    expect(getStateValue(project.root, 'first5xx:test', options)).toBe(formatUtc(NOW + 2000));
  });
});

describe('request: the hourly cap (Requirement 8.2 and P9)', () => {
  const lineAt = (ms, stage = 'test') => `${formatUtc(ms)} ${stage} discover http=200 curl_exit=0`;

  it('countHourLines counts only well-formed lines of the current UTC hour', () => {
    const lines = [
      lineAt(NOW - 60000), lineAt(NOW), lineAt(NOW - 3600000), lineAt(NOW + 3600000),
      'garbage', '', `${formatUtc(NOW)} test discover http=20 curl_exit=0`, `${formatUtc(NOW)} test discover http=200`
    ];
    expect(countHourLines(lines, NOW)).toBe(2);
    expect(hourOf(NOW)).toBe('2026-12-16T10');
    expect(capReached(lines, NOW, 2)).toBe(true);
    expect(capReached(lines, NOW, 3)).toBe(false);
  });

  it('prints STOP: hourly cap and sends nothing when the log already holds the cap for this hour', async () => {
    const project = makeTrafficProject();
    ensureRunRoot(project.root);
    appendRunRootLine(project.root, 'requests-test.log', lineAt(NOW - 120000));
    appendRunRootLine(project.root, 'requests-test.log', lineAt(NOW - 60000));
    const { spawnFn, calls } = makeSpawn();
    const output = capture();
    await expect(run(makeCtx(project, { spawn: spawnFn, caps: { requestsPerStageHour: 2, correctivePushes: 3 } }), ['discover'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: hourly cap']);
    expect(calls).toHaveLength(0);
    expect(readLog(project)).toHaveLength(2);
    // The next UTC hour starts a new count.
    jest.restoreAllMocks();
    capture();
    await expect(run(makeCtx(project, { spawn: spawnFn, now: NOW + 3600000, caps: { requestsPerStageHour: 2, correctivePushes: 3 } }), ['discover'])).resolves.toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('counts the log of the Stage only, and the default cap is 45', async () => {
    const project = makeTrafficProject();
    ensureRunRoot(project.root);
    for (let index = 0; index < 5; index += 1) {
      appendRunRootLine(project.root, 'requests-beta.log', lineAt(NOW - index * 1000, 'beta'));
    }
    const { spawnFn, calls } = makeSpawn();
    capture();
    await expect(run(makeCtx(project, { spawn: spawnFn, caps: { requestsPerStageHour: 5, correctivePushes: 3 } }), ['discover'])).resolves.toBe(0);
    expect(calls).toHaveLength(1);
    expect(makeCtx(project).manifest.caps.requestsPerStageHour).toBe(45);
  });

  it('P9 (in process): for any log history, the request that would be number cap+1 in an hour is never sent', async () => {
    const project = makeTrafficProject();
    const root = project.root;
    const hourOfMs = (ms) => Math.floor(ms / 3600000);
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 10 }),
      fc.array(fc.record({ minutesAgo: fc.integer({ min: 0, max: 200 }), junk: fc.boolean() }), { maxLength: 14 }),
      fc.integer({ min: 0, max: 8 }),
      async (cap, history, attempts) => {
        rmSync(join(root, '.agent-run', 'requests-test.log'), { force: true });
        const lines = [];
        let initial = 0;
        for (const { minutesAgo, junk } of history) {
          const time = NOW - minutesAgo * 60000;
          lines.push(lineAt(time));
          if (hourOfMs(time) === hourOfMs(NOW)) {
            initial += 1;
          }
          if (junk) {
            lines.push('not a log line');
          }
        }
        ensureRunRoot(root);
        if (lines.length > 0) {
          writeFileSync(join(root, '.agent-run', 'requests-test.log'), `${lines.join('\n')}\n`, { mode: 0o600 });
        }
        const { spawnFn, calls } = makeSpawn();
        const ctx = makeCtx(project, { spawn: spawnFn, caps: { requestsPerStageHour: cap, correctivePushes: 3 } });
        const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        try {
          for (let attempt = 0; attempt < attempts; attempt += 1) {
            await run(ctx, ['discover']);
          }
        } finally {
          stdout.mockRestore();
          stderr.mockRestore();
        }
        const sent = calls.length;
        // Sends in this hour never raise the count above the cap, and stop exactly at it.
        expect(sent).toBe(Math.max(0, Math.min(attempts, cap - initial)));
        const inHour = readLog(project).filter((entry) => hourOfMs(Date.parse(entry.slice(0, 20))) === hourOfMs(NOW) && entry.endsWith('curl_exit=0')).length;
        expect(inHour).toBe(initial + sent);
        expect(inHour <= Math.max(cap, initial)).toBe(true);
      }
    ), fcOptions(50));
  }, 120000);
});

// The spawning tests: the real Shim, the fake `aws`, and the fake `curl`.
function prepareShim(project, { url = `${URL_TEXT.replace('/mcp/v1', '/')}`, protection = 'false', status = '200', curlExit = '0' } = {}) {
  project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
  project.writeFixture('cloudformation.describe-stacks.json', JSON.stringify({
    Outputs: [{ OutputKey: 'CustomURLForApi', OutputValue: url }],
    Parameters: [{ ParameterKey: 'ApiOriginProtection', ParameterValue: protection }]
  }));
  project.writeFixture('curl.status', status);
  project.writeFixture('curl.exit', curlExit);
}

function tmpEntries(project) {
  return readdirSync(join(project.home, 'tmp'));
}

describe('request through the Shim (fake aws and fake curl)', () => {
  it('prints the masked line, appends the plain line, hashes the host, and leaves no file in TMPDIR', async () => {
    const project = makeTrafficProject();
    prepareShim(project);
    const result = await project.run(['test', 'request', 'discover']);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    // The Stage value `test` is masked in output; the log file keeps the plain Stage name.
    expect(result.stdout.trim()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \$\{STAGE_ID\} discover http=200 curl_exit=0$/);
    expect(readLog(project)).toHaveLength(1);
    expect(readLog(project)[0]).toMatch(LOG_LINE);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
    expect(readRunRootLines(project.root, HOSTS_FILE)).toEqual([createHash('sha256').update(HOST).digest('hex')]);
    expect(project.curlLog()).toEqual(['header-count=0']);
    expect(tmpEntries(project).filter((name) => name.startsWith('ad-request-'))).toEqual([]);
    // The AWS calls: the identity pre-check and one describe-stacks for the network stack.
    const services = project.awsLog().map((call) => `${call.argv[0]} ${call.argv[1]}`);
    expect(services).toEqual(['sts get-caller-identity', 'cloudformation describe-stacks']);
  }, 60000);

  it('adds the origin-protection note for a 401 from an execute-api host when ApiOriginProtection is true', async () => {
    const project = makeTrafficProject();
    prepareShim(project, { url: `https://${EXECUTE_API_HOST}/`, protection: 'true', status: '401' });
    const result = await project.run(['test', 'request', 'discover']);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toMatch(/http=401 curl_exit=0 note: origin protection$/);
    expect(readLog(project)[0]).toMatch(/http=401 curl_exit=0$/);
  }, 60000);

  it('prints no note for a 403 when ApiOriginProtection is false, and none for a 401 from a custom domain', async () => {
    const off = makeTrafficProject();
    prepareShim(off, { url: `https://${EXECUTE_API_HOST}/`, protection: 'false', status: '403' });
    const first = await off.run(['test', 'request', 'discover']);
    expect(first.stdout.trim()).toMatch(/http=403 curl_exit=0$/);
    const custom = makeTrafficProject();
    prepareShim(custom, { protection: 'true', status: '401' });
    const second = await custom.run(['test', 'request', 'discover']);
    expect(second.stdout.trim()).toMatch(/http=401 curl_exit=0$/);
  }, 60000);

  it('exits 1 and records curl_exit when curl fails, and leaves no response file', async () => {
    const project = makeTrafficProject();
    prepareShim(project, { status: '000', curlExit: '7' });
    const result = await project.run(['test', 'request', 'discover']);
    expect(result.code).toBe(1);
    expect(readLog(project)[0]).toMatch(/http=000 curl_exit=7$/);
    expect(tmpEntries(project).filter((name) => name.startsWith('ad-request-'))).toEqual([]);
  }, 60000);

  it('sends a keyed request with the key on curl stdin only', async () => {
    const project = makeTrafficProject({
      manifest: { requests: { discover: { apiKeyVariable: 'MCP_API_KEY' } } },
      // A path with a `test` segment is refused (Requirement 4.6), so the key lives outside it.
      stageValues: { test: { MCP_API_KEY: 'ssm:/DEV/demoapp/mcp-api-key' } }
    });
    prepareShim(project);
    project.writeFixture('ssm.get-parameter.json', JSON.stringify(['SecureString', KEY_VALUE]));
    const result = await project.run(['test', 'request', 'discover']);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    // One header reached curl's stdin (the fake counts the `header` lines it read there).
    expect(project.curlLog()).toEqual(['header-count=1']);
    // The value is in no output, log, AWS argument, or temporary file.
    const everything = [
      result.stdout, result.stderr, readLog(project).join('\n'), JSON.stringify(project.awsLog()),
      readFileSync(join(project.root, '.agent-run', HOSTS_FILE), 'utf8'), project.curlLog().join('\n')
    ].join('\n');
    expect(everything).not.toContain(KEY_VALUE);
    for (const name of tmpEntries(project)) {
      expect(name.startsWith('ad-request-')).toBe(false);
    }
    // The Secret was read once, by path, with decryption.
    const ssm = project.awsLog().filter((call) => call.argv[0] === 'ssm');
    expect(ssm).toHaveLength(1);
    expect(ssm[0].argv).toEqual(expect.arrayContaining(['get-parameter', '--with-decryption']));
  }, 60000);

  it('stops with STOP: busy test while another process holds the Stage lock, and sends nothing', async () => {
    const project = makeTrafficProject();
    prepareShim(project);
    const lock = acquireLock(project.root, 'test', 'test request');
    try {
      const result = await project.run(['test', 'request', 'discover']);
      expect(result.code).toBe(1);
      // The Stage name is the STAGE_ID value, so the masker prints it as `${STAGE_ID}`.
      expect(result.stderr).toContain('STOP: busy ${STAGE_ID}');
      expect(project.curlLog()).toEqual([]);
      expect(readLog(project)).toEqual([]);
    } finally {
      lock.release();
    }
    const after = await project.run(['test', 'request', 'discover']);
    expect(after.code).toBe(0);
  }, 60000);

  it('refuses a request id that is not in the Manifest with exit 2 and sends nothing', async () => {
    const project = makeTrafficProject();
    prepareShim(project);
    const result = await project.run(['test', 'request', 'other']);
    expect(result.code).toBe(2);
    expect(project.curlLog()).toEqual([]);
  }, 60000);

  it('P9 (spawning, 10 runs): the fake curl is called at most the cap in an hour', async () => {
    let skipped = 0;
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 0, max: 2 }),
      async (cap, extra) => {
        const project = makeTrafficProject({ manifest: { caps: { requestsPerStageHour: cap } } });
        prepareShim(project);
        const startHour = hourOf(Date.now());
        const attempts = cap + extra;
        const codes = [];
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          codes.push((await project.run(['test', 'request', 'discover'])).code);
        }
        try {
          if (hourOf(Date.now()) !== startHour) {
            // The UTC hour changed during the run, so the count restarted. Nothing to assert.
            skipped += 1;
            return;
          }
          expect(project.curlLog()).toHaveLength(Math.min(attempts, cap));
          expect(codes.slice(0, cap).every((code) => code === 0)).toBe(true);
          expect(codes.slice(cap).every((code) => code === 1)).toBe(true);
          expect(readLog(project)).toHaveLength(Math.min(attempts, cap));
        } finally {
          project.cleanup();
          projects.splice(projects.indexOf(project), 1);
        }
      }
    ), fcOptions(10));
    expect(skipped).toBeLessThanOrEqual(10);
  }, 120000);
});
