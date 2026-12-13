# Design Document

## Overview

This design replaces the three `checkBucketAccess` stubs with one enforcing implementation in `models/s3-common.js`, orders discovered namespaces by `atlantis-mcp:IndexPriority` from the same cached tag read, scopes the Read role's S3 statements to the configured bucket ARNs, and corrects the documentation. An agent then deploys the change to `test` and `beta`, verifies it read-only, files the spin-off issues, and re-checks after the owner tags the buckets and grants the `63klabs` tag read.

[requirements.md](requirements.md) says what must be true and is the source of truth. [PLAN.md](PLAN.md) holds the evidence (C1 to C23), the step IDs (P1 to P9, B1 to B8, R1 to R5), and the locked decisions D1 to D20. This document says which files change, what the new code does, how each step is checked, and the exact procedure the agent follows on `test` and `beta`.

### Design principles

1. **One tag read serves both uses.** `getBucketAccessTags` is the only code that sends `GetBucketTaggingCommand`. `checkBucketAccess` and `getIndexedNamespaces` call it through the exported object, so one Jest spy replaces it for every DAO test (Requirement 1).
2. **Fail closed, and say why once.** Every path that is not an explicit `true` denies. The Reason code is logged when the tag set is read from S3, not on cache hits (Requirements 2, 4, D20).
3. **The policy and the code read the same list.** Both come from `AtlantisS3Buckets`. The one place they could differ, the empty-list fallback, is pinned by an architecture test (Requirement 8, D8).
4. **Existing tests keep their reply order.** No mocked reply sequence or assertion changes, other than the removals Requirement 10.3 and 10.4 name.
5. **Values stay in the shell.** Every stage command clears all stage variables and loads one stage file. Outputs that could hold values go to `mktemp` files that a trap deletes (Requirements 20, 21).

### What is not designed here

The cache-data error path and the service wrapping of `errors` (S5), the `CacheTTL*` parameters (S1), the cache bucket gap (S3), the `validateSettings` warning (S4), cross-region buckets (N1), S3 ABAC (N2), any Atlantis platform template, any tag or bucket policy write, and `main` (Requirement 30).

### Re-check at design time (2026-12-12, `dev` at `3e93dfe`)

| Check | Result | Effect on the design |
|-------|--------|----------------------|
| `models/s3-common.js` | Stub `checkBucketAccess` (`try { return true }`, unreachable `catch` logging `operation: 'GetObjectTagging', key: ''`) and `getIndexedNamespaces` (root-prefix `ListObjectsV2`, `MaxKeys: 100`); exports both | Rewritten (component 1) |
| Private copies | `s3-templates.js:25`, `:49`, exported at `:821-822`; `s3-starters.js:23`, `:41`, exported at `:510-511`. Call sites: templates `:411`, `:427`, `:520`, `:528`, `:706`, `:714`; starters `:244`, `:257`, `:408`, `:413`; agent assets `:236`, `:252`, `:392`, `:401` | Removed; calls go through `S3Common` (component 2) |
| `IS_PRODUCTION` | A module constant in `config/connections.js:26`; `connections.js` exports only the `connections` array | `S3Common` calls `DebugAndLog.isProduction()` itself, the same check (component 1.4) |
| `config/settings.js` at load | Runs `new CachedSsmParameter(...)` (`:328`, `:521`) | `S3Common` must not require `../config` at module load: the DAO test files mock `@63klabs/cache-data` without `CachedSsmParameter`. The configured list is read lazily (component 1.5) |
| Configured buckets at run time | Services read `Config.settings().s3.buckets` (`services/templates.js:55`, `:59`) | Same source for the Tag cache rule (Requirement 3.1.1) |
| `ErrorHandler.logS3Error` | Destructures `{ operation, bucket, key, error, requestId }` and logs `error: error.message`, `errorCode: error.code \|\| error.name` | `S3Common` passes a sanitized error object and no `key` argument (component 1.6) |
| Test mocks of `DebugAndLog` | `debug`, `info`, `warn`, `error` only; no `isProduction` | The new `s3-common.test.js` mock adds `isProduction`. DAO tests never reach it because the spy replaces the tag read |
| `s3-agent-assets-brownout.property.test.js` | `jest.mock('../../../models/s3-common', () => ({ checkBucketAccess, getIndexedNamespaces }))` at `:87-90` | Unchanged except comments (Requirement 10.4) |
| Real cache-data in Read function tests | No test calls `Cache.init`; every service test mocks `CacheableDataAccess` | The Requirement 12 test is the first; its shape is in component 4.7 |
| `cache-data` 1.4.1 error path | `dao-cache.js:3253-3257` logs `Not successful in getting data from original source for cache. Extending cache expires.` and calls `extendExpires(STATUS_ORIGINAL_ERROR, …)`; `:2835-2864` extends only when an entry exists | Matches C17 and C20 as read; the test settles them |
| Template | `AtlantisS3Buckets` at `template.yml:318-323`; `Conditions:` at `:589`; `HasReadLambdaManagedPolicies` at `:610`; `S3ReadOnlyAccess` at `:2012-2022`; `RolePath` at `:168`; `ReadLambdaLogGroup` at `:2137`; `ReadLambdaErrorsAlarm` at `:2295` | Component 3 and runbook E8, E11 |
| Architecture test style | `tests/unit/architecture/users-table-access.test.js` parses the template with a js-yaml schema that wraps CloudFormation tags as `{ '!Tag': data }` | Copied for component 4.6 |
| Buildspec markers | `Processing function: $func_dir` (`buildspec.yml:99`), `npm run lint \|\| exit 1`, `NODE_ENV=test npm test \|\| exit 1` | Log filter in runbook E7 |
| `CHANGELOG.md` | One `## v0.0.8 (unreleased)` heading; categories `### Security`, `### Fixed`, `### Changed`; no `### Breaking Changes` yet | Component 6 |
| `.gitignore` | `.*` ignores `.env-test` and `.env-beta` | Stage files cannot be staged by path globs; the runbook still never names them in `git add` |

## Architecture

### Request path after the change

```text
tools/call list_templates
  -> controller -> services/templates.js
       bucketsToSearch = configured list (or caller s3Buckets ∩ configured list)   [unchanged, C11]
       CacheableDataAccess.getData(cacheProfile, fetchFunction, conn)              [Service cache, unchanged]
         fetchFunction -> models/s3-templates.js list(connection)
           for bucket of connection.host:
             S3Common.checkBucketAccess(bucket)
               S3Common.getBucketAccessTags(bucket)
                 Tag cache hit?  -> cached tags or cached denial (no S3 call)
                 miss            -> GetBucketTaggingCommand via AWS.s3.client
                                    -> Access tags map, or Reason code
                                    -> log Reason code if denied (once per fill)
                                    -> cache unless transient error
               -> isAccessAllowed(result)
             false: DAO warning "... does not have atlantis-mcp:Allow=true tag, skipping",
                    errors.push({ source, sourceType: 's3', error: 'Bucket access not allowed', timestamp })
             true:  namespaces = namespace ? [namespace] : S3Common.getIndexedNamespaces(bucket)
                      getBucketAccessTags(bucket)  (cache hit) -> parseIndexPriority(tag value)
                      ListObjectsV2 Delimiter '/'  -> discovered (S3 order)
                      orderNamespaces(discovered, priority)
                    list or get objects in that order                                [unchanged]
```

The starters and agent-asset DAOs follow the same shape. Agent assets `list` calls `checkBucketAccess` once per type and bucket; after the first call each is a cache hit (Requirement 3.5).

### Rollout

```text
dev --(P4 push, fast-forward)--> test --(Test gate)--> beta (exact Verified test SHA) --(Beta gate)--> stop
                                                                                     owner tags buckets, grants 63klabs tag read
                                                                                     agent: Phase R (R1-R4), R5 on both stages
owner merges to main outside this spec
```

## Conventions used in every step

- Paths are relative to the repository root. `RF` is `application-infrastructure/src/lambda/read-function`.
- Commit messages start with `0-0-8-check-bucket-access-tag: `.
- "Clean-stage prefix", "Stage variable list", "Stage command", "Record", and "Spin-off drafts" are the glossary terms of requirements.md.
- Line numbers were read at `3e93dfe`. Find each edit by its text.
- Security comments use `// >!` in JavaScript and `# >!` in YAML and shell.

## Components and Interfaces

### 1. `models/s3-common.js` (Requirements 1 to 5)

#### 1.1 Module header

```javascript
/**
 * Shared S3 helpers for the S3-backed Data Access Objects.
 *
 * Bucket access: a configured bucket is served only while its tag
 * `atlantis-mcp:Allow` equals `true` (trimmed, any case). The tag set is read
 * with GetBucketTagging and cached per container (300 s on production,
 * 60 s otherwise). Every error denies the bucket (fail closed).
 *
 * Namespace order: `getIndexedNamespaces` discovers root prefixes and orders
 * them by the bucket's optional `atlantis-mcp:IndexPriority` tag. The tag
 * orders namespaces; it filters nothing.
 *
 * The template, starter, and agent-asset DAOs call these helpers through the
 * exported object (`S3Common.checkBucketAccess(bucket)`), so one Jest spy on
 * `S3Common.getBucketAccessTags` covers all three.
 *
 * @module models/s3-common
 */
```

#### 1.2 Constants and state

```javascript
const { GetBucketTaggingCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { tools: { DebugAndLog, AWS } } = require('@63klabs/cache-data');
const ErrorHandler = require('../utils/error-handler');

const ACCESS_TAG_PREFIX = 'atlantis-mcp:';
const ALLOW_TAG_KEY = 'atlantis-mcp:Allow';
const PRIORITY_TAG_KEY = 'atlantis-mcp:IndexPriority';
const TAG_TTL_PROD_MS = 300 * 1000;
const TAG_TTL_NON_PROD_MS = 60 * 1000;
// >! Same rule as utils/schema-validator.js for the namespace input
const NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const NAMESPACE_MAX_LENGTH = 63;
// >! An SDK error name is logged only if it matches; anything else is logged as unknown-error
const ERROR_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const REASON = Object.freeze({
  TAG_MISSING: 'tag-missing',
  TAG_NOT_TRUE: 'tag-not-true',
  NO_TAG_SET: 'no-tag-set',
  ACCESS_DENIED: 'access-denied',
  UNKNOWN_ERROR: 'unknown-error'
});
// >! Denials from S3 errors that are cached; all other errors deny for one request only
const CACHED_ERROR_REASONS = new Set([REASON.NO_TAG_SET, REASON.ACCESS_DENIED]);

/** @type {Map<string, {result: (Object<string,string>|string), expiresAt: number}>} */
const tagCache = new Map();
```

#### 1.3 Public functions

| Function | Signature | Behavior |
|----------|-----------|----------|
| `getBucketAccessTags` | `(bucket: string) => Promise<Object<string,string> \| string>` | Returns a frozen map of the bucket's Access tags (keys starting `atlantis-mcp:`), or a Reason code string for an S3 error. Uses the Tag cache. Logs the Reason code when the result is a denial and was just read from S3. Never throws |
| `isAccessAllowed` | `(tags: *) => boolean` | Pure. `true` only when `tags` is a non-null object whose `atlantis-mcp:Allow` value is a string that, trimmed and lower-cased, equals `true` |
| `checkBucketAccess` | `(bucket: string) => Promise<boolean>` | `isAccessAllowed(await S3Common.getBucketAccessTags(bucket))`. Catches anything thrown (for example by a test spy) and returns `false` |
| `parseIndexPriority` | `(value: *) => string[]` | Pure. Non-string gives `[]`. Split on `,`, trim, drop empty entries and entries that fail `NAMESPACE_PATTERN` or exceed 63 characters, keep the first occurrence of a duplicate |
| `orderNamespaces` | `(discovered: string[], priority: string[]) => string[]` | Pure. Stable sort of `discovered` by (rank in `priority`, original index); names not in `priority` rank after all listed names. Output is always a permutation of `discovered`. Empty `priority` returns a copy of `discovered` in the same order |
| `getIndexedNamespaces` | `(bucket: string) => Promise<string[]>` | Reads the Priority tag through `S3Common.getBucketAccessTags` (a cache hit after the access check), discovers root prefixes as today, returns `orderNamespaces(discovered, priority)`. On a `ListObjectsV2` error logs it and returns `[]` as today |

`orderNamespaces` uses a stable sort on indexes instead of filtering, so it stays a permutation even if `discovered` held a duplicate:

```javascript
function orderNamespaces(discovered, priority) {
  const list = Array.isArray(discovered) ? discovered : [];
  const ranks = new Map();
  (Array.isArray(priority) ? priority : []).forEach((ns, i) => { if (!ranks.has(ns)) { ranks.set(ns, i); } });
  const unranked = ranks.size;
  return list
    .map((ns, index) => ({ ns, index, rank: ranks.has(ns) ? ranks.get(ns) : unranked }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map(entry => entry.ns);
}
```

#### 1.4 Tag read and cache

```javascript
async function getBucketAccessTags(bucket) {
  const now = Date.now();
  const cached = tagCache.get(bucket);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }
  tagCache.delete(bucket);

  let result;
  let isCacheable;
  try {
    const response = await AWS.s3.client.send(new GetBucketTaggingCommand({ Bucket: bucket }));
    // >! A response without a TagSet array is treated as no Allow tag (fail closed)
    result = toAccessTags(response ? response.TagSet : undefined);
    isCacheable = true;
  } catch (error) {
    result = reasonForError(error);
    isCacheable = CACHED_ERROR_REASONS.has(result);
    // >! Log the operation and a sanitized error; the error name is replaced by the Reason code
    ErrorHandler.logS3Error({ operation: 'GetBucketTagging', bucket, error: toLoggableError(result, error) });
  }

  const reason = getDenialReason(result);
  if (reason !== null) {
    // >! Logged once per Tag cache fill. Only the bucket name and the Reason code; no tag values
    DebugAndLog.warn(`Bucket access tag check denied ${bucket} (reason: ${reason})`);
  }
  // >! Only configured buckets are cached, so the cache cannot grow past the configured list
  if (isCacheable && getConfiguredBuckets().includes(bucket)) {
    tagCache.set(bucket, { result, expiresAt: now + getTagTtlMs() });
  }
  return result;
}
```

Private helpers:

| Helper | Behavior |
|--------|----------|
| `toAccessTags(tagSet)` | `{}` when `tagSet` is not an array. Otherwise copies entries whose `Key` and `Value` are strings and whose `Key` starts with `atlantis-mcp:`. Returns `Object.freeze(map)` so a cached map cannot be changed by a caller |
| `reasonForError(error)` | `error.name === 'NoSuchTagSet'` gives `no-tag-set`; `'AccessDenied'` gives `access-denied`; a name that matches `ERROR_NAME_PATTERN` is returned as is; anything else gives `unknown-error` |
| `getDenialReason(result)` | A string result is returned as is. A map that passes `isAccessAllowed` gives `null`. A map with a string Allow value gives `tag-not-true`. Otherwise `tag-missing` |
| `toLoggableError(reason, error)` | `{ name: reason, code: reason, message }`, where `message` is `String(error?.message ?? '')` with every character outside `\x20-\x7E` replaced by `?`, cut to 200 characters |
| `getTagTtlMs()` | `DebugAndLog.isProduction() ? TAG_TTL_PROD_MS : TAG_TTL_NON_PROD_MS`, read at each fill, so tests can switch it with a spy |
| `getConfiguredBuckets()` | Lazy `require('../config')`, then `Config.settings()?.s3?.buckets`. Returns `[]` when the value is not an array or the require throws. No caching of the list |

Cache outcomes:

| S3 outcome | Result | Cached | Reason logged |
|------------|--------|--------|---------------|
| Tags with Allow `true` (any case, spaces) | map | yes | no |
| Tags with Allow other value | map | yes | `tag-not-true` |
| Tags without Allow, or no `TagSet` array | map (maybe `{}`) | yes | `tag-missing` |
| `NoSuchTagSet` | `'no-tag-set'` | yes | `no-tag-set` (and `logS3Error`) |
| `AccessDenied` | `'access-denied'` | yes | `access-denied` (and `logS3Error`) |
| Any other error | error name or `'unknown-error'` | no | that reason (and `logS3Error`) |
| Bucket not in the configured list | as above | no | as above |

The Lambda runtime runs one request per container at a time, and the DAOs call the helpers in sequence, so two fills for one bucket cannot overlap in normal operation. No in-flight deduplication is added.

#### 1.5 Why the configured list is read lazily

`config/index.js` loads `settings.js`, which constructs `CachedSsmParameter` at load. The DAO test files mock `@63klabs/cache-data` with only `DebugAndLog` and `AWS`. A top-level `require('../config')` in `s3-common.js` would throw in all of them. The lazy require runs only on a Tag cache fill, which those tests replace with the spy. In the Lambda, `Config` is already loaded by the handler, so the require returns the cached module. The function carries a `// >!` comment saying this.

#### 1.6 Logging

| When | Call | Fields |
|------|------|--------|
| Fill that denies | `DebugAndLog.warn('Bucket access tag check denied <bucket> (reason: <code>)')` | Bucket name, Reason code |
| S3 error on fill | `ErrorHandler.logS3Error({ operation: 'GetBucketTagging', bucket, error })` | No `key` argument. `errorCode` and `error` come from the sanitized object, so the raw SDK name never reaches the log |
| Skip in a DAO (every request) | `DebugAndLog.warn('Bucket <bucket> does not have atlantis-mcp:Allow=true tag, skipping')` | Unchanged text at the four sites that log it today (templates `list`, starters `list`, agent assets `list` and `get`). Templates `get`, templates `listVersions`, and starters `get` skip silently today; they get the same warning line, so the warning appears on every skip (D20, Requirement 4.1). They have no `errors` list, so no entry is added there (component 2) |
| Discovery | Existing debug line, written with the S3-order list before ordering | No tag value is logged |

The deny line does not contain `atlantis-mcp:Allow`, so the Insights query at `docs/admin-ops/cloudwatch-insights-queries.json:50` counts only the DAO warning, as before (Requirement 4.5). `logS3Error` stays unchanged; it receives no `key`, and the JSON log drops the `undefined` field.

#### 1.7 `getIndexedNamespaces`

```javascript
async function getIndexedNamespaces(bucket) {
  let priority = [];
  try {
    const result = await S3Common.getBucketAccessTags(bucket);
    if (result !== null && typeof result === 'object') {
      priority = parseIndexPriority(result[PRIORITY_TAG_KEY]);
    }
  } catch {
    // >! A failed tag read never fails discovery; it only loses ordering
    priority = [];
  }
  try {
    const response = await AWS.s3.client.send(new ListObjectsV2Command({ Bucket: bucket, Delimiter: '/', MaxKeys: 100 }));
    const discovered = (response.CommonPrefixes || [])
      .map(prefix => prefix.Prefix.replace(/\/$/, ''))
      .filter(ns => ns.length > 0);
    DebugAndLog.debug(`Discovered namespaces in ${bucket}: ${discovered.join(', ')}`);
    return orderNamespaces(discovered, priority);
  } catch (error) {
    // >! Log S3 operation failures with bucket name and error details
    ErrorHandler.logS3Error({ operation: 'ListObjectsV2', bucket, error });
    return [];
  }
}
```

The tag read comes before `ListObjectsV2`, so with the spy in place the send order of every DAO test is unchanged.

#### 1.8 TestHarness and exports

```javascript
/**
 * Test harness for the Tag cache and private helpers.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 *
 * @private
 */
class TestHarness {
  /**
   * Get internal helpers and constants.
   * WARNING: This method is for testing only and should never be used in production.
   *
   * @private
   * @returns {{tagCache: Map, REASON: Object, TAG_TTL_PROD_MS: number, TAG_TTL_NON_PROD_MS: number,
   *   getDenialReason: Function, reasonForError: Function, toAccessTags: Function}} Internals
   * @example
   * const { REASON } = S3Common.TestHarness.getInternals();
   */
  static getInternals() { /* ... */ }

  /**
   * Empty the Tag cache. WARNING: testing only.
   *
   * @private
   * @returns {void}
   * @example
   * afterEach(() => S3Common.TestHarness.resetTagCache());
   */
  static resetTagCache() { tagCache.clear(); }
}

const S3Common = {
  getBucketAccessTags,
  isAccessAllowed,
  checkBucketAccess,
  parseIndexPriority,
  orderNamespaces,
  getIndexedNamespaces,
  TestHarness
};
module.exports = S3Common;
```

Each public function gets JSDoc with `@param`, `@returns`, and `@example` (Requirement 1.1, `documentation-standards-jsdoc.md`). No setting is added to `config/settings.js` (Requirement 1.8).

### 2. DAO changes (Requirements 1.4, 1.5, 6)

| File | Change |
|------|--------|
| `models/s3-templates.js` | Delete `checkBucketAccess` and `getIndexedNamespaces` and their two export lines. Add `const S3Common = require('./s3-common');`. Replace the six calls with `S3Common.checkBucketAccess(bucket)` and `S3Common.getIndexedNamespaces(bucket)`. Rewrite the header line "Bucket access validation via tags" and the `// >!` comment at `:410` (component 2.1). Keep `ListObjectsV2Command` (still used by `list`) |
| `models/s3-starters.js` | Same. The comment at `:256` ("Get IndexPriority tag to determine which namespaces to index") becomes "Discover namespaces, ordered by the bucket's IndexPriority tag" |
| `models/s3-agent-assets.js` | Comments and docstrings only: `:183`, `:194`, `:235`, `:333`, `:348`, `:391`. No code change |

Requirement 1.5 is read per call site: each keeps its signature and its skip. The three `list` functions also keep their `errors` entry. Templates `get`, templates `listVersions`, and starters `get` return an item, a version list, or `null` and have no `errors` list; they gain only the DAO warning line before their existing `continue` (component 1.6). No return value changes.

#### 2.1 Comment text

DAO check (`// >!`, all four sites):

```javascript
// >! Enforced, fail-closed tag check: skip the bucket unless atlantis-mcp:Allow=true.
// >! S3Common caches the tag read per container; any error denies the bucket.
```

File header line (templates and starters):

```text
 * - Bucket access check: a bucket is read only while it has atlantis-mcp:Allow=true
 *   (S3Common.checkBucketAccess, fail closed)
 * - Namespace order from the optional atlantis-mcp:IndexPriority tag (S3Common.getIndexedNamespaces)
```

After the edit, `grep -rn "TODO.*\(tag\|IndexPriority\|permissions are configured\)" RF/models RF/services` prints nothing (Requirement 6.4).

### 3. Template (`application-infrastructure/template.yml`, Requirements 7, 8)

#### 3.1 Parameter

```yaml
  AtlantisS3Buckets:
    Type: CommaDelimitedList
    Description: "Comma-delimited list of S3 bucket names containing Atlantis templates, starters, and agent assets. The Read function serves a bucket only while it has the tag 'atlantis-mcp:Allow=true' (enforced, fail closed). The optional 'atlantis-mcp:IndexPriority' tag orders namespaces. A bucket in another account must grant s3:GetBucketTagging in its bucket policy. Empty uses 63klabs. Example: bucket1,bucket2"
    Default: ""
    AllowedPattern: "^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$|^$"
    ConstraintDescription: "Comma-delimited list of valid S3 bucket names"
```

#### 3.2 Condition

Added next to `HasReadLambdaManagedPolicies`:

```yaml
  HasAtlantisS3Buckets: !Not [!Equals [!Join ['', !Ref AtlantisS3Buckets], '']]
```

#### 3.3 Statements

Replace the `S3ReadOnlyAccess` statement (Sid through its two `# TODO: Scope` lines):

```yaml
          # >! Scoped to the configured buckets (AtlantisS3Buckets), the same list the Read function reads.
          # >! Bucket-level actions take bucket ARNs; object reads take bucket/* ARNs.
          # >! The fallback mirrors the settings.js default (63klabs); s3-read-access.test.js keeps them equal.
          - Sid: S3ReadOnlyBucketAccess
            Action:
            - s3:ListBucket
            - s3:ListBucketVersions
            - s3:GetBucketTagging
            Effect: Allow
            Resource: !If
            - HasAtlantisS3Buckets
            - !Split
              - ","
              - !Sub
                - "arn:aws:s3:::${BucketList}"
                - BucketList: !Join [",arn:aws:s3:::", !Ref AtlantisS3Buckets]
            - - "arn:aws:s3:::63klabs"
          - Sid: S3ReadOnlyObjectAccess
            Action:
            - s3:GetObject
            - s3:GetObjectVersion
            Effect: Allow
            Resource: !If
            - HasAtlantisS3Buckets
            - !Split
              - ","
              - !Sub
                - "arn:aws:s3:::${ObjectList}/*"
                - ObjectList: !Join ["/*,arn:aws:s3:::", !Ref AtlantisS3Buckets]
            - - "arn:aws:s3:::63klabs/*"
```

Worked example: `AtlantisS3Buckets = a,b` gives `arn:aws:s3:::a,arn:aws:s3:::b` and `arn:aws:s3:::a/*,arn:aws:s3:::b/*` before `!Split`. Empty gives the fallback. The role keeps its name, so CloudFormation updates the inline policy in place. `ManagedPolicyArns` and the `HasReadLambdaManagedPolicies` wiring are not touched (Requirement 8.6). The comment above `ReadLambdaExecutionRole` ("Minimal permissions: S3 GetObject/ListBucket/GetObjectVersion …") gets "on the configured buckets" added.

### 4. Tests (Requirements 9 to 12)

All new tests are Jest `.test.js` files under `RF/tests/`, make no network or AWS call, and restore spies, timers, and the Tag cache in `afterEach`.

#### 4.1 `tests/unit/models/s3-common.test.js` (rewritten)

Mocks: `@63klabs/cache-data` with `DebugAndLog` (`debug`, `info`, `warn`, `error`, `isProduction: jest.fn(() => false)`) and `AWS.s3.client.send`; `../../../utils/error-handler` with `logS3Error`; `../../../config` with `Config.settings: () => ({ s3: { buckets: ['allowed-bucket', 'other-bucket'] } })`. `send` is a dispatcher on `command.constructor.name` (`GetBucketTaggingCommand`, `ListObjectsV2Command`). `afterEach`: `S3Common.TestHarness.resetTagCache()`, `jest.restoreAllMocks()`, `jest.useRealTimers()` when fake timers were used. Time is moved with `jest.spyOn(Date, 'now')`.

| ID | Case | Assertions |
|----|------|------------|
| U1 | Allow `true` | `checkBucketAccess` resolves `true`; no deny line |
| U2 | Allow ` TRUE ` | `true` |
| U3 | Allow `false` | `false`; warn contains `allowed-bucket` and `reason: tag-not-true` |
| U4 | Tags without Allow (only `isPublic`) | `false`; `reason: tag-missing` |
| U5 | Response with no `TagSet` | `false`; `tag-missing` (Requirement 2.3.1) |
| U6 | `NoSuchTagSet` | `false`; `no-tag-set`; `logS3Error` called once with `operation: 'GetBucketTagging'` and an argument object without a `key` property; second call within TTL sends nothing |
| U7 | `AccessDenied` | `false`; `access-denied`; cached like U6 |
| U8 | `SlowDown` (throttling) | `false`; reason `SlowDown`; a second call sends a new `GetBucketTaggingCommand` (not cached) |
| U9 | Error name `bad name\n` | reason logged as `unknown-error`; `logS3Error` error `name` and `code` equal `unknown-error` (Requirement 2.6.2) |
| U10 | Cache hit | two calls within 60 s: one send; the deny line logged once (Requirement 4.1) |
| U11 | Expiry, non-production | second call at +60 001 ms sends again |
| U12 | Expiry, production | `isProduction` returns `true`: +60 001 ms is a hit, +300 001 ms sends again |
| U13 | Unconfigured bucket | `not-configured-bucket` with Allow `true`: allowed, and a second call sends again (not cached, Requirement 3.1.1) |
| U14 | Spy throws | `getBucketAccessTags` spy rejects: `checkBucketAccess` resolves `false`, no throw (Requirement 2.7) |
| U15 | No tag value logged | Tags `isPublic=secret-value`, Allow `false`, Priority `ns-a`: no call of any `DebugAndLog` method or `logS3Error` contains `secret-value` or `ns-a` (Requirement 4.2) |
| U16 | One read for both uses | `checkBucketAccess` then `getIndexedNamespaces` on one bucket: one `GetBucketTaggingCommand`, one `ListObjectsV2Command` (Requirement 3.5) |
| O1 | Listed namespaces first (adapted "should index namespaces listed in IndexPriority tag") | Discovered `[a, b, c]`, tag `c,a` gives `[c, a, b]` |
| O2 | Single listed namespace (adapted "should handle single namespace in IndexPriority") | tag `b` gives `[b, a, c]` |
| O3 | Priority order kept ("should respect namespace priority order") | tag `c,b,a` gives `[c, b, a]` |
| O4 | Listed but absent | tag `zz,b` gives `[b, a, c]` |
| O5 | Missing tag keeps S3 order (replaces the dropped "should return empty array when IndexPriority tag is missing") | `[a, b, c]` |
| O6 | Malformed and duplicate entries | `parseIndexPriority(' b , ,B,-x,a..b,b,' + 'x'.repeat(64) + ',c')` gives `['b', 'c']` |
| O7 | Per-bucket tags (adapted 15.2.5 "should discover namespaces from IndexPriority tag in each bucket") | Two buckets with different tags get their own order |
| O8 | Discovery error | `ListObjectsV2` rejects: `[]`, `logS3Error` with `operation: 'ListObjectsV2'` |
| O9 | Existing discovery cases | The current `getIndexedNamespaces` mapping cases at `:89-133` (trim trailing `/`, drop empty) are kept, minus the equivalence tests |

The five handed-off `15.6.1` cases map to U1 ("allow when Allow=true"), U4 ("deny when Allow tag is missing"), U3 ("deny when Allow=false"), U6 to U8 ("handle bucket tagging errors gracefully"), and D3 in component 4.3 ("skip buckets without Allow tag in list operations").

#### 4.2 `tests/unit/models/s3-common.property.test.js`

| ID | Property | Generator | Runs |
|----|----------|-----------|------|
| PR1 | `isAccessAllowed(tags) === (typeof v === 'string' && v.trim().toLowerCase() === 'true')` where `v = tags['atlantis-mcp:Allow']` | `fc.option(fc.oneof(fc.string(), fc.constantFrom('true', 'TRUE', ' True ', '\ttrue\n', 'false', 'yes', '1')))` plus random other `atlantis-mcp:` keys | 100 |
| PR2 | `orderNamespaces(d, p)` is a permutation of `d`; its first `k` items equal the unique members of `p` that are in `d`, in `p` order; the rest keep their relative order from `d` | `fc.uniqueArray` of namespace-shaped strings for `d`; `p` drawn from `d` and from extra names | 100 |
| PR3 | Every entry of `parseIndexPriority(s)` matches the namespace rule and is unique | `fc.string()` and comma-joined arrays of mixed entries | 100 |

No child process, no S3 call (Requirement 11.3).

#### 4.3 `tests/unit/models/s3-dao-index-priority.test.js`

Real `S3Common`, `S3Templates`, `S3Starters`, `S3AgentAssets`; mocked `send` dispatcher keyed by command name and input, recording `(commandName, Bucket)` for each call; `config` mocked with the test's bucket list.

| ID | Case | Assertions |
|----|------|------------|
| D1 | Templates `get` without `namespace`, bucket tag Priority `beta-ns`, both `alpha-ns` and `beta-ns` hold `storage/s3-site.yml` | The returned template is from `beta-ns` (Requirement 5.8) |
| D2 | Templates `list`, same data | After deduplication the `s3-site` item has `namespace: 'beta-ns'` |
| D3 | Templates `list`, bucket `denied-bucket` with tags but no Allow, plus `allowed-bucket` | `errors` has one entry with exactly the keys `source`, `sourceType`, `error`, `timestamp`, `error === 'Bucket access not allowed'`, and no Reason code in any field (Requirement 2.6.1); the DAO warning names `denied-bucket`; no `ListObjectsV2Command` or `GetObjectCommand` was sent for `denied-bucket` (SEC-BASELINE-1, 2) |
| D4 | Starters `list`, two namespaces with the same starter, Priority on the second | The kept starter is from the listed namespace |
| D5 | Agent assets `list` with two types and one bucket | One `GetBucketTaggingCommand` in total (Requirement 3.5) |

The agent reads each DAO's key layout (`buildTemplateKey`, `findModuleTemplateKey`, `buildStarterZipKey`, `buildAssetKey`) before writing the dispatcher.

#### 4.4 Existing tests with the spy (Requirement 10)

Each file in Requirement 10.1 gets, after its existing imports:

```javascript
const S3Common = require('../../../models/s3-common');
```

(two levels for `tests/integration/s3-modules-nested.test.js`), and in its top-level `describe`:

```javascript
// >! The bucket tag read is replaced so the existing S3 reply order stays unchanged;
// >! every bucket is allowed and has no IndexPriority tag.
beforeEach(() => {
  jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' });
});
afterEach(() => {
  jest.restoreAllMocks();
});
```

Where a file already has `beforeEach`/`afterEach`, the lines join them. If a file calls `jest.resetModules()` or `jest.isolateModules()` and requires a DAO again, it requires `S3Common` in the same scope, so the spy is on the instance the DAO uses (none of the listed files did on 2026-12-12). Where a file's existing `afterEach` already calls `jest.restoreAllMocks()`, it is not repeated. A file whose `beforeEach` calls `jest.clearAllMocks()` after the spy is fine (the implementation stays). A file that calls `jest.resetAllMocks()` or `mockReset` on a shared mock in `beforeEach` must set the spy after that call.

The list is re-derived before editing (Requirement 10.1), and the result is recorded:

```bash
cd application-infrastructure/src/lambda/read-function
grep -rlE "require\('(\.\./)+models/s3-(templates|starters|agent-assets)'\)|require\('(\.\./)+models'\)" tests --include='*.test.js' |
  xargs grep -lE "\.(list|get|listVersions)\(" |
  xargs grep -lE "send" |
  xargs grep -LE "jest\.mock\('(\.\./)+models/s3-common'" |
  xargs grep -LE "jest\.mock\('(\.\./)+models'" | sort
```

A file the command finds that is not in the Requirement 10.1 list is inspected: if it calls a DAO `list`, `get`, or `listVersions` with a mocked `send`, it gets the spy and is added to the Record; otherwise it is recorded as not affected with the reason.

Removals (Requirement 10.3): in `s3-templates-dao.test.js`, the `describe('11.5.4 - checkBucketAccess()')` and `describe('11.5.5 - getIndexedNamespaces()')` blocks and the header bullets naming them; in `s3-common.test.js`, everything that requires `S3Templates` or `S3Starters`, replaced by component 4.1. Comments in `s3-agent-assets-brownout.property.test.js` at `:28-41`, `:83-84`, `:133-135` are rewritten to say the module is mocked so the test can choose which buckets are denied; its assertions do not change (Requirement 10.4).

#### 4.5 Coverage of Requirement 9.2

U3, U4, U6, U7, U8, U9 assert the Reason code in the deny line. U15 asserts that no other tag value is logged.

#### 4.6 `tests/unit/architecture/s3-read-access.test.js` (Requirement 11.4)

Parses `template.yml` with the tag-wrapping schema copied from `users-table-access.test.js`, and evaluates `Resource` with a small resolver for `!Ref` (parameter values), `!Join`, `!Sub` (string and two-element forms, `${Name}` only; any `${AWS::…}` throws), `!Split`, `!If`, `!Not`, `!Equals`, and `!Condition`, using the template's own `HasAtlantisS3Buckets` definition.

| ID | Assertion |
|----|-----------|
| A1 | `AtlantisS3Buckets` is a `CommaDelimitedList` with `Default: ""` and the exact `AllowedPattern`; the description contains `enforced` and `s3:GetBucketTagging` |
| A2 | `HasAtlantisS3Buckets` equals `!Not [!Equals [!Join ['', !Ref AtlantisS3Buckets], '']]` |
| A3 | In `ReadLambdaResourceAccessPolicies` of `ReadLambdaExecutionRole`, no statement has Sid `S3ReadOnlyAccess`; the statements with any `s3:` action are exactly `S3ReadOnlyBucketAccess` and `S3ReadOnlyObjectAccess`, both `Effect: Allow`, with no `NotAction`, `NotResource`, or `Condition` |
| A4 | `S3ReadOnlyBucketAccess` actions equal exactly `s3:ListBucket`, `s3:ListBucketVersions`, `s3:GetBucketTagging`; `S3ReadOnlyObjectAccess` exactly `s3:GetObject`, `s3:GetObjectVersion` (Requirement 8.1.1, 11.4.1) |
| A5 | For `['bucket-a', 'bucket.b-2']`: bucket ARNs `['arn:aws:s3:::bucket-a', 'arn:aws:s3:::bucket.b-2']`, object ARNs with `/*`. For `['']` (the empty default as CloudFormation passes it) and `[]`: `['arn:aws:s3:::63klabs']` and `['arn:aws:s3:::63klabs/*']` |
| A6 | No resolved S3 resource in either branch, and no literal string in either `Resource` tree, is `*`, ends in `:::*`, or ends in `:::*/*` |
| A7 | The bucket in the `!If` false branch, `63klabs`, equals the default parsed from `config/settings.js` text: the array literal in `parseCommaSeparated('ATLANTIS_S3_BUCKETS', [...])` must hold exactly one quoted name, and it must match |

The test reads files only. It parses `settings.js` as text instead of requiring it, so it does not construct `CachedSsmParameter`.

#### 4.7 `tests/unit/services/templates-brown-out-cache-data.test.js` (Requirement 12)

Drives `Services.Templates.list({})` with the real `CacheableDataAccess` and real models.

- **Not mocked:** `@63klabs/cache-data` (`Cache`, `CacheableDataAccess`, `ApiRequest`, `DebugAndLog`), `services/templates.js`, `models/s3-templates.js`, `models/s3-common.js`.
- **Mocked:** `../../../config` (`Config.settings()` returns the test's bucket list and `s3.templatePrefix`; `Config.getConnCacheProfile('s3-templates', 'templates-list')` returns a fresh copy of the `templates-list` profile from `config/connections.js` with its non-production lifetime); the `AWS.dynamo` and `AWS.s3` getters of cache-data's `tools.AWS`, spied with `jest.spyOn(AWS, 'dynamo', 'get')` and `jest.spyOn(AWS, 's3', 'get')` as the test-harness steering shows. The `AWS.s3` mock object carries both `client.send` (the DAO's S3 calls: `GetBucketTaggingCommand`, `ListObjectsV2Command`, `GetObjectCommand`) and the members cache-data's S3 storage uses. The `AWS.dynamo` mock keeps cache items in an in-memory `Map`.
- **Setup:** `Cache.init({ dynamoDbTable: 'test-cache-table', s3Bucket: 'test-cache-bucket', secureDataKey: Buffer.from(<64 hex chars>, 'hex'), idHashAlgorithm: 'sha256' })` once in `beforeAll`. Before writing the mocks, the agent reads `node_modules/@63klabs/cache-data/src/lib/dao-cache.js` (`Cache.init`, `DynamoDbCache`, `S3Cache`, `CacheData.read`, `CacheData.write`, `extendExpires`) to learn which `AWS.dynamo` and `AWS.s3` members it calls and with what shape, and mocks exactly those. Time moves with `jest.useFakeTimers({ now: <fixed> })` and `jest.setSystemTime`, so cache expiry is controlled. Each case uses its own bucket names, so cache keys do not collide.

| Case | Steps | Recorded |
|------|-------|----------|
| BR1 | `allowed-bucket` (Allow `true`, one template) and `denied-bucket` (no Allow); empty cache; one call | Items returned, `partialData`, `errors` length, whether the in-memory store holds an item afterwards |
| BR2 | First call with both buckets allowed (populates the cache); advance past the profile lifetime and the Tag TTL; reset the Tag cache; `denied-bucket` loses its Allow tag; second call | Whether the second call returns the first call's items (stale), the allowed bucket's items with `partialData: true`, or an empty result; the stored item's new expiry minus now (expected 3600 s for C20) |
| BR3 | Both buckets denied, empty cache | What the caller receives |

The test is written in two passes: first with `expect` calls that only record the observed shape into the test output of one run (no assertion), then rewritten to assert exactly what was observed (Requirement 12.2). The Record states per case what the caller received and whether C17 (BR1 returns no `partialData: true` list with the allowed bucket's items) and C20 (BR2 returns stale content and extends it by 3600 s) are confirmed (Requirement 12.3).

If the real `Cache.init` cannot run offline after reading `dao-cache.js` (for example it needs a network call that no getter covers), the agent records that as a deviation with the blocking call, leaves the file out, records C17 and C20 as "not confirmed by test", words both limits from reading ("can"), and does not draft S5 (D18). This is the option closest to PLAN.md.

### 5. Documentation (Requirements 14, 15)

#### 5.1 Canonical statements

Every corrected document uses these statements, adapted to its audience but with the same facts.

- **Enforced.** The Read function serves a configured bucket only while the bucket has the tag `atlantis-mcp:Allow` with the value `true` (case and surrounding spaces are ignored). A bucket with no tags, without the tag, with another value, or whose tags cannot be read is skipped. The check fails closed: any error reading the tags skips the bucket.
- **Other accounts.** A bucket in another AWS account must grant `s3:GetBucketTagging` on the bucket ARN (`arn:aws:s3:::<bucket>`, no `/*`) to the stage's Read role in its bucket policy, as well as the object read. Without it, the bucket is skipped.
- **Priority.** `atlantis-mcp:IndexPriority` is optional. It lists namespaces, highest priority first, separated by commas. Listed namespaces that exist in the bucket are searched first, in that order, and all other namespaces follow in S3 order. The tag filters nothing. When two namespaces in a bucket hold a template or starter with the same name, the one from the higher-priority namespace is returned.
- **IAM.** The Read role can list, read, and read the tags of only the buckets in `AtlantisS3Buckets`, or `63klabs` when the list is empty.
- **Timing.** A tag change is read within 60 s on non-production stages and 300 s on production, and then waits for the Service cache (see limit 2).
- **Limit 1 (Requirement 15.1).** While any configured bucket is untagged, a list that also covers tagged buckets can return the previous cached result (extended by 1 hour on each failed refresh) or an empty result, instead of the tagged buckets' items with `partialData: true`. Tag every configured bucket. Reworded to the Requirement 12 result if BR1 does not confirm C17.
- **Limit 2 (Requirement 15.2).** Removing the tag stops new reads after 60 s on non-production stages and 300 s on production, but content already cached can keep being served for the cache lifetime (up to 1 hour for lists and 24 hours for template content on production), and longer while each failed refresh extends it by 1 hour. To cut off a bucket at once, remove it from `AtlantisS3Buckets` and deploy: the bucket list is part of the cache key, and the Read role then also has no access to the bucket. Reworded if BR2 does not confirm C20.
- **S5 link.** Limit 1 links the S5 issue only if C17 was confirmed, limit 2 only if C20 was confirmed, with the URL from `ISSUE-DRAFTS.md` (Requirement 15.3).

#### 5.2 Tagging example

Replaces the two `put-bucket-tagging` examples (`docs/admin-ops/deployment/README.md:366-377`, `self-hosting.md:148-158`) and the examples in `multiple-s3-buckets.md` and `s3-bucket-tagging.md`:

````markdown
> **Warning**: `put-bucket-tagging` replaces every tag on the bucket. Read the current tags first and include each of them in the new tag set. A bucket with attribute-based access control (ABAC) enabled must be tagged with `TagResource` instead; see [PutBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketTagging.html).

```bash
# Read the current tags (the call fails with NoSuchTagSet when the bucket has none)
aws s3api get-bucket-tagging --bucket my-templates-bucket

# Write the full tag set: every existing tag, the required Allow tag,
# and optionally IndexPriority (comma-separated namespaces, highest priority first)
aws s3api put-bucket-tagging --bucket my-templates-bucket --tagging \
  'TagSet=[{Key=cost-center,Value=platform},{Key=atlantis-mcp:Allow,Value=true},{Key=atlantis-mcp:IndexPriority,Value="atlantis,finance"}]'
```
````

#### 5.3 Per-file edits

| File | Edit |
|------|------|
| `README.md` (`:120-121`) | Enforced, Priority (optional, order only), IAM; limits 1 and 2 in short form with a link to `s3-bucket-tagging.md` |
| `ARCHITECTURE.md` (`:745` and the Read role description) | Enforced, Other accounts, Priority, IAM; one line on S3Common as the single check |
| `template.yml` description | Component 3.1 |
| `docs/admin-ops/deployment/s3-bucket-tagging.md` | Full rewrite of the tag rules: drop "Required" for the Priority tag, "Only namespaces listed are indexed", and "Bucket has no namespaces in IndexPriority tag" (`:28-40`, `:300-301`, `:338`); add Enforced, Other accounts (with the bucket policy statement shape: same principal as the object read, `Action: s3:GetBucketTagging`, bucket ARN), Timing, limits 1 and 2, the Reason codes and the log lines operators can search for (`Bucket access tag check denied`, `does not have atlantis-mcp:Allow=true tag`), and the tagging example |
| `docs/admin-ops/deployment/multiple-s3-buckets.md` | Tag sections at `:70-104`, the examples at `:140-195`, the priority section at `:224-232`, the sample error at `:375`, and the troubleshooting at `:477-512`: Enforced, Priority, limits 1 and 2, tagging example. The sample error message becomes `Bucket access not allowed` |
| `docs/admin-ops/deployment/cloudformation-parameters.md` (`:101-125`) | `AtlantisS3Buckets`: the `AllowedPattern`, Enforced, Other accounts, Priority optional, IAM, the empty-list fallback |
| `docs/admin-ops/deployment/agent-asset-layout.md` (`:7`, `:91`, `:98`) | "a valid IndexPriority" becomes optional ordering; Enforced |
| `docs/admin-ops/deployment/README.md` (`:366-377`, `:430-431`) | Tagging example; checklist: "Verify `atlantis-mcp:Allow=true` on every configured bucket" and "Optional: `atlantis-mcp:IndexPriority` orders namespaces" |
| `docs/admin-ops/deployment/self-hosting.md` (`:148-158`) | Tagging example |
| `docs/end-user/troubleshooting/README.md` (`:486-526`) | Remove the promise of `partialData: true` with an `errors` entry for a missing tag; say a missing tag removes that bucket's content, and that a list can come back empty or unchanged for up to the cache lifetime (limits 1 and 2 for callers); point callers to the operator |
| `docs/developer/testing.md` | One short paragraph: a new DAO test that mocks `AWS.s3.client.send` must spy on `S3Common.getBucketAccessTags` (the snippet from component 4.4), or every bucket is denied |
| `DEPLOYMENT.md` | Checked with `grep -n "atlantis-mcp\|Allow\|IndexPriority" DEPLOYMENT.md`; no change expected. The Record states the result (Requirement 14.7) |

The `63klabs` wording (Requirement 14.6): until R5 confirms the grant, documents that mention the default bucket say "deployments in another account than `63klabs` need the bucket owner's `s3:GetBucketTagging` grant; until it is in place they receive no `63klabs` content". After R5 passes, it becomes "the `63klabs` bucket policy grants the tag read to the principals it lets read objects".

Every edited Markdown file is checked: a language on every code fence, no skipped heading level, and every relative link resolves (Requirement 14.8). The check is a short Node script in a `mktemp` file outside the repository that reads each edited file, flags a fence line ```` ``` ```` without a language at an opening position, flags a heading that skips a level, and resolves each relative link target with `fs.existsSync` (anchors not checked).

### 6. Changelog (Requirement 16)

Draft, written in the final task after the version lookup. Placeholders in angle brackets are filled from the Record and `ISSUE-DRAFTS.md`.

```markdown
### Security

- **`template.yml`: the Read role reads only the configured buckets** - The Read function's role could list, read, and read the tags of every S3 bucket (`arn:aws:s3:::*`). Its S3 permissions now cover only the buckets in `AtlantisS3Buckets`, or `63klabs` when the list is empty, with bucket actions on bucket ARNs and object reads on `bucket/*` ARNs. `AtlantisS3Buckets` now rejects an invalid bucket name at deploy time. Affects <first affected version> through v0.0.7. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)

### Breaking Changes

- **read-function: the `atlantis-mcp:Allow=true` bucket tag is enforced** - The Read function serves a configured bucket only while it has the tag `atlantis-mcp:Allow` with the value `true`. Before, the check always passed. A bucket without the tag, or whose tags cannot be read, is skipped. Before you upgrade, tag every bucket in `AtlantisS3Buckets` (or `63klabs` if you use the default), keeping its existing tags, because `put-bucket-tagging` replaces them. A bucket in another account must grant `s3:GetBucketTagging` to your Read role in its bucket policy. <63klabs sentence per R5>. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)
  - **Known limits:** <limit 1 in one sentence> <[S5 title](S5 URL) if C17 confirmed> <limit 2 in one sentence> <[S5 title](S5 URL) if C20 confirmed>
  - The tag and IAM documentation was corrected in `README.md`, `ARCHITECTURE.md`, `docs/admin-ops/deployment/`, and `docs/end-user/troubleshooting/README.md`.

### Changed

- **read-function: `atlantis-mcp:IndexPriority` orders namespaces** - The optional tag now orders a bucket's namespaces: listed namespaces are searched first, in tag order, and the others follow. It filters nothing. On a bucket that already has the tag, `get_template` and `list_templates` (and the starter tools) can return a different template or starter when two namespaces hold one with the same name. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)
```

The 63klabs sentence: "The `63klabs` bucket policy grants this read to the principals it lets read objects." only if R5 passed on both stages where it applies; otherwise "Deployments in another account than `63klabs` receive no `63klabs` content until its bucket policy grants `s3:GetBucketTagging`." The first affected version: the first `CHANGELOG.md` version whose date is on or after the commit date of `5ec1235f` (`git log -1 --format=%cs 5ec1235f`); if that cannot be decided, the entry says "Affects v0.0.7 and earlier" and the Record says why. The `### Breaking Changes` heading goes after `### Fixed` and before `### Changed`; the other two entries are added at the end of their existing categories.

### 7. Spin-off drafts (`ISSUE-DRAFTS.md`, Requirements 17, 18)

Format of `0-0-7-rate-limit-client-ip-spoofing/ISSUE-DRAFTS.md`: a status block at the top with a table `| Draft | Title | Filed as |` (initially `not filed`), a handling note, a summary table, then one `## Draft <ID>` section each with `**Repository**: 63Klabs/atlantis-mcp`, `**Title**: <title>` on its own line, and the body inside a fence opened with four backticks and the word `markdown` and closed with four backticks.

| Draft | Title (no backticks, no `$(`) | Body outline |
|-------|-------------------------------|--------------|
| S1 | CacheTTL template parameters and settings.ttl have no effect on cache lifetimes | The ten `CacheTTL*` parameters set `CACHE_TTL_*` variables; `settings.js` reads `TTL_*` names; no code reads `settings.ttl`; lifetimes are fixed per profile in `config/connections.js`. Ask: wire them or remove them. Cost and freshness change noted |
| S3 | Read role has no cache bucket access when both cache-data names are set | With both `CacheDataDynamoDbTableName` and `CacheDataS3BucketName` set, the managed policy is not attached; the bucket was readable only through the old wildcard statement and never writable; after v0.0.8 it is not readable either. Ask: grant the cache bucket and table explicitly in that case |
| S4 | validateSettings empty-bucket warning can never fire | `parseCommaSeparated` falls back to `['63klabs']`, so the warning at `settings.js:743-745` is dead. Ask: warn when the fallback is used, or remove it |
| S5 (only if C17 or C20 confirmed) | Brown-out results are dropped or held stale by the cache-data error path | Only the confirmed behaviors from the Requirement 12 test: the service returns `ApiRequest.error` when `errors` is present; cache-data then extends the old entry by 3600 s or returns an empty body. Link to the test file. Ask: return success with `partialData` when at least one bucket succeeded, with a short lifetime for partial results |

No draft contains an account ID, stack name, endpoint, other stage-file value, stage resource name (including expressions built from `PREFIX`, `PROJECT_ID`, `STAGE_ID`), or exploit detail (Requirement 17.4). Code paths and public file names are allowed.

### 8. Record (`VERIFICATION.md`, Requirement 28)

```markdown
# Verification record: 0-0-8-check-bucket-access-tag

## Summary
(phase statuses: local, T, B, R, R5; corrective push count; open owner tasks)

## Local
### Test files with the spy (Requirement 10.1)
### Handed-off test cases (Requirement 9.4)
### Brown-out with the real cache-data (Requirement 12): BR1, BR2, BR3, C17, C20
### Local gate baseline (Requirement 13.5)
### Mutation checks (Requirement 13.6)
### sam validate (Requirement 13.4)
### DEPLOYMENT.md check (Requirement 14.7)

## Stage baselines
### test (P1)
### beta (B1)
(per bucket label: same or other account; tags state; Priority key present; 63klabs policy baseline)

## Phase T
(commit SHAs, push time UTC, execution ID, P5 to P9 results, expected cases seen, test gate)

## Phase B
(same, plus rollback check and alarm state, beta gate)

## Phase R
### test (R1 to R4)
### beta (R1 to R4)
### R5 (policy shape, identity side, from the stage, case analysis per stage)

## Spin-off issues
(draft ID, title, URL or "not filed" with reason)

## Stage variable list checks
(per phase: names compared, any name added)

## Deviations
(each deviation from requirements.md and its reason)

## Owner tasks
- [ ] (Requirement 29 list, with exact commands)
```

## Data Models

| Name | Shape | Notes |
|------|-------|-------|
| Access tags | Frozen `Object<string, string>` with only `atlantis-mcp:` keys | `{}` when the bucket has tags but none of ours, or no `TagSet` array |
| Reason code | `'tag-missing' \| 'tag-not-true' \| 'no-tag-set' \| 'access-denied' \| 'unknown-error' \| <SDK error name>` | `tag-missing` and `tag-not-true` are computed from a map; the rest are `getBucketAccessTags` string results |
| Tag cache entry | `{ result: AccessTags \| string, expiresAt: number }` keyed by bucket name | `expiresAt` in ms from `Date.now()` |
| DAO `errors` entry | `{ source: bucket, sourceType: 's3', error: 'Bucket access not allowed', timestamp: ISO string }` | Unchanged |

## Error Handling

| Situation | Behavior | Caller sees |
|-----------|----------|-------------|
| Tag read error (any) | Deny; log `GetBucketTagging` with sanitized error; log Reason code | Brown-out entry for that bucket |
| Tag read throws past the catch (should not happen; possible with a test spy) | `checkBucketAccess` catches and returns `false` | Brown-out entry |
| Priority tag malformed | Valid entries kept; ordering partial or none | Normal result |
| Priority tag read fails inside `getIndexedNamespaces` | S3 order | Normal result |
| `Config.settings()` unavailable | Nothing is cached; checks still run | Normal result, more tag reads |
| Discovery `ListObjectsV2` fails | Unchanged: log and `[]`; DAO skips the bucket with its existing warning | Unchanged |
| Deploy with an invalid bucket name | `AllowedPattern` fails the stack update | Deploy fails before any resource changes |

## Correctness Properties

1. **Allowed means an explicit true.** For every input, `isAccessAllowed(t)` is `true` exactly when `t['atlantis-mcp:Allow']` is a string whose trimmed, lower-cased form is `true` (PR1, U1 to U9).
2. **No read without consent.** For every DAO call, no `ListObjectsV2`, `ListObjectVersions`, or `GetObject` is sent for a bucket for which `checkBucketAccess` returned `false` in that call, and no item from it is returned (D3; SEC-BASELINE-1, 2).
3. **Ordering never hides.** `orderNamespaces(d, p)` is a permutation of `d`, with the discovered members of `p` first in `p` order and the rest in `d` order (PR2, O1 to O7).
4. **One read per TTL.** Within one Tag TTL, a configured bucket's tags are read from S3 at most once for any mix of `checkBucketAccess` and `getIndexedNamespaces` calls, unless the previous read failed with a transient error (U10, U16, D5).
5. **Policy follows the list.** For every list of valid bucket names, the Read role's S3 resources are exactly the bucket and `bucket/*` ARNs of that list, or of `63klabs` when the list is empty, and never a wildcard (A5, A6, A7).

## Testing Strategy

### Local gate (Requirement 13)

Run in a shell that has not loaded a stage file:

```bash
ps aux | grep -E "jest|node.*test" | grep -v grep          # note other agents' processes; leave them alone
cd application-infrastructure/src/lambda/read-function
timeout 300s npm run lint
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
cd ../../../tests/repo-checks
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
cd ../..
timeout 120s sam validate --lint --template template.yml   # only if it runs offline; otherwise record "skipped: needs AWS"
```

The commands above are the minimum. The gate must also cover every directory that the buildspec loop builds, in the loop's order (`for func_dir in application-infrastructure/src/lambda/*/` in `application-infrastructure/buildspec.yml`): `auth-function`, `cleanup-function`, `doc-indexer`, `read-function`, `s3-vectors-provisioner`, then the layers loop (`doc-ai-common`, `search-common`, `tier-common`, from `layers/`), each with `npm run lint` and `NODE_ENV=test npm test` as the buildspec does (Jest called directly under `timeout` in this spec). The `repo-checks` run comes before the loop. A test that parses `template.yml` in a function other than `read-function` fails the build there, not in `read-function`.

Run every package twice: once as above, and once with `DEPLOY_ENVIRONMENT=TEST` set (`DEPLOY_ENVIRONMENT=TEST NODE_ENV=test`). The `test` pipeline's build is not a production environment, so `DebugAndLog.isProduction()` is false and `config/connections.js` gives the cache profiles the 60 s lifetime instead of 3600 s. A test that assumes the production lifetime passes locally and fails in CodeBuild.

Record `Test Suites:` and `Tests:` for both packages as the baseline that P6 and B5 compare with CodeBuild. `npm run lint` is the package script, which the workspace rules allow (it does not run tests). Single files during development: `timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/models/s3-common.test.js`.

### Mutation checks (Requirement 13.6)

Each on a committed, clean file, then `git restore <file>` and `git status --short -- <file>` must print nothing:

| ID | Mutation | Run | Expected failures |
|----|----------|-----|-------------------|
| M1 | `isAccessAllowed` body becomes `return true;` | `s3-common.test.js`, `s3-common.property.test.js`, `s3-dao-index-priority.test.js` | U3 to U9, PR1, D3 |
| M2 | `orderNamespaces` body becomes `return discovered.slice();` | same three files | O1 to O4, O7, PR2, D1, D2, D4 |
| M3 | Add `- "arn:aws:s3:::*"` to the `S3ReadOnlyObjectAccess` false branch | `s3-read-access.test.js` | A5, A6 |
| M4 | Change the fallback `63klabs` to `63klabs-x` in both branches | `s3-read-access.test.js` | A5, A7 |

## Autonomous execution runbook (Requirements 19 to 29)

### E0. Shell setup and the runbook functions

Every tool call starts a new shell, with `cwd` set to the repository root. Every Stage command starts with the Clean-stage prefix, then sources the runbook and calls `stage_init` for the same stage:

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; set +x; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init test && <step>
```

For `beta`, `. ./.env-beta` and `stage_init beta`. If the Stage variable list grows (E1), every later command uses the longer `unset` list. Commands that need no stage value (git without push, Jest, lint) do not load a file.

`${TMPDIR:-/tmp}/bucket-tag-runbook.sh` is written once by the agent outside the repository. It holds code only, no values. If it is missing in a later session, it is rewritten from this section.

```bash
#!/bin/bash
# Runbook functions for 0-0-8-check-bucket-access-tag. Code only; no stage values.
# >! Never set -x, echo, cat, env, or printenv a stage value in these functions.

STAGE_VARS=(PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME
  CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL)
BASELINE_DIR="${HOME}/.cache/atlantis-mcp-0-0-8-check-bucket-access-tag"

stage_init() {  # $1 = test | beta. Sets derived variables after the file was loaded in this command.
  # >! Guard against a missing or wrong load: the other stage's key must be unset
  case "$1" in
    test) [[ "${STAGE_ID:-}" == t* && -z "${BETA_MCP_API_KEY:-}" ]] || { echo "STAGE: not a clean test environment"; return 2; } ;;
    beta) [[ "${STAGE_ID:-}" == b* && -z "${TEST_MCP_API_KEY:-}" && -z "${AGENT_TEST_EMAIL:-}" ]] || { echo "STAGE: not a clean beta environment"; return 2; } ;;
    *) echo "STAGE: unknown"; return 2 ;;
  esac
  STAGE="$1"
  PIPELINE_NAME="${PIPELINE_ARN##*:}"
  local rest="${PIPELINE_ARN#*:*:*:*:}"; ACCOUNT_ID="${rest%%:*}"
  [[ "${ACCOUNT_ID}" =~ ^[0-9]{12}$ ]] || { echo "STAGE: no account ID in PIPELINE_ARN"; return 2; }
  export ACCOUNT_ID     # read by redact (Node) in the same command; never printed
  AWS_ARGS=(--profile "$PROFILE" --region "$REGION")
}
```

The remaining functions are listed with their steps below. Functions that create `mktemp` files are written as subshell functions, `name() ( … )`, so `trap '…' EXIT` deletes the files when the function ends, in the same command that created them (Requirement 20.9.1).

### E1. Stage variable names, at the start of each phase (Requirement 20.6)

Runs without loading a file. Prints names only:

```bash
names_check() {
  local f n
  for f in .env-test .env-beta; do
    while IFS= read -r n; do
      [[ " ${STAGE_VARS[*]} " == *" ${n} "* ]] || echo "NEW NAME in ${f}: ${n}"
    done < <(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=.*/\2/p' "$f" | sort -u)
  done
  echo "names check done"
}
```

A `NEW NAME` line means: add the name to `STAGE_VARS` in the runbook and to the `unset` list of every later command, record it in the Record, then continue.

### E2. Pre-commit scan and commit (Requirement 21)

The commit message is written to `MSG_FILE`, which the runbook sets to `${TMPDIR:-/tmp}/bucket-tag-commit-msg.txt` (no value in it). No command assigns a variable or calls `mktemp` for the message. The scan runs in two commands, one per stage file. Each writes a marker that binds the pass to the staged tree and the message. The commit runs in the second command, after its own scan.

```bash
MSG_FILE="${TMPDIR:-/tmp}/bucket-tag-commit-msg.txt"   # set at the top of the runbook

commit_msg() {  # $1 = subject after the spec prefix. Writes MSG_FILE. No stage value belongs in a message.
  [[ -n "$1" && "$1" != *$'\n'* ]] || { echo "COMMIT: bad subject"; return 1; }
  printf '0-0-8-check-bucket-access-tag: %s\n' "$1" > "$MSG_FILE"
}

scan_staged() {  # $1 = message file. Prints only stage, variable name, and file. Returns 0 if nothing matched.
  # >! Each value reaches grep as a pattern on a pipe (printf builtin), never as an argument
  local msg="$1" found=0 name value file
  local -A values=(
    [PIPELINE_ARN]="${PIPELINE_ARN:-}" [ACCOUNT_ID]="${ACCOUNT_ID:-}"
    [CLOUDFRONT_DIST_ARN]="${CLOUDFRONT_DIST_ARN:-}" [CLOUDFRONT_DOMAIN]="${CLOUDFRONT_DOMAIN:-}"
    [MCP_ENDPOINT]="${MCP_ENDPOINT:-}" [APPLICATION_STACK_NAME]="${APPLICATION_STACK_NAME:-}"
    [NETWORK_STACK_NAME]="${NETWORK_STACK_NAME:-}" [STAGE_PREFIX]=""
  )
  [[ -n "${PREFIX:-}" && -n "${PROJECT_ID:-}" && -n "${STAGE_ID:-}" ]] && values[STAGE_PREFIX]="${PREFIX}-${PROJECT_ID}-${STAGE_ID}"
  if [[ "$STAGE" == test ]]; then values[TEST_MCP_API_KEY]="${TEST_MCP_API_KEY:-}"; values[AGENT_TEST_EMAIL]="${AGENT_TEST_EMAIL:-}"
  else values[BETA_MCP_API_KEY]="${BETA_MCP_API_KEY:-}"; fi
  for name in "${!values[@]}"; do [[ -n "${values[$name]}" ]] || echo "${STAGE} SKIPPED (empty): ${name}"; done
  while IFS= read -r -d '' file; do
    for name in "${!values[@]}"; do
      value="${values[$name]}"; [[ -n "$value" ]] || continue
      if git diff --cached --no-renames --no-color --no-ext-diff -U0 -- "$file" | grep '^+' | grep -v '^+++ ' |
          grep -qF -f <(printf '%s\n' "$value"); then echo "${STAGE} MATCH ${name} in ${file}"; found=1; fi
    done
  done < <(git diff --cached --name-only --no-renames -z --diff-filter=ACMRT)
  for name in "${!values[@]}"; do
    value="${values[$name]}"; [[ -n "$value" ]] || continue
    grep -qF -f <(printf '%s\n' "$value") "$msg" && { echo "${STAGE} MATCH ${name} in commit message"; found=1; }
  done
  return "$found"
}

scan_mark() {  # $1 = message file. Writes a pass marker for this stage, bound to the staged tree and message.
  local msg="$1" tree sum
  [[ "$(head -c 31 "$msg")" == "0-0-8-check-bucket-access-tag: " ]] || { echo "COMMIT: message needs the spec prefix"; return 1; }
  tree="$(git write-tree)"; sum="$(sha256sum "$msg" | cut -d' ' -f1)"
  if scan_staged "$msg"; then printf '%s %s\n' "$tree" "$sum" > "${TMPDIR:-/tmp}/bucket-tag-scan.${STAGE}"; echo "${STAGE} scan passed"
  else rm -f "${TMPDIR:-/tmp}/bucket-tag-scan.${STAGE}"; echo "${STAGE} scan FAILED: not committed"; return 1; fi
}

commit_scanned() {  # $1 = message file. Commits only if both stage markers match the staged tree and message.
  local msg="$1" want s
  want="$(git write-tree) $(sha256sum "$msg" | cut -d' ' -f1)"
  for s in test beta; do
    [[ "$(cat "${TMPDIR:-/tmp}/bucket-tag-scan.${s}" 2>/dev/null)" == "$want" ]] || { echo "COMMIT: ${s} scan missing or stale"; return 1; }
  done
  git diff --cached --stat
  git commit -F "$msg" && rm -f "${TMPDIR:-/tmp}/bucket-tag-scan.test" "${TMPDIR:-/tmp}/bucket-tag-scan.beta" "$msg"
}
```

Use:

1. Stage by explicit paths (`git add -- <path> …`, `git rm -- <path>` for deletions), never `-A` or `.`. Check `git diff --cached --stat` lists only the intended files and none of `TODO.md`, `.env-test`, `.env-beta`, or another spec's paths.
2. Write the message file with `. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && commit_msg "<subject>"`. This needs no stage file.
3. Command A (Clean-stage prefix, `.env-test`, `stage_init test`): `scan_mark "$MSG_FILE"`.
4. Command B (Clean-stage prefix, `.env-beta`, `stage_init beta`): `scan_mark "$MSG_FILE" && commit_scanned "$MSG_FILE"`.
5. On any `MATCH`: do not commit. Replace the value with its expression (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-…`, `<account-id>`, `${CLOUDFRONT_DOMAIN}`, `${MCP_ENDPOINT}`), re-stage, and start again at step 3.

`git write-tree` only writes an unreferenced tree object; it changes no ref. Any re-stage between A and B changes the tree, so B refuses to commit.

### E3. P1 and B1 baseline, before the stage's push (Requirement 23.2 to 23.4, 24.2)

```bash
buckets_load() {  # Sets BUCKETS (array) and BUCKET_SOURCE. Prints nothing about names.
  local raw b
  raw="$(aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" "${AWS_ARGS[@]}" \
    --query "Stacks[0].Parameters[?ParameterKey=='AtlantisS3Buckets'].ParameterValue | [0]" --output text)" || return 1
  BUCKETS=()
  if [[ -z "$raw" || "$raw" == "None" ]]; then BUCKET_SOURCE=empty; BUCKETS=(63klabs)
  else
    BUCKET_SOURCE=set
    IFS=',' read -r -a parts <<< "$raw"
    for b in "${parts[@]}"; do b="${b//[[:space:]]/}"; [[ -n "$b" ]] && BUCKETS+=("$b"); done
  fi
  for b in "${BUCKETS[@]}"; do
    # >! Names are used as arguments only after this check
    [[ "$b" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || { echo "BUCKETS: invalid member"; return 2; }
  done
}

label_of() {  # $1 = index. 63klabs is public and named; others are bucket-N in list order.
  [[ "${BUCKETS[$1]}" == 63klabs ]] && echo 63klabs || echo "bucket-$(( $1 + 1 ))"
}

tag_state() (  # $1 = bucket, $2 = label. Booleans only.
  f="$(mktemp)"; e="$(mktemp)"; trap 'rm -f -- "$f" "$e"' EXIT
  if aws s3api get-bucket-tagging --bucket "$1" "${AWS_ARGS[@]}" \
      --query "{keys: TagSet[].Key, allow: TagSet[?Key=='atlantis-mcp:Allow'].Value | [0]}" --output json >"$f" 2>"$e"; then
    jq -r --arg l "$2" '"\($l) tags: allow-present=\(.allow != null) allow-true=\(((.allow // "") | ascii_downcase | gsub("^\\s+|\\s+$"; "")) == "true") priority-present=\(((.keys // []) | index("atlantis-mcp:IndexPriority")) != null) isPublic-present=\(((.keys // []) | index("isPublic")) != null)"' "$f"
  elif grep -q 'NoSuchTagSet' "$e"; then echo "$2 tags: NoSuchTagSet"
  elif grep -q 'AccessDenied' "$e"; then echo "$2 tags: AccessDenied"
  else echo "$2 tags: error $(grep -oE '\([A-Za-z]+\)' "$e" | head -1)"; fi
)

owner_state() {  # $1 = bucket, $2 = label
  if aws s3api head-bucket --bucket "$1" --expected-bucket-owner "$ACCOUNT_ID" "${AWS_ARGS[@]}" >/dev/null 2>&1
  then echo "$2 owner: same account"; else echo "$2 owner: other account"; fi
}
```

`head-bucket` fails with 403 when the bucket's owner is not the expected account. It also fails when the role cannot reach the bucket at all; P1 records "other account" in both cases, and the P9 log decides which (`access-denied` with no `ListObjectsV2` `AccessDenied`).

`63klabs` policy baseline, only when `63klabs` is in `BUCKETS`:

```bash
POLICY_JQ_DEFS='
  def arr: if type == "array" then . else [.] end;
  def stmts: [.Statement | arr | .[]];
  def objread: select(.Effect == "Allow")
    | select((.Action // [] | arr | any(. == "s3:GetObject" or . == "s3:Get*" or . == "s3:*" or . == "*"))
         and (.Resource // [] | arr | any(. == "arn:aws:s3:::63klabs/*" or . == "*" or . == "arn:aws:s3:::*" or . == "arn:aws:s3:::*/*")));
  def tagread: select(.Effect == "Allow")
    | select((.Action // [] | arr | any(. == "s3:GetBucketTagging" or . == "s3:Get*" or . == "s3:*" or . == "*"))
         and (.Resource // [] | arr | any(. == "arn:aws:s3:::63klabs" or . == "*" or . == "arn:aws:s3:::*")));'

policy_baseline() (  # Prints booleans and counts; stores only hashes of the object-read statements.
  f="$(mktemp)"; e="$(mktemp)"; trap 'rm -f -- "$f" "$e"' EXIT
  if aws s3api get-bucket-policy --bucket 63klabs "${AWS_ARGS[@]}" --query Policy --output text >"$f" 2>"$e"; then
    jq -r "${POLICY_JQ_DEFS}"' stmts | "63klabs policy: readable=yes statements=\(length) object-read=\([.[] | objread] | length) tag-read-granted=\([.[] | tagread] | length > 0)"' "$f"
    mkdir -p "$BASELINE_DIR" && chmod 700 "$BASELINE_DIR"
    # >! Hashes only, outside the repository; used by R5 to prove the baseline statements are unchanged
    jq -cS "${POLICY_JQ_DEFS}"' stmts | .[] | objread' "$f" | while IFS= read -r s; do printf '%s' "$s" | sha256sum | cut -d' ' -f1; done \
      > "${BASELINE_DIR}/63klabs-object-read.${STAGE}.sha256"
  elif grep -q 'NoSuchBucketPolicy' "$e"; then echo "63klabs policy: readable=NoSuchBucketPolicy"
  elif grep -q 'AccessDenied' "$e"; then echo "63klabs policy: readable=AccessDenied"
  else echo "63klabs policy: readable=error"; fi
  printf '63klabs IsPublic=%s\n' "$(aws s3api get-bucket-policy-status --bucket 63klabs "${AWS_ARGS[@]}" --query PolicyStatus.IsPublic --output text 2>/dev/null || echo unreadable)"
)

p1_baseline() {
  local i
  buckets_load || return 1
  echo "AtlantisS3Buckets: ${BUCKET_SOURCE}, ${#BUCKETS[@]} bucket(s)"
  for i in "${!BUCKETS[@]}"; do
    tag_state "${BUCKETS[$i]}" "$(label_of "$i")"
    owner_state "${BUCKETS[$i]}" "$(label_of "$i")"
  done
  [[ " ${BUCKETS[*]} " == *" 63klabs "* ]] && policy_baseline || echo "63klabs not configured: policy baseline not applicable"
}
```

The hash file stays outside the repository and is not part of the Record. It is deleted after R5 completes on both stages. If it is missing at R5 (for example the home directory was cleaned), R5 uses the count-only check and the Record says so.

Expected reason per P1 state, used in P9:

| P1 state | Expected Reason code |
|----------|----------------------|
| `allow-true=true` | none (bucket served) |
| `allow-present=true allow-true=false` | `tag-not-true` |
| `allow-present=false` | `tag-missing` |
| `NoSuchTagSet` | `no-tag-set` |
| `AccessDenied`, `owner: other account` | `access-denied` (expected without a bucket-policy grant) |
| `AccessDenied`, `owner: same account` | P1 reads with the agent's profile, so this says only that the profile cannot read the tags. The Read role is expected to read them; `access-denied` from the Read role for a same-account bucket after deploy is a failure (Requirement 22.3) |

### E4. P2 idle and P3 ride-along (Requirement 23.5, 23.6, 24.3)

```bash
pipeline_newest() {
  aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 "${AWS_ARGS[@]}" \
    --query 'pipelineExecutionSummaries[0].[pipelineExecutionId,status]' --output text | head -n 1
}
poll_idle() {  # $1 = polls in this call (at most 14). Returns 0 when idle.
  local n=0 line
  while (( n < $1 )); do
    line="$(pipeline_newest)"
    case "$line" in *InProgress|*Stopping) ;; *) echo "idle: ${line}"; return 0 ;; esac
    n=$((n + 1)); sleep 60
  done
  echo "busy: ${line}"; return 1
}
```

`--max-items` with `--output text` prints a second line (`None`, the pagination token) after the value, so `head -n 1` keeps only the first line. Without it the end-anchored `case` would report a busy pipeline as idle.

Up to 30 minutes across at most three `poll_idle 14` calls, then stop. Ride-along (no stage file needed):

```bash
git fetch origin
git log --format='%h %s' origin/test..dev        # P3
git log --format='%h %s' origin/beta..<verified test SHA>   # B2
```

Pass when every subject starts with `0-0-8-check-bucket-access-tag: `, or belongs to another spec whose `VERIFICATION.md` records a passed `test` verification for that commit. Otherwise stop and report.

### E5. P4 and B3 push (Requirement 23.7, 24.4)

```bash
git status --porcelain --untracked-files=no        # only files this run did not create may show (TODO.md, other specs' PLAN.md)
git push origin dev
git push origin dev:test
git fetch origin test:test
git rev-parse origin/test                          # the pushed SHA
```

Beta:

```bash
[[ "$VERIFIED_SHA" =~ ^[0-9a-f]{40}$ ]] && git push origin "${VERIFIED_SHA}:refs/heads/beta"
git fetch origin beta:beta
```

`git push` without `--force` is refused for anything but a fast-forward, and no branch switch is needed, so the working tree is untouched. These commands need no stage value and do not load a file. A rejection stops the run (no pull and retry). If the sandbox refuses `git push`, the Record gets the exact commands and the run stops; it resumes at E6 after the owner pushes. Record the push time in UTC for P9 (`date -u +%s%3N` for the log start time).

### E6. P5 and B4 poll (Requirement 23.8, 24.5)

```bash
find_execution() {  # $1 = pushed SHA. Every 30 s for up to 5 min.
  local sha="$1" n=0 id
  # >! The SHA is interpolated into a JMESPath query, so it must be 40 hex characters
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "POLL: bad SHA"; return 2; }
  while (( n < 10 )); do
    id="$(aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 10 "${AWS_ARGS[@]}" \
      --query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='${sha}'] | [0].pipelineExecutionId" --output text | head -n 1)"
    [[ "$id" =~ ^[0-9a-f-]{36}$ ]] && { echo "$id"; return 0; }
    n=$((n + 1)); sleep 30
  done
  echo "POLL: no execution for the SHA"; return 1
}
poll_execution() {  # $1 = execution ID, $2 = polls in this call (at most 14), every 60 s
  local id="$1" n=0 status
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "POLL: bad ID"; return 2; }
  while (( n < $2 )); do
    status="$(aws codepipeline get-pipeline-execution --pipeline-name "$PIPELINE_NAME" --pipeline-execution-id "$id" \
      "${AWS_ARGS[@]}" --query 'pipelineExecution.status' --output text)"
    case "$status" in Succeeded|Failed|Stopped|Superseded) echo "$id $status"; return 0 ;; esac
    n=$((n + 1)); sleep 60
  done
  echo "$id still ${status}"; return 1
}
```

`find_execution` also ends with `head -n 1`, for the same pagination line: with two lines in `id`, the 36-character match never succeeds.

Second poll: up to 30 minutes on `test`, 45 on `beta`, in calls of at most 14 polls (tool timeout 900 000 ms per call). On `Superseded`: read the newest execution's revision with `list-pipeline-executions`; if `git merge-base --is-ancestor <pushed SHA> <revision>` succeeds, follow that execution; otherwise stop and report.

### E7. P6 and B5 build and PostDeploy lines (Requirement 23.9, 24.6)

```bash
action_builds() {  # $1 = execution ID. Prints stage, action, status, and the build UUID only.
  aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$1" "${AWS_ARGS[@]}" \
    --query 'actionExecutionDetails[].[stageName,actionName,status]' --output text
}
build_lines() (  # $1 = execution ID, $2 = stage name (Build or PostDeploy)
  f="$(mktemp)"; trap 'rm -f -- "$f"' EXIT
  build_id="$(aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$1" "${AWS_ARGS[@]}" \
    --query "actionExecutionDetails[?stageName=='$2'] | [0].output.executionResult.externalExecutionId" --output text)"
  # >! The build ID starts with the project name, built from stage values: print only the UUID
  echo "$2 build ${build_id##*:}"
  aws codebuild batch-get-builds --ids "$build_id" "${AWS_ARGS[@]}" --query 'builds[0].phases[].[phaseType,phaseStatus]' --output text
  read -r group stream < <(aws codebuild batch-get-builds --ids "$build_id" "${AWS_ARGS[@]}" --query 'builds[0].logs.[groupName,streamName]' --output text)
  aws logs filter-log-events --log-group-name "$group" --log-stream-names "$stream" "${AWS_ARGS[@]}" \
    --query 'events[].message' --output json | jq -r '.[]' | tr -d '\r' > "$f"
  if [[ "$2" == Build ]]; then
    awk '/Processing function: .*read-function/ {on = 1; print; next}
         on && /Processing (function|layer):/ {on = 0}
         on && (/> eslint/ || /Test Suites:/ || /^Tests:/ || /failed/) {print}' "$f" | redact
  else
    grep -E '^\[04-consolidate-and-deploy\] INFO: Deployment complete|^\[05-verify-deployment\].*(Outcome:|T1\.1|passed|failed|warn)' "$f" | redact
  fi
)
```

`$2` is a fixed word (`Build` or `PostDeploy`), never a value. The raw log exists only in the trap-deleted file. Expected: the read-function `Test Suites:` and `Tests:` lines equal the local baseline with no `failed`; `Deployment complete`; `Outcome: passed` with its counts; a `T1.1` `WARN` is allowed (Requirement 22.1).

`build_lines` prints nothing for a build that fails before the read function is processed (for example in `PRE_BUILD`). For a failed build, `build_failure` reads the same log and prints the failing step. It uses only calls listed in E16 and sends everything through `redact`:

```bash
build_failure() (  # $1 = execution ID, $2 = stage name (Build or PostDeploy), $3 = line count (validated, 1 to 80; kept for the call shape, the section sizes below are fixed)
  f="$(mktemp)"; g="$(mktemp)"; trap 'rm -f -- "$f" "$g"' EXIT
  [[ "$2" == Build || "$2" == PostDeploy ]] || { echo "STAGE: not allowed"; exit 2; }
  n="${3:-30}"; [[ "$n" =~ ^[0-9]+$ ]] && (( n >= 1 && n <= 80 )) || { echo "LINES: bad count"; exit 2; }
  build_id="$(aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$1" "${AWS_ARGS[@]}" \
    --query "actionExecutionDetails[?stageName=='$2'] | [0].output.executionResult.externalExecutionId" --output text)"
  read -r group stream < <(aws codebuild batch-get-builds --ids "$build_id" "${AWS_ARGS[@]}" --query 'builds[0].logs.[groupName,streamName]' --output text)
  aws logs filter-log-events --log-group-name "$group" --log-stream-names "$stream" "${AWS_ARGS[@]}" \
    --query 'events[].message' --output json | jq -r '.[]' | tr -d '\r' > "$f"
  # Each event ends in a newline and jq adds one, so every line is followed by a blank line: drop blank lines for the sections
  grep -v '^[[:space:]]*$' "$f" > "$g"
  # >! The raw log exists only in the trap-deleted files; everything printed goes through redact
  {
    echo "total-lines $(grep -c '' "$f") non-blank-lines $(grep -c '' "$g")"
    # (b) last "Processing function:" or "Processing layer:" line (not the echoed `echo "..."` buildspec line) and the 60 lines after it
    pl="$(awk '/Processing (function|layer):/ && !/^[[:space:]]*echo / {l = NR} END {print l + 0}' "$g")"
    echo "last-processing-line ${pl} (non-blank numbering)"
    (( pl > 0 )) && awk -v a="$pl" -v b="$(( pl + 60 ))" 'NR >= a && NR <= b {print NR ": " $0}' "$g"
    # (c) 40 lines around the first error-like line, from the last Processing line on (the buildspec text echoed before the run is skipped).
    #     Excluded: lines that are only echoed buildspec command text, `npm warn` lines, and npm audit count lines of low or moderate advisories
    first="$(awk -v s="$(( pl > 0 ? pl : 1 ))" 'NR >= s && /npm ERR|ERR!|ERROR|error TS|Error:|FAIL|vulnerabilit|npm audit|exit status|Command did not exit successfully/ \
      && !/^[[:space:]]+(#|cd |done|npm audit --omit=dev)/ && !/^npm warn / && !/^(found )?[0-9]+ (low|moderate) severity vulnerabilities/ && !/^found 0 vulnerabilities/ \
      && !/^Run `npm audit` for details/ && !/^  npm audit fix/ {print NR; exit}' "$g")"
    echo "first-error-line ${first:-none}"
    if [[ -n "$first" ]]; then
      lo=$(( first > 10 ? first - 10 : 1 ))
      awk -v a="$lo" -v b="$(( lo + 39 ))" 'NR >= a && NR <= b {print NR ": " $0}' "$g"
    fi
  } | redact
)
```

It prints, in order: the total and non-blank line counts; the last real `Processing function:` or `Processing layer:` line and the 60 non-blank lines after it, each with its line number; and 40 lines around the first error-like line after that point. The `<line count>` argument is validated (1 to 80) but does not set the output size. Blank lines are dropped before numbering, because every log event ends in a newline and `jq` adds another. Echoed buildspec text, `npm warn` lines, and the audit count lines for low or moderate advisories are skipped, because they match the error pattern without being the error.

`redact` reads values from the environment inside Node, longest first, and also replaces non-public bucket names with their labels:

```bash
redact() {
  # >! Values come from the environment inside node, never from arguments
  BUCKET_LABELS="$(for i in "${!BUCKETS[@]}"; do [[ "${BUCKETS[$i]}" == 63klabs ]] || printf '%s=bucket-%d\n' "${BUCKETS[$i]}" $((i + 1)); done)" \
  node -e '
    const e = process.env;
    const stage = e.PREFIX && e.PROJECT_ID && e.STAGE_ID ? `${e.PREFIX}-${e.PROJECT_ID}-${e.STAGE_ID}` : "";
    const names = ["TEST_MCP_API_KEY", "BETA_MCP_API_KEY", "AGENT_TEST_EMAIL", "PIPELINE_ARN", "CLOUDFRONT_DIST_ARN",
      "MCP_ENDPOINT", "CLOUDFRONT_DOMAIN", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME"];
    const pairs = names.map(n => [e[n], "${" + n + "}"]);
    pairs.push([stage, "${PREFIX}-${PROJECT_ID}-${STAGE_ID}"], [e.ACCOUNT_ID, "<account-id>"]);
    (e.BUCKET_LABELS || "").split("\n").filter(Boolean).forEach(l => { const i = l.indexOf("="); pairs.push([l.slice(0, i), l.slice(i + 1)]); });
    const ordered = pairs.filter(([v]) => v).sort((a, b) => b[0].length - a[0].length);
    let text = require("fs").readFileSync(0, "utf8");
    for (const [v, n] of ordered) { text = text.split(v).join(n); }
    process.stdout.write(text.replace(/\b\d{12}\b/g, "<account-id>"));'
}
```

`stage_init` exports `ACCOUNT_ID` for `redact`. `BUCKETS` must be loaded (`buckets_load`) in the same command before `redact` is used, so bucket names are replaced by their labels.

### E8. P7 stack and IAM (Requirement 23.9)

```bash
iam_check() (
  f="$(mktemp)"; trap 'rm -f -- "$f"' EXIT
  aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" "${AWS_ARGS[@]}" --query 'Stacks[0].StackStatus' --output text
  role="${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole"
  path="$(aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" "${AWS_ARGS[@]}" \
    --query "Stacks[0].Parameters[?ParameterKey=='RolePath'].ParameterValue | [0]" --output text)"
  [[ "$path" == /* ]] || path=/
  role_arn="arn:aws:iam::${ACCOUNT_ID}:role${path}${role}"
  aws iam get-role-policy --role-name "$role" --policy-name ReadLambdaResourceAccessPolicies "${AWS_ARGS[@]}" \
    --query PolicyDocument --output json > "$f"
  jq -r 'def arr: if type == "array" then . else [.] end;
    [.Statement | arr | .[] | select(.Action | arr | any(startswith("s3:"))) | .Resource | arr | .[]] as $r
    | "wildcard-s3-resource=\($r | any(. == "*" or endswith(":::*") or endswith(":::*/*"))) s3-statements=\([.Statement | arr | .[] | select(.Action | arr | any(startswith("s3:")))] | length)"' "$f"
  for i in "${!BUCKETS[@]}"; do
    b="${BUCKETS[$i]}"; l="$(label_of "$i")"
    printf '%s GetObject=%s\n' "$l" "$(aws iam simulate-principal-policy --policy-source-arn "$role_arn" --action-names s3:GetObject \
      --resource-arns "arn:aws:s3:::${b}/probe-key" "${AWS_ARGS[@]}" --query 'EvaluationResults[0].EvalDecision' --output text)"
    printf '%s GetBucketTagging=%s\n' "$l" "$(aws iam simulate-principal-policy --policy-source-arn "$role_arn" --action-names s3:GetBucketTagging \
      --resource-arns "arn:aws:s3:::${b}" "${AWS_ARGS[@]}" --query 'EvaluationResults[0].EvalDecision' --output text)"
  done
  probe="atlantis-mcp-unconfigured-probe-$(date +%s)"
  for a in s3:GetObject s3:GetBucketTagging; do
    res="arn:aws:s3:::${probe}"; [[ "$a" == s3:GetObject ]] && res="${res}/probe-key"
    printf 'invented-bucket %s=%s\n' "$a" "$(aws iam simulate-principal-policy --policy-source-arn "$role_arn" --action-names "$a" \
      --resource-arns "$res" "${AWS_ARGS[@]}" --query 'EvaluationResults[0].EvalDecision' --output text)"
  done
)
```

Expected: `UPDATE_COMPLETE`; `wildcard-s3-resource=false s3-statements=2`; `allowed` for each configured bucket; `implicitDeny` for the invented bucket. The role name is never printed; it is written in the Record as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`.

### E9. P8 live MCP, unkeyed (Requirement 23.9, 19.6, 19.7)

```bash
mcp_call() (  # $1 = server/discover | list_templates | list_starters | list_agent_assets. Prints status and counts.
  f="$(mktemp)"; trap 'rm -f -- "$f" "$f.json"' EXIT
  case "$1" in
    server/discover) body='{"jsonrpc":"2.0","id":1,"method":"server/discover"}' ;;
    list_templates|list_starters|list_agent_assets)
      body="$(jq -cn --arg n "$1" '{jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: $n, arguments: {}}}')" ;;
    *) echo "MCP: not allowed"; exit 2 ;;
  esac
  # >! No API key header. The URL reaches curl through a config on a pipe, not an argument
  code="$(curl -s -o "$f" -w '%{http_code}' --max-time 30 -X POST -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' --data "$body" \
    --config <(printf 'url = "%s"\n' "$MCP_ENDPOINT") 2>/dev/null)"; rc=$?
  # An event-stream answer carries the JSON on "data: " lines
  if [[ "$(head -c 1 "$f")" != "{" ]]; then
    sed -n 's/^data: //p' "$f" > "$f.json"
    [[ -s "$f.json" ]] && mv -- "$f.json" "$f"
  fi
  if [[ "$1" == server/discover ]]; then echo "$1 status=${code} curl-exit=${rc}"; exit 0; fi
  summary="$(jq -r 'if .error then "rpc-error code=\(.error.code)"
    else ((.result.content[0].text // "{}") | fromjson? // {}) as $d
      | "items=\(($d.templates // $d.starters // $d.assets // []) | length) errors=\(($d.errors // []) | length) partialData=\($d.partialData // false) isError=\(.result.isError // false)"
    end' "$f" 2>/dev/null || echo unparsed)"
  echo "$1 status=${code} curl-exit=${rc} ${summary}"
)
```

Before the first call, the agent confirms the JSON path against `RF/utils/mcp-protocol.js` (`successResponse`) and adjusts the `jq` path if needed, recording the change. P8 sends exactly `server/discover` and the three lists (4 requests). If a list returns 401, 403, or a tier error, P8 records that, sends no further list, and relies on `T1.1` and P9 (Requirement 23.9). No request carries a key header. The response body may contain bucket names in `errors[].source`; only counts are printed.

### E10. P9 Read function log (Requirement 23.9, 22.3)

```bash
logs_check() (  # $1 = start time in ms (push time). Counts and redacted samples only.
  f="$(mktemp)"; trap 'rm -f -- "$f"' EXIT
  [[ "$1" =~ ^[0-9]{13}$ ]] || { echo "LOGS: bad start time"; exit 2; }
  group="$(aws cloudformation describe-stack-resource --stack-name "$APPLICATION_STACK_NAME" --logical-resource-id ReadLambdaLogGroup \
    "${AWS_ARGS[@]}" --query StackResourceDetail.PhysicalResourceId --output text)"
  for pat in '"does not have atlantis-mcp:Allow=true tag"' '"Bucket access tag check denied"' '"Extending cache expires"' \
             '"AccessDenied"' '"Task timed out"' '"Runtime.Unhandled"' '"Runtime.ImportModuleError"'; do
    aws logs filter-log-events --log-group-name "$group" --start-time "$1" --filter-pattern "$pat" "${AWS_ARGS[@]}" \
      --query 'events[].message' --output json | jq -r '.[]' > "$f"
    echo "pattern ${pat} count $(grep -c '' "$f")"
    grep -oE 'Bucket [^ ]+ does not have atlantis-mcp:Allow=true tag|Bucket access tag check denied [^ ]+ \(reason: [^)]+\)|"operation":"[A-Za-z0-9]+"[^}]*"errorCode":"[A-Za-z0-9.-]+"' "$f" |
      redact | sort | uniq -c | head -20
  done
)
```

Expected while a bucket is untagged: the deny line for each untagged bucket with the reason from the E3 table; the DAO warning; cache-data's `Extending cache expires` lines (Requirement 22.1). Failures: any `"operation":"ListObjectsV2"`, `"ListObjectVersions"`, or `"GetObject"` with `"errorCode":"AccessDenied"`; `access-denied` for a same-account bucket; a deny line for a bucket P1 showed as `allow-true=true`; any `Task timed out` or `Runtime.` line (Requirement 22.3). `GetBucketTagging` failures log `errorCode` as the Reason code, so the `"AccessDenied"` pattern matches only the other operations. The matching strings are taken from the code (component 1.6) and from the logged object keys; if the deployed log format differs, the agent adjusts the patterns and records why.

### E11. Beta extras (Requirement 24.6)

```bash
beta_extras() {  # $1 = push time, UTC, YYYY-MM-DDTHH:MM:SS
  [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$ ]] || { echo "BETA: bad time"; return 2; }
  # JMESPath cannot order strings, so the time filter runs in awk (ISO strings compare lexically)
  aws cloudformation describe-stack-events --stack-name "$APPLICATION_STACK_NAME" "${AWS_ARGS[@]}" --max-items 200 \
    --query 'StackEvents[].[Timestamp,ResourceStatus]' --output text |
    awk -v t="$1" '$1 >= t && $2 ~ /^UPDATE_ROLLBACK/ {n++} END {print "rollback-events=" n + 0}'
  alarm="$(aws cloudformation describe-stack-resource --stack-name "$APPLICATION_STACK_NAME" --logical-resource-id ReadLambdaErrorsAlarm \
    "${AWS_ARGS[@]}" --query StackResourceDetail.PhysicalResourceId --output text)"
  aws cloudwatch describe-alarms --alarm-names "$alarm" "${AWS_ARGS[@]}" --query 'MetricAlarms[0].StateValue' --output text
}
```

`$1` is the push time from `date -u +%Y-%m-%dT%H:%M:%S`. Expected: `rollback-events=0` and a state other than `ALARM`.

### E12. Phase R (Requirement 25)

Starts only when the owner reports which stage's buckets were tagged, whether the `63klabs` grant was added, and the times. For each reported stage, with that stage's prefix and `stage_init`:

- **R1.** `buckets_load` and `tag_state` per bucket: every bucket `allow-true=true`; `63klabs` (if configured) `isPublic-present=true`. A missing tag or lost `isPublic`: report and stop.
- **R2.** Wait until now is at least the tagging time plus 60 s (`test`) or 300 s (`beta`).
- **R3.** `logs_check <tagging time + TTL in ms>`: no deny line and no DAO warning for a tagged bucket. A bucket in another account other than `63klabs` with `access-denied`: report that its bucket policy needs the grant.
- **R4.** `mcp_call list_templates`, `list_starters`, `list_agent_assets`: each `items` above 0, `errors=0`, `partialData=false`. A list with `items=0` and no deny line in R3: wait one Service cache lifetime (60 s on `test`; 3600 s on `beta`, spread over tool calls of at most 25 minutes each with `sleep`), then retry that list once. At most 6 requests per re-check. Still empty: report to the owner.
- Nothing is pushed or changed (Requirement 25.6).

### E13. R5 `63klabs` tag-read grant (Requirement 26)

After the owner reports the grant, on each stage where `63klabs` is configured (otherwise record "not applicable"):

```bash
policy_r5() (  # $1 = baseline statement count, $2 = baseline object-read count, $3 = baseline IsPublic. Booleans only.
  f="$(mktemp)"; trap 'rm -f -- "$f" "$f.now"' EXIT
  [[ "$1" =~ ^[0-9]+$ && "$2" =~ ^[0-9]+$ && "$3" =~ ^(True|False|true|false)$ ]] || { echo "R5: bad baseline"; exit 2; }
  aws s3api get-bucket-policy --bucket 63klabs "${AWS_ARGS[@]}" --query Policy --output text > "$f" 2>/dev/null ||
    { echo "R5 policy: not readable from this stage"; exit 0; }
  jq -r --argjson c "$1" --argjson o "$2" "${POLICY_JQ_DEFS}"'
    def isgrant: .Effect == "Allow" and ((.Action | arr) == ["s3:GetBucketTagging"]) and ((.Resource | arr) == ["arn:aws:s3:::63klabs"]);
    stmts as $s | [$s[] | objread] as $or | [$s[] | select(isgrant)] as $g
    | "count-ok=\(($s | length) == ($c + $o)) object-read-count-ok=\(($or | length) == $o) mirrored=\([$or[] | . as $x | any($g[]; .Principal == $x.Principal and .Condition == $x.Condition)] | all)"' "$f"
  if [[ -f "${BASELINE_DIR}/63klabs-object-read.${STAGE}.sha256" ]]; then
    jq -cS "${POLICY_JQ_DEFS}"' stmts | .[] | objread' "$f" | while IFS= read -r s; do printf '%s' "$s" | sha256sum | cut -d' ' -f1; done | sort > "$f.now"
    missing="$(sort "${BASELINE_DIR}/63klabs-object-read.${STAGE}.sha256" | comm -23 - "$f.now" | grep -c .)"
    printf 'baseline-statements-unchanged=%s\n' "$([[ "$missing" == 0 ]] && echo true || echo false)"
  else echo "baseline-statements-unchanged=not-checked (no baseline hashes)"; fi
  now_public="$(aws s3api get-bucket-policy-status --bucket 63klabs "${AWS_ARGS[@]}" --query PolicyStatus.IsPublic --output text 2>/dev/null)"
  printf 'is-public-unchanged=%s\n' "$([[ "${now_public,,}" == "${3,,}" ]] && echo true || echo false)"
)
```

Pass for step 1 (Requirement 26.2): `count-ok=true object-read-count-ok=true mirrored=true baseline-statements-unchanged=true is-public-unchanged=true`. Then:

- **Identity side.** `simulate-principal-policy` for the Read role, `s3:GetBucketTagging`, `arn:aws:s3:::63klabs`: `allowed`. The Record says this proves only the role's own policy.
- **From the stage.** After the grant time plus the Tag TTL: `logs_check` shows no new `access-denied` for `63klabs`, and the R4 calls return items (reusing R4; no extra requests).
- **Case analysis.** Same account (P1 `owner: same account`): the stage check proves the identity policy, and step 1 is the only check of the grant. Other account: the stage check proves the grant. Not configured: not applicable.
- A failed step 1, `access-denied` after the wait, or a baseline with `object-read=0`: report to the owner and stop. The agent never changes the policy (Requirement 26.6).
- After R5 completes on both stages, delete `BASELINE_DIR`.

### E14. Spin-off submission (Requirement 18)

Runs after the drafts are committed. No stage file is loaded; `gh` uses its own login.

```bash
gh auth status >/dev/null 2>&1 || { echo "GH: not available"; }   # stop submitting, hand to the owner

draft_title() {  # $1 = draft ID (S1, S3, S4, S5). Prints the title line's text.
  awk -v id="$1" '$0 == "## Draft " id {on = 1; next} on && /^## Draft / {exit} on && /^\*\*Title\*\*: / {sub(/^\*\*Title\*\*: /, ""); print; exit}' \
    .kiro/specs/0-0-8-check-bucket-access-tag/ISSUE-DRAFTS.md
}
draft_body() {  # $1 = draft ID, $2 = output file. Copies the body between the ````markdown fence and its closing fence.
  awk -v id="$1" '$0 == "## Draft " id {on = 1; next} on && /^## Draft / {exit}
    on && !inb && /^````markdown$/ {inb = 1; next} on && inb && /^````$/ {exit} inb {print}' \
    .kiro/specs/0-0-8-check-bucket-access-tag/ISSUE-DRAFTS.md > "$2"
}
submit_draft() (  # $1 = draft ID
  b="$(mktemp)"; trap 'rm -f -- "$b"' EXIT
  title="$(draft_title "$1")"
  # >! Titles with a newline, a backtick, or $( never reach a gh command
  [[ -n "$title" && "$title" != *$'\n'* && "$title" != *'`'* && "$title" != *'$('* ]] || { echo "$1 TITLE REFUSED"; exit 2; }
  existing="$(gh issue list -R 63Klabs/atlantis-mcp --state all --search "${title} in:title" --json title,url --limit 50 |
    jq -r --arg t "$title" '[.[] | select(.title == $t) | .url] | first // empty')"
  [[ -n "$existing" ]] && { echo "$1 EXISTS ${existing}"; exit 0; }
  draft_body "$1" "$b"; [[ -s "$b" ]] || { echo "$1 EMPTY BODY"; exit 2; }
  # >! The title is one quoted argument; its $ and quotes are not interpreted
  gh issue create -R 63Klabs/atlantis-mcp --title "$title" --body-file "$b"
)
```

Before each `submit_draft`, check the status table at the top of `ISSUE-DRAFTS.md`: a draft with a URL is skipped. After each create or `EXISTS`, write the URL into the table right away (Requirement 18.4). Then E2 (scan and commit), `git push origin dev` only (Requirement 18.5). On `GH: not available` or a sandbox refusal, the Record lists the exact `submit_draft` steps as an owner task (Requirement 18.1).

### E15. Limits and stop conditions (Requirements 22, 27, 29.2)

| Situation | Action |
|-----------|--------|
| Outcome in the Requirement 22.1 table | Expected. Record which case. No corrective push |
| Failure in Requirement 22.3 caused by this change | Read the failing lines, fix on `dev`, run the local gate, E2, push through `test` (and `beta` if it failed there). At most 3 Corrective pushes across both stages |
| Flake | One empty-commit re-run (`git commit --allow-empty` through E2), counted toward the cap |
| Cap reached | Stop; leave `test` and `beta` where they are; report execution IDs, filtered lines, and what was tried |
| Failure in another spec's code or a platform stack | Report; do not fix |
| Pipeline busy 30 minutes, ride-along commit, push rejected, execution `Superseded` without the SHA, not finished in time | Stop and report |
| Sandbox refuses `git push` or `gh` | Record the exact commands as an owner task and stop that part |
| A step would need an AWS write, a tag or policy change, a key, or Cognito | Stop and report |
| Jest process count grows during a run | Kill only this run's Jest processes (`pkill -f "jest.*read-function"`), record, stop |

A stop ends the run with a report naming the step, the evidence, and the decision the owner must make (Requirement 29.3).

### E16. Allowed calls (Requirement 19)

Only these, each with `"${AWS_ARGS[@]}"` and a `--query`: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resource` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack; `cloudwatch describe-alarms` on `beta`; `s3api get-bucket-tagging`, `head-bucket --expected-bucket-owner`; `s3api get-bucket-policy`, `get-bucket-policy-status` on `63klabs` only; `iam get-role-policy`, `simulate-principal-policy`. HTTPS to `https://${CLOUDFRONT_DOMAIN}` and unkeyed MCP requests to `MCP_ENDPOINT` (at most 6 per pipeline run and per re-check). `gh auth status`, `gh issue list`, `gh issue create -R 63Klabs/atlantis-mcp`. Git pushes to `origin` for `dev`, `test`, and `beta` only.

## Requirements traceability

| Requirement | Design | Verified by |
|-------------|--------|-------------|
| 1 One implementation | 1, 2 | U16, D5, M1, review of exports |
| 2 Allow enforcement | 1.3, 1.4 | U1 to U9, U14, PR1, D3 |
| 3 Tag cache | 1.4 | U6, U7, U8, U10 to U13, U16, D5 |
| 4 Logging and errors | 1.6 | U3 to U9, U15, D3; E10 |
| 5 Priority order | 1.3, 1.7 | O1 to O9, PR2, PR3, D1, D2, D4 |
| 6 Comments | 2.1 | grep in 2.1, review |
| 7 Parameter and condition | 3.1, 3.2 | A1, A2 |
| 8 Scoped statements | 3.3 | A3 to A7, M3, M4; E8 |
| 9 S3Common tests | 4.1, 4.2, 4.3 | the tests themselves |
| 10 Existing tests | 4.4 | local gate; Record list |
| 11 Properties and architecture test | 4.2, 4.6 | M1 to M4 |
| 12 Real cache-data | 4.7 | BR1 to BR3; Record |
| 13 Local gate | Testing Strategy | Record baseline and mutations |
| 14 Documentation | 5 | Markdown check in 5.3; review |
| 15 Known limits | 5.1 | review against Record C17, C20 |
| 16 Changelog | 6 | version lookup; review |
| 17, 18 Spin-offs | 7, E14 | E2 scan; Record URLs |
| 19, 20, 21 Authority, stage files, scan | E0 to E2, E16 | `stage_init` guard; scan output |
| 22 Expected results | E3 table, E10 | Record |
| 23 Phase T | E3 to E10 | Record |
| 24 Phase B | E3 to E11 | Record |
| 25 Phase R | E12 | Record |
| 26 R5 | E13 | Record |
| 27 On failure | E15 | Record push count |
| 28 Record | 8 | E2 scan |
| 29 Owner tasks | 8, E15 | Record checklist |
| 30 Scope | Overview, E16 | `git diff --stat` review before each commit |
| SEC-BASELINE-1, 2 | 2, 4.3 | D3 |
