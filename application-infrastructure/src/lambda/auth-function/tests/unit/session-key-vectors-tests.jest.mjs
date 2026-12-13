/**
 * Known-answer vectors for the Sessions key, driven through the Auth function.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * The fixture is a byte-for-byte copy of layers/tier-common/tests/fixtures/session-key-vectors.json.
 * For each row, getProfile must read the Sessions record under the row's key, the same key the Read
 * function writes. The layer's own test checks the rows against the layer functions.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const requireCjs = createRequire(import.meta.url);

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/session-key-vectors.json', import.meta.url), 'utf8')
);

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

describe('Session key vectors (Auth function)', () => {
  beforeEach(() => {
    queryByEmail.mockReset();
    getSessionRecord.mockReset();
    getSessionRecord.mockResolvedValue(null);
    mockSettings.ssm.sessionHashSalt.getValue = async () => fixture.salt;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(fixture.vectors.map((vector) => [vector.id, vector]))(
    '%s: getProfile reads the Sessions record under the fixture key',
    async (_id, vector) => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(vector.now));
      mockSettings.rateLimits = {
        public: { limitPerWindow: 50, windowInMinutes: 60 },
        [vector.tier]: { limitPerWindow: 77, windowInMinutes: vector.windowInMinutes }
      };
      queryByEmail.mockResolvedValue([{
        pk: 'KEY#placeholder',
        email: 'user@example.com',
        tier: vector.tier,
        cognitoSub: vector.identity,
        tierExpiresAt: null,
        createdAt: '2025-01-15T10:30:00.000Z'
      }]);

      await getProfile('user@example.com', vector.identity);

      expect(getSessionRecord).toHaveBeenCalledTimes(1);
      expect(getSessionRecord).toHaveBeenCalledWith(vector.key);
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
