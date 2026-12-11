/**
 * Unit Tests for the rate limiter across consecutive requests
 *
 * Validates: the real `checkRateLimit` and `createRateLimitResponse` count each request of one
 * client down by one inside a window, keep one reset time for the window, count each client
 * separately, refuse the request after the last allowed one, log the refusal as a warning, and
 * build a 429 whose headers, content type, and JSON body carry the documented fields. Replaces the
 * skipped suites `rate-limiting-integration` (15.4.x) and `unit/lambda/rate-limiting`
 * (0-0-8-prune-tests-and-ensure-automation, OD6).
 *
 * Mocked at the boundary only: the DynamoDB wrapper behind `AWS.dynamo` (as the other
 * rate-limiter tests do), the hash salt setting, the clock (`Date.now`), and the logger.
 *
 * Inputs: a public-tier limit of 3 requests per 60-minute window, client addresses
 * 192.168.1.101 and 192.168.1.102.
 */
jest.mock('../../../config/settings', () => ({
  sessionHashSalt: { getValue: jest.fn() },
  dynamoDbSessionsTable: 'test-sessions-table'
}));

const { tools: { AWS, DebugAndLog } } = require('@63klabs/cache-data');
const settings = require('../../../config/settings');
const { checkRateLimit, createRateLimitResponse, TestHarness } = require('../../../utils/rate-limiter');
const { toBucketKey } = require('../../../utils/client-address');
const { cache } = TestHarness.getInternals();

const LIMITS = { public: { limitPerWindow: 3, windowInMinutes: 60 } };
// 10:20 UTC, so the 60-minute window runs 10:00 to 11:00 UTC and the tests cannot straddle a boundary
const NOW_MS = Date.UTC(2026, 0, 1, 10, 20, 0);
const RESET_SEC = String(Date.UTC(2026, 0, 1, 11, 0, 0) / 1000);

/**
 * Build the authInfo the handler passes for a keyless request.
 *
 * @param {string} sourceIp - Client address
 * @returns {{tier: string, identity: (string|null), isAuthenticated: boolean}} authInfo for the public tier
 */
function publicAuth(sourceIp) {
  return { tier: 'public', identity: toBucketKey(sourceIp), isAuthenticated: false };
}

const EVENT = { requestContext: { identity: { sourceIp: '192.168.1.101' } }, headers: {} };

describe('rate limiter across consecutive requests', () => {
  const mockGet = jest.fn();
  const mockUpdate = jest.fn();
  const mockPut = jest.fn();

  beforeEach(() => {
    cache.clear();
    jest.restoreAllMocks();
    mockGet.mockReset();
    mockUpdate.mockReset();
    mockPut.mockReset();
    jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue({
      client: {},
      get: mockGet,
      put: mockPut,
      update: mockUpdate,
      delete: jest.fn(),
      scan: jest.fn(),
      sdk: {}
    });
    jest.spyOn(DebugAndLog, 'error').mockImplementation(() => {});
    jest.spyOn(DebugAndLog, 'warn').mockImplementation(() => {});
    settings.sessionHashSalt.getValue.mockResolvedValue('test-salt-value');
    // A new window in DynamoDB; later requests of the window decrement the stored counter
    mockGet.mockResolvedValue({});
    mockPut.mockResolvedValue({});
    let stored = 2;
    mockUpdate.mockImplementation(async () => {
      stored -= 1;
      return { Attributes: { remaining: stored } };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * Make one request and wait for its background DynamoDB update, as the handler does.
   *
   * @param {string} sourceIp - Client address
   * @returns {Promise<Object>} checkRateLimit result
   */
  async function request(sourceIp) {
    const result = await checkRateLimit(EVENT, LIMITS, publicAuth(sourceIp));
    if (result.dynamoPromise) {
      await result.dynamoPromise;
    }
    return result;
  }

  it('counts X-RateLimit-Remaining down by one on each request and keeps one reset time', async () => {
    const first = await request('192.168.1.101');
    const second = await request('192.168.1.101');
    const third = await request('192.168.1.101');

    expect([first, second, third].map((result) => result.headers['X-RateLimit-Remaining'])).toEqual(['2', '1', '0']);
    expect([first, second, third].every((result) => result.allowed)).toBe(true);
    expect([first, second, third].map((result) => result.headers['X-RateLimit-Reset'])).toEqual([RESET_SEC, RESET_SEC, RESET_SEC]);
    expect(first.headers['X-RateLimit-Limit']).toBe('3');
  });

  it('refuses the request after the last allowed one and adds Retry-After', async () => {
    await request('192.168.1.101');
    await request('192.168.1.101');
    await request('192.168.1.101');

    const refused = await request('192.168.1.101');

    expect(refused.allowed).toBe(false);
    expect(refused.headers['X-RateLimit-Remaining']).toBe('0');
    // 40 minutes remain in the 10:00 to 11:00 window
    expect(refused.headers['Retry-After']).toBe(String(40 * 60));
    expect(refused.retryAfter).toBe(40 * 60);
  });

  it('logs a warning for a refused request', async () => {
    await request('192.168.1.101');
    await request('192.168.1.101');
    await request('192.168.1.101');
    DebugAndLog.warn.mockClear();

    await request('192.168.1.101');

    expect(DebugAndLog.warn).toHaveBeenCalledWith('Rate limit exceeded', expect.objectContaining({
      tier: 'public',
      limit: 3,
      window: 60,
      retryAfter: 40 * 60
    }));
  });

  it('counts each client address separately', async () => {
    await request('192.168.1.101');
    await request('192.168.1.101');

    const otherClient = await request('192.168.1.102');

    // The second client starts a new counter; the first client's two requests do not reduce it
    expect(otherClient.headers['X-RateLimit-Remaining']).toBe('2');
    expect(mockPut).toHaveBeenCalledTimes(2);
  });

  it('starts a full count in the next window', async () => {
    await request('192.168.1.101');
    await request('192.168.1.101');

    // 11:05 UTC, the next window
    Date.now.mockReturnValue(Date.UTC(2026, 0, 1, 11, 5, 0));
    const nextWindow = await request('192.168.1.101');

    expect(nextWindow.allowed).toBe(true);
    expect(nextWindow.headers['X-RateLimit-Remaining']).toBe('2');
    expect(nextWindow.headers['X-RateLimit-Reset']).toBe(String(Date.UTC(2026, 0, 1, 12, 0, 0) / 1000));
  });

  describe('createRateLimitResponse', () => {
    const headers = {
      'X-RateLimit-Limit': '3',
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': RESET_SEC,
      'Retry-After': '2400'
    };

    it('builds a 429 with the rate limit headers, Retry-After, and a JSON content type', () => {
      const response = createRateLimitResponse(headers, 2400);

      expect(response.statusCode).toBe(429);
      expect(response.headers).toMatchObject({
        'Content-Type': 'application/json',
        'X-RateLimit-Limit': '3',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': RESET_SEC,
        'Retry-After': '2400'
      });
    });

    it('builds a JSON body with the error, a message that names the wait, the retry time, and the reset time', () => {
      const response = createRateLimitResponse(headers, 2400);

      expect(JSON.parse(response.body)).toEqual({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Please retry after 2400 seconds.',
        retryAfter: 2400,
        resetTime: RESET_SEC
      });
    });
  });
});
