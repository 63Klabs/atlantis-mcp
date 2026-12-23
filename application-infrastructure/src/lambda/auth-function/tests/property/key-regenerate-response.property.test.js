/**
 * Property 5: Key regenerate response structure
 *
 * Validates: Requirements 17.2, 2.2, 2.4, 2.5, 18.3
 *
 * For any valid user record, the key regeneration response SHALL always
 * contain exactly the fields { apiKey, message, createdAt, keyExpiresAt }
 * where apiKey matches the format /^atl_[0-9a-f]{32}$/, message is a
 * non-empty string, createdAt is the ISO 8601 issue time, and keyExpiresAt
 * is exactly 120 days after createdAt.
 *
 * CP12 (spec 0-0-9-api-key-expiry-and-profile-updates): for any regeneration
 * input, the new record's keyExpiresAt is the regeneration time plus 120 days
 * (whatever the old record's keyExpiresAt held, including an expired or
 * malformed value), and its accountCreatedAt is the old accountCreatedAt or,
 * when absent, the old createdAt, or is omitted when neither exists.
 *
 * The same inputs may carry a remembered lower tier (fallbackTier and
 * fallbackExpiresAt); the new record carries both unchanged, or neither
 * when the old record has none (spec 0-0-7-lapsed-tier-downgrade).
 *
 * Tests the service layer directly (not through controllers).
 *
 * @module tests/property/key-regenerate-response
 */

'use strict';

const fc = require('fast-check');

/* ------------------------------------------------------------------ */
/*  Mock Setup                                                        */
/* ------------------------------------------------------------------ */

// Mock @63klabs/cache-data
jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      error: jest.fn(),
      warn: jest.fn(),
      log: jest.fn(),
      info: jest.fn(),
      debug: jest.fn()
    }
  }
}));

// Mock ../config
const mockSettings = {
  ssm: {
    apiKeyHashSalt: {
      getValue: jest.fn().mockResolvedValue('test-salt-value')
    }
  }
};

jest.mock('../../config', () => ({
  Config: {
    settings: jest.fn(() => mockSettings)
  }
}));

// Mock ../../models/user
const mockQueryByEmail = jest.fn();
const mockDeleteUserRecord = jest.fn().mockResolvedValue();
const mockPutUserRecord = jest.fn().mockResolvedValue();
jest.mock('../../models/user', () => ({
  queryByEmail: mockQueryByEmail,
  deleteUserRecord: mockDeleteUserRecord,
  putUserRecord: mockPutUserRecord
}));

// Mock ../../services/cognito
const mockUpdateUserAttributes = jest.fn().mockResolvedValue();
jest.mock('../../services/cognito', () => ({
  updateUserAttributes: mockUpdateUserAttributes
}));

// >! Do NOT mock api-key — use real generateApiKey to test actual key format
// The real generateApiKey uses crypto.randomBytes, producing valid atl_ keys

const { regenerateKey } = require('../../services/key-regenerate');

/* ------------------------------------------------------------------ */
/*  Arbitraries                                                       */
/* ------------------------------------------------------------------ */

/** Generate a tier value from the valid set */
const tierArb = fc.constantFrom('registered', 'paid', 'private');

/** Generate a valid email address */
const emailArb = fc.emailAddress();

/** Generate a Cognito sub (UUID-like string) */
const cognitoSubArb = fc.uuid();

/** Generate tierExpiresAt: null or future date */
const tierExpiresAtArb = fc.oneof(
  fc.constant(null),
  fc.date({ min: new Date(Date.now() + 86400000), max: new Date('2030-12-31') })
    .map(d => d.toISOString())
);

const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_LIFETIME_MS = 120 * DAY_MS;
const ACCOUNT_LIFETIME_SEC = 120 * 24 * 60 * 60;

/** Generate an ISO 8601 UTC timestamp between 2020 and 2030 */
const isoDateArb = fc.date({ min: new Date('2020-01-01'), max: new Date('2030-12-31') })
  .map(d => d.toISOString());

/** Generate an old keyExpiresAt: absent, null, past, future, or a value that does not parse (expired and malformed keys regenerate too) */
const oldKeyExpiresAtArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  isoDateArb,
  fc.constantFrom('not-a-date', '2027-02-30', '', 'x'.repeat(40)),
  fc.constantFrom(12345, {}, [], true)
);

/** Generate an optional remembered lower tier (absent, or both attributes present) */
const fallbackArb = fc.option(
  fc.record({
    fallbackTier: fc.constantFrom('registered', 'paid'),
    fallbackExpiresAt: tierExpiresAtArb
  }),
  { nil: undefined }
);
/** Generate a user record with all required fields and an optional fallback */
const userRecordArb = fc.tuple(
  fc.record({
    email: emailArb,
    tier: tierArb,
    tierExpiresAt: tierExpiresAtArb,
    cognitoSub: cognitoSubArb,
    pk: fc.hexaString({ minLength: 8, maxLength: 16 }).map(s => `KEY#${s}`),
    createdAt: fc.option(isoDateArb, { nil: undefined }),
    accountCreatedAt: fc.option(isoDateArb, { nil: undefined }),
    keyExpiresAt: oldKeyExpiresAtArb
  }),
  fallbackArb
).map(([record, fallback]) => (fallback ? { ...record, ...fallback } : record));

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

/**
 * Configure mocks for a single property test iteration.
 *
 * @param {Object} userRecord - Generated user record
 */
function configureMocks(userRecord) {
  mockQueryByEmail.mockReset();
  mockDeleteUserRecord.mockReset();
  mockPutUserRecord.mockReset();
  mockUpdateUserAttributes.mockReset();
  mockSettings.ssm.apiKeyHashSalt.getValue.mockClear();

  mockQueryByEmail.mockResolvedValue([userRecord]);
  mockDeleteUserRecord.mockResolvedValue();
  mockPutUserRecord.mockResolvedValue();
  mockUpdateUserAttributes.mockResolvedValue();
  mockSettings.ssm.apiKeyHashSalt.getValue.mockResolvedValue('test-salt-value');
}

/* ------------------------------------------------------------------ */
/*  Property 5: Key regenerate response structure                     */
/* ------------------------------------------------------------------ */

/**
 * **Validates: Requirements 17.2**
 */
describe('Property 5: Key regenerate response structure', () => {

  it('response contains apiKey matching /^atl_[0-9a-f]{32}$/ and a non-empty message for any valid user record', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord);

          const result = await regenerateKey(userRecord.email, userRecord.cognitoSub);

          // >! Verify response has exactly the expected fields
          expect(Object.keys(result).sort()).toEqual(['apiKey', 'createdAt', 'keyExpiresAt', 'message']);

          // >! Verify apiKey matches the required format
          expect(result.apiKey).toMatch(/^atl_[0-9a-f]{32}$/);

          // >! Verify message is a non-empty string
          expect(typeof result.message).toBe('string');
          expect(result.message.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('new record carries the old record fallback attributes unchanged, or neither', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord);
          const result = await regenerateKey(userRecord.email, userRecord.cognitoSub);
          // >! Response shape is unchanged by the fallback copy
          expect(Object.keys(result).sort()).toEqual(['apiKey', 'createdAt', 'keyExpiresAt', 'message']);
          const newRecord = mockPutUserRecord.mock.calls[0][0];
          if (userRecord.fallbackTier !== undefined && userRecord.fallbackTier !== null) {
            expect(newRecord.fallbackTier).toBe(userRecord.fallbackTier);
            expect(newRecord.fallbackExpiresAt).toBe(userRecord.fallbackExpiresAt);
          } else {
            expect(newRecord).not.toHaveProperty('fallbackTier');
            expect(newRecord).not.toHaveProperty('fallbackExpiresAt');
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 2.2, 2.4, 2.5 (CP12)**
   */
  it('CP12: keyExpiresAt is regeneration + 120 days and ttl is regeneration + 120 days, whatever the old record held', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord);
          const beforeMs = Date.now();
          const result = await regenerateKey(userRecord.email, userRecord.cognitoSub);
          const afterMs = Date.now();
          const newRecord = mockPutUserRecord.mock.calls[0][0];

          // >! createdAt is the issue time; keyExpiresAt is exactly 120 days after it, as an ISO 8601 UTC string
          const issuedMs = new Date(newRecord.createdAt).getTime();
          expect(issuedMs).toBeGreaterThanOrEqual(beforeMs);
          expect(issuedMs).toBeLessThanOrEqual(afterMs);
          expect(newRecord.createdAt).toBe(new Date(issuedMs).toISOString());
          expect(newRecord.keyExpiresAt).toBe(new Date(issuedMs + KEY_LIFETIME_MS).toISOString());
          // >! The old keyExpiresAt (valid, expired, or malformed) is never carried over
          expect(newRecord.keyExpiresAt).not.toBe(userRecord.keyExpiresAt);
          // >! Account lifetime: ttl is the same clock reading plus 120 days, in whole seconds
          expect(newRecord.ttl).toBe(Math.floor(issuedMs / 1000) + ACCOUNT_LIFETIME_SEC);

          // >! The response carries the same two dates as the stored record
          expect(result.createdAt).toBe(newRecord.createdAt);
          expect(result.keyExpiresAt).toBe(newRecord.keyExpiresAt);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirement 2.5 (CP12)**
   */
  it('CP12: accountCreatedAt is the old accountCreatedAt, else the old createdAt, else omitted', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord);
          await regenerateKey(userRecord.email, userRecord.cognitoSub);
          const newRecord = mockPutUserRecord.mock.calls[0][0];

          const expected = userRecord.accountCreatedAt ?? userRecord.createdAt;
          if (expected === undefined || expected === null) {
            expect(newRecord).not.toHaveProperty('accountCreatedAt');
          } else {
            expect(newRecord.accountCreatedAt).toBe(expected);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('apiKey is unique across regenerations', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord);
          const result1 = await regenerateKey(userRecord.email, userRecord.cognitoSub);

          configureMocks(userRecord);
          const result2 = await regenerateKey(userRecord.email, userRecord.cognitoSub);

          // >! Each regeneration should produce a different key
          // (extremely unlikely to collide with 128-bit entropy)
          expect(result1.apiKey).not.toBe(result2.apiKey);
        }
      ),
      { numRuns: 50 }
    );
  });
});
