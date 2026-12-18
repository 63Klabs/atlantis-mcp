// Tests for lib/args.mjs (task 1.2, Requirements 1.6, 5.4, 5.5) and property P3 in process.
//
// The spawning half of P3, every operation's arity, and exit 2 with an empty fake aws log are
// added in task 1.8.
import { afterEach, describe, expect, it } from '@jest/globals';
import fc from 'fast-check';
import {
  mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ARG_TYPES, ArgError, MANIFEST_KEYED_TYPES, validateArg, validateArgs, validators
} from '../scripts/lib/args.mjs';
import { makeProject } from './helpers/project.mjs';

const SHA = 'a'.repeat(40);
const EXEC_ID = '0123abcd-4567-89ab-cdef-0123456789ab';
const MANIFEST = {
  package: ['mcp-lambda', 'repo-checks'],
  requestId: ['discover'],
  patternSet: ['build', 'postDeploy'],
  extension: ['schema-drift'],
  namespaceId: ['app'],
  dimensionSetId: ['function'],
  keySetId: ['readEnv']
};
const acceptAll = () => true;
const ctx = { manifest: MANIFEST, verifyRef: acceptAll };

const temps = [];
const projects = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ad-args-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

describe('argument types', () => {
  it('has one validator per type of design.md Section 3, plus the four the registry adds', () => {
    expect([...ARG_TYPES].sort()).toEqual([
      'action', 'deployEnvironment', 'deploymentId', 'dimensionSetId', 'execId', 'extension',
      'extensionOp', 'keySetId', 'logicalId', 'metricName', 'msgFile', 'namespaceId', 'package',
      'packageOrAll', 'patternSet', 'polls', 'ref', 'requestId', 'sha', 'specDir', 'stackKind', 'time'
    ]);
    for (const type of MANIFEST_KEYED_TYPES) {
      expect(validators).toHaveProperty(type);
    }
  });

  it('accepts the registry types only in their own form', () => {
    expect(validateArg('metricName', 'Invocations', ctx).ok).toBe(true);
    expect(validateArg('metricName', 'Invocations;x', ctx).ok).toBe(false);
    expect(validateArg('metricName', '-Invocations', ctx).ok).toBe(false);
    expect(validateArg('deployEnvironment', 'TEST', ctx).ok).toBe(true);
    expect(validateArg('deployEnvironment', 'test', ctx).ok).toBe(false);
    expect(validateArg('extensionOp', 'drill_shift', ctx).ok).toBe(true);
    expect(validateArg('extensionOp', 'Drill', ctx).ok).toBe(false);
    expect(validateArg('packageOrAll', 'all', ctx).ok).toBe(true);
    expect(validateArg('packageOrAll', 'mcp-lambda', ctx).ok).toBe(true); // a Manifest package key
    expect(validateArg('packageOrAll', 'no-such-package', ctx).ok).toBe(false);
    expect(validateArg('packageOrAll', 'ALL', ctx).ok).toBe(false);
  });

  const samples = {
    sha: { valid: [SHA, '0123456789abcdef0123456789abcdef01234567'], invalid: ['', 'A'.repeat(40), 'a'.repeat(39), 'a'.repeat(41), `${'a'.repeat(39)}g`, `${SHA}\n`, 7, undefined] },
    execId: { valid: [EXEC_ID, '-'.repeat(36), 'f'.repeat(36)], invalid: ['', EXEC_ID.toUpperCase(), EXEC_ID.slice(1), `${EXEC_ID}0`, `${EXEC_ID.slice(0, 35)}g`, `${EXEC_ID}\n`] },
    deploymentId: { valid: ['d-ABCDEFGHI', 'd-012345678'], invalid: ['', 'd-abcdefghi', 'd-ABCDEFGH', 'd-ABCDEFGHIJ', 'D-ABCDEFGHI', 'd-ABCDEFGH_'] },
    time: {
      valid: ['1797416100000', '2026-12-16T10:15:00Z', '2026-12-16T10:15:00+00:00', '2028-02-29T23:59:59Z'],
      invalid: ['', '179741610000', '17974161000000', '2026-12-16T10:15:00', '2026-12-16 10:15:00Z', '2026-12-16T10:15:00+01:00',
        '2026-12-16T10:15Z', '2026-13-01T00:00:00Z', '2026-02-30T00:00:00Z', '2027-02-29T00:00:00Z', '2026-12-16T24:00:00Z', '2026-12-16T10:15:60Z', '2026-12-16T10:15:00Z\n']
    },
    polls: { valid: ['1', '7', '15'], invalid: ['', '0', '16', '-1', '01', '1.5', '1e1', ' 5', '5 ', 'five'] },
    action: { valid: ['Build', 'PostDeploy'], invalid: ['', 'build', 'Deploy', 'Build ', 'Build\n', 'Build;ls'] },
    stackKind: { valid: ['application', 'network', 'pipeline'], invalid: ['', 'Application', 'storage', 'network;', 'pipeline\n'] },
    logicalId: { valid: ['A', 'ReadFunction', 'a1', `A${'b'.repeat(254)}`], invalid: ['', '1abc', 'a-b', 'a_b', 'a b', `A${'b'.repeat(255)}`, 'a;b', 'a\nb'] },
    package: { valid: MANIFEST.package, invalid: ['', 'other', 'mcp-lambda;', 'MCP-LAMBDA', '__proto__', 'constructor', 'toString'] },
    requestId: { valid: MANIFEST.requestId, invalid: ['', 'Discover', 'discover ', 'mcp'] },
    patternSet: { valid: MANIFEST.patternSet, invalid: ['', 'Build', 'deploy'] },
    extension: { valid: MANIFEST.extension, invalid: ['', 'schema', 'schema-drift\n'] },
    namespaceId: { valid: MANIFEST.namespaceId, invalid: ['', 'App', 'namespace'] },
    dimensionSetId: { valid: MANIFEST.dimensionSetId, invalid: ['', 'Function', 'dims'] },
    keySetId: { valid: MANIFEST.keySetId, invalid: ['', 'readenv', 'env'] },
    ref: { valid: ['dev', 'origin/dev', 'feature/a-b_c.1', 'v1.2.3', 'a'.repeat(200)], invalid: ['', '-dev', '--upload-pack=x', 'a'.repeat(201), 'dev;ls', 'dev x', 'dev\n', 'dev..test', 'HEAD@{1}', 'a$(b)'] }
  };

  for (const [type, { valid, invalid }] of Object.entries(samples)) {
    it(`${type}: accepts valid samples and refuses invalid ones`, () => {
      for (const value of valid) {
        expect({ type, value, ok: validateArg(type, value, ctx).ok }).toEqual({ type, value, ok: true });
      }
      for (const value of invalid) {
        // ref `dev..test` is stopped by git, not by the pattern; the stub verifier here accepts
        // everything, so that sample is checked with the real verifier in the ref tests below.
        if (type === 'ref' && value === 'dev..test') {
          continue;
        }
        expect({ type, value, ok: validateArg(type, value, ctx).ok }).toEqual({ type, value, ok: false });
      }
    });
  }

  it('parses time to epoch milliseconds in both forms', () => {
    expect(validateArg('time', '1797416100000').value).toBe(1797416100000);
    expect(validateArg('time', '2026-12-16T10:15:00Z').value).toBe(1797416100000);
    expect(validateArg('time', '2026-12-16T10:15:00+00:00').value).toBe(1797416100000);
  });

  it('parses polls to a number', () => {
    expect(validateArg('polls', '15').value).toBe(15);
  });

  it('refuses every Manifest-keyed type when the Manifest view has no such property', () => {
    for (const type of MANIFEST_KEYED_TYPES) {
      expect(validateArg(type, 'mcp-lambda', {}).ok).toBe(false);
      expect(validateArg(type, 'mcp-lambda', { manifest: {} }).ok).toBe(false);
    }
  });

  it('throws a RangeError for an unknown type (a registry error)', () => {
    expect(() => validateArg('nonsense', 'x', ctx)).toThrow(RangeError);
    expect(() => validateArg('toString', 'x', ctx)).toThrow(RangeError);
  });
});

describe('ref', () => {
  it('runs git rev-parse --verify in the project', () => {
    const project = makeProject();
    projects.push(project);
    const real = { projectRoot: project.root };
    expect(validateArg('ref', 'dev', real)).toEqual({ ok: true, value: 'dev' });
    expect(validateArg('ref', 'HEAD', real).ok).toBe(true);
    expect(validateArg('ref', 'no-such-branch', real).ok).toBe(false);
    expect(validateArg('ref', 'dev..test', real).ok).toBe(false);
  });

  it('does not call git for a ref that fails the pattern', () => {
    const calls = [];
    const spy = {
      verifyRef: (ref) => {
        calls.push(ref);
        return true;
      }
    };
    expect(validateArg('ref', '--upload-pack=x', spy).ok).toBe(false);
    expect(validateArg('ref', 'a;b', spy).ok).toBe(false);
    expect(calls).toEqual([]);
    expect(validateArg('ref', 'dev', spy).ok).toBe(true);
    expect(calls).toEqual(['dev']);
  });
});

describe('msgFile', () => {
  function setup() {
    const base = tempDir();
    const root = join(base, 'project');
    const runState = join(root, '.agent-run', '20261216t101500z');
    mkdirSync(runState, { recursive: true });
    mkdirSync(join(base, 'outside'), { recursive: true });
    writeFileSync(join(runState, 'msg.txt'), 'message\n');
    writeFileSync(join(base, 'outside', 'other.txt'), 'other\n');
    mkdirSync(join(runState, 'sub'));
    symlinkSync(join(base, 'outside', 'other.txt'), join(runState, 'link-out.txt'));
    symlinkSync(join(runState, 'msg.txt'), join(runState, 'link-in.txt'));
    return { base, root, runState, context: { projectRoot: root, runStateDir: runState } };
  }

  it('accepts a regular file under the Run state, as an absolute or a root-relative path', () => {
    const { runState, context } = setup();
    expect(validateArg('msgFile', join(runState, 'msg.txt'), context).ok).toBe(true);
    expect(validateArg('msgFile', '.agent-run/20261216t101500z/msg.txt', context).ok).toBe(true);
    expect(validateArg('msgFile', join(runState, 'link-in.txt'), context).value).toMatch(/msg\.txt$/);
  });

  it('refuses a missing file, a directory, the Run state itself, and any path outside it', () => {
    const { base, runState, context } = setup();
    expect(validateArg('msgFile', join(runState, 'missing.txt'), context).ok).toBe(false);
    expect(validateArg('msgFile', join(runState, 'sub'), context).ok).toBe(false);
    expect(validateArg('msgFile', runState, context).ok).toBe(false);
    expect(validateArg('msgFile', join(base, 'outside', 'other.txt'), context).ok).toBe(false);
    expect(validateArg('msgFile', join(runState, '..', '..', '..', 'outside', 'other.txt'), context).ok).toBe(false);
    expect(validateArg('msgFile', '', context).ok).toBe(false);
    expect(validateArg('msgFile', `${join(runState, 'msg.txt')}\0`, context).ok).toBe(false);
  });

  it('refuses a symlink that points out of the Run state', () => {
    const { runState, context } = setup();
    expect(validateArg('msgFile', join(runState, 'link-out.txt'), context).ok).toBe(false);
  });

  it('refuses everything when there is no Run state', () => {
    const { runState, root } = setup();
    expect(validateArg('msgFile', join(runState, 'msg.txt'), { projectRoot: root }).ok).toBe(false);
  });
});

describe('specDir', () => {
  function setup() {
    const base = tempDir();
    const root = join(base, 'project');
    mkdirSync(join(root, '.kiro', 'specs', '0-0-8-agent-deploy-kit'), { recursive: true });
    mkdirSync(join(root, '.kiro', 'other'), { recursive: true });
    writeFileSync(join(root, '.kiro', 'specs', 'notes.md'), 'x\n');
    symlinkSync(join(root, '.kiro', 'other'), join(root, '.kiro', 'specs', 'link-out'));
    return { root, context: { projectRoot: root } };
  }

  it('accepts a directory under .kiro/specs/, relative or absolute', () => {
    const { root, context } = setup();
    expect(validateArg('specDir', '.kiro/specs/0-0-8-agent-deploy-kit', context).ok).toBe(true);
    expect(validateArg('specDir', '.kiro/specs/0-0-8-agent-deploy-kit/', context).ok).toBe(true);
    expect(validateArg('specDir', join(root, '.kiro', 'specs', '0-0-8-agent-deploy-kit'), context).ok).toBe(true);
  });

  it('refuses a file, .kiro/specs itself, a missing directory, and paths that leave .kiro/specs', () => {
    const { context } = setup();
    for (const value of ['.kiro/specs/notes.md', '.kiro/specs', '.kiro/specs/missing', '.kiro/other', '.kiro/specs/..', '.kiro/specs/../other', '..', '/', '', '.kiro/specs/link-out']) {
      expect({ value, ok: validateArg('specDir', value, context).ok }).toEqual({ value, ok: false });
    }
  });
});

describe('validateArgs', () => {
  it('returns parsed values in order', () => {
    expect(validateArgs(['execId', 'polls'], [EXEC_ID, '3'], ctx)).toEqual([EXEC_ID, 3]);
    expect(validateArgs([], [], ctx)).toEqual([]);
  });

  it('names the position and type of the first bad argument and never holds the argument', () => {
    const secretLooking = 'AKIA-not-a-sha-1234567890';
    let error;
    try {
      validateArgs(['execId', 'sha'], [EXEC_ID, secretLooking], ctx);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ArgError);
    expect(error.message).toBe('argument 2: sha');
    expect(error.position).toBe(2);
    expect(error.type).toBe('sha');
    expect(JSON.stringify(error)).not.toContain(secretLooking);
    expect(error.stack).not.toContain(secretLooking);
  });

  it('refuses a missing and an extra argument by position', () => {
    expect(() => validateArgs(['sha', 'polls'], [SHA], ctx)).toThrow('argument 2: missing');
    expect(() => validateArgs(['sha'], [SHA, 'extra'], ctx)).toThrow('argument 2: unexpected');
    expect(() => validateArgs([], ['extra'], ctx)).toThrow('argument 1: unexpected');
  });
});

// P3 (in process, 50 runs). The spawning half is added in task 1.8.
describe('Property P3: argument refusal', () => {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  const options = { numRuns: 50, seed, verbose: 1 };
  const FRAGMENTS = [';', '$(', '`', '|', '&&', '\n', '--'];
  const METACHARACTERS = [';', '$(', '`', '|', '&', '\n'];

  const text = fc.array(
    fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom(...FRAGMENTS), fc.constantFrom('a', 'd-', '0', 'F', 'Build', ' ')),
    { maxLength: 8 }
  ).map((parts) => parts.join(''));

  // The oracle restates the Section 3 patterns on its own, so a drift in args.mjs shows up.
  const oracles = {
    sha: (s) => /^[0-9a-f]{40}$/.test(s),
    execId: (s) => /^[0-9a-f-]{36}$/.test(s),
    deploymentId: (s) => /^d-[A-Z0-9]{9}$/.test(s),
    polls: (s) => /^[0-9]+$/.test(s) && Number(s) >= 1 && Number(s) <= 15 && String(Number(s)) === s,
    action: (s) => s === 'Build' || s === 'PostDeploy',
    stackKind: (s) => ['application', 'network', 'pipeline'].includes(s),
    logicalId: (s) => /^[A-Za-z][A-Za-z0-9]{0,254}$/.test(s),
    ref: (s) => /^[A-Za-z0-9._/-]{1,200}$/.test(s) && !s.startsWith('-'),
    package: (s) => MANIFEST.package.includes(s),
    requestId: (s) => MANIFEST.requestId.includes(s),
    patternSet: (s) => MANIFEST.patternSet.includes(s),
    extension: (s) => MANIFEST.extension.includes(s),
    namespaceId: (s) => MANIFEST.namespaceId.includes(s),
    dimensionSetId: (s) => MANIFEST.dimensionSetId.includes(s),
    keySetId: (s) => MANIFEST.keySetId.includes(s)
  };

  it('accepts exactly what the Section 3 pattern accepts', () => {
    for (const [type, oracle] of Object.entries(oracles)) {
      fc.assert(
        fc.property(text, (value) => validateArg(type, value, ctx).ok === oracle(value)),
        options
      );
    }
  });

  it('time accepts only the two time forms', () => {
    fc.assert(
      fc.property(text, (value) => {
        const result = validateArg('time', value, ctx);
        const shaped = /^[0-9]{13}$/.test(value) || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|\+00:00)$/.test(value);
        return result.ok ? shaped : true;
      }),
      options
    );
  });

  it('refuses every type for any text with a shell metacharacter', () => {
    const risky = fc.tuple(text, fc.constantFrom(...METACHARACTERS), text).map((parts) => parts.join(''));
    fc.assert(
      fc.property(risky, fc.constantFrom(...ARG_TYPES), (value, type) => !validateArg(type, value, ctx).ok),
      options
    );
  });

  it('refuses a missing or non-string argument for every type', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.array(fc.string())), fc.constantFrom(...ARG_TYPES), (value, type) => !validateArg(type, value, ctx).ok),
      options
    );
  });
});
