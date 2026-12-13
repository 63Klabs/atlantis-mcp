/**
 * Known-answer vectors for the Sessions key (layer copy).
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * Each row of tests/fixtures/session-key-vectors.json gives an identity, a tier, a window
 * length, an instant, and the window and key the layer must compute. The same file is copied
 * byte for byte into read-function and auth-function, whose tests drive checkRateLimit and
 * getProfile with the same rows, so a key that differs in any package fails that package.
 */
import { describe, it, expect } from '@jest/globals';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const requireCjs = createRequire(import.meta.url);
const { computeWindowBoundaries, computeSessionKey } = requireCjs('../../nodejs/rate-window');

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/session-key-vectors.json', import.meta.url), 'utf8')
);

describe('Session key vectors (layer)', () => {
  it.each(fixture.vectors.map((vector) => [vector.id, vector]))(
    '%s: window boundaries and key match the fixture',
    (_id, vector) => {
      const boundaries = computeWindowBoundaries(vector.windowInMinutes, Date.parse(vector.now));
      expect(boundaries).toEqual({
        windowStartMinutes: vector.windowStartMinutes,
        resetTimeMinutes: vector.resetTimeMinutes
      });

      const key = computeSessionKey({
        tier: vector.tier,
        identity: vector.identity,
        windowStartMinutes: boundaries.windowStartMinutes,
        salt: fixture.salt
      });
      expect(key).toBe(vector.key);
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    }
  );

  describe('coverage rules', () => {
    it('has at least eight vectors', () => {
      expect(fixture.vectors.length).toBeGreaterThanOrEqual(8);
    });

    it('covers the four default tiers', () => {
      const tiers = new Set(fixture.vectors.map((vector) => vector.tier));
      for (const tier of ['public', 'registered', 'paid', 'private']) {
        expect(tiers.has(tier)).toBe(true);
      }
    });

    it('has an instant between 00:00 and 01:00 UTC', () => {
      const hasEarlyInstant = fixture.vectors.some((vector) => new Date(vector.now).getUTCHours() === 0);
      expect(hasEarlyInstant).toBe(true);
    });

    it('describes the three byte-identical copies', () => {
      expect(fixture.description).toContain('Keep the three copies byte-identical');
      expect(fixture.description).toContain('layers/tier-common, read-function, and auth-function');
    });

    it('gives different keys to one identity in one window under different tiers', () => {
      const [v3, v4, v5] = ['V3', 'V4', 'V5'].map((id) => fixture.vectors.find((vector) => vector.id === id));
      expect(new Set([v3.key, v4.key, v5.key]).size).toBe(3);
    });
  });
});
