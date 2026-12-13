/**
 * Brown-out through the real cache-data (Templates.list)
 *
 * Drives `Services.Templates.list({})` with the REAL `Cache.init`, `CacheableDataAccess`,
 * `ApiRequest`, `services/templates.js`, `models/s3-templates.js`, and `models/s3-common.js`.
 * Only the storage and the S3 client are replaced:
 * - `AWS.dynamo` (getter of cache-data's `tools.AWS`) is an in-memory Map keyed by `id_hash`.
 *   cache-data calls `AWS.dynamo.get({ TableName, Key: { id_hash } })` and `AWS.dynamo.put({ Item })`.
 * - `AWS.s3` (getter) carries `client.send` for the DAO calls (`GetBucketTaggingCommand`,
 *   `ListObjectsV2Command`) and `get` / `put` for cache-data's S3 storage (used only for bodies
 *   over 10 KB; the bodies here are small).
 * - `config` is mocked so the test controls the bucket list and gets a copy of the real
 *   `templates-list` cache profile from `config/connections.js`.
 * Time is controlled with fake timers that fake `Date` only.
 *
 * The assertions state what the code does TODAY (Requirement 12.2). They are not a statement of
 * what the code should do. When one of them fails after a change to the service or to
 * cache-data, the documented known limits (README.md, s3-bucket-tagging.md) and the spin-off
 * issue S5 need review.
 *
 * Observed behavior (task 5.2):
 * - BR1: one allowed bucket and one denied bucket, no prior cache entry. The service reports the
 *   skipped bucket as an error, so cache-data treats the fetch as failed. The caller receives
 *   `null`, not the allowed bucket's items with `partialData: true`. cache-data stores a
 *   status-500 entry with a `null` body that expires one profile lifetime (3600 s) ahead.
 * - BR2: prior cache entry, then one bucket loses its Allow tag. The caller receives the first
 *   call's exact result, including the untagged bucket's template and `partialData: false`.
 *   The stored entry keeps its body and its expiry moves to now + 3600 s.
 * - BR3: every bucket denied, no prior cache entry. The caller receives `null`; the stored entry
 *   is the same status-500 entry as BR1.
 *
 * Initialization dependencies: `Cache.init` runs once in `beforeAll` (cache-data allows one
 * init per module registry; Jest gives each test file its own registry).
 * No process is spawned and no AWS call is made.
 *
 * Requirements: 12.1, 12.2
 */

// >! Pin the application environment to production before any module reads it. The assertions
// >! below use the production profile lifetime (3600 s); `config/connections.js` picks 60 s when
// >! the build sets DEPLOY_ENVIRONMENT=TEST (the CodeBuild project of the `test` pipeline).
// >! `CACHE_DATA_ENV` is the first variable cache-data checks, so it wins over DEPLOY_ENVIRONMENT.
process.env.CACHE_DATA_ENV = 'PROD';

const { GetBucketTaggingCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');

// >! Only variables prefixed `mock` may be used inside the jest.mock factory
const mockState = { buckets: [] };
jest.mock('../../../config', () => ({
  Config: {
    settings: () => ({ s3: { buckets: mockState.buckets, templatePrefix: 'templates/v2' } }),
    getConnCacheProfile: (connectionName, profileName) => {
      // >! Fresh copy per call: the service writes conn.host and conn.parameters
      const connections = jest.requireActual('../../../config/connections');
      const connection = connections.find(c => c.name === connectionName);
      const cacheProfile = connection.cache.find(p => p.profile === profileName);
      const { cache: _cache, ...conn } = connection;
      return {
        conn: JSON.parse(JSON.stringify(conn)),
        cacheProfile: JSON.parse(JSON.stringify(cacheProfile))
      };
    }
  }
}));

const { cache: { Cache }, tools: { AWS } } = require('@63klabs/cache-data');
const S3Common = require('../../../models/s3-common');
const Templates = require('../../../services/templates');

const FIXED_NOW = new Date('2026-01-15T12:00:00.000Z');
const FIXED_NOW_SEC = FIXED_NOW.getTime() / 1000;
const ONE_HOUR_SEC = 3600;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
// >! Fake Date only; promises, timers, and process.nextTick keep running for real
const FAKE_DATE_ONLY = {
  doNotFake: [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
    'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
    'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'
  ]
};

/** In-memory stand-ins for the storage and the buckets. Reset before each test. */
let dynamoStore;
let dynamoPutCount;
let s3CachePutCount;
let tagReadCount;
let tagSets;
let bucketTemplates;

let dynamoSpy;
let s3Spy;

/**
 * Return the items held by the in-memory DynamoDB mock.
 *
 * @returns {Object[]} Stored cache items, each with `expires` and `data`
 */
function storedItems() {
  return Array.from(dynamoStore.values());
}

/**
 * Parse the body of a stored cache item.
 *
 * @param {Object} item - Stored cache item
 * @returns {*} Parsed JSON body
 */
function parsedBody(item) {
  return JSON.parse(item.data.body);
}

/**
 * Handle the S3 client calls the DAO and S3Common make.
 *
 * @param {Object} command - AWS SDK command
 * @returns {Promise<Object>} Mock S3 reply
 */
async function s3ClientSend(command) {
  const input = command.input || {};
  if (command instanceof GetBucketTaggingCommand) {
    tagReadCount += 1;
    const tags = tagSets.get(input.Bucket);
    if (!tags) {
      const error = new Error('The TagSet does not exist');
      error.name = 'NoSuchTagSet';
      throw error;
    }
    return { TagSet: tags };
  }
  if (command instanceof ListObjectsV2Command) {
    if (input.Delimiter) {
      return { CommonPrefixes: [{ Prefix: 'atlantis/' }] };
    }
    const names = bucketTemplates.get(input.Bucket) || [];
    return {
      Contents: names.map(name => ({
        Key: `atlantis/templates/v2/storage/${name}.yml`,
        LastModified: new Date('2026-01-01T00:00:00.000Z'),
        Size: 100
      }))
    };
  }
  throw new Error(`Unexpected S3 command ${command?.constructor?.name}`);
}

/**
 * Tag a bucket as allowed and give it templates.
 *
 * @param {string} bucket - Bucket name
 * @param {string[]} templateNames - Template names the bucket holds
 * @returns {void}
 */
function setAllowedBucket(bucket, templateNames) {
  tagSets.set(bucket, [{ Key: 'atlantis-mcp:Allow', Value: 'true' }]);
  bucketTemplates.set(bucket, templateNames);
}

/**
 * Give a bucket templates but no tags (GetBucketTagging answers NoSuchTagSet).
 *
 * @param {string} bucket - Bucket name
 * @param {string[]} templateNames - Template names the bucket holds
 * @returns {void}
 */
function setUntaggedBucket(bucket, templateNames) {
  tagSets.delete(bucket);
  bucketTemplates.set(bucket, templateNames);
}

describe('Templates.list brown-out through the real cache-data', () => {
  beforeAll(() => {
    // >! Real Cache.init; the key is a fixed test value, not a secret
    Cache.init({
      dynamoDbTable: 'test-cache-table',
      s3Bucket: 'test-cache-bucket',
      secureDataKey: Buffer.from('ab'.repeat(32), 'hex'),
      idHashAlgorithm: 'sha256'
    });
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: FIXED_NOW, ...FAKE_DATE_ONLY });
    dynamoStore = new Map();
    dynamoPutCount = 0;
    s3CachePutCount = 0;
    tagReadCount = 0;
    tagSets = new Map();
    bucketTemplates = new Map();
    S3Common.TestHarness.resetTagCache();

    const dynamoMock = {
      client: {},
      get: async (params) => {
        const item = dynamoStore.get(params.Key.id_hash);
        return item ? { Item: JSON.parse(JSON.stringify(item)) } : {};
      },
      put: async (params) => {
        dynamoPutCount += 1;
        dynamoStore.set(params.Item.id_hash, JSON.parse(JSON.stringify(params.Item)));
        return {};
      },
      scan: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      sdk: {}
    };
    const s3Mock = {
      client: { send: s3ClientSend },
      get: jest.fn(async () => {
        throw new Error('Cache S3 read is not expected for small bodies');
      }),
      put: async () => {
        s3CachePutCount += 1;
        return {};
      },
      sdk: {}
    };
    // >! The getters return a new object per access; spy on the getter, not on the returned object
    dynamoSpy = jest.spyOn(AWS, 'dynamo', 'get').mockImplementation(() => dynamoMock);
    s3Spy = jest.spyOn(AWS, 's3', 'get').mockImplementation(() => s3Mock);
  });

  afterEach(() => {
    dynamoSpy.mockRestore();
    s3Spy.mockRestore();
    S3Common.TestHarness.resetTagCache();
    jest.useRealTimers();
  });

  it('BR1: one allowed and one denied bucket, no prior cache entry, returns null and stores a 500 entry', async () => {
    const allowed = 'br1-allowed-bucket';
    const denied = 'br1-denied-bucket';
    mockState.buckets = [allowed, denied];
    setAllowedBucket(allowed, ['template-br1-allowed']);
    setUntaggedBucket(denied, ['template-br1-denied']);

    const result = await Templates.list({});

    // The caller does NOT receive the allowed bucket's items with partialData: true (C17)
    expect(result).toBeNull();

    // Both buckets were checked: the fetch ran and the denied bucket was skipped
    expect(tagReadCount).toBe(2);

    // cache-data stored one status-500 entry with a null body, expiring one hour ahead
    expect(dynamoPutCount).toBe(1);
    expect(s3CachePutCount).toBe(0);
    const items = storedItems();
    expect(items).toHaveLength(1);
    expect(items[0].data.statusCode).toBe(500);
    expect(parsedBody(items[0])).toBeNull();
    expect(items[0].expires).toBe(FIXED_NOW_SEC + ONE_HOUR_SEC);
  });

  it('BR2: prior cache entry, then one bucket loses its Allow tag, returns the first result and extends the entry by 1 hour', async () => {
    const stays = 'br2-stays-bucket';
    const loses = 'br2-loses-bucket';
    mockState.buckets = [stays, loses];
    setAllowedBucket(stays, ['template-br2-stays']);
    setAllowedBucket(loses, ['template-br2-loses']);

    const first = await Templates.list({});

    expect(first.partialData).toBe(false);
    expect(first.templates.map(t => t.name)).toEqual(['template-br2-stays', 'template-br2-loses']);
    const itemsAfterFirst = storedItems();
    expect(itemsAfterFirst).toHaveLength(1);
    expect(itemsAfterFirst[0].data.statusCode).toBe(200);
    expect(itemsAfterFirst[0].expires).toBe(FIXED_NOW_SEC + ONE_HOUR_SEC);
    const bodyAfterFirst = itemsAfterFirst[0].data.body;

    // >! Move past the profile lifetime and the Tag cache lifetime, then remove the tag
    jest.setSystemTime(new Date(FIXED_NOW.getTime() + TWO_HOURS_MS));
    S3Common.TestHarness.resetTagCache();
    tagSets.delete(loses);
    const putCountBeforeSecond = dynamoPutCount;
    const tagReadsBeforeSecond = tagReadCount;

    const second = await Templates.list({});

    // The refresh ran: both tags were read again and the untagged bucket was denied
    expect(tagReadCount - tagReadsBeforeSecond).toBe(2);

    // The caller receives the first call's exact result, including the untagged bucket's
    // template, with partialData false (C20): not the allowed bucket's items with partialData: true
    expect(second).toEqual(first);
    expect(second.partialData).toBe(false);
    expect(second.templates.map(t => t.name)).toContain('template-br2-loses');

    // The stored entry keeps its body and its expiry moves to now + 1 hour (7200 s later than before)
    expect(dynamoPutCount - putCountBeforeSecond).toBe(1);
    const itemsAfterSecond = storedItems();
    expect(itemsAfterSecond).toHaveLength(1);
    expect(itemsAfterSecond[0].data.body).toBe(bodyAfterFirst);
    expect(itemsAfterSecond[0].data.statusCode).toBe(200);
    expect(itemsAfterSecond[0].expires).toBe(FIXED_NOW_SEC + (TWO_HOURS_MS / 1000) + ONE_HOUR_SEC);
    expect(s3CachePutCount).toBe(0);
  });

  it('BR3: every bucket denied, no prior cache entry, returns null and stores a 500 entry', async () => {
    const first = 'br3-denied-one';
    const second = 'br3-denied-two';
    mockState.buckets = [first, second];
    setUntaggedBucket(first, ['template-br3-one']);
    setUntaggedBucket(second, ['template-br3-two']);

    const result = await Templates.list({});

    expect(result).toBeNull();
    expect(tagReadCount).toBe(2);

    expect(dynamoPutCount).toBe(1);
    expect(s3CachePutCount).toBe(0);
    const items = storedItems();
    expect(items).toHaveLength(1);
    expect(items[0].data.statusCode).toBe(500);
    expect(parsedBody(items[0])).toBeNull();
    expect(items[0].expires).toBe(FIXED_NOW_SEC + ONE_HOUR_SEC);
  });
});
