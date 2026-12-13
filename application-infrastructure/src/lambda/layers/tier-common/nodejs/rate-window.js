'use strict';
/**
 * tier-common Lambda Layer: the rate-limit window, tier limits, and Sessions key rule.
 *
 * Used by the Read Function's rate limiter (writes the Sessions record) and the Auth
 * Function's profile service (reads it), so both compute the same window and key.
 * Pure: no AWS SDK, no I/O, no logging. The clock is read only through `nowMs`.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * @module tier-common/rate-window
 */

const crypto = require('crypto');

const MS_PER_MINUTE = 60 * 1000;
/** Version tag at the start of every key input. A new input format needs a new tag. */
const SESSION_KEY_VERSION = 'rl2';
/** Field separator in the key input. Never allowed inside `tier`. */
const KEY_SEPARATOR = '|';
/** Tier whose limits apply when the requested tier is not configured. */
const FALLBACK_TIER = 'public';

/**
 * Compute the fixed window that contains an instant, aligned to UTC.
 *
 * The reset is the next multiple of the window length, measured in minutes from the epoch.
 * The instant is first rounded up to a whole minute, so `hh:00:00.000` is the end of the
 * earlier window (the reset equals the instant). A window of 0 or NaN gives NaN fields.
 *
 * @param {number} windowInMinutes - Window length in minutes (for example 60 or 1440)
 * @param {number} nowMs - The instant, in milliseconds since the epoch
 * @returns {{windowStartMinutes: number, resetTimeMinutes: number}} Window start and reset in minutes since the epoch
 * @example
 * computeWindowBoundaries(60, Date.parse('2026-06-15T14:20:00Z'));
 * // { windowStartMinutes: 29692200, resetTimeMinutes: 29692260 }
 */
function computeWindowBoundaries(windowInMinutes, nowMs) {
  // Same steps as the Read function's window helper before this spec: round now up to a
  // whole minute, then up to the next multiple of the window measured from the epoch (UTC).
  // At hh:00:00.000 the reset equals now, so that instant belongs to the earlier window.
  const nowMinutes = Math.ceil(nowMs / MS_PER_MINUTE);
  const windowMs = windowInMinutes * MS_PER_MINUTE;
  const nowRounded = new Date(nowMinutes * MS_PER_MINUTE);
  const reset = new Date(Math.ceil(nowRounded.getTime() / windowMs) * windowMs);
  const resetTimeMinutes = Math.ceil(reset.getTime() / MS_PER_MINUTE);
  return { windowStartMinutes: resetTimeMinutes - windowInMinutes, resetTimeMinutes };
}

/**
 * Choose the limits that apply to a tier and name the tier they belong to.
 *
 * A tier that is not an own property of `limits` (unknown, empty, not a string, or an
 * inherited name such as `toString`) gets the `public` limits, and the returned `tier` is
 * `public`, so a key built from the result never carries a name that has no limits.
 *
 * @param {Object} limits - Rate limits keyed by tier, each `{limitPerWindow, windowInMinutes}`; must have a `public` entry
 * @param {string} tier - Requested tier name
 * @returns {{tier: string, limitPerWindow: number, windowInMinutes: number}} The Applied tier and its limits
 * @throws {TypeError} When `limits` is not an object, has no own `public` entry, or the chosen entry is not an object
 * @example
 * const limits = { public: { limitPerWindow: 50, windowInMinutes: 60 } };
 * resolveTierLimits(limits, 'gold');
 * // { tier: 'public', limitPerWindow: 50, windowInMinutes: 60 }
 */
function resolveTierLimits(limits, tier) {
  if (limits === null || typeof limits !== 'object') {
    throw new TypeError('resolveTierLimits: limits must be an object');
  }
  // >! Own-property check only, so names such as __proto__, constructor, or toString never
  // >! select inherited values. An unknown, empty, or non-string tier gets the public limits,
  // >! and the returned tier names the limits applied, so the key never carries another name.
  const isConfigured = typeof tier === 'string' && tier !== ''
    && Object.prototype.hasOwnProperty.call(limits, tier);
  const appliedTier = isConfigured ? tier : FALLBACK_TIER;
  if (!Object.prototype.hasOwnProperty.call(limits, appliedTier)) {
    throw new TypeError('resolveTierLimits: limits has no public tier');
  }
  const config = limits[appliedTier];
  if (config === null || typeof config !== 'object') {
    throw new TypeError('resolveTierLimits: tier configuration must be an object');
  }
  return {
    tier: appliedTier,
    limitPerWindow: config.limitPerWindow,
    windowInMinutes: config.windowInMinutes
  };
}

/**
 * Check that a key input is a non-empty string.
 *
 * @private
 * @param {*} value - Value to check
 * @param {string} name - Input name used in the error message
 * @returns {void}
 * @throws {TypeError} When the value is not a non-empty string; the message names the input and never includes the value
 * @example
 * requireNonEmptyString('abc', 'salt'); // no error
 */
function requireNonEmptyString(value, name) {
  // >! The message names the input and never includes its value (identity and salt are secret)
  if (typeof value !== 'string' || value === '') {
    throw new TypeError(`computeSessionKey: ${name} must be a non-empty string`);
  }
}

/**
 * Compute the Sessions table key for one identity, tier, and window.
 *
 * HMAC-SHA-256, keyed by the salt, over `rl2|tier|windowStartMinutes|identity`, as 64
 * lowercase hex characters. Each tier has its own key.
 *
 * @param {Object} input - Key inputs
 * @param {string} input.tier - Applied tier name (no `|`)
 * @param {string} input.identity - Cognito sub or normalized client address
 * @param {number} input.windowStartMinutes - Window start in minutes since the epoch (integer)
 * @param {string} input.salt - Session hash salt
 * @returns {string} 64 lowercase hex characters
 * @throws {TypeError} When `salt`, `identity`, or `tier` is not a non-empty string, `tier` contains `|`, or `windowStartMinutes` is not an integer. No message contains a value
 * @example
 * computeSessionKey({ tier: 'paid', identity: 'sub-1', windowStartMinutes: 29691360, salt: 'salt' });
 * // '<64 hex characters>'
 */
function computeSessionKey({ tier, identity, windowStartMinutes, salt } = {}) {
  requireNonEmptyString(salt, 'salt');
  requireNonEmptyString(identity, 'identity');
  requireNonEmptyString(tier, 'tier');
  // >! A separator inside the tier would let two different inputs give the same string.
  // >! The window start is an integer and the identity is the last field, so with this
  // >! check the input string is unambiguous.
  if (tier.includes(KEY_SEPARATOR)) {
    throw new TypeError('computeSessionKey: tier must not contain "|"');
  }
  if (!Number.isInteger(windowStartMinutes)) {
    throw new TypeError('computeSessionKey: windowStartMinutes must be an integer');
  }
  // >! HMAC keyed by the salt: without the salt nobody can compute or correlate keys, and the
  // >! identity (Cognito sub or client address) is never stored in clear text.
  const input = [SESSION_KEY_VERSION, tier, String(windowStartMinutes), identity].join(KEY_SEPARATOR);
  return crypto.createHmac('sha256', salt).update(input, 'utf8').digest('hex');
}

/**
 * Compute the Limit and Remaining a client sees.
 *
 * Remaining is never above Limit and never negative, and a Remaining that is missing or not
 * a number is reported as 0. A limit that is not a positive finite number is reported as 0.
 * Stored counts are never rewritten; only what is reported changes.
 *
 * @param {number} remaining - Stored or cached remaining count
 * @param {number} limitPerWindow - The Applied tier's limit
 * @returns {{limit: number, remaining: number}} Both non-negative integers, `remaining <= limit`
 * @example
 * computeReportedCounts(5000, 3000); // { limit: 3000, remaining: 3000 }
 * computeReportedCounts(10, 0);      // { limit: 0, remaining: 0 }
 */
function computeReportedCounts(remaining, limitPerWindow) {
  // >! A limit that is not a positive finite number is reported as 0.
  const limit = Number.isFinite(limitPerWindow) && limitPerWindow > 0 ? Math.floor(limitPerWindow) : 0;
  // >! Remaining never exceeds Limit and is never negative; NaN or undefined becomes 0.
  const capped = Math.max(0, Math.min(remaining, limit));
  return { limit, remaining: Number.isFinite(capped) ? Math.floor(capped) : 0 };
}

module.exports = {
  computeWindowBoundaries,
  resolveTierLimits,
  computeSessionKey,
  computeReportedCounts
};
