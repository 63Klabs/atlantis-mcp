/**
 * Property tests: the rate limiter's Sessions key depends on the tier.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * No child process, no network. Failures print the fast-check seed; set FC_SEED to repeat a run.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';
import * as fc from 'fast-check';

const requireCjs = createRequire(import.meta.url);

const TIER_NAMES = ['public', 'registered', 'paid', 'private'];
const TIER_LIMITS = { public: 50, registered: 100, paid: 3000, private: 6000 };
const RANGE_START_MS = Date.UTC(2020, 0, 1);
const RANGE_END_MS = Date.UTC(2035, 0, 1);

// >! The settings mock must be registered before the module under test is required.
jest.mock('../../config/settings', () => ({
  sessionHashSalt: { getValue: async () => 'test-salt-rate-limit-tiers' },
  dynamoDbSessionsTable: 'test-sessions-table',
  rateLimits: {}
}));

const { tools: { AWS } } = requireCjs('@63klabs/cache-data');
const settings = requireCjs('../../config/settings');
const TierCommon = requireCjs('../../utils/tier-common');
const { checkRateLimit, TestHarness } = requireCjs('../../utils/rate-limiter');

const { cache } = TestHarness.getInternals();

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
 * Sessions table stand-in that records reads and accepts every write.
 *
 * @returns {Object} AWS.dynamo shape
 * @example
 * jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(createRecordingDynamo());
 */
function createRecordingDynamo() {
  return {
    client: {},
    sdk: {},
    delete: jest.fn(),
    scan: jest.fn(),
    get: jest.fn(async () => ({})),
    put: jest.fn(async () => ({})),
    update: jest.fn(async () => ({ Attributes: { remaining: 0 } }))
  };
}

/**
 * Build a limits object with every default tier on one window length.
 *
 * @param {number} windowInMinutes - Window length shared by all tiers
 * @returns {Object} Rate limits keyed by tier
 * @example
 * buildLimits(60).paid; // { limitPerWindow: 3000, windowInMinutes: 60 }
 */
function buildLimits(windowInMinutes) {
  const limits = {};
  for (const name of TIER_NAMES) {
    limits[name] = { limitPerWindow: TIER_LIMITS[name], windowInMinutes };
  }
  return limits;
}

describe('Property: the Sessions key depends on the tier', () => {
  let dynamoSpy;

  beforeEach(() => {
    cache.clear();
    dynamoSpy = jest.spyOn(AWS, 'dynamo', 'get');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Red test a (Requirement 9.1)
  it('two tiers in one window read two different keys (a)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: RANGE_START_MS, max: RANGE_END_MS }),
        fc.constantFrom(60, 1440),
        fc.shuffledSubarray(TIER_NAMES, { minLength: 2, maxLength: 2 }),
        async (identity, instantMs, windowInMinutes, [tierA, tierB]) => {
          jest.spyOn(Date, 'now').mockReturnValue(instantMs);
          const limits = buildLimits(windowInMinutes);
          const dynamo = createRecordingDynamo();
          dynamoSpy.mockReturnValue(dynamo);

          cache.clear();
          await checkRateLimit({}, limits, { tier: tierA, identity, isAuthenticated: true });
          cache.clear();
          await checkRateLimit({}, limits, { tier: tierB, identity, isAuthenticated: true });

          const keyA = dynamo.get.mock.calls[0][0].Key.pk;
          const keyB = dynamo.get.mock.calls[1][0].Key.pk;
          expect(keyA).not.toBe(keyB);
        }
      ),
      { numRuns: 100, seed: fcSeed() }
    );
  });
});

/**
 * Sessions table stand-in with one record already stored under every key.
 *
 * @param {number} storedRemaining - Remaining count held by the record
 * @returns {Object} AWS.dynamo shape
 * @example
 * jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(createSeededDynamo(5000));
 */
function createSeededDynamo(storedRemaining) {
  let remaining = storedRemaining;
  return {
    client: {},
    sdk: {},
    delete: jest.fn(),
    scan: jest.fn(),
    get: jest.fn(async () => ({ Item: { remaining } })),
    put: jest.fn(async () => ({})),
    update: jest.fn(async () => {
      if (!(remaining > 0)) {
        const error = new Error('The conditional request failed');
        error.name = 'ConditionalCheckFailedException';
        throw error;
      }
      remaining -= 1;
      return { Attributes: { remaining } };
    })
  };
}

describe('Properties: key equals the layer key, headers never exceed the limit', () => {
  let dynamoSpy;
  let saltSpy;

  beforeEach(() => {
    cache.clear();
    dynamoSpy = jest.spyOn(AWS, 'dynamo', 'get');
    saltSpy = jest.spyOn(settings.sessionHashSalt, 'getValue');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // P6: the Read function uses the layer's key function for the Applied tier
  it('P6: the pk read equals computeSessionKey for the Applied tier, identity, window, and salt', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z]{1,12}$/),
        fc.uuid(),
        fc.integer({ min: RANGE_START_MS, max: RANGE_END_MS }),
        fc.uuid(),
        fc.constantFrom(5, 60, 1440),
        async (tier, identity, instantMs, salt, windowInMinutes) => {
          jest.spyOn(Date, 'now').mockReturnValue(instantMs);
          saltSpy.mockResolvedValue(salt);
          const dynamo = createRecordingDynamo();
          dynamoSpy.mockReturnValue(dynamo);
          const limits = {
            public: { limitPerWindow: 50, windowInMinutes: 60 },
            [tier]: { limitPerWindow: 77, windowInMinutes }
          };
          const appliedWindow = limits[tier].windowInMinutes;

          cache.clear();
          await checkRateLimit({}, limits, { tier, identity, isAuthenticated: true });

          const { windowStartMinutes } = TierCommon.computeWindowBoundaries(appliedWindow, instantMs);
          const expected = TierCommon.computeSessionKey({ tier, identity, windowStartMinutes, salt });
          expect(dynamo.get.mock.calls[0][0].Key.pk).toBe(expected);
        }
      ),
      { numRuns: 100, seed: fcSeed() }
    );
  });

  // P8: Remaining is a decimal integer string and never above Limit
  it('P8: X-RateLimit-Remaining and X-RateLimit-Limit are integers with Remaining <= Limit', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.integer({ min: -10, max: 10000 }), fc.constant(NaN)),
        fc.integer({ min: -5, max: 20000 }),
        fc.constantFrom('public', 'registered', 'paid', 'private'),
        async (limitPerWindow, storedRemaining, tier) => {
          jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 5, 15, 14, 20));
          saltSpy.mockResolvedValue('test-salt-rate-limit-tiers');
          dynamoSpy.mockReturnValue(createSeededDynamo(storedRemaining));
          const limits = buildLimits(60);
          limits[tier] = { limitPerWindow, windowInMinutes: 60 };

          cache.clear();
          const result = await checkRateLimit({}, limits, {
            tier, identity: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d', isAuthenticated: true
          });

          expect(result.headers['X-RateLimit-Limit']).toMatch(/^\d+$/);
          expect(result.headers['X-RateLimit-Remaining']).toMatch(/^\d+$/);
          expect(Number(result.headers['X-RateLimit-Remaining']))
            .toBeLessThanOrEqual(Number(result.headers['X-RateLimit-Limit']));
        }
      ),
      { numRuns: 100, seed: fcSeed() }
    );
  });
});
