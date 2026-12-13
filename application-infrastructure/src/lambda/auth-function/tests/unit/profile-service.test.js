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
jest.mock('../../models/user', () => ({
  queryByEmail: mockQueryByEmail,
  getSessionRecord: mockGetSessionRecord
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
      // tierExpiresAt should still be returned as-is from the user record
      expect(result.tierExpiresAt).toBe(pastDate);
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
});
