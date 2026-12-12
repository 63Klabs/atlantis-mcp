# Requirements Document

## Introduction

**The Read function serves templates, starters, and agent assets only from configured buckets that carry `atlantis-mcp:Allow=true`, its S3 read permissions cover only those buckets, and the documentation states what the code does.** Today `checkBucketAccess` is a stub that returns `true`, in three copies (`models/s3-templates.js`, `models/s3-starters.js`, `models/s3-common.js`), and the Read role's `S3ReadOnlyAccess` statement covers `arn:aws:s3:::*` and `arn:aws:s3:::*/*`. The only control is the bucket list in `AtlantisS3Buckets` (or the code default `63klabs`), which the services already enforce against caller input. Operators are affected: removing the tag has no effect, and the docs and `// >!` comments promise a control that does not exist. API callers are not affected, because they cannot pick an unconfigured bucket.

This feature replaces the three copies with one enforcing implementation in `models/s3-common.js`. That implementation reads the bucket tag set with `GetBucketTagging`, caches it per container, fails closed on every error, and uses the same cached tags to order discovered namespaces by `atlantis-mcp:IndexPriority` (order only, no filtering). The feature also scopes the Read role's S3 statements to the configured bucket ARNs, corrects every document and comment, and documents two known limits of the cache-data error path. Agents implement the change, deploy it to `test` and then `beta`, verify it there, and re-check after the owner tags the buckets and grants the tag read on `63klabs`. Agents never push or merge `main`.

See [ISSUE.md](ISSUE.md) for the problem report (background only) and [PLAN.md](PLAN.md) for the evidence, the review, and the locked decisions D1 to D20 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ. Claim IDs (C1 to C23) refer to PLAN.md Section 2. Phase and step IDs (P1 to P9, B1 to B8, R1 to R5) are the ones in PLAN.md Section 6.6. Spin-off IDs (S1, S3, S4, S5) and improvement IDs (I1 to I10) are the ones in PLAN.md Section 7.

### Guiding constraints

1. **Enforce now, fail closed, no switch** (D5, D6). `test` and `beta` are expected to lose content from untagged buckets until the owner tags them. That outcome is planned and is not a failure.
2. **One implementation.** The access check and namespace discovery live only in `models/s3-common.js`, and all three DAOs call them through the exported `S3Common` object so tests can spy on them.
3. **Least privilege from the same parameter.** The Read role's S3 permissions come from `AtlantisS3Buckets`, the same parameter the code reads, so the code and the policy cannot disagree. The empty-list fallback is pinned to the code default by a test (D4, D8).
4. **Documented limits, no cache-data fix.** The two cache-path limits are documented in v0.0.8 and the fix is spin-off S5 (D9, D14).
5. **Unattended on `dev`, `test`, and `beta` only** (D1). Read-only AWS. No tag or bucket policy writes. Stage-file values never leave the shell (D3, D17).
6. **Existing conventions.** Workspace test rules (Jest; the Jest binary called directly under `timeout`; no test runs `npm test`; bounded `numRuns`; spies and environment restored in `afterEach`), `// >!` and `# >!` security comments, the test-harness steering for private methods, the naming conventions, the Markdown documentation standard, and the application changelog convention.

### Decisions carried forward from PLAN.md

| # | Decision (PLAN.md Section 9) | Requirements |
|---|------------------------------|--------------|
| D1 | Autonomous execution: commit on `dev`, push `dev`, fast-forward and push `test`, then `beta`, each after the previous gate; read-only AWS on both stages; no tag or bucket policy writes; never `main`; no force push or history rewrite; at most 3 corrective pushes across both stages | 19, 23, 24, 25, 27 |
| D2 | Stage files `.env-test` and `.env-beta`, both git-ignored, with the shared names and one key each | 20 |
| D3 | Each command loads one stage file inside the same command; values never printed, logged, committed, or written; pre-commit scan once per file; no key on a command line | 20, 21 |
| D4 | Read role S3 permissions scoped to configured bucket ARNs; buckets, tags, and policies are not owned by this repository; no Atlantis platform template edited | 8, 30 |
| D5 | Q1: enforce now, fail closed, no mode parameter; untagged buckets lose access on `test` and `beta` until tagged | 2, 22, 23, 24 |
| D6 | Q2: fail closed on every error; `NoSuchTagSet` and `AccessDenied` cached as denied; transient errors deny for that request only | 2, 3 |
| D7 | Q3: per-container in-memory tag cache, 300 s when `IS_PRODUCTION` and 60 s otherwise; no new parameter | 3 |
| D8 | Q4: `HasAtlantisS3Buckets` condition with a `63klabs` fallback, pinned to the `settings.js` default by an architecture test | 7, 8, 11 |
| D9 | Q5: verify the brown-out path with real cache-data; fix in spin-off S5 if C17 or C20 is confirmed (D18) | 12, 15, 17 |
| D10 | Q6: `IndexPriority` orders namespaces only; no filtering; handed-off cases adapted | 5, 9 |
| D11 | Q7: read-only S3 and IAM calls on both stages; records hold only booleans, counts, and decision strings | 19, 23, 26 |
| D12 | Q8: spin-offs S1, S3, S4, and S5 (if C17 or C20 is confirmed, D18) as separate issues, drafted during execution | 17 |
| D13 | Cognito allowed on the `test` pool only under strict rules; this spec makes no Cognito call | 19 |
| D14 | Q9: cache-data fix stays a spin-off; two known limits documented in named files and the changelog | 15, 16 |
| D15 | Q10: the agent submits the spin-off issues with `gh issue create`, with duplicate checks and URL recording | 18 |
| D16 | Q11: the owner grants `s3:GetBucketTagging` on `63klabs` before release; the agent re-checks read-only (R5) | 23, 26, 29 |
| D17 | Clean stage environment: every stage command unsets the fourteen stage variable names, then loads one file; the list is re-checked at the start of each phase | 20 |
| D18 | Q12: S5 is filed if the Requirement 12 test confirms C17 or C20, and covers only what it confirmed; each limit links S5 only if its own behavior was confirmed | 12, 15, 16, 17 |
| D19 | Q13: at most 6 unkeyed MCP requests per Phase R re-check (3 R4 calls plus at most one retry of each) | 19, 25 |
| D20 | Q14: the DAO deny warning is logged on every skip (once per request that reaches an untagged bucket); the Reason code once per Tag cache fill | 4, 22 |

### Differences from PLAN.md found in the code

Re-checked read-only against the working tree on `dev` at `3e93dfe` on 2026-12-11. The PLAN.md ordered-reply counts in C8 match the files (`mockResolvedValueOnce` and `mockRejectedValueOnce` occurrences): `s3-starters-dao.test.js` 32, `s3-templates-dao.test.js` 22, `s3-templates-or-condition.test.js` 18, `model-namespace.test.js` 16, `tests/integration/s3-modules-nested.test.js` 13, `s3-templates-nested.test.js` 8, `s3-agent-assets-dao.test.js` 8, `model-namespace-filtering.property.test.js` 8, `s3-agent-assets-namespace-scope.property.test.js` 5, and one each in `s3-agent-assets-list-item.property.test.js` and `s3-agent-assets-detail.property.test.js` (PLAN's "single-reply agent-asset property tests"). `tests/integration/s3-integration.test.js` is deleted, as C7 says. The following were not in C7 or C8:

- **Dispatcher-style S3 mocks also break.** Seven DAO test files answer `AWS.s3.client.send` with a `mockImplementation` that dispatches on `command.input`, not with ordered replies. A `GetBucketTaggingCommand` (input `{ Bucket }` only) gets a reply with no `TagSet` (denied as `tag-missing`) or makes the dispatcher throw on `Prefix.split` (denied as a transient error). Files: `tests/unit/models/s3-templates-list-brown-out.test.js`, `s3-templates-list-namespaces.test.js`, `s3-starters-sidecar-name.test.js`, `s3-agent-assets-dedup.property.test.js`, `s3-agent-assets-ordering.property.test.js`, `s3-agent-assets-sha256.property.test.js`, and `s3-agent-assets-direct-listing.property.test.js`. Requirement 10 covers them with the same spy.
- **More tests use the private copies.** Besides `s3-templates-dao.test.js:343-353` (`11.5.4 - checkBucketAccess()`), the same file's `11.5.5 - getIndexedNamespaces()` block (`:356-390`, three tests) calls `S3Templates.getIndexedNamespaces`. `s3-common.test.js` has equivalence tests against `S3Templates` and `S3Starters` for both `checkBucketAccess` (`:67-86`) and `getIndexedNamespaces` (`:135-170`). All of them call exports that PLAN Section 4.2 removes. Requirement 10.3 covers them.
- **Not affected.** `s3-agent-assets-brownout.property.test.js` replaces `models/s3-common` with a `jest.mock` factory (`:87-90`), so it makes no tag call. `s3-agent-assets-key.property.test.js` and `s3-starters-property.test.js` call only pure functions. `tests/property/s3-templates-nested-metadata.property.test.js` has no `send` mock. The service tests mock `models` as a whole.
- **Log phrase dependency.** PLAN Section 4.1 says the brown-out property test depends on the phrase `does not have atlantis-mcp:Allow=true tag` (`:368`). The test asserts `entry.error` equals `Bucket access not allowed` (`:365`) and that a warning contains the bucket name (`:366`), not the phrase. The Insights query at `docs/admin-ops/cloudwatch-insights-queries.json:50` matches `atlantis-mcp:Allow` case-insensitively. Requirement 4 keeps the phrase in any case, as PLAN.md decides.
- **`IS_PRODUCTION`.** It is a constant in `config/connections.js:26` set from `DebugAndLog.isProduction()`, not an environment variable. Requirement 3 uses the same check.
- **Jest pattern.** `read-function/jest.config.js:4` now discovers both `**/tests/**/*.test.js` and `**/tests/**/*.jest.mjs`. PLAN Section 4.2 names new tests `.test.js` like the rest of the package; Requirement 9 follows PLAN.md.
- **`tests/repo-checks` exists** under `application-infrastructure/tests/`, as the local gate in PLAN Section 6.6 assumes.

## Glossary

- **System**: this feature as a whole: the Read function code, the template changes, the tests, the documentation and changelog entries, the spin-off drafts, and the verification on `test` and `beta`.
- **Implementing agent**: the agent that executes `tasks.md` unattended.
- **Owner**: the repository owner and bucket owner.
- **Read function**: `application-infrastructure/src/lambda/read-function`.
- **S3Common**: the module `models/s3-common.js` and its exported object.
- **DAOs**: `models/s3-templates.js`, `models/s3-starters.js`, and `models/s3-agent-assets.js`.
- **Configured buckets**: the bucket names from `ATLANTIS_S3_BUCKETS` (the `AtlantisS3Buckets` parameter), or `['63klabs']` when it is empty (`config/settings.js`).
- **Fallback bucket**: `63klabs`, the code default and the template fallback (D8).
- **Allow tag**: the bucket tag with key `atlantis-mcp:Allow`.
- **Priority tag**: the bucket tag with key `atlantis-mcp:IndexPriority`, a comma-separated list of namespaces, highest priority first.
- **Access tags**: the bucket's tags whose keys start with `atlantis-mcp:`.
- **Tag cache**: the per-container, in-memory cache of Access tags or denial reasons, keyed by bucket name.
- **Tag TTL**: 300 s when `IS_PRODUCTION` is true (`beta` and prod), 60 s otherwise (`test`).
- **Service cache**: the `CacheableDataAccess` cache in front of each service fetch, with the profile lifetimes in `config/connections.js`.
- **Reason code**: one of `tag-missing`, `tag-not-true`, `no-tag-set`, `access-denied`, or the error name of any other error.
- **Brown-out**: the DAO behavior that skips a failed or denied bucket, keeps the others, and adds a per-bucket entry to `errors`.
- **Stage files**: `.env-test` (the `test` stage) and `.env-beta` (the `beta` stage) at the repository root, both git-ignored.
- **Stage variable list**: the fourteen names `PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL`.
- **Clean-stage prefix**: `unset <Stage variable list>; set -a; . ./.env-test; set +a;` or the same with `. ./.env-beta` (Requirement 20.2).
- **Stage command**: any command that needs a stage value.
- **Pipeline**: the CodePipeline of a stage, named by the last `:` segment of `PIPELINE_ARN` in that stage's file.
- **Execution for a push**: the pipeline execution whose `sourceRevisions[0].revisionId` equals the pushed SHA.
- **Verified test SHA**: the commit that passed the Test gate (Requirement 23.10).
- **Corrective push**: a push to `test` or `beta` made to fix a failure listed in Requirement 22.3, including an empty re-run commit.
- **Record**: `VERIFICATION.md` in this spec directory.
- **Spin-off drafts**: `ISSUE-DRAFTS.md` in this spec directory.

## Requirements

### Requirement 1: One implementation in S3Common

**User Story:** As a maintainer, I want one bucket access check and one namespace discovery function, so that a fix or a test applies to all three DAOs (C2, C14, PLAN.md Sections 4.2 and 6.1).

#### Acceptance Criteria

1. S3Common SHALL export `getBucketAccessTags(bucket)`, `isAccessAllowed(tags)`, `checkBucketAccess(bucket)`, `parseIndexPriority(value)`, `orderNamespaces(discovered, priority)`, and `getIndexedNamespaces(bucket)`, each with JSDoc.
2. `getBucketAccessTags` SHALL send a `GetBucketTaggingCommand` for the bucket through `AWS.s3.client` from `@63klabs/cache-data`, and SHALL return either a map of the bucket's Access tags or a denial reason. IT SHALL be the only code in the Read function that sends `GetBucketTaggingCommand`.
3. Inside S3Common, `checkBucketAccess` and `getIndexedNamespaces` SHALL call `getBucketAccessTags` through the exported object, so that one Jest spy on `S3Common.getBucketAccessTags` covers both.
4. `models/s3-templates.js` and `models/s3-starters.js` SHALL NOT define or export `checkBucketAccess` or `getIndexedNamespaces`. THEY SHALL import S3Common and call `S3Common.checkBucketAccess(bucket)` and `S3Common.getIndexedNamespaces(bucket)` by property access, as `models/s3-agent-assets.js` already does.
5. THE call sites in the DAOs (templates `list`, `get`, `listVersions`; starters `list`, `get`; agent assets `list`, `get`) SHALL keep their signatures and Brown-out flow: a bucket for which `checkBucketAccess` returns `false` is skipped, a warning is logged, and an `errors` entry is added.
6. S3Common SHALL expose a way to reset the Tag cache for tests through a `TestHarness`, following `.kiro/steering/test-harness-for-private-classes-and-methods.md`.
7. THE module header of `models/s3-common.js` SHALL describe the real behavior and SHALL NOT say the code is an intentional copy of the DAO helpers.
8. THE System SHALL NOT add any setting to `config/settings.js`.

### Requirement 2: Enforcement of the Allow tag

**User Story:** As a bucket owner, I want a bucket to be served only while it carries `atlantis-mcp:Allow=true`, so that removing the tag withdraws the bucket (D5, D6).

#### Acceptance Criteria

1. `isAccessAllowed(tags)` SHALL be a pure function that returns `true` only WHEN the value of `atlantis-mcp:Allow`, with surrounding whitespace removed, equals `true` without regard to case (for example `true`, `TRUE`, ` True `).
2. WHEN the Allow tag is present with any other value, THE check SHALL deny the bucket with reason `tag-not-true`.
3. WHEN the bucket has tags but no Allow tag, THE check SHALL deny the bucket with reason `tag-missing`.
   3.1. SEC-REQ-2.3-SEM-754-1 [SECURITY: fail-closed] IF the `GetBucketTagging` response has no `TagSet` array, THEN THE check SHALL deny the bucket with reason `tag-missing`.
4. WHEN `GetBucketTagging` fails with `NoSuchTagSet`, THE check SHALL deny the bucket with reason `no-tag-set`.
5. WHEN `GetBucketTagging` fails with `AccessDenied`, THE check SHALL deny the bucket with reason `access-denied`.
6. IF `GetBucketTagging` fails with any other error (for example throttling, after the SDK's own retries), THEN THE check SHALL deny the bucket for that request, with the error name as the reason.
   6.1. SEC-REQ-2.6-EC-209-1-1 [SECURITY: safe-error-messages] THE DAO SHALL NOT include the Reason code, the SDK error name, or the SDK error message in the caller-facing `errors` entry for a denied bucket.
   6.2. SEC-REQ-2.6-EC-209-1-2 [SECURITY: log-neutralization] IF `GetBucketTagging` fails with an error whose name does not match `^[A-Za-z0-9_.-]{1,64}$`, THEN THE check SHALL log the Reason code `unknown-error` in place of the error name.
7. `checkBucketAccess(bucket)` SHALL return `true` for an allowed bucket and `false` for a denied bucket, and SHALL NOT throw.
8. THE System SHALL have no mode, switch, environment variable, or template parameter that turns enforcement off or into a warning.
9. THE check SHALL run only for Configured buckets, because the services intersect caller `s3Buckets` input with the configured list before any DAO call (C11). THE System SHALL NOT change that intersection.

### Requirement 3: Tag cache

**User Story:** As an operator, I want the tag read cached, so that each request does not add S3 calls, while a tag change still takes effect within a known time (D6, D7).

#### Acceptance Criteria

1. THE Tag cache SHALL hold, per bucket, either the Access tags or a denial reason, in memory for the life of the container.
   1.1. SEC-REQ-3.1-SEM-770-1 [SECURITY: resource-limits] THE Tag cache SHALL hold entries only for Configured buckets.
2. A cache entry SHALL expire after the Tag TTL: 300 s WHEN `IS_PRODUCTION` (the check in `config/connections.js`, from `DebugAndLog.isProduction()`) is true, 60 s otherwise.
3. Allowed results and the denials `tag-missing`, `tag-not-true`, `no-tag-set`, and `access-denied` SHALL be cached for the Tag TTL.
4. A denial caused by any other error SHALL NOT be cached, so the next request reads the tags again.
5. WHILE a cache entry for a bucket is valid, `checkBucketAccess` and `getIndexedNamespaces` for that bucket SHALL send no `GetBucketTaggingCommand`. One tag read per bucket per container per Tag TTL SHALL serve both the access check and namespace ordering, including the per-type loop in agent assets `list`.
6. THE Tag TTL SHALL NOT be configurable through a new parameter or setting, and SHALL NOT use the `CacheTTL*` parameters (C16, S1).

### Requirement 4: Logging and caller-facing errors

**User Story:** As an operator, I want the log to say which bucket was denied and why, without leaking other tag data, so that I can find untagged buckets (PLAN.md Section 4.1).

#### Acceptance Criteria

1. WHEN a bucket is denied, `checkBucketAccess` SHALL log the bucket name and the Reason code, and the DAO SHALL keep its warning with the bucket name and the phrase `does not have atlantis-mcp:Allow=true tag` (D20).
   - THE Reason code SHALL be logged once per Tag cache fill, WHEN the tag set is read from S3, and SHALL NOT be logged on a Tag cache hit.
   - THE DAO warning SHALL be logged on every skip of a denied bucket, so it appears once per request that reaches the bucket. THE System SHALL NOT add state to reduce how often it is logged.
2. THE Read function SHALL NOT log any tag key or value other than the Reason code. This includes the Priority tag value and keys such as `isPublic`.
3. THE caller-facing `errors` entry for a denied bucket SHALL keep `error: 'Bucket access not allowed'`, `sourceType: 's3'`, `source` set to the bucket name, and a `timestamp` string.
4. THE error log for a failed tag read SHALL use `operation: 'GetBucketTagging'` and SHALL NOT include a `key` field.
5. THE query in `docs/admin-ops/cloudwatch-insights-queries.json` SHALL still match the new warning, without edits to the query.

### Requirement 5: Namespace order from the Priority tag

**User Story:** As a bucket owner, I want to set which namespace wins when two namespaces hold the same name, without hiding any namespace (D10, C18).

#### Acceptance Criteria

1. `parseIndexPriority(value)` SHALL split the value on commas, trim each entry, drop empty entries, drop any entry that does not match `^[a-z0-9][a-z0-9-]*$` or is longer than 63 characters, and keep only the first occurrence of a duplicate.
2. IF the Priority tag value is malformed, THEN parsing SHALL return the valid entries (or an empty list) and SHALL NOT fail the request.
3. `orderNamespaces(discovered, priority)` SHALL be a pure function that returns the discovered namespaces that appear in `priority` first, in `priority` order, followed by the other discovered namespaces in their original order.
4. `orderNamespaces` SHALL ignore a listed namespace that was not discovered, and its output SHALL be a permutation of `discovered`.
5. WHEN the Priority tag is missing or parses to an empty list, `orderNamespaces` SHALL return `discovered` unchanged.
6. `getIndexedNamespaces(bucket)` SHALL keep root-prefix discovery (`ListObjectsV2` with `Delimiter: '/'`), SHALL apply `orderNamespaces` with the Priority tag from the Tag cache, and SHALL add no S3 call beyond the cached tag read.
7. THE System SHALL NOT filter namespaces by the Priority tag. A caller-supplied `namespace` SHALL keep skipping discovery, as today.
8. WHEN two namespaces in one bucket hold a template with the same name, templates `get` (without `namespace`) SHALL return the one from the higher-priority namespace, and templates `list` SHALL keep that one after deduplication. Starters `list` deduplication SHALL follow the same order.

### Requirement 6: Comments and docstrings

**User Story:** As a reviewer, I want the security comments to state what the code does, so that audits are not misled (C3, C12).

#### Acceptance Criteria

1. EVERY `// >!` comment next to a `checkBucketAccess` call in the DAOs (today `s3-templates.js:410`, `s3-starters.js:243`, `s3-agent-assets.js:235`, `:391`) SHALL describe the enforced, fail-closed check.
2. THE file headers of `s3-templates.js` and `s3-starters.js` that mention "Bucket access validation via tags" SHALL describe the real behavior and the call through S3Common.
3. `models/s3-agent-assets.js` SHALL receive comment and docstring corrections only.
4. No comment or docstring in the Read function SHALL keep a TODO that says the bucket tag check or the Priority tag read is not implemented.

### Requirement 7: Template parameter and condition

**User Story:** As an operator, I want an invalid bucket name rejected at deploy time and an empty list handled explicitly, so that every generated ARN is valid (I2, D8, PLAN.md Section 6.3).

#### Acceptance Criteria

1. `AtlantisS3Buckets` SHALL have `AllowedPattern: "^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$|^$"`, which CloudFormation applies to each list member. The default `""` SHALL stay valid.
2. THE template SHALL add the condition `HasAtlantisS3Buckets: !Not [!Equals [!Join ['', !Ref AtlantisS3Buckets], '']]`.
3. THE `AtlantisS3Buckets` description SHALL say that the Allow tag is enforced and that buckets in another account must grant `s3:GetBucketTagging` in their bucket policy.
4. THE System SHALL add no new template parameter.

### Requirement 8: Scoped S3 statements for the Read role

**User Story:** As a security reviewer, I want the Read role to read only the configured buckets, so that a code bug cannot reach other buckets (C5, C11, D4, I1).

#### Acceptance Criteria

1. THE `S3ReadOnlyAccess` statement in the Read role's inline policy SHALL be replaced by two statements: `S3ReadOnlyBucketAccess` with `s3:ListBucket`, `s3:ListBucketVersions`, and `s3:GetBucketTagging` on bucket ARNs, and `S3ReadOnlyObjectAccess` with `s3:GetObject` and `s3:GetObjectVersion` on object ARNs (`arn:aws:s3:::<bucket>/*`).
   1.1. SEC-REQ-8.1-SEM-732-1 [SECURITY: least-privilege] THE `S3ReadOnlyBucketAccess` and `S3ReadOnlyObjectAccess` statements SHALL grant no action other than `s3:ListBucket`, `s3:ListBucketVersions`, `s3:GetBucketTagging`, `s3:GetObject`, and `s3:GetObjectVersion`.
2. WHEN `HasAtlantisS3Buckets` is true, THE bucket ARNs SHALL be `arn:aws:s3:::<name>` for each member of `AtlantisS3Buckets`, and the object ARNs `arn:aws:s3:::<name>/*`, built with `!Split`, `!Sub`, and `!Join` as sketched in PLAN.md Section 6.3.
3. WHEN `HasAtlantisS3Buckets` is false, THE bucket ARN SHALL be `arn:aws:s3:::63klabs` and the object ARN `arn:aws:s3:::63klabs/*`.
4. No S3 resource in the Read role's inline policy SHALL be `*`, `arn:aws:s3:::*`, or `arn:aws:s3:::*/*`, and the `# TODO: Scope` comments SHALL be removed.
5. THE statements SHALL carry `# >!` comments that say why they are scoped, and that the fallback mirrors the `settings.js` default and is kept equal by a test.
6. THE change SHALL be an in-place update of the role's inline policy. The managed-policy attachments (`HasCacheDataStorageStack`, `ReadLambdaExecRoleIncludeManagedPolicyArns`) SHALL stay unchanged.

### Requirement 9: Unit tests for S3Common

**User Story:** As a maintainer, I want the tag rules, the cache, and the ordering tested directly, so that a regression fails a test (PLAN.md Section 4.2; handed-off cases from ISSUE.md and the prune spec).

#### Acceptance Criteria

1. `tests/unit/models/s3-common.test.js` SHALL test `checkBucketAccess` with a mocked `AWS.s3.client.send` for: Allow `true`; Allow ` TRUE ` (spaces and case); Allow `false`; Allow key missing; `NoSuchTagSet`; `AccessDenied`; a throttling error (denied, and a second call sends a new tag read); a cache hit within the Tag TTL (no second send); and expiry after the Tag TTL (a new send). These cover the five handed-off `15.6.1` Allow cases.
2. THE tests SHALL assert the Reason code in the `checkBucketAccess` log for each denial and SHALL assert that no other tag value is logged.
3. THE tests SHALL test Priority ordering: listed namespaces first in tag order; unlisted after in S3 order; listed but absent ignored; missing tag keeps S3 order; malformed and duplicate entries dropped.
4. THE handed-off `15.6.2` cases "should index namespaces listed in IndexPriority tag" and "should handle single namespace in IndexPriority", and the `15.2.5` case "should discover namespaces from IndexPriority tag in each bucket", SHALL be adapted to ordering. "should respect namespace priority order" SHALL be kept. "should return empty array when IndexPriority tag is missing" SHALL be dropped, because a missing tag keeps discovery (D10). THE Record SHALL list each case's disposition.
5. A DAO-level test SHALL show that two namespaces holding the same template name return the higher-priority one from templates `get` and keep it in templates `list` (Requirement 5.8).
6. EVERY test that changes the Tag cache SHALL reset it through the TestHarness, and every spy and environment change SHALL be restored in `afterEach`.
7. New test files SHALL be Jest `.test.js` files in the Read function's `tests/` tree, and SHALL make no network or AWS call.

### Requirement 10: Existing tests updated for the real tag read

**User Story:** As a maintainer, I want the existing DAO tests to keep their S3 reply order, so that the extra tag call does not shift every mocked reply (C7, C8).

#### Acceptance Criteria

1. BEFORE editing tests, THE Implementing agent SHALL list the test files that call a DAO `list`, `get`, or `listVersions` with a mocked `AWS.s3.client.send` and do not replace `models/s3-common` with `jest.mock`, and SHALL record the list in the Record. On 2026-12-11 it is: `s3-starters-dao.test.js`, `s3-templates-dao.test.js`, `s3-templates-or-condition.test.js`, `model-namespace.test.js`, `tests/integration/s3-modules-nested.test.js`, `s3-templates-nested.test.js`, `s3-agent-assets-dao.test.js`, `model-namespace-filtering.property.test.js`, `s3-agent-assets-namespace-scope.property.test.js`, `s3-agent-assets-list-item.property.test.js`, `s3-agent-assets-detail.property.test.js`, `s3-templates-list-brown-out.test.js`, `s3-templates-list-namespaces.test.js`, `s3-starters-sidecar-name.test.js`, `s3-agent-assets-dedup.property.test.js`, `s3-agent-assets-ordering.property.test.js`, `s3-agent-assets-sha256.property.test.js`, and `s3-agent-assets-direct-listing.property.test.js` (all under `tests/unit/models/` unless a path is given).
2. EACH listed file SHALL add `jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' })` in `beforeEach` (or the equivalent setup) and restore it in `afterEach`, so its reply order and dispatcher answers are unchanged and both the access check and namespace ordering see an allowed bucket with no priority.
3. THE tests that call the removed private copies SHALL be removed or moved to S3Common: `s3-templates-dao.test.js` blocks `11.5.4 - checkBucketAccess()` and `11.5.5 - getIndexedNamespaces()`, and the `s3-common.test.js` equivalence tests against `S3Templates` and `S3Starters` for both functions. The stub-encoding assertions (`expect(result).toBe(true)` for any bucket) SHALL be removed.
4. `s3-agent-assets-brownout.property.test.js` SHALL keep its `jest.mock` of S3Common and its assertions, and its comments that describe `checkBucketAccess` as a stub (`:28-41`, `:83-84`, `:133-135`) SHALL be corrected.
5. AFTER the changes, every listed file SHALL pass with no change to its existing reply sequences or assertions other than those in criteria 3 and 4.

### Requirement 11: Property tests and the architecture test

**User Story:** As a maintainer, I want general properties and the policy shape checked offline, so that a widened policy or a broken rule fails before deploy (I4, D8).

#### Acceptance Criteria

1. A fast-check property SHALL check `isAccessAllowed`: it returns `true` exactly when the trimmed, lower-cased Allow value equals `true`.
2. A fast-check property SHALL check `orderNamespaces`: the output is a permutation of `discovered`, and the listed names that were discovered appear first in tag order.
3. Both properties SHALL use `numRuns` of at most 100, SHALL spawn no child process, and SHALL make no S3 call.
4. THE System SHALL add `tests/unit/architecture/s3-read-access.test.js`, in the style of `users-table-access.test.js`, that parses `template.yml` and asserts: no S3 resource in the Read role's inline policy is `*` or ends in `:::*` or `:::*/*`; the two statements have the actions in Requirement 8.1; the ARNs resolve to the expected bucket and object ARNs for a sample list and for the empty list; and the template's fallback bucket equals the `config/settings.js` default.
   4.1. SEC-REQ-11.4-SEM-732-1 [SECURITY: least-privilege] IF either S3 statement of the Read role grants an action that is not one of the five actions named in Requirement 8 criterion 1, THEN THE System SHALL report a failure from `tests/unit/architecture/s3-read-access.test.js`.

### Requirement 12: Brown-out with the real cache-data

**User Story:** As the owner, I want to know what an untagged or partly tagged stage serves through the real cache, so that the documented limits are accurate (C17, C20, D9, D14, I5).

#### Acceptance Criteria

1. A unit test SHALL drive `Services.Templates.list` through the real `CacheableDataAccess` from `@63klabs/cache-data`, with only cache-data's DynamoDB and S3 storage and the S3 client mocked, for: one allowed bucket and one denied bucket with no prior cache entry; the same with a prior cache entry; and all buckets denied.
2. THE test SHALL assert what the code does today and SHALL NOT change the service or cache-data behavior.
3. THE Record SHALL state, for each case, whether the caller received the allowed bucket's items with `partialData: true`, the previous cached result, or an empty result, and whether C17 and C20 are confirmed.
4. WHEN the test confirms C17 or C20, THE S5 draft SHALL be written (Requirement 17) and SHALL describe only the behaviors the test confirmed. IF the test confirms neither, THEN S5 SHALL NOT be drafted (D18). EACH limit of Requirement 15 whose behavior the test did not confirm SHALL be reworded to what the test showed.

### Requirement 13: Local gate before each push

**User Story:** As the owner, I want each push proven locally, so that pipeline runs show only what the push is meant to show (PLAN.md Section 6.6, "Local gate before each push").

#### Acceptance Criteria

1. BEFORE running Jest, THE Implementing agent SHALL check for stray Jest processes (`ps aux | grep -E "jest|node.*test" | grep -v grep`) and SHALL leave other agents' processes alone.
2. IN the Read function, THE Implementing agent SHALL run `timeout 300s npm run lint` and `timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, and both SHALL pass.
3. IN `application-infrastructure/tests/repo-checks`, THE Implementing agent SHALL run its Jest binary the same way, and it SHALL pass.
4. THE architecture test SHALL parse `template.yml`. IF `sam validate --lint` works offline, THEN THE Implementing agent SHALL run it; IF it needs AWS, THEN THE Implementing agent SHALL skip it and record that.
5. THE Implementing agent SHALL record the suite and test counts as the baseline for comparison with CodeBuild.
6. THE Implementing agent SHALL apply each of these mutations alone, to a file with no other uncommitted change, confirm the named tests fail, and revert with `git restore <file>`: `isAccessAllowed` returns `true` (unit tests fail); `orderNamespaces` returns its input unchanged (ordering tests fail); an `arn:aws:s3:::*` resource is put back (architecture test fails); the template fallback bucket is changed (architecture test fails). AFTER each revert, `git status` SHALL show no change to that file.

### Requirement 14: Documentation corrections

**User Story:** As an operator or caller, I want every document to describe the enforced tag, the IAM scoping, and the ordering-only Priority tag, so that nothing promises behavior the code lacks (C1, C22, I3, I10, AGENTS.md section 9).

#### Acceptance Criteria

1. THE System SHALL correct: `README.md`, `ARCHITECTURE.md`, the `AtlantisS3Buckets` description in `template.yml`, `docs/admin-ops/deployment/multiple-s3-buckets.md`, `s3-bucket-tagging.md`, `cloudformation-parameters.md`, `agent-asset-layout.md`, `docs/admin-ops/deployment/README.md` (the tagging example and the checklist), `self-hosting.md` (the tagging example), and `docs/end-user/troubleshooting/README.md`.
2. EACH corrected document that describes the tags SHALL state: the Allow tag is enforced and fails closed; buckets in another account must grant `s3:GetBucketTagging` in their bucket policy; the Priority tag orders namespaces and filters nothing; the Read role's S3 permissions are scoped to the configured buckets.
3. `s3-bucket-tagging.md` SHALL drop its "Required" wording for the Priority tag, "Only namespaces listed are indexed", and "Bucket has no namespaces in IndexPriority tag".
4. THE two `put-bucket-tagging` examples SHALL drop "required" from the Priority tag and SHALL warn that the command replaces all existing tags, so existing tags must be included, and that a bucket with ABAC enabled uses `TagResource` instead (C22).
5. `docs/end-user/troubleshooting/README.md` SHALL NOT promise that a missing tag shows up as `partialData: true` with an `errors` entry.
6. WHERE a document's wording about the Fallback bucket depends on the R5 result, THE wording SHALL follow Requirement 16.3.
7. THE Implementing agent SHALL update `ARCHITECTURE.md` and any affected `docs/admin-ops` and `docs/developer` pages per AGENTS.md section 9, and SHALL confirm and record that `DEPLOYMENT.md` has no bucket-tag content and is not changed.
8. Edited Markdown SHALL follow the Markdown documentation standard: a language on every code fence, no skipped heading level, and relative links that resolve.

### Requirement 15: Known limits

**User Story:** As an operator, I want the two cache-path limits written down with workarounds, so that I do not read the brown-out docs as a promise (D14, I9).

#### Acceptance Criteria

1. `README.md`, `docs/admin-ops/deployment/s3-bucket-tagging.md`, `multiple-s3-buckets.md`, and `docs/end-user/troubleshooting/README.md` SHALL document limit 1: while any configured bucket is untagged, a list that also covers tagged buckets can return the previous cached result (extended by 1 h on each failed refresh) or an empty result, instead of the tagged buckets' items with `partialData: true`. THE docs SHALL tell operators to tag every configured bucket.
2. THE same files SHALL document limit 2: removing the tag stops new reads after the Tag TTL (60 s on non-production stages, 300 s on production), but content already in the Service cache can keep being served for the profile lifetime (up to 1 h for lists and 24 h for template content on production) and longer while each failed refresh extends the entry by 1 h. THE docs SHALL give the workaround: remove the bucket from `AtlantisS3Buckets` and deploy, because the bucket list is part of the cache key and the IAM scoping then also denies the bucket.
3. WHEN the S5 issue is filed, limit 1 SHALL link it only IF the Requirement 12 test confirmed C17, and limit 2 SHALL link it only IF the test confirmed C20, using the URL recorded in the Spin-off drafts (D18).
4. IF the Requirement 12 test does not confirm a limit's behavior (C17 for limit 1, C20 for limit 2), THEN that limit SHALL be reworded to what the test showed and SHALL carry no issue link.

### Requirement 16: Changelog

**User Story:** As a deployer, I want the release notes to say what I must do before upgrading, so that untagged buckets do not surprise me (PLAN.md Section 4.2, D14, D16).

#### Acceptance Criteria

1. IN the final task, THE Implementing agent SHALL repeat the changelog version lookup. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entries SHALL go under it. IF the newest heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL leave `CHANGELOG.md` unchanged, record why in the Record, and report it to the Owner.
2. A `### Security` entry SHALL describe the IAM scoping of the Read role's S3 statements to the configured buckets, with no exploit detail.
3. A `### Breaking Changes` entry SHALL say that the Allow tag is enforced, that operators must tag every configured bucket before upgrading, and that buckets in another account must grant `s3:GetBucketTagging` in their bucket policy. FOR the Fallback bucket, the entry SHALL say the grant is in place only IF R5 confirmed it; OTHERWISE it SHALL say that deployments in other accounts lose `63klabs` content until the grant is added.
4. THE Breaking Changes entry SHALL have a **Known limits** sub-bullet that states each limit of Requirement 15 in one sentence and links the S5 issue as a plain link (not with `addresses`) on each limit that Requirement 15.3 links.
5. A `### Changed` entry SHALL describe the Priority tag ordering, including that a bucket that already carries the tag can change which duplicate template `get` and `list` return.
6. Issue URLs SHALL come from the Spin-off drafts, never from a guess. Each entry SHALL start with its component and end with `[Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)`. Categories SHALL be in the convention's order, with no empty category.
7. THE Implementing agent SHALL NOT change a dated section, the intro text under any heading, or another spec's entry.

### Requirement 17: Spin-off drafts

**User Story:** As the owner, I want the related problems found in planning written up as issues, so that they are not lost (D12, PLAN.md Section 6.5).

#### Acceptance Criteria

1. THE Implementing agent SHALL write `ISSUE-DRAFTS.md` in this spec directory, following the format of `.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/ISSUE-DRAFTS.md`.
2. THE file SHALL contain one draft each for S1 (the `CacheTTL*` parameters and `settings.ttl` have no effect), S3 (cache bucket access when both cache-data names are set), and S4 (the `validateSettings` empty-bucket warning can never fire).
3. THE file SHALL contain a draft for S5 (partial brown-out results dropped or held stale by the cache-data error path) only WHEN the Requirement 12 test confirms C17 or C20, and the draft SHALL describe only the behaviors the test confirmed (D18).
4. No draft SHALL contain an account ID, stack name, endpoint, any other stage-file value, a stage resource name (including names built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID`, even as expressions), or exploit detail.
5. THE drafts SHALL be committed only after the pre-commit scan (Requirement 21) passes on them.

### Requirement 18: Spin-off submission

**User Story:** As the owner, I want the agent to file the spin-offs once each, as the logged-in `gh` user, so that I do not have to (D15, PLAN.md Section 6.5).

#### Acceptance Criteria

1. AFTER the drafts are committed, THE Implementing agent SHALL run `gh auth status`. IF it fails or the sandbox refuses `gh`, THEN THE Implementing agent SHALL stop submitting and hand the drafts and the exact `gh issue create` commands to the Owner (Requirement 29).
2. BEFORE each create, THE Implementing agent SHALL skip a draft that already has a URL recorded in `ISSUE-DRAFTS.md`, and SHALL run `gh issue list -R 63Klabs/atlantis-mcp --state all --search "<draft title> in:title"`. IF an issue with the same title exists, THEN THE Implementing agent SHALL record its URL and SHALL NOT create a duplicate.
3. THE Implementing agent SHALL create each issue with `gh issue create -R 63Klabs/atlantis-mcp --title "<draft title>" --body-file <tmp file>`, where the body is the draft body copied to a `mktemp` file outside the repository, with no `--label`, `--assignee`, or `--project`, one call per draft.
   3.1. SEC-REQ-18.3-SEM-78-1 [SECURITY: command-parameterization] THE Implementing agent SHALL pass each draft title to `gh issue list` and `gh issue create` as one quoted shell argument in which `$`, backticks, and quotes are not interpreted.
   3.2. SEC-REQ-18.3-SEM-78-2 [SECURITY: input-validation] IF a draft title contains a newline or a backtick or the sequence `$(`, THEN THE System SHALL keep that draft out of every `gh` command until its title in `ISSUE-DRAFTS.md` no longer contains them.
4. RIGHT AFTER each create, THE Implementing agent SHALL record the returned URL at the top of `ISSUE-DRAFTS.md`, so a rerun does not file twice.
5. AFTER the last create, THE Implementing agent SHALL re-run the pre-commit scan, commit `ISSUE-DRAFTS.md` on `dev`, and push `dev` only.
6. `gh issue create` SHALL be the only GitHub write in this spec. THE Implementing agent SHALL NOT comment, edit, label, close, or open pull requests or releases.

### Requirement 19: Authority for autonomous execution

**User Story:** As the owner, I want agents to deploy and verify this spec on `test` and `beta` without asking me, within fixed limits (D1, D11, D13, D16).

#### Acceptance Criteria

1. THE Implementing agent SHALL be allowed, without asking, to commit on `dev`; push `dev` to `origin`; fast-forward `test` to `dev` and push it to `origin`; and, after the Test gate passes, fast-forward `beta` to the Verified test SHA and push it to `origin`. `dev`, `test`, and `beta` SHALL be the only branches pushed.
2. THE Implementing agent SHALL NOT push, merge, or commit to `main` on any remote; push to the `github` remote; force-push; rebase, amend, or reset a pushed commit; use `git add -A` or `git add .`; or stage `TODO.md`, `.env-test`, `.env-beta`, or another spec's files. Every commit SHALL be staged by explicit paths and checked with `git diff --cached --stat` before it is made.
3. ON `test` and `beta`, each with its own Stage file and `--profile "$PROFILE" --region "$REGION"`, THE Implementing agent SHALL use only these AWS calls: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resource` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack; `cloudwatch describe-alarms` for `ReadLambdaErrorsAlarm` on `beta`; `s3api get-bucket-tagging` with a `--query` that returns only tag keys and the Allow value; `s3api head-bucket --expected-bucket-owner`; `s3api get-bucket-policy` and `s3api get-bucket-policy-status` on `63klabs` only, with output to a `mktemp` file read with `jq` for booleans and counts; `iam get-role-policy` on the stage's Read role; and `iam simulate-principal-policy`.
4. THE Implementing agent SHALL NOT make any AWS create, put, update, delete, start, retry, stop, or deploy call; SHALL NOT read SSM parameters or Secrets Manager secrets; SHALL NOT invalidate CloudFront; and SHALL NOT call `put-bucket-tagging`, `delete-bucket-tagging`, `TagResource`, `put-bucket-policy`, `delete-bucket-policy`, or any other tag or bucket policy change.
5. THE Implementing agent SHALL be allowed `gh auth status`, `gh issue list`, and `gh issue create -R 63Klabs/atlantis-mcp` for the spin-off drafts only (Requirement 18).
6. THE Implementing agent SHALL be allowed HTTPS requests to `https://${CLOUDFRONT_DOMAIN}` and unkeyed MCP requests to `MCP_ENDPOINT` of the stage being checked, at most 6 MCP requests per pipeline run and at most 6 per Phase R re-check: the 3 R4 calls plus at most one retry of each (D19).
7. No request SHALL carry `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, and THE Implementing agent SHALL make no Cognito call (D13).

### Requirement 20: Stage files and secret handling

**User Story:** As the owner, I want no stage-file value to leave the shell and no value from one stage to reach a command for the other, so that records stay clean and a forgotten load cannot target `beta` (D2, D3, D17).

#### Acceptance Criteria

1. THE Implementing agent SHALL read `test` values only from `.env-test` and `beta` values only from `.env-beta`.
2. EVERY Stage command SHALL start with the Clean-stage prefix for the one stage it targets, in that same command, from the repository root, with tracing off:
   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; <command>
   ```
   or the same prefix with `. ./.env-beta`. This applies to every step, including steps written in short form.
3. No command SHALL load both Stage files. THE Implementing agent SHALL NOT use a separate `export NAME=value` step or carry a variable from one tool call to the next, and SHALL NOT run `set -x`.
4. Derived variables (for example `PIPELINE_NAME="${PIPELINE_ARN##*:}"`, or the account ID as the fifth `:` field of `PIPELINE_ARN`) SHALL be set inside the same command, after the file is loaded.
5. EVERY AWS CLI call SHALL pass `--profile "$PROFILE" --region "$REGION"` and SHALL use `--query` to return only the fields the step needs.
6. AT the start of each phase (T, B, R), THE Implementing agent SHALL list the variable names in both Stage files, names only and never values, and compare them with the Stage variable list. IF a file has a name that is not in the list, THEN THE Implementing agent SHALL add it to the Stage variable list in every later command before running the next Stage command, and SHALL record the change.
7. No Stage file value SHALL be printed, echoed, logged, committed, or written into a spec file, test output, the Spin-off drafts, or the Record. THE Implementing agent SHALL NOT run `echo`, `cat`, `env`, or `printenv` on these variables.
8. Records SHALL refer to variables by name and to stages as `test` and `beta`. Names built from stage values SHALL be written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, and account IDs as `<account-id>`.
9. HTTP response bodies and AWS outputs that could hold values SHALL go to `mktemp` files outside the repository, SHALL be read with `jq` for counts or keys only, and SHALL then be deleted.
   9.1. SEC-REQ-20.9-SEM-459-1 [SECURITY: cleanup] THE Implementing agent SHALL delete each `mktemp` file through a `trap` that is set in the same command that created the file.
10. Neither API key SHALL be used by any step. Keyed checks are an Owner task (Requirement 29).

### Requirement 21: Pre-commit scan

**User Story:** As the owner, I want every commit scanned for stage values from both files, so that a value cannot slip into the repository (D3, PLAN.md Section 6.6).

#### Acceptance Criteria

1. BEFORE each commit, THE Implementing agent SHALL run the scan twice, once per Stage file, each in its own command that starts with the Clean-stage prefix for that file. No scan command SHALL load both files.
2. THE scan SHALL check the added lines of `git diff --cached --no-renames` and the commit message.
3. THE values checked SHALL be `PIPELINE_ARN`, the account ID (fifth `:` field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`, plus `TEST_MCP_API_KEY` and `AGENT_TEST_EMAIL` for `.env-test` and `BETA_MCP_API_KEY` for `.env-beta`.
4. `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` SHALL NOT be scanned on their own. The bucket name `63klabs` SHALL NOT be scanned.
5. THE scan SHALL compare values as fixed strings, SHALL print only the stage, variable name, and file of a match, SHALL NOT print the value or the matching line, and SHALL skip empty values and report them by name.
6. IF any match is reported, THEN THE Implementing agent SHALL NOT commit, SHALL replace the value as in Requirement 20.8, re-stage, and scan again.

### Requirement 22: Expected results and failures

**User Story:** As the owner, I want planned outcomes separated from real failures, so that an untagged stage never triggers a corrective push (D5, C20, C21, C23).

#### Acceptance Criteria

1. WHILE a configured bucket lacks `atlantis-mcp:Allow=true`, THE Implementing agent SHALL treat these results as expected and SHALL NOT make a Corrective push for them:

   | Check | Expected for a bucket without `atlantis-mcp:Allow=true` |
   |-------|----------------------------------------------------------|
   | Pipeline execution and PostDeploy outcome | `Succeeded`; `[05-verify-deployment]` `Outcome: passed`; `T1.1` may print `WARN` (advisory) |
   | Read function log | One or more `does not have atlantis-mcp:Allow=true tag` warnings per untagged bucket, one per request that reaches the DAO, and one Reason code per bucket per container per Tag cache fill (D20). The reason is `tag-missing`, `tag-not-true`, or `no-tag-set` for a same-account bucket, or `access-denied` for a bucket in another account without a bucket-policy grant; cache-data lines `Not successful in getting data from original source for cache. Extending cache expires.` |
   | Unkeyed `list_templates`, `list_starters`, `list_agent_assets` | Either the pre-deploy content (a stale cache entry extended by 1 h) or an empty result with `errors`; the agent records which. If the stage also has a tagged bucket, its items may be missing (limit 1) |
   | Beta `ReadLambdaErrorsAlarm` | Stays `OK` or `INSUFFICIENT_DATA` |

2. THE Implementing agent SHALL record which of the expected cases it saw.
3. THESE SHALL be failures of this change and SHALL count toward the Corrective push cap: a build, lint, or test failure; a stack update failure or a gradual-deployment rollback; a core verifier failure; a Lambda error or unhandled exception in the Read function; `AccessDenied` on `ListObjectsV2`, `ListObjectVersions`, or `GetObject` for a configured bucket; `AccessDenied` on `GetBucketTagging` for a bucket that P1 or B1 showed is in the stage's own account; a tagged bucket being denied; any S3 resource of `*` in the deployed role policy.

### Requirement 23: Phase T on `test`

**User Story:** As the owner, I want a fixed procedure for the `test` deploy, with limits and stop conditions, so that the agent proves enforcement or stops with evidence (D1, PLAN.md Section 6.6, Phase T).

#### Acceptance Criteria

1. EVERY command in Phase T SHALL start with the Clean-stage prefix and load `.env-test` only.
2. **P1 baseline, before the push.** `describe-stacks` with a `--query` for the `AtlantisS3Buckets` value SHALL be recorded as "empty, `63klabs` used" or "set, N buckets". Only buckets that already appear in the code or docs (`63klabs`) SHALL be named; others SHALL be labelled `bucket-1`, `bucket-2`, in list order.
3. FOR each configured bucket, P1 SHALL run `get-bucket-tagging` with a `--query` for the tag keys and the Allow value, and SHALL record whether the Allow tag is present and equals `true`, and whether the Priority tag key is present (not its value). `NoSuchTagSet` and `AccessDenied` SHALL be recorded as such. P1 SHALL run `head-bucket --expected-bucket-owner <account from PIPELINE_ARN>` and record only "same account" or "other account".
4. **P1 `63klabs` policy baseline.** ONLY IF `63klabs` is configured on the stage, P1 SHALL run `get-bucket-policy --bucket 63klabs --query Policy --output text` to a `mktemp` file and `get-bucket-policy-status --bucket 63klabs --query PolicyStatus.IsPublic`, and SHALL record only: whether the policy was readable (yes, `NoSuchBucketPolicy`, or `AccessDenied`); the statement count; whether an `Allow` statement grants an object read (`s3:GetObject`, `s3:Get*`, or `s3:*`) on `arn:aws:s3:::63klabs/*`; whether an `Allow` statement grants `s3:GetBucketTagging` on `arn:aws:s3:::63klabs`; and `IsPublic`. THE file SHALL then be deleted. `AccessDenied` from a bucket in another account SHALL be recorded and SHALL NOT be treated as a failure.
5. **P2 idle check.** IF the newest execution in `list-pipeline-executions` is `InProgress` or `Stopping`, THEN THE Implementing agent SHALL poll every 60 s for up to 30 min, and IF it is still busy, SHALL stop and report.
6. **P3 ride-along check.** AFTER `git fetch origin`, `git log --oneline origin/test..dev` SHALL list only this spec's commits or commits whose test-stage verification is recorded in their own spec. OTHERWISE THE Implementing agent SHALL stop and report.
7. **P4 push.** THE Implementing agent SHALL run `git push origin dev`, then `git push origin dev:test` (a fast-forward, no branch switch), then `git fetch origin test:test`. ON a rejection, THE Implementing agent SHALL stop and report and SHALL NOT pull and retry. IF the sandbox refuses `git push`, THEN THE Implementing agent SHALL stop with the commits ready and the exact commands for the Owner, and resume at P5 after the Owner pushes.
8. **P5 poll.** THE Implementing agent SHALL find the Execution for a push by polling every 30 s for up to 5 min, then poll `get-pipeline-execution` every 60 s for up to 30 min. IF the execution is `Superseded`, THEN THE Implementing agent SHALL follow the newer execution only if it contains the pushed SHA, and OTHERWISE stop and report.
9. **P6 to P9.**
   - P6: from `list-action-executions` and `batch-get-builds`, THE Implementing agent SHALL copy into the Record only: the Read function's `Processing`, lint, `Test Suites:`, and `Tests:` lines (equal to the local baseline, no `failed` count); `[04-consolidate-and-deploy] INFO: Deployment complete`; and `[05-verify-deployment]` `Outcome: passed` with its counts, including the `T1.1` line.
   - P7: `describe-stacks` SHALL show `UPDATE_COMPLETE`. `iam get-role-policy` on `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, policy `ReadLambdaResourceAccessPolicies`, queried through `jq`, SHALL show no S3 resource equal to `*` or `*/*` (recorded as true or false). `simulate-principal-policy` for `s3:GetObject` and `s3:GetBucketTagging` SHALL give `allowed` on each configured bucket and `implicitDeny` on an invented bucket ARN.
   - P8: at most 4 unkeyed requests in the legacy-revision form used by revive's `server/discover`: `server/discover` SHALL return 200, and `tools/call` for `list_templates`, `list_starters`, and `list_agent_assets` SHALL each be recorded as status code, item count, `errors` count, and `partialData`, and compared with Requirement 22.1. IF unkeyed `tools/call` is refused (401, 403, or a tier error), THEN THE Implementing agent SHALL record that, skip the three calls, and rely on `T1.1` and P9.
   - P9: with the log group's physical ID from `describe-stack-resource` for `ReadLambdaLogGroup`, `filter-log-events` from the push time for `does not have atlantis-mcp:Allow=true tag`, the Reason codes, `Extending cache expires`, and `AccessDenied` SHALL match each untagged bucket from P1 to its expected reason and SHALL show none of the failures in Requirement 22.3. Only matched message text SHALL be copied, with the account ID masked and non-public bucket names replaced by their P1 labels.
10. **Test gate.** `beta` SHALL be promoted only WHEN P5 to P9 match the expected results and show none of the failures in Requirement 22.3. The commit that passed is the Verified test SHA.

### Requirement 24: Phase B on `beta`

**User Story:** As the owner, I want the exact commit verified on `test` deployed to the PROD-type `beta` stage and checked the same way, including rollback and alarm checks (D1, C23, PLAN.md Section 6.6, Phase B).

#### Acceptance Criteria

1. EVERY command in Phase B SHALL start with the Clean-stage prefix and load `.env-beta` only.
2. **B1.** P1 SHALL be run on `beta` before the `beta` push. IT MAY run in parallel with Phase T, because it is read-only.
3. **B2.** P2 SHALL be run on the beta Pipeline. AFTER `git fetch origin`, `git log --oneline origin/beta..<Verified test SHA>` SHALL list only this spec's commits or commits whose own spec records a passed `test` verification. OTHERWISE THE Implementing agent SHALL stop and report.
4. **B3.** THE Implementing agent SHALL run `git push origin <Verified test SHA>:refs/heads/beta`, not whatever `test` points at now, without force, then `git fetch origin beta:beta`. Rejections and sandbox refusals SHALL be handled as in Requirement 23.7.
5. **B4.** Polling SHALL be as in P5, with up to 45 min for the second poll.
6. **B5 to B8.** P6 to P9 SHALL be run against `beta`. B5 SHALL also confirm the Deploy action completed with no gradual-deployment rollback (`describe-stack-events` shows no `UPDATE_ROLLBACK_*` for the application stack). B6 SHALL also read `cloudwatch describe-alarms` for `ReadLambdaErrorsAlarm` (physical name from `describe-stack-resource`) and expect it not in `ALARM`.
7. **Beta gate.** THE beta gate SHALL pass WHEN P5 to P9 match the expected results on `beta`, there was no rollback, and the alarm is not in `ALARM`. Passing it SHALL end the agent's deploy work.

### Requirement 25: Phase R re-check after tagging

**User Story:** As the owner, I want the agent to confirm access is restored after I tag the buckets, without changing anything (D1, D5, C22, PLAN.md Section 6.6, Phase R).

#### Acceptance Criteria

1. Phase R SHALL start when the Owner reports which stage's buckets were tagged, whether the `63klabs` grant was added, and when. FOR each stage, every command SHALL start with the Clean-stage prefix and load that stage's file only.
2. **R1.** `get-bucket-tagging` on each configured bucket SHALL show the Allow tag equal to `true`, and the key `isPublic` SHALL still be present on `63klabs`. Only booleans SHALL be recorded.
3. **R2.** THE Implementing agent SHALL wait at least the Tag TTL after the tagging time (60 s on `test`, 300 s on `beta`).
4. **R3.** `filter-log-events` from the tagging time plus the Tag TTL SHALL show no new `does not have atlantis-mcp:Allow=true tag` warning for a tagged bucket.
5. **R4.** Unkeyed `tools/call` for the three lists (3 requests) SHALL each return a non-empty list with no `errors` and `partialData: false`. IF a list is empty with no deny warning in R3, THEN THE Implementing agent SHALL wait one Service cache lifetime (60 s on `test`; up to 1 h on `beta`) and retry that list once. A re-check SHALL send at most 6 requests (D19). IF a list is still empty after its retry, THEN THE Implementing agent SHALL report it to the owner.
6. R1 to R5 SHALL need no push and SHALL change nothing.
7. IF R1 shows a missing tag or a lost `isPublic`, THEN THE Implementing agent SHALL report it to the Owner and stop. IF a bucket in another account other than `63klabs` still logs `access-denied`, THEN THE Implementing agent SHALL report that its bucket policy needs the grant (Requirement 29).

### Requirement 26: R5 check of the `63klabs` tag-read grant

**User Story:** As the owner, I want the agent to confirm my bucket policy change did what I meant and nothing else, without the agent touching the policy (D16, PLAN.md Section 6.6, R5).

#### Acceptance Criteria

1. AFTER the Owner reports the grant, R5 SHALL run on `test` and on `beta`, each with its own Stage file.
2. **Policy shape.** IF P1 or B1 could read the policy, THEN `get-bucket-policy` to a `mktemp` file, checked with `jq`, SHALL pass WHEN: the statement count equals the baseline count plus the number of baseline object-read statements; every baseline object-read statement is still present; for each of them a new `Allow` statement has `Action` exactly `s3:GetBucketTagging`, `Resource` exactly `arn:aws:s3:::63klabs` (no `/*`), and the same `Principal` and `Condition`; and `get-bucket-policy-status` `IsPublic` equals the baseline. Only booleans SHALL be recorded, and the file SHALL be deleted. IF the policy was not readable, THEN THE Implementing agent SHALL record "not readable from this stage" and rely on criteria 3 and 4.
3. **Identity side.** `iam simulate-principal-policy` for the stage's Read role, action `s3:GetBucketTagging`, resource `arn:aws:s3:::63klabs`, SHALL give `allowed`. THE Record SHALL say that this proves only the role's own policy, because the simulator cannot include a bucket policy for a role principal.
4. **From the stage.** AFTER the grant time plus the Tag TTL, `filter-log-events` on the Read function log SHALL show no new `access-denied` reason for `63klabs`, and the R4 calls SHALL return items from `63klabs`.
5. **Case analysis.** WHEN P1 shows `63klabs` in the same account as the stage, THE Record SHALL say that criterion 4 proves the role's identity policy, not the bucket-policy grant, and that criterion 2 is the only check of the grant. WHEN `63klabs` is in another account, THE Record SHALL say criterion 4 proves the grant directly. WHEN `63klabs` is not configured on a stage, R5 SHALL be recorded as "not applicable" for that stage.
6. IF criterion 2 fails, criterion 4 shows `access-denied` after the wait, or the baseline showed no object-read statement to mirror, THEN THE Implementing agent SHALL report it to the Owner and stop, and SHALL NOT change the policy.

### Requirement 27: On failure

**User Story:** As the owner, I want a cap on fix attempts and a clear stop, so that a broken change does not loop (D1, PLAN.md Section 6.6, "On failure").

#### Acceptance Criteria

1. IF a failure in Requirement 22.3 is caused by this change, THEN THE Implementing agent SHALL read the failing log, fix on `dev`, re-run the local gate (Requirement 13), and push again through `test`, and then `beta` if the failure was on `beta`.
2. THE Implementing agent SHALL make at most 3 Corrective pushes across both stages. AFTER that, THE Implementing agent SHALL stop, leave `test` and `beta` where they are, and report the execution IDs, the filtered log lines, and what was tried.
3. A flake MAY be re-run once with an empty commit, which SHALL count toward the cap.
4. A failure in another spec's code or in the platform stacks SHALL be reported, not fixed.
5. An outcome listed in Requirement 22.1 SHALL NOT be treated as a failure.

### Requirement 28: Verification record

**User Story:** As the owner, I want one file that shows what the agent proved and what is left, so that I can decide when to merge to `main`.

#### Acceptance Criteria

1. THE Implementing agent SHALL write the Record with: commit SHAs and execution IDs; phase statuses; the filtered log lines; counts; the P1 and B1 tag states and the `63klabs` policy baseline per stage; the local gate baseline and mutation results; the test file list of Requirement 10.1; the handed-off test case dispositions (Requirement 9.4); the C17 and C20 findings (Requirement 12.3); the R1 to R5 results when they happen; the spin-off issue URLs; the Corrective push count; and any deviation from these requirements with its reason.
2. THE Record SHALL follow Requirement 20 and SHALL contain no Stage file value.
3. THE Record SHALL be committed on `dev` after the pre-commit scan and pushed to `dev` only.

### Requirement 29: Tasks handed to the Owner

**User Story:** As the owner, I want every human-only step handed to me with exact commands and the point where the agent stops, so that I can act without reconstructing context (PLAN.md Section 6.7).

#### Acceptance Criteria

1. THE Record SHALL list these Owner tasks as unchecked boxes, each with exact commands where the plan gives them:
   - Push `dev`, `test`, or `beta` if the sandbox refused `git push`, with the exact commands left by the agent.
   - Tag every configured bucket that P1 or B1 listed as untagged with `atlantis-mcp:Allow=true`, including every existing tag because `put-bucket-tagging` replaces the whole tag set (for `63klabs`: `aws s3api put-bucket-tagging --bucket 63klabs --tagging 'TagSet=[{Key=isPublic,Value=<current value>},{Key=atlantis-mcp:Allow,Value=true}]'`), using `s3control tag-resource` instead if ABAC is enabled, optionally adding the Priority tag, and then telling the agent which buckets and the time.
   - Grant `s3:GetBucketTagging` on `arn:aws:s3:::63klabs` before release, following the seven owner steps in PLAN.md Section 6.7 (save the current policy; find the object-read statements; add nothing if there are none; write the new policy with one mirrored statement per object-read statement, same `Principal` and `Condition`, `Resource` with no `/*`; validate with `jq empty` and `accessanalyzer validate-policy`; apply the full file with `put-bucket-policy`, stopping if Block Public Access rejects it; tell the agent the time). THE steps SHALL say that a copied `Condition` with object-level keys stops the Owner, and that the saved file is the restore point.
   - Grant the tag read on any other configured bucket in another account, the same way, for that stage's Read role.
   - Check prod's `AtlantisS3Buckets` value in the SAM configuration repository and tag prod's buckets before the release.
   - Merge to `main` when the release is ready, outside this spec, with the readiness signal: R1 to R5 passing on `test` and `beta`, prod's buckets tagged, and the `63klabs` grant in place.
   - Submit the spin-off issues if `gh` failed or was refused, with the exact `gh issue create` commands.
   - Optionally run a keyed `tools/call list_templates` with the stage's key.
   - Update the `TODO.md` line for this spec, with suggested wording in the final report.
2. THE Implementing agent SHALL stop at each point where these requirements say to stop and report, and SHALL NOT work around a human-only task.
3. AN Owner task that is not done SHALL NOT block completion of `tasks.md`. A stop SHALL end the run with a report that names the step, the evidence, and the decision the Owner must make.

### Requirement 30: Scope boundaries and non-goals

**User Story:** As the owner, I want the boundaries stated, so that this spec does not touch shared infrastructure or adjacent problems (D4, D12, D14, PLAN.md Sections 6.8 and 7).

#### Acceptance Criteria

1. THE System SHALL NOT edit any Atlantis platform template (pipeline, network, storage) and SHALL NOT create an `AWS::S3::Bucket`.
2. THE System SHALL NOT change the `CacheTTL*` parameters, `settings.ttl`, or the dead TTL block in `config/settings.js` (S1).
3. THE System SHALL NOT change the cache-data error path, the service wrapping of results with `errors` as `ApiRequest.error`, or the caller-facing Brown-out contract (S5).
4. THE System SHALL NOT use S3 ABAC (`aws:ResourceTag/atlantis-mcp:Allow`) or enable ABAC on any bucket (N2).
5. THE System SHALL NOT fix the cache bucket access gap (S3), the `validateSettings` empty-bucket warning (S4), or cross-region bucket handling (N1).
6. THE System SHALL NOT edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, or any other spec directory.
7. THE System SHALL add no new AWS resource, template parameter, or IAM permission beyond the scoped statements in Requirement 8.

## Security Baseline (Cross-Cutting)

These constraints apply to every requirement above. They are stated once here rather than repeated under each requirement.

- SEC-BASELINE-1 [SECURITY: authorization] WHEN a DAO `list`, `get`, or `listVersions` call reaches a bucket, THE DAO SHALL read objects from that bucket only after `S3Common.checkBucketAccess` returned `true` for that bucket in the same call.
- SEC-BASELINE-2 [SECURITY: authorization-denial] IF `S3Common.checkBucketAccess` returns `false` for a bucket, THEN THE DAO SHALL return no item, version, or content read from that bucket in that call.

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
a5f9749b01c7 e047217c6344 51589a4ae9db 72c3cc169f73 939ae4c9663a b23633e57f36 92aae8481ee6 b28d494c573a
dac082f3339d 767afe3e3ade ec33df374561 51556fdf08d3 2a3bf411c6fd a206215a44c4 4fc79ca12173 a217958445d7
c05fc41f886c 5774aaa7279d 53776b5991e2 915a4be6cfee 8a7d1507f025 13e11b429ba0 33438d4aa366 fe397caae19c
17d00263ab24 c72e7840eec5 f4dfffb92b05 a558dbb34192 9c321fa15972 3915b2950c11 adaa90953b40 4b1c52b501dd
7364c2ff88fa 78db2af1271c 940b4b843c4a 32f94b638c3d c2d32d699e0f c59af8c0ca93 c97235999e5d b44701870cac
a99b4adcdb5a b4a94a49f93c 2dd35a087f38 ea94fdefd81a fc1baa29e4e6 9ab31f2d471b ba375d3ea83d 7c638f29fe46
cf526a6a4ac6 e35e8b48d405 bb465eeebd67 974a83503f2d 42ed9cca3178 36e9f5a2b27c c8a953be1ce9 7aea4b4c4891
f53bd04085d0 5e36dbebac55 36ad3ec2deab ee098046f7ea b9271872b327 9d457d673669 a4111e278602 afc88a07b351
ebdc7a011956 da0a63643eee 17cbb26c379a 8e1a28a2310b 3f86ce749d04 0787dcab5b7d 7603ffd42d60 ab6ece1fd0ef
48f02df5c9e3 34d14b04788a 7d1b77d85baa 5acaa1f2551f 3a151bbc0524 bd55ce5decf1 a112e77795ce
-->
