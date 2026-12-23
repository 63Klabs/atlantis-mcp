// >! The handler tests below run the real handler, the real auth-resolver, and the real router.
// >! Only the edges are replaced: DynamoDB and the SSM salt (cache-data), Config, the rate limiter's
// >! decision, and the controllers. ClientRequest and Response are small stand-ins that keep the
// >! headers the handler adds, so the tests can see which responses carry X-MCP-Key-Expires.
// >! `AWS` forwards everything but `dynamo` to the real AWS class, so the Basic Environment Tests keep reading its version fields.
jest.mock('@63klabs/cache-data', () => {
  const actual = jest.requireActual('@63klabs/cache-data');
  const dynamoMock = { get: jest.fn(), put: jest.fn(), update: jest.fn() };
  // >! A Proxy, not Object.create: the real AWS class reads its own private static fields
  const awsMock = new Proxy(actual.tools.AWS, {
    get: (target, prop) => (prop === 'dynamo' ? dynamoMock : Reflect.get(target, prop, target))
  });
  return {
    ...actual,
    tools: {
      ...actual.tools,
      ClientRequest: jest.fn().mockImplementation((event) => ({
        getEvent: () => event,
        getClientIp: () => event?.requestContext?.identity?.sourceIp || null,
        getProps: () => {
          const rawPath = event.path || '';
          return {
            path: rawPath.startsWith('/') ? rawPath.slice(1) : rawPath,
            method: event.httpMethod || '',
            pathArray: rawPath.split('/').filter(Boolean)
          };
        },
        addQueryLog: jest.fn()
      })),
      Response: jest.fn().mockImplementation((arg) => {
        let statusCode = arg?.statusCode || 200;
        let body = null;
        const headers = {};
        return {
          setStatusCode: jest.fn().mockImplementation((code) => {
            statusCode = code;
          }),
          setBody: jest.fn().mockImplementation((b) => {
            body = b;
          }),
          addHeader: jest.fn().mockImplementation((name, value) => {
            headers[name] = value;
          }),
          finalize: jest.fn().mockImplementation(() => ({
            statusCode,
            headers: { 'Content-Type': 'application/json', ...headers },
            body: typeof body === 'string' ? body : JSON.stringify(body)
          }))
        };
      }),
      Timer: jest.fn().mockImplementation(() => ({
        isRunning: jest.fn().mockReturnValue(false),
        stop: jest.fn().mockReturnValue('timer stopped')
      })),
      CachedSsmParameter: jest.fn().mockImplementation(() => ({ getValue: jest.fn() })),
      AWS: awsMock
    }
  };
});

jest.mock('./../config', () => ({
  Config: {
    init: jest.fn().mockResolvedValue(undefined),
    promise: jest.fn().mockResolvedValue(undefined),
    prime: jest.fn().mockResolvedValue(undefined),
    settings: jest.fn().mockReturnValue({ rateLimits: { public: { limit: 100, window: 3600 } } }),
    getConnCacheProfile: jest.fn(),
    isInitialized: jest.fn().mockReturnValue(true)
  }
}));

// >! The decision is the test's to make (allow or refuse); the 429 builder is the real one
jest.mock('./../utils/rate-limiter', () => ({
  ...jest.requireActual('./../utils/rate-limiter'),
  checkRateLimit: jest.fn()
}));

jest.mock('./../controllers', () => ({
  Templates: { list: jest.fn(), get: jest.fn(), listVersions: jest.fn(), listCategories: jest.fn() },
  Starters: { list: jest.fn(), get: jest.fn() },
  Documentation: { search: jest.fn() },
  Validation: { validate: jest.fn() },
  Updates: { check: jest.fn() },
  Tools: { list: jest.fn() },
  AgentAssets: { list: jest.fn(), get: jest.fn(), listTypes: jest.fn() }
}));

const { tools } = require('@63klabs/cache-data');
const { handler } = require('./../index');
const RateLimiter = require('./../utils/rate-limiter');
const { TestHarness } = require('./../utils/auth-resolver');

console.log(`Testing Against Node version ${tools.nodeVerMajor} (${tools.nodeVer})`);

console.log(`Node ${tools.AWS.NODE_VER} MAJOR ${tools.AWS.NODE_VER_MAJOR} MINOR ${tools.AWS.NODE_VER_MINOR} PATCH ${tools.AWS.NODE_VER_PATCH} MAJOR MINOR ${tools.AWS.NODE_VER_MAJOR_MINOR} SDK ${tools.AWS.SDK_VER} REGION ${tools.AWS.REGION} V2 ${tools.AWS.SDK_V2} V3 ${tools.AWS.SDK_V3}`, tools.AWS.nodeVersionArray);
console.log('tools.AWS.INFO', tools.AWS.INFO);

/* ****************************************************************************
 * Basic Tests
 *
 * Note: This file previously tested deleted modules (config/validations.js,
 * utils/index.js, views/example.view.js). Those tests have been removed
 * as the code has been reorganized into the lambda/read/ structure.
 *
 * New tests for the reorganized code are in the unit/ and integration/ directories.
 */

describe('Basic Environment Tests', () => {
  test('should have required Node.js version', () => {
    expect(tools.nodeVerMajor).toBeGreaterThanOrEqual(22);
  });

  test('should have AWS SDK information', () => {
    expect(tools.AWS).toBeDefined();
    expect(tools.AWS.SDK_VER).toBeDefined();
    expect(tools.AWS.REGION).toBeDefined();
  });

  test('should have correct AWS SDK version', () => {
    expect(tools.AWS.SDK_V3).toBe(true);
  });
});

/* ****************************************************************************
 * Key expiry header at the handler
 *
 * Spec: .kiro/specs/0-0-9-api-key-expiry-and-profile-updates/
 *   CP8: an active key puts X-MCP-Key-Expires (the Key expiry, ISO 8601 UTC) on the 200 and on the 429
 *   CP9: no key, an unknown key, and an expired key never get the header
 * Requirements: 3.2, 3.3, 6.1, 6.2, 6.3, 18.2
 */

describe('X-MCP-Key-Expires at the handler', () => {
  const HEADER = 'X-MCP-Key-Expires';
  const RAW_KEY = 'atl_handlerkeyexpirytest0000000000';
  const EXPIRED_BODY = '{"jsonrpc":"2.0","error":{"code":-32001,"message":"API key expired"}}';
  const DAY_MS = 24 * 60 * 60 * 1000;
  const CONTEXT = { awsRequestId: 'test-request', getRemainingTimeInMillis: () => 30000 };
  const ALLOWED = {
    allowed: true,
    headers: { 'X-RateLimit-Limit': '1000', 'X-RateLimit-Remaining': '999', 'X-RateLimit-Reset': '1767225600' }
  };
  const REFUSED = {
    allowed: false,
    retryAfter: 30,
    headers: { 'X-RateLimit-Limit': '1000', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1767225600' }
  };

  const { apiKeyHashSalt } = TestHarness.getInternals();

  /**
   * Build a JSON-RPC POST to /mcp/v1.
   *
   * @param {Object} options - Event options
   * @param {string} [options.method='tools/list'] - JSON-RPC method
   * @param {boolean} [options.withKey=false] - Whether to send the API key
   * @returns {Object} API Gateway proxy event
   */
  function createEvent({ method = 'tools/list', withKey = false } = {}) {
    return {
      httpMethod: 'POST',
      path: '/mcp/v1',
      headers: { 'Content-Type': 'application/json', ...(withKey ? { authorization: `Bearer ${RAW_KEY}` } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', method, id: 1 }),
      requestContext: { requestId: 'test-request', identity: { sourceIp: '192.0.2.10' } }
    };
  }

  /**
   * Make the mocked Users table return a record for the key.
   *
   * @param {Object|null} item - Record to return, or null for an unknown key
   * @returns {void}
   */
  function storeRecord(item) {
    tools.AWS.dynamo.get.mockResolvedValue({
      Item: item === null ? null : { tier: 'registered', tierExpiresAt: null, cognitoSub: 'sub-handler-test', ttl: Math.floor(Date.now() / 1000) + 200 * 86400, ...item }
    });
  }

  /**
   * Return the names of the response headers that match `X-MCP-Key-Expires`, ignoring case.
   *
   * @param {Object} response - Handler response
   * @returns {Array.<string>} Matching header names
   */
  function keyHeaderNames(response) {
    return Object.keys(response.headers || {}).filter((name) => name.toLowerCase() === HEADER.toLowerCase());
  }

  beforeEach(() => {
    apiKeyHashSalt.getValue.mockReset();
    apiKeyHashSalt.getValue.mockResolvedValue('handler-test-salt');
    tools.AWS.dynamo.get.mockReset();
    tools.AWS.dynamo.update.mockReset();
    tools.AWS.dynamo.update.mockResolvedValue({});
    RateLimiter.checkRateLimit.mockReset();
    RateLimiter.checkRateLimit.mockResolvedValue(ALLOWED);
  });

  describe('CP8: an active key', () => {
    const expiresAt = new Date(Date.now() + 30 * DAY_MS).toISOString();

    it('sends the Key expiry on a 200 response', async () => {
      storeRecord({ keyExpiresAt: expiresAt });

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.statusCode).toBe(200);
      expect(response.headers[HEADER]).toBe(expiresAt);
      expect(response.headers['X-RateLimit-Limit']).toBe('1000');
      expect(response.headers['X-MCP-Version']).toBe('1.0');
      expect(RateLimiter.checkRateLimit).toHaveBeenCalledTimes(1);
    });

    it('sends the Key expiry on a response to an unknown method', async () => {
      storeRecord({ keyExpiresAt: expiresAt });

      const response = await handler(createEvent({ method: 'unknown/method', withKey: true }), CONTEXT);

      expect(JSON.parse(response.body).error.code).toBe(-32601);
      expect(response.headers[HEADER]).toBe(expiresAt);
    });

    it('sends the Key expiry on the 429 response, with the rate limit headers and Retry-After', async () => {
      storeRecord({ keyExpiresAt: expiresAt });
      RateLimiter.checkRateLimit.mockResolvedValue(REFUSED);

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.statusCode).toBe(429);
      expect(response.headers[HEADER]).toBe(expiresAt);
      expect(response.headers['X-RateLimit-Remaining']).toBe('0');
      expect(JSON.parse(response.body).retryAfter).toBe(30);
    });

    it('does not change the rate limiter result it was given', async () => {
      storeRecord({ keyExpiresAt: expiresAt });
      RateLimiter.checkRateLimit.mockResolvedValue(REFUSED);

      await handler(createEvent({ withKey: true }), CONTEXT);

      expect(REFUSED.headers).not.toHaveProperty(HEADER);
    });

    it('normalizes a stored date-only Key expiry to ISO 8601 UTC in the header', async () => {
      storeRecord({ keyExpiresAt: '2099-03-01' });

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.headers[HEADER]).toBe('2099-03-01T00:00:00.000Z');
    });
  });

  describe('CP9: requests that never get the header', () => {

    it('sends no header on a 200 response with no key', async () => {
      const response = await handler(createEvent(), CONTEXT);

      expect(response.statusCode).toBe(200);
      expect(keyHeaderNames(response)).toEqual([]);
      expect(tools.AWS.dynamo.get).not.toHaveBeenCalled();
    });

    it('sends no header on a 429 response with no key', async () => {
      RateLimiter.checkRateLimit.mockResolvedValue(REFUSED);

      const response = await handler(createEvent(), CONTEXT);

      expect(response.statusCode).toBe(429);
      expect(keyHeaderNames(response)).toEqual([]);
    });

    it('sends no header on a response to an unknown method with no key', async () => {
      const response = await handler(createEvent({ method: 'unknown/method' }), CONTEXT);

      expect(JSON.parse(response.body).error.code).toBe(-32601);
      expect(keyHeaderNames(response)).toEqual([]);
    });

    it('sends no header on the 401 for an unknown key, and does not reach the rate limiter', async () => {
      storeRecord(null);

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.statusCode).toBe(401);
      expect(JSON.parse(response.body).error.message).toBe('Invalid API key');
      expect(keyHeaderNames(response)).toEqual([]);
      expect(RateLimiter.checkRateLimit).not.toHaveBeenCalled();
    });

    it('sends the 401 "API key expired" response with no header, no rate limit check, and no write', async () => {
      storeRecord({ keyExpiresAt: new Date(Date.now() - 1000).toISOString(), ttl: Math.floor(Date.now() / 1000) + 10 * 86400 });

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.statusCode).toBe(401);
      expect(response.body).toBe(EXPIRED_BODY);
      expect(keyHeaderNames(response)).toEqual([]);
      expect(RateLimiter.checkRateLimit).not.toHaveBeenCalled();
      expect(tools.AWS.dynamo.update).not.toHaveBeenCalled();
    });

    it('sends the 401 with no header for a malformed keyExpiresAt', async () => {
      storeRecord({ keyExpiresAt: 'not-a-date' });

      const response = await handler(createEvent({ withKey: true }), CONTEXT);

      expect(response.statusCode).toBe(401);
      expect(response.body).toBe(EXPIRED_BODY);
      expect(keyHeaderNames(response)).toEqual([]);
      expect(RateLimiter.checkRateLimit).not.toHaveBeenCalled();
    });
  });
});
