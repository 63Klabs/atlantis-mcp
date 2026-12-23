'use strict';
/**
 * Property test for resolveTierTimeline in effective-tier.js (tier-common Lambda Layer).
 *
 * Purpose: Show that the timeline agrees with the tier rule for any record.
 *   CP6: for any record, `resolveTierTimeline(record, now).tier` equals
 *        `resolveRecordTier(record, now).tier`; `tierExpiresAt` is `null` or an ISO 8601 UTC
 *        string for an instant after `now`; and `nextTier` is `null` exactly when
 *        `tierExpiresAt` is `null`.
 *
 * Setup: None. The module is pure; every case passes `nowMs`.
 * The property runs 100 times, logs its seed (set FC_SEED to replay), and stops on the first
 * failure. No test spawns a process.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 2.4)
 *
 * Validates: Requirements 1.2, 1.3, 1.5, 18.1.
 */

const fc = require('fast-check');
const { resolveRecordTier, resolveTierTimeline } = require('../../nodejs/effective-tier');

const NUM_RUNS = 100;
const SEED = process.env.FC_SEED ? parseInt(process.env.FC_SEED, 10) : Date.now();
const DAY_MS = 86400000;

// Written to stderr: the shared jest.setup.js silences console.* unless VERBOSE_TESTS is set.
process.stderr.write(`[tier-timeline.property] fast-check seed: ${SEED} (replay with FC_SEED=${SEED})\n`);

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** A stored or remembered tier: the four known tiers, or an arbitrary string with no rank. */
const tierArb = fc.oneof(
  fc.constantFrom('public', 'registered', 'paid', 'private'),
  fc.constantFrom('public', 'registered', 'paid', 'private'),
  fc.string({ maxLength: 12 })
);

/**
 * A description of an end date, resolved against `now` by {@link makeEndDate}. The kinds are
 * no value, an ISO string, a date only, an offset form, and values outside the grammar.
 * `delta` places the end date before or after now, so lapsed, active, and equal-to-now all occur.
 */
const endDateSpecArb = fc.record({
  kind: fc.constantFrom('null', 'undefined', 'iso', 'iso', 'date', 'offset', 'malformed'),
  delta: fc.oneof(
    fc.constantFrom(-1, 0, 1),
    fc.integer({ min: -5 * 365 * DAY_MS, max: 5 * 365 * DAY_MS })
  ),
  bad: fc.constantFrom('soon', '', 12345, true, {}, '2026-02-30', 'x'.repeat(40))
});

/**
 * Turn an end date description into the stored value.
 *
 * @param {{kind: string, delta: number, bad: *}} spec - The description
 * @param {number} nowMs - The instant the delta is relative to
 * @returns {*} The value to store
 */
function makeEndDate({ kind, delta, bad }, nowMs) {
  const at = nowMs + delta;
  switch (kind) {
    case 'null':
      return null;
    case 'undefined':
      return undefined;
    case 'iso':
      return new Date(at).toISOString();
    case 'date':
      return new Date(at).toISOString().slice(0, 10);
    case 'offset':
      // Wall clock for +05:30
      return `${new Date(at + 330 * 60 * 1000).toISOString().slice(0, 19)}+05:30`;
    default:
      return bad;
  }
}

/** A `{ nowMs, record }` pair; the record may have no Fallback, or any Fallback. */
const scenarioArb = fc
  .record({
    nowMs: fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) }),
    tier: tierArb,
    endDate: endDateSpecArb,
    hasFallback: fc.constantFrom(true, true, false),
    fallbackTier: fc.oneof(tierArb, fc.constantFrom(null, undefined)),
    fallbackEndDate: endDateSpecArb
  })
  .map(({ nowMs, tier, endDate, hasFallback, fallbackTier, fallbackEndDate }) => {
    const record = { tier, tierExpiresAt: makeEndDate(endDate, nowMs) };
    if (hasFallback) {
      record.fallbackTier = fallbackTier;
      record.fallbackExpiresAt = makeEndDate(fallbackEndDate, nowMs);
    }
    return { nowMs, record };
  });

describe('CP6: the timeline agrees with the tier rule', () => {
  test('tier matches resolveRecordTier, tierExpiresAt is null or after now, nextTier is null exactly when tierExpiresAt is', () => {
    fc.assert(
      fc.property(scenarioArb, ({ nowMs, record }) => {
        const timeline = resolveTierTimeline(record, nowMs);
        if (timeline.tier !== resolveRecordTier(record, nowMs).tier) {
          return false;
        }
        if (timeline.tierExpiresAt !== null) {
          const instantMs = Date.parse(timeline.tierExpiresAt);
          const isUtcIso = typeof timeline.tierExpiresAt === 'string' && ISO_UTC.test(timeline.tierExpiresAt);
          if (!isUtcIso || !(instantMs > nowMs)) {
            return false;
          }
        }
        return (timeline.nextTier === null) === (timeline.tierExpiresAt === null);
      }),
      { numRuns: NUM_RUNS, seed: SEED, endOnFailure: true }
    );
  });
});
