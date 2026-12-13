/**
 * Property tests for rate-window.js (tier-common Lambda Layer).
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * P1  The window equals the algorithm the Read function used before this spec.
 * P3  Same inputs give the same key; different tiers, window starts, identities, or salts give different keys.
 * P4  Input errors never contain the bad input.
 * P5  The Applied tier is the requested tier exactly when it is configured.
 * P8  Reported counts are integers with 0 <= remaining <= limit.
 *
 * Every property runs 100 times. A failure prints the fast-check seed; set FC_SEED to repeat a run.
 */
import { describe, it, expect } from '@jest/globals';
import { createRequire } from 'node:module';
import * as fc from 'fast-check';

const requireCjs = createRequire(import.meta.url);
const {
  computeWindowBoundaries,
  resolveTierLimits,
  computeSessionKey,
  computeReportedCounts
} = requireCjs('../../nodejs/rate-window');

const MS_PER_MINUTE = 60000;
const MAX_INSTANT_MS = 4102444800000; // 2100-01-01T00:00:00Z
const MAX_WINDOW_MINUTES = 10080;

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

const runOptions = () => ({ numRuns: 100, seed: fcSeed() });

/**
 * Frozen copy of the Read function's window helper as it was before this spec, with
 * the clock passed in. It is the reference the new window rule must equal.
 *
 * @param {number} intervalInMinutes - Window length in minutes
 * @param {number} nowMs - The instant in milliseconds since the epoch
 * @returns {number} Next reset time in minutes since the epoch
 * @example
 * frozenNextIntervalInMinutes(60, Date.parse('2026-06-15T14:20:00Z')); // 29692260
 */
function frozenNextIntervalInMinutes(intervalInMinutes, nowMs) {
  const timestampInMinutes = Math.ceil(nowMs / MS_PER_MINUTE);
  const date = new Date(timestampInMinutes * MS_PER_MINUTE);
  const coeff = intervalInMinutes * MS_PER_MINUTE;
  const rounded = new Date(Math.ceil(date.getTime() / coeff) * coeff);
  return Math.ceil(rounded.getTime() / MS_PER_MINUTE);
}

const tierName = fc.string({ minLength: 1, maxLength: 20 }).filter((name) => !name.includes('|'));
const windowStart = fc.integer({ min: -1000000, max: 100000000 });

describe('P1: the window equals the algorithm used before this spec', () => {
  it('matches the frozen copy for any instant and window length', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_INSTANT_MS }),
        fc.integer({ min: 1, max: MAX_WINDOW_MINUTES }),
        (nowMs, windowInMinutes) => {
          const expectedReset = frozenNextIntervalInMinutes(windowInMinutes, nowMs);
          expect(computeWindowBoundaries(windowInMinutes, nowMs)).toEqual({
            windowStartMinutes: expectedReset - windowInMinutes,
            resetTimeMinutes: expectedReset
          });
        }
      ),
      runOptions()
    );
  });

  it('matches the frozen copy at whole-hour instants, where the boundary falls', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: Math.floor(MAX_INSTANT_MS / 3600000) }),
        fc.constantFrom(5, 60, 120, 240, 1440),
        (hours, windowInMinutes) => {
          const nowMs = hours * 3600000;
          const expectedReset = frozenNextIntervalInMinutes(windowInMinutes, nowMs);
          expect(computeWindowBoundaries(windowInMinutes, nowMs).resetTimeMinutes).toBe(expectedReset);
        }
      ),
      runOptions()
    );
  });
});

describe('Window alignment', () => {
  it('reset is a multiple of the window, start = reset - window, and the instant lies in (start, reset]', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_INSTANT_MS }),
        fc.integer({ min: 1, max: MAX_WINDOW_MINUTES }),
        (nowMs, windowInMinutes) => {
          const { windowStartMinutes, resetTimeMinutes } = computeWindowBoundaries(windowInMinutes, nowMs);
          expect(resetTimeMinutes % windowInMinutes).toBe(0);
          expect(resetTimeMinutes - windowInMinutes).toBe(windowStartMinutes);
          expect(windowStartMinutes * MS_PER_MINUTE).toBeLessThan(nowMs);
          expect(nowMs).toBeLessThanOrEqual(resetTimeMinutes * MS_PER_MINUTE);
        }
      ),
      runOptions()
    );
  });

  it('gives the same window to every instant inside it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_INSTANT_MS }),
        fc.integer({ min: 1, max: MAX_WINDOW_MINUTES }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (nowMs, windowInMinutes, fraction) => {
          const first = computeWindowBoundaries(windowInMinutes, nowMs);
          const windowMs = windowInMinutes * MS_PER_MINUTE;
          const offsetMs = 1 + Math.floor(fraction * (windowMs - 1));
          const second = computeWindowBoundaries(windowInMinutes, first.windowStartMinutes * MS_PER_MINUTE + offsetMs);
          expect(second).toEqual(first);
        }
      ),
      runOptions()
    );
  });
});

describe('P3: key determinism and separation', () => {
  const keyInputs = fc.record({
    tier: tierName,
    identity: fc.uuid(),
    windowStartMinutes: windowStart,
    salt: fc.uuid()
  });

  it('gives the same key for the same inputs, as 64 lowercase hex characters', () => {
    fc.assert(
      fc.property(keyInputs, (input) => {
        const key = computeSessionKey(input);
        expect(computeSessionKey({ ...input })).toBe(key);
        expect(key).toMatch(/^[0-9a-f]{64}$/);
      }),
      runOptions()
    );
  });

  it('gives different keys for different tiers', () => {
    fc.assert(
      fc.property(keyInputs, tierName, (input, otherTier) => {
        fc.pre(otherTier !== input.tier);
        expect(computeSessionKey({ ...input, tier: otherTier })).not.toBe(computeSessionKey(input));
      }),
      runOptions()
    );
  });

  it('gives different keys for different window starts', () => {
    fc.assert(
      fc.property(keyInputs, windowStart, (input, otherStart) => {
        fc.pre(otherStart !== input.windowStartMinutes);
        expect(computeSessionKey({ ...input, windowStartMinutes: otherStart })).not.toBe(computeSessionKey(input));
      }),
      runOptions()
    );
  });

  it('gives different keys for different identities', () => {
    fc.assert(
      fc.property(keyInputs, fc.uuid(), (input, otherIdentity) => {
        fc.pre(otherIdentity !== input.identity);
        expect(computeSessionKey({ ...input, identity: otherIdentity })).not.toBe(computeSessionKey(input));
      }),
      runOptions()
    );
  });

  it('gives different keys for different salts', () => {
    fc.assert(
      fc.property(keyInputs, fc.uuid(), (input, otherSalt) => {
        fc.pre(otherSalt !== input.salt);
        expect(computeSessionKey({ ...input, salt: otherSalt })).not.toBe(computeSessionKey(input));
      }),
      runOptions()
    );
  });
});

describe('P4: an input error never contains the bad input', () => {
  /**
   * Call computeSessionKey and return the error message it throws.
   *
   * @param {Object} input - Key inputs
   * @returns {string} The error message, or an empty string when nothing was thrown
   * @example
   * messageOf({ tier: 'a|b', identity: 'x', windowStartMinutes: 1, salt: 's' });
   */
  function messageOf(input) {
    try {
      computeSessionKey(input);
    } catch (error) {
      return error.message;
    }
    return '';
  }

  it('names the tier input without the tier value when it contains a pipe', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 4, maxLength: 12 }),
        fc.string({ minLength: 4, maxLength: 12 }),
        fc.uuid(),
        fc.uuid(),
        (left, right, identity, salt) => {
          const badTier = `${left}|${right}`;
          const message = messageOf({ tier: badTier, identity, windowStartMinutes: 1, salt });
          expect(message).toContain('tier');
          expect(message).not.toContain(badTier);
        }
      ),
      runOptions()
    );
  });

  it('never contains the salt, the identity, or a bad window start', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.string({ minLength: 8, maxLength: 20 }), (identity, salt, badStart) => {
        const message = messageOf({ tier: 'paid', identity, windowStartMinutes: badStart, salt });
        expect(message).toContain('windowStartMinutes');
        expect(message).not.toContain(identity);
        expect(message).not.toContain(salt);
        expect(message).not.toContain(badStart);
      }),
      runOptions()
    );
  });
});

describe('P5: the Applied tier is the requested tier exactly when it is configured', () => {
  const limits = {
    public: { limitPerWindow: 50, windowInMinutes: 60 },
    registered: { limitPerWindow: 100, windowInMinutes: 60 },
    paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
    private: { limitPerWindow: 6000, windowInMinutes: 1440 }
  };

  it('returns the requested tier when it is an own property of limits, otherwise public', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.constantFrom('__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'paid', 'gold', 'public', '')
        ),
        (name) => {
          const result = resolveTierLimits(limits, name);
          const isConfigured = Object.hasOwn(limits, name);
          expect(result.tier).toBe(isConfigured ? name : 'public');
          expect(result.limitPerWindow).toBe(limits[result.tier].limitPerWindow);
          expect(result.windowInMinutes).toBe(limits[result.tier].windowInMinutes);
        }
      ),
      runOptions()
    );
  });
});

describe('P8: reported counts are integers with 0 <= remaining <= limit', () => {
  const anyNumber = fc.oneof(fc.integer(), fc.double(), fc.constant(undefined));

  it('holds for any stored count and any limit', () => {
    fc.assert(
      fc.property(anyNumber, anyNumber, (remaining, limitPerWindow) => {
        const reported = computeReportedCounts(remaining, limitPerWindow);
        expect(Number.isInteger(reported.limit)).toBe(true);
        expect(Number.isInteger(reported.remaining)).toBe(true);
        expect(reported.remaining).toBeGreaterThanOrEqual(0);
        expect(reported.remaining).toBeLessThanOrEqual(reported.limit);
        const isPositiveFinite = Number.isFinite(limitPerWindow) && limitPerWindow > 0;
        if (!isPositiveFinite) {
          expect(reported).toEqual({ limit: 0, remaining: 0 });
        }
      }),
      runOptions()
    );
  });
});
