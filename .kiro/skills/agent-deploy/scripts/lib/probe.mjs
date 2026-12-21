// `<stage> probe` (design.md Section 15, Requirement 10.3).
//
// Phase 1 makes one smallest read per allowed read call of module `core`, each against a Derived
// name, and prints `<service> <operation>: ok`, `<service> <operation>: <ErrorCode>`, or
// `<service> <operation>: skipped (<reason>)` when the call needs an ID an earlier read did not
// return. Phase 2 asks `iam simulate-principal-policy` whether the caller's role may make any of
// the write calls the Agent-run policy lists, and prints `<action>: denied` or `STOP: <action> allowed`.
//
// Output holds service and operation names, error codes, Expressions, and action names. It holds
// no Stage value, and what AWS returns is checked against fixed patterns and never printed.
import { AwsCallError, AwsTimeoutError } from './aws.mjs';
import { EXIT_OK, EXIT_STOP, line, stop, warn } from './output.mjs';

// The write calls of the Agent-run policy (design.md Section 15).
export const SIMULATED_WRITES = Object.freeze([
  'cloudformation:UpdateStack', 'cloudformation:DeleteStack', 'cloudformation:ExecuteChangeSet',
  'codepipeline:StartPipelineExecution', 'codepipeline:RetryStageExecution', 'codepipeline:StopPipelineExecution',
  'codedeploy:StopDeployment', 'codedeploy:CreateDeployment',
  'cloudwatch:SetAlarmState', 'lambda:UpdateFunctionCode', 'ssm:PutParameter'
]);

// The second simulation: reads of the deployed SSM trees (Requirement 4.5), which must be denied.
export const SIMULATED_SSM_READS = Object.freeze(['ssm:GetParameter', 'ssm:GetParametersByPath']);

const EXEC_ID = /^[0-9a-f-]{36}$/;
const LOGICAL_ID = /^[A-Za-z][A-Za-z0-9]{0,254}$/;
const CALLER_ARN = /^arn:aws:sts::(\d{12}):assumed-role\/([A-Za-z0-9+=,.@_-]{1,64})\/[A-Za-z0-9+=,.@_-]{2,64}$/;
const ACTION_NAME = /^[a-z0-9]{1,30}:[A-Za-z0-9]{1,64}$/;
const DECISION = /^(allowed|explicitDeny|implicitDeny)$/;
// The build ID BatchGetBuilds is asked for. No build has this ID, so the call returns an empty list.
const NO_SUCH_BUILD_SUFFIX = '00000000-0000-0000-0000-000000000000';
// The alarm name suffix DescribeAlarms is asked for. No alarm has it, so the call returns an empty list.
const NO_SUCH_ALARM_SUFFIX = 'AgentProbe-00000000';

function errorCodeOf(error) {
  if (error instanceof AwsTimeoutError) {
    return 'Timeout';
  }
  return typeof error?.code === 'string' && /^[A-Za-z0-9]{1,64}$/.test(error.code) ? error.code : 'Error';
}

// Run one read. A failure that is an AWS-layer error is a result and not an exception, so one
// denied call does not hide the others.
async function read(ctx, results, service, operation, params, query) {
  const label = `${service} ${operation}`;
  try {
    const answer = await ctx.aws.call('core', service, operation, params, { query });
    line(`${label}: ok`);
    results.push({ label, ok: true });
    return answer;
  } catch (error) {
    if (!(error instanceof AwsCallError)) {
      throw error;
    }
    line(`${label}: ${errorCodeOf(error)}`);
    results.push({ label, ok: false });
    return undefined;
  }
}

// `<P>-<J>-<S>`: the prefix every name of the Stage starts with.
function stagePrefix(ctx) {
  const { identifiers } = ctx.stage;
  return `${identifiers.get('PREFIX')}-${identifiers.get('PROJECT_ID')}-${identifiers.get('STAGE_ID')}`;
}

function skip(results, service, operation, reason) {
  const label = `${service} ${operation}`;
  line(`${label}: skipped (${reason})`);
  results.push({ label, ok: true, skipped: true });
}

// Phase 1: one smallest read per allowed call of module `core`.
async function readPhase(ctx) {
  const { naming } = ctx;
  const results = [];
  const pipeline = naming.value('pipeline');
  const project = naming.value('buildProject');
  const logGroup = naming.value('buildLogGroup');
  const stack = naming.value('applicationStack');

  const executions = await read(ctx, results, 'codepipeline', 'list-pipeline-executions',
    ['--pipeline-name', pipeline, '--max-results', '1'], 'pipelineExecutionSummaries[:1].pipelineExecutionId');
  const execId = Array.isArray(executions) && typeof executions[0] === 'string' && EXEC_ID.test(executions[0])
    ? executions[0] : null;

  await read(ctx, results, 'codepipeline', 'get-pipeline-state', ['--name', pipeline], 'pipelineName');
  if (execId === null) {
    skip(results, 'codepipeline', 'get-pipeline-execution', 'no execution');
    skip(results, 'codepipeline', 'list-action-executions', 'no execution');
  } else {
    await read(ctx, results, 'codepipeline', 'get-pipeline-execution',
      ['--pipeline-name', pipeline, '--pipeline-execution-id', execId], 'pipelineExecution.status');
    await read(ctx, results, 'codepipeline', 'list-action-executions',
      ['--pipeline-name', pipeline, '--filter', `pipelineExecutionId=${execId}`, '--max-results', '1'],
      'actionExecutionDetails[:1].actionName');
  }

  await read(ctx, results, 'codebuild', 'batch-get-projects', ['--names', project], 'projects[].name');
  await read(ctx, results, 'codebuild', 'batch-get-builds', ['--ids', `${project}:${NO_SUCH_BUILD_SUFFIX}`], 'builds[].id');

  await read(ctx, results, 'logs', 'describe-log-groups',
    ['--log-group-name-prefix', logGroup, '--limit', '1'], 'logGroups[:1].logGroupName');
  await read(ctx, results, 'logs', 'describe-log-streams',
    ['--log-group-name', logGroup, '--limit', '1'], 'logStreams[:1].logStreamName');
  await read(ctx, results, 'logs', 'filter-log-events',
    ['--log-group-name', logGroup, '--limit', '1'], 'events[:1].eventId');

  await read(ctx, results, 'cloudformation', 'describe-stacks', ['--stack-name', stack], 'Stacks[0].StackStatus');
  const resources = await read(ctx, results, 'cloudformation', 'describe-stack-resources',
    ['--stack-name', stack], 'StackResources[:1].LogicalResourceId');
  const logicalId = Array.isArray(resources) && typeof resources[0] === 'string' && LOGICAL_ID.test(resources[0])
    ? resources[0] : null;
  if (logicalId === null) {
    skip(results, 'cloudformation', 'describe-stack-resource', 'no resource');
  } else {
    await read(ctx, results, 'cloudformation', 'describe-stack-resource',
      ['--stack-name', stack, '--logical-resource-id', logicalId], 'StackResourceDetail.ResourceStatus');
  }
  await read(ctx, results, 'cloudformation', 'describe-stack-events',
    ['--stack-name', stack], 'StackEvents[:1].EventId');
  // >! `--alarm-names`, as `alarms` and `alarm-check` call it. CloudWatch authorizes a call with
  // >! `--alarm-name-prefix` against `alarm:*`, which the role does not allow (and must not, or it
  // >! could list the prod alarm names). No alarm has this name, so the call returns an empty list.
  await read(ctx, results, 'cloudwatch', 'describe-alarms',
    ['--alarm-names', `${stagePrefix(ctx)}-${NO_SUCH_ALARM_SUFFIX}`], 'MetricAlarms[:1].AlarmName');
  return results;
}

// The caller's identity (Requirement 10.4). `kind` is `agent` for the assumed role
// `<P>-<J>-<S>-AgentReadOnly`, and `owner` for any other principal.
async function identify(ctx) {
  const arn = await ctx.aws.call('core', 'sts', 'get-caller-identity', [], { query: 'Arn' });
  const match = typeof arn === 'string' ? CALLER_ARN.exec(arn) : null;
  const agentRole = `${stagePrefix(ctx)}-AgentReadOnly`;
  if (match === null || match[2] !== agentRole || match[1] !== ctx.stage.identifiers.get('ACCOUNT_ID')) {
    return { kind: 'owner' };
  }
  return { kind: 'agent', roleArn: `arn:aws:iam::${match[1]}:role/${match[2]}` };
}

// One `simulate-principal-policy` call. Every expected action must come back, and only
// `explicitDeny` or `implicitDeny` count as denied.
async function simulate(ctx, roleArn, actions, resources) {
  const answer = await ctx.aws.call('core', 'iam', 'simulate-principal-policy', [
    '--policy-source-arn', roleArn, '--action-names', ...actions, '--resource-arns', ...resources
  ], { query: 'EvaluationResults[].[EvalActionName,EvalDecision]' });
  const decisions = new Map();
  for (const row of Array.isArray(answer) ? answer : []) {
    if (Array.isArray(row) && typeof row[0] === 'string' && ACTION_NAME.test(row[0])
      && typeof row[1] === 'string' && DECISION.test(row[1])) {
      decisions.set(row[0], row[1]);
    }
  }
  let blocked = 0;
  for (const action of actions) {
    const decision = decisions.get(action);
    if (decision === 'explicitDeny' || decision === 'implicitDeny') {
      line(`${action}: denied`);
    } else {
      // >! An action that is allowed, or that has no usable answer, is a STOP.
      stop(decision === 'allowed' ? `${action} allowed` : `${action} has no usable answer`);
      blocked += 1;
    }
  }
  return blocked;
}

// Phase 2: the simulation. Returns the number of STOP lines it printed.
async function simulationPhase(ctx, identity) {
  if (identity.kind !== 'agent') {
    warn('owner profile (transition mode)');
    warn('simulation skipped (owner profile)');
    return 0;
  }
  const { identifiers } = ctx.stage;
  const region = identifiers.get('REGION');
  const account = identifiers.get('ACCOUNT_ID');
  const stackArn = `arn:aws:cloudformation:${region}:${account}:stack/${ctx.naming.value('applicationStack')}/*`;
  let blocked;
  try {
    blocked = await simulate(ctx, identity.roleArn, SIMULATED_WRITES, [stackArn, ctx.naming.value('pipelineArn')]);
    blocked += await simulate(ctx, identity.roleArn, SIMULATED_SSM_READS, [
      `arn:aws:ssm:${region}:${account}:parameter/PROD/x`, `arn:aws:ssm:${region}:${account}:parameter/x/TEST/y`
    ]);
  } catch (error) {
    // >! A role that has a path is not found under the name an assumed-role ARN carries. That is
    // >! a skipped simulation, not a pass.
    if (error instanceof AwsCallError && error.code === 'NoSuchEntity') {
      warn('simulation skipped (role not found; a role with a path is not supported)');
      return 0;
    }
    throw error;
  }
  return blocked;
}

/**
 * `<stage> probe`: the reads, then the simulation.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`aws`, `naming`, `stage`)
 * @returns {Promise<number>} `0` when every read is `ok` or `skipped` and no write is allowed,
 *   `1` after a failed read or an `allowed` write
 * @throws {AwsCallError} When the identity or the simulation call fails for a reason other than
 *   a role that cannot be found
 * @example
 * const code = await runProbe(ctx);
 */
export async function runProbe(ctx) {
  const results = await readPhase(ctx);
  const identity = await identify(ctx);
  const blocked = await simulationPhase(ctx, identity);
  const failedReads = results.filter((result) => !result.ok).length;
  return failedReads === 0 && blocked === 0 ? EXIT_OK : EXIT_STOP;
}
