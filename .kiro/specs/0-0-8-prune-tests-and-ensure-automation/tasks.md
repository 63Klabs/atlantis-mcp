# Implementation Plan: Prune Tests and Ensure Automation

## Overview

This plan implements [design.md](design.md) so that every test runs in a pipeline stage that fails when the test fails, or is listed as a manual check, and every package is under Dependabot and a gating `npm audit`. It runs in three parts:

1. **Phase 1 (tasks 1 to 6):** the Build-loop gate, one test fix, one test deletion, a probe that fails on purpose, two pushes to `test` (red, then green), and the Phase 1 record pushed to `dev` only.
2. **Gate between the phases (task 7):** the revive-finished check, and what to do while revive is still running.
3. **Phase 3 (tasks 8 to 18):** commits C1 to C8 in the order of design.md 3.15, one push to `test` (green), then the Phase 3 record and the `CHANGELOG.md` entries (C9) pushed to `dev` only.

Owner-only checks are in a separate section at the end. Agents do not execute them.

Paths are relative to the repository root. `LAMBDA` means `application-infrastructure/src/lambda`. "Design 1.2", "Design 3.11", "R4", and so on refer to sections of [design.md](design.md). Requirement numbers refer to [requirements.md](requirements.md); L1 to L23 are PLAN.md decisions and OD1 to OD6 are owner decisions recorded in requirements.md. Line numbers were read at `6714bc0`; find each edit by its text.

### Rules for the whole plan

The agent runs this plan unattended. It needs no owner input. Where a step cannot go on, the plan says to stop and report; stopping is a valid end.

- **`.env` values.** Variables come from the git-ignored `.env` at the repository root, loaded only in an AWS shell with `set +x; set -a; . ./.env; set +a` (R0). Refer to every value by its variable name only. Never print, log, commit, or write `TEST_MCP_API_KEY` or any other `.env` value into a file, a record, or a command line. Never run `echo`, `cat`, `env`, `printenv`, `set -x`, `bash -x`, or `curl -v` in an AWS shell, and never `cat .env`. Pipe every AWS, `curl`, or log output that is shown or recorded through `mask` (R0). Write names built from `.env` values as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build`, and account IDs as `<account-id>` (Requirement 18.9).
- **Two kinds of shell.** A test shell runs lint, tests, and audits and never loads `.env`. An AWS shell runs only git, AWS, `curl`, and the scan. Each tool call starts a new shell, so set up again in every call.
- **Secrets scan before every commit (OD1).** Stage by explicit paths, write the message to a temporary file, and commit only through R1 (`scan_staged "$MSG" && git commit -F "$MSG"`). On a match, unstage, replace the value as in Requirement 18.9, re-stage, and scan again. A match inside an assertion or fixture stops the run. A Sync merge commit is not scanned; its message is fixed (Requirement 18.11).
- **Commit messages** start with `0-0-8-prune-tests-and-ensure-automation:`, including the Revert commit, empty re-run commits, and Sync merge commits (Requirement 1.2).
- **Git authority** (Requirements 18.1, 18.2). Allowed: commit on `dev`, the Sync on `dev` (R4), `git push origin dev`, `git merge --ff-only dev` on `test`, `git push origin test`. Not allowed: any change to `beta` or `main`, pushing to the `github` remote, force-push, rebase, reset, amend, or any other history rewrite. A rejected push stops the run; never pull and retry. Never stage `TODO.md`, `.env`, or another spec's files (Requirement 1.9).
- **AWS is read-only**, always with `--profile "$PROFILE" --region "$REGION"` through `awsq` (R0), and only these calls: `codepipeline get-pipeline`, `get-pipeline-state`, `list-pipeline-executions`, `get-pipeline-execution`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `filter-log-events`, `get-log-events`; `cloudformation describe-stacks` and `describe-stack-events` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack. No write, deploy, retry, SSM, Secrets Manager, or CloudFront call (Requirements 18.3, 18.4).
- **Network.** One unkeyed `server/discover` POST to `MCP_ENDPOINT` after each green run (R7), except a green push 1 (OD5). No step uses `TEST_MCP_API_KEY`. Also allowed: the npm registry (installs, audits, `npm view`), read-only `gh api` GET calls, and the one SchemaStore download in R10. Tests never call the network (Requirement 18.6).
- **The agent never runs the doc-ai smoke test** (Requirement 18.7).
- **Ride-along rule** (Requirement 19.3). After the Sync and before `git push origin dev`, `git log --oneline origin/test..dev` may list only this spec's commits (including Sync merge commits) and commits whose test-stage verification is recorded in their own spec (the pin spec's `205ce38` and `6714bc0`; revive's final dev-only record commit). Anything else: stop and report.
- **Phase 1 `buildspec.yml` rule** (Requirement 1.4, OD4). In every Sync of tasks 1 to 6, run R4 with `PHASE=1`. If the Sync would bring in, or brought in, any change to `application-infrastructure/buildspec.yml`, do not merge and do not push, record only the incoming commit SHAs and paths, and stop and report. Never reset `dev` to undo a Sync.
- **No second Phase 1 commit to `buildspec.yml`** (Requirements 1.4, 19.10). The Gate commit is the only Phase 1 commit that touches `application-infrastructure/buildspec.yml`. No Fix commit in tasks 1 to 6 edits it. If a Phase 1 failure could be fixed only there, record the evidence as for a green push 1, push nothing more, and stop and report.
- **Green push 1 stops the run** (Requirement 4.8, OD5). If push 1, or a Fix push expected red in the push 1 way, comes back green (Build action `Succeeded` or `PRE_BUILD` `SUCCEEDED` with the probe in the tree), the gate did not work. This is not a Fix push and does not count toward the cap. Record in `VERIFICATION.md` the execution ID, the CodeBuild build UUID (the part after the `:` only), the statuses, and the masked `auth-function` log lines, with no `.env` value; leave the record uncommitted; push nothing more; make no stage-health request; make no Revert commit, revert nothing, and do not edit `buildspec.yml`; stop and report for the owner.
- **Window rule** (Requirement 1.6, OD2). After the Phase 1 Record commit is pushed and until revive is finished, push nothing once a Phase 3 commit exists locally, and commit no change to a Revive file: anything under `application-infrastructure/tests/postdeploy/`, `application-infrastructure/buildspec-postdeploy.yml`, `application-infrastructure/tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`, `ARCHITECTURE.md`, `docs/admin-ops/post-deploy-verification.md`, `docs/developer/release-process.md`, `.kiro/skills/prepare-release/SKILL.md`, `CHANGELOG.md`.
- **Retry cap** (Requirement 19.11, R8). At most 3 Fix pushes across both phases. A flake with no code change may be re-run once with an empty commit (`git commit --allow-empty -F "$MSG"`), and that counts. After the cap, stop, leave `test` where it is, and report the execution ID, the masked log lines, and what was tried. Track "cap used n of 3" in `VERIFICATION.md`.
- **Stop and report** on any condition in R9, including a green push 1 (OD5) and a Phase 1 failure that only a `buildspec.yml` change could fix. Record the step and the evidence in `VERIFICATION.md` first. A failure in another spec's code is never fixed here (Requirement 19.12).
- **Tests.** New tests are Jest `*.jest.mjs` and import from `@jest/globals`. Run every test, lint, and audit from a test shell in the package directory under `timeout` (R2), never from inside a test, and never call `npm test` or a test runner from a test. No test spawns a process or uses the network. This plan adds no property test; if one is ever added and spawns a process, use at most 3 runs and a 120 s timeout. Before and after each run, check `ps aux | grep -E "jest|node.*test" | grep -v grep`; leave other agents' processes alone, and if the count of this run's processes keeps growing, kill only those and stop.
- **Scope** (Requirement 23). Do not change `template.yml`, `template-openapi-spec.yml`, IAM, the pipeline, Atlantis templates, deployed runtime code, `TODO.md`, `.kiro/steering/`, or any other spec directory. Revive's directory may be read, not edited.
- New and edited code uses 2-space indentation and `// >!` or `# >!` security comments where the design shows them.

### Shared procedures and limits

| Procedure | Design | Limits |
|-----------|--------|--------|
| AWS shell, `awsq`, `mask` | R0 | |
| Secrets scan and commit | R1 | Every commit |
| Local gate | R2 | `timeout` per command: lint 300 s, Lambda tests 900 s, other tests 600 s, audits 120 s |
| Idle check | R3 | Poll every 60 s, up to 20 minutes, then stop |
| Sync, ride-along check, push | R4 | Conflict: `git merge --abort`, stop. Phase 1 (`PHASE=1`): an incoming `buildspec.yml` change means no merge, no push, stop |
| Find and poll the execution | R5 | Find: every 30 s, up to 5 minutes. Finish: every 60 s, up to 30 minutes. Then stop |
| Read logs | R6 | `filter-log-events` with narrow patterns; copy only matched lines, masked |
| Stage health | R7 | One request per green run |
| Failures and cap | R8 | 3 Fix pushes in total. A green push 1 is not a Fix push; it stops the run (OD5) |
| Stop conditions | R9 | |
| Dependabot validation | R10 | One-off, not committed |
| `VERIFICATION.md` skeleton | R11 | |

A test-stage pipeline run took 6 to 10 minutes in recent executions.

## Tasks

### Phase 1: gate, probe, and two pushes

- [x] 1. Preflight and baseline (Phase 1)
  - [x] 1.1 Check the starting state
    - Confirm the branch is `dev` (`git branch --show-current`) and that this clone is not shared with another agent (Design, Gate between the phases)
    - Save `git status --short` in working notes. `TODO.md` and other specs' files are the owner's or other agents'; never stage them
    - In an AWS shell (R0), run the Sync part of R4 with `PHASE=1`, including both Phase 1 `buildspec.yml` checks (see 4.1). With no local commits it only fast-forwards or does nothing. Then `git log --oneline origin/test..dev` should list only `205ce38` and `6714bc0` (the pin spec's records). Anything else: record and stop
    - Confirm `node_modules` exists in all 8 Lambda packages; if one is missing, run `timeout 300s npm ci --include=dev` there and confirm no tracked file changed
    - Check no Jest process is running and at least 1 GB of disk is free (`df -h /`)
    - _Requirements: 1.4, 1.9, 18.1, 19.1, 19.3, 19.4_
  - [x] 1.2 Record the baseline before any edit
    - Run the Lambda part of R2 in a test shell and record each package's `Test Suites:` and `Tests:` lines and its lint and production-audit exit codes
    - Expected (Design 1.5 step 1): `auth-function` 45 suites and 559 tests; `read-function` 194 passed and 6 skipped of 200 suites, 2355 passed and 115 skipped tests; 0 failed everywhere; every lint and production audit exits 0
    - If counts differ, use the measured counts and record the difference. If any test fails before any edit, record it and stop: the gate would block on it, and it is not this spec's code (Requirement 19.12)
    - _Requirements: 2.4, 19.1_
  - [x] 1.3 Start `VERIFICATION.md`
    - Create `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/VERIFICATION.md` from R11 and fill in the Phase 1 baseline: start commit, UTC date, per-package counts
    - Write no `.env` value
    - _Requirements: 18.9, 21.1_

- [x] 2. Gate commit (Phase 1)
  - [x] 2.1 Fix the CodeBuild-only context bug
    - In `LAMBDA/auth-function/tests/unit/handler-event-dispatch.test.js`, test "should NOT call postConfirmationHandler for an API Gateway event", replace `await handler(event, context = buildContext());` with `const context = buildContext();` before the mock line and `await handler(event, context);` (Design 1.1). Change nothing else
    - _Requirements: 2.1_
  - [x] 2.2 Delete the timing test
    - In `LAMBDA/read-function/tests/unit/lambda/cache-scenarios.test.js`, delete the whole `test('should be faster on cache hit than cache miss', …)` block. Keep `describe('Cache Performance')` and "should handle concurrent requests efficiently"
    - `git diff --stat` shows one file with deletions only; `timeout 300s npm run lint` in `read-function` exits 0
    - _Requirements: 2.2, 2.5_
  - [x] 2.3 Add the gating suffixes to both Build loops
    - Edit `application-infrastructure/buildspec.yml` exactly as Design 1.2: `NODE_ENV=test npm test || exit 1` and `npm audit --omit=dev --audit-level=high || exit 1` in the Function loop and the Layer loop, each with the Marker comment and the two-line `# >!` comment, at each loop's indentation
    - Do not touch `npm run lint || exit 1`, `npm install --include=dev`, or `npm audit fix --force --omit=dev`
    - Run the four checks in Design 1.2: `git diff --numstat` shows `14 4`; the removed lines are exactly the 4 old test and audit lines; the YAML parses; the `bash -c` check prints `exit=1`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_
  - [x] 2.4 Run the local gate and record the Local baseline
    - Run the Lambda part of R2. Expected: every package 0 failed; `auth-function` 45 suites, 559 tests; `read-function` 2354 passed and 115 skipped (one test fewer than 1.2). Record these as the Local baseline in `VERIFICATION.md`
    - Any failure: fix it in this commit's three files only; if the fix needs another file, record and stop
    - _Requirements: 2.3, 2.4, 19.1, 19.2_
  - [x] 2.5 Scan and commit
    - Stage `application-infrastructure/buildspec.yml`, `LAMBDA/auth-function/tests/unit/handler-event-dispatch.test.js`, and `LAMBDA/read-function/tests/unit/lambda/cache-scenarios.test.js` by path; `git diff --cached --name-only` lists exactly these three
    - Commit through R1 with the message from Design 1.4 (Gate row). Record the SHA
    - _Requirements: 1.2, 1.3, 1.4, 2.3, 18.11_

- [x] 3. Probe commit (Phase 1)
  - [x] 3.1 Add the probe
    - Create `LAMBDA/auth-function/tests/unit/gate-probe.test.js` with the content in Design 1.3
    - In a test shell in `auth-function`: `timeout 300s npm run lint` exits 0, and `NODE_ENV=test timeout 300s node ./node_modules/jest/bin/jest.js tests/unit/gate-probe.test.js` reports `Tests: 1 failed, 1 total`
    - _Requirements: 4.1, 19.2_
  - [x] 3.2 Scan and commit
    - Stage only the probe file; commit through R1 with the message from Design 1.4 (Probe row). Record the SHA
    - _Requirements: 1.2, 18.11_

- [x] 4. Push 1, expected red (Phase 1)
  - [x] 4.1 Prepare the push
    - Idle check (R3): the newest execution is not `InProgress` or `Stopping`; otherwise poll every 60 s for up to 20 minutes, then stop
    - Sync (R4) with `PHASE=1`, in an AWS shell (R0). Set `BEFORE=$(git rev-parse dev)` after `git fetch origin`; `BEFORE` holds every commit of this spec
    - **Phase 1 `buildspec.yml` check before the merge** (Requirement 1.4, OD4): `git log --full-history --format=%H "$BEFORE..origin/dev" -- application-infrastructure/buildspec.yml` must print nothing. If it prints any SHA: do not merge or fast-forward and do not push; record in `VERIFICATION.md` only the output of `git log --format=%H --name-only "$BEFORE..origin/dev"` (commit SHAs and paths, no subjects or authors); stop and report
    - Otherwise finish the Sync. If it changed `dev`, re-run the Lambda part of R2: expect `auth-function` to fail only on `gate-probe.test.js` and every other count to match the Local baseline; another failure in another spec's code stops the run
    - **Phase 1 `buildspec.yml` check after the Sync, before the push** (Requirement 1.4, OD4): `git diff --name-only "$BEFORE" HEAD -- application-infrastructure/buildspec.yml` must print nothing. If it prints the path: push nothing, do not reset `dev`, record only the output of `git log --format=%H --name-only "$BEFORE..HEAD"`, stop and report
    - Ride-along check: `origin/test..dev` lists `205ce38`, `6714bc0`, the Gate commit, and the Probe commit, plus a Sync merge commit and only commits verified in their own spec. Anything else: stop
    - _Requirements: 1.4, 19.2, 19.3, 19.4_
  - [x] 4.2 Push
    - Run the rest of R4: `git push origin dev`, `git switch test`, `git merge --ff-only origin/test`, `git merge --ff-only dev`, `git push origin test`, `git switch dev`
    - Record the pushed SHA (the Probe commit, or the Sync merge commit on top of it) and the UTC push time
    - If a push is rejected or the sandbox refuses `git push`: record the exact commands in `VERIFICATION.md` for the owner and stop
    - _Requirements: 4.2, 18.2, 19.4, 19.5_
  - [x] 4.3 Find and poll the execution
    - R5: find the execution whose `sourceRevisions[0].revisionId` is the pushed SHA (or a newer one that contains it), every 30 s for up to 5 minutes; then poll `get-pipeline-execution` every 60 s for up to 30 minutes until `Succeeded`, `Failed`, `Stopped`, or `Superseded`
    - None found, no end in 30 minutes, or superseded by a run without the SHA: record and stop
    - _Requirements: 19.6_
  - [x] 4.4 Check push 1 against the expected red result
    - Read the Build log with the Phase 1 pattern (R6). All of these must hold (Requirement 4.3, Design 1.5 step 5):
      - execution `Failed`; Build action `Failed`; no Deploy or PostDeploy action execution
      - `batch-get-builds`: `PRE_BUILD` `FAILED`, no `BUILD` phase `SUCCEEDED`
      - log lines: `Processing function: application-infrastructure/src/lambda/auth-function/`, its `> eslint . --max-warnings 0` line, `Test Suites: 1 failed, 45 passed, 46 total`, `Tests: 1 failed, 559 passed, 560 total` (or the Local baseline plus one), and `FAIL tests/unit/gate-probe.test.js` as the only `FAIL` suite line
      - no `Processing function:` line for `cleanup-function` and no `Processing layer:` line
    - Record each point as pass or fail with the masked lines, the execution ID, start, end, and duration
    - If the Build action is `Succeeded` or `PRE_BUILD` is `SUCCEEDED`, the run is green: follow the green item in 4.5, which stops the run
    - _Requirements: 4.3, 4.6, 4.8, 19.7, 21.2_
  - [x] 4.5 Handle an unexpected result
    - Red for another reason in this spec's change (a second failing `auth-function` test, a lint failure, a failure before the Function loop): fix on `dev` with the probe kept, run the local gate, and make a Fix push expected red exactly as in 4.4. Push the revert only after a run matches 4.4. The fix must not touch `buildspec.yml` (Requirement 1.4); if only a `buildspec.yml` change would fix it, record the evidence as in the green item below, push nothing more, and stop and report
    - **Green (stop and report, OD5, Requirement 4.8):** the gate did not work. Do not fix it and do not make a Fix push. In an AWS shell (R0), record in `VERIFICATION.md` under "Push 1": the execution ID; the CodeBuild build UUID (from `list-action-executions` `externalExecutionId`, only the part after the `:`, because the project name is built from `.env` values); the execution, stage, and `PRE_BUILD` and `BUILD` statuses; and, masked through `mask`, `auth-function`'s `Processing function:`, lint, `Test Suites:`, and `Tests:` lines and the next `Processing …` line if there is one. No `.env` value; account IDs as `<account-id>`
      - Leave the record uncommitted. Push nothing more to `dev` or `test`. Make no stage-health request (5.4 does not apply)
      - Make no Revert commit (task 5), revert no commit, and do not edit `buildspec.yml`; Requirement 1.4 stays as worded
      - Stop and report to the owner: the execution ID, the build UUID, the recorded lines, and that tasks 5 and 6 are not done. This is not a Fix push and does not count toward the cap. The same applies when a Fix push expected red in the push 1 way comes back green
    - Failure in another spec's code: record and stop. Every Fix push counts toward the cap of 3 (R8)
    - Every Fix push runs the idle check, the Sync with both Phase 1 `buildspec.yml` checks, and the ride-along check exactly as in 4.1
    - _Requirements: 1.4, 1.5, 4.8, 19.4, 19.9, 19.10, 19.11, 19.12, 21.2_

- [x] 5. Revert and push 2, expected green (Phase 1)
  - [x] 5.1 Revert the probe
    - `git revert --no-commit <probe-sha>`. `git diff --cached --name-only` must list only the probe file (deleted); otherwise `git revert --abort` and stop
    - Run the full Lambda part of R2: every count equals the Local baseline, 0 failed
    - Commit through R1 with the message `0-0-8-prune-tests-and-ensure-automation: phase 1, revert the gate probe`. Record the SHA
    - _Requirements: 4.4, 19.2_
  - [x] 5.2 Push
    - Idle check (R3)
    - Sync (R4) with `PHASE=1`, as in 4.1: set `BEFORE=$(git rev-parse dev)` after `git fetch origin`
    - **Phase 1 `buildspec.yml` check before the merge** (Requirement 1.4, OD4): `git log --full-history --format=%H "$BEFORE..origin/dev" -- application-infrastructure/buildspec.yml` must print nothing. If it prints any SHA: do not merge or fast-forward and do not push; record in `VERIFICATION.md` only the output of `git log --format=%H --name-only "$BEFORE..origin/dev"`; stop and report
    - Otherwise finish the Sync; if it changed `dev`, re-run the full Lambda part of R2 (every count equals the Local baseline, 0 failed)
    - **Phase 1 `buildspec.yml` check after the Sync, before the push** (Requirement 1.4, OD4): `git diff --name-only "$BEFORE" HEAD -- application-infrastructure/buildspec.yml` must print nothing. If it prints the path: push nothing, do not reset `dev`, record only the output of `git log --format=%H --name-only "$BEFORE..HEAD"`, stop and report
    - Ride-along check, then push as in 4.2. Record the SHA and time
    - _Requirements: 1.4, 19.3, 19.4, 19.5_
  - [x] 5.3 Check push 2 against the expected green result
    - Poll as in 4.3. Expected (Requirement 4.5, Design 1.5 step 7): execution `Succeeded`; for each of the 8 Lambda packages its `Processing …` line, lint line, `Test Suites:` and `Tests:` lines equal to the Local baseline with no `failed`, and `found 0 vulnerabilities` from the production audit
    - Record the per-package lines, execution ID, and duration
    - _Requirements: 4.5, 19.8, 21.2_
  - [x] 5.4 Stage health
    - R7: one unkeyed `server/discover` POST to `MCP_ENDPOINT`. Pass: `http=200` and a `supportedVersions` list. Record only the status and the list
    - _Requirements: 19.9_
  - [x] 5.5 Handle an unexpected result
    - Red in this spec's change: fix on `dev`, local gate, Fix push expected green; Phase 1 ends when one is `Succeeded`. The fix must not touch `buildspec.yml` (Requirement 1.4); if only a `buildspec.yml` change would fix it, record the evidence, push nothing more, and stop and report. Flake: one empty-commit re-run. Another spec's code: record and stop. Cap of 3 (R8)
    - Every Fix push runs the idle check, the Sync with both Phase 1 `buildspec.yml` checks, and the ride-along check exactly as in 5.2
    - _Requirements: 1.4, 1.5, 19.4, 19.10, 19.11, 19.12_

- [x] 6. Phase 1 record, pushed to `dev` only (Phase 1)
  - [x] 6.1 Write the Phase 1 record
    - Fill in the Phase 1 sections of `VERIFICATION.md` (R11): commit SHAs, execution IDs, durations, `PRE_BUILD` and `BUILD` statuses, stage statuses, the Local baseline, the timing-test deletion and its reason (it measures the mock's own 100 ms delay with `Date.now()` and checks no product behavior), push 1's evidence point by point, push 2's per-package lines, stage health, Fix pushes and cap used
    - Mark tasks 1 to 6 done in this file
    - _Requirements: 2.5, 4.7, 21.1, 21.2_
  - [x] 6.2 Commit and push `dev` only
    - Stage this spec directory's `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, and `VERIFICATION.md` by path. Commit through R1 with the message from Design 1.4 (Record row)
    - Sync (R4) with `PHASE=1`, including both Phase 1 `buildspec.yml` checks as in 5.2, then `git push origin dev` only. Do not touch `test`
    - Phase 1 is over. This commit must be pushed before any Phase 3 commit exists (Requirement 1.6)
    - _Requirements: 1.4, 1.5, 1.6, 4.7, 19.4, 19.5_

### Gate between the phases

- [x] 7. Check whether revive is finished, and apply the window rule
  - [x] 7.1 Run the revive-finished check
    - In an AWS shell (R0), run the check in Design, Gate between the phases: `origin/dev` holds `.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md`, and the newest pipeline execution that contains revive's last `0-0-8-revive-postdeploy-tests:` commit on `origin/test` is `Succeeded`
    - Record the result in `VERIFICATION.md` (Phase 3, "Revive finished"): record present or not, the last revive commit SHA, the execution ID and status
    - _Requirements: 1.7, 21.3_
  - [x] 7.2 If revive is finished
    - Continue with tasks 8 to 18 in order. Task 13 runs the Sync that brings revive's result into `dev`
    - _Requirements: 1.1, 1.7_
  - [x] 7.3 If revive is not finished (not needed: revive was finished)
    - Continue with the window tasks 8 to 12 only (C1 to C5). They change no Revive file. Commit each one locally on `dev`; push nothing (OD2, Requirement 1.6)
    - Then stop with a report for the owner: revive's state from 7.1, the local commits made (`git log --oneline origin/dev..dev`), and that tasks 13 to 18 wait for revive. Record the same in `VERIFICATION.md`. The owner decides whether to wait or release the order
    - On resume, start again at 7.1. Tasks already checked are not repeated
    - _Requirements: 1.6, 1.7, 21.4_

### Phase 3: prune, discover, lint, gate, guard, document, push

- [x] 8. C1: prune dead files and map the skipped suites (Phase 3, window-safe)
  - [x] 8.1 Sync before the series
    - Sync (R4) with `PHASE=3` before the first Phase 3 commit; the Phase 1 `buildspec.yml` checks no longer apply. With no local commits it only fast-forwards. If it brought in commits, run the local gate for the Lambda packages and the Python tests (R2)
    - _Requirements: 19.4_
  - [x] 8.2 Delete the dead and duplicate files
    - Apply the Design 3.1 table: `git rm` `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` (and the empty `application-infrastructure/tests/unit/`), `LAMBDA/read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs`, `tests/fix-service-mocks.js`, `tests/integration/fix-integration-tests.js`, and `tests/performance/lambda-performance.test.js`
    - Collect the evidence in Design 3.1 for each (same 5 titles; `hasRegistryEntry` not exported and 15 failing tests; no reference found by `git grep`; never ran) and record it in `VERIFICATION.md`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.7_
  - [x] 8.3 Un-skip and clean up
    - Change `testPathIgnorePatterns` to `['/node_modules/']` in the 7 Lambda `jest.config.js` files that list `'/tests/performance/'`
    - Delete the `process.exit(0)` block at `LAMBDA/read-function/tests/index.test.js:4-7` (`:3` is the log line and stays); keep the Node-version assertion
    - Change the three `it.skip(` at `s3-templates-dao.test.js:251`, `:397`, `:423` to `it(`; the file passes 23 of 23
    - _Requirements: 5.4, 5.5, 5.6_
  - [x] 8.4 Build the Coverage map before deleting any skipped suite
    - Follow Design 3.2 for each of the six `describe.skip` suites in `read-function`: run a temporary un-skipped copy next to the original with JSON output to a `mktemp -d` directory, record each test's status, delete the copy, and confirm `git status --short` shows no probe file
    - Give each test one disposition (Design 3.2, Requirement 6.2, OD6): **covered** (an active test that runs the real code; name the file and full title; `namespace-discovery`, `multi-bucket-handling`, and `brown-out-support` do not count), **new real test**, **moved**, **handed off** (the five `atlantis-mcp:Allow` tests and the `IndexPriority` tag tests to `0-0-8-check-bucket-access-tag`; rate-limit behaviors that `0-0-8-rate-limit-record-shared-across-tiers` will change, judged from that spec's `ISSUE.md` or `PLAN.md`, read only), or **dropped** (reason recorded)
    - **New real tests (OD6).** U1 `models/github-api.js` sends `Authorization: Bearer <token>`: `tests/unit/models/github-api-auth-header.test.js`, mocking `global.fetch` and `Config.settings()` only. U2 the error branches of `S3Templates.list`: `tests/unit/models/s3-templates-list-brown-out.test.js`, mocking only the `AWS.s3.client` of `@63klabs/cache-data`. Any other failing skipped test whose behavior exists in the code gets a real test the same way, named after the module it tests, as `*.test.js` (the Lambda packages discover only that pattern until task 9). Check each new test by breaking the behavior it asserts, seeing the test fail, and restoring the code (`git status --short` shows no diff in the code under test); record each check in `VERIFICATION.md`
    - **Handoff (OD6).** Add a short factual note to `.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md` that lists the `IndexPriority` test cases (intended behavior, taken from the skipped suite before it is deleted) and states that the DAO does not read the tag today. Change no existing text there. This is the only edit outside this spec's directory; stage it by explicit path
    - **Stop rule.** A failing test that no active test covers, whose behavior does not exist and does not concern bucket-tag access control, and that is neither a literal-only test nor a retired API (so it fits no disposition), is recorded as "uncovered, fails". Do not delete its suite; stop with a report for the owner, with options (Design, Deviations row 3)
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [x] 8.5 Move uncovered passing tests
    - Copy each "moved" test into its active CommonJS `*.test.js` counterpart, adapted to that file's mocks, and run that file alone under `timeout 300s`; it must pass. With the map found in 8.4 no test is "moved" (the tests that passed un-skipped asserted only literals defined in the test, or passed because nothing was mocked); record that
    - _Requirements: 6.2_
  - [x] 8.6 Write the map, then delete the six suites
    - Write the Coverage map into `VERIFICATION.md` in the Design 3.2 format, one row per test, with the summary counts per disposition, including the Phase 1 timing test as dropped. Confirm every row has a disposition. Then `git rm` the six files
    - Run `read-function` (R2): 0 failed; record the new counts as its Local baseline
    - _Requirements: 6.5, 6.7, 7.4_
  - [x] 8.7 Scan and commit
    - Stage the deleted, edited, and new paths, `VERIFICATION.md`, and `.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md` by explicit path; confirm no Revive file and no other spec's file is staged. Commit through R1: `0-0-8-prune-tests-and-ensure-automation: phase 3 C1, prune dead tests and map the skipped suites`
    - _Requirements: 1.2, 1.6, 1.9, 18.11, 23.4_

- [x] 9. C2: Lambda packages discover `*.jest.mjs` (Phase 3, window-safe)
  - [x] 9.1 Change the configs and scripts
    - In all 8 Lambda `jest.config.js` files, set `testMatch` to `['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs']` (Design 3.3)
    - In all 8 `package.json` files, set `test` to `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, with `--passWithNoTests` in `s3-vectors-provisioner` and the three layers; edit with a single-line replacement so key order stays. No lockfile change. Rename no `*.test.js` file
    - _Requirements: 7.1, 7.2, 7.3, 7.5_
  - [x] 9.2 Check counts and the discovery probe
    - Run the Lambda part of R2: each package's counts equal its C1 count, 0 failed
    - Create `LAMBDA/layers/tier-common/tests/unit/esm-discovery-probe.jest.mjs` with one passing test importing from `@jest/globals`, run the package, confirm one more suite, delete the file, confirm `git status` shows nothing for it. Record the result
    - _Requirements: 7.4_
  - [x] 9.3 Scan and commit
    - Stage the 16 files by path; commit through R1: `0-0-8-prune-tests-and-ensure-automation: phase 3 C2, Lambda packages discover *.jest.mjs`
    - _Requirements: 1.2, 18.11_

- [x] 10. C3: rename `tests/kiro-skills` to `tests/repo-checks` (Phase 3, window-safe)
  - [x] 10.1 Move and pin
    - `git mv application-infrastructure/tests/kiro-skills application-infrastructure/tests/repo-checks`
    - Write `package.json` and `jest.config.js` as in Design 3.4. Take `jest` and `@jest/globals` from the version `tests/postdeploy-verify/package.json` pins now (30.5.2 at design time) and `eslint` from the version the Lambda lockfiles resolve now (10.14.0); keep `fast-check` 3.23.2, `js-yaml` 4.3.2, and the `minimatch` override
    - Update the header comment at `skill-format-conformance.property.test.js:33`. Do **not** edit `SKILL.md` or `release-process.md` now; they are Revive files and go into C8
    - _Requirements: 8.1, 8.2, 8.3, 8.4_
  - [x] 10.2 Regenerate the lockfile and check
    - In a test shell: `timeout 300s npm install --include=dev` once, then `rm -rf node_modules && timeout 300s npm ci --include=dev --ignore-scripts`. `package-lock.json` names the package `repo-checks` at `:2` and `:8`
    - `NODE_ENV=test timeout 300s npm test`: the skill-format test reports 4 passed
    - _Requirements: 8.1, 8.6, 10.7_
  - [x] 10.3 Scan and commit
    - `git mv` already staged the move. Stage the edited `package.json`, `package-lock.json`, `jest.config.js`, and `skill-format-conformance.property.test.js` under `tests/repo-checks` by path; confirm with `git diff --cached --name-only` that `node_modules` is not staged. R1 scans the moved files in full. Commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C3, rename tests/kiro-skills to tests/repo-checks with exact pins`
    - _Requirements: 1.2, 1.6, 18.11_

- [x] 11. C4: lint `src/static` and `tests/repo-checks` (Phase 3, window-safe)
  - [x] 11.1 `src/static`
    - Add `application-infrastructure/src/static/eslint.config.js` as in Design 3.6 (Lambda rule set, browser globals for `public/**`, `no-var` off for `public/js/**`, Jest globals for tests). Set `lint` to `eslint . --max-warnings 0`; keep `eslint` at its caret range
    - Fix the findings in test files without changing any assertion, including the unused `basename` import in `tests/helpers/load-page.mjs:17` (the only change to that file). `public/js/password-validator.js` shows no diff. Inline `<script>` blocks stay unlinted; add no plugin
    - _Requirements: 10.1, 10.5, 10.8, 16.4_
  - [x] 11.2 `tests/repo-checks`
    - Add `eslint.config.js` (`module.exports`) with the Lambda Group A text and the extended test `files` list in Design 3.6. Fix any finding without changing an assertion
    - _Requirements: 10.4, 10.5_
  - [x] 11.3 Check
    - In both packages: `timeout 300s npm run lint` exits 0, and the tests pass with unchanged counts
    - Run the assertion-keyword diff from Design 3.6 on both packages; every printed line keeps its call
    - _Requirements: 10.1, 10.6_
  - [x] 11.4 Scan and commit
    - Stage by path; commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C4, lint src/static and tests/repo-checks`
    - _Requirements: 1.2, 18.11_

- [x] 12. C5: the login test uses the real page (Phase 3, window-safe)
  - [x] 12.1 Rewrite the suite
    - Rewrite `application-infrastructure/src/static/tests/login-unverified-tests.jest.mjs` as in Design 3.12: load `public/login/index.html` with `loadPage`, install the Cognito mock first, run `executePageScripts`, keep the `describe` titles and the 12 `it` titles, and use `navigationReports`, `scheduledRedirect`, and `expectRedirectTo`. Restore timers, mocks, and globals in `afterEach`
    - Assert once that `#login-btn` is enabled after the page scripts run
    - _Requirements: 16.1, 16.2, 16.3_
  - [x] 12.2 Check
    - Run the file alone, then the whole `src/static` package (`timeout 300s`): all pass; `npm run lint` exits 0
    - If the real page behaves differently from the old copy in any of the 12 behaviors, record the difference and stop. Do not edit the page
    - List the 12 behaviors and their results in `VERIFICATION.md`
    - _Requirements: 16.1, 16.2_
  - [x] 12.3 Scan and commit
    - Stage the suite and `VERIFICATION.md` by path; commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C5, login test loads the real page`
    - If revive was not finished at task 7, stop here as task 7.3 says
    - _Requirements: 1.2, 1.7, 18.11_

- [x] 13. Bring in revive's result (Phase 3, needs revive finished)
  - [x] 13.1 Re-check revive
    - Run 7.1 again. Not finished: stop as in 7.3
    - _Requirements: 1.7_
  - [x] 13.2 Sync
    - Sync (R4). It makes the `--no-ff` merge commit `0-0-8-prune-tests-and-ensure-automation: merge origin/dev into dev` when local commits exist. On a conflict: `git merge --abort`, switch to `dev`, record, and stop
    - _Requirements: 18.2, 19.4_
  - [x] 13.3 Local gate after the Sync
    - If the Sync changed `dev`, run the full local gate (R2) on all 12 packages and the Python tests. Packages without a `lint` script yet (`tests/postdeploy-verify`, `tests/postdeploy`) are recorded as "no lint script". A failure in this spec's code is fixed on `dev`; a failure in revive's or another spec's code stops the run
    - _Requirements: 19.1, 19.12_
  - [x] 13.4 Record what revive delivered
    - Compare `origin/test` with Requirement 11.1: `tests/postdeploy/package.json` (type, pins, `test` script), `jest.config.js`, the last PostDeploy `pre_build` block, the name of revive's buildspec suite, and the cross-guard in `buildspec-and-wrapper-tests.jest.mjs`. Record every difference in `VERIFICATION.md` and work against what is there
    - _Requirements: 11.1, 21.3_

- [x] 14. C6: lint the verifier, `postdeploy-scripts`, and `tests/postdeploy` (Phase 3, needs revive)
  - [x] 14.1 Verifier and `postdeploy-scripts`
    - Add `tests/postdeploy-verify/eslint.config.js` (Design 3.6), pin `eslint` to the shared exact version, and set `lint` to `cd ../.. && eslint --config tests/postdeploy-verify/eslint.config.js --max-warnings 0 tests/postdeploy-verify postdeploy-scripts`
    - Fix findings in the verifier package and `postdeploy-scripts/*.js` without changing any assertion or any script output or published file
    - Run the listing command in Design 3.6: all five `postdeploy-scripts/*.js` files with 0 errors, 0 warnings, and no `IGNORED`
    - _Requirements: 10.2, 10.3, 10.4, 10.5_
  - [x] 14.2 `tests/postdeploy`
    - Add `eslint.config.js` (`export default`, Design 3.6), pin `eslint`, set `lint` to `eslint . --max-warnings 0`. Fix findings in revive's files without changing any assertion; change nothing else of revive's suites, helper, or Jest config
    - _Requirements: 10.4, 10.5, 10.6, 23.3_
  - [x] 14.3 Lockfiles and checks
    - In each changed package: `npm install --include=dev` once, then `npm ci --include=dev --ignore-scripts`
    - `npm run lint` exits 0 in all 12 packages; the verifier's and revive's suites pass with unchanged counts; the assertion-keyword diff from Design 3.6 prints only lines that keep their call
    - _Requirements: 10.5, 10.6, 10.7_
  - [x] 14.4 Scan and commit
    - Stage by path; commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C6, lint the verifier, postdeploy-scripts, and tests/postdeploy`
    - _Requirements: 1.2, 18.11_

- [x] 15. C7: buildspecs, buildspec tests, Dependabot, and the Guard test (Phase 3, needs revive)
  - [x] 15.1 `buildspec.yml`
    - Insert the Python unit tests item, then the repo-checks entry, directly before the comment block that introduces `write_release_version.py` and so before the Function loop (Design 3.5, OD3), each with the Marker comment and its `# >!` comments
    - Add the two all-scope audit lines to both loops, after `NODE_ENV=test npm test || exit 1` and before the `rm -rf` line, the critical one with `|| exit 1` (Design 3.5)
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 12.2, 12.3_
  - [x] 15.2 `buildspec-postdeploy.yml`
    - Rewrite the static, verifier, and revive blocks as in Design 3.7, keeping revive's `echo` and `cd` lines, the block order, the `build` phase, and the last `pre_build` command
    - _Requirements: 11.2, 11.3, 11.4, 11.5, 11.6, 11.9, 12.1, 12.4, 12.5_
  - [x] 15.3 Buildspec tests
    - In `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`, add the constants and `installAfter` helper and replace the two tests as in Design 3.7; update revive's cross-guard to the Requirement 11.4 sequence, keeping its exact `cd` match and position check
    - Update revive's buildspec suite in `tests/postdeploy` (as named on `origin/test`) to the same sequence; keep its other tests. Add Requirement 11.7 and 11.8 to each file's `Validates:` line
    - _Requirements: 11.7, 11.8_
  - [x] 15.4 Dependabot
    - Replace `.github/dependabot.yml` with the file in Design 3.9: a weekly `github-actions` block for `/` and one weekly `npm` block with the 12 directories and `group-by: dependency-name`; no `pip` block
    - _Requirements: 13.1, 13.2, 13.3, 13.4_
  - [x] 15.5 Guard test
    - Create `application-infrastructure/tests/repo-checks/helpers/pipeline-guard-rules.mjs` (rules G1 to G9 as pure functions) and `pipeline-guard.jest.mjs` (header with `Validates:`, inputs, `SKIP_CALL`, `MANUAL_TESTS`, the `repository` block with floors, including a test file in every one of the 12 packages) as in Design 3.11. G2 also checks that the Python item and then the repo-checks `cd` line come before `write_release_version.py` and the Function loop
    - File reads only: no child process, no network, no test runner; YAML through the pinned `js-yaml`; the root by relative path
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.11_
  - [x] 15.6 Guard fixtures
    - Add the `rule fixtures` block: one failing fixture per rule from the Design 3.11 table (including the repo-checks entry after the Layer loop for G2) and the passing `process.exit(0);` fixture for G6. Every failure line names the file, the rule, and `docs/developer/testing.md`
    - _Requirements: 15.10_
  - [x] 15.7 Checks
    - Both buildspecs and `dependabot.yml` parse as YAML; the repo-checks, verifier, and `tests/postdeploy` suites pass
    - Mutation checks (Design 3.11), each on a file with no other uncommitted change and restored with `git restore`: remove `|| exit 1` from the Function loop's test line (G5 fails); add `application-infrastructure/tests/scratch/a.test.js` (G3 fails; delete it); remove the `tests/repo-checks` line from `dependabot.yml` (G1 fails); change the verifier install to `npm ci --include=dev` (G8 and the verifier's buildspec test fail); move the repo-checks entry after the Layer loop (G2 fails)
    - Revive-block deletion check (Design 3.7): delete revive's block from a working copy; both guards and the Guard test fail; `git restore`
    - Local all-scope audit (Design 3.8): `npm audit --include=dev --audit-level=critical` exits 0 in all 12 packages. A critical advisory: record it and stop; add no override (Requirement 12.6)
    - Dependabot validation once (R10); record the result and that SchemaStore is community-maintained
    - _Requirements: 12.6, 15.10, 20.1, 20.2_
  - [x] 15.8 Scan and commit
    - Stage by path; commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C7, Build and PostDeploy gates, Dependabot for all packages, pipeline guard test`
    - _Requirements: 1.2, 18.11_

- [x] 16. C8: CDN check, documentation, and the rename references (Phase 3, needs revive)
  - [x] 16.1 `prepare-release` skill
    - In `.kiro/skills/prepare-release/SKILL.md`: `:36` uses `application-infrastructure/tests/repo-checks`; add the report-only CDN paragraph at the end of step 2 and "the CDN check report" to step 6 (Design 3.10). Leave the frontmatter and the step 4 allow-list unchanged
    - Dry-run the paragraph's commands once in a test shell (`npm view`, `gh api -X GET /advisories`) and record the output. If `gh` is not authenticated, record that and continue
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 17.4_
  - [x] 16.2 Rewrite `docs/developer/testing.md`
    - Follow the outline in Design 3.13 (sections 1 to 8). None of the strings in Requirement 17.2 may remain. Update its description line in `docs/developer/README.md`
    - _Requirements: 17.1, 17.2_
  - [x] 16.3 Other documents
    - Apply the "Other files" table in Design 3.13: `release-process.md` (`:30`, `:42-43`, `:144` and the count sentence above it, `:173`, the new "npm audit in the pipeline" section), `documentation-semantic-search.md`, `DEPLOYMENT.md`, `ARCHITECTURE.md` (`:928-931` as revive left it, `:940`), `code-style.md:46`, `CONTRIBUTING.md:55-61`, and this spec's `ISSUE.md` sibling links (no other `ISSUE.md` text)
    - _Requirements: 8.4, 17.3, 17.5, 17.6, 17.7, 17.8, 17.10_
  - [x] 16.4 Checks
    - `git grep -n "tests/kiro-skills" -- . ':!.kiro/specs'` matches only released `CHANGELOG.md` sections
    - The skill-format test passes
    - Every edited Markdown file: one H1, no skipped heading level, a language on every fence, and relative links and anchors that resolve
    - Run `grep -rn -i -E "kiro-skills|testing.md|npm audit|npm test|lint" docs/admin-ops docs/end-user`; edit only statements this change makes untrue; record the result in `VERIFICATION.md`
    - _Requirements: 8.5, 14.4, 17.9, 17.11_
  - [x] 16.5 Scan and commit
    - Stage by path; commit: `0-0-8-prune-tests-and-ensure-automation: phase 3 C8, prepare-release CDN check and testing documentation`
    - _Requirements: 1.2, 18.11_

- [x] 17. Phase 3 push, expected green (Phase 3)
  - [x] 17.1 Full local gate
    - Run R2 on all 12 packages and the Python tests: every lint exits 0; every test suite passes (the Guard test included); every critical audit exits 0; `Ran N tests` and `OK` from the Python tests; no stray process; `git status --short` shows only the owner's files. Record the per-package counts as the Local baseline
    - _Requirements: 12.6, 19.1_
  - [x] 17.2 Push
    - Confirm revive is still finished (7.1). Idle check (R3). Sync (R4); if it changed `dev`, repeat 17.1. Ride-along check: this spec's commits, its Sync merge commits, the Phase 1 Record commit, and revive's final dev-only record commit; anything else stops the run. Then push as in 4.2 and record the SHA and time
    - _Requirements: 1.7, 1.8, 19.3, 19.4, 19.5_
  - [x] 17.3 Poll
    - As in 4.3
    - _Requirements: 19.6_
  - [x] 17.4 Check the Build log
    - Pattern: R6, Phase 3 Build. Expected: the Python `Ran N tests in …` and `OK` lines, then the repo-checks lint, `Test Suites:`, and audit lines, all before the first `Processing function:` line (OD3); for each of the 8 Lambda packages its `Processing …` line, lint line, `Test Suites:` and `Tests:` equal to the Local baseline with no `failed`, the critical all-scope audit passing, and the production audit passing
    - A `WARN: npm audit` line is recorded and reported; it does not fail the run
    - _Requirements: 9.5, 9.6, 19.8_
  - [x] 17.5 Check the PostDeploy log
    - Pattern: R6, Phase 3 PostDeploy. Expected: lint, `Test Suites:`, and audit lines for `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy` in that order; `[04-consolidate-and-deploy] INFO: Deployment complete` (bucket written as `${S3_STATIC_HOST_BUCKET}`); `[05-verify-deployment] INFO: Outcome: passed` with its core and advisory counts; execution `Succeeded`
    - _Requirements: 11.5, 19.9_
  - [x] 17.6 Stage health
    - R7, as in 5.4
    - _Requirements: 19.9_
  - [x] 17.7 Handle an unexpected result
    - Red in this spec's change: fix on `dev`, full local gate, Fix push expected green. Flake: one empty-commit re-run. Another spec's code: record and stop. Cap of 3 across both phases (R8)
    - _Requirements: 19.10, 19.11, 19.12_

- [x] 18. Final task: Phase 3 record and `CHANGELOG.md` (C9), pushed to `dev` only
  - [x] 18.1 Write the Phase 3 record
    - Fill in the Phase 3 sections of `VERIFICATION.md` (R11): commit SHAs, Sync merge commits, the execution ID, durations, phase and stage statuses, the Local baseline, the Build and PostDeploy lines, any `WARN` lines, stage health, Fix pushes and cap used; the deletion evidence, Coverage map, discovery probe, rename check, `postdeploy-scripts` listing, mutation checks, revive-block deletion check, revive delivery differences, Dependabot validation, and the documentation check
    - State that nothing on GitHub changes when `dev` or `test` is pushed, and that Dependabot's acceptance, jobs, and pull requests can be checked only after the owner pushes `main` to GitHub, with the read-only `gh api repos/63Klabs/atlantis-mcp/actions/runs` check (Requirement 20.4)
    - Write the owner checks of Requirement 21.4 as unchecked boxes, with suggested `TODO.md` wording, and the separate issues L16 and L17 for the owner to create
    - _Requirements: 20.3, 20.4, 21.1, 21.3, 21.4, 21.5, 21.6_
  - [x] 18.2 Add the changelog entries
    - Repeat the version lookup now. Continue only if the newest version heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading; otherwise leave `CHANGELOG.md` unchanged, record why in `VERIFICATION.md`, and report it
    - Add the `### Fixed` and `### Changed` entries from Design 3.14 in the convention's category order, merging into existing `### Fixed` or `### Changed` headings. Keep the `- TODO` line, every dated section, intro text, and other specs' entries
    - Check the convention's "Before finishing" list: component first, ` - ` separator, spec link at the end pointing to this directory, no issue link, no empty category, `docs/developer/testing.md` link resolves
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6_
  - [x] 18.3 Commit and push `dev` only
    - Mark tasks 7 to 18 done in this file. Stage `CHANGELOG.md` and this spec directory's `requirements.md`, `design.md`, `tasks.md`, and `VERIFICATION.md` by path; `git diff --cached` shows only this spec's changelog entries and spec files. Commit through R1: `0-0-8-prune-tests-and-ensure-automation: phase 3 verification record and CHANGELOG entries`
    - Sync (R4), then `git push origin dev` only. Do not merge into `test`
    - _Requirements: 1.8, 19.5_
  - [x] 18.4 Final report
    - Confirm no Jest process is running and `git status --short` shows only the owner's pre-existing files
    - Report: the commit SHAs per phase, the execution IDs and results, the Local baselines, the Coverage map summary, Fix pushes used, any `WARN` lines, deviations recorded, and the owner checks waiting in `VERIFICATION.md`
    - _Requirements: 21.4, 21.5_

## Owner-only checks (agents do not execute)

These are listed in `VERIFICATION.md` as unchecked boxes (Requirement 21.4). None blocks completion of this plan (Requirement 21.6).

- Promote `test` to `beta` to `main`, and push `main` to GitHub.
- **Dependabot on GitHub**, after that release: confirm GitHub accepts `.github/dependabot.yml`, that the weekly `npm_and_yarn in …` jobs and the GitHub Actions job run and succeed, and how many pull requests they open (`gh api repos/63Klabs/atlantis-mcp/actions/runs`, event `dynamic`). An agent may run this read-only check only when the owner asks for it.
- **doc-ai smoke test**, when its trigger applies (a change to `doc-ai-common`'s embedding or vector-store code, or to its `@aws-sdk/client-s3vectors` version), against a deployed test stack with the operator variables in `DEPLOYMENT.md`: from the layer directory, `DOC_AI_SMOKE_TEST=1 npx jest --runInBand --testMatch "**/smoke/**/*.jest.js"`. It writes to S3 Vectors and calls Bedrock.
- Push on the agent's behalf if the sandbox refused `git push` (in Phase 1: push 1, wait for its red run, then push 2), using the commands recorded in `VERIFICATION.md`.
- Decide how to proceed if Phase 1 push 1 came back green and the agent stopped at task 4.5 (Requirement 4.8, OD5). The record is in `VERIFICATION.md`, uncommitted.
- Decide whether to wait or release the order if revive was not finished when the agent stopped at task 7.3.
- Update the `TODO.md` lines for this spec and revive ("fold into" no longer applies).
- Create the separate issues L16 (`no-undef` in the Lambda ESLint configs and the `fail(...)` calls) and L17 (`npm audit fix --force` after the tests and `npm install` in the Function loop).
- Date the v0.0.8 release in `CHANGELOG.md` when releasing.

## Task Dependency Graph

Sub-tasks run in order. Tasks 8 to 12 are window-safe and may run before revive is finished; task 13 and later need revive finished.

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 4, "tasks": ["2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["3.1"] },
    { "id": 7, "tasks": ["3.2"] },
    { "id": 8, "tasks": ["4.1"] },
    { "id": 9, "tasks": ["4.2"] },
    { "id": 10, "tasks": ["4.3"] },
    { "id": 11, "tasks": ["4.4"] },
    { "id": 12, "tasks": ["4.5"] },
    { "id": 13, "tasks": ["5.1"] },
    { "id": 14, "tasks": ["5.2"] },
    { "id": 15, "tasks": ["5.3"] },
    { "id": 16, "tasks": ["5.4", "5.5"] },
    { "id": 17, "tasks": ["6.1"] },
    { "id": 18, "tasks": ["6.2"] },
    { "id": 19, "tasks": ["7.1"] },
    { "id": 20, "tasks": ["7.2", "7.3"] },
    { "id": 21, "tasks": ["8.1"] },
    { "id": 22, "tasks": ["8.2", "8.3"] },
    { "id": 23, "tasks": ["8.4"] },
    { "id": 24, "tasks": ["8.5"] },
    { "id": 25, "tasks": ["8.6"] },
    { "id": 26, "tasks": ["8.7"] },
    { "id": 27, "tasks": ["9.1"] },
    { "id": 28, "tasks": ["9.2"] },
    { "id": 29, "tasks": ["9.3"] },
    { "id": 30, "tasks": ["10.1"] },
    { "id": 31, "tasks": ["10.2"] },
    { "id": 32, "tasks": ["10.3"] },
    { "id": 33, "tasks": ["11.1", "11.2"] },
    { "id": 34, "tasks": ["11.3"] },
    { "id": 35, "tasks": ["11.4"] },
    { "id": 36, "tasks": ["12.1"] },
    { "id": 37, "tasks": ["12.2"] },
    { "id": 38, "tasks": ["12.3"] },
    { "id": 39, "tasks": ["13.1"] },
    { "id": 40, "tasks": ["13.2"] },
    { "id": 41, "tasks": ["13.3"] },
    { "id": 42, "tasks": ["13.4"] },
    { "id": 43, "tasks": ["14.1", "14.2"] },
    { "id": 44, "tasks": ["14.3"] },
    { "id": 45, "tasks": ["14.4"] },
    { "id": 46, "tasks": ["15.1", "15.2", "15.4"] },
    { "id": 47, "tasks": ["15.3", "15.5"] },
    { "id": 48, "tasks": ["15.6"] },
    { "id": 49, "tasks": ["15.7"] },
    { "id": 50, "tasks": ["15.8"] },
    { "id": 51, "tasks": ["16.1", "16.2", "16.3"] },
    { "id": 52, "tasks": ["16.4"] },
    { "id": 53, "tasks": ["16.5"] },
    { "id": 54, "tasks": ["17.1"] },
    { "id": 55, "tasks": ["17.2"] },
    { "id": 56, "tasks": ["17.3"] },
    { "id": 57, "tasks": ["17.4", "17.5"] },
    { "id": 58, "tasks": ["17.6", "17.7"] },
    { "id": 59, "tasks": ["18.1", "18.2"] },
    { "id": 60, "tasks": ["18.3"] },
    { "id": 61, "tasks": ["18.4"] }
  ]
}
```

Task 4.4 gates task 5: the revert is pushed only after a run matches the expected red result, and a green push 1 stops the run at task 4.5 (OD5). Task 6.2 must finish before task 8 creates any Phase 3 commit. Task 7 decides whether the run stops after task 12. Task 8.4 can stop the run (an uncovered failing test). Task 17.1 is the last chance to stop before anything of Phase 3 reaches `test`.

```mermaid
flowchart TD
    T1[1 Baseline] --> T2[2 Gate commit] --> T3[3 Probe commit] --> T4[4 Push 1, red]
    T4 -- red for another reason --> F1[Fix push, probe kept] --> T4
    T4 -- green --> STOP1[Stop and report: record, no further push, no revert, no buildspec edit]
    T4 --> T5[5 Revert, push 2, green]
    T5 -- red --> F2[Fix push] --> T5
    T5 --> T6[6 Phase 1 record, dev only]
    T6 --> T7{7 Revive finished?}
    T7 --> W[8 to 12: C1 to C5, local only]
    W -- revive not finished --> STOP[Stop and report]
    W -- revive finished --> T13[13 Sync revive's result, local gate]
    T13 --> T14[14 to 16: C6 to C8]
    T14 --> T17[17 Phase 3 push, green]
    T17 -- red --> F3[Fix push, cap 3 in total] --> T17
    T17 --> T18[18 Record and CHANGELOG, dev only]
```

## Notes

- The Local baseline changes along the way: after the Gate commit (one `read-function` test fewer), after C1 (deleted, un-skipped, and moved tests), and after any Sync. Always compare CodeBuild with the baseline taken on the pushed tree.
- Revive may push `dev` while tasks 8 to 12 run. That is expected: the Sync in task 13 merges it, and window commits touch no Revive file, so the merge cannot conflict on content this spec changed.
- The Guard test runs before the Lambda loops in Build (OD3), so a Build failure in it can come from any package's files, not only from the four packages outside the loops.
