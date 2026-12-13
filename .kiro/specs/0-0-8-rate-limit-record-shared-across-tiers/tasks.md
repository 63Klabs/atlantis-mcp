# Implementation Plan: Each tier counts its own requests

## Overview

This plan implements [design.md](design.md): a new `rate-window.js` module in the `tier-common` layer, used by the Read function's rate limiter and the Auth function's profile, so each tier has its own Sessions record, `X-RateLimit-Remaining` never exceeds `X-RateLimit-Limit`, and a limit that is not a positive number refuses every request. It then verifies the change on `test` (including a live tier-change check with an agent-created Cognito user), promotes the verified commit to `beta`, verifies it there, and submits the spin-off issue for the `PutItem` race.

It runs in seven phases:

1. **Phase 1 (tasks 1 to 2):** baseline, and the three red tests run on today's code.
2. **Phase 2 (tasks 3 to 8):** the layer module, the function changes, the tests, and a diff review.
3. **Phase 3 (task 9):** template description and documentation.
4. **Phase 4 (tasks 10 to 12):** the Record skeleton, the runbook helpers, the spin-off issue, the local gate, and the commits.
5. **Phase 5 (tasks 13 to 16):** push to `test`, pipeline and stage checks, the live check, and the `test` record.
6. **Phase 6 (tasks 17 and 18):** the beta gate and loop, and the `beta` record.
7. **Phase 7 (task 19):** changelog, final commit and push of `dev`, and the report.

Paths are relative to the repository root. `LAMBDA` means `application-infrastructure/src/lambda`. "Design" refers to sections of [design.md](design.md), "R0" to "R13" to its runbook sections, and requirement numbers to [requirements.md](requirements.md). Line numbers were read at `3e93dfe` on 2026-12-12; find each edit by its text.

### Prerequisites

- **Tools.** Node 24, `npm`, `git`, `openssl`, the AWS CLI v2, `curl`, and `gh`. Network access to `registry.npmjs.org`, the `test` and `beta` stages, and `github.com` for task 11.
- **Stage files.** `.env-test` (with `AGENT_TEST_EMAIL`) and `.env-beta` at the repository root, both git-ignored. They are never printed, and only Test and Beta commands load them (R0).
- **Expected durations.** Local suites take about 1 minute for `read-function` and under 30 seconds for the others. A `test` pipeline run takes 6 to 15 minutes. A `beta` run takes about 30 minutes longer because of the Read function's linear shift.

### How to run tests

Call Jest directly, with a timeout, from the package directory. Never call `npm test` from inside a test. Every such command is a No-stage command (R0): it starts with the `CLEAR` line and loads no Stage file.

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL
cd application-infrastructure/src/lambda/read-function
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/utils/rate-limit-tier-key-tests.jest.mjs
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
```

Before and after each run, count Jest processes (`ps aux | grep -E "jest|node.*test" | grep -v grep | wc -l`). If the count grows during your run, kill only the processes your run started and stop. Processes from another agent's runs are not touched.

### Rules for the whole plan

- **Authority (Requirement 12).** Allowed without asking: commit on `dev`; push `dev` to `origin`; fast-forward `test` from `dev` and push it after the local gate; fast-forward `beta` to the Verified SHA and push it after `test` passed; the read-only AWS calls of Requirement 12.3 on `test` and `beta`; on `test` only, the Cognito calls of Requirement 12.4 and the Users table calls of Requirement 12.5, each for Agent users only and after the Guard; the HTTPS requests of Requirement 12.6. Everything in Requirement 12.7 is forbidden, including pushing `main` or the `github` remote, force-pushing, rewriting history, any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, `list-users`, `admin-create-user`, any SSM or Secrets Manager read, and anything on prod.
- **Commands (Requirement 13).** Every command starts with the `CLEAR` line. A command that targets a stage then loads exactly one Stage file; no command loads both. Never `set -x`, `echo`, `cat`, `env`, `printenv`, or anything else that prints a Stage file value. No separate `export NAME=value` commands. Secrets go only into `0600` files under `mktemp -d` outside the repository and reach the CLI through `--cli-input-json file://…` and `curl --config …`.
- **Command shapes ([AGENT-DEPLOY.md](AGENT-DEPLOY.md)).** Kiro runs a command without a prompt only when every part matches an allow rule. Follow the shapes and the function contract in AGENT-DEPLOY.md, which win over the inline blocks in design.md R0 to R10: no variable assignments, loops, groups, or subshells in a command; stage commands call one `rl_*` function; call only the function names listed there. If a command is refused or prompts, do not rewrite it another way: stop, record the exact command text and the refusal, and report it as an Owner task.
- **Records (Requirements 13.10, 22.2).** The Record, commit messages, and spec files name values by variable or expression (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction`, `<account-id>`). Agent users are "agent user N". No part of `AGENT_TEST_EMAIL` appears anywhere.
- **Commits (Requirement 17).** Messages start with `0-0-8-rate-limit-record-shared-across-tiers:`. Stage explicit paths only; never `git add -A` or `git add .`; never stage `TODO.md`, `.env-test`, `.env-beta`, `.agent-run/`, or another spec's files. Every commit goes through the two-command scan (R2).
- **Scope (Requirement 23).** Change only the files in Requirement 23.1. Do not edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, any buildspec, `template-openapi-spec.yml`, either `config/settings.js`, `auth-resolver.js`, `read-function/index.js`, `auth-function/index.js`, `src/static/settings.json`, or another spec's directory.
- **Style.** 2-space indentation; `eslint . --max-warnings 0` passes in each changed package; JSDoc with `@param`, `@returns`, and `@example` on every export; `// >!` comments on security controls.
- **Deviations.** If a requirement turns out to be impossible as written, take the option closest to requirements.md and PLAN.md, record it in the Record under "Deviations", and continue, unless a stop condition (R11) applies.

## Tasks

- [x] 1. Prepare and record the baseline (Phase 1)
  - [x] 1.1 Record the starting state
    - No-stage commands: `git branch --show-current` must print `dev`; `git rev-parse --short HEAD`; `git status --short`
    - Note every modified or untracked file this work did not create (on 2026-12-12: `TODO.md`, two other specs' `PLAN.md` and `requirements.md`, and this spec's `PLAN.md` and `requirements.md`). Only this spec's files may be staged later
    - Repeat the changelog version lookup: the newest version heading must be `## v0.0.8 (unreleased)` and the only `(unreleased)` heading. If not, stop and ask the Owner (the spec directory name depends on it)
    - Take the Run start time and Run ID now, once: `date -u +%Y%m%dt%H%M%Sz` and `date -u +%s`. Keep them for tasks 10 and 15
    - _Requirements: 17.6, 22.1_
  - [x] 1.2 Run the baseline suites
    - In `LAMBDA/layers/tier-common`, `LAMBDA/read-function`, and `LAMBDA/auth-function`, run the whole suite (How to run tests) before editing any file
    - Expected at `3e93dfe`: 2 suites and 169 tests; 197 suites and 2,361 tests; 45 suites and 559 tests; all passing. Record the counts. If anything fails before any edit, record it as pre-existing and stop: the Build-stage comparison needs a clean baseline
    - _Requirements: 18.4_

- [x] 2. Write the red tests and run them on today's code (Phase 1)
  - [x] 2.1 Create `LAMBDA/read-function/tests/unit/utils/rate-limit-tier-key-tests.jest.mjs` with tests b and c
    - Follow Design, "Testing Strategy": ESM imports from `@jest/globals`, `createRequire` for CJS modules, `jest.mock('../../../config/settings', …)` before requiring `rate-limiter.js`, the `AWS.dynamo` getter spy, `Date.now` fixed at 2026-06-15T14:20:00Z, `cache.clear()` in `beforeEach`, `jest.restoreAllMocks()` in `afterEach`
    - Include the `createFakeSessionsTable` helper from the Design with JSDoc
    - Test b: one `paid` request, clear the cache, one `private` request: `allowed`, `X-RateLimit-Limit` `6000`, `X-RateLimit-Remaining` `5999`, `Number(Remaining) <= Number(Limit)`, and the `put` `pk` differs from the paid `pk`
    - Test c: `public` limit `0`, first request: `allowed` false, `X-RateLimit-Remaining` `0`, `X-RateLimit-Limit` `0`, `Retry-After` present, `createRateLimitResponse(...).statusCode` `429`, stored `remaining` `0`
    - Use no layer function in this file yet (the layer module does not exist)
    - _Requirements: 9.1, 9.8, 9.9_
  - [x] 2.2 Create `LAMBDA/read-function/tests/property/rate-limit-tier-key-property-tests.jest.mjs` with property a
    - Generated identity (`fc.uuid()`), instant (2020-01-01 to 2035-01-01), window (`60` or `1440`), and two distinct tiers from `public`, `registered`, `paid`, `private`, both configured with that window; clear the cache between the two calls; assert the two `get` `Key.pk` values differ
    - `{ numRuns: 100, seed: fcSeed() }`, no child process
    - _Requirements: 9.1, 9.7, 9.8_
  - [x] 2.3 Run both files alone on today's code
    - Expected: test a fails at the first run (equal `pk`), test b fails on `Remaining` (`2998` received), test c fails on `allowed` (true received)
    - If any of them passes, the test is wrong: fix it and run again before going on
    - Record for each test the failing assertion (`Expected` and `Received` lines) and the `Test Suites:` and `Tests:` lines, for the Record (task 10.1)
    - _Requirements: 9.1_

- [x] 3. Create the shared module and its tests (Phase 2)
  - [x] 3.1 Create `LAMBDA/layers/tier-common/nodejs/rate-window.js`
    - Code as in Design, component 1: `computeWindowBoundaries`, `resolveTierLimits`, `computeSessionKey`, `computeReportedCounts`, module header, full JSDoc with `@param`, `@returns`, `@throws`, and `@example` on each export, and the `// >!` comments
    - Requires only `crypto`. No logging, no I/O, clock only through `nowMs`
    - _Requirements: 1.1, 1.2, 1.4, 2.1 to 2.5, 2.7, 3.1, 3.2, 6.1 to 6.3, 6.5_
  - [x] 3.2 Create the vector fixture and its layer test
    - `LAMBDA/layers/tier-common/tests/fixtures/session-key-vectors.json` with the `description`, `salt`, and the eight rows V1 to V8 from Design, "Data Models", exactly as listed
    - Before trusting the file, recompute two keys (V1 and V5) with the `openssl` command in the Design and compare them by eye with the file
    - `LAMBDA/layers/tier-common/tests/unit/session-key-vectors-tests.jest.mjs`: each row's window boundaries and key, and the coverage rules (four default tiers, an instant in 00:00 to 01:00 UTC, `description` text, at least eight rows)
    - _Requirements: 9.6_
  - [x] 3.3 Create `LAMBDA/layers/tier-common/tests/unit/rate-window-tests.jest.mjs`
    - The window table, key format, input checks, tier resolution, reported counts, and export-name tests listed in Design, "New tests after the red run"
    - _Requirements: 1.3, 2.1 to 2.5, 3.1, 3.2, 6.1 to 6.3, 9.3_
  - [x] 3.4 Create `LAMBDA/layers/tier-common/tests/property/rate-window-property-tests.jest.mjs`
    - P1 against a frozen copy of today's `nextIntervalInMinutes` written in the test (with `nowMs` as an argument), the alignment properties carried from the deleted window-calculator tests, P3, P4, P5, and P8, each with 100 runs
    - _Requirements: 1.3, 2.3, 2.4, 2.5, 3.2, 6.1, 9.3, 9.7_
  - [x] 3.5 Update the layer description and run the layer package
    - `LAMBDA/layers/tier-common/package.json` `description` as in Design, component 6. `"main"` unchanged; no dependency change
    - Run `npm run lint` and the whole layer suite. All pass
    - _Requirements: 1.7, 10.5_

- [x] 4. Update both loaders
  - Replace `LAMBDA/read-function/utils/tier-common.js` and `LAMBDA/auth-function/utils/tier-common.js` with the file in Design, component 2
  - No-stage: `cmp` the two files; they must be identical
  - No other file in either function changes in this task
  - _Requirements: 1.5, 1.6_

- [x] 5. Change the Read function's rate limiter
  - Edit `LAMBDA/read-function/utils/rate-limiter.js` as in Design, component 3: require `./tier-common`; add `MS_PER_MINUTE`; remove the four private helpers, the `crypto` require, and their `TestHarness` entries and JSDoc; change `createInDynamo` and `failClosed`; rewrite the body of `checkRateLimit` per the decision table, calling `TierCommon.<name>(...)` at call time
  - Update the module and `checkRateLimit` JSDoc (flow list: the layer calls, the limit gate, the cap)
  - Keep the identity and salt checks before `computeSessionKey`, and their log lines unchanged
  - Do not change `decrementInDynamo`, `fetchFromDynamo`, `RateLimitCache`, `createRateLimitResponse`, or `getRateLimitStats`
  - _Requirements: 3.3, 4.1 to 4.8, 6.1, 6.3 to 6.6, 7.1 to 7.5, 7.7, 7.8_

- [x] 6. Change the Auth function's profile and remove the window calculator
  - Edit `LAMBDA/auth-function/services/profile.js` as in Design, component 4: the `cognitoSub` check first, `resolveTierLimits`, `computeWindowBoundaries(…, Date.now())`, `computeSessionKey` with the Applied tier, `computeReportedCounts`; `tier` in the result stays the effective tier; update the JSDoc workflow list
  - `git rm LAMBDA/auth-function/utils/window-calculator.js`
  - No-stage: `grep -rn "window-calculator" LAMBDA/auth-function --include=*.js --include=*.mjs | grep -v node_modules` lists only test files changed in task 7.8 (and nothing after it)
  - _Requirements: 3.4, 5.1, 5.1.1, 5.1.2, 5.2 to 5.4, 6.2, 6.3, 6.5_

- [x] 7. Write and update the function tests (Phase 2)
  - [x] 7.1 Extend `rate-limit-tier-key-tests.jest.mjs` (Read)
    - Return to an earlier tier (cold and warm cache), warm-cache tier change with two cache entries, the cap with a lowered limit, limits `0`, `-5`, and `NaN` on the create, existing-record, cache-hit, and both fallback paths (no `update` call, cache count unchanged, `Limit 0`), unknown tier `gold`, fail closed with a spy on `TierCommon.computeSessionKey`, `failClosed` with limit `0`. List in Design, "New tests after the red run"
    - _Requirements: 3.3, 4.3 to 4.6, 6.1, 6.4 to 6.6, 7.1 to 7.5, 7.7, 7.8, 9.3_
  - [x] 7.2 Extend `rate-limit-tier-key-property-tests.jest.mjs` (Read)
    - P6 (the `get` `pk` equals the layer's `computeSessionKey`) and P8 (header integers, `Remaining <= Limit`), 100 runs each
    - _Requirements: 6.1, 9.6, 9.7_
  - [x] 7.3 Add the Read vector test
    - Copy the layer fixture byte for byte to `LAMBDA/read-function/tests/fixtures/session-key-vectors.json`
    - `LAMBDA/read-function/tests/unit/utils/session-key-vectors-tests.jest.mjs`: drive `checkRateLimit` with each row and assert the `get` `Key.pk`; assert the coverage rules; assert the loader exports the eight `effective-tier.js` names and the four `rate-window.js` names
    - _Requirements: 1.6, 9.6_
  - [x] 7.4 Update the existing Read tests
    - As in Design, "Existing tests updated or deleted": `rate-limiter.test.js`, `rate-limiter-property.test.js`, `rate-limiter-request-flow.test.js`, `tier-rate-limiting.property.test.js`
    - `git rm` `LAMBDA/read-function/tests/unit/utils/window-calculator.test.js` and `window-calculator-property.test.js`
    - Write down each deleted test or block and where its coverage now is, for the Record
    - _Requirements: 4.2, 9.4_
  - [x] 7.5 Create `LAMBDA/auth-function/tests/unit/profile-rate-window-tests.jest.mjs`
    - The tests listed in Design for the profile: no record, cap, limits `0`, `-5`, `NaN`, unknown tier `gold`, missing `cognitoSub` (no reads), missing salt (no Sessions read), two tiers read two keys
    - _Requirements: 3.4, 5.1.1, 5.1.2, 5.3, 5.4, 6.2, 6.3, 6.5, 9.3_
  - [x] 7.6 Create `LAMBDA/auth-function/tests/property/profile-session-key-property-tests.jest.mjs`
    - P6 and P8 for the profile, 100 runs each
    - _Requirements: 5.3, 6.2, 9.6, 9.7_
  - [x] 7.7 Add the Auth vector test
    - Copy the layer fixture byte for byte to `LAMBDA/auth-function/tests/fixtures/session-key-vectors.json`
    - `LAMBDA/auth-function/tests/unit/session-key-vectors-tests.jest.mjs`: drive `getProfile` with each row and assert the key passed to `getSessionRecord`; coverage rules; loader exports
    - _Requirements: 1.6, 9.6_
  - [x] 7.8 Update the existing Auth tests
    - As in Design: `profile-service.test.js`, `profile-response-structure.property.test.js`, `profile-response.property.test.js`, and the `:24` mock line in `effective-tier.property.test.js`
    - `git rm` `LAMBDA/auth-function/tests/unit/window-calculator.test.js` and `LAMBDA/auth-function/tests/property/session-key-consistency.property.test.js`
    - Write down each deleted test and where its coverage now is
    - _Requirements: 5.2, 9.4, 9.5_

- [x] 8. Prove green and review the diff (Phase 2)
  - [x] 8.1 Run all three packages
    - `npm run lint` and the whole suite in the layer, `read-function`, and `auth-function`. No lint error or warning, no failed suite or test
    - Run red tests a, b, and c alone again: all pass. Record the passing lines next to the failing ones from task 2.3
    - Any other existing test that fails only because of the new key, the cap, or the limit rule: update it with its coverage kept and note it for the Record. A test that fails for another reason: stop and report
    - _Requirements: 9.2, 9.4_
  - [x] 8.2 Run the mutation spot checks
    - M1 to M6 from Design, "Mutation spot checks". Run only the named files for each, revert right after, and confirm with `git diff` that the source is back
    - Run the three packages once more after the last revert
    - _Requirements: 9.2, 9.6_
  - [x] 8.3 Checkpoint: review the code diff
    - `git status --short` and `git diff --stat`: only files in Requirement 23.1 changed, plus the listed tests
    - `grep -rn "hashClientIdentifier\|nextIntervalInMinutes\|window-calculator" LAMBDA --include=*.js --include=*.mjs | grep -v node_modules` prints nothing
    - `cmp` the two loaders and the three fixture files
    - `grep -n "console\." LAMBDA/layers/tier-common/nodejs/rate-window.js` prints nothing; no new `DebugAndLog` call in `rate-limiter.js` or `profile.js` (`git diff` shows none)
    - _Requirements: 1.2, 1.5, 2.7, 23.1, 23.2_

- [x] 9. Template description and documentation (Phase 3)
  - [x] 9.1 `application-infrastructure/template.yml`
    - Replace the comment (`:793-798`) and `Description` (`:803`) of `TierCommonLayer` with the text in Design, component 6. Nothing else changes; `git diff application-infrastructure/template.yml` shows only those lines
    - Run `LAMBDA/read-function/tests/unit/architecture/users-table-access.test.js` alone: L1 to L3 pass
    - _Requirements: 8.1, 8.2, 10.5_
  - [x] 9.2 Rate-limits page
    - `application-infrastructure/src/static/public/docs/rate-limits/index.html`: the description at `:21` and the new "How it works" item, exactly as in Design, component 7
    - Run the `src/static` suite once (R1's extra block). All pass
    - _Requirements: 10.1_
  - [x] 9.3 `ARCHITECTURE.md`
    - Remove `window-calculator.js` from the Auth tree (`:250`) and fix the tree connector; update the `tier-common` section (`:343-375`) with the new paragraph, the export table, and the second diagram; replace the Sessions box lines (`:673-675`). Keep the box's right border aligned
    - _Requirements: 10.2_
  - [x] 9.4 `docs/developer/client-address.md` and `docs/admin-ops/user-management.md`
    - `client-address.md:38` and the user-management paragraph after the "Tier behavior" table, as in Design, component 7
    - _Requirements: 10.3, 10.4_
  - [x] 9.5 Documentation check
    - Run the `grep` in Design, "Documents confirmed unchanged". It prints nothing
    - Read `DEPLOYMENT.md`, `docs/end-user/` (including `troubleshooting/README.md:88-104`), and the other `docs/developer/` pages for any description of the key, the shared record, or rolling windows. Expected: none. Note the result for the Record
    - For each edited Markdown file: every code fence has a language, no skipped heading level, relative links resolve
    - _Requirements: 10.6, 10.7_

- [x] 10. Record skeleton and runbook helpers (Phase 4)
  - [x] 10.1 Create `VERIFICATION.md`
    - `.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md` from Design, R13. Fill in "Run" (task 1.1), "Red then green" (tasks 2.3 and 8.1), "Tests deleted or moved" (tasks 7.4 and 7.8), "Mutation spot checks" (task 8.2), and "Documentation check" (task 9.5)
    - Leave the stage sections empty. Write the Owner tasks of Requirement 22.4 as unchecked boxes, each with its reason
    - _Requirements: 9.1, 9.2, 9.4, 10.6, 22.1, 22.2, 22.4_
  - [x] 10.2 Create the runbook directory
    - No-stage: `mktemp -d /tmp/rl0-0-8.XXXXXX`, `chmod 700`. Note the path; it replaces `<rb>` in every later command
    - Write `<rb>/runbook.sh` with every function in AGENT-DEPLOY.md's function contract (the design's R0, R2, and R7 functions plus the wrappers for the inline blocks of R3 to R10), setting `RB_DIR` from its own location. Call only those names afterward
    - Write `<rb>/rl-node.mjs` with the subcommands the Design names: `json` (signup, get-user, confirm, verify-email, delete-user, query, update-tier, delete-item), `curl-config` (page, discover, profile-anon, regenerate, discover-keyed, profile), `password`, `api-base`, `api-key`, `profile-fields`, `record-sub`, `record-start`, `address-pattern-ok`, `build-lines`, `postdeploy-lines`, `log-lines`, `redact`. It reads values only from `process.env` and files, writes secret files with mode `0600`, and prints only statuses, counts, numbers, tiers, and `ok` or error names
    - Write `<rb>/signin/package.json` and `<rb>/signin/signin.mjs`; install `amazon-cognito-identity-js@6.3.22` there with `npm install --ignore-scripts --no-audit --no-fund` (No-stage command)
    - Self-check with fake values only (No-stage command, setting fake `PIPELINE_ARN`, `AGENT_TEST_EMAIL`, and friends inline for `node` only): `redact` replaces each fake value and withholds a line with the fake local part; `curl-config` writes a `0600` file; `address-pattern-ok` accepts the fake Agent address and rejects a different run ID
    - The files contain code only, no values
    - _Requirements: 13.6, 13.7, 13.8, 14.7, 14.8, 14.9_

- [x] 11. Submit the spin-off issue (Phase 4)
  - Follow Design, R12: `gh auth status` and `git remote -v` (No-stage); the `github` remote must be `https://github.com/63Klabs/atlantis-mcp`, otherwise make it an Owner task and continue
  - Extract the title and body from PLAN.md Section 6.9 into `<rb>/issue-title.txt` and `<rb>/issue-body.md`; scan both with `rl_scan_files` as one Test command and one Beta command; both print `scan ok`
  - `gh issue create --repo 63Klabs/atlantis-mcp --title … --body-file <rb>/issue-body.md` once, no labels, no assignee. Record the URL in the Record
  - If `gh` is not logged in, fails, or is blocked: do not retry another way; add the Owner task with the drafted title and body, and continue
  - _Requirements: 21.1 to 21.6_

- [x] 12. Local gate and commits (Phase 4)
  - [x] 12.1 Run the local gate
    - Design, R1, all of it: four packages with `npm ci`, lint, and Jest; the vector and loader `cmp`; the `src/static` suite; process counts before and after
    - Record the Local baseline in the Record. Any failure: fix and rerun; do not commit a red tree
    - _Requirements: 18.1 to 18.5_
  - [x] 12.2 Commit on `dev`
    - Commits, each staged by explicit path and passed through R2 (two scans, then `git commit -F`):
      - C1 `0-0-8-rate-limit-record-shared-across-tiers: give each tier its own rate-limit record, cap Remaining at Limit, refuse non-positive limits`: `rate-window.js`, the layer `package.json`, the layer tests and fixture, both loaders, `rate-limiter.js`, `profile.js`, the deleted `window-calculator.js`, every new, changed, and deleted Read and Auth test file and fixture, and `template.yml`. Stage deletions with `git rm`
      - C2 `0-0-8-rate-limit-record-shared-across-tiers: document per-tier rate-limit counts and fixed UTC windows`: the rate-limits page, `ARCHITECTURE.md`, `docs/developer/client-address.md`, `docs/admin-ops/user-management.md`
      - C3 `0-0-8-rate-limit-record-shared-across-tiers: spec documents and verification record`: this spec's `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, `AGENT-DEPLOY.md`, and `VERIFICATION.md`
    - After each commit, `git status --short` still shows the files from task 1.1 that are not this spec's, untouched
    - `CHANGELOG.md` is not committed here (task 19)
    - _Requirements: 17.1 to 17.6_

- [x] 13. Push to `test` and read the pipeline (Phase 5)
  - [x] 13.1 Idle and ride-along checks
    - R3 idle check (Test command): the newest execution is not `InProgress` or `Stopping`; otherwise poll every 60 s up to 30 minutes, then stop and report
    - R3 ride-along check (No-stage): prints `ride-along paths ok` and `ride-along commits ok`; otherwise stop and report
    - _Requirements: 19.1, 19.2_
  - [x] 13.2 Git sequence and push
    - Requirement 19.3, one No-stage command per step: fetch; merge `origin/dev` by the ancestor rule (a merge commit goes through R2 with the message scan only); `git push origin dev`; `git switch test`; `git merge --ff-only origin/test`; `git merge --ff-only dev`; `git push origin test`; `git switch dev`; `git fetch origin`; `git rev-parse origin/test` is the pushed SHA
    - Any failed fast-forward, conflict (`git merge --abort`), or rejected push: switch to `dev`, record, stop. If the sandbox refuses `git push`: write the exact commands in the Record and the report, stop, and resume at task 13.3 when the Owner says the push is done
    - _Requirements: 12.1, 12.2, 19.3, 19.4_
  - [x] 13.3 Follow the execution
    - R4: `rl_exec_for_sha`, then `rl_poll` with 14 polls per call, at most 30 minutes from the push. Follow a newer execution only if it contains the SHA
    - _Requirements: 19.5_
  - [x] 13.4 Read the Build stage
    - R4 Build block. The `auth-function`, `read-function`, `tier-common`, and repo-checks lint and `Test Suites:` and `Tests:` lines equal the Local baseline, with no `failed` count; record the filtered lines (redacted)
    - _Requirements: 19.6_
  - [x] 13.5 Read Deploy and PostDeploy
    - R5: `StackStatus` is `UPDATE_COMPLETE`; the PostDeploy log shows `Deployment complete`, `Outcome: passed`, and `S2.1` to `S2.3` passed. Record the lines and the deploy time
    - _Requirements: 19.7_
  - [x] 13.6 On a failure in tasks 13.3 to 13.5, 14, or 15
    - Caused by this change: fix on `dev`, commit through R2, repeat task 12.1, and repeat tasks 13.1 to 13.5 (a Corrective push). At most 3 Corrective pushes in the run, including one empty-commit re-run for a flake. Then stop with the execution IDs, the filtered lines, and what was tried
    - Not caused by this change: record and stop. Do not fix code outside this spec
    - _Requirements: 19.9_

- [x] 14. Stage checks on `test` (Phase 5)
  - [x] 14.1 API base, unkeyed MCP, unauthenticated profile
    - R6: read the API base from the served profile page; one unkeyed `server/discover` (`200`, `remaining <= limit`, record both numbers); one unauthenticated `GET mcp/auth/profile` (`401`)
    - _Requirements: 5.5, 12.6, 19.8_
  - [x] 14.2 Log scan and deployed settings
    - R6: `filter-log-events` counts for the Read and Auth log groups from the deploy time: both `0`. The Q8 read on both functions; record the eight numbers per function (`None` for the Read function means the code defaults apply)
    - Work out the expected Live check numbers from the Q8 result (default: paid `3000`, private `6000`)
    - _Requirements: 12.3, 16.5, 19.8_

- [x] 15. Live check on `test` (Phase 5)
  - [x] 15.1 Preconditions
    - R7 step 0: the time rule (more than 15 minutes before 00:00 UTC; otherwise wait up to 30 minutes, then skip and record)
    - R7 step 1: `AGENT_TEST_EMAIL ok`; otherwise skip and record
    - R7 step 2: `git check-ignore -q` the Run record path (stop if not ignored), create the directory (`0700`) and the file (`0600`) with the Run ID and Run start time from task 1.1
    - _Requirements: 14.2, 14.3, 16.1_
  - [x] 15.2 Create, confirm, and verify agent user 1
    - R7 steps 3 to 5: `sign-up` through `--cli-input-json`, record `n` and `UserSub` at once; Guard, `admin-confirm-sign-up` with no client metadata; Guard, `admin-update-user-attributes` with only `email_verified = true`
    - `UsernameExistsException`: record and stop the Live check, touching nothing. `UserLambdaValidationException`: stop the Live check and run cleanup (task 15.6)
    - _Requirements: 14.1, 14.4, 14.5, 14.7, 16.2_
  - [x] 15.3 Sign in, get a key, find the record
    - R7 steps 6 to 8: SRP sign-in with the helper; `POST mcp/auth/key/regenerate` (`200`, `key ok`); Guard, `Query` on `email-index` with `:e` from the Guard: exactly 1 item, otherwise stop and clean up
    - _Requirements: 14.6, 14.9, 16.3, 16.4_
  - [x] 15.4 Tier loop
    - R7 step 9 for `paid`, `private`, `paid`: Guard, conditional `UpdateItem`, one keyed `server/discover`. Expected with the defaults: `3000 2999`, `6000 5999`, `3000 2998`, and every response `Remaining <= Limit`
    - A difference is a `test` failure (task 13.6), after cleanup. A Kiro command-guard block: no retry another way; clean up, record, Owner task
    - _Requirements: 4.3, 4.4, 6.1, 16.5, 16.8, 16.9_
  - [x] 15.5 Profile and log scan
    - R7 step 10: `GET mcp/auth/profile` with the ID token: `200`, tier `paid`, the same `limit` and `remaining` as the last MCP response
    - R7 step 11: the log scan over the Live check's span with the withholding rule: both counts `0`
    - Confirm the Live check sent exactly five Agent-credential requests
    - _Requirements: 5.3, 14.8, 16.6, 16.10, 19.8_
  - [x] 15.6 Clean up
    - R8 for every user in the Run record: Guard, `Query` and conditional `DeleteItem` of each `pk`, `admin-delete-user`, then `user gone` and `record gone`; remove the user from the Run record; delete the Run record and its directory when empty; delete `<rb>/state/`
    - Runs after task 15.5, and before any stop that happens after a `sign-up`. A user that cannot be removed stays in the Run record and becomes an Owner task by `n`
    - _Requirements: 15.1 to 15.6, 16.7_

- [x] 16. Record the `test` results (Phase 5)
  - Fill in "Test stage" in the Record: commit SHAs, execution IDs, start and end times, durations, stage and phase statuses, the filtered Build and PostDeploy lines, the stack status, the stage check results, the Q8 numbers, and the Live check result (tier sequence, status codes, header and profile numbers, cleanup result) or the reason it was skipped or blocked
  - Commit the Record on `dev` through R2 and `git push origin dev` only. Do not merge it into `test`
  - The `test` commit whose execution succeeded and whose checks passed is the Verified SHA
  - _Requirements: 16.7, 19.10, 22.1, 22.2_

- [x] 17. Beta gate and loop (Phase 6)
  - [x] 17.1 Preconditions (B1) and idle check (B2)
    - Start only if every `test` step passed, including the Live check if it ran (a skipped or blocked Live check does not block `beta`)
    - R10 B1 (No-stage): `origin/test` equals the Verified SHA, `origin/beta` is an ancestor of it, and the diff passes the allowlist. Otherwise stop and report
    - R10 B2 (Beta command): idle check on the beta pipeline
    - _Requirements: 20.1, 20.2, 20.3_
  - [x] 17.2 Push `beta` (B3) and follow the execution (B4)
    - `git switch beta`; `git merge --ff-only origin/beta`; `git merge --ff-only <Verified SHA>`; `git push origin beta`; `git switch dev`, with the stop and sandbox rules of task 13.2
    - Follow the execution for the Verified SHA, 60 s polls, up to 90 minutes
    - _Requirements: 12.1, 12.2, 20.4, 20.5_
  - [x] 17.3 Build, deploy, and alarms (B5 to B7)
    - Build counts equal the Local baseline; `StackStatus` `UPDATE_COMPLETE` and no `ROLLBACK` stack event since the push
    - Alarms: the three named logical IDs plus every alarm in the Read function's `DeploymentPreference.Alarms` at the Verified SHA; each `OK` or `INSUFFICIENT_DATA`; record logical IDs and states only
    - _Requirements: 20.6, 20.7_
  - [x] 17.4 PostDeploy and stage checks (B8), alarms again
    - PostDeploy as task 13.5, with `S2.1` to `S2.3` passed or skipped; then on `beta`: one unkeyed `server/discover` (`200`, `remaining <= limit`), one unauthenticated profile `GET` (`401`), the log scan, and the Q8 read
    - Read the alarm states a second time
    - No keyed, ID-token, Cognito, or DynamoDB request, and no Live check, on `beta`
    - _Requirements: 20.7, 20.8_
  - [x] 17.5 On any `beta` failure (B9)
    - Stop and report with the execution ID, the stack status, the alarm states, and the filtered lines. No corrective push to `beta`, no new `test` cycle; leave `beta` as the pipeline and CodeDeploy left it
    - _Requirements: 20.9, 22.3_

- [x] 18. Record the `beta` results (Phase 6)
  - Fill in "Beta stage" in the Record (B1 to B8 results, stack status, alarm logical IDs and states), commit on `dev` through R2, and push `dev` only
  - _Requirements: 20.10, 22.1_

- [x] 19. Changelog, final commit, and report (Phase 7, final task)
  - [x] 19.1 Add the changelog entry
    - Repeat the version lookup now. If the newest heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading, add the entry from Design, component 8 under the existing `### Fixed` heading, after its last entry. Otherwise leave `CHANGELOG.md` unchanged, record why, and report it
    - Do not change a dated section, the `- TODO` line or any other intro text, or another spec's entry
    - Check against the convention's "Before finishing" list: component first, ` - ` separator, spec link to an existing directory, no issue link, no link to the spin-off issue
    - _Requirements: 11.1 to 11.6_
  - [x] 19.2 Final commit and push of `dev`
    - Fill in "Deviations" and confirm every Owner task in the Record has its reason
    - Stage `CHANGELOG.md`, the Record, and any changed spec documents by path; `git diff --cached` shows only this spec's changelog entry and spec files. R2, commit, `git push origin dev` only
    - Delete `<rb>` and any remaining `mktemp` directory of this run. Confirm `.agent-run/0-0-8-rate-limit-record-shared-across-tiers/` is gone, unless an Agent user could not be removed
    - _Requirements: 13.6, 15.6, 22.5, 22.6_
  - [x] 19.3 Report to the Owner
    - The files changed, the local red-then-green evidence, the `test` and `beta` results, the Live check result, the spin-off issue URL, every deviation, the uncommitted files left untouched (task 1.1), and the Owner tasks below that apply, including the suggested `TODO.md:13` wording from Design, R13
    - _Requirements: 22.3, 22.4_

## Owner tasks

These do not block completion of this plan (Requirement 22.5). The agent copies the ones that apply into the Record with their reasons.

- [ ] Push `dev`, `test`, or `beta` with the commands in the Record, if the sandbox refused `git push`; then let an agent resume at task 13.3 or 17.2
- [ ] Any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, if wanted, with the header and URL in a curl config read from stdin
- [x] The Live check, only if the agent skipped it or Kiro's command guard blocked it, on a user the Owner controls, restored or removed afterwards
- [ ] Remove any Agent user or Users record the agent could not remove, by index `n` (find it by the plus address in the Owner's mailbox)
- [ ] Check the deployed rate-limit settings on prod (`lambda get-function-configuration` for the eight `MCP_*_RATE_*` keys on both functions)
- [ ] Promote to `main` and push `main` to GitHub
- [ ] Decide what to do after a `beta` failure or rollback, if one happened
- [ ] Any AWS write found to be needed beyond Requirements 12.4 and 12.5 (none is planned)
- [x] Submit the spin-off issue, if `gh` could not
- [x] Update `TODO.md:13` for this item with the wording suggested in the Record

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3", "3.4"] },
    { "id": 5, "tasks": ["3.5"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5", "6"] },
    { "id": 8, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "7.7", "7.8"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["8.3"] },
    { "id": 12, "tasks": ["9.1", "9.2", "9.3", "9.4"] },
    { "id": 13, "tasks": ["9.5"] },
    { "id": 14, "tasks": ["10.1", "10.2"] },
    { "id": 15, "tasks": ["11"] },
    { "id": 16, "tasks": ["12.1"] },
    { "id": 17, "tasks": ["12.2"] },
    { "id": 18, "tasks": ["13.1"] },
    { "id": 19, "tasks": ["13.2"] },
    { "id": 20, "tasks": ["13.3"] },
    { "id": 21, "tasks": ["13.4", "13.5"] },
    { "id": 22, "tasks": ["14.1", "14.2"] },
    { "id": 23, "tasks": ["15.1"] },
    { "id": 24, "tasks": ["15.2"] },
    { "id": 25, "tasks": ["15.3"] },
    { "id": 26, "tasks": ["15.4"] },
    { "id": 27, "tasks": ["15.5"] },
    { "id": 28, "tasks": ["15.6"] },
    { "id": 29, "tasks": ["16"] },
    { "id": 30, "tasks": ["17.1"] },
    { "id": 31, "tasks": ["17.2"] },
    { "id": 32, "tasks": ["17.3"] },
    { "id": 33, "tasks": ["17.4"] },
    { "id": 34, "tasks": ["18"] },
    { "id": 35, "tasks": ["19.1"] },
    { "id": 36, "tasks": ["19.2"] },
    { "id": 37, "tasks": ["19.3"] }
  ]
}
```

Task 2.3 gates task 3: no non-test code changes until the three red tests fail for the defect. Task 8.1 gates Phase 3. Task 12.1 gates every commit and push. Task 13.6 and task 17.5 apply whenever a check in their range fails. Task 15.6 also runs before any stop that happens after a `sign-up`. Tasks 7.1 to 7.8 touch different files and may run in any order.

## Notes

- One push to `test` is planned, expected green (Q9). The red evidence comes from task 2.3, not from the pipeline.
- At deployment every client starts one fresh window (Q6). On `test` this is immediate; on `beta` the Read function's linear shift runs old and new code together for about 30 minutes, so B8's unkeyed request may count against either key. Its check is only `Remaining <= Limit`.
- A missing `rate-window.js` fails both functions' cold starts (Design, "Differences", item 1). The unauthenticated profile `GET` in tasks 14.1 and 17.4 then returns a `5xx` instead of `401`, and the log scan finds `Runtime.ImportModuleError`.
- The working tree holds the Owner's uncommitted `TODO.md` and other specs' files. They are never staged. `git switch` carries them because `dev`, `test`, and `beta` have the same versions of those files.
