/**
 * Profile Service for Auth Lambda
 *
 * Contains business logic for the GET /mcp/auth/profile endpoint.
 * Looks up the user record, computes the effective tier (accounting
 * for tier expiration), retrieves rate limit and session data, and
 * returns a consolidated profile data object.
 *
 * This service does NOT know about HTTP requests or responses —
 * it only contains business logic.
 *
 * @module services/profile
 */

'use strict';

const { tools: { DebugAndLog } } = require('@63klabs/cache-data');
const { Config } = require('../config');
const UserDao = require('../models/user');
// >! Loaded from the tier-common layer: the same expiry rule, window, tier limits, Sessions key,
// >! and reported counts the Read function uses, so the profile reads the record the API writes
const TierCommon = require('../utils/tier-common');
const { USER_NOT_FOUND_STATUS } = require('../utils/status-codes');

const { EXPIRY_STATE } = TierCommon;

/**
 * Compute the effective tier for a user, accounting for tier expiration.
 *
 * Delegates to the tier-common layer, the one rule for reading `tierExpiresAt`
 * shared with the Read function. A lapsed end date gives the remembered tier
 * when `fallback` still holds, otherwise `'registered'`. A malformed end date
 * also gives `'registered'`.
 *
 * @param {string} tier - Stored tier value (e.g. 'registered', 'paid', 'private')
 * @param {string|null} tierExpiresAt - ISO 8601 expiration timestamp or null
 * @param {{tier: string, tierExpiresAt: (string|null)}|null} [fallback] - Remembered lower tier, if any
 * @returns {string} Effective tier value
 * @example
 * computeEffectiveTier('paid', '2020-01-01T00:00:00.000Z'); // 'registered' (expired)
 * computeEffectiveTier('paid', '2099-12-31T00:00:00.000Z'); // 'paid' (future)
 * computeEffectiveTier('paid', null);                        // 'paid' (no expiration)
 */
function computeEffectiveTier(tier, tierExpiresAt, fallback) {
  return TierCommon.computeEffectiveTier(tier, tierExpiresAt, undefined, fallback).tier;
}

/**
 * Extend the account lifetime (`ttl`) of the signed-in user's record after a profile read.
 *
 * Runs only after every read of the profile request has succeeded. It never throws: a failed
 * or refused write is logged as `PROFILE_SIGNIN_RENEWAL_SKIPPED` with a reason of `owner`,
 * `condition`, or `error`, and the profile is still returned. The write is awaited because
 * the Lambda may freeze after the response.
 *
 * @private
 * @async
 * @param {Object} userRecord - The Users record read for this request
 * @param {string} cognitoSub - Cognito user sub identifier (from JWT payload)
 * @param {number} nowMs - Clock reading in epoch milliseconds
 * @returns {Promise<void>} Resolves after the write is made or skipped
 * @example
 * await recordProfileSignIn({ pk: 'KEY#abc', cognitoSub: 'sub-1', ttl: 1 }, 'sub-1', Date.now());
 */
async function recordProfileSignIn(userRecord, cognitoSub, nowMs) {
  try {
    const newTtl = TierCommon.renewAccountTtl(userRecord.ttl, nowMs);
    if (newTtl === null) {
      return;
    }
    // >! Do not extend a record that belongs to another Cognito user
    if (userRecord.cognitoSub !== cognitoSub) {
      DebugAndLog.warn(`PROFILE_SIGNIN_RENEWAL_SKIPPED ${JSON.stringify({ reason: 'owner' })}`);
      return;
    }
    await UserDao.renewAccountTtl(userRecord.pk, cognitoSub, newTtl);
  } catch (err) {
    // >! The profile is still returned. Log the reason only, never err.message, pk, cognitoSub, or email.
    const reason = err && err.name === 'ConditionalCheckFailedException' ? 'condition' : 'error';
    DebugAndLog.warn(`PROFILE_SIGNIN_RENEWAL_SKIPPED ${JSON.stringify({ reason })}`);
  }
}

/**
 * Retrieve a consolidated profile for the given user.
 *
 * Workflow:
 * 1. Look up user record by email via GSI. A missing `cognitoSub` (401) or record (422) makes no write.
 * 2. `TierCommon.resolveTierTimeline` gives the effective tier, its end date, and the next tier
 *    (a lapsed tier gives the remembered lower tier when it still holds, otherwise `registered`).
 *    A malformed end date is logged as `TIER_EXPIRY_MALFORMED` from the same evaluation.
 * 3. `TierCommon.resolveTierLimits` names the Applied tier and its limits (an unknown tier gets
 *    the public limits)
 * 4. Retrieve session hash salt from CachedSsmParameter
 * 5. `TierCommon.computeWindowBoundaries` and `TierCommon.computeSessionKey` give the window and the
 *    partition key for the Applied tier, the same key the Read function writes
 * 6. Query Sessions Table for current window record (read only)
 * 7. `TierCommon.computeReportedCounts` caps `remaining` at `limit`
 * 8. `TierCommon.resolveKeyExpiry` gives the key's end date and state
 * 9. After every read has succeeded, extend the account `ttl` when 90 days or less remain
 *    (awaited, never throws), then return consolidated profile data. The Read function writes
 *    a lapsed tier back on the user's next API request; this function does not.
 *
 * @async
 * @param {string} email - User email address (from JWT payload)
 * @param {string} cognitoSub - Cognito user sub identifier (from JWT payload)
 * @returns {Promise<Object>} Consolidated profile data with exactly these ten fields
 * @returns {string} return.email - User email address
 * @returns {string} return.tier - Effective tier value
 * @returns {string|null} return.tierExpiresAt - End date of the effective tier as an ISO 8601 UTC string, or null
 * @returns {string|null} return.nextTier - Tier that applies after `tierExpiresAt`, or null
 * @returns {string|null} return.nextTierExpiresAt - End date of the next tier as an ISO 8601 UTC string, or null
 * @returns {string} return.createdAt - ISO 8601 timestamp of when the current key was issued
 * @returns {string|null} return.keyExpiresAt - ISO 8601 UTC end date of the key, or null when it cannot be read
 * @returns {string} return.keyState - `active`, `expired`, or `malformed`
 * @returns {string|null} return.memberSince - ISO 8601 date the account was created
 * @returns {Object} return.rateLimits - Rate limit information
 * @returns {number} return.rateLimits.limit - Maximum requests per window (0 when the limit is not a positive number)
 * @returns {number} return.rateLimits.remaining - Remaining requests in current window, never above `limit`
 * @returns {number} return.rateLimits.windowResetAt - Window reset time in epoch seconds
 * @returns {number} return.rateLimits.windowMinutes - Window duration in minutes
 * @throws {Error} Throws an Error with `statusCode` 401 and message 'Unauthorized' when `cognitoSub` is not a non-empty string (no read is made)
 * @throws {Error} Throws an Error with `statusCode` 422 and message 'User not found' when no user record exists
 * @throws {Error} Throws on DynamoDB or SSM errors
 * @example
 * const profile = await getProfile('user@example.com', 'abc-123-def');
 * // profile: { email: 'user@example.com', tier: 'registered', ... }
 */
async function getProfile(email, cognitoSub) {
  // >! The Sessions identity is only the authenticated Cognito sub from the validated JWT.
  // >! Without one, refuse before any Users or Sessions read.
  if (typeof cognitoSub !== 'string' || cognitoSub === '') {
    const error = new Error('Unauthorized');
    error.statusCode = 401;
    throw error;
  }

  // >! Look up user record by email using GSI
  const existingRecords = await UserDao.queryByEmail(email);

  if (!existingRecords || existingRecords.length === 0) {
    const error = new Error('User not found');
    error.statusCode = USER_NOT_FOUND_STATUS;
    throw error;
  }

  // >! Use the first matching record (one key per user)
  const userRecord = existingRecords[0];

  // >! One clock reading for the tier timeline, the key state, and the sign-in renewal
  const nowMs = Date.now();

  // >! Compute effective tier and the next tier accounting for expiration
  // >! (one tier-common call, same rule as the Read function)
  const timeline = TierCommon.resolveTierTimeline(userRecord, nowMs);
  const resolution = timeline.resolution;
  if (resolution.state === EXPIRY_STATE.MALFORMED) {
    // >! Fail closed to registered. Log the tier and a truncated value only, never email, cognitoSub, or pk.
    DebugAndLog.warn(`TIER_EXPIRY_MALFORMED ${JSON.stringify(
      TierCommon.malformedExpiryLogFields(userRecord.tier, userRecord.tierExpiresAt))}`);
  } else if (resolution.fallbackState === 'malformed') {
    DebugAndLog.warn(`TIER_EXPIRY_MALFORMED ${JSON.stringify(
      TierCommon.malformedExpiryLogFields(userRecord.fallbackTier, userRecord.fallbackExpiresAt, 'fallbackExpiresAt'))}`);
  }
  const effectiveTier = timeline.tier;

  // >! Same tier resolution as the Read function: an unknown stored tier gets the public limits
  // >! instead of a 500, and the key names the tier whose limits apply
  const applied = TierCommon.resolveTierLimits(Config.settings().rateLimits, effectiveTier);

  // >! Retrieve session hash salt from CachedSsmParameter
  const sessionSalt = await Config.settings().ssm.sessionHashSalt.getValue();

  // >! Same window rule as the Read function
  const { windowStartMinutes, resetTimeMinutes } =
    TierCommon.computeWindowBoundaries(applied.windowInMinutes, nowMs);

  // >! Same key function as the Read function, so the profile reads the record the API writes.
  // >! A missing salt makes this throw before any Sessions read.
  const sessionPk = TierCommon.computeSessionKey({
    tier: applied.tier,
    identity: cognitoSub,
    windowStartMinutes,
    salt: sessionSalt
  });

  // >! Query Sessions Table for current window record
  const sessionRecord = await UserDao.getSessionRecord(sessionPk);

  // >! No session record means the user has made no request for this tier in this window
  const storedRemaining = sessionRecord ? sessionRecord.remaining : applied.limitPerWindow;

  // >! Remaining is never above limit, and a limit that is not positive is reported as 0
  const reported = TierCommon.computeReportedCounts(storedRemaining, applied.limitPerWindow);

  const windowResetAt = resetTimeMinutes * 60;

  // >! Key state and date from the one rule the Read function enforces
  const keyExpiry = TierCommon.resolveKeyExpiry(userRecord, nowMs);

  // >! Every read has succeeded, so a failed profile request made no write. Never throws.
  await recordProfileSignIn(userRecord, cognitoSub, nowMs);

  // >! Return consolidated profile data object: these ten fields only.
  // >! Never pk, cognitoSub, ttl, or a key hash.
  return {
    email: userRecord.email,
    tier: effectiveTier,
    tierExpiresAt: timeline.tierExpiresAt,
    nextTier: timeline.nextTier,
    nextTierExpiresAt: timeline.nextTierExpiresAt,
    createdAt: userRecord.createdAt,
    keyExpiresAt: keyExpiry.expiresAtMs === null ? null : new Date(keyExpiry.expiresAtMs).toISOString(),
    keyState: keyExpiry.state,
    memberSince: userRecord.accountCreatedAt ?? userRecord.createdAt ?? null,
    rateLimits: {
      limit: reported.limit,
      remaining: reported.remaining,
      windowResetAt,
      windowMinutes: applied.windowInMinutes
    }
  };
}

/* ------------------------------------------------------------------ */
/*  TestHarness (for testing private internals)                       */
/* ------------------------------------------------------------------ */

/**
 * Test harness for accessing internal functions for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 *
 * @private
 */
class TestHarness {
  /**
	 * Get access to internal functions for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 *
	 * @returns {{computeEffectiveTier: Function, getProfile: Function, recordProfileSignIn: Function}} Object containing internal functions
	 * @private
	 * @example
	 * // In tests only — DO NOT use in production
	 * const { TestHarness } = require('../services/profile');
	 * const { computeEffectiveTier } = TestHarness.getInternals();
	 */
  static getInternals() {
    return {
      computeEffectiveTier,
      getProfile,
      recordProfileSignIn
    };
  }
}

module.exports = {
  getProfile,
  computeEffectiveTier,
  TestHarness
};
