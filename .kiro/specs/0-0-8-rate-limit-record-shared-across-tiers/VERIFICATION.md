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

(Filled in at task 16.)

## Beta stage

(Filled in at task 18.)

## Deviations

1. **Command shapes.** The runbook functions of design.md R0 to R10 are wrapped in the function contract of [AGENT-DEPLOY.md](AGENT-DEPLOY.md), because Kiro approves a command only when every part matches an allow rule. Behavior, authority, and secret handling are unchanged.
2. **A pre-existing intermittent failure, not caused by this change.** `read-function/tests/unit/utils/naming-validation-property.test.js` ("Property 15: S3 bucket round-trip with hyphenated components", Pattern 3) failed once in the first full `read-function` run and once in 40 reruns of that file alone (seed `-1585084864`, counterexample `["a-a","a","b","an"]`, `Expected: "pattern3"`, `Received: null`). It passed in six more reruns and in the next full run. It imports only `utils/naming-rules` and `utils/schema-validator`, which this change does not touch, and the file was last changed in `25f490a`. It could fail a Build stage at random; the plan allows one empty-commit re-run for a flake (task 13.6). Not fixed here (Requirement 23).
3. **Wording.** `rate-window.js` and the property test describe the old window helper without naming it, so the checkpoint `grep` for `nextIntervalInMinutes` prints nothing.

## Owner tasks

- [ ] Push `dev`, `test`, or `beta` with the commands in this Record, if the sandbox refused `git push`; then let an agent resume at task 13.3 or 17.2. Reason: the agent is not allowed to push in that case.
- [ ] Any request with `TEST_MCP_API_KEY` or `BETA_MCP_API_KEY`, if wanted. Reason: the agent never uses those keys (Requirement 12.7). Safe manual form: put the header and URL in a curl config read from stdin (`curl --config -`).
- [ ] The Live check, only if the agent skipped it or Kiro's command guard blocked it, on a user the Owner controls, restored or removed afterwards. Reason: it needs a Cognito user and a Users record change.
- [ ] Remove any Agent user or Users record the agent could not remove, by index `n` (find it by the plus address in the Owner's mailbox). Reason: cleanup stops when the Guard fails.
- [ ] Check the deployed rate-limit settings on prod (`lambda get-function-configuration` for the eight `MCP_*_RATE_*` keys on both functions). Reason: the agent makes no call against prod.
- [ ] Promote to `main` and push `main` to GitHub. Reason: Requirement 12.2 forbids the agent from pushing `main` or the `github` remote.
- [ ] Decide what to do after a `beta` failure or rollback, if one happened. Reason: the agent makes no corrective push to `beta`.
- [ ] Any AWS write found to be needed beyond Requirements 12.4 and 12.5 (none is planned).
- [ ] Submit the spin-off issue, if `gh` could not. Reason: the agent does not retry another way.
- [ ] Update `TODO.md:13` for this item. Reason: the file holds the Owner's uncommitted edits. Suggested wording: `- [x] Rate-limit record shared across tiers (0-0-8-rate-limit-record-shared-across-tiers): fixed in v0.0.8; the PutItem race is tracked in https://github.com/63Klabs/atlantis-mcp/issues/27`.
- [ ] Optional: reword `docs/developer/gradual-deployment.md:82` as noted under "Documentation check". Reason: the page is outside this spec's file list.
