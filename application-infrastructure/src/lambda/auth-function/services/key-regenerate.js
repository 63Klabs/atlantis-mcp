/**
 * Key Regeneration Service for Auth Lambda
 *
 * Contains business logic for the POST /mcp/auth/key/regenerate endpoint.
 * Looks up the user record, generates a new API key, deletes the old
 * key record, creates a new key record preserving user fields, and
 * updates Cognito custom:api_key. The new record gets a fresh `createdAt`,
 * `keyExpiresAt` (120 days), and `ttl` (account lifetime), and keeps
 * `accountCreatedAt` (Member since).
 *
 * This service does NOT know about HTTP requests or responses —
 * it only contains business logic.
 *
 * @module services/key-regenerate
 */

'use strict';

const { Config } = require('../config');
const UserDao = require('../models/user');
const CognitoService = require('./cognito');
const TierCommon = require('../utils/tier-common');
const { generateApiKey, hashApiKey } = require('../utils/api-key');
const { USER_NOT_FOUND_STATUS } = require('../utils/status-codes');

/**
 * Regenerate the API key for the given user.
 *
 * Workflow:
 * 1. Look up existing user record by email (GSI query)
 * 2. Retrieve API key hash salt from CachedSsmParameter
 * 3. Generate new API key and compute scrypt hash
 * 4. Delete old key record from Users table
 * 5. Create new key record preserving email, tier, cognitoSub, tierExpiresAt (ISO 8601 string
 *    or null), and the remembered lower tier (`fallbackTier`, `fallbackExpiresAt`) when present.
 *    `createdAt`, `keyExpiresAt`, and `ttl` are new, all computed from one clock reading.
 *    `accountCreatedAt` is copied from the old record, falls back to the old `createdAt`
 *    (legacy record), and is omitted when neither exists.
 * 6. Update Cognito custom:api_key with new hash
 * 7. Return new raw key, success message, and the new key's `createdAt` and `keyExpiresAt`
 *
 * The lookup never reads `keyExpiresAt`, so an expired or malformed key can be regenerated.
 *
 * @async
 * @param {string} email - User email address (from JWT payload)
 * @param {string} cognitoSub - Cognito user sub identifier (from JWT payload)
 * @returns {Promise<{apiKey: string, message: string, createdAt: string, keyExpiresAt: string}>} New API key, success message, and the new key's issue and expiry times (ISO 8601 UTC)
 * @throws {Error} Throws an Error with `statusCode` 422 and message 'User not found' when no user record exists
 * @throws {Error} Throws on DynamoDB, SSM, or Cognito errors
 * @example
 * const result = await regenerateKey('user@example.com', 'abc-123-def');
 * // result: {
 * //   apiKey: 'atl_a1b2c3...',
 * //   message: 'API key regenerated successfully',
 * //   createdAt: '2027-03-01T12:00:00.000Z',
 * //   keyExpiresAt: '2027-06-29T12:00:00.000Z'
 * // }
 */
async function regenerateKey(email, cognitoSub) {
  // >! Look up existing user record by email using GSI
  const existingRecords = await UserDao.queryByEmail(email);

  if (!existingRecords || existingRecords.length === 0) {
    const error = new Error('User not found');
    error.statusCode = USER_NOT_FOUND_STATUS;
    throw error;
  }

  // >! Use the first matching record (one key per user)
  const existingRecord = existingRecords[0];

  // >! Retrieve hash salt from CachedSsmParameter
  const salt = await Config.settings().ssm.apiKeyHashSalt.getValue();

  // >! Generate new API key and compute scrypt hash
  const rawKey = generateApiKey();
  const newKeyHash = hashApiKey(rawKey, salt);

  // >! One clock reading for createdAt, keyExpiresAt, and ttl so the three dates agree.
  // >! Lifetimes come from tier-common (key 120 days, account 120 days), not local literals.
  const nowMs = Date.now();
  const issuedAt = new Date(nowMs).toISOString();
  const keyExpiresAt = TierCommon.computeKeyExpiresAt(nowMs);
  const ttl = TierCommon.computeAccountTtl(nowMs);

  // >! Delete old key record
  await UserDao.deleteUserRecord(existingRecord.pk);

  // >! Create new key record preserving email, tier, cognitoSub, tierExpiresAt (fallback attributes below)
  const newRecord = {
    pk: `KEY#${newKeyHash}`,
    email: existingRecord.email,
    tier: existingRecord.tier,
    cognitoSub: existingRecord.cognitoSub,
    createdAt: issuedAt,
    keyExpiresAt,
    ttl,
    tierExpiresAt: existingRecord.tierExpiresAt || null
  };
  // >! Member since stays stable across regenerations; a legacy record gives its createdAt
  const accountCreatedAt = existingRecord.accountCreatedAt ?? existingRecord.createdAt;
  if (accountCreatedAt !== undefined && accountCreatedAt !== null) {
    newRecord.accountCreatedAt = accountCreatedAt;
  }
  // >! Carry the remembered lower tier (spec 0-0-7-lapsed-tier-downgrade): without it, regenerating
  // >! a key would discard what the user held before a higher voucher. Written only when present.
  if (existingRecord.fallbackTier !== undefined && existingRecord.fallbackTier !== null) {
    newRecord.fallbackTier = existingRecord.fallbackTier;
    newRecord.fallbackExpiresAt = existingRecord.fallbackExpiresAt ?? null;
  }
  await UserDao.putUserRecord(newRecord);

  // >! Update Cognito custom:api_key with new hash
  await CognitoService.updateUserAttributes(cognitoSub, [
    { Name: 'custom:api_key', Value: newKeyHash }
  ]);

  // >! Return new raw key (shown to user once)
  return {
    apiKey: rawKey,
    message: 'API key regenerated successfully',
    createdAt: newRecord.createdAt,
    keyExpiresAt: newRecord.keyExpiresAt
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
	 * @returns {{regenerateKey: Function}} Object containing internal functions
	 * @private
	 * @example
	 * // In tests only — DO NOT use in production
	 * const { TestHarness } = require('../services/key-regenerate');
	 * const { regenerateKey } = TestHarness.getInternals();
	 */
  static getInternals() {
    return {
      regenerateKey
    };
  }
}

module.exports = {
  regenerateKey,
  TestHarness
};
