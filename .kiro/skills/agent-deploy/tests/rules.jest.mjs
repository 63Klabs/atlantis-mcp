// Tests for `lib/rules.mjs` and `references/rules-snippet.md` (Requirement 14, design.md Section 16).
//
//   1. `requiredRules` and `buildRulesSnippet` against the Section 22 Manifest: one allow rule per
//      Stage, every deny of Requirement 14.1, the AWS write list, and the pushes to later Stages.
//   2. The snippet holds the same rules `local preflight` reads back (a round trip through
//      `parsePermissionRules`, including a property over random Manifest shapes).
//   3. `references/rules-snippet.md` equals the output of `buildRulesSnippet`.
//   4. `runRules` and `local rules` through the Shim, with a temporary HOME: the candidate files,
//      an invalid Manifest, and no write under `~/.kiro/settings/`, `.kiro/settings/`, or
//      `~/.kiro/workspace-roots/`.
//
// Nothing here reads the real `~/.kiro`, a Stage file of this repository, or calls AWS.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { KIT_DIR, makeProject } from './helpers/project.mjs';
import { Manifest, applyDefaults, validateManifest } from '../scripts/lib/manifest.mjs';
import { findOperation } from '../scripts/lib/ops.mjs';
import { setMask } from '../scripts/lib/output.mjs';
import { parsePermissionRules } from '../scripts/lib/preflight.mjs';
import {
  ADD_BLOCK_LINE, AWS_WRITE_DENIES, TARGET_PATH, buildRulesSnippet, findCandidateTargets, requiredRules, runRules
} from '../scripts/lib/rules.mjs';

function fcOptions(numRuns = 50) {
  // >! The seed is printed on failure (verbose), so a failing run can be repeated with FC_SEED.
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const SECTION22 = JSON.parse(readFileSync(join(KIT_DIR, 'tests', 'fixtures', 'section22-manifest.json'), 'utf8'));
const SNIPPET_FILE = join(KIT_DIR, 'references', 'rules-snippet.md');
const RA_AGENT_DEPLOY = join(KIT_DIR, '..', '..', 'specs', '0-0-8-version-scoped-rollback-alarms', 'AGENT-DEPLOY.md');

function manifestFrom(data) {
  const checked = validateManifest(data);
  if (!checked.valid) {
    throw new Error('fixture Manifest is not valid');
  }
  return new Manifest(applyDefaults(data));
}

const projects = [];
afterEach(() => {
  jest.restoreAllMocks();
  setMask(null);
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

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
    err: () => err.join('').split('\n').filter((entry) => entry !== '')
  };
}

const patternsOf = (rules, effect) => rules.filter((rule) => rule.effect === effect).map((rule) => rule.pattern);

// Parse the YAML of a snippet the way `local preflight` does, under a `rules:` key.
function parseSnippet(lines) {
  const yaml = lines.filter((entry) => entry.startsWith(' ')).join('\n');
  return parsePermissionRules(`rules:\n${yaml}\n`);
}

describe('requiredRules (Requirement 14.1)', () => {
  const manifest = manifestFrom(SECTION22);

  it('builds one allow rule per Stage and the three pushes', () => {
    expect(patternsOf(requiredRules(manifest), 'allow')).toEqual([
      '.kiro/agent-deploy/ad local *',
      '.kiro/agent-deploy/ad test *',
      '.kiro/agent-deploy/ad beta *',
      'git push origin dev',
      'git push origin dev:test',
      'git push origin *:refs/heads/beta'
    ]);
  });

  it('holds one Shim allow rule for every Stage a Manifest lists', () => {
    const three = manifestFrom({
      ...SECTION22,
      stages: { ...SECTION22.stages, gamma: { branch: 'gamma', file: '.env-gamma', stageId: '^gamma$', deployEnvironment: 'PROD' } }
    });
    const allow = patternsOf(requiredRules(three), 'allow');
    expect(allow).toEqual(expect.arrayContaining([
      '.kiro/agent-deploy/ad test *', '.kiro/agent-deploy/ad beta *', '.kiro/agent-deploy/ad gamma *',
      'git push origin dev:test', 'git push origin *:refs/heads/beta', 'git push origin *:refs/heads/gamma'
    ]));
    expect(patternsOf(requiredRules(three), 'deny')).toEqual(expect.arrayContaining([
      'git push * dev:beta*', 'git push * HEAD:beta*', 'git push * dev:gamma*', 'git push * HEAD:gamma*'
    ]));
    expect(patternsOf(requiredRules(three), 'deny')).not.toContain('git push * dev:test*');
  });

  it('holds every deny of Requirement 14.1', () => {
    const deny = patternsOf(requiredRules(manifest), 'deny');
    const required = [
      'git push *main*', 'git push *--force*', 'git push * -f*', 'git push * +*', 'git push *--mirror*',
      'git push *--delete*', 'git push *--all*', 'git push origin :*',
      'git push github *',
      'git rebase *', 'git reset *--hard*', 'git commit --amend*',
      '. ./.env-*', 'source *.env-*',
      'cat *.env-*', 'head *.env-*', 'tail *.env-*', 'grep *.env-*', 'sed *.env-*', 'awk *.env-*',
      'cut *.env-*', 'sort *.env-*', 'diff *.env-*',
      'env', 'printenv', 'printenv *',
      'aws ssm *', 'aws secretsmanager *'
    ];
    for (const pattern of required) {
      expect(deny).toContain(pattern);
    }
  });

  it('denies a push to every neverTouchRemotes remote', () => {
    const two = manifestFrom({ ...SECTION22, neverTouchRemotes: ['github', 'mirror'] });
    expect(patternsOf(requiredRules(two), 'deny')).toEqual(expect.arrayContaining(['git push github *', 'git push mirror *']));
  });

  it('holds the AWS write list of RA AGENT-DEPLOY.md lines 276 to 298', () => {
    const deny = patternsOf(requiredRules(manifest), 'deny');
    const writes = AWS_WRITE_DENIES.flatMap((group) => group.patterns);
    expect(writes).toHaveLength(18);
    for (const pattern of [...writes, 'git push * dev:beta*', 'git push * HEAD:beta*']) {
      expect(deny).toContain(pattern);
    }
    // Every AWS write verb of Requirement 7.4 is named.
    for (const verb of ['start-pipeline-execution', 'retry-stage-execution', 'stop-pipeline-execution', 'set-alarm-state',
      'stop-deployment', 'create-deployment', 'delete-stack', 'update-stack', 'create-stack', 'execute-change-set',
      'continue-update-rollback', 'cancel-update-stack', 'update-distribution', 'create-invalidation']) {
      expect(writes).toContain(`aws *${verb}*`);
    }
    expect(writes).toContain('aws cloudformation deploy*');
  });

  it('matches the deny list in the reference application record, when that record is present', () => {
    if (!existsSync(RA_AGENT_DEPLOY)) {
      return;
    }
    // Locate the deny list by its first comment, not by line number: a banner line at the top of the record (task 7.3) shifts every line
    const all = readFileSync(RA_AGENT_DEPLOY, 'utf8').split('\n');
    const start = all.findIndex((entry) => entry.includes('Requirement 7.4: no AWS write'));
    expect(start).toBeGreaterThan(0);
    const lines = all.slice(start, start + 23);
    const listed = lines.map((entry) => /^\s+- "(.+)"$/.exec(entry)).filter((match) => match !== null).map((match) => match[1]);
    expect(listed).toHaveLength(20);
    const deny = patternsOf(requiredRules(manifest), 'deny');
    for (const pattern of listed) {
      expect(deny).toContain(pattern);
    }
  });

  it('lists allow rules first and holds no duplicate rule', () => {
    const rules = requiredRules(manifest);
    const firstDeny = rules.findIndex((rule) => rule.effect === 'deny');
    expect(rules.slice(firstDeny).every((rule) => rule.effect === 'deny')).toBe(true);
    expect(new Set(rules.map((rule) => `${rule.effect} ${rule.pattern}`)).size).toBe(rules.length);
  });
});

describe('buildRulesSnippet (design.md Section 16)', () => {
  const manifest = manifestFrom(SECTION22);

  it('starts with the target and the line that tells a person to add the block', () => {
    const lines = buildRulesSnippet(manifest);
    expect(lines[0]).toBe(`target: ${TARGET_PATH}`);
    expect(lines[0]).toBe('target: ~/.kiro/workspace-roots/<hash>/permissions.yaml');
    expect(lines[1]).toBe(ADD_BLOCK_LINE);
    expect(ADD_BLOCK_LINE).toBe('Add this block under rules: in that file. Agents cannot write it.');
  });

  it('prints each rule as a double-quoted YAML scalar under one allow entry and one deny entry', () => {
    const lines = buildRulesSnippet(manifest);
    expect(lines.filter((entry) => entry === '  - capability: shell')).toHaveLength(2);
    expect(lines).toContain('    effect: allow');
    expect(lines).toContain('    effect: deny');
    expect(lines).toContain('      - ".kiro/agent-deploy/ad beta *"');
    expect(lines).toContain('      # no AWS write, also after a drill stop');
  });

  it('reads back through the reader preflight uses, rule for rule', () => {
    const parsed = parseSnippet(buildRulesSnippet(manifest));
    expect(parsed.map((rule) => [rule.capability, rule.effect])).toEqual([['shell', 'allow'], ['shell', 'deny']]);
    const required = requiredRules(manifest);
    expect(parsed[0].matches).toEqual(patternsOf(required, 'allow'));
    expect(parsed[1].matches).toEqual(patternsOf(required, 'deny'));
  });

  it('Property: the snippet reads back to the required rules for any Manifest shape', () => {
    const branch = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/);
    const shape = fc.record({
      pushRemote: branch,
      devBranch: branch,
      neverTouchRemotes: fc.uniqueArray(branch, { maxLength: 3 }),
      stages: fc.uniqueArray(branch, { minLength: 1, maxLength: 4 })
    });
    fc.assert(fc.property(shape, ({ pushRemote, devBranch, neverTouchRemotes, stages }) => {
      const stub = {
        pushRemote,
        devBranch,
        neverTouchRemotes,
        stageNames: () => stages,
        stage: (name) => ({ branch: name })
      };
      const parsed = parseSnippet(buildRulesSnippet(stub));
      const required = requiredRules(stub);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].matches).toEqual(patternsOf(required, 'allow'));
      expect(parsed[1].matches).toEqual(patternsOf(required, 'deny'));
      // One Shim allow rule for `local` and for each Stage.
      expect(parsed[0].matches.filter((pattern) => pattern.startsWith('.kiro/agent-deploy/ad '))).toHaveLength(stages.length + 1);
      for (const remote of neverTouchRemotes) {
        expect(parsed[1].matches).toContain(`git push ${remote} *`);
      }
    }), fcOptions(50));
  });
});

describe('references/rules-snippet.md', () => {
  it('holds the output for the Section 22 Manifest, written with the <hash> target', () => {
    const text = readFileSync(SNIPPET_FILE, 'utf8');
    const match = /```text\n([\s\S]*?)\n```/.exec(text);
    expect(match).not.toBeNull();
    expect(match[1].split('\n')).toEqual(buildRulesSnippet(manifestFrom(SECTION22)));
    expect(match[1].split('\n')[0]).toBe('target: ~/.kiro/workspace-roots/<hash>/permissions.yaml');
  });

  it('holds no account ID, ARN, or URL', () => {
    const text = readFileSync(SNIPPET_FILE, 'utf8');
    expect(text).not.toMatch(/\b\d{12}\b/);
    expect(text).not.toMatch(/arn:aws/);
    expect(text).not.toMatch(/https?:\/\//);
  });
});

describe('findCandidateTargets', () => {
  it('lists the folders that hold a permissions.yaml, sorted, and nothing else', () => {
    const project = makeProject();
    projects.push(project);
    const base = join(project.home, '.kiro', 'workspace-roots');
    for (const name of ['b1b2c3d4e5f60718', 'a1b2c3d4e5f60718']) {
      mkdirSync(join(base, name), { recursive: true });
      writeFileSync(join(base, name, 'permissions.yaml'), 'rules:\n');
    }
    mkdirSync(join(base, 'cccccccccccccccc'), { recursive: true });
    mkdirSync(join(base, 'with space'), { recursive: true });
    writeFileSync(join(base, 'with space', 'permissions.yaml'), 'rules:\n');
    writeFileSync(join(base, 'loose-file'), 'x');
    expect(findCandidateTargets(project.home)).toEqual(['a1b2c3d4e5f60718', 'b1b2c3d4e5f60718']);
  });

  it('returns nothing for a missing directory, an empty home, or a home that is not a string', () => {
    const project = makeProject();
    projects.push(project);
    expect(findCandidateTargets(project.home)).toEqual([]);
    expect(findCandidateTargets('')).toEqual([]);
    expect(findCandidateTargets(undefined)).toEqual([]);
  });
});

describe('runRules', () => {
  function rulesCtx(project, extra = {}) {
    return {
      op: findOperation('local', 'rules'),
      projectRoot: project.root,
      manifest: manifestFrom(SECTION22),
      bootstrap: { manifestErrors: [], majorMismatch: null },
      homeDir: project.home,
      ...extra
    };
  }

  it('prints the snippet, then `candidates: none found` when no permission file exists', async () => {
    const project = makeProject();
    projects.push(project);
    const output = capture();
    const code = await runRules(rulesCtx(project));
    expect(code).toBe(0);
    const lines = output.out();
    expect(lines.slice(0, -1)).toEqual(buildRulesSnippet(manifestFrom(SECTION22)));
    expect(lines.at(-1)).toBe('candidates: none found under ~/.kiro/workspace-roots/');
    expect(output.err()).toEqual([]);
  });

  it('prints one candidate line per permission file, by folder name only', async () => {
    const project = makeProject();
    projects.push(project);
    const base = join(project.home, '.kiro', 'workspace-roots');
    for (const name of ['a1b2c3d4e5f60718', 'b1b2c3d4e5f60718']) {
      mkdirSync(join(base, name), { recursive: true });
      writeFileSync(join(base, name, 'permissions.yaml'), 'rules:\n  - capability: shell\n    effect: allow\n    match:\n      - env\n');
    }
    const output = capture();
    await runRules(rulesCtx(project));
    const lines = output.out();
    expect(lines).toContain('candidate: ~/.kiro/workspace-roots/a1b2c3d4e5f60718/permissions.yaml');
    expect(lines).toContain('candidate: ~/.kiro/workspace-roots/b1b2c3d4e5f60718/permissions.yaml');
    expect(lines).toContain('several candidates: add the block to the file of this workspace');
    // The home directory and the file contents never print.
    expect(lines.join('\n')).not.toContain(project.home);
    expect(lines.join('\n')).not.toContain('- env');
  });

  it('stops with the Manifest pointers when the Manifest is not valid', async () => {
    const project = makeProject();
    projects.push(project);
    const output = capture();
    const code = await runRules(rulesCtx(project, {
      manifest: null,
      bootstrap: { manifestErrors: ['manifest /caps: must be of type object'], majorMismatch: null }
    }));
    expect(code).toBe(1);
    expect(output.out()).toEqual([]);
    expect(output.err()).toEqual([
      'STOP: manifest /caps: must be of type object',
      'STOP: rules need a valid manifest (run local preflight)'
    ]);
  });

  it('stops on a major mismatch', async () => {
    const project = makeProject();
    projects.push(project);
    const output = capture();
    const code = await runRules(rulesCtx(project, {
      bootstrap: { manifestErrors: [], majorMismatch: 'kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)' }
    }));
    expect(code).toBe(1);
    expect(output.err()[0]).toBe('STOP: kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)');
  });
});

// A snapshot of every file under the three directories `local rules` must not write to.
function snapshot(dirs) {
  const found = {};
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        found[`${path}/`] = 'dir';
        walk(path);
      } else {
        const stats = statSync(path);
        found[path] = `${stats.size}:${stats.mtimeMs}:${readFileSync(path, 'utf8')}`;
      }
    }
  };
  dirs.forEach(walk);
  return found;
}

describe('local rules through the Shim (Requirement 14.3)', () => {
  it('prints the snippet and writes nothing under the three directories', async () => {
    const project = makeProject();
    projects.push(project);
    const settingsHome = join(project.home, '.kiro', 'settings');
    const settingsProject = join(project.root, '.kiro', 'settings');
    const roots = join(project.home, '.kiro', 'workspace-roots');
    mkdirSync(settingsHome, { recursive: true });
    mkdirSync(settingsProject, { recursive: true });
    mkdirSync(join(roots, 'a1b2c3d4e5f60718'), { recursive: true });
    writeFileSync(join(settingsHome, 'permissions.yaml'), 'rules:\n');
    writeFileSync(join(settingsProject, 'mcp.json'), '{}\n');
    writeFileSync(join(roots, 'a1b2c3d4e5f60718', 'permissions.yaml'), 'rules:\n');
    const dirs = [settingsHome, settingsProject, roots];
    const before = snapshot(dirs);
    const homeBefore = readdirSync(join(project.home, '.kiro')).sort();

    const result = await project.run(['local', 'rules']);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const lines = result.stdout.split('\n').filter((entry) => entry !== '');
    expect(lines[0]).toBe('target: ~/.kiro/workspace-roots/<hash>/permissions.yaml');
    expect(lines[1]).toBe(ADD_BLOCK_LINE);
    expect(lines).toContain('      - ".kiro/agent-deploy/ad local *"');
    expect(lines.at(-1)).toBe('candidate: ~/.kiro/workspace-roots/a1b2c3d4e5f60718/permissions.yaml');
    expect(snapshot(dirs)).toEqual(before);
    expect(readdirSync(join(project.home, '.kiro')).sort()).toEqual(homeBefore);
    expect(existsSync(join(project.root, '.kiro', 'settings', 'permissions.yaml'))).toBe(false);
    // No AWS call and no Stage file read.
    expect(project.awsLog()).toEqual([]);
  });

  it('runs with an invalid Manifest, prints its pointers, and exits 1', async () => {
    const project = makeProject();
    projects.push(project);
    writeFileSync(project.manifestPath, JSON.stringify({ kit: 'agent-deploy@1' }));
    const result = await project.run(['local', 'rules']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOP: rules need a valid manifest (run local preflight)');
    expect(result.stdout).toBe('');
  });
});
