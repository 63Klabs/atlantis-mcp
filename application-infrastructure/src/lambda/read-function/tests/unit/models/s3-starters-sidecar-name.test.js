/**
 * Unit Tests for the ZIP name against the sidecar metadata name in S3Starters
 *
 * Validates: the real `S3Starters.list` and `S3Starters.get` take the starter name from the ZIP
 * file name, keep the other sidecar fields, and log a warning that names both when the sidecar
 * `name` differs from the ZIP name. Replaces the skipped integration test `s3-integration` 15.6.6
 * "should verify ZIP file name matches GitHub repository name"
 * (0-0-8-prune-tests-and-ensure-automation, OD6).
 *
 * Mocked at the boundary only: the S3 client that `@63klabs/cache-data` exposes as
 * `AWS.s3.client`, answered per command and key, and the logger.
 *
 * Inputs: one bucket with the `atlantis` namespace, a ZIP at
 * `atlantis/app-starters/v2/repo-name-match.zip` and a sidecar JSON next to it.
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

const { tools: { DebugAndLog } } = require('@63klabs/cache-data');
const S3Starters = require('../../../models/s3-starters');
const S3Common = require('../../../models/s3-common');

const ZIP_KEY = 'atlantis/app-starters/v2/repo-name-match.zip';
const SIDECAR_KEY = 'atlantis/app-starters/v2/repo-name-match.json';

/**
 * Answer S3 commands for a bucket with one starter ZIP and a sidecar JSON.
 *
 * @param {Object} sidecar - Sidecar JSON content
 */
function answerS3(sidecar) {
  mockS3Send.mockImplementation(async (command) => {
    const { Delimiter, Key, Prefix } = command.input;
    if (Delimiter === '/') {
      return { CommonPrefixes: [{ Prefix: 'atlantis/' }] };
    }
    if (Prefix) {
      return { Contents: [{ Key: ZIP_KEY, Size: 512000, LastModified: new Date('2024-01-01') }] };
    }
    if (Key === ZIP_KEY) {
      return { ContentLength: 512000, LastModified: new Date('2024-01-01') };
    }
    if (Key === SIDECAR_KEY) {
      return { Body: { transformToString: async () => JSON.stringify(sidecar) } };
    }
    const error = new Error(`Unexpected key ${Key}`);
    error.name = 'NoSuchKey';
    throw error;
  });
}

const listConnection = { host: 'test-bucket', path: 'app-starters/v2', parameters: {} };
const getConnection = { host: 'test-bucket', path: 'app-starters/v2', parameters: { starterName: 'repo-name-match' } };

describe('S3Starters ZIP name against sidecar metadata name', () => {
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
    jest.clearAllMocks();
  });

  it('list() uses the ZIP name, keeps the sidecar fields, and warns when the sidecar name differs', async () => {
    answerS3({ name: 'some-other-repo', description: 'Starter description', author: '63Klabs Team', license: 'Apache-2.0' });

    const result = await S3Starters.list(listConnection);

    expect(result.starters).toHaveLength(1);
    expect(result.starters[0]).toMatchObject({
      name: 'repo-name-match',
      description: 'Starter description',
      author: '63Klabs Team',
      license: 'Apache-2.0',
      hasSidecarMetadata: true
    });
    expect(DebugAndLog.warn).toHaveBeenCalledWith(expect.stringContaining("'repo-name-match' does not match metadata name 'some-other-repo'"));
  });

  it('get() uses the ZIP name, keeps the sidecar fields, and warns when the sidecar name differs', async () => {
    answerS3({ name: 'some-other-repo', description: 'Starter description', version: '1.0.0' });

    const result = await S3Starters.get(getConnection);

    expect(result).toMatchObject({
      name: 'repo-name-match',
      description: 'Starter description',
      version: '1.0.0',
      hasSidecarMetadata: true
    });
    expect(DebugAndLog.warn).toHaveBeenCalledWith(expect.stringContaining("'repo-name-match' does not match metadata name 'some-other-repo'"));
  });

  it('list() and get() do not warn when the sidecar name equals the ZIP name', async () => {
    answerS3({ name: 'repo-name-match', description: 'Starter description' });

    await S3Starters.list(listConnection);
    await S3Starters.get(getConnection);

    expect(DebugAndLog.warn).not.toHaveBeenCalled();
  });
});
