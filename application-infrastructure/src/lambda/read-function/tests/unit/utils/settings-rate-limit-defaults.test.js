/**
 * Unit Tests for the default rate limits in settings
 *
 * Validates: with no `MCP_*_RATE_LIMIT` or `MCP_*_RATE_TIME_RANGE_MINUTES` variable set, the real
 * `config/settings.js` gives the public tier 50 requests per 60 minutes, the registered tier 100
 * per 60 minutes, and the paid and private tiers 3000 and 6000 per 1440 minutes. Replaces the
 * skipped integration test `rate-limiting-integration` "should use default rate limit of 100 if
 * not configured", which asserted a default the code no longer has
 * (0-0-8-prune-tests-and-ensure-automation, OD6). The override behavior is covered by
 * `settings-property.test.js`.
 *
 * Inputs: the process environment with every rate limit variable removed.
 */
const RATE_LIMIT_VARIABLES = [
  'MCP_PUBLIC_RATE_LIMIT',
  'MCP_PUBLIC_RATE_TIME_RANGE_MINUTES',
  'MCP_REGISTERED_RATE_LIMIT',
  'MCP_REGISTERED_RATE_TIME_RANGE_MINUTES',
  'MCP_PAID_RATE_LIMIT',
  'MCP_PAID_RATE_TIME_RANGE_MINUTES',
  'MCP_PRIVATE_RATE_LIMIT',
  'MCP_PRIVATE_RATE_TIME_RANGE_MINUTES'
];

describe('default rate limits in settings', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.resetModules();
  });

  it('gives each tier its documented limit and window when no variable is set', () => {
    for (const name of RATE_LIMIT_VARIABLES) {
      delete process.env[name];
    }
    process.env.ATLANTIS_S3_BUCKETS = 'test-bucket';
    process.env.ATLANTIS_GITHUB_USER_ORGS = 'test-org';
    process.env.PARAM_STORE_PATH = '/test/';
    jest.resetModules();

    const settings = require('../../../config/settings');

    expect(settings.rateLimits).toEqual({
      public: { limitPerWindow: 50, windowInMinutes: 60 },
      registered: { limitPerWindow: 100, windowInMinutes: 60 },
      paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
      private: { limitPerWindow: 6000, windowInMinutes: 1440 }
    });
  });
});
