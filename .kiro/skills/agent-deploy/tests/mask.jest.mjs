// Tests for lib/mask.mjs (task 1.6, Requirements 5.6, 13.1, 13.2, 13.3, 13.4) and properties P5
// and P6.
//
// P6 is completed here: every Derived name is masked to its Expression by the real masker, for
// every entry of every template variant (task 1.5 checked it against a model in naming.jest.mjs).
// Nothing here calls AWS or reads a Stage file. Every value is made up.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createNaming, loadNamingTable } from '../scripts/lib/naming.mjs';
import { kv, line, refused, setMask, stop, warn } from '../scripts/lib/output.mjs';
import {
  FIXED_PATTERNS, PII_WITHHELD, createMask, currentMask, installMask, uninstallMask
} from '../scripts/lib/mask.mjs';

const TABLE = loadNamingTable();
const SECTION_22 = JSON.parse(readFileSync(new URL('./fixtures/section22-manifest.json', import.meta.url), 'utf8'));
const ALL_TEMPLATES = { pipeline: 'pipeline@2', network: 'network@0.2', storage: 'storage-s3-artifacts@2' };

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

const SEG = (length, char = 'a') => char.repeat(length);
const FAKE_JWT = `eyJ${SEG(12)}.eyJ${SEG(12, 'b')}.${SEG(16, 'c')}`;
const TOKEN_RUN = 'ABCDEFGHIJKLMNOPQRST1234';

afterEach(() => {
  jest.restoreAllMocks();
  uninstallMask();
});

describe('value replacements (Requirement 13.1)', () => {
  it('maps a Stage value to ${NAME}', () => {
    const mask = createMask({ values: { PREFIX: 'acme' } });
    expect(mask('deploying acme now')).toBe('deploying ${PREFIX} now');
  });

  it('replaces every occurrence, literally', () => {
    const mask = createMask({ values: { STAGE_ID: 'test' } });
    expect(mask('test test-x $& $1 test')).toBe('${STAGE_ID} ${STAGE_ID}-x $& $1 ${STAGE_ID}');
  });

  it('replaces a value that contains another value whole, whatever the order of registration', () => {
    const shortFirst = createMask({ values: { SHORT: 'acme', LONG: 'acme-app' } });
    const longFirst = createMask({ values: { LONG: 'acme-app', SHORT: 'acme' } });
    for (const mask of [shortFirst, longFirst]) {
      expect(mask('acme-app and acme')).toBe('${LONG} and ${SHORT}');
    }
  });

  it('replaces a Derived name with its Expression before the Stage values inside it', () => {
    const mask = createMask({
      values: { PREFIX: 'acme', PROJECT_ID: 'app', STAGE_ID: 'test' },
      derived: [{ value: 'acme-app-test-Build', expression: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build' }]
    });
    expect(mask('log group /aws/codebuild/acme-app-test-Build, stage test'))
      .toBe('log group /aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build, stage ${STAGE_ID}');
  });

  it('prefers the Derived name when a Stage value is the same text', () => {
    const mask = createMask({
      values: { PIPELINE_ARN: 'acme-app-test-Pipeline' },
      derived: [{ value: 'acme-app-test-Pipeline', expression: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline' }]
    });
    expect(mask('acme-app-test-Pipeline')).toBe('${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline');
  });

  it('does not search a replacement again for values', () => {
    const mask = createMask({ values: { OUTER: 'xx-1', INNER: 'OUTER' } });
    expect(mask('xx-1')).toBe('${OUTER}');
  });

  it('ignores an empty value and refuses a bad name or a non-string value', () => {
    const mask = createMask({ values: { EMPTY: '' } });
    expect(mask('text')).toBe('text');
    expect(mask.hasValue('EMPTY')).toBe(false);
    expect(mask.addValue('EMPTY', '')).toBe(false);
    expect(() => mask.addValue('lower', 'x')).toThrow(RangeError);
    expect(() => mask.addValue('NAME', 5)).toThrow(TypeError);
    expect(() => mask.addValue('NAME', 5)).toThrow('value must be a string');
  });

  it('registers and removes a held Secret while it is held', () => {
    const mask = createMask();
    const secret = 'hunter2hunter2';
    expect(mask(`pw ${secret}`)).toBe(`pw ${secret}`);
    expect(mask.addValue('API_PASSWORD', secret)).toBe(true);
    expect(mask.hasValue('API_PASSWORD')).toBe(true);
    expect(mask(`pw ${secret}`)).toBe('pw ${API_PASSWORD}');
    expect(mask.removeValue('API_PASSWORD')).toBe(true);
    expect(mask.removeValue('API_PASSWORD')).toBe(false);
    expect(mask(`pw ${secret}`)).toBe(`pw ${secret}`);
  });

  it('replaces a multi-line value across lines and masks non-string input as text', () => {
    const mask = createMask({ values: { CERT: 'line-one\nline-two' } });
    expect(mask('a line-one\nline-two b')).toBe('a ${CERT} b');
    expect(mask(42)).toBe('42');
  });
});

describe('fixed patterns (Requirement 13.1, 13.2)', () => {
  const mask = createMask();

  it('lists the four patterns in the order of design.md Section 9', () => {
    expect(FIXED_PATTERNS.map((pattern) => pattern.name)).toEqual(['jwt', 'ipv4', 'account-id', 'key-token-secret']);
  });

  it('masks a JSON Web Token', () => {
    expect(mask(`Authorization: Bearer ${FAKE_JWT}`)).toBe('Authorization: Bearer <jwt>');
    expect(mask(`a=${FAKE_JWT}&b=1`)).toBe('a=<jwt>&b=1');
  });

  it('leaves short JWT-like text alone', () => {
    expect(mask('eyJabc.def.ghi')).toBe('eyJabc.def.ghi');
  });

  it('masks an IPv4 address and no other dotted number', () => {
    expect(mask('from 10.0.0.1 and 255.255.255.255')).toBe('from <ip> and <ip>');
    expect(mask('999.1.1.1')).toBe('999.1.1.1');
    expect(mask('1.2.3')).toBe('1.2.3');
  });

  it('masks a 12-digit number and no other length', () => {
    expect(mask('account 111111111111.')).toBe('account <account-id>.');
    expect(mask('11111111111')).toBe('11111111111');
    expect(mask('1111111111111')).toBe('1111111111111');
    expect(mask('id-111111111111-x')).toBe('id-<account-id>-x');
  });

  it('masks a run of 20 or more characters after key, token, or secret in any case', () => {
    expect(mask(`api_key=${TOKEN_RUN}`)).toBe('api_key=<redacted>');
    expect(mask(`Token: ${TOKEN_RUN}`)).toBe('Token: <redacted>');
    expect(mask(`"SECRET":"${TOKEN_RUN}"`)).toBe('"SECRET":"<redacted>"');
    expect(mask(`KEY ${TOKEN_RUN}${TOKEN_RUN}`)).toBe('KEY <redacted>');
  });

  it('leaves a shorter run, or a run with no separator, alone', () => {
    expect(mask('token=ABCDEFGHIJKLMNOPQRS')).toBe('token=ABCDEFGHIJKLMNOPQRS');
    expect(mask(`key${TOKEN_RUN}`)).toBe(`key${TOKEN_RUN}`);
    expect(mask(`key----${TOKEN_RUN}`)).toBe(`key----${TOKEN_RUN}`);
  });

  it('applies the patterns after the values', () => {
    const withValues = createMask({ values: { SESSION_SECRET: TOKEN_RUN } });
    expect(withValues(`secret=${TOKEN_RUN}`)).toBe('secret=${SESSION_SECRET}');
  });

  it('keeps every pattern free of a quantified group that holds a quantifier', () => {
    for (const { regex } of FIXED_PATTERNS) {
      // A nested quantifier looks like `(…+…)+`, `(…*…)*`, or `(…{n,}…){m,}`; the only
      // quantified group allowed is the IPv4 one, which holds no quantifier inside.
      expect(regex.source).not.toMatch(/\([^()]*[+*][^()]*\)[+*{]/);
      expect(regex.source).not.toMatch(/\([^()]*\{\d+,\d*\}[^()]*\)[+*{]/);
    }
  });
});

describe('PII withholding (Requirement 13.3)', () => {
  it('withholds a line that holds the local part, and only that line', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'jane.doe@example.org', { pii: true });
    expect(mask('first\nsent to jane.doe today\nlast')).toBe(`first\n${PII_WITHHELD}\nlast`);
    expect(PII_WITHHELD).toBe('line withheld (pii)');
  });

  it('matches the local part in any case', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'Jane.Doe@example.org', { pii: true });
    expect(mask('JANE.DOE')).toBe(PII_WITHHELD);
    expect(mask('jane.doe')).toBe(PII_WITHHELD);
  });

  it('masks the whole address as ${NAME} when it appears in full', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'jane.doe@example.org', { pii: true });
    expect(mask('mail jane.doe@example.org')).toBe('mail ${CONTACT_EMAIL}');
  });

  it('stops withholding when the Secret is released', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'jane.doe@example.org', { pii: true });
    mask.removeValue('CONTACT_EMAIL');
    expect(mask('sent to jane.doe today')).toBe('sent to jane.doe today');
  });

  it('does not withhold for a Secret that is not pii', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'jane.doe@example.org');
    expect(mask('sent to jane.doe today')).toBe('sent to jane.doe today');
  });

  it('is its own output, so withholding twice changes nothing', () => {
    const mask = createMask();
    mask.addValue('CONTACT_EMAIL', 'pii@example.org', { pii: true });
    expect(mask(mask('about pii'))).toBe(PII_WITHHELD);
  });

  it('uses a value with no @ whole as the local part', () => {
    const mask = createMask();
    mask.addValue('FULL_NAME', 'Jane Q Public', { pii: true });
    expect(mask('hello jane q public')).toBe(PII_WITHHELD);
  });
});

describe('output.mjs hook (Requirement 5.6)', () => {
  function capture() {
    const written = [];
    jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      written.push(['out', text]);
      return true;
    });
    jest.spyOn(process.stderr, 'write').mockImplementation((text) => {
      written.push(['err', text]);
      return true;
    });
    return written;
  }

  it('masks every printed line once installed', () => {
    const written = capture();
    const mask = installMask({ values: { ACCOUNT_ID: '123456789012', PREFIX: 'acme' } });
    expect(currentMask()).toBe(mask);
    line('account 123456789012');
    kv({ prefix: 'acme', ip: '10.1.2.3' });
    refused('argument 2: sha acme');
    warn('stale acme');
    stop(`token=${TOKEN_RUN}`);
    expect(written).toEqual([
      ['out', 'account ${ACCOUNT_ID}\n'],
      ['out', 'prefix=${PREFIX}\n'],
      ['out', 'ip=<ip>\n'],
      ['out', 'refused: argument 2: sha ${PREFIX}\n'],
      ['err', 'WARN: stale ${PREFIX}\n'],
      ['err', 'STOP: token=<redacted>\n']
    ]);
  });

  it('masks a Secret only while it is registered', () => {
    const written = capture();
    const mask = installMask();
    mask.addValue('API_PASSWORD', 'hunter2hunter2');
    line('pw hunter2hunter2');
    mask.removeValue('API_PASSWORD');
    line('pw hunter2hunter2');
    expect(written).toEqual([['out', 'pw ${API_PASSWORD}\n'], ['out', 'pw hunter2hunter2\n']]);
  });

  it('prints text unchanged after uninstallMask', () => {
    const written = capture();
    installMask({ values: { PREFIX: 'acme' } });
    uninstallMask();
    expect(currentMask()).toBeNull();
    line('acme');
    expect(written).toEqual([['out', 'acme\n']]);
    setMask(null);
  });
});

describe('P5: masking is idempotent and no value survives', () => {
  const valueArb = fc.stringMatching(/^v[ab]{2,6}$/);
  const triggerArb = fc.constantFrom('1.2.3.4', '123456789012', `token=${TOKEN_RUN}`, ' ', '\n');
  const fillerArb = fc.stringMatching(/^[ab .,:=-]{0,6}$/);

  it('holds for random values, overlapping values, and random text (50 runs)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(valueArb, { minLength: 1, maxLength: 5 }),
        fc.array(fc.nat({ max: 9 }), { minLength: 0, maxLength: 12 }),
        fc.array(fc.oneof(fillerArb, triggerArb), { minLength: 0, maxLength: 12 }),
        (values, picks, fragments) => {
          const mask = createMask();
          values.forEach((value, index) => mask.addValue(`VAL_${index}`, value));
          const parts = [];
          const length = Math.max(picks.length, fragments.length);
          for (let i = 0; i < length; i += 1) {
            if (i < fragments.length) {
              parts.push(fragments[i]);
            }
            if (i < picks.length) {
              parts.push(values[picks[i] % values.length]);
            }
          }
          const text = parts.join('');
          const once = mask(text);
          expect(mask(once)).toBe(once);
          for (const value of values) {
            expect(once.includes(value)).toBe(false);
          }
        }
      ),
      fcOptions()
    );
  });
});

describe('P6: a Derived name masks to its Expression (real masker)', () => {
  const word = fc.stringMatching(/^[a-z][a-z0-9]{1,8}[a-z0-9]$/);
  const region = fc.constantFrom('us-east-1', 'us-west-2', 'eu-west-1', 'ap-southeast-2', 'ca-central-1');
  const account = fc.stringMatching(/^[0-9]{12}$/);
  const template = fc.constantFrom('pipeline@2', 'pipeline-github@2');

  function maskFor(naming, ids) {
    return createMask({
      values: { PREFIX: ids.P, PROJECT_ID: ids.J, STAGE_ID: ids.S, REGION: ids.R, ACCOUNT_ID: ids.A },
      derived: naming.entries
    });
  }

  it('mask(name) == expression for every entry, for random valid P, J, S, R, A (50 runs)', () => {
    fc.assert(
      fc.property(word, word, word, region, account, template, (P, J, S, R, A, pipeline) => {
        const ids = { P, J, S, R, A };
        const naming = createNaming({
          table: TABLE,
          templates: { ...ALL_TEMPLATES, pipeline },
          names: SECTION_22.names,
          endpoints: SECTION_22.endpoints,
          ids
        });
        const mask = maskFor(naming, ids);
        for (const entry of naming.entries) {
          expect(mask(entry.value)).toBe(entry.expression);
        }
      }),
      fcOptions()
    );
  });

  it('holds for the fixed identifiers of the pilot and masks a name inside a longer line', () => {
    const ids = { P: 'acme', J: 'mcpapp', S: 'test', R: 'us-east-1', A: '111111111111' };
    const naming = createNaming({ table: TABLE, templates: ALL_TEMPLATES, names: SECTION_22.names, ids });
    const mask = maskFor(naming, ids);
    for (const entry of naming.entries) {
      expect(mask(entry.value)).toBe(entry.expression);
    }
    expect(mask('stack acme-mcpapp-test-application failed in 111111111111'))
      .toBe('stack ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application failed in ${ACCOUNT_ID}');
  });
});

describe('linear time (Requirement 13.4)', () => {
  const SIZE = 100 * 1024;

  function sized(unit) {
    return unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);
  }

  const INPUTS = {
    'plain text': sized('a'),
    'repeated eyJ starts': sized('eyJ'),
    'dotted eyJ segments': sized('eyJaaaaaaaa.'),
    'long JWT-like run': `eyJ${sized('A')}`,
    'repeated key separators': sized('key-'),
    'repeated token and a short run': sized('token=ABCDEFGHIJKLMNOPQRS '),
    'one long token run': `token=${sized('A')}`,
    'secret then long digit run': `secret ${sized('1')}`,
    'dotted digits': sized('1.'),
    'long digit run': sized('1'),
    'many near-IPs': sized('255.255.255.'),
    'newlines': sized('line of text\n')
  };

  it('masks each 100 KB input in under 200 ms, with values and a pii rule loaded', () => {
    const mask = createMask({
      values: {
        PREFIX: 'acme', PROJECT_ID: 'mcpapp', STAGE_ID: 'test', REGION: 'us-east-1', ACCOUNT_ID: '123456789012',
        PIPELINE_ARN: 'arn:aws:codepipeline:us-east-1:123456789012:acme-mcpapp-test-Pipeline',
        SESSION_PASSWORD: 'correct-horse-battery', CLOUDFRONT_DOMAIN: 'd111111abcdef8.cloudfront.net'
      },
      derived: [
        { value: 'acme-mcpapp-test-Build', expression: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build' },
        { value: 'acme-mcpapp-test-application', expression: '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application' }
      ]
    });
    mask.addValue('CONTACT_EMAIL', 'jane.doe@example.org', { pii: true });
    mask('warm up the regular expressions 10.0.0.1 123456789012 token=' + TOKEN_RUN);
    const slow = [];
    for (const [label, input] of Object.entries(INPUTS)) {
      const started = process.hrtime.bigint();
      const output = mask(input);
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      expect(typeof output).toBe('string');
      if (elapsedMs >= 200) {
        slow.push(`${label}: ${elapsedMs.toFixed(1)} ms`);
      }
    }
    expect(slow).toEqual([]);
  }, 60000);
});
