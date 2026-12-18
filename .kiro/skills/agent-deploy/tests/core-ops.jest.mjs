// Tests for module `core`: part 1 (task 2.4, Requirements 7.1, 7.2, 7.3, 7.4, 7.7, 7.10, 7.11,
// 12.3): `idle`, `exec-for-sha`, `poll`, `actions`, `exec-start`, and `stack-status`; part 2
// (task 2.5, Requirements 7.5, 7.6, 7.8, 7.9): `build-lines`, `build-failure`, `log-scan`, and
// `alarms`. The `names` operation (task 2.6) is tested in naming.jest.mjs.
//
// Each test calls `run(ctx, args)` of `modules/core.mjs` with a context like the one ad.mjs builds.
// The AWS layer is the real `aws.mjs` against the fake `aws` binary (tests/fakes/aws), which
// answers from fixture files (it ignores `--query`, so a fixture holds the text the query would
// return). The sleep is an injected function, so no test waits. The property test replaces the
// AWS layer with an in-process stand-in. Nothing here calls AWS or reads a Stage file of this
// repository.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { join } from 'node:path';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { AwsError, createAws } from '../scripts/lib/aws.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { StateError, getStateValue, readState, startRun } from '../scripts/lib/state.mjs';
import { formatUtc } from '../scripts/lib/time.mjs';
import {
  ALARM_BATCH_SIZE, EXEC_FOR_SHA_INTERVAL_MS, EXEC_FOR_SHA_MAX_CHECKS, FAILURE_BLOCK_MAX_LINES,
  FAILURE_TAIL_LINES, IDLE_INTERVAL_MS, IDLE_MAX_CHECKS, LOG_SCAN_MAX_LINES, POLL_INTERVAL_MS, run
} from '../scripts/modules/core.mjs';

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

const ID_A = '11111111-1111-1111-1111-111111111111';
const ID_B = '22222222-2222-2222-2222-222222222222';
const ID_C = '33333333-3333-3333-3333-333333333333';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98';
const PIPELINE = 'acme-demoapp-test-Pipeline';
const NOW = 1797416100000;
const TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const TABLE = loadNamingTable();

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

// A context like the one ad.mjs builds for a Stage operation, with the real AWS layer against the
// fake binary and a recording sleep.
function makeCtx(project, operationName, { templates = TEMPLATES, stageName = 'test' } = {}) {
  const operation = findOperation('stage', operationName);
  const sleeps = [];
  const loaded = loadManifest({ projectRoot: project.root });
  const ctx = {
    op: operation,
    stageName,
    projectRoot: project.root,
    manifest: loaded.manifest,
    naming: createNaming({ table: TABLE, templates, names: {}, endpoints: {}, ids: IDS }),
    aws: createAws({
      operation,
      profile: 'fake-test-profile',
      region: 'us-east-1',
      env: { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' },
      sleep: async () => {}
    }),
    sleep: jest.fn(async (ms) => {
      sleeps.push(ms);
    }),
    now: () => NOW
  };
  return { ctx, sleeps };
}

function withRun(project) {
  startRun(project.root, '.kiro/specs/0-0-8-example', { kitVersion: '1.0.0' });
}

function fixture(project, name, value) {
  project.writeFixture(name, JSON.stringify(value));
}

const LIST = 'codepipeline.list-pipeline-executions';
const row = (id, status, time = '2026-12-16T10:15:00.123000+00:00') => [id, status, time];

describe('idle (Requirement 7.1)', () => {
  it('prints the executions and `idle` after one call when none is busy', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.json`, [row(ID_A, 'Succeeded'), row(ID_B, 'Failed', '2026-12-16T09:00:00+00:00')]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'idle');
    await expect(run(ctx, [])).resolves.toBe(0);
    expect(output.out()).toEqual([
      `${ID_A} Succeeded 2026-12-16T10:15:00Z`,
      `${ID_B} Failed 2026-12-16T09:00:00Z`,
      'idle'
    ]);
    expect(sleeps).toEqual([]);
    const calls = project.awsLog();
    expect(calls).toHaveLength(1);
    // Section 11: the pipeline's Derived name, five results, a slice in the query, one page.
    expect(calls[0].argv).toEqual(expect.arrayContaining([
      'codepipeline', 'list-pipeline-executions', '--pipeline-name', PIPELINE, '--max-results', '5', '--no-paginate',
      '--query', 'pipelineExecutionSummaries[:5].[pipelineExecutionId,status,startTime]'
    ]));
  }, 60000);

  it('prints `idle` for a pipeline with no executions', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.json`, null);
    const output = capture();
    const { ctx } = makeCtx(project, 'idle');
    await expect(run(ctx, [])).resolves.toBe(0);
    expect(output.out()).toEqual(['idle']);
  }, 60000);

  it('waits 60 seconds while busy, checks again, and prints `idle` when the pipeline is free', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.1.json`, [row(ID_A, 'InProgress')]);
    fixture(project, `${LIST}.2.json`, [row(ID_B, 'Stopping'), row(ID_A, 'InProgress')]);
    fixture(project, `${LIST}.3.json`, [row(ID_A, 'Succeeded')]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'idle');
    await expect(run(ctx, [])).resolves.toBe(0);
    expect(sleeps).toEqual([IDLE_INTERVAL_MS, IDLE_INTERVAL_MS]);
    expect(IDLE_INTERVAL_MS).toBe(60000);
    expect(project.awsLog()).toHaveLength(3);
    expect(output.out().at(-1)).toBe('idle');
    expect(output.out()).not.toContain('busy');
  }, 60000);

  it('prints `busy` and exits 1 after 14 checks and 13 waits when the pipeline stays busy', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.json`, [row(ID_A, 'InProgress')]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'idle');
    await expect(run(ctx, [])).resolves.toBe(1);
    expect(IDLE_MAX_CHECKS).toBe(14);
    expect(project.awsLog()).toHaveLength(14);
    expect(sleeps).toEqual(Array(13).fill(60000));
    expect(output.out().at(-1)).toBe('busy');
    expect(output.out()).not.toContain('idle');
  }, 60000);

  it('refuses an answer that is not a list of rows with the AWS layer\'s InvalidResponse', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.json`, [{ pipelineExecutionId: ID_A }]);
    capture();
    const { ctx } = makeCtx(project, 'idle');
    const error = await run(ctx, []).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws codepipeline list-pipeline-executions: InvalidResponse');
  }, 60000);

  it('property: it checks min(busy + 1, 14) times and exits 0 only when a check finds the pipeline free', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 30 }), async (busyChecks) => {
      jest.restoreAllMocks();
      capture();
      let calls = 0;
      const sleeps = [];
      const ctx = {
        op: findOperation('stage', 'idle'),
        naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS }),
        aws: {
          call: async () => {
            calls += 1;
            return [row(ID_A, calls <= busyChecks ? 'InProgress' : 'Succeeded')];
          }
        },
        sleep: async (ms) => {
          sleeps.push(ms);
        }
      };
      const code = await run(ctx, []);
      return calls === Math.min(busyChecks + 1, IDLE_MAX_CHECKS)
        && sleeps.length === calls - 1
        && code === (busyChecks < IDLE_MAX_CHECKS ? 0 : 1);
    }), fcOptions());
  });
});

describe('exec-for-sha (Requirements 7.2, 12.3)', () => {
  const summary = (id, sha) => [id, 'InProgress', sha];

  it('prints the ID of the execution with the SHA and stores `execId:<stage>`', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${LIST}.json`, [summary(ID_C, OTHER_SHA), summary(ID_B, SHA), summary(ID_A, SHA)]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'exec-for-sha');
    await expect(run(ctx, [SHA])).resolves.toBe(0);
    // The newest match wins (the API answers newest first).
    expect(output.out()).toEqual([ID_B]);
    expect(sleeps).toEqual([]);
    expect(getStateValue(project.root, 'execId:test')).toBe(ID_B);
    expect(readState(project.root).values).toEqual({ 'execId:test': ID_B });
    const [call] = project.awsLog();
    expect(call.argv).toEqual(expect.arrayContaining([
      '--pipeline-name', PIPELINE, '--max-results', '20', '--no-paginate',
      '--query', 'pipelineExecutionSummaries[:20].[pipelineExecutionId,status,sourceRevisions[0].revisionId]'
    ]));
    // >! The SHA is matched in Node. It never reaches an AWS argument or a query.
    expect(JSON.stringify(project.awsLog())).not.toContain(SHA);
  }, 60000);

  it('waits 30 seconds between checks until the execution appears', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${LIST}.1.json`, [summary(ID_C, OTHER_SHA), summary(ID_B, null)]);
    fixture(project, `${LIST}.2.json`, [summary(ID_A, SHA), summary(ID_C, OTHER_SHA)]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'exec-for-sha');
    await expect(run(ctx, [SHA])).resolves.toBe(0);
    expect(sleeps).toEqual([EXEC_FOR_SHA_INTERVAL_MS]);
    expect(EXEC_FOR_SHA_INTERVAL_MS).toBe(30000);
    expect(output.out()).toEqual([ID_A]);
    expect(getStateValue(project.root, 'execId:test')).toBe(ID_A);
  }, 60000);

  it('prints `none`, exits 1, and writes nothing after 10 checks and 9 waits', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${LIST}.json`, [summary(ID_C, OTHER_SHA)]);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'exec-for-sha');
    await expect(run(ctx, [SHA])).resolves.toBe(1);
    expect(EXEC_FOR_SHA_MAX_CHECKS).toBe(10);
    expect(project.awsLog()).toHaveLength(10);
    expect(sleeps).toEqual(Array(9).fill(30000));
    expect(output.out()).toEqual(['none']);
    expect(getStateValue(project.root, 'execId:test')).toBeNull();
  }, 60000);

  it('stops before any AWS call or wait when there is no Run to write to', async () => {
    const project = track(makeProject());
    fixture(project, `${LIST}.json`, [summary(ID_A, SHA)]);
    capture();
    const { ctx, sleeps } = makeCtx(project, 'exec-for-sha');
    const error = await run(ctx, [SHA]).catch((caught) => caught);
    expect(error).toBeInstanceOf(StateError);
    expect(error.message).toBe('no run (run local run-start)');
    expect(project.awsLog()).toEqual([]);
    expect(sleeps).toEqual([]);
  }, 60000);
});

describe('poll (Requirement 7.3)', () => {
  const GET = 'codepipeline.get-pipeline-execution';
  const NOW_TEXT = formatUtc(NOW);

  it.each([
    ['Succeeded', 0],
    ['Failed', 1],
    ['Stopped', 1],
    ['Superseded', 1]
  ])('stops at %s with exit %i after one line', async (status, code) => {
    const project = track(makeProject());
    fixture(project, `${GET}.json`, status);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'poll');
    await expect(run(ctx, [ID_A, 5])).resolves.toBe(code);
    expect(output.out()).toEqual([`${NOW_TEXT} ${status}`]);
    expect(output.err()).toEqual([]);
    expect(sleeps).toEqual([]);
    const [call] = project.awsLog();
    expect(call.argv).toEqual(expect.arrayContaining([
      'codepipeline', 'get-pipeline-execution', '--pipeline-name', PIPELINE, '--pipeline-execution-id', ID_A,
      '--no-paginate', '--query', 'pipelineExecution.status'
    ]));
  }, 60000);

  it('prints one line per check, waits 60 seconds between checks, and stops at the final status', async () => {
    const project = track(makeProject());
    fixture(project, `${GET}.1.json`, 'InProgress');
    fixture(project, `${GET}.2.json`, 'Stopping');
    fixture(project, `${GET}.3.json`, 'Succeeded');
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'poll');
    await expect(run(ctx, [ID_A, 10])).resolves.toBe(0);
    expect(output.out()).toEqual([`${NOW_TEXT} InProgress`, `${NOW_TEXT} Stopping`, `${NOW_TEXT} Succeeded`]);
    expect(sleeps).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
    expect(POLL_INTERVAL_MS).toBe(60000);
  }, 60000);

  it('stops at the poll limit with exit 1 and a STOP line, and does not wait after the last check', async () => {
    const project = track(makeProject());
    fixture(project, `${GET}.json`, 'InProgress');
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'poll');
    await expect(run(ctx, [ID_A, 3])).resolves.toBe(1);
    expect(project.awsLog()).toHaveLength(3);
    expect(sleeps).toEqual([60000, 60000]);
    expect(output.out()).toEqual(Array(3).fill(`${NOW_TEXT} InProgress`));
    expect(output.err()).toEqual(['STOP: poll limit 3 reached']);
  }, 60000);

  it('makes one check and no wait when the limit is 1', async () => {
    const project = track(makeProject());
    fixture(project, `${GET}.json`, 'InProgress');
    capture();
    const { ctx, sleeps } = makeCtx(project, 'poll');
    await expect(run(ctx, [ID_A, 1])).resolves.toBe(1);
    expect(project.awsLog()).toHaveLength(1);
    expect(sleeps).toEqual([]);
  }, 60000);

  it('refuses a status that is not a word with the AWS layer\'s InvalidResponse, printing nothing', async () => {
    const project = track(makeProject());
    fixture(project, `${GET}.json`, 'Succeeded; rm -rf /');
    const output = capture();
    const { ctx } = makeCtx(project, 'poll');
    const error = await run(ctx, [ID_A, 3]).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws codepipeline get-pipeline-execution: InvalidResponse');
    expect(output.out()).toEqual([]);
  }, 60000);

  it('reports an AWS error by its code only', async () => {
    const project = track(makeProject());
    project.writeFixture(`${GET}.error`, 'PipelineExecutionNotFoundException\nno such execution arn:aws:codepipeline:us-east-1:111111111111:x');
    capture();
    const { ctx } = makeCtx(project, 'poll');
    const error = await run(ctx, [ID_A, 3]).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws codepipeline get-pipeline-execution: PipelineExecutionNotFoundException');
    expect(error.exitCode).toBe(3);
  }, 60000);
});

describe('actions (Requirement 7.4)', () => {
  const ACTIONS = 'codepipeline.list-action-executions';

  it('prints one line per action, oldest first by epoch time, whatever the offset text looks like', async () => {
    const project = track(makeProject());
    // The API answers newest first. 11:30+02:00 is 09:30Z, earlier than 10:00Z although it sorts later as text.
    fixture(project, `${ACTIONS}.json`, {
      Items: [
        ['Deploy', 'ExecuteChangeSet', 'InProgress', '2026-12-16T10:20:00.5+00:00', '2026-12-16T10:21:00+00:00'],
        ['Build', 'BuildAction', 'Succeeded', '2026-12-16T10:00:00+00:00', '2026-12-16T10:10:00+00:00'],
        ['Source', 'SourceAction', 'Succeeded', '2026-12-16T11:30:00+02:00', '2026-12-16T11:31:00+02:00']
      ],
      NextToken: null
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'actions');
    await expect(run(ctx, [ID_A])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'Source SourceAction Succeeded 2026-12-16T09:30:00Z 2026-12-16T09:31:00Z',
      'Build BuildAction Succeeded 2026-12-16T10:00:00Z 2026-12-16T10:10:00Z',
      'Deploy ExecuteChangeSet InProgress 2026-12-16T10:20:00Z 2026-12-16T10:21:00Z'
    ]);
    const [call] = project.awsLog();
    expect(call.argv).toEqual(expect.arrayContaining([
      'codepipeline', 'list-action-executions', '--pipeline-name', PIPELINE, '--filter', `pipelineExecutionId=${ID_A}`
    ]));
    // A list query: the AWS layer wraps the fixed query to carry the page token (Requirement 7.11).
    expect(call.argv.at(-1)).toBe(
      '{Items: actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime], NextToken: NextToken}'
    );
  }, 60000);

  it('reads every page', async () => {
    const project = track(makeProject());
    fixture(project, `${ACTIONS}.1.json`, {
      Items: [['Build', 'BuildAction', 'Succeeded', '2026-12-16T10:00:00Z', '2026-12-16T10:10:00Z']], NextToken: 'page2token'
    });
    fixture(project, `${ACTIONS}.2.json`, {
      Items: [['Source', 'SourceAction', 'Succeeded', '2026-12-16T09:00:00Z', '2026-12-16T09:01:00Z']], NextToken: null
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'actions');
    await expect(run(ctx, [ID_A])).resolves.toBe(0);
    expect(output.out().map((entry) => entry.split(' ')[0])).toEqual(['Source', 'Build']);
    expect(project.awsLog()).toHaveLength(2);
  }, 60000);

  it('prints nothing for an execution with no actions', async () => {
    const project = track(makeProject());
    fixture(project, `${ACTIONS}.json`, { Items: [], NextToken: null });
    const output = capture();
    const { ctx } = makeCtx(project, 'actions');
    await expect(run(ctx, [ID_A])).resolves.toBe(0);
    expect(output.out()).toEqual([]);
  }, 60000);

  it('accepts times given as epoch seconds', async () => {
    const project = track(makeProject());
    fixture(project, `${ACTIONS}.json`, { Items: [['Build', 'BuildAction', 'Succeeded', NOW / 1000, NOW / 1000 + 60]], NextToken: null });
    const output = capture();
    const { ctx } = makeCtx(project, 'actions');
    await expect(run(ctx, [ID_A])).resolves.toBe(0);
    expect(output.out()).toEqual([`Build BuildAction Succeeded ${formatUtc(NOW)} ${formatUtc(NOW + 60000)}`]);
  }, 60000);
});

describe('exec-start (Requirements 7.10, 12.3)', () => {
  const GET = 'codepipeline.get-pipeline-execution';

  it('prints the start time in UTC and stores `execStart:<stage>`', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${GET}.json`, [ID_B, 'InProgress']);
    // 12:15:03+02:00 is 10:15:03Z.
    fixture(project, `${LIST}.json`, [[ID_A, '2026-12-16T09:00:00+00:00'], [ID_B, '2026-12-16T12:15:03.987+02:00']]);
    const output = capture();
    const { ctx } = makeCtx(project, 'exec-start');
    await expect(run(ctx, [ID_B])).resolves.toBe(0);
    expect(output.out()).toEqual(['2026-12-16T10:15:03Z']);
    expect(getStateValue(project.root, 'execStart:test')).toBe('2026-12-16T10:15:03Z');
    const [first, second] = project.awsLog();
    expect(first.argv).toEqual(expect.arrayContaining([
      'get-pipeline-execution', '--pipeline-execution-id', ID_B, '--query', 'pipelineExecution.[pipelineExecutionId,status]'
    ]));
    expect(second.argv).toEqual(expect.arrayContaining([
      'list-pipeline-executions', '--max-results', '100', '--query', 'pipelineExecutionSummaries[:100].[pipelineExecutionId,startTime]'
    ]));
  }, 60000);

  it('stops with exit 1 and stores nothing when the execution is not among the newest 100', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${GET}.json`, [ID_B, 'Succeeded']);
    fixture(project, `${LIST}.json`, [[ID_A, '2026-12-16T09:00:00+00:00']]);
    const output = capture();
    const { ctx } = makeCtx(project, 'exec-start');
    await expect(run(ctx, [ID_B])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: execution is not among the newest 100']);
    expect(output.out()).toEqual([]);
    expect(getStateValue(project.root, 'execStart:test')).toBeNull();
  }, 60000);

  it('refuses an answer for another execution', async () => {
    const project = track(makeProject());
    withRun(project);
    fixture(project, `${GET}.json`, [ID_C, 'Succeeded']);
    capture();
    const { ctx } = makeCtx(project, 'exec-start');
    const error = await run(ctx, [ID_B]).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.code).toBe('InvalidResponse');
    expect(project.awsLog()).toHaveLength(1);
  }, 60000);

  it('stops before any AWS call when there is no Run to write to', async () => {
    const project = track(makeProject());
    capture();
    const { ctx } = makeCtx(project, 'exec-start');
    await expect(run(ctx, [ID_B])).rejects.toBeInstanceOf(StateError);
    expect(project.awsLog()).toEqual([]);
  }, 60000);
});

describe('stack-status (Requirement 7.7)', () => {
  const DESCRIBE = 'cloudformation.describe-stacks';

  it('prints the application stack status by default', async () => {
    const project = track(makeProject());
    fixture(project, `${DESCRIBE}.json`, 'UPDATE_COMPLETE');
    const output = capture();
    const { ctx } = makeCtx(project, 'stack-status');
    await expect(run(ctx, [])).resolves.toBe(0);
    expect(output.out()).toEqual(['UPDATE_COMPLETE']);
    const [call] = project.awsLog();
    expect(call.argv).toEqual(expect.arrayContaining([
      'cloudformation', 'describe-stacks', '--stack-name', 'acme-demoapp-test-application', '--no-paginate',
      '--query', 'Stacks[0].StackStatus'
    ]));
  }, 60000);

  it.each([
    ['application', 'acme-demoapp-test-application'],
    ['pipeline', 'acme-demoapp-test-pipeline'],
    ['network', 'acme-demoapp-test-network']
  ])('describes the %s stack by its Derived name', async (kind, stackName) => {
    const project = track(makeProject());
    fixture(project, `${DESCRIBE}.json`, 'CREATE_COMPLETE');
    const output = capture();
    const { ctx } = makeCtx(project, 'stack-status');
    await expect(run(ctx, [kind])).resolves.toBe(0);
    expect(output.out()).toEqual(['CREATE_COMPLETE']);
    expect(project.awsLog()[0].argv).toEqual(expect.arrayContaining(['--stack-name', stackName]));
  }, 60000);

  it('stops with exit 1 and no AWS call when the templates define no stack of that kind', async () => {
    const project = track(makeProject());
    const output = capture();
    const { ctx } = makeCtx(project, 'stack-status', { templates: { pipeline: 'pipeline@2' } });
    await expect(run(ctx, ['network'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: no network stack in the manifest templates']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);

  it('refuses an answer that is not a status', async () => {
    const project = track(makeProject());
    fixture(project, `${DESCRIBE}.json`, 'not a status');
    capture();
    const { ctx } = makeCtx(project, 'stack-status');
    const error = await run(ctx, []).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.code).toBe('InvalidResponse');
  }, 60000);

  it('reports a missing stack by the AWS error code', async () => {
    const project = track(makeProject());
    project.writeFixture(`${DESCRIBE}.error`, 'ValidationError\nStack with id x does not exist');
    capture();
    const { ctx } = makeCtx(project, 'stack-status');
    const error = await run(ctx, []).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws cloudformation describe-stacks: ValidationError');
  }, 60000);
});

describe('operations still to build', () => {
  it('prints STOP and exits 3 for an operation of the module that a later task implements', async () => {
    const project = track(makeProject());
    const output = capture();
    // Every operation of module `core` has a handler since task 3.8, so the registry holds none
    // to try. A name the module does not know is what a later operation would look like.
    const { ctx } = makeCtx(project, 'idle');
    await expect(run({ ...ctx, op: { name: 'future-operation' } }, [])).resolves.toBe(3);
    expect(output.err()).toEqual(['STOP: future-operation is not implemented yet']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);
});

// ---- Part 2 (task 2.5) ----
const BUILD_UUID = '44444444-4444-4444-4444-444444444444';
const OLD_UUID = '55555555-5555-5555-5555-555555555555';
const POST_UUID = '66666666-6666-6666-6666-666666666666';
const ACTION_ROWS = 'codepipeline.list-action-executions';
const BUILDS = 'codebuild.batch-get-builds';
const EVENTS = 'logs.filter-log-events';

// A build with its log events. `messages` is what `events[].message` returns.
function setUpBuild(project, messages, { postDeploy = false } = {}) {
  const buildId = `acme-demoapp-test-Build:${BUILD_UUID}`;
  const postId = `acme-demoapp-test-PostDeploy:${POST_UUID}`;
  fixture(project, `${ACTION_ROWS}.json`, {
    Items: [
      ['Source', 'SourceAction', 'Succeeded', '2026-12-16T09:00:00+00:00', null],
      ['Build', 'BuildAction', 'Failed', '2026-12-16T10:00:00+00:00', buildId],
      ['Deploy', 'PostDeployAction', 'Succeeded', '2026-12-16T10:30:00+00:00', postId],
      ['Deploy', 'ExecuteChangeSet', 'Succeeded', '2026-12-16T10:20:00+00:00', 'a-stack-name-not-a-build']
    ],
    NextToken: null
  });
  fixture(project, `${BUILDS}.json`, [
    postDeploy ? '/aws/codebuild/acme-demoapp-test-PostDeploy' : '/aws/codebuild/acme-demoapp-test-Build',
    postDeploy ? POST_UUID : BUILD_UUID
  ]);
  fixture(project, `${EVENTS}.json`, { Items: messages, NextToken: null });
}

describe('build-lines (Requirements 7.5, 7.11)', () => {
  it('prints the build UUID and only the lines that match the Build pattern set', async () => {
    const project = track(makeProject());
    setUpBuild(project, [
      'Processing function: read-function\nnpm notice irrelevant',
      'Test Suites: 3 passed, 3 total',
      'something unrelated',
      'Tests:       30 passed, 30 total\n'
    ]);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(0);
    // The default test Manifest holds `build: ['Test Suites:', 'Tests:']`.
    expect(output.out()).toEqual([`build ${BUILD_UUID}`, 'Test Suites: 3 passed, 3 total', 'Tests:       30 passed, 30 total']);
    const [list, builds, events] = project.awsLog();
    expect(list.argv).toEqual(expect.arrayContaining([
      'codepipeline', 'list-action-executions', '--pipeline-name', PIPELINE, '--filter', `pipelineExecutionId=${ID_A}`
    ]));
    // Section 11: the project's Derived name joined to the UUID, a fixed query, and the stream of that build.
    expect(builds.argv).toEqual(expect.arrayContaining([
      'codebuild', 'batch-get-builds', '--ids', `acme-demoapp-test-Build:${BUILD_UUID}`, '--no-paginate',
      '--query', 'builds[0].logs.[groupName,streamName]'
    ]));
    expect(events.argv).toEqual(expect.arrayContaining([
      'logs', 'filter-log-events', '--log-group-name', '/aws/codebuild/acme-demoapp-test-Build',
      '--log-stream-names', BUILD_UUID
    ]));
    expect(events.argv.at(-1)).toBe('{Items: events[].message, NextToken: NextToken}');
    expect(project.awsLog()).toHaveLength(3);
  }, 60000);
  it('uses the PostDeploy project and the `postDeploy` pattern set for PostDeploy', async () => {
    const project = track(makeProject());
    setUpBuild(project, ['Test Suites: 1', 'Outcome: pass'], { postDeploy: true });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'PostDeploy'])).resolves.toBe(0);
    expect(output.out()).toEqual([`build ${POST_UUID}`, 'Outcome: pass']);
    expect(project.awsLog()[1].argv).toEqual(expect.arrayContaining(['--ids', `acme-demoapp-test-PostDeploy:${POST_UUID}`]));
  }, 60000);
  it('drops every VERIFY_REPORT line before the line reaches the mask, even when it matches a pattern', async () => {
    const project = track(makeProject());
    setUpBuild(project, [
      'Tests: VERIFY_REPORT {"secret":"x"}',
      'Tests: 5 passed\nTest Suites: VERIFY_REPORT again'
    ]);
    const seen = [];
    setMask((text) => {
      seen.push(text);
      return text;
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(0);
    expect(output.out()).toEqual([`build ${BUILD_UUID}`, 'Tests: 5 passed']);
    expect(seen.join('\n')).not.toContain('VERIFY_REPORT');
  }, 60000);
  it('picks the newest build when the execution has two for the project', async () => {
    const project = track(makeProject());
    setUpBuild(project, ['Tests: 1']);
    fixture(project, `${ACTION_ROWS}.json`, {
      Items: [
        ['Build', 'BuildAction', 'Succeeded', '2026-12-16T09:30:00+00:00', `acme-demoapp-test-Build:${OLD_UUID}`],
        ['Build', 'BuildAction', 'Failed', '2026-12-16T11:45:00+02:00', `acme-demoapp-test-Build:${BUILD_UUID}`]
      ],
      NextToken: null
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(0);
    // 11:45+02:00 is 09:45Z, newer than 09:30Z although it sorts earlier as text.
    expect(output.out()[0]).toBe(`build ${BUILD_UUID}`);
  }, 60000);
  it('does not match a build of another project that shares a prefix', async () => {
    const project = track(makeProject());
    fixture(project, `${ACTION_ROWS}.json`, {
      Items: [['Build', 'BuildAction', 'Failed', '2026-12-16T10:00:00Z', `acme-demoapp-test-BuildX:${BUILD_UUID}`]],
      NextToken: null
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: no Build build in this execution']);
    expect(project.awsLog()).toHaveLength(1);
  }, 60000);
  it('stops with exit 1 when the build has no log yet', async () => {
    const project = track(makeProject());
    setUpBuild(project, []);
    fixture(project, `${BUILDS}.json`, [null, null]);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: build has no log yet']);
    expect(project.awsLog()).toHaveLength(2);
  }, 60000);
  it('stops before any AWS call when the Manifest has no pattern set for the action', async () => {
    const project = track(makeProject({ manifest: { logPatterns: { postDeploy: undefined } } }));
    setUpBuild(project, []);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-lines');
    await expect(run(ctx, [ID_A, 'PostDeploy'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: no logPatterns.postDeploy in the manifest']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);
  it('refuses a log answer that is not a list of strings', async () => {
    const project = track(makeProject());
    setUpBuild(project, [42]);
    capture();
    const { ctx } = makeCtx(project, 'build-lines');
    const error = await run(ctx, [ID_A, 'Build']).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws logs filter-log-events: InvalidResponse');
  }, 60000);
});

describe('build-failure (Requirements 7.6, 7.11)', () => {
  const numbered = (prefix, count) => Array.from({ length: count }, (_unused, index) => `${prefix}-${index + 1}`);
  const LOG = [
    'echo Processing function: ghost || exit 1',
    '[Container] 2026/12/16 10:00:00 Running command echo "Error: echoed"',
    '  # FAIL in a comment',
    'Processing function: alpha',
    'alpha ok',
    'Processing layer: beta',
    'beta line',
    ...numbered('noise', 12),
    'npm ERR! code ELIFECYCLE',
    ...numbered('after', 6),
    ...numbered('tail', 30)
  ];
  it('prints the last real processing block, the lines around the first real error, and the last 25 lines', async () => {
    const project = track(makeProject());
    setUpBuild(project, LOG);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-failure');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(0);
    const expected = [
      `build ${BUILD_UUID}`,
      '-- last processing block',
      // The marker, then the lines after it, capped at 40 lines in all.
      'Processing layer: beta', 'beta line', ...numbered('noise', 12), 'npm ERR! code ELIFECYCLE',
      ...numbered('after', 6), ...numbered('tail', 19),
      '-- first error',
      ...numbered('noise', 12).slice(-5), 'npm ERR! code ELIFECYCLE', ...numbered('after', 5),
      '-- last 25 lines',
      ...numbered('tail', 30).slice(-25)
    ];
    expect(output.out()).toEqual(expected);
    expect(FAILURE_BLOCK_MAX_LINES).toBe(40);
    expect(FAILURE_TAIL_LINES).toBe(25);
  }, 60000);
  it('prints `none` for a missing block or error and keeps the short log whole', async () => {
    const project = track(makeProject());
    setUpBuild(project, ['one', '', 'two\r', '\u001b[32mthree\u001b[0m']);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-failure');
    await expect(run(ctx, [ID_A, 'Build'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      `build ${BUILD_UUID}`, '-- last processing block', 'none', '-- first error', 'none', '-- last 25 lines',
      'one', 'two', 'three'
    ]);
  }, 60000);
  it('starts the error context at the first line when the error is near the top', async () => {
    const project = track(makeProject());
    setUpBuild(project, ['FAIL one', 'two']);
    const output = capture();
    const { ctx } = makeCtx(project, 'build-failure');
    await run(ctx, [ID_A, 'Build']);
    const lines = output.out();
    const start = lines.indexOf('-- first error');
    expect(lines.slice(start, start + 4)).toEqual(['-- first error', 'FAIL one', 'two', '-- last 25 lines']);
  }, 60000);
  it('drops VERIFY_REPORT lines before masking', async () => {
    const project = track(makeProject());
    setUpBuild(project, ['VERIFY_REPORT {"x":1}', 'plain line']);
    const seen = [];
    setMask((text) => {
      seen.push(text);
      return text;
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-failure');
    await run(ctx, [ID_A, 'Build']);
    expect(output.out()).toContain('plain line');
    expect(seen.join('\n')).not.toContain('VERIFY_REPORT');
  }, 60000);
  it('stops with exit 1 when the execution has no such build', async () => {
    const project = track(makeProject());
    fixture(project, `${ACTION_ROWS}.json`, { Items: [], NextToken: null });
    const output = capture();
    const { ctx } = makeCtx(project, 'build-failure');
    await expect(run(ctx, [ID_A, 'PostDeploy'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: no PostDeploy build in this execution']);
  }, 60000);
  it('property: the tail is the last min(25, n) real lines, in order, whatever the log holds', async () => {
    const realLine = fc.stringMatching(/^[a-z0-9]{1,20}$/);
    const echoed = fc.constantFrom('# comment', '[Container] marker', 'cd x || exit 1');
    await fc.assert(fc.asyncProperty(
      fc.array(fc.oneof({ weight: 3, arbitrary: realLine }, { weight: 1, arbitrary: echoed }), { maxLength: 80 }),
      async (lines) => {
        jest.restoreAllMocks();
        const output = capture();
        const calls = [
          [['Build', 'BuildAction', 'Failed', '2026-12-16T10:00:00Z', `acme-demoapp-test-Build:${BUILD_UUID}`]],
          ['/aws/codebuild/x', BUILD_UUID],
          lines
        ];
        const ctx = {
          op: findOperation('stage', 'build-failure'),
          naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS }),
          aws: { call: async () => calls.shift() }
        };
        await run(ctx, [ID_A, 'Build']);
        const printed = output.out();
        const tail = printed.slice(printed.indexOf(`-- last ${FAILURE_TAIL_LINES} lines`) + 1);
        const real = lines.filter((text) => !/^\s*#|^\[Container\]|\|\| exit 1\s*$/.test(text));
        return JSON.stringify(tail) === JSON.stringify(real.slice(-FAILURE_TAIL_LINES));
      }
    ), fcOptions());
  });
});

describe('log-scan (Requirements 7.8, 7.11)', () => {
  const RESOURCE = 'cloudformation.describe-stack-resource';
  const START = Date.parse('2026-12-16T10:00:00Z');
  const END = Date.parse('2026-12-16T10:30:00Z');
  const SET = { logPatterns: { errors: ['ERROR', 'Task timed out'] } };
  const events = (items) => ({ Items: items, NextToken: null });
  it('counts each pattern and prints lines only for the patterns that matched', async () => {
    const project = track(makeProject({ manifest: SET }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction']);
    fixture(project, `${EVENTS}.1.json`, events(['ERROR one\n', 'ERROR two']));
    fixture(project, `${EVENTS}.2.json`, events([]));
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await expect(run(ctx, ['ReadFunction', START, END, 'errors'])).resolves.toBe(0);
    expect(output.out()).toEqual(['ERROR=2', 'ERROR one', 'ERROR two', 'Task timed out=0']);
    const [resource, first, second] = project.awsLog();
    expect(resource.argv).toEqual(expect.arrayContaining([
      'cloudformation', 'describe-stack-resource', '--stack-name', 'acme-demoapp-test-application',
      '--logical-resource-id', 'ReadFunction', '--no-paginate',
      '--query', 'StackResourceDetail.[ResourceType,PhysicalResourceId]'
    ]));
    // Each pattern is a quoted literal in its own call, with epoch milliseconds for the range.
    expect(first.argv).toEqual(expect.arrayContaining([
      'logs', 'filter-log-events', '--log-group-name', '/aws/lambda/acme-demoapp-test-ReadFunction',
      '--start-time', String(START), '--end-time', String(END), '--filter-pattern', '"ERROR"'
    ]));
    expect(second.argv).toEqual(expect.arrayContaining(['--filter-pattern', '"Task timed out"']));
  }, 60000);
  it('uses the physical ID of a log group as the log group', async () => {
    const project = track(makeProject({ manifest: SET }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Logs::LogGroup', '/aws/vendedlogs/acme-demoapp-test-Api']);
    fixture(project, `${EVENTS}.json`, events([]));
    capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await run(ctx, ['ApiLogGroup', START, END, 'errors']);
    expect(project.awsLog()[1].argv).toEqual(expect.arrayContaining([
      '--log-group-name', '/aws/vendedlogs/acme-demoapp-test-Api'
    ]));
  }, 60000);
  it('ends the range at the current time when no end is given', async () => {
    const project = track(makeProject({ manifest: SET }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction']);
    fixture(project, `${EVENTS}.json`, events([]));
    capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await expect(run(ctx, ['ReadFunction', NOW - 60000, 'errors'])).resolves.toBe(0);
    expect(project.awsLog()[1].argv).toEqual(expect.arrayContaining([
      '--start-time', String(NOW - 60000), '--end-time', String(NOW)
    ]));
  }, 60000);
  it('prints at most 20 lines for a pattern and counts every event', async () => {
    const project = track(makeProject({ manifest: { logPatterns: { errors: ['ERROR'] } } }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction']);
    fixture(project, `${EVENTS}.json`, events(Array.from({ length: 33 }, (_unused, index) => `ERROR ${index + 1}`)));
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await run(ctx, ['ReadFunction', START, END, 'errors']);
    const printed = output.out();
    expect(printed[0]).toBe('ERROR=33');
    expect(printed).toHaveLength(1 + LOG_SCAN_MAX_LINES);
    expect(printed.at(-1)).toBe('ERROR 20');
  }, 60000);
  it('drops VERIFY_REPORT lines before masking and does not count them', async () => {
    const project = track(makeProject({ manifest: { logPatterns: { errors: ['ERROR'] } } }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction']);
    fixture(project, `${EVENTS}.json`, events(['ERROR VERIFY_REPORT {}', 'ERROR real']));
    const seen = [];
    setMask((text) => {
      seen.push(text);
      return text;
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await run(ctx, ['ReadFunction', START, END, 'errors']);
    expect(output.out()).toEqual(['ERROR=1', 'ERROR real']);
    expect(seen.join('\n')).not.toContain('VERIFY_REPORT');
  }, 60000);
  it.each([
    ['a double quote', 'say "hi"'],
    ['a backslash', 'tail\\'],
    ['a newline', 'two\nlines']
  ])('refuses a pattern with %s before any AWS call', async (_label, pattern) => {
    const project = track(makeProject({ manifest: { logPatterns: { errors: ['ERROR', pattern] } } }));
    fixture(project, `${RESOURCE}.json`, ['AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction']);
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await expect(run(ctx, ['ReadFunction', START, END, 'errors'])).resolves.toBe(2);
    expect(output.out().join('\n')).not.toContain(pattern);
    expect(output.out()).toEqual(['refused: pattern 2 of errors: a quote, backslash, or control character is not allowed']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);
  it('stops for a resource that is neither a Lambda function nor a log group', async () => {
    const project = track(makeProject({ manifest: SET }));
    fixture(project, `${RESOURCE}.json`, ['AWS::DynamoDB::Table', 'acme-demoapp-test-Users']);
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await expect(run(ctx, ['UsersTable', START, END, 'errors'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: UsersTable is not a Lambda function or a log group']);
    expect(project.awsLog()).toHaveLength(1);
  }, 60000);
  it('stops before any AWS call when the end is not after the start', async () => {
    const project = track(makeProject({ manifest: SET }));
    const output = capture();
    const { ctx } = makeCtx(project, 'log-scan');
    await expect(run(ctx, ['ReadFunction', END, START, 'errors'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: end is not after start']);
    expect(project.awsLog()).toEqual([]);
  }, 60000);
  it('property: a pattern reaches the filter only inside quotes and only when it has no quote, backslash, or control character', async () => {
    await fc.assert(fc.asyncProperty(fc.string({ maxLength: 40 }), async (pattern) => {
      jest.restoreAllMocks();
      capture();
      const sent = [];
      const ctx = {
        op: findOperation('stage', 'log-scan'),
        manifest: { logPatterns: { errors: [pattern] } },
        naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS }),
        now: () => NOW,
        aws: {
          call: async (_module, service, _operation, params) => {
            if (service === 'cloudformation') {
              return ['AWS::Lambda::Function', 'fn'];
            }
            sent.push(params[params.indexOf('--filter-pattern') + 1]);
            return [];
          }
        }
      };
      const code = await run(ctx, ['ReadFunction', NOW - 1000, 'errors']);
      const safe = pattern !== '' && !/["\\\u0000-\u001f\u007f]/.test(pattern);
      return safe
        ? code === 0 && sent.length === 1 && sent[0] === `"${pattern}"`
        : code === 2 && sent.length === 0;
    }), fcOptions());
  });
});

describe('alarms (Requirements 7.9, 7.11)', () => {
  const RESOURCES = 'cloudformation.describe-stack-resources';
  const DESCRIBE = 'cloudwatch.describe-alarms';
  const resource = (logical, type = 'AWS::CloudWatch::Alarm') => [logical, `acme-demoapp-test-${logical}-X1`, type];
  const states = (items) => ({ Items: items, NextToken: null });
  it('prints `<logical id> <state>` for each alarm resource only, sorted by logical ID', async () => {
    const project = track(makeProject());
    fixture(project, `${RESOURCES}.json`, [
      resource('ReadErrorsAlarm'), resource('ReadFunction', 'AWS::Lambda::Function'), resource('ApiLatencyAlarm'),
      resource('CompositeAlarm', 'AWS::CloudWatch::CompositeAlarm'), resource('IdleAlarm')
    ]);
    fixture(project, `${DESCRIBE}.json`, states([
      ['acme-demoapp-test-ReadErrorsAlarm-X1', 'ALARM'], ['acme-demoapp-test-ApiLatencyAlarm-X1', 'OK']
    ]));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarms');
    await expect(run(ctx, [])).resolves.toBe(0);
    // `IdleAlarm` was not returned by CloudWatch: `unknown`.
    expect(output.out()).toEqual(['ApiLatencyAlarm OK', 'IdleAlarm unknown', 'ReadErrorsAlarm ALARM']);
    const [stackCall, alarmCall] = project.awsLog();
    expect(stackCall.argv).toEqual(expect.arrayContaining([
      'cloudformation', 'describe-stack-resources', '--stack-name', 'acme-demoapp-test-application'
    ]));
    expect(alarmCall.argv).toEqual(expect.arrayContaining([
      'cloudwatch', 'describe-alarms', '--alarm-names', 'acme-demoapp-test-ApiLatencyAlarm-X1',
      'acme-demoapp-test-IdleAlarm-X1', 'acme-demoapp-test-ReadErrorsAlarm-X1'
    ]));
    expect(alarmCall.argv.at(-1)).toBe('{Items: MetricAlarms[].[AlarmName,StateValue], NextToken: NextToken}');
  }, 60000);
  it('prints `none` and does not call CloudWatch when the stack has no alarm', async () => {
    const project = track(makeProject());
    fixture(project, `${RESOURCES}.json`, [resource('ReadFunction', 'AWS::Lambda::Function')]);
    const output = capture();
    const { ctx } = makeCtx(project, 'alarms');
    await expect(run(ctx, [])).resolves.toBe(0);
    expect(output.out()).toEqual(['none']);
    expect(project.awsLog()).toHaveLength(1);
  }, 60000);
  it('asks CloudWatch in batches of 100 names', async () => {
    const project = track(makeProject());
    const logical = Array.from({ length: 205 }, (_unused, index) => `Alarm${String(index).padStart(3, '0')}`);
    fixture(project, `${RESOURCES}.json`, logical.map((id) => resource(id)));
    fixture(project, `${DESCRIBE}.json`, states([['acme-demoapp-test-Alarm000-X1', 'OK']]));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarms');
    await expect(run(ctx, [])).resolves.toBe(0);
    const calls = project.awsLog().filter((call) => call.argv[1] === 'describe-alarms');
    const sizes = calls.map((call) => call.argv.indexOf('--profile') - call.argv.indexOf('--alarm-names') - 1);
    expect(sizes).toEqual([100, 100, 5]);
    expect(output.out()).toHaveLength(205);
    expect(output.out()[0]).toBe('Alarm000 OK');
    expect(ALARM_BATCH_SIZE).toBe(100);
  }, 60000);
  describe('deployed sha', () => {
    const rows = [
      [ID_C, 'Failed', '2026-12-16T12:00:00+00:00', OTHER_SHA],
      [ID_B, 'Succeeded', '2026-12-16T11:00:00+00:00', SHA],
      [ID_A, 'Succeeded', '2026-12-16T13:30:00+02:00', OTHER_SHA]
    ];
    function setUp(project, executions) {
      fixture(project, `${LIST}.json`, executions);
      fixture(project, `${RESOURCES}.json`, [resource('ReadErrorsAlarm')]);
      fixture(project, `${DESCRIBE}.json`, states([['acme-demoapp-test-ReadErrorsAlarm-X1', 'OK']]));
    }
    it('prints `match` when the newest Succeeded execution holds the SHA', async () => {
      const project = track(makeProject());
      // 13:30+02:00 is 11:30Z: ID_A is the newest Succeeded execution, with OTHER_SHA. Compare with it.
      setUp(project, rows);
      const output = capture();
      const { ctx } = makeCtx(project, 'alarms');
      await expect(run(ctx, [OTHER_SHA])).resolves.toBe(0);
      expect(output.out()).toEqual(['deployed sha: match', 'ReadErrorsAlarm OK']);
      const [list] = project.awsLog();
      expect(list.argv).toEqual(expect.arrayContaining([
        'codepipeline', 'list-pipeline-executions', '--pipeline-name', PIPELINE, '--max-results', '20', '--no-paginate',
        '--query', 'pipelineExecutionSummaries[:20].[pipelineExecutionId,status,startTime,sourceRevisions[0].revisionId]'
      ]));
    }, 60000);
    it('prints `differs` for the SHA of an older Succeeded or a Failed execution', async () => {
      const project = track(makeProject());
      setUp(project, rows);
      const output = capture();
      const { ctx } = makeCtx(project, 'alarms');
      await run(ctx, [SHA]);
      expect(output.out()[0]).toBe('deployed sha: differs');
    }, 60000);
    it('prints `differs` with a WARN when none of the newest 20 succeeded', async () => {
      const project = track(makeProject());
      setUp(project, [[ID_C, 'Failed', '2026-12-16T12:00:00+00:00', SHA]]);
      const output = capture();
      const { ctx } = makeCtx(project, 'alarms');
      await expect(run(ctx, [SHA])).resolves.toBe(0);
      expect(output.out()[0]).toBe('deployed sha: differs');
      expect(output.err()).toEqual(['WARN: no succeeded execution among the newest 20']);
    }, 60000);
    it('prints no `deployed sha` line without a SHA and makes no pipeline call', async () => {
      const project = track(makeProject());
      setUp(project, rows);
      const output = capture();
      const { ctx } = makeCtx(project, 'alarms');
      await run(ctx, []);
      expect(output.out()).toEqual(['ReadErrorsAlarm OK']);
      expect(project.awsLog().map((call) => call.argv[0])).toEqual(['cloudformation', 'cloudwatch']);
    }, 60000);
  });
  it('property: every alarm is asked for exactly once, in batches of at most 100, and printed once', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 350 }), async (count) => {
      jest.restoreAllMocks();
      const output = capture();
      const names = Array.from({ length: count }, (_unused, index) => `Alarm${index}`);
      const asked = [];
      const batches = [];
      const ctx = {
        op: findOperation('stage', 'alarms'),
        naming: createNaming({ table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS }),
        aws: {
          call: async (_module, service, _operation, params) => {
            if (service === 'cloudformation') {
              return names.map((id) => [id, `n-${id}`, 'AWS::CloudWatch::Alarm']);
            }
            const batch = params.slice(1);
            batches.push(batch.length);
            asked.push(...batch);
            return batch.map((name) => [name, 'OK']);
          }
        }
      };
      await run(ctx, []);
      const printed = output.out();
      return batches.every((size) => size >= 1 && size <= ALARM_BATCH_SIZE)
        && asked.length === count && new Set(asked).size === count
        && (count === 0 ? printed.join() === 'none' : printed.length === count && printed.every((text) => text.endsWith(' OK')));
    }), fcOptions());
  });
});
