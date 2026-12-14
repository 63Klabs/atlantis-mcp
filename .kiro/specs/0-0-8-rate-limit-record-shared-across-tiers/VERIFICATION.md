# Verification record: 0-0-8-rate-limit-record-shared-across-tiers

Values from the Stage files are named by variable or expression. Account IDs are `<account-id>`. Agent users are "agent user N". No part of `AGENT_TEST_EMAIL` appears here.

## Run

| Item | Value |
|------|-------|
| Run ID | `20261213t214604z` |
| Run start | 2026-12-13T21:46:04Z (epoch `1797198364`) |
| `dev` at start | `4db76a2` (`test`, `beta`, `main`, and `origin/*` at the same commit) |
| Uncommitted files left untouched | `TODO.md` (the Owner's edit; never staged) |
| Changelog version | `## v0.0.8 (unreleased)`, the only `(unreleased)` heading |
| Environment checked before the run | Both Stage files load one at a time and their AWS profiles return credentials; `gh` is logged in; the `github` remote is `63Klabs/atlantis-mcp`; `amazon-cognito-identity-js@6.3.22` resolves. No value was printed |
| Permission setup | [AGENT-DEPLOY.md](AGENT-DEPLOY.md): command shapes and the runbook function contract, with the allow and deny rules the Owner added before the run |

Baseline suites before any edit (all passing). The read-function count differs from design.md's (`3e93dfe`) because the `0-0-8-check-bucket-access-tag` commits since then added tests:

| Package | Suites | Tests |
|---------|--------|-------|
| `layers/tier-common` | 2 | 169 |
| `read-function` | 201 | 2,400 |
| `auth-function` | 45 | 559 |

## Red then green (Requirement 9.1, 9.2)

Run alone on today's code, before any non-test change: `Test Suites: 2 failed, 2 total`, `Tests: 3 failed, 3 total`.

| Test | File | Before the change (failing assertion) | After the change |
|------|------|---------------------------------------|------------------|
| a: two tiers in one window read two different keys | `read-function/tests/property/rate-limit-tier-key-property-tests.jest.mjs` | Failed at run 1, seed `1210363092`, counterexample tiers `private` and `paid`: `Expected: not "<the paid key>"` (the two `pk` values were equal) | Passes (100 runs) |
| b: fresh count for `private` after `paid` | `read-function/tests/unit/utils/rate-limit-tier-key-tests.jest.mjs` | `Expected: "5999"`, `Received: "2998"` (`X-RateLimit-Remaining`) | Passes |
| c: public limit 0 refuses the first request | same file | `Expected: false`, `Received: true` (`allowed`) | Passes |

After the change, the same two files: `Test Suites: 2 passed, 2 total`, `Tests: 33 passed, 33 total` (the files hold more tests than a, b, and c).

Full packages after the change (lint clean, no failure):

| Package | Suites | Tests |
|---------|--------|-------|
| `layers/tier-common` | 5 | 277 |
| `read-function` | 202 | 2,411 |
| `auth-function` | 46 | 559 |
| `src/static` | 15 | 312 |

## Tests deleted or moved (Requirement 9.4)

| Deleted test or block | Coverage now in |
|-----------------------|-----------------|
| `read-function/tests/unit/utils/rate-limiter.test.js`: the `hashClientIdentifier` describe (7 tests) | Layer `rate-window-tests` (key format, field changes) and `rate-window-property-tests` P3; the three vector tests |
| `read-function/tests/unit/utils/rate-limiter-property.test.js`: Property 2, hash determinism and cross-window uniqueness (3 properties) | Layer property P3 |
| `read-function/tests/unit/utils/window-calculator.test.js` (19 tests) | Layer `rate-window-tests` window table and `rate-window-property-tests` alignment and P1 |
| `read-function/tests/unit/utils/window-calculator-property.test.js` (4 tests) | Layer `rate-window-property-tests` alignment and P1 |
| `auth-function/tests/unit/window-calculator.test.js` (22 tests) | Layer unit and property tests, and the vector parity tests in both functions |
| `auth-function/tests/property/session-key-consistency.property.test.js` (3 tests) | Vector tests in the layer, `read-function`, and `auth-function`; P6 properties in both functions |

Updated with coverage kept: `rate-limiter.test.js` ("window transition" now computes its key with the layer), `rate-limiter-property.test.js` (Properties 4 and 7 use `TierCommon.computeWindowBoundaries` and `computeSessionKey`), `auth-function/tests/unit/profile-service.test.js` (real layer, fixed clock, key assertion), `profile-response-structure.property.test.js` and `profile-response.property.test.js` (remaining capped at the limit), and `effective-tier.property.test.js` (the `window-calculator` mock line removed). `rate-limiter-request-flow.test.js` and `tier-rate-limiting.property.test.js` needed no change and pass.

## Mutation spot checks

Each mutation was applied, the named files were run alone, and the file was reverted and compared byte for byte with its backup (`reverted ok`). The three packages were run again afterwards (all passing).

| # | Mutation | Failing tests | Reverted |
|---|----------|---------------|----------|
| M1 | `computeSessionKey`: tier dropped from the input | Layer 11, `read-function` 9, `auth-function` 8 (vectors in all three packages, and red test a) | Yes |
| M2 | `computeWindowBoundaries`: `Math.ceil` to `Math.floor` on the reset step | Layer 24 (window table and P1) | Yes |
| M3 | `checkRateLimit`: `hasPositiveLimit` fixed to `true` | `read-function` 12 (limit tests on the cache-hit, existing-record, and both fallback paths, and red test c) | Yes |
| M4 | `computeReportedCounts`: `Math.min` dropped | Layer 6, `read-function` 11, `auth-function` 5 (cap tests and P8) | Yes |
| M5 | `resolveTierLimits`: `limits[tier]` truthiness instead of `hasOwnProperty` | Layer 5 (`toString`, `constructor`, and P5) | Yes |
| M6 | `getProfile`: `effectiveTier` instead of `applied.tier` in the key | `auth-function` 1 (unknown-tier test) | Yes |

## Local baseline (Requirement 18)

Run before the first push to `test`, in each package after `npm ci --include=dev` (`--ignore-scripts` for repo-checks), with `npm run lint` (`eslint . --max-warnings 0`, no error or warning) and the whole Jest suite. The Build stage must print the same suite and test counts for these four packages.

| Package | Lint | Suites | Tests |
|---------|------|--------|-------|
| `application-infrastructure/src/lambda/layers/tier-common` | ok | 5 | 277 |
| `application-infrastructure/src/lambda/read-function` | ok | 202 | 2,411 |
| `application-infrastructure/src/lambda/auth-function` | ok | 46 | 559 |
| `application-infrastructure/tests/repo-checks` | ok | 2 | 33 |
| `application-infrastructure/src/static` (runs in PostDeploy, not part of the Build comparison) | n/a | 15 | 312 |

- `vectors identical` (the three `session-key-vectors.json` files) and `loaders identical` (the two `utils/tier-common.js` files).
- The two test files that read `DEPLOY_ENVIRONMENT` also pass with `DEPLOY_ENVIRONMENT=TEST` (`templates-brown-out-cache-data.test.js`, 3 tests; `cognito-env-var.property.test.js`, 6 tests). Jest sets `NODE_ENV=test` by itself.
- Jest process count before and after the gate: 0 and 0.
- A pre-existing intermittent failure in `naming-validation-property.test.js` is described under Deviations.

## Documentation check (Requirement 10.6)

- The design's `grep -rn "hashClientIdentifier\|window-calculator\|nextIntervalInMinutes\|rolling window" --include=*.md --include=*.html .` (excluding `node_modules` and `.kiro/specs/`) prints nothing.
- `DEPLOYMENT.md`, `docs/end-user/` (including `troubleshooting/README.md:88-104`), `README.md`, and the other `docs/developer/` and `docs/admin-ops/` pages were searched for descriptions of the key, a shared record, or rolling windows. None describes what this change alters. `docs/admin-ops/deployment/cloudformation-parameters.md:215` ("Resets at the end of each window") is still accurate.
- One page is loosely out of date and outside Requirement 23.1, so it is not edited: `docs/developer/gradual-deployment.md:82` calls `pk` "the hashed client identifier for a rate-limit window". It is still true (the key is a keyed hash that includes the identity) but omits the tier. Suggested wording for the Owner: "`pk` is an HMAC of the tier, the window start, and the client identifier."
- Edited Markdown: every code fence has a language, no heading level is skipped, and links are relative. The Sessions box in `ARCHITECTURE.md` keeps its right border (all lines 71 characters).

## Spin-off issue (Requirement 21)

- Submitted once with `gh issue create --repo 63Klabs/atlantis-mcp`, no labels and no assignee, as the logged-in `gh` user: https://github.com/63Klabs/atlantis-mcp/issues/27
- Title: "Rate limiter: first requests in a window can overwrite each other's count". Body: PLAN.md Section 6.9, unchanged.
- Before submission the title and body passed `rl_scan_files` as a Test command and as a Beta command (both printed `scan ok`).
- `gh` was logged in. The `github` remote is `https://github.com/63Klabs/atlantis-mcp.git` (the design names the same repository without `.git`).

## Test stage

### Push 1

| Item | Value |
|------|-------|
| Commits pushed | `3e6b648` (code, tests, template), `0aa4fef` (documentation), `7901033` (spec documents and Record) |
| Pushed SHA (the Verified SHA) | `7901033cfc6940186884e2b3a6ceffd2c88beb1f`, `origin/test` after `git fetch` |
| Push time | 2026-12-13T22:14:51Z. Before it, the `test` pipeline was idle (newest execution `Succeeded` at the old tip) and the ride-along checks printed `ride-along paths ok` and `ride-along commits ok` |
| Execution ID | `ecdc61ab-cd2d-4391-823d-9b564a052532`, `Succeeded` |
| Start and end | Source action 22:14:56Z; PostDeploy action ended 22:23:50Z; the poll saw `Succeeded` at 22:24:15Z. About 9 minutes |

| Stage | Action | Status | Duration |
|-------|--------|--------|----------|
| Source | `ApplicationSource` | Succeeded | 3 s |
| Build | `PackageExport` | Succeeded | 5 min 39 s |
| Deploy | `GenerateChangeSet` | Succeeded | 34 s |
| Deploy | `ExecuteChangeSet` | Succeeded | 1 min 36 s |
| PostDeploy | `PackageExport` | Succeeded | 1 min 3 s |

Build project phases: `SUBMITTED`, `QUEUED`, `PROVISIONING`, `DOWNLOAD_SOURCE`, `INSTALL`, `PRE_BUILD`, `BUILD`, `POST_BUILD`, `UPLOAD_ARTIFACTS`, `FINALIZING` all `SUCCEEDED`.

Filtered Build lines (redacted). Every count equals the Local baseline, lint printed no problem, and every audit found 0 vulnerabilities:

| Package | Suites | Tests |
|---------|--------|-------|
| repo-checks | 2 passed | 33 passed |
| `auth-function` | 46 passed | 559 passed |
| `read-function` | 202 passed | 2,411 passed |
| `layers/tier-common` | 5 passed | 277 passed |
| `cleanup-function` | 2 passed | 18 passed |
| `doc-indexer` | 36 passed | 561 passed |
| `s3-vectors-provisioner` | 2 passed | 36 passed |
| `layers/doc-ai-common` | 12 passed | 247 passed |
| `layers/search-common` | 3 passed | 40 passed |

Deploy and PostDeploy:

- `StackStatus` of `${APPLICATION_STACK_NAME}`: `UPDATE_COMPLETE`. Deploy action ended at 22:22:48Z (epoch milliseconds `1797200568106`, the start of the log scans).
- PostDeploy phases all `SUCCEEDED`. Filtered lines: `[04-consolidate-and-deploy] INFO: Deployment complete. 22 file(s) synced to s3://${S3_STATIC_HOST_BUCKET}/test/public/`; `PASS S2.1 the stored key is accepted in X-API-Key`; `PASS S2.2 the stored key is accepted as a Bearer token`; `PASS S2.3 the stored key gets a higher rate limit than the public tier (limit 6000 against 50 for the public tier)`; `[05-verify-deployment] INFO: Outcome: passed`.

### Stage checks

| Check | Result |
|-------|--------|
| Unkeyed `server/discover` to `${MCP_ENDPOINT}` | `status=200 limit=50 remaining=49` (public tier, `remaining <= limit`) |
| Unauthenticated `GET` of the profile route | `status=401`. See the note below: this is the origin guard's answer, not the route's |
| Log scan, Read function, from the deploy time | 0 matches for `Runtime.ImportModuleError`, `Cannot find module`, `Rate limiter:` |
| Log scan, Auth function, from the deploy time | 0 matches |
| Q8, Read function (`MCP_*_RATE_*`) | all eight `None`: the code defaults apply (public 50 per 60 minutes, registered 100 per 60, paid 3000 per 1440, private 6000 per 1440) |
| Q8, Auth function | public 50 per 60, registered 100 per 60, paid 3000 per 1440, private 6000 per 1440 (the template values; equal to the Read defaults) |

Note on the profile check: this stage has origin protection on (the Auth function reads the origin secret at start, and `CACHE_DATA_INGRESS_SECRET_NAME` is set). The API base on the served profile page is the raw `execute-api` host, which the ingress guard (`utils/ingress-guard.js`) refuses with `401` before authentication and before the route is chosen. So the `401` shows that the Auth function started (it loads `utils/tier-common`, and with it `rate-window.js`, at module scope, so a missing layer module would have been a `Runtime.ImportModuleError` and a `5xx`), but it does not exercise `services/profile.js`. The Read function's keyed path was exercised by PostDeploy S2.1 to S2.3 and by the unkeyed request above.

### Live check

Result of the first run: **blocked** at step 7 (key regeneration). Cleanup completed. Nothing about the per-tier counts was measured in this run. The Live check was repeated and **passed** after the Owner redeployed `test` with a custom domain: see "Live check, second run".

| Step | Result |
|------|--------|
| 0 to 2 | Time 22:25 UTC (before 23:45), `AGENT_TEST_EMAIL ok`, run record created (git-ignored path, `0600`) |
| 3 to 5 | agent user 1: signed up, `guard ok`, `confirmed`, `guard ok`, `verified` |
| 6 | `signin ok` (SRP) |
| 7 | `POST` of `mcp/auth/key/regenerate` with the ID token: `status=401`. This is Agent-credential request 1 of 5 |
| 8 to 11 | Not run. The tier loop and the profile read need the key from step 7, and a second regenerate call would be a sixth Agent-credential request (Requirement 12.7) |
| 12 | Cleanup: `guard ok`, `user gone`, `record gone`, run record removed. No Agent user and no Users record is left |

Why it was blocked. The `401` is not from the token: checked locally, the token has three parts, a key ID, the stack's issuer, `token_use` `id`, about an hour to expiry, and `email` and `sub` claims (booleans only were printed). The Auth function's log for the span shows one `[RESPONSE] 401 ... POST:mcp/auth/key/regenerate` and no reason, because the controller does not log a rejection. The service layer cannot return `401` (only `422` or `500`). The remaining cause is the ingress guard: origin protection is on for this stage, the API base on the served page is the raw `execute-api` host, and the guard refuses a request without the CloudFront-added secret header with `401` ("Requests must use the service endpoint."). With no custom domain, `apply-settings.js` does not rewrite that host to the CloudFront domain, so the page's own calls would hit the same refusal. That last part is inferred from the code and was not tested in a browser.

The plan's assumption that the profile page's API base is a usable route was wrong for this stage. This is not caused by this change. Per R11 a blocked Live check does not block `beta`.

Extra reads for the diagnosis (all read-only and within Requirement 12.3): the Auth function's log events for the span, filtered by pattern and redacted (IP addresses, tokens, and keys are replaced; lines with the Agent address are withheld), and one local decode of the stored token.

### Live check, second run (after the Owner redeployed `test` with a custom domain)

Result: **passed**. Run on 2026-12-13, 23:44 to 23:46 UTC (all before 00:00 UTC, so no daily window ended during it).

The Owner committed `8f3ec51` ("added test domain": `src/static/settings.json` and `TODO.md` only) and the `test` pipeline deployed it: execution `763c354c-e773-4b0e-9268-ea1f241dadfa`, `Succeeded`, stack `UPDATE_COMPLETE`. That commit is a descendant of the Verified SHA and changes no code under test. The served profile page now reports an API base on the custom domain (`api base kind: custom domain`) instead of the raw `execute-api` host.

| Step | Result |
|------|--------|
| Unauthenticated profile `GET` | `status=401` (no token). With the custom domain this request reaches the route; the answer is the route's missing-token `401` |
| 0 to 2 | Time `23:44` ok, `AGENT_TEST_EMAIL ok`, run record created (new Run ID) |
| 3 to 5 | agent user 1: signed up, `guard ok`, `confirmed`, `guard ok`, `verified` |
| 6 | `signin ok` (SRP) |
| 7 | `POST mcp/auth/key/regenerate`: `status=200`, `key ok`. Agent-credential request 1 of 5 |
| 8 | `guard ok`, `items=1` on `email-index` |
| 9 | Tier loop, each after `guard ok` and a conditional `UpdateItem`, then one keyed `server/discover`: `tier=paid status=200 limit=3000 remaining=2999`; `tier=private status=200 limit=6000 remaining=5999`; `tier=paid status=200 limit=3000 remaining=2998`. Requests 2 to 4 of 5. Every response has `Remaining <= Limit` |
| 10 | Profile with the ID token: `status=200 tier=paid limit=3000 remaining=2998`, the same numbers as the last MCP response. Request 5 of 5 |
| 11 | Log scans over the span: Read function 0 matches, Auth function 0 matches |
| 12 | Cleanup: `guard ok`, `user gone`, `record gone`, run record removed. No Agent user and no Users record is left |

What this shows, as the defect was described: after `paid`, a request as `private` starts a fresh count (`5999` of `6000`, not a continuation of the paid record, which had `Remaining` `2999`), and returning to `paid` continues the paid count (`2998`). The profile reads the key the API wrote (same `limit` and `remaining`). The first attempt's `401` was the stage's origin protection refusing the raw `execute-api` host, as diagnosed above.

## Beta stage

All checks passed. Every command was a Beta command; no keyed, ID-token, Cognito, or DynamoDB request was made and no Live check was run on `beta`.

| Step | Result |
|------|--------|
| B1 preconditions | `origin/test` equaled the Verified SHA `7901033cfc6940186884e2b3a6ceffd2c88beb1f`; `origin/beta` (`4db76a2`) was an ancestor of it; the diff against `origin/beta` passed the allowlist. The `test` Live check was blocked, which does not block `beta` (Requirement 20.1) |
| B2 idle check | Newest `beta` execution `Succeeded`; `idle` |
| B3 push | `git switch beta`, `git merge --ff-only origin/beta` (already up to date), `git merge --ff-only 7901033cfc6940186884e2b3a6ceffd2c88beb1f` (fast-forward from `4db76a2`), `git push origin beta`, `git switch dev`. Pushed at 2026-12-13T22:33:52Z |
| B4 execution | `819018b2-3b14-4603-923e-2515c1faf96f`, `Succeeded`, seen at 23:10:29Z (about 37 minutes after the push) |
| B5 Build | Counts equal the Local baseline and `test`: repo-checks 2 suites and 33 tests, `auth-function` 46 and 559, `read-function` 202 and 2,411, `layers/tier-common` 5 and 277 (and the packages this spec does not touch, unchanged from `test`). All build phases `SUCCEEDED` |
| B6 stack | `StackStatus` `UPDATE_COMPLETE`; 0 events with `ROLLBACK` since 22:33:00Z |
| B7 alarms | After the deploy and again after the stage checks: `ApiGatewayErrorsAlarm` `OK`, `ReadLambdaErrorsAlarm` `OK`, `ReadLambdaLatencyAlarm` `OK`. The Read function's `DeploymentPreference.Alarms` list added no other logical ID |
| B8 PostDeploy | All phases `SUCCEEDED`. `[04-consolidate-and-deploy] INFO: Deployment complete. 22 file(s) synced to s3://${S3_STATIC_HOST_BUCKET}/beta/public/`; `PASS S2.1`, `PASS S2.2`, `PASS S2.3` (limit 6000 against 50 for the public tier); `[05-verify-deployment] INFO: Outcome: passed` |
| B8 unkeyed MCP | `status=200 limit=50 remaining=49` (`remaining <= limit`) |
| B8 unauthenticated profile | `status=401` (the origin guard's answer, as on `test`; it shows the Auth function started and loaded the layer) |
| B8 log scans | Read function 0 matches, Auth function 0 matches, from the deploy time (epoch milliseconds `1797203265241`) |
| B8 Q8 | Read function: all eight `None` (code defaults). Auth function: public 50 per 60, registered 100 per 60, paid 3000 per 1440, private 6000 per 1440 |

Timing (UTC, from the action list): Source 22:34:00; Build 22:34:04 to 22:38:41 (4 min 37 s); Deploy `GenerateChangeSet` 22:38:41 to 22:39:16 (35 s); `ExecuteChangeSet` 22:39:16 to 23:07:45 (28 min 29 s, the Read function's gradual shift); PostDeploy 23:07:46 to 23:09:49 (2 min 4 s).

The old and new Read code ran together for about 28 minutes of the shift, so a client's requests could count against either key during it (the planned one-time reset, Q6). No alarm moved.


## Final state

- `beta`: at the Verified SHA `7901033cfc6940186884e2b3a6ceffd2c88beb1f`, deployed, and checked as recorded above. `test`: first deployed and checked at the Verified SHA, then redeployed by the Owner at `8f3ec51` (custom domain, a descendant of the Verified SHA that changes no code under test), where the Live check was repeated and passed.
- `dev`: the Verified SHA plus documentation-only commits (this Record and the `CHANGELOG.md` entry). They were not merged into `test` or `beta`; they ride along with the next promotion.
- `main` and the `github` remote: untouched (`main` is at `4db76a2`). Promotion is an Owner task.
- Changelog: one entry under `### Fixed` in `## v0.0.8 (unreleased)`, added after repeating the version lookup (one `(unreleased)` heading). The spec link points to this directory; no issue link was added, and the spin-off issue is not linked.
- Agent users: none left. The Run record and the runbook directory were deleted.

## Deviations

1. **Command shapes.** The runbook functions of design.md R0 to R10 are wrapped in the function contract of [AGENT-DEPLOY.md](AGENT-DEPLOY.md), because Kiro approves a command only when every part matches an allow rule. Behavior, authority, and secret handling are unchanged.
2. **A pre-existing intermittent failure, not caused by this change.** `read-function/tests/unit/utils/naming-validation-property.test.js` ("Property 15: S3 bucket round-trip with hyphenated components", Pattern 3) failed once in the first full `read-function` run and once in 40 reruns of that file alone (seed `-1585084864`, counterexample `["a-a","a","b","an"]`, `Expected: "pattern3"`, `Received: null`). It passed in six more reruns and in the next full run. It imports only `utils/naming-rules` and `utils/schema-validator`, which this change does not touch, and the file was last changed in `25f490a`. It could fail a Build stage at random; the plan allows one empty-commit re-run for a flake (task 13.6). Not fixed here (Requirement 23).
3. **Wording.** `rate-window.js` and the property test describe the old window helper without naming it, so the checkpoint `grep` for `nextIntervalInMinutes` prints nothing.
4. **The first Live check was blocked on `test`** (Requirement 14, R11) by the stage's origin protection, not by this change. After the Owner redeployed `test` with a custom domain it was run again and passed ("Live check, second run"). `beta` was promoted between the two runs, as Requirement 20.1 allows.
5. **A PostDeploy log line was printed once in the session output.** The first read of the PostDeploy log printed the `VERIFY_REPORT` JSON line, which holds the stage names as separate fields that the redaction cannot join (Requirement 13.4 and 13.10 intend no Stage value to be printed). The line was not written to any file, commit, or this Record. The filter now skips `VERIFY_REPORT` lines. The redaction also now replaces any JWT, any API key, and any IPv4 address, whether or not its value is in the environment.
6. **The first unauthenticated profile check on `test` did not reach the route** (see the note under "Stage checks"). After the redeploy with a custom domain the page's API base is no longer the raw `execute-api` host and the check was repeated: `status=401`.

## Owner tasks

- [x] Push `dev`, `test`, or `beta` with the commands in this Record, if the sandbox refused `git push`; then let an agent resume at task 13.3 or 17.2. Reason: the agent is not allowed to push in that case.
- [x] Any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, if wanted. Reason: the agent never uses those keys (Requirement 12.7). Safe manual form: put the header and URL in a curl config read from stdin (`curl --config -`).
- [x] The Live check on `test`. Done by the agent on the redeployed stage (see "Live check, second run"); no Owner action is left.
- [x] Open the profile page in a browser on `test` and confirm it loads a profile and regenerates a key (outside this spec). Reason: the API base on the served page is now on the custom domain and the same calls pass from the command line, but the agent did not open the page in a browser. Before the custom domain, the raw `execute-api` host in the page was refused by the ingress guard with `401`; a stage without a custom domain and with origin protection on would still have that problem (`apply-settings.js` is outside this spec).
- [x] Remove any Agent user or Users record the agent could not remove, by index `n` (find it by the plus address in the Owner's mailbox). Reason: cleanup stops when the Guard fails.
- [x] Check the deployed rate-limit settings on prod (`lambda get-function-configuration` for the eight `MCP_*_RATE_*` keys on both functions). Reason: the agent makes no call against prod.
- [x] Promote to `main` and push `main` to GitHub. Reason: Requirement 12.2 forbids the agent from pushing `main` or the `github` remote.
- [x] Decide what to do after a `beta` failure or rollback, if one happened. Reason: the agent makes no corrective push to `beta`.
- [x] Any AWS write found to be needed beyond Requirements 12.4 and 12.5 (none is planned).
- [x] Submit the spin-off issue, if `gh` could not. Reason: the agent does not retry another way.
- [x] Update `TODO.md:13` for this item. Reason: the file holds the Owner's uncommitted edits. Suggested wording: `- [x] Rate-limit record shared across tiers (0-0-8-rate-limit-record-shared-across-tiers): fixed in v0.0.8; the PutItem race is tracked in https://github.com/63Klabs/atlantis-mcp/issues/27`.
- [x] Optional: reword `docs/developer/gradual-deployment.md:82` as noted under "Documentation check". Reason: the page is outside this spec's file list.
