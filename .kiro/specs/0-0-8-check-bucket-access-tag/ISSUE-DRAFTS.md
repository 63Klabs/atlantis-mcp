# Issue drafts for the bucket access tag spec

> **Status**: **Not filed.** Each draft below is filed once as an issue in `63Klabs/atlantis-mcp`. After a draft is filed, its URL replaces `not filed` in this table, and the draft is not filed again.
>
> | Draft | Title | Filed as |
> |-------|-------|----------|
> | S1 | CacheTTL template parameters and settings.cache.ttl have no effect on cache lifetimes | https://github.com/63Klabs/atlantis-mcp/issues/23 |
> | S3 | Read role has no cache bucket access when both cache-data names are set | https://github.com/63Klabs/atlantis-mcp/issues/24 |
> | S4 | validateSettings empty-bucket warning does not fire when the bucket setting is unset or empty | https://github.com/63Klabs/atlantis-mcp/issues/25 |
> | S5 | Brown-out results are dropped or held stale by the cache-data error path | https://github.com/63Klabs/atlantis-mcp/issues/26 |
>
> **Source**: the planning of the spec `0-0-8-check-bucket-access-tag` and the Requirement 12 test of that spec.
> **Handling note**: this repository is public. The drafts describe behavior at the level of public file names and code paths. They contain no account IDs, stack names, endpoints, other deployment values, or deployed resource names, and no steps to exploit anything. Spec files are not linked.

## Summary of drafts

| Draft | Repository | Action | Title | Label |
|-------|------------|--------|-------|-------|
| S1 | `63Klabs/atlantis-mcp` | New issue | CacheTTL template parameters and settings.cache.ttl have no effect on cache lifetimes | none |
| S3 | `63Klabs/atlantis-mcp` | New issue | Read role has no cache bucket access when both cache-data names are set | none |
| S4 | `63Klabs/atlantis-mcp` | New issue | validateSettings empty-bucket warning does not fire when the bucket setting is unset or empty | none |
| S5 | `63Klabs/atlantis-mcp` | New issue | Brown-out results are dropped or held stale by the cache-data error path | none |

Suggested order: S1, S3, S4, S5. S2 does not exist in this spec. The numbering follows the planning document.

---

## Draft S1

**Repository**: 63Klabs/atlantis-mcp
**Title**: CacheTTL template parameters and settings.cache.ttl have no effect on cache lifetimes

````markdown
## Summary

The ten `CacheTTL*` parameters of `application-infrastructure/template.yml` look like they set cache lifetimes, but changing them changes nothing in the Read function.

- The template passes each parameter to the Read function as a `CACHE_TTL_*` environment variable (for example `CACHE_TTL_TEMPLATE_LIST`).
- `config/settings.js` builds `settings.cache.ttl` from `parseTTL('TTL_...')` calls. It reads `TTL_TEMPLATE_LIST` and the other `TTL_*` names, not the `CACHE_TTL_*` names the template sets. The template never sets a `TTL_*` variable, so every value in `settings.cache.ttl` is its code default.
- No code under `src/lambda` reads `settings.cache.ttl` apart from a configuration unit test that checks two defaults.
- The lifetimes that apply come from the cache profiles in `config/connections.js`. Each profile sets `defaultExpirationInSeconds` to a fixed value for production and a fixed value for other stages.

So an operator who sets a `CacheTTL*` parameter gets a stack update and no change in behavior.

## Expected behavior

The parameters either set the lifetimes they describe, or they are not offered.

## Possible fix

Either of these:

1. **Wire them.** Use one variable name on both sides, and have the cache profiles in `config/connections.js` read `settings.cache.ttl` for the matching profile.
2. **Remove them.** Delete the ten parameters, their parameter-group entries, the ten `CACHE_TTL_*` variables, and `settings.cache.ttl`. Document that lifetimes are fixed per profile.

## Open points for planning

- Wiring changes lifetimes on existing stacks. The parameter defaults do not match the fixed profile values. For example, `CacheTTLFullTemplateContent` defaults to 3600 seconds and the production profile for full template content is 24 hours. A stack that never set the parameter would get shorter lifetimes, and more requests to S3, unless the defaults are changed to the profile values first.
- Whether non-production stages keep their short fixed lifetime or follow the parameter.
- Removal is a template parameter removal. Parameter files that still pass a removed parameter fail to deploy, so removal is a breaking change for those files.
````

---

## Draft S3

**Repository**: 63Klabs/atlantis-mcp
**Title**: Read role has no cache bucket access when both cache-data names are set

````markdown
## Summary

The Read function's cache storage comes from two template parameters, `CacheDataDynamoDbTableName` and `CacheDataS3BucketName`. When either is blank, the function uses the value exported by the cache-data storage stack, and the role gets that stack's managed policy. When both are set, the condition `HasCacheDataStorageStack` is false and the managed policy is not attached.

In that case, as far as `application-infrastructure/template.yml` shows:

- The role has the statement `DynamoDBReadOnlyAccess` for the named table. It allows read actions only.
- No statement names the cache bucket.
- No statement lets the role write to the cache table.

cache-data writes cache entries to the table and large entries to the bucket, so a stack deployed with both names set has no explicit permission for either.

Before v0.0.8 the cache bucket was readable in this case only because the Read role's S3 read statement covered every bucket. It was never writable. Version v0.0.8 scopes the S3 read statements to the configured template buckets, so the cache bucket is no longer readable either.

## Expected behavior

When both names are set, the role has the cache access cache-data needs on exactly that table and that bucket, as it has when the exported policy is attached.

## Possible fix

Add statements for the named cache table and bucket, with the actions the exported managed policy grants, under a condition that is true when both names are set. Scope them to the two resources.

## Open points for planning

- Which actions to grant. The exported policy lives in the cache-data storage stack, which this repository does not own, so the list has to be taken from there or from cache-data's documentation.
- Whether it is acceptable instead to document that a stack with both names set must add its own policy through `ReadLambdaExecRoleIncludeManagedPolicyArns`.
- A test that fails when the two-names case has no cache grant, alongside the existing architecture tests of the Read role.
````

---

## Draft S4

**Repository**: 63Klabs/atlantis-mcp
**Title**: validateSettings empty-bucket warning does not fire when the bucket setting is unset or empty

````markdown
## Summary

`validateSettings` in `config/settings.js` warns when `settings.s3.buckets` is empty ("ATLANTIS_S3_BUCKETS not configured - template discovery will be limited"). That warning does not fire when the setting is unset or empty.

`settings.s3.buckets` is built by `parseCommaSeparated('ATLANTIS_S3_BUCKETS', ['63klabs'])`. When the variable is unset or blank, that function returns the default `['63klabs']`, so the array has one entry and the length check is false. The warning can fire only for a value that contains nothing but commas and spaces, because the parser then drops every item and returns an empty array.

The result is that an operator who leaves `AtlantisS3Buckets` blank gets the `63klabs` bucket with no log line saying so, while the message describes a situation that cannot arise from a blank value.

## Expected behavior

A deployment that uses the fallback bucket says so once at startup, or the dead check is removed.

## Possible fix

Either:

1. Log a warning (or an info line) when the fallback is used, by checking the raw variable before the default is applied.
2. Remove the empty-array warning, and keep the one for the GitHub organizations if it is still wanted.

## Open points for planning

- Whether using the fallback bucket deserves a warning or only an info line, because it is the documented default.
- The same pattern may apply to `ATLANTIS_GITHUB_USER_ORGS`, whose parser also has a non-empty default.
````

---

## Draft S5

**Repository**: 63Klabs/atlantis-mcp
**Title**: Brown-out results are dropped or held stale by the cache-data error path

````markdown
## Summary

When some configured buckets are skipped (a bucket without the access tag, or a tag read that fails), the Read function's list operations collect an `errors` entry for each skipped bucket and set `partialData: true`. `services/templates.js` then returns `ApiRequest.error({ body: list })` when `errors` is present. `@63klabs/cache-data` treats that return value as a failed fetch. A test that runs `Services.Templates.list` through the real cache-data (only its DynamoDB and S3 storage and the S3 client are replaced) shows what the caller gets:

| Case | What the caller received | What the cache stored |
|------|--------------------------|-----------------------|
| One allowed bucket, one denied bucket, no previous entry | `null`. The allowed bucket's items are not returned, and `partialData: true` is not returned | An entry with status 500 and a `null` body, expiring after the lifetime of the list cache profile (3600 seconds as configured in the test) |
| All buckets denied, no previous entry | `null` | The same status 500 entry with a `null` body |
| Both buckets allowed on the first call, so an entry exists. After its lifetime, one bucket loses its access tag, and the list is requested again | The previous cached result, unchanged, including the content of the bucket that lost its tag, with `partialData: false` | The same body, with its expiry moved to the time of the failed refresh plus 3600 seconds |

A further observation from the first case: after the denied bucket was tagged again, the list kept returning `null` until the stored 500 entry expired, because the entry is served without a new fetch.

Two effects follow:

1. A partial result is never returned. The tagged buckets' items are dropped, and the failure is cached for the full profile lifetime.
2. A failed refresh extends the previous entry. The failed refresh keeps the old content and moves its expiry forward by another lifetime, so content from a bucket that is no longer allowed stays in the cached result.

The test is `application-infrastructure/src/lambda/read-function/tests/unit/services/templates-brown-out-cache-data.test.js`. It asserts what the code does today and does not change the service or cache-data.

Only the templates list operation was exercised.

## Expected behavior

When at least one bucket succeeded, the caller gets the successful buckets' items with `partialData: true` and the `errors` list. A partial result is cached for a short time. A result that excludes a skipped bucket does not extend an older result that included it.

## Possible fix

In the service, return success with `partialData` when at least one bucket succeeded, with a short lifetime for partial results. Return the error only when every bucket failed. Whether the fix belongs in the service, in the cache profile, or in cache-data's handling of an error return with a body is open.

## Open points for planning

- Whether an all-denied result should be cached at all, and for how long. Caching it for the full lifetime means a bucket tagged after the first request stays hidden until the entry expires.
- Whether `ApiRequest.error` with a body should keep meaning "failed fetch" in cache-data, which would make this a documentation point for cache-data and not a change there.
- The brown-out flow is meant to keep a stage usable while some buckets are unavailable. This behavior makes a partly tagged stage return nothing or an older result instead.
````
