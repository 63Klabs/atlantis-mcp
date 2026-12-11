# Implementation Plan: Revive the post-deploy tests

## Overview

This plan implements [design.md](design.md) so that every suite in `application-infrastructure/tests/postdeploy` runs in the PostDeploy `pre_build` phase, tests the real post-deploy scripts and helpers, and fails the build before any script runs:

- push 1: exact-pinned dependencies, a lockfile, an interim CommonJS Jest config, and the new `pre_build` block, expected to fail on the three stale tests (red)
- push 2: the ESM package, the run helper with stub `aws` and `pandoc`, the rewritten and converted suites, the convention checks, both buildspec guards, and the documentation edits, expected to pass (green)
- a read-only verification of the `test` stage, the verification record, and the changelog entry

The tasks follow the design's implementation order:

1. **Push 1 work (tasks 1 and 2):** baseline, runbook functions, push 1 contents, commit C1.
2. **Order check (task 3):** the prune spec's phase 1 must be finished on `test`. If it is not, push nothing, do the push 2 work on the local branch `revive-push2`, and stop (P1).
3. **Push 1 (task 4):** expected red run.
4. **Push 2 work (tasks 5 to 7):** on `dev`, or on `revive-push2` if task 3 failed.
5. **Push 2 (task 8):** expected green run, with at most 3 corrective pushes.
6. **Verification (task 9):** HTTP and one unkeyed MCP request.
7. **Documentation (task 10):** the no-edit checks of Requirement 16.5, and a review of the edits push 2 carried.
8. **Final (task 11):** `VERIFICATION.md`, the `CHANGELOG.md` entry, and a commit to `dev` only.

Paths are relative to the repository root. `PKG` is `application-infrastructure/tests/postdeploy`, `VER` is `application-infrastructure/tests/postdeploy-verify`, `SCRIPTS` is `application-infrastructure/postdeploy-scripts`. "Component", "L1" to "L8", "M1" to "M5", "R0" to "R12", "R1a", and "R10a" are sections of [design.md](design.md). Requirement numbers refer to [requirements.md](requirements.md). D1 to D16 are PLAN.md decisions; O1, O2, P1, P2, and P3 are the owner's answers recorded in requirements.md. Line numbers were read on 2026-12-11 at `6714bc0`; find each edit by its text.

### Rules for the whole plan

Every task follows these rules. Tasks repeat the ones that matter most where they apply.

- **No owner input.** Do not ask the owner anything. Where these tasks or the design leave a choice, take the option closest to PLAN.md, record it in `VERIFICATION.md` under "Deviations", and continue. Stop only under the stop conditions below.
- **`.env` values.** Load `.env` from the repository root with `set -a; . ./.env; set +a` only, as in R0. Never run `set -x`, `cat .env`, `env`, `printenv`, `curl -v`, or `echo` on a value. Refer to variables by name only. Never print, log, commit, or write `TEST_MCP_API_KEY` or any other `.env` value into a file, a commit, test output, or `VERIFICATION.md`. Write names built from `.env` values as expressions, such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`, and account IDs as `<account-id>` (Requirement 11). No step uses `TEST_MCP_API_KEY`. Load `.env` only in shells that run runbook commands (AWS, git push, the scan); run Jest in a shell that has not loaded it.
- **Scan before every commit.** Every commit goes through `commit_with_scan` (R4), which runs the O2 value scan on the staged added lines and the message. On a `MATCH`, do not commit: replace the value with its expression, re-stage, and run it again (Requirement 11.6).
- **Git.** Allowed without asking: commit on `dev` (and on the local branch `revive-push2` under task 3), merge `dev` into `test` by fast-forward only, and push `dev` and `test` to `origin`. Not allowed: merging into or pushing `beta` or `main`, pushing to the `github` remote, pushing `revive-push2` or any other branch, force-pushing, rebasing, amending, resetting, or rewriting any commit. Commit messages start with `0-0-8-revive-postdeploy-tests:`. Stage by explicit path; never `git add -A` or `git add .`. Never stage `TODO.md` (the owner's uncommitted edit), `.env`, or another spec's files (Requirement 10).
- **AWS.** Read-only, and only these calls, each with `"${AWS_ARGS[@]}"` (`--profile "$PROFILE" --region "$REGION"`): `codepipeline list-pipeline-executions`, `list-action-executions`, `get-pipeline-execution`, `get-pipeline-state`; `codebuild batch-get-builds`; `logs filter-log-events`, `get-log-events`, `describe-log-streams`; `cloudformation describe-stacks` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME` (skip while empty), and the pipeline stack. Use `--query` so only statuses, IDs, and SHAs print. No call that creates, changes, starts, retries, stops, deletes, or deploys anything; no SSM or Secrets Manager read. A pipeline re-run requires a push (Requirements 10.3, 10.4, R11).
- **Requests.** Only HTTPS GET and HEAD to `https://${CLOUDFRONT_DOMAIN}` and one unkeyed `server/discover` POST to `MCP_ENDPOINT` after the green run, as in R10 (Requirement 10.5).
- **Tests.** New suites are Jest `*-tests.jest.mjs` or `*-property-tests.jest.mjs`. Call the Jest binary directly from a shell under `timeout 300s`. No test calls `npm test`, `npm run`, or starts a test runner. Every test that spawns a process has a Jest timeout of at most 120 s, every spawn a `timeout` of at most 30 000 ms, and spawning property tests use at most 10 runs. Before and after each Jest run, check `ps aux | grep -E "jest" | grep -v grep`; leave other agents' processes alone; if this run's process count grows, kill only this package's processes (`pkill -f "jest.*tests/postdeploy"`), record, and stop (workspace test rules, Requirement 12.1).
- **Scope.** Change only the files in Requirement 18.1. Do not edit `SCRIPTS/`, `src/static/`, `buildspec.yml`, `TODO.md`, `ISSUE.md`, the decisions in `PLAN.md`, `docs/developer/testing.md`, or `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/` (read it only). Create no issue.
- **Stop and report.** Stop, and report the step, the evidence, and the decision the owner must make (Requirement 15.6), when: the baseline differs (task 1.3); the order check fails (task 3, after the local work); the pipeline stays busy for 30 minutes; the ride-along check lists a foreign path; a merge conflicts, a `--ff-only` merge fails, or `origin` rejects a push (never pull and retry); the sandbox refuses `git push` (write the exact commands into `VERIFICATION.md`); an execution is `Superseded` or does not finish in 30 minutes; push 1 is green or red outside the new section; push 2 still fails after 3 corrective pushes; an HTTP or MCP check after the green run is not `200` (task 9.1, no repeat); a failure is not caused by this change; a run shows that an AWS write is needed; or Jest processes grow (R11).
- **Retry cap.** At most 3 corrective pushes in total after push 2's first failure, each only for a failure caused by this change (Requirement 14.11). Push 1 is never repeated (Requirement 14.10).

### How to run tests

```bash
# Package, interim CommonJS form (push 1)
cd application-infrastructure/tests/postdeploy
npm ci --include=dev
timeout 300s node ./node_modules/jest/bin/jest.js --config jest.config.js --ci

# Package, final ESM form (push 2)
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js unit/run-script-security-tests.jest.mjs

# Verifier package
cd ../postdeploy-verify
npm ci --include=dev
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
```

After each run, check L8: no `postdeploy-run-*` directory left in `${TMPDIR:-/tmp}`, and `git status --porcelain -- application-infrastructure` shows only intended files.

### Tool-call timeouts

Set the tool's command timeout to at least 600 000 ms for `npm ci` and full Jest runs, and to 900 000 ms for each `poll_execution 14` call (R7). The 30-minute cap per execution is counted from the push, across at most three poll calls.

## Tasks

- [ ] 1. Prepare and record the baseline (push 1 work)
  - [ ] 1.1 Preflight
    - Confirm the branch is `dev` (`git branch --show-current`), run `git fetch origin`, and record `git rev-parse --short dev origin/dev origin/test`
    - Save `git status --short` in working notes as the list of paths this work did not create (on 2026-12-11: `TODO.md` modified; untracked `PLAN.md`, `requirements.md`, `design.md` here and the prune spec's files). None of them is staged except this spec's documents in task 11
    - Check that `revive-push2` does not exist yet (`git branch --list revive-push2`). If it exists, this is a resumed run: skip to task 3
    - Check the tools: Node 24, npm, GNU `sed`, `grep -P`, `jq`, `curl`, `python3` with `yaml`, AWS CLI v2. `pandoc` is not needed locally (the stub replaces it)
    - Check no Jest process from this package is running
    - _Requirements: 10.6, 12.1, 18.4_
  - [ ] 1.2 Write the runbook functions
    - Write `${TMPDIR:-/tmp}/revive-runbook.sh`, outside the repository, with `scan_staged` and `commit_with_scan` (R4), `poll_execution` and `poll_idle` (R7, R5), `filter_section` with `--failing-titles` (R9), and `redact` (R9). Code only, no values
    - In a shell set up as in R0, source it and run `scan_staged` on an empty message file with nothing staged: expect no `MATCH` line, at most a `SKIPPED (empty): NETWORK_STACK_NAME` line, and return code 0. No value may appear in the output
    - _Requirements: 11.1, 11.6, 14.1_
  - [ ] 1.3 Run the baseline (L1) and start the Record
    - Run the ISSUE.md Reproduce command in a shell without `.env` (if `src/lambda/read-function/node_modules` is missing, run `npm ci --include=dev` there first; no tracked file changes)
    - Expected: `Test Suites: 2 failed, 23 passed, 25 total`, `Tests: 3 failed, 116 passed, 119 total`, failing titles "should not reference any JavaScript framework or external JS files", "should use inline CSS (style tag in head)", and "should merge default values with beta overrides for beta stage"
    - If the result differs, record the difference and stop with a report
    - Create `.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md` from the R12 skeleton and fill in the Baseline section. It stays untracked until task 11
    - _Requirements: 2.1, 15.1, 15.2_

- [ ] 2. Build push 1 and commit C1 (push 1 work)
  - [ ] 2.1 Interim package files
    - Re-read the pins in `VER/package.json`. Write `PKG/package.json` as in component 1.1 with those exact versions (30.5.2, 30.5.2, 4.10.2, 4.3.2 on 2026-12-10) and the same `minimatch` override, no `"type"` field, `"test": "node ./node_modules/jest/bin/jest.js --config jest.config.js"`, no runtime `dependencies`, no `lint` or `audit` script
    - Write the interim CommonJS `PKG/jest.config.js` from component 1.1: `modulePaths` and the `path` import removed, `testMatch` unchanged
    - _Requirements: 1.1, 1.2, 13.1_
  - [ ] 2.2 Lockfile
    - In `PKG`, run `npm install` once to create `package-lock.json`, then `rm -rf node_modules && npm ci --include=dev` to prove it installs
    - Confirm `git check-ignore -v PKG/package-lock.json` prints nothing and `node_modules/` is ignored
    - _Requirements: 1.3_
  - [ ] 2.3 The `pre_build` block
    - Insert the block from component 5 into `application-infrastructure/buildspec-postdeploy.yml` after the verifier's `cd "$CODEBUILD_SRC_DIR"` (line 68) and before `build:`: one blank line, the two comment lines, five list items at six spaces
    - L7 for the working tree: `git diff --numstat -- application-infrastructure/buildspec-postdeploy.yml` shows `8 0`; the `python3 -c "import yaml; …"` parse passes. No other line of either buildspec changes
    - _Requirements: 7.1, 7.2_
  - [ ] 2.4 Local gate for push 1 (L2, L3, L8)
    - L2 in `PKG` with the interim command: expect `Tests: 3 failed, 116 passed, 119 total` with the three titles from task 1.3. Any other result: fix the package files, not the suites
    - L3 in `VER`: no failed test (the verifier's buildspec tests at 81-117 still pass with the new block)
    - L8: no leftovers
    - _Requirements: 7.3, 12.1, 12.2, 12.3, 13.2_
  - [ ] 2.5 Commit C1
    - Stage exactly `PKG/package.json`, `PKG/package-lock.json`, `PKG/jest.config.js`, and `application-infrastructure/buildspec-postdeploy.yml`. Check `git diff --cached --stat` lists only these four
    - In a shell set up as in R0, run `commit_with_scan "0-0-8-revive-postdeploy-tests: pin tests/postdeploy test dependencies and run them in PostDeploy pre_build"`. On `MATCH`, follow the scan rule. Do not push
    - Record the C1 short SHA in `VERIFICATION.md`
    - _Requirements: 10.6, 11.6, 13.1, 13.2_

- [ ] 3. Order check (before push 1 only)
  - Load `.env` as in R0 and run R1 exactly. Pass when: a gate commit with the prefix `0-0-8-prune-tests-and-ensure-automation:` is found on `origin/test`; some execution line is `Succeeded` with `probe=absent` and `gated-lines=2` or more; and the newest printed line is `Succeeded`. Record the gate commit's short SHA and the printed lines (they hold only execution IDs, statuses, short SHAs, and counts)
  - **If it passes:** continue with task 4. If `revive-push2` exists (a resumed run), task 4 pushes from `dev` and leaves the branch as it is
  - **If it fails (P1, R1a):** do not push anything to `origin`. Expect this while the prune spec's phase 1 is in progress (Requirement 9.5). Keep C1 on `dev`; confirm `dev` points at C1 (its subject starts with `0-0-8-revive-postdeploy-tests: pin tests/postdeploy`); run `git switch -c revive-push2`; then do tasks 5, 6, and 7 on `revive-push2`. Task 7.4 switches back to `dev`, records, and stops with a report. A later run resumes at this task
  - Do not edit any file in the prune spec's directory
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_

- [ ] 4. Push 1, expected red
  - [ ] 4.1 Idle check, git, and push
    - Idle check (R5): the newest execution is not `InProgress` or `Stopping`; otherwise `poll_idle` every 60 s for up to 30 minutes, then stop
    - Run R5 one step at a time on `dev`: `git fetch origin`; the O1 branch (no merge, `--ff-only origin/dev`, or the prefixed `--no-ff` merge commit; never rebase; on conflict `git merge --abort` and stop); the ride-along check prints `ride-along ok` (otherwise stop); `git status --porcelain --untracked-files=no` shows only `TODO.md`; `git push origin dev`; `git switch test && git merge --ff-only origin/test && git merge --ff-only dev && git push origin test`; `git switch dev`
    - If any `--ff-only` fails, a push is rejected, or `git switch` refuses: switch to `dev`, record, stop. If the sandbox refuses `git push`: write the exact commands into `VERIFICATION.md` and stop; resume at task 4.2 after the owner pushes
    - Record the pushed `origin/test` SHA and the push time (UTC); this starts the red window
    - _Requirements: 10.1, 10.2, 10.7, 14.2, 14.3, 14.4_
  - [ ] 4.2 Wait for the execution
    - `poll_execution <pushed SHA> 14`, at most three calls, 30 minutes from the push (R7). Tool timeout 900 000 ms per call
    - `Superseded`: record the replacing revision (idle-check command) and stop. Not finished in 30 minutes: record the last status and stop
    - _Requirements: 14.5_
  - [ ] 4.3 Read the PostDeploy build and compare with the expected red result
    - R8: action table (stage, action, status, times), PostDeploy build UUID only (`${BUILD_ID##*:}`), phases, log group and stream. Write the log group as `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`
    - R9: filter and redact the stream into a `mktemp` file outside the repository; run `filter_section --failing-titles`
    - Expected: execution `Failed`; Source, Build, and Deploy `Succeeded`, PostDeploy `Failed`; `Phase complete: PRE_BUILD State: FAILED`; `script-lines 0` (no `[01-export-api-spec]` line); the static site and verifier `Test Suites:` lines have no `failed`; the new section has `--- Testing Post-Deploy Scripts ---`, `FAIL` lines for `unit/landing-page.test.js` and `unit/settings-loader.test.js`, `Test Suites: 2 failed, 23 passed, 25 total`, `Tests:       3 failed, 116 passed, 119 total`, and exactly the three titles from task 1.3
    - Red inside the new section for another reason caused by this change (for example `npm ci` failed): R1 is still shown. Record it, plan the fix into push 2, and continue. No corrective push 1
    - Green, or red outside the new section (Build, Deploy, the static site or verifier tests): record the evidence and stop
    - _Requirements: 7.4, 10.3, 10.4, 11.5, 11.7, 14.6, 14.7, 14.8, 14.10, 14.12_
  - [ ] 4.4 Record push 1
    - Write into `VERIFICATION.md` under "Push 1 (expected red)": C1 SHA, execution ID, start, end, duration, action table, PostDeploy phases, build UUID, the redacted filtered lines, the failing titles, and `script-lines 0`
    - Continue with task 5 at once (or task 8.1 if `revive-push2` holds the push 2 work), so the red window stays short
    - _Requirements: 14.13, 15.1, 15.2_

- [ ] 5. Push 2 work: package and helpers (on `dev`, or on `revive-push2` after a failed task 3)
  - [ ] 5.1 Record the old per-file test counts
    - With the interim config, run each of the 25 old suites alone with `--json --outputFile=<mktemp file outside the repository>` and record `numTotalTests` per file for the conversion table (Requirement 5.4). Do this before changing the config or deleting any old file
    - _Requirements: 5.4_
  - [ ] 5.2 Final ESM package form
    - Change `PKG/package.json` as in component 1.2 (`"type": "module"` after `"description"`, the `--experimental-vm-modules` test script) and replace `PKG/jest.config.js` with the ESM config from component 1.2
    - `npm ci --include=dev` passes and `git diff --quiet -- PKG/package-lock.json` is true
    - _Requirements: 1.1, 1.4_
  - [ ] 5.3 Helper loader
    - Create `PKG/helpers/load-helpers.mjs` as in component 2, with JSDoc on every export. The helpers in `SCRIPTS/` are not changed
    - _Requirements: 5.2_
  - [ ] 5.4 Run helper and stubs
    - Create `PKG/helpers/run-script.mjs` as in component 3: the header comment (3.1, including the Linux-only note); the exports in 3.2 with JSDoc and the path-escape check; the `aws` and `pandoc` stubs and the `node` symlink (3.3); the resolution check (3.4); `buildEnv` with the allowlisted environment of 3.5, including `AWS_EC2_METADATA_DISABLED: 'true'` (P2), and the caller allowlist that throws `run-script: variable not allowed: <name>`; and `expectedCalls` (3.6)
    - `// >!` comments on each control: allowlisted environment, stub-first `PATH`, AWS variables, resolution check, path check, `removeSandbox` not following the symlink
    - `execFileSync('bash', [...])` with argument arrays and a `timeout` of at most 30 000 ms; no shell strings except the fixed `command -v` literal
    - The helper reads no `.env` and names no `.env` variable
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.8, 3.9_

- [ ] 6. Push 2 work: suites (same branch as task 5)
  - [ ] 6.1 Security suite
    - Create `PKG/unit/run-script-security-tests.jest.mjs` with the four tests in the component 4.3 `run-script-security` row: parent dummy credentials and bucket do not reach the child and `s3 sync` names the fake bucket; the child has `AWS_EC2_METADATA_DISABLED=true` and no `AWS_` name beyond the four allowed; the resolution check names `stub/`; `buildEnv` rejects `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, and `HOME`; no other file in `PKG` reads `.env` or names `TEST_MCP_API_KEY`, `MCP_ENDPOINT`, `CLOUDFRONT_DOMAIN`, or `PIPELINE_ARN`
    - Save and restore each `process.env` variable in `beforeEach` and `afterEach`; remove the sandbox in `afterEach`. Jest timeout 120 s
    - Run it alone; it passes
    - _Requirements: 3.7, 3.9_
  - [ ] 6.2 Convert the nine non-spawning property suites
    - Convert `apigw-url-preserved`, `apigw-url-replacement`, `breadcrumb-dir-name`, `breadcrumb-footer-position`, `breadcrumb-index-page`, `breadcrumb-sub-page`, `settings-merge`, `token-replacement`, and `unresolved-tokens` to `property/<name>-property-tests.jest.mjs` with the rules in component 4.1. Keep every `describe`, `it`, assertion, and `numRuns: 100`
    - Run each new file alone; all pass
    - _Requirements: 5.1, 5.2, 5.3_
  - [ ] 6.3 Convert `apply-settings`, `breadcrumb-footer-css`, and `resolve-and-render-spec`
    - Convert to `unit/<name>-tests.jest.mjs` with component 4.1. `apply-settings`: the CLI call gets `timeout: 15000` and a `mkdtempSync` target removed in `afterAll`. `resolve-and-render-spec`: read the expected title from `fixtures/openapi-sample.json` `info.title` (no stage-prefixed literal in the new file); do not edit the fixture
    - Run each alone; all pass
    - _Requirements: 5.1, 5.2, 5.3, 11.3_
  - [ ] 6.4 Re-aim the stale tests
    - Convert `landing-page` and `settings-loader` to `unit/*-tests.jest.mjs` and change only the bodies in component 4.2: no `<script src>`, inline scripts allowed, framework checks kept; linked stylesheets resolved as URLs and found under `src/static/public/`; beta expects `{ ...settings.default, ...settings.beta }`
    - Do not change `index.html`, `settings.json`, or `settings-loader.js`
    - Run each alone; all pass
    - _Requirements: 2.2, 2.3, 2.4, 2.5_
  - [ ] 6.5 Convention suite
    - Convert `error-handling` to `unit/error-handling-tests.jest.mjs` as in component 4.4: the `[0-9][0-9]-*.sh` glob, the expectations table with `05` having no `ERROR:` lines, the unlisted-script test, prefix and strict-mode checks, `bash -n` with `execFileSync` and a 10 000 ms timeout, `ERROR:` to stderr where present, and the unchanged `01` and `04` environment-variable tests
    - Run it alone; it passes
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [ ] 6.6 Buildspec suite and cross-guard
    - Convert `buildspec-structure` to `unit/buildspec-structure-tests.jest.mjs`, keep its nine tests, and add the `pre_build phase` tests in component 4.5 (exact-string `cd` match)
    - Add the one cross-guard test from component 6 to `VER/buildspec-and-wrapper-tests.jest.mjs` inside the `post-deploy buildspec` describe; change no other verifier test, `package.json`, or lockfile
    - Run the new `PKG` suite alone and L3 in `VER`; both pass
    - _Requirements: 8.1, 8.2, 8.3_
  - [ ] 6.7 Rewrite `stack-name-derivation` (runs `01`)
    - Create `property/stack-name-derivation-property-tests.jest.mjs` with the three tests in component 4.3: 10 runs, stack name and `env.sh` checked, determinism, missing `PREFIX` error with no stub call. Stub calls asserted with `expectedCalls`
    - Pass `seed: Number(process.env.FC_SEED)` when `FC_SEED` is set; Jest timeout 120 s
    - Run it alone; it passes
    - _Requirements: 3.6, 4.1, 4.7, 4.8_
  - [ ] 6.8 Rewrite `output-isolation` (runs `02` and `03`)
    - Create `property/output-isolation-property-tests.jest.mjs` with the three tests in component 4.3: `02` writes only under `build/staging/api-docs/` and calls no stub; 5 runs of `03` write only under `build/staging/markdown-docs/` with `docs/end-user` hashes unchanged and one `pandoc` call per `.md` file; nothing written outside `build/` and `docs/`
    - Run it alone; it passes
    - _Requirements: 3.6, 4.2, 4.7_
  - [ ] 6.9 Rewrite `path-mapping` and `directory-filtering` (run `03`)
    - Create both `property/*-property-tests.jest.mjs` files with the tests in component 4.3: output paths, `README.md` to `index.html`, the WARN line for a missing directory, L ∩ E output, the empty `PUBLIC_DOC_DIRS` case. 10 runs each, safe name alphabets filtered against names under `public/`
    - Run each alone; both pass
    - _Requirements: 3.6, 4.3, 4.7_
  - [ ] 6.10 Rewrite `link-rewriting` and `duplicate-h1-removal` (run `03` once each)
    - Create both `unit/*-tests.jest.mjs` files with `beforeAll` running `03` once on the fixtures in component 4.3 (inline-HTML anchors for every link case; four H1 layouts). Keep the 11 and 7 old titles; add the two breadcrumb and footer tests. `beforeAll` timeout 120 s; remove the sandbox in `afterAll`
    - Run each alone; both pass
    - _Requirements: 3.6, 4.4, 4.7_
  - [ ] 6.11 Rewrite `consolidation` (runs `04`)
    - Create `property/consolidation-property-tests.jest.mjs` with the three tests in component 4.3: 5 runs, every staged file and every `public/` file in `build/final`, `openapi.json` copied, stub calls including `s3 sync … --delete` with the fake bucket, no overwrite, stale file removed
    - Run it alone; it passes
    - _Requirements: 3.6, 4.5, 4.7_
  - [ ] 6.12 Delete the old suites and run the whole package (L4)
    - `git rm` the 23 old `*.test.js` files that have a new file, and `property/script-tag-case-bug.property.test.js` and `property/script-tag-case-preservation.property.test.js` (no replacement)
    - Confirm `find PKG -name '*.test.js' -not -path '*/node_modules/*'` prints nothing and no CommonJS Jest config remains
    - L4: 24 suites, no failed suite or test. Record the totals; push 2's green run must show them
    - Record each new file's `numTotalTests` next to its old count (task 5.1). Every missing test must be one of the Requirement 2 changes or the deleted pair
    - L8: no leftovers, and `git status --porcelain -- SCRIPTS application-infrastructure/src` is empty
    - Scope check: `git diff --name-only origin/test HEAD` plus the working tree lists only files allowed by Requirement 18.1; no lint, audit, `--ignore-scripts`, Dependabot, or marker-comment change; no template, IAM, or pipeline file
    - _Requirements: 1.5, 1.6, 4.6, 4.8, 5.4, 18.1, 18.2, 18.3, 18.5_

- [ ] 7. Push 2 work: local gate and commits (same branch as task 5)
  - [ ] 7.1 Gate and commit C2
    - L3 in `VER` (the cross-guard is listed as passed), L4 in `PKG`, L5 (the security and consolidation suites with dummy `AWS_ACCESS_KEY_ID` and `S3_STATIC_HOST_BUCKET` in the parent shell, no `.env` loaded), L8
    - Stage by path: `PKG/package.json`, `PKG/jest.config.js`, `PKG/helpers/`, every new suite under `PKG/unit/` and `PKG/property/`, the `git rm` deletions, and `VER/buildspec-and-wrapper-tests.jest.mjs`. Check `git diff --cached --stat`; the lockfile and buildspecs are not in it
    - `commit_with_scan "0-0-8-revive-postdeploy-tests: ESM package, real-script suites with stub aws and pandoc, convention checks, and buildspec guards"`
    - _Requirements: 12.3, 12.4, 12.6, 13.3_
  - [ ] 7.2 Documentation edits and commit C3
    - These edits go in push 2 as C3 (Requirement 13.3, P3); task 10 only re-reads them after the green run
    - Make the edits in component 7: `ARCHITECTURE.md:928` and the new bullet after line 930; `docs/admin-ops/post-deploy-verification.md:134`; `docs/developer/release-process.md:43`, `:140`, and `:144`; the new row after `.kiro/skills/prepare-release/SKILL.md:35`
    - Review each edited file against the Markdown standard: a language on every code fence, no skipped heading level, relative links resolve
    - Do not edit `docs/developer/testing.md`, `DEPLOYMENT.md`, `docs/developer/post-deploy-verification.md`, or `docs/end-user`
    - Stage the four files by path; `commit_with_scan "0-0-8-revive-postdeploy-tests: document the tests/postdeploy pre_build step"`
    - _Requirements: 13.3, 16.1, 16.2, 16.3, 16.4, 16.6, 16.7_
  - [ ] 7.3 Mutations (L6) and L7
    - With C2 and C3 committed and no other uncommitted change in the target files, run M1 to M5 one at a time, back to back (confirm each line number with `grep -n` first): after each, run the affected package (`PKG`; for M5 also `VER`), confirm at least one test fails (for M5 both guards), `git restore <file>`, and confirm `git status --porcelain -- <file>` is empty
    - Afterwards L3 and L4 pass again. L7: YAML parses and `git diff --numstat origin/test HEAD -- application-infrastructure/buildspec-postdeploy.yml` shows `8 0` (before push 1 is on `origin/test`) or nothing (after)
    - Record each mutation, its failing test names, and "restored" in `VERIFICATION.md`
    - _Requirements: 8.4, 12.5, 12.7_
  - [ ] 7.4 Branch check
    - If this work ran on `revive-push2` (task 3 failed): `git switch dev`; record in `VERIFICATION.md` the order check lines, the C1 short SHA on `dev`, and the C2 and C3 short SHAs on `revive-push2` (`git log --oneline dev..revive-push2`); then stop with a report that push 1 waits for the prune spec's phase 1. Do not push
    - Otherwise continue with task 8
    - _Requirements: 9.6, 15.1, 15.6_

- [ ] 8. Push 2, expected green
  - [ ] 8.1 Merge `revive-push2` into `dev` (only if it exists)
    - Only after task 4.3 met the expected red result or the "red inside the new section for another reason" case. Run R10a on `dev`: `git merge --ff-only revive-push2` when `dev` is an ancestor of it, otherwise the `--no-ff` merge commit from R10a (its fixed, prefixed message holds no value; its content was scanned when C2 and C3 were committed). On conflict: `git merge --abort`, record, stop
    - Repeat the push 2 local gate on `dev`: L3, L4, L5, L6 (task 7.3), L7, L8, because `dev` may now hold the prune spec's commits
    - _Requirements: 11.6, 12.1, 12.3, 12.4, 12.5, 12.6, 14.14_
  - [ ] 8.2 Idle check, git, and push
    - Same as task 4.1: idle check, R5 one step at a time, ride-along `ok`, push `dev`, fast-forward and push `test`, switch back to `dev`. Same stop rules
    - Record the pushed `origin/test` SHA and the push time
    - _Requirements: 10.1, 10.2, 14.2, 14.3, 14.4, 14.13_
  - [ ] 8.3 Wait for the execution
    - Same as task 4.2: `poll_execution <SHA> 14`, at most three calls, 30 minutes from the push. `Superseded` or a timeout: record and stop
    - _Requirements: 14.5_
  - [ ] 8.4 Read the PostDeploy build and compare with the expected green result
    - R8 and R9 as in task 4.3
    - Expected: execution `Succeeded`, all four stages `Succeeded`; `Phase complete: PRE_BUILD State: SUCCEEDED` and `Phase complete: BUILD State: SUCCEEDED`; in the new section, `PASS` lines only, and `Test Suites:` and `Tests:` lines with no `failed`, equal to task 6.12's totals (24 suites); a line starting `[04-consolidate-and-deploy] INFO: Deployment complete` (bucket redacted to `${S3_STATIC_HOST_BUCKET}`) and `[05-verify-deployment] INFO: Outcome: passed`
    - Failure caused by this change (the new section, a buildspec parse error, a changed documentation output): fix on `dev`, repeat the push 2 local gate (task 7.1 checks, task 7.3, L7, L8), commit with `commit_with_scan`, and make a corrective push with tasks 8.2 to 8.4. At most 3 corrective pushes in total; then stop with the execution IDs, the filtered lines, and what was tried
    - Failure not caused by this change (Build, Deploy, a `05` core check this spec does not touch, a verifier or static-site test): record the evidence and stop. `cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" --query 'Stacks[0].StackStatus'` may classify a Deploy failure
    - _Requirements: 1.6, 7.4, 10.3, 10.4, 14.6, 14.7, 14.9, 14.11, 14.12_
  - [ ] 8.5 Delete the local branch (only if it exists)
    - After push 2 is on `origin/test`: `git branch -d revive-push2`. If it refuses, the branch is not merged: record and stop (never `-D`)
    - _Requirements: 14.14_

- [ ] 9. Verify the test stage (read-only)
  - [ ] 9.1 HTTP and MCP checks
    - Run the R10 block once: `/`, `/docs/api/`, and `/docs/tools/` at `https://${CLOUDFRONT_DOMAIN}`, and one unkeyed `server/discover` POST to `MCP_ENDPOINT`. URLs reach `curl` through `--config <(printf …)`; bodies and errors go to `/dev/null`; only the path, status, and curl exit code print
    - Expected: four `200`s with curl exit 0. Any other status or a non-zero curl exit: record the path, status, and curl exit code of all four and stop with a report. Do not repeat a request (Requirement 14.9)
    - No request uses `TEST_MCP_API_KEY`
    - _Requirements: 10.5, 11.4, 11.5, 14.9_
  - [ ] 9.2 Record push 2
    - Write into `VERIFICATION.md` under "Push 2 (expected green)": commit SHAs, execution ID, start, end, duration, action table, phases, build UUID, the redacted filtered lines, and the four status codes. Add each corrective push with its reason, and the red window (push 1 time to push 2 run end)
    - _Requirements: 14.13, 15.1, 15.2_

- [ ] 10. Documentation check
  - Re-confirm with `grep -n "pre_build\|postdeploy-verify\|tests/postdeploy"` that `DEPLOYMENT.md`, `docs/developer/post-deploy-verification.md`, and `docs/end-user` describe nothing this change alters; record the result in `VERIFICATION.md` instead of editing them
  - Re-read the four documentation edits from task 7.2 against the green run: three packages in `pre_build`, the failure behavior, the 12 override projects at `^11.0.12`, and the `SKILL.md` row. If one is wrong, fix it on `dev` with `commit_with_scan` and include it in task 11's push of `dev`; it changes no deployed or tested file, so it needs no push to `test`
  - Confirm `docs/developer/testing.md` is unchanged
  - _Requirements: 16.5, 16.6, 16.7_

- [ ] 11. Record, changelog, and final commit (final task, `dev` only)
  - [ ] 11.1 Add the changelog entry
    - Repeat the version lookup now: `grep -n '^## v' CHANGELOG.md | head -3`. Continue only if the newest heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading. Otherwise leave `CHANGELOG.md` unchanged, record why in `VERIFICATION.md`, and report it
    - Append the entry from component 8 under the existing `### Changed` in that section, after its last entry. Do not touch the `- TODO` placeholder, dated sections, intro text, or other entries
    - Check against the convention: starts with its components, separator ` - `, spec link at the end pointing to this existing directory, no issue link
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_
  - [ ] 11.2 Finish `VERIFICATION.md`
    - Complete every R12 section: conversion counts, mutations, deviations from requirements.md with reasons, the handover to `0-0-8-prune-tests-and-ensure-automation` (PLAN.md Section 6.8 items), and the owner checks below as unchecked boxes, with the suggested `TODO.md` wording from R12
    - Search the file for leftover identifiers without printing them: stage the file and let `scan_staged` report by name in task 11.3
    - _Requirements: 11.2, 11.3, 11.7, 15.1, 15.2, 15.3, 15.4_
  - [ ] 11.3 Commit C4 and push `dev` only
    - Stage by path: `CHANGELOG.md` and this spec directory's `ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, and `VERIFICATION.md`. `git diff --cached --stat` lists nothing else
    - `commit_with_scan "0-0-8-revive-postdeploy-tests: verification record, CHANGELOG entry, and spec documents"`
    - Run R5 up to and including `git push origin dev` only. Do not merge into `test` and do not push `test`
    - Delete `${TMPDIR:-/tmp}/revive-runbook.sh` and every `mktemp` file this work created
    - _Requirements: 13.4, 15.5_
  - [ ] 11.4 Final report
    - Confirm `git status --short` shows only the paths saved in task 1.1 (minus this spec's committed documents), no `revive-push2` branch, and no Jest process from this package
    - Report: commit SHAs, push 1 and push 2 execution IDs and results, local and pipeline suite and test counts, mutation results, deviations, and the owner checks waiting in `VERIFICATION.md`
    - _Requirements: 15.1, 15.6_

## Owner-only manual checks (agents do not execute these)

> **Important**: These checks need the owner. An agent writes them into `VERIFICATION.md` as unchecked boxes in task 11.2 and does not perform them. Not doing them does not block completion of this plan (Requirement 15.6).

- [ ] If the sandbox refused `git push`: push `dev` and `test` with the commands written in `VERIFICATION.md`, then let an agent resume at task 4.2 or 8.3
- [ ] If the order check stopped the run (task 3): decide whether to wait for the prune spec's phase 1 or release the order, then let an agent resume at task 3
- [ ] Promote `test` to `beta` and `main`; after each PostDeploy run there, confirm the `--- Testing Post-Deploy Scripts ---` section passed
- [ ] Carry out any AWS write a run showed to be needed (none is planned)
- [ ] Update the `TODO.md` line for this spec with the wording suggested in `VERIFICATION.md` ("fold into prune-tests-and-ensure-automation" no longer applies, D4)

## Task Dependency Graph

The tasks run in order, one per wave. Task 3 is a gate: when it fails, tasks 5 to 7 run on `revive-push2` and the run stops at task 7.4; a later run resumes at task 3, then runs task 4 and task 8.1.

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2"] },
    { "id": 5, "tasks": ["2.3"] },
    { "id": 6, "tasks": ["2.4"] },
    { "id": 7, "tasks": ["2.5"] },
    { "id": 8, "tasks": ["3"] },
    { "id": 9, "tasks": ["4.1"] },
    { "id": 10, "tasks": ["4.2"] },
    { "id": 11, "tasks": ["4.3"] },
    { "id": 12, "tasks": ["4.4"] },
    { "id": 13, "tasks": ["5.1"] },
    { "id": 14, "tasks": ["5.2"] },
    { "id": 15, "tasks": ["5.3"] },
    { "id": 16, "tasks": ["5.4"] },
    { "id": 17, "tasks": ["6.1"] },
    { "id": 18, "tasks": ["6.2"] },
    { "id": 19, "tasks": ["6.3"] },
    { "id": 20, "tasks": ["6.4"] },
    { "id": 21, "tasks": ["6.5"] },
    { "id": 22, "tasks": ["6.6"] },
    { "id": 23, "tasks": ["6.7"] },
    { "id": 24, "tasks": ["6.8"] },
    { "id": 25, "tasks": ["6.9"] },
    { "id": 26, "tasks": ["6.10"] },
    { "id": 27, "tasks": ["6.11"] },
    { "id": 28, "tasks": ["6.12"] },
    { "id": 29, "tasks": ["7.1"] },
    { "id": 30, "tasks": ["7.2"] },
    { "id": 31, "tasks": ["7.3"] },
    { "id": 32, "tasks": ["7.4"] },
    { "id": 33, "tasks": ["8.1"] },
    { "id": 34, "tasks": ["8.2"] },
    { "id": 35, "tasks": ["8.3"] },
    { "id": 36, "tasks": ["8.4"] },
    { "id": 37, "tasks": ["8.5"] },
    { "id": 38, "tasks": ["9.1"] },
    { "id": 39, "tasks": ["9.2"] },
    { "id": 40, "tasks": ["10"] },
    { "id": 41, "tasks": ["11.1"] },
    { "id": 42, "tasks": ["11.2"] },
    { "id": 43, "tasks": ["11.3"] },
    { "id": 44, "tasks": ["11.4"] }
  ]
}
```

```mermaid
flowchart TD
    T1[1 Baseline, runbook] --> T2[2 Push 1 contents, C1]
    T2 --> T3{3 Order check}
    T3 -- pass --> T4[4 Push 1, expected red]
    T4 --> T5[5-7 Push 2 work on dev, C2, C3]
    T5 --> T8[8 Push 2, expected green]
    T3 -- fail --> B[5-7 Push 2 work on revive-push2] --> STOP[7.4 Stop and report]
    STOP -. later run .-> T3
    T3 -- pass, revive-push2 exists --> T4b[4 Push 1, expected red] --> M[8.1 Merge revive-push2] --> T8
    T8 -- caused by this change, at most 3 --> FIX[Fix on dev, corrective push] --> T8
    T8 --> T9[9 HTTP and MCP checks]
    T9 --> T10[10 Documentation check]
    T10 --> T11[11 Record, CHANGELOG, C4 to dev only]
```

## Notes

- Push 2's documentation edits (task 7.2) land before the verification, because Requirement 13.3 puts them in push 2 (P3). Task 10 is the after-run documentation check.
- Expected durations: the baseline and each full package run take a few seconds (3.6 s on 2026-12-11); the real-script suites add bash spawns but stay well under the 300 s cap. A test pipeline run took 6 to 10 minutes in recent executions.
- Between push 1 and push 2, `dev` and `test` hold a deliberately red commit. Do not pause between task 4.4 and task 8.2 except for the local gate.
- The Record and the spec documents stay untracked until task 11.3. Branch switches in tasks 3 and 7.4 do not touch them.
