# Requirements Document

## Introduction

**Each tier counts its own requests: a tier change starts a fresh count, `X-RateLimit-Remaining` never exceeds `X-RateLimit-Limit`, and a tier whose limit is 0 refuses every request.** Today the Read function counts an authenticated user's requests in one Sessions table record per window, keyed by `sha256(identity + windowStartMinutes + salt)`. The tier is not in the key, so `paid` and `private` (both 1,440-minute windows) always share one record, and `registered` (60 minutes) shares it with them in the first hour of the UTC day. After a tier change the user keeps decrementing the old tier's count until the window ends, and the profile page shows the same inherited count. A configured limit of 0 also lets the first request of each window through with `remaining: -1`.

This feature moves the window and key computation into one module in the existing `tier-common` Lambda layer, used by both the Read function's rate limiter and the Auth function's profile service. The key becomes an HMAC-SHA-256, keyed by the existing salt, over a versioned input that includes the tier. The headers and the profile cap `remaining` at `limit`, and a limit that is not a positive number refuses every request, including the first request of a window, and is reported as `0`. Agents implement the change, verify it on `test` (including a live tier-change check with a Cognito test user they create and delete), then promote the verified commit to `beta` and verify it there. A spin-off GitHub issue for the unconditional `PutItem` race is submitted during execution.

See [ISSUE.md](ISSUE.md) for the problem report (background only) and [PLAN.md](PLAN.md) for the evidence, the review, and the locked decisions D1 to D5 and Q1 to Q14 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ. PLAN.md Section 6.7 says `requirements.md` and `tasks.md` must carry it in full; Requirements 12 to 20 do that.

Code references below were re-checked against `dev` at `3e93dfe` on 2026-12-12. Where a line number differs from PLAN.md, the requirement uses the current line and the difference is listed under "Differences from PLAN.md".

### Guiding constraints

1. **One implementation.** The window computation, tier resolution, and key computation exist once, in the `tier-common` layer. The Read function cannot take a sixth layer (`template.yml:853-874`), so no new layer is added (Q4).
2. **Fail closed, as today.** No identity or no salt still refuses before any read or write. A limit that is not a positive number now refuses too (D4). The identity, salt, and key are never logged.
3. **No infrastructure change.** No new AWS resource, parameter, or IAM permission. The only `template.yml` edit is the `TierCommonLayer` description and its comment. No data migration (Q6).
4. **Tests first, then code.** New tests that show the defect are run and recorded failing on the current code before the code changes (PLAN.md Section 6.5, Q9).
5. **Autonomous on `test` and `beta` only** (D1). `main` and prod are off limits. Every stage command clears inherited stage variables and loads exactly one stage file (D2, D5). Stage API keys are never used by agents (Q7).
6. **Agent test users are isolated** (D3, Q12 to Q14). On `test` only, agents create, use, and delete their own Cognito users and their Users records, behind an ownership guard, and never touch any other user.
7. **Existing conventions.** Workspace test rules (new tests are Jest `*.jest.mjs`; the Jest binary is called directly; no test runs `npm test`; property tests use at least 100 runs and spawn no process), the TestHarness pattern for private functions, `// >!` security comments, JSDoc on every export, the Markdown documentation standard, the application changelog convention, and 2-space indentation with `eslint . --max-warnings 0`.

### Decisions carried forward from PLAN.md

| # | Decision (PLAN.md Section 9) | Requirements |
|---|------------------------------|--------------|
| D1 | Autonomous execution: commit and push `dev`; fast-forward and push `test` after the local gate; fast-forward and push `beta` from the verified `test` commit only after `test` passed; read-only AWS on both stages; no `main`, no prod, no force push, no history rewrite; 60 s polling; at most 3 corrective pushes; beta gate stated | 12, 19, 20, 22 |
| D2 | Stage values in `.env-test` and `.env-beta`, loaded in the same command as the call that needs them, tracing off, never printed or recorded; never both files in one command; the pre-commit scan covers both files as two commands | 13, 17 |
| D3 | Cognito test users on `test` only: agents create users and modify or delete only users they created; no Cognito write on `beta`; passwords and tokens never on argv or in records; delete agent users at the end of the run | 12, 14, 15 |
| D4 | A limit of 0 refuses the first request of a window: `allowed: limitPerWindow > 0`, on the DynamoDB create path and the DynamoDB-unavailable fallback | 7, 9 |
| D5 | Every stage command starts with `CLEAR` (unset all fourteen stage variable names), then loads at most one file; git, local gate, `npm`, and `gh` commands run `CLEAR` and load no file | 13, and every criterion that states a command |
| Q1 | A. Each tier's count is independent; returning to an earlier tier in the same window returns to that tier's record | 2, 16 |
| Q2 | A. HMAC-SHA-256 keyed by the salt over `rl2\|${tier}\|${windowStartMinutes}\|${identity}`, 64 hex characters | 2 |
| Q3 | A. One key format for every tier, including `public` | 2, 8 |
| Q4 | A. A new module in the `tier-common` layer, loaded by both functions; the layer description widens to "tier rules" | 1, 4, 5, 8 |
| Q5 | A. `min(remaining, limit)` in the headers and the profile | 6 |
| Q6 | A. Accept the one-time fresh window at deployment, at any time; state it in the CHANGELOG | 8, 11 |
| Q7 | A. Agents send no request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY` | 12, 13 |
| Q8 | A. Read the deployed `MCP_*_RATE_*` settings of the Read and Auth functions on `test` and `beta` | 12, 19, 20 |
| Q9 | A. One push to `test`, expected green; red-then-green shown locally and recorded | 9, 18, 19 |
| Q10 | A. Include tier normalization, the rate-limits page wording, and a real parity test; spin off the `PutItem` race as a GitHub issue that the executing agent submits; the rest are notes | 3, 9, 10, 21 |
| Q11 | A. `gh issue create --repo 63Klabs/atlantis-mcp`, at execution time | 21 |
| Q12 | A. Users table `Query`, `UpdateItem`, and `DeleteItem` for agent users on `test` only, each after the guard and with the condition `email = :e AND cognitoSub = :s` | 12, 14, 15, 16 |
| Q13 | A. At most five agent-credential requests per live check on `test`, through a `0600` curl config file | 12, 16 |
| Q14 | A. Agent user addresses are plus addresses built from `AGENT_TEST_EMAIL` in `.env-test`; the address is personal data and never leaves the shell; confirmation with `admin-confirm-sign-up` | 13, 14, 17 |

R1 to R4 are the owner's answers (2026-12-12) to the open points raised while writing these requirements.

| # | Decision | Requirements |
|---|----------|--------------|
| R1 | **Owner's answer: A.** Key parity between the Read and Auth paths is shown with known-answer vectors: the layer's tests fix a table of inputs and their expected keys, and each function's tests drive its real code (`checkRateLimit`, `getProfile`) with those inputs and assert the `pk` it uses. Each function also has a property that its `pk` equals the layer's `computeSessionKey` for generated inputs. No test loads another package's code | 9 |
| R2 | **Owner's answer: B.** When the Limit is not a Positive limit, `X-RateLimit-Limit` and the profile's `rateLimits.limit` report `0` | 6, 9, 11 |
| R3 | **Owner's answer: B.** When the Limit is not a Positive limit, every request is refused on every path (create, existing record, cache hit, and the DynamoDB-unavailable fallback with or without a cached entry), with no decrement | 7, 9, 11 |
| R4 | **Owner's answer: B.** For an unknown stored tier, the profile's `tier` field keeps the effective tier, as today, while `rateLimits` uses the public tier's limits | 3 |

### Differences from PLAN.md

Found while re-checking the code at `3e93dfe`. The requirements follow the code.

- **Line drift in `rate-limiter.js`.** PLAN.md's line numbers are close but not exact in places. Current lines: `fetchFromDynamo` `:270-276`; `decrementInDynamo` `:295-312`; `createInDynamo` `:330-341`; the cache check `:462`; the cache entries' `tier` `:474` and `:520`; `ttlSec` `:456`; the cache-miss path `:485-523`; the DynamoDB-unavailable fallback `:509-512`; the headers `:526-530`. `nextIntervalInMinutes` is `:64-77`. `auth-resolver.js`'s degraded return is `:401-407`. `TODO.md`'s consolidation item is at `:31` (the file holds the owner's uncommitted edits).
- **One more test file depends on `window-calculator.js`.** `auth-function/tests/property/effective-tier.property.test.js:24` calls `jest.mock('../../utils/window-calculator', () => ({}))`. PLAN.md Section 4.2 does not list it. When `window-calculator.js` is removed, this mock fails with "Cannot find module", so the file changes too (Requirement 9.4).
- **A cross-package parity test cannot run in the Build stage.** PLAN.md asks for a property "that the Read and Auth paths give the same key". In `buildspec.yml:92-137` the Function loop installs, tests, and then deletes `node_modules` one function at a time, and `auth-function` runs before `read-function`. A test in one function that requires the other function's code cannot resolve that function's dependencies in CodeBuild, although it would pass locally. Requirement 9.6 states the property in a form each package can test on its own (R1 A: known-answer vectors).
- **Header for a non-numeric limit.** PLAN.md Section 6.2 says `Remaining` is `min(remaining, limit)`, never below 0. For a limit of `NaN`, `Math.min` gives `NaN`, and `Math.max(0, NaN)` is still `NaN`. Requirement 6.3 adds that a result that is not a finite number is reported as `0`. Under R2 B, `X-RateLimit-Limit` also reports `0` for such a limit (Requirement 6.5).
- **A limit lowered to 0 mid-window.** PLAN.md Section 6.3 changes only the create path and the fallback, so a record created before the change would keep allowing requests while PLAN.md Section 1 says such a tier "refuses every request". Under R3 B, every path refuses (Requirement 7.7).
- **Release ranges.** PLAN.md Section 6.6 says "Affects v0.0.3 through v0.0.7, to be confirmed". Confirmed from history: the tier-free key existed from v0.0.1 (`add75d4`, 2026-03-18), but tiers and the profile key arrived with authentication (`8e5ae3a`, 2026-04-28; `4bd98ba`, 2026-04-29), first released in v0.0.3 (2026-05-03). The shared-record defect therefore affects v0.0.3 through v0.0.7. The zero-limit defect is older: `createInDynamo` and the `MCP_PUBLIC_RATE_LIMIT` setting were both in v0.0.1 (`d3d3d31`), so it affects v0.0.1 through v0.0.7 (Requirement 11.4).
- **No GitHub issue number.** ISSUE.md has no GitHub issue link, so the CHANGELOG entry carries the spec link only (Requirement 11.5).
- **More documentation names the old files.** Besides the documents in PLAN.md Section 4.2, `ARCHITECTURE.md:250` lists `window-calculator.js` in the Auth function's file tree, and `ARCHITECTURE.md:343-375` describes the `tier-common` layer as holding only `effective-tier.js`, with an export table and a dependency diagram. Both change (Requirement 10.2).

Everything else PLAN.md cites matched: `hashClientIdentifier` (`:247-253`, called at `:450`), `checkRateLimit` (`:408-560`), `window-calculator.js:121-127`, `profile.js:108-128`, both `utils/tier-common.js` loaders (identical), `read-function/config/settings.js:678-731`, `auth-function/config/settings.js:106-142`, `read-function/index.js:144-171`, `post-confirmation.js:203-279`, `key-regenerate.js:44-105`, and the `template.yml` lines (`:205-217`, `:599`, `:795-803`, `:831-842`, `:853-874`, `:986-1008`, `:1045-1077`, `:1089-1092`, `:1107-1123`, `:1154-1166`, `:1201-1215`, `:1300-1304`, `:2040-2046`, `:2293-2378`), and `template-openapi-spec.yml:184`.

### Additions beyond PLAN.md

Refinements made while writing these requirements, within the locked decisions. Each can be struck.

- **Red tests target public behavior.** The red tests of PLAN.md Section 6.5 call `checkRateLimit` and `getProfile` and read the key from the mocked DynamoDB call, so they run against the current code and fail for the defect, not for a missing function (Requirement 9.1).
- **Windows do not move.** The shared window function returns the same window start and reset as today's `nextIntervalInMinutes` for every instant, including the boundary instant, so the fix changes keys but not windows (Requirement 1.3).
- **The key function rejects missing inputs.** `computeSessionKey` throws when `salt`, `identity`, or `tier` is empty or not a string, or `windowStartMinutes` is not an integer, with a message that names the input and holds no value (Requirement 2.5). Callers already fail closed before calling it.
- **Existing loader exports stay.** Each `utils/tier-common.js` keeps exporting every name of `effective-tier.js` unchanged, because the Read and Auth modules that use the tier rule and at least six test files require the loader today (Requirement 1.6).
- **Users table conditions use the stored address form.** The `:e` value in Users table calls is the `email` attribute that `admin-get-user` returned in the same command, after the guard showed it equals the rebuilt address ignoring case. This avoids a mismatch if Cognito stores the address in a different case from `AGENT_TEST_EMAIL` (Requirements 14.6 and 15.2).
- **Beta alarm set includes the rollback alarm in force.** B7 reads `ReadLambdaErrorsAlarm`, `ApiGatewayErrorsAlarm`, and `ReadLambdaLatencyAlarm`, and also every alarm listed in the Read function's `DeploymentPreference.Alarms` at the verified SHA. The spec `0-0-8-version-scoped-rollback-alarms` plans to make a new alarm the only rollback alarm; if it lands first, B7 still checks the alarm that can roll `beta` back (Requirement 20.7).
- **Expected live-check numbers come from the deployed settings.** The expected `Limit` values are the Read function's `MCP_*_RATE_LIMIT` values read under Q8, or, where none is set (today), the defaults in `read-function/config/settings.js` at the verified SHA (Requirement 16.5).

## Glossary

- **System**: this feature as a whole: the shared module, the Read and Auth function changes, the tests, the template description, the documentation, the changelog entry, the verification on `test` and `beta`, and the spin-off issue.
- **Implementing agent**: the agent that executes `tasks.md` unattended. **Owner**: the repository owner.
- **Shared module**: the new module in `application-infrastructure/src/lambda/layers/tier-common/nodejs/` (file name to be settled in design.md; PLAN.md uses `rate-window.js`).
- **Session key**: the Sessions table partition key `pk` for one identity, tier, and window.
- **Applied tier**: the tier whose limits are applied to a request or a profile: the effective tier when it is an own property of the rate-limit configuration, otherwise `public` (Requirement 3).
- **Limit**: `limitPerWindow` of the Applied tier. **Positive limit**: a Limit for which `limitPerWindow > 0` is true. `0`, negative numbers, and `NaN` are not Positive limits.
- **Stage files**: `.env-test` and `.env-beta` at the repository root, both git-ignored. **Stage variables**: `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY` (`.env-test`), `BETA_MCP_API_KEY` (`.env-beta`), and `AGENT_TEST_EMAIL` (`.env-test` only). Referred to by name only.
- **`CLEAR`**: the command prefix `unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL;` (D5).
- **Test command**, **Beta command**, **No-stage command**: a command that starts with `CLEAR` and then runs `set -a; . ./.env-test; set +a`, or `set -a; . ./.env-beta; set +a`, or loads no file.
- **Pipelines**: the `test` and `beta` CodePipelines named by the last segment of `PIPELINE_ARN` in each Stage file (`"${PIPELINE_ARN##*:}"`).
- **Execution for a push**: the pipeline execution whose `sourceRevisions[0].revisionId` equals the pushed SHA.
- **Verified SHA**: the `test` commit whose pipeline execution succeeded and whose stage checks (Requirement 19.8) passed in this run.
- **Spec prefix**: `0-0-8-rate-limit-record-shared-across-tiers:`, the start of every commit message in this spec.
- **Spec files**: the files Requirement 23.1 allows this spec to change.
- **Local baseline**: per-package suite and test counts (passed, failed, skipped, total) and lint results from the local gate (Requirement 18).
- **Corrective push**: any push to `test` after the first push of this spec.
- **Agent user**: a Cognito user that the Implementing agent created in this run on the `test` user pool. Named in records as "agent user N".
- **Run ID**: the run's UTC start time in lowercase, for example `20261212t101500z`. **Run start time**: the same instant.
- **Agent address**: `<local>+atlantis-mcp-agent-<run-id>-<n>@<domain>`, where `<local>` is `${AGENT_TEST_EMAIL%@*}`, `<domain>` is `${AGENT_TEST_EMAIL#*@}`, and `<n>` is 1 to 9.
- **Run record**: `.agent-run/0-0-8-rate-limit-record-shared-across-tiers/cognito-users.json` at the repository root (Requirement 14.3).
- **Guard**: the ownership check before every Cognito admin call and every Users table call (Requirement 14.5).
- **Live check**: the tier-change check on `test` with an Agent user (Requirement 16).
- **Secret file**: a file with mode `0600` under a directory made by `mktemp -d` outside the repository, deleted when the step that made it ends, including on failure.
- **Record**: `VERIFICATION.md` in this spec directory.

## Requirements

### Requirement 1: Shared rate-window module in the `tier-common` layer

**User Story:** As a maintainer, I want the window, tier-limit, and key computations to exist once and be used by both functions, so that the API and the profile page cannot compute different keys (Q4).

#### Acceptance Criteria

1. THE System SHALL add one Shared module to `layers/tier-common/nodejs/` that exports pure functions `computeWindowBoundaries(windowInMinutes, nowMs)`, `resolveTierLimits(limits, tier)`, and `computeSessionKey({ tier, identity, windowStartMinutes, salt })`. The file name is to be settled in design.md.
2. THE Shared module SHALL use no AWS SDK, perform no I/O, log nothing, depend only on Node built-ins (`crypto`), and read the clock only through its `nowMs` argument, as `effective-tier.js` does.
3. FOR every `nowMs` and every window length in minutes, `computeWindowBoundaries` SHALL return `{ windowStartMinutes, resetTimeMinutes }` equal to what today's `nextIntervalInMinutes(windowInMinutes)` (`rate-limiter.js:64-77`) and `resetTimeMinutes - windowInMinutes` give when `Date.now()` returns `nowMs`. This includes the boundary instant `hh:00:00.000`, which belongs to the earlier window.
4. EVERY export SHALL have JSDoc with `@param`, `@returns`, and `@example`, and each security control SHALL carry a `// >!` comment.
5. BOTH `read-function/utils/tier-common.js` and `auth-function/utils/tier-common.js` SHALL load the Shared module from the same base path as `effective-tier` (`process.env.TIER_COMMON_LAYER_PATH || '/opt/nodejs'`) and SHALL stay identical to each other. THE loader SHALL have no local fallback copy, so a function deployed without the module fails its cold start (0-0-7-lapsed-tier-downgrade Requirement 6.6).
6. EACH loader SHALL keep exporting every name `effective-tier.js` exports today (`TIER_RANK`, `EXPIRY_STATE`, `parseTierExpiry`, `computeEffectiveTier`, `fallbackFromRecord`, `resolveRecordTier`, `tierRank`, `malformedExpiryLogFields`) with unchanged behavior. How the Shared module's functions are exposed is to be settled in design.md.
7. THE `tier-common` package SHALL keep `"main": "nodejs/effective-tier.js"`, and its `description` SHALL say the layer holds the shared tier rules: the tier end-date rule and the rate-limit window and key rule.

### Requirement 2: Session key format

**User Story:** As the owner, I want the Sessions key to include the tier in a versioned, separated input, so that two tiers never share a count and the format can change safely later (Q1, Q2, Q3).

#### Acceptance Criteria

1. `computeSessionKey` SHALL return the lowercase hex HMAC-SHA-256, keyed by `salt`, of the UTF-8 string `rl2|${tier}|${windowStartMinutes}|${identity}`: 64 hex characters.
2. THE key SHALL use this format for every tier, including `public` (Q3).
3. FOR the same `identity`, `windowStartMinutes`, and `salt`, two different tiers SHALL give two different keys.
4. FOR the same inputs, the key SHALL be the same on every call, and for two different window starts it SHALL differ.
5. IF `salt`, `identity`, or `tier` is not a non-empty string, or `windowStartMinutes` is not an integer, THEN `computeSessionKey` SHALL throw an error whose message names the input and contains no input value.
6. THE `tier` passed to `computeSessionKey` SHALL be the Applied tier (Requirement 3), never a name that `resolveTierLimits` replaced.
7. No code in this spec SHALL log the identity, the salt, or the key, and no error message SHALL include them.
8. THE salt SHALL stay the existing `Mcp_SessionHashSalt` SSM parameter. THE System SHALL add no new secret.

### Requirement 3: One tier-resolution step

**User Story:** As a maintainer, I want the tier that goes into the key to be the tier whose limits are applied, so that an unknown stored tier cannot get public limits under its own name or make the profile fail (Q10, PLAN.md Section 7).

#### Acceptance Criteria

1. `resolveTierLimits(limits, tier)` SHALL return `{ tier, limitPerWindow, windowInMinutes }`, where `tier` is the Applied tier.
2. WHEN `tier` is an own property of `limits` (`Object.prototype.hasOwnProperty.call(limits, tier)`), THE Applied tier SHALL be `tier`. OTHERWISE, including for a missing, empty, or non-string tier and for names such as `__proto__`, `constructor`, and `toString`, THE Applied tier SHALL be `public`.
3. THE Read function's `checkRateLimit` and the Auth function's `getProfile` SHALL both use `resolveTierLimits` and SHALL use the returned Applied tier for the key, the limits, the window, the in-memory cache entry, and the `Rate limit exceeded` log field.
4. WHEN the effective tier of a user record is not an own property of the rate-limit configuration, `GET mcp/auth/profile` SHALL return `200` with the public tier's `limit`, `remaining`, `windowResetAt`, and `windowMinutes`, not `500` (today `profile.js:108-114`). THE response's `tier` field SHALL stay the effective tier, as today, so an admin can see the stored value (R4 B).

### Requirement 4: Read function rate limiter uses the Shared module

**User Story:** As a user whose tier changes, I want my next request to count against my new tier's own record, so that I get the new tier's limit at once (Q1).

#### Acceptance Criteria

1. `checkRateLimit` (`rate-limiter.js:408`) SHALL compute the window with `computeWindowBoundaries(windowInMinutes, Date.now())` and `pk` with `computeSessionKey` from the Shared module.
2. THE private copies `convertFromMinutesToMilli`, `convertFromMilliToMinutes`, `nextIntervalInMinutes`, and `hashClientIdentifier` SHALL be removed from `rate-limiter.js` or reduced to re-exports of the Shared module. `TestHarness.getInternals()` MAY keep exposing these names for tests; the tests that call the old three-argument hash are updated (Requirement 9.4).
3. WHEN a user who has a record for tier A in the current window makes a request as tier B, THE request SHALL read and write the record for tier B, and the response headers SHALL show tier B's Limit.
4. WHEN the same user returns to tier A in the same window of tier A, THE request SHALL continue tier A's record (Q1).
5. THE in-memory cache SHALL separate tiers through the key alone. THE System SHALL NOT add a tier comparison to the cache check (`rate-limiter.js:462`). A unit test SHALL show that a warm container serving tier A and then tier B for the same identity uses two cache entries.
6. THE fail-closed behavior SHALL be unchanged: a request with no identity (`rate-limiter.js:430-433`) or no salt (`:444-447`) gets the `429` refusal and reads and writes nothing, before any call to `computeSessionKey`. Their log lines SHALL stay free of the identity.
7. THE Sessions record SHALL keep its attributes (`pk`, `remaining`, `limit`, `ttl`), and `ttl` SHALL stay the window end plus 300 seconds.
8. THE System SHALL NOT change the unconditional `PutItem` in `createInDynamo` other than as Requirement 7 states; the race is spun off (Requirement 21).

### Requirement 5: Auth function profile uses the Shared module

**User Story:** As a user, I want the profile page to show the count of my current tier, so that it matches what the API enforces.

#### Acceptance Criteria

1. `getProfile` (`auth-function/services/profile.js:81`) SHALL use `resolveTierLimits`, `computeWindowBoundaries(windowInMinutes, Date.now())`, and `computeSessionKey` from the Shared module.
   1.1. SEC-REQ-5.1-SEM-639-1 [SECURITY: authenticated-subject-binding] WHEN `getProfile` computes or reads a Sessions key, THE AuthFunction SHALL derive its identity exclusively from the authenticated user's `cognitoSub`.
   1.2. SEC-REQ-5.1-SEM-306-1 [SECURITY: authentication-required] IF a profile request lacks an authenticated `cognitoSub`, THEN THE AuthFunction SHALL reject the request before computing or reading a Sessions key.
2. THE System SHALL delete `auth-function/utils/window-calculator.js`, and no file in the Auth function SHALL require it afterwards.
3. FOR the same Applied tier, identity (`cognitoSub`), instant, salt, and window length, the key `getProfile` reads SHALL equal the key `checkRateLimit` writes.
4. WHEN no Sessions record exists for the user's Applied tier in the current window, THE profile's `remaining` SHALL be the Applied tier's Limit, subject to Requirement 6.
5. THE profile route SHALL keep loading the profile controller lazily (`routes/index.js:45-48`); a failure to load the Shared module SHALL show as a `500` on that route only, which Requirement 19.8 checks with an unauthenticated request expecting `401`.

### Requirement 6: `Remaining` never exceeds `Limit`

**User Story:** As an API client, I want `X-RateLimit-Remaining` to be at most `X-RateLimit-Limit`, so that the headers are consistent (Q5).

#### Acceptance Criteria

1. THE `X-RateLimit-Remaining` header of every `checkRateLimit` result SHALL be `max(0, min(remaining, limitPerWindow))`, written as a decimal integer string.
2. THE profile's `rateLimits.remaining` SHALL be computed by the same rule.
3. IF that result is not a finite number (for example when the Limit is `NaN`), THEN THE header and the profile value SHALL be `0`.
4. THE fail-closed refusal (`failClosed`, `rate-limiter.js:362-375`) SHALL keep `X-RateLimit-Remaining: 0`.
5. WHEN the Limit is a Positive limit, THE `X-RateLimit-Limit` header and the profile's `rateLimits.limit` SHALL be the Applied tier's configured Limit, as today. WHEN the Limit is not a Positive limit, both SHALL be `0`, and `Remaining` SHALL therefore be `0` (R2 B). THE header SHALL always be a non-negative decimal integer string.
6. THE stored `remaining` in DynamoDB SHALL NOT be rewritten to apply the cap; the cap applies to what is returned.

### Requirement 7: A limit that is not positive refuses the first request

**User Story:** As an operator, I want a tier with a limit of 0 to refuse every request, so that setting `MCP_*_RATE_LIMIT=0` blocks that tier (D4).

#### Acceptance Criteria

1. `createInDynamo` SHALL return `allowed: limitPerWindow > 0`.
2. WHEN `allowed` is true, `createInDynamo` SHALL store and return `remaining: limitPerWindow - 1`. WHEN `allowed` is false, it SHALL store and return `remaining: 0`. It SHALL never store a negative or `NaN` `remaining`.
3. THE DynamoDB-unavailable fallback with no cached entry (`rate-limiter.js:509-512`) SHALL apply the same rule: `allowed` is `limitPerWindow > 0`, and `remaining` is `limitPerWindow - 1` when allowed and `0` otherwise.
4. WHEN the first request of a window is refused under criterion 1 or 3, THE response SHALL be the normal `429` from `createRateLimitResponse`, with `Retry-After` and `X-RateLimit-Remaining: 0`.
5. WHEN a later request in that window finds the record with `remaining: 0`, THE existing condition in `decrementInDynamo` (`remaining > :zero`, `:301`) SHALL refuse it.
6. THE settings parsing in both functions' `config/settings.js` SHALL NOT change. Validation of the rate-limit settings is out of scope (Requirement 23.3).
7. WHEN the Limit is not a Positive limit, `checkRateLimit` SHALL refuse the request on every path: a new window (criterion 1), an existing DynamoDB record, a cache hit (`rate-limiter.js:462`), and the DynamoDB-unavailable fallback with or without a cached entry (`:505-512`). On the existing-record, cache-hit, and fallback paths it SHALL NOT call `decrementInDynamo` and SHALL NOT decrement the cached count. A record created before the Limit became non-positive therefore stops allowing requests from the next request on (R3 B). The response SHALL be the `429` of criterion 4.
8. THE limit check in criterion 7 SHALL use the Applied tier's current Limit, not the `limit` stored in the record or the cache entry.

### Requirement 8: Deployment and infrastructure

**User Story:** As the owner, I want the change to deploy with no migration and no new infrastructure, so that rollout and rollback are a normal pipeline run (Q3, Q4, Q6).

#### Acceptance Criteria

1. THE System SHALL add no AWS resource, template parameter, condition, output, or IAM permission. THE only `template.yml` change SHALL be the `TierCommonLayer` `Description` (`:803`) and its comment (`:795-798`), which SHALL say the layer holds the shared tier rules (end-date rule, and rate-limit window and key) for the Read and Auth functions.
2. THE Read function SHALL keep five layers and the Auth function three. `read-function/tests/unit/architecture/users-table-access.test.js` check L3 SHALL pass unchanged.
3. THE System SHALL NOT migrate, read, or delete old Sessions records. Records under the old key format SHALL expire through the table's TTL.
4. WHEN the change deploys, every client, including public clients, SHALL start one fresh window (Q3, Q6). THE System SHALL NOT add a dual read of the old key.
5. Reverting the change through the pipeline SHALL restore the old key format and give one more fresh window, with no data loss.

### Requirement 9: Tests

**User Story:** As a maintainer, I want tests that fail on today's defect and pass after the fix, so that the fix is proven and cannot regress (Q9, Q10, D4).

#### Acceptance Criteria

1. BEFORE changing any non-test code, THE Implementing agent SHALL add these tests and run them on the current code: (a) a property that two different tiers give two different keys for the same identity and instant, written against `checkRateLimit` with the key read from the mocked DynamoDB call; (b) a request-flow test where a `paid` record exists, a request arrives as `private`, and the result is a fresh `private` count (`Remaining` = private Limit − 1, `5999` with the defaults) with `Remaining <= Limit`; (c) a test where a Limit of `0` refuses the first request with `X-RateLimit-Remaining: 0`. THE Implementing agent SHALL record in the Record that each fails, with the failing assertion and the suite and test counts.
2. AFTER the change, those tests SHALL pass, and THE Implementing agent SHALL record the passing run.
3. THE System SHALL add tests for: the Shared module in `layers/tier-common/tests` (window equality with today's algorithm, the key format, the input checks, and tier resolution); the warm-cache tier change (Requirement 4.5); the header and profile cap, including a Limit lowered below a stored `remaining` and a `NaN` Limit; a Limit of `0` refused on the DynamoDB create path, the existing-record path, the cache-hit path, and the fallback path with and without a cached entry, with no `UpdateItem` call and `X-RateLimit-Limit: 0` (Requirements 6.5 and 7.7); a negative and a `NaN` Limit refused the same way; the profile's `limit` and `remaining` reported as `0` for a Limit that is not a Positive limit; and the profile with an unknown stored tier (Requirement 3.4).
4. THE System SHALL update these existing tests to the new behavior and SHALL keep each one's coverage: `read-function/tests/unit/utils/rate-limiter.test.js`, `rate-limiter-property.test.js`, `rate-limiter-request-flow.test.js`, `window-calculator.test.js`, `window-calculator-property.test.js`, `read-function/tests/property/tier-rate-limiting.property.test.js`; `auth-function/tests/unit/window-calculator.test.js`, `profile-service.test.js`, `auth-function/tests/property/profile-response-structure.property.test.js`, and `auth-function/tests/property/effective-tier.property.test.js` (its `jest.mock` of `window-calculator` at `:24`). A test file whose subject no longer exists in its package (such as the Auth function's `window-calculator.test.js`) MAY be deleted when the Shared module's tests cover the same assertions; the Record SHALL list each deleted test and where its coverage went.
5. THE System SHALL delete `auth-function/tests/property/session-key-consistency.property.test.js`, which compares against an inline copy of the formula.
6. THE System SHALL replace it with tests that show the Read and Auth paths compute the same key for the same Applied tier, identity, instant, salt, and window length, by exercising each function's real code, not a copy (R1 A). Because a test in one function cannot load the other function's code in the Build stage (see "Differences from PLAN.md"), parity SHALL be shown with known-answer vectors:
   - `layers/tier-common/tests` SHALL hold a fixed table of inputs (Applied tier, identity, instant, salt, window length), covering every tier in the default configuration and at least one instant in the first hour of the UTC day, with the expected 64-character key for each, and SHALL assert that `computeSessionKey` and `computeWindowBoundaries` give those keys.
   - THE Read function's tests SHALL drive `checkRateLimit` with each row and assert the `pk` passed to the mocked DynamoDB call equals the row's key. THE Auth function's tests SHALL drive `getProfile` with each row and assert the `pk` passed to the mocked Sessions read equals the row's key.
   - Each function SHALL also have a property test that the `pk` its real code uses equals the layer's `computeSessionKey` for generated tiers, identities, instants, and salts.
   - THE same table SHALL appear in all three packages, and design.md SHALL state how a change to one copy is kept in step with the others. No test SHALL require a file from another package.
7. Property tests SHALL use fast-check with at least 100 runs, SHALL spawn no child process, and SHALL log their seed on failure.
8. New test files SHALL be Jest `*.jest.mjs` files (`*-tests.jest.mjs` or `*-property-tests.jest.mjs`) in each package's `tests/` directory, which the packages' `testMatch` already discovers (`**/tests/**/*.jest.mjs`). Existing `*.test.js` files that are edited keep their names.
9. Tests SHALL mock the AWS SDK and `@63klabs/cache-data` at their boundary, SHALL restore mocks, `Date.now`, and `process.env` after each test, and SHALL make no network or AWS call.
10. No test SHALL run `npm test` or start a test runner.

### Requirement 10: Documentation

**User Story:** As a user, operator, or maintainer, I want the documents to describe fixed per-tier windows and the new key, so that nothing describes the old behavior (AGENTS.md section 9).

#### Acceptance Criteria

1. THE rate-limits page `src/static/public/docs/rate-limits/index.html` SHALL replace "All limits reset on a rolling window basis" (`:21`) with text saying windows are fixed and aligned to UTC (hourly windows start on the hour, daily windows at 00:00 UTC), and its "How it works" list SHALL say that each tier has its own count, so a tier change starts a fresh count for the new tier.
2. `ARCHITECTURE.md` SHALL describe the new Sessions key (`:667-676`: HMAC-SHA-256 keyed by the salt over the tier, the window start, and the identity, versioned `rl2`), remove `window-calculator.js` from the Auth function's file tree (`:250`), and update the `tier-common` layer section (`:343-375`: the Shared module, its exports, and that the Read rate limiter and the Auth profile use it).
3. `docs/developer/client-address.md:38` SHALL name the Shared module's `computeSessionKey` instead of `hashClientIdentifier` and SHALL say the key includes the tier.
4. `docs/admin-ops/user-management.md` SHALL say, near "Change a user's tier" (`:62`) or "Tier behavior" (`:140`), that a tier change starts a fresh count for the new tier, that returning to an earlier tier in the same window continues that tier's count, and that a Limit of `0` blocks every request of that tier.
5. THE `tier-common` descriptions in `template.yml` and `layers/tier-common/package.json` SHALL be updated as Requirements 1.7 and 8.1 state.
6. THE Implementing agent SHALL confirm that `DEPLOYMENT.md`, `docs/end-user/` (including `troubleshooting/README.md:90-102`), and the other `docs/developer` pages describe nothing this change alters, and SHALL record that check in the Record instead of editing them.
7. Edited Markdown SHALL follow the Markdown documentation standard: a language on every code fence, no skipped heading level, and relative links that resolve.

### Requirement 11: Changelog

**User Story:** As a deployer, I want the release notes to say what changed and what happens at deployment, so that the one fresh window is not a surprise (Q6).

#### Acceptance Criteria

1. IN the final task, THE Implementing agent SHALL repeat the changelog version lookup. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entry SHALL go under it. IF the newest heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL leave `CHANGELOG.md` unchanged, record why in the Record, and report it to the Owner.
2. THE entry SHALL be under the existing `### Fixed` heading of that section, in the category order of the application changelog convention.
3. THE entry SHALL start with its components (`read-function`, `auth-function`, and the `tier-common` layer) and SHALL say: each tier now has its own count, so a tier change (voucher, admin change, or a lapse, including a lapsed `private` tier restoring `paid`) starts a fresh count for the new tier, and returning to an earlier tier in the same window continues that tier's count; `X-RateLimit-Remaining` and the profile's `remaining` are never above the limit; a limit of `0` (or a negative or non-numeric limit) now refuses every request of that tier from the next request on, including the first request of a window, and `X-RateLimit-Limit` and the profile then show `0`; at deployment every client, including public clients, starts one fresh window; on PROD-type stages, during the Read function's gradual shift (about 30 minutes), a client's requests may count against both the old and the new key, so it can get up to about twice its limit in that period, and the profile can show a different count from the API.
4. THE entry SHALL state the release ranges: the shared-record defect affects v0.0.3 through v0.0.7, and the zero-limit defect affects v0.0.1 through v0.0.7. IT SHALL say that no user or operator action is needed.
5. THE entry SHALL end with `[Spec: 0-0-8-rate-limit-record-shared-across-tiers](.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/)` and SHALL carry no issue link (ISSUE.md has no GitHub number) and no link to the spin-off issue (Requirement 21), which this spec does not address.
6. THE Implementing agent SHALL NOT change a dated section, the intro text under any heading (including the `- TODO` line under `## v0.0.8 (unreleased)`), or another spec's entry.

### Requirement 12: Authority for autonomous execution

**User Story:** As the owner, I want agents to run and verify this spec on `test` and `beta` without asking me, inside fixed limits, so the spec runs end to end unattended (D1, D3, Q7, Q8, Q12, Q13).

#### Acceptance Criteria

1. THE Implementing agent SHALL be allowed, without asking, to commit on `dev`; push `dev` to `origin` (CodeCommit, the pipeline source); fast-forward `test` from `dev` and push it after the local gate (Requirement 18); and fast-forward `beta` from the Verified SHA and push it, only after the `test` run succeeded and every `test` check in Requirement 19.6 to 19.8 passed.
2. THE Implementing agent SHALL NOT push `main`; push to the `github` remote; merge into `test` or `beta` other than by fast-forward; force-push; rebase, amend, reset, or otherwise rewrite a pushed commit; or promote to `beta` a `test` commit that this run did not verify.
3. ON `test` and `beta`, THE Implementing agent SHALL be allowed these read-only AWS calls, each with `--profile "$PROFILE" --region "$REGION"` from that stage's file: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks`, `describe-stack-events`, and `describe-stack-resource` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME` (skipped while empty), and the pipeline stack; `lambda get-function-configuration` on the Read and Auth functions with `--query` limited to the eight `MCP_*_RATE_*` keys (Q8); and, on `beta`, `cloudwatch describe-alarms` for the stack's alarms with `--query` limited to the alarm name and `StateValue`.
4. ON `test` only, THE Implementing agent SHALL be allowed these Cognito calls on the user pool `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-UserPool`, with the pool ID and app client ID taken inside the same command from `describe-stack-resource --logical-resource-id CognitoUserPool` and `CognitoUserPoolClient`: `sign-up`, `admin-confirm-sign-up`, `admin-get-user`, `admin-update-user-attributes` (`email_verified` only), `admin-set-user-password`, `admin-delete-user`, and SRP sign-in, each only for Agent users and, for every admin call, only after the Guard (D3).
5. ON `test` only, THE Implementing agent SHALL be allowed these calls on the Users table `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users`, only for Agent users and only after the Guard (Q12): `Query` on `email-index` with the Agent user's address as the key value and `--projection-expression pk`, output to a Secret file; `UpdateItem` of `tier` and `tierExpiresAt`; and `DeleteItem` in cleanup. Every write SHALL have the `ConditionExpression` `email = :e AND cognitoSub = :s` (Requirement 14.6).
6. THE Implementing agent SHALL be allowed these HTTPS requests: GET and HEAD to `https://${CLOUDFRONT_DOMAIN}` on `test` and `beta`; unkeyed MCP requests to `MCP_ENDPOINT` on `test` and `beta`; one unauthenticated `GET` to the profile route per stage run (Requirements 19.8 and 20.8); and, on `test` only and with Agent user credentials only (Q13), one `POST mcp/auth/key/regenerate` and one `GET mcp/auth/profile` with the Agent user's ID token and three keyed `server/discover` POSTs with the key it returned, per Live check.
7. THE Implementing agent SHALL NOT make: any AWS call that creates, changes, starts, retries, stops, deletes, or deploys anything, other than those in criteria 4 and 5; any SSM Parameter Store or Secrets Manager read; any DynamoDB read or write of another table, a `Scan`, or a call on another user's record; `cognito-idp list-users` or any read of a user it did not create; `admin-create-user`; `resend-confirmation-code`, `forgot-password`, or any other call that sends the Owner more mail; any Cognito write on `beta` or prod; any keyed, ID-token, Cognito, or DynamoDB request on `beta`; any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY` (Q7); a voucher redemption; more than five Agent-credential requests per Live check; or any AWS call or request against prod. A pipeline re-run SHALL require a push.

### Requirement 13: Stage files, `CLEAR`, and secrets

**User Story:** As the owner, I want no stage value or personal data to leave the shell, and no value from one stage to reach the other stage's commands (D2, D5, Q7, Q14).

#### Acceptance Criteria

1. EVERY command that targets a stage SHALL be a Test command or a Beta command: it SHALL start with `CLEAR`, then load exactly one Stage file with `set -a; . ./.env-test; set +a` or `set -a; . ./.env-beta; set +a`, then run its call, all in one command. No command SHALL load both files. A written command that lacks `CLEAR` SHALL NOT be run.
2. EVERY command that needs no stage value (git, the local gate, `npm`, `gh`, and the shell checks that read no Stage file) SHALL be a No-stage command, so inherited values cannot reach test runs, package installs, git hooks, or `gh`.
3. THE Implementing agent SHALL NOT use a separate `export NAME=value` or `NAME=value` command, and SHALL keep no shell variable from a Stage file between commands.
4. THE Implementing agent SHALL NOT run `set -x`, `echo`, `cat`, `env`, `printenv`, or any command that prints a value from a Stage file.
5. Derived names SHALL be built inside the same command, for example `"${PIPELINE_ARN##*:}"` and `"/aws/lambda/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"`.
6. Helper scripts, if used, SHALL live under `mktemp -d` outside the repository, SHALL contain no values, SHALL be started by a Test command or a Beta command, and SHALL be deleted at the end of the run.
7. Values that would otherwise be on argv (the Agent address, passwords, ID tokens, API keys, condition values) SHALL go into Secret files, written by the shell builtin `printf` or by a Node helper that reads `process.env`, never by a command that takes the value as an argument (such as `jq --arg` or `node -e` with the value in the script text). AWS CLI calls SHALL read them with `--cli-input-json file://<file>`, and `curl` with `--config <file>`.
8. URLs and headers SHALL reach `curl` through `--config -` or a Secret file, so endpoint values, tokens, and keys are never on the command line.
9. AWS CLI calls SHALL use `--query` so that only statuses, IDs, SHAs, and counts print. HTTP response bodies SHALL go to files under `mktemp -d` outside the repository and be deleted; only status codes and the rate-limit header numbers are recorded.
10. Records (the Record, commit messages, test output, spec files) SHALL refer to values by variable name. Names built from values SHALL be written as expressions such as `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction`, and account IDs as `<account-id>`. No value from a Stage file SHALL be printed, logged, committed, or written to a spec file or result.
11. `TEST_MCP_API_KEY` and `BETA_MCP_API_KEY` SHALL never be used by the Implementing agent and SHALL never appear on a command line (Q7). The keyed path is covered by each stage's PostDeploy verifier (`S2.1` to `S2.3`).
12. `AGENT_TEST_EMAIL`, its local part, and every Agent address SHALL be treated as secret: never printed, logged, committed, put on argv, or written to a record (Q14).

### Requirement 14: Agent test users

**User Story:** As the owner, I want agents to create their own test users on `test` without any chance of touching a real user or leaking my address, so that the live check runs unattended (D3, Q12, Q14).

#### Acceptance Criteria

1. Agent users SHALL be created on `test` only, at most nine per run (one is planned), and every command in this requirement SHALL be a Test command.
2. **Address.** BEFORE the first `sign-up`, a Test command SHALL check in the shell that `AGENT_TEST_EMAIL` is set and has exactly one `@`, no `+`, and no whitespace, and SHALL print only `AGENT_TEST_EMAIL ok`, `empty`, or `invalid`. IF the result is not `ok`, THEN THE Implementing agent SHALL skip the Live check and record the reason. Inside each command that needs an Agent address, the shell SHALL build it by parameter expansion (`${AGENT_TEST_EMAIL%@*}`, `${AGENT_TEST_EMAIL#*@}`), and the address and its parts SHALL exist only in shell variables of that command and in Secret files.
3. **Run record.** THE Run record SHALL be at `.agent-run/0-0-8-rate-limit-record-shared-across-tiers/cognito-users.json`, with directory mode `0700` and file mode `0600`. BEFORE the first write, THE Implementing agent SHALL confirm with `git check-ignore -q` that the path is ignored (by the root `.*` rule, `.gitignore:2`) and SHALL stop if it is not. THE Run record SHALL hold the Run ID, the Run start time, and for each Agent user only its index `n` and the `UserSub` that `sign-up` returned, written immediately after `sign-up` succeeds. IT SHALL hold no address, password, token, or key, and SHALL never be copied into a spec file or the Record.
4. IF `sign-up` returns `UsernameExistsException`, THEN THE Implementing agent SHALL record it, SHALL NOT call any admin API on that user, and SHALL NOT adopt it.
5. **Guard.** BEFORE every `admin-confirm-sign-up`, `admin-update-user-attributes`, `admin-set-user-password`, `admin-delete-user`, and every Users table `Query`, `UpdateItem`, and `DeleteItem`, the same command SHALL: use the recorded `UserSub` as `Username`, never an address; call `admin-get-user` on that sub with `--query` for `UserCreateDate` and the `email` attribute, captured into shell variables and never printed; rebuild the Agent address from `AGENT_TEST_EMAIL`, the Run record's Run ID, and that entry's `n`; and check that the returned email equals the rebuilt address ignoring case, that it therefore matches `^<local>\+atlantis-mcp-agent-<this run-id>-[1-9]@<domain>$`, and that `UserCreateDate` is not earlier than the Run start time. IT SHALL print only `guard ok` or `guard failed`. ON `guard failed`, THE Implementing agent SHALL stop all Cognito and Users table work and report.
6. **Users table conditions.** Every Users table write SHALL carry `ConditionExpression` `email = :e AND cognitoSub = :s`, where `:s` is the recorded `UserSub` and `:e` is the `email` attribute `admin-get-user` returned in the same command after the Guard passed. The `Query` key value SHALL be the same `:e`. These values SHALL reach the CLI through `--cli-input-json file://<Secret file>`.
7. **Secrets.** Passwords SHALL be generated with Node `crypto.randomBytes` to meet the pool's policy (`template.yml:1107-1113`: at least 8 characters, upper case, lower case, number, symbol) and written to a Secret file. `sign-up` SHALL take the address and password through `--cli-input-json file://<file>`. ID tokens and keys SHALL go to Secret files and reach `curl` through a Secret config file. None of them SHALL be printed, logged, put on a command line, or written to a record.
8. **Responses and logs.** Response bodies (`admin-get-user`, regenerate, profile, MCP) SHALL go to Secret files and be deleted. Only status codes, header numbers, the tier, and `match` or `differs` results SHALL be recorded. BEFORE a log line from `filter-log-events` is recorded, the command SHALL check it in the shell for the local part of `AGENT_TEST_EMAIL`; a line that contains it SHALL be recorded as `line withheld (agent address)`.
   8.1. SEC-REQ-14.8-EC-532-SEM-1 [SECURITY: log-redaction] THE Implementing agent SHALL redact Agent addresses, passwords, ID tokens, regenerated API keys, and Stage file values from all stdout, stderr, Records, commit messages, and spec-file output.
9. **Sign-in helper.** SRP sign-in SHALL use a Node script under `mktemp -d` that installs `amazon-cognito-identity-js@6.3.22` (the version the sign-in pages pin) into that directory with `npm install --ignore-scripts --no-audit --no-fund`, reads the address and password from a Secret file, writes the ID token to a Secret file, and prints only success or an error name. The app client allows only SRP and refresh (`template.yml:1120-1122`).

### Requirement 15: Cleanup of agent test users

**User Story:** As the owner, I want every agent user and its live key removed at the end of each run, so that nothing the agent created stays behind (D3, Q12).

#### Acceptance Criteria

1. AT the end of the run, and before stopping on any failure that occurs after a `sign-up`, THE Implementing agent SHALL clean up every user in the Run record.
2. FOR each recorded user, cleanup SHALL: apply the Guard; `Query` `email-index` for `:e` (Requirement 14.6) with projection `pk`, output to a Secret file; `DeleteItem` each returned `pk` with the condition `email = :e AND cognitoSub = :s`; then `admin-delete-user`; then confirm that `admin-get-user` returns `UserNotFoundException` and that a second `Query` returns no item.
3. WHEN both confirmations pass, THE Implementing agent SHALL remove that user from the Run record, and SHALL delete the Run record when it is empty.
4. IF a user or its Users record cannot be removed, THEN it SHALL stay in the Run record and SHALL be reported to the Owner as a human task, by index `n` only (Requirement 22.4).
5. Sessions records of Agent users SHALL be left to expire through TTL.
6. ALL Secret files and helper directories SHALL be deleted when cleanup ends, including on failure.

### Requirement 16: Live tier-change check on `test`

**User Story:** As the owner, I want the fix proven on the deployed `test` stage with a real tier change, so that I see the headers and the profile behave as specified (Q1, Q12, Q13, Q14).

#### Acceptance Criteria

1. THE Live check SHALL run once per green `test` run, after the other stage checks of Requirement 19.8 pass, inside the push cap, and only when the current time is more than 15 minutes before 00:00 UTC, so all its steps fall in one daily window. IF it is within 15 minutes of 00:00 UTC, THEN THE Implementing agent SHALL wait for the next window, up to 30 minutes, then skip and record it.
2. **Create and confirm Agent user 1.** `sign-up` with the app client ID. THE Implementing agent SHALL NOT try to read the emailed code. IT SHALL confirm with `admin-confirm-sign-up` with no client metadata, which runs the PostConfirmation trigger with source `PostConfirmation_ConfirmSignUp` (`auth-function/index.js:70-84`), so the Auth function writes the Users record and the Cognito attributes as for a real sign-up. THEN `admin-update-user-attributes` SHALL set only `email_verified` to `true`. IF `admin-confirm-sign-up` fails with `UserLambdaValidationException` (domain or country rule), THEN the check SHALL stop and cleanup SHALL run.
3. **Key.** THE Implementing agent SHALL sign in by SRP, call `POST mcp/auth/key/regenerate` with the ID token, and keep the returned key in a Secret file. The regenerate call replaces the trigger's record (`services/key-regenerate.js:71-89`), so no unknown key remains.
4. **Find the record.** A `Query` on `email-index` for `:e` only, projection `pk`, output to a Secret file, never printed, SHALL return exactly one item. Any other count SHALL stop the check, and cleanup SHALL run.
5. **Tier changes.** FOR each tier in the sequence `paid`, `private`, `paid`, THE Implementing agent SHALL run `UpdateItem` with `SET tier = :t, tierExpiresAt = :n` (`:n` null) and the condition of Requirement 14.6, then send one keyed `server/discover` POST. The expected headers SHALL be, with the Limits of Requirement 19.8 (the Read function's `MCP_*_RATE_LIMIT` values, or the defaults in `read-function/config/settings.js` at the Verified SHA where none is set): first `paid`: `X-RateLimit-Limit` = paid Limit and `X-RateLimit-Remaining` = paid Limit − 1; `private`: private Limit and private Limit − 1 (today's code would show the paid record's count); second `paid`: paid Limit and paid Limit − 2 (the earlier paid record, Q1). EVERY response SHALL have `Remaining <= Limit`.
6. **Profile.** `GET mcp/auth/profile` with the ID token SHALL return tier `paid` and the same `remaining` and `limit` as the last MCP response.
7. **Cleanup.** Cleanup SHALL run as Requirement 15 states. THE Record SHALL hold only the tier sequence, the status codes, and the header and profile numbers.
8. A Live check result that differs from criteria 5 or 6 SHALL be a `test` failure handled by Requirement 19.9.
9. IF Kiro's command guard blocks a keyed or ID-token request, THEN THE Implementing agent SHALL NOT retry another way: it SHALL clean up, record the block, and leave the check to the Owner (Requirement 22.4).
10. THE Live check SHALL send exactly the five Agent-credential requests in criteria 3, 5, and 6, and SHALL NOT use `TEST_MCP_API_KEY`.

### Requirement 17: Pre-commit scan and commit rules

**User Story:** As the owner, I want every commit checked for stage values and my address before it is made, so that nothing identifying reaches the repository (D2, Q14).

#### Acceptance Criteria

1. BEFORE each commit, THE Implementing agent SHALL run two scans, one Test command and one Beta command, never both files in one command. Each SHALL scan the added lines of `git diff --cached --no-renames` and the commit message as fixed strings for: the stage key (`TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`), `PIPELINE_ARN`, the account ID (fifth `:` field of `PIPELINE_ARN`), `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, and the stage prefix `${PREFIX}-${PROJECT_ID}-${STAGE_ID}`. THE Test command SHALL also scan for `AGENT_TEST_EMAIL` and its local part `${AGENT_TEST_EMAIL%@*}`.
2. THE scans SHALL print only the variable name (or `AGENT_TEST_EMAIL local part`) and the file name of each match, never the value or the matching line. THEY SHALL skip empty values and report them by name. THEY SHALL NOT scan `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, or the domain of `AGENT_TEST_EMAIL` on their own.
3. IF any match is reported, THEN THE Implementing agent SHALL NOT commit, SHALL replace the value with an expression (Requirement 13.10), re-stage, and scan again. IF it cannot find the match without printing it, THEN it SHALL stop and report the variable name.
4. A merge commit SHALL scan only its message.
5. EVERY commit message SHALL start with the Spec prefix.
6. EVERY commit SHALL be staged by explicit paths. THE Implementing agent SHALL NOT use `git add -A` or `git add .`, and SHALL NOT stage `TODO.md`, `.env-test`, `.env-beta`, `.agent-run/`, or another spec's files. IT SHALL leave the uncommitted changes already in the working tree (other specs' files, `TODO.md`) untouched.

### Requirement 18: Local gate before every push to `test`

**User Story:** As the owner, I want every push proven locally first, so that the pipeline run shows only what the push is meant to show (Q9).

#### Acceptance Criteria

1. EVERY command of the local gate SHALL be a No-stage command.
2. BEFORE running Jest, THE Implementing agent SHALL check for running test processes with `ps aux | grep -E "jest|node.*test" | grep -v grep`, SHALL leave other agents' processes alone, and SHALL check again after the run.
3. IN each of `application-infrastructure/src/lambda/layers/tier-common`, `src/lambda/read-function`, `src/lambda/auth-function`, and `application-infrastructure/tests/repo-checks`, THE Implementing agent SHALL run `npm ci --include=dev` (with `--ignore-scripts` in `tests/repo-checks`, as the buildspec does), then `timeout 300s npm run lint`, then the Jest binary directly under `timeout 300s` (`node --experimental-vm-modules ./node_modules/jest/bin/jest.js`).
4. EVERY package SHALL report no lint error or warning and no failed suite or test.
5. THE Implementing agent SHALL record each package's suite and test counts and lint result in the Record as the Local baseline for the CodeBuild comparison.
6. THE local gate SHALL be repeated after any merge or fast-forward that changed `dev` and before each Corrective push.

### Requirement 19: Test stage loop

**User Story:** As the owner, I want a fixed procedure for each push to `test`, with limits and stop conditions, so that an agent either proves the change or stops with evidence (D1, Q8, Q9).

#### Acceptance Criteria

1. **Idle check.** BEFORE each push to `test`, a Test command running `list-pipeline-executions --max-items 5` with `--query` for ID, status, and revision SHALL show that the newest execution is not `InProgress` or `Stopping`. IF it is, THEN THE Implementing agent SHALL poll every 60 s for up to 30 minutes, then stop and report.
2. **Ride-along check.** AFTER `git fetch origin`, `git diff --stat origin/test dev` and `git log --oneline origin/test..dev` SHALL list only Spec files, files under `.kiro/specs/`, `CHANGELOG.md`, and commits with the Spec prefix or touching only those files. IF another spec's change under `application-infrastructure/` would reach `test`, THEN THE Implementing agent SHALL stop and report.
3. **Git.** On `dev`, after `git fetch origin`: IF `origin/dev` is an ancestor of `dev`, THEN no merge; ELSE IF `dev` is an ancestor of `origin/dev`, THEN `git merge --ff-only origin/dev`; ELSE `git merge --no-ff -m "0-0-8-rate-limit-record-shared-across-tiers: merge origin/dev into dev" origin/dev`. THE Implementing agent SHALL NOT rebase. THEN commit (Requirement 17), `git push origin dev`, `git switch test`, `git merge --ff-only origin/test`, `git merge --ff-only dev`, `git push origin test`, `git switch dev`. IF either `--ff-only` merge fails, or a merge conflicts (`git merge --abort`), THEN THE Implementing agent SHALL switch to `dev`, record, and stop. IF `origin` rejects a push, THEN it SHALL stop and report without pulling and retrying. Each of these is a No-stage command.
4. **Sandbox refusal.** IF the sandbox refuses `git push`, THEN THE Implementing agent SHALL stop with the commits ready, write the exact commands in the Record and the report, and resume at criterion 5 after the Owner says the push is done.
5. **Follow the execution.** THE Implementing agent SHALL find the Execution for the push and poll `get-pipeline-execution --query 'pipelineExecution.status'` every 60 s for up to 30 minutes. ON `Superseded`, it SHALL follow the newer execution if that execution contains the SHA, otherwise record and stop.
6. **Build stage.** FROM `list-action-executions`, THE Implementing agent SHALL take each CodeBuild ID (`output.executionResult.externalExecutionId`), read the phase statuses with `batch-get-builds`, and read with `filter-log-events` the `Processing ...`, lint, `Test Suites:`, `Tests:`, and audit lines of `layers/tier-common`, `read-function`, and `auth-function`, and the repo-checks lines. The counts SHALL equal the Local baseline, with no `failed` count.
7. **Deploy and PostDeploy.** `describe-stacks --stack-name "$APPLICATION_STACK_NAME" --query 'Stacks[0].StackStatus'` SHALL be `UPDATE_COMPLETE`. The PostDeploy log SHALL show `[04-consolidate-and-deploy] INFO: Deployment complete` and `[05-verify-deployment] INFO: Outcome: passed`, with `S2.1`, `S2.2`, and `S2.3` passed.
8. **Stage checks after green.** THE Implementing agent SHALL, with Test commands: send one unkeyed `server/discover` POST to `MCP_ENDPOINT` and expect `200` with `X-RateLimit-Remaining` at most `X-RateLimit-Limit`, recording both numbers; send one unauthenticated `GET` to `mcp/auth/profile` under the stage's API base (`template-openapi-spec.yml:184`, the profile page's `apiBaseUrl`) and expect `401` (a `500` means the profile could not load the Shared module); run `filter-log-events` on `/aws/lambda/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction` and `-AuthFunction` from the deploy time onward for `Runtime.ImportModuleError`, `Cannot find module`, and `Rate limiter:` and expect no match, and run the same scan again over the Live check's time span with the withholding rule of Requirement 14.8; read `lambda get-function-configuration` on both functions with `--query` limited to the eight `MCP_*_RATE_*` keys and record the numbers (the Read function shows none, so the code defaults apply); and run the Live check (Requirement 16) unless `AGENT_TEST_EMAIL` is not `ok`, the time rule of Requirement 16.1 skips it, or the Guard or Kiro's command guard blocks it.
9. **On failure.** IF a failure is caused by this change, THEN THE Implementing agent SHALL fix it on `dev`, run the local gate again, and push again, at most 3 Corrective pushes in total for the run, then stop and report the execution ID, the filtered log lines, and what was tried. A flake with no code fix MAY be re-run once with an empty commit carrying the Spec prefix; it counts toward the cap. IF a failure is not caused by this change (another spec's code, a verifier check this spec does not touch), THEN THE Implementing agent SHALL record and stop, and SHALL NOT fix code outside this spec.
10. **Record.** THE Implementing agent SHALL write the `test` results in the Record (Requirement 22.1), commit it on `dev`, and push `dev` only. A documentation-only commit SHALL NOT be merged into `test`.

### Requirement 20: Beta gate and loop

**User Story:** As the owner, I want the verified commit promoted to `beta` and checked there, a PROD-type stage with a gradual shift and alarms, so that the change is proven where production behavior applies (D1, Q6, Q8).

#### Acceptance Criteria

1. **Preconditions (B1).** THE Implementing agent SHALL start the beta loop only after every `test` step in Requirement 19 passed, including the Live check if it ran. A skipped or blocked Live check SHALL NOT block `beta`; it is recorded with the reason. AFTER `git fetch origin`, `origin/test` SHALL equal the Verified SHA (if another push moved it, stop and report), `origin/beta` SHALL be an ancestor of the Verified SHA, and `git diff --stat origin/beta <Verified SHA>` SHALL list only Spec files, files under `.kiro/specs/`, and `CHANGELOG.md`. Anything else under `application-infrastructure/` SHALL stop the run.
2. EVERY AWS and HTTPS command in this requirement SHALL be a Beta command, so neither `TEST_MCP_API_KEY` nor `AGENT_TEST_EMAIL` is present. Git commands SHALL be No-stage commands.
3. **Idle check (B2)** on the beta pipeline, as Requirement 19.1.
4. **Git (B3).** `git switch beta`; `git merge --ff-only origin/beta`; `git merge --ff-only <Verified SHA>`; `git push origin beta`; `git switch dev`. The stop rules and the sandbox rule SHALL be those of Requirement 19.3 and 19.4.
5. **Follow the execution (B4)** whose source revision is the Verified SHA, polling every 60 s for up to 90 minutes, because the Read function's linear shift (`Linear10PercentEvery3Minutes`, `template.yml:208`) adds about 30 minutes to the deploy stage.
6. **Build and deploy (B5, B6).** The Build stage SHALL be checked as Requirement 19.6, with counts equal to the Local baseline. `StackStatus` SHALL be `UPDATE_COMPLETE`. Any `UPDATE_ROLLBACK_*` status, or a `describe-stack-events` entry since the push with a `ROLLBACK` status, SHALL be a failure.
7. **Alarms (B7).** THE Implementing agent SHALL take, from `template.yml` at the Verified SHA, the logical IDs `ReadLambdaErrorsAlarm`, `ApiGatewayErrorsAlarm`, `ReadLambdaLatencyAlarm`, and every alarm listed in the Read function's `DeploymentPreference.Alarms`, resolve their physical names with `describe-stack-resource` inside the command, and read their `StateValue` once after the deploy and once at the end of criterion 8. Each SHALL be `OK` or `INSUFFICIENT_DATA`; `ALARM` SHALL be a failure. Only logical IDs and states SHALL be recorded.
8. **PostDeploy and stage checks (B8).** PostDeploy SHALL be checked as Requirement 19.7, except that `S2.1` to `S2.3` are recorded as passed or skipped (the beta verifier key may be `BLANK`). THEN, against `beta`: one unkeyed `server/discover` POST (`200`, `Remaining <= Limit`), one unauthenticated profile `GET` (`401`), the log scan, and the Q8 configuration read. THE Implementing agent SHALL make no keyed request, no Cognito or DynamoDB call, and no Live check on `beta`.
9. **On failure (B9).** IF any beta check fails, THEN THE Implementing agent SHALL stop and report with the execution ID, the stack status, the alarm states, and the filtered log lines. IT SHALL make no corrective push to `beta` and start no new `test` cycle without the Owner, and SHALL leave `beta` as the pipeline and CodeDeploy left it.
10. **Record (B10).** THE Implementing agent SHALL write the beta results in the Record, commit it on `dev`, and push `dev` only.

### Requirement 21: Spin-off issue for the `PutItem` race

**User Story:** As the owner, I want the lost-update race in `createInDynamo` filed as its own GitHub issue, so that it is tracked without widening this spec (Q10, Q11).

#### Acceptance Criteria

1. DURING task execution, not during planning, THE Implementing agent SHALL submit one issue with `gh issue create --repo 63Klabs/atlantis-mcp --title <title> --body-file <file>`, as the logged-in `gh` user, with no labels and no assignee.
2. BEFORE submitting, THE Implementing agent SHALL run `gh auth status` and `git remote -v` as No-stage commands and confirm that the `github` remote is `https://github.com/63Klabs/atlantis-mcp`.
3. THE title SHALL be `Rate limiter: first requests in a window can overwrite each other's count`, and the body SHALL be the Markdown body drafted in PLAN.md Section 6.9 (sections Summary, Where, Impact, Suggested fix, Context), written to a file under `mktemp -d` that is deleted afterwards.
4. THE title and body SHALL contain no Stage file value, no part of `AGENT_TEST_EMAIL`, and no stage resource name, and SHALL pass the two-command scan of Requirement 17.1 and 17.2 (run against the body file and the title) before submission.
5. THE Implementing agent SHALL create the issue once. IF `gh` fails, is not logged in, or the sandbox blocks it, THEN it SHALL NOT retry another way, and SHALL list the issue, with the drafted title and body, as a human task (Requirement 22.4).
6. THE Implementing agent SHALL record the issue URL in the Record and the final report.

### Requirement 22: Verification record and human tasks

**User Story:** As the owner, I want one file that shows what the agent proved and lists what I still need to do, so that I can promote the change to prod with confidence.

#### Acceptance Criteria

1. THE Record SHALL contain: the local red-then-green evidence (Requirement 9.1 and 9.2); the Local baseline; any deleted tests and where their coverage went (Requirement 9.4); for each push to `test` and `beta`, the commit SHAs, execution IDs, start and end times, durations, stage and phase statuses, and the filtered log lines; the stage check results (status codes, header numbers, log scan results, the Q8 numbers); the Live check result or the reason it was skipped or blocked; the beta stack status and alarm states; the documentation check (Requirement 10.6); the spin-off issue URL; and every deviation from these requirements with its reason.
2. THE Record SHALL follow Requirement 13 and SHALL contain no Stage file value and no part of `AGENT_TEST_EMAIL`. Agent users SHALL be named "agent user N".
3. A stop under Requirements 14.5, 16.2, 16.4, 16.9, 19.1 to 19.5, 19.9, 20.1, 20.9, or 21.5 SHALL end the run with a report that names the step, the evidence, and the decision the Owner must make.
4. THE Record SHALL list these Owner tasks as unchecked boxes, each with its reason (PLAN.md Section 6.8): push `dev`, `test`, or `beta` if the sandbox refused `git push`; any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, if the Owner wants one (with the safe manual form: the header and URL in a curl config read from stdin); the Live check, only if the agent skipped it or Kiro's command guard blocked it, on a user the Owner controls, restored or removed afterwards; removal of any Agent user or Users record the agent could not remove, by index `n`; the deployed-state check on prod (`lambda get-function-configuration` for the `MCP_*_RATE_*` keys); promotion to `main` and pushing `main` to GitHub; the decision after a `beta` failure or rollback; any AWS write found to be needed beyond Requirements 12.4 and 12.5 (none is planned); submitting the spin-off issue if `gh` could not; and the `TODO.md` update for this item (`TODO.md:13`), with suggested wording, because the file holds the Owner's uncommitted edits.
5. A human task that is not done SHALL NOT block completion of `tasks.md`.
6. AFTER the beta loop, THE Implementing agent SHALL commit the Record, `CHANGELOG.md` (Requirement 11), and this spec's documents on `dev` and push `dev` only.

### Requirement 23: Scope boundaries

**User Story:** As the owner, I want the boundaries stated, so that this spec does not change infrastructure or absorb other work (PLAN.md Sections 5 and 7).

#### Acceptance Criteria

1. THE System SHALL change files only in: `application-infrastructure/src/lambda/layers/tier-common/` (the Shared module, its tests, and `package.json`'s description); `read-function/utils/rate-limiter.js`, `read-function/utils/tier-common.js`, and the Read function tests in Requirement 9; `auth-function/services/profile.js`, `auth-function/utils/tier-common.js`, `auth-function/utils/window-calculator.js` (deleted), and the Auth function tests in Requirement 9; `application-infrastructure/template.yml` (Requirement 8.1 only); the documents in Requirement 10; `CHANGELOG.md`; and this spec directory.
2. THE System SHALL NOT change `buildspec.yml`, `buildspec-postdeploy.yml`, `template-openapi-spec.yml`, any IAM policy, the pipeline, any upstream Atlantis template, either function's `config/settings.js`, `auth-resolver.js`, `read-function/index.js`, or `src/static/settings.json`.
3. Out of scope: validation and consolidation of the rate-limit settings (the `TODO.md` Future item), the `PutItem` race fix itself (Requirement 21), a PostDeploy verifier check of `Remaining <= Limit`, the window boundary instant, the `decrementInDynamo` race on a deleted item, and any change to prod.
4. THE System SHALL NOT edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, or any other spec directory, and SHALL create no GitHub issue other than the one in Requirement 21.

## Open points for the owner

None. R1 to R4 were answered on 2026-12-12 and are recorded under "Decisions carried forward from PLAN.md".

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
9972c650dd14 708dc7a93269 69b74024d8cb 4954ed9e5abf ebcb7f4b207b 9bef7a8e342e e653bb7bc5b3 307bfc975751
3019f1e6d957 893843a7ff4f 9eeaab635ee4 3a2069264fe9 3e430d841d3f bb3480075eb6 d9c15fd1f7bc 13762b958533
587625cdddbf 101cce5b2931 f66de294a166 7d3089a08f1a 58a2689988f8 a30ac0ae398b 0b33767ae1d7 2204e09fe124
cc9c20f9b7d0 5e097efdd87a 04136ab240f7 dcb96739db02 26515ac284f7 b025b65fe9c4 f9739d02bf13 f1479cb5fcac
83705b45eb2a ef73d7d745fc a1dcfc9cabf3 e5657dd70c2b acfc1d0d0d8b 9a075c03ea1b cd953e3daeed 8ed7de212d10
5e94b55b10ec 2ed6290085eb 4228b960b952 08ee18470902 2b18138a4574 91459622516d 3f5c6c23b189 6ae20b5249dd
6ad274d80a3f b0c429cb1200 a7318e9fb4a5 54b8da4fb33b 00b6c6f3bd8d d75861197b74 e270f61f21ae 4eed4e3f9e75
d93761309682 fd4a92bfd1ca bda745d5e4cf d6217c57045f 443996d2806c 61e4977b7c44 1fbcff19f423 a40d256e763f
8581940a908d 98771e1e9771 db0a3b583359
-->
