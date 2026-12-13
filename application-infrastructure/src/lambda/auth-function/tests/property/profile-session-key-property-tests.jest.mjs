/**
 * Property tests: the profile reads the key the layer computes and never reports Remaining above Limit.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * P6  The key passed to getSessionRecord equals computeSessionKey for the Applied tier, sub, window, and salt.
 * P8  `limit` and `remaining` are integers with remaining <= limit.
 *
 * No child process, no network. Failures print the fast-check seed; set FC_SEED to repeat a run.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';
import * as fc from 'fast-check';

const requireCjs = createRequire(import.meta.url);

const RANGE_START_MS = Date.UTC(2020, 0, 1);
const RANGE_END_MS = Date.UTC(2035, 0, 1);

const mockSettings = { rateLimits: {}, ssm: { sessionHashSalt: { getValue: async () => 'unset' } } };
const queryByEmail = jest.fn();
const getSessionRecord = jest.fn();

// >! Mocks must be registered before the module under test is required (not hoisted in .mjs).
jest.mock('@63klabs/cache-data', () => ({
  tools: { DebugAndLog: { error: jest.fn(), warn: jest.fn(), log: jest.fn(), info: jest.fn(), debug: jest.fn() } }
}));
jest.mock('../../config', () => ({ Config: { settings: () => mockSettings } }));
jest.mock('../../models/user', () => ({ queryByEmail, getSessionRecord }));

const TierCommon = requireCjs('../../utils/tier-common');
const { getProfile } = requireCjs('../../services/profile');

/**
 * Seed for fast-check runs: FC_SEED when set, otherwise a random seed that fast-check reports on failure.
 *
 * @returns {number|undefined} Seed from the environment, or undefined
 * @example
 * fc.assert(property, { numRuns: 100, seed: fcSeed() });
 */
function fcSeed() {
  return process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;
}

/**
 * Build a Users record with no end date.
 *
 * @param {string} tier - Stored tier
 * @param {string} sub - Cognito sub
 * @returns {Object} Users record
 * @example
 * userRecord('paid', 'sub-1').tierExpiresAt; // null
 */
function userRecord(tier, sub) {
  return {
    pk: 'KEY#placeholder',
    email: 'user@example.com',
    tier,
    cognitoSub: sub,
    tierExpiresAt: null,
    createdAt: '2025-01-15T10:30:00.000Z'
  };
}

describe('Profile properties', () => {
  beforeEach(() => {
    queryByEmail.mockReset();
    getSessionRecord.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('P6: the Sessions key equals computeSessionKey for the Applied tier', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z]{1,12}$/),
        fc.uuid(),
        fc.integer({ min: RANGE_START_MS, max: RANGE_END_MS }),
        fc.uuid(),
        fc.constantFrom(5, 60, 1440),
        async (tier, sub, instantMs, salt, windowInMinutes) => {
          jest.spyOn(Date, 'now').mockReturnValue(instantMs);
          mockSettings.ssm.sessionHashSalt.getValue = async () => salt;
          mockSettings.rateLimits = {
            public: { limitPerWindow: 50, windowInMinutes: 60 },
            [tier]: { limitPerWindow: 77, windowInMinutes }
          };
          queryByEmail.mockResolvedValue([userRecord(tier, sub)]);
          getSessionRecord.mockReset();
          getSessionRecord.mockResolvedValue(null);

          await getProfile('user@example.com', sub);

          const applied = mockSettings.rateLimits[tier];
          const { windowStartMinutes } = TierCommon.computeWindowBoundaries(applied.windowInMinutes, instantMs);
          const expected = TierCommon.computeSessionKey({ tier, identity: sub, windowStartMinutes, salt });
          expect(getSessionRecord).toHaveBeenCalledWith(expected);
        }
      ),
      { numRuns: 100, seed: fcSeed() }
    );
  });

  it('P8: limit and remaining are integers with remaining <= limit', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.integer({ min: -10, max: 10000 }), fc.constant(NaN)),
        fc.option(fc.integer({ min: -5, max: 20000 }), { nil: null }),
        async (limitPerWindow, storedRemaining) => {
          jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 5, 15, 14, 20));
          mockSettings.ssm.sessionHashSalt.getValue = async () => 'test-session-salt';
          mockSettings.rateLimits = {
            public: { limitPerWindow: 50, windowInMinutes: 60 },
            registered: { limitPerWindow, windowInMinutes: 60 }
          };
          queryByEmail.mockResolvedValue([userRecord('registered', 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d')]);
          getSessionRecord.mockReset();
          getSessionRecord.mockResolvedValue(storedRemaining === null ? null : { pk: 'x', remaining: storedRemaining });

          const { rateLimits } = await getProfile('user@example.com', 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d');

          expect(Number.isInteger(rateLimits.limit)).toBe(true);
          expect(Number.isInteger(rateLimits.remaining)).toBe(true);
          expect(rateLimits.remaining).toBeGreaterThanOrEqual(0);
          expect(rateLimits.remaining).toBeLessThanOrEqual(rateLimits.limit);
        }
      ),
      { numRuns: 100, seed: fcSeed() }
    );
  });
});
