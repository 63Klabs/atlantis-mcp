// Module `core` of the agent-deploy kit (design.md Sections 2 and 11, Requirement 7).
//
// Implemented here: `idle`, `exec-for-sha`, `poll`, `actions`, `exec-start`, and `stack-status`
// (task 2.4), `build-lines`, `build-failure`, `log-scan`, and `alarms` (task 2.5), and `names`
// (task 2.6), `prepush` (task 3.1), `probe` and the hidden `__preflight` child (task 3.5, in
// lib/probe.mjs and lib/stage-checks.mjs), and `x` (task 3.8, in lib/ext.mjs). An operation without a handler prints a clear STOP and
// exits with the setup code, so a call never looks like a pass.
//
// Context used (all set by ad.mjs for a Stage operation):
//   ctx.aws          the AWS layer (`call`); every call here uses module `core`
//   ctx.naming       the Derived names (`pipeline`, `applicationStack`, ...)
//   ctx.stageName    the Stage being run
//   ctx.projectRoot  where the Run state lives
//   ctx.manifest     for the Stage names that bound the state keys
// Tests may also set:
//   ctx.sleep(ms)    replaces the real wait between polls, so tests do not wait
//   ctx.now()        replaces `Date.now()` for the `<utc>` of a `poll` line
import { AwsError } from '../lib/aws.mjs';
import { runExtension } from '../lib/ext.mjs';
import { createGit } from '../lib/git.mjs';
import { outsideRideAlong, readRunFile, rideAlongStopTexts } from '../lib/runfile.mjs';
import {
  EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, line, refused, stop, warn
} from '../lib/output.mjs';
import { OVERRIDE_TARGETS } from '../lib/naming.mjs';
import { runProbe } from '../lib/probe.mjs';
import { runStageChecks } from '../lib/stage-checks.mjs';
import { getStateValue, setStateValue } from '../lib/state.mjs';
import { formatUtc } from '../lib/time.mjs';

/** Seconds between two `idle` checks, in milliseconds (Requirement 7.1). */
export const IDLE_INTERVAL_MS = 60000;
/** Most `idle` checks, the first included (Requirement 7.1). */
export const IDLE_MAX_CHECKS = 14;
/** Milliseconds between two `exec-for-sha` checks (Requirement 7.2). */
export const EXEC_FOR_SHA_INTERVAL_MS = 30000;
/** Most `exec-for-sha` checks, the first included (Requirement 7.2). */
export const EXEC_FOR_SHA_MAX_CHECKS = 10;
/** Milliseconds between two `poll` checks (Requirement 7.3). */
export const POLL_INTERVAL_MS = 60000;

const SERVICE_PIPELINE = 'codepipeline';
// Statuses that make the pipeline busy (Requirement 7.1) and the ones that end a `poll`
// (Requirement 7.3).
const BUSY_STATUSES = new Set(['InProgress', 'Stopping']);
const FINAL_STATUSES = new Set(['Succeeded', 'Failed', 'Stopped', 'Superseded']);
// >! Values from AWS are checked before they are printed, stored, or compared, so an unexpected
// >! answer becomes a STOP with the AWS error class and never prints the text.
const EXEC_ID = /^[0-9a-f-]{36}$/;
const STATUS = /^[A-Za-z]{1,32}$/;
const NAME_TEXT = /^[\x21-\x7e]{1,256}$/;
const STACK_KEYS = Object.freeze({
  application: 'applicationStack', network: 'networkStack', pipeline: 'pipelineStack'
});

const SERVICE_BUILD = 'codebuild';
const SERVICE_LOGS = 'logs';
const SERVICE_STACK = 'cloudformation';
const SERVICE_ALARM = 'cloudwatch';
// Which Derived name and which Manifest pattern set each `<Build|PostDeploy>` action uses.
const BUILD_ACTIONS = Object.freeze({
  Build: Object.freeze({ project: 'buildProject', patterns: 'build' }),
  PostDeploy: Object.freeze({ project: 'postDeployProject', patterns: 'postDeploy' })
});
const BUILD_UUID = /^[0-9a-f-]{36}$/;
// Log group and stream names. The first character is never `-`, so a name cannot act as an option.
const LOG_NAME = /^[A-Za-z0-9_/][\x21-\x7e]{0,511}$/;
const LOGICAL_ID = /^[A-Za-z][A-Za-z0-9]{0,254}$/;
const ALARM_STATE = /^[A-Z_]{1,32}$/;
// Lines CodeBuild echoes from the buildspec (Requirement 7.6): comments, `[Container]` markers,
// and commands that end in `|| exit 1`.
const ECHOED_LINE = /^\s*#|^\[Container\]|\|\| exit 1\s*$/;
const PROCESSING_LINE = /Processing (?:function|layer):/;
const ERROR_LINE = /Error|FAIL|npm ERR!/;
// >! A line holding this marker is dropped before it is masked or printed (lesson 7).
const VERIFY_MARKER = 'VERIFY_REPORT';
const ANSI_SEQUENCE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL_CHARS = /[\x00-\x08\x0b-\x1f\x7f]/g;
/** Lines printed after the last `Processing function:` or `Processing layer:` line, at most. */
export const FAILURE_BLOCK_MAX_LINES = 40;
/** Lines printed before and after the first error of `build-failure`. */
export const FAILURE_CONTEXT_LINES = 5;
/** Lines printed at the end of the log by `build-failure`. */
export const FAILURE_TAIL_LINES = 25;
/** Most lines `log-scan` prints for one pattern (Requirement 7.8). */
export const LOG_SCAN_MAX_LINES = 20;
/** Most names in one `describe-alarms` call (Requirement 7.9). */
export const ALARM_BATCH_SIZE = 100;
// Page limits for the log reads. The results come back newest-last, so a limit that cuts the
// log cuts its tail: the page size is large and the AWS layer prints `WARN: truncated <n> pages`.
const BUILD_LOG_PAGING = Object.freeze({ pageSize: 500, maxPages: 40 });
const SCAN_PAGING = Object.freeze({ pageSize: 200, maxPages: 50 });

const realSleep = (ms) => new Promise((done) => {
  setTimeout(done, ms);
});

function sleeper(ctx) {
  return typeof ctx.sleep === 'function' ? ctx.sleep : realSleep;
}

function invalidResponse(service, operation) {
  return new AwsError('InvalidResponse', service, operation);
}

// CodePipeline times come back as ISO 8601 text (any offset) or as epoch seconds, depending on
// the CLI's `cli_timestamp_format`. Both become epoch milliseconds, which are compared as numbers
// (Requirement 7.11) and printed as UTC.
function toEpochMs(value, operation) {
  let ms = Number.NaN;
  if (typeof value === 'number') {
    ms = value < 100000000000 ? Math.round(value * 1000) : Math.round(value);
  } else if (typeof value === 'string' && value.length <= 64) {
    ms = Date.parse(value);
  }
  if (!Number.isFinite(ms)) {
    throw invalidResponse(SERVICE_PIPELINE, operation);
  }
  return ms;
}

function asExecId(value, operation) {
  if (typeof value !== 'string' || !EXEC_ID.test(value)) {
    throw invalidResponse(SERVICE_PIPELINE, operation);
  }
  return value;
}

function asStatus(value, service, operation) {
  if (typeof value !== 'string' || !STATUS.test(value)) {
    throw invalidResponse(service, operation);
  }
  return value;
}

function asList(value, service, operation) {
  if (value === null || value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalidResponse(service, operation);
  }
  return value;
}

function stateOptions(ctx) {
  return { stages: ctx.manifest.stageNames() };
}

// >! A carried value is written only through lib/state.mjs, which checks the key and the value
// >! against their patterns (Requirement 12.3).
function carry(ctx, base, value) {
  setStateValue(ctx.projectRoot, `${base}:${ctx.stageName}`, value, stateOptions(ctx));
}

// Fail before any AWS call or wait when there is no Run to write to.
function requireRun(ctx, base) {
  getStateValue(ctx.projectRoot, `${base}:${ctx.stageName}`, stateOptions(ctx));
}

// `list-pipeline-executions`: one page, newest first. The slice is in the query (Requirement 7.11).
async function listExecutions(ctx, { max, query }) {
  const operation = 'list-pipeline-executions';
  const rows = await ctx.aws.call('core', SERVICE_PIPELINE, operation,
    ['--pipeline-name', ctx.naming.value('pipeline'), '--max-results', String(max)], { query });
  return asList(rows, SERVICE_PIPELINE, operation);
}

/**
 * `idle`: print the newest five executions (ID, status, start time in UTC), then `idle` or `busy`.
 * While an execution is `InProgress` or `Stopping` it checks again every 60 seconds, 14 checks at
 * most (the first included).
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @returns {Promise<number>} `0` when idle, `1` after `busy`
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await idle(ctx);
 */
async function idle(ctx) {
  return idleChecks(ctx, IDLE_MAX_CHECKS);
}

// The loop of `idle`, with the number of checks as a parameter: `prepush` makes one check,
// because its tool timeout (120 s) is shorter than one wait.
async function idleChecks(ctx, maxChecks) {
  const operation = 'list-pipeline-executions';
  const sleep = sleeper(ctx);
  for (let check = 1; ; check += 1) {
    const rows = await listExecutions(ctx, {
      max: 5, query: 'pipelineExecutionSummaries[:5].[pipelineExecutionId,status,startTime]'
    });
    let busy = false;
    for (const row of rows) {
      if (!Array.isArray(row)) {
        throw invalidResponse(SERVICE_PIPELINE, operation);
      }
      const id = asExecId(row[0], operation);
      const status = asStatus(row[1], SERVICE_PIPELINE, operation);
      line(`${id} ${status} ${formatUtc(toEpochMs(row[2], operation))}`);
      busy = busy || BUSY_STATUSES.has(status);
    }
    if (!busy) {
      line('idle');
      return EXIT_OK;
    }
    if (check >= maxChecks) {
      line('busy');
      return EXIT_STOP;
    }
    await sleep(IDLE_INTERVAL_MS);
  }
}

/**
 * `exec-for-sha <sha>`: print the ID of the newest execution whose source revision equals the SHA,
 * or `none`. It checks every 30 seconds, 10 checks at most (the first included), matches the SHA
 * in Node, and writes the ID to the Run state as `execId:<stage>`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[sha]`
 * @returns {Promise<number>} `0` when found, `1` after `none`
 * @throws {StateError} When there is no current Run (checked before any AWS call)
 * @example
 * const code = await execForSha(ctx, ['0123456789abcdef0123456789abcdef01234567']);
 */
async function execForSha(ctx, [sha]) {
  const operation = 'list-pipeline-executions';
  const sleep = sleeper(ctx);
  requireRun(ctx, 'execId');
  for (let check = 1; ; check += 1) {
    const rows = await listExecutions(ctx, {
      max: 20, query: 'pipelineExecutionSummaries[:20].[pipelineExecutionId,status,sourceRevisions[0].revisionId]'
    });
    for (const row of rows) {
      if (!Array.isArray(row)) {
        throw invalidResponse(SERVICE_PIPELINE, operation);
      }
      // The SHA is compared here, never placed in a query. A null revision (no source revision
      // yet) never matches.
      if (row[2] === sha) {
        const id = asExecId(row[0], operation);
        line(id);
        carry(ctx, 'execId', id);
        return EXIT_OK;
      }
    }
    if (check >= EXEC_FOR_SHA_MAX_CHECKS) {
      line('none');
      return EXIT_STOP;
    }
    await sleep(EXEC_FOR_SHA_INTERVAL_MS);
  }
}

/**
 * `poll <exec-id> <polls>`: print `<utc> <status>` for each check, every 60 seconds, and stop at
 * `Succeeded`, `Failed`, `Stopped`, `Superseded`, or after `<polls>` checks (the first included).
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[execId, polls]`, `polls` a number from 1 to 15
 * @returns {Promise<number>} `0` on `Succeeded`; `1` on any other final status or at the limit
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await poll(ctx, ['0123456789abcdef-0123456789abcdef0123', 5]);
 */
async function poll(ctx, [execId, polls]) {
  const operation = 'get-pipeline-execution';
  const sleep = sleeper(ctx);
  const now = typeof ctx.now === 'function' ? ctx.now : Date.now;
  for (let check = 1; ; check += 1) {
    const answer = await ctx.aws.call('core', SERVICE_PIPELINE, operation, [
      '--pipeline-name', ctx.naming.value('pipeline'), '--pipeline-execution-id', execId
    ], { query: 'pipelineExecution.status' });
    const status = asStatus(answer, SERVICE_PIPELINE, operation);
    line(`${formatUtc(now())} ${status}`);
    if (FINAL_STATUSES.has(status)) {
      return status === 'Succeeded' ? EXIT_OK : EXIT_STOP;
    }
    if (check >= polls) {
      stop(`poll limit ${polls} reached`);
      return EXIT_STOP;
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

/**
 * `actions <exec-id>`: print `<stage> <action> <status> <start> <last update>` for each action of
 * the execution, oldest first (sorted by epoch start time, not by text).
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[execId]`
 * @returns {Promise<number>} `0`
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * await actions(ctx, ['0123456789abcdef-0123456789abcdef0123']);
 */
async function actions(ctx, [execId]) {
  const operation = 'list-action-executions';
  const rows = asList(await ctx.aws.call('core', SERVICE_PIPELINE, operation, [
    '--pipeline-name', ctx.naming.value('pipeline'), '--filter', `pipelineExecutionId=${execId}`
  ], {
    query: 'actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime]',
    paginate: {}
  }), SERVICE_PIPELINE, operation);
  const parsed = rows.map((row, index) => {
    if (!Array.isArray(row) || ![row[0], row[1]].every((text) => typeof text === 'string' && NAME_TEXT.test(text))) {
      throw invalidResponse(SERVICE_PIPELINE, operation);
    }
    return {
      index,
      stage: row[0],
      action: row[1],
      status: asStatus(row[2], SERVICE_PIPELINE, operation),
      start: toEpochMs(row[3], operation),
      updated: toEpochMs(row[4], operation)
    };
  });
  // The API answers newest first. Ties keep the API's reverse order, so the output is stable.
  parsed.sort((first, second) => first.start - second.start || second.index - first.index);
  for (const row of parsed) {
    line(`${row.stage} ${row.action} ${row.status} ${formatUtc(row.start)} ${formatUtc(row.updated)}`);
  }
  return EXIT_OK;
}

/**
 * `exec-start <exec-id>`: print the execution's start time in UTC and write it to the Run state
 * as `execStart:<stage>`. `get-pipeline-execution` confirms the execution exists, and
 * `list-pipeline-executions` (the newest 100) supplies `startTime`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[execId]`
 * @returns {Promise<number>} `0`, or `1` when the execution is not among the newest 100
 * @throws {StateError} When there is no current Run (checked before any AWS call)
 * @example
 * await execStart(ctx, ['0123456789abcdef-0123456789abcdef0123']);
 */
async function execStart(ctx, [execId]) {
  const getOperation = 'get-pipeline-execution';
  const listOperation = 'list-pipeline-executions';
  requireRun(ctx, 'execStart');
  const found = await ctx.aws.call('core', SERVICE_PIPELINE, getOperation, [
    '--pipeline-name', ctx.naming.value('pipeline'), '--pipeline-execution-id', execId
  ], { query: 'pipelineExecution.[pipelineExecutionId,status]' });
  if (!Array.isArray(found) || found[0] !== execId) {
    throw invalidResponse(SERVICE_PIPELINE, getOperation);
  }
  asStatus(found[1], SERVICE_PIPELINE, getOperation);
  const rows = await listExecutions(ctx, {
    max: 100, query: 'pipelineExecutionSummaries[:100].[pipelineExecutionId,startTime]'
  });
  for (const row of rows) {
    if (!Array.isArray(row)) {
      throw invalidResponse(SERVICE_PIPELINE, listOperation);
    }
    if (row[0] === execId) {
      const utc = formatUtc(toEpochMs(row[1], listOperation));
      line(utc);
      carry(ctx, 'execStart', utc);
      return EXIT_OK;
    }
  }
  stop('execution is not among the newest 100');
  return EXIT_STOP;
}

/**
 * `stack-status [application|network|pipeline]`: print the stack's `StackStatus`. The default is
 * `application`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[]` or `[kind]`
 * @returns {Promise<number>} `0`, or `1` when the Manifest's templates define no stack of that kind
 * @throws {AwsError} When the stack cannot be described or the answer is not a status
 * @example
 * await stackStatus(ctx, ['pipeline']);
 */
async function stackStatus(ctx, args) {
  const operation = 'describe-stacks';
  const kind = args[0] ?? 'application';
  const key = STACK_KEYS[kind];
  if (!ctx.naming.has(key)) {
    stop(`no ${kind} stack in the manifest templates`);
    return EXIT_STOP;
  }
  const status = await ctx.aws.call('core', 'cloudformation', operation,
    ['--stack-name', ctx.naming.value(key)], { query: 'Stacks[0].StackStatus' });
  if (typeof status !== 'string' || !/^[A-Z_]{1,64}$/.test(status)) {
    throw invalidResponse('cloudformation', operation);
  }
  line(status);
  return EXIT_OK;
}

// Log events come back as message strings. A message can hold several lines, ANSI colour codes,
// and carriage returns. Each line is cleaned, blank lines and VERIFY_REPORT lines are dropped,
// and the rest are returned in order.
function toLogLines(messages, service, operation) {
  const lines = [];
  for (const message of asList(messages, service, operation)) {
    if (typeof message !== 'string') {
      throw invalidResponse(service, operation);
    }
    for (const raw of message.replace(ANSI_SEQUENCE, '').replace(CONTROL_CHARS, '').split('\n')) {
      const text = raw.trimEnd();
      if (text.trim() !== '' && !text.includes(VERIFY_MARKER)) {
        lines.push(text);
      }
    }
  }
  return lines;
}

function asLogName(value, service, operation) {
  if (typeof value !== 'string' || !LOG_NAME.test(value)) {
    throw invalidResponse(service, operation);
  }
  return value;
}

// Find the CodeBuild action of the execution for `Build` or `PostDeploy` by the project prefix
// of its external execution ID (`<project>:<uuid>`), then read its log lines. Returns `null` after
// printing a STOP when the execution has no such action or the build has no log.
async function readBuildLog(ctx, execId, action) {
  const listOperation = 'list-action-executions';
  const project = ctx.naming.value(BUILD_ACTIONS[action].project);
  const rows = asList(await ctx.aws.call('core', SERVICE_PIPELINE, listOperation, [
    '--pipeline-name', ctx.naming.value('pipeline'), '--filter', `pipelineExecutionId=${execId}`
  ], {
    query: 'actionExecutionDetails[].[stageName,actionName,status,startTime,output.executionResult.externalExecutionId]',
    paginate: { pageSize: 100, maxPages: 10 }
  }), SERVICE_PIPELINE, listOperation);
  let found = null;
  for (const row of rows) {
    if (!Array.isArray(row)) {
      throw invalidResponse(SERVICE_PIPELINE, listOperation);
    }
    const id = row[4];
    // The match is made here, in Node, by the project's Derived name. Other actions answer null.
    if (typeof id === 'string' && id.startsWith(`${project}:`) && BUILD_UUID.test(id.slice(project.length + 1))) {
      const startedAt = toEpochMs(row[3], listOperation);
      if (found === null || startedAt > found.startedAt) {
        found = { id, startedAt };
      }
    }
  }
  if (found === null) {
    stop(`no ${action} build in this execution`);
    return null;
  }
  const buildOperation = 'batch-get-builds';
  const logs = await ctx.aws.call('core', SERVICE_BUILD, buildOperation, ['--ids', found.id], {
    query: 'builds[0].logs.[groupName,streamName]'
  });
  if (logs === null || logs === undefined || (Array.isArray(logs) && (logs[0] === null || logs[1] === null))) {
    stop('build has no log yet');
    return null;
  }
  if (!Array.isArray(logs)) {
    throw invalidResponse(SERVICE_BUILD, buildOperation);
  }
  const group = asLogName(logs[0], SERVICE_BUILD, buildOperation);
  const stream = asLogName(logs[1], SERVICE_BUILD, buildOperation);
  const filterOperation = 'filter-log-events';
  const messages = await ctx.aws.call('core', SERVICE_LOGS, filterOperation, [
    '--log-group-name', group, '--log-stream-names', stream
  ], { query: 'events[].message', paginate: BUILD_LOG_PAGING });
  return {
    uuid: found.id.slice(project.length + 1),
    lines: toLogLines(messages, SERVICE_LOGS, filterOperation)
  };
}

/**
 * `build-lines <exec-id> <Build|PostDeploy>`: print `build <uuid>`, then the log lines of that
 * CodeBuild action that contain a literal pattern of the Manifest's `logPatterns.build` (Build) or
 * `logPatterns.postDeploy` (PostDeploy). Lines holding `VERIFY_REPORT` are dropped first.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[execId, action]`
 * @returns {Promise<number>} `0`, or `1` when the execution has no such build or the Manifest has no pattern set for it
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * await buildLines(ctx, ['11111111-1111-1111-1111-111111111111', 'Build']);
 */
async function buildLines(ctx, [execId, action]) {
  const setName = BUILD_ACTIONS[action].patterns;
  const patterns = Object.hasOwn(ctx.manifest.logPatterns, setName) ? ctx.manifest.logPatterns[setName] : null;
  if (patterns === null) {
    stop(`no logPatterns.${setName} in the manifest`);
    return EXIT_STOP;
  }
  const log = await readBuildLog(ctx, execId, action);
  if (log === null) {
    return EXIT_STOP;
  }
  line(`build ${log.uuid}`);
  for (const text of log.lines) {
    if (patterns.some((pattern) => text.includes(pattern))) {
      line(text);
    }
  }
  return EXIT_OK;
}

/**
 * `build-failure <exec-id> <Build|PostDeploy>`: drop the buildspec text CodeBuild echoes (comment
 * lines, `[Container]` lines, lines ending `|| exit 1`) and the `VERIFY_REPORT` lines, then print
 * `build <uuid>` and three parts: the last real `Processing function:` or `Processing layer:` line
 * with the lines after it (at most 40), 5 lines before and after the first `Error`, `FAIL`, or
 * `npm ERR!` line, and the last 25 lines.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[execId, action]`
 * @returns {Promise<number>} `0`, or `1` when the execution has no such build
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * await buildFailure(ctx, ['11111111-1111-1111-1111-111111111111', 'Build']);
 */
async function buildFailure(ctx, [execId, action]) {
  const log = await readBuildLog(ctx, execId, action);
  if (log === null) {
    return EXIT_STOP;
  }
  const real = log.lines.filter((text) => !ECHOED_LINE.test(text));
  line(`build ${log.uuid}`);
  line('-- last processing block');
  const marker = real.findLastIndex((text) => PROCESSING_LINE.test(text));
  if (marker < 0) {
    line('none');
  } else {
    real.slice(marker, marker + FAILURE_BLOCK_MAX_LINES).forEach((text) => line(text));
  }
  line('-- first error');
  const failure = real.findIndex((text) => ERROR_LINE.test(text));
  if (failure < 0) {
    line('none');
  } else {
    real.slice(Math.max(0, failure - FAILURE_CONTEXT_LINES), failure + FAILURE_CONTEXT_LINES + 1)
      .forEach((text) => line(text));
  }
  line(`-- last ${FAILURE_TAIL_LINES} lines`);
  real.slice(-FAILURE_TAIL_LINES).forEach((text) => line(text));
  return EXIT_OK;
}

// >! A pattern is a literal. It is placed between double quotes for the CloudWatch filter syntax,
// >! so a quote or a backslash (which could end or escape the quoted term) and any control
// >! character are refused, and the pattern is never built from anything but the Manifest.
function isQuotable(pattern) {
  return typeof pattern === 'string' && pattern !== '' && !/["\\\x00-\x1f\x7f]/.test(pattern);
}

/**
 * `log-scan <logical-id> <start> [end] <pattern-set>`: resolve the log group of the application
 * stack's resource (`AWS::Lambda::Function` gives `/aws/lambda/<physical id>`, `AWS::Logs::LogGroup`
 * its physical ID), then count the events of the time range for each literal pattern of the set.
 * Prints `<pattern>=<count>` and at most 20 lines of each pattern whose count is not zero.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId, start, end, setName]` or `[logicalId, start, setName]`, times in epoch milliseconds
 * @returns {Promise<number>} `0`; `1` when the resource has no log group or the range is empty; `2` when a pattern is refused (checked before any AWS call)
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * await logScan(ctx, ['ReadFunction', 1797414000000, 'errors']);
 */
async function logScan(ctx, args) {
  const [logicalId, start] = args;
  const setName = args[args.length - 1];
  const now = typeof ctx.now === 'function' ? ctx.now : Date.now;
  const end = args.length === 4 ? args[2] : now();
  const patterns = ctx.manifest.logPatterns[setName];
  const badIndex = patterns.findIndex((pattern) => !isQuotable(pattern));
  if (badIndex >= 0) {
    // The pattern text is not printed: only the set and the position.
    refused(`pattern ${badIndex + 1} of ${setName}: a quote, backslash, or control character is not allowed`);
    return EXIT_REFUSED;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) {
    stop('end is not after start');
    return EXIT_STOP;
  }
  const resourceOperation = 'describe-stack-resource';
  const detail = await ctx.aws.call('core', SERVICE_STACK, resourceOperation, [
    '--stack-name', ctx.naming.value('applicationStack'), '--logical-resource-id', logicalId
  ], { query: 'StackResourceDetail.[ResourceType,PhysicalResourceId]' });
  if (!Array.isArray(detail)) {
    throw invalidResponse(SERVICE_STACK, resourceOperation);
  }
  const physical = asLogName(detail[1], SERVICE_STACK, resourceOperation);
  let group = null;
  if (detail[0] === 'AWS::Lambda::Function') {
    group = `/aws/lambda/${physical}`;
  } else if (detail[0] === 'AWS::Logs::LogGroup') {
    group = physical;
  }
  if (group === null) {
    stop(`${logicalId} is not a Lambda function or a log group`);
    return EXIT_STOP;
  }
  const filterOperation = 'filter-log-events';
  for (const pattern of patterns) {
    const messages = await ctx.aws.call('core', SERVICE_LOGS, filterOperation, [
      '--log-group-name', group, '--start-time', String(start), '--end-time', String(end),
      '--filter-pattern', `"${pattern}"`
    ], { query: 'events[].message', paginate: SCAN_PAGING });
    const perEvent = asList(messages, SERVICE_LOGS, filterOperation)
      .map((message) => toLogLines([message], SERVICE_LOGS, filterOperation));
    // The count is the number of events that still hold a printable line after the drop of VERIFY_REPORT.
    const count = perEvent.filter((lines) => lines.length > 0).length;
    const lines = perEvent.flat();
    line(`${pattern}=${count}`);
    if (count > 0) {
      lines.slice(0, LOG_SCAN_MAX_LINES).forEach((text) => line(text));
    }
  }
  return EXIT_OK;
}

// The source revision of the newest `Succeeded` execution, or `null` when none of the newest 20 succeeded.
async function deployedRevision(ctx) {
  const operation = 'list-pipeline-executions';
  const rows = await listExecutions(ctx, {
    max: 20, query: 'pipelineExecutionSummaries[:20].[pipelineExecutionId,status,startTime,sourceRevisions[0].revisionId]'
  });
  let newest = null;
  for (const entry of rows) {
    if (!Array.isArray(entry)) {
      throw invalidResponse(SERVICE_PIPELINE, operation);
    }
    if (asStatus(entry[1], SERVICE_PIPELINE, operation) === 'Succeeded') {
      const startedAt = toEpochMs(entry[2], operation);
      if (newest === null || startedAt > newest.startedAt) {
        newest = { startedAt, revision: typeof entry[3] === 'string' ? entry[3] : null };
      }
    }
  }
  return newest;
}

/**
 * `alarms [<sha>]`: print `<logical id> <state>` for each `AWS::CloudWatch::Alarm` of the
 * application stack, or `none`. With a SHA it first prints `deployed sha: match` or
 * `deployed sha: differs`, comparing the SHA with the source revision of the newest `Succeeded`
 * execution among the newest 20 (`differs`, with a `WARN`, when none succeeded).
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array<string>} args - `[]` or `[sha]`
 * @returns {Promise<number>} `0`
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * await alarms(ctx, ['0123456789abcdef0123456789abcdef01234567']);
 */
async function alarms(ctx, args) {
  if (args.length > 0) {
    const deployed = await deployedRevision(ctx);
    if (deployed === null) {
      warn('no succeeded execution among the newest 20');
    }
    line(`deployed sha: ${deployed !== null && deployed.revision === args[0] ? 'match' : 'differs'}`);
  }
  const resourcesOperation = 'describe-stack-resources';
  const resources = asList(await ctx.aws.call('core', SERVICE_STACK, resourcesOperation,
    ['--stack-name', ctx.naming.value('applicationStack')],
    { query: 'StackResources[].[LogicalResourceId,PhysicalResourceId,ResourceType]' }
  ), SERVICE_STACK, resourcesOperation);
  const found = [];
  for (const resource of resources) {
    if (!Array.isArray(resource)) {
      throw invalidResponse(SERVICE_STACK, resourcesOperation);
    }
    // The type is filtered here, in Node.
    if (resource[2] === 'AWS::CloudWatch::Alarm') {
      if (typeof resource[0] !== 'string' || !LOGICAL_ID.test(resource[0])) {
        throw invalidResponse(SERVICE_STACK, resourcesOperation);
      }
      found.push({ logicalId: resource[0], name: asLogName(resource[1], SERVICE_STACK, resourcesOperation) });
    }
  }
  if (found.length === 0) {
    line('none');
    return EXIT_OK;
  }
  found.sort((first, second) => (first.logicalId < second.logicalId ? -1 : first.logicalId > second.logicalId ? 1 : 0));
  const alarmsOperation = 'describe-alarms';
  const states = new Map();
  for (let offset = 0; offset < found.length; offset += ALARM_BATCH_SIZE) {
    const names = found.slice(offset, offset + ALARM_BATCH_SIZE).map((alarm) => alarm.name);
    const rows = asList(await ctx.aws.call('core', SERVICE_ALARM, alarmsOperation, ['--alarm-names', ...names], {
      query: 'MetricAlarms[].[AlarmName,StateValue]', paginate: { pageSize: ALARM_BATCH_SIZE, maxPages: 5 }
    }), SERVICE_ALARM, alarmsOperation);
    for (const row of rows) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1] !== 'string' || !ALARM_STATE.test(row[1])) {
        throw invalidResponse(SERVICE_ALARM, alarmsOperation);
      }
      states.set(row[0], row[1]);
    }
  }
  for (const alarm of found) {
    line(`${alarm.logicalId} ${states.get(alarm.name) ?? 'unknown'}`);
  }
  return EXIT_OK;
}

// ---- `names` (task 2.6, Requirement 6.5, design.md Section 7) ----

// Which describe call confirms which Derived name of the Naming table. A Manifest name (source
// `manifest`) is confirmed by the application stack's resources.
const STACK_NAMES = new Set(['applicationStack', 'pipelineStack', 'networkStack', 'storageStack']);
const LOG_GROUP_NAMES = new Set(['buildLogGroup', 'postDeployLogGroup']);
const PROJECT_NAMES = new Set(['buildProject', 'postDeployProject']);
// CloudFormation answers `ValidationError` for a stack that does not exist, and CodePipeline
// `PipelineNotFoundException` for a pipeline that does not. Any other error stops the operation:
// it is never read as "missing".
const STACK_MISSING = ['ValidationError'];
const PIPELINE_MISSING = ['PipelineNotFoundException'];
const LOG_GROUP_PAGING = Object.freeze({ pageSize: 50, maxPages: 5 });

async function nullWhenMissing(codes, call) {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AwsError && codes.includes(error.code)) {
      return null;
    }
    throw error;
  }
}

function describedName(value, service, operation) {
  if (value !== null && (typeof value !== 'string' || !NAME_TEXT.test(value))) {
    throw invalidResponse(service, operation);
  }
  return value;
}

function nameList(value, service, operation) {
  return asList(value, service, operation).map((item) => {
    if (typeof item !== 'string') {
      throw invalidResponse(service, operation);
    }
    return item;
  });
}

// One `describe-stacks` call for one stack name. The name is compared here, in Node.
async function stackExists(ctx, name) {
  const operation = 'describe-stacks';
  const found = await nullWhenMissing(STACK_MISSING, () => ctx.aws.call('core', SERVICE_STACK, operation,
    ['--stack-name', name], { query: 'Stacks[0].StackName' }));
  return describedName(found ?? null, SERVICE_STACK, operation) === name;
}

async function pipelineExists(ctx, name) {
  const operation = 'get-pipeline-state';
  const found = await nullWhenMissing(PIPELINE_MISSING, () => ctx.aws.call('core', SERVICE_PIPELINE, operation,
    ['--name', name], { query: 'pipelineName' }));
  return describedName(found ?? null, SERVICE_PIPELINE, operation) === name;
}

// One `describe-log-groups --log-group-name-prefix` call per log group, then an exact match in Node.
async function logGroupExists(ctx, name) {
  const operation = 'describe-log-groups';
  const groups = nameList(await ctx.aws.call('core', SERVICE_LOGS, operation,
    ['--log-group-name-prefix', name], { query: 'logGroups[].logGroupName', paginate: LOG_GROUP_PAGING }),
  SERVICE_LOGS, operation);
  return groups.includes(name);
}

// One `batch-get-projects` call for every CodeBuild project, matched in Node.
async function projectsExist(ctx, projectNames) {
  const operation = 'batch-get-projects';
  const found = nameList(await ctx.aws.call('core', SERVICE_BUILD, operation,
    ['--names', ...projectNames], { query: 'projects[].name' }), SERVICE_BUILD, operation);
  return new Map(projectNames.map((name) => [name, found.includes(name)]));
}

// One `describe-stack-resources` call on the application stack, matched in Node.
async function resourcesOf(ctx, stackName) {
  const operation = 'describe-stack-resources';
  const found = await nullWhenMissing(STACK_MISSING, () => ctx.aws.call('core', SERVICE_STACK, operation,
    ['--stack-name', stackName], { query: 'StackResources[].PhysicalResourceId' }));
  return new Set(nameList(found ?? [], SERVICE_STACK, operation));
}

// Confirm every Derived name: a Map of name key to `true`, `false`, or (no check for it) absent.
async function confirmDerivedNames(ctx) {
  const { naming } = ctx;
  const tableEntries = naming.entries.filter((entry) => entry.source === 'table');
  const manifestEntries = naming.entries.filter((entry) => entry.source === 'manifest');
  const results = new Map();
  for (const entry of tableEntries.filter((item) => STACK_NAMES.has(item.name))) {
    results.set(entry.name, await stackExists(ctx, entry.value));
  }
  if (naming.has('pipeline')) {
    const exists = await pipelineExists(ctx, naming.value('pipeline'));
    results.set('pipeline', exists);
    // The ARN names the same pipeline, so the one call confirms both.
    if (naming.has('pipelineArn')) {
      results.set('pipelineArn', exists);
    }
  }
  for (const entry of tableEntries.filter((item) => LOG_GROUP_NAMES.has(item.name))) {
    results.set(entry.name, await logGroupExists(ctx, entry.value));
  }
  const projects = tableEntries.filter((item) => PROJECT_NAMES.has(item.name));
  if (projects.length > 0) {
    const exist = await projectsExist(ctx, projects.map((entry) => entry.value));
    projects.forEach((entry) => results.set(entry.name, exist.get(entry.value)));
  }
  if (manifestEntries.length > 0) {
    // The application stack's own check came first. A stack known to be missing has no resources.
    const resources = results.get('applicationStack') === true
      ? await resourcesOf(ctx, naming.value('applicationStack'))
      : new Set();
    manifestEntries.forEach((entry) => results.set(entry.name, resources.has(entry.value)));
  }
  return results;
}

/**
 * `names`: print one line per Derived name and Lookup value, as its Expression followed by
 * `exists` or `missing`. Each name is confirmed with one describe call by kind (stacks, the
 * pipeline, log groups, CodeBuild projects, and the application stack's resources for the
 * Manifest's own names). Where the Stage file still defines an override, a line
 * `<expression> override matches` or `<expression> override differs` follows, compared in memory.
 * No value is printed. Exits 1 at the end when any name or Lookup is missing.
 *
 * @param {Object} ctx - The operation context built by ad.mjs; `ctx.stage.overrides` is the Stage's override map
 * @returns {Promise<number>} `0` when every name and Lookup exists, `1` when any is missing
 * @throws {AwsError} When a describe call fails other than with "not found", or its answer has an unexpected shape
 * @example
 * // Output:
 * //   ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline exists
 * //   ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline override matches
 * //   ${CLOUDFRONT_DOMAIN} missing
 * const code = await names(ctx);
 */
async function names(ctx) {
  const { naming } = ctx;
  const overrides = ctx.stage?.overrides instanceof Map ? ctx.stage.overrides : new Map();
  const confirmed = await confirmDerivedNames(ctx);

  // The comparison runs once per override, in memory (Requirement 6.5). `null` means there is
  // nothing to compare (no target in these templates, or the target has no value).
  const compared = new Map();
  for (const [name, value] of overrides) {
    if (Object.hasOwn(OVERRIDE_TARGETS, name)) {
      const result = await naming.checkOverride(name, value);
      if (result !== null) {
        compared.set(name, result);
      }
    }
  }
  const shown = new Set();
  const printOverrides = (expression, matches) => {
    for (const [name, result] of compared) {
      if (!shown.has(name) && matches(OVERRIDE_TARGETS[name])) {
        shown.add(name);
        line(`${expression} ${result}`);
      }
    }
  };

  let missing = 0;
  for (const entry of naming.entries) {
    if (!confirmed.has(entry.name)) {
      line(`SKIPPED (no check): ${entry.expression}`);
      continue;
    }
    const exists = confirmed.get(entry.name);
    line(`${entry.expression} ${exists ? 'exists' : 'missing'}`);
    missing += exists ? 0 : 1;
    printOverrides(entry.expression, (target) => target.derived === entry.name);
  }
  for (const name of naming.lookupNames()) {
    const result = await naming.lookup(name);
    const expression = naming.lookupExpression(name);
    line(`${expression} ${result.found ? 'exists' : 'missing'}`);
    missing += result.found ? 0 : 1;
    printOverrides(expression, (target) => target.lookup === name);
  }
  // Overrides of a value that is neither a Derived name nor a Lookup (the distribution ARN, an
  // endpoint) print under their own name.
  for (const [name, result] of compared) {
    if (!shown.has(name)) {
      line(`\${${name}} ${result}`);
    }
  }
  return missing === 0 ? EXIT_OK : EXIT_STOP;
}

// Print one `STOP: <check>` line and return the exit code of a failed check.
function failCheck(text) {
  stop(text);
  return EXIT_STOP;
}

/**
 * `prepush <ref>`: the checks of Requirement 9.5 before a push, in order: the push remote is not
 * one that must not be touched and the Stage's branch exists on it (after `git fetch <pushRemote>`);
 * the pipeline is idle (one check, no wait); the remote Stage branch is an ancestor of the ref; for
 * `beta`, the ref is the tip of the remote `test` branch; and every path changed since the remote
 * Stage branch is inside the Run file's `rideAlong` globs. It stops at the first failed check and
 * prints `prepush ok` when all pass. It never pushes. On success it writes the resolved ref to
 * `pushedSha:<stage>`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs. Tests may set `ctx.gitEnv`
 * @param {Array<string>} args - `[ref]`
 * @returns {Promise<number>} `0` after `prepush ok`, `1` after a `STOP`
 * @throws {StateError} When there is no current Run, or no usable Run file (before any git or AWS call)
 * @throws {GitCallError} When a git call fails or times out
 * @example
 * const code = await prepush(ctx, ['dev']);
 */
async function prepush(ctx, [ref]) {
  const { manifest } = ctx;
  const { pushRemote, neverTouchRemotes } = manifest;
  const stageBranch = manifest.stage(ctx.stageName).branch;
  // Nothing runs before the Run and its Run file are known to be usable.
  requireRun(ctx, 'pushedSha');
  const { rideAlong } = readRunFile(ctx.projectRoot);

  // >! The target must be the push remote, never a remote the Manifest forbids (Requirement 9.6).
  if (neverTouchRemotes.includes(pushRemote)) {
    return failCheck('target push remote must not be touched');
  }
  const git = createGit({ cwd: ctx.projectRoot, pushRemote, neverTouchRemotes, env: ctx.gitEnv ?? process.env });
  const sha = await git.resolveCommit(ref);
  if (sha === null) {
    return failCheck('ref does not name a commit');
  }
  await git.fetchPushRemote();
  const remoteTip = await git.remoteBranchSha(pushRemote, stageBranch);
  if (remoteTip === null) {
    return failCheck(`target ${pushRemote}/${stageBranch} not found`);
  }

  if (await idleChecks(ctx, 1) !== EXIT_OK) {
    return failCheck('pipeline busy');
  }
  if (!await git.isAncestor(remoteTip, sha)) {
    return failCheck(`${pushRemote}/${stageBranch} is not an ancestor of ref`);
  }
  if (ctx.stageName === 'beta') {
    const testBranch = manifest.hasStage('test') ? manifest.stage('test').branch : 'test';
    const testTip = await git.remoteBranchSha(pushRemote, testBranch);
    if (testTip !== sha) {
      return failCheck(`ref is not the tip of ${pushRemote}/${testBranch}`);
    }
  }
  const outside = outsideRideAlong(await git.changedPaths(remoteTip, sha), rideAlong);
  if (outside.length > 0) {
    rideAlongStopTexts(outside).forEach((text) => stop(text));
    return EXIT_STOP;
  }
  carry(ctx, 'pushedSha', sha);
  line('prepush ok');
  return EXIT_OK;
}

/**
 * `ad __preflight <stage>` (the child of `local preflight`): the Stage checks that need the Stage's
 * AWS layer, with one idle poll. ad.mjs has already checked the token and run the Stage pre-checks.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @returns {Promise<number>} `0`, or `1` when a line is `STOP`
 * @throws {AwsCallError} When a call fails in a way the checks do not map to a line
 * @example
 * const code = await preflightChild(ctx);
 */
async function preflightChild(ctx) {
  return runStageChecks(ctx, { idleCheck: () => idleChecks(ctx, 1) });
}

// Operations of this module that later tasks implement (3.x).
async function notImplemented(ctx) {
  stop(`${ctx.op.name} is not implemented yet`);
  return EXIT_SETUP;
}

const HANDLERS = Object.freeze({
  idle,
  'exec-for-sha': execForSha,
  poll,
  actions,
  'exec-start': execStart,
  'stack-status': stackStatus,
  'build-lines': buildLines,
  'build-failure': buildFailure,
  'log-scan': logScan,
  alarms,
  names,
  prepush,
  probe: runProbe,
  x: runExtension,
  __preflight: preflightChild
});

/**
 * Run one operation of this module.
 *
 * @param {Object} ctx - The context ad.mjs builds; `ctx.op` is the registry entry
 * @param {Array} [args=[]] - The validated arguments
 * @returns {Promise<number>} The exit code: 0 ok, 1 a failed check, 3 for an operation not implemented yet
 * @example
 * const code = await run(ctx, ['0123456789abcdef-0123456789abcdef0123', 3]);
 */
export async function run(ctx, args = []) {
  const handler = Object.hasOwn(HANDLERS, ctx.op.name) ? HANDLERS[ctx.op.name] : notImplemented;
  return handler(ctx, args);
}
