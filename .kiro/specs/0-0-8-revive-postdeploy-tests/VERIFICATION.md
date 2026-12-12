# Verification record: 0-0-8-revive-postdeploy-tests

Status: finished. Run 1 did the local work and stopped at the order check (task 3, failed). Run 2 (resumed) passed the order check, made push 1 (red, as expected) and push 2 (green) on `test`, verified the stage, and wrote this record. Retry cap used: 0 of 3.

## Run state

| Task | Result |
|------|--------|
| 1.1 to 1.3 | Done in run 1. Baseline matched exactly |
| 2.1 to 2.5 | Done in run 1. C1 `3bfd286` |
| 3 Order check | Run 1: **failed** (prune Phase 1 was mid-run), P1 followed. Run 2: **passed** (see "Order check, run 2") |
| 5, 6, 7.1, 7.2, 7.3 | Done in run 1 on `revive-push2`: C2 `2014ac4`, C3 `7be6166` |
| 7.4 | Done in run 1 |
| 4 Push 1 | Done in run 2: expected red, execution `44b6bae0-b1a8-44cf-bffc-5ea2fee16495` |
| 8.1 to 8.5 | Done in run 2: merge `c4d7a21`, local gate repeated, push 2 green, execution `d5c57a0a-b81d-4b28-995e-a4d504d9fb3d`, `revive-push2` deleted with `git branch -d` |
| 9 | Done in run 2: four requests, all `200` |
| 10 | Done in run 2: no documentation fix needed |
| 11 | Done in run 2: CHANGELOG entry, this record, C4 pushed to `dev` only |

Commits on `dev` / `test` (run 2): `268dc6f` (O1 merge of `origin/dev`, push 1), `c4d7a21` (merge of `revive-push2`, push 2). C4 is the final record commit on `dev` only, not merged into `test`.

Retry cap used: 0 of 3 corrective pushes.

## Baseline

- Commit: `6714bc0` on `dev`; `origin/dev` `6714bc0`; `origin/test` `02b0b9a` at the start.
- Preflight: Node v24.15.0, npm 12.2.0, GNU sed 4.9, `grep -P`, jq 1.7, curl 8.5.0, python3 with `yaml`, AWS CLI 2.34.50. `pandoc` was not needed locally. No `revive-push2` branch existed. The paths this work did not create: this spec's four untracked documents (`TODO.md` is not modified in this clone).
- Reproduce command (ISSUE.md), after `npm ci --include=dev` in `src/lambda/read-function` (no tracked file changed): `Test Suites: 2 failed, 23 passed, 25 total` and `Tests: 3 failed, 116 passed, 119 total`.
- Failing titles, as required by Requirement 2.1:
  - Landing page (index.html) › should not reference any JavaScript framework or external JS files
  - Landing page (index.html) › should use inline CSS (style tag in head)
  - settings-loader – loadSettings() › should merge default values with beta overrides for beta stage
- Result: matches the expected baseline.

## Order check (Requirement 9)

Run once, after C1, at the time `origin/test` was `e48b43e`. Result: **failed**.

```text
gate 9c30423
84f3f217-7a81-467d-a5ba-7cb059a57c09 Failed e48b43e probe=present gated-lines=2
newest executions: Failed e48b43e, Succeeded 02b0b9a, Succeeded 29fff90
```

- The gate commit `9c30423` (prefix `0-0-8-prune-tests-and-ensure-automation:`) is on `origin/test`.
- The only execution at a revision containing it is `Failed` and the probe file is present. This is the prune spec's expected red run (its probe commit `e48b43e`); its revert and the green run were not on `origin/test` yet (Requirement 9.5).
- P1 followed (Requirement 9.6): nothing was pushed, C1 stayed on `dev`, `revive-push2` was created at C1 and holds C2 and C3. No file in the prune spec's directory was read or edited by this run.

### Order check, run 2 (resumed run, task 3 repeated against the live state)

Run after `git fetch origin` (`origin/test` was `2231f2c`, `origin/dev` was `b9d1de2`). Result: **passed** (Requirement 9.2 to 9.4).

```text
gate 9c30423
13e3cb00-5570-46e5-956f-dccdd4268e32 Succeeded 2231f2c probe=absent gated-lines=2
84f3f217-7a81-467d-a5ba-7cb059a57c09 Failed e48b43e probe=present gated-lines=2
newest executions: Succeeded 2231f2c, Failed e48b43e, Succeeded 02b0b9a
```

- The gate commit is `9c30423`. The newest execution, at `2231f2c` (the probe revert), is `Succeeded` with the probe absent and two gated lines.
- `revive-push2` exists, so task 4 pushes from `dev` and leaves it as it is, then task 8.1 merges it.

Commits (run 1):

| Commit | SHA | Branch | Subject |
|--------|-----|--------|---------|
| C1 | `3bfd286` | `dev` (and the base of `revive-push2`) | pin tests/postdeploy test dependencies and run them in PostDeploy pre_build |
| C2 | `2014ac4` | `revive-push2` | ESM package, real-script suites with stub aws and pandoc, convention checks, and buildspec guards |
| C3 | `7be6166` | `revive-push2` | document the tests/postdeploy pre_build step |

All subjects start with `0-0-8-revive-postdeploy-tests:`. The value scan (`commit_with_scan`) reported no match for each commit; the only line was `SKIPPED (empty): NETWORK_STACK_NAME`.

## Local checks

| Step | Command (names only) | Suites | Tests | Result |
|------|----------------------|--------|-------|--------|
| L1 baseline | ISSUE.md Reproduce command | 25 (2 failed) | 119 (3 failed) | as expected |
| L2 interim package, before C1 | `PKG`: `npm ci --include=dev`, Jest binary with `--config jest.config.js --ci` | 25 (2 failed) | 119 (3 failed, 116 passed) | as expected, same three titles |
| L3 verifier, before C1 | `VER`: `npm ci --include=dev`, Jest binary with `--experimental-vm-modules` | 16 passed | 952 passed | pass |
| L7 before C1 | YAML parse; `git diff --numstat` of `buildspec-postdeploy.yml` | | | parses; `8 0` |
| L4 final package, on `revive-push2` | `PKG`: Jest binary with `--experimental-vm-modules` | 24 passed | 138 passed | pass (run again after the mutations: same) |
| L3 verifier, on `revive-push2` | `VER`: same | 16 passed | 953 passed | pass, the cross-guard is one of them |
| L5 dirty parent | `AWS_ACCESS_KEY_ID` and `S3_STATIC_HOST_BUCKET` set to dummy values in the parent shell; security and consolidation suites | 2 passed | 8 passed | pass |
| L6 mutations | see below | | | all five fail as expected, all restored |
| L7 on `revive-push2` | YAML parse; `git diff --numstat origin/test HEAD` of `buildspec-postdeploy.yml` | | | parses; `8 0` |
| L8 leftovers | no `postdeploy-run-*` in `/tmp` after any run; `git status --porcelain` under `application-infrastructure` | | | clean after every run |
| Scope | `git diff --name-only 6714bc0 HEAD` | | | only the package, `buildspec-postdeploy.yml`, the verifier suite's one added test, `ARCHITECTURE.md`, `docs/admin-ops/post-deploy-verification.md`, `docs/developer/release-process.md`, and `.kiro/skills/prepare-release/SKILL.md`; nothing under `postdeploy-scripts/`, `src/`, or `buildspec.yml` |

The scope check used the base `6714bc0` instead of `origin/test`, because `origin/test` moved to the prune spec's commits.

Jest process checks: no Jest process before or after any of this run's test runs (`ps aux | grep -E "[j]est"` printed 0).

### Conversion counts (Requirement 5.4)

| Old file | New file | Tests before | Tests after |
|----------|----------|--------------|-------------|
| `property/apigw-url-preserved.property.test.js` | `property/apigw-url-preserved-property-tests.jest.mjs` | 1 | 1 |
| `property/apigw-url-replacement.property.test.js` | `property/apigw-url-replacement-property-tests.jest.mjs` | 1 | 1 |
| `property/breadcrumb-dir-name.property.test.js` | `property/breadcrumb-dir-name-property-tests.jest.mjs` | 1 | 1 |
| `property/breadcrumb-footer-position.property.test.js` | `property/breadcrumb-footer-position-property-tests.jest.mjs` | 1 | 1 |
| `property/breadcrumb-index-page.property.test.js` | `property/breadcrumb-index-page-property-tests.jest.mjs` | 2 | 2 |
| `property/breadcrumb-sub-page.property.test.js` | `property/breadcrumb-sub-page-property-tests.jest.mjs` | 2 | 2 |
| `property/settings-merge.property.test.js` | `property/settings-merge-property-tests.jest.mjs` | 2 | 2 |
| `property/token-replacement.property.test.js` | `property/token-replacement-property-tests.jest.mjs` | 1 | 1 |
| `property/unresolved-tokens.property.test.js` | `property/unresolved-tokens-property-tests.jest.mjs` | 1 | 1 |
| `unit/apply-settings.test.js` | `unit/apply-settings-tests.jest.mjs` | 9 | 9 |
| `unit/breadcrumb-footer-css.test.js` | `unit/breadcrumb-footer-css-tests.jest.mjs` | 5 | 5 |
| `unit/landing-page.test.js` | `unit/landing-page-tests.jest.mjs` | 8 (2 failed) | 8 (the "inline CSS" test is replaced by "should link stylesheets that exist under public/", Requirement 2.3) |
| `unit/resolve-and-render-spec.test.js` | `unit/resolve-and-render-spec-tests.jest.mjs` | 10 | 10 |
| `unit/settings-loader.test.js` | `unit/settings-loader-tests.jest.mjs` | 6 (1 failed) | 6 |
| `unit/buildspec-structure.test.js` | `unit/buildspec-structure-tests.jest.mjs` | 9 | 14 (5 added for the `pre_build` block, Requirement 8.1) |
| `unit/error-handling.test.js` | `unit/error-handling-tests.jest.mjs` | 18 | 28 (added: glob finds a script, table lists every script, `bash -n` per script, `05` coverage) |
| `property/stack-name-derivation.property.test.js` | `property/stack-name-derivation-property-tests.jest.mjs` | 3 | 3 (rewritten, runs `01`) |
| `property/output-isolation.property.test.js` | `property/output-isolation-property-tests.jest.mjs` | 3 | 3 (rewritten, runs `02` and `03`) |
| `property/path-mapping.property.test.js` | `property/path-mapping-property-tests.jest.mjs` | 6 | 4 (rewritten, runs `03`; see Deviations) |
| `property/directory-filtering.property.test.js` | `property/directory-filtering-property-tests.jest.mjs` | 4 | 4 (rewritten, runs `03`) |
| `property/consolidation.property.test.js` | `property/consolidation-property-tests.jest.mjs` | 3 | 3 (rewritten, runs `04`) |
| `unit/link-rewriting.test.js` | `unit/link-rewriting-tests.jest.mjs` | 10 | 15 (rewritten, runs `03` once; 10 old titles kept, 5 added) |
| `unit/duplicate-h1-removal.test.js` | `unit/duplicate-h1-removal-tests.jest.mjs` | 7 | 9 (rewritten, runs `03` once; 7 old titles kept, 2 added) |
| `property/script-tag-case-bug.property.test.js` | deleted (Requirement 4.6) | 2 | none |
| `property/script-tag-case-preservation.property.test.js` | deleted (Requirement 4.6) | 4 | none |
| (new) | `unit/run-script-security-tests.jest.mjs` | none | 5 |

Totals: 25 old suites, 119 tests before; 24 suites, 138 tests after. Per-file "before" counts were measured one file at a time with the interim config before any file changed.

### Mutations (Requirement 12.5)

Each applied alone, with the working tree otherwise clean, then `git restore`; `git status --porcelain` for the file was empty afterwards.

| Mutation | File | Failing tests | Restored |
|----------|------|---------------|----------|
| M1: delete the `README.md` rewrite `-e` line (line 122) | `03-generate-markdown-docs.sh` | 3 in `link-rewriting`: "should rewrite README.md to index.html", "should rewrite .md links with anchors to .html", "should rewrite relative parent directory links" | yes |
| M2: `-application` to `-app` (line 27) | `01-export-api-spec.sh` | 1 in `stack-name-derivation`: "should always produce ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application" | yes |
| M3: remove ` --delete` from the sync (line 148) | `04-consolidate-and-deploy.sh` | 3: the `run-script-security` sync test, and two `consolidation` tests | yes |
| M4: delete `set -euo pipefail` (line 2) | `02-generate-api-docs.sh` | 1 in `error-handling`: "02-generate-api-docs.sh should use set -euo pipefail" | yes |
| M5: delete the five `pre_build` list items of the New block | `buildspec-postdeploy.yml` | 4 in `buildspec-structure` (consecutive commands, after the verifier tests, last in `pre_build`, labels the block) and 1 in the verifier package ("runs the tests/postdeploy suites after the Verifier tests, as the last pre_build block"): both guards fail | yes |

## Test stage

### Push 1 (expected red)

Run 2. Result: **as expected (red inside the new section only)**. Resolves PLAN.md R1.

- Git (task 4.1): `origin/dev` (`b9d1de2`, the prune spec's Phase 1 record, `.kiro/specs/` only) and local `dev` (C1 `3bfd286`) had diverged. O1 merge commit `268dc6f` (`0-0-8-revive-postdeploy-tests: merge origin/dev into dev`), no conflict. Local gate repeated on the merged `dev`: L2 `Tests: 3 failed, 116 passed, 119 total` (same three titles), L3 verifier 16 suites and 952 tests passed, L7 YAML parses and `8 0`, L8 no leftovers, no Jest process before or after.
- Ride-along check: `git diff --name-only origin/test dev` listed only the prune spec's five files under `.kiro/specs/`, `buildspec-postdeploy.yml`, and the Package's `jest.config.js`, `package-lock.json`, `package.json`. `ride-along ok`. Idle check: newest execution `Succeeded`.
- Pushed `dev` (`b9d1de2..268dc6f`), then `test` fast-forwarded `2231f2c..268dc6f`. `origin/test` = `268dc6f6774fbaa0716262a26bc2fb42caa7b01f`. Push time 2026-12-11T18:43:59Z (12:43:59 -06:00).
- Execution `44b6bae0-b1a8-44cf-bffc-5ea2fee16495`: `Failed`. Started 12:44:11, ended 12:52:06 (-06:00), about 7 min 55 s.

| Stage | Action | Status | Start (-06:00) | End (-06:00) |
|-------|--------|--------|----------------|--------------|
| Source | ApplicationSource | Succeeded | 12:44:11 | 12:44:14 |
| Build | PackageExport | Succeeded | 12:44:15 | 12:48:51 |
| Deploy | GenerateChangeSet | Succeeded | 12:48:52 | 12:49:26 |
| Deploy | ExecuteChangeSet | Succeeded | 12:49:27 | 12:51:03 |
| PostDeploy | PackageExport | Failed | 12:51:04 | 12:52:06 |

- PostDeploy build UUID `0b1b0074-4d87-45b0-b811-d20e62fc22a1` (log stream is the same UUID; log group `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`). Phases: SUBMITTED, QUEUED, PROVISIONING, DOWNLOAD_SOURCE, INSTALL `SUCCEEDED`; `PRE_BUILD` `FAILED`; FINALIZING `SUCCEEDED`; no `BUILD` phase.
- Static site section `Test Suites: 15 passed, 15 total`, `Tests: 311 passed, 311 total`. Verifier section `Test Suites: 16 passed, 16 total`, `Tests: 952 passed, 952 total`.
- `script-lines 0` (no `[01-export-api-spec]` line). Failing titles (3):
  - Landing page (index.html) › should not reference any JavaScript framework or external JS files
  - Landing page (index.html) › should use inline CSS (style tag in head)
  - settings-loader – loadSettings() › should merge default values with beta overrides for beta stage

Filtered lines (new section):

```text
--- Testing Post-Deploy Scripts ---
FAIL unit/landing-page.test.js
FAIL unit/settings-loader.test.js
(23 PASS lines for the other suites)
Test Suites: 2 failed, 23 passed, 25 total
Tests:       3 failed, 116 passed, 119 total
Phase complete: PRE_BUILD State: FAILED
```

Note: the first `poll_execution` tool call was interrupted (exit 130) before it printed; the next status read, at 18:54:00Z, already showed `Failed`. No second push, no retry.

### Push 2 (expected green)

Run 2. Result: **as expected (green)**. Resolves PLAN.md R2.

- Merge (task 8.1, R10a): `dev` (at `268dc6f`, after the O1 merge) was not an ancestor-related fast-forward target of `revive-push2` (which is based on C1), so the prefixed `--no-ff` merge commit `c4d7a21` (`0-0-8-revive-postdeploy-tests: merge revive-push2 into dev`) was made. No conflict. `revive-push2` holds C2 `2014ac4` and C3 `7be6166`, both scanned in run 1.
- Local gate repeated on the merged `dev` (no `.env` loaded, no Jest process before or after): L4 `Test Suites: 24 passed, 24 total`, `Tests: 138 passed, 138 total`; L3 verifier `16 passed`, `Tests: 953 passed` (includes the cross-guard); L5 with dummy `AWS_ACCESS_KEY_ID` and `S3_STATIC_HOST_BUCKET` in the parent shell: 2 suites, 8 tests passed; L6 mutations M1 to M5 again, each failed as expected and was restored (M1 3 tests, M2 1, M3 3, M4 1, M5 4 in the Package and 1 in the verifier), `git status --porcelain` empty afterwards; L7 YAML parses, and `buildspec-postdeploy.yml` has no diff against `origin/test` (push 1 already carries the 8 added lines); L8 no `postdeploy-run-*` directories.
- Ride-along check: `git diff --name-only origin/test dev` listed only the Package, `buildspec-and-wrapper-tests.jest.mjs` in the verifier package, `ARCHITECTURE.md`, `docs/admin-ops/post-deploy-verification.md`, `docs/developer/release-process.md`, and `.kiro/skills/prepare-release/SKILL.md`. `ride-along ok`. Idle check: newest execution `Failed` (push 1).
- Pushed `dev` (`268dc6f..c4d7a21`), then `test` fast-forwarded `268dc6f..c4d7a21`. `origin/test` = `c4d7a217ef357265de6acb136f56ef07d67117ca`. Push time 2026-12-11T18:56:08Z (12:56:08 -06:00).
- Execution `d5c57a0a-b81d-4b28-995e-a4d504d9fb3d`: `Succeeded`. Started 12:56:14, ended 13:03:42 (-06:00), about 7 min 28 s.

| Stage | Action | Status | Start (-06:00) | End (-06:00) |
|-------|--------|--------|----------------|--------------|
| Source | ApplicationSource | Succeeded | 12:56:14 | 12:56:17 |
| Build | PackageExport | Succeeded | 12:56:17 | 13:00:24 |
| Deploy | GenerateChangeSet | Succeeded | 13:00:24 | 13:00:59 |
| Deploy | ExecuteChangeSet | Succeeded | 13:01:00 | 13:02:39 |
| PostDeploy | PackageExport | Succeeded | 13:02:39 | 13:03:42 |

- PostDeploy build UUID `054357ea-bd2e-4e7c-bb71-7005aa18c4ed`. Phases: SUBMITTED, QUEUED, PROVISIONING, DOWNLOAD_SOURCE, INSTALL, PRE_BUILD, BUILD, POST_BUILD, UPLOAD_ARTIFACTS, FINALIZING all `SUCCEEDED`.
- Static site section `Test Suites: 15 passed, 15 total`, `Tests: 311 passed, 311 total`. Verifier section `Test Suites: 16 passed, 16 total`, `Tests: 953 passed, 953 total`. New section `Test Suites: 24 passed, 24 total`, `Tests: 138 passed, 138 total` (equal to L4; 24 `PASS` lines, no `FAIL`).

Filtered lines (redacted):

```text
Phase complete: DOWNLOAD_SOURCE State: SUCCEEDED
Phase complete: INSTALL State: SUCCEEDED
--- Testing Post-Deploy Scripts ---
(24 PASS lines: 14 `property/*-property-tests.jest.mjs` suites and 10 `unit/*-tests.jest.mjs` suites, including unit/run-script-security-tests.jest.mjs)
Test Suites: 24 passed, 24 total
Tests:       138 passed, 138 total
Phase complete: PRE_BUILD State: SUCCEEDED
[04-consolidate-and-deploy] INFO: Deployment complete. 22 file(s) synced to s3://${S3_STATIC_HOST_BUCKET}/test/public/
[05-verify-deployment] INFO: Core: 38 passed, 0 failed, 0 skipped. Advisory: 5 passed, 0 warned, 5 skipped
[05-verify-deployment] INFO: Outcome: passed
Phase complete: BUILD State: SUCCEEDED
Phase complete: POST_BUILD State: SUCCEEDED
Phase complete: UPLOAD_ARTIFACTS State: SUCCEEDED
```

Stage checks (task 9.1), each request made once, no key used:

| Request | Status | curl exit |
|---------|--------|-----------|
| GET `/` at `https://${CLOUDFRONT_DOMAIN}` | 200 | 0 |
| GET `/docs/api/` | 200 | 0 |
| GET `/docs/tools/` | 200 | 0 |
| POST `server/discover` (unkeyed) to `${MCP_ENDPOINT}` | 200 | 0 |

`git branch -d revive-push2` succeeded (task 8.5; the branch was merged).

### Corrective pushes

None. Retry cap used: 0 of 3.

### Red window

Push 1 at 2026-12-11T18:43:59Z (12:43:59 -06:00) to the end of push 2's run at 13:03:42 -06:00 (19:03:42Z): about 19 min 43 s. During it `test` held the deliberately red commit; push 2 followed as soon as the local gate and mutations (about 12 min after push 1) passed.

## Documentation check (Requirement 16.5)

Done after the green run (task 10). The four edits (Requirement 16.1 to 16.4) are in C3 `7be6166`, which reached `test` with push 2:

- `ARCHITECTURE.md`: "Three packages are installed and tested in the `pre_build` phase" plus the bullet for `tests/postdeploy`. Matches the green build, where `pre_build` ran the static site, verifier, and `tests/postdeploy` sections.
- `docs/admin-ops/post-deploy-verification.md`: a failing test in either package stops the build in `pre_build`, before any script, and `05` does not run. Matches push 1, where `PRE_BUILD` failed and there was no `[01-export-api-spec]` line.
- `docs/developer/release-process.md`: `tests/postdeploy` in the list of suites; "Twelve" `package.json` files with an `overrides` entry (counted: 12, `grep -l '"overrides"'`); `"minimatch": "^11.0.12"` (the Package's override is `^11.0.12`); "the 12 files".
- `.kiro/skills/prepare-release/SKILL.md`: the new row for `tests/postdeploy` (`NODE_ENV=test npm test`, 300s).
- Not edited, and still correct: `DEPLOYMENT.md` has no match for `pre_build`, `postdeploy-verify`, or `tests/postdeploy`; `docs/end-user` has none; `docs/developer/post-deploy-verification.md` lines 146 to 151 describe the verifier package and say the buildspec runs "the same package" in `pre_build`, with a link to the testing guide, which stays true. `docs/developer/testing.md` has no diff against `6714bc0`.
- No fix was needed.

## Deviations

1. **Spec documents stay untracked until task 11.3.** tasks.md says when to commit them, so this is not a deviation from tasks.md; it is recorded so the next run knows why `git status` shows them.
2. **`link-rewriting` had 10 tests, not 11.** design.md says "the 11 old titles". The measured count is 10 (nine unit titles and one sed integration title); all 10 titles are kept.
3. **`path-mapping` has 4 tests instead of 6.** The old suite had six tests, most of them checking string functions it defined itself. The rewrite runs the real script and covers `.md` to `.html` placement, `README.md` to `index.html`, the directory name in the output path, no `.md` file in the output, the stylesheet copy, and the WARN line for a missing directory, in 4 tests (design 4.3 asks for these checks, not for the old titles).
4. **`docs/developer/release-process.md` line 155** ("delete the `overrides` key from the 11 files") now says 12. design.md deviation 5 covers lines 140 and 144 only; line 155 is in the same paragraph and would otherwise contradict the table.
5. **Run helper additions not named in design.md.** `callsOf(calls, program)` (filters stub calls); a caller value of `null` removes a default variable (needed to test a missing `PREFIX`); `STUB_LOG` cannot be set by a caller; `runScript` writes stderr to a file in the sandbox root so stderr is available on success as well as on failure; the stub log is emptied before each run so `calls` holds that run's calls. `buildEnv` sets fake defaults for `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `S3_STATIC_HOST_BUCKET`, and the `STUB_*` answers (design 3.5 shows only the fixed entries). A new `helpers/property-support.mjs` holds `spawningOptions` (at most 10 runs, `FC_SEED`) and the safe-name arbitraries.
6. **The helper names `PREFIX`, `PROJECT_ID`, and `STAGE_ID`,** which are `.env` variable names in the glossary. The scripts need them as inputs and the helper gives them fake values. It reads no `.env` and the security suite checks that no package file names `TEST_MCP_API_KEY`, `MCP_ENDPOINT`, `CLOUDFRONT_DOMAIN`, or `PIPELINE_ARN`.
7. **`loadHelper` also accepts `resolve-and-render-spec`,** which design.md's JSDoc union leaves out.
8. **Self-corrected mistake:** while converting suites, a `git checkout -- .` in `tests/postdeploy` reverted the uncommitted ESM `package.json` and `jest.config.js` to C1's interim form. Both were rewritten from the design at once, before any commit; no commit, history, or other file was affected.
9. **The `src/lambda/read-function` baseline install** (`npm ci --include=dev`) ran in this clone because its `node_modules` did not exist. It changed no tracked file.
10. **L7 and the scope check used `6714bc0`** as the base instead of `origin/test`, because `origin/test` moved to the prune spec's gate commits.

11. **`poll_execution` does not match the CLI's output.** `list-pipeline-executions --query ... --output text` also prints a `None` line (the pagination token) after the `[id, status]` line, so the `case "${line}" in *Succeeded|...` pattern never matched: the function never returned `0`, it kept polling until its count ran out. Push 1's first poll call was interrupted (exit 130) and push 2's printed `still running: <id> Succeeded`. In both cases a single read of the status (`list-pipeline-executions --max-items 3` and `get-pipeline-execution`) showed the final status, read after the execution had ended. No decision depended on the faulty reading. `/tmp/revive-runbook.sh` is code only and is deleted in task 11.3.
12. **`redact` does not cover two kinds of line that the filtered output printed to the terminal** (not to any file): the `Exporting OpenAPI 3.0 spec for REST API <id>, stage ...` line of `01` and the `Raw target: https://<api-id>.execute-api...` line of `05` hold the REST API ID (a stage resource identifier, not a `.env` value). Neither line is in this record: only the lines listed under "Filtered lines" were copied, and the record is scanned for `.env` values by `commit_with_scan`.
13. **O1 merge and the ride-along list.** `origin/test..dev` held the prune spec's five spec files (`b9d1de2`), as the task expected; they went to `test` with push 1 and are covered by the allowed `.kiro/specs/` prefix.
14. **Scope check base.** The scope listing against `6714bc0` also shows files the prune spec changed (`buildspec.yml`, two Lambda tests); they arrived through `origin/test`, not this work, and are not part of this spec's commits.

## Handover to 0-0-8-prune-tests-and-ensure-automation

- `tests/postdeploy` has its own `package.json` and lockfile with exact pins, the same as `tests/postdeploy-verify`; the prune spec's lint, `npm audit` script, and Dependabot entry for it are still open (S1).
- The New block (`echo "--- Testing Post-Deploy Scripts ---"` to the closing `cd "$CODEBUILD_SRC_DIR"`) is the last `pre_build` block of `buildspec-postdeploy.yml`. It is pinned by `unit/buildspec-structure-tests.jest.mjs` in `tests/postdeploy` and by one test in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` that checks it is the last block. If the prune spec adds a `pre_build` command after it, both tests change.
- `docs/developer/testing.md` was not edited (the prune spec owns it). It needs an entry for `tests/postdeploy` with the command `npm ci --include=dev` and `npm test`, and the note that the suites run on Linux only (`03` uses GNU `sed` and `grep -P`; the run helper's header says so).
- `--ignore-scripts` for the package's install (S2) is not added.
- The ISSUE.md link correction and the marker-comment note (PLAN.md Section 6.8) are open.

## Manual checks for the owner

- [ ] Push `dev` and `test` if the sandbox refused `git push` (it did not: push 1 and push 2 went through)
- [ ] Decide whether to wait or release the order if the order check stopped the run (it passed in run 2: nothing to decide)
- [ ] Promote `test` to `beta` and `main`; after each PostDeploy run there, confirm the `--- Testing Post-Deploy Scripts ---` section passed
- [ ] Carry out any AWS write a run showed to be needed (none is planned)
- [x] Update the `TODO.md` line for this spec. Suggested wording, replacing "fold into prune-tests-and-ensure-automation" (`TODO.md:10`): "own spec (D4), lands between the prune spec's phase 1 and phase 3; done on `test` when VERIFICATION.md shows the green run" (done by the owner, 2026-12-11)
