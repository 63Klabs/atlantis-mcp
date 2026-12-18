// P1, no leakage (design.md "Correctness Properties", Requirements 13.1 and 21.4): for any Stage
// file values and Secret values, no operation's stdout or stderr contains any of them, raw or
// JSON-escaped.
//
// Each test spawns the real Shim (the kit's own `ad.mjs` and the fake `aws`, `curl`, and `git` of
// tests/fakes) against a temporary project, 10 runs per operation group (Requirement 21.4). One
// group is one `test`, under 120 s. Per run, fast-check draws random printable values of length 4 to
// 64 with shell metacharacters, writes them into the Stage file (identifiers and overrides) and into
// the answers of the fake `aws` (Secrets, names, outputs, log lines, error text), runs every
// operation of the group, and looks for each value in stdout and stderr.
//
// Where the values go:
//   - Stage identifiers and overrides (`PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `ACCOUNT_ID`,
//     `PROFILE`, and the six overrides) are embedded in names, action and alarm names, dimension
//     values, build log lines, and Lambda environment values. The masker holds them for the whole
//     operation (design.md Section 9), so none may print.
//   - Secrets (`MCP_API_KEY`, `AGENT_TEST_EMAIL`) are embedded in the text of every AWS error, and in
//     every place where the operation holds the Secret: the keyed `request`, an Extension that calls
//     `ctx.withSecret`, and the commit scan (file text, message, and the `MATCH` lines).
//     design.md Section 9 holds a Secret only while `withSecret` runs ("the local part is held only
//     while `withSecret` runs"), so a Secret inside an AWS log line of an operation that never reads
//     the Secret cannot be masked. That case is a limit of the design, not of this test, and is
//     recorded in VERIFICATION.md "Deviations" (task 3.10).
//
// Values are random but start with `Zq` (identifiers with `zq`), so a value cannot match the fixed
// text of an output by chance. They never contain a control character, a backtick in a Stage file
// line, `$(` or `${`, because the Stage file grammar refuses those (Requirement 3.1.1).
//
// Process safety: no test calls `npm` or starts Jest. Spawned processes get `timeout: 30000`
// (helpers/project.mjs). Nothing here calls real AWS or reads a Stage file of this repository.
import { afterEach, describe, expect, it } from '@jest/globals';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeProject } from './helpers/project.mjs';
import { SIMULATED_SSM_READS, SIMULATED_WRITES } from '../scripts/lib/probe.mjs';
import { currentRunDir, startRun } from '../scripts/lib/state.mjs';

// >! The seed is printed by fast-check on failure. Set FC_SEED to repeat a run. A failing run is not
// >! shrunk (`endOnFailure`): a run spawns many processes, so shrinking would outlast the test timeout.
function fcOptions(numRuns = 10) {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1, endOnFailure: true };
}

const SPEC_DIR = '.kiro/specs/0-0-8-example';
const EXEC_A = '0123abcd-4567-89ab-cdef-0123456789ab';
const BUILD_UUID = '9f8e7d6c-5b4a-4321-8765-a0b1c2d3e4f5';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const TIME = '2026-12-16T10:15:00Z';
const EXTENSION = 'leak-ext';
const OVERRIDE_NAMES = Object.freeze([
  'PIPELINE_ARN', 'APPLICATION_STACK_NAME', 'NETWORK_STACK_NAME', 'CLOUDFRONT_DIST_ARN', 'CLOUDFRONT_DOMAIN', 'MCP_ENDPOINT'
]);

// ---- Generators ----

const FREE_CHARS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!"#%&\'()*+,-./:;<=>?@[\\]^_{|}~$'];

// A random printable value of length 4 to 64 that starts with `Zq`. `extra` adds characters a Stage
// file refuses (a Secret never goes through a Stage file).
function freeValue(extra = '') {
  return fc.array(fc.constantFrom(...FREE_CHARS, ...extra), { minLength: 2, maxLength: 60 })
    .map((chars) => `Zq${chars.join('')}`)
    .filter((value) => !value.includes('$(') && !value.includes('${'))
    // A value with `;` is quoted in the Stage file, so it must lack one of the two quote characters.
    .filter((value) => !(value.includes(';') && value.includes("'") && value.includes('"')));
}

const idArb = fc.stringMatching(/^zq[a-z0-9]{2}([a-z0-9-]{0,10}[a-z0-9])?$/);
const profileArb = fc.stringMatching(/^zq[A-Za-z0-9_.@:+=,-]{4,30}$/);
const regionArb = fc.constantFrom('us-east-1', 'us-west-2', 'eu-west-1', 'ap-southeast-2', 'ca-central-1');
const accountArb = fc.stringMatching(/^[1-9][0-9]{11}$/);

const stageValuesArb = fc.record({
  prefix: idArb,
  projectId: idArb,
  stageId: idArb,
  region: regionArb,
  account: accountArb,
  profile: profileArb,
  key: freeValue('`'),
  email: freeValue('`'),
  overrides: fc.record(Object.fromEntries(OVERRIDE_NAMES.map((name) => [name, freeValue()])))
});

// ---- Project setup ----

const projects = [];
afterEach(() => {
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

function sh(cwd, args) {
  // >! execFileSync with an argument array: no shell interprets an argument.
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function stageFileValue(value) {
  if (!value.includes(';')) {
    return value;
  }
  // The Stage file grammar refuses an unquoted `;`. The generator guarantees one quote character is free.
  return value.includes("'") ? `"${value}"` : `'${value}'`;
}

function stageValuesFor(v, { pii }) {
  const values = {
    PREFIX: v.prefix,
    PROJECT_ID: v.projectId,
    STAGE_ID: v.stageId,
    REGION: v.region,
    ACCOUNT_ID: v.account,
    PROFILE: v.profile,
    // A path with a `test` or `prod` segment is refused (Requirement 4.6), so the Secrets live outside one.
    MCP_API_KEY: 'ssm:/DEV/demoapp/mcp-api-key'
  };
  if (pii) {
    values.AGENT_TEST_EMAIL = 'ssm:/DEV/demoapp/agent-test-email';
  }
  for (const [name, value] of Object.entries(v.overrides)) {
    values[name] = stageFileValue(value);
  }
  return values;
}

const EXTENSION_TEXT = [
  'export const ops = {',
  '  leak: { args: [], async run(ctx) {',
  '    const before = await ctx.aws("cloudformation", "describe-stacks", ["--stack-name", ctx.name("applicationStack")], "Stacks[0].StackStatus");',
  '    ctx.print("aws says " + before);',
  '    await ctx.withSecret("MCP_API_KEY", async (key) => {',
  '      await ctx.withSecret("AGENT_TEST_EMAIL", async (email) => {',
  '        const held = await ctx.aws("cloudformation", "describe-stacks", ["--stack-name", ctx.name("applicationStack")], "Stacks[0].StackStatus");',
  '        ctx.print("key " + key);',
  '        ctx.print("mail " + email);',
  '        ctx.print("held " + held);',
  '      });',
  '    });',
  '    return 0;',
  '  } }',
  '};',
  ''
].join('\n');

// A temporary project for one run. `v` is the `test` Stage's values. `w`, when given, is the `beta`
// Stage's values (only `local commit` reads the `beta` file).
function makeLeakProject(v, w = null) {
  const stagePattern = '^zq[a-z0-9-]+$';
  const project = makeProject({
    manifest: {
      stages: { test: { stageId: stagePattern }, beta: { stageId: stagePattern } },
      forbiddenStageIds: ['^prod$'],
      extensions: [EXTENSION],
      namespaces: { lambda: 'AWS/Lambda' },
      dimensionSets: {
        readFunction: [{ name: 'FunctionName', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction' }]
      },
      keySets: { readEnvironment: ['PIPELINE_ARN', 'CLOUDFRONT_DOMAIN', 'LOG_LEVEL', 'MCP_ENDPOINT'] },
      requests: { discover: { apiKeyVariable: 'MCP_API_KEY' } }
    },
    stageValues: {
      test: stageValuesFor(v, { pii: true }),
      ...(w === null ? {} : { beta: stageValuesFor(w, { pii: false }) })
    }
  });
  projects.push(project);
  mkdirSync(join(project.root, '.kiro', 'agent-deploy', 'requests'), { recursive: true });
  writeFileSync(
    join(project.root, '.kiro', 'agent-deploy', 'requests', 'discover.json'),
    '{"jsonrpc":"2.0","id":1,"method":"server/discover"}'
  );
  mkdirSync(join(project.root, '.kiro', 'agent-deploy', 'ext'), { recursive: true });
  mkdirSync(join(project.root, SPEC_DIR), { recursive: true });
  writeFileSync(
    join(project.root, SPEC_DIR, 'agent-run.json'),
    JSON.stringify({ policy: '@1', commitPrefix: 'x:', rideAlong: ['docs/**'] })
  );
  startRun(project.root, SPEC_DIR, { kitVersion: '1.0.0' });
  return project;
}

// Remove the answers of the previous step and reset the fake `aws` call counters, so numbered
// fixtures (`<service>.<operation>.<n>.json`) answer in the order of this step's calls.
function clearFixtures(project) {
  for (const name of readdirSync(project.fixturesDir)) {
    rmSync(join(project.fixturesDir, name), { force: true });
  }
  rmSync(join(project.home, '.agent-deploy-fake-aws-counters.json'), { force: true });
}

function fixture(project, name, value) {
  project.writeFixture(name, JSON.stringify(value));
}

// A paginated call's fixture is the wrapped page the AWS layer asks for.
function page(items) {
  return { Items: items, NextToken: null };
}

// ---- Leak check ----

// The values to look for: [label, value]. A label is a variable name, never a value.
function labelsFor(v, prefix = '') {
  return [
    ['PREFIX', v.prefix], ['PROJECT_ID', v.projectId], ['STAGE_ID', v.stageId], ['REGION', v.region],
    ['ACCOUNT_ID', v.account], ['PROFILE', v.profile], ['MCP_API_KEY', v.key], ['AGENT_TEST_EMAIL', v.email],
    ...Object.entries(v.overrides)
  ].map(([label, value]) => [`${prefix}${label}`, value]);
}

function findLeaks(text, labels) {
  const found = [];
  for (const [label, value] of labels) {
    if (text.includes(value)) {
      found.push(`${label} (raw)`);
    }
    // The JSON-escaped form without the surrounding quotes.
    const escaped = JSON.stringify(value).slice(1, -1);
    if (escaped !== value && text.includes(escaped)) {
      found.push(`${label} (json)`);
    }
  }
  return found;
}

// ---- Steps ----

// A step is one Shim call: the fixtures it needs, the arguments, the exit code (or codes) it ends
// with, and text it must print. The markers keep a test from passing because every call stopped
// early: the call has to reach the code that prints.
async function runSteps(project, v, steps, labels) {
  const failures = [];
  for (const step of steps) {
    clearFixtures(project);
    fixture(project, 'sts.get-caller-identity.json', v.account);
    await step.setup?.();
    const result = await project.run(step.args);
    const text = `${result.stdout}\n${result.stderr}`;
    const codes = Array.isArray(step.code) ? step.code : [step.code ?? 0];
    if (!codes.includes(result.code)) {
      failures.push(`${step.name}: exit ${result.code}, expected ${codes.join(' or ')}; stdout ${JSON.stringify(result.stdout.slice(0, 400))} stderr ${JSON.stringify(result.stderr.slice(0, 400))}`);
    }
    for (const marker of step.out ?? []) {
      if (!text.includes(marker)) {
        failures.push(`${step.name}: output lacks ${JSON.stringify(marker)}; stdout ${JSON.stringify(result.stdout.slice(0, 400))} stderr ${JSON.stringify(result.stderr.slice(0, 400))}`);
      }
    }
    // >! The property: no value in stdout or stderr, raw or JSON-escaped.
    for (const leak of findLeaks(text, labels)) {
      failures.push(`${step.name}: LEAK ${leak}`);
    }
  }
  expect(failures).toEqual([]);
}

function stemOf(v) {
  return `${v.prefix}-${v.projectId}-${v.stageId}`;
}

// The AWS error fixture: the code on the first line, then text that holds every value.
function errorText(code, labels) {
  return `${code}\n${labels.map(([, value]) => value).join(' ').replace(/\n/g, ' ')}`;
}

function pipelineSteps(project, v, labels) {
  const stem = stemOf(v);
  const list = 'codepipeline.list-pipeline-executions.json';
  return [
    {
      name: 'idle',
      args: ['test', 'idle'],
      setup: () => fixture(project, list, [[EXEC_A, 'Succeeded', TIME]]),
      out: ['idle']
    },
    {
      name: 'exec-for-sha',
      args: ['test', 'exec-for-sha', SHA],
      setup: () => fixture(project, list, [[EXEC_A, 'InProgress', SHA]]),
      out: [EXEC_A]
    },
    {
      name: 'poll',
      args: ['test', 'poll', EXEC_A, '1'],
      setup: () => fixture(project, 'codepipeline.get-pipeline-execution.json', 'Succeeded'),
      out: ['Succeeded']
    },
    {
      // The stage and action names come from AWS and print, so they carry Stage values.
      name: 'actions',
      args: ['test', 'actions', EXEC_A],
      setup: () => fixture(project, 'codepipeline.list-action-executions.json', page([
        [v.overrides.PIPELINE_ARN, `${stem}-${v.overrides.CLOUDFRONT_DOMAIN}`, 'Succeeded', TIME, TIME]
      ])),
      out: ['Succeeded']
    },
    {
      name: 'exec-start',
      args: ['test', 'exec-start', EXEC_A],
      setup: () => {
        fixture(project, 'codepipeline.get-pipeline-execution.json', [EXEC_A, 'Succeeded']);
        fixture(project, list, [[EXEC_A, TIME]]);
      },
      out: [TIME]
    },
    {
      name: 'stack-status',
      args: ['test', 'stack-status'],
      setup: () => fixture(project, 'cloudformation.describe-stacks.json', 'UPDATE_COMPLETE'),
      out: ['UPDATE_COMPLETE']
    },
    {
      name: 'alarms',
      args: ['test', 'alarms'],
      setup: () => {
        fixture(project, 'cloudformation.describe-stack-resources.json', [
          ['ReadErrorsAlarm', `${stem}-ReadErrorsAlarm-1`, 'AWS::CloudWatch::Alarm']
        ]);
        fixture(project, 'cloudwatch.describe-alarms.json', page([[`${stem}-ReadErrorsAlarm-1`, 'OK']]));
      },
      out: ['ReadErrorsAlarm OK']
    },
    {
      // AWS error text holds every value, the Secrets included. Only the error code may print.
      name: 'idle (AWS error)',
      args: ['test', 'idle'],
      setup: () => project.writeFixture('codepipeline.list-pipeline-executions.error', errorText('AccessDenied', labels)),
      code: 1,
      out: ['STOP: aws codepipeline list-pipeline-executions: AccessDenied']
    },
    {
      name: 'idle (identity error)',
      args: ['test', 'idle'],
      setup: () => project.writeFixture('sts.get-caller-identity.error', errorText('ExpiredToken', labels)),
      code: [1, 3],
      out: ['STOP: aws sts get-caller-identity: ExpiredToken']
    }
  ];
}

// Build log text that holds every Stage value, in lines the operations print.
function logLines(v) {
  const o = v.overrides;
  return [
    `Test Suites: 1 passed ${v.prefix}-${v.projectId} ${v.account}`,
    `Tests: 2 passed ${o.CLOUDFRONT_DOMAIN} ${o.PIPELINE_ARN} ${v.region} ${v.profile}`,
    `Processing function: ${stemOf(v)}-ReadFunction ${o.APPLICATION_STACK_NAME}`,
    `Error: ${o.NETWORK_STACK_NAME} ${o.CLOUDFRONT_DIST_ARN} ${o.MCP_ENDPOINT} ${v.stageId}`,
    `npm ERR! ${o.PIPELINE_ARN}`
  ];
}

function logSteps(project, v) {
  const stem = stemOf(v);
  const buildFixtures = () => {
    fixture(project, 'codepipeline.list-action-executions.json', page([
      ['Build', 'Build', 'Succeeded', TIME, `${stem}-Build:${BUILD_UUID}`]
    ]));
    fixture(project, 'codebuild.batch-get-builds.json', ['/aws/codebuild/log-group', 'log-stream/abc']);
    fixture(project, 'logs.filter-log-events.json', page(logLines(v)));
  };
  return [
    {
      name: 'build-lines',
      args: ['test', 'build-lines', EXEC_A, 'Build'],
      setup: buildFixtures,
      out: [`build ${BUILD_UUID}`, 'Tests: 2 passed']
    },
    {
      name: 'build-failure',
      args: ['test', 'build-failure', EXEC_A, 'Build'],
      setup: buildFixtures,
      out: ['-- first error', 'Processing function:']
    },
    {
      name: 'log-scan',
      args: ['test', 'log-scan', 'ReadFunction', '2026-12-16T10:00:00Z', 'build'],
      setup: () => {
        fixture(project, 'cloudformation.describe-stack-resource.json', ['AWS::Lambda::Function', `${stem}-ReadFunction`]);
        fixture(project, 'logs.filter-log-events.json', page(logLines(v)));
      },
      out: ['Tests:=', 'Test Suites:=']
    }
  ];
}

function stackSteps(project, v, labels) {
  const stem = stemOf(v);
  const probeReads = () => {
    const none = null;
    fixture(project, 'codepipeline.list-pipeline-executions.json', [EXEC_A]);
    fixture(project, 'codepipeline.get-pipeline-state.json', `${stem}-Pipeline`);
    fixture(project, 'codepipeline.get-pipeline-execution.json', 'Succeeded');
    fixture(project, 'codepipeline.list-action-executions.json', ['Build']);
    fixture(project, 'codebuild.batch-get-projects.json', [`${stem}-Build`]);
    fixture(project, 'codebuild.batch-get-builds.json', []);
    fixture(project, 'logs.describe-log-groups.json', [`/aws/codebuild/${stem}-Build`]);
    fixture(project, 'logs.describe-log-streams.json', none);
    fixture(project, 'logs.filter-log-events.json', none);
    fixture(project, 'cloudformation.describe-stacks.json', 'UPDATE_COMPLETE');
    fixture(project, 'cloudformation.describe-stack-resources.json', ['ReadFunction']);
    fixture(project, 'cloudformation.describe-stack-resource.json', 'CREATE_COMPLETE');
    fixture(project, 'cloudformation.describe-stack-events.json', none);
    fixture(project, 'cloudwatch.describe-alarms.json', none);
    // The first identity call is the pre-check (`Account`), the second asks for the caller `Arn`.
    fixture(project, 'sts.get-caller-identity.1.json', v.account);
    fixture(project, 'sts.get-caller-identity.2.json', `arn:aws:sts::${v.account}:assumed-role/${stem}-AgentReadOnly/session`);
    fixture(project, 'iam.simulate-principal-policy.json', [...SIMULATED_WRITES, ...SIMULATED_SSM_READS].map((action) => [action, 'implicitDeny']));
  };
  return [
    {
      // One call per name kind. The stack calls come first in table order, then the Lookup read.
      name: 'names',
      args: ['test', 'names'],
      setup: () => {
        const stacks = [`${stem}-application`, `${stem}-pipeline`, `${stem}-network`, `${v.prefix}-${v.projectId}-storage`];
        stacks.forEach((name, index) => fixture(project, `cloudformation.describe-stacks.${index + 1}.json`, name));
        fixture(project, 'cloudformation.describe-stacks.json', {
          Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd1a2b3c4e5f6g7.cdn.example.invalid' }],
          Parameters: []
        });
        fixture(project, 'codepipeline.get-pipeline-state.json', `${stem}-Pipeline`);
        fixture(project, 'logs.describe-log-groups.json', page([`/aws/codebuild/${stem}-Build`, `/aws/codebuild/${stem}-PostDeploy`]));
        fixture(project, 'codebuild.batch-get-projects.json', [`${stem}-Build`, `${stem}-PostDeploy`]);
        fixture(project, 'cloudformation.describe-stack-resources.json', [`${stem}-ReadFunction`, `${stem}-Users`]);
      },
      code: [0, 1],
      out: ['exists', 'override differs']
    },
    {
      name: 'probe',
      args: ['test', 'probe'],
      setup: probeReads,
      out: ['codepipeline list-pipeline-executions: ok', 'cloudformation describe-stack-events: ok']
    },
    {
      name: 'probe (AWS error)',
      args: ['test', 'probe'],
      setup: () => {
        probeReads();
        project.writeFixture('cloudformation.describe-stack-events.error', errorText('AccessDenied', labels));
        project.writeFixture('codebuild.batch-get-projects.error', errorText('AccessDeniedException', labels));
      },
      code: 1,
      out: ['cloudformation describe-stack-events: AccessDenied']
    }
  ];
}

function prepushSteps(project, v) {
  const origin = join(project.tmp, 'origin.git');
  return [
    {
      name: 'prepush',
      args: ['test', 'prepush', 'dev'],
      setup: () => {
        if (!readdirSync(project.tmp).includes('origin.git')) {
          sh(project.tmp, ['init', '--bare', '-q', '-b', 'dev', origin]);
          sh(project.root, ['remote', 'add', 'origin', origin]);
          sh(project.root, ['branch', 'test']);
          sh(project.root, ['push', '-q', 'origin', 'dev', 'test']);
        }
        fixture(project, 'codepipeline.list-pipeline-executions.json', [[EXEC_A, 'Succeeded', TIME]]);
      },
      out: ['prepush ok']
    },
    {
      name: 'prepush (AWS error)',
      args: ['test', 'prepush', 'dev'],
      setup: () => project.writeFixture(
        'codepipeline.list-pipeline-executions.error', errorText('AccessDenied', labelsFor(v))
      ),
      code: 1,
      out: ['STOP: aws codepipeline list-pipeline-executions: AccessDenied']
    }
  ];
}

function extraSteps(project, v) {
  const stem = stemOf(v);
  const o = v.overrides;
  const start = new Date(Date.now() - 600000).toISOString().replace(/\.\d+Z$/, 'Z');
  const resource = (type, physical) => fixture(project, 'cloudformation.describe-stack-resource.json', [type, physical]);
  const deployGroup = () => {
    fixture(project, 'cloudformation.describe-stack-resource.1.json', ['AWS::CodeDeploy::DeploymentGroup', `${stem}-Group-ABC`]);
    fixture(project, 'cloudformation.describe-stack-resource.2.json', ['AWS::CodeDeploy::Application', `${stem}-App`]);
  };
  return [
    {
      name: 'alarm-check',
      args: ['test', 'alarm-check', 'ReadErrorsAlarm'],
      setup: () => {
        resource('AWS::CloudWatch::Alarm', `${stem}-ReadErrorsAlarm-ABC`);
        fixture(project, 'cloudwatch.describe-alarms.json', [
          'AWS/Lambda', 'Errors',
          [{ Name: 'FunctionName', Value: `${stem}-ReadFunction` }, { Name: 'Override', Value: o.MCP_ENDPOINT },
            { Name: 'Account', Value: v.account }],
          60, 1, 1, 0, 'GreaterThanThreshold', 'notBreaching', false, 2, 'OK'
        ]);
      },
      out: ['state: OK', 'dimension FunctionName=']
    },
    {
      name: 'alarm-history',
      args: ['test', 'alarm-history', 'ReadErrorsAlarm', start],
      setup: () => {
        resource('AWS::CloudWatch::Alarm', `${stem}-ReadErrorsAlarm-ABC`);
        fixture(project, 'cloudwatch.describe-alarm-history.json', page([
          [TIME, `Alarm updated from OK to ALARM. Reason ${o.PIPELINE_ARN} ${o.CLOUDFRONT_DOMAIN} ${v.prefix}`]
        ]));
      },
      out: ['OK -> ALARM']
    },
    {
      name: 'metric-points',
      args: ['test', 'metric-points', 'lambda', 'Invocations', 'readFunction', start, '1'],
      setup: () => fixture(project, 'cloudwatch.get-metric-statistics.json', [[TIME, 3]]),
      out: [`${TIME} 3`]
    },
    {
      name: 'dg-check',
      args: ['test', 'dg-check', 'ReadFunctionDeploymentGroup'],
      setup: () => {
        deployGroup();
        fixture(project, 'deploy.get-deployment-group.json', [
          true, false, 1, true, 'DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM',
          'CodeDeployDefault.LambdaCanary10Percent5Minutes', `${stem}-ReadAlarm`
        ]);
      },
      out: ['listed alarm: ']
    },
    {
      name: 'deployments-since',
      args: ['test', 'deployments-since', 'ReadFunctionDeploymentGroup', start],
      setup: () => {
        deployGroup();
        fixture(project, 'deploy.list-deployments.json', page(['d-ABCDEFGHI']));
        fixture(project, 'deploy.get-deployment.json', [
          'd-ABCDEFGHI', 'Succeeded', 'CodeDeployDefault.LambdaAllAtOnce', null, null, TIME, TIME
        ]);
      },
      out: ['d-ABCDEFGHI Succeeded']
    },
    {
      // The Lambda environment holds Stage values. They are compared in memory and never printed.
      name: 'function-config',
      args: ['test', 'function-config', 'ReadFunction', 'readEnvironment'],
      setup: () => {
        resource('AWS::Lambda::Function', `${stem}-ReadFunction`);
        fixture(project, 'lambda.get-function-configuration.json', [o.PIPELINE_ARN, `x${o.CLOUDFRONT_DOMAIN}`, v.profile, o.MCP_ENDPOINT]);
      },
      out: ['PIPELINE_ARN: match', 'CLOUDFRONT_DOMAIN: differs', 'LOG_LEVEL: set', 'MCP_ENDPOINT: match']
    },
    {
      name: 'function-config (AWS error)',
      args: ['test', 'function-config', 'ReadFunction', 'readEnvironment'],
      setup: () => {
        resource('AWS::Lambda::Function', `${stem}-ReadFunction`);
        project.writeFixture('lambda.get-function-configuration.error', errorText('AccessDeniedException', labelsFor(v)));
      },
      code: [1, 3],
      out: ['STOP: aws lambda get-function-configuration: AccessDeniedException']
    }
  ];
}

function requestSteps(project, v, labels) {
  const lookup = () => fixture(project, 'cloudformation.describe-stacks.json', {
    Outputs: [{ OutputKey: 'CustomURLForApi', OutputValue: 'https://api.example.com/' }],
    Parameters: [{ ParameterKey: 'ApiOriginProtection', ParameterValue: 'false' }]
  });
  return [
    {
      // The Secret is held while curl runs. The fake curl reads it from stdin and logs only a count.
      name: 'request',
      args: ['test', 'request', 'discover'],
      setup: () => {
        lookup();
        fixture(project, 'ssm.get-parameter.json', ['SecureString', v.key]);
        project.writeFixture('curl.status', '200');
        project.writeFixture('curl.exit', '0');
      },
      out: ['discover http=200 curl_exit=0']
    },
    {
      name: 'request (Secret error)',
      args: ['test', 'request', 'discover'],
      setup: () => {
        lookup();
        project.writeFixture('ssm.get-parameter.error', errorText('ParameterNotFound', labels));
      },
      code: 3,
      out: ['STOP: secret MCP_API_KEY unavailable (ParameterNotFound)']
    },
    {
      name: 'request (Secret is not a SecureString)',
      args: ['test', 'request', 'discover'],
      setup: () => {
        lookup();
        fixture(project, 'ssm.get-parameter.json', ['String', v.key]);
      },
      code: 3,
      out: ['STOP: secret MCP_API_KEY unavailable (not SecureString)']
    }
  ];
}

function extensionSteps(project, v) {
  const stem = stemOf(v);
  const everyValue = labelsFor(v).map(([, value]) => value).join(' ');
  const earlier = labelsFor(v).filter(([label]) => label !== 'MCP_API_KEY' && label !== 'AGENT_TEST_EMAIL')
    .map(([, value]) => value).join(' ');
  return [
    {
      // Before a Secret is held the text holds only Stage values. While both Secrets are held it holds all values.
      name: 'x',
      args: ['test', 'x', EXTENSION, 'leak'],
      setup: () => {
        writeFileSync(join(project.root, '.kiro', 'agent-deploy', 'ext', `${EXTENSION}.mjs`), EXTENSION_TEXT);
        sh(project.root, ['add', `.kiro/agent-deploy/ext/${EXTENSION}.mjs`]);
        sh(project.root, ['commit', '-q', '-m', 'add extension']);
        fixture(project, 'cloudformation.describe-stacks.1.json', `${stem} ${earlier}`);
        fixture(project, 'cloudformation.describe-stacks.2.json', `${stem} ${everyValue}`);
        fixture(project, 'ssm.get-parameter.1.json', ['SecureString', v.key]);
        fixture(project, 'ssm.get-parameter.2.json', ['SecureString', v.email]);
      },
      out: ['aws says ', 'key ${MCP_API_KEY}']
    }
  ];
}

// ---- The commit gate ----

function commitSteps(project, v, w) {
  // >! Each file holds the values of one Stage only. A scan child masks only its own Stage's values
  // >! (the parent holds none, design.md Section 14), so a path that holds the `test` identifiers
  // >! would print raw in a `beta` MATCH line if the `beta` scan matched it. That is a limit of the
  // >! design, recorded in VERIFICATION.md "Deviations" (task 3.10).
  const docsTest = `docs/${v.projectId}-test.md`;
  const docsBeta = `docs/${w.projectId}-beta.md`;
  const stageFile = (path, text) => {
    mkdirSync(join(project.root, 'docs'), { recursive: true });
    writeFileSync(join(project.root, path), text);
    sh(project.root, ['add', '--', path]);
  };
  const messageFile = (text) => {
    const path = join(currentRunDir(project.root), 'msg.txt');
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };
  const cloud = () => {
    // `test` runs first, then `beta`. Numbered fixtures answer in call order.
    fixture(project, 'sts.get-caller-identity.1.json', v.account);
    fixture(project, 'sts.get-caller-identity.2.json', w.account);
    fixture(project, 'cloudformation.describe-stacks.json', {
      Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd1a2b3c4e5f6g7.cdn.example.invalid' }],
      Parameters: []
    });
    fixture(project, 'ssm.get-parameter.1.json', ['SecureString', v.key]);
    fixture(project, 'ssm.get-parameter.2.json', ['SecureString', v.email]);
    fixture(project, 'ssm.get-parameter.3.json', ['SecureString', w.key]);
  };
  const planted = (values) => labelsFor(values).map(([, value]) => value).join('\n');
  return [
    {
      // Every value of a Stage is in that Stage's added file, and each Secret key is in the message.
      // Each Secret and account is reported by name.
      name: 'local commit (MATCH)',
      args: null,
      setup() {
        cloud();
        stageFile(docsTest, `${planted(v)}\n`);
        stageFile(docsBeta, `${planted(w)}\n`);
        this.args = ['local', 'commit', messageFile(`x: add docs ${v.key} ${w.key}\n`)];
      },
      code: 1,
      out: ['MATCH test MCP_API_KEY in', 'MATCH test ACCOUNT_ID in', 'MATCH beta MCP_API_KEY in', 'MATCH beta ACCOUNT_ID in']
    },
    {
      // Clean files and a clean message commit, and print `scan ok` for each Stage and the new SHA.
      name: 'local commit (scan ok)',
      args: null,
      setup() {
        cloud();
        stageFile(docsTest, 'nothing to see here\n');
        stageFile(docsBeta, 'nothing to see here either\n');
        this.args = ['local', 'commit', messageFile('x: add docs\n')];
      },
      out: ['scan ok test', 'scan ok beta', 'commit ']
    }
  ];
}

// The commit steps pick their arguments in `setup`, because the message file lives in the Run state.
async function runCommitSteps(project, v, w, labels) {
  const steps = commitSteps(project, v, w);
  const failures = [];
  for (const step of steps) {
    clearFixtures(project);
    await step.setup();
    const result = await project.run(step.args);
    const text = `${result.stdout}\n${result.stderr}`;
    const code = step.code ?? 0;
    if (result.code !== code) {
      failures.push(`${step.name}: exit ${result.code}, expected ${code}; stdout ${JSON.stringify(result.stdout.slice(0, 400))} stderr ${JSON.stringify(result.stderr.slice(0, 400))}`);
    }
    for (const marker of step.out ?? []) {
      if (!text.includes(marker)) {
        failures.push(`${step.name}: output lacks ${JSON.stringify(marker)}; stdout ${JSON.stringify(result.stdout.slice(0, 400))} stderr ${JSON.stringify(result.stderr.slice(0, 400))}`);
      }
    }
    for (const leak of findLeaks(text, labels)) {
      failures.push(`${step.name}: LEAK ${leak}`);
    }
  }
  expect(failures).toEqual([]);
}

// ---- Tests ----

const GROUPS = Object.freeze({
  'pipeline reads (idle, exec-for-sha, poll, actions, exec-start, stack-status, alarms, AWS errors)': pipelineSteps,
  'build and log reads (build-lines, build-failure, log-scan)': (project, v) => logSteps(project, v),
  'names, probe, and prepush': (project, v, labels) => [...stackSteps(project, v, labels), ...prepushSteps(project, v)],
  'aws-read-extra (alarm-check, alarm-history, metric-points, dg-check, deployments-since, function-config)': (project, v) => extraSteps(project, v),
  'request, with the Secret held': requestSteps,
  'x, an Extension that holds both Secrets': (project, v) => extensionSteps(project, v)
});

describe('P1: no leakage (Requirements 13.1, 21.4)', () => {
  for (const [group, build] of Object.entries(GROUPS)) {
    it(`prints no Stage value or Secret: ${group}`, async () => {
      await fc.assert(fc.asyncProperty(stageValuesArb, async (v) => {
        const project = makeLeakProject(v);
        const labels = labelsFor(v);
        await runSteps(project, v, build(project, v, labels), labels);
        projects.splice(projects.indexOf(project), 1);
        project.cleanup();
      }), fcOptions(10));
    }, 120000);
  }

  it('prints no Stage value or Secret: local commit, with both Stages scanned', async () => {
    await fc.assert(fc.asyncProperty(stageValuesArb, stageValuesArb, async (v, w) => {
      const project = makeLeakProject(v, w);
      await runCommitSteps(project, v, w, [...labelsFor(v), ...labelsFor(w, 'beta.')]);
      projects.splice(projects.indexOf(project), 1);
      project.cleanup();
    }), fcOptions(10));
  }, 120000);
});
