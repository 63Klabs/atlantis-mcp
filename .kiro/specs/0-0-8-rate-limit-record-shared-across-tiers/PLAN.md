# A tier change can reuse the previous tier's rate-limit record

> **Status**: Draft, 10 open questions
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `661cbea` on 2026-12-12 (the issue was checked at `71251f0` on 2026-11-02)

## 1. Summary

The Read function counts an authenticated user's requests in one Sessions table record per window, keyed by `sha256(identity + windowStartMinutes + salt)`. The tier is not in the key, so two tiers that compute the same window start share one record. `paid` and `private` (both 1,440-minute windows) always share it, and `registered` (60 minutes) shares it with them in the first hour of the UTC day. After a tier change the user keeps decrementing the old tier's `remaining` until the window ends, and `X-RateLimit-Remaining` can exceed `X-RateLimit-Limit`. The profile page computes the same key and shows the same inherited count. The issue holds. Since v0.0.7 there is one more trigger the issue does not list: a lapsed `private` voucher that restores a remembered `paid` tier, at any time of day.

Recommended fix, pending the questions in Section 10: make the tier part of the key in one shared key function, used by both the Read and the Auth function, with both functions loading it from the existing `tier-common` layer. Cap `Remaining` at `Limit` in the headers and the profile. Accept the one fresh window per user at deployment. Agents implement and verify the change on `test` without the owner (D1, D2).

## 2. Assessment of the issue

The code moved after `71251f0` (0-0-7-rate-limit-client-ip-spoofing, the 0-0-8 lint reindent). `git diff -w 71251f0 HEAD` on the four implicated files shows no change to the key, the window computation, the record writes, or the cache check. Line numbers below are current.

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | The key is `sha256(rawId + windowStartMinutes + salt)` with no tier | Confirmed | `read-function/utils/rate-limiter.js:247-253` (`hashClientIdentifier`), called at `:450` |
| C2 | `checkRateLimit` uses the user's `cognitoSub` and the request tier's window start | Confirmed, with a change since the issue | `rate-limiter.js:411-426`. The identity now comes from `authInfo.identity` (`:420`), set to `record.cognitoSub` for authenticated requests (`read-function/utils/auth-resolver.js:441-447`), no longer from a header |
| C3 | Windows are aligned to multiples of the window length from the epoch (UTC) | Confirmed, with a boundary detail | `rate-limiter.js:64-79`. At exactly `hh:00:00.000` the computed reset equals now, so that instant belongs to the earlier window. The registered/daily overlap is therefore 00:00:00.001 to 01:00:00.000 UTC. Reproduced locally (below) |
| C4 | `registered` 60 min; `paid` and `private` 1,440 min; the Read function's environment does not override them; the Auth function sets the same values | Confirmed | `read-function/config/settings.js:678-731`; `auth-function/config/settings.js:106-142`; `template.yml:1201-1208` (Auth environment). The Read function's `Variables` block (`template.yml:877-950`) has no `MCP_*_RATE_*` entry |
| C5 | `createInDynamo` stores `remaining = limit - 1` and `limit`; later requests decrement and never compare the stored `limit` with the current tier | Confirmed | `rate-limiter.js:333-344`, decrement at `:296-312`, cache-miss path at `:483-497` |
| C6 | A cache hit is accepted on `windowStart` alone; the stored tier is not compared | Confirmed | `rate-limiter.js:463`. The entry stores `tier` (`:474`, `:516`) but nothing reads it |
| C7 | The profile reproduces the same key and reads the same record | Confirmed | `auth-function/utils/window-calculator.js:121-127`; `auth-function/services/profile.js:113-128`. The profile also returns the record's `remaining` with no cap (`:125`) |
| C8 | Reproduction table (00:30 all three equal; 01:30 and 14:00 only paid = private) | Confirmed | Re-ran the issue's check with placeholder values at 00:30, 01:30, 14:00, 00:59:59, and 00:00:00.000 UTC: registered = paid at 00:30 and 00:59:59 only; paid = private at every instant; the Auth and Read key functions agree at every instant |
| C9 | Impact rows: paid→private under-grants, private→paid over-grants (any time); registered→paid/private under-grants and paid/private→registered over-grants (first UTC hour) | Confirmed, one row partly | The first two and the last row follow from C1 to C5. The registered→paid row "for the whole UTC day" is partly confirmed: the hourly record's `ttl` is window end + 5 min (`rate-limiter.js:458`), but `fetchFromDynamo` (`:271-277`) does not check `ttl`, and DynamoDB returns expired items until its background process deletes them ([TTL expired items](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ttl-expired-items.html)). The user keeps the small count until that deletion, which has no fixed time, then gets a fresh paid record for the rest of the day |
| C10 | "Once 0-0-7-lapsed-tier-downgrade phase 2 ships", lapse becomes a trigger | Not confirmed as stated (it has shipped) | `CHANGELOG.md` v0.0.7 lists "Lapsed tiers are written back as `registered`" and the remembered lower tier. The effective tier changes at the end-date instant (`layers/tier-common/nodejs/effective-tier.js:218-260`), not only when the record is rewritten. Missing from the issue's table: `private` lapsing to a remembered `paid` (Requirement 19 of that spec) over-grants for the rest of the UTC day, at any time of day |
| C11 | Headers can disagree (`Remaining` above `Limit`) | Confirmed | `rate-limiter.js:519-524`: `Limit` from the current tier's config, `Remaining` from the record |
| C12 | No exposure beyond rate limiting; over-grant bounded by the old tier's limit; identity unchanged | Confirmed | The over-grant needs a tier change (voucher, admin, or lapse). A user cannot change tier at will without a voucher |
| C13 | After 0-0-7 the Read function attaches five layers, the Lambda maximum | Confirmed | `template.yml:853-874` (Insights, Parameters and Secrets extension, DocAiCommon, SearchCommon, TierCommon). The Lambda limit is five layers per function ([Lambda layers](https://docs.aws.amazon.com/lambda/latest/dg/chapter-layers.html)). The Auth function has three (`template.yml:1154-1166`) |
| C14 | The two key functions are copies kept equal by a comment | Confirmed | `window-calculator.js:1-11`, `:105-110`. The existing "parity" test (`auth-function/tests/property/session-key-consistency.property.test.js`) compares against an inline copy of the formula, not the Read function's code |
| C15 | `TODO.md` has a 0.0.8 item to consolidate the rate-limit configuration | Not confirmed | The item ("Consolidate the pricing table ...") is under `## Future` (`TODO.md:30`), not 0-0-8 |
| C16 | Deployed windows match the code | Needs runtime verification | A read-only `lambda get-function-configuration` with a `--query` limited to the `MCP_*_RATE_*` keys on each function. Not in the owner's allowed call list; see Q8. Beta and prod are outside the agents' reach |

## 3. Current state

- **Request path.** `read-function/index.js:144-171`: ingress guard, then `AuthResolver.resolveAuth` (tier and identity), then `RateLimiter.checkRateLimit`, then routing. A `429` awaits the background DynamoDB write first.
- **Identity.** Public: the normalized client address from cache-data `getClientIp()` (0-0-7-rate-limit-client-ip-spoofing). Authenticated: `cognitoSub`. A degraded lookup (SSM or DynamoDB failure) serves the public tier with the address identity (`auth-resolver.js:403-409`). No identity, or no salt, fails closed with a `429` and writes nothing (`rate-limiter.js:428-447`).
- **Tier.** `TierCommon.resolveRecordTier` (`tier-common` layer) gives the effective tier. A stored tier with no end date passes through unvalidated (`effective-tier.js:218-226`). In `checkRateLimit`, an unknown tier gets public limits (`limits[tier] || limits.public`, `:412`) but keeps its own name.
- **Record.** Sessions table `${Prefix}-${ProjectId}-${StageId}-sessions`, `pk` only, TTL on `ttl` (`template.yml:986-1008`). Read function: `GetItem`, `PutItem`, `UpdateItem` (`template.yml:2040-2046`); Auth function: `GetItem` (`:1300-1304`).
- **Cache.** One LRU map per container, keyed by `pk` (`rate-limiter.js:97-225`). A hit decrements locally and syncs to DynamoDB in the background.
- **Profile.** `GET mcp/auth/profile` lazy-loads the profile controller and service at route time (`auth-function/routes/index.js:45-48`), so a module that fails to load turns that route into a `500`, while the rest of the Auth function keeps working.
- **Layer loading.** Both functions load `tier-common` from `/opt/nodejs` through `utils/tier-common.js` (identical in both), with `TIER_COMMON_LAYER_PATH` set by each `jest.setup.js` for tests. No local fallback copy, by design (0-0-7-lapsed-tier-downgrade Requirement 6.6).
- **Deployment.** The Read function has `AutoPublishAlias: live` and, in PROD, `Linear10PercentEvery3Minutes` by default (`template.yml:205-217`, `:831-838`). The Auth function has neither and updates all at once. On TEST both update all at once.
- **Why it is this way.** The key was designed for cross-window uniqueness only (`rate-limiter.js:232-238`). Tiers were not expected to change within a window, and 0-0-7-lapsed-tier-downgrade Requirement 18.6 deliberately left keys and windows alone and spun this issue off.

## 4. Review

### 4.1 Security

- **Trust boundary.** The tier comes from the server-side resolver, not from the request. Adding it to the key gives a client no new control. The stored `tier` attribute is written only by the Auth function, admins, and the Read function's lapse write-back.
- **Abuse.** With per-tier keys, a user who moves `paid → private → paid` on one day returns to the earlier `paid` record. The most a user gets in one UTC day is the sum of the limits of the tiers they held that day, and each tier change needs a voucher, an admin, or a lapse. That bound is acceptable for this service and is stated in the CHANGELOG.
- **One-time reset.** Changing the key format gives every client one fresh window at deployment (Q6). Bounded by one window per client. In PROD, the Read function's linear shift runs old and new code side by side for about 30 minutes, so a client's requests can count against both keys during that time, at most about twice the limit for that period.
- **Fail-closed.** Unchanged: no identity or no salt still refuses before any read or write. The shared key function must keep the salt as a required input and must not log the identity, salt, or key.
- **Key construction.** Concatenation without separators is unambiguous today only because the tier names, identities, and window starts happen not to run into each other. Since every key changes anyway, a versioned, separated input and HMAC-SHA-256 keyed by the salt cost nothing extra (Q2). The salt stays in SSM (`Mcp_SessionHashSalt`); no new secret.
- **IAM.** No change. Moving code into the layer adds no permission.
- **Disclosure.** Low sensitivity (rate limiting, bounded). The spec directory is published with `main` on GitHub. `ISSUE.md` is already committed and contains literal stage-specific resource names and a profile name; this plan writes such names as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction`. Whether to redact `ISSUE.md` is the owner's call (outside this skill's write scope).

### 4.2 Software engineering

- **One implementation.** The Read function's `nextIntervalInMinutes` and `hashClientIdentifier` and the Auth function's copies must change together. A shared module in `tier-common` makes parity structural (Q4). The Read function cannot take a sixth layer.
- **Tier normalization.** The tier that goes into the key must be the tier whose limits are applied. Today an unknown stored tier gets public limits under its own name in `checkRateLimit`, and makes the profile throw (`profile.js:108-114`: `tierConfig` is `undefined`, so the route returns `500`). A shared "resolve tier config" step with an own-property check fixes both (Include, Section 7).
- **Cache.** With the tier in `pk`, the cache separates tiers by key, so a separate tier comparison on the cache entry (the issue's fix 2) is redundant. One mechanism is easier to test. A unit test covers the warm-container case.
- **Header invariant.** With per-tier keys, `remaining <= limit` holds unless an operator lowers a tier's limit mid-window. A `Math.min` in the headers and profile makes the issue's expected behavior hold in that case too (Q5).
- **Tests that encode current behavior and will change:** `read-function/tests/unit/utils/rate-limiter.test.js`, `rate-limiter-property.test.js`, `rate-limiter-request-flow.test.js`, `window-calculator.test.js`, `window-calculator-property.test.js`, `tests/property/tier-rate-limiting.property.test.js`; `auth-function/tests/unit/window-calculator.test.js`, `profile-service.test.js`, `tests/property/session-key-consistency.property.test.js` (inline copy, to be replaced), `profile-response-structure.property.test.js`. New tests: a property that two different tiers never give the same key for the same identity and instant; a property that the Read and Auth paths give the same key for the same tier, identity, and instant; a warm-cache tier-change unit test; the header cap; and layer-module tests in `layers/tier-common/tests`. New files are `*.jest.mjs` (workspace rule), or follow the package's `testMatch`, which discovers both forms since prune L5.
- **Docs to update:** `ARCHITECTURE.md:667-676` (Sessions key format), `docs/developer/client-address.md:38` (names `hashClientIdentifier`), `docs/admin-ops/user-management.md` (a tier change starts a fresh count), the rate-limits page (`src/static/public/docs/rate-limits/index.html:21`, which says "rolling window"; windows are fixed and UTC-aligned), the `tier-common` layer description (`template.yml:795-803`, `layers/tier-common/package.json`), and `CHANGELOG.md` v0.0.8 `### Fixed`.

### 4.3 Cloud engineering

- **Topology.** Change lands in the Read function (API layer to Lambda), the Auth function's profile route, and the `TierCommonLayer`. No template resource is added or replaced. The layer publishes a new version (`RetentionPolicy: Delete`), and both functions reference the latest.
- **Data.** Old Sessions records are orphaned and expire through TTL; no migration. Expired items cost storage and reads until deleted, which is small at this table's scale.
- **Stages.** TEST deploys all at once. PROD runs the linear shift for the Read function and an all-at-once update for the Auth function, so for up to 30 minutes the profile reads new keys while some API requests write old keys. Transient; noted in the CHANGELOG.
- **Rollback.** Reverting the code reverts the key format and gives one more fresh window. No data is lost.
- **Observability.** No new metric. After the test deploy, read the Read and Auth function logs for `Runtime.ImportModuleError` and `Cannot find module` (layer load) and for `Rate limiter:` errors.
- **Cost.** None beyond one extra layer file.

## 5. Gaps and observations

- **Semantics are the issue's choice, not the code's.** The issue's expected behavior ("each tier's count is independent") is one option. Carrying the used count into the new tier is another. Q1 settles it, and Q2 depends on it.
- **The issue's deployed-state check** uses literal stage names and a named profile. Agents would run the equivalent read with `.env` values loaded in the same command (Q8).
- **Configuration is duplicated.** The windows and limits live in the Read function's settings defaults, the Auth function's settings defaults, the Auth function's template environment, and `src/static/settings.json`. If the windows ever differ between the functions, the profile and the API compute different keys even with a shared key function. Tracked by the `TODO.md` Future item; not in scope.
- **Runtime proof of the fix needs a tier change on `test`.** That requires an AWS write (an admin `UpdateItem` or a voucher) and a Cognito login, both outside the agents' authority. Agents prove it with unit and property tests and verify deployment health on `test`; an optional manual tier-change check is a human task (Q7).
- **Assumption.** The pipeline stack name follows the Atlantis convention `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-pipeline`. Not in `.env`; the first `describe-stacks` call confirms it, and a not-found result is recorded and skipped.
- **Lesson from revive.** `list-pipeline-executions --output text` prints a `None` pagination line, which broke a status loop (`0-0-8-revive-postdeploy-tests/VERIFICATION.md:260`). Use `get-pipeline-execution --query 'pipelineExecution.status'` for status.

## 6. Proposed approach

### 6.1 Key and window module (pending Q1 to Q4)

- Add `layers/tier-common/nodejs/rate-window.js` (name to be settled in design): pure functions `computeWindowBoundaries(windowInMinutes, nowMs)`, `resolveTierLimits(limits, tier)` (own-property lookup; an unknown tier resolves to `public`, returned with the tier name actually applied), and `computeSessionKey({ tier, identity, windowStartMinutes, salt })`. No AWS SDK, no logging, clock only through `nowMs`, as in `effective-tier.js`.
- Key input (pending Q2): `rl2|${tier}|${windowStartMinutes}|${identity}` as the message to HMAC-SHA-256 keyed by the salt, hex output (64 characters, same as today). Applies to every tier including `public` (pending Q3).
- Both functions load it through the existing loader pattern (`utils/tier-common.js` loads one more module from the same base path). `window-calculator.js` in the Auth function and the private copies in `rate-limiter.js` are removed. `TestHarness` keeps exposing the names the tests use, as re-exports.
- `checkRateLimit` uses `resolveTierLimits` for the tier and limits and `computeSessionKey` for `pk`. The cache needs no tier check (Section 4.2).
- `getProfile` uses the same two functions, so the profile reads the tier's own record.

### 6.2 Header and profile cap (pending Q5)

`X-RateLimit-Remaining` and the profile's `rateLimits.remaining` are `min(remaining, limit)`, never below 0.

### 6.3 Deployment (pending Q6)

No migration. The CHANGELOG states the one fresh window at deployment and the PROD shift window. Promotion timing to PROD stays with the owner.

### 6.4 Tests

Red first: before changing code, add the property "different tiers give different keys" and a request-flow test (paid record exists, request arrives as private, expect a fresh `5999` and `Remaining <= Limit`). Record that they fail locally on the current code, then implement. All three packages (`layers/tier-common`, `read-function`, `auth-function`) and `tests/repo-checks` pass locally before any push. Property tests use fast-check with at least 100 runs (no child processes).

### 6.5 Documentation

Section 4.2 list, plus a `CHANGELOG.md` v0.0.8 `### Fixed` entry following `changelog-convention-application.md`, with the spec link and "Affects v0.0.3 through v0.0.7" (to be confirmed against the release that introduced user tiers when writing the entry).

### 6.6 Autonomous execution and verification

This section records D1 and D2. `requirements.md` and `tasks.md` must carry it in full. It reuses `0-0-8-revive-postdeploy-tests` PLAN Sections 6.6 and 6.7, decisions D2 and D3, its requirements 10, 11.6, and O2, and `0-0-8-prune-tests-and-ensure-automation` PLAN Section 6.10 and L1, with the owner's new rule on loading `.env` per command.

**Authority (D1).**

| Allowed without asking | Not allowed |
|------------------------|-------------|
| Commit on `dev`; merge `dev` into `test`; push `dev` and `test` to `origin` (CodeCommit, the pipeline source) | Merging into or pushing `beta` or `main`; pushing to the `github` remote; force push; rebase, amend, reset, or any rewrite of a pushed commit |
| Read-only AWS calls, each with `--profile "$PROFILE" --region "$REGION"`: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME` (skipped while empty), and the pipeline stack. Plus `lambda get-function-configuration` only if Q8 allows it | Any AWS call that creates, changes, starts, retries, stops, deletes, or deploys anything; SSM Parameter Store or Secrets Manager reads; DynamoDB reads of any table. A pipeline re-run needs a push |
| HTTPS requests to the test stage: GET and HEAD to `https://${CLOUDFRONT_DOMAIN}`, unkeyed MCP requests to `MCP_ENDPOINT`, one unauthenticated `GET` to the profile route (6.6 step 8) | Any request with `TEST_MCP_API_KEY` (Q7); voucher redemption; key regeneration; any request to beta or prod |

**Loading `.env` (D2).** No separate `export NAME=value` or `NAME=value` command, and no persistent shell variables between commands. Every command that needs a value loads `.env` itself, in the same command, with tracing off:

```bash
set -a; . ./.env; set +a; aws codepipeline get-pipeline-execution --pipeline-name "${PIPELINE_ARN##*:}" --pipeline-execution-id "<id>" --query 'pipelineExecution.status' --output text --profile "$PROFILE" --region "$REGION"
```

- Never `set -x`, `echo`, `cat`, `env`, `printenv`, or any command that prints a `.env` value.
- Derived names are built inside the same command (`"${PIPELINE_ARN##*:}"`, `"/aws/lambda/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"`).
- Helper scripts, if used, live under `mktemp -d` outside the repository, load `.env` themselves, contain no values, and are deleted at the end.
- Use `--query` so only statuses, IDs, SHAs, and counts print. HTTP bodies go to `mktemp` files outside the repository and are deleted; only status codes and the two rate-limit header numbers are recorded.
- URLs reach `curl` through `--config -` or `--config <(printf ...)` so endpoint values are not on the command line.
- Records (`VERIFICATION.md`, commit messages, test output, spec files) refer to values by variable name. Names built from values are written as expressions; account IDs as `<account-id>`.

**`TEST_MCP_API_KEY`.** Not used by agents (pending Q7). It must never appear on a command line, because argv is visible in `ps`. The keyed path is covered by the PostDeploy verifier's `S2.1` to `S2.3` checks, which run in CodeBuild with the key from SSM.

**Pre-commit scan (revive O2, Requirement 11.6).** Before each commit, one command loads `.env` and scans the added lines of `git diff --cached --no-renames` and the commit message for the values of `TEST_MCP_API_KEY`, `PIPELINE_ARN`, the account ID (fifth `:` field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`, as fixed strings. It prints only the variable name and file name of a match, skips empty values and reports them by name, and does not scan `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, or `PROFILE` alone. Any match blocks the commit until the value is replaced with an expression. Merge commits scan only their message.

**Commits.** Messages start with `0-0-8-rate-limit-record-shared-across-tiers:`. Stage explicit paths only; never `git add -A` or `git add .`; never `TODO.md`, `.env`, or another spec's files. Leave the uncommitted changes already in the working tree (other specs' `tasks.md` and `VERIFICATION.md`, `TODO.md`) untouched.

**Local gate before every push.** Check `ps aux | grep -E "jest|node.*test" | grep -v grep` first and leave other agents' processes alone. In each of `layers/tier-common`, `read-function`, `auth-function`, and `tests/repo-checks`: `npm ci --include=dev`, `timeout 300s npm run lint`, then the Jest binary directly with `timeout 300s` (never `npm test` from inside a test). Record suite and test counts as the baseline for the CodeBuild comparison.

**Pipeline loop.** One push is planned, expected green (pending Q9).

1. **Idle check.** `list-pipeline-executions --max-items 5` (with `--query` for ID, status, and revision). If the newest is `InProgress` or `Stopping`, poll every 60 s for up to 30 min, then stop and report.
2. **Ride-along check.** `git fetch origin`; `git diff --stat origin/test origin/dev` and `git log --oneline origin/test..dev` may list only this spec's files and commits, files under `.kiro/specs/`, and `CHANGELOG.md`. Another spec's changes under `application-infrastructure/` stop the run with a report.
3. **Git.** On `dev`: `git merge --ff-only origin/dev`, commit, `git push origin dev`; `git switch test`; `git merge --ff-only origin/test`; `git merge --no-edit dev`; `git push origin test`; `git switch dev`. On a conflict: `git merge --abort`, switch to `dev`, record, stop. If `origin` rejects a push (for example non-fast-forward), stop and report; do not pull and retry.
4. **Sandbox refusal.** If the sandbox refuses `git push`, stop with the commits ready, write the exact commands in `VERIFICATION.md` and the report, and resume at step 5 after the owner says the push is done (6.7).
5. **Find and follow the execution.** The execution whose `sourceRevisions[0].revisionId` equals the pushed `test` SHA. Poll `get-pipeline-execution` every 60 s for up to 30 min. On `Superseded`, follow the newer execution if it contains the SHA, otherwise record and stop.
6. **Build stage.** From `list-action-executions` take each CodeBuild ID (`output.executionResult.externalExecutionId`), read `batch-get-builds` phase statuses, and `filter-log-events` for the `Processing ...`, lint, `Test Suites:`, `Tests:`, and audit lines of `layers/tier-common`, `read-function`, and `auth-function`. Counts must equal the local baseline with `0 failed`.
7. **Deploy and PostDeploy.** `describe-stacks --stack-name "$APPLICATION_STACK_NAME" --query 'Stacks[0].StackStatus'` is `UPDATE_COMPLETE`. PostDeploy log shows `[04-consolidate-and-deploy] INFO: Deployment complete` and `[05-verify-deployment] INFO: Outcome: passed`, with `S2.1`, `S2.2`, and `S2.3` passed.
8. **Stage checks after green.**
   - One unkeyed `server/discover` POST to `MCP_ENDPOINT`: `200`, and `X-RateLimit-Remaining` is at most `X-RateLimit-Limit`. Record the two numbers.
   - One unauthenticated `GET` to the profile route (the path `mcp/auth/profile` under the stage's API base, taken from `template-openapi-spec.yml:184` and the profile page's `apiBaseUrl`): `401`. A `500` means the profile could not load the shared module.
   - `filter-log-events` on `/aws/lambda/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction` and `-AuthFunction` from the deploy time onward for `Runtime.ImportModuleError`, `Cannot find module`, and `Rate limiter:`: no matches.
   - If Q8 allows: `lambda get-function-configuration` on both functions with `--query` limited to the eight `MCP_*_RATE_*` keys; record the numbers.
9. **On failure.** Caused by this change: fix on `dev`, run the local gate again, push again. At most 3 corrective pushes, then stop and report the execution ID, the filtered log lines, and what was tried. A flake with no code fix may be re-run once with an empty commit carrying the spec prefix; it counts toward the cap. A failure not caused by this change (another spec's code, a verifier check this spec does not touch): record and stop.
10. **Record.** `VERIFICATION.md` in this spec directory: commit SHAs, execution IDs, durations, phase statuses, filtered log lines, local red-then-green evidence, and the stage checks. Commit it on `dev` and push `dev` only; a documentation-only commit needs no `test` run.

### 6.7 Tasks that still need a human

| Task | Why |
|------|-----|
| Push `dev` and `test` if the sandbox refuses `git push` | Happened in 0-0-8-pin-auth-page-cdn-script (its `VERIFICATION.md` deviation 6). The agent stops with the commits ready and the exact commands, then reads the results after the owner pushes |
| Any keyed MCP request, if the owner wants one | Kiro's command guard blocked the agent from sending `TEST_MCP_API_KEY` to a remote endpoint (pin-auth `VERIFICATION.md` deviation 5). Safe manual form: the header and URL in a curl config read from stdin, not on argv |
| Optional manual tier-change check on `test` | Needs an AWS write (admin `UpdateItem` on a test user, or a voucher) and a Cognito login. Steps: note `X-RateLimit-Limit` and `Remaining` as `paid`, change to `private`, confirm a fresh `6000`-based count and `Remaining <= Limit`, and check the profile page agrees; restore the user |
| Deployed-state check on beta and prod (the issue's `lambda get-function-configuration` reads) | Agents act on `test` only |
| Promotion to `beta` and `main`, its timing (Q6), and pushing `main` to GitHub | Outside the agents' authority |
| Any AWS write found to be needed during the run | None is planned; the agent stops and reports |
| `TODO.md` update for this item | The file holds the owner's uncommitted edits; the final report suggests the wording |

### Alternatives considered

- **Compare the stored `limit` with the current tier and rebase the record** (keep the shared key). Keeps one count across tiers but cannot handle tiers with different window lengths, and needs a conditional rewrite on every mismatch. Q1 B covers the "carry usage" intent if the owner wants it.
- **Compare the cache entry's tier** (issue fix 2) without changing the key. Fixes warm containers only; the DynamoDB record is still shared.
- **A new layer for the key function.** Not possible for the Read function (five-layer limit).
- **Deploy near 00:00 UTC to hide the reset.** Hides it only for daily windows and depends on promotion timing; left to the owner (Q6 B).
- **Dual-read migration (look up the old key once).** Removes the one-time reset at the cost of extra reads and code that must later be deleted. Not worth it for a bounded, one-time effect.

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| One tier-normalization step (own-property lookup, unknown tier resolves to `public`) shared by the limiter and the profile | Include | The key must name the tier whose limits apply; also stops the profile's `500` on an unknown stored tier | S | S |
| Rate-limits page: replace "rolling window" with fixed UTC-aligned windows, and say a tier change starts a fresh count | Include (confirm in Q10) | User-facing text is wrong today and this change alters what a tier change does | S | S |
| Replace the inline-copy "parity" test with a real cross-path test | Include | The current test cannot catch a divergence | S | S |
| `createInDynamo` is an unconditional `PutItem`: two first requests in the same window from different containers both write `limit - 1` (lost update) | Spin off (confirm in Q10) | Separate correctness issue in the same file; fix is `attribute_not_exists(pk)` with a decrement on failure | S | S |
| Consolidate the rate-limit configuration (two settings files, template environment, static `settings.json`) | Note | Already in `TODO.md` under Future; with a shared key function, mismatched windows would still split the profile from the API | M | M |
| The window boundary instant belongs to the earlier window (reset equals now, `Retry-After: 1`) | Note | Harmless; one millisecond per boundary | n/a | n/a |
| `decrementInDynamo` on an item deleted between the read and the update returns rate-limited | Note | Narrow race; returns one false `429` | n/a | n/a |
| A PostDeploy verifier check that `Remaining <= Limit` on its keyed responses | Note | Its single-tier key cannot exercise a tier change, so it would not catch this defect | n/a | n/a |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| The shared module is missing from the layer, so the Read function fails its cold start | The loader has no fallback by design; local tests load the real layer path through `TIER_COMMON_LAYER_PATH`; on `test`, the verifier, the unkeyed request, and the log scan for `Runtime.ImportModuleError` catch it before beta |
| The profile route fails to load the module while the rest of the Auth function works | One unauthenticated profile `GET` expecting `401` (6.6 step 8) |
| Read and Auth compute different keys | One shared function; cross-path property test; windows still come from two settings files (Note in Section 7) |
| One fresh window per client at deployment, and up to about twice the limit during the PROD linear shift | Bounded and one-time; stated in the CHANGELOG; the owner may time the PROD promotion (Q6) |
| A `.env` value leaks into a commit, record, or argv | D2 rules, the pre-commit scan, no keyed requests by agents, `--config` for curl |
| Another agent's spec rides along into `test`, or its push supersedes this run | Idle and ride-along checks; follow the execution that contains the SHA; stop on rejection |
| The sandbox refuses `git push` | Stop with commits ready and exact commands; human task in 6.7 |
| Unrelated pipeline failure | Record and stop; do not fix other specs' code |
| The three-push cap stops the agent early | The agent stops and reports; the owner can raise the cap |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Autonomous execution.** Agents execute this spec's tasks during the task execution phase with no approval from the owner per step: commits on `dev`, merging `dev` into `test`, pushing `dev` and `test` to `origin`, then monitoring the test deployment (CodePipeline, CodeBuild, CloudWatch Logs, and CloudFormation describe calls for the application, pipeline, and network stacks) and HTTP and MCP requests to the test stage. Agents fix failures on `dev` and repeat, polling every 60 s up to 30 min, with at most 3 corrective pushes, then stop and report. Nothing beyond `test`: no beta or main, no force push, no history rewrite, no AWS write, delete, start, retry, or deploy call. AWS access is read-only. The loop and the human-only tasks are in Sections 6.6 and 6.7, and `requirements.md` and `tasks.md` must carry them | Set by the owner |
| D2 | **`.env` and secrets.** The git-ignored `.env` at the repository root describes the test instance and is safe to access read-only for monitoring. Its variables: `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY`. Agents do not run separate `export NAME=value` commands; each command that needs values loads `.env` itself in the same command (`set -a; . ./.env; set +a; <command>`, tracing off, never `set -x`) and passes `--profile "$PROFILE" --region "$REGION"` to the AWS CLI. Values are never printed, echoed, logged, committed, or written into spec files, test output, or `VERIFICATION.md`; variables are referred to by name. `TEST_MCP_API_KEY` never appears on a command line, and is used only if the plan finds a need and a safe way (Q7) | Set by the owner. Matches revive D3 and O2 and prune L1, with the per-command load replacing the earlier one-time load |

## 10. Open questions and recommendations

### Q1. What should a tier change do to the count?

**Why it matters:** Decides the key design (Q2) and what the CHANGELOG promises users.

**Options:**
- **A. Independent count per tier.** The new tier starts its own window; returning to an earlier tier the same day returns to that tier's record. Matches the issue's expected behavior. A user can use, in one UTC day, up to the sum of the limits of the tiers held that day.
- **B. Carry the used count.** The new tier's remaining is its limit minus what was used in the old record. Needs the old record to be found, which breaks down when window lengths differ (`registered` hourly vs daily tiers), and keeps the record shared.
- **C. Other**: describe.

**Recommendation:** A. It is what the issue asks for, it works for every pair of window lengths, and the extra allowance needs a voucher, an admin, or a lapse.

**Answer:** _pending_

### Q2. Key format

**Why it matters:** Every key changes once whichever option is chosen; this decides what goes in.

**Options:**
- **A. Versioned, separated input with HMAC.** HMAC-SHA-256 keyed by the existing salt over `rl2|${tier}|${windowStartMinutes}|${identity}`; 64 hex characters as today. Unambiguous encoding, the standard keyed-hash primitive, and a version tag for any later change.
- **B. Minimal.** `sha256(${identity}${tier}${windowStartMinutes}${salt})`, as the issue proposes. Smallest diff; keeps the unseparated concatenation.
- **C. Window length and limit instead of tier.** A config change to a tier's limit also starts a fresh window; two tiers with equal settings would share again, and the profile then depends on both functions' limit values matching.
- **D. Other**: describe.

**Recommendation:** A. It costs the same as B because every key changes anyway, and it removes the reliance on field values not running into each other.

**Answer:** _pending_

### Q3. Do public keys change too?

**Why it matters:** Public keys use the client address and never share with authenticated keys today.

**Options:**
- **A. One format for all tiers.** Public clients also get one fresh hourly window (at most 50 extra requests per address) at deployment. One code path, and the "different tiers never share a key" property holds without exceptions.
- **B. Authenticated tiers only.** No public reset; two key forms to keep and test.
- **C. Other**: describe.

**Recommendation:** A. The public reset is small, and one format is simpler to test and document.

**Answer:** _pending_

### Q4. Where does the shared key code live?

**Why it matters:** The Read function is at the five-layer limit, and the two copies are kept equal only by a comment today.

**Options:**
- **A. A new module in the `tier-common` layer**, loaded by both functions through the existing loader. Removes both copies; parity by construction. Widens the layer's purpose from "tier expiry rule" to "tier rules", so its description changes.
- **B. Keep two copies** and add a real parity test in `tests/repo-checks` that loads both files. Two edits per future change.
- **C. Other**: describe.

**Recommendation:** A. It is the pattern 0-0-7-lapsed-tier-downgrade set for exactly this case (Read and profile must agree), and the template already notes that the next shared module goes into an existing layer.

**Answer:** _pending_

### Q5. Cap `Remaining` at `Limit`?

**Why it matters:** With Q1 A the invariant already holds except when an operator lowers a tier's limit mid-window.

**Options:**
- **A. Cap in the headers and the profile** (`min(remaining, limit)`). The issue's guarantee holds in every case; the shown number can understate the allowance for the rest of that window after a lowered limit.
- **B. Headers only.**
- **C. No cap.**
- **D. Other**: describe.

**Recommendation:** A. Two one-line guards keep the API and the profile consistent with each other and with the documented headers.

**Answer:** _pending_

### Q6. One-time reset at deployment

**Why it matters:** Every client gets one fresh window when the new key ships; in PROD the Read function's linear shift runs both formats for about 30 minutes.

**Options:**
- **A. Accept it at any time** and state it in the CHANGELOG.
- **B. Accept it, and the owner promotes to PROD near 00:00 UTC**, so the daily reset coincides with the natural one. A human timing step.
- **C. Migrate** (dual-read of the old key during the shift). More code, removed later.
- **D. Other**: describe.

**Recommendation:** A. The effect is bounded and one-time; B is available to the owner without any change to the plan.

**Answer:** _pending_

### Q7. Keyed requests and live tier-change proof on `test`

**Why it matters:** D2 allows `TEST_MCP_API_KEY` only if there is a need and a safe way; Kiro's command guard blocked a keyed request before.

**Options:**
- **A. No keyed request by agents.** Agents rely on the verifier's `S2.1` to `S2.3`, the unkeyed `server/discover` header check, the unauthenticated profile `401`, and the log scan. The manual tier-change check in 6.7 is optional for the owner.
- **B. Agents try one keyed `tools/list`** with the header and URL in a curl config on stdin; if the guard blocks it, fall back to A without retrying another way.
- **C. A, and the owner's manual tier-change check is required** before promotion to beta.
- **D. Other**: describe.

**Recommendation:** A. A keyed request on a single-tier key cannot show the defect, the verifier already covers the keyed path, and avoiding the key removes the guard problem and the leak risk.

**Answer:** _pending_

### Q8. Read the deployed rate-limit settings on `test`?

**Why it matters:** The issue asks to confirm the deployed windows (C16). `lambda get-function-configuration` is read-only but not in D1's list of services.

**Options:**
- **A. Allow it on `test` only**, for the Read and Auth functions, with `--query` limited to the eight `MCP_*_RATE_*` keys. Confirms C16 for `test`; beta and prod stay a human task.
- **B. Do not allow it.** The template is the source of truth under GitOps; C16 stays a human task for all stages.
- **C. Other**: describe.

**Recommendation:** A. It returns only rate numbers, and the profile and API agree only if these values match.

**Answer:** _pending_

### Q9. Push sequence on `test`

**Why it matters:** Precedent specs used a red push to prove a gate; this spec fixes behavior that the Build-stage tests check.

**Options:**
- **A. One push, expected green.** Red-then-green is shown locally (6.4) and recorded in `VERIFICATION.md`.
- **B. A red push first** with only the new tests, then the fix. Costs one pipeline run with a failed Build and no deploy, and leaves `test` red for other agents in between.
- **C. Other**: describe.

**Recommendation:** A. A red Build proves nothing the local run does not, and it blocks other specs' runs.

**Answer:** _pending_

### Q10. Confirm the spin-off and include items

**Why it matters:** Scope must not grow silently.

**Options:**
- **A. As listed in Section 7:** include tier normalization, the rate-limits page wording, and the real parity test; spin off the unconditional `PutItem` race as a separate issue (not created by this skill); the rest are notes.
- **B. Also fold the `PutItem` race fix into this spec** (same file, small).
- **C. Other**: describe.

**Recommendation:** A. The race is a separate defect with its own tests; keeping it out keeps this spec's verification focused.

**Answer:** _pending_
