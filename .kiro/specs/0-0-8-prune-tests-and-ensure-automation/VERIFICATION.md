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

## Deviations

- The secrets scan reported `skipped, empty: NETWORK_STACK_NAME` on every run: `NETWORK_STACK_NAME` is set to an empty value in `.env`, so nothing was scanned for it. Every other variable on the list was scanned and matched nothing. No `.env` value was recorded.
- This spec's `PLAN.md`, `requirements.md`, `design.md`, and `tasks.md` were untracked at the start. `tasks.md` says when to commit them (task 6.2, the Phase 1 Record commit), so they went in that commit and no other commit touched them. The Record commit does not touch `application-infrastructure/buildspec.yml`.
- Helper functions for the AWS shell (R0, R1) were kept in a script outside the repository, under `/tmp`, so each tool call could load them. The script holds no `.env` value.
