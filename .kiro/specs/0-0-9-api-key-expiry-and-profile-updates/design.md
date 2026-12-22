# Design Document

## Overview

This design adds a fixed key expiry to the existing `KEY#<hash>` record, enforces it in the Read function, keeps `ttl` as the account lifetime, records profile sign-in as account activity, shows key and tier dates on the profile page, hides the upgrade section for `paid` and `private`, and completes administrator-forced password changes on the login page.

[requirements.md](requirements.md) is the binding contract (Requirements 1 to 22, D1 to D7, Decisions 8 to 21, W1). [PLAN.md](PLAN.md) holds the evidence and the review. This document says what changes in each file, the names that requirements.md left to design, and how each change is tested. Terms such as Key record, Key expiry, Key state, Expired, Grace date, Legacy rule, Account lifetime, Renewal rule, Resolved tier, Next tier, Expiry header, Page-owned text, Local gate, Record, Implementing agent, and Owner are used with the meaning in the requirements.md glossary.

Paths are relative to `application-infrastructure/` unless they start at the repository root.

### Design principles

1. **One rule, one place.** Every date rule lives in the `tier-common` layer: the key rules and account rules in a new `key-expiry.js`, the Next tier rule next to `resolveRecordTier` in `effective-tier.js`. Callers pass `nowMs` and never do date arithmetic on record values.
2. **Refuse before anything else happens.** The Read function decides the Key state right after the `GetItem` and before `resolveRecordTier`, the rate limiter, and the router. A refused key returns from `resolveAuth` with no write queued.
3. **The Read role gains read access only.** `keyExpiresAt` and `createdAt` are added to `UsersTableAuthRead`. `UsersTableAuthUpdate` keeps its six attributes, so IAM itself stops the Read function from writing `keyExpiresAt`.
4. **Only issue writes `keyExpiresAt`.** Post-confirmation and key regeneration are the only code that writes the attribute. Every other write path is tested to leave it out.
5. **Server values reach the page as text.** The profile page parses every date through one guarded helper and writes with `textContent`. A value that does not parse hides the row instead of rendering "Invalid Date".
6. **Agents stop at the Local gate (W1).** Implementing agents commit on local `dev` and push nothing. The Owner deploys to `test` and runs `MANUAL.md`.

### What is not designed here

No new AWS resource, layer, parameter, trigger, index, or permission for the Auth function. No change to the Cleanup Function, the Users table keys, indexes, TTL setting, or stream, the Cognito user pool or app client, the CORS block, the pipeline, or any Atlantis template. No data migration. No browser test suite. Spin-offs (a) to (d) stay outside this spec (Requirement 21). The profile does not show when the account will be deleted (PLAN.md Section 5).

### Re-check at design time (2026-12-22, `dev` at `12bbadb`)

The working tree holds uncommitted edits to `CHANGELOG.md` and `TODO.md` and this spec directory (untracked). `CHANGELOG.md` has one `(unreleased)` heading, `## v0.0.9 (unreleased)` at line 8.

| Check | Result |
|-------|--------|
| Layer | `src/lambda/layers/tier-common/nodejs/` holds `effective-tier.js` (341 lines, exports at `:331-340`) and `rate-window.js` (exports at `:166-171`). Tests in `tests/unit/` and `tests/property/` (both `*.test.js` and `*.jest.mjs`) |
| Loaders | `read-function/utils/tier-common.js` and `auth-function/utils/tier-common.js` are byte-identical (`diff` empty). `loadTierCommon()` requires `${base}/effective-tier` and `${base}/rate-window` and merges them with `Object.assign` |
| Read resolver | `auth-resolver.js`: `NINETY_DAYS_SEC` `:34`, `ONE_TWENTY_DAYS_SEC` `:37`, `refreshTtl` `:170-188`, `downgradeLapsedTier` `:213-240`, `ProjectionExpression` `:389` (seven names), `if (!record)` 401 `:413-424`, `resolveRecordTier` `:428`, `maintainUserRecord` call `:439`, `TestHarness.getInternals` `:472` |
| Read handler | `index.js`: `authInfo.error` return `:157-158`, `createRateLimitResponse` `:173`, header loop `:180-182`, `X-MCP-Version` `:183`, catch block `:221` |
| 429 builder | `rate-limiter.js:501-515` spreads the passed `headers` into the response and reads `headers['X-RateLimit-Reset']` |
| IAM | `template.yml:2088-2108` `UsersTableAuthRead` (seven attributes), `:2112-2131` `UsersTableAuthUpdate` (six). Both are in the inline policy of `ReadLambdaExecutionRole` (`:1973`). `ReadLambdaFunction` has `Role: !GetAtt ReadLambdaExecutionRole.Arn` (`:859`) |
| IAM guard test | `read-function/tests/unit/architecture/users-table-access.test.js`: `READ_ATTRIBUTES` `:78-80`, `UPDATE_ATTRIBUTES` `:81-83`, assertions L1 to L3 and P1 to P6 (`:284-365`) |
| CORS | `template.yml:683-687`: methods, headers, origin, max age; no expose list. No `Access-Control-Expose-Headers` anywhere in the Read function or cache-data's `Response` |
| Auth role | `template.yml:1294-1305` `UsersTableReadWriteAccess`: `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` on the table and its indexes, no condition |
| 120-day literals | `post-confirmation.js:252`, `key-regenerate.js:68`, `voucher-redeem.js:223`; `auth-resolver.js:34`, `:37` |
| Profile service | `services/profile.js`: return object `:149-160` (`tierExpiresAt: userRecord.tierExpiresAt \|\| null` at `:152`). Read only |
| DAO | `models/user.js`: `queryByEmail` `:137`, `updateUserTier` `:198` (always `attribute_exists(#pk)`, `ReturnValues: 'ALL_NEW'`) |
| Profile page | `public/profile/index.html`: Account `dl` `:38-46`, tier `dl` `:47-64` (`expiry-label` `:63`), API Key section `:72-84`, upgrade section `:101-106` (no id), `displayTierInfo` `:220-258` (never hides the expiry row), `displayCreatedAt` `:276-283`, JWT fallback `:360-380`, regeneration success `:410-416`, voucher redraw `:479` |
| Login page | `public/login/index.html`: one `#login-error` alert (`role="alert"`), `authenticateUser` with `onSuccess` and `onFailure` only (`:114-175`), generic branch `err.message` `:171-173` |
| Forgot-password page | Request, confirm, and success steps (`:23-90`); `updateValidationUI` uses `window.PasswordValidator` (`:196-245`); no query parameter handling |
| Register page | `?verify=<email>` handling at `register/index.html:504-530`, the precedent for a query-parameter email |
| Static tests | `tests/helpers/load-page.mjs` `setupCognitoMock(extraMethods)`; `auth-pages-sdk-gate.jest.mjs` lists `login-btn` for login and `voucher-btn`, `change-password-btn` for profile, and checks only the listed ids for enabling |
| OpenAPI | `template-openapi-spec.yml` is OpenAPI 3.0.0. `/mcp/v1` documents 200, 400, 500 only. `AuthResponse` (`:398`) serves regenerate and redeem; `ProfileResponse` (`:437`) has `email`, `tier`, `tierExpiresAt`, `createdAt`, `rateLimits` |
| Log level | Read and Auth functions use `LOG_LEVEL` `INFO` in PROD (`template.yml:891`, `:1184`), so `DebugAndLog.info` lines appear in every environment |
| Release skill | `.kiro/skills/prepare-release/SKILL.md` step 4 allow-list forbids any change outside `CHANGELOG.md`, package files, `template.yml` `Mappings:`, and the vendored schemas. Step 5 says code changes belong to the verify pass. See Differences found, DF1 |

## Architecture

### Request path for an API key

```mermaid
flowchart TD
    A[Request with key] --> B[IngressGuard]
    B --> C[resolveAuth: hash, GetItem with projection]
    C -->|no item| U[401 Invalid API key]
    C -->|read error| G[public, degraded]
    C -->|item| K{resolveKeyExpiry}
    K -->|expired| E1[log API_KEY_EXPIRED<br/>401 API key expired<br/>no write]
    K -->|malformed| E2[log KEY_EXPIRY_MALFORMED<br/>401 API key expired<br/>no write]
    K -->|active| T[resolveRecordTier]
    T --> W[one background write:<br/>lapse write-back or ttl renewal]
    W --> R[RateLimiter.checkRateLimit]
    R -->|refused| L[429 with X-RateLimit-* and X-MCP-Key-Expires]
    R -->|allowed| H[add X-RateLimit-*, X-MCP-Version, X-MCP-Key-Expires]
    H --> RT[Routes.process]
```

### Who writes what on the Key record

| Writer | `keyExpiresAt` | `createdAt` | `accountCreatedAt` | `ttl` | Condition |
|--------|----------------|-------------|--------------------|-------|-----------|
| Post-confirmation (`PostConfirmation_ConfirmSignUp`) | issue + 120 d | issue | issue | issue + 120 d | `PutItem` as today |
| Key regeneration | regeneration + 120 d | regeneration | copied (old `accountCreatedAt`, else old `createdAt`) | regeneration + 120 d | Delete then `PutItem` as today |
| Read: lapse write-back | never | never | never | now + 120 d | as today |
| Read: renewal | never | never | never | Renewal rule | `attribute_exists(pk)` as today |
| Profile sign-in | never | never | never | Renewal rule | `attribute_exists(pk) AND cognitoSub = :sub` |
| Voucher redemption | never | never | never | now + 120 d | as today |
| Admin tier change (docs) | must not | must not | must not | now + 120 d | operator command |

### Deployment order and rollback

The new `UsersTableAuthRead` attributes are in the inline policy of `ReadLambdaExecutionRole`. `ReadLambdaFunction` reads the role through `!GetAtt ReadLambdaExecutionRole.Arn`, so CloudFormation finishes the role update, policy included, before it updates the function and publishes the new version. The new `GetItem` projection therefore runs only after the policy that allows it exists. IAM is eventually consistent, so the first seconds after the update are the residual risk. `MANUAL.md` check M1 sends a keyed request right after the deploy and confirms the tier is not `public` (Requirement 19.2, PLAN.md Section 4.3).

On PROD-type stages the Read function shifts gradually. The old version ignores `keyExpiresAt`, so an expired key can work on some requests for about 30 minutes (accepted, PLAN.md Section 8). The new Auth function writes `keyExpiresAt` at once, which the old Read version neither reads nor rejects. Rolling back the Read function makes expired keys work again until their `ttl`; no data needs restoring. A rolled-back Read version still has the wider read policy, which it does not use.

## Components and Interfaces

### 1. `tier-common` layer (Requirement 1)

#### 1.1 New file `src/lambda/layers/tier-common/nodejs/key-expiry.js`

Pure, like `effective-tier.js`: no AWS SDK, no I/O, no logging. The clock is read only through `nowMs`. It requires `./effective-tier` for `parseTierExpiry`, so both attributes are parsed by one grammar (Requirement 1.3).

Exports, each with JSDoc (description, `@param`, `@returns`, `@example`, and `@throws` where it throws):

| Export | Value or signature | Notes |
|--------|--------------------|-------|
| `DAY_MS` | `86400000` | |
| `DAY_SEC` | `86400` | |
| `KEY_LIFETIME_DAYS` | `120` | Requirement 1.1 |
| `ACCOUNT_LIFETIME_DAYS` | `120` | Requirement 1.1 |
| `ACCOUNT_RENEWAL_THRESHOLD_DAYS` | `90` | Requirement 1.1 |
| `LEGACY_KEY_GRACE_DATE` | `'2027-01-31T00:00:00Z'` | Decision 21. Written on one line as `const LEGACY_KEY_GRACE_DATE = '2027-01-31T00:00:00Z';` so the release step can read it with `sed` |
| `LEGACY_KEY_GRACE_MS` | `parseTierExpiry(LEGACY_KEY_GRACE_DATE, 0).expiresAtMs` | Computed at load. A unit test pins it to `Date.UTC(2027, 0, 31)` |
| `KEY_STATE` | `Object.freeze({ ACTIVE: 'active', EXPIRED: 'expired', MALFORMED: 'malformed' })` | Glossary "Key state" |
| `resolveKeyExpiry(record, nowMs = Date.now())` | returns `{ state, expiresAtMs, isLegacy }` | Requirement 1.2, 1.3 |
| `computeKeyExpiresAt(issuedAtMs)` | returns an ISO 8601 UTC string | Requirement 1.4 |
| `computeAccountTtl(nowMs)` | returns `Math.floor(nowMs / 1000) + ACCOUNT_LIFETIME_DAYS * DAY_SEC` | The "now + 120 days" used by registration, regeneration, redemption, and the lapse write-back |
| `renewAccountTtl(currentTtl, nowMs)` | returns the new `ttl` or `null` | Requirement 1.5 |

`resolveKeyExpiry(record, nowMs)`:

1. `record.keyExpiresAt` is `null` or `undefined`: Legacy rule. Parse `record.createdAt` with `parseTierExpiry(record.createdAt, nowMs)`. When its state is `active` or `lapsed`, `natural = expiresAtMs + KEY_LIFETIME_DAYS * DAY_MS`; otherwise (`none` or `malformed`) there is no natural date. `expiresAtMs = Math.max(natural ?? -Infinity, LEGACY_KEY_GRACE_MS)`. `isLegacy = true`.
2. Otherwise parse `record.keyExpiresAt` with `parseTierExpiry`. State `malformed` (a non-string, a string over 29 characters, or a string that does not match) gives `{ state: 'malformed', expiresAtMs: null, isLegacy: false }`.
3. Otherwise `expiresAtMs` is the parsed instant, `isLegacy = false`.
4. For steps 1 and 3: `state = expiresAtMs <= nowMs ? 'expired' : 'active'` (Requirement 1.3: equal to now is Expired).

A record of `null` or `undefined` is a programming error; the function throws `TypeError('record is required')`. No caller passes one: `resolveAuth` checks `!record` first, and the profile service throws 422 first.

`computeKeyExpiresAt(issuedAtMs)` returns `new Date(issuedAtMs + KEY_LIFETIME_DAYS * DAY_MS).toISOString()`. It throws `TypeError` when `issuedAtMs` is not a finite number, so a bad clock value never writes `"Invalid Date"` into a record.

`renewAccountTtl(currentTtl, nowMs)` keeps the current `refreshTtl` rule exactly:

```javascript
const nowSec = Math.floor(nowMs / 1000);
// >! No numeric ttl, or at least 90 days left: nothing to renew (same rule as before this spec)
if (typeof currentTtl !== 'number' || !Number.isFinite(currentTtl) ||
    currentTtl >= nowSec + ACCOUNT_RENEWAL_THRESHOLD_DAYS * DAY_SEC) {
  return null;
}
return nowSec + ACCOUNT_LIFETIME_DAYS * DAY_SEC;
```

`Number.isFinite` is new: a `NaN` or `Infinity` cannot come from the Document Client, and this keeps the result a finite number.

#### 1.2 Next tier rule in `effective-tier.js`

The Next tier rule is a tier rule, used by the profile and by redemption, so it goes next to `resolveRecordTier` (Requirement 8.3, 9.1). New export:

`resolveTierTimeline(record, nowMs = Date.now())` returns `{ resolution, tier, tierExpiresAt, nextTier, nextTierExpiresAt }`:

| `resolveRecordTier(record, nowMs)` gives | `tier` | `tierExpiresAt` | `nextTier`, `nextTierExpiresAt` |
|------------------------------------------|--------|-----------------|---------------------------------|
| state `none` | stored tier | `null` | `null`, `null` |
| state `active` | stored tier | `toIso(expiresAtMs)` | evaluate `resolveRecordTier(record, expiresAtMs)` (the stored tier is lapsed at that instant): when it has `restoreTo`, `restoreTo.tier` and `toIso(restoreTo.expiresAtMs)` (`null` when the restored tier has no end date); otherwise `'registered'`, `null` |
| state `malformed` | `'registered'` | `null` | `null`, `null` |
| state `lapsed`, `restoreTo` set | `restoreTo.tier` | `toIso(restoreTo.expiresAtMs)`, or `null` when `restoreTo.state` is `none` | when `tierExpiresAt` is not `null`: `'registered'`, `null` (the write-back removes the fallback attributes, so nothing remains under the restored tier); otherwise `null`, `null` |
| state `lapsed`, no `restoreTo` | `'registered'` | `null` | `null`, `null` |

`toIso(ms)` is `new Date(ms).toISOString()`. `resolution` is the `resolveRecordTier(record, nowMs)` result, returned so callers log `TIER_EXPIRY_MALFORMED` from the same evaluation instead of resolving twice. The function is pure and adds no new parsing: all dates go through `parseTierExpiry`.

`tierExpiresAt` changes form for some records: a stored `2027-08-29` or `2030-12-31T10:30:00+05:30` is returned normalized to UTC with milliseconds (`2027-08-29T00:00:00.000Z`). Requirement 8.2 asks for an ISO 8601 UTC string, and the page parses either form.

#### 1.3 Loaders (Requirement 1.7)

Both `utils/tier-common.js` files get the same edit, so they stay byte-identical:

```javascript
const effectiveTier = require(`${base}/effective-tier`);
const rateWindow = require(`${base}/rate-window`);
const keyExpiry = require(`${base}/key-expiry`);
return Object.assign({}, effectiveTier, rateWindow, keyExpiry);
```

The module JSDoc names the third file. No export name collides (`DAY_MS` exists today only as a private constant in `voucher-redeem.js`, not in the layer). A new unit test in each function, `tests/unit/utils/tier-common-loader.test.js`, asserts that every export of the three layer modules is present on the loaded object with the same value, and that the two loader files are identical (read both with `fs`, compare strings).

#### 1.4 Constants in the callers (Requirement 1.8)

| File | Today | After |
|------|-------|-------|
| `auth-resolver.js` | `NINETY_DAYS_SEC`, `ONE_TWENTY_DAYS_SEC` literals | Removed as literals. `refreshTtl` calls `TierCommon.renewAccountTtl`; `downgradeLapsedTier` calls `TierCommon.computeAccountTtl`. `TestHarness.getInternals()` still returns `NINETY_DAYS_SEC` and `ONE_TWENTY_DAYS_SEC`, now computed from the layer constants, so existing property tests keep their imports |
| `post-confirmation.js` | `120 * 24 * 60 * 60` | `TierCommon.computeAccountTtl(nowMs)`, `TierCommon.computeKeyExpiresAt(nowMs)` |
| `key-regenerate.js` | same | same |
| `voucher-redeem.js` | same | `TierCommon.computeAccountTtl(nowMs)`. Its private `DAY_MS` stays: it converts `voucher.durationDays`, which is a voucher rule, not a key or account rule |

A new layer test, `tests/unit/no-local-lifetimes.test.js`, reads the four caller files and fails if any contains `120 * 24`, `90 * 24`, `120*24`, or `90*24`.

### 2. Read function (Requirements 3 to 6)

#### 2.1 `utils/auth-resolver.js`

Projection. A module constant lists the attributes, and the projection is built from it:

```javascript
/** Attributes the Read function reads from a Key record; must equal UsersTableAuthRead's list. */
const USERS_READ_ATTRIBUTES = Object.freeze([
  'pk', 'tier', 'tierExpiresAt', 'ttl', 'cognitoSub', 'fallbackTier', 'fallbackExpiresAt',
  'keyExpiresAt', 'createdAt'
]);
```

`ExpressionAttributeNames` maps `#a0` to `#a8` to these names in order, and `ProjectionExpression` is `'#a0, #a1, ..., #a8'`, both built once at module load. `TestHarness.getInternals()` adds `USERS_READ_ATTRIBUTES` (Requirement 4.4).

New private helper `checkKeyExpiry(record, nowMs)` returns `null` for an active key, or the refusal:

```javascript
const keyExpiry = TierCommon.resolveKeyExpiry(record, nowMs);
if (keyExpiry.state === TierCommon.KEY_STATE.MALFORMED) {
  // >! Fail closed. Log only the value's type and the value cut to 40 characters, never pk, cognitoSub, or email.
  const { valueType, value } = TierCommon.malformedExpiryLogFields('', record.keyExpiresAt, 'keyExpiresAt');
  DebugAndLog.warn(`KEY_EXPIRY_MALFORMED ${JSON.stringify({ valueType, value })}`);
  return { refused: true, keyExpiry };
}
if (keyExpiry.state === TierCommon.KEY_STATE.EXPIRED) {
  // >! One line per refusal, no identifier, so Logs Insights can count them after release
  DebugAndLog.info(`API_KEY_EXPIRED ${JSON.stringify({ legacy: keyExpiry.isLegacy })}`);
  return { refused: true, keyExpiry };
}
return { refused: false, keyExpiry };
```

`legacy` is a boolean, not an identifier; it tells the Owner how many refusals came from the Legacy rule after the Grace date.

`resolveAuth` after `if (!record)`:

1. `const nowMs = Date.now();` read once.
2. `checkKeyExpiry(record, nowMs)`. When refused, return `{ error: true, errorResponse: buildKeyExpiredResponse() }` without calling `resolveRecordTier` or `maintainUserRecord` (Requirement 3.1 to 3.3).
3. Otherwise `TierCommon.resolveRecordTier(record, nowMs)` and `maintainUserRecord(pk, record, resolution, nowMs)` as today, with `nowMs` passed through so one request uses one clock reading.
4. The authenticated result adds `keyExpiresAt: new Date(keyExpiry.expiresAtMs).toISOString()`.

`buildKeyExpiredResponse()` is a private function that returns a new object each call:

```javascript
{
  statusCode: 401,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'API key expired' } })
}
```

It is the same shape as the `Invalid API key` response at `:413-424`, which is unchanged (Requirement 3.5). Nothing from the record or the error reaches the body (SEC-REQ-3.2-EC-209-1-1, -1-2).

`refreshTtl(pk, record, nowMs)`: `const newTtl = TierCommon.renewAccountTtl(record.ttl, nowMs); if (newTtl === null) return;` then the same conditional `UpdateItem` as today with `:newTtl`. `downgradeLapsedTier(pk, record, resolution, nowMs)`: `':newTtl': TierCommon.computeAccountTtl(nowMs)`. Both keep their conditions and attribute names (Requirement 5.1), so `UsersTableAuthUpdate` still covers them.

The `@returns` JSDoc of `resolveAuth` adds `returns.keyExpiresAt` (ISO 8601 UTC, authenticated results only) and an example for the expired refusal. The file's module JSDoc and the `resolveAuth` flow list add the key expiry step.

#### 2.2 `index.js` (Requirement 6)

Header name: **`X-MCP-Key-Expires`**, following `X-MCP-Version` and `X-MCP-Auth-Status`. Value: the ISO 8601 UTC string from `authInfo.keyExpiresAt`, for example `2027-04-21T14:03:00.000Z`.

After the `authInfo.error` return and before the rate limit check:

```javascript
// >! Tell the holder of a valid key when it stops working. Only an active key gets the header;
// >! no key, an unknown key, and a refused key never reach this line with keyExpiresAt set.
const keyHeaders = authInfo.keyExpiresAt ? { 'X-MCP-Key-Expires': authInfo.keyExpiresAt } : {};
```

- 429 path: `RateLimiter.createRateLimitResponse({ ...rateLimitCheck.headers, ...keyHeaders }, rateLimitCheck.retryAfter)`. `createRateLimitResponse` and its `X-RateLimit-Reset` read are unchanged.
- Allowed path: after the `X-RateLimit-*` loop, `for (const [name, value] of Object.entries(keyHeaders)) { response.addHeader(name, value); }`. Every routed response shares this `Response`, including unknown methods and tools (Requirement 6.2).
- The 401 paths return before this code, and the public and degraded results have no `keyExpiresAt` (Requirement 6.3).

No CORS change (Requirement 6.4). Like `X-RateLimit-*`, the header is readable by MCP clients, `curl`, and same-origin pages, and not by cross-origin browser scripts, because no `Access-Control-Expose-Headers` is sent for any of them. The handler's JSDoc example lists the new header.

#### 2.3 `template.yml` (Requirement 4)

`UsersTableAuthRead` `dynamodb:Attributes` gains `- keyExpiresAt` and `- createdAt` after `- fallbackExpiresAt`. The comment above it is unchanged, since it already says the list must match the projection. Nothing else in the template changes (Requirement 4.3, 4.5).

### 3. Auth function (Requirements 2, 5, 7, 8, 9)

#### 3.1 `handlers/post-confirmation.js` (Requirement 2.1)

Adds `const TierCommon = require('../utils/tier-common');`. In `handler`, `const nowMs = Date.now(); const issuedAt = new Date(nowMs).toISOString();` and the record becomes:

```javascript
{
  pk: `KEY#${keyHash}`, email, tier, cognitoSub,
  createdAt: issuedAt,
  accountCreatedAt: issuedAt,
  keyExpiresAt: TierCommon.computeKeyExpiresAt(nowMs),
  ttl: TierCommon.computeAccountTtl(nowMs),
  tierExpiresAt
}
```

The trigger-source dispatch is unchanged, so only `PostConfirmation_ConfirmSignUp` writes a record.

#### 3.2 `services/key-regenerate.js` (Requirement 2.2, 2.4, 2.5)

Adds the `TierCommon` require. The lookup is unchanged and never reads `keyExpiresAt`, so an expired or malformed key regenerates like any other (Requirement 2.4). The new record:

```javascript
const newRecord = {
  pk: `KEY#${newKeyHash}`,
  email: existingRecord.email,
  tier: existingRecord.tier,
  cognitoSub: existingRecord.cognitoSub,
  createdAt: issuedAt,
  keyExpiresAt: TierCommon.computeKeyExpiresAt(nowMs),
  ttl: TierCommon.computeAccountTtl(nowMs),
  tierExpiresAt: existingRecord.tierExpiresAt || null
};
// >! Member since stays stable across regenerations (Decision 13); a legacy record gives its createdAt
const accountCreatedAt = existingRecord.accountCreatedAt ?? existingRecord.createdAt;
if (accountCreatedAt !== undefined && accountCreatedAt !== null) {
  newRecord.accountCreatedAt = accountCreatedAt;
}
```

The fallback copy and the Cognito update are unchanged. When the old record has neither attribute (never written by this code), `accountCreatedAt` is omitted and the profile falls back to `createdAt`. The return value becomes `{ apiKey, message, createdAt: newRecord.createdAt, keyExpiresAt: newRecord.keyExpiresAt }`. The controller passes the object through unchanged.

#### 3.3 `services/voucher-redeem.js` (Requirement 5.2, 9)

- `const ttl = TierCommon.computeAccountTtl(nowMs);`
- After the successful write, the response adds the Next tier of the record as written:

```javascript
const written = {
  tier: decision.tier,
  tierExpiresAt: decision.tierExpiresAt,
  fallbackTier: decision.fallback === undefined ? userRecord.fallbackTier
    : (decision.fallback === null ? undefined : decision.fallback.tier),
  fallbackExpiresAt: decision.fallback === undefined ? userRecord.fallbackExpiresAt
    : (decision.fallback === null ? undefined : decision.fallback.tierExpiresAt)
};
const timeline = TierCommon.resolveTierTimeline(written, nowMs);
return {
  tier: decision.tier,
  tierExpiresAt: decision.tierExpiresAt,
  nextTier: timeline.nextTier,
  nextTierExpiresAt: timeline.nextTierExpiresAt,
  message: 'Voucher redeemed successfully'
};
```

`tier` and `tierExpiresAt` keep their values (Requirement 9.1). `decision.tierExpiresAt` is always a future ISO string, so `nextTier` is always set. `updateUserTier` is unchanged and never names `keyExpiresAt` (Requirement 9.2).

#### 3.4 `models/user.js`: new `renewAccountTtl` (Requirement 7.2)

```javascript
/**
 * Extend the account lifetime of a user record after a profile sign-in.
 * ...JSDoc with @param pk, @param cognitoSub, @param ttl, @returns {Promise<void>},
 * @throws ConditionalCheckFailedException or any other DynamoDB error, @example
 */
async function renewAccountTtl(pk, cognitoSub, ttl) {
  await getDocClient().send(new UpdateCommand({
    TableName: Config.settings().usersTable,
    Key: { pk },
    UpdateExpression: 'SET #ttl = :ttl',
    // >! Only the record that belongs to the signed-in Cognito user, and never a recreated item
    ConditionExpression: 'attribute_exists(#pk) AND #sub = :sub',
    ExpressionAttributeNames: { '#pk': 'pk', '#ttl': 'ttl', '#sub': 'cognitoSub' },
    ExpressionAttributeValues: { ':ttl': ttl, ':sub': cognitoSub },
    ReturnValues: 'NONE'
  }));
}
```

It does not log; the service decides how to log. It is exported and listed in the module's exports.

#### 3.5 `services/profile.js` (Requirements 7, 8)

`getProfile(email, cognitoSub)` flow after this change. Steps 1 to 7 are today's, with step 2 and step 8 changed and step 9 new:

1. Refuse a missing `cognitoSub` (401), query by email, 422 when no record. No write on these paths (Requirement 7.4).
2. `const nowMs = Date.now(); const timeline = TierCommon.resolveTierTimeline(userRecord, nowMs);` The `TIER_EXPIRY_MALFORMED` logging reads `timeline.resolution` as it reads `resolution` today. `effectiveTier = timeline.tier`.
3. to 7. Tier limits, session salt, window, session key, Sessions read, reported counts, unchanged.
8. Key fields: `const keyExpiry = TierCommon.resolveKeyExpiry(userRecord, nowMs);`
9. Profile sign-in write (Requirement 7.1 to 7.3), only now that every read has succeeded, so a failed profile request makes no write (Requirement 5.5):

```javascript
await recordProfileSignIn(userRecord, cognitoSub, nowMs);
```

`recordProfileSignIn` is a private function (exposed through `TestHarness`):

```javascript
const newTtl = TierCommon.renewAccountTtl(userRecord.ttl, nowMs);
if (newTtl === null) {
  return;
}
// >! Do not extend a record that belongs to another Cognito user (spin-off (a), Requirement 21.3)
if (userRecord.cognitoSub !== cognitoSub) {
  DebugAndLog.warn('PROFILE_SIGNIN_RENEWAL_SKIPPED {"reason":"owner"}');
  return;
}
try {
  await UserDao.renewAccountTtl(userRecord.pk, cognitoSub, newTtl);
} catch (err) {
  // >! The profile is still returned. Log the reason only, never pk, cognitoSub, or email.
  const reason = err && err.name === 'ConditionalCheckFailedException' ? 'condition' : 'error';
  DebugAndLog.warn(`PROFILE_SIGNIN_RENEWAL_SKIPPED ${JSON.stringify({ reason })}`);
}
```

The in-memory check saves a write that the condition would refuse anyway; the condition still covers a record that changes between the read and the write. The write is awaited, not fire-and-forget, because the Auth function may freeze after the response. It happens at most once per user per about 30 days (Renewal rule). `err.message` is not logged: a DynamoDB condition message can quote values.

Return object (Requirement 8; field names settled here, Requirement 8.6):

| Field | Value | New |
|-------|-------|-----|
| `email` | `userRecord.email` | |
| `tier` | `timeline.tier` (Resolved tier) | |
| `tierExpiresAt` | `timeline.tierExpiresAt` | value rule changed (Requirement 8.2) |
| `nextTier` | `timeline.nextTier` | yes |
| `nextTierExpiresAt` | `timeline.nextTierExpiresAt` | yes |
| `createdAt` | `userRecord.createdAt` (the key's issue time, as today) | |
| `keyExpiresAt` | `keyExpiry.expiresAtMs === null ? null : new Date(keyExpiry.expiresAtMs).toISOString()` | yes |
| `keyState` | `keyExpiry.state` | yes |
| `memberSince` | `userRecord.accountCreatedAt ?? userRecord.createdAt ?? null` | yes |
| `rateLimits` | as today | |

`createdAt` already is the key's issue time, so Requirement 8.4's "key's `createdAt`" is this field, and the regeneration response uses the same name. `memberSince` is the account date (Requirement 8.5). For a legacy record `keyExpiresAt` is the Legacy-rule date. No `pk`, `cognitoSub`, `ttl`, or hash is returned (Requirement 8.7). The `@returns` JSDoc lists every field.

The controller is unchanged: errors from steps 1 to 7 map as today, and step 9 never throws.

### 4. Profile page `public/profile/index.html` (Requirements 10 to 12)

#### 4.1 Markup

Account section: `created-label` and `account-created` keep their ids; they now show `memberSince`.

Tier section: after `tier-expiry`, add

```html
<dt id="next-tier-label" class="hidden">Then:</dt>
<dd id="next-tier" class="hidden">—</dd>
```

The `expiry-label` text becomes "Tier ends".

API Key section: the paragraph becomes "For security purposes, your current API key is not displayed. API keys are valid for 120 days from issue. Generate a new one if needed. The old key stops working immediately." (Requirement 10.7). Before the alerts, add

```html
<dl class="profile-info">
  <dt id="key-issued-label" class="hidden">Issued</dt>
  <dd id="key-issued" class="hidden">—</dd>
  <dt id="key-expires-label" class="hidden">Expires</dt>
  <dd id="key-expires" class="hidden">—</dd>
</dl>
<div id="key-expiry-notice" class="alert alert-warning" role="status" aria-live="polite"></div>
```

Upgrade section: `<section id="upgrade-section" class="profile-section hidden" aria-labelledby="payment-heading">`. Hidden in markup, so it cannot flash (Requirement 12.4).

#### 4.2 Script

New private helpers in the page script (JSDoc like the existing ones):

| Function | Behavior |
|----------|----------|
| `parseDateMs(value)` | Returns `null` unless `value` is a non-empty string and `new Date(value).getTime()` is a finite number; otherwise the number. The only place the page parses a server date |
| `setRow(labelId, valueId, text)` | `text === null`: add `hidden` to both and set the value to `—`. Otherwise set `textContent` and remove `hidden` |
| `formatTierName(tier)` | Today's capitalization, moved out of `displayTierInfo` |
| `displayTierInfo(data)` | Today's tier name and rate rows. Then: `expiryMs = parseDateMs(data.tierExpiresAt)`. When `null`, hide the end-date row and the "Then:" row. Otherwise show `toLocaleDateString()`, and show "Then:" as `formatTierName(data.nextTier || 'registered')` plus `' until ' + date` when `parseDateMs(data.nextTierExpiresAt)` is not `null`. Ends with `updateUpgradeVisibility(tier)` |
| `updateUpgradeVisibility(tier)` | Removes `hidden` from `#upgrade-section` only when `tier === 'registered'`; adds it otherwise (Requirement 12.1 to 12.3) |
| `displayMemberSince(value)` | `setRow('created-label', 'account-created', ...)` with the parsed date or `null`. Replaces `displayCreatedAt` |
| `displayKeyInfo(data)` | Shows `createdAt` as Issued and `keyExpiresAt` as Expires through `parseDateMs` and `setRow`, then `updateKeyNotice(data.keyState, data.keyExpiresAt)` |
| `updateKeyNotice(state, expiresAt)` | Writes one Page-owned message or clears the notice (table below) |

Notice rules (Requirement 10.2 to 10.4). `DAY_MS = 86400000`, `NOTICE_DAYS = 14`, `expMs = parseDateMs(expiresAt)`:

| Condition | Text (Page-owned, `textContent`) |
|-----------|-----------------------------------|
| `state === 'malformed'`, or `state === 'expired'` and `expMs === null` | "Your API key has expired. Choose Regenerate API Key to get a new key." |
| `state === 'expired'` | "Your API key expired on {date}. Choose Regenerate API Key to get a new key." |
| `state === 'active'`, `expMs !== null`, and `expMs - Date.now() <= NOTICE_DAYS * DAY_MS` | "Your API key expires on {date}. Choose Regenerate API Key before then. The old key stops working as soon as you do." |
| anything else | notice cleared (`textContent = ''`, `visible` removed) |

`{date}` is `new Date(expMs).toLocaleDateString()`. The "soon" check uses the browser clock; the server's `keyState` decides "expired". An active key whose expiry has passed by the browser clock gets the "soon" text, which stays true until the server says otherwise.

Call sites:

- Profile loaded (`result.ok`): `displayEmail`, `displayMemberSince(result.data.memberSince)`, `displayTierInfo(result.data)`, `displayKeyInfo(result.data)`.
- JWT fallback (both branches): `displayEmail`, `displayTierInfo({ tier: claims['custom:tier'] || 'registered', tierExpiresAt: null })`. Member since and key rows stay hidden (Requirement 10.6, 11.4, 11.5). The upgrade section follows the tier shown (Requirement 12.2).
- Regeneration success: after today's key display, `displayKeyInfo({ createdAt: result.data.createdAt, keyExpiresAt: result.data.keyExpiresAt, keyState: 'active' })`, which also clears the notice (Requirement 10.5).
- Voucher success: `displayTierInfo({ tier, tierExpiresAt, nextTier, nextTierExpiresAt })` from the response (Requirement 11.3). The success message builds its date through `parseDateMs` and omits "until" when it is `null`.

Every server value is written with `textContent` (SEC-REQ-11.2-EC-79-1-1). No `innerHTML` is added. The page keeps its existing `result.data.error` text in the regenerate and voucher error alerts; changing those is outside this spec.

### 5. Login page `public/login/index.html` (Requirements 13, 14)

#### 5.1 Markup

After `#login-form`, inside `.auth-form`:

```html
<div id="new-password-step" class="hidden">
  <p id="new-password-info" class="alert alert-info visible" role="status">An administrator requires you to set a new password before you sign in.</p>
  <form id="new-password-form" novalidate>
    <div class="form-group">
      <label for="new-password-input">New password</label>
      <input type="password" id="new-password-input" name="new-password" required autocomplete="new-password"
             aria-required="true" aria-describedby="new-password-requirements">
      <div id="new-password-requirements"></div>
    </div>
    <div class="form-group">
      <label for="confirm-new-password-input">Confirm new password</label>
      <input type="password" id="confirm-new-password-input" name="confirm-new-password" autocomplete="new-password"
             aria-required="true" aria-describedby="new-password-match-status">
      <div id="new-password-match-status"></div>
    </div>
    <div id="new-password-announcements" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>
    <button type="submit" class="btn" id="new-password-btn" disabled>Set New Password</button>
  </form>
</div>
```

Add `<script src="/js/password-validator.js?v={{{settings.assetVersion}}}"></script>` before the page script, as `forgot-password/index.html` loads it. It is a local file, so `external-scripts-pinned.jest.mjs` is unaffected (Requirement 14.4). The implementing agent copies the exact tag form from the forgot-password page.

#### 5.2 Script

State in the page closure only (Requirement 13.7): `var challengeUser = null; var challengeEmail = '';`. Nothing is written to storage, cookies, or the URL.

`authenticateUser(authDetails, callbacks)` gains:

```javascript
newPasswordRequired: function() {
  // >! The challenge session lives only on this CognitoUser object, in page memory.
  // >! User attributes from the challenge are ignored; none are sent back (Requirement 13.4).
  challengeUser = cognitoUser;
  challengeEmail = email;
  showNewPasswordStep();
}
```

`showNewPasswordStep()`: hide the error alert, clear and reset the sign-in password field, restore `login-btn` text, hide `#login-form`, show `#new-password-step`, focus `#new-password-input` (Requirement 13.2, 13.8).

Live validation: `input` listeners on both new fields call `window.PasswordValidator.validateForm(newPassword, confirm)` and an `updateNewPasswordUI(result)` copied from the forgot-password `updateValidationUI` with the new ids (requirements list, match status, `aria-invalid`, live region from `getAriaLiveRegion`). Then `newPasswordBtn.disabled = !window.PasswordValidator.isReadyForSubmission(newPassword, confirm)` (Requirement 13.3). The button is never enabled at page load, so the SDK gate keeps it closed when the SDK is missing.

Submit: `preventDefault`; re-check `isReadyForSubmission` (focus `getFirstErrorField` and stop when not ready); disable the button and set "Setting password…"; then

```javascript
challengeUser.completeNewPasswordChallenge(newPassword, {}, {
  onSuccess: function() { window.location.href = '/profile/'; },
  onFailure: function(err) { handleChallengeFailure(err); }
});
```

`handleChallengeFailure(err)` (Page-owned text only; `err.message` is never shown):

| `err.code` | Result |
|------------|--------|
| `InvalidPasswordException` | Stay on the step, re-enable the button, show "Your new password does not meet the password requirements. Choose a different password." in `#login-error`, focus `#new-password-input` |
| anything else (including `NotAuthorizedException` for an expired session) | `returnToSignIn('Your sign-in session expired or could not be completed. Sign in again with your temporary password.')`: clear `challengeUser`, clear both new fields, hide the step, show `#login-form` with `email` set to `challengeEmail` and the password empty, enable `login-btn`, show the message, focus `#password` |

Only Cognito's success callback issues tokens, so `/profile/` is reached with a session only after the challenge succeeds (Requirement 13.5).

`onFailure` gains a branch before the credential branch:

```javascript
if (err.code === 'PasswordResetRequiredException') {
  // >! Page-owned text; the email goes only into this user's own redirect, URL-encoded
  showInfo('An administrator requires you to reset your password. Redirecting to password reset…');
  setTimeout(function() {
    window.location.href = '/forgot-password/?admin-reset=' + encodeURIComponent(email);
  }, 2000);
  return;
}
```

`showInfo` uses the same `alert-info` class switch as the unverified branch. The two-second delay matches that branch, so the notice is announced before the page changes (Requirement 14.1).

The generic branch becomes `showError('Sign-in failed. Please try again.');` (Requirement 14.3). The `UserNotConfirmedException`, `NotAuthorizedException`, and `UserNotFoundException` branches are unchanged.

### 6. Forgot-password page `public/forgot-password/index.html` (Requirement 14.2)

Query parameter: **`admin-reset=<email>`**. One parameter carries the email and marks the administrator case, like `?verify=<email>` on the register page.

Markup: inside `#request-step`, after `#reset-error`, add `<div id="admin-reset-info" class="alert alert-info" role="status"></div>`.

Script, after every listener is attached and before the buttons are enabled:

```javascript
// >! Page-owned notice; the parameter only pre-fills the email after an allowlist check
var adminResetEmail = new URLSearchParams(window.location.search).get('admin-reset');
if (isPlausibleEmail(adminResetEmail)) {
  emailInput.value = adminResetEmail;
  adminResetInfo.textContent = 'An administrator requested a password reset for your account. Send a reset code, then enter it with a new password.';
  adminResetInfo.classList.add('visible');
}
```

`isPlausibleEmail(value)`: `typeof value === 'string' && value.length >= 3 && value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value)`. The length check runs first and the pattern has no nested quantifier, so it is ReDoS-safe. A value that fails is ignored, and the page behaves as today. The value is assigned to `input.value`, never parsed as HTML. Without the parameter nothing changes.

The user then sends a reset code with today's request step. That code replaces the one the administrator's reset sent, which keeps one path for both cases. `MANUAL.md` check M9 confirms that `forgotPassword` succeeds for a user in the reset-required state.

### 7. OpenAPI spec `template-openapi-spec.yml` (Requirement 15)

- `ProfileResponse`: add `nextTier` (string, nullable, enum `paid`, `private`, `registered`), `nextTierExpiresAt` (string, nullable), `keyExpiresAt` (string, nullable), `keyState` (string, enum `active`, `expired`, `malformed`), `memberSince` (string, nullable), each with an example. Re-describe `createdAt` as "ISO 8601 time the current API key was issued", and `tierExpiresAt` as "End of the resolved tier as an ISO 8601 UTC string, or null when it has no end date or the stored date is malformed".
- Split `AuthResponse`: `KeyRegenerateResponse` (`message`, `apiKey`, `createdAt`, `keyExpiresAt`) and `VoucherRedeemResponse` (`message`, `tier`, `tierExpiresAt`, `nextTier`, `nextTierExpiresAt`). Point the regenerate and redeem `200` responses at them. Remove `AuthResponse` when no `$ref` remains (the implementing agent greps the file).
- `/mcp/v1` `post`: add a `'401'` response with `MCPError` content and a description naming both messages ("Invalid API key" and "API key expired", code `-32001`). Add `headers.X-MCP-Key-Expires` (string, format `date-time`, example `2027-04-21T14:03:00.000Z`) to the `'200'` response, and a `'429'` response with the same header. The integration block is unchanged.
- No path, method, or integration changes, so `.kiro/steering/openapi-spec-sync.md`'s template steps do not apply beyond keeping schemas and responses in step with the handlers (Requirement 15.3). A YAML parse check runs in the Local gate through the existing OpenAPI tests in `read-function/tests`.

### 8. Documentation (Requirement 16)

| File | Change |
|------|--------|
| `ARCHITECTURE.md` "User record lifecycle" (`:721-748`) | Rewrite: the record holds a fixed `keyExpiresAt` set only at issue; the Read function refuses an expired or malformed key with 401 before any write; the Legacy rule and Grace date; `ttl` is the Account lifetime, extended by the qualifying activities (D4) and never by an expired or unknown key; profile sign-in write with the `cognitoSub` condition; `UsersTableAuthRead` lists nine attributes; the `X-MCP-Key-Expires` header. Update the Users item shape wherever `ARCHITECTURE.md` lists attributes |
| `docs/admin-ops/user-management.md` | Schema table adds `keyExpiresAt`, `accountCreatedAt`; `createdAt` reads "time the current key was issued"; `ttl` reads as the Account lifetime. "Change a user's tier": the commands still set `ttl` 120 days ahead, which extends the account, and must not name `keyExpiresAt`. New section "Force a password change" with `admin-set-user-password --no-permanent` and `admin-reset-user-password`, `--profile <profile>` placeholders, the temporary password read with `read -s` so it is not in shell history, the 7-day pool default, what the user sees at sign-in, and a warning not to create users with `admin-create-user` (no Users record, profile returns 422) |
| `docs/admin-ops/post-deploy-verification.md` | Near `:11`: the stored verification key expires 120 days after issue. A "Replace the verification key" subsection: sign in as the verification user, regenerate, store the new key with `aws ssm put-parameter --type SecureString --overwrite` reading the value from `read -s`, and link the developer page's existing lookup commands |
| `PRIVACY.md:28` | Replace the 180-day sentences with Decision 18's text, keeping the paragraph's first two sentences |
| `docs/end-user/integration/README.md` "API Key Authentication" | Keys are valid 120 days from issue; the `X-MCP-Key-Expires` header; regenerate from the profile |
| `docs/end-user/troubleshooting/README.md` | New "Problem: HTTP 401 API key expired" (cause, regenerate from profile, update the client). Rewrite "API key returns 401 after a long break": the account is kept 90 to 120 days after the last activity listed in D4; a key alone stops after 120 days whatever its use |
| `.kiro/skills/prepare-release/SKILL.md`, `docs/developer/release-process.md` | Grace date step (Section 9) |

Examples in every document use placeholders such as `<email>` and `atl_...`; no real key, hash, account ID, or email (Requirement 16.6).

### 9. Release checklist (Requirement 17)

`.kiro/skills/prepare-release/SKILL.md` step 1 gains a precondition, and `docs/developer/release-process.md` "Prepare pass" describes it:

```bash
GRACE=$(sed -n "s/^const LEGACY_KEY_GRACE_DATE = '\(.*\)';$/\1/p" application-infrastructure/src/lambda/layers/tier-common/nodejs/key-expiry.js)
RELEASE=$(sed -n '0,/^## v[0-9.]* (\([0-9-]*\))$/s//\1/p' CHANGELOG.md)
```

When `GRACE` is empty, the Legacy rule has been removed and the check is skipped. Otherwise the skill confirms that `GRACE` is at least 30 days after `RELEASE` (`date -u -d`). If it is not, the skill stops: moving the date is a code change, which step 5 assigns to the verify pass. The stop message tells the maintainer to restore the CHANGELOG header, set `LEGACY_KEY_GRACE_DATE` to a date at least 30 days after the planned release in a verify-pass commit, rerun the `tier-common`, Read, and Auth suites, update the Grace date in the CHANGELOG entry, and promote again. See DF1.

### 10. Changelog and TODO (Requirement 20)

In the final task, after repeating the version lookup, under the `(unreleased)` heading:

- **Breaking Changes**: "API keys expire 120 days after issue": keys now stop working 120 days after they are issued, whether or not they are used. Existing keys expire on the later of 120 days after their creation and `2027-01-31` (the Grace date in force). Regenerate from the profile page. Operators replace `Mcp_PostDeployTestVerifyApiKey`. Sub-bullets per component (`tier-common`, read-function, auth-function, `template.yml`).
- **Fixed**: issue #10 (administrator-forced password change at sign-in) and the profile's stale or "Invalid Date" tier end date, with release ranges taken from `git log` and the dated headings. Ends with the spec link and "addresses [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)".
- **Added**: the `X-MCP-Key-Expires` header, the profile's key dates and notices, the "Then:" tier line, and the upgrade section hidden for `paid` and `private`.

Each entry ends with `[Spec: 0-0-9-api-key-expiry-and-profile-updates](.kiro/specs/0-0-9-api-key-expiry-and-profile-updates/)`. `TODO.md` lines 7 and 9 are checked off; the "better auth" part of the Far Out item stays.

## Data Models

### Key record (`KEY#<hash>`) after this change

| Attribute | Type | Written by | Read by |
|-----------|------|------------|---------|
| `pk` | String | issue | all |
| `email` | String (GSI `email-index`) | issue | Auth |
| `cognitoSub` | String | issue | Read, Auth, Cleanup |
| `tier`, `tierExpiresAt` | String; String or NULL | issue, redemption, lapse write-back, admin | Read, Auth |
| `fallbackTier`, `fallbackExpiresAt` | String; String or NULL (optional) | redemption, regeneration copy; removed by lapse write-back | Read, Auth |
| `createdAt` | String, ISO 8601 UTC | issue | Read (Legacy rule), Auth |
| `keyExpiresAt` | String, ISO 8601 UTC (new; absent on legacy records) | issue only | Read, Auth |
| `accountCreatedAt` | String, ISO 8601 UTC (new; absent on legacy records until regeneration) | registration; copied on regeneration | Auth |
| `ttl` | Number, epoch seconds | issue, renewal, profile sign-in, redemption, lapse write-back, admin | Read, Auth, DynamoDB TTL |

### Profile response

```json
{
  "email": "user@example.com",
  "tier": "private",
  "tierExpiresAt": "2027-03-01T00:00:00.000Z",
  "nextTier": "paid",
  "nextTierExpiresAt": "2027-08-29T00:00:00.000Z",
  "createdAt": "2026-12-30T10:00:00.000Z",
  "keyExpiresAt": "2027-04-29T10:00:00.000Z",
  "keyState": "active",
  "memberSince": "2026-01-15T10:30:00.000Z",
  "rateLimits": { "limit": 1000, "remaining": 998, "windowResetAt": 1767225600, "windowMinutes": 60 }
}
```

### Regeneration response

`{ "apiKey": "atl_...", "message": "API key regenerated successfully", "createdAt": "<ISO>", "keyExpiresAt": "<ISO>" }`

### Redemption response

`{ "tier": "private", "tierExpiresAt": "<ISO>", "nextTier": "paid", "nextTierExpiresAt": "<ISO or null>", "message": "Voucher redeemed successfully" }`

### Log lines

| Line | Level | Fields | Emitted by |
|------|-------|--------|------------|
| `API_KEY_EXPIRED` | info | `legacy` (boolean) | Read |
| `KEY_EXPIRY_MALFORMED` | warn | `valueType`, `value` (40 characters at most) | Read |
| `PROFILE_SIGNIN_RENEWAL_SKIPPED` | warn | `reason`: `owner`, `condition`, or `error` | Auth |

None carries `pk`, `cognitoSub`, email, a key, or a hash.

## Correctness Properties

Each property is a fast-check test with at least 100 runs, the seed logged, and `endOnFailure: true`, unless the row says unit.

| # | Property | Where |
|---|----------|-------|
| CP1 | For any issue time `t` and any `now`, `resolveKeyExpiry({ keyExpiresAt: computeKeyExpiresAt(t) }, now)` is `active` exactly when `now < t + 120 d`, and `expiresAtMs === t + 120 d` | layer |
| CP2 | For any valid `keyExpiresAt` with instant `e`, the state at `now = e` is `expired` | layer |
| CP3 | For any record without `keyExpiresAt` (absent or `null`) and any `createdAt` (valid, malformed, absent), `expiresAtMs === max(createdAt + 120 d, GRACE)` when `createdAt` parses, else `GRACE`; `isLegacy` is true | layer |
| CP4 | For any present `keyExpiresAt` that is not a string of the accepted grammar (numbers, objects, arrays, booleans, long or random strings), the state is `malformed` and `expiresAtMs` is `null` | layer |
| CP5 | For any `ttl` and `now`, `renewAccountTtl` returns `null` exactly when `ttl` is not a finite number or `ttl >= now + 90 d`; otherwise it returns `now + 120 d`, which is greater than `ttl` | layer |
| CP6 | For any record, `resolveTierTimeline(record, now).tier === resolveRecordTier(record, now).tier`; `tierExpiresAt` is `null` or parses to an instant after `now`; `nextTier` is `null` exactly when `tierExpiresAt` is `null` | layer |
| CP7 | For any record whose Key state is `expired` or `malformed`, `resolveAuth` returns the exact 401 body of Requirement 3.2, `AWS.dynamo.update` is never called, and the result has no `keyExpiresAt` | Read |
| CP8 | For any active record, `resolveAuth` returns `keyExpiresAt` equal to the ISO form of the Key expiry, and the handler's 200 and 429 responses carry `X-MCP-Key-Expires` with that value | Read |
| CP9 | For any request with no key, an unknown key, or a refused key, no response has `X-MCP-Key-Expires` | Read |
| CP10 | `USERS_READ_ATTRIBUTES`, the `ExpressionAttributeNames` values of the `GetItem`, and the template's `UsersTableAuthRead` list are the same set (unit) | Read |
| CP11 | For any profile with a renewable `ttl` and matching `cognitoSub`, exactly one `UpdateCommand` is sent, with `SET #ttl = :ttl`, the `attribute_exists(#pk) AND #sub = :sub` condition, and `ReturnValues: 'NONE'`; when the write rejects, `getProfile` still resolves with the profile | Auth |
| CP12 | For any regeneration input, the new record's `keyExpiresAt` is regeneration + 120 d and `accountCreatedAt` is the old `accountCreatedAt` or, when absent, the old `createdAt` | Auth |
| CP13 | No update sent by voucher redemption, the Read renewal, the lapse write-back, or the profile sign-in names `keyExpiresAt`, `createdAt`, or `accountCreatedAt` | Auth, Read |
| CP14 | For any strings or `null` in the profile response's date fields, no element of the profile page has text containing "Invalid Date" | static |
| CP15 | For each tier in `registered`, `paid`, `private`, with and without an end date, from the profile response and from the JWT fallback, `#upgrade-section` is visible exactly for `registered` | static (unit, table-driven) |

## Error Handling

| Situation | Behavior |
|-----------|----------|
| Users table read fails | Public tier, `degraded: true`, as today (Requirement 3.6) |
| Unknown key | 401 "Invalid API key", as today |
| Expired key | 401 "API key expired", `API_KEY_EXPIRED` line, no write, no header |
| Malformed `keyExpiresAt` | Same response, `KEY_EXPIRY_MALFORMED` line |
| Renewal or lapse write-back loses its condition or fails | Logged by `onUserWriteError` as today; the request is served |
| Profile sign-in write loses its condition, fails, or the record's `cognitoSub` differs | `PROFILE_SIGNIN_RENEWAL_SKIPPED` warn line; profile returned with 200 |
| Profile fails before the write (Sessions read, salt) | 500 as today; no write |
| `computeKeyExpiresAt` given a non-finite time | Throws `TypeError`; post-confirmation fails the trigger and regeneration returns 500, so no record is written with a bad date |
| Profile page receives a date that does not parse | The row is hidden; a malformed `keyState` shows the expired notice without a date |
| New-password challenge rejected for policy | Stay on the step with a Page-owned message |
| New-password challenge rejected for any other reason | Back to sign-in with the email kept and a Page-owned message |
| `PasswordResetRequiredException` | Page-owned notice, then `/forgot-password/?admin-reset=<email>` |
| `admin-reset` parameter not a plausible email | Ignored |
| Any other sign-in failure | "Sign-in failed. Please try again." |

## Security considerations

- **Fail closed on the server clock.** The refusal is in `resolveAuth`, after the read and before the tier, the rate limiter, and the router. TTL lag does not matter.
- **IAM backs the code.** The Read role can read `keyExpiresAt` and `createdAt` but cannot write them (`UsersTableAuthUpdate` unchanged, checked by P4 in `users-table-access.test.js`).
- **Owner check on the new write.** The profile write requires the record's `cognitoSub` to equal the token's `sub`, in memory and in the condition. This is this spec's part of spin-off (a); no further detail is written here (Requirement 21.2).
- **No identifiers in logs or errors.** The three new log lines carry booleans, reasons, or a bounded value; no `err.message` from DynamoDB is logged by the new code; the 401 body is a constant.
- **Page-owned text and text nodes.** Every message on the three pages is a literal. Server values go through `textContent`. The login page no longer shows `err.message`.
- **Challenge session in memory.** The `CognitoUser` holding the session is a closure variable. Nothing is written to storage, cookies, or the URL. The forgot-password redirect carries only the user's own email, which the register page already does for `?verify=`.
- **Query parameter.** `admin-reset` is length-capped and checked with a non-nested pattern before it fills an input.
- **Temporary passwords in admin docs** are read with `read -s`, so they do not enter shell history.

## Testing Strategy

### Local gate (Requirement 18.6)

Run in each package from its directory, each wrapped in `timeout`, one at a time, checking for stray Jest processes before and after:

| Package | Commands |
|---------|----------|
| `src/lambda/layers/tier-common` | `timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, `npx eslint . --max-warnings 0` |
| `src/lambda/read-function` | same Jest call with `timeout 900s`, ESLint |
| `src/lambda/auth-function` | same, `timeout 900s` |
| `src/lambda/cleanup-function` | same, `timeout 300s` (unchanged code, still run) |
| `src/static` | same, `timeout 600s` |

The agent records the pass count for each in the Record.

### Tests by package

**`tier-common`**

- New `tests/unit/key-expiry.test.js`: constants and `LEGACY_KEY_GRACE_MS`; `resolveKeyExpiry` at expiry minus 1 ms, at expiry, plus 1 ms; Legacy rule with `createdAt` before, at, and after `GRACE − 120 d`; `createdAt` missing, `null`, malformed; `keyExpiresAt` `null` versus absent; malformed `keyExpiresAt` (number, object, 30-character string, `2027-02-30`); `computeKeyExpiresAt` output and its `TypeError`; `computeAccountTtl`; `renewAccountTtl` at threshold minus 1 s, at threshold, non-number, `NaN` (Requirement 18.1).
- New `tests/property/key-expiry.property.test.js`: CP1 to CP5.
- New `tests/unit/tier-timeline.test.js` and `tests/property/tier-timeline.property.test.js`: every row of the Section 1.2 table, and CP6.
- New `tests/unit/no-local-lifetimes.test.js` (Section 1.4).

**Read function**

- `tests/unit/utils/auth-resolver.test.js`: update the projection assertion to nine names; add active, expired, malformed, and legacy cases; assert `keyExpiresAt` on the result; assert no `update` call and no `resolveRecordTier` call for refused keys (spy on the loaded `TierCommon`); assert the two log lines and that neither contains the test `pk` or `cognitoSub`.
- `tests/property/auth-resolver.property.test.js`, `auth-resolver-preservation.property.test.js`, `ttl-refresh.property.test.js`, `effective-tier-delegation.property.test.js`, `key-regeneration.property.test.js`: give generated records an active `keyExpiresAt` so existing properties keep testing what they tested; update `refreshTtl` and `downgradeLapsedTier` calls for the `nowMs` argument (Requirement 18.5).
- New `tests/property/key-expiry-enforcement.property.test.js`: CP7, CP9 (resolver level), and the Read half of CP13.
- `tests/index.test.js`: CP8 and CP9 at the handler: an active key on a 200 and on a 429 (mock `RateLimiter.checkRateLimit` to refuse), an unknown method, no key, unknown key, and expired key.
- `tests/unit/architecture/users-table-access.test.js`: `READ_ATTRIBUTES` gains the two names; P3's title reads "nine auth attributes"; new P7 compares the template list with `TestHarness.getInternals().USERS_READ_ATTRIBUTES` (CP10). The test file's header comment names this spec.
- New `tests/unit/utils/tier-common-loader.test.js` (Section 1.3).

**Auth function**

- `post-confirmation.test.js`: the record has `keyExpiresAt`, `createdAt`, `accountCreatedAt`, `ttl` from one fake clock (`jest.useFakeTimers().setSystemTime`).
- `key-regenerate-service.test.js`, `key-regenerate-response.property.test.js`: new dates, `accountCreatedAt` copy and legacy fallback and omission, response fields, regeneration of a record with an expired and with a malformed `keyExpiresAt` succeeds (Requirement 2.4); CP12.
- `profile-service.test.js`: new fields for every timeline row; `memberSince` fallback; key fields for active, expired, malformed, legacy; sign-in write sent when renewable and not when `ttl` is far, when `cognitoSub` differs, on 401, on 422, and when the Sessions read throws; write rejection with `ConditionalCheckFailedException` and with another error still returns the profile and logs the reason only.
- `profile-response.property.test.js`, `profile-response-structure.property.test.js`: the field set is exactly the ten fields; no `pk`, `cognitoSub`, `ttl`, or hash-shaped value (Requirement 8.7); CP11.
- `profile-controller.test.js`: unchanged mapping, plus a 200 when the sign-in write fails.
- `voucher-redeem-service.test.js`, `voucher-redeem-response.property.test.js`: `nextTier` and `nextTierExpiresAt` for apply over `paid`, apply over `registered`, extend with and without a restorable fallback; `ttl` from `computeAccountTtl`; the Auth half of CP13.
- `user-dao.test.js`: `renewAccountTtl` sends the exact `UpdateCommand` input of Section 3.4 and rethrows errors.
- New `tests/unit/utils/tier-common-loader.test.js` (Section 1.3).

**Static site** (all with `setupCognitoMock`, jsdom, fake timers; no network)

- New `tests/profile/profile-display.jest.mjs`: the first profile display tests. A helper builds a pool mock whose `getCurrentUser` returns a user with `getSession` calling back a valid session, and stubs `global.fetch` per test. Cases: key dates; the soon notice at 14 days and at 15 days; expired with a date; malformed; JWT fallback hides key rows and member since; tier with end date and "Then:" with and without a next date; no end date; a malformed `tierExpiresAt` string; voucher redraw replaces and hides rows; regeneration updates dates and clears the notice; CP15.
- New `tests/profile/profile-dates-property.jest.mjs`: CP14, generating arbitrary strings and `null` for every date field.
- New `tests/login/login-admin-password.jest.mjs`: `newPasswordRequired` shows the step, hides the form, focuses the field; the button stays disabled until the validator passes; submit calls `completeNewPasswordChallenge` on the same `CognitoUser` instance with `{}`; success redirects to `/profile/`; `InvalidPasswordException` stays; `NotAuthorizedException` returns with the email kept; no `localStorage`, `sessionStorage`, or `document.cookie` write and no URL change during the step (spy on `Storage.prototype.setItem`); `PasswordResetRequiredException` shows the notice and, after 2 s, sets `/forgot-password/?admin-reset=<encoded email>`; the generic branch shows the Page-owned message and not the mock's `err.message`; the three existing branches unchanged.
- New `tests/forgot-password/forgot-password-admin-reset.jest.mjs`: a valid parameter fills the email and shows the notice; an invalid, empty, 255-character, or HTML-like value is ignored and the notice stays empty; no parameter behaves as today.
- `login-unverified-tests.jest.mjs`, `accessibility-tests.jest.mjs`, `auth-pages-sdk-gate.jest.mjs`, `external-scripts-pinned.jest.mjs`: run unchanged and pass. The SDK-missing case of the gate test also confirms `new-password-btn` stays disabled, through a new assertion added to `login-admin-password.jest.mjs` rather than a change to the gate's `PAGES` list.

### Manual verification: `MANUAL.md` (Requirement 19)

Written in an implementation task by activating the `manual-cli-tests` skill. It reads `STAGE`, `AWS_PROFILE_NAME`, `USERS_TABLE`, `USER_POOL_ID`, `API_BASE`, and the tester's test-user variables from a git-ignored `.env.sh`, sends results to `results/` files in the spec directory (git-ignored), and creates intermediate variables (for example the key hash `PK` found by `query` on `email-index`) for later commands. Every AWS command carries `--profile "$AWS_PROFILE_NAME"`. Checks:

| # | Check | Requirement or plan item |
|---|-------|--------------------------|
| M1 | Right after the deploy, a keyed `tools/list` returns 200 without `X-MCP-Auth-Status: degraded` (IAM ordering) | 19.2; PLAN.md 4.3 |
| M2 | `X-MCP-Key-Expires` on a 200, and on a 429 produced by a burst within the test user's limit window | 6 |
| M3 | Set `keyExpiresAt` in the past with `update-item` on the test user's item; the next request returns 401 "API key expired"; `ttl` is unchanged afterwards (`get-item`) | 3, 5.5 |
| M4 | Legacy item: `REMOVE keyExpiresAt` and set `createdAt` far in the past; the key works until the Grace date and the profile shows the Grace date | 1.2, 10 |
| M5 | Profile in a browser: key dates, soon notice (set `keyExpiresAt` 10 days ahead), expired notice, tier and "Then:" lines for a voucher over `paid`, upgrade section for `registered` and hidden for `paid` | 10 to 12 |
| M6 | Regenerate after M3; the new key works and the page shows new dates | 2.4, 10.5 |
| M7 | Redeem a test voucher; the page redraws; `keyExpiresAt` is unchanged (`get-item` before and after) | 9 |
| M8 | `admin-set-user-password --no-permanent`, sign in, set a new password, reach the profile | 13 |
| M9 | `admin-reset-user-password`, sign in, land on `/forgot-password/` with the notice, complete the reset | 14 |
| M10 | R2: decode the tester's own ID token in DevTools and record whether `custom:tier` is present | PLAN.md R2 |
| M11 | R3: `describe-user-pool-client` and record `AuthSessionValidity` only | PLAN.md R3 |
| M12 | Profile sign-in renews `ttl`: set the test item's `ttl` to 30 days ahead, open the profile, read `ttl` | 7 |
| M13 | Cleanup: delete the test users with `admin-delete-user` and their Users items with `delete-item`, then confirm both are gone | 19.3 |

Implementing agents write `MANUAL.md` and run none of it (Requirement 19.4).

### Record: `VERIFICATION.md`

Sections: Summary; Local gate (per package: Jest pass count, ESLint result, commit hash); Manual checks M1 to M13 (outcome from the result files, `pass` or `fail`, and for a failure the follow-up the Owner chose); Deviations; Owner tasks. It holds no key, hash, token, password, account ID, or email (Requirement 19.6). Before each commit the agent greps the staged diff for `atl_`, 64-character hex runs, 12-digit numbers, and `@` addresses other than `user@example.com`-style placeholders, and stops on a match.

### Commits (Requirement 19.5, 22.4)

Commits on local `dev`, messages starting `0-0-9-api-key-expiry-and-profile-updates:`. Each commit stages named paths, never `git add -A`. No push, no merge, no AWS call.

## Differences found

| # | Finding | Resolution |
|---|---------|------------|
| DF1 | Requirement 17.1 says the release step "moves the date and reruns" the suites. The prepare-release skill forbids any code change in the prepare pass (allow-list, step 4) and sends code changes to the verify pass (step 5). `key-expiry.js` is outside the allow-list | The skill's step checks the date and stops with instructions; the move happens in a verify-pass commit, followed by the suites and a new promotion (Section 9). The outcome the requirement asks for is kept: no release ships with a Grace date under 30 days away |
| DF2 | Requirement 8.4 asks to "add the key's `createdAt`". The profile response already returns `createdAt`, and its value is the key's issue time (the record's `createdAt`, which regeneration resets) | The existing field is that value. Its OpenAPI description is corrected, and `memberSince` is added for the account date. No duplicate field |
| DF3 | `AuthResponse` in the OpenAPI spec serves both regenerate and redeem with optional fields | Split into two schemas so each documents its new fields (Section 7) |
| DF4 | `displayTierInfo` never hides the end-date row, so a voucher redraw to an undated tier would leave the old date on screen | Fixed by `setRow` as part of Requirement 11.2 |
| DF5 | The forgot-password confirm step enables its submit button at load, while Requirement 13.3 asks the new-password step to keep its button disabled until the form is valid | The new step follows Requirement 13.3; the forgot-password page is not changed in this respect |

## Decisions not pinned down by requirements.md

| Item | Decision |
|------|----------|
| Expiry header name | `X-MCP-Key-Expires` |
| Profile field names | `nextTier`, `nextTierExpiresAt`, `keyExpiresAt`, `keyState`, `memberSince`; `createdAt` kept (DF2) |
| Regeneration and redemption field names | `createdAt`, `keyExpiresAt`; `nextTier`, `nextTierExpiresAt` |
| Forgot-password parameter | `admin-reset=<email>` |
| Layer file for key and account rules | new `key-expiry.js`; Next tier rule in `effective-tier.js` |
| Log line names | `API_KEY_EXPIRED`, `KEY_EXPIRY_MALFORMED` (both from requirements), `PROFILE_SIGNIN_RENEWAL_SKIPPED` |
| Where the profile write happens | After every read, awaited, never failing the request |
| "Expires soon" clock | Browser clock for the 14-day notice, server `keyState` for expired |

## Requirement traceability

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1.1 to 1.6 | 1.1, 1.2 | `key-expiry.test.js`, `key-expiry.property.test.js` (CP1 to CP5), `tier-timeline.*` (CP6) |
| 1.7 | 1.3 | `tier-common-loader.test.js` (Read, Auth) |
| 1.8 | 1.4 | `no-local-lifetimes.test.js` |
| 2.1 | 3.1 | `post-confirmation.test.js` |
| 2.2, 2.4, 2.5 | 3.2 | `key-regenerate-service.test.js`, `key-regenerate-response.property.test.js` (CP12) |
| 2.3 | 2.1, 3.3, 3.5, 8 | CP13, P4 |
| 3.1 to 3.6 | 2.1 | `auth-resolver.test.js`, `key-expiry-enforcement.property.test.js` (CP7) |
| 4.1 to 4.5 | 2.1, 2.3 | `users-table-access.test.js` P3, P4, P7 (CP10) |
| 5.1 | 2.1 | `ttl-refresh.property.test.js`, `auth-resolver.test.js` |
| 5.2, 5.3 | 3.2, 3.3 | Auth service tests |
| 5.4 | 8 | doc review |
| 5.5 | 2.1, 3.5 | CP7, `profile-service.test.js` |
| 5.6 | not changed | Cleanup suite runs unchanged |
| 6.1 to 6.4 | 2.2 | `index.test.js` (CP8, CP9) |
| 7.1 to 7.5 | 3.4, 3.5 | `profile-service.test.js`, `user-dao.test.js`, CP11 |
| 8.1 to 8.7 | 1.2, 3.5 | `profile-service.test.js`, `profile-response*.property.test.js` |
| 9.1, 9.2 | 3.3 | `voucher-redeem-*` tests |
| 10.1 to 10.7 | 4 | `profile-display.jest.mjs` |
| 11.1 to 11.5 | 4 | `profile-display.jest.mjs`, `profile-dates-property.jest.mjs` (CP14) |
| 12.1 to 12.4 | 4 | `profile-display.jest.mjs` (CP15) |
| 13.1 to 13.8 | 5 | `login-admin-password.jest.mjs` |
| 14.1, 14.3, 14.4 | 5 | `login-admin-password.jest.mjs`, gate and pinned-script tests |
| 14.2 | 6 | `forgot-password-admin-reset.jest.mjs` |
| 15 | 7 | OpenAPI parse tests in the Read suite; review |
| 16 | 8 | review, Requirement 16.6 grep |
| 17 | 9 | review |
| 18 | Testing Strategy | Local gate |
| 19 | Testing Strategy (MANUAL.md, Record, Commits) | Owner run |
| 20 | 10 | review |
| 21 | 3.5, Security considerations | CP11 |
| 22 | What is not designed here, Commits | review of `git diff --name-only` |

## Implementation order

1. Layer: `key-expiry.js`, `resolveTierTimeline`, their tests, Local gate for the layer.
2. Loaders in both functions and `tier-common-loader.test.js`.
3. Read function: `auth-resolver.js`, `index.js`, `template.yml` `UsersTableAuthRead`, tests; Local gate for Read.
4. Auth function: DAO, post-confirmation, regeneration, redemption, profile, tests; Local gate for Auth and Cleanup.
5. Static pages: profile, login, forgot-password, tests; Local gate for static.
6. OpenAPI spec.
7. Documentation, release checklist step, `PRIVACY.md`.
8. `MANUAL.md` (with the `manual-cli-tests` skill) and the `VERIFICATION.md` skeleton.
9. Final task: version lookup, `CHANGELOG.md`, `TODO.md`, full Local gate, commit. Hand over to the Owner (W1).
10. After the Owner reports the `MANUAL.md` run: record outcomes in `VERIFICATION.md` and commit.
