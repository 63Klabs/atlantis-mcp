/**
 * Property-Based Tests for S3Common pure functions
 *
 * - PR1: isAccessAllowed is true exactly when the trimmed, lower-cased
 *        atlantis-mcp:Allow value equals "true"
 * - PR2: orderNamespaces returns a permutation of the discovered namespaces,
 *        listed names first in priority order, the rest in discovered order
 * - PR3: every entry returned by parseIndexPriority matches the namespace
 *        rule and is unique
 *
 * Uses fast-check, 100 runs per property. No child process, no S3 call:
 * only the pure functions are called, and cache-data is mocked so the module
 * loads without AWS.
 */

const fc = require('fast-check');

jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      isProduction: jest.fn(() => false)
    },
    AWS: {
      s3: {
        client: {
          send: jest.fn()
        }
      }
    }
  }
}));

jest.mock('../../../utils/error-handler', () => ({
  logS3Error: jest.fn()
}));

const S3Common = require('../../../models/s3-common');

const NUM_RUNS = 100;
const ALLOW_KEY = 'atlantis-mcp:Allow';
const NAMESPACE_RULE = /^[a-z0-9][a-z0-9-]*$/;

// Namespace-shaped strings: lowercase letters, digits, hyphen, starting with a letter or digit
const namespaceArb = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,11}$/);

describe('S3Common - Property Tests', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('PR1: isAccessAllowed matches the trimmed, lower-cased Allow value', () => {
    /**
     * **Validates: Requirements 11.1, 11.3**
     */
    test('returns true exactly when the Allow value, trimmed and lower-cased, equals "true"', () => {
      const allowValueArb = fc.option(
        fc.oneof(
          fc.string(),
          fc.constantFrom('true', 'TRUE', ' True ', '\ttrue\n', 'false', 'yes', '1')
        ),
        { nil: undefined }
      );
      // Other atlantis-mcp: keys must not change the outcome
      const otherTagsArb = fc.dictionary(
        fc.stringMatching(/^atlantis-mcp:[A-Za-z]{1,12}$/).filter(key => key !== ALLOW_KEY),
        fc.string(),
        { maxKeys: 5 }
      );

      fc.assert(
        fc.property(allowValueArb, otherTagsArb, (allowValue, otherTags) => {
          const tags = { ...otherTags };
          if (allowValue !== undefined) {
            tags[ALLOW_KEY] = allowValue;
          }
          const expected = typeof allowValue === 'string' && allowValue.trim().toLowerCase() === 'true';
          return S3Common.isAccessAllowed(tags) === expected;
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe('PR2: orderNamespaces is a priority-first permutation', () => {
    /**
     * **Validates: Requirements 11.2, 11.3**
     */
    test('output is a permutation of discovered; listed names lead in priority order; the rest keep discovered order', () => {
      const casesArb = fc.uniqueArray(namespaceArb, { maxLength: 10 }).chain(discovered => {
        // Priority entries come from the discovered names (when there are any) and from extra names
        const priorityEntryArb = discovered.length > 0
          ? fc.oneof(fc.constantFrom(...discovered), namespaceArb)
          : namespaceArb;
        return fc.tuple(fc.constant(discovered), fc.array(priorityEntryArb, { maxLength: 12 }));
      });

      fc.assert(
        fc.property(casesArb, ([discovered, priority]) => {
          const result = S3Common.orderNamespaces(discovered, priority);

          // Permutation: same length and same members
          expect(result).toHaveLength(discovered.length);
          expect([...result].sort()).toEqual([...discovered].sort());

          // Listed names that were discovered come first, in priority order, once each
          const discoveredSet = new Set(discovered);
          const listed = [...new Set(priority)].filter(ns => discoveredSet.has(ns));
          expect(result.slice(0, listed.length)).toEqual(listed);

          // The rest keep their relative order from discovered
          const listedSet = new Set(listed);
          expect(result.slice(listed.length)).toEqual(discovered.filter(ns => !listedSet.has(ns)));
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe('PR3: parseIndexPriority returns only valid, unique namespaces', () => {
    /**
     * **Validates: Requirements 11.3**
     */
    test('every entry matches the namespace rule, is at most 63 characters, and appears once', () => {
      const mixedEntryArb = fc.oneof(
        namespaceArb,
        fc.string({ maxLength: 20 }),
        fc.constantFrom('', ' ', '-x', 'A', 'a..b', 'x'.repeat(64), ' padded ')
      );
      const valueArb = fc.oneof(
        fc.string(),
        fc.array(mixedEntryArb, { maxLength: 12 }).map(entries => entries.join(','))
      );

      fc.assert(
        fc.property(valueArb, value => {
          const parsed = S3Common.parseIndexPriority(value);
          expect(new Set(parsed).size).toBe(parsed.length);
          for (const entry of parsed) {
            expect(entry).toMatch(NAMESPACE_RULE);
            expect(entry.length).toBeLessThanOrEqual(63);
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });
});
