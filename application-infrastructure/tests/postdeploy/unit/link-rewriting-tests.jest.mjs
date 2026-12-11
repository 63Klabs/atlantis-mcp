// Unit tests for markdown-to-HTML link rewriting in 03-generate-markdown-docs.sh
// Validates: Internal .md links are rewritten to .html, README.md -> index.html
// 0-0-8-revive-postdeploy-tests: runs the real 03 script once on fixtures with stub aws and
// pandoc commands (Requirements 3.6, 4.4, 4.7). The stub pandoc copies the Markdown into the
// page body unchanged, so the fixtures write each link as inline HTML. The old suite tested
// a copy of the sed expressions.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { callsOf, createSandbox, removeSandbox, runScript } from '../helpers/run-script.mjs';

const OUTPUT_DIR = 'build/staging/markdown-docs/docs/tools';

// The index page (README.md) and a sub-page (amazon-q.md) of the "tools" directory
const INDEX_MD = [
  '# Tools',
  '',
  '<p><a href="../tools/README.md">Tools</a></p>',
  '<p><a href="../troubleshooting/README.md#rate-limiting">Rate Limiting</a></p>',
  '<p><a href="../use-cases/README.md">Use Cases</a></p>',
  '<p><a href="./cloudformation-parameters.md">Parameters</a></p>',
  '<p><a href="amazon-q.md">Amazon Q</a></p>',
  '<p><a href="amazon-q.md#setup">Amazon Q setup</a></p>',
  "<p><a href='../tools/README.md'>single quoted index</a> <a href='amazon-q.md'>single quoted</a> <a href='amazon-q.md#x'>single quoted anchor</a></p>",
  '<p><a href="https://github.com/63klabs/atlantis">GitHub</a></p>',
  '<p><a href="#section-name">Section</a></p>',
  '<p><a href="foo.md">Foo</a> and <a href="bar.md">Bar</a></p>',
  '<p>Edit the file README.md for details</p>',
  ''
].join('\n');

const SUB_MD = [
  '# Amazon Q',
  '',
  '<p><a href="README.md">Back to tools</a></p>',
  ''
].join('\n');

describe('Markdown link rewriting', () => {
  let sandbox;
  let result;
  let indexHtml;
  let subHtml;

  beforeAll(() => {
    sandbox = createSandbox({
      docs: { 'tools/README.md': INDEX_MD, 'tools/amazon-q.md': SUB_MD }
    });
    result = runScript(sandbox, '03-generate-markdown-docs.sh', { PUBLIC_DOC_DIRS: 'tools' });
    indexHtml = fs.readFileSync(path.join(sandbox.repoDir, OUTPUT_DIR, 'index.html'), 'utf8');
    subHtml = fs.readFileSync(path.join(sandbox.repoDir, OUTPUT_DIR, 'amazon-q.html'), 'utf8');
  }, 120000);

  afterAll(() => {
    if (sandbox) {
      removeSandbox(sandbox);
    }
  });

  it('ran the script and called only the pandoc stub', () => {
    expect(result.status).toBe(0);
    expect(callsOf(result.calls, 'pandoc')).toHaveLength(2);
    expect(callsOf(result.calls, 'aws')).toEqual([]);
  });

  it('should rename README.html to index.html', () => {
    expect(result.files).toContain(`${OUTPUT_DIR}/index.html`);
    expect(result.files).not.toContain(`${OUTPUT_DIR}/README.html`);
  });

  it('should rewrite README.md to index.html', () => {
    expect(indexHtml).toContain('<a href="../tools/index.html">Tools</a>');
    expect(indexHtml).toContain('<a href="../use-cases/index.html">Use Cases</a>');
    expect(subHtml).toContain('<a href="index.html">Back to tools</a>');
  });

  it('should rewrite .md links to .html', () => {
    expect(indexHtml).toContain('<a href="amazon-q.html">Amazon Q</a>');
  });

  it('should rewrite .md links with anchors to .html', () => {
    expect(indexHtml).toContain('<a href="../troubleshooting/index.html#rate-limiting">Rate Limiting</a>');
    expect(indexHtml).toContain('<a href="amazon-q.html#setup">Amazon Q setup</a>');
  });

  it('should rewrite relative parent directory links', () => {
    expect(indexHtml).toContain('<a href="../use-cases/index.html">Use Cases</a>');
  });

  it('should rewrite same-directory .md links', () => {
    expect(indexHtml).toContain('<a href="./cloudformation-parameters.html">Parameters</a>');
  });

  it('should rewrite single-quoted href attributes', () => {
    expect(indexHtml).toContain("<a href='../tools/index.html'>single quoted index</a>");
    expect(indexHtml).toContain("<a href='amazon-q.html'>single quoted</a>");
    expect(indexHtml).toContain("<a href='amazon-q.html#x'>single quoted anchor</a>");
  });

  it('should not modify external URLs', () => {
    expect(indexHtml).toContain('<a href="https://github.com/63klabs/atlantis">GitHub</a>');
  });

  it('should not modify anchor-only links', () => {
    expect(indexHtml).toContain('<a href="#section-name">Section</a>');
  });

  it('should handle multiple links in one line', () => {
    expect(indexHtml).toContain('<a href="foo.html">Foo</a> and <a href="bar.html">Bar</a>');
  });

  it('should not modify .md inside text content (only href attributes)', () => {
    expect(indexHtml).toContain('<p>Edit the file README.md for details</p>');
  });

  it('should rewrite links in an HTML file using sed', () => {
    // The sed passes in the script left no .md href in either generated page
    expect(indexHtml).not.toMatch(/href=["'][^"']*\.md["'#]/);
    expect(subHtml).not.toMatch(/href=["'][^"']*\.md["'#]/);
  });

  it('should add the breadcrumb for the index page and for the sub-page', () => {
    // Index page: Home > Docs > Tools (plain text); sub-page: Home > Docs > Tools (link) > page title
    expect(indexHtml).toContain(
      '<nav aria-label="Breadcrumb" class="breadcrumb-nav"><ol><li><a href="/">Home</a></li><li><a href="/docs/">Docs</a></li><li aria-current="page">Tools</li></ol></nav>'
    );
    expect(subHtml).toContain(
      '<nav aria-label="Breadcrumb" class="breadcrumb-nav"><ol><li><a href="/">Home</a></li><li><a href="/docs/">Docs</a></li><li><a href="/docs/tools/">Tools</a></li><li aria-current="page">Amazon Q</li></ol></nav>'
    );
  });

  it('should end both pages with the footer and the year script before </body>', () => {
    for (const html of [indexHtml, subHtml]) {
      const footer = html.indexOf('<footer>{{{settings.footer}}}</footer>');
      const yearScript = html.indexOf("document.getElementById('copyright-year')");
      const bodyEnd = html.indexOf('</body>');
      expect(footer).toBeGreaterThan(-1);
      expect(yearScript).toBeGreaterThan(footer);
      expect(bodyEnd).toBeGreaterThan(yearScript);
    }
  });
});
