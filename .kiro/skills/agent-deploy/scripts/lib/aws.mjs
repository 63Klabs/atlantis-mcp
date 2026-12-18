// The AWS call layer of the agent-deploy kit (design.md Section 8, Requirements 7.11, 7.12, 8.5, 5.4.1).
//
// Every AWS call of the kit goes through `call()`, which:
//   - refuses any `service:operation` outside both the module's list and the calling operation's
//     registry entry (lib/aws-allow.mjs);
//   - builds the argv of Section 8 and runs `execFile('aws', argv)` with a clean environment,
//     a 60 s timeout, and an 8 MiB buffer (no shell, so no argument is interpreted);
//   - paginates up to `maxPages` and prints `WARN: truncated <n> pages` when more remained;
//   - keeps only the error code from a failure and drops the rest of stderr, which can hold ARNs;
//   - retries ThrottlingException and TooManyRequestsException after 2 s and 5 s;
//   - never builds `--query` from a value. Matching by value happens in Node.
//
// Error mapping (design.md "Error Handling"), as `STOP: <stopText>` plus `exitCode`:
//   AwsError         `aws <service> <operation>: <ErrorCode>`  1 for AccessDenied* and throttling, else 3
//   AwsTimeoutError  `timeout aws <service> <operation>`        3
//   AwsRefusedError  `aws <service> <operation> is not allowed` 3 (a kit defect, not a user error)
// `ad.mjs` prints the `stopText` and exits with `exitCode`.
import { execFile } from 'node:child_process';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { isAllowed, isCliName } from './aws-allow.mjs';
import { warn } from './output.mjs';

/** Timeout of one `aws` child, in milliseconds. */
export const CALL_TIMEOUT_MS = 60000;
/** Largest stdout or stderr of one `aws` child, in bytes (8 MiB). */
export const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
/** Waits before the first and second retry of a throttled call, in milliseconds. */
export const THROTTLE_DELAYS_MS = Object.freeze([2000, 5000]);
/** Default `paginate.maxPages`. */
export const DEFAULT_MAX_PAGES = 10;
/** Default `paginate.pageSize`, passed as `--max-items`. */
export const DEFAULT_PAGE_SIZE = 50;

/** Error codes that are retried, then reported with exit code 1. */
export const THROTTLE_CODES = Object.freeze(['ThrottlingException', 'TooManyRequestsException']);

const ERROR_CODE_PATTERN = /An error occurred \((\w+)\)/;
const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.@:+=,-]{0,127}$/;
const REGION_PATTERN = /^[a-z]{2}(?:-[a-z]+)+-\d$/;
const TOKEN_PATTERN = /^[A-Za-z0-9+/=_.:][A-Za-z0-9+/=_.:-]{0,4095}$/;
const MAX_PAGES_LIMIT = 100;
const MAX_PAGE_SIZE = 1000;

// Variables the child keeps. Everything else (AWS_PROFILE, AWS_REGION, tokens, Stage values) is dropped.
const ENV_KEEP = Object.freeze([
  'PATH', 'HOME', 'LANG', 'TMPDIR', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE'
]);

// Global options the kit sets itself. A parameter that names one is refused, so a value cannot
// switch profile, region, endpoint, output, or query.
const RESERVED_FLAGS = Object.freeze([
  '--profile', '--region', '--output', '--query', '--endpoint-url', '--no-cli-pager', '--cli-auto-prompt',
  '--no-paginate', '--starting-token', '--max-items', '--page-size', '--debug', '--no-verify-ssl',
  '--ca-bundle', '--cli-input-json', '--cli-input-yaml', '--generate-cli-skeleton', '--cli-read-timeout',
  '--cli-connect-timeout', '--no-sign-request', '--color', '--v2-debug'
]);

/** A call the kit made failed, or the kit refused to make it. Base of the three classes below. */
export class AwsCallError extends Error {
  /**
   * @param {string} stopText - The text that follows `STOP: `. It holds no value from AWS or a Stage
   * @param {number} exitCode - 1 or 3
   */
  constructor(stopText, exitCode) {
    super(stopText);
    this.name = 'AwsCallError';
    this.stopText = stopText;
    this.exitCode = exitCode;
  }
}

function cliLabel(service, operation) {
  return `${isCliName(service) ? service : '<invalid>'} ${isCliName(operation) ? operation : '<invalid>'}`;
}

/**
 * Exit code for an AWS error code: 1 for `AccessDenied*` and throttling, 3 otherwise.
 *
 * @param {string} code - The error code
 * @returns {number} 1 or 3
 * @example
 * exitCodeForAwsCode('AccessDeniedException'); // 1
 * exitCodeForAwsCode('ValidationError'); // 3
 */
export function exitCodeForAwsCode(code) {
  return code.startsWith('AccessDenied') || THROTTLE_CODES.includes(code) ? 1 : 3;
}

/**
 * The AWS CLI exited non-zero. `code` is the `\w+` after `An error occurred (`, or one of the
 * kit's own `CommandNotFound`, `OutputTooLarge`, `InvalidResponse`, `InvalidToken`, `Unknown`.
 * The message never holds the rest of stderr.
 */
export class AwsError extends AwsCallError {
  /**
   * @param {string} code - The error code
   * @param {string} service - CLI service name
   * @param {string} operation - CLI operation name
   * @example
   * throw new AwsError('AccessDenied', 'sts', 'get-caller-identity');
   */
  constructor(code, service, operation) {
    super(`aws ${cliLabel(service, operation)}: ${code}`, exitCodeForAwsCode(code));
    this.name = 'AwsError';
    this.code = code;
    this.service = service;
    this.operation = operation;
  }
}

/** The `aws` child did not finish within the timeout. */
export class AwsTimeoutError extends AwsCallError {
  /**
   * @param {string} service - CLI service name
   * @param {string} operation - CLI operation name
   */
  constructor(service, operation) {
    super(`timeout aws ${cliLabel(service, operation)}`, 3);
    this.name = 'AwsTimeoutError';
  }
}

/** The call is outside the allowlist, or an argument is not acceptable. Nothing was run. */
export class AwsRefusedError extends AwsCallError {
  /**
   * @param {string} service - CLI service name
   * @param {string} operation - CLI operation name
   * @param {string} [reason='is not allowed'] - A fixed phrase, never a value
   */
  constructor(service, operation, reason = 'is not allowed') {
    super(`aws ${cliLabel(service, operation)} ${reason}`, 3);
    this.name = 'AwsRefusedError';
  }
}

/**
 * Build the child's environment from the allowed names only.
 *
 * @param {Object.<string, (string|undefined)>} [env=process.env] - The source environment
 * @returns {Object.<string, string>} A new object with at most the six kept variables
 * @example
 * buildCleanEnv({ PATH: '/usr/bin', AWS_PROFILE: 'x' }); // { PATH: '/usr/bin' }
 */
export function buildCleanEnv(env = process.env) {
  // >! Allowlist, not denylist: a variable the kit does not name never reaches `aws`.
  const clean = {};
  for (const name of ENV_KEEP) {
    if (typeof env[name] === 'string') {
      clean[name] = env[name];
    }
  }
  return clean;
}

function checkParams(params, service, operation) {
  if (!Array.isArray(params)) {
    throw new AwsRefusedError(service, operation, 'has invalid parameters');
  }
  for (const param of params) {
    // >! Values travel as separate argv items, and none may name a global option.
    if (typeof param !== 'string' || param.includes('\0') || RESERVED_FLAGS.includes(param.split('=')[0])) {
      throw new AwsRefusedError(service, operation, 'has invalid parameters');
    }
  }
}

function checkQuery(query, service, operation) {
  // >! `--query` is a fixed string written in the kit, never built from a value (Requirement 7.11).
  if (typeof query !== 'string' || query === '' || query.includes('\0') || query.includes('\n')) {
    throw new AwsRefusedError(service, operation, 'needs a fixed query');
  }
}

function resolvePaginate(paginate, service, operation) {
  const maxPages = paginate.maxPages ?? DEFAULT_MAX_PAGES;
  const pageSize = paginate.pageSize ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_PAGES_LIMIT
    || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new AwsRefusedError(service, operation, 'has invalid paging');
  }
  return { maxPages, pageSize };
}

function parseJson(text, service, operation) {
  if (text.trim() === '') {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    // Not echoed: the text may hold a value.
    throw new AwsError('InvalidResponse', service, operation);
  }
}

/**
 * Create the AWS call layer for one operation of one Stage.
 *
 * @param {Object} options - Options
 * @param {(Object|null)} options.operation - The registry entry of the running operation, or `null` for the bootstrap pre-check
 * @param {string} options.profile - AWS profile name from the Stage file (`PROFILE`)
 * @param {string} options.region - AWS region from the Stage file (`REGION`)
 * @param {Object.<string, (string|undefined)>} [options.env=process.env] - Source of the child's environment
 * @param {function(string, Array<string>, Object, function): *} [options.execFileFn=execFile] - Replaces `execFile` (tests)
 * @param {function(number): Promise<void>} [options.sleep] - Replaces the wait before a throttling retry (tests)
 * @returns {{call: function(string, string, string, Array<string>, Object=): Promise<*>}} The layer
 * @throws {TypeError} When `profile` or `region` has an unexpected shape (the message holds no value)
 * @example
 * const aws = createAws({ operation: findOperation('stage', 'idle'), profile, region });
 * const runs = await aws.call('core', 'codepipeline', 'list-pipeline-executions',
 *   ['--pipeline-name', name], { query: 'pipelineExecutionSummaries[:5]' });
 */
export function createAws({
  operation, profile, region, env = process.env, execFileFn = execFile, sleep = (ms) => sleepFor(ms)
}) {
  if (typeof profile !== 'string' || !PROFILE_PATTERN.test(profile)) {
    throw new TypeError('PROFILE is not a valid profile name');
  }
  if (typeof region !== 'string' || !REGION_PATTERN.test(region)) {
    throw new TypeError('REGION is not a valid region');
  }
  const childEnv = buildCleanEnv(env);

  function execute(argv, service, operationName) {
    return new Promise((resolve, reject) => {
      // >! execFile, not exec: no shell, so a parameter is never interpreted. The child gets the
      // >! clean environment only, and a timeout and buffer limit.
      execFileFn('aws', argv, {
        env: childEnv, timeout: CALL_TIMEOUT_MS, maxBuffer: MAX_BUFFER_BYTES, encoding: 'utf8', windowsHide: true
      }, (error, stdout, stderr) => {
        if (!error) {
          resolve(String(stdout ?? ''));
          return;
        }
        // >! Never forward error.message or stderr: both can hold ARNs, and the message holds the argv.
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new AwsError('OutputTooLarge', service, operationName));
        } else if (error.killed === true && error.signal) {
          reject(new AwsTimeoutError(service, operationName));
        } else if (error.code === 'ENOENT') {
          reject(new AwsError('CommandNotFound', service, operationName));
        } else {
          const match = ERROR_CODE_PATTERN.exec(String(stderr ?? ''));
          reject(new AwsError(match === null ? 'Unknown' : match[1].slice(0, 64), service, operationName));
        }
      });
    });
  }

  async function executeWithRetry(argv, service, operationName) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await execute(argv, service, operationName);
      } catch (error) {
        const retriable = error instanceof AwsError && THROTTLE_CODES.includes(error.code);
        if (!retriable || attempt >= THROTTLE_DELAYS_MS.length) {
          throw error;
        }
        await sleep(THROTTLE_DELAYS_MS[attempt]);
      }
    }
  }

  /**
   * Run one AWS CLI call.
   *
   * @param {string} moduleName - `core`, `aws-read-extra`, `traffic`, or `extensions`
   * @param {string} service - CLI service name, for example `codepipeline`
   * @param {string} operationName - CLI operation name, for example `list-pipeline-executions`
   * @param {Array<string>} [params] - Flags and values, each one argv item. A global option is refused
   * @param {Object} options - Call options
   * @param {string} options.query - A fixed JMESPath string. Never build it from a value
   * @param {Object} [options.paginate] - Present for list calls
   * @param {number} [options.paginate.maxPages=10] - Most pages to read (1 to 100)
   * @param {number} [options.paginate.pageSize=50] - `--max-items` of each page (1 to 1000)
   * @returns {Promise<*>} The parsed JSON of the query. With `paginate`, the pages' results joined in an array
   * @throws {AwsRefusedError} When the call is outside the allowlist, or a parameter or the query is not acceptable
   * @throws {AwsError} When `aws` fails; `code` is the AWS error code
   * @throws {AwsTimeoutError} When `aws` runs longer than 60 s
   * @example
   * const account = await aws.call('core', 'sts', 'get-caller-identity', [], { query: 'Account' });
   * const outputs = await aws.call('core', 'cloudformation', 'describe-stacks',
   *   ['--stack-name', stackName], { query: 'Stacks[0].Outputs' });
   */
  async function call(moduleName, service, operationName, params = [], { query, paginate } = {}) {
    // >! Check 1 and 2: the module's list and the operation's registry entry must both allow it.
    if (!isAllowed(moduleName, service, operationName, operation)) {
      throw new AwsRefusedError(service, operationName);
    }
    checkParams(params, service, operationName);
    checkQuery(query, service, operationName);
    const base = [service, operationName, ...params, '--profile', profile, '--region', region,
      '--output', 'json', '--no-cli-pager'];

    if (paginate === undefined) {
      const stdout = await executeWithRetry([...base, '--no-paginate', '--query', query], service, operationName);
      return parseJson(stdout, service, operationName);
    }

    const { maxPages, pageSize } = resolvePaginate(paginate, service, operationName);
    // The page's own query is wrapped so the next-page token comes back with the items. The
    // wrapper is fixed text around the caller's fixed query.
    const wrapped = `{Items: ${query}, NextToken: NextToken}`;
    const items = [];
    let token = null;
    let pages = 0;
    for (;;) {
      const argv = [...base, '--max-items', String(pageSize)];
      if (token !== null) {
        argv.push('--starting-token', token);
      }
      argv.push('--query', wrapped);
      const page = parseJson(await executeWithRetry(argv, service, operationName), service, operationName);
      pages += 1;
      if (page === null || typeof page !== 'object' || Array.isArray(page)) {
        throw new AwsError('InvalidResponse', service, operationName);
      }
      if (Array.isArray(page.Items)) {
        items.push(...page.Items);
      } else if (page.Items !== null && page.Items !== undefined) {
        items.push(page.Items);
      }
      const next = page.NextToken;
      if (next === null || next === undefined || next === '') {
        return items;
      }
      // >! The token is opaque AWS text that becomes an argv item: accept only token characters
      // >! and never a leading `-`, so it cannot act as an option.
      if (typeof next !== 'string' || !TOKEN_PATTERN.test(next)) {
        throw new AwsError('InvalidToken', service, operationName);
      }
      if (pages >= maxPages) {
        warn(`truncated ${pages} pages`);
        return items;
      }
      token = next;
    }
  }

  return { call };
}
