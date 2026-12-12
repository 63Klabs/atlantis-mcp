/**
 * Unit Tests for S3Templates.list across namespaces and buckets
 *
 * Validates: the real `S3Templates.list` discovers the namespaces of each bucket (the root
 * prefixes), lists every namespace's template prefix, tags each template with its namespace and
 * bucket, lets the first bucket in priority order win a repeated category and name, and still
 * returns the other namespaces when one listing fails. Replaces the skipped integration tests
 * `multi-source-integration` 15.2.5 "should aggregate templates from all namespaces across all
 * buckets" and the "complex multi-source scenario" (0-0-8-prune-tests-and-ensure-automation, OD6).
 * Namespace discovery from the `atlantis-mcp:IndexPriority` tag is not implemented and is
 * handed off to `0-0-8-check-bucket-access-tag`.
 *
 * Mocked at the boundary only: the S3 client that `@63klabs/cache-data` exposes as
 * `AWS.s3.client`, answered per command, and the logger. `S3Templates` and `ErrorHandler` are
 * the real modules.
 *
 * Inputs: bucket names mapped to root namespaces and to the template keys under each namespace.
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

/**
 * Answer S3 commands from a layout.
 *
 * Namespace discovery (a `Delimiter` of `/`) returns the layout's namespaces for the bucket. A
 * template listing returns the layout's keys for that bucket and prefix. A listing for a bucket
 * and namespace in `failures` rejects.
 *
 * @param {Object<string, Object<string, Array<{key: string, size: number}>>>} layout - Keys by bucket, then namespace
 * @param {Array<string>} [failures] - `bucket/namespace` listings that reject
 */
function answerS3(layout, failures = []) {
  mockS3Send.mockImplementation(async (command) => {
    const { Bucket, Prefix, Delimiter } = command.input;
    const namespaces = layout[Bucket] || {};
    if (Delimiter === '/') {
      return { CommonPrefixes: Object.keys(namespaces).map((namespace) => ({ Prefix: `${namespace}/` })) };
    }
    const namespace = Prefix.split('/')[0];
    if (failures.includes(`${Bucket}/${namespace}`)) {
      throw new Error(`Listing failed for ${Bucket}/${namespace}`);
    }
    return {
      Contents: (namespaces[namespace] || []).map((entry) => ({
        Key: entry.key,
        Size: entry.size,
        LastModified: new Date('2024-01-01')
      }))
    };
  });
}

const connectionFor = (hosts) => ({ host: hosts, path: 'templates/v2', parameters: {} });

describe('S3Templates.list across namespaces and buckets', () => {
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

  it('lists the template prefix of every namespace a bucket has', async () => {
    answerS3({
      'bucket-1': {
        atlantis: [{ key: 'atlantis/templates/v2/storage/template-s3.yml', size: 1024 }],
        finance: [{ key: 'finance/templates/v2/storage/template-finance-s3.yml', size: 2048 }]
      },
      'bucket-2': {
        devops: [{ key: 'devops/templates/v2/pipeline/template-devops-pipeline.yml', size: 3072 }]
      }
    });

    await S3Templates.list(connectionFor(['bucket-1', 'bucket-2']), {});

    const templateListings = mockS3Send.mock.calls
      .map(([command]) => command.input)
      .filter((input) => input.Delimiter === undefined)
      .map((input) => `${input.Bucket}:${input.Prefix}`);
    expect(templateListings).toEqual([
      'bucket-1:atlantis/templates/v2/',
      'bucket-1:finance/templates/v2/',
      'bucket-2:devops/templates/v2/'
    ]);
  });

  it('aggregates the templates of all namespaces across all buckets and tags each one', async () => {
    answerS3({
      'bucket-1': {
        atlantis: [{ key: 'atlantis/templates/v2/storage/template-s3.yml', size: 1024 }],
        finance: [{ key: 'finance/templates/v2/storage/template-finance-s3.yml', size: 2048 }]
      },
      'bucket-2': {
        devops: [{ key: 'devops/templates/v2/pipeline/template-devops-pipeline.yml', size: 3072 }]
      }
    });

    const result = await S3Templates.list(connectionFor(['bucket-1', 'bucket-2']), {});

    expect(result.partialData).toBe(false);
    expect(result.templates.map((template) => `${template.bucket}/${template.namespace}/${template.category}/${template.name}`)).toEqual([
      'bucket-1/atlantis/storage/template-s3',
      'bucket-1/finance/storage/template-finance-s3',
      'bucket-2/devops/pipeline/template-devops-pipeline'
    ]);
  });

  it('keeps the first bucket template for a repeated category and name and reports the failing namespace', async () => {
    answerS3({
      'bucket-1': {
        atlantis: [{ key: 'atlantis/templates/v2/storage/template-s3.yml', size: 1024 }],
        finance: [{ key: 'finance/templates/v2/storage/template-finance-s3.yml', size: 2048 }]
      },
      'bucket-2': {
        devops: [{ key: 'devops/templates/v2/pipeline/template-devops-pipeline.yml', size: 3072 }]
      },
      'bucket-3': {
        atlantis: [
          { key: 'atlantis/templates/v2/storage/template-s3.yml', size: 4096 },
          { key: 'atlantis/templates/v2/network/template-vpc.yml', size: 5120 }
        ]
      }
    }, ['bucket-2/devops']);

    const result = await S3Templates.list(connectionFor(['bucket-1', 'bucket-2', 'bucket-3']), {});

    // bucket-2 failed; bucket-1 wins the repeated storage/template-s3; bucket-3 adds template-vpc
    expect(result.templates).toHaveLength(3);
    const repeated = result.templates.find((template) => template.name === 'template-s3');
    expect(repeated.bucket).toBe('bucket-1');
    expect(repeated.size).toBe(1024);
    expect(result.templates.map((template) => template.namespace).sort()).toEqual(['atlantis', 'atlantis', 'finance']);
    expect(result.partialData).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ source: 'bucket-2/devops', sourceType: 's3' });
  });

  it('keeps a template with the same name in a different category from another bucket', async () => {
    answerS3({
      'bucket-1': {
        atlantis: [{ key: 'atlantis/templates/v2/storage/template-shared.yml', size: 1 }]
      },
      'bucket-2': {
        atlantis: [{ key: 'atlantis/templates/v2/network/template-shared.yml', size: 2 }]
      }
    });

    const result = await S3Templates.list(connectionFor(['bucket-1', 'bucket-2']), {});

    expect(result.templates.map((template) => `${template.category}/${template.name}`).sort()).toEqual([
      'network/template-shared',
      'storage/template-shared'
    ]);
  });
});
