/**
 * Shared S3 helpers for the S3-backed Data Access Objects.
 *
 * Bucket access: a configured bucket is served only while its tag
 * `atlantis-mcp:Allow` equals `true` (trimmed, any case). The tag set is read
 * with GetBucketTagging and cached per container (300 s on production,
 * 60 s otherwise). Every error denies the bucket (fail closed).
 *
 * Namespace order: `getIndexedNamespaces` discovers root prefixes and orders
 * them by the bucket's optional `atlantis-mcp:IndexPriority` tag. The tag
 * orders namespaces; it filters nothing.
 *
 * The template, starter, and agent-asset DAOs call these helpers through the
 * exported object (`S3Common.checkBucketAccess(bucket)`), so one Jest spy on
 * `S3Common.getBucketAccessTags` covers all three.
 *
 * @module models/s3-common
 */

const { GetBucketTaggingCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { tools: { DebugAndLog, AWS } } = require('@63klabs/cache-data');
const ErrorHandler = require('../utils/error-handler');

const ACCESS_TAG_PREFIX = 'atlantis-mcp:';
const ALLOW_TAG_KEY = 'atlantis-mcp:Allow';
const PRIORITY_TAG_KEY = 'atlantis-mcp:IndexPriority';
const TAG_TTL_PROD_MS = 300 * 1000;
const TAG_TTL_NON_PROD_MS = 60 * 1000;
// >! Same rule as utils/schema-validator.js for the namespace input
const NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const NAMESPACE_MAX_LENGTH = 63;
// >! An SDK error name is logged only if it matches; anything else is logged as unknown-error
const ERROR_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const REASON = Object.freeze({
  TAG_MISSING: 'tag-missing',
  TAG_NOT_TRUE: 'tag-not-true',
  NO_TAG_SET: 'no-tag-set',
  ACCESS_DENIED: 'access-denied',
  UNKNOWN_ERROR: 'unknown-error'
});
// >! Denials from S3 errors that are cached; all other errors deny for one request only
const CACHED_ERROR_REASONS = new Set([REASON.NO_TAG_SET, REASON.ACCESS_DENIED]);

/** @type {Map<string, {result: (Object<string,string>|string), expiresAt: number}>} */
const tagCache = new Map();

/**
 * Get the Tag cache lifetime for the current environment.
 * Read at each cache fill so tests can switch it with a spy.
 *
 * @private
 * @returns {number} Lifetime in milliseconds (300 000 on production, 60 000 otherwise)
 */
function getTagTtlMs() {
  try {
    return DebugAndLog.isProduction() ? TAG_TTL_PROD_MS : TAG_TTL_NON_PROD_MS;
  } catch {
    // >! Fall back to the shorter lifetime so a change of the tag takes effect sooner
    return TAG_TTL_NON_PROD_MS;
  }
}

/**
 * Get the configured bucket list, the same list the services read.
 *
 * @private
 * @returns {string[]} Configured bucket names, or an empty array if unavailable
 */
function getConfiguredBuckets() {
  try {
    // >! Required lazily: config/settings.js builds CachedSsmParameter objects at load, and
    // >! the DAO test files mock cache-data without them. Only the Tag cache fill needs the list,
    // >! and only configured buckets are cached, so the cache cannot grow past that list.
    const { Config } = require('../config');
    const buckets = Config.settings()?.s3?.buckets;
    return Array.isArray(buckets) ? buckets : [];
  } catch {
    return [];
  }
}

/**
 * Copy the Access tags (keys starting with `atlantis-mcp:`) of a TagSet into a frozen map.
 *
 * @private
 * @param {*} tagSet - TagSet array from GetBucketTagging
 * @returns {Object<string,string>} Frozen map of Access tag keys to values; empty if tagSet is not an array
 */
function toAccessTags(tagSet) {
  const tags = {};
  if (Array.isArray(tagSet)) {
    for (const tag of tagSet) {
      if (tag && typeof tag.Key === 'string' && typeof tag.Value === 'string' && tag.Key.startsWith(ACCESS_TAG_PREFIX)) {
        tags[tag.Key] = tag.Value;
      }
    }
  }
  // >! Frozen so a caller cannot change a cached map
  return Object.freeze(tags);
}

/**
 * Map an S3 error to a Reason code.
 *
 * @private
 * @param {*} error - Error thrown by the S3 client
 * @returns {string} Reason code, a safe error name, or `unknown-error`
 */
function reasonForError(error) {
  const name = error && error.name;
  if (name === 'NoSuchTagSet') {
    return REASON.NO_TAG_SET;
  }
  if (name === 'AccessDenied') {
    return REASON.ACCESS_DENIED;
  }
  if (typeof name === 'string' && ERROR_NAME_PATTERN.test(name)) {
    return name;
  }
  return REASON.UNKNOWN_ERROR;
}

/**
 * Get the Reason code for a tag read result.
 *
 * @private
 * @param {Object<string,string>|string} result - Result of getBucketAccessTags
 * @returns {string|null} Reason code, or null when access is allowed
 */
function getDenialReason(result) {
  if (typeof result === 'string') {
    return result;
  }
  if (isAccessAllowed(result)) {
    return null;
  }
  if (result !== null && typeof result === 'object' && typeof result[ALLOW_TAG_KEY] === 'string') {
    return REASON.TAG_NOT_TRUE;
  }
  return REASON.TAG_MISSING;
}

/**
 * Build a sanitized error object for logging. The raw SDK name never reaches the log.
 *
 * @private
 * @param {string} reason - Reason code
 * @param {*} error - Error thrown by the S3 client
 * @returns {{name: string, code: string, message: string}} Loggable error
 */
function toLoggableError(reason, error) {
  // >! Keep printable ASCII only and cut to 200 characters before logging
  const message = String(error?.message ?? '').replace(/[^\x20-\x7E]/g, '?').slice(0, 200);
  return { name: reason, code: reason, message };
}

/**
 * Get the Access tags of a bucket (keys starting with `atlantis-mcp:`), or a Reason code when
 * S3 returns an error. Uses the Tag cache. A denial is logged with its Reason code once, when
 * the tag set is read from S3. Never throws.
 *
 * @param {string} bucket - S3 bucket name
 * @returns {Promise<Object<string,string>|string>} Frozen map of Access tags, or a Reason code string
 * @example
 * const tags = await S3Common.getBucketAccessTags('my-bucket');
 * if (typeof tags === 'string') {
 *   // tags is a Reason code such as 'access-denied'
 * }
 */
async function getBucketAccessTags(bucket) {
  const now = Date.now();
  const cached = tagCache.get(bucket);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }
  tagCache.delete(bucket);

  let result;
  let isCacheable;
  try {
    const response = await AWS.s3.client.send(new GetBucketTaggingCommand({ Bucket: bucket }));
    // >! A response without a TagSet array is treated as no Allow tag (fail closed)
    result = toAccessTags(response ? response.TagSet : undefined);
    isCacheable = true;
  } catch (error) {
    result = reasonForError(error);
    isCacheable = CACHED_ERROR_REASONS.has(result);
    // >! Log the operation and a sanitized error; the error name is replaced by the Reason code
    ErrorHandler.logS3Error({ operation: 'GetBucketTagging', bucket, error: toLoggableError(result, error) });
  }

  const reason = getDenialReason(result);
  if (reason !== null) {
    // >! Logged once per Tag cache fill. Only the bucket name and the Reason code; no tag values
    DebugAndLog.warn(`Bucket access tag check denied ${bucket} (reason: ${reason})`);
  }
  // >! Only configured buckets are cached, so the cache cannot grow past the configured list
  if (isCacheable && getConfiguredBuckets().includes(bucket)) {
    tagCache.set(bucket, { result, expiresAt: now + getTagTtlMs() });
  }
  return result;
}

/**
 * Decide whether a tag read result allows access. Pure.
 * Only a string `atlantis-mcp:Allow` value that, trimmed and lower-cased, equals `true` allows.
 *
 * @param {*} tags - Result of getBucketAccessTags (a tag map or a Reason code)
 * @returns {boolean} True only when the Allow tag is `true`
 * @example
 * S3Common.isAccessAllowed({ 'atlantis-mcp:Allow': ' TRUE ' }); // true
 * S3Common.isAccessAllowed({ 'atlantis-mcp:Allow': 'yes' });    // false
 * S3Common.isAccessAllowed('access-denied');                    // false
 */
function isAccessAllowed(tags) {
  if (tags === null || typeof tags !== 'object') {
    return false;
  }
  const value = tags[ALLOW_TAG_KEY];
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

/**
 * Check whether a bucket has the `atlantis-mcp:Allow=true` tag. Fail closed: every error,
 * a missing tag, or any other value denies. Never throws.
 *
 * @param {string} bucket - S3 bucket name
 * @returns {Promise<boolean>} True if the bucket may be served
 * @example
 * const isAllowed = await S3Common.checkBucketAccess('my-bucket');
 * if (!isAllowed) {
 *   // brown-out: skip this bucket and continue with the remaining sources
 * }
 */
async function checkBucketAccess(bucket) {
  try {
    // >! Called through the exported object so one test spy covers every DAO
    return isAccessAllowed(await S3Common.getBucketAccessTags(bucket));
  } catch {
    // >! Any failure denies the bucket
    return false;
  }
}

/**
 * Parse the value of the `atlantis-mcp:IndexPriority` tag into a list of namespaces. Pure.
 * Drops empty entries, entries that are not valid namespaces (lowercase letters, digits, hyphen,
 * up to 63 characters), and repeated entries (the first occurrence stays).
 *
 * @param {*} value - Tag value; a non-string gives an empty list
 * @returns {string[]} Namespaces in priority order
 * @example
 * S3Common.parseIndexPriority('beta, alpha,,alpha'); // ['beta', 'alpha']
 */
function parseIndexPriority(value) {
  if (typeof value !== 'string') {
    return [];
  }
  const seen = new Set();
  const namespaces = [];
  for (const part of value.split(',')) {
    const ns = part.trim();
    if (ns.length === 0 || ns.length > NAMESPACE_MAX_LENGTH || !NAMESPACE_PATTERN.test(ns) || seen.has(ns)) {
      continue;
    }
    seen.add(ns);
    namespaces.push(ns);
  }
  return namespaces;
}

/**
 * Order discovered namespaces by priority. Pure. The result is always a permutation of
 * `discovered`: listed names come first in priority order, the rest follow in their discovered
 * order, and names in `priority` that were not discovered are ignored.
 *
 * @param {string[]} discovered - Namespaces in S3 order
 * @param {string[]} priority - Namespaces in priority order
 * @returns {string[]} New array with the namespaces of `discovered`, ordered
 * @example
 * S3Common.orderNamespaces(['a', 'b', 'c'], ['c', 'a']); // ['c', 'a', 'b']
 */
function orderNamespaces(discovered, priority) {
  const list = Array.isArray(discovered) ? discovered : [];
  const ranks = new Map();
  (Array.isArray(priority) ? priority : []).forEach(ns => {
    if (!ranks.has(ns)) {
      // >! Rank by first occurrence among distinct names, so a duplicate in priority
      // >! cannot push a listed name behind the unlisted ones
      ranks.set(ns, ranks.size);
    }
  });
  const unranked = ranks.size;
  return list
    .map((ns, index) => ({ ns, index, rank: ranks.has(ns) ? ranks.get(ns) : unranked }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map(entry => entry.ns);
}

/**
 * Discover the indexed namespaces (root-level prefixes) of a bucket, ordered by the bucket's
 * `atlantis-mcp:IndexPriority` tag. The tag orders; it filters nothing. A failed tag read only
 * loses the ordering. A failed listing returns an empty array.
 *
 * @param {string} bucket - S3 bucket name
 * @returns {Promise<string[]>} Namespace names, ordered by priority, then by S3 order
 * @example
 * const namespaces = await S3Common.getIndexedNamespaces('my-bucket');
 * // => ['atlantis'] (or ordered by the IndexPriority tag)
 */
async function getIndexedNamespaces(bucket) {
  let priority = [];
  try {
    // >! Called through the exported object; after the access check this is a Tag cache hit
    const result = await S3Common.getBucketAccessTags(bucket);
    if (result !== null && typeof result === 'object') {
      priority = parseIndexPriority(result[PRIORITY_TAG_KEY]);
    }
  } catch {
    // >! A failed tag read never fails discovery; it only loses ordering
    priority = [];
  }
  try {
    const response = await AWS.s3.client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Delimiter: '/',
      MaxKeys: 100
    }));
    const discovered = (response.CommonPrefixes || [])
      .map(prefix => prefix.Prefix.replace(/\/$/, ''))
      .filter(ns => ns.length > 0);
    DebugAndLog.debug(`Discovered namespaces in ${bucket}: ${discovered.join(', ')}`);
    return orderNamespaces(discovered, priority);
  } catch (error) {
    // >! Log S3 operation failures with bucket name and error details
    ErrorHandler.logS3Error({
      operation: 'ListObjectsV2',
      bucket,
      error
    });
    return [];
  }
}

/**
 * Test harness for the Tag cache and private helpers.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 *
 * @private
 */
class TestHarness {
  /**
   * Get internal helpers and constants.
   * WARNING: This method is for testing only and should never be used in production.
   *
   * @private
   * @returns {{tagCache: Map, REASON: Object, TAG_TTL_PROD_MS: number, TAG_TTL_NON_PROD_MS: number,
   *   getDenialReason: Function, reasonForError: Function, toAccessTags: Function}} Internals
   * @example
   * // In tests only - DO NOT use in production
   * const { REASON } = S3Common.TestHarness.getInternals();
   */
  static getInternals() {
    return {
      tagCache,
      REASON,
      TAG_TTL_PROD_MS,
      TAG_TTL_NON_PROD_MS,
      getDenialReason,
      reasonForError,
      toAccessTags
    };
  }

  /**
   * Empty the Tag cache.
   * WARNING: This method is for testing only and should never be used in production.
   *
   * @private
   * @returns {void}
   * @example
   * // In tests only - DO NOT use in production
   * afterEach(() => S3Common.TestHarness.resetTagCache());
   */
  static resetTagCache() {
    tagCache.clear();
  }
}

const S3Common = {
  getBucketAccessTags,
  isAccessAllowed,
  checkBucketAccess,
  parseIndexPriority,
  orderNamespaces,
  getIndexedNamespaces,
  TestHarness
};

module.exports = S3Common;
