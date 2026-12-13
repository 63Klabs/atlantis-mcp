/**
 * Rate Limiter Utility
 *
 * Implements per-client rate limiting for MCP server access with
 * interval-aligned windows and distributed state via DynamoDB. Each tier has its own
 * Sessions record: the window, tier limits, key, and reported counts come from the
 * tier-common layer (`rate-window.js`), the same code the Auth function's profile uses.
 *
 * @module utils/rate-limiter
 */

const { tools: { DebugAndLog, AWS } } = require('@63klabs/cache-data');
const settings = require('../config/settings');
// >! Window, tier limits, Sessions key, and reported counts come from the tier-common layer,
// >! the same code the Auth function's profile uses. A missing layer module fails the cold start.
const TierCommon = require('./tier-common');

const MS_PER_MINUTE = 60 * 1000;

/* ------------------------------------------------------------------ */
/*  RateLimitCache — LRU In-Memory Cache (private)                    */
/* ------------------------------------------------------------------ */

/**
 * LRU Map-based in-memory cache for rate limit state.
 *
 * Provides sub-millisecond access to last-known rate limit state per client.
 * Entries are evicted in LRU order when the cache reaches `maxEntries`.
 * Expired entries are lazily removed on `get` and eagerly via `cleanup()`.
 *
 * WARNING: This class is private and exposed only via TestHarness for testing.
 *
 * @private
 * @example
 * // In tests only via TestHarness
 * const { RateLimitCache } = TestHarness.getInternals();
 * const cache = new RateLimitCache({ maxEntries: 100 });
 * cache.set('key', { remaining: 10 }, Date.now() + 60000);
 * const result = cache.get('key'); // { cache: 1, data: { remaining: 10 } }
 */
class RateLimitCache {
  #cache;
  #maxEntries;
  #memoryMB;

  /**
   * Creates a new RateLimitCache instance.
   *
   * @param {Object} [options] - Configuration options
   * @param {number} [options.maxEntries] - Explicit max entries (overrides memory-based calculation)
   * @param {number} [options.entriesPerGB=5000] - Entries per GB of Lambda memory
   * @param {number} [options.defaultMaxEntries=1000] - Fallback when memory info unavailable
   */
  constructor(options = {}) {
    const {
      maxEntries,
      entriesPerGB = 5000,
      defaultMaxEntries = 1000
    } = options;

    this.#cache = new Map();

    if (maxEntries !== undefined && maxEntries !== null) {
      this.#maxEntries = maxEntries;
      this.#memoryMB = null;
    } else {
      const lambdaMemory = process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE;
      if (lambdaMemory !== undefined && lambdaMemory !== null) {
        this.#memoryMB = parseInt(lambdaMemory, 10);
        if (!isNaN(this.#memoryMB) && this.#memoryMB > 0) {
          this.#maxEntries = Math.floor((this.#memoryMB / 1024) * entriesPerGB);
        } else {
          this.#maxEntries = defaultMaxEntries;
          this.#memoryMB = null;
        }
      } else {
        this.#maxEntries = defaultMaxEntries;
        this.#memoryMB = null;
      }
    }

    if (this.#maxEntries < 1) {
      this.#maxEntries = 1;
    }
  }

  /**
   * Retrieve a cached entry by key.
   *
   * @param {string} key - Cache key
   * @returns {{cache: number, data: Object|null}} Result where cache is 0 (miss), -1 (expired), or 1 (hit)
   */
  get(key) {
    if (!this.#cache.has(key)) {
      return { cache: 0, data: null };
    }

    const entry = this.#cache.get(key);
    const now = Date.now();

    if (entry.expiresAt <= now) {
      this.#cache.delete(key);
      return { cache: -1, data: entry.value };
    }

    // LRU: move to end by re-inserting
    this.#cache.delete(key);
    this.#cache.set(key, entry);

    return { cache: 1, data: entry.value };
  }

  /**
   * Store a value in the cache with an expiration time.
   *
   * @param {string} key - Cache key
   * @param {Object} value - Value to cache
   * @param {number} expiresAt - Expiration timestamp in milliseconds since epoch
   */
  set(key, value, expiresAt) {
    if (this.#cache.has(key)) {
      this.#cache.delete(key);
    }

    if (this.#cache.size >= this.#maxEntries) {
      const oldestKey = this.#cache.keys().next().value;
      this.#cache.delete(oldestKey);
    }

    this.#cache.set(key, { value, expiresAt });
  }

  /**
   * Remove all entries from the cache.
   */
  clear() {
    this.#cache.clear();
  }

  /**
   * Remove all expired entries from the cache.
   */
  cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.#cache.entries()) {
      if (entry.expiresAt <= now) {
        this.#cache.delete(key);
      }
    }
  }

  /**
   * Return information about the cache state.
   *
   * @returns {{size: number, maxEntries: number, memoryMB: number|null}} Cache info
   */
  info() {
    return {
      size: this.#cache.size,
      maxEntries: this.#maxEntries,
      memoryMB: this.#memoryMB
    };
  }
}

/* ------------------------------------------------------------------ */
/*  DynamoDB Operations (private)                                     */
/* ------------------------------------------------------------------ */

/**
 * Fetch rate limit entry from DynamoDB.
 *
 * @private
 * @param {string} pk - Partition key (hashed client identifier)
 * @returns {Promise<Object|null>} DynamoDB item or null if not found
 * @example
 * // In tests only via TestHarness
 * const { fetchFromDynamo } = TestHarness.getInternals();
 * const item = await fetchFromDynamo('abc123hash');
 */
async function fetchFromDynamo(pk) {
  const result = await AWS.dynamo.get({
    TableName: settings.dynamoDbSessionsTable,
    Key: { pk }
  });
  return result.Item || null;
}

/**
 * Atomically decrement remaining count in DynamoDB.
 *
 * Uses a condition expression to ensure `remaining` never goes below zero.
 * On `ConditionalCheckFailedException`, the client has exhausted their
 * rate limit and the function returns a rate-limited state.
 *
 * @private
 * @param {string} pk - Partition key (hashed client identifier)
 * @param {number} _ttl - TTL Unix timestamp in seconds
 * @param {number} _limitPerWindow - Max requests for reference
 * @returns {Promise<{remaining: number, allowed: boolean}>}
 * @example
 * // In tests only via TestHarness
 * const { decrementInDynamo } = TestHarness.getInternals();
 * const result = await decrementInDynamo('abc123hash', 1700000000, 50);
 */
async function decrementInDynamo(pk, _ttl, _limitPerWindow) {
  try {
    const result = await AWS.dynamo.update({
      TableName: settings.dynamoDbSessionsTable,
      Key: { pk },
      UpdateExpression: 'SET remaining = remaining - :dec',
      ConditionExpression: 'remaining > :zero',
      ExpressionAttributeValues: { ':dec': 1, ':zero': 0 },
      ReturnValues: 'ALL_NEW'
    });
    return { remaining: result.Attributes.remaining, allowed: true };
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      return { remaining: 0, allowed: false };
    }
    throw error;
  }
}

/**
 * Create new rate limit entry in DynamoDB for a new window.
 *
 * Sets `remaining` to `limitPerWindow - 1` since this call represents the first request in
 * the window. A limit that is not a positive number refuses even the first request: the
 * record is stored with `remaining` 0 and the result is not allowed.
 *
 * @private
 * @param {string} pk - Partition key (HMAC of tier, window start, and client identifier)
 * @param {number} limitPerWindow - Max requests allowed in the window
 * @param {number} ttl - TTL Unix timestamp in seconds
 * @returns {Promise<{remaining: number, allowed: boolean}>}
 * @example
 * // In tests only via TestHarness
 * const { createInDynamo } = TestHarness.getInternals();
 * const result = await createInDynamo('abc123hash', 50, 1700000000);
 */
async function createInDynamo(pk, limitPerWindow, ttl) {
  // >! A limit that is not a positive number refuses even the first request of a window.
  // >! NaN > 0 and negative > 0 are false. The stored count is never negative or NaN.
  const allowed = limitPerWindow > 0;
  const remaining = allowed ? limitPerWindow - 1 : 0;
  await AWS.dynamo.put({
    TableName: settings.dynamoDbSessionsTable,
    Item: {
      pk,
      remaining,
      limit: allowed ? limitPerWindow : 0,
      ttl
    }
  });
  return { remaining, allowed };
}

/* ------------------------------------------------------------------ */
/*  Module-Level Cache Instance                                       */
/* ------------------------------------------------------------------ */

/** @type {RateLimitCache} Singleton in-memory cache for rate limit state */
const cache = new RateLimitCache();

/**
 * Build the fail-closed refusal returned when a request cannot be safely identified
 * (no client identity, or no hash salt). Writes nothing to the cache or DynamoDB.
 *
 * @private
 * @param {number} limitPerWindow - Max requests allowed in the window
 * @param {number} resetTimeMs - Window reset time in epoch milliseconds
 * @param {number} resetTimeSec - Window reset time in epoch seconds
 * @returns {{allowed: boolean, headers: Object, retryAfter: number, dynamoPromise: null}}
 * @example
 * return failClosed(50, resetTimeMs, Math.floor(resetTimeMs / 1000));
 */
function failClosed(limitPerWindow, resetTimeMs, resetTimeSec) {
  const retryAfter = Math.max(1, Math.ceil((resetTimeMs - Date.now()) / 1000));
  return {
    allowed: false,
    headers: {
      'X-RateLimit-Limit': String(TierCommon.computeReportedCounts(0, limitPerWindow).limit),
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(resetTimeSec),
      'Retry-After': String(retryAfter)
    },
    retryAfter,
    dynamoPromise: null
  };
}

/* ------------------------------------------------------------------ */
/*  checkRateLimit — Main Entry Point (async)                         */
/* ------------------------------------------------------------------ */

/**
 * Check if request should be rate limited.
 *
 * Wires together the in-memory cache, DynamoDB distributed state, interval-aligned windows,
 * and the per-tier Sessions key (an HMAC keyed by the salt), all from the tier-common layer.
 *
 * Flow:
 * 1. `TierCommon.resolveTierLimits` names the Applied tier and its limits; an unknown tier gets
 *    the public limits. A limit that is not a positive number refuses every request
 * 2. Take the client identifier from `authInfo.identity` (normalized client address for
 *    public, Cognito sub for authenticated); no identity → fail closed
 * 3. `TierCommon.computeWindowBoundaries` gives the window; `TierCommon.computeSessionKey`
 *    gives the key for the Applied tier, identity, and window
 * 4. Check in-memory cache for valid entry in current window
 * 5. Cache hit → use cached state, background DynamoDB sync
 * 6. Cache miss / expired → await DynamoDB fetch/create
 * 7. On DynamoDB failure → fall back to in-memory-only
 * 8. On hash salt unavailable → fail closed (reject requests)
 * 9. `TierCommon.computeReportedCounts` caps `X-RateLimit-Remaining` at `X-RateLimit-Limit`;
 *    stored and cached counts are never rewritten
 *
 * @async
 * @param {Object} event - API Gateway event. No longer read for identity: no request header and
 *   no `requestContext` field is consulted. Kept so the signature is unchanged.
 * @param {Object} limits - Rate limit configurations from Config.settings().rateLimits
 * @param {{limitPerWindow: number, windowInMinutes: number}} limits.public - Public tier rate limit
 * @param {Object} [authInfo] - Resolved auth information from auth-resolver
 * @param {string} [authInfo.tier] - Effective tier: 'public', 'registered', 'paid', or 'private'
 * @param {string|null} [authInfo.identity] - Rate limit identity (normalized client address for public, cognitoSub for authenticated). Missing or null fails closed.
 * @param {boolean} [authInfo.isAuthenticated] - Whether the request is authenticated
 * @returns {Promise<{allowed: boolean, headers: Object, retryAfter: number|null, dynamoPromise: Promise|null}>}
 */
async function checkRateLimit(event, limits, authInfo) {

  // >! One tier-resolution step: the Applied tier names the limits used, and it is the tier
  // >! that goes into the key, the cache entry, and the log line (Requirement 3.3).
  const requestedTier = authInfo ? authInfo.tier : undefined;
  const { tier, limitPerWindow, windowInMinutes } = TierCommon.resolveTierLimits(limits, requestedTier);
  // >! A limit of 0, a negative limit, or NaN refuses every request on every path.
  const hasPositiveLimit = limitPerWindow > 0;

  // >! The identity is whatever the auth resolver decided: the Cognito sub for authenticated
  // >! requests, the normalized client address for public ones, or null for "no usable identity".
  // >! Anything that is not a non-empty string fails closed. The limiter never reads a request header.
  const rawId = authInfo && typeof authInfo.identity === 'string' && authInfo.identity !== ''
    ? authInfo.identity : null;

  // Compute window boundaries
  const { windowStartMinutes, resetTimeMinutes } =
    TierCommon.computeWindowBoundaries(windowInMinutes, Date.now());
  const resetTimeMs = resetTimeMinutes * MS_PER_MINUTE;
  const resetTimeSec = Math.floor(resetTimeMs / 1000);

  // >! Fail closed when there is no usable client identity. Checked before the salt and the cache
  // >! so a request with no identity reads no salt and writes no counter. The log carries no address.
  if (!rawId) {
    DebugAndLog.error('Rate limiter: no usable client identity — failing closed');
    return failClosed(limitPerWindow, resetTimeMs, resetTimeSec);
  }

  // Obtain hash salt from SSM
  let salt;
  try {
    salt = settings.sessionHashSalt ? await settings.sessionHashSalt.getValue() : null;
  } catch {
    salt = null;
  }

  // >! Fail closed if hash salt is unavailable — cannot safely identify clients.
  // >! A salt that is not a non-empty string would make the key function throw.
  if (typeof salt !== 'string' || salt === '') {
    DebugAndLog.error('Rate limiter: hash salt unavailable — failing closed');
    return failClosed(limitPerWindow, resetTimeMs, resetTimeSec);
  }

  // Key for this tier, identity, and window: each tier has its own Sessions record
  const pk = TierCommon.computeSessionKey({ tier, identity: rawId, windowStartMinutes, salt });

  // Check in-memory cache
  const cached = cache.get(pk);

  // TTL for DynamoDB entries — window end + 5 minute buffer (in seconds)
  const ttlSec = resetTimeSec + 300;

  let remaining;
  let allowed;
  let dynamoPromise = null;

  if (cached.cache === 1 && cached.data && cached.data.windowStart === windowStartMinutes) {
    // Cache hit with valid window — use cached state
    remaining = cached.data.remaining;
    // >! The limit gate uses the Applied tier's current limit, never the cached limit
    allowed = hasPositiveLimit && remaining > 0;

    if (allowed) {
      // Optimistically decrement local cache
      const newRemaining = Math.max(0, remaining - 1);
      cache.set(pk, {
        remaining: newRemaining,
        limit: limitPerWindow,
        resetTimeMinutes,
        tier,
        windowStart: windowStartMinutes
      }, resetTimeMs);

      remaining = newRemaining;

      // Background DynamoDB sync — don't await here
      dynamoPromise = decrementInDynamo(pk, ttlSec, limitPerWindow).catch(err => {
        DebugAndLog.warn('Rate limiter: DynamoDB background sync failed', { error: err.message });
      });
    }
  } else {
    // Cache miss or expired window — go to DynamoDB
    try {
      const item = await fetchFromDynamo(pk);

      if (item && item.remaining !== undefined) {
        if (hasPositiveLimit) {
          // Existing entry in DynamoDB — decrement
          const result = await decrementInDynamo(pk, ttlSec, limitPerWindow);
          remaining = result.remaining;
          allowed = result.allowed;
        } else {
          // >! A limit that is not positive refuses without touching the stored count
          remaining = item.remaining;
          allowed = false;
        }
      } else {
        // New window — create entry
        const result = await createInDynamo(pk, limitPerWindow, ttlSec);
        remaining = result.remaining;
        allowed = result.allowed;
      }
    } catch (err) {
      // DynamoDB failure — fall back to in-memory-only
      DebugAndLog.warn('Rate limiter: DynamoDB unavailable, falling back to in-memory', { error: err.message });

      // Use cached data if available (even expired), otherwise start fresh
      if (cached.data && cached.data.remaining !== undefined) {
        remaining = hasPositiveLimit ? Math.max(0, cached.data.remaining - 1) : cached.data.remaining;
        allowed = hasPositiveLimit && cached.data.remaining > 0;
      } else {
        // >! No record and no cached entry: allowed only when the limit is positive
        allowed = hasPositiveLimit;
        remaining = allowed ? limitPerWindow - 1 : 0;
      }
    }

    // Update in-memory cache
    cache.set(pk, {
      remaining,
      limit: limitPerWindow,
      resetTimeMinutes,
      tier,
      windowStart: windowStartMinutes
    }, resetTimeMs);
  }

  // Build headers — guaranteed valid integers, never NaN, and Remaining never above Limit
  const reported = TierCommon.computeReportedCounts(remaining, limitPerWindow);
  const headers = {
    'X-RateLimit-Limit': String(reported.limit),
    'X-RateLimit-Remaining': String(reported.remaining),
    'X-RateLimit-Reset': String(resetTimeSec)
  };

  if (!allowed) {
    const retryAfter = Math.max(1, Math.ceil((resetTimeMs - Date.now()) / 1000));

    DebugAndLog.warn('Rate limit exceeded', {
      tier,
      limit: limitPerWindow,
      window: windowInMinutes,
      resetTime: new Date(resetTimeMs).toISOString(),
      retryAfter
    });

    return {
      allowed: false,
      headers: {
        ...headers,
        'Retry-After': String(retryAfter)
      },
      retryAfter,
      dynamoPromise
    };
  }

  return {
    allowed: true,
    headers,
    retryAfter: null,
    dynamoPromise
  };
}

/**
 * Create 429 Too Many Requests response
 *
 * @param {Object} headers - Rate limit headers including Retry-After
 * @param {number} retryAfter - Seconds until rate limit resets
 * @returns {Object} API Gateway response object
 */
function createRateLimitResponse(headers, retryAfter) {
  return {
    statusCode: 429,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: JSON.stringify({
      error: 'Too Many Requests',
      message: `Rate limit exceeded. Please retry after ${retryAfter} seconds.`,
      retryAfter,
      resetTime: headers['X-RateLimit-Reset']
    })
  };
}

/**
 * Get current rate limit statistics (for monitoring/debugging)
 *
 * @returns {{totalTrackedClients: number, activeClients: number, cacheInfo: Object}}
 */
function getRateLimitStats() {
  cache.cleanup();
  const info = cache.info();
  return {
    totalTrackedClients: info.size,
    activeClients: info.size,
    cacheInfo: info
  };
}

/* ------------------------------------------------------------------ */
/*  TestHarness (for testing private internals)                       */
/* ------------------------------------------------------------------ */

/**
 * Test harness for accessing internal classes and methods for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 *
 * @private
 */
class TestHarness {
  /**
   * Get access to internal functions for testing purposes.
   * WARNING: This method is for testing only and should never be used in production.
   *
   * @returns {{RateLimitCache: typeof RateLimitCache, fetchFromDynamo: Function, decrementInDynamo: Function, createInDynamo: Function, cache: RateLimitCache}} Object containing internal functions and classes
   * @private
   * @example
   * // In tests only — DO NOT use in production
   * const { TestHarness } = require('../utils/rate-limiter');
   * const { RateLimitCache, createInDynamo, cache } = TestHarness.getInternals();
   */
  static getInternals() {
    return {
      RateLimitCache,
      fetchFromDynamo,
      decrementInDynamo,
      createInDynamo,
      cache
    };
  }
}

module.exports = {
  checkRateLimit,
  createRateLimitResponse,
  getRateLimitStats,
  TestHarness
};
