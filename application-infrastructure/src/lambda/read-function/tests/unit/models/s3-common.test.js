/**
 * Unit Tests for Shared S3 Helpers (models/s3-common.js)
 *
 * Covers the enforced bucket access check (`atlantis-mcp:Allow` tag, fail closed),
 * the Tag cache (60 s non-production, 300 s production, configured buckets only),
 * the logging rules (Reason code once per fill, no tag values), and the namespace
 * ordering by `atlantis-mcp:IndexPriority`.
 *
 * Cases U1 to U16 and O1 to O9 follow design.md component 4.1 of the spec
 * 0-0-8-check-bucket-access-tag.
 *
 * The S3 client is mocked (AWS.s3.client.send); no AWS call is made. The mock
 * dispatches on the command class name, so GetBucketTagging and ListObjectsV2
 * replies are independent of the order of the calls.
 *
 * Initialization dependencies: none. Every test that fills the Tag cache is
 * followed by S3Common.TestHarness.resetTagCache() in afterEach.
 *
 * Requirements: 9.1, 9.2, 9.3, 9.4, 9.6, 10.3
 */

const mockS3Send = jest.fn();
jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      isProduction: jest.fn(() => false)
    },
    AWS: {
      s3: {
        client: {
          send: mockS3Send
        }
      }
    }
  }
}));

// Mock ErrorHandler so the logS3Error calls made by s3-common.js can be asserted
const mockLogS3Error = jest.fn();
jest.mock('../../../utils/error-handler', () => ({
  logS3Error: (...args) => mockLogS3Error(...args)
}));

// >! The configured bucket list is the same source the services read; only these buckets are cached
jest.mock('../../../config', () => ({
  Config: {
    settings: () => ({ s3: { buckets: ['allowed-bucket', 'other-bucket'] } })
  }
}));

// Import after mocking so the module picks up the mocked client, logger, and config
const { tools: { DebugAndLog } } = require('@63klabs/cache-data');
const S3Common = require('../../../models/s3-common');

const BUCKET = 'allowed-bucket';
const OTHER_BUCKET = 'other-bucket';
const NOT_CONFIGURED_BUCKET = 'not-configured-bucket';
const ALLOW_KEY = 'atlantis-mcp:Allow';
const PRIORITY_KEY = 'atlantis-mcp:IndexPriority';
const BASE_TIME_MS = 1_800_000_000_000;

// Per-test replies, keyed by bucket name
let tagReplies;
let listReplies;

/**
 * Build a TagSet array from a plain object.
 *
 * @param {Object<string,string>} tags - Tag keys and values
 * @returns {Array<{Key: string, Value: string}>} TagSet
 */
const tagSet = (tags) => Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));

/**
 * Build an error like the SDK throws.
 *
 * @param {string} name - Error name
 * @param {string} [message] - Error message
 * @returns {Error} Error with the given name
 */
const sdkError = (name, message = 'S3 error') => Object.assign(new Error(message), { name });

const setTags = (bucket, tags) => {
  tagReplies[bucket] = { response: { TagSet: tagSet(tags) } };
};
const setTagError = (bucket, error) => {
  tagReplies[bucket] = { error };
};
const setPrefixes = (bucket, prefixes) => {
  listReplies[bucket] = { response: { CommonPrefixes: prefixes.map(Prefix => ({ Prefix })) } };
};

/**
 * Get the commands sent to the mocked client, by command class name.
 *
 * @param {string} name - Command class name
 * @returns {Array<Object>} Commands of that class, in send order
 */
const sentCommands = (name) => mockS3Send.mock.calls
  .map(call => call[0])
  .filter(command => command.constructor.name === name);

/**
 * Get the message of every DebugAndLog.warn call that reports a denial.
 *
 * @returns {string[]} Deny messages
 */
const denyLines = () => DebugAndLog.warn.mock.calls
  .map(call => String(call[0]))
  .filter(message => message.includes('Bucket access tag check denied'));

describe('S3 Common Helpers (models/s3-common.js)', () => {
  beforeEach(() => {
    tagReplies = {};
    listReplies = {};

    mockS3Send.mockReset();
    mockLogS3Error.mockReset();
    DebugAndLog.debug.mockReset();
    DebugAndLog.info.mockReset();
    DebugAndLog.warn.mockReset();
    DebugAndLog.error.mockReset();
    DebugAndLog.isProduction.mockReset();
    DebugAndLog.isProduction.mockReturnValue(false);

    mockS3Send.mockImplementation(async (command) => {
      const bucket = command.input.Bucket;
      const name = command.constructor.name;
      if (name === 'GetBucketTaggingCommand') {
        const reply = tagReplies[bucket];
        if (reply && reply.error) {
          throw reply.error;
        }
        return reply ? reply.response : { TagSet: [] };
      }
      if (name === 'ListObjectsV2Command') {
        const reply = listReplies[bucket];
        if (reply && reply.error) {
          throw reply.error;
        }
        return reply ? reply.response : { CommonPrefixes: [] };
      }
      throw new Error(`Unexpected command ${name}`);
    });
  });

  afterEach(() => {
    S3Common.TestHarness.resetTagCache();
    jest.restoreAllMocks();
  });

  describe('checkBucketAccess()', () => {
    it('U1: allows a bucket whose Allow tag is true', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(true);
      expect(denyLines()).toEqual([]);
    });

    it('U2: allows an Allow tag value of " TRUE " (trimmed, any case)', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: ' TRUE ' });

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(true);
    });

    it('U3: denies an Allow tag value of false and logs reason tag-not-true', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'false' });

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      const lines = denyLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(BUCKET);
      expect(lines[0]).toContain('reason: tag-not-true');
    });

    it('U4: denies a tag set without the Allow tag and logs reason tag-missing', async () => {
      setTags(BUCKET, { isPublic: 'true' });

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      const lines = denyLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(BUCKET);
      expect(lines[0]).toContain('reason: tag-missing');
    });

    it('U5: denies a response with no TagSet and logs reason tag-missing', async () => {
      tagReplies[BUCKET] = { response: {} };

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      const lines = denyLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('reason: tag-missing');
    });

    it('U6: denies on NoSuchTagSet, logs once without a key, and caches the denial', async () => {
      setTagError(BUCKET, sdkError('NoSuchTagSet', 'The TagSet does not exist'));

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);

      expect(denyLines()[0]).toContain('reason: no-tag-set');
      expect(mockLogS3Error).toHaveBeenCalledTimes(1);
      const logged = mockLogS3Error.mock.calls[0][0];
      expect(logged.operation).toBe('GetBucketTagging');
      expect(logged.bucket).toBe(BUCKET);
      expect(Object.prototype.hasOwnProperty.call(logged, 'key')).toBe(false);

      // Second call within the TTL is served from the Tag cache
      mockS3Send.mockClear();
      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      expect(mockS3Send).not.toHaveBeenCalled();
    });

    it('U7: denies on AccessDenied, logs reason access-denied, and caches the denial', async () => {
      setTagError(BUCKET, sdkError('AccessDenied', 'Access Denied'));

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);

      expect(denyLines()[0]).toContain('reason: access-denied');
      expect(mockLogS3Error).toHaveBeenCalledTimes(1);

      mockS3Send.mockClear();
      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      expect(mockS3Send).not.toHaveBeenCalled();
    });

    it('U8: denies on a throttling error and does not cache it', async () => {
      setTagError(BUCKET, sdkError('SlowDown', 'Please reduce your request rate'));

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      expect(denyLines()[0]).toContain('reason: SlowDown');
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);

      // The error was not cached: the next call reads S3 again, and a recovered bucket is allowed
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });
      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(true);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(2);
    });

    it('U9: logs an unsafe error name as unknown-error', async () => {
      setTagError(BUCKET, sdkError('bad name\n', 'boom\u0000\u00e9'));

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);

      expect(denyLines()[0]).toContain('reason: unknown-error');
      expect(mockLogS3Error).toHaveBeenCalledTimes(1);
      const { error } = mockLogS3Error.mock.calls[0][0];
      expect(error.name).toBe('unknown-error');
      expect(error.code).toBe('unknown-error');
      // >! Non-printable and non-ASCII characters in the message are replaced before logging
      expect(error.message).toBe('boom??');
    });

    it('U10: serves a second call within the TTL from the Tag cache and logs the denial once', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'false' });

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);

      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);
      expect(denyLines()).toHaveLength(1);
    });

    it('U11: refreshes the Tag cache after 60 s when not production', async () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(BASE_TIME_MS);
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });

      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);

      nowSpy.mockReturnValue(BASE_TIME_MS + 59_999);
      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);

      nowSpy.mockReturnValue(BASE_TIME_MS + 60_001);
      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(2);
    });

    it('U12: refreshes the Tag cache after 300 s on production', async () => {
      DebugAndLog.isProduction.mockReturnValue(true);
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(BASE_TIME_MS);
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });

      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);

      nowSpy.mockReturnValue(BASE_TIME_MS + 60_001);
      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);

      nowSpy.mockReturnValue(BASE_TIME_MS + 300_001);
      await S3Common.checkBucketAccess(BUCKET);
      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(2);
    });

    it('U13: does not cache a bucket that is not in the configured list', async () => {
      setTags(NOT_CONFIGURED_BUCKET, { [ALLOW_KEY]: 'true' });

      await expect(S3Common.checkBucketAccess(NOT_CONFIGURED_BUCKET)).resolves.toBe(true);
      await expect(S3Common.checkBucketAccess(NOT_CONFIGURED_BUCKET)).resolves.toBe(true);

      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(2);
      expect(S3Common.TestHarness.getInternals().tagCache.size).toBe(0);
    });

    it('U14: denies without throwing when getBucketAccessTags rejects', async () => {
      jest.spyOn(S3Common, 'getBucketAccessTags').mockRejectedValue(new Error('spy failure'));

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(false);
    });

    it('U15: never logs a tag value', async () => {
      setTags(BUCKET, {
        isPublic: 'secret-value',
        [ALLOW_KEY]: 'false',
        [PRIORITY_KEY]: 'ns-a'
      });
      setPrefixes(BUCKET, ['zeta/']);

      await S3Common.checkBucketAccess(BUCKET);
      await S3Common.getIndexedNamespaces(BUCKET);

      const logged = JSON.stringify([
        DebugAndLog.debug.mock.calls,
        DebugAndLog.info.mock.calls,
        DebugAndLog.warn.mock.calls,
        DebugAndLog.error.mock.calls,
        mockLogS3Error.mock.calls
      ]);
      expect(logged).not.toContain('secret-value');
      expect(logged).not.toContain('ns-a');
    });

    it('U16: reads the tags once for the access check and the namespace discovery', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'b' });
      setPrefixes(BUCKET, ['a/', 'b/']);

      await expect(S3Common.checkBucketAccess(BUCKET)).resolves.toBe(true);
      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['b', 'a']);

      expect(sentCommands('GetBucketTaggingCommand')).toHaveLength(1);
      expect(sentCommands('ListObjectsV2Command')).toHaveLength(1);
    });
  });

  describe('getIndexedNamespaces()', () => {
    beforeEach(() => {
      setPrefixes(BUCKET, ['a/', 'b/', 'c/']);
    });

    it('O1: puts the namespaces listed in IndexPriority first', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'c,a' });

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['c', 'a', 'b']);
    });

    it('O2: handles a single namespace in IndexPriority', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'b' });

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['b', 'a', 'c']);
    });

    it('O3: keeps the priority order of the tag', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'c,b,a' });

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['c', 'b', 'a']);
    });

    it('O4: ignores a listed namespace that was not discovered', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'zz,b' });

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['b', 'a', 'c']);
    });

    it('O5: keeps the S3 order when the IndexPriority tag is missing', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['a', 'b', 'c']);
    });

    it('O6: drops malformed and duplicate IndexPriority entries', () => {
      const value = ' b , ,B,-x,a..b,b,' + 'x'.repeat(64) + ',c';

      expect(S3Common.parseIndexPriority(value)).toEqual(['b', 'c']);
    });

    it('O7: orders each bucket by its own IndexPriority tag', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'c' });
      setTags(OTHER_BUCKET, { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'b' });
      setPrefixes(OTHER_BUCKET, ['a/', 'b/', 'c/']);

      await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['c', 'a', 'b']);
      await expect(S3Common.getIndexedNamespaces(OTHER_BUCKET)).resolves.toEqual(['b', 'a', 'c']);
    });

    it('O8: returns an empty array and logs via logS3Error when the listing fails', async () => {
      setTags(BUCKET, { [ALLOW_KEY]: 'true' });
      const listError = new Error('Access Denied');
      listReplies[BUCKET] = { error: listError };

      const result = await S3Common.getIndexedNamespaces(BUCKET);

      expect(result).toEqual([]);
      expect(mockLogS3Error).toHaveBeenCalledTimes(1);
      expect(mockLogS3Error).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'ListObjectsV2',
          bucket: BUCKET,
          error: listError
        })
      );
    });

    describe('O9: discovery of root prefixes', () => {
      it('maps CommonPrefixes entries to trimmed namespace strings', async () => {
        setPrefixes(BUCKET, ['atlantis/', 'finance/', 'devops/']);

        await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['atlantis', 'finance', 'devops']);
      });

      it('filters out empty-string namespace entries', async () => {
        setPrefixes(BUCKET, ['/', 'atlantis/']);

        await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['atlantis']);
      });

      it('returns an empty array when the bucket has no namespaces', async () => {
        setPrefixes(BUCKET, []);

        await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual([]);
      });

      it('lists the root with a delimiter and a limit of 100', async () => {
        await S3Common.getIndexedNamespaces(BUCKET);

        const [command] = sentCommands('ListObjectsV2Command');
        expect(command.input).toEqual({ Bucket: BUCKET, Delimiter: '/', MaxKeys: 100 });
      });

      it('keeps the S3 order and does not fail when the tag read is denied', async () => {
        setTagError(BUCKET, sdkError('AccessDenied'));

        await expect(S3Common.getIndexedNamespaces(BUCKET)).resolves.toEqual(['a', 'b', 'c']);
      });
    });
  });
});
