// Feature: post-deployment-static-generation, Property 4: Only permitted directories are processed
// Validates: Requirements 4.1, 9.2
// 0-0-8-revive-postdeploy-tests: runs the real 03-generate-markdown-docs.sh with stub aws and
// pandoc commands (Requirements 3.6, 4.3, 4.7). The old suite tested a copy of the filter logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { callsOf, createSandbox, removeSandbox, runScript, withSandbox } from '../helpers/run-script.mjs';
import { safeNameArb, spawningOptions, uniqueNamesArb } from '../helpers/property-support.mjs';

const SCRIPT = '03-generate-markdown-docs.sh';
const OUTPUT_ROOT = 'build/staging/markdown-docs/docs';
const WARN_PREFIX = '[03-generate-markdown-docs] WARN: Directory does not exist: docs/end-user/';

/**
 * List the output directories 03 created under build/staging/markdown-docs/docs/, except css.
 *
 * @param {string[]} files - Relative file paths from a script result
 * @returns {string[]} Sorted directory names
 */
function outputDirs(files) {
  const names = new Set();
  for (const file of files) {
    if (file.startsWith(`${OUTPUT_ROOT}/`)) {
      const [name] = file.slice(OUTPUT_ROOT.length + 1).split('/');
      if (name !== 'css') {
        names.add(name);
      }
    }
  }
  return [...names].sort();
}

/**
 * The names of the directories 03 reported as missing, in the order of its stdout.
 *
 * @param {string} stdout - Script stdout
 * @returns {string[]} Directory names from the WARN lines
 */
function warnedDirs(stdout) {
  return stdout
    .split('\n')
    .filter((line) => line.startsWith(WARN_PREFIX))
    .map((line) => line.slice(WARN_PREFIX.length).replace(/, skipping$/, ''));
}

describe('Property 4: Only permitted directories are processed', () => {
  it('should only produce output for directories listed in PUBLIC_DOC_DIRS', () => {
    fc.assert(
      fc.property(
        uniqueNamesArb(4),
        fc.uniqueArray(safeNameArb(), { minLength: 0, maxLength: 3 }),
        fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
        (generated, missing, pick) => {
          // E: existing directories (always including deployment and maintainer)
          const existing = [...new Set([...generated, 'deployment', 'maintainer'])];
          // L: a non-empty list that overlaps E and also names missing directories
          const listed = [
            ...existing.filter((_, index) => pick[index % pick.length] || index === 0),
            ...missing.filter((name) => !existing.includes(name))
          ];
          const docs = Object.fromEntries(existing.map((dir) => [`${dir}/README.md`, `# ${dir}\n`]));
          withSandbox({ docs }, (sandbox) => {
            const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: listed.join(' ') });

            expect(result.status).toBe(0);
            // Output directories are exactly L intersect E; nothing for E minus L
            const expectedOutput = listed.filter((dir) => existing.includes(dir)).sort();
            expect(outputDirs(result.files)).toEqual(expectedOutput);
            // One WARN line per name in L minus E
            expect(warnedDirs(result.stdout).sort()).toEqual(listed.filter((dir) => !existing.includes(dir)).sort());
            expect(callsOf(result.calls, 'aws')).toEqual([]);
          });
        }
      ),
      spawningOptions(10)
    );
  }, 120000);

  it('should skip directories in PUBLIC_DOC_DIRS that do not exist under docs/', () => {
    const sandbox = createSandbox({ docs: { 'tools/README.md': '# Tools\n' } });
    try {
      const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: 'tools nowhere elsewhere' });

      expect(result.status).toBe(0);
      expect(outputDirs(result.files)).toEqual(['tools']);
      expect(warnedDirs(result.stdout)).toEqual(['nowhere', 'elsewhere']);
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);

  it('should produce no output when PUBLIC_DOC_DIRS is empty', () => {
    const sandbox = createSandbox({ docs: { 'tools/README.md': '# Tools\n' } });
    try {
      const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: '' });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('[03-generate-markdown-docs] WARN: PUBLIC_DOC_DIRS is not set or empty');
      expect(fs.existsSync(path.join(sandbox.repoDir, 'build/staging/markdown-docs'))).toBe(false);
      expect(result.calls).toEqual([]);
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);

  it('should handle PUBLIC_DOC_DIRS with no overlap with existing directories', () => {
    fc.assert(
      fc.property(uniqueNamesArb(3), uniqueNamesArb(3), (existing, listedNames) => {
        const listed = listedNames.filter((name) => !existing.includes(name));
        fc.pre(listed.length > 0);
        const docs = Object.fromEntries(existing.map((dir) => [`${dir}/README.md`, `# ${dir}\n`]));
        withSandbox({ docs }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: listed.join(' ') });

          expect(result.status).toBe(0);
          expect(outputDirs(result.files)).toEqual([]);
          expect(warnedDirs(result.stdout).sort()).toEqual([...listed].sort());
          // Nothing was processed, so the stylesheet is not copied and pandoc never runs
          expect(result.files.filter((file) => file.startsWith('build/staging/markdown-docs/'))).toEqual([]);
          expect(callsOf(result.calls, 'pandoc')).toEqual([]);
        });
      }),
      spawningOptions(10)
    );
  }, 120000);
});
