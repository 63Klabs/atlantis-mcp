// The AWS allowlist of the agent-deploy kit (design.md Section 8, Requirements 7.12 and 8.5, G3).
//
// An AWS call is allowed only when BOTH checks pass:
//   1. the module the caller names lists `<service>:<operation>` (the table below, or the
//      pattern rule for `extensions`), and
//   2. the registry entry of the calling operation (lib/ops.mjs `aws`) declares the same action.
// The registry writes actions as `service:PascalCaseOperation` (the IAM form). The CLI form used
// here is `service:kebab-case-operation`, and CodeDeploy's CLI service name is `deploy`.
//
// G3 additions to the design's table: `traffic` allows `cloudformation:describe-stacks`, and
// `aws-read-extra` allows `cloudformation:describe-stack-resource`. The bootstrap pre-check
// (`sts:get-caller-identity`) and Lookups run under the `core` list.

/** The pre-check action `ad.mjs` makes for every Stage operation (Requirement 5.2). */
export const PRECHECK_ACTION = 'sts:get-caller-identity';

const CORE_ACTIONS = [
  'sts:get-caller-identity',
  'ssm:get-parameter',
  'codepipeline:list-pipeline-executions',
  'codepipeline:get-pipeline-execution',
  'codepipeline:get-pipeline-state',
  'codepipeline:list-action-executions',
  'codebuild:batch-get-builds',
  'codebuild:batch-get-projects',
  'logs:filter-log-events',
  'logs:describe-log-streams',
  'logs:describe-log-groups',
  'cloudformation:describe-stacks',
  'cloudformation:describe-stack-resource',
  'cloudformation:describe-stack-resources',
  'cloudformation:describe-stack-events',
  // `iam:simulate-principal-policy` is for `probe` only and `cloudwatch:describe-alarms` for
  // `alarms` only. The registry entry of the calling operation enforces that (check 2).
  'iam:simulate-principal-policy',
  'cloudwatch:describe-alarms'
];

const AWS_READ_EXTRA_ACTIONS = [
  'cloudwatch:describe-alarms',
  'cloudwatch:describe-alarm-history',
  'cloudwatch:get-metric-statistics',
  'deploy:get-deployment-group',
  'deploy:list-deployments',
  'deploy:get-deployment',
  'lambda:get-function-configuration',
  // G3: every `aws-read-extra` operation resolves a logical ID.
  'cloudformation:describe-stack-resource'
];

// G3: `request` reads the network stack's outputs and parameters. HTTP is its only other traffic.
const TRAFFIC_ACTIONS = ['cloudformation:describe-stacks'];

/**
 * The fixed lists, by module name. `extensions` is not here: it is a pattern rule.
 *
 * @type {Readonly<Object.<string, ReadonlySet<string>>>}
 */
export const MODULE_ACTIONS = Object.freeze({
  core: new Set(CORE_ACTIONS),
  'aws-read-extra': new Set(AWS_READ_EXTRA_ACTIONS),
  traffic: new Set(TRAFFIC_ACTIONS)
});

/** Operation-name prefixes an Extension may call (read-only verbs). */
export const EXTENSION_VERB_PATTERN = /^(?:describe-|get-|list-|filter-|batch-get-)[a-z0-9][a-z0-9-]*$/;

/** Services an Extension may never call (`sts:get-caller-identity` is the one exception). */
export const EXTENSION_DENIED_SERVICES = Object.freeze(['ssm', 'secretsmanager', 'kms', 'sts', 'iam']);

/** Registry action prefixes whose AWS CLI service name differs from the IAM prefix. */
const CLI_SERVICE_NAMES = Object.freeze({ codedeploy: 'deploy' });

const NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * Check that a CLI service or operation name is plain lower-case words. `aws.mjs` calls this
 * before it builds an argv, so a name never carries a flag or a path.
 *
 * @param {*} name - The candidate
 * @returns {boolean} `true` when it is `^[a-z][a-z0-9-]{0,63}$`
 * @example
 * isCliName('describe-stacks'); // true
 * isCliName('--profile'); // false
 */
export function isCliName(name) {
  return typeof name === 'string' && NAME_PATTERN.test(name);
}

/**
 * Convert a registry action (`codedeploy:GetDeploymentGroup`) to the CLI form
 * (`deploy:get-deployment-group`).
 *
 * @param {string} action - `service:PascalCaseOperation`
 * @returns {string} `service:kebab-case-operation`
 * @example
 * registryActionToCli('codepipeline:ListPipelineExecutions'); // 'codepipeline:list-pipeline-executions'
 */
export function registryActionToCli(action) {
  const [service, operation] = action.split(':');
  const kebab = operation.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  return `${CLI_SERVICE_NAMES[service] ?? service}:${kebab}`;
}

function extensionAllows(service, operation) {
  if (service === 'sts') {
    return operation === 'get-caller-identity';
  }
  return !EXTENSION_DENIED_SERVICES.includes(service) && EXTENSION_VERB_PATTERN.test(operation);
}

/**
 * Decide whether a call is allowed. Both the module list and the calling operation's registry
 * entry must allow it (Requirements 7.12, 8.5, 5.4.1).
 *
 * - `operation` is `null` for the bootstrap pre-check: only `sts:get-caller-identity` under `core`.
 * - Module `extensions` is allowed only for the registry entry named `x`, and then the pattern
 *   rule decides, because an Extension declares no registry action.
 *
 * @param {string} moduleName - `core`, `aws-read-extra`, `traffic`, or `extensions`
 * @param {string} service - AWS CLI service name, for example `cloudformation`
 * @param {string} operationName - AWS CLI operation name, for example `describe-stacks`
 * @param {(Object|null)} operation - The registry entry of the calling operation, or `null` for the pre-check
 * @returns {boolean} `true` when the call is allowed
 * @example
 * isAllowed('core', 'sts', 'get-caller-identity', null); // true
 * isAllowed('traffic', 'ssm', 'get-parameter', requestEntry); // false
 */
export function isAllowed(moduleName, service, operationName, operation) {
  if (!isCliName(service) || !isCliName(operationName)) {
    return false;
  }
  const action = `${service}:${operationName}`;
  if (operation === null) {
    // >! The pre-check may do one thing: ask who the profile is.
    return moduleName === 'core' && action === PRECHECK_ACTION;
  }
  if (moduleName === 'extensions') {
    return operation.name === 'x' && extensionAllows(service, operationName);
  }
  const moduleList = Object.hasOwn(MODULE_ACTIONS, moduleName) ? MODULE_ACTIONS[moduleName] : undefined;
  if (moduleList === undefined || !moduleList.has(action)) {
    return false;
  }
  // >! Check 2: the operation must declare the action itself, so `idle` cannot call
  // >! `iam:simulate-principal-policy` merely because module `core` may.
  return operation.aws.some((declared) => registryActionToCli(declared) === action);
}
