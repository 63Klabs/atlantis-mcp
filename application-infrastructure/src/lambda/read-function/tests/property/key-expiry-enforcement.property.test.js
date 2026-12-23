'use strict';
/**
 * Property tests for key expiry enforcement in the Read function's `resolveAuth`.
 *
 * Purpose: Show that the refusal and the write budget hold across generated records, not only
 * for the cases in `tests/unit/utils/auth-resolver.test.js`:
 *   CP7:  For any record whose Key state is `expired` or `malformed` (a stored `keyExpiresAt`
 *         that has passed, a Legacy record past its expiry, or an unparseable `keyExpiresAt`),
 *         `resolveAuth` returns the exact 401 body of Requirement 3.2, `AWS.dynamo.update` is
 *         never called, `resolveRecordTier` is never called, the result has no `keyExpiresAt`,
 *         and the one log line carries neither the pk nor the cognitoSub.
 *   CP9:  For any request with no key, an unknown key, or a refused key, the result has no
 *         `keyExpiresAt` and no response header named `X-MCP-Key-Expires` (resolver level; the
 *         handler level is in `tests/index.test.js`).
 *   CP13 (Read half): For any record with an active key, no update sent by the Read function
 *         (the renewal or the lapse write-back) names `keyExpiresAt`, `createdAt`, or
 *         `accountCreatedAt`.
 *
 * Setup: `@63klabs/cache-data` is mocked (DynamoDB and the SSM salt only). Each run fixes the
 * request time with `Date.now` so a Legacy key can be tested on both sides of the Grace date.
 * Every property runs 100 times, logs its seed (set FC_SEED to replay), and stops on the first
 * failure. Each run hashes a key with scrypt, so each test has a 120 s limit. No test spawns a process.
 *
 * Spec: 0-0-9-api-key-expiry-and-profile-updates (task 4.4)
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 4.5, 5.1, 5.5, 6.3, 18.2.
 */

const fc = require('fast-check');
const crypto = require('crypto');

// >! Only DynamoDB and the SSM salt are mocked; the Read function has no other AWS client here
jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), log: jest.fn(), info: jest.fn() },
    AWS: { dynamo: { get: jest.fn(), update: jest.fn(), put: jest.fn() } },
    CachedSsmParameter: jest.fn().mockImplementation(() => ({ getValue: jest.fn() }))
  }
}));

const { resolveAuth, TestHarness } = require('../../utils/auth-resolver');
const TierCommon = require('../../utils/tier-common');
const { tools: { AWS, DebugAndLog } } = require('@63klabs/cache-data');

const { apiKeyHashSalt } = TestHarness.getInternals();

const NUM_RUNS = 100;
const SEED = process.env.FC_SEED ? parseInt(process.env.FC_SEED, 10) : Date.now();
// Written to stderr: the shared jest.setup.js silences console.* unless VERBOSE_TESTS is set.
process.stderr.write(`[key-expiry-enforcement.property] fast-check seed: ${SEED} (replay with FC_SEED=${SEED})\n`);

/** Same options for every property: at least 100 runs, the logged seed, stop on first failure. */
const RUN_OPTIONS = { numRuns: NUM_RUNS, seed: SEED, endOnFailure: true };
const TEST_TIMEOUT_MS = 120000;

const { DAY_MS, DAY_SEC, KEY_LIFETIME_DAYS, LEGACY_KEY_GRACE_MS, KEY_STATE } = TierCommon;
const KEY_LIFETIME_MS = KEY_LIFETIME_DAYS * DAY_MS;

const SALT = 'property-test-salt-value';
const RAW_KEY = 'atl_keyexpiryproperty000000000000000';
const KEY_HASH = crypto.scryptSync(RAW_KEY, SALT, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
const PK = `KEY#${KEY_HASH}`;
const EXPIRED_BODY = '{"jsonrpc":"2.0","error":{"code":-32001,"message":"API key expired"}}';

/** Request times from 2026 to 2032, so both sides of the Grace date (2027-01-31) are drawn. */
const nowArb = fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2032, 0, 1) });
const tierArb = fc.constantFrom('registered', 'paid', 'private');
const subArb = fc.uuid();
const MARKER_PATTERN = /keyExpiresAt|createdAt|accountCreatedAt/;

/**
 * A tier end date relative to `now`: absent as null, lapsed, or still running.
 *
 * @param {number} nowMs - Request time
 * @param {number} offsetMs - Distance from `nowMs` in milliseconds (negative means lapsed)
 * @returns {string} ISO 8601 UTC timestamp
 */
function isoAt(nowMs, offsetMs) {
  return new Date(nowMs + offsetMs).toISOString();
}

/** Tier fields for a record: end date none, lapsed, or active; fallback none, valid, or lapsed. */
const tierFieldsArb = fc.record({
  tier: tierArb,
  endKind: fc.constantFrom('none', 'lapsed', 'active'),
  endOffsetMs: fc.integer({ min: 1, max: 400 * DAY_MS }),
  fallbackKind: fc.constantFrom('none', 'valid', 'lapsed'),
  fallbackTier: tierArb,
  ttlOffsetSec: fc.integer({ min: -10 * DAY_SEC, max: 200 * DAY_SEC })
}).map((f) => (nowMs) => {
  const item = {
    tier: f.tier,
    tierExpiresAt: f.endKind === 'none' ? null : isoAt(nowMs, f.endKind === 'lapsed' ? -f.endOffsetMs : f.endOffsetMs),
    ttl: Math.floor(nowMs / 1000) + f.ttlOffsetSec
  };
  if (f.fallbackKind !== 'none') {
    item.fallbackTier = f.fallbackTier;
    item.fallbackExpiresAt = isoAt(nowMs, f.fallbackKind === 'lapsed' ? -f.endOffsetMs : f.endOffsetMs);
  }
  return item;
});

/**
 * Values that are never a valid `keyExpiresAt`: other types, impossible dates, and text.
 * A final filter keeps only values the layer itself calls malformed, so the property tests the
 * refusal and does not restate the grammar.
 */
const malformedValueArb = fc.oneof(
  fc.integer(),
  fc.double({ noNaN: true }),
  fc.boolean(),
  fc.array(fc.string({ maxLength: 12 }), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 8 }), fc.string({ maxLength: 12 }), { maxKeys: 2 }),
  fc.string({ maxLength: 80 }),
  fc.string({ minLength: 30, maxLength: 80 }),
  fc.tuple(fc.integer({ min: 1971, max: 2099 }), fc.integer({ min: 13, max: 99 }), fc.integer({ min: 1, max: 28 }))
    .map(([y, m, d]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`),
  fc.constantFrom('2027-02-30', '2027-04-31', '2027-13-01', '')
).filter((value) => TierCommon.resolveKeyExpiry({ keyExpiresAt: value }, 0).state === KEY_STATE.MALFORMED);

/**
 * A refused record: `{ build(nowMs), nowMs }` where the record's Key state is `expired` or `malformed`.
 * Kinds: stored expiry that has passed (any distance from 0 ms), Legacy record past its expiry
 * (valid, malformed, or absent `createdAt`), and a malformed stored expiry.
 */
const refusedArb = fc.oneof(
  fc.record({
    kind: fc.constant('stored'),
    expiresAtMs: fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2031, 0, 1) }),
    sinceMs: fc.integer({ min: 0, max: 5 * 365 * DAY_MS })
  }).map(({ kind, expiresAtMs, sinceMs }) => ({
    kind,
    nowMs: expiresAtMs + sinceMs,
    extra: { keyExpiresAt: new Date(expiresAtMs).toISOString() }
  })),
  fc.record({
    kind: fc.constant('legacy'),
    createdMs: fc.option(fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2028, 0, 1) }), { nil: undefined }),
    malformedCreated: fc.boolean(),
    sinceMs: fc.integer({ min: 0, max: 3 * 365 * DAY_MS })
  }).map(({ kind, createdMs, malformedCreated, sinceMs }) => {
    // >! The expiry is max(createdAt + 120 d, GRACE) when createdAt parses, else GRACE
    const parsed = createdMs !== undefined && !malformedCreated;
    const expiresAtMs = parsed ? Math.max(createdMs + KEY_LIFETIME_MS, LEGACY_KEY_GRACE_MS) : LEGACY_KEY_GRACE_MS;
    const extra = {};
    if (createdMs !== undefined) {
      extra.createdAt = malformedCreated ? 'garbage' : new Date(createdMs).toISOString();
    }
    return { kind, nowMs: expiresAtMs + sinceMs, extra };
  }),
  fc.record({
    kind: fc.constant('malformed'),
    nowMs: nowArb,
    value: malformedValueArb
  }).map(({ kind, nowMs, value }) => ({ kind, nowMs, extra: { keyExpiresAt: value } }))
);

/**
 * An active record: a stored expiry in the future, or a Legacy record still inside its window.
 */
const activeArb = fc.oneof(
  fc.record({
    nowMs: nowArb,
    leftMs: fc.integer({ min: 1, max: KEY_LIFETIME_MS })
  }).map(({ nowMs, leftMs }) => ({ nowMs, extra: { keyExpiresAt: new Date(nowMs + leftMs).toISOString() } })),
  fc.record({
    createdMs: fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2028, 0, 1) }),
    beforeMs: fc.integer({ min: 1, max: 119 * DAY_MS })
  }).map(({ createdMs, beforeMs }) => {
    const expiresAtMs = Math.max(createdMs + KEY_LIFETIME_MS, LEGACY_KEY_GRACE_MS);
    return { nowMs: expiresAtMs - beforeMs, extra: { createdAt: new Date(createdMs).toISOString() } };
  })
);

/**
 * Resolve one request against a stored record at a fixed time.
 *
 * @param {Object} options - Request options
 * @param {number} options.nowMs - Value returned by Date.now()
 * @param {Object|null} options.item - Record returned by the mocked GetItem (null: unknown key)
 * @param {boolean} [options.withKey=true] - Whether the request carries an API key
 * @returns {Promise<Object>} The resolveAuth result
 */
async function resolveOnce({ nowMs, item, withKey = true }) {
  jest.spyOn(Date, 'now').mockReturnValue(nowMs);
  AWS.dynamo.get.mockReset();
  AWS.dynamo.update.mockReset();
  AWS.dynamo.update.mockResolvedValue({});
  AWS.dynamo.get.mockResolvedValue({ Item: item });
  for (const fn of ['error', 'warn', 'debug', 'log', 'info']) {
    DebugAndLog[fn].mockClear();
  }
  const event = {
    headers: withKey ? { authorization: `Bearer ${RAW_KEY}` } : {},
    requestContext: { identity: { sourceIp: '192.0.2.10' } }
  };
  const result = await resolveAuth(event, '192.0.2.10');
  // Let any un-awaited background write start before the caller inspects the mocks
  await new Promise(setImmediate);
  return result;
}

/**
 * Flatten every argument of every DebugAndLog call into one string.
 *
 * @returns {string} All logged text
 */
function allLoggedText() {
  const parts = [];
  for (const fn of ['error', 'warn', 'debug', 'log', 'info']) {
    for (const args of DebugAndLog[fn].mock.calls) {
      for (const arg of args) {
        parts.push(typeof arg === 'string' ? arg : JSON.stringify(arg));
      }
    }
  }
  return parts.join('\n');
}

/**
 * Check that a response carries no header named `X-MCP-Key-Expires`, whatever the case.
 *
 * @param {Object} [errorResponse] - An error response from resolveAuth
 * @returns {boolean} True when no such header is present
 */
function hasNoKeyExpiryHeader(errorResponse) {
  if (!errorResponse) {
    return true;
  }
  return Object.keys(errorResponse.headers || {}).every((name) => name.toLowerCase() !== 'x-mcp-key-expires');
}

describe('Key expiry enforcement (resolveAuth)', () => {

  beforeAll(() => {
    apiKeyHashSalt.getValue.mockResolvedValue(SALT);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    apiKeyHashSalt.getValue.mockResolvedValue(SALT);
  });

  /**
   * Validates: Requirements 3.1, 3.2, 3.3, 3.4
   *
   * CP7: a refused key gets the exact 401 body, no write, no tier resolution, no keyExpiresAt,
   * and one log line with no identifier.
   */
  it('CP7: an expired or malformed key is refused with the exact 401, no write, and no identifier in the log', async () => {
    await fc.assert(
      fc.asyncProperty(refusedArb, tierFieldsArb, subArb, async (refused, tierFor, sub) => {
        const resolveTier = jest.spyOn(TierCommon, 'resolveRecordTier');
        const item = { pk: PK, cognitoSub: sub, ...tierFor(refused.nowMs), ...refused.extra };

        const result = await resolveOnce({ nowMs: refused.nowMs, item });

        expect(result.error).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(result, 'keyExpiresAt')).toBe(false);
        expect(result.errorResponse.statusCode).toBe(401);
        expect(result.errorResponse.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(result.errorResponse.body).toBe(EXPIRED_BODY);
        expect(AWS.dynamo.update).not.toHaveBeenCalled();
        expect(AWS.dynamo.put).not.toHaveBeenCalled();
        expect(resolveTier).not.toHaveBeenCalled();

        const expectedLine = refused.kind === 'malformed' ? 'KEY_EXPIRY_MALFORMED' : 'API_KEY_EXPIRED';
        const level = refused.kind === 'malformed' ? 'warn' : 'info';
        expect(DebugAndLog[level]).toHaveBeenCalledTimes(1);
        expect(DebugAndLog[level].mock.calls[0][0].startsWith(`${expectedLine} `)).toBe(true);
        const text = allLoggedText();
        expect(text).not.toContain(PK);
        expect(text).not.toContain(KEY_HASH);
        expect(text).not.toContain(sub);
        expect(text).not.toContain(RAW_KEY);
        jest.restoreAllMocks();
        apiKeyHashSalt.getValue.mockResolvedValue(SALT);
      }),
      RUN_OPTIONS
    );
  }, TEST_TIMEOUT_MS);

  /**
   * Validates: Requirements 6.3
   *
   * CP9 (resolver level): no key, an unknown key, and a refused key never produce a
   * `keyExpiresAt` or an `X-MCP-Key-Expires` header.
   */
  it('CP9: no key, an unknown key, and a refused key never carry keyExpiresAt or X-MCP-Key-Expires', async () => {
    const scenarioArb = fc.oneof(
      nowArb.map((nowMs) => ({ kind: 'no-key', nowMs })),
      nowArb.map((nowMs) => ({ kind: 'unknown-key', nowMs })),
      refusedArb.map((refused) => ({ kind: 'refused', nowMs: refused.nowMs, extra: refused.extra }))
    );

    await fc.assert(
      fc.asyncProperty(scenarioArb, subArb, async (scenario, sub) => {
        let result;
        if (scenario.kind === 'no-key') {
          result = await resolveOnce({ nowMs: scenario.nowMs, item: null, withKey: false });
          expect(result.tier).toBe('public');
          expect(result.isAuthenticated).toBe(false);
        } else if (scenario.kind === 'unknown-key') {
          result = await resolveOnce({ nowMs: scenario.nowMs, item: null });
          expect(result.error).toBe(true);
          expect(JSON.parse(result.errorResponse.body).error.message).toBe('Invalid API key');
        } else {
          const item = { pk: PK, cognitoSub: sub, tier: 'paid', tierExpiresAt: null, ttl: 1, ...scenario.extra };
          result = await resolveOnce({ nowMs: scenario.nowMs, item });
          expect(result.error).toBe(true);
          expect(JSON.parse(result.errorResponse.body).error.message).toBe('API key expired');
        }

        expect(Object.prototype.hasOwnProperty.call(result, 'keyExpiresAt')).toBe(false);
        expect(hasNoKeyExpiryHeader(result.errorResponse)).toBe(true);
        jest.restoreAllMocks();
        apiKeyHashSalt.getValue.mockResolvedValue(SALT);
      }),
      RUN_OPTIONS
    );
  }, TEST_TIMEOUT_MS);

  /**
   * Validates: Requirements 4.5, 5.1, 5.5
   *
   * CP13 (Read half): for an active key, the renewal and the lapse write-back never name
   * `keyExpiresAt`, `createdAt`, or `accountCreatedAt`, in the expression, the names, or the values.
   */
  it('CP13: no update sent for an active key names keyExpiresAt, createdAt, or accountCreatedAt', async () => {
    let updatesSeen = 0;

    await fc.assert(
      fc.asyncProperty(activeArb, tierFieldsArb, subArb, async (active, tierFor, sub) => {
        const item = { pk: PK, cognitoSub: sub, ...tierFor(active.nowMs), ...active.extra };

        const result = await resolveOnce({ nowMs: active.nowMs, item });

        expect(result.isAuthenticated).toBe(true);
        expect(typeof result.keyExpiresAt).toBe('string');
        expect(AWS.dynamo.update.mock.calls.length).toBeLessThanOrEqual(1);
        for (const [params] of AWS.dynamo.update.mock.calls) {
          updatesSeen += 1;
          const written = [
            params.UpdateExpression,
            params.ConditionExpression,
            ...Object.keys(params.ExpressionAttributeNames || {}),
            ...Object.values(params.ExpressionAttributeNames || {}),
            ...Object.keys(params.ExpressionAttributeValues || {})
          ].join(' ');
          expect(written).not.toMatch(MARKER_PATTERN);
          expect(JSON.stringify(params)).not.toMatch(MARKER_PATTERN);
        }
        jest.restoreAllMocks();
        apiKeyHashSalt.getValue.mockResolvedValue(SALT);
      }),
      RUN_OPTIONS
    );

    // >! Guard against a vacuous pass: the generators must reach both the renewal and the write-back
    expect(updatesSeen).toBeGreaterThan(0);
  }, TEST_TIMEOUT_MS);
});
