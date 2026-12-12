# `checkBucketAccess` always returns true, so the documented bucket tag is never checked

> **Status**: Locked on 2026-12-11. No open questions. Q1 to Q14 are answered and locked (D5 to D16, D18 to D20); D17 is the owner's stage-isolation rule. Ready for `requirements.md`
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `661cbea` on 2026-12-11 (the issue was checked at `f7a8e31` on 2026-12-10). Second pass on `dev` at `3e93dfe` on 2026-12-11 to process the owner's answers and the updated owner permissions. Third pass on `dev` at `3e93dfe` on 2026-12-11 to lock Q9 to Q11, the stage rules, and D17. Fourth pass on `dev` at `3e93dfe` on 2026-12-11 after the first `requirements.md` draft: test-list corrections in C7, C8, and Section 4.1, and Q12 to Q14, then locked as D18 to D20

## 1. Summary

The Read function is documented to serve templates, starters, and agent assets only from configured buckets tagged `atlantis-mcp:Allow=true`. The check is a stub that returns `true`, in three copies, and the Read function's S3 read statement covers every bucket (`arn:aws:s3:::*`). Today the only control is the bucket list in `AtlantisS3Buckets` (or the code default `63klabs`), which the service layer already enforces against caller input. Operators are affected (a removed tag has no effect, and the docs and `// >!` comments promise a control that does not exist). API callers are not, because they cannot pick an unconfigured bucket.

Decided shape (D5 to D17): one real implementation in `models/s3-common.js` reads the bucket tag set with `GetBucketTagging`, caches it per container, and **enforces** `atlantis-mcp:Allow=true` with no switch, failing closed on every error. The same cached tag map orders discovered namespaces by `atlantis-mcp:IndexPriority` (order only, no filtering). `S3ReadOnlyAccess` is scoped to the configured bucket ARNs. Every doc and comment is corrected to state what the code does. The change ships to `test` and then `beta` while their buckets may still be untagged, so both stages are expected to lose content from untagged buckets until the owner tags them. Two limits of the cache-data error path stay in v0.0.8 and are documented (D14): a tagged bucket's results can be lost while another configured bucket is untagged, and a removed tag can keep being served from the cache. Agents push only to `dev`, `test`, and `beta`, never `main`, and deploy and verify on `test` and `beta` (Section 6.6). Tagging and bucket policies stay with the owner, including an `s3:GetBucketTagging` grant on the `63klabs` bucket policy before release (D16). The maintainer merges to `main` when the release is ready, outside this spec (Section 6.7).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | README, ARCHITECTURE, the `AtlantisS3Buckets` description, and admin docs say the tag is required | **Confirmed, and the list is incomplete** | `README.md:120-121`, `ARCHITECTURE.md:745`, `template.yml:322`, `docs/admin-ops/deployment/multiple-s3-buckets.md:70-104`, `agent-asset-layout.md:7`, `:91`, `:98`. Not listed by the issue: `docs/admin-ops/deployment/s3-bucket-tagging.md` (a 428-line guide built on both tags; it calls `IndexPriority` required and a filter at `:28-40`, `:300-301`, `:338`), `docs/admin-ops/deployment/cloudformation-parameters.md:101-125`, and the Insights query at `docs/admin-ops/cloudwatch-insights-queries.json:50` that greps for the skip message. Found in the third pass: `docs/admin-ops/deployment/README.md:366-377`, `:430-431` and `docs/admin-ops/deployment/self-hosting.md:148-158` give `put-bucket-tagging` examples that call both tags required and would replace existing tags (C22); `docs/end-user/troubleshooting/README.md:486-526` tells callers a missing tag shows up as `partialData: true` with an `errors` entry, which C17 says the cache path may not deliver |
| C2 | Three stub copies, all returning `true`, at `s3-templates.js:25`, `s3-starters.js:23`, `s3-common.js:37` | **Confirmed** | Same lines at `661cbea` and `3e93dfe`. Each has a TODO "when permissions are configured" (`s3-templates.js:29`, `s3-starters.js:27`, `s3-common.js:41`). `s3-common.js:9-12` says the duplication was intentional so older tests kept passing |
| C3 | Callers at `s3-templates.js:416`, `:525`, `:711`; `s3-starters.js:249`, `:413`; `s3-agent-assets.js:236`, `:392` | **Partially confirmed** | The lint spec moved lines. Now: `s3-templates.js:411` (list), `:520` (get), `:706` (listVersions); `s3-starters.js:244` (list), `:408` (get); `s3-agent-assets.js:236` (list, inside the per-type loop, so it runs types × buckets times), `:392` (get). `// >!` comments claiming the tag check sit at `s3-templates.js:410`, `s3-starters.js:243`, `s3-agent-assets.js:235`, `:391` |
| C4 | The `s3-templates.js` stub builds a `GetObjectTaggingCommand` with `Key: ''` and never sends it | **Not confirmed for current code** | True at `f7a8e31`. Commit `25f490a` (lint spec, commit 3) removed the unused command and its import. What remains is an unreachable `catch` that logs `operation: 'GetObjectTagging', key: ''` (`s3-templates.js:31-39`, `s3-common.js:43-52`). The point stands: the real check needs `GetBucketTagging` |
| C5 | `S3ReadOnlyAccess` (`template.yml:2012-2022`) grants `s3:GetBucketTagging` and the four read actions on `arn:aws:s3:::*` and `arn:aws:s3:::*/*` with `# TODO: Scope` | **Confirmed** | `template.yml:2012-2022`. Wildcard since `5ec1235f`; the TODO was added in `4edcc33c`. Verified against the Service Authorization Reference: `s3:GetBucketTagging`, `s3:ListBucket`, `s3:ListBucketVersions` take the `bucket` resource; `s3:GetObject`, `s3:GetObjectVersion` take `object` ([list_s3](https://docs.aws.amazon.com/service-authorization/latest/reference/list_s3.html)) |
| C6 | Bucket list from `AtlantisS3Buckets` (`template.yml:320`, default `""`); empty falls back to `['63klabs']` at `settings.js:276` | **Confirmed** | `template.yml:320-324`, env `ATLANTIS_S3_BUCKETS: !Join [',', !Ref AtlantisS3Buckets]` at `:891`; `config/settings.js:29-35` (`parseCommaSeparated`), `:276`. Side effect: the "not configured" warning at `settings.js:743-745` can never fire, because the fallback makes the list non-empty |
| C7 | Tests encoding the stub: `s3-common.test.js:61-87`, `s3-templates-dao.test.js:343-351`, `s3-integration.test.js:36-65`, `s3-agent-assets-brownout.property.test.js` | **Partially confirmed** | `tests/unit/models/s3-common.test.js:61-97` and `s3-templates-dao.test.js:343-353`: confirmed. Also calling the private copies that will be removed: `s3-templates-dao.test.js:356-390` (`11.5.5 - getIndexedNamespaces()`) and the equivalence tests in `s3-common.test.js:67-86` and `:135-170`. `s3-agent-assets-brownout.property.test.js:27-41`, `:83-88`, `:133-135`, `:373`: confirmed (it mocks `S3Common` and asserts one check per bucket). `tests/integration/s3-integration.test.js`: **deleted** by `0-0-8-prune-tests-and-ensure-automation`. Its five `Allow` cases and four `IndexPriority` cases are recorded in that spec's `VERIFICATION.md:172`, `:258`, `:277-285` |
| C8 | (Not in the issue.) Tests that break when the check makes a real S3 call | **Found** | DAO tests mock `AWS.s3.client.send` with ordered `mockResolvedValueOnce` replies; one extra `GetBucketTagging` send shifts every reply. Files: `s3-starters-dao.test.js` (32 ordered replies), `s3-templates-dao.test.js` (22), `s3-templates-or-condition.test.js` (18), `model-namespace.test.js` (16), `tests/integration/s3-modules-nested.test.js` (13), `s3-templates-nested.test.js` (8), `s3-agent-assets-dao.test.js` (8), `model-namespace-filtering.property.test.js` (8), `s3-agent-assets-namespace-scope.property.test.js` (5), and the single-reply agent-asset property tests. Found in the fourth pass: seven files answer S3 calls by inspecting each command instead of by reply order, so a `GetBucketTagging` call gets no tag set (or the mock throws) and the bucket is denied: `s3-templates-list-brown-out.test.js`, `s3-templates-list-namespaces.test.js`, `s3-starters-sidecar-name.test.js`, and `s3-agent-assets-{dedup,ordering,sha256,direct-listing}.property.test.js`. They get the same spy |
| C9 | Deployed `test`: `AtlantisS3Buckets` empty, so `63klabs` is used; `63klabs` has only the tag key `isPublic` | **Unverifiable by reading** | Recorded by the issue on 2026-12-10. Re-checked read-only before deploy on `test` and, for the first time, on `beta` (Section 6.6, step P1). Prod cannot be checked by agents (Section 6.7) |
| C10 | A fail-closed check deployed as-is would stop `test` serving content | **Confirmed by reading, given C9, and this is now the planned outcome** (D5) | Every DAO skips a denied bucket (`s3-templates.js:412-421`). With one bucket configured, `list` returns `templates: []` plus an `errors` entry. The service then returns `ApiRequest.error` (`services/templates.js:80-85`), and cache-data does not store an unsuccessful fetch. What a caller sees depends on the cache (C20) |
| C11 | Read permissions cover every bucket in the account and any cross-account bucket that allows it | **Confirmed** | C5. Mitigated today by the service layer: caller `s3Buckets` filters are intersected with the configured list (`services/templates.js:55-66`, `:168-176`, `:277-285`; `services/starters.js:57-75`, `:156-165`; `services/agent-assets.js:52-72` rejects unconfigured names). The wide grant matters for code bugs and future callers, not current input |
| C12 | `// >!` comments state a check that does not happen | **Confirmed** | C3 |
| C13 | No known exploit; the bucket list is set by the deployer | **Confirmed** | C11. `namespace` input is validated (`utils/schema-validator.js:41-46`, `^[a-z0-9][a-z0-9-]*$`, max 63) |
| C14 | Fix: one implementation in `s3-common.js` using `GetBucketTaggingCommand` | **Feasible** | `s3-agent-assets.js` already calls `S3Common.checkBucketAccess` and `S3Common.getIndexedNamespaces` by property (`:236`, `:252`, `:392`, `:401`), so a Jest spy on `S3Common` works for all three DAOs once templates and starters call it the same way |
| C15 | Fix: scope IAM with `!Sub` over `AtlantisS3Buckets` | **Feasible with a different intrinsic** | CloudFormation cannot map over a list. A `!Join`/`!Sub`/`!Split` pattern builds the ARN list (Section 6.3). `CommaDelimitedList` members are space-trimmed and `AllowedPattern` applies to each member ([parameters](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/parameters-section-structure.html)). The empty list uses a condition (D8) |
| C16 | Open point: share `CacheTTLS3BucketList` for the tag cache | **That setting does nothing today** | The template sets `CACHE_TTL_S3_BUCKET_LIST` (`template.yml:901`); `settings.js:410` reads `TTL_S3_BUCKET_LIST`; and no code reads `settings.ttl` at all. Cache lifetimes are hard-coded per profile in `config/connections.js:24-33`, `:98`, and following (prod 1 h to 24 h, test 60 s). All ten `CacheTTL*` parameters are dead (spin-off S1) |
| C17 | (Not in the issue.) Brown-out partial results are dropped on the cache path | **Found by reading; needs a test against real cache-data** | The service wraps any result with `errors` as `ApiRequest.error` (`services/templates.js:80-85`). Commit `a651227` added two service tests that assert this wrapping (`tests/unit/services/templates-service.test.js`, "should return partialData and errors from the DAO when a bucket fails"), but they mock `CacheableDataAccess`, so no test runs cache-data's handling of it. On an unsuccessful fetch, cache-data extends the old entry or, with none, returns an empty body (`node_modules/@63klabs/cache-data/src/lib/dao-cache.js:3253-3257`, `:2835-2864`, package 1.4.1). Under enforcement this path runs on every refresh that touches an untagged bucket. It stays as is in v0.0.8 and is documented as a known limit (D14) |
| C18 | Open point: `atlantis-mcp:IndexPriority` is also unchecked | **Confirmed** | `getIndexedNamespaces` lists root prefixes with `Delimiter: '/'` and a TODO, in three copies (`s3-templates.js:43-75`, `s3-starters.js:41-62`, `s3-common.js:68-94`). A caller's `namespace` skips discovery (`s3-templates.js:425-427`, `:526-528`, `:712-714`). Namespace order decides which template `get` returns first (`s3-templates.js:530`) and which duplicate `list` keeps (`deduplicateTemplates`, `s3-templates.js:302-314`, `:487-488`; `deduplicateStarters`, `s3-starters.js:206-218`, `:373-374`). The placeholder `tests/unit/lambda/namespace-discovery.test.js` was deleted in `a651227`. In scope as order only (D10) |
| C19 | Handoff section: prune spec's skipped `IndexPriority` and `Allow` cases | **Confirmed** | Prune `VERIFICATION.md:172`, `:244`, `:258`, `:277-285`; prune `requirements.md:215`. Their disposition under D5 and D10 is in Section 4.2 |
| C20 | (Not in the issue.) What a caller sees for an untagged bucket after deploy | **Found by reading; needs runtime verification** | cache-data's error-extension default is 3600 s (`dao-cache.js:1344`), and `config/connections.js` sets no override. If a cache entry for the request exists from before the deploy, each failed refresh extends it by 1 h, so the stage keeps serving the pre-enforcement content. With no entry, the caller gets an empty result that is not cached. The agent records which case it sees (Section 6.6, P8). The Read function log is the reliable proof that enforcement runs (P9) |
| C21 | (Not in the issue.) The PostDeploy verifier and untagged buckets | **Found** | The only content check is `T1.1 list_templates returns template data`, severity advisory (`verify-deployment.js:1649`, `:3371-3420`). An advisory fail prints `WARN` and never changes the outcome (`:4063-4128`). So an untagged stage still ends `Outcome: passed` and the pipeline run succeeds. No core check reads template, starter, or asset content |
| C22 | (Not in the issue.) Tagging a bucket replaces its tags | **Confirmed** | `PutBucketTagging` "will overwrite any current tags the bucket already has", and a bucket with ABAC enabled must use `TagResource` instead ([PutBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketTagging.html)). The owner's tagging step must keep the existing `isPublic` tag (Section 6.7) |
| C23 | (Not in the issue.) Beta's gradual deployment and a denied bucket | **Confirmed by reading** | On PROD-type stages the Read function deploys gradually with `ReadLambdaErrorsAlarm` (Lambda `Errors` > 1 in 900 s) as the rollback alarm (`template.yml:834-840`, `:2295-2310`). A denied bucket is a brown-out entry, not a Lambda error, so it does not trip the alarm |

## 3. Current state

**Request path.** MCP `tools/call` → controller → service (`services/templates.js`, `starters.js`, `agent-assets.js`) → `CacheableDataAccess.getData` with a fetch function → DAO in `models/`. The service sets `conn.host` to the configured buckets, or to the caller's `s3Buckets` intersected with them. The DAO loops buckets in priority order, calls `checkBucketAccess`, discovers namespaces, lists or gets objects, and collects per-bucket `errors` (brown-out). The S3 client is `AWS.s3.client` from `@63klabs/cache-data`, which also carries X-Ray capture (`template.yml:918-921`).

**Why the stub exists.** The TODO in each copy says "when permissions are configured". `s3:GetBucketTagging` has been in the role since `5ec1235f` (2026-02-24), so that precondition has been met for months. `s3-common.js` was added in `35eeb581` (agent assets, 0-0-6) as a deliberate copy so the template and starter DAOs and their tests stayed unchanged. The lint spec (`0-0-8-lint-indent-and-code-style` D10, `requirements.md:259`) explicitly left the behavior alone and spun off this issue.

**Who owns the buckets and tags.** This repository creates no template bucket: `template.yml` has no `AWS::S3::Bucket`, and `AtlantisS3Buckets` takes names of existing buckets. The pipeline and network stacks are Atlantis platform templates and are not part of the bucket list either. `63klabs` belongs to the 63Klabs organization and serves other Atlantis deployments too. Which account owns it is not visible from the code; step P1 checks it read-only (D11). So:
- The bucket list per stage lives in the organization's SAM configuration repository (the test stack's value comes from there or from the template default, since `template-configuration.json` does not set it). Agents read the deployed value for `test` and `beta` from `describe-stacks`.
- Bucket tags and bucket policies belong to the bucket owner. Changing them is a human-only task (D1), and this plan proposes no edit to any Atlantis platform template.

**Cross-account effect.** Reading another account's bucket tags needs `s3:GetBucketTagging` granted in that bucket's policy, and a grant of object read access does not cover it ([GetBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetBucketTagging.html)). With enforcement (D5) and fail-closed errors (D6), a deployment whose Read role cannot read a bucket's tags serves nothing from that bucket. That includes any other organization's deployment that uses the code default `63klabs` once it upgrades to v0.0.8, unless the `63klabs` bucket policy grants the tag read. The owner adds that grant before release, for the principals the policy already lets read objects (D16, Section 6.7). IAM's policy simulator cannot evaluate a bucket policy for a role principal ("Simulation of resource-based policies isn't supported for IAM roles", [SimulatePrincipalPolicy](https://docs.aws.amazon.com/IAM/latest/APIReference/API_SimulatePrincipalPolicy.html)), so the agent's re-check combines a structural read of the policy with the stages' own logs and live calls (Phase R, R5).

**IAM.** `ReadLambdaExecutionRole` (`template.yml:1965`, role name `${Prefix}-${ProjectId}-${StageId}-ReadExecutionRole` at `:1968`) has an inline `S3ReadOnlyAccess` statement on `*`. It also attaches the cache-data storage stack's managed policy when `HasCacheDataStorageStack` (`:609`, `:1984`), which covers the cache bucket. `ReadLambdaExecRoleIncludeManagedPolicyArns` (`:332`, `:610`) lets operators add policies, for example for special cross-account cases.

**Post-deploy verifier.** `05-verify-deployment.sh` runs `T1.1 list_templates returns template data` as an advisory check (C21). It passes on any non-null JSON, so a response with zero templates and an `errors` list still passes, and a failing `T1.1` only adds a warning. The verification loop below adds its own content and log checks.

## 4. Review

### 4.1 Security

- **Trust boundary.** API callers cannot reach an unconfigured bucket (C11). The deployer sets the list. The tag adds bucket-owner consent on top of that list. It is a second, owner-side switch, not a defence against callers.
- **Least privilege.** The main security gain of this change is scoping `S3ReadOnlyAccess` to the configured bucket ARNs. After that, a code bug cannot read other buckets in the account or public buckets elsewhere. Split the statement so the bucket actions use bucket ARNs and the object actions use `bucket/*` ARNs (Section 6.3).
- **Fail closed (D5, D6).** Deny on a missing tag, a value other than `true`, `NoSuchTagSet`, `AccessDenied`, and any other error. `NoSuchTagSet` and `AccessDenied` results are cached as denied; transient errors deny for that request only and are not cached. A denied bucket is skipped (brown-out) in the DAO. On the cache path the other buckets' results can still be lost (C17), a documented limit of v0.0.8 (D14). The cache key space is the configured list only, because services filter caller input first. So a caller cannot grow the cache or force tag reads on arbitrary names.
- **Switch-off delay.** A removed tag stops new fetches after the tag cache TTL (D7). Content already in the service cache can keep being served: up to the profile TTL, and longer when each failed refresh extends the entry by 1 h (C20). This spec does not close that gap. It documents it as a known limit, and the fix is spin-off S5 (D14).
- **Logs.** Log the bucket name (already logged today) and a reason code (`tag-missing`, `tag-not-true`, `no-tag-set`, `access-denied`, or the error name). Do not log other tag keys or values, including `IndexPriority`. The caller-facing `errors` entry stays `Bucket access not allowed`. Keep the phrase `does not have atlantis-mcp:Allow=true tag` in the DAO warning, because the Insights query (`cloudwatch-insights-queries.json:50`) depends on it. The brown-out property test checks only `Bucket access not allowed` and a warning that contains the bucket name (`s3-agent-assets-brownout.property.test.js:364-367`).
- **`IndexPriority` input.** The tag value is set by the bucket owner, not by callers. Parse it defensively: split on commas, trim, drop empty entries and any entry that fails the namespace pattern (`^[a-z0-9][a-z0-9-]*$`, max 63, `utils/schema-validator.js:41-46`), keep the first occurrence of duplicates. A malformed value never fails the request; it only loses ordering.
- **Misleading security comments.** Rewrite the `// >!` comments and docstrings to state the real behavior.
- **Disclosure.** Not an exploitable weakness. The template with `*` is already public on GitHub. No special handling of ISSUE or PLAN text is needed.
- **Public tag values on `63klabs` (D16).** If `63klabs` allows public object reads, the grant makes its tag keys and values readable by anyone: `isPublic`, `atlantis-mcp:Allow`, and any `atlantis-mcp:IndexPriority`. None of them is sensitive. The owner accepted this with Q11 = A.
- **Spin-off issues are public (D15).** The drafts pass the pre-commit scan before `gh issue create`, and contain no stage-file values, stage resource names, or exploit detail.
- **Secrets during verification.** D3 and D17 govern: each command clears every stage variable, then loads the one stage file it targets, and values are never printed. Neither `TEST_MCP_API_KEY` nor `BETA_MCP_API_KEY` is needed by any step (Section 6.6). No Cognito access is needed (D13).

### 4.2 Software engineering

- **One implementation.** Remove the private `checkBucketAccess` and `getIndexedNamespaces` from `s3-templates.js` and `s3-starters.js` and their exports (`:821`, `:510`, and the `getIndexedNamespaces` entries). Callers use `S3Common.checkBucketAccess(bucket)` and `S3Common.getIndexedNamespaces(bucket)` by property access, as `s3-agent-assets.js` does, so tests can spy on them. The callers' signatures and brown-out flow stay as they are.
- **Shape in `s3-common.js`.**
  - `getBucketAccessTags(bucket)` sends `GetBucketTaggingCommand` through `AWS.s3.client`. It returns the `atlantis-mcp:*` tags as a map, or a reason when there are none. It is cached per container (D7).
  - `isAccessAllowed(tags)` is a pure function: allowed when `atlantis-mcp:Allow`, trimmed, equals `true` without regard to case.
  - `checkBucketAccess(bucket)` returns `false` for a denied bucket and `true` otherwise. There is no mode (D5). The reason code is logged once per tag-cache fill, when the tag set is read from S3, not on cache hits. The DAO warning with the bucket name is logged on every skip, so it appears once per request that reaches an untagged bucket, because a failed fetch is not cached (D20).
  - `parseIndexPriority(value)` and `orderNamespaces(discovered, priority)` are pure functions. Listed namespaces that exist in the discovered root prefixes come first, in tag order. The rest follow in S3 order. Listed names with no matching prefix are ignored. A missing or empty tag keeps S3 order (D10).
  - `getIndexedNamespaces(bucket)` keeps root-prefix discovery and applies `orderNamespaces` with the cached tag map, so it adds no S3 call.
  - Inside `s3-common.js`, `checkBucketAccess` and `getIndexedNamespaces` call `getBucketAccessTags` through the exported object, so one spy covers both. A `TestHarness` (steering `test-harness-for-private-classes-and-methods.md`) exposes a cache reset for tests.
- **Tests to change.** See C7 and C8. Each ordered-reply DAO test file gets `jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' })` in `beforeEach`, restored in `afterEach`, so its reply order is unchanged and both the access check and namespace ordering see an allowed bucket with no priority. `s3-common.test.js` gets the real cases. `s3-templates-dao.test.js:343-390` and the equivalence tests in `s3-common.test.js:67-86`, `:135-170` are removed with the private copies.
- **Tests to add (Jest, `.test.js` like the rest of `read-function`).**
  - In `s3-common.test.js`: tagged `true`; `TRUE` with spaces; `false`; key missing; `NoSuchTagSet`; `AccessDenied`; throttling (denied, not cached); a cache hit within the TTL; expiry. These cover the five handed-off `15.6.1` `Allow` cases.
  - `IndexPriority` ordering: listed first in tag order; unlisted after in S3 order; listed but absent ignored; missing tag keeps S3 order; malformed entries dropped. Handed-off cases: `15.6.2` "index namespaces listed", "single namespace", and `15.2.5` are adapted to ordering; "respect priority order" is kept; "return empty array when IndexPriority tag is missing" is dropped because a missing tag now keeps discovery (D10).
  - A DAO-level test that two namespaces holding the same template name return the higher-priority one from `get` and keep it in `list`.
  - Fast-check properties for `isAccessAllowed` and for `orderNamespaces` (output is a permutation of the input; listed names keep tag order), each with bounded `numRuns` and no child processes.
  - An architecture test `tests/unit/architecture/s3-read-access.test.js` in the style of `users-table-access.test.js`. It asserts that `S3ReadOnlyAccess` has no `*` resource, that it resolves to the expected ARNs for a sample list and for the empty list, and that the template's fallback bucket equals the `settings.js` default.
- **Brown-out with real cache-data (D9, D14).** A unit test that drives `Services.Templates.list` with the real `CacheableDataAccess` settles C17 and C20. It may need cache-data's DynamoDB and S3 layers mocked. Effort S to M. Its result goes into `VERIFICATION.md`, and decides whether the S5 draft is written: S5 is filed if the test confirms C17 or C20, and covers whichever it confirmed (D18). It does not change the documented limits: those are written either way, worded from what the test shows.
- **Documentation.** User-facing docs change in `README.md`, `ARCHITECTURE.md`, `template.yml:322`, `multiple-s3-buckets.md`, `s3-bucket-tagging.md`, `cloudformation-parameters.md`, `agent-asset-layout.md`, `docs/admin-ops/deployment/README.md` (`:366-377`, `:430-431`), `self-hosting.md` (`:148-158`), and `docs/end-user/troubleshooting/README.md` (`:486-526`). They state that the `Allow` tag is enforced and fails closed, that cross-account buckets must grant `s3:GetBucketTagging` in their bucket policy, that `IndexPriority` orders namespaces and filters nothing, that tagging with `put-bucket-tagging` replaces all tags (C22), and the IAM scoping. `s3-bucket-tagging.md` loses its "Required", "Only namespaces listed are indexed", and "Bucket has no namespaces in IndexPriority tag" text. The two `put-bucket-tagging` examples drop "required" from `IndexPriority` and warn that existing tags must be included.
- **Known limits (D14).** Two limits are documented, in `README.md` (user-facing), `s3-bucket-tagging.md` and `multiple-s3-buckets.md` (admin), and `docs/end-user/troubleshooting/README.md` (callers):
  1. **Lost results from tagged buckets.** While any configured bucket is untagged, a list that also covers tagged buckets can return the previous cached result (extended by 1 h on each failed refresh) or an empty result, instead of the tagged buckets' items with `partialData: true`. Operators avoid it by tagging every configured bucket. The end-user troubleshooting page stops promising `partialData: true` for a missing tag.
  2. **Switch-off delay.** Removing the tag stops new reads after the tag cache TTL (60 s on non-production stages, 300 s on production), but content already cached for a request can keep being served for the profile cache TTL (up to 1 h for lists and 24 h for template content on production, `connections.js:98`, `:111`) and longer while each failed refresh extends the entry by 1 h (C20). To cut a bucket off at once, operators remove it from `AtlantisS3Buckets` and deploy. The bucket list is part of the cache key (`services/templates.js:66`), so the next request fetches fresh, and the IAM scoping then also denies the bucket.
  - Each limit links the S5 issue once it is filed (D15), but only if I5 confirmed that limit's behavior (C17 for limit 1, C20 for limit 2). A limit I5 did not confirm is reworded to what the test showed and carries no link. If I5 confirms neither, S5 is not filed (D18).
- **CHANGELOG.md.** Add v0.0.8 entries in the final task, after re-checking the `(unreleased)` heading (`changelog-convention-application.md:49`):
  - **Security**: the IAM scoping.
  - **Breaking Changes**: enforcement. Operators must tag every configured bucket, and buckets in another account must grant `s3:GetBucketTagging` in their bucket policy, before upgrading. For the default bucket `63klabs`, the entry says the grant is in place only if Phase R5 confirmed it; otherwise it says deployments in other accounts lose `63klabs` content until the grant is added. A **Known limits** sub-bullet states both limits above in one sentence each and links the S5 issue.
  - **Changed**: `IndexPriority` ordering.
  - The S5 issue is a plain link in the Known limits sub-bullet, not an `addresses` reference, because this change does not fix it. Issue URLs come from `ISSUE-DRAFTS.md` (D15), never from a guess.

### 4.3 Cloud engineering

- **Where it lands.** Lambda code (Read function) and the Read role's inline policy. The policy update is in-place (no replacement). No new parameter.
- **Request cost.** With a per-container cache, the check costs one `GetBucketTagging` per configured bucket per container per TTL, shared by the access check and namespace ordering. Without the cache, `list_agent_assets` would make types × buckets calls per request (C3).
- **Region.** The S3 client is regional. Buckets in another region already fail `ListObjectsV2` with a redirect today, and `GetBucketTagging` adds nothing new there (note only).
- **Stages.** Enforcement applies to every stage at once. `test` and `beta` lose content from untagged buckets after deploy until the owner tags them (D5, Section 6.6). Beta is PROD-type: gradual deployment with `ReadLambdaErrorsAlarm`, which a denied bucket does not trip (C23), production log level, and the 300 s tag TTL. IAM scoping uses the same parameter as the code, so the code and the policy cannot disagree. The one exception is the empty list, covered by D8.
- **Namespace order on existing buckets.** A bucket that already carries `IndexPriority` (the docs told operators to set it) changes order on deploy, which can change which duplicate template `get` and `list` return (C18). P1 records which configured buckets have the key.
- **Observability.** The DAO warning appears once per request that reaches a denied bucket, and the reason code once per tag-cache fill (D20). Both show operators which buckets lack the tag. The existing Insights query already matches it.
- **Effect delay.** A tag change takes effect after the tag cache TTL plus the service cache TTL: up to 1 h for lists and 24 h for template content in prod (`connections.js:98`, `:111`), and possibly longer for a removed tag (C20). Document it.
- **Rollback.** The operational fix for a stage that lost content is the owner tagging its buckets, which needs no deploy. A code rollback is a revert on `dev` pushed through `test` and `beta`.
- **Cache bucket access in one configuration.** When both `CacheDataDynamoDbTableName` and `CacheDataS3BucketName` are set, the managed policy is not attached (`:609`). Today the cache bucket is then readable only through the `*` statement and is never writable. Scoping removes the read. That configuration is already broken for writes, and `template-configuration.json` uses neither name (spin-off S3).

## 5. Gaps and observations

- **External deployers.** Enforcement plus fail-closed errors makes v0.0.8 breaking for any deployment with untagged buckets, and for any cross-account reader of `63klabs` unless its bucket policy grants the tag read. The owner adds that grant before release (D16). If the `63klabs` policy does not already allow object reads to other accounts, there is nothing to mirror, those deployments could not read `63klabs` before either, and no statement is added.
- **Beta bucket list and tags.** Unknown until P1 on `beta`, which agents may now run. Prod's list and tags stay unknown to agents; the maintainer checks them before merging to `main` (Section 6.7).
- **Inherited stage variables (D17).** On 2026-12-11 the agent shell inherited twelve stage variable names from the IDE environment, with values equal to `.env-beta` (compared in a subshell, nothing printed): the eleven shared names and `BETA_MCP_API_KEY`. `TEST_MCP_API_KEY` and `AGENT_TEST_EMAIL` were not set. So a command that forgets to load a file silently targets `beta`, a PROD-type stage, and a command that loads `.env-test` alone still carries `BETA_MCP_API_KEY`. The same comparison showed `CLOUDFRONT_DIST_ARN` equal in both files while `CLOUDFRONT_DOMAIN` differs. This plan uses `CLOUDFRONT_DIST_ARN` only in the pre-commit scan, so it changes nothing here; the owner may want to confirm the `.env-test` value.
- **`AGENT_TEST_EMAIL`.** New in `.env-test`. This spec does not use it. D17 unsets it and the pre-commit scan checks it for `.env-test`.
- **How `test` gets its empty value.** Either the template default applies, or the pipeline passes an explicit `""`. With D8 it does not matter.
- **Live `tools/call` without a key.** The plan assumes that unkeyed `tools/call` works on the public tier. Earlier specs sent only `server/discover` and `tools/list` without a key (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md:59`). Needs runtime verification in step P8. The fallback is the verifier's `T1.1` plus the log checks in P9.
- **What an untagged stage serves.** Stale cached content or an empty result (C20). Runtime verification in P8, with P9 as the proof that enforcement runs.
- **Tests and docs affected.** Listed in C1, C7, C8, and Section 4.2.
- **Working tree.** At `3e93dfe` the working tree has uncommitted edits to this `PLAN.md`, to `TODO.md`, and to two other specs' `PLAN.md` files (`0-0-8-rate-limit-record-shared-across-tiers`, `0-0-8-version-scoped-rollback-alarms`). Agents never stage other specs' files or `TODO.md`, and the push procedure avoids switching branches (Section 6.6).
- **Concurrent change seen during the first review.** The three read-function test deletions seen staged on 2026-12-11 landed in `a651227` (`brown-out-support.test.js`, `multi-bucket-handling.test.js`, `namespace-discovery.test.js`), together with two new partial-data tests in `templates-service.test.js`. C17 and C18 now cite the current files. The implementing agent still commits with explicit paths only (`git commit -- <paths>`, or after checking `git diff --cached --stat`), so another agent's staged changes are not swept in. `requirements.md` re-checks the test list against `dev` before it is written.

## 6. Proposed approach

### 6.1 Code (`application-infrastructure/src/lambda/read-function`)

1. `models/s3-common.js`: add `getBucketAccessTags`, `isAccessAllowed`, `parseIndexPriority`, `orderNamespaces`, the enforcing `checkBucketAccess`, and the ordering in `getIndexedNamespaces` (Section 4.2). Fail closed on every error; cache `NoSuchTagSet` and `AccessDenied` as denied; do not cache transient errors (D6). Cache tag maps per container for 300 s when `IS_PRODUCTION` and 60 s otherwise, following `connections.js:24-33` (D7). Change the error log to `operation: 'GetBucketTagging'` with no `key`. Rewrite the module header, which now says the copies are intentional.
2. `models/s3-templates.js`, `models/s3-starters.js`: delete the private `checkBucketAccess` and `getIndexedNamespaces` and their exports, import `S3Common`, and call both through it. Correct the `// >!` comments and file headers ("Bucket access validation via tags").
3. `models/s3-agent-assets.js`: comment and docstring corrections only.
4. `config/settings.js`: no new setting. Leave the dead TTL block alone (S1).

### 6.2 Rollout across stages (D5)

- The change ships to `test`, then `beta`, without waiting for tags. Each stage is expected to lose content from its untagged buckets until the owner tags them.
- The agent records each stage's configured buckets and tag state before deploy (P1), proves enforcement after deploy (P7 to P9), and re-checks after the owner tags (R1 to R4).
- Agents push only to `dev`, `test`, and `beta`, never `main`. The maintainer merges to `main` when the release is ready, outside this spec. The plan's readiness signal for that merge is R1 to R5 passing on both `test` and `beta`, prod's buckets tagged, and the `63klabs` grant in place (Section 6.7).

### 6.3 Template (`application-infrastructure/template.yml`)

- **Bucket name pattern.** Add `AllowedPattern: "^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$|^$"` to `AtlantisS3Buckets` (it applies per member), so every ARN built from it is a valid bucket ARN. The `^$` branch keeps the empty default valid. A trailing comma yields an `arn:aws:s3:::` entry, which names no bucket and widens nothing.
- **Condition.** Add `HasAtlantisS3Buckets: !Not [!Equals [!Join ['', !Ref AtlantisS3Buckets], '']]`.
- **Replace `S3ReadOnlyAccess` with two statements.** Keep the Sid prefix and add `# >!` comments.
  - `S3ReadOnlyBucketAccess`: `s3:ListBucket`, `s3:ListBucketVersions`, `s3:GetBucketTagging` on the bucket ARNs.
  - `S3ReadOnlyObjectAccess`: `s3:GetObject`, `s3:GetObjectVersion` on the object ARNs.
  - Sketch for the bucket ARNs. The object ARNs use the same pattern with `/*` added.
    ```yaml
    Resource: !If
      - HasAtlantisS3Buckets
      - !Split
        - ","
        - !Sub
          - "arn:aws:s3:::${BucketArns}"
          - BucketArns: !Join [",arn:aws:s3:::", !Ref AtlantisS3Buckets]
      - - "arn:aws:s3:::63klabs"   # >! Mirrors the settings.js default; an architecture test keeps them equal (D8)
    ```
- **Description.** Correct the `AtlantisS3Buckets` description (`:322`) to say the tag is enforced and cross-account buckets must grant `s3:GetBucketTagging`.

### 6.4 Tests

As in Section 4.2. Rules from the workspace steering apply: Jest only; run the Jest binary directly with a `timeout`; `numRuns` at most 100 for the pure properties, and no child processes; restore spies and env in `afterEach`.

### 6.5 Documentation and spin-off drafts

- Documentation as in Section 4.2 (C1 list). The final task also updates `ARCHITECTURE.md`, `docs/admin-ops`, and `CHANGELOG.md`, following AGENTS.md section 9. `DEPLOYMENT.md` has no bucket-tag content, so it does not change.
- **Spin-off drafts (D12).** An execution-phase task writes `ISSUE-DRAFTS.md` in this spec directory, following the format of `0-0-7-rate-limit-client-ip-spoofing/ISSUE-DRAFTS.md`: one draft each for S1, S3, and S4, and for S5 only if the I5 test confirms C17 or C20 (D18). The S5 draft describes only the behaviors I5 confirmed. The drafts contain no account IDs, stack names, endpoints, other stage-file values, stage resource names (no names built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID`, not even as expressions), or exploit detail.
- **Submitting the spin-offs (D15).** After the drafts are committed (so the pre-commit scan has passed on them), the agent submits each one as the logged-in `gh` user:
  1. Check `gh auth status` succeeds. If it fails or the sandbox refuses `gh`, stop submitting and hand the drafts to the owner (Section 6.7).
  2. Before each create, skip a draft that already has a URL recorded in `ISSUE-DRAFTS.md`, and check `gh issue list -R 63Klabs/atlantis-mcp --state all --search "<draft title> in:title"` for an existing issue with the same title. If one exists, record its URL instead of creating a duplicate.
  3. `gh issue create -R 63Klabs/atlantis-mcp --title "<draft title>" --body-file <tmp file>`, where the body is the draft's body copied to a `mktemp` file outside the repository. No `--label`, `--assignee`, or `--project`. One call per draft.
  4. Record the returned URL at the top of `ISSUE-DRAFTS.md` right after each create, so a rerun does not file twice. Re-run the pre-commit scan, commit `ISSUE-DRAFTS.md` on `dev`, and push `dev` only.
  - `gh issue create` is the only GitHub write this spec makes. No issue is created during planning.

### 6.6 Autonomous execution and verification

D1, D2, D3, D11, D13, D15, D16, and D17 govern this section. `requirements.md` and `tasks.md` must carry it forward in full. It reuses `0-0-8-revive-postdeploy-tests` (PLAN Section 6.6; requirements 10, 11.6, O2) and `0-0-8-prune-tests-and-ensure-automation` (PLAN Section 6.10, L1), extended to two stages with one stage file each.

**Authority (D1).**

| Allowed without asking | Not allowed |
|------------------------|-------------|
| Commit on `dev`; push `dev` to `origin`; fast-forward `test` to `dev` and push it to `origin`; after `test` passes its gate, fast-forward `beta` to the verified `test` commit and push it to `origin`. These three branches are the only ones agents push | Any push, merge, or commit to `main` on any remote (the maintainer merges to `main` outside this spec); any `git push` to the `github` remote; force push; rebase, amend, or reset of pushed commits; `git add -A` or `git add .`; staging `TODO.md`, `.env-test`, `.env-beta`, or other specs' files |
| Read-only AWS on `test` and `beta`, each with its own stage file and `--profile "$PROFILE" --region "$REGION"`: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resource` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack; `cloudwatch describe-alarms` for `ReadLambdaErrorsAlarm` on `beta` | Any AWS create, put, update, delete, start, retry, stop, or deploy call; SSM or Secrets Manager reads; CloudFront invalidation |
| Read-only S3 and IAM calls on both stages (D11, D16): `s3api get-bucket-tagging` with a `--query` that returns only tag keys and the `atlantis-mcp:Allow` value; `s3api head-bucket --expected-bucket-owner`; `s3api get-bucket-policy` and `s3api get-bucket-policy-status` on `63klabs` only, output to a `mktemp` file read with `jq` for booleans and counts; `iam get-role-policy` on the stage's Read role; `iam simulate-principal-policy` | `put-bucket-tagging`, `delete-bucket-tagging`, `TagResource`, `put-bucket-policy`, `delete-bucket-policy`, or any other bucket policy change (owner only, Section 6.7) |
| `gh auth status`, `gh issue list`, and `gh issue create -R 63Klabs/atlantis-mcp` for the spin-off drafts only (D15, Section 6.5) | Any other `gh` write: comments, edits, labels, closing, pull requests, releases |
| HTTPS to `https://${CLOUDFRONT_DOMAIN}` and unkeyed MCP requests to `MCP_ENDPOINT` of the stage being checked, at most 6 per pipeline run and at most 6 per re-check, that is the 3 R4 calls plus at most one retry of each (D19; the public tier allows 50 per hour per IP) | Any request that carries `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`; any Cognito call (D13) |

**Loading the stage files (D3, D17).**
- `.env-test` holds the `test` values and `.env-beta` the `beta` values. Both are git-ignored (`.gitignore:2`).
- The agent shell inherits stage variables from the IDE environment (Section 5). So every command that needs a stage value starts with the clean-stage prefix, which unsets every stage variable name from both files, and then loads the one file for the stage it targets, inside that same command:
  ```bash
  unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; <command>
  ```
  or the same prefix with `. ./.env-beta`. This document calls the `unset` list the **stage variable list** (fourteen names) and the whole prefix the **clean-stage prefix**. Every command template in this plan that mentions a stage file uses it, even where a step is written in short form ("loads `.env-test` only").
- If either file gains a variable name, add it to the stage variable list before the next stage command. The executing agent checks this at the start of each phase by listing the names in both files (names only, never values) and comparing them with the list.
- Run from the repository root with tracing off. Never use `set -x`.
- Never load both files in one command, so a beta value cannot reach a test command or the reverse. No separate `export NAME=value` step, and no variable carried from one tool call to the next.
- Derived shell variables (for example `PIPELINE_NAME="${PIPELINE_ARN##*:}"`, or the account ID as the fifth `:` field of `PIPELINE_ARN`) are set inside the same command, after the file is loaded.
- Every AWS CLI call passes `--profile "$PROFILE" --region "$REGION"`, and uses `--query` so it returns only the fields the step needs.
- Example:
  ```bash
  unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-beta; set +a; aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" --profile "$PROFILE" --region "$REGION" --query "Stacks[0].StackStatus" --output text
  ```
- No stage-file value is printed, echoed, logged, committed, or written into a spec file, test output, `ISSUE-DRAFTS.md`, or `VERIFICATION.md`. Never run `echo`, `cat`, `env`, or `printenv` on these variables. Records refer to variables by name and to stages as `test` and `beta`. Names built from them are written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, and account IDs as `<account-id>`.
- HTTP response bodies and AWS outputs that could hold values go to `mktemp` files outside the repository. They are read with `jq` for counts or keys only, and then deleted.
- Neither API key is needed. Keyed paths are covered by the PostDeploy verifier's `S2.1` to `S2.3` checks. If a keyed check is wanted, it is a human task (Section 6.7).

**Pre-commit scan.** Before each commit, run the scan from revive Requirement 11.6 (O2) twice, once per stage file, each in its own command that starts with the clean-stage prefix for that file (never both files in one command). It scans the added lines of `git diff --cached --no-renames` and the commit message. The values checked are `PIPELINE_ARN`, the account ID (fifth field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`, plus `TEST_MCP_API_KEY` and `AGENT_TEST_EMAIL` for `.env-test` and `BETA_MCP_API_KEY` for `.env-beta`. Compare them as fixed strings, print only the stage, variable name, and file of a match, and skip empty values (report them by name). `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` are not scanned on their own. A match blocks the commit. The bucket name `63klabs` is public and already in the code, so it is not scanned.

**Local gate before each push.**
- Check for stray Jest processes first (`ps aux | grep -E "jest|node.*test" | grep -v grep`). Leave other agents' processes alone.
- In `read-function`, run `timeout 300s npm run lint` and `timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`.
- In `tests/repo-checks`, run its Jest binary the same way.
- Parse `template.yml` with the architecture test. If `sam validate --lint` works offline, run it too; skip it if it needs AWS. Record the suite and test counts as the baseline.
- Mutation spot checks, each reverted with `git restore` on a file with no other uncommitted change:
  - Make `isAccessAllowed` return `true`: the unit tests fail.
  - Make `orderNamespaces` return its input unchanged: the ordering tests fail.
  - Put `arn:aws:s3:::*` back: the architecture test fails.
  - Change the template fallback bucket: the architecture test fails.

**Expected results while buckets are untagged.** These are the planned outcome of D5 on `test` and `beta`, not failures, and never trigger a corrective push:

| Check | Expected for a bucket without `atlantis-mcp:Allow=true` |
|-------|----------------------------------------------------------|
| Pipeline execution and PostDeploy outcome | `Succeeded`; `[05-verify-deployment]` `Outcome: passed`; `T1.1` may print `WARN` (advisory, C21) |
| Read function log | One or more `does not have atlantis-mcp:Allow=true tag` warnings per untagged bucket, one per request that reaches the DAO, and one reason code per bucket per container per tag-cache fill (D20). The reason is `tag-missing`, `tag-not-true`, or `no-tag-set` for a same-account bucket, or `access-denied` for a bucket in another account without a bucket-policy grant; cache-data lines `Not successful in getting data from original source for cache. Extending cache expires.` |
| Unkeyed `list_templates`, `list_starters`, `list_agent_assets` | Either the pre-deploy content (a stale cache entry extended by 1 h, C20) or an empty result with `errors`. The agent records which. If the stage has a tagged bucket too, its items may be missing (C17, a documented limit under D14) |
| Beta `ReadLambdaErrorsAlarm` | Stays `OK` or `INSUFFICIENT_DATA` (C23) |

These **are** failures of this change and count toward the corrective-push cap: a build, lint, or test failure; a stack update failure or a gradual-deployment rollback; a core verifier failure; a Lambda error or unhandled exception in the Read function; `AccessDenied` on `ListObjectsV2`, `ListObjectVersions`, or `GetObject` for a configured bucket; `AccessDenied` on `GetBucketTagging` for a bucket that P1 showed is in the stage's own account (that points at the IAM scoping); a tagged bucket being denied; any S3 resource of `*` in the deployed role policy.

**Phase T: `test`.** Every command in this phase starts with the clean-stage prefix and loads `.env-test` only (D17).
- **P1. Baseline, read-only, before the push.**
  - `describe-stacks` with a `--query` for the `AtlantisS3Buckets` parameter value. Record "empty, `63klabs` used" or "set, N buckets", and name only buckets that already appear in the code or docs (`63klabs`); others as `bucket-1`, `bucket-2` in list order.
  - For each configured bucket: `s3api get-bucket-tagging` with `--query` for the tag keys and the `atlantis-mcp:Allow` value. Record whether `atlantis-mcp:Allow` is present and equals `true`, and whether `atlantis-mcp:IndexPriority` is present (not its value). `NoSuchTagSet` and `AccessDenied` are recorded as such.
  - `head-bucket --expected-bucket-owner <account from PIPELINE_ARN>`. Record only "same account" or "other account".
  - **`63klabs` policy baseline (D16), only if `63klabs` is configured on the stage.** `s3api get-bucket-policy --bucket 63klabs --query Policy --output text` to a `mktemp` file, and `s3api get-bucket-policy-status --bucket 63klabs --query PolicyStatus.IsPublic`. Read the file with `jq` and record only: policy readable (yes, `NoSuchBucketPolicy`, or `AccessDenied`); statement count; whether an `Allow` statement grants an object read (`s3:GetObject`, `s3:Get*`, or `s3:*`) on `arn:aws:s3:::63klabs/*`; whether an `Allow` statement grants `s3:GetBucketTagging` on `arn:aws:s3:::63klabs`; and `IsPublic`. Delete the file. `AccessDenied` is expected when the bucket is in another account and is recorded, not treated as a failure.
- **P2. Idle check.** Run `list-pipeline-executions`. If the newest execution is `InProgress` or `Stopping`, poll every 60 s for up to 30 min, then stop and report.
- **P3. Ride-along check.** After `git fetch origin`, `git log --oneline origin/test..dev` may list only this spec's commits, or commits whose test-stage verification is recorded in their own spec. Otherwise stop and report.
- **P4. Push.**
  1. `git push origin dev`.
  2. `git push origin dev:test`. This is a fast-forward of `test` to `dev`. Without force, `origin` rejects anything that is not a fast-forward, and no branch switch is needed, so uncommitted files stay untouched.
  3. `git fetch origin test:test` updates the local branch.
  - On a rejection, stop and report. Do not pull and retry.
  - If the sandbox refuses `git push`, stop with the commits ready and the exact commands for the owner (Section 6.7). Resume at P5 after the owner pushes.
- **P5. Poll.**
  - Find the execution whose `sourceRevisions[0].revisionId` equals the pushed SHA: poll every 30 s for up to 5 min.
  - Then poll `get-pipeline-execution` every 60 s for up to 30 min. Normal runs take 7 to 9 min.
  - If the execution is `Superseded`, follow the newer execution only if it contains the SHA. Otherwise stop and report.
- **P6. Build and PostDeploy logs.**
  - Get the build IDs with `list-action-executions`, then the phases with `batch-get-builds`.
  - With narrow `filter-log-events` patterns, copy only these lines into the record: read-function's `Processing`, lint, `Test Suites:`, and `Tests:` lines (equal to the local baseline, no `failed` count); `[04-consolidate-and-deploy] INFO: Deployment complete`; and `[05-verify-deployment]` `Outcome: passed` with its counts, including the `T1.1` line.
- **P7. Stack and IAM.**
  - `describe-stacks` shows `UPDATE_COMPLETE`.
  - `iam get-role-policy` on `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, policy `ReadLambdaResourceAccessPolicies`, queried through `jq` for "any S3 resource equal to `*` or `*/*`". The expected result is none. Record only true or false.
  - `iam simulate-principal-policy` for `s3:GetObject` and `s3:GetBucketTagging` on each configured bucket gives `allowed`.
  - The same calls on an invented bucket ARN give `implicitDeny`.
- **P8. Live MCP.** Unkeyed requests in the same legacy-revision form as revive's `server/discover`, at most 4 in this step:
  - `server/discover` returns 200.
  - `tools/call` for `list_templates`, `list_starters`, and `list_agent_assets`, each recorded as status code, item count, `errors` count, and `partialData`. Compare with the expected-results table: content for tagged buckets, stale or empty for untagged ones.
  - If unkeyed `tools/call` is refused (401 or 403, or a tier error), record that, skip the three calls, and rely on `T1.1` and P9.
- **P9. Read function log.**
  - Get the log group's physical ID from `describe-stack-resource` for `ReadLambdaLogGroup`.
  - Run `filter-log-events` from the push time for `does not have atlantis-mcp:Allow=true tag`, the reason codes, `Extending cache expires`, and `AccessDenied`. Match each untagged bucket from P1 to its expected reason, and confirm no failure from the list above.
  - Copy only the matched message text, with the account ID masked and non-public bucket names replaced by their P1 labels.
- **Test gate.** `beta` is promoted only when P5 to P9 match the expected results and show none of the failures above.

**Phase B: `beta`.** Every command in this phase starts with the clean-stage prefix and loads `.env-beta` only (D17). Beta is a PROD-type environment.
- **B1. Baseline.** P1 on `beta`. Done before the `beta` push, and may run in parallel with Phase T because it is read-only.
- **B2. Idle and ride-along checks.** P2 on the beta pipeline. After `git fetch origin`, `git log --oneline origin/beta..<verified test SHA>` may list only this spec's commits, or commits whose own spec records a passed `test` verification. Otherwise stop and report.
- **B3. Push.** `git push origin <verified test SHA>:refs/heads/beta`, the exact commit that passed the test gate, not whatever `test` points at now. Without force this is a fast-forward only. Then `git fetch origin beta:beta`. Rejections and sandbox refusals are handled as in P4.
- **B4. Poll.** As P5, with up to 45 min for the second poll, because the gradual deployment adds time on PROD-type stages.
- **B5 to B8.** P6 to P9 against `beta`. B5 also confirms the Deploy action completed without a gradual-deployment rollback (`describe-stack-events` shows no `UPDATE_ROLLBACK_*` for the application stack). B6 also reads `cloudwatch describe-alarms` for `ReadLambdaErrorsAlarm` (physical name from `describe-stack-resource`) and expects it not in `ALARM`.
- **Beta gate.** P5 to P9 match the expected results on `beta`, there was no rollback, and the alarm is not in `ALARM`. Passing it ends the agent's deploy work. Agents never push or merge `main`; the maintainer merges to `main` when the release is ready, outside this spec.

**Phase R: re-check after the owner tags and grants.** The owner tells the agent which stage's buckets were tagged, whether the `63klabs` grant was added, and when (Section 6.7). For each stage, every command starts with the clean-stage prefix and loads that stage's file only (D17):
- **R1.** `get-bucket-tagging` on each configured bucket shows `atlantis-mcp:Allow` = `true`, and the key `isPublic` is still present on `63klabs` (C22). Record booleans only.
- **R2.** Wait at least the tag TTL after the tagging time (60 s on `test`, 300 s on `beta`).
- **R3.** `filter-log-events` from tagging time plus the TTL shows no new `does not have atlantis-mcp:Allow=true tag` warning for a tagged bucket.
- **R4.** Unkeyed `tools/call` for the three lists (3 requests) each returns a non-empty list with no `errors` and `partialData: false`. If a list is empty with no deny warning in R3, wait one service TTL (60 s on `test`; up to 1 h on `beta`) and retry that list once. At most 6 requests per re-check (D19). A list still empty after its retry is reported to the owner.
- **R5. `63klabs` tag-read grant (D16), read-only, after the owner reports the grant.** Run on `test` and on `beta`, each with its own file:
  1. **Policy shape.** If P1 or B1 could read the policy: `get-bucket-policy` to a `mktemp` file, checked with `jq`. Pass when the statement count is the baseline count plus the number of baseline object-read statements; every baseline object-read statement is still present; and for each of them a new `Allow` statement has `Action` exactly `s3:GetBucketTagging`, `Resource` exactly `arn:aws:s3:::63klabs` (no `/*`), and the same `Principal` and `Condition`. `get-bucket-policy-status` `IsPublic` equals the baseline. Record booleans only and delete the file. If the policy was not readable (`AccessDenied`, bucket in another account), record "not readable from this stage" and rely on steps 2 and 3.
  2. **Identity side.** `iam simulate-principal-policy` for the stage's Read role, action `s3:GetBucketTagging`, resource `arn:aws:s3:::63klabs`, gives `allowed`. The simulator cannot include a bucket policy for a role principal (Section 3), so this step proves only the role's own policy.
  3. **From the stage.** After the grant time plus the tag TTL (60 s on `test`, 300 s on `beta`), `filter-log-events` on the Read function log shows no new `access-denied` reason for `63klabs`, and the R4 calls return items from `63klabs`. This is the proof that access works from the stage.
  - When P1 shows `63klabs` in the same account as a stage, step 3 on that stage proves the role's identity policy, not the bucket-policy grant; step 1 is then the only check of the grant, and the record says so. When `63klabs` is in another account, step 3 proves the grant directly. When `63klabs` is not configured on a stage, R5 is recorded as "not applicable" for that stage.
  - If step 1 fails, step 3 shows `access-denied` after the wait, or the baseline showed no object-read statement to mirror, report it to the owner and stop. The agent never changes the policy.
- R1 to R5 need no push and change nothing. If R1 shows a missing tag or a lost `isPublic`, report it to the owner and stop. If any other bucket in a different account still logs `access-denied`, report that its bucket policy needs the grant (Section 6.7).

**On failure.**
- If a failure in the list above is caused by this change, read the failing log, fix on `dev`, re-run the local gate, and push again through `test` (and then `beta`, if the failure was on `beta`). The cap is 3 corrective pushes across both stages. After that, stop, leave `test` and `beta` where they are, and report the execution IDs, the lines, and what was tried.
- A flake may be re-run once with an empty commit, which counts toward the cap.
- A failure in another spec's code or in the platform stacks is reported, not fixed.
- An outcome in the expected-results table is never treated as a failure.

**Record.** Write `VERIFICATION.md` in this spec directory with SHAs, execution IDs, phase statuses, the filtered lines, counts, the P1 tag states and `63klabs` policy baseline per stage, the C17 and C20 findings, the R1 to R5 results when they happen, the spin-off issue URLs (D15), and the corrective push count. Commit it on `dev` (after the pre-commit scan) and push `dev` only.

### 6.7 Tasks that still need a human

| Task | Why |
|------|-----|
| Push `dev`, `test`, or `beta` if the agent sandbox refuses `git push` (happened in `0-0-8-pin-auth-page-cdn-script`; revive run 2 pushed without help). The agent leaves the commits and the exact commands | Sandbox limit |
| **Tag the buckets.** After the `test` and `beta` deploys, tag every configured bucket that P1 listed as untagged with key `atlantis-mcp:Allow` and value `true`. `put-bucket-tagging` replaces the whole tag set, so include every existing tag (for `63klabs`, the existing `isPublic` key with its current value), for example `aws s3api put-bucket-tagging --bucket 63klabs --tagging 'TagSet=[{Key=isPublic,Value=<current value>},{Key=atlantis-mcp:Allow,Value=true}]'`. If ABAC is enabled on a bucket, use `s3control tag-resource` instead (C22). Optionally add `atlantis-mcp:IndexPriority` (comma-separated namespaces, highest priority first). Then tell the agent which buckets and the time, so it runs Phase R | Agents never change tags (D1); the buckets are not owned by this repo |
| **Grant the tag read on `63klabs` (D16), before release.** Steps below the table. Then tell the agent the time, so it runs R5 on `test` and `beta` | Human only: the bucket policy belongs to the bucket owner, and agents make no bucket policy writes (D1) |
| **Grant the tag read on other cross-account buckets.** If P1 shows a configured bucket other than `63klabs` is in another account than the stage, its owner adds `s3:GetBucketTagging` on the bucket ARN for that stage's Read role, following the same steps | Bucket policy belongs to the bucket owner |
| Check prod's `AtlantisS3Buckets` value (SAM configuration repository) and tag prod's buckets the same way, before the release | Agents have no prod access |
| Merge to `main` when the release is ready, outside this spec. The plan's readiness signal is R1 to R5 passing on `test` and `beta`, prod's buckets tagged, and the `63klabs` grant in place | Agents push only to `dev`, `test`, and `beta` (D1) |
| Submit the spin-off issues if `gh` fails or is refused in the sandbox. The agent leaves `ISSUE-DRAFTS.md` and the exact `gh issue create` commands | Sandbox limit (D15) |
| Optional keyed MCP check (`tools/call list_templates` with the stage's key) | No agent step sends a key |
| Update the `TODO.md` line for this spec. The final report suggests wording | The file holds the owner's uncommitted edits |

**Owner's steps for the `63klabs` tag-read grant (D16).** Run with credentials for the account that owns `63klabs`, before the release. Keep every file outside the repository.

1. **Read the current policy first, and keep it.**
   ```bash
   # Save the current bucket policy; this file is also the restore point
   aws s3api get-bucket-policy --bucket 63klabs --query Policy --output text > ~/63klabs-policy-before.json
   aws s3api get-bucket-policy-status --bucket 63klabs
   ```
2. **Find the statements that already allow object reads.** These are `Allow` statements whose `Action` includes `s3:GetObject` (or `s3:Get*` or `s3:*`) and whose `Resource` covers `arn:aws:s3:::63klabs/*`. Note each one's `Principal` and `Condition`.
3. **Add a statement only if step 2 found one.** If the bucket has no policy (`NoSuchBucketPolicy`) or no statement allows object reads (for example, reads come only from identity policies in the owning account, or only from ACLs), add nothing. Tell the agent, so `CHANGELOG.md` and the docs say that deployments in other accounts cannot read `63klabs`.
4. **Write the new policy.** Copy `~/63klabs-policy-before.json` to `~/63klabs-policy-new.json`. Keep every existing statement unchanged. For each statement found in step 2, add one statement with the same `Principal` and the same `Condition` (omit `Condition` if the original has none):
   ```json
   {
     "Sid": "AllowAtlantisMcpBucketTagRead",
     "Effect": "Allow",
     "Principal": "<same Principal as the object-read statement>",
     "Action": "s3:GetBucketTagging",
     "Resource": "arn:aws:s3:::63klabs"
   }
   ```
   The `Resource` is the bucket ARN with no `/*`, because `s3:GetBucketTagging` takes the bucket resource (C5). Give each added statement a unique `Sid` if more than one is added. If a copied `Condition` uses object-level keys (for example `s3:ExistingObjectTag/<key>`), it cannot match a bucket action: stop and tell the agent instead of guessing.
5. **Validate before applying.**
   ```bash
   jq empty ~/63klabs-policy-new.json
   aws accessanalyzer validate-policy --policy-type RESOURCE_POLICY --validate-policy-resource-type AWS::S3::Bucket --policy-document file://$HOME/63klabs-policy-new.json
   ```
6. **Apply.** `put-bucket-policy` replaces the whole bucket policy with the file's content. A file that holds only the new statement would delete every existing grant, so apply the full file from step 4:
   ```bash
   aws s3api put-bucket-policy --bucket 63klabs --policy file://$HOME/63klabs-policy-new.json
   ```
   If S3 Block Public Access rejects the call, stop and tell the agent. Do not turn Block Public Access off for this change. To undo, run the same command with `~/63klabs-policy-before.json`.
7. **Tell the agent the time**, so it runs R5 on `test` and `beta` (Section 6.6).

### 6.8 Alternatives considered

- **A mode parameter with `warn` as the default (Q1 option B).** Non-breaking, and `test` would have proved the tag read without losing content. The owner chose enforcement now (D5), because the platform is in widespread beta and the owner tags the buckets before prod.
- **Enforce the tag in IAM with S3 ABAC (`aws:ResourceTag/atlantis-mcp:Allow`).** IAM would enforce the tag with no code. But it works only after ABAC is enabled on each bucket, which is a bucket-owner write, and it needs cross-account setup ([ABAC for S3 general purpose buckets](https://docs.aws.amazon.com/AmazonS3/latest/userguide/buckets-tagging.html)). Note only (N2).
- **Cache tag results with `CacheableDataAccess` (DynamoDB and S3).** Shared across containers, but it adds a DynamoDB round trip to every check and is a lot of machinery for one tag map per bucket. Not chosen.
- **No cache.** Adds one to types × buckets S3 calls per request. Not chosen.
- **Leave IAM to operators through `ReadLambdaExecRoleIncludeManagedPolicyArns`.** That keeps `*` in the default and moves least privilege onto every deployer. Not chosen.
- **`IndexPriority` as order and filter (Q6 option C).** Matches every handed-off case, but an untagged or partly tagged bucket would hide namespaces and the `namespace` parameter would need checking against the tag. Not chosen (D10).
- **Drop the tag (Q1 option C).** Smallest change, but it loses the bucket-owner switch the docs describe. Not chosen.
- **Fix the cache-data error path in this spec (Q9 option B).** The service would return success with `partialData` when at least one bucket succeeded, so tagged buckets keep serving. Not chosen (D14): it changes caching for every brown-out case, and a fully untagged stage would cache an empty result (up to 24 h for `starters-list` on `beta`, `connections.js:160`), slowing restoration after tagging.
- **Treat a tag denial as an exclusion with no `errors` entry (Q9 option C).** Fixes both cache-path limits for tag denials only, but changes the caller-facing contract and the brown-out property test, with the same cached-empty restoration delay. Not chosen (D14).
- **Log the DAO deny warning once per tag TTL (Q14 option B).** Less log volume on PROD stages, but adds state to `s3-common.js` for a temporary condition. Not chosen (D20).
- **No tag-read grant on `63klabs` (Q11 option B).** Deployments outside the bucket's account would have to use their own tagged buckets. Not chosen (D16), because it breaks the documented default bucket for the deployments it serves.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Split `S3ReadOnlyAccess` into bucket and object statements | Include | Tighter than scoping alone, same change | S | Low |
| I2. `AllowedPattern` on `AtlantisS3Buckets` | Include | Keeps generated ARNs valid; fails bad input at deploy | S | Low (an existing invalid value would fail the deploy) |
| I3. Correct all tag docs (C1), including the two the issue missed | Include | Required by the issue's intent | S to M | Low |
| I4. Architecture test for the S3 statements | Include | The only offline check of the policy shape | S | Low |
| I5. Test brown-out with the real cache-data (C17, C20) | Include (D9, D14) | Settles what an untagged or partly tagged stage serves and words the documented limits; the fix is S5 | S to M | Low |
| I6. `atlantis-mcp:IndexPriority` orders discovered namespaces, no filtering, with the adapted handed-off cases | Include (D10) | Formerly spin-off S2; reuses the cached tag map | S to M | Medium (changes which duplicate wins on buckets that already have the tag) |
| I7. One `getIndexedNamespaces` in `s3-common.js` | Include | I6 would otherwise change three copies | S | Low |
| I8. `ISSUE-DRAFTS.md` for the spin-offs, submitted with `gh issue create` | Include (D12, D15) | Execution-phase task; URLs recorded in the file | S | Low |
| I9. Document the two cache-path limits (lost results, switch-off delay) | Include (D14) | Operators and callers otherwise read the brown-out docs as a promise | S | Low |
| I10. Correct the three docs found in the third pass (C1) | Include | Same intent as I3 | S | Low |
| S1. `CacheTTL*` parameters and `settings.ttl` have no effect (C16) | Spin off (D12) | Ten dead parameters mislead operators; separate behavior change | M | Medium (changing lifetimes changes cost and freshness) |
| S3. Cache bucket access when both cache-data names are set (no managed policy, no write) | Spin off (D12) | Existing gap, made slightly worse by scoping | S | Low |
| S4. `validateSettings` empty-bucket warning can never fire (`settings.js:743-745`) | Spin off (D12) | Small; related to the D8 fallback | S | Low |
| S5. Partial brown-out results dropped or held stale by the cache-data error path | Spin off if I5 confirms C17 or C20 (D9, D14, D18); submitted under D15 | Changes caching for every brown-out case | M | Medium |
| N1. Cross-region buckets fail on the regional client | Note | Existing behavior, unchanged | | |
| N2. S3 ABAC as a later IAM-level enforcement | Note | Needs bucket-owner action | | |

S2 is no longer a spin-off: D10 brought `IndexPriority` into scope as I6.

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| `test` and `beta` serve nothing, or stale content, from untagged buckets after deploy | Accepted by the owner (D5). Expected-results table in Section 6.6, owner tagging and Phase R, prod only after both stages are restored |
| Other organizations' deployments on the `63klabs` default lose content when they upgrade | Owner's `s3:GetBucketTagging` grant before release (D16, Section 6.7), checked by R5; Breaking Changes entry in `CHANGELOG.md` and docs worded from R5's result |
| The owner's `put-bucket-policy` drops existing statements, because it replaces the whole policy | Owner's steps start from the saved current policy, keep every statement, validate with Access Analyzer, and keep the saved file as the restore point; R5 checks that every baseline object-read statement is still present |
| The grant makes `63klabs` tags public | Accepted with Q11 = A (D16); the `atlantis-mcp:*` and `isPublic` tags hold no sensitive data |
| R5 cannot prove the grant for other accounts when `63klabs` is in the stage's own account | R5 records which case applies; the policy-shape check is then the only proof, and the record says so |
| A spin-off issue is filed twice, or leaks a stage value | D15: scan before submission, title search and recorded URL before each create, bodies with no stage values or resource names |
| An inherited stage value reaches a command for the other stage, or a command that forgot to load a file targets `beta` | D17 clean-stage prefix on every stage command; names-only check of both files at the start of each phase |
| The owner's tagging command removes the existing `isPublic` tag | The human task gives the full tag set; R1 checks that `isPublic` is still present |
| A removed tag keeps being served from a stale cache entry | Accepted for v0.0.8 (D14): documented switch-off delay with the remove-from-list workaround; I5 measures it; fix in S5 |
| A tagged bucket's items are dropped when another configured bucket is untagged | Accepted for v0.0.8 (D14): documented, with the instruction to tag every configured bucket; I5 measures it; fix in S5 |
| Scoped IAM cuts off a bucket a stage reads by a path other than `AtlantisS3Buckets` | No such path exists: all S3 DAOs get `conn.host` from the configured list (C11). P7 and P9 check for `AccessDenied` on both stages |
| Empty-list fallback drifts from `settings.js` | Architecture test asserts both are equal (D8) |
| DAO tests break from the extra S3 call (C8) | Spy on `S3Common.getBucketAccessTags` in each ordered-reply file; the local gate runs the whole package |
| `IndexPriority` already set on a bucket changes which duplicate template is returned | P1 records which buckets have the key; docs and the Changed entry describe it |
| The tag cache hides a tag change | 60 s or 300 s TTL (D7), documented together with the service cache delay |
| Transient tag-read errors drop a bucket | Not cached; SDK retries; brown-out keeps other buckets in the DAO, with the cache-path limit documented (D6, D14) |
| A stage-file value leaks into a record or commit, or a beta value reaches a test command | D3 loading rule (one file per command) with the D17 clean-stage prefix, `mktemp` outputs, `--query`, the two-pass pre-commit scan (including `AGENT_TEST_EMAIL`) |
| Push blocked by the sandbox | Human fallback in Section 6.7 |
| Another spec's work rides along to `test` or `beta` | P3 and B2 ride-along checks; `beta` gets the exact verified SHA |
| Unkeyed `tools/call` refused | P8 fallback to `T1.1` and log checks |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Autonomous execution (updated by the owner, 2026-12-11; supersedes the earlier `test`-only wording).** Agents run this spec's tasks without the owner's approval per step. They may deploy to and read from both the `test` and `beta` stages: commit on `dev`, push `dev`, fast-forward `test` from `dev` and push, then fast-forward `beta` from `test` and push, each step only after the previous stage's pipeline run succeeded and its checks passed (Section 6.6 gates). Read-only AWS access applies to both stages, including the S3 and IAM read calls of D11. No S3 tag or bucket policy writes: tagging stays with the owner. Agents push only to `dev`, `test`, and `beta`, never `main` (clarified by the owner, 2026-12-11). The maintainer merges to `main` when the release is ready, outside this spec. No force push, no history rewrite. No other AWS write, delete, start, retry, or deploy call. Agents fix failures on `dev` and repeat, at most 3 corrective pushes across both stages, then stop and report. Section 6.6 and Section 6.7 hold the details. `requirements.md` and `tasks.md` must carry them | Set by the owner |
| D2 | **Stage files (updated by the owner).** The single `.env` file is gone. `test` variables are in `.env-test` and `beta` variables in `.env-beta`, both git-ignored. Both have `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`; the key is `TEST_MCP_API_KEY` in `.env-test` and `BETA_MCP_API_KEY` in `.env-beta` | Set by the owner |
| D3 | **Loading the stage files and handling their values (updated by the owner).** Each command loads the file for the stage it targets inside that same command (`set -a; . ./.env-test; set +a; <command>`, or the same with `.env-beta`), tracing off, no separate exports. Never load both files in one command, so a beta value can't reach a test command or the reverse. Values are never printed, logged, committed, or written to spec files or results; refer to them by name. The pre-commit scan covers values from both files (run once per file). Neither key appears on a command line; this plan needs neither (Section 6.6). D17 adds the clean-stage prefix in front of every load | Set by the owner; matches the secure-coding steering and revive D3 and O2 |
| D4 | **IAM scope and ownership.** The Read role's S3 permissions, including `s3:GetBucketTagging`, are scoped to the configured bucket ARNs (AGENTS.md 3.3). Buckets, their tags, and their policies are not owned by this repository. No Atlantis platform template is edited | Set by the owner (task instructions and AGENTS.md); verified in Section 3 |
| D5 | **Q1: enforce now.** Owner's answer: "A - we are still in widespread beta. We can push the change to test and beta, and then have the owner manually update the s3 bucket, ensure access is restored before pushing to prod." The check is fail-closed with no mode parameter. Untagged buckets lose access on `test` and `beta` until the owner tags them. Sequence in Sections 6.2, 6.6 (Phases T, B, R), and 6.7 | Owner's choice; residual risks in Section 8, D14, and D16 |
| D6 | **Q2: fail closed on every error (A).** `NoSuchTagSet` and `AccessDenied` are cached as denied. Transient errors deny for that request only and are not cached, after the SDK's own retries | Owner's answer "A"; matches the secure-coding steering and the brown-out design |
| D7 | **Q3: per-container in-memory tag cache (A),** 300 s when `IS_PRODUCTION` (beta and prod) and 60 s otherwise (`test`), for allowed and denied results. Transient errors are not cached. No new parameter | Owner's answer "A" |
| D8 | **Q4: empty-list fallback (A).** A `HasAtlantisS3Buckets` condition with a template fallback to the `63klabs` ARNs, plus an architecture test that the fallback equals the `settings.js` default | Owner's answer "A" |
| D9 | **Q5: verify here, fix in a spin-off (B).** Add a test with the real `CacheableDataAccess` (I5) and record the result in `VERIFICATION.md`. If C17 (or C20, D18) is confirmed, the fix becomes spin-off S5, and the docs say that enforcement needs every configured bucket tagged. Confirmed under enforcement by D14 | Owner's answer "B"; reconfirmed by Q9 = A (D14) |
| D10 | **Q6: `IndexPriority` orders namespaces only (B).** When the tag is present, listed namespaces come first in tag order and the rest follow in S3 order. When it is absent, root-prefix discovery is unchanged. No filtering. The handed-off case "missing tag → `[]`" is dropped; the others are adapted (Section 4.2). This makes the former spin-off S2 in scope (I6, I7) | Owner's answer "B" |
| D11 | **Q7: read-only S3 and IAM calls (B),** now on both `test` and `beta`: `s3api get-bucket-tagging`, `s3api head-bucket --expected-bucket-owner`, `iam get-role-policy` on the stage's Read role, and `iam simulate-principal-policy`. D16 adds `s3api get-bucket-policy` and `s3api get-bucket-policy-status` on `63klabs` only, for the P1 baseline and R5. Records hold only booleans, counts, and decision strings | Owner's answer "B"; extended to `beta` by D1 and to the `63klabs` policy reads by D16 |
| D12 | **Q8: spin-offs become separate issues (A).** S1, S3, S4, and S5 (if C17 or C20 is confirmed, D18). S2 is no longer a spin-off (D10). No issue is created during planning. Drafting them in `ISSUE-DRAFTS.md` is an execution-phase task (Section 6.5); the agent submits them (D15) | Owner's answer "A", reconciled with D10 |
| D13 | **Cognito (set by the owner).** Allowed on the `test` user pool only: agents may create test users and may modify or delete only the users they created, never a pre-existing user, with no Cognito writes on `beta`. This spec does not need Cognito, so no Cognito call is planned. If a later change needs it, it must use a fixed username pattern, a git-ignored record of created users, a check against that record before every update or delete, no passwords or tokens on a command line, and cleanup at the end | Set by the owner |
| D14 | **Q9: the cache-data fix stays a spin-off (A).** D9 holds under enforcement. I5 measures C17 and C20, and S5 is drafted if C17 or C20 is confirmed (D18). Two limits are documented as known limits of v0.0.8 in `README.md`, `s3-bucket-tagging.md`, `multiple-s3-buckets.md`, and `docs/end-user/troubleshooting/README.md`, and in the `CHANGELOG.md` Breaking Changes entry: (1) while any configured bucket is untagged, results from tagged buckets can be lost (stale cached result or empty result instead of a partial list); (2) a removed tag can keep being served for the cache lifetime and longer while failed refreshes extend it. The docs tell operators to tag every configured bucket and give the remove-from-list workaround for an immediate cut-off (Section 4.2) | Owner's answer "A". Keeps the soft transition on `test` and `beta` and leaves the caching change to S5's own tests |
| D15 | **Q10: the agent drafts and submits the spin-off issues (A).** After the drafts pass the pre-commit scan, the agent runs `gh issue create -R 63Klabs/atlantis-mcp` as the logged-in `gh` user, one per draft, with `--body-file` from a `mktemp` copy, checks for an existing issue before each create, and records each URL at the top of `ISSUE-DRAFTS.md` right away. Drafts carry no `.env*` values, no stage resource names, and no exploit detail. No issue is created during planning. `gh issue create` is the only GitHub write; agents never `git push` to the `github` remote (Section 6.5) | Owner's answer "A"; matches the owner's choice for `0-0-8-rate-limit-record-shared-across-tiers` |
| D16 | **Q11: grant the tag read on `63klabs` (A).** Before release, the owner adds `s3:GetBucketTagging` on `arn:aws:s3:::63klabs` to the bucket policy for the principals (and conditions) that the policy already lets read objects, and adds nothing if no statement allows object reads. This is a human-only task, done from the saved current policy because `put-bucket-policy` replaces the whole policy (Section 6.7 steps). Afterwards the agent runs the read-only R5 re-check on `test` and `beta`: policy shape with `get-bucket-policy`, the Read role with `simulate-principal-policy`, and the stage's own logs and live calls (Section 6.6). If the bucket allows public reads, its tags become public, which the owner accepted | Owner's answer "A". Keeps the documented default bucket working for other accounts after the upgrade |
| D17 | **Clean stage environment (set by the owner: proposed in review round 2, not struck).** Every stage command first unsets every stage variable name from both files (`PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL`), then loads exactly one file. `AGENT_TEST_EMAIL` is new in `.env-test` and unused by this spec. The list is re-checked against the files' names at the start of each phase. Same rule as `0-0-8-version-scoped-rollback-alarms` D7, extended with `AGENT_TEST_EMAIL` (Section 6.6) | The agent shell inherits stage variables from the IDE; on 2026-12-11 they matched `.env-beta`, including `BETA_MCP_API_KEY` (Section 5) |
| D18 | **Q12: S5 covers either confirmed cache-path behavior (A).** S5 is filed if I5 confirms C17 or C20, and describes only what I5 confirmed. Each documented limit links S5 only if I5 confirmed its behavior (C17 for limit 1, C20 for limit 2); an unconfirmed limit is reworded to what the test showed, with no link. If I5 confirms neither, S5 is not filed. Refines D9, D12, and D14 | Owner's answer "A". Both limits come from the same cache-data error path, and the docs never link an issue that does not exist |
| D19 | **Q13: re-check request cap of 6 (A).** Each Phase R re-check sends at most 6 unkeyed MCP requests: the 3 R4 calls and at most one retry of each list that came back empty. R5 step 3 reuses the R4 calls. The pipeline-run cap stays 6 | Owner's answer "A". Avoids a false report from a stale empty result on `beta`; far below 50 per hour per IP |
| D20 | **Q14: the deny warning is logged per request (A).** No code change to logging frequency. The DAO warning `does not have atlantis-mcp:Allow=true tag` is logged on every skip, so once per request that reaches an untagged bucket. The reason code is logged once per tag-cache fill. P9, B8, and R3 match on presence or absence, not on counts | Owner's answer "A". Bounded by request rate on stages the owner is about to tag; adds no state

## 10. Open questions and recommendations

No open questions. Q1 to Q8 are locked as D5 to D12, Q9 to Q11 as D14 to D16, and Q12 to Q14 as D18 to D20. The rejected options are in Section 6.8.
