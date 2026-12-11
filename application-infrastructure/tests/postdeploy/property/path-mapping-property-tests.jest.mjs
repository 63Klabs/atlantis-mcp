// Feature: post-deployment-static-generation, Property 3: Markdown-to-HTML conversion produces correctly placed output
// Validates: Requirements 4.3
// 0-0-8-revive-postdeploy-tests: runs the real 03-generate-markdown-docs.sh with stub aws and
// pandoc commands (Requirements 3.6, 4.3, 4.7). The old suite tested a copy of the path logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  callsOf,
  createSandbox,
  removeSandbox,
  runScript,
  withSandbox
} from '../helpers/run-script.mjs';
import { safeNameArb, spawningOptions, uniqueNamesArb } from '../helpers/property-support.mjs';

const SCRIPT = '03-generate-markdown-docs.sh';
const OUTPUT_ROOT = 'build/staging/markdown-docs/docs';

describe('Property 3: Markdown-to-HTML conversion produces correctly placed output', () => {
  it('should convert .md extension to .html and place output in the staging path for arbitrary directories and files', () => {
    fc.assert(
      fc.property(safeNameArb(), uniqueNamesArb(3), (dir, names) => {
        const docs = Object.fromEntries(names.map((name) => [`${dir}/${name}.md`, `# ${name}\n\nBody.\n`]));
        withSandbox({ docs }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: dir });

          expect(result.status).toBe(0);
          for (const name of names) {
            expect(result.files).toContain(`${OUTPUT_ROOT}/${dir}/${name}.html`);
          }
          // The stylesheet is copied to /docs/css/style.css for the generated pages
          expect(result.files).toContain(`${OUTPUT_ROOT}/css/style.css`);
          expect(callsOf(result.calls, 'pandoc')).toHaveLength(names.length);
          expect(callsOf(result.calls, 'aws')).toEqual([]);
        });
      }),
      spawningOptions(10)
    );
  }, 120000);

  it('should rename README.md to index.html in the staging path', () => {
    fc.assert(
      fc.property(safeNameArb(), (dir) => {
        withSandbox({ docs: { [`${dir}/README.md`]: `# ${dir}\n\nIndex.\n` } }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: dir });

          expect(result.status).toBe(0);
          expect(result.files).toContain(`${OUTPUT_ROOT}/${dir}/index.html`);
          expect(result.files).not.toContain(`${OUTPUT_ROOT}/${dir}/README.html`);
        });
      }),
      spawningOptions(10)
    );
  }, 120000);

  it('should preserve the directory name in the output path and never produce a .md file', () => {
    fc.assert(
      fc.property(uniqueNamesArb(3), uniqueNamesArb(2), (dirs, names) => {
        const docs = {};
        for (const dir of dirs) {
          docs[`${dir}/README.md`] = `# ${dir}\n`;
          for (const name of names) {
            docs[`${dir}/${name}.md`] = `# ${name}\n\nBody.\n`;
          }
        }
        withSandbox({ docs }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: dirs.join(' ') });

          expect(result.status).toBe(0);
          const output = result.files.filter((file) => file.startsWith('build/staging/markdown-docs/'));
          expect(output.filter((file) => file.endsWith('.md'))).toEqual([]);
          for (const dir of dirs) {
            expect(output).toContain(`${OUTPUT_ROOT}/${dir}/index.html`);
            for (const name of names) {
              expect(output).toContain(`${OUTPUT_ROOT}/${dir}/${name}.html`);
            }
          }
        });
      }),
      spawningOptions(10)
    );
  }, 120000);

  it('should warn and create no output directory for a PUBLIC_DOC_DIRS entry that does not exist', () => {
    const sandbox = createSandbox({ docs: { 'guides/README.md': '# Guides\n' } });
    try {
      const result = runScript(sandbox, SCRIPT, { PUBLIC_DOC_DIRS: 'guides missing-dir' });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '[03-generate-markdown-docs] WARN: Directory does not exist: docs/end-user/missing-dir, skipping'
      );
      expect(fs.existsSync(path.join(sandbox.repoDir, OUTPUT_ROOT, 'missing-dir'))).toBe(false);
      expect(result.files).toContain(`${OUTPUT_ROOT}/guides/index.html`);
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);
});
