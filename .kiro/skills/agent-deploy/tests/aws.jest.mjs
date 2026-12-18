// Tests for lib/aws-allow.mjs and lib/aws.mjs (task 2.1, Requirements 7.11, 7.12, 8.5, 5.4.1).
//
// Most tests inject `execFileFn` and `sleep`, so nothing spawns a process and nothing waits. The
// last group runs the real `aws.mjs` against the fake `aws` binary (tests/fakes/aws) to check the
// clean environment and the argv end to end. No test calls AWS or reads a Stage file.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import {
  EXTENSION_DENIED_SERVICES, MODULE_ACTIONS, PRECHECK_ACTION, isAllowed, isCliName, registryActionToCli
} from '../scripts/lib/aws-allow.mjs';
import {
  AwsCallError, AwsError, AwsRefusedError, AwsTimeoutError, CALL_TIMEOUT_MS, MAX_BUFFER_BYTES,
  THROTTLE_DELAYS_MS, buildCleanEnv, createAws, exitCodeForAwsCode
} from '../scripts/lib/aws.mjs';
import { OPERATIONS, findOperation } from '../scripts/lib/ops.mjs';

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

const PROFILE = 'fake-test-profile';
const REGION = 'us-east-1';
const ARN = 'arn:aws:iam::111111111111:role/acme-demoapp-test-SecretRole';
const projects = [];

afterEach(() => {
  jest.restoreAllMocks();
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

// A stand-in for execFile. Each step is `{ stdout }` or `{ error, stderr }`; the last step repeats.
function makeExec(steps) {
  const calls = [];
  const fn = (file, argv, options, callback) => {
    calls.push({ file, argv, options });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    queueMicrotask(() => callback(step.error ?? null, step.stdout ?? '', step.stderr ?? ''));
  };
  return { fn, calls };
}

const ok = (value) => ({ stdout: JSON.stringify(value) });
const awsFailure = (code, extra = `User: ${ARN} is not authorized`) => ({
  error: Object.assign(new Error(`Command failed: aws sts get-caller-identity --profile ${PROFILE}`), { code: 254 }),
  stderr: `\nAn error occurred (${code}) when calling the GetCallerIdentity operation: ${extra}\n`
});
const timeoutFailure = () => ({
  error: Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM', code: null }),
  stderr: ''
});

function makeAws(operationName, steps = [ok(null)], extra = {}) {
  const exec = makeExec(steps);
  const sleep = jest.fn(async () => {});
  const operation = operationName === null ? null : findOperation('stage', operationName);
  const aws = createAws({
    operation, profile: PROFILE, region: REGION, env: {}, execFileFn: exec.fn, sleep, ...extra
  });
  return { aws, calls: exec.calls, sleep };
}

describe('allowlist (Requirements 7.12, 8.5, G3)', () => {
  it('refuses a registry-declared-elsewhere action in module core without running aws', async () => {
    const { aws, calls } = makeAws('idle');
    // `iam:simulate-principal-policy` is in module core, but only `probe` declares it.
    await expect(aws.call('core', 'iam', 'simulate-principal-policy', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    await expect(aws.call('core', 's3', 'list-buckets', [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    // `codepipeline:list-pipeline-executions` is allowed for idle, `get-pipeline-state` is not declared.
    await expect(aws.call('core', 'codepipeline', 'get-pipeline-state', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    expect(calls).toHaveLength(0);
  });

  it('allows what the module and the registry entry both list', async () => {
    const idle = makeAws('idle');
    await idle.aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' });
    const probe = makeAws('probe');
    await probe.aws.call('core', 'iam', 'simulate-principal-policy', [], { query: 'x' });
    expect(idle.calls).toHaveLength(1);
    expect(probe.calls).toHaveLength(1);
  });

  it('module traffic: describe-stacks only (G3), nothing else, not even what core may call', async () => {
    const { aws, calls } = makeAws('request');
    await aws.call('traffic', 'cloudformation', 'describe-stacks', [], { query: 'x' });
    expect(calls).toHaveLength(1);
    for (const [service, operation] of [
      ['cloudformation', 'describe-stack-resource'], ['ssm', 'get-parameter'], ['sts', 'get-caller-identity'],
      ['cloudwatch', 'describe-alarms']
    ]) {
      await expect(aws.call('traffic', service, operation, [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    }
    // Module traffic's own list (check 1) is what refuses the cases above.
    expect(calls).toHaveLength(1);
  });

  it('module aws-read-extra: adds describe-stack-resource (G3), maps codedeploy to deploy', async () => {
    const alarm = makeAws('alarm-check');
    await alarm.aws.call('aws-read-extra', 'cloudformation', 'describe-stack-resource', [], { query: 'x' });
    await alarm.aws.call('aws-read-extra', 'cloudwatch', 'describe-alarms', [], { query: 'x' });
    await expect(alarm.aws.call('aws-read-extra', 'cloudformation', 'describe-stacks', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    // Declared by function-config, not alarm-check:
    await expect(alarm.aws.call('aws-read-extra', 'lambda', 'get-function-configuration', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    const dg = makeAws('dg-check');
    await dg.aws.call('aws-read-extra', 'deploy', 'get-deployment-group', [], { query: 'x' });
    // The registry's IAM name `codedeploy` is not a CLI service name.
    await expect(dg.aws.call('aws-read-extra', 'codedeploy', 'get-deployment-group', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    const fn = makeAws('function-config');
    await fn.aws.call('aws-read-extra', 'lambda', 'get-function-configuration', [], { query: 'x' });
    expect(alarm.calls).toHaveLength(2);
    expect(dg.calls).toHaveLength(1);
    expect(fn.calls).toHaveLength(1);
  });

  it('refuses a module name that is not a module, and a module that lacks the action', async () => {
    const { aws, calls } = makeAws('alarms');
    await expect(aws.call('local', 'cloudwatch', 'describe-alarms', [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    await expect(aws.call('__proto__', 'cloudwatch', 'describe-alarms', [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    await expect(aws.call('aws-read-extra', 'cloudformation', 'describe-stack-resources', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    expect(calls).toHaveLength(0);
  });

  it('module extensions: read verbs only, never ssm, secretsmanager, kms, iam, or sts except identity', async () => {
    const { aws, calls } = makeAws('x');
    await aws.call('extensions', 'ec2', 'describe-instances', [], { query: 'x' });
    await aws.call('extensions', 's3api', 'list-objects-v2', [], { query: 'x' });
    await aws.call('extensions', 'dynamodb', 'batch-get-item', [], { query: 'x' });
    await aws.call('extensions', 'sts', 'get-caller-identity', [], { query: 'x' });
    expect(calls).toHaveLength(4);
    const refused = [
      ['ssm', 'get-parameter'], ['ssm', 'describe-parameters'], ['secretsmanager', 'get-secret-value'],
      ['kms', 'list-keys'], ['iam', 'get-role'], ['iam', 'list-roles'], ['sts', 'assume-role'],
      ['s3api', 'put-object'], ['ec2', 'terminate-instances'], ['lambda', 'invoke'], ['ec2', 'describe-'],
      ['ec2', 'undescribe-instances']
    ];
    for (const [service, operation] of refused) {
      await expect(aws.call('extensions', service, operation, [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    }
    expect(calls).toHaveLength(4);
    // Only the registry entry `x` may use the extensions module.
    const idle = makeAws('idle');
    await expect(idle.aws.call('extensions', 'ec2', 'describe-instances', [], { query: 'x' }))
      .rejects.toBeInstanceOf(AwsRefusedError);
    expect(idle.calls).toHaveLength(0);
    expect(EXTENSION_DENIED_SERVICES).toEqual(expect.arrayContaining(['ssm', 'secretsmanager', 'kms', 'sts', 'iam']));
  });

  it('pre-check (operation null) may only ask who the profile is, under core', async () => {
    const { aws, calls } = makeAws(null, [ok('111111111111')]);
    expect(PRECHECK_ACTION).toBe('sts:get-caller-identity');
    await expect(aws.call('core', 'sts', 'get-caller-identity', [], { query: 'Account' })).resolves.toBe('111111111111');
    await expect(aws.call('core', 'cloudformation', 'describe-stacks', [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    await expect(aws.call('traffic', 'sts', 'get-caller-identity', [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    expect(calls).toHaveLength(1);
  });

  it('refuses service and operation names that are not plain words', async () => {
    const { aws, calls } = makeAws('idle');
    for (const [service, operation] of [['--profile', 'x'], ['codepipeline', '--debug'], ['code pipeline', 'x'], ['', ''], [1, 2]]) {
      await expect(aws.call('core', service, operation, [], { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    }
    expect(calls).toHaveLength(0);
    expect(isCliName('describe-stacks')).toBe(true);
    expect(isCliName('Describe')).toBe(false);
  });

  it('keeps the registry and the module lists consistent: every declared action is in its module list', () => {
    for (const operation of OPERATIONS) {
      for (const action of operation.aws) {
        const cli = registryActionToCli(action);
        // Task 2.2: `secrets.mjs` reads a Secret under the `core` list (G3 puts the bootstrap
        // pre-check and Lookups there too), so `ssm:get-parameter` is checked against `core`.
        // Task 3.3: the hidden `__scan` (module `local`, which has no AWS list) reads Lookups and
        // Secrets through the stack reader and `withSecret`, both of which call under `core`.
        const underCore = cli === 'ssm:get-parameter' || operation.scope === 'internal';
        const list = underCore ? MODULE_ACTIONS.core : MODULE_ACTIONS[operation.module];
        expect([operation.name, cli, list?.has(cli)]).toEqual([operation.name, cli, true]);
      }
    }
    // The G3 additions.
    expect(MODULE_ACTIONS.traffic.has('cloudformation:describe-stacks')).toBe(true);
    expect(MODULE_ACTIONS['aws-read-extra'].has('cloudformation:describe-stack-resource')).toBe(true);
    // Design table, spot checks.
    expect(MODULE_ACTIONS.core.has('ssm:get-parameter')).toBe(true);
    expect(MODULE_ACTIONS['aws-read-extra'].has('deploy:list-deployments')).toBe(true);
    expect(registryActionToCli('codedeploy:GetDeploymentGroup')).toBe('deploy:get-deployment-group');
    expect(registryActionToCli('codepipeline:ListPipelineExecutions')).toBe('codepipeline:list-pipeline-executions');
  });

  it('isAllowed is false for every action no module lists (property)', () => {
    const allListed = new Set(Object.values(MODULE_ACTIONS).flatMap((set) => [...set]));
    const probe = findOperation('stage', 'probe');
    fc.assert(
      fc.property(
        fc.constantFrom('core', 'traffic', 'aws-read-extra'),
        fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/),
        fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
        (moduleName, service, operation) => {
          fc.pre(!allListed.has(`${service}:${operation}`));
          return isAllowed(moduleName, service, operation, probe) === false;
        }
      ),
      fcOptions()
    );
  });
});

describe('argv, environment, and limits (Section 8)', () => {
  it('builds the argv of Section 8 and runs execFile with a clean environment', async () => {
    const exec = makeExec([ok('111111111111')]);
    const aws = createAws({
      operation: findOperation('stage', 'stack-status'),
      profile: PROFILE,
      region: REGION,
      env: {
        PATH: '/usr/bin', HOME: '/home/x', LANG: 'C.UTF-8', TMPDIR: '/tmp', AWS_CONFIG_FILE: '/c', AWS_SHARED_CREDENTIALS_FILE: '/s',
        AWS_PROFILE: 'leak', AWS_REGION: 'eu-west-1', AWS_ACCESS_KEY_ID: 'leak', MCP_API_KEY: 'leak', PREFIX: 'leak'
      },
      execFileFn: exec.fn
    });
    const result = await aws.call('core', 'cloudformation', 'describe-stacks', ['--stack-name', 'acme-demoapp-test-application'],
      { query: 'Stacks[0].StackStatus' });
    expect(result).toBe('111111111111');
    expect(exec.calls).toHaveLength(1);
    const [{ file, argv, options }] = exec.calls;
    expect(file).toBe('aws');
    expect(argv).toEqual([
      'cloudformation', 'describe-stacks', '--stack-name', 'acme-demoapp-test-application',
      '--profile', PROFILE, '--region', REGION, '--output', 'json', '--no-cli-pager', '--no-paginate',
      '--query', 'Stacks[0].StackStatus'
    ]);
    expect(options.timeout).toBe(60000);
    expect(options.timeout).toBe(CALL_TIMEOUT_MS);
    expect(options.maxBuffer).toBe(8 * 1024 * 1024);
    expect(options.maxBuffer).toBe(MAX_BUFFER_BYTES);
    expect(Object.keys(options.env).sort()).toEqual(['AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'HOME', 'LANG', 'PATH', 'TMPDIR']);
    expect(options.shell).toBeUndefined();
  });

  it('buildCleanEnv keeps only the named variables', () => {
    expect(buildCleanEnv({ PATH: 'p', AWS_PROFILE: 'x', HOME: 'h' })).toEqual({ PATH: 'p', HOME: 'h' });
    expect(buildCleanEnv({})).toEqual({});
  });

  it('parses JSON output, and treats empty output as null', async () => {
    const { aws } = makeAws('idle', [{ stdout: '{"a":[1,2]}\n' }, { stdout: '' }, { stdout: 'not json arn:aws:iam::111111111111:role/x' }]);
    const query = { query: 'x' };
    await expect(aws.call('core', 'codepipeline', 'list-pipeline-executions', [], query)).resolves.toEqual({ a: [1, 2] });
    await expect(aws.call('core', 'codepipeline', 'list-pipeline-executions', [], query)).resolves.toBeNull();
    const error = await aws.call('core', 'codepipeline', 'list-pipeline-executions', [], query).catch((e) => e);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.code).toBe('InvalidResponse');
    expect(JSON.stringify([error.message, error.stopText])).not.toContain('arn:');
  });

  it('refuses a profile or region of an unexpected shape without printing it', () => {
    const exec = makeExec([ok(null)]);
    for (const [profile, region] of [['bad profile', REGION], ['--debug', REGION], [PROFILE, 'us east'], [PROFILE, ''], [undefined, REGION]]) {
      let message = '';
      try {
        createAws({ operation: null, profile, region, execFileFn: exec.fn });
      } catch (error) {
        message = error.message;
        expect(error).toBeInstanceOf(TypeError);
      }
      expect(message).toMatch(/^(PROFILE|REGION) is not a valid/);
    }
  });
});

describe('pagination (design.md Section 8)', () => {
  const LIST = ['codepipeline', 'list-pipeline-executions'];
  const pages = (...bodies) => bodies.map((body) => ok(body));

  function collectStderr() {
    const lines = [];
    jest.spyOn(process.stderr, 'write').mockImplementation((text) => {
      lines.push(String(text));
      return true;
    });
    return lines;
  }

  it('follows the token with --starting-token and joins the pages', async () => {
    const { aws, calls } = makeAws('idle', pages(
      { Items: [1, 2], NextToken: 'tok1' }, { Items: [3], NextToken: 'tok2' }, { Items: [4], NextToken: null }
    ));
    const lines = collectStderr();
    const result = await aws.call('core', ...LIST, ['--pipeline-name', 'acme-demoapp-test-Pipeline'],
      { query: 'pipelineExecutionSummaries[].[pipelineExecutionId,status]', paginate: { maxPages: 5, pageSize: 2 } });
    expect(result).toEqual([1, 2, 3, 4]);
    expect(calls).toHaveLength(3);
    const first = calls[0].argv;
    expect(first).not.toContain('--no-paginate');
    expect(first).not.toContain('--starting-token');
    expect(first.slice(first.indexOf('--max-items'))).toEqual([
      '--max-items', '2', '--query', '{Items: pipelineExecutionSummaries[].[pipelineExecutionId,status], NextToken: NextToken}'
    ]);
    expect(calls[1].argv[calls[1].argv.indexOf('--starting-token') + 1]).toBe('tok1');
    expect(calls[2].argv[calls[2].argv.indexOf('--starting-token') + 1]).toBe('tok2');
    expect(lines.join('')).not.toContain('truncated');
  });

  it('stops at maxPages and prints WARN: truncated <n> pages', async () => {
    const { aws, calls } = makeAws('idle', pages(
      { Items: ['a'], NextToken: 'tok1' }, { Items: ['b'], NextToken: 'tok2' }, { Items: ['c'], NextToken: 'tok3' }
    ));
    const lines = collectStderr();
    const result = await aws.call('core', ...LIST, [], { query: 'x', paginate: { maxPages: 2 } });
    expect(result).toEqual(['a', 'b']);
    expect(calls).toHaveLength(2);
    expect(lines).toEqual(['WARN: truncated 2 pages\n']);
  });

  it('defaults to 10 pages', async () => {
    const { aws, calls } = makeAws('idle', pages({ Items: [0], NextToken: 'more' }));
    const lines = collectStderr();
    const result = await aws.call('core', ...LIST, [], { query: 'x', paginate: {} });
    expect(calls).toHaveLength(10);
    expect(result).toHaveLength(10);
    expect(lines).toEqual(['WARN: truncated 10 pages\n']);
  });

  it('prints no warning when the last allowed page ends the list', async () => {
    const { aws } = makeAws('idle', pages({ Items: ['a'], NextToken: 'tok1' }, { Items: ['b'] }));
    const lines = collectStderr();
    await expect(aws.call('core', ...LIST, [], { query: 'x', paginate: { maxPages: 2 } })).resolves.toEqual(['a', 'b']);
    expect(lines).toEqual([]);
  });

  it('refuses a token that could act as an option, and a page that is not an object', async () => {
    for (const bad of ['--profile', '-x', 'a b', 'x'.repeat(5000)]) {
      const { aws, calls } = makeAws('idle', pages({ Items: [1], NextToken: bad }));
      const error = await aws.call('core', ...LIST, [], { query: 'x', paginate: {} }).catch((e) => e);
      expect(error).toBeInstanceOf(AwsError);
      expect(error.code).toBe('InvalidToken');
      expect(calls).toHaveLength(1);
    }
    const { aws } = makeAws('idle', pages([1, 2]));
    const error = await aws.call('core', ...LIST, [], { query: 'x', paginate: {} }).catch((e) => e);
    expect(error.code).toBe('InvalidResponse');
  });

  it('refuses invalid paging settings before running aws', async () => {
    const { aws, calls } = makeAws('idle');
    for (const paginate of [{ maxPages: 0 }, { maxPages: 101 }, { maxPages: 1.5 }, { pageSize: 0 }, { pageSize: 'a' }]) {
      await expect(aws.call('core', ...LIST, [], { query: 'x', paginate })).rejects.toBeInstanceOf(AwsRefusedError);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('errors (design.md "Error Handling")', () => {
  it('extracts the error code, and never prints the ARN, the message, or the argv', async () => {
    const { aws } = makeAws('idle', [awsFailure('ValidationError')]);
    const error = await aws.call('core', 'codepipeline', 'list-pipeline-executions', ['--pipeline-name', 'p'], { query: 'x' })
      .catch((e) => e);
    expect(error).toBeInstanceOf(AwsError);
    expect(error).toBeInstanceOf(AwsCallError);
    expect(error.code).toBe('ValidationError');
    expect(error.stopText).toBe('aws codepipeline list-pipeline-executions: ValidationError');
    expect(error.exitCode).toBe(3);
    const everything = JSON.stringify([error.message, error.stopText, error.stack?.split('\n')[0], Object.entries(error)]);
    expect(everything).not.toContain(ARN);
    expect(everything).not.toContain('111111111111');
    expect(everything).not.toContain(PROFILE);
    expect(error.cause).toBeUndefined();
  });

  it('maps exit codes: AccessDenied and throttling 1, other codes 3', () => {
    expect(exitCodeForAwsCode('AccessDenied')).toBe(1);
    expect(exitCodeForAwsCode('AccessDeniedException')).toBe(1);
    expect(exitCodeForAwsCode('ThrottlingException')).toBe(1);
    expect(exitCodeForAwsCode('TooManyRequestsException')).toBe(1);
    expect(exitCodeForAwsCode('ValidationError')).toBe(3);
    expect(exitCodeForAwsCode('ResourceNotFoundException')).toBe(3);
    expect(new AwsError('AccessDenied', 'sts', 'get-caller-identity').exitCode).toBe(1);
  });

  it('uses Unknown when stderr has no error code, and keeps stderr out of the result', async () => {
    const { aws } = makeAws('idle', [{
      error: Object.assign(new Error('x'), { code: 255 }), stderr: `Could not connect to the endpoint URL ${ARN}`
    }]);
    const error = await aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' }).catch((e) => e);
    expect(error.code).toBe('Unknown');
    expect(error.stopText).not.toContain('arn:');
  });

  it('maps a child timeout to STOP: timeout aws <service> <operation>, exit 3', async () => {
    const { aws, sleep } = makeAws('idle', [timeoutFailure()]);
    const error = await aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' }).catch((e) => e);
    expect(error).toBeInstanceOf(AwsTimeoutError);
    expect(error.stopText).toBe('timeout aws codepipeline list-pipeline-executions');
    expect(error.exitCode).toBe(3);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('maps a missing aws binary and an oversized output to codes without text', async () => {
    const missing = makeAws('idle', [{ error: Object.assign(new Error('spawn aws ENOENT'), { code: 'ENOENT' }), stderr: '' }]);
    const e1 = await missing.aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' }).catch((e) => e);
    expect(e1.code).toBe('CommandNotFound');
    const big = makeAws('idle', [{
      error: Object.assign(new Error('maxBuffer'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true, signal: 'SIGTERM' }),
      stderr: ''
    }]);
    const e2 = await big.aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' }).catch((e) => e);
    expect(e2).toBeInstanceOf(AwsError);
    expect(e2.code).toBe('OutputTooLarge');
  });

  it('prints the refusal with the names only', () => {
    expect(new AwsRefusedError('iam', 'get-role').stopText).toBe('aws iam get-role is not allowed');
    expect(new AwsRefusedError('--profile', 'x').stopText).toBe('aws <invalid> x is not allowed');
    expect(new AwsRefusedError('iam', 'get-role').exitCode).toBe(3);
  });
});

describe('throttling retry (design.md "Error Handling")', () => {
  const run = (aws) => aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x' });

  it('retries ThrottlingException after 2 s and 5 s, then succeeds', async () => {
    const { aws, calls, sleep } = makeAws('idle', [
      awsFailure('ThrottlingException'), awsFailure('ThrottlingException'), ok({ done: true })
    ]);
    await expect(run(aws)).resolves.toEqual({ done: true });
    expect(calls).toHaveLength(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([2000, 5000]);
    expect(THROTTLE_DELAYS_MS).toEqual([2000, 5000]);
  });

  it('reports the error after two retries, with exit code 1', async () => {
    const { aws, calls, sleep } = makeAws('idle', [awsFailure('ThrottlingException')]);
    const error = await run(aws).catch((e) => e);
    expect(error.code).toBe('ThrottlingException');
    expect(error.exitCode).toBe(1);
    expect(error.stopText).toBe('aws codepipeline list-pipeline-executions: ThrottlingException');
    expect(calls).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('retries TooManyRequestsException too, and nothing else', async () => {
    const many = makeAws('idle', [awsFailure('TooManyRequestsException'), ok(1)]);
    await expect(run(many.aws)).resolves.toBe(1);
    expect(many.sleep.mock.calls.map(([ms]) => ms)).toEqual([2000]);

    for (const code of ['AccessDenied', 'ValidationError', 'RequestLimitExceeded']) {
      const other = makeAws('idle', [awsFailure(code), ok(1)]);
      await expect(run(other.aws)).rejects.toMatchObject({ code });
      expect(other.calls).toHaveLength(1);
      expect(other.sleep).not.toHaveBeenCalled();
    }
  });

  it('retries each page of a paginated call on its own', async () => {
    const { aws, calls, sleep } = makeAws('idle', [
      ok({ Items: [1], NextToken: 'tok1' }), awsFailure('ThrottlingException'), ok({ Items: [2] })
    ]);
    const result = await aws.call('core', 'codepipeline', 'list-pipeline-executions', [], { query: 'x', paginate: {} });
    expect(result).toEqual([1, 2]);
    expect(calls).toHaveLength(3);
    expect(calls[2].argv).toContain('tok1');
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

describe('no query interpolation (Requirement 7.11)', () => {
  it('puts parameter values in their own argv items and leaves --query as written', async () => {
    const { aws, calls } = makeAws('exec-for-sha');
    const hostile = "x'] | [?`$(touch /tmp/ad-marker)`; \"y\" && Stacks[0]";
    await aws.call('core', 'codepipeline', 'list-pipeline-executions', ['--pipeline-name', hostile],
      { query: 'pipelineExecutionSummaries[:20].[pipelineExecutionId,status]' });
    const { argv } = calls[0];
    expect(argv[argv.indexOf('--query') + 1]).toBe('pipelineExecutionSummaries[:20].[pipelineExecutionId,status]');
    expect(argv.filter((item) => item.includes('touch'))).toEqual([hostile]);
    expect(argv.indexOf('--pipeline-name') + 1).toBe(argv.indexOf(hostile));
  });

  it('keeps any parameter text out of --query for every paginated and single call (property)', async () => {
    const fixed = 'Stacks[0].Outputs';
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 40 }).filter((s) => !s.includes('\0') && !s.startsWith('--')), async (value) => {
        const { aws, calls } = makeAws('stack-status', [ok(null), ok({ Items: [] })]);
        await aws.call('core', 'cloudformation', 'describe-stacks', ['--stack-name', value], { query: fixed });
        await aws.call('core', 'cloudformation', 'describe-stacks', ['--stack-name', value], { query: fixed, paginate: {} });
        const queries = calls.map(({ argv }) => argv[argv.indexOf('--query') + 1]);
        const values = calls.map(({ argv }) => argv[argv.indexOf('--stack-name') + 1]);
        return queries[0] === fixed && queries[1] === `{Items: ${fixed}, NextToken: NextToken}`
          && values.every((item) => item === value) && calls.every(({ argv }) => argv.filter((a) => a === '--query').length === 1);
      }),
      fcOptions()
    );
  });

  it('refuses a missing, empty, or non-string query, and a query with a newline', async () => {
    const { aws, calls } = makeAws('stack-status');
    for (const options of [undefined, {}, { query: '' }, { query: 5 }, { query: 'a\nb' }, { query: ['x'] }]) {
      await expect(aws.call('core', 'cloudformation', 'describe-stacks', [], options)).rejects.toBeInstanceOf(AwsRefusedError);
    }
    expect(calls).toHaveLength(0);
  });

  it('refuses a parameter that sets a global option the kit owns, or is not a string', async () => {
    const { aws, calls } = makeAws('stack-status');
    for (const params of [
      ['--profile', 'other'], ['--profile=other'], ['--region', 'eu-west-1'], ['--endpoint-url', 'https://x.invalid'],
      ['--query', 'x'], ['--output', 'text'], ['--no-paginate'], ['--starting-token', 't'], ['--debug'],
      [1], [null], ['ok\0bad'], 'not-an-array'
    ]) {
      await expect(aws.call('core', 'cloudformation', 'describe-stacks', params, { query: 'x' })).rejects.toBeInstanceOf(AwsRefusedError);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('with the fake aws binary', () => {
  function realAws(project, operationName, settings = {}) {
    return createAws({
      operation: operationName === null ? null : findOperation('stage', operationName),
      profile: PROFILE,
      region: REGION,
      // The parent environment is dirty on purpose: none of the extra names may reach the child.
      env: {
        PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: project.home, LANG: 'C.UTF-8',
        AWS_PROFILE: 'leak', AWS_REGION: 'eu-west-1', MCP_API_KEY: 'leak', PREFIX: 'leak', AD_INTERNAL: 'leak'
      },
      sleep: async () => {},
      ...settings
    });
  }

  it('runs the real execFile with the clean environment and the Section 8 argv', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('sts.get-caller-identity.json', '"111111111111"');
    const aws = realAws(project, null);
    await expect(aws.call('core', 'sts', 'get-caller-identity', [], { query: 'Account' })).resolves.toBe('111111111111');
    const [entry] = project.awsLog();
    expect(entry.argv).toEqual([
      'sts', 'get-caller-identity', '--profile', PROFILE, '--region', REGION, '--output', 'json', '--no-cli-pager',
      '--no-paginate', '--query', 'Account'
    ]);
    // The fake logs environment names only. Only the kept names (and the ones `node` adds itself) appear.
    for (const name of ['AWS_PROFILE', 'AWS_REGION', 'MCP_API_KEY', 'PREFIX', 'AD_INTERNAL']) {
      expect(entry.env).not.toContain(name);
    }
    expect(entry.env).toEqual(expect.arrayContaining(['HOME', 'PATH']));
  });

  it('paginates against numbered fixtures', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('codepipeline.list-pipeline-executions.1.json', JSON.stringify({ Items: ['e1', 'e2'], NextToken: 'abc123' }));
    project.writeFixture('codepipeline.list-pipeline-executions.2.json', JSON.stringify({ Items: ['e3'], NextToken: null }));
    const aws = realAws(project, 'idle');
    await expect(aws.call('core', 'codepipeline', 'list-pipeline-executions', ['--pipeline-name', 'acme-demoapp-test-Pipeline'],
      { query: 'pipelineExecutionSummaries[].pipelineExecutionId', paginate: { pageSize: 2 } })).resolves.toEqual(['e1', 'e2', 'e3']);
    const log = project.awsLog();
    expect(log).toHaveLength(2);
    expect(log[1].argv).toEqual(expect.arrayContaining(['--starting-token', 'abc123']));
  });

  it('throws AwsError with the code only when the fake fails with an ARN in stderr', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('cloudformation.describe-stacks.error', `AccessDenied\nUser: ${ARN} is not authorized`);
    const aws = realAws(project, 'stack-status');
    const error = await aws.call('core', 'cloudformation', 'describe-stacks', ['--stack-name', 'acme-demoapp-test-application'],
      { query: 'Stacks[0].StackStatus' }).catch((e) => e);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.code).toBe('AccessDenied');
    expect(error.exitCode).toBe(1);
    expect(JSON.stringify([error.message, error.stopText, Object.entries(error)])).not.toContain('arn:');
    expect(project.awsLog()).toHaveLength(1);
  });

  it('retries a throttled fake call once the fixture changes (numbered fixtures)', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('sts.get-caller-identity.1.error', 'ThrottlingException\nslow down');
    project.writeFixture('sts.get-caller-identity.json', '"111111111111"');
    const sleep = jest.fn(async () => {});
    const aws = realAws(project, null, { sleep });
    await expect(aws.call('core', 'sts', 'get-caller-identity', [], { query: 'Account' })).resolves.toBe('111111111111');
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(project.awsLog()).toHaveLength(2);
  });
});
