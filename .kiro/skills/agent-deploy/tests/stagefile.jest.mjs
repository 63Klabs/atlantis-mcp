// Tests for lib/stagefile.mjs (task 1.4, Requirements 3.1, 3.1.1, 3.2, 3.3, 3.4 path rules, 3.5)
// and property P4 in process.
//
// The spawning half of P4 (10 runs) is added in task 1.8. Every Stage file here is written at
// run time with fake values into a temporary project from makeProject(). No real Stage file is read.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Manifest } from '../scripts/lib/manifest.mjs';
import {
  MAX_STAGE_FILE_BYTES, REQUIRED_IDENTIFIERS, checkSecretPath, classifyAssignments, isIgnoredByGit,
  parseAssignment, parseStageText, readStageFile, reportStageFile, scanStageText
} from '../scripts/lib/stagefile.mjs';
import { defaultManifest, makeProject } from './helpers/project.mjs';

const manifest = new Manifest(defaultManifest());

const temps = [];
const projects = [];

function newProject(overrides) {
  const project = makeProject(overrides);
  projects.push(project);
  return project;
}

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ad-stagefile-'));
  temps.push(dir);
  return dir;
}

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

const VALID_TEXT = [
  '# a comment',
  '',
  'PREFIX=acme',
  'PROJECT_ID=demoapp',
  'STAGE_ID=test',
  'REGION=us-east-1',
  'ACCOUNT_ID=111111111111',
  'PROFILE=fake-test-profile',
  'MCP_API_KEY=ssm:/DEV/demoapp/test/mcp-api-key',
  ''
].join('\n');

afterEach(() => {
  jest.restoreAllMocks();
  while (temps.length > 0) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

describe('parseAssignment', () => {
  it.each([
    ['REGION=us-east-1', 'REGION', 'us-east-1'],
    ['REGION="us-east-1"', 'REGION', 'us-east-1'],
    ["REGION='us-east-1'", 'REGION', 'us-east-1'],
    ['A_1=', 'A_1', ''],
    ['A=""', 'A', ''],
    ["A=''", 'A', ''],
    ['A="x;y"', 'A', 'x;y'],
    ["A='x;y'", 'A', 'x;y'],
    ['A="it\'s"', 'A', "it's"],
    ["A='say \"hi\"'", 'A', 'say "hi"'],
    ['A=a=b', 'A', 'a=b'],
    ['A=has space', 'A', 'has space'],
    ['A=tab\there', 'A', 'tab\there'],
    ['A=ssm:/DEV/app/KEY', 'A', 'ssm:/DEV/app/KEY']
  ])('accepts %j', (text, name, value) => {
    expect(parseAssignment(text)).toEqual({ name, value });
  });

  it.each([
    ['a command substitution', 'A=$(whoami)'],
    ['a command substitution inside double quotes', 'A="$(whoami)"'],
    ['a command substitution inside single quotes', "A='$(whoami)'"],
    ['a backtick', 'A=`whoami`'],
    ['a backtick inside quotes', 'A="`whoami`"'],
    ['an expansion', 'A=${HOME}'],
    ['an expansion inside quotes', 'A="${HOME}"'],
    ['an unquoted semicolon', 'A=x;y'],
    ['an unquoted semicolon after a quoted part', 'A="x";touch y'],
    ['an unquoted semicolon before a quoted part', 'A=x;"y"'],
    ['an export prefix', 'export A=b'],
    ['an export prefix without a space', 'exportA=b'],
    ['a lower-case name', 'a=b'],
    ['a name that starts with a digit', '1A=b'],
    ['a line with no equals sign', 'JUST_A_NAME'],
    ['a space before the name', ' A=b'],
    ['a space before the equals sign', 'A =b'],
    ['an indented comment', '  # not a comment'],
    ['an opening quote with no closing quote', 'A="abc'],
    ['a lone quote', 'A="'],
    ['a quote pair around a quote', 'A="x"y"'],
    ['two quoted parts', 'A="x" "y"'],
    ['a NUL character', 'A=x\0y'],
    ['an escape character', 'A=x\u001by'],
    ['a carriage return inside the value', 'A=x\ry']
  ])('refuses %s', (_label, text) => {
    expect(parseAssignment(text)).toBeNull();
  });
});

describe('scanStageText', () => {
  it('skips blank lines and # comment lines', () => {
    const { assignments, badLines } = scanStageText('# one\n\n   \t\nA=1\n#B=2\n');
    expect(badLines).toEqual([]);
    expect(assignments).toEqual([{ lineNumber: 4, name: 'A', value: '1' }]);
  });

  it('accepts CRLF line breaks and no final newline', () => {
    const { assignments, badLines } = scanStageText('A=1\r\nB=2');
    expect(badLines).toEqual([]);
    expect(assignments.map((entry) => entry.value)).toEqual(['1', '2']);
  });

  it('lists each refused line by its 1-based number, and nothing else', () => {
    const { assignments, badLines } = scanStageText('A=1\nB=$(x)\n# c\nexport C=3\nD=4\nE=`y`\n');
    expect(badLines).toEqual([2, 4, 6]);
    expect(assignments.map((entry) => entry.name)).toEqual(['A', 'D']);
  });

  it('refuses a name defined twice, at the second line', () => {
    expect(scanStageText('A=1\nB=2\nA=3\n').badLines).toEqual([3]);
  });

  it('refuses a byte order mark at the start of the file', () => {
    expect(scanStageText('\uFEFFA=1\n').badLines).toEqual([1]);
  });
});

describe('checkSecretPath', () => {
  const roots = ['/DEV/'];

  it.each([
    '/DEV/app/test/KEY',
    '/DEV/a',
    '/DEV/acme-demoapp-test/MCP_API_KEY',
    '/DEV/shared.key/value'
  ])('accepts %s', (path) => {
    expect(checkSecretPath(path, roots)).toBe(true);
  });

  it.each([
    ['outside every root', '/OTHER/app/KEY'],
    ['only the root', '/DEV/'],
    ['a path that has no leading slash', 'DEV/app/KEY'],
    ['a parent segment', '/DEV/../PROD/KEY'],
    ['a trailing parent segment', '/DEV/app/..'],
    ['a double dot inside a name', '/DEV/app..x/KEY'],
    ['a space', '/DEV/app KEY'],
    ['a semicolon', '/DEV/app;KEY'],
    ['a dollar sign', '/DEV/$HOME'],
    ['a wildcard', '/DEV/app/*'],
    ['an empty path', ''],
    ['a root prefix without a slash', '/DEVELOPER/app']
  ])('refuses %s', (_label, path) => {
    expect(checkSecretPath(path, roots)).toBe(false);
  });

  it('refuses every path when the Manifest lists no root', () => {
    expect(checkSecretPath('/DEV/app/KEY', [])).toBe(false);
  });

  it('accepts a path under any listed root', () => {
    expect(checkSecretPath('/SHARED/app/KEY', ['/DEV/', '/SHARED/'])).toBe(true);
  });

  it('is not a check for TEST or PROD segments, which secrets.mjs does', () => {
    expect(checkSecretPath('/DEV/TEST/KEY', roots)).toBe(true);
  });
});

describe('classification', () => {
  it('accepts a complete Stage file and classes each name', () => {
    const text = `${VALID_TEXT}AGENT_TEST_EMAIL=ssm:/DEV/demoapp/test/agent-test-email\n`;
    const result = parseStageText(text, manifest);
    expect(result.ok).toBe(true);
    expect(result.stops).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(Object.fromEntries(result.identifiers)).toEqual({
      PREFIX: 'acme',
      PROJECT_ID: 'demoapp',
      STAGE_ID: 'test',
      REGION: 'us-east-1',
      ACCOUNT_ID: '111111111111',
      PROFILE: 'fake-test-profile'
    });
    expect(Object.fromEntries(result.references)).toEqual({
      MCP_API_KEY: { class: 'secret', path: '/DEV/demoapp/test/mcp-api-key' },
      AGENT_TEST_EMAIL: { class: 'pii', path: '/DEV/demoapp/test/agent-test-email' }
    });
    expect(result.overrides.size).toBe(0);
  });

  it('requires exactly the six identifiers of Requirement 3.2', () => {
    expect([...REQUIRED_IDENTIFIERS]).toEqual(['PREFIX', 'PROJECT_ID', 'STAGE_ID', 'REGION', 'ACCOUNT_ID', 'PROFILE']);
  });

  it.each(REQUIRED_IDENTIFIERS)('refuses a Stage file that does not define %s', (name) => {
    const text = VALID_TEXT.split('\n').filter((entry) => !entry.startsWith(`${name}=`)).join('\n');
    const result = parseStageText(text, manifest);
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual([`${name} is not defined`]);
  });

  it('refuses an identifier with an empty value', () => {
    const result = parseStageText(VALID_TEXT.replace('REGION=us-east-1', 'REGION='), manifest);
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['REGION is not defined']);
  });

  it('keeps an identifier the Manifest lists, even when it is not one of the six', () => {
    const extra = new Manifest({
      ...defaultManifest(),
      variables: { ...defaultManifest().variables, EXTRA_ID: { class: 'identifier' } }
    });
    const result = parseStageText(`${VALID_TEXT}EXTRA_ID=value\n`, extra);
    expect(result.ok).toBe(true);
    expect(result.identifiers.get('EXTRA_ID')).toBe('value');
  });

  it.each([
    ['a plain value', 'MCP_API_KEY=plain-text-secret'],
    ['an empty value', 'MCP_API_KEY='],
    ['a capital prefix', 'MCP_API_KEY=SSM:/DEV/app/KEY'],
    ['a space before the prefix', 'MCP_API_KEY=" ssm:/DEV/app/KEY"']
  ])('prints the ssm: stop for a secret with %s', (_label, assignment) => {
    const text = VALID_TEXT.replace(/MCP_API_KEY=.*/, assignment);
    const result = parseStageText(text, manifest);
    expect(result.ok).toBe(false);
    expect(result.stops[0]).toBe('MCP_API_KEY must be an ssm: reference');
  });

  it('refuses a pii value that is not an ssm: reference', () => {
    const result = parseStageText(`${VALID_TEXT}AGENT_TEST_EMAIL=person@example.invalid\n`, manifest);
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['AGENT_TEST_EMAIL must be an ssm: reference']);
  });

  it.each([
    ['outside every SSM root', 'ssm:/OTHER/app/KEY'],
    ['a parent segment', 'ssm:/DEV/../PROD/KEY'],
    ['a character outside the pattern', 'ssm:/DEV/app key'],
    ['a space after the prefix', 'ssm: /DEV/app/KEY'],
    ['only the root', 'ssm:/DEV/'],
    ['no path', 'ssm:']
  ])('refuses a secret reference with %s', (_label, value) => {
    const result = parseStageText(VALID_TEXT.replace(/MCP_API_KEY=.*/, `MCP_API_KEY=${value}`), manifest);
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['MCP_API_KEY is not an allowed SSM path']);
  });

  it('flags an override the Manifest lists and keeps its value', () => {
    const result = parseStageText(`${VALID_TEXT}PIPELINE_ARN=arn:aws:codepipeline:us-east-1:111111111111:x\n`, manifest);
    expect(result.ok).toBe(true);
    expect([...result.overrides.keys()]).toEqual(['PIPELINE_ARN']);
    expect(result.overrides.get('PIPELINE_ARN')).toContain('codepipeline');
    expect(result.warnings).toEqual([]);
  });

  it('warns about an unknown name and ignores it', () => {
    const result = parseStageText(`${VALID_TEXT}SURPRISE_NAME=1\n`, manifest);
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual(['unknown name SURPRISE_NAME']);
    expect(result.identifiers.has('SURPRISE_NAME')).toBe(false);
    expect(result.overrides.has('SURPRISE_NAME')).toBe(false);
  });

  it('accepts a secret the Manifest assigns to another Stage (the Stage checks are task 2.3)', () => {
    const result = parseStageText(`${VALID_TEXT}AGENT_TEST_EMAIL=ssm:/DEV/demoapp/beta/agent-test-email\n`, manifest);
    expect(result.ok).toBe(true);
  });

  it('holds no value when the result is not ok', () => {
    const result = parseStageText(VALID_TEXT.replace(/MCP_API_KEY=.*/, 'MCP_API_KEY=plain'), manifest);
    expect(result.ok).toBe(false);
    expect(result.identifiers.size).toBe(0);
    expect(result.references.size).toBe(0);
    expect(result.overrides.size).toBe(0);
  });

  it('names the line number only for a refused line', () => {
    const result = parseStageText(`${VALID_TEXT}LEAK=$(echo super-secret-value)\n`, manifest);
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file line 10 is not allowed']);
    expect(JSON.stringify(result)).not.toContain('super-secret-value');
  });

  it('classifyAssignments takes assignments from scanStageText', () => {
    const { assignments } = scanStageText(VALID_TEXT);
    expect(classifyAssignments(assignments, manifest).ok).toBe(true);
  });
});

describe('readStageFile', () => {
  it('reads a valid Stage file from a temporary project', () => {
    const project = newProject();
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(true);
    expect(result.identifiers.get('STAGE_ID')).toBe('test');
    expect(result.references.get('MCP_API_KEY').path).toBe('/DEV/demoapp/test/mcp-api-key');
    expect(result.warnings).toEqual([]);
  });

  it('reads the Stage named, not another', () => {
    const project = newProject();
    const result = readStageFile({ manifest, stageName: 'beta', projectRoot: project.root });
    expect(result.ok).toBe(true);
    expect(result.identifiers.get('STAGE_ID')).toBe('beta');
    expect(result.references.has('AGENT_TEST_EMAIL')).toBe(false);
  });

  it('defaults the project root to AD_PROJECT_ROOT', () => {
    const project = newProject();
    const saved = process.env.AD_PROJECT_ROOT;
    process.env.AD_PROJECT_ROOT = project.root;
    try {
      expect(readStageFile({ manifest, stageName: 'test' }).ok).toBe(true);
    } finally {
      if (saved === undefined) {
        delete process.env.AD_PROJECT_ROOT;
      } else {
        process.env.AD_PROJECT_ROOT = saved;
      }
    }
  });

  it('throws RangeError for a Stage the Manifest does not define', () => {
    expect(() => readStageFile({ manifest, stageName: 'prod', projectRoot: tempDir() })).toThrow(RangeError);
  });

  it.each([0o640, 0o604, 0o660, 0o644, 0o666, 0o610, 0o601])('refuses mode %o (group or other bits)', (mode) => {
    const project = newProject({ stageModes: { test: mode } });
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file mode allows group or other access']);
    expect(result.identifiers.size).toBe(0);
  });

  it.each([0o600, 0o400, 0o700])('accepts mode %o (owner bits only)', (mode) => {
    const project = newProject({ stageModes: { test: mode } });
    expect(readStageFile({ manifest, stageName: 'test', projectRoot: project.root }).ok).toBe(true);
  });

  it('refuses a file that git does not ignore', () => {
    const project = newProject({ gitignore: 'something-else\n' });
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file is not ignored by git']);
  });

  it('refuses a file that git tracks, even when a pattern matches it', () => {
    const project = newProject();
    execFileSync('git', ['add', '-f', '.env-test'], { cwd: project.root, stdio: 'ignore', timeout: 30000 });
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file is not ignored by git']);
  });

  it('refuses a project that is not a git repository', () => {
    const dir = tempDir();
    writeFileSync(join(dir, '.env-test'), VALID_TEXT);
    chmodSync(join(dir, '.env-test'), 0o600);
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: dir });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file is not ignored by git']);
  });

  it('checks the mode before it checks git', () => {
    const project = newProject({ gitignore: 'something-else\n', stageModes: { test: 0o644 } });
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.stops).toEqual(['stage file mode allows group or other access']);
  });

  it('reports a missing file', () => {
    const dir = tempDir();
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: dir });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file not found']);
  });

  it('refuses a directory in place of the file', () => {
    const dir = tempDir();
    mkdirSync(join(dir, '.env-test'));
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: dir });
    expect(result.stops).toEqual(['stage file is not a regular file']);
  });

  it('refuses a Stage file path that leaves the project', () => {
    const project = newProject();
    const outside = new Manifest({
      ...defaultManifest(),
      stages: { test: { branch: 'test', file: '../outside', stageId: '^test$', deployEnvironment: 'TEST' } }
    });
    const result = readStageFile({ manifest: outside, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file is outside the project']);
  });

  it('refuses a file larger than the limit before reading it', () => {
    const project = newProject({ stageValues: { test: { PADDING: 'x'.repeat(MAX_STAGE_FILE_BYTES) } } });
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file is too large']);
  });

  it('prints a line number only for a refused line, and never creates the file a value names', () => {
    const project = newProject();
    const marker = join(project.tmp, 'marker');
    writeFileSync(project.stageFile('test'), `${VALID_TEXT}EVIL=$(touch ${marker})\n`);
    const result = readStageFile({ manifest, stageName: 'test', projectRoot: project.root });
    expect(result.ok).toBe(false);
    expect(result.stops).toEqual(['stage file line 10 is not allowed']);
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('isIgnoredByGit', () => {
  it('is true for an ignored, untracked file and false for another', () => {
    const project = newProject();
    expect(isIgnoredByGit(project.root, '.env-test')).toBe(true);
    expect(isIgnoredByGit(project.root, 'README.md')).toBe(false);
  });

  it('does not read a path as a git option', () => {
    const project = newProject();
    expect(isIgnoredByGit(project.root, '--stdin')).toBe(false);
  });
});

describe('reportStageFile', () => {
  function capture() {
    const out = [];
    const err = [];
    jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out.push(String(text));
      return true;
    });
    jest.spyOn(process.stderr, 'write').mockImplementation((text) => {
      err.push(String(text));
      return true;
    });
    return { out, err };
  }

  it('prints override: <NAME> once for each override, to stdout, with no value', () => {
    const { out, err } = capture();
    const text = `${VALID_TEXT}PIPELINE_ARN=value-that-must-not-print\nMCP_ENDPOINT=another-hidden-value\n`;
    const result = parseStageText(text, manifest);
    expect(reportStageFile(result)).toBe(true);
    expect(out).toEqual(['override: PIPELINE_ARN\n', 'override: MCP_ENDPOINT\n']);
    expect(err).toEqual([]);
  });

  it('prints WARN for an unknown name on stderr', () => {
    const { out, err } = capture();
    expect(reportStageFile(parseStageText(`${VALID_TEXT}SURPRISE_NAME=1\n`, manifest))).toBe(true);
    expect(err).toEqual(['WARN: unknown name SURPRISE_NAME\n']);
    expect(out).toEqual([]);
  });

  it('prints the exact STOP for a secret that is not an ssm: reference', () => {
    const { out, err } = capture();
    const result = parseStageText(VALID_TEXT.replace(/MCP_API_KEY=.*/, 'MCP_API_KEY=plain'), manifest);
    expect(reportStageFile(result)).toBe(false);
    expect(err).toEqual(['STOP: MCP_API_KEY must be an ssm: reference\n']);
    expect(out).toEqual([]);
  });

  it('prints no override line when the file is refused', () => {
    const { out, err } = capture();
    const result = parseStageText(`${VALID_TEXT}PIPELINE_ARN=x\nBAD=$(x)\n`, manifest);
    expect(reportStageFile(result)).toBe(false);
    expect(out).toEqual([]);
    expect(err).toEqual(['STOP: stage file line 11 is not allowed\n']);
  });
});

describe('P4: Stage file data is never run as code (in process)', () => {
  const FRAGMENTS = ['abc', '$(touch MARKER)', '`touch MARKER`', ';touch MARKER', '; touch MARKER', '${MARKER}', '"', "'", ' ', '\\', '&&', '|'];

  it('P4: lines built from injection fragments never create the marker, and are never accepted with one', () => {
    const dir = tempDir();
    const marker = join(dir, 'marker');
    fc.assert(
      fc.property(
        fc.constantFrom('', 'export '),
        fc.constantFrom('', '"', "'"),
        fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 5 }),
        (prefix, quote, fragments) => {
          const body = fragments.join('').replaceAll('MARKER', marker);
          const text = `${prefix}FOO=${quote}${body}${quote}`;
          const parsed = parseAssignment(text);
          const result = parseStageText(`${text}\n`, manifest);
          expect(existsSync(marker)).toBe(false);
          expect(parsed === null).toBe(scanStageText(text).badLines.length > 0);
          if (prefix !== '') {
            expect(parsed).toBeNull();
          }
          if (parsed !== null) {
            // An accepted value holds nothing a shell would act on.
            const raw = text.slice('FOO='.length);
            expect(raw.includes('$(') || raw.includes('`') || raw.includes('${')).toBe(false);
            if (!(raw.length >= 2 && raw[0] === raw.at(-1) && (raw[0] === '"' || raw[0] === "'"))) {
              expect(raw.includes(';')).toBe(false);
            }
          }
          // The text of a refused line never reaches the result.
          expect(JSON.stringify(result)).not.toContain(marker);
        }
      ),
      fcOptions()
    );
  });

  it('P4: a line with a command substitution, a backtick, or an expansion is always refused', () => {
    const dir = tempDir();
    const marker = join(dir, 'marker');
    fc.assert(
      fc.property(
        fc.constantFrom('', '"', "'"),
        fc.constantFrom('$(touch MARKER)', '`touch MARKER`', '${MARKER}'),
        fc.string({ maxLength: 8 }).filter((text) => !/[\n\r]/.test(text)),
        fc.string({ maxLength: 8 }).filter((text) => !/[\n\r]/.test(text)),
        (quote, injection, before, after) => {
          const value = `${quote}${before}${injection.replaceAll('MARKER', marker)}${after}${quote}`;
          expect(parseAssignment(`FOO=${value}`)).toBeNull();
          expect(existsSync(marker)).toBe(false);
        }
      ),
      fcOptions()
    );
  });

  it('P4: a safe value is accepted with or without one pair of quotes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('', '"', "'"),
        fc.array(fc.constantFrom(...'abcXYZ012_.:/-'), { maxLength: 20 }).map((chars) => chars.join('')),
        (quote, value) => {
          expect(parseAssignment(`FOO=${quote}${value}${quote}`)).toEqual({ name: 'FOO', value });
        }
      ),
      fcOptions()
    );
  });
});
