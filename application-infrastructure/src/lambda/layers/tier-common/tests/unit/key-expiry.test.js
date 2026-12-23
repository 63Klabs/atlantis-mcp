'use strict';
/**
 * Unit tests for key-expiry.js (tier-common Lambda Layer).
 *
 * Purpose: Pin the one rule for a key's expiry and the account lifetime:
 *   - the constants, and the Grace date as an instant;
 *   - `resolveKeyExpiry` at expiry minus 1 ms, at expiry, and plus 1 ms;
 *   - the Legacy rule with `createdAt` before, at, and after Grace minus 120 days;
 *   - a missing, null, or malformed `createdAt` under the Legacy rule;
 *   - `keyExpiresAt` `null` versus absent, and the malformed forms;
 *   - `computeKeyExpiresAt` output and its `TypeError`;
 *   - `computeAccountTtl`;
 *   - `renewAccountTtl` at threshold minus 1 s, at the threshold, a non-number, and `NaN`.
 *
 * Setup: None. The module is pure (no AWS SDK, no I/O, no logging) and reads the clock
 * only through the `nowMs` argument, which every case fixes.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 2.3)
 *
 * Validates: Requirements 1.1 to 1.6, 18.1.
 */
const {
  DAY_MS,
  DAY_SEC,
  KEY_LIFETIME_DAYS,
  ACCOUNT_LIFETIME_DAYS,
  ACCOUNT_RENEWAL_THRESHOLD_DAYS,
  LEGACY_KEY_GRACE_DATE,
  LEGACY_KEY_GRACE_MS,
  KEY_STATE,
  resolveKeyExpiry,
  computeKeyExpiresAt,
  computeAccountTtl,
  renewAccountTtl
} = require('../../nodejs/key-expiry');

/** Fixed "now" for most cases: 2026-12-22T09:30:00.000Z. */
const NOW = Date.UTC(2026, 11, 22, 9, 30, 0, 0);
/** The instant a key issued at NOW expires. */
const EXPIRY_MS = NOW + 120 * DAY_MS;
const EXPIRY_ISO = new Date(EXPIRY_MS).toISOString();
/** A `createdAt` whose natural expiry (createdAt + 120 days) equals the Grace date. */
const GRACE_MINUS_120D_MS = Date.UTC(2027, 0, 31) - 120 * DAY_MS;

describe('constants', () => {
  test('day lengths and lifetimes match Requirement 1.1', () => {
    expect(DAY_MS).toBe(86400000);
    expect(DAY_SEC).toBe(86400);
    expect(KEY_LIFETIME_DAYS).toBe(120);
    expect(ACCOUNT_LIFETIME_DAYS).toBe(120);
    expect(ACCOUNT_RENEWAL_THRESHOLD_DAYS).toBe(90);
  });

  test('LEGACY_KEY_GRACE_DATE is the Grace date string', () => {
    expect(LEGACY_KEY_GRACE_DATE).toBe('2027-01-31T00:00:00Z');
  });

  test('LEGACY_KEY_GRACE_MS equals Date.UTC(2027, 0, 31)', () => {
    expect(LEGACY_KEY_GRACE_MS).toBe(Date.UTC(2027, 0, 31));
  });

  test('KEY_STATE holds the three states and is frozen', () => {
    expect(KEY_STATE).toEqual({ ACTIVE: 'active', EXPIRED: 'expired', MALFORMED: 'malformed' });
    expect(Object.isFrozen(KEY_STATE)).toBe(true);
  });
});

describe('resolveKeyExpiry: stored keyExpiresAt', () => {
  const record = { keyExpiresAt: EXPIRY_ISO };

  test('one millisecond before expiry is active', () => {
    expect(resolveKeyExpiry(record, EXPIRY_MS - 1)).toEqual({
      state: 'active',
      expiresAtMs: EXPIRY_MS,
      isLegacy: false
    });
  });

  test('at expiry is expired', () => {
    expect(resolveKeyExpiry(record, EXPIRY_MS)).toEqual({
      state: 'expired',
      expiresAtMs: EXPIRY_MS,
      isLegacy: false
    });
  });

  test('one millisecond after expiry is expired', () => {
    expect(resolveKeyExpiry(record, EXPIRY_MS + 1)).toEqual({
      state: 'expired',
      expiresAtMs: EXPIRY_MS,
      isLegacy: false
    });
  });

  test('a stored date wins over createdAt and the Grace date', () => {
    const early = Date.UTC(2026, 0, 1);
    const result = resolveKeyExpiry({ keyExpiresAt: new Date(early).toISOString(), createdAt: '2026-12-01' }, NOW);
    expect(result).toEqual({ state: 'expired', expiresAtMs: early, isLegacy: false });
  });

  test('a date-only keyExpiresAt reads as 00:00:00 UTC', () => {
    expect(resolveKeyExpiry({ keyExpiresAt: '2027-04-21' }, NOW).expiresAtMs).toBe(Date.UTC(2027, 3, 21));
  });

  test('an offset keyExpiresAt is converted to UTC', () => {
    expect(resolveKeyExpiry({ keyExpiresAt: '2027-04-21T10:30:00+05:30' }, NOW).expiresAtMs)
      .toBe(Date.UTC(2027, 3, 21, 5, 0, 0));
  });

  test('the clock defaults to Date.now()', () => {
    const spy = jest.spyOn(Date, 'now').mockReturnValue(EXPIRY_MS);
    try {
      expect(resolveKeyExpiry(record).state).toBe('expired');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('resolveKeyExpiry: Legacy rule', () => {
  test('createdAt one millisecond before Grace minus 120 days gives the Grace date', () => {
    const createdAt = new Date(GRACE_MINUS_120D_MS - 1).toISOString();
    expect(resolveKeyExpiry({ createdAt }, NOW)).toEqual({
      state: 'active',
      expiresAtMs: LEGACY_KEY_GRACE_MS,
      isLegacy: true
    });
  });

  test('createdAt at Grace minus 120 days gives the Grace date', () => {
    const createdAt = new Date(GRACE_MINUS_120D_MS).toISOString();
    expect(resolveKeyExpiry({ createdAt }, NOW)).toEqual({
      state: 'active',
      expiresAtMs: LEGACY_KEY_GRACE_MS,
      isLegacy: true
    });
  });

  test('createdAt one millisecond after Grace minus 120 days gives createdAt plus 120 days', () => {
    const createdMs = GRACE_MINUS_120D_MS + 1;
    expect(resolveKeyExpiry({ createdAt: new Date(createdMs).toISOString() }, NOW)).toEqual({
      state: 'active',
      expiresAtMs: LEGACY_KEY_GRACE_MS + 1,
      isLegacy: true
    });
  });

  test('a late createdAt keeps createdAt plus 120 days', () => {
    const createdMs = Date.UTC(2026, 11, 1);
    const result = resolveKeyExpiry({ createdAt: new Date(createdMs).toISOString() }, NOW);
    expect(result.expiresAtMs).toBe(createdMs + 120 * DAY_MS);
    expect(result.isLegacy).toBe(true);
  });

  test('a legacy key is expired from the Grace date on (minus 1 ms, at, plus 1 ms)', () => {
    const record = { createdAt: '2026-01-01T00:00:00Z' };
    expect(resolveKeyExpiry(record, LEGACY_KEY_GRACE_MS - 1).state).toBe('active');
    expect(resolveKeyExpiry(record, LEGACY_KEY_GRACE_MS).state).toBe('expired');
    expect(resolveKeyExpiry(record, LEGACY_KEY_GRACE_MS + 1).state).toBe('expired');
  });

  test('a key created before Grace minus 120 days is not expired before the Grace date even when createdAt plus 120 days has passed', () => {
    const record = { createdAt: '2026-01-01T00:00:00Z' };
    const afterNatural = Date.UTC(2026, 6, 1);
    expect(resolveKeyExpiry(record, afterNatural)).toEqual({
      state: 'active',
      expiresAtMs: LEGACY_KEY_GRACE_MS,
      isLegacy: true
    });
  });

  test.each([
    ['missing', {}],
    ['null', { createdAt: null }],
    ['a malformed string', { createdAt: 'yesterday' }],
    ['a number', { createdAt: 1767225600 }],
    ['an impossible date', { createdAt: '2026-02-30' }]
  ])('createdAt %s gives the Grace date', (_label, record) => {
    expect(resolveKeyExpiry(record, NOW)).toEqual({
      state: 'active',
      expiresAtMs: LEGACY_KEY_GRACE_MS,
      isLegacy: true
    });
  });

  test('keyExpiresAt null and keyExpiresAt absent give the same result', () => {
    const createdAt = '2026-12-01T00:00:00Z';
    expect(resolveKeyExpiry({ createdAt, keyExpiresAt: null }, NOW))
      .toEqual(resolveKeyExpiry({ createdAt }, NOW));
    expect(resolveKeyExpiry({ createdAt, keyExpiresAt: undefined }, NOW).isLegacy).toBe(true);
  });
});

describe('resolveKeyExpiry: malformed keyExpiresAt', () => {
  test.each([
    ['a number', 1767225600],
    ['an object', { date: '2027-04-21' }],
    ['an array', ['2027-04-21']],
    ['a boolean', true],
    ['a 30-character string', '2027-04-21T14:03:00.123+05:30 '],
    ['an impossible date', '2027-02-30'],
    ['free text', 'soon'],
    ['an empty string', '']
  ])('%s is malformed, with no expiry and not legacy', (_label, keyExpiresAt) => {
    expect(resolveKeyExpiry({ keyExpiresAt, createdAt: '2026-12-01' }, NOW)).toEqual({
      state: 'malformed',
      expiresAtMs: null,
      isLegacy: false
    });
  });

  test('the 30-character case is exactly 30 characters', () => {
    expect('2027-04-21T14:03:00.123+05:30 '.length).toBe(30);
  });
});

describe('resolveKeyExpiry: programming errors', () => {
  test.each([[null], [undefined]])('throws TypeError("record is required") for %s', (record) => {
    expect(() => resolveKeyExpiry(record, NOW)).toThrow(TypeError);
    expect(() => resolveKeyExpiry(record, NOW)).toThrow('record is required');
  });
});

describe('computeKeyExpiresAt', () => {
  test('returns the issue time plus 120 days as an ISO 8601 UTC string', () => {
    expect(computeKeyExpiresAt(NOW)).toBe(EXPIRY_ISO);
    expect(computeKeyExpiresAt(Date.UTC(2026, 11, 22))).toBe('2027-04-21T00:00:00.000Z');
  });

  test('its output resolves to an active key one millisecond before it expires', () => {
    const keyExpiresAt = computeKeyExpiresAt(NOW);
    expect(resolveKeyExpiry({ keyExpiresAt }, EXPIRY_MS - 1).state).toBe('active');
    expect(resolveKeyExpiry({ keyExpiresAt }, EXPIRY_MS).state).toBe('expired');
  });

  test.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['a string', '1767225600000'],
    ['null', null],
    ['undefined', undefined],
    ['a value past the Date range', 8.64e15]
  ])('throws TypeError for %s', (_label, value) => {
    expect(() => computeKeyExpiresAt(value)).toThrow(TypeError);
  });
});

describe('computeAccountTtl', () => {
  test('returns now plus 120 days in whole seconds', () => {
    expect(computeAccountTtl(Date.UTC(2026, 11, 22))).toBe(1808265600);
    expect(computeAccountTtl(NOW)).toBe(Math.floor(NOW / 1000) + 120 * 86400);
  });

  test('floors a fractional second', () => {
    expect(computeAccountTtl(NOW + 999)).toBe(computeAccountTtl(NOW));
    expect(computeAccountTtl(NOW + 1000)).toBe(computeAccountTtl(NOW) + 1);
  });
});

describe('renewAccountTtl', () => {
  const nowSec = Math.floor(NOW / 1000);
  const threshold = nowSec + 90 * 86400;
  const renewed = nowSec + 120 * 86400;

  test('one second below the threshold renews to now plus 120 days', () => {
    expect(renewAccountTtl(threshold - 1, NOW)).toBe(renewed);
  });

  test('at the threshold nothing is renewed', () => {
    expect(renewAccountTtl(threshold, NOW)).toBeNull();
  });

  test('above the threshold nothing is renewed', () => {
    expect(renewAccountTtl(threshold + 1, NOW)).toBeNull();
    expect(renewAccountTtl(renewed, NOW)).toBeNull();
  });

  test('a ttl already in the past is renewed', () => {
    expect(renewAccountTtl(nowSec - 10, NOW)).toBe(renewed);
    expect(renewAccountTtl(0, NOW)).toBe(renewed);
  });

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['a numeric string', String(nowSec)],
    ['an object', {}]
  ])('a non-number ttl (%s) is not renewed', (_label, currentTtl) => {
    expect(renewAccountTtl(currentTtl, NOW)).toBeNull();
  });

  test.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity]
  ])('%s is not renewed and never produces a non-finite result', (_label, currentTtl) => {
    expect(renewAccountTtl(currentTtl, NOW)).toBeNull();
  });
});
