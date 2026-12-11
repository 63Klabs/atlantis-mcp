// Unit tests for the landing page HTML structure
// Validates: Requirements 5.1, 5.2, 5.4

import { describe, it, expect, beforeAll } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

const PUBLIC_DIR = path.resolve(__dirname, '../../../src/static/public');
const INDEX_PATH = path.join(PUBLIC_DIR, 'index.html');

describe('Landing page (index.html)', () => {
  let html;

  beforeAll(() => {
    html = fs.readFileSync(INDEX_PATH, 'utf8');
  });

  it('should be a valid HTML5 document', () => {
    expect(html).toMatch(/<!DOCTYPE html>/i);
    expect(html).toMatch(/<html[^>]*lang="en"/);
    expect(html).toMatch(/<head>/);
    expect(html).toMatch(/<body>/);
  });

  it('should include a meta viewport tag for responsive layout', () => {
    expect(html).toMatch(/<meta[^>]*name="viewport"/);
  });

  it('should contain a navigation link to docs/api/', () => {
    expect(html).toMatch(/href=["']\/?docs\/api\/["']/);
  });

  it('should contain a navigation link to docs/tools/', () => {
    expect(html).toMatch(/href=["']\/?docs\/tools\/["']/);
  });

  it('should not reference any JavaScript framework or external JS files', () => {
    // >! External scripts are not allowed on the landing page; inline scripts are
    // >! (the copyright year and the chat animation). Pinned CDN scripts on other pages
    // >! are covered by src/static/tests/external-scripts-pinned.jest.mjs.
    expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
    // No common framework references
    expect(html.toLowerCase()).not.toMatch(/react/);
    expect(html.toLowerCase()).not.toMatch(/angular/);
    expect(html.toLowerCase()).not.toMatch(/vue\.js/);
  });

  it('should contain a project title', () => {
    expect(html).toMatch(/<h1[^>]*>.*\S+.*<\/h1>/s);
  });

  it('should contain a description paragraph', () => {
    expect(html).toMatch(/<p[^>]*class="description"[^>]*>.*\S+.*<\/p>/s);
  });

  it('should link stylesheets that exist under public/', () => {
    const tags = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
      .filter((tag) => /\brel\s*=\s*["']?stylesheet["']?/i.test(tag));
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      expect(href).toBeDefined();
      // Resolve as the browser does from /index.html: ../css/index.css is /css/index.css
      const url = new URL(href, 'https://landing.invalid/index.html');
      expect(url.host).toBe('landing.invalid');
      expect(fs.existsSync(path.join(PUBLIC_DIR, decodeURIComponent(url.pathname)))).toBe(true);
    }
  });
});
