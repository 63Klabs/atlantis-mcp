// Tests for lib/schema.mjs, lib/manifest.mjs, and references/manifest.schema.json
// (task 1.3, Requirements 2.1, 2.2, 2.3, 2.4, 4.6).
//
// Nothing here reads a real Stage file or the real Manifest of a project. Every Manifest is
// built in memory or written to a temporary directory.
import { afterEach, describe, expect, it } from '@jest/globals';
import fc from 'fast-check';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateArg } from '../scripts/lib/args.mjs';
import {
  Manifest, applyDefaults, describeErrors, findForbiddenStrings, loadManifest, loadSchema, validateManifest
} from '../scripts/lib/manifest.mjs';
import { globToRegExp } from '../scripts/lib/runfile.mjs';
import { SUPPORTED_KEYWORDS, findUnsupportedKeywords, validate } from '../scripts/lib/schema.mjs';
import { defaultManifest } from './helpers/project.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SECTION22 = JSON.parse(readFileSync(join(HERE, 'fixtures', 'section22-manifest.json'), 'utf8'));
const ACCOUNT = '123456789012';
const ARN = 'arn:aws:s3:::example-bucket';
const URL_TEXT = 'https://example.invalid/path';

const temps = [];
afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ad-manifest-'));
  temps.push(dir);
  return dir;
}

function mutated(change, base = SECTION22) {
  const copy = structuredClone(base);
  change(copy);
  return copy;
}

function pointersOf(data) {
  return validateManifest(data).errors.map((error) => error.pointer);
}

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

describe('a keyed request (task 2.7, Requirement 4.2)', () => {
  it('accepts apiKeyVariable that names a secret variable, and the accessor returns it', () => {
    const data = mutated((m) => {
      m.requests.discover.apiKeyVariable = 'MCP_API_KEY';
    });
    expect(validateManifest(data).errors).toEqual([]);
    expect(new Manifest(applyDefaults(data)).requests.discover.apiKeyVariable).toBe('MCP_API_KEY');
  });
  it('keeps a request without apiKeyVariable valid (an unkeyed request)', () => {
    expect(validateManifest(SECTION22).errors).toEqual([]);
    expect(new Manifest(applyDefaults(SECTION22)).requests.discover.apiKeyVariable).toBeUndefined();
  });
  it('does not print the variable name in the failure message of a refused key', () => {
    const data = mutated((m) => {
      m.requests.discover.apiKeyVariable = 'PREFIX';
    });
    const lines = describeErrors(validateManifest(data).errors);
    expect(lines.join('\n')).toContain('/requests/discover/apiKeyVariable');
    expect(lines.join('\n')).not.toContain('PREFIX');
  });
});
describe('schema.mjs (the keyword subset)', () => {
  it('lists exactly the 16 keywords of design.md Section 4', () => {
    expect([...SUPPORTED_KEYWORDS].sort()).toEqual([
      '$defs', '$ref', 'additionalProperties', 'const', 'enum', 'items', 'maxItems', 'maxLength', 'maximum',
      'minItems', 'minimum', 'not', 'pattern', 'properties', 'required', 'type'
    ].sort());
  });

  it('manifest.schema.json uses no keyword outside the subset', () => {
    const schema = loadSchema();
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(findUnsupportedKeywords(schema)).toEqual([]);
  });

  it('finds an unsupported keyword at any depth, and ignores property names and enum values', () => {
    const schema = {
      type: 'object',
      properties: { format: { type: 'string', enum: ['format', 'oneOf'] } },
      $defs: { thing: { items: { type: 'string', format: 'uri' } } },
      not: { anyOf: [] }
    };
    expect(findUnsupportedKeywords(schema).map((entry) => entry.keyword).sort()).toEqual(['anyOf', 'format']);
  });

  it('throws when asked to evaluate a keyword outside the subset', () => {
    expect(() => validate({ type: 'string', format: 'uri' }, 'x')).toThrow(RangeError);
    expect(() => validate({ $ref: '#/definitions/x' }, 'x')).toThrow(RangeError);
    expect(() => validate({ type: 'string', $defs: {}, $ref: '#/$defs/missing' }, 'x')).toThrow(RangeError);
  });

  it('checks type, enum, const, pattern, maxLength, minimum, maximum, minItems, maxItems, and items', () => {
    const schema = {
      type: 'object',
      properties: {
        s: { type: 'string', pattern: '^a+$', maxLength: 3 },
        n: { type: 'integer', minimum: 1, maximum: 5 },
        a: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', enum: ['x', 'y'] } },
        c: { const: 7 },
        b: { type: 'boolean' },
        z: { type: 'null' }
      }
    };
    expect(validate(schema, { s: 'aa', n: 3, a: ['x'], c: 7, b: true, z: null }).valid).toBe(true);
    const pointers = (value) => validate(schema, value).errors.map((error) => `${error.keyword}:${error.pointer}`);
    expect(pointers({ s: 'b' })).toEqual(['pattern:/s']);
    expect(pointers({ s: 'aaaa' })).toEqual(['maxLength:/s']);
    expect(pointers({ n: 0 })).toEqual(['minimum:/n']);
    expect(pointers({ n: 6 })).toEqual(['maximum:/n']);
    expect(pointers({ n: 1.5 })).toEqual(['type:/n']);
    expect(pointers({ a: [] })).toEqual(['minItems:/a']);
    expect(pointers({ a: ['x', 'x', 'x'] })).toEqual(['maxItems:/a']);
    expect(pointers({ a: ['x', 'q'] })).toEqual(['enum:/a/1']);
    expect(pointers({ c: 8 })).toEqual(['const:/c']);
    expect(pointers({ b: 'true' })).toEqual(['type:/b']);
    expect(pointers({ z: 0 })).toEqual(['type:/z']);
    expect(pointers([])).toEqual(['type:']);
  });

  it('checks required, additionalProperties (false and schema), $ref with siblings, and not', () => {
    const schema = {
      type: 'object',
      required: ['id'],
      properties: { id: { $ref: '#/$defs/id' } },
      additionalProperties: { type: 'integer' },
      $defs: { id: { type: 'string', not: { pattern: '^bad' } } }
    };
    const run = (value) => validate(schema, value).errors.map((error) => `${error.keyword}:${error.pointer}`);
    expect(run({ id: 'ok', extra: 1 })).toEqual([]);
    expect(run({})).toEqual(['required:']);
    expect(run({ id: 'bad-id' })).toEqual(['not:/id']);
    expect(run({ id: 'ok', extra: 'x' })).toEqual(['type:/extra']);
    expect(validate({ type: 'object', additionalProperties: false }, { a: 1 }).errors[0].pointer).toBe('/a');
  });

  it('escapes `/` and `~` in a pointer and never puts an instance value in a message', () => {
    const schema = { type: 'object', additionalProperties: { type: 'integer' } };
    const result = validate(schema, { 'a/b~c': 'secret-value-123' });
    expect(result.errors[0].pointer).toBe('/a~1b~0c');
    expect(JSON.stringify(result.errors)).not.toContain('secret-value-123');
  });
});

describe('manifest.schema.json and the Section 22 Manifest', () => {
  it('validates the Section 22 Manifest', () => {
    const result = validateManifest(SECTION22);
    expect(describeErrors(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('validates the default Manifest the test project helper writes', () => {
    expect(describeErrors(validateManifest(defaultManifest()).errors)).toEqual([]);
  });

  it('validates a Manifest with only the required keys, and a Manifest that sets every optional key', () => {
    const minimal = {
      kit: 'agent-deploy@1',
      templates: { pipeline: 'pipeline@2' },
      pushRemote: 'origin',
      devBranch: 'main',
      stages: { dev: { branch: 'dev', file: '.env-dev', stageId: '^dev$', deployEnvironment: 'TEST' } },
      variables: {}
    };
    expect(validateManifest(minimal).errors).toEqual([]);
    const full = mutated((data) => {
      data.namespaces = { app: 'AWS/Lambda' };
      data.dimensionSets = { function: [{ name: 'FunctionName', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction' }] };
      data.keySets = { readEnv: ['LOG_LEVEL', 'CACHE_TABLE'] };
      data.extensions = ['schema-drift'];
    });
    expect(describeErrors(validateManifest(full).errors)).toEqual([]);
  });
  it('accepts a colon in a dimension value (a Lambda `Resource` dimension is `<function>:<alias>`) but not in a name pattern', () => {
    const withColon = mutated((data) => {
      data.dimensionSets = { function: [{ name: 'Resource', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction:live' }] };
    });
    expect(describeErrors(validateManifest(withColon).errors)).toEqual([]);
    const inName = mutated((data) => {
      data.names = { readAlias: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction:live' };
    });
    expect(validateManifest(inName).errors.map((error) => error.pointer)).toContain('/names/readAlias');
  });

  const failingRules = [
    ['kit is not agent-deploy@<n>', (m) => {
      m.kit = 'agent-deploy@v1';
    }, '/kit'],
    ['a required key is missing', (m) => {
      delete m.stages;
    }, ''],
    ['an unknown top-level key', (m) => {
      m.extra = true;
    }, '/extra'],
    ['templates.pipeline is missing', (m) => {
      m.templates = { network: 'network@0.2' };
    }, '/templates'],
    ['a template has no major version', (m) => {
      m.templates.pipeline = 'pipeline';
    }, '/templates/pipeline'],
    ['pushRemote starts with a dash', (m) => {
      m.pushRemote = '--upload-pack=x';
    }, '/pushRemote'],
    ['a never-touch remote has a space', (m) => {
      m.neverTouchRemotes = ['git hub'];
    }, '/neverTouchRemotes/0'],
    ['devBranch holds ..', (m) => {
      m.devBranch = 'a..b';
    }, '/devBranch'],
    ['a Stage lacks deployEnvironment', (m) => {
      delete m.stages.test.deployEnvironment;
    }, '/stages/test'],
    ['deployEnvironment is not TEST or PROD', (m) => {
      m.stages.test.deployEnvironment = 'STAGE';
    }, '/stages/test/deployEnvironment'],
    ['a Stage file leaves the project', (m) => {
      m.stages.test.file = '../.env-test';
    }, '/stages/test/file'],
    ['a Stage file is absolute', (m) => {
      m.stages.test.file = '/etc/passwd';
    }, '/stages/test/file'],
    ['a Stage has an unknown key', (m) => {
      m.stages.test.profile = 'x';
    }, '/stages/test/profile'],
    ['stageId is not a valid regular expression', (m) => {
      m.stages.test.stageId = '(';
    }, '/stages/test/stageId'],
    ['a forbidden StageId is not a valid regular expression', (m) => {
      m.forbiddenStageIds = ['['];
    }, '/forbiddenStageIds/0'],
    ['a variable has an unknown class', (m) => {
      m.variables.PREFIX.class = 'token';
    }, '/variables/PREFIX/class'],
    ['a secret has no source', (m) => {
      delete m.variables.MCP_API_KEY.source;
    }, '/variables/MCP_API_KEY'],
    ['a pii variable has no source', (m) => {
      delete m.variables.AGENT_TEST_EMAIL.source;
    }, '/variables/AGENT_TEST_EMAIL'],
    ['a variable names an unknown Stage', (m) => {
      m.variables.MCP_API_KEY.stages = ['test', 'prod'];
    }, '/variables/MCP_API_KEY/stages/1'],
    ['a variable name is lower case', (m) => {
      m.variables.prefix = { class: 'identifier' };
    }, '/variables'],
    ['no Stage is defined', (m) => {
      m.stages = {};
    }, '/stages'],
    ['an override name is lower case', (m) => {
      m.overrides = ['pipeline_arn'];
    }, '/overrides/0'],
    ['an ssmRoot has no trailing slash', (m) => {
      m.ssmRoots = ['/DEV'];
    }, '/ssmRoots/0'],
    ['an ssmRoot has two segments', (m) => {
      m.ssmRoots = ['/DEV/app/'];
    }, '/ssmRoots/0'],
    ['an ssmRoot is TEST', (m) => {
      m.ssmRoots = ['/DEV/', '/TEST/'];
    }, '/ssmRoots/1'],
    ['an ssmRoot is PROD', (m) => {
      m.ssmRoots = ['/PROD/'];
    }, '/ssmRoots/0'],
    ['an ssmRoot is mixed-case Test', (m) => {
      m.ssmRoots = ['/Test/'];
    }, '/ssmRoots/0'],
    ['an ssmRoot is mixed-case pRoD', (m) => {
      m.ssmRoots = ['/pRoD/'];
    }, '/ssmRoots/0'],
    ['an ssmRoot is ..', (m) => {
      m.ssmRoots = ['/../'];
    }, '/ssmRoots/0'],
    ['a name pattern has a space', (m) => {
      m.names.readFunction = 'a b';
    }, '/names/readFunction'],
    ['an endpoint has no sources', (m) => {
      m.endpoints.mcp.sources = [];
    }, '/endpoints/mcp/sources'],
    ['an endpoint path has ..', (m) => {
      m.endpoints.mcp.path = '/a/../b';
    }, '/endpoints/mcp/path'],
    ['an endpoint path has no leading slash', (m) => {
      m.endpoints.mcp.path = 'mcp';
    }, '/endpoints/mcp/path'],
    ['a request names an unknown endpoint', (m) => {
      m.requests.discover.endpoint = 'other';
    }, '/requests/discover/endpoint'],
    ['a request method is not GET or POST', (m) => {
      m.requests.discover.method = 'DELETE';
    }, '/requests/discover/method'],
    ['a request body is outside .kiro/', (m) => {
      m.requests.discover.body = 'discover.json';
    }, '/requests/discover/body'],
    ['a request body leaves .kiro/', (m) => {
      m.requests.discover.body = '.kiro/../secrets.json';
    }, '/requests/discover/body'],
    ['a keyed request names a variable that is not listed', (m) => {
      m.requests.discover.apiKeyVariable = 'OTHER_KEY';
    }, '/requests/discover/apiKeyVariable'],
    ['a keyed request names an identifier variable', (m) => {
      m.requests.discover.apiKeyVariable = 'PREFIX';
    }, '/requests/discover/apiKeyVariable'],
    ['a keyed request names a pii variable', (m) => {
      m.requests.discover.apiKeyVariable = 'AGENT_TEST_EMAIL';
    }, '/requests/discover/apiKeyVariable'],
    ['a keyed request names a variable in lower case', (m) => {
      m.requests.discover.apiKeyVariable = 'mcp_api_key';
    }, '/requests/discover/apiKeyVariable'],
    ['a keyed request names a variable with a value of the wrong type', (m) => {
      m.requests.discover.apiKeyVariable = 5;
    }, '/requests/discover/apiKeyVariable'],
    ['gate.packages is missing', (m) => {
      m.gate = { environments: ['TEST'] };
    }, '/gate'],
    ['a gate environment is unknown', (m) => {
      m.gate.environments = ['TEST', 'DEV'];
    }, '/gate/environments/1'],
    ['a gate package kind is unknown', (m) => {
      m.gate.packages[1].kind = 'yarn';
    }, '/gate/packages/1/kind'],
    ['an npm package carries a pattern', (m) => {
      m.gate.packages[1].pattern = 'test_*.py';
    }, '/gate/packages/1'],
    ['a python-unittest package has no pattern', (m) => {
      delete m.gate.packages[0].pattern;
    }, '/gate/packages/0'],
    ['a gate package has no path', (m) => {
      delete m.gate.packages[1].path;
    }, '/gate/packages/1'],
    ['a gate package path leaves the repository', (m) => {
      m.gate.packages[1].path = '../x';
    }, '/gate/packages/1/path'],
    ['a gate package path is listed twice', (m) => {
      m.gate.packages.push({ ...m.gate.packages[1] });
    }, '/gate/packages'],
    ['a known flake seed is a string', (m) => {
      m.knownFlakes[0].seed = '12';
    }, '/knownFlakes/0/seed'],
    ['a known flake seed is out of range', (m) => {
      m.knownFlakes[0].seed = 4294967296;
    }, '/knownFlakes/0/seed'],
    ['a log pattern is not a string', (m) => {
      m.logPatterns.build[0] = 5;
    }, '/logPatterns/build/0'],
    ['requestsPerStageHour is 0', (m) => {
      m.caps.requestsPerStageHour = 0;
    }, '/caps/requestsPerStageHour'],
    ['requestsPerStageHour is 61', (m) => {
      m.caps.requestsPerStageHour = 61;
    }, '/caps/requestsPerStageHour'],
    ['requestsPerStageHour is not an integer', (m) => {
      m.caps.requestsPerStageHour = 4.5;
    }, '/caps/requestsPerStageHour'],
    ['correctivePushes is -1', (m) => {
      m.caps.correctivePushes = -1;
    }, '/caps/correctivePushes'],
    ['correctivePushes is 6', (m) => {
      m.caps.correctivePushes = 6;
    }, '/caps/correctivePushes'],
    ['an extension name has an upper-case letter', (m) => {
      m.extensions = ['Schema'];
    }, '/extensions/0'],
    ['an extension name has an underscore', (m) => {
      m.extensions = ['schema_drift'];
    }, '/extensions/0'],
    ['an extension name is one character', (m) => {
      m.extensions = ['a'];
    }, '/extensions/0'],
    ['an extension name is 32 characters', (m) => {
      m.extensions = [`a${'b'.repeat(31)}`];
    }, '/extensions/0'],
    ['an extension is listed twice', (m) => {
      m.extensions = ['abc', 'abc'];
    }, '/extensions'],
    ['a namespace has a space', (m) => {
      m.namespaces = { app: 'AWS Lambda' };
    }, '/namespaces/app'],
    ['a dimension set is empty', (m) => {
      m.dimensionSets = { function: [] };
    }, '/dimensionSets/function'],
    ['a dimension has no value', (m) => {
      m.dimensionSets = { function: [{ name: 'FunctionName' }] };
    }, '/dimensionSets/function/0'],
    ['a key set holds a lower-case key', (m) => {
      m.keySets = { readEnv: ['LOG_LEVEL', 'logLevel'] };
    }, '/keySets/readEnv/1'],
    ['a key set key has a quote', (m) => {
      m.keySets = { readEnv: ['A"B'] };
    }, '/keySets/readEnv/0'],
    ['a module is unknown', (m) => {
      m.modules = ['core', 'deploy'];
    }, '/modules/1'],
    ['hookMode is not observe or enforce', (m) => {
      m.hookMode = 'warn';
    }, '/hookMode']
  ];

  it.each(failingRules)('refuses a Manifest where %s, and prints the pointer', (_title, change, pointer) => {
    const { valid, errors } = validateManifest(mutated(change));
    expect(valid).toBe(false);
    expect(errors.map((error) => error.pointer)).toContain(pointer);
    const label = pointer === '' ? '(root)' : pointer;
    expect(describeErrors(errors).some((line) => line.startsWith(`manifest ${label}: `))).toBe(true);
  });

  it('refuses a map key such as __proto__ without a prototype effect', () => {
    const data = mutated((m) => {
      m.variables = JSON.parse('{"__proto__":{"class":"identifier"}}');
    });
    expect(pointersOf(data)).toContain('/variables');
    expect(Object.prototype.class).toBeUndefined();
  });

  it('accepts hookMode enforce and both gate package kinds', () => {
    const data = mutated((m) => {
      m.hookMode = 'enforce';
    });
    expect(validateManifest(data).valid).toBe(true);
    expect(SECTION22.gate.packages.map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(['npm', 'python-unittest'])
    );
  });
});

describe('the string walk (Requirement 2.3)', () => {
  const forbidden = [['an account ID', `acct-${ACCOUNT}-x`], ['an ARN', ARN], ['a URL', URL_TEXT]];
  const places = [
    ['a log pattern', (m, text) => {
      m.logPatterns.build[0] = text;
    }, '/logPatterns/build/0'],
    ['a name pattern', (m, text) => {
      m.names.readFunction = text;
    }, '/names/readFunction'],
    ['devBranch', (m, text) => {
      m.devBranch = text;
    }, '/devBranch'],
    ['a template', (m, text) => {
      m.templates.pipeline = text;
    }, '/templates/pipeline'],
    ['an endpoint source', (m, text) => {
      m.endpoints.mcp.sources[0] = text;
    }, '/endpoints/mcp/sources/0'],
    ['an endpoint path', (m, text) => {
      m.endpoints.mcp.path = text;
    }, '/endpoints/mcp/path'],
    ['a request method', (m, text) => {
      m.requests.discover.method = text;
    }, '/requests/discover/method'],
    ['a known flake file', (m, text) => {
      m.knownFlakes[0].file = text;
    }, '/knownFlakes/0/file'],
    ['an override name', (m, text) => {
      m.overrides[0] = text;
    }, '/overrides/0'],
    ['a stageId pattern', (m, text) => {
      m.stages.test.stageId = text;
    }, '/stages/test/stageId'],
    ['an ssmRoot', (m, text) => {
      m.ssmRoots = [text];
    }, '/ssmRoots/0'],
    ['a forbiddenStageIds entry', (m, text) => {
      m.forbiddenStageIds = [text];
    }, '/forbiddenStageIds/0'],
    ['a deeply nested array item', (m, text) => {
      m.gate.packages[1].path = text;
    }, '/gate/packages/1/path']
  ];

  for (const [what, text] of forbidden) {
    it.each(places)(`rejects ${what} in %s`, (_place, change, pointer) => {
      const found = findForbiddenStrings(mutated((m) => change(m, text)));
      expect(found.map((error) => error.pointer)).toContain(pointer);
      expect(validateManifest(mutated((m) => change(m, text))).valid).toBe(false);
    });
  }

  it('rejects an account ID, an ARN, and a URL in a map key and hides the key in the pointer', () => {
    for (const key of [ACCOUNT, ARN, URL_TEXT]) {
      const data = mutated((m) => {
        m.names[key] = '${PREFIX}-x';
      });
      const { valid, errors } = validateManifest(data);
      expect(valid).toBe(false);
      expect(errors.some((error) => error.pointer === '/names')).toBe(true);
      expect(JSON.stringify(errors)).not.toContain(key);
      expect(JSON.stringify(describeErrors(errors))).not.toContain(ACCOUNT);
    }
  });

  it('never echoes the refused string in a message', () => {
    const data = mutated((m) => {
      m.logPatterns.build[0] = `x ${ACCOUNT} y`;
    });
    expect(JSON.stringify(validateManifest(data).errors)).not.toContain(ACCOUNT);
  });

  it('accepts all three forms only in requests.<id>.body', () => {
    for (const text of [ACCOUNT, ARN, URL_TEXT]) {
      const data = mutated((m) => {
        m.requests.discover.body = text;
      });
      expect(findForbiddenStrings(data)).toEqual([]);
    }
    const schemaValid = mutated((m) => {
      m.requests.discover.body = `.kiro/agent-deploy/requests/${ACCOUNT}.json`;
    });
    expect(validateManifest(schemaValid).valid).toBe(true);
  });

  it('does not exempt a body key at another depth or under another name', () => {
    expect(findForbiddenStrings({ names: { body: ACCOUNT } })).toHaveLength(1);
    expect(findForbiddenStrings({ requests: { body: ACCOUNT } })).toHaveLength(1);
    expect(findForbiddenStrings({ requests: { a: { b: { body: ACCOUNT } } } })).toHaveLength(1);
    expect(findForbiddenStrings({ requests: { a: { endpoint: ACCOUNT } } })).toHaveLength(1);
  });

  it('matches a 12-digit number only on a word boundary', () => {
    expect(findForbiddenStrings({ a: '1234567890123' })).toEqual([]);
    expect(findForbiddenStrings({ a: '12345678901' })).toEqual([]);
    expect(findForbiddenStrings({ a: `a${ACCOUNT}b` })).toEqual([]);
    expect(findForbiddenStrings({ a: `id-${ACCOUNT}` })).toHaveLength(1);
    expect(findForbiddenStrings({ a: `${ACCOUNT}` })).toHaveLength(1);
  });

  it('matches an ARN or URL only at the start of the string, in any letter case', () => {
    expect(findForbiddenStrings({ a: `see ${ARN}` })).toEqual([]);
    expect(findForbiddenStrings({ a: 'ARN:aws:s3:::b' })).toHaveLength(1);
    expect(findForbiddenStrings({ a: 'HTTPS://example.invalid' })).toHaveLength(1);
    expect(findForbiddenStrings({ a: 'http://example.invalid' })).toHaveLength(1);
    expect(findForbiddenStrings({ a: 'ftp://example.invalid' })).toEqual([]);
  });

  it('stops at a depth limit instead of overflowing the stack', () => {
    let deep = 'x';
    for (let index = 0; index < 5000; index += 1) {
      deep = [deep];
    }
    expect(findForbiddenStrings({ a: deep }).some((error) => error.message.includes('nested too deeply'))).toBe(true);
  });

  it('Property: a 12-digit number between non-word characters is found, and a 13-digit run is not', () => {
    const digits = (length) => fc.array(fc.integer({ min: 0, max: 9 }), { minLength: length, maxLength: length })
      .map((list) => list.join(''));
    const separator = fc.constantFrom('', ' ', '-', '/', ':', '.');
    fc.assert(
      fc.property(separator, digits(12), separator, (before, number, after) => {
        const flagged = findForbiddenStrings({ logPatterns: { build: [`${before}${number}${after}`] } });
        return flagged.length === 1 && flagged[0].pointer === '/logPatterns/build/0';
      }),
      fcOptions()
    );
    fc.assert(
      fc.property(separator, digits(13), separator, (before, number, after) => (
        findForbiddenStrings({ logPatterns: { build: [`${before}${number}${after}`] } }).length === 0
      )),
      fcOptions()
    );
  });
});

describe('ssmRoots TEST and PROD in any letter case (Requirement 4.6)', () => {
  // `test` and `prod` both have four letters, so one list of four flags picks the case of each.
  const flags = fc.array(fc.boolean(), { minLength: 4, maxLength: 4 });
  const withCase = (word, upper) => [...word].map((letter, index) => (
    upper[index] ? letter.toUpperCase() : letter.toLowerCase()
  )).join('');

  it('accepts /DEV/ and other single-segment roots, and refuses TEST and PROD as a segment', () => {
    for (const root of ['/DEV/', '/dev/', '/app-1/', '/Testing/', '/PRODUCT/', '/a.b/']) {
      expect(pointersOf(mutated((m) => {
        m.ssmRoots = [root];
      }))).toEqual([]);
    }
    for (const root of ['/TEST/', '/test/', '/Test/', '/tEsT/', '/PROD/', '/prod/', '/Prod/', '/pROd/']) {
      expect(pointersOf(mutated((m) => {
        m.ssmRoots = ['/DEV/', root];
      }))).toEqual(['/ssmRoots/1']);
    }
  });

  it('Property: a TEST or PROD root in any letter case is refused at its own pointer', () => {
    fc.assert(
      fc.property(fc.constantFrom('test', 'prod'), flags, fc.nat({ max: 3 }), (word, upper, position) => {
        const roots = [...Array(position).fill('/DEV/'), `/${withCase(word, upper)}/`];
        return JSON.stringify(pointersOf(mutated((m) => {
          m.ssmRoots = roots;
        })))
          === JSON.stringify([`/ssmRoots/${position}`]);
      }),
      fcOptions()
    );
  });
});

describe('loadManifest, defaults, and accessors', () => {
  function writeProject(data) {
    const root = tempDir();
    mkdirSync(join(root, '.kiro'), { recursive: true });
    writeFileSync(join(root, '.kiro', 'agent-deploy.json'), typeof data === 'string' ? data : JSON.stringify(data));
    return root;
  }

  it('loads the Section 22 Manifest from the project root', () => {
    const result = loadManifest({ projectRoot: writeProject(SECTION22) });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.manifest).toBeInstanceOf(Manifest);
  });

  it('reads AD_PROJECT_ROOT when no root is given', () => {
    const root = writeProject(SECTION22);
    const saved = process.env.AD_PROJECT_ROOT;
    try {
      process.env.AD_PROJECT_ROOT = root;
      expect(loadManifest().ok).toBe(true);
      delete process.env.AD_PROJECT_ROOT;
      const result = loadManifest();
      expect(result.ok).toBe(false);
      expect(result.errors[0].pointer).toBe('');
    } finally {
      if (saved === undefined) {
        delete process.env.AD_PROJECT_ROOT;
      } else {
        process.env.AD_PROJECT_ROOT = saved;
      }
    }
  });

  it('reports a missing file, a directory, invalid JSON, and an oversize file at the root pointer', () => {
    expect(loadManifest({ projectRoot: tempDir() }).errors[0].message).toContain('not found');
    const dirRoot = tempDir();
    mkdirSync(join(dirRoot, '.kiro', 'agent-deploy.json'), { recursive: true });
    expect(loadManifest({ projectRoot: dirRoot }).errors[0].message).toContain('not a file');
    const bad = loadManifest({ projectRoot: writeProject('{"secret": "do-not-echo",') });
    expect(bad.ok).toBe(false);
    expect(bad.errors[0].message).toContain('not valid JSON');
    expect(JSON.stringify(bad.errors)).not.toContain('do-not-echo');
    const big = loadManifest({ projectRoot: writeProject(JSON.stringify({ pad: 'x'.repeat(1024 * 1024) })) });
    expect(big.errors[0].message).toContain('larger than');
  });

  it('returns every failing pointer for an invalid Manifest and no Manifest object', () => {
    const data = mutated((m) => {
      m.hookMode = 'warn';
      m.caps.requestsPerStageHour = 99;
    });
    const result = loadManifest({ projectRoot: writeProject(data) });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.errors.map((error) => error.pointer).sort()).toEqual(['/caps/requestsPerStageHour', '/hookMode']);
  });

  it('applies defaults for every optional key without changing the input', () => {
    const minimal = {
      kit: 'agent-deploy@1',
      templates: { pipeline: 'pipeline@2' },
      pushRemote: 'origin',
      devBranch: 'main',
      stages: { dev: { branch: 'dev', file: '.env-dev', stageId: '^dev$', deployEnvironment: 'TEST' } },
      variables: {}
    };
    const before = JSON.stringify(minimal);
    const manifest = new Manifest(minimal);
    expect(JSON.stringify(minimal)).toBe(before);
    expect(manifest.hookMode).toBe('observe');
    expect(manifest.modules).toEqual(['core']);
    expect(manifest.caps).toEqual({ requestsPerStageHour: 45, correctivePushes: 3 });
    expect(manifest.gate).toEqual({ environments: ['TEST', 'PROD'], packages: [] });
    expect(manifest.neverTouchRemotes).toEqual([]);
    expect(manifest.ssmRoots).toEqual([]);
    expect(manifest.requests).toEqual({});
    expect(manifest.extensions).toEqual([]);
    expect(manifest.view().package).toEqual([]);
    expect(applyDefaults(minimal).knownFlakes).toEqual([]);
  });

  it('keeps a value the Manifest sets, including one cap when the other is omitted', () => {
    const manifest = new Manifest(mutated((m) => {
      m.caps = { correctivePushes: 1 };
    }));
    expect(manifest.caps).toEqual({ requestsPerStageHour: 45, correctivePushes: 1 });
  });

  it('exposes Stage, variable, and module accessors', () => {
    const manifest = new Manifest(SECTION22);
    expect(manifest.kit).toBe('agent-deploy@1');
    expect(manifest.kitMajor).toBe(1);
    expect(manifest.stageNames()).toEqual(['test', 'beta']);
    expect(manifest.hasStage('beta')).toBe(true);
    expect(manifest.hasStage('__proto__')).toBe(false);
    expect(manifest.hasStage('toString')).toBe(false);
    expect(manifest.stage('beta')).toMatchObject({ name: 'beta', branch: 'beta', file: '.env-beta', deployEnvironment: 'PROD' });
    expect(() => manifest.stage('prod')).toThrow(RangeError);
    expect(manifest.variableNames('secret')).toEqual(['MCP_API_KEY']);
    expect(manifest.variableNames('pii')).toEqual(['AGENT_TEST_EMAIL']);
    expect(manifest.variableNames('identifier')).toHaveLength(6);
    expect(manifest.variableStages('PREFIX')).toEqual(['test', 'beta']);
    expect(manifest.variableStages('AGENT_TEST_EMAIL')).toEqual(['test']);
    expect(manifest.hasModule('traffic')).toBe(true);
    expect(manifest.hasModule('other')).toBe(false);
    expect(manifest.pushRemote).toBe('origin');
    expect(manifest.devBranch).toBe('dev');
    expect(manifest.ssmRoots).toEqual(['/DEV/']);
    expect(manifest.endpoints.mcp.path).toBe('/mcp/v1');
    expect(manifest.requests.discover.method).toBe('POST');
  });

  it('checks a STAGE_ID against the Stage pattern and the forbidden patterns', () => {
    const manifest = new Manifest(SECTION22);
    expect(manifest.checkStageId('test', 'test')).toEqual({ matches: true, forbidden: false });
    expect(manifest.checkStageId('beta', 'beta')).toEqual({ matches: true, forbidden: false });
    expect(manifest.checkStageId('test', 'prod')).toEqual({ matches: false, forbidden: true });
    expect(manifest.checkStageId('test', 'testx')).toEqual({ matches: false, forbidden: false });
    expect(manifest.checkStageId('missing', 'test').matches).toBe(false);
  });

  it('freezes every value it returns', () => {
    const manifest = new Manifest(SECTION22);
    // Array methods throw a TypeError from another realm under Jest, so no class is named.
    expect(() => {
      manifest.data.hookMode = 'enforce';
    }).toThrow();
    expect(() => {
      manifest.caps.correctivePushes = 5;
    }).toThrow();
    expect(() => {
      manifest.gate.packages.push({});
    }).toThrow();
    expect(() => {
      manifest.view().package.push('x');
    }).toThrow();
  });

  it('builds the Manifest view that args.mjs reads', () => {
    const data = mutated((m) => {
      m.namespaces = { app: 'AWS/Lambda' };
      m.dimensionSets = { function: [{ name: 'FunctionName', value: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction' }] };
      m.keySets = { readEnv: ['LOG_LEVEL'] };
      m.extensions = ['schema-drift'];
    });
    const view = new Manifest(data).view();
    expect(Object.keys(view).sort()).toEqual([
      'dimensionSetId', 'extension', 'keySetId', 'namespaceId', 'package', 'patternSet', 'requestId'
    ]);
    expect([...view.package]).toContain('application-infrastructure/tests/repo-checks');
    expect([...view.package]).toHaveLength(10);
    expect([...view.requestId]).toEqual(['discover']);
    expect([...view.patternSet]).toEqual(['build', 'postDeploy']);
    expect([...view.extension]).toEqual(['schema-drift']);
    expect([...view.namespaceId]).toEqual(['app']);
    expect([...view.dimensionSetId]).toEqual(['function']);
    expect([...view.keySetId]).toEqual(['readEnv']);
  });

  it('feeds validateArg: a Manifest key is accepted, and anything else is refused', () => {
    const manifest = new Manifest(mutated((m) => {
      m.extensions = ['schema-drift'];
    }));
    const ctx = { manifest: manifest.view() };
    expect(validateArg('requestId', 'discover', ctx).ok).toBe(true);
    expect(validateArg('patternSet', 'postDeploy', ctx).ok).toBe(true);
    expect(validateArg('extension', 'schema-drift', ctx).ok).toBe(true);
    expect(validateArg('package', 'application-infrastructure/tests/repo-checks', ctx).ok).toBe(true);
    for (const [type, value] of [['requestId', 'other'], ['patternSet', '__proto__'], ['extension', 'constructor'],
      ['namespaceId', 'app'], ['keySetId', 'readEnv'], ['package', 'all']]) {
      expect(validateArg(type, value, ctx).ok).toBe(false);
    }
  });
});

describe('run-file.schema.json (task 5.1, Requirements 19.2, 19.3)', () => {
  const SKILL_DIR = join(HERE, '..');
  const RUN_SCHEMA = JSON.parse(readFileSync(join(SKILL_DIR, 'references', 'run-file.schema.json'), 'utf8'));
  // design.md "Data Models": the Run file of this spec.
  const DESIGN_RUN_FILE = {
    policy: '@1',
    commitPrefix: '0-0-8-agent-deploy-kit:',
    rideAlong: ['.kiro/specs/0-0-8-agent-deploy-kit/**', '.kiro/skills/agent-deploy/**', '.gitignore', 'CHANGELOG.md'],
    modules: [],
    caps: { correctivePushes: 0 },
    extensions: [],
    decisions: []
  };
  const runErrors = (data) => validate(RUN_SCHEMA, data).errors.map((error) => error.pointer);
  const changed = (change) => mutated(change, DESIGN_RUN_FILE);

  it('uses only the keywords the schema subset evaluates', () => {
    expect(RUN_SCHEMA.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(findUnsupportedKeywords(RUN_SCHEMA)).toEqual([]);
  });

  it('has the keys of design.md Section 21 and no others', () => {
    expect(Object.keys(RUN_SCHEMA.properties).sort()).toEqual(
      ['caps', 'commitPrefix', 'decisions', 'extensions', 'modules', 'policy', 'rideAlong']
    );
    expect(RUN_SCHEMA.additionalProperties).toBe(false);
  });

  it('validates the design Run file and a Run file with only the required keys', () => {
    expect(runErrors(DESIGN_RUN_FILE)).toEqual([]);
    expect(runErrors({ policy: '@1', commitPrefix: 'x:', rideAlong: [] })).toEqual([]);
  });

  it('validates a Run file that sets every optional key', () => {
    const full = changed((run) => {
      run.modules = ['core', 'traffic', 'aws-read-extra'];
      run.caps = { requestsPerStageHour: 30, correctivePushes: 2 };
      run.extensions = ['schema-drift'];
      run.decisions = [{ id: 'DF1', question: 'Retry once when the build fails on a known flake?', default: 'yes' }];
    });
    expect(runErrors(full)).toEqual([]);
  });

  const failing = [
    ['policy is missing', (run) => {
      delete run.policy;
    }, ''],
    ['commitPrefix is missing', (run) => {
      delete run.commitPrefix;
    }, ''],
    ['rideAlong is missing', (run) => {
      delete run.rideAlong;
    }, ''],
    ['an unknown key', (run) => {
      run.extra = true;
    }, '/extra'],
    ['policy has no @', (run) => {
      run.policy = '1';
    }, '/policy'],
    ['commitPrefix is empty', (run) => {
      run.commitPrefix = '';
    }, '/commitPrefix'],
    ['commitPrefix has a newline', (run) => {
      run.commitPrefix = 'a\nb';
    }, '/commitPrefix'],
    ['commitPrefix is 101 characters', (run) => {
      run.commitPrefix = 'a'.repeat(101);
    }, '/commitPrefix'],
    ['a glob is absolute', (run) => {
      run.rideAlong = ['/etc/**'];
    }, '/rideAlong/0'],
    ['a glob has a .. segment', (run) => {
      run.rideAlong = ['docs/../src/**'];
    }, '/rideAlong/0'],
    ['a glob has a space', (run) => {
      run.rideAlong = ['docs/a b'];
    }, '/rideAlong/0'],
    ['a glob has a shell character', (run) => {
      run.rideAlong = ['docs/$(x)'];
    }, '/rideAlong/0'],
    ['a glob is not a string', (run) => {
      run.rideAlong = [5];
    }, '/rideAlong/0'],
    ['a module is unknown', (run) => {
      run.modules = ['deploy'];
    }, '/modules/0'],
    ['requestsPerStageHour is 61', (run) => {
      run.caps = { requestsPerStageHour: 61 };
    }, '/caps/requestsPerStageHour'],
    ['correctivePushes is 6', (run) => {
      run.caps = { correctivePushes: 6 };
    }, '/caps/correctivePushes'],
    ['a cap is unknown', (run) => {
      run.caps = { other: 1 };
    }, '/caps/other'],
    ['an extension name has an upper-case letter', (run) => {
      run.extensions = ['Schema'];
    }, '/extensions/0'],
    ['a decision has no default', (run) => {
      run.decisions = [{ id: 'DF1', question: 'q' }];
    }, '/decisions/0'],
    ['a decision id is not DF<n>', (run) => {
      run.decisions = [{ id: 'X1', question: 'q', default: 'd' }];
    }, '/decisions/0/id'],
    ['a decision question has a control character', (run) => {
      run.decisions = [{ id: 'DF1', question: 'a\u0007b', default: 'd' }];
    }, '/decisions/0/question']
  ];

  it.each(failing)('refuses a Run file where %s, at its pointer', (_title, change, pointer) => {
    expect(runErrors(changed(change))).toContain(pointer);
  });

  it('accepts the same globs as globToRegExp (valid), and refuses the ones it throws on (invalid)', () => {
    const valid = ['docs/**', '*.md', '.kiro/skills/agent-deploy/**', 'application-infrastructure/tests/repo-checks/**', '.gitignore'];
    const invalid = ['/abs', 'a/../b', '..', 'a b', 'a;b', '$(x)', 'a\\b'];
    for (const glob of valid) {
      expect(runErrors(changed((run) => {
        run.rideAlong = [glob];
      }))).toEqual([]);
      expect(() => globToRegExp(glob)).not.toThrow();
    }
    for (const glob of invalid) {
      expect(runErrors(changed((run) => {
        run.rideAlong = [glob];
      }))).toEqual(['/rideAlong/0']);
      expect(() => globToRegExp(glob)).toThrow(RangeError);
    }
  });

  it('never echoes a refused value in an error', () => {
    const errors = validate(RUN_SCHEMA, changed((run) => {
      run.rideAlong = [`secret-${ACCOUNT} value`];
    })).errors;
    expect(JSON.stringify(errors)).not.toContain(ACCOUNT);
  });

  // The Run file of this spec is written in task 7.1. Until it exists the test is skipped, so a
  // project that uses the kit and has no such file is not affected.
  const specRunFile = join(HERE, '..', '..', '..', 'specs', '0-0-8-agent-deploy-kit', 'agent-run.json');
  const whenPresent = existsSync(specRunFile) ? it : it.skip;

  // The project's own Manifest (`.kiro/agent-deploy.json`, task 7.1) is validated when present.
  // A project that has none, or uses the kit from a power, skips the test.
  const projectRoot = join(HERE, '..', '..', '..', '..');
  const whenManifest = existsSync(join(projectRoot, '.kiro', 'agent-deploy.json')) ? it : it.skip;

  whenManifest('validates the real Manifest of this project and holds no identifier', () => {
    const result = loadManifest({ projectRoot });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const raw = JSON.parse(readFileSync(join(projectRoot, '.kiro', 'agent-deploy.json'), 'utf8'));
    expect(findForbiddenStrings(raw)).toEqual([]);
  });

  whenPresent('validates SPEC/agent-run.json, holds no identifier, and keeps caps within the Manifest', () => {
    const runFile = JSON.parse(readFileSync(specRunFile, 'utf8'));
    expect(runErrors(runFile)).toEqual([]);
    expect(findForbiddenStrings(runFile)).toEqual([]);
    const policy = readFileSync(join(SKILL_DIR, 'references', 'agent-run-policy.md'), 'utf8');
    expect(policy).toContain(`Policy version: \`${runFile.policy.slice(1)}\``);
    const { caps } = new Manifest(SECTION22);
    for (const [name, value] of Object.entries(runFile.caps ?? {})) {
      expect(value).toBeLessThanOrEqual(caps[name]);
    }
  });
});
