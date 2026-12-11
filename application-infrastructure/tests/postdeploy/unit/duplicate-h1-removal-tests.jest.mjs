// Unit tests for duplicate H1 heading removal in 03-generate-markdown-docs.sh
// Validates: The first # heading is stripped from the temp markdown copy before
// Pandoc conversion so the HTML output contains only the <header> title, not a
// duplicate <h1> in the body.
// 0-0-8-revive-postdeploy-tests: runs the real 03 script once on four page layouts with stub aws
// and pandoc commands (Requirements 3.6, 4.4, 4.7). The stub pandoc copies the Markdown into
// the page body, so the output shows exactly what the script's sed call left of each page.
// The old suite tested a copy of the logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { callsOf, createSandbox, removeSandbox, runScript } from '../helpers/run-script.mjs';

const OUTPUT_DIR = 'build/staging/markdown-docs/docs/guides';

// Four layouts: H1 first with more H1s later, H1 not on the first line, no H1, only ## headings
const PAGES = {
  'first-h1': '# First Heading\n\nBody paragraph.\n\n## Subheading\n\n# Second Heading\n\nMore text.\n',
  'late-h1': 'Some preamble text\n\n# Late Heading\n\nMore content.\n',
  'no-h1': 'Plain text without any heading.\n\nSecond paragraph.\n',
  'only-h2': '## Only H2\n\nSome text.\n'
};

describe('Duplicate H1 removal (unit)', () => {
  let sandbox;
  let result;
  const html = {};

  beforeAll(() => {
    const docs = Object.fromEntries(
      Object.entries(PAGES).map(([name, markdown]) => [`guides/${name}.md`, markdown])
    );
    sandbox = createSandbox({ docs });
    result = runScript(sandbox, '03-generate-markdown-docs.sh', { PUBLIC_DOC_DIRS: 'guides' });
    for (const name of Object.keys(PAGES)) {
      html[name] = fs.readFileSync(path.join(sandbox.repoDir, OUTPUT_DIR, `${name}.html`), 'utf8');
    }
  }, 120000);

  afterAll(() => {
    if (sandbox) {
      removeSandbox(sandbox);
    }
  });

  it('ran the script and called only the pandoc stub, once per page', () => {
    expect(result.status).toBe(0);
    expect(callsOf(result.calls, 'pandoc')).toHaveLength(Object.keys(PAGES).length);
    expect(callsOf(result.calls, 'aws')).toEqual([]);
  });

  it('should remove the first H1 heading line', () => {
    expect(html['first-h1']).not.toContain('# First Heading');
    expect(html['first-h1']).toContain('Body paragraph.');
  });

  it('should only remove the first H1, not subsequent ones', () => {
    expect(html['first-h1']).not.toContain('# First Heading');
    expect(html['first-h1']).toContain('# Second Heading');
    expect(html['first-h1']).toContain('More text.');
  });

  it('should leave content unchanged when there is no H1', () => {
    expect(html['no-h1']).toContain(PAGES['no-h1']);
  });

  it('should not remove ## headings', () => {
    expect(html['first-h1']).toContain('## Subheading');
    expect(html['only-h2']).toContain('## Only H2');
  });

  it('should handle H1 that is not on the first line', () => {
    expect(html['late-h1']).not.toContain('# Late Heading');
    expect(html['late-h1']).toContain('Some preamble text');
    expect(html['late-h1']).toContain('More content.');
  });

  it('should strip only the first H1 line using sed', () => {
    // The script removed the heading from its temporary copy, not from the source docs
    const source = fs.readFileSync(path.join(sandbox.repoDir, 'docs/end-user/guides/first-h1.md'), 'utf8');
    expect(source).toBe(PAGES['first-h1']);
    expect(html['first-h1']).not.toContain('# First Heading');
    expect(html['first-h1']).toContain('# Second Heading');
  });

  it('should leave file unchanged when no H1 exists', () => {
    expect(html['only-h2']).toContain(PAGES['only-h2']);
  });

  it('should use the first H1 text as the page title, or the file name when there is none', () => {
    expect(html['first-h1']).toContain('<title>First Heading</title>');
    expect(html['late-h1']).toContain('<title>Late Heading</title>');
    expect(html['no-h1']).toContain('<title>no-h1</title>');
    expect(html['only-h2']).toContain('<title>only-h2</title>');
  });
});
