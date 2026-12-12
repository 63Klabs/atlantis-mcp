# `checkBucketAccess` always returns true, so the documented bucket tag is never checked

> **Status**: Draft, 8 open questions
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `661cbea` on 2026-12-11 (the issue was checked at `f7a8e31` on 2026-12-10; 29 commits since, including the three `0-0-8-lint-indent-and-code-style` commits that touch the S3 models)

## 1. Summary

The Read function is documented to serve templates, starters, and agent assets only from configured buckets tagged `atlantis-mcp:Allow=true`. The check is a stub that returns `true`, in three copies, and the Read function's S3 read statement covers every bucket (`arn:aws:s3:::*`). Today the only control is the bucket list in `AtlantisS3Buckets` (or the code default `63klabs`), which the service layer already enforces against caller input. Operators are affected (a removed tag has no effect, and the docs and `// >!` comments promise a control that does not exist). API callers are not, because they cannot pick an unconfigured bucket.

Recommended shape: one real implementation in `models/s3-common.js` that reads the bucket tag set with `GetBucketTagging`, caches the result per container, and runs in a `warn` mode by default (log, still serve) with an `enforce` mode an operator turns on per stage after tagging (pending Q1). In the same change, scope `S3ReadOnlyAccess` to the configured bucket ARNs. Correct every doc and comment so it states what the code does, including that `atlantis-mcp:IndexPriority` is not read (pending Q6). Agents implement and verify on `test` autonomously (Section 6.6). Tagging real buckets stays with a human.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | README, ARCHITECTURE, the `AtlantisS3Buckets` description, and admin docs say the tag is required | **Confirmed, and the list is incomplete** | `README.md:120-121`, `ARCHITECTURE.md:745`, `template.yml:322`, `docs/admin-ops/deployment/multiple-s3-buckets.md:70-104`, `agent-asset-layout.md:7`, `:91`, `:98`. Not listed by the issue: `docs/admin-ops/deployment/s3-bucket-tagging.md` (a 428-line guide built on both tags), `docs/admin-ops/deployment/cloudformation-parameters.md:101-125`, and the Insights query at `docs/admin-ops/cloudwatch-insights-queries.json:50` that greps for the skip message |
| C2 | Three stub copies, all returning `true`, at `s3-templates.js:25`, `s3-starters.js:23`, `s3-common.js:37` | **Confirmed** | Same lines at `661cbea`. Each has a TODO "when permissions are configured" (`s3-templates.js:29`, `s3-starters.js:27`, `s3-common.js:41`). `s3-common.js:9-12` says the duplication was intentional so older tests kept passing |
| C3 | Callers at `s3-templates.js:416`, `:525`, `:711`; `s3-starters.js:249`, `:413`; `s3-agent-assets.js:236`, `:392` | **Partially confirmed** | The lint spec moved lines. Now: `s3-templates.js:411` (list), `:520` (get), `:706` (listVersions); `s3-starters.js:244` (list), `:408` (get); `s3-agent-assets.js:236` (list, inside the per-type loop, so it runs types × buckets times), `:392` (get). `// >!` comments claiming the tag check sit at `s3-templates.js:410`, `s3-starters.js:243`, `s3-agent-assets.js:235`, `:391` |
| C4 | The `s3-templates.js` stub builds a `GetObjectTaggingCommand` with `Key: ''` and never sends it | **Not confirmed for current code** | True at `f7a8e31`. Commit `25f490a` (lint spec, commit 3) removed the unused command and its import. What remains is an unreachable `catch` that logs `operation: 'GetObjectTagging', key: ''` (`s3-templates.js:31-39`, `s3-common.js:43-52`). The point stands: the real check needs `GetBucketTagging` |
| C5 | `S3ReadOnlyAccess` (`template.yml:2012-2022`) grants `s3:GetBucketTagging` and the four read actions on `arn:aws:s3:::*` and `arn:aws:s3:::*/*` with `# TODO: Scope` | **Confirmed** | `template.yml:2012-2022`. Wildcard since `5ec1235f`; the TODO was added in `4edcc33c`. Verified against the Service Authorization Reference: `s3:GetBucketTagging`, `s3:ListBucket`, `s3:ListBucketVersions` take the `bucket` resource; `s3:GetObject`, `s3:GetObjectVersion` take `object` ([list_s3](https://docs.aws.amazon.com/service-authorization/latest/reference/list_s3.html)) |
| C6 | Bucket list from `AtlantisS3Buckets` (`template.yml:320`, default `""`); empty falls back to `['63klabs']` at `settings.js:276` | **Confirmed** | `template.yml:320-324`, env `ATLANTIS_S3_BUCKETS: !Join [',', !Ref AtlantisS3Buckets]` at `:891`; `config/settings.js:29-35` (`parseCommaSeparated`), `:276`. Side effect: the "not configured" warning at `settings.js:743-745` can never fire, because the fallback makes the list non-empty |
| C7 | Tests encoding the stub: `s3-common.test.js:61-87`, `s3-templates-dao.test.js:343-351`, `s3-integration.test.js:36-65`, `s3-agent-assets-brownout.property.test.js` | **Partially confirmed** | `tests/unit/models/s3-common.test.js:61-97` and `s3-templates-dao.test.js:343-353`: confirmed. `s3-agent-assets-brownout.property.test.js:27-41`, `:83-88`, `:133-135`, `:373`: confirmed (it mocks `S3Common` and asserts one check per bucket). `tests/integration/s3-integration.test.js`: **deleted** by `0-0-8-prune-tests-and-ensure-automation`. Its five `Allow` cases and four `IndexPriority` cases are recorded in that spec's `VERIFICATION.md:172`, `:258`, `:277-285` |
| C8 | (Not in the issue.) Tests that break when the check makes a real S3 call | **Found** | DAO tests mock `AWS.s3.client.send` with ordered `mockResolvedValueOnce` replies; one extra `GetBucketTagging` send shifts every reply. Files: `s3-starters-dao.test.js` (32 ordered replies), `s3-templates-dao.test.js` (22), `s3-templates-or-condition.test.js` (18), `model-namespace.test.js` (16), `tests/integration/s3-modules-nested.test.js` (13), `s3-templates-nested.test.js` (8), `s3-agent-assets-dao.test.js` (8), `model-namespace-filtering.property.test.js` (8), `s3-agent-assets-namespace-scope.property.test.js` (5), and the single-reply agent-asset property tests |
| C9 | Deployed `test`: `AtlantisS3Buckets` empty, so `63klabs` is used; `63klabs` has only the tag key `isPublic` | **Unverifiable by reading** | Recorded by the issue on 2026-12-10. Re-checked read-only in the task phase (Section 6.6, step P1) with the issue's two commands written in the self-contained form. Beta and prod were not checked and cannot be from here (Section 6.7) |
| C10 | A fail-closed check deployed as-is would stop `test` serving content | **Confirmed by reading, given C9**, and worse than stated | Every DAO skips a denied bucket (`s3-templates.js:412-421`). With one bucket configured, `list` returns `templates: []` plus an `errors` entry. The service then returns `ApiRequest.error` (`services/templates.js:80-85`), and cache-data does not store an unsuccessful fetch: it extends the old cache entry or, with none, returns an empty body (`node_modules/@63klabs/cache-data/src/lib/dao-cache.js:3232-3252`, `:2843-2864`, package 1.4.1). See C17 |
| C11 | Read permissions cover every bucket in the account and any cross-account bucket that allows it | **Confirmed** | C5. Mitigated today by the service layer: caller `s3Buckets` filters are intersected with the configured list (`services/templates.js:55-66`, `:168-176`, `:277-285`; `services/starters.js:57-75`, `:156-165`; `services/agent-assets.js:52-72` rejects unconfigured names). The wide grant matters for code bugs and future callers, not current input |
| C12 | `// >!` comments state a check that does not happen | **Confirmed** | C3 |
| C13 | No known exploit; the bucket list is set by the deployer | **Confirmed** | C11. `namespace` input is validated (`utils/schema-validator.js:41-46`, `^[a-z0-9][a-z0-9-]*$`, max 63) |
| C14 | Fix: one implementation in `s3-common.js` using `GetBucketTaggingCommand` | **Feasible** | `s3-agent-assets.js` already calls `S3Common.checkBucketAccess` by property, so a Jest spy on `S3Common` works for all three DAOs once templates and starters call it the same way |
| C15 | Fix: scope IAM with `!Sub` over `AtlantisS3Buckets` | **Feasible with a different intrinsic** | CloudFormation cannot map over a list. A `!Join`/`!Sub`/`!Split` pattern builds the ARN list (Section 6.3). `CommaDelimitedList` members are space-trimmed and `AllowedPattern` applies to each member ([parameters](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/parameters-section-structure.html)). The empty list needs a condition (Q4) |
| C16 | Open point: share `CacheTTLS3BucketList` for the tag cache | **That setting does nothing today** | The template sets `CACHE_TTL_S3_BUCKET_LIST` (`template.yml:901`); `settings.js:410` reads `TTL_S3_BUCKET_LIST`; and no code reads `settings.ttl` at all. Cache lifetimes are hard-coded per profile in `config/connections.js:24-31`, `:98`, and following (prod 1 h to 24 h, test 60 s). All ten `CacheTTL*` parameters are dead (spin-off S1) |
| C17 | (Not in the issue.) Brown-out partial results are dropped on the cache path | **Found by reading; needs a test against real cache-data** | C10. The DAOs and the brown-out tests (`tests/unit/lambda/brown-out-support.test.js`, `tests/integration/agent-assets-caching.test.js:28-41`) mock `CacheableDataAccess`, so no test runs this path. Any bucket error, from an S3 failure today or a tag denial after this change, likely discards the other buckets' results. Q5 |
| C18 | Open point: `atlantis-mcp:IndexPriority` is also unchecked | **Confirmed** | `getIndexedNamespaces` lists root prefixes with `Delimiter: '/'` and a TODO (`s3-templates.js:49-75`, `s3-starters.js:41-62`, `s3-common.js:68-94`). A caller's `namespace` skips discovery (`s3-templates.js:425-427`). `tests/unit/lambda/namespace-discovery.test.js:8-20` are placeholder tests titled after the tag that assert `expect(true).toBe(true)`. Q6 |
| C19 | Handoff section: prune spec's skipped `IndexPriority` and `Allow` cases | **Confirmed** | Prune `VERIFICATION.md:172`, `:244`, `:258`, `:277-285`; prune `requirements.md:215` |

## 3. Current state

**Request path.** MCP `tools/call` → controller → service (`services/templates.js`, `starters.js`, `agent-assets.js`) → `CacheableDataAccess.getData` with a fetch function → DAO in `models/`. The service sets `conn.host` to the configured buckets, or to the caller's `s3Buckets` intersected with them. The DAO loops buckets in priority order, calls `checkBucketAccess`, discovers namespaces, lists or gets objects, and collects per-bucket `errors` (brown-out). The S3 client is `AWS.s3.client` from `@63klabs/cache-data`, which also carries X-Ray capture (`template.yml:918-921`).

**Why the stub exists.** The TODO in each copy says "when permissions are configured". `s3:GetBucketTagging` has been in the role since `5ec1235f` (2026-02-24), so that precondition has been met for months. `s3-common.js` was added in `35eeb581` (agent assets, 0-0-6) as a deliberate copy so the template and starter DAOs and their tests stayed unchanged. The lint spec (`0-0-8-lint-indent-and-code-style` D10, `requirements.md:259`) explicitly left the behavior alone and spun off this issue.

**Who owns the buckets and tags.** This repository creates no template bucket: `template.yml` has no `AWS::S3::Bucket`, and `AtlantisS3Buckets` takes names of existing buckets. The pipeline and network stacks are Atlantis platform templates and are not part of the bucket list either. `63klabs` belongs to the 63Klabs organization and serves other Atlantis deployments too. Which account owns it is not visible from the code; Q7 proposes a read-only check. So:
- The bucket list per stage lives in the organization's SAM configuration repository (the test stack's value comes from there or from the template default, since `template-configuration.json` does not set it).
- Bucket tags and bucket policies belong to the bucket owner. Changing them is a human-only task (D1), and this plan proposes no edit to any Atlantis platform template.

**Cross-account effect.** Reading another account's bucket tags needs `s3:GetBucketTagging` granted in that bucket's policy, and a grant of object read access does not cover it ([GetBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetBucketTagging.html)). Any other organization's deployment that uses the code default `63klabs` would get `AccessDenied` on the tag read unless the `63klabs` bucket policy grants it. Under `enforce`, those deployments would serve nothing from `63klabs`. This drives Q1 and Q2.

**IAM.** `ReadLambdaExecutionRole` (`template.yml:1965`) has an inline `S3ReadOnlyAccess` statement on `*`. It also attaches the cache-data storage stack's managed policy when `HasCacheDataStorageStack` (`:609`, `:1984`), which covers the cache bucket. `ReadLambdaExecRoleIncludeManagedPolicyArns` (`:332`, `:610`) lets operators add policies, for example for special cross-account cases.

**Post-deploy verifier.** `05-verify-deployment.sh` runs `T1.1 list_templates returns template data` as an advisory check (`postdeploy-scripts/verify-deployment.js:1649`, `:3372-3420`). It passes on any non-null JSON, so a response with zero templates and an `errors` list still passes. The verification loop below adds its own content checks.

## 4. Review

### 4.1 Security

- **Trust boundary.** API callers cannot reach an unconfigured bucket (C11). The deployer sets the list. The tag adds bucket-owner consent on top of that list. It is a second, owner-side switch, not a defence against callers.
- **Least privilege.** The main security gain of this change is scoping `S3ReadOnlyAccess` to the configured bucket ARNs. After that, a code bug cannot read other buckets in the account or public buckets elsewhere. Split the statement so the bucket actions use bucket ARNs and the object actions use `bucket/*` ARNs (Section 6.3).
- **Fail-open versus fail-closed.** In `enforce` mode, deny on a missing tag, a value other than `true`, `NoSuchTagSet`, `AccessDenied`, and any other error. A denied bucket is skipped (brown-out), so other buckets still serve. Q2 covers transient errors. The cache key space is the configured list only, because services filter caller input first. So a caller cannot grow the cache or force tag reads on arbitrary names.
- **Logs.** Log the bucket name (already logged today) and a reason code (`tag-missing`, `tag-not-true`, `no-tag-set`, `access-denied`, or the error name). Do not log other tag keys or values. The caller-facing `errors` entry stays `Bucket access not allowed`. Keep the phrase `does not have atlantis-mcp:Allow=true tag` in the DAO warning, because the Insights query (`cloudwatch-insights-queries.json:50`) and the brown-out property test (`s3-agent-assets-brownout.property.test.js:368`) depend on it.
- **Misleading security comments.** Rewrite the `// >!` comments and docstrings to state the real behavior in each mode.
- **Disclosure.** Not an exploitable weakness. The template with `*` is already public on GitHub. No special handling of ISSUE or PLAN text is needed.
- **Secrets during verification.** D3 governs: `.env` is loaded inside each command and never printed. `TEST_MCP_API_KEY` is not needed by any step (Section 6.6).

### 4.2 Software engineering

- **One implementation.** Remove the private `checkBucketAccess` from `s3-templates.js` and `s3-starters.js` and their exports (`:821`, `:510`). Callers use `S3Common.checkBucketAccess(bucket)` by property access, as `s3-agent-assets.js` does, so tests can spy on it. The callers' signatures and brown-out flow stay as they are. Leave `getIndexedNamespaces` duplicated unless Q6 brings `IndexPriority` in, since it is not part of this issue's behavior.
- **Shape in `s3-common.js`.**
  - `getBucketAccessTags(bucket)` sends `GetBucketTaggingCommand` through `AWS.s3.client`. It returns the `atlantis-mcp:*` tags as a map, or a reason when there are none. It is cached (Q3).
  - `isAccessAllowed(tags)` is a pure function: allowed when `atlantis-mcp:Allow`, trimmed, equals `true` without regard to case. It is easy to property-test.
  - `checkBucketAccess(bucket)` applies the mode. `warn` logs and returns `true`; `enforce` logs and returns `false`.
  - The tag map is cached whole, so a later `IndexPriority` change reuses the same call.
  - A `TestHarness` (steering `test-harness-for-private-classes-and-methods.md`) exposes a cache reset for tests.
- **Mode setting.** `settings.s3.bucketTagCheck` is parsed with the existing `parseEnum` (`settings.js:110`) from `ATLANTIS_S3_BUCKET_TAG_CHECK`. Its default matches the template default (Q1).
- **Tests to change.** See C7 and C8. Each ordered-reply DAO test file gets `jest.spyOn(S3Common, 'checkBucketAccess').mockResolvedValue(true)` in `beforeEach`, restored in `afterEach`, so its reply order is unchanged. `s3-common.test.js` gets the real cases. `s3-templates-dao.test.js:343-353` is removed with the private copy.
- **Tests to add (Jest, `.test.js` like the rest of `read-function`).**
  - In `s3-common.test.js`: tagged `true`; `TRUE` with spaces; `false`; key missing; `NoSuchTagSet`; `AccessDenied`; throttling (not cached); a cache hit within the TTL; expiry; `warn` versus `enforce`. The handed-off `15.6.1` cases map onto these.
  - A fast-check property for `isAccessAllowed` with bounded `numRuns`.
  - An architecture test `tests/unit/architecture/s3-read-access.test.js` in the style of `users-table-access.test.js`. It asserts that `S3ReadOnlyAccess` has no `*` resource, that it resolves to the expected ARNs for a sample list and for the empty list, and that the template's fallback bucket equals the `settings.js` default.
  - A settings test for the mode parsing.
- **Brown-out with real cache-data (Q5).** A unit test that drives `Services.Templates.list` with the real `CacheableDataAccess` would settle C17, but it may need cache-data's DynamoDB and S3 layers mocked. Effort S to M.
- **Documentation.** User-facing docs change in `README.md`, `ARCHITECTURE.md`, `template.yml:322`, `multiple-s3-buckets.md`, `s3-bucket-tagging.md`, `cloudformation-parameters.md`, and `agent-asset-layout.md`. They describe the mode and the IAM scoping, state that `IndexPriority` is not read yet (unless Q6 = B), and list a rollout order: tag, verify the `warn` logs, switch to `enforce`. Add a `CHANGELOG.md` v0.0.8 entry under **Security** in the final task, after re-checking the `(unreleased)` heading (`changelog-convention-application.md:49`).

### 4.3 Cloud engineering

- **Where it lands.** Lambda code (Read function) and the Read role's inline policy. The policy update is in-place (no replacement). A new String parameter with a default does not affect existing stacks that do not set it.
- **Request cost.** With a per-container cache, the check costs one `GetBucketTagging` per configured bucket per container per TTL. Without the cache, `list_agent_assets` would make types × buckets calls per request (C3).
- **Region.** The S3 client is regional. Buckets in another region already fail `ListObjectsV2` with a redirect today, and `GetBucketTagging` adds nothing new there (note only).
- **Stages.** The parameter is identical across stages unless the SAM config repository overrides it. Production uses gradual deployment. Because the default is `warn`, beta and prod keep serving whatever their tags say. IAM scoping uses the same parameter as the code, so the code and the policy cannot disagree. The one exception is the empty list, covered by Q4.
- **Observability.** In `warn` mode, the CloudWatch warning per bucket per TTL window shows operators which buckets lack the tag before they enforce. The existing Insights query already matches it.
- **Effect delay.** In `enforce` mode a removed tag takes effect after the tag cache TTL plus the service cache TTL. That is up to 1 h for lists and 24 h for template content in prod (`connections.js:98`, `:111`). Document this delay.
- **Rollback.** Revert on `dev` and push through the pipeline. Switching the mode to `warn` is the operational rollback for an enforcement problem, and needs no code change.
- **Cache bucket access in one configuration.** When both `CacheDataDynamoDbTableName` and `CacheDataS3BucketName` are set, the managed policy is not attached (`:609`). Today the cache bucket is then readable only through the `*` statement and is never writable. Scoping removes the read. That configuration is already broken for writes, and `template-configuration.json` uses neither name (spin-off S3).

## 5. Gaps and observations

- **Intent is undecided.** The issue lists implementing the check or dropping the claim (Q1).
- **External deployers.** The cross-account `GetBucketTagging` requirement for the shared `63klabs` default is the largest unstated consequence (Section 3).
- **Beta and prod bucket lists and tags are unknown.** They live in the SAM configuration repository and on the buckets. A human checks them before `enforce` is turned on anywhere (Section 6.7).
- **How `test` gets its empty value.** Either the template default applies, or the pipeline passes an explicit `""`. This matters only if Q4 = B. An agent can check read-only with `codepipeline get-pipeline` (allowed under D1) without recording values.
- **Live `tools/call` without a key.** The plan assumes that unkeyed `tools/call` works on the public tier. Earlier specs sent only `server/discover` and `tools/list` without a key (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md:59`). Needs runtime verification in step V4. The fallback is the verifier's `T1.1` plus CloudWatch log checks.
- **Tests and docs affected.** Listed in C1, C7, C8, and Section 4.2.
- **Working tree.** The working tree has the owner's uncommitted edits (`TODO.md`, the prune and revive `tasks.md` and `VERIFICATION.md`). Agents never stage them, and the push procedure avoids switching branches (Section 6.6).
- **Concurrent change seen during this review (2026-12-11).** While this plan was being written, another process staged the deletion of three read-function test files: `tests/unit/lambda/brown-out-support.test.js`, `multi-bucket-handling.test.js`, and `namespace-discovery.test.js`. It also modified `tests/unit/services/templates-service.test.js`, and an untracked `0-0-8-rate-limit-record-shared-across-tiers/PLAN.md` appeared. This review made none of these changes. C17, C18, and S2 cite two of the deleted files as they were at `661cbea`. If the deletions land, those citations are historical, and S2 no longer needs to delete the placeholder tests. `requirements.md` re-checks the test list against `dev` before it is written. The implementing agent must also keep these staged changes out of this spec's commits: commit with explicit paths only, via `git commit -- <paths>` or by checking `git diff --cached --stat` first, so another agent's staged deletions are not swept in.

## 6. Proposed approach

### 6.1 Code (`application-infrastructure/src/lambda/read-function`)

1. `models/s3-common.js`: add `getBucketAccessTags`, `isAccessAllowed`, and the mode-aware `checkBucketAccess` (Section 4.2). Behavior on errors is pending Q2, and the cache is pending Q3. Change the error log to `operation: 'GetBucketTagging'` with no `key`. Rewrite the module header, which now says the copies are intentional.
2. `models/s3-templates.js`, `models/s3-starters.js`: delete the private `checkBucketAccess` and its export, import `S3Common`, and call `S3Common.checkBucketAccess`. Correct the `// >!` comments and file headers ("Bucket access validation via tags") to describe the mode.
3. `models/s3-agent-assets.js`: comment and docstring corrections only.
4. `config/settings.js`: add `s3.bucketTagCheck` (Q1). Leave the dead TTL block alone (S1).
5. `atlantis-mcp:IndexPriority`: pending Q6. With Q6 = A, nothing changes in discovery, and docs say namespaces are discovered from root prefixes.

### 6.2 Modes and rollout (pending Q1)

With Q1 = B:
- A new parameter `AtlantisS3BucketTagCheck` (`warn` | `enforce`, default `warn`) becomes env `ATLANTIS_S3_BUCKET_TAG_CHECK`.
- `test` runs `warn` against untagged `63klabs`. That gives live proof that the check runs and logs, while content is still served.
- `enforce` is proven by unit tests. An operator enables it per stage in the SAM configuration repository after tagging. That is outside this spec.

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
      - - "arn:aws:s3:::63klabs"   # pending Q4: mirrors settings.js default
    ```
- **Mode parameter (pending Q1).** Add `AtlantisS3BucketTagCheck` to the parameter group at `:75`, and the env var next to `:891`.
- **Description.** Correct the `AtlantisS3Buckets` description (`:322`).

### 6.4 Tests

As in Section 4.2. Rules from the workspace steering apply: Jest only; run the Jest binary directly with a `timeout`; `numRuns` at most 100 for the pure property, and no child processes; restore spies and env in `afterEach`.

### 6.5 Documentation

As in Section 4.2 (C1 list). The final task also updates `ARCHITECTURE.md`, `docs/admin-ops`, and `CHANGELOG.md`, following AGENTS.md section 9. `DEPLOYMENT.md` has no bucket-tag content, so it does not change.

### 6.6 Autonomous execution and verification

D1, D2, and D3 govern this section. `requirements.md` and `tasks.md` must carry it forward in full. It reuses `0-0-8-revive-postdeploy-tests` (PLAN Section 6.6, D2, D3; requirements 10, 11.6, O2) and `0-0-8-prune-tests-and-ensure-automation` (PLAN Section 6.10, L1). It changes them in one way: every command loads `.env` itself.

**Authority (D1).**

| Allowed without asking | Not allowed |
|------------------------|-------------|
| Commit on `dev`; push `dev` to `origin`; fast-forward `test` to `dev` and push `test` to `origin` | Anything on `beta` or `main`; pushes to `github`; force push; rebase, amend, or reset of pushed commits; `git add -A` or `git add .`; staging `TODO.md`, `.env`, or other specs' files |
| Read-only AWS with `--profile "$PROFILE" --region "$REGION"`: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resource` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack | Any AWS create, put, update, delete, start, retry, stop, or deploy call; `put-bucket-tagging` or any other tag change; SSM or Secrets Manager reads; CloudFront invalidation |
| Read-only S3 and IAM calls (pending Q7): `s3api get-bucket-tagging --query 'TagSet[].Key'` on the configured buckets; with Q7 = B also `s3api head-bucket --expected-bucket-owner`, `iam get-role-policy` on the Read role, and `iam simulate-principal-policy` | Changing a bucket's tags or policy (a human task, Section 6.7) |
| HTTPS to `https://${CLOUDFRONT_DOMAIN}` and unkeyed MCP requests to `MCP_ENDPOINT`, at most 6 per pipeline run (the public tier allows 50 per hour per IP) | Any request that carries `TEST_MCP_API_KEY` |

**Loading `.env` (D3).**
- Each command that needs a value loads `.env` itself: `set -a; . ./.env; set +a; <command>`, run from the repository root with tracing off. Never use `set -x`.
- No separate `export NAME=value` step, and no variable carried from one tool call to the next.
- Derived shell variables (for example `PIPELINE_NAME="${PIPELINE_ARN##*:}"`) are set inside the same command.
- Every AWS CLI call passes `--profile "$PROFILE" --region "$REGION"`, and uses `--query` so it returns only the fields the step needs.
- Example:
  ```bash
  set -a; . ./.env; set +a; aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" --profile "$PROFILE" --region "$REGION" --query "Stacks[0].StackStatus" --output text
  ```
- No `.env` value is printed, echoed, logged, committed, or written into a spec file, test output, or `VERIFICATION.md`. Never run `echo`, `cat`, `env`, or `printenv` on these variables. Records refer to variables by name. Names built from them are written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, and account IDs as `<account-id>`.
- HTTP response bodies and AWS outputs that could hold values go to `mktemp` files outside the repository. They are read with `jq` for counts or keys only, and then deleted.
- `TEST_MCP_API_KEY`: no step needs it. Keyed paths are covered by the PostDeploy verifier's `S2.1` to `S2.3` checks. If the key is ever needed, it must go through stdin (`curl --config -`, fed by the shell builtin `printf`), never argv. Kiro's command guard blocked a keyed request before (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md:59`, `:159`). If a keyed check is wanted, it is a human task (Section 6.7).

**Pre-commit scan.** Before each commit, run the scan from revive Requirement 11.6 (O2). It scans the added lines of `git diff --cached --no-renames` and the commit message. The values checked are those of `TEST_MCP_API_KEY`, `PIPELINE_ARN`, the account ID (fifth field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`. Compare them as fixed strings, print only the variable name and file of a match, and skip empty values (report them by name). The bucket name `63klabs` is public and already in the code, so it is not scanned.

**Local gate before each push.**
- Check for stray Jest processes first (`ps aux | grep -E "jest|node.*test" | grep -v grep`). Leave other agents' processes alone.
- In `read-function`, run `timeout 300s npm run lint` and `timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`.
- In `tests/repo-checks`, run its Jest binary the same way.
- Parse `template.yml` with the architecture test. If `sam validate --lint` works offline, run it too; skip it if it needs AWS. Record the suite and test counts as the baseline.
- Mutation spot checks, each reverted with `git restore` on a file with no other uncommitted change:
  - Make `isAccessAllowed` return `true`: the unit tests fail.
  - Put `arn:aws:s3:::*` back: the architecture test fails.
  - Change the template fallback bucket: the architecture test fails.

**Pipeline phase.** One planned push, expected green.
- **P1. Baseline, read-only, before the push.**
  - `describe-stacks` with a `--query` for the `AtlantisS3Buckets` parameter value. Record only "empty" or "set, N buckets".
  - `s3api get-bucket-tagging --query 'TagSet[].Key'` on each bucket the stage reads. Record whether `atlantis-mcp:Allow` is present.
  - With Q7 = B, `head-bucket --expected-bucket-owner <account from PIPELINE_ARN>`, recording only "same account" or "other account".
  - If the results differ from C9, record that and continue. `warn` mode does not depend on them.
- **P2. Idle check.** Run `list-pipeline-executions`. If the newest execution is `InProgress` or `Stopping`, poll every 60 s for up to 30 min, then stop and report.
- **P3. Ride-along check.** After `git fetch origin`, `git log --oneline origin/test..dev` may list only this spec's commits, or commits whose test-stage verification is recorded in their own spec. Otherwise stop and report.
- **P4. Push.**
  1. `git push origin dev`.
  2. `git push origin dev:test`. This is a fast-forward of `test` to `dev`. Without force, `origin` rejects anything that is not a fast-forward, and no branch switch is needed, so the owner's uncommitted files stay untouched.
  3. `git fetch origin test:test` updates the local branch.
  - On a rejection, stop and report. Do not pull and retry.
  - If the sandbox refuses `git push`, stop with the commits ready and the exact two commands for the owner (Section 6.7). Resume at P5 after the owner pushes.
- **P5. Poll.**
  - Find the execution whose `sourceRevisions[0].revisionId` equals the pushed SHA: poll every 30 s for up to 5 min.
  - Then poll `get-pipeline-execution` every 60 s for up to 30 min. Normal runs take 7 to 9 min.
  - If the execution is `Superseded`, follow the newer execution only if it contains the SHA. Otherwise stop and report.
- **P6. Build and PostDeploy logs.**
  - Get the build IDs with `list-action-executions`, then the phases with `batch-get-builds`.
  - With narrow `filter-log-events` patterns, copy only these lines into the record: read-function's `Processing`, lint, `Test Suites:`, and `Tests:` lines (equal to the local baseline, `0 failed`); `[04-consolidate-and-deploy] INFO: Deployment complete`; and `[05-verify-deployment]` `Outcome: passed` with its counts, including `T1.1`.
- **P7. Stack and IAM.**
  - `describe-stacks` shows `UPDATE_COMPLETE`.
  - With Q7 = B:
    - `iam get-role-policy` on `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, policy `ReadLambdaResourceAccessPolicies`, queried through `jq` for "any S3 resource equal to `*` or `*/*`". The expected result is none. Record only true or false.
    - `iam simulate-principal-policy` for `s3:GetObject` on `arn:aws:s3:::63klabs/x` gives `allowed`.
    - The same call on an invented bucket ARN gives `implicitDeny`.
- **P8. Live MCP (V4).** Unkeyed requests in the same legacy-revision form as revive's `server/discover`:
  - `server/discover` returns 200.
  - `tools/call` for `list_templates`, `list_starters`, and `list_agent_assets` each returns 200 with a non-empty list, no `errors`, and `partialData: false`.
  - Record status codes and counts only.
  - If unkeyed `tools/call` is refused (401 or 403, or a tier error), record that, skip the three calls, and rely on `T1.1` and P9.
- **P9. Read function log.**
  - Get the log group's physical ID from `describe-stack-resource` for `ReadLambdaLogGroup`.
  - Run `filter-log-events` from the push time for `does not have atlantis-mcp:Allow=true tag` and the new reason codes. Expect one warning for `63klabs` with reason `no-tag-set` or `tag-missing` (or `access-denied`, if P1 showed another account), and no `AccessDenied` on `ListObjectsV2` or `GetObject`.
  - Copy only the matched message text with the account ID masked.
- **On failure.**
  - If the failure is caused by this change, read the failing log, fix on `dev`, re-run the local gate, and push again. The cap is 3 corrective pushes. After that, stop, leave `test` where it is, and report the execution ID, the lines, and what was tried.
  - A flake may be re-run once with an empty commit, which counts toward the cap.
  - A failure in another spec's code or in the platform stacks is reported, not fixed.
  - If P7 or P9 shows an S3 `AccessDenied` that the scoped policy caused, it counts as this change's failure.
- **Record.** Write `VERIFICATION.md` in this spec directory with SHAs, execution IDs, phase statuses, the filtered lines, counts, and the corrective push count. Commit it on `dev` and push `dev` only.

### 6.7 Tasks that still need a human

| Task | Why |
|------|-----|
| Push `dev` and `test` if the agent sandbox refuses `git push` (happened in `0-0-8-pin-auth-page-cdn-script`; revive run 2 pushed without help). The agent leaves the commits and the two commands | Sandbox limit |
| Tag `63klabs` and any other bucket a stage reads with `atlantis-mcp:Allow=true`, and decide whether the `63klabs` bucket policy grants `s3:GetBucketTagging` to other organizations' deployments | Agents never change tags or bucket policies (D1); the bucket is not owned by this repo |
| Check beta's and prod's `AtlantisS3Buckets` values (SAM configuration repository) and their buckets' tags before switching any stage to `enforce` | Agents work on `test` only |
| Switch a stage to `enforce` in the SAM configuration repository, when wanted | Deployment configuration outside this repo; a later decision |
| Promote `test → beta → main` and push `main` to GitHub | Outside agent authority |
| Optional keyed MCP check (`tools/call list_templates` with the key) | Kiro's command guard blocks agents from sending the key |
| Update the `TODO.md` line for this spec. The final report suggests wording | The file holds the owner's uncommitted edits |

### 6.8 Alternatives considered

- **Enforce the tag in IAM with S3 ABAC (`aws:ResourceTag/atlantis-mcp:Allow`).** IAM would enforce the tag with no code. But it works only after ABAC is enabled on each bucket, which is a bucket-owner write, and it needs cross-account setup ([ABAC for S3 general purpose buckets](https://docs.aws.amazon.com/AmazonS3/latest/userguide/buckets-tagging.html)). Note only (N2).
- **Cache tag results with `CacheableDataAccess` (DynamoDB and S3).** Shared across containers, but it adds a DynamoDB round trip to every check and is a lot of machinery for one boolean per bucket. Not chosen.
- **No cache.** Adds one to types × buckets S3 calls per request. Not chosen.
- **Leave IAM to operators through `ReadLambdaExecRoleIncludeManagedPolicyArns`.** That keeps `*` in the default and moves least privilege onto every deployer. Not chosen.
- **Drop the tag (Q1 = C).** Smallest change, and the real control (the list plus scoped IAM) remains. But it loses the bucket-owner switch the docs describe and the base the `IndexPriority` work needs.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Split `S3ReadOnlyAccess` into bucket and object statements | Include | Tighter than scoping alone, same change | S | Low |
| I2. `AllowedPattern` on `AtlantisS3Buckets` | Include | Keeps generated ARNs valid; fails bad input at deploy | S | Low (an existing invalid value would fail the deploy) |
| I3. Correct all tag docs (C1), including the two the issue missed | Include | Required by the issue's intent | S to M | Low |
| I4. Architecture test for the S3 statements | Include | The only offline check of the policy shape | S | Low |
| I5. Brown-out partial results dropped by cache-data (C17) | Pending Q5 | Tag denials make this path common under `enforce` | S (test) to M (fix) | Medium |
| S1. `CacheTTL*` parameters and `settings.ttl` have no effect (C16) | Spin off | Ten dead parameters mislead operators; separate behavior change | M | Medium (changing lifetimes changes cost and freshness) |
| S2. `atlantis-mcp:IndexPriority` namespace ordering and filtering, with the prune spec's handed-off cases and the placeholder `namespace-discovery.test.js` | Spin off if Q6 = A | Separate behavior with its own rollout; reuses this spec's cached tag map | M | Medium |
| S3. Cache bucket access when both cache-data names are set (no managed policy, no write) | Spin off | Existing gap, made slightly worse by scoping | S | Low |
| S4. `validateSettings` empty-bucket warning can never fire (`settings.js:743-745`) | Spin off (or fold into S1) | Small; touches the default decision in Q4 | S | Low |
| N1. Cross-region buckets fail on the regional client | Note | Existing behavior, unchanged | | |
| N2. S3 ABAC as a later IAM-level enforcement | Note | Needs bucket-owner action | | |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| `enforce` on an untagged or cross-account bucket makes a stage serve nothing | Default `warn` (Q1 = B); human tagging and checks before switching (Section 6.7); the per-stage switch is a configuration change with no code rollback |
| Scoped IAM cuts off a bucket a stage reads by a path other than `AtlantisS3Buckets` | No such path exists: all S3 DAOs get `conn.host` from the configured list (C11). P7 and P9 check for `AccessDenied` on `test` |
| Empty-list fallback drifts from `settings.js` | Architecture test asserts both are equal (Q4 = A) |
| DAO tests break from the extra S3 call (C8) | Spy on `S3Common.checkBucketAccess` in each ordered-reply file; the local gate runs the whole package |
| The tag cache hides a tag removal | TTL from Q3, documented together with the service cache delay |
| Transient tag-read errors under `enforce` drop a bucket | Not cached; SDK retries; brown-out keeps other buckets (Q2) |
| An `.env` value leaks into a record or commit | D3 loading rule, `mktemp` outputs, `--query`, the pre-commit scan |
| Push blocked by the sandbox | Human fallback in Section 6.7 |
| Another spec's work rides along to `test` | P3 ride-along check |
| Unkeyed `tools/call` refused | P8 fallback to `T1.1` and log checks |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Autonomous execution.** Agents run this spec's tasks without the owner's approval per step. This covers commits on `dev`, fast-forwarding `dev` into `test`, pushing `dev` and `test` to `origin`, and monitoring the test deployment: CodePipeline, CodeBuild, CloudWatch Logs, and CloudFormation describe calls for the application, pipeline, and network stacks. It also covers HTTP and MCP requests to the test stage. Agents fix failures on `dev` and repeat: poll every 60 s up to 30 min, at most 3 corrective pushes, then stop and report. Nothing beyond `test`: no beta or main, no force push, no history rewrite, no AWS write, delete, start, retry, or deploy call. AWS access is read-only. Agents may read bucket tags (for example `s3api get-bucket-tagging`) but never set or change them; any tag change on a real bucket is a human-only task. Section 6.6 and Section 6.7 hold the details. `requirements.md` and `tasks.md` must carry them | Set by the owner |
| D2 | **Test instance.** The git-ignored `.env` at the repository root describes the test instance, which agents may access read-only for monitoring. Its variables are `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY` | Set by the owner |
| D3 | **Loading `.env` and handling its values.** No separate `export NAME=value` commands. Each command loads `.env` itself: `set -a; . ./.env; set +a; <command>`, with tracing off and never `set -x`. AWS CLI calls pass `--profile "$PROFILE" --region "$REGION"`. Values are never printed, echoed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`; refer to them by name. `TEST_MCP_API_KEY` never appears on a command line; this plan finds no need for it (Section 6.6) | Set by the owner; matches the secure-coding steering and revive D3 and O2 |
| D4 | **IAM scope and ownership.** The Read role's S3 permissions, including `s3:GetBucketTagging`, are scoped to the configured bucket ARNs (AGENTS.md 3.3). Buckets, their tags, and their policies are not owned by this repository. No Atlantis platform template is edited | Set by the owner (task instructions and AGENTS.md); verified in Section 3 |

## 10. Open questions and recommendations

### Q1. What should the tag do?

**Why it matters:** Q1 decides the scope of the code, the template, and the docs, and whether `test` and external deployers keep serving `63klabs`.

**Options:**
- **A. Enforce now.** Implement a fail-closed check with no switch. A human tags `63klabs` (and grants cross-account `GetBucketTagging` if other organizations use it) before the push. This matches the docs at once. It breaks any deployment whose buckets are not tagged, including other organizations' deployments that use the `63klabs` default, and `test` cannot be verified until the tag exists.
- **B. Implement with a mode parameter, default `warn`.** Add `AtlantisS3BucketTagCheck` (`warn` | `enforce`). `warn` logs untagged buckets and still serves them; `enforce` skips them. This is non-breaking. `test` proves the real tag read live against untagged `63klabs`. Operators switch per stage after tagging. It costs one more parameter, and the docs must explain both modes.
- **C. Drop the tag requirement.** Delete the stubs and correct every doc and comment. The configured list plus scoped IAM becomes the whole control. This is the smallest change. It loses the bucket-owner switch, and S2 then has no tag read to build on.
- **D. Other:** describe.

**Recommendation:** B. The IAM scoping delivers the least-privilege fix now. The check becomes real and visible in logs without breaking `test` or deployments that share `63klabs`. Enforcement waits for a decision on tagging that only the bucket owner can make.

**Answer:** _pending_

### Q2. In `enforce` mode, what happens when the tag cannot be read?

**Why it matters:** Q2 sets the fail mode for `AccessDenied`, `NoSuchTagSet`, throttling, 5xx, and timeouts. With Q1 = B it applies only where an operator enforces.

**Options:**
- **A. Fail closed on every error.** `NoSuchTagSet` and `AccessDenied` are cached as denied. Transient errors deny for that request only and are not cached, after the SDK's own retries. It is simple and safe, but a transient error briefly drops one bucket (brown-out).
- **B. Fail closed on `NoSuchTagSet` and `AccessDenied`; fail open on transient errors.** This gives better availability. But an outage of the tag read would serve a bucket whose tag may have been removed.
- **C. Other:** describe.

**Recommendation:** A. It matches the secure-coding steering and the existing brown-out design. Not caching transient results limits the effect to single requests.

**Answer:** _pending_

### Q3. How long is a tag result cached?

**Why it matters:** Q3 trades S3 calls per container against how quickly a tag change takes effect. `CacheTTLS3BucketList` cannot be reused because it has no effect today (C16).

**Options:**
- **A. A per-container in-memory cache with fixed TTLs: 300 s in PROD and 60 s in TEST**, following the `IS_PRODUCTION` pattern in `connections.js:24-31`. It applies to both allowed and denied results. Transient errors are not cached. No new parameter.
- **B. The same as A, with a new `CacheTTLBucketTags` parameter wired correctly.** Configurable, but it adds a parameter next to ten dead ones (S1).
- **C. Cache for the container's life.** The fewest calls, but a tag change takes effect only on cold start, which can be hours.
- **D. Other:** describe.

**Recommendation:** A. The extra cost is one call per bucket per container every 5 minutes. The service cache (1 h to 24 h in prod) dominates the delay anyway, and S1 can make both configurable later.

**Answer:** _pending_

### Q4. Which IAM resources apply when `AtlantisS3Buckets` is empty?

**Why it matters:** The test stack's list is empty (C9), and the code then reads `63klabs` (`settings.js:276`). The policy must cover the same bucket, and nothing else.

**Options:**
- **A. A condition with a template fallback to `63klabs` ARNs**, plus the architecture test that asserts the fallback equals the `settings.js` default. Behavior does not change, and drift is caught by a test.
- **B. Set the parameter `Default` to `63klabs`, require non-empty members, and remove the code fallback.** Only one source of truth. But a stage that passes an explicit `""` would fail to deploy. That needs a check of the pipeline's parameter overrides (Section 5), and the same check for beta and prod by a human.
- **C. Keep `*` when the list is empty.** Simple, but the default deployment keeps the wide grant the issue is about.
- **D. Other:** describe.

**Recommendation:** A. It is safe for every stage without knowing how beta and prod set the value. B can follow with S4.

**Answer:** _pending_

### Q5. Brown-out partial results and the cache-data error path (C17)

**Why it matters:** When any bucket errors, the service returns `ApiRequest.error`, and cache-data appears to discard the result (extend the old cache or return an empty body). Under `enforce`, one untagged bucket could hide the others.

**Options:**
- **A. Verify and fix here.** Add a test with the real `CacheableDataAccess`. If C17 is confirmed, return a success response carrying `partialData` and `errors`. The cached result then contains the partial list for the profile's TTL, which needs a decision on whether a shorter TTL is wanted for partial results.
- **B. Verify here, fix in a spin-off.** Add the test, and record the result in `VERIFICATION.md`. If C17 is confirmed, the fix becomes a new issue, and docs warn that `enforce` needs every configured bucket tagged.
- **C. Spin off entirely.**
- **D. Other:** describe.

**Recommendation:** B if Q1 = B: `warn` mode never adds an `errors` entry, so this spec does not make the path more common, and the fix changes caching for all brown-out cases. A if Q1 = A.

**Answer:** _pending_

### Q6. `atlantis-mcp:IndexPriority`

**Why it matters:** The docs promise namespace selection and order from this tag, and the prune spec handed its cases to this spec. Nothing reads the tag. A caller's `namespace` skips discovery.

**Options:**
- **A. Spin off (S2).** This spec corrects the docs to say namespaces come from root prefixes in S3 order. It caches the full `atlantis-mcp:*` tag map, so S2 needs no second call. S2 takes the five handed-off cases and the placeholder `namespace-discovery.test.js`.
- **B. Include, as order only.** When the tag is present, order discovered namespaces by it. When it is absent, keep root-prefix discovery. No filtering, so `test` is unaffected. Some handed-off cases ("missing tag → `[]`") would be dropped as not matching the chosen behavior.
- **C. Include, as order and filter.** This matches the handed-off cases. But an untagged bucket then serves nothing in any mode, and the `namespace` parameter would need checking against the tag. It is a breaking change.
- **D. Other:** describe.

**Recommendation:** A. It keeps this spec to one behavior with a safe rollout. The cached tag map makes S2 small.

**Answer:** _pending_

### Q7. Read-only S3 and IAM calls for verification

**Why it matters:** D1 allows reading bucket tags. Two more read-only checks would prove the IAM scoping on the live role and tell whether `63klabs` is in the test account. That decides which log reason P9 expects.

**Options:**
- **A. `s3api get-bucket-tagging` only.** The IAM scope is then checked only offline by the architecture test, and indirectly by the absence of `AccessDenied` in P9.
- **B. Also allow `s3api head-bucket --expected-bucket-owner`, `iam get-role-policy`, and `iam simulate-principal-policy` on the Read role.** All three are read-only. Records hold only booleans and decision strings.
- **C. Other:** describe.

**Recommendation:** B. `simulate-principal-policy` is the only way to show that the deployed role denies an unconfigured bucket, without making any write.

**Answer:** _pending_

### Q8. Spin-off dispositions

**Why it matters:** Q8 confirms what stays out of scope (Section 7).

**Options:**
- **A. As listed.** S1 (dead `CacheTTL*` parameters and `settings.ttl`), S2 (`IndexPriority`, if Q6 = A), S3 (cache bucket access when both cache-data names are set), and S4 (the unreachable empty-bucket warning) each become a separate issue. This spec creates none of them; the final report lists them for the issue-creation step.
- **B. Fold S4 into this spec** (with Q4 = B only).
- **C. Other:** describe.

**Recommendation:** A.

**Answer:** _pending_
