# Design Document

## Overview

This design gives every tier its own rate-limit count. One new module in the existing `tier-common` layer, `rate-window.js`, holds the window computation, the tier resolution, the Sessions key, and the rule for the numbers a client sees. The Read function's rate limiter and the Auth function's profile service both call it, so the API and the profile page compute the same key. The key becomes an HMAC-SHA-256, keyed by the existing salt, over `rl2|${tier}|${windowStartMinutes}|${identity}`. `X-RateLimit-Remaining` and the profile's `remaining` are capped at the limit, and a limit that is not a positive number refuses every request and is reported as `0`.

[requirements.md](requirements.md) says what must be true. [PLAN.md](PLAN.md) holds the evidence and the locked decisions (D1 to D5, Q1 to Q14), and requirements.md adds R1 to R4. This document says what changes in each file, how it is tested, and how the agent verifies it on `test` and `beta`.

Paths are relative to the repository root. `LAMBDA` means `application-infrastructure/src/lambda`. Line numbers were read at `3e93dfe` on 2026-12-12; find each edit by its text.

### Design principles

1. **One rule, one place.** Window, tier resolution, key, and reported numbers are computed only in `LAMBDA/layers/tier-common/nodejs/rate-window.js`. The functions keep no copy (Requirement 1, Q4).
2. **The tier in the key is the tier whose limits apply.** `resolveTierLimits` returns the Applied tier, and every later step uses it (Requirement 3).
3. **Refuse when unsure.** No identity, no salt, or a limit that is not a positive number refuses the request. A missing layer module fails the cold start (Requirements 4.6, 7, 1.5).
4. **Change keys, not windows.** `computeWindowBoundaries` reproduces today's algorithm step for step, so every window start and reset is unchanged (Requirement 1.3).
5. **Tests show the defect first.** Three tests are written against today's code and fail for the defect before any code changes (Requirement 9.1).
6. **No infrastructure change.** Only the layer's description and comment change in `template.yml` (Requirement 8).

### What is not designed here

Validation and consolidation of the rate-limit settings, the unconditional `PutItem` race (spun off, Requirement 21), a PostDeploy check of `Remaining <= Limit`, the window boundary instant, the `decrementInDynamo` race on a deleted item, and anything on prod (Requirement 23.3).

### Re-check at design time (2026-12-12, `dev` at `3e93dfe`)

| Check | Result |
|-------|--------|
| Local suites, before any change | `layers/tier-common` 2 suites, 169 tests; `read-function` 197 suites, 2,361 tests; `auth-function` 45 suites, 559 tests; all passing. Installed: Jest 30.4.2, fast-check 3.23.2, `@jest/globals` present in all three, Node 24.15.0 |
| ESLint configs | `layers/tier-common`, `read-function`, and `auth-function` have identical `eslint.config.js` files, which already cover `*.jest.mjs` and accept `import.meta` |
| `*.jest.mjs` in Lambda packages | None yet. A probe test in `read-function` (deleted afterwards) showed that an ESM test can call `jest.mock('../config/settings', factory)` and then load `rate-limiter.js` with `createRequire(import.meta.url)`, and the mock applies to the module's own `require`. A probe in the layer showed `createRequire` and `import.meta.url` file reads work and pass lint |
| Auth function layer load | `auth-function/index.js:29-32` requires `./utils/tier-common` at module scope, so whatever the loader loads is loaded at cold start for every Auth event, including the PostConfirmation trigger. See "Differences from requirements.md", item 1 |
| Tests that depend on the old modules | As listed in Requirement 9.4, plus `auth-function/tests/property/profile-response.property.test.js`, which asserts that `remaining` equals the stored value for stored values up to 10,000. The cap breaks it. See "Differences from requirements.md", item 2 |
| Known-answer vectors | Computed twice for the table in "Data Models": with Node `crypto.createHmac` and with `openssl dgst -sha256 -hmac`. Both gave the same keys. Window starts were computed with a verbatim copy of today's `nextIntervalInMinutes` |
| `resolveRecordTier` for an unknown stored tier | Returns the stored tier unchanged when there is no end date (`effective-tier.js:220-230`), so `gold` reaches the rate-limit lookup as `gold` |
| Background write | `read-function/index.js:168-169` and `:198-199` await `dynamoPromise` before returning, so a request's DynamoDB decrement finishes before the response. The live check's profile read sees it |
| Profile API base | The profile page builds its URLs from `API_BASE_URL`, which `postdeploy-scripts/apply-settings.js:221` sets to `https://<rest-api-id>.execute-api.<region>.amazonaws.com/<stage>/mcp` |

## Architecture

### Request path after the change

```mermaid
sequenceDiagram
    participant C as Client
    participant R as Read function
    participant T as tier-common layer (rate-window.js)
    participant S as Sessions table
    C->>R: POST mcp/v1 (key or none)
    R->>R: resolveAuth gives effective tier and identity
    R->>T: resolveTierLimits(limits, tier)
    T-->>R: Applied tier, limit, window
    R->>T: computeWindowBoundaries(window, Date.now())
    R->>T: computeSessionKey({ Applied tier, identity, window start, salt })
    T-->>R: pk (64 hex)
    alt limit is a Positive limit
        R->>S: GetItem pk, then UpdateItem (decrement) or PutItem (remaining = limit - 1)
    else limit is 0, negative, or NaN
        R->>S: GetItem pk, then PutItem (remaining = 0) only when no record exists
        R-->>C: 429, X-RateLimit-Limit 0, X-RateLimit-Remaining 0
    end
    R->>T: computeReportedCounts(remaining, limit)
    R-->>C: X-RateLimit-Limit, X-RateLimit-Remaining (never above Limit)
```

The Auth function's `GET mcp/auth/profile` follows the same four layer calls with the effective tier from the Users record and the identity `cognitoSub`, and reads the record with `GetItem` only.

### Module dependencies

```text
layers/tier-common/nodejs/
  ├── effective-tier.js   (tier end-date rule, unchanged)
  └── rate-window.js      (new: window, tier limits, Sessions key, reported counts)
        │
        ├── read-function/utils/tier-common.js  (loader: both modules, one object)
        │     ├── utils/auth-resolver.js   (effective tier, unchanged)
        │     └── utils/rate-limiter.js    (window, key, counts)
        │
        └── auth-function/utils/tier-common.js  (identical loader)
              ├── index.js                 (loads at cold start, unchanged)
              ├── services/voucher-redeem.js (unchanged)
              └── services/profile.js      (effective tier, window, key, counts)
```

### How a request is decided

`L` is the Applied tier's Limit. "Positive" means `L > 0` (so `0`, negatives, and `NaN` are not). The cache hit condition is today's (`cache === 1` and the entry's `windowStart` equals the current window start); no tier comparison is added (Requirement 4.5).

| Path | Positive `L` | `L` not positive (R3 B) |
|------|--------------|--------------------------|
| No identity, or no salt | `failClosed`, no read or write | same |
| Cache hit | As today: allowed when cached `remaining > 0`; decrement the cache; background `decrementInDynamo` | Refused. No cache decrement, no DynamoDB call |
| Cache miss, record exists | `decrementInDynamo` decides | Refused. No `decrementInDynamo` |
| Cache miss, no record | `createInDynamo`: allowed, stores `L - 1` | `createInDynamo`: refused, stores `0` |
| DynamoDB error, cached entry | As today: allowed when cached `remaining > 0` | Refused, cached count unchanged |
| DynamoDB error, no cached entry | Allowed, `remaining = L - 1` | Refused, `remaining = 0` |

Headers on every path come from `computeReportedCounts(remaining, L)`. The stored and cached counts are never rewritten to apply the cap (Requirement 6.6).

## Components and Interfaces

### 1. Shared module `rate-window.js` (Requirements 1, 2, 3, 6)

File: `LAMBDA/layers/tier-common/nodejs/rate-window.js` (the name PLAN.md proposed). CommonJS, 2-space indentation, `'use strict'`, like `effective-tier.js`. It requires only `crypto`.

#### Exports

| Export | Returns | Throws |
|--------|---------|--------|
| `computeWindowBoundaries(windowInMinutes, nowMs)` | `{ windowStartMinutes, resetTimeMinutes }` | Never. `0` or `NaN` windows give `NaN`, as today |
| `resolveTierLimits(limits, tier)` | `{ tier, limitPerWindow, windowInMinutes }`, where `tier` is the Applied tier | `TypeError` when `limits` is not an object, has no own `public` entry, or the chosen entry is not an object |
| `computeSessionKey({ tier, identity, windowStartMinutes, salt })` | 64 lowercase hex characters | `TypeError` naming the input when `salt`, `identity`, or `tier` is not a non-empty string, `tier` contains a pipe character, or `windowStartMinutes` is not an integer. No message contains a value |
| `computeReportedCounts(remaining, limitPerWindow)` | `{ limit, remaining }`, both non-negative integers | Never |

`computeReportedCounts` is not in Requirement 1.1. It holds Requirements 6.1 to 6.3 and 6.5 in one place, so the header and the profile cannot apply different rules (see "Additions beyond requirements.md").

#### Code

The code below is the design. JSDoc is shortened here; the implementation carries full JSDoc with `@param`, `@returns`, `@throws`, and at least one `@example` on every export (Requirement 1.4).

```javascript
'use strict';

/**
 * tier-common Lambda Layer: the rate-limit window, tier limits, and Sessions key rule.
 *
 * Used by the Read Function's rate limiter (writes the Sessions record) and the Auth
 * Function's profile service (reads it), so both compute the same window and key.
 * Pure: no AWS SDK, no I/O, no logging. The clock is read only through `nowMs`.
 *
 * @module tier-common/rate-window
 */

const crypto = require('crypto');

const MS_PER_MINUTE = 60 * 1000;
/** Version tag at the start of every key input. A new input format needs a new tag. */
const SESSION_KEY_VERSION = 'rl2';
/** Field separator in the key input. Never allowed inside `tier`. */
const KEY_SEPARATOR = '|';
/** Tier whose limits apply when the requested tier is not configured. */
const FALLBACK_TIER = 'public';

function computeWindowBoundaries(windowInMinutes, nowMs) {
  // Same steps as rate-limiter.js nextIntervalInMinutes before this spec: round now up to a
  // whole minute, then up to the next multiple of the window measured from the epoch (UTC).
  // At hh:00:00.000 the reset equals now, so that instant belongs to the earlier window.
  const nowMinutes = Math.ceil(nowMs / MS_PER_MINUTE);
  const windowMs = windowInMinutes * MS_PER_MINUTE;
  const nowRounded = new Date(nowMinutes * MS_PER_MINUTE);
  const reset = new Date(Math.ceil(nowRounded.getTime() / windowMs) * windowMs);
  const resetTimeMinutes = Math.ceil(reset.getTime() / MS_PER_MINUTE);
  return { windowStartMinutes: resetTimeMinutes - windowInMinutes, resetTimeMinutes };
}

function resolveTierLimits(limits, tier) {
  if (limits === null || typeof limits !== 'object') {
    throw new TypeError('resolveTierLimits: limits must be an object');
  }
  // >! Own-property check only, so names such as __proto__, constructor, or toString never
  // >! select inherited values. An unknown, empty, or non-string tier gets the public limits,
  // >! and the returned tier names the limits applied, so the key never carries another name.
  const isConfigured = typeof tier === 'string' && tier !== ''
    && Object.prototype.hasOwnProperty.call(limits, tier);
  const appliedTier = isConfigured ? tier : FALLBACK_TIER;
  if (!Object.prototype.hasOwnProperty.call(limits, appliedTier)) {
    throw new TypeError('resolveTierLimits: limits has no public tier');
  }
  const config = limits[appliedTier];
  if (config === null || typeof config !== 'object') {
    throw new TypeError('resolveTierLimits: tier configuration must be an object');
  }
  return {
    tier: appliedTier,
    limitPerWindow: config.limitPerWindow,
    windowInMinutes: config.windowInMinutes
  };
}

function requireNonEmptyString(value, name) {
  // >! The message names the input and never includes its value (identity and salt are secret)
  if (typeof value !== 'string' || value === '') {
    throw new TypeError(`computeSessionKey: ${name} must be a non-empty string`);
  }
}

function computeSessionKey({ tier, identity, windowStartMinutes, salt } = {}) {
  requireNonEmptyString(salt, 'salt');
  requireNonEmptyString(identity, 'identity');
  requireNonEmptyString(tier, 'tier');
  // >! A separator inside the tier would let two different inputs give the same string.
  // >! The window start is an integer and the identity is the last field, so with this
  // >! check the input string is unambiguous.
  if (tier.includes(KEY_SEPARATOR)) {
    throw new TypeError('computeSessionKey: tier must not contain "|"');
  }
  if (!Number.isInteger(windowStartMinutes)) {
    throw new TypeError('computeSessionKey: windowStartMinutes must be an integer');
  }
  // >! HMAC keyed by the salt: without the salt nobody can compute or correlate keys, and the
  // >! identity (Cognito sub or client address) is never stored in clear text.
  const input = [SESSION_KEY_VERSION, tier, String(windowStartMinutes), identity].join(KEY_SEPARATOR);
  return crypto.createHmac('sha256', salt).update(input, 'utf8').digest('hex');
}

function computeReportedCounts(remaining, limitPerWindow) {
  // >! A limit that is not a positive finite number is reported as 0 (requirements R2 B).
  const limit = Number.isFinite(limitPerWindow) && limitPerWindow > 0 ? Math.floor(limitPerWindow) : 0;
  // >! Remaining never exceeds Limit and is never negative; NaN or undefined becomes 0.
  const capped = Math.max(0, Math.min(remaining, limit));
  return { limit, remaining: Number.isFinite(capped) ? Math.floor(capped) : 0 };
}

module.exports = {
  computeWindowBoundaries,
  resolveTierLimits,
  computeSessionKey,
  computeReportedCounts
};
```

Notes:

- `Math.min(undefined, n)` and `Math.min(NaN, n)` are `NaN`, so a missing or broken stored `remaining` reports `0`.
- `Math.floor` matters only for non-integer limits, which `parseInt` in both settings files cannot produce.
- `computeWindowBoundaries` keeps today's `new Date(...).getTime()` steps so that inputs outside the `Date` range give `NaN`, as today. The `offsetInMinutes` argument of `nextIntervalInMinutes` was always `0` and is not carried over.
- No export name overlaps `effective-tier.js`; a layer test asserts it, because the loaders merge both modules into one object.

### 2. Loaders `utils/tier-common.js` (Requirements 1.5, 1.6)

Both `LAMBDA/read-function/utils/tier-common.js` and `LAMBDA/auth-function/utils/tier-common.js` become this file, byte for byte:

```javascript
'use strict';

/**
 * Loader for the `tier-common` Lambda Layer: the tier end-date rule (`effective-tier.js`) and
 * the rate-limit window and Sessions key rule (`rate-window.js`).
 *
 * Neither function declares the layer as an npm dependency; the layer is attached at runtime
 * and extracted to `/opt/nodejs`. This module is identical in the Read Function and the Auth
 * Function (specs 0-0-7-lapsed-tier-downgrade, Design 5, and
 * 0-0-8-rate-limit-record-shared-across-tiers).
 *
 * @module utils/tier-common
 */

/**
 * Lambda mount path for layer modules. Tests override it with `TIER_COMMON_LAYER_PATH`
 * (set in each function's `jest.setup.js`) so the real layer modules load locally.
 *
 * @constant {string}
 */
const DEFAULT_TIER_COMMON_LAYER_PATH = '/opt/nodejs';

/**
 * Load both tier-common layer modules and return their exports as one object.
 *
 * Fails the cold start when either module is missing: there is deliberately no local
 * fallback copy (spec 0-0-7-lapsed-tier-downgrade, Requirement 6.6).
 *
 * @returns {Object} The exports of effective-tier.js and rate-window.js
 * @throws {Error} When a module cannot be resolved
 * @example
 * const TierCommon = require('./tier-common');
 * TierCommon.computeEffectiveTier('paid', '2026-01-01T00:00:00Z').tier; // 'registered'
 * TierCommon.resolveTierLimits(limits, 'gold').tier; // 'public'
 */
function loadTierCommon() {
  // >! Base path from a fixed env var with a safe default; the module names are constants,
  // >! never request input, so this is not a dynamic-require injection risk.
  const base = process.env.TIER_COMMON_LAYER_PATH || DEFAULT_TIER_COMMON_LAYER_PATH;
  const effectiveTier = require(`${base}/effective-tier`);
  const rateWindow = require(`${base}/rate-window`);
  return Object.assign({}, effectiveTier, rateWindow);
}

module.exports = loadTierCommon();
```

The result is a plain, unfrozen object, as today's loader result is, so `jest.spyOn(TierCommon, 'computeSessionKey')` works in tests. Callers use `TierCommon.<name>(...)` at call time, never destructure at require time, so a spy sees the call. Every `effective-tier.js` export keeps its name and behavior (Requirement 1.6). `jest.setup.js` in both functions already sets `TIER_COMMON_LAYER_PATH` and needs no change.

### 3. Read function `utils/rate-limiter.js` (Requirements 3.3, 4, 6, 7)

#### Removed

`convertFromMinutesToMilli`, `convertFromMilliToMinutes`, `nextIntervalInMinutes`, `hashClientIdentifier`, the `crypto` require, and those four names in `TestHarness.getInternals()` and its JSDoc. `TestHarness` keeps `RateLimitCache`, `fetchFromDynamo`, `decrementInDynamo`, `createInDynamo`, and `cache` (Requirement 4.2 allows either removal or re-export; removal leaves one copy).

#### Added at the top

```javascript
// >! Window, tier limits, Sessions key, and reported counts come from the tier-common layer,
// >! the same code the Auth function's profile uses. A missing layer module fails the cold start.
const TierCommon = require('./tier-common');

const MS_PER_MINUTE = 60 * 1000;
```

#### `createInDynamo(pk, limitPerWindow, ttl)` (Requirements 7.1, 7.2)

```javascript
async function createInDynamo(pk, limitPerWindow, ttl) {
  // >! A limit that is not a positive number refuses even the first request of a window (D4).
  // >! NaN > 0 and negative > 0 are false. The stored count is never negative or NaN.
  const allowed = limitPerWindow > 0;
  const remaining = allowed ? limitPerWindow - 1 : 0;
  await AWS.dynamo.put({
    TableName: settings.dynamoDbSessionsTable,
    Item: { pk, remaining, limit: allowed ? limitPerWindow : 0, ttl }
  });
  return { remaining, allowed };
}
```

The stored `limit` attribute is `0` for a refused create, because DynamoDB cannot store `NaN` and the profile does not read the attribute. The `PutItem` stays unconditional (Requirement 4.8).

#### `failClosed(limitPerWindow, resetTimeMs, resetTimeSec)` (Requirements 4.6, 6.4, 6.5)

Unchanged except the Limit header: `'X-RateLimit-Limit': String(TierCommon.computeReportedCounts(0, limitPerWindow).limit)`. `X-RateLimit-Remaining` stays `'0'`.

#### `checkRateLimit(event, limits, authInfo)`

The signature and return shape do not change. The body becomes:

```javascript
async function checkRateLimit(event, limits, authInfo) {
  // >! One tier-resolution step: the Applied tier names the limits used, and it is the tier
  // >! that goes into the key, the cache entry, and the log line (Requirement 3.3).
  const requestedTier = authInfo ? authInfo.tier : undefined;
  const { tier, limitPerWindow, windowInMinutes } = TierCommon.resolveTierLimits(limits, requestedTier);
  // >! A limit of 0, a negative limit, or NaN refuses every request on every path (D4, R3 B)
  const hasPositiveLimit = limitPerWindow > 0;

  // >! The identity is whatever the auth resolver decided: the Cognito sub for authenticated
  // >! requests, the normalized client address for public ones, or null. Anything that is not
  // >! a non-empty string fails closed. The limiter never reads a request header.
  const rawId = authInfo && typeof authInfo.identity === 'string' && authInfo.identity !== ''
    ? authInfo.identity : null;

  const { windowStartMinutes, resetTimeMinutes } =
    TierCommon.computeWindowBoundaries(windowInMinutes, Date.now());
  const resetTimeMs = resetTimeMinutes * MS_PER_MINUTE;
  const resetTimeSec = Math.floor(resetTimeMs / 1000);

  if (!rawId) { /* unchanged log line and failClosed */ }
  // salt lookup unchanged, then:
  if (typeof salt !== 'string' || salt === '') { /* unchanged log line and failClosed */ }

  const pk = TierCommon.computeSessionKey({ tier, identity: rawId, windowStartMinutes, salt });
  const cached = cache.get(pk);
  const ttlSec = resetTimeSec + 300;
  // ... decision table above ...
  const reported = TierCommon.computeReportedCounts(remaining, limitPerWindow);
  const headers = {
    'X-RateLimit-Limit': String(reported.limit),
    'X-RateLimit-Remaining': String(reported.remaining),
    'X-RateLimit-Reset': String(resetTimeSec)
  };
  // refusal branch and allowed branch unchanged; the 'Rate limit exceeded' log carries the
  // Applied tier and the configured limit, never the identity, salt, or key
}
```

The decision table in "Architecture" maps to code as follows. Only the lines marked "new" differ from today.

```javascript
  if (cached.cache === 1 && cached.data && cached.data.windowStart === windowStartMinutes) {
    remaining = cached.data.remaining;
    allowed = hasPositiveLimit && remaining > 0;                       // new: limit gate
    if (allowed) { /* unchanged: decrement cache, background decrementInDynamo */ }
  } else {
    try {
      const item = await fetchFromDynamo(pk);
      if (item && item.remaining !== undefined) {
        if (hasPositiveLimit) {                                         // new
          const result = await decrementInDynamo(pk, ttlSec, limitPerWindow);
          remaining = result.remaining;
          allowed = result.allowed;
        } else {                                                        // new
          remaining = item.remaining;
          allowed = false;
        }
      } else {
        const result = await createInDynamo(pk, limitPerWindow, ttlSec);
        remaining = result.remaining;
        allowed = result.allowed;
      }
    } catch (err) {
      DebugAndLog.warn('Rate limiter: DynamoDB unavailable, falling back to in-memory', { error: err.message });
      if (cached.data && cached.data.remaining !== undefined) {
        remaining = hasPositiveLimit ? Math.max(0, cached.data.remaining - 1) : cached.data.remaining; // new
        allowed = hasPositiveLimit && cached.data.remaining > 0;      // new: limit gate
      } else {
        allowed = hasPositiveLimit;                                     // new (D4)
        remaining = allowed ? limitPerWindow - 1 : 0;                   // new (D4)
      }
    }
    cache.set(pk, { remaining, limit: limitPerWindow, resetTimeMinutes, tier, windowStart: windowStartMinutes }, resetTimeMs);
  }
```

Behavior that follows:

- A user moving from tier A to tier B gets a different `pk`, so the cache misses and DynamoDB has no record for B: a fresh count with B's limit. Returning to A computes A's `pk` again and continues A's record (Requirements 4.3, 4.4).
- A limit lowered below a stored `remaining` is capped in the header only (Requirements 6.1, 6.6). Because the stored count is still decremented, the header shows the cap until the stored count drops below it.
- A record created before a limit became non-positive stops allowing from the next request (Requirement 7.7). The limit check uses the Applied tier's current limit, never the stored or cached `limit` (Requirement 7.8).
- A window length of `0` or a non-numeric window gives a `NaN` window start, and `computeSessionKey` throws. The handler's catch returns `500`. Today such a window makes every `PutItem` fail on a `NaN` `ttl` and falls back to allowing each request, so the new behavior refuses where today's lets requests through. Window validation stays out of scope (Requirement 23.3).

### 4. Auth function `services/profile.js` (Requirements 3.4, 5, 6.2, 6.5)

Remove `require('../utils/window-calculator')`. `TierCommon` is already required. `getProfile(email, cognitoSub)` becomes:

```javascript
async function getProfile(email, cognitoSub) {
  // >! The Sessions identity is only the authenticated Cognito sub from the validated JWT.
  // >! Without one, refuse before any Users or Sessions read (SEC-REQ-5.1-SEM-306-1).
  if (typeof cognitoSub !== 'string' || cognitoSub === '') {
    const error = new Error('Unauthorized');
    error.statusCode = 401;
    throw error;
  }

  // Users lookup, resolveRecordTier, and the TIER_EXPIRY_MALFORMED warnings: unchanged
  const effectiveTier = resolution.tier;

  // >! Same tier resolution as the Read function: an unknown stored tier gets the public limits
  // >! instead of a 500, and the key names the tier whose limits apply (Requirement 3.4)
  const applied = TierCommon.resolveTierLimits(Config.settings().rateLimits, effectiveTier);
  const sessionSalt = await Config.settings().ssm.sessionHashSalt.getValue();
  const { windowStartMinutes, resetTimeMinutes } =
    TierCommon.computeWindowBoundaries(applied.windowInMinutes, Date.now());
  // >! Same key function as the Read function, so the profile reads the record the API writes
  const sessionPk = TierCommon.computeSessionKey({
    tier: applied.tier, identity: cognitoSub, windowStartMinutes, salt: sessionSalt
  });
  const sessionRecord = await UserDao.getSessionRecord(sessionPk);
  // >! No record: the user has made no request for this tier in this window
  const storedRemaining = sessionRecord ? sessionRecord.remaining : applied.limitPerWindow;
  const reported = TierCommon.computeReportedCounts(storedRemaining, applied.limitPerWindow);

  return {
    email: userRecord.email,
    tier: effectiveTier,                       // R4 B: the effective tier, as today
    tierExpiresAt: userRecord.tierExpiresAt || null,
    createdAt: userRecord.createdAt,
    rateLimits: {
      limit: reported.limit,
      remaining: reported.remaining,
      windowResetAt: resetTimeMinutes * 60,
      windowMinutes: applied.windowInMinutes
    }
  };
}
```

`controllers/profile.js` already maps `statusCode === 401` to `401 { error: 'Unauthorized' }`, so no controller change is needed. The JWT validator returns the token's `sub`, so a real request always passes the check; the check guards against a future caller. A missing or non-string salt makes `computeSessionKey` throw before `getSessionRecord`, and the controller returns `500` (no Sessions read). The JSDoc workflow list in `getProfile` changes to name the layer calls.

### 5. Deleted file

`LAMBDA/auth-function/utils/window-calculator.js` is deleted with `git rm` (Requirement 5.2). After the change, `grep -rn "window-calculator" LAMBDA/auth-function --include=*.js --include=*.mjs | grep -v node_modules` prints nothing.

### 6. Template and package descriptions (Requirements 1.7, 8.1, 10.5)

`application-infrastructure/template.yml`, the comment above `TierCommonLayer` (`:793-798`) and `Description` (`:803`):

```yaml
  # -- tier-common Layer --
  # The shared tier rules for the Read and Auth functions: the tier end-date rule
  # (effective-tier.js, spec 0-0-7-lapsed-tier-downgrade) and the rate-limit window and
  # Sessions key rule (rate-window.js, spec 0-0-8-rate-limit-record-shared-across-tiers).
  # Attached to the Read Function (request tier, renewal, downgrade, rate limiter) and the
  # Auth Function (profile, voucher redemption). Loaded from /opt/nodejs, with a
  # TIER_COMMON_LAYER_PATH override for tests. Code only: no standing cost,
  # no IAM, so it is attached unconditionally.
  TierCommonLayer:
    Type: AWS::Serverless::LayerVersion
    Properties:
      LayerName: !Sub '${Prefix}-${ProjectId}-${StageId}-TierCommon'
      Description: "Shared tier rules: tier end date, rate-limit window and key (read-function + auth-function)."
```

Nothing else in `template.yml` changes. `read-function/tests/unit/architecture/users-table-access.test.js` checks L1 to L3 do not read the description and pass unchanged (Requirement 8.2).

`LAMBDA/layers/tier-common/package.json` `description`: `"Shared Lambda Layer holding the tier rules used by the read-function and auth-function: the tier end-date rule (effective tier, expiry state, remembered lower tier) and the rate-limit window and Sessions key rule."` `"main"` stays `"nodejs/effective-tier.js"`. No dependency changes, so `package-lock.json` is untouched.

### 7. Documentation (Requirement 10)

| File | Change |
|------|--------|
| `application-infrastructure/src/static/public/docs/rate-limits/index.html:21` | Description becomes: `Request limits for each access tier. Limits reset in fixed windows aligned to UTC: hourly windows start on the hour, and daily windows start at 00:00 UTC.` |
| Same file, "How it works" list | New item after the "Authenticated tiers" item: `<li>Each tier has its own count. When your tier changes, requests count against the new tier's limit from a fresh count. If you return to an earlier tier in the same window, that tier's count continues.</li>` |
| `ARCHITECTURE.md:250` | Delete the `window-calculator.js` line; the `rate-limit-config.js` line above it becomes the last entry and its `├──` becomes `└──` |
| `ARCHITECTURE.md:343-375` | See "ARCHITECTURE.md layer section" below |
| `ARCHITECTURE.md:673-675` (Sessions box) | Replace the three lines from "Stores per-client" with the five lines below |
| `docs/developer/client-address.md:38` | `The key goes into the Sessions table key with the tier and the window start: computeSessionKey in the tier-common layer (rate-window.js) computes an HMAC-SHA-256 keyed by the salt, so the address text is not stored. Each tier has its own key.` (with `computeSessionKey`, `tier-common`, and `rate-window.js` in backticks) |
| `docs/admin-ops/user-management.md`, after the "Tier behavior" table (`:147`) | The paragraph below |

Sessions box lines (inner width unchanged, each line padded to the closing `│`):

```text
│  Stores per-client rate limit counters with atomic updates.         │
│  One record per identity, tier, and window. Key: HMAC-SHA-256,      │
│  keyed by the session hash salt, of rl2|tier|window start|identity  │
│  (64 hex). A tier change starts a fresh count for the new tier.     │
│  TTL auto-cleans expired windows.                                   │
```

User-management paragraph:

```markdown
**Rate-limit counts per tier.** Each tier has its own count in each window. A tier change, whether by hand, by voucher, or by a lapse, starts a fresh count for the new tier. Returning to an earlier tier in the same window continues that tier's count. A tier whose `MCP_*_RATE_LIMIT` setting is `0` (or negative, or not a number) refuses every request of that tier, and `X-RateLimit-Limit` and the profile then show `0`.
```

#### ARCHITECTURE.md layer section

The first paragraph's opening becomes: "A Lambda Layer, `layers/tier-common/`, shared by the Read Lambda and the Auth Lambda, holding the shared tier rules: the one rule for reading a user's tier end date (`effective-tier.js`) and the rate-limit window and Sessions key rule (`rate-window.js`)." The loader sentence becomes "a `utils/tier-common.js` loader in each function that requires both modules from `${TIER_COMMON_LAYER_PATH || '/opt/nodejs'}` and returns their exports as one object". "The module is pure" becomes "Both modules are pure". After the existing export table, add:

```markdown
`rate-window.js` exists so that the Read Lambda's rate limiter, which writes the Sessions record, and the Auth Lambda's profile, which reads it, cannot compute different keys (spec 0-0-8-rate-limit-record-shared-across-tiers).

| Export | Purpose |
|--------|---------|
| `resolveTierLimits(limits, tier)` | The Applied tier and its limits. An unknown, empty, or inherited name (`__proto__`, `toString`) resolves to `public` |
| `computeWindowBoundaries(windowInMinutes, nowMs)` | Window start and reset in minutes since the epoch, aligned to UTC multiples of the window. `hh:00:00.000` belongs to the earlier window |
| `computeSessionKey({ tier, identity, windowStartMinutes, salt })` | HMAC-SHA-256 keyed by the salt over `rl2\|tier\|windowStartMinutes\|identity`, 64 hex characters |
| `computeReportedCounts(remaining, limitPerWindow)` | The `Limit` and `Remaining` a client sees: `Remaining` is never above `Limit`, and a limit that is not a positive number is reported as `0` |
```

The dependency diagram gets a second root:

```text
layers/tier-common/nodejs/rate-window.js
  │
  ├── read-function/utils/rate-limiter.js
  │     (Sessions key, window, and reported counts for every MCP request)
  │
  └── auth-function/services/profile.js
        (the same key and counts on the profile page)
```

#### Documents confirmed unchanged (Requirement 10.6)

`DEPLOYMENT.md`, `docs/end-user/` (including `troubleshooting/README.md:88-104`, which shows the three headers and links the rate-limits page), and the other `docs/developer/` pages. The agent re-runs `grep -rn "hashClientIdentifier\|window-calculator\|nextIntervalInMinutes\|rolling window" --include=*.md --include=*.html . | grep -v node_modules | grep -v '^./.kiro/specs/'` after the edits; it must print nothing. The result goes in the Record.

### 8. Changelog entry (Requirement 11)

Under `### Fixed` in `## v0.0.8 (unreleased)`, after the existing entries in that category. One entry, components in the title, details in sub-bullets:

```markdown
- **`read-function`, `auth-function`, `tier-common` layer: each tier has its own rate-limit count** - A user's rate-limit count was stored in one record per window with no tier in its key, so after a tier change (voucher, admin change, or a lapse, including a lapsed `private` tier restoring `paid`) the user kept counting down the old tier's record, and `X-RateLimit-Remaining` could be above `X-RateLimit-Limit`. Each tier now has its own count: a tier change starts a fresh count for the new tier, and returning to an earlier tier in the same window continues that tier's count. `X-RateLimit-Remaining` and the profile's `remaining` are never above the limit. Affects v0.0.3 through v0.0.7. No user or operator action is needed. [Spec: 0-0-8-rate-limit-record-shared-across-tiers](.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/)
  - A limit of `0` (or a negative or non-numeric `MCP_*_RATE_LIMIT`) now refuses every request of that tier from the next request on, including the first request of a window, and `X-RateLimit-Limit` and the profile then show `0`. Before, the first request of each window was allowed. Affects v0.0.1 through v0.0.7.
  - At deployment every client, including public clients, starts one fresh window. On PROD-type stages, during the Read function's gradual shift (about 30 minutes), a client's requests may count against both the old and the new key, so it can get up to about twice its limit in that period, and the profile can show a different count from the API.
  - The window and key computation moved into the `tier-common` layer (`rate-window.js`), used by both functions. `auth-function/utils/window-calculator.js` was removed.
```

Requirement 11.5 asks the entry to end with the spec link. The convention puts the link at the end of the first line, and sub-bullets follow; this design follows the convention and treats the first line as the entry's end. If the owner reads 11.5 as "the last text of the entry", the link moves after the last sub-bullet. Recorded under "Differences from requirements.md".

## Data Models

### Sessions record

Unchanged attributes: `pk` (String), `remaining` (Number), `limit` (Number), `ttl` (Number, window end in seconds + 300). Only `pk`'s computation changes, and a refused create stores `remaining: 0, limit: 0`.

| | Before | After |
|-|--------|-------|
| `pk` | `sha256(identity + windowStartMinutes + salt)` hex | HMAC-SHA-256 keyed by the salt over `rl2\|tier\|windowStartMinutes\|identity`, hex |
| Records per identity and window | 1, shared by every tier with the same window start | 1 per Applied tier |

Old records are never read again and expire through TTL (Requirement 8.3).

### Known-answer vectors (Requirement 9.6)

One JSON file, byte-identical in three places:

- `LAMBDA/layers/tier-common/tests/fixtures/session-key-vectors.json`
- `LAMBDA/read-function/tests/fixtures/session-key-vectors.json`
- `LAMBDA/auth-function/tests/fixtures/session-key-vectors.json`

The files live under `tests/`, which the Build stage deletes before packaging, and are not test files (`testMatch` matches only `*.test.js` and `*.jest.mjs`). Shape:

```json
{
  "description": "Known-answer vectors for the Sessions key, spec 0-0-8-rate-limit-record-shared-across-tiers. Keep the three copies byte-identical: layers/tier-common, read-function, and auth-function, each at tests/fixtures/session-key-vectors.json.",
  "salt": "kat-salt-not-a-secret",
  "vectors": [
    { "id": "V1", "tier": "public", "windowInMinutes": 60, "identity": "198.51.100.10", "now": "2026-06-15T14:20:00.000Z", "windowStartMinutes": 29692200, "resetTimeMinutes": 29692260, "key": "04b7e24902087ec506be3fe7d569770e45a1c396dca7693ca64199eba4cdfbd2" }
  ]
}
```

The salt is a fixed test string. The rows (identity `S` is the fake Cognito sub `b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d`):

| ID | Tier | Window | Identity | Now (UTC) | Window start | Reset | Key |
|----|------|--------|----------|-----------|--------------|-------|-----|
| V1 | `public` | 60 | `198.51.100.10` | 2026-06-15T14:20:00.000Z | 29692200 | 29692260 | `04b7e24902087ec506be3fe7d569770e45a1c396dca7693ca64199eba4cdfbd2` |
| V2 | `public` | 60 | `2001:db8:abcd:12::/64` | 2026-06-15T00:30:00.000Z | 29691360 | 29691420 | `ad7e808693cb456b96ed963bdc25a502b2286d0a37a872a8486a074d1db83b47` |
| V3 | `registered` | 60 | `S` | 2026-06-15T00:30:00.000Z | 29691360 | 29691420 | `18bd96d42bfa0413f9c0b019267036d140329d2eb5e9890d82a5efa0a34a5986` |
| V4 | `paid` | 1440 | `S` | 2026-06-15T00:30:00.000Z | 29691360 | 29692800 | `64c6e8e6c09cea7fc707756cd25aa45542726053e759910c8e7b22db7b4fbfcb` |
| V5 | `private` | 1440 | `S` | 2026-06-15T00:30:00.000Z | 29691360 | 29692800 | `a155ef13caa8a63c8f9a35083e5da18b83135080aacba86ee29ab5424a8598ce` |
| V6 | `registered` | 60 | `S` | 2026-06-15T15:00:00.000Z | 29692200 | 29692260 | `39bf3bfb2b5c66608b6de9dd97dc211fe8fa13594150b1f5bc4facd0b60637e8` |
| V7 | `paid` | 1440 | `S` | 2026-06-16T00:00:00.001Z | 29692800 | 29694240 | `fd621e56c776b0410999255e34ac06d05df64190a2ed59de3d28cbba5bc4a281` |
| V8 | `private` | 1440 | `S` | 2026-06-16T00:00:00.000Z | 29691360 | 29692800 | `a155ef13caa8a63c8f9a35083e5da18b83135080aacba86ee29ab5424a8598ce` |

V3 to V5 are the defect: one identity, one window start in the first UTC hour, three tiers, three keys (today all three share one key). V6 and V8 are boundary instants that belong to the earlier window; V8 equals V5. V7 is one millisecond into the next day. Every tier in the default configuration appears.

To regenerate a key without the module under test (No-stage command):

```bash
printf '%s' 'rl2|paid|29691360|b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d' | openssl dgst -sha256 -hmac 'kat-salt-not-a-secret' -r | cut -d' ' -f1
```

**Keeping the copies in step.** Each package's vector test checks its copy against the real code: the layer test calls the layer functions directly, and the function tests drive `checkRateLimit` and `getProfile`, which load the same layer source through `TIER_COMMON_LAYER_PATH`. A key that is wrong in any copy therefore fails that package's tests, locally and in the Build stage. Each test also asserts the coverage rules (all four default tiers, at least one instant in 00:00 to 01:00 UTC, the `description` text, and `vectors.length >= 8`). To change the table: edit the layer copy, regenerate keys with the command above, copy the file verbatim to the two function packages, and run all three packages. The local gate (R2) runs `cmp` on the three files before every push and stops on a difference. No test reads another package's file.

## Correctness Properties

| # | Property | Requirements | Shown by |
|---|----------|--------------|----------|
| P1 | For every `nowMs` and window length, `computeWindowBoundaries` equals today's algorithm, including `hh:00:00.000` | 1.3 | Layer property against a frozen copy of today's `nextIntervalInMinutes`; layer unit table with boundary instants |
| P2 | The key is the HMAC of the versioned input, 64 lowercase hex, for every tier including `public` | 2.1, 2.2 | Vectors in all three packages |
| P3 | Same inputs give the same key; different tiers or different window starts give different keys | 2.3, 2.4 | Layer property; Read property (red test a) through `checkRateLimit` |
| P4 | Bad inputs throw a `TypeError` naming the input and containing no input value | 2.5, 2.7 | Layer unit and property (message does not contain the generated value) |
| P5 | The Applied tier is the given tier exactly when it is an own property of `limits`, else `public` | 3.1, 3.2 | Layer property with arbitrary strings and the names `__proto__`, `constructor`, `toString` |
| P6 | The Read function's `pk` and the Auth function's Sessions key equal `computeSessionKey` for the same Applied tier, identity, instant, salt, and window | 5.3, 9.6 | Vectors driven through both functions; one property per function |
| P7 | A tier change gives a fresh count; a return to the earlier tier continues it; a warm cache keeps two entries | 4.3, 4.4, 4.5 | Read unit tests with a fake Sessions table |
| P8 | `0 <= Remaining <= Limit`, both decimal integer strings, on every path, for any stored count and any limit | 6.1 to 6.5 | Layer property on `computeReportedCounts`; Read property on headers; Auth property on the profile |
| P9 | A limit that is not positive refuses on every path, calls no `UpdateItem`, decrements no cache entry, reports `Limit 0` | 7.1 to 7.8 | Read unit tests for each path with `0`, `-5`, and `NaN` |
| P10 | No identity or no salt refuses before `computeSessionKey` and before any read or write | 4.6 | Read unit tests with a spy on `TierCommon.computeSessionKey` |
| P11 | An unknown stored tier gives the profile `200` with public limits and the stored effective tier | 3.4 | Auth unit test |
| P12 | A profile call without a `cognitoSub` reads nothing | 5.1.2 | Auth unit test (`queryByEmail` and `getSessionRecord` not called) |

## Error Handling

| Situation | Read function | Auth profile |
|-----------|---------------|--------------|
| Missing layer module | Cold start fails (`Runtime.ImportModuleError`) | Cold start fails for every Auth event, see "Differences", item 1 |
| No identity, or identity not a non-empty string | `429` via `failClosed`, log `Rate limiter: no usable client identity — failing closed` | n/a |
| No `cognitoSub` | n/a | `401`, no reads |
| Salt unavailable or not a string | `429` via `failClosed`, existing log line | `computeSessionKey` throws, controller `500`, no Sessions read |
| Limit not positive | `429` with `Retry-After`, `Limit 0`, `Remaining 0` | `200` with `limit 0`, `remaining 0` |
| Unknown tier | Public limits, key with `public` | `200` with public limits, `tier` field unchanged |
| `limits` has no `public` entry | `resolveTierLimits` throws, handler `500` | Same, controller `500` |
| Window `0` or `NaN` | `computeSessionKey` throws, handler `500` | Same, controller `500` |
| DynamoDB unavailable | In-memory fallback per the decision table | `getSessionRecord` error propagates, `500` (unchanged) |

No new log line is added. Error messages from `rate-window.js` name inputs only.

## Testing Strategy

### Conventions for new test files

- Jest ESM files named `*-tests.jest.mjs` or `*-property-tests.jest.mjs` under each package's `tests/` (Requirement 9.8). Imports: `import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';` and `import { createRequire } from 'node:module';` with `const requireCjs = createRequire(import.meta.url);`.
- Module mocks: call `jest.mock(path, factory)` at the top of the file, before `requireCjs` of the module under test. In `.mjs` files `jest.mock` is not hoisted, so order matters (shown by the design-time probe).
- AWS boundary: the Read tests spy on the `AWS.dynamo` getter of the real `@63klabs/cache-data` with `jest.spyOn(AWS, 'dynamo', 'get')`, returning `{ client, get, put, update, delete, scan, sdk }`, as the existing rate-limiter tests do. The Auth tests mock `../../config` and `../../models/user`, as `profile-service.test.js` does.
- Clock: `jest.spyOn(Date, 'now').mockReturnValue(...)`. `afterEach` calls `jest.restoreAllMocks()` and the Read tests call `cache.clear()` from `TestHarness.getInternals()` in `beforeEach`. Any `process.env` change is saved and restored.
- Property tests: `fc.assert(property, { numRuns: 100, seed: fcSeed() })`, where `fcSeed()` returns `Number(process.env.FC_SEED)` when set and otherwise `undefined`. fast-check's failure message includes the seed and path, so a failure shows its seed (Requirement 9.7). No test spawns a process, makes a network call, or runs `npm test` (Requirements 9.9, 9.10).
- Fixtures are read with `JSON.parse(readFileSync(new URL('../fixtures/session-key-vectors.json', import.meta.url), 'utf8'))` (path relative to the test file).

### Fake Sessions table (Read tests)

A helper inside each Read test file (not shared across packages):

```javascript
/**
 * In-memory stand-in for the Sessions table behind AWS.dynamo, with the conditional
 * decrement that decrementInDynamo relies on.
 *
 * @returns {{items: Map<string, Object>, dynamo: Object}} Table contents and the AWS.dynamo shape
 */
function createFakeSessionsTable() {
  const items = new Map();
  const dynamo = {
    client: {}, sdk: {}, delete: jest.fn(), scan: jest.fn(),
    get: jest.fn(async ({ Key }) => (items.has(Key.pk) ? { Item: { ...items.get(Key.pk) } } : {})),
    put: jest.fn(async ({ Item }) => { items.set(Item.pk, { ...Item }); return {}; }),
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
```

### Red tests (Requirement 9.1), written before any non-test change

They use only `checkRateLimit`, `TestHarness`, the fake table, and mocked settings, so they run on today's code. Default limits: `public 50/60`, `registered 100/60`, `paid 3000/1440`, `private 6000/1440`. Identity: a fake Cognito sub. Salt: `test-salt-rate-limit-tiers`.

| ID | File | Test | Expected on today's code |
|----|------|------|--------------------------|
| a | `LAMBDA/read-function/tests/property/rate-limit-tier-key-property-tests.jest.mjs` | Property: for a generated identity (`fc.uuid()`), instant (2020 to 2035), window length (`60` or `1440`), and two distinct tier names from the four, with both tiers configured with that window, the `Key.pk` of the first `get` call differs between the two tiers. Cache cleared between the two calls | Fails at run 1: today the two `pk` values are equal |
| b | `LAMBDA/read-function/tests/unit/utils/rate-limit-tier-key-tests.jest.mjs` | At 2026-06-15T14:20Z, one request as `paid` (creates the paid record, `Remaining 2999`). Cache cleared. Next request as `private`: `allowed`, `X-RateLimit-Limit` `6000`, `X-RateLimit-Remaining` `5999`, `Remaining <= Limit`, the `put` call's `pk` differs from the paid `pk` | Fails: `Remaining` is `2998`, decremented from the paid record |
| c | Same file | `public` limit `0`, first request of a window: `allowed` false, `X-RateLimit-Remaining` `0`, `X-RateLimit-Limit` `0`, `Retry-After` present, `createRateLimitResponse` gives `429`, stored `remaining` `0` | Fails: `allowed` is true |

The agent runs the two files alone and records, for each test, the failing assertion line (`Expected` and `Received`) and the `Test Suites:` and `Tests:` lines. If a red test passes on today's code, the test is wrong: fix it before going on.

### New tests after the red run

**Layer `LAMBDA/layers/tier-common/tests/unit/rate-window-tests.jest.mjs`**

- Window table: for windows 5, 60, 120, 240, 1440 and instants `14:20:00.000`, `14:59:59.999`, `15:00:00.000`, `15:00:00.001`, `00:00:00.000`, `00:00:00.001`: the expected `windowStartMinutes` and `resetTimeMinutes` written as literals, including that `15:00:00.000` and `00:00:00.000` belong to the earlier window. `0` minutes and `NaN` give `NaN` fields. `nowMs` `0` gives `{ windowStartMinutes: -60, resetTimeMinutes: 0 }` for 60 (equal to today: reset equals now)
- Key format: V1's key; output matches `/^[0-9a-f]{64}$/`; the same key for `public` and `registered` inputs differs; changing any one field changes the key
- Input checks: each of `salt`, `identity`, `tier` as `undefined`, `''`, `42`, `null`; a tier with `|`; `windowStartMinutes` as `1.5`, `'29691360'`, `NaN`; no argument at all. Each throws `TypeError` whose message names the input and does not contain the bad value (for string values)
- Tier resolution: each default tier; `gold`, `''`, `undefined`, `null`, `42`, `__proto__`, `constructor`, `toString`, `hasOwnProperty` all give `public` with public limits; `limits` without `public`, `null`, and a non-object entry throw
- Reported counts: `(2999, 3000)`, `(5000, 3000)` → 3000, `(-1, 50)` → 0, `(undefined, 50)` → 0, `(NaN, 50)` → 0, `(10, 0)`, `(10, -5)`, `(10, NaN)` → `{ limit: 0, remaining: 0 }`
- Export names: `rate-window.js` exports exactly the four names, and none of them is an export of `effective-tier.js`

**Layer `LAMBDA/layers/tier-common/tests/property/rate-window-property-tests.jest.mjs`** (100 runs each)

- P1 window equality against a frozen copy of today's `nextIntervalInMinutes` (written in the test with `Date.now` replaced by an argument), for `nowMs` from 0 to 4,102,444,800,000 (2100-01-01) and windows from 1 to 10,080, plus generated whole-hour instants
- Alignment, carried from the deleted window-calculator tests: reset is a multiple of the window, `reset - window = start`, `start*60000 <= nowMs <= reset*60000`, and two instants in one window give the same boundaries
- P3 determinism and separation for tiers, window starts, identities, salts
- P4 messages never contain the generated bad string
- P5 for `fc.string()` tier names against a fixed `limits` object
- P8 `computeReportedCounts` for `fc.oneof(fc.integer(), fc.double(), fc.constant(undefined))` inputs: integer results, `0 <= remaining <= limit`, `limit === 0` unless the input limit is a positive finite number

**Layer `LAMBDA/layers/tier-common/tests/unit/session-key-vectors-tests.jest.mjs`**: each vector's window and key; coverage rules.

**Read `rate-limit-tier-key-tests.jest.mjs`** (beyond b and c):

- Return to tier A continues A's record (`paid`, `private`, `paid` gives `2999`, `5999`, `2998`), cold and warm cache
- Warm cache: tier A then tier B without clearing the cache makes two distinct `cache.get` keys; `TestHarness.getInternals().cache.info().size` is 2 (Requirement 4.5)
- Cap: a stored record with `remaining: 5000` and a paid limit of `3000` gives `Remaining 3000` and leaves the stored count decremented, not rewritten
- Limit `0`, `-5`, and `NaN` on: the create path (`put` with `remaining 0`), an existing record (`get` returns `remaining 10`; no `update` call), a cache hit (prime the cache with a positive limit, then switch the limit; no `update` call and the cache entry's `remaining` unchanged), the fallback with a cached entry, and the fallback with no cached entry (`get` rejects). Each gives `allowed` false, `Limit 0`, `Remaining 0`
- Unknown tier `gold` uses public limits and the `public` key (equal to the `pk` of a `public` request with the same identity); the `Rate limit exceeded` warning's `tier` field is `public`
- Fail closed: `identity` `null`, `''`, `42`; salt `null`, `''`, rejected promise: `allowed` false, no `get`, `put`, or `update`, and `jest.spyOn(TierCommon, 'computeSessionKey')` not called. The error log arguments do not contain the identity
- `failClosed` with a limit of `0` reports `Limit 0`

**Read `LAMBDA/read-function/tests/property/rate-limit-tier-key-property-tests.jest.mjs`** (beyond a):

- P6: for a generated Applied tier name (`[a-z]{1,12}`, configured in a generated `limits` object with `public`), identity, instant, salt, and window, the `pk` of the `get` call equals `TierCommon.computeSessionKey({ tier, identity, windowStartMinutes: TierCommon.computeWindowBoundaries(window, now).windowStartMinutes, salt })`
- P8: for a generated limit (`fc.oneof(fc.integer({ min: -10, max: 10000 }), fc.constant(NaN))`) and a stored `remaining` (`fc.integer({ min: -5, max: 20000 })`), `X-RateLimit-Remaining` and `X-RateLimit-Limit` are decimal integer strings and `Number(Remaining) <= Number(Limit)`

**Read `LAMBDA/read-function/tests/unit/utils/session-key-vectors-tests.jest.mjs`**: for each vector, `limits` has the vector's tier with its window (and `public`), `Date.now` is the vector's instant, `authInfo` is `{ tier, identity, isAuthenticated: tier !== 'public' }`, the salt is the vector's salt, and the `get` call's `Key.pk` equals the vector's key. Also: the loader exports the eight `effective-tier.js` names and the four `rate-window.js` names.

**Auth `LAMBDA/auth-function/tests/unit/profile-rate-window-tests.jest.mjs`**:

- No Sessions record: `remaining` equals the Applied tier's limit
- Cap: stored `remaining 500` with registered limit `100` gives `100`
- Limit `0`, `-5`, `NaN`: `limit 0`, `remaining 0`
- Unknown stored tier `gold` with no end date: `200`-shaped result, `tier: 'gold'`, public `limit`, `windowMinutes`, and `windowResetAt`; the key equals the key for `public`
- `cognitoSub` `undefined`, `''`, `42`: rejects with `statusCode 401`; `queryByEmail` and `getSessionRecord` not called
- Salt `undefined`: rejects; `getSessionRecord` not called
- The Sessions key uses the Applied tier: a `paid` record and a `private` record for one sub at one instant read two different keys

**Auth `LAMBDA/auth-function/tests/property/profile-session-key-property-tests.jest.mjs`**: P6 for the profile (generated tier names configured in `rateLimits`, records with that tier and no end date, subs, instants, salts), and P8 for the profile (`remaining <= limit`, integers).

**Auth `LAMBDA/auth-function/tests/unit/session-key-vectors-tests.jest.mjs`**: for each vector, `rateLimits` has the vector's tier and window (and `public`), the user record has that tier and `tierExpiresAt: null`, `Date.now` is the vector's instant, `getProfile(email, vector.identity)` is called, and `getSessionRecord` receives the vector's key. Also: the loader exports, as in the Read file.

### Existing tests updated or deleted (Requirement 9.4, 9.5)

| File | Change | Coverage kept by |
|------|--------|------------------|
| `read-function/tests/unit/utils/rate-limiter.test.js` | Delete the `hashClientIdentifier` describe (7 tests). In "window transition returns fresh state", compute the past-window `pk` with `TierCommon.computeSessionKey({ tier: 'public', identity: toBucketKey('192.168.1.100'), windowStartMinutes: 0, salt })`. `createInDynamo` tests keep the positive-limit expectations | Layer key tests and P3; vectors |
| `read-function/tests/unit/utils/rate-limiter-property.test.js` | Delete Property 2 (hash, 3 properties). In Properties 4 and 7, replace `nextIntervalInMinutes`, `convertFromMinutesToMilli`, and `hashClientIdentifier` with `TierCommon.computeWindowBoundaries(window, Date.now())`, `* 60000`, and `TierCommon.computeSessionKey({ tier: 'public', ... })` | Layer property P3 |
| `read-function/tests/unit/utils/rate-limiter-request-flow.test.js` | No assertion change expected (public tier, limit 3). Run it; change only what the new key format breaks | n/a |
| `read-function/tests/unit/utils/window-calculator.test.js` | Delete (subject `nextIntervalInMinutes` and the converters no longer exist in the package). The "default offsetInMinutes is 0" test is dropped with the argument | Layer unit window table and layer property alignment and P1 |
| `read-function/tests/unit/utils/window-calculator-property.test.js` | Delete | Layer property alignment and P1 |
| `read-function/tests/property/tier-rate-limiting.property.test.js` | No assertion change expected (every tier is configured, limits positive). Run it; update only if the key format breaks it | n/a |
| `auth-function/tests/unit/window-calculator.test.js` | Delete | Layer unit and property (converters through the window table, boundaries, key) and vectors (the "matches Read Lambda hashClientIdentifier" test becomes the vector parity) |
| `auth-function/tests/unit/profile-service.test.js` | Remove the `window-calculator` mock and its two mock functions. Mock `Date.now` to a fixed instant. The "session record present" test expects the capped `remaining`. The test at `:296-310` asserts that `getSessionRecord` was called with the key from `TierCommon.computeSessionKey({ tier: 'registered', identity: 'test-sub-123', windowStartMinutes, salt: 'test-session-salt' })` | Same assertions against the real layer |
| `auth-function/tests/property/profile-response-structure.property.test.js` | Remove the `window-calculator` mock. "remaining equals session remaining" expects `Math.min(sessionState.remaining, tierConfig.limitPerWindow)` | Same properties |
| `auth-function/tests/property/profile-response.property.test.js` | "remaining equals session record remaining" expects the capped value | Same property (see "Differences", item 2) |
| `auth-function/tests/property/effective-tier.property.test.js` | Delete the `jest.mock('../../utils/window-calculator', () => ({}))` line at `:24` and update the comment above it | n/a |
| `auth-function/tests/property/session-key-consistency.property.test.js` | Delete (Requirement 9.5) | Vectors in both functions and the layer; P6 properties |

Any other existing test that fails only because of the new key, the cap, or the limit rule is updated with its coverage kept and listed in the Record. A test that fails for another reason is not changed; it is a stop (R11).

### Mutation spot checks (local, reverted after each run)

| # | Mutation | Must fail |
|---|----------|-----------|
| M1 | In `computeSessionKey`, drop `tier` from the input | Vectors in all three packages, red test a |
| M2 | In `computeWindowBoundaries`, `Math.ceil` to `Math.floor` on the reset step | Layer window table and P1 |
| M3 | In `checkRateLimit`, `const hasPositiveLimit = true` | Read limit-0 tests on every path, red test c |
| M4 | In `computeReportedCounts`, drop `Math.min` | Cap tests in Read and Auth, P8 |
| M5 | In `resolveTierLimits`, use `limits[tier]` truthiness instead of `hasOwnProperty` | Layer test for `toString` and `constructor` |
| M6 | In `getProfile`, pass `effectiveTier` instead of `applied.tier` to `computeSessionKey` | Auth unknown-tier test |

Each mutation is made with an edit, the named files are run alone, the edit is reverted, and `git diff` confirms the file is back. Results go in the Record.

## Autonomous execution runbook (Requirements 12 to 22)

### R0. Command forms and the runbook directory

Every tool call starts a new shell. Three command forms exist (Requirement 13). Each begins with the literal `CLEAR` line:

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL
```

| Form | Starts with |
|------|-------------|
| No-stage | `CLEAR` line; `set +x; cd "$(git rev-parse --show-toplevel)"` |
| Test | `CLEAR` line; `set +x; cd "$(git rev-parse --show-toplevel)" && set -a && . ./.env-test && set +a && . <rb>/runbook.sh && rl_aws_args` |
| Beta | `CLEAR` line; `set +x; cd "$(git rev-parse --show-toplevel)" && set -a && . ./.env-beta && set +a && . <rb>/runbook.sh && rl_aws_args` |

In the blocks below, `# test`, `# beta`, or `# no-stage` as the first line means "prefix with that form". `<rb>` is the runbook directory, created once per run with `mktemp -d /tmp/rl0-0-8.XXXXXX` and `chmod 700`; its path holds no value and is reused literally in each command. It contains code only:

| File | Contents |
|------|----------|
| `runbook.sh` | Shell functions below. Reads values from the environment at call time |
| `rl-node.mjs` | Node helper: writes JSON inputs and curl configs from `process.env` into `0600` files, extracts fields from response files, redacts log text |
| `signin/` | `package.json` and `signin.mjs` for SRP sign-in, with `amazon-cognito-identity-js@6.3.22` installed by `npm install --ignore-scripts --no-audit --no-fund` (Requirement 14.9) |

`<rb>` is deleted at the end of the run, including after a stop (Requirement 13.6).

Shell functions in `runbook.sh`:

| Function | Purpose |
|----------|---------|
| `rl_aws_args` | Sets the array `AWS_ARGS=(--profile "$PROFILE" --region "$REGION")` and `PIPELINE_NAME="${PIPELINE_ARN##*:}"` |
| `rl_secret_dir` | `umask 077; mktemp -d /tmp/rl-secret.XXXXXX`; the caller deletes it with `trap 'rm -rf "$SD"' EXIT` in the same command |
| `rl_scan <msg-file>` | The pre-commit scan (R2) |
| `rl_scan_files <file>...` | The same fixed-string checks on whole files (the spin-off issue's title and body, R12) |
| `rl_redact` | Pipes stdin through `node <rb>/rl-node.mjs redact` (R9) |
| `rl_exec_for_sha <sha>` | Prints the execution ID whose `sourceRevisions[0].revisionId` is the SHA, or `none` |
| `rl_poll <exec-id> <polls>` | Polls `get-pipeline-execution --query 'pipelineExecution.status'` every 60 s |
| `rl_curl <config-file> <body-file> <header-file>` | `curl -s --max-time 30 --config "$1" -o "$2" -D "$3" -w '%{http_code}'`; prints `status=<code> limit=<n> remaining=<n>` from the header file (`-` when absent) |
| `rl_address <n>` | Sets shell variable `RL_ADDR` to the Agent address for this run's ID and `n` |
| `rl_guard <n>` | The Guard (R12.3). On success sets `RL_SUB` and `RL_EMAIL` (from `admin-get-user`) and prints `guard ok` |

Validation of values that reach a `--query` or a file name: SHAs must match `^[0-9a-f]{40}$`, execution IDs `^[0-9a-f-]{36}$`, and anything else is refused before use.

### R1. Local gate (Requirement 18)

```bash
# no-stage
ps aux | grep -E "jest|node.*test" | grep -v grep | wc -l
for pkg in application-infrastructure/src/lambda/layers/tier-common application-infrastructure/src/lambda/read-function application-infrastructure/src/lambda/auth-function; do
  ( cd "$pkg" && echo "== $pkg" && npm ci --include=dev >/dev/null && timeout 300s npm run lint && echo "lint ok" &&
    timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js 2>&1 | grep -E '^(Test Suites|Tests):' )
done
( cd application-infrastructure/tests/repo-checks && echo "== repo-checks" && npm ci --include=dev --ignore-scripts >/dev/null &&
  timeout 300s npm run lint && echo "lint ok" &&
  timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js 2>&1 | grep -E '^(Test Suites|Tests):' )
ps aux | grep -E "jest|node.*test" | grep -v grep | wc -l
```

Run one package per tool call if the four together exceed the tool timeout. Also, as additions (see "Additions beyond requirements.md"):

```bash
# no-stage
L=application-infrastructure/src/lambda
cmp "$L/layers/tier-common/tests/fixtures/session-key-vectors.json" "$L/read-function/tests/fixtures/session-key-vectors.json" &&
cmp "$L/layers/tier-common/tests/fixtures/session-key-vectors.json" "$L/auth-function/tests/fixtures/session-key-vectors.json" && echo "vectors identical"
cmp "$L/read-function/utils/tier-common.js" "$L/auth-function/utils/tier-common.js" && echo "loaders identical"
( cd application-infrastructure/src/static && npm ci --include=dev >/dev/null &&
  timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js 2>&1 | grep -E '^(Test Suites|Tests):' )
```

The `src/static` suite runs once because the rate-limits page changes; it runs in PostDeploy, so it is not part of the Build comparison. Pass: no lint error or warning, no failed suite or test, `vectors identical`, `loaders identical`. The counts per package are the Local baseline (Requirement 18.5). The process count after the run must equal the count before; if it grew, kill only processes this run started (`pkill -f "jest.*<package path>"`), record, and stop.

### R2. Pre-commit scan (Requirement 17)

`rl_scan` follows revive design R4 (`.kiro/specs/0-0-8-revive-postdeploy-tests/design.md`) with these changes: it scans whichever of `TEST_MCP_API_KEY` and `BETA_MCP_API_KEY` is set (after `CLEAR`, only the loaded file's key is); when `AGENT_TEST_EMAIL` is set it also scans for the whole value (name `AGENT_TEST_EMAIL`) and `${AGENT_TEST_EMAIL%@*}` (name `AGENT_TEST_EMAIL local part`); it scans `git diff --cached --no-renames` added lines and the message file; values reach `grep -F -f` through `<(printf '%s\n' "$value")`; it prints only `MATCH <name> in <file>`, `SKIPPED (empty): <name>`, or `scan ok`. It never scans `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, or the mail domain alone.

Commit procedure, three commands:

```bash
# no-stage
MSG=<rb>/msg.txt; printf '%s\n' "0-0-8-rate-limit-record-shared-across-tiers: <summary>" > "$MSG"; git diff --cached --stat
# test
rl_scan <rb>/msg.txt
# beta
rl_scan <rb>/msg.txt
# no-stage (only when both printed "scan ok")
git commit -F <rb>/msg.txt
```

The staged content must not change between the scans and the commit. A merge commit scans only its message file (Requirement 17.4). On `MATCH`, replace the value with its expression, re-stage, and scan again.

### R3. Git and push to `test` (Requirement 19.1 to 19.4)

Idle check:

```bash
# test
aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 "${AWS_ARGS[@]}" \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text | grep -v '^None$'
```

Ride-along check, after `git fetch origin`:

```bash
# no-stage
git fetch origin
git diff --name-only origin/test dev | grep -vE '^(application-infrastructure/src/lambda/layers/tier-common/(nodejs/rate-window\.js|package\.json|tests/.+)|application-infrastructure/src/lambda/read-function/(utils/(rate-limiter|tier-common)\.js|tests/.+)|application-infrastructure/src/lambda/auth-function/(services/profile\.js|utils/(tier-common|window-calculator)\.js|tests/.+)|application-infrastructure/template\.yml|application-infrastructure/src/static/public/docs/rate-limits/index\.html|ARCHITECTURE\.md|docs/developer/client-address\.md|docs/admin-ops/user-management\.md|CHANGELOG\.md|\.kiro/specs/.+)$' \
  && echo "RIDE-ALONG: stop" || echo "ride-along paths ok"
git log --format='%h %s' origin/test..dev | grep -v ' 0-0-8-rate-limit-record-shared-across-tiers: ' || echo "ride-along commits ok"
```

A commit without the prefix is allowed only if `git show --name-only` shows it touches only allowed paths (`.kiro/specs/` or `CHANGELOG.md`); otherwise stop. Then the git sequence of Requirement 19.3, one step per command, each a No-stage command. After `git push origin test` and `git fetch origin`, `git rev-parse origin/test` is the pushed SHA.

### R4. Follow the execution and read the Build stage (Requirements 19.5, 19.6)

```bash
# test
SHA=<pushed sha>; [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "bad sha"; exit 1; }
rl_exec_for_sha "$SHA"          # repeat every 60 s until it prints an ID, up to 10 minutes
rl_poll <exec-id> 14            # at most three calls: 30 minutes from the push
```

On `Superseded`, `rl_exec_for_sha` is rerun for the newer execution; if the newer execution's revision does not contain the SHA (`git merge-base --is-ancestor "$SHA" <rev>`), record and stop.

Build stage:

```bash
# test
EXEC=<exec-id>; [[ "$EXEC" =~ ^[0-9a-f-]{36}$ ]] || exit 1
aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$EXEC" "${AWS_ARGS[@]}" \
  --query 'actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime]' --output text
BUILD_ID="$(aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$EXEC" "${AWS_ARGS[@]}" \
  --query "actionExecutionDetails[?stageName=='Build'] | [0].output.executionResult.externalExecutionId" --output text)"
echo "build ${BUILD_ID##*:}"
aws codebuild batch-get-builds --ids "$BUILD_ID" "${AWS_ARGS[@]}" --query 'builds[0].phases[].[phaseType,phaseStatus]' --output text
read -r GROUP STREAM < <(aws codebuild batch-get-builds --ids "$BUILD_ID" "${AWS_ARGS[@]}" --query 'builds[0].logs.[groupName,streamName]' --output text)
aws logs filter-log-events --log-group-name "$GROUP" --log-stream-names "$STREAM" "${AWS_ARGS[@]}" --query 'events[].message' --output json |
  node <rb>/rl-node.mjs build-lines | rl_redact
```

`build-lines` prints, in order: `Processing function:` and `Processing layer:` lines, `> eslint` lines and any line with `problem`, `Test Suites:` and `Tests:` lines, `found N vulnerabilities` and `WARN: npm audit` lines, repo-checks section lines, and `Phase complete:` lines. The agent compares the `auth-function`, `read-function`, `tier-common`, and repo-checks counts with the Local baseline. The stage name `Build` is checked against the `list-action-executions` output first; if the pipeline names it differently, the name from that output is used.

### R5. Deploy and PostDeploy (Requirement 19.7)

```bash
# test
aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" "${AWS_ARGS[@]}" --query 'Stacks[0].StackStatus' --output text
```

Then the PostDeploy build log, read as in R4 with `stageName=='PostDeploy'`, filtered by `node <rb>/rl-node.mjs postdeploy-lines` for `[04-consolidate-and-deploy] INFO: Deployment complete`, `[05-verify-deployment] INFO: Outcome:`, and lines starting with `S2.1`, `S2.2`, `S2.3` or containing them as check IDs. The deploy time (for log scans) is the `lastUpdateTime` of the Deploy action.

### R6. Stage checks after green (Requirement 19.8)

API base, taken from the served profile page:

```bash
# test
SD="$(rl_secret_dir)"; trap 'rm -rf "$SD"' EXIT
node <rb>/rl-node.mjs curl-config page "$SD/page.cfg"            # url = https://${CLOUDFRONT_DOMAIN}/profile/
rl_curl "$SD/page.cfg" "$SD/page.html" "$SD/page.hdr"
node <rb>/rl-node.mjs api-base "$SD/page.html" > /dev/null && echo "api base ok"
```

`api-base` extracts the value of `var API_BASE_URL = '...'`, checks it against `^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._-]+)*/mcp$`, and writes it to `<rb>/state/api-base` (mode `0600`; it names the stage's API ID, so it is treated as secret and never printed). If it does not match, the profile checks of this run are recorded as blocked and the run stops (R11).

Then, in one Test command each:

| Check | Command | Expected |
|-------|---------|----------|
| Unkeyed MCP | `curl-config discover` (url `MCP_ENDPOINT`, `POST`, JSON headers, body `{"jsonrpc":"2.0","id":1,"method":"server/discover"}`), then `rl_curl` | `status=200`, `remaining <= limit` |
| Unauthenticated profile | `curl-config profile-anon` (url `<api-base>/auth/profile`, `GET`, no `Authorization`), then `rl_curl` | `status=401` |
| Log scan, Read and Auth | `aws logs filter-log-events --log-group-name "/aws/lambda/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"` (then `-AuthFunction`) `--start-time <deploy ms> --filter-pattern '?"Runtime.ImportModuleError" ?"Cannot find module" ?"Rate limiter:"' --query 'length(events)' --output text` | `0` for both |
| Q8 settings | `aws lambda get-function-configuration --function-name "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"` (then `-AuthFunction`) `--query 'Environment.Variables.[MCP_PUBLIC_RATE_LIMIT,MCP_PUBLIC_RATE_TIME_RANGE_MINUTES,MCP_REGISTERED_RATE_LIMIT,MCP_REGISTERED_RATE_TIME_RANGE_MINUTES,MCP_PAID_RATE_LIMIT,MCP_PAID_RATE_TIME_RANGE_MINUTES,MCP_PRIVATE_RATE_LIMIT,MCP_PRIVATE_RATE_TIME_RANGE_MINUTES]' --output text` | Read: all `None` (code defaults apply). Auth: the template values. Record the numbers |

When a log count is not `0`, the matching lines are read with `--query 'events[].message' --output json | node <rb>/rl-node.mjs log-lines | rl_redact` and recorded; a match is a failure handled by R11. The Live check (R7) follows unless one of Requirement 19.8's skip conditions holds.

The expected Live check numbers are the Read function's `MCP_*_RATE_LIMIT` values or, where `None`, the defaults in `read-function/config/settings.js` at the Verified SHA (`3000` paid, `6000` private).

### R7. Live check on `test` (Requirements 14, 15, 16)

Every command here is a Test command. Secrets live only in `$SD` (created and deleted inside each command) or in `<rb>/state/` files with mode `0600`, which are deleted in cleanup.

| Step | What runs | Prints |
|------|-----------|--------|
| 0. Time | `date -u +%H:%M`; continue only if before 23:45 UTC; otherwise wait (one check every 5 minutes, up to 30 minutes), then skip and record | the time |
| 1. Address check | Shell test: `AGENT_TEST_EMAIL` non-empty, exactly one `@`, no `+`, no whitespace | `AGENT_TEST_EMAIL ok`, `empty`, or `invalid` |
| 2. Run record | `git check-ignore -q .agent-run/0-0-8-rate-limit-record-shared-across-tiers/cognito-users.json` or stop; `mkdir -p -m 700`; write `{ "runId", "runStartEpoch", "users": [] }` with mode `0600`. Run ID `date -u +%Y%m%dt%H%M%Sz` taken once at the run start | `record ok` |
| 3. IDs | `POOL_ID` and `CLIENT_ID` from `describe-stack-resource --logical-resource-id CognitoUserPool` and `CognitoUserPoolClient`, `--query 'StackResourceDetail.PhysicalResourceId'`, inside each command that needs them; exported to `node` only through the environment | nothing |
| 4. Sign-up | `rl_address 1`; `node rl-node.mjs password "$SD/pw"` (Node `crypto.randomBytes(18).toString('base64url')` plus `Aa1!`); `RL_ADDR=… RL_CLIENT_ID=… RL_PASSWORD_FILE=… node rl-node.mjs json signup "$SD/in.json"`; `aws cognito-idp sign-up --cli-input-json "file://$SD/in.json" --query UserSub --output text` into a variable; append `{ "n": 1, "sub": <sub> }` to the Run record at once; copy the password to `<rb>/state/pw-1` (`0600`) | `signed up agent user 1`, or the error name (`UsernameExistsException` stops the check without touching that user) |
| 5. Confirm | `rl_guard 1`, then `admin-confirm-sign-up` (input `{ UserPoolId, Username: sub }`, no `ClientMetadata`), then `rl_guard 1`, then `admin-update-user-attributes` with only `email_verified = true` | `guard ok`, `confirmed`, `verified`; `UserLambdaValidationException` stops the check and runs cleanup |
| 6. Sign in | `RL_ADDR` and the password file to `node <rb>/signin/signin.mjs "$SD/id-token"`; then copy the token to `<rb>/state/id-token-1` | `signin ok` or an error name |
| 7. Key | `curl-config regenerate` (`POST <api-base>/auth/key/regenerate`, `Authorization: Bearer` from the token file), `rl_curl`, then `node rl-node.mjs api-key "$SD/body" <rb>/state/key-1` | `status=200`, `key ok` |
| 8. Find the record | `rl_guard 1`; `json query` (`TableName`, `IndexName: email-index`, `KeyConditionExpression: email = :e`, `:e` = `RL_EMAIL`, `ProjectionExpression: pk`); `aws dynamodb query --cli-input-json … --query 'Items[].pk.S' --output text > <rb>/state/pk-1` | `items=1`; any other count stops the check and runs cleanup |
| 9. Tier loop | For `paid`, `private`, `paid`: `rl_guard 1`; `json update-tier` (`Key pk`, `UpdateExpression: SET tier = :t, tierExpiresAt = :n`, `ConditionExpression: email = :e AND cognitoSub = :s`, `:n` `NULL`); `aws dynamodb update-item --cli-input-json …`; then `curl-config discover-keyed` (url `MCP_ENDPOINT`, `X-API-Key` from the key file) and `rl_curl` | `tier=<t> status=200 limit=<n> remaining=<n>` |
| 10. Profile | `curl-config profile` (`GET <api-base>/auth/profile`, `Authorization: Bearer`), `rl_curl`, `node rl-node.mjs profile-fields "$SD/body"` | `status=200 tier=paid limit=<n> remaining=<n>` |
| 11. Log scan | R6's log scan over the Live check's span, plus `log-lines` with the withholding rule | counts, filtered lines |
| 12. Cleanup | R8 | per user: `user gone`, `record gone` |

Expected (with the defaults): `paid 3000 2999`, `private 6000 5999`, `paid 3000 2998`, profile `paid 3000 2998`. Any difference is a `test` failure (R11). The check sends exactly five Agent-credential requests: one regenerate, three keyed `server/discover`, one profile (Requirement 16.10).

`rl_guard <n>` in detail:

```bash
rl_guard() {
  # >! Ownership check before every admin and Users table call (Requirement 14.5).
  # >! Values stay in shell variables; only "guard ok" or "guard failed" is printed.
  local n="$1" rec=.agent-run/0-0-8-rate-limit-record-shared-across-tiers/cognito-users.json sd created email expected start created_epoch
  RL_SUB=""; RL_EMAIL=""
  [[ "$n" =~ ^[1-9]$ ]] || { echo "guard failed"; return 1; }
  RL_SUB="$(RL_N="$n" node "$RB_DIR/rl-node.mjs" record-sub "$rec")" || { echo "guard failed"; return 1; }
  start="$(node "$RB_DIR/rl-node.mjs" record-start "$rec")" || { echo "guard failed"; return 1; }
  rl_address "$n" || { echo "guard failed"; return 1; }
  sd="$(rl_secret_dir)"
  RL_POOL_ID="$POOL_ID" RL_SUB="$RL_SUB" node "$RB_DIR/rl-node.mjs" json get-user "$sd/in.json"
  IFS=$'\t' read -r created email < <(aws cognito-idp admin-get-user --cli-input-json "file://$sd/in.json" "${AWS_ARGS[@]}" \
    --query '[UserCreateDate, UserAttributes[?Name==`email`].Value | [0]]' --output text 2>/dev/null)
  rm -rf "$sd"
  expected="$RL_ADDR"
  created_epoch="$(date -u -d "$created" +%s 2>/dev/null || echo 0)"
  if [[ -n "$email" && "${email,,}" == "${expected,,}" && "$created_epoch" -ge "$start" ]] &&
     RL_CHECK_EMAIL="$email" node "$RB_DIR/rl-node.mjs" address-pattern-ok "$rec"; then
    RL_EMAIL="$email"; echo "guard ok"; return 0
  fi
  RL_SUB=""; RL_EMAIL=""; echo "guard failed"; return 1
}
```

`runbook.sh` sets `RB_DIR` to its own directory when sourced. `address-pattern-ok` reads `AGENT_TEST_EMAIL` and `RL_CHECK_EMAIL` from the environment and the Run ID from the record, builds `^<local>\+atlantis-mcp-agent-<run-id>-[1-9]@<domain>$` with every literal part escaped, and exits `0` or `1` without printing. No Agent address is ever on argv. The pool ID reaches `rl_guard` as the shell variable `POOL_ID`, set earlier in the same command.

### R8. Cleanup (Requirement 15)

For each user in the Run record, in one Test command:

1. `rl_guard n`. On `guard failed`, stop all Cognito and Users table work and report the user by `n`.
2. `json query` for `RL_EMAIL`, `Items[].pk.S` to a secret file; for each `pk`, `json delete-item` with `ConditionExpression: email = :e AND cognitoSub = :s` and `aws dynamodb delete-item --cli-input-json …`.
3. `json delete-user`, `aws cognito-idp admin-delete-user --cli-input-json …`.
4. Confirm: `admin-get-user` stderr contains `UserNotFoundException` (print `user gone`), and a second `query` returns `0` items (print `record gone`).
5. When both confirmations print, remove the user from the Run record; delete the file and its directory when `users` is empty.

Then delete `<rb>/state/`. Cleanup runs at the end of R7, and before any stop after a `sign-up` (Requirement 15.1). A user that cannot be removed stays in the Run record and becomes an Owner task by `n`. Sessions records expire through TTL.

### R9. Redaction and records (Requirement 13.10, 14.8)

`rl-node.mjs redact` follows revive design R9's `redact` (`.kiro/specs/0-0-8-revive-postdeploy-tests/design.md`), with `TEST_MCP_API_KEY` and `BETA_MCP_API_KEY` both in the replacement list, the pool and client IDs and the API base value (when set in the environment) replaced by `<user-pool-id>`, `<client-id>`, and `<api-base>`, and one more rule: a line that contains `${AGENT_TEST_EMAIL%@*}` (when set) is replaced by `line withheld (agent address)`. Raw log text is never written to disk; it is filtered and redacted in the pipe.

### R10. Beta loop (Requirement 20)

Same functions, every AWS and HTTPS command a Beta command:

| Step | Commands | Pass |
|------|----------|------|
| B1 | No-stage: `git fetch origin`; `[ "$(git rev-parse origin/test)" = <Verified SHA> ]`; `git merge-base --is-ancestor origin/beta <Verified SHA>`; `git diff --name-only origin/beta <Verified SHA>` through R3's allowlist | All true |
| B2 | Idle check as R3 | Newest not `InProgress` or `Stopping` |
| B3 | `git switch beta`; `git merge --ff-only origin/beta`; `git merge --ff-only <Verified SHA>`; `git push origin beta`; `git switch dev` | No failure |
| B4 | `rl_exec_for_sha <Verified SHA>`; `rl_poll` with 14 polls per call, up to 90 minutes from the push | `Succeeded` |
| B5 | R4 | Counts equal the Local baseline |
| B6 | `describe-stacks` status; `describe-stack-events --stack-name "$APPLICATION_STACK_NAME" --query "StackEvents[?Timestamp>='<push time>'].ResourceStatus" --output text \| tr '\t' '\n' \| grep -c ROLLBACK` | `UPDATE_COMPLETE` and `0` |
| B7 | Logical IDs: `ReadLambdaErrorsAlarm`, `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, plus `git show <Verified SHA>:application-infrastructure/template.yml \| awk '/DeploymentPreference:/{f=1} f&&/CodeUri:/{f=0} f' \| grep -oE '!Ref [A-Za-z0-9]+Alarm' \| awk '{print $2}'` (unique). For each: `describe-stack-resource --logical-resource-id <id> --query 'StackResourceDetail.PhysicalResourceId'` into a variable, then `cloudwatch describe-alarms --alarm-names "$phys" --query 'MetricAlarms[0].StateValue' --output text`; print `<logical id> <state>`. Read once after B6 and once after B8 | `OK` or `INSUFFICIENT_DATA` each time |
| B8 | R5's PostDeploy lines (`S2.1` to `S2.3` passed or skipped); R6's unkeyed MCP request, unauthenticated profile `GET`, log scan, and Q8 read, against `beta` | `200` with `remaining <= limit`, `401`, `0` matches |
| B10 | Record, commit on `dev`, push `dev` only | n/a |

No keyed, ID-token, Cognito, or DynamoDB call is made on `beta`, and `.env-beta` has no `AGENT_TEST_EMAIL`. Any failure follows B9 (Requirement 20.9): stop and report, no corrective push to `beta`, no new `test` cycle.

### R11. Limits and stop conditions

| Situation | Action |
|-----------|--------|
| A red test passes on today's code | Fix the test before any code change |
| Local gate fails | Fix locally; do not push |
| Pipeline busy for 30 minutes; ride-along path or commit; failed fast-forward; merge conflict; rejected push | Record and stop, without pulling and retrying |
| Sandbox refuses `git push` | Stop with the commits ready; write the exact commands in the Record; resume at R4 (or B4) when the Owner says the push is done |
| Execution `Superseded` by one that does not contain the SHA, or not finished in time | Record and stop |
| `test` failure caused by this change (Build counts, a deploy failure from this change, `401` check, log scan, Live check numbers) | Fix on `dev`, R1, push again. At most 3 Corrective pushes in the run, counting an empty flake re-run, then stop with execution IDs, filtered lines, and what was tried |
| `test` failure not caused by this change | Record and stop; do not fix other code |
| Guard failed; `UsernameExistsException`; `UserLambdaValidationException`; record count not 1; a denied Cognito or DynamoDB call | Run cleanup (R8) for what was created, record, and stop the Live check; the Live check result is "blocked" with the reason. A guard failure also stops all later Cognito and Users table work |
| Kiro's command guard blocks a keyed or ID-token request | Do not retry another way: cleanup, record, Owner task |
| Any `beta` failure | B9: stop and report |
| An AWS write beyond R7 and R8 looks needed | Stop and report (none is planned) |

### R12. Spin-off issue (Requirement 21)

```bash
# no-stage
gh auth status 2>&1 | grep -E 'Logged in|not logged' | sed -E 's/ account [^ ]+/ account <user>/'
git remote -v | grep -E '^github\s' | awk '{print $2}' | sort -u
```

The `github` remote must be `https://github.com/63Klabs/atlantis-mcp`. The body (PLAN.md Section 6.9, the fenced Markdown block, from `## Summary` to the end of `## Context`) is copied with `awk` into `<rb>/issue-body.md` and the title into `<rb>/issue-title.txt`. Both files are scanned with `rl_scan`-style fixed-string checks as one Test command and one Beta command (a variant `rl_scan_files <file>...` that scans whole files instead of the staged diff). Then:

```bash
# no-stage
gh issue create --repo 63Klabs/atlantis-mcp --title "Rate limiter: first requests in a window can overwrite each other's count" --body-file <rb>/issue-body.md
```

The command runs once. Its printed URL goes in the Record. On any failure, the issue becomes an Owner task with the title and body file contents copied into the report.

### R13. Record template (Requirement 22)

`.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md`:

```markdown
# Verification record: 0-0-8-rate-limit-record-shared-across-tiers

## Run
(run start time and run ID, `dev` SHA at start, uncommitted files left untouched)

## Red then green (Requirement 9.1, 9.2)
| Test | File | Before the change (failing assertion) | After the change |
(suite and test lines for each run)

## Tests deleted or moved (Requirement 9.4)
| Deleted test or block | Coverage now in |

## Mutation spot checks
| # | Mutation | Failing tests | Reverted |

## Local baseline (Requirement 18)
| Package | Lint | Suites | Tests | Run before push |
(plus vectors identical, loaders identical, src/static suite)

## Documentation check (Requirement 10.6)

## Spin-off issue (Requirement 21)

## Test stage
### Push N
(commit SHAs, execution ID, start, end, duration, stage and phase statuses, filtered Build lines, stack status, PostDeploy lines)
### Stage checks
(unkeyed MCP status and header numbers, profile 401, log scans, Q8 numbers)
### Live check
(tier sequence, status codes, header numbers, profile numbers, cleanup result; or the reason it was skipped or blocked)

## Beta stage
(B1 to B8 results, stack status, alarm logical IDs and states)

## Deviations

## Owner tasks
- [ ] ...
```

Agent users are named "agent user N". No value from either Stage file and no part of `AGENT_TEST_EMAIL` appears. Owner tasks are those in Requirement 22.4, each with its reason; the `TODO.md:13` suggestion is: `- [x] Rate-limit record shared across tiers (0-0-8-rate-limit-record-shared-across-tiers): fixed in v0.0.8; the PutItem race is tracked in <issue URL>`.

## Security considerations

- The key is an HMAC keyed by the salt, so a leaked `pk` cannot be tested against a guessed identity without the salt, and the identity is not stored. The input is versioned and unambiguous (tier without `|`, integer window start, identity last).
- The tier in the key comes from the server-side resolver; clients gain no control. An unknown or inherited tier name cannot select inherited configuration.
- Fail closed: no identity, no salt, or a non-positive limit refuses. A missing layer module fails the cold start.
- No new log line; error messages name inputs, never values. The identity, salt, and key are never logged.
- No IAM, resource, or parameter change.
- Runbook: `CLEAR` on every command, one Stage file per command, secrets only in `0600` files under `mktemp -d`, `--cli-input-json` and curl config files, no values on argv, redaction before anything is recorded, a Guard before every Cognito admin and Users table call, Users table writes conditional on the Agent user's email and sub, cleanup of every Agent user and its key.

## Differences from requirements.md

1. **A missing `rate-window.js` fails the Auth function's cold start, not only the profile route.** Requirement 5.5 expects a `500` on the profile route only, while Requirement 1.5 says a function deployed without the module fails its cold start. `auth-function/index.js:29-32` loads the loader at module scope (0-0-7 Requirement 6.6), and `index.js` is outside this spec's files (Requirement 23.1). This design follows Requirement 1.5: one loader loads both modules, so both functions fail their cold start without the module. The check in Requirement 19.8 still catches it: the unauthenticated profile `GET` returns a `5xx` instead of `401`, and the log scan finds `Runtime.ImportModuleError`. The profile route is still loaded lazily (`routes/index.js` unchanged). Meeting 5.5 literally would need a second loader used only by `services/profile.js`, which would split the loader and contradict 1.5.
2. **One more Auth test file changes.** `auth-function/tests/property/profile-response.property.test.js:222-240` asserts that the profile's `remaining` equals stored values up to 10,000 with limits as low as 100. The cap (Requirement 6.2) breaks it, so it is updated to expect the capped value, under the same rule as the files in Requirement 9.4.
3. **Changelog link position.** See component 8: the spec link ends the first line of the entry, per the changelog convention, with sub-bullets after it.

## Additions beyond requirements.md

Each can be struck.

1. **`computeReportedCounts` export.** One function for the reported `Limit` and `Remaining` in both functions. Without it, Requirements 6.1 to 6.5 would be written twice.
2. **`computeSessionKey` rejects a `|` in the tier.** Keeps the key input unambiguous. Configured tier names never contain `|`.
3. **Identity and salt must be non-empty strings in `checkRateLimit`.** A truthy non-string would make `computeSessionKey` throw (`500`); it now fails closed with the existing `429`.
4. **A refused create stores `limit: 0`.** DynamoDB cannot store `NaN`; nothing reads the attribute.
5. **`getProfile` rejects a missing `cognitoSub` with `401` before the Users lookup.** Places SEC-REQ-5.1-SEM-306-1 at the service boundary, which the controller already maps.
6. **Local gate extras.** `cmp` of the three vector files and the two loaders, and one run of the `src/static` suite because the rate-limits page changes.
7. **API base from the served profile page.** The profile route's URL is read from the page the stage serves, not guessed from `MCP_ENDPOINT`.

## Requirement traceability

| Requirement | Design |
|-------------|--------|
| 1 | Components 1, 2, 6 |
| 2 | Component 1, Data Models, P2 to P4 |
| 3 | Components 1, 3, 4, P5, P11 |
| 4 | Component 3, decision table, P7, P10 |
| 5 | Components 4, 5, P6, P12, Difference 1 |
| 6 | Components 1, 3, 4, P8 |
| 7 | Component 3, decision table, P9 |
| 8 | Component 6, Data Models |
| 9 | Testing Strategy |
| 10 | Component 7 |
| 11 | Component 8 |
| 12, 13 | R0, R2, R6, R7, R9 |
| 14, 15, 16 | R7, R8 |
| 17 | R2 |
| 18 | R1 |
| 19 | R3 to R7, R11 |
| 20 | R10 |
| 21 | R12 |
| 22 | R13 |
| 23 | Ride-along allowlist (R3), "What is not designed here" |

## Implementation order

1. Red tests a, b, c; run on today's code; record.
2. `rate-window.js` with its layer tests and the vector fixture; layer green.
3. Loaders; Read function `rate-limiter.js`; Auth function `profile.js`; delete `window-calculator.js`.
4. Function tests: new files, vector fixtures and tests, updates, deletions; all three packages green; red tests green; record.
5. Mutation spot checks.
6. Template and package descriptions; documentation.
7. Record skeleton; runbook directory; spin-off issue.
8. Local gate; commits; push to `test`; R4 to R7; record on `dev`.
9. Beta loop; record on `dev`.
10. Changelog; final commit and push of `dev`; delete `<rb>`; report.
