# The PROD rollback alarm watches the whole function, not the version being shifted

> **Status**: Draft, 8 open questions
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `661cbea` on 2026-12-12 (UTC). The issue was written after the 2026-10-28 beta drill; `template.yml` has moved since (the alarm is now at L2295, not about L2115), but the alarm, the deployment preference, and the condition are unchanged. The working tree holds uncommitted work that is not this spec's: edits to `TODO.md` and to other specs' `tasks.md` and `VERIFICATION.md`, other specs' new `PLAN.md` files, and, by the end of this review, staged deletions and edits under `read-function/tests/unit/` from another agent. None touch files this plan changes, but the staged changes matter for committing (Section 6.5, step 3).

## 1. Summary

During a PROD shift (`beta`, `prod`), CodeDeploy stops and rolls back the Read function's `live` alias when `ReadLambdaErrorsAlarm` goes to `ALARM`. The alarm counts `Errors` for the whole function, needs at least 2 errors in a 15 minute period, and has never fired on real errors. The issue's three concerns hold: the signal mixes the old and the candidate version, it is too coarse for 3 minute steps, and it is untested against real errors.

Two findings change the shape of the fix. First, the issue's claim that a static alarm cannot name the changing `ExecutedVersion` is wrong: SAM's documented pattern sets that dimension to `!GetAtt ReadLambdaFunction.Version.Version`, so CloudFormation points the alarm at each new version as part of the deploy. A read-only probe on `test` confirmed that Lambda publishes `Errors` with exactly the `FunctionName`, `Resource` (`<fn>:live`), and `ExecutedVersion` dimensions such an alarm needs. Second, the issue does not say that Lambda `Errors` misses most code bugs here. The handler turns every exception into an HTTP 500 response, and the JSON-RPC router turns tool failures into HTTP 200 with a `-32603` error. Neither counts as a Lambda error. Only timeouts, out-of-memory, init or import failures, and runtime crashes do. Traffic on `beta` and `prod` is also too low for any metric alarm to see much during a 27 minute shift.

Recommended shape: add a version-scoped `Errors` alarm with a 60 second period and a threshold of more than 0, and make it the only alarm in the deployment group. Keep `ReadLambdaErrorsAlarm` as the function-wide notification alarm, because the dashboard uses it. Create the new alarm in every stage, with actions and deployment-group attachment in PROD only, so agents can verify on `test` that it watches a live metric. Spin off a PreTraffic smoke-test hook, which is the only option that catches handled failures and does not depend on traffic. Agents run and verify the change on `test` autonomously within the owner's limits (Section 6.5). The checks that need a PROD stage are human-only tasks (Section 6.6).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `ReadLambdaErrorsAlarm` is `AWS/Lambda` `Errors`, `Sum`, `FunctionName` only, `GreaterThanThreshold` 1, `Period` 900, `EvaluationPeriods` 1, `notBreaching`, action to `ReadLambdaErrorAlarmNotification`, created only when `CreateAlarms` | Confirmed, line drift | `application-infrastructure/template.yml:2295-2313` (issue said about L2115); topic at `:2316-2324`; `CreateAlarms` is `DeployEnvironment == PROD` at `:599`. The alarm dates from the seeding commit `234cdb4` (2026-02-21), not from a later decision |
| 2 | The deployment group lists this alarm, with automatic rollback on `DEPLOYMENT_STOP_ON_ALARM` | Confirmed | `template.yml:834-843` (`Fn::If CreateAlarms` around `!Ref ReadLambdaErrorsAlarm`). The beta and prod deployment groups were observed with that alarm and with auto rollback for `DEPLOYMENT_FAILURE`, `DEPLOYMENT_STOP_ON_ALARM`, `DEPLOYMENT_STOP_ON_REQUEST` (`../0-0-7-api-gateway-live-alias/VERIFICATION.md`, "Context" and "Prod stage results" check 4) |
| 3 | Concern 1: `FunctionName` aggregates every version and alias, so errors from the old version, `$LATEST`, or non-API callers count | Confirmed for the aggregation, partially for the sources | AWS documents `FunctionName` as the aggregate of all versions and aliases ([viewing metrics](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-view.html)). In practice the only invoker is the API through the alias: the function has one `Api` event (`template.yml:979-980`), and the unqualified `ReadLambdaPermission` (`:2126-2132`) is unused and scheduled for removal in v0.0.8 (`TODO.md`). `$LATEST` and non-API errors would need a manual invocation. The real mix during a shift is the old version and the candidate, which does hold in both directions |
| 4 | Concern 2: at 10% to the candidate, more than 1 error in 15 minutes may not trip before the shift moves on | Confirmed, and worse than stated | The threshold needs 2 errors in one 900 s window. Traffic is low: `test` had 6 to 166 invocations per day in the last 14 days (read-only probe, 2026-12-12); `prod` had 224 in the 24 hours before 2026-10-28 and none during its migration shift; `beta` had none during its shifts (`0-0-7` VERIFICATION). At 10% weight the candidate sees about 0 or 1 request per step. The PostDeploy verifier sends its traffic only after the shift, because CloudFormation waits for CodeDeploy (`0-0-7` VERIFICATION, ordering tables) |
| 5 | Concern 3: the 900 s period delays detection; the drill measured CodeDeploy's reaction, not the alarm's | Partially confirmed | The drill measured 3.5 s from a forced `ALARM` to the stop (`0-0-7` VERIFICATION, "Drill details"). The 900 s window spans five 3 minute steps. How soon CloudWatch reports a breach inside a 900 s period depends on its evaluation schedule, which I did not verify; the threshold and window matter more than that delay |
| 6 | Concern 4: no rollback from real errors on any stage; last `Errors` state change on beta and prod was 2026-03-16 | Confirmed for the first part, stale for beta | Prod's last state change was 2026-03-16 as of 2026-10-28. Beta's alarm changed on 2026-10-28 during the drill, by a forced `set-alarm-state`, not by errors (`0-0-7` VERIFICATION). Not re-checked: the `.env` describes `test` only |
| 7 | Deployed state: alarm `OK` with actions on beta and prod, none on test | Confirmed for test, unverifiable for beta and prod now | `test` is `TEST`, so `CreateAlarms` is false. Beta and prod were `OK` on 2026-10-28; a re-check needs PROD read access (human-only, Section 6.6) |
| 8 | `Invocations` is published with `Resource` = `<fn>:live` and `ExecutedVersion`; the drill saw `ExecutedVersion=48` and `=47` | Partially confirmed | The drill saw `ExecutedVersion=48` with 1 invocation; `=47` had no datapoints in the drill window (`0-0-7` VERIFICATION, "Which versions answered") |
| 9 | Whether `Errors` carries the same dimensions was not checked | Now confirmed on `test` | Read-only `aws cloudwatch list-metrics` on 2026-12-12 for `Errors` with `FunctionName` = `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction`: one `[FunctionName]` series, one `[FunctionName, Resource=<fn>:live]` series, and ten `[FunctionName, Resource=<fn>:live, ExecutedVersion=N]` series (for example N = 219 to 223). No `Resource` series without the `:live` qualifier. Lambda publishes `Errors` with value 0 for invocations without errors (daily sums of 0 on 7 days). Beta and prod are expected to match but were not checked |
| 10 | Option 1, alias-scoped alarm: check that `Resource=<fn>:live` is published for `Errors` | Feasible | Row 9. It excludes `$LATEST` but still mixes both versions during a shift |
| 11 | Option 2: `ExecutedVersion` changes every deploy, so a static alarm cannot name it; needs metric math or a hook | Not confirmed | SAM's safe-deployments reference defines `LatestVersionErrorMetricGreaterThanZeroAlarm` with dimensions `Resource` `${Fn}:live`, `FunctionName`, and `ExecutedVersion` `!GetAtt Fn.Version.Version`, period 60, threshold 0 ([SAM safe_lambda_deployments](https://github.com/aws/serverless-application-model/blob/develop/docs/safe_lambda_deployments.rst); [SAM gradual deployments guide](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html)). Every pipeline build publishes a new version (`buildspec.yml` timestamp step, `0-0-7` PLAN row 3), so the alarm moves with it. That the alarm updates before the alias update starts the shift is my reading of the dependency chain (alarm depends on the version; the deployment group names the alarm; the alias depends on the deployment group). It needs runtime confirmation (Section 6.5, push 2) |
| 12 | Option 3, error rate | Feasible, little value at this traffic | With 0 to a few requests per step, the rate equals the count. Metric math alarms work with CodeDeploy, which watches alarms by name |
| 13 | Option 4, pre or post-traffic hook, larger design | Confirmed as larger, with constraints the issue does not name | SAM's reference hook is named `CodeDeployHook_*` and needs `codedeploy:PutLifecycleEventHookExecutionStatus` and `lambda:InvokeFunction` on the target. CodeDeploy invokes the hook with `DeployRole` (`template.yml:199-203`, `:837`), which the pipeline stack provides; its permissions are not visible from this repository. With `ApiIsBehindCloudFront` true, a direct invocation without the origin secret is refused with 401 (`read-function/index.js:138-148`) |
| 14 | Option 5, shorter period and evaluation settings | Feasible | Period, threshold, and evaluation settings update in place ([AWS::CloudWatch::Alarm](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cloudwatch-alarm.html)) |
| 15 | Each new alarm costs a small monthly amount | Confirmed | $0.10 per standard-resolution alarm metric per month in US East ([CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)); `ARCHITECTURE.md:1058` says the same |
| 16 | Verify by repeating the beta drill with a deliberately failing candidate and synthetic traffic | Feasible only as a human task, and the candidate must fail in a way Lambda counts | Promotion to `beta` and the restore (`start-pipeline-execution`) are outside the agents' authority. A candidate whose failure is caught by the handler would not move any `Errors` alarm (new finding N1). The public tier allows 50 counted requests per hour per IP, which limits synthetic traffic |
| 17 | The restore procedure is in the admin-ops deployment guide | Confirmed | `docs/admin-ops/deployment/README.md:102` ("Recovering after a rolled-back deploy") |

New findings, not in the issue:

- **N1. Lambda `Errors` does not see handled failures.** AWS counts as `Errors` the exceptions the code throws out of the handler and the errors the runtime raises (timeouts, configuration errors) ([metric types](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html)). The handler catches every exception and returns HTTP 500 (`read-function/index.js:206-226`). The JSON-RPC router's catch-all returns HTTP 200 with `-32603` (`utils/json-rpc-router.js:362-371`), and a controller failure is also returned as HTTP 200 with `-32603` (`:466-477`). So any `Errors` alarm, whatever its dimensions, sees only timeouts, out-of-memory, init or import failures (for example a missing production dependency or layer module), and crashes. This was flagged as unchecked in the 0-0-7 PLAN, Section 7.
- **N2. Config errors are swallowed at init.** `config/index.js:99-101` logs and continues when `AppConfig.init` or `Cache.init` throws, so a bad configuration surfaces per request (as a 500), not as an init error.
- **N3. Alarm state survives a configuration update.** CloudWatch keeps an alarm's state when its definition is updated (PutMetricAlarm behavior; not re-verified here). If the version alarm is in `ALARM` because the current version is failing, a fix-forward deploy points the alarm at the new version, but the state stays `ALARM` until the next evaluation (about a minute). CodeDeploy might stop the fix in that window. Needs runtime observation; it cannot be tested safely on `test`.
- **N4. The dashboard depends on the existing alarm.** `template-dashboard.yml:225` builds an alarm-status widget from `${ReadLambdaErrorsAlarm}`. Its logical ID must stay.
- **N5. A guard test already scans alarms.** `read-function/tests/unit/architecture/origin-secret-template.test.js:496-503` (M3) fails if any alarm mentions `UnverifiedRequestCount` or `/Ingress`. The new alarm must not, and does not.

## 3. Current state

- **Deploy path.** `ReadLambdaFunction` has `AutoPublishAlias: live` and a `DeploymentPreference` that is enabled and gradual only when `IsProduction` (`template.yml:832-843`, default `Linear10PercentEvery3Minutes` at `:205-218`). SAM creates the CodeDeploy application and deployment group in every stage; `test` runs `CodeDeployDefault.LambdaAllAtOnce` with no alarm configured (`0-0-7` VERIFICATION, test check 4). API Gateway invokes `<fn>:live` since v0.0.7 (`template-openapi-spec.yml`, guarded by `openapi-integration-targets.test.js`).
- **Rollback path, proven once.** On 2026-10-28 a forced `ALARM` stopped a beta shift at 20%, CodeDeploy rolled back in 1.5 s, and the stack reached `UPDATE_ROLLBACK_COMPLETE` 39 s after the alarm. Retrying the Deploy stage then fails with `ChangeSetNotFound`; a new pipeline execution restores (`0-0-7` VERIFICATION, "Rollback drill" and "Restore"; `docs/admin-ops/deployment/README.md:102-110`).
- **Alarms in the stack.** PROD only: `ReadLambdaErrorsAlarm` (deployment group and email), `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, `DocIndexerErrorsAlarm`, each `FunctionName`- or `ApiName`-scoped (`template.yml:2295-2413`). None has an `AlarmName`; CloudFormation generates names from the stack name. `ARCHITECTURE.md:959-975` and the cost tables at `:1081-1181` describe four PROD alarms and none in TEST.
- **Why it is this way.** The alarm, its 900 s period, and the `CreateAlarms` condition came with the seeding commit `234cdb4`, apparently from the Atlantis starter (not re-verified). Until v0.0.7 the alarm guarded an alias nothing called (`0-0-7` PLAN, Decision 5 spun this issue off).
- **Docs describing the alarm.** `docs/admin-ops/deployment/README.md:84` (rollback bullet, says the alarm is not version-scoped) and `:115-135` ("Testing the rollback", uses the logical ID `ReadLambdaErrorsAlarm`); `docs/developer/gradual-deployment.md:5,53,61`; `ARCHITECTURE.md:955-975`; `docs/admin-ops/deployment/cloudformation-parameters.md:85`.
- **Tests.** No test asserts the alarm or the deployment preference. Architecture tests in `read-function/tests/unit/architecture/` already load `template.yml` with a CloudFormation YAML schema (`origin-secret-template.test.js:97-129`). New Lambda tests are `*.jest.mjs` and are discovered (`read-function/jest.config.js:4`; prune spec L5).

## 4. Review

### 4.1 Security

- **The rollback is a safety control, so its failure mode matters most.** With `TreatMissingData: notBreaching`, an alarm whose dimensions match no published metric stays `OK` forever and never stops a deploy. Nothing would show the mistake. Verification must prove that the alarm's exact dimension set receives datapoints (Section 6.5, check T4). This is the main reason to create the alarm on `test` (Q3).
- **Sensitivity is also a veto.** A threshold of more than 0 means one Lambda error on the candidate during a shift rolls the deploy back, including a security fix. An outside caller could try to cause a timeout on the candidate. The public rate limit (50 counted requests per hour per IP) and the documented `FunctionGradualDeploymentType=AllAtOnce` override for urgent fixes (`docs/admin-ops/deployment/README.md:80`) bound this. Real `Errors` are rare (0 on `test` in 14 days; prod's coarser alarm has not changed state since March). Q2 decides the trade-off.
- **Trust boundaries, IAM, data.** The request path, authentication, rate limiting, and input validation are unchanged. No new IAM for the alarm. The pipeline's CloudFormation role already creates alarms; an explicit `AlarmName` could meet a name-scoped policy, which the `test` deploy will show if Q3 is B. Alarm emails carry alarm and function names, no secrets. A PreTraffic hook (spin-off) would need the origin secret or a bypass, which is a security design of its own.
- **Verification secrets.** The owner's rules (D2, D3) govern every command. No step needs `TEST_MCP_API_KEY` (D6). AWS output that contains an ARN carries the account ID, so queries return only the needed fields and records mask what remains.
- **Disclosure.** This is an operational weakness, not an exploitable flaw. The issue and plan can stay in the public spec directory. Note only: `../0-0-7-api-gateway-live-alias/VERIFICATION.md` already holds the account ID and API IDs; later specs mask these.

### 4.2 Software engineering

- **Fit.** One new `AWS::CloudWatch::Alarm`, one changed `DeploymentPreference.Alarms` entry, following SAM's own pattern. No code change in the request path. The `:live` literal in the `Resource` dimension must match `AutoPublishAlias`; the guard test enforces it.
- **Naming.** New logical ID `ReadLambdaVersionErrorsAlarm` (PascalCase, purpose first, like its neighbours). AGENTS.md section 3.2 requires `Prefix-ProjectId-StageId-Resource` physical names, so the new alarm sets `AlarmName: !Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors'`. The existing alarms are left unnamed (renaming would replace them). Check the name with the Atlantis `validate_naming` tool during implementation.
- **Backward compatibility.** `ReadLambdaErrorsAlarm` keeps its logical ID, definition, and email action (dashboard, runbook commands). The deployment group's alarm list changes in place.
- **Tests.** A new `read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs` that reads `template.yml` with the same CloudFormation schema approach as `origin-secret-template.test.js`. Mutation checks before each push (Section 6.5). Nothing existing changes except that M3 keeps passing.
- **Docs.** The four places in Section 3, plus `CHANGELOG.md` under `v0.0.8 (unreleased)`, **Changed**, entry starting with `template.yml`.

### 4.3 Cloud engineering

- **Where it lands.** CloudWatch and CodeDeploy only. No API, compute, or data change.
- **IaC.** Add the alarm; change the Fn::If list in `DeploymentPreference.Alarms`. On PROD the deployment group updates in place before the alias update. On every deploy the alarm's `ExecutedVersion` changes in place (no replacement), ordered after the new version and before the alias update (row 11). On a stack rollback CloudFormation restores the previous dimension.
- **Detection timing.** With a 60 s period, Lambda metrics arriving within a minute or two of the invocation, and alarm evaluation each minute, a candidate error should show as `ALARM` within about 1 to 3 minutes, inside a 3 minute step. The function timeout is 15 s (`template-configuration.json`), so late-emitted error datapoints are not a concern. Not measured; the beta checks in Section 6.6 record it if errors occur.
- **What it cannot do.** It sees no handled failure (N1), and it sees nothing when the candidate gets no traffic, which is the normal case on `beta` and often on `prod`. The 100% step is not watched after CodeDeploy finishes. Those gaps are what a PreTraffic hook closes (spin-off S1).
- **Stages and cost.** One standard alarm, $0.10 per month per stage where it exists. Q3 B adds it to `test` (and to local `DEV` deploys) with actions disabled, against the AGENTS.md preference for no alarms outside PROD; the cost is small and it buys a real check.
- **Rollout and rollback.** `dev` to `test` by agents; `beta` and `main` by the owner. Revert is a git revert through the pipeline. The first PROD deploy with the change is itself guarded by the new alarm (the deployment group updates before the alias).
- **Runbook.** "Testing the rollback" must name the alarm that now gates the shift. Forcing the function-wide alarm would no longer stop a deploy if Q1 is A.

## 5. Gaps and observations

- The issue assumes a failing candidate produces Lambda errors. Most code bugs here do not (N1). The verification idea in the issue only works with an init failure, a timeout, or a crash.
- Low traffic makes every metric alarm weak during shifts. The issue's options 1, 2, 3, and 5 improve precision, not coverage.
- The issue does not decide whether the function-wide alarm stays in the deployment group (Q1), the threshold (Q2), or the stages (Q3).
- The owner's authority list names CloudWatch Logs and alarms. Verifying this change also needs CloudWatch metric reads and, ideally, CodeDeploy reads (Q5).
- Stale-`ALARM` behavior at the start of a fix-forward deploy (N3) is unobserved.
- `ARCHITECTURE.md` cost tables count four PROD alarms; they need a fifth, and a TEST row if Q3 is B.
- Line references in the issue have drifted (row 1).

## 6. Proposed approach

### 6.1 Template change (pending Q1, Q2, Q3)

1. Add `ReadLambdaVersionErrorsAlarm` to `template.yml` next to `ReadLambdaErrorsAlarm`:
   - `Namespace: AWS/Lambda`, `MetricName: Errors`, `Statistic: Sum`.
   - `Dimensions`: `FunctionName` `!Ref ReadLambdaFunction`; `Resource` `!Sub '${ReadLambdaFunction}:live'`; `ExecutedVersion` `!GetAtt ReadLambdaFunction.Version.Version`.
   - `Period: 60`, `EvaluationPeriods: 1`, `DatapointsToAlarm: 1`, `ComparisonOperator: GreaterThanThreshold`, `Threshold: 0` (pending Q2).
   - `TreatMissingData: notBreaching`, so a candidate with no traffic does not block a deploy.
   - `AlarmName: !Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors'`; `AlarmDescription` saying it gates the Read function's CodeDeploy shift and watches only the version being deployed.
   - Created in every stage (pending Q3). `ActionsEnabled: !If [CreateAlarms, true, false]`; `AlarmActions: !If [CreateAlarms, [!Ref ReadLambdaErrorAlarmNotification], !Ref AWS::NoValue]`, reusing the existing topic so no new email subscription needs confirming.
   - `>!`-style comments: why `notBreaching`, why the version dimension, why the handler's 500s are invisible to it (N1).
2. In `DeploymentPreference.Alarms`, list `!Ref ReadLambdaVersionErrorsAlarm` instead of `!Ref ReadLambdaErrorsAlarm`, still inside `Fn::If CreateAlarms` (pending Q1).
3. Leave `ReadLambdaErrorsAlarm`, its topic, the other alarms, and the dashboard unchanged.

### 6.2 Guard test

`application-infrastructure/src/lambda/read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs`, ESM, `@jest/globals`, reading `template.yml` with a CloudFormation YAML schema built the way `origin-secret-template.test.js` builds it (copied, since shared source directories are not allowed). Assertions:

- A1. `ReadLambdaVersionErrorsAlarm` exists, is `AWS::CloudWatch::Alarm`, and uses `AWS/Lambda` `Errors` `Sum`.
- A2. Its dimensions are exactly `FunctionName` (Ref `ReadLambdaFunction`), `Resource` (`${ReadLambdaFunction}:<alias>`), and `ExecutedVersion` (`GetAtt ReadLambdaFunction.Version.Version`), where `<alias>` equals `ReadLambdaFunction`'s `AutoPublishAlias`.
- A3. Period, evaluation, threshold, and missing-data settings match Section 6.1 (values per Q2).
- A4. Actions and `ActionsEnabled` are conditioned on `CreateAlarms` and point at `ReadLambdaErrorAlarmNotification` (per Q3).
- A5. `DeploymentPreference.Alarms` in the `CreateAlarms` branch lists exactly the version alarm (per Q1), and the other branch is `AWS::NoValue`.
- A6. `ReadLambdaErrorsAlarm` still exists with `Condition: CreateAlarms`, because the dashboard references it.

### 6.3 Documentation and changelog

- `docs/admin-ops/deployment/README.md`: the rollback bullet (`:84`) says the gating alarm watches only the candidate version, with a 60 s period, and does not see handled failures; "Testing the rollback" (`:115-135`) uses the new logical ID; a note on stale `ALARM` at the start of a fix-forward deploy (N3) and what to do (wait for `OK`, then start a new pipeline execution).
- `docs/developer/gradual-deployment.md` (`:5`, `:53`, `:61`): the same facts for developers, plus N1: a change that breaks a tool returns `-32603` and does not roll back; only crashes, timeouts, and init failures do.
- `ARCHITECTURE.md`: alarm table (`:965-975`), alarm list (`:959`), and cost tables (`:1081-1181`).
- `docs/admin-ops/deployment/cloudformation-parameters.md:85`: alarms column, if Q3 is B.
- `CHANGELOG.md`, `## v0.0.8 (unreleased)`, **Changed**: `template.yml: rollback alarm watches the version being shifted`, with what changed, who is affected (PROD stages), and that `ReadLambdaErrorsAlarm` remains for email. Repeat the version lookup in the final task.

### 6.4 Local verification before each push

- In `application-infrastructure/src/lambda/read-function`: check for running Jest processes first, then `timeout 300s npm run lint` and `timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` from the shell (never from inside a test). Record suite and test counts as the CodeBuild baseline.
- Mutation checks, each reverted with `git restore` on a file with no other uncommitted change: drop the `ExecutedVersion` dimension; change `:live` to `:prod`; set `Period` to 900; put `ReadLambdaErrorsAlarm` back in the deployment preference. Each must fail at least one assertion.
- Template translation: `sam validate --lint` from `application-infrastructure`, and translation of the real template with `aws-sam-translator` in a temporary virtual environment outside the repository (the 0-0-7 method), for `DeployEnvironment` `PROD` and `TEST`. Check that `ReadLambdaFunction.Version.Version` resolves to `Fn::GetAtt` on the generated version resource, that the deployment group's `AlarmConfiguration` names the new alarm in PROD, and that there is no dependency cycle.

### 6.5 Autonomous execution and verification

This section records D1 to D3 and D6. `requirements.md` and `tasks.md` must carry it forward unchanged in substance.

**Authority (D1).**

| Allowed without asking | Not allowed |
|------------------------|-------------|
| Commits on `dev`, staged by explicit paths, messages starting `0-0-8-version-scoped-rollback-alarms:` | `git add -A` or `git add .`; staging `TODO.md`, `.env`, `CHANGELOG.md` before the final task, or another spec's files |
| Fast-forwarding `test` to `dev` and pushing `dev` and `test` to `origin` | `beta`, `main`, the `github` remote, force pushes, rebase, amend, reset, or any rewrite of pushed history |
| Read-only AWS calls with `--profile "$PROFILE" --region "$REGION"`: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `filter-log-events`, `get-log-events`; `cloudwatch describe-alarms`, `describe-alarm-history`; `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resources` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack. Pending Q5: `cloudwatch list-metrics`, `get-metric-statistics`; `deploy get-deployment-group`, `list-deployments`, `get-deployment` | Any AWS call that creates, changes, starts, retries, stops, deletes, or deploys (including `set-alarm-state`, `start-pipeline-execution`, `retry-stage-execution`); SSM or Secrets Manager reads; anything on `beta` or `prod` |
| HTTPS requests to the test stage: at most two unkeyed `server/discover` POSTs to `MCP_ENDPOINT` per pipeline run | Keyed requests; any request to another stage |

**Secrets and the `.env` (D2, D3, D6).**

- Every command that needs a value loads `.env` itself: `set -a; . ./.env; set +a; <command>`. No separate `export NAME=value` commands. Tracing stays off; never `set -x`. Derived values (for example `PIPELINE_NAME="${PIPELINE_ARN##*:}"`) are set inside the same command.
- AWS CLI calls pass `--profile "$PROFILE" --region "$REGION"` and use `--query` to return only the fields a check needs. Version numbers are taken from ARNs in the shell (`${arn##*:}`) so the account ID is never printed.
- No `.env` value is printed, echoed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`. Records name variables, write built names as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction`, and write account IDs as `<account-id>`.
- If a variable is empty, skip the checks that need it and record the variable name. `NETWORK_STACK_NAME` was empty at review time; no check in this plan depends on the network stack, so only its `describe-stacks` status line is skipped.
- No step uses `TEST_MCP_API_KEY` (D6). Every check here works with unkeyed requests and the PostDeploy verifier's own keyed checks.
- HTTP response bodies go to `mktemp` files outside the repository and are deleted; only status codes are recorded.
- **Pre-commit scan** (revive requirements O2 and Requirement 11.6): before each commit, scan the lines the commit adds (`git diff --cached --no-renames`) and the message for the values of `TEST_MCP_API_KEY`, `PIPELINE_ARN`, the account ID in `PIPELINE_ARN`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`, as fixed strings, printing only the variable name and file of a match. On a match, do not commit; replace the value and scan again.

**Pushes (pending Q6).** Push 1 carries the template change and the guard test. Push 2 carries the documentation edits from Section 6.3 (not `CHANGELOG.md`). Every pipeline build publishes a new Lambda version, so push 2 is the deploy that shows the alarm moving from version N to N+1 before the alias update. The two planned pushes do not count toward the cap. The spec documents, `VERIFICATION.md`, and `CHANGELOG.md` are committed afterwards and pushed to `dev` only.

**Loop per push.**

1. **Idle check.** The newest execution of the pipeline in `PIPELINE_ARN` is not `InProgress` or `Stopping`. If it is, poll every 60 s for up to 30 minutes, then stop and report.
2. **Ride-along check.** After `git fetch origin`, `git diff --name-only origin/test dev` lists only this spec's files, files under `.kiro/specs/`, and `CHANGELOG.md`. Otherwise stop and report.
3. **Git.** If `dev` is behind `origin/dev`, `git merge --ff-only origin/dev`; if they have diverged, `git merge --no-ff` with a spec-prefixed message; never rebase. Before staging, `git diff --cached --name-only` must be empty: if the index already holds someone else's staged changes (it did during this review), stop and report; never unstage, stash, restore, or commit another agent's or the owner's work. Stage this spec's paths, check that `git diff --cached --name-only` lists only them, scan, commit. Then `git push origin dev`, check `git merge-base --is-ancestor origin/test dev`, and `git push origin dev:test`, which fast-forwards `test` without switching branches, so the owner's uncommitted edits in the working tree are never touched. Then `git fetch origin test:test` to fast-forward the local `test` ref. If `origin` rejects a push, stop and report; do not pull and retry.
4. **Sandbox fallback.** The agent sandbox refused `git push` in `0-0-8-pin-auth-page-cdn-script` (VERIFICATION deviation 6). If that happens, stop with the commits ready, write the exact commands (with variable names, not values) in `VERIFICATION.md`, and resume at step 5 after the owner or the owner's assistant pushes.
5. **Wait.** Find the execution whose `sourceRevisions[0].revisionId` is the pushed SHA (poll every 30 s for up to 5 minutes). Poll it every 60 s for up to 30 minutes until `Succeeded`, `Failed`, `Stopped`, or `Superseded`. On `Superseded`, record the replacing revision and stop.
6. **Read the Build log.** From `list-action-executions` and `batch-get-builds`, copy only the read-function `Processing` line, its lint line, and its `Test Suites:` and `Tests:` lines, which must equal the local baseline with 0 failed.
7. **Stack checks.**
   - T1. Application stack `UPDATE_COMPLETE`.
   - T2. Stack events: push 1 shows `ReadLambdaVersionErrorsAlarm` `CREATE_COMPLETE`. Push 2 shows its `UPDATE_COMPLETE` after the new `ReadLambdaFunctionVersion…` `CREATE_COMPLETE` and before `ReadLambdaFunctionAliaslive` `UPDATE_IN_PROGRESS`. This settles the ordering in row 11 for `test`.
   - T3 (Q3 B). `describe-alarms` for the alarm name built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID`: exactly the three dimensions, `ExecutedVersion` equal to the version number from the `ReadLambdaFunctionVersion…` physical ID (`describe-stack-resources`), `Period` 60, threshold per Q2, `ActionsEnabled` false, no `AlarmActions`, state `OK` or `INSUFFICIENT_DATA`.
   - T4 (Q3 B and Q5). After the PostDeploy stage, `get-metric-statistics` for `Errors` and `Invocations` on the alarm's exact dimension set over the run window returns at least one datapoint (`Invocations` greater than 0, `Errors` 0). This proves the alarm watches a published metric. The PostDeploy verifier's own requests supply the traffic.
   - T5 (Q5). `deploy get-deployment-group` on `test`: alarm configuration unchanged (disabled, empty), auto rollback unchanged. `list-deployments` and `get-deployment`: one `Succeeded` `LambdaAllAtOnce` deployment for the run.
8. **PostDeploy.** `[05-verify-deployment] INFO: Outcome: passed` and its core counts. Then one unkeyed `server/discover` POST to `MCP_ENDPOINT` returns 200. If the command guard blocks it (it blocked a keyed request in `0-0-8-pin-auth-page-cdn-script`, VERIFICATION deviation 5), record that and rely on the PostDeploy verifier's results and on T4; do not retry another way.
9. **On failure.** If the failure is caused by this change (guard test, lint, template validation, a stack event on the new alarm), fix on `dev`, repeat Section 6.4, and push again. At most 3 corrective pushes, then stop and report the execution IDs, the filtered log lines, and what was tried. A flake may be re-run once with an empty spec-prefixed commit, which counts toward the cap. A failure in code this spec does not touch is recorded and reported, not fixed.
10. **Record.** `VERIFICATION.md` in this spec directory: commit SHAs, execution IDs, times, stage and phase statuses, filtered log lines, T1 to T5 results, status codes, deviations, and the human-only checklist from Section 6.6 as unchecked boxes.

**What `test` can and cannot prove.** `test` is `TEST`: its deployment group runs `AllAtOnce` with no alarm configured, and today it creates no alarms at all. With Q3 B, `test` proves the template translates and deploys, the alarm resolves `ReadLambdaFunction.Version.Version`, follows each new version before the alias update, and watches a metric that receives datapoints. It cannot prove the PROD wiring: that the deployment group lists the new alarm, that the alarm's actions fire, that a full gradual shift completes without a false rollback, or that a real error rolls back. With Q3 A, `test` proves only that the stack still deploys and that the dimension set exists in `list-metrics`; everything about the alarm itself moves to the human-only list.

### 6.6 Tasks that need a human

| Task | Why it needs the owner |
|------|------------------------|
| Push `dev` and `test` if the sandbox refuses `git push`, then let the agent resume | Happened before; the agent cannot work around it |
| Promote `test` to `beta`, then `beta` to `main` | Outside the agents' authority (D1) |
| P1. On `beta` after the deploy: the deployment group's alarm configuration is enabled and lists the version alarm (and, per Q1, not the function-wide one); auto rollback unchanged | PROD stage, needs `beta` read access the `.env` does not give |
| P2. On `beta`: the alarm has `ActionsEnabled` true and the `ReadLambdaErrorAlarmNotification` action; `ExecutedVersion` equals the new version; state `OK` | Same |
| P3. On `beta`: the CodeDeploy deployment `Succeeded` with a full gradual shift and no rollback; stack events show the alarm updated before the alias; after PostDeploy, the alarm's exact metric has datapoints | First real PROD shift with the new alarm; also observes N3 if the alarm was in `ALARM` beforehand |
| P4. Repeat P1 to P3 on `prod` | PROD stage |
| P5. Real-error drill on `beta`, if Q7 chooses it | Needs a deliberately failing candidate through `test` and `beta`, synthetic traffic, and a restore with `start-pipeline-execution` |
| Update `TODO.md` for this spec | The file holds the owner's uncommitted edits; the final report suggests wording |
| File the spin-offs confirmed in Q8, and add any upstream finding to `../0-0-8-upstream-alias-integration-report/ISSUE.md` | The plan does not create issues or edit other specs |

The owner may instead give an agent read-only access to `beta` and `prod` for P1 to P4. That is a new grant; this plan does not assume it.

### 6.7 Upstream boundary

The pipeline template owns `DeployRole`, and the starter appears to be the source of the function-level alarm pattern. This plan does not propose edits to either. If a PreTraffic hook (S1) needs `DeployRole` to invoke a hook function whose name follows this repository's convention, or the starter's alarm should become version-scoped, those findings go into the upstream report spec, `../0-0-8-upstream-alias-integration-report/ISSUE.md` (Q8).

### Alternatives considered

| Alternative | Why not (as the default) |
|-------------|--------------------------|
| Alias-scoped alarm only (`Resource=<fn>:live`) | Still mixes the old version's errors into the candidate's signal during the shift |
| Shorter period on the existing function-wide alarm only | Fixes lag, not precision; old-version errors still roll back a fix |
| Error-rate metric math | Equals the count at this traffic level; more to get wrong |
| Rethrow from the handler so errors count | Changes the client contract (API Gateway would answer 502) to suit a metric |
| Embedded Metric Format "handled error" metric per version | Covers N1, but adds request-path code and a custom metric, and still needs traffic during the shift (Q4) |
| PreTraffic smoke hook now | Best coverage, but needs a new function, IAM, the origin-secret question, and the pipeline-owned `DeployRole` (S1) |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Guard test for the alarm and deployment preference | Include | Nothing guards the rollback wiring today | S | Low |
| Docs and runbook updates, including N1 and N3 | Include | The runbook names the alarm that gates the shift | S | Low |
| `ARCHITECTURE.md` alarm and cost tables | Include | Counts change | S | Low |
| S1. PreTraffic smoke-test hook that invokes the candidate version with `server/discover` and a cheap `tools/call` and fails on a non-200 or a JSON-RPC error | Spin off (Q8) | Only option that catches handled failures (N1) and works with no traffic; depends on `DeployRole` (upstream) and the ingress guard | L | Medium |
| S2. Upstream report: the starter's function-level 900 s alarm, and hook naming versus `DeployRole` permissions | Spin off into the existing upstream report spec (Q8) | Same pattern likely ships to other Atlantis apps; this repo does not edit upstream | S | None |
| S3. Version-scoped handled-error metric (EMF) | Spin off, or fold in if Q4 is B | Covers N1 for real traffic; useful with S1 | M | Low to medium |
| `Config.init` swallows init errors (N2) | Note only | Deliberate cache-data pattern; it changes how a bad config fails | S | Low |
| `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, `DocIndexerErrorsAlarm` keep 900 s or function scope | Note only | They are not in the deployment group | S | Low |
| `0-0-7` VERIFICATION.md holds the account ID and API IDs | Note only | Already public; later specs mask | S | Low |
| Remove `ReadLambdaPermission` (TODO.md, v0.0.8) | Note only | Separate TODO item; removing it also removes the last way an API Gateway call could reach `$LATEST` | S | Low |
| Alias-based dashboard widgets | Note only | Out of scope per the issue | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Wrong dimensions make the alarm silently permanent `OK` | Guard test A2; T3 and T4 on `test` (Q3 B, Q5); P2 and P3 on `beta` |
| One timeout on a healthy candidate rolls back a deploy, or a caller forces one | Q2 decides the threshold; rate limits; `AllAtOnce` override for urgent fixes; restore by new pipeline execution |
| Stale `ALARM` stops a fix-forward deploy (N3) | Documented operator response; observed in P3 if it happens |
| CloudFormation updates the alarm after the alias starts shifting, so the first minutes watch the old version | Ordering check T2 on `test` and P3 on `beta`; SAM documents this pattern |
| Teams assume the new alarm catches tool bugs | Docs state N1; S1 spin-off |
| Low traffic means no rollback even for a broken candidate | Stated in docs; S1 |
| Alarm on `test` against the PROD-only convention | Owner decides in Q3; actions disabled; $0.10 per month |
| An explicit `AlarmName` collides with a name-scoped pipeline policy | Visible on the `test` deploy (Q3 B) before any PROD stage |
| Agent leaks a `.env` value or the account ID | D2, D3, D6, pre-commit scan, `--query` and masking |
| The sandbox refuses `git push`, or the guard blocks a request | Fallbacks in Section 6.5 steps 4 and 8; human task in Section 6.6 |
| Another agent's staged changes are swept into this spec's commit | Empty-index check before staging and a path check before committing; stop and report instead of unstaging (Section 6.5, step 3) |
| Another agent's push supersedes the run, or other changes ride along | Idle check, ride-along check, stop on `Superseded` or rejection |
| Corrective pushes run out | Cap of 3, then stop and report |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Autonomous execution.** Agents execute the tasks without the owner's approval per step: commits on `dev`, fast-forwarding `test` to `dev`, pushing `dev` and `test` to `origin`, then monitoring the test deployment (CodePipeline, CodeBuild, CloudWatch Logs and alarms, CloudFormation describe calls for the application, pipeline, and network stacks) and HTTP and MCP requests to the test stage. Agents fix failures on `dev` and repeat, with at most 3 corrective pushes, polling every 60 s up to 30 minutes per execution, then stop and report. Nothing beyond `test`: no `beta` or `main`, no force push, no history rewrite, no AWS write, delete, start, retry, or deploy call. AWS access is read-only. Checks that need a PROD stage are human-only tasks (Section 6.6). Details in Section 6.5, which `requirements.md` and `tasks.md` must carry | Set by the owner |
| D2 | **The `.env`.** The git-ignored `.env` at the repository root describes the test instance and is safe to use read-only for monitoring. Its variables are `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY` | Set by the owner |
| D3 | **Loading values.** No separate `export NAME=value` commands. Each command that needs values loads `.env` itself: `set -a; . ./.env; set +a; <command>`, tracing off, never `set -x`, and passes `--profile "$PROFILE" --region "$REGION"` to the AWS CLI. Values are never printed, echoed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`; records name variables only. `TEST_MCP_API_KEY` never appears on a command line | Set by the owner |
| D4 | **No upstream edits.** This plan proposes no change to Atlantis platform templates, starters, or upstream-managed steering. Upstream findings go to `../0-0-8-upstream-alias-integration-report/ISSUE.md` | AGENTS.md section 2; the owner's scope rule |
| D5 | **Precedents reused.** The loop, limits, ride-along check, sandbox fallback, and pre-commit scan follow `0-0-8-revive-postdeploy-tests` (PLAN 6.6, 6.7, D2, D3; requirements 10, 11.6, O2) and `0-0-8-prune-tests-and-ensure-automation` (PLAN 6.10, L1). One change: `git push origin dev:test` replaces switching to `test`, so the working tree with the owner's uncommitted edits is never switched | Owner's instruction to reuse precedents; the working tree state at review time |
| D6 | **No use of `TEST_MCP_API_KEY`.** No check in this plan needs a keyed request: the version alarm's metric gets traffic from the PostDeploy verifier, whose keyed checks cover the keyed path, and the agent's health check is an unkeyed `server/discover` | Owner's rule 3 says to do without the key unless a need and a safe way exist; none is needed, and the command guard blocked a keyed request before |

## 10. Open questions and recommendations

### Q1. Which alarm gates the shift

**Why it matters:** decides whether errors from the old version can still roll back a candidate, and what A5 and the runbook say.
**Options:**
- **A. Version alarm only.** The deployment group lists only `ReadLambdaVersionErrorsAlarm`. `ReadLambdaErrorsAlarm` stays for email and the dashboard. A failing old version no longer blocks the deploy that fixes it.
- **B. Version alarm and the function-wide alarm.** Either stops the shift. Keeps today's behavior as a backstop, but keeps the false-rollback path from concern 1.
- **C. Alias-scoped alarm (`Resource=<fn>:live`) only.** Simpler dimensions, no per-deploy update, but mixes both versions.
- **D. Other.**
**Recommendation:** A. It is SAM's documented pattern, it removes the false-rollback path, and the function-wide alarm keeps its notification role.
**Answer:** _pending_

### Q2. Sensitivity of the version alarm

**Why it matters:** trades detection of a broken candidate against rollbacks from a single stray error.
**Options:**
- **A. More than 0 errors in one 60 s period** (`Threshold 0`, 1 of 1). One error on the candidate stops the shift within about 1 to 3 minutes.
- **B. At least 2 errors within 5 minutes** (60 s period, `Threshold 0`, 2 of 5 datapoints). Fewer stray rollbacks, but at this traffic a broken candidate often never reaches 2.
- **C. Keep 900 s and more than 1.** Today's settings on the new dimensions.
- **D. Other.**
**Recommendation:** A. Lambda errors here are rare (0 on `test` in 14 days), the candidate sees very little traffic, and a stray rollback costs one new pipeline execution. The veto risk is bounded by the rate limit and the `AllAtOnce` override.
**Answer:** _pending_

### Q3. Stages for the version alarm, and what `test` can verify

**Why it matters:** with the alarm PROD-only, agents cannot verify the alarm itself on `test`; every alarm check becomes a human task.
**Options:**
- **A. PROD only**, like today (`Condition: CreateAlarms`). No cost on `test`; `test` proves only that the stack deploys.
- **B. Every stage, with actions and deployment-group attachment in PROD only.** About $0.10 per month on `test` (and on local `DEV` deploys). Agents verify T3 and T4 on `test`: the alarm exists, follows each version, and watches a metric that receives datapoints.
- **C. Every stage, and attached to `test`'s deployment group too.** Also exercises the wiring, but `test` deploys `AllAtOnce`, so it proves little more and could block `test` deploys.
- **D. Other.**
**Recommendation:** B. The most likely silent failure is a dimension mismatch, and B is the only option that lets an agent catch it before a PROD stage. It departs from the PROD-only alarm convention for one inert alarm.
**Answer:** _pending_

### Q4. Handled failures that Lambda `Errors` cannot see

**Why it matters:** the handler and router turn code bugs into HTTP 500 or JSON-RPC `-32603` responses, so no `Errors` alarm rolls them back (N1).
**Options:**
- **A. Document the limit here and spin off a PreTraffic smoke-test hook (S1).** This spec stays a small template change.
- **B. Also add a version-scoped handled-error metric in this spec**, emitted in Embedded Metric Format from the handler's catch block and the router's catch-alls, with its own alarm in the deployment group. Covers real traffic only, touches the request path, adds tests.
- **C. Do nothing beyond the version alarm** and say nothing in the docs.
- **D. Other.**
**Recommendation:** A. At `beta` and `prod` traffic levels a metric sees almost nothing during a shift, so B adds request-path code for little gain; a PreTraffic hook covers both handled failures and the no-traffic case.
**Answer:** _pending_

### Q5. Read-only AWS calls beyond the listed services

**Why it matters:** checks T4 and T5 need CloudWatch metric reads and CodeDeploy reads, which the owner's list (CodePipeline, CodeBuild, CloudWatch Logs and alarms, CloudFormation describe) does not name.
**Options:**
- **A. Allow** `cloudwatch list-metrics` and `get-metric-statistics`, and `deploy get-deployment-group`, `list-deployments`, `get-deployment`, all read-only and for the test stage only.
- **B. Allow the CloudWatch metric reads only.** T5 becomes a human check.
- **C. Allow neither.** T4 and T5 become human checks; `test` verification rests on T1 to T3.
- **D. Other.**
**Recommendation:** A. All five are reads on the test stage, and T4 is the check that proves the alarm is not silently blind. (The planning probe in row 9 used `list-metrics` once, read-only.)
**Answer:** _pending_

### Q6. Planned pushes to `test`

**Why it matters:** the alarm's per-deploy update and its ordering before the alias can only be seen on a second deploy after the alarm exists.
**Options:**
- **A. Two planned pushes.** Push 1: template and guard test. Push 2: the documentation edits. Push 2's deploy shows the alarm moving from N to N+1 before the alias update (T2). Neither counts toward the cap.
- **B. One push** with everything. The update ordering is first observed on the next unrelated deploy, or on `beta` (P3).
- **C. Other.**
**Recommendation:** A. It costs one more pipeline run of about 8 minutes and settles row 11 on `test` instead of on a PROD stage.
**Answer:** _pending_

### Q7. Real-error rollback drill

**Why it matters:** the issue asks for a drill with a deliberately failing candidate; only a PROD stage can show it, and it needs owner actions.
**Options:**
- **A. No drill in this spec.** Rely on SAM's documented pattern, the forced-state drill from v0.0.7, and P1 to P3, which prove the alarm watches the candidate's live metric. Revisit with S1.
- **B. Owner-run drill on `beta`.** A throwaway commit that fails at module load (counted as a Lambda error), promoted through `test` (where it breaks the stage until reverted) to `beta`, synthetic traffic during the shift within the rate limit or with a keyed account, then revert and restore with a new pipeline execution. Proves a real rollback; costs a broken `test` stage, about an hour of owner time, and alarm emails.
- **C. Defer the drill to the S1 hook spec**, where a failing PreTraffic check gives a deterministic drill without traffic.
- **D. Other.**
**Recommendation:** A, with C as the follow-up. B mostly re-proves CodeDeploy's reaction, which the v0.0.7 drill already showed; what is new here is the alarm's metric, and P2 and P3 check that without breaking a stage.
**Answer:** _pending_

### Q8. Spin-off dispositions

**Why it matters:** keeps this spec small without losing the larger fixes.
**Options:**
- **A. As listed:** S1 (PreTraffic smoke-test hook) becomes a new issue in this repository; S2 (starter alarm pattern, and hook naming versus `DeployRole`) is added as a finding to `../0-0-8-upstream-alias-integration-report/ISSUE.md` by the owner or in that spec; S3 (handled-error EMF metric) is folded into S1's issue as an option, unless Q4 is B; the note-only items stay notes.
- **B. Drop S1 and S3**; only S2 goes upstream.
- **C. Other.**
**Recommendation:** A. S1 is the fix for the gaps this spec cannot close, and S2 belongs with the other upstream findings.
**Answer:** _pending_
