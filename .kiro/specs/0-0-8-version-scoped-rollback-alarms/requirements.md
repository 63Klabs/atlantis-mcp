# Requirements Document

## Introduction

**During a PROD shift, CodeDeploy rolls the Read function back on the errors of the version being deployed, not on the errors of the whole function.** Today the Read function's deployment group gates on `ReadLambdaErrorsAlarm`, which counts `Errors` for every version together, needs at least 2 errors in a 15 minute period, and has never fired on real errors. This feature adds `ReadLambdaVersionErrorsAlarm`, which watches only the version CloudFormation just published (60 second period, more than 0 errors). The alarm is inert in TEST, and in PROD it is the only alarm in the deployment group. The feature also adds a guard test for the wiring and updates the runbook and architecture documents. Agents verify it on `test` and `beta`, including a real-error rollback drill on `beta`, without the owner. `prod` receives the change when the maintainer merges the finished release, which is outside this spec.

See [ISSUE.md](ISSUE.md) for the problem report and [PLAN.md](PLAN.md) for the evidence, the review, and the locked decisions D1 to D8 and Q1 to Q12 (PLAN.md Section 9). The plan is locked. ISSUE.md is background; PLAN.md is the source of truth where they differ. PLAN.md Sections 6.5 and 6.6 are carried forward here unchanged in substance, as PLAN.md requires.

### Guiding constraints

1. **Environment, not stage.** The template decides by `DeployEnvironment` only, with the conditions it already has (`IsNotDevelopment`, `CreateAlarms`, `IsProduction`). No new parameter, no new condition, no logic on `StageId` (Q10). `beta` and `prod` get the same wiring because both are PROD (Q9).
2. **The candidate's own errors gate the shift.** In PROD the deployment group lists only the Version alarm. The Function-wide alarm stays for email and the dashboard and no longer stops a deploy (Q1).
3. **A silent alarm is the worst failure.** With `TreatMissingData: notBreaching`, an alarm whose dimensions match no published metric stays `OK` forever. The guard test, the `test` checks, the `beta` checks, and the drill each prove that the alarm watches a metric that receives datapoints.
4. **State the limit.** Lambda `Errors` sees timeouts, out-of-memory, init or import failures, and crashes. It does not see the handler's HTTP 500 responses or the JSON-RPC `-32603` results (PLAN.md N1). The documentation says so, and the PreTraffic hook that would close the gap is a spin-off (Q4, S1).
5. **Agents work on `dev`, `test`, and `beta` only.** No push to `main`, no `prod` read, no AWS write, no force push, no history rewrite (D1). `beta` is restored after the drill through git only (Q12).
6. **One stage file per command.** Each command clears every stage variable, then loads `.env-test` or `.env-beta`, never both. No value from either file is printed, logged, committed, or recorded (D2, D3, D7).
7. **Precedents reused.** The loop, limits, ride-along check, sandbox fallback, and pre-commit scan follow `0-0-8-revive-postdeploy-tests` and `0-0-8-prune-tests-and-ensure-automation`, with `git push origin dev:test` and `git push origin test:beta` so the working tree is never switched (D5).
8. **Existing conventions.** `AGENTS.md` (naming in section 3.2, documentation in section 9), workspace test rules (Jest `*.jest.mjs`, the Jest binary called directly from a shell, never `npm test` from inside a test), `>!` security comments, 2-space indentation, the Markdown and JSDoc documentation standards, and the application changelog convention.

### Decisions carried forward from PLAN.md, and the owner's answers

D1 to D8 and Q1 to Q12 are PLAN.md Section 9. OP1 and OP2 are the owner's answers (2026-12-12) to the two open points raised while writing these requirements.

| # | Decision | Requirements |
|---|----------|--------------|
| D1 | Autonomous execution on `test` and `beta`: commit and push `dev`, fast-forward `test` and `beta` in order, read-only AWS on both stages; never `main`, no `prod` reads, no force push or rewrite, no AWS write (including `deploy stop-deployment` after a drill stop); alarms on `test` and `beta` may be triggered; at most 3 corrective pushes across both stages | 7, 9, 10, 11, 14 |
| D2 | Stage files `.env-test` and `.env-beta` replace `.env`; variable names as listed in PLAN.md D2 | 8 |
| D3 | Each command loads the file of the stage it targets inside the same command, tracing off, no separate exports, never both files; the pre-commit scan covers both files | 8, 9 |
| D4 | No edit to Atlantis platform templates, starters, or upstream-managed steering; upstream findings go to the Upstream report | 17, 18 |
| D5 | Precedents reused, with `git push origin dev:test` and `git push origin test:beta`, and the scan run once per stage file | 8, 9, 10, 11 |
| D6 | No use of `TEST_MCP_API_KEY`, `BETA_MCP_API_KEY`, or `AGENT_TEST_EMAIL` | 8, 10, 11, 13 |
| D7 | Every stage command first unsets all fourteen Stage variables, then loads one file | 4, 8 |
| D8 | Cognito permission on the test user pool exists, but this spec makes no Cognito call | 8, 18 |
| Q1 | In PROD the deployment group lists only the Version alarm; the Function-wide alarm stays for email and the dashboard | 2, 3, 5 |
| Q2 | More than 0 errors in one 60 s period, 1 of 1 | 1, 3 |
| Q3 | The Version alarm exists in TEST without actions and outside the deployment group, and in PROD with actions; not in DEV | 1, 2, 3 |
| Q4 | Document the handled-failure limit (N1) and spin off S1 | 5, 17 |
| Q5 | Read-only `cloudwatch list-metrics`, `get-metric-statistics`, and `deploy get-deployment-group`, `list-deployments`, `get-deployment` on `test` and `beta` | 7 |
| Q6 | Two planned pushes to `test` (template and guard test; documentation), neither counting toward the cap | 9 |
| Q7 | The agent runs the real-error rollback drill on `beta` | 12, 13, 14 |
| Q8 | S1 becomes a new issue drafted by the agent and filed by the owner; S2 is a finding in the Upstream report, written in the final task; S3 is folded into S1 | 16, 17 |
| Q9 | `beta` and `prod` both behave as PROD | 1, 2 |
| Q10 | The template keeps only DEV, TEST, and PROD conditions; guard test A7 enforces it | 1, 2, 3 |
| Q11 | The drill commit and its revert stay in history; the agent runs the completion check before reporting the spec complete; the merge to `main` is the maintainer's | 15, 16 |
| Q12 | After a drill stop the agent restores `beta` through git only, once the beta pipeline is idle and the Version alarm is `OK` | 7, 14 |
| OP1 | Owner's answer (2026-12-12), option A: check `AlarmName` by hand against `AGENTS.md` section 3.2 and record the result; no call to the Atlantis `validate_naming` tool or any MCP tool, because the configured server may be this application's own stage and a `tools/call` would be a keyed request (D1, D6) | 1, 16 |
| OP2 | Owner's answer (2026-12-12), option A: the Guard test imports from `@jest/globals`, which resolves through `jest`'s own dependency; no change to the Read function package's `package.json` or lockfile | 3, 18 |

### Differences from PLAN.md

None found. On `dev` at `3e93dfe` on 2026-12-12, the cited lines match the plan: the conditions at `template.yml:590`, `:594`, `:599`; `AutoPublishAlias: live` at `:832` and `DeploymentPreference.Alarms` at `:838-842`; `ReadLambdaErrorsAlarm` at `:2295` and `ReadLambdaErrorAlarmNotification` at `:2316`; `template-dashboard.yml:3` and `:225`; the `require` lines at `read-function/index.js:21-28` and `Config.init()` at `:34`; and the documentation lines listed in Requirement 5.

### Reconciled in these requirements

PLAN.md leaves these points implicit or states them slightly differently in two places. The requirements take the stricter reading. Each is recorded so it can be struck.

- **T1 to T5 on every `test` run.** Drill step 3 lists T1, T3, T4, and the PostDeploy step for the drill commit's `test` run, while beta gate step 1 requires T1 to T5 for the commit `beta` will receive. Requirement 10 requires T1 to T5 on every `test` run, with T2 in its update form for every run after push 1.
- **Mutation checks need a committed change.** PLAN.md Section 6.4 restores each mutation with `git restore` on a file with no other uncommitted change. So the change under test is committed locally before the mutation checks and pushed after them (Requirement 4.4).
- **All of Section 6.4 before every push to `test`.** Including corrective pushes, the drill commit, and its revert (Requirement 4.1).

### Additions beyond PLAN.md

- **The Guard test must show in the Jest output.** It is the first `*.jest.mjs` file in any Lambda package, so Requirement 3.9 requires a `PASS` line for it locally and in the Build log.
- **Documentation check without edits.** Requirement 5.6 confirms that `DEPLOYMENT.md` and `docs/end-user` describe nothing this change alters, and records it, as `AGENTS.md` section 9 asks.

## Glossary

- **System**: This feature as a whole: the template change, the Guard test, the documentation and changelog entries, the Upstream report finding, and the verification on `test` and `beta`.
- **Version alarm**: the new `ReadLambdaVersionErrorsAlarm` in `application-infrastructure/template.yml`.
- **Function-wide alarm**: the existing `ReadLambdaErrorsAlarm` (`template.yml:2295`).
- **Notification topic**: the existing `ReadLambdaErrorAlarmNotification` SNS topic (`template.yml:2316`).
- **Deployment group**: the CodeDeploy deployment group SAM creates for `ReadLambdaFunction` from its `DeploymentPreference`.
- **Shift**: CodeDeploy's move of the `live` alias from the previous version to the Candidate, gradual in PROD (`Linear10PercentEvery3Minutes` by default) and all at once in TEST.
- **Candidate**: the Lambda version published by the deploy in progress.
- **Read function package**: `application-infrastructure/src/lambda/read-function/`.
- **Guard test**: the new `application-infrastructure/src/lambda/read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs`.
- **Test stage**, **Beta stage**, **Prod stage**: the `test` (`DeployEnvironment` `TEST`), `beta` (`PROD`), and `prod` (`PROD`) stages, deployed from the `test`, `beta`, and `main` branches.
- **Test file**, **Beta file**: the git-ignored `.env-test` and `.env-beta` at the repository root.
- **Stage variables**: `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY`, `BETA_MCP_API_KEY`, `AGENT_TEST_EMAIL`. Referred to by name only.
- **Clean load**: the prefix `unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a;` (or the same with `./.env-beta`), run in the same command as the step that needs the values.
- **Test pipeline**, **Beta pipeline**: the CodePipeline named by the last segment of `PIPELINE_ARN` in the Test file or the Beta file (`PIPELINE_NAME="${PIPELINE_ARN##*:}"`).
- **Execution for a push**: the pipeline execution whose `sourceRevisions[0].revisionId` equals the pushed SHA.
- **Push 1**, **Push 2**: the two planned pushes to `test` (Requirement 9). **Promotion**: a push of `test` to `beta`. **Corrective push**: any push to `test` or `beta` beyond the planned ones that fixes a failure caused by this change, or re-runs a flake.
- **Drill commit (D)** and **Revert commit (R)**: the commit that adds the drill code to `read-function/index.js` and the commit that reverts it (Requirement 12).
- **Marker**: the text `ROLLBACK-DRILL-0-0-8`.
- **This spec's files**: `application-infrastructure/template.yml`, the Guard test, `application-infrastructure/src/lambda/read-function/index.js` (D and R only), the documents in Requirement 5, `CHANGELOG.md`, and the files in this spec directory. In the final task only, also the Upstream report.
- **Upstream report**: `.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md`.
- **Record**: `VERIFICATION.md` in this spec directory.
- **Owner**: the repository owner. **Maintainer**: the person who merges the finished release from `dev` through to `main`. **Implementing agent**: the agent that executes `tasks.md`.

## Requirements

### Requirement 1: Version-scoped alarm

**User Story:** As an operator of a PROD stage, I want an alarm that counts only the Candidate's Lambda errors, so that a failing Candidate is stopped within a shift step and a healthy one is not rolled back because of the previous version's errors.

#### Acceptance Criteria

1. THE System SHALL add `ReadLambdaVersionErrorsAlarm` of type `AWS::CloudWatch::Alarm` to `template.yml`, directly after the Function-wide alarm and its Notification topic or directly before them, with `Condition: IsNotDevelopment` (`template.yml:594`), so the alarm exists in TEST and PROD and not in DEV.
2. THE Version alarm SHALL use `Namespace: AWS/Lambda`, `MetricName: Errors`, and `Statistic: Sum`.
3. THE Version alarm SHALL have exactly three dimensions: `FunctionName` with `!Ref ReadLambdaFunction`; `Resource` with `!Sub '${ReadLambdaFunction}:live'`; and `ExecutedVersion` with `!GetAtt ReadLambdaFunction.Version.Version`.
4. THE Version alarm SHALL use `Period: 60`, `EvaluationPeriods: 1`, `DatapointsToAlarm: 1`, `ComparisonOperator: GreaterThanThreshold`, `Threshold: 0` (Q2), and `TreatMissingData: notBreaching`, so a Candidate with no traffic does not block a deploy.
5. THE Version alarm SHALL set `AlarmName: !Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors'` (`AGENTS.md` section 3.2) and an `AlarmDescription` that says it gates the Read function's CodeDeploy shift in PROD, is inert in TEST, and watches only the version being deployed. THE Implementing agent SHALL check the name by hand against the `Prefix-ProjectId-StageId-Resource` pattern in `AGENTS.md` section 3.2 (`Resource` in PascalCase) and record the result in the Record. IT SHALL NOT call the Atlantis `validate_naming` tool or any other MCP tool for this check; T3 (Requirement 10) shows the name the stack actually creates (OP1).
6. THE Version alarm SHALL set `ActionsEnabled: !If [CreateAlarms, true, false]` and `AlarmActions: !If [CreateAlarms, [!Ref ReadLambdaErrorAlarmNotification], !Ref AWS::NoValue]`, so actions are on in PROD, off in TEST, and refer to the Notification topic only where `CreateAlarms` creates it. No new email subscription SHALL be added.
7. THE Version alarm SHALL carry `# >!` comments that say why `TreatMissingData` is `notBreaching`, why the `ExecutedVersion` dimension is used, that the handler's HTTP 500 responses and JSON-RPC `-32603` results are not Lambda errors and do not trip it (N1), and why it exists without actions in TEST (Q3).
8. THE System SHALL NOT add a template parameter, a condition, a condition on `StageId`, or a change to `template-configuration.json` (Q10).

### Requirement 2: Deployment group gates on the Version alarm

**User Story:** As an operator, I want the PROD deployment group to stop a shift only on the Candidate's errors, so that `beta` and `prod` both roll back for the right reason (Q1, Q9).

#### Acceptance Criteria

1. IN `ReadLambdaFunction`'s `DeploymentPreference.Alarms` (`template.yml:838-842`), THE System SHALL keep the single `Fn::If` on `CreateAlarms` and change only the alarm it lists, so the true branch is `- - !Ref ReadLambdaVersionErrorsAlarm` and the false branch stays `- - !Ref 'AWS::NoValue'`.
2. THE resulting wiring SHALL be:

   | Environment | Stacks | Version alarm | Actions | `DeploymentPreference.Alarms` |
   |-------------|--------|---------------|---------|-------------------------------|
   | `DEV` | local deploys only | not created | n/a | none (unchanged) |
   | `TEST` | `test` | created | disabled, no `AlarmActions` | none (unchanged) |
   | `PROD` | `beta` and `prod` | created | enabled, the Notification topic | the Version alarm only |

3. THE System SHALL NOT change `DeploymentPreference.Enabled`, `Type`, or `Role`, `AutoPublishAlias`, the Function-wide alarm (its logical ID, definition, `Condition: CreateAlarms`, and alarm action), the Notification topic, `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, `DocIndexerErrorsAlarm`, or `template-dashboard.yml` (N4). The existing alarms SHALL stay without an `AlarmName`.
4. THE change SHALL keep every resource that guard test M3 (`origin-secret-template.test.js:496-503`) scans free of `UnverifiedRequestCount` and `/Ingress` (N5).

### Requirement 3: Guard test for the rollback wiring

**User Story:** As a maintainer, I want a test that fails when the alarm, its conditions, or the deployment preference drift, so that a wrong dimension or a stage-specific condition cannot silently disable the rollback.

#### Acceptance Criteria

1. THE System SHALL add the Guard test as an ESM file that imports from `@jest/globals`, which resolves through `jest`'s own dependency, with no change to the Read function package's `package.json` or lockfile (OP2), reads `template.yml` from disk, and parses it with a CloudFormation YAML schema built the way `origin-secret-template.test.js:90-129` builds it (`buildCfnSchema` and a `loadTemplate` that throws when the file is missing). THE schema code SHALL be copied into the Guard test, not imported from the other test.
2. **A1.** THE Guard test SHALL assert that `ReadLambdaVersionErrorsAlarm` exists, is `AWS::CloudWatch::Alarm`, and uses `AWS/Lambda` `Errors` `Sum`.
3. **A2.** THE Guard test SHALL assert that the Version alarm's dimensions are exactly `FunctionName` (`Ref` `ReadLambdaFunction`), `Resource` (`${ReadLambdaFunction}:<alias>`), and `ExecutedVersion` (`GetAtt` `ReadLambdaFunction.Version.Version`), where `<alias>` equals `ReadLambdaFunction`'s `AutoPublishAlias`.
4. **A3.** THE Guard test SHALL assert `Period` 60, `EvaluationPeriods` 1, `DatapointsToAlarm` 1, `GreaterThanThreshold`, `Threshold` 0, and `TreatMissingData` `notBreaching`.
5. **A4.** THE Guard test SHALL assert, for TEST, that the Version alarm's `Condition` is `IsNotDevelopment` and that `IsNotDevelopment` is defined as `DeployEnvironment` not equal to `DEV`; and, for PROD, that `ActionsEnabled` is `Fn::If [CreateAlarms, true, false]`, that `AlarmActions` is `Fn::If [CreateAlarms, [Ref ReadLambdaErrorAlarmNotification], AWS::NoValue]`, and that `CreateAlarms` is defined as `DeployEnvironment` equal to `PROD`.
6. **A5.** THE Guard test SHALL assert that `DeploymentPreference.Alarms` is one `Fn::If` on `CreateAlarms` whose true branch lists exactly `ReadLambdaVersionErrorsAlarm` and whose false branch is `[AWS::NoValue]`, and that the Function-wide alarm appears in neither branch (Q1).
7. **A6.** THE Guard test SHALL assert that the Function-wide alarm still exists with `Condition: CreateAlarms` and an alarm action on `ReadLambdaErrorAlarmNotification` (N4, Q1).
8. **A7.** THE Guard test SHALL assert that every condition the Version alarm and `DeploymentPreference.Alarms` use (`IsNotDevelopment`, `CreateAlarms`), followed through any nested `Condition`, references no parameter except `DeployEnvironment`, so a condition on `StageId` or on a new parameter fails the test (Q10).
9. THE Guard test SHALL be collected by the existing `testMatch` in `read-function/jest.config.js:4`, SHALL show as a `PASS` line in the local Jest run and in the Build log, SHALL read no network, SHALL start no child process, SHALL pass `npm run lint`, and SHALL carry JSDoc on each helper and `>!` comments where a check protects the rollback.
10. THE System SHALL NOT change any existing test, and every existing suite in the Read function package SHALL still pass, including M3.

### Requirement 4: Local verification before each push

**User Story:** As the owner, I want every push to `test` proven locally first, so that the pipeline runs show only what each push is meant to show.

#### Acceptance Criteria

1. BEFORE every push to `test` (Push 1, Push 2, each Corrective push, D, and R), THE Implementing agent SHALL run all of criteria 2 to 6.
2. IN the Read function package, THE Implementing agent SHALL check for running Jest processes first (`ps aux | grep -E "jest" | grep -v grep`), leave other agents' processes alone, then run `timeout 300s npm run lint` and `timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` from the shell, and SHALL record the suite and test counts as the baseline for the Build log. No test SHALL call `npm test` or start a test runner.
3. THE Implementing agent SHALL apply each of these mutations alone, run the Guard test, confirm at least one assertion fails, and restore the file with `git restore`:
   1. drop the `ExecutedVersion` dimension;
   2. change `:live` to `:prod` in the `Resource` dimension;
   3. set `Period` to 900;
   4. set the Version alarm's `Condition` to `CreateAlarms`;
   5. set `ActionsEnabled` to `true` without the `Fn::If`;
   6. list the Function-wide alarm instead of the Version alarm in `DeploymentPreference.Alarms`;
   7. list both alarms there;
   8. change the Version alarm's `Condition` to a new condition on `StageId`.
4. EACH mutation SHALL be made on a file with no other uncommitted change, so the change under test SHALL be committed locally before the mutation checks. AFTER restoring, lint and Jest SHALL pass again and `git status` SHALL show no change to the mutated file.
5. FROM `application-infrastructure`, `sam validate --lint` SHALL pass.
6. THE Implementing agent SHALL translate the real template with `aws-sam-translator` in a temporary virtual environment outside the repository, for two parameter sets, each in its own command with a Clean load of only its own file (D7): `DeployEnvironment` `TEST` with `STAGE_ID` from the Test file, and `DeployEnvironment` `PROD` with `STAGE_ID` from the Beta file. THE PROD set stands for `prod` as well, because the conditions do not read `StageId` (A7). FOR each set the output SHALL show: the Version alarm exists; `ActionsEnabled` resolves false with no `AlarmActions` in TEST and true with the Notification topic in PROD; `ReadLambdaFunction.Version.Version` resolves to `Fn::GetAtt` on the generated version resource; the Deployment group's `AlarmConfiguration` is absent in TEST and lists only the Version alarm in PROD; and there is no dependency cycle.
7. Translation output SHALL go to `mktemp` files outside the repository that are deleted afterwards. Only the results in criterion 6 SHALL be recorded, in the Record.

### Requirement 5: Documentation

**User Story:** As an operator or developer, I want the runbook and guides to name the alarm that gates the shift and to state what it cannot see, so that I test the rollback with the right alarm and do not expect it to catch tool bugs.

#### Acceptance Criteria

1. `docs/admin-ops/deployment/README.md` SHALL say, in the rollback bullet (line 84), that the Version alarm gates the shift on every PROD stage (`beta` and `prod`), has a 60 s period, does not see handled failures (N1), and that TEST has the same alarm without actions. "Testing the rollback" (lines 115 to 135) SHALL use the logical ID `ReadLambdaVersionErrorsAlarm` and SHALL say that forcing the Function-wide alarm no longer stops a deploy. THE page SHALL add a note that the Version alarm can still be in `ALARM` at the start of a fix-forward deploy (N3), and that the operator waits for `OK`, then starts a new pipeline execution. THE page SHALL add the drill's measured timings (R5) as observed values, without account or resource identifiers.
2. `docs/developer/gradual-deployment.md` (lines 5, 53, 61) SHALL state the same facts for developers, and SHALL say that a change that breaks a tool returns `-32603` and does not roll back, and that only crashes, timeouts, and init failures do (N1).
3. `ARCHITECTURE.md` SHALL describe five PROD alarms, with the Version alarm the only one in the Deployment group, and one TEST alarm (the Version alarm without actions): in the conditional resources list (line 959), the alarm table (lines 965 to 971), and the cost tables (lines 1081 to 1181), at $0.10 per standard alarm per month.
4. `docs/admin-ops/deployment/cloudformation-parameters.md` SHALL update the Alarms column of the stage table (header at line 85, `test` row at line 87) so `test` shows the one alarm without actions. No parameter row SHALL be added.
5. THESE edits SHALL follow the Markdown documentation standard (a language on every code fence, no skipped heading level, relative links that resolve) and SHALL contain no `.env-test` or `.env-beta` value and no account ID.
6. THE Implementing agent SHALL confirm that `DEPLOYMENT.md` and `docs/end-user` describe nothing this change alters, and SHALL record that check in the Record instead of editing them.
7. THE System SHALL NOT edit any other documentation.

### Requirement 6: Changelog

**User Story:** As a deployer, I want the release notes to say which alarm now gates a PROD shift, so that I know what changed on my stacks and how to test a rollback.

#### Acceptance Criteria

1. THE entry SHALL be written in the final task only. IN that task, THE Implementing agent SHALL repeat the version lookup. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entry SHALL go under it. IF the newest heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL leave `CHANGELOG.md` unchanged, record why in the Record, and report it to the Owner.
2. THE entry SHALL be under the existing `### Changed` category and SHALL start with the bold title ``` `template.yml`: rollback alarm watches the version being shifted ```, written like the other entries in the section (component in backticks inside the bold title), followed by ` - `.
3. THE entry SHALL say: in PROD the Deployment group now lists only the Version alarm, and TEST gets the alarm without actions; every PROD stack (`beta` and `prod` alike) is affected from the deploy that carries this release; the Function-wide alarm remains for email and the dashboard but no longer stops a deploy; and operators force the Version alarm, not `ReadLambdaErrorsAlarm`, to test a rollback.
4. THE entry SHALL end with `[Spec: 0-0-8-version-scoped-rollback-alarms](.kiro/specs/0-0-8-version-scoped-rollback-alarms/)` and SHALL carry no issue link, because the issue has no GitHub number.
5. THE Implementing agent SHALL NOT change a dated section, the intro text under any heading (including the placeholder line under `## v0.0.8 (unreleased)`), or another spec's entry.

### Requirement 7: Authority for autonomous execution

**User Story:** As the owner, I want agents to run and verify this spec on `test` and `beta` without asking me, inside fixed limits, so the spec runs end to end unattended (D1, Q5, Q12).

#### Acceptance Criteria

1. THE Implementing agent SHALL be allowed, without asking, to commit on `dev`, push `dev`, fast-forward `test` from `dev` and push it, and fast-forward `beta` from `test` and push it, each only after the previous stage's pipeline run succeeded and its checks passed (Requirements 10 and 11).
2. THE Implementing agent SHALL NOT push `main`, ever; push to the `github` remote; force-push; or rebase, amend, reset, or otherwise rewrite pushed history.
3. THE Implementing agent SHALL use only these AWS calls, on the Test stage and the Beta stage, each with a Clean load of that stage's file and `--profile "$PROFILE" --region "$REGION"`: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `filter-log-events`, `get-log-events`; `cloudwatch describe-alarms`, `describe-alarm-history`, `list-metrics`, `get-metric-statistics`; `deploy get-deployment-group`, `list-deployments`, `get-deployment`; and `cloudformation describe-stacks`, `describe-stack-events`, `describe-stack-resources` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the pipeline stack.
4. THE Implementing agent SHALL NOT make any AWS call that creates, changes, starts, retries, stops, deletes, or deploys anything, including `cloudwatch set-alarm-state`, `codepipeline start-pipeline-execution`, `retry-stage-execution`, and `deploy stop-deployment`, also after a drill stop. IT SHALL NOT read SSM parameters or Secrets Manager secrets, read anything on the Prod stage, or make any Cognito call.
5. THE Implementing agent SHALL be allowed to send unkeyed HTTPS POSTs to `MCP_ENDPOINT` on `test` and `beta`: at most two `server/discover` requests per pipeline run, plus the drill traffic in Requirement 13 (at most 36 on `beta`). IT SHALL send no keyed request and no request to the Prod stage.
6. Triggering alarms on `test` and `beta` through the drill or its traffic SHALL be allowed, including the alarm emails to the Beta stage's notification address (Q12).
7. AFTER a drill stop, THE Implementing agent SHALL restore `beta` through git only, by pushing R through `test` and `beta` once the Beta pipeline is idle and the Version alarm is `OK` (Requirement 14).
8. EVERY commit message SHALL start with `0-0-8-version-scoped-rollback-alarms:`, and every commit SHALL be staged by explicit paths. THE Implementing agent SHALL NOT use `git add -A` or `git add .`, and SHALL NOT stage `TODO.md`, `.env-test`, `.env-beta`, `CHANGELOG.md` before the final task, or another spec's files, except the Upstream report in the final task (Requirement 17).

### Requirement 8: Stage files and secrets

**User Story:** As the owner, I want no value from either stage file to leave the shell, and no command to carry the other stage's values, so that records never expose the account, endpoints, or keys (D2, D3, D6, D7).

#### Acceptance Criteria

1. EVERY command that needs a stage value SHALL target one stage and SHALL start with a Clean load of that stage's file, in the same command. THE Implementing agent SHALL NOT load both files in one command, SHALL NOT run separate `export NAME=value` commands, and SHALL keep tracing off (never `set -x`). Derived values, such as `PIPELINE_NAME="${PIPELINE_ARN##*:}"`, SHALL be set inside the same command.
2. No value from either file SHALL be printed, echoed, logged, committed, or written into a spec file, test output, or the Record. Records SHALL name variables and stages, SHALL write built names as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction` with the stage named, and SHALL write account IDs as `<account-id>`.
3. AWS CLI calls SHALL use `--query` to return only the fields a check needs. Version numbers SHALL be taken from ARNs in the shell (`${arn##*:}`), so the account ID is never printed. WHERE a check compares two ARNs (for example an alarm action and the Notification topic), THE comparison SHALL happen in the shell and print only `match` or `differs`.
4. IF a variable is empty, THEN THE Implementing agent SHALL skip the checks that need it and record the variable name.
5. No step SHALL use `TEST_MCP_API_KEY`, `BETA_MCP_API_KEY`, or `AGENT_TEST_EMAIL` (D6), and no step SHALL make a Cognito call (D8).
6. HTTP response bodies SHALL go to `mktemp` files outside the repository that are deleted afterwards. Only status codes and times SHALL be recorded.
7. **Pre-commit scan.** BEFORE each commit, THE Implementing agent SHALL run the scan twice, once per file, in separate commands. EACH run SHALL scan the lines the commit adds (the added lines of `git diff --cached --no-renames`) and the commit message for that file's values of its key (`TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`), `PIPELINE_ARN`, the account ID in `PIPELINE_ARN` (its fifth `:`-separated field), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`, and, for the Test file, `AGENT_TEST_EMAIL`. THE scan SHALL compare fixed strings, skip empty and unset values, and print only the file, the variable name, and the path of a match, never the value or the matching line. `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` SHALL NOT be scanned on their own.
   7.1. SEC-REQ-8.7-EC-78-1-1 [SECURITY: command-parameterization] THE Implementing agent SHALL pass staged diff contents and commit messages to fixed command invocations without evaluating or interpolating their contents as shell code.
8. IF the scan reports a match, THEN THE Implementing agent SHALL NOT commit, SHALL replace the value as in criterion 2, re-stage, and scan again.

### Requirement 9: Pushes and git procedure

**User Story:** As the owner, I want a fixed set of pushes and one git procedure for each, so that each pipeline run has a known purpose and my uncommitted edits in the working tree are never touched (Q6, D5).

#### Acceptance Criteria

1. Push 1 SHALL carry the template change (Requirements 1 and 2) and the Guard test (Requirement 3). Push 2 SHALL carry the documentation edits (Requirement 5), not `CHANGELOG.md`.
2. AFTER Push 2's `test` run and checks pass, THE Implementing agent SHALL promote `beta` once to that commit (Requirement 11). THEN D and R SHALL follow (Requirements 12 to 14).
3. THE planned runs (four on `test`: Push 1, Push 2, D, R; three on `beta`: the Promotion of Push 2, D, R) SHALL NOT count toward the cap in Requirement 10.10.
4. THE spec documents, the Record, and `CHANGELOG.md` SHALL be committed after the drill and its restore, in the final task, and pushed to `dev` only. That commit SHALL NOT be pushed to `test` or `beta`.
5. **Git for a push to `test`.** AFTER `git fetch origin`: IF `dev` is behind `origin/dev`, THEN `git merge --ff-only origin/dev`; IF they have diverged, THEN `git merge --no-ff` with a message starting `0-0-8-version-scoped-rollback-alarms:`. THE Implementing agent SHALL NOT rebase.
6. BEFORE staging, `git diff --cached --name-only` SHALL be empty. IF the index already holds someone else's staged changes, THEN THE Implementing agent SHALL stop and report, and SHALL NOT unstage, stash, restore, or commit another agent's or the Owner's work.
7. THE Implementing agent SHALL stage this spec's paths, check that `git diff --cached --name-only` lists only them, run the scan (Requirement 8.7), and commit. THEN `git push origin dev`; check `git merge-base --is-ancestor origin/test dev`; `git push origin dev:test`, which fast-forwards `test` without switching branches; and `git fetch origin test:test` to fast-forward the local `test` ref.
8. IF `origin` rejects a push, THEN THE Implementing agent SHALL stop and report, and SHALL NOT pull and retry.
9. **Sandbox fallback.** IF the sandbox refuses `git push`, THEN THE Implementing agent SHALL stop with the commits ready, write the exact commands (with variable names, not values) in the Record, and resume at the wait step (Requirement 10.3) after the Owner or the Owner's assistant pushes.

### Requirement 10: Verification loop on `test`

**User Story:** As the owner, I want each push to `test` followed by the same checks, with limits and stop conditions, so that an agent either proves the change on `test` or stops with evidence.

#### Acceptance Criteria

1. **Idle check.** BEFORE each push to `test`, the newest execution of the Test pipeline SHALL NOT be `InProgress` or `Stopping`. IF it is, THEN THE Implementing agent SHALL poll every 60 s for up to 30 minutes, then stop and report.
2. **Ride-along check.** AFTER `git fetch origin` and BEFORE the push, `git diff --name-only origin/test dev` SHALL list only this spec's files, files under `.kiro/specs/`, and `CHANGELOG.md`. IF it lists anything else, THEN THE Implementing agent SHALL stop and report.
3. **Wait.** THE Implementing agent SHALL find the Execution for the push (poll every 30 s for up to 5 minutes), then poll it every 60 s for up to 30 minutes until it is `Succeeded`, `Failed`, `Stopped`, or `Superseded`. IF it is `Superseded`, THEN THE Implementing agent SHALL record the replacing revision and stop. IF it does not finish in 30 minutes, THEN THE Implementing agent SHALL stop and report.
4. **Build log.** FROM `list-action-executions` and `batch-get-builds`, THE Implementing agent SHALL copy into the Record only the Read function package's `Processing` line, its lint line, and its `Test Suites:` and `Tests:` lines. THESE SHALL equal the local baseline (Requirement 4.2) with 0 failed.
5. **T1.** THE application stack SHALL be `UPDATE_COMPLETE`.
6. **T2.** FOR Push 1, the stack events SHALL show `ReadLambdaVersionErrorsAlarm` `CREATE_COMPLETE`. FOR Push 2 and every later `test` run, the stack events SHALL show its `UPDATE_COMPLETE` after the new `ReadLambdaFunctionVersion…` `CREATE_COMPLETE` and before `ReadLambdaFunctionAliaslive` `UPDATE_IN_PROGRESS` (PLAN.md row 11).
7. **T3.** `describe-alarms` for the alarm name built from `PREFIX`, `PROJECT_ID`, and `STAGE_ID` SHALL show exactly the three dimensions; `ExecutedVersion` equal to the version number from the `ReadLambdaFunctionVersion…` physical ID (`describe-stack-resources`); `Period` 60; `Threshold` 0; `ActionsEnabled` false; no `AlarmActions`; and state `OK` or `INSUFFICIENT_DATA`.
8. **T4.** AFTER the PostDeploy stage, `get-metric-statistics` for `Errors` and `Invocations` on the Version alarm's exact dimension set over the run window SHALL return at least one datapoint, with `Invocations` greater than 0 and `Errors` 0. THE PostDeploy verifier's own requests supply the traffic.
9. **T5.** `deploy get-deployment-group` on `test` SHALL show the alarm configuration unchanged (disabled, empty) and auto rollback unchanged. `list-deployments` and `get-deployment` SHALL show one `Succeeded` `LambdaAllAtOnce` deployment for the run.
10. **PostDeploy.** THE PostDeploy log SHALL contain `[05-verify-deployment] INFO: Outcome: passed`, and its core counts SHALL be recorded. THEN one unkeyed `server/discover` POST to `MCP_ENDPOINT` SHALL return `200`. IF the command guard blocks that request, THEN THE Implementing agent SHALL record it and rely on the PostDeploy verifier's results and on T4, and SHALL NOT retry another way.
11. **On failure.** IF the failure is caused by this change (Guard test, lint, template validation, a stack event on the Version alarm), THEN THE Implementing agent SHALL fix on `dev`, repeat Requirement 4, and push again. THE Implementing agent SHALL make at most 3 Corrective pushes across `test` and `beta` together, then stop and report the execution IDs, the filtered log lines, and what was tried. A flake MAY be re-run once with an empty commit whose message starts with the spec prefix, which counts toward the cap.
12. IF the failure is in code this spec does not touch, THEN THE Implementing agent SHALL record and report it, and SHALL NOT fix it.

### Requirement 11: Beta gate and checks

**User Story:** As the owner, I want `beta` promoted only from a proven `test` commit and checked for the PROD wiring, so that `beta` shows what `prod` will receive at the release merge.

#### Acceptance Criteria

1. THE Implementing agent SHALL push `beta` only when all of these hold, checked in this order:
   1. the `test` run for the exact commit `beta` will receive is `Succeeded`, and T1 to T5 and Requirement 10.10 passed for it;
   2. after `git fetch origin`, `origin/test` equals the local `test` ref, and `git merge-base --is-ancestor origin/beta test` succeeds;
   3. `git diff --name-only origin/beta test` lists only this spec's files, files under `.kiro/specs/`, and `CHANGELOG.md`; otherwise THE Implementing agent SHALL stop and report;
   4. `git grep -n ROLLBACK-DRILL-0-0-8 test -- application-infrastructure/` is empty, except for the single Promotion of D (Requirement 12.6). THE pathspec SHALL always be used, because this spec's documents contain the Marker and ride along under `.kiro/specs/`;
   5. the Beta pipeline is idle (as in Requirement 10.1, with the Beta file), and the Version alarm on `beta`, once it exists, is `OK`.
2. THEN THE Implementing agent SHALL run `git push origin test:beta` (never with `--force`) and `git fetch origin beta:beta`, and SHALL wait as in Requirement 10.3, polling the execution for up to 60 minutes, because the linear shift alone takes 27 minutes.
3. **B1.** `deploy get-deployment-group` SHALL show the alarm configuration enabled, listing exactly the Version alarm's name, with `ignorePollAlarmFailure` false, and auto rollback enabled with `DEPLOYMENT_FAILURE`, `DEPLOYMENT_STOP_ON_ALARM`, and `DEPLOYMENT_STOP_ON_REQUEST`.
4. **B2.** `describe-alarms` for the Version alarm SHALL show exactly the three dimensions, `ExecutedVersion` equal to the new version, `Period` 60, `Threshold` 0, `ActionsEnabled` true, one alarm action that matches the Notification topic's physical ID (compared in the shell), and state `OK`. THE Function-wide alarm's state SHALL be recorded.
5. **B3.** `list-deployments` and `get-deployment` SHALL show the run's deployment `Succeeded` with the stage's gradual configuration and no rollback. THE stack events SHALL show the Version alarm's `CREATE_COMPLETE` (first Promotion) or `UPDATE_COMPLETE` (R's deploy) before `ReadLambdaFunctionAliaslive` `UPDATE_IN_PROGRESS`. AFTER PostDeploy, `get-metric-statistics` on the Version alarm's exact dimension set SHALL show `Invocations` greater than 0 and `Errors` 0.
6. **B4.** THE PostDeploy log SHALL contain `Outcome: passed`, and one unkeyed `server/discover` POST to the Beta stage's `MCP_ENDPOINT` SHALL return `200`.
7. IF a failure on `beta` is caused by this change, THEN THE Implementing agent SHALL fix it on `dev` and promote again through `test` and `beta`, within the shared cap in Requirement 10.11.
8. IF a `beta` run outside the drill ends `Failed` with a rollback, THEN THE Implementing agent SHALL record and report it, and SHALL NOT retry the stage.

### Requirement 12: Drill commit and its revert

**User Story:** As the owner, I want the first real-error rollback to happen on `beta` with a failure confined to the Candidate on that stage, and the revert already on `dev` before the failure reaches `beta`, so that the drill cannot leak into code the maintainer later merges (Q7, Q11).

#### Acceptance Criteria

1. **Preconditions.** THE drill SHALL run once, after the Promotion of Push 2 passed B1 to B4, and only when: the Version alarm on `beta` is `OK`; both pipelines are idle; the index is empty; and the Implementing agent has sent no POST to the Beta stage's `MCP_ENDPOINT` in the current clock hour except B4's one, because the public tier's window resets on the hour (`docs/admin-ops/post-deploy-verification.md:220`).
2. **D.** THE Drill commit SHALL make one change in `application-infrastructure/src/lambda/read-function/index.js`, directly after the `require` lines (the last is at line 28) and before `Config.init()` (line 34), with exactly this code:

   ```javascript
   // ROLLBACK-DRILL-0-0-8 (0-0-8-version-scoped-rollback-alarms): deliberate init failure on beta only.
   // Reverted by the next commit of this spec, through test and beta, before the spec is complete.
   if (process.env.DEPLOY_ENVIRONMENT === 'PROD'
     && String(process.env.AWS_LAMBDA_FUNCTION_NAME || '').endsWith('-beta-ReadFunction')) {
     throw new Error('ROLLBACK-DRILL-0-0-8: deliberate init failure');
   }
   ```

3. THE Implementing agent SHALL confirm, by comparison with `STAGE_ID` in the Beta file and printing nothing, that `beta` is the Beta stage's stage ID. THE suffix SHALL stay a suffix only, so the scanned stage prefix never appears in the commit.
4. **Local checks for D.** IN addition to Requirement 4, lint and Jest SHALL pass (N7); `node -e "require('./index.js')"` in the Read function package with `DEPLOY_ENVIRONMENT=PROD` and a made-up function name ending `-beta-ReadFunction` SHALL throw the drill error; and with made-up names ending `-test-ReadFunction` and `-prod-ReadFunction` the drill error SHALL NOT appear. THE commit message SHALL be `0-0-8-version-scoped-rollback-alarms: rollback drill, init failure on beta only (reverted next)`.
5. **D through `test`, then R onto `origin/dev`.** THE Implementing agent SHALL push D with the loop in Requirements 9 and 10. On `test` the gate is inert, so T1 to T5 and Requirement 10.10 SHALL pass. THEN, before D goes to `beta`, THE Implementing agent SHALL create R on `dev` with `git revert --no-commit <D>`, check that `git diff --cached --name-only` lists only `index.js`, run the scan, commit with the message `0-0-8-version-scoped-rollback-alarms: revert rollback drill`, and push `dev` only.
6. **D to `beta`.** THE Implementing agent SHALL check beta gate steps 1 to 3 and 5 (step 4 is the planned exception for D), then run `git push origin test:beta`.

### Requirement 13: Drill traffic and proof of the rollback

**User Story:** As the owner, I want proof from AWS that the Version alarm stopped the shift on real errors and CodeDeploy rolled back, with bounded traffic, so that the rollback path is shown end to end and not only with a forced alarm state.

#### Acceptance Criteria

1. **Watch for the shift.** THE Implementing agent SHALL poll `deploy list-deployments` for the Beta stage's Deployment group with status `InProgress` every 30 s, for up to 30 minutes. WHEN it appears, THE Implementing agent SHALL record the Candidate's version from the `ReadLambdaFunctionVersion…` physical ID and check that the Version alarm's `ExecutedVersion` already equals it. IF it does not, THEN THE Implementing agent SHALL record it and go to the stop procedure (Requirement 14.1).
2. **Traffic.** FROM the moment the deployment is `InProgress`, THE Implementing agent SHALL send unkeyed `server/discover` POSTs to the Beta stage's `MCP_ENDPOINT`, one every 10 s, at most 36 (the two 3 minute steps at 10% and 20%), and SHALL stop at the first 5xx response. ONLY status codes and times SHALL be recorded. IF the command guard blocks the requests, THEN THE Implementing agent SHALL stop sending and go to the stop procedure.
   2.1. SEC-REQ-13.2-EC-319-1-1 [SECURITY: transport-encryption] THE Implementing agent SHALL send every drill request only to an HTTPS `MCP_ENDPOINT`.
3. **R1.** `describe-alarm-history` for the Version alarm SHALL show a `StateUpdate` to `ALARM` after the first 5xx, while its `ExecutedVersion` was the Candidate.
4. **R2.** `get-deployment` for the drill deployment SHALL show status `Stopped` or `Failed`, `errorInformation.code` `ALARM_ACTIVE`, and a `rollbackInfo.rollbackDeploymentId` whose deployment is `Succeeded`.
5. **R3.** THE application stack SHALL be `UPDATE_ROLLBACK_COMPLETE`; `describe-stack-resources` SHALL show the version resource back on the previous version; and `describe-alarms` SHALL show the Version alarm's `ExecutedVersion` back on it.
6. **R4.** `get-metric-statistics` over the drill window SHALL show `Errors` Sum greater than 0 for the Candidate's `ExecutedVersion`, and 0 for the previous version.
7. **R5.** THE Implementing agent SHALL record the times from the first 5xx to `ALARM`, from `ALARM` to the stop, and from the stop to `UPDATE_ROLLBACK_COMPLETE`.
8. **R6.** One unkeyed `server/discover` POST SHALL return `200`, served by the previous version. THE Beta pipeline execution ends `Failed` at Deploy, which is expected and SHALL be recorded.
9. All checks in this requirement SHALL be read-only, each with a Clean load of the Beta file.

### Requirement 14: Drill stop conditions and restore of `beta`

**User Story:** As the owner, I want the drill to stop safely when it does not go as planned, and `beta` restored through git alone in every case, so that no AWS write is ever needed from an agent (Q12).

#### Acceptance Criteria

1. **Stop conditions.** THE Implementing agent SHALL stop the drill and report IF any of these happens: no 5xx after 36 requests while the deployment is still `InProgress`; a 5xx but no `ALARM` within 5 minutes; `ALARM` but the deployment not stopped within 2 minutes; the deployment reaches `Succeeded`; the Version alarm did not point at the Candidate (Requirement 13.1); the command guard blocks the traffic; or R6 fails.
2. ON a stop, THE Implementing agent SHALL send no more requests, SHALL make no AWS write, and SHALL record the deployment ID, the alarm state and history, and the status codes in the Record. THE drill result SHALL be recorded as failed, with the reason.
3. AFTER a stop, THE Implementing agent SHALL poll the Beta pipeline every 60 s, for up to 60 minutes, until its execution is no longer `InProgress` or `Stopping`. THEN it SHALL continue with criteria 4 to 6. IF the pipeline is still busy after 60 minutes, THEN THE Implementing agent SHALL stop and report without pushing.
4. **Wait for `OK` (N3).** AFTER the rollback, or after a stop once the Beta pipeline is idle, THE Implementing agent SHALL poll `describe-alarms` every 60 s for up to 15 minutes until the Version alarm is `OK`. IF it stays `ALARM`, THEN THE Implementing agent SHALL stop and report without pushing R, because `set-alarm-state` is not allowed and pushing R while the alarm is in `ALARM` could stop R's deploy. The Owner then decides.
5. **R through `test` and `beta`.** THE Implementing agent SHALL push R to `test` with the loop in Requirements 9 and 10 (R is already on `dev`; the ride-along check applies), then run the full beta gate, including step 4, and `git push origin test:beta`. THE push starts a new Beta pipeline execution, which is the documented restore (`docs/admin-ops/deployment/README.md:102-110`); no `start-pipeline-execution` SHALL be used.
6. **`beta` healthy afterwards.** B1 to B4 SHALL pass on R's `beta` run, which also gives the `beta` ordering check in B3. THE Function-wide alarm may have gone to `ALARM` from the drill's errors and cannot block R, because it is not in the Deployment group (Q1); its state and history SHALL be recorded.

### Requirement 15: Completion check

**User Story:** As the owner, I want proof that no drill code remains on `dev`, `test`, or `beta` and that `beta` runs the reverted code, so that the release the maintainer later merges is correct and current (Q11).

#### Acceptance Criteria

1. THE Implementing agent SHALL run this check last, after the final task's commits are pushed to `dev`, and SHALL NOT report the spec complete until it passes.
2. AFTER `git fetch origin`, `git grep -n ROLLBACK-DRILL-0-0-8 origin/dev origin/test origin/beta -- application-infrastructure/` SHALL be empty.
3. `git merge-base --is-ancestor <R> origin/beta` SHALL succeed, and the same SHALL hold for `origin/test` and `origin/dev`.
4. WITH a Clean load of the Beta file, the newest Beta pipeline execution SHALL have `sourceRevisions[0].revisionId` equal to the `origin/beta` tip and status `Succeeded`; the application stack SHALL be `UPDATE_COMPLETE`; and the Version alarm's `ExecutedVersion` SHALL equal the version number in the `ReadLambdaFunctionVersion…` physical ID.
5. THE result SHALL be recorded in the Record. IF any part fails, THEN THE Implementing agent SHALL report it instead of reporting the spec complete.

### Requirement 16: Verification record and Owner tasks

**User Story:** As the owner, I want one file that shows what the agent proved and lists what only I can do, so that I can file the spin-off and release with confidence.

#### Acceptance Criteria

1. THE Implementing agent SHALL write the Record with: the alarm name check (Requirement 1.5); the local results (Requirement 4); for each push, the commit SHAs, execution IDs, start and end times, stage and phase statuses, and the filtered log lines; T1 to T5, B1 to B4, R1 to R6, and the completion check results (Requirement 15); the status codes; the documentation check (Requirement 5.6); and every deviation from these requirements with its reason.
2. THE Record SHALL follow Requirement 8 and SHALL contain no value from either stage file.
3. THE Record SHALL list these Owner tasks as unchecked boxes: push `dev`, `test`, or `beta` if the sandbox refused `git push`, then let the agent resume; any AWS write the Owner chooses if a run or the drill goes wrong (`deploy stop-deployment`, `set-alarm-state`, `start-pipeline-execution`, `retry-stage-execution`); update the `TODO.md` line for this spec, with suggested wording, because the file holds the Owner's uncommitted edits; and file S1 as a new issue in this repository, from the draft in the Record (Requirement 17.4).
4. THE Record SHALL note, as outside this spec, that when the Maintainer merges the release to `main`, the Prod stage's Deployment group moves from the Function-wide alarm to the Version alarm and the Prod stage gets the Version alarm with actions, and that the runbook (Requirement 5.1) describes what an operator can check there.
5. A stop under Requirements 9.6, 9.8, 9.9, 10.1, 10.2, 10.3, 10.11, 10.12, 11.1, 11.8, 14.1, 14.3, 14.4, or 17.2 SHALL end the run with a report that names the step, the evidence, and the decision the Owner must make. An Owner task that is not done SHALL NOT block completion of `tasks.md`.

### Requirement 17: Upstream finding and spin-off draft

**User Story:** As a platform maintainer, I want the finding about the starter's alarm pattern recorded where upstream findings are collected, so that other Atlantis applications can benefit without this repository editing upstream (Q8, D4).

#### Acceptance Criteria

1. IN the final task, with the changelog, THE Implementing agent SHALL add a finding (S2) to the Upstream report that covers: the starter's `DeploymentPreference` gates on a function-wide `Errors` alarm with a 900 s period and a threshold of more than 1; SAM's documented version-scoped pattern and this repository's result on `beta` (R1 to R5, without identifiers); the N1 limit, only if a read-only check of the starter shows the same catch-all in its handler; and hook naming (`CodeDeployHook_*`) versus the `DeployRole` permissions a future PreTraffic hook would need.
2. BEFORE editing, `git status --porcelain -- .kiro/specs/0-0-8-upstream-alias-integration-report/` SHALL be empty. IF that spec has uncommitted changes or is being worked on, THEN THE Implementing agent SHALL write the finding text in the Record instead and report it.
3. THE Implementing agent SHALL stage the Upstream report by its explicit path, run the scan, commit on `dev`, and push `dev` only.
4. THE Implementing agent SHALL draft S1 in the Record as a new issue for this repository: a PreTraffic smoke-test hook that invokes the Candidate with `server/discover` and a cheap `tools/call` and fails on a non-200 or a JSON-RPC error, with S3 (a version-scoped handled-error metric written with Embedded Metric Format) as an option, and the dependencies on `DeployRole` and the ingress guard. THE Implementing agent SHALL NOT file the issue.

### Requirement 18: Scope boundaries

**User Story:** As the owner, I want the boundaries stated, so that this spec does not touch `prod`, upstream templates, or work that belongs elsewhere.

#### Acceptance Criteria

1. THE System SHALL change files only in: `application-infrastructure/template.yml` (Requirements 1 and 2); the Guard test; `application-infrastructure/src/lambda/read-function/index.js` (D and R only, with no net change after R); the documents in Requirement 5; `CHANGELOG.md`; this spec directory; and the Upstream report (Requirement 17).
2. THE System SHALL NOT deploy to or read the Prod stage, and SHALL NOT merge or push to `main`. THE release merge to `main` belongs to the Maintainer.
3. THE System SHALL NOT implement S1 (PreTraffic hook) or S3 (handled-error metric), SHALL NOT add a dashboard widget or change `template-dashboard.yml`, and SHALL NOT act on the note-only items in PLAN.md Section 7 (`Config.init` error handling, the period or scope of the other alarms, identifiers in `0-0-7` VERIFICATION.md, removing `ReadLambdaPermission`, alias-based dashboard widgets).
4. THE System SHALL NOT edit Atlantis platform templates, starters, upstream-managed steering, the pipeline, or any IAM policy, and SHALL add no AWS resource other than the Version alarm (D4).
5. THE System SHALL NOT edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, the Read function package's `package.json` or lockfile, any existing test, or another spec's directory except the Upstream report under Requirement 17, and SHALL NOT create or file an issue.

## Open points

None. OP1 and OP2 were answered by the owner on 2026-12-12 and are recorded in the decision table above.

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
9367503720f2 ec4735a1fa46 425b725025c9 af13444e75d2 06453fd15ac1 18783e219aab 04ee6cf595b6 2c9e04f73160
f20749ecf62d a92b6e1eeb89 0c0168e4c675 1e863a9a59ee 26dd8ab73de9 d22e3b212477 d7cfe7b6ec35 d7c8e33c9e56
b828a025a5c4 3a5d64bb9bda f4d75ea20cf6 c3219e9101f3 ed558abe1ce3 a3c6113828fb 846864c9efbe 95ddbb3bc204
9957658dd4c2 0a3e2f45a4e1 89b23a3c1b81 674388a77ce4 794e4b005feb f109eaab6263 9390a77197cf 6445c83f73da
5af4cc182e9d 0d1f66d17b2e 2de99872fd82 6cd192e9a0af 936fd21cb0ad 020bab933920 31f78778664b 706d3aef71ce
a933289758b1 c648cb491926 846fe9596a7f a0107cadb93c a4a03823f9e2 78db0227f582 f5d236872d15 0df963f01dd4
e15def5aacab cfe0c220ad5e 76e5b447993e 0347a5c01ffa 0296e661f496 e092263e9c34 2087681d2499
-->
