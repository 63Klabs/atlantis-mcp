# Prune dead tests and make sure the rest run and are audited

> **Status**: Locked on 2026-12-10. Ready for requirements.md. Q1 to Q18 are answered and locked (Section 9, L4 to L23)
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `6714bc0` on 2026-12-10. The issue's inventory was taken at `3658616` (2026-11-01). Since then `0-0-8-lint-indent-and-code-style` (`c5fb404` to `b79745e`) and `0-0-8-pin-auth-page-cdn-script` (`02b0b9a` to `6714bc0`) landed and changed both buildspecs' neighborhoods, test counts, and the static tests.
> **Sibling spec**: [0-0-8-revive-postdeploy-tests](../0-0-8-revive-postdeploy-tests/ISSUE.md). ISSUE.md links it as `0-0-7-revive-postdeploy-tests`; that directory does not exist.

## 1. Summary

The issue asks for three things: prune dead test files, make every remaining test run in a named pipeline stage, and put every package under Dependabot and `npm audit`. Re-measuring found a larger problem the issue does not state. In the Build stage, a failing test or a failing `npm audit` in any Lambda function or layer does not fail the build. The test stage's last three Build runs passed with `auth-function` reporting `Tests: 1 failed, 558 passed`. So "every test runs" is true in the Build loops, but nothing there gates except lint.

The work lands in two phases, with `0-0-8-revive-postdeploy-tests` between them (L4):

- **Phase 1:** fix the one test that fails only in CodeBuild, delete one timing-based read-function test that can flake, make the Build loops fail on test and production-audit failures (in `buildspec.yml`), and prove it with one red probe in CodeBuild.
- **Revive** lands next.
- **Phase 3:**
  1. Delete the dead and duplicate files, and resolve each skipped suite through a coverage map.
  2. Let Lambda packages discover `*.jest.mjs`.
  3. Rename `tests/kiro-skills` to `tests/repo-checks` and run it, plus the Python `unittest` files, in the Build stage.
  4. Lint `src/static`, `postdeploy-scripts`, `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks`.
  5. Gate every package's all-scope `npm audit` at `critical` and warn at `high`.
  6. Replace the broken Dependabot npm entry with an explicit list of the 12 package directories.
  7. Add a release-time check for the two pinned CDN scripts.
  8. Add a file-reading guard test that keeps the inventory and the gates honest, and rewrite `docs/developer/testing.md`.

Agents run the work end to end on `dev` and `test` (L1).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `read-function`: 191 test files on disk, 187 run | **Changed** | 202 on disk, 200 discovered by `jest --listTests`. The two not discovered are `tests/performance/lambda-performance.test.js` (ignored by `testPathIgnorePatterns`) and `tests/unit/utils/tool-catalog-revisions.test.jest.mjs` (does not match `**/tests/**/*.test.js`). Of the 200, 6 suites are skipped. Build log: `Test Suites: 6 skipped, 194 passed, 194 of 200 total`, `Tests: 115 skipped, 2355 passed` |
| 2 | `auth-function` 41, `cleanup` 2, `doc-indexer` 36, `s3-vectors-provisioner` 2, `doc-ai-common` 12, `search-common` 3 | **Changed** | Measured now: auth 45, cleanup 2, doc-indexer 36, s3-vectors-provisioner 2, doc-ai-common 13 on disk and 12 discovered (the smoke file is excluded), search-common 3. All packages now have `node_modules` locally, so these are `--listTests` counts |
| 3 | The inventory lists every package | **Not confirmed** | `src/lambda/layers/tier-common` (2 test files, 169 tests) is missing from the table. It runs in the layer loop, `buildspec.yml:105-131` |
| 4 | Every package in the Build loops is "run" | **Partially confirmed** | They run, but only lint gates. `NODE_ENV=test npm test` (`buildspec.yml:83`, `:117`) and `npm audit --omit=dev --audit-level=high` (`:98`, `:128`) sit in the middle of one multi-line command entry, and CodeBuild judges an entry only by its last command (`cd "$CODEBUILD_SRC_DIR"`). Runtime evidence: Build stream `838e70be-…` for execution `3e74b8c9-…` (source `02b0b9a`) shows `auth-function` `Tests: 1 failed, 558 passed, 559 total` and the build `Succeeded`. The lint spec saw the same failure in two earlier builds (`0-0-8-lint-indent-and-code-style/VERIFICATION.md:152-156`). `npm run lint || exit 1` (`:81`, `:115`) is the only line that stops the loop |
| 5 | `src/static`: 13 test files | **Changed** | 15. The pin spec added `external-scripts-pinned.jest.mjs` and `auth-pages-sdk-gate.jest.mjs` |
| 6 | `tests/postdeploy-verify`: 12 files, run in PostDeploy `pre_build`, not audited | **Confirmed**, count changed | 16 files (`buildspec-postdeploy.yml:63-68`). No `npm audit` and no lint for it |
| 7 | `tests/kiro-skills`: run by nothing | **Partially confirmed** | No buildspec runs it. The `prepare-release` skill runs it at release time (`.kiro/skills/prepare-release/SKILL.md:36`, `docs/developer/release-process.md:43`). It passes today: 1 suite, 4 tests |
| 8 | `tests/unit/models`: 1 file outside any package, dependencies installed nowhere | **Confirmed**, and it is a stale duplicate | `tests/unit/models/s3-templates-or-condition.test.js` is an older copy of `src/lambda/read-function/tests/unit/models/s3-templates-or-condition.test.js`. Both have 5 tests with the same titles. The read-function copy runs. Last changed in `c5b2966` (2026-07-22, the multi-resource move) |
| 9 | Python: 1 test file, no buildspec runs `pytest`, no `requirements*.txt` | **Changed** | 3 files (`test_write_release_version.py`, `test_refresh_mcp_schemas.py`, `test_detect_release_transition.py`), 127 tests, stdlib `unittest`, no `pytest`. `python3 -m unittest` passes in 0.6 s. The `prepare-release` skill runs all three (`SKILL.md:37`). The GitHub release gate runs two of them (`.github/workflows/release-gate.yml`, "Unit tests for the release scripts"). The Build stage runs none. No `requirements*.txt` exists anywhere |
| 10 | `tool-catalog-revisions.test.jest.mjs` is never discovered; check if it duplicates the `.test.js` beside it | **Confirmed**, and it is broken | Run directly with `--experimental-vm-modules`, all 15 tests fail: it calls `hasRegistryEntry`, which `config/tool-metadata.js` does not export (it exports `generateTitles`, `:485`). The `.test.js` twin covers the same requirements (13.1 to 13.4) with 18 tests and runs. Both came from `ab0d61d` |
| 11 | `lambda-performance.test.js` is excluded by `testPathIgnorePatterns` in every Lambda config | **Confirmed** (wording) | `testPathIgnorePatterns: ['/node_modules/', '/tests/performance/']` is in 7 of 8 configs (`s3-vectors-provisioner` lacks it). Only read-function has a `tests/performance` directory. The file is also `describe.skip` (`:27`) and has timing assertions such as `:312`, which the lint spec named as a likely source of one unexplained flake (`VERIFICATION.md:75`). That attribution cannot be right: the file never runs. See Section 5 |
| 12 | `doc-ai-smoke.jest.js` is gated; record how and when it runs | **Partially confirmed** | "How" is documented in the file header, `docs/developer/documentation-semantic-search.md:130-143`, and `DEPLOYMENT.md:258-281`. "When" (which changes or which release step call for it) is not documented. It writes to AWS (upserts and deletes an S3 Vectors index version) and calls Bedrock, so read-only agents cannot run it |
| 13 | Six whole suites are `describe.skip` because they need real AWS or GitHub access | **Not confirmed** | All six use mocks (`aws-sdk-client-mock` or `jest.mock`). Their own comments give the reasons: "need AWS SDK v3 migration" (multi-source, caching, s3, github) and "Rate limiting is handled by API Gateway" (both rate-limiting suites). The second reason is stale: rate limiting runs in the Read function (`utils/rate-limiter.js`). Un-skipped in a temporary copy: multi-source 4 of 14 pass, caching 0 of 13, s3 6 of 24, github 0 of 15, rate-limiting-integration 12 of 20, `unit/lambda/rate-limiting` crashes on load (`limitPerWindow` of undefined). Each has an active counterpart: `unit/lambda/multi-bucket-handling`, `multi-github-org-handling`, `brown-out-support`, `cache-scenarios`, `unit/models/s3-templates-dao`, `s3-common`, `github-api-dao`, `unit/utils/rate-limiter` (+ property tests). Skipped since February and March 2026 (`9a473d0`, `fc5fb5a`, `c6a09cb`) |
| 14 | `it.skip` on two tests in `s3-templates-dao.test.js` (L251, L397) | **Changed** | Three: L251, L397, L423. All three pass when un-skipped (23 of 23) |
| 15 | `fix-service-mocks.js` and `fix-integration-tests.js` are one-off rewrite scripts, safe to delete | **Confirmed** | Both call `fs.writeFileSync` on test files (`:76`, `:103`). Nothing in the repository references either |
| 16 | `login-unverified-tests.jest.mjs` copies the login page's DOM and script (L28-52) instead of using `loadPage` | **Confirmed** | The DOM is at `:24-44` and the script copy starts at `:46` after the lint reindent. 12 tests. The other 11 suites that exercise pages use `tests/helpers/load-page.mjs` |
| 17 | Nine `tests/postdeploy` suites test a copy | Owned by revive | Out of scope here (Section 9, L2) |
| 18 | Dependabot has one npm entry for `/application-infrastructure/src/`, which has no `package.json`, so it proposes no npm updates anywhere | **Partially confirmed** | The entry is as described (`.github/dependabot.yml:17-20`). The weekly version-update job fails every week with `Error during file fetching; aborting: /application-infrastructure/src/package.json not found` (run on 2026-12-07, and 11-09 through 12-07 all failed). **But** Dependabot alerts and security updates do cover every lockfile, including `tests/kiro-skills` and `tests/postdeploy-verify`: 44 alerts are open, and they include those manifests, and `8907915` ("Bump the npm_and_yarn group across 11 directories") was a security update. What is missing is version updates. The recent security-update runs fail with "Security update not possible for glob … jest@30.5.2 requires glob@^13.0.6", which is the `0-0-7-dependabot-minimatch-deepmerge` territory |
| 19 | Dependabot runs on GitHub | **Confirmed**, with a consequence the issue does not state | The pipeline's source is CodeCommit (`origin`). The `github` remote carries only `main`. Dependabot reads its config from the GitHub default branch (`main`). A new `dependabot.yml` takes effect only when `main` is pushed to GitHub, which happens at release |
| 20 | The buildspecs audit only production dependencies, by design | **Confirmed** | `buildspec.yml:94-98`, `:125-128`, `buildspec-postdeploy.yml:56-59`. Seven packages have no production dependencies at all (`cleanup-function`, `search-common`, `tier-common`, `src/static`, and the three test packages), so the production audit checks nothing in the four of them that run it. Running `npm audit` with all scopes now: 17 moderate, 0 high, 0 critical in each package sampled (`tests/kiro-skills`, `tests/postdeploy-verify`, `src/static`, `read-function`) |
| 21 | Dev-only packages run in CodeBuild with pipeline credentials | **Confirmed** | Build and PostDeploy CodeBuild projects (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build` and `-PostDeploy`) run on `amazonlinux-x86_64-standard:5.0` with `NODE_ENV=production`. The Build role writes SSM parameters (`buildspec.yml:141-162`); the PostDeploy role reads the verification key and origin secret and syncs the public bucket (`05-verify-deployment.sh`). Every dev dependency (Jest, ESLint, fast-check) runs with those credentials, in all packages, not only the three test packages |
| 22 | Pinned CDN scripts are invisible to Dependabot, `npm audit`, and the update skills | **Confirmed** | `REDOC_VERSION = '2.5.4'` and `REDOC_INTEGRITY` (`postdeploy-scripts/resolve-and-render-spec.js:22-23`); `amazon-cognito-identity-js@6.3.22` on four pages. The prepare pass allow-list does not include either file (`SKILL.md` step 4), so a bump cannot ride a prepare pass |
| 23 | `src/static` has a `lint` script and no ESLint config, so `npm run lint` exits 2 | **Confirmed** | ESLint 10 reports no `eslint.config.*`. A trial with the read-function config (no browser globals): `src/static` 40 errors and 2 warnings (`no-var` 22, all in `public/js/password-validator.js`, an ES5 browser IIFE), `postdeploy-scripts` 36 errors (`no-unused-vars` 13, `no-console` 12), `tests/postdeploy-verify` 86 errors, 85 auto-fixable (`brace-style` 76) |
| 24 | `load-page.mjs:17` has an unused import | **Confirmed** | `basename` is imported and unused |
| 25 | `docs/developer/testing.md:26-32` documents scripts no package defines; `:8` says to install from `src/` | **Confirmed**, and the whole page is stale | It also cites `application-infrastructure/src/.nvmrc` (does not exist), `lambda/read/tests` paths (now `lambda/read-function`), "four Lambda functions", and `npx jest` from `src/`. The page is 389 lines |
| 26 | Open point: Python tests in Build. The release gate runs the refresh script's test on GitHub, not in CodeBuild | **Confirmed** | See claim 9 |

Not stated in the issue, found while checking:

- **CodeBuild-only test failure.** `auth-function/tests/unit/handler-event-dispatch.test.js:265` is `await handler(event, context = buildContext());`, which assigns to an undeclared `context`. It passes locally and throws `ReferenceError` in CodeBuild. Once the Build loop gates, this test fails every build until it is fixed.
- **Lambda test-file convention conflicts with the steering.** The workspace steering says new tests are `*.jest.mjs`. All 8 Lambda `jest.config.js` files match only `**/tests/**/*.test.js`, so a `*.jest.mjs` file in a Lambda package never runs (claim 10 is the result). `src/static` and `tests/postdeploy-verify` match `*.jest.mjs`. CommonJS suites run unchanged under `node --experimental-vm-modules` (checked on three read-function suites).
- **`tests/index.test.js`** in read-function calls `process.exit(0)` at load time when Node is below 22 (`:3-6`). Jest turns `process.exit` inside a test file into a suite error; the suite's own test already asserts Node ≥ 22.
- **`no-undef` is off in the Lambda ESLint configs.** Turning it on finds 66 findings across the 8 packages. Most are missing globals (`jest` in `jest.setup.js`, `fetch`, `URL`, `TextEncoder`, `structuredClone`). Two kinds matter: the `context` bug above, and 6 calls to `fail(...)` in read-function (`templates-error-handling.test.js:123,152,173,189`, `starters-service.test.js:306,331`). Jest Circus has no `fail`, so each call throws `ReferenceError`. The tests still fail when they should, because the following `catch` assertions then fail, but `fail` itself does nothing.
- **`tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs:81-110`** pins the order of PostDeploy `pre_build` commands: the verifier's `NODE_ENV=test npm test` must come right after its `npm ci --include=dev`, and the last `pre_build` command must be `cd "$CODEBUILD_SRC_DIR"`. Any lint or audit step this spec adds there must keep or update these assertions.
- **The Build artifact is `application-infrastructure/**/*`** (`buildspec.yml:193-195`). A test package installed in Build leaves its `node_modules` in the artifact unless it is removed afterwards.
- **`npm audit fix --force --omit=dev` runs after the tests** (`buildspec.yml:94`, `:125`, `buildspec-postdeploy.yml:56`). When it changes a dependency, the changed tree is deployed without being tested. The function loop also uses `npm install --include=dev` (`:79`), not `npm ci`, so tests can run against versions the lockfile does not pin.

## 3. Current state

### 3.1 Test packages, where they run, and what gates

| Package | Test files (disk / discovered) | Runs in | Tests gate the build | Lint | `npm audit` |
|---------|-------------------------------|---------|----------------------|------|-------------|
| `src/lambda/auth-function` | 45 / 45 | Build function loop | **No** | Yes, gates | `--omit=dev`, does not gate |
| `src/lambda/cleanup-function` | 2 / 2 | Build function loop | **No** | Yes, gates | `--omit=dev` (no prod deps) |
| `src/lambda/doc-indexer` | 36 / 36 | Build function loop | **No** | Yes, gates | `--omit=dev`, does not gate |
| `src/lambda/read-function` | 202 / 200, 6 skipped | Build function loop | **No** | Yes, gates | `--omit=dev`, does not gate |
| `src/lambda/s3-vectors-provisioner` | 2 / 2 | Build function loop | **No** | Yes, gates | `--omit=dev`, does not gate |
| `src/lambda/layers/doc-ai-common` | 13 / 12 (smoke excluded) | Build layer loop | **No** | Yes, gates | `--omit=dev`, does not gate |
| `src/lambda/layers/search-common` | 3 / 3 | Build layer loop | **No** | Yes, gates | `--omit=dev` (no prod deps) |
| `src/lambda/layers/tier-common` | 2 / 2 | Build layer loop | **No** | Yes, gates | `--omit=dev` (no prod deps) |
| `src/static` | 15 / 15 | PostDeploy `pre_build` | Yes | Broken (no config) | `--omit=dev` (no prod deps), gates |
| `tests/postdeploy-verify` | 16 / 16 | PostDeploy `pre_build` | Yes | None | None |
| `tests/kiro-skills` | 1 / 1 | `prepare-release` skill only | n/a | None | None |
| `tests/postdeploy` | 25 | Nothing | n/a | None | None (revive owns) |
| `tests/unit/models` | 1 (stale copy) | Nothing | n/a | n/a | n/a |
| `build-scripts/test_*.py` | 3 files, 127 tests | `prepare-release`; 2 files on the GitHub release gate | n/a | n/a | n/a (stdlib only) |

### 3.2 Pipeline layout (test stage, read-only `get-pipeline`)

Pipeline type V2, execution mode `SUPERSEDED`, stages Source, Build, Deploy, PostDeploy. Build and PostDeploy both take the **Source** artifact, so PostDeploy has the whole repository (`docs/`, `.kiro/`, `tests/`). Deploy takes the Build artifact. Both CodeBuild projects: `BUILD_GENERAL1_SMALL`, 60-minute timeout, `NODE_ENV=production`. The last three test executions took 6 to 9 minutes (Build about 4 to 6 minutes). Build logs are in `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build` and PostDeploy logs in `…-PostDeploy`.

### 3.3 Why things are the way they are

- The Build loops come from the multi-resource steering's reference pattern (`.kiro/steering/atlantis-multi-resource-src.md`), which has the same mid-block `npm test`. The lint spec added `|| exit 1` to its own line only and left the test line to this spec (`0-0-8-lint-indent-and-code-style/design.md:358`).
- Production-only audit is deliberate: dev dependencies are removed before packaging (`buildspec.yml:95-97` comment), and dev-tool advisories with no fix (`minimatch`, `deepmerge`) are handled by overrides and dismissals (`docs/developer/release-process.md:138-164`).
- `tests/kiro-skills` was built as a standalone package "mirroring the `tests/postdeploy` precedent" (its header) and was added to `prepare-release` rather than a buildspec.
- The skipped suites date from the February and March 2026 SDK v3 migration and were skipped "for quick fix" (`caching-integration.test.js:7`).

## 4. Review

### 4.1 Security

- **The test gate is a security control that is not working.** Security-relevant suites (ingress guard, origin protection, rate limiter, auth handler, schema conformance) run in the Build loops. A regression there deploys today if the suite fails. Making the loops fail closed is the most important change in this spec.
- **Dev dependencies run with pipeline credentials** in every package, in both stages (claim 21). Defenses today: lockfiles everywhere, exact pins in `tests/postdeploy-verify`, `npm ci` in layers and test packages, and Dependabot alerts on GitHub `main`. Gaps: the function loop's `npm install` can resolve versions the lockfile does not pin; no CodeBuild-side audit looks at dev scope; Dependabot alerts lag `dev` because GitHub sees only `main`. Adding ESLint to `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks` (L12, L20), and running `tests/repo-checks` (today `tests/kiro-skills`, caret ranges) in Build, adds more dev code that runs with credentials. So each dev-only test package uses exact pins, and the three test packages and `src/static` install with `npm ci --include=dev --ignore-scripts` (L18, L22). `src/static` keeps caret ranges in `package.json`; `npm ci` holds it to its lockfile.
- **PostDeploy ordering.** All package tests run in `pre_build`, before `05-verify-deployment.sh` reads the SSM key and the origin secret in `build`. The secrets are not in the environment during `pre_build`, but the CodeBuild role is, so ordering limits exposure of values, not of permissions.
- **Deleting skipped tests removes no active coverage**, but two suites assert behavior other specs are about to change: `s3-integration.test.js:36-65` asserts the `atlantis-mcp:Allow` tag check that `0-0-8-check-bucket-access-tag` will implement (its ISSUE cites those lines), and the rate-limiting suites overlap `0-0-8-rate-limit-record-shared-across-tiers`. The coverage map (L6) records these hand-offs.
- **Agent secrets handling.** `.env` holds `TEST_MCP_API_KEY`. The key must never reach a command line (`ps` shows argv), a log, a result file, or this repository. In the pin spec, Kiro's command guard refused to send the key to the endpoint (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md`, deviation 5). The loop must work without the key (Section 6.10).
- **Least privilege for agents.** The `gh` session on this machine is the owner's OAuth token, and the CodeCommit credential helper uses an AWS profile. Read-only use of `gh` and AWS is a rule the agents follow, not something the credentials enforce. Pushing to CodeCommit (`codecommit:GitPush`) is the one AWS write the user allowed.
- **Disclosure.** Nothing here is an exploitable weakness. The spec directory is published, so PLAN.md names log groups and projects through `${PREFIX}-${PROJECT_ID}-${STAGE_ID}` and contains no account ID or key.

### 4.2 Software engineering

- **Fix before gating.** The `context` bug (Section 2) must be fixed in the same commit that adds `|| exit 1` to the test line, or every build fails. The read-function flake the lint spec saw (1 in about 14 runs) becomes a build failure once gated. Its source is not `lambda-performance.test.js`, which never runs. The one active timing assertion (Section 5.2) is deleted in the gate commit (L21).
- **Explicit `|| exit 1` per gating line** keeps the existing style (lint line) and leaves `npm audit fix --force`, which exits non-zero when it cannot fix everything, non-gating. `set -e` at the top of each block would also gate `audit fix` and every `cd`, which changes behavior beyond the issue.
- **The guard test** is the only way to keep "no test file that nothing runs and nothing documents" true after this spec. It reads files only: every `package.json` outside `node_modules`, the two buildspecs, `.github/dependabot.yml`, each package's Jest `testMatch`, and a short allowlist (the doc-ai smoke file). It spawns nothing, so the test-execution steering's process rules are met trivially.
- **Test-file convention** (L5). Lambda packages discover both `*.test.js` and `*.jest.mjs` from phase 3 on. Phase 1's red probe is therefore a `*.test.js` file.
- **`login-unverified-tests.jest.mjs`** should be rewritten against `public/login/index.html` through `loadPage` and `executePageScripts`, keeping its 12 behaviors. The page is the one the pin spec edited (SDK gate, disabled buttons), so the rewrite must load the SDK mock first, as `auth-pages-sdk-gate.jest.mjs` does.
- **Lint scope.** `src/static/public/js/password-validator.js` is a deliberate ES5 browser IIFE. Rewriting `var` changes served code and needs an `assetVersion` bump in `settings.json`. A browser override (`no-var` off for `public/js/**`) avoids that. Inline `<script>` blocks in the HTML pages are not linted by ESLint without a plugin; this spec should say so and not add one.
- **Buildspec tests** must change with the buildspec: `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (Section 2, last bullets) and, after revive, revive's `buildspec-structure` suite and its cross-guard (Section 5). They are in this spec's scope in phase 3.
- **Documentation to update:** `docs/developer/testing.md` (rewrite), `docs/developer/release-process.md` (`:43` suite list and `:144` override table for the rename, gate table row "Build tests … Cannot stop … the Python script tests", the audit policy, the CDN check), `.kiro/skills/prepare-release/SKILL.md` (`:36` suite table for the rename, CDN step), `docs/developer/documentation-semantic-search.md` and `DEPLOYMENT.md` (when to run the smoke test), `docs/developer/code-style.md` (lint scope), `ARCHITECTURE.md:931` area (test packages), `CHANGELOG.md`.

### 4.3 Cloud engineering

- **Where the changes land:** both buildspecs, `.github/dependabot.yml`, package files, docs. No `template.yml` change, no IAM change, no new AWS resource. The Atlantis pipeline template is not touched.
- **Build time.** `tests/repo-checks` (about 1 s of tests plus `npm ci`) and `python3 -m unittest` (0.6 s) add well under a minute to a 4 to 6 minute Build. The all-scope `npm audit` adds two registry calls per package (L9, 24 calls). PostDeploy lint adds ESLint runs over about 45 files.
- **Artifact size.** Any package installed in Build must delete its `node_modules` before the phase ends, as the Lambda loops do.
- **Stage behavior.** The same buildspecs run on test, beta, and prod. A gate that starts failing blocks promotion on every stage. This is the point of the change, but it means a red Build on `test` must be fixed on `dev` before anything else promotes.
- **`SUPERSEDED` mode** means a push by the revive agent during this spec's run replaces this run (and the reverse). Pushes need a check that the pipeline is idle, and L4 orders the two specs' pushes (Section 6.10).
- **Dependabot reach.** Version-update PRs target GitHub `main`, which bypasses the `dev → test` flow; today's practice merges them on GitHub and then merges `main` into `dev` (`b173f9a`). This spec does not change that flow (Note in Section 7).


## 5. Gaps and observations

### 5.1 Ordering and handover with `0-0-8-revive-postdeploy-tests`

- **Order (L4).** (1) phase 1 of this spec, (2) revive, (3) phase 3 of this spec. The revive plan (locked 2026-12-10, D5) enforces its side: before its first push it checks that `git log origin/test -- application-infrastructure/buildspec.yml` shows a commit whose message starts with `0-0-8-prune-tests-and-ensure-automation:` and that the newest execution containing it ended `Succeeded`. So every phase 1 commit uses that prefix, and phase 1 is finished at the first `Succeeded` run that contains the gate commit (L23).
- **What revive's check sees on `test`.** Phase 1 has three planned commits: the gate commit, the probe commit, and the probe's revert. Only the gate commit touches `buildspec.yml`, so it is the one commit revive's `git log` finds. It also carries the `handler-event-dispatch.test.js` fix and the `cache-scenarios.test.js` deletion (L21); a separate commit for either would not appear in that log. The probe commit and its revert touch only `auth-function/tests/unit/gate-probe.test.js`. The gate commit and the probe reach `test` in the same push (L23), so the gate is never on `test` without the probe until the revert:
  - push 1 in progress or red: the newest run containing the gate commit is not `Succeeded`, so revive's check fails and the revive agent stops with a report;
  - push 2 (the revert) in progress: same;
  - push 2 `Succeeded`: the check passes. Phase 1 is finished.
  
  If push 2 fails and a fix push follows (Section 6.10), the check passes only when a later run ends `Succeeded`, which is also the end of phase 1. A phase 1 fix commit carries the spec prefix; if it touches `buildspec.yml`, revive's `git log` lists it too, which does not change the outcome.
- **Ride-along.** Revive stops before a push if `origin/dev` holds another spec's changes under `application-infrastructure/` or repository configuration (its step 2). Between the end of phase 1 and the end of revive, this spec's agent pushes nothing to `origin` except files under `.kiro/specs/`, and those go to `dev` only. Phase 1's `VERIFICATION.md` record is such a commit. Phase 3 work may be done and committed locally in that window.
- **What phase 3 receives from revive** (revive PLAN.md Section 6.8 and D16):
  1. `application-infrastructure/tests/postdeploy/package.json` and `package-lock.json`: an ESM package with exact dev-only pins and `*.jest.mjs` suites.
  2. This PostDeploy `pre_build` block, placed last, after the verifier's block, with no lint or audit lines and no marker comment:
     ```yaml
     - echo "--- Testing Post-Deploy Scripts ---"
     - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"
     - npm ci --include=dev
     - NODE_ENV=test npm test
     - cd "$CODEBUILD_SRC_DIR"
     ```
  3. Two tests that pin the block: revive's own `buildspec-structure` suite and a cross-guard test in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (revive D12, Q8 = A; see below). When phase 3 adds lines to this block or to the verifier's block, it updates both tests in the same commit and keeps the cross-guard.
  4. Spin-offs confirmed by the owner on the revive side: S1 (the Build-loop gate) is phase 1. S2 (`npm ci --ignore-scripts` for the dev-only test packages) is L18, extended to `src/static` by L22. S3 is two items: `tests/postdeploy` goes on this spec's lint and `testing.md` lists (L18, with its own ESLint under L20), and this spec corrects its ISSUE.md link to `0-0-8-revive-postdeploy-tests`.
- **Revive needs no change for L20 to L23.** Under L23, revive's existing step 0 check passes only after phase 1 is finished (previous bullet). Revive's package has no lint or audit step by design and hands both to this spec (revive Section 6.1 and 6.8). Its handover allows this spec to add lines to its block and to put another install before the verifier's, provided this spec updates the pinning assertions in the same commit (revive Section 6.8). L21 changes only files revive does not touch. One wording note for the owner: revive D5 describes step 1 as "`buildspec.yml` only"; under L21 step 1 also changes two Lambda test files. Revive's check is unaffected because it looks for the gate commit by the `buildspec.yml` path.
- **Revive Q8 and this spec's guard test.** The revive owner answered Q8 = A (cross-guard in the verifier package), locked as revive D12. Guard item 2 (Section 6.9) checks from the Build stage that the `tests/postdeploy` block exists in PostDeploy `pre_build`, after the verifier's block, with its `cd` line matched by exact string. A substring match on `tests/postdeploy` would also match `postdeploy-verify`. The guard is a second check, independent of revive's cross-guard, and runs before the stack deploys.
- **Git flow.** Revive moves `test` with `git merge --no-edit dev`, and this spec uses `git merge --ff-only dev`. While `test` only ever advances from `dev`, revive's merge is a fast-forward too, so the two procedures agree. If `test` ever gets a commit that `dev` lacks, this spec's fast-forward fails and the agent stops, which is the safe outcome.
- **Edit boundaries.** Phase 1 changes three files: the two loop entries in `buildspec.yml`, `auth-function/tests/unit/handler-event-dispatch.test.js`, and `read-function/tests/unit/lambda/cache-scenarios.test.js` (plus the probe file and its revert). It does not touch `buildspec-postdeploy.yml` or `tests/postdeploy`. Phase 3 edits the loops again (all-scope audit lines), adds two `buildspec.yml` entries (Python tests and repo checks), and edits the `src/static`, verifier, and `tests/postdeploy` blocks in `buildspec-postdeploy.yml` (install line, lint, audit). It keeps revive's `cd` line and `echo` header unchanged. Every entry this spec adds or edits carries a `# 0-0-8-prune-tests-and-ensure-automation` comment, and phase 3 adds that comment to revive's block when it edits that block. Revive edits no line of `buildspec.yml`.

### 5.2 Findings from checking the answers against the code (2026-12-10, `6714bc0`)

- **The read-function flake is not caused by `lambda-performance.test.js`.** That file is in `testPathIgnorePatterns` and is `describe.skip`, so it never runs. One active assertion depends on timing: `read-function/tests/unit/lambda/cache-scenarios.test.js:465`, `expect(hitDuration).toBeLessThan(missDuration)`, in the test "should be faster on cache hit than cache miss" (`:440-466`, inside `describe('Cache Performance')` at `:439`). Both paths are mocks of `CacheableDataAccess.getData`, the miss mock waits 100 ms, and the hit is timed with `Date.now()`. A hit that takes more than 100 ms on a loaded `BUILD_GENERAL1_SMALL` instance fails the test. The test checks the mock's own delay, not product code. Whether it caused the lint spec's single failure is unconfirmed (that run did not capture the failing test). It is deleted in the phase 1 gate commit (L21). The other test in that `describe` ("should handle concurrent requests efficiently", `:468`) asserts a call count, not timing, and stays. After the deletion, read-function reports 2354 passed and 115 skipped tests; the suite counts do not change.
- **L5 checked locally.** `NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js` gives the same results as `jest` in all 8 Lambda packages: auth-function 45 suites and 559 tests, cleanup-function 2 and 18, doc-indexer 36 and 561, s3-vectors-provisioner 2 and 36, doc-ai-common 12 and 247, search-common 3 and 40, tier-common 2 and 169, read-function 194 passed and 6 skipped of 200 suites, 2355 passed and 115 skipped. Only read-function prints an `ExperimentalWarning` line. auth-function passes locally, so the `context` failure remains CodeBuild-only.
- **L5 and the broken `*.jest.mjs` file.** The only Lambda file the new `**/tests/**/*.jest.mjs` pattern would pick up is `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs`, which fails all 15 of its tests. It must be deleted in the same commit as the `testMatch` change, or earlier. `doc-ai-common/smoke/doc-ai-smoke.jest.js` is under `smoke/`, not `tests/`, and stays undiscovered. The 8 ESLint configs already cover `**/*.jest.mjs`. Four packages run `jest --passWithNoTests` (`s3-vectors-provisioner` and the three layers) and keep that flag.
- **L6 and L5 do not interact.** Tests moved out of skipped suites go into the active CommonJS `*.test.js` counterparts, which keep running under either pattern.
- **L7 rename references.** Tracked references to `tests/kiro-skills` outside `.kiro/specs/`: `.kiro/skills/prepare-release/SKILL.md:36`, `docs/developer/release-process.md:43` and `:144`, `tests/kiro-skills/package.json:2` and `package-lock.json:2,8` (package name `kiro-skills-format-tests`), and the header comment at `skill-format-conformance.property.test.js:33`. No buildspec, Dependabot entry, workflow, `.gitignore`, `ARCHITECTURE.md`, or `CHANGELOG.md` line names it. Other specs' directories and released `CHANGELOG.md` sections keep the old name as history. The skill-format test resolves the repository root by relative depth, which the rename does not change. The revive plan's `release-process.md:144` edit (adding `tests/postdeploy`) lands before the rename, so phase 3 edits the line revive left.
- **The repo-checks package today** is CommonJS, uses caret ranges (`fast-check ^3.0.0`, `jest ^30.2.0`, `js-yaml ^4.3.2`), runs plain `jest`, matches only `**/*.test.js`, and has no `@jest/globals`. The guard test is a new `*.jest.mjs` file, so phase 3 applies L5's pattern and flag to this package, adds an exact `@jest/globals` pin, and pins the rest exactly. The existing `*.property.test.js` file keeps its name. It also gets its own ESLint (L20).
- **ESLint for the test packages (L12, L20).** The 8 Lambda packages declare `eslint ^10.0.2` and resolve `10.14.0` (`read-function/package-lock.json:3212-3213`). Their `eslint.config.js` (`module.exports = [...]`) uses only ESLint itself, with no plugin or `globals` package, so each test package needs only `eslint`. `tests/postdeploy-verify` and `tests/postdeploy` are `"type": "module"`, so their config uses `export default`; `tests/repo-checks` has no `type` field and can use `module.exports`. All three already carry the `minimatch ^11.0.12` override.
- **Audit baseline for L9.** `npm audit --omit=dev` reports 0 findings in all 11 packages that have a lockfile. Without `--omit=dev` each reports 0 critical, 0 high, and 17 moderate. Phase 1's production gate and phase 3's critical gate both start green.
- **`--ignore-scripts` (L18).** In the lockfiles, `tests/postdeploy-verify` has two packages with install scripts (`@parcel/watcher@2.6.0`, `unrs-resolver@1.12.2`). `tests/kiro-skills` and `src/static` have only `fsevents@2.3.3`, which is macOS-only. In a temporary copy of each package, `npm ci --include=dev --ignore-scripts` followed by a one-test Jest run passed in all three (jsdom for `src/static`). The edits this forces on the buildspec tests are in the next bullet.
- **Buildspec test edits in phase 3 (L12, L18, L20, L22).** In `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` at `6714bc0`:
  - `:83` finds the static install with `startsWith('npm install --include=dev')`. Under L22 it finds nothing and the test at `:81` fails.
  - `:88` and `:98` find the verifier install as the first command equal to `npm ci --include=dev`. Under L18 the verifier's line gains `--ignore-scripts`, and under L22 the static block's install becomes the same string and comes first. A first-match search would return the static install. Each install must instead be found as the first install command after its own block's `cd` line.
  - `:102` requires the verifier's tests directly after its install. Under L12 `npm run lint` sits between them, so the assertion becomes install, lint, tests.
  - `:103` (last `pre_build` command is `cd "$CODEBUILD_SRC_DIR"`) and `:106` (the first `NODE_ENV=test npm test` is the static one) stay true and stay as they are.
  - Revive's cross-guard in the same file and revive's `buildspec-structure` suite pin the four commands of revive's block. Phase 3 changes the block to: the unchanged exact `cd` line, `npm ci --include=dev --ignore-scripts`, `npm run lint`, `NODE_ENV=test npm test`, the two all-scope audit lines (L9), `cd "$CODEBUILD_SRC_DIR"`. Both tests are updated to that sequence in the same commit. The cross-guard keeps its exact-string `cd` match and its position check (after the verifier's tests, last block in `pre_build`).
  - None of this affects revive's own pushes. Before phase 3, the static install is still `npm install --include=dev`, and the first `npm ci --include=dev` in `pre_build` is still the verifier's, so revive's assumption (revive Section 3) holds through revive.
- **Dependabot `group-by: dependency-name`** is documented in GitHub's options reference: it applies to version updates only, needs one ecosystem across the listed directories, and falls back to separate PRs when version constraints conflict.
- **Build install phase** checks `build-scripts/requirements.txt` relative to the repository root (`buildspec.yml:42-49`), a path that never exists. No `requirements*.txt` exists today, so nothing breaks (Note in Section 7).

### 5.3 Other gaps

- **What "runs" means for a package outside the pipeline.** The doc-ai smoke test is a "documented, manual" entry in the guard allowlist, with its command and its trigger.
- **Unverifiable until a human releases:** whether GitHub accepts the new `dependabot.yml` and whether the weekly version-update jobs succeed. GitHub reads the file from `main` only (claim 19).
- **Assumption:** the `PROFILE` in `.env` is read-only at the IAM level. Not verified. The plan treats read-only as a rule regardless.
- **Tests that encode current behavior and will change:** `auth-function/tests/unit/handler-event-dispatch.test.js:265` and `read-function/tests/unit/lambda/cache-scenarios.test.js:440-466` (phase 1); `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (static and verifier install strings, `pre_build` order; Section 5.2), revive's `buildspec-structure` suite and cross-guard, `read-function/tests/unit/models/s3-templates-dao.test.js` (three un-skips), `read-function/tests/index.test.js:3-6`, `src/static/tests/login-unverified-tests.jest.mjs` (all phase 3).

## 6. Proposed approach

Two phases (L4). Phase 1 is Section 6.1. Phase 3 is Sections 6.2 to 6.9. Section 6.10 is the execution loop for both. Each phase ends with its own record in `VERIFICATION.md`. The `CHANGELOG.md` entry is written once, in the final task of phase 3, and covers both phases.

### 6.1 Phase 1: Build-loop gate (L4, L13, L21, L23)

Contents, all in one gate commit:

- Fix `auth-function/tests/unit/handler-event-dispatch.test.js:265` by declaring the context as the other tests in the file do.
- Delete the test "should be faster on cache hit than cache miss" (`read-function/tests/unit/lambda/cache-scenarios.test.js:440-466`). Keep the enclosing `describe('Cache Performance')` and its other test. Record the deletion and its reason ("tests the mock's own delay; no product behavior") in phase 1's `VERIFICATION.md` record. Phase 3's coverage map (Section 6.2) lists it as dropped in phase 1.
- In both loops of `buildspec.yml`, append `|| exit 1` to `NODE_ENV=test npm test` and to `npm audit --omit=dev --audit-level=high`, with a `# 0-0-8-prune-tests-and-ensure-automation` comment. The production audit level stays `high` (L9). Keep `npm run lint || exit 1` before `npm test`, as the lint spec requires. Leave `npm audit fix --force --omit=dev` non-gating.
- No other file changes besides the probe and its revert. Every commit message starts with `0-0-8-prune-tests-and-ensure-automation:`.

The probe commit sits on top of the gate commit. It adds `auth-function/tests/unit/gate-probe.test.js` with one test that fails on a plain assertion and passes `npm run lint`, because lint runs before the tests. It is a `*.test.js` file because L5 lands in phase 3.

Pushes (L23):

1. **Gate and probe (expected red).** One push carries the gate commit and the probe commit. The pushed SHA, which the poll matches, is the probe commit. Expected result:
   - Build fails in `PRE_BUILD`, and `BUILD` does not run;
   - the log shows `Processing function: application-infrastructure/src/lambda/auth-function/`, its lint line, and auth-function's baseline plus the probe: today `Test Suites: 1 failed, 45 passed, 46 total` and `Tests: 1 failed, 559 passed, 560 total`, with `gate-probe.test.js` the only failing suite. A second failure means the `context` fix did not take effect in CodeBuild;
   - no `Processing function:` line for `cleanup-function` and no `Processing layer:` line;
   - Deploy and PostDeploy do not run.
2. **Revert (expected green).** `git revert --no-commit <probe-sha>`, then `git commit` with a message that starts with the spec prefix (the default `Revert "…"` message would not). Expected result: all 8 packages report the local baseline with 0 failed (read-function at `6714bc0` with L21 applied: 2354 passed, 115 skipped), every production audit line passes, and the pipeline ends `Succeeded`. This is the first run in which the other 7 packages are gated.

Phase 1 ends at the first `Succeeded` run that contains the gate commit. Normally that is push 2; if push 2 fails, it is the fix push that turns green (Section 6.10). Revive may start after that. The phase 1 record in `VERIFICATION.md` is then committed and pushed to `dev` only, with no `test` run.

The layer loop's suffix is not probed in CodeBuild. It is the same construct, and the phase 3 guard (Section 6.9, item 5) checks it structurally.

### 6.2 Phase 3: Prune (L6)

Delete, each with evidence recorded in `VERIFICATION.md`:

- `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` (stale copy) and the empty `tests/unit/` tree.
- `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` (broken duplicate), in the same commit as or before the L5 `testMatch` change.
- `read-function/tests/fix-service-mocks.js` and `tests/integration/fix-integration-tests.js` (one-off scripts).
- `read-function/tests/performance/lambda-performance.test.js`, and the `/tests/performance/` entries in `testPathIgnorePatterns`, which then match nothing. Performance in the deployed stage is observed through CloudWatch.

Also:

- Remove the `process.exit(0)` block in `read-function/tests/index.test.js:3-6`.
- Un-skip the three `it.skip` tests in `s3-templates-dao.test.js` (L251, L397, L423).
- **Skipped suites (L6).** Before deleting the six `describe.skip` files, write a coverage map in `VERIFICATION.md`. Each skipped `it` gets one disposition:
  - **covered**: name the active test that covers the behavior;
  - **moved**: no active test covers it and it passes when un-skipped, so move it into the active counterpart file (the 12 passing in rate-limiting-integration, 6 in s3, 4 in multi-source are the candidates);
  - **handed off**: the `atlantis-mcp:Allow` tag tests at `s3-integration.test.js:36-65` go to `0-0-8-check-bucket-access-tag`, and rate-limit behaviors that `0-0-8-rate-limit-record-shared-across-tiers` will change go to that spec;
  - **dropped**: fails un-skipped and duplicates a covered behavior.
  
  Then delete the six files. The map is the evidence; no owner review is required. The map also lists the `cache-scenarios` timing test deleted in phase 1 (L21) as dropped, so every removed test is in one place.

### 6.3 Phase 3: Test-file convention (L5)

- In the 8 Lambda `jest.config.js` files, add `**/tests/**/*.jest.mjs` to `testMatch`.
- In their `package.json` files, change `test` to `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, adding `--passWithNoTests` where the script has it today.
- Apply the same pattern and flag to `tests/repo-checks` (Section 6.4).
- Existing `*.test.js` files are not renamed.
- `docs/developer/testing.md` states that new Lambda tests are `*.jest.mjs`.

### 6.4 Phase 3: Run what runs nowhere (L7, L8)

- **Rename** `application-infrastructure/tests/kiro-skills` to `application-infrastructure/tests/repo-checks` with `git mv`. Set the package name to `repo-checks` in `package.json` and `package-lock.json`. Pin every dev dependency exactly, add `@jest/globals`, and keep the `minimatch` override. Update the references listed in Section 5.2.
- **Python unit tests**, in Build `pre_build` before `write_release_version.py`, as one list item: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'`. Stdlib only, no install. Run from the repository root on `6714bc0`, it reports `Ran 127 tests` and `OK`.
- **Repo checks**, in Build `pre_build` after the layer loop and before `cd "$CODEBUILD_SRC_DIR/application-infrastructure"`, as separate list items:
  1. `cd` into the package;
  2. `npm ci --include=dev --ignore-scripts` (L18);
  3. `npm run lint` (L20);
  4. `NODE_ENV=test npm test`;
  5. the all-scope audits (L9);
  6. `rm -rf node_modules`;
  7. `cd "$CODEBUILD_SRC_DIR"`.

### 6.5 Phase 3: Lint outside the Lambda packages, and PostDeploy installs (L12, L20, L22)

- **`src/static`:** add `eslint.config.js` with the Lambda rule set, browser globals for `public/**`, and `no-var` off for `public/js/**`, so served code does not change. Fix the remaining findings in tests and in `tests/helpers/load-page.mjs:17`. Change the static block's install from `npm install --include=dev` to `npm ci --include=dev --ignore-scripts` (L22), and add `npm run lint` after it, before the tests.
- **`tests/postdeploy-verify`:** add an exact-pinned `eslint` and a config that lints the package and `../../postdeploy-scripts/*.js`, with `no-console` off for the scripts. Its block becomes `npm ci --include=dev --ignore-scripts` (L18), then `npm run lint`, then the tests.
- **`tests/postdeploy` and `tests/repo-checks` (L20):** each gets the same exact-pinned `eslint` version as `tests/postdeploy-verify`, an `eslint.config.js` with the Lambda rule set (`export default` in the ESM `tests/postdeploy`), and `"lint": "eslint . --max-warnings 0"`. `npm run lint` runs after the install and before the tests in the package's own block: PostDeploy `pre_build` for `tests/postdeploy`, the Build entry in Section 6.4 for `tests/repo-checks`. Findings in revive's files are fixed here without changing what any test asserts (L2 gives this spec lint for `tests/postdeploy`). The lockfiles are regenerated with `npm install` once, then `npm ci`.
- **One ESLint version** across the three test packages, exact-pinned to the version the Lambda lockfiles resolve at implementation (`10.14.0` today; Section 5.2).
- **Buildspec tests:** update `buildspec-and-wrapper-tests.jest.mjs` and revive's two pinning tests in the same commit as these buildspec changes, as listed in Section 5.2.
- Inline `<script>` blocks in the HTML pages stay unlinted (Note in Section 7).

### 6.6 Phase 3: `npm audit` policy (L9)

- **Production scope** stays at `npm audit --omit=dev --audit-level=high`, and it gates: in Build from phase 1, and in PostDeploy as today.
- **All scopes, in all 12 packages**, two lines:
  - `npm audit --audit-level=critical || exit 1` (a plain list item in PostDeploy and in the repo-checks entry);
  - `npm audit --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"`.
  
  In the Lambda loops these go after the tests and before `rm -rf __tests__ tests coverage node_modules`. In the test packages and `src/static` they go after the tests.
- No `npm audit fix` on dev scope.
- `testing.md` and `release-process.md` document the policy and the route for a critical advisory with no fix: an `overrides` entry, as in the existing override table. `npm audit` itself has no dismissal mechanism.

### 6.7 Phase 3: Dependabot (L10)

- One `npm` block with `schedule: weekly`, a group using `group-by: dependency-name`, and this explicit `directories` list:
  - `/application-infrastructure/src/lambda/auth-function`
  - `/application-infrastructure/src/lambda/cleanup-function`
  - `/application-infrastructure/src/lambda/doc-indexer`
  - `/application-infrastructure/src/lambda/read-function`
  - `/application-infrastructure/src/lambda/s3-vectors-provisioner`
  - `/application-infrastructure/src/lambda/layers/doc-ai-common`
  - `/application-infrastructure/src/lambda/layers/search-common`
  - `/application-infrastructure/src/lambda/layers/tier-common`
  - `/application-infrastructure/src/static`
  - `/application-infrastructure/tests/postdeploy`
  - `/application-infrastructure/tests/postdeploy-verify`
  - `/application-infrastructure/tests/repo-checks`
- A `github-actions` block for `/`, weekly, for the SHA-pinned actions in `release-gate.yml`.
- No `pip` block until a `requirements*.txt` exists; the guard test fails when one appears without an entry.

### 6.8 Phase 3: Pinned CDN scripts (L11)

- Add a report-only step to `.kiro/skills/prepare-release/SKILL.md`. It reads the two versions from `resolve-and-render-spec.js` and the auth pages (not hard-coded), then runs:
  - `npm view redoc version`;
  - `npm view amazon-cognito-identity-js dist-tags`;
  - `gh api '/advisories?ecosystem=npm&affects=…'`.
- It reports newer releases and advisories and never edits files. A bump goes into the next verify pass, following `docs/developer/api-reference-page.md` and `docs/developer/static-site-cdn-scripts.md`.
- The edited `SKILL.md` must keep passing the skill-format test in `tests/repo-checks`.

### 6.9 Phase 3: Guard test and docs (L13, L5, L9, L18)

A Jest `*.jest.mjs` guard test in `tests/repo-checks`. It reads files only and spawns nothing. It asserts:

1. Every `package.json` outside `node_modules` is in the Dependabot npm `directories` list, and every listed directory has a `package.json`.
2. Each package is run where the plan says, matched by the exact `cd` line:
   - the 8 Lambda packages, through the two loop globs in `buildspec.yml` `pre_build`;
   - `tests/repo-checks` and the Python tests, in `buildspec.yml` `pre_build`;
   - `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy`, in that order, in `buildspec-postdeploy.yml` `pre_build`.
   
   Anything else is in the allowlist with its command and trigger (today only the doc-ai smoke test). This item also guards revive's block (Section 5.1).
3. In each package, every file that looks like a test (`*.test.js`, `*.test.mjs`, `*.jest.mjs`, `*.jest.js`) matches that package's `testMatch` and is not ignored, or is in the allowlist. Every Lambda package and `tests/repo-checks` matches both `*.test.js` and `*.jest.mjs`, and its `test` script uses `--experimental-vm-modules`.
4. No literal `describe.skip(`, `it.skip(`, `test.skip(`, `xit(`, or `xdescribe(` outside the allowlist.
5. In every multi-line buildspec command entry:
   - each `npm test`, `npm run lint`, `npm audit --omit=dev --audit-level=high`, `npm audit --audit-level=critical`, and `unittest` line ends with `|| exit 1`;
   - the only `npm audit` line allowed another fallback is the all-scope `--audit-level=high` line, ending in `|| echo "WARN`.
6. Any `requirements*.txt` is covered by a `pip` entry.
7. `tests/postdeploy-verify`, `tests/postdeploy`, `tests/repo-checks` (L18), and `src/static` (L22) each install with `npm ci --include=dev --ignore-scripts`, found after the package's own `cd` line.

Also in phase 3:

- Rewrite `src/static/tests/login-unverified-tests.jest.mjs` against `public/login/index.html` through `loadPage` and `executePageScripts`, keeping its 12 behaviors and loading the SDK mock first.
- Rewrite `docs/developer/testing.md` per package: test location, command, stage, lint, audit, and install flags. It also covers the guard test, the manual checks, and the CodeBuild gating rule. `tests/postdeploy` gets its command and the Linux-only note.
- Update the other docs listed in Section 4.2. Document when to run the doc-ai smoke test: after changes to `doc-ai-common`'s embedding or vector-store code or its `@aws-sdk/client-s3vectors` version. The owner runs it.
- Correct the sibling link in this spec's `ISSUE.md` to `../0-0-8-revive-postdeploy-tests/ISSUE.md` (revive S3).
- Add the `CHANGELOG.md` entry under `## v0.0.8 (unreleased)`, after repeating the version lookup.

### 6.10 Autonomous execution and verification loop

This section records L1, L4, L14, L15, and L23. Tasks derived from this plan must carry it.

**Authority.**

| Allowed | Not allowed |
|---------|-------------|
| Commit on `dev`; push `dev` to `origin`; fast-forward `test` to `dev` and push `test` to `origin` | Merges to `beta` or `main`; pushes to the `github` remote; force pushes; `reset`, `rebase`, or amend of pushed commits |
| Read-only AWS calls with `--profile "$PROFILE" --region "$REGION"`: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `filter-log-events`, `get-log-events`; `cloudformation describe-stacks`, `describe-stack-events` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack | Any AWS write, delete, deploy, `start-pipeline-execution`, `retry-stage-execution`, SSM or Secrets Manager reads, CloudFront invalidation |
| Read-only `gh api` GET calls (runs, Dependabot alerts, advisories) | Any `gh` write (PRs, alerts, releases, settings) |
| HTTPS requests to `MCP_ENDPOINT` within the rate budget (below) | Running the doc-ai smoke test (it writes to S3 Vectors and calls Bedrock) |

**Secrets.**

- Load `.env` in a subshell (`set -a; . ./.env; set +a`) with tracing off. Never `echo`, `cat`, `env`, or `printenv` it.
- Refer to values by variable name in every record.
- No step in this spec needs `TEST_MCP_API_KEY` (L14). If one ever does, pass it only through stdin or a file descriptor, never argv.
- Write response bodies to `mktemp` files outside the repository, and delete them.
- Mask account IDs as `<account-id>` in `VERIFICATION.md`.

**Local gate before every push.**

- For each package touched so far, run lint, tests, and the audits directly in the package. Put a `timeout` on every command, and run the Jest binary or `npm test` from a shell, never from inside a test.
- In phase 3, also run the Python unit tests and the guard test.
- Check `ps aux | grep -E "jest|node.*test" | grep -v grep` before and after, and leave other agents' processes alone.
- Record suite and test counts per package as the baseline for the CodeBuild comparison. In phase 1 the baseline is taken after the L21 deletion, so read-function's count is one lower than in Section 5.2.
- **Phase 1, push 1:** run the full local gate on the gate commit, before the probe commit exists. Then add the probe commit and check only the probe: `npm run lint` passes in auth-function, and the Jest binary run on `tests/unit/gate-probe.test.js` alone reports 1 failed test. Push 1 goes ahead with that one expected failure.
- **Phase 1, push 2:** after the revert, run the full local gate again; auth-function matches the baseline.

**Phase preconditions (L4).**

- **Phase 1:** none beyond the push checks below.
- **Phase 3:** before the first phase 3 push, check that revive is finished on `test`:
  - `origin/dev` holds `.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md`;
  - the newest pipeline execution that contains revive's last commit ended `Succeeded`.
  
  If either check fails, finish the local work, commit on `dev` locally, push nothing, and stop with a report. The owner decides whether to wait or to release the order.

**Push.**

1. **Pipeline idle:** the newest execution of the pipeline in `PIPELINE_ARN` is not `InProgress` or `Stopping`. If it is busy, poll every 60 s for up to 20 minutes, then stop and report.
2. **Commit check:** `git log --oneline origin/test..dev` lists only this spec's commits, or commits whose test-stage verification is recorded in their own spec. Otherwise stop and report.
3. **Push and merge:** `git push origin dev`, then `git checkout test && git merge --ff-only dev && git push origin test && git checkout dev`.
   - If the fast-forward fails, stop and report.
   - If `origin` rejects a push (for example non-fast-forward because another agent pushed), stop and report. Do not pull and retry.
   - If the sandbox refuses `git push`, stop with the commits ready and the exact commands for the owner.
   - Stage explicit paths only. Never stage `TODO.md`, `.env`, or other specs' files.

**Poll.**

1. Find the execution whose `sourceRevisions[0].revisionId` equals the pushed SHA. Poll every 30 s for up to 5 minutes. If a newer execution supersedes it and contains the SHA, follow that one. If none appears, stop and report.
2. Poll `get-pipeline-execution` every 60 s for up to 30 minutes (the CodeBuild timeout is 60 minutes; normal runs take 6 to 9 minutes).
3. Get each CodeBuild build ID from `list-action-executions` (`output.executionResult.externalExecutionId`); the log stream is the part after the colon.

**Check the logs.** Use `filter-log-events` with narrow patterns and copy only the matched lines into `VERIFICATION.md`.

- **Phase 1, push 1 (expected red):** the lines listed in Section 6.1, push 1, the `PRE_BUILD` and `BUILD` phase statuses from `batch-get-builds`, and the Deploy and PostDeploy stage statuses from `get-pipeline-execution`. The run counts as proof of the gate only if all of them match. Any other result is a failure (below).
- **Phase 1, push 2 (expected green), and any phase 1 fix push:** for each of the 8 Lambda packages, collect:
  - its `Processing …` line;
  - the lint script line;
  - a `Test Suites:` and a `Tests:` line equal to the local baseline with `0 failed`;
  - the production audit result.
- **Phase 3, Build:** the per-package lines from phase 1, push 2, plus:
  - each package's critical and high audit lines;
  - the Python `Ran N tests` and `OK` lines;
  - the repo-checks package's lint, `Test Suites:`, and audit lines.
- **Phase 3, PostDeploy:**
  - for `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy`: the lint, `Test Suites:`, and audit lines;
  - `[04-consolidate-and-deploy] INFO: Deployment complete`;
  - `[05-verify-deployment] INFO: Outcome: passed` and its core and advisory counts.
- **Stage health, after every green run:** one unkeyed `server/discover` POST to `MCP_ENDPOINT` returns HTTP 200 with a `supportedVersions` list. The public tier allows 50 counted requests per hour per IP, and the verifier runs from CodeBuild, not this IP, so one or two agent requests per run are safe.

**On failure (L15).**

- Read the failing action's log, fix on `dev`, run the local gate again, and push again.
- **Phase 1, push 1 red for another reason** (for example a second failing auth-function test, a lint failure, or a failure before the function loop): fix on `dev` with the probe still in place, and push again. That fix push is expected red in exactly the push 1 way. The revert is pushed only after a run matches push 1's expected result.
- **Phase 1, push 2 red in one of the other 7 packages** (or in auth-function without the probe): fix on `dev` and push again, expected green. Phase 1 ends when that run is `Succeeded`.
- The cap is 3 fix pushes for the whole spec, across phases 1 and 3.
- A flake with no code fix may be re-run once with an empty commit labeled with the spec name; the re-run counts toward the cap.
- Phase 1's two planned pushes (gate with probe, then the revert) do not count. Every other push to `test` in phase 1 is a fix push and counts.
- After the cap, stop, leave `test` where it is, and report the failing execution ID, the log lines, and what was tried.
- A failure in another spec's code is not fixed here: stop and report.

**Dependabot without a human.**

- Locally, parse `.github/dependabot.yml` with `js-yaml`. Validate it once against the SchemaStore `dependabot-2.0.json` schema with `ajv` from an existing package's `node_modules`. This is a one-off command, not committed, and SchemaStore is community-maintained, not GitHub's. The committed guard test checks coverage (Section 6.9, items 1 and 6).
- After the push, nothing on GitHub changes, because GitHub reads only `main`.
- Agents cannot verify that GitHub accepts the file, that weekly version-update jobs run and succeed, or how many PRs they open. After the owner pushes `main` to GitHub at release, an agent can check read-only with `gh api repos/63Klabs/atlantis-mcp/actions/runs` (event `dynamic`, names starting `npm_and_yarn in`, and the new GitHub Actions job) and record the result.

**Needs a human.**

| Task | Why |
|------|-----|
| Promote `test → beta → main` and push `main` to GitHub | Outside the agents' authority |
| Confirm Dependabot accepts the config and its jobs succeed (or let an agent check read-only after the push) | GitHub reads `dependabot.yml` from `main` only |
| Run the doc-ai smoke test when its trigger applies | It writes to S3 Vectors and calls Bedrock |
| Push, if the agent sandbox refuses `git push`. In phase 1 the owner runs push 1 (gate and probe), waits for its red run, then push 2 (revert); the agent reads the results | Happened in an earlier spec |
| Decide whether to wait or release the order if revive is not finished when phase 3 is ready | L4 |
| Update the `TODO.md` lines for both specs ("fold into" no longer applies) | The file holds the owner's uncommitted edits; the final report suggests wording |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Fix `handler-event-dispatch.test.js:265` | Include (phase 1) | Required before the test gate | S | S |
| Delete the timing test in `cache-scenarios.test.js:440-466` | Include (phase 1, L21) | The only active timing-based assertion; it tests a mock's delay | S | S |
| Remove `process.exit(0)` in `read-function/tests/index.test.js` | Include | Exiting from a test file hides tests | S | S |
| Un-skip three `s3-templates-dao` tests | Include | They pass today | S | S |
| `github-actions` Dependabot entry | Include | `release-gate.yml` pins actions by SHA; nothing proposes updates | S | S |
| Update `buildspec-and-wrapper-tests.jest.mjs` and revive's pinning tests for the new PostDeploy lines | Include | Otherwise the verifier and revive packages fail | S | S |
| `npm ci --include=dev --ignore-scripts` for the three test packages and `src/static` | Include (L18, L22) | Revive S2, confirmed by the owner and extended to `src/static`; checked locally | S | S |
| Own exact-pinned ESLint for `tests/postdeploy` and `tests/repo-checks` | Include (L20) | Every package lints itself in its own block | S | S |
| Correct the sibling link in `ISSUE.md` | Include | Revive S3, confirmed by the owner | S | S |
| Enable `no-undef` in the 8 Lambda ESLint configs and replace `fail(...)` | Spin off, confirmed (L16) | Would have caught the `context` bug; 66 findings, mostly globals config | M | S |
| `npm audit fix --force` after tests deploys untested dependency changes; `npm install` instead of `npm ci` in the function loop | Spin off, confirmed (L17) | Changes how the deployed tree is built; needs its own decision | M | M |
| Build install phase looks for `build-scripts/requirements.txt` at the repository root | Note | The path never exists; harmless until a requirements file is added, and the guard's `pip` check fires then | n/a | n/a |
| Dependabot `glob` security updates fail on Jest's range | Note | Tracked by `0-0-7-dependabot-minimatch-deepmerge` and the TODO.md re-check | n/a | n/a |
| Dependabot PRs target GitHub `main`, bypassing `dev → test` | Note | Existing practice; `target-branch: dev` would need `dev` on GitHub | n/a | n/a |
| Production `npm audit` is a no-op in the packages with no production dependencies | Note | Harmless; documented in `testing.md` | n/a | n/a |
| Inline `<script>` blocks in static pages are not linted | Note | ESLint needs an HTML plugin; out of scope | n/a | n/a |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Gating exposes failures that block every stage | Fix the known CodeBuild-only failure in the gate commit; compare CodeBuild counts with the local baseline on `test` before any promotion |
| A read-function flake fails a gated Build, including during revive's runs | The known timing test is deleted in the gate commit (L21); one empty-commit re-run allowed (L15); revive treats a Build failure as "not caused by this change" and stops |
| Revive starts before phase 1 is finished, so the two agents' pushes interleave | The gate and the probe share push 1 (L23), so revive's check fails until a run containing the gate commit is `Succeeded`; a rejected push stops either agent (Section 6.10) |
| The 7 packages after auth-function are first run gated in push 2, so a failure there shows up only after the probe | Push 2's failure is a fix push under L15; phase 1 ends only at a `Succeeded` run, and revive's check waits for it |
| Push 1 is red for a reason other than the probe, so the probe proves nothing | Exact expected lines in Section 6.1; any other red is a fix push that keeps the probe in place (Section 6.10) |
| A phase 3 buildspec edit breaks the verifier's or revive's buildspec tests | The edits are listed in Section 5.2 and land in the same commit; both packages run in the local gate before the push |
| Deleting a skipped suite loses a behavior nobody else tests | Coverage map with a disposition per skipped test, recorded before deletion (L6) |
| Revive stalls, so phase 3 waits indefinitely | Phase 3 precondition stops with a report; the owner decides (Section 6.10) |
| Phase 3 commits ride along into revive's `test` merge | No pushes outside `.kiro/specs/` between the end of phase 1 and the end of revive (Section 5.1) |
| Revive's push supersedes this spec's pipeline run, or the reverse | Idle check before push; follow the execution that contains the pushed SHA; L4 order |
| The npm registry is unreachable, so an `npm audit` gate fails the build | Accepted fail-closed behavior, same as the production gate; a re-run is a fix push under L15 |
| A critical dev-dependency advisory with no fix blocks every deploy | `overrides` route documented (L9); highs only warn |
| The 3-push cap covers two phases and stops the agent early | The agent stops and reports; the owner can raise the cap |
| Agent leaks `TEST_MCP_API_KEY` or an account ID | Rules in Section 6.10; no step uses the key; masked records |
| The probe leaves a failing commit in history | A revert commit follows it; no history rewrite; both commits carry the spec prefix (the revert is committed with `--no-commit` and an explicit message, Section 6.1) |
| Between push 1 and push 2, `test` holds the red probe, so another spec's run in that window fails at Build | Push 2 follows push 1 as soon as push 1's result is recorded; other agents' idle and ride-along checks see this spec's commits |
| New `dependabot.yml` is wrong and nobody notices until release | Local schema validation, the guard test, and a recorded read-only check after the owner's GitHub push |
| ESLint and other dev tools in test packages run with pipeline credentials | Exact pins, committed lockfiles, `npm ci --ignore-scripts` (L18) |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| L1 | **Autonomous execution.** Agents run this spec's tasks without the user: they may commit, push, and fast-forward `dev` into `test` on `origin`, and nothing beyond `test` (no beta, main, force push, or history rewrite). AWS access is read-only with `PROFILE` and `REGION`, for logs, CodePipeline and CodeBuild, and the application, pipeline, and network stacks. Tests and checks may call `MCP_ENDPOINT`. Values from `.env` are referred to by name only and never printed, logged, committed, or written to results; this applies to `TEST_MCP_API_KEY` and every other `.env` value. The loop, retry cap, and human-only tasks are in Section 6.10, and `requirements.md` and `tasks.md` must carry them | Stated by the user for this spec |
| L2 | **Scope boundary with `0-0-8-revive-postdeploy-tests`.** Revive owns `tests/postdeploy/` (dependencies, lockfile, test script, Jest config, its stage and buildspec block, stale tests, the nine copy-based suites) and the `05-verify-deployment.sh` convention checks. This spec owns everything else in ISSUE.md, including Dependabot, the audit policy, lint, and `--ignore-scripts` for `tests/postdeploy` once revive has landed (revive D1 and D16) | Stated by the user; matches revive D1 |
| L3 | **Separate plans and specs.** The two specs are planned and implemented separately, even though TODO.md says to fold revive in (L4) | Stated by the user; Q1 = B here, Q1 = A in the revive plan |
| L4 | **Q1 = B, landing order in three steps.** (1) **Phase 1 of this spec:** the `handler-event-dispatch.test.js:265` fix, the deletion of the `cache-scenarios.test.js:440-466` timing test (L21), the `|| exit 1` suffixes on `npm test` and the production `npm audit` line in both `buildspec.yml` loops, and the CodeBuild probe and revert (L13). The fix and the deletion land in the same commit as the gate, so the gate never turns on with a known failure or the known timing test, and that commit is the one revive's check finds by the `buildspec.yml` path (Section 5.1). Phase 1 uses two pushes: the gate and probe commits together (expected red), then the probe's revert (expected green) (L23). Phase 1 ends at the first `Succeeded` run that contains the gate commit. (2) **Revive**, whose first push waits for phase 1 (revive D5). (3) **Phase 3 of this spec:** everything else (Sections 6.2 to 6.9), including the structural guard (L13), and it plans against revive's final buildspec block and package. `requirements.md` groups the requirements by phase, and `tasks.md` has two task groups with a gate task between them that checks revive's completion. **Reconciliation note for the owner:** this plan's Q1 = B ("Build-loop gate first, then revive, then the rest") and the revive plan's Q1 = A ("revive implemented first, prune plans against its result") read together as this order. "First" in the revive answer means before the rest of this spec. The revive plan records the same order as its D5 | Owner's answers to both plans. The gate is the highest-value change and touches `buildspec.yml` and two Lambda test files (L21), none of which revive edits |
| L5 | **Q2 = B. Lambda packages discover `*.test.js` and `*.jest.mjs`** and run Jest with `--experimental-vm-modules`, in phase 3. `tool-catalog-revisions.test.jest.mjs` is deleted no later than the `testMatch` change. The same applies to `tests/repo-checks`. Existing files are not renamed | Owner's answer. The steering requires `*.jest.mjs`; checked locally with identical counts in all 8 packages (Section 5.2) |
| L6 | **Q3 = B. Coverage map, then delete** the six skipped suites, moving uncovered passing tests into active counterpart files and handing off the tag and rate-limit cases (Section 6.2) | Owner's answer. No silent coverage loss |
| L7 | **Q4 = B. Rename `tests/kiro-skills` to `tests/repo-checks`**, with exact pins and the guard test added there. Every reference in Section 5.2 is in scope | Owner's answer. One package with an accurate name |
| L8 | **Q5 = A. Build stage** for the repo-check package (after the layer loop) and the Python unit tests (before `write_release_version.py`) | Owner's answer. Both take seconds and stop a bad config before deploy |
| L9 | **Q6 = C. All-scope `npm audit` gates at `critical` and warns at `high`** in all 12 packages, with no `audit fix` on dev scope. The production-scope line stays `--omit=dev --audit-level=high` and gates. Placement and wording in Section 6.6 | Owner's answer. Reading: "for all scopes" describes the dev-inclusive run; the production gate is unchanged, as the plan stated before the answers. Today's findings: 0 critical, 0 high |
| L10 | **Q7 = A. One npm Dependabot block with the explicit list of 12 directories** and `group-by: dependency-name`, a weekly `github-actions` block, and no `pip` block (Section 6.7) | Owner's answer. `group-by` confirmed in GitHub's options reference |
| L11 | **Q8 = A. Report-only CDN check in `prepare-release`** (Section 6.8) | Owner's answer |
| L12 | **Q9 = A.** `tests/postdeploy-verify` hosts an exact-pinned ESLint that lints itself and `postdeploy-scripts`. `src/static` gets its own config with browser globals and `no-var` off for `public/js/**`. Lint runs before the tests in each PostDeploy block, and the order test is updated | Owner's answer, read with the recommendation's "lint before the tests" because option A left the order open. The earlier note that `tests/postdeploy` lint is left to revive is withdrawn: revive D1 and S3 give it to this spec, and L20 sets the method |
| L13 | **Q10 = A plus C.** One red probe on `test` in phase 1, pushed together with the gate commit and then reverted (Section 6.1, L23), plus the structural guard on gating suffixes in phase 3 (Section 6.9, item 5, which also accepts the all-scope `high` warning line from L9) | Owner's answer |
| L14 | **Q11 = A. No new live suite.** One unkeyed `server/discover` request after each green run; keyed paths are covered by the PostDeploy verifier's core checks | Owner's answer |
| L15 | **Q12 = A. At most 3 fix pushes for the whole spec,** across both phases. One empty-commit re-run is allowed for a flake and counts toward the cap. Phase 1's two planned pushes (gate with probe, then the revert) do not count; any other phase 1 push, including a fix after push 1 or push 2, does (Section 6.10) | Owner's answer. Read literally as "per spec" |
| L16 | **Q13 = A. `no-undef` in the Lambda ESLint configs is a separate issue.** Not created by this skill | Owner's answer |
| L17 | **Q14 = A. `npm audit fix --force` after tests and `npm install` in the function loop are a separate issue.** Not created by this skill | Owner's answer |
| L18 | **Received from revive (revive D16).** S1 is phase 1. S2: `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks` install with `npm ci --include=dev --ignore-scripts` in CodeBuild (extended to `src/static` by L22). S3: `tests/postdeploy` is linted (method in L20) and listed in `testing.md`, and this spec corrects its ISSUE.md sibling link | Owner's confirmation in the revive plan. Jest runs without install scripts in all three package types (Section 5.2) |
| L19 | **The guard test covers revive's PostDeploy block** with an exact-string `cd` match (Section 6.9, item 2), in addition to revive's cross-guard (revive D12, Q8 = A) | Section 5.1 |
| L20 | **Q15 = A. `tests/postdeploy` and `tests/repo-checks` each get their own exact-pinned `eslint`**, one version shared with `tests/postdeploy-verify` (`10.14.0` today), a flat config with the Lambda rule set, and `"lint": "eslint . --max-warnings 0"`, in phase 3. `npm run lint` runs after the install and before the tests in each package's own block (Sections 6.4, 6.5). Revive needs no change; phase 3 updates revive's two pinning tests for the new block lines (Section 5.2) | Owner's answer. Each package lints its own files, as the Lambda packages do. Revive hands lint to this spec (revive Section 6.1, 6.8) |
| L21 | **Q16 = A. Delete the timing test "should be faster on cache hit than cache miss"** (`read-function/tests/unit/lambda/cache-scenarios.test.js:440-466`) in the phase 1 gate commit, with the reason recorded in phase 1's `VERIFICATION.md` and in phase 3's coverage map. Phase 1 therefore changes `buildspec.yml` and two Lambda test files (L4, Sections 5.1 and 6.1) | Owner's answer. It tests the mock's 100 ms delay, not product code; the other cache-scenarios tests keep the hit and miss behavior covered. Putting it in the gate commit keeps revive's `buildspec.yml`-path check pointing at one commit |
| L22 | **Q17 = B. `src/static` installs with `npm ci --include=dev --ignore-scripts`** in PostDeploy `pre_build`, in phase 3. The verifier's buildspec test is updated to find each install after its own block's `cd` line (Section 5.2) | Owner's answer. Same exposure as the test packages; its only install-script package is the macOS-only `fsevents`, and its Jest and jsdom tests passed with scripts disabled (Section 5.2) |
| L23 | **Q18 = A. Phase 1 uses two pushes.** Push 1 carries the gate commit and the probe commit together (expected red: Build fails in `PRE_BUILD` at auth-function with only the probe failing, no later package processed, Deploy and PostDeploy not run). Push 2 is `git revert` of the probe, committed with the spec prefix (expected green: all 8 packages match the local baseline). The first `Succeeded` run containing the gate commit ends phase 1. A push 1 that is red for another reason, or a push 2 that fails, is followed by a fix push under L15 (Sections 6.1, 6.10) | Owner's answer. Revive's first-push check (revive D5, its Section 6.6 step 0) can pass only after phase 1 is finished, with no change to the revive plan, and phase 1 needs one pipeline run fewer. Cost: no green run of the gate alone before the probe, so the other 7 packages are first seen gated in push 2 |

## 10. Open questions and recommendations

No open questions.

Q1 to Q18 were answered and are locked: Q1 in L4, Q2 in L5, Q3 in L6, Q4 in L7, Q5 in L8, Q6 in L9, Q7 in L10, Q8 in L11, Q9 in L12, Q10 in L13, Q11 in L14, Q12 in L15, Q13 in L16, Q14 in L17, Q15 in L20, Q16 in L21, Q17 in L22, and Q18 in L23. Section 9 records each chosen option and its rationale.
