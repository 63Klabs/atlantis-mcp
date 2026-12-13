# Implementation Plan: Enforce the bucket access tag

## Overview

This plan implements [design.md](design.md): one enforcing `checkBucketAccess` and an ordering `getIndexedNamespaces` in `models/s3-common.js`, the scoped Read role S3 statements, the tests, the documentation, and the spin-off issues, then a deploy and read-only verification on `test` and `beta`, and a re-check after the owner tags the buckets and grants the `63klabs` tag read.

The tasks run in this order:

1. **Preflight and baselines (task 1):** runbook, local test counts, P1 on `test`, B1 on `beta`.
2. **Code and tests (tasks 2 to 4):** S3Common and the DAOs, the tests, the template and the architecture test. Commits C1 and C2.
3. **Real cache-data test (task 5):** settles C17 and C20. Commit C3.
4. **Local gate and mutations (task 6).**
5. **Spin-offs (task 7):** drafts, commit C4, `gh issue create`, commit C5, push `dev` only.
6. **Documentation (task 8):** commit C6.
7. **Phase T (task 9)** and **Phase B (task 10).**
8. **Phase R and R5 (tasks 11 and 12):** only after the owner reports; otherwise recorded as pending.
9. **Final (task 13):** Record, changelog, commit C7, push `dev` only, report.

Paths are relative to the repository root. `RF` is `application-infrastructure/src/lambda/read-function`. "Component", "E0" to "E16", "U", "O", "PR", "D", "A", "BR", and "M" IDs are sections and test IDs of [design.md](design.md). Requirement numbers refer to [requirements.md](requirements.md). D1 to D20, C1 to C23, and P1 to P9, B1 to B8, R1 to R5 are PLAN.md IDs. Line numbers were read at `3e93dfe`; find each edit by its text.

### Rules for the whole plan

- **No owner input.** Do not ask the owner anything. Where a task leaves a choice, take the option closest to PLAN.md, record it in `VERIFICATION.md` under "Deviations", and continue. Stop only under the stop conditions (E15).
- **Stage files.** Every Stage command starts with the Clean-stage prefix for one stage, then `. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init <stage>` (E0). Never load both files in one command, never `export NAME=value` in a separate step, never carry a variable to the next tool call, never `set -x`, and never `echo`, `cat`, `env`, or `printenv` a stage variable. Commands that need no stage value (Jest, lint, git without push) load no file. Refer to values by name; write names built from them as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadExecutionRole`, and account IDs as `<account-id>`. Outputs that could hold values go to `mktemp` files deleted by a trap in the same command (Requirement 20).
- **Names check.** At the start of tasks 9, 10, and 11, run `names_check` (E1). A new name goes into the Stage variable list of every later command and into the Record.
- **Scan before every commit.** Every commit goes through E2: write the message with `commit_msg "<subject>"`, scan with `.env-test`, then scan with `.env-beta` and commit in that second command. Pass `"$MSG_FILE"` to `scan_mark` and `commit_scanned`; do not use `mktemp` or assign a variable for the message. On a `MATCH`, do not commit; replace the value, re-stage, scan again (Requirement 21).
- **Git.** Allowed: commit on `dev`; push `dev`; `git push origin dev:test`; after the Test gate, `git push origin <Verified test SHA>:refs/heads/beta`. Not allowed: anything on `main`, the `github` remote, force push, rebase, amend, reset, `git add -A`, `git add .`, staging `TODO.md`, `.env-test`, `.env-beta`, or another spec's files. Stage by explicit path and check `git diff --cached --stat` before each commit. Commit messages start with `0-0-8-check-bucket-access-tag: ` (Requirement 19.1, 19.2).
- **AWS.** Read-only, only the calls in E16, each with `"${AWS_ARGS[@]}"` and a `--query`. No tag, bucket policy, SSM, Secrets Manager, CloudFront, Cognito, or any other write call (Requirement 19.3, 19.4).
- **Requests.** Unkeyed MCP requests only, at most 6 per pipeline run and per Phase R re-check. No request carries `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY` (Requirement 19.6, 19.7).
- **Tests.** Jest `.test.js` files in `RF/tests/`. Call the Jest binary directly under `timeout`; no test runs `npm test` or spawns a process; property tests use at most 100 runs. Before each Jest run, check `ps aux | grep -E "jest|node.*test" | grep -v grep` and leave other agents' processes alone (Requirement 13.1).
- **Scope.** Change only the files named in design.md components 1 to 8. Do not edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, any other spec directory, any Atlantis platform template, `config/settings.js`, the `CacheTTL*` parameters, or the cache-data error path (Requirement 30).
- **Corrective pushes.** At most 3 across both stages, each only for a failure in Requirement 22.3 caused by this change. An outcome in Requirement 22.1 is never a failure (Requirement 27).

### How to run tests

```bash
cd application-infrastructure/src/lambda/read-function
timeout 300s npm run lint
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/models/s3-common.test.js
cd ../../../tests/repo-checks
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
```

Set the tool's command timeout to at least 600 000 ms for full Jest runs and to 900 000 ms for each `poll_execution 14` or `poll_idle 14` call.

### Commits

| ID | Subject (after the prefix) | Contents |
|----|----------------------------|----------|
| C0 | `spec documents` | `ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md` of this spec |
| C1 | `enforce the atlantis-mcp:Allow tag and order namespaces by IndexPriority in S3Common` | `RF/models/s3-common.js`, `s3-templates.js`, `s3-starters.js`, `s3-agent-assets.js`, every new and changed test under `RF/tests/` except the two below |
| C2 | `scope the Read role S3 statements to the configured buckets` | `application-infrastructure/template.yml`, `RF/tests/unit/architecture/s3-read-access.test.js` |
| C3 | `test the brown-out path through the real cache-data` | `RF/tests/unit/services/templates-brown-out-cache-data.test.js` |
| C4 | `draft the spin-off issues` | `ISSUE-DRAFTS.md` |
| C5 | `record the spin-off issue URLs` | `ISSUE-DRAFTS.md` |
| C6 | `document the enforced bucket tag, the scoped Read role, and the known cache limits` | design.md component 5.3 files |
| C7 | `verification record and changelog` | `VERIFICATION.md`, `CHANGELOG.md`, `tasks.md` |

Corrective commits use `fix <what>` after the prefix. Later Phase R updates use `record Phase R` or `record R5`.

## Tasks

- [x] 1. Preflight and baselines
  - [x] 1.1 Preflight
    - Confirm the branch is `dev` (`git branch --show-current`), run `git fetch origin`, and record `git rev-parse --short dev origin/dev origin/test origin/beta`
    - Save `git status --short` in working notes as the list of paths this run did not create (on 2026-12-12: `TODO.md`, two other specs' `PLAN.md` and `requirements.md`, and this spec's `PLAN.md` and `requirements.md`). None of them is staged, except this spec's documents in C0
    - Check the tools: Node, npm, `jq`, `curl`, AWS CLI v2, `gh`, `sha256sum`, `comm`. Check `RF/node_modules` and `application-infrastructure/tests/repo-checks/node_modules` exist; if not, run `npm ci --include=dev` there (no tracked file changes)
    - Check for stray Jest processes; leave other agents' processes alone
    - _Requirements: 13.1, 19.2_
  - [x] 1.2 Runbook functions
    - Write `${TMPDIR:-/tmp}/bucket-tag-runbook.sh` with every function in E0 to E14 (code only, no values)
    - Run `names_check` (E1). Expect `names check done` and no `NEW NAME` line; otherwise extend the list as E1 says and record it
    - With the Clean-stage prefix for `.env-test`, run `stage_init test && echo ok`; then the same with `.env-beta` and `stage_init beta`. Each must print only `ok`
    - _Requirements: 20.2, 20.3, 20.4, 20.6_
  - [x] 1.3 Local baseline before any change
    - Run the read-function lint and Jest and the repo-checks Jest (How to run tests). Record `Test Suites:` and `Tests:` for each. If any test fails before the change, record it; stop only if the failure is in a file this spec edits
    - Create `.kiro/specs/0-0-8-check-bucket-access-tag/VERIFICATION.md` from the design.md component 8 skeleton. It stays untracked until C7
    - _Requirements: 13.2, 13.3, 28.1_
  - [x] 1.4 Re-derive the test file list
    - Run the command in design.md component 4.4. Compare with Requirement 10.1. Record the list, and for every extra file whether it gets the spy or why not
    - _Requirements: 10.1_
  - [x] 1.5 P1 on `test` and B1 on `beta`
    - With the `.env-test` prefix: `p1_baseline` (E3). With the `.env-beta` prefix, in a separate command: `p1_baseline`
    - Record per stage: `AtlantisS3Buckets` empty or set with a count; per bucket label the tag booleans, `NoSuchTagSet` or `AccessDenied`, and same or other account; the `63klabs` policy baseline (readable, statement count, object-read count, tag-read granted, `IsPublic`) or "not applicable". No bucket name other than `63klabs`
    - Write the expected Reason code per bucket from the E3 table into the Record
    - _Requirements: 19.3, 20.8, 23.2, 23.3, 23.4, 24.2_
  - [x] 1.6 Commit C0
    - Stage this spec's `ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md` by path. Commit through E2. Do not push
    - _Requirements: 19.2, 21.1_

- [x] 2. S3Common and the DAOs
  - [x] 2.1 Rewrite `RF/models/s3-common.js`
    - Implement design.md components 1.1 to 1.8: the header, constants, `tagCache`, `getBucketAccessTags`, `isAccessAllowed`, `checkBucketAccess`, `parseIndexPriority`, `orderNamespaces`, `getIndexedNamespaces`, the private helpers, `TestHarness`, and `module.exports = S3Common`
    - Inside the module, `checkBucketAccess` and `getIndexedNamespaces` call `S3Common.getBucketAccessTags(bucket)`, never the local name
    - `getConfiguredBuckets` requires `../config` lazily, with the `// >!` comment from component 1.5
    - JSDoc with `@param`, `@returns`, and `@example` on each public function
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 1.7, 1.8, 2.1 to 2.7, 3.1 to 3.6, 4.1, 4.2, 4.4, 5.1 to 5.7_
  - [x] 2.2 Templates and starters DAOs
    - In `s3-templates.js` and `s3-starters.js`: delete the private `checkBucketAccess` and `getIndexedNamespaces` and their export lines; add `const S3Common = require('./s3-common');`; call `S3Common.checkBucketAccess(bucket)` and `S3Common.getIndexedNamespaces(bucket)` at every former call site
    - Add the DAO warning line before `continue` in templates `get`, templates `listVersions`, and starters `get` (design.md component 2). No other flow change
    - Rewrite the file headers and the `// >!` comments (component 2.1), and the starters comment "Get IndexPriority tag to determine which namespaces to index"
    - _Requirements: 1.4, 1.5, 4.1, 6.1, 6.2_
  - [x] 2.3 Agent-assets DAO comments
    - Correct the comments and docstrings at `s3-agent-assets.js:183`, `:194`, `:235`, `:333`, `:348`, `:391` to describe the enforced check and the ordering. No code change (`git diff` shows only comment lines)
    - Run the grep in component 2.1: no TODO about the tag check or the Priority tag remains under `RF/models` and `RF/services`
    - _Requirements: 6.1, 6.3, 6.4_

- [x] 3. Tests
  - [x] 3.1 Rewrite `RF/tests/unit/models/s3-common.test.js`
    - Mocks and cases U1 to U16 and O1 to O9 from design.md component 4.1. Remove every equivalence test against `S3Templates` and `S3Starters`
    - Each test that fills the Tag cache resets it in `afterEach` with `S3Common.TestHarness.resetTagCache()`; restore spies and `Date.now`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.6, 10.3_
  - [x] 3.2 Property tests
    - Add `RF/tests/unit/models/s3-common.property.test.js` with PR1, PR2, PR3 (component 4.2), `numRuns: 100` each, no process, no S3 call
    - _Requirements: 11.1, 11.2, 11.3_
  - [x] 3.3 DAO priority and access tests
    - Add `RF/tests/unit/models/s3-dao-index-priority.test.js` with D1 to D5 (component 4.3). Read each DAO's key builder first and write the dispatcher to match
    - _Requirements: 3.5, 5.8, 9.5, 2.6.1, SEC-BASELINE-1, SEC-BASELINE-2_
  - [x] 3.4 Spy in the existing DAO tests
    - Add the component 4.4 spy to every file in the task 1.4 list. Do not change any reply sequence or assertion
    - In `s3-templates-dao.test.js`, delete the `11.5.4 - checkBucketAccess()` and `11.5.5 - getIndexedNamespaces()` blocks and their header bullets
    - In `s3-agent-assets-brownout.property.test.js`, rewrite only the comments at `:28-41`, `:83-84`, `:133-135`
    - Record the disposition of each handed-off case (adapted, kept, dropped) in the Record, as component 4.1 maps them
    - _Requirements: 9.4, 10.2, 10.3, 10.4, 10.5_
  - [x] 3.5 Package gate and commit C1
    - Run read-function lint and the full Jest run. All pass. Compare counts with task 1.3: the difference is the added and removed tests only; record it
    - Check that no file in the task 1.4 list has a changed reply sequence: `git diff -U0 -- <file>` shows only the spy lines, plus the deletions of task 3.4 in `s3-templates-dao.test.js`
    - Commit C1 through E2. Do not push
    - _Requirements: 10.5, 13.2, 21_

- [x] 4. Template and architecture test
  - [x] 4.1 Edit `application-infrastructure/template.yml`
    - Components 3.1 to 3.3: the parameter description and `AllowedPattern`, the `HasAtlantisS3Buckets` condition, the two statements with their `# >!` comments replacing `S3ReadOnlyAccess` and its `# TODO: Scope` lines, and the role comment
    - `git diff -- application-infrastructure/template.yml` shows no change to `ManagedPolicyArns`, the role name, or any other statement
    - _Requirements: 7.1 to 7.4, 8.1 to 8.6_
  - [x] 4.2 Add `RF/tests/unit/architecture/s3-read-access.test.js`
    - A1 to A7 (component 4.6), with the schema copied from `users-table-access.test.js` and the small resolver. Reads files only
    - _Requirements: 11.4, 11.4.1_
  - [x] 4.3 Validate and commit C2
    - Run the architecture test alone, then the full read-function Jest run
    - Try `timeout 120s sam validate --lint --template application-infrastructure/template.yml` in a shell with no stage file. Record the result, or "skipped: needs AWS" if it asks for credentials or a region lookup
    - Commit C2 through E2. Do not push
    - _Requirements: 13.4_

- [x] 5. Brown-out with the real cache-data
  - [x] 5.1 Write the test
    - Read `RF/node_modules/@63klabs/cache-data/src/lib/dao-cache.js` (`Cache.init`, `DynamoDbCache`, `S3Cache`, `CacheData.read`, `CacheData.write`, `extendExpires`) and `src/lib/tools/AWS.classes.js` (the `dynamo` and `s3` getters) to learn the members used
    - Add `RF/tests/unit/services/templates-brown-out-cache-data.test.js` as in component 4.7, cases BR1 to BR3, first pass recording the observed shape
    - _Requirements: 12.1_
  - [x] 5.2 Assert and record
    - Rewrite the cases to assert exactly what was observed, with no change to the service or cache-data (Requirement 12.2). Run the file and the full Jest run
    - Record per case what the caller received (allowed items with `partialData: true`, the previous cached result, or an empty result), the stored entry's new expiry for BR2, and whether C17 and C20 are confirmed
    - If the real `Cache.init` cannot run offline, follow the fallback in component 4.7 and record the blocking call as a deviation
    - Commit C3 through E2 (skip if the fallback was taken). Do not push
    - _Requirements: 12.2, 12.3, 12.4_

- [x] 6. Local gate and mutation checks
  - [x] 6.1 Gate
    - Run the full local gate in design.md "Testing Strategy". Record lint, `Test Suites:`, and `Tests:` for read-function and repo-checks as the baseline for P6 and B5
    - _Requirements: 13.1 to 13.5_
  - [x] 6.2 Mutations
    - M1 to M4, one at a time, each on a file with no other uncommitted change (`git status --short -- <file>` empty first). Run the named test files and confirm the named tests fail. Then `git restore <file>` and confirm `git status --short -- <file>` prints nothing
    - Record each mutation, the failing test names, and the clean status
    - _Requirements: 13.6_

- [x] 7. Spin-off drafts and submission
  - [x] 7.1 Write and commit the drafts
    - Write `.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE-DRAFTS.md` as in component 7: the status table (`not filed`), the handling note, S1, S3, S4, and S5 only if task 5.2 confirmed C17 or C20, describing only what was confirmed
    - Check every title has no newline, backtick, or `$(`
    - Check no draft names an account ID, stack name, endpoint, stage resource name or expression built from `PREFIX`, `PROJECT_ID`, `STAGE_ID`, or exploit detail
    - Commit C4 through E2. Do not push yet
    - _Requirements: 12.4, 17.1 to 17.5, 18.3.2_
  - [x] 7.2 Submit with `gh`
    - `gh auth status`. If it fails or the sandbox refuses `gh`: record the exact `submit_draft` steps from E14 as an owner task, skip the rest of this task, and continue with task 8
    - For each draft in order S1, S3, S4, S5: skip it if the status table has a URL; otherwise `submit_draft <ID>` (E14). Right after each create or `EXISTS`, write the URL into the status table
    - Commit C5 through E2, then `git push origin dev` only
    - Record the URLs in the Record
    - _Requirements: 18.1 to 18.6, 19.5_

- [x] 8. Documentation
  - [x] 8.1 Edit the documents
    - Apply design.md component 5.3 to each file, with the canonical statements of 5.1 and the tagging example of 5.2. Word limits 1 and 2 from the task 5.2 result; link the S5 URL only where the matching claim was confirmed and the URL is recorded
    - Use the pre-R5 `63klabs` wording (component 5.3)
    - Add the `docs/developer/testing.md` paragraph
    - Check `DEPLOYMENT.md` with the grep in 5.3; record the result and change nothing
    - Confirm `docs/admin-ops/cloudwatch-insights-queries.json` is unchanged and its query at `:50` still matches `does not have atlantis-mcp:Allow=true tag`
    - _Requirements: 4.5, 14.1 to 14.7, 15.1 to 15.4_
  - [x] 8.2 Check and commit C6
    - Run the Markdown check of component 5.3 on every edited file; fix any finding
    - Commit C6 through E2. Do not push yet
    - _Requirements: 14.8_

- [x] 9. Phase T on `test`
  - [x] 9.1 Before the push
    - `names_check` (E1)
    - Local gate again (task 6.1 commands); counts must equal the task 6.1 baseline, apart from changes made since and recorded
    - With the `.env-test` prefix: `poll_idle 14` (E4), up to three calls. Still busy after 30 minutes: stop and report
    - `git fetch origin && git log --format='%h %s' origin/test..dev`: only `0-0-8-check-bucket-access-tag:` commits, or other specs' commits with a recorded `test` verification. Otherwise stop and report
    - _Requirements: 20.6, 23.1, 23.5, 23.6_
  - [x] 9.2 P4 push
    - E5: `git status --porcelain --untracked-files=no` shows only files this run did not create; `git push origin dev`; `git push origin dev:test`; `git fetch origin test:test`; record `git rev-parse origin/test` and the push time (UTC, ISO and ms)
    - Rejection: stop and report, no pull and retry. Sandbox refusal: write the exact commands into the Record as an owner task and stop; resume at task 9.3 after the owner pushes
    - _Requirements: 19.1, 23.7_
  - [x] 9.3 P5 poll
    - With the `.env-test` prefix: `find_execution <SHA>`, then `poll_execution <ID> 14`, at most three calls (30 minutes). `Superseded`: follow the newer execution only if it contains the SHA; otherwise stop
    - Record the execution ID, status, and duration
    - _Requirements: 23.8_
  - [x] 9.4 P6 to P9
    - Each in its own command with the `.env-test` prefix and `buckets_load` first
    - P6: `action_builds <ID>`, `build_lines <ID> Build`, `build_lines <ID> PostDeploy` (E7). Read-function counts equal the task 6.1 baseline, no `failed`; `Deployment complete`; `Outcome: passed`; `T1.1` may be `WARN`
    - P7: `iam_check` (E8). Expect `UPDATE_COMPLETE`, `wildcard-s3-resource=false s3-statements=2`, `allowed` per configured bucket, `implicitDeny` for the invented bucket
    - P8: confirm the `jq` path against `RF/utils/mcp-protocol.js`, then `mcp_call server/discover`, `mcp_call list_templates`, `mcp_call list_starters`, `mcp_call list_agent_assets` (4 requests). Refused with 401, 403, or a tier error: record and skip the rest of P8
    - P9: `logs_check <push time ms>` (E10). Match each untagged bucket from task 1.5 to its expected Reason code
    - Record the results and which expected cases of Requirement 22.1 were seen (stale content, empty result with `errors`, or content)
    - _Requirements: 22.1, 22.2, 23.9_
  - [x] 9.5 Test gate
    - Pass when P5 to P9 match Requirement 22.1 and show none of the failures in 22.3. Record the Verified test SHA
    - A failure in 22.3 caused by this change: E15 (fix on `dev`, local gate, E2, back to task 9.1; corrective push count +1). A failure in another spec or a platform stack: report and stop
    - _Requirements: 22.3, 23.10, 27.1 to 27.5_

- [x] 10. Phase B on `beta`
  - [x] 10.1 Before the push
    - `names_check` (E1). If task 1.5 ran more than a day ago, run `p1_baseline` on `beta` again and record any change
    - With the `.env-beta` prefix: `poll_idle 14`, up to three calls
    - `git fetch origin && git log --format='%h %s' origin/beta..<Verified test SHA>`: only this spec's commits or other specs' commits with a recorded passed `test` verification. Otherwise stop
    - _Requirements: 24.1, 24.2, 24.3_
  - [x] 10.2 B3 push
    - `git push origin <Verified test SHA>:refs/heads/beta` (never what `test` points at now), then `git fetch origin beta:beta`. Record the push time. Rejections and refusals as in task 9.2
    - _Requirements: 19.1, 24.4_
  - [x] 10.3 B4 poll
    - As task 9.3 with the `.env-beta` prefix, up to 45 minutes for `poll_execution`
    - _Requirements: 24.5_
  - [x] 10.4 B5 to B8
    - As task 9.4 with the `.env-beta` prefix, plus `beta_extras <push time, YYYY-MM-DDTHH:MM:SS UTC>` (E11): `rollback-events=0` and the alarm not in `ALARM`
    - _Requirements: 24.6, 22.1_
  - [x] 10.5 Beta gate
    - Pass when B5 to B8 match Requirement 22.1, there was no rollback, and the alarm is not in `ALARM`. This ends the deploy work. Failures as in task 9.5; a fix goes through `test` again before `beta`
    - _Requirements: 24.7, 27_

- [x] 11. Phase R after the owner tags the buckets
  - If the owner has not reported tagging yet: record "Phase R pending owner" in the Record and go to task 13. A later run resumes here
  - [x] 11.1 Per reported stage
    - `names_check`; then, with that stage's prefix: R1 (`buckets_load`, `tag_state`), R2 (wait for the Tag TTL), R3 (`logs_check <tagging time + TTL ms>`), R4 (three `mcp_call` lists, at most one retry each after one Service cache lifetime; at most 6 requests) as in E12
    - A missing tag or lost `isPublic`: report and stop. A list still empty after its retry: report to the owner. Another account's bucket other than `63klabs` with `access-denied`: report that its bucket policy needs the grant
    - Record booleans and counts only. Nothing is pushed or changed
    - _Requirements: 25.1 to 25.7_

- [x] 12. R5 after the owner grants the `63klabs` tag read
  - If the owner has not reported the grant yet: record "R5 pending owner" and go to task 13
  - [x] 12.1 Per stage where `63klabs` is configured
    - With that stage's prefix: `policy_r5 <baseline statements> <baseline object-read> <baseline IsPublic>` (E13) with the task 1.5 numbers; the identity-side `simulate-principal-policy`; after the grant time plus the Tag TTL, `logs_check` and the R4 results from task 11
    - Record the case analysis (same account, other account, or not applicable) and booleans only
    - A failed policy check, `access-denied` after the wait, or a baseline with no object-read statement: report and stop. Never change the policy
    - After both stages: delete the baseline hash directory (E13)
    - _Requirements: 26.1 to 26.6_
  - [x] 12.2 Wording after R5
    - If R5 passed on every stage where it applies: switch the `63klabs` sentences in the component 5.3 documents to the post-R5 wording, run the Markdown check, and include them in the next commit
    - _Requirements: 14.6, 16.3_

- [x] 13. Record, changelog, and report
  - [x] 13.1 Complete the Record
    - Fill every section of `VERIFICATION.md` (component 8): SHAs, execution IDs, phase statuses, filtered lines, counts, P1 and B1 states, the `63klabs` baseline, the local gate and mutations, the task 1.4 list, the handed-off case dispositions, C17 and C20, R1 to R5 or "pending owner", the spin-off URLs, the corrective push count, deviations
    - Add the owner tasks of Requirement 29.1 as unchecked boxes with exact commands: pushes if refused; tagging each untagged bucket (full tag set, `s3control tag-resource` if ABAC is enabled), with the `63klabs` example; the seven-step `63klabs` grant from PLAN.md Section 6.7 (including the stop on a copied `Condition` with object-level keys, and the saved file as the restore point); grants on other cross-account buckets; prod's `AtlantisS3Buckets` and tags; the merge to `main` with its readiness signal; `gh` submission if refused; the optional keyed check; the `TODO.md` line
    - _Requirements: 28.1, 28.2, 29.1, 29.2, 29.3_
  - [x] 13.2 Changelog
    - Repeat the version lookup in `CHANGELOG.md`. Only if the newest version heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading: add the three entries of design.md component 6, with the `### Breaking Changes` heading between `### Fixed` and `### Changed`; the `63klabs` sentence per R5; the Known limits sub-bullet worded from task 5.2, with the S5 link only on a limit whose claim was confirmed; the first affected version from `git log -1 --format=%cs 5ec1235f` against the release dates
    - Otherwise leave `CHANGELOG.md` unchanged, record why, and report it
    - Do not change a dated section, any intro text, or another spec's entry. Issue URLs only from `ISSUE-DRAFTS.md`
    - _Requirements: 16.1 to 16.7_
  - [x] 13.3 Commit, push, and report
    - Tick the completed boxes in this file. Stage `VERIFICATION.md`, `CHANGELOG.md`, `tasks.md` (and any task 12.2 document edits) by path. Commit C7 through E2. `git push origin dev` only
    - Final report: what was proved, the phase statuses, the corrective push count, the open owner tasks, and a suggested `TODO.md` line for this spec
    - A later run that completes task 11 or 12 repeats tasks 13.1 to 13.3 (with the subject `record Phase R` or `record R5`), and updates the changelog `63klabs` sentence if R5 now passes
    - _Requirements: 28.3, 29.1, 29.3_
