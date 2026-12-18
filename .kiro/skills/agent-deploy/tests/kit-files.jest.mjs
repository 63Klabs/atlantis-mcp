// Tests for the kit's own files (task 5.4, Requirements 1.1 to 1.5, 21.3, 21.6).
//
// Covers the layout of Requirement 1.2, `scripts/CHECKSUMS` freshness, `scripts/VERSION`, the
// operation and timeout tables of SKILL.md against `scripts/lib/ops.mjs`, `plugin.json.example`,
// the JSON files under `references/`, the consistency of the references with the registry and the
// policy version, and the rule that kit modules import only Node built-in modules.
//
// The files are read as text. No test here runs the kit, reads a Stage file, or calls AWS. The one
// child process is `bash -n` on the Shim, started with `execFile` and a timeout.
import { describe, expect, it } from '@jest/globals';
import { execFile } from 'node:child_process';
import { builtinModules } from 'node:module';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import yaml from 'js-yaml';
import { buildChecksums } from './tools/write-checksums.mjs';
import {
  OPERATIONS, TIMEOUT_DEFAULT_MS, TIMEOUT_EXEC_FOR_SHA_MS, TIMEOUT_GATE_MS, TIMEOUT_LONG_MS, publicOperations
} from '../scripts/lib/ops.mjs';

const execFileAsync = promisify(execFile);

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT = resolve(HERE, '..');
const SETUP = resolve(KIT, '..', 'agent-deploy-setup');
const SCRIPTS = join(KIT, 'scripts');
const REFERENCES = join(KIT, 'references');

const readText = (path) => readFileSync(path, 'utf8');
const SKILL_TEXT = readText(join(KIT, 'SKILL.md'));
const SETUP_TEXT = readText(join(SETUP, 'SKILL.md'));

// Every file under a directory, as paths relative to it, sorted by code unit.
function listFiles(dir, prefix = '') {
  const found = [];
  for (const name of readdirSync(dir)) {
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    if (lstatSync(join(dir, name)).isDirectory()) {
      found.push(...listFiles(join(dir, name), rel));
    } else {
      found.push(rel);
    }
  }
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// The lines of a Markdown table that follows `heading` (an exact heading line), as arrays of
// trimmed cells, without the header and separator rows.
function tableAfter(markdown, heading) {
  const lines = markdown.split('\n');
  const start = lines.indexOf(heading);
  if (start === -1) {
    throw new Error(`heading not found: ${heading}`);
  }
  let first = start + 1;
  while (first < lines.length && !lines[first].startsWith('|')) {
    first += 1;
  }
  const rows = [];
  for (let index = first; index < lines.length && lines[index].startsWith('|'); index += 1) {
    rows.push(lines[index].replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()));
  }
  return rows.slice(2);
}

// The backticked items of a table cell, in order.
const backticked = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

// The text of a YAML frontmatter block, parsed.
function frontmatter(markdown) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (!match) {
    throw new Error('no frontmatter');
  }
  return yaml.load(match[1]);
}

/**
 * Find the module specifiers a JavaScript module imports: `import ... from 'x'`, `export ... from 'x'`,
 * `import 'x'`, and `import('x')` with a string literal. Only statements that start a line are read,
 * so a specifier inside a comment or a string is not found.
 *
 * @param {string} source - The module text
 * @returns {Array<string>} The specifiers, in order
 */
function importSpecifiers(source) {
  const found = [];
  const withFrom = /^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*(['"])([^'"\n]+)\1/gm;
  const sideEffect = /^[ \t]*import\s*(['"])([^'"\n]+)\1/gm;
  for (const match of [...source.matchAll(withFrom), ...source.matchAll(sideEffect)]) {
    found.push(match[2]);
  }
  for (const match of source.matchAll(/^[^/\n]*?\bimport\(\s*(['"])([^'"\n]+)\1\s*\)/gm)) {
    found.push(match[2]);
  }
  return found;
}

const BUILTINS = new Set(builtinModules);
const isBuiltin = (specifier) => specifier.startsWith('node:') || BUILTINS.has(specifier);

describe('layout (Requirements 1.1 and 1.2)', () => {
  const files = new Set(listFiles(KIT));

  it('has both skill folders, each with a SKILL.md whose name equals its folder name', () => {
    for (const [folder, text] of [['agent-deploy', SKILL_TEXT], ['agent-deploy-setup', SETUP_TEXT]]) {
      const meta = frontmatter(text);
      expect(meta.name).toBe(folder);
      expect(meta.name.length).toBeLessThanOrEqual(64);
      expect(typeof meta.description).toBe('string');
      expect(meta.description.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeLessThanOrEqual(1024);
    }
  });

  it('holds every file Requirement 1.2 names under scripts/', () => {
    const required = [
      'scripts/ad.mjs', 'scripts/VERSION', 'scripts/CHECKSUMS', 'scripts/naming/atlantis.json',
      'scripts/modules/core.mjs', 'scripts/modules/local.mjs', 'scripts/modules/traffic.mjs',
      'scripts/modules/aws-read-extra.mjs', 'scripts/hooks/pretooluse-guard.mjs', 'scripts/shim/ad'
    ];
    for (const path of required) {
      expect(files.has(path)).toBe(true);
    }
    expect([...files].filter((path) => path.startsWith('scripts/lib/')).length).toBeGreaterThan(0);
  });

  it('holds every reference, the template, and the tests folder Requirement 1.2 and 1.3 name', () => {
    const required = [
      'references/manifest.schema.json', 'references/run-file.schema.json', 'references/agent-run-policy.md',
      'references/record-template.md', 'references/lessons.md', 'references/rules-snippet.md',
      'references/stage.env.example', 'references/plugin.json.example', 'templates/agent-access.yml'
    ];
    for (const path of required) {
      expect(files.has(path)).toBe(true);
    }
    expect(statSync(join(KIT, 'tests')).isDirectory()).toBe(true);
    expect(files.has('SKILL.md')).toBe(true);
  });

  it('keeps lib/ to .mjs files and modules/ to the modules the registry names', () => {
    const lib = listFiles(join(SCRIPTS, 'lib'));
    expect(lib.length).toBeGreaterThan(0);
    for (const path of lib) {
      expect(path).toMatch(/^[a-z][a-z0-9-]*\.mjs$/);
    }
    const modules = listFiles(join(SCRIPTS, 'modules')).map((path) => path.replace(/\.mjs$/, ''));
    const named = [...new Set(OPERATIONS.map((operation) => operation.module))].sort();
    expect(modules.sort()).toEqual(named);
  });

  it('has no file in scripts/ that is not .mjs or .json, except the Shim, VERSION, and CHECKSUMS', () => {
    const odd = listFiles(SCRIPTS).filter((path) => !/\.(mjs|json)$/.test(path));
    expect(odd).toEqual(['CHECKSUMS', 'VERSION', 'shim/ad']);
  });

  it('has no symbolic link or special file under scripts/', () => {
    const walk = (dir) => readdirSync(dir).flatMap((name) => {
      const stat = lstatSync(join(dir, name));
      if (stat.isDirectory()) {
        return walk(join(dir, name));
      }
      return stat.isFile() ? [] : [relative(SCRIPTS, join(dir, name))];
    });
    expect(walk(SCRIPTS)).toEqual([]);
  });

  it('has a Shim that is executable, starts with a bash shebang, and passes bash -n (Requirement 21.6)', async () => {
    const shim = join(SCRIPTS, 'shim', 'ad');
    expect(statSync(shim).mode & 0o111).not.toBe(0);
    expect(readText(shim).split('\n')[0]).toMatch(/^#!\/(usr\/)?bin\/(env )?bash$/);
    // >! execFile with an argument array: no shell reads the path.
    await expect(execFileAsync('bash', ['-n', shim], { timeout: 30000 })).resolves.toBeDefined();
  }, 60000);

  // The project copy of the Shim (`.kiro/agent-deploy/ad`) is written in task 7.1. A project that
  // uses the kit from a power, or has no copy yet, skips this test.
  const projectShim = resolve(KIT, '..', '..', 'agent-deploy', 'ad');
  const whenProjectShim = existsSync(projectShim) ? it : it.skip;

  whenProjectShim('has a project copy of the Shim that is identical to the kit Shim and executable (Requirement 22.1)', () => {
    const kitShim = join(SCRIPTS, 'shim', 'ad');
    expect(readFileSync(projectShim).equals(readFileSync(kitShim))).toBe(true);
    expect(statSync(projectShim).mode & 0o777).toBe(0o755);
  });
});

describe('scripts/VERSION and scripts/CHECKSUMS (Requirement 1.4)', () => {
  it('holds one semver version', () => {
    const text = readText(join(SCRIPTS, 'VERSION'));
    expect(text).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?\n?$/);
  });

  it('lists the SHA-256 of every file under scripts/ except itself, so it is current', () => {
    const committed = readText(join(SCRIPTS, 'CHECKSUMS'));
    expect(committed).toBe(buildChecksums(KIT));
  });

  it('has sorted `sha256  path` lines with relative paths that exist and do not name CHECKSUMS', () => {
    const lines = readText(join(SCRIPTS, 'CHECKSUMS')).split('\n').filter((line) => line !== '');
    expect(lines.length).toBeGreaterThan(0);
    const paths = [];
    for (const line of lines) {
      const match = /^([0-9a-f]{64}) {2}(\S.*)$/.exec(line);
      expect(match).not.toBeNull();
      const path = match[2];
      expect(path).not.toBe('CHECKSUMS');
      expect(path.startsWith('/')).toBe(false);
      expect(path.split('/')).not.toContain('..');
      expect(existsSync(join(SCRIPTS, path))).toBe(true);
      paths.push(path);
    }
    expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('lists every file under scripts/ but CHECKSUMS', () => {
    const listed = readText(join(SCRIPTS, 'CHECKSUMS')).split('\n').filter((line) => line !== '')
      .map((line) => line.slice(66));
    expect(listed).toEqual(listFiles(SCRIPTS).filter((path) => path !== 'CHECKSUMS'));
  });
});

describe('kit modules import only Node built-in modules (Requirements 1.5 and 5.4.1)', () => {
  const sources = listFiles(SCRIPTS).filter((path) => path.endsWith('.mjs'));

  it('finds imports in the forms the kit uses (scanner self-check)', () => {
    const sample = [
      '// import nothing from \'lodash\'',
      'import { a,',
      '  b } from \'node:fs\';',
      'import \'node:os\';',
      'export { c } from \'./other.mjs\';',
      'import yaml from "js-yaml";',
      'const x = await import(\'../hooks/g.mjs\');',
      'const REFUSED = [\'import(\', \'require(\'];'
    ].join('\n');
    expect(importSpecifiers(sample).sort()).toEqual(['../hooks/g.mjs', './other.mjs', 'js-yaml', 'node:fs', 'node:os']);
  });

  it('has source files to check', () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it('imports no package, and every relative import resolves to a file under scripts/', () => {
    const bad = [];
    for (const path of sources) {
      const dir = dirname(join(SCRIPTS, path));
      for (const specifier of importSpecifiers(readText(join(SCRIPTS, path)))) {
        if (specifier.startsWith('.')) {
          const target = resolve(dir, specifier);
          const inside = relative(SCRIPTS, target);
          if (inside.startsWith('..') || !existsSync(target) || !statSync(target).isFile()) {
            bad.push(`${path}: ${specifier}`);
          }
        } else if (!isBuiltin(specifier)) {
          bad.push(`${path}: ${specifier}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('SKILL.md operation table against lib/ops.mjs (Requirements 1.4 and 19.3)', () => {
  const rows = tableAfter(SKILL_TEXT, '### Operations');
  const label = (operation) => (operation.scope === 'local' ? `local ${operation.name}` : `<stage> ${operation.name}`);

  // The "Also accepted" cell the registry entry implies.
  function alsoAccepted(operation) {
    if (operation.argVariants.length === 0) {
      return '';
    }
    if (operation.argVariants.length > 1) {
      throw new Error(`${operation.name} has more than one variant; SKILL.md cannot show them`);
    }
    const [variant] = operation.argVariants;
    return variant.length === 0 ? 'without arguments' : variant.map((type) => `\`${type}\``).join(' ');
  }

  it('has five columns and one row for each public operation, in registry order', () => {
    for (const row of rows) {
      expect(row).toHaveLength(5);
    }
    expect(rows.map((row) => backticked(row[0])[0])).toEqual(publicOperations().map(label));
  });

  it('does not list the internal operations', () => {
    const names = rows.map((row) => backticked(row[0])[0]);
    expect(names.some((name) => name.includes('__'))).toBe(false);
  });

  it('matches the registry for arguments, accepted shorter forms, and timeout', () => {
    const expected = publicOperations().map((operation) => ({
      operation: label(operation),
      args: operation.args.length === 0 ? 'none' : operation.args.map((type) => `\`${type}\``).join(' '),
      also: alsoAccepted(operation),
      timeout: String(operation.timeoutMs)
    }));
    const actual = rows.map((row) => ({
      operation: backticked(row[0])[0], args: row[1], also: row[2], timeout: row[3]
    }));
    expect(actual).toEqual(expected);
  });

  it('gives every row a non-empty Use column', () => {
    for (const row of rows) {
      expect(row[4].length).toBeGreaterThan(0);
    }
  });

  it('lists every argument type the registry uses in the type paragraph', () => {
    const types = new Set(OPERATIONS.flatMap((operation) => [operation.args, ...operation.argVariants].flat()));
    for (const type of types) {
      expect(SKILL_TEXT).toContain(`\`${type}\``);
    }
  });
});

describe('SKILL.md timeout table against lib/ops.mjs (Requirement 19.3)', () => {
  const rows = tableAfter(SKILL_TEXT, '## Tool timeouts');

  it('uses the timeout constants of Requirement 19.3', () => {
    expect(TIMEOUT_LONG_MS).toBe(960000);
    expect(TIMEOUT_EXEC_FOR_SHA_MS).toBe(360000);
    expect(TIMEOUT_GATE_MS).toBe(600000);
    expect(TIMEOUT_DEFAULT_MS).toBe(120000);
  });

  it('lists exactly the operations that have a non-default timeout, under their timeout', () => {
    const listed = new Map();
    for (const [timeout, operations] of rows) {
      if (operations === 'every other operation') {
        continue;
      }
      listed.set(Number(timeout), backticked(operations).sort());
    }
    const expected = new Map();
    for (const operation of publicOperations().filter((entry) => entry.timeoutMs !== TIMEOUT_DEFAULT_MS)) {
      const name = operation.scope === 'local' ? `local ${operation.name}` : `<stage> ${operation.name}`;
      expected.set(operation.timeoutMs, [...(expected.get(operation.timeoutMs) ?? []), name].sort());
    }
    expect(Object.fromEntries(listed)).toEqual(Object.fromEntries(expected));
  });

  it('puts every other operation under the default timeout', () => {
    const other = rows.find((row) => row[1] === 'every other operation');
    expect(other).toBeDefined();
    expect(Number(other[0])).toBe(TIMEOUT_DEFAULT_MS);
    expect(publicOperations().some((operation) => operation.timeoutMs === TIMEOUT_DEFAULT_MS)).toBe(true);
  });

  it('has one row for each timeout value, and each value is an integer', () => {
    const values = rows.map((row) => Number(row[0]));
    expect(new Set(values).size).toBe(values.length);
    for (const value of values) {
      expect(Number.isInteger(value)).toBe(true);
    }
  });
});

describe('plugin.json.example (Requirement 1.3)', () => {
  const plugin = JSON.parse(readText(join(REFERENCES, 'plugin.json.example')));

  it('parses and names the power agent-deploy', () => {
    expect(plugin.name).toBe('agent-deploy');
    expect(typeof plugin.description).toBe('string');
    expect(plugin.description.length).toBeGreaterThan(0);
  });

  it('names both skills', () => {
    const text = JSON.stringify(plugin);
    expect(text).toContain('agent-deploy-setup');
    expect(plugin.description).toMatch(/\bagent-deploy\b/);
    expect(plugin.description).toContain('agent-deploy-setup');
  });

  it('carries the version of scripts/VERSION', () => {
    expect(plugin.version).toBe(readText(join(SCRIPTS, 'VERSION')).trim());
  });

  it('holds no identifier, URL to a stage, or account number', () => {
    expect(JSON.stringify(plugin)).not.toMatch(/\b\d{12}\b/);
  });
});

describe('references consistency (Requirements 1.3, 19, 20)', () => {
  it('parses each JSON schema as draft 2020-12', () => {
    for (const name of ['manifest.schema.json', 'run-file.schema.json']) {
      const schema = JSON.parse(readText(join(REFERENCES, name)));
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema.type).toBe('object');
      expect(typeof schema.properties).toBe('object');
    }
  });

  it('parses the naming table and the Agent Access template', () => {
    expect(typeof JSON.parse(readText(join(SCRIPTS, 'naming', 'atlantis.json')))).toBe('object');
    expect(readText(join(KIT, 'templates', 'agent-access.yml')).length).toBeGreaterThan(0);
  });

  it('says the same policy version and kit major version in the policy, SKILL.md, and VERSION', () => {
    const policy = readText(join(REFERENCES, 'agent-run-policy.md'));
    const major = readText(join(SCRIPTS, 'VERSION')).trim().split('.')[0];
    expect(policy).toContain(`Kit major version: \`${major}\``);
    const policyVersion = /^Policy version: `(\d+)`/m.exec(policy)[1];
    expect(SKILL_TEXT).toContain('agent-run-policy §<n> @1');
    expect(policyVersion).toBe('1');
  });

  it('resolves every relative Markdown link in both SKILL.md files and the references', () => {
    const documents = [
      [join(KIT, 'SKILL.md'), SKILL_TEXT],
      [join(SETUP, 'SKILL.md'), SETUP_TEXT],
      ...listFiles(REFERENCES).filter((path) => path.endsWith('.md'))
        .map((path) => [join(REFERENCES, path), readText(join(REFERENCES, path))])
    ];
    const missing = [];
    for (const [path, text] of documents) {
      // Links outside code fences only.
      const prose = text.replace(/^```[\s\S]*?^```/gm, '');
      for (const match of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1].split('#')[0];
        if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
          continue;
        }
        if (!existsSync(resolve(dirname(path), target))) {
          missing.push(`${relative(KIT, path)}: ${target}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('links each reference file from SKILL.md or the setup skill', () => {
    const linked = `${SKILL_TEXT}\n${SETUP_TEXT}`;
    for (const name of [
      'agent-run-policy.md', 'record-template.md', 'lessons.md', 'rules-snippet.md', 'run-file.schema.json',
      'manifest.schema.json', 'stage.env.example', 'agent-access.yml'
    ]) {
      expect(linked).toContain(name);
    }
  });

  it('names only operations that exist in the registry, in every `ad <scope> <operation>` of the docs', () => {
    const known = {
      local: new Set(OPERATIONS.filter((operation) => operation.scope === 'local').map((operation) => operation.name)),
      stage: new Set(OPERATIONS.filter((operation) => operation.scope === 'stage').map((operation) => operation.name))
    };
    const documents = [
      SKILL_TEXT, SETUP_TEXT,
      ...listFiles(REFERENCES).filter((path) => path.endsWith('.md')).map((path) => readText(join(REFERENCES, path)))
    ];
    const unknown = [];
    for (const text of documents) {
      for (const match of text.matchAll(/\bad (local|<stage>|test|beta) ([a-z][a-z-]*)\b/g)) {
        const scope = match[1] === 'local' ? 'local' : 'stage';
        if (!known[scope].has(match[2])) {
          unknown.push(`${match[1]} ${match[2]}`);
        }
      }
    }
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('lists lessons 1 to 18 once each in lessons.md', () => {
    const lessons = readText(join(REFERENCES, 'lessons.md'));
    const numbers = [...lessons.matchAll(/^\| (\d+) \|/gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual(Array.from({ length: 18 }, (unused, index) => index + 1));
  });
});
