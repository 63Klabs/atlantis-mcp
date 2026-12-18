> **Historical.** Superseded by the agent-deploy kit 1.0.0 ([0-0-8-agent-deploy-kit](../0-0-8-agent-deploy-kit/)).
# Agent command shapes and permission rules for this spec

This addendum makes the runbook in [design.md](design.md) (R0 to R15, L1 to L4) run without approval prompts. It is the third in a series and builds on the two before it:

1. [../0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md](../0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md) found that Kiro allows only command shapes that match an allow rule exactly, and that a model judge (`approve-for-me`) refuses anything unmatched.
2. [../0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md](../0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md) moved all logic into runbook functions, so each agent command is a chain of simple parts.

It changes the shape of commands only. Behavior, authority (Requirement 7), and secret handling (Requirement 8) stay as written. Where this file and a design.md or tasks.md block differ in shape, this file wins.

The three files are meant to become one cross-project skill. This file therefore marks what is general and what is specific to this spec (see [Carrying this into a skill](#carrying-this-into-a-skill)).

## What this spec adds

The earlier specs deployed code and checked it. This spec also:

| New capability | Why it needs new permission work |
|----------------|----------------------------------|
| Reads CloudWatch alarms and metrics, CodeDeploy deployment groups and deployments, and CloudFormation stack events | New runbook functions, one allow rule each. The IAM identity behind each stage profile must allow the calls (see `rl_probe`) |
| Runs a deliberately failing deploy on `beta` (the drill), then restores it | The forbidden AWS writes (`set-alarm-state`, `stop-deployment`, `start-pipeline-execution`, `retry-stage-execution`) sit next to broad existing allows (`aws codepipeline *`, `aws cloudformation *`). Deny rules are needed so the model judge never decides these |
| Sends up to 36 unkeyed requests to `beta` in about six minutes | One function owns the loop, the HTTPS check, and the hourly cap |
| Runs `sam validate --lint`, a SAM translation, and eight template mutations locally | Each needs a function. Mutations edit and restore a tracked file, so the function restores it in every exit path |
| Waits up to 60 minutes for pipelines and alarms | Polling lives inside functions. Kiro has no rule for `sleep` and a loop in a command asks |
| Needs `git revert` and a `merge` of a diverged `dev` | `git *` already allows them. The merge is wrapped so a conflict aborts and the scan sees what is committed |

## Lessons carried forward

Numbered so the skill can lift them. "General" ones apply to any spec that deploys through the Atlantis pipelines.

| # | Lesson | Source | Scope |
|---|--------|--------|-------|
| 1 | Kiro splits a command at `;`, `&&`, `\|\|`, and `\|` and checks each part. A part with no allow rule goes to the model judge, which refused stage commands inconsistently ("sources a .env file") | check-bucket-access-tag | General |
| 2 | Variable assignments, `for`, `[[ ]]`, `( … )`, `{ … }`, `read … < <(…)`, and `NAME=value command` always ask. Put them in a function. Commands pass values as arguments | both | General |
| 3 | A function name or argument list must not change after its rule is added. A body may | rate-limit | General |
| 4 | Every function name an agent calls needs its own rule. `commit_msg *` was missing and only the model's approval let the commits run | check-bucket-access-tag | General |
| 5 | The AWS CLI applies `--query` to each page of a paginated list separately, so a single-value query such as `[0]` prints one value per page (three per call on a stage with 200 to 300 pipeline executions or deployments), and `--max-items` with `--output text` adds a trailing `None` line. Use `--no-paginate` for a single-value query, or slice with `--query '…[:5]'` | check-bucket-access-tag, this spec (mechanism found 2026-12-14) | General |
| 6 | The local gate must cover every package the buildspec builds, and must run with `DEPLOY_ENVIRONMENT=TEST` as well as `PROD`. The first `test` build of the earlier spec failed because only `read-function` had been run locally | check-bucket-access-tag | General |
| 7 | Filter build and log output by allowlisted patterns, then mask. The PostDeploy `VERIFY_REPORT` JSON line holds stage names as separate fields, so masking cannot join them. Skip that line. Also replace JWTs, API keys, and IPv4 addresses whether or not their values are in the environment | rate-limit | General |
| 8 | `read-function/tests/unit/utils/naming-validation-property.test.js` ("Property 15", Pattern 3) fails at random (seed `-1585084864`, counterexample `["a-a","a","b","an"]`). It does not touch this spec's files. Re-run that one file once before treating a full-suite failure as caused by the change | rate-limit | Project |
| 9 | A raw `execute-api` host is refused by the ingress guard with `401` on a stage with origin protection and no custom domain. A request to a stage endpoint that returns `401` or `403` is that, not a defect of the change | rate-limit | General |
| 10 | AWS CLI v2 can print timestamps with `+00:00` instead of `Z`. Functions accept both forms and compare as epoch seconds (`date -u -d`), never as strings | this spec | General (check on first run) |
| 11 | Agents cannot edit `~/.kiro/settings/` or the workspace permission file. A person adds every rule, once, before the run | both | General |
| 12 | A refused or prompting command must stop the run. Record the exact command text and the refusal, then report it as an Owner task. Rewriting the command another way hides a missing rule | rate-limit | General |
| 13 | `/tmp` runbooks disappear. Write each carried value into the Record as soon as it prints, so a resumed session can continue | this spec | General |
| 14 | Wrapping `rl_events_order` to the design's wording failed twice on facts the design did not have. On `test` the alias update starts about 1 to 2 seconds before the Version alarm finishes (DF3), so an ordering check belongs on the PROD wiring only. The Version resource ends in `UPDATE_COMPLETE`, not `CREATE_COMPLETE`, when two builds on the same UTC day share its logical ID. Accept both, and print the three times | this spec | Project |
| 15 | A build-failure filter must skip the buildspec text that CodeBuild echoes into the log (comment lines, `\|\| exit 1`, `[Container]` lines). Otherwise "the first error" is a line of the buildspec and the real failure is missed. Anchor on `Processing function: application…`, drop echoed lines, and always print the tail | this spec | General |
| 16 | An intermittent test can fail a `beta` Build for a change that does not touch it. This run's second known flake is `read-function/tests/unit/utils/rate-limit-cache-property.test.js` (Property 5, seed `386897562`): it expires entries a few milliseconds after `set` and reads them after `cleanup()`, so a slow build machine can see an entry expire in between. 32 local runs passed. The recovery is one empty commit through `test` and `beta` (two Corrective pushes) | this spec | Project |
| 17 | `describe-log-streams` ordered by `LastEventTime` lags (a failed Candidate's stream sorted first minutes after the rollback). Prove which version answered with `Invocations` per `ExecutedVersion`, not with stream order | this spec | General |
| 18 | One tool-call block runs its commands at the same time. Never issue two mutation, commit, or push commands in one block. The shape rules are easy to break by habit: the agent used a variable assignment and two `$(…)` substitutions in this run, and they ran without a prompt, so a missing prompt is not proof that a shape is allowed | this spec | General |

## Why the design's blocks would stall

These shapes in design.md R0 to R13 and L1 to L4 have no matching rule:

| Shape in design.md | Effect |
|--------------------|--------|
| `PIPELINE_NAME=…`, `AWS=(…)`, `FN_NAME=…`, `ALARM_NAME=…`, `STAGE_ID_LABEL=…`, `MSG_FILE=…`, `EXEC_ID=…`, `D_SHA=…`, `TOPIC_ARN="$(…)"`, `F=…`, `L="$(…)"`, `SAMTX=…`, `OUT="$(mktemp)"` | Variable assignments always ask |
| `SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true sam validate --lint`, `DEPLOY_ENVIRONMENT=PROD …` | An assignment before a command asks |
| `for name in …; do … done`, `while … do … done`, `if … then … fi`, `case … esac`, `( cd … && … )`, `{ …; }`, `[ … ] \|\| { …; }`, `[[ … ]] && …` | Loop headers, groups, and tests are checked as parts and ask |
| `read -r group stream < <(…)`, `while read -r arn; do … done` | Asks |
| `git merge --no-ff … \|\| { git merge --abort; … }`, `git diff … \| grep -vE "$ALLOW"` | Compound shapes with a group or a regex that Kiro may split |
| `. "${TMPDIR:-/tmp}/rollback-alarms-runbook.sh"` | No rule for this path or form. The rule must match the text the agent runs |
| `awsq`, `mask`, `check_vars`, `scan_staged`, `find_execution`, `alarm_check`, `metric_points`, `dg_check`, `discover_post`, … | New names, or names whose arguments differ from the earlier rules. `find_execution *` and `scan_staged *` exist from the first spec but resolve to a runbook that no longer exists |
| `aws codebuild`, `cloudwatch`, `deploy`, `logs … "${AWS[@]}"`, `jq`, `awk`, `sleep` in a command | No rule, or the rule needs a literal `--profile` |
| `python3 "$MUTATE" M1`, `"$SAMTX/venv/bin/python" …`, `env -i … node -e …` | No rule for the path or form |
| `aws --version` | No rule (`jq`, `curl`, `sam`, `node` have one) |

The fix from the earlier specs applies: every agent command is a chain of simple parts that each match a rule, and all logic lives in runbook functions. Kiro does not parse function bodies.

## Command shape contract

1. **No assignments, loops, groups, subshells, `[[ ]]`, here-documents, process substitution, or `NAME=value command` in a command.** Put them in a function. Commands pass values as arguments. A value one command prints and a later command needs is copied into the next command's arguments (see [Values carried between commands](#values-carried-between-commands)).
2. **Stage commands** become the one line below. The tool's `cwd` is the repository root, so `cd "$(git rev-parse --show-toplevel)"` is dropped. `<rb>` is the literal path printed by `mktemp -d /tmp/rl0-0-8.XXXXXX` in task 1.3. One or more function calls follow `rl_aws_args`, joined by `&&`, so every part matches one rule and the chain stops at the first non-zero exit.

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; set -a; . ./.env-test; set +a; . <rb>/runbook.sh && rl_aws_args && rl_idle
   ```

   For `beta`, load `. ./.env-beta` instead. Never load both files in one command. The `unset` list names all fourteen stage variables, in this order, and must not change: the allow rule matches the exact text.
3. **No-stage commands** (lint, Jest, `sam validate`, mutations, git) start with the same `unset` line and `set +x`, so no test process inherits a stage value. They source the runbook only when they call a function:

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; . <rb>/runbook.sh && rl_local_gate read-function PROD
   ```

   Plain git, file, and `ps` commands need neither the `unset` line nor the runbook.
4. **Commits** use a message file written with `printf` into `<rb>/msg.txt`, then two scan commands, then one commit command:

   ```bash
   printf '%s\n' '0-0-8-version-scoped-rollback-alarms: <subject>' > <rb>/msg.txt
   ```

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; set -a; . ./.env-test; set +a; . <rb>/runbook.sh && rl_aws_args && rl_scan <rb>/msg.txt
   ```

   The same with `./.env-beta`, then, as a no-stage command:

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; . <rb>/runbook.sh && rl_hash_ok <hash-from-test-scan> <hash-from-beta-scan> && git commit -F <rb>/msg.txt
   ```

   `git commit` stays visible so the deny rules for `--amend` still apply. `rl_hash_ok` compares the staged diff's hash with both printed hashes and returns non-zero on a difference.
5. **Agents call only the function names in the contract below.** A new name needs a person to add a rule first.
6. **Pushes, fetches, ancestor checks, reverts, and restores are plain git commands** (`git *` matches them). The deny rules below block the forms the spec forbids.
7. **Tool timeouts** are in the table after the contract.
8. **A refused or prompting command stops the run** (lesson 12). Record the command text and the refusal under "Deviations", add an Owner task, and report. Do not rewrite the command.

## Function contract

Task 1.3 writes all of these into `<rb>/runbook.sh`, using the code in design.md R0 to R13 and L1 to L4 as the bodies, adapted to the shapes here. The file sets `RB_DIR` from its own location and keeps its state files (request log, message file, ride-along regex, translator environment) under it. Every function validates its arguments before use (SHA `^[0-9a-f]{40}$`, execution ID `^[0-9a-f-]{36}$`, deployment ID `^d-[A-Z0-9]{9}$`, version `^[0-9]+$`, times as in lesson 10, stage `test` or `beta`, mutation `^M[1-8]$`). Every function prints only statuses, counts, IDs, SHAs, versions, numbers, times, and filtered, masked lines (lesson 7). Internal helpers, never called from a command: `awsq`, `mask`, `check_vars`, `staged_hash`, `dg_ids`, `secs`.

"Rule" is `have` when the workspace permission file already holds it (from the rate-limit spec), `add` when this spec needs it.

### Core functions, same contract as the rate-limit spec

| Function | Arguments | Rule | Replaces | Prints |
|----------|-----------|------|----------|--------|
| `rl_aws_args` | none | have | R0 | `EMPTY: <NAME>` for each empty variable, else nothing. Sets `AWS`, `PIPELINE_NAME`, `FN_NAME`, `ALARM_NAME`, `REQLOG` for the rest of the command |
| `rl_scan` | `<msg-file>` | have | R1 `scan_staged` | `MATCH …`, `SKIPPED …`, or `scan ok staged <16 hex>`. Exit 1 on a match. Refuses when the other stage's key is set |
| `rl_idle` | none | have | R3 | Newest five executions, then `idle` or `busy`. While busy it polls every 60 s, at most 14 polls |
| `rl_exec_for_sha` | `<sha>` | have | R5 `find_execution` | The execution ID or `none`. Polls every 30 s, at most 10 times |
| `rl_poll` | `<exec-id> <polls>` | have | R5 `poll_execution` | One status per poll every 60 s; stops at `Succeeded`, `Failed`, `Stopped`, or `Superseded` |
| `rl_actions` | `<exec-id>` | have | R5 action list | Stage, action, status, start, last update |
| `rl_build_lines` | `<exec-id> <Build\|PostDeploy>` | have | R6 `read_build_lines` | Build: the build UUID, the Read function package's `Processing function:`, lint, `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`, `Test Suites:`, and `Tests:` lines. PostDeploy: the `Core:` and `Outcome:` lines. Skips `VERIFY_REPORT` |
| `rl_stack_status` | none | have | R7 `stack_status` | `StackStatus` of `APPLICATION_STACK_NAME` |

### New functions, no stage file loaded

| Function | Arguments | Rule | Replaces | Prints |
|----------|-----------|------|----------|--------|
| `rl_hash_ok` | `<hash> <hash>` | add | R1 commit test | `staged hash ok`, or `STOP: the index changed after the scans` with exit 1 |
| `rl_sync_dev` | none | add | R2 sync step | `dev contains origin/dev`, `fast-forwarded`, `merge staged, scan then commit`, or `STOP: merge conflict` (after `git merge --abort`). Never rebases. On a diverged `dev` it runs `git merge --no-ff --no-commit origin/dev`, so the scan sees what is committed |
| `rl_ride_along` | `<base-ref> <head-ref>` | add | R4 | `ride-along ok` or `STOP: ride-along <path>`, then `commit prefixes ok` or `STOP: another spec's commit touches a shared file`. The allowed paths come from `<rb>/ride-along.regex`, written in task 1.3 from R4's `ALLOW` |
| `rl_marker` | `<ref>...` | add | R8 step 4, R13 | `marker: none` or `FAIL: marker present <ref>` for each ref, searching `ROLLBACK-DRILL-0-0-8` under `application-infrastructure/` only |
| `rl_in_refs` | `<sha> <ref>...` | add | R13 loop | `R in <ref>` or `FAIL: R not in <ref>` |
| `rl_beta_refs` | none | add | R8 step 2 | `test ref: match` or `STOP: local test differs from origin/test`; and `STOP` when `origin/beta` is not an ancestor of `test` |
| `rl_local_gate` | `<package> <TEST\|PROD>` | add | L1 | `npm ci --include=dev` only if `node_modules` is missing; then `lint exit=<n>`, the `rollback-alarm-template` and `origin-secret-template` result lines for `read-function`, `Test Suites:`, `Tests:`, `jest exit=<n>`, and the Jest process counts before and after. Runs the Jest binary directly under `timeout 300s` with `DEPLOY_ENVIRONMENT` set. `<package>` is one of `read-function`, `auth-function`, `cleanup-function`, `doc-indexer`, `s3-vectors-provisioner`, `layers/doc-ai-common`, `layers/search-common`, `layers/tier-common`, `tests/repo-checks` |
| `rl_mutate` | `<M1…M8>` | add | L2 | The numstat of the edit, the failing assertion names from the Guard test, `restored`, and `clean` when `git status --porcelain -- application-infrastructure/template.yml` is empty. Refuses to start on a dirty `template.yml`. Restores on every exit path (`trap`) |
| `rl_sam_lint` | none | add | L3 | The last 20 lines of `sam validate --lint`, with telemetry off and no AWS call |
| `rl_samtx_setup` | none | add | L4 once per session | The translator and PyYAML versions. Creates `<rb>/samtx` (mode 700) and installs `aws-sam-translator` and `pyyaml` there |
| `rl_drill_local_check` | none | add | R10 local check | One line per made-up name: `<name> exit=<n> drill-error=<n>`, with the scrubbed environment from R10. `drill-error` counts the `Error: ROLLBACK-DRILL-0-0-8…` line only (Node also echoes the `throw` source line) |

### New functions, one stage file loaded

| Function | Arguments | Rule | Replaces | Prints |
|----------|-----------|------|----------|--------|
| `rl_probe` | none | add | none (new) | One line per read call of Requirement 7.3: `<service> <operation>: ok` or the error code. Run once per stage in task 1.3 |
| `rl_stage_check` | `<test\|beta>` | add | R10 stage ID check | `beta stage id: match` or `test stage id: not beta`, then `requests this UTC hour on <stage>: <n>` from the request log. Exit 1 on a mismatch |
| `rl_exec_start` | `<exec-id>` | add | R5 `RUN_START` | The execution's `startTime` as `YYYY-MM-DDTHH:MM:SSZ` |
| `rl_build_failure` | `<exec-id> <Build\|PostDeploy>` | add | R14 classification | The last real `Processing function:` line and the lines after it, the lines around the first real error, and the last 25 lines, with echoed buildspec text removed, filtered and masked (lessons 7 and 15) |
| `rl_translate` | `<TEST\|PROD>` | add | L4 | The check lines of design.md L4's table. `STAGE_ID` reaches the translator through the environment. The output file is deleted in the function |
| `rl_version_numbers` | none | add | R7 `version_numbers` | One version number per line, ascending |
| `rl_events_order` | `<start> <exists\|create\|update>` | add | R7 `events_order` | The ordered events (time, logical ID, status), then `order ok` or `order differs`. `exists`: only `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` is required (Push 1 on `test`); it prints `alarm created: yes` and whether the alarm finished before the alias update started, then `exists ok` or `exists missing`. `create`: `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` exists and, if an alias update event follows, precedes it. `update`: the new `ReadLambdaFunctionVersion… CREATE_COMPLETE`, then `ReadLambdaVersionErrorsAlarm UPDATE_COMPLETE`, then `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` |
| `rl_alarm_check` | none | add | R7 `alarm_check` | `alarms found: <n>`, the dimension names, `ExecutedVersion`, period, evaluation periods, datapoints, threshold, operator, missing-data handling, `ActionsEnabled`, action count, state; then `function: match\|differs` and `resource: match\|differs` |
| `rl_alarm_action` | none | add | R9 topic compare | `alarm action: match\|differs`, `function-wide alarm: <state>`, and up to six `function-wide history: <time> <summary>` lines (R12 step 4). ARNs are compared inside the function and never printed |
| `rl_alarm_wait` | `<polls>` | add | R12 step 2 | The state every 60 s until `OK`, at most `<polls>` polls (1 to 15) |
| `rl_metric_points` | `<Errors\|Invocations> <version> <start> <polls>` | add | R7 `metric_points`, T4 | `<timestamp> <sum>` per datapoint on the exact dimension set. Polls every 60 s (1 to 10) until a datapoint exists, with the end time set to now |
| `rl_dg_check` | none | add | R7 `dg_check` | The booleans, count, rollback events, and deployment configuration name; then `listed alarm: Version alarm\|differs or none` |
| `rl_deployments_since` | `<start>` | add | R7 `deployments_since` | One line per deployment of the Read function's group: ID, status, configuration, error code, rollback ID, create and complete times |
| `rl_discover` | `<test\|beta> <purpose>` | add | R7 `discover_post` | `<UTC time> <stage> <purpose> http=<code> curl_exit=<n>`, appended to the request log. The stage is checked against `STAGE_ID` as in `rl_stage_check`. Refuses a non-HTTPS `MCP_ENDPOINT` before any request, and refuses with `STOP: hourly cap` at 45 lines for the stage in the current UTC hour. `401` or `403` means origin protection (lesson 9); record it and rely on PostDeploy and T4 |
| `rl_watch_deployment` | `<polls>` | add | R11 shift watch | Every 30 s, at most `<polls>` polls (1 to 30): `deployment <id> <time>` when an `InProgress` deployment appears, else `none` |
| `rl_drill_shift` | `<previous>` | add | R11 shift check | `candidate=<n> previous=<n> alarm=<n>` and `alarm on candidate: match` or `STOP: alarm not on candidate` |
| `rl_drill_traffic` | none | add | R11 traffic loop | One line per request as `rl_discover` prints it, one every 10 s, at most 36, stopping at the first 5xx: `first 5xx at <time>`. Otherwise `STOP: no 5xx after <n> requests`, or `STOP: request refused` |
| `rl_drill_alarm` | `<drill-start> <first5xx>` | add | R11 check R1 | Polls `describe-alarm-history` every 30 s for 5 minutes: `ALARM at <time>` and `configuration updates between: <n>`, else `STOP: no ALARM` |
| `rl_drill_stop` | `<deployment-id>` | add | R11 check R2 | Polls every 15 s for 2 minutes: status, error code, rollback deployment ID, its status, and `completeTime`, else `STOP: not stopped` |
| `rl_drill_times` | `<first5xx> <t-alarm> <t-stop>` | add | R11 check R5 | `5xx->ALARM <n> s; ALARM->stop <n> s; stop->UPDATE_ROLLBACK_COMPLETE <n> s`. Reads the stack's rollback-complete time inside |
| `rl_log_streams` | none | add | R11 check R6 | The three newest Read function log stream names |
| `rl_completion_aws` | none | add | R13 AWS part | `newest execution on beta tip: <status>`, `UPDATE_COMPLETE`, `alarm on deployed version: match`, or `FAIL: …` |

### Design names that tasks.md still uses

tasks.md and design.md name the design's functions. Call the function in the right column instead.

| design.md name | Function |
|----------------|----------|
| `check_vars`, R0 setup block | `rl_aws_args` |
| `scan_staged`, `staged_hash` | `rl_scan`, `rl_hash_ok` |
| `find_execution`, `poll_execution` | `rl_exec_for_sha`, `rl_poll` |
| `read_build_lines`, `build_failure` | `rl_build_lines`, `rl_build_failure` |
| `stack_status`, `version_numbers`, `events_order` | `rl_stack_status`, `rl_version_numbers`, `rl_events_order` |
| `alarm_check`, the topic compare block | `rl_alarm_check`, `rl_alarm_action` |
| `metric_points`, `dg_check`, `deployments_since` | `rl_metric_points`, `rl_dg_check`, `rl_deployments_since` |
| `discover_post <label>` with `STAGE_ID_LABEL=…` | `rl_discover <test\|beta> <purpose>` |
| R10 local drill check | `rl_drill_local_check` |
| R11 loop, shift check, checks R1 to R6 | `rl_watch_deployment`, `rl_drill_shift`, `rl_drill_traffic`, `rl_drill_alarm`, `rl_drill_stop`, `rl_stack_status`, `rl_version_numbers`, `rl_alarm_check`, `rl_metric_points`, `rl_drill_times`, `rl_discover`, `rl_log_streams` |
| R12 waits | `rl_idle`, `rl_alarm_wait` |
| R13 | `rl_marker`, `rl_in_refs`, `rl_completion_aws` |

## Values carried between commands

Each tool call starts a new shell, and a command may not assign a variable. The agent copies a printed value into the next command's arguments, and writes it into the Record at once (lesson 13). None of these is a stage value.

| Value | Printed by | Used by |
|-------|------------|---------|
| Runbook directory `<rb>` | `mktemp -d` (task 1.3) | Every command. Record it under "Summary" |
| Scan hashes | `rl_scan` (two) | `rl_hash_ok` |
| Pushed SHA | `git rev-parse origin/test` or `origin/beta` | `rl_exec_for_sha` |
| `EXEC_ID`, `RUN_START` | `rl_exec_for_sha`, `rl_exec_start` | `rl_poll`, `rl_actions`, `rl_build_lines`, `rl_events_order`, `rl_deployments_since`, `rl_metric_points` |
| `PREVIOUS` | `rl_alarm_check` on the Promotion of Push 2 (B2) | `rl_drill_shift`, task 8.5 |
| `D_SHA`, `R_SHA` | `git rev-parse HEAD` after each commit | `git revert --no-commit`, `rl_in_refs` |
| `DRILL_DEP`, `DRILL_START` | `rl_watch_deployment` | `rl_drill_stop`, `rl_drill_alarm`, `rl_metric_points` |
| `CANDIDATE` | `rl_drill_shift` | `rl_metric_points` |
| `first5xx` | `rl_drill_traffic` | `rl_drill_alarm`, `rl_drill_times` |
| `T_ALARM`, `T_STOP` | `rl_drill_alarm`, `rl_drill_stop` | `rl_drill_times` |

## Tool timeouts

| Call | `timeout` (ms) |
|------|----------------|
| `rl_idle`, `rl_poll` (14 polls), `rl_alarm_wait` (15 polls), `rl_watch_deployment` (30 polls) | 960000 |
| `rl_exec_for_sha` | 360000 |
| `rl_metric_points` (up to 10 polls), `rl_drill_traffic` | 660000 |
| `rl_local_gate`, `rl_samtx_setup`, `rl_drill_alarm`, `rl_drill_stop` | 600000 |
| `rl_mutate`, `rl_sam_lint`, `rl_translate` | 300000 |
| Everything else | 120000 (default) |

## Rules to add

Agents cannot edit `~/.kiro/settings/` or the workspace permission file, so a person adds these. Put them in the workspace file `~/.kiro/workspace-roots/7cfe3063d7236cf7/permissions.yaml` (it already holds this repository's rules), under `rules:`. The first two specs' rules stay. This spec reuses the `rl_` prefix and the `/tmp/rl0-0-8.*` directory pattern of the rate-limit spec so that no new source-line rule is needed. The names are historical; the skill renames them (see below).

### Allow

```yaml
  - capability: shell
    effect: allow
    match:
      # Tool check in task 1.1
      - "aws --version"
      # No-stage functions
      - "rl_sync_dev"
      - "rl_hash_ok *"
      - "rl_ride_along *"
      - "rl_marker *"
      - "rl_in_refs *"
      - "rl_beta_refs"
      - "rl_local_gate *"
      - "rl_mutate *"
      - "rl_sam_lint"
      - "rl_samtx_setup"
      - "rl_drill_local_check"
      # Stage functions
      - "rl_probe"
      - "rl_stage_check *"
      - "rl_exec_start *"
      - "rl_build_failure *"
      - "rl_translate *"
      - "rl_version_numbers"
      - "rl_events_order *"
      - "rl_alarm_check"
      - "rl_alarm_action"
      - "rl_alarm_wait *"
      - "rl_metric_points *"
      - "rl_dg_check"
      - "rl_deployments_since *"
      - "rl_discover *"
      - "rl_watch_deployment *"
      - "rl_drill_shift *"
      - "rl_drill_traffic"
      - "rl_drill_alarm *"
      - "rl_drill_stop *"
      - "rl_drill_times *"
      - "rl_log_streams"
      - "rl_completion_aws"
```

Already allowed and used as is: the `unset` line, `set -a`, `set +a`, `set +x`, `. ./.env-test`, `. ./.env-beta`, `. /tmp/rl0-0-8.*/runbook.sh`, `chmod 700 /tmp/rl0-0-8.*`, `rl_aws_args`, `rl_scan *`, `rl_idle`, `rl_exec_for_sha *`, `rl_poll *`, `rl_actions *`, `rl_build_lines *`, `rl_stack_status`, `git *`, `printf *`, `mktemp *`, `timeout *`, `node *`, `npm run *`, `npm ci *`, `cd *`, `rm *`, `cat *`, `grep *`, `ps aux`, `pkill *`, `df *`, `date -u *`, `which *`, `sam *`, `jq *`, `curl *`, `python3 *`, `echo *`. Edits to files use `fs_write`, which is allowed.

### Deny

The current rules block the common push and stage-file forms (user file: `git push * main*`, `git push github *`, `git push * +*`, `git rebase *`, `git commit --amend*`, `env`, `printenv`; workspace file: `--force`, `--mirror`, `--delete`, `--all`, `git reset *--hard*`, `awk`, `cut`, `sort`, `diff` on `.env-*`). Requirement 7.4 forbids more, and the broad allows `aws codepipeline *`, `aws cloudformation *`, and `aws cloudfront *` cover the forbidden calls. A command with no rule at all goes to the model judge, so name each forbidden call. Add:

```yaml
  - capability: shell
    effect: deny
    match:
      # Requirement 7.4: no AWS write, also after a drill stop
      - "aws *start-pipeline-execution*"
      - "aws *retry-stage-execution*"
      - "aws *stop-pipeline-execution*"
      - "aws *set-alarm-state*"
      - "aws *stop-deployment*"
      - "aws *create-deployment*"
      - "aws *delete-stack*"
      - "aws *update-stack*"
      - "aws *create-stack*"
      - "aws *execute-change-set*"
      - "aws *continue-update-rollback*"
      - "aws *cancel-update-stack*"
      - "aws cloudformation deploy*"
      - "aws *update-distribution*"
      - "aws *create-invalidation*"
      # Requirement 7.4: no SSM, Secrets Manager, or Cognito
      - "aws ssm get-parameter*"
      - "aws secretsmanager get-secret-value*"
      - "aws cognito-idp *"
      # Requirement 7.1: beta is reached only from test
      - "git push * dev:beta*"
      - "git push * HEAD:beta*"
```

Deny rules win over the broad allows. They do not stop `echo "$VAR"`, `printf`, or `node -e` from printing a value, and they do not stop `git push origin <sha>:refs/heads/beta` from a SHA that is not on `test`. The spec's instructions, the scan, and the masking functions cover those.

## Verified before the run

Checked on 2026-12-14, without calling AWS and without reading a stage file:

- `.env-test` and `.env-beta` are mode `0600` (the earlier advice was applied). Both and `.agent-run` are git-ignored (`.gitignore` line 2, pattern `.*`).
- The workspace file holds every rule marked `have` above. The user file holds the `unset` line and the stage-file loading rules.
- Local refs, as of the last fetch: `dev` and `origin/dev` at `8694e06`, `test` at `8f3ec51`, `beta` at `7901033`, `main` at `4db76a2`. `origin` is the CodeCommit repository; `github` is a separate remote.
- Tools: Node v24.15.0, npm 12.2.0, Python 3.12.3 with `venv`, SAM CLI 1.160.1, AWS CLI 2.34.50, `jq` 1.7, `curl` 8.5.0. 935 GB free. No Jest process running. `read-function/node_modules` is installed.
- `CHANGELOG.md` has one `(unreleased)` heading, `## v0.0.8 (unreleased)`.
- `application-infrastructure/template.yml` anchors have moved since `3e93dfe`: `IsNotDevelopment` 595, `CreateAlarms` 600, `HasReadLambdaManagedPolicies` 611, `ReadLambdaErrorsAlarm` 2318, `ReadLambdaErrorAlarmNotification` 2339, `# -- ApiGateway Error Alarm --` 2349. The rate-limit and bucket-tag specs changed `template.yml`, the deployment README, `ARCHITECTURE.md`, and `cloudformation-parameters.md` (+102 and −39 lines) after the design was written. `read-function/index.js` is unchanged, so the drill's anchors (`IngressGuard` require at line 28, `Config.init()` at line 34) still hold.
- The buildspec builds five functions, three layers, and `tests/repo-checks`. Only `read-function` tests read `template.yml`.

Not verified: that each stage profile returns credentials and may make the read calls of Requirement 7.3. `rl_probe` checks both in task 1.3.

## Known gaps

- **Starting state (ST1), settled.** On 2026-12-14 `beta` was four commits behind `test`, which would have made the ride-along check print `STOP` at the Promotion. The owner promoted `test` to `beta` before the run, and all refs were level at `144cfe1`. A skill should check this in task 1 and stop with the evidence, as this spec's task 1.1 does.
- **Line numbers in tasks.md and design.md are stale** (see "Verified"). Tasks find edits by text. Task 1.2 diffs the four documents against `3e93dfe` first.
- **Counts in the Build baseline will differ** from any figure written at `3e93dfe`. Record what task 1.4 finds.
- **`approve-for-me` stays on.** A command that matches no rule can still be refused with a "sources a .env file" message. If one is, copy the refusal text, add the missing rule, and rerun.
- **Existing allows are wider than this work needs:** `aws cloudformation *`, `aws cloudfront *`, `aws codepipeline *`, `curl *`, `gh api *`, `git *`, `rm *`, `cat *`, `echo *`. The deny rules above cover the calls this spec forbids. Tighten the allows after the run. Raw `curl` is allowed, so the 36-request limit and the HTTPS check rest on `rl_discover` and the instructions.
- **Function bodies are not parsed by Kiro,** and the agent writes them. The rules are a guard against typos and unnamed commands, not against a hostile body. The real boundary for AWS is the IAM identity behind each profile. The owner should confirm that neither profile can make the writes of Requirement 7.4 (the IAM policy simulator does this without calling them).
- **The runbook lives in `/tmp`,** so a resumed session may find it gone. Task 1.3 can be repeated; the carried values are in the Record.
- **DF1 and DF3** of tasks.md are still open owner decisions.
- **The drill takes about two hours** and sends alarm emails to the Beta stage's notification address (Requirement 7.6).

## Carrying this into a skill

What to keep, change, and decide when the three files become one skill or power.

**Keep as the stable core.** The shape contract (items 1 to 8), the `unset` line, the stage and no-stage command templates, the commit sequence (`printf` → `rl_scan` ×2 → `rl_hash_ok && git commit -F`), the core function table, the carried-values table, the timeout table, the lessons table, and the deny rules for git pushes and stage files.

**Make spec-specific and load per spec.** The alarm, deployment-group, drill, translation, and mutation functions (`rl_alarm_*`, `rl_dg_check`, `rl_drill_*`, `rl_translate`, `rl_mutate`, `rl_events_order`). The rate-limit spec's `rl_live_*`, `rl_cleanup`, and `rl_q8`. The bucket-tag spec's bucket functions. The marker string, the package list, the message prefix, the ride-along regex, the logical IDs, and the stage rule `beta` ⇒ `STAGE_ID=beta`. All of these should come from a per-spec config file the runbook reads, not from function bodies.

**Rename once.** Replace `rl_` and `/tmp/rl0-0-8.*` with a neutral prefix and directory (for example `ad_` and `/tmp/ad-rb.*`), so the rules are written once and never name a version. The first two specs' rules then become redundant.

**Bundle the rules by capability** so an owner can grant each separately: `core` (commit, push `dev`, `test`, `beta`, read pipelines and builds), `aws-read-extra` (CloudWatch, CodeDeploy, CloudFormation events), `drill` (traffic and the forbidden-write denies), and `live-user` (Cognito and the Users table, from the rate-limit spec). The git, stage-file, and AWS-write denies belong to every bundle.

**Decide: one dispatcher or one rule per function.** A single `rl <function> <args>` rule shrinks the list to one entry. Because bodies are unparsed, it loses little real protection, but it also loses the "new name needs a person" signal and makes the model judge's refusals harder to trace. Per-function rules, as here, keep that signal.

**Add to the skill.**

- A preflight function that reads the permission file (agents may read it) and lists missing rules, so the run stops at task 1 instead of at the first prompt.
- A self-test that calls every function with fake values, as the rate-limit spec did for its Node helper, so a rule or a body error shows before a stage is touched.
- `rl_probe` as a standard first step, with the IAM actions each function needs listed next to it.
- A check that both stage files define the same variable names and that `STAGE_ID` and the `unset` line still agree (bucket-tag's `names_check`).
- A resume protocol: read the Record's carried values, `git log`, and the ticked tasks; recreate `<rb>` when missing.
- The starting-state check from "Known gaps" (branches level, ride-along clean for the next promotion) as part of task 1.

**Open questions for the skill.** Whether `approve-for-me` should stay on once every rule is proven; whether the runbook should move out of `/tmp` into a git-ignored project path (the rules would then name that path); and whether the stage-file variable list should live in one place that generates the `unset` line and its rule.
