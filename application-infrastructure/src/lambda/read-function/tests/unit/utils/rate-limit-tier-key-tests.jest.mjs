/**
 * Rate limiter: one Sessions record per tier, and a limit that is not positive refuses.
 *
 * Spec: 0-0-8-rate-limit-record-shared-across-tiers
 *
 * These tests drive `checkRateLimit` with an in-memory stand-in for the Sessions table, so
 * they show the behavior a client sees: the count after a tier change, the headers, and the
 * refusal of a limit of 0.
 *
 * Mocks are restored after each test and the module's in-memory cache is cleared before each.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);

/** Fake Cognito sub: a value shaped like one, not a real user. */
const SUB = 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const FIXED_NOW_MS = Date.parse('2026-06-15T14:20:00Z');

const DEFAULT_LIMITS = {
  public: { limitPerWindow: 50, windowInMinutes: 60 },
  registered: { limitPerWindow: 100, windowInMinutes: 60 },
  paid: { limitPerWindow: 3000, windowInMinutes: 1440 },
  private: { limitPerWindow: 6000, windowInMinutes: 1440 }
};

// >! The settings mock must be registered before the module under test is required.
// >! In an .mjs file jest.mock is not hoisted, so the order of these statements matters.
jest.mock('../../../config/settings', () => ({
  sessionHashSalt: { getValue: async () => 'test-salt-rate-limit-tiers' },
  dynamoDbSessionsTable: 'test-sessions-table',
  rateLimits: {}
}));

const { tools: { AWS, DebugAndLog } } = requireCjs('@63klabs/cache-data');
const settings = requireCjs('../../../config/settings');
const TierCommon = requireCjs('../../../utils/tier-common');
const { checkRateLimit, createRateLimitResponse, TestHarness } = requireCjs('../../../utils/rate-limiter');

const { cache } = TestHarness.getInternals();

/**
 * In-memory stand-in for the Sessions table behind AWS.dynamo, with the conditional
 * decrement that decrementInDynamo relies on.
 *
 * @returns {{items: Map<string, Object>, dynamo: Object}} Table contents and the AWS.dynamo shape
 * @example
 * const { items, dynamo } = createFakeSessionsTable();
 * jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(dynamo);
 */
function createFakeSessionsTable() {
  const items = new Map();
  const dynamo = {
    client: {},
    sdk: {},
    delete: jest.fn(),
    scan: jest.fn(),
    get: jest.fn(async ({ Key }) => (items.has(Key.pk) ? { Item: { ...items.get(Key.pk) } } : {})),
    put: jest.fn(async ({ Item }) => {
      items.set(Item.pk, { ...Item });
      return {};
    }),
    update: jest.fn(async ({ Key }) => {
      const item = items.get(Key.pk);
      if (!item || !(item.remaining > 0)) {
        const error = new Error('The conditional request failed');
        error.name = 'ConditionalCheckFailedException';
        throw error;
      }
      item.remaining -= 1;
      return { Attributes: { ...item } };
    })
  };
  return { items, dynamo };
}

/**
 * Build the authInfo the handler passes for an authenticated request.
 *
 * @param {string} tier - Effective tier name
 * @param {string} [identity=SUB] - Rate-limit identity
 * @returns {{tier: string, identity: string, isAuthenticated: boolean}} authInfo
 * @example
 * authFor('paid'); // { tier: 'paid', identity: SUB, isAuthenticated: true }
 */
function authFor(tier, identity = SUB) {
  return { tier, identity, isAuthenticated: tier !== 'public' };
}

/**
 * Compute the Sessions key the rate limiter must use for a tier, identity, and instant.
 *
 * @param {Object} limits - Rate limits keyed by tier
 * @param {string} tier - Applied tier name
 * @param {string} identity - Rate-limit identity
 * @returns {{pk: string, windowStartMinutes: number, resetTimeMinutes: number}} Key and window
 * @example
 * keyFor(DEFAULT_LIMITS, 'paid', SUB).pk; // 64 hex characters
 */
function keyFor(limits, tier, identity) {
  const { windowStartMinutes, resetTimeMinutes } =
    TierCommon.computeWindowBoundaries(limits[tier].windowInMinutes, FIXED_NOW_MS);
  const pk = TierCommon.computeSessionKey({ tier, identity, windowStartMinutes, salt: 'test-salt-rate-limit-tiers' });
  return { pk, windowStartMinutes, resetTimeMinutes };
}

describe('Rate limiter: each tier has its own Sessions record', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Red test b (Requirement 9.1): the defect a user sees after a tier change
  it('starts a fresh count for private after paid in the same window (b)', async () => {
    const paid = await checkRateLimit({}, DEFAULT_LIMITS, authFor('paid'));
    expect(paid.allowed).toBe(true);
    expect(paid.headers['X-RateLimit-Remaining']).toBe('2999');
    const paidPk = table.dynamo.put.mock.calls[0][0].Item.pk;

    // A new Lambda container: nothing in memory, only the Sessions table
    cache.clear();
    const privateResult = await checkRateLimit({}, DEFAULT_LIMITS, authFor('private'));

    expect(privateResult.allowed).toBe(true);
    expect(privateResult.headers['X-RateLimit-Limit']).toBe('6000');
    expect(privateResult.headers['X-RateLimit-Remaining']).toBe('5999');
    expect(Number(privateResult.headers['X-RateLimit-Remaining']))
      .toBeLessThanOrEqual(Number(privateResult.headers['X-RateLimit-Limit']));
    expect(table.dynamo.put.mock.calls).toHaveLength(2);
    expect(table.dynamo.put.mock.calls[1][0].Item.pk).not.toBe(paidPk);
  });
});

describe('Rate limiter: a limit that is not positive refuses every request', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Red test c (Requirement 9.1): the first request of a window used to be allowed
  it('refuses the first request of a window when the public limit is 0 (c)', async () => {
    const limits = { ...DEFAULT_LIMITS, public: { limitPerWindow: 0, windowInMinutes: 60 } };

    const result = await checkRateLimit({}, limits, authFor('public', '203.0.113.7'));

    expect(result.allowed).toBe(false);
    expect(result.headers['X-RateLimit-Remaining']).toBe('0');
    expect(result.headers['X-RateLimit-Limit']).toBe('0');
    expect(result.headers['Retry-After']).toBeDefined();
    expect(createRateLimitResponse(result.headers, result.retryAfter).statusCode).toBe(429);
    const stored = [...table.items.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0].remaining).toBe(0);
  });
});

describe('Rate limiter: returning to an earlier tier continues its count', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('paid, private, paid gives 2999, 5999, 2998 with a cold cache each time', async () => {
    const seen = [];
    for (const tier of ['paid', 'private', 'paid']) {
      cache.clear();
      const result = await checkRateLimit({}, DEFAULT_LIMITS, authFor(tier));
      seen.push([result.headers['X-RateLimit-Limit'], result.headers['X-RateLimit-Remaining']]);
    }
    expect(seen).toEqual([['3000', '2999'], ['6000', '5999'], ['3000', '2998']]);
    expect(table.items.size).toBe(2);
  });

  it('gives the same counts with a warm cache, and keeps two cache entries', async () => {
    const seen = [];
    for (const tier of ['paid', 'private', 'paid']) {
      const result = await checkRateLimit({}, DEFAULT_LIMITS, authFor(tier));
      await result.dynamoPromise;
      seen.push([result.headers['X-RateLimit-Limit'], result.headers['X-RateLimit-Remaining']]);
    }
    expect(seen).toEqual([['3000', '2999'], ['6000', '5999'], ['3000', '2998']]);
    expect(cache.info().size).toBe(2);
  });

  it('keeps one cache entry per tier after a tier change without clearing the cache', async () => {
    await checkRateLimit({}, DEFAULT_LIMITS, authFor('paid'));
    await checkRateLimit({}, DEFAULT_LIMITS, authFor('private'));
    expect(cache.info().size).toBe(2);
  });
});

describe('Rate limiter: Remaining is never above Limit', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('caps the header at a lowered limit and does not rewrite the stored count', async () => {
    const { pk } = keyFor(DEFAULT_LIMITS, 'paid', SUB);
    table.items.set(pk, { pk, remaining: 5000, limit: 6000, ttl: 1 });

    const result = await checkRateLimit({}, DEFAULT_LIMITS, authFor('paid'));

    expect(result.allowed).toBe(true);
    expect(result.headers['X-RateLimit-Limit']).toBe('3000');
    expect(result.headers['X-RateLimit-Remaining']).toBe('3000');
    // Stored count was decremented by the request, not rewritten to the cap
    expect(table.items.get(pk).remaining).toBe(4999);
  });
});

describe.each([[0], [-5], [NaN]])('Rate limiter: a limit of %p refuses every request', (badLimit) => {
  let table;
  let limits;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
    limits = { ...DEFAULT_LIMITS, public: { limitPerWindow: badLimit, windowInMinutes: 60 } };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * Assert the refusal a client sees for a limit that is not positive.
   *
   * @param {Object} result - Result of checkRateLimit
   * @returns {void}
   * @example
   * expectRefused(await checkRateLimit({}, limits, auth));
   */
  function expectRefused(result) {
    expect(result.allowed).toBe(false);
    expect(result.headers['X-RateLimit-Limit']).toBe('0');
    expect(result.headers['X-RateLimit-Remaining']).toBe('0');
    expect(result.headers['Retry-After']).toBeDefined();
  }

  it('on the create path stores remaining 0', async () => {
    expectRefused(await checkRateLimit({}, limits, authFor('public', '203.0.113.7')));
    expect([...table.items.values()].map((item) => item.remaining)).toEqual([0]);
  });

  it('on an existing record makes no update and leaves the stored count', async () => {
    const { pk } = keyFor(limits, 'public', '203.0.113.7');
    table.items.set(pk, { pk, remaining: 10, limit: 50, ttl: 1 });

    expectRefused(await checkRateLimit({}, limits, authFor('public', '203.0.113.7')));

    expect(table.dynamo.update).not.toHaveBeenCalled();
    expect(table.items.get(pk).remaining).toBe(10);
  });

  it('on a cache hit makes no DynamoDB call and does not decrement the cache entry', async () => {
    const pk = (() => {
      const { pk: key, windowStartMinutes, resetTimeMinutes } = keyFor(limits, 'public', '203.0.113.7');
      cache.set(key, {
        remaining: 10, limit: 50, resetTimeMinutes, tier: 'public', windowStart: windowStartMinutes
      }, FIXED_NOW_MS + 60000);
      return key;
    })();

    const result = await checkRateLimit({}, limits, authFor('public', '203.0.113.7'));

    expectRefused(result);
    expect(table.dynamo.get).not.toHaveBeenCalled();
    expect(table.dynamo.update).not.toHaveBeenCalled();
    expect(table.dynamo.put).not.toHaveBeenCalled();
    expect(cache.get(pk).data.remaining).toBe(10);
  });

  it('on the fallback with a cached entry leaves the cached count', async () => {
    const { pk, windowStartMinutes, resetTimeMinutes } = keyFor(limits, 'public', '203.0.113.7');
    // Expired entry: the lookup misses but still returns the old data for the fallback
    cache.set(pk, {
      remaining: 10, limit: 50, resetTimeMinutes, tier: 'public', windowStart: windowStartMinutes
    }, FIXED_NOW_MS - 1);
    table.dynamo.get.mockRejectedValue(new Error('DynamoDB unavailable'));
    jest.spyOn(DebugAndLog, 'warn').mockImplementation(() => {});

    expectRefused(await checkRateLimit({}, limits, authFor('public', '203.0.113.7')));

    expect(table.dynamo.update).not.toHaveBeenCalled();
    expect(cache.get(pk).data.remaining).toBe(10);
  });

  it('on the fallback with no cached entry refuses', async () => {
    table.dynamo.get.mockRejectedValue(new Error('DynamoDB unavailable'));
    jest.spyOn(DebugAndLog, 'warn').mockImplementation(() => {});

    expectRefused(await checkRateLimit({}, limits, authFor('public', '203.0.113.7')));

    expect(table.dynamo.update).not.toHaveBeenCalled();
  });
});

describe('Rate limiter: an unknown tier gets the public limits and the public key', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads the same key as a public request and logs the public tier', async () => {
    const warn = jest.spyOn(DebugAndLog, 'warn').mockImplementation(() => {});
    const limits = { ...DEFAULT_LIMITS, public: { limitPerWindow: 1, windowInMinutes: 60 } };

    const first = await checkRateLimit({}, limits, authFor('gold'));
    expect(first.allowed).toBe(true);
    expect(first.headers['X-RateLimit-Limit']).toBe('1');
    const second = await checkRateLimit({}, limits, authFor('gold'));
    expect(second.allowed).toBe(false);

    cache.clear();
    await checkRateLimit({}, limits, authFor('public'));

    const keys = table.dynamo.get.mock.calls.map((call) => call[0].Key.pk);
    expect(new Set(keys).size).toBe(1);
    expect(warn).toHaveBeenCalledWith('Rate limit exceeded', expect.objectContaining({ tier: 'public' }));
  });
});

describe('Rate limiter: fails closed without a usable identity or salt', () => {
  let table;

  beforeEach(() => {
    cache.clear();
    table = createFakeSessionsTable();
    jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue(table.dynamo);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
    jest.spyOn(DebugAndLog, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * Assert that nothing was read, written, or keyed.
   *
   * @param {Object} result - Result of checkRateLimit
   * @param {Object} keySpy - Spy on TierCommon.computeSessionKey, or null
   * @returns {void}
   * @example
   * expectNoAccess(result, keySpy);
   */
  function expectNoAccess(result, keySpy) {
    expect(result.allowed).toBe(false);
    expect(result.headers['X-RateLimit-Remaining']).toBe('0');
    expect(table.dynamo.get).not.toHaveBeenCalled();
    expect(table.dynamo.put).not.toHaveBeenCalled();
    expect(table.dynamo.update).not.toHaveBeenCalled();
    if (keySpy) {
      expect(keySpy).not.toHaveBeenCalled();
    }
  }

  it.each([[null], [''], [42], [undefined]])('refuses identity %p before the key is computed', async (identity) => {
    const keySpy = jest.spyOn(TierCommon, 'computeSessionKey');

    const result = await checkRateLimit({}, DEFAULT_LIMITS, { tier: 'paid', identity, isAuthenticated: true });

    expectNoAccess(result, keySpy);
  });

  it.each([
    ['null', () => jest.spyOn(settings.sessionHashSalt, 'getValue').mockResolvedValue(null)],
    ['an empty string', () => jest.spyOn(settings.sessionHashSalt, 'getValue').mockResolvedValue('')],
    ['a rejected promise', () => jest.spyOn(settings.sessionHashSalt, 'getValue').mockRejectedValue(new Error('ssm down'))]
  ])('refuses when the salt is %s, without logging the identity', async (_name, arrange) => {
    arrange();
    const keySpy = jest.spyOn(TierCommon, 'computeSessionKey');

    const result = await checkRateLimit({}, DEFAULT_LIMITS, authFor('paid'));

    expectNoAccess(result, keySpy);
    expect(JSON.stringify(DebugAndLog.error.mock.calls)).not.toContain(SUB);
  });

  it('reports Limit 0 when it fails closed with a limit of 0', async () => {
    const limits = { ...DEFAULT_LIMITS, public: { limitPerWindow: 0, windowInMinutes: 60 } };

    const result = await checkRateLimit({}, limits, { tier: 'public', identity: null, isAuthenticated: false });

    expect(result.allowed).toBe(false);
    expect(result.headers['X-RateLimit-Limit']).toBe('0');
  });
});
