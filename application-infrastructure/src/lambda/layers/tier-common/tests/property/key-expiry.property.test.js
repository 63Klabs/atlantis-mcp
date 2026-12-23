'use strict';
/**
 * Property tests for key-expiry.js (tier-common Lambda Layer).
 *
 * Purpose: Show that the key and account lifetime rules hold across generated input,
 * not only for the table cases in the unit tests:
 *   CP1: a key issued at `t` is active exactly while `now < t + 120 d`, and its
 *        expiry is exactly `t + 120 d`.
 *   CP2: for any valid `keyExpiresAt` with instant `e`, the state at `now = e` is `expired`.
 *   CP3: without `keyExpiresAt`, the expiry is `max(createdAt + 120 d, GRACE)` when
 *        `createdAt` parses, else `GRACE`, and `isLegacy` is true.
 *   CP4: a present `keyExpiresAt` that is not a string of the accepted grammar is `malformed`
 *        with no expiry.
 *   CP5: `renewAccountTtl` returns `null` exactly when `ttl` is not a finite number or
 *        `ttl >= now + 90 d`; otherwise `now + 120 d`, which is greater than `ttl`.
 *
 * Setup: None. The module is pure; every case passes `nowMs`.
 * Every property runs 100 times, logs its seed (set FC_SEED to replay), and stops on the
 * first failure. No test spawns a process.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 2.4)
 *
 * Validates: Requirements 1.2, 1.3, 1.5, 18.1.
 */

const fc = require('fast-check');
const {
  DAY_MS,
  DAY_SEC,
  KEY_STATE,
  LEGACY_KEY_GRACE_MS,
  resolveKeyExpiry,
  computeKeyExpiresAt,
  renewAccountTtl
} = require('../../nodejs/key-expiry');

const NUM_RUNS = 100;
const SEED = process.env.FC_SEED ? parseInt(process.env.FC_SEED, 10) : Date.now();
const KEY_LIFETIME_MS = 120 * DAY_MS;
const MIN_MS = Date.UTC(1971, 0, 1);
const MAX_MS = Date.UTC(2099, 0, 1);

// Written to stderr: the shared jest.setup.js silences console.* unless VERBOSE_TESTS is set.
process.stderr.write(`[key-expiry.property] fast-check seed: ${SEED} (replay with FC_SEED=${SEED})\n`);

/** Same options for every property: at least 100 runs, the logged seed, stop on first failure. */
const RUN_OPTIONS = { numRuns: NUM_RUNS, seed: SEED, endOnFailure: true };

/** A test-local statement of the accepted grammar, used only to filter generated strings. */
const GRAMMAR = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

const pad = (value, width) => String(value).padStart(width, '0');

/** Any instant in the range the grammar can express (years 1971 to 2099). */
const instantArb = fc.integer({ min: MIN_MS, max: MAX_MS });

/**
 * Generates `{ text, instantMs }`: a string in an accepted form and the instant it names.
 * Forms: date only (midnight UTC), UTC with `Z`, and a numeric offset. For an offset form the
 * wall clock is written from the instant shifted by the offset.
 */
const validDateArb = fc
  .record({
    instantMs: instantArb,
    form: fc.constantFrom('date', 'utc', 'offset'),
    sign: fc.constantFrom(1, -1),
    offsetHours: fc.integer({ min: 0, max: 14 }),
    offsetMinutes: fc.integer({ min: 0, max: 59 })
  })
  .map(({ instantMs, form, sign, offsetHours, offsetMinutes }) => {
    if (form === 'date') {
      const midnight = Date.UTC(
        new Date(instantMs).getUTCFullYear(),
        new Date(instantMs).getUTCMonth(),
        new Date(instantMs).getUTCDate()
      );
      return { text: new Date(midnight).toISOString().slice(0, 10), instantMs: midnight };
    }
    if (form === 'utc') {
      return { text: new Date(instantMs).toISOString(), instantMs };
    }
    const offsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60 * 1000;
    const wall = new Date(instantMs + offsetMs).toISOString().slice(0, 23);
    const offsetText = `${sign < 0 ? '-' : '+'}${pad(offsetHours, 2)}:${pad(offsetMinutes, 2)}`;
    return { text: `${wall}${offsetText}`, instantMs };
  });

/* ------------------------------------------------------------------ */
/* CP1: a key issued at t expires at t + 120 days                      */
/* ------------------------------------------------------------------ */

describe('CP1: a key is active exactly while now < issue time + 120 days', () => {
  test('state and expiry for any issue time and any now', () => {
    const nowOffsetArb = fc.oneof(
      fc.constantFrom(-1, 0, 1),
      fc.integer({ min: -2 * KEY_LIFETIME_MS, max: 2 * KEY_LIFETIME_MS })
    );
    fc.assert(
      fc.property(instantArb, nowOffsetArb, (issuedAtMs, nowOffset) => {
        const expiryMs = issuedAtMs + KEY_LIFETIME_MS;
        const nowMs = expiryMs + nowOffset;
        const result = resolveKeyExpiry({ keyExpiresAt: computeKeyExpiresAt(issuedAtMs) }, nowMs);
        const expectedState = nowMs < expiryMs ? KEY_STATE.ACTIVE : KEY_STATE.EXPIRED;
        return result.state === expectedState && result.expiresAtMs === expiryMs && result.isLegacy === false;
      }),
      RUN_OPTIONS
    );
  });
});

/* ------------------------------------------------------------------ */
/* CP2: equal to now is expired                                        */
/* ------------------------------------------------------------------ */

describe('CP2: a key whose expiry equals now is expired', () => {
  test('expired at the instant, active one millisecond earlier, for every accepted form', () => {
    fc.assert(
      fc.property(validDateArb, ({ text, instantMs }) => {
        const atInstant = resolveKeyExpiry({ keyExpiresAt: text }, instantMs);
        const justBefore = resolveKeyExpiry({ keyExpiresAt: text }, instantMs - 1);
        return (
          atInstant.state === KEY_STATE.EXPIRED &&
          atInstant.expiresAtMs === instantMs &&
          justBefore.state === KEY_STATE.ACTIVE &&
          justBefore.expiresAtMs === instantMs
        );
      }),
      RUN_OPTIONS
    );
  });
});

/* ------------------------------------------------------------------ */
/* CP3: the Legacy rule                                                */
/* ------------------------------------------------------------------ */

/** A record with `keyExpiresAt` absent (key missing) or `null`, merged with the given fields. */
const withoutKeyExpiryArb = (fields) =>
  fc.constantFrom('absent', 'null', 'undefined').map((form) => {
    const record = { ...fields };
    if (form === 'null') {
      record.keyExpiresAt = null;
    } else if (form === 'undefined') {
      record.keyExpiresAt = undefined;
    }
    return record;
  });

/** Values that are present but not a parseable `createdAt`. */
const unparseableCreatedAtArb = fc.oneof(
  fc.constantFrom('', 'soon', '2026-02-30', '2026-12-31T00:00:00', ' 2026-12-31', 'x'.repeat(40)),
  fc.string({ maxLength: 40 }).filter((text) => !GRAMMAR.test(text)),
  fc.integer(),
  fc.boolean(),
  fc.array(fc.string({ maxLength: 5 }), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 5 }), fc.string({ maxLength: 5 }), { maxKeys: 3 })
);

describe('CP3: a record without keyExpiresAt expires at the later of createdAt + 120 days and the Grace date', () => {
  test('a parseable createdAt, near the Grace boundary or anywhere in range', () => {
    // Issue times whose natural expiry falls within 10 days of the Grace date, or anywhere
    const createdAtArb = fc.oneof(
      fc
        .integer({ min: -10 * DAY_MS, max: 10 * DAY_MS })
        .map((delta) => LEGACY_KEY_GRACE_MS - KEY_LIFETIME_MS + delta)
        .map((instantMs) => ({ text: new Date(instantMs).toISOString(), instantMs })),
      validDateArb
    );
    fc.assert(
      fc.property(
        createdAtArb,
        fc.integer({ min: MIN_MS, max: MAX_MS }),
        fc.constantFrom('absent', 'null', 'undefined'),
        ({ text, instantMs }, nowMs, form) => {
          const record = { createdAt: text };
          if (form === 'null') {
            record.keyExpiresAt = null;
          } else if (form === 'undefined') {
            record.keyExpiresAt = undefined;
          }
          const expectedMs = Math.max(instantMs + KEY_LIFETIME_MS, LEGACY_KEY_GRACE_MS);
          const result = resolveKeyExpiry(record, nowMs);
          return (
            result.isLegacy === true &&
            result.expiresAtMs === expectedMs &&
            result.state === (expectedMs <= nowMs ? KEY_STATE.EXPIRED : KEY_STATE.ACTIVE)
          );
        }
      ),
      RUN_OPTIONS
    );
  });

  test('an absent, null, or unparseable createdAt gives the Grace date', () => {
    const createdAtFieldsArb = fc.oneof(
      fc.constant({}),
      fc.constant({ createdAt: null }),
      fc.constant({ createdAt: undefined }),
      unparseableCreatedAtArb.map((createdAt) => ({ createdAt }))
    );
    fc.assert(
      fc.property(
        createdAtFieldsArb.chain((fields) => withoutKeyExpiryArb(fields)),
        fc.integer({ min: MIN_MS, max: MAX_MS }),
        (record, nowMs) => {
          const result = resolveKeyExpiry(record, nowMs);
          return (
            result.isLegacy === true &&
            result.expiresAtMs === LEGACY_KEY_GRACE_MS &&
            result.state === (LEGACY_KEY_GRACE_MS <= nowMs ? KEY_STATE.EXPIRED : KEY_STATE.ACTIVE)
          );
        }
      ),
      RUN_OPTIONS
    );
  });
});

/* ------------------------------------------------------------------ */
/* CP4: a present keyExpiresAt outside the grammar is malformed        */
/* ------------------------------------------------------------------ */

describe('CP4: a present keyExpiresAt outside the accepted grammar is malformed', () => {
  test('numbers, booleans, objects, arrays, and other non-string values', () => {
    const nonStringArb = fc
      .oneof(
        fc.integer(),
        fc.double({ noNaN: false }),
        fc.boolean(),
        fc.bigInt(),
        fc.array(fc.string({ maxLength: 10 }), { maxLength: 3 }),
        fc.dictionary(fc.string({ maxLength: 5 }), fc.string({ maxLength: 5 }), { maxKeys: 3 }),
        fc.date(),
        fc.anything()
      )
      .filter((value) => value !== null && value !== undefined && typeof value !== 'string');
    fc.assert(
      fc.property(nonStringArb, fc.integer({ min: MIN_MS, max: MAX_MS }), (value, nowMs) => {
        const result = resolveKeyExpiry({ keyExpiresAt: value, createdAt: '2026-01-01' }, nowMs);
        return result.state === KEY_STATE.MALFORMED && result.expiresAtMs === null && result.isLegacy === false;
      }),
      RUN_OPTIONS
    );
  });

  test('strings outside the grammar, and any string longer than 29 characters', () => {
    const badStringArb = fc.oneof(
      fc.constantFrom('', 'soon', '2026-02-30', '2026-12-31T00:00:00', ' 2026-12-31', '2026-12-31 '),
      fc.string({ maxLength: 60 }).filter((text) => !GRAMMAR.test(text)),
      fc.fullUnicodeString({ maxLength: 40 }).filter((text) => !GRAMMAR.test(text)),
      fc.string({ minLength: 30, maxLength: 200 }),
      validDateArb.map(({ text }) => `${text}${' '.repeat(Math.max(1, 30 - text.length))}`)
    );
    fc.assert(
      fc.property(badStringArb, fc.integer({ min: MIN_MS, max: MAX_MS }), (value, nowMs) => {
        const result = resolveKeyExpiry({ keyExpiresAt: value }, nowMs);
        return result.state === KEY_STATE.MALFORMED && result.expiresAtMs === null && result.isLegacy === false;
      }),
      RUN_OPTIONS
    );
  });
});

/* ------------------------------------------------------------------ */
/* CP5: the Renewal rule                                               */
/* ------------------------------------------------------------------ */

describe('CP5: renewAccountTtl renews exactly when a finite ttl has fewer than 90 days left', () => {
  const nowMsArb = fc.integer({ min: 0, max: MAX_MS });

  /** A ttl in seconds, relative to now: well inside, around the 90-day threshold, or far outside. */
  const ttlArb = (nowSec) =>
    fc.oneof(
      fc.integer({ min: -200 * DAY_SEC, max: 200 * DAY_SEC }).map((delta) => nowSec + delta),
      fc.integer({ min: -2, max: 2 }).map((delta) => nowSec + 90 * DAY_SEC + delta),
      fc.double({ noNaN: false, noDefaultInfinity: false }),
      fc.constantFrom(NaN, Infinity, -Infinity, 0, -0),
      fc.constantFrom(undefined, null, '', '1767225600', true, false, {}, [], [1767225600]),
      fc.bigInt()
    );

  test('null for a non-finite or far-off ttl, otherwise now + 120 days, greater than ttl', () => {
    fc.assert(
      fc.property(
        nowMsArb.chain((nowMs) => ttlArb(Math.floor(nowMs / 1000)).map((ttl) => ({ nowMs, ttl }))),
        ({ nowMs, ttl }) => {
          const nowSec = Math.floor(nowMs / 1000);
          const result = renewAccountTtl(ttl, nowMs);
          const isFiniteNumber = typeof ttl === 'number' && Number.isFinite(ttl);
          if (!isFiniteNumber || ttl >= nowSec + 90 * DAY_SEC) {
            return result === null;
          }
          return result === nowSec + 120 * DAY_SEC && result > ttl;
        }
      ),
      RUN_OPTIONS
    );
  });
});
