/**
 * Unit tests for rate-window.js (tier-common Lambda Layer).
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * Pins the window table (every expected value is a literal, written from the window rule and
 * not from the code), the key format, the input checks, tier resolution, and the reported
 * counts. The module is pure, so no mocks are needed.
 */
import { describe, it, expect } from '@jest/globals';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const rateWindow = requireCjs('../../nodejs/rate-window');
const effectiveTier = requireCjs('../../nodejs/effective-tier');

const {
  computeWindowBoundaries,
  resolveTierLimits,
  computeSessionKey,
  computeReportedCounts
} = rateWindow;

/** Minutes since the epoch at 2026-06-15T00:00:00Z. It is a multiple of every window below. */
const DAY_START = 29691360;
const SALT = 'kat-salt-not-a-secret';
const SUB = 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

/** Offsets are minutes after DAY_START: [window, start offset, reset offset]. */
const WINDOW_TABLE = [
  {
    instant: '2026-06-15T14:20:00.000Z',
    rows: [[5, 855, 860], [60, 840, 900], [120, 840, 960], [240, 720, 960], [1440, 0, 1440]]
  },
  {
    instant: '2026-06-15T14:59:59.999Z',
    rows: [[5, 895, 900], [60, 840, 900], [120, 840, 960], [240, 720, 960], [1440, 0, 1440]]
  },
  {
    // The boundary instant belongs to the earlier window
    instant: '2026-06-15T15:00:00.000Z',
    rows: [[5, 895, 900], [60, 840, 900], [120, 840, 960], [240, 720, 960], [1440, 0, 1440]]
  },
  {
    instant: '2026-06-15T15:00:00.001Z',
    rows: [[5, 900, 905], [60, 900, 960], [120, 840, 960], [240, 720, 960], [1440, 0, 1440]]
  },
  {
    // Midnight UTC belongs to the earlier (previous) window
    instant: '2026-06-15T00:00:00.000Z',
    rows: [[5, -5, 0], [60, -60, 0], [120, -120, 0], [240, -240, 0], [1440, -1440, 0]]
  },
  {
    instant: '2026-06-15T00:00:00.001Z',
    rows: [[5, 0, 5], [60, 0, 60], [120, 0, 120], [240, 0, 240], [1440, 0, 1440]]
  }
];

describe('computeWindowBoundaries', () => {
  for (const { instant, rows } of WINDOW_TABLE) {
    it.each(rows)(`${instant}, window %i minutes: start +%i, reset +%i`, (windowInMinutes, startOffset, resetOffset) => {
      expect(computeWindowBoundaries(windowInMinutes, Date.parse(instant))).toEqual({
        windowStartMinutes: DAY_START + startOffset,
        resetTimeMinutes: DAY_START + resetOffset
      });
    });
  }

  it('gives NaN fields for a window of 0', () => {
    const result = computeWindowBoundaries(0, Date.parse('2026-06-15T14:20:00.000Z'));
    expect(Number.isNaN(result.windowStartMinutes)).toBe(true);
    expect(Number.isNaN(result.resetTimeMinutes)).toBe(true);
  });

  it('gives NaN fields for a window of NaN', () => {
    const result = computeWindowBoundaries(NaN, Date.parse('2026-06-15T14:20:00.000Z'));
    expect(Number.isNaN(result.windowStartMinutes)).toBe(true);
    expect(Number.isNaN(result.resetTimeMinutes)).toBe(true);
  });

  it('puts the epoch itself at the end of the window before it', () => {
    expect(computeWindowBoundaries(60, 0)).toEqual({ windowStartMinutes: -60, resetTimeMinutes: 0 });
  });
});

describe('computeSessionKey', () => {
  const baseInput = { tier: 'paid', identity: SUB, windowStartMinutes: DAY_START, salt: SALT };

  it('returns the known key for the paid vector', () => {
    expect(computeSessionKey(baseInput))
      .toBe('64c6e8e6c09cea7fc707756cd25aa45542726053e759910c8e7b22db7b4fbfcb');
  });

  it('returns 64 lowercase hex characters', () => {
    expect(computeSessionKey(baseInput)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives public and registered different keys for the same identity and window', () => {
    const publicKey = computeSessionKey({ ...baseInput, tier: 'public' });
    const registeredKey = computeSessionKey({ ...baseInput, tier: 'registered' });
    expect(publicKey).not.toBe(registeredKey);
  });

  it.each([
    ['tier', { tier: 'private' }],
    ['identity', { identity: `${SUB}-other` }],
    ['windowStartMinutes', { windowStartMinutes: DAY_START + 60 }],
    ['salt', { salt: 'another-salt' }]
  ])('changing %s changes the key', (_name, change) => {
    expect(computeSessionKey({ ...baseInput, ...change })).not.toBe(computeSessionKey(baseInput));
  });

  describe('input checks', () => {
    it.each(['salt', 'identity', 'tier'])('rejects %s that is not a non-empty string', (name) => {
      for (const bad of [undefined, '', 42, null]) {
        let error;
        try {
          computeSessionKey({ ...baseInput, [name]: bad });
        } catch (caught) {
          error = caught;
        }
        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toContain(name);
      }
    });

    it('rejects a tier that contains a pipe, without echoing it', () => {
      expect(() => computeSessionKey({ ...baseInput, tier: 'pa|id' })).toThrow(TypeError);
      try {
        computeSessionKey({ ...baseInput, tier: 'pa|id' });
      } catch (error) {
        expect(error.message).not.toContain('pa|id');
      }
    });

    it.each([[1.5], ['29691360'], [NaN], [undefined], [null]])(
      'rejects windowStartMinutes %p',
      (bad) => {
        let error;
        try {
          computeSessionKey({ ...baseInput, windowStartMinutes: bad });
        } catch (caught) {
          error = caught;
        }
        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toContain('windowStartMinutes');
        expect(error.message).not.toContain('29691360');
      }
    );

    it('rejects a call with no argument', () => {
      expect(() => computeSessionKey()).toThrow(TypeError);
    });

    it('does not put the salt or the identity in a message', () => {
      try {
        computeSessionKey({ ...baseInput, windowStartMinutes: 1.5 });
      } catch (error) {
        expect(error.message).not.toContain(SALT);
        expect(error.message).not.toContain(SUB);
      }
    });
  });
});

describe('resolveTierLimits', () => {
  const limits = {
    public: { limitPerWindow: 50, windowInMinutes: 60 },
    registered: { limitPerWindow: 100, windowInMinutes: 60 },
    paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
    private: { limitPerWindow: 6000, windowInMinutes: 1440 }
  };

  it.each(Object.keys(limits))('returns the %s limits for the %s tier', (tier) => {
    expect(resolveTierLimits(limits, tier)).toEqual({
      tier,
      limitPerWindow: limits[tier].limitPerWindow,
      windowInMinutes: limits[tier].windowInMinutes
    });
  });

  it.each([
    ['gold'], [''], [undefined], [null], [42],
    ['__proto__'], ['constructor'], ['toString'], ['hasOwnProperty']
  ])('gives the public limits and the public tier name for %p', (tier) => {
    expect(resolveTierLimits(limits, tier)).toEqual({
      tier: 'public',
      limitPerWindow: 50,
      windowInMinutes: 60
    });
  });

  it('throws when limits has no public entry', () => {
    expect(() => resolveTierLimits({ paid: limits.paid }, 'gold')).toThrow(TypeError);
  });

  it.each([[null], [undefined], ['text'], [42]])('throws when limits is %p', (bad) => {
    expect(() => resolveTierLimits(bad, 'public')).toThrow(TypeError);
  });

  it('throws when the chosen entry is not an object', () => {
    expect(() => resolveTierLimits({ public: null }, 'public')).toThrow(TypeError);
    expect(() => resolveTierLimits({ public: 50 }, 'public')).toThrow(TypeError);
  });

  it('passes a limit that is not a number through unchanged', () => {
    const odd = { public: { limitPerWindow: NaN, windowInMinutes: 60 } };
    expect(Number.isNaN(resolveTierLimits(odd, 'public').limitPerWindow)).toBe(true);
  });
});

describe('computeReportedCounts', () => {
  it.each([
    [2999, 3000, { limit: 3000, remaining: 2999 }],
    [5000, 3000, { limit: 3000, remaining: 3000 }],
    [-1, 50, { limit: 50, remaining: 0 }],
    [undefined, 50, { limit: 50, remaining: 0 }],
    [NaN, 50, { limit: 50, remaining: 0 }],
    [10, 0, { limit: 0, remaining: 0 }],
    [10, -5, { limit: 0, remaining: 0 }],
    [10, NaN, { limit: 0, remaining: 0 }],
    [10, Infinity, { limit: 0, remaining: 0 }]
  ])('(%p, %p) gives %j', (remaining, limitPerWindow, expected) => {
    expect(computeReportedCounts(remaining, limitPerWindow)).toEqual(expected);
  });
});

describe('exports', () => {
  it('exports exactly the four rate-window names', () => {
    expect(Object.keys(rateWindow).sort()).toEqual([
      'computeReportedCounts',
      'computeSessionKey',
      'computeWindowBoundaries',
      'resolveTierLimits'
    ]);
  });

  it('shares no export name with effective-tier.js, which the loaders merge', () => {
    const shared = Object.keys(rateWindow).filter((name) => Object.hasOwn(effectiveTier, name));
    expect(shared).toEqual([]);
  });
});
