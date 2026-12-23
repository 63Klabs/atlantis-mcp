/**
 * Unit tests for Profile Service
 *
 * Tests the business logic in services/profile.js including:
 * - Effective tier computation (expired vs active tiers)
 * - Session record present vs absent (remaining calculation)
 * - Rate limit config lookup from Config.settings()
 * - User not found error handling
 *
 * @module tests/unit/profile-service
 */

'use strict';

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
  rateLimits: {
    public: { limitPerWindow: 50, windowInMinutes: 60 },
    registered: { limitPerWindow: 100, windowInMinutes: 60 },
    paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
    private: { limitPerWindow: 6000, windowInMinutes: 1440 }
  },
  ssm: {
    sessionHashSalt: {
      getValue: jest.fn().mockResolvedValue('test-session-salt')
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
const mockGetSessionRecord = jest.fn();
const mockRenewAccountTtl = jest.fn();
jest.mock('../../models/user', () => ({
  queryByEmail: mockQueryByEmail,
  getSessionRecord: mockGetSessionRecord,
  renewAccountTtl: mockRenewAccountTtl
}));

const { getProfile, computeEffectiveTier } = require('../../services/profile');
// >! The real layer: the profile computes its window and Sessions key with the same code as the Read function
const TierCommon = require('../../utils/tier-common');
/** Fixed clock so the window and key are known. */
const FIXED_NOW_MS = Date.parse('2026-06-15T14:20:00Z');
const { USER_NOT_FOUND_STATUS } = require('../../utils/status-codes');
const { tools: { DebugAndLog } } = require('@63klabs/cache-data');

/* ------------------------------------------------------------------ */
/*  Tests                                                             */
/* ------------------------------------------------------------------ */

describe('Profile Service', () => {

  beforeEach(() => {
    jest.clearAllMocks();
    mockRenewAccountTtl.mockReset();
    mockRenewAccountTtl.mockResolvedValue(undefined);

    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  /* -------------------------------------------------------------- */
  /*  computeEffectiveTier                                          */
  /* -------------------------------------------------------------- */

  describe('computeEffectiveTier', () => {
    it('should return stored tier when tierExpiresAt is null', () => {
      expect(computeEffectiveTier('paid', null)).toBe('paid');
    });

    it('should return stored tier when tierExpiresAt is in the future', () => {
      const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      expect(computeEffectiveTier('paid', futureDate)).toBe('paid');
    });

    it('should fall back to registered when tierExpiresAt is in the past', () => {
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      expect(computeEffectiveTier('paid', pastDate)).toBe('registered');
    });

    it('should fall back to registered for private tier when expired', () => {
      const pastDate = new Date(Date.now() - 1000).toISOString();
      expect(computeEffectiveTier('private', pastDate)).toBe('registered');
    });

    it('should return registered tier as-is regardless of expiration', () => {
      expect(computeEffectiveTier('registered', null)).toBe('registered');
    });
  });

  /* -------------------------------------------------------------- */
  /*  getProfile                                                    */
  /* -------------------------------------------------------------- */

  describe('getProfile', () => {
    it('should return complete profile with session record present', async () => {
      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'test@example.com',
        tier: 'registered',
        cognitoSub: 'test-sub-123',
        tierExpiresAt: null,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue({
        pk: 'session-pk-hash',
        remaining: 42,
        limit: 100
      });

      const result = await getProfile('test@example.com', 'test-sub-123');

      expect(result.email).toBe('test@example.com');
      expect(result.tier).toBe('registered');
      expect(result.tierExpiresAt).toBeNull();
      expect(result.createdAt).toBe('2025-01-15T10:30:00.000Z');
      expect(result.rateLimits.limit).toBe(100);
      expect(result.rateLimits.remaining).toBe(42);
      expect(result.rateLimits.windowResetAt)
        .toBe(TierCommon.computeWindowBoundaries(60, FIXED_NOW_MS).resetTimeMinutes * 60);
      expect(result.rateLimits.windowMinutes).toBe(60);
    });

    it('should return full tier limit as remaining when no session record exists', async () => {
      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'test@example.com',
        tier: 'registered',
        cognitoSub: 'test-sub-123',
        tierExpiresAt: null,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      const result = await getProfile('test@example.com', 'test-sub-123');

      expect(result.rateLimits.remaining).toBe(100);
      expect(result.rateLimits.limit).toBe(100);
    });

    it('should compute effective tier as registered when tierExpiresAt is in the past', async () => {
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'expired@example.com',
        tier: 'paid',
        cognitoSub: 'expired-sub-789',
        tierExpiresAt: pastDate,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      const result = await getProfile('expired@example.com', 'expired-sub-789');

      // Effective tier should be 'registered' because tierExpiresAt is in the past
      expect(result.tier).toBe('registered');
      // Rate limits should match registered tier config
      expect(result.rateLimits.limit).toBe(100);
      expect(result.rateLimits.windowMinutes).toBe(60);
      // The lapsed end date is no longer the end of the tier served: registered has no end date
      // (spec 0-0-9-api-key-expiry-and-profile-updates, Requirement 8.2)
      expect(result.tierExpiresAt).toBeNull();
      expect(result.nextTier).toBeNull();
      expect(result.nextTierExpiresAt).toBeNull();
    });

    it('should treat a malformed tierExpiresAt as registered and log one TIER_EXPIRY_MALFORMED warning', async () => {
      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'malformed@example.com',
        tier: 'paid',
        cognitoSub: 'malformed-sub-001',
        tierExpiresAt: 'not-a-date',
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      const result = await getProfile('malformed@example.com', 'malformed-sub-001');

      // Fail closed: registered tier and limits
      expect(result.tier).toBe('registered');
      expect(result.rateLimits.limit).toBe(100);
      expect(result.rateLimits.windowMinutes).toBe(60);

      // Exactly one TIER_EXPIRY_MALFORMED warning, without identifying values
      const malformedWarnings = DebugAndLog.warn.mock.calls
        .filter(args => String(args[0]).includes('TIER_EXPIRY_MALFORMED'));
      expect(malformedWarnings).toHaveLength(1);
      const logged = JSON.stringify(DebugAndLog.warn.mock.calls);
      expect(logged).not.toContain('KEY#somehash');
      expect(logged).not.toContain('malformed-sub-001');
      expect(logged).not.toContain('malformed@example.com');
    });

    it('should report the Fallback tier and its limits for a lapsed record with a valid fallback, without fallback attributes', async () => {
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const fallbackEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'lapsed@example.com',
        tier: 'private',
        cognitoSub: 'lapsed-sub-002',
        tierExpiresAt: pastDate,
        fallbackTier: 'paid',
        fallbackExpiresAt: fallbackEnd,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      const result = await getProfile('lapsed@example.com', 'lapsed-sub-002');

      // The remembered tier is served, with its limits
      expect(result.tier).toBe('paid');
      expect(result.rateLimits.limit).toBe(3000);
      expect(result.rateLimits.windowMinutes).toBe(1440);
      expect(result.rateLimits.remaining).toBe(3000);

      // Neither fallback attribute is returned
      expect(result).not.toHaveProperty('fallbackTier');
      expect(result).not.toHaveProperty('fallbackExpiresAt');
      expect(JSON.stringify(result)).not.toContain('fallback');

      // A valid fallback is not a malformed value
      const malformedWarnings = DebugAndLog.warn.mock.calls
        .filter(args => String(args[0]).includes('TIER_EXPIRY_MALFORMED'));
      expect(malformedWarnings).toHaveLength(0);
    });

    it('should use paid tier rate limits for active paid user', async () => {
      const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'paid@example.com',
        tier: 'paid',
        cognitoSub: 'paid-sub-456',
        tierExpiresAt: futureDate,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      const result = await getProfile('paid@example.com', 'paid-sub-456');

      expect(result.tier).toBe('paid');
      expect(result.rateLimits.limit).toBe(3000);
      expect(result.rateLimits.windowMinutes).toBe(1440);
      expect(result.rateLimits.remaining).toBe(3000);
    });

    it('should throw 422 when user not found', async () => {
      mockQueryByEmail.mockResolvedValue([]);

      await expect(getProfile('unknown@example.com', 'test-sub-456'))
        .rejects.toMatchObject({
          statusCode: USER_NOT_FOUND_STATUS,
          message: 'User not found'
        });

      // Verify no session or SSM calls made
      expect(mockGetSessionRecord).not.toHaveBeenCalled();
      expect(mockSettings.ssm.sessionHashSalt.getValue).not.toHaveBeenCalled();
    });

    it('should throw 422 when queryByEmail returns null', async () => {
      mockQueryByEmail.mockResolvedValue(null);

      await expect(getProfile('unknown@example.com', 'test-sub-456'))
        .rejects.toMatchObject({
          statusCode: USER_NOT_FOUND_STATUS,
          message: 'User not found'
        });
    });

    it('should read the Sessions record under the layer key for the registered tier', async () => {
      mockQueryByEmail.mockResolvedValue([{
        pk: 'KEY#somehash',
        email: 'test@example.com',
        tier: 'registered',
        cognitoSub: 'test-sub-123',
        tierExpiresAt: null,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);
      mockGetSessionRecord.mockResolvedValue(null);

      await getProfile('test@example.com', 'test-sub-123');

      const { windowStartMinutes } = TierCommon.computeWindowBoundaries(60, FIXED_NOW_MS);
      expect(mockGetSessionRecord).toHaveBeenCalledWith(TierCommon.computeSessionKey({
        tier: 'registered',
        identity: 'test-sub-123',
        windowStartMinutes,
        salt: 'test-session-salt'
      }));
    });

    it('should propagate DynamoDB errors', async () => {
      mockQueryByEmail.mockRejectedValue(new Error('DynamoDB connection error'));

      await expect(getProfile('test@example.com', 'test-sub-123'))
        .rejects.toThrow('DynamoDB connection error');
    });
  });

  /* -------------------------------------------------------------- */
  /*  Spec 0-0-9-api-key-expiry-and-profile-updates                  */
  /* -------------------------------------------------------------- */

  describe('getProfile: tier timeline, key dates, and member since', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const TEN_FIELDS = [
      'createdAt', 'email', 'keyExpiresAt', 'keyState', 'memberSince',
      'nextTier', 'nextTierExpiresAt', 'rateLimits', 'tier', 'tierExpiresAt'
    ];

    /**
     * Build the record the lookup returns, with a key that is active and an account `ttl` that
     * does not need renewal, so a test only sets what it checks.
     *
     * @param {Object} [overrides] - Attribute overrides (an `undefined` value removes the attribute)
     * @returns {Object} Users record
     */
    function record(overrides = {}) {
      const base = {
        pk: 'KEY#somehash',
        email: 'test@example.com',
        tier: 'registered',
        cognitoSub: 'test-sub-123',
        tierExpiresAt: null,
        createdAt: '2026-05-01T10:00:00.000Z',
        keyExpiresAt: '2026-08-29T10:00:00.000Z',
        accountCreatedAt: '2026-01-15T10:30:00.000Z',
        ttl: Math.floor(FIXED_NOW_MS / 1000) + 110 * 24 * 60 * 60,
        ...overrides
      };
      for (const key of Object.keys(base)) {
        if (base[key] === undefined) {
          delete base[key];
        }
      }
      return base;
    }

    /**
     * Run a profile request for a record.
     *
     * @param {Object} userRecord - Users record
     * @returns {Promise<Object>} Profile
     */
    async function profileFor(userRecord) {
      mockQueryByEmail.mockResolvedValue([userRecord]);
      mockGetSessionRecord.mockResolvedValue(null);
      return getProfile(userRecord.email, userRecord.cognitoSub);
    }

    /**
     * Count the log lines that start with a name.
     *
     * @param {string} name - Log line name
     * @returns {Array} Matching `DebugAndLog.warn` calls
     */
    function warningsNamed(name) {
      return DebugAndLog.warn.mock.calls.filter(args => String(args[0]).startsWith(name));
    }

    describe('the ten response fields', () => {
      it('returns exactly the ten documented fields', async () => {
        const result = await profileFor(record());
        expect(Object.keys(result).sort()).toEqual(TEN_FIELDS);
      });

      it('never returns pk, cognitoSub, ttl, a hash, or a fallback attribute', async () => {
        const result = await profileFor(record({
          tier: 'private',
          tierExpiresAt: new Date(FIXED_NOW_MS + 30 * DAY_MS).toISOString(),
          fallbackTier: 'paid',
          fallbackExpiresAt: null
        }));
        const serialized = JSON.stringify(result);
        for (const forbidden of ['pk', 'cognitoSub', 'ttl', 'KEY#', 'test-sub-123', 'fallbackTier', 'fallbackExpiresAt']) {
          expect(serialized).not.toContain(forbidden);
        }
        expect(serialized).not.toMatch(/[0-9a-f]{64}/);
      });
    });

    describe('tier timeline (one case per row of the Next tier table)', () => {
      it('no end date: tier as stored, no end, no next tier', async () => {
        const result = await profileFor(record({ tier: 'paid', tierExpiresAt: null }));
        expect(result).toMatchObject({ tier: 'paid', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
      });

      it('no end date (attribute absent): tier as stored, no end, no next tier', async () => {
        const result = await profileFor(record({ tier: 'private', tierExpiresAt: undefined }));
        expect(result).toMatchObject({ tier: 'private', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
      });

      it('active end date with no fallback: next tier is registered with no end', async () => {
        const end = new Date(FIXED_NOW_MS + 30 * DAY_MS).toISOString();
        const result = await profileFor(record({ tier: 'paid', tierExpiresAt: end }));
        expect(result).toMatchObject({ tier: 'paid', tierExpiresAt: end, nextTier: 'registered', nextTierExpiresAt: null });
      });

      it('active end date with a dated valid fallback: next tier is the fallback with its end', async () => {
        const end = new Date(FIXED_NOW_MS + 30 * DAY_MS).toISOString();
        const fallbackEnd = new Date(FIXED_NOW_MS + 200 * DAY_MS).toISOString();
        const result = await profileFor(record({
          tier: 'private', tierExpiresAt: end, fallbackTier: 'paid', fallbackExpiresAt: fallbackEnd
        }));
        expect(result).toMatchObject({
          tier: 'private', tierExpiresAt: end, nextTier: 'paid', nextTierExpiresAt: fallbackEnd
        });
      });

      it('active end date with a permanent fallback: next tier is the fallback with a null end', async () => {
        const end = new Date(FIXED_NOW_MS + 30 * DAY_MS).toISOString();
        const result = await profileFor(record({
          tier: 'private', tierExpiresAt: end, fallbackTier: 'paid', fallbackExpiresAt: null
        }));
        expect(result).toMatchObject({ tier: 'private', tierExpiresAt: end, nextTier: 'paid', nextTierExpiresAt: null });
      });

      it('active end date with a fallback that lapses before the main end: next tier is registered', async () => {
        const end = new Date(FIXED_NOW_MS + 30 * DAY_MS).toISOString();
        const fallbackEnd = new Date(FIXED_NOW_MS + 10 * DAY_MS).toISOString();
        const result = await profileFor(record({
          tier: 'private', tierExpiresAt: end, fallbackTier: 'paid', fallbackExpiresAt: fallbackEnd
        }));
        expect(result).toMatchObject({ tier: 'private', nextTier: 'registered', nextTierExpiresAt: null });
      });

      it('malformed end date: registered, no end, no next tier', async () => {
        const result = await profileFor(record({ tier: 'paid', tierExpiresAt: 'not-a-date' }));
        expect(result).toMatchObject({ tier: 'registered', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
        expect(warningsNamed('TIER_EXPIRY_MALFORMED')).toHaveLength(1);
      });

      it('lapsed with a dated valid fallback: the fallback tier and its end, then registered', async () => {
        const fallbackEnd = new Date(FIXED_NOW_MS + 40 * DAY_MS).toISOString();
        const result = await profileFor(record({
          tier: 'private',
          tierExpiresAt: new Date(FIXED_NOW_MS - DAY_MS).toISOString(),
          fallbackTier: 'paid',
          fallbackExpiresAt: fallbackEnd
        }));
        expect(result).toMatchObject({
          tier: 'paid', tierExpiresAt: fallbackEnd, nextTier: 'registered', nextTierExpiresAt: null
        });
      });

      it('lapsed with a permanent fallback: the fallback tier with no end and no next tier', async () => {
        const result = await profileFor(record({
          tier: 'private',
          tierExpiresAt: new Date(FIXED_NOW_MS - DAY_MS).toISOString(),
          fallbackTier: 'paid',
          fallbackExpiresAt: null
        }));
        expect(result).toMatchObject({ tier: 'paid', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
      });

      it('lapsed with no fallback: registered, no end, no next tier', async () => {
        const result = await profileFor(record({
          tier: 'paid', tierExpiresAt: new Date(FIXED_NOW_MS - DAY_MS).toISOString()
        }));
        expect(result).toMatchObject({ tier: 'registered', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
      });

      it('lapsed whose fallback has lapsed too: registered, no end, no next tier', async () => {
        const result = await profileFor(record({
          tier: 'private',
          tierExpiresAt: new Date(FIXED_NOW_MS - 5 * DAY_MS).toISOString(),
          fallbackTier: 'paid',
          fallbackExpiresAt: new Date(FIXED_NOW_MS - DAY_MS).toISOString()
        }));
        expect(result).toMatchObject({ tier: 'registered', tierExpiresAt: null, nextTier: null, nextTierExpiresAt: null });
      });

      it('returns a date-only and an offset end date normalized to UTC with milliseconds', async () => {
        const dateOnly = await profileFor(record({ tier: 'paid', tierExpiresAt: '2027-08-29' }));
        expect(dateOnly.tierExpiresAt).toBe('2027-08-29T00:00:00.000Z');
        const offset = await profileFor(record({ tier: 'paid', tierExpiresAt: '2030-12-31T10:30:00+05:30' }));
        expect(offset.tierExpiresAt).toBe('2030-12-31T05:00:00.000Z');
      });
    });

    describe('memberSince', () => {
      it('is accountCreatedAt when the record has it', async () => {
        const result = await profileFor(record());
        expect(result.memberSince).toBe('2026-01-15T10:30:00.000Z');
        expect(result.createdAt).toBe('2026-05-01T10:00:00.000Z');
      });

      it('falls back to createdAt for a record without accountCreatedAt', async () => {
        const result = await profileFor(record({ accountCreatedAt: undefined }));
        expect(result.memberSince).toBe('2026-05-01T10:00:00.000Z');
      });

      it('is null when the record has neither date', async () => {
        const result = await profileFor(record({ accountCreatedAt: undefined, createdAt: undefined }));
        expect(result.memberSince).toBeNull();
      });
    });

    describe('key fields', () => {
      it('active key: keyExpiresAt as ISO and keyState active', async () => {
        const result = await profileFor(record());
        expect(result.keyExpiresAt).toBe('2026-08-29T10:00:00.000Z');
        expect(result.keyState).toBe('active');
      });

      it('expired key: keyExpiresAt as ISO and keyState expired', async () => {
        const result = await profileFor(record({ keyExpiresAt: '2026-06-01T00:00:00.000Z' }));
        expect(result.keyExpiresAt).toBe('2026-06-01T00:00:00.000Z');
        expect(result.keyState).toBe('expired');
      });

      it('key that expires at this instant: expired', async () => {
        const result = await profileFor(record({ keyExpiresAt: new Date(FIXED_NOW_MS).toISOString() }));
        expect(result.keyState).toBe('expired');
      });

      it.each([
        ['a number', 1767225600],
        ['an object', { at: 1 }],
        ['text that is not a date', 'not-a-date'],
        ['a date that does not exist', '2027-02-30']
      ])('malformed key (%s): keyExpiresAt null and keyState malformed', async (_name, malformed) => {
        const result = await profileFor(record({ keyExpiresAt: malformed }));
        expect(result.keyExpiresAt).toBeNull();
        expect(result.keyState).toBe('malformed');
      });

      it('legacy key (no keyExpiresAt): the Legacy-rule date, never earlier than the Grace date', async () => {
        const result = await profileFor(record({
          keyExpiresAt: undefined, accountCreatedAt: undefined, createdAt: '2025-01-15T10:30:00.000Z'
        }));
        expect(result.keyExpiresAt).toBe(new Date(TierCommon.LEGACY_KEY_GRACE_MS).toISOString());
        expect(result.keyState).toBe('active');
      });

      it('legacy key issued after Grace minus 120 days: createdAt plus 120 days', async () => {
        const createdAt = '2026-12-01T00:00:00.000Z';
        const result = await profileFor(record({ keyExpiresAt: undefined, createdAt }));
        expect(result.keyExpiresAt).toBe(new Date(Date.parse(createdAt) + 120 * DAY_MS).toISOString());
      });

      it('keyExpiresAt: null is treated as legacy', async () => {
        const result = await profileFor(record({ keyExpiresAt: null, createdAt: '2025-01-15T10:30:00.000Z' }));
        expect(result.keyExpiresAt).toBe(new Date(TierCommon.LEGACY_KEY_GRACE_MS).toISOString());
      });
    });

    describe('profile sign-in write (Requirement 7)', () => {
      const NOW_SEC = Math.floor(FIXED_NOW_MS / 1000);

      it('is sent once with the new ttl when 90 days or less remain', async () => {
        const userRecord = record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 });
        await profileFor(userRecord);
        expect(mockRenewAccountTtl).toHaveBeenCalledTimes(1);
        expect(mockRenewAccountTtl).toHaveBeenCalledWith(
          'KEY#somehash', 'test-sub-123', TierCommon.computeAccountTtl(FIXED_NOW_MS)
        );
      });

      it('is sent when ttl is one second under the threshold', async () => {
        await profileFor(record({ ttl: NOW_SEC + 90 * 24 * 60 * 60 - 1 }));
        expect(mockRenewAccountTtl).toHaveBeenCalledTimes(1);
      });

      it('is not sent at the threshold', async () => {
        await profileFor(record({ ttl: NOW_SEC + 90 * 24 * 60 * 60 }));
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it('is not sent when the account is far from its end', async () => {
        await profileFor(record({ ttl: NOW_SEC + 119 * 24 * 60 * 60 }));
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it.each([
        ['absent', undefined],
        ['a string', '1800000000'],
        ['NaN', NaN]
      ])('is not sent when ttl is %s', async (_name, ttl) => {
        const result = await profileFor(record({ ttl }));
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
        expect(result.email).toBe('test@example.com');
      });

      it('is not sent when the record belongs to another Cognito user, and logs reason owner only', async () => {
        const userRecord = record({ ttl: NOW_SEC + 30 * 24 * 60 * 60, cognitoSub: 'someone-else' });
        mockQueryByEmail.mockResolvedValue([userRecord]);
        mockGetSessionRecord.mockResolvedValue(null);

        const result = await getProfile('test@example.com', 'test-sub-123');

        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
        expect(result.email).toBe('test@example.com');
        const lines = warningsNamed('PROFILE_SIGNIN_RENEWAL_SKIPPED');
        expect(lines).toHaveLength(1);
        expect(JSON.parse(String(lines[0][0]).replace('PROFILE_SIGNIN_RENEWAL_SKIPPED ', ''))).toEqual({ reason: 'owner' });
        const logged = JSON.stringify(DebugAndLog.warn.mock.calls);
        expect(logged).not.toContain('someone-else');
        expect(logged).not.toContain('test-sub-123');
        expect(logged).not.toContain('KEY#somehash');
      });

      it('is not sent on a missing cognitoSub (401), and the Users table is not read', async () => {
        await expect(getProfile('test@example.com', '')).rejects.toMatchObject({ statusCode: 401 });
        await expect(getProfile('test@example.com', undefined)).rejects.toMatchObject({ statusCode: 401 });
        expect(mockQueryByEmail).not.toHaveBeenCalled();
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it('is not sent when the user is not found (422)', async () => {
        mockQueryByEmail.mockResolvedValue([]);
        await expect(getProfile('unknown@example.com', 'test-sub-123'))
          .rejects.toMatchObject({ statusCode: USER_NOT_FOUND_STATUS });
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it('is not sent when the Sessions read throws, and the error propagates', async () => {
        mockQueryByEmail.mockResolvedValue([record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 })]);
        mockGetSessionRecord.mockRejectedValue(new Error('Sessions read failed'));
        await expect(getProfile('test@example.com', 'test-sub-123')).rejects.toThrow('Sessions read failed');
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it('is not sent when the session salt cannot be read, and the error propagates', async () => {
        mockQueryByEmail.mockResolvedValue([record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 })]);
        mockSettings.ssm.sessionHashSalt.getValue.mockRejectedValueOnce(new Error('SSM failed'));
        await expect(getProfile('test@example.com', 'test-sub-123')).rejects.toThrow('SSM failed');
        expect(mockRenewAccountTtl).not.toHaveBeenCalled();
      });

      it('is awaited before the profile is returned', async () => {
        let isWriteDone = false;
        mockRenewAccountTtl.mockImplementation(async () => {
          await Promise.resolve();
          await Promise.resolve();
          isWriteDone = true;
        });
        await profileFor(record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 }));
        expect(isWriteDone).toBe(true);
      });

      it('returns the profile and logs reason condition when the condition fails', async () => {
        const conditionFailure = new Error('The conditional request failed for KEY#somehash');
        conditionFailure.name = 'ConditionalCheckFailedException';
        mockRenewAccountTtl.mockRejectedValue(conditionFailure);

        const result = await profileFor(record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 }));

        expect(result.email).toBe('test@example.com');
        const lines = warningsNamed('PROFILE_SIGNIN_RENEWAL_SKIPPED');
        expect(lines).toHaveLength(1);
        expect(JSON.parse(String(lines[0][0]).replace('PROFILE_SIGNIN_RENEWAL_SKIPPED ', ''))).toEqual({ reason: 'condition' });
        // >! The DynamoDB message can quote values, so it is never logged
        expect(JSON.stringify(DebugAndLog.warn.mock.calls)).not.toContain('KEY#somehash');
        expect(JSON.stringify(DebugAndLog.error.mock.calls)).not.toContain('KEY#somehash');
      });

      it('returns the profile and logs reason error for any other failure', async () => {
        mockRenewAccountTtl.mockRejectedValue(new Error('Throughput exceeded for test-sub-123'));

        const result = await profileFor(record({ ttl: NOW_SEC + 30 * 24 * 60 * 60 }));

        expect(result.email).toBe('test@example.com');
        const lines = warningsNamed('PROFILE_SIGNIN_RENEWAL_SKIPPED');
        expect(lines).toHaveLength(1);
        expect(JSON.parse(String(lines[0][0]).replace('PROFILE_SIGNIN_RENEWAL_SKIPPED ', ''))).toEqual({ reason: 'error' });
        expect(JSON.stringify(DebugAndLog.warn.mock.calls)).not.toContain('Throughput exceeded');
      });
    });
  });
});
