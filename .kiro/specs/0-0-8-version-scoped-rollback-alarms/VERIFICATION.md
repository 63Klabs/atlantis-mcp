# Verification record: 0-0-8-version-scoped-rollback-alarms

All names built from stage values are written as expressions with the stage named, and account IDs as <account-id>. No value from .env-test or .env-beta appears here.

## Summary

- Started 2026-12-14 on `dev` at `144cfe1` (`dev`, `test`, `beta`, and their `origin` refs all at `144cfe1`; the owner promoted the earlier `test` commits to `beta` before this run, so ST1 no longer applied).
- Runbook directory (`<rb>`): `/tmp/rl0-0-8.hNKYUg` (functions per [AGENT-DEPLOY.md](AGENT-DEPLOY.md)).
- Commits: C1 `118137c` (alarm and Guard test), C2 `36c7612` (documents), empty re-run commit `1a991ad` (Corrective push), D `a592965` (drill), R `5f4d750` (revert), S2 `14833d5` (upstream finding), then the final commit and the completion-check commit (their SHAs are in the final report, because a commit cannot contain its own SHA).
- Corrective pushes used: 2 of 3 (the empty-commit re-run: one `test` push and one `beta` push, Deviation 11).
- **Test stage: passed.** Push 1, Push 2, D, and R each: pipeline `Succeeded`, Build counts equal to the baseline (203 suites, 2419 tests), PostDeploy `Outcome: passed`, T1, T3 to T5, and the discover request passed. T2's ordering on `test` differs for the update form (the alias update starts 1 to 2 s before the alarm update finishes); the owner accepted this (DF3) and B3 on `beta` is the ordering proof.
- **Beta stage: passed.** The Promotion of Push 2 failed its first Build on an intermittent test in untouched code and passed on the empty-commit re-run (B1 to B4, `order ok` for the create form; `PREVIOUS` 75). R's `beta` run passed B1 to B4 with `order ok` for the update form (version 77).
- **Drill: passed on the first attempt** (R1 to R6): first 5xx (502) to `ALARM` 89 s, `ALARM` to stop 18 s, stop to `UPDATE_ROLLBACK_COMPLETE` 45 s. `beta` is restored on the reverted code.
- Completion check: see "Completion check".

## Alarm name check (Requirement 1.5)

Checked by hand against `Prefix-ProjectId-StageId-Resource` in `AGENTS.md` section 3.2 (no MCP tool was called, OP1). `${Prefix}-${ProjectId}-${StageId}-ReadFunctionVersionErrors`: the three parameters come first, joined by hyphens; `ReadFunctionVersionErrors` is PascalCase with no acronym and names its purpose first, like the function's own `ReadFunction`; a CloudWatch alarm name may be up to 255 characters, and the longest allowed parameters (8 + 26 + 8 characters plus separators) give a name well under that. T3 adds the name the stack creates.

## Local checks (Requirement 4)

### Baseline

Start commit `144cfe1` (`dev`), taken before any edit. Each package ran through `rl_local_gate`, which runs lint and then Jest through the binary under `timeout 300s`. Jest processes before and after each run: 0 and 0.

| Package | Environment | Lint exit | Jest suites | Jest tests | Jest exit |
|---------|-------------|-----------|-------------|------------|-----------|
| read-function | TEST | 0 | 202 passed | 2411 passed | 0 |
| read-function | PROD | 0 | 202 passed | 2411 passed | 0 |
| auth-function | TEST | 0 | 46 passed | 559 passed | 0 |
| cleanup-function | TEST | 0 | 2 passed | 18 passed | 0 |
| doc-indexer | TEST | 0 | 36 passed | 561 passed | 0 |
| s3-vectors-provisioner | TEST | 0 | 2 passed | 36 passed | 0 |
| layers/doc-ai-common | TEST | 0 | 12 passed | 247 passed | 0 |
| layers/search-common | TEST | 0 | 3 passed | 40 passed | 0 |
| layers/tier-common | TEST | 0 | 5 passed | 277 passed | 0 |
| tests/repo-checks | TEST | 0 | 2 passed | 33 passed | 0 |

`PASS tests/unit/architecture/origin-secret-template.test.js` in both read-function runs.

`sam validate --lint` baseline (DF1 evidence): two `W8001` findings, `Condition IsNotDevelopment not used` (line 595) and `Condition HasReadLambdaManagedPolicies not used` (line 611).

T5 baseline on `test` (`rl_dg_check`): alarm configuration enabled `False`, ignore-poll-failure `False`, 0 alarms listed, auto rollback enabled `True` with events `DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST`, deployment configuration `CodeDeployDefault.LambdaAllAtOnce`; `listed alarm: differs or none`.

Starting state (task 1.1): all six refs at `144cfe1`; `git status` clean before this run's edits; 935 GB free; no Jest process. Tools: Node v24.15.0, npm 12.2.0, Python 3.12.3 with `venv`, SAM CLI 1.160.1, AWS CLI 2.34.50, `jq` 1.7, `curl` 8.5.0. All 54 allow and deny matches of AGENT-DEPLOY.md are present in the permission files. `rl_probe` printed `ok` for every read call on both stages (network stack included; the pipeline stack was not probed).

Re-check of cited lines (task 1.2), `template.yml`: `IsNotDevelopment` 595, `CreateAlarms` 600, `HasReadLambdaManagedPolicies` 611, `ReadLambdaFunction` 828, `DeploymentPreference.Alarms` 842 to 846 (true branch `- - !Ref ReadLambdaErrorsAlarm` at 845), `ReadLambdaErrorsAlarm` 2318, `ReadLambdaErrorAlarmNotification` 2339, `# -- ApiGateway Error Alarm --` 2349. `read-function/index.js`: `IngressGuard` require 28, cold-start comment 30, `Config.init()` 34 (unchanged). `jest.config.js:4` and `eslint.config.js` as designed. Since `3e93dfe` the rate-limit and bucket-tag specs changed `template.yml` (S3 policy, layer comments, a condition `HasAtlantisS3Buckets`), the deployment README (S3 tag section), `ARCHITECTURE.md` (tier-common layer, S3 bucket section, rate-limit key), and `cloudformation-parameters.md` (`AtlantisS3Buckets` section). None of those changes overlaps a passage that Component 4 edits.

### Before each push

| Push | Commit | lint | Jest suites | Jest tests | Guard test PASS | sam validate --lint | Translation TEST | Translation PROD |
|------|--------|------|-------------|------------|-----------------|---------------------|------------------|------------------|
| Push 1 | C1 `118137c` | 0 | 203 passed (TEST and PROD) | 2419 passed (TEST and PROD) | yes (`PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`) | only `W8001` for `HasReadLambdaManagedPolicies` (line 611); the `IsNotDevelopment` warning is gone (DF1 interim reading) | pass | pass |
| Push 2 | C2 `36c7612` (`36c76123e020510bd4f9905f40e39aed5f346b22`) | 0 | 203 passed (TEST and PROD); `tests/repo-checks` 2 suites passed | 2419 passed (TEST and PROD); `tests/repo-checks` 33 | yes | only `W8001` for `HasReadLambdaManagedPolicies` (DF1 interim reading) | pass | pass |
| D | `a592965` (`a59296597f0ceedb121ba4ee096c84a5fbdab633`) | 0 | 203 passed (TEST and PROD) | 2419 passed (TEST and PROD): equal to the baseline, D adds no test | yes | only `W8001` for `HasReadLambdaManagedPolicies` (DF1 interim reading) | pass | pass |
| R | `5f4d750` (`5f4d75042c213bbcf76d51744124e1c4a18a244a`) | 0 | 203 passed (TEST and PROD) | 2419 passed (TEST and PROD): equal to the baseline; `git diff D~1 R -- read-function/index.js` prints nothing | yes | only `W8001` for `HasReadLambdaManagedPolicies` (DF1 interim reading) | pass | pass |

### Mutations

| Mutation | Failing assertions | Restored |
|----------|--------------------|----------|
| M1 | A2 | yes, `clean` |
| M2 | A2 | yes, `clean` |
| M3 | A3 | yes, `clean` |
| M4 | A4 TEST | yes, `clean` |
| M5 | A4 PROD | yes, `clean` |
| M6 | A5 | yes, `clean` |
| M7 | A5 | yes, `clean` |
| M8 | A4 TEST and A7 | yes, `clean` |

Push 1 mutations ran on the committed tree (C1). The Push 2 repeat ran M1 to M8 in one command, in sequence, on C2: the same assertions failed and every call printed `restored` and `clean`. M1 and M2 were first issued in one block, so they ran at the same time on the same file; both restored cleanly and both were re-run on their own with the same result. After M8, `rl_local_gate read-function TEST` passed again (203 suites, 2419 tests).

### SAM translation

translator 1.118.0, PyYAML 6.0.4. Check lines, Push 1 (C1 `118137c`):

TEST set (Test file): `alarm exists: true`; `ActionsEnabled: False`; `AlarmActions: absent`; `ExecutedVersion: Fn::GetAtt [ReadLambdaFunctionVersion20260224T0, Version], type AWS::Lambda::Version: true`; `dimension names: ExecutedVersion,FunctionName,Resource`; `AlarmConfiguration: {} or no Alarms` (DF2); `Function-wide alarm exists: false`; `cycle: none`; `edge alias -> deployment group: true`; `result: pass`.

PROD set (Beta file): `alarm exists: true`; `ActionsEnabled: True`; `AlarmActions: [Ref ReadLambdaErrorAlarmNotification], topic exists: true`; same `ExecutedVersion` and dimension-name lines; `AlarmConfiguration: lists exactly ReadLambdaVersionErrorsAlarm: true`; `Function-wide alarm exists: true`; `Function-wide alarm outside AlarmConfiguration: true`; `cycle: none`; `edge alias -> deployment group: true`; `edge deployment group -> alarm: true`; `result: pass`.

## Test stage

### Push 1

- C1 `118137c` (`118137c9f69dbc97a73b3d5fc0358ca8f3318633`): `template.yml` and the Guard test. Scan hash (both stage files) `0ee760516b30d4b2`.
- Pushed `dev` and `dev:test` at 2026-12-14T18:08:42Z. Test pipeline was idle (newest execution `Succeeded` on `144cfe1`); ride-along `ride-along ok`, `commit prefixes ok`.
- Execution `a2c31f67-6205-4b56-939c-74fc5fe1183d`, `RUN_START` 2026-12-14T18:08:47Z. Result `Succeeded` after 9 polls. Actions (local time, UTC-6): Source 12:08:47 to 12:08:50; Build `PackageExport` 12:08:51 to 12:13:29 (4 min 38 s); Deploy `GenerateChangeSet` 12:13:29 to 12:14:03 and `ExecuteChangeSet` 12:14:04 to 12:15:39; PostDeploy `PackageExport` 12:15:39 to 12:16:41. All `Succeeded`. About 8 minutes in total.
- Build (`04b9f4ce-9cbf-4fe5-9256-01c691b939c9`), Read function package: `Processing function: application-infrastructure/src/lambda/read-function/`; `> eslint . --max-warnings 0`; `PASS tests/unit/architecture/origin-secret-template.test.js`; `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`; `Test Suites: 203 passed, 203 total`; `Tests: 2419 passed, 2419 total`. Equal to the Push 1 baseline, 0 failed.
- PostDeploy (`81d9268b-9c18-4d0c-825f-32a29e21cd63`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- T1 `rl_stack_status`: `UPDATE_COMPLETE`.
- T2: `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` at 18:14:56.6Z (alarm created: yes). The new `ReadLambdaFunctionVersion…` reached `UPDATE_COMPLETE` at 18:14:53.1Z, `ReadLambdaVersionErrorsAlarm CREATE_IN_PROGRESS` at 18:14:54.1Z, and `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` at 18:14:54.3Z, so on `test` the alias update started about 2 s before the alarm finished. This is the unordered case DF3 describes (see Deviations 8 and 9).
- T3: one alarm; dimension names `ExecutedVersion,FunctionName,Resource`; `function: match`; `resource: match`; `ExecutedVersion` 236 equals the single version number from `rl_version_numbers`; period 60, evaluation 1, datapoints 1, threshold 0.0, `GreaterThanThreshold`, `notBreaching`; `ActionsEnabled` false; 0 actions; state `OK`. Name created: `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunctionVersionErrors` on `test`.
- T4 (version 236, exact dimension set): `Invocations` Sum 28.0 at 18:16:00Z; `Errors` Sum 0.0 at 18:16:00Z.
- T5: alarm configuration enabled `False`, 0 alarms listed; auto rollback `True` with `DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST` (identical to the baseline); `CodeDeployDefault.LambdaAllAtOnce`; exactly one deployment since `RUN_START`, `d-5IN4R11T9`, `Succeeded`, no error code, no rollback.
- Discover: `2026-12-14T18:18:49Z test push1 http=200 curl_exit=0`.

### Push 2

- C2 `36c7612` (`36c76123e020510bd4f9905f40e39aed5f346b22`): the four documents. Scan hash (both stage files) `373c0a906893b5fa`.
- Pushed `dev` and `dev:test` at 2026-12-14T18:23:19Z. Test pipeline idle; ride-along `ride-along ok`, `commit prefixes ok`.
- Execution `1f829363-684d-415d-987e-ff5b712a31c5`, `RUN_START` 2026-12-14T18:23:30Z, `Succeeded` after 10 polls. Actions (local time, UTC-6): Source 12:23:30 to 12:23:33; Build `PackageExport` 12:23:34 to 12:29:12; Deploy `GenerateChangeSet` 12:29:13 to 12:29:47 and `ExecuteChangeSet` 12:29:47 to 12:31:23; PostDeploy `PackageExport` 12:31:23 to 12:32:26. All `Succeeded`; about 9 minutes in total.
- Build, Read function package: `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`; `Test Suites: 203 passed, 203 total`; `Tests: 2419 passed, 2419 total`. Equal to the baseline, 0 failed.
- PostDeploy (`0533866e-931b-4c96-a4e4-761a57c37dc1`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- T1: `UPDATE_COMPLETE`.
- **T2 (update form): `order differs`.** Events from `rl_events_order <RUN_START> update` (logical IDs, statuses, UTC times): `ReadLambdaFunctionVersion… UPDATE_COMPLETE` 18:30:36.485; `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` 18:30:37.720; `ReadLambdaVersionErrorsAlarm UPDATE_IN_PROGRESS` 18:30:37.832; `ReadLambdaVersionErrorsAlarm UPDATE_COMPLETE` 18:30:39.021; `ReadLambdaFunctionAliaslive UPDATE_COMPLETE` 18:31:01.105. So the alarm's update began 0.11 s after the alias update began and finished about 1.3 s after it. The DF3 interim reading applies: no in-scope fix exists and this is not a Corrective push, so the run stops here (see "Stopped" below). The version resource was updated in place (`UPDATE_COMPLETE`, not `CREATE_COMPLETE`), because two builds on the same UTC day share its logical ID; `rl_events_order` now accepts either status for the version (Deviation 10).
- T3: one alarm; dimension names `ExecutedVersion,FunctionName,Resource`; `function: match`; `resource: match`; `ExecutedVersion` 237 (was 236), equal to the single version number; period 60, evaluation 1, datapoints 1, threshold 0.0, `GreaterThanThreshold`, `notBreaching`; `ActionsEnabled` false; 0 actions; state `OK`.
- T4 (version 237): `Invocations` Sum 28.0 and `Errors` Sum 0.0, both at 18:32:00Z.
- T5: alarm configuration enabled `False`, 0 alarms; auto rollback identical to the baseline; `CodeDeployDefault.LambdaAllAtOnce`; exactly one deployment since `RUN_START`, `d-D6OTPN73M`, `Succeeded`, no error code, no rollback.
- Discover: `2026-12-14T18:34:39Z test push2 http=200 curl_exit=0`.

**Stopped (DF3 interim reading), then resumed.** Every Push 2 check passed except the T2 ordering. The ordering on `test` is the case DF3 describes: in TEST the deployment group lists no alarm, so CloudFormation has no dependency from the alias to the Version alarm and starts the two updates together. The PROD wiring (version, alarm, deployment group, alias) enforces the order, and B3 on `beta` is where it is proved. Decision for the owner: may B3 on `beta` stand as the ordering proof, with this `test` difference kept as a deviation? Task 6 had not started; nothing was pushed to `beta`. The owner answered yes (Deviation 3); the run resumed at task 6.

### D on test

- D `a592965` pushed (`dev` and `dev:test`) at 2026-12-14T19:40:02Z after the local verification above; Test pipeline idle; ride-along `ride-along ok`, `commit prefixes ok` (`RF/index.js` is on the allowlist).
- Execution `9eba2856-b1ab-4def-8b61-e9ab744392ab`, `RUN_START` 2026-12-14T19:40:06Z, `Succeeded` after 9 polls. Build (`7621e4df-b9d3-42ea-bb98-930a1ea30c45`): `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`, 203 suites and 2419 tests passed (equal to the baseline). PostDeploy (`f12cded7-9b7e-40b9-bfab-83f790ee7c1b`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`. So the gate in D is inert on `test`, as designed.
- T1 `UPDATE_COMPLETE`. T2 (update form): `order differs`, the accepted `test` difference (DF3): version ready 19:46:43.532, alias `UPDATE_IN_PROGRESS` 19:46:44.741, alarm `UPDATE_COMPLETE` 19:46:45.942. T3: one alarm, `function: match`, `resource: match`, `ExecutedVersion` 239 (the single version), `ActionsEnabled` false, 0 actions, state `OK`. T4 (version 239): `Invocations` 25.0 and `Errors` 0.0 at 19:48:00Z. T5: configuration unchanged, one deployment `d-BKCWXO83M`, `Succeeded`, `LambdaAllAtOnce`, no rollback. Discover: `2026-12-14T19:49:24Z test drill-d http=200 curl_exit=0`.

### R on test

- R `5f4d750` was already on `origin/dev` (task 8.1). Test pipeline idle; `rl_ride_along origin/test dev`: `ride-along ok`, `commit prefixes ok`. `git push origin dev:test` at 2026-12-14T20:08:52Z: `a592965..5f4d750`.
- Execution `cb8ed954-cd49-46da-a282-fb312a11f949`, `RUN_START` 2026-12-14T20:08:58Z, `Succeeded` after 9 polls. Build (`c5b76fa6-01e5-4a92-90ac-1329c823c3cc`): `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`, 203 suites and 2419 tests passed. PostDeploy (`95201c41-c7ac-449a-90a7-33b6b60d1616`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- T1 `UPDATE_COMPLETE`. T2 (update form): `order differs`, the accepted `test` difference (DF3): version ready 20:15:09.202, alias `UPDATE_IN_PROGRESS` 20:15:10.423, alarm `UPDATE_COMPLETE` 20:15:11.611. T3: one alarm, `function: match`, `resource: match`, `ExecutedVersion` 240 (the single version), `ActionsEnabled` false, 0 actions, state `OK`. T4 (version 240): `Invocations` 28.0 and `Errors` 0.0 at 20:16:00Z. T5: configuration unchanged, one deployment `d-6SPK0W93M`, `Succeeded`, `LambdaAllAtOnce`, no rollback. Discover: `2026-12-14T20:18:15Z test restore-r http=200 curl_exit=0`.

### Corrective pushes

**Corrective push 1 (test) for the Promotion's flake: empty commit `1a991ad` (`1a991add2fe1ece6f138e8e80be14013a95758b6`).** Message `0-0-8-version-scoped-rollback-alarms: re-run after an intermittent Build failure in rate-limit-cache-property.test.js, no code change`; no staged paths, so both scans printed `scan ok staged e3b0c44298fc1c14` (the hash of an empty diff) and the commit went through `rl_hash_ok`. L1 on the unchanged tree (203 suites, 2419 tests under PROD). Test pipeline idle; ride-along clean. Pushed `dev` and `dev:test` at 2026-12-14T18:46:55Z.

- Execution `9caac208-6273-4d75-99ee-80d4420534a1`, `RUN_START` 2026-12-14T18:47:06Z, `Succeeded` after 9 polls. Build (`61770502-8e5e-4ef3-83a7-dee8a1aac89b`): `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`, 203 suites and 2419 tests passed. PostDeploy (`1190611f-234d-4c9c-8faf-28af7b26988c`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- T1 `UPDATE_COMPLETE`. T3: one alarm, dimensions as designed, `function: match`, `resource: match`, `ExecutedVersion` 238 (the single version), `ActionsEnabled` false, 0 actions, state `OK`. T4 (version 238): `Invocations` 28.0 and `Errors` 0.0 at 18:54:00Z. T5: configuration unchanged; one deployment `d-U74ROZ73M`, `Succeeded`, `LambdaAllAtOnce`, no rollback. Discover `2026-12-14T18:56:10Z test rerun http=200 curl_exit=0`. T2 was not repeated: its ordering on `test` was recorded for Push 2 and accepted (Deviation 3).

## Beta stage

### Promotion of Push 2

- Gate (R8), 2026-12-14: (1) the `test` run for `36c76123e020510bd4f9905f40e39aed5f346b22` is `Succeeded` with T1, T3 to T5, PostDeploy, and the discover request passed; T2's `test` ordering differs and is accepted by the owner (Deviation 3); (2) `test ref: match`, `origin/beta` is an ancestor of `test`; (3) `rl_ride_along origin/beta test`: `ride-along ok`, `commit prefixes ok`; (4) `rl_marker test`: `marker: none`; (5) Beta pipeline idle (newest execution `Succeeded` on `144cfe1`). Index empty; no commit is made for the Promotion, so no staging or scan.
- `git push origin test:beta` at 2026-12-14T18:39:21Z: `144cfe1..36c7612`.
- Execution `a198be41-fb87-4f33-8454-c395e604ea78`, `RUN_START` 2026-12-14T18:39:27Z: **`Failed` in the Build stage** after 4 min 37 s (Source `Succeeded`; Build `PackageExport` `Failed` 12:39:31 to 12:44:08 local; no Deploy action started). Build `1d3838c9-2ee5-4692-9074-f3f8f7289fdf`, phase `PRE_BUILD` `FAILED`. Failing lines (read-function package): `FAIL tests/unit/utils/rate-limit-cache-property.test.js`; `Property 5: LRU cache never exceeds maximum capacity and contains no expired entries after cleanup › get returns cache: 0 or cache: 1 after cleanup (never -1)`; `Property failed after 56 tests`; `{ seed: 386897562, path: "55:66:66", endOnFailure: true }`; `Reason: exit status 1`. Nothing was deployed; the stack and the Beta deployment group were not touched.
- Classification (R14): not caused by this change. The file was last changed in `3e6b648` (rate-limit spec) and this spec changes neither it nor `utils/rate-limiter.js`. The test sets entries to expire at `now + ttlMs` with `ttlMs` as small as a few milliseconds, calls `cleanup()`, then `get()` on each key, so an entry that is valid at cleanup can expire before `get()` runs on a slow build machine (a timing race). The same suite passed (203 suites, 2419 tests) in both `test` builds and in every local run; 32 local runs of this file, 4 at a time, passed 32 of 32. It is an intermittent failure in code this spec does not touch. See Deviation 11.

- Second Promotion attempt (the empty-commit re-run `1a991ad`), gate repeated and clean (`test ref: match`, `ride-along ok`, `commit prefixes ok`, `marker: none test`, Beta pipeline idle, index empty). `git push origin test:beta` at 2026-12-14T18:56:32Z: `36c7612..1a991ad`.
- Execution `6cb7d915-4ee7-4c92-bb9b-00ec0d2f6273`, `RUN_START` 2026-12-14T18:56:39Z, `Succeeded` (13 polls in the last call; about 39 minutes in total). Actions (local time, UTC-6): Source 12:56:40 to 12:56:43; Build `PackageExport` 12:56:43 to 13:02:53; Deploy `GenerateChangeSet` 13:02:53 to 13:03:28 and `ExecuteChangeSet` 13:03:28 to 13:32:15 (28 min 47 s, the linear shift); PostDeploy `PackageExport` 13:32:15 to 13:35:21. All `Succeeded`.
- Build (`a801b316-b3b6-4bb8-92ea-e0c207069781`): `Processing function: application-infrastructure/src/lambda/read-function/`; `> eslint . --max-warnings 0`; `PASS tests/unit/architecture/origin-secret-template.test.js`; `PASS tests/unit/architecture/rollback-alarm-template.jest.mjs`; `Test Suites: 203 passed, 203 total`; `Tests: 2419 passed, 2419 total`. Equal to the baseline, 0 failed.
- PostDeploy (`201fcd9a-84b9-4287-a359-9ee1180360f7`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- **B1** `rl_dg_check`: `True False 1 True DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST CodeDeployDefault.LambdaLinear10PercentEvery3Minutes`; `listed alarm: Version alarm`. Stack `UPDATE_COMPLETE`.
- **B2**: one alarm; dimensions `ExecutedVersion,FunctionName,Resource`; `function: match`; `resource: match`; `ExecutedVersion` 75, equal to the single version from `rl_version_numbers`; period 60, evaluation 1, datapoints 1, threshold 0.0, `GreaterThanThreshold`, `notBreaching`; `ActionsEnabled` true; 1 action; `alarm action: match`; state `OK`. Function-wide alarm `ReadLambdaErrorsAlarm` state `OK` (not in the deployment group).
- **B3**: one deployment since `RUN_START`, `d-L94HB193M`, `Succeeded`, `CodeDeployDefault.LambdaLinear10PercentEvery3Minutes`, 13:04:23 to 13:31:28 local (27 min 5 s), no error code, no rollback ID. `rl_events_order <RUN_START> create`: `order ok`. Events (UTC): version `UPDATE_COMPLETE` 19:04:14.9; `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` 19:04:18.6; `ReadLambdaFunctionDeploymentGroup UPDATE_COMPLETE` 19:04:21.8; `ReadLambdaFunctionAliaslive UPDATE_IN_PROGRESS` 19:04:22.7. So on the PROD wiring the alarm exists, and the deployment group lists it, before the alias update starts: this is the ordering proof the owner accepted in place of `test`'s T2. `Invocations` Sum 28.0 and `Errors` Sum 0.0 on version 75's exact dimension set at 19:34:00Z.
- **B4**: PostDeploy `Outcome: passed`; `2026-12-14T19:36:54Z beta promotion http=200 curl_exit=0`.
- `PREVIOUS` (for the drill) = 75.


### Drill

- Preconditions (2026-12-14, R10): B1 to B4 passed for the current `beta` head (`1a991ad`); Version alarm `OK` (`ExecutedVersion` 75); both pipelines idle; index empty; `rl_stage_check beta`: `beta stage id: match`, `requests this UTC hour on beta: 1` (B4's); `rl_stage_check test`: `test stage id: not beta`.
- D: commit `a592965` (`a59296597f0ceedb121ba4ee096c84a5fbdab633`), message `0-0-8-version-scoped-rollback-alarms: rollback drill, init failure on beta only (reverted next)`, one path (`application-infrastructure/src/lambda/read-function/index.js`, 7 lines added), scan hash (both stage files) `4f770b3832d84cdc`. Local drill check (`rl_drill_local_check`, scrubbed environment): `example-app-beta-ReadFunction exit=1 drill-error=1`; `example-app-test-ReadFunction exit=0 drill-error=0`; `example-app-prod-ReadFunction exit=0 drill-error=0`.

- R: `git revert --no-commit a59296597f0ceedb121ba4ee096c84a5fbdab633` listed exactly `application-infrastructure/src/lambda/read-function/index.js` (7 lines removed). Commit `5f4d750` (`5f4d75042c213bbcf76d51744124e1c4a18a244a`), message `0-0-8-version-scoped-rollback-alarms: revert rollback drill`, scan hash (both stage files) `d7898a454d4ebbd8`. Pushed to `dev` only (`a592965..5f4d750`), after checking that the only unpushed subject carried the spec prefix. R is on `origin/dev` before D reaches `beta`; at that time `test` held D (`a592965`) and `beta` held `1a991ad`.

- D to `beta` (R8 steps 1, 2, 3, 5): D's `test` run passed (see "D on test"); `test ref: match` and `origin/beta` an ancestor of `test`; `rl_ride_along origin/beta test`: `ride-along ok`, `commit prefixes ok`; Beta pipeline idle and the Version alarm `OK` (`ExecutedVersion` 75). Step 4 is the planned exception: `rl_marker test` printed `FAIL: marker present test` (marker present, planned, D). Index empty; no commit for the Promotion. `git push origin test:beta` at 2026-12-14T19:50:35Z: `1a991ad..a592965`. `PREVIOUS` = 75.

**Drill proof on `beta`** (execution `e805c86f-a30b-45b9-b549-a2c4c17e894c`, deployment `d-L5I36S83M`, all UTC, 2026-12-14).

- Shift watch (8.3): `d-L5I36S83M` `InProgress` at 19:57:40Z (`DRILL_DEP`, `DRILL_START`; 7 minutes after the push, after Build and `GenerateChangeSet`). `rl_drill_shift 75`: `candidate=76 previous=75 alarm=76`, `alarm on candidate: match`.
- Traffic (8.4), unkeyed `server/discover` to the Beta endpoint, one every 10 s, stopped at the first 5xx (7 requests, well under 36): 19:57:54 `200`; 19:58:04 `200`; 19:58:14 `200`; 19:58:24 `200`; 19:58:35 `200`; 19:58:45 `200`; **19:58:56 `502`** (`first5xx`). In the 19:00 UTC hour the request log holds B4's request and these 7 (8 of the 45 cap).
- **R1**: `StateUpdate` to `ALARM` at 20:00:25Z (89 s after the first 5xx; `T_ALARM`), with 0 `ConfigurationUpdate` items between `DRILL_START` and that `ALARM`, so `ExecutedVersion` was still the Candidate (76).
- **R2**: `Stopped`, `errorInformation.code` `ALARM_ACTIVE`, `rollbackInfo.rollbackDeploymentId` `d-1YTAUW93M` with status `Succeeded`, `completeTime` 20:00:43Z (`T_STOP`).
- **R3**: shortly after the stop the stack was `UPDATE_ROLLBACK_IN_PROGRESS` with version 76 present and the alarm on 76 in `ALARM`. After about 3 minutes (`rl_alarm_wait`: `ALARM`, `ALARM`, `OK`) the stack was `UPDATE_ROLLBACK_COMPLETE`, `rl_version_numbers` listed one version, 75 (equal to `PREVIOUS`), and the alarm's `ExecutedVersion` was 75, state `OK`.
- **R4**: `Errors` Sum for version 76 was 1.0 (19:58:00Z); for version 75, 0.0 (19:57:00Z and 19:58:00Z).
- **R5**: first 5xx to `ALARM` 89 s; `ALARM` to stop 18 s; stop to `UPDATE_ROLLBACK_COMPLETE` 45 s.
- **R6**: `2026-12-14T20:03:40Z beta drill-after http=200 curl_exit=0`. The Beta pipeline execution's Deploy `ExecuteChangeSet` action ended `Failed` (13:56:29 to 14:01:49 local), as expected; Source, Build, and `GenerateChangeSet` `Succeeded`; PostDeploy did not run. Served by the previous version: `Invocations` of version 75 had a datapoint of 1.0 at 20:03:00Z (the request above) and version 76 had none after 20:01:00Z; version 76 served exactly one request in the whole drill window (1.0 at 19:58:00Z, the 502). The supporting log-stream list from `rl_log_streams` (`LastEventTime` order, newest first) was `[76]…`, `[75]…`, `[75]…`, and a second read 90 s later gave the same order, so the stream order is not used as evidence (Deviation 12).
- **Drill result: passed.** No stop condition occurred; task 8.6 was not needed.

### Restore

- Wait for idle (9.1): the Beta pipeline's newest execution was not `InProgress` or `Stopping` (the drill execution ended `Failed` at Deploy); `rl_idle` printed `idle` at once. Wait for `OK` (9.2): the Version alarm was `OK` on the first poll (it had already returned to `OK` after the stack rollback).
- Local verification for R (9.3), on the committed tip of `dev` (`5f4d750`): `git diff D~1 R -- application-infrastructure/src/lambda/read-function/index.js` printed nothing (no net change); `git grep` for the marker at `HEAD` found nothing; L1 203 suites and 2419 tests passed under TEST and PROD (equal to the baseline); M1 to M8 failed the same assertions and every call printed `restored` and `clean`; L3 only `W8001` for `HasReadLambdaManagedPolicies` (DF1); L4 TEST and PROD `result: pass`.
- Full beta gate for R (9.5): `test ref: match`, `ride-along ok`, `commit prefixes ok`, `rl_marker test`: `marker: none test`, Beta pipeline idle, Version alarm `OK` (`ExecutedVersion` 75), index empty (no commit for the Promotion). `git push origin test:beta` at 2026-12-14T20:18:36Z: `a592965..5f4d750`. No `start-pipeline-execution` was used.
- Execution `9733d244-7b95-4e3b-b6ce-2f266116bd0d`, `RUN_START` 2026-12-14T20:18:37Z, `Succeeded` (about 37 minutes). Actions (local time, UTC-6): Source 14:18:38 to 14:18:41; Build `PackageExport` 14:18:41 to 14:23:49; Deploy `GenerateChangeSet` 14:23:49 to 14:24:25 and `ExecuteChangeSet` 14:24:25 to 14:53:01 (the shift); PostDeploy `PackageExport` 14:53:01 to 14:55:05. All `Succeeded`.
- Build (`22cb3c85-4cbb-4ddd-a0ef-834936d01622`): `Processing function: application-infrastructure/src/lambda/read-function/`; `> eslint . --max-warnings 0`; `PASS` for `origin-secret-template.test.js` and `rollback-alarm-template.jest.mjs`; `Test Suites: 203 passed, 203 total`; `Tests: 2419 passed, 2419 total`. PostDeploy (`9e7bca70-5364-49e7-9771-763bc66aae47`): `Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped`; `Outcome: passed`.
- **B1**: `True False 1 True DEPLOYMENT_FAILURE,DEPLOYMENT_STOP_ON_ALARM,DEPLOYMENT_STOP_ON_REQUEST CodeDeployDefault.LambdaLinear10PercentEvery3Minutes`; `listed alarm: Version alarm`; stack `UPDATE_COMPLETE`.
- **B2**: one alarm; `function: match`; `resource: match`; `ExecutedVersion` 77, the single version (76 was deleted by the stack rollback and `ReadLambdaFunctionVersion…` was created again, so the number is 77, not 76); period 60, evaluation 1, datapoints 1, threshold 0.0, `notBreaching`; `ActionsEnabled` true; 1 action; `alarm action: match`; state `OK`. Function-wide alarm `OK`.
- **B3 (update form, the beta ordering check)**: one deployment since `RUN_START`, `d-HE9TVJ93M`, `Succeeded`, `CodeDeployDefault.LambdaLinear10PercentEvery3Minutes`, 14:25:18 to 14:52:22 local, no error code, no rollback ID. `rl_events_order <RUN_START> update`: `order ok`. Events (UTC): `ReadLambdaFunctionVersion…` `CREATE_COMPLETE` 20:25:13.177; `ReadLambdaVersionErrorsAlarm` `UPDATE_COMPLETE` 20:25:15.713; `ReadLambdaFunctionAliaslive` `UPDATE_IN_PROGRESS` 20:25:17.305. `Invocations` Sum 28.0 and `Errors` Sum 0.0 on version 77 at 20:54:00Z.
- **B4**: PostDeploy `Outcome: passed`; `2026-12-14T20:56:13Z beta restore http=200 curl_exit=0`.
- Function-wide alarm (`ReadLambdaErrorsAlarm`) state `OK`; its `StateUpdate` history returned no items, so the drill's single Lambda error did not move it (its threshold is more than 1 error in 15 minutes). It never gated the deploy.
- `beta` is healthy and back on the reverted code: `origin/dev`, `origin/test`, and `origin/beta` all contain R (`5f4d750`) and no marker.

## Completion check (Requirement 15)

Run last, 2026-12-14, after the final commit `ce526fe` was pushed to `dev` and after `git fetch origin`.

Git part (`rl_marker`, `rl_in_refs`): `marker: none origin/dev`, `marker: none origin/test`, `marker: none origin/beta` (search of `ROLLBACK-DRILL-0-0-8` under `application-infrastructure/` only); `R in origin/beta`, `R in origin/test`, `R in origin/dev` for R `5f4d75042c213bbcf76d51744124e1c4a18a244a`.

AWS part (Beta file, `rl_completion_aws`): `newest execution on beta tip: Succeeded` (the restore execution `9733d244-7b95-4e3b-b6ce-2f266116bd0d` is on `origin/beta` = `5f4d750`); stack `UPDATE_COMPLETE`; `alarm on deployed version: match` (version 77).

No `FAIL` line. The spec is complete. The final commit `ce526fe` and the commit that records this check reach `dev` only; `test` and `beta` stay at R (`5f4d750`), so the last two commits carry only spec documents, the changelog, and the runbook page, which reach the stages with the next promotion of `dev`.

Request log (response bodies were never kept; only stage, purpose, and status code): 15 unkeyed `server/discover` POSTs in total. `beta`: 10 (6 drill `200`, 1 drill `502`, 1 `drill-after` `200`, 1 `promotion` `200`, 1 `restore` `200`). `test`: 5 (`push1`, `push2`, `rerun`, `drill-d`, `restore-r`, each `200`). No pipeline run had more than one request, and the 19:00 UTC hour on `beta` held 8 (limit 45). No keyed request, no Prod request, no Cognito call, no MCP tool call.

## Documentation check (Requirement 5.6)

Run in the final task, 2026-12-14: `grep -n -i -E "alarm|rollback|roll back|codedeploy|gradual"` over `DEPLOYMENT.md` and `docs/end-user`. Hits and what each is: `DEPLOYMENT.md:94` the length of the gradual shift and its effect on the rate-limit bucket (not the alarm); `DEPLOYMENT.md:106` "Roll back in the reverse order" for the origin-protection steps (not the Read function's deployment group); `docs/end-user/use-cases/README.md:360` "Production: Alarms, dashboards, longer retention" in a user's own templates; `docs/end-user/tools/README.md:201` "Find specific versions for rollback" for template versions. None describes the Read function's alarm, its deployment group, or how to test a rollback. No file was edited (Requirement 5.7). The drill timings paragraph (DF4) was added to `docs/admin-ops/deployment/README.md` under "Testing the rollback" ("Testing with a real failure"): the date, that the Version alarm stopped and rolled back the deploy, and the three R5 times (89 s, 18 s, 45 s) as observed values, with no account, function, deployment, or stack identifier.

## Changelog version lookup (Requirement 6.1)

Repeated in the final task, 2026-12-14: the first version heading is `## v0.0.8 (unreleased)` (line 8) and the count of `(unreleased)` headings is `1`. The entry was added at the end of the `### Changed` list under `## v0.0.8 (unreleased)` (after the `atlantis-mcp:IndexPriority` entry). The `- TODO` line, the intro text, the dated sections, and the other entries were not changed. Format checked: bold title with the component in backticks, separator ` - `, the spec link last and pointing to this existing directory, no issue link.

## Upstream finding (Requirement 17)

Committed in the Upstream report as `14833d5` (`14833d58ef0338fc9c7692cbb015be25f32b707d`): `## Finding 5: the starter's rollback alarm watches the whole function`, after Finding 4 and before "Expected outcome" in `.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md` (11 lines added; the summary and "To do" lists are unchanged). Pushed to `dev` only. The directory had no uncommitted changes before the edit. Scan hash (both stage files) `108cd2ce5d1819eb`.

Starter check (read-only; shallow HTTPS clone into a temporary directory outside the repository, deleted afterwards; no MCP tool, no credentials): starter `atlantis-starter-02-apigw-lambda-cache-data-nodejs` at commit `aca0f3587bb2f41401686d2f53e2e0087d10712a`, dated 2026-12-09. Its `template.yml` has one `DeploymentPreference` (line 459) whose `Alarms` lists only `WebServiceErrorsAlarm` (`FunctionName` dimension only, `Period` 900, `Threshold` 1, `notBreaching`), and no alarm with `ExecutedVersion`. Its handler (`src/lambda/web-service/index.js`) and routes (`routes/index.js`) catch exceptions and return a 500 response, so findings 1 and 4 of the outline are shown. Point 3 uses the drill as times and statuses only; points 2, 5, and 6 are as in Component 6.

## Draft issue: S1 PreTraffic smoke-test hook (Requirement 17.4)

Filed by the owner's request on 2026-12-14 as [#28](https://github.com/63Klabs/atlantis-mcp/issues/28) in `63Klabs/atlantis-mcp`, after a search for the title found no duplicate. No labels and no assignee. The body is this draft; its ingress-guard reference names `IngressGuard.shouldRefuse` instead of the draft's line numbers, which moved when the drill block was reverted.

**Title:** Read function: PreTraffic smoke-test hook so a broken tool stops the shift

**Problem.** The Version alarm (spec `0-0-8-version-scoped-rollback-alarms`) stops a shift on Lambda `Errors` of the new version. It does not see a tool that fails while the function stays alive: the handler turns an exception into an HTTP 500 response and the JSON-RPC router returns a tool failure as HTTP 200 with error `-32603`, and Lambda counts neither as an error. With little traffic during a shift the new version may also receive no request at all, and the final 100% step is not watched by anything. A change that breaks one tool therefore completes the deploy.

**Proposal.** Add a CodeDeploy `PreTraffic` lifecycle hook for the Read function: a small Lambda whose name starts with `CodeDeployHook_`. It invokes the Candidate with `server/discover` and one cheap `tools/call`, fails the hook on a non-200 or on a JSON-RPC error, and reports the result with `codedeploy:PutLifecycleEventHookExecutionStatus`. A failed hook stops the deployment before any traffic moves and CodeDeploy rolls back.

**Option S3.** A version-scoped handled-error metric: the handler writes an Embedded Metric Format record for each HTTP 500 and each `-32603` result with the function version as a dimension, an alarm on it is added to the deployment group next to the Version alarm, and the shift stops on handled failures too. It needs real traffic during the shift, so it complements S1 and does not replace it.

**Dependencies.** The pipeline's `DeployRole` must be allowed to invoke the hook and to receive its status (an upstream pipeline-template concern, see Finding 5, point 5). The ingress guard (`read-function/index.js:138-148`) refuses a direct invocation that lacks the origin secret, so the hook must send the same header the CloudFront origin sends, with the secret read from its secret store and never logged.

**Acceptance.** A beta drill with a tool that returns `-32603` on every call stops before any traffic moves and the stack rolls back; a healthy deploy passes the hook within 60 seconds; the hook's own failures are reported with the same status the deployment shows.

## Empty variables

None. `rl_aws_args` printed no `EMPTY:` line for either stage file.

## Deviations

1. **Command shapes.** The runbook functions of design.md R0 to R13 and L1 to L4 are wrapped in the function contract of [AGENT-DEPLOY.md](AGENT-DEPLOY.md), because Kiro approves a command only when every part matches an allow rule. Behavior, authority, and secret handling are unchanged.
2. **DF1:** not answered by the owner as a separate decision; the owner said to use the interim reading. L3 passes when the only finding is `W8001` for `HasReadLambdaManagedPolicies` and the `IsNotDevelopment` warning is gone. The condition is not removed.
3. **DF3:** the owner first said to use the interim reading. T2 is checked as written; if its order differs on `test`, the event lines are recorded and the run stops. T2's update form printed `order differs` on Push 2, so the run stopped at task 5.8. The owner then answered (2026-12-14) that B3 on `beta`, the PROD wiring, may stand as the ordering proof and that the `test` difference is recorded instead of stopping. The `test` difference stays recorded as a deviation (Test stage, Push 2). The run resumed at task 6. The ordering is proved only if B3 and the R-run B3 print `order ok` on `beta`.
4. **ST1:** settled by the owner before the run: `dev`, `test`, `beta` were level at `144cfe1`.
5. **DF2, DF4 to DF7:** as the design reads them.
6. **Paginated AWS reads.** The AWS CLI applies `--query` to each page separately, so a `[0]` query on a paginated list (`list-pipeline-executions`, `list-deployments`, `list-action-executions`, `describe-stack-events`) printed one value per page (three per call on `test`). The runbook now adds `--no-paginate` to single-value queries. This is the real mechanism behind the `None` lines of the bucket-tag spec. AGENT-DEPLOY.md lesson 5 is updated accordingly in task 10.5.
7. **Checkout on `beta` at the start.** `HEAD` was on `beta` when the run started (all three branches at the same commit); the working tree was switched to `dev` with `git switch dev`. No commit or file changed.
8. **`rl_events_order` gained an `exists` mode.** The first T2 check on Push 1 used `create`, which also requires the alarm to finish before the alias update starts. Requirement 10.6 asks only for `ReadLambdaVersionErrorsAlarm CREATE_COMPLETE` on Push 1, and the design checks that ordering on `beta` (B3), where the PROD wiring enforces it. The function printed `order differs` for the stricter test. A new `exists` mode checks only that the alarm was created and prints the ordering as information. `create` is kept for B3 on `beta`. AGENT-DEPLOY.md and tasks.md (4.4) are updated.
9. **Observation for DF3 on `test`.** On Push 1 the alias update started at 18:14:54.3Z, about 2 s before the Version alarm finished at 18:14:56.6Z. This is consistent with DF3 (no path from the alias to the alarm in TEST) and predicts that T2's update form can print `order differs` on `test`.
10. **`rl_events_order` update mode accepts `UPDATE_COMPLETE` for the version.** Push 2 on `test` updated the Version resource in place, so it ended in `UPDATE_COMPLETE`. The first `update` check would have printed `order differs` for that reason alone. The function now accepts `CREATE_COMPLETE` or `UPDATE_COMPLETE`, and prints the three times. The ordering of the alias and the alarm is unchanged and still differs on `test` (T2, Push 2).
11. **Intermittent failure in the Beta Build, handled with the empty-commit re-run.** The Promotion's Build failed on `tests/unit/utils/rate-limit-cache-property.test.js` (Property 5, seed `386897562`), a timing race in a file this spec does not touch (see Beta stage). Requirement 10.12 says to stop for a failure in code the spec does not touch, while R14 allows one empty-commit re-run of a flake with no code change. The run took the re-run: an empty commit through `dev` and `test` to `beta`. Each push to `test` or `beta` for it counts as a Corrective push, so it uses 2 of 3. The tree is identical to C2, so the earlier L2 to L4 results stand; only L1 was repeated. If the failure recurs in a second Beta Build, the run stops. This is a second known intermittent test after the naming property test in `tasks.md`.
12. **R6's supporting log-stream evidence was not met literally.** The design's R6 lists the newest Read function log streams as supporting evidence that the previous version answered (`[PREVIOUS]` in the names). `rl_log_streams` printed a `[76]` stream first. Requirement 13.8 itself asks only for a `200` served by the previous version and for the Deploy failure to be recorded, so the run replaced the stream list with `Invocations` of versions 75 and 76 after the stop (see Drill proof). `describe-log-streams` orders by `LastEventTime`, which CloudWatch Logs updates lazily and can lag.
13. **Shape slips by the agent.** Three commands broke the shape contract of AGENT-DEPLOY.md and ran without a prompt: one used a variable assignment (`id="$(…)"`) and two used a `$(…)` substitution as an argument. They only read values and no stage value was printed. Separately, two mutation commands (M1 and M2) were issued in one tool-call block and ran at the same time; both restored cleanly and were re-run on their own. Neither slip changed a result. AGENT-DEPLOY.md lesson 18 records both.
14. **AGENT-DEPLOY.md updated during the run.** Lesson 5 now gives the real cause of the `None` line (per-page `--query`) and lessons 14 to 18 are new; the contract rows for `rl_alarm_action`, `rl_build_failure`, `rl_drill_local_check`, and `rl_events_order` (modes `exists`, `create`, `update`) match the final runbook.
15. **The completion commit also carries `tasks.md`.** Task 11.2 says to stage only `VERIFICATION.md`. The owner asked that `tasks.md` shows progress, and the last ticks (11.1 to 11.3) were made after the previous commit, so `tasks.md` is staged with the Record in the same commit rather than in a commit of its own. Both are this spec's own files.


## Owner tasks

- [ ] Push dev, test, or beta if the sandbox refused git push, then let the agent resume. Not needed: every push in this run was accepted.
- [ ] Any AWS write you choose if a run or the drill went wrong (deploy stop-deployment, set-alarm-state, start-pipeline-execution, retry-stage-execution). Not needed: the drill ended in a clean rollback and the restore ran through git alone.
- [ ] Update the TODO.md line for this spec. Suggested wording: "0-0-8-version-scoped-rollback-alarms: done on `test` and `beta`; the real-error drill on `beta` passed (see VERIFICATION.md); `prod` gets the version alarm with the release merge".
- [x] File S1 as a new issue in this repository from the draft above. Done: [#28](https://github.com/63Klabs/atlantis-mcp/issues/28).
- [ ] Decide what to do with the second known intermittent test, `read-function/tests/unit/utils/rate-limit-cache-property.test.js` (Property 5): it failed one `beta` Build in this run and is outside this spec (Deviation 11).
- [ ] Add the lessons in AGENT-DEPLOY.md (14 to 18, and the corrected lesson 5) to the skill when the three AGENT-DEPLOY files are merged.

## Outside this spec (Requirement 16.4)

When the maintainer merges the release to main, prod's deployment group moves from ReadLambdaErrorsAlarm to the Version alarm and prod gets the Version alarm with actions; the runbook's "Testing the rollback" says what an operator can check there.
