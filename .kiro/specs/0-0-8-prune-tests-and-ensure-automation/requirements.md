# Requirements Document

## Introduction

**Every test either runs in a pipeline stage that fails when the test fails, or is documented as a manual check, and every package is watched by Dependabot and a gating `npm audit`.** Today the Build stage runs every Lambda package's tests and production audit, but neither stops the build: both lines sit in the middle of a multi-line command entry, and CodeBuild judges the entry by its last command. The test stage's recent Build runs passed with `auth-function` reporting one failed test. Other gaps: several test files run nowhere, six whole suites are skipped, the dev-only test packages are not audited or linted, and the Dependabot npm entry points at a directory with no `package.json`.

This feature lands in two phases, with the separate spec `0-0-8-revive-postdeploy-tests` (revive) between them. Phase 1 makes the Build loops fail on test and production-audit failures, fixes the one test that fails only in CodeBuild, deletes one timing-based test, and proves the gate with one red probe run on the test stage. Phase 3 prunes dead and duplicate tests through a coverage map, lets Lambda packages discover `*.jest.mjs`, renames `tests/kiro-skills` to `tests/repo-checks` and runs it and the Python unit tests in Build, lints the packages outside the Lambda functions, adds an all-scope `npm audit` gate, replaces the Dependabot config, adds a release-time check for the two pinned CDN scripts, adds a guard test that keeps all of this true, and rewrites `docs/developer/testing.md`. Agents run both phases end to end on `dev` and `test`.

See [ISSUE.md](ISSUE.md) for the problem report (background only) and [PLAN.md](PLAN.md) for the evidence and the locked decisions L1 to L23 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ. The plan is locked. Six owner decisions made after the lock, OD1 to OD6, are recorded in the decisions table below; where one changes a locked decision, the owner decision applies. Revive's plan is [../0-0-8-revive-postdeploy-tests/PLAN.md](../0-0-8-revive-postdeploy-tests/PLAN.md) (locked, decisions D1 to D16).

Code references below were re-checked against `dev` at `6714bc0` on 2026-12-10. Where a line number differs from PLAN.md, the requirement uses the current line and the difference is listed under "Differences from PLAN.md".

### Guiding constraints

1. **Two phases, revive between them** (L4). Each requirement names its phase. Phase 1 changes only `buildspec.yml` and three Lambda test files. Phase 3 does everything else and builds on what revive delivered.
2. **Fail closed, one line at a time.** Each gating command inside a multi-line entry gets its own `|| exit 1`, as the lint line already does. No `set -e`. `npm audit fix --force --omit=dev` stays non-gating (L17).
3. **No silent coverage loss.** A skipped or deleted test is removed only after the coverage map gives it a disposition (L6).
4. **No infrastructure or runtime change.** No change to `template.yml`, `template-openapi-spec.yml`, IAM, the pipeline, any upstream Atlantis template, or deployed runtime code. Changes are buildspecs, test files, Jest and ESLint configs, `package.json` and lockfiles of test tooling, `.github/dependabot.yml`, a skill, and documentation.
5. **Respect revive's ownership** (L2). Revive owns `tests/postdeploy/` and its buildspec block. This spec adds lint, audit, and `--ignore-scripts` on top of revive's result, and updates revive's pinning tests in the same commit.
6. **Existing conventions.** Workspace test rules (new tests are Jest `*.jest.mjs`; no test runs `npm test`; timeouts on anything that spawns a process), `// >!` and `# >!` security comments, the Markdown documentation standard, the application changelog convention, and 2-space indentation.
7. **Unattended on `dev` and `test` only** (L1). Read-only AWS. No `.env` value in any record.

### Decisions carried forward from PLAN.md, and owner decisions since

| # | Decision (PLAN.md Section 9) | Requirements |
|---|------------------------------|--------------|
| L1 | Autonomous execution on `dev` and `test`; read-only AWS; `.env` values by name only; loop, cap, and human-only tasks carried into requirements and tasks | 18, 19, 21 |
| L2 | Revive owns `tests/postdeploy/` and its block; this spec owns everything else, including lint, audit, and `--ignore-scripts` for `tests/postdeploy` after revive | 11, 23 |
| L3 | Separate plans and specs | 1, 23 |
| L4 | Order: phase 1, then revive, then phase 3; phase 1 contents; requirements grouped by phase; a gate task between the phases | 1, 2, 3, 4 |
| L5 | Lambda packages and `tests/repo-checks` discover `*.test.js` and `*.jest.mjs` and run Jest with `--experimental-vm-modules`; the broken `*.jest.mjs` file is deleted no later than the `testMatch` change | 5, 7, 8, 15 |
| L6 | Coverage map, then delete the six skipped suites | 5, 6 |
| L7 | Rename `tests/kiro-skills` to `tests/repo-checks`, with exact pins and the guard test | 8, 17 |
| L8 | Repo checks (after the layer loop) and Python unit tests (before `write_release_version.py`) run in Build. **The repo-checks position is changed by OD3** | 9 |
| L9 | All-scope `npm audit` gates at `critical` and warns at `high` in all 12 packages; production audit stays `--omit=dev --audit-level=high` and gates; no dev-scope `audit fix` | 3, 12, 15 |
| L10 | One npm Dependabot block with 12 explicit directories and `group-by: dependency-name`; a weekly `github-actions` block; no `pip` block | 13, 20 |
| L11 | Report-only CDN check in `prepare-release` | 14 |
| L12 | Verifier package hosts ESLint for itself and `postdeploy-scripts`; `src/static` gets its own config; lint before tests in each PostDeploy block | 10, 11 |
| L13 | One red probe in phase 1, then reverted; structural guard on gating suffixes in phase 3 | 4, 15 |
| L14 | No new live suite; one unkeyed `server/discover` request after each green run | 18, 19 |
| L15 | At most 3 fix pushes for the whole spec; one empty-commit re-run for a flake counts; phase 1's two planned pushes do not | 19 |
| L16 | `no-undef` in the Lambda ESLint configs is a separate issue | 23 |
| L17 | `npm audit fix --force` after the tests and `npm install` in the function loop are a separate issue | 3, 23 |
| L18 | From revive D16: `npm ci --include=dev --ignore-scripts` for the three test packages; `tests/postdeploy` is linted and listed in `testing.md`; this spec fixes its ISSUE.md sibling link | 8, 9, 10, 11, 15, 17 |
| L19 | The guard test also covers revive's PostDeploy block by exact `cd` line | 15 |
| L20 | `tests/postdeploy` and `tests/repo-checks` each get their own exact-pinned ESLint, shared version, Lambda rule set, `eslint . --max-warnings 0`, run before the tests | 8, 9, 10, 11 |
| L21 | Delete the `cache-scenarios.test.js` timing test in the phase 1 gate commit | 2, 6 |
| L22 | `src/static` installs with `npm ci --include=dev --ignore-scripts` | 11, 15 |
| L23 | Phase 1 uses two pushes: gate and probe together (expected red), then the probe's revert (expected green) | 1, 4, 19 |
| OD1 | **Owner decision after PLAN.md was locked (2026-12-11), the same rule as revive's O2 = B.** Before each commit, scan the content the commit adds for the `.env` values that identify the account, the stage's resources, and the endpoint, and print only the variable name and file of a match, never the value. Names built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID` are written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build`. The scanned list is the one in revive's Requirement 11.6 | 18 |
| OD2 | **Owner decision (2026-12-11), answer D1 = A to design.md open point 1: adopt revive's O1 rule for this spec's pushes.** Before each push, after `git fetch origin`: if `origin/dev` has moved, fast-forward local `dev` when possible, otherwise merge `origin/dev` into `dev` with `--no-ff` and a message that starts with the Spec prefix. Never rebase. On a merge conflict, abort the merge and stop. Re-run the local gate after any merge or fast-forward that changed `dev`. A rejected push still stops the agent (L1, Requirement 18.2). `test` moves only with `git merge --ff-only dev`. Phase 3 work may be committed locally while revive is still pushing, on files revive does not change | 1, 4, 18, 19 |
| OD3 | **Owner decision (2026-12-11), answer D2 = A to design.md open point 2.** The repo-checks entry in Build runs directly after the Python unit tests and before `write_release_version.py` and the Function loop, not after the Layer loop, so that the Guard test sees the full source in Build | 9, 15, 19 |
| OD4 | **Owner decision (2026-12-11), option B to the open point on Syncs during Phase 1.** During Phase 1, if the Sync would bring any change to `application-infrastructure/buildspec.yml` from `origin/dev` into `dev`, the agent does not merge and does not push, records only the incoming commit SHAs and the paths they change, and stops and reports. Reason: Requirement 1.4 and revive's first-push check (revive Requirement 9.2) rely on the Gate commit being the only Phase 1 commit that touches `buildspec.yml` | 1, 19 |
| OD5 | **Owner decision (2026-12-11), option A to the open point on a green push 1.** If Phase 1 push 1 (Gate commit and Probe commit) comes back green, the gate did not work, and that is a stop-and-report condition, not a Fix push. The agent records the run in `VERIFICATION.md` (execution ID, CodeBuild build UUID, stage and phase statuses, the relevant log lines, no `.env` value), pushes nothing more, makes no Revert commit, does not revert any commit, does not edit `buildspec.yml`, and stops for the owner. Requirement 1.4 stays as worded. Reason: fixing the gate would need a second Phase 1 commit that touches `buildspec.yml`. This also narrows PLAN.md's "Phase 1 ends at the first `Succeeded` run that contains the gate commit" (L4, L23): a green push 1 does not end Phase 1 | 1, 4, 19, 21 |
| OD6 | **Owner decision (2026-12-11), answer to the stop at task 8.4.** Three skipped tests failed un-skipped and no active test ran the real code: **U1** `github-integration` 15.5.1 (the `Authorization: Bearer <token>` header sent by `models/github-api.js`), **U2** `multi-source-integration` 15.2.1 (a failing bucket gives `partialData` and `errors[0].source` from `S3Templates.list`), and **U3** `s3-integration` 15.6.2 (the three `IndexPriority` tag tests; the DAO never reads the tag, so the behavior does not exist). The owner decided: write real tests for U1 and U2 against the real code, mocking only at the boundary (the `fetch` layer for U1, the AWS SDK client for U2), and hand U3 off to `0-0-8-check-bucket-access-tag` with a short factual note in that spec's `ISSUE.md`. That note is the one edit allowed outside this spec's directory (it is under `.kiro/specs/`); it is staged by explicit path. The same rule applies to any other failing skipped test that no real test covers: a real test when the behavior exists in the code, a handoff note when the behavior does not exist and concerns bucket-tag access control, otherwise stop and report. A test that asserts only a literal defined in the test, or a behavior the code does not have, is dropped with the reason recorded. New tests created before task 9 are `*.test.js`, because the Lambda packages discover only that pattern until Requirement 7 | 6, 7, 23 |

### Additions beyond PLAN.md

Refinements made while writing these requirements, within the locked decisions. **The owner accepted all of them on 2026-12-11**, and the criteria they affect are final.

- **Phase 3 reaches `test` in one planned push**, which does not count toward the L15 cap, and the final commit (`CHANGELOG.md` and `VERIFICATION.md`) goes to `dev` only, as phase 1's record does (Requirements 1.8 and 19.5). PLAN.md does not say how many planned pushes phase 3 has.
- **The guard test also fails on a test-looking file outside every package** (Requirement 15.4). PLAN.md item 3 checks files inside packages; the deleted `tests/unit/models` file was outside all of them.
- **`src/static` and `tests/postdeploy-verify` lint with `--max-warnings 0`**, as the Lambda packages and L20 do (Requirement 10.5).
- **The verifier's lint reports results for every `postdeploy-scripts/*.js` file**, not skip them as outside its directory (Requirement 10.3).
- **`CONTRIBUTING.md`'s "Running Tests" section** (`:55-61`, "File Pattern: `*test.js`" and a root-level `npm test`) is stale and is pointed at `testing.md` (Requirement 17.8). PLAN.md does not list it.
- **`ARCHITECTURE.md` Build Pipeline step 2** (`:940`) is updated as well as the PostDeploy paragraph (Requirement 17.6).
- **Changelog categories and release range** are fixed here (Requirement 22): a `### Fixed` entry and a `### Changed` entry. The per-package loops arrived in `c5b2966` (2026-07-22), first released in v0.0.6.
- **`tests/repo-checks` pins** (Requirement 8.2): `fast-check` 3.23.2 (the version its lockfile resolves today; the major stays 3), and `jest` and `@jest/globals` at the version `tests/postdeploy-verify` pins (30.5.2 on 2026-12-10). `js-yaml` 4.3.2 and `eslint` as in Requirement 10.4.

### Differences from PLAN.md found in the code

- The Dependabot npm entry is at `.github/dependabot.yml:16-19`, not `:17-20`. A commented-out `github-actions` block sits at `:9-13`; the new block replaces it.
- In `src/static/tests/login-unverified-tests.jest.mjs` the copied DOM starts at `:28` and the copied script at `:50`, not `:24-44` and `:46`.
- The `atlantis-mcp:Allow` tag tests in `read-function/tests/integration/s3-integration.test.js` are the whole `describe('15.6.1 …')` block at `:21-99` (five tests), not `:36-65`.
- `ARCHITECTURE.md`'s PostDeploy `pre_build` paragraph is at `:928-931`; Build Pipeline step 2 is at `:940`.
- `docs/developer/release-process.md`'s gate-table row "Build tests … the Python script tests (not run by Build)" is at `:173`. `docs/developer/code-style.md:46` says the static site, `postdeploy-scripts`, and the `tests/` packages are not linted yet.
- `.env` holds no variable for the pipeline stack name. Requirement 18 allows reading that stack, but no step needs it.
- `git log origin/test..dev` already lists two commits of `0-0-8-pin-auth-page-cdn-script` (`205ce38`, `6714bc0`, `CHANGELOG.md` and that spec's records). They ride along in phase 1's push 1. Requirement 19.3 allows this because their test-stage verification is recorded in their own spec.
- `## v0.0.8 (unreleased)` in `CHANGELOG.md` has a placeholder line `- TODO` under it, which is intro text and stays.
- `tests/kiro-skills/package-lock.json` resolves `jest` 30.4.2, `@jest/globals` 30.4.1 (transitive), `fast-check` 3.23.2, and `js-yaml` 4.3.2. Requirement 8.2 raises `jest` and `@jest/globals` to the verifier's 30.5.2 and keeps the other two.

Found on 2026-12-11 while writing design.md. The criteria named below were corrected to match the locked intent:

- **`npm audit` with no scope flag skips dev dependencies in CodeBuild.** Both CodeBuild projects set `NODE_ENV=production`, and npm then defaults `omit` to `dev`. Measured in `tests/kiro-skills` with npm 12.2.0: `NODE_ENV=production npm audit` reports 0 findings, `NODE_ENV=production npm audit --include=dev` reports the 17 moderate findings that a plain `npm audit` reports locally. The all-scope lines of L9 therefore carry `--include=dev` (Requirements 12.2, 12.3, 15.6, 19.8).
- **ESLint 10 does not lint files outside the directory it runs in.** `eslint . ../../postdeploy-scripts` run from the verifier directory exits 2: ESLint 10 looks up the config from each file's directory and finds none for `postdeploy-scripts`, and with `--config` it ignores files outside the base path. Run from `application-infrastructure` with `--config tests/postdeploy-verify/eslint.config.js`, it lints both directories. The verifier's `lint` script is therefore not `eslint . --max-warnings 0` (Requirement 10.5).
- **A literal `xit(` also matches `process.exit(`**, which `read-function/tests/index.test.js:6` contains. The guard's skip check matches calls by token (Requirement 15.7).
- **The Build loops delete each Lambda package's `tests/` directory** (`rm -rf __tests__ tests coverage node_modules`, `buildspec.yml:86`, `:120`) before a repo-checks entry in the L8 position, after the Layer loop, would run. There the Guard test's file scans (Requirements 15.4 and 15.7) would find no Lambda test files. The owner moved the entry before the Function loop (OD3), so in Build the Guard test sees the full source (Requirements 9.2 and 15.3).
- **The Build source may have no `.git` directory** (a CodeCommit source artifact in the default `CODE_ZIP` format has none; not checked against the pipeline), so the Guard test finds `package.json` files and test files by walking the file system, not with `git ls-files` (Requirements 15.2 and 15.4).

Everything else PLAN.md cites matched: the loop lines (`buildspec.yml:79-100`, `:105-133`), `handler-event-dispatch.test.js:265`, `cache-scenarios.test.js:439-468`, `index.test.js:4-7`, the three `it.skip` lines (251, 397, 423), `load-page.mjs:17`, `resolve-and-render-spec.js:22-23`, `buildspec-and-wrapper-tests.jest.mjs:81-108`, the 12 `package.json` files, the `--listTests` counts (45, 2, 36, 200, 2, 12, 3, 2, static 15, verifier 16), and `python3 -m unittest discover` (`Ran 127 tests`, `OK`).

## Glossary

- **System**: this feature as a whole: buildspec, test, config, and package edits, the guard test, the Dependabot config, the skill step, documentation, the changelog entry, and the verification.
- **Implementing agent**: the agent that executes `tasks.md` unattended.
- **Owner**: the repository owner.
- **Revive**: the spec `0-0-8-revive-postdeploy-tests`. **Revive is finished** when `origin/dev` holds `.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md` and the newest pipeline execution that contains revive's last `0-0-8-revive-postdeploy-tests:` commit on `origin/test` ended `Succeeded`.
- **Phase 1**, **Phase 3**: the two parts of this spec (L4). Phase 3 work on files outside the Revive files may start after Phase 1 ends (OD2); the rest of Phase 3, and every Phase 3 push, waits until Revive is finished.
- **Revive files**: the files revive changes: everything under `application-infrastructure/tests/postdeploy/`, `application-infrastructure/buildspec-postdeploy.yml`, `application-infrastructure/tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`, `ARCHITECTURE.md`, `docs/admin-ops/post-deploy-verification.md`, `docs/developer/release-process.md`, `.kiro/skills/prepare-release/SKILL.md`, and `CHANGELOG.md` (revive's ride-along allowlist, revive Requirement 14.3).
- **Sync**: the step before each push that brings `origin/dev` into local `dev` by fast-forward or by a `--no-ff` merge commit (Requirement 19.4, OD2).
- **Spec prefix**: `0-0-8-prune-tests-and-ensure-automation:`, the start of every commit message in this spec.
- **Marker comment**: `# 0-0-8-prune-tests-and-ensure-automation`, placed on every buildspec entry this spec adds or edits.
- **Lambda packages**: the 8 packages under `application-infrastructure/src/lambda/`: `auth-function`, `cleanup-function`, `doc-indexer`, `read-function`, `s3-vectors-provisioner`, and the layers `doc-ai-common`, `search-common`, `tier-common`.
- **Test packages**: `application-infrastructure/tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks`.
- **Packages**: the 12 directories with a `package.json`: the Lambda packages, `src/static`, and the Test packages.
- **Function loop**, **Layer loop**: the multi-line `pre_build` entries in `buildspec.yml` at `:68-101` and `:105-133`.
- **Gate commit**: the phase 1 commit that adds the gating suffixes and the two test changes (Requirements 2 and 3).
- **Probe commit**, **Revert commit**: the phase 1 commits that add and remove `auth-function/tests/unit/gate-probe.test.js` (Requirement 4).
- **Local baseline**: per-package suite and test counts (passed, failed, skipped, total) from the local gate, used to judge CodeBuild results.
- **Fix push**: any push to `test` other than the planned pushes (phase 1 push 1 and push 2, and the one phase 3 push).
- **Coverage map**: the table in `VERIFICATION.md` that gives every removed or skipped test a disposition (Requirement 6).
- **Guard test**: the new file-reading Jest suite in `tests/repo-checks` (Requirement 15).
- **Pipeline**: the test-stage CodePipeline named by `PIPELINE_ARN` in `.env` (stages Source, Build, Deploy, PostDeploy; `SUPERSEDED` mode).
- **`VERIFICATION.md`**: `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/VERIFICATION.md`, with one record per phase.

## Requirements

### Requirement 1: Phases, landing order, and commit rules

**Phase:** both.

**User Story:** As the owner, I want this spec and revive to land in a fixed order with no unverified changes riding along, so that each pipeline run proves one thing.

#### Acceptance Criteria

1. THE System SHALL land in this order: Phase 1, then Revive, then Phase 3 (L4). `tasks.md` SHALL have a Phase 1 task group, a gate task that checks Revive is finished, and a Phase 3 task group.
2. EVERY commit of this spec SHALL have a message that starts with the Spec prefix, including the Revert commit and any empty re-run commit.
3. Phase 1 SHALL change only `application-infrastructure/buildspec.yml` (the Function loop and Layer loop entries), `auth-function/tests/unit/handler-event-dispatch.test.js`, `read-function/tests/unit/lambda/cache-scenarios.test.js`, the probe file `auth-function/tests/unit/gate-probe.test.js` (added and then removed), and files in this spec directory. Phase 1 SHALL NOT change `buildspec-postdeploy.yml` or anything under `tests/postdeploy`.
4. THE Gate commit SHALL be the only Phase 1 commit that touches `buildspec.yml`, so that revive's first-push check (revive D5) finds it by that path. IN every Sync from the start of Phase 1 up to and including the dev-only push of the Phase 1 record (Requirement 4.7), IF a commit that `origin/dev` would bring into `dev` changes `application-infrastructure/buildspec.yml`, THEN THE Implementing agent SHALL NOT merge or fast-forward, SHALL NOT push, SHALL record in `VERIFICATION.md` only the incoming commit SHAs and the paths they change, and SHALL stop and report (OD4). IF a completed Sync is found to have changed `buildspec.yml`, THEN THE Implementing agent SHALL push nothing, SHALL NOT reset or rewrite `dev` (Requirement 18.2), and SHALL record and stop the same way.
5. Phase 1 SHALL end at the first `Succeeded` Pipeline execution that contains the Gate commit and the Revert commit. A green run with the Probe file in the pushed tree SHALL NOT end Phase 1; it is the stop condition in Requirement 4.8 (OD5).
6. BETWEEN the end of Phase 1 and the time Revive is finished, THE Implementing agent SHALL push to `origin` only commits that change files under `.kiro/specs/`, and only to `dev`, and SHALL push nothing once a Phase 3 commit exists on local `dev`. Phase 3 work MAY be done and committed locally on `dev` in that window (OD2). A Phase 3 commit made before Revive is finished SHALL NOT change any of the Revive files, so that the Sync after Revive cannot conflict.
7. BEFORE the first Phase 3 commit that changes a Revive file, and before the first Phase 3 push, THE Implementing agent SHALL check that Revive is finished. IF it is not, THEN THE Implementing agent SHALL make and commit locally on `dev` the Phase 3 work that criterion 6 allows, push nothing, and stop with a report for the owner, who decides whether to wait or release the order. On resume, THE Implementing agent SHALL run the check again.
8. Phase 3 SHALL reach `test` in one planned push, followed only by Fix pushes if needed. The final commit with the `CHANGELOG.md` entry and the Phase 3 record SHALL be pushed to `dev` only.
9. EVERY commit SHALL be staged by explicit paths. No commit SHALL include `TODO.md`, `.env`, or files of another spec directory, except that the ISSUE.md link fix (Requirement 17.10) edits this spec's own `ISSUE.md`, and the one handoff note in `.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md` (Requirement 6.4, OD6) is staged by its explicit path. A Sync merge commit stages nothing of its own; it adds only content already on `origin/dev`.

### Requirement 2: Phase 1 test fixes

**Phase:** 1 (Gate commit).

**User Story:** As a maintainer, I want the known CodeBuild-only failure fixed and the one timing-based assertion removed in the same commit that turns the gate on, so that the gate never starts red for a known reason.

#### Acceptance Criteria

1. `auth-function/tests/unit/handler-event-dispatch.test.js:265` (`await handler(event, context = buildContext());`) SHALL declare its context the way the other tests in the file do (`const context = buildContext();`, for example at `:253`), with no other change to that test.
2. THE test "should be faster on cache hit than cache miss" (`read-function/tests/unit/lambda/cache-scenarios.test.js:440-466`) SHALL be deleted. `describe('Cache Performance')` (`:439`) and its other test, "should handle concurrent requests efficiently" (`:468`), SHALL stay.
3. BOTH changes SHALL be in the Gate commit (L21).
4. AFTER the changes, THE local test run SHALL report `auth-function` 45 suites and 559 tests with 0 failed, and `read-function` 194 passed and 6 skipped of 200 suites, 2354 passed and 115 skipped tests, with 0 failed. IF the counts at implementation differ from these, THEN THE Implementing agent SHALL use the measured counts as the Local baseline and record the difference.
5. THE Phase 1 record SHALL state the deletion and its reason: the test measures the mock's own 100 ms delay with `Date.now()` and checks no product behavior.

### Requirement 3: Build-loop gate

**Phase:** 1 (Gate commit).

**User Story:** As the owner, I want a failing Lambda test or a high production advisory to stop the Build stage, so that a regression in a security-relevant suite cannot deploy.

#### Acceptance Criteria

1. IN both the Function loop and the Layer loop, `NODE_ENV=test npm test` SHALL become `NODE_ENV=test npm test || exit 1`.
2. IN both loops, `npm audit --omit=dev --audit-level=high` SHALL become `npm audit --omit=dev --audit-level=high || exit 1`. The audit level SHALL stay `high` (L9).
3. EACH changed line SHALL carry a Marker comment, written as a `# >!` comment that says a mid-block command fails the build only through its `|| exit 1`.
4. `npm run lint || exit 1` SHALL stay before the tests in both loops.
5. `npm audit fix --force --omit=dev` and `npm install --include=dev` in the Function loop SHALL stay unchanged and non-gating (L17).
6. THE Gate commit SHALL make no other change to `buildspec.yml`.
7. WHEN `npm test`, `npm run lint`, or the production audit exits non-zero for a package, THE loop entry SHALL exit non-zero, so CodeBuild fails `PRE_BUILD` at that package and does not process later packages.

### Requirement 4: Gate probe and revert

**Phase:** 1 (push 1 and push 2).

**User Story:** As the owner, I want one deliberate red run that shows the gate stops the build, followed by a green run, so that the gate is proven in CodeBuild and not only by reading the buildspec.

#### Acceptance Criteria

1. THE Probe commit SHALL add `auth-function/tests/unit/gate-probe.test.js` with one test that fails on a plain assertion. The file SHALL pass `npm run lint` in `auth-function`, and SHALL be a `*.test.js` file, because `*.jest.mjs` discovery lands in Phase 3 (L5).
2. Push 1 SHALL carry the Gate commit and the Probe commit together. The pushed SHA is the Probe commit (L23), or the Sync merge commit on top of it when `origin/dev` moved (OD2).
3. Push 1 SHALL count as proof of the gate only WHEN all of these hold: Build fails in `PRE_BUILD` and `BUILD` does not run; the log shows `Processing function: application-infrastructure/src/lambda/auth-function/`, its lint line, `Test Suites: 1 failed, 45 passed, 46 total`, and `Tests: 1 failed, 559 passed, 560 total` (or the Local baseline plus one failing suite and test), with `gate-probe.test.js` the only failing suite; there is no `Processing function:` line for `cleanup-function` and no `Processing layer:` line; Deploy and PostDeploy do not run.
4. Push 2 SHALL carry the Revert commit, created with `git revert --no-commit <probe-sha>` and committed with a message that starts with the Spec prefix.
5. Push 2 SHALL be expected green: every Lambda package's `Test Suites:` and `Tests:` lines equal the Local baseline with 0 failed, every production audit line passes, and the Pipeline ends `Succeeded`.
6. THE Layer loop's suffix SHALL NOT be probed in CodeBuild. Requirement 15.6 checks it structurally.
7. AFTER Phase 1 ends, THE Phase 1 record in `VERIFICATION.md` SHALL be committed and pushed to `dev` only, with no `test` run.
8. **Unexpected green (OD5).** IF push 1, or a Fix push that is expected red in the push 1 way (Requirement 19.10), comes back green, meaning the Build action ends `Succeeded` or `batch-get-builds` shows `PRE_BUILD` `SUCCEEDED` while the Probe file is in the pushed tree, THEN the gate did not work, and THE Implementing agent SHALL stop and report. IT SHALL record in `VERIFICATION.md` the execution ID, the CodeBuild build UUID (the part of the build ID after the `:`, because the project name is built from `.env` values), the execution, stage, and `PRE_BUILD` and `BUILD` statuses, and the relevant log lines (`auth-function`'s `Processing function:`, lint, `Test Suites:`, and `Tests:` lines, and the next `Processing …` line if there is one), handled as in Requirement 18.9 and with no `.env` value. IT SHALL leave the record uncommitted, SHALL push nothing more, SHALL make no stage-health request, SHALL NOT make the Revert commit or revert any other commit, and SHALL NOT edit `buildspec.yml`. Such a run SHALL NOT count as a Fix push (Requirement 19.11) and SHALL NOT end Phase 1 (Requirement 1.5). Requirement 1.4 is unchanged: the owner decides what happens next.

### Requirement 5: Remove dead and duplicate test files

**Phase:** 3.

**User Story:** As a maintainer, I want files that look like tests but never run, or only duplicate a running test, removed, so that the test tree shows what is actually checked.

#### Acceptance Criteria

1. THE System SHALL delete `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` (an older copy of `read-function/tests/unit/models/s3-templates-or-condition.test.js`) and the then-empty `application-infrastructure/tests/unit/` tree.
2. THE System SHALL delete `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` in the same commit as the `testMatch` change of Requirement 7, or earlier (L5). Its `.test.js` twin stays.
3. THE System SHALL delete `read-function/tests/fix-service-mocks.js` and `read-function/tests/integration/fix-integration-tests.js`.
4. THE System SHALL delete `read-function/tests/performance/lambda-performance.test.js` and remove `'/tests/performance/'` from `testPathIgnorePatterns` in the 7 Lambda `jest.config.js` files that list it.
5. THE System SHALL remove the `process.exit(0)` block at `read-function/tests/index.test.js:4-7` (`:3` is the `Testing Against Node version` log line and stays). The suite's own Node-version assertion SHALL stay.
6. THE System SHALL remove `.skip` from the three `it.skip` tests in `read-function/tests/unit/models/s3-templates-dao.test.js` (`:251`, `:397`, `:423`), and the suite SHALL pass with 23 of 23 tests.
7. `VERIFICATION.md` SHALL record, for each deleted file, the evidence for deleting it (duplicate, broken, one-off script, never run).

### Requirement 6: Coverage map for the skipped suites

**Phase:** 3.

**User Story:** As the owner, I want every skipped test accounted for before its file is deleted, so that no behavior loses its only test (L6).

#### Acceptance Criteria

1. BEFORE deleting the six `describe.skip` suites in `read-function` (`tests/integration/multi-source-integration.test.js`, `caching-integration.test.js`, `s3-integration.test.js`, `github-integration.test.js`, `rate-limiting-integration.test.js`, and `tests/unit/lambda/rate-limiting.test.js`), THE Implementing agent SHALL write the Coverage map in `VERIFICATION.md`, with one row for every `it` or `test` in those suites (112 at design time) and the result of running each test un-skipped.
2. THE Coverage map SHALL give each `it` or `test` exactly one disposition:
   - **covered**: an active test that runs the real code asserts the same behavior. The row names the file and full test title. A test that mocks the function under test and asserts the mock's own return value is not a covering test (OD6).
   - **new real test**: no active test ran the real code. The agent wrote an active test that runs the real code and mocks only at the boundary: the `fetch` layer for the GitHub DAO, the AWS SDK client for the S3 DAOs, `AWS.dynamo` for the rate limiter. The row names the new file and test title.
   - **moved**: no active test covers it, it passes un-skipped, and it asserts real behavior. It moves into the active CommonJS `*.test.js` counterpart and passes there.
   - **handed off**: it asserts behavior that belongs to another spec (Criterion 3).
   - **dropped**: it asserts only a literal defined in the test, a retired API, a behavior the code does not have, or the behavior of a dependency; or it contradicts behavior an active test asserts, or it measures wall-clock time. The row records the reason and, where one exists, the active test for the current behavior.
3. A failing skipped test with no active counterpart that runs the real code SHALL get a **new real test** when the behavior exists in the code, and a **handed off** note when the behavior does not exist and concerns bucket-tag access control (`atlantis-mcp:Allow`, `atlantis-mcp:IndexPriority`). Otherwise THE Implementing agent SHALL record it as "uncovered, fails", SHALL NOT delete its suite, and SHALL stop and report with options.
4. THE `atlantis-mcp:Allow` tag tests in `s3-integration.test.js` (`describe('15.6.1 …')`, `:21-99`) SHALL be handed off to `0-0-8-check-bucket-access-tag`, recorded in the Coverage map. THE `atlantis-mcp:IndexPriority` tag tests (`s3-integration` 15.6.2 and `multi-source-integration` 15.2.5 "should discover namespaces from IndexPriority tag in each bucket") SHALL be handed off to the same spec (OD6), with a short factual note in its `ISSUE.md` listing the cases and stating that the DAO does not read the tag. Rate-limit behaviors that `0-0-8-rate-limit-record-shared-across-tiers` will change SHALL be handed off to that spec, judged from its `ISSUE.md` or `PLAN.md` read only. THE System SHALL NOT edit any other spec directory, and SHALL NOT edit the rate-limit spec's directory.
5. THE Coverage map SHALL also list the Phase 1 timing test (Requirement 2.2) as dropped, so every removed test is in one place.
6. THE Implementing agent SHALL check each new real test by breaking the behavior it asserts (for example removing the header, or swallowing the bucket error), seeing the test fail, and restoring the code with no remaining diff in the code under test, and SHALL record each check in `VERIFICATION.md`. New tests created before Requirement 7 takes effect SHALL be `*.test.js`.
7. AFTER the Coverage map is written with every row dispositioned, THE System SHALL delete the six files. No owner review is required.

### Requirement 7: Lambda packages discover `*.jest.mjs`

**Phase:** 3.

**User Story:** As a developer, I want a new `*.jest.mjs` test in a Lambda package to run, so that the workspace rule for new tests and the build agree (L5).

#### Acceptance Criteria

1. THE `testMatch` of each of the 8 Lambda `jest.config.js` files SHALL contain both `**/tests/**/*.test.js` and `**/tests/**/*.jest.mjs`.
2. THE `test` script of each Lambda `package.json` SHALL be `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, followed by `--passWithNoTests` in the 4 packages whose script has it today (`s3-vectors-provisioner` and the three layers).
3. Existing `*.test.js` files SHALL NOT be renamed.
4. AFTER the change, each Lambda package's suite and test counts SHALL equal its count before the change, minus the tests deleted by Requirements 5 and 6, plus the tests un-skipped by Requirement 5 and the new and moved tests of Requirement 6, with 0 failed.
5. `doc-ai-common/smoke/doc-ai-smoke.jest.js` SHALL stay undiscovered.

### Requirement 8: Rename `tests/kiro-skills` to `tests/repo-checks`

**Phase:** 3.

**User Story:** As a maintainer, I want the repository-check package named for what it holds and pinned like the other test packages, so that it can host the guard test and run in Build (L7, L18, L20).

#### Acceptance Criteria

1. THE System SHALL move `application-infrastructure/tests/kiro-skills` to `application-infrastructure/tests/repo-checks` with `git mv`, and SHALL set the package name to `repo-checks` in `package.json` and `package-lock.json`.
2. EVERY dev dependency SHALL be pinned to an exact version: `jest` and `@jest/globals` at the version `tests/postdeploy-verify` pins at implementation (`30.5.2` on 2026-12-10), `fast-check` `3.23.2`, `js-yaml` `4.3.2`, and `eslint` at the version shared by the Test packages (Requirement 10.4). `@jest/globals` and `eslint` are new entries. THE `minimatch` override SHALL stay.
3. THE package SHALL use the L5 pattern: `testMatch` covers `**/*.test.js` and `**/*.jest.mjs`, and `test` is `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`. `skill-format-conformance.property.test.js` keeps its name.
4. THE System SHALL update every tracked reference to `tests/kiro-skills` outside `.kiro/specs/` and released `CHANGELOG.md` sections, including `.kiro/skills/prepare-release/SKILL.md:36`, `docs/developer/release-process.md:43` and `:144` (as revive left it), and the header comment at `skill-format-conformance.property.test.js:33`.
5. AFTER the rename, `git grep -n "tests/kiro-skills"` SHALL match nothing outside `.kiro/specs/` and released `CHANGELOG.md` sections.
6. THE skill-format test SHALL pass after the rename, with its 4 tests.

### Requirement 9: Repo checks and Python unit tests in the Build stage

**Phase:** 3.

**User Story:** As the owner, I want the repository checks and the release-script tests to run before the stack deploys, so that a broken skill, config, or release script stops the build (L8).

#### Acceptance Criteria

1. `buildspec.yml` `pre_build` SHALL run, as one list item before `python3 application-infrastructure/build-scripts/write_release_version.py` (`:60`): `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'`.
2. `buildspec.yml` `pre_build` SHALL run, directly after the Python unit tests item and before `write_release_version.py` and the Function loop (OD3), as separate list items in this order: `cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/repo-checks"`; `npm ci --include=dev --ignore-scripts`; `npm run lint`; `NODE_ENV=test npm test`; the two all-scope audit lines (Requirement 12.2); `rm -rf node_modules`; `cd "$CODEBUILD_SRC_DIR"`.
3. EACH new entry SHALL carry a Marker comment. THE `--ignore-scripts` line SHALL carry a `# >!` comment saying install scripts are disabled because dev tools run with the Build role's credentials.
4. THE `rm -rf node_modules` step SHALL keep the repo-checks `node_modules` out of the Build artifact (`application-infrastructure/**/*`).
5. WHEN the Python tests or any repo-checks step fails, THE Build SHALL fail in `PRE_BUILD` before `write_release_version.py`, the Function loop, and any `generate-put-ssm.py` call. The Phase 3 run SHALL confirm the green path (Requirement 19.8). No red probe is run for these entries.
6. BECAUSE the repo-checks entry runs before the Function loop, every Lambda package's `tests/` directory SHALL still exist when the Guard test runs in Build (OD3).

### Requirement 10: Lint outside the Lambda packages

**Phase:** 3.

**User Story:** As a maintainer, I want the static site, the post-deploy scripts, and the Test packages linted with the same rules as the Lambda packages, so that style and unused-code errors are caught everywhere (L12, L20).

#### Acceptance Criteria

1. `src/static` SHALL gain an `eslint.config.js` with the Lambda rule set, browser globals for `public/**`, and `no-var` off for `public/js/**`, so that `public/js/password-validator.js` and other served code do not change. THE System SHALL fix the remaining findings in test files, including the unused `basename` import at `tests/helpers/load-page.mjs:17`, without changing any assertion.
2. `tests/postdeploy-verify` SHALL gain an exact-pinned `eslint` and an `eslint.config.js` (`export default`) that lints the package and `postdeploy-scripts/*.js` (`application-infrastructure/postdeploy-scripts`), with `no-console` off for the scripts and a comment saying why.
3. THE verifier's `npm run lint` SHALL report results for every `postdeploy-scripts/*.js` file and SHALL NOT report any of them as ignored. Findings in `postdeploy-scripts` SHALL be fixed without changing what the scripts output or publish.
4. `tests/postdeploy` and `tests/repo-checks` SHALL each gain an exact-pinned `eslint` and an `eslint.config.js` with the Lambda rule set (`export default` in the ESM `tests/postdeploy`; `module.exports` in `tests/repo-checks`, which has no `type` field). ALL three Test packages SHALL pin the same `eslint` version, equal to the version the Lambda lockfiles resolve at implementation (`10.14.0` on 2026-12-10).
5. THE `lint` script in `src/static`, `tests/postdeploy`, and `tests/repo-checks` SHALL be `eslint . --max-warnings 0`. THE `lint` script in `tests/postdeploy-verify` SHALL be `cd ../.. && eslint --config tests/postdeploy-verify/eslint.config.js --max-warnings 0 tests/postdeploy-verify postdeploy-scripts`, because ESLint 10 does not lint files outside the directory it runs in (see "Differences from PLAN.md found in the code"). `npm run lint` SHALL exit 0 in each package.
6. Findings in revive's files SHALL be fixed without changing what any test asserts (L2).
7. Lockfiles SHALL be regenerated with `npm install` once, then used with `npm ci`.
8. Inline `<script>` blocks in the HTML pages SHALL stay unlinted, and no ESLint plugin SHALL be added.
9. `npm run lint` SHALL run after each package's install and before its tests, in its own buildspec block (Requirements 9.2 and 11).

### Requirement 11: PostDeploy `pre_build` blocks, on top of revive

**Phase:** 3.

**User Story:** As the owner, I want each PostDeploy package to install without scripts, lint, test, and audit in its own block, so that the stage that publishes the site gates on all of them (L12, L18, L20, L22).

#### Acceptance Criteria

1. Revive will have delivered (revive Sections 6.1, 6.5, 6.8): `tests/postdeploy/package.json` and `package-lock.json` (ESM, exact dev-only pins, `*.jest.mjs` suites); a last PostDeploy `pre_build` block of `- echo "--- Testing Post-Deploy Scripts ---"`, `- cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"`, `- npm ci --include=dev`, `- NODE_ENV=test npm test`, `- cd "$CODEBUILD_SRC_DIR"`, after the verifier's block, with no lint, audit, or Marker comment; and two tests that pin the block, revive's `buildspec-structure` suite in `tests/postdeploy` and a cross-guard in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`. Phase 3 SHALL plan against the block, package, and tests as they are on `origin/test` when Revive is finished. IF they differ from this description, THEN THE Implementing agent SHALL work against what is on `origin/test` and record the difference.
2. THE `src/static` block SHALL become, in order: its `cd`; `npm ci --include=dev --ignore-scripts` (replacing `npm install --include=dev`, L22); `npm run lint`; `NODE_ENV=test npm test`; the unchanged `npm audit fix --force --omit=dev` and `npm audit --omit=dev --audit-level=high`; the two all-scope audit lines; `cd "$CODEBUILD_SRC_DIR"`.
3. THE verifier block SHALL become, in order: its `cd`; `npm ci --include=dev --ignore-scripts`; `npm run lint`; `NODE_ENV=test npm test`; the two all-scope audit lines; `cd "$CODEBUILD_SRC_DIR"`.
4. Revive's block SHALL become, in order: revive's unchanged `echo` and `cd` lines; `npm ci --include=dev --ignore-scripts`; `npm run lint`; `NODE_ENV=test npm test`; the two all-scope audit lines; `cd "$CODEBUILD_SRC_DIR"`.
5. THE block order SHALL stay `src/static`, `tests/postdeploy-verify`, `tests/postdeploy`, and the last `pre_build` command SHALL stay `cd "$CODEBUILD_SRC_DIR"`.
6. EACH edited block SHALL carry a Marker comment, including revive's block. EACH `--ignore-scripts` line SHALL carry a `# >!` comment as in Requirement 9.3.
7. IN the same commit as these buildspec edits, `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` SHALL be updated so that: each install is found as the first install command after its own block's `cd` line, not by a first-match search over `pre_build` (today `:83`, `:88`, and `:98`); the verifier's order is install, lint, tests (today `:102`); and the checks that the last command is `cd "$CODEBUILD_SRC_DIR"` (`:103`) and that the static tests run before the verifier's (`:106-108`) stay.
8. IN the same commit, revive's `buildspec-structure` suite and the cross-guard SHALL be updated to the sequence in criterion 4. The cross-guard SHALL keep its exact-string `cd` match and its position check (after the verifier's tests, last block in `pre_build`).
9. THE System SHALL NOT change any other line of revive's block, the `build` phase, or the scripts' order.

### Requirement 12: `npm audit` policy

**Phase:** 3 (the production gate in Build is Phase 1, Requirement 3.2).

**User Story:** As the owner, I want every package's full dependency tree checked, gating on critical advisories and warning on high ones, so that a compromised dev tool cannot run unnoticed with pipeline credentials (L9).

#### Acceptance Criteria

1. THE production-scope line SHALL stay `npm audit --omit=dev --audit-level=high` and SHALL gate in the Lambda loops (from Phase 1) and in the `src/static` block.
2. ALL 12 Packages SHALL run two all-scope audit lines: `npm audit --include=dev --audit-level=critical`, which gates, and `npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"`, which only warns. `--include=dev` is required because `NODE_ENV=production` makes a plain `npm audit` skip dev dependencies.
3. INSIDE the Function loop and the Layer loop, the critical line SHALL end with `|| exit 1`, and both lines SHALL come after `NODE_ENV=test npm test || exit 1` and before `rm -rf __tests__ tests coverage node_modules`, so that dev dependencies are still installed.
4. AS separate list items (PostDeploy blocks and the repo-checks entry), the critical line SHALL come after the package's tests.
5. THE System SHALL NOT add `npm audit fix` for dev scope.
6. BEFORE the Phase 3 push, the local all-scope audit SHALL report 0 critical in every Package. IF a critical advisory exists, THEN THE Implementing agent SHALL stop and report it rather than add an override.

### Requirement 13: Dependabot configuration

**Phase:** 3.

**User Story:** As the owner, I want Dependabot to propose version updates for every package and for the pinned GitHub Actions, so that updates arrive without waiting for an audit failure (L10).

#### Acceptance Criteria

1. `.github/dependabot.yml` SHALL replace the npm entry for `/application-infrastructure/src/` (`:16-19`) with one `npm` block: `schedule: interval: "weekly"`, one group using `group-by: dependency-name`, and a `directories` list of exactly the 12 Package paths, each starting `/application-infrastructure/` (PLAN.md Section 6.7).
2. THE file SHALL have a `github-actions` block for `/` with a weekly schedule, replacing the commented-out block at `:9-13`.
3. THE file SHALL have no `pip` block.
4. THE file SHALL parse as YAML with `version: 2`.

### Requirement 14: Release-time check of the pinned CDN scripts

**Phase:** 3.

**User Story:** As the owner, I want each release to report newer versions and advisories for Redoc and `amazon-cognito-identity-js`, so that the two CDN pins are not forgotten (L11).

#### Acceptance Criteria

1. `.kiro/skills/prepare-release/SKILL.md` SHALL gain a report-only step that reads the pinned versions from `postdeploy-scripts/resolve-and-render-spec.js` (`REDOC_VERSION`, `:22`) and from the Cognito SDK tag on the auth pages under `src/static/public/`, without hard-coding them.
2. THE step SHALL run `npm view redoc version`, `npm view amazon-cognito-identity-js dist-tags`, and a read-only `gh api` advisories query for each package, and SHALL report newer releases and advisories.
3. THE step SHALL NOT edit any file. THE allow-list in the skill's step 4 SHALL NOT change. A bump SHALL be described as going into the next verify pass, following `docs/developer/api-reference-page.md` and `docs/developer/static-site-cdn-scripts.md`.
4. THE edited `SKILL.md` SHALL pass the skill-format test in `tests/repo-checks`.

### Requirement 15: Guard test

**Phase:** 3.

**User Story:** As a maintainer, I want a test that fails when a package, test file, or gating line drifts out of the pipeline, so that this spec's result stays true after it ships (L13, L19).

#### Acceptance Criteria

1. THE System SHALL add a Jest `*.jest.mjs` Guard test in `tests/repo-checks`, with a header comment that has a `Validates:` line naming this spec's requirements. IT SHALL read files only, SHALL NOT spawn a process or use the network, and SHALL NOT run any test runner. IT SHALL run every check on the full source in the local gate, in `prepare-release`, and in Build, where it runs before the Lambda loops delete any `tests/` directory (OD3).
2. THE Guard test SHALL assert that every `package.json` in the repository outside `node_modules` is in the Dependabot npm `directories` list, and that every listed directory has a `package.json`. IT SHALL find files by walking the file system from the repository root, skipping `node_modules`, `.git`, and other dot-directories except `.github` and `.kiro`.
3. THE Guard test SHALL assert that each Package runs where this spec puts it, matched by its exact `cd` line: the Lambda packages through the Function loop and Layer loop globs; the Python unit tests and then `tests/repo-checks` in `buildspec.yml` `pre_build`, both before `write_release_version.py` and the Function loop entry (OD3); and `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy`, in that order, in `buildspec-postdeploy.yml` `pre_build`. A substring match on `tests/postdeploy` SHALL NOT count, because it also matches `postdeploy-verify` (L19).
4. THE Guard test SHALL assert that every file named `*.test.js`, `*.test.mjs`, `*.jest.mjs`, or `*.jest.js` outside `node_modules` is inside a Package, matches that package's Jest `testMatch`, and is not excluded by its `testPathIgnorePatterns`, or is in an allowlist. THE allowlist SHALL give each entry its command and trigger, and SHALL hold only `doc-ai-common/smoke/doc-ai-smoke.jest.js` at the end of this spec.
5. THE Guard test SHALL assert that every Lambda package and `tests/repo-checks` matches both `*.test.js` and `*.jest.mjs`, and that its `test` script uses `--experimental-vm-modules`.
6. THE Guard test SHALL assert that, in every multi-line buildspec command entry, each `npm test`, `npm run lint`, `npm audit --omit=dev --audit-level=high`, `npm audit --include=dev --audit-level=critical`, and `unittest` line ends with `|| exit 1`, and that the only `npm audit` line with another fallback is the all-scope `--include=dev --audit-level=high` line ending in `|| echo "WARN`. EVERY all-scope `npm audit` line in either buildspec SHALL carry `--include=dev`.
7. THE Guard test SHALL assert that no file outside the allowlist contains a call `describe.skip(`, `it.skip(`, `test.skip(`, `xit(`, or `xdescribe(`, matched as a token (not preceded by a letter, digit, `_`, `$`, or `.`), so that `process.exit(` does not match.
8. THE Guard test SHALL assert that any `requirements*.txt` found by the same walk is covered by a `pip` entry in `dependabot.yml`.
9. THE Guard test SHALL assert that `src/static`, `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks` each install with `npm ci --include=dev --ignore-scripts`, found after that package's own `cd` line.
10. EACH check SHALL be shown to fail on a small inline fixture (for example a buildspec entry without `|| exit 1`, a `package.json` path missing from the list, a stray `it.skip(`), so that the Guard test cannot pass on empty input. EACH failure message SHALL name the file, the rule, and `docs/developer/testing.md`.
11. THE Guard test SHALL parse YAML with the package's pinned `js-yaml` and SHALL resolve the repository root by relative path, as the skill-format test does.

### Requirement 16: Login page test uses the real page

**Phase:** 3.

**User Story:** As a maintainer, I want the unverified-login tests to load the real login page, so that they fail when the page changes.

#### Acceptance Criteria

1. `src/static/tests/login-unverified-tests.jest.mjs` SHALL load `public/login/index.html` with `loadPage` and run it with `executePageScripts` from `tests/helpers/load-page.mjs`, instead of the copied DOM (`:28`) and copied script (from `:50`).
2. THE suite SHALL keep its 12 behaviors and SHALL install the Cognito SDK mock before running the page scripts, as `auth-pages-sdk-gate.jest.mjs` does.
3. THE suite SHALL restore timers, mocks, and the globals it sets after each test.
4. `tests/helpers/load-page.mjs` SHALL change only to remove the unused import (Requirement 10.1).

### Requirement 17: Documentation

**Phase:** 3.

**User Story:** As a developer, admin, or maintainer, I want the docs to say where each test runs and what gates the build, so that I do not follow stale commands (AGENTS.md section 9).

#### Acceptance Criteria

1. `docs/developer/testing.md` SHALL be rewritten per Package: test location, local command, pipeline stage, lint, audit lines, and install flags. IT SHALL also cover the Python unit tests and their command; the Guard test and its allowlist; the doc-ai smoke test as a manual check with its command and trigger; `tests/postdeploy` with its command and the Linux-only note; that new tests are `*.jest.mjs` in every package; the CodeBuild rule that a command inside a multi-line entry gates only with `|| exit 1`; and the audit policy, including the `overrides` route for a critical advisory with no fix (`npm audit` has no dismissal mechanism).
2. THE rewritten `testing.md` SHALL NOT mention `application-infrastructure/src/.nvmrc`, `npm install` from `application-infrastructure/src/`, `npm run test:unit`, `test:integration`, `test:performance`, `lambda/read/tests` paths, or "four Lambda functions".
3. `docs/developer/release-process.md` SHALL be updated: the suite list at `:43` and the override table at `:144` for the rename; the "Build tests" gate row at `:173`, which SHALL no longer say Build cannot stop the Python script tests; the audit policy; and the CDN check.
4. `.kiro/skills/prepare-release/SKILL.md` SHALL use `application-infrastructure/tests/repo-checks` in its suite table (`:36`) and SHALL carry the CDN step (Requirement 14).
5. `docs/developer/documentation-semantic-search.md` (gated smoke test section, `:130` onward) and `DEPLOYMENT.md` (`:258-281`) SHALL say when to run the smoke test: after changes to `doc-ai-common`'s embedding or vector-store code or to its `@aws-sdk/client-s3vectors` version, run by the owner.
6. `ARCHITECTURE.md` SHALL describe the three PostDeploy `pre_build` packages with lint and audit (`:928-931`), and Build Pipeline step 2 (`:940`) SHALL say that Pre-build also runs the Python unit tests and the repo checks, and that tests and audits gate.
7. `docs/developer/code-style.md` SHALL replace the statement at `:46` with the actual lint scope: the Lambda packages, `src/static`, `postdeploy-scripts`, and the three Test packages, and where each is linted.
8. `CONTRIBUTING.md`'s test pattern and "Running Tests" section (`:55-61`) SHALL point to `docs/developer/testing.md` and SHALL NOT give a repository-wide `npm test` or the `*test.js` pattern as the only file pattern.
9. THE Implementing agent SHALL check `docs/admin-ops` and `docs/end-user` for statements this change makes untrue, edit only those statements, and record the check in `VERIFICATION.md`.
10. `ISSUE.md`'s sibling links SHALL point to `../0-0-8-revive-postdeploy-tests/ISSUE.md` (revive S3). No other ISSUE.md text SHALL change.
11. ALL edited Markdown SHALL follow the Markdown documentation standard: one H1, no skipped heading level, a language on every code fence, relative links that resolve.

### Requirement 18: Agent authority and secrets

**Phase:** both.

**User Story:** As the owner, I want agents to run this spec without me, within limits that keep secrets and shared environments safe (L1, L14, OD1).

#### Acceptance Criteria

1. THE Implementing agent SHALL be allowed, without asking, to commit on `dev`, make the Sync on `dev` (Requirement 19.4), push `dev` to `origin`, fast-forward `test` to `dev`, and push `test` to `origin`.
2. THE Implementing agent SHALL NOT merge to `beta` or `main`, push to the `github` remote, force-push, rebase, or reset or amend a pushed commit. THE only merges it SHALL make are the Sync in Requirement 19.4 and the `--ff-only` merges on `test`. IF `origin` rejects a push, THEN THE Implementing agent SHALL stop and report, and SHALL NOT pull and retry (OD2 keeps this rule).
3. THE Implementing agent SHALL use AWS only with `--profile "$PROFILE" --region "$REGION"`, and only these read-only calls: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `filter-log-events`, `get-log-events`; and `cloudformation describe-stacks` and `describe-stack-events` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack.
4. THE Implementing agent SHALL NOT make any AWS write, delete, or deploy call, including `start-pipeline-execution`, `retry-stage-execution`, SSM or Secrets Manager reads, and CloudFront invalidation. Re-running the Pipeline requires a push.
5. THE Implementing agent MAY make read-only `gh api` GET calls (workflow runs, Dependabot alerts, advisories) and SHALL NOT make any `gh` write.
6. THE Implementing agent MAY send HTTPS requests to `MCP_ENDPOINT` as described in Requirement 19.9. Tests SHALL NOT call `MCP_ENDPOINT` or any network address. No step SHALL use `TEST_MCP_API_KEY`. IF a step ever needs it, THEN it SHALL pass the key only through stdin or a file descriptor, never on a command line.
7. THE Implementing agent SHALL NOT run the doc-ai smoke test.
8. THE Implementing agent SHALL load the git-ignored `.env` at the repository root in a subshell with `set -a; . ./.env; set +a`, with shell tracing off, and SHALL NOT `echo`, `cat`, `env`, or `printenv` it.
9. NO value from `.env`, including `TEST_MCP_API_KEY`, `PROFILE`, account IDs, and ARNs, SHALL be printed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`. Records SHALL refer to variables by name. Names built from `.env` values SHALL be written as expressions, for example `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build`, and account IDs in copied log lines SHALL be written as `<account-id>` (OD1).
10. Response bodies SHALL be written to `mktemp` files outside the repository and deleted after use.
11. **Secrets scan (OD1).** BEFORE each commit, THE Implementing agent SHALL scan the lines the commit adds (the added lines of `git diff --cached --no-renames`, so a renamed or new file is scanned in full) and the commit message for the values of `TEST_MCP_API_KEY`, `PIPELINE_ARN`, the account ID in `PIPELINE_ARN` (its fifth `:`-separated field), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`. The command SHALL read the values from the environment, compare them as fixed strings, and print only the variable name and the file name for each match. IT SHALL NOT print the matched value or the matching line, and SHALL NOT pass any value on a command line. A variable whose value is empty SHALL be skipped and reported by name. `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` SHALL NOT be scanned on their own. IF any match is reported, THEN THE Implementing agent SHALL NOT commit, SHALL replace the value in the file as in criterion 9, re-stage, and scan again. IF the match is in a test or fixture where replacing it would change what a test asserts, THEN THE Implementing agent SHALL stop and report instead. A Sync merge commit under Requirement 19.4 adds only content already on `origin/dev`; only its message is scanned. The list and wording are the same as revive's Requirement 11.6.

### Requirement 19: Verification loop

**Phase:** both.

**User Story:** As the owner, I want a fixed loop for every push, with clear expected results, limits, and stop conditions, so that an unattended run either proves the change or stops with evidence (L1, L15, L23).

#### Acceptance Criteria

1. **Local gate.** BEFORE every push, THE Implementing agent SHALL run, in each Package touched so far, lint, tests, and the audits that the buildspec runs for it, from a shell in the package directory, each under `timeout`, and never from inside a test. In Phase 3 it SHALL also run the Python unit tests and the Guard test. IT SHALL check `ps aux | grep -E "jest|node.*test" | grep -v grep` before and after, and SHALL leave other agents' processes alone. IT SHALL record per-package suite and test counts as the Local baseline.
2. **Phase 1 local gate.** FOR push 1, THE full local gate SHALL run on the Gate commit before the Probe commit exists. THEN, with the Probe commit, `npm run lint` SHALL pass in `auth-function` and the Jest binary run on `tests/unit/gate-probe.test.js` alone SHALL report 1 failed test. FOR push 2, the full local gate SHALL run again after the Revert commit and `auth-function` SHALL match the Local baseline.
3. **Before pushing.** THE newest Pipeline execution SHALL NOT be `InProgress` or `Stopping`; IF it is, THEN THE Implementing agent SHALL poll every 60 s for up to 20 minutes and then stop and report. AFTER the Sync in criterion 4 and BEFORE `git push origin dev`, `git log --oneline origin/test..dev` SHALL list only this spec's commits (including its Sync merge commits) or commits whose test-stage verification is recorded in their own spec (for example revive's final dev-only record commit); otherwise THE Implementing agent SHALL stop and report.
4. **Git (OD2).** On `dev`, after `git fetch origin`: IF `origin/dev` is an ancestor of `dev`, THEN no merge is needed; ELSE IF `dev` is an ancestor of `origin/dev`, THEN `git merge --ff-only origin/dev`; ELSE (local unpushed commits and `origin/dev` have diverged) `git merge --no-ff -m "0-0-8-prune-tests-and-ensure-automation: merge origin/dev into dev" origin/dev`. THE Implementing agent SHALL NOT rebase. IN Phase 1, the Sync SHALL apply the `buildspec.yml` stop rule of Requirement 1.4 before it merges and again before each push (OD4). IF the Sync changed `dev`, THEN THE Implementing agent SHALL re-run the local gate (criterion 1) before pushing. Then `git push origin dev`, `git switch test`, `git merge --ff-only origin/test`, `git merge --ff-only dev`, `git push origin test`, `git switch dev`. `test` SHALL only fast-forward to `dev`. IF either `--ff-only` merge on `test` fails, THEN THE Implementing agent SHALL switch to `dev`, record, and stop. ON a merge conflict, THE Implementing agent SHALL run `git merge --abort`, switch to `dev`, record, and stop. IF `origin` rejects a push, THE Implementing agent SHALL stop and report without pulling and retrying. IF the sandbox refuses `git push`, THEN THE Implementing agent SHALL stop with the commits ready and the exact commands for the owner. A dev-only push runs the same steps up to `git push origin dev`.
5. **Planned pushes.** THE planned pushes SHALL be Phase 1 push 1 (expected red, Requirement 4.3), Phase 1 push 2 (expected green, Requirement 4.5), and one Phase 3 push (expected green, criteria 8 and 9). Commits that change only files under `.kiro/specs/` and `CHANGELOG.md` SHALL be pushed to `dev` only.
6. **Poll.** THE Implementing agent SHALL find the execution whose `sourceRevisions[0].revisionId` equals the pushed SHA, polling every 30 s for up to 5 minutes; IF a newer execution supersedes it and contains the SHA, it SHALL follow that one; IF none appears, it SHALL stop and report. IT SHALL then poll `get-pipeline-execution` every 60 s for up to 30 minutes, and SHALL get each CodeBuild build ID from `list-action-executions` (`output.executionResult.externalExecutionId`).
7. **Logs.** THE Implementing agent SHALL read logs with `filter-log-events` using narrow patterns, and SHALL copy only the matched lines into `VERIFICATION.md`.
8. **Expected Build lines.** FOR Phase 1 push 2 and any Phase 1 Fix push, each Lambda package SHALL show its `Processing …` line, its lint line, `Test Suites:` and `Tests:` lines equal to the Local baseline with 0 failed, and a passing production audit. FOR the Phase 3 push, Build SHALL also show each Lambda package's critical and high all-scope audit lines, the Python `Ran N tests` and `OK` lines, and the repo-checks lint, `Test Suites:`, and audit lines, with the Python and repo-checks lines before the first `Processing function:` line (OD3).
9. **Expected PostDeploy lines and stage health.** FOR the Phase 3 push, PostDeploy SHALL show the lint, `Test Suites:`, and audit lines for `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy`, then `[04-consolidate-and-deploy] INFO: Deployment complete` and `[05-verify-deployment] INFO: Outcome: passed` with its core and advisory counts. AFTER every green run except a green push 1 (Requirement 4.8), one unkeyed `server/discover` POST to `MCP_ENDPOINT` SHALL return HTTP 200 with a `supportedVersions` list.
10. **On failure.** WHEN a run does not match its expected result, THE Implementing agent SHALL read the failing action's log, fix on `dev`, re-run the local gate, and make a Fix push, except in the two Phase 1 cases below that stop the run. IF Phase 1 push 1, or a Fix push expected red in the push 1 way, comes back green, THEN THE Implementing agent SHALL NOT fix anything and SHALL stop and report as in Requirement 4.8 (OD5). IN Phase 1, no fix SHALL change `buildspec.yml` (Requirement 1.4); IF a Phase 1 failure can be fixed only in `buildspec.yml`, THEN THE Implementing agent SHALL record the evidence as in Requirement 4.8, push nothing more, and stop and report. IF Phase 1 push 1 is red for another reason (for example a second failing `auth-function` test, a lint failure, or a failure before the Function loop), THEN the fix SHALL keep the probe in place, and the Fix push SHALL be expected red in exactly the push 1 way; the Revert commit SHALL be pushed only after a run matches Requirement 4.3. IF push 2 is red, THEN the Fix push SHALL be expected green, and Phase 1 ends when it is `Succeeded`.
11. **Cap.** THE System SHALL make at most 3 Fix pushes in total across both phases. A flake with no code fix MAY be re-run once with an empty commit that carries the Spec prefix, and that re-run counts toward the cap. AFTER the cap, THE Implementing agent SHALL stop, leave `test` where it is, and report the failing execution ID, the log lines, and what was tried.
12. **Not this spec's failure.** IF a failure is in another spec's code, THEN THE Implementing agent SHALL stop and report, and SHALL NOT fix it.

### Requirement 20: Dependabot verification limits

**Phase:** 3.

**User Story:** As the owner, I want to know which parts of the Dependabot change the agent proved and which only I can confirm, since GitHub reads `dependabot.yml` only from `main` (L10).

#### Acceptance Criteria

1. THE Implementing agent SHALL parse `.github/dependabot.yml` with `js-yaml` and SHALL validate it once against the SchemaStore `dependabot-2.0.json` schema with `ajv` from an existing package's `node_modules`. This SHALL be a one-off command, not a committed test, and `VERIFICATION.md` SHALL note that SchemaStore is community-maintained, not GitHub's.
2. THE Guard test (Requirements 15.2 and 15.8) SHALL be the committed check of Dependabot coverage.
3. `VERIFICATION.md` SHALL state that nothing on GitHub changes when `dev` or `test` is pushed, and that whether GitHub accepts the file, whether the weekly version-update jobs run and succeed, and how many pull requests they open cannot be verified until the owner pushes `main` to GitHub.
4. `VERIFICATION.md` SHALL give the read-only check for after that push: `gh api repos/63Klabs/atlantis-mcp/actions/runs`, looking for event `dynamic` runs named `npm_and_yarn in …` and the new GitHub Actions job, as an owner check or a later agent check.

### Requirement 21: Verification record and manual checks

**Phase:** both.

**User Story:** As the owner, I want one file that records what the agent proved in each phase and lists what I still need to do, so that I can promote the change with confidence.

#### Acceptance Criteria

1. `VERIFICATION.md` SHALL have a Phase 1 record and a Phase 3 record. EACH SHALL list commit SHAs, Pipeline execution IDs, durations, `PRE_BUILD` and `BUILD` phase statuses, stage statuses, the Local baseline, and the matched log lines, with secrets and account IDs handled as in Requirement 18.9.
2. THE Phase 1 record SHALL hold the timing-test deletion and reason (Requirement 2.5), push 1's evidence against each point of Requirement 4.3, and push 2's per-package lines. AFTER a green push 1, the Phase 1 record SHALL instead end with the record of Requirement 4.8 and stay uncommitted.
3. THE Phase 3 record SHALL hold the deletion evidence (Requirement 5.7), the Coverage map (Requirement 6), the revive-finished check (Requirement 1.7) and any difference from revive's described delivery (Requirement 11.1), the Dependabot local validation (Requirement 20), the documentation check (Requirement 17.9), and the Phase 3 run's lines and stage-health result.
4. THE Phase 3 record SHALL list these owner checks as unchecked boxes: promote `test` to `beta` to `main` and push `main` to GitHub; confirm Dependabot accepts the config and its jobs succeed, or let an agent check read-only after that push; run the doc-ai smoke test when its trigger applies; push on the agent's behalf if the sandbox refused `git push` (in Phase 1: push 1, wait for its red run, then push 2); decide how to proceed if Phase 1 push 1 came back green and the agent stopped (Requirement 4.8, OD5); decide whether to wait or release the order if Revive was not finished when Phase 3 was ready; and update the `TODO.md` lines for this spec and revive, with suggested wording ("fold into" no longer applies).
5. THE Phase 3 record SHALL list the separate issues for the owner to create: L16 and L17 (Requirement 23.2).
6. A manual check that is not done SHALL NOT block completion of `tasks.md`.

### Requirement 22: Changelog

**Phase:** 3 (final task).

**User Story:** As a contributor or deployer, I want the release notes to say that the Build stage now fails on test and audit failures, so that a red build is not a surprise.

#### Acceptance Criteria

1. IN the final task, THE Implementing agent SHALL repeat the version lookup in `CHANGELOG.md`. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entries SHALL go under it. IF the heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL leave `CHANGELOG.md` unchanged, record why in `VERIFICATION.md`, and report it.
2. A `### Fixed` entry SHALL say that the Build stage now fails when a Lambda function's or layer's tests or production `npm audit` fail, which it did not do before. IT SHALL say this affects v0.0.6 through v0.0.7 and that contributors should run each package's tests before pushing.
3. A `### Changed` entry SHALL cover, in sub-bullets by component: the all-scope `npm audit` gate at critical and warning at high in all 12 packages; lint and `npm ci --ignore-scripts` for `src/static`, `postdeploy-scripts`, and the Test packages; the Python unit tests and repo checks in Build; the `tests/kiro-skills` to `tests/repo-checks` rename; `*.jest.mjs` discovery in the Lambda packages; the Dependabot config; and the CDN check in `prepare-release`. IT SHALL link `docs/developer/testing.md`.
4. THE rewritten `testing.md` SHALL be mentioned under `### Fixed` as a documentation correction, in the Fixed entry or as its own entry. Deleted and moved tests SHALL NOT get their own entry.
5. EACH entry SHALL start with its component, use ` - ` after the bold title, and end with `[Spec: 0-0-8-prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/)`. NO issue link SHALL be added, because the issue has no GitHub number.
6. THE categories SHALL be in the convention's order with no empty category. THE System SHALL NOT change a dated section, the intro text under any heading (including the `- TODO` line under `## v0.0.8 (unreleased)`), or another spec's entry, except to merge or correct an unreleased entry this change made stale, keeping its spec links.

### Requirement 23: Out of scope and spin-offs

**Phase:** both.

**User Story:** As the owner, I want the boundaries stated, so that spun-off and revive-owned work is not mistaken for work in this spec (L2, L3, L16, L17).

#### Acceptance Criteria

1. THE System SHALL NOT change `template.yml`, `template-openapi-spec.yml`, any IAM policy, the Pipeline or CodeBuild project settings, any upstream Atlantis template, or deployed runtime code.
2. THE System SHALL NOT enable `no-undef` in the Lambda ESLint configs or replace the `fail(...)` calls (L16), and SHALL NOT change `npm audit fix --force --omit=dev` or the Function loop's `npm install --include=dev` (L17). Both are separate issues that the owner creates; this spec creates no issue.
3. THE System SHALL NOT change revive's suites, run helper, convention checks, or `tests/postdeploy` Jest config, beyond lint fixes that change no assertion and the buildspec-test updates in Requirement 11.8 (L2).
4. THE System SHALL NOT edit `.kiro/specs/0-0-8-revive-postdeploy-tests/`, `0-0-8-rate-limit-record-shared-across-tiers/`, any other spec directory, `TODO.md`, or `.kiro/steering/`. The one exception is the handoff note in `0-0-8-check-bucket-access-tag/ISSUE.md` (Requirement 6.4, OD6): it adds a section and changes no existing text.
5. THE System SHALL NOT add a `requirements*.txt`, a `pip` Dependabot block, an ESLint HTML plugin, or a new live test suite (L14).
6. THE System SHALL NOT change the Build install phase's `build-scripts/requirements.txt` check (`buildspec.yml:42-49`), the Dependabot target branch, or the practice of merging Dependabot pull requests on GitHub `main` (PLAN.md Section 7, notes).
