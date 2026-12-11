// Feature: docs-breadcrumb-footer, Property 4: Footer uniqueness and position
// Validates: Requirements 2.1, 2.4

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { loadHelper } from '../helpers/load-helpers.mjs';

const { injectFooter } = loadHelper('docs-nav-helpers');

/**
 * Arbitrary for HTML body content strings that do not contain </body> or </BODY>.
 * These are wrapped in a minimal Pandoc HTML structure for testing.
 */
const bodyContent = fc.string({ minLength: 0, maxLength: 200 })
  .filter(s => !s.includes('</body>') && !s.includes('</BODY>'));

describe('Property 4: Footer uniqueness and position', () => {
  it('footer markup appears exactly once and before </body>, containing copyright-year span and 63Klabs text', () => {
    fc.assert(
      fc.property(bodyContent, (content) => {
        const page = `<!DOCTYPE html><html><head><title>Test</title></head><body>${content}</body></html>`;
        const result = injectFooter(page);

        // Req 2.1 + 2.4: Footer markup appears exactly once
        const footerMatches = result.match(/<footer>/g);
        expect(footerMatches).not.toBeNull();
        expect(footerMatches).toHaveLength(1);

        const footerCloseMatches = result.match(/<\/footer>/g);
        expect(footerCloseMatches).not.toBeNull();
        expect(footerCloseMatches).toHaveLength(1);

        // Req 2.4: Footer appears before </body>
        const footerPos = result.indexOf('<footer>');
        const bodyClosePos = result.indexOf('</body>');
        expect(footerPos).toBeLessThan(bodyClosePos);

        // Req 2.2: Footer contains settings.footer token (resolved at deploy time)
        expect(result).toContain('{{{settings.footer}}}');

        // Req 2.1: Year script is adjacent to footer
        expect(result).toContain('copyright-year');
      }),
      { numRuns: 100 }
    );
  });
});
