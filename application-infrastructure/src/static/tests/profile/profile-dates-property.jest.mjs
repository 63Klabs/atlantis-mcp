/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import fc from 'fast-check';
import { loadPage, setupCognitoMock, executePageScripts } from '../helpers/load-page.mjs';

/**
 * Property test for the profile page's date display.
 *
 * **CP14: No "Invalid Date" on the profile page**
 * **Validates: Requirements 11.4, 12.4, 18.4**
 *
 * For any strings or `null` in the profile response's date fields (`memberSince`, `createdAt`,
 * `keyExpiresAt`, `tierExpiresAt`, `nextTierExpiresAt`), no element of the profile page has
 * text containing "Invalid Date". No network: `fetch` is a stub, and the clock is fixed.
 */

const HTML_PATH = resolve(import.meta.dirname, '../../public/profile/index.html');
const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0);
const NUM_RUNS = 120;

/**
 * A value for one date field: a valid ISO string, an arbitrary string, a string that looks like
 * a date but is not one, or `null`.
 */
const dateFieldArb = fc.oneof(
  // noInvalidDate: fast-check 4 may otherwise draw an Invalid Date, and toISOString() throws on it
  fc.date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2100-01-01T00:00:00Z'), noInvalidDate: true }).map((d) => d.toISOString()),
  fc.string({ maxLength: 40 }),
  fc.constantFrom('', '2027-02-30', '2026-13-01', '0000-00-00', 'NaN', 'undefined', 'Invalid Date', '2026-06-15T25:00:00Z'),
  fc.constant(null)
);

const tierArb = fc.constantFrom('registered', 'paid', 'private');
const keyStateArb = fc.constantFrom('active', 'expired', 'malformed');

/**
 * Let pending promise callbacks run.
 *
 * @returns {Promise<void>}
 */
async function flush() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Load the profile page with the given response body and return the page text.
 *
 * @param {Object} body - Body for GET /auth/profile
 * @param {string} html - Page HTML from `loadPage`
 * @returns {Promise<string>} Text content of the rendered body, without scripts
 */
async function renderProfile(body, html) {
  const session = {
    isValid: jest.fn().mockReturnValue(true),
    getIdToken: jest.fn().mockReturnValue({ getJwtToken: jest.fn().mockReturnValue('e30.e30.sig') })
  };
  const cognitoUser = {
    getSession: jest.fn().mockImplementation((callback) => callback(null, session)),
    signOut: jest.fn()
  };
  const cognitoMock = setupCognitoMock();
  cognitoMock.CognitoUserPool.mockImplementation(() => ({
    signUp: jest.fn(),
    getCurrentUser: jest.fn().mockReturnValue(cognitoUser)
  }));
  window.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: jest.fn().mockResolvedValue(body)
  });

  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, HTML_PATH);
  await flush();
  // Text of the rendered elements only: script source is not page text.
  const copy = document.body.cloneNode(true);
  copy.querySelectorAll('script, noscript').forEach((node) => node.remove());
  return copy.textContent;
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW_MS });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  document.body.innerHTML = '';
  delete window.AmazonCognitoIdentity;
  delete window.PasswordValidator;
  delete window.fetch;
});

describe('CP14: profile page never shows "Invalid Date"', () => {
  it('holds for arbitrary strings and null in every date field', async () => {
    const html = loadPage(HTML_PATH);
    // Date.now() is frozen by the fake clock, so draw the seed from Math.random.
    const seed = process.env.FC_SEED ? parseInt(process.env.FC_SEED, 10) : Math.floor(Math.random() * 2 ** 31);
    // Log the seed so a failure can be reproduced with FC_SEED.
    process.stdout.write(`CP14 seed: ${seed}\n`);

    await fc.assert(
      fc.asyncProperty(
        fc.record({
          memberSince: dateFieldArb,
          createdAt: dateFieldArb,
          keyExpiresAt: dateFieldArb,
          tierExpiresAt: dateFieldArb,
          nextTierExpiresAt: dateFieldArb,
          tier: tierArb,
          nextTier: fc.option(tierArb, { nil: null }),
          keyState: keyStateArb
        }),
        async (fields) => {
          const text = await renderProfile({ email: 'person@example.com', ...fields }, html);
          // Guard against a vacuous pass: the profile content must have rendered.
          expect(document.getElementById('profile-content').classList.contains('hidden')).toBe(false);
          expect(document.getElementById('user-email').textContent).toBe('person@example.com');
          document.body.innerHTML = '';
          expect(text).not.toContain('Invalid Date');
        }
      ),
      { numRuns: NUM_RUNS, seed, endOnFailure: true }
    );
  }, 60000);
});
