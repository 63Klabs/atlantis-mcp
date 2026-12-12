/**
 * DAO tests for the enforced bucket access check and the IndexPriority namespace order
 * (S3Common used by S3Templates, S3Starters, and S3AgentAssets).
 *
 * Cases D1 to D5 follow design.md component 4.3 of the spec 0-0-8-check-bucket-access-tag.
 * D3b repeats the deny assertion (SEC-BASELINE-1 and SEC-BASELINE-2) for the other DAO
 * operations that read a bucket: templates `get` and `listVersions`, starters `list` and
 * `get`, and agent assets `list` and `get`.
 *
 * The real S3Common and the three real DAOs run. Only the S3 client is mocked
 * (AWS.s3.client.send); no AWS call is made. The mock is an in-memory bucket model:
 * it answers GetBucketTagging from the bucket's tags, ListObjectsV2 and GetObject from
 * the bucket's object keys, and records every command it receives.
 *
 * Key layouts follow each DAO's key builder:
 * - templates: `{namespace}/templates/v2/{category}/{name}.yml` (buildTemplateKey)
 * - starters: `{namespace}/app-starters/v2/{name}.zip` and `.json` (buildStarterZipKey,
 *   buildStarterMetadataKey)
 * - agent assets: `{namespace}/utilities/v2/agent_assets/{folder}/{name}` (buildAssetKey)
 *
 * Initialization dependencies: none. The Tag cache is emptied after every test.
 *
 * Requirements: 3.5, 5.8, 9.5, 2.6.1, SEC-BASELINE-1, SEC-BASELINE-2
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

jest.mock('../../../utils/error-handler', () => ({
  logS3Error: jest.fn()
}));

// >! The configured bucket list is the source the Tag cache checks; these buckets are cached
jest.mock('../../../config', () => ({
  Config: {
    settings: () => ({ s3: { buckets: ['priority-bucket', 'allowed-bucket', 'denied-bucket'] } })
  }
}));

// Import after mocking so the modules pick up the mocked client, logger, and config
const { tools: { DebugAndLog } } = require('@63klabs/cache-data');
const S3Common = require('../../../models/s3-common');
const S3Templates = require('../../../models/s3-templates');
const S3Starters = require('../../../models/s3-starters');
const S3AgentAssets = require('../../../models/s3-agent-assets');

const ALLOW_KEY = 'atlantis-mcp:Allow';
const PRIORITY_KEY = 'atlantis-mcp:IndexPriority';
const PRIORITY_BUCKET = 'priority-bucket';
const ALLOWED_BUCKET = 'allowed-bucket';
const DENIED_BUCKET = 'denied-bucket';

const TEMPLATE_BASE = 'templates/v2';
const STARTER_BASE = 'app-starters/v2';
const ASSET_BASE = 'utilities/v2/agent_assets';

const ASSET_TYPES = [
  { name: 'steering', folder: 'steering', extensions: ['.md'] },
  { name: 'hooks', folder: 'hooks', extensions: ['.kiro.hook'] }
];

// In-memory bucket model, rebuilt for every test: bucket -> { tags, objects (key -> content) }
let buckets;
// Every command the mocked client received: { name, bucket, input }
let calls;

/**
 * Add a bucket to the in-memory model.
 *
 * @param {string} bucket - Bucket name
 * @param {Object<string,string>} tags - Bucket tags (the Access tags and any others)
 * @param {Object<string,string>} objects - Object keys and contents, in S3 listing order
 * @returns {void}
 */
const setBucket = (bucket, tags, objects) => {
  buckets[bucket] = { tags, objects };
};

/**
 * Build a template body whose description names the namespace it came from.
 *
 * @param {string} namespace - Namespace holding the template
 * @returns {string} Template YAML
 */
const templateBody = (namespace) => `# Version: v1.0.0/2025-01-01\nDescription: from ${namespace}\n`;

/**
 * Build the sidecar JSON of a starter, naming the namespace it came from.
 *
 * @param {string} namespace - Namespace holding the starter
 * @returns {string} Sidecar JSON
 */
const starterSidecar = (namespace) => JSON.stringify({ name: 'web-app', description: `from ${namespace}` });

/**
 * Get the commands sent to the mocked client.
 *
 * @param {string} [name] - Command class name; all commands when omitted
 * @param {string} [bucket] - Bucket name; all buckets when omitted
 * @returns {Array<{name: string, bucket: string, input: Object}>} Matching calls, in send order
 */
const sent = (name, bucket) => calls.filter(call => (!name || call.name === name) && (!bucket || call.bucket === bucket));

/**
 * Get the DAO skip warning messages for a bucket.
 *
 * @param {string} bucket - Bucket name
 * @returns {string[]} Warning messages
 */
const daoSkipWarnings = (bucket) => DebugAndLog.warn.mock.calls
  .map(call => String(call[0]))
  .filter(message => message === `Bucket ${bucket} does not have atlantis-mcp:Allow=true tag, skipping`);

/**
 * Answer a ListObjectsV2 request from the bucket model.
 *
 * @param {Object<string,string>} objects - Object keys and contents
 * @param {Object} input - ListObjectsV2 input
 * @returns {Object} ListObjectsV2 response
 */
const listObjects = (objects, input) => {
  const keys = Object.keys(objects);
  if (input.Prefix) {
    const matching = keys.filter(key => key.startsWith(input.Prefix));
    // >! With a delimiter only direct children are returned, as S3 does
    const direct = input.Delimiter === '/'
      ? matching.filter(key => !key.slice(input.Prefix.length).includes('/'))
      : matching;
    return { Contents: direct.map(Key => ({ Key, Size: 1, ETag: '"etag"', LastModified: new Date('2025-01-01T00:00:00Z') })) };
  }
  const prefixes = [...new Set(keys.map(key => `${key.split('/')[0]}/`))];
  return { CommonPrefixes: prefixes.map(Prefix => ({ Prefix })) };
};

describe('DAO bucket access and IndexPriority order (S3Common + S3 DAOs)', () => {
  beforeEach(() => {
    buckets = {};
    calls = [];
    mockS3Send.mockReset();
    DebugAndLog.debug.mockReset();
    DebugAndLog.info.mockReset();
    DebugAndLog.warn.mockReset();
    DebugAndLog.error.mockReset();
    DebugAndLog.isProduction.mockReset();
    DebugAndLog.isProduction.mockReturnValue(false);
    mockS3Send.mockImplementation(async (command) => {
      const name = command.constructor.name;
      const input = command.input;
      calls.push({ name, bucket: input.Bucket, input });
      const model = buckets[input.Bucket];
      if (name === 'GetBucketTaggingCommand') {
        return { TagSet: Object.entries(model ? model.tags : {}).map(([Key, Value]) => ({ Key, Value })) };
      }
      if (name === 'ListObjectsV2Command') {
        return listObjects(model ? model.objects : {}, input);
      }
      if (name === 'GetObjectCommand') {
        const content = model ? model.objects[input.Key] : undefined;
        if (content === undefined) {
          throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
        }
        return {
          Body: { transformToString: async () => content },
          VersionId: 'v-1',
          ContentLength: content.length,
          LastModified: new Date('2025-01-01T00:00:00Z')
        };
      }
      if (name === 'ListObjectVersionsCommand') {
        return { Versions: [] };
      }
      throw new Error(`Unexpected command ${name}`);
    });
  });

  afterEach(() => {
    S3Common.TestHarness.resetTagCache();
    jest.restoreAllMocks();
  });

  describe('templates', () => {
    // S3 lists alpha-ns before beta-ns; the Priority tag puts beta-ns first
    const priorityBucket = () => setBucket(
      PRIORITY_BUCKET,
      { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'beta-ns' },
      {
        [`alpha-ns/${TEMPLATE_BASE}/storage/s3-site.yml`]: templateBody('alpha-ns'),
        [`beta-ns/${TEMPLATE_BASE}/storage/s3-site.yml`]: templateBody('beta-ns')
      }
    );

    it('D1: get without a namespace returns the template from the IndexPriority namespace', async () => {
      priorityBucket();

      const result = await S3Templates.get({
        host: [PRIORITY_BUCKET],
        path: TEMPLATE_BASE,
        parameters: { category: 'storage', templateName: 's3-site' }
      });

      expect(result).not.toBeNull();
      expect(result.namespace).toBe('beta-ns');
      expect(result.description).toBe('from beta-ns');
      // The listed namespace is read first and wins; alpha-ns is never read
      const reads = sent('GetObjectCommand', PRIORITY_BUCKET).map(call => call.input.Key);
      expect(reads).toEqual([`beta-ns/${TEMPLATE_BASE}/storage/s3-site.yml`]);
    });

    it('D2: list keeps the s3-site item of the IndexPriority namespace after deduplication', async () => {
      priorityBucket();

      const result = await S3Templates.list({
        host: [PRIORITY_BUCKET],
        path: TEMPLATE_BASE,
        parameters: {}
      });

      const items = result.templates.filter(template => template.name === 's3-site');
      expect(items).toHaveLength(1);
      expect(items[0].namespace).toBe('beta-ns');
      expect(result.errors).toBeUndefined();
      // Namespaces were listed in priority order: beta-ns first
      const prefixes = sent('ListObjectsV2Command', PRIORITY_BUCKET)
        .map(call => call.input.Prefix)
        .filter(Boolean);
      expect(prefixes).toEqual([`beta-ns/${TEMPLATE_BASE}/`, `alpha-ns/${TEMPLATE_BASE}/`]);
    });

    it('D3: list skips a bucket without the Allow tag with a generic error entry and reads nothing from it', async () => {
      setBucket(DENIED_BUCKET, { isPublic: 'true' }, {
        [`alpha-ns/${TEMPLATE_BASE}/storage/denied-only.yml`]: templateBody('alpha-ns')
      });
      setBucket(ALLOWED_BUCKET, { [ALLOW_KEY]: 'true' }, {
        [`alpha-ns/${TEMPLATE_BASE}/storage/allowed-only.yml`]: templateBody('alpha-ns')
      });

      const result = await S3Templates.list({
        host: [DENIED_BUCKET, ALLOWED_BUCKET],
        path: TEMPLATE_BASE,
        parameters: {}
      });

      // Only the allowed bucket's template is returned (SEC-BASELINE-2)
      expect(result.templates.map(template => template.name)).toEqual(['allowed-only']);
      expect(result.partialData).toBe(true);

      // One error entry, exactly four keys, generic text, no Reason code anywhere (Requirement 2.6.1)
      expect(result.errors).toHaveLength(1);
      const entry = result.errors[0];
      expect(Object.keys(entry).sort()).toEqual(['error', 'source', 'sourceType', 'timestamp']);
      expect(entry.source).toBe(DENIED_BUCKET);
      expect(entry.sourceType).toBe('s3');
      expect(entry.error).toBe('Bucket access not allowed');
      const { REASON } = S3Common.TestHarness.getInternals();
      const serialized = JSON.stringify(entry);
      for (const reason of Object.values(REASON)) {
        expect(serialized).not.toContain(reason);
      }

      // The DAO warning names the bucket
      expect(daoSkipWarnings(DENIED_BUCKET)).toHaveLength(1);

      // Only the tag was read from the denied bucket (SEC-BASELINE-1)
      expect(sent(undefined, DENIED_BUCKET).map(call => call.name)).toEqual(['GetBucketTaggingCommand']);

      // The allowed bucket was read only after its tag check
      const allowedNames = sent(undefined, ALLOWED_BUCKET).map(call => call.name);
      expect(allowedNames[0]).toBe('GetBucketTaggingCommand');
      expect(allowedNames.length).toBeGreaterThan(1);
    });
  });

  describe('starters', () => {
    it('D4: list keeps the starter of the IndexPriority namespace', async () => {
      setBucket(
        PRIORITY_BUCKET,
        { [ALLOW_KEY]: 'true', [PRIORITY_KEY]: 'beta-ns' },
        {
          [`alpha-ns/${STARTER_BASE}/web-app.zip`]: 'zip-alpha',
          [`alpha-ns/${STARTER_BASE}/web-app.json`]: starterSidecar('alpha-ns'),
          [`beta-ns/${STARTER_BASE}/web-app.zip`]: 'zip-beta',
          [`beta-ns/${STARTER_BASE}/web-app.json`]: starterSidecar('beta-ns')
        }
      );

      const result = await S3Starters.list({
        host: [PRIORITY_BUCKET],
        path: STARTER_BASE,
        parameters: {}
      });

      expect(result.starters).toHaveLength(1);
      expect(result.starters[0].name).toBe('web-app');
      expect(result.starters[0].namespace).toBe('beta-ns');
      expect(result.starters[0].description).toBe('from beta-ns');
      expect(result.errors).toBeUndefined();
    });
  });

  describe('agent assets', () => {
    it('D5: list with two types and one bucket reads the bucket tags once', async () => {
      setBucket(ALLOWED_BUCKET, { [ALLOW_KEY]: 'true' }, {
        [`alpha-ns/${ASSET_BASE}/steering/guide.md`]: 'steering',
        [`alpha-ns/${ASSET_BASE}/hooks/lint.kiro.hook`]: 'hook'
      });

      const result = await S3AgentAssets.list({
        host: [ALLOWED_BUCKET],
        path: ASSET_BASE,
        parameters: { assetTypes: ASSET_TYPES }
      });

      // Both types were listed, so the access check ran twice and the namespaces were discovered twice
      expect(result.assets.map(asset => `${asset.type}/${asset.name}`)).toEqual(['steering/guide.md', 'hooks/lint.kiro.hook']);
      expect(result.errors).toBeUndefined();
      // One GetBucketTagging in total: the second type, and the namespace ordering, are Tag cache hits (Requirement 3.5)
      expect(sent('GetBucketTaggingCommand')).toHaveLength(1);
    });
  });

  describe('D3b: a bucket without the Allow tag is not read by any DAO operation', () => {
    const deniedObjects = () => ({
      [`alpha-ns/${TEMPLATE_BASE}/storage/s3-site.yml`]: templateBody('alpha-ns'),
      [`alpha-ns/${STARTER_BASE}/web-app.zip`]: 'zip',
      [`alpha-ns/${STARTER_BASE}/web-app.json`]: starterSidecar('alpha-ns'),
      [`alpha-ns/${ASSET_BASE}/steering/guide.md`]: 'steering'
    });

    const operations = [
      ['templates get', () => S3Templates.get({
        host: [DENIED_BUCKET],
        path: TEMPLATE_BASE,
        parameters: { category: 'storage', templateName: 's3-site' }
      }), result => expect(result).toBeNull()],
      ['templates listVersions', () => S3Templates.listVersions({
        host: [DENIED_BUCKET],
        path: TEMPLATE_BASE,
        parameters: { category: 'storage', templateName: 's3-site' }
      }), result => expect(result.versions).toEqual([])],
      ['starters list', () => S3Starters.list({
        host: [DENIED_BUCKET],
        path: STARTER_BASE,
        parameters: {}
      }), result => expect(result.starters).toEqual([])],
      ['starters get', () => S3Starters.get({
        host: [DENIED_BUCKET],
        path: STARTER_BASE,
        parameters: { starterName: 'web-app' }
      }), result => expect(result).toBeNull()],
      ['agent assets list', () => S3AgentAssets.list({
        host: [DENIED_BUCKET],
        path: ASSET_BASE,
        parameters: { assetTypes: ASSET_TYPES }
      }), result => expect(result.assets).toEqual([])],
      ['agent assets get', () => S3AgentAssets.get({
        host: [DENIED_BUCKET],
        path: ASSET_BASE,
        parameters: { assetType: ASSET_TYPES[0], name: 'guide.md' }
      }), result => expect(result).toBeNull()]
    ];

    it.each(operations)('%s returns nothing and sends only GetBucketTagging to the bucket', async (_label, run, expectEmpty) => {
      setBucket(DENIED_BUCKET, { isPublic: 'true' }, deniedObjects());

      const result = await run();

      expectEmpty(result);
      const names = sent(undefined, DENIED_BUCKET).map(call => call.name);
      expect(names.length).toBeGreaterThan(0);
      expect(new Set(names)).toEqual(new Set(['GetBucketTaggingCommand']));
      expect(daoSkipWarnings(DENIED_BUCKET).length).toBeGreaterThan(0);
    });
  });
});
