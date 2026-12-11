// Feature: post-deployment-static-generation, Property 2: Generator output isolation
// Validates: Requirements 3.3, 4.2, 4.4, 8.4
// 0-0-8-revive-postdeploy-tests: runs the real 02 and 03 scripts with stub aws and pandoc
// commands (Requirements 3.6, 4.2, 4.7). The old suite tested a copy of the logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  FIXTURES_DIR,
  callsOf,
  createSandbox,
  hashFiles,
  listFiles,
  removeSandbox,
  runScript,
  withSandbox
} from '../helpers/run-script.mjs';
import { spawningOptions, uniqueNamesArb } from '../helpers/property-support.mjs';

const SPEC_FIXTURE = { copyFrom: path.join(FIXTURES_DIR, 'openapi-sample.json') };

/** A generated docs tree: 1 to 3 directories with 1 to 3 Markdown files each. */
const docsTreeArb = uniqueNamesArb(3).chain((dirs) =>
  fc.tuple(...dirs.map(() => uniqueNamesArb(3))).map((fileLists) =>
    dirs.map((dir, index) => ({ dir, files: fileLists[index] }))
  )
);

/**
 * Build the `docs` fixture for createSandbox from a generated tree.
 *
 * @param {Array.<{dir: string, files: string[]}>} tree - Generated tree
 * @returns {Object.<string,string>} Fixture files keyed by path under docs/end-user/
 */
function docsFixture(tree) {
  const docs = {};
  for (const { dir, files } of tree) {
    docs[`${dir}/README.md`] = `# ${dir} index\n\nIndex of ${dir}.\n`;
    for (const name of files) {
      docs[`${dir}/${name}.md`] = `# ${name} page\n\nContent of ${name}.\n`;
    }
  }
  return docs;
}

describe('Property 2: Generator output isolation', () => {
  it('API doc generator should not modify files outside its staging directory', () => {
    withSandbox({ staging: { 'api-spec/openapi.json': SPEC_FIXTURE } }, (sandbox) => {
      const before = hashFiles(sandbox.repoDir);

      const result = runScript(sandbox, '02-generate-api-docs.sh');

      expect(result.status).toBe(0);
      expect(result.calls).toEqual([]);
      const after = hashFiles(sandbox.repoDir);
      const changed = [...after.keys()].filter((file) => before.get(file) !== after.get(file));
      expect(changed.length).toBeGreaterThan(0);
      expect(changed.filter((file) => !file.startsWith('build/staging/api-docs/'))).toEqual([]);
      // Nothing that existed before was removed
      expect([...before.keys()].filter((file) => !after.has(file))).toEqual([]);
    });
  }, 120000);

  it('Markdown doc generator should not modify files outside its staging directory', () => {
    fc.assert(
      fc.property(docsTreeArb, (tree) => {
        withSandbox({ docs: docsFixture(tree) }, (sandbox) => {
          const sourceBefore = hashFiles(path.join(sandbox.repoDir, 'docs'));
          const before = new Set(listFiles(sandbox.repoDir));

          const result = runScript(sandbox, '03-generate-markdown-docs.sh', {
            PUBLIC_DOC_DIRS: tree.map((entry) => entry.dir).join(' ')
          });

          expect(result.status).toBe(0);
          // Every new file is under the generator's own staging directory
          const added = listFiles(sandbox.repoDir).filter((file) => !before.has(file));
          expect(added.length).toBeGreaterThan(0);
          expect(added.filter((file) => !file.startsWith('build/staging/markdown-docs/'))).toEqual([]);
          // The temporary working copy is removed, and the source docs are untouched
          expect(listFiles(path.join(sandbox.repoDir, 'build/tmp'))).toEqual([]);
          expect(hashFiles(path.join(sandbox.repoDir, 'docs'))).toEqual(sourceBefore);
          // One pandoc call per Markdown file, and no aws call
          const mdCount = tree.reduce((sum, entry) => sum + entry.files.length + 1, 0);
          expect(callsOf(result.calls, 'pandoc')).toHaveLength(mdCount);
          expect(callsOf(result.calls, 'aws')).toEqual([]);
        });
      }),
      spawningOptions(5)
    );
  }, 120000);

  it('No generator should create files outside the build/ directory tree', () => {
    const tree = [{ dir: 'guides', files: ['intro', 'setup'] }];
    const sandbox = createSandbox({
      docs: docsFixture(tree),
      staging: { 'api-spec/openapi.json': SPEC_FIXTURE }
    });
    try {
      const before = new Set(listFiles(sandbox.repoDir));

      expect(runScript(sandbox, '02-generate-api-docs.sh').status).toBe(0);
      expect(runScript(sandbox, '03-generate-markdown-docs.sh', { PUBLIC_DOC_DIRS: 'guides' }).status).toBe(0);

      const added = listFiles(sandbox.repoDir).filter((file) => !before.has(file));
      expect(added.length).toBeGreaterThan(0);
      expect(added.filter((file) => !file.startsWith('build/'))).toEqual([]);
      // Only build/ and docs/ exist at the root of the sandbox repository, apart from the symlink
      const topLevel = fs.readdirSync(sandbox.repoDir).sort();
      expect(topLevel).toEqual(['application-infrastructure', 'build', 'docs']);
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);
});
