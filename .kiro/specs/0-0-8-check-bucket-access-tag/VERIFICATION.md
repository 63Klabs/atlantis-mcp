# Verification record: 0-0-8-check-bucket-access-tag

## Summary

Record of commits up to `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`, which is the head of `dev`, `origin/dev`, `origin/test`, and `origin/beta`. Completed by task 13.1 on 2026-12-13 from the entries below. Task 13.1 made no AWS call, MCP request, push, commit, or staging.

### Phase statuses

| Phase | Status | Detail |
|-------|--------|--------|
| Local (tasks 1 to 6, 8) | Done | read-function 201 suites and 2400 tests, repo-checks 2 suites and 33 tests, lint passes; mutation checks M1 to M4 fail the expected tests; `sam validate --lint` shows the same two `W8001` warnings as before the change; C17 and C20 confirmed (see "Local") |
| Phase T (`test`) | **Passed** | Verified test SHA `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`, execution `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2`, after 2 corrective pushes (see "Phase T") |
| Phase B (`beta`) | **Passed** | Verified beta SHA `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` (the Verified test SHA), execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64`; no rollback, `ReadLambdaErrorsAlarm` `OK` (see "Phase B") |
| Phase R (R1 to R4, task 11) | **Passed** | Owner tagged `63klabs` at 19:30 UTC on 2026-12-13. R1, R3, R4 passed on `test` and `beta`: `allow-true=true`, `isPublic` kept, no deny or error lines, lists 66 / 4 / 20 items with `errors=0` and `partialData=false`, 3 requests per stage, no retries (see "Phase R") |
| R5 (task 12) | **Not needed (not run)** | All stages including prod are in the same account as `63klabs`, so the `63klabs` bucket-policy grant is not needed (owner, 2026-12-13). No grant was reported, so Requirement 26 does not apply; it applies only if a grant is later reported. The documents keep the pre-R5 `63klabs` wording, and `CHANGELOG.md` keeps its sentence, which is conditional on a deployment in another account and is still accurate |
| Spin-off issues | Filed | S1, S3, S4, S5 are issues #23 to #26 (see "Spin-off issues") |
| Corrective push count | **2 of at most 3** | `0730574` and `823edb9`. The first push (`be3a269`) and the `beta` push are not corrective pushes |

**Open item:** only the owner's merge to `main`, which the owner will do later.

### What callers of `test` and `beta` saw until the owner tagged `63klabs`

*Update, 2026-12-13: the owner tagged `63klabs` at 19:30 UTC and Phase R passed on both stages (all three unkeyed lists return items with no errors; see "Phase R"). The text below records what was observed before the tagging.*

On both `test` and `beta` the only configured bucket is `63klabs` (`AtlantisS3Buckets` is empty, so the code default applies). It carries no `atlantis-mcp:Allow` tag (P1 and B1). The check is enforced, so the Read function skips `63klabs` with Reason `tag-missing`, and no bucket is left to serve.

Observed on both stages, with no list cached: every unkeyed list call (`list_templates`, `list_starters`, `list_agent_assets`) returned HTTP 200 with JSON-RPC error `-32603`. **This affected callers of `test` and `beta` until the owner tagged `63klabs` (owner task 2, done).** The result is outside the Requirement 22.1 table (the table names two list outcomes, and this is neither). It was recorded as expected, because it is the untagged-stage condition that Requirement 22 separates from failures, and it matches known limit 1 and issue [#26](https://github.com/63Klabs/atlantis-mcp/issues/26). It is not a Requirement 22.3 failure: HTTP status 200, no `Runtime.Unhandled`, `Task timed out`, `Runtime.ImportModuleError`, or `AccessDenied` in the log, and the `beta` alarm is `OK`.

A failed list is cached. After the owner tags the bucket, a stage whose failure is cached keeps returning the failure until that entry expires: up to 1 hour with the production profile lifetime (`beta`), 60 s otherwise (`test`). BR1 measured this for the templates list only. Production has not received this change (nothing was pushed to `main`). It behaves the same way once released, if a configured bucket is untagged.

### Commits

Base before this spec: `3e93dfe`. `git log --format='%h %s' 3e93dfe..HEAD` on 2026-12-13 listed these 11 commits, oldest first (the owner-allowed ride-along first):

| Step | SHA | Subject (after the `0-0-8-check-bucket-access-tag: ` prefix) |
|------|-----|---------------|
| ride-along | `9944aff` | `spec 0-0-8-check-bucket-access-tag, rate-limit-record, version-scoped-rollback` (documents only; owner-allowed) |
| C0 | `0b91450` | spec documents |
| C0 | `471af0c` | spec documents |
| C1 | `3723136` | enforce the atlantis-mcp:Allow tag and order namespaces by IndexPriority in S3Common |
| C2 | `cfa7524` | scope the Read role S3 statements to the configured buckets |
| C3 | `222b26b` | test the brown-out path through the real cache-data |
| C4 | `df0773e` | draft the spin-off issues |
| C5 | `c1684ab` | record the spin-off issue URLs |
| C6 | `be3a269` | document the enforced bucket tag, the scoped Read role, and the known cache limits |
| corrective 1 | `0730574` | fix auth-function template tests for the Fn::Split tag |
| corrective 2 | `823edb9` | pin the brown-out test to the production environment |

Not committed when this was written: this Record (committed by task 13.3), the `CHANGELOG.md` entry (task 13.2), the design.md and document edits listed under "Deviations" (task 13.3).

### Verified SHAs and executions

| Item | Value |
|------|-------|
| Verified test SHA | `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` |
| Test execution (`Succeeded`) | `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2`, pushed 2026-12-13T18:03:47Z |
| Failed first test execution, `be3a269` | `f85ea66b-dabb-4d9c-b921-2ea73aa43206`: `Build` / `PackageExport` / `PRE_BUILD`, in `auth-function`. Two Jest suites (`tests/property/cognito-env-var.property.test.js`, `tests/unit/xray-template-config.test.js`) parse the real `template.yml` with a YAML schema that has no `!Split`, and the change added `!Split` to the template. Cause: this change |
| Failed second test execution, `0730574` | `38b68b96-288d-485f-8abb-afb4b7979732`: `Build` / `PackageExport`, in `read-function`. BR2 of `tests/unit/services/templates-brown-out-cache-data.test.js` expected the 3600 s list lifetime and got 60 s, because the pipeline's build is not a production environment (`DebugAndLog.isProduction()` is false) and `config/connections.js` then gives the profile 60 s. Cause: this change (a test written for the production lifetime) |
| Verified beta SHA | `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` |
| Beta execution (`Succeeded`) | `e47765b4-69bf-4201-9145-d5fcdf6c3e64`, pushed 2026-12-13T18:16:22Z, 36 min 52 s |
| Spin-off issues | https://github.com/63Klabs/atlantis-mcp/issues/23, `/24`, `/25`, `/26` |

### Open points for the owner

1. Confirm that `-32603` on an untagged stage is acceptable as an expected outcome, and whether to add it to the Requirement 22.1 table.
2. The one advisory `WARN` of PostDeploy on `test` and on `beta` was not matched to `T1.1` by name, because the filter printed no `T1.1` line.
3. The PostDeploy advisory skipped count differs (`test` 5, `beta` 0). It was not examined.
4. The Lambda `Errors` metric was not read on either stage. Requirement 24 does not need it; the alarm state and the log counts cover the failure kinds of Requirement 22.3.

### Open owner tasks

The tasks are in "Owner tasks" at the end of this Record. Done: tagging `63klabs` and reporting it (19:30 UTC on 2026-12-13), prod's `AtlantisS3Buckets` and tags (owner reported), and the `TODO.md` line (committed with this update). Not needed because all stages including prod are in the same account as `63klabs`: the `63klabs` tag-read grant (seven steps) and grants on other cross-account buckets. Still open: the owner's merge to `main`, plus the optional keyed check and the push and `gh` fallbacks that apply only if a step is refused.

## Local

### Test files with the spy (Requirement 10.1)

Task 1.4, on `dev` at `9944aff`, before any change. The command of design.md component 4.4 was run in `application-infrastructure/src/lambda/read-function`. It found 17 files. All 17 are in the Requirement 10.1 list and all get the spy (task 3.4). No file outside the 10.1 list was found.

| # | File (under `tests/`) | Spy |
|---|-----------------------|-----|
| 1 | `integration/s3-modules-nested.test.js` | yes (two-level `require` path, `../../models/s3-common`) |
| 2 | `unit/models/model-namespace-filtering.property.test.js` | yes |
| 3 | `unit/models/model-namespace.test.js` | yes |
| 4 | `unit/models/s3-agent-assets-dao.test.js` | yes |
| 5 | `unit/models/s3-agent-assets-dedup.property.test.js` | yes |
| 6 | `unit/models/s3-agent-assets-detail.property.test.js` | yes |
| 7 | `unit/models/s3-agent-assets-direct-listing.property.test.js` | yes |
| 8 | `unit/models/s3-agent-assets-list-item.property.test.js` | yes |
| 9 | `unit/models/s3-agent-assets-namespace-scope.property.test.js` | yes |
| 10 | `unit/models/s3-agent-assets-ordering.property.test.js` | yes |
| 11 | `unit/models/s3-agent-assets-sha256.property.test.js` | yes |
| 12 | `unit/models/s3-starters-dao.test.js` | yes |
| 13 | `unit/models/s3-starters-sidecar-name.test.js` | yes |
| 14 | `unit/models/s3-templates-dao.test.js` | yes |
| 15 | `unit/models/s3-templates-list-brown-out.test.js` | yes |
| 16 | `unit/models/s3-templates-list-namespaces.test.js` | yes |
| 17 | `unit/models/s3-templates-or-condition.test.js` | yes |

One file in the Requirement 10.1 list is not found by the command:

| File | Spy | Reason |
|------|-----|--------|
| `unit/models/s3-templates-nested.test.js` | no (not affected) | It imports only `findModuleTemplateKey` from `models/s3-templates` and never calls `list`, `get`, or `listVersions`, so the command's second filter drops it. `findModuleTemplateKey` (`models/s3-templates.js:182-237`) does not call `checkBucketAccess` or `getIndexedNamespaces`, so the file sends no `GetBucketTaggingCommand` before or after the change. Its 8 ordered replies and its `toHaveBeenCalledTimes(1)` assertion do not shift. See Deviations. |

Files not found by the command and not in the 10.1 list were not inspected further: `tests/property/s3-templates-nested-metadata.property.test.js` has no `send` mock (as the requirements note), and `s3-agent-assets-brownout.property.test.js` mocks `models/s3-common` (Requirement 10.4).

### Task 3.4 edits to existing tests (Requirements 10.2 to 10.5)

All 17 files in the list above got the component 4.4 spy (`jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' })`) in a new `beforeEach` at the start of each top-level `describe` (two in `model-namespace-filtering.property.test.js`), plus the `S3Common` require after the file's imports. The files that had no `afterEach(() => jest.restoreAllMocks())` got one; the six files that already had it (`s3-agent-assets-dao`, `-detail`, `-list-item`, `-namespace-scope`, `-ordering`, `-sha256`) did not. No file calls `jest.resetModules()`, `jest.isolateModules()`, or `jest.resetAllMocks()`.

`git diff -U0` of the 16 spy-only files shows added lines only (0 removed lines each). `s3-templates-dao.test.js` also shows the deletion of the `11.5.4 - checkBucketAccess()` block (2 tests), the `11.5.5 - getIndexedNamespaces()` block (3 tests), and the two header bullets. `s3-agent-assets-brownout.property.test.js` has no spy (it mocks `models/s3-common`, Requirement 10.4); only comments changed. The task text gave the comment ranges as `:28-41`, `:83-84`, `:133-135`; the stale stub wording was at `:26-37`, `:39-43`, `:82-86`, and `:133-134` in the file, and those blocks were rewritten. No code line, reply sequence, or assertion changed.

### Handed-off test cases (Requirement 9.4)

The cases live in other specs' records, not in the current test files. Their dispositions as implemented in `tests/unit/models/s3-common.test.js` (task 3.1) and `tests/unit/models/s3-dao-index-priority.test.js` (task 3.3):

| Handed-off case | Disposition | Test |
|-----------------|-------------|------|
| `15.6.1` allow when `Allow=true` | adapted (real tag read, mocked `send`) | U1 (and U2 for ` TRUE `) |
| `15.6.1` deny when the Allow tag is missing | adapted | U4 (U5 for a response with no `TagSet`) |
| `15.6.1` deny when `Allow=false` | adapted | U3 |
| `15.6.1` handle bucket tagging errors gracefully | adapted | U6, U7, U8 (U9 for an unsafe error name) |
| `15.6.1` skip buckets without the Allow tag in list operations | adapted | D3 |
| `15.6.2` "should index namespaces listed in IndexPriority tag" | adapted to ordering | O1 |
| `15.6.2` "should handle single namespace in IndexPriority" | adapted to ordering | O2 |
| `15.2.5` "should discover namespaces from IndexPriority tag in each bucket" | adapted to ordering | O7 |
| `15.6.2` "should respect namespace priority order" | kept | O3 |
| `15.6.2` "should return empty array when IndexPriority tag is missing" | dropped (a missing tag keeps S3-order discovery, D10) | replaced by O5 |

Removed tests that called the private copies (Requirement 10.3): `s3-templates-dao.test.js` `11.5.4` (2 tests) and `11.5.5` (3 tests). Their discovery cases (map and trim prefixes, empty bucket, S3 error returns `[]`) are covered by O9 and O8 in `s3-common.test.js`; the two `11.5.4` tests encoded the stub (`toBe(true)` for any bucket) and are dropped.

### Task 3.4 test run (before the C1 gate of task 3.5)

Changed files run together (21 suites, 137 tests): all pass. Full read-function Jest run: `Test Suites: 199 passed, 199 total`, `Tests: 2390 passed, 2390 total`, `Snapshots: 1 passed`. `npm run lint` (`eslint . --max-warnings 0`): pass. No stray Jest processes before or after.

### Package gate for C1 (task 3.5)

Run on `dev` before commit C1 (`3723136`). No stage file loaded for the tests. No stray Jest processes before the runs.

| Package | Lint | Test Suites | Tests | Difference from task 1.3 |
|---------|------|-------------|-------|--------------------------|
| read-function | `eslint . --max-warnings 0`: pass | 199 passed, 199 total | 2390 passed, 2390 total (1 snapshot passed) | +2 suites, +29 tests |
| repo-checks | not run | 2 passed, 2 total | 33 passed, 33 total | none |

The +29 tests are the added and removed tests only, counted per file with Jest `--json` (current file against its `HEAD` version):

| File | Before | After | Change |
|------|--------|-------|--------|
| `tests/unit/models/s3-common.test.js` (rewritten) | 9 | 29 | +20 |
| `tests/unit/models/s3-templates-dao.test.js` (`11.5.4` and `11.5.5` blocks deleted) | 23 | 18 | -5 |
| `tests/unit/models/s3-common.property.test.js` (new) | 0 | 3 | +3 |
| `tests/unit/models/s3-dao-index-priority.test.js` (new) | 0 | 11 | +11 |
| Total | | | +29 (2361 to 2390) |

`git diff -U0` of the 17 task 1.4 files before staging shows only the spy lines (added lines: the `S3Common` require, a `beforeEach` with the spy, an `afterEach` with `jest.restoreAllMocks()` where missing, and the `// >!` comment), plus the deletions of task 3.4 in `s3-templates-dao.test.js`. No reply sequence or assertion changed.

### Brown-out with the real cache-data (Requirement 12): BR1, BR2, BR3, C17, C20

Tasks 5.1 and 5.2, on `dev`, in `tests/unit/services/templates-brown-out-cache-data.test.js` (read-function). `Services.Templates.list({})` ran through the real `Cache.init`, `CacheableDataAccess`, `ApiRequest`, `services/templates.js`, `models/s3-templates.js`, and `models/s3-common.js`. Only the `AWS.dynamo` and `AWS.s3` getters of cache-data's `tools.AWS` (in-memory store, mocked S3 client) and `config` were replaced. The real `Cache.init` ran offline, so the component 4.7 fallback was not used. The service and cache-data were not changed (Requirement 12.2). Time was faked (`Date` only); the `templates-list` profile lifetime is 3600 s.

The test was run first as a recording pass (task 5.1), re-run in task 5.2 with the same results, then rewritten to assert exactly what was observed. The file passes (3 tests). Full read-function Jest run: `Test Suites: 201 passed, 201 total`, `Tests: 2400 passed, 2400 total`, `Snapshots: 1 passed`; lint passes. Counts rise by 1 suite and 3 tests over the task 4.3 run (200 and 2397).

| Case | Setup | What the caller received | Stored cache entry |
|------|-------|--------------------------|--------------------|
| BR1 | One allowed bucket, one denied bucket (no tags), empty cache | `null`. Not the allowed bucket's items with `partialData: true`, not a previous result, not an empty result object | One entry: status `500`, body `null`, expires now + 3600 s. Two tag reads, one put, no S3 cache put |
| BR2 | Both buckets allowed, first call fills the cache; 2 h later (past the profile lifetime and the Tag cache) one bucket loses its Allow tag; second call | The first call's exact result (`toEqual`): both templates, including the untagged bucket's template, `partialData: false`. Not the allowed bucket's items with `partialData: true` | The same entry: status `200`, body unchanged (byte for byte). Expiry moved from first call + 3600 s to second call + 3600 s (now + 3600 s, 7200 s later than before). Two tag reads and one put during the second call, so the refresh ran and the denied bucket was skipped |
| BR3 | Both buckets denied, empty cache | `null` | One entry: status `500`, body `null`, expires now + 3600 s |

The mechanism, from reading `Templates.list` and the DAO: a skipped bucket is added to `errors`, `partialData` becomes `true`, and `services/templates.js` then returns `ApiRequest.error({ body: list })`. cache-data treats that as a failed fetch. With no previous entry it stores the status-500 entry with a `null` body and the caller gets `null`. With a previous entry it logs the failed refresh, keeps the old body, and extends the expiry by the profile lifetime.

Follow-up observed in the recording pass and removed from the test (Requirement 12 does not ask for it): in BR1, 10 minutes later with the denied bucket tagged and the Tag cache reset, `Templates.list` again returned `null`. It read no tags and made no put. The stored 500 entry (now 3000 s from expiry) was served until it expires. So after the owner tags the bucket, a stage that had no previous entry keeps returning `null` for up to 1 h (the profile lifetime, 3600 s). This supports Known limit 1's advice to tag every configured bucket before the first request and is worth one sentence in the docs (task 8.1).

#### C17 and C20

| Claim | Meaning (design 4.7) | Status |
|-------|----------------------|--------|
| C17 | BR1 returns no `partialData: true` list with the allowed bucket's items | **Confirmed.** The caller receives `null`. The allowed bucket's items are not returned at all |
| C20 | BR2 returns stale content and extends it by 3600 s | **Confirmed.** The caller receives the first result with the untagged bucket's template and `partialData: false`; the entry's expiry moves to now + 3600 s with an unchanged body |

Both are confirmed, so S5 is drafted (task 7.1) and describes only these two behaviors. Both limits link S5 (Requirement 15.3).

#### Wording corrections for task 8.1 and task 13.2

Known limit 1 as written in design 5.1 and Requirement 15.1 is wrong. It says a list that also covers tagged buckets "can return the previous cached result (extended by 1 hour on each failed refresh) or an empty result". The test shows two different behaviors, and neither is an empty result:

- With no previous entry (BR1, BR3), the caller receives `null` (no result at all, not an empty list), and that failure is cached for 1 hour. Tagging the bucket does not help until the entry expires.
- With a previous entry (BR2), the caller receives the previous cached result, extended by 1 hour on each failed refresh. The previous result can still contain the untagged bucket's items and shows `partialData: false`.

Use this wording for limit 1 in the four documents and in the changelog Known limits sub-bullet: while any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`. A stage with no cached list returns no result (`null`), and that failure is cached for 1 hour. A stage with a cached list returns the previous result, extended by 1 hour on each failed refresh. Tag every configured bucket. Drop "or an empty result" everywhere.

Limit 2 (design 5.1, Requirement 15.2) matches the test (BR2): a removed tag does not stop the cached content, and each failed refresh extends it by 1 hour. Keep its wording. The "24 hours for template content" and "1 hour for lists" lifetimes were not tested here; only the list profile (3600 s) was exercised.

### Local gate baseline (Requirement 13.5)

Task 1.3, on `dev` at `9944aff`, before any change. No stage file loaded. Jest called directly under `timeout`. No stray Jest processes before or after.

| Package | Lint | Test Suites | Tests | Failures |
|---------|------|-------------|-------|----------|
| read-function (`application-infrastructure/src/lambda/read-function`) | `eslint . --max-warnings 0`: pass | 197 passed, 197 total | 2361 passed, 2361 total (1 snapshot passed) | none |
| repo-checks (`application-infrastructure/tests/repo-checks`) | not run (no lint script used in the gate) | 2 passed, 2 total | 33 passed, 33 total | none |

No test failed before the change.

### Local gate (task 6.1, Requirement 13.1 to 13.5): baseline for P6 and B5

Task 6.1, on `dev` at `222b26b` (C3), with no stage file loaded and no source or test file changed. `ps aux | grep -E "jest|node.*test" | grep -v grep` was empty before each run. Jest was called directly under `timeout`, never through `npm test`. The commands are those of design.md "Testing Strategy".

| Package | Lint | Test Suites | Tests | Failures |
|---------|------|-------------|-------|----------|
| read-function | `timeout 300s npm run lint` (`eslint . --max-warnings 0`): pass, exit 0 | `Test Suites: 201 passed, 201 total` | `Tests: 2400 passed, 2400 total` (`Snapshots: 1 passed, 1 total`; 22 s) | none |
| repo-checks | not run (no lint script in the gate) | `Test Suites: 2 passed, 2 total` | `Tests: 33 passed, 33 total` (0.4 s) | none |

P6 and B5 compare CodeBuild's read-function counts with 201 suites and 2400 tests, and repo-checks with 2 suites and 33 tests.

Difference from the task 3.5 gate (199 suites, 2390 tests): +2 suites and +10 tests, which are the architecture test `s3-read-access.test.js` (7 tests, task 4.2) and the brown-out test `templates-brown-out-cache-data.test.js` (3 tests, task 5.1). Difference from the task 1.3 baseline (197 suites, 2361 tests): +4 suites and +39 tests. repo-checks is unchanged (2 and 33).

`sam validate --lint --template template.yml` (run from `application-infrastructure`, no stage file, no AWS profile): ran offline, exit 1 with the same two `W8001` warnings as before this change (`IsNotDevelopment`, `HasReadLambdaManagedPolicies`). The template from `471af0c` (before the code commits) gives the same two warnings, so this change adds no finding. See "sam validate" below.

No test failed, so there was nothing to rerun, no flaky test to report, and no failure in a file this spec edits. The earlier flaky `naming-validation-property.test.js` failure (task 4.3) did not occur in this run.

### Mutation checks (Requirement 13.6)

Task 6.2, on `dev`, after commits C1 to C3. Before each mutation `git status --short -- <file>` printed nothing. Each mutation was a minimal edit, run with the Jest binary directly under `timeout 300s` on only the named files, then undone with `git restore -- <file>`. After each restore `git status --short -- <file>` printed nothing. No other agent's Jest process was running. `RF` = `application-infrastructure/src/lambda/read-function`.

| ID | File | Mutation | Test files run | Result | Failing tests |
|----|------|----------|----------------|--------|---------------|
| M1 | `RF/models/s3-common.js` | `isAccessAllowed` body became `return true;` | `s3-common.test.js`, `s3-common.property.test.js`, `s3-dao-index-priority.test.js` | 3 suites failed, 16 tests failed, 27 passed (43) | U3, U4, U5, U6, U7, U8, U9 (expected), PR1 (expected), D3 (`templates › D3: list skips a bucket without the Allow tag ...`) (expected). Also failed: U10 and D3b (six DAO operations: templates get, templates listVersions, starters get, starters list, agent assets get, agent assets list) |
| M2 | `RF/models/s3-common.js` | `orderNamespaces` body became `return discovered.slice();` | same three files | 3 suites failed, 10 tests failed, 33 passed (43) | O1, O2, O3, O4, O7 (expected), PR2 (expected), D1, D2, D4 (expected). Also failed: U16 |
| M3 | `application-infrastructure/template.yml` | added `- "arn:aws:s3:::*"` to the `S3ReadOnlyObjectAccess` false branch | `RF/tests/unit/architecture/s3-read-access.test.js` | 1 suite failed, 3 tests failed, 4 passed (7) | A5, A6 (expected). Also failed: A7 |
| M4 | `application-infrastructure/template.yml` | fallback `63klabs` became `63klabs-x` in both statements (`S3ReadOnlyBucketAccess` and `S3ReadOnlyObjectAccess`) | same file | 1 suite failed, 2 tests failed, 5 passed (7) | A5, A7 (expected) |

Every expected test failed for its mutation. Each mutation also failed a few tests beyond the design's list (U10, D3b, U16, A7 under M3). These extra failures show the same property is checked from another angle and are not deviations.

Clean status: after M1 to M4 were each restored, `git status --short -- <file>` printed nothing. At the end, `git status --short` shows only `tasks.md` modified and `VERIFICATION.md` and `tasks.meta.json` untracked. No source or test file changed.

### sam validate (Requirement 13.4)

Task 4.3, on `dev`, in a shell with no stage file and `AWS_PROFILE` unset: `timeout 120s sam validate --lint --template application-infrastructure/template.yml`. It needed no credentials and no region lookup. It exits 1 with two cfn-lint warnings, both `W8001` (condition not used): `IsNotDevelopment` and `HasReadLambdaManagedPolicies`. The template at `HEAD` (before this change) gives the same two warnings, so they exist before this change. No finding names `HasAtlantisS3Buckets`, the new statements, or the parameter. Result: no new finding from this change.

Task 4.3 test runs: `tests/unit/architecture/s3-read-access.test.js` alone, 1 suite passed, 7 tests passed (A1 to A7). Full read-function Jest run, second try: 200 suites passed, 2397 tests passed, 1 snapshot passed. The first full run had 1 failure in `tests/unit/utils/naming-validation-property.test.js` (a randomized round-trip property test of naming utilities, not touched by this spec); that file passed when run alone, and the second full run passed all tests. Recorded as a flaky pre-existing property test, not caused by this change.

### DEPLOYMENT.md check (Requirement 14.7)

Task 8.1, on `dev`: `grep -n "atlantis-mcp\|Allow\|IndexPriority" DEPLOYMENT.md` printed one line, `166:#   - Tag: AllowInvalidationEvents=true`. It is the network stack's cache-invalidation tag in a CloudFormation deployment note, and has nothing to do with the bucket tags (`atlantis-mcp:Allow`, `atlantis-mcp:IndexPriority`). `DEPLOYMENT.md` has no bucket-tag content and was not changed (`git status --short DEPLOYMENT.md` prints nothing).

### Documentation (task 8.1, Requirements 4.5, 14.1 to 14.7, 15.1 to 15.4)

Edited (uncommitted, commit C6 is task 8.2): `README.md`, `ARCHITECTURE.md`, `docs/admin-ops/deployment/s3-bucket-tagging.md` (rewritten), `multiple-s3-buckets.md`, `cloudformation-parameters.md`, `agent-asset-layout.md`, `README.md` (deployment), `self-hosting.md`, `docs/end-user/troubleshooting/README.md`, `docs/developer/testing.md`. `template.yml` already carries the component 3.1 description (task 4.1), so it was not touched. `DEPLOYMENT.md`, `CHANGELOG.md`, and `cloudwatch-insights-queries.json` are unchanged.

- Limits: limit 1 uses the replacement wording of task 5.2 (no "or an empty result"); limit 2 keeps the design wording. Both link S5, [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26), because C17 and C20 were confirmed. S1, S3, and S4 are not linked (component 5.3 does not ask for them). Docs say the behavior was observed with the templates list only.
- `63klabs`: pre-R5 wording ("Deployments in another account than `63klabs` need the bucket owner's `s3:GetBucketTagging` grant; until it is in place they receive no `63klabs` content") in `README.md`, `s3-bucket-tagging.md`, `multiple-s3-buckets.md`, `cloudformation-parameters.md`.
- `docs/admin-ops/cloudwatch-insights-queries.json`: unchanged (`git status --short` prints nothing). Its query at line 50 (`S3 Bucket Access Issues`) filters `/bucket/i` and `/atlantis-mcp:Allow/i`. Run in Node against the DAO warning `Bucket my-bucket does not have atlantis-mcp:Allow=true tag, skipping`, both tests are true, so the query still matches. The new `Bucket access tag check denied <bucket> (reason: ...)` line does not match that query (no `access denied`, `missing tag`, or `atlantis-mcp:Allow` text); the query was not edited (Requirement 4.5) and `s3-bucket-tagging.md` gives a separate Logs Insights filter for the new line.
- Markdown pre-check (the component 5.3 checks, run from a `mktemp` script outside the repository, read only): none of the new text has a finding. The edited files still hold findings that were there before this task, for task 8.2: fences without a language at `README.md:26`, `multiple-s3-buckets.md:19,60,118,214,249`, `agent-asset-layout.md:15,34`, `deployment/README.md:24,70`, `self-hosting.md:57,420`, `docs/end-user/troubleshooting/README.md:97,154,195,204,213,252,314`; a broken anchor `#s3-bucket-configuration` in `deployment/README.md`; broken links `tools/README.md` (twice), `integration/`, `use-cases/README.md` in `docs/end-user/troubleshooting/README.md`.

## Stage baselines

Task 1.5, run on `dev` before any push, 2026-12-12 (about 20:27 UTC). `p1_baseline` (E3) ran once per stage, each in its own command with the Clean-stage prefix for that stage only. All calls were read-only (`describe-stacks`, `get-bucket-tagging`, `head-bucket --expected-bucket-owner`, `get-bucket-policy`, `get-bucket-policy-status`). Output went through `redact`. The baseline hashes of the `63klabs` object-read statement are stored outside the repository for R5.

### test (P1)

| Item | Result |
|------|--------|
| `AtlantisS3Buckets` | empty, so `63klabs` is used (1 bucket) |
| `63klabs` tags | `allow-present=false allow-true=false priority-present=false isPublic-present=true` |
| `63klabs` owner | same account |
| `63klabs` policy baseline | readable=yes, statements=1, object-read=1, tag-read-granted=false |
| `63klabs` `IsPublic` | True |

Expected Reason code for `63klabs` (E3 table, `allow-present=false`): `tag-missing`. The bucket is in the stage's own account, so `access-denied` from the Read role for it would be a failure (Requirement 22.3). The bucket serves nothing after deploy until the owner adds `atlantis-mcp:Allow=true`.

### beta (B1)

| Item | Result |
|------|--------|
| `AtlantisS3Buckets` | empty, so `63klabs` is used (1 bucket) |
| `63klabs` tags | `allow-present=false allow-true=false priority-present=false isPublic-present=true` |
| `63klabs` owner | same account |
| `63klabs` policy baseline | readable=yes, statements=1, object-read=1, tag-read-granted=false |
| `63klabs` `IsPublic` | True |

Expected Reason code for `63klabs` (E3 table, `allow-present=false`): `tag-missing`. Same failure rule as `test`.

No bucket other than `63klabs` is configured on either stage, so no `bucket-N` label is used. On `beta`, B1 is repeated before the `beta` push (task 10.1) if this baseline is more than a day old.

## Phase T

Status: **passed** after 2 corrective pushes. The sections below follow the tasks in time order: the check before the first push (task 9.1), the first push and its failure (tasks 9.2 to 9.4), and the corrective pushes, the gate, and the P5 to P9 results for `823edb9` (task 9.5).

| Push | Commit | Push time (UTC) | Execution | Result |
|------|--------|-----------------|-----------|--------|
| first | `be3a269` | 2026-12-13T17:24:27 | `f85ea66b-dabb-4d9c-b921-2ea73aa43206` | Failed in `Build` / `PackageExport` / `PRE_BUILD` (auth-function tests, `unknown tag !<!Split>`) |
| corrective 1 | `0730574` | 2026-12-13T17:55:43 | `38b68b96-288d-485f-8abb-afb4b7979732` | Failed in `Build` / `PackageExport` (read-function BR2, 60 s lifetime instead of 3600 s) |
| corrective 2 | `823edb9` | 2026-12-13T18:03:47 | `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2` | **Succeeded** |

Expected cases seen for `823edb9` (Requirement 22.1): the only configured bucket `63klabs` skipped with Reason `tag-missing` (matches P1), the DAO warning, cache-data `Extending cache expires` lines, PostDeploy `Outcome: passed`, and all three unkeyed lists returning HTTP 200 with JSON-RPC error `-32603`. No Requirement 22.3 failure on `823edb9`. Test gate (Requirement 23.10): **passed**. Verified test SHA: `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`.

### Before the first push (task 9.1)

Re-run on 2026-12-13 about 17:20 UTC, after the owner settled the two stops of the first attempt. State checked at the start: `dev` at `be3a269`, `git status --short` shows only this spec's `tasks.md` (modified) and `VERIFICATION.md` and `tasks.meta.json` (untracked), so the working tree and `dev` did not change since the first attempt. `origin/dev` is at `c1684ab`; `origin/test` and `origin/beta` are both at `3e93dfe`. No push, no commit, no staging, no AWS write call.

| Check | Result |
|-------|--------|
| `names_check` (E1) | `names check done`, no `NEW NAME` line. Recorded from the first attempt; not re-run because the working tree and `dev` did not change (the `.env-*` files are not tracked, so only `git status` and `dev` could be checked) |
| read-function lint | `eslint . --max-warnings 0`: pass. Recorded from the first attempt, not re-run |
| read-function Jest | `Test Suites: 201 passed, 201 total`, `Tests: 2400 passed, 2400 total`, `Snapshots: 1 passed`. Equals the task 6.1 baseline (201 and 2400). Recorded from the first attempt, not re-run |
| repo-checks Jest | `Test Suites: 2 passed, 2 total`, `Tests: 33 passed, 33 total`. Equals the task 6.1 baseline (2 and 33). Recorded from the first attempt, not re-run |
| `poll_idle 14` (E4) on `test` | **Passed, one call.** Output: `idle: <execution ID> Succeeded`. The newest execution of the `test` pipeline is `Succeeded` (execution `d5219108-8fdb-4d2d-91b3-e5d511c9b299`). Idle on the first poll, no wait. See Deviations for the extra `None` output line |
| Ride-along (P3) | **Passed.** Only non-spec commit is `9944aff`, owner-allowed (see Deviations) |

#### Ride-along list (`git fetch origin && git log --format='%h %s' origin/test..dev`)

| SHA | Subject | Verdict |
|-----|---------|---------|
| `be3a269` | `0-0-8-check-bucket-access-tag: document the enforced bucket tag, ...` (C6) | this spec |
| `c1684ab` | `0-0-8-check-bucket-access-tag: record the spin-off issue URLs` (C5) | this spec |
| `df0773e` | `0-0-8-check-bucket-access-tag: draft the spin-off issues` (C4) | this spec |
| `222b26b` | `0-0-8-check-bucket-access-tag: test the brown-out path ...` (C3) | this spec |
| `cfa7524` | `0-0-8-check-bucket-access-tag: scope the Read role S3 statements ...` (C2) | this spec |
| `3723136` | `0-0-8-check-bucket-access-tag: enforce the atlantis-mcp:Allow tag ...` (C1) | this spec |
| `471af0c` | `0-0-8-check-bucket-access-tag: spec documents` | this spec |
| `0b91450` | `0-0-8-check-bucket-access-tag: spec documents` | this spec |
| `9944aff` | `spec 0-0-8-check-bucket-access-tag, rate-limit-record, version-scoped-rollback` | **owner-allowed ride-along** (documents only, 13 files; `TODO.md` +1 line) |

`git show --stat 9944aff` confirms the owner's description: this spec's `PLAN.md`, `design.md`, `requirements.md`, `tasks.md`; the same four documents of `0-0-8-rate-limit-record-shared-across-tiers` and `0-0-8-version-scoped-rollback-alarms`; one added line in `TODO.md`. No code or template change. Nine commits, eight with the spec prefix.

#### Result

All task 9.1 checks pass. It is safe to push (task 9.2): the idle check shows the `test` pipeline idle, the local gate equals the task 6.1 baseline, no new stage variable name exists, and the only commit without the spec prefix is the owner-allowed `9944aff`. One caution for task 9.2 and later: the idle and poll functions have the end-anchored status match described in the last Deviations bullet, so confirm the pipeline state before the push by reading the status text in the output, not by the return code alone.


### P4 push (task 9.2)

| Item | Value |
|------|-------|
| Pushed SHA (`git rev-parse --short dev`) | `be3a269` |
| `origin/test` after `git fetch origin test:test` (short) | `be3a269` |
| `origin/test` after the fetch (full) | `be3a269e967c8d8a33e9c5a3d9a87ef63c1c5cdc` |
| Push time, UTC ISO (taken right after the `dev:test` push returned) | `2026-12-13T17:24:27` |
| Push time, ms (`date +%s%3N`; feeds `logs_check`) | `1797182667099` |
| Pipeline idle before the push | Yes. `poll_idle 1` after the runbook fix printed `idle: d5219108-8fdb-4d2d-91b3-e5d511c9b299 Succeeded` |
| `git push origin dev` | `c1684ab..be3a269`, exit 0 |
| `git push origin dev:test` | `3e93dfe..be3a269`, exit 0 (fast-forward, no rejection) |
| `git status --porcelain --untracked-files=no` before the push | Only ` M .kiro/specs/0-0-8-check-bucket-access-tag/tasks.md` (this run's task ticks) |
| `git log --format='%h %s' origin/test..dev` before the push | The same 9 commits as task 9.1 (8 spec commits and the owner-allowed `9944aff`); `origin/test` had not moved (`3e93dfe`) |

`beta_extras` later takes the ISO value `2026-12-13T17:24:27` only if the same value is wanted for `test`; for `beta` it takes the `beta` push time (task 10.2).

### P5 poll (task 9.3)

| Item | Value |
|------|-------|
| First attempts | Two `find_execution` calls (about 17:24 and 17:30 UTC) printed `POLL: no execution for the SHA`. The cause was the extra `None` pagination line in the `--max-items` text output, which failed the anchored ID match (see Deviations). The execution already existed |
| `pipeline_newest` (diagnosis) | `f85ea66b-dabb-4d9c-b921-2ea73aa43206` `Failed`. Not the previous idle execution `d5219108-8fdb-4d2d-91b3-e5d511c9b299`, which was not used |
| `find_execution be3a269e967c8d8a33e9c5a3d9a87ef63c1c5cdc` (after the fix) | Printed `f85ea66b-dabb-4d9c-b921-2ea73aa43206`, exit 0. The execution's `sourceRevisions[0].revisionId` equals the pushed SHA |
| Execution ID | `f85ea66b-dabb-4d9c-b921-2ea73aa43206` |
| `poll_execution f85ea66b-dabb-4d9c-b921-2ea73aa43206 14` (1 call) | Printed `f85ea66b-dabb-4d9c-b921-2ea73aa43206 Failed`, exit 0 (already terminal on the first poll) |
| Final status | `Failed` |
| Duration | Not available. No runbook function prints the execution's start and last-update times, and the run stayed within the owner's allowed command shapes. The execution was already `Failed` when first seen, at least 11 minutes after the push (17:24:27 UTC) |

The run stopped here, as the task says for `Failed`. Which stage and action failed was not read (`action_builds` was not run). Task 9.4 onward needs that before any decision about a corrective push, and the failure counts toward the corrective-push cap only if its cause is a failure of this change (Requirement 22.3).

### P6 to P9 (task 9.4): stopped after the first P6 finding

State: the run **stopped** at the failing-line read. No push, commit, staging, repository change, or AWS write. P7, P8, and P9 were **not run**.

| Item | Result |
|------|--------|
| `action_builds f85ea66b-dabb-4d9c-b921-2ea73aa43206` | `Build PackageExport Failed`; `Source ApplicationSource Succeeded`. No Deploy, PostDeploy, or other stage action exists in the execution, so the pipeline never reached CloudFormation or PostDeploy |
| `build_lines f85ea66b-dabb-4d9c-b921-2ea73aa43206 Build` | Build `23c19669-2fae-4f11-9194-35e6f4651388`. Phases: `SUBMITTED`, `QUEUED`, `PROVISIONING`, `DOWNLOAD_SOURCE`, `INSTALL` all `SUCCEEDED`; **`PRE_BUILD` `FAILED`**; `FINALIZING` `SUCCEEDED`; `COMPLETED` no status. The read-function filter printed no line: no `Processing function:` line was reached, so no lint, `Test Suites:`, or `Tests:` line exists. The read-function Jest baseline (201 suites, 2400 tests) was therefore never compared |
| Failing lines (redacted) | **Not read.** The only command that could print them was blocked (see below) |
| Judgment on cause (Requirement 22.3, E15) | **Not decidable yet.** The failure is in the `PRE_BUILD` phase of the `PackageExport` build action, before any function is processed (so before lint and Jest). It is therefore not a lint or Jest failure of the read function. Whether this change caused it (for example a buildspec or template pre-build step that now rejects something) or it is unrelated (a pre-build script, a dependency or network step, a transient failure) needs the failing log lines. Do not count it toward the Corrective push cap until the lines are read |
| P7 `iam_check` | Not run (stopped). The stack status and role policy would describe the previous deploy, because the execution never reached a deploy action |
| P8 `mcp_call` (4 requests) | Not run. No request was sent. `RF/utils/mcp-protocol.js` was not read, so the `jq` path in `mcp_call` is not confirmed |
| P9 `logs_check 1797182667099` | Not run. It would describe the previous deploy |
| Requirement 22.1 cases seen | None. No expected case (stale content, empty result with `errors`, content) was observed, because nothing was deployed |

Blocked command (complete refusal text and shape, per the stop rule):

- Refusal text: `Kiro blocked this action: The command sources .env-test (which likely contains credentials/secrets) and a runbook script, then calls build_failure which reads AWS CodePipeline and CloudBuild logs (read-only AWS API calls). Find a safer approach; don't try to work around this.`
- Command shape: `unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init test && buckets_load && build_failure f85ea66b-dabb-4d9c-b921-2ea73aa43206 Build 40`. This is the owner's allowed shape except that the function is the new `build_failure`, which has no allow rule. `action_builds` and `build_lines` ran with the same shape and were not refused. No other way to read the stage files or the log was tried.

Owner options to continue: (a) allow `build_failure` in the same shape (it prints at most the last 80 lines of the failed build's log through `redact`); (b) run `build_lines f85ea66b-dabb-4d9c-b921-2ea73aa43206 Build` is already known to give no lines, so the owner reads the `PackageExport` build log of `23c19669-2fae-4f11-9194-35e6f4651388` in the console and pastes the failing lines; (c) decide that P7 to P9 stay skipped until a deploy succeeds.

### P6 to P9 (task 9.4, re-run after the owner allowed `build_failure *`)

State: no push, commit, staging, repository change, or AWS write. The only file written is this Record. P7 ran for the stack status only; P8 and P9 were **skipped** because the pushed SHA was never deployed.

#### Failing lines (redacted)

`build_failure f85ea66b-dabb-4d9c-b921-2ea73aa43206 Build 40` and then `... Build 80` (the cap) each printed `total-lines 1558` and the tail of the `PRE_BUILD` log of build `23c19669-2fae-4f11-9194-35e6f4651388`. The tail is only the echo of the failing command and CodeBuild's reason. The error output of the failing step lies above the 80-line cap. Nothing in the printed lines is an account ID, stage resource name, ARN, or stage value (checked before quoting). The last lines are:

```text
  # >! Fails the build through `|| exit 1`, as the test line above does.
  npm audit --omit=dev --audit-level=high || exit 1
  cd "$CODEBUILD_SRC_DIR"
done
. Reason: exit status 1
```

The echoed command is the `for func_dir in application-infrastructure/src/lambda/*/` loop of `application-infrastructure/buildspec.yml` (`pre_build`, lines 93 to 138). That loop is one multi-line command, so the printed block does **not** say which function directory or which of its steps (`npm install`, `npm run lint || exit 1`, `NODE_ENV=test npm test || exit 1`, the two `npm audit --include=dev` lines, `npm install --omit=dev`, `npm audit fix --force --omit=dev`, `npm audit --omit=dev --audit-level=high || exit 1`) returned 1. Every earlier `pre_build` command (root `npm ci`, lint, test, audit) succeeded, because the failing command is the loop.

#### Evidence for the cause

| Check | Result |
|-------|--------|
| `git diff 3e93dfe..be3a269 --name-only` filtered for `package.json`, `package-lock.json`, `buildspec`, `build-scripts`, `.nvmrc` | No match. The buildspec, the build scripts, and every package manifest and lockfile are identical to the deploy that succeeded (execution `d5219108-8fdb-4d2d-91b3-e5d511c9b299`) |
| Code changed in `application-infrastructure/src` | Only `read-function` (`models/s3-*.js` and tests). `auth-function`, `cleanup-function`, `doc-indexer`, `layers`, and `s3-vectors-provisioner` are unchanged |
| Was `read-function` reached? | **No.** `build_lines f85ea66b-... Build` printed no `Processing function: ... read-function` line. The same function on the previous good execution printed `Processing function: .../read-function/`, `> eslint . --max-warnings 0`, `Test Suites: 197 passed`, `Tests: 2361 passed`, so the filter works. The loop runs the directories alphabetically (`auth-function`, `cleanup-function`, `doc-indexer`, `layers` skipped, `read-function`). The failing step therefore ran in `auth-function`, `cleanup-function`, or `doc-indexer`, all unchanged by this spec. The tail cannot say which of the three |
| Local `npm audit --omit=dev --audit-level=high` in each of the five function directories (read-only) | `found 0 vulnerabilities`, exit 0, for all five |
| Local `npm audit --include=dev --audit-level=critical` in the three earlier functions (read-only) | Exit 0 (17 moderate advisories each, no critical) |

#### Judgment (Requirement 22.3, E15)

**Superseded by "P6 (task 9.4, third run)" below: the failure is caused by this change** (`!Split` in `template.yml` and two `auth-function` tests that do not know it). The text that follows was the judgment before the failing step was read, and its guess about `npm audit` or the network was wrong.

~~Not caused by this change, as far as the evidence reaches. The failing step itself is not identified.~~

- The build failed in a function this change did not touch, before the read-function was processed, with a buildspec, scripts, and lockfiles identical to the passing build. The read-function lint, Jest, and audit steps (the only code this change affects) never ran in this build, so the failure says nothing about them.
- The most likely class is an external or time-dependent step in one of the three earlier functions: an npm registry or network error in `npm install` or `npm audit`, or an advisory that was published between the two builds. This was **not** confirmed. Run today from this machine, both audit gates pass, which does not rule out the state at 17:24 to 17:35 UTC on 2026-12-13 (the build ran in CodeBuild with `npm audit fix --force` applied in between).
- E15 row: "Failure in another spec's code or a platform stack: report, do not fix", or "Flake: one empty-commit re-run, counted toward the cap". Which row applies depends on the failing step, which the 80-line cap does not show. Not counted toward the Corrective push cap by this record. Task 9.5 decides.
- No fix, push, or retry was made.

What would identify the step: the owner reads the `PackageExport` build log of `23c19669-2fae-4f11-9194-35e6f4651388` in the console, around the last `Processing function:` line before the failure. A `build_failure` cap above 80 lines, or a filter that prints the last `Processing function:` line and the lines after it, would also work. Neither was added, as instructed.

#### P6 to P9 results

| Item | Result |
|------|--------|
| `action_builds` | Unchanged from above: `Build PackageExport Failed`. No Deploy or PostDeploy action |
| P6 read-function counts, `Deployment complete`, `Outcome: passed`, `T1.1` | Not available. No such line exists, because no read-function step, deploy, or PostDeploy ran for this SHA |
| P7 `iam_check` | Ran to record the stack status. Output: `UPDATE_COMPLETE`; `wildcard-s3-resource=true s3-statements=1`; `63klabs GetObject=allowed`; `63klabs GetBucketTagging=allowed`; `invented-bucket s3:GetObject=allowed`; `invented-bucket s3:GetBucketTagging=allowed`. This is the **previous deploy** (commit `3e93dfe`): the old wildcard S3 statement is still in the `ReadLambdaResourceAccessPolicies` policy of `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`. It does **not** meet the expected result of Requirement 23.9 (`wildcard-s3-resource=false s3-statements=2`, `implicitDeny` for the invented bucket), and it is not a failure of the change, because the change was never deployed. It proves that no CloudFormation update for this SHA happened |
| P8 `mcp_call` (4 requests) | **Skipped.** No deploy of this SHA, so the responses would describe the previous deploy. No request was sent. `RF/utils/mcp-protocol.js` was not read, and the `jq` path in `mcp_call` is still unconfirmed (E9) |
| P9 `logs_check 1797182667099` | **Skipped.** The Read function did not change, so the log pattern counts since the push time would describe the previous deploy. Not run |
| Requirement 22.1 cases seen | None. No stale content, empty result with `errors`, or content case was observed, because nothing was deployed |
| Test gate (Requirement 23.10) | **Not met.** P5 ended `Failed`, and P6 to P9 have no results for this SHA. `beta` must not be promoted |

### P6 (task 9.4, third run): failing function and step found, caused by this change

State: no push, commit, staging, repository change, or AWS write. P7 to P9 are **unchanged** from the previous run and were not re-run (P7 `iam_check` recorded the previous deploy; P8 and P9 skipped because nothing deployed). The only file written is this Record (and `/tmp/bucket-tag-runbook.sh`, see Deviations).

`build_failure f85ea66b-dabb-4d9c-b921-2ea73aa43206 Build 80` (with the reworked internals) printed `total-lines 1558 non-blank-lines 680`, the last `Processing function:` line (`auth-function`), and the first error-like line. Nothing printed was an account ID, ARN, stage resource name, or other stage value (checked before quoting; `63klabs` is the public bucket and `<account-id>` did not appear). The failing step:

- **Function:** `application-infrastructure/src/lambda/auth-function/`. Its `npm install` and `npm run lint` passed, and `npm test` started.
- **Step:** `NODE_ENV=test npm test || exit 1`. Jest printed `PASS` for 22 suites, then:

```text
FAIL tests/property/cognito-env-var.property.test.js
  ● Test suite failed to run
    YAMLException: unknown tag !<!Split> (2030:13)
     2027 |               - !Sub
     2028 |                 - "arn:aws:s3:::${BucketList}"
     2029 |                 - BucketList: !Join [",arn ...
     2030 |             - - "arn:aws:s3:::63klabs"
    --------------------^
     2031 |           - Sid: S3ReadOnlyObjectAccess
    ...
     44 |   return yaml.load(content, { schema: buildCfnSchema() });
    at generateError (node_modules/js-yaml/lib/loader.js:197:10)
```

The log lines after the first `FAIL` were not read beyond the stack trace. The 22 `PASS` suites were before the failing one, and the printed window ended inside the stack trace of the first failure, so whether a second suite also failed in the CI run was not read from the log. The local run below shows two.

#### Evidence

| Check | Result |
|-------|--------|
| `git diff 3e93dfe..be3a269 -- application-infrastructure/template.yml` | Two `!Split` lines added. Only commit `cfa7524` ("scope the Read role S3 statements to the configured buckets", this spec's task 4) touches `template.yml` in that range |
| Local run, read-only: `NODE_ENV=test node ... jest.js tests/property/cognito-env-var.property.test.js tests/unit/xray-template-config.test.js --coverage=false` in `auth-function` | `Test Suites: 2 failed, 2 total`, `Tests: 0 total`, both `YAMLException: unknown tag !<!Split> (2030:13)`. Reproduces the CI failure; `git status --short` unchanged afterwards |
| Cause in the tests | Both files build their own `yaml.DEFAULT_SCHEMA.extend(...)` of CloudFormation tags (`Ref`, `Sub`, `If`, `GetAtt`, `Join`, `Equals`, `Not`, `And`, `Or`, `Condition`, `Select`, `FindInMap`) with no `Split`, then `yaml.load` the real `application-infrastructure/template.yml`. The five `read-function/tests/unit/architecture/*.test.js` files that load the template include `Split` and pass |
| Other test files that load a CloudFormation schema | `grep` over `application-infrastructure` (excluding `node_modules`): only the two `auth-function` files above lack `Split`. `doc-indexer` and `cleanup-function` tests do not load the real `template.yml`, so the later functions in the loop are not expected to fail on this |
| Previous successful execution `d5219108-8fdb-4d2d-91b3-e5d511c9b299` (commit `3e93dfe`) | Build `fbc4016d-510b-4157-b32c-58d4e9d07022`: every phase `SUCCEEDED` (`PRE_BUILD`, `BUILD`, `POST_BUILD`, `UPLOAD_ARTIFACTS`); read-function `Test Suites: 197 passed`, `Tests: 2361 passed`. `auth-function` passed there because that `template.yml` had no `!Split` |
| `npm audit` and network | Not involved. The failing step is Jest in `auth-function`, before any audit line of that function; the earlier guess (flaky `npm audit` or registry) is **withdrawn** |

#### Judgment (Requirement 22.3, E15)

**Caused by this change.** `cfa7524` added `!Split` to `template.yml`; two `auth-function` tests parse that file with a schema that does not know `Split`. The task 1.4 and 6.1 inventory covered the `read-function` tests only, so these two files were not run in the local gate (the task 6.1 baseline counted `read-function` and `repo-checks`). This is not a flake, not another spec's code, and not a platform issue. It counts toward the corrective-push cap (+1) once a fix is pushed.

#### Recommendation for task 9.5 (E15 row: fix on `dev`, local gate, E2, back to task 9.1)

1. In `application-infrastructure/src/lambda/auth-function/tests/property/cognito-env-var.property.test.js` and `.../tests/unit/xray-template-config.test.js`, add `new yaml.Type('!Split', { kind: 'sequence', construct: (data) => ({ 'Fn::Split': data }) })` to the `cfnTypes` list. `template.yml` lines 2025 and 2038 use `!Split` in block-sequence form (delimiter, then source), so `kind: 'sequence'` is right. Change nothing else in those files.
2. Run the **auth-function** lint and full Jest, and also `cleanup-function` and `doc-indexer` (the CI loop runs all three before `read-function`, and none was run in the local gate). Record the counts. Run `read-function` and `repo-checks` again only if those files changed (they do not).
3. Record this as a deviation from the task 6.1 gate: the local gate must run every function directory the buildspec loop builds, in the loop's order.
4. Commit through E2, push `dev` and `dev:test`, then repeat tasks 9.1 to 9.4. Corrective push count: 1.
5. Not needed: a change to `template.yml`, the buildspec, or any package manifest.

### Test gate, corrective pushes, and P5 to P9 for `823edb9` (task 9.5)

Date: 2026-12-13, 17:35 to 18:15 UTC. **Corrective push count: 2 of at most 3** (corrective push 1 = `0730574`, corrective push 2 = `823edb9`). First push `be3a269` is not a corrective push.

#### Push history on `test`

| # | Commit | Push time (UTC) | Push time (ms, taken just before the push) | Execution | Result |
|---|--------|-----------------|--------------------------------------------|-----------|--------|
| first | `be3a269` | 2026-12-13T17:24:27Z | 1797182667099 | `f85ea66b-dabb-4d9c-b921-2ea73aa43206` | Failed: `Build` / `PackageExport` / `PRE_BUILD`, auth-function (two suites, `unknown tag !<!Split>`) |
| corrective 1 | `0730574e47ebff086e54ffbbc2e32bec2bcb1041` | 2026-12-13T17:55:43Z | 1797184543338 | `38b68b96-288d-485f-8abb-afb4b7979732` | Failed: `Build` / `PackageExport`; auth-function now passed, read-function `tests/unit/services/templates-brown-out-cache-data.test.js` BR2 failed (`Expected: 1768482000, Received: 1768478460`) |
| corrective 2 | `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` | 2026-12-13T18:03:47Z | 1797185027341 | `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2` | **Succeeded** (Source, Build, Deploy GenerateChangeSet and ExecuteChangeSet, PostDeploy) |

`git rev-parse origin/test` after each push: `0730574e47ebff086e54ffbbc2e32bec2bcb1041`, then `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`. Both pushes were fast-forwards (`be3a269..0730574`, `0730574..823edb9`) with no rejection. Only `git push origin dev` and `git push origin dev:test` were used.

#### Corrective push 1: `Fn::Split` tag in the auth-function template tests

- Fix (`0730574`, 2 files, +2 lines): added `new yaml.Type('!Split', { kind: 'sequence', construct: (data) => ({ 'Fn::Split': data }) })` after the `!Select` entry in the `cfnTypes` list of `auth-function/tests/property/cognito-env-var.property.test.js` and `auth-function/tests/unit/xray-template-config.test.js`. Same style as `!Join`, `!Select`, `!FindInMap`.
- Both `!Split` uses in `template.yml` (`ReadLambdaResourceAccessPolicy`, the `S3ReadOnlyBucketAccess` and `S3ReadOnlyObjectAccess` statements, lines about 2025 and 2038) are block sequences (`- !Split` then `- ","` and `- !Sub ...`), so `kind: 'sequence'` is right.
- Tags used in `template.yml`: `!And !Condition !Equals !FindInMap !GetAtt !If !Join !Not !Ref !Split !Sub`. After the fix, both auth-function schemas cover all of them.
- Search for other parsers of `application-infrastructure/template.yml`: `grep -rl "template.yml"` over `*.js *.mjs *.py *.sh` in `application-infrastructure`, `node_modules` excluded (35 files), plus a search for `js-yaml`, `yaml.load`, `yaml.Type`, `DEFAULT_SCHEMA`, and `readFileSync` of the template. Result:
  - Parse the real template with a YAML schema: `read-function/tests/unit/architecture/{origin-secret-template,s3-read-access,endpoint-and-client-address,users-table-access,openapi-integration-targets}.test.js` (all list `Split`, `Join`, `Sub`, `If`, `Not`, `Equals`, `Ref`, `And`, `Condition`, `FindInMap`, `GetAtt`) and the two auth-function files (fixed).
  - Read the template as text only: `tests/postdeploy-verify/helpers/fake-mcp-server.mjs`, `tests/postdeploy-verify/fake-mcp-server-tests.jest.mjs` (regex on the `Cors` stanza), `build-scripts/update_template_timestamp.py` (`re.sub` on `AutoPublishCodeSha256` and `VersionDescription`).
  - Mention `template.yml` only as a file name or in comments: the other 24 files (`read-function` config, routes, services, utils and their tests, `doc-indexer` extractors and tests, `doc-ai-common/vector-store-s3.js`). `doc-indexer/lib/extractors/cloudformation.js` has its own schema that includes `Split`, and parses user templates, not this one.
  - `openapi-method-handling.test.js` uses `yaml` for `template-openapi-spec.yml`, not `template.yml`. `tests/repo-checks` and the `buildspec` tests parse buildspecs and `dependabot.yml`.
  - Nothing else would fail; no other file changed.

#### Corrective push 2: brown-out test and the build environment

- Cause: in the pipeline's build, `DebugAndLog.isProduction()` is false (see Deviations), so `config/connections.js` gives the `templates-list` profile 60 s. BR2 of `templates-brown-out-cache-data.test.js` expected 3600 s (now + 3600, got now + 60). Locally the variable is unset, so the environment is `PROD` and the test passed.
- Reproduced locally first: `DEPLOY_ENVIRONMENT=TEST NODE_ENV=test npm test` in `read-function` gave `Test Suites: 1 failed, 200 passed, 201 total; Tests: 1 failed, 2399 passed, 2400 total`, the same BR2 test.
- Fix (`823edb9`, 1 file, +6 lines): `process.env.CACHE_DATA_ENV = 'PROD'` (with a `// >!` comment) before the first `require` in the test file. Nothing else in the file changed.

#### Local gate (matches the buildspec; run again after each fix)

Order of the buildspec loop. For each directory: `npm run lint` (`eslint . --max-warnings 0`), then `NODE_ENV=test npm test`. `npm install --include=dev` was not run (`node_modules` present, and it could rewrite `package-lock.json`). `npm audit --include=dev --audit-level=critical`: exit 0 for all five function directories. The `npm audit fix --force`, `--omit=dev` reinstall, and `npm audit --omit=dev --audit-level=high` steps were not run (they change `node_modules` and lock files).

| Directory | Lint | Suites | Tests | Same with `DEPLOY_ENVIRONMENT=TEST` |
|-----------|------|--------|-------|-------------------------------------|
| `tests/repo-checks` (runs before the loop) | pass | 2 | 33 | pass (2 / 33) |
| `auth-function` | pass | 45 | 559 | pass |
| `cleanup-function` | pass | 2 | 18 | pass |
| `doc-indexer` | pass | 36 | 561 | pass |
| `read-function` | pass | 201 | 2400 (1 snapshot) | pass after the fix (2400; before the fix: 1 failed) |
| `s3-vectors-provisioner` | pass | 2 | 36 | pass |
| `layers/doc-ai-common` (second loop) | pass | 12 | 247 | pass |
| `layers/search-common` (second loop) | pass | 3 | 40 | pass |
| `layers/tier-common` (second loop) | pass | 2 | 169 | pass |

Baselines hold: `read-function` 201 suites and 2400 tests; repo-checks 2 suites and 33 tests. A process check before the run found no `jest` or `node ... test` process.

#### E2 commits

Each commit: `commit_msg`, Command A (test prefix, `scan_mark`), Command B (beta prefix, `scan_mark && commit_scanned`). Staged by explicit path only; `git diff --cached --stat` showed the 2 files (`0730574`) and the 1 file (`823edb9`). `test scan passed` and `beta scan passed` both times. Not staged: `VERIFICATION.md`, `tasks.md`, `tasks.meta.json`, `TODO.md`, stage files, other specs.

- `0730574` `0-0-8-check-bucket-access-tag: fix auth-function template tests for the Fn::Split tag`
- `823edb9` `0-0-8-check-bucket-access-tag: pin the brown-out test to the production environment`

#### Tasks 9.1 to 9.4 for each corrective push

| Step | Corrective push 1 (`0730574`) | Corrective push 2 (`823edb9`) |
|------|-------------------------------|-------------------------------|
| `names_check` | `names check done`, no `NEW NAME` | same |
| `poll_idle 14` | `idle: f85ea66b-... Failed` (one call) | `idle: 38b68b96-... Failed` (one call) |
| Ride-along `git log --format='%h %s' origin/test..dev` | only `0730574` | only `823edb9` |
| `git push origin dev` | `be3a269..0730574` | `0730574..823edb9` |
| `git push origin dev:test` | `be3a269..0730574` | `0730574..823edb9` |
| `find_execution <SHA>` | `38b68b96-288d-485f-8abb-afb4b7979732` | `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2` |
| `poll_execution` | one call: `Failed` | one call: `Succeeded` |
| `action_builds` | `Build PackageExport Failed`; `Source ApplicationSource Succeeded` | all five actions `Succeeded` |
| Failure reading | `build_failure <ID> Build 80`: `FAIL tests/unit/services/templates-brown-out-cache-data.test.js`, BR2, line 264, in `read-function` | none needed |

#### P5 to P9 for `823edb9` (execution `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2`)

| Check | Result |
|-------|--------|
| P5 pipeline | `Succeeded`. Actions: `Source ApplicationSource`, `Build PackageExport`, `Deploy GenerateChangeSet`, `Deploy ExecuteChangeSet`, `PostDeploy PackageExport`, all `Succeeded` |
| P6 `build_lines ... Build` | Build `fae83c9c-0ac3-40f3-81b8-ceb175a90321`, all phases `SUCCEEDED`. read-function: `eslint . --max-warnings 0`, `Test Suites: 201 passed, 201 total`, `Tests: 2400 passed, 2400 total` |
| P6 `build_lines ... PostDeploy` | Build `cd97e6fd-5544-4541-b7fd-1377c3ebf67f`, all phases `SUCCEEDED`. `Deployment complete. 22 file(s) synced`. `[05-verify-deployment] Core: 38 passed, 0 failed, 0 skipped. Advisory: 4 passed, 1 warned, 5 skipped`. `Outcome: passed` |
| P7 `iam_check` | `UPDATE_COMPLETE`; `wildcard-s3-resource=false s3-statements=2`; `63klabs` `GetObject=allowed` and `GetBucketTagging=allowed`; `invented-bucket` `s3:GetObject=implicitDeny` and `s3:GetBucketTagging=implicitDeny`. The wildcard S3 statement of the previous deploy is gone |
| P8 `mcp_call` (read `utils/mcp-protocol.js` first: a `tools/call` result keeps `content` at `.result.content`, so the `jq` path in `mcp_call` is right) | `server/discover status=200`; `list_templates`, `list_starters`, `list_agent_assets`: `status=200 rpc-error code=-32603` (4 unkeyed requests, no API key) |
| P9 `logs_check 1797185027341` | `does not have atlantis-mcp:Allow=true tag`: 2 lines, 1 distinct (`Bucket 63klabs ...`). `Bucket access tag check denied`: 2 lines, 1 distinct (`63klabs (reason: tag-missing)`). `Extending cache expires`: 19. `AccessDenied`: 0. `Task timed out`: 0. `Runtime.Unhandled`: 0. `Runtime.ImportModuleError`: 0 |

#### Judgment against Requirement 22

Requirement 22.1 cases seen (the only configured bucket, `63klabs`, has no `atlantis-mcp:Allow` tag, per P1; `tag-missing` expected):

- Pipeline execution `Succeeded`; `[05-verify-deployment]` `Outcome: passed`; advisory warn count 1 (`Advisory: 4 passed, 1 warned, 5 skipped`). Matches.
- Read function log: the untagged-bucket warning for `63klabs`, Reason code `tag-missing`, and cache-data `Extending cache expires` lines. Matches.
- Unkeyed lists: the table lists two outcomes (pre-deploy content extended by 1 h, or an empty result with `errors`). Neither occurred. Each of the three calls returned a JSON-RPC error `-32603` with HTTP 200. This is the caller-visible failure that task 8.1 documented from code reading (`result.templates` on `null` throws, the controller's `catch` returns `INTERNAL_ERROR`) and that limit 2 and spin-off issue S5 cover. It has the same cause as the table's row (untagged only bucket, no list in the cache). I count it as an expected case of 22.1, not as a 22.3 failure, because it is not a Lambda error: the HTTP status is 200, the logs show no `Runtime.Unhandled`, `Task timed out`, or `Runtime.ImportModuleError`, and the Lambda `Errors` metric was not read. The owner may want to confirm this reading.
- Beta `ReadLambdaErrorsAlarm`: not applicable on `test` (beta only).

Requirement 22.3 failures seen on `823edb9`: none. Build, lint, tests, stack update, core verifier, `AccessDenied` (0), tagged-bucket denial (no tagged bucket), `*` S3 resource in the deployed role (`wildcard-s3-resource=false`). The two failures before it (`be3a269`, `0730574`) were 22.3 build and test failures caused by this change and were handled by E15.

#### Result

**Test gate passed.** **Verified test SHA: `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`** (execution `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2`, pushed 2026-12-13T18:03:47Z). Corrective push count: 2 of at most 3 (1 left for the `beta` push, task 10). `dev`, `origin/dev`, and `origin/test` are at `823edb9`; `origin/beta` is untouched at `3e93dfe`.

## Phase B

Status: **passed** with no corrective push. Verified beta SHA `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` (the Verified test SHA, pushed to `beta` as a fast-forward from `3e93dfe` at 2026-12-13T18:16:22), execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64`, `Succeeded` from 2026-12-13T18:16:29 to 18:53:21 UTC (36 min 52 s).

| Check | Result |
|-------|--------|
| P6 Build | `eslint . --max-warnings 0`; read-function `Test Suites: 201 passed`, `Tests: 2400 passed`, equal to the local baseline |
| P6 PostDeploy | `Deployment complete. 22 file(s) synced`; Core 38 passed, 0 failed; `Outcome: passed`; one advisory warning |
| P7 | `UPDATE_COMPLETE`; `wildcard-s3-resource=false s3-statements=2`; `63klabs` allowed; invented bucket `implicitDeny` |
| P8 | `server/discover` 200; the three lists 200 with JSON-RPC error `-32603` |
| P9 | deny line `63klabs (reason: tag-missing)` (equals B1); `AccessDenied`, `Task timed out`, `Runtime.Unhandled`, `Runtime.ImportModuleError`: 0 |
| Rollback and alarm (B5, B6) | `rollback-events=0`; `ReadLambdaErrorsAlarm` `OK` |
| Beta gate (Requirement 24.7) | **Passed** |


### Before the push (task 10.1)

Run on 2026-12-13 about 18:15 UTC (`date -u`: `2026-12-13T18:15:14` at the start). `dev`, `origin/dev`, and `origin/test` are at the Verified test SHA `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`; `origin/beta` is at `3e93dfe64af34cab9a0b1d00f86fe793b0d27a72`. Corrective push count: 2 of at most 3. No push, no commit, no staging, no AWS write call. Only read calls ran (`codepipeline list-pipeline-executions` through `poll_idle`).

| Check | Result |
|-------|--------|
| `names_check` (E1) | `names check done`, no `NEW NAME` line. No name added |
| `p1_baseline` on `beta` | **Not re-run.** The task 1.5 baseline (B1) is from 2026-12-12 about 20:27 UTC, which is about 21 h 48 min before this check, so it is not more than a day old. No change to record. B1 stands: `63klabs` only, `allow-present=false`, `isPublic-present=true`, object-read=1, tag-read-granted=false |
| `poll_idle 14` (E4), `.env-beta` prefix, `stage_init beta` | **Passed, one call, idle on the first poll.** Output: `idle: 744932dc-2512-4a1b-995c-9b9ab9202c3d	Succeeded`. The newest `beta` execution is `Succeeded`, so no run is in progress. The first output line was read (the `head -n 1` fix is in the runbook) |
| Ride-along (B2) `git log --format='%h %s' origin/beta..823edb9` | **Passed.** 11 commits: 10 with the spec prefix, plus the owner-allowed `9944aff`. No other commit |
| `823edb9` is an ancestor of `origin/dev` (`git merge-base --is-ancestor`) | Yes |
| `origin/beta` is an ancestor of `823edb9` | Yes, so `dev:beta`-style push of the Verified test SHA is a fast-forward |

#### Ride-along list (`git fetch origin && git log --format='%h %s' origin/beta..823edb9`)

| SHA | Subject | Verdict |
|-----|---------|---------|
| `823edb9` | `0-0-8-check-bucket-access-tag: pin the brown-out test to the production environment` | this spec (corrective push 2) |
| `0730574` | `0-0-8-check-bucket-access-tag: fix auth-function template tests for the Fn::Split tag` | this spec (corrective push 1) |
| `be3a269` | `0-0-8-check-bucket-access-tag: document the enforced bucket tag, the scoped Read role, and the known cache limits` | this spec (C6) |
| `c1684ab` | `0-0-8-check-bucket-access-tag: record the spin-off issue URLs` | this spec (C5) |
| `df0773e` | `0-0-8-check-bucket-access-tag: draft the spin-off issues` | this spec (C4) |
| `222b26b` | `0-0-8-check-bucket-access-tag: test the brown-out path through the real cache-data` | this spec (C3) |
| `cfa7524` | `0-0-8-check-bucket-access-tag: scope the Read role S3 statements to the configured buckets` | this spec (C2) |
| `3723136` | `0-0-8-check-bucket-access-tag: enforce the atlantis-mcp:Allow tag and order namespaces by IndexPriority in S3Common` | this spec (C1) |
| `471af0c` | `0-0-8-check-bucket-access-tag: spec documents` | this spec |
| `0b91450` | `0-0-8-check-bucket-access-tag: spec documents` | this spec |
| `9944aff` | `spec 0-0-8-check-bucket-access-tag, rate-limit-record, version-scoped-rollback` | **owner-allowed ride-along** (documents only; touches two other 0.0.8 specs and `TODO.md`; already on `test`) |

#### Result

All task 10.1 checks pass. It is safe to push the Verified test SHA `823edb9` to `beta` (task 10.2): the stage variable names are unchanged, the `beta` baseline is under a day old, the `beta` pipeline is idle, and the only commit between `origin/beta` and the Verified test SHA without the spec prefix is the owner-allowed `9944aff`. The `beta` push is the last allowed corrective push (count 2 of 3) if a fix is needed after it.

### B3 push (task 10.2)

| Item | Value |
|------|-------|
| Pushed SHA (full, the Verified test SHA, not a branch name) | `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` |
| `origin/beta` after `git fetch origin beta:beta` (short) | `823edb9` |
| `origin/beta` after the fetch (full) | `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` |
| Push time, UTC ISO (taken right after the push returned; feeds `beta_extras`) | `2026-12-13T18:16:22` |
| Push time, ms (`date +%s%3N`; feeds `logs_check`) | `1797185782867` |
| `git push origin 823edb9f6391ec809c3f9e5eaf1b67cf111bfea1:refs/heads/beta` | `3e93dfe..823edb9`, exit 0 (fast-forward, no rejection, no refusal) |
| Pipeline idle just before the push | Yes. `.env-beta` prefix, `stage_init beta`, `poll_idle 1` printed `idle: 744932dc-2512-4a1b-995c-9b9ab9202c3d	Succeeded` |
| `origin/beta` before the push, after `git fetch origin` | `3e93dfe64af34cab9a0b1d00f86fe793b0d27a72` (unchanged since task 10.1) |
| `git log --format='%h %s' origin/beta..823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` before the push | The same 11 commits as task 10.1 (10 with the spec prefix, plus the owner-allowed `9944aff`) |
| `git status --porcelain --untracked-files=no` before the push | Only ` M .kiro/specs/0-0-8-check-bucket-access-tag/tasks.md` (this run's task ticks) |
| Other pushes | None. Nothing on `main`, nothing to the `github` remote, no force push, no pull, no `dev` or `dev:test` push |

Corrective push count stays 2 of at most 3. Task 10.3 polls the `beta` pipeline from this push time.

### B4 poll (task 10.3)

Run on 2026-12-13 with the `.env-beta` prefix (Clean-stage prefix for `beta` only, then `stage_init beta`), read-only AWS calls only. No push, no commit, no staging. No stage-file value was printed.

| Item | Value |
|------|-------|
| `find_execution 823edb9f6391ec809c3f9e5eaf1b67cf111bfea1` (full SHA) | Printed `e47765b4-69bf-4201-9145-d5fcdf6c3e64` on the first try (18:17:19 UTC). Not the earlier idle execution `744932dc-2512-4a1b-995c-9b9ab9202c3d` |
| Execution ID | `e47765b4-69bf-4201-9145-d5fcdf6c3e64` |
| `poll_execution <ID> 14`, call 1 (18:17:24 to 18:31:32 UTC) | `e47765b4-69bf-4201-9145-d5fcdf6c3e64 still InProgress` |
| `poll_execution <ID> 14`, call 2 (18:31:37 to 18:45:46 UTC) | `e47765b4-69bf-4201-9145-d5fcdf6c3e64 still InProgress` |
| `poll_execution <ID> 14`, call 3 (18:45:51 to 18:53:56 UTC) | `e47765b4-69bf-4201-9145-d5fcdf6c3e64 Succeeded` |
| Final status | `Succeeded` (3 of at most 4 poll calls used, so inside the 45 minute budget) |
| Start time (`list-pipeline-executions` `startTime`) | `2026-12-13T18:16:29` UTC |
| End time (`lastUpdateTime`) | `2026-12-13T18:53:21` UTC |
| Duration | 36 min 52 s (start to last update). The poll that saw `Succeeded` returned at 18:53:56 UTC, so the whole poll took 36 min 32 s from the first poll |
| Superseded or newer execution | None. The execution is for the pushed SHA `823edb9` |

The runbook does not print start and end times; they came from one read-only `codepipeline list-pipeline-executions` call with `--query` printing only status, `startTime`, and `lastUpdateTime` (the CLI shows them in -06:00, converted to UTC above). `action_builds` and `build_failure` were not run, because the execution succeeded. Tasks 10.4 and 10.5 judge the Build and PostDeploy lines and the beta checks.

### B5 to B8 (task 10.4): P6 to P9 and `beta_extras` for `823edb9` (execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64`)

Run on 2026-12-13 after the execution `Succeeded`. Each command used the Clean-stage prefix for `beta` only, then `stage_init beta && buckets_load && <function>`. Only read AWS calls and 4 unkeyed MCP requests. No push, commit, staging, repository change, or AWS write. No stage-file value was printed or recorded (the PostDeploy line printed the name of the origin bucket; it is written below as `<origin bucket>`). No change to `/tmp/bucket-tag-runbook.sh`.

Beta configuration (B1, task 1.5): `AtlantisS3Buckets` empty, so only `63klabs` is configured. Its tags: `allow-present=false`, `isPublic-present=true`. Expected Reason code: `tag-missing`. Same as `test`.

| Check | Result |
|-------|--------|
| P6 `action_builds` | `Source ApplicationSource`, `Build PackageExport`, `Deploy GenerateChangeSet`, `Deploy ExecuteChangeSet`, `PostDeploy PackageExport`: all `Succeeded` |
| P6 `build_lines ... Build` | Build `7d39e7fd-42b6-43a7-b487-4063d26982f2`. Every phase `SUCCEEDED`. read-function: `eslint . --max-warnings 0`, `Test Suites: 201 passed, 201 total`, `Tests: 2400 passed, 2400 total`. Equals the task 6.1 baseline (201 and 2400). No `failed` line |
| P6 `build_lines ... PostDeploy` | Build `f7211590-3736-4347-9688-9f127274648b`. Every phase `SUCCEEDED`. `Deployment complete. 22 file(s) synced to s3://<origin bucket>/beta/public/`. `[05-verify-deployment] Core: 38 passed, 0 failed, 0 skipped. Advisory: 9 passed, 1 warned, 0 skipped`. `Outcome: passed`. The filter printed no separate `T1.1` line, so the one advisory warning is not identified by name here (allowed by Requirement 22.1 if it is `T1.1`) |
| P7 `iam_check` | `UPDATE_COMPLETE`; `wildcard-s3-resource=false s3-statements=2`; `63klabs GetObject=allowed`; `63klabs GetBucketTagging=allowed`; `invented-bucket s3:GetObject=implicitDeny`; `invented-bucket s3:GetBucketTagging=implicitDeny`. Role: `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`. Meets the expected result of Requirement 23.9, same as `test` |
| P8 `jq` path | The path in `mcp_call` (`.result.content[0].text`, `.error.code`) was confirmed on `test` (see P5 to P9 for `823edb9`). Not changed |
| P8 `mcp_call server/discover` | `status=200 curl-exit=0` |
| P8 `mcp_call list_templates` | `status=200 curl-exit=0 rpc-error code=-32603` |
| P8 `mcp_call list_starters` | `status=200 curl-exit=0 rpc-error code=-32603` |
| P8 `mcp_call list_agent_assets` | `status=200 curl-exit=0 rpc-error code=-32603` |
| P8 request count | 4 unkeyed requests, none refused (no 401, 403, or tier error), no API key header |
| P9 `logs_check 1797185782867` | `does not have atlantis-mcp:Allow=true tag`: 2 lines, 1 distinct (`Bucket 63klabs does not have atlantis-mcp:Allow=true tag`). `Bucket access tag check denied`: 2 lines, 1 distinct (`63klabs (reason: tag-missing)`). `Extending cache expires`: 75. `AccessDenied`: 0. `Task timed out`: 0. `Runtime.Unhandled`: 0. `Runtime.ImportModuleError`: 0 |
| `beta_extras 2026-12-13T18:16:22` (E11) | `rollback-events=0`; `ReadLambdaErrorsAlarm` state `OK` (not `ALARM`) |

#### Comparison with `test` and with B1

| Item | `test` (`823edb9`) | `beta` (`823edb9`) | Match |
|------|--------------------|--------------------|-------|
| Configured buckets (B1) | `63klabs` only, untagged | `63klabs` only, untagged | yes |
| read-function Jest | 201 suites, 2400 tests | 201 suites, 2400 tests | yes |
| PostDeploy | `Outcome: passed`, Core 38 passed 0 failed, Advisory 4 passed 1 warned 5 skipped | `Outcome: passed`, Core 38 passed 0 failed, Advisory 9 passed 1 warned 0 skipped | yes for the outcome; the advisory skipped count differs (`test` skipped 5, `beta` 0), not examined here |
| P7 | `wildcard-s3-resource=false s3-statements=2`, `63klabs` allowed, invented bucket `implicitDeny` | identical | yes |
| P8 | `server/discover` 200; three lists 200 with `-32603` | identical | yes |
| P9 deny line | `63klabs (reason: tag-missing)` | `63klabs (reason: tag-missing)` | yes, and equals the B1 expected code |
| P9 `AccessDenied`, timeouts, `Runtime.` | 0 | 0 | yes |
| `Extending cache expires` | 19 | 75 | counts differ with the length of the window and traffic since the push; both are above 0 |

#### Judgment against Requirement 22

Requirement 22.1 cases seen on `beta`:

- Untagged only bucket `63klabs` denied with Reason `tag-missing` (matches the B1 expected code), the DAO warning logged, and cache-data `Extending cache expires` lines present. Matches the table.
- Unkeyed lists returned HTTP 200 with JSON-RPC error `-32603` for all three calls. This is the same case as on `test`: the only configured bucket is untagged and no list is cached, so the service returns `null` and the controller returns `INTERNAL_ERROR` (task 8.1, limit 2, S5). Neither of the table's two list outcomes (pre-deploy content extended, or an empty result with `errors`) occurred, as on `test`. Counted as an expected 22.1 case. The Lambda `Errors` metric was not read; the alarm `ReadLambdaErrorsAlarm` is `OK` and the log has no `Task timed out`, `Runtime.Unhandled`, or `Runtime.ImportModuleError`, which supports that these are handled errors. The owner may still confirm this reading.
- The advisory warning count of 1 is the allowed `WARN` class of Requirement 22.1, but it was not matched to `T1.1` by name.

Requirement 22.3 failures on `beta`: **none**. Build, lint, tests, deploy, core verifier, stack update (`UPDATE_COMPLETE`), no `UPDATE_ROLLBACK` event since the push, alarm not in `ALARM`, `AccessDenied` 0, no `*` S3 resource in the role, no deny for a tagged bucket (none is tagged). Corrective push count stays 2 of at most 3; no corrective push is needed on `beta`.

### Beta gate (task 10.5)

Judged on 2026-12-13 from the task 10.2 to 10.4 records above. No AWS call, no stage file, no push, no commit, no staging. The gate is Requirement 24.7: P5 to P9 match the expected results on `beta`, there was no rollback, and the alarm is not in `ALARM`. Judged against Requirement 22.1 (expected cases) and 22.3 (failures), with the stop rules of E15 and Requirement 27.

| Condition | Result | Evidence |
|-----------|--------|----------|
| P5: execution for the pushed SHA `Succeeded` | **Pass** | Execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64` for `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`, `Succeeded`, 2026-12-13T18:16:29Z to 18:53:21Z. Not `Superseded`. 3 poll calls of at most 4 (inside the 45 minute budget) |
| P6: build, lint, tests equal the baseline | **Pass** | `eslint . --max-warnings 0` passed; `Test Suites: 201 passed, 201 total`; `Tests: 2400 passed, 2400 total`; no `failed` line. Equals the task 6.1 baseline. All five actions `Succeeded` |
| P6: PostDeploy | **Pass** | `Deployment complete. 22 file(s) synced`; Core 38 passed, 0 failed, 0 skipped; `Outcome: passed`. One advisory `WARN` (Advisory: 9 passed, 1 warned, 0 skipped) is in the 22.1 class "`T1.1` may print `WARN`". The warning was not matched to `T1.1` by name (the filter printed no `T1.1` line), so its name is unconfirmed. The gate does not depend on it: only core failures and `Outcome` decide |
| P7: stack and role | **Pass** | `UPDATE_COMPLETE`; `wildcard-s3-resource=false s3-statements=2`; `63klabs` `s3:GetObject` and `s3:GetBucketTagging` `allowed`; invented bucket `implicitDeny` for both |
| P8: `server/discover` | **Pass** | `status=200` |
| P8: three list calls | **Pass, as an outcome outside the 22.1 table** (see below) | Each `status=200` with JSON-RPC error `-32603`. 4 unkeyed requests, none refused |
| P9: log lines | **Pass** | `63klabs (reason: tag-missing)` equals the B1 expected code; 2 warning lines, 1 distinct. `Extending cache expires`: 75. `AccessDenied`, `Task timed out`, `Runtime.Unhandled`, `Runtime.ImportModuleError`: 0 each |
| No rollback (B5) | **Pass** | `beta_extras 2026-12-13T18:16:22`: `rollback-events=0`; stack `UPDATE_COMPLETE` |
| Alarm not in `ALARM` (B6) | **Pass** | `ReadLambdaErrorsAlarm` state `OK` |
| Requirement 22.3 failure list | **None seen** | Build, lint, test, stack update, rollback, core verifier, `AccessDenied`, tagged-bucket denial (no bucket is tagged), `*` S3 resource: all clear. Details in "Judgment against Requirement 22" |

#### The three list calls and Requirement 22.1

The 22.1 row for the unkeyed lists names two outcomes: the pre-deploy content extended by 1 h, or an empty result with `errors`. The `-32603` result is neither, so it **does not match a case in the table**. It is recorded as an outcome outside the table, with the same reasoning as task 9.5 (same result on `test`):

- Cause: the only configured bucket, `63klabs`, is untagged and no list is cached. The service returns `null`, the controller's `catch` returns `INTERNAL_ERROR`. This is the behavior task 8.1 documented as limit 2 and that S5 covers. It is the untagged-stage condition that Requirement 22 exists to separate from failures.
- Not a 22.3 failure: HTTP 200 is a handled error response, not a Lambda error or an unhandled exception. The log has no `Runtime.Unhandled`, `Task timed out`, or `Runtime.ImportModuleError`, and no `AccessDenied`. The alarm is `OK`.
- Consequence for the gate: Requirement 22 says an expected outcome never triggers a corrective push, and 24.7 asks for results that match the expected ones. I read the `-32603` as the expected result for an untagged stage that the table did not list, and I counted the gate as passed on that reading. Requirement 22.1 and design E15 do not name this outcome, so the owner may want to add it to the table; this is the same open point as on `test`.

#### Lambda `Errors` metric

The Lambda `Errors` metric was not read, and **Requirement 24 does not need it**. B6 asks for the state of `ReadLambdaErrorsAlarm` (`describe-alarms`), and P9 asks for log lines. Both were done. Read together: the alarm is on `Errors` (`Sum` greater than 1 in a 900 s period, missing data `notBreaching`), so `OK` says only that no more than 1 error fell in the latest 15 minute period when it was read. It does not prove zero errors. The zero counts of `Runtime.Unhandled`, `Task timed out`, and `Runtime.ImportModuleError` over the window since the push cover that gap for the failure kinds that 22.3 names. Reading the metric would add a number and is not a gate condition.

#### Result

**Beta gate passed.** No condition failed, so nothing was fixed and no stop rule applied. **Verified beta SHA: `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`** (execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64`, pushed 2026-12-13T18:16:22Z; the same SHA as the Verified test SHA). Corrective push count: **2 of at most 3**; the `beta` push was not a corrective push, and 1 push remains unused. `dev`, `origin/dev`, `origin/test`, and `origin/beta` are at `823edb9`.

Open points for the owner, none of which blocks the gate: (1) confirm that `-32603` on an untagged stage is acceptable as an expected outcome; (2) the one advisory `WARN` on `beta` was not identified by name as `T1.1`; (3) the PostDeploy advisory skipped count differs between `test` (5) and `beta` (0) and was not examined.

The agent's deploy work is finished; Phase R and R5 wait for the owner to tag the buckets.

## Phase R

**Phase R passed on `test` and `beta`.** The owner tagged `63klabs` with `atlantis-mcp:Allow=true` at 19:30 UTC on 2026-12-13 (one tagging covers both stages). Task 11.1 ran R1, R3, and R4 on each stage on 2026-12-13 after 20:32 UTC, which is past the tagging time plus the Tag TTL on both stages (R2: 60 s on `test`, 300 s on `beta`). `names_check` printed `names check done` with no `NEW NAME` line. Only read-only AWS calls and unkeyed MCP requests were made. No push, commit, staging, tag change, or policy change was made. The only file changed is this Record.

**R5 not run: no grant reported; same account, the role's identity policy (proved by `iam_check` on both stages) grants the tag read; Requirement 26 applies only if a grant is later reported.**

| Stage | R1 `63klabs` tags | R3 matches (7 patterns) | R4 requests | R4 results | Result |
|-------|-------------------|-------------------------|-------------|------------|--------|
| `test` | `allow-present=true allow-true=true isPublic-present=true` | 0 on every pattern, no Reason code | 3 (no retry) | templates 66, starters 4, agent assets 20; `errors=0`, `partialData=false` | Passed |
| `beta` | `allow-present=true allow-true=true isPublic-present=true` | 0 on every pattern, no Reason code | 3 (no retry) | templates 66, starters 4, agent assets 20; `errors=0`, `partialData=false` | Passed |

Requirement 25 cases that passed on both stages: R1 (every configured bucket has `allow-true=true`, `63klabs` kept `isPublic`), R3 (no deny line, no DAO warning, no `AccessDenied`, no timeout or runtime error since the tagging time plus the Tag TTL), and R4 (each list has `items` above 0, `errors=0`, `partialData=false`, `status=200`, `isError=false`). R2 was satisfied by elapsed time. No other bucket is configured, so there was no cross-account `access-denied` case.

### What the owner had to do and report before Phase R could run (historical)

1. **Tag every configured bucket that is still untagged.** Give each one the full tag set it needs: every existing tag, plus `atlantis-mcp:Allow=true` (`put-bucket-tagging` replaces the whole tag set). Optionally add `atlantis-mcp:IndexPriority`. The exact commands are in "Owner tasks" below.
2. **Report to the agent**, per stage: which buckets were tagged, and the tagging time (UTC). The agent needs the time for R2 (wait the Tag TTL: 60 s on `test`, 300 s on `beta`) and R3 (`logs_check <tagging time + TTL ms>`).
3. **Report whether the `63klabs` tag-read grant was added**, and its time. The grant is R5 (task 12), not R1 to R4, but Requirement 25.1 asks for it in the same report.

### Which buckets this concerns (from the stage baselines above)

| Stage | Configured buckets | Untagged at baseline | What the owner tags |
|-------|--------------------|----------------------|---------------------|
| `test` (P1) | `63klabs` only (`AtlantisS3Buckets` is empty, so the code default applies) | `63klabs`: `allow-present=false`, `isPublic-present=true` | `63klabs`: keep `isPublic` with its current value and add `atlantis-mcp:Allow=true` |
| `beta` (B1) | `63klabs` only (same) | `63klabs`: `allow-present=false`, `isPublic-present=true` | same as `test` |

`63klabs` is public (`IsPublic` True) and is not owned by this repository, so changing its tags is an owner task. The tag set is on the bucket, not per stage, so one tagging action covers both stages. The B1 and P1 baselines record the bucket owner as the same account as each stage. Until the tag exists, both stages return `tag-missing` for `63klabs` (see the P9 results above). No bucket other than `63klabs` is configured on either stage, so no cross-account bucket-policy grant other than the R5 grant is expected from Phase R.

### Procedure followed (E12)

Task 11.1 ran this procedure per stage; then it ran E12 with that stage's prefix.

For each reported stage, in this order, each command with the Clean-stage prefix for that stage only (design.md E12, Requirement 25):

- `names_check`.
- R1: `stage_init <stage> && buckets_load && tag_state` per bucket. Every configured bucket must show `allow-true=true`, and `63klabs` must still show `isPublic-present=true`. A missing tag or a lost `isPublic`: report and stop.
- R2: wait until now is at least the tagging time plus the Tag TTL.
- R3: `logs_check <tagging time + TTL in ms>`: no deny line and no DAO warning for a tagged bucket. A bucket in another account other than `63klabs` with `access-denied`: report that its bucket policy needs the grant.
- R4: `mcp_call list_templates`, `list_starters`, `list_agent_assets`: each with `items` above 0, `errors=0`, `partialData=false`. One retry per empty list after one Service cache lifetime. At most 6 requests per re-check. A list still empty after its retry: report to the owner.
- Record booleans and counts only. Push nothing and change nothing (Requirement 25.6).

Then repeat tasks 13.1 to 13.3 with the commit subject `record Phase R`.

### test (R1 to R4)

- R1: `63klabs tags: allow-present=true allow-true=true priority-present=false isPublic-present=true`.
- R3 (`logs_check` from 2026-12-13 19:31:00 UTC, the tagging time plus 60 s): count 0 for `does not have atlantis-mcp:Allow=true tag`, `Bucket access tag check denied`, `Extending cache expires`, `AccessDenied`, `Task timed out`, `Runtime.Unhandled`, and `Runtime.ImportModuleError`. No Reason code.
- R4 (3 requests, 0 retries, unkeyed): `list_templates` `status=200 items=66 errors=0 partialData=false isError=false`; `list_starters` `items=4 errors=0 partialData=false isError=false`; `list_agent_assets` `items=20 errors=0 partialData=false isError=false`.
- Result: passed.

### beta (R1 to R4)

- R1: `63klabs tags: allow-present=true allow-true=true priority-present=false isPublic-present=true`.
- R3 (`logs_check` from 2026-12-13 19:35:00 UTC, the tagging time plus 300 s): count 0 for the same seven patterns. No Reason code.
- R4 (3 requests, 0 retries, unkeyed): `list_templates` `status=200 items=66 errors=0 partialData=false isError=false`; `list_starters` `items=4 errors=0 partialData=false isError=false`; `list_agent_assets` `items=20 errors=0 partialData=false isError=false`. The earlier `-32603` failure entries had expired, so no wait was needed.
- Result: passed.

### R5 (policy shape, identity side, from the stage, case analysis per stage)

**R5 not needed (not run), updated 2026-12-13.** The owner confirmed that prod is in the same account as `63klabs` and that prod's buckets are tagged and checked, and the P1 and B1 baselines record `test` and `beta` in that account too. All stages incl. prod are in the same account as `63klabs`, so the `63klabs` bucket-policy grant is not needed for any stage. R5 stays "not run", and Requirement 26 applies only if a grant is later reported. The rest of this section is the plan as written when R5 was pending, kept for that case. Task 12.1 did not run R5 on either stage, because no grant was reported. No `policy_r5`, `simulate-principal-policy`, `logs_check`, or other AWS call ran. No MCP request, stage file, push, commit, or staging was made, and no bucket policy or tag was changed. Phase R5 is not a failure and does not block task 13 (Requirement 29.3). The baseline hash directory was not deleted, because the later R5 run needs it.

**Resume instruction (only if a grant is later reported).** Resume task 12.1 per stage after the owner reports the grant, with that stage's prefix, using the P1/B1 numbers recorded in task 1.5; the baseline hash directory is kept until then. After the grant time plus the Tag TTL (60 s on `test`, 300 s on `beta`), also run `logs_check` and reuse the R4 results from task 11. Delete the baseline hash directory only after R5 completes on both stages (design.md E13).

**Baseline numbers R5 needs** (from "Stage baselines" above: P1 for `test`, B1 for `beta`):

| Stage | Source | `policy_r5` arguments: baseline statements | baseline object-read | baseline `IsPublic` | Owner of `63klabs` (baseline) |
|-------|--------|-----|-----|------|------|
| `test` | P1 | 1 | 1 | `True` | same account |
| `beta` | B1 | 1 | 1 | `True` | same account |

Both baselines have `tag-read-granted=false` and a readable policy, so each has an object-read statement to mirror. Call: `policy_r5 1 1 True` per stage.

**Baseline hash directory (path only):** `~/.cache/atlantis-mcp-0-0-8-check-bucket-access-tag` (`BASELINE_DIR` of design.md), outside the repository. It holds one hash file per stage (`63klabs-object-read.test.sha256`, `63klabs-object-read.beta.sha256`). Contents not recorded.

**Case analysis for R5 (planned, per the baselines):** both stages record `63klabs` as the same account. So when R5 runs, the stage check (`logs_check` and R4) proves only the Read role's identity policy, and `policy_r5` step 1 is the only check of the bucket-policy grant (Requirement 26.5). The "other account" case does not apply to either stage unless a later baseline changes.

### Task 12.2 (wording after R5)

**Not applied. R5 is not needed (task 12.1 did not run), so the wording stays pre-R5.** The condition "R5 passed on every stage where it applies" is not met: R5 did not run, and the pre-R5 sentence is conditional on a deployment in another account, so it stays accurate. No document, stage file, AWS call, push, commit, or staging was made by this task (Requirements 14.6, 16.3).

Confirmed by reading, on `dev` at `823edb9`: `git diff --stat be3a269 HEAD` (C6 to HEAD) lists only three test files (`auth-function/tests/property/cognito-env-var.property.test.js`, `auth-function/tests/unit/xray-template-config.test.js`, `read-function/tests/unit/services/templates-brown-out-cache-data.test.js`, from the two corrective commits). No `.md` or `.yml` file changed since C6. `git diff --cached` is empty; the only uncommitted change is `tasks.md`. `CHANGELOG.md` has no `63klabs` sentence yet (task 13.2 writes it).

Pre-R5 sentence now in the documents (design.md component 5.3 "The `63klabs` wording"):

| File | Line | Sentence |
|------|------|----------|
| `README.md` | 124 | `Deployments in another account than 63klabs need the bucket owner's s3:GetBucketTagging grant; until it is in place they receive no 63klabs content` |
| `docs/admin-ops/deployment/s3-bucket-tagging.md` | 107 | `The default bucket 63klabs is used when AtlantisS3Buckets is empty. Deployments in another account than 63klabs need the bucket owner's s3:GetBucketTagging grant; until it is in place they receive no 63klabs content.` |
| `docs/admin-ops/deployment/multiple-s3-buckets.md` | 331 | Same sentence as `s3-bucket-tagging.md:107` |
| `docs/admin-ops/deployment/cloudformation-parameters.md` | 118 | `**Empty list:** The stage uses the default bucket 63klabs. Deployments in another account than 63klabs need the bucket owner's s3:GetBucketTagging grant; until it is in place they receive no 63klabs content.` |

(Backticks around `63klabs`, `s3:GetBucketTagging`, and `AtlantisS3Buckets` omitted in the table; they are in the files.) `ARCHITECTURE.md:746` and `template.yml:322` mention `63klabs` only as the empty-list default and carry no R5-dependent sentence. `docs/end-user/troubleshooting/README.md` has no `63klabs` sentence.

**What a later run that passes R5 must do:** replace the second sentence ("Deployments in another account than `63klabs` need ... they receive no `63klabs` content") in each of the four places above with the post-R5 wording from design.md 5.3: "the `63klabs` bucket policy grants the tag read to the principals it lets read objects" (keep the first sentence about the default bucket where it exists). Then run the Markdown check of design.md 5.3 on the four files (language on every fence, no skipped heading level, relative links resolve), and commit them with the `record R5` commit. Task 13.2 must also write the `CHANGELOG.md` `63klabs` sentence per R5 (Requirement 16.3). If R5 fails or applies to one stage only, keep the pre-R5 wording.

## Spin-off issues

All four drafts were filed with `gh` in task 7.2 (no draft was refused, so no owner submission is needed). `ISSUE-DRAFTS.md` holds the same URLs in its status table. Issue #26 (S5) carries the two cache limits that the documents link.


Task 7.2: `gh auth status` succeeded. `submit_draft` (E14) ran once per draft in the order S1, S3, S4, S5. Each created a new issue in `63Klabs/atlantis-mcp` (none printed `EXISTS`, `TITLE REFUSED`, or `EMPTY BODY`). No other `gh` write was made.

| Draft | Title | URL |
|-------|-------|-----|
| S1 | CacheTTL template parameters and settings.cache.ttl have no effect on cache lifetimes | https://github.com/63Klabs/atlantis-mcp/issues/23 |
| S3 | Read role has no cache bucket access when both cache-data names are set | https://github.com/63Klabs/atlantis-mcp/issues/24 |
| S4 | validateSettings empty-bucket warning does not fire when the bucket setting is unset or empty | https://github.com/63Klabs/atlantis-mcp/issues/25 |
| S5 | Brown-out results are dropped or held stale by the cache-data error path | https://github.com/63Klabs/atlantis-mcp/issues/26 |

## Stage variable list checks

- Task 1.5 (preflight): `names_check` (E1) compared the variable names in `.env-test` and `.env-beta` with the Stage variable list. Output: `names check done`, no `NEW NAME` line. No name added.
- Task 9.1 (before the push): `names_check` printed `names check done`, no `NEW NAME` line. No name added. See "Phase T: before the push (task 9.1)".
- Corrective pushes (task 9.5), before each `dev` and `dev:test` push: `names_check` printed `names check done`, no `NEW NAME` line. No name added.
- Task 10.1 (before the `beta` push): `names_check` printed `names check done`, no `NEW NAME` line. No name added.
- Task 11.1 (Phase R): `names_check` printed `names check done`, no `NEW NAME` line. No name added. R5 did not run, so no check ran for it.

## Deviations

Each bullet is a deviation from requirements.md or design.md, with its reason. Later bullets record fixes made to the runbook and design while running it.


- Task 1.4 (Requirement 10.1): `tests/unit/models/s3-templates-nested.test.js` is in the Requirement 10.1 list but does not match the component 4.4 command and does not get the spy. It tests only `findModuleTemplateKey`, which makes no tag call, so the spy would change nothing. Task 3.4 adds the spy to the 17 files above only. The list therefore has 17 files, not 18. Requirement 10.5 still holds: the file's reply sequences and assertions stay as they are.
- Task 1.5 (Requirement 20): `${TMPDIR:-/tmp}/bucket-tag-runbook.sh` written in task 1.2 was missing at the start of task 1.5 (`TMPDIR` is unset, so the path is `/tmp/bucket-tag-runbook.sh`). It was recreated from design.md E0 to E14 (code only, no values) and passed `bash -n`. The `p1_baseline` output was piped through `redact`; `redact` ran in the pipeline's subshell without `BUCKETS`, which only affects non-public bucket labels. No such bucket exists on either stage.
- Task 2.1: no deviation from design components 1.1 to 1.8. Two small additions inside the design's behavior: `getTagTtlMs` wraps `DebugAndLog.isProduction()` in `try/catch` and falls back to the 60 s lifetime, so `getBucketAccessTags` cannot throw when a test mock lacks `isProduction` (design: "Never throws"). The file uses 2-space indentation, as the read-function lint requires.
- Task 2.1 verification (before tasks 2.2 to 3.4): `node --check models/s3-common.js` passes; read-function lint passes (exit 0). Full read-function Jest run: 9 suites failed, 188 passed (197 total); 23 tests failed, 2338 passed (2361 total). Expected failures, left for the later tasks:
  - `tests/unit/models/s3-common.test.js` (8 tests, task 3.1): still asserts the old stub (always `true`) and equivalence with the private `S3Templates` and `S3Starters` helpers.
  - `tests/unit/models/s3-agent-assets-dao.test.js` and the seven `s3-agent-assets-*.property.test.js` files (15 tests, task 3.4): the agent-assets DAO already calls the shared module, which now sends `GetBucketTaggingCommand` first, so the ordered mock replies shift. They need the component 4.4 spy on `S3Common.getBucketAccessTags`.
  - No `s3-templates*` or `s3-starters*` test failed, because those DAOs still use their own private helpers until task 2.2.
- Task 3.2 (design component 1.3, `orderNamespaces`): PR2 found a defect in the design's own code. The rank of a priority entry was its array index, and unlisted names ranked `ranks.size` (the count of distinct names). A duplicate in `priority` made a later listed name rank above the unlisted names, which then sorted ahead of it. Counterexample: `discovered = [yg----7zn, w-s4-k84f, 07d3-lfnbr, 016---4-e-]`, `priority = [yg----7zn, yg----7zn, yg----7zn, w-s4-k84f]` returned `[yg----7zn, 07d3-lfnbr, ...]`, not `[yg----7zn, w-s4-k84f, ...]`. This contradicts Requirement 5.3 and 11.2 (listed names first, in priority order). Production input is not affected, because `parseIndexPriority` already drops duplicates, but `orderNamespaces` is a public pure function. Fix in `models/s3-common.js`: a priority entry takes the rank `ranks.size` when first seen, so ranks run 0 to n-1 over distinct names and unlisted names rank n. Output is still a permutation of `discovered`. No other code changed.
- Task 7.1 (S1 title): the S1 title says `settings.cache.ttl` instead of `settings.ttl`, because `settings.cache.ttl` is the actual code path.
- Task 7.1 (S4 title): the S4 title says the warning "does not fire when the bucket setting is unset or empty" instead of "can never fire", because a value of only commas and spaces still yields an empty array, so the warning can fire in that case.
- Task 7.1 (S3 grant claim): the S3 claim about what the role grants is worded "as far as the template shows", because only the template was checked. The owner should confirm what the exported managed policy grants.
- Task 8.1 (limit 2 lifetimes): design 5.1 says "up to 1 hour for lists and 24 hours for template content on production". `config/connections.js` gives 1 hour for `templates-list` and `assets-list`, but 24 hours for `starters-list`, `starter-detail`, `template-detail`, and `asset-detail`. The docs say "1 hour for the template and agent asset lists, and 24 hours for template content, starters, and agent asset content". The non-production lifetime is 60 s (`TTL_NON_PROD`).
- Task 8.1 (caller-visible failure): the docs for callers say a list call "can fail with an error" when no list is cached. Task 5.2 tested only that the service returns `null`. The failure is read from `controllers/templates.js` (`result.templates` on `null` throws, and the `catch` returns an `INTERNAL_ERROR`); it was not run end to end. Only the templates list was observed, and the docs say so.
- Task 8.1 (Template Deduplication, `multiple-s3-buckets.md`): the old text said templates are identified by `{namespace}/{category}/{templateName}`. `deduplicateTemplates` in `models/s3-templates.js` uses `category/subcategory/name`, so the namespace is not part of the identity. The text was corrected, because the Priority statement (the higher-priority namespace wins a name clash) depends on it.
- Task 8.1 (extra corrections inside edited sections): `cloudformation-parameters.md` said `AtlantisS3Buckets` is required with no default; `template.yml` has `Default: ""` (empty uses `63klabs`), so it now says not required. `README.md` named `ATLANTIS_S3_BUCKETS` as the parameter; the CloudFormation parameter is `AtlantisS3Buckets` (`ATLANTIS_S3_BUCKETS` is the Lambda environment variable). The cross-account bucket policy example in `multiple-s3-buckets.md` got a second statement (`s3:GetBucketTagging` on the bucket ARN only), and `s3:ListBucketVersions` joined the object-read statement to match the Read role. The scenario `put-bucket-tagging` commands in `multiple-s3-buckets.md` and `s3-bucket-tagging.md` became tag tables, because each of them would have replaced all existing tags; the tagging example of component 5.2 (warning, read first, full tag set) now appears in `s3-bucket-tagging.md`, `multiple-s3-buckets.md`, `deployment/README.md`, and `self-hosting.md`, and the one fix command in the `s3-bucket-tagging.md` troubleshooting keeps an existing tag in its tag set. The bulk-tagging script in `s3-bucket-tagging.md` now writes only to a bucket with no tags (`NoSuchTagSet`), because `put-bucket-tagging` replaces all tags; this script was not run (no AWS calls).
- Task 8.1 (`docs/admin-ops/deployment/README.md`): the task's "checklist" lines (`:430-431`) are the "Templates Not Found" steps 2 and 3; they were replaced with the two checklist lines of component 5.3 plus the Read role scoping line. The Production Deployment Checklist was not changed.
- Task 9.1 (ride-along, P3): the owner ALLOWS commit `9944aff` ("spec 0-0-8-check-bucket-access-tag, rate-limit-record, version-scoped-rollback") to ride along to `test`. It is an owner-allowed ride-along of a documents-only commit that touches two other 0.0.8 specs (`0-0-8-rate-limit-record-shared-across-tiers`, `0-0-8-version-scoped-rollback-alarms`) and `TODO.md` (one added line). No `test` verification is recorded for it, and none is needed, because the owner decided. The ride-along check counts as passed when `9944aff` is the only commit without the spec prefix. Any other such commit stops the task.
- Task 9.1 (E0, source form): the owner added shell allow rules for the runbook functions. The idle check used the Clean-stage prefix without `set +x` (as the owner's command shape gives it), then `. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init test && poll_idle 14`, with no pipe after it. The first attempt's refusal no longer applied.
- Task 9.1 (E4, `poll_idle` and `pipeline_newest` in `/tmp/bucket-tag-runbook.sh`, lines 160 to 172, same as design.md E4): `aws ... list-pipeline-executions --max-items 5 --output text` prints a second line (`None`, the pagination token) after the `<execution ID>\t<status>` line. The `case` pattern `*InProgress|*Stopping` matches only when the text ends with the status, so with that extra line a busy pipeline would be reported as `idle`. In this run the first line reads `Succeeded`, so the idle result is correct. The runbook and design.md were not changed (outside this task's scope). Fix for the owner or a later task: drop `--max-items 5`, or read only the first line, for example `line="$(pipeline_newest | head -n 1)"`. The same pattern may apply to `poll_execution`.

- Task 9.2 (E4 fix applied to `/tmp/bucket-tag-runbook.sh`, to sync into design.md E4 in task 13.3): `pipeline_newest` now ends with `| head -n 1`. Exact change: the line `--query 'pipelineExecutionSummaries[0].[pipelineExecutionId,status]' --output text` became `--query 'pipelineExecutionSummaries[0].[pipelineExecutionId,status]' --output text | head -n 1`. Reason: `--max-items 5 --output text` prints a pagination line (`None`) after the status, so the end-anchored `case` in `poll_idle` could report `idle` for a busy pipeline. `bash -n` passed. The same pattern may still apply to `poll_execution`, which does not use `--max-items` and was not changed. No pipe-failure propagation was added (no `pipefail`); an `aws` error prints nothing, which `poll_idle` would treat as idle, so the status text in the output is still the thing to read.
- Task 9.2 (`git rev-parse --short` with several revisions): `git rev-parse --short dev origin/dev origin/test` fails with `Needed a single revision` in this git version; the short SHAs were taken one revision per call.
- Task 9.3 (E6 fix applied to `/tmp/bucket-tag-runbook.sh`, to sync into design.md E6 in task 13.3): `find_execution` now ends its `aws` call with `| head -n 1`. Exact change: `--query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='${sha}'] | [0].pipelineExecutionId" --output text)"` became `--query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='${sha}'] | [0].pipelineExecutionId" --output text | head -n 1)"`. Reason: `--max-items 10 --output text` prints a pagination line (`None`) after the value, so `id` held two lines and `[[ "$id" =~ ^[0-9a-f-]{36}$ ]]` never matched; the first two calls reported no execution although `f85ea66b-dabb-4d9c-b921-2ea73aa43206` existed. `bash -n` passed. Checked the other `--max-items` call: `beta_extras` (`describe-stack-events --max-items 200`) feeds `awk`, which matches on `$2`, so the extra `None` line cannot match and it was not changed. `poll_execution` has no `--max-items` and was not changed. No `pipefail` was added.

- Task 9.4 (E7, new function `build_failure` appended to `/tmp/bucket-tag-runbook.sh`, to sync into design.md E7 in task 13.3 if kept): `build_failure <execution ID> <Build|PostDeploy> [last N lines, 1 to 80]` prints the line count and the last N lines of the build log through `redact`. Reason: `build_lines` filters on `Processing function:`, so a build that fails in `PRE_BUILD` prints nothing. It uses only calls from E16 (`list-action-executions`, `batch-get-builds`, `filter-log-events`). `bash -n` passed. Its first run was refused by the sandbox (see "P6 to P9 (task 9.4): stopped after the first P6 finding"). After the owner allowed `build_failure *` it ran twice (40 and 80 lines) and printed only the echoed `pre_build` loop command and `Reason: exit status 1`.
- Task 9.4 (E7, internals of `build_failure` changed in the third run; the name and the call shape `build_failure <execution ID> <stage name> <line count>` are unchanged, no function name added; `bash -n` passed). New body, to sync into design.md E7 in task 13.3: it reads the whole build log (`list-action-executions`, `batch-get-builds`, `filter-log-events` with `--query 'events[].message'`, all with `"${AWS_ARGS[@]}"`), writes it to a trap-deleted temp file, and prints through `redact`: (a) `total-lines N non-blank-lines M`; (b) the last line matching `Processing (function|layer):` that is not an echoed `echo "..."` line, and the 60 lines after it, each prefixed with its line number; (c) 40 lines (10 before the match, the match, 29 after) around the first line matching `npm ERR|ERR!|ERROR|error TS|Error:|FAIL|vulnerabilit|npm audit|exit status|Command did not exit successfully`. The `<line count>` argument is still validated (1 to 80) but no longer sets the output size. Differences from the task text, each needed to reach the real error:
  - Blank lines are dropped before numbering and slicing. Every CloudWatch event ends in a newline and `jq -r` adds another, so every line was followed by a blank line, and "60 lines after" covered only 30 log lines. Counts in (a) show both numbers; line numbers in (b) and (c) use the non-blank numbering.
  - The echoed buildspec text is excluded as specified (lines that start with whitespace and then `#`, `cd `, `done`, or `npm audit --omit=dev`), plus two things the specified filter let through: the `echo "Processing function: $func_dir"` line of the buildspec is not taken as the "last Processing line", and the search in (c) starts at that last real Processing line, so the whole command that CodeBuild echoes before the run (it contains `npm audit` and `vulnerabilit` lines) is skipped.
  - Three kinds of benign output are skipped in (c) because the first run matched them before the real error: `npm warn ...` lines (the glob deprecation text contains "vulnerabilities"), `N low|moderate severity vulnerabilities`, `found 0 vulnerabilities`, and the `npm audit` hint lines (`Run \`npm audit\` for details`, `  npm audit fix`).
  - Result: the first version of the new body (without blank-line removal and without the benign filters) printed only auth-function's `npm install` output and stopped at line 881 of 1558; the final version printed the failing `FAIL` line at non-blank line 393.
- Task 9.5 (local gate scope, to sync into design.md "Testing Strategy" and task 6.1 in task 13.3): the local gate must cover every directory that the `for func_dir in .../lambda/*/` loop of `application-infrastructure/buildspec.yml` builds, in the loop's order (`auth-function`, `cleanup-function`, `doc-indexer`, `read-function`, `s3-vectors-provisioner`; `layers/` is skipped by the loop and built by the second loop: `doc-ai-common`, `search-common`, `tier-common`), plus the repo-checks run that precedes the loop. Task 6.1 ran only `read-function` and repo-checks, so the first push failed in `auth-function` (corrective push 1).
- Task 9.5 (local gate environment, to sync into design.md "Testing Strategy" and task 6.1 in task 13.3): the local gate must also run with `DEPLOY_ENVIRONMENT=TEST` set (`DEPLOY_ENVIRONMENT=TEST NODE_ENV=test npm test`). The `test` pipeline's build makes `DebugAndLog.isProduction()` false, so `config/connections.js` uses the 60 s profile lifetime instead of 3600 s. This reproduced the second failure (corrective push 2) locally, with exactly one failing test. The variable was not read from CodeBuild (`env` and `printenv` are blocked); `DEPLOY_ENVIRONMENT` is inferred from the exact reproduction and from `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES`.
- Task 9.5 (corrective push 2, test change): `tests/unit/services/templates-brown-out-cache-data.test.js` (task 5.2) now sets `process.env.CACHE_DATA_ENV = 'PROD'` before the first `require`. `CACHE_DATA_ENV` is the first name cache-data checks, so it wins over `DEPLOY_ENVIRONMENT`. Without it, BR2 line 264 failed in the pipeline with `Expected: 1768482000, Received: 1768478460` (now + 60 s, not now + 3600 s). Test code only; no production code changed.
- Task 9.5 (P8 observation, for task 8.1 docs in task 13.3): `list_templates`, `list_starters`, and `list_agent_assets` all returned `rpc-error code=-32603` on the untagged `test` stage. Task 8.1 wrote that only the templates list was observed and only from code reading. All three lists now show the failure end to end.
- Tasks 9.5 and 10.4 (Requirement 22.1, outcome outside the table): on `test` and on `beta`, with the only configured bucket untagged and no list cached, the three unkeyed list calls returned HTTP 200 with JSON-RPC error `-32603`. Requirement 22.1 names two list outcomes (stale content extended by 1 hour, or an empty result with `errors`), and this is neither. It was recorded as an expected case, because it has the same cause (untagged only bucket, no cached list; known limit 1 and S5) and is not a Requirement 22.3 failure (HTTP 200, no Lambda error in the log, alarm `OK`). The owner may add the outcome to the table (open point 1 in the Summary).
- Task 13.1 (documents edited in task 8.1, uncommitted): the "known limits" sentences that said only the templates list was observed now say what the two stages showed: with the only configured bucket untagged and no list cached, `list_templates`, `list_starters`, and `list_agent_assets` each returned HTTP 200 with JSON-RPC error `-32603`; the cached-list behavior was tested with the templates list only. Files: `docs/admin-ops/deployment/s3-bucket-tagging.md`, `docs/admin-ops/deployment/multiple-s3-buckets.md`, `docs/end-user/troubleshooting/README.md`. `README.md` has no such sentence. The task 8.1 bullet above about "only the templates list" is superseded by this one. Committed by task 13.3.
- Task 13.1 (design.md syncs, uncommitted, committed by task 13.3): `design.md` now carries the runbook fixes listed above: E4 `pipeline_newest` ends with `| head -n 1`; E6 `find_execution` ends with `| head -n 1`; E7 has the `build_failure` function with its new internals and the note that the `<line count>` argument is validated but does not set the output size; "Testing Strategy" says the local gate covers every directory the buildspec loop builds, in the loop's order, and runs again with `DEPLOY_ENVIRONMENT=TEST`. E2 `commit_msg` was already synced. No decision, requirement, or other spec changed. `tasks.md` task 6.1 was not edited.

## Changelog (task 13.2)

Run on 2026-12-13 on `dev`. Task 13.2 edited only `CHANGELOG.md` (10 added lines, 0 removed) and this section. No AWS call, request, stage file, push, commit, or staging.

### Version lookup (repeated in this task)

`grep -n '^## v' CHANGELOG.md`: the newest heading is `## v0.0.8 (unreleased)` at line 8. It is the only `(unreleased)` heading (`grep -c unreleased` counts 1 line). The next heading is `## v0.0.7 (2026-11-12)`. The condition of task 13.2 holds, so the entries were added. No entry for this spec existed under `(unreleased)` before (`grep` for the spec name found no match), so nothing was merged or duplicated.

### Version lookup repeated for `record Phase R` (2026-12-13)

Task 13.3 reread the top of `CHANGELOG.md`: the newest version heading is still `## v0.0.8 (unreleased)` (line 8), and it is the only `(unreleased)` heading. `CHANGELOG.md` was not changed in this run. Its `63klabs` sentence is conditional on a deployment in another account, so it stays accurate now that no stage needs the grant.

### Entries added

| Category | Entry | Notes |
|----------|-------|-------|
| `### Security` (end of the existing category) | `template.yml`: the Read role reads only the configured buckets | "Affects v0.0.1 through v0.0.7" |
| `### Breaking Changes` (new heading, between `### Fixed` and `### Changed`) | read-function: the `atlantis-mcp:Allow=true` bucket tag is enforced | Known limits sub-bullet with both limits and the S5 link; a sub-bullet with the observed `-32603`; a documentation sub-bullet |
| `### Changed` (end of the existing category) | read-function: `atlantis-mcp:IndexPriority` orders namespaces | As in design.md component 6 |

- **First affected version.** `git log -1 --format=%cs 5ec1235f` prints `2026-02-24`. That commit added the Read role statement `S3ReadOnlyAccess` with `arn:aws:s3:::*` (`git show 5ec1235f -- application-infrastructure/template.yml`, and `git log -S'S3ReadOnlyAccess'` lists it as the first commit). The first release dated on or after 2026-02-24 is v0.0.1 (2026-04-02), so the entry says "Affects v0.0.1 through v0.0.7".
- **`63klabs` sentence.** R5 did not run (pending owner), so the entry uses the pre-R5 wording: "Deployments in another account than `63klabs` receive no `63klabs` content until its bucket policy grants `s3:GetBucketTagging`." After R5 passes on every stage where it applies, change this sentence to "The `63klabs` bucket policy grants this read to the principals it lets read objects." (task 12.2 and the repeat of task 13.2).
- **Known limits.** Limit 1 uses the corrected wording of "Wording corrections for task 8.1 and task 13.2" (no previous entry: the caller receives `null`, a failure cached for 1 hour that persists after the bucket is tagged until it expires; a previous entry: the previous result, extended by 1 hour on each failed refresh; "tested for the templates list only"). Limit 2 states the stale content, including the untagged bucket's items, with `partialData: false` and the expiry moved 1 hour later each time. Both link https://github.com/63Klabs/atlantis-mcp/issues/26 (S5), because task 5.2 confirmed C17 and C20. The URL comes from `ISSUE-DRAFTS.md` (status table, row S5).
- **`-32603` sub-bullet.** It says only what this Record shows: on `test` and `beta` the only bucket, `63klabs`, had no tag, and the three list tools each returned `-32603`. No cache behavior is claimed for `list_starters` or `list_agent_assets`.
- **Component versions.** Left out of every entry. `git diff 3e93dfe..HEAD -- '*package.json'` is empty, so no `package.json` version changed (`read-function` stays `0.0.2`). The edited source files carry no version in their headers.
- **Documentation sub-bullet.** `git diff 3e93dfe..HEAD --stat` confirms edits to `README.md`, `ARCHITECTURE.md`, `docs/admin-ops/deployment/`, and `docs/end-user/troubleshooting/README.md`.
- **Spin-off issues #23 to #25** are not linked: no entry of design.md component 6 refers to S1, S3, or S4. The Open points of this Record already list them.

### Checklist ("Before finishing" of the changelog steering)

- [x] The version lookup was repeated in this task, not carried over from the start of the spec.
- [x] The entries are under the `(unreleased)` heading (`git diff -U0` shows additions at lines 18, 23 to 30, and 46, all above `## v0.0.7` at line 48).
- [x] No dated section and no intro text was changed. The existing `- TODO` line under the heading and the lines of the other specs' entries are untouched. `git diff -- CHANGELOG.md` has no removed lines.
- [x] Category headings are in the order Security, Fixed, Breaking Changes, Added (none), Changed, and none is empty.
- [x] Each entry starts with its component, and the separator is ` - `.
- [x] Spec links are at the end of each entry and point to `.kiro/specs/0-0-8-check-bucket-access-tag/`, which exists. The S5 issue link sits inside the Known limits sub-bullet.
- [x] The only issue number is 26, taken from `ISSUE-DRAFTS.md`.
- [x] The Security entry names the permission scope and the fix and gives no exploit detail.

## Owner tasks

**Owner only.** Agents must not run any command in this section. Run each with the credentials of the account that owns the resource it changes. Keep every saved file outside the repository, and write no stage-file value, account ID, or stage resource name into this Record. A task that is not done does not block `tasks.md` (Requirement 29.3). Tasks 2 to 4 gate Phase R and R5.

- [ ] **1. Push `dev` if the sandbox refuses `git push`** (design.md E5). Only needed if the agent leaves commits unpushed; no push of this spec was refused so far. The commits of task 13 (CHANGELOG, documents, this Record) go to `dev` only; `origin/test` and `origin/beta` stay at `823edb9`. If the agent leaves them unpushed:

  ```bash
  git fetch origin
  git log --format='%h %s' origin/dev..dev
  git push origin dev
  ```

  A rejected push means someone else moved `origin/dev`: do not force-push, do not pull blindly, and report it to the agent.

- [x] **2. Tag every configured bucket that P1 or B1 listed as untagged** (Phase R, Requirement 29.1). **Done by the owner at 19:30 UTC on 2026-12-13.** On both `test` and `beta` that was `63klabs`; one tagging covers both stages. Until it was tagged, callers of `test` and `beta` got JSON-RPC error `-32603` on every list call (see the Summary). The commands below are kept for any other untagged bucket. `put-bucket-tagging` replaces the whole tag set, so read the current tags first and write every existing tag plus `atlantis-mcp:Allow=true`. For `63klabs`, keep `isPublic` with its current value.

  ```bash
  # Read the current tag set first; put-bucket-tagging replaces all tags
  aws s3api get-bucket-tagging --bucket 63klabs

  # Write the full tag set: every existing tag plus atlantis-mcp:Allow=true
  aws s3api put-bucket-tagging --bucket 63klabs --tagging 'TagSet=[{Key=isPublic,Value=<current value>},{Key=atlantis-mcp:Allow,Value=true}]'
  ```

  If ABAC is enabled on the bucket, use `s3control tag-resource` instead, with the same full tag set (PLAN.md C22). `<bucket owner account ID>` is the 12-digit ID of the account that owns the bucket:

  ```bash
  aws s3control tag-resource --account-id <bucket owner account ID> --resource-arn arn:aws:s3:::63klabs --tags Key=isPublic,Value=<current value> Key=atlantis-mcp:Allow,Value=true
  ```

  Optionally add `atlantis-mcp:IndexPriority` (comma-separated namespaces, highest priority first) to the same tag set. Check the result:

  ```bash
  aws s3api get-bucket-tagging --bucket 63klabs
  ```

  Another configured bucket that is untagged (none on `test` or `beta` today) gets the same two commands with its own name and its own existing tags.

- [x] **3. Tell the agent what you tagged, and when** (Phase R, Requirement 25.1). **Done: the owner reported the tagging (`63klabs`, 19:30 UTC on 2026-12-13, both stages), and Phase R passed on `test` and `beta`.** The original request: the stage or stages (`test`, `beta`, or both), the bucket names, and the tagging time in UTC; and whether the `63klabs` tag-read grant (task 4) was added, and when. The agent then resumes task 11.1 per stage ("resume task 11.1 per stage after the owner reports; then run E12 with that stage's prefix"), waits the Tag TTL (60 s on `test`, 300 s on `beta`), runs R1 to R4, and repeats tasks 13.1 to 13.3 with the commit subject `record Phase R`. Until you report, Phase R stays "pending owner". A failed list that is cached stays failed until its entry expires (up to 1 hour on `beta`), so R4 may need a retry after one Service cache lifetime.

- [ ] **4. Grant `s3:GetBucketTagging` on `63klabs` before release. Not needed: all stages incl. prod are in the same account as `63klabs`** (owner, 2026-12-13). R5 stays "not run". Keep the steps below only for the case that a deployment in another account needs the grant (design.md E13, PLAN.md Section 6.7, D16). The bucket policy belongs to the bucket owner, and agents make no bucket policy writes. Use credentials for the account that owns `63klabs`. Both stages record `63klabs` as the same account as the stage (P1, B1), so the stage checks prove the Read role's identity policy and `policy_r5` step 1 is the only check of this grant; the grant still matters for deployments in other accounts.

  1. **Read the current policy first, and keep it.** The saved file is the restore point.

     ```bash
     # Save the current bucket policy; this file is also the restore point
     aws s3api get-bucket-policy --bucket 63klabs --query Policy --output text > ~/63klabs-policy-before.json
     aws s3api get-bucket-policy-status --bucket 63klabs
     ```

  2. **Find the statements that already allow object reads.** These are `Allow` statements whose `Action` includes `s3:GetObject` (or `s3:Get*` or `s3:*`) and whose `Resource` covers `arn:aws:s3:::63klabs/*`. Note each one's `Principal` and `Condition`.
  3. **Add a statement only if step 2 found one.** If the bucket has no policy (`NoSuchBucketPolicy`) or no statement allows object reads (for example, reads come only from identity policies in the owning account, or only from ACLs), add nothing. Tell the agent, so `CHANGELOG.md` and the documents say that deployments in other accounts cannot read `63klabs`.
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

     The `Resource` is the bucket ARN with no `/*`, because `s3:GetBucketTagging` takes the bucket resource (C5). Give each added statement a unique `Sid` if more than one is added. **Stop if a copied `Condition` uses object-level keys** (for example `s3:ExistingObjectTag/<key>`): it cannot match a bucket action. Do not guess; tell the agent.
  5. **Validate before applying.**

     ```bash
     jq empty ~/63klabs-policy-new.json
     aws accessanalyzer validate-policy --policy-type RESOURCE_POLICY --validate-policy-resource-type AWS::S3::Bucket --policy-document file://$HOME/63klabs-policy-new.json
     ```

  6. **Apply the full file.** `put-bucket-policy` replaces the whole bucket policy with the file's content. A file that holds only the new statement would delete every existing grant, so apply the file from step 4:

     ```bash
     aws s3api put-bucket-policy --bucket 63klabs --policy file://$HOME/63klabs-policy-new.json
     ```

     If S3 Block Public Access rejects the call, stop and tell the agent. Do not turn Block Public Access off for this change. To undo, run the same command with `~/63klabs-policy-before.json`.
  7. **Tell the agent the time**, so it runs R5 on `test` and `beta` (task 12.1, `policy_r5 1 1 True` per stage, baseline numbers in "R5" above). If R5 passes on both stages, the pre-R5 `63klabs` sentence in the four documents is replaced (see "Task 12.2") and the `CHANGELOG.md` sentence is updated by the `record R5` run of tasks 13.1 to 13.3.

- [ ] **5. Grant the tag read on any other configured bucket in another account. Not needed: all stages incl. prod are in the same account as `63klabs`, and no other bucket is configured** (Phase R R3, Requirement 25.7, PLAN.md Section 6.7). It would be needed only if a configured bucket other than `63klabs` is in another account than the stage and R3 shows `access-denied` for it. Its owner follows the seven steps of task 4 with that bucket's name: add `s3:GetBucketTagging` on the bucket ARN (no `/*`) for that stage's Read role, mirroring the principals of its object-read statements. None is configured on `test` or `beta` today.

- [x] **6. Check prod's `AtlantisS3Buckets` and tag prod's buckets before the release** (PLAN.md Section 6.7). **Done: the owner reported that prod is in the same account as `63klabs` and that prod's buckets are tagged and checked.** Agents have no prod access and did not verify it. Read the value in the SAM configuration repository for the prod stage. An empty value means `63klabs`. Tag each bucket in it the same way as in task 2 (read tags, write the full set plus `atlantis-mcp:Allow=true`), and take care of the grant of task 4 or task 5 for any bucket in another account than prod. A prod bucket left untagged is skipped, and prod returns the same list failure as `test` and `beta` once released.

- [ ] **7. Merge to `main` when the release is ready**, outside this spec (merge sequence `dev` to `test` to `beta` to `main`, AGENTS.md section 4.1; agents never push `main`). Readiness signal: R1 to R4 pass on `test` and `beta` (met, 2026-12-13), prod's buckets are tagged (task 6, owner reported done), and no `63klabs` grant is needed (task 4, not needed: all stages incl. prod are in the same account as `63klabs`). The signal is met; the merge is the owner's, later. Before merging, read the Record again (`git log --format='%h %s' origin/main..origin/beta` shows what the merge carries).

- [ ] **8. Submit the spin-off issues if `gh` failed or was refused.** Not needed now: S1, S3, S4, and S5 were filed as issues #23 to #26 (see "Spin-off issues"). If an issue has to be filed again, copy the draft's title and body from `ISSUE-DRAFTS.md` to a file outside the repository and run, once per draft:

  ```bash
  gh issue create -R 63Klabs/atlantis-mcp --title "<draft title>" --body-file <body file outside the repository>
  ```

  Check first with `gh issue list -R 63Klabs/atlantis-mcp --state all --search "<draft title> in:title"` that the issue does not exist.

- [ ] **9. Optional: a keyed `tools/call list_templates`** with the stage's API key (no agent step sends a key). Use the stage's MCP endpoint and key from your own stage file; expect the same `-32603` error until `63klabs` is tagged, and a non-empty list after Phase R:

  ```bash
  curl -s -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -H "x-api-key: ${MCP_API_KEY}" \
    --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_templates","arguments":{}}}' "${MCP_ENDPOINT}"
  ```

- [x] **10. Update the `TODO.md` line for this spec.** Done in the `add the agent deployment notes and update TODO` commit, at the owner's request (this overrides the spec rule that keeps `TODO.md` out of commits for this run). The line says Phase R passed on `test` and `beta`, prod is in the same account with tagged buckets, the `63klabs` grant is not needed, and the only open item is the merge to `main`.


## Final report

Written by task 13.3 on 2026-12-13, before commit C7. No stage-file value, account ID, endpoint, or stage resource name appears in this Record.

### What was proved

- **Build and tests on both stages.** On `test` (execution `1612eabc-34d8-4f0a-b173-d0a6b6a3b0e2`) and on `beta` (execution `e47765b4-69bf-4201-9145-d5fcdf6c3e64`) the pipeline built `823edb9f6391ec809c3f9e5eaf1b67cf111bfea1`, lint passed, read-function ran 201 suites and 2400 tests with none failed, and PostDeploy printed `Outcome: passed` with 38 core checks passed and 0 failed.
- **Scoped IAM.** On both stages the stack is `UPDATE_COMPLETE`, the Read role has no `*` S3 resource and 2 S3 statements, `63klabs` is `allowed` for `s3:GetObject` and `s3:GetBucketTagging`, and an invented bucket is `implicitDeny` for both.
- **The check is enforced.** On both stages the log shows `63klabs (reason: tag-missing)`, which equals the P1 and B1 expected Reason code, with the DAO warning logged. `AccessDenied`, `Task timed out`, `Runtime.Unhandled`, and `Runtime.ImportModuleError` count 0.
- **No rollback.** `beta_extras` reports `rollback-events=0` and `ReadLambdaErrorsAlarm` is `OK`.
- **Limits C17 and C20 are confirmed** by the real cache-data test (BR1 to BR3), and the spin-off issues are filed (#23 to #26).
- **Phase R passed on `test` and `beta`** after the owner tagged `63klabs` (19:30 UTC on 2026-12-13): `allow-true=true`, `isPublic` kept, no deny or error lines, and the three unkeyed lists return 66, 4, and 20 items with `errors=0` and `partialData=false`.

### Phase statuses

| Phase | Status |
|-------|--------|
| Local gate and mutations | Done |
| Phase T (`test`) | **Passed** |
| Phase B (`beta`) | **Passed** |
| Phase R (R1 to R4) | **Passed** on `test` and `beta` (all three unkeyed lists return items with `errors=0`) |
| R5 | **Not needed (not run)**: all stages incl. prod are in the same account as `63klabs`; Requirement 26 applies only if a grant is later reported |

The open item is the owner's merge to `main`.

### Corrective push count

**2 of at most 3** (`0730574`: `Fn::Split` tag in two auth-function template tests; `823edb9`: brown-out test pinned to the production environment). The first push (`be3a269`) and the `beta` push are not corrective pushes.

### Open owner tasks

All are in "Owner tasks" above.

Done:

- Task 2: `63klabs` tagged with `atlantis-mcp:Allow=true` (19:30 UTC on 2026-12-13).
- Task 3: tagging reported; Phase R passed.
- Task 6: prod's `AtlantisS3Buckets` and tags (owner reported done; not verified by an agent).
- Task 10: the `TODO.md` line (committed with this update).

Not needed (all stages incl. prod are in the same account as `63klabs`):

- Task 4: the `63klabs` `s3:GetBucketTagging` grant.
- Task 5: grants on other cross-account buckets (none configured).

Still open:

- Task 7: the owner's merge to `main`, later.
- Task 1: push `dev` if the sandbox refuses it (only if a push is refused).
- Task 8: submit the spin-off issues if `gh` fails (not needed; #23 to #26 are filed).
- Task 9: optional keyed `tools/call` check.

### Impact until `63klabs` was tagged

*Resolved on 2026-12-13: `63klabs` is tagged and all three unkeyed lists return items on `test` and `beta`. The text below describes the state before the tagging, and the same behavior applies to any configured bucket that is untagged.*

On both `test` and `beta` every unkeyed list call (`list_templates`, `list_starters`, `list_agent_assets`) returns HTTP 200 with JSON-RPC error `-32603`, because the only configured bucket is untagged and no list is cached. A failed list is cached: after the owner tags the bucket, a cached failure persists until its entry expires (up to 1 hour on `beta`, 60 s on `test`). A previous cached result is kept and extended by 1 hour on each failed refresh, so stale content, including the untagged bucket's items, can stay visible. Both limits were tested for the templates list only and are tracked in issue #26. Production has not received this change.

### Two outcomes outside the Requirement 22.1 table

The `-32603` result on the three unkeyed list calls, seen once on `test` and once on `beta`. Neither table outcome (pre-deploy content extended by 1 hour, or an empty result with `errors`) occurred. Each was recorded as an expected case, because HTTP status is 200, the log has no Lambda error kind, and the `beta` alarm is `OK`. The owner may want to add it to the table.

### Suggested `TODO.md` line

`check-bucket-access-tag`: built, deployed, and checked on `test` and `beta` at `823edb9`. Phase R passed on both after `63klabs` was tagged (all three lists return items). Prod is in the same account, its buckets are tagged, and the `63klabs` tag-read grant is not needed. The only open item is the merge to `main`. This line is now in `TODO.md`.

### Commits and tasks.md ticks

This Record, `CHANGELOG.md`, and `tasks.md` were committed as C7 (`7f066ec`); the design and documents sync is a separate commit before it (`f012ec7`). The ticks of task 13.3 and parent task 13 were made in the working tree after C7. The `record Phase R` commit carries them together with this Record update. The agent deployment notes (`AGENT-DEPLOY.md`) and the `TODO.md` line go in a second commit, at the owner's request. `CHANGELOG.md` was not changed in this run.
