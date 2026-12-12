# Verification record: 0-0-8-prune-tests-and-ensure-automation

All names built from .env values are written as expressions, and account IDs as <account-id>.

## Phase 1

Phase 1 is finished. The first `Succeeded` pipeline execution that contains the Gate commit and the Revert commit is `13e3cb00-5570-46e5-956f-dccdd4268e32`, and it is on `origin/test`.

### Commits

| Commit | SHA | Subject (after the Spec prefix) |
|--------|-----|---------------------------------|
| Gate | `9c30423` | phase 1, Build loops fail on test and production audit failures; fix the CodeBuild-only context bug; delete the cache timing test |
| Probe | `e48b43e` | phase 1, gate probe that fails on purpose (reverted next) |
| Revert | `2231f2c` | phase 1, revert the gate probe |

The Gate commit is the only Phase 1 commit that touches `application-infrastructure/buildspec.yml` (`git diff --numstat` showed `14 4`; the four removed lines were the four old test and audit lines). No Sync brought in a commit from `origin/dev` at any push, so both Phase 1 `buildspec.yml` checks printed nothing every time. Fix pushes: none.

### Baseline and Local baseline

Start commit: `6714bc0` on `dev` (2026-12-11, UTC 17:25). Node v24.15.0, npm 12.2.0. `origin/test..dev` listed only `205ce38` and `6714bc0`.

Baseline before any edit (Lambda part of R2; every lint, test, and production audit exited 0). The Local baseline is the same table with `read-function` at 2354 passed after the Gate commit; it was measured again after the Revert commit and was identical.

| Package | Suites | Tests (baseline) | Tests (Local baseline) |
|---------|--------|------------------|------------------------|
| auth-function | 45 passed of 45 | 559 passed of 559 | 559 passed of 559 |
| cleanup-function | 2 passed of 2 | 18 passed of 18 | 18 passed of 18 |
| doc-indexer | 36 passed of 36 | 561 passed of 561 | 561 passed of 561 |
| read-function | 194 passed, 6 skipped of 200 | 2355 passed, 115 skipped of 2470 | 2354 passed, 115 skipped of 2469 |
| s3-vectors-provisioner | 2 passed of 2 | 36 passed of 36 | 36 passed of 36 |
| layers/doc-ai-common | 12 passed of 12 | 247 passed of 247 | 247 passed of 247 |
| layers/search-common | 3 passed of 3 | 40 passed of 40 | 40 passed of 40 |
| layers/tier-common | 2 passed of 2 | 169 passed of 169 | 169 passed of 169 |

The baseline matches Design 1.5 step 1. The Local baseline differs from it by one test, the deleted timing test.

### Timing test deletion

The test `should be faster on cache hit than cache miss` in `read-function/tests/unit/lambda/cache-scenarios.test.js` was deleted in the Gate commit. It measures the mock's own 100 ms delay with `Date.now()` and checks no product behavior. `describe('Cache Performance')` and the test `should handle concurrent requests efficiently` stay. `npm run lint` in `read-function` exits 0.

The `auth-function` test `should NOT call postConfirmationHandler for an API Gateway event` now declares `const context = buildContext();` as the other tests in the file do. Before, `context = buildContext()` assigned to an undeclared variable (the CodeBuild-only context bug of Design 1.1).

### Push 1 (gate and probe, expected red)

- Pushed SHA: `e48b43e` (Probe commit), to `origin/dev` and `origin/test` at 2026-12-11T17:27:45Z.
- Local gate before the push: Gate commit full gate as in the table above; with the probe, `npm run lint` in `auth-function` exited 0 and the Jest binary on `tests/unit/gate-probe.test.js` reported `Tests: 1 failed, 1 total`.
- Execution: `84f3f217-7a81-467d-a5ba-7cb059a57c09`, `Failed`. Start 17:27:47Z, end 17:29:55Z, duration 2 min 8 s.
- CodeBuild build UUID: `a01bacf8-115e-4197-ba0f-7adb550857cf`.
- Actions: Source `ApplicationSource` `Succeeded`; Build `PackageExport` `Failed`. No Deploy action execution and no PostDeploy action execution exist for this execution.
- Build phases: `SUBMITTED`, `QUEUED`, `PROVISIONING`, `DOWNLOAD_SOURCE`, `INSTALL` `SUCCEEDED`; `PRE_BUILD` `FAILED`; `FINALIZING` `SUCCEEDED`. No `BUILD` phase exists.

Matched log lines, masked:

```text
Processing function: application-infrastructure/src/lambda/auth-function/
> eslint . --max-warnings 0
FAIL tests/unit/gate-probe.test.js
Test Suites: 1 failed, 45 passed, 46 total
Tests:       1 failed, 559 passed, 560 total
[Container] 2026/12/11 17:29:45.171086 Phase complete: PRE_BUILD State: FAILED
```

Each point of Requirement 4.3:

| Point | Result |
|-------|--------|
| Build fails in `PRE_BUILD` and `BUILD` does not run | pass |
| `Processing function:` line for `auth-function`, its lint line | pass |
| `Test Suites: 1 failed, 45 passed, 46 total` and `Tests: 1 failed, 559 passed, 560 total` | pass |
| `gate-probe.test.js` is the only failing suite | pass (the `FAIL` line appears twice, once in progress and once in the summary, for the same file) |
| No `Processing function:` line for `cleanup-function` (the only `cleanup-function` log line is the release-version writer that runs before the loop) | pass |
| No `Processing layer:` line and no `--- Building Lambda Layers ---` output | pass |
| Deploy and PostDeploy did not run | pass |

The stage-health request was made only after the green push 2 (Requirement 19.9).

### Push 2 (revert, expected green)

- Pushed SHA: `2231f2c` (Revert commit), to `origin/dev` and `origin/test` at 2026-12-11T17:32:08Z. The local gate after the Revert commit was identical to the Local baseline.
- Execution: `13e3cb00-5570-46e5-956f-dccdd4268e32`, `Succeeded`. Start 17:32:12Z, end 17:39:35Z, duration 7 min 23 s.
- CodeBuild build UUID: `ccfd2874-32de-4a30-a3b9-2338c6da7041`.
- Actions, all `Succeeded`: Source `ApplicationSource`; Build `PackageExport`; Deploy `GenerateChangeSet` and `ExecuteChangeSet`; PostDeploy `PackageExport`.
- Build phases: `PRE_BUILD` `SUCCEEDED` (175 s), `BUILD` `SUCCEEDED` (3 s), `POST_BUILD` and `UPLOAD_ARTIFACTS` `SUCCEEDED`.

Per package, from the Build log (each package also showed `found 0 vulnerabilities` for the production audit; the other two `found 0 vulnerabilities` lines come from `npm install --omit=dev` and `npm audit fix --force --omit=dev`):

| Package | `Processing …` line | Lint line | `Test Suites:` | `Tests:` | Audit |
|---------|---------------------|-----------|----------------|----------|-------|
| auth-function | `Processing function: application-infrastructure/src/lambda/auth-function/` | `> eslint . --max-warnings 0` | 45 passed, 45 total | 559 passed, 559 total | `found 0 vulnerabilities` |
| cleanup-function | `Processing function: …/cleanup-function/` | same | 2 passed, 2 total | 18 passed, 18 total | `found 0 vulnerabilities` |
| doc-indexer | `Processing function: …/doc-indexer/` | same | 36 passed, 36 total | 561 passed, 561 total | `found 0 vulnerabilities` |
| read-function | `Processing function: …/read-function/` | same | 6 skipped, 194 passed, 194 of 200 total | 115 skipped, 2354 passed, 2469 total | `found 0 vulnerabilities` |
| s3-vectors-provisioner | `Processing function: …/s3-vectors-provisioner/` | same | 2 passed, 2 total | 36 passed, 36 total | `found 0 vulnerabilities` |
| layers/doc-ai-common | `Processing layer: …/layers/doc-ai-common/` | same | 12 passed, 12 total | 247 passed, 247 total | `found 0 vulnerabilities` |
| layers/search-common | `Processing layer: …/layers/search-common/` | same | 3 passed, 3 total | 40 passed, 40 total | `found 0 vulnerabilities` |
| layers/tier-common | `Processing layer: …/layers/tier-common/` | same | 2 passed, 2 total | 169 passed, 169 total | `found 0 vulnerabilities` |

Every count equals the Local baseline with no `failed`. The Build log also shows `17 moderate severity vulnerabilities` after each `npm install --include=dev`; those are dev-dependency advisories, outside the production audit scope.

Stage health (one unkeyed `server/discover` POST to `${MCP_ENDPOINT}`): `http=200`, `supportedVersions: ['2024-11-05', '2025-11-25', '2026-07-28']`.

### Fix pushes

None. Cap used: 0 of 3.

## Phase 3

### Revive finished

Checked 2026-12-11T19:21Z against the live state after `git fetch origin` (Task 7.1).

- Revive record on `origin/dev`: present (`.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md`, in revive's record commit `b58027b`).
- Revive's last `0-0-8-revive-postdeploy-tests:` commit on `origin/test`: `c4d7a21` (merge of `revive-push2` into `dev`).
- Newest execution that contains `c4d7a21`: `d5c57a0a-b81d-4b28-995e-a4d504d9fb3d`, `Succeeded`. The execution before it (`44b6bae0-b1a8-44cf-bffc-5ea2fee16495`, source `268dc6f`) is `Failed`; revive's own record covers it. The one before that is this spec's push 2 (`13e3cb00-5570-46e5-956f-dccdd4268e32`, `Succeeded`).
- Result: revive is finished. Task 7.3 (the not-finished branch) does not apply and is left unchecked in `tasks.md`.
- Revive's delivery against Requirement 11.1 is recorded at task 13.4.

Sync at task 8.1 (`PHASE=3`): local `dev` (`b9d1de2`) had no local commits and was behind `origin/dev` by 6 commits, so the Sync was `git merge --ff-only origin/dev`; `dev` is now at `b58027b`. The incoming commits changed no `TODO.md`. `TODO.md` keeps the owner's uncommitted edit.

Re-check at task 13.1 (2026-12-11, after `git fetch origin`): the revive record is still on `origin/dev`; revive's last commit on `origin/test` is still `c4d7a21`; the newest execution that contains it is `d5c57a0a-b81d-4b28-995e-a4d504d9fb3d`, `Succeeded`. Revive is finished.

Sync at task 13.2: `origin/dev` is still at `b58027b`, which local `dev` contains (`git merge-base --is-ancestor origin/dev dev`), so there was nothing to merge and no Sync merge commit was made. `git log origin/test..origin/dev` lists only `b58027b` (revive's dev-only record commit). Task 13.3: the Sync did not change `dev`, so no extra local gate was run at that point; C6 and C7 run their own checks, and task 17.1 runs the full gate.

Revive's delivery against Requirement 11.1 (task 13.4), as on `dev`/`origin/test`: no difference.

- `tests/postdeploy/package.json`: ESM (`"type": "module"`), name `postdeploy-tests`, exact dev-only pins `@jest/globals` 30.5.2, `fast-check` 4.10.2, `jest` 30.5.2, `js-yaml` 4.3.2, the `minimatch` override, `test` is `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`; a `package-lock.json` exists. `jest.config.js` is ESM with `testMatch` `['**/*.jest.mjs']`. No `eslint` and no `lint` script yet.
- `buildspec-postdeploy.yml` last `pre_build` block: `echo "--- Testing Post-Deploy Scripts ---"`, the `cd` to `application-infrastructure/tests/postdeploy`, `npm ci --include=dev`, `NODE_ENV=test npm test`, `cd "$CODEBUILD_SRC_DIR"`, after the verifier's block, with no lint, audit, or Marker comment.
- The two pinning tests: `tests/postdeploy/unit/buildspec-structure-tests.jest.mjs` (the block tests at `:74-95`: consecutive commands, after the verifier tests, last in `pre_build`, labeled, not in `build`) and the cross-guard in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (`:121`, exact `cd` match at `:124-130`).
- `tests/postdeploy/node_modules` does not exist in this clone; the local gate installs it with `npm ci --include=dev --ignore-scripts`.

Local gate after the Sync (R2 Lambda part with the all-scope critical audit, and the Python tests). Every lint exited 0, every test run exited 0, every production audit and every all-scope critical audit exited 0, and no Jest process was left. The counts equal the Phase 1 Local baseline:

| Package | Suites | Tests |
|---------|--------|-------|
| auth-function | 45 passed of 45 | 559 passed of 559 |
| cleanup-function | 2 passed of 2 | 18 passed of 18 |
| doc-indexer | 36 passed of 36 | 561 passed of 561 |
| read-function | 194 passed, 6 skipped of 200 | 2354 passed, 115 skipped of 2469 |
| s3-vectors-provisioner | 2 passed of 2 | 36 passed of 36 |
| layers/doc-ai-common | 12 passed of 12 | 247 passed of 247 |
| layers/search-common | 3 passed of 3 | 40 passed of 40 |
| layers/tier-common | 2 passed of 2 | 169 passed of 169 |

Python: `Ran 127 tests`, `OK`.

### Deleted files and evidence

Applied in the working tree (Tasks 8.2 and 8.3) and committed in C1 (task 8.7).

| Path | Evidence |
|------|----------|
| `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` (and the empty `application-infrastructure/tests/unit/`) | Older copy of `read-function/tests/unit/models/s3-templates-or-condition.test.js`: the `grep -E "^\s*(it\|test)\("` title lists of both files are identical (5 titles each); it sits outside every package, so nothing installs its dependencies |
| `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` | Calls `hasRegistryEntry`, which `config/tool-metadata.js` does not export. Run directly with the Jest binary and `--testMatch`: `Tests: 15 failed, 15 total`. Its `.test.js` twin passes: `Tests: 18 passed, 18 total` |
| `read-function/tests/fix-service-mocks.js`, `read-function/tests/integration/fix-integration-tests.js` | One-off rewrite scripts (`fs.writeFileSync` on test files, at `:76` and `:103`). `git grep -n "fix-service-mocks\|fix-integration-tests"` finds no reference outside `.kiro/specs` |
| `read-function/tests/performance/lambda-performance.test.js` | `describe.skip` (`:27`) and the directory was in `testPathIgnorePatterns`, so it never ran. No other package has a `performance` directory. Deployed performance is observed in CloudWatch |
| `'/tests/performance/'` in `testPathIgnorePatterns` | Removed from the 7 `jest.config.js` files that listed it; each now has `['/node_modules/']` (`s3-vectors-provisioner` already had it) |
| `read-function/tests/index.test.js` | Removed the `if (tools.nodeVerMajor < 22) { ... process.exit(0); }` block (4 lines, `:4-7` at the start commit). The `Testing Against Node version` log line and the test's own `toBeGreaterThanOrEqual(22)` assertion stay |
| `read-function/tests/unit/models/s3-templates-dao.test.js` | The three `it.skip(` (`:251`, `:397`, `:423`) became `it(`. The file and `tests/index.test.js` pass together: `Tests: 26 passed, 26 total` (23 in the DAO file) |

### Coverage map

Written at task 8.4 after the owner's decision OD6 (2026-12-11), which answered the earlier stop. The six suites are deleted in the same commit (task 8.6). Method as Design 3.2: each suite was run once as a temporary un-skipped copy, results to a `mktemp -d` directory outside the repository, the copy deleted, and `git status --short` showed no probe file. `unit/lambda/rate-limiting.test.js` crashes on load (`rate-limiter.js:435`, `limitPerWindow` of undefined), so its 26 tests are "suite error". Every "covered" and "new real test" citation below was checked by script: the cited title exists in the cited file.

**Summary.** 112 tests in the six suites, plus the Phase 1 timing test:

| Disposition | Tests |
|-------------|-------|
| covered (an active test that runs the real code) | 41 |
| new real test | 39 |
| moved | 0 |
| handed off | 10 (5 `atlantis-mcp:Allow`, 4 `s3-integration` 15.6.2 `IndexPriority`, 1 `multi-source-integration` 15.2.5 `IndexPriority`; all to `0-0-8-check-bucket-access-tag`) |
| dropped | 22 (plus the Phase 1 timing test, below) |
| total | 112 |

| Suite | Tests | covered | new real test | moved | handed off | dropped |
|-------|-------|---------|---------------|-------|------------|---------|
| multi-source-integration | 14 | 6 | 7 | 0 | 1 | 0 |
| caching-integration | 13 | 0 | 0 | 0 | 0 | 13 |
| s3-integration | 24 | 10 | 1 | 0 | 9 | 4 |
| github-integration | 15 | 6 | 7 | 0 | 0 | 2 |
| rate-limiting-integration | 20 | 8 | 12 | 0 | 0 | 0 |
| unit/lambda/rate-limiting | 26 | 11 | 12 | 0 | 0 | 3 |

No test is "moved". The tests that passed un-skipped either assert only a literal defined in the test (`multi-source-integration` 15.2.2 and 15.2.4, the `rate-limiting-integration` 429 and log tests), call the real handler and need a live DynamoDB path to fall back (`rate-limiting-integration` headers and reset tests, covered now by tests that mock `AWS.dynamo`), or passed because nothing was mocked and the DAO returned an empty result (`s3-integration` 15.6.2 "missing tag", 15.6.7). None asserts real behavior that no active test has. No rate-limit test is handed off to `0-0-8-rate-limit-record-shared-across-tiers`: that spec changes the record key (`hashClientIdentifier(identity, windowStart, salt)` and its tier sharing), and no skipped test asserts the key or the sharing.

**Counterparts that do not count as coverage.** `unit/lambda/namespace-discovery.test.js` (3 tests, all `expect(true).toBe(true)`), and `multi-bucket-handling.test.js` and `brown-out-support.test.js` (both `jest.mock` `models/s3-templates` and `models/github-api`, set `S3Templates.list.mockResolvedValue({...})`, and assert the value the mock returned). `cache-scenarios.test.js` asserts how `services/templates` calls `CacheableDataAccess.getData`, not caching behavior. They were not used as covering tests (Design 3.2).

#### New real tests (OD6)

All are CommonJS `*.test.js` files under `application-infrastructure/src/lambda/read-function/tests/`. The design is silent on the name before task 9, and the package discovers only `*.test.js` until then (`jest.config.js` `testMatch`), so `*.test.js` was used (Requirement 4.1 gives the same reason for the probe). The code under test is not mocked; only the boundary is.

| File | Tests | Asserts | Boundary mocked |
|------|-------|---------|-----------------|
| `unit/models/github-api-auth-header.test.js` (U1) | 12 | `Authorization: Bearer <token>` with the Accept and API version headers on every request of `listRepositories` (list, user fallback after a 404, custom property), `getRepository`, `getCustomProperty`, `getReadme`, `getReleases`, `getRepositoryStats`; the token is read from `Config.settings()` on each call; no token means a throw and no fetch; a 401 is a partial result with `errors[0].source`, `sourceType: 'github'`, and `401` in the message | `global.fetch`, `Config.settings()`, logger |
| `unit/models/s3-templates-list-brown-out.test.js` (U2) | 5 | A failing bucket or namespace listing gives `partialData: true` and `errors[0]` with `source: 'bucket/namespace'`, `sourceType: 's3'`, the error message, and an ISO timestamp, while the other buckets' templates are returned; with a `namespace` parameter and with a single-string host; all buckets failing gives one error per bucket in priority order; no failure gives `partialData: false` and `errors` undefined | `AWS.s3.client.send` of `@63klabs/cache-data` (answered per bucket and prefix), logger |
| `unit/models/s3-templates-list-namespaces.test.js` | 4 | The real `list` lists every discovered namespace's prefix per bucket in order, aggregates and tags templates with bucket, namespace, category, and name, keeps the first bucket's template for a repeated category and name, keeps the same name in another category, and reports a failing namespace | same |
| `unit/models/github-api-list-multi-source.test.js` | 8 | Aggregation across users and organizations in priority order; first occurrence wins, case-insensitively; a failed organization is an `errors` entry; a 403 with no rate limit left says `rate limit exceeded`; a 429 is an error; one repository's failed property request does not drop the others; an empty property value excludes the repository and logs a warning that names it; a 404 on the properties excludes it | `global.fetch`, `Config.settings()`, logger |
| `unit/models/s3-starters-sidecar-name.test.js` | 3 | `list` and `get` use the ZIP name, keep the sidecar fields, and warn when the sidecar `name` differs; no warning when equal | `AWS.s3.client.send`, logger |
| `unit/utils/rate-limiter-request-flow.test.js` | 7 | `checkRateLimit` counts `X-RateLimit-Remaining` down by one per request (cache-hit path) with one reset time; refuses after the last request with `Retry-After` of 2400 s at 10:20 UTC; logs `Rate limit exceeded` with tier, limit, window, and `retryAfter`; counts each client separately; starts a full count in the next window; `createRateLimitResponse` gives a 429 with the rate limit headers, `Retry-After`, and a JSON content type, and a body with `error`, `message`, `retryAfter`, and `resetTime` | `AWS.dynamo` getter, salt setting, `Date.now`, logger |
| `unit/utils/settings-rate-limit-defaults.test.js` | 1 | With no `MCP_*_RATE_LIMIT` or `*_TIME_RANGE_MINUTES` variable: public 50 per 60, registered 100 per 60, paid 3000 per 1440, private 6000 per 1440 | process environment |

Total 40 new tests in 7 files; each file passes alone and `npm run lint` in `read-function` exits 0.

**Break-and-restore checks.** Each behavior was broken in the code under test, the test file was run, the code was restored from a copy, and `git status --short` showed no diff in the code under test. Restored runs passed.

| Test file | Break | Result |
|-----------|-------|--------|
| `github-api-auth-header` | the `Authorization` line removed at every call site (6 lines) | 9 failed, 3 passed |
| | `Bearer` changed to `token` at every call site | 9 failed, 3 passed |
| | the `Authorization` header removed only in `getReadme` | 1 failed, 11 passed |
| | restored | 12 passed |
| `s3-templates-list-brown-out` | the `errors.push(...)` of the namespace listing catch removed (error swallowed) | 4 failed, 1 passed |
| | `partialData` forced to `false` | 4 failed, 1 passed |
| | `sourceType: 's3'` of that entry changed to `'github'` | 3 failed, 2 passed |
| | restored | 5 passed |
| `s3-templates-list-namespaces` | only the first namespace listed | 3 failed, 1 passed |
| | `deduplicateTemplates` skipped | 1 failed, 3 passed |
| | namespace not passed to `parseTemplateMetadata` | 2 failed, 2 passed |
| | restored | 4 passed |
| `github-api-list-multi-source` | brown-out `errors.push` removed in `listRepositories` | 3 failed, 5 passed |
| | `deduplicateRepositories` skipped | 1 failed, 7 passed |
| | the `!customProperty` exclusion disabled | 2 failed, 6 passed |
| | restored | 8 passed |
| `s3-starters-sidecar-name` | the sidecar `name` allowed to override the ZIP name | 2 failed, 1 passed |
| | the mismatch warning disabled | 2 failed, 1 passed |
| | restored | 3 passed |
| `rate-limiter-request-flow` | cache hit does not decrement | 3 failed, 4 passed |
| | `error: 'Too Many Requests'` changed | 1 failed, 6 passed |
| | the `Rate limit exceeded` warning removed | 1 failed, 6 passed |
| | every client hashed with one identity | 1 failed, 6 passed |
| | restored | 7 passed |
| `settings-rate-limit-defaults` | public default `'50'` changed to `'100'` | 1 failed |
| | restored | 1 passed |

#### Findings from the map (not asserted by any test)

- `S3Templates.list` skips a bucket without an `errors` entry when namespace discovery fails: `getIndexedNamespaces` catches the S3 error, logs it, and returns `[]`, so the bucket is silently empty and `partialData` stays `false`. The skipped U2 test expected `partialData: true` for a failing bucket; the code reports a failure only when a namespace's template listing fails. `s3-templates-dao.test.js` "should support brown-out when bucket fails" asserts the empty case as it is. The new tests assert the reachable error branch (the listing). The outer `catch` of `list` and the "Bucket access not allowed" entry are unreachable today: `checkBucketAccess` always returns `true` and `getIndexedNamespaces` swallows its errors. The last one is the subject of `0-0-8-check-bucket-access-tag`.
- With the current async API, a configured limit of 0 lets the first request of a window through (`createInDynamo` stores `remaining = -1` and returns `allowed: true`). 0 is not a documented value. The skipped test asserted the retired synchronous API.
- Not implemented in the code, so dropped: `result.rateLimit` on GitHub responses, an array `repositoryType` filter, and exclusion of starters without sidecar metadata (an active test asserts the opposite).

#### Handoff

`.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md` has a new section "Handoff from 0-0-8-prune-tests-and-ensure-automation: skipped tests for `atlantis-mcp:IndexPriority`" (19 lines appended, no existing text changed). It lists the four 15.6.2 cases with their tag sets and expected results, the 15.2.5 case, and the fact that `getIndexedNamespaces` does not read the tag. The five `Allow` cases (the whole `describe('15.6.1 …')`) were already named in that `ISSUE.md` as tests to update and are recorded in the map below.

#### Map

| Suite | Test (full title) | Un-skipped | Disposition | Evidence |
|-------|-------------------|------------|-------------|----------|
| multi-source-integration | 15.2.1 Multiple S3 Bucket Aggregation should aggregate templates from multiple S3 buckets | failed | covered | `unit/models/s3-templates-dao.test.js` "should list templates from multiple buckets with priority ordering"; `unit/models/s3-templates-list-namespaces.test.js` "aggregates the templates of all namespaces across all buckets and tags each one" |
| multi-source-integration | 15.2.1 Multiple S3 Bucket Aggregation should handle partial failures with brown-out support | failed | new real test | `unit/models/s3-templates-list-brown-out.test.js` "returns the templates of the buckets that answer and reports the failing bucket" (U2, OD6) |
| multi-source-integration | 15.2.2 Multiple GitHub Org Aggregation should aggregate repositories from multiple GitHub orgs | passed | new real test | test asserts only a test-local object, no product code runs. Real test: `unit/models/github-api-list-multi-source.test.js` "aggregates repositories from several users and organizations in priority order" |
| multi-source-integration | 15.2.2 Multiple GitHub Org Aggregation should handle GitHub org failures with brown-out support | passed | new real test | test asserts only a test-local filter. Real test: `unit/models/github-api-list-multi-source.test.js` "returns the other organizations and reports the one that failed" |
| multi-source-integration | 15.2.3 Bucket Priority Ordering should search buckets in priority order | failed | covered | `unit/models/s3-templates-dao.test.js` "should list templates from multiple buckets with priority ordering" (first bucket wins, result order); `unit/models/s3-templates-list-namespaces.test.js` "lists the template prefix of every namespace a bucket has" asserts the listing order bucket-1, bucket-2 |
| multi-source-integration | 15.2.3 Bucket Priority Ordering should use template from highest priority bucket when duplicates exist | failed | covered | `unit/models/s3-templates-dao.test.js` "should list templates from multiple buckets with priority ordering"; `unit/models/s3-templates-list-namespaces.test.js` "keeps the first bucket template for a repeated category and name and reports the failing namespace" |
| multi-source-integration | 15.2.4 GitHub User/Org Priority Ordering should search GitHub orgs in priority order | passed | new real test | test asserts only a test-local array. Real test: `unit/models/github-api-list-multi-source.test.js` "aggregates repositories from several users and organizations in priority order" |
| multi-source-integration | 15.2.4 GitHub User/Org Priority Ordering should use repository from highest priority org when duplicates exist | passed | new real test | test asserts only a test-local loop. Real test: `unit/models/github-api-list-multi-source.test.js` "keeps the repository from the higher priority organization when names repeat" |
| multi-source-integration | 15.2.5 Namespace Discovery Across Buckets should discover namespaces from IndexPriority tag in each bucket | failed | handed off | `0-0-8-check-bucket-access-tag` (OD6, U3): `atlantis-mcp:IndexPriority` tag is not read by `getIndexedNamespaces`; cases are listed in that spec's ISSUE.md |
| multi-source-integration | 15.2.5 Namespace Discovery Across Buckets should aggregate templates from all namespaces across all buckets | failed | new real test | `unit/models/s3-templates-list-namespaces.test.js` "aggregates the templates of all namespaces across all buckets and tags each one" |
| multi-source-integration | 15.2.6 Template Deduplication Across Buckets should deduplicate templates with same name from multiple buckets | failed | covered | `unit/models/s3-templates-dao.test.js` "should list templates from multiple buckets with priority ordering"; `unit/models/s3-templates-dao.test.js` "should deduplicate templates by category and name" |
| multi-source-integration | 15.2.6 Template Deduplication Across Buckets should keep templates with different names from multiple buckets | failed | covered | `unit/models/s3-templates-dao.test.js` "should list templates from multiple buckets with priority ordering" (template-vpc kept from bucket2); `unit/models/s3-templates-list-namespaces.test.js` "keeps a template with the same name in a different category from another bucket" |
| multi-source-integration | 15.2.6 Template Deduplication Across Buckets should deduplicate based on category and name combination | failed | covered | `unit/models/s3-templates-dao.test.js` "should deduplicate templates by category and name"; `unit/models/s3-templates-list-namespaces.test.js` "keeps a template with the same name in a different category from another bucket" |
| multi-source-integration | Integration: End-to-End Multi-Source Scenarios should handle complex multi-source scenario with all features | failed | new real test | `unit/models/s3-templates-list-namespaces.test.js` "keeps the first bucket template for a repeated category and name and reports the failing namespace" |
| caching-integration | 15.3.1 Test cache hit scenario should return cached data when cache hit occurs | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.1 Test cache hit scenario should use in-memory cache for subsequent requests | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.2 Test cache miss scenario should fetch data and cache it when cache miss occurs | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.2 Test cache miss scenario should handle fetch errors gracefully | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.3 Test cache expiration should refetch data when cache entry is expired | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.3 Test cache expiration should respect custom TTL values | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.4 Test cache key generation should generate unique cache keys for different connections | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.4 Test cache key generation should generate same cache key for identical connections | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.4 Test cache key generation should include host array in cache key | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.5 Test downstream caching (indexed patterns) should support conditional headers for downstream caching | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.5 Test downstream caching (indexed patterns) should handle 304 Not Modified responses | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.5 Test downstream caching (indexed patterns) should support cache-control headers | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| caching-integration | 15.3.5 Test downstream caching (indexed patterns) should generate etag for responses without one | failed | dropped | calls only `CacheableDataAccess.getData` of `@63klabs/cache-data` with mocked DynamoDB and S3 clients (imports at `caching-integration.test.js:10-13`); no code of this repository runs. The package has its own tests. This repository's use of `getData` is asserted by `unit/lambda/cache-scenarios.test.js` |
| s3-integration | 15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag) should allow access when atlantis-mcp:Allow=true tag is present | passed | handed off | `0-0-8-check-bucket-access-tag`: the `atlantis-mcp:Allow` tag check (`checkBucketAccess` is a stub that returns `true`); listed in that spec's ISSUE.md as a test to update |
| s3-integration | 15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag) should deny access when atlantis-mcp:Allow tag is missing | failed | handed off | `0-0-8-check-bucket-access-tag`: the `atlantis-mcp:Allow` tag check (`checkBucketAccess` is a stub that returns `true`); listed in that spec's ISSUE.md as a test to update |
| s3-integration | 15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag) should deny access when atlantis-mcp:Allow=false | failed | handed off | `0-0-8-check-bucket-access-tag`: the `atlantis-mcp:Allow` tag check (`checkBucketAccess` is a stub that returns `true`); listed in that spec's ISSUE.md as a test to update |
| s3-integration | 15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag) should handle bucket tagging errors gracefully | failed | handed off | `0-0-8-check-bucket-access-tag`: the `atlantis-mcp:Allow` tag check (`checkBucketAccess` is a stub that returns `true`); listed in that spec's ISSUE.md as a test to update |
| s3-integration | 15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag) should skip buckets without Allow tag in list operations | failed | handed off | `0-0-8-check-bucket-access-tag`: the `atlantis-mcp:Allow` tag check (`checkBucketAccess` is a stub that returns `true`); listed in that spec's ISSUE.md as a test to update |
| s3-integration | 15.6.2 Test namespace indexing (atlantis-mcp:IndexPriority tag) should index namespaces listed in IndexPriority tag | failed | handed off | `0-0-8-check-bucket-access-tag` (OD6, U3): `atlantis-mcp:IndexPriority` tag is not read by `getIndexedNamespaces`; cases are listed in that spec's ISSUE.md |
| s3-integration | 15.6.2 Test namespace indexing (atlantis-mcp:IndexPriority tag) should return empty array when IndexPriority tag is missing | passed | handed off | `0-0-8-check-bucket-access-tag` (OD6, U3): `atlantis-mcp:IndexPriority` tag is not read by `getIndexedNamespaces`; cases are listed in that spec's ISSUE.md |
| s3-integration | 15.6.2 Test namespace indexing (atlantis-mcp:IndexPriority tag) should handle single namespace in IndexPriority | failed | handed off | `0-0-8-check-bucket-access-tag` (OD6, U3): `atlantis-mcp:IndexPriority` tag is not read by `getIndexedNamespaces`; cases are listed in that spec's ISSUE.md |
| s3-integration | 15.6.2 Test namespace indexing (atlantis-mcp:IndexPriority tag) should respect namespace priority order | failed | handed off | `0-0-8-check-bucket-access-tag` (OD6, U3): `atlantis-mcp:IndexPriority` tag is not read by `getIndexedNamespaces`; cases are listed in that spec's ISSUE.md |
| s3-integration | 15.6.3 Test template version retrieval (Human_Readable_Version) should retrieve template by Human_Readable_Version | failed | covered | `unit/models/s3-templates-or-condition.test.js` "should work with only version parameter (no versionId)" |
| s3-integration | 15.6.3 Test template version retrieval (Human_Readable_Version) should skip templates that do not match requested version | passed | covered | `unit/models/s3-templates-or-condition.test.js` "should return null when neither version nor versionId matches"; `unit/models/s3-templates-dao.test.js` "filterByVersion should filter correctly" |
| s3-integration | 15.6.4 Test template version retrieval (S3_VersionId) should retrieve template by S3_VersionId | failed | covered | `unit/models/s3-templates-or-condition.test.js` "should work with only versionId parameter (no version)" |
| s3-integration | 15.6.4 Test template version retrieval (S3_VersionId) should list all versions using ListObjectVersions | failed | covered | `integration/s3-modules-nested.test.js` "should return version history for a nested module template" (versionId, version, isLatest, order) |
| s3-integration | 15.6.5 Test OR condition for version and versionId should return template when version matches (versionId does not) | failed | covered | `unit/models/s3-templates-or-condition.test.js` "should return template when version matches (both version and versionId provided)" |
| s3-integration | 15.6.5 Test OR condition for version and versionId should return template when versionId matches (version does not) | failed | covered | `unit/models/s3-templates-or-condition.test.js` "should return template when versionId matches (both version and versionId provided)" |
| s3-integration | 15.6.5 Test OR condition for version and versionId should return template when both version and versionId match | failed | covered | `unit/models/s3-templates-or-condition.test.js` "should return template when version matches (both version and versionId provided)"; `unit/models/s3-templates-or-condition.test.js` "should return template when versionId matches (both version and versionId provided)" (either criterion returns the template) |
| s3-integration | 15.6.5 Test OR condition for version and versionId should return null when neither version nor versionId match | passed | covered | `unit/models/s3-templates-or-condition.test.js` "should return null when neither version nor versionId matches" |
| s3-integration | 15.6.6 Test sidecar metadata retrieval should retrieve sidecar metadata for app starter | failed | covered | `unit/models/s3-starters-dao.test.js` "get() with sidecar metadata flows categorized structure through" |
| s3-integration | 15.6.6 Test sidecar metadata retrieval should include all metadata fields from sidecar | failed | covered | `unit/models/s3-starters-dao.test.js` "should parse valid categorized JSON with all fields"; `unit/models/s3-starters-sidecar-name.test.js` "list() uses the ZIP name, keeps the sidecar fields, and warns when the sidecar name differs" |
| s3-integration | 15.6.6 Test sidecar metadata retrieval should verify ZIP file name matches GitHub repository name | failed | new real test | `unit/models/s3-starters-sidecar-name.test.js` "get() uses the ZIP name, keeps the sidecar fields, and warns when the sidecar name differs"; `unit/models/s3-starters-sidecar-name.test.js` "list() uses the ZIP name, keeps the sidecar fields, and warns when the sidecar name differs" |
| s3-integration | 15.6.7 Test starter exclusion when sidecar metadata missing should skip starter when sidecar metadata file is missing | passed | dropped | asserts that a starter without sidecar metadata is excluded; the code lists it with a fallback object (`hasSidecarMetadata: false`) and `get()` returns it, as asserted by `unit/models/s3-starters-dao.test.js` "list() fallback object uses categorized structure and camelCase when no sidecar metadata" and `unit/models/s3-starters-dao.test.js` "get() fallback object uses categorized structure and camelCase when no sidecar metadata". The behavior the test asserts does not exist (the two that passed un-skipped passed because nothing was mocked, so the DAO returned an empty result) |
| s3-integration | 15.6.7 Test starter exclusion when sidecar metadata missing should log warning when starter is skipped due to missing metadata | failed | dropped | asserts that a starter without sidecar metadata is excluded; the code lists it with a fallback object (`hasSidecarMetadata: false`) and `get()` returns it, as asserted by `unit/models/s3-starters-dao.test.js` "list() fallback object uses categorized structure and camelCase when no sidecar metadata" and `unit/models/s3-starters-dao.test.js` "get() fallback object uses categorized structure and camelCase when no sidecar metadata". The behavior the test asserts does not exist (the two that passed un-skipped passed because nothing was mocked, so the DAO returned an empty result) |
| s3-integration | 15.6.7 Test starter exclusion when sidecar metadata missing should include starters with valid metadata and skip those without | failed | dropped | asserts that a starter without sidecar metadata is excluded; the code lists it with a fallback object (`hasSidecarMetadata: false`) and `get()` returns it, as asserted by `unit/models/s3-starters-dao.test.js` "list() fallback object uses categorized structure and camelCase when no sidecar metadata" and `unit/models/s3-starters-dao.test.js` "get() fallback object uses categorized structure and camelCase when no sidecar metadata". The behavior the test asserts does not exist (the two that passed un-skipped passed because nothing was mocked, so the DAO returned an empty result) |
| s3-integration | 15.6.7 Test starter exclusion when sidecar metadata missing should return null when getting starter without sidecar metadata | passed | dropped | asserts that a starter without sidecar metadata is excluded; the code lists it with a fallback object (`hasSidecarMetadata: false`) and `get()` returns it, as asserted by `unit/models/s3-starters-dao.test.js` "list() fallback object uses categorized structure and camelCase when no sidecar metadata" and `unit/models/s3-starters-dao.test.js` "get() fallback object uses categorized structure and camelCase when no sidecar metadata". The behavior the test asserts does not exist (the two that passed un-skipped passed because nothing was mocked, so the DAO returned an empty result) |
| github-integration | 15.5.1 GitHub API Authentication should authenticate with GitHub using token from SSM | failed | new real test | `unit/models/github-api-auth-header.test.js` "listRepositories sends the Bearer token on the repository list and the custom property requests" and the five tests for the other functions (U1, OD6) |
| github-integration | 15.5.1 GitHub API Authentication should handle authentication failure | failed | new real test | `unit/models/github-api-auth-header.test.js` "listRepositories reports a 401 response as a partial result for that user or organization" |
| github-integration | 15.5.2 GitHub Custom Property Retrieval should retrieve custom properties for repositories | failed | covered | `unit/models/github-api-dao.test.js` "should list repositories from organization" (`atlantis_repository_type` from the properties API). The skipped test reads `customProperties.atlantis_repository_type`, a shape the DAO does not return |
| github-integration | 15.5.2 GitHub Custom Property Retrieval should handle custom property API errors gracefully | failed | new real test | `unit/models/github-api-list-multi-source.test.js` "keeps the other repositories when one repository custom property request fails" |
| github-integration | 15.5.3 GitHub Rate Limit Handling should respect rate limit headers | failed | dropped | asserts `result.rateLimit`; `models/github-api.js` returns no `rateLimit` field (`grep rateLimit` finds nothing), so the behavior does not exist. The rate limit handling the DAO has (a 403 with `X-RateLimit-Remaining: 0` becomes an error) is covered by `unit/models/github-api-dao.test.js` "should throw error when rate limit exceeded" and `unit/models/github-api-list-multi-source.test.js` "reports a 403 with no rate limit left as a rate limit error for that organization" |
| github-integration | 15.5.3 GitHub Rate Limit Handling should handle rate limit exceeded (429) | failed | new real test | `unit/models/github-api-list-multi-source.test.js` "reports a 429 response as an error for that organization" (the `result.rateLimit` part of the skipped test does not exist in the code) |
| github-integration | 15.5.3 GitHub Rate Limit Handling should return cached data when rate limited | failed | new real test | `unit/models/github-api-list-multi-source.test.js` "reports a 429 response as an error for that organization" (errors and `partialData: true`; caching is the cache-data layer's) |
| github-integration | 15.5.4 Repository Filtering by Custom Property should filter repositories by atlantis_repository_type | failed | covered | `unit/models/github-api-dao.test.js` "should filter repositories by custom property" |
| github-integration | 15.5.4 Repository Filtering by Custom Property should support multiple repository type filters | failed | dropped | passes `repositoryType` as an array; `listRepositories` compares one string (`customProperty !== repositoryType`), so a multi-type filter is not implemented. Not implemented behavior, not a regression |
| github-integration | 15.5.5 Repository Exclusion When Custom Property Missing should exclude repositories without atlantis_repository_type | failed | covered | `unit/models/github-api-dao.test.js` "should skip repositories without custom property" |
| github-integration | 15.5.5 Repository Exclusion When Custom Property Missing should log warning when repository is excluded | failed | new real test | `unit/models/github-api-list-multi-source.test.js` "excludes a repository with no custom property value and logs a warning that names it" |
| github-integration | 15.5.5 Repository Exclusion When Custom Property Missing should handle custom property API returning 404 | failed | covered | `unit/models/github-api-dao.test.js` "should return null if custom property not set" (404); `unit/models/github-api-list-multi-source.test.js` "excludes a repository whose custom properties request returns 404" |
| github-integration | 15.5.5 Repository Exclusion When Custom Property Missing should exclude repositories with null or undefined custom property value | failed | covered | `unit/models/github-api-dao.test.js` "should return null if atlantis_repository-type not in properties" (absent); `unit/models/github-api-list-multi-source.test.js` "excludes a repository with no custom property value and logs a warning that names it" (null) |
| github-integration | Integration: Multi-User GitHub API should aggregate repositories from multiple users/orgs | failed | new real test | `unit/models/github-api-list-multi-source.test.js` "aggregates repositories from several users and organizations in priority order" |
| github-integration | Integration: Multi-User GitHub API should continue with other users when one fails (brown-out) | failed | covered | `unit/models/github-api-dao.test.js` "should support brown-out when user/org fails"; `unit/models/github-api-list-multi-source.test.js` "returns the other organizations and reports the one that failed" |
| rate-limiting-integration | 15.4.1 Rate Limit Enforcement should allow requests within rate limit | failed | covered | `unit/lambda/read-handler.test.js` "should include rate limit headers via addHeader"; `unit/utils/rate-limiter.test.js` "X-RateLimit-Limit equals limitPerWindow (Requirement 9.1)" |
| rate-limiting-integration | 15.4.1 Rate Limit Enforcement should track rate limits per IP address | failed | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts each client address separately" |
| rate-limiting-integration | 15.4.1 Rate Limit Enforcement should return 429 when rate limit exceeded | passed | covered | `unit/lambda/read-handler.test.js` "should return 429 when rate limit exceeded"; `unit/utils/rate-limiter-request-flow.test.js` "refuses the request after the last allowed one and adds Retry-After" |
| rate-limiting-integration | 15.4.1 Rate Limit Enforcement should apply rate limit globally across all resources | failed | covered | the limiter takes only the client identity and tier (`checkRateLimit(event, limits, authInfo)`), no resource or path; `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| rate-limiting-integration | 15.4.2 Rate Limit Headers should include X-RateLimit-Limit header | failed | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Limit equals limitPerWindow (Requirement 9.1)" |
| rate-limiting-integration | 15.4.2 Rate Limit Headers should include X-RateLimit-Remaining header | passed | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Remaining is a non-negative integer (Requirement 9.2)" |
| rate-limiting-integration | 15.4.2 Rate Limit Headers should include X-RateLimit-Reset header | passed | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Reset is a valid future Unix timestamp (Requirement 9.3)" |
| rate-limiting-integration | 15.4.2 Rate Limit Headers should decrement X-RateLimit-Remaining on each request | failed | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| rate-limiting-integration | 15.4.2 Rate Limit Headers should include rate limit headers in error responses | failed | covered | `unit/lambda/read-handler.test.js` "should include rate limit headers via addHeader"; `index.js:180-183` adds the headers to the Response before `Routes.process`, so routed error responses carry them |
| rate-limiting-integration | 15.4.3 Rate Limit Reset should reset request counts every hour | passed | new real test | `unit/utils/rate-limiter-request-flow.test.js` "starts a full count in the next window"; `unit/utils/rate-limiter.test.js` "window transition returns fresh state (Requirement 7.1)" |
| rate-limiting-integration | 15.4.3 Rate Limit Reset should maintain same reset time across requests in same window | passed | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| rate-limiting-integration | 15.4.3 Rate Limit Reset should restore full rate limit after reset | passed | new real test | `unit/utils/rate-limiter-request-flow.test.js` "starts a full count in the next window" |
| rate-limiting-integration | 15.4.4 429 Response Format should return HTTP 429 status code when rate limit exceeded | passed | new real test | test asserts a literal defined in the test, no product code runs (integration) or uses the retired synchronous API (unit). Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type" |
| rate-limiting-integration | 15.4.4 429 Response Format should include Retry-After header in 429 response | passed | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type"; `unit/utils/rate-limiter-property.test.js` "for any exhausted client, checkRateLimit returns allowed: false and createRateLimitResponse produces 429 with positive Retry-After" |
| rate-limiting-integration | 15.4.4 429 Response Format should include error message in 429 response body | passed | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a JSON body with the error, a message that names the wait, the retry time, and the reset time" |
| rate-limiting-integration | 15.4.4 429 Response Format should include rate limit headers in 429 response | passed | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type" |
| rate-limiting-integration | 15.4.4 429 Response Format should return JSON content type in 429 response | passed | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type" |
| rate-limiting-integration | 15.4.4 429 Response Format should log rate limit violations to CloudWatch | passed | new real test | test asserts a literal log entry defined in the test. Real test: `unit/utils/rate-limiter-request-flow.test.js` "logs a warning for a refused request" |
| rate-limiting-integration | Rate Limiting Configuration should respect PUBLIC_RATE_LIMIT environment variable | failed | covered | `unit/utils/settings-property.test.js` "public rate limit env vars override defaults" (the variable is now `MCP_PUBLIC_RATE_LIMIT`) |
| rate-limiting-integration | Rate Limiting Configuration should use default rate limit of 100 if not configured | failed | new real test | `unit/utils/settings-rate-limit-defaults.test.js` "gives each tier its documented limit and window when no variable is set" (the default is 50 for the public tier, not 100) |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Enforcement should allow requests within rate limit | suite error | covered | `unit/lambda/read-handler.test.js` "should include rate limit headers via addHeader"; `unit/utils/rate-limiter.test.js` "X-RateLimit-Limit equals limitPerWindow (Requirement 9.1)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Enforcement should block requests exceeding rate limit | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "refuses the request after the last allowed one and adds Retry-After" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Enforcement should track rate limits per IP address | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts each client address separately" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Enforcement should handle missing sourceIp gracefully | suite error | covered | `unit/utils/rate-limiter.test.js` "is refused with the rate-limit headers and Retry-After" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Enforcement should respect configurable rate limit | suite error | covered | `unit/utils/settings-property.test.js` "public rate limit env vars override defaults"; `property/tier-rate-limiting.property.test.js` "all responses include X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset with valid numeric values" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Headers should include X-RateLimit-Limit header | suite error | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Limit equals limitPerWindow (Requirement 9.1)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Headers should include X-RateLimit-Remaining header | suite error | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Remaining is a non-negative integer (Requirement 9.2)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Headers should include X-RateLimit-Reset header | suite error | covered | `unit/utils/rate-limiter.test.js` "X-RateLimit-Reset is a valid future Unix timestamp (Requirement 9.3)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Headers should decrement X-RateLimit-Remaining on each request | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Headers should set X-RateLimit-Remaining to 0 when limit exceeded | suite error | covered | `property/tier-rate-limiting.property.test.js` "429 responses include Retry-After header when rate limit exceeded" (asserts Remaining `0`); `unit/utils/rate-limiter-request-flow.test.js` "refuses the request after the last allowed one and adds Retry-After" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Reset should reset rate limit after time window | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "starts a full count in the next window"; `unit/utils/rate-limiter.test.js` "window transition returns fresh state (Requirement 7.1)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Reset should calculate correct reset time | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "starts a full count in the next window"; `unit/utils/rate-limiter.test.js` "window transition returns fresh state (Requirement 7.1)" |
| unit/lambda/rate-limiting | Rate Limiting Rate Limit Reset should maintain same reset time within window | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| unit/lambda/rate-limiting | Rate Limiting 429 Response Format should create proper 429 response when limit exceeded | suite error | new real test | test asserts a literal defined in the test, no product code runs (integration) or uses the retired synchronous API (unit). Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type" |
| unit/lambda/rate-limiting | Rate Limiting 429 Response Format should include Retry-After header in 429 response | suite error | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type"; `unit/utils/rate-limiter-property.test.js` "for any exhausted client, checkRateLimit returns allowed: false and createRateLimitResponse produces 429 with positive Retry-After" |
| unit/lambda/rate-limiting | Rate Limiting 429 Response Format should include rate limit headers in 429 response | suite error | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a 429 with the rate limit headers, Retry-After, and a JSON content type" |
| unit/lambda/rate-limiting | Rate Limiting 429 Response Format should include error message in 429 response body | suite error | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a JSON body with the error, a message that names the wait, the retry time, and the reset time" |
| unit/lambda/rate-limiting | Rate Limiting 429 Response Format should include retry information in 429 response body | suite error | new real test | Real test: `unit/utils/rate-limiter-request-flow.test.js` "builds a JSON body with the error, a message that names the wait, the retry time, and the reset time" |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle rate limit of 0 (block all requests) | suite error | dropped | asserts the retired synchronous API `checkRateLimit(event, 0)`. Observation: with the current async API a configured limit of 0 lets the first request of a window through (`createInDynamo` stores `remaining = -1` and returns `allowed: true`); 0 is not a documented configuration, and no test asserts either way |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle very high rate limits | suite error | covered | `unit/utils/rate-limiter-property.test.js` "for any valid config and event, headers are valid numbers, Limit equals limitPerWindow, Remaining >= 0, Reset > now" (limits up to 10000) |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle rapid successive requests | suite error | new real test | `unit/utils/rate-limiter-request-flow.test.js` "counts X-RateLimit-Remaining down by one on each request and keeps one reset time" |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle concurrent requests from same IP | suite error | covered | `unit/utils/rate-limiter-property.test.js` "when remaining is 0, atomic update fails and returns allowed: false" (the DynamoDB condition is what makes concurrent requests safe) |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle IPv6 addresses | suite error | covered | `unit/utils/client-address.test.js` "returns the same /64 for the upper-case, zero-padded, expanded spelling" and the other `toBucketKey` IPv6 tests |
| unit/lambda/rate-limiting | Rate Limiting Edge Cases should handle malformed IP addresses | suite error | covered | `unit/utils/client-address.test.js` "returns null for a non-address string" and the other `toBucketKey` null tests; `unit/utils/rate-limiter.test.js` "is refused with the rate-limit headers and Retry-After" |
| unit/lambda/rate-limiting | Rate Limiting Performance should check rate limit quickly | suite error | dropped | wall-clock timing assertion on the retired synchronous API; same kind of test as the Phase 1 timing test (Requirement 2.2). No product behavior is checked |
| unit/lambda/rate-limiting | Rate Limiting Performance should handle many different IPs efficiently | suite error | dropped | wall-clock timing assertion on the retired synchronous API; same kind of test as the Phase 1 timing test (Requirement 2.2). No product behavior is checked |

Phase 1 timing test, deleted in the Gate commit `9c30423`:

| Suite | Test (full title) | Un-skipped | Disposition | Evidence |
|-------|-------------------|------------|-------------|----------|
| read-function `tests/unit/lambda/cache-scenarios.test.js` | Cache Performance should be faster on cache hit than cache miss | not skipped | dropped | measures the mock's own 100 ms delay with `Date.now()`; checks no product behavior. The sibling test "should handle concurrent requests efficiently" stays |

#### Local result after the deletion (task 8.6)

`read-function` (Jest binary, `NODE_ENV=test`, `timeout 900s`): `Test Suites: 201 passed, 201 total`, `Tests: 2397 passed, 2397 total`, no skipped test, `Snapshots: 1 passed`. `npm run lint` exits 0. This is the package's new Local baseline. Check of the count: 194 passed suites after the six deletions, plus 7 new suites; 2354 + 3 un-skipped + 40 new tests = 2397. No Jest process was left.

Local gate before C1 (Lambda part of R2 with the all-scope critical audit; every lint, test run, production audit, and critical audit exited 0; no Jest process left; the gate changed no tracked file). This is the Local baseline after C1:

| Package | Suites | Tests |
|---------|--------|-------|
| auth-function | 45 passed of 45 | 559 passed of 559 |
| cleanup-function | 2 passed of 2 | 18 passed of 18 |
| doc-indexer | 36 passed of 36 | 561 passed of 561 |
| read-function | 201 passed of 201 | 2397 passed of 2397 |
| s3-vectors-provisioner | 2 passed of 2 | 36 passed of 36 |
| layers/doc-ai-common | 12 passed of 12 | 247 passed of 247 |
| layers/search-common | 3 passed of 3 | 40 passed of 40 |
| layers/tier-common | 2 passed of 2 | 169 passed of 169 |

### Discovery probe, rename check, lint listing for postdeploy-scripts, mutation checks

#### Discovery probe (C2, task 9.2)

C2 changed `testMatch` to `['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs']` in the 8 Lambda `jest.config.js` files and `test` to `node --experimental-vm-modules ./node_modules/jest/bin/jest.js` in the 8 `package.json` files (`--passWithNoTests` kept in `s3-vectors-provisioner` and the three layers). Each file changed by one line; no lockfile and no `*.test.js` file changed.

Per-package counts after C2 equal the C1 counts, with 0 failed, and every lint, production audit, and all-scope critical audit exits 0:

| Package | Suites | Tests |
|---------|--------|-------|
| auth-function | 45 passed of 45 | 559 passed of 559 |
| cleanup-function | 2 passed of 2 | 18 passed of 18 |
| doc-indexer | 36 passed of 36 | 561 passed of 561 |
| read-function | 201 passed of 201 | 2397 passed of 2397 |
| s3-vectors-provisioner | 2 passed of 2 | 36 passed of 36 |
| layers/doc-ai-common | 12 passed of 12 | 247 passed of 247 |
| layers/search-common | 3 passed of 3 | 40 passed of 40 |
| layers/tier-common | 2 passed of 2 | 169 passed of 169 |

Probe: `layers/tier-common/tests/unit/esm-discovery-probe.jest.mjs` (one passing test importing `describe`, `it`, `expect` from `@jest/globals`) was created, `npm test` reported `Test Suites: 3 passed, 3 total` and `Tests: 170 passed, 170 total` (169 plus one) with `PASS tests/unit/esm-discovery-probe.jest.mjs`, then the file was deleted. After the deletion the package reports `Test Suites: 2 passed, 2 total` and `Tests: 169 passed`, and `git status --short` shows no probe file.

#### Rename check (C3, task 10)

`git mv application-infrastructure/tests/kiro-skills application-infrastructure/tests/repo-checks` (the ignored `node_modules` moved with the directory and was then replaced). `package.json` is as in Design 3.4: name `repo-checks`, `test` through the Jest binary with `--experimental-vm-modules`, `lint` `eslint . --max-warnings 0` (the ESLint config arrives in C4), exact pins `jest` and `@jest/globals` 30.5.2 (the version `tests/postdeploy-verify` pins today), `eslint` 10.14.0 (resolved by the Lambda lockfiles today), `fast-check` 3.23.2, `js-yaml` 4.3.2, and the `minimatch` override. `jest.config.js` has `testMatch` `['**/*.test.js', '**/*.jest.mjs']`. The header comment at `skill-format-conformance.property.test.js:33` names `application-infrastructure/tests/repo-checks/`.

Lockfile: `npm install --include=dev` once, then `rm -rf node_modules && npm ci --include=dev --ignore-scripts`, both exit 0. `package-lock.json` names the package `repo-checks` (`:2`, `:8`) and resolves `jest` 30.5.2, `@jest/globals` 30.5.2, `eslint` 10.14.0, `fast-check` 3.23.2, `js-yaml` 4.3.2, `minimatch` 11.0.12. `NODE_ENV=test npm test`: `Test Suites: 1 passed`, `Tests: 4 passed`.

References left for C8 (they are Revive files, Requirement 1.6): `.kiro/skills/prepare-release/SKILL.md:37`, `docs/developer/release-process.md:43` and `:144`. `git grep -n "kiro-skills" -- . ':!.kiro/specs'` lists only those three lines now.

#### Lint of `src/static` and `tests/repo-checks` (C4, task 11)

`src/static/eslint.config.js` (ESM) follows Design 3.6: the Lambda rule set, browser globals for `public/**/*.js` (`sourceType: 'script'`), `no-var` off for `public/js/**`, Jest globals for `tests/**/*.mjs` and `jest.setup.js`. `lint` is `eslint . --max-warnings 0`; `eslint` keeps its caret range (`^10.0.2`) and the lockfile is unchanged. `tests/repo-checks/eslint.config.js` (`module.exports`) is the Lambda config with the test block's `files` set to `['**/*.test.js', '**/*.jest.mjs', '**/helpers/**/*.mjs', '**/unit/**/*.mjs', '**/property/**/*.mjs']`.

First run in `src/static`: 21 errors and 2 warnings in 7 test files, none in `public/`. `eslint --fix` corrected 11 (`no-var` three, `curly` five, one `quotes`, two unused `eslint-disable no-new-func` directives); the rest were fixed by hand: unused names prefixed with `_` (`_code`, `_password`, `_callbacks` in the one callback at `forgot-password-form.jest.mjs:460` that never reads them, `_cognitoConstructorCalls`, `_buildForgotPasswordMock`, `_failureCount`, `_locationHrefValues`, `_getAuthCallbacks`, `_invalidPassword`), unused imports removed (`basename` in `tests/helpers/load-page.mjs`, `setupCognitoMock` in `register-reregistration-tests.jest.mjs`), and `catch (e)` became `catch`. The assertion-keyword diff from Design 3.6 prints `none`. `public/js/password-validator.js` and all other `public/` files show no diff. Both packages: `npm run lint` exits 0; `src/static` tests `Test Suites: 15 passed`, `Tests: 311 passed` (unchanged); `tests/repo-checks` `Tests: 4 passed`.

A first attempt renamed all three `mockImplementation((code, password, callbacks)` callbacks in `forgot-password-form.jest.mjs`; two of them read the parameters and 2 tests failed. That was caught by the test run and corrected before the commit; only the callback at `:460` is renamed.

Deviation from Design 3.6 (see Deviations): it names the unused `basename` import as the only change to `load-page.mjs`. With `--max-warnings 0` the file also needed one quote-style fix and the removal of two `// eslint-disable-next-line no-new-func` directives, which ESLint 10 reports as unused (warnings). No logic changed.

#### Login test uses the real page (C5, task 12)

`src/static/tests/login-unverified-tests.jest.mjs` now loads `public/login/index.html` with `loadPage`, installs the Cognito mock with `setupCognitoMock` before `executePageScripts` runs the page's scripts, and observes the redirect through jsdom's `Not implemented: navigation` report (Design 3.12). It keeps its `describe` titles and the 12 `it` titles, restores timers, spies, and `window.AmazonCognitoIdentity` in `afterEach`, and adds one test that `#login-btn` is enabled after the page scripts run. The page was not edited.

| # | Behavior (test title) | Result on the real page |
|---|-----------------------|-------------------------|
| 1 | should disable email input when UserNotConfirmedException is received | same as the old copy, passes |
| 2 | should disable password input when UserNotConfirmedException is received | same, passes |
| 3 | should disable login button when UserNotConfirmedException is received | same, passes |
| 4 | should call resendConfirmationCode when UserNotConfirmedException is received | same, passes (now asserts exactly one call) |
| 5 | should show info message when resend succeeds | same text and `alert-info` and `visible`, passes |
| 6 | should redirect after 2 seconds when resend succeeds | no navigation at 1999 ms, one at 2000 ms, passes |
| 7 | should encode email with encodeURIComponent in redirect URL | `/register/?verify=user%2Bspecial%40test.com`, passes |
| 8 | should include the correct email in the verify query parameter | `/register/?verify=another%40example.org`, passes |
| 9 | should re-enable email input when resend fails | same, passes |
| 10 | should re-enable password input when resend fails | same, passes |
| 11 | should re-enable login button with "Log In" text when resend fails | same, passes |
| 12 | should show error message when resend fails | same message and `visible`, passes |
| 13 (new) | enables the login button once the page scripts have run | passes |

No difference between the real page and the old copy in any of the 12 behaviors. Run alone: `Tests: 13 passed, 13 total`. The `src/static` package: `Test Suites: 15 passed`, `Tests: 312 passed` (311 plus the new test); `npm run lint` exits 0.

Check that the suite follows the page: the redirect delay `2000` in `public/login/index.html` changed to `3000` made 3 tests fail (redirect after 2 seconds, and the two `verify` URL tests); the resend failure message shortened made 1 test fail; the page was restored with a file copy and `git status --short` shows no change to `public/`.

#### Lint of the verifier, `postdeploy-scripts`, and `tests/postdeploy` (C6, task 14)

- `tests/postdeploy-verify`: `eslint.config.js` (ESM) as Design 3.6, `eslint` 10.14.0 exact, and `lint` = `cd ../.. && eslint --config tests/postdeploy-verify/eslint.config.js --max-warnings 0 tests/postdeploy-verify postdeploy-scripts`. First run: 110 errors (72 in `checks-tests.jest.mjs`, 20 in `verify-deployment.js`, the rest in 8 other files). `--fix` corrected 96 (`brace-style`, `curly`, indentation); 14 were fixed by hand: unused `catch (error)` bindings became `catch {` (11 in `verify-deployment.js`, one in `apply-settings.js`, and `catch (ignored)`), and `const { allow, ...withoutAllow }` in `helpers/fake-mcp-server.mjs` became `const { allow: _allow, ...withoutAllow }`. `git diff -w` of `postdeploy-scripts` shows only braces added to one-line `if` bodies, a multi-line arrow body, and the optional catch binding; no string, output line, or published file changed.
- Listing command of Design 3.6 (from `application-infrastructure`): `apply-settings.js`, `docs-nav-helpers.js`, `resolve-and-render-spec.js`, `settings-loader.js`, and `verify-deployment.js` each show `errors 0 warnings 0` and no `IGNORED`.
- `tests/postdeploy`: `eslint.config.js` (ESM; the Lambda Group A text with the test block's `files` extended as in Design 3.6), `eslint` 10.14.0 exact, `lint` = `eslint . --max-warnings 0`. First run: 8 errors in 7 files; `--fix` corrected 4 (two `curly`, one blank line, one indentation: the `describe('01-export-api-spec.sh environment variable checks'` line in `error-handling-tests.jest.mjs` moved two spaces in, as the enclosing block requires); by hand: three unused `test` imports removed and one unused `loc` binding in `resolve-and-render-spec-tests.jest.mjs` removed. The comment next to a `return` stays on its line. Revive's suites, helpers, and Jest config were not otherwise changed.
- Lockfiles: `npm install --include=dev` once in each package (additions only: +707 and +714 lines, no existing version changed), then `rm -rf node_modules && npm ci --include=dev --ignore-scripts` exit 0 in both.
- Results: both `npm run lint` exit 0. Verifier `Test Suites: 16 passed`, `Tests: 953 passed` (unchanged, as in revive's record); `tests/postdeploy` `Test Suites: 24 passed`, `Tests: 138 passed` (unchanged), which run scripts `01` to `04` against stubs and so show the script fixes change no output. The assertion-keyword diff of Design 3.6 prints only the `describe(` line whose indentation changed, as a whitespace change that keeps the call; for the verifier package it prints nothing.

#### Build and PostDeploy gates, Dependabot, Guard test (C7, task 15)

**Buildspec edits.** `buildspec.yml` `pre_build` now runs, in order: `ls -l -a`; the Python unit tests entry; the repo-checks entry (`echo`, `cd`, `npm ci --include=dev --ignore-scripts`, `npm run lint`, `NODE_ENV=test npm test`, the critical audit, the high warn audit, `rm -rf node_modules`, `cd "$CODEBUILD_SRC_DIR"`); `write_release_version.py`; the Function loop; the Layer loop; then the SSM calls (OD3). Both loops gained the two all-scope audit lines after `NODE_ENV=test npm test || exit 1` (`|| exit 1` on the critical one, `|| echo "WARN…` on the high one). `git diff --numstat` for the file: 38 added, 0 removed. `buildspec-postdeploy.yml`: the static, verifier, and revive blocks are rewritten as in Design 3.7 (the static block's `npm audit fix --force --omit=dev` and `npm audit --omit=dev --audit-level=high` are unchanged); the block order, the `build` phase, and the last `pre_build` command (`cd "$CODEBUILD_SRC_DIR"`) are unchanged; each edited block, revive's included, has the Marker comment. All three files parse as YAML.

**Design correction found while testing (see Deviations).** A single-line list item `- npm audit --include=dev --audit-level=high || echo "WARN: npm audit …"` parses as a one-key YAML mapping, because the plain scalar contains `: `. CodeBuild would not read it as a command. The four single-line WARN items (one in `buildspec.yml`, three in `buildspec-postdeploy.yml`) are therefore single-quoted: `- 'npm audit … || echo "WARN: npm audit (all scopes) …"'`. The multi-line loop entries are block scalars and need no quoting. Both buildspecs now parse with every `pre_build` command a string, and Guard rule G5 fails on a non-string command entry.

**Buildspec tests.** `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` has the constants and the `installAfter` helper; the two install and test-order tests find each install as the first install after its own block's `cd`; the verifier's order is install, lint, tests; the last command is `cd "$CODEBUILD_SRC_DIR"`; the cross-guard checks the seven-command sequence of Requirement 11.4 from its exact `cd`, after the verifier's tests and last in `pre_build`. `tests/postdeploy/unit/buildspec-structure-tests.jest.mjs` has the same seven-command block and the verifier's `cd`+3 position. Both `Validates:` lines name Requirements 11.7 and 11.8. Results: verifier file `Tests: 17 passed`, revive suite `Tests: 14 passed`, both lint clean.

**Dependabot.** `.github/dependabot.yml` is the file of Design 3.9: a weekly `github-actions` block for `/` and one weekly `npm` block with the 12 directories and `group-by: dependency-name`; no `pip` block. One-off schema check (not committed), from `tests/postdeploy-verify` with its `ajv` and `js-yaml`: the schema `https://json.schemastore.org/dependabot-2.0.json` (draft-07, 52583 bytes; the URL answers 301 to `www.schemastore.org`, followed with `curl -L`, one download) accepted the file: `version 2 valid true []`. A negative control with `interval: "bogus"` was invalid. SchemaStore is community-maintained, not GitHub's.

Nothing on GitHub changes when `dev` or `test` is pushed. Whether GitHub accepts the file, whether the weekly version-update jobs run and succeed, and how many pull requests they open can be checked only after the owner pushes `main` to GitHub. The read-only check for after that push: `gh api repos/63Klabs/atlantis-mcp/actions/runs`, looking at event `dynamic` runs named `npm_and_yarn in …` and the new GitHub Actions job (an owner check, or a later agent check when the owner asks).

**Guard test.** `tests/repo-checks/helpers/pipeline-guard-rules.mjs` (rules G1 to G9 as pure functions) and `tests/repo-checks/pipeline-guard.jest.mjs` (header with `Validates:`, `SKIP_CALL`, `MANUAL_TESTS` with the one doc-ai smoke entry, the `rule fixtures` block of 26 tests, and the `repository` block with the floors: 12 package directories, both buildspecs with a non-empty `pre_build`, a test file in every package). It reads files only (`readFileSync`, `readdirSync`, `existsSync`), parses YAML with the pinned `js-yaml`, and resolves the root by relative path. The package now reports `Test Suites: 2 passed`, `Tests: 33 passed` (4 skill-format, 29 guard); `npm run lint` exits 0. The real files pass every rule, with `MANUAL_TESTS` holding exactly `doc-ai-smoke.jest.js`.

**Mutation checks** (each on a copy of the file restored afterwards from the copy, because `buildspec.yml`, `buildspec-postdeploy.yml`, and `dependabot.yml` carry this commit's uncommitted edits, so `git restore` would have discarded them; after each, the file was byte-identical to the working copy):

| Mutation | Result |
|----------|--------|
| `|| exit 1` removed from the Function loop's test line | Guard: 1 failed, `G5 Gating suffixes: a gating line in a multi-line entry must end with || exit 1: NODE_ENV=test npm test` |
| the same for the Layer loop | Guard: 1 failed, the same `G5` line |
| `application-infrastructure/tests/scratch/a.test.js` added (then deleted) | Guard: 1 failed, `G3 … test file is outside every package` |
| the `tests/repo-checks` line removed from `dependabot.yml` | Guard: 1 failed, `G1 … /application-infrastructure/tests/repo-checks has a package.json but is not in the npm directories list` |
| the verifier install changed to `npm ci --include=dev` | Guard: 1 failed (`G8`); verifier buildspec test: 1 failed ("installs the static site and the Verifier with npm ci --ignore-scripts, each after its own cd") |
| the repo-checks entry moved after the Layer loop | Guard: 1 failed (`G2 … must run the Python unit tests, then the repo-checks block, then write_release_version.py, then the Function loop, then the Layer loop`) |
| revive's block deleted from `buildspec-postdeploy.yml` | Guard: 1 failed (`G2 … has no exact line cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"`); verifier cross-guard: 1 failed; revive's `buildspec-structure` suite: 4 failed |

**Local all-scope audit** (`npm audit --include=dev --audit-level=critical`): exit 0 in all 12 packages (the eight Lambda packages in the gate runs of C1 and C2, the four others now); `--audit-level=high` also exits 0 in the four others, so no `WARN` line is expected from them.

#### Skill, documentation, and rename references (C8, task 16)

- `.kiro/skills/prepare-release/SKILL.md`: `:37` now names `application-infrastructure/tests/repo-checks`; the report-only CDN paragraph is at the end of step 2; step 6 adds "the CDN check report" to the summary. The frontmatter and the step 4 allow-list are unchanged; the skill-format test passes (`Tests: 4 passed`; the package reports `Tests: 33 passed` with the guard test).
- Dry run of the CDN commands in a test shell (read-only): `REDOC_PINNED=2.5.4` (`npm view redoc version`: `3.3.0`); `COGNITO_PINNED=6.3.22`, one version on all four references (`npm view amazon-cognito-identity-js dist-tags`: `stable-5` `6.3.22`, `latest` `10.0.2`, plus a `v5-post-publish` and an `unstable` tag); `gh` is authenticated, and both `gh api -X GET /advisories` calls exit 0 and list no advisory for `redoc@2.5.4` or `amazon-cognito-identity-js@6.3.22`.
- `docs/developer/testing.md` rewritten per Design 3.13 (overview; per-package table with stage, install flags, lint, and audit lines, plus the Python tests; run commands with the Jest binary; how the pipeline gates; audit policy with the `overrides` route; writing tests; the guard test rules G1 to G9 and how to add a package or a manual test; the doc-ai smoke test as a manual check; debugging). None of the strings of Requirement 17.2 occurs in it (`grep -i` for `src/.nvmrc`, `test:unit`, `test:integration`, `test:performance`, `lambda/read/tests`, and `four Lambda` prints nothing). One correction to the old page: it told readers to set `FC_SEED`; only `tests/postdeploy` reads it, so the page now shows the `seed` and `path` options of `fc.assert`.
- Other files (Design 3.13 table): `docs/developer/release-process.md` (the review sentence, the two items of "What `prepare-release` does", the override table row, the "Build tests" gate row, and a new section "npm audit in the pipeline" before "Dev-tool overrides"), `docs/developer/documentation-semantic-search.md` (`testMatch` wording and the "When to run" sentence), `DEPLOYMENT.md` (the same sentence), `ARCHITECTURE.md` (the PostDeploy paragraph and Build Pipeline step 2), `docs/developer/code-style.md` (the lint scope and the Build gate paragraph), `CONTRIBUTING.md` (file pattern, "Running Tests" without a repository-wide `npm test`, naming conventions), `docs/developer/README.md` (the description of `testing.md`), and this spec's `ISSUE.md` (four sibling link targets, `0-0-7-revive-postdeploy-tests` to `0-0-8-revive-postdeploy-tests`; no other text).
- `git grep -n "tests/kiro-skills" -- . ':!.kiro/specs'` prints nothing: the three references (`SKILL.md`, `release-process.md:43` and `:144`) are fixed, and `CHANGELOG.md` has none.
- Markdown check of every edited file: one H1, no skipped heading level, a language on every fence, relative links resolve. Two findings that were already there and sit in edited files were fixed so the check passes: 18 fences without a language in `ARCHITECTURE.md` (they are ASCII diagrams, now `text`), and a link in `release-process.md` to `.kiro/steering/changelog-convention.md`, which does not exist (it now points to `changelog-convention-application.md`).
- `grep -rn -i -E "kiro-skills|testing.md|npm audit|npm test|lint" docs/admin-ops docs/end-user`: only the generic sidecar CI examples in `docs/admin-ops/deployment/sidecar-metadata-codebuild.md` and `sidecar-metadata-github-actions.md` (examples for other repositories' builds) and a hook file name in `agent-asset-layout.md`. Nothing this change makes untrue, so no `docs/admin-ops` or `docs/end-user` file was edited.

#### Mutation checks (other)

Recorded above under "Mutation checks" (C7).

### Dependabot local validation

Recorded under "Build and PostDeploy gates, Dependabot, Guard test (C7, task 15)" above: the file passed the SchemaStore `dependabot-2.0.json` schema once with `ajv` (`valid true`, and a negative control failed), SchemaStore is community-maintained and not GitHub's, and the Guard test (G1, G7) is the committed check. Nothing on GitHub changes when `dev` or `test` is pushed. Whether GitHub accepts the file, whether the weekly jobs run and succeed, and how many pull requests they open can be checked only after the owner pushes `main` to GitHub. The read-only check for after that push is `gh api repos/63Klabs/atlantis-mcp/actions/runs`, looking at event `dynamic` runs named `npm_and_yarn in …` and the GitHub Actions job (an owner check, or a later agent check when the owner asks).

### Documentation check (docs/admin-ops, docs/end-user)

Recorded under "Skill, documentation, and rename references (C8, task 16)" above: the search found only generic sidecar CI examples for other repositories and a hook file name; no `docs/admin-ops` or `docs/end-user` file was edited.

### Phase 3 push

Commits (Spec prefix omitted). No Sync merge commit was made: `origin/dev` stayed at `b58027b` (revive's dev-only record commit) from the Sync at task 8.1 through the push, so every Sync was a no-op.

| Commit | SHA | Subject |
|--------|-----|---------|
| C1 | `a735b41` | phase 3 C1, prune dead tests and map the skipped suites |
| C2 | `90f228c` | phase 3 C2, Lambda packages discover *.jest.mjs |
| C3 | `fd84886` | phase 3 C3, rename tests/kiro-skills to tests/repo-checks with exact pins |
| C4 | `1f780b2` | phase 3 C4, lint src/static and tests/repo-checks |
| C5 | `ee4d46a` | phase 3 C5, login test loads the real page |
| C6 | `37f92ff` | phase 3 C6, lint the verifier, postdeploy-scripts, and tests/postdeploy |
| C7 | `2be6dd6` | phase 3 C7, Build and PostDeploy gates, Dependabot for all packages, pipeline guard test |
| C8 | `dfada9b` | phase 3 C8, prepare-release CDN check and testing documentation |

**Local baseline (task 17.1, R2 on all 12 packages plus the Python tests).** Every lint, test run, production audit, and all-scope critical audit exited 0. `npm ci --include=dev --ignore-scripts` exited 0 in the four non-Lambda packages. No Jest process ran before or after, and `git status --short` showed only the owner's `TODO.md`.

| Package | Suites | Tests |
|---------|--------|-------|
| auth-function | 45 passed of 45 | 559 passed of 559 |
| cleanup-function | 2 passed of 2 | 18 passed of 18 |
| doc-indexer | 36 passed of 36 | 561 passed of 561 |
| read-function | 201 passed of 201 | 2397 passed of 2397 |
| s3-vectors-provisioner | 2 passed of 2 | 36 passed of 36 |
| layers/doc-ai-common | 12 passed of 12 | 247 passed of 247 |
| layers/search-common | 3 passed of 3 | 40 passed of 40 |
| layers/tier-common | 2 passed of 2 | 169 passed of 169 |
| src/static | 15 passed of 15 | 312 passed of 312 |
| tests/postdeploy-verify | 16 passed of 16 | 953 passed of 953 |
| tests/postdeploy | 24 passed of 24 | 138 passed of 138 |
| tests/repo-checks | 2 passed of 2 | 33 passed of 33 |

Python: `Ran 127 tests`, `OK`.

**Push (task 17.2).** Revive was still finished (record on `origin/dev`; `c4d7a21` on `origin/test`; execution `d5c57a0a-b81d-4b28-995e-a4d504d9fb3d` `Succeeded`). Idle check: the newest execution was `Succeeded`. Ride-along check: `git log --oneline origin/test..dev` listed C1 to C8 and `b58027b` (revive's dev-only record commit, allowed) and nothing else. `origin/test` was an ancestor of `dev`. Pushed `dfada9b` to `origin/dev` at 2026-12-11T20:24:05Z and to `origin/test` (`git merge --ff-only`) at 2026-12-11T20:24:07Z. Neither push was rejected.

**Execution `055cf23f-1373-4f41-822b-00ce2dfe994d`, `Succeeded`, start 20:24:17Z, end 20:33:14Z, 8 min 57 s.** Actions, all `Succeeded`: Source `ApplicationSource`; Build `PackageExport`; Deploy `GenerateChangeSet` and `ExecuteChangeSet`; PostDeploy `PackageExport`. This was the first run of the Phase 3 tree: no Fix push was needed.

**Build** (CodeBuild build UUID `29b788d9-9e8f-41bd-83dc-b8e2701a2fd7`; `PRE_BUILD` `SUCCEEDED` in 235 s, `BUILD` `SUCCEEDED`), matched lines in order, masked:

```text
Running command PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'
Ran 127 tests in 0.588s
OK
--- Testing Repository Checks ---
> eslint . --max-warnings 0
Test Suites: 2 passed, 2 total
Tests:       33 passed, 33 total
Running command npm audit --include=dev --audit-level=critical
Running command npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
Processing function: application-infrastructure/src/lambda/auth-function/
```

All of these came before the first `Processing function:` line (OD3). Each package then showed `> eslint . --max-warnings 0`, its `Test Suites:` and `Tests:` lines below, and `found 0 vulnerabilities` three times (the `npm install --omit=dev`, the `npm audit fix --force --omit=dev`, and the production audit). The all-scope audits print `17 moderate severity vulnerabilities`, below the `high` level, so they neither gate nor warn.

| Package | `Test Suites:` | `Tests:` |
|---------|----------------|----------|
| auth-function | 45 passed, 45 total | 559 passed, 559 total |
| cleanup-function | 2 passed, 2 total | 18 passed, 18 total |
| doc-indexer | 36 passed, 36 total | 561 passed, 561 total |
| read-function | 201 passed, 201 total | 2397 passed, 2397 total |
| s3-vectors-provisioner | 2 passed, 2 total | 36 passed, 36 total |
| layers/doc-ai-common | 12 passed, 12 total | 247 passed, 247 total |
| layers/search-common | 3 passed, 3 total | 40 passed, 40 total |
| layers/tier-common | 2 passed, 2 total | 169 passed, 169 total |

Every count equals the Local baseline, with no `failed`. The critical all-scope audit and the production audit passed in every package (a failing one would have stopped `PRE_BUILD` through `|| exit 1`). `WARN: npm audit` lines: none. The `echo` lines in the log are the command text only; no log message starts with `WARN: npm audit`.

**PostDeploy** (CodeBuild build UUID `b5a8804a-a8e5-403b-86de-64dc07f03d28`; `PRE_BUILD` `SUCCEEDED` in 35 s, `BUILD` `SUCCEEDED` in 12 s), in order: `--- Building and Testing Static Site ---`, `> eslint . --max-warnings 0`, `Test Suites: 15 passed, 15 total`, `Tests: 312 passed, 312 total`, `found 0 vulnerabilities` (twice: the audit fix and the production audit), the all-scope audits; `--- Testing Post-Deploy Verifier ---`, `> cd ../.. && eslint --config tests/postdeploy-verify/eslint.config.js --max-warnings 0 tests/postdeploy-verify postdeploy-scripts`, `Test Suites: 16 passed, 16 total`, `Tests: 953 passed, 953 total`, the all-scope audits; `--- Testing Post-Deploy Scripts ---`, `> eslint . --max-warnings 0`, `Test Suites: 24 passed, 24 total`, `Tests: 138 passed, 138 total`, the all-scope audits. Then `[04-consolidate-and-deploy] INFO: Deployment complete. 22 file(s) synced to s3://${S3_STATIC_HOST_BUCKET}/<stage>/public/`, `[05-verify-deployment] INFO: Core: 38 passed, 0 failed, 0 skipped. Advisory: 5 passed, 0 warned, 5 skipped`, and `[05-verify-deployment] INFO: Outcome: passed`. No `WARN: npm audit` message in PostDeploy either.

**Stage health** (one unkeyed `server/discover` POST to `${MCP_ENDPOINT}`): `http=200`, `supportedVersions: ['2024-11-05', '2025-11-25', '2026-07-28']`.

**Fix pushes: none. Cap used: 0 of 3.**

## Owner checks

These are not executed by an agent (Requirement 21.4). None blocks completion of this plan (Requirement 21.6).

- [x] Promote `test` to `beta` to `main`, and push `main` to GitHub. (done by the owner, 2026-12-11; `main` also pushed to GitHub)
- [x] Confirm Dependabot accepts `.github/dependabot.yml` and its jobs succeed, after `main` is on GitHub: `gh api repos/63Klabs/atlantis-mcp/actions/runs`, event `dynamic`, runs named `npm_and_yarn in …`, and the GitHub Actions job; note how many pull requests they open. An agent may run this read-only check when the owner asks. (done by the owner, 2026-12-11: the jobs ran and opened 5 pull requests, mostly package updates, deferred)
- [x] Run the doc-ai smoke test when its trigger applies (a change to `doc-ai-common`'s embedding or vector-store code, or to its `@aws-sdk/client-s3vectors` version), against a deployed test stack with the operator variables in `DEPLOYMENT.md`: from the layer directory, `DOC_AI_SMOKE_TEST=1 npx jest --runInBand --testMatch "**/smoke/**/*.jest.js"`. (run 2026-12-11 against the test stack with the documented command: `Test Suites: 1 passed`, `Tests: 3 passed`; the trigger had not strictly applied, the owner asked for the run)
- [ ] Push on the agent's behalf if the sandbox refused `git push`. Not needed: both phases were pushed.
- [ ] Decide how to proceed if Phase 1 push 1 came back green. Not needed: push 1 was red as expected.
- [ ] Decide whether to wait or release the order if revive was not finished. Not needed: revive was finished.
- [x] Update the `TODO.md` lines for this spec and revive. Suggested wording: "0-0-8-prune-tests-and-ensure-automation: done on `test` (Build gates tests and audits, repo checks and guard test, lint and Dependabot for all 12 packages); owner checks pending: promote to `main`, confirm Dependabot on GitHub". The "fold into" wording for revive no longer applies: revive is finished and this spec built on it. (done by the owner, 2026-12-11)
- [x] Review the 22 "dropped" rows of the Coverage map (tests of a dependency's behavior, retired APIs, behavior the code does not have). Three are product questions: GitHub results carry no `rateLimit` field, `repositoryType` accepts one string and not a list, and a limit of 0 lets the first request through. (done by the owner, 2026-12-11; recommendations in the hand-off reply, not yet filed as issues)
- [ ] Date the v0.0.8 release in `CHANGELOG.md` when releasing.

## Separate issues for the owner to create

- L16: enable `no-undef` in the 8 Lambda ESLint configs and replace the `fail(...)` calls.
- L17: `npm audit fix --force` after the tests, and `npm install` instead of `npm ci` in the Function loop.
- From the Coverage map: `S3Templates.list` reports no error when namespace discovery fails (the bucket is silently empty). `0-0-8-check-bucket-access-tag` now lists the `IndexPriority` cases.

## Deviations

- The secrets scan reported `skipped, empty: NETWORK_STACK_NAME` on every run: `NETWORK_STACK_NAME` is set to an empty value in `.env`, so nothing was scanned for it. Every other variable on the list was scanned and matched nothing. No `.env` value was recorded.
- This spec's `PLAN.md`, `requirements.md`, `design.md`, and `tasks.md` were untracked at the start. `tasks.md` says when to commit them (task 6.2, the Phase 1 Record commit), so they went in that commit and no other commit touched them. The Record commit does not touch `application-infrastructure/buildspec.yml`.
- Helper functions for the AWS shell (R0, R1) were kept in a script outside the repository, under `/tmp`, so each tool call could load them. The script holds no `.env` value.
- Task 8.3 and Design 3.1 give the `process.exit(0)` block of `read-function/tests/index.test.js` as `:3-6`. In the file at the start commit the `if (tools.nodeVerMajor < 22) {` block is `:4-7` (`:3` is the `Testing Against Node version` log line, which stays). It was deleted by its text.
- Task 8.1's Sync ran before any Phase 3 commit exists and, with revive finished, brought in revive's 6 commits by fast-forward. The Sync in task 13.2 will then have nothing to merge unless `origin/dev` has moved again.
- The run stopped at task 8.4 under the stop rule (three failing skipped tests with no real-code coverage: U1, U2, U3). The owner answered with OD6 (recorded in requirements.md); the run resumed at 8.4. Task 8.2 and 8.3's edits were kept as they were. Requirement 6, Design 3.2 and 3.15, Deviations row 3, and tasks 8.4 to 8.7 were updated to match OD6.
- The `process.exit(0)` block line numbers in Requirement 5.5, Design 3.1, and task 8.3 now read `:4-7` (the earlier deviation above is fixed in the spec files; the edit to `index.test.js` itself was already correct).
- New tests created in task 8.4 are `*.test.js`, not `*.jest.mjs`: the Lambda packages discover only `*.test.js` until task 9, and the design is silent on the name before it (the Probe file of Requirement 4.1 follows the same rule).
- Task 11.1: Design 3.6 names the unused `basename` import as the only change to `tests/helpers/load-page.mjs`. The file also needed one single-quote fix and the removal of two unused `eslint-disable no-new-func` directives to pass `--max-warnings 0`. No assertion or logic changed.
- Task 15.1 and 15.2: Design 3.5 and 3.7 write the single-line WARN items as plain YAML scalars. They parse as mappings (the `: ` in `"WARN: npm audit …"`), so the four single-line items are single-quoted. The command text is unchanged. Guard rule G5 now also fails on a non-string command entry.
- Task 15.7: the mutation checks restore files from a copy, not with `git restore`, because the three files carry the uncommitted C7 edits.
- Task 8.4 edited one file outside this spec's directory, as OD6 allows: the handoff note in `.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md` (appended section, no existing text changed).
- The Allow tests (5) are handed off by naming them in the Coverage map, as the design says; that spec's `ISSUE.md` already lists the skipped file as a test to update. The `IndexPriority` cases are listed in the note, which the owner asked for (OD6).
- [x] Create the separate issues L16 and L17: GitHub issues #19 (`no-undef` in the Lambda ESLint configs and the `fail(...)` calls) and #20 (`npm audit fix --force` after the tests and `npm install` in the Function loop), created 2026-12-11 with the `enhancement` label and without `approved for development`. The `no-undef` count was re-measured at 65 problems in 8 packages (PLAN.md said 66).

## Follow-up after the owner review (2026-12-11)

Made at the owner's request after the coverage map review. Not part of the pushed Phase 3 run; uncommitted when written.

- **Hollow active tests deleted.** `read-function/tests/unit/lambda/namespace-discovery.test.js` (3 tests, all `expect(true).toBe(true)`), `multi-bucket-handling.test.js` (10 tests), and `brown-out-support.test.js` (18 tests). Of those 31 tests, 29 set a mock's return value and asserted it back. The two that ran real service code were handled this way:
  - "No valid S3 buckets" in `TemplatesService.list` is already covered by `tests/unit/services/templates-service.test.js` ("should throw error if no valid buckets specified").
  - Partial-data pass-through had no active test. Two tests were added to `templates-service.test.js`: a DAO result with `errors` and `partialData: true` comes back unchanged and is wrapped with `ApiRequest.error`, and a result without errors is wrapped with `ApiRequest.success`. Break-and-restore: wrapping errors as success failed the test, and dropping `errors` from the body failed the test; `services/templates.js` was restored and is identical to `HEAD`.
- **Result.** `read-function` after the three hollow tests: 198 suites, 2368 tests, all passing (2397 before, minus 31 deleted, plus 2 added). Lint clean. `tests/repo-checks`: 2 suites, 33 tests passing.
- **Issue filed:** #21, a failing S3 namespace discovery is silent (`getIndexedNamespaces` catches and returns `[]` in three copies).
- **Stale skills test deleted (owner decision, same day).** `read-function/tests/property/skill-format-conformance.property.test.js` resolved `SKILLS_DIR` to `application-infrastructure/.kiro/skills`, which does not exist (the skills are in the repository root `.kiro/skills`), so it passed through its "no skills defined yet" branch. With the path corrected it failed 3 of 7 tests, because it used a 512-character description limit and the real descriptions are 344 to 663 characters. `tests/repo-checks/skill-format-conformance.property.test.js` tests the same property with the correct path and the published 1024-character limit and passes, so the `read-function` copy was deleted. `read-function` is now 197 suites and 2361 tests, all passing (2368 minus the 7 deleted).
