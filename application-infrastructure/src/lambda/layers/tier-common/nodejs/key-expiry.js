'use strict';
/**
 * tier-common Lambda Layer: API key expiry and account lifetime rules.
 *
 * Used by the Read Function (refuses expired keys, renews the account lifetime) and the
 * Auth Function (issues keys, renews the account lifetime on profile sign-in), so both
 * apply one rule. A key's `keyExpiresAt` is fixed at issue. The record's `ttl` is the
 * account lifetime, a separate value that activity renews.
 *
 * Pure: no AWS SDK, no I/O, no logging. The clock is read only through `nowMs`.
 * Dates are parsed with `parseTierExpiry` from `./effective-tier`, so `keyExpiresAt`,
 * `createdAt`, and `tierExpiresAt` share one grammar.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates
 *
 * @module tier-common/key-expiry
 */
const { parseTierExpiry, EXPIRY_STATE } = require('./effective-tier');

/** Milliseconds in one day. */
const DAY_MS = 86400000;
/** Seconds in one day. */
const DAY_SEC = 86400;
/** Days a key is valid, counted from issue. */
const KEY_LIFETIME_DAYS = 120;
/** Days the account (the record's `ttl`) is set ahead by a qualifying activity. */
const ACCOUNT_LIFETIME_DAYS = 120;
/** The account lifetime is renewed only when fewer than this many days remain. */
const ACCOUNT_RENEWAL_THRESHOLD_DAYS = 90;
/**
 * Earliest expiry of a key issued before `keyExpiresAt` existed (the Legacy rule).
 * Keep this on one line: the release checklist reads it with `sed`.
 * Release checks confirm it is at least 30 days after the release date.
 */
const LEGACY_KEY_GRACE_DATE = '2027-01-31T00:00:00Z';
/** {@link LEGACY_KEY_GRACE_DATE} in milliseconds since the epoch. */
const LEGACY_KEY_GRACE_MS = parseTierExpiry(LEGACY_KEY_GRACE_DATE, 0).expiresAtMs;

/**
 * The state of a key: usable, past its expiry, or carrying a `keyExpiresAt` that does not parse.
 *
 * @type {Readonly<{ACTIVE: string, EXPIRED: string, MALFORMED: string}>}
 */
const KEY_STATE = Object.freeze({
  ACTIVE: 'active',
  EXPIRED: 'expired',
  MALFORMED: 'malformed'
});

/**
 * Work out a key's state and expiry from its record.
 *
 * With `keyExpiresAt` absent or `null`, the Legacy rule applies: the expiry is the later
 * of `createdAt` + 120 days and the Grace date. A missing or unparseable `createdAt`
 * gives the Grace date. A `keyExpiresAt` that is present but does not parse gives state
 * `malformed` and no expiry. An expiry equal to `nowMs` is expired.
 *
 * @param {Object} record - The Key record (reads `keyExpiresAt` and `createdAt`)
 * @param {number} [nowMs=Date.now()] - The instant to evaluate, in milliseconds since the epoch
 * @returns {{state: string, expiresAtMs: number|null, isLegacy: boolean}} Key state (a {@link KEY_STATE} value), expiry in milliseconds (`null` when malformed), and whether the Legacy rule gave the expiry
 * @throws {TypeError} When `record` is `null` or `undefined`
 * @example
 * resolveKeyExpiry({ keyExpiresAt: '2027-04-21T14:03:00.000Z' }, Date.UTC(2027, 0, 1));
 * // { state: 'active', expiresAtMs: Date.UTC(2027, 3, 21, 14, 3), isLegacy: false }
 *
 * @example
 * resolveKeyExpiry({ createdAt: '2026-06-01T00:00:00Z' }, Date.UTC(2027, 0, 1));
 * // { state: 'active', expiresAtMs: LEGACY_KEY_GRACE_MS, isLegacy: true }
 *
 * @example
 * resolveKeyExpiry({ keyExpiresAt: 'soon' }, Date.UTC(2027, 0, 1));
 * // { state: 'malformed', expiresAtMs: null, isLegacy: false }
 */
function resolveKeyExpiry(record, nowMs = Date.now()) {
  if (record === null || record === undefined) {
    throw new TypeError('record is required');
  }

  let expiresAtMs;
  let isLegacy = false;

  if (record.keyExpiresAt === null || record.keyExpiresAt === undefined) {
    // 1. Legacy rule: later of createdAt + 120 days and the Grace date
    isLegacy = true;
    const created = parseTierExpiry(record.createdAt, nowMs);
    const hasCreatedAt = created.state === EXPIRY_STATE.ACTIVE || created.state === EXPIRY_STATE.LAPSED;
    const naturalMs = hasCreatedAt ? created.expiresAtMs + KEY_LIFETIME_DAYS * DAY_MS : -Infinity;
    expiresAtMs = Math.max(naturalMs, LEGACY_KEY_GRACE_MS);
  } else {
    // 2. Stored expiry: same grammar as tierExpiresAt
    const parsed = parseTierExpiry(record.keyExpiresAt, nowMs);
    // >! A keyExpiresAt that does not parse is refused (fail closed), never treated as no expiry
    if (parsed.state === EXPIRY_STATE.MALFORMED || parsed.expiresAtMs === null) {
      return { state: KEY_STATE.MALFORMED, expiresAtMs: null, isLegacy: false };
    }
    expiresAtMs = parsed.expiresAtMs;
  }

  // >! An expiry equal to now is expired, the same boundary as tier end dates
  const state = expiresAtMs <= nowMs ? KEY_STATE.EXPIRED : KEY_STATE.ACTIVE;
  return { state, expiresAtMs, isLegacy };
}

/**
 * Compute the `keyExpiresAt` value of a key issued at an instant (issue time + 120 days).
 *
 * @param {number} issuedAtMs - Issue time, in milliseconds since the epoch
 * @returns {string} ISO 8601 UTC string with milliseconds, for example `2027-04-21T14:03:00.000Z`
 * @throws {TypeError} When `issuedAtMs` is not a finite number, or the result is not a valid date
 * @example
 * computeKeyExpiresAt(Date.UTC(2026, 11, 22)); // '2027-04-21T00:00:00.000Z'
 */
function computeKeyExpiresAt(issuedAtMs) {
  if (typeof issuedAtMs !== 'number' || !Number.isFinite(issuedAtMs)) {
    throw new TypeError('issuedAtMs must be a finite number');
  }
  const expiry = new Date(issuedAtMs + KEY_LIFETIME_DAYS * DAY_MS);
  // A bad clock value must never write "Invalid Date" into a record
  if (Number.isNaN(expiry.getTime())) {
    throw new TypeError('issuedAtMs is outside the supported date range');
  }
  return expiry.toISOString();
}

/**
 * Compute the account lifetime (`ttl`, Unix epoch seconds) of an instant: now + 120 days.
 *
 * Used by registration, key regeneration, voucher redemption, and the lapse write-back.
 *
 * @param {number} nowMs - The instant, in milliseconds since the epoch
 * @returns {number} Unix epoch seconds, 120 days after `nowMs` (floored to a whole second)
 * @example
 * computeAccountTtl(Date.UTC(2026, 11, 22)); // 1808265600
 */
function computeAccountTtl(nowMs) {
  return Math.floor(nowMs / 1000) + ACCOUNT_LIFETIME_DAYS * DAY_SEC;
}

/**
 * Apply the Renewal rule to the account lifetime.
 *
 * When fewer than 90 days remain, the new `ttl` is now + 120 days. Otherwise, or when the
 * current `ttl` is not a finite number, nothing is renewed.
 *
 * @param {number|undefined} currentTtl - The record's `ttl`, in Unix epoch seconds
 * @param {number} nowMs - The instant, in milliseconds since the epoch
 * @returns {number|null} The new `ttl`, or `null` when no renewal is due
 * @example
 * renewAccountTtl(Math.floor(nowMs / 1000) + 10 * 86400, nowMs); // now + 120 days
 *
 * @example
 * renewAccountTtl(Math.floor(nowMs / 1000) + 100 * 86400, nowMs); // null
 */
function renewAccountTtl(currentTtl, nowMs) {
  const nowSec = Math.floor(nowMs / 1000);
  // >! No numeric ttl, or at least 90 days left: nothing to renew (same rule as before this spec)
  if (typeof currentTtl !== 'number' || !Number.isFinite(currentTtl) ||
      currentTtl >= nowSec + ACCOUNT_RENEWAL_THRESHOLD_DAYS * DAY_SEC) {
    return null;
  }
  return nowSec + ACCOUNT_LIFETIME_DAYS * DAY_SEC;
}

module.exports = {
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
};
