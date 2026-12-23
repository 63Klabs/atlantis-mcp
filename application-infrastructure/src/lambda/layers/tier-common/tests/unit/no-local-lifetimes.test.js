'use strict';
/**
 * Unit test: no caller of the tier-common layer keeps its own key or account lifetime.
 *
 * Purpose: The 120-day key and account lifetime and the 90-day account lifetime of the
 * Read function live only in `nodejs/key-expiry.js`. The four callers must take them
 * from the layer. This test reads each caller with `fs` and fails when its source
 * contains `120 * 24`, `90 * 24`, `120*24`, or `90*24`.
 *
 * Setup: None. Reads source files only; nothing is loaded or run.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 5.8, Design 1.4)
 *
 * Validates: Requirements 1.8, 5.6, 18.6.
 */
const fs = require('fs');
const path = require('path');

/** The lambda source root, four levels above this file (tests/unit -> tier-common -> layers -> lambda). */
const LAMBDA_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/** Callers that must not hold a local lifetime literal, relative to the lambda source root. */
const CALLERS = Object.freeze([
  'auth-function/handlers/post-confirmation.js',
  'auth-function/services/key-regenerate.js',
  'auth-function/services/voucher-redeem.js',
  'read-function/utils/auth-resolver.js'
]);

/** Literal forms that mean a local 90 or 120 day lifetime. */
const FORBIDDEN = Object.freeze(['120 * 24', '90 * 24', '120*24', '90*24']);

describe('no local key or account lifetimes in the layer callers', () => {
  test.each(CALLERS)('%s contains no 90 or 120 day literal', (relativePath) => {
    const source = fs.readFileSync(path.join(LAMBDA_ROOT, relativePath), 'utf8');
    const found = FORBIDDEN.filter((literal) => source.includes(literal));
    expect(found).toEqual([]);
  });
});
