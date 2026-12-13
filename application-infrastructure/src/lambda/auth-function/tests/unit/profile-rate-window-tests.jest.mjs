/**
 * Profile service: the rate-limit numbers and the Sessions key come from the tier-common layer.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * The real layer modules are loaded (TIER_COMMON_LAYER_PATH in jest.setup.js). Only the Users
 * and Sessions reads, the settings, and the logger are replaced. Mocks are restored after each
 * test; the settings object is rebuilt before each test.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);

const SALT = 'test-session-salt';
/** Fake Cognito sub: a value shaped like one, not a real user. */
const SUB = 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const FIXED_NOW_MS = Date.parse('2026-06-15T14:20:00Z');

const mockSettings = { rateLimits: {}, ssm: { sessionHashSalt: { getValue: async () => SALT } } };
const queryByEmail = jest.fn();
const getSessionRecord = jest.fn();

// >! Mocks must be registered before the module under test is required; in an .mjs file
// >! jest.mock is not hoisted, so the order of these statements matters.
jest.mock('@63klabs/cache-data', () => ({
  tools: { DebugAndLog: { error: jest.fn(), warn: jest.fn(), log: jest.fn(), info: jest.fn(), debug: jest.fn() } }
}));
jest.mock('../../config', () => ({ Config: { settings: () => mockSettings } }));
jest.mock('../../models/user', () => ({ queryByEmail, getSessionRecord }));

const TierCommon = requireCjs('../../utils/tier-common');
const { getProfile } = requireCjs('../../services/profile');

/**
 * Default limits, as in the template: public and registered hourly, paid and private daily.
 *
 * @returns {Object} Rate limits keyed by tier
 * @example
 * defaultLimits().paid; // { limitPerWindow: 3000, windowInMinutes: 1440 }
 */
function defaultLimits() {
  return {
    public: { limitPerWindow: 50, windowInMinutes: 60 },
    registered: { limitPerWindow: 100, windowInMinutes: 60 },
    paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
    private: { limitPerWindow: 6000, windowInMinutes: 1440 }
  };
}

/**
 * Build a Users record with no end date.
 *
 * @param {string} tier - Stored tier
 * @returns {Object} Users record
 * @example
 * userWithTier('paid').tier; // 'paid'
 */
function userWithTier(tier) {
  return {
    pk: 'KEY#placeholder',
    email: 'user@example.com',
    tier,
    cognitoSub: SUB,
    tierExpiresAt: null,
    createdAt: '2025-01-15T10:30:00.000Z'
  };
}

/**
 * Compute the key the profile must read, using the layer.
 *
 * @param {Object} limits - Rate limits keyed by tier
 * @param {string} appliedTier - The tier whose limits apply
 * @returns {string} Sessions key
 * @example
 * expectedKey(defaultLimits(), 'public');
 */
function expectedKey(limits, appliedTier) {
  const { windowStartMinutes } =
    TierCommon.computeWindowBoundaries(limits[appliedTier].windowInMinutes, FIXED_NOW_MS);
  return TierCommon.computeSessionKey({ tier: appliedTier, identity: SUB, windowStartMinutes, salt: SALT });
}

describe('getProfile: rate-limit numbers and Sessions key', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
    mockSettings.rateLimits = defaultLimits();
    mockSettings.ssm.sessionHashSalt.getValue = async () => SALT;
    queryByEmail.mockReset();
    getSessionRecord.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports the full limit when there is no Sessions record', async () => {
    queryByEmail.mockResolvedValue([userWithTier('registered')]);
    getSessionRecord.mockResolvedValue(null);

    const result = await getProfile('user@example.com', SUB);

    expect(result.rateLimits.limit).toBe(100);
    expect(result.rateLimits.remaining).toBe(100);
    expect(result.rateLimits.windowMinutes).toBe(60);
  });

  it('caps remaining at the limit when the stored count is above it', async () => {
    queryByEmail.mockResolvedValue([userWithTier('registered')]);
    getSessionRecord.mockResolvedValue({ pk: 'x', remaining: 500, limit: 6000 });

    const result = await getProfile('user@example.com', SUB);

    expect(result.rateLimits.limit).toBe(100);
    expect(result.rateLimits.remaining).toBe(100);
  });

  it.each([[0], [-5], [NaN]])('reports limit 0 and remaining 0 for a limit of %p', async (badLimit) => {
    mockSettings.rateLimits.registered = { limitPerWindow: badLimit, windowInMinutes: 60 };
    queryByEmail.mockResolvedValue([userWithTier('registered')]);
    getSessionRecord.mockResolvedValue({ pk: 'x', remaining: 10, limit: 100 });

    const result = await getProfile('user@example.com', SUB);

    expect(result.rateLimits.limit).toBe(0);
    expect(result.rateLimits.remaining).toBe(0);
  });

  it('gives an unknown stored tier the public limits, window, and key, and keeps the stored tier', async () => {
    queryByEmail.mockResolvedValue([userWithTier('gold')]);
    getSessionRecord.mockResolvedValue(null);

    const result = await getProfile('user@example.com', SUB);

    expect(result.tier).toBe('gold');
    expect(result.rateLimits.limit).toBe(50);
    expect(result.rateLimits.windowMinutes).toBe(60);
    const publicWindow = TierCommon.computeWindowBoundaries(60, FIXED_NOW_MS);
    expect(result.rateLimits.windowResetAt).toBe(publicWindow.resetTimeMinutes * 60);
    expect(getSessionRecord).toHaveBeenCalledWith(expectedKey(defaultLimits(), 'public'));
  });

  it.each([[undefined], [''], [42], [null]])('rejects cognitoSub %p with 401 before any read', async (badSub) => {
    queryByEmail.mockResolvedValue([userWithTier('registered')]);

    await expect(getProfile('user@example.com', badSub)).rejects.toMatchObject({ statusCode: 401 });

    expect(queryByEmail).not.toHaveBeenCalled();
    expect(getSessionRecord).not.toHaveBeenCalled();
  });

  it('rejects when the salt is missing and makes no Sessions read', async () => {
    mockSettings.ssm.sessionHashSalt.getValue = async () => undefined;
    queryByEmail.mockResolvedValue([userWithTier('registered')]);

    await expect(getProfile('user@example.com', SUB)).rejects.toThrow();

    expect(getSessionRecord).not.toHaveBeenCalled();
  });

  it('reads two different keys for paid and private at the same instant', async () => {
    getSessionRecord.mockResolvedValue(null);

    queryByEmail.mockResolvedValue([userWithTier('paid')]);
    await getProfile('user@example.com', SUB);
    queryByEmail.mockResolvedValue([userWithTier('private')]);
    await getProfile('user@example.com', SUB);

    const [paidKey, privateKey] = getSessionRecord.mock.calls.map((call) => call[0]);
    expect(paidKey).toBe(expectedKey(defaultLimits(), 'paid'));
    expect(privateKey).toBe(expectedKey(defaultLimits(), 'private'));
    expect(paidKey).not.toBe(privateKey);
  });
});
