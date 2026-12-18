// Module `aws-read-extra` of the agent-deploy kit (design.md Sections 8 and 12, Requirements 8.4
// and 8.5): `alarm-check`, `alarm-history`, `metric-points`, `dg-check`, `deployments-since`, and
// `function-config`.
//
// Every operation here is a read. Each logical ID is resolved through `describe-stack-resource`
// on the application stack (G3). Namespaces, dimension sets, and key sets come from the Manifest
// and nothing else: an argument names a set, never a value. The module makes only the calls of
// Requirement 8.5 plus that stack-resource read, and the AWS layer refuses any other.
//
// Context used (all set by ad.mjs for a Stage operation):
//   ctx.aws          the AWS layer (`call`); every call here uses module `aws-read-extra`
//   ctx.naming       the application stack's Derived name
//   ctx.stage        the Stage file's `identifiers` and `overrides` (dimension placeholders and
//                    `function-config` comparisons)
//   ctx.stageName    the Stage being run
//   ctx.projectRoot  where the Run state lives
//   ctx.manifest     the Manifest sets (`namespaces`, `dimensionSets`, `keySets`)
// Tests may also set:
//   ctx.sleep(ms)    replaces the real wait between `metric-points` polls
//   ctx.now()        replaces `Date.now()` as the end of a `metric-points` window
import { AwsError } from '../lib/aws.mjs';
import {
  EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, line, refused, stop
} from '../lib/output.mjs';
import { substitute } from '../lib/naming.mjs';
import { currentRunId, setStateValue } from '../lib/state.mjs';
import { formatUtc } from '../lib/time.mjs';
/** Milliseconds between two `metric-points` polls (design.md Section 12: a 60-second period). */
export const METRIC_POLL_INTERVAL_MS = 60000;
/** The `get-metric-statistics` period in seconds. */
export const METRIC_PERIOD_SECONDS = 60;
/** The longest window of one `get-metric-statistics` call: 1,440 datapoints of 60 seconds. */
export const METRIC_MAX_WINDOW_MS = 86400000;
/** Most deployments `deployments-since` reads with `get-deployment`. */
export const DEPLOYMENTS_MAX = 25;
/** Most alarm-history rows `alarm-history` reads. */
export const ALARM_HISTORY_MAX = 100;
/**
 * The logical ID of the CodeDeploy application SAM creates for a deployment preference. The
 * deployment group's physical ID is its name only, and `get-deployment-group` also needs the
 * application name.
 */
export const DEPLOYMENT_APPLICATION_LOGICAL_ID = 'ServerlessDeploymentApplication';
const MODULE = 'aws-read-extra';
const SERVICE_STACK = 'cloudformation';
const SERVICE_ALARM = 'cloudwatch';
const SERVICE_DEPLOY = 'deploy';
const SERVICE_LAMBDA = 'lambda';
const RESOURCE_OPERATION = 'describe-stack-resource';
const RESOURCE_QUERY = 'StackResourceDetail.[ResourceType,PhysicalResourceId]';
// >! Values from AWS are checked before they are printed, compared, or used as an argument, so an
// >! unexpected answer becomes a STOP with the AWS error class and never prints the text.
const PHYSICAL_ID = /^[A-Za-z0-9_.][\x21-\x7e]{0,510}$/;
const ALARM_NAME = /^[\x21-\x7e][\x20-\x7e]{0,254}$/;
const NAMESPACE_TEXT = /^[A-Za-z0-9_./:][A-Za-z0-9_./:-]{0,254}$/;
const WORD = /^[A-Za-z0-9_.:-]{1,64}$/;
const UPPER_WORD = /^[A-Z_]{1,64}$/;
const DIMENSION_NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,254}$/;
const DIMENSION_VALUE = /^[A-Za-z0-9_.:$/@-]{1,255}$/;
const DEPLOY_NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.+=,@-]{0,99}$/;
const FUNCTION_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const DEPLOYMENT_ID = /^d-[A-Z0-9]{9}$/;
const KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const STATE_CHANGE = /^Alarm updated from ([A-Z_]{1,32}) to ([A-Z_]{1,32})/;
const ARN_PREFIX = /^arn:/;
const realSleep = (ms) => new Promise((done) => {
  setTimeout(done, ms);
});
function sleeper(ctx) {
  return typeof ctx.sleep === 'function' ? ctx.sleep : realSleep;
}
function invalidResponse(service, operation) {
  return new AwsError('InvalidResponse', service, operation);
}
// CloudWatch and CodeDeploy times come back as ISO 8601 text (any offset) or as epoch seconds,
// depending on the CLI's `cli_timestamp_format`. Both become epoch milliseconds, which are
// compared as numbers and printed as UTC (Requirement 7.11).
function toEpochMs(value, service, operation) {
  let ms = Number.NaN;
  if (typeof value === 'number') {
    ms = value < 100000000000 ? Math.round(value * 1000) : Math.round(value);
  } else if (typeof value === 'string' && value.length <= 64) {
    ms = Date.parse(value);
  }
  if (!Number.isFinite(ms)) {
    throw invalidResponse(service, operation);
  }
  return ms;
}
function asText(value, pattern, service, operation) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw invalidResponse(service, operation);
  }
  return value;
}
function asNumber(value, service, operation) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidResponse(service, operation);
  }
  return value;
}
function asBoolean(value, service, operation) {
  if (typeof value !== 'boolean') {
    throw invalidResponse(service, operation);
  }
  return value;
}
// A field that may be absent: `null` prints as `none`.
function optional(value, convert) {
  return value === null || value === undefined ? 'none' : convert(value);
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
// Resolve a logical ID of the application stack to its type and physical ID, one
// `describe-stack-resource` call (G3). The physical ID is never printed.
async function resolveResource(ctx, logicalId) {
  const detail = await ctx.aws.call(MODULE, SERVICE_STACK, RESOURCE_OPERATION, [
    '--stack-name', ctx.naming.value('applicationStack'), '--logical-resource-id', logicalId
  ], { query: RESOURCE_QUERY });
  if (!Array.isArray(detail) || detail.length !== 2) {
    throw invalidResponse(SERVICE_STACK, RESOURCE_OPERATION);
  }
  return {
    type: asText(detail[0], /^[A-Za-z0-9:]{1,128}$/, SERVICE_STACK, RESOURCE_OPERATION),
    physical: asText(detail[1], PHYSICAL_ID, SERVICE_STACK, RESOURCE_OPERATION)
  };
}
// Resolve `logicalId` and require a type. A resource of another type is a STOP, not an error
// class, because the agent named the wrong ID. Returns the physical ID or `null` after the STOP.
async function resolveTyped(ctx, logicalId, type, description) {
  const resource = await resolveResource(ctx, logicalId);
  if (resource.type !== type) {
    stop(`${logicalId} is not ${description}`);
    return null;
  }
  return resource.physical;
}
// The deployment group's name and its application's name (see DEPLOYMENT_APPLICATION_LOGICAL_ID).
async function resolveDeploymentGroup(ctx, logicalId) {
  const group = await resolveTyped(ctx, logicalId, 'AWS::CodeDeploy::DeploymentGroup', 'a CodeDeploy deployment group');
  if (group === null) {
    return null;
  }
  const application = await resolveTyped(
    ctx, DEPLOYMENT_APPLICATION_LOGICAL_ID, 'AWS::CodeDeploy::Application', 'a CodeDeploy application'
  );
  if (application === null) {
    return null;
  }
  const names = { group, application };
  for (const [key, value] of Object.entries(names)) {
    // >! A name that could act as an option, or holds a character CodeDeploy does not allow, never
    // >! reaches an argument.
    if (!DEPLOY_NAME.test(value)) {
      throw invalidResponse(SERVICE_STACK, `${RESOURCE_OPERATION}:${key}`);
    }
  }
  return names;
}
/**
 * `alarm-check <logical-id>`: print the alarm's configuration and state (Section 12). The alarm's
 * actions are counted, never printed, because an action is an ARN.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId]`
 * @returns {Promise<number>} `0`, or `1` when the resource is not an alarm or the alarm is gone
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await alarmCheck(ctx, ['ReadLambdaVersionErrorsAlarm']);
 */
async function alarmCheck(ctx, [logicalId]) {
  const name = await resolveTyped(ctx, logicalId, 'AWS::CloudWatch::Alarm', 'an alarm');
  if (name === null) {
    return EXIT_STOP;
  }
  const operation = 'describe-alarms';
  const row = await ctx.aws.call(MODULE, SERVICE_ALARM, operation, ['--alarm-names', name], {
    query: 'MetricAlarms[0].[Namespace,MetricName,Dimensions,Period,EvaluationPeriods,DatapointsToAlarm,'
      + 'Threshold,ComparisonOperator,TreatMissingData,ActionsEnabled,length(AlarmActions),StateValue]'
  });
  if (row === null) {
    stop(`alarm ${logicalId} not found`);
    return EXIT_STOP;
  }
  if (!Array.isArray(row) || row.length !== 12) {
    throw invalidResponse(SERVICE_ALARM, operation);
  }
  const dimensions = asList(row[2], SERVICE_ALARM, operation).map((dimension) => {
    if (dimension === null || typeof dimension !== 'object') {
      throw invalidResponse(SERVICE_ALARM, operation);
    }
    return {
      name: asText(dimension.Name, DIMENSION_NAME, SERVICE_ALARM, operation),
      value: asText(dimension.Value, /^[\x21-\x7e]{1,1024}$/, SERVICE_ALARM, operation)
    };
  }).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  line(`namespace: ${asText(row[0], NAMESPACE_TEXT, SERVICE_ALARM, operation)}`);
  line(`metric: ${asText(row[1], /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/, SERVICE_ALARM, operation)}`);
  line(`dimensions: ${dimensions.length === 0 ? 'none' : dimensions.map((entry) => entry.name).join(',')}`);
  for (const { name: dimensionName, value } of dimensions) {
    // >! A value that is an ARN or holds other characters is withheld. The masker still covers the
    // >! Stage values inside the ones that print.
    line(`dimension ${dimensionName}=${DIMENSION_VALUE.test(value) && !ARN_PREFIX.test(value) ? value : 'withheld'}`);
  }
  line(`period: ${asNumber(row[3], SERVICE_ALARM, operation)}`);
  line(`evaluation periods: ${asNumber(row[4], SERVICE_ALARM, operation)}`);
  line(`datapoints to alarm: ${optional(row[5], (value) => asNumber(value, SERVICE_ALARM, operation))}`);
  line(`threshold: ${asNumber(row[6], SERVICE_ALARM, operation)}`);
  line(`comparison operator: ${asText(row[7], WORD, SERVICE_ALARM, operation)}`);
  line(`treat missing data: ${optional(row[8], (value) => asText(value, WORD, SERVICE_ALARM, operation))}`);
  line(`actions enabled: ${asBoolean(row[9], SERVICE_ALARM, operation)}`);
  line(`alarm actions: ${asNumber(row[10], SERVICE_ALARM, operation)}`);
  line(`state: ${asText(row[11], UPPER_WORD, SERVICE_ALARM, operation)}`);
  return EXIT_OK;
}
/**
 * `alarm-history <logical-id> <start>`: print the alarm's state changes since `start`, oldest
 * first, as `<utc> <from> -> <to>`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId, startMs]`
 * @returns {Promise<number>} `0`, or `1` when the resource is not an alarm
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await alarmHistory(ctx, ['ReadLambdaVersionErrorsAlarm', 1797416100000]);
 */
async function alarmHistory(ctx, [logicalId, start]) {
  const name = await resolveTyped(ctx, logicalId, 'AWS::CloudWatch::Alarm', 'an alarm');
  if (name === null) {
    return EXIT_STOP;
  }
  const operation = 'describe-alarm-history';
  const items = asList(await ctx.aws.call(MODULE, SERVICE_ALARM, operation, [
    '--alarm-name', name, '--history-item-type', 'StateUpdate', '--start-date', formatUtc(start)
  ], {
    query: 'AlarmHistoryItems[].[Timestamp,HistorySummary]',
    paginate: { pageSize: ALARM_HISTORY_MAX, maxPages: 1 }
  }), SERVICE_ALARM, operation);
  const rows = items.map((item) => {
    if (!Array.isArray(item) || item.length !== 2) {
      throw invalidResponse(SERVICE_ALARM, operation);
    }
    const summary = asText(item[1], /^[\x20-\x7e]{1,1024}$/, SERVICE_ALARM, operation);
    const change = STATE_CHANGE.exec(summary);
    return {
      ms: toEpochMs(item[0], SERVICE_ALARM, operation),
      // >! Only the two states print. The rest of a summary can hold a reason with values.
      text: change === null ? 'other' : `${change[1]} -> ${change[2]}`
    };
  });
  if (rows.length === 0) {
    line('none');
    return EXIT_OK;
  }
  for (const { ms, text } of rows.sort((left, right) => left.ms - right.ms)) {
    line(`${formatUtc(ms)} ${text}`);
  }
  return EXIT_OK;
}
// The dimensions of a Manifest set as `Name=<n>,Value=<v>` arguments. Placeholders are the three
// the Manifest's `names` use. Returns `null` after a STOP.
function buildDimensions(ctx, setId) {
  const identifiers = ctx.stage?.identifiers;
  const values = {
    PREFIX: identifiers?.get('PREFIX'),
    PROJECT_ID: identifiers?.get('PROJECT_ID'),
    STAGE_ID: identifiers?.get('STAGE_ID')
  };
  const dimensions = [];
  for (const { name, value } of ctx.manifest.dimensionSets[setId]) {
    let built;
    try {
      built = substitute(value, values);
    } catch {
      stop(`dimension set ${setId} holds a placeholder that is not PREFIX, PROJECT_ID, or STAGE_ID`);
      return null;
    }
    // >! The value becomes one argument of the shorthand `Name=<n>,Value=<v>`, so a comma, a space,
    // >! or a leading `-` would change its meaning.
    if (!DIMENSION_NAME.test(name) || !DIMENSION_VALUE.test(built) || built.startsWith('-')) {
      stop(`dimension set ${setId} builds a value CloudWatch cannot take`);
      return null;
    }
    dimensions.push(`Name=${name},Value=${built}`);
  }
  return dimensions;
}
/**
 * `metric-points <namespace-id> <metric> <dimension-set-id> <start> <polls>`: print the `Sum`
 * datapoints (60-second period) from `start` to now as `<utc> <sum>`. It checks again every 60
 * seconds until a datapoint exists, at most `<polls>` checks.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[namespaceId, metric, dimensionSetId, startMs, polls]`
 * @returns {Promise<number>} `0` when a datapoint exists, `1` after `none`
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await metricPoints(ctx, ['lambda', 'Invocations', 'readFunction', 1797416100000, 3]);
 */
async function metricPoints(ctx, [namespaceId, metric, setId, start, polls]) {
  const namespace = ctx.manifest.namespaces[namespaceId];
  // >! The namespace is Manifest text, but it is still checked: it follows `--namespace`, and a
  // >! leading `-` would make it an option.
  if (!NAMESPACE_TEXT.test(namespace)) {
    stop(`namespace ${namespaceId} is not a CloudWatch namespace`);
    return EXIT_STOP;
  }
  const dimensions = buildDimensions(ctx, setId);
  if (dimensions === null) {
    return EXIT_STOP;
  }
  const now = typeof ctx.now === 'function' ? ctx.now : Date.now;
  const sleep = sleeper(ctx);
  const operation = 'get-metric-statistics';
  for (let check = 1; check <= polls; check += 1) {
    const end = now();
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) {
      stop('start is not before now');
      return EXIT_STOP;
    }
    if (end - start > METRIC_MAX_WINDOW_MS) {
      stop('start is more than 24 hours ago');
      return EXIT_STOP;
    }
    const points = asList(await ctx.aws.call(MODULE, SERVICE_ALARM, operation, [
      '--namespace', namespace, '--metric-name', metric, '--dimensions', ...dimensions,
      '--start-time', formatUtc(start), '--end-time', formatUtc(end),
      '--period', String(METRIC_PERIOD_SECONDS), '--statistics', 'Sum'
    ], { query: 'sort_by(Datapoints, &Timestamp)[].[Timestamp,Sum]' }), SERVICE_ALARM, operation);
    if (points.length > 0) {
      const rows = points.map((point) => {
        if (!Array.isArray(point) || point.length !== 2) {
          throw invalidResponse(SERVICE_ALARM, operation);
        }
        return { ms: toEpochMs(point[0], SERVICE_ALARM, operation), sum: asNumber(point[1], SERVICE_ALARM, operation) };
      });
      for (const { ms, sum } of rows.sort((left, right) => left.ms - right.ms)) {
        line(`${formatUtc(ms)} ${sum}`);
      }
      return EXIT_OK;
    }
    if (check < polls) {
      await sleep(METRIC_POLL_INTERVAL_MS);
    }
  }
  line('none');
  return EXIT_STOP;
}
/**
 * `dg-check <logical-id>`: print the deployment group's alarm and rollback settings. The group is
 * resolved through the stack resource and its application through
 * {@link DEPLOYMENT_APPLICATION_LOGICAL_ID}.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId]`
 * @returns {Promise<number>} `0`, or `1` when a resource has the wrong type
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await dgCheck(ctx, ['ReadLambdaFunctionDeploymentGroup']);
 */
async function dgCheck(ctx, [logicalId]) {
  const names = await resolveDeploymentGroup(ctx, logicalId);
  if (names === null) {
    return EXIT_STOP;
  }
  const operation = 'get-deployment-group';
  const row = await ctx.aws.call(MODULE, SERVICE_DEPLOY, operation, [
    '--application-name', names.application, '--deployment-group-name', names.group
  ], {
    query: 'deploymentGroupInfo.[alarmConfiguration.enabled,alarmConfiguration.ignorePollAlarmFailure,'
      + 'length(alarmConfiguration.alarms || `[]`),autoRollbackConfiguration.enabled,'
      + 'join(`,`, sort(autoRollbackConfiguration.events || `[]`)),deploymentConfigName,'
      + 'alarmConfiguration.alarms[0].name]'
  });
  if (!Array.isArray(row) || row.length !== 7) {
    throw invalidResponse(SERVICE_DEPLOY, operation);
  }
  const events = asText(row[4], /^(?:[A-Z_]{1,64}(?:,[A-Z_]{1,64}){0,9})?$/, SERVICE_DEPLOY, operation);
  line(`alarm configuration enabled: ${optional(row[0], (value) => asBoolean(value, SERVICE_DEPLOY, operation))}`);
  line(`ignore poll alarm failure: ${optional(row[1], (value) => asBoolean(value, SERVICE_DEPLOY, operation))}`);
  line(`listed alarms: ${asNumber(row[2], SERVICE_DEPLOY, operation)}`);
  line(`auto rollback enabled: ${optional(row[3], (value) => asBoolean(value, SERVICE_DEPLOY, operation))}`);
  line(`auto rollback events: ${events === '' ? 'none' : events}`);
  line(`deployment configuration: ${optional(row[5], (value) => asText(value, DEPLOY_NAME, SERVICE_DEPLOY, operation))}`);
  line(`listed alarm: ${optional(row[6], (value) => asText(value, ALARM_NAME, SERVICE_DEPLOY, operation))}`);
  return EXIT_OK;
}
// Store the newest deployment ID when a Run exists. The operation is a read and works without a
// Run, so a missing Run is not an error here.
function carryDeployment(ctx, id) {
  if (currentRunId(ctx.projectRoot) === null) {
    return;
  }
  setStateValue(ctx.projectRoot, `deploymentId:${ctx.stageName}`, id, { stages: ctx.manifest.stageNames() });
}
/**
 * `deployments-since <logical-id> <start>`: print one line per deployment of the group created
 * since `start`, oldest first: ID, status, deployment configuration, error code, rollback
 * deployment ID, create time, and complete time. It stores the newest ID as `deploymentId:<stage>`
 * when a Run exists.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId, startMs]`
 * @returns {Promise<number>} `0`, or `1` when a resource has the wrong type
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await deploymentsSince(ctx, ['ReadLambdaFunctionDeploymentGroup', 1797416100000]);
 */
async function deploymentsSince(ctx, [logicalId, start]) {
  const names = await resolveDeploymentGroup(ctx, logicalId);
  if (names === null) {
    return EXIT_STOP;
  }
  const listOperation = 'list-deployments';
  const ids = asList(await ctx.aws.call(MODULE, SERVICE_DEPLOY, listOperation, [
    '--application-name', names.application, '--deployment-group-name', names.group,
    '--create-time-range', `start=${Math.floor(start / 1000)}`
  ], { query: 'deployments', paginate: { pageSize: DEPLOYMENTS_MAX, maxPages: 1 } }), SERVICE_DEPLOY, listOperation);
  const getOperation = 'get-deployment';
  const rows = [];
  for (const id of ids) {
    // >! The ID is checked before it becomes an argument (a value from AWS never acts as an option).
    const deploymentId = asText(id, DEPLOYMENT_ID, SERVICE_DEPLOY, listOperation);
    const info = await ctx.aws.call(MODULE, SERVICE_DEPLOY, getOperation, ['--deployment-id', deploymentId], {
      query: 'deploymentInfo.[deploymentId,status,deploymentConfigName,errorInformation.code,'
        + 'rollbackInfo.rollbackDeploymentId,createTime,completeTime]'
    });
    if (!Array.isArray(info) || info.length !== 7) {
      throw invalidResponse(SERVICE_DEPLOY, getOperation);
    }
    const created = toEpochMs(info[5], SERVICE_DEPLOY, getOperation);
    rows.push({
      id: asText(info[0], DEPLOYMENT_ID, SERVICE_DEPLOY, getOperation),
      created,
      text: [
        asText(info[1], /^[A-Za-z]{1,32}$/, SERVICE_DEPLOY, getOperation),
        asText(info[2], DEPLOY_NAME, SERVICE_DEPLOY, getOperation),
        optional(info[3], (value) => asText(value, UPPER_WORD, SERVICE_DEPLOY, getOperation)),
        optional(info[4], (value) => asText(value, DEPLOYMENT_ID, SERVICE_DEPLOY, getOperation)),
        formatUtc(created),
        optional(info[6], (value) => formatUtc(toEpochMs(value, SERVICE_DEPLOY, getOperation)))
      ].join(' ')
    });
  }
  if (rows.length === 0) {
    line('none');
    return EXIT_OK;
  }
  rows.sort((left, right) => left.created - right.created);
  for (const { id, text } of rows) {
    line(`${id} ${text}`);
  }
  carryDeployment(ctx, rows[rows.length - 1].id);
  return EXIT_OK;
}
// What `function-config` knows to compare a value with: the Stage file's identifier or override
// of the same name. A Secret or PII reference is never compared.
function stageValue(ctx, key) {
  const identifiers = ctx.stage?.identifiers;
  const overrides = ctx.stage?.overrides;
  if (identifiers?.has(key)) {
    return identifiers.get(key);
  }
  return overrides?.has(key) ? overrides.get(key) : null;
}
/**
 * `function-config <logical-id> <key-set-id>`: for each key of the Manifest's key set, print
 * `<KEY>: unset`, `empty`, `set`, or, when the Stage file defines a value of the same name,
 * `match` or `differs`. Values (ARNs among them) are compared in memory and never printed.
 *
 * @param {Object} ctx - The operation context built by ad.mjs
 * @param {Array} args - `[logicalId, keySetId]`
 * @returns {Promise<number>} `0`; `1` when the resource is not a function; `2` when a key fails its pattern
 * @throws {AwsError} When an AWS answer is not in the expected shape
 * @example
 * const code = await functionConfig(ctx, ['ReadLambdaFunction', 'readEnvironment']);
 */
async function functionConfig(ctx, [logicalId, keySetId]) {
  const keys = ctx.manifest.keySets[keySetId];
  // >! The one place a value is placed in a query. Each key must match the pattern and come from
  // >! the Manifest, and the check runs before any AWS call.
  const badIndex = keys.findIndex((key) => typeof key !== 'string' || !KEY_PATTERN.test(key));
  if (badIndex >= 0) {
    // The key text is not printed: only the set and the position.
    refused(`key ${badIndex + 1} of ${keySetId}: not an upper-case variable name`);
    return EXIT_REFUSED;
  }
  const name = await resolveTyped(ctx, logicalId, 'AWS::Lambda::Function', 'a Lambda function');
  if (name === null) {
    return EXIT_STOP;
  }
  if (!FUNCTION_NAME.test(name)) {
    throw invalidResponse(SERVICE_STACK, RESOURCE_OPERATION);
  }
  const operation = 'get-function-configuration';
  const values = await ctx.aws.call(MODULE, SERVICE_LAMBDA, operation, ['--function-name', name], {
    query: `Environment.Variables.[${keys.join(',')}]`
  });
  if (values !== null && (!Array.isArray(values) || values.length !== keys.length)) {
    throw invalidResponse(SERVICE_LAMBDA, operation);
  }
  keys.forEach((key, index) => {
    const value = values === null ? null : values[index];
    if (value !== null && typeof value !== 'string') {
      throw invalidResponse(SERVICE_LAMBDA, operation);
    }
    let state;
    if (value === null) {
      state = 'unset';
    } else {
      const expected = stageValue(ctx, key);
      if (expected !== null) {
        // >! Compared in the process. Only `match` or `differs` prints, never either value.
        state = value === expected ? 'match' : 'differs';
      } else {
        state = value === '' ? 'empty' : 'set';
      }
    }
    line(`${key}: ${state}`);
  });
  return EXIT_OK;
}
// Operations of this module that are not implemented: none. The table stays a guard for a
// registry entry that the module does not handle.
async function notImplemented(ctx) {
  stop(`${ctx.op.name} is not implemented yet`);
  return EXIT_SETUP;
}
const HANDLERS = Object.freeze({
  'alarm-check': alarmCheck,
  'alarm-history': alarmHistory,
  'metric-points': metricPoints,
  'dg-check': dgCheck,
  'deployments-since': deploymentsSince,
  'function-config': functionConfig
});
/**
 * Run one operation of this module.
 *
 * @param {Object} ctx - The context ad.mjs builds; `ctx.op` is the registry entry
 * @param {Array} [args=[]] - The validated arguments (times as epoch milliseconds, `polls` as a number)
 * @returns {Promise<number>} The exit code: 0 ok, 1 a failed check, 2 a refused Manifest set, 3 for an operation not implemented
 * @example
 * const code = await run(ctx, ['ReadLambdaVersionErrorsAlarm']);
 */
export async function run(ctx, args = []) {
  const handler = Object.hasOwn(HANDLERS, ctx.op.name) ? HANDLERS[ctx.op.name] : notImplemented;
  return handler(ctx, args);
}
