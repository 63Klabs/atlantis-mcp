// Feature: user-profile-enhancement, Property 4: Profile response completeness
// Spec 0-0-9-api-key-expiry-and-profile-updates: the ten-field response (Requirements 8.1, 8.7, 18.3) and CP11 (profile sign-in renewal)
'use strict';

const fc = require('fast-check');

/* ------------------------------------------------------------------ */
/*  Mock Setup                                                        */
/*  All external dependencies are mocked before requiring the service */
/* ------------------------------------------------------------------ */

// >! Mock DynamoDB SDK to prevent real AWS calls
jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({}))
}));
jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn().mockReturnValue({
    send: jest.fn()
  }) },
  GetCommand: jest.fn(),
  PutCommand: jest.fn(),
  DeleteCommand: jest.fn(),
  QueryCommand: jest.fn(),
  UpdateCommand: jest.fn()
}));

// >! Mock cache-data to prevent real AWS calls
jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
      log: jest.fn(),
      info: jest.fn()
    },
    CachedSsmParameter: jest.fn().mockImplementation(() => ({
      getValue: jest.fn().mockResolvedValue('test-value')
    }))
  }
}));

// >! Mock Config to provide controlled settings
const mockSessionHashSaltGetValue = jest.fn().mockResolvedValue('test-session-salt');
jest.mock('../../config', () => ({
  Config: {
    settings: jest.fn().mockReturnValue({
      usersTable: 'test-Users',
      sessionsTable: 'test-Sessions',
      cognito: { userPoolId: { getValue: jest.fn().mockResolvedValue('us-east-1_TestPool') } },
      ssm: {
        apiKeyHashSalt: { getValue: jest.fn().mockResolvedValue('test-salt') },
        sessionHashSalt: { getValue: mockSessionHashSaltGetValue }
      },
      rateLimits: {
        public: { limitPerWindow: 50, windowInMinutes: 60 },
        registered: { limitPerWindow: 100, windowInMinutes: 60 },
        paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
        private: { limitPerWindow: 6000, windowInMinutes: 1440 }
      }
    }),
    promise: jest.fn().mockResolvedValue(undefined),
    prime: jest.fn().mockResolvedValue(undefined)
  }
}));

// >! Mock User DAO — controls user record and session record responses
const mockQueryByEmail = jest.fn();
const mockGetSessionRecord = jest.fn();
const mockRenewAccountTtl = jest.fn();
jest.mock('../../models/user', () => ({
  queryByEmail: mockQueryByEmail,
  getSessionRecord: mockGetSessionRecord,
  renewAccountTtl: mockRenewAccountTtl,
  getUserByKeyHash: jest.fn(),
  putUserRecord: jest.fn(),
  deleteUserRecord: jest.fn(),
  updateUserTier: jest.fn()
}));

const { getProfile } = require('../../services/profile');

/* ------------------------------------------------------------------ */
/*  Arbitraries                                                       */
/* ------------------------------------------------------------------ */

/** Generate a tier value from the valid set */
const tierArb = fc.constantFrom('registered', 'paid', 'private');

/** Generate a future ISO 8601 date string or null for tierExpiresAt */
const tierExpiresAtArb = fc.oneof(
  fc.constant(null),
  fc.date({ min: new Date(Date.now() + 86400000), max: new Date('2030-12-31') })
    .map(d => d.toISOString())
);

/** Generate a valid email address */
const emailArb = fc.emailAddress();

/** Generate a valid ISO 8601 createdAt date string */
const createdAtArb = fc
  .date({ min: new Date('2020-01-01'), max: new Date() })
  .map(d => d.toISOString());

/** Generate a Cognito sub (UUID-like string) */
const cognitoSubArb = fc.uuid();

/**
 * Generate a user record with all required fields.
 * Uses future tierExpiresAt so the stored tier is the effective tier.
 */
const userRecordArb = fc.record({
  email: emailArb,
  tier: tierArb,
  tierExpiresAt: tierExpiresAtArb,
  createdAt: createdAtArb,
  cognitoSub: cognitoSubArb,
  // >! Hash-shaped pk (64 hex characters) so the leak check below can recognize it
  pk: fc.hexaString({ minLength: 64, maxLength: 64 }).map(s => `KEY#${s}`)
});

const DAY_SEC = 24 * 60 * 60;
const TEN_FIELDS = [
  'createdAt', 'email', 'keyExpiresAt', 'keyState', 'memberSince',
  'nextTier', 'nextTierExpiresAt', 'rateLimits', 'tier', 'tierExpiresAt'
];

/**
 * Generate a session state: either an existing session record with
 * remaining/limit values, or null (no session record).
 */
const sessionStateArb = fc.oneof(
  fc.constant(null),
  fc.record({
    remaining: fc.integer({ min: 0, max: 10000 }),
    limit: fc.integer({ min: 1, max: 10000 }),
    pk: fc.string(),
    ttl: fc.integer({ min: 0 })
  })
);

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

/**
 * Configure mocks for a single property test iteration.
 *
 * @param {Object} userRecord - Generated user record
 * @param {Object|null} sessionState - Generated session state or null
 */
function configureMocks(userRecord, sessionState) {
  mockQueryByEmail.mockReset();
  mockGetSessionRecord.mockReset();
  mockRenewAccountTtl.mockReset();
  mockRenewAccountTtl.mockResolvedValue();

  mockQueryByEmail.mockResolvedValue([userRecord]);
  mockGetSessionRecord.mockResolvedValue(sessionState);
}

/* ------------------------------------------------------------------ */
/*  Property 4: Profile response completeness                        */
/* ------------------------------------------------------------------ */

/**
 * Validates: Requirements 5.1
 */
describe('Property 4: Profile response completeness', () => {

  it('profile response contains all required fields with correct types for any valid user and session state', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        sessionStateArb,
        async (userRecord, sessionState) => {
          configureMocks(userRecord, sessionState);

          const body = await getProfile(userRecord.email, userRecord.cognitoSub);

          // >! Verify all required top-level fields exist with correct types
          expect(typeof body.email).toBe('string');
          expect(typeof body.tier).toBe('string');
          expect(body.tierExpiresAt === null || typeof body.tierExpiresAt === 'string').toBe(true);
          expect(typeof body.createdAt).toBe('string');
          expect(body.nextTier === null || typeof body.nextTier === 'string').toBe(true);
          expect(body.nextTierExpiresAt === null || typeof body.nextTierExpiresAt === 'string').toBe(true);
          expect(body.keyExpiresAt === null || typeof body.keyExpiresAt === 'string').toBe(true);
          expect(['active', 'expired', 'malformed']).toContain(body.keyState);
          expect(body.memberSince === null || typeof body.memberSince === 'string').toBe(true);

          // >! Verify rateLimits object exists with all required fields
          expect(body.rateLimits).toBeDefined();
          expect(typeof body.rateLimits).toBe('object');
          expect(typeof body.rateLimits.limit).toBe('number');
          expect(typeof body.rateLimits.remaining).toBe('number');
          expect(typeof body.rateLimits.windowResetAt).toBe('number');
          expect(typeof body.rateLimits.windowMinutes).toBe('number');
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 8.1, 8.7**
   */
  it('response has exactly the ten fields and leaks no pk, cognitoSub, ttl, or hash-shaped value', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        sessionStateArb,
        fc.option(fc.integer({ min: 1, max: 2000000000 }), { nil: undefined }),
        async (userRecord, sessionState, ttl) => {
          const record = ttl === undefined ? userRecord : { ...userRecord, ttl };
          configureMocks(record, sessionState);

          const body = await getProfile(record.email, record.cognitoSub);

          // >! Exactly the ten fields: no pk, cognitoSub, ttl, or any other attribute of the record
          expect(Object.keys(body).sort()).toEqual(TEN_FIELDS);
          for (const name of ['pk', 'cognitoSub', 'ttl']) {
            expect(body).not.toHaveProperty(name);
            expect(body.rateLimits).not.toHaveProperty(name);
          }
          expect(Object.keys(body.rateLimits).sort()).toEqual(['limit', 'remaining', 'windowMinutes', 'windowResetAt']);

          // >! No identifier value and no hash-shaped value anywhere in the serialized response
          const serialized = JSON.stringify(body);
          expect(serialized).not.toMatch(/[0-9a-f]{64}/i);
          expect(serialized).not.toContain(record.pk);
          expect(serialized).not.toContain(record.cognitoSub);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('email in response matches the user record email', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        sessionStateArb,
        async (userRecord, sessionState) => {
          configureMocks(userRecord, sessionState);

          const body = await getProfile(userRecord.email, userRecord.cognitoSub);

          expect(body.email).toBe(userRecord.email);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('remaining equals full tier limit when no session record exists', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        async (userRecord) => {
          configureMocks(userRecord, null);

          const body = await getProfile(userRecord.email, userRecord.cognitoSub);

          // >! remaining should equal the tier's limitPerWindow
          expect(body.rateLimits.remaining).toBe(body.rateLimits.limit);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('remaining equals session record remaining, capped at the limit, when session exists', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        fc.record({
          remaining: fc.integer({ min: 0, max: 10000 }),
          limit: fc.integer({ min: 1, max: 10000 }),
          pk: fc.string(),
          ttl: fc.integer({ min: 0 })
        }),
        async (userRecord, sessionRecord) => {
          configureMocks(userRecord, sessionRecord);

          const body = await getProfile(userRecord.email, userRecord.cognitoSub);

          // >! remaining is the session record's remaining value, never above the limit
          expect(body.rateLimits.remaining).toBe(Math.min(sessionRecord.remaining, body.rateLimits.limit));
        }
      ),
      { numRuns: 100 }
    );
  });
});

/* ------------------------------------------------------------------ */
/*  CP11: profile sign-in renews the account lifetime                 */
/* ------------------------------------------------------------------ */

/** Whole seconds a ttl may be below now + 90 days and still be renewed, kept clear of the boundary so the clock cannot flip a case */
const RENEWABLE_TTL_MAX_OFFSET_SEC = 90 * DAY_SEC - 3600;

/** Generate a ttl that the Renewal rule renews: at least an hour under 90 days ahead (may be in the past) */
const renewableTtlArb = fc.integer({ min: -365 * DAY_SEC, max: RENEWABLE_TTL_MAX_OFFSET_SEC })
  .map(offset => Math.floor(Date.now() / 1000) + offset);

/** Generate a ttl that the Renewal rule leaves alone: at least an hour over 90 days ahead */
const farTtlArb = fc.integer({ min: 90 * DAY_SEC + 3600, max: 400 * DAY_SEC })
  .map(offset => Math.floor(Date.now() / 1000) + offset);

/**
 * **Validates: Requirements 7.1, 7.2, 7.3, 18.3 (CP11)**
 */
describe('CP11: profile sign-in renewal', () => {
  it('sends exactly one renewal for the record and its owner, with a ttl 120 days ahead, when 90 days or less remain', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        renewableTtlArb,
        sessionStateArb,
        async (userRecord, ttl, sessionState) => {
          const record = { ...userRecord, ttl };
          configureMocks(record, sessionState);
          const beforeSec = Math.floor(Date.now() / 1000);

          await getProfile(record.email, record.cognitoSub);
          const afterSec = Math.floor(Date.now() / 1000);

          expect(mockRenewAccountTtl).toHaveBeenCalledTimes(1);
          const [pk, sub, newTtl] = mockRenewAccountTtl.mock.calls[0];
          expect(pk).toBe(record.pk);
          expect(sub).toBe(record.cognitoSub);
          expect(newTtl).toBeGreaterThanOrEqual(beforeSec + 120 * DAY_SEC);
          expect(newTtl).toBeLessThanOrEqual(afterSec + 120 * DAY_SEC);
          expect(newTtl).toBeGreaterThan(ttl);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('sends no renewal when more than 90 days remain, when ttl is missing or not a number, or when the record belongs to another user', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        fc.oneof(farTtlArb, fc.constant(undefined), fc.constant(null), fc.constant('1767225600'), fc.constant(Number.NaN)),
        renewableTtlArb,
        cognitoSubArb,
        async (userRecord, unrenewableTtl, renewableTtl, otherSub) => {
          fc.pre(otherSub !== userRecord.cognitoSub);

          // >! Not renewable: far, missing, or not a finite number
          configureMocks({ ...userRecord, ttl: unrenewableTtl }, null);
          await getProfile(userRecord.email, userRecord.cognitoSub);
          expect(mockRenewAccountTtl).not.toHaveBeenCalled();

          // >! Renewable but the token's sub is not the record's owner: no write
          configureMocks({ ...userRecord, ttl: renewableTtl }, null);
          await getProfile(userRecord.email, otherSub);
          expect(mockRenewAccountTtl).not.toHaveBeenCalled();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('still returns the profile when the renewal write is refused or fails', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        renewableTtlArb,
        fc.constantFrom('ConditionalCheckFailedException', 'ProvisionedThroughputExceededException', 'Error'),
        async (userRecord, ttl, errorName) => {
          const record = { ...userRecord, ttl };
          configureMocks(record, null);
          const failure = new Error('write refused');
          failure.name = errorName;
          mockRenewAccountTtl.mockRejectedValue(failure);

          const body = await getProfile(record.email, record.cognitoSub);

          expect(mockRenewAccountTtl).toHaveBeenCalledTimes(1);
          expect(Object.keys(body).sort()).toEqual(TEN_FIELDS);
          expect(body.email).toBe(record.email);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('makes no renewal when a read of the profile fails', () => {
    return fc.assert(
      fc.asyncProperty(
        userRecordArb,
        renewableTtlArb,
        async (userRecord, ttl) => {
          const record = { ...userRecord, ttl };
          configureMocks(record, null);
          mockGetSessionRecord.mockRejectedValue(new Error('sessions read failed'));

          await expect(getProfile(record.email, record.cognitoSub)).rejects.toThrow('sessions read failed');
          expect(mockRenewAccountTtl).not.toHaveBeenCalled();
        }
      ),
      { numRuns: 100 }
    );
  });
});
