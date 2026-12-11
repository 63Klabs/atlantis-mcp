# Requirements Document

## Introduction

**Every suite in `tests/postdeploy` runs on every deployment, tests the real post-deploy scripts and helpers, and fails the PostDeploy build before any of those scripts runs.** `application-infrastructure/tests/postdeploy/` holds 25 Jest suites (119 tests) for the post-deploy scripts, their Node helpers, the landing page, and the post-deploy buildspec. No buildspec runs them, and the package cannot load as committed because its `test` script and Jest config point at `src/node_modules`, which the v0.0.6 move deleted. Run by hand, 3 tests fail on stale expectations and 9 suites test a copy of the logic instead of the scripts. This feature makes the package self-contained like `tests/postdeploy-verify` (exact pins, lockfile, ESM `*.jest.mjs`), runs it in the PostDeploy `pre_build` phase after the verifier's tests, re-aims the three stale tests, rewrites the copy-based suites to run the real scripts against fixtures with stub `aws` and `pandoc` commands and a scrubbed environment, extends the convention checks to every numbered script, and guards the new build step from two packages. Agents implement it and prove it on the `test` stage without the owner: one deliberate red pipeline run that shows the new step fails the build, then a green run.

See [ISSUE.md](ISSUE.md) for the problem report and [PLAN.md](PLAN.md) for the evidence, the review, and the locked decisions D1 to D16 (PLAN.md Section 9). The plan is locked. ISSUE.md is background; PLAN.md is the source of truth where they differ. Where the code on `dev` at `6714bc0` no longer matches PLAN.md, these requirements follow the code and say so under "Differences from PLAN.md".

### Guiding constraints

1. **Test the scripts where they run, without changing them.** The suite runs in PostDeploy `pre_build`, the stage in which every tested file takes effect (D7). The post-deploy scripts and helpers are not edited; the tests run them unchanged (D9).
2. **A test never reaches AWS.** The PostDeploy role can write the static bucket and SSM. Every test that runs a script uses an allowlisted environment, a stub-first `PATH`, fake names, and asserts that the stub, not the real CLI, was called (PLAN.md Section 4.1).
3. **Mirror the sibling package.** Same layout, pins, override, and Jest invocation as `tests/postdeploy-verify` (D6, D8). No lint, audit, or Dependabot work here; that belongs to `0-0-8-prune-tests-and-ensure-automation` (D1, D16).
4. **Prove the gate on `test`, unattended.** One natural red run, then green (D13), inside the permissions, limits, and secret rules of D2, D3, D14, and D15. Anything outside them is a manual check for the owner.
5. **Land in order.** After the prune spec's phase 1 and before the rest of the prune spec (D5). Local work can start at any time; the first push waits.
6. **Existing conventions.** Workspace test rules (Jest `*.jest.mjs`, the Jest binary called directly, never `npm test` from inside a test, timeouts on tests that spawn processes, at most 10 runs for spawning property tests), `// >!` security comments, `execFileSync` with argument arrays and no shell, the naming steering (`*-tests.jest.mjs`, `*-property-tests.jest.mjs`), 2-space indentation (`0-0-8-lint-indent-and-code-style`), the Markdown documentation standard, and the application changelog convention.

### Decisions carried forward from PLAN.md, and the owner's answers

D1 to D16 are PLAN.md Section 9. O1 and O2 are the owner's answers (2026-12-11) to the two open points raised while writing these requirements. P1 and P2 are the owner's answers (2026-12-11) to the two open points raised while writing design.md. P3 is the owner's answer (2026-12-11) to the open point raised while writing tasks.md.

| # | Decision | Requirements |
|---|----------|--------------|
| D1 | Scope boundary: this spec owns `tests/postdeploy` and its build step; the prune spec owns `tests/kiro-skills`, `tests/unit/models`, Lambda test cleanup, Python tests, Dependabot, `npm audit`, lint outside the Lambda packages, and `docs/developer/testing.md`. This spec adds one test to the verifier package | 8, 18 |
| D2 | Autonomous execution: commits on `dev`, merge `dev` into `test`, push both to `origin`; read-only AWS; HTTP and MCP requests to the test stage; nothing beyond `test`, no force push, no history rewrite, no AWS write | 10, 14 |
| D3 | `.env` values are never printed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`; loaded with `set -a; . ./.env; set +a`, never `set -x`; tests never read `.env` | 3, 11 |
| D4 | Own spec, not folded into the prune spec | 18 |
| D5 | Landing order: prune phase 1, then this spec, then the rest of the prune spec. Only this spec's first push waits | 9 |
| D6 | `tests/postdeploy` stays its own package, mirroring `tests/postdeploy-verify` | 1 |
| D7 | The suite runs in PostDeploy `pre_build`, after the verifier's tests, as separate list items; not in the Build stage | 7 |
| D8 | All suites become ESM `*.jest.mjs` with one `testMatch`; the conversion lands in push 2, and push 1 uses an interim CommonJS config | 1, 5, 13 |
| D9 | Seven copy-based suites are rewritten against the real scripts with the stub runner; `script-tag-case-bug` and `script-tag-case-preservation` are deleted; the scripts are not modified | 3, 4 |
| D10 | The three stale tests are re-aimed at current intent | 2 |
| D11 | Convention checks glob every `NN-*.sh` script; the `ERROR:`-to-stderr rule applies only to scripts with `ERROR:` lines; an unlisted script fails a test | 6 |
| D12 | Cross-guard: this package pins its own block; one new test in the verifier package pins this spec's block | 8 |
| D13 | Natural red, then green: push 1 carries only dependencies, lockfile, interim config, and the buildspec block; push 2 carries the rest | 13, 14 |
| D14 | One unkeyed `server/discover` request after the green run; no step uses `TEST_MCP_API_KEY` | 11, 14 |
| D15 | Poll every 60 s; up to 30 min for an idle pipeline and 30 min per execution; at most 3 corrective pushes after push 2's first failure; stop on `Superseded` and on failures not caused by this change | 14 |
| D16 | Spin-offs S1, S2, S3 go to the prune spec; this spec creates no issue | 18 |
| O1 | **Owner's answer: A.** When local `dev` has diverged from `origin/dev` at push time, merge `origin/dev` into `dev` with a merge commit. Never rebase. `test` only fast-forwards to `dev`, so the prune spec's `git merge --ff-only dev` keeps working | 10, 14 |
| O2 | **Owner's answer: B.** Before each commit, scan the content the commit adds for the `.env` values that identify the account, the stage's resources, and the endpoint, and print only the variable name and file of a match, never the value. Names built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID` are written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`. The scanned list is in Requirement 11.6 | 5, 11 |
| P1 | **Owner's answer: A.** If the order check fails, the push 1 commit stays on `dev` and push 2's work is committed on a local branch `revive-push2` started at the push 1 commit. That branch is never pushed. After push 1's expected red run, `revive-push2` is merged into `dev` (fast-forward when possible, otherwise a prefixed merge commit), and push 2 follows. Nothing is rewritten | 9, 10, 11, 14, 15 |
| P2 | **Owner's answer: B.** The Run helper's child environment also sets `AWS_EC2_METADATA_DISABLED=true`, so a real AWS CLI could not fall back to instance metadata credentials even if it ever ran | 3 |
| P3 | **Owner's answer: A.** The documentation edits (Requirement 16.1 to 16.4) are committed in push 2, as their own commit after the suite and guard commit, so the green run is tested with them in place. The documentation check after the green run only re-reads them and confirms the no-edit files of Requirement 16.5; it fixes a wrong edit on `dev` without a push to `test` | 13.3 |

### Differences from PLAN.md

Found while re-checking the code on `dev` at `6714bc0` on 2026-12-10. The requirements follow the code.

- **D5 wording.** D5 calls the prune spec's phase 1 "`buildspec.yml` only". Under the prune plan's L21, the phase 1 gate commit also changes `auth-function/tests/unit/handler-event-dispatch.test.js` and `read-function/tests/unit/lambda/cache-scenarios.test.js`. Requirement 9 finds the gate commit by its message prefix and the `buildspec.yml` path, and does not require that commit to change only `buildspec.yml`.
- **`grep -P` line.** PLAN.md R2 cites `03-generate-markdown-docs.sh:93,138`. The `sed -i '0,/^# /…'` call is at line 93; the `grep -oP` call is at line 144.
- **ARCHITECTURE.md paragraph.** PLAN.md cites `ARCHITECTURE.md:931`. The paragraph starts at line 928 ("Two packages are installed and tested in the `pre_build` phase") and lists the packages at lines 929 to 930. Its count changes to three (Requirement 16.1).
- **Green-run summary.** PLAN.md Section 6.6 step 7 expects `Test Suites: 0 failed`. Jest prints no `failed` count when nothing fails, so Requirement 14.9 checks for the absence of `failed` and a suite count equal to the local run.
- **Changelog timing.** PLAN.md Section 6.6 puts the `CHANGELOG.md` entry in push 2. Following the application changelog convention and the two most recent 0-0-8 specs, the entry is written in the final task and committed with `VERIFICATION.md` on `dev` only (Requirements 15.5 and 17). The ride-along check already allows `CHANGELOG.md`.

### Additions beyond PLAN.md

Small refinements made while writing these requirements. Each is recorded so it can be struck.

- **The order check also confirms the probe was reverted and the gate is in place.** Besides PLAN.md's `git log` and `Succeeded` checks, Requirement 9 checks that the probe file `auth-function/tests/unit/gate-probe.test.js` is absent at the succeeded revision and that both `buildspec.yml` loops carry `NODE_ENV=test npm test || exit 1` there. This makes "after its probe revert" checkable.
- **A shared `.env` value scan before each commit** (Requirement 11.6, O2).
- **Divergent local `dev`.** PLAN.md step 3 starts with `git merge --ff-only origin/dev`, which fails when this spec has local commits and `origin/dev` has moved, as it will after prune phase 1. Requirement 14.4 merges instead of stopping (O1). The same criterion moves `test` with `git merge --ff-only dev` instead of PLAN.md's `git merge --no-edit dev`, so `test` never gets a merge commit that `dev` lacks.
- **Stub calls per script.** PLAN.md says each test asserts the stub was called. `02` and `03` make no `aws` call, so Requirement 3.6 asserts the expected stub calls per script, including that `02` and `03` make none.
- **Linux-only note in the run helper's header** (Requirement 3.8), because `docs/developer/testing.md` belongs to the prune spec and no other developer page lists this package's command.
- **`release-process.md` override row.** The row at line 144 says `^11.0.1` for "All 11 projects"; every `package.json` that sets the override uses `^11.0.12`. Requirement 16.3 corrects the version text in the same edit that adds the twelfth project.
- **Handover in the record.** `VERIFICATION.md` lists the PLAN.md Section 6.8 handover items for the prune spec, so the prune agent finds them in one place (Requirement 15.4).

### How the scan list in O2 was chosen

The owner left the exact list to these requirements. It was set on 2026-12-11 by checking each value against the files this spec edits, without printing any value:

- **Scanned:** `TEST_MCP_API_KEY` (always), `PIPELINE_ARN`, the account ID (fifth `:` field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`. The stage prefix starts the pipeline name, the stack names, and the PostDeploy project and log group names, so scanning it enforces the expression rule mechanically.
- **Not scanned on their own:** `PREFIX`, `PROJECT_ID`, and `STAGE_ID` (short or ordinary words; covered by the stage prefix), `REGION` (a public region code that appears in ordinary documentation), and `PROFILE` (its value matches ordinary text in the files this spec edits, so it would block every commit; a profile name does not identify the account).
- **Empty values.** `NETWORK_STACK_NAME` is empty in the current `.env`. An empty pattern matches every line, so the scan skips empty values and reports them by name.
- **Effect on one suite.** `unit/resolve-and-render-spec.test.js:119` asserts a page title that contains the stage prefix, taken from `fixtures/openapi-sample.json:4`. The converted suite is a new file, so the scan would flag that literal. Requirement 5.1 therefore has the converted suite read the expected title from the fixture. The fixture is not edited.

## Glossary

- **System**: This feature as a whole: the package changes, the run helper, the rewritten and converted suites, the buildspec block and its guards, the documentation and changelog entries, and the verification on the Test stage.
- **Package**: `application-infrastructure/tests/postdeploy/`. Baseline on `6714bc0`: 25 suites (16 `property/*.property.test.js`, 9 `unit/*.test.js`), 119 tests, of which 3 fail (Requirement 2).
- **Verifier package**: `application-infrastructure/tests/postdeploy-verify/`, the model for the Package. Today it pins `@jest/globals` and `jest` 30.5.2, `fast-check` 4.10.2, `js-yaml` 4.3.2, `ajv` 8.20.0, `ajv-formats` 3.0.1, and overrides `minimatch` to `^11.0.12`.
- **Scripts**: `application-infrastructure/postdeploy-scripts/01-export-api-spec.sh` to `05-verify-deployment.sh`, and any later `NN-*.sh` file there.
- **Helpers**: `apply-settings.js`, `settings-loader.js`, `docs-nav-helpers.js`, and `resolve-and-render-spec.js` in the same directory.
- **Run helper**: the new `tests/postdeploy/helpers/run-script.mjs` (Requirement 3).
- **Stub directory**: the temporary directory the Run helper creates with stub `aws` and `pandoc` executables and a `node` symlink.
- **Stub log**: the file to which each stub appends the arguments of every call.
- **New block**: the five `pre_build` list items in Requirement 7.1.
- **PostDeploy build**: the CodeBuild project that runs `buildspec-postdeploy.yml` after each stage's Deploy action. Its log group is `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`.
- **Pipeline**: the CodePipeline named by the last segment of `PIPELINE_ARN` (`PIPELINE_NAME="${PIPELINE_ARN##*:}"`). It runs in `SUPERSEDED` mode.
- **Execution for a push**: the pipeline execution whose `sourceRevisions[0].revisionId` equals the pushed `test` SHA.
- **Push 1, Push 2**: the two planned pushes to `test` (Requirement 13). **Corrective push**: any later push to `test` that fixes push 2.
- **Push 1 commit**: the commit on `dev` that holds push 1's contents (Requirement 13.1).
- **Push 2 branch**: `revive-push2`, a local branch started at the Push 1 commit that holds push 2's work while the order check fails (P1, Requirement 9.6). It is never pushed.
- **Prune spec**: `0-0-8-prune-tests-and-ensure-automation`. **Phase 1**: its Build-loop gate (prune PLAN.md Section 6.1, L4, L21, L23).
- **Gate commit**: the prune spec's phase 1 commit that appends `|| exit 1` to the test and production audit lines in both `buildspec.yml` loops, and also fixes `handler-event-dispatch.test.js` and deletes the `cache-scenarios.test.js` timing test (L21).
- **Probe file**: `application-infrastructure/src/lambda/auth-function/tests/unit/gate-probe.test.js`, added by the prune spec's probe commit and removed by its revert.
- **Test stage**: the `test` stage, deployed by the Pipeline from the `test` branch and described by the git-ignored `.env` file at the repository root.
- **`.env` variables**: `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY`. Referred to by name only.
- **Record**: `VERIFICATION.md` in this spec directory.
- **Owner**: the repository owner. **Implementing agent**: the agent that executes `tasks.md`.

## Requirements

### Requirement 1: Self-contained ESM package

**User Story:** As a maintainer, I want the Package to install and run on its own, like the Verifier package, so that it works in CodeBuild and on a workstation without borrowing another package's `node_modules` (D6, D8).

#### Acceptance Criteria

1. THE Package's final `package.json` SHALL have `"private": true`, `"type": "module"`, `"test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js"`, and exact `devDependencies` for `@jest/globals`, `jest`, `fast-check`, and `js-yaml` at the versions the Verifier package pins when the change is made (30.5.2, 30.5.2, 4.10.2, 4.3.2 on 2026-12-10), and the same `minimatch` override as the Verifier package.
2. THE Package SHALL declare no runtime `dependencies` and no `lint` or `audit` script.
3. THE Package SHALL have a committed `package-lock.json`, created once with `npm install`, and every later install SHALL use `npm ci --include=dev`.
4. THE Package's final `jest.config.js` SHALL be ESM with `testEnvironment: 'node'`, `testMatch: ['**/*.jest.mjs']`, `testPathIgnorePatterns: ['/node_modules/']`, and `transform: {}`, and SHALL have no `modulePaths`.
5. WHEN push 2 is complete, THE Package SHALL contain no `*.test.js` file and no CommonJS Jest config, and every suite SHALL be a `*-tests.jest.mjs` or `*-property-tests.jest.mjs` file under `unit/` or `property/`.
6. WHEN `npm ci --include=dev` has run in the Package, `timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` run from a shell in the Package SHALL report no failed suite and no failed test.

### Requirement 2: Stale tests follow current intent

**User Story:** As a maintainer, I want the three failing tests to check what the landing page and settings are meant to be today, so that a failure means a real regression (D10).

#### Acceptance Criteria

1. BEFORE any edit to the Package, THE Implementing agent SHALL run the Reproduce command in ISSUE.md and confirm `Test Suites: 2 failed, 23 passed, 25 total` and `Tests: 3 failed, 116 passed, 119 total`, with the failures "should not reference any JavaScript framework or external JS files" and "should use inline CSS (style tag in head)" (`unit/landing-page.test.js:38,57`) and "should merge default values with beta overrides for beta stage" (`unit/settings-loader.test.js:8`). IF the result differs, THEN THE Implementing agent SHALL record the difference and stop.
2. THE landing page test SHALL fail on any `<script>` tag with a `src` attribute in `src/static/public/index.html`, SHALL allow inline `<script>` blocks, and SHALL keep the framework checks (`react`, `angular`, `vue.js`).
3. THE landing page test SHALL replace the `<style>` check with a check that the page has at least one `<link rel="stylesheet">` and that every such `href` resolves to an existing file under `src/static/public/` (today `../css/index.css` at `public/index.html:7`).
4. THE beta settings test SHALL expect `{ ...settings.default, ...settings.beta }` computed from `src/static/settings.json`, the same way the prod test does, and SHALL NOT hard-code the beta domain.
5. THE System SHALL NOT change `src/static/public/index.html`, `src/static/settings.json`, or `settings-loader.js`.

### Requirement 3: Run helper with stubs and a scrubbed environment

**User Story:** As the owner, I want every test that runs a real script to be unable to reach AWS, so that running `04` inside the PostDeploy build can never sync or delete the stage's static bucket (D3, D9).

#### Acceptance Criteria

1. THE System SHALL add `tests/postdeploy/helpers/run-script.mjs`, with JSDoc on each export and `// >!` comments on each control in this requirement.
2. FOR each run, THE Run helper SHALL create a temporary root with `mkdtempSync`, symlink `application-infrastructure` in that root to the real directory, lay out the fixtures a test asks for (for example `docs/end-user/<dir>/*.md` and `build/staging/...`), and remove the root after the test, including when the test fails.
3. THE Run helper SHALL write into the Stub directory: a stub `aws` that answers from `STUB_*` variables and appends its arguments to the Stub log; a stub `pandoc` that writes `<html><head><title>…</title></head><body>`, the input, and `</body></html>` to the `--output` file and appends its arguments to the Stub log; and a `node` symlink to `process.execPath`.
4. THE Run helper SHALL run the script with `execFileSync('bash', [scriptPath], { cwd: root, env, timeout })` (or `execFile` with the same arguments), with no shell string, a timeout of at most 30 s per spawn, and SHALL return the exit status, stdout, stderr, the Stub log, and the output tree.
5. THE child environment SHALL be built from an allowlist of named variables and SHALL NOT copy or spread `process.env`. IT SHALL set `PATH` to `${stubDir}:/usr/bin:/bin`, SHALL contain no `AWS_*` variable other than a fake `AWS_REGION`, `AWS_CONFIG_FILE=/dev/null`, `AWS_SHARED_CREDENTIALS_FILE=/dev/null`, and `AWS_EC2_METADATA_DISABLED=true` (P2), and SHALL use obviously fake values for `S3_STATIC_HOST_BUCKET`, `PREFIX`, `PROJECT_ID`, `STAGE_ID`, and stack names.
6. EACH test that runs a script SHALL assert the Stub log: `01` shows the expected `cloudformation` and `apigateway get-export` calls, `04` shows the expected `cloudformation describe-stack-resource` calls and the `s3 sync` call, and `02` and `03` show no `aws` call (`03` shows its `pandoc` calls). A missing expected stub call SHALL fail the test.
7. A dedicated test SHALL set a dummy `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, and a fake `S3_STATIC_HOST_BUCKET` in the Jest process, run `04` through the Run helper, and assert that the `s3 sync` call is in the Stub log and that none of those parent values reached the child environment. The test SHALL restore `process.env` afterwards.
8. THE Run helper's header comment SHALL say that `03` needs GNU `sed` (`sed -i '0,/re/'`, line 93) and `grep -P` (line 144), so the suites run on Linux (CodeBuild and the development workstation) and fail on macOS.
9. THE Run helper and the suites SHALL make no network or AWS call, SHALL NOT read `.env`, and SHALL NOT reference `TEST_MCP_API_KEY` or any other `.env` variable.

### Requirement 4: Real-script suites replace the copy-based suites

**User Story:** As a maintainer, I want the suites that claimed to test the scripts to run the scripts, so that a broken `sed` expression, loop, or copy in a script fails a test (D9).

#### Acceptance Criteria

1. THE stack-name suite SHALL run `01` with generated `PREFIX`, `PROJECT_ID`, and `STAGE_ID` values (at most 10 runs) and assert that the Stub log shows `--stack-name ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application` and that `build/staging/api-spec/env.sh` holds the stub's REST API ID and stage name.
2. THE output-isolation suite SHALL run `02` and `03` and assert that every file each writes is under its own `build/staging/<dir>`, and that the hashes of the fixture `docs/end-user` files are the same before and after.
3. THE path-mapping and directory-filtering suites SHALL run `03` with `PUBLIC_DOC_DIRS` that includes a missing directory, with excluded directories present, and SHALL assert the output paths and the WARN line for the missing directory.
4. THE link-rewriting and duplicate-H1 suites SHALL run `03` on fixtures and assert that `README.html` is renamed to `index.html`, links to `README.md` become `index.html`, other `.md` and `.md#` links become `.html` and `.html#`, only the first H1 is removed, and the breadcrumb and footer are injected.
5. THE consolidation suite SHALL run `04` with the stub `aws` and assert that `build/final` holds the API docs, the markdown docs, the public assets, and `openapi.json` without one overwriting another, and that the Stub log shows `s3 sync` with `--delete` and the fake bucket.
6. THE System SHALL delete `property/script-tag-case-bug.property.test.js` and `property/script-tag-case-preservation.property.test.js` and SHALL add no replacement for them.
7. Property suites that spawn a process SHALL use at most 10 runs; each test that spawns SHALL have a Jest timeout of at most 120 s.
8. THE System SHALL NOT change any file under `postdeploy-scripts/`.

### Requirement 5: Conversion of the remaining suites

**User Story:** As a maintainer, I want the other 16 suites converted without losing coverage, so that one Jest pattern finds every suite (D8).

#### Acceptance Criteria

1. EACH of the 16 suites not covered by Requirement 4 SHALL become a `*.jest.mjs` file that imports from `@jest/globals`, keeps every `describe`, `it`, and assertion of the original except the changes in Requirement 2, and keeps its fast-check properties and `numRuns`. An expected value that contains the stage prefix (today the page title at `unit/resolve-and-render-spec.test.js:119`) SHALL be read from the fixture it comes from (`fixtures/openapi-sample.json`, `info.title`) instead of being written out, so the assertion checks the same value and the new file holds no name built from `.env` values (O2).
2. THE converted suites SHALL import the CommonJS Helpers with ESM `import` (or `createRequire`) and SHALL read `settings.json` with `fs`, without changing the Helpers.
3. Non-spawning property suites SHALL keep `numRuns: 100`. Suites that spawn a process SHALL keep `execFileSync` with argument arrays and a per-call timeout of at most 30 s.
4. WHEN the conversion is complete, THE Implementing agent SHALL record in the Record, per old file, its new file name and its test count before and after.

### Requirement 6: Convention checks for every post-deploy script

**User Story:** As a maintainer, I want every numbered script, including `05` and any future one, checked for strict mode, its log prefix, and valid syntax, so that a new script cannot skip the conventions (D11).

#### Acceptance Criteria

1. THE convention suite SHALL find the Scripts by the glob `postdeploy-scripts/[0-9][0-9]-*.sh` and SHALL fail if the glob finds no file.
2. FOR every script found, THE suite SHALL assert that it contains `set -euo pipefail`, uses the log prefix derived from its file name (for example `[05-verify-deployment]`), and passes `bash -n` (run with `execFileSync` and a timeout).
3. FOR every script that contains an `ERROR:` line (today `01` to `04`), THE suite SHALL assert that each `ERROR:` line goes to stderr. THE suite SHALL NOT require `ERROR:` lines in a script that has none (`05`, by design, `05-verify-deployment.sh:19`).
4. THE existing environment-variable checks for `01` (`PREFIX`, `PROJECT_ID`, `STAGE_ID`) and `04` (`S3_STATIC_HOST_BUCKET`, `STAGE_ID`) SHALL stay.
5. IF the glob finds a script that the suite's expectations table does not list, THEN a test SHALL fail and name the script.
6. THE Verifier package's own checks of `05` (`buildspec-and-wrapper-tests.jest.mjs:148-230`) SHALL stay unchanged.

### Requirement 7: PostDeploy `pre_build` step

**User Story:** As the owner, I want the PostDeploy build to fail before any post-deploy script runs when a Package test fails, so that a broken script or helper never publishes the site (D7).

#### Acceptance Criteria

1. `buildspec-postdeploy.yml` SHALL add, in `pre_build` after the verifier's `cd "$CODEBUILD_SRC_DIR"` (line 68 today) and as the last items of `pre_build`, these separate list items, preceded by a two-line comment saying they install the pinned test dependencies and test the scripts and helpers before any of them runs, and that `NODE_ENV=production` requires `--include=dev`:
   ```yaml
         - echo "--- Testing Post-Deploy Scripts ---"
         - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"
         - npm ci --include=dev
         - NODE_ENV=test npm test
         - cd "$CODEBUILD_SRC_DIR"
   ```
2. THE New block SHALL NOT appear in `build`, and THE System SHALL NOT change any other line of `buildspec-postdeploy.yml` or any line of `buildspec.yml`.
3. WITH the New block in place, the Verifier package's existing buildspec tests (`buildspec-and-wrapper-tests.jest.mjs:81-118`) SHALL pass unchanged: the verifier's `npm ci --include=dev` is still the first in `pre_build`, its `NODE_ENV=test npm test` still follows directly, and the last `pre_build` command is still `cd "$CODEBUILD_SRC_DIR"`.
4. WHEN a Package test fails in the PostDeploy build, THE build SHALL end with `PRE_BUILD` `FAILED` and the `build` phase SHALL NOT run. Requirement 14.8 proves this on the Test stage (PLAN.md R1).

### Requirement 8: Guards for the build step

**User Story:** As a maintainer, I want two packages to check that the New block exists, so that removing it fails a test that still runs (D12).

#### Acceptance Criteria

1. THE Package's buildspec suite SHALL assert that the four commands from `cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"` to `cd "$CODEBUILD_SRC_DIR"` exist as consecutive `pre_build` commands, come after the verifier's `NODE_ENV=test npm test`, are the last commands in `pre_build`, and do not appear in `build`. It SHALL keep its existing five-script order and `bash -e` tests.
2. THE System SHALL add one test to `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` that asserts the same four consecutive commands after the verifier's tests. IT SHALL find the `cd` line by exact string equality, because `includes('tests/postdeploy')` also matches the verifier's own path.
3. THE System SHALL NOT change any other test in the Verifier package.
4. WHEN the New block is deleted from a working copy of `buildspec-postdeploy.yml`, BOTH guards SHALL fail (checked in Requirement 12.5).

### Requirement 9: Landing order with the prune spec

**User Story:** As the owner, I want this spec's first push to wait until the prune spec's Build-loop gate is proven green on `test`, so that a red Build stage cannot hide this spec's PostDeploy result (D5).

#### Acceptance Criteria

1. THE Implementing agent MAY do and commit local work at any time, on `dev`, or on the Push 2 branch under criterion 6. BEFORE push 1 only, THE Implementing agent SHALL run `git fetch origin` and the checks in criteria 2 to 5, with read-only commands.
2. THE Implementing agent SHALL identify the Gate commit as the oldest commit in `git log --reverse origin/test -- application-infrastructure/buildspec.yml` whose subject starts with `0-0-8-prune-tests-and-ensure-automation:`. THE check SHALL NOT require that commit to change only `buildspec.yml`, because under the prune plan's L21 it also changes two Lambda test files. A later phase 1 fix commit with the same prefix SHALL NOT change which commit is the Gate commit.
3. THE Implementing agent SHALL find, in `list-pipeline-executions` for the Pipeline, an execution with status `Succeeded` whose `sourceRevisions[0].revisionId` has the Gate commit as an ancestor (`git merge-base --is-ancestor`) and at which the Probe file does not exist (`git cat-file -e <revision>:<path>` fails) and both `buildspec.yml` loops contain `NODE_ENV=test npm test || exit 1`. That execution marks the end of phase 1.
4. THE newest execution of the Pipeline whose revision contains the Gate commit SHALL have status `Succeeded`.
5. THE Implementing agent SHALL expect the check to fail while phase 1 is in progress, under the prune plan's L23: while the prune spec's push 1 (gate and probe, expected red) is running or has failed, and while its push 2 (the probe's revert, expected green) is running. A phase 1 fix push that later succeeds also ends phase 1.
6. IF any of criteria 2 to 4 fails, THEN THE Implementing agent SHALL push nothing to `origin` (a pushed `dev` would ride along in the prune agent's next merge to `test`), SHALL keep the Push 1 commit on `dev`, SHALL create the Push 2 branch at the Push 1 commit (`git switch -c revive-push2` while `dev` points at it), SHALL do and commit push 2's work (Requirement 13.3) there and run its local checks (Requirement 12.1 and 12.3 to 12.7), SHALL switch back to `dev`, record the result in the Record, and stop with a report for the Owner (Requirement 15.6) (P1).
7. THE System SHALL NOT edit any file in `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/`.
8. WHEN a later run finds criteria 2 to 4 met after a stop under criterion 6, THE Implementing agent SHALL make push 1 from `dev` (Requirement 14.4), which leaves the Push 2 branch as it is, and SHALL merge the Push 2 branch into `dev` only after push 1's result meets Requirement 14.8 or the first case of 14.10 (Requirement 14.14).

### Requirement 10: Permissions for autonomous execution

**User Story:** As the owner, I want agents to run and verify this spec on the Test stage without asking me, within fixed limits, so the spec can run end to end unattended (D2).

#### Acceptance Criteria

1. THE Implementing agent SHALL be allowed, without asking, to commit on `dev`, merge `dev` into `test`, and push `dev` and `test` to the `origin` remote (CodeCommit, the Pipeline source).
2. THE Implementing agent SHALL NOT merge into or push `beta` or `main`, push to the `github` remote, push any branch other than `dev` and `test` (the Push 2 branch stays local), force-push, or rebase, amend, reset, or otherwise rewrite a commit that has been pushed.
3. THE Implementing agent SHALL use only these AWS calls, each with `--profile "$PROFILE" --region "$REGION"`: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; and `cloudformation describe-stacks` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack.
4. THE Implementing agent SHALL NOT make any AWS call that creates, changes, starts, retries, stops, deletes, or deploys anything, and SHALL NOT read SSM parameters or Secrets Manager secrets. A re-run of the Pipeline SHALL require a push.
5. THE Implementing agent SHALL be allowed to send HTTPS GET and HEAD requests to `https://${CLOUDFRONT_DOMAIN}` and the one unkeyed `server/discover` request in Requirement 14.9 to `MCP_ENDPOINT`.
6. EVERY commit message SHALL start with `0-0-8-revive-postdeploy-tests:`, and every commit SHALL be staged by explicit paths. THE Implementing agent SHALL NOT use `git add -A` or `git add .`, and SHALL NOT stage `TODO.md`, `.env`, or another spec's files.
7. IF the sandbox refuses `git push`, THEN THE Implementing agent SHALL stop with the commits ready, write the exact commands for the Owner in the Record, and resume reading results after the Owner pushes.

### Requirement 11: Secrets and records

**User Story:** As the owner, I want no value from `.env` to leave the shell, so that verification records and test output never expose the account, endpoint, or key (D3, D14).

#### Acceptance Criteria

1. THE Implementing agent SHALL load `.env` from the repository root with `set -a; . ./.env; set +a`, with tracing off, and SHALL NOT run `set -x`, `echo`, `cat`, `env`, `printenv`, or any command that prints a `.env` value.
2. No value from `.env`, including `TEST_MCP_API_KEY`, SHALL be written into a commit, a spec file (`requirements.md`, `design.md`, `tasks.md`, the Record), test output, or a log. Records SHALL refer to `.env` values by variable name.
3. Names built from `.env` values SHALL be written as expressions, for example `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`, and account IDs SHALL be written as `<account-id>` (O2).
4. No step in this spec SHALL use `TEST_MCP_API_KEY`.
5. AWS CLI calls SHALL use `--query` to return only the fields a step needs where the CLI supports it, and response bodies of HTTP requests SHALL go to `mktemp` files outside the repository that are deleted afterwards; only status codes are recorded.
6. BEFORE each commit, THE Implementing agent SHALL scan the lines the commit adds (the added lines of `git diff --cached --no-renames`, so a renamed or new file is scanned in full) and the commit message for the values of `TEST_MCP_API_KEY`, `PIPELINE_ARN`, the account ID in `PIPELINE_ARN` (its fifth `:`-separated field), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}` (O2). The command SHALL read the values from the environment, compare them as fixed strings, and print only the variable name and the file name for each match. IT SHALL NOT print the matched value or the matching line. A variable whose value is empty SHALL be skipped and reported by name. `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` SHALL NOT be scanned on their own. IF any match is reported, THEN THE Implementing agent SHALL NOT commit, SHALL replace the value in the file as in criterion 3, re-stage, and scan again. A merge commit under Requirement 14.4 adds only content already on `origin/dev`, and a merge commit under Requirement 14.14 adds only content scanned when it was committed on the Push 2 branch; only their messages are scanned.
7. Log lines copied into the Record SHALL be limited to the lines named in Requirement 14.7, with any `.env` value or account ID replaced as in criterion 3 and the static bucket name (for example in `04`'s `Deployment complete. … synced to …` line) replaced by `${S3_STATIC_HOST_BUCKET}`.

### Requirement 12: Local checks before each push

**User Story:** As the owner, I want each push to be proven locally first, so that the pipeline runs show only what the push is meant to show.

#### Acceptance Criteria

1. BEFORE running Jest, THE Implementing agent SHALL check for running Jest processes (`ps aux | grep -E "jest" | grep -v grep`), SHALL leave other agents' processes alone, and SHALL check again after the run. Every Jest run SHALL call the Jest binary directly from a shell under `timeout 300s`. No test SHALL call `npm test` or start a test runner.
2. BEFORE push 1, in the Package, `npm ci --include=dev && timeout 300s node ./node_modules/jest/bin/jest.js --config jest.config.js --ci` SHALL report `Tests: 3 failed, 116 passed, 119 total` with the three tests from Requirement 2.1.
3. BEFORE push 1 and before push 2, in the Verifier package, `npm ci --include=dev && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` SHALL report no failed test, including (before push 2) the cross-guard.
4. BEFORE push 2, the Package SHALL meet Requirement 1.6.
5. BEFORE push 2, THE Implementing agent SHALL apply each of these changes alone to a file with no other uncommitted change, run the affected package, confirm at least one test fails, and restore the file with `git restore <file>`: remove the `README.md` rewrite `-e` line in `03`; change `-application` to `-app` in `01`; remove `--delete` from `04`; remove `set -euo pipefail` from `02`; delete the New block from `buildspec-postdeploy.yml` (both guards fail). AFTER restoring, both packages SHALL pass again and `git status` SHALL show no change to those files.
6. BEFORE push 2, THE Implementing agent SHALL run the security test of Requirement 3.7 with a dummy `AWS_ACCESS_KEY_ID` and a fake `S3_STATIC_HOST_BUCKET` also exported in the parent shell, and confirm it passes.
7. THE Implementing agent SHALL record each command (with `.env` values replaced by names), its suite and test counts, and the mutation results in the Record.

### Requirement 13: Contents of push 1 and push 2

**User Story:** As the owner, I want the first push to fail for a known reason and the second to pass, so that the pipeline itself proves the new step gates the build (D8, D13).

#### Acceptance Criteria

1. Push 1 SHALL contain only: the Package's `package.json` with the exact `devDependencies` and override from Requirement 1.1, `"test": "node ./node_modules/jest/bin/jest.js --config jest.config.js"`, and no `"type"` field; the Package's CommonJS `jest.config.js` with `modulePaths` removed and `testMatch` unchanged; the Package's `package-lock.json`; and the New block in `buildspec-postdeploy.yml`.
2. Push 1 SHALL NOT change any suite, so the three tests in Requirement 2.1 fail in the PostDeploy build.
3. Push 2 SHALL contain the rest of the change to deployed or tested files: the final ESM package form (Requirement 1), the stale-test fixes (Requirement 2), the Run helper and real-script suites (Requirements 3 and 4), the converted suites (Requirement 5), the convention checks (Requirement 6), both guards (Requirement 8), and the documentation and release-tooling edits (Requirement 16, P3).
4. Spec documents, the Record, and `CHANGELOG.md` SHALL be committed on `dev` and pushed to `dev` only after the green run (Requirement 15.5).

### Requirement 14: Verification loop on the Test stage

**User Story:** As the owner, I want a fixed procedure for each push, with limits and stop conditions, so that an agent either proves the change or stops with evidence (D2, D13, D14, D15).

#### Acceptance Criteria

1. FROM the repository root, THE Implementing agent SHALL set up with `set -a; . ./.env; set +a`, `PIPELINE_NAME="${PIPELINE_ARN##*:}"`, and `AWS_ARGS=(--profile "$PROFILE" --region "$REGION")`.
2. **Idle check.** BEFORE each push to `test`, `list-pipeline-executions --max-items 5` SHALL show that the newest execution is not `InProgress` or `Stopping`. IF it is, THEN THE Implementing agent SHALL poll every 60 s for up to 30 minutes, and IF it is still busy, SHALL stop and report.
3. **Ride-along check.** AFTER `git fetch origin` and the merge and commit in criterion 4, and BEFORE `git push origin dev`, `git diff --name-only origin/test dev` SHALL list only this spec's files (the Package, `buildspec-postdeploy.yml`, `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`, the documentation in Requirement 16), files under `.kiro/specs/`, and `CHANGELOG.md`. IF another spec's change under `application-infrastructure/` or to repository configuration would reach `test`, THEN THE Implementing agent SHALL stop and report.
4. **Git (O1).** On `dev`, after `git fetch origin`: IF `origin/dev` is an ancestor of `dev`, THEN no merge is needed; ELSE IF `dev` is an ancestor of `origin/dev`, THEN `git merge --ff-only origin/dev`; ELSE (local unpushed commits and `origin/dev` have diverged) `git merge --no-ff -m "0-0-8-revive-postdeploy-tests: merge origin/dev into dev" origin/dev`. THE Implementing agent SHALL NOT rebase. Then stage any remaining change by explicit paths, check `git diff --cached --stat`, run the scan in Requirement 11.6, commit, `git push origin dev`, `git switch test`, `git merge --ff-only origin/test`, `git merge --ff-only dev`, `git push origin test`, `git switch dev`. `test` SHALL only fast-forward to `dev`. IF either `--ff-only` merge on `test` fails, THEN THE Implementing agent SHALL switch to `dev`, record, and stop. ON a merge conflict, THE Implementing agent SHALL run `git merge --abort`, switch to `dev`, record, and stop. IF `origin` rejects a push, THE Implementing agent SHALL stop and report without pulling and retrying.
5. **Wait.** THE Implementing agent SHALL poll `list-pipeline-executions` every 60 s for up to 30 minutes until the Execution for the push is `Succeeded`, `Failed`, `Stopped`, or `Superseded`. IF it is `Superseded`, THEN THE Implementing agent SHALL record which revision replaced it and stop. IF it does not finish in 30 minutes, THEN THE Implementing agent SHALL stop and report.
6. **Find the PostDeploy build.** THE Implementing agent SHALL get the PostDeploy action's `output.executionResult.externalExecutionId` from `list-action-executions --filter pipelineExecutionId=<id>`, then from `batch-get-builds` the `phases[].phaseType` and `phaseStatus` and `logs.groupName` and `logs.streamName`.
7. **Read the log.** THE Implementing agent SHALL read the stream with `get-log-events` or `filter-log-events` and SHALL copy into the Record only: the `--- Testing Post-Deploy Scripts ---` header, `PASS` and `FAIL` lines, `Test Suites:` and `Tests:` lines, `Phase complete:` lines, and `[0N-...] INFO:` lines.
8. **Push 1 expected result (red), proves R1.** THE Execution SHALL be `Failed` at the PostDeploy stage, with Build and Deploy `Succeeded`; `PRE_BUILD` SHALL be `FAILED`; the stream SHALL contain no `[01-export-api-spec]` line; the static site and verifier sections SHALL pass; and the new section SHALL show `Tests: 3 failed, 116 passed, 119 total` with the three tests from Requirement 2.1.
9. **Push 2 expected result (green), proves R2.** THE Execution SHALL be `Succeeded`; the new section's `Test Suites:` and `Tests:` lines SHALL contain no `failed` count and SHALL show the suite and test totals of the last local run; the stream SHALL contain a line starting `[04-consolidate-and-deploy] INFO: Deployment complete` and `[05-verify-deployment] INFO: Outcome: passed`. THEN `curl -sS -o /dev/null -w '%{http_code}' --max-time 20` on `/`, `/docs/api/`, and `/docs/tools/` at `https://${CLOUDFRONT_DOMAIN}` SHALL each return `200`, and one unkeyed `server/discover` POST to `MCP_ENDPOINT` SHALL return `200`. Each request SHALL be made once. IF any of the four returns a status other than `200` or curl exits non-zero, THEN THE Implementing agent SHALL record the path, status, and curl exit code of all four, SHALL NOT repeat any request, and SHALL stop and report.
10. **Push 1 not as expected.** IF push 1 is red inside the new section for another reason caused by this change (for example `npm ci` failed), THEN R1 is still shown: THE Implementing agent SHALL record it and fix it in push 2, with no corrective push 1. IF push 1 is green, or red outside the new section, THEN THE Implementing agent SHALL stop and report.
11. **Push 2 not green.** IF the failure is caused by this spec's change (the new section, a buildspec parse error, a changed documentation output), THEN THE Implementing agent SHALL fix on `dev`, repeat Requirement 12, and make a Corrective push, at most 3 Corrective pushes in total, then stop and report with the execution IDs, the filtered log lines, and what was tried.
12. **Not caused by this change.** IF the failure is in Build or Deploy, a `05` core check this spec does not touch, or a verifier or static-site test, THEN THE Implementing agent SHALL record the evidence and stop, and SHALL NOT fix code outside this spec.
13. Between push 1 and push 2, `dev` and `test` hold the deliberately red commit. THE Implementing agent SHALL make push 2 as soon as its local checks pass, and SHALL record the window (push 1 time to push 2 run end) in the Record.
14. **Merge the Push 2 branch (P1).** WHEN push 2's work is on the Push 2 branch (Requirement 9.6) and push 1's result meets criterion 8 or the first case of criterion 10, THE Implementing agent SHALL, on `dev`: IF `dev` is an ancestor of `revive-push2`, THEN run `git merge --ff-only revive-push2`; ELSE (the O1 merge in criterion 4 moved `dev`) run `git merge --no-ff -m "0-0-8-revive-postdeploy-tests: merge revive-push2 into dev" revive-push2`. ON a merge conflict, THE Implementing agent SHALL run `git merge --abort`, record, and stop. THEN THE Implementing agent SHALL repeat Requirement 12.1 and 12.3 to 12.7 on `dev`, make push 2 with criterion 4, and after push 2 is on `origin/test` delete the local branch with `git branch -d revive-push2` (which refuses an unmerged branch). THE Push 2 branch SHALL NOT be pushed, rebased, or reset.

### Requirement 15: Verification record and manual checks

**User Story:** As the owner, I want one file that shows what the agent proved and lists what I still need to do, so that I can promote the change with confidence.

#### Acceptance Criteria

1. THE Implementing agent SHALL write the Record with: the baseline (Requirement 2.1); the order check result (Requirement 9), and, when the Push 2 branch was used, its commits and how it was merged into `dev` (Requirement 14.14); the local results (Requirement 12); for each push, the commit SHAs, execution IDs, start and end times, durations, stage and phase statuses, and the filtered log lines; the HTTP and MCP status codes; and any deviation from these requirements with its reason.
2. THE Record SHALL follow Requirement 11 and SHALL contain no `.env` value.
3. THE Record SHALL list these Owner checks as unchecked boxes: push `dev` and `test` if the sandbox refused `git push`; decide whether to wait or release the order if Requirement 9 stopped the run; promote `test` to `beta` and `main`, and after each PostDeploy there confirm the `--- Testing Post-Deploy Scripts ---` section passed; carry out any AWS write a run showed to be needed (none is planned); and update the `TODO.md` line for this spec, with suggested wording, because "fold into prune-tests-and-ensure-automation" no longer applies (D4) and the file holds the Owner's uncommitted edits.
4. THE Record SHALL list the handover to the Prune spec from PLAN.md Section 6.8: the Package manifests, the New block and the two tests that pin it, lint for the Package, the `docs/developer/testing.md` entry with the Linux-only note, `--ignore-scripts` (S2), the ISSUE link correction, and the marker-comment note.
5. AFTER the green run, THE Implementing agent SHALL commit the Record, `CHANGELOG.md` (Requirement 17), and this spec's documents on `dev` and push `dev` only. This commit SHALL NOT be merged into `test`, because it changes no deployed or tested file.
6. A manual check that is not done SHALL NOT block completion of `tasks.md`. A stop under Requirements 9.6, 14.2, 14.4, 14.5, 14.9, 14.10, 14.11, 14.12, or 14.14 SHALL end the run with a report that names the step, the evidence, and the decision the Owner must make.

### Requirement 16: Documentation and release tooling

**User Story:** As a maintainer or operator, I want the documents that list the PostDeploy tests and the test packages to include the Package, so that nothing describes the old state (AGENTS.md section 9).

#### Acceptance Criteria

1. `ARCHITECTURE.md` (the paragraph at lines 928 to 931 on 2026-12-10) SHALL say that three packages are installed and tested in `pre_build`, and SHALL list `application-infrastructure/tests/postdeploy` with what it tests and that a failing test stops the build before any script runs.
2. `docs/admin-ops/post-deploy-verification.md` (line 134) SHALL say that a failing test in either test package stops the build in `pre_build` before any post-deploy script runs, so `05` does not run for that deployment, and that this is a code problem unrelated to the deployed stage.
3. `docs/developer/release-process.md` SHALL list `tests/postdeploy` in the step that runs every test suite (line 43), and the `minimatch` override row (line 144) SHALL name 12 projects including `tests/postdeploy` and state the override as `^11.0.12`, the value in every `package.json` that sets it.
4. `.kiro/skills/prepare-release/SKILL.md` SHALL add a row for `application-infrastructure/tests/postdeploy` with `NODE_ENV=test npm test` and a 300 s timeout, after the `tests/postdeploy-verify` row (line 35).
5. THE Implementing agent SHALL confirm that `DEPLOYMENT.md`, `docs/developer/post-deploy-verification.md`, and `docs/end-user` describe nothing this change alters, and SHALL record that check in the Record instead of editing them.
6. THE System SHALL NOT edit `docs/developer/testing.md`, which the Prune spec owns (D1).
7. Edited Markdown SHALL follow the Markdown documentation standard: a language on every code fence, no skipped heading level, and relative links that resolve.

### Requirement 17: Changelog

**User Story:** As a contributor or deployer, I want the release notes to say that the PostDeploy stage now runs the post-deploy script tests, so that a PostDeploy failure in `pre_build` is not a surprise.

#### Acceptance Criteria

1. IN the final task, THE Implementing agent SHALL repeat the changelog version lookup. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entry SHALL go under it. IF the newest heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL leave `CHANGELOG.md` unchanged, record why in the Record, and report it to the Owner.
2. THE entry SHALL be under `### Changed`, in the category order of the application changelog convention, creating that heading only if it does not exist.
3. THE entry SHALL start with its components (`buildspec-postdeploy.yml` and `tests/postdeploy`) and SHALL say: the PostDeploy stage now installs and runs the `tests/postdeploy` suites in `pre_build`, after the verifier's tests; a failing test fails the build before any post-deploy script runs, so the site is not published and `05` does not run for that deployment; the suites now test the real scripts with stub commands; and contributors run the package with `npm ci --include=dev` and `npm test` in `application-infrastructure/tests/postdeploy`, on Linux.
4. THE entry SHALL end with `[Spec: 0-0-8-revive-postdeploy-tests](.kiro/specs/0-0-8-revive-postdeploy-tests/)` and SHALL carry no issue link, because the issue has no GitHub number.
5. THE Implementing agent SHALL NOT change a dated section, the intro text under any heading (including the placeholder line under `## v0.0.8 (unreleased)`), or another spec's entry.

### Requirement 18: Scope boundaries

**User Story:** As the owner, I want the boundaries stated, so that this spec does not collide with the prune spec or touch infrastructure (D1, D4, D16).

#### Acceptance Criteria

1. THE System SHALL change files only in: the Package; `buildspec-postdeploy.yml` (the New block only); `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (one added test); the documents in Requirement 16; `CHANGELOG.md`; and this spec directory.
2. THE System SHALL NOT change `postdeploy-scripts/`, `src/static/`, `buildspec.yml`, `template.yml`, `template-openapi-spec.yml`, any IAM policy, the pipeline, any upstream Atlantis template, or the Verifier package's `package.json`, lockfile, or other tests.
3. THE System SHALL NOT add lint, `npm audit`, `--ignore-scripts`, Dependabot entries, or marker comments for the Package, and SHALL NOT touch `tests/kiro-skills`, `tests/unit/models`, or Lambda tests. These belong to the Prune spec (D1, D16).
4. THE System SHALL NOT edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/`, or any other spec directory, and SHALL NOT create or file an issue.
5. THE System SHALL add no new AWS resource, template parameter, or IAM permission, and SHALL NOT add an npm `cache:` section to the buildspec.
