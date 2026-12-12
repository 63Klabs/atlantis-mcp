/**
 * Unit Tests for the error branches of S3Templates.list (brown-out support)
 *
 * Validates: the real `S3Templates.list` keeps the templates of the buckets that answer, and
 * reports a failing bucket or namespace through `partialData: true` and an `errors` entry with
 * `source` and `sourceType: 's3'`. Replaces the skipped integration test `multi-source-integration`
 * 15.2.1 "should handle partial failures with brown-out support"
 * (0-0-8-prune-tests-and-ensure-automation, OD6).
 *
 * Mocked at the boundary only: the S3 client that `@63klabs/cache-data` exposes as
 * `AWS.s3.client`, answered per command (bucket and prefix), and the logger. `S3Templates` and
 * `ErrorHandler` are the real modules.
 *
 * Inputs: bucket lists with one or more failing `ListObjectsV2` calls.
 *
 * Not asserted here: a failure while discovering namespaces (`getIndexedNamespaces`) is logged
 * and returns an empty list, so `list` skips that bucket without an `errors` entry.
 * `s3-templates-dao.test.js` "should support brown-out when bucket fails" covers the empty case.
 */
const mockS3Send = jest.fn();

jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn()
    },
    AWS: {
      s3: {
        client: {
          send: (...args) => mockS3Send(...args)
        }
      }
    }
  }
}));

const S3Templates = require('../../../models/s3-templates');
const S3Common = require('../../../models/s3-common');

const TEMPLATE_KEY = (name) => `atlantis/templates/v2/storage/${name}.yml`;

/**
 * Answer S3 commands per bucket. A bucket in `failingBuckets` rejects the template listing
 * (a prefix listing, no Delimiter) with an AccessDenied-style error. Every other bucket
 * answers namespace discovery with the `atlantis/` prefix and lists one template named after it.
 *
 * @param {Array<string>} failingBuckets - Buckets whose template listing rejects
 */
function answerS3(failingBuckets) {
  mockS3Send.mockImplementation(async (command) => {
    const { Bucket, Prefix, Delimiter } = command.input;
    if (Delimiter === '/') {
      return { CommonPrefixes: [{ Prefix: 'atlantis/' }] };
    }
    if (failingBuckets.includes(Bucket)) {
      const error = new Error(`Access Denied for ${Bucket}`);
      error.name = 'AccessDenied';
      throw error;
    }
    return {
      Contents: [
        { Key: TEMPLATE_KEY(`template-${Bucket}`), LastModified: new Date('2024-01-01'), Size: 1024 }
      ],
      Prefix
    };
  });
}

describe('S3Templates.list brown-out error branches', () => {
  // >! The bucket tag read is replaced so the existing S3 reply order stays unchanged;
  // >! every bucket is allowed and has no IndexPriority tag.
  beforeEach(() => {
    jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    mockS3Send.mockReset();
  });

  it('returns the templates of the buckets that answer and reports the failing bucket', async () => {
    answerS3(['bucket-2']);

    const result = await S3Templates.list({
      host: ['bucket-1', 'bucket-2', 'bucket-3'],
      path: 'templates/v2',
      parameters: {}
    }, {});

    expect(result.templates.map((template) => template.name)).toEqual(['template-bucket-1', 'template-bucket-3']);
    expect(result.partialData).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      source: 'bucket-2/atlantis',
      sourceType: 's3',
      error: 'Access Denied for bucket-2'
    });
    expect(Number.isNaN(Date.parse(result.errors[0].timestamp))).toBe(false);
  });

  it('reports the failing bucket when the caller passes a namespace and skips discovery', async () => {
    answerS3(['bucket-1']);

    const result = await S3Templates.list({
      host: ['bucket-1', 'bucket-2'],
      path: 'templates/v2',
      parameters: { namespace: 'atlantis' }
    }, {});

    // No namespace discovery call (Delimiter) is made when the namespace is given
    expect(mockS3Send.mock.calls.every(([command]) => command.input.Delimiter === undefined)).toBe(true);
    expect(result.templates.map((template) => template.bucket)).toEqual(['bucket-2']);
    expect(result.partialData).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ source: 'bucket-1/atlantis', sourceType: 's3' });
  });

  it('returns no templates and one error per bucket, in priority order, when every bucket fails', async () => {
    answerS3(['bucket-1', 'bucket-2', 'bucket-3']);

    const result = await S3Templates.list({
      host: ['bucket-1', 'bucket-2', 'bucket-3'],
      path: 'templates/v2',
      parameters: {}
    }, {});

    expect(result.templates).toEqual([]);
    expect(result.partialData).toBe(true);
    expect(result.errors.map((entry) => entry.source)).toEqual([
      'bucket-1/atlantis',
      'bucket-2/atlantis',
      'bucket-3/atlantis'
    ]);
  });

  it('reports no errors and partialData false when every bucket answers', async () => {
    answerS3([]);

    const result = await S3Templates.list({
      host: ['bucket-1', 'bucket-2'],
      path: 'templates/v2',
      parameters: {}
    }, {});

    expect(result.templates).toHaveLength(2);
    expect(result.partialData).toBe(false);
    expect(result.errors).toBeUndefined();
  });

  it('accepts a single bucket name as a string and reports its failure', async () => {
    answerS3(['only-bucket']);

    const result = await S3Templates.list({
      host: 'only-bucket',
      path: 'templates/v2',
      parameters: {}
    }, {});

    expect(result.templates).toEqual([]);
    expect(result.partialData).toBe(true);
    expect(result.errors[0]).toMatchObject({ source: 'only-bucket/atlantis', sourceType: 's3' });
  });
});
