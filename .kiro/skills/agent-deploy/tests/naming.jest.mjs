// Tests for naming/atlantis.json and lib/naming.mjs (task 1.5, Requirements 6.1, 6.2, 6.3, 6.4,
// 6.6) and property P6, and for the `names` operation and the template-version read (task 2.6,
// Requirements 6.5 and 6.7).
//
// P6 here checks each Derived name against a small model of the masker built from the module's
// own Expression map. The same property runs against the real masker (lib/mask.mjs) in
// mask.jest.mjs, which completes P6 (task 1.6, see VERIFICATION.md).
//
// The first part calls no AWS: the stack reader is a jest function that answers from memory. The
// `names` part (the last `describe` blocks) runs the real AWS layer against the fake `aws` binary
// (tests/fakes/aws), which answers from fixture files and ignores `--query`, so a fixture holds
// the text the query would return. It makes no call to AWS and reads no Stage file of this
// repository.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAKES_DIR, makeProject } from './helpers/project.mjs';
import { AwsError, createAws } from '../scripts/lib/aws.mjs';
import {
  NAMING_TABLE_PATH, Naming, OVERRIDE_TARGETS, STACK_READER_QUERY, UnknownTemplateError, compareTemplateVersion,
  createNaming, createStackReader, findTemplateVersion, loadNamingTable, reduceToHost, resolveTemplate,
  resolveTemplates, skippedLine, substitute, toExpression
} from '../scripts/lib/naming.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { run } from '../scripts/modules/core.mjs';

const TABLE = loadNamingTable();
const SECTION_22 = JSON.parse(readFileSync(new URL('./fixtures/section22-manifest.json', import.meta.url), 'utf8'));
const IDS = { P: 'acme', J: 'mcpapp', S: 'test', R: 'us-east-1', A: '111111111111' };
const ALL_TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

function stackReader(stacks) {
  return jest.fn(async (kind) => (Object.hasOwn(stacks, kind) ? stacks[kind] : null));
}

function build(overrides = {}) {
  return createNaming({
    table: TABLE,
    templates: ALL_TEMPLATES,
    names: SECTION_22.names,
    endpoints: SECTION_22.endpoints,
    ids: IDS,
    ...overrides
  });
}

const NETWORK_STACK = {
  Outputs: [
    { OutputKey: 'CloudFrontDomain', OutputValue: 'd111111abcdef8.cloudfront.net' },
    { OutputKey: 'CloudFrontDistributionId', OutputValue: 'E2EXAMPLE1234' },
    { OutputKey: 'CustomURLForApi', OutputValue: 'https://api.example.org/base/path' }
  ]
};

const PIPELINE_VALUES = {
  pipeline: 'acme-mcpapp-test-Pipeline',
  pipelineArn: 'arn:aws:codepipeline:us-east-1:111111111111:acme-mcpapp-test-Pipeline',
  buildProject: 'acme-mcpapp-test-Build',
  postDeployProject: 'acme-mcpapp-test-PostDeploy',
  buildLogGroup: '/aws/codebuild/acme-mcpapp-test-Build',
  postDeployLogGroup: '/aws/codebuild/acme-mcpapp-test-PostDeploy',
  applicationStack: 'acme-mcpapp-test-application',
  pipelineStack: 'acme-mcpapp-test-pipeline'
};

const PIPELINE_EXPRESSIONS = {
  pipeline: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline',
  pipelineArn: 'arn:aws:codepipeline:${REGION}:${ACCOUNT_ID}:${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline',
  buildProject: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build',
  postDeployProject: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy',
  buildLogGroup: '/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build',
  postDeployLogGroup: '/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy',
  applicationStack: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application',
  pipelineStack: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-pipeline'
};

describe('naming table (naming/atlantis.json)', () => {
  it('holds the templates of design.md Section 7 and the owner-approved storage-s3-oac-for-cloudfront@0.2', () => {
    expect(Object.keys(TABLE)).toEqual([
      'pipeline@2', 'pipeline-github@2', 'network@0.2', 'storage-s3-artifacts@2', 'storage-s3-oac-for-cloudfront@0.2'
    ]);
    expect(NAMING_TABLE_PATH.endsWith('scripts/naming/atlantis.json')).toBe(true);
  });

  it('keeps each pattern as written in the design', () => {
    expect(TABLE['pipeline@2'].names.pipeline).toBe('${P}-${J}-${S}-Pipeline');
    expect(TABLE['pipeline@2'].ssmAppHierarchy).toBe('${ParameterStoreHierarchy}${DeployEnvironment}/${P}-${J}-${S}/');
    expect(TABLE['pipeline@2'].sources).toEqual(['codecommit', 's3']);
    expect(TABLE['pipeline-github@2']).toEqual({ sources: ['github'], inherits: 'pipeline@2' });
    expect(TABLE['network@0.2'].names).toEqual({ networkStack: '${P}-${J}-${S}-network' });
    expect(TABLE['storage-s3-artifacts@2'].names).toEqual({ storageStack: '${P}-${J}-storage' });
    expect(TABLE['storage-s3-oac-for-cloudfront@0.2'].names).toEqual({ storageStack: '${P}-${J}-storage' });
  });

  it('is frozen after loading', () => {
    expect(Object.isFrozen(TABLE)).toBe(true);
    expect(Object.isFrozen(TABLE['pipeline@2'].names)).toBe(true);
  });
});

describe('derived names for each template variant', () => {
  it('pipeline@2: every entry of Requirement 6.1', () => {
    const naming = build({ templates: { pipeline: 'pipeline@2' }, names: {} });
    expect(naming.entries.map((entry) => entry.name)).toEqual(Object.keys(PIPELINE_VALUES));
    for (const [name, value] of Object.entries(PIPELINE_VALUES)) {
      expect(naming.value(name)).toBe(value);
      expect(naming.expression(name)).toBe(PIPELINE_EXPRESSIONS[name]);
    }
  });

  it('pipeline-github@2 inherits every pipeline@2 entry', () => {
    const github = build({ templates: { pipeline: 'pipeline-github@2' }, names: {} });
    const codecommit = build({ templates: { pipeline: 'pipeline@2' }, names: {} });
    expect(github.entries).toEqual(codecommit.entries.map((entry) => ({ ...entry, template: 'pipeline-github@2' })));
    expect(resolveTemplate(TABLE, 'pipeline-github@2').sources).toEqual(['github']);
    expect(resolveTemplate(TABLE, 'pipeline-github@2').ssmAppHierarchy).toBe(TABLE['pipeline@2'].ssmAppHierarchy);
  });

  it('network@0.2: the network stack and its three Lookups', () => {
    const naming = build({ templates: { pipeline: 'pipeline@2', network: 'network@0.2' }, names: {} });
    expect(naming.value('networkStack')).toBe('acme-mcpapp-test-network');
    expect(naming.expression('networkStack')).toBe('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-network');
    expect(naming.lookupNames()).toEqual(['cloudfrontDomain', 'cloudfrontDistributionId', 'customApiUrl']);
  });

  it('storage-s3-artifacts@2: the storage stack has no StageId', () => {
    const naming = build({ templates: { pipeline: 'pipeline@2', storage: 'storage-s3-artifacts@2' }, names: {} });
    expect(naming.value('storageStack')).toBe('acme-mcpapp-storage');
    expect(naming.expression('storageStack')).toBe('${PREFIX}-${PROJECT_ID}-storage');
  });

  it('storage-s3-oac-for-cloudfront@0.2: the same storage stack name, no StageId', () => {
    const naming = build({ templates: { pipeline: 'pipeline@2', storage: 'storage-s3-oac-for-cloudfront@0.2' }, names: {} });
    expect(naming.value('storageStack')).toBe('acme-mcpapp-storage');
    expect(naming.expression('storageStack')).toBe('${PREFIX}-${PROJECT_ID}-storage');
    expect(naming.entries.find((entry) => entry.name === 'storageStack').template).toBe('storage-s3-oac-for-cloudfront@0.2');
    expect(naming.lookupNames()).toEqual([]);
  });
  it('a template the Manifest does not name adds no names or Lookups', () => {
    const naming = build({ templates: { pipeline: 'pipeline@2' }, names: {} });
    expect(naming.has('networkStack')).toBe(false);
    expect(naming.has('storageStack')).toBe(false);
    expect(naming.lookupNames()).toEqual([]);
  });

  it('refuses a name that does not exist', () => {
    const naming = build();
    expect(() => naming.value('nope')).toThrow(RangeError);
    expect(() => naming.expression('__proto__')).toThrow(RangeError);
  });
});

describe('Manifest names (Requirement 6.4)', () => {
  it('maps ${PREFIX}, ${PROJECT_ID}, and ${STAGE_ID} to P, J, and S and keeps the pattern as its Expression', () => {
    const naming = build();
    expect(naming.value('readFunction')).toBe('acme-mcpapp-test-ReadFunction');
    expect(naming.expression('readFunction')).toBe('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction');
    expect(naming.value('usersTable')).toBe('acme-mcpapp-test-Users');
    for (const [name, pattern] of Object.entries(SECTION_22.names)) {
      expect(naming.expression(name)).toBe(pattern);
      expect(naming.entries.find((entry) => entry.name === name).source).toBe('manifest');
    }
  });

  it('lists the templates names first, then the Manifest names in Manifest order', () => {
    const names = build().entries.map((entry) => entry.name);
    expect(names.slice(0, 10)).toEqual([...Object.keys(PIPELINE_VALUES), 'networkStack', 'storageStack']);
    expect(names.slice(10)).toEqual(Object.keys(SECTION_22.names));
  });

  it('refuses a pattern with a placeholder other than the three', () => {
    expect(() => build({ names: { bad: '${REGION}-x' } })).toThrow(RangeError);
    expect(() => build({ names: { bad: '${P}-x' } })).toThrow(RangeError);
  });

  it('refuses a Manifest name that repeats a table name', () => {
    expect(() => build({ names: { pipeline: '${PREFIX}-x' } })).toThrow('duplicate derived name pipeline');
  });
});

describe('substitute, toExpression, and identifiers', () => {
  it('substitute builds text and refuses an unknown placeholder', () => {
    expect(substitute('${P}-${J}', { P: 'a', J: 'b' })).toBe('a-b');
    expect(() => substitute('${X}', { P: 'a' })).toThrow('unknown placeholder X');
    expect(substitute('no placeholder', {})).toBe('no placeholder');
    expect(() => substitute('${bad-key}', { P: 'a' })).toThrow('malformed placeholder');
    expect(() => substitute('${P', { P: 'a' })).toThrow('malformed placeholder');
  });

  it('substitute does not read `$&` or `$1` in a value as a replacement pattern', () => {
    expect(substitute('${P}', { P: '$&$1' })).toBe('$&$1');
  });

  it('toExpression renames table letters and leaves other placeholders', () => {
    expect(toExpression('${P}-${J}-${S}-${R}-${A}')).toBe('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-${REGION}-${ACCOUNT_ID}');
    expect(toExpression('${ParameterStoreHierarchy}${DeployEnvironment}')).toBe('${ParameterStoreHierarchy}${DeployEnvironment}');
    expect(toExpression('${PREFIX}-x')).toBe('${PREFIX}-x');
  });

  it('refuses a malformed identifier without printing it', () => {
    for (const bad of [{ P: '' }, { J: 'a b' }, { S: '${x}' }, { R: 'useast1' }, { A: '12345' }, { A: undefined }]) {
      let message = '';
      try {
        build({ ids: { ...IDS, ...bad } });
      } catch (error) {
        message = error.message;
      }
      expect(message).toMatch(/^invalid identifier [PJSRA]$/);
    }
  });
});

describe('unknown template (Requirement 6.6)', () => {
  it('prints the text of `STOP: unknown template <name>@<major>`', () => {
    expect(() => resolveTemplate(TABLE, 'pipeline@3')).toThrow(UnknownTemplateError);
    expect(() => resolveTemplate(TABLE, 'pipeline@3')).toThrow('unknown template pipeline@3');
    expect(() => build({ templates: { pipeline: 'pipeline@2', network: 'network@0.9' } })).toThrow('unknown template network@0.9');
  });
  it('still prints the stop for an unknown storage reference, including a known name with another version', () => {
    expect(() => build({ templates: { pipeline: 'pipeline@2', storage: 'storage-s3-oac-for-cloudfront@0.3' } }))
      .toThrow('unknown template storage-s3-oac-for-cloudfront@0.3');
    expect(() => build({ templates: { pipeline: 'pipeline@2', storage: 'storage-s3-oac-for-cloudfront@2' } }))
      .toThrow('unknown template storage-s3-oac-for-cloudfront@2');
    expect(() => build({ templates: { pipeline: 'pipeline@2', storage: 'storage-other@0.2' } }))
      .toThrow('unknown template storage-other@0.2');
  });

  it('does not echo a reference that is not shaped like a template', () => {
    expect(() => resolveTemplate(TABLE, 'a b; rm')).toThrow('unknown template <invalid>');
    expect(() => resolveTemplate(TABLE, '__proto__')).toThrow('unknown template <invalid>');
    expect(() => resolveTemplate(TABLE, undefined)).toThrow('unknown template <invalid>');
  });

  it('stops an inherits loop', () => {
    const loop = { 'a@1': { inherits: 'b@1' }, 'b@1': { inherits: 'a@1' } };
    expect(() => resolveTemplate(loop, 'a@1')).toThrow(UnknownTemplateError);
  });

  it('resolveTemplates reads only the slots the Manifest holds', () => {
    expect(Object.keys(resolveTemplates(TABLE, { pipeline: 'pipeline@2', network: 'network@0.2' }))).toEqual(['pipeline', 'network']);
  });
});

describe('Lookups', () => {
  it('runs no call until a Lookup is asked for', () => {
    const describeStack = stackReader({ network: NETWORK_STACK });
    build({ describeStack });
    expect(describeStack).not.toHaveBeenCalled();
  });

  it('reads the three fixed entries from the network outputs', async () => {
    const naming = build({ describeStack: stackReader({ network: NETWORK_STACK }) });
    expect(await naming.lookup('cloudfrontDomain')).toEqual({ name: 'cloudfrontDomain', found: true, value: 'd111111abcdef8.cloudfront.net' });
    expect((await naming.lookup('cloudfrontDistributionId')).value).toBe('E2EXAMPLE1234');
    expect((await naming.lookup('customApiUrl')).value).toBe('https://api.example.org/base/path');
  });

  it('describes each stack kind once per process, with the derived stack name', async () => {
    const describeStack = stackReader({ network: NETWORK_STACK, pipeline: { Parameters: [] } });
    const naming = build({ describeStack });
    await Promise.all([naming.lookup('cloudfrontDomain'), naming.lookup('customApiUrl')]);
    await naming.lookup('cloudfrontDistributionId');
    await naming.endpoint('mcp');
    expect(describeStack).toHaveBeenCalledTimes(1);
    expect(describeStack).toHaveBeenCalledWith('network', 'acme-mcpapp-test-network');
    await naming.ssmAppHierarchy();
    await naming.ssmAppHierarchy();
    expect(describeStack).toHaveBeenCalledTimes(2);
    expect(describeStack).toHaveBeenCalledWith('pipeline', 'acme-mcpapp-test-pipeline');
  });

  it('prints `SKIPPED (no output): <name>` for an absent output', async () => {
    const stack = { Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd1.cloudfront.net' }] };
    const naming = build({ describeStack: stackReader({ network: stack }) });
    expect(await naming.lookup('customApiUrl')).toEqual({ name: 'customApiUrl', found: false, line: 'SKIPPED (no output): customApiUrl' });
    expect(skippedLine('customApiUrl')).toBe('SKIPPED (no output): customApiUrl');
  });

  it('treats a missing stack, a missing reader, an empty value, and a bad value as absent', async () => {
    expect((await build({ describeStack: stackReader({}) }).lookup('cloudfrontDomain')).found).toBe(false);
    expect((await build().lookup('cloudfrontDomain')).found).toBe(false);
    for (const OutputValue of ['', 'two words', 'x'.repeat(3000), undefined, 5]) {
      const stack = { Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue }] };
      expect((await build({ describeStack: stackReader({ network: stack }) }).lookup('cloudfrontDomain')).found).toBe(false);
    }
  });

  it('lets an error from the reader reach the caller, once per kind', async () => {
    const describeStack = jest.fn(async () => {
      throw new Error('AccessDenied');
    });
    const naming = build({ describeStack });
    await expect(naming.lookup('cloudfrontDomain')).rejects.toThrow('AccessDenied');
    expect(describeStack).toHaveBeenCalledTimes(1);
  });

  it('refuses a Lookup no template defines', async () => {
    const naming = build({ templates: { pipeline: 'pipeline@2' } });
    await expect(naming.lookup('cloudfrontDomain')).rejects.toThrow(RangeError);
    await expect(naming.lookup('__proto__')).rejects.toThrow(RangeError);
  });

  it('exposes the Expression of a Lookup value and an endpoint', () => {
    const naming = build();
    expect(naming.lookupExpression('cloudfrontDomain')).toBe('${CLOUDFRONT_DOMAIN}');
    expect(naming.lookupExpression('cloudfrontDistributionId')).toBe('${CLOUDFRONT_DISTRIBUTION_ID}');
    expect(naming.lookupExpression('customApiUrl')).toBe('${CUSTOM_API_URL}');
    expect(naming.endpointExpression('mcp')).toBe('${MCP_ENDPOINT}');
  });
});

describe('endpoint resolution', () => {
  it('uses the first source that yields a host, in source order, and reduces customApiUrl to its host', async () => {
    const naming = build({ describeStack: stackReader({ network: NETWORK_STACK }) });
    expect(await naming.endpoint('mcp')).toEqual({
      name: 'mcp', found: true, source: 'customApiUrl', host: 'api.example.org', url: 'https://api.example.org/mcp/v1'
    });
  });

  it('falls to the next source when the first output is absent', async () => {
    const stack = { Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd111111abcdef8.cloudfront.net' }] };
    const naming = build({ describeStack: stackReader({ network: stack }) });
    expect(await naming.endpoint('mcp')).toMatchObject({ found: true, source: 'cloudfrontDomain', url: 'https://d111111abcdef8.cloudfront.net/mcp/v1' });
  });

  it('follows the order the Manifest gives', async () => {
    const endpoints = { mcp: { sources: ['cloudfrontDomain', 'customApiUrl'], path: '/mcp/v1' } };
    const naming = build({ endpoints, describeStack: stackReader({ network: NETWORK_STACK }) });
    expect(await naming.endpoint('mcp')).toMatchObject({ source: 'cloudfrontDomain', host: 'd111111abcdef8.cloudfront.net' });
  });

  it('falls through a value that is not a host', async () => {
    const stack = {
      Outputs: [
        { OutputKey: 'CustomURLForApi', OutputValue: 'ftp://files.example.org/x' },
        { OutputKey: 'CloudFrontDomain', OutputValue: 'd1.cloudfront.net' }
      ]
    };
    const naming = build({ describeStack: stackReader({ network: stack }) });
    expect(await naming.endpoint('mcp')).toMatchObject({ found: true, source: 'cloudfrontDomain' });
  });

  it('prints a SKIPPED line for each source when none yields a host', async () => {
    const naming = build({ describeStack: stackReader({ network: { Outputs: [] } }) });
    expect(await naming.endpoint('mcp')).toEqual({
      name: 'mcp',
      found: false,
      lines: ['SKIPPED (no output): customApiUrl', 'SKIPPED (no output): cloudfrontDomain']
    });
  });

  it('builds `https://<host>` alone when the endpoint has no path', async () => {
    const naming = build({
      endpoints: { plain: { sources: ['cloudfrontDomain'] } },
      describeStack: stackReader({ network: NETWORK_STACK })
    });
    expect((await naming.endpoint('plain')).url).toBe('https://d111111abcdef8.cloudfront.net');
  });

  it('refuses an endpoint or a source that is not defined', async () => {
    const naming = build({ describeStack: stackReader({ network: NETWORK_STACK }) });
    await expect(naming.endpoint('other')).rejects.toThrow(RangeError);
    await expect(naming.endpoint('__proto__')).rejects.toThrow(RangeError);
    const bad = build({ endpoints: { mcp: { sources: ['nope'] } } });
    await expect(bad.endpoint('mcp')).rejects.toThrow(RangeError);
  });

  it('reduceToHost keeps a host and a port and refuses everything else', () => {
    expect(reduceToHost('https://api.example.org/a/b?c=d#e')).toBe('api.example.org');
    expect(reduceToHost('HTTP://Api.Example.org:8443/x')).toBe('Api.Example.org:8443');
    expect(reduceToHost('d1.cloudfront.net')).toBe('d1.cloudfront.net');
    for (const bad of ['', 'https://', 'https://user:pw@host.example.org', 'ftp://host.example.org', '-bad.example.org',
      'host.example.org:99999999', 'two words', null, 5]) {
      expect(reduceToHost(bad)).toBeNull();
    }
  });
});

describe('SSM application hierarchy (Requirement 6.2)', () => {
  const pipelineStack = {
    Parameters: [
      { ParameterKey: 'ParameterStoreHierarchy', ParameterValue: '/apps/' },
      { ParameterKey: 'DeployEnvironment', ParameterValue: 'DEV' }
    ]
  };

  it('builds the hierarchy from the pipeline stack parameters and keeps the Expression', async () => {
    const naming = build({ describeStack: stackReader({ pipeline: pipelineStack }) });
    expect(await naming.ssmAppHierarchy()).toEqual({
      name: 'ssmAppHierarchy',
      expression: '${ParameterStoreHierarchy}${DeployEnvironment}/${PREFIX}-${PROJECT_ID}-${STAGE_ID}/',
      found: true,
      value: '/apps/DEV/acme-mcpapp-test/'
    });
  });

  it('prints a SKIPPED line for each parameter that is missing', async () => {
    const stack = { Parameters: [{ ParameterKey: 'DeployEnvironment', ParameterValue: 'DEV' }] };
    const result = await build({ describeStack: stackReader({ pipeline: stack }) }).ssmAppHierarchy();
    expect(result.found).toBe(false);
    expect(result.lines).toEqual(['SKIPPED (no output): ParameterStoreHierarchy']);
    expect(result.expression).toContain('${ParameterStoreHierarchy}');
  });

  it('is inherited by pipeline-github@2', async () => {
    const naming = build({ templates: { pipeline: 'pipeline-github@2' }, describeStack: stackReader({ pipeline: pipelineStack }) });
    expect((await naming.ssmAppHierarchy()).value).toBe('/apps/DEV/acme-mcpapp-test/');
  });
});

describe('overrides (Requirement 6.5)', () => {
  const describeStack = () => stackReader({ network: NETWORK_STACK });

  it('has a target for every override the Section 22 Manifest lists', () => {
    for (const name of SECTION_22.overrides) {
      expect(OVERRIDE_TARGETS).toHaveProperty(name);
    }
  });

  it('prints `override matches` when the value equals the derived value', async () => {
    const naming = build({ describeStack: describeStack() });
    expect(await naming.checkOverride('PIPELINE_ARN', PIPELINE_VALUES.pipelineArn)).toBe('override matches');
    expect(await naming.checkOverride('APPLICATION_STACK_NAME', PIPELINE_VALUES.applicationStack)).toBe('override matches');
    expect(await naming.checkOverride('NETWORK_STACK_NAME', 'acme-mcpapp-test-network')).toBe('override matches');
    expect(await naming.checkOverride('CLOUDFRONT_DOMAIN', 'd111111abcdef8.cloudfront.net')).toBe('override matches');
    expect(await naming.checkOverride('CLOUDFRONT_DIST_ARN', 'arn:aws:cloudfront::111111111111:distribution/E2EXAMPLE1234')).toBe('override matches');
    expect(await naming.checkOverride('MCP_ENDPOINT', 'https://api.example.org/mcp/v1/')).toBe('override matches');
  });

  it('prints `override differs` when it does not', async () => {
    const naming = build({ describeStack: describeStack() });
    expect(await naming.checkOverride('PIPELINE_ARN', 'arn:aws:codepipeline:us-east-1:111111111111:other')).toBe('override differs');
    expect(await naming.checkOverride('APPLICATION_STACK_NAME', '')).toBe('override differs');
    expect(await naming.checkOverride('CLOUDFRONT_DOMAIN', 'd222.cloudfront.net')).toBe('override differs');
    expect(await naming.checkOverride('MCP_ENDPOINT', 'https://other.example.org/mcp/v1')).toBe('override differs');
  });

  it('gives null for an unknown override and for a target that cannot be resolved', async () => {
    const naming = build({ describeStack: stackReader({ network: { Outputs: [] } }) });
    expect(await naming.checkOverride('SOMETHING_ELSE', 'x')).toBeNull();
    expect(await naming.checkOverride('__proto__', 'x')).toBeNull();
    expect(await naming.checkOverride('CLOUDFRONT_DOMAIN', 'x')).toBeNull();
    expect(await naming.checkOverride('MCP_ENDPOINT', 'x')).toBeNull();
    expect(await naming.checkOverride('PIPELINE_ARN', undefined)).toBeNull();
    const noNetwork = build({ templates: { pipeline: 'pipeline@2' } });
    expect(await noNetwork.checkOverride('NETWORK_STACK_NAME', 'x')).toBeNull();
    expect(await noNetwork.checkOverride('CLOUDFRONT_DIST_ARN', 'x')).toBeNull();
  });
});

describe('side effects', () => {
  it('has no import that could start a process or reach AWS', () => {
    const source = readFileSync(new URL('../scripts/lib/naming.mjs', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]);
    expect(imports.sort()).toEqual(['node:fs', 'node:path', 'node:url']);
    expect(source).not.toMatch(/process\.(stdout|stderr)/);
  });

  it('Naming is the class createNaming builds', () => {
    expect(build()).toBeInstanceOf(Naming);
  });
});

// P6: a Derived name is masked to its Expression. This model replaces whole Derived values in one
// pass, longest first, from the module's own entries. mask.jest.mjs runs the same property
// against the real masker (lib/mask.mjs).
function modelMask(naming, text) {
  const entries = [...naming.entries].sort((a, b) => b.value.length - a.value.length);
  const byValue = new Map(entries.map((entry) => [entry.value, entry.expression]));
  const escaped = entries.map((entry) => entry.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.replace(new RegExp(escaped.join('|'), 'g'), (match) => byValue.get(match));
}

describe('P6: derived names round-trip', () => {
  const word = fc.stringMatching(/^[a-z][a-z0-9]{1,8}[a-z0-9]$/);
  const region = fc.constantFrom('us-east-1', 'us-west-2', 'eu-west-1', 'ap-southeast-2', 'ca-central-1');
  const account = fc.stringMatching(/^[0-9]{12}$/);
  const template = fc.constantFrom('pipeline@2', 'pipeline-github@2');

  it('mask(name) == expression for every entry, for random valid P, J, S, R, A', () => {
    fc.assert(
      fc.property(word, word, word, region, account, template, (P, J, S, R, A, pipeline) => {
        const naming = build({ ids: { P, J, S, R, A }, templates: { ...ALL_TEMPLATES, pipeline } });
        for (const entry of naming.entries) {
          expect(modelMask(naming, entry.value)).toBe(entry.expression);
        }
      }),
      fcOptions()
    );
  });
});

describe('stack reader (createStackReader, G3)', () => {
  const failing = (code) => ({
    call: jest.fn(async () => {
      throw new AwsError(code, 'cloudformation', 'describe-stacks');
    })
  });

  it('makes one describe-stacks call under the core allowlist, with a fixed query and the stack name as one argument', async () => {
    const aws = { call: jest.fn(async () => ({ Outputs: [], Parameters: [] })) };
    const stack = await createStackReader(aws)('network', 'acme-mcpapp-test-network');
    expect(stack).toEqual({ Outputs: [], Parameters: [] });
    expect(aws.call).toHaveBeenCalledTimes(1);
    expect(aws.call).toHaveBeenCalledWith('core', 'cloudformation', 'describe-stacks',
      ['--stack-name', 'acme-mcpapp-test-network'], { query: STACK_READER_QUERY });
    expect(STACK_READER_QUERY).toBe('Stacks[0].{Outputs: Outputs, Parameters: Parameters}');
  });

  it('gives null for a stack that does not exist (ValidationError) and for an answer that is not an object', async () => {
    await expect(createStackReader(failing('ValidationError'))('network', 'x')).resolves.toBeNull();
    await expect(createStackReader({ call: async () => null })('network', 'x')).resolves.toBeNull();
    await expect(createStackReader({ call: async () => ['a'] })('network', 'x')).resolves.toBeNull();
  });

  it('lets every other error through, so AccessDenied never reads as "no outputs"', async () => {
    const error = await createStackReader(failing('AccessDenied'))('network', 'x').catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws cloudformation describe-stacks: AccessDenied');
  });

  it('feeds Naming: one call per kind however many Lookups are asked, and absent Lookups when the stack is missing', async () => {
    const aws = { call: jest.fn(async () => NETWORK_STACK) };
    const naming = build({ describeStack: createStackReader(aws) });
    await naming.lookup('cloudfrontDomain');
    await naming.lookup('cloudfrontDistributionId');
    await naming.endpoint('mcp');
    expect(aws.call).toHaveBeenCalledTimes(1);

    const noStack = build({ describeStack: createStackReader(failing('ValidationError')) });
    expect(await noStack.lookup('cloudfrontDomain')).toEqual({
      name: 'cloudfrontDomain', found: false, line: 'SKIPPED (no output): cloudfrontDomain'
    });
  });
});

describe('template version (Requirement 6.7)', () => {
  it('finds v<major>.<minor>.<patch> in the description first, then in the value of a tag whose key names a version', () => {
    expect(findTemplateVersion('Atlantis pipeline template v2.0.15 (serverless)', [])).toEqual({
      found: true, major: 2, minor: 0, patch: 15, text: 'v2.0.15', from: 'description'
    });
    expect(findTemplateVersion('first v1.2.3 then v4.5.6', null)).toMatchObject({ text: 'v1.2.3' });
    expect(findTemplateVersion('A stack', [{ Key: 'atlantis:TemplateVersion', Value: 'v0.2.1' }])).toEqual({
      found: true, major: 0, minor: 2, patch: 1, text: 'v0.2.1', from: 'tag'
    });
    // The description wins over a tag.
    expect(findTemplateVersion('v2.0.0', [{ Key: 'Version', Value: 'v3.0.0' }])).toMatchObject({ major: 2, from: 'description' });
  });

  it('finds the version in `atlantis:TemplateVersion` (value `v0.2.0/<date> <hash>`) beside an `atlantis:TemplateFile` tag (V13)', () => {
    const tags = [
      { Key: 'atlantis:TemplateFile', Value: 's3://example-bucket/atlantis/templates/v2/storage/template-storage-s3-oac-for-cloudfront.yml' },
      { Key: 'atlantis:TemplateVersion', Value: 'v0.2.0/2026-09-23 b3ae07' }
    ];
    const version = findTemplateVersion('A storage stack', tags);
    expect(version).toEqual({ found: true, major: 0, minor: 2, patch: 0, text: 'v0.2.0', from: 'tag' });
    expect(compareTemplateVersion('storage-s3-oac-for-cloudfront@0.2', version)).toEqual({
      level: 'ok', line: 'ok: template storage-s3-oac-for-cloudfront v0.2.0'
    });
    // The TemplateFile tag alone gives nothing: its key does not name a version, and its `/v2/` is not a version.
    expect(findTemplateVersion('A storage stack', [tags[0]])).toEqual({ found: false });
    // The old reference still stops on the major number.
    expect(compareTemplateVersion('storage-s3-artifacts@2', version)).toEqual({
      level: 'stop', line: 'template storage-s3-artifacts major version differs (manifest storage-s3-artifacts@2, stack v0.2.0)'
    });
  });
  it('finds none in the text of an unrelated tag, a malformed version, a glued prefix, or a wrong type', () => {
    expect(findTemplateVersion('A stack', [{ Key: 'Release', Value: 'v9.9.9' }])).toEqual({ found: false });
    expect(findTemplateVersion('version 2.0.1', [])).toEqual({ found: false });
    expect(findTemplateVersion('xv2.0.1 and v2.0 and v2.x.1', [])).toEqual({ found: false });
    expect(findTemplateVersion('v1234.0.1', [])).toEqual({ found: false });
    expect(findTemplateVersion(undefined, undefined)).toEqual({ found: false });
    expect(findTemplateVersion(42, [{ Key: 'Version', Value: 7 }, null, {}])).toEqual({ found: false });
    expect(findTemplateVersion('x'.repeat(5000) + ' v1.2.3', [])).toEqual({ found: false });
  });

  it('is linear on a long run that almost matches', () => {
    const started = Date.now();
    expect(findTemplateVersion('v1.'.repeat(1300), [])).toEqual({ found: false });
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('gives STOP for a different major version, WARN for a different minor version, and ok otherwise', () => {
    const version = (text) => findTemplateVersion(text, []);
    expect(compareTemplateVersion('pipeline@2', version('v3.0.0'))).toEqual({
      level: 'stop', line: 'template pipeline major version differs (manifest pipeline@2, stack v3.0.0)'
    });
    expect(compareTemplateVersion('network@0.2', version('v0.3.1'))).toEqual({
      level: 'warn', line: 'template network minor version differs (manifest network@0.2, stack v0.3.1)'
    });
    expect(compareTemplateVersion('network@0.2', version('v1.2.1')).level).toBe('stop');
    expect(compareTemplateVersion('network@0.2', version('v0.2.9'))).toEqual({ level: 'ok', line: 'ok: template network v0.2.9' });
    // A reference with no minor part ignores the stack's minor version.
    expect(compareTemplateVersion('pipeline@2', version('v2.7.1')).level).toBe('ok');
  });

  it('prints `ok: no template version exposed` when none was found', () => {
    expect(compareTemplateVersion('pipeline@2', { found: false })).toEqual({ level: 'ok', line: 'ok: no template version exposed' });
    expect(compareTemplateVersion('pipeline@2', undefined).line).toBe('ok: no template version exposed');
  });

  it('refuses a reference that is not a template reference', () => {
    for (const bad of ['pipeline', '', 'a@b', undefined, 'pipeline@2.0.1', '../x@2']) {
      expect(() => compareTemplateVersion(bad, { found: false })).toThrow(RangeError);
    }
  });

  it('property: the level follows the major and minor numbers, for any version', () => {
    const number = fc.integer({ min: 0, max: 999 });
    fc.assert(
      fc.property(number, number, number, number, fc.option(number, { nil: undefined }), (major, minor, patch, expectedMajor, expectedMinor) => {
        const ref = `tpl@${expectedMajor}${expectedMinor === undefined ? '' : `.${expectedMinor}`}`;
        const result = compareTemplateVersion(ref, findTemplateVersion(`built v${major}.${minor}.${patch}`, []));
        let expected = 'ok';
        if (major !== expectedMajor) {
          expected = 'stop';
        } else if (expectedMinor !== undefined && minor !== expectedMinor) {
          expected = 'warn';
        }
        return result.level === expected;
      }),
      fcOptions()
    );
  });
});

// ---- The `names` operation (task 2.6, Requirement 6.5) ----
const STACKS = 'cloudformation.describe-stacks';
const PIPELINE_STATE = 'codepipeline.get-pipeline-state';
const LOG_GROUPS = 'logs.describe-log-groups';
const PROJECTS = 'codebuild.batch-get-projects';
const RESOURCES = 'cloudformation.describe-stack-resources';
const MANIFEST_NAMES = {
  readFunction: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction',
  usersTable: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users'
};
const VALUES = {
  application: 'acme-mcpapp-test-application',
  pipelineStack: 'acme-mcpapp-test-pipeline',
  network: 'acme-mcpapp-test-network',
  storage: 'acme-mcpapp-storage'
};

const namesProjects = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (namesProjects.length > 0) {
    namesProjects.pop().cleanup();
  }
});

function trackProject(project) {
  namesProjects.push(project);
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
    err: () => err.join('').split('\n').filter((entry) => entry !== ''),
    all: () => out.join('') + err.join('')
  };
}

function fixture(project, name, value) {
  project.writeFixture(name, JSON.stringify(value));
}

// The call order of `names` is the order of the Naming table's entries: the four stacks
// (application, pipeline, network, storage), the pipeline, the log groups, the projects, the
// application stack's resources, then the Lookups' one `describe-stacks` call on the network stack.
function answerEverythingExists(project) {
  fixture(project, `${STACKS}.1.json`, VALUES.application);
  fixture(project, `${STACKS}.2.json`, VALUES.pipelineStack);
  fixture(project, `${STACKS}.3.json`, VALUES.network);
  fixture(project, `${STACKS}.4.json`, VALUES.storage);
  fixture(project, `${STACKS}.5.json`, NETWORK_STACK);
  fixture(project, `${PIPELINE_STATE}.json`, 'acme-mcpapp-test-Pipeline');
  fixture(project, `${LOG_GROUPS}.1.json`, { Items: ['/aws/codebuild/acme-mcpapp-test-Build'], NextToken: null });
  fixture(project, `${LOG_GROUPS}.2.json`, { Items: ['/aws/codebuild/acme-mcpapp-test-PostDeploy'], NextToken: null });
  fixture(project, `${PROJECTS}.json`, ['acme-mcpapp-test-Build', 'acme-mcpapp-test-PostDeploy']);
  fixture(project, `${RESOURCES}.json`, ['acme-mcpapp-test-ReadFunction', 'acme-mcpapp-test-Users', 'acme-mcpapp-test-Other']);
}

function namesContext(project, { overrides = new Map(), names = MANIFEST_NAMES } = {}) {
  const operation = findOperation('stage', 'names');
  const aws = createAws({
    operation,
    profile: 'fake-test-profile',
    region: 'us-east-1',
    env: { PATH: `${FAKES_DIR}:${process.env.PATH}`, HOME: project.home, TMPDIR: join(project.home, 'tmp'), LANG: 'C.UTF-8' },
    sleep: async () => {}
  });
  return {
    op: operation,
    stageName: 'test',
    projectRoot: project.root,
    stage: { overrides },
    aws,
    naming: build({ names, endpoints: SECTION_22.endpoints, describeStack: createStackReader(aws) })
  };
}

const EXPR = {
  pipeline: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline',
  pipelineArn: 'arn:aws:codepipeline:${REGION}:${ACCOUNT_ID}:${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline'
};

describe('names (Requirement 6.5)', () => {
  it('prints each Derived name and Lookup as an Expression and `exists`, confirms each kind with one describe call, and exits 0', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    const output = capture();
    await expect(run(namesContext(project), [])).resolves.toBe(0);
    expect(output.out()).toEqual([
      `${EXPR.pipeline} exists`,
      `${EXPR.pipelineArn} exists`,
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy exists',
      '/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build exists',
      '/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-pipeline exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-network exists',
      '${PREFIX}-${PROJECT_ID}-storage exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction exists',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users exists',
      '${CLOUDFRONT_DOMAIN} exists',
      '${CLOUDFRONT_DISTRIBUTION_ID} exists',
      '${CUSTOM_API_URL} exists'
    ]);
    expect(output.err().filter((text) => /^(STOP|WARN)/.test(text))).toEqual([]);

    const calls = project.awsLog().map((call) => `${call.argv[0]}.${call.argv[1]}`);
    const count = (name) => calls.filter((call) => call === name).length;
    // Stacks: one per stack name, plus the one the Lookups share. Everything else: one per kind or name.
    expect(count(STACKS)).toBe(5);
    expect(count(PIPELINE_STATE)).toBe(1);
    expect(count(LOG_GROUPS)).toBe(2);
    expect(count(PROJECTS)).toBe(1);
    expect(count(RESOURCES)).toBe(1);
    expect(calls).toHaveLength(10);
  }, 60000);

  it('sends fixed queries, each name as its own argument, and matches names in Node', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    capture();
    await run(namesContext(project), []);
    const calls = project.awsLog();
    const find = (service, operation, nth = 0) => calls.filter((call) => call.argv[0] === service && call.argv[1] === operation)[nth].argv;
    expect(find('cloudformation', 'describe-stacks', 0)).toEqual(expect.arrayContaining([
      '--stack-name', VALUES.application, '--query', 'Stacks[0].StackName'
    ]));
    expect(find('cloudformation', 'describe-stacks', 4)).toEqual(expect.arrayContaining([
      '--stack-name', VALUES.network, '--query', STACK_READER_QUERY
    ]));
    expect(find('codepipeline', 'get-pipeline-state')).toEqual(expect.arrayContaining([
      '--name', 'acme-mcpapp-test-Pipeline', '--query', 'pipelineName'
    ]));
    expect(find('logs', 'describe-log-groups', 1)).toEqual(expect.arrayContaining([
      '--log-group-name-prefix', '/aws/codebuild/acme-mcpapp-test-PostDeploy'
    ]));
    expect(find('logs', 'describe-log-groups', 1).at(-1)).toBe('{Items: logGroups[].logGroupName, NextToken: NextToken}');
    const projectsCall = find('codebuild', 'batch-get-projects');
    expect(projectsCall).toEqual(expect.arrayContaining(['--names', 'acme-mcpapp-test-Build', 'acme-mcpapp-test-PostDeploy']));
    expect(projectsCall).toEqual(expect.arrayContaining(['--query', 'projects[].name']));
    expect(find('cloudformation', 'describe-stack-resources')).toEqual(expect.arrayContaining([
      '--stack-name', VALUES.application, '--query', 'StackResources[].PhysicalResourceId'
    ]));
  }, 60000);

  it('prints `missing` for a stack, the pipeline, a log group, a project, a Manifest name, and a Lookup that is not there, and exits 1', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    project.writeFixture(`${STACKS}.4.error`, 'ValidationError\nStack with id acme-mcpapp-storage does not exist');
    project.writeFixture(`${STACKS}.5.json`, JSON.stringify({ Outputs: [{ OutputKey: 'CloudFrontDomain', OutputValue: 'd111111abcdef8.cloudfront.net' }] }));
    project.writeFixture(`${PIPELINE_STATE}.error`, 'PipelineNotFoundException\nPipeline not found');
    fixture(project, `${LOG_GROUPS}.1.json`, { Items: ['/aws/codebuild/acme-mcpapp-test-BuildX'], NextToken: null });
    fixture(project, `${PROJECTS}.json`, ['acme-mcpapp-test-PostDeploy']);
    fixture(project, `${RESOURCES}.json`, ['acme-mcpapp-test-ReadFunction']);
    const output = capture();
    await expect(run(namesContext(project), [])).resolves.toBe(1);
    const lines = output.out();
    const state = Object.fromEntries(lines.map((text) => text.split(/ (?=exists$|missing$)/)).map(([expression, word]) => [expression, word]));
    expect(state[EXPR.pipeline]).toBe('missing');
    // The ARN names the same pipeline, so it is missing with it.
    expect(state[EXPR.pipelineArn]).toBe('missing');
    expect(state['${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build']).toBe('missing');
    expect(state['${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy']).toBe('exists');
    expect(state['/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build']).toBe('missing');
    expect(state['/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy']).toBe('exists');
    expect(state['${PREFIX}-${PROJECT_ID}-storage']).toBe('missing');
    expect(state['${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application']).toBe('exists');
    expect(state['${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction']).toBe('exists');
    expect(state['${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users']).toBe('missing');
    expect(state['${CLOUDFRONT_DOMAIN}']).toBe('exists');
    expect(state['${CLOUDFRONT_DISTRIBUTION_ID}']).toBe('missing');
    expect(state['${CUSTOM_API_URL}']).toBe('missing');
    expect(lines).toHaveLength(15);
  }, 60000);

  it('makes the Manifest names missing, without a resources call, when the application stack is missing', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    project.writeFixture(`${STACKS}.1.error`, 'ValidationError\nStack does not exist');
    const output = capture();
    await expect(run(namesContext(project), [])).resolves.toBe(1);
    expect(output.out()).toEqual(expect.arrayContaining([
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application missing',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction missing',
      '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users missing'
    ]));
    expect(project.awsLog().filter((call) => call.argv[1] === 'describe-stack-resources')).toEqual([]);
  }, 60000);

  it('prints `override matches` and `override differs` after the name, compared in memory', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    const overrides = new Map([
      ['PIPELINE_ARN', 'arn:aws:codepipeline:us-east-1:111111111111:acme-mcpapp-test-Pipeline'],
      ['APPLICATION_STACK_NAME', 'acme-mcpapp-test-other-application'],
      ['CLOUDFRONT_DOMAIN', 'd111111abcdef8.cloudfront.net'],
      ['CLOUDFRONT_DIST_ARN', 'arn:aws:cloudfront::111111111111:distribution/E2EXAMPLE1234'],
      ['MCP_ENDPOINT', 'https://other.example.org/mcp/v1'],
      ['SOMETHING_ELSE', 'unused']
    ]);
    const output = capture();
    await expect(run(namesContext(project, { overrides }), [])).resolves.toBe(0);
    const lines = output.out();
    const after = (text) => lines[lines.indexOf(text) + 1];
    expect(after(`${EXPR.pipelineArn} exists`)).toBe(`${EXPR.pipelineArn} override matches`);
    expect(after('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application exists'))
      .toBe('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application override differs');
    expect(after('${CLOUDFRONT_DOMAIN} exists')).toBe('${CLOUDFRONT_DOMAIN} override matches');
    // Values that are not a Derived name or a Lookup print last, under their own name.
    expect(lines.slice(-2)).toEqual(['${CLOUDFRONT_DIST_ARN} override matches', '${MCP_ENDPOINT} override differs']);
    expect(lines.filter((text) => text.includes('override'))).toHaveLength(5);
    // The pipeline name has no override, so no line follows it.
    expect(after(`${EXPR.pipeline} exists`)).toBe(`${EXPR.pipelineArn} exists`);
    // The Lookups share one describe call, even with three overrides that read them.
    expect(project.awsLog().filter((call) => call.argv[1] === 'describe-stacks')).toHaveLength(5);
  }, 60000);

  it('prints nothing for an override whose target has no value, and no override lines when the Stage file has none', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    project.writeFixture(`${STACKS}.5.json`, JSON.stringify({ Outputs: [] }));
    const output = capture();
    await expect(run(namesContext(project, { overrides: new Map([['CLOUDFRONT_DOMAIN', 'd1.cloudfront.net']]) }), []))
      .resolves.toBe(1);
    expect(output.out().filter((text) => text.includes('override'))).toEqual([]);
    expect(output.out()).toContain('${CLOUDFRONT_DOMAIN} missing');
  }, 60000);

  it('prints no value: no identifier, name, domain, ARN, URL, or override value reaches the output', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    const overrides = new Map([
      ['PIPELINE_ARN', 'arn:aws:codepipeline:us-east-1:111111111111:acme-mcpapp-test-Pipeline'],
      ['CLOUDFRONT_DOMAIN', 'd999999zzzzzzz.cloudfront.net'],
      ['MCP_ENDPOINT', 'https://override.example.net/mcp/v1']
    ]);
    const output = capture();
    await run(namesContext(project, { overrides }), []);
    const text = output.all();
    for (const value of ['111111111111', 'acme', 'mcpapp', 'd111111abcdef8', 'cloudfront.net', 'E2EXAMPLE1234', 'api.example.org',
      'd999999zzzzzzz', 'override.example.net', 'us-east-1', 'arn:aws:cloudfront']) {
      expect(text).not.toContain(value);
    }
    // Every printed name is an Expression (it holds a `${` placeholder), except the ones that are only a fixed word.
    for (const entry of output.out()) {
      expect(entry).toMatch(/\$\{[A-Z_]+\}/);
    }
  }, 60000);

  it('lets an error other than "not found" stop the operation instead of printing `missing`', async () => {
    for (const [fixtureName, code] of [[`${STACKS}.1.error`, 'AccessDenied'], [`${PIPELINE_STATE}.error`, 'AccessDeniedException']]) {
      const project = trackProject(makeProject());
      answerEverythingExists(project);
      project.writeFixture(fixtureName, `${code}\nnot allowed`);
      capture();
      const error = await run(namesContext(project), []).catch((caught) => caught);
      expect(error).toBeInstanceOf(AwsError);
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(1);
    }
  }, 60000);

  it('refuses an answer that is not in the expected shape with InvalidResponse', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    fixture(project, `${PROJECTS}.json`, { not: 'a list' });
    capture();
    const error = await run(namesContext(project), []).catch((caught) => caught);
    expect(error).toBeInstanceOf(AwsError);
    expect(error.stopText).toBe('aws codebuild batch-get-projects: InvalidResponse');
  }, 60000);

  it('checks only what the Manifest templates define: no network or storage name, no Lookup, no call for them', async () => {
    const project = trackProject(makeProject());
    answerEverythingExists(project);
    const context = namesContext(project);
    context.naming = createNaming({
      table: TABLE,
      templates: { pipeline: 'pipeline@2' },
      names: {},
      ids: IDS,
      describeStack: createStackReader(context.aws)
    });
    const output = capture();
    await expect(run(context, [])).resolves.toBe(0);
    expect(output.out()).toHaveLength(8);
    expect(output.out().join('\n')).not.toMatch(/network|storage|CLOUDFRONT/);
    expect(project.awsLog().filter((call) => call.argv[1] === 'describe-stacks')).toHaveLength(2);
    expect(project.awsLog().filter((call) => call.argv[1] === 'describe-stack-resources')).toEqual([]);
  }, 60000);
});

describe('names through the Shim (Stage pre-checks, stack reader wired into ctx.naming)', () => {
  const ARN = 'arn:aws:codepipeline:us-east-1:111111111111:acme-demoapp-test-Pipeline';

  it('runs `test names` with the real bootstrap: Lookups read the network stack once, and the output holds Expressions only', async () => {
    const project = trackProject(makeProject({ stageValues: { test: { PIPELINE_ARN: ARN, CLOUDFRONT_DOMAIN: 'd999999zzzzzzz.cloudfront.net' } } }));
    project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
    fixture(project, `${STACKS}.1.json`, 'acme-demoapp-test-application');
    fixture(project, `${STACKS}.2.json`, 'acme-demoapp-test-pipeline');
    fixture(project, `${STACKS}.3.json`, 'acme-demoapp-test-network');
    fixture(project, `${STACKS}.4.json`, 'acme-demoapp-storage');
    fixture(project, `${STACKS}.5.json`, NETWORK_STACK);
    fixture(project, `${PIPELINE_STATE}.json`, 'acme-demoapp-test-Pipeline');
    fixture(project, `${LOG_GROUPS}.1.json`, { Items: ['/aws/codebuild/acme-demoapp-test-Build'], NextToken: null });
    fixture(project, `${LOG_GROUPS}.2.json`, { Items: ['/aws/codebuild/acme-demoapp-test-PostDeploy'], NextToken: null });
    fixture(project, `${PROJECTS}.json`, ['acme-demoapp-test-Build', 'acme-demoapp-test-PostDeploy']);
    fixture(project, `${RESOURCES}.json`, ['acme-demoapp-test-ReadFunction', 'acme-demoapp-test-Users']);
    const result = await project.run(['test', 'names']);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    // The Stage file parser reports each override it found as `override: <NAME>` (name only).
    expect(result.stdout).toContain('override: PIPELINE_ARN');
    const lines = result.stdout.split('\n').filter((entry) => entry !== '' && !entry.startsWith('override: '));
    expect(lines).toContain('${CLOUDFRONT_DOMAIN} exists');
    expect(lines).toContain('${CLOUDFRONT_DOMAIN} override differs');
    expect(lines).toContain(`${EXPR.pipelineArn} override matches`);
    expect(lines.filter((entry) => / (exists|missing|override matches|override differs)$/.test(entry))).toHaveLength(lines.length);
    for (const value of ['acme', 'demoapp', '111111111111', 'd111111abcdef8', 'd999999zzzzzzz', 'cloudfront.net']) {
      expect(result.stdout).not.toContain(value);
    }
    const stackCalls = project.awsLog().filter((call) => call.argv[1] === 'describe-stacks');
    expect(stackCalls).toHaveLength(5);
    expect(stackCalls[4].argv).toEqual(expect.arrayContaining(['--stack-name', 'acme-demoapp-test-network', '--query', STACK_READER_QUERY]));
    expect(stackCalls[4].argv).toEqual(expect.arrayContaining(['--profile', 'fake-test-profile', '--region', 'us-east-1']));
  }, 60000);

  it('exits 1 with the missing names printed when a stack is not there', async () => {
    const project = trackProject(makeProject());
    project.writeFixture('sts.get-caller-identity.json', JSON.stringify('111111111111'));
    project.writeFixture(`${STACKS}.error`, 'ValidationError\nStack does not exist');
    project.writeFixture(`${PIPELINE_STATE}.error`, 'PipelineNotFoundException\nnot found');
    fixture(project, `${LOG_GROUPS}.json`, { Items: [], NextToken: null });
    fixture(project, `${PROJECTS}.json`, []);
    const result = await project.run(['test', 'names']);
    expect(result.code).toBe(1);
    const lines = result.stdout.split('\n').filter((entry) => entry !== '');
    expect(lines.every((entry) => entry.endsWith(' missing'))).toBe(true);
    // Eight pipeline names, the network and storage stacks, two Manifest names, three Lookups.
    expect(lines).toHaveLength(15);
  }, 60000);
});
