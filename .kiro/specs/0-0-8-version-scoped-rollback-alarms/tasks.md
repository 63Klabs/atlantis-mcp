# Implementation Plan: Version-scoped rollback alarms

## Overview

This plan implements [design.md](design.md). It adds `ReadLambdaVersionErrorsAlarm` to `application-infrastructure/template.yml`, makes it the only alarm in the Read function's deployment group in PROD, adds the Guard test, updates the documentation, and proves the change on `test` and `beta` with a real-error rollback drill on `beta`. It runs in this order (design.md, Implementation order):

1. **Owner decisions (task 0):** check whether the owner has answered DF1 and DF3. If not, use the interim readings below and record them.
2. **Push 1 (tasks 1 to 4):** baseline, the template change and the Guard test as commit C1, local verification with mutations M1 to M8, then Push 1 and the `test` loop (T1 to T5, T2 in its create form).
3. **Push 2 (task 5):** the documentation edits as commit C2, local verification, then Push 2 and the `test` loop (T2 in its update form).
4. **Promotion (task 6):** the beta gate, the one Promotion of Push 2 to `beta`, and B1 to B4.
5. **Drill (tasks 7 and 8):** the drill commit D through `test`; the revert R committed on `dev` and pushed to `dev` only; D promoted to `beta`, drill traffic, and R1 to R6, or the stop procedure.
6. **Restore (task 9):** wait for the Beta pipeline to be idle and the Version alarm to be `OK`, then R through `test` and `beta`, then B1 to B4 again.
7. **Final task (task 10):** the drill timings paragraph (DF4), the documentation check, the `CHANGELOG.md` entry with the version lookup repeated, the Upstream report finding S2, the S1 draft and the Owner tasks in the Record, and the commits pushed to `dev` only.
8. **Completion check (task 11):** Requirement 15, last.

Paths are relative to the repository root. `INFRA` is `application-infrastructure`, `RF` is `application-infrastructure/src/lambda/read-function`, `GUARD` is `RF/tests/unit/architecture/rollback-alarm-template.jest.mjs`, `SPEC` is `.kiro/specs/0-0-8-version-scoped-rollback-alarms`, and `UPSTREAM` is `.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md`. "Component 1" to "Component 6", "L1" to "L4", "M1" to "M8", "R0" to "R15", "T1" to "T5", "B1" to "B4", the drill checks "R1" to "R6", and "DF1" to "DF7" are sections or items of [design.md](design.md). The drill checks R1 to R6 are always written "drill check R1" to keep them apart from runbook step R1. Requirement numbers refer to [requirements.md](requirements.md). D1 to D8, Q1 to Q12, OP1, and OP2 are the decisions recorded there; [PLAN.md](PLAN.md) holds the background. Line numbers were read on 2026-12-12 at `3e93dfe`; find each edit by its text. `dev` has since moved to `8694e06` (the rate-limit and bucket-tag specs changed `template.yml`, the deployment README, `ARCHITECTURE.md`, and `cloudformation-parameters.md`), so `template.yml` lines are shifted by 1 to 15 and some document passages have changed. `read-function/index.js` is unchanged.

**Command shapes.** Kiro runs a command without a prompt only when every part matches an allow rule. Every shell command in this plan follows [AGENT-DEPLOY.md](AGENT-DEPLOY.md), which replaces the inline blocks of design.md R0 to R13 and L1 to L4 with `rl_*` runbook functions, and lists the permission rules a person adds before the run. Wherever this file or design.md names a runbook function (`find_execution`, `alarm_check`, `discover_post`, and so on), call the function in AGENT-DEPLOY.md's "Design names that tasks.md still uses" table.

### Owner decisions pending

Two points in design.md are open questions for the owner (DF1, DF3). They affect Push 1 and Push 2, so they should be answered before task 4. A third item (ST1) comes from the repository's starting state and affects the Promotion in task 6; it should be settled before task 6.

| # | Question | Interim reading the agent uses until the owner answers | Where it applies |
|---|----------|--------------------------------------------------------|------------------|
| DF1 | Requirement 4.5 says `sam validate --lint` SHALL pass. On `3e93dfe` it fails with two `W8001` warnings: `IsNotDevelopment` unused and `HasReadLambdaManagedPolicies` unused. This change uses `IsNotDevelopment`. Removing the unused `HasReadLambdaManagedPolicies` is outside Requirements 1, 2, and 18. Does L3 pass when that one warning remains, or may the agent remove the unused condition? | L3 passes when the only finding is `W8001` for `HasReadLambdaManagedPolicies` and the `IsNotDevelopment` warning is gone. The agent does not remove the condition. It records the reading under "Deviations" | Tasks 1.4, 3.3, and every repeat of local verification (tasks 5.6, 7.3, 9.3, and corrective pushes) |
| DF3 | In TEST the deployment group names no alarm, so CloudFormation may not order the Version alarm's update before the alias update on `test`. Requirement 10.6 (T2, update form) may then fail with no defect in the PROD wiring. May B3 on `beta` stand as the ordering proof, with a `test` ordering difference recorded instead of stopping? | T2 is checked as written. If the order differs, the agent records the event lines (logical IDs, statuses, and times only) and stops and reports. No in-scope fix exists, and a corrective push would not change the order | Tasks 5.8, 7.5, and 9.4 (T2 in its update form) |
| ST1 | On 2026-12-14 `beta` (`7901033`) is four commits behind `test` (`8f3ec51`), and `dev` (`8694e06`) is one ahead of `test`. The commits `beta` lacks are the rate-limit spec's record and changelog commits and `8f3ec51 added test domain`, which touches `TODO.md` and `application-infrastructure/src/static/settings.json`. The ride-along check at the Promotion (R4 with `origin/beta test`) prints `STOP` for those two paths and for the commit prefixes. Push 1 and Push 2 are not affected. Does the owner promote `test` to `beta` before task 6, or accept these commits in this spec's Promotion? | The agent does not widen the allow list and does not accept the commits itself. At task 6.1 step 3 it stops and reports the `STOP` lines. Task 1.1 records the starting state so the owner can see the gap before Push 1 | Tasks 6.1, 8.2, and 9.5 (R8 step 3) |

The owner answers by adding a row to the decision table in requirements.md (for example OP3 for DF1 and OP4 for DF3), or by telling the agent in the session. **Answers (2026-12-14):** DF1: the interim reading stands. DF3: the owner answered yes, B3 on `beta` (the PROD wiring) may stand as the ordering proof, and a `test` ordering difference is recorded instead of stopping. Push 2 printed `order differs` for T2 on `test`; it is recorded under "Deviations" and the run continues at task 6. ST1 was settled by the owner before the run (`dev`, `test`, and `beta` level at `144cfe1`). ST1 is settled by git: when `origin/beta..origin/test` holds no commit outside this spec, the ride-along check passes and the agent continues. The agent never edits requirements.md or design.md. It copies the answer, or "not answered, interim reading used", into the Record under "Deviations".

### Rules for the whole plan

Every task follows these rules. Tasks repeat the ones that matter most where they apply.

- **Command shapes ([AGENT-DEPLOY.md](AGENT-DEPLOY.md)).** Kiro runs a command without a prompt only when every part matches an allow rule. Follow the shapes and the function contract in AGENT-DEPLOY.md, which win over the inline blocks in design.md R0 to R13 and L1 to L4: no variable assignments, loops, groups, subshells, `[[ ]]`, or `NAME=value command` in a command; stage commands call `rl_*` functions after `rl_aws_args`; call only the function names listed there; copy printed values into the next command's arguments and into the Record. If a command is refused or prompts, do not rewrite it another way: stop, record the exact command text and the refusal under "Deviations", and report it as an Owner task. A function name that is not in the contract needs a new rule first, so it is an Owner task too.
- **Resume.** The runbook directory `<rb>` is in `/tmp` and can vanish between sessions. Write `<rb>`, every carried value (execution IDs, `RUN_START`, `PREVIOUS`, `D_SHA`, `R_SHA`, `DRILL_DEP`, `DRILL_START`, `CANDIDATE`, `first5xx`, `T_ALARM`, `T_STOP`), and every scan hash into the Record as soon as it prints. A resumed session reads the Record, `git log`, and the ticked tasks to find its place, and repeats task 1.3 if `<rb>` is gone.
- **Known flake.** `read-function/tests/unit/utils/naming-validation-property.test.js` ("Property 15", Pattern 3) fails at random and does not touch this spec's files (seed `-1585084864`, counterexample `["a-a","a","b","an"]`). On a Jest failure in only that file, run it alone once as a no-stage command (`cd application-infrastructure/src/lambda/read-function && timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/utils/naming-validation-property.test.js`) and record both results under "Deviations". If it passes, it is the known flake, not a stop under Requirement 10.12. The same failure in a pipeline Build may use the one empty-commit re-run of the retry cap.
- **No other owner input.** Apart from DF1, DF3, and ST1, do not ask the owner anything. Where these tasks or the design leave a choice, take the option closest to design.md, record it under "Deviations" in the Record, and continue. Stop only under the stop conditions below.
- **Stage files (D2, D3, D7).** Every command that needs a stage value targets one stage and starts with a Clean load of exactly one stage file, in the same command, in the exact form of AGENT-DEPLOY.md's stage command: `unset` all fourteen Stage variables, `set +x`, `set -a; . ./.env-test; set +a`, or the same with `./.env-beta`, then `. <rb>/runbook.sh && rl_aws_args && …`. Never load both files in one command. No separate `export NAME=value` commands. Tracing stays off: never `set -x`, `bash -x`, `echo`, `cat`, `env`, `printenv`, or `curl -v` on a value, and never read a stage file any other way. `rl_aws_args` sets the derived values (`PIPELINE_NAME`, `FN_NAME`, `ALARM_NAME`) in the same command (Requirement 8.1).
- **Two kinds of shell.** A *test shell* runs lint, Jest, `sam validate --lint`, the mutations, and the drill's local check, and loads no stage file. A *stage shell* is a stage command (AGENT-DEPLOY.md) and runs only runbook functions that call AWS, `curl`, the translator, git, or the scan. Each tool call starts a new shell, so source the runbook again in every call. In this plan a "test shell" command is a no-stage command: the `unset` line, `set +x`, and the runbook or plain tools.
- **No value leaves the shell (Requirement 8).** No value from either stage file is printed, logged, committed, or written into a spec file, test output, or the Record. The `rl_*` functions mask every line they print (AGENT-DEPLOY.md, lesson 7); never print raw AWS, log, or `curl` output any other way. AWS calls inside the functions go through `awsq` with `--query` returning only the fields a check needs. Take version numbers from ARNs in the shell (`${arn##*:}`). Compare ARNs in the shell and print only `match` or `differs`. Write built names as expressions with the stage named, such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction` on `beta`, and account IDs as `<account-id>`. If a variable is empty, skip the checks that need it and record the variable's name (`check_vars`).
- **No key, no email, no Cognito (D6, D8).** No step uses `TEST_MCP_API_KEY`, `BETA_MCP_API_KEY`, or `AGENT_TEST_EMAIL`, and no step makes a Cognito call. No MCP tool is called, including the Atlantis `validate_naming` tool (OP1).
- **Scan before every commit (Requirement 8.7).** Stage by explicit paths, write the message with `printf '%s\n' '<fixed message>' > <rb>/msg.txt` (`<rb>/msg.txt` is what the design calls `MSG_FILE`), then run `rl_scan <rb>/msg.txt` in a stage command with a Clean load of the Test file and again in a separate stage command with a Clean load of the Beta file (R1). Commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt` as a no-stage command, which commits only when the staged diff's hash equals the hash both scans printed. On a `MATCH`: do not commit; replace the value with its expression; re-stage; scan again with both files (Requirement 8.8).
- **Git (Requirement 7).** Allowed: commit on `dev`; `git push origin dev`; `git push origin dev:test` and `git push origin test:beta` as fast-forwards; `git fetch origin test:test` and `git fetch origin beta:beta`. Never switch the working tree off `dev`. Not allowed: pushing `main`, pushing to the `github` remote, force-pushing, rebasing, amending, resetting, or rewriting any pushed commit. Every commit message starts with `0-0-8-version-scoped-rollback-alarms:`. Never use `git add -A` or `git add .`. Never stage `TODO.md`, `.env-test`, `.env-beta`, `CHANGELOG.md` before task 10, or another spec's files (the Upstream report only in task 10.4).
- **AWS is read-only (Requirements 7.3, 7.4).** Only the calls in Requirement 7.3, on `test` and `beta`, each with a Clean load of that stage's file and `--profile "$PROFILE" --region "$REGION"`. No call that creates, changes, starts, retries, stops, deletes, or deploys anything: no `cloudwatch set-alarm-state`, `codepipeline start-pipeline-execution`, `retry-stage-execution`, or `deploy stop-deployment`, also after a drill stop. No SSM or Secrets Manager read. Nothing on the Prod stage.
- **Requests (Requirement 7.5).** Only unkeyed HTTPS `server/discover` POSTs to `MCP_ENDPOINT` on `test` and `beta` through `rl_discover <test|beta> <purpose>` (R7): at most two per pipeline run, plus at most 36 drill requests on `beta`. Every request is logged in `<rb>/requests.log` (the design's `REQLOG`); count its lines for the run with `cat <rb>/requests.log` before each request. `rl_discover` also stops at 45 requests per stage in a UTC hour.
- **Tests.** Call the Jest binary directly from a test shell under `timeout 300s`. No test calls `npm test`, `npm run`, or starts a test runner. The Guard test spawns no process, reads no network, and is not a property test. Before and after each Jest run, check `ps aux | grep -E "jest" | grep -v grep`; leave other agents' processes alone. If this run's process count grows, kill only this package's processes (`pkill -f "jest.*read-function"`), record, and stop.
- **Scope (Requirement 18).** Change only `INFRA/template.yml`, `GUARD`, `RF/index.js` (D and R only, no net change after R), the four documents in Component 4, `CHANGELOG.md` (task 10 only), this spec directory, and `UPSTREAM` (task 10.4 only). Do not edit `template-dashboard.yml`, `template-configuration.json`, any other alarm, IAM, the pipeline, Atlantis templates or starters, `RF/package.json` or its lockfile, any existing test, `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, `DEPLOYMENT.md`, or `docs/end-user`. Create and file no issue. Do not implement S1 or S3.
- **Retry cap (Requirements 10.11, 11.7).** At most 3 Corrective pushes in total across `test` and `beta`, each only for a failure caused by this change, or one empty-commit re-run of a flake (`git commit --allow-empty -F <rb>/msg.txt`, scanned with both files and committed through `rl_hash_ok`). The planned runs (four on `test`: Push 1, Push 2, D, R; three on `beta`: the Promotion, D, R) do not count (Requirement 9.3). Keep "Corrective pushes used: n of 3" in the Record's Summary and update it after every Corrective push. After the third, stop and report the execution IDs, the masked log lines, and what was tried.
- **Record.** The Record is `SPEC/VERIFICATION.md`, built from the R15 skeleton. It stays untracked until task 10.6. Write only masked text: variable names, expressions, `<account-id>`, SHAs, execution and deployment IDs, version numbers, statuses, counts, and times. No stage-file value is ever written into it (Requirement 16.2).

### Stop and report

Each stop below ends the run with a report that names the step, the evidence, and the decision the owner must make (Requirement 16.5). Record the step and the evidence in the Record first. An unfinished Owner task never blocks `tasks.md`.

| Requirement | Stop condition | Where |
|-------------|----------------|-------|
| 9.6 | The index holds staged changes that are not this step's | Every commit |
| 9.8 | `origin` rejects a push, or a `--ff-only` merge or an ancestor check fails. Never pull and retry | Every push |
| 9.9 | The sandbox refuses `git push`. Write the exact commands (variable names, not values) into the Record and stop; resume at the wait step after the owner pushes | Every push |
| 10.1 | The Test pipeline stays busy for 30 minutes (R3) | Every push to `test` |
| 10.2 | The ride-along check prints a `STOP` line (R4). ST1 predicts this at task 6.1 unless the owner has promoted `test` to `beta` first | Every push to `test` or `beta` |
| 10.3 | The execution is `Superseded`, is not found in 5 minutes, or does not finish in its cap | Every pipeline run |
| 10.11 | A failure caused by this change remains after 3 Corrective pushes | Tasks 4.5, 5.8, 6.4, 7.5, 9.4, 9.6 |
| 10.12 | A failure is in code this spec does not touch | Every pipeline run |
| 11.1 | A beta gate step fails | Tasks 6.1, 8.2, 9.5 |
| 11.8 | A `beta` run outside the drill ends `Failed` with a rollback. Do not retry the stage | Tasks 6.3, 9.6 |
| 14.1 | A drill stop condition. The drill result is recorded as failed and the restore in task 9 still follows; the run ends at task 9 only under 14.3 or 14.4 | Tasks 8.3 to 8.6 |
| 14.3 | The Beta pipeline is still busy 60 minutes after a drill stop. Do not push | Task 9.1 |
| 14.4 | The Version alarm stays `ALARM` for 15 minutes. Do not push R | Task 9.2 |
| 17.2 | The Upstream report's directory has uncommitted changes. Write the finding into the Record instead, report it, and continue with task 10.5 | Task 10.4 |
| (AGENT-DEPLOY.md) | A command is refused or prompts, or a step needs a function name that has no rule. Record the exact command text and the refusal; do not rewrite the command | Any step |

The design adds these stops (design.md, Error Handling): a merge conflict (`git merge --abort` first); `git restore` leaves `template.yml` changed after a mutation; a stack event shows an access error creating the Version alarm; T2's order differs on `test` (DF3 interim reading); no datapoint for T4 or B3 within 10 minutes (the silent-alarm case); `rl_probe` or any function prints `AccessDenied` for a listed read call; or Jest processes grow.

### Shared procedures and limits

| Procedure | Design | Limits |
|-----------|--------|--------|
| Stage command, Clean load, `rl_aws_args` (`awsq`, `mask`, `check_vars` inside), `rl_probe`, `rl_stage_check` | R0 | Every AWS, `curl`, or scan command. Shapes in AGENT-DEPLOY.md |
| Pre-commit scan and commit | R1 | `rl_scan` twice per commit, once per stage file; then `rl_hash_ok && git commit -F` |
| Git for a push to `test` | R2 | `rl_sync_dev`, then plain git. Fast-forward only; never switch branches |
| Idle check | R3 | `rl_idle` polls every 60 s, at most 14 polls per tool call, 30 minutes in total (three calls) |
| Ride-along check | R4 | `rl_ride_along origin/test dev` for `test`, `rl_ride_along origin/beta test` for `beta` |
| Find and wait for the execution | R5 | `rl_exec_for_sha` (every 30 s, up to 5 minutes), then `rl_poll` (every 60 s, 14 polls per call, up to 30 minutes on `test`, 60 minutes on `beta`) |
| Build and PostDeploy lines | R6 | `rl_build_lines`; on a failure `rl_build_failure`. Copy only the listed lines, masked |
| T1 to T5 and the discover request | R7 | `rl_stack_status`, `rl_events_order`, `rl_alarm_check`, `rl_version_numbers`, `rl_metric_points`, `rl_dg_check`, `rl_deployments_since`, `rl_discover`. At most two POSTs per run |
| Beta gate | R8 | Steps 1 to 5 in order; `rl_beta_refs`, `rl_ride_along`, `rl_marker`, `rl_idle` |
| B1 to B4 | R9 | `rl_dg_check`, `rl_alarm_check`, `rl_alarm_action`, `rl_version_numbers`, `rl_deployments_since`, `rl_events_order`, `rl_metric_points`, `rl_discover` |
| D, R, and the local drill check | R10 | `rl_stage_check`, `rl_drill_local_check`; plain `git revert --no-commit` |
| Drill traffic and drill checks R1 to R6 | R11 | `rl_watch_deployment`, `rl_drill_shift`, `rl_drill_traffic` (at most 36 requests, one every 10 s), `rl_drill_alarm`, `rl_drill_stop`, `rl_drill_times`, `rl_log_streams` |
| Drill stop and restore | R12 | `rl_idle` (three calls cover the 30 minutes; repeat up to 60 minutes), `rl_alarm_wait` (15 polls) |
| Completion check | R13 | Last step; `rl_marker`, `rl_in_refs`, `rl_completion_aws` |
| Failures and the cap | R14 | 3 Corrective pushes in total |
| Record layout | R15 | |

### How to run the local checks

Each is one no-stage command (AGENT-DEPLOY.md, shape 3) calling a runbook function, with `<rb>` the runbook directory of task 1.3. The function bodies hold the commands of design.md L1 to L4.

| Step | Command after `. <rb>/runbook.sh &&` | What it covers |
|------|---------------------------------------|----------------|
| L1 | `rl_local_gate read-function TEST`, then `rl_local_gate read-function PROD` | `npm ci --include=dev` if needed, lint, the full Jest run through the binary under `timeout 300s`, and the Jest process counts before and after. Prints the `rollback-alarm-template` and `origin-secret-template` result lines, `Test Suites:`, and `Tests:` |
| L1, other packages | `rl_local_gate <package> TEST` for `auth-function`, `cleanup-function`, `doc-indexer`, `s3-vectors-provisioner`, `layers/doc-ai-common`, `layers/search-common`, `layers/tier-common`, and `tests/repo-checks` | The buildspec builds every one of them. Run these at the baseline (task 1.4) and before Push 1, not before every push |
| L2 | `rl_mutate M1` to `rl_mutate M8`, one per call | Edit, run the Guard test alone, restore, and check `clean` |
| L3 | `rl_sam_lint` | `sam validate --lint` with telemetry off |
| L4 | `rl_samtx_setup` once; then a stage command with the Test file and `rl_aws_args && rl_translate TEST`, and a separate one with the Beta file and `rl_translate PROD` | The translation checks of design.md L4 |

"Local verification" in the tasks below means L1, L2 (M1 to M8), L3, and L4 (both sets), run on the committed tree in that order, as in the Testing Strategy of design.md (Requirement 4.1). It runs before Push 1, Push 2, each Corrective push, D, and R.

### Tool-call timeouts

Set the tool's command timeout from the table in AGENT-DEPLOY.md: 960 000 ms for `rl_idle`, `rl_poll` (14 polls), `rl_alarm_wait`, and `rl_watch_deployment` (30 polls); 660 000 ms for `rl_metric_points` and `rl_drill_traffic`; 600 000 ms for `rl_local_gate`, `rl_samtx_setup`, `rl_drill_alarm`, and `rl_drill_stop`; 360 000 ms for `rl_exec_for_sha`; 300 000 ms for `rl_mutate`, `rl_sam_lint`, and `rl_translate`; the default for everything else.

## Tasks

- [x] 0. Check the pending owner decisions (DF1, DF3)
  - Look for the owner's answers to DF1 and DF3: a new row in the decision table of requirements.md, or an answer given in the session. Do not edit requirements.md or design.md
  - Answered: follow the answer in every task marked with that decision, and copy it into the Record under "Deviations" in task 1.4
  - Not answered: continue with the interim readings in "Owner decisions pending", and record "DF1: not answered, interim reading used" and "DF3: not answered, interim reading used" under "Deviations". Check again in task 4.1, before Push 1
  - _Requirements: 4.5, 10.6, 16.1_

- [x] 1. Preflight and baseline
  - [x] 1.1 Check the starting state and the permission rules
    - Confirm the branch is `dev` (`git rev-parse --abbrev-ref HEAD`), run `git fetch origin`, and record `git rev-parse --short dev origin/dev test origin/test beta origin/beta`. On 2026-12-14: `dev` and `origin/dev` `8694e06`, `test` `8f3ec51`, `beta` `7901033`. Record `git log --format='%h %s' origin/beta..origin/test` and `git log --format='%h %s' origin/test..dev`, and `git diff --name-only origin/beta origin/test`. This is the evidence for ST1 (on 2026-12-14: four commits, with `CHANGELOG.md`, `TODO.md`, and `application-infrastructure/src/static/settings.json` in the diff)
    - Save `git status --short` in working notes as the list of paths this work did not create. On 2026-12-14: `TODO.md` and the rate-limit spec's `VERIFICATION.md` modified, and this spec's `AGENT-DEPLOY.md` and `tasks.md` (new and edited). None of them is staged before task 10, and `TODO.md` and other specs' files never are
    - `git diff --cached --name-only` prints nothing; otherwise stop (Requirement 9.6)
    - Check the permission rules: read the workspace permission file that holds this repository's rules (the file under `~/.kiro/workspace-roots/` whose rules contain `rl0-0-8`) and the user file `~/.kiro/settings/permissions.yaml`. Every `match` in AGENT-DEPLOY.md's Allow and Deny blocks must be present. A missing rule: stop and report it as an Owner task, listing the missing lines
    - Check the tools, each with its own command (`node --version`, `npm --version`, `python3 --version` and `python3 -c "import venv"`, `jq --version`, `curl --version`, `sam --version`, `aws --version`): Node 24, npm, Python 3 with `venv`, `jq`, `curl`, SAM CLI, AWS CLI v2. If `RF/node_modules` is missing, `rl_local_gate` installs it in task 1.4; confirm afterward that no tracked file changed
    - Check that no Jest process from this package is running and that at least 1 GB of disk is free (`df -h /`)
    - _Requirements: 4.2, 7.8, 9.6, 18.5_
  - [x] 1.2 Re-check the cited lines
    - On the current `dev`, confirm each row of design.md "Re-check at design time" with `grep -n`: the conditions (`IsNotDevelopment`, `CreateAlarms`), `ReadLambdaFunction` and its `DeploymentPreference.Alarms`, `ReadLambdaErrorsAlarm`, `ReadLambdaErrorAlarmNotification`, `# -- ApiGateway Error Alarm --`, the `require` lines and `Config.init()` in `RF/index.js`, `RF/jest.config.js:4`, `RF/eslint.config.js`, and the documentation lines in Component 4. On 2026-12-14 the `template.yml` anchors read `IsNotDevelopment` 595, `CreateAlarms` 600, `HasReadLambdaManagedPolicies` 611, `ReadLambdaErrorsAlarm` 2318, `ReadLambdaErrorAlarmNotification` 2339, and the ApiGateway comment 2349
    - Run `git diff --stat 3e93dfe HEAD -- <the four documents of Component 4> application-infrastructure/template.yml` and read `git diff 3e93dfe HEAD` for each document passage Component 4 edits (the rate-limit spec changed the deployment README, `ARCHITECTURE.md`, and `cloudformation-parameters.md`). Record each passage whose text differs from the design's quotation, with its new line
    - If a line moved, find the edit by its text and record the new line. If a structure differs (for example a condition no longer reads `DeployEnvironment` only, or a passage the design edits was rewritten), record it and stop
    - _Requirements: 1.1, 2.1, 12.2_
  - [x] 1.3 Write the runbook outside the repository
    - No-stage: `mktemp -d /tmp/rl0-0-8.XXXXXX`, then `chmod 700 <that path>`. Note the path; it replaces `<rb>` in every later command. Write it into the Record's "Summary" at task 1.4
    - Write `<rb>/runbook.sh` with every function in AGENT-DEPLOY.md's function contract (the core and new functions), using the code of design.md R0 to R13 and L1 to L4 as the bodies, adapted to the contract's arguments and printed lines. It sets `RB_DIR` from its own location. Code only, no values. Apply the lessons table: no `--max-items` with `--output text`; timestamps accepted as `Z` or `+00:00` and compared as epoch seconds; `VERIFY_REPORT` lines skipped; JWT, API key, and IPv4 patterns masked; every argument validated before it enters a `--query` string or an `awk -v`; `rl_mutate` restores `template.yml` in every exit path. Call only the contract's names afterward
    - Write `<rb>/mask.py` and `<rb>/scan.py` (the Python of R0 `mask` and R1 `scan_staged`, which the shell functions call), `<rb>/ride-along.regex` (the `ALLOW` expression of R4, one line, no values), `<rb>/mutate.py` for M1 to M8 (L2; it edits `template.yml` in place and exits non-zero when an anchor is not found exactly once), and `<rb>/samtx/translate.py` and `<rb>/samtx/check.py` as in L4. Then run `rl_samtx_setup` (No-stage command) and record the translator and PyYAML versions
    - Self-check with fake values only: write `<rb>/selftest.py`, which sets fake `PIPELINE_ARN`, `MCP_ENDPOINT`, `AGENT_TEST_EMAIL`, and the other variables in its own environment dictionary and runs `bash -c` on the runbook (No-stage command: `python3 <rb>/selftest.py`). It proves that `mask.py` replaces each fake value and the fake account ID, and withholds a JWT, an API key, and an IPv4 address that are not in the environment; that `rl_scan` on an empty message file with nothing staged prints `scan ok`, and with a fake value in a staged test file prints `MATCH` by variable name only; that `rl_discover` refuses a fake `http://` endpoint without sending a request; and that each function with an argument rejects a malformed SHA, execution ID, deployment ID, version, time, and stage with a message and a non-zero exit. It sends no request and makes no AWS call
    - Smoke test the stage functions, one stage command per stage file: `rl_aws_args` prints at most `EMPTY: <NAME>` lines; `rl_probe` prints `ok` for every read call of Requirement 7.3 (a printed error code other than `ok` stops the run, as an Owner task for the stage profile's IAM policy); `rl_stage_check test` and `rl_stage_check beta` print the matching line for their own file. No value may appear in the output
    - _Requirements: 4.6, 8.1, 8.3, 8.4, 8.7, 8.7.1_
  - [x] 1.4 Record the baseline and start the Record
    - L1 on the current `dev` tip (before any edit): `rl_local_gate read-function TEST` and `rl_local_gate read-function PROD`. Record the lint exit code and the `Test Suites:` and `Tests:` lines of each. `origin-secret-template` passes. Then `rl_local_gate <package> TEST` for each of the other packages in AGENT-DEPLOY.md's contract and record pass or fail. Any failing test before any edit: apply the Known flake rule once, then record it and stop (Requirement 10.12)
    - L3 baseline: `rl_sam_lint`; record the output. Expected: two `W8001` warnings, for `IsNotDevelopment` (line 595) and `HasReadLambdaManagedPolicies` (line 611)
    - > **Owner decision pending (DF1)**: this baseline is the evidence for DF1. Record it under "Deviations" with the owner's answer from task 0, or "not answered, interim reading used"
    - T5 baseline on `test`, in a stage command with the Test file: `rl_aws_args && rl_dg_check`. Record the printed line (booleans, a count, rollback event names, and the deployment configuration name only)
    - Create `SPEC/VERIFICATION.md` from the R15 skeleton. Fill in Summary (cap used 0 of 3, and the runbook directory `<rb>`), "Local checks: Baseline", "Empty variables" (names from `rl_aws_args` for both files), and "Deviations" (DF1, DF3, ST1 status from task 0 and task 1.1, the command shapes of AGENT-DEPLOY.md, and DF2, DF4 to DF7 as the design's readings). No stage-file value is written
    - _Requirements: 4.2, 4.5, 8.4, 10.9, 16.1, 16.2_

- [x] 2. Template change and Guard test (commit C1, local only)
  - [x] 2.1 Add the Version alarm
    - Insert the block in Component 1 into `INFRA/template.yml` directly after `ReadLambdaErrorAlarmNotification` and before `# -- ApiGateway Error Alarm --`, with one blank line before it: the header and `>!` comments, `Type: "AWS::CloudWatch::Alarm"`, `Condition: IsNotDevelopment`, `AlarmName: !Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors'`, the `AlarmDescription`, `AWS/Lambda` `Errors` `Sum`, `Period: 60`, `EvaluationPeriods: 1`, `DatapointsToAlarm: 1`, `GreaterThanThreshold`, `Threshold: 0`, `TreatMissingData: notBreaching`, the three dimensions, `ActionsEnabled: !If [CreateAlarms, true, false]`, and `AlarmActions: !If [CreateAlarms, [!Ref ReadLambdaErrorAlarmNotification], !Ref 'AWS::NoValue']`
    - Keep the four `>!` comment blocks: `notBreaching`, `ExecutedVersion`, the N1 limit, and TEST without actions
    - Add no parameter, no condition, no condition on `StageId`, and no change to `template-configuration.json`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2.4_
  - [x] 2.2 Point the deployment preference at the Version alarm
    - In `ReadLambdaFunction`'s `DeploymentPreference`, change only the true branch of `Alarms` to `- - !Ref ReadLambdaVersionErrorsAlarm` and add the four-line `>!` comment above `Alarms:` (Component 2). The false branch stays `- - !Ref 'AWS::NoValue'`
    - Leave `Enabled`, `Type`, `Role`, `AutoPublishAlias`, the Function-wide alarm, the Notification topic, the other alarms, and `template-dashboard.yml` unchanged. The existing alarms keep no `AlarmName`
    - `git diff -- INFRA/template.yml` shows one changed line, four added comment lines, and the added alarm block. Nothing else
    - _Requirements: 2.1, 2.2, 2.3_
  - [x] 2.3 Write the Guard test
    - Create `GUARD` as in Component 3: imports from `@jest/globals`, `node:fs`, `node:path`, `node:url`, and `js-yaml`; the ESM path constants (six levels up to `application-infrastructure`); `CFN_TAGS`, `buildCfnSchema`, and `loadTemplate` copied from `origin-secret-template.test.js:74-130`, with JSDoc, and `loadTemplate` throwing with this file's name when `template.yml` is missing; `collectConditionNames`, `collectParameterReferences` (throws on an undefined condition, follows nested `Condition` with a `seen` set, collects `Ref` and `Fn::Sub` placeholders), and `getAttTarget`, each with JSDoc
    - Write A1 to A7 with the exact assertions in the Component 3.4 table, replacing every placeholder comment in the Component 3.5 skeleton. Add `>!` comments where a check protects the rollback (A2, A5, A7)
    - 2-space indentation, single quotes, semicolons. No network, no child process, no `.env` read, no test runner call. No change to `RF/package.json`, its lockfile, or any existing test
    - In a test shell: `timeout 300s npm run lint` exits 0, and the Guard test alone passes with 8 tests
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_
  - [x] 2.4 Check the alarm name by hand
    - Check `${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors` against `Prefix-ProjectId-StageId-Resource` in `AGENTS.md` section 3.2: the three parameters first, joined by hyphens; `ReadFunctionVersionErrors` in PascalCase with no acronym; under 255 characters
    - Write the result into the Record under "Alarm name check", with the note that no MCP tool was called. T3 in task 4.4 adds the name the stack creates
    - _Requirements: 1.5, 16.1_
  - [x] 2.5 Stage, scan, and commit C1 locally
    - R2 sync step: `rl_sync_dev` (as a no-stage command). It fetches, fast-forwards or merges `origin/dev` as in R2 (never rebases; on a conflict it runs `git merge --abort` and prints `STOP`). After `merge staged, scan then commit`, write the fixed message `0-0-8-version-scoped-rollback-alarms: merge origin/dev into dev` to `<rb>/msg.txt`, scan it with both files, and commit through `rl_hash_ok`
    - Empty-index check: `git diff --cached --name-only` prints nothing; otherwise stop (Requirement 9.6)
    - Stage exactly `INFRA/template.yml` and `GUARD` by path; `git diff --cached --name-only` lists only these two
    - Write the message `0-0-8-version-scoped-rollback-alarms: version-scoped rollback alarm and guard test` to `<rb>/msg.txt`. Two-pass scan (R1): `rl_scan <rb>/msg.txt` with a Clean load of the Test file, then with a Clean load of the Beta file, in separate commands. Commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`, which commits only when the staged diff's hash matches both printed hashes
    - Record the C1 SHA. Do not push
    - _Requirements: 4.4, 7.8, 8.7, 8.7.1, 8.8, 9.1, 9.5, 9.6, 9.7_

- [x] 3. Local verification for Push 1
  - [x] 3.1 L1 on the committed tree
    - Run L1 as no-stage commands: `rl_local_gate read-function TEST`, then `rl_local_gate read-function PROD`. Pass for each: lint exit 0; Jest no failure; a `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs` line; `origin-secret-template` passes (M3); suite and test counts equal the task 1.4 baseline plus one suite and 8 tests
    - Confirm `git status --porcelain --untracked-files=no -- application-infrastructure` shows no tracked change and no Jest process from this run is left
    - Record the counts as the Build baseline for Push 1
    - _Requirements: 3.9, 3.10, 4.2, 4.4_
  - [x] 3.2 L2 mutations M1 to M8
    - Confirm `git status --porcelain -- INFRA/template.yml` is empty before the first mutation; otherwise stop
    - Run `rl_mutate M1` to `rl_mutate M8`, one per no-stage command. Each call applies the mutation, prints `git diff --numstat`, runs the Guard test alone, restores `template.yml`, and prints `clean` when `git status --porcelain -- INFRA/template.yml` is empty
    - Expected failing assertions: M1 A2; M2 A2; M3 A3; M4 A4 TEST; M5 A4 PROD; M6 A5; M7 A5; M8 A4 TEST and A7. A mutation that fails nothing, or a mutation script that exits non-zero: fix the anchor or the test, never count an unmutated run
    - If a call does not print `clean`, stop. Never stage a mutated file. If the tool call is cut off before `rl_mutate` prints `restored`, run `git status --porcelain -- application-infrastructure/template.yml` and `git restore -- application-infrastructure/template.yml` before anything else
    - After M8, run `rl_local_gate read-function TEST` again; it passes
    - Record each mutation, its failing assertion names, and "restored" in the Record under "Mutations"
    - _Requirements: 4.3, 4.4_
  - [x] 3.3 L3 `sam validate --lint`
    - Run `rl_sam_lint` as a no-stage command (telemetry off, no stage file, no AWS call). Record the output
    - Pass: the `IsNotDevelopment` `W8001` warning is gone and the only finding left is `W8001` for `HasReadLambdaManagedPolicies`. Any other finding caused by this change: fix it and repeat from task 3.1. A finding not caused by this change: record and stop
    - > **Owner decision pending (DF1)**: if the owner answered that L3 must pass with no finding, stop here and report, because removing `HasReadLambdaManagedPolicies` is outside Requirement 18.1 unless the owner allows it. If the owner allowed the removal, it is a separate change the owner must add to the requirements first; stop and report. If the owner has not answered, use the interim reading above and continue
    - _Requirements: 4.5_
  - [x] 3.4 L4 SAM translation, TEST and PROD
    - TEST set: one stage command with a Clean load of the Test file only, ending `rl_aws_args && rl_translate TEST`. PROD set: a separate stage command with a Clean load of the Beta file only, ending `rl_aws_args && rl_translate PROD`. `STAGE_ID` reaches the translator through the environment, never the command line. The function writes the translation to a `mktemp` file outside the repository, prints only the masked check lines, and deletes the file
    - Pass: every line of the L4 check table for its set. TEST: alarm exists, `ActionsEnabled` `False`, `AlarmActions` absent, `ExecutedVersion` a `Fn::GetAtt` on an `AWS::Lambda::Version`, `AlarmConfiguration` `{}` or absent with no `Alarms` (DF2), Function-wide alarm absent, no cycle. PROD: `ActionsEnabled` `True`, `AlarmActions` the topic, `AlarmConfiguration` lists exactly the Version alarm, Function-wide alarm present outside it, no cycle
    - A cycle or a wrong branch: fix the template change and repeat from task 3.1. Never push a template that fails L4
    - Record only the check lines and the translator version under "SAM translation"
    - _Requirements: 4.6, 4.7, 8.1_
  - [x] 3.5 Record the local results for Push 1
    - Add a row to "Before each push": Push 1, C1 SHA, lint, Jest suites and tests, Guard test `PASS`, L3 result with the DF1 reading, translation TEST and PROD
    - _Requirements: 4.1, 16.1_

- [x] 4. Push 1 and the `test` loop
  - [x] 4.1 Pre-push checks and Push 1
    - Re-check task 0. If the owner has answered DF1 differently from the interim reading, apply the answer to task 3.3 before pushing
    - Empty-index check: `git diff --cached --name-only` prints nothing; otherwise stop. C1 was staged by explicit paths and passed the two-pass scan in task 2.5; if anything was committed since, it went through the same scan
    - In a stage command with a Clean load of the Test file: `rl_aws_args && rl_idle` (R3). It prints `idle` when the newest execution is not `InProgress` or `Stopping`; otherwise it polls every 60 s for up to 14 polls per call. Repeat for at most three calls (30 minutes), then stop
    - `git fetch origin`. If `origin/dev` moved since task 2.5, run `rl_sync_dev` (the R2 sync step), then repeat task 3 (local verification) on the new tree before continuing
    - Ride-along check (R4): `rl_ride_along origin/test dev` prints `ride-along ok` and `commit prefixes ok`; otherwise stop
    - `git push origin dev`; `git merge-base --is-ancestor origin/test dev` (otherwise stop); `git push origin dev:test`; `git fetch origin test:test`. Record the pushed SHA (`git rev-parse origin/test`) and the push time (UTC). A rejection stops the run. If the sandbox refuses `git push`, write the exact commands into the Record and stop; resume at task 4.2 after the owner pushes
    - _Requirements: 7.1, 7.2, 9.1, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2_
  - [x] 4.2 Wait for the execution
    - In a stage shell with a Clean load of the Test file: `rl_exec_for_sha <pushed SHA>` (it polls every 30 s for up to 5 minutes), then `rl_exec_start <exec-id>` and `rl_poll <exec-id> 14` every 60 s (14 polls per tool call, at most three calls) until `Succeeded`, `Failed`, `Stopped`, or `Superseded`, for up to 30 minutes
    - `Superseded`: record the replacing revision and stop. Not found or not finished in time: record the last status and stop
    - Record the execution ID, start and end times, and the `list-action-executions` table (stage, action, status, times)
    - _Requirements: 10.3_
  - [x] 4.3 Read the Build and PostDeploy lines
    - `rl_build_lines <exec-id> Build` and `rl_build_lines <exec-id> PostDeploy` (R6), in stage commands with a Clean load of the Test file. On a failed Build, `rl_build_failure <exec-id> Build`. Copy into the Record, masked: the build UUID only; the Read function package's `Processing function:` line, lint line, `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs` line (DF6), and `Test Suites:` and `Tests:` lines; the PostDeploy `Core:` and `Outcome:` lines
    - Pass: the Build counts equal the task 3.1 baseline with 0 failed; `[05-verify-deployment] INFO: Outcome: passed`
    - _Requirements: 3.9, 8.2, 10.4, 10.10_
  - [x] 4.4 T1 to T5 and the discover request
    - All in stage commands with a Clean load of the Test file, each ending in `rl_aws_args && …`. `RUN_START` is the time `rl_exec_start <exec-id>` printed in task 4.2
    - T1 `rl_stack_status`: `UPDATE_COMPLETE`
    - T2 `rl_events_order <RUN_START> exists`: `alarm created: yes` and `exists ok` (Requirement 10.6 asks only for `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` on Push 1; the line `alarm CREATE_COMPLETE before alias update starts` is informational on `test`, see DF3)
    - T3 `rl_alarm_check` and `rl_version_numbers`: one alarm with the built name; dimension names `ExecutedVersion,FunctionName,Resource`; `function: match`; `resource: match`; `ExecutedVersion` equals the single version number; `Period` 60; `Threshold` 0.0; `ActionsEnabled` `False`; action count 0; state `OK` or `INSUFFICIENT_DATA`. Add the created name, as an expression, to "Alarm name check"
    - T4 `rl_metric_points Invocations <version> <RUN_START> 10` (polls every 60 s for up to 10 minutes after PostDeploy ends) and `rl_metric_points Errors <version> <RUN_START> 1` on the T3 version: at least one datapoint, `Invocations` Sum greater than 0, every `Errors` Sum 0. No datapoint in 10 minutes: stop (silent-alarm case)
    - T5 `rl_dg_check` and `rl_deployments_since <RUN_START>`: alarm configuration disabled or absent with 0 alarms; auto rollback identical to the task 1.4 baseline; exactly one deployment, `Succeeded`, `CodeDeployDefault.LambdaAllAtOnce`
    - Discover: `rl_discover test push1`: `http=200 curl_exit=0`. If the command guard blocks it, record that and rely on PostDeploy and T4; do not retry another way
    - Write T1 to T5, the PostDeploy lines, and the status code into the Record under "Test stage: Push 1". No stage-file value is written
    - _Requirements: 1.5, 7.5, 8.2, 8.3, 8.6, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 4.5 On failure
    - Classify with R14. Caused by this change (Guard test, lint, template validation, a stack event on the Version alarm): fix on `dev`, commit as in task 2.5, repeat task 3, and push again with tasks 4.1 to 4.4. This is a Corrective push; update "Corrective pushes used" in the Record
    - An access error creating the Version alarm: no in-scope fix (no IAM or pipeline edit); record and stop. A failure in code this spec does not touch: record and stop
    - After 3 Corrective pushes: stop and report the execution IDs, the masked lines, and what was tried
    - _Requirements: 10.11, 10.12_

- [x] 5. Documentation edits and Push 2
  - [x] 5.1 Edit the deployment runbook
    - `docs/admin-ops/deployment/README.md`, as in Component 4.1: the rollback bullet (line 84); the `> **Note**:` on stale `ALARM` after "Recovering after a rolled-back deploy" (N3), with one `bash` example using `<alarm-name>` and `--region us-east-1`; "Testing the rollback" with `--logical-resource-id ReadLambdaVersionErrorsAlarm`, the alarm name pattern, and the sentence that forcing `ReadLambdaErrorsAlarm` no longer stops a deploy
    - Keep the heading text "Testing the rollback", so `gradual-deployment.md`'s link still resolves. Do not add the drill timings paragraph yet (DF4; task 10.1)
    - _Requirements: 5.1, 5.5_
  - [x] 5.2 Edit the developer guide
    - `docs/developer/gradual-deployment.md`, as in Component 4.2: the overview (line 5), the rollback paragraph (line 53), the new paragraph after it on what rolls back and what does not (N1: HTTP 500 and `-32603` do not; crashes, timeouts, out-of-memory, and init or import failures do), and the operator test (line 61)
    - Do not change "The guard test" section or line 28
    - _Requirements: 5.2, 5.5_
  - [x] 5.3 Edit `ARCHITECTURE.md`
    - As in Component 4.3: the `test` row of the Environment Strategy (line 951, DF5); the conditional resources list and the sentence after it (line 959); the alarm table with the new first row and the sentence under it (lines 965 to 972); the inventory row (line 1081); Scenario 1 (lines 1094, 1107); Scenario 2 (lines 1146, 1150); the free tier (lines 1163, 1164); the cost summary (lines 1171, 1172); the breakdown (line 1181). Prices stay at $0.10 per standard alarm per month
    - Check the arithmetic: Scenario 2 total `~$15.16 / month`, free-tier savings `−$8.03`, with free tier `~$7.13` and `~$85.56`, without `~$15.16` and `~$181.92`
    - _Requirements: 5.3, 5.5_
  - [x] 5.4 Edit the parameter reference
    - `docs/admin-ops/deployment/cloudformation-parameters.md`: the `test` row's Alarms cell (line 87) becomes `1, without actions (version alarm)`. Keep the header and the other rows. Add no parameter row
    - _Requirements: 5.4, 5.7_
  - [x] 5.5 Review, stage, scan, and commit C2 locally
    - Review the four files against the Markdown standard: a language on every code fence, no skipped heading level, relative links resolve (check each changed link's target exists). No stage-file value, no account ID, only the pages' existing placeholders
    - `rl_sync_dev` (R2 sync step); empty-index check (otherwise stop); stage exactly the four documents by path; `git diff --cached --name-only` lists only them
    - Message `0-0-8-version-scoped-rollback-alarms: document the version alarm that gates the shift`; two-pass scan (R1) with each stage file in its own command; commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`. Record the C2 SHA. Do not push
    - _Requirements: 5.5, 5.7, 7.8, 8.7, 8.7.1, 8.8, 9.1, 9.5, 9.6, 9.7_
  - [x] 5.6 Local verification for Push 2
    - Repeat task 3 (L1, L2 with M1 to M8, L3, L4) on the committed tree. The Build baseline stays as in task 3.1 unless `dev` moved
    - > **Owner decision pending (DF1)**: L3 is read as in task 3.3
    - Add the Push 2 row to "Before each push"
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_
  - [x] 5.7 Pre-push checks and Push 2
    - As task 4.1: empty-index check; idle check with a Clean load of the Test file; `git fetch origin` and, if `origin/dev` moved, the sync and task 5.6 again; ride-along check (R4) `ok`; `git push origin dev`; ancestor check; `git push origin dev:test`; `git fetch origin test:test`. Same stop rules and sandbox fallback (resume at task 5.8)
    - _Requirements: 9.1, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2_
  - [x] 5.8 Wait, read the logs, and check T1 to T5
    - Tasks 4.2 to 4.4 for this push, with T2 in its update form: `rl_events_order <RUN_START> update` shows the new `ReadLambdaFunctionVersion… CREATE_COMPLETE` before `ReadLambdaVersionErrorsAlarm UPDATE_COMPLETE` before `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` and prints `order ok` or `order differs`
    - > **Owner decision pending (DF3)**: if T2 prints `order differs`, record the event lines (logical IDs, statuses, times) under "Test stage: Push 2" and "Deviations". If the owner allowed B3 to stand as the ordering proof, continue with T3 to T5 and task 6, and keep the difference as a deviation. If the owner has not answered, stop and report: no in-scope fix exists, and this is not a Corrective push
    - T3 now shows `ExecutedVersion` equal to the new version number (N+1). Failures as in task 4.5
    - Write the results into the Record under "Test stage: Push 2"
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12_

- [x] 6. Promotion of Push 2 to `beta`
  - [x] 6.1 Beta gate
    - R8 steps 1 to 5, in order, each a stop on failure: (1) the Record shows the `test` run for the exact commit `test` points at is `Succeeded` with T1 to T5, PostDeploy, and the discover request passed; (2) after `git fetch origin`, `rl_beta_refs` prints `test ref: match` and no `STOP` (`origin/beta` is an ancestor of `test`); (3) `rl_ride_along origin/beta test` prints `ride-along ok` and `commit prefixes ok` (ST1 predicts a `STOP` here until `beta` has the earlier `test` commits); (4) `rl_marker test` prints `marker: none`; (5) in a stage command with a Clean load of the Beta file, `rl_idle` shows the Beta pipeline idle (R3). The Version alarm does not exist on `beta` yet, so its `OK` check does not apply
    - Empty-index check: `git diff --cached --name-only` prints nothing. No commit is made for the Promotion, so no staging or scan is needed; record that
    - _Requirements: 11.1, 9.6_
  - [x] 6.2 Promote and wait
    - `git push origin test:beta` (never `--force`) and `git fetch origin beta:beta`. A rejection stops the run; sandbox fallback as in task 4.1 (resume at this task's wait)
    - In stage commands with a Clean load of the Beta file: `rl_exec_for_sha`, `rl_exec_start`, then `rl_poll <exec-id> 14` repeated with a 60 minute cap (the linear shift takes about 27 minutes), and `rl_actions <exec-id>`. Record the execution ID, times, and action table. `rl_build_lines`: the Build lines equal the baseline with 0 failed, and PostDeploy `Outcome: passed`
    - _Requirements: 7.1, 9.8, 9.9, 10.3, 10.4, 11.2_
  - [x] 6.3 B1 to B4
    - All in stage commands with a Clean load of the Beta file (R9)
    - B1 `rl_dg_check`: `True False 1 True DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST <gradual config>` and `listed alarm: Version alarm`
    - B2 `rl_alarm_check`, `rl_version_numbers`, and `rl_alarm_action` (the topic comparison and the Function-wide alarm state): one alarm; three dimension names; `function: match`; `resource: match`; `ExecutedVersion` equals the new version; `Period` 60; `Threshold` 0.0; `ActionsEnabled` `True`; action count 1; `alarm action: match`; state `OK`. Record the Function-wide alarm's state
    - B3 `rl_deployments_since <RUN_START>`, `rl_events_order <RUN_START> create`, and `rl_metric_points Invocations <version> <RUN_START> 10` then `rl_metric_points Errors <version> <RUN_START> 1`: one deployment `Succeeded` with the stage's gradual configuration, no error code, no rollback ID; `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` before `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS`; `Invocations` greater than 0 and `Errors` 0 on the exact dimension set. No datapoint in 10 minutes: stop
    - B4: the PostDeploy `Outcome: passed` line from task 6.2, and `rl_discover beta promotion`: `http=200`
    - Record the Version alarm's `ExecutedVersion` as `PREVIOUS` for the drill, in the Record at once. Write B1 to B4 into the Record under "Beta stage: Promotion of Push 2"
    - _Requirements: 7.5, 8.3, 8.6, 11.3, 11.4, 11.5, 11.6, 13.9_
  - [x] 6.4 On failure
    - Caused by this change: fix on `dev`, commit as in task 2.5, repeat task 3, push through `test` (tasks 4.1 to 4.4, T2 update form) and promote again (tasks 6.1 to 6.3). Each push to `test` or `beta` for the fix is a Corrective push within the shared cap of 3
    - The run ends `Failed` with a rollback: record and report; do not retry the stage (Requirement 11.8). A failure in code this spec does not touch: record and stop
    - _Requirements: 11.7, 11.8, 10.11, 10.12_

- [x] 7. Drill commit D through `test`
  - [x] 7.1 Preconditions and the stage ID check
    - Preconditions (R10): B1 to B4 passed for the current `beta` head (task 6.3); in a stage command with a Clean load of the Beta file, `rl_alarm_check` shows `OK`, `rl_idle` shows the Beta pipeline idle, and `rl_stage_check beta` prints `requests this UTC hour on beta: 1` or less (only B4's); in a stage command with a Clean load of the Test file, `rl_idle` shows the Test pipeline idle; `git diff --cached --name-only` is empty. If the hour already holds other `beta` requests, wait for the next hour
    - Stage ID check, nothing printed but the result: `rl_stage_check beta` with a Clean load of the Beta file prints `beta stage id: match`; `rl_stage_check test` with a Clean load of the Test file prints `test stage id: not beta`. Anything else (a `STOP` line or a non-zero exit): stop
    - _Requirements: 12.1, 12.3_
  - [x] 7.2 Write D, check it locally, and commit it
    - Insert the exact block from Requirement 12.2 into `RF/index.js` after `const IngressGuard = require('./utils/ingress-guard');` and before the cold-start timer comment, with one blank line on each side, so it sits before `Config.init()`. Change nothing else
    - Local drill check (R10): `rl_drill_local_check` as a no-stage command (scrubbed environment, layer paths from `jest.setup.js`): the made-up `example-app-beta-ReadFunction` exits non-zero with `drill-error=1`; `example-app-test-ReadFunction` and `example-app-prod-ReadFunction` show `drill-error=0`
    - `rl_sync_dev` (R2 sync step); empty-index check (otherwise stop); stage only `RF/index.js`; `git diff --cached --name-only` lists only it
    - Message `0-0-8-version-scoped-rollback-alarms: rollback drill, init failure on beta only (reverted next)`; two-pass scan (R1), each stage file in its own command; commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`. Record D's full SHA. Do not push
    - _Requirements: 12.2, 12.3, 12.4, 7.8, 8.7, 8.7.1, 8.8, 9.6, 9.7_
  - [x] 7.3 Local verification for D
    - Repeat task 3 (L1, L2 with M1 to M8, L3, L4) on the committed tree. L1 counts equal the Build baseline: D adds no test and lint passes (N7)
    - > **Owner decision pending (DF1)**: L3 is read as in task 3.3
    - Add the D row to "Before each push"
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 12.4_
  - [x] 7.4 Pre-push checks and push D to `test`
    - As task 4.1: empty-index check; idle check with a Clean load of the Test file; `git fetch origin` and, if `origin/dev` moved, the sync and task 7.3 again; ride-along check (R4) `ok` (`RF/index.js` is on the allowlist); `git push origin dev`; ancestor check; `git push origin dev:test`; `git fetch origin test:test`. Same stop rules and sandbox fallback (resume at task 7.5)
    - _Requirements: 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2, 12.5_
  - [x] 7.5 Wait, read the logs, and check T1 to T5 for D
    - Tasks 4.2 to 4.4 for this push, T2 in its update form. The gate in D is inert on `test`, so T1 to T5, PostDeploy, and the discover request must pass
    - > **Owner decision pending (DF3)**: T2 `order differs` is handled as in task 5.8
    - Failures as in task 4.5. Write the results into the Record under "Test stage: D on test"
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 12.5_

- [x] 8. Revert R on `dev`, D to `beta`, and the drill
  - [x] 8.1 Create R and push it to `dev` only
    - Empty-index check: `git diff --cached --name-only` prints nothing; otherwise stop
    - `git revert --no-commit <D_SHA>` (the 40-hex SHA recorded in task 7.2). `git diff --cached --name-only` must list exactly `RF/index.js`; otherwise `git revert --abort` and stop. `git diff --cached --stat` shows only the removed block
    - Message `0-0-8-version-scoped-rollback-alarms: revert rollback drill`; two-pass scan (R1), each stage file in its own command; commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`. Record R's full SHA
    - Pre-push checks for a `dev`-only push: the idle check does not apply (`dev` has no pipeline); `git fetch origin`, and `git log --format='%s' origin/dev..dev` lists only subjects starting with the spec prefix (otherwise stop). Then `git push origin dev` only. Sandbox fallback as in task 4.1
    - R must be on `origin/dev` before task 8.2 starts
    - _Requirements: 12.5, 7.8, 8.7, 8.7.1, 8.8, 9.6, 9.8, 9.9_
  - [x] 8.2 Promote D to `beta`
    - R8 steps 1, 2, 3, and 5: the Record shows D's `test` run passed; `rl_beta_refs` prints `test ref: match` and no `STOP`; `rl_ride_along origin/beta test` prints `ride-along ok`; with a Clean load of the Beta file, `rl_idle` shows the Beta pipeline idle and `rl_alarm_check` the Version alarm `OK`. Step 4 is the planned exception: the marker is expected in `test`; record the `rl_marker test` result as "marker present (planned, D)"
    - Empty-index check. No commit is made for the Promotion
    - `git push origin test:beta`; `git fetch origin beta:beta`. `test` still points at D. Same stop rules and sandbox fallback (resume at task 8.3)
    - _Requirements: 11.1, 12.6, 9.8, 9.9_
  - [x] 8.3 Watch for the shift
    - In stage commands with a Clean load of the Beta file (R11): `rl_watch_deployment 30`, which polls `list-deployments --include-only-statuses InProgress` every 30 s for up to 15 minutes; repeat once for 30 minutes in total. Record the deployment ID as `DRILL_DEP` and the time as `DRILL_START`
    - Then `rl_drill_shift <PREVIOUS>`, which prints the `CANDIDATE` (highest `rl_version_numbers` entry) and the alarm's `ExecutedVersion`. Pass: `CANDIDATE` greater than `PREVIOUS` and `alarm on candidate: match`
    - No deployment in 30 minutes, or `STOP: alarm not on candidate`: go to task 8.6
    - _Requirements: 13.1, 13.9, 14.1_
  - [x] 8.4 Drill traffic
    - In one stage command with a Clean load of the Beta file, starting as soon as `DRILL_DEP` is `InProgress`: `rl_aws_args && rl_drill_traffic` (tool timeout 660 000 ms). It runs the R11 loop of `rl_discover beta drill`, one every 10 s, at most 36, stopping at the first 5xx. `rl_discover` refuses a non-HTTPS `MCP_ENDPOINT` before any request and uses `--proto '=https' --proto-redir '=https'`
    - Record only times and status codes from `<rb>/requests.log`, and the first 5xx time as `first5xx`
    - No 5xx after 36 requests, a refused endpoint, or the command guard blocking the requests: send nothing more and go to task 8.6
    - _Requirements: 7.5, 7.6, 8.6, 13.2, 13.2.1, 14.1_
  - [x] 8.5 Drill checks R1 to R6
    - All read-only, in stage commands with a Clean load of the Beta file (R11)
    - Drill check R1: `rl_drill_alarm <DRILL_START> <first5xx>` (polls `describe-alarm-history` every 30 s, up to 5 minutes) prints the `ALARM` time after `first5xx` and the number of `ConfigurationUpdate` items between `DRILL_START` and that `ALARM`, which must be 0. Record it as `T_ALARM`
    - Drill check R2: `rl_drill_stop <DRILL_DEP>` (polls every 15 s, up to 2 minutes after `ALARM`): `Stopped` or `Failed`, `ALARM_ACTIVE`, and a rollback deployment ID whose status is `Succeeded`. Record its `completeTime` as `T_STOP`
    - Drill check R3: `rl_stack_status` `UPDATE_ROLLBACK_COMPLETE`; `rl_version_numbers` one version equal to `PREVIOUS`; `rl_alarm_check` `ExecutedVersion` equal to `PREVIOUS`
    - Drill check R4: `rl_metric_points Errors <CANDIDATE> <DRILL_START> 1` Sum greater than 0; `rl_metric_points Errors <PREVIOUS> <DRILL_START> 1` 0 or no datapoint
    - Drill check R5: `rl_drill_times <first5xx> <T_ALARM> <T_STOP>` prints the seconds from `first5xx` to `ALARM`, from `ALARM` to `DRILL_DEP`'s `completeTime`, and from that to the stack's `UPDATE_ROLLBACK_COMPLETE`
    - Drill check R6: `rl_discover beta drill-after` `http=200`; `rl_actions <drill-exec-id>`: the Deploy action `Failed` (expected, recorded); `rl_log_streams`: the newest Read function log stream names carry `[PREVIOUS]`
    - Any of: no `ALARM` within 5 minutes, not stopped within 2 minutes after `ALARM`, `DRILL_DEP` reaches `Succeeded`, or drill check R6 fails: go to task 8.6
    - Write the drill section of the Record: preconditions, D and R SHAs, `DRILL_DEP`, `CANDIDATE`, `PREVIOUS`, the alarm-on-candidate result, the request table, drill checks R1 to R6, and the R5 times. No account, function, stack, or other built identifier
    - _Requirements: 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 14.1, 16.1_
  - [x] 8.6 Drill stop procedure (only on a stop condition; not needed, no stop condition occurred)
    - Send no more requests and make no AWS write. Record `DRILL_DEP`, the Version alarm's state, both alarm-history queries from drill check R1, every status code from `<rb>/requests.log`, and the reason. Record the drill result as failed
    - Continue with task 9. The run ends at task 9.1 or 9.2 only under their stop conditions; the final report names this drill stop
    - _Requirements: 14.1, 14.2, 16.5_

- [x] 9. Restore `beta`: R through `test` and `beta`
  - [x] 9.1 Wait for the Beta pipeline to be idle
    - In stage commands with a Clean load of the Beta file: `rl_idle` (up to 14 polls of 60 s per call; repeat up to 60 minutes) until the newest execution is not `InProgress` or `Stopping`. After a successful drill this passes at once
    - Still busy after 60 minutes: stop and report without pushing; the owner decides (Owner task: an AWS write of the owner's choice)
    - _Requirements: 14.3, 7.7_
  - [x] 9.2 Wait for the Version alarm to be `OK`
    - In a stage command with a Clean load of the Beta file: `rl_alarm_wait 15` (every 60 s, up to 15 minutes) until the state is `OK` (N3)
    - Still `ALARM` after 15 minutes: stop and report without pushing R; `set-alarm-state` is not allowed for the agent
    - _Requirements: 14.4, 7.4_
  - [x] 9.3 Local verification for R
    - R is the committed tip of `dev` (task 8.1). Repeat task 3 (L1, L2 with M1 to M8, L3, L4) on it. L1 counts equal the Build baseline, and `git diff <D_SHA>~1 <R_SHA> -- RF/index.js` prints nothing (no net change)
    - > **Owner decision pending (DF1)**: L3 is read as in task 3.3
    - Add the R row to "Before each push"
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 18.1_
  - [x] 9.4 Push R to `test` and check it
    - Pre-push checks: empty-index check; R is already committed with the two-pass scan (task 8.1); idle check with a Clean load of the Test file; `git fetch origin` and, if `origin/dev` moved, the sync and task 9.3 again; ride-along check (R4) `ok`; `git merge-base --is-ancestor origin/test dev`; `git push origin dev:test`; `git fetch origin test:test`. Same stop rules and sandbox fallback
    - Tasks 4.2 to 4.4 for this push, T2 in its update form
    - > **Owner decision pending (DF3)**: T2 `order differs` is handled as in task 5.8
    - Failures as in task 4.5. Write the results into the Record under "Test stage: R on test"
    - _Requirements: 14.5, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12_
  - [x] 9.5 Full beta gate and promote R
    - R8 steps 1 to 5, including step 4: `rl_marker test` must print `marker: none`. Step 5 with a Clean load of the Beta file: `rl_idle` shows the Beta pipeline idle and `rl_alarm_check` shows the Version alarm `OK`
    - Empty-index check. No commit is made for the Promotion
    - `git push origin test:beta`; `git fetch origin beta:beta`. This push starts the new Beta pipeline execution that restores `beta`; never `start-pipeline-execution`. Same stop rules and sandbox fallback
    - `rl_exec_for_sha`, `rl_exec_start`, `rl_poll` (60 minute cap), `rl_actions`, and `rl_build_lines`, in stage commands with a Clean load of the Beta file
    - _Requirements: 11.1, 11.2, 14.5, 7.7, 9.8, 9.9_
  - [x] 9.6 B1 to B4 on R's `beta` run
    - Task 6.3's checks, with B3 expecting `ReadLambdaVersionErrorsAlarm UPDATE_COMPLETE` before `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS`
    - Record the Function-wide alarm's state and its `StateUpdate` history since `DRILL_START` (it may have gone to `ALARM` from the drill and cannot block R)
    - Failures as in task 6.4. Write the "Restore" section of the Record
    - _Requirements: 14.6, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8_

- [x] 10. Final task: record, changelog, and upstream finding, pushed to `dev` only
  - [x] 10.1 Add the drill timings to the runbook (DF4)
    - At the end of "Testing the rollback" in `docs/admin-ops/deployment/README.md`, add the "Testing with a real failure" paragraph from Component 4.1: the date of the drill on `beta`, whether the Version alarm stopped and rolled back the deploy, and the three R5 times in seconds as observed values. No account, function, deployment, or stack identifier
    - If the drill stopped before drill check R5, write the paragraph without times, saying the drill did not complete, or leave the page unchanged and record why under "Deviations"
    - Review it against the Markdown standard
    - _Requirements: 5.1, 5.5_
  - [x] 10.2 Documentation check without edits
    - `grep -n -i -E "alarm|rollback|roll back|codedeploy|gradual" DEPLOYMENT.md` and the same over `docs/end-user`. Read each hit. Expected hits: `DEPLOYMENT.md:94`, `docs/end-user/use-cases/README.md:360`, `docs/end-user/tools/README.md:201`
    - Record under "Documentation check" that none describes the Read function's alarm, its deployment group, or how to test a rollback. A hit that does: record it as a deviation and report it; do not edit
    - _Requirements: 5.6, 5.7_
  - [x] 10.3 Changelog entry
    - Repeat the version lookup now (Component 5): the first `## v` heading is `## v0.0.8 (unreleased)` and the `(unreleased)` count is `1`. Otherwise leave `CHANGELOG.md` unchanged, record why under "Changelog version lookup", and report it
    - Append the entry from Component 5 at the end of the existing `### Changed` list under `## v0.0.8 (unreleased)`. Do not touch the `- TODO` placeholder, intro text, dated sections, or other entries
    - Check against the convention: bold title ``` `template.yml`: rollback alarm watches the version being shifted ```, separator ` - `, the spec link last and pointing to this existing directory, no issue link
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_
  - [x] 10.4 Starter check and Upstream finding S2
    - Starter check (Component 6) in a test shell: shallow HTTPS clone into a `mktemp -d` directory outside the repository, record the commit and date, run the two `grep` commands, delete the directory. No MCP tool, no credentials. If the clone fails, the finding says the starter was not re-checked and leaves out the N1 point
    - Precondition: `git status --porcelain -- .kiro/specs/0-0-8-upstream-alias-integration-report/` prints nothing. If it prints anything, write the finding text into the Record under "Upstream finding", report it, skip the rest of this sub-task, and continue with task 10.5 (Requirement 17.2)
    - Add `## Finding 5: the starter's rollback alarm watches the whole function` to `UPSTREAM` after Finding 4 and before "Expected outcome", with the six outline points in Component 6. Points 1 and 4 only as far as the starter check showed them. Point 3 uses the drill result as times and statuses only. Do not change the report's summary or "To do" lists
    - `rl_sync_dev` (R2 sync step); empty-index check (otherwise stop); stage only `UPSTREAM` by path; message `0-0-8-version-scoped-rollback-alarms: upstream finding on the starter's rollback alarm`; two-pass scan (R1); commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`
    - Pre-push checks for a `dev`-only push as in task 8.1; `git push origin dev` only
    - _Requirements: 17.1, 17.2, 17.3, 18.1, 18.5_
  - [x] 10.5 Finish the Record
    - Complete every R15 section: Summary (per stage, drill result, Corrective pushes used n of 3); "Local checks" for every push; each push's section; "Documentation check"; "Changelog version lookup"; "Upstream finding" (committed, with its SHA, or the text with the reason)
    - "Draft issue: S1 PreTraffic smoke-test hook": the title, Problem, Proposal, Option S3, Dependencies (`DeployRole`; the ingress guard at `RF/index.js:138-148`), and Acceptance from Component 6. Do not file it
    - "Deviations": DF1 and DF3 with the owner's answers or "not answered, interim reading used"; DF2, DF4 to DF7; every other difference from requirements.md with its reason
    - "Owner tasks" as unchecked boxes, exactly as in R15, with the suggested `TODO.md` wording. "Outside this spec": the Prod stage's deployment group moves to the Version alarm at the release merge to `main`
    - "Completion check" stays empty until task 11
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 17.4_
  - [x] 10.6 Commit and push to `dev` only
    - `rl_sync_dev` (R2 sync step); empty-index check (otherwise stop)
    - Stage by path: `docs/admin-ops/deployment/README.md` (if task 10.1 changed it), `CHANGELOG.md` (if task 10.3 changed it), and `SPEC/AGENT-DEPLOY.md`, `SPEC/tasks.md`, and `SPEC/VERIFICATION.md`, plus `SPEC/ISSUE.md`, `SPEC/PLAN.md`, `SPEC/requirements.md`, and `SPEC/design.md` if `git status` shows them changed. `git diff --cached --name-only` lists nothing else
    - Message `0-0-8-version-scoped-rollback-alarms: verification record, CHANGELOG entry, drill timings, and spec documents`; two-pass scan (R1), each stage file in its own command. The scan reports matches by variable name only; on a `MATCH`, replace the value in the named file and scan again. Commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`
    - Pre-push checks for a `dev`-only push as in task 8.1; `git push origin dev` only. Do not push `test` or `beta`
    - _Requirements: 9.4, 6.1, 7.8, 8.2, 8.7, 8.7.1, 8.8, 16.2_

- [ ] 11. Completion check
  - [ ] 11.1 Run R13
    - Git part, as no-stage commands after `git fetch origin`: `rl_marker origin/dev origin/test origin/beta` prints `marker: none` for each ref; `rl_in_refs <R_SHA> origin/beta origin/test origin/dev` prints `R in origin/beta`, `R in origin/test`, and `R in origin/dev`
    - AWS part, in a stage command with a Clean load of the Beta file: `rl_aws_args && rl_completion_aws` prints `newest execution on beta tip: Succeeded`, `UPDATE_COMPLETE`, and `alarm on deployed version: match`
    - Any `FAIL` line: record it, report it, and do not report the spec complete
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5_
  - [ ] 11.2 Record the result and push it to `dev` only
    - Write the R13 lines into the Record under "Completion check" and update the Summary
    - Empty-index check; stage only `SPEC/VERIFICATION.md`; message `0-0-8-version-scoped-rollback-alarms: record the completion check`; two-pass scan (R1); commit with `rl_hash_ok <test hash> <beta hash> && git commit -F <rb>/msg.txt`; pre-push checks for a `dev`-only push as in task 8.1; `git push origin dev` only
    - Repeat the git part of task 11.1 for `origin/dev` (marker and R ancestry). This commit reaches no stage, so the AWS part stands
    - _Requirements: 15.1, 15.5, 9.4, 8.7_
  - [ ] 11.3 Clean up and report
    - Delete the runbook directory `<rb>` (it holds the runbook, `msg.txt`, `requests.log`, the ride-along regex, the mutation script, and the `samtx` translator environment) and every other `mktemp` file or directory this work created, such as the starter clone. Copy the final request log counts into the Record first
    - Confirm `git status --short` shows only the paths saved in task 1.1, minus this spec's committed documents, and no Jest process from this package is running
    - Report: commit SHAs (C1, C2, D, R, S2, final, completion), each pipeline execution and its result, the drill result and the R5 times, the completion check result, Corrective pushes used, the DF1 and DF3 status, deviations, and the Owner tasks waiting in the Record
    - _Requirements: 15.5, 16.1, 16.5_

## Owner-only tasks (agents do not execute these)

> **Important**: These tasks need the owner. The agent writes them into the Record as unchecked boxes in task 10.5 (the list below is the source) and does not perform them. Not doing them does not block completion of this plan (Requirement 16.5).

- Add the Allow and Deny rules of [AGENT-DEPLOY.md](AGENT-DEPLOY.md) to `~/.kiro/workspace-roots/7cfe3063d7236cf7/permissions.yaml` before task 1 (task 1.1 stops if one is missing)
- Confirm that neither stage profile's IAM identity can make the AWS writes of Requirement 7.4, and that both can make the read calls `rl_probe` lists (the IAM policy simulator checks the writes without calling them)
- Answer DF1 and DF3 (see "Owner decisions pending"), ideally before Push 1
- Settle ST1 before task 6: promote `test` to `beta` yourself, or tell the agent to accept the carried commits
- If the sandbox refused `git push`: push `dev`, `test`, or `beta` with the commands written in the Record, then let the agent resume at the wait step
- If a run or the drill went wrong and an AWS write is needed (`deploy stop-deployment`, `set-alarm-state`, `start-pipeline-execution`, `retry-stage-execution`): decide and carry it out
- Update the `TODO.md` line for this spec with the wording suggested in the Record
- File S1 as a new issue in this repository from the draft in the Record

## Task Dependency Graph

The tasks run in order, one per wave. Task 8.6 runs only on a drill stop; task 9 follows in both cases.

```json
{
  "waves": [
    { "id": 0, "tasks": ["0"] },
    { "id": 1, "tasks": ["1.1"] },
    { "id": 2, "tasks": ["1.2"] },
    { "id": 3, "tasks": ["1.3"] },
    { "id": 4, "tasks": ["1.4"] },
    { "id": 5, "tasks": ["2.1", "2.2"] },
    { "id": 6, "tasks": ["2.3"] },
    { "id": 7, "tasks": ["2.4"] },
    { "id": 8, "tasks": ["2.5"] },
    { "id": 9, "tasks": ["3.1"] },
    { "id": 10, "tasks": ["3.2"] },
    { "id": 11, "tasks": ["3.3"] },
    { "id": 12, "tasks": ["3.4"] },
    { "id": 13, "tasks": ["3.5"] },
    { "id": 14, "tasks": ["4.1"] },
    { "id": 15, "tasks": ["4.2"] },
    { "id": 16, "tasks": ["4.3"] },
    { "id": 17, "tasks": ["4.4"] },
    { "id": 18, "tasks": ["4.5"] },
    { "id": 19, "tasks": ["5.1", "5.2", "5.3", "5.4"] },
    { "id": 20, "tasks": ["5.5"] },
    { "id": 21, "tasks": ["5.6"] },
    { "id": 22, "tasks": ["5.7"] },
    { "id": 23, "tasks": ["5.8"] },
    { "id": 24, "tasks": ["6.1"] },
    { "id": 25, "tasks": ["6.2"] },
    { "id": 26, "tasks": ["6.3"] },
    { "id": 27, "tasks": ["6.4"] },
    { "id": 28, "tasks": ["7.1"] },
    { "id": 29, "tasks": ["7.2"] },
    { "id": 30, "tasks": ["7.3"] },
    { "id": 31, "tasks": ["7.4"] },
    { "id": 32, "tasks": ["7.5"] },
    { "id": 33, "tasks": ["8.1"] },
    { "id": 34, "tasks": ["8.2"] },
    { "id": 35, "tasks": ["8.3"] },
    { "id": 36, "tasks": ["8.4"] },
    { "id": 37, "tasks": ["8.5"] },
    { "id": 38, "tasks": ["8.6"] },
    { "id": 39, "tasks": ["9.1"] },
    { "id": 40, "tasks": ["9.2"] },
    { "id": 41, "tasks": ["9.3"] },
    { "id": 42, "tasks": ["9.4"] },
    { "id": 43, "tasks": ["9.5"] },
    { "id": 44, "tasks": ["9.6"] },
    { "id": 45, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 46, "tasks": ["10.4"] },
    { "id": 47, "tasks": ["10.5"] },
    { "id": 48, "tasks": ["10.6"] },
    { "id": 49, "tasks": ["11.1"] },
    { "id": 50, "tasks": ["11.2"] },
    { "id": 51, "tasks": ["11.3"] }
  ]
}
```

```mermaid
flowchart TD
    T0{0 DF1, DF3 answered?} -- either way --> T1[1 Baseline, runbook files]
    T1 --> T2[2 Template and Guard test, C1] --> T3[3 Local verification, M1 to M8]
    T3 --> T4[4 Push 1, T1 to T5 create form]
    T4 -- caused by this change --> FIX[Fix on dev, Corrective push, cap 3] --> T4
    T4 --> T5[5 Docs, C2, Push 2, T1 to T5 update form]
    T5 -- T2 order differs, DF3 not answered --> STOP3[Stop and report]
    T5 --> T6[6 Promotion to beta, B1 to B4]
    T6 --> T7[7 D through test]
    T7 --> T8a[8.1 R on dev, push dev only]
    T8a --> T8b[8.2 D to beta]
    T8b --> T8c[8.3 to 8.5 Shift, traffic, drill checks R1 to R6]
    T8c -- stop condition --> T86[8.6 Record drill stop]
    T8c --> T9[9 Wait idle, wait OK, R through test and beta, B1 to B4]
    T86 --> T9
    T9 -- busy 60 min or ALARM 15 min --> STOP4[Stop and report, no push]
    T9 --> T10[10 Timings, docs check, CHANGELOG, S2, Record, dev only]
    T10 --> T11[11 Completion check, record, report]
```

## Notes

- Push 1 and Push 2 each publish a new Read function version, so Push 2 is the first run that shows the Version alarm moving from N to N+1 before the alias update on `test` (T2 update form).
- A `test` run took 6 to 10 minutes in recent executions. A `beta` run with the linear shift takes about 27 minutes for the shift alone. The drill takes about 2 hours end to end (PLAN.md Section 6.6).
- If a command prompts or is refused, the run stops at that command (Rules for the whole plan, "Command shapes"). Add the missing rule to AGENT-DEPLOY.md's Allow block, then resume at the same task: the Record and the ticked tasks show where it stopped.
- Between task 8.1 and task 9.5, `test` and `beta` hold D. R is on `origin/dev` from task 8.1, so anyone who promotes `dev` carries the revert.
- `AGENT-DEPLOY.md`, the edits to this file, and the Record stay uncommitted until task 10.6. The drill marker appears in them, which is why every marker check uses the `-- application-infrastructure/` pathspec.
