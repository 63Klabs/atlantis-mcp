// Tests for module `aws-read-extra` (task 2.8, Requirements 8.4 and 8.5): `alarm-check`,
// `alarm-history`, `metric-points`, `dg-check`, `deployments-since`, and `function-config`.
//
// Each test calls `run(ctx, args)` of `modules/aws-read-extra.mjs` with a context like the one
// ad.mjs builds. The AWS layer is the real `aws.mjs` against the fake `aws` binary
// (tests/fakes/aws), which answers from numbered fixture files and ignores `--query`, so a fixture
// holds the JSON the query would return. The sleep is an injected function, so no test waits. The
// Manifest-set argument tests and one end-to-end test run the real Shim. Nothing here calls AWS or
// reads a Stage file of this repository.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { join } from 'node:path';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { AwsError, createAws } from '../scripts/lib/aws.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { getStateValue, startRun } from '../scripts/lib/state.mjs';
import {
  DEPLOYMENT_APPLICATION_LOGICAL_ID, DEPLOYMENTS_MAX, METRIC_MAX_WINDOW_MS, METRIC_POLL_INTERVAL_MS, run
} from '../scripts/modules/aws-read-extra.mjs';
function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}
const NOW = 1797416100000;
const START = NOW - 600000;
const START_TEXT = '2026-12-16T10:05:00Z';
const NOW_TEXT = '2026-12-16T10:15:00Z';
const TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };
const IDS = { P: 'acme', J: 'demoapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const STACK = 'acme-demoapp-test-application';
const TABLE = loadNamingTable();
const SETS = {
  namespaces: { lambda: 'AWS/Lambda' },
  dimensionSets: {
    readFunction: [
      { name: 'FunctionName', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction' },
      { name: 'Resource', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction:live' }
    ]
  },
  keySets: { readEnvironment: ['LOG_LEVEL', 'REGION', 'TABLE_ARN', 'MISSING_KEY'] }
};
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
function makeProjectWithSets(manifest = {}) {
  return track(makeProject({ manifest: { ...SETS, ...manifest } }));
}
// A context like the one ad.mjs builds for a Stage operation: the real AWS layer against the
// fake binary, the Stage file's identifiers and overrides, and a recording sleep.
function makeCtx(project, operationName, { stageValues = {}, overrides = {} } = {}) {
  const operation = findOperation('stage', operationName);
  const sleeps = [];
  const loaded = loadManifest({ projectRoot: project.root });
  const identifiers = new Map(Object.entries({
    PREFIX: 'acme', PROJECT_ID: 'demoapp', STAGE_ID: 'test', REGION: 'us-east-1', ACCOUNT_ID: '111111111111',
    PROFILE: 'fake-test-profile', ...stageValues
  }));
  const ctx = {
    op: operation,
    stageName: 'test',
    projectRoot: project.root,
    manifest: loaded.manifest,
    stage: { identifiers, overrides: new Map(Object.entries(overrides)) },
    naming: createNaming({
      table: TABLE, templates: TEMPLATES, names: {}, endpoints: {}, ids: IDS
    }),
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
  return { ctx, sleeps, loaded };
}
function fixture(project, name, value) {
  project.writeFixture(name, JSON.stringify(value));
}
const RESOURCE = 'cloudformation.describe-stack-resource';
const ALARMS = 'cloudwatch.describe-alarms';
const HISTORY = 'cloudwatch.describe-alarm-history';
const METRICS = 'cloudwatch.get-metric-statistics';
const GROUP = 'deploy.get-deployment-group';
const LIST_DEPLOYMENTS = 'deploy.list-deployments';
const GET_DEPLOYMENT = 'deploy.get-deployment';
const FUNCTION = 'lambda.get-function-configuration';
const ALARM_NAME = 'acme-demoapp-test-ReadErrorsAlarm-ABC123';
// A paginated call's fixture is the wrapped page the AWS layer asks for.
function page(items) {
  return { Items: items, NextToken: null };
}
function resourceAnswer(type, physical) {
  return [type, physical];
}
function callsOf(project, service, operation) {
  return project.awsLog().filter((call) => call.argv[0] === service && call.argv[1] === operation);
}
function valueAfter(argv, flag) {
  return argv[argv.indexOf(flag) + 1];
}
describe('alarm-check (Requirements 8.4, 8.5)', () => {
  const ROW = [
    'AWS/Lambda', 'Errors',
    [{ Name: 'FunctionName', Value: 'acme-demoapp-test-ReadFunction' }, { Name: 'ExecutedVersion', Value: '75' }],
    60, 1, 1, 0.0, 'GreaterThanThreshold', 'notBreaching', false, 2, 'OK'
  ];
  it('resolves the logical ID, then prints the configuration, counting actions and never printing them', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${ALARMS}.json`, ROW);
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(run(ctx, ['ReadErrorsAlarm'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'namespace: AWS/Lambda',
      'metric: Errors',
      'dimensions: ExecutedVersion,FunctionName',
      'dimension ExecutedVersion=75',
      'dimension FunctionName=acme-demoapp-test-ReadFunction',
      'period: 60',
      'evaluation periods: 1',
      'datapoints to alarm: 1',
      'threshold: 0',
      'comparison operator: GreaterThanThreshold',
      'treat missing data: notBreaching',
      'actions enabled: false',
      'alarm actions: 2',
      'state: OK'
    ]);
    const calls = project.awsLog();
    expect(calls).toHaveLength(2);
    // G3: the logical ID resolves through describe-stack-resource on the application stack.
    expect(calls[0].argv).toEqual(expect.arrayContaining([
      'cloudformation', 'describe-stack-resource', '--stack-name', STACK, '--logical-resource-id', 'ReadErrorsAlarm',
      '--query', 'StackResourceDetail.[ResourceType,PhysicalResourceId]'
    ]));
    expect(calls[1].argv).toEqual(expect.arrayContaining([
      'cloudwatch', 'describe-alarms', '--alarm-names', ALARM_NAME, '--no-paginate'
    ]));
    expect(valueAfter(calls[1].argv, '--query')).toContain('length(AlarmActions),StateValue]');
  }, 60000);
  it('withholds a dimension value that is an ARN and prints none for missing optional fields', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    const row = [...ROW];
    row[2] = [{ Name: 'Topic', Value: 'arn:aws:sns:us-east-1:111111111111:acme-topic' }];
    row[5] = null;
    row[8] = null;
    fixture(project, `${ALARMS}.json`, row);
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(run(ctx, ['ReadErrorsAlarm'])).resolves.toBe(0);
    const text = output.out().join('\n');
    expect(text).toContain('dimension Topic=withheld');
    expect(text).toContain('datapoints to alarm: none');
    expect(text).toContain('treat missing data: none');
    expect(text).not.toContain('arn:');
    expect(text).not.toContain('111111111111');
  }, 60000);
  it('stops with exit 1 and makes no alarm call when the resource is not an alarm', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction'));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(run(ctx, ['ReadFunction'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ReadFunction is not an alarm']);
    expect(callsOf(project, 'cloudwatch', 'describe-alarms')).toHaveLength(0);
  }, 60000);
  it('stops with exit 1 when CloudWatch returns no alarm', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${ALARMS}.json`, null);
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(run(ctx, ['ReadErrorsAlarm'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: alarm ReadErrorsAlarm not found']);
  }, 60000);
  it('refuses an answer in the wrong shape with the AWS layer\'s InvalidResponse, printing nothing', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${ALARMS}.json`, ['AWS/Lambda', 'Errors']);
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(run(ctx, ['ReadErrorsAlarm'])).rejects.toBeInstanceOf(AwsError);
    expect(output.out()).toEqual([]);
  }, 60000);
});
describe('alarm-history (Requirement 8.4)', () => {
  it('prints state changes oldest first and withholds the rest of each summary', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${HISTORY}.json`, page([
      ['2026-12-16T10:12:00.000000+00:00', 'Alarm updated from ALARM to OK'],
      ['2026-12-16T10:07:00+00:00', 'Alarm updated from OK to ALARM'],
      ['2026-12-16T10:08:00+00:00', 'Alarm updated: reason holds acme-demoapp-test-secret']
    ]));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-history');
    await expect(run(ctx, ['ReadErrorsAlarm', START])).resolves.toBe(0);
    expect(output.out()).toEqual([
      '2026-12-16T10:07:00Z OK -> ALARM',
      '2026-12-16T10:08:00Z other',
      '2026-12-16T10:12:00Z ALARM -> OK'
    ]);
    const [, call] = project.awsLog();
    expect(call.argv).toEqual(expect.arrayContaining([
      'cloudwatch', 'describe-alarm-history', '--alarm-name', ALARM_NAME, '--history-item-type', 'StateUpdate',
      '--start-date', START_TEXT
    ]));
  }, 60000);
  it('prints `none` when no state change happened', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${HISTORY}.json`, page([]));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-history');
    await expect(run(ctx, ['ReadErrorsAlarm', START])).resolves.toBe(0);
    expect(output.out()).toEqual(['none']);
  }, 60000);
  it('stops when the resource is not an alarm', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::SNS::Topic', 'acme-topic'));
    const output = capture();
    const { ctx } = makeCtx(project, 'alarm-history');
    await expect(run(ctx, ['ReadTopic', START])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ReadTopic is not an alarm']);
  }, 60000);
});
describe('metric-points (Requirement 8.4)', () => {
  const POINTS = [['2026-12-16T10:11:00+00:00', 28.0], ['2026-12-16T10:10:00+00:00', 3]];
  it('takes the namespace and the dimensions from the Manifest sets and prints each Sum', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${METRICS}.json`, POINTS);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Invocations', 'readFunction', START, 3])).resolves.toBe(0);
    expect(output.out()).toEqual(['2026-12-16T10:10:00Z 3', '2026-12-16T10:11:00Z 28']);
    expect(sleeps).toEqual([]);
    const calls = project.awsLog();
    // No CloudFormation call: the operation needs no logical ID.
    expect(calls).toHaveLength(1);
    expect(calls[0].argv).toEqual(expect.arrayContaining([
      'cloudwatch', 'get-metric-statistics', '--namespace', 'AWS/Lambda', '--metric-name', 'Invocations',
      '--dimensions', 'Name=FunctionName,Value=acme-demoapp-test-ReadFunction',
      'Name=Resource,Value=acme-demoapp-test-ReadFunction:live',
      '--start-time', START_TEXT, '--end-time', NOW_TEXT, '--period', '60', '--statistics', 'Sum'
    ]));
  }, 60000);
  it('waits 60 seconds between polls and stops at the first datapoint', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${METRICS}.1.json`, []);
    fixture(project, `${METRICS}.2.json`, []);
    fixture(project, `${METRICS}.3.json`, POINTS);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Errors', 'readFunction', START, 5])).resolves.toBe(0);
    expect(sleeps).toEqual([METRIC_POLL_INTERVAL_MS, METRIC_POLL_INTERVAL_MS]);
    expect(callsOf(project, 'cloudwatch', 'get-metric-statistics')).toHaveLength(3);
    expect(output.out()).toHaveLength(2);
  }, 60000);
  it('prints `none`, exits 1, and does not wait after the last poll when no datapoint appears', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${METRICS}.json`, null);
    const output = capture();
    const { ctx, sleeps } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Errors', 'readFunction', START, 3])).resolves.toBe(1);
    expect(output.out()).toEqual(['none']);
    expect(sleeps).toEqual([METRIC_POLL_INTERVAL_MS, METRIC_POLL_INTERVAL_MS]);
    expect(callsOf(project, 'cloudwatch', 'get-metric-statistics')).toHaveLength(3);
  }, 60000);
  it('stops before any AWS call when a dimension set holds a placeholder it cannot fill', async () => {
    const project = makeProjectWithSets({
      dimensionSets: { readFunction: undefined, bad: [{ name: 'FunctionName', value: '${LAMBDA_NAME}' }] }
    });
    const output = capture();
    const { ctx } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Errors', 'bad', START, 1])).resolves.toBe(1);
    expect(output.err()).toEqual([
      'STOP: dimension set bad holds a placeholder that is not PREFIX, PROJECT_ID, or STAGE_ID'
    ]);
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
  it('stops before any AWS call when the start is not before now or is more than 24 hours back', async () => {
    const project = makeProjectWithSets();
    const output = capture();
    const { ctx } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Errors', 'readFunction', NOW, 1])).resolves.toBe(1);
    await expect(run(ctx, ['lambda', 'Errors', 'readFunction', NOW - METRIC_MAX_WINDOW_MS - 1000, 1])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: start is not before now', 'STOP: start is more than 24 hours ago']);
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
  it('refuses a datapoint that is not a timestamp and a number', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${METRICS}.json`, [['2026-12-16T10:10:00Z', 'many']]);
    capture();
    const { ctx } = makeCtx(project, 'metric-points');
    await expect(run(ctx, ['lambda', 'Errors', 'readFunction', START, 1])).rejects.toBeInstanceOf(AwsError);
  }, 60000);
  it('property: it checks min(first datapoint position, polls) times and waits one less', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 8 }), async (polls, firstWithData) => {
        const project = makeProject({ manifest: SETS });
        try {
          for (let index = 1; index <= polls; index += 1) {
            fixture(project, `${METRICS}.${index}.json`, index === firstWithData ? POINTS : []);
          }
          capture();
          const { ctx, sleeps } = makeCtx(project, 'metric-points');
          const code = await run(ctx, ['lambda', 'Errors', 'readFunction', START, polls]);
          jest.restoreAllMocks();
          const checks = Math.min(firstWithData, polls);
          return callsOf(project, 'cloudwatch', 'get-metric-statistics').length === checks
            && sleeps.length === (firstWithData <= polls ? checks - 1 : polls - 1)
            && code === (firstWithData <= polls ? 0 : 1);
        } finally {
          project.cleanup();
        }
      }),
      { ...fcOptions(), numRuns: 10 }
    );
  }, 120000);
});
describe('dg-check (Requirement 8.4)', () => {
  const GROUP_ROW = [true, false, 1, true, 'DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM', 'CodeDeployDefault.LambdaAllAtOnce',
    'acme-demoapp-test-ReadErrorsAlarm-ABC123'];
  function groupFixtures(project) {
    fixture(project, `${RESOURCE}.1.json`, resourceAnswer('AWS::CodeDeploy::DeploymentGroup', 'ReadFunctionDeploymentGroup-XYZ'));
    fixture(project, `${RESOURCE}.2.json`, resourceAnswer('AWS::CodeDeploy::Application', 'ServerlessDeploymentApplication-QRS'));
  }
  it('resolves the group and its application, then prints the booleans, count, events, and configuration', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    fixture(project, `${GROUP}.json`, GROUP_ROW);
    const output = capture();
    const { ctx } = makeCtx(project, 'dg-check');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'alarm configuration enabled: true',
      'ignore poll alarm failure: false',
      'listed alarms: 1',
      'auto rollback enabled: true',
      'auto rollback events: DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM',
      'deployment configuration: CodeDeployDefault.LambdaAllAtOnce',
      'listed alarm: acme-demoapp-test-ReadErrorsAlarm-ABC123'
    ]);
    const calls = project.awsLog();
    expect(calls).toHaveLength(3);
    expect(calls[0].argv).toEqual(expect.arrayContaining(['--logical-resource-id', 'ReadFunctionDeploymentGroup']));
    expect(calls[1].argv).toEqual(expect.arrayContaining(['--logical-resource-id', DEPLOYMENT_APPLICATION_LOGICAL_ID]));
    expect(calls[2].argv).toEqual(expect.arrayContaining([
      'deploy', 'get-deployment-group', '--application-name', 'ServerlessDeploymentApplication-QRS',
      '--deployment-group-name', 'ReadFunctionDeploymentGroup-XYZ'
    ]));
  }, 60000);
  it('prints none for an absent alarm configuration and rollback events', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    fixture(project, `${GROUP}.json`, [null, null, 0, null, '', 'CodeDeployDefault.LambdaAllAtOnce', null]);
    const output = capture();
    const { ctx } = makeCtx(project, 'dg-check');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup'])).resolves.toBe(0);
    expect(output.out()).toEqual([
      'alarm configuration enabled: none',
      'ignore poll alarm failure: none',
      'listed alarms: 0',
      'auto rollback enabled: none',
      'auto rollback events: none',
      'deployment configuration: CodeDeployDefault.LambdaAllAtOnce',
      'listed alarm: none'
    ]);
  }, 60000);
  it('stops when the resource is not a deployment group, before the application lookup', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction'));
    const output = capture();
    const { ctx } = makeCtx(project, 'dg-check');
    await expect(run(ctx, ['ReadFunction'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ReadFunction is not a CodeDeploy deployment group']);
    expect(project.awsLog()).toHaveLength(1);
  }, 60000);
  it('refuses a physical ID that could act as an option', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CodeDeploy::DeploymentGroup', '--debug'));
    capture();
    const { ctx } = makeCtx(project, 'dg-check');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup'])).rejects.toBeInstanceOf(AwsError);
    expect(callsOf(project, 'deploy', 'get-deployment-group')).toHaveLength(0);
  }, 60000);
});
describe('deployments-since (Requirements 8.4, 12.3)', () => {
  const ID_A = 'd-AAAAAAAAA';
  const ID_B = 'd-BBBBBBBBB';
  function groupFixtures(project) {
    fixture(project, `${RESOURCE}.1.json`, resourceAnswer('AWS::CodeDeploy::DeploymentGroup', 'ReadFunctionDeploymentGroup-XYZ'));
    fixture(project, `${RESOURCE}.2.json`, resourceAnswer('AWS::CodeDeploy::Application', 'ServerlessDeploymentApplication-QRS'));
  }
  function deploymentFixtures(project) {
    fixture(project, `${LIST_DEPLOYMENTS}.json`, page([ID_B, ID_A]));
    fixture(project, `${GET_DEPLOYMENT}.1.json`, [
      ID_B, 'Failed', 'CodeDeployDefault.LambdaAllAtOnce', 'ALARM_ACTIVE', 'd-CCCCCCCCC',
      '2026-12-16T10:09:00+00:00', '2026-12-16T10:11:00+00:00'
    ]);
    fixture(project, `${GET_DEPLOYMENT}.2.json`, [
      ID_A, 'Succeeded', 'CodeDeployDefault.LambdaAllAtOnce', null, null, '2026-12-16T10:06:00+00:00', null
    ]);
  }
  it('prints one line per deployment, oldest first, and uses epoch seconds in the time range', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    deploymentFixtures(project);
    const output = capture();
    const { ctx } = makeCtx(project, 'deployments-since');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup', START])).resolves.toBe(0);
    expect(output.out()).toEqual([
      `${ID_A} Succeeded CodeDeployDefault.LambdaAllAtOnce none none 2026-12-16T10:06:00Z none`,
      `${ID_B} Failed CodeDeployDefault.LambdaAllAtOnce ALARM_ACTIVE d-CCCCCCCCC 2026-12-16T10:09:00Z 2026-12-16T10:11:00Z`
    ]);
    const list = callsOf(project, 'deploy', 'list-deployments')[0];
    expect(list.argv).toEqual(expect.arrayContaining([
      '--application-name', 'ServerlessDeploymentApplication-QRS', '--deployment-group-name', 'ReadFunctionDeploymentGroup-XYZ',
      '--create-time-range', `start=${START / 1000}`
    ]));
    expect(callsOf(project, 'deploy', 'get-deployment').map((call) => valueAfter(call.argv, '--deployment-id')))
      .toEqual([ID_B, ID_A]);
    expect(DEPLOYMENTS_MAX).toBe(25);
  }, 60000);
  it('stores the newest deployment ID as deploymentId:<stage> when a Run exists', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    deploymentFixtures(project);
    startRun(project.root, '.kiro/specs/0-0-8-example', { kitVersion: '1.0.0' });
    capture();
    const { ctx, loaded } = makeCtx(project, 'deployments-since');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup', START])).resolves.toBe(0);
    expect(getStateValue(project.root, 'deploymentId:test', { stages: loaded.manifest.stageNames() })).toBe(ID_B);
  }, 60000);
  it('works without a Run and writes nothing', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    deploymentFixtures(project);
    capture();
    const { ctx } = makeCtx(project, 'deployments-since');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup', START])).resolves.toBe(0);
  }, 60000);
  it('prints `none` and stores nothing when no deployment was created since the start', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    fixture(project, `${LIST_DEPLOYMENTS}.json`, page([]));
    startRun(project.root, '.kiro/specs/0-0-8-example', { kitVersion: '1.0.0' });
    const output = capture();
    const { ctx, loaded } = makeCtx(project, 'deployments-since');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup', START])).resolves.toBe(0);
    expect(output.out()).toEqual(['none']);
    expect(getStateValue(project.root, 'deploymentId:test', { stages: loaded.manifest.stageNames() })).toBeNull();
    expect(callsOf(project, 'deploy', 'get-deployment')).toHaveLength(0);
  }, 60000);
  it('refuses a deployment ID that does not have the CodeDeploy form before it becomes an argument', async () => {
    const project = makeProjectWithSets();
    groupFixtures(project);
    fixture(project, `${LIST_DEPLOYMENTS}.json`, page(['--debug']));
    capture();
    const { ctx } = makeCtx(project, 'deployments-since');
    await expect(run(ctx, ['ReadFunctionDeploymentGroup', START])).rejects.toBeInstanceOf(AwsError);
    expect(callsOf(project, 'deploy', 'get-deployment')).toHaveLength(0);
  }, 60000);
});
describe('function-config (Requirements 8.4, 8.5)', () => {
  function functionFixture(project) {
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction'));
  }
  it('puts only the key set\'s keys in the query and prints a state per key, never a value', async () => {
    const project = makeProjectWithSets();
    functionFixture(project);
    // LOG_LEVEL: no Stage value, set. REGION: equals the Stage file. TABLE_ARN: differs from an override.
    // MISSING_KEY: not set on the function.
    fixture(project, `${FUNCTION}.json`, ['5', 'us-east-1', 'arn:aws:dynamodb:us-east-1:111111111111:table/acme', null]);
    const output = capture();
    const { ctx } = makeCtx(project, 'function-config', {
      overrides: { TABLE_ARN: 'arn:aws:dynamodb:us-east-1:111111111111:table/other' }
    });
    await expect(run(ctx, ['ReadFunction', 'readEnvironment'])).resolves.toBe(0);
    expect(output.out()).toEqual(['LOG_LEVEL: set', 'REGION: match', 'TABLE_ARN: differs', 'MISSING_KEY: unset']);
    const text = output.out().join('\n');
    expect(text).not.toContain('arn:');
    expect(text).not.toContain('us-east-1');
    const call = callsOf(project, 'lambda', 'get-function-configuration')[0];
    expect(call.argv).toEqual(expect.arrayContaining([
      '--function-name', 'acme-demoapp-test-ReadFunction',
      '--query', 'Environment.Variables.[LOG_LEVEL,REGION,TABLE_ARN,MISSING_KEY]'
    ]));
  }, 60000);
  it('prints match for an ARN equal to the Stage override and empty for an empty value', async () => {
    const project = makeProjectWithSets({ keySets: { readEnvironment: undefined, arns: ['TABLE_ARN', 'EMPTY_VALUE'] } });
    functionFixture(project);
    fixture(project, `${FUNCTION}.json`, ['arn:aws:dynamodb:us-east-1:111111111111:table/acme', '']);
    const output = capture();
    const { ctx } = makeCtx(project, 'function-config', {
      overrides: { TABLE_ARN: 'arn:aws:dynamodb:us-east-1:111111111111:table/acme' }
    });
    await expect(run(ctx, ['ReadFunction', 'arns'])).resolves.toBe(0);
    expect(output.out()).toEqual(['TABLE_ARN: match', 'EMPTY_VALUE: empty']);
  }, 60000);
  it('prints unset for every key when the function has no environment', async () => {
    const project = makeProjectWithSets();
    functionFixture(project);
    fixture(project, `${FUNCTION}.json`, null);
    const output = capture();
    const { ctx } = makeCtx(project, 'function-config');
    await expect(run(ctx, ['ReadFunction', 'readEnvironment'])).resolves.toBe(0);
    expect(output.out()).toEqual(['LOG_LEVEL: unset', 'REGION: unset', 'TABLE_ARN: unset', 'MISSING_KEY: unset']);
  }, 60000);
  it('refuses a key outside ^[A-Z][A-Z0-9_]{0,63}$ before any AWS call, without printing the key', async () => {
    const project = makeProjectWithSets();
    const output = capture();
    const { ctx } = makeCtx(project, 'function-config');
    // The schema also refuses these keys at load, so the Manifest object is replaced here to prove
    // that the module checks the pattern itself.
    const keys = ['GOOD_KEY', 'bad key]|`x`'];
    ctx.manifest = { keySets: { readEnvironment: keys }, stageNames: () => ['test', 'beta'] };
    await expect(run(ctx, ['ReadFunction', 'readEnvironment'])).resolves.toBe(2);
    expect(output.out()).toEqual(['refused: key 2 of readEnvironment: not an upper-case variable name']);
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
  it('property: any key outside the pattern is refused with no AWS call and no echo', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 40 }).filter((text) => !/^[A-Z][A-Z0-9_]{0,63}$/.test(text)),
        async (key) => {
          const project = makeProject({ manifest: SETS });
          try {
            const output = capture();
            const { ctx } = makeCtx(project, 'function-config');
            ctx.manifest = { keySets: { readEnvironment: ['OK_KEY', key] }, stageNames: () => ['test'] };
            const code = await run(ctx, ['ReadFunction', 'readEnvironment']);
            // The refusal names the set and the position, so it is the same text for every key.
            const printed = output.out();
            jest.restoreAllMocks();
            return code === 2 && project.awsLog().length === 0
              && printed.length === 1 && printed[0] === 'refused: key 2 of readEnvironment: not an upper-case variable name';
          } finally {
            project.cleanup();
          }
        }
      ),
      fcOptions()
    );
  }, 120000);
  it('stops when the resource is not a Lambda function', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    const output = capture();
    const { ctx } = makeCtx(project, 'function-config');
    await expect(run(ctx, ['ReadErrorsAlarm', 'readEnvironment'])).resolves.toBe(1);
    expect(output.err()).toEqual(['STOP: ReadErrorsAlarm is not a Lambda function']);
    expect(callsOf(project, 'lambda', 'get-function-configuration')).toHaveLength(0);
  }, 60000);
  it('refuses a value that is not text', async () => {
    const project = makeProjectWithSets();
    functionFixture(project);
    fixture(project, `${FUNCTION}.json`, [5, null, null, null]);
    capture();
    const { ctx } = makeCtx(project, 'function-config');
    await expect(run(ctx, ['ReadFunction', 'readEnvironment'])).rejects.toBeInstanceOf(AwsError);
  }, 60000);
});
describe('module and registry (Requirement 8.5)', () => {
  it('every operation makes only the calls its registry entry declares', async () => {
    const project = makeProjectWithSets();
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::CloudWatch::Alarm', ALARM_NAME));
    fixture(project, `${HISTORY}.json`, page([]));
    capture();
    const { ctx } = makeCtx(project, 'alarm-history');
    await run(ctx, ['ReadErrorsAlarm', START]);
    const services = project.awsLog().map((call) => `${call.argv[0]}:${call.argv[1]}`);
    expect(services).toEqual(['cloudformation:describe-stack-resource', 'cloudwatch:describe-alarm-history']);
  }, 60000);
  it('the AWS layer refuses a call outside the module list, such as describe-stacks', async () => {
    const project = makeProjectWithSets();
    const { ctx } = makeCtx(project, 'alarm-check');
    await expect(ctx.aws.call('aws-read-extra', 'cloudformation', 'describe-stacks', [], { query: 'Stacks[0]' }))
      .rejects.toMatchObject({ exitCode: 3 });
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
});
describe('Manifest-set arguments through the Shim (Requirement 8.4)', () => {
  it('refuses an unknown namespace, dimension set, or key set with exit 2 and no AWS call', async () => {
    const project = makeProjectWithSets();
    const unknownNamespace = await project.run(['test', 'metric-points', 'nope', 'Errors', 'readFunction', '2026-12-16T10:05:00Z', '1']);
    const unknownDimensions = await project.run(['test', 'metric-points', 'lambda', 'Errors', 'nope', '2026-12-16T10:05:00Z', '1']);
    const unknownKeys = await project.run(['test', 'function-config', 'ReadFunction', 'nope']);
    expect(unknownNamespace.code).toBe(2);
    expect(unknownNamespace.stdout).toContain('refused: argument 1: namespaceId');
    expect(unknownDimensions.code).toBe(2);
    expect(unknownDimensions.stdout).toContain('refused: argument 3: dimensionSetId');
    expect(unknownKeys.code).toBe(2);
    expect(unknownKeys.stdout).toContain('refused: argument 2: keySetId');
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
  it('refuses a key set whose key is not an upper-case variable name when the Manifest is loaded', async () => {
    const project = makeProjectWithSets({ keySets: { readEnvironment: undefined, bad: ['log_level'] } });
    const result = await project.run(['test', 'function-config', 'ReadFunction', 'bad']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('STOP: manifest /keySets/bad/0');
    expect(project.awsLog()).toHaveLength(0);
  }, 60000);
  it('runs function-config end to end: the Stage file value is compared and masked, never printed', async () => {
    const project = makeProjectWithSets();
    project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
    fixture(project, `${RESOURCE}.json`, resourceAnswer('AWS::Lambda::Function', 'acme-demoapp-test-ReadFunction'));
    fixture(project, `${FUNCTION}.json`, ['5', 'us-east-1', null, null]);
    const result = await project.run(['test', 'function-config', 'ReadFunction', 'readEnvironment']);
    expect(result.code).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      'LOG_LEVEL: set', 'REGION: match', 'TABLE_ARN: unset', 'MISSING_KEY: unset'
    ]);
    expect(result.stdout).not.toContain('us-east-1');
    const services = project.awsLog().map((call) => `${call.argv[0]}:${call.argv[1]}`);
    expect(services).toEqual([
      'sts:get-caller-identity', 'cloudformation:describe-stack-resource', 'lambda:get-function-configuration'
    ]);
  }, 60000);
});
