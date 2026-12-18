// The operation registry of the agent-deploy kit (design.md Section 2, Requirements 5.1, 5.4, 19.3).
//
// One entry per operation of Sections 11 to 18, plus the hidden `__scan`. The registry drives:
//   - argument validation in ad.mjs (each `args` entry is an argument type of lib/args.mjs);
//   - the operation and timeout tables of SKILL.md (a test compares them);
//   - the cross-check of aws-allow.mjs: an operation may call only the actions it declares here
//     and that its module allows;
//   - rules.mjs, which needs only the Stage names, because the rule form is `<shim> <stage> *`.
//
// Entry shape:
//   name         the operation name, the second word of the command line
//   scope        'local' (`ad local <name>`), 'stage' (`ad <stage> <name>`), or 'internal' (`ad __scan <stage>`)
//   module       the file under modules/ that exports run(ctx, args): core, local, traffic, aws-read-extra
//   args         argument types, in order. Every argument is required
//   argVariants  (optional) other accepted argument lists, for operations with optional arguments
//   variadic     (optional) true when words after `args` are passed on unchecked (only `x`, whose
//                Extension validates them against its own `args`)
//   lock         null, 'local' (the `local` lock), or 'stage' (the lock of the Stage being run)
//   timeoutMs    the tool-call timeout in milliseconds that SKILL.md tells the agent to use
//   writes       state keys the operation may write; `<stage>` stands for the Stage name
//   aws          `service:Operation` actions the operation may call, beyond the `sts:GetCallerIdentity`
//                pre-check that ad.mjs makes for every Stage operation
//
// Timeouts (Requirement 19.3): 960000 for `idle` and `poll`, 360000 for `exec-for-sha`,
// 600000 for `local gate` and `local preflight`, 120000 otherwise.

/** Tool-call timeout of `idle` and `poll`, in milliseconds. */
export const TIMEOUT_LONG_MS = 960000;
/** Tool-call timeout of `exec-for-sha`, in milliseconds. */
export const TIMEOUT_EXEC_FOR_SHA_MS = 360000;
/** Tool-call timeout of `local gate` and `local preflight`, in milliseconds. */
export const TIMEOUT_GATE_MS = 600000;
/** Tool-call timeout of every other operation, in milliseconds. */
export const TIMEOUT_DEFAULT_MS = 120000;

function entry(fields) {
  const complete = {
    argVariants: [],
    variadic: false,
    lock: null,
    timeoutMs: TIMEOUT_DEFAULT_MS,
    writes: [],
    aws: [],
    ...fields
  };
  complete.args = Object.freeze([...complete.args]);
  complete.argVariants = Object.freeze(complete.argVariants.map((list) => Object.freeze([...list])));
  complete.writes = Object.freeze([...complete.writes]);
  complete.aws = Object.freeze([...complete.aws]);
  return Object.freeze(complete);
}

const local = (name, fields = {}) => entry({ name, scope: 'local', module: 'local', args: [], ...fields });
const stage = (name, module, fields = {}) => entry({ name, scope: 'stage', module, args: [], ...fields });

const CODEPIPELINE_LIST = 'codepipeline:ListPipelineExecutions';
const CODEPIPELINE_GET = 'codepipeline:GetPipelineExecution';
const CODEPIPELINE_ACTIONS = 'codepipeline:ListActionExecutions';
const CFN_DESCRIBE = 'cloudformation:DescribeStacks';
const CFN_RESOURCE = 'cloudformation:DescribeStackResource';
const CFN_RESOURCES = 'cloudformation:DescribeStackResources';
const LOGS_FILTER = 'logs:FilterLogEvents';
const SSM_GET_PARAMETER = 'ssm:GetParameter';

/**
 * Every operation of the kit, in the order of design.md Sections 11 to 18.
 *
 * @type {ReadonlyArray<Readonly<{name: string, scope: string, module: string, args: ReadonlyArray<string>,
 *   argVariants: ReadonlyArray<ReadonlyArray<string>>, variadic: boolean, lock: (string|null),
 *   timeoutMs: number, writes: ReadonlyArray<string>, aws: ReadonlyArray<string>}>>}
 */
export const OPERATIONS = Object.freeze([
  // Section 11: core operations (Requirement 7).
  stage('idle', 'core', { timeoutMs: TIMEOUT_LONG_MS, aws: [CODEPIPELINE_LIST] }),
  stage('exec-for-sha', 'core', {
    args: ['sha'], timeoutMs: TIMEOUT_EXEC_FOR_SHA_MS, writes: ['execId:<stage>'], aws: [CODEPIPELINE_LIST]
  }),
  stage('poll', 'core', { args: ['execId', 'polls'], timeoutMs: TIMEOUT_LONG_MS, aws: [CODEPIPELINE_GET] }),
  stage('actions', 'core', { args: ['execId'], aws: [CODEPIPELINE_ACTIONS] }),
  stage('build-lines', 'core', {
    args: ['execId', 'action'], aws: [CODEPIPELINE_ACTIONS, 'codebuild:BatchGetBuilds', LOGS_FILTER]
  }),
  stage('build-failure', 'core', {
    args: ['execId', 'action'], aws: [CODEPIPELINE_ACTIONS, 'codebuild:BatchGetBuilds', LOGS_FILTER]
  }),
  stage('stack-status', 'core', { args: ['stackKind'], argVariants: [[]], aws: [CFN_DESCRIBE] }),
  stage('log-scan', 'core', {
    args: ['logicalId', 'time', 'time', 'patternSet'],
    argVariants: [['logicalId', 'time', 'patternSet']],
    aws: [CFN_RESOURCE, LOGS_FILTER]
  }),
  stage('alarms', 'core', {
    args: ['sha'], argVariants: [[]], aws: [CFN_RESOURCES, 'cloudwatch:DescribeAlarms', CODEPIPELINE_LIST]
  }),
  stage('exec-start', 'core', {
    args: ['execId'], writes: ['execStart:<stage>'], aws: [CODEPIPELINE_GET, CODEPIPELINE_LIST]
  }),
  stage('names', 'core', {
    aws: [
      CFN_DESCRIBE, CFN_RESOURCES, 'codepipeline:GetPipelineState', 'codebuild:BatchGetProjects',
      'logs:DescribeLogGroups'
    ]
  }),
  stage('probe', 'core', {
    aws: [
      CODEPIPELINE_LIST, CODEPIPELINE_GET, CODEPIPELINE_ACTIONS, 'codepipeline:GetPipelineState',
      'codebuild:BatchGetBuilds', 'codebuild:BatchGetProjects', LOGS_FILTER, 'logs:DescribeLogStreams',
      'logs:DescribeLogGroups', CFN_DESCRIBE, CFN_RESOURCE, CFN_RESOURCES, 'cloudformation:DescribeStackEvents',
      'cloudwatch:DescribeAlarms', 'sts:GetCallerIdentity', 'iam:SimulatePrincipalPolicy'
    ]
  }),

  // Section 13: the Stage half of the git operations (Requirement 9.5).
  stage('prepush', 'core', { args: ['ref'], writes: ['pushedSha:<stage>'], aws: [CODEPIPELINE_LIST] }),

  // Section 18: Extensions (Requirement 16). The Extension's own `args` are checked by lib/ext.mjs,
  // and `ctx.aws` applies the extension allowlist of Section 8 (module `extensions`, which no
  // registry action widens). The two actions below serve the kit's own helpers behind `ctx`:
  // `ctx.name`, `ctx.lookup`, and `ctx.request` read stacks (Lookups, endpoints, parameters), and
  // `ctx.withSecret` reads a Secret through `secrets.mjs`. An Extension cannot reach either call
  // directly: `ctx.aws` refuses `ssm` and every service that is not a read verb.
  stage('x', 'core', {
    args: ['extension', 'extensionOp'], variadic: true, aws: [CFN_DESCRIBE, SSM_GET_PARAMETER]
  }),

  // Section 12: traffic (Requirement 8.1 to 8.3) and extra reads (Requirement 8.4). The G3 readings
  // add `cloudformation:DescribeStacks` to `traffic` and `cloudformation:DescribeStackResource` to
  // `aws-read-extra`.
  // `ssm:GetParameter` is for a keyed request's Secret (Requirement 4.1). `secrets.mjs` calls it
  // under the `core` list, so the module-list cross-check treats it as the one action of a
  // module other than `core` that `core` provides (task 2.2).
  stage('request', 'traffic', {
    args: ['requestId'], lock: 'stage', writes: ['first5xx:<stage>'], aws: [CFN_DESCRIBE, SSM_GET_PARAMETER]
  }),
  stage('alarm-check', 'aws-read-extra', {
    args: ['logicalId'], aws: [CFN_RESOURCE, 'cloudwatch:DescribeAlarms']
  }),
  stage('alarm-history', 'aws-read-extra', {
    args: ['logicalId', 'time'], aws: [CFN_RESOURCE, 'cloudwatch:DescribeAlarmHistory']
  }),
  stage('metric-points', 'aws-read-extra', {
    args: ['namespaceId', 'metricName', 'dimensionSetId', 'time', 'polls'], aws: ['cloudwatch:GetMetricStatistics']
  }),
  stage('dg-check', 'aws-read-extra', {
    args: ['logicalId'], aws: [CFN_RESOURCE, 'codedeploy:GetDeploymentGroup']
  }),
  stage('deployments-since', 'aws-read-extra', {
    args: ['logicalId', 'time'],
    writes: ['deploymentId:<stage>'],
    aws: [CFN_RESOURCE, 'codedeploy:ListDeployments', 'codedeploy:GetDeployment']
  }),
  stage('function-config', 'aws-read-extra', {
    args: ['logicalId', 'keySetId'], aws: [CFN_RESOURCE, 'lambda:GetFunctionConfiguration']
  }),

  // Sections 13 to 17: local operations.
  local('gate', { args: ['packageOrAll', 'deployEnvironment'], lock: 'local', timeoutMs: TIMEOUT_GATE_MS }),
  local('refs'),
  local('ride-along', { args: ['ref', 'ref'] }),
  local('commit', { args: ['msgFile'], lock: 'local', writes: ['commitSha'] }),
  local('preflight', { timeoutMs: TIMEOUT_GATE_MS }),
  local('rules'),
  local('hook'),
  local('selftest'),
  local('run-start', { args: ['specDir'] }),
  local('state'),

  // Section 14: the hidden commit-scan child, `ad __scan <stage>`. It is not in the public table of
  // SKILL.md, and ad.mjs refuses it unless the parent set AD_INTERNAL.
  // It reads one Stage's Lookups and Secrets, so it declares the two actions that need
  // (`secrets.mjs` and the stack reader call them under the `core` list, as for `request`).
  entry({ name: '__scan', scope: 'internal', module: 'local', args: [], aws: [CFN_DESCRIBE, SSM_GET_PARAMETER] }),

  // Section 15: the hidden preflight child, `ad __preflight <stage>` (task 3.5). It checks template
  // versions (`describe-stacks`), Secret references (`ssm:GetParameter`, through `withSecret`), and
  // one idle poll. Like `__scan`, ad.mjs refuses it unless the parent set AD_INTERNAL.
  entry({
    name: '__preflight',
    scope: 'internal',
    module: 'core',
    args: [],
    aws: [CFN_DESCRIBE, SSM_GET_PARAMETER, CODEPIPELINE_LIST]
  })
]);

const INDEX = new Map(OPERATIONS.map((operation) => [`${operation.scope}:${operation.name}`, operation]));

/**
 * Find an operation.
 *
 * @param {string} scope - `local`, `stage`, or `internal`
 * @param {string} name - The operation name
 * @returns {Object|null} The registry entry, or `null` when there is none
 * @example
 * findOperation('stage', 'poll').timeoutMs; // 960000
 */
export function findOperation(scope, name) {
  return INDEX.get(`${scope}:${name}`) ?? null;
}

/**
 * The operations a person or agent may call: every entry except the hidden `__scan`. The SKILL.md
 * tables and the Rule snippet are built from this list.
 *
 * @returns {Array<Object>} Public registry entries
 * @example
 * publicOperations().map((operation) => operation.name);
 */
export function publicOperations() {
  return OPERATIONS.filter((operation) => operation.scope !== 'internal');
}

/**
 * The argument lists an operation accepts, the longest first.
 *
 * @param {Object} operation - A registry entry
 * @returns {Array<ReadonlyArray<string>>} `args` followed by each of `argVariants`
 * @example
 * argumentLists(findOperation('stage', 'alarms')); // [['sha'], []]
 */
export function argumentLists(operation) {
  return [operation.args, ...operation.argVariants];
}

/**
 * Pick the argument list to validate against: the one whose length equals the number of words
 * given. With no such list, the longest (`args`) is returned, so the refusal names the first
 * missing or unexpected argument.
 *
 * @param {Object} operation - A registry entry
 * @param {number} count - The number of arguments the caller gave
 * @returns {ReadonlyArray<string>} The argument types to validate against
 * @example
 * chooseArgumentList(findOperation('stage', 'log-scan'), 3); // ['logicalId', 'time', 'patternSet']
 */
export function chooseArgumentList(operation, count) {
  return argumentLists(operation).find((list) => list.length === count) ?? operation.args;
}
