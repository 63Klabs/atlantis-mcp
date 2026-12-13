/**
 * Known-answer vectors for the Sessions key, driven through the Read function.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * The fixture is a byte-for-byte copy of layers/tier-common/tests/fixtures/session-key-vectors.json.
 * For each row, checkRateLimit must read the Sessions record under the row's key. The layer's own
 * test checks the same rows against the layer functions, so a key that differs here fails here.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const requireCjs = createRequire(import.meta.url);

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/session-key-vectors.json', import.meta.url), 'utf8')
);

// >! The settings mock must be registered before the module under test is required.
jest.mock('../../../config/settings', () => ({
  sessionHashSalt: { getValue: async () => 'placeholder-replaced-per-test' },
  dynamoDbSessionsTable: 'test-sessions-table',
  rateLimits: {}
}));

const { tools: { AWS } } = requireCjs('@63klabs/cache-data');
const settings = requireCjs('../../../config/settings');
const TierCommon = requireCjs('../../../utils/tier-common');
const { checkRateLimit, TestHarness } = requireCjs('../../../utils/rate-limiter');

const { cache } = TestHarness.getInternals();

describe('Session key vectors (Read function)', () => {
  let dynamo;

  beforeEach(() => {
    cache.clear();
    dynamo = {
      client: {},
      sdk: {},
      delete: jest.fn(),
      scan: jest.fn(),
      get: jest.fn(async () => ({})),
      put: jest.fn(async () => ({})),
      update: jest.fn(async () => ({ Attributes: { remaining: 0 } }))
    };
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(dynamo);
    jest.spyOn(settings.sessionHashSalt, 'getValue').mockResolvedValue(fixture.salt);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(fixture.vectors.map((vector) => [vector.id, vector]))(
    '%s: checkRateLimit reads the Sessions record under the fixture key',
    async (_id, vector) => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(vector.now));
      const limits = {
        public: { limitPerWindow: 50, windowInMinutes: 60 },
        [vector.tier]: { limitPerWindow: 77, windowInMinutes: vector.windowInMinutes }
      };

      await checkRateLimit({}, limits, {
        tier: vector.tier,
        identity: vector.identity,
        isAuthenticated: vector.tier !== 'public'
      });

      expect(dynamo.get).toHaveBeenCalledTimes(1);
      expect(dynamo.get.mock.calls[0][0].Key.pk).toBe(vector.key);
    }
  );

  describe('coverage rules', () => {
    it('has at least eight vectors covering the four default tiers', () => {
      expect(fixture.vectors.length).toBeGreaterThanOrEqual(8);
      const tiers = new Set(fixture.vectors.map((vector) => vector.tier));
      for (const tier of ['public', 'registered', 'paid', 'private']) {
        expect(tiers.has(tier)).toBe(true);
      }
    });

    it('has an instant between 00:00 and 01:00 UTC and the description text', () => {
      expect(fixture.vectors.some((vector) => new Date(vector.now).getUTCHours() === 0)).toBe(true);
      expect(fixture.description).toContain('Keep the three copies byte-identical');
    });
  });

  describe('loader', () => {
    it('exports the eight effective-tier names and the four rate-window names', () => {
      const names = [
        'TIER_RANK', 'EXPIRY_STATE', 'parseTierExpiry', 'computeEffectiveTier',
        'fallbackFromRecord', 'resolveRecordTier', 'tierRank', 'malformedExpiryLogFields',
        'computeWindowBoundaries', 'resolveTierLimits', 'computeSessionKey', 'computeReportedCounts'
      ];
      for (const name of names) {
        expect(TierCommon[name]).toBeDefined();
      }
    });
  });
});
