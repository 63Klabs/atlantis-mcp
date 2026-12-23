'use strict';
/**
 * Unit tests for `resolveTierTimeline` in effective-tier.js (tier-common Lambda Layer).
 *
 * Purpose: Pin every row of the Design 1.2 table (the tier a record holds now, when it
 * ends, and the tier that follows):
 *   - `none`: stored tier, no end date, no next tier;
 *   - `active`: stored tier and end date; next tier is the valid Fallback, or `registered`;
 *   - `malformed`: `registered`, no dates;
 *   - `lapsed` with a restorable Fallback (dated and undated);
 *   - `lapsed` without one;
 * plus the UTC normalization of a date-only and an offset `tierExpiresAt`, and the
 * `resolution` field being the `resolveRecordTier` result for the same instant.
 *
 * Setup: None. The function is pure; every case passes a fixed `nowMs`.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 2.3)
 *
 * Validates: Requirements 8.2, 8.3, 9.1, 18.1.
 */
const { resolveTierTimeline, resolveRecordTier } = require('../../nodejs/effective-tier');

/** Fixed "now" for every case: 2026-06-15T12:00:00.000Z. */
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

/** An ISO 8601 string `deltaMs` away from NOW. */
const isoFromNow = (deltaMs) => new Date(NOW + deltaMs).toISOString();

describe('resolveTierTimeline: state none (no end date)', () => {
  test.each([
    ['absent', { tier: 'paid' }],
    ['null', { tier: 'paid', tierExpiresAt: null }]
  ])('tierExpiresAt %s: stored tier, no dates, no next tier', (_label, record) => {
    const timeline = resolveTierTimeline(record, NOW);
    expect(timeline.resolution.state).toBe('none');
    expect(timeline).toMatchObject({
      tier: 'paid',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });

  test('a remembered Fallback is ignored when the stored tier has no end date', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: null,
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline).toMatchObject({
      tier: 'private',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });
});

describe('resolveTierTimeline: state active', () => {
  test('no Fallback: next tier is registered with no end date', () => {
    const end = isoFromNow(30 * DAY_MS);
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: end }, NOW);
    expect(timeline.resolution.state).toBe('active');
    expect(timeline).toMatchObject({
      tier: 'paid',
      tierExpiresAt: end,
      nextTier: 'registered',
      nextTierExpiresAt: null
    });
  });

  test('valid dated Fallback: next tier and its end date', () => {
    const end = isoFromNow(30 * DAY_MS);
    const fallbackEnd = isoFromNow(200 * DAY_MS);
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: end,
      fallbackTier: 'paid',
      fallbackExpiresAt: fallbackEnd
    }, NOW);
    expect(timeline).toMatchObject({
      tier: 'private',
      tierExpiresAt: end,
      nextTier: 'paid',
      nextTierExpiresAt: fallbackEnd
    });
  });

  test('valid undated Fallback: next tier with a null end date', () => {
    const end = isoFromNow(30 * DAY_MS);
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: end,
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline).toMatchObject({
      tier: 'private',
      tierExpiresAt: end,
      nextTier: 'paid',
      nextTierExpiresAt: null
    });
  });

  test('a Fallback that ends before the stored tier does is already lapsed: next tier is registered', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      fallbackTier: 'paid',
      fallbackExpiresAt: isoFromNow(10 * DAY_MS)
    }, NOW);
    expect(timeline.nextTier).toBe('registered');
    expect(timeline.nextTierExpiresAt).toBeNull();
  });

  test('a Fallback ending exactly at the stored tier end date is lapsed: next tier is registered', () => {
    const end = isoFromNow(30 * DAY_MS);
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: end,
      fallbackTier: 'paid',
      fallbackExpiresAt: end
    }, NOW);
    expect(timeline.nextTier).toBe('registered');
    expect(timeline.nextTierExpiresAt).toBeNull();
  });

  test.each([
    ['equal rank', 'paid', 'paid'],
    ['higher rank', 'paid', 'private'],
    ['registered', 'paid', 'registered'],
    ['an unknown tier', 'paid', 'platinum']
  ])('an invalid Fallback (%s) gives next tier registered', (_label, tier, fallbackTier) => {
    const timeline = resolveTierTimeline({
      tier,
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      fallbackTier,
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline.nextTier).toBe('registered');
    expect(timeline.nextTierExpiresAt).toBeNull();
  });
});

describe('resolveTierTimeline: state malformed', () => {
  test.each([
    ['free text', 'soon'],
    ['a number', 1767225600],
    ['an impossible date', '2027-02-30'],
    ['an object', {}]
  ])('tierExpiresAt %s: registered, no dates, no next tier', (_label, tierExpiresAt) => {
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt }, NOW);
    expect(timeline.resolution.state).toBe('malformed');
    expect(timeline).toMatchObject({
      tier: 'registered',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });

  test('a Fallback does not rescue a malformed end date', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: 'soon',
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline).toMatchObject({
      tier: 'registered',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });
});

describe('resolveTierTimeline: state lapsed, restorable Fallback', () => {
  test('dated Fallback: the restored tier and its end date, then registered', () => {
    const fallbackEnd = isoFromNow(100 * DAY_MS);
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: isoFromNow(-DAY_MS),
      fallbackTier: 'paid',
      fallbackExpiresAt: fallbackEnd
    }, NOW);
    expect(timeline.resolution.state).toBe('lapsed');
    expect(timeline).toMatchObject({
      tier: 'paid',
      tierExpiresAt: fallbackEnd,
      nextTier: 'registered',
      nextTierExpiresAt: null
    });
  });

  test('undated Fallback: the restored tier with no end date and no next tier', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: isoFromNow(-DAY_MS),
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline).toMatchObject({
      tier: 'paid',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });

  test('a stored end date equal to now is lapsed and restores the Fallback', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: isoFromNow(0),
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    }, NOW);
    expect(timeline.resolution.state).toBe('lapsed');
    expect(timeline.tier).toBe('paid');
  });
});

describe('resolveTierTimeline: state lapsed, no restorable Fallback', () => {
  const lapsed = isoFromNow(-DAY_MS);

  test('no Fallback: registered, no dates, no next tier', () => {
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: lapsed }, NOW);
    expect(timeline.resolution.state).toBe('lapsed');
    expect(timeline).toMatchObject({
      tier: 'registered',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });

  test.each([
    ['lapsed', { fallbackTier: 'paid', fallbackExpiresAt: isoFromNow(-2 * DAY_MS) }],
    ['malformed', { fallbackTier: 'paid', fallbackExpiresAt: 'soon' }],
    ['not below the stored tier', { fallbackTier: 'private', fallbackExpiresAt: null }],
    ['an unknown tier', { fallbackTier: 'platinum', fallbackExpiresAt: null }]
  ])('a Fallback that is %s: registered, no dates, no next tier', (_label, fallback) => {
    const timeline = resolveTierTimeline({ tier: 'private', tierExpiresAt: lapsed, ...fallback }, NOW);
    expect(timeline).toMatchObject({
      tier: 'registered',
      tierExpiresAt: null,
      nextTier: null,
      nextTierExpiresAt: null
    });
  });
});

describe('resolveTierTimeline: UTC normalization', () => {
  test('a date-only tierExpiresAt is returned as midnight UTC with milliseconds', () => {
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: '2027-08-29' }, NOW);
    expect(timeline.tierExpiresAt).toBe('2027-08-29T00:00:00.000Z');
  });

  test('an offset tierExpiresAt is returned converted to UTC', () => {
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: '2030-12-31T10:30:00+05:30' }, NOW);
    expect(timeline.tierExpiresAt).toBe('2030-12-31T05:00:00.000Z');
  });

  test('a negative offset is converted to UTC', () => {
    const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: '2030-12-31T22:00:00-04:00' }, NOW);
    expect(timeline.tierExpiresAt).toBe('2031-01-01T02:00:00.000Z');
  });

  test('a date-only and an offset Fallback end date are normalized in nextTierExpiresAt', () => {
    const dateOnly = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: '2027-01-01',
      fallbackTier: 'paid',
      fallbackExpiresAt: '2027-08-29'
    }, NOW);
    expect(dateOnly.nextTierExpiresAt).toBe('2027-08-29T00:00:00.000Z');

    const offset = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: '2027-01-01',
      fallbackTier: 'paid',
      fallbackExpiresAt: '2030-12-31T10:30:00+05:30'
    }, NOW);
    expect(offset.nextTierExpiresAt).toBe('2030-12-31T05:00:00.000Z');
  });

  test('a restored Fallback end date is normalized in tierExpiresAt', () => {
    const timeline = resolveTierTimeline({
      tier: 'private',
      tierExpiresAt: '2020-01-01',
      fallbackTier: 'paid',
      fallbackExpiresAt: '2027-08-29'
    }, NOW);
    expect(timeline.tier).toBe('paid');
    expect(timeline.tierExpiresAt).toBe('2027-08-29T00:00:00.000Z');
  });
});

describe('resolveTierTimeline: result shape', () => {
  test('resolution is the resolveRecordTier result for the same instant', () => {
    const record = {
      tier: 'private',
      tierExpiresAt: isoFromNow(-DAY_MS),
      fallbackTier: 'paid',
      fallbackExpiresAt: isoFromNow(10 * DAY_MS)
    };
    expect(resolveTierTimeline(record, NOW).resolution).toEqual(resolveRecordTier(record, NOW));
  });

  test('returns exactly the five documented fields', () => {
    const timeline = resolveTierTimeline({ tier: 'paid' }, NOW);
    expect(Object.keys(timeline).sort()).toEqual(
      ['nextTier', 'nextTierExpiresAt', 'resolution', 'tier', 'tierExpiresAt']
    );
  });

  test('does not change the record', () => {
    const record = {
      tier: 'private',
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      fallbackTier: 'paid',
      fallbackExpiresAt: null
    };
    const copy = JSON.parse(JSON.stringify(record));
    resolveTierTimeline(record, NOW);
    expect(record).toEqual(copy);
  });

  test('the clock defaults to Date.now()', () => {
    const spy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const timeline = resolveTierTimeline({ tier: 'paid', tierExpiresAt: isoFromNow(-DAY_MS) });
      expect(timeline.resolution.state).toBe('lapsed');
      expect(timeline.tier).toBe('registered');
    } finally {
      spy.mockRestore();
    }
  });
});
