// Tests for the text and example files under references/ (task 5.1, Requirements 1.3, 4.5, 19.1,
// 20.1, 20.2, 20.3). The files are read as text. Nothing here reads a Stage file, runs the kit, or
// calls AWS.
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REFERENCES = join(HERE, '..', 'references');
const read = (name) => readFileSync(join(REFERENCES, name), 'utf8');

// Headings of a Markdown file outside code fences, as { level, text }.
function headings(markdown) {
  const found = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      const match = /^(#{1,6}) (.+)$/.exec(line);
      if (match) {
        found.push({ level: match[1].length, text: match[2] });
      }
    }
  }
  return found;
}

describe('agent-run-policy.md (Requirement 19.1)', () => {
  const policy = read('agent-run-policy.md');
  const sections = headings(policy).filter((entry) => entry.level === 2 && entry.text.startsWith('§'));

  it('carries the policy version and the Kit major version', () => {
    expect(policy).toMatch(/^Policy version: `1`\./m);
    expect(policy).toContain('Kit major version: `1`');
  });

  it('has sections §1 to §13, in order, with the titles of design.md Section 21', () => {
    expect(sections.map((entry) => entry.text)).toEqual([
      '§1 Scope', '§2 Branches and pushes', '§3 Forbidden git operations', '§4 AWS use',
      '§5 SSM and the Atlantis parameter rule', '§6 Traffic', '§7 Staging and commits', '§8 Tool calls',
      '§9 Stops and refusals', '§10 Corrective pushes', '§11 DF decisions', '§12 Transition mode', '§13 Records'
    ]);
  });

  it('shows how a spec cites a section', () => {
    expect(policy).toContain('agent-run-policy §<n> @1');
  });

  it('states the SSM rule of Requirement 4.5', () => {
    const ssm = policy.slice(policy.indexOf('## §5'), policy.indexOf('## §6'));
    expect(ssm).toContain('only through `ad`');
    expect(ssm).toContain('replaces the earlier rule of no SSM reads');
    expect(ssm).toContain('`DEV` parameters');
    expect(ssm).toMatch(/`TEST` and `PROD`/);
    expect(ssm).toContain('STOP: <NAME> path is for deployed applications');
  });

  it('names each item of Requirement 19.1', () => {
    const lower = policy.toLowerCase();
    for (const phrase of [
      'branch order', 'forbidden git', 'only through `ad`', 'never writes to aws', 'prod', 'ssm', 'cap',
      'explicit path', '`.agent-run/`', '`todo.md`', 'one mutating command per tool call', 'exact text',
      'corrective push', 'df item', 'data', 'transition mode'
    ]) {
      expect(lower).toContain(phrase);
    }
  });

  it('gives the tool timeouts of Requirement 19.3', () => {
    for (const ms of ['960000', '360000', '600000', '120000']) {
      expect(policy).toContain(ms);
    }
  });

  it('links only to files in references/', () => {
    const targets = [...policy.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(() => read(target)).not.toThrow();
    }
  });
});

describe('record-template.md (Requirements 20.1, 20.2)', () => {
  const template = read('record-template.md');
  const levelTwo = headings(template).filter((entry) => entry.level === 2).map((entry) => entry.text);

  it('defines the sections of Requirement 20.1, in order', () => {
    const required = ['Summary', 'Preflight', 'Local gate', 'Stage `<stage>`', 'Carried values', 'Requests',
      'Deviations', 'Owner tasks'];
    const positions = required.map((name) => levelTwo.indexOf(name));
    expect(positions).not.toContain(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('puts Kit version, Run ID, spec, and identity kind in the Summary', () => {
    const summary = template.slice(template.indexOf('## Summary'), template.indexOf('## Preflight'));
    for (const label of ['Kit version', 'Run ID', 'Spec', 'Identity kind']) {
      expect(summary).toContain(label);
    }
  });

  it('puts SHA, execution ID, UTC times, statuses, and counts in the Stage table', () => {
    const stage = template.slice(template.indexOf('## Stage `<stage>`'), template.indexOf('## Carried values'));
    for (const label of ['Commit SHA', 'Execution ID', '(UTC)', 'status', 'count']) {
      expect(stage.toLowerCase()).toContain(label.toLowerCase());
    }
  });

  it('requires Expressions, <account-id>, "agent user N", and UTC times (Requirement 20.2)', () => {
    expect(template).toContain('`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline`');
    expect(template).toContain('`<account-id>`');
    expect(template).toContain('"agent user N"');
    expect(template).toContain('`YYYY-MM-DDTHH:MM:SSZ`');
  });

  it('asks for the exact refusal text under Deviations', () => {
    const deviations = template.slice(template.indexOf('## Deviations'), template.indexOf('## Owner tasks'));
    expect(deviations.toLowerCase()).toContain('exact');
  });
});

describe('lessons.md (Requirement 20.3)', () => {
  const lessons = read('lessons.md');
  const rows = lessons.split('\n').filter((line) => /^\| [0-9]+ \|/.test(line));

  it('lists lessons 1 to 18, each once, in order', () => {
    expect(rows.map((row) => Number(/^\| ([0-9]+) \|/.exec(row)[1]))).toEqual(
      Array.from({ length: 18 }, (_, index) => index + 1)
    );
  });

  it('gives each lesson a lesson, a handler, and a scope', () => {
    for (const row of rows) {
      // Split on a pipe that is not escaped as `\|`.
      const cells = row.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim());
      expect(cells).toHaveLength(4);
      expect(cells[1].length).toBeGreaterThan(20);
      expect(cells[2].length).toBeGreaterThan(20);
      expect(['General', 'Project']).toContain(cells[3]);
    }
  });

  it('marks lessons 8 and 16 as `project: manifest knownFlakes` and lesson 14 as a spec check', () => {
    const byNumber = (number) => rows.find((row) => row.startsWith(`| ${number} |`));
    expect(byNumber(8)).toContain('`project: manifest knownFlakes`');
    expect(byNumber(16)).toContain('`project: manifest knownFlakes`');
    expect(byNumber(14)).toContain('`project: spec check`');
    expect(rows.filter((row) => row.endsWith('| Project |'))).toHaveLength(3);
  });
});

describe('stage.env.example (Requirements 3, 18.1)', () => {
  const example = read('stage.env.example');
  const lines = example.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#'));

  it('has only NAME=value lines besides comments', () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toMatch(/^[A-Z][A-Z0-9_]*=.+$/);
    }
  });

  it('defines the six identifiers, each as a placeholder', () => {
    const names = lines.map((line) => line.split('=')[0]);
    expect(names).toEqual(['PREFIX', 'PROJECT_ID', 'STAGE_ID', 'REGION', 'ACCOUNT_ID', 'PROFILE']);
    for (const line of lines) {
      expect(line.split('=').slice(1).join('=')).toMatch(/^<[a-z0-9-]+>$/);
    }
  });

  it('holds no line the Stage file parser refuses, no account number, and no export', () => {
    for (const line of lines) {
      expect(line).not.toMatch(/\$\(|`|\$\{|;|^export /);
    }
    expect(example).not.toMatch(/\b\d{12}\b/);
  });

  it('shows a secret only as a commented ssm: reference under a DEV path', () => {
    expect(lines.filter((line) => line.includes('ssm:'))).toEqual([]);
    const commented = example.split('\n').filter((line) => /^# <[A-Z_]+>=ssm:/.test(line));
    expect(commented).toHaveLength(1);
    expect(commented[0]).toContain('=ssm:/DEV/');
  });
});

describe('plugin.json.example (Requirement 1.3)', () => {
  const plugin = JSON.parse(read('plugin.json.example'));

  it('has the fields of the Agent Plugins 1.0.0 manifest and no others', () => {
    const allowed = ['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license',
      'keywords', 'extensions'];
    expect(Object.keys(plugin).filter((key) => !allowed.includes(key))).toEqual([]);
    expect(plugin.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(plugin.name).toMatch(/^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
    expect(plugin.name.length).toBeLessThanOrEqual(64);
    expect(Object.keys(plugin.author)).toEqual(expect.arrayContaining(['name']));
  });

  it('has the Kit version and names both skills', () => {
    const version = readFileSync(join(HERE, '..', 'scripts', 'VERSION'), 'utf8').trim();
    expect(plugin.version).toBe(version);
    for (const skill of ['agent-deploy', 'agent-deploy-setup']) {
      expect(plugin.description).toContain(skill);
      expect(plugin.keywords).toContain(skill);
    }
  });
});

describe('references/ holds no identifier', () => {
  const files = ['agent-run-policy.md', 'record-template.md', 'lessons.md', 'stage.env.example', 'run-file.schema.json'];

  it.each(files)('%s has no account number, ARN, IP address, or secret-looking text', (name) => {
    const text = read(name);
    expect(text).not.toMatch(/\b\d{12}\b/);
    expect(text).not.toMatch(/arn:aws/i);
    expect(text).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\./);
    expect(text).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/);
  });
});
