// Tests for lib/secrets.mjs (task 2.2, Requirements 4.1, 4.2, 4.3, 4.4, 4.6, and P8).
//
// Refusals are tested with a stand-in AWS layer whose `call` must never run. The read itself runs
// the real `aws.mjs` against the fake `aws` binary (tests/fakes/aws), so the argv log and the
// temporary directory can be searched for the value. Every value here is fake. No test calls AWS
// or reads a Stage file of this repository.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { createAws } from '../scripts/lib/aws.mjs';
import { PII_WITHHELD, createMask } from '../scripts/lib/mask.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import {
  SECRET_QUERY, SecretError, createSecrets, hasDeployedSegment
} from '../scripts/lib/secrets.mjs';

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

const ROOTS = ['/DEV/'];
const VALUE = 'Zk3Qm8vLw2';
const PATH = '/DEV/demoapp/mcp-api-key';
const ARN = 'arn:aws:ssm:us-east-1:111111111111:parameter/DEV/demoapp/mcp-api-key';
const projects = [];

afterEach(() => {
  jest.restoreAllMocks();
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

const refs = (path, cls = 'secret', name = 'MCP_API_KEY') => new Map([[name, { class: cls, path }]]);
const ok = (type, value = VALUE) => JSON.stringify([type, value]);

// An AWS layer that fails the test if it is called.
function neverCalled() {
  return {
    call: jest.fn(async () => {
      throw new Error('aws.call must not run');
    })
  };
}

async function expectSecretError(promise, stopText, exitCode) {
  const error = await promise.then(() => null, (caught) => caught);
  expect(error).toBeInstanceOf(SecretError);
  expect(error.stopText).toBe(stopText);
  expect(error.exitCode).toBe(exitCode);
  expect(error.message).toBe(stopText);
}

// The real AWS layer against the fake binary, for the `request` operation (the entry that declares ssm:GetParameter).
function realSecrets(project, { references = refs(PATH), mask = null } = {}) {
  const aws = createAws({
    operation: findOperation('stage', 'request'),
    profile: 'fake-test-profile',
    region: 'us-east-1',
    env: { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' }
  });
  return createSecrets({ aws, references, ssmRoots: ROOTS, getMask: () => mask });
}

function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...filesUnder(path));
    } else {
      out.push(path);
    }
  }
  return out;
}

describe('hasDeployedSegment (Requirement 4.6)', () => {
  it('matches a whole TEST or PROD segment in any letter case', () => {
    for (const path of ['/DEV/app/test/KEY', '/DEV/TEST/KEY', '/DEV/Prod/KEY', '/DEV/a/pRoD', '/test/x', '/DEV/app/PROD']) {
      expect(hasDeployedSegment(path)).toBe(true);
    }
  });

  it('does not match a segment that only contains the word', () => {
    for (const path of ['/DEV/contest/KEY', '/DEV/prod-key/KEY', '/DEV/app/test.key', '/DEV/production/KEY', '/DEV/app/KEY']) {
      expect(hasDeployedSegment(path)).toBe(false);
    }
  });
});

describe('roots and path rules, refused before any AWS call (Requirements 4.4, 4.6)', () => {
  const cases = [
    ['a path outside every root', '/OTHER/app/KEY', 'is not an allowed SSM path'],
    ['the root alone', '/DEV/', 'is not an allowed SSM path'],
    ['a root that is only a prefix of a segment', '/DEVX/app/KEY', 'is not an allowed SSM path'],
    ['a relative path', 'DEV/app/KEY', 'is not an allowed SSM path'],
    ['a `..` segment', '/DEV/app/../other/KEY', 'is not an allowed SSM path'],
    ['a `..` that leaves the root', '/DEV/../PROD/KEY', 'is not an allowed SSM path'],
    ['a space', '/DEV/app/my key', 'is not an allowed SSM path'],
    ['a shell character', '/DEV/app/$(id)', 'is not an allowed SSM path'],
    ['a wildcard', '/DEV/app/*', 'is not an allowed SSM path'],
    ['a TEST segment', '/DEV/app/test/KEY', 'path is for deployed applications'],
    ['a TEST segment in capitals', '/DEV/app/TEST/KEY', 'path is for deployed applications'],
    ['a PROD segment in mixed case', '/DEV/Prod/KEY', 'path is for deployed applications'],
    ['a PROD segment at the end', '/DEV/app/prod', 'path is for deployed applications']
  ];

  it.each(cases)('refuses %s (%s)', async (_label, path, text) => {
    const aws = neverCalled();
    const { withSecret } = createSecrets({ aws, references: refs(path), ssmRoots: ROOTS, getMask: () => null });
    const fn = jest.fn();
    await expectSecretError(withSecret('MCP_API_KEY', fn), `MCP_API_KEY ${text}`, 1);
    expect(aws.call).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();
  });

  it('refuses a name that is not a Secret of this Stage, and an invalid name, without printing the invalid one', async () => {
    const aws = neverCalled();
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => null });
    await expectSecretError(withSecret('OTHER_KEY', jest.fn()), 'OTHER_KEY is not defined', 1);
    await expectSecretError(withSecret('bad name; rm -rf /', jest.fn()), '<invalid> is not defined', 1);
    await expectSecretError(withSecret(undefined, jest.fn()), '<invalid> is not defined', 1);
    expect(aws.call).not.toHaveBeenCalled();
  });

  it('allows a path under a root whose segment only contains test or prod', async () => {
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({
      aws, references: refs('/DEV/contest/prod-key'), ssmRoots: ROOTS, getMask: () => null
    });
    await expect(withSecret('MCP_API_KEY', (value) => value)).resolves.toBe(VALUE);
    expect(aws.call).toHaveBeenCalledTimes(1);
  });

  it('refuses every path when the Manifest lists no root', async () => {
    const aws = neverCalled();
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: [], getMask: () => null });
    await expectSecretError(withSecret('MCP_API_KEY', jest.fn()), 'MCP_API_KEY is not an allowed SSM path', 1);
    expect(aws.call).not.toHaveBeenCalled();
  });

  it('P8: a path that breaks a rule is refused before any AWS call (property, 50 runs)', async () => {
    const word = fc.stringMatching(/^[a-z0-9]{1,6}$/);
    const deployed = fc.constantFrom('test', 'TEST', 'Test', 'tEsT', 'prod', 'PROD', 'Prod', 'pRoD');
    const badChar = fc.constantFrom(' ', '$', ';', '`', '|', '&', '*', '"', "'", '\\', '<', '>', '(', ')', '{', '}', '\n', '\0');
    const breaking = fc.oneof(
      fc.tuple(fc.array(word, { maxLength: 2 }), deployed, fc.array(word, { maxLength: 2 })).map(([head, segment, tail]) => ({
        path: `/DEV/${[...head, segment, ...tail, 'KEY'].join('/')}`, text: 'path is for deployed applications'
      })),
      fc.tuple(word, word).map(([a, b]) => ({ path: `/DEV/${a}/../${b}`, text: 'is not an allowed SSM path' })),
      fc.tuple(fc.stringMatching(/^[A-Z]{3,8}$/).filter((root) => root !== 'DEV'), word)
        .map(([root, a]) => ({ path: `/${root}/${a}`, text: 'is not an allowed SSM path' })),
      fc.tuple(word, badChar, word).map(([a, ch, b]) => ({ path: `/DEV/${a}${ch}${b}`, text: 'is not an allowed SSM path' }))
    );
    await fc.assert(
      fc.asyncProperty(breaking, async ({ path, text }) => {
        const aws = neverCalled();
        const { withSecret } = createSecrets({ aws, references: refs(path), ssmRoots: ROOTS, getMask: () => null });
        const error = await withSecret('MCP_API_KEY', () => 'ran').then(() => null, (caught) => caught);
        return error instanceof SecretError
          && error.exitCode === 1
          && error.stopText === `MCP_API_KEY ${text}`
          && aws.call.mock.calls.length === 0;
      }),
      fcOptions()
    );
  });

  it('P8 with the fake binary: a refused path leaves the AWS log empty', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.json', ok('SecureString'));
    const { withSecret } = realSecrets(project, { references: refs('/DEV/app/PROD/KEY') });
    await expectSecretError(withSecret('MCP_API_KEY', jest.fn()), 'MCP_API_KEY path is for deployed applications', 1);
    expect(project.awsLog()).toEqual([]);
  });
});

describe('the read (Requirements 4.1, 4.2, 4.3)', () => {
  it('reads with --with-decryption and the fixed query, and passes the value to fn', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.json', ok('SecureString'));
    const { withSecret } = realSecrets(project);
    const seen = [];
    const result = await withSecret('MCP_API_KEY', (value) => {
      seen.push(value);
      return 'fn-result';
    });
    expect(result).toBe('fn-result');
    expect(seen).toEqual([VALUE]);
    const log = project.awsLog();
    expect(log).toHaveLength(1);
    const { argv } = log[0];
    expect(argv.slice(0, 2)).toEqual(['ssm', 'get-parameter']);
    expect(argv).toEqual(expect.arrayContaining(['--name', PATH, '--with-decryption', '--query', SECRET_QUERY]));
    expect(SECRET_QUERY).toBe('Parameter.[Type,Value]');
    expect(argv).toEqual(expect.arrayContaining(['--profile', 'fake-test-profile', '--region', 'us-east-1']));
  });

  it('never puts the value in argv (fake aws log) or in any file under TMPDIR', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.json', ok('SecureString'));
    const { withSecret } = realSecrets(project);
    await withSecret('MCP_API_KEY', async () => {});
    expect(JSON.stringify(project.awsLog())).not.toContain(VALUE);
    const tmpDir = join(project.home, 'tmp');
    for (const file of filesUnder(tmpDir)) {
      expect(readFileSync(file, 'utf8')).not.toContain(VALUE);
    }
    // The fake's own counter file lives under HOME; it holds call counts, never the value.
    for (const file of filesUnder(project.home).filter((path) => !path.includes(`${tmpDir}`))) {
      expect(readFileSync(file, 'utf8')).not.toContain(VALUE);
    }
  });

  it('does not cache: every call reads the parameter again', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.1.json', ok('SecureString', 'first-value-Aa1'));
    project.writeFixture('ssm.get-parameter.2.json', ok('SecureString', 'second-value-Bb2'));
    const { withSecret } = realSecrets(project);
    await expect(withSecret('MCP_API_KEY', (value) => value)).resolves.toBe('first-value-Aa1');
    await expect(withSecret('MCP_API_KEY', (value) => value)).resolves.toBe('second-value-Bb2');
    expect(project.awsLog()).toHaveLength(2);
  });

  it('requires a SecureString: String and StringList stop with exit 3 and never call fn', async () => {
    for (const type of ['String', 'StringList', 'securestring', '']) {
      const aws = { call: jest.fn(async () => [type, VALUE]) };
      const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => null });
      const fn = jest.fn();
      await expectSecretError(withSecret('MCP_API_KEY', fn), 'secret MCP_API_KEY unavailable (not SecureString)', 3);
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('stops for a missing parameter with the AWS error code only (exit 3)', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.error', `ParameterNotFound\nParameter ${ARN} not found`);
    const { withSecret } = realSecrets(project);
    const fn = jest.fn();
    await expectSecretError(withSecret('MCP_API_KEY', fn), 'secret MCP_API_KEY unavailable (ParameterNotFound)', 3);
    expect(fn).not.toHaveBeenCalled();
  });

  it('stops for AccessDeniedException with exit 3 and holds no ARN', async () => {
    const project = makeProject();
    projects.push(project);
    project.writeFixture('ssm.get-parameter.error', `AccessDeniedException\nUser ${ARN} is not authorized`);
    const { withSecret } = realSecrets(project);
    const error = await withSecret('MCP_API_KEY', jest.fn()).then(() => null, (caught) => caught);
    expect(error).toBeInstanceOf(SecretError);
    expect(error.stopText).toBe('secret MCP_API_KEY unavailable (AccessDeniedException)');
    expect(error.exitCode).toBe(3);
    expect(error.message).not.toContain('arn:');
  });

  it('stops for a timeout, a refused call, and an unusable answer', async () => {
    const { AwsRefusedError, AwsTimeoutError } = await import('../scripts/lib/aws.mjs');
    const failing = (error) => ({
      call: jest.fn(async () => {
        throw error;
      })
    });
    const make = (aws) => createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => null }).withSecret;
    await expectSecretError(make(failing(new AwsTimeoutError('ssm', 'get-parameter')))('MCP_API_KEY', jest.fn()),
      'secret MCP_API_KEY unavailable (Timeout)', 3);
    await expectSecretError(make(failing(new AwsRefusedError('ssm', 'get-parameter')))('MCP_API_KEY', jest.fn()),
      'secret MCP_API_KEY unavailable (NotAllowed)', 3);
    for (const answer of [null, 'text', ['SecureString'], ['SecureString', 5], ['SecureString', ''], { Type: 'SecureString' }]) {
      await expectSecretError(make({ call: jest.fn(async () => answer) })('MCP_API_KEY', jest.fn()),
        'secret MCP_API_KEY unavailable (InvalidResponse)', 3);
    }
  });

  it('lets an error from fn pass through unchanged', async () => {
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => null });
    const boom = new RangeError('from fn');
    await expect(withSecret('MCP_API_KEY', () => {
      throw boom;
    })).rejects.toBe(boom);
  });
});

describe('masking while the value is held (Requirement 4.2)', () => {
  const echo = (mask, text) => mask(text);

  it('registers the value while fn runs and removes it afterwards', async () => {
    const mask = createMask();
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => mask });
    expect(mask.hasValue('MCP_API_KEY')).toBe(false);
    let during = '';
    await withSecret('MCP_API_KEY', async (value) => {
      expect(mask.hasValue('MCP_API_KEY')).toBe(true);
      during = echo(mask, `header ${value} sent`);
    });
    expect(during).toBe('header ${MCP_API_KEY} sent');
    expect(mask.hasValue('MCP_API_KEY')).toBe(false);
    expect(echo(mask, `header ${VALUE} sent`)).toBe(`header ${VALUE} sent`);
  });

  it('removes the value when fn throws', async () => {
    const mask = createMask();
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => mask });
    await expect(withSecret('MCP_API_KEY', () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(mask.hasValue('MCP_API_KEY')).toBe(false);
  });

  it('does not register a value that was refused (not SecureString, or a failed read)', async () => {
    const mask = createMask();
    const add = jest.spyOn(mask, 'addValue');
    const aws = { call: jest.fn(async () => ['String', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => mask });
    await expect(withSecret('MCP_API_KEY', jest.fn())).rejects.toBeInstanceOf(SecretError);
    expect(add).not.toHaveBeenCalled();
    expect(mask.hasValue('MCP_API_KEY')).toBe(false);
  });

  it('passes the pii option for a pii Secret: a line with the local part is withheld only while held', async () => {
    const mask = createMask();
    const email = 'jane.doe@example.org';
    const aws = { call: jest.fn(async () => ['SecureString', email]) };
    const { withSecret } = createSecrets({
      aws, references: refs('/DEV/demoapp/agent-email', 'pii', 'AGENT_TEST_EMAIL'), ssmRoots: ROOTS, getMask: () => mask
    });
    let during = '';
    await withSecret('AGENT_TEST_EMAIL', async () => {
      during = echo(mask, 'contact jane.doe about it');
    });
    expect(during).toBe(PII_WITHHELD);
    expect(echo(mask, 'contact jane.doe about it')).toBe('contact jane.doe about it');
  });

  it('does not withhold a line for a plain secret: the pii option is off', async () => {
    const mask = createMask();
    const aws = { call: jest.fn(async () => ['SecureString', 'jane.doe@example.org']) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH, 'secret'), ssmRoots: ROOTS, getMask: () => mask });
    let during = '';
    await withSecret('MCP_API_KEY', async () => {
      during = echo(mask, 'contact jane.doe about it');
    });
    expect(during).toBe('contact jane.doe about it');
  });

  it('keeps the value masked for a nested call of the same name until the outer call ends', async () => {
    const mask = createMask();
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => mask });
    await withSecret('MCP_API_KEY', async () => {
      await withSecret('MCP_API_KEY', async () => {});
      expect(mask.hasValue('MCP_API_KEY')).toBe(true);
    });
    expect(mask.hasValue('MCP_API_KEY')).toBe(false);
  });

  it('works when no masker is installed', async () => {
    const aws = { call: jest.fn(async () => ['SecureString', VALUE]) };
    const { withSecret } = createSecrets({ aws, references: refs(PATH), ssmRoots: ROOTS, getMask: () => null });
    await expect(withSecret('MCP_API_KEY', (value) => value.length)).resolves.toBe(VALUE.length);
  });
});

describe('the registry (Requirement 4.1, task 2.1 note)', () => {
  it('only a keyed request and the two hidden children declare ssm:GetParameter, and no operation lists another secret API', async () => {
    const { OPERATIONS } = await import('../scripts/lib/ops.mjs');
    const readers = OPERATIONS.filter((operation) => operation.aws.includes('ssm:GetParameter')).map((operation) => operation.name);
    // `__scan` (task 3.3, the commit gate) and `__preflight` (task 3.5, Secret references) read
    // Secrets through `withSecret` and print no value. Both are hidden and need the parent's token.
    // Task 3.8: `x` (Extensions) declares it for `ctx.withSecret`; `ctx.aws` of an Extension still
    // refuses `ssm` (tests/ext.jest.mjs).
    expect(readers).toEqual(['x', 'request', '__scan', '__preflight']);
    expect(OPERATIONS.filter((operation) => readers.includes(operation.name) && operation.scope === 'internal')
      .map((operation) => operation.name)).toEqual(['__scan', '__preflight']);
    for (const operation of OPERATIONS) {
      for (const action of operation.aws) {
        expect(action).not.toMatch(/^secretsmanager:|^ssm:(GetParametersByPath|PutParameter|DeleteParameter)$/);
      }
    }
  });
});
