/**
 * Unit tests for Key Regeneration Service
 *
 * Tests the business logic in services/key-regenerate.js including:
 * - Delete old record + create new record flow
 * - Cognito custom:api_key update
 * - Preserved user fields on regeneration
 * - Fallback attributes carried to the new record only when present
 * - User not found error handling
 *
 * @module tests/unit/key-regenerate-service
 */

'use strict';

const FIXED_RAW_KEY = 'atl_abcdef1234567890abcdef1234567890';
const FIXED_HASH = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
const FIXED_SALT = 'test-salt-value';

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
      getValue: jest.fn().mockResolvedValue(FIXED_SALT)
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
const mockDeleteUserRecord = jest.fn();
const mockPutUserRecord = jest.fn();
jest.mock('../../models/user', () => ({
  queryByEmail: mockQueryByEmail,
  deleteUserRecord: mockDeleteUserRecord,
  putUserRecord: mockPutUserRecord
}));

// Mock ../../services/cognito
const mockUpdateUserAttributes = jest.fn();
jest.mock('../../services/cognito', () => ({
  updateUserAttributes: mockUpdateUserAttributes
}));

// Mock ../../utils/api-key
jest.mock('../../utils/api-key', () => ({
  generateApiKey: jest.fn(() => FIXED_RAW_KEY),
  hashApiKey: jest.fn(() => FIXED_HASH)
}));

const { regenerateKey } = require('../../services/key-regenerate');
const { USER_NOT_FOUND_STATUS } = require('../../utils/status-codes');

/* ------------------------------------------------------------------ */
/*  Tests                                                             */
/* ------------------------------------------------------------------ */

describe('Key Regeneration Service', () => {

  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteUserRecord.mockResolvedValue();
    mockPutUserRecord.mockResolvedValue();
    mockUpdateUserAttributes.mockResolvedValue();
  });

  it('should regenerate key for existing user', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: null
    }]);

    const result = await regenerateKey('test@example.com', 'test-sub-123');

    expect(result.apiKey).toBe(FIXED_RAW_KEY);
    expect(result.message).toBe('API key regenerated successfully');
  });

  it('should delete old key record before creating new one', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: null
    }]);

    await regenerateKey('test@example.com', 'test-sub-123');

    // Verify old record deleted
    expect(mockDeleteUserRecord).toHaveBeenCalledWith('KEY#oldhash');

    // Verify delete was called before put
    const deleteOrder = mockDeleteUserRecord.mock.invocationCallOrder[0];
    const putOrder = mockPutUserRecord.mock.invocationCallOrder[0];
    expect(deleteOrder).toBeLessThan(putOrder);
  });

  it('should create new key record with preserved user fields', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'paid',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: '2025-12-31T00:00:00Z'
    }]);

    await regenerateKey('test@example.com', 'test-sub-123');

    expect(mockPutUserRecord).toHaveBeenCalledTimes(1);
    const record = mockPutUserRecord.mock.calls[0][0];
    expect(record.pk).toBe(`KEY#${FIXED_HASH}`);
    expect(record.email).toBe('test@example.com');
    expect(record.tier).toBe('paid');
    expect(record.cognitoSub).toBe('test-sub-123');
    expect(record.tierExpiresAt).toBe('2025-12-31T00:00:00Z');
    expect(record.createdAt).toBeDefined();
    expect(typeof record.ttl).toBe('number');
  });

  it('should set tierExpiresAt to null when original record has no expiration', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: undefined
    }]);

    await regenerateKey('test@example.com', 'test-sub-123');

    const record = mockPutUserRecord.mock.calls[0][0];
    expect(record.tierExpiresAt).toBeNull();
  });

  it('should carry fallbackTier and fallbackExpiresAt to the new record when the old record has them', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'private',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: '2026-12-31T00:00:00.000Z',
      fallbackTier: 'paid',
      fallbackExpiresAt: '2027-08-29T00:00:00.000Z'
    }]);
    await regenerateKey('test@example.com', 'test-sub-123');
    const record = mockPutUserRecord.mock.calls[0][0];
    expect(record.fallbackTier).toBe('paid');
    expect(record.fallbackExpiresAt).toBe('2027-08-29T00:00:00.000Z');
  });
  it('should write fallbackExpiresAt as null when the old record has a fallbackTier with no end date', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'private',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: '2026-12-31T00:00:00.000Z',
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }]);
    await regenerateKey('test@example.com', 'test-sub-123');
    const record = mockPutUserRecord.mock.calls[0][0];
    expect(record.fallbackTier).toBe('paid');
    expect(record.fallbackExpiresAt).toBeNull();
  });
  it('should not add fallback attributes when the old record has no fallbackTier', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'paid',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: '2026-12-31T00:00:00.000Z'
    }]);
    await regenerateKey('test@example.com', 'test-sub-123');
    const record = mockPutUserRecord.mock.calls[0][0];
    expect(record).not.toHaveProperty('fallbackTier');
    expect(record).not.toHaveProperty('fallbackExpiresAt');
  });
  describe('key and account dates (spec 0-0-9-api-key-expiry-and-profile-updates)', () => {
    const REGEN_MS = Date.UTC(2026, 11, 30, 10, 0, 0, 456);
    const DAY_MS = 24 * 60 * 60 * 1000;
    const REGEN_ISO = '2026-12-30T10:00:00.456Z';

    /**
     * Build the record the lookup returns.
     *
     * @param {Object} [overrides] - Attribute overrides (an `undefined` value removes the attribute)
     * @returns {Object} Existing Users record
     */
    function existing(overrides = {}) {
      const record = {
        pk: 'KEY#oldhash',
        email: 'test@example.com',
        tier: 'registered',
        cognitoSub: 'test-sub-123',
        tierExpiresAt: null,
        createdAt: '2026-03-01T08:00:00.000Z',
        keyExpiresAt: '2026-06-29T08:00:00.000Z',
        accountCreatedAt: '2026-01-15T10:30:00.000Z',
        ttl: 1700000000,
        ...overrides
      };
      for (const key of Object.keys(record)) {
        if (record[key] === undefined) {
          delete record[key];
        }
      }
      return record;
    }

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(REGEN_MS);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should write createdAt, keyExpiresAt, and ttl from one clock reading', async () => {
      mockQueryByEmail.mockResolvedValue([existing()]);

      await regenerateKey('test@example.com', 'test-sub-123');

      const record = mockPutUserRecord.mock.calls[0][0];
      expect(record.createdAt).toBe(REGEN_ISO);
      expect(record.keyExpiresAt).toBe(new Date(REGEN_MS + 120 * DAY_MS).toISOString());
      expect(record.ttl).toBe(Math.floor(REGEN_MS / 1000) + 120 * 24 * 60 * 60);
    });

    it('should not carry the old key dates or ttl to the new record', async () => {
      mockQueryByEmail.mockResolvedValue([existing()]);

      await regenerateKey('test@example.com', 'test-sub-123');

      const record = mockPutUserRecord.mock.calls[0][0];
      expect(record.createdAt).not.toBe('2026-03-01T08:00:00.000Z');
      expect(record.keyExpiresAt).not.toBe('2026-06-29T08:00:00.000Z');
      expect(record.ttl).not.toBe(1700000000);
    });

    it('should copy accountCreatedAt from the old record', async () => {
      mockQueryByEmail.mockResolvedValue([existing()]);

      await regenerateKey('test@example.com', 'test-sub-123');

      expect(mockPutUserRecord.mock.calls[0][0].accountCreatedAt).toBe('2026-01-15T10:30:00.000Z');
    });

    it('should use the old createdAt as accountCreatedAt for a legacy record without accountCreatedAt', async () => {
      mockQueryByEmail.mockResolvedValue([existing({ accountCreatedAt: undefined, keyExpiresAt: undefined })]);

      await regenerateKey('test@example.com', 'test-sub-123');

      expect(mockPutUserRecord.mock.calls[0][0].accountCreatedAt).toBe('2026-03-01T08:00:00.000Z');
    });

    it('should omit accountCreatedAt when the old record has neither accountCreatedAt nor createdAt', async () => {
      mockQueryByEmail.mockResolvedValue([existing({ accountCreatedAt: undefined, createdAt: undefined })]);

      await regenerateKey('test@example.com', 'test-sub-123');

      const record = mockPutUserRecord.mock.calls[0][0];
      expect(record).not.toHaveProperty('accountCreatedAt');
      expect(record.createdAt).toBe(REGEN_ISO);
    });

    it('should return apiKey, message, createdAt, and keyExpiresAt, and nothing else', async () => {
      mockQueryByEmail.mockResolvedValue([existing()]);

      const result = await regenerateKey('test@example.com', 'test-sub-123');

      expect(result).toEqual({
        apiKey: FIXED_RAW_KEY,
        message: 'API key regenerated successfully',
        createdAt: REGEN_ISO,
        keyExpiresAt: new Date(REGEN_MS + 120 * DAY_MS).toISOString()
      });
    });

    it('should return the same dates it wrote to the new record', async () => {
      mockQueryByEmail.mockResolvedValue([existing()]);

      const result = await regenerateKey('test@example.com', 'test-sub-123');

      const record = mockPutUserRecord.mock.calls[0][0];
      expect(result.createdAt).toBe(record.createdAt);
      expect(result.keyExpiresAt).toBe(record.keyExpiresAt);
    });

    it('should regenerate a key whose keyExpiresAt is in the past (Requirement 2.4)', async () => {
      mockQueryByEmail.mockResolvedValue([existing({ keyExpiresAt: '2020-01-01T00:00:00.000Z' })]);

      const result = await regenerateKey('test@example.com', 'test-sub-123');

      expect(result.apiKey).toBe(FIXED_RAW_KEY);
      expect(mockDeleteUserRecord).toHaveBeenCalledWith('KEY#oldhash');
      expect(mockPutUserRecord.mock.calls[0][0].keyExpiresAt)
        .toBe(new Date(REGEN_MS + 120 * DAY_MS).toISOString());
      expect(mockUpdateUserAttributes).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a number', 1767225600],
      ['an object', { value: 1 }],
      ['text that is not a date', 'not-a-date'],
      ['a date that does not exist', '2027-02-30']
    ])('should regenerate a key whose keyExpiresAt is malformed (%s) (Requirement 2.4)', async (_name, malformed) => {
      mockQueryByEmail.mockResolvedValue([existing({ keyExpiresAt: malformed })]);

      const result = await regenerateKey('test@example.com', 'test-sub-123');

      expect(result.keyExpiresAt).toBe(new Date(REGEN_MS + 120 * DAY_MS).toISOString());
      expect(mockPutUserRecord).toHaveBeenCalledTimes(1);
      expect(mockPutUserRecord.mock.calls[0][0].keyExpiresAt)
        .toBe(new Date(REGEN_MS + 120 * DAY_MS).toISOString());
    });

    it('should write exactly the documented attributes', async () => {
      mockQueryByEmail.mockResolvedValue([existing({ fallbackTier: 'paid', fallbackExpiresAt: null })]);

      await regenerateKey('test@example.com', 'test-sub-123');

      expect(Object.keys(mockPutUserRecord.mock.calls[0][0]).sort()).toEqual([
        'accountCreatedAt', 'cognitoSub', 'createdAt', 'email', 'fallbackExpiresAt',
        'fallbackTier', 'keyExpiresAt', 'pk', 'tier', 'tierExpiresAt', 'ttl'
      ]);
    });
  });

  it('should update Cognito custom:api_key with new hash', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: null
    }]);

    await regenerateKey('test@example.com', 'test-sub-123');

    expect(mockUpdateUserAttributes).toHaveBeenCalledWith(
      'test-sub-123',
      [{ Name: 'custom:api_key', Value: FIXED_HASH }]
    );
  });

  it('should throw 422 when user not found', async () => {
    mockQueryByEmail.mockResolvedValue([]);

    await expect(regenerateKey('unknown@example.com', 'test-sub-456'))
      .rejects.toMatchObject({
        statusCode: USER_NOT_FOUND_STATUS,
        message: 'User not found'
      });

    // Verify no delete, put, or Cognito calls made
    expect(mockDeleteUserRecord).not.toHaveBeenCalled();
    expect(mockPutUserRecord).not.toHaveBeenCalled();
    expect(mockUpdateUserAttributes).not.toHaveBeenCalled();
  });

  it('should throw 422 when queryByEmail returns null', async () => {
    mockQueryByEmail.mockResolvedValue(null);

    await expect(regenerateKey('unknown@example.com', 'test-sub-456'))
      .rejects.toMatchObject({
        statusCode: USER_NOT_FOUND_STATUS,
        message: 'User not found'
      });
  });

  it('should retrieve hash salt from Config settings', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: null
    }]);

    await regenerateKey('test@example.com', 'test-sub-123');

    expect(mockSettings.ssm.apiKeyHashSalt.getValue).toHaveBeenCalled();
  });

  it('should propagate DynamoDB errors', async () => {
    mockQueryByEmail.mockRejectedValue(new Error('DynamoDB connection error'));

    await expect(regenerateKey('test@example.com', 'test-sub-123'))
      .rejects.toThrow('DynamoDB connection error');
  });

  it('should propagate Cognito errors', async () => {
    mockQueryByEmail.mockResolvedValue([{
      pk: 'KEY#oldhash',
      email: 'test@example.com',
      tier: 'registered',
      cognitoSub: 'test-sub-123',
      tierExpiresAt: null
    }]);
    mockUpdateUserAttributes.mockRejectedValue(new Error('Cognito service error'));

    await expect(regenerateKey('test@example.com', 'test-sub-123'))
      .rejects.toThrow('Cognito service error');
  });
});
