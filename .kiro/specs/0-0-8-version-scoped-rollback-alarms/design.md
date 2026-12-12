# Design Document

## Overview

This design adds `ReadLambdaVersionErrorsAlarm` to `application-infrastructure/template.yml`, makes it the only alarm in the Read function's CodeDeploy deployment group in PROD, adds a Jest guard test for that wiring, and updates the runbook, the developer guide, `ARCHITECTURE.md`, the parameter reference, and the changelog. An agent then proves the change on `test` and `beta`, including a real-error rollback drill on `beta`, without the owner and without any AWS write.

[requirements.md](requirements.md) is the binding contract (Requirements 1 to 18, D1 to D8, Q1 to Q12, OP1, OP2). [PLAN.md](PLAN.md) holds the evidence, the locked decisions (Section 9), the verification design (Sections 6.4 to 6.6), and the notes N1 to N7. This document says exactly what changes in each file, how each step is checked, and the procedure the agent follows on `test` and `beta`. Terms such as Version alarm, Function-wide alarm, Notification topic, Candidate, Clean load, Stage variables, Push 1, Push 2, Promotion, Corrective push, D, R, Marker, and Record are defined in the glossary of requirements.md and are used here with the same meaning.

### Design principles

1. **The environment decides, never the stage.** The alarm and the deployment preference use only `IsNotDevelopment` and `CreateAlarms`, which read `DeployEnvironment` only. `beta` therefore runs exactly the template branch that `prod` receives at the release merge (Q9, Q10). Guard test A7 keeps it that way.
2. **A silent alarm is the failure to design against.** With `TreatMissingData: notBreaching`, wrong dimensions read as `OK` forever. The guard test pins the dimensions, T3 and T4 prove on `test` that the exact dimension set receives datapoints, B2 and B3 prove it on `beta`, and the drill (R1, R4) proves that a real error trips it.
3. **Read-only outside git.** The only actions with effects outside the working tree are `git push origin dev`, `git push origin dev:test`, and `git push origin test:beta`. Restoring `beta` after the drill is a revert commit pushed through the normal gates (Q12).
4. **One stage per command.** Every command that needs a stage value starts with a Clean load of one stage file. Values stay in the shell: queries return only the fields a check needs, ARNs are compared in the shell, and records use variable names and expressions (D2, D3, D7).
5. **Reuse the precedents.** The loop, limits, ride-along check, sandbox fallback, and pre-commit scan follow [0-0-8-revive-postdeploy-tests](../0-0-8-revive-postdeploy-tests/design.md) and [0-0-8-prune-tests-and-ensure-automation](../0-0-8-prune-tests-and-ensure-automation/design.md), with `git push origin dev:test` and `git push origin test:beta` so the working tree is never switched (D5).

### What is not designed here

S1 (PreTraffic smoke-test hook) and S3 (handled-error metric) are drafted, not built. No dashboard widget, no change to `template-dashboard.yml`, the other alarms, `DeploymentPreference.Enabled`, `Type`, or `Role`, `AutoPublishAlias`, any IAM policy, the pipeline, or any Atlantis template or starter. No read of or deploy to `prod`, and no push to `main`. No Cognito call and no keyed request. The note-only items in PLAN.md Section 7 stay notes (Requirement 18.3).

### Re-check at design time (2026-12-12, `dev` at `3e93dfe`)

`dev`, `origin/dev`, `test`, `origin/test`, `beta`, and `origin/beta` all point at `3e93dfe`. The working tree holds uncommitted edits that are not this spec's code: `TODO.md`, three other specs' `PLAN.md` or `requirements.md` files, and this spec's own `PLAN.md` and `requirements.md`.

| Check | Result |
|-------|--------|
| Conditions | `template.yml:589` `Conditions:`; `:590` `IsProduction`; `:594` `IsNotDevelopment: !Not [!Equals [!Ref DeployEnvironment, "DEV"]]`; `:595` `CreateProdResources`; `:599` `CreateAlarms: !Equals [!Ref DeployEnvironment, "PROD"]` (with a trailing comment); `:610` `HasReadLambdaManagedPolicies`. No condition reads `StageId` |
| `ReadLambdaFunction` | Resource at `:824`, `FunctionName` `!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction'` at `:827`, `AutoPublishCodeSha256` at `:831`, `AutoPublishAlias: live` at `:832`, `DeploymentPreference` at `:834-842` with `Alarms` at `:838-842` (`Fn::If` on `CreateAlarms`, true branch `- - !Ref ReadLambdaErrorsAlarm` at `:841`, false branch `- - !Ref 'AWS::NoValue'` at `:842`) |
| Alarms | `ReadLambdaErrorsAlarm` at `:2295-2312` (`Condition: CreateAlarms` at `:2297`, `AlarmActions` `- Ref: ReadLambdaErrorAlarmNotification` at `:2311-2312`); `ReadLambdaErrorAlarmNotification` at `:2316-2324`; `# -- ApiGateway Error Alarm --` at `:2326`; `ApiGatewayErrorsAlarm` at `:2328`; `ReadLambdaLatencyAlarm` at `:2361`; `DocIndexerErrorsAlarm` at `:2382`. None has an `AlarmName`. Alarms use `Type: "AWS::CloudWatch::Alarm"` (quoted) and a `# -- Name --` header |
| Includes | OpenAPI `AWS::Include` at `:687-691`; Resources-level dashboard `Fn::Transform` at `:2415-2418` |
| Dashboard | `template-dashboard.yml:3` `Condition: CreateProdResources`; `:225` `${ReadLambdaErrorsAlarm}` in the alarm widget |
| `read-function/index.js` | `require` lines at `:21` (cache-data) and `:24-28` (the last is `IngressGuard` at `:28`); cold-start timer at `:31`; `Config.init()` at `:34` |
| Jest | `jest.config.js:3` `setupFiles`, `:4` `testMatch: ['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs']`, `:5` `testPathIgnorePatterns`. `package.json:7` `test` runs `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`. Installed: `jest` 30.4.2, `@jest/globals` 30.4.1 (a dependency of `jest`, OP2), `js-yaml` 4.3.2 (a production dependency, `package.json:23`). `--listTests` lists 197 suites, 10 of them in `tests/unit/architecture/`. No `*.mjs` file exists in the package yet |
| ESLint | `eslint.config.js:3` covers `**/*.mjs`; `:44-45` sets `sourceType: 'module'` for `.mjs`; `:52` adds the test globals for `**/*.jest.mjs`. `--print-config` for the Guard test path resolves `sourceType` `module`, the test globals, `indent` 2, and no `no-undef` rule. `package.json:8` `lint` is `eslint . --max-warnings 0` |
| ESM discovery probe | In a temporary copy outside the repository with the package's `jest.config.js`, `jest.setup.js`, and `node_modules`, a `tests/unit/architecture/*.jest.mjs` file importing `@jest/globals` was collected and printed `PASS tests/unit/architecture/x.jest.mjs`. Deleted afterwards |
| Existing guard | `origin-secret-template.test.js:74-90` `CFN_TAGS`, `:91-111` `buildCfnSchema`, `:112-130` `loadTemplate` (Requirement 3.1 cites `:90-129`); M3 at `:496-503` |
| Guard test prototype | The skeleton in component 3, run outside the repository against a copy of `template.yml` with the change in components 1 and 2: 8 tests pass. Against today's `template.yml`: 6 fail (A1 to A5), A6 and A7 pass. Each of M1 to M8 fails the assertions listed in the Testing Strategy. `eslint --stdin` with the package config on the prototype: no finding. Deleted afterwards |
| `sam validate --lint` (SAM CLI 1.160.1, telemetry off, no stage file) | Fails today with two `W8001` warnings: `IsNotDevelopment` not used (line 594) and `HasReadLambdaManagedPolicies` not used (line 610). See Differences found, DF1 |
| Translation probe | `aws-sam-translator` 1.118.0 in a temporary virtual environment, on a copy with the change, both `AWS::Include` files inlined, dummy `StageId`: the output keeps every `Fn::If` and resource `Condition` unresolved and is the same for `TEST` and `PROD`. `ExecutedVersion` becomes `Fn::GetAtt [ReadLambdaFunctionVersion<hash>, Version]`; the deployment group's `AlarmConfiguration` becomes `Fn::If [CreateAlarms, {Enabled: true, Alarms: [{Name: {Ref: ReadLambdaVersionErrorsAlarm}}]}, {}]`; the alias has a `CodeDeployLambdaAliasUpdate` policy on the deployment group. Evaluated as CloudFormation would, there is no cycle in either set. Deleted afterwards. See DF2 and DF3 |
| Drill probe | `node -e "require('./index.js')"` in the Read function package with a scrubbed environment (no AWS credentials, layer paths as in `jest.setup.js`, `DEPLOY_ENVIRONMENT=PROD`, a made-up name ending `-prod-ReadFunction`): exits 0 after `Config.init()` logs a missing table name; no AWS call and no drill error |
| Docs | `docs/admin-ops/deployment/README.md:84` rollback bullet; "Recovering after a rolled-back deploy" at `:102-113`; "Testing the rollback" at `:115-136` (warning paragraph at `:136`); `docs/developer/gradual-deployment.md:5`, `:53`, `:61`; `ARCHITECTURE.md:951` (test row "no alarms/dashboards"), `:957` heading, `:959` list, `:965-972` alarm table, `:1081` inventory row, `:1094` and `:1107` Scenario 1, `:1146`, `:1150`, `:1163-1164`, `:1171-1172`, `:1181` cost lines; `docs/admin-ops/deployment/cloudformation-parameters.md:85` header, `:87` `test` row |
| `DEPLOYMENT.md`, `docs/end-user` | No mention of the Read function's alarm or its rollback gate. `DEPLOYMENT.md:94` mentions the gradual shift's duration only; `docs/end-user/use-cases/README.md:360` describes a user's own templates. Recorded under Requirement 5.6 at implementation |
| `CHANGELOG.md` | One `(unreleased)` heading, `## v0.0.8 (unreleased)` at line 8, placeholder line `- TODO` at line 10, `### Changed` at line 22, last `Changed` entry ends at line 36, `## v0.0.7 (2026-11-12)` at line 38 |
| Upstream report | `.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md`: Findings 1 to 4, "Expected outcome" at line 36; `git status --porcelain` for that directory is empty |
| Rate-limit reset | `docs/admin-ops/post-deploy-verification.md:220` shows the window resetting on the hour |

## Architecture

### Wiring by environment

```mermaid
flowchart LR
    subgraph DEV["DEV (local deploys)"]
        D1["No Version alarm"]
        D2["Deployment group: no alarm"]
    end
    subgraph TEST["TEST (test)"]
        T1["Version alarm<br/>ActionsEnabled false, no AlarmActions"]
        T2["Deployment group: no alarm<br/>LambdaAllAtOnce"]
    end
    subgraph PROD["PROD (beta and prod)"]
        P1["Version alarm<br/>ActionsEnabled true"]
        P2["Deployment group: Version alarm only<br/>gradual, auto rollback"]
        P3["Function-wide alarm<br/>email and dashboard only"]
        P4["Notification topic"]
        P1 --> P4
        P3 --> P4
        P2 -- watches --> P1
    end
```

| Environment | Stacks | Version alarm | Actions | `DeploymentPreference.Alarms` | Condition that decides |
|-------------|--------|---------------|---------|-------------------------------|------------------------|
| `DEV` | local deploys only | not created | n/a | none (unchanged) | `IsNotDevelopment` false |
| `TEST` | `test` | created | disabled, no `AlarmActions` | none (unchanged) | `IsNotDevelopment` true, `CreateAlarms` false |
| `PROD` | `beta` and `prod` | created | enabled, the Notification topic | the Version alarm only | `IsNotDevelopment` true, `CreateAlarms` true |

### The alarm, the alias, the version, and the deployment group

`AutoPublishAlias: live` makes SAM generate `ReadLambdaFunctionVersion<hash>` (a new logical ID whenever `AutoPublishCodeSha256` changes, which the buildspec does on every build), `ReadLambdaFunctionAliaslive` (pointing at that version), and `ReadLambdaFunctionDeploymentGroup` (in every environment, with `AllAtOnce` outside PROD). The alias carries an `UpdatePolicy` of type `CodeDeployLambdaAliasUpdate` that names the deployment group, so an alias update becomes a CodeDeploy deployment.

The Version alarm's `ExecutedVersion` dimension is `!GetAtt ReadLambdaFunction.Version.Version`, which SAM translates to `Fn::GetAtt [ReadLambdaFunctionVersion<hash>, Version]`. In PROD the dependency chain is:

```mermaid
sequenceDiagram
    participant CFN as CloudFormation
    participant V as ReadLambdaFunctionVersion (new)
    participant A as ReadLambdaVersionErrorsAlarm
    participant G as ReadLambdaFunctionDeploymentGroup
    participant L as ReadLambdaFunctionAliaslive
    participant CD as CodeDeploy
    CFN->>V: CREATE (publish version N+1)
    V-->>CFN: CREATE_COMPLETE
    CFN->>A: UPDATE ExecutedVersion = N+1 (in place)
    A-->>CFN: UPDATE_COMPLETE
    CFN->>G: UPDATE only if the alarm list changed (first PROD deploy)
    CFN->>L: UPDATE_IN_PROGRESS (CodeDeployLambdaAliasUpdate)
    L->>CD: deployment, Linear10PercentEvery3Minutes
    CD->>A: polls alarm state during the shift
    alt alarm OK for the whole shift
        CD-->>L: Succeeded, alias on N+1
    else alarm goes to ALARM
        CD-->>L: Stopped (ALARM_ACTIVE), rollback deployment, alias back on N
        L-->>CFN: UPDATE_FAILED, stack rollback restores ExecutedVersion = N
    end
```

The edges are: alarm to version (`Fn::GetAtt`), deployment group to alarm (`AlarmConfiguration`, PROD only after condition evaluation), alias to deployment group (`UpdatePolicy`) and to version (`FunctionVersion`). So in PROD the alarm watches N+1 before the alias starts to move (PLAN.md row 11). In TEST the deployment group's taken branch names no alarm, so the template creates no path from the alias to the alarm; see DF3.

On the first PROD deploy that carries this change, the deployment group updates in place from the Function-wide alarm to the Version alarm before the alias update, so that deploy is already gated by the new alarm. A stack rollback restores the previous `ExecutedVersion`.

### Push sequence

```mermaid
sequenceDiagram
    participant D as dev (local)
    participant OD as origin/dev
    participant OT as origin/test + test pipeline
    participant OB as origin/beta + beta pipeline
    D->>D: C1 template + Guard test, local checks (L1 to L4)
    D->>OD: push dev
    D->>OT: Push 1 (dev:test), T1 to T5, discover
    D->>D: C2 docs, local checks
    D->>OD: push dev
    D->>OT: Push 2 (dev:test), T1 to T5 (T2 update form), discover
    OT->>OB: Promotion (test:beta), beta gate, B1 to B4
    D->>D: D commit, local checks + drill checks
    D->>OD: push dev
    D->>OT: D (dev:test), T1 to T5, discover
    D->>D: R commit (git revert --no-commit D)
    D->>OD: push dev only (R on origin/dev before D reaches beta)
    OT->>OB: D (test:beta), shift, drill traffic, R1 to R6
    D->>D: wait for beta idle and Version alarm OK
    D->>OT: R (dev:test), local checks, T1 to T5, discover
    OT->>OB: R (test:beta), full beta gate, B1 to B4
    D->>OD: final commits (Record, CHANGELOG, spec documents, Upstream report), dev only
    D->>D: completion check
```

Corrective pushes repeat the `dev` to `test` (and, for a `beta` failure, `test` to `beta`) step that failed, within the shared cap of 3 (Requirement 10.11).

### Drill states

```mermaid
stateDiagram-v2
    [*] --> Preconditions
    Preconditions --> DOnTest: B1 to B4 passed, alarm OK, pipelines idle, index empty, no extra POST this hour
    DOnTest --> ROnDev: T1 to T5 and discover pass on test
    ROnDev --> DOnBeta: R pushed to origin/dev, beta gate steps 1, 2, 3, 5
    DOnBeta --> WatchShift: Beta pipeline running D
    WatchShift --> Traffic: deployment InProgress and alarm ExecutedVersion = Candidate
    WatchShift --> Stop: alarm not on Candidate, or no deployment in 30 min
    Traffic --> Proof: first 5xx
    Traffic --> Stop: 36 requests without 5xx, or guard blocks requests
    Proof --> WaitOK: R1 to R6 pass
    Proof --> Stop: no ALARM in 5 min, not stopped in 2 min after ALARM, deployment Succeeded, or R6 fails
    Stop --> WaitIdle: no requests, no AWS write, record
    WaitIdle --> WaitOK: Beta pipeline idle within 60 min
    WaitIdle --> Report: still busy after 60 min
    WaitOK --> RThroughTestAndBeta: Version alarm OK within 15 min
    WaitOK --> Report: alarm stays ALARM
    RThroughTestAndBeta --> Healthy: B1 to B4 on R's beta run
    Healthy --> [*]
    Report --> [*]
```

## Conventions used in every step

- Paths are relative to the repository root. `INFRA=application-infrastructure`, `RF=application-infrastructure/src/lambda/read-function`, `GUARD=$RF/tests/unit/architecture/rollback-alarm-template.jest.mjs`, `SPEC=.kiro/specs/0-0-8-version-scoped-rollback-alarms`, `UPSTREAM=.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md`.
- **Two kinds of shell.** A *test shell* runs lint, Jest, `sam validate --lint`, and the mutation checks, and loads no stage file, so no test process inherits a stage value. A *stage shell* starts with a Clean load of exactly one stage file (R0) and runs only git, AWS, `curl`, the translator, and the scan. Every tool call starts a new shell, so every block sets up again.
- Jest is always called through its binary from a shell under `timeout 300s`. No test calls `npm test` or starts a test runner. Before and after each run, `ps aux | grep -E "jest" | grep -v grep` is checked; other agents' processes are left alone.
- New YAML and JavaScript use 2-space indentation, single quotes in JavaScript, semicolons, JSDoc on every helper, and `>!` comments on the lines that protect the rollback.
- Commit messages start with `0-0-8-version-scoped-rollback-alarms:`, are written to a message file outside the repository, and are used with `git commit -F`, so the scan reads exactly what is committed. Files are staged by explicit path.
- Shell snippets in this document name variables, never values. Built names are written as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-…` with the stage named, and account IDs as `<account-id>`.

## Components and Interfaces

### 1. Version alarm (Requirement 1)

Inserted in `template.yml` directly after `ReadLambdaErrorAlarmNotification` (ends at line 2324) and before `# -- ApiGateway Error Alarm --` (line 2326), so it sits after the Function-wide alarm and its Notification topic (Requirement 1.1). Exact text, with the blank line before it that the file uses between resources:

```yaml
  # -- Read Lambda Function Version Error Alarm (rollback gate) --
  # 0-0-8-version-scoped-rollback-alarms
  # >! In PROD (beta and prod alike) this is the only alarm in ReadLambdaFunction's
  # >! DeploymentPreference.Alarms, so CodeDeploy stops and rolls back a shift on the
  # >! errors of the version being deployed, not on the errors of every version (Q1, Q9).
  # >! It also exists in TEST, without actions and outside the deployment group, so the
  # >! test stage can prove that its exact dimension set receives datapoints. A silent
  # >! alarm cannot stop a bad deploy, and nothing else would show the mistake (Q3).
  # >! Guarded by read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs.

  ReadLambdaVersionErrorsAlarm:
    Type: "AWS::CloudWatch::Alarm"
    Condition: IsNotDevelopment # TEST and PROD; not created for local DEV deploys
    Properties:
      AlarmName: !Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors'
      AlarmDescription: "Read Lambda Function errors > 0 in 60 s for the version being deployed only. Gates the Read function's CodeDeploy shift in PROD. Inert in TEST (no actions, not in the deployment group)."
      MetricName: Errors
      Statistic: Sum
      ComparisonOperator: GreaterThanThreshold
      Threshold: 0
      Period: 60
      EvaluationPeriods: 1
      DatapointsToAlarm: 1
      # >! notBreaching: a candidate that receives no request during the shift must not block
      # >! the deploy. The cost is that wrong dimensions would also read as OK, so the guard
      # >! test pins them and the test and beta checks prove they receive datapoints.
      TreatMissingData: notBreaching
      Namespace: AWS/Lambda
      # >! ExecutedVersion is the version CloudFormation just published (SAM's documented
      # >! pattern). CloudFormation updates it in place after the new version exists and before
      # >! the alias update starts the shift, so only the candidate's errors count. Resource
      # >! must name the AutoPublishAlias (live); Lambda publishes no other qualifier here.
      # >! Lambda Errors counts timeouts, out-of-memory, init or import failures, and crashes.
      # >! The handler's HTTP 500 responses and the JSON-RPC -32603 results are not Lambda
      # >! errors and do not trip this alarm (PLAN.md N1; spin-off S1 covers them).
      Dimensions:
        - Name: FunctionName
          Value: !Ref ReadLambdaFunction
        - Name: Resource
          Value: !Sub '${ReadLambdaFunction}:live'
        - Name: ExecutedVersion
          Value: !GetAtt ReadLambdaFunction.Version.Version
      # >! Actions follow CreateAlarms, the condition that creates the topic, so the topic is
      # >! referenced only where it exists. TEST: no actions and no email (Q3). PROD: the
      # >! existing topic; no new email subscription (Q1).
      ActionsEnabled: !If [CreateAlarms, true, false]
      AlarmActions: !If [CreateAlarms, [!Ref ReadLambdaErrorAlarmNotification], !Ref 'AWS::NoValue']
```

How each criterion is met:

| Criterion | Where |
|-----------|-------|
| 1.1 Type, position, `Condition: IsNotDevelopment` | Header, `Type`, `Condition` |
| 1.2 `AWS/Lambda` `Errors` `Sum` | `Namespace`, `MetricName`, `Statistic` |
| 1.3 Three dimensions | `Dimensions` |
| 1.4 Period and thresholds, `notBreaching` | `Period` to `TreatMissingData` |
| 1.5 `AlarmName`, `AlarmDescription`; name checked by hand | `AlarmName`, `AlarmDescription`; R15 "Alarm name check" (OP1, no MCP call) |
| 1.6 `ActionsEnabled`, `AlarmActions`, no new subscription | Last two properties; the topic is unchanged |
| 1.7 `>!` comments: `notBreaching`, `ExecutedVersion`, N1, TEST without actions | The four `>!` blocks |
| 1.8 No new parameter, condition, `StageId` condition, or `template-configuration.json` change | Only existing conditions are used; A7 enforces it |

**Name check by hand (Requirement 1.5, OP1).** `${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors` follows `Prefix-ProjectId-StageId-Resource` in `AGENTS.md` section 3.2: the three parameters come first, joined by hyphens, and `ReadFunctionVersionErrors` is PascalCase with no acronym, purpose first like the function's own `ReadFunction`. A CloudWatch alarm name may be up to 255 characters. The result is recorded in the Record; T3 shows the name the stack creates.

**M3 (Requirement 2.4).** The new resource contains neither `UnverifiedRequestCount` nor `/Ingress`, so `origin-secret-template.test.js:496-503` still passes; the full Jest run in L1 shows it.

### 2. Deployment preference (Requirement 2)

`template.yml:838-842` changes on one line, plus a `>!` comment above `Alarms:`:

```yaml
      DeploymentPreference:
        Enabled: !If [ IsProduction, True,  False]
        Type: !If [ IsProduction, !Ref FunctionGradualDeploymentType, "AllAtOnce"]
        Role: !Ref DeployRole
        # >! 0-0-8-version-scoped-rollback-alarms: in PROD (beta and prod alike) the shift is
        # >! gated only by the Version alarm, which counts the errors of the version being
        # >! deployed. ReadLambdaErrorsAlarm stays for email and the dashboard (Q1, Q9).
        # >! TEST and DEV list no alarm. Guarded by rollback-alarm-template.jest.mjs (A5).
        Alarms:
          Fn::If:
            - CreateAlarms
            - - !Ref ReadLambdaVersionErrorsAlarm
            - - !Ref 'AWS::NoValue'
```

`Enabled`, `Type`, `Role`, `AutoPublishAlias`, the Function-wide alarm (logical ID, definition, `Condition: CreateAlarms`, action), the Notification topic, `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, `DocIndexerErrorsAlarm`, and `template-dashboard.yml` are not touched, and the existing alarms stay without an `AlarmName` (Requirement 2.3). The `git diff` of Push 1 for `template.yml` is therefore one changed line, four added comment lines, and the added alarm block.

### 3. Guard test (Requirement 3)

#### 3.1 File, imports, and discovery

- **Path:** `application-infrastructure/src/lambda/read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs`.
- **Imports:** `describe`, `it`, `expect`, `beforeAll` from `@jest/globals` (resolved through `jest`'s own dependency, OP2); `node:fs`, `node:path`, `node:url` (`fileURLToPath`); `js-yaml` (production dependency `^4.3.2`). No change to `package.json` or the lockfile.
- **Collected:** `jest.config.js:4` includes `**/tests/**/*.jest.mjs`; `.mjs` files are not matched by Jest's default `babel-jest` transform (`\.[jt]sx?$`), so the file runs as native ESM under `--experimental-vm-modules`, which the `test` script passes. The ESM discovery probe printed a `PASS` line with the package's own config and setup file.
- **Linted:** `eslint . --max-warnings 0` lints `**/*.mjs` (`eslint.config.js:3`), with `sourceType: 'module'` (`:44-45`) and the test globals (`:52`). The rules that matter are `indent` 2, `quotes` single, `semi`, `curly` `all`, `brace-style` `1tbs`, `no-unused-vars`, `prefer-const`, `no-multiple-empty-lines` (max 1), and `eol-last`. There is no `no-undef`, but the file uses only imported names.
- **Pipeline guard:** `tests/repo-checks/pipeline-guard.jest.mjs` (prune spec) requires every test file to be discovered (G3) and forbids skip calls (G6). The file meets both.
- **Constraints:** no network, no child process, no `.env` read, no test runner call, no property test; Jest's default 5 s timeout per test holds (workspace rules).

#### 3.2 Copied schema helpers

`buildCfnSchema` and `loadTemplate` are copied from `origin-secret-template.test.js:74-130` with the same `CFN_TAGS` table, so `!If [a, b, c]` parses as `{ 'Fn::If': [a, b, c] }`. They are copied, not imported, because the other file is a CommonJS test and shared helpers between suites are not used (Requirement 3.1). The path resolution changes for ESM:

```javascript
// application-infrastructure/ is six levels above this file:
// architecture -> unit -> tests -> read-function -> lambda -> src -> application-infrastructure
const HERE = path.dirname(fileURLToPath(import.meta.url));
const INFRA_ROOT = path.resolve(HERE, '../../../../../..');
const TEMPLATE_PATH = path.join(INFRA_ROOT, 'template.yml');
```

`loadTemplate` throws when the file is missing, naming this file in its message, so a moved template cannot make the test pass vacuously.

#### 3.3 Condition walk for A7

Two pure helpers:

- `collectConditionNames(node, found)` walks a template node and collects every condition it uses: a resource-level `Condition: <name>`, the first element of each `Fn::If`, and each `{ Condition: <name> }` reference.
- `collectParameterReferences(conditionName, conditions, seen, found)` walks one entry of `Conditions`, follows every nested `{ Condition: <name> }` (with `seen` against loops), and collects every `Ref` name and every `${Name}` inside an `Fn::Sub` string. It throws when a used condition is not defined, so a typo cannot pass.

A7 runs the first helper over the whole Version alarm resource and over `DeploymentPreference.Alarms`, checks that the set includes the alarm's own `Condition`, then runs the second helper for each name and expects the union of referenced names to be exactly `['DeployEnvironment']`. A condition on `StageId`, on any other parameter, or on a pseudo parameter such as `AWS::StackName` fails it. The scope is the one Requirement 3.8 names: the alarm and `DeploymentPreference.Alarms`, not `Enabled` or `Type`.

#### 3.4 Assertions

| Block | `it` | Requirement | Asserts |
|-------|------|-------------|---------|
| `describe('Version alarm definition')` | `A1` | 3.2 | `ReadLambdaVersionErrorsAlarm` exists, `Type` `AWS::CloudWatch::Alarm`, `Namespace` `AWS/Lambda`, `MetricName` `Errors`, `Statistic` `Sum` |
| | `A2` | 3.3 | `ReadLambdaFunction.Properties.AutoPublishAlias` is a non-empty string `<alias>`; dimension names are exactly `ExecutedVersion`, `FunctionName`, `Resource` (sorted, each once); `FunctionName` is `{ Ref: 'ReadLambdaFunction' }`; `Resource` is `{ 'Fn::Sub': '${ReadLambdaFunction}:<alias>' }`; `ExecutedVersion` is a `Fn::GetAtt` whose target, joined with `.` when written as a list, is `ReadLambdaFunction.Version.Version` |
| | `A3` | 3.4 | `Period` 60, `EvaluationPeriods` 1, `DatapointsToAlarm` 1, `ComparisonOperator` `GreaterThanThreshold`, `Threshold` 0, `TreatMissingData` `notBreaching`, compared as one object so a failure shows every difference |
| `describe('A4: environment wiring')` | `A4 TEST: exists in TEST and PROD, not in DEV` | 3.5 | `Condition` is `IsNotDevelopment`; `Conditions.IsNotDevelopment` equals `{ 'Fn::Not': [{ 'Fn::Equals': [{ Ref: 'DeployEnvironment' }, 'DEV'] }] }` |
| | `A4 PROD: actions only where CreateAlarms creates the topic` | 3.5 | `ActionsEnabled` equals `{ 'Fn::If': ['CreateAlarms', true, false] }`; `AlarmActions` equals `{ 'Fn::If': ['CreateAlarms', [{ Ref: 'ReadLambdaErrorAlarmNotification' }], { Ref: 'AWS::NoValue' }] }`; `Conditions.CreateAlarms` equals `{ 'Fn::Equals': [{ Ref: 'DeployEnvironment' }, 'PROD'] }`; the topic's `Condition` is `CreateAlarms` |
| `describe('A5: deployment preference')` | `A5` | 3.6 | `DeploymentPreference.Alarms` equals `{ 'Fn::If': ['CreateAlarms', [{ Ref: 'ReadLambdaVersionErrorsAlarm' }], [{ Ref: 'AWS::NoValue' }]] }`, and its JSON does not contain `"ReadLambdaErrorsAlarm"` (checked first, for a clear message) |
| `describe('A6: function-wide alarm')` | `A6` | 3.7 | `ReadLambdaErrorsAlarm` exists, `Type` `AWS::CloudWatch::Alarm`, `Condition` `CreateAlarms`, `AlarmActions` contains `{ Ref: 'ReadLambdaErrorAlarmNotification' }` |
| `describe('A7: conditions read DeployEnvironment only')` | `A7` | 3.8 | Section 3.3 |

The topic-condition check in A4 is the guard for "refer to the Notification topic only where `CreateAlarms` creates it" (Requirement 1.6). It is one more equality on a resource the requirement already names.

#### 3.5 Skeleton

```javascript
/**
 * Architecture test for the Read function's rollback alarm wiring in template.yml
 *
 * During a PROD shift (beta and prod alike), CodeDeploy rolls the Read function back on the
 * errors of the version being deployed. This test reads template.yml and fails when the
 * Version alarm, its conditions, or DeploymentPreference.Alarms drift:
 *
 *   A1  ReadLambdaVersionErrorsAlarm exists and counts AWS/Lambda Errors (Sum)
 *   A2  Its dimensions are exactly FunctionName, Resource (<fn>:<AutoPublishAlias>), ExecutedVersion
 *   A3  Period 60, 1 of 1, > 0, TreatMissingData notBreaching
 *   A4  Exists in TEST and PROD (IsNotDevelopment); actions only in PROD (CreateAlarms)
 *   A5  DeploymentPreference.Alarms lists only the Version alarm in PROD and none otherwise
 *   A6  ReadLambdaErrorsAlarm still exists for email and the dashboard
 *   A7  Every condition used reads DeployEnvironment only, never StageId or another parameter
 *
 * >! With TreatMissingData notBreaching, an alarm whose dimensions match no published metric
 * >! stays OK forever and never stops a deploy. Nothing else would show that mistake.
 *
 * Reads template.yml only. No network, no AWS, no child process.
 *
 * Spec: .kiro/specs/0-0-8-version-scoped-rollback-alarms/ (design.md, component 3)
 * Requirements: 1, 2, 3
 *
 * @module tests/unit/architecture/rollback-alarm-template
 */
import { describe, it, expect, beforeAll } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

// (path constants as in 3.2)
const VERSION_ALARM = 'ReadLambdaVersionErrorsAlarm';
const FUNCTION_WIDE_ALARM = 'ReadLambdaErrorsAlarm';
const TOPIC = 'ReadLambdaErrorAlarmNotification';
const FUNCTION = 'ReadLambdaFunction';
const ENVIRONMENT_PARAMETER = 'DeployEnvironment';
const NO_VALUE = Object.freeze({ Ref: 'AWS::NoValue' });
// (CFN_TAGS, buildCfnSchema, loadTemplate copied from origin-secret-template.test.js, with JSDoc)

/**
 * Collect the names of the conditions a template node uses: a resource-level Condition,
 * the first element of each Fn::If, and each { Condition: name } reference.
 *
 * @private
 * @param {*} node - Any parsed template node
 * @param {Set<string>} [found=new Set()] - Accumulator
 * @returns {Set<string>} The condition names
 */
function collectConditionNames(node, found = new Set()) {
  if (Array.isArray(node)) {
    node.forEach(item => collectConditionNames(item, found));
  } else if (node !== null && typeof node === 'object') {
    Object.entries(node).forEach(([key, value]) => {
      if (key === 'Condition' && typeof value === 'string') {
        found.add(value);
      } else if (key === 'Fn::If' && Array.isArray(value) && typeof value[0] === 'string') {
        found.add(value[0]);
        value.slice(1).forEach(branch => collectConditionNames(branch, found));
      } else {
        collectConditionNames(value, found);
      }
    });
  }
  return found;
}

/**
 * Collect every name a condition references through Ref or an Fn::Sub placeholder,
 * following nested { Condition: name } references.
 *
 * @private
 * @param {string} conditionName - Name in the template's Conditions section
 * @param {Object} conditions - The parsed Conditions section
 * @param {Set<string>} [seen=new Set()] - Conditions already walked, against loops
 * @param {Set<string>} [found=new Set()] - Accumulator
 * @returns {Set<string>} The referenced parameter (or pseudo parameter) names
 * @throws {Error} When a used condition is not defined
 */
function collectParameterReferences(conditionName, conditions, seen = new Set(), found = new Set()) {
  // (as in section 3.3: walk Ref, Fn::Sub placeholders, and nested Condition references)
}

/**
 * Return the target of an Fn::GetAtt as "Resource.Attribute", for the short and long forms.
 *
 * @private
 * @param {*} value - A parsed intrinsic
 * @returns {string|undefined} The dotted target, or undefined when the value is not a GetAtt
 */
function getAttTarget(value) {
  const att = value !== null && typeof value === 'object' ? value['Fn::GetAtt'] : undefined;
  return Array.isArray(att) ? att.join('.') : att;
}

describe('Architecture: rollback alarm wiring in template.yml', () => {
  let template;
  let alarm;
  let props;

  beforeAll(() => {
    template = loadTemplate(TEMPLATE_PATH);
    alarm = (template.Resources || {})[VERSION_ALARM] || {};
    props = alarm.Properties || {};
  });

  describe('Version alarm definition', () => {
    it('A1: ReadLambdaVersionErrorsAlarm counts AWS/Lambda Errors (Sum)', () => { /* section 3.4 */ });
    it('A2: dimensions are FunctionName, Resource on the alias, and ExecutedVersion on the published version', () => {
      // >! A wrong or missing dimension leaves the alarm OK forever (notBreaching)
    });
    it('A3: one 60 s period, more than 0 errors, missing data not breaching', () => { /* section 3.4 */ });
  });

  describe('A4: environment wiring', () => {
    it('A4 TEST: exists in TEST and PROD, not in DEV', () => { /* section 3.4 */ });
    it('A4 PROD: actions only where CreateAlarms creates the topic', () => { /* section 3.4 */ });
  });

  describe('A5: deployment preference', () => {
    it('A5: PROD lists only the Version alarm; TEST and DEV list none', () => {
      // >! The Function-wide alarm must not gate the shift: old-version errors would roll back a healthy candidate (Q1)
    });
  });

  describe('A6: function-wide alarm', () => {
    it('A6: ReadLambdaErrorsAlarm stays for email and the dashboard', () => { /* section 3.4 */ });
  });

  describe('A7: conditions read DeployEnvironment only', () => {
    it('A7: no condition used by the alarm or DeploymentPreference.Alarms reads StageId or another parameter', () => {
      // >! beta must run the template branch prod receives (Q9, Q10)
      const used = collectConditionNames(alarm);
      collectConditionNames(template.Resources[FUNCTION].Properties.DeploymentPreference.Alarms, used);
      expect(used.has(alarm.Condition)).toBe(true);
      const referenced = new Set();
      used.forEach(name => collectParameterReferences(name, template.Conditions || {}, new Set(), referenced));
      expect([...referenced]).toEqual([ENVIRONMENT_PARAMETER]);
    });
  });
});
```

Every comment in the skeleton that stands for code (`/* section 3.4 */`, the `collectParameterReferences` body) is replaced by the assertions in section 3.4 and the walk in section 3.3. The prototype of this skeleton passed `eslint --stdin` with the package config.

### 4. Documentation (Requirement 5)

All edits follow the Markdown standard: a language on every fence, no skipped heading level, relative links that resolve, no stage value and no account ID (Requirement 5.5). Example commands keep each page's existing placeholders (`<application-stack-name>`, `<alarm-name>`, `acme-…`, `--region us-east-1`). The heading "Testing the rollback" keeps its text, so the link `../admin-ops/deployment/README.md#testing-the-rollback` from `gradual-deployment.md:61` still resolves. All edits except the drill timings go in Push 2; the timings go in the final task (DF4).

#### 4.1 `docs/admin-ops/deployment/README.md`

| Place | What the passage will say |
|-------|---------------------------|
| Rollback bullet (`:84`) | On every PROD stage (`beta` and `prod`), CodeDeploy checks `ReadLambdaVersionErrorsAlarm` during the shift. It counts Lambda `Errors` of the version being deployed only (dimensions `FunctionName`, `Resource` `<function-name>:live`, `ExecutedVersion`) over a 60 second period and goes to `ALARM` on the first error; CloudFormation points it at each new version before the alias starts to move. Keep the existing sentences on the stop (`Stopped`, `ALARM_ACTIVE`), the rollback deployment, `UPDATE_ROLLBACK_COMPLETE` about 40 seconds after the alarm, and PostDeploy not running. Replace "not scoped to a version" with: the alarm sees only what Lambda counts as an error (timeouts, out-of-memory, init or import failures, crashes), not the handler's HTTP 500 responses or JSON-RPC `-32603` results, and it sees nothing when no request reaches the new version during the shift. `ReadLambdaErrorsAlarm` still watches the whole function and sends email but is no longer in the deployment group. The `test` stage has the same Version alarm with actions disabled and outside its deployment group, so it never stops a deploy there |
| After "Recovering after a rolled-back deploy" (`:113`) | A `> **Note**:` on stale `ALARM` (N3): CloudWatch keeps an alarm's state when CloudFormation updates its definition. If the Version alarm is still in `ALARM` when a fix-forward deploy starts, the deploy points it at the new version, but the state stays `ALARM` until the next evaluation, about a minute later, and CodeDeploy can stop the fix. Wait until `ReadLambdaVersionErrorsAlarm` is `OK`, then start a new pipeline execution or push the fix. One `bash` example with `aws cloudwatch describe-alarms --alarm-names <alarm-name> --query 'MetricAlarms[0].StateValue' --output text --region us-east-1` |
| "Testing the rollback" (`:115-136`) | The lookup uses `--logical-resource-id ReadLambdaVersionErrorsAlarm`, and the text says the alarm name is `<Prefix>-<ProjectId>-<StageId>-ReadFunctionVersionErrors`. One sentence: forcing `ReadLambdaErrorsAlarm` still sends its email but no longer stops a deploy, because it is not in the deployment group; on `test` neither alarm stops a deploy. The warning paragraph keeps its content and names the Version alarm |
| New paragraph at the end of "Testing the rollback" (final task) | "Testing with a real failure": a deploy whose new version failed at init on `beta` on `<date>` was stopped and rolled back by the Version alarm; measured times from the first failed request to `ALARM`, from `ALARM` to the stop, and from the stop to `UPDATE_ROLLBACK_COMPLETE` (R5), as observed values in seconds, without any account, function, deployment, or stack identifier |

#### 4.2 `docs/developer/gradual-deployment.md`

| Place | What the passage will say |
|-------|---------------------------|
| Overview (`:5`) | "…rolls it back when `ReadLambdaVersionErrorsAlarm`, which counts only the new version's Lambda errors, fires." The rest of the paragraph stays |
| Rollback paragraph (`:53`) | If `ReadLambdaVersionErrorsAlarm` (PROD stages) sees one Lambda error from N+1 in a 60 second period during the shift, CodeDeploy stops the deployment and rolls back; keep the existing sentences on `ALARM_ACTIVE`, N staying live, N+1 deleted, `UPDATE_ROLLBACK_COMPLETE`, and N reading what N+1 wrote. Replace the last sentence: errors from N do not count, because the alarm's `ExecutedVersion` dimension is N+1. `test` has the same alarm without actions, outside its deployment group |
| New paragraph after `:53` | What rolls back and what does not (N1): a change that breaks a tool does not roll back. The handler turns an exception into an HTTP 500 response, and the JSON-RPC router returns a tool failure as HTTP 200 with error `-32603`; Lambda counts neither as an error. Only crashes, timeouts, out-of-memory, and init or import failures (for example a missing production dependency or layer module) count. And with little traffic during a shift, the new version may receive no request at all. Test tool behavior before you push |
| Operator test (`:61`) | Force `ReadLambdaVersionErrorsAlarm` (not `ReadLambdaErrorsAlarm`, which no longer stops a deploy) into `ALARM` with `aws cloudwatch set-alarm-state` during a shift; the rest stays, including the link |

The page's "The guard test" section describes `openapi-integration-targets.test.js` and is not extended (Requirement 5.2 names three passages; see Decisions).

#### 4.3 `ARCHITECTURE.md`

| Place | Change |
|-------|--------|
| Environment Strategy, `test` row (`:951`) | "no alarms/dashboards" becomes "one alarm without actions (the Version alarm), no dashboards" (DF5) |
| Conditional resources list (`:959`) | "CloudWatch Alarms: Read Lambda version errors (the only alarm in the Read function's CodeDeploy deployment group), Read Lambda errors, Read Lambda latency, API Gateway errors, Doc Indexer errors". A sentence after the list: TEST stacks create one of them, the Read Lambda version errors alarm, with actions disabled and outside the deployment group. The heading at `:957` keeps its text |
| Alarm table (`:965-972`) | New first row `Read Lambda Version Errors (deployment group)` with `Errors (Sum), the version being deployed` / `> 0` / `1 min`. The `Read Lambda Errors` row gets "(email and dashboard only)". A sentence under the table: TEST creates only the version alarm, without actions |
| Inventory (`:1081`) | `CloudWatch Alarms (5 in PROD, 1 in TEST)` / `CloudWatch Alarms` / `Per alarm` |
| Scenario 1 (`:1094`, `:1107`) | Assumption "One CloudWatch alarm (the Version alarm, TEST, no actions)"; row `1 standard alarm × $0.10` / `$0.00 (free tier)`. Total and the sentence at `:1112` stay ($0.00, within the 10 free alarms) |
| Scenario 2 (`:1146`, `:1150`) | `5 standard alarms × $0.10` / `$0.50`; total `~$15.16 / month` |
| Free tier (`:1163-1164`) | `CloudWatch: 10 alarms free` / `−$0.50`; total savings `−$8.03` |
| Cost summary (`:1171-1172`) | With free tier `~$7.13` and `~$85.56` (unchanged: 15.16 − 8.03); no free tier `~$15.16` and `~$181.92` |
| Breakdown (`:1181`) | `CloudWatch Alarms ██  $0.50  (3%)`. The other shares stay as rounded (23%, 46%, 21%, 7%) |

Prices stay at $0.10 per standard alarm per month (`ARCHITECTURE.md:1058`).

#### 4.4 `docs/admin-ops/deployment/cloudformation-parameters.md`

The `test` row (`:87`) Alarms cell becomes `1, without actions (version alarm)`. The header (`:85`) and the other rows stay. No parameter row is added (Requirement 5.4).

#### 4.5 Documents checked, not edited (Requirement 5.6)

In the final task, the agent runs `grep -n -i -E "alarm|rollback|roll back|codedeploy|gradual" DEPLOYMENT.md` and the same over `docs/end-user`, reads each hit, and records in the Record that none describes the Read function's alarm, its deployment group, or how to test a rollback (expected hits: `DEPLOYMENT.md:94`, `docs/end-user/use-cases/README.md:360`, `docs/end-user/tools/README.md:201`). If a hit does describe something this change alters, the agent records it as a deviation and reports it instead of editing (Requirement 5.7).

### 5. Changelog (Requirement 6)

Written in the final task only. First the version lookup, repeated in that task:

```bash
grep -n -E '^## v[0-9]+\.[0-9]+\.[0-9]+ \(' CHANGELOG.md | head -3
grep -c -E '^## v[0-9]+\.[0-9]+\.[0-9]+ \(unreleased\)$' CHANGELOG.md
```

Write only when the first line is `## v0.0.8 (unreleased)` and the count is `1`. Otherwise leave `CHANGELOG.md` unchanged, record why, and report it (Requirement 6.1). The entry goes at the end of the existing `### Changed` list (after the sub-bullet that ends at line 36 today), so no other entry, dated section, or intro line (including `- TODO` under the heading) changes (Requirement 6.5):

```markdown
- **`template.yml`: rollback alarm watches the version being shifted** - In PROD, the Read function's CodeDeploy deployment group now lists only the new `ReadLambdaVersionErrorsAlarm`, which counts Lambda `Errors` of the version being deployed (`ExecutedVersion`) over a 60 second period and alarms on the first error. TEST stacks get the same alarm without actions and outside the deployment group. Every PROD stack, `beta` and `prod` alike, is affected from the deploy that carries this release. `ReadLambdaErrorsAlarm` remains for email and the dashboard but no longer stops a deploy. To test a rollback, force `ReadLambdaVersionErrorsAlarm`, not `ReadLambdaErrorsAlarm`, into `ALARM` during a shift. The alarm sees timeouts, out-of-memory, init failures, and crashes, not HTTP 500 responses or JSON-RPC `-32603` results; see [Gradual deployment](docs/developer/gradual-deployment.md). [Spec: 0-0-8-version-scoped-rollback-alarms](.kiro/specs/0-0-8-version-scoped-rollback-alarms/)
```

The spec link is last and there is no issue link (Requirement 6.4). The title uses the component in backticks inside the bold text and ` - ` after it, like the other `Changed` entries (Requirement 6.2).

### 6. Upstream finding S2 and spin-off draft S1 (Requirement 17)

**Starter check (read-only, before writing).** In the final task, in a test shell:

```bash
STARTER_DIR="$(mktemp -d)"   # outside the repository
GIT_TERMINAL_PROMPT=0 timeout 120s git clone --depth 1 --no-tags --quiet \
  https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs.git "$STARTER_DIR/starter"
git -C "$STARTER_DIR/starter" log -1 --format='%H %cs'
grep -rn -E 'DeploymentPreference|AWS::CloudWatch::Alarm|Period:|Threshold:|Name: (FunctionName|ExecutedVersion|Resource)' \
  --include='template*.yml' "$STARTER_DIR/starter"
grep -rn -E 'catch *\(|statusCode|500' --include='index.js' "$STARTER_DIR/starter" | head -40
rm -rf "$STARTER_DIR"
```

It records the starter commit and date and what its template and handler show. No MCP tool, no credentials, nothing is written to the repository. If the clone fails, the finding says the starter was not re-checked, and the N1 point is left out (Requirement 17.1).

**S2 in the Upstream report.** After `git status --porcelain -- .kiro/specs/0-0-8-upstream-alias-integration-report/` prints nothing (otherwise the text goes into the Record and is reported, Requirement 17.2), a new section `## Finding 5: the starter's rollback alarm watches the whole function` goes after Finding 4 and before "Expected outcome". The summary and "To do" lists are not changed, as when Finding 4 was added. Outline:

1. What the starter does: `DeploymentPreference.Alarms` gates on a function-wide `Errors` alarm (`FunctionName` only, 900 s period, threshold more than 1), with the starter commit checked. During a shift that mixes the old and new versions' errors and needs 2 errors in 15 minutes.
2. SAM's documented pattern: an `Errors` alarm with `FunctionName`, `Resource` `${Fn}:live`, and `ExecutedVersion` `!GetAtt Fn.Version.Version`, 60 s, threshold 0 ([SAM gradual deployments guide](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html)).
3. Result here: on `beta`, a candidate that failed at init was stopped by such an alarm and rolled back; R1 to R5 as times and statuses only, with no account, function, deployment, or stack identifier.
4. Only if the starter's handler has the same catch-all: Lambda `Errors` does not see handled failures (HTTP 500, JSON-RPC errors), so the alarm catches crashes, timeouts, and init failures only.
5. Hook naming: SAM's reference PreTraffic hook is named `CodeDeployHook_*` and needs `codedeploy:PutLifecycleEventHookExecutionStatus` and `lambda:InvokeFunction` on the target; CodeDeploy runs it with the pipeline-provided `DeployRole`, whose permissions are the pipeline template's to grant.
6. Suggested starter change: the version-scoped alarm in the deployment group, the function-wide alarm kept for notification only.

Staged by its explicit path, scanned (R1), committed on `dev` with `0-0-8-version-scoped-rollback-alarms: upstream finding on the starter's rollback alarm`, and pushed to `dev` only (Requirement 17.3).

**S1 draft in the Record (Requirement 17.4).** Title "Read function: PreTraffic smoke-test hook so a broken tool stops the shift". Sections: Problem (N1, low traffic during a shift, the 100% step not watched); Proposal (a `CodeDeployHook_`-prefixed Lambda hook that invokes the Candidate with `server/discover` and one cheap `tools/call`, fails on a non-200 or a JSON-RPC error, and reports with `PutLifecycleEventHookExecutionStatus`); Option S3 (a version-scoped handled-error metric written with Embedded Metric Format, alarmed and added to the deployment group); Dependencies (the pipeline's `DeployRole` permissions, an upstream concern; the ingress guard, which refuses a direct invocation without the origin secret, `read-function/index.js:138-148`); Acceptance (a beta drill with a tool that returns `-32603` rolls back). The agent does not file it.

## Data Models

No stored data, API contract, cache key, template parameter, condition, or IAM change. One new AWS resource per non-DEV stack (the Version alarm) and one changed property on the SAM-generated deployment group in PROD. New repository files: the Guard test and `VERIFICATION.md`. `read-function/index.js` has no net change after R.

## Correctness Properties

| # | Property | Checked by |
|---|----------|------------|
| CP1 | In every non-DEV stack the Version alarm watches the currently published version's `Errors` through the `live` alias, with exactly the three dimensions | A1 to A3; L4; T3, T4; B2, B3; R1, R4 |
| CP2 | In PROD the deployment group lists exactly the Version alarm; in TEST and DEV it lists none | A5; L4; T5; B1 |
| CP3 | The alarm has actions exactly where the Notification topic exists | A4; L4; T3; B2 |
| CP4 | The wiring depends on `DeployEnvironment` only, so `beta` and `prod` take the same branch | A7; L2 (M8) |
| CP5 | In PROD the alarm points at the Candidate before the shift starts | B3 ordering; R11 shift check (Requirement 13.1) |
| CP6 | A Lambda error on the Candidate during a PROD shift stops it and rolls it back | R1 to R6 |
| CP7 | No drill code remains on `dev`, `test`, or `beta`, and `beta` runs the reverted code | Beta gate step 4; R13 |
| CP8 | No stage value reaches a commit, a record, or printed output | R0 `mask` and query rules; R1 scan per commit |

## Testing Strategy

### Local verification before each push (Requirement 4)

Run before Push 1, Push 2, each Corrective push, D, and R (Requirement 4.1), after the change under test is committed locally on `dev` and before the push (Requirement 4.4). L1 to L3 run in a test shell; L4 runs in two stage shells.

| Step | What | Pass |
|------|------|------|
| L1 | Lint and Jest in the Read function package | Lint exit 0; Jest no failure; `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs` present; M3 passes; counts recorded as the Build baseline |
| L2 | Mutations M1 to M8, each alone on `template.yml`, Guard test only | Each fails at least the assertion in the table; after `git restore`, `git status --porcelain -- application-infrastructure/template.yml` is empty and L1 passes again |
| L3 | `sam validate --lint` from `application-infrastructure` | See DF1 |
| L4 | `aws-sam-translator` on the real template, TEST set (Test file) and PROD set (Beta file), each with a Clean load of its own file | Every line of the check list below |

#### L1 Lint and Jest

```bash
cd application-infrastructure/src/lambda/read-function
ps aux | grep -E "jest" | grep -v grep          # note other agents' processes; leave them alone
timeout 300s npm run lint; echo "lint exit=$?"
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js 2>&1 |
  grep -E '^(PASS|FAIL) .*rollback-alarm-template|^(PASS|FAIL) .*origin-secret-template|^Test Suites:|^Tests:'
echo "jest exit=${PIPESTATUS[0]}"
ps aux | grep -E "jest" | grep -v grep          # no process started by this run is left
git -C ../../../.. status --porcelain --untracked-files=no -- application-infrastructure   # no tracked file changed
```

If `node_modules` is missing, run `timeout 300s npm ci --include=dev` first; the lockfile is not changed. The `Test Suites:` and `Tests:` lines are the baseline for R6.

#### L2 Mutations

The mutation script lives outside the repository (`MUTATE="${TMPDIR:-/tmp}/rollback-alarms-mutate.py"`), edits `template.yml` in place, and exits non-zero if an anchor is not found exactly once, so a stale anchor never yields an unmutated file. Anchors inside the alarm are searched only between `\n  ReadLambdaVersionErrorsAlarm:\n` and `\n  # -- ApiGateway Error Alarm --`.

| # | Edit (anchor → replacement) | Expected failing assertion |
|---|------------------------------|----------------------------|
| M1 | Delete `        - Name: ExecutedVersion\n          Value: !GetAtt ReadLambdaFunction.Version.Version\n` | A2 |
| M2 | `!Sub '${ReadLambdaFunction}:live'` → `!Sub '${ReadLambdaFunction}:prod'` | A2 |
| M3 | In the alarm, `      Period: 60\n` → `      Period: 900\n` | A3 |
| M4 | In the alarm, `    Condition: IsNotDevelopment` → `    Condition: CreateAlarms` | A4 TEST |
| M5 | `      ActionsEnabled: !If [CreateAlarms, true, false]` → `      ActionsEnabled: true` | A4 PROD |
| M6 | `            - - !Ref ReadLambdaVersionErrorsAlarm\n` → `            - - !Ref ReadLambdaErrorsAlarm\n` | A5 |
| M7 | `            - - !Ref ReadLambdaVersionErrorsAlarm\n` → the same line plus `              - !Ref ReadLambdaErrorsAlarm\n` | A5 |
| M8 | Insert `  IsBetaOrProdStage: !Not [!Equals [!Ref StageId, "test"]]\n` before `  CreateAlarms: !Equals`, and in the alarm `    Condition: IsNotDevelopment` → `    Condition: IsBetaOrProdStage` | A4 TEST and A7 |

Each mutation, back to back, with nothing else in between:

```bash
F=application-infrastructure/template.yml
[ -z "$(git status --porcelain -- "$F")" ] || { echo "STOP: $F has uncommitted changes"; exit 1; }
python3 "$MUTATE" M1 && git diff --numstat -- "$F"
( cd application-infrastructure/src/lambda/read-function &&
  timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/architecture/rollback-alarm-template.jest.mjs 2>&1 |
  grep -E '✕|^Tests:' )
git restore -- "$F"
git status --porcelain -- "$F"      # must print nothing
```

After M8, L1 runs again. The mutated file is never staged. If another agent shares the working tree, the mutations still touch only `template.yml`, which this spec owns, and each is restored before the next step.

#### L3 `sam validate --lint`

```bash
cd application-infrastructure
SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true timeout 180s sam validate --lint 2>&1 | tail -20
```

Telemetry is off so the command sends nothing. It loads no stage file and makes no AWS call. The output is recorded. Today it fails on two `W8001` warnings; after this change `IsNotDevelopment` is used and only `HasReadLambdaManagedPolicies` remains. DF1 states how that result is read until the owner decides.

#### L4 SAM translation

Once per session, in a test shell:

```bash
# Fixed path outside the repository, because every tool call starts a new shell; deleted at the end of the session
SAMTX="${TMPDIR:-/tmp}/rollback-alarms-samtx"; mkdir -m 700 "$SAMTX" || exit 1
python3 -m venv "$SAMTX/venv" && timeout 300s "$SAMTX/venv/bin/pip" install -q aws-sam-translator pyyaml
"$SAMTX/venv/bin/python" -c 'import samtranslator, yaml; print(samtranslator.__version__, yaml.__version__)'
```

`translate.py` and `check.py` are written into `$SAMTX`. `translate.py`:

1. Parses `template.yml`, `template-openapi-spec.yml`, and `template-dashboard.yml` with `samtranslator.yaml_helper.yaml_parse`, read from the working tree.
2. Replaces `WebApi.Properties.DefinitionBody` with the parsed OpenAPI file and the Resources-level `Fn::Transform` with the parsed dashboard resources, as CloudFormation expands `AWS::Include` before the SAM transform.
3. Replaces every string `CodeUri` and `ContentUri` with `s3://stub-bucket/stub.zip`.
4. Calls `samtranslator.translator.transform.transform(template, {'DeployEnvironment': <TEST|PROD>, 'StageId': os.environ['STAGE_ID']}, loader)` with a managed-policy loader that returns `{}`, so no AWS call is made.
5. Writes the output to the `mktemp` file given as an argument.

`check.py` evaluates the output as CloudFormation would, because the translator leaves `Fn::If` and resource `Condition` unresolved (DF2): it evaluates `Conditions` (`Fn::Equals`, `Fn::Not`, `Fn::And`, `Fn::Or`, `Condition`) with the given `DeployEnvironment`, drops resources whose condition is false, resolves every `Fn::If`, and drops `AWS::NoValue`. It then prints only logical IDs, booleans, and literals:

| Line | TEST pass | PROD pass |
|------|-----------|-----------|
| `alarm exists` | true | true |
| `ActionsEnabled` | `False` | `True` |
| `AlarmActions` | `absent` | `[{Ref: ReadLambdaErrorAlarmNotification}]`, and that topic exists |
| `ExecutedVersion` | `Fn::GetAtt [ReadLambdaFunctionVersion<hash>, Version]`, and that logical ID is an `AWS::Lambda::Version` in the output | same |
| `AlarmConfiguration` | `{}` or absent, no `Alarms` (DF2) | `{Enabled: true, Alarms: [{Name: {Ref: ReadLambdaVersionErrorsAlarm}}]}` exactly |
| `Function-wide alarm exists` | false | true, outside `AlarmConfiguration` |
| `cycle` | none (depth-first walk over `Ref`, `Fn::GetAtt`, `Fn::Sub` placeholders, `DependsOn`, and `UpdatePolicy`) | none |
| Edges (informative) | alias to deployment group, alarm to version | also deployment group to alarm |

Each set runs in its own stage shell with its own file (D7):

```bash
# TEST set. Same block with ./.env-beta and PROD for the PROD set.
set +x; cd "$(git rev-parse --show-toplevel)" || exit 1
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a;
[ -n "$STAGE_ID" ] || { echo "EMPTY: STAGE_ID"; exit 1; }
SAMTX="${TMPDIR:-/tmp}/rollback-alarms-samtx"; . "${TMPDIR:-/tmp}/rollback-alarms-runbook.sh"
OUT="$(mktemp)"
( cd application-infrastructure && AWS_DEFAULT_REGION="$REGION" AWS_EC2_METADATA_DISABLED=true \
  timeout 120s "$SAMTX/venv/bin/python" "$SAMTX/translate.py" TEST "$OUT" 2>&1 | grep -v 'Feature Toggle' | tail -3 | mask )
"$SAMTX/venv/bin/python" "$SAMTX/check.py" "$OUT" TEST | mask
rm -f "$OUT"
```

`STAGE_ID` reaches the translator through the environment, never the command line, and the translated output (which may contain it) stays in the deleted `mktemp` file. The PROD set stands for `prod` as well, because the conditions do not read `StageId` (A7). Only the check lines and the translator version are recorded (Requirement 4.7). `rm -rf "$SAMTX"` at the end of the session.

### Other tests

- **No property test.** Nothing in this spec spawns processes from a test or iterates over inputs, so no `numRuns` setting applies.
- **Stage checks are the integration tests.** T1 to T5 on `test`, B1 to B4 on `beta`, and R1 to R6 in the drill, all read-only (runbook below).
- **Drill code checks** (Requirement 12.4) are in R10.

## Autonomous execution runbook (Requirements 7 to 15)

Permissions (D1, Q5, Q12): commit on `dev`; push `dev`; push `dev:test` and `test:beta` as fast-forwards; read-only AWS on `test` and `beta` with the calls in Requirement 7.3; unkeyed HTTPS `server/discover` POSTs within Requirement 7.5. Nothing else: no `main`, no `github` remote, no force push, rebase, amend, or reset of pushed history, no AWS write (including `set-alarm-state`, `start-pipeline-execution`, `retry-stage-execution`, `deploy stop-deployment`), no SSM or Secrets Manager read, no `prod` read, no Cognito call, no MCP tool call.

### R0. Shell setup, Clean load, and runbook functions

Every stage shell starts with this block, with `./.env-test` or `./.env-beta`:

```bash
set +x; cd "$(git rev-parse --show-toplevel)" || exit 1
# >! Clean load (D7): clear every stage variable, then load exactly one stage file. Never set -x.
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a;
PIPELINE_NAME="${PIPELINE_ARN##*:}"
AWS=(aws --profile "$PROFILE" --region "$REGION" --no-cli-pager)
FN_NAME="${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"
ALARM_NAME="${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunctionVersionErrors"
STAGE_ID_LABEL=test    # literal test or beta, matching the file loaded; never read from the file
REQLOG="${TMPDIR:-/tmp}/rollback-alarms-requests.log"
RUNBOOK="${TMPDIR:-/tmp}/rollback-alarms-runbook.sh"; . "$RUNBOOK"
check_vars    # prints "EMPTY: <NAME>" for each empty variable the step needs; never a value
```

`rollback-alarms-runbook.sh` is written once by the agent outside the repository and contains code only, no values. It holds the functions below. Shell variables that hold built names (`PIPELINE_NAME`, `FN_NAME`, `ALARM_NAME`, `APP_NAME`, `DG_NAME`, log group and build IDs, ARNs) are used as arguments and never printed. Never run `echo`, `cat`, `env`, `printenv`, `set -x`, `bash -x`, or `curl -v` on them.

```bash
# Read-only AWS call. On failure print only the error code, never the message (it can hold ARNs).
awsq() {
  local err rc
  err="$(mktemp)"
  "${AWS[@]}" "$@" 2>"$err"; rc=$?
  if [ "$rc" -ne 0 ]; then
    grep -o -m1 -E 'An error occurred \([A-Za-z]+\)|Unable to locate credentials|Could not connect' "$err" || echo "aws call failed (exit $rc)"
  fi
  rm -f "$err"
  return "$rc"
}

# Replace the loaded stage file's values in text before it is shown or recorded. Values come
# from the environment inside python, never from arguments. Longest first, so an ARN is masked whole.
mask() {
  python3 -c '
import os, sys
e = os.environ
names = ("TEST_MCP_API_KEY", "BETA_MCP_API_KEY", "AGENT_TEST_EMAIL", "PIPELINE_ARN", "CLOUDFRONT_DIST_ARN",
         "MCP_ENDPOINT", "CLOUDFRONT_DOMAIN", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME")
pairs = [(e.get(n, ""), "${%s}" % n) for n in names]
parts = [e.get(n, "") for n in ("PREFIX", "PROJECT_ID", "STAGE_ID")]
if all(parts):
    pairs.append(("-".join(parts), "${PREFIX}-${PROJECT_ID}-${STAGE_ID}"))
arn = e.get("PIPELINE_ARN", "").split(":")
if len(arn) > 4 and arn[4]:
    pairs.append((arn[4], "<account-id>"))
pairs = sorted((p for p in pairs if p[0]), key=lambda p: -len(p[0]))
for line in sys.stdin:
    for value, name in pairs:
        line = line.replace(value, name)
    sys.stdout.write(line)
'
}

# Requirement 8.4: name every empty variable, print no value.
check_vars() {
  local v
  for v in PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME MCP_ENDPOINT; do
    [ -n "${!v}" ] || echo "EMPTY: $v"
  done
}
```

The other functions (`scan_staged`, `staged_hash`, `discover_post`, `find_execution`, `poll_execution`, `stack_status`, `version_numbers`, `alarm_check`, `metric_points`, `dg_ids`, `dg_check`, `deployments_since`, `events_order`, `read_build_lines`) are defined in the sections that use them. Every function validates its arguments (SHA `^[0-9a-f]{40}$`, execution ID `^[0-9a-f-]{36}$`, deployment ID `^d-[A-Z0-9]{9}$`, version `^[0-9]+$`, time `^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$`) before using it in a `--query` string or an `awk -v`.

The request log outside the repository, `REQLOG`, gets one line per POST (`<UTC time> <stage> <purpose> http=<code> curl_exit=<rc>`). It holds no value and is how the agent proves the clock-hour precondition (Requirement 12.1) and the per-run limit (Requirement 7.5).

### R1. Pre-commit scan (Requirements 8.7, 8.8, SEC-REQ-8.7)

After staging by explicit paths and writing the message file `MSG_FILE="${TMPDIR:-/tmp}/rollback-alarms-msg.txt"` with `printf '%s\n' '<fixed message>' > "$MSG_FILE"`, the scan runs twice, in two stage shells: once after a Clean load of the Test file with `scan_staged test "$MSG_FILE"`, once after a Clean load of the Beta file with `scan_staged beta "$MSG_FILE"`.

```bash
staged_hash() {  # hash of the exact staged diff; printed by each scan and checked before the commit
  git diff --cached --no-renames --no-color --no-ext-diff -U0 | sha256sum | cut -c1-16
}

scan_staged() {  # $1 = test|beta (fixed literal), $2 = commit message file. Prints file, variable names, and paths only.
  case "$1" in test|beta) ;; *) echo "SCAN: stage must be test or beta"; return 2 ;; esac
  python3 - "$1" "$2" <<'PY'
import hashlib, os, subprocess, sys
stage, msg_path = sys.argv[1], sys.argv[2]
label = ".env-test" if stage == "test" else ".env-beta"
e = os.environ
# >! Refuse to scan when the other stage's key is in the environment: the Clean load was skipped
other = "BETA_MCP_API_KEY" if stage == "test" else "TEST_MCP_API_KEY"
if e.get(other):
    print("SCAN %s: %s is set; run the Clean load first" % (label, other)); sys.exit(2)
names = ["TEST_MCP_API_KEY" if stage == "test" else "BETA_MCP_API_KEY", "PIPELINE_ARN", "CLOUDFRONT_DIST_ARN",
         "CLOUDFRONT_DOMAIN", "MCP_ENDPOINT", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME"]
if stage == "test":
    names.append("AGENT_TEST_EMAIL")
values = {n: e.get(n, "") for n in names}
arn = e.get("PIPELINE_ARN", "").split(":")
values["account ID in PIPELINE_ARN"] = arn[4] if len(arn) > 4 else ""
parts = [e.get(n, "") for n in ("PREFIX", "PROJECT_ID", "STAGE_ID")]
values["${PREFIX}-${PROJECT_ID}-${STAGE_ID}"] = "-".join(parts) if all(parts) else ""
# >! Fixed argument list, no shell: the staged diff and the message are read as data and never
# >! evaluated or interpolated as shell code (SEC-REQ-8.7-EC-78-1-1)
raw = subprocess.run(["git", "diff", "--cached", "--no-renames", "--no-color", "--no-ext-diff", "-U0"],
                     capture_output=True, check=True).stdout
added, current = {}, None
for line in raw.decode("utf-8", "replace").splitlines():
    if line.startswith("+++ "):
        current = line[6:] if line.startswith("+++ b/") else None
    elif line.startswith("+") and current:
        added.setdefault(current, []).append(line[1:])
with open(msg_path, encoding="utf-8") as f:
    added["<commit message>"] = [f.read()]
hits = 0
for name, value in values.items():
    if not value:
        print("SCAN %s: skipped, empty: %s" % (label, name)); continue
    for path, lines in added.items():
        if any(value in l for l in lines):  # fixed-string comparison
            print("MATCH %s %s in %s" % (label, name, path)); hits += 1
print("SCAN %s: %d match(es), staged %s" % (label, hits, hashlib.sha256(raw).hexdigest()[:16]))
sys.exit(1 if hits else 0)
PY
}
```

`PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` are not scanned on their own. `--no-renames` makes a moved or new file show every line as added. The commit then runs in a test shell:

```bash
. "${TMPDIR:-/tmp}/rollback-alarms-runbook.sh"
git diff --cached --name-only        # only the paths staged for this commit
[ "$(staged_hash)" = "<hash from the .env-test scan>" ] && [ "$(staged_hash)" = "<hash from the .env-beta scan>" ] \
  && git commit -F "${TMPDIR:-/tmp}/rollback-alarms-msg.txt" || echo "COMMIT: not committed, the index changed after the scans"
```

The two hashes are 16 hex characters printed by the scans; they are not stage values. On `MATCH`, the agent does not commit, replaces the value with its expression (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-…`, `<account-id>`, `${MCP_ENDPOINT}`), re-stages, and scans again (Requirement 8.8). The merge commit of a diverged `dev` adds only content already on `origin/dev` and has a fixed message; it is still scanned with both files.

### R2. Git procedure for a push to `test` (Requirements 9.5 to 9.9)

Run one step at a time. A failing command or a printed `STOP:` line ends the procedure at that step.

```bash
[ "$(git rev-parse --abbrev-ref HEAD)" = dev ] || echo "STOP: not on dev"   # the working tree is never switched
git fetch origin
if git merge-base --is-ancestor origin/dev dev; then echo "dev contains origin/dev"
elif git merge-base --is-ancestor dev origin/dev; then git merge --ff-only origin/dev
else git merge --no-ff -m "0-0-8-version-scoped-rollback-alarms: merge origin/dev into dev" origin/dev ||
  { git merge --abort; echo "STOP: merge conflict"; }
fi
[ -z "$(git diff --cached --name-only)" ] || echo "STOP: the index holds staged changes that are not this step's"
# Stage this push's paths explicitly, for example Push 1:
git add -- application-infrastructure/template.yml \
  application-infrastructure/src/lambda/read-function/tests/unit/architecture/rollback-alarm-template.jest.mjs
git diff --cached --name-only        # must list exactly those paths
# R1 scan (two stage shells), then the commit (test shell). Then the local checks (Testing Strategy) on the committed tree.
# Idle check (R3) and ride-along check (R4), then:
git push origin dev
git merge-base --is-ancestor origin/test dev || echo "STOP: origin/test has commits that dev lacks"
git push origin dev:test             # fast-forward only; a rejection stops the procedure
git fetch origin test:test           # fast-forward the local test ref
git rev-parse origin/test            # the pushed SHA, used by R5
```

Paths per commit: Push 1 (C1) `template.yml` and the Guard test, message `0-0-8-version-scoped-rollback-alarms: version-scoped rollback alarm and guard test`; Push 2 (C2) the four documents in component 4, message `0-0-8-version-scoped-rollback-alarms: document the version alarm that gates the shift`; D and R as in R10. `TODO.md`, `.env-test`, `.env-beta`, `CHANGELOG.md` (before the final task), and other specs' files are never staged. If the `--ff-only` merge or a push is rejected, stop and report; never pull and retry (Requirement 9.8). If `dev` moved in the merge step, the local checks run again before the push.

**Sandbox fallback (Requirement 9.9).** If the sandbox refuses `git push`, stop with the commits ready and write the exact commands into the Record (`git push origin dev`, `git push origin dev:test`, or `git push origin test:beta`, and `git fetch origin test:test` or `beta:beta`); resume at R5 after the owner or the owner's assistant pushes.

### R3. Idle check (Requirements 10.1, 11.1 step 5)

```bash
awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId,startTime]' --output text
```

The first line (newest) must not be `InProgress` or `Stopping`. Otherwise poll every 60 s; each tool call polls at most 14 times, and the agent makes at most three calls, for a 30 minute cap; then stop and report. The same with the Beta file is the Beta pipeline's idle check.

### R4. Ride-along check (Requirements 10.2, 11.1 step 3)

```bash
git fetch origin
ALLOW='^(application-infrastructure/template\.yml|application-infrastructure/src/lambda/read-function/tests/unit/architecture/rollback-alarm-template\.jest\.mjs|application-infrastructure/src/lambda/read-function/index\.js|docs/admin-ops/deployment/README\.md|docs/developer/gradual-deployment\.md|ARCHITECTURE\.md|docs/admin-ops/deployment/cloudformation-parameters\.md|CHANGELOG\.md|\.kiro/specs/.+)$'
git diff --name-only origin/test dev | grep -vE "$ALLOW" && echo "STOP: ride-along" || echo "ride-along ok"
# Stricter (Decisions): every commit that touches a non-.kiro path above carries this spec's prefix
git log --format='%H %s' origin/test..dev -- application-infrastructure docs ARCHITECTURE.md CHANGELOG.md |
  grep -v ' 0-0-8-version-scoped-rollback-alarms: ' && echo "STOP: another spec's commit touches a shared file" || echo "commit prefixes ok"
```

For `beta`, the same with `origin/beta test`. Any `STOP` line stops the run and is reported.

### R5. Find and wait for the execution (Requirements 10.3, 11.2)

```bash
find_execution() {  # $1 = pushed SHA. Prints execution ID, status, start, last update.
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "bad SHA"; return 2; }
  # >! The SHA is interpolated into a JMESPath string, so it is validated as 40 hex characters first
  awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 10 \
    --query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='$1'] | [0].[pipelineExecutionId,status,startTime,lastUpdateTime]" --output text
}
```

Poll `find_execution` every 30 s for up to 5 minutes until it prints an ID. Then poll every 60 s (at most 14 polls per tool call) until the status is `Succeeded`, `Failed`, `Stopped`, or `Superseded`: up to 30 minutes on `test`, 60 minutes on `beta` (Requirement 11.2). On `Superseded`, record the newest execution's revision (R3 output) and stop. On timeout, stop and report. Then:

```bash
EXEC_ID="<execution ID>"; [[ "$EXEC_ID" =~ ^[0-9a-f-]{36}$ ]] || echo "bad execution ID"
awsq codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$EXEC_ID" \
  --query 'actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime]' --output text
```

### R6. Build and PostDeploy logs (Requirements 10.4, 10.10)

```bash
read_build_lines() {  # $1 = execution ID, $2 = Build|PostDeploy, $3 = CloudWatch Logs filter pattern
  local build group stream
  build="$(awsq codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=$1" \
    --query "actionExecutionDetails[?stageName=='$2'] | [0].output.executionResult.externalExecutionId" --output text)"
  echo "build ${build##*:}"     # >! the project part is a built name; print only the UUID
  awsq codebuild batch-get-builds --ids "$build" --query 'builds[0].phases[].[phaseType,phaseStatus]' --output text
  read -r group stream < <(awsq codebuild batch-get-builds --ids "$build" --query 'builds[0].logs.[groupName,streamName]' --output text)
  awsq logs filter-log-events --log-group-name "$group" --log-stream-names "$stream" --filter-pattern "$3" \
    --query 'events[].message' --output json | jq -r '.[]' | tr -d '\r' | mask
}
read_build_lines "$EXEC_ID" Build '?"Processing function" ?"max-warnings" ?"Test Suites:" ?"Tests:" ?"rollback-alarm-template"' |
  awk '/Processing function: /{ on = index($0, "/read-function/") > 0 } on || /^build |^[A-Z_]+\t/'
read_build_lines "$EXEC_ID" PostDeploy '?"[05-verify-deployment] INFO: Core:" ?"[05-verify-deployment] INFO: Outcome:"'
```

From the Build log the agent copies only the Read function package's `Processing function:` line, its lint line (`> eslint . --max-warnings 0`), its `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs` line (DF6), and its `Test Suites:` and `Tests:` lines. They must equal L1's baseline with 0 failed. From the PostDeploy log it copies `[05-verify-deployment] INFO: Core: … passed, … failed, … skipped. Advisory: …` and `[05-verify-deployment] INFO: Outcome: passed`. Every copied line passes through `mask`.

### R7. Test stage checks T1 to T5 and the discover request (Requirements 10.5 to 10.10)

All with a Clean load of the Test file. `RUN_START` is the execution's `startTime` from R5, converted to `YYYY-MM-DDTHH:MM:SSZ`.

```bash
stack_status() {
  awsq cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" --query 'Stacks[0].StackStatus' --output text
}

version_numbers() {  # version number of each ReadLambdaFunctionVersion resource, ascending; ARNs never printed
  awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
    --query "StackResources[?ResourceType=='AWS::Lambda::Version' && starts_with(LogicalResourceId, 'ReadLambdaFunctionVersion')].PhysicalResourceId" \
    --output text | tr '\t' '\n' | while read -r arn; do [ -n "$arn" ] && echo "${arn##*:}"; done | sort -n
}

events_order() {  # $1 = start time. Ordered events for the version, the alarm, the deployment group, and the alias.
  [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$ ]] || { echo "bad time"; return 2; }
  awsq cloudformation describe-stack-events --stack-name "$APPLICATION_STACK_NAME" --max-items 300 \
    --query "StackEvents[?LogicalResourceId=='ReadLambdaVersionErrorsAlarm' || starts_with(LogicalResourceId, 'ReadLambdaFunctionVersion') || LogicalResourceId=='ReadLambdaFunctionDeploymentGroup' || LogicalResourceId=='ReadLambdaFunctionAliaslive'].[Timestamp,LogicalResourceId,ResourceStatus]" \
    --output text | awk -v s="$1" '$1 >= s' | sort
}
```

| Check | Command | Pass |
|-------|---------|------|
| T1 | `stack_status` | `UPDATE_COMPLETE` |
| T2 | `events_order "$RUN_START"` | Push 1: `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE`. Push 2 and later: the new `ReadLambdaFunctionVersion… CREATE_COMPLETE` < `ReadLambdaVersionErrorsAlarm UPDATE_COMPLETE` < `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` by timestamp, computed by an `awk` over the printed lines that prints `order ok` or `order differs` (DF3) |
| T3 | `alarm_check` below, `version_numbers` | One alarm with the built name; dimension names `ExecutedVersion,FunctionName,Resource`; function and resource `match`; `ExecutedVersion` equals the single number from `version_numbers`; `Period` 60; `Threshold` 0.0; `ActionsEnabled` `False`; action count 0; state `OK` or `INSUFFICIENT_DATA` |
| T4 | `metric_points Invocations <v> "$RUN_START" <now>` and the same for `Errors` | At least one datapoint; `Invocations` Sum greater than 0; every `Errors` Sum 0. Polled every 60 s for up to 10 minutes after PostDeploy ends, because Lambda metrics arrive with a delay |
| T5 | `dg_check`, `deployments_since "$RUN_START"` | Alarm configuration disabled or absent with 0 alarms; auto rollback identical to the baseline `dg_check` read on `test` before Push 1; exactly one deployment, `Succeeded`, `CodeDeployDefault.LambdaAllAtOnce` |
| PostDeploy | R6 | `Outcome: passed`; core counts recorded |
| Discover | `discover_post` | `http=200 curl_exit=0`. If the command guard blocks it, record that and rely on PostDeploy and T4; no retry another way |

```bash
alarm_check() {  # T3 and B2. Prints names, numbers, booleans, and state only.
  awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" \
    --query 'length(MetricAlarms)' --output text | sed 's/^/alarms found: /'
  awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" \
    --query 'MetricAlarms[0].[join(`,`, sort(Dimensions[].Name)), Dimensions[?Name==`ExecutedVersion`].Value | [0], Period, EvaluationPeriods, DatapointsToAlarm, Threshold, ComparisonOperator, TreatMissingData, ActionsEnabled, length(AlarmActions), StateValue]' --output text
  local fn res
  fn="$(awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" --query 'MetricAlarms[0].Dimensions[?Name==`FunctionName`].Value | [0]' --output text)"
  res="$(awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" --query 'MetricAlarms[0].Dimensions[?Name==`Resource`].Value | [0]' --output text)"
  [ "$fn" = "$FN_NAME" ] && echo "function: match" || echo "function: differs"
  [ "$res" = "${FN_NAME}:live" ] && echo "resource: match" || echo "resource: differs"
}

metric_points() {  # $1 = Errors|Invocations, $2 = version, $3 = start, $4 = end. Prints timestamp and Sum only.
  case "$1" in Errors|Invocations) ;; *) return 2 ;; esac
  [[ "$2" =~ ^[0-9]+$ ]] || return 2
  awsq cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name "$1" \
    --dimensions "Name=FunctionName,Value=${FN_NAME}" "Name=Resource,Value=${FN_NAME}:live" "Name=ExecutedVersion,Value=$2" \
    --start-time "$3" --end-time "$4" --period 60 --statistics Sum \
    --query 'sort_by(Datapoints, &Timestamp)[].[Timestamp,Sum]' --output text
}

dg_ids() {  # physical IDs of the CodeDeploy application and the deployment group; never printed
  APP_NAME="$(awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
    --logical-resource-id ServerlessDeploymentApplication --query 'StackResources[0].PhysicalResourceId' --output text)"
  DG_NAME="$(awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
    --logical-resource-id ReadLambdaFunctionDeploymentGroup --query 'StackResources[0].PhysicalResourceId' --output text)"
}

dg_check() {  # T5 and B1
  dg_ids
  awsq deploy get-deployment-group --application-name "$APP_NAME" --deployment-group-name "$DG_NAME" \
    --query 'deploymentGroupInfo.[alarmConfiguration.enabled, alarmConfiguration.ignorePollAlarmFailure, length(alarmConfiguration.alarms || `[]`), autoRollbackConfiguration.enabled, join(`,`, sort(autoRollbackConfiguration.events || `[]`)), deploymentConfigName]' --output text
  local listed
  listed="$(awsq deploy get-deployment-group --application-name "$APP_NAME" --deployment-group-name "$DG_NAME" \
    --query 'deploymentGroupInfo.alarmConfiguration.alarms[0].name' --output text)"
  [ "$listed" = "$ALARM_NAME" ] && echo "listed alarm: Version alarm" || echo "listed alarm: differs or none"
}

deployments_since() {  # $1 = start time. One line per deployment of the Read function's group.
  local id
  [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$ ]] || { echo "bad time"; return 2; }
  dg_ids
  for id in $(awsq deploy list-deployments --application-name "$APP_NAME" --deployment-group-name "$DG_NAME" \
      --create-time-range "start=$1" --query 'deployments' --output text); do
    [[ "$id" =~ ^d-[A-Z0-9]{9}$ ]] || continue
    awsq deploy get-deployment --deployment-id "$id" \
      --query 'deploymentInfo.[deploymentId,status,deploymentConfigName,errorInformation.code,rollbackInfo.rollbackDeploymentId,createTime,completeTime]' --output text
  done
}

discover_post() {  # $1 = purpose label. One unkeyed server/discover POST; prints time, status, curl exit.
  # >! HTTPS only (SEC-REQ-13.2-EC-319-1-1). The allowlist also keeps the value from adding curl config options.
  [[ "$MCP_ENDPOINT" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$ ]] || { echo "STOP: MCP_ENDPOINT is not an https URL"; return 2; }
  local body code rc now
  body="$(mktemp)"
  # >! The URL reaches curl through its config on stdin, not argv; curl's error text, which can name the host, is discarded
  code="$(printf 'url = "%s"\n' "$MCP_ENDPOINT" | curl -sS --proto '=https' --proto-redir '=https' --max-time 15 -K - \
    -o "$body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    --data '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' 2>/dev/null)"; rc=$?
  rm -f "$body"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '%s %s %s http=%s curl_exit=%s\n' "$now" "$STAGE_ID_LABEL" "$1" "$code" "$rc" | tee -a "$REQLOG"
}
```

`STAGE_ID_LABEL` is set by the command to the literal `test` or `beta`, never from the file. Response bodies go to a deleted `mktemp` file and only status codes and times are recorded (Requirement 8.6). The agent counts the lines in `REQLOG` for the run before each request and sends at most two per pipeline run (Requirement 7.5).

### R8. Beta gate (Requirement 11.1)

Checked in this order, each a stop-and-report on failure:

1. The `test` run for the exact commit `beta` will receive is `Succeeded`, and T1 to T5, PostDeploy, and the discover request passed for it (from the Record).
2. After `git fetch origin`, `origin/test` equals the local `test` ref, and `origin/beta` is an ancestor of `test` (commands below).
3. R4 with `origin/beta test`.
4. `git grep -n ROLLBACK-DRILL-0-0-8 test -- application-infrastructure/` prints nothing, except for the single Promotion of D (Requirement 12.6). The pathspec is always used, because this spec's documents name the Marker.
5. With a Clean load of the Beta file: R3 shows the Beta pipeline idle, and, once the alarm exists, `alarm_check` shows state `OK`.

```bash
# Step 2
git fetch origin
[ "$(git rev-parse origin/test)" = "$(git rev-parse test)" ] && echo "test ref: match" || echo "STOP: local test differs from origin/test"
git merge-base --is-ancestor origin/beta test || echo "STOP: origin/beta has commits that test lacks"
# Step 4
git grep -n ROLLBACK-DRILL-0-0-8 test -- application-infrastructure/ && echo "marker present" || echo "marker: none"
```

Then `git push origin test:beta` (never `--force`), `git fetch origin beta:beta`, and R5 with a 60 minute cap.

### R9. Beta checks B1 to B4 (Requirements 11.3 to 11.8)

All with a Clean load of the Beta file.

| Check | Command | Pass |
|-------|---------|------|
| B1 | `dg_check` | `True False 1 True DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST <gradual config>`; `listed alarm: Version alarm` |
| B2 | `alarm_check`, `version_numbers`, topic compare below, Function-wide alarm state | One alarm; three dimension names; function and resource `match`; `ExecutedVersion` equals the new version; `Period` 60; `Threshold` 0.0; `ActionsEnabled` `True`; action count 1; `alarm action: match`; state `OK`. Function-wide alarm state recorded |
| B3 | `deployments_since "$RUN_START"`, `events_order "$RUN_START"`, `metric_points` after PostDeploy | One deployment `Succeeded` with `CodeDeployDefault.LambdaLinear10PercentEvery3Minutes` (or the stage's configured type), no error code, no rollback ID; Version alarm `CREATE_COMPLETE` (Promotion of Push 2) or `UPDATE_COMPLETE` (R's run) before `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS`; `Invocations` greater than 0 and `Errors` 0 on the exact dimension set |
| B4 | R6 PostDeploy lines, `discover_post` | `Outcome: passed`; `http=200` |

```bash
TOPIC_ARN="$(awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
  --logical-resource-id ReadLambdaErrorAlarmNotification --query 'StackResources[0].PhysicalResourceId' --output text)"
ACTION_ARN="$(awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" --query 'MetricAlarms[0].AlarmActions[0]' --output text)"
# >! ARNs carry the account ID: compare in the shell, print only the result
[ -n "$TOPIC_ARN" ] && [ "$ACTION_ARN" = "$TOPIC_ARN" ] && echo "alarm action: match" || echo "alarm action: differs"
FW_NAME="$(awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
  --logical-resource-id ReadLambdaErrorsAlarm --query 'StackResources[0].PhysicalResourceId' --output text)"
awsq cloudwatch describe-alarms --alarm-names "$FW_NAME" --query 'MetricAlarms[0].StateValue' --output text | sed 's/^/function-wide alarm: /'
```

After B1 to B4 pass on the Promotion of Push 2, the agent records the Version alarm's `ExecutedVersion` as `PREVIOUS` for the drill. A failure caused by this change is fixed on `dev` and promoted again through `test` and `beta` within the shared cap (Requirement 11.7). A `beta` run outside the drill that ends `Failed` with a rollback is recorded and reported, and the stage is not retried (Requirement 11.8).

### R10. Drill commit D and revert R (Requirement 12)

**Preconditions (12.1).** B1 to B4 passed for the current `beta` head; `alarm_check` on `beta` shows `OK`; R3 shows both pipelines idle; `git diff --cached --name-only` is empty; `REQLOG` has no `beta` line in the current UTC hour except B4's. If the hour has other `beta` lines, wait for the next hour.

**Stage ID check (12.3).** With a Clean load of the Beta file: `[ "$STAGE_ID" = beta ] && echo "beta stage id: match" || echo "STOP: beta stage id differs"`. With a Clean load of the Test file: `[ "$STAGE_ID" != beta ] && echo "test stage id: not beta" || echo "STOP"`. Nothing else is printed.

**D.** Insert the exact block from Requirement 12.2 after line 28 (`const IngressGuard = require('./utils/ingress-guard');`) and before the cold-start timer comment at line 30, separated by one blank line on each side, so it sits after the `require` lines and before `Config.init()` (line 34). Local checks, in a test shell, in addition to L1 to L4:

```bash
cd application-infrastructure/src/lambda/read-function
L="$(cd ../layers && pwd)"
for name in example-app-beta-ReadFunction example-app-test-ReadFunction example-app-prod-ReadFunction; do
  # >! Scrubbed environment: no AWS credentials or config, so Config.init() cannot reach AWS
  out="$(env -i PATH="$PATH" HOME="$(mktemp -d)" AWS_EC2_METADATA_DISABLED=true AWS_CONFIG_FILE=/dev/null \
    AWS_SHARED_CREDENTIALS_FILE=/dev/null SEARCH_COMMON_LAYER_PATH="$L/search-common/nodejs" \
    TIER_COMMON_LAYER_PATH="$L/tier-common/nodejs" DEPLOY_ENVIRONMENT=PROD AWS_LAMBDA_FUNCTION_NAME="$name" \
    timeout 30s node -e "require('./index.js')" 2>&1)"; rc=$?
  printf '%s exit=%s drill-error=%s\n' "$name" "$rc" "$(grep -c 'ROLLBACK-DRILL-0-0-8: deliberate init failure' <<<"$out")"
done
```

Pass: the `-beta-` name exits non-zero with `drill-error=1`; the `-test-` and `-prod-` names show `drill-error=0`. The names are made up and are not stage values. The layer paths match `jest.setup.js`, so the `require` lines load and the drill code is reached. Commit with the message `0-0-8-version-scoped-rollback-alarms: rollback drill, init failure on beta only (reverted next)`, staging only `application-infrastructure/src/lambda/read-function/index.js`. The scan does not match: the suffix `-beta-ReadFunction` does not contain the scanned stage prefix.

**D through `test` (12.5).** R2 to R7. The gate is inert on `test`, so T1 to T5, PostDeploy, and the discover request must pass.

**R onto `origin/dev` before D reaches `beta` (12.5).**

```bash
D_SHA="<D's full SHA>"; [[ "$D_SHA" =~ ^[0-9a-f]{40}$ ]] || echo "bad SHA"
git revert --no-commit "$D_SHA"
git diff --cached --name-only        # must be exactly application-infrastructure/src/lambda/read-function/index.js
git diff --cached --stat
# R1 scan with both files, then commit with "0-0-8-version-scoped-rollback-alarms: revert rollback drill"
git push origin dev                  # dev only; dev has no pipeline
```

If `git diff --cached --name-only` lists anything else, `git revert --abort` and stop. From here on, anyone who promotes `dev` carries the revert.

**D to `beta` (12.6).** R8 steps 1, 2, 3, and 5 (step 4 is the planned exception for D), then `git push origin test:beta` and `git fetch origin beta:beta`. `test` still points at D; R reaches `test` later in R12.

### R11. Drill traffic and proof R1 to R6 (Requirement 13)

All with a Clean load of the Beta file, `STAGE_ID_LABEL=beta`.

**Watch for the shift (13.1).** Poll every 30 s, for up to 30 minutes (two tool calls of at most 15 minutes):

```bash
dg_ids
awsq deploy list-deployments --application-name "$APP_NAME" --deployment-group-name "$DG_NAME" \
  --include-only-statuses InProgress --query 'deployments' --output text
```

When a deployment ID appears, record it as `DRILL_DEP`, then:

```bash
CANDIDATE="$(version_numbers | tail -1)"      # during the update both versions may be in the stack; the Candidate is the highest
EV="$(awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" --query 'MetricAlarms[0].Dimensions[?Name==`ExecutedVersion`].Value | [0]' --output text)"
echo "candidate=$CANDIDATE previous=$PREVIOUS alarm=$EV"
[ "$CANDIDATE" -gt "$PREVIOUS" ] && [ "$EV" = "$CANDIDATE" ] && echo "alarm on candidate: match" || echo "STOP: alarm not on candidate"
```

Version numbers are not stage values and may be printed. A `STOP` goes to R12.

**Traffic (13.2).** Starts as soon as the deployment is `InProgress`, in one tool call with a 10 minute timeout:

```bash
n=0; first5xx=""
while [ "$n" -lt 36 ]; do
  line="$(discover_post drill)" || { echo "STOP: request refused"; break; }
  n=$((n + 1))
  code="${line#*http=}"; code="${code%% *}"
  case "$code" in 5??) first5xx="${line%% *}"; echo "first 5xx at request $n"; break ;; esac
  sleep 10
done
[ -n "$first5xx" ] || echo "STOP: no 5xx after $n requests"
```

`discover_post` refuses a non-HTTPS endpoint before any request (SEC-REQ-13.2). No more than 36 requests are sent, the loop stops at the first 5xx, and only times and status codes are kept. If the command guard blocks the requests, the agent sends nothing more and goes to R12 (Requirement 13.2). With 18 requests at 10% and 18 at 20%, the chance that none reaches the Candidate is under 0.3% (PLAN.md 6.6 step 6). Requests that reach the Candidate fail at init, before the rate limiter; at most 36 plus B4's and R6's requests stay under the public tier's 50 per hour.

**Proof.** `DRILL_START` is the time the deployment was first seen `InProgress`.

| Check | Command | Pass |
|-------|---------|------|
| R1 | `awsq cloudwatch describe-alarm-history --alarm-name "$ALARM_NAME" --history-item-type StateUpdate --start-date "$DRILL_START" --query 'AlarmHistoryItems[].[Timestamp,HistorySummary]' --output text`; the same with `--history-item-type ConfigurationUpdate` and `--query 'AlarmHistoryItems[].Timestamp'` | A `StateUpdate` to `ALARM` after `first5xx`; no `ConfigurationUpdate` between `DRILL_START` and that `ALARM`, so `ExecutedVersion` was the Candidate (checked at the shift) |
| R2 | `awsq deploy get-deployment --deployment-id "$DRILL_DEP" --query 'deploymentInfo.[status,errorInformation.code,rollbackInfo.rollbackDeploymentId,completeTime]' --output text`, then `get-deployment` on the rollback ID | `Stopped` or `Failed`, `ALARM_ACTIVE`, a rollback ID whose status is `Succeeded` |
| R3 | `stack_status`; `version_numbers`; `alarm_check` | `UPDATE_ROLLBACK_COMPLETE`; one version, equal to `PREVIOUS`; `ExecutedVersion` equals `PREVIOUS` |
| R4 | `metric_points Errors "$CANDIDATE" "$DRILL_START" <now>` and `metric_points Errors "$PREVIOUS" …` | Sum greater than 0 for the Candidate; 0 (or no datapoint) for the previous version |
| R5 | Shell arithmetic on four timestamps | Seconds from `first5xx` to the `ALARM` timestamp, from `ALARM` to `DRILL_DEP`'s `completeTime`, and from that to the stack's `UPDATE_ROLLBACK_COMPLETE` event |
| R6 | `discover_post drill-after`; `list-action-executions` for the drill execution; newest Read function log streams | `http=200`; the Deploy action `Failed` (expected, recorded); the newest stream names carry `[PREVIOUS]` |

```bash
# R5: the stack-level rollback-complete time, without printing the stack name
RBC="$(awsq cloudformation describe-stack-events --stack-name "$APPLICATION_STACK_NAME" --max-items 300 \
  --query "StackEvents[?ResourceType=='AWS::CloudFormation::Stack' && ResourceStatus=='UPDATE_ROLLBACK_COMPLETE'] | [0].Timestamp" --output text)"
secs() { echo $(( $(date -u -d "$2" +%s) - $(date -u -d "$1" +%s) )); }
# T_ALARM: Timestamp of R1's StateUpdate to ALARM. T_STOP: DRILL_DEP's completeTime from R2.
echo "5xx->ALARM $(secs "$first5xx" "$T_ALARM") s; ALARM->stop $(secs "$T_ALARM" "$T_STOP") s; stop->UPDATE_ROLLBACK_COMPLETE $(secs "$T_STOP" "$RBC") s"
# R6 supporting evidence: the log group is the stack's ReadLambdaLogGroup; only stream names are printed
LOG_GROUP="$(awsq cloudformation describe-stack-resources --stack-name "$APPLICATION_STACK_NAME" \
  --logical-resource-id ReadLambdaLogGroup --query 'StackResources[0].PhysicalResourceId' --output text)"
awsq logs describe-log-streams --log-group-name "$LOG_GROUP" --order-by LastEventTime --descending --max-items 3 \
  --query 'logStreams[].logStreamName' --output text
```

Log stream names have the form `YYYY/MM/DD/[<version>]<32 hex>` and hold no stage value.

### R12. Drill stop conditions and restore of `beta` (Requirement 14)

**Stop conditions (14.1).** Any of: no 5xx after 36 requests while `DRILL_DEP` is still `InProgress`; a 5xx but no `ALARM` within 5 minutes (R1 polled every 30 s); `ALARM` but `DRILL_DEP` not `Stopped` or `Failed` within 2 minutes (R2 polled every 15 s); `DRILL_DEP` reaches `Succeeded`; the alarm was not on the Candidate (R11 shift check); the command guard blocks the traffic; R6 fails.

**On a stop (14.2).** No more requests and no AWS write. Record `DRILL_DEP`, the alarm state and both history queries from R1, and every status code from `REQLOG`. The drill result is recorded as failed, with the reason. Then:

1. **Wait for idle (14.3).** R3 with the Beta file every 60 s, up to 60 minutes, until the execution is not `InProgress` or `Stopping`. If it is still busy, stop and report without pushing.
2. **Wait for `OK` (14.4, N3).** After a rollback, or after the idle wait: `alarm_check` every 60 s, up to 15 minutes, until the state is `OK`. If it stays `ALARM`, stop and report without pushing R; the owner decides.
3. **R through `test` and `beta` (14.5).** R is already on `dev` and `origin/dev`. R2 from the idle check onward (no new commit), with the local checks first, then R5 to R7 on `test`; then the full R8 including step 4 (the Marker must be gone), `git push origin test:beta`, and R5 with a 60 minute cap. The push starts a new Beta pipeline execution, which is the documented restore (`docs/admin-ops/deployment/README.md:102-113`); no `start-pipeline-execution` is used.
4. **Healthy afterwards (14.6).** R9 on R's `beta` run, including the B3 ordering check with `UPDATE_COMPLETE`. The Function-wide alarm's state and its `StateUpdate` history since `DRILL_START` are recorded; it may have gone to `ALARM` from the drill's errors and cannot block R, because it is not in the deployment group.

The same steps 1 to 4 follow a successful drill (steps 1 and 2 then pass at once or after the alarm's next evaluation).

### R13. Completion check (Requirement 15)

Last, after the final task's commits are pushed to `dev`:

```bash
git fetch origin
git grep -n ROLLBACK-DRILL-0-0-8 origin/dev origin/test origin/beta -- application-infrastructure/ && echo "FAIL: marker present" || echo "marker: none"
R_SHA="<R's full SHA>"; [[ "$R_SHA" =~ ^[0-9a-f]{40}$ ]] || echo "bad SHA"
for ref in origin/beta origin/test origin/dev; do
  git merge-base --is-ancestor "$R_SHA" "$ref" && echo "R in $ref" || echo "FAIL: R not in $ref"
done
```

Then with a Clean load of the Beta file:

```bash
TIP="$(git rev-parse origin/beta)"
awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 1 \
  --query 'pipelineExecutionSummaries[0].[sourceRevisions[0].revisionId,status]' --output text |
  while read -r rev status; do [ "$rev" = "$TIP" ] && echo "newest execution on beta tip: $status" || echo "FAIL: newest execution is not on the beta tip"; done
stack_status
EV="$(awsq cloudwatch describe-alarms --alarm-names "$ALARM_NAME" --query 'MetricAlarms[0].Dimensions[?Name==`ExecutedVersion`].Value | [0]' --output text)"
[ "$EV" = "$(version_numbers | tail -1)" ] && echo "alarm on deployed version: match" || echo "FAIL: alarm version differs"
```

Pass: `marker: none`; R in all three refs; `Succeeded`; `UPDATE_COMPLETE`; `match`. The result goes into the Record. If any line is a `FAIL`, the agent reports it and does not report the spec complete (Requirement 15.5).

### R14. Failures, corrective pushes, and the cap (Requirements 10.11, 10.12, 11.7, 11.8)

| Situation | Action | Counts toward the cap of 3 |
|-----------|--------|----------------------------|
| Guard test, lint, template validation, or a stack event on the Version alarm fails because of this change | Fix on `dev`, repeat the local checks, push again | Yes |
| A `beta` failure caused by this change | Fix on `dev`, promote through `test` and `beta` | Yes |
| A flake with no code change | One re-run with `git commit --allow-empty -F "$MSG_FILE"` (spec prefix), scanned | Yes |
| The alarm fails to create with an access error (a name-scoped pipeline policy) | No in-scope fix (no IAM or pipeline edit); record and stop | No |
| T2 order differs on `test` (DF3) | No in-scope fix; record the events and stop | No |
| A failure in code this spec does not touch | Record and report; no fix | No |
| A `beta` run outside the drill ends `Failed` with a rollback | Record and report; do not retry the stage | No |
| After 3 corrective pushes | Stop; report the execution IDs, the masked log lines, and what was tried | n/a |

### R15. Record: `VERIFICATION.md` layout (Requirement 16)

Built only from masked text, scanned with both files before it is committed in the final task.

```markdown
# Verification record: 0-0-8-version-scoped-rollback-alarms

All names built from stage values are written as expressions with the stage named, and account IDs as <account-id>. No value from .env-test or .env-beta appears here.

## Summary
(per stage: pass, fail, or stopped; drill result; completion check result; corrective pushes used n of 3)

## Alarm name check (Requirement 1.5)
(the pattern, the result, the T3 confirmation; no MCP tool was called)

## Local checks (Requirement 4)
### Baseline
(start commit; Read function suite and test counts)
### Before each push
| Push | Commit | lint | Jest suites | Jest tests | Guard test PASS | sam validate --lint | Translation TEST | Translation PROD |
### Mutations
| Mutation | Failing assertions | Restored |
### SAM translation
(translator and PyYAML versions; the check lines per set)

## Test stage
### Push 1
(commit SHAs, execution ID, start, end, duration, stage and action statuses, Build lines, PostDeploy lines, T1 to T5, discover status)
### Push 2
### D on test
### R on test
### Corrective pushes

## Beta stage
### Promotion of Push 2
(gate steps 1 to 5, execution, B1 to B4, Function-wide alarm state, PREVIOUS)
### Drill
(preconditions; D and R SHAs; deployment ID; Candidate and previous version; alarm-on-candidate result; request table: time, status; R1 to R6; R5 times; stop reason if any)
### Restore
(idle wait, OK wait, R's beta execution, B1 to B4, Function-wide alarm state and history)

## Completion check (Requirement 15)

## Documentation check (Requirement 5.6)

## Changelog version lookup (Requirement 6.1)

## Upstream finding (Requirement 17)
(committed in the Upstream report, or the finding text here with the reason)

## Draft issue: S1 PreTraffic smoke-test hook (Requirement 17.4)

## Empty variables
(names only, and the checks skipped)

## Deviations
(each difference from requirements.md, with its reason)

## Owner tasks
- [ ] Push dev, test, or beta if the sandbox refused git push, then let the agent resume
- [ ] Any AWS write you choose if a run or the drill went wrong (deploy stop-deployment, set-alarm-state, start-pipeline-execution, retry-stage-execution)
- [ ] Update the TODO.md line for this spec (suggested wording below)
- [ ] File S1 as a new issue in this repository from the draft above

## Outside this spec (Requirement 16.4)
(when the maintainer merges the release to main, prod's deployment group moves from ReadLambdaErrorsAlarm to the Version alarm and prod gets the Version alarm with actions; the runbook's "Testing the rollback" says what an operator can check there)
```

Suggested `TODO.md` wording, written in the Record: "0-0-8-version-scoped-rollback-alarms: done on `test` and `beta` (drill passed or stopped, see VERIFICATION.md); `prod` gets the version alarm with the release merge".

A stop under any condition listed in Requirement 16.5 ends the run with a report naming the step, the evidence, and the decision the owner must make. An unfinished owner task does not block `tasks.md`.

## Error Handling

| Failure | Effect | Action |
|---------|--------|--------|
| A mutation anchor is not found exactly once | `mutate.py` exits non-zero; no edit | Update the anchor to the committed text; never run the Guard test on an unmutated file and count it |
| `git restore` leaves the template changed | `git status --porcelain` prints the path | Stop; do not stage or push |
| Lint or Jest fails locally | Push blocked | Fix on `dev`; it is not a corrective push until something is pushed |
| `sam validate --lint` reports a finding other than DF1's | Push blocked | Fix if caused by this change; otherwise record and report |
| Translation shows a cycle or a wrong branch | Push blocked | Fix the template change; never push a template that fails L4 |
| A stage file variable is empty | Checks that need it cannot run | Skip those checks, record the variable name (Requirement 8.4) |
| `awsq` prints an error code | Check incomplete | Record the code; if it is `AccessDenied` for a listed read call, stop and report |
| Execution `Superseded` or not found in 5 minutes | Run not attributable | Record and stop |
| T2 order differs on `test` | Ordering on `test` not shown | Record the event lines and stop (DF3) |
| The Version alarm does not exist after Push 1 | T2, T3 fail | Classify from the stack events (logical IDs and statuses only); fix if caused by this change, stop if it is an access error |
| No datapoint for T4 or B3 within 10 minutes | The dimension set may be wrong | Stop and report; this is the silent-alarm case the design guards against |
| Drill stop condition | Drill result failed | R12 |
| Beta pipeline busy for 60 minutes after a stop, or the alarm stays `ALARM` | Restore blocked | Stop and report; owner task |
| The sandbox refuses `git push` or the command guard blocks a request | Step blocked | Record the exact commands or the block; stop or rely on PostDeploy as Requirement 10.10 says |
| Jest process count grows | Possible runaway | `pkill -f "jest.*read-function"` for this package's processes only, record, stop |

## Security considerations

- **The control itself.** The rollback is a safety control, so its silent failure is the main risk; principle 2 lists the checks that prove it is live. A threshold of more than 0 also means one Lambda error on a PROD Candidate rolls the deploy back (Q2 accepted); the runbook keeps the `AllAtOnce` override for urgent fixes.
- **No new trust or permission.** No IAM, pipeline, or request-path change. The alarm's email uses the existing topic and subscription. Alarm emails carry alarm and function names, no secrets.
- **Stage values.** The Clean load clears every stage variable before loading one file (N6). Queries return only needed fields, ARNs are compared in the shell, built names stay in variables, `curl` reads the URL from stdin, response bodies are deleted, and every recorded line passes through `mask`. The scan runs with both files before every commit and refuses to run if the other stage's key is loaded.
- **Command parameterization.** The scan reads the staged diff and the message with a fixed `subprocess` argument list and compares fixed strings; nothing from the diff or the message is evaluated or interpolated as shell code (SEC-REQ-8.7). Every SHA, execution ID, deployment ID, version, and time is validated before it enters a JMESPath string or an `awk -v`.
- **Transport.** Every request goes to an `https://` endpoint, checked by an allowlist before the request, with `--proto '=https' --proto-redir '=https'` (SEC-REQ-13.2).
- **The drill.** The failure is confined to the Candidate on `beta` by the gate in D (inert on `test` and on any non-`-beta-ReadFunction` name), by R on `origin/dev` before D reaches `beta`, by the Marker check before every later promotion, and by the completion check. The local drill check runs `index.js` with a scrubbed environment so `Config.init()` cannot reach AWS.
- **Disclosure.** The spec directory is published; the Record, the docs, and the Upstream finding use expressions, `<account-id>`, and times only.

## Differences found

Each item is a conflict between requirements.md (or PLAN.md) and the working tree, or a point where a requirement cannot be met as written. None is resolved silently: the design states how it proceeds until the owner decides, and the Record repeats it under Deviations.

| # | Source | What was found | How this design proceeds |
|---|--------|----------------|--------------------------|
| DF1 | Requirement 4.5, "`sam validate --lint` SHALL pass" | On `dev` at `3e93dfe` it fails with two `W8001` warnings (unused `IsNotDevelopment` at line 594 and unused `HasReadLambdaManagedPolicies` at line 610). This change uses `IsNotDevelopment`, so the first goes away. The second stays, and removing it is outside Requirements 1, 2, and 18 | L3 passes when the only finding is `W8001` for `HasReadLambdaManagedPolicies` and the `IsNotDevelopment` warning is gone. Owner decision needed: accept this reading, or allow removing the unused condition (a separate change) |
| DF2 | Requirement 4.6 ("`ActionsEnabled` resolves false…", "`AlarmConfiguration` is absent in TEST") | `aws-sam-translator` keeps `Fn::If` and resource `Condition` unresolved, so its raw output is the same for TEST and PROD (probe with 1.118.0; also `0-0-7-rate-limit-client-ip-spoofing/WORKING-NOTES.md:659`). After evaluating `CreateAlarms` false, the deployment group's `AlarmConfiguration` is `{}`, not absent | `check.py` evaluates conditions as CloudFormation would before checking. In TEST it accepts `{}` or absent with no `Alarms`, which is what T5 calls "disabled, empty" |
| DF3 | Requirement 10.6 (T2 for Push 2 and later on `test`), PLAN.md row 11 | In TEST the deployment group's taken branch names no alarm, so after condition evaluation the template has no path from the alias to the Version alarm. Whether CloudFormation orders resources by references in an untaken `Fn::If` branch was not verified. If it does not, the alarm update and the alias update both start after the new version on `test`, and T2's order may fail with no defect in the PROD wiring. In PROD the order is enforced by the chain version, alarm, deployment group, alias | T2 is checked as written. If the order differs, the agent records the events and stops (no in-scope fix exists). Owner decision needed: whether B3 on `beta` (the PROD wiring) may stand as the ordering proof and a `test` ordering difference be recorded instead of stopping |
| DF4 | Requirement 5.1 (runbook adds the drill's R5 timings) with Requirement 9.1 (Push 2 carries the documentation) and 9.2 (the drill comes after Push 2) | The timings do not exist when Push 2 is made, R must contain only `index.js` (12.5), and the final commit is pushed to `dev` only (9.4) | Push 2 carries every documentation edit except the timings paragraph. The timings paragraph goes into the final task's commit with the Record and `CHANGELOG.md`, pushed to `dev` only; it reaches `test` and `beta` with the next promotion of `dev` |
| DF5 | Requirement 5.3 cites `ARCHITECTURE.md` lines 959, 965-971, 1081-1181 | `ARCHITECTURE.md:951` (Environment Strategy, `test` row) says "no alarms/dashboards", which contradicts "one TEST alarm". The alarm table runs to line 972, not 971 | Line 951's `test` row is edited as in component 4.3, as part of Requirement 5.3's "describe … one TEST alarm". The heading at 957 is kept |
| DF6 | Requirement 3.9 ("`PASS` line … in the Build log") with Requirement 10.4 ("copy … only" four lines) | 3.9 cannot be shown in the Record without the `PASS` line, which 10.4 does not list | R6 also copies the Guard test's `PASS` line, which holds only a repository path |
| DF7 | Line ranges in Requirement 5.1 and PLAN.md | "Testing the rollback" is `README.md:115-136` (the warning paragraph is at 136), not 115-135 | No effect; the whole section is edited |

Observation, not acted on: `docs/developer/gradual-deployment.md:28` says the `test` stage's "`DeploymentPreference` is disabled and the alias moves with the stack update", while SAM creates a deployment group in every environment and `test` runs a `LambdaAllAtOnce` CodeDeploy deployment (PLAN.md Section 3; T5 checks it). The line is pre-existing, outside the three passages Requirement 5.2 names, and unchanged by this spec.

## Decisions not pinned down by requirements.md

- The alarm goes after the Notification topic (Requirement 1.1 allows before or after) and uses the `AlarmDescription` text in component 1.
- A4 also checks that the Notification topic's `Condition` is `CreateAlarms`. A2 accepts the short and long forms of `Fn::GetAtt`. A7 covers exactly the alarm and `DeploymentPreference.Alarms`.
- The Guard test is not added to the "The guard test" table in `gradual-deployment.md`; its JSDoc header documents it.
- L4 inlines both `AWS::Include` files, stubs `CodeUri` and `ContentUri`, uses a no-op managed-policy loader, and evaluates conditions itself (DF2). `StageId` reaches the translator through the environment.
- The scan is Python, refuses to run if the other stage's key is loaded, and prints a hash of the staged diff that the commit step must match.
- The ride-along check adds a commit-prefix check for non-`.kiro` paths, so another spec's commit to `template.yml` or a document cannot ride along under an allowed file name.
- T4 and B3 poll metrics every 60 s for up to 10 minutes after PostDeploy ends.
- The local drill check runs `index.js` in a scrubbed environment with the layer paths from `jest.setup.js`.
- During the drill the Candidate is the highest `ReadLambdaFunctionVersion…` number, and `PREVIOUS` is the `ExecutedVersion` recorded at B2 of the Promotion of Push 2.
- R6 adds the newest Read function log stream names as supporting evidence that the previous version answered.
- The starter is checked with a shallow `git clone` over HTTPS into a temporary directory; S2 becomes "Finding 5" after Finding 4, without changing the report's summary.
- The changelog entry goes at the end of `### Changed` and adds one sentence on what the alarm cannot see, with a link to the developer guide.

## Requirement traceability

| Requirement | Criteria | Design section | Verification |
|-------------|----------|----------------|--------------|
| 1 Version-scoped alarm | 1.1 to 1.4, 1.6 | Component 1 | A1 to A4; L4; T3; B2 |
| | 1.5 | Component 1 (name check), R15 | Record; T3 |
| | 1.7 | Component 1 (`>!` blocks) | Review of the diff |
| | 1.8 | Component 1, Principle 1 | A7; L2 M8; `git diff --name-only` |
| 2 Deployment group | 2.1, 2.2 | Component 2, Architecture | A5; L4; T5; B1 |
| | 2.3 | Component 2 | A6; `git diff` of `template.yml` |
| | 2.4 | Component 1 (M3) | L1 (M3 passes) |
| 3 Guard test | 3.1 | Components 3.1, 3.2 | L1 |
| | 3.2 to 3.8 (A1 to A7) | Components 3.3, 3.4, 3.5 | L1; L2 |
| | 3.9 | Component 3.1, R6 | L1 `PASS` line; Build log `PASS` line (DF6) |
| | 3.10 | Component 3.1 | L1 full run |
| 4 Local verification | 4.1, 4.4 | Testing Strategy, R2 | Record, "Before each push" |
| | 4.2 | L1 | Record baseline |
| | 4.3 | L2 | Record, "Mutations" |
| | 4.5 | L3 | Record (DF1) |
| | 4.6, 4.7 | L4 | Record, "SAM translation" (DF2) |
| 5 Documentation | 5.1 | Component 4.1 | Push 2; final task (DF4) |
| | 5.2 | Component 4.2 | Push 2 |
| | 5.3 | Component 4.3 | Push 2 (DF5) |
| | 5.4 | Component 4.4 | Push 2 |
| | 5.5, 5.7 | Components 4, 4.5 | Markdown review; scan |
| | 5.6 | Component 4.5 | Record, "Documentation check" |
| 6 Changelog | 6.1 to 6.5 | Component 5 | Record, "Changelog version lookup"; final-task diff |
| 7 Authority | 7.1, 7.2, 7.8 | Runbook intro, R2, R8 | Record |
| | 7.3, 7.4 | Runbook intro, R0 `awsq`, R3 to R13 | Command list in this design |
| | 7.5, 7.6 | R7 `discover_post`, R11, `REQLOG` | Record request table |
| | 7.7 | R12 | Record, "Restore" |
| 8 Stage files and secrets | 8.1 to 8.6 | Conventions, R0, R7 | Record contains no value |
| | 8.7, 8.7.1, 8.8 | R1 | Scan output per commit |
| 9 Pushes and git | 9.1 to 9.4 | Push sequence, R2, R10, R15 | Record per push |
| | 9.5 to 9.8 | R2 | Record |
| | 9.9 | R2 (sandbox fallback) | Record |
| 10 Test loop | 10.1 | R3 | Record |
| | 10.2 | R4 | Record |
| | 10.3 | R5 | Record |
| | 10.4 | R6 | Record Build lines |
| | 10.5 to 10.10 (T1 to T5, PostDeploy) | R6, R7 | Record per push (DF3 for T2) |
| | 10.11, 10.12 | R14 | Record, cap used |
| 11 Beta gate and checks | 11.1, 11.2 | R8 | Record |
| | 11.3 to 11.6 (B1 to B4) | R9 | Record |
| | 11.7, 11.8 | R9, R14 | Record |
| 12 Drill commit and revert | 12.1, 12.3 | R10 preconditions, stage ID check | Record |
| | 12.2, 12.4 | R10 D | Local drill check output |
| | 12.5, 12.6 | R10 | Record SHAs and paths |
| 13 Drill traffic and proof | 13.1 | R11 watch | Record |
| | 13.2, 13.2.1 | R11 traffic, `discover_post` | Record request table |
| | 13.3 to 13.9 (R1 to R6) | R11 proof | Record |
| 14 Stop and restore | 14.1, 14.2 | R12 | Record |
| | 14.3 to 14.6 | R12 steps 1 to 4 | Record, "Restore" |
| 15 Completion check | 15.1 to 15.5 | R13 | Record |
| 16 Record and owner tasks | 16.1 to 16.4 | R15 | `VERIFICATION.md` |
| | 16.5 | R14, R15, Error Handling | Report |
| 17 Upstream and S1 | 17.1 to 17.3 | Component 6 | Upstream report diff or Record |
| | 17.4 | Component 6, R15 | Record, S1 draft |
| 18 Scope | 18.1 to 18.5 | What is not designed here, R2 paths, R4 | `git diff --cached --name-only` per commit |

## Implementation order

1. Re-check the cited lines on the current `dev`; start the Record with the baseline (L1), the empty-variable check for both files, the `sam validate --lint` baseline, and a baseline `dg_check` on `test` for T5.
2. Components 1, 2, and 3; commit C1 locally (R1 scan); L1 to L4; idle check, ride-along check, Push 1 (R2); R5 to R7 with T2 in its create form.
3. Component 4 without the timings paragraph; commit C2; L1 to L4; Push 2; R5 to R7 with T2 in its update form.
4. Beta gate and Promotion of Push 2 (R8); B1 to B4 (R9); record `PREVIOUS`.
5. Drill commit D with its local checks (R10); D through `test`; R on `dev` and `origin/dev`; D to `beta`; R11; R12 restore with R through `test` and `beta`.
6. Final task: the drill timings paragraph (DF4), the documentation check (4.5), the changelog lookup and entry (component 5), the starter check and S2 (component 6), the S1 draft, the Record; commits scanned with both files and pushed to `dev` only.
7. Completion check (R13); record it; report.
