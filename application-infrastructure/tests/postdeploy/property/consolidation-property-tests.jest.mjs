// Feature: post-deployment-static-generation, Property 5: Consolidation preserves directory structure without collisions
// Validates: Requirements 6.2, 6.4
// 0-0-8-revive-postdeploy-tests: runs the real 04-consolidate-and-deploy.sh with stub aws and
// pandoc commands (Requirements 3.6, 4.5, 4.7). The stub aws makes `s3 sync --delete` harmless:
// the test asserts the call and the fake bucket in the stub log. The old suite tested a copy
// of the copy logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  FAKE,
  INFRA_DIR,
  callsOf,
  createSandbox,
  expectedCalls,
  listFiles,
  removeSandbox,
  runScript,
  withSandbox
} from '../helpers/run-script.mjs';
import { spawningOptions, uniqueNamesArb } from '../helpers/property-support.mjs';

const SCRIPT = '04-consolidate-and-deploy.sh';
const PUBLIC_DIR = path.join(INFRA_DIR, 'src/static/public');
const OPENAPI = '{"openapi":"3.0.1","info":{"title":"Fake API"}}\n';
const ENV_SH = `export REST_API_ID="${FAKE.STUB_REST_API_ID}"\nexport API_STAGE_NAME="${FAKE.STUB_API_STAGE_NAME}"\n`;

/**
 * Build staging fixtures for a generated set of Markdown output directories.
 *
 * Every file's content names its source and path, so a file that another source overwrote is
 * visible. The content holds no `{{{` token, so apply-settings.js leaves it unchanged.
 *
 * @param {string[]} dirs - Generated directory names
 * @returns {Object.<string,string>} Staging files keyed by path under build/staging/
 */
function stagingFixture(dirs) {
  const staging = {
    'api-docs/docs/api/index.html': 'SOURCE:api-docs:docs/api/index.html\n',
    'markdown-docs/docs/css/style.css': 'SOURCE:markdown-docs:docs/css/style.css\n',
    'api-spec/openapi.json': OPENAPI,
    'api-spec/env.sh': ENV_SH
  };
  for (const dir of dirs) {
    for (const file of ['index.html', 'page.html']) {
      staging[`markdown-docs/docs/${dir}/${file}`] = `SOURCE:markdown-docs:docs/${dir}/${file}\n`;
    }
  }
  return staging;
}

/**
 * Files under the real static site's public/ directory, as paths relative to it.
 *
 * @returns {string[]} Sorted relative paths
 */
const publicFiles = () => listFiles(PUBLIC_DIR);

const finalFile = (sandbox, relative) => fs.readFileSync(path.join(sandbox.repoDir, 'build/final', relative), 'utf8');

describe('Property 5: Consolidation preserves directory structure without collisions', () => {
  it('Every file from every staging directory is present at correct relative path in build/final/', () => {
    fc.assert(
      fc.property(uniqueNamesArb(3), (dirs) => {
        withSandbox({ staging: stagingFixture(dirs) }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT);

          expect(result.status).toBe(0);
          const finalFiles = result.files.filter((file) => file.startsWith('build/final/')).map((f) => f.slice('build/final/'.length));
          // Every generated page and stylesheet is at the same relative path with the same content
          for (const [relative, content] of Object.entries(stagingFixture(dirs))) {
            if (relative.startsWith('api-docs/') || relative.startsWith('markdown-docs/')) {
              const target = relative.replace(/^(api-docs|markdown-docs)\//, '');
              expect(finalFiles).toContain(target);
              expect(finalFile(sandbox, target)).toBe(content);
            }
          }
          // Every file of the static site's public/ directory is present
          for (const file of publicFiles()) {
            expect(finalFiles).toContain(file);
          }
          // The OpenAPI spec is copied for download
          expect(finalFile(sandbox, 'docs/api/openapi.json')).toBe(OPENAPI);
          // The sync call uses the fake bucket, with --delete, and nothing else ran against aws
          expect(callsOf(result.calls, 'aws')).toEqual(expectedCalls(SCRIPT));
          const sync = callsOf(result.calls, 'aws').at(-1);
          expect(sync.args).toEqual([
            's3', 'sync', 'build/final',
            `s3://${FAKE.S3_STATIC_HOST_BUCKET}/${FAKE.STAGE_ID}/public/`, '--delete'
          ]);
        });
      }),
      spawningOptions(5)
    );
  }, 120000);

  it('No file from one staging directory overwrites a file from another', () => {
    fc.assert(
      fc.property(uniqueNamesArb(3), (dirs) => {
        withSandbox({ staging: stagingFixture(dirs) }, (sandbox) => {
          const result = runScript(sandbox, SCRIPT);

          expect(result.status).toBe(0);
          // Each consolidated page still carries the marker of its own source and path
          const markers = result.files
            .filter((file) => file.startsWith('build/final/docs/') && file.endsWith('.html'))
            .filter((file) => file.split('/')[3] !== 'rate-limits' && file !== 'build/final/docs/index.html')
            .map((file) => [file, finalFile(sandbox, file.slice('build/final/'.length))]);
          expect(markers.length).toBeGreaterThan(0);
          for (const [file, content] of markers) {
            const relative = file.slice('build/final/'.length);
            expect(content).toMatch(new RegExp(`^SOURCE:(api-docs|markdown-docs):${relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n$`));
          }
          // The static site's own pages are not replaced by staged content
          expect(finalFile(sandbox, 'docs/rate-limits/index.html')).not.toContain('SOURCE:');
        });
      }),
      spawningOptions(5)
    );
  }, 120000);

  it('Previous build/final/ is removed before consolidation', () => {
    const sandbox = createSandbox({
      staging: stagingFixture(['guides']),
      files: { 'build/final/stale.txt': 'left over from a previous run\n', 'build/final/docs/old/page.html': 'old\n' }
    });
    try {
      const result = runScript(sandbox, SCRIPT);

      expect(result.status).toBe(0);
      expect(result.files).not.toContain('build/final/stale.txt');
      expect(result.files).not.toContain('build/final/docs/old/page.html');
      expect(result.stdout).toContain('[04-consolidate-and-deploy] INFO: Removed existing build/final');
      expect(callsOf(result.calls, 'aws').at(-1).args).toContain('--delete');
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);
});
