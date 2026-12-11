/**
 * Run helper for the post-deploy script tests.
 *
 * Runs a real script from postdeploy-scripts/ in a temporary root that looks like the
 * repository (application-infrastructure/ is a symlink to the real directory), with stub
 * `aws` and `pandoc` commands first on PATH and an environment built from an allowlist.
 * The scripts are not changed.
 *
 * Linux only: 03-generate-markdown-docs.sh uses GNU sed (`sed -i '0,/re/'`, line 93) and
 * `grep -P` (line 144). The suites run in CodeBuild and on Linux workstations; on macOS
 * the 03 tests fail.
 *
 * No network, no AWS, no .env: the helper never reads process.env for the child.
 *
 * Validates: 0-0-8-revive-postdeploy-tests Requirements 3.1 to 3.9
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of application-infrastructure/. */
export const INFRA_DIR = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
/** Absolute path of postdeploy-scripts/. */
export const SCRIPTS_DIR = path.join(INFRA_DIR, 'postdeploy-scripts');
/** Absolute path of tests/postdeploy/fixtures/. */
export const FIXTURES_DIR = path.resolve(fileURLToPath(new URL('../fixtures/', import.meta.url)));

/** Largest timeout for one spawn, in milliseconds. */
const MAX_SPAWN_TIMEOUT_MS = 30000;
/** Separator between fields in the stub log (ASCII unit separator). */
const FIELD_SEPARATOR = '\x1f';

/**
 * Obviously fake values used for every run. None of them names a real resource.
 *
 * @type {Readonly<Object.<string,string>>}
 */
export const FAKE = Object.freeze({
  PREFIX: 'fakeprefix',
  PROJECT_ID: 'fake-project',
  STAGE_ID: 'fakestage',
  S3_STATIC_HOST_BUCKET: 'fake-static-bucket-not-real',
  AWS_REGION: 'xx-fake-1',
  STUB_REST_API_ID: 'fakeapi0001',
  STUB_API_STAGE_NAME: 'fakebase',
  STUB_USER_POOL_ID: 'xx-fake-1_FakePool0',
  STUB_CLIENT_ID: 'fakeclientid0001'
});

/** Variables a caller may set, besides names matching STUB_PATTERN. */
const CALLER_VARIABLES = Object.freeze([
  'PREFIX',
  'PROJECT_ID',
  'STAGE_ID',
  'S3_STATIC_HOST_BUCKET',
  'PUBLIC_DOC_DIRS'
]);
const STUB_PATTERN = /^STUB_[A-Z0-9_]+$/;
const SCRIPT_NAME_PATTERN = /^[0-9]{2}-[a-z0-9-]+\.sh$/;

// The stubs append one line per call: the program name and each argument, each followed by
// the unit separator. The doubled backslash keeps `\x1f` literal for bash's printf.
const AWS_STUB = String.raw`#!/bin/bash
# Test stub for the AWS CLI (tests/postdeploy). It never calls AWS.
# >! Logs every call so the test can prove the stub, not the real CLI, ran
{ printf 'aws\x1f'; for a in "$@"; do printf '%s\x1f' "$a"; done; printf '\n'; } >> "\${STUB_LOG:?}"
case "$1 $2" in
  "cloudformation describe-stack-resource")
    case " $* " in
      *" --logical-resource-id WebApi "*) printf '%s\n' "\${STUB_REST_API_ID:?}" ;;
      *" --logical-resource-id CognitoUserPool "*) printf '%s\n' "\${STUB_USER_POOL_ID:?}" ;;
      *" --logical-resource-id CognitoUserPoolClient "*) printf '%s\n' "\${STUB_CLIENT_ID:?}" ;;
      *) echo "stub aws: unexpected logical resource id" >&2; exit 99 ;;
    esac
    ;;
  "cloudformation describe-stacks") printf '%s\n' "\${STUB_API_STAGE_NAME:?}" ;;
  "apigateway get-export") cp "\${STUB_EXPORT_FILE:?}" "\${@: -1}" ;;
  "s3 sync") exit "\${STUB_S3_SYNC_EXIT:-0}" ;;
  *) echo "stub aws: unexpected call: $1 $2" >&2; exit 99 ;;
esac
`.replaceAll('\\$', '$');

const PANDOC_STUB = String.raw`#!/bin/bash
# Test stub for pandoc (tests/postdeploy): wraps the input in a minimal HTML page.
{ printf 'pandoc\x1f'; for a in "$@"; do printf '%s\x1f' "$a"; done; printf '\n'; } >> "\${STUB_LOG:?}"
input="" output="" title=""
while (($#)); do
  case "$1" in
    --output) output="$2"; shift 2 ;;
    --metadata) title="\${2#title=}"; shift 2 ;;
    --to) shift 2 ;;
    --*) shift ;;
    *) input="$1"; shift ;;
  esac
done
[[ -n "\${input}" && -n "\${output}" ]] || { echo "stub pandoc: missing input or --output" >&2; exit 99; }
{ printf '<html><head><title>%s</title></head><body>\n' "\${title}"; cat "\${input}"; printf '</body></html>\n'; } > "\${output}"
`.replaceAll('\\$', '$');

/**
 * Resolve a path under the sandbox's repository directory.
 *
 * @param {string} repoDir - Absolute path of the sandbox repository directory
 * @param {string} relative - Path relative to repoDir
 * @returns {string} Absolute path inside repoDir
 * @throws {Error} If the path escapes repoDir
 */
function resolveInside(repoDir, relative) {
  // >! Reject absolute paths and any path that leaves the sandbox (directory traversal)
  const resolved = path.resolve(repoDir, relative);
  const fromRepo = path.relative(repoDir, resolved);
  if (path.isAbsolute(relative) || fromRepo === '..' || fromRepo.startsWith(`..${path.sep}`)) {
    throw new Error(`run-script: path escapes the sandbox: ${relative}`);
  }
  return resolved;
}

/**
 * Write one fixture entry: file text, or a copy of an existing file.
 *
 * @param {string} target - Absolute destination path (already checked)
 * @param {string|{copyFrom: string}} value - File text or `{ copyFrom: absolutePath }`
 * @returns {void}
 */
function writeEntry(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (typeof value === 'string') {
    fs.writeFileSync(target, value);
  } else if (value && typeof value.copyFrom === 'string') {
    fs.copyFileSync(value.copyFrom, target);
  } else {
    throw new Error(`run-script: bad fixture value for ${target}`);
  }
}

/**
 * Create the stub programs in the sandbox's stub directory.
 *
 * @param {string} stubDir - Absolute path of the stub directory
 * @returns {void}
 */
function writeStubs(stubDir) {
  fs.writeFileSync(path.join(stubDir, 'aws'), AWS_STUB, { mode: 0o755 });
  fs.writeFileSync(path.join(stubDir, 'pandoc'), PANDOC_STUB, { mode: 0o755 });
  // The same Node as Jest runs resolve-and-render-spec.js and apply-settings.js
  fs.symlinkSync(process.execPath, path.join(stubDir, 'node'));
}

/**
 * Build the child environment from an allowlist.
 *
 * Callers may set only PREFIX, PROJECT_ID, STAGE_ID, S3_STATIC_HOST_BUCKET, PUBLIC_DOC_DIRS,
 * and names starting with `STUB_`. A caller value of `null` removes a default (for example
 * to test a missing variable). Any other name throws.
 *
 * @param {{root: string, stubDir: string, stubLog: string}} sandbox - Sandbox from createSandbox
 * @param {Object.<string,(string|null)>} [variables] - Variables to add or override
 * @returns {Object.<string,string>} Environment for the child process
 * @throws {Error} `run-script: variable not allowed: <name>` for a name outside the allowlist
 * @example
 * const env = buildEnv(sandbox, { PREFIX: 'acme' });
 */
export function buildEnv(sandbox, variables = {}) {
  // >! Built from an allowlist. process.env is never read or spread, so CodeBuild's container
  // >! credentials (AWS_CONTAINER_CREDENTIALS_RELATIVE_URI) and the real S3_STATIC_HOST_BUCKET
  // >! cannot reach a script.
  const env = {
    // >! Stub directory first; /usr/local/bin (where the real aws CLI usually is) is not on PATH
    PATH: `${sandbox.stubDir}:/usr/bin:/bin`,
    HOME: sandbox.root,
    LC_ALL: 'C',
    // >! The only AWS_* variables: a fake region, no config or credentials file, and
    // >! no instance metadata fallback, so a real AWS CLI could find no credentials
    AWS_REGION: FAKE.AWS_REGION,
    AWS_CONFIG_FILE: '/dev/null',
    AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
    AWS_EC2_METADATA_DISABLED: 'true',
    PREFIX: FAKE.PREFIX,
    PROJECT_ID: FAKE.PROJECT_ID,
    STAGE_ID: FAKE.STAGE_ID,
    S3_STATIC_HOST_BUCKET: FAKE.S3_STATIC_HOST_BUCKET,
    STUB_REST_API_ID: FAKE.STUB_REST_API_ID,
    STUB_API_STAGE_NAME: FAKE.STUB_API_STAGE_NAME,
    STUB_USER_POOL_ID: FAKE.STUB_USER_POOL_ID,
    STUB_CLIENT_ID: FAKE.STUB_CLIENT_ID,
    STUB_EXPORT_FILE: path.join(FIXTURES_DIR, 'openapi-sample.json')
  };
  for (const [name, value] of Object.entries(variables)) {
    // >! Allowlist check: reject AWS_*, PATH, HOME, and every other name
    if (!CALLER_VARIABLES.includes(name) && !STUB_PATTERN.test(name)) {
      throw new Error(`run-script: variable not allowed: ${name}`);
    }
    if (value === null) {
      delete env[name];
    } else if (typeof value === 'string') {
      env[name] = value;
    } else {
      throw new Error(`run-script: variable must be a string or null: ${name}`);
    }
  }
  // The stub log location is not caller-controlled
  env.STUB_LOG = sandbox.stubLog;
  return env;
}

/**
 * Check that aws, pandoc, and node resolve to the stub directory.
 *
 * @param {{root: string, stubDir: string, stubLog: string}} sandbox - Sandbox from createSandbox
 * @returns {void}
 * @throws {Error} If any of the three programs resolves outside the stub directory
 */
function checkResolution(sandbox) {
  // >! Even if /usr/bin holds an aws binary, this proves the stub comes first before any
  // >! script runs. The command is a fixed literal; no input reaches a shell string.
  const output = execFileSync(
    'bash',
    ['-c', 'command -v aws; command -v pandoc; command -v node'],
    { env: buildEnv(sandbox, {}), encoding: 'utf8', stdio: 'pipe', timeout: 10000 }
  );
  const found = output.trim().split('\n');
  const expected = ['aws', 'pandoc', 'node'].map((name) => path.join(sandbox.stubDir, name));
  if (found.length !== 3 || found.some((line, index) => line !== expected[index])) {
    throw new Error(`run-script: aws, pandoc, and node must resolve to ${sandbox.stubDir}/`);
  }
}

/**
 * Create a temporary root, lay out the fixtures, and install the stubs.
 *
 * Layout: `root/repo` (the script's working directory, with `application-infrastructure`
 * symlinked to the real directory), `root/stub` (stub programs), `root/stub-calls.log`.
 *
 * @param {Object} [options] - Fixture options
 * @param {Object.<string,(string|{copyFrom: string})>} [options.docs] - Files under `docs/end-user/`
 * @param {Object.<string,(string|{copyFrom: string})>} [options.staging] - Files under `build/staging/`
 * @param {Object.<string,(string|{copyFrom: string})>} [options.files] - Files anywhere under the repo directory
 * @returns {{root: string, repoDir: string, stubDir: string, stubLog: string}} The sandbox
 * @throws {Error} If a fixture path escapes the repo directory or the stubs do not come first on PATH
 * @example
 * const sandbox = createSandbox({ docs: { 'tools/README.md': '# Tools\n' } });
 */
export function createSandbox({ docs = {}, staging = {}, files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'postdeploy-run-'));
  const repoDir = path.join(root, 'repo');
  const stubDir = path.join(root, 'stub');
  const stubLog = path.join(root, 'stub-calls.log');
  const sandbox = { root, repoDir, stubDir, stubLog };
  try {
    fs.mkdirSync(repoDir);
    fs.mkdirSync(stubDir);
    fs.writeFileSync(stubLog, '');
    fs.symlinkSync(INFRA_DIR, path.join(repoDir, 'application-infrastructure'));
    const groups = [
      ['docs/end-user', docs],
      ['build/staging', staging],
      ['.', files]
    ];
    for (const [base, entries] of groups) {
      for (const [relative, value] of Object.entries(entries)) {
        writeEntry(resolveInside(repoDir, path.join(base, relative)), value);
      }
    }
    writeStubs(stubDir);
    checkResolution(sandbox);
  } catch (error) {
    removeSandbox(sandbox);
    throw error;
  }
  return sandbox;
}

/**
 * Remove the sandbox, including when a test failed.
 *
 * @param {{root: string}} sandbox - Sandbox from createSandbox
 * @returns {void}
 */
export function removeSandbox(sandbox) {
  // >! rmSync unlinks the application-infrastructure symlink and does not follow it,
  // >! so the real directory is never removed
  fs.rmSync(sandbox.root, { recursive: true, force: true });
}

/**
 * Run `fn` with a new sandbox and remove the sandbox afterwards.
 *
 * @param {Object} options - Options for createSandbox
 * @param {function(Object): *} fn - Function that receives the sandbox
 * @returns {*} The return value of fn
 */
export function withSandbox(options, fn) {
  const sandbox = createSandbox(options);
  try {
    return fn(sandbox);
  } finally {
    removeSandbox(sandbox);
  }
}

/**
 * Parse the stub log.
 *
 * @param {{stubLog: string}} sandbox - Sandbox from createSandbox
 * @returns {Array.<{program: string, args: string[]}>} Calls in order
 */
export function readStubLog(sandbox) {
  const text = fs.readFileSync(sandbox.stubLog, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const fields = line.split(FIELD_SEPARATOR);
      fields.pop(); // every field, including the last, is followed by the separator
      const [program, ...args] = fields;
      return { program, args };
    });
}

/**
 * List regular files under a directory, without following symlinks.
 *
 * @param {string} dir - Absolute directory path
 * @returns {string[]} Sorted POSIX paths relative to dir
 */
export function listFiles(dir) {
  const result = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) {
      return;
    }
    for (const entry of fs.readdirSync(current)) {
      const full = path.join(current, entry);
      const stat = fs.lstatSync(full);
      // >! Symlinks are skipped, so the walk never enters the real application-infrastructure
      if (stat.isSymbolicLink()) {
        continue;
      }
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.isFile()) {
        result.push(path.relative(dir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(dir);
  return result.sort();
}

/**
 * Hash every regular file under a directory.
 *
 * @param {string} dir - Absolute directory path
 * @returns {Map.<string,string>} Relative path to SHA-256 hex digest
 */
export function hashFiles(dir) {
  const hashes = new Map();
  for (const relative of listFiles(dir)) {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, relative))).digest('hex');
    hashes.set(relative, digest);
  }
  return hashes;
}

/**
 * Run one numbered post-deploy script in the sandbox.
 *
 * @param {{repoDir: string, root: string, stubDir: string, stubLog: string}} sandbox - Sandbox from createSandbox
 * @param {string} scriptName - File name in postdeploy-scripts/, for example `01-export-api-spec.sh`
 * @param {Object.<string,(string|null)>} [variables] - Variables for buildEnv
 * @param {{timeout?: number}} [options] - Timeout in milliseconds, at most 30000
 * @returns {{status: number, stdout: string, stderr: string, calls: Array, files: string[]}} Result
 * @throws {Error} For a bad script name, a timeout, or a signal
 * @example
 * const result = runScript(sandbox, '04-consolidate-and-deploy.sh', {});
 */
export function runScript(sandbox, scriptName, variables = {}, options = {}) {
  // >! Validate the script name against the numbered-script pattern and the real directory
  if (!SCRIPT_NAME_PATTERN.test(scriptName) || !fs.existsSync(path.join(SCRIPTS_DIR, scriptName))) {
    throw new Error(`run-script: not a post-deploy script: ${scriptName}`);
  }
  const timeout = options.timeout ?? MAX_SPAWN_TIMEOUT_MS;
  if (!Number.isInteger(timeout) || timeout <= 0 || timeout > MAX_SPAWN_TIMEOUT_MS) {
    throw new Error(`run-script: timeout must be 1 to ${MAX_SPAWN_TIMEOUT_MS} ms`);
  }
  const env = buildEnv(sandbox, variables);
  // Each run starts with an empty stub log, so `calls` holds this run's calls only
  fs.writeFileSync(sandbox.stubLog, '');
  // stderr goes to a file so it is captured on success as well as on failure
  const stderrFile = path.join(sandbox.root, 'stderr.log');
  const stderrFd = fs.openSync(stderrFile, 'w');
  let status = 0;
  let stdout = '';
  try {
    // >! execFileSync with an argument array: no shell string, no interpretation of the path
    stdout = execFileSync('bash', [`application-infrastructure/postdeploy-scripts/${scriptName}`], {
      cwd: sandbox.repoDir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', stderrFd],
      timeout
    });
  } catch (error) {
    // A non-zero exit is a result; a timeout, a signal, or a failed spawn is an error
    if (typeof error.status !== 'number' || error.signal) {
      throw error;
    }
    status = error.status;
    stdout = error.stdout ?? '';
  } finally {
    fs.closeSync(stderrFd);
  }
  const stderr = fs.readFileSync(stderrFile, 'utf8');
  return { status, stdout, stderr, calls: readStubLog(sandbox), files: listFiles(sandbox.repoDir) };
}

/**
 * Calls made to one program.
 *
 * @param {Array.<{program: string, args: string[]}>} calls - Calls from a Result
 * @param {'aws'|'pandoc'} program - Program name
 * @returns {Array.<{program: string, args: string[]}>} The calls to that program, in order
 */
export function callsOf(calls, program) {
  return calls.filter((call) => call.program === program);
}

/**
 * The `aws` calls a script is expected to make.
 *
 * `02` and `03` make none (`03` calls `pandoc`, once per Markdown file; tests count those with
 * callsOf). Compare with `callsOf(result.calls, 'aws')` using `toEqual`, so a missing or an
 * extra call fails.
 *
 * @param {string} scriptName - Script file name, `01`, `02`, `03`, or `04`
 * @param {Object.<string,string>} [variables] - The variables given to runScript
 * @returns {Array.<{program: string, args: string[]}>} Expected `aws` calls in order
 * @throws {Error} For a script without expectations
 */
export function expectedCalls(scriptName, variables = {}) {
  const value = (name) => variables[name] ?? FAKE[name];
  const stackName = `${value('PREFIX')}-${value('PROJECT_ID')}-${value('STAGE_ID')}-application`;
  const aws = (...args) => ({ program: 'aws', args });
  const prefix = scriptName.slice(0, 2);
  switch (prefix) {
    case '01':
      return [
        aws('cloudformation', 'describe-stack-resource', '--stack-name', stackName,
          '--logical-resource-id', 'WebApi',
          '--query', 'StackResourceDetail.PhysicalResourceId', '--output', 'text'),
        aws('cloudformation', 'describe-stacks', '--stack-name', stackName,
          '--query', "Stacks[0].Parameters[?ParameterKey=='ApiPathBase'].ParameterValue",
          '--output', 'text'),
        aws('apigateway', 'get-export', '--rest-api-id', value('STUB_REST_API_ID'),
          '--stage-name', value('STUB_API_STAGE_NAME'), '--export-type', 'oas30',
          '--accepts', 'application/json', 'build/staging/api-spec/openapi.json')
      ];
    case '02':
    case '03':
      return [];
    case '04':
      return [
        aws('cloudformation', 'describe-stack-resource', '--stack-name', stackName,
          '--logical-resource-id', 'CognitoUserPool',
          '--query', 'StackResourceDetail.PhysicalResourceId', '--output', 'text'),
        aws('cloudformation', 'describe-stack-resource', '--stack-name', stackName,
          '--logical-resource-id', 'CognitoUserPoolClient',
          '--query', 'StackResourceDetail.PhysicalResourceId', '--output', 'text'),
        aws('s3', 'sync', 'build/final',
          `s3://${value('S3_STATIC_HOST_BUCKET')}/${value('STAGE_ID')}/public/`, '--delete')
      ];
    default:
      throw new Error(`run-script: no expected calls for ${scriptName}`);
  }
}
