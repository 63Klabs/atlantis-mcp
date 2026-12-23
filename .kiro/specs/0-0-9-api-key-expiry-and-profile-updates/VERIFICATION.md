# Verification record: 0-0-9 API key expiry and profile updates

Record for [requirements.md](requirements.md) Requirement 19.6 and [design.md](design.md) (Testing Strategy, Record). It holds no key, hash, token, password, account ID, or email. Commit hashes are the short form of local commits.

## Summary

| Item | State |
|------|-------|
| Spec | `0-0-9-api-key-expiry-and-profile-updates` |
| Starting state | Branch `dev`, HEAD `9db956f`. No modified files from outside this spec. Only this spec's `tasks.md` and `tasks.meta.json` were untracked |
| Baseline (task 1.2, before any edit) | All five packages passed, ESLint exit 0 (counts in the Local gate table) |
| Local gate (task 10.3) | Passed at `cfbd3ec`, all five packages, ESLint exit 0 in each, loaders identical (see Local gate) |
| Manual checks M1 to M13 | Run by the Owner on `test` on 2026-12-23 (19:45Z to 21:26Z) against `5c65db0`. All 13 passed; every earlier FAIL row was a setup or procedure problem, none a product failure (see Manual checks) |

### Commits so far

| Hash | Content |
|------|---------|
| `194b533` | Layer (`key-expiry.js`, `resolveTierTimeline`) and loaders |
| `ef38374` | Read function |
| `9e39cde` | Auth function |
| `2262139` | Static site |
| `a99bc0b` | OpenAPI spec and documentation |
| `25d7c40` | Manual verification procedure and record skeleton |
| `cfbd3ec` | Fix for a flaky CP14 property test (found by the gate) |

The commits for the manual procedure (task 9.4) and for the changelog, TODO, and gate record (task 10.5) are added when made.

### Existing tests changed or updated

Read function (task 4.5):

- `tests/property/auth-resolver.property.test.js`: mocked records carry an active `keyExpiresAt`.
- `tests/property/ttl-refresh.property.test.js`: active `keyExpiresAt`, `nowMs` passed, exact `ttl` expectation.
- `tests/property/key-regeneration.property.test.js`: `keyExpiresAt` built with `computeKeyExpiresAt`.
- `tests/property/auth-resolver-preservation.property.test.js` and `tests/property/effective-tier-delegation.property.test.js`: needed no change.
- `tests/unit/utils/auth-resolver.test.js`: projection assertion lists nine names; records carry a fixed `keyExpiresAt`.
- `tests/unit/architecture/users-table-access.test.js`: `READ_ATTRIBUTES` has nine names, new P7, mocks `cache-data`.
- `tests/index.test.js`: updated for the key-expiry decision.

Auth function (tasks 5.6 and 5.7):

- `profile-service.test.js`: "`tierExpiresAt` in the past" now expects `null` and `nextTier` `null`.
- `voucher-redeem-service.test.js`: five-key response; `ttl` computed with `computeAccountTtl`.
- `key-regenerate-response.property.test.js`: field set is `['apiKey', 'createdAt', 'keyExpiresAt', 'message']`.
- `profile-response.property.test.js` and `profile-response-structure.property.test.js`: the response has ten fields.
- `voucher-redeem-response.property.test.js`: five-field response.

## Local gate

Baseline counts come from task 1.2 (before any edit). The "After" columns and the tested commit are filled in task 10.3. Commands and timeouts are in design.md, Testing Strategy, Local gate.

| Package | Baseline suites | Baseline tests | Baseline ESLint | After: `Test Suites:` | After: `Tests:` | After: ESLint | Commit tested |
|---------|-----------------|----------------|-----------------|-----------------------|-----------------|---------------|---------------|
| `src/lambda/layers/tier-common` | 5 | 277 | exit 0 | `Test Suites: 10 passed, 10 total` | `Tests:       378 passed, 378 total` | exit 0 | `cfbd3ec` |
| `src/lambda/read-function` | 203 | 2441 (1 snapshot) | exit 0 | `Test Suites: 205 passed, 205 total` | `Tests:       2495 passed, 2495 total` (`Snapshots:   1 passed, 1 total`) | exit 0 | `cfbd3ec` |
| `src/lambda/auth-function` | 46 | 559 | exit 0 | `Test Suites: 47 passed, 47 total` | `Tests:       650 passed, 650 total` | exit 0 | `cfbd3ec` |
| `src/lambda/cleanup-function` | 2 | 18 | exit 0 | `Test Suites: 2 passed, 2 total` | `Tests:       18 passed, 18 total` | exit 0 | `cfbd3ec` |
| `src/static` | 15 | 312 | exit 0 | `Test Suites: 19 passed, 19 total` | `Tests:       378 passed, 378 total` | exit 0 | `cfbd3ec` |

Tested commit `cfbd3ec` (HEAD of local `dev`). The working tree also held uncommitted changes to `CHANGELOG.md` and `TODO.md` (documentation only, tasks 10.1 and 10.2) and this spec's `tasks.md`, `tasks.meta.json`, and `VERIFICATION.md`; none is code or a test.

First gate run (at `25d7c40`): every package passed except `src/static`, where `tests/profile/profile-dates-property.jest.mjs` (CP14) failed once (`Tests: 1 failed, 377 passed, 378 total`). Cause: a test defect. `fc.date` in `src/static`'s fast-check 4.9.0 can draw an Invalid Date unless `noInvalidDate: true` is set, and `toISOString()` then throws `RangeError: Invalid time value`. The test draws a random seed each run, so it failed in one full run, passed on the next single run, and failed again on a rerun with seed `466994552`. The product code was not at fault. The fix (commit `cfbd3ec`) adds `noInvalidDate: true`; the same seed now passes, and 25 further runs of the file passed. `lambda/*` packages use fast-check 3.23.2, where the option defaults to on, so they are not affected. The whole gate was then rerun at `cfbd3ec`, which gave the counts above.

| Check | Result |
|-------|--------|
| Jest processes before and after each run | 0 before and 0 after, for each of the five packages (`ps aux \| grep -E "jest\|node.*test" \| grep -v grep \| wc -l`) |
| `cmp` of the two `utils/tier-common.js` loaders (read-function and auth-function) | Identical (exit 0) |

## Manual checks

Outcome is `pass` or `fail`, from `MANUAL-RESULTS.md`. For a failure, the follow-up the Owner chose. Filled in task 12.1.

| # | Check | Outcome | Follow-up (failures only) |
|---|-------|---------|---------------------------|
| M1 | A valid key keeps its tier right after the deploy (IAM ordering) | pass | None. Passed at 20:17:56Z: HTTP 200, `X-MCP-Auth-Status` absent (not `degraded`), `X-RateLimit-Limit` 100, equal to `MCP_REGISTERED_RATE_LIMIT` (tier kept). Earlier FAIL rows: item 2 below |
| M2 | `X-MCP-Key-Expires` on a 200 and on a 429 | pass | None |
| M3 | An expired key is refused and `ttl` is unchanged | pass | None |
| M4 | A legacy item works until the Grace date | pass | None. Accepted with HTTP 429 (the M2 rate limit, after the key was accepted), as Deviation 5 allows. Item 6 below |
| M5 | Profile page: key dates, notices, and the upgrade section | pass | None. M5a to M5f all confirmed by the tester. Earlier FAIL row: item 3 below |
| M6 | Regenerating after expiry | pass | None |
| M7 | Voucher redemption leaves the key expiry alone | pass | None. Rerun with `paid` for 60 days passed at 21:13:11Z and 21:14:53Z. Earlier FAIL rows: items 4 and 5 below |
| M8 | Administrator-set temporary password | pass | None |
| M9 | Administrator reset | pass | None |
| M10 | R2: is `custom:tier` in the ID token? | pass | None. Recorded as a NOTE (Deviation 8); answer below |
| M11 | R3: `AuthSessionValidity` | pass | None. Recorded as a NOTE (Deviation 8); value below |
| M12 | Profile sign-in renews `ttl` | pass | None |
| M13 | Cleanup: delete the test users and their records | pass | None. Both test users gone from Cognito, both users' Users items gone (email-index count 0), user A's item gone by key, and both test vouchers gone |

| Open question | Answer |
|---------------|--------|
| R2 (M10): `custom:tier` present in the ID token | Yes, present (NOTE `yes` at 21:24:09Z) |
| R3 (M11): `AuthSessionValidity` value | 3 (minutes) (NOTE `3` at 21:24:33Z) |

Times are UTC on 2026-12-23. `MANUAL-RESULTS.md` also holds FAIL rows from earlier attempts. The Owner and the orchestrator reviewed each one; none was a product failure, so no follow-up was needed:

1. **Step 0, 19:45 and 19:47.** Both rows failed before the test users were registered and confirmed (setup not finished). Step 0 passed at 19:59 and 20:17.
2. **M1, 20:00, 20:04, and 20:05** (`wanted 200, got 307`). `API_BASE` in `.env.sh` had no `https://`, so curl sent `http://` and CloudFront answered the POST with a 307 redirect to HTTPS. The request never reached the API. The "M1 no degraded auth status" PASS rows at the same times are void, because there was no response from the Read function. The Owner added `https://`, and M1 passed at 20:17:56Z.
3. **M5a, 20:52** (tester answered no). The page showed Issued 12/31/2019 and Expires 1/30/2027. The stored values are `2020-01-01T00:00:00Z` and the Grace date `2027-01-31T00:00:00Z`. The page uses the browser's local time zone, which is west of UTC, so the page was correct; the question had stated the UTC dates. M5a passed at 20:54:16Z after the explanation.
4. **M7 "page redraws with the tier and the next tier", 21:00** (tester answered no, because "Then:" showed Registered). The setup gave `paid` 20 days and the `private` voucher 30 days. A remembered tier that ends at or before the new tier's end cannot be restored (Design 1.2), so "Then: Registered" was correct. The Owner chose to rerun M7 with `paid` for 60 days. It passed at 21:13:11Z ("Then: Paid until" about 60 days ahead, Tier ends about 30 days ahead, Upgrade hidden).
5. **M7 "remembered paid outlasts private", 21:12.** The script's `get_fields` did not project `fallbackExpiresAt` (script bug). Fixed in `MANUAL.md`; the check passed at 21:14:53Z.
6. **M4, 20:49:53** (not a FAIL row). M4 passed with HTTP 429, the rate limit left by M2 after the key was accepted, which `MANUAL.md` allows (Deviation 5).

## Deviations

1. **Results layout.** `MANUAL.md` uses the `manual-cli-tests` skill's `.manual-results/` and `MANUAL-RESULTS.md` in place of the design's `results/`.
2. **`check` helper.** It takes a description argument.
3. **Read-prompt blocks.** Each block ends with the question, so M6 to M9 are split into several blocks.
4. **"Then:" lines for a voucher over `paid`.** They are checked in M7, not M5.
5. **M2 burst.** It uses test user A's rate-limit window, so M4 accepts 200 or 429.
6. **Test users.** Two: A for M1 to M7 and M12, B for M8 and M9.
7. **Tools.** GNU `date` and `curl -K -` are required. M4 skips with a NOTE after the Grace date.
8. **M10 and M11.** They record NOTE outcomes. The API client allows only SRP, and profile, regenerate, and redeem need a browser token.
9. **Task 5.5, `recordProfileSignIn`.** `TierCommon.renewAccountTtl` is called inside the `try` (the design has it outside), so the function never throws.
10. **Task 6.3.** `#admin-reset-info` is after the `<noscript>` note in `#request-step`, because an existing SDK-gate test requires the `<noscript>` directly after `#reset-error`.
11. **Task 8.2.** `PRIVACY.md` keeps the first three sentences of the paragraph. Only the 180-day sentences are replaced.
12. **Task 8.4.** It also edited `docs/admin-ops/voucher-management.md` and `docs/developer/post-deploy-verification.md`, which held stale lifetime statements.
13. **OpenAPI `ProfileResponse`.** All ten fields are listed as required, and `nextTier` is nullable without `null` in the enum.
14. **`API_BASE` check (task 12.1, from the M1 run).** The Setup block now rejects an `API_BASE` that lacks `https://`, ends with `/`, or points at `execute-api`. The `API_BASE` row in the variable table and `env.sh.example` now say it is the HTTPS site origin with no trailing slash.
15. **Printed outcomes and M1 status check (task 12.1).** `record` now prints every outcome as well as appending it, so `check`, the status-code helper, and `confirm` no longer print their own lines. "M1 no degraded auth status" now fails when the HTTP status is not 200, since only a 200 reaches the Read function.
16. **M5a dates (task 12.1).** The M5a question now prints the expected Issued and Expires dates in the shell's local time zone, as the page shows them.
17. **M7 setup and checks (task 12.1).** `paid` is set for 60 days, so it outlasts the 30-day `private` voucher and "Then: Paid until" is expected. `get_fields` projects `fallbackExpiresAt`, and a new check "M7 remembered paid outlasts private" compares it with `tierExpiresAt`. Every voucher code a run creates is kept in `VOUCHER_CODES`, and M13 deletes all of them.
18. **Empty key expiry notice shown on the profile page (task 14).** Found by the Owner on `test` after M5: under Expires, `#key-expiry-notice` showed as an empty warning box when there was no notice. Cause: in `public/css/index.css`, `.alert-warning { display: block; }` comes after `.alert { display: none; }` with the same specificity, so a warning alert shows without `visible`, and `updateKeyNotice` toggled only `visible`. Fix in `public/profile/index.html` only: the notice has the `hidden` class in the markup, and `updateKeyNotice` removes `hidden` when it sets text and adds it when the text is empty (it still toggles `visible`). `index.css` is unchanged because the `<noscript>` notes and the password note rely on `.alert-warning` showing. The other alerts on the login and forgot-password pages (`#new-password-info`, `#admin-reset-info`, `#confirm-info`, `#login-error`, `#resend-status`) are `alert-info`, `alert-error`, or plain `alert`, which stay hidden until the page adds `visible` together with text (`#new-password-info` has fixed text in the markup), so none can show empty. `tests/profile/profile-display.jest.mjs` now asserts `hidden` for each notice case and checks with `getComputedStyle` and `index.css` loaded that the empty notice is `display: none`. Not yet deployed to `test`.

## Owner tasks

These are outside the agents' authority (W1). The first one was done by an agent under W2 (task 13). The Owner did the second and third on 2026-12-23. The others are not done.

- [x] Push `dev` and promote it to `test`; wait for the pipeline to finish. Reason: agents never push, merge, or deploy (W1, Requirement 22.4). Done by task 13 under W2, approved by the Owner: execution `5d000f9d-9af7-4b11-b93a-b01c6ce321a3`, SHA `5c65db0`, `Succeeded` (see "Agent-deploy run on `test`").
- [x] Create `.env.sh` from `env.sh.example` and run `MANUAL.md` on `test`, starting with M1 right after the deploy. Reason: the checks need a deployed stack, AWS credentials, and a browser sign-in. M1 must run first to catch the IAM ordering problem on the Read function's Users table permission. Done 2026-12-23: M1 to M13 passed (see Manual checks).
- [x] Report the run to an agent so it can do task 12, and choose a follow-up for any failed check. Reason: the Record needs the outcomes, and only the Owner decides what to do about a failure. Done 2026-12-23: the Owner reviewed every FAIL row with the orchestrator and chose the M7 rerun with `paid` for 60 days; no product failure needed a follow-up.
- [ ] Replace `Mcp_PostDeployTestVerifyApiKey` on each stage before its key expires (a legacy key expires on the later of its creation + 120 days and `2027-01-31`), with the steps in `docs/admin-ops/post-deploy-verification.md`. Reason: it is an SSM SecureString per stage that holds a real key, and agents make no AWS calls.
- [ ] Before release: date the CHANGELOG heading and run the prepare-release skill, which now checks that the Grace date is at least 30 days after the release date. Reason: release dates and release preparation belong to the Owner.
- [ ] Promote to `beta` and `main`, and tell users with existing keys about the Grace date. Reason: promotion is a deployment decision, and notifying users is outside the repository.

## Agent-deploy run on `test`

Task 13, under W2. The Run file is [agent-run.json](agent-run.json).

### Summary

| Item | Value |
|------|-------|
| Kit version | `1.0.0` |
| Policy | `agent-run-policy @1` |
| Run ID | `20261223t180328z` |
| Spec | `0-0-9-api-key-expiry-and-profile-updates` |
| Identity kind | `test`: agent role (`AgentReadOnly`). `beta`: agent role (`AgentReadOnly`). No transition mode |
| Started (UTC) | `2026-12-23T18:03:28Z` |
| Finished (UTC) | `2026-12-23T19:16:00Z` (task 13.5, Record written). First stop at `2026-12-23T18:20:05Z` (DF2); resumed for the corrective push, whose execution ended `Succeeded` at `2026-12-23T19:10:02Z` |
| Outcome | `complete`: `test` deployed and checked; `beta` not in scope. Task 13.3 redone with corrective push 1 of 1 (`5c65db0`): `test` execution `5d000f9d-9af7-4b11-b93a-b01c6ce321a3` `Succeeded`, every action `Succeeded`. Task 13.4 read-only checks passed at `2026-12-23T19:12:03Z` to `2026-12-23T19:12:21Z` (`discover` `http=200`, `deployed sha: match`, 0 in ALARM, `UPDATE_COMPLETE`). The first push (`9e05687`) stopped under DF2 on a flaky Property 15 test |

The range `origin/test..dev` (`94e0f8f..19ad7e1`) holds 99 paths. Besides this spec's eight commits, it carries commits that are already on `origin/dev` or `origin/main` and belong to no spec: `12bbadb` (steering trim, 11 files under `.kiro/steering/`) and the Dependabot bumps merged into `main` (the `package.json` and `package-lock.json` files of the Lambda packages, layers, `src/static`, and `tests/*`). The `rideAlong` list names each of them. `ad local ride-along origin/test dev` printed `ride-along ok`.

### Preflight

Run at `2026-12-23T18:04:28Z`. No `STOP` and no `WARN`.

```text
ok    kit 1.0.0 checksum, manifest agent-deploy@1
ok    tools bash 5.2 node 24 aws 2 git 2.43 curl 8.5 python3 3.12
ok    kiro version not read
ok    .env-test mode 0600 ignored names match
ok    .env-beta mode 0600 ignored names match
ok    agent environment holds no manifest variable
ok    rule snippet installed (54 rules)
ok    hook enabled mode enforce
ok    refs on dev; dev ahead 8; test level with origin/test; beta level with origin/beta
ok    test account check
ok    test names: 19 exist
ok    test templates: pipeline@2: template pipeline v2.0.25; network@0.2: template network v0.2.0; storage-s3-oac-for-cloudfront@0.2: template storage-s3-oac-for-cloudfront v0.2.0
ok    test secrets: 2 resolved
ok    test probe: 14 reads ok, 13 writes denied
ok    test identity: AgentReadOnly role
ok    test idle
ok    beta account check
ok    beta names: 19 exist
ok    beta templates: pipeline@2: template pipeline v2.0.25; network@0.2: template network v0.2.0; storage-s3-oac-for-cloudfront@0.2: template storage-s3-oac-for-cloudfront v0.2.0
ok    beta secrets: 1 resolved
ok    beta probe: 14 reads ok, 13 writes denied
ok    beta identity: AgentReadOnly role
ok    beta idle
ok    extensions: none changed
```

DF decisions in force (from the Run file, applied without asking, `agent-run-policy §11`):

| ID | Question | Default |
|----|----------|---------|
| DF1 | The `test` pipeline is busy when `prepush` runs | Run `ad test idle` once, then `prepush` again. Still busy is a stop |
| DF2 | Build or PostDeploy fails on `test` | Record `build-failure` and `build-lines`, make no corrective push, stop, and list the fix as an Owner task |
| DF3 | `ad test request discover` returns a status other than 200 | Record it, send no second request, continue with the read-only checks |
| DF4 | A local gate failure is in `knownFlakes` | Rerun the file alone with its seed, as the skill says |

### Local gate

#### Task 13.2 (before the first push)

`ad local gate all TEST`, finished at `2026-12-23T18:08:02Z`, on `dev` at `19ad7e1` with the uncommitted spec files `agent-run.json`, `tasks.md`, and `VERIFICATION.md` (no code or test). It printed `gate ok`. No failure, so no `flake re-run` line and no DF4 rerun. The spec names only `TEST`, so `PROD` was not run.

| Package | Environment | Lint exit | Test Suites | Tests | Jest exit | Jest processes before and after |
|---------|-------------|-----------|-------------|-------|-----------|---------------------------------|
| `application-infrastructure/build-scripts` (python-unittest) | TEST | not run (no lint step for this kind) | `Ran 127 tests in 0.577s`, `OK` | 127 | `unittest exit=0` | not counted (no Jest) |
| `application-infrastructure/tests/repo-checks` | TEST | `0` | `Test Suites: 27 passed, 27 total` | `Tests:       1372 passed, 1372 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/auth-function` | TEST | `0` | `Test Suites: 47 passed, 47 total` | `Tests:       650 passed, 650 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/cleanup-function` | TEST | `0` | `Test Suites: 2 passed, 2 total` | `Tests:       18 passed, 18 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/doc-indexer` | TEST | `0` | `Test Suites: 36 passed, 36 total` | `Tests:       561 passed, 561 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/read-function` | TEST | `0` | `Test Suites: 205 passed, 205 total` | `Tests:       2495 passed, 2495 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/s3-vectors-provisioner` | TEST | `0` | `Test Suites: 2 passed, 2 total` | `Tests:       36 passed, 36 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/doc-ai-common` | TEST | `0` | `Test Suites: 12 passed, 12 total` | `Tests:       247 passed, 247 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/search-common` | TEST | `0` | `Test Suites: 3 passed, 3 total` | `Tests:       40 passed, 40 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/tier-common` | TEST | `0` | `Test Suites: 10 passed, 10 total` | `Tests:       378 passed, 378 total` | `0` | `0` and `0` |

`application-infrastructure/src/static` is not a gate package in the Manifest, so `ad local gate` does not run it. Its last full run is the task 10.3 gate at `cfbd3ec` (`Test Suites: 19 passed, 19 total`, `Tests:       378 passed, 378 total`, ESLint exit 0). `git diff --name-only cfbd3ec..19ad7e1` lists only `CHANGELOG.md`, `TODO.md`, and this spec's `VERIFICATION.md` and `tasks.md`, so that result still covers the code pushed to `test`.

#### Task 13.6 (before the corrective push)

`ad local gate all TEST`, finished by `2026-12-23T18:55:21Z`, on `dev` at `9e05687` with the uncommitted Property 15 generator fix and the spec files `agent-run.json`, `tasks.md`, and `VERIFICATION.md`. It printed `gate ok`. No failure, so no `flake re-run` line and no DF4 rerun. The spec names only `TEST`, so `PROD` was not run.

| Package | Environment | Lint exit | Test Suites | Tests | Jest exit | Jest processes before and after |
|---------|-------------|-----------|-------------|-------|-----------|---------------------------------|
| `application-infrastructure/build-scripts` (python-unittest) | TEST | not run (no lint step for this kind) | `Ran 127 tests in 0.574s`, `OK` | 127 | `unittest exit=0` | not counted (no Jest) |
| `application-infrastructure/tests/repo-checks` | TEST | `0` | `Test Suites: 27 passed, 27 total` | `Tests:       1372 passed, 1372 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/auth-function` | TEST | `0` | `Test Suites: 47 passed, 47 total` | `Tests:       650 passed, 650 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/cleanup-function` | TEST | `0` | `Test Suites: 2 passed, 2 total` | `Tests:       18 passed, 18 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/doc-indexer` | TEST | `0` | `Test Suites: 36 passed, 36 total` | `Tests:       561 passed, 561 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/read-function` | TEST | `0` | `Test Suites: 205 passed, 205 total` | `Tests:       2495 passed, 2495 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/s3-vectors-provisioner` | TEST | `0` | `Test Suites: 2 passed, 2 total` | `Tests:       36 passed, 36 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/doc-ai-common` | TEST | `0` | `Test Suites: 12 passed, 12 total` | `Tests:       247 passed, 247 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/search-common` | TEST | `0` | `Test Suites: 3 passed, 3 total` | `Tests:       40 passed, 40 total` | `0` | `0` and `0` |
| `application-infrastructure/src/lambda/layers/tier-common` | TEST | `0` | `Test Suites: 10 passed, 10 total` | `Tests:       378 passed, 378 total` | `0` | `0` and `0` |

`application-infrastructure/src/static` is not a gate package, and task 13.6 changed no file under it, so the task 10.3 result still covers it.

### Stage `test`

#### First push (`9e05687`)

`ad test prepush dev` printed `idle` and `prepush ok` (the last five executions listed were all `Succeeded`, the newest at `2026-12-22T00:40:50Z`), so DF1 did not apply. Then `git push origin dev` (`9db956f..9e05687`) and `git push origin dev:test` (`94e0f8f..9e05687`), each in its own call, neither forced.

| Item | Value |
|------|-------|
| Commit SHA pushed | `9e05687e1d6024c4fec3c357559cfd300fc5d6da` |
| Push time (UTC) | `2026-12-23T18:09:44Z` (recorded right after `git push origin dev:test` returned) |
| Execution ID | `5929c19c-4533-4602-b869-7b116d556eb2` |
| Execution start (UTC) | `2026-12-23T18:09:48Z` |
| Execution status | `Failed` (poll at `2026-12-23T18:19:23Z`; nine earlier polls from `2026-12-23T18:10:19Z` printed `InProgress`) |
| Source action (`ApplicationSource`) | `Succeeded`, started `2026-12-23T18:09:48Z`, updated `2026-12-23T18:09:51Z` |
| Build action (`PackageExport`) | `Failed`, started `2026-12-23T18:09:52Z`, updated `2026-12-23T18:18:32Z`. CodeBuild build `918a1370-a47f-4dda-a607-a0dac32237d8` |
| PostDeploy action | not run: the execution ended at Build. `ad test build-lines ... PostDeploy` printed `STOP: no PostDeploy build in this execution` |
| Stack status | not run: the Run stopped under DF2 before task 13.4 |
| Build lines | 22 lines kept from the Build log; Test Suites and Tests lines below |
| Alarms | not run: the Run stopped under DF2 before task 13.4 |
| Corrective pushes used | 0 of 1 (cap raised from 0 to 1 in task 13.6) |

`ad` masks the Stage name in log lines, so the word `test` inside paths and script names prints as `${STAGE_ID}` (for example `${STAGE_ID}s/unit/...` is `tests/unit/...`). The lines below are copied as printed.

Build lines (`ad test build-lines 5929c19c-4533-4602-b869-7b116d556eb2 Build`), `Test Suites:` and `Tests:` lines per package in the order printed:

| Package (from the `Processing function:` line before it) | Test Suites | Tests |
|----------------------------------------------------------|-------------|-------|
| `application-infrastructure/tests/repo-checks` (first block, before any `Processing function:` line) | `Test Suites: 27 passed, 27 total` | `Tests:       1372 passed, 1372 total` |
| `application-infrastructure/src/lambda/auth-function/` | `Test Suites: 47 passed, 47 total` | `Tests:       650 passed, 650 total` |
| `application-infrastructure/src/lambda/cleanup-function/` | `Test Suites: 2 passed, 2 total` | `Tests:       18 passed, 18 total` |
| `application-infrastructure/src/lambda/doc-indexer/` | `Test Suites: 36 passed, 36 total` | `Tests:       561 passed, 561 total` |
| `application-infrastructure/src/lambda/read-function/` | `Test Suites: 1 failed, 204 passed, 205 total` | `Tests:       1 failed, 2494 passed, 2495 total` |

The build stopped in `read-function`, so the later packages (`s3-vectors-provisioner` and the layers) printed no test lines. The first block is attributed to `tests/repo-checks` because its counts match that package's local gate row; the log itself prints no package name for it.

Failure context (`ad test build-failure 5929c19c-4533-4602-b869-7b116d556eb2 Build`), first error, as printed:

```text
FAIL ${STAGE_ID}s/unit/utils/naming-validation-property.${STAGE_ID}.js
  ● Naming Validation - Property-Based Tests › Property 15: S3 bucket round-trip with hyphenated components (all patterns) › should round-trip S3 Pattern 3 (simple) with hyphenated components
    Property failed after 71 ${STAGE_ID}s
    { seed: -1626755859, path: "70:0:0:0:0:0:0:0:0", endOnFailure: true }
    Counterexample: ["a-a","a-a","b","an"]
    Shrunk 8 time(s)
```

The build phase then ended with `. Reason: exit status 1` from the buildspec's per-function loop.

Reading of the failure (analysis, not a fix):

- The failing file is `application-infrastructure/src/lambda/read-function/tests/unit/utils/naming-validation-property.test.js`. It is in the Manifest's `knownFlakes` list (recorded seed `-1585084864`); this run drew a different seed, `-1626755859`.
- `git log 94e0f8f..9e05687 -- <that file>` lists no commit, so this push did not change the test, and the same file passed in the task 13.2 local gate (`read-function`: `Test Suites: 205 passed, 205 total`).
- The counterexample ends with the ResourceName `an`, which is the Pattern 1 (Regional) suffix. A Pattern 3 name whose last component is `an` can be read as another pattern, so the round-trip fails. That points to the test generator (or a parser ambiguity) in `read-function`, which this spec did not change.
- DF2 applies to a pipeline failure. DF4 (rerun a known flake alone) covers only the local gate, so the agent did not rerun anything and made no corrective push (cap 0).

#### Corrective push 1 of 1 (`5c65db0`)

Redo of task 13.3 with the task 13.6 fix, approved by the Owner. `ad test prepush dev` printed `idle` and `prepush ok` (the newest execution listed was `5929c19c-4533-4602-b869-7b116d556eb2` `Failed`, the others `Succeeded`), so DF1 did not apply. Then `git push origin dev` (`9e05687..5c65db0`) and `git push origin dev:test` (`9e05687..5c65db0`), each in its own call, neither forced.

| Item | Value |
|------|-------|
| Commit SHA pushed | `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` |
| Push time (UTC) | `2026-12-23T18:56:58Z` (recorded right after `git push origin dev:test` returned) |
| Execution ID | `5d000f9d-9af7-4b11-b93a-b01c6ce321a3` (printed by `exec-for-sha` by `2026-12-23T18:57:37Z`) |
| Execution start (UTC) | `2026-12-23T18:57:05Z` |
| Execution status | `Succeeded` (poll at `2026-12-23T19:10:02Z`; twelve earlier polls from `2026-12-23T18:57:56Z` printed `InProgress`) |
| Source action (`ApplicationSource`) | `Succeeded`, started `2026-12-23T18:57:05Z`, updated `2026-12-23T18:57:08Z` |
| Build action (`PackageExport`) | `Succeeded`, started `2026-12-23T18:57:08Z`, updated `2026-12-23T19:06:20Z`. CodeBuild build `f0df9fa9-a4db-4657-9583-24e0b0535f06` |
| Deploy action (`GenerateChangeSet`) | `Succeeded`, started `2026-12-23T19:06:21Z`, updated `2026-12-23T19:06:55Z` |
| Deploy action (`ExecuteChangeSet`) | `Succeeded`, started `2026-12-23T19:06:55Z`, updated `2026-12-23T19:08:31Z` |
| PostDeploy action (`PackageExport`) | `Succeeded`, started `2026-12-23T19:08:32Z`, updated `2026-12-23T19:09:34Z`. CodeBuild build `18aed2cc-249b-4771-822e-22a47cd74762` |
| Stack status | `UPDATE_COMPLETE` (task 13.4, `ad test stack-status application`) |
| Build lines | Build: 9 `Test Suites:` and 9 `Tests:` lines, all passed (table below). PostDeploy: 3 `Test Suites:` and 3 `Tests:` lines, all passed, and the `05-verify-deployment` lines (below) |
| Alarms | 1 in OK, 0 in ALARM (`ReadLambdaVersionErrorsAlarm OK`). Deployed-SHA check: `deployed sha: match` for `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` (task 13.4, `ad test alarms <sha>`) |
| Corrective pushes used | 1 of 1 |

Build lines (`ad test build-lines 5d000f9d-9af7-4b11-b93a-b01c6ce321a3 Build`), per package in the order printed:

| Package (from the `Processing function:` or `Processing layer:` line before it) | Test Suites | Tests |
|----------------------------------------------------------------------------------|-------------|-------|
| `application-infrastructure/tests/repo-checks` (first block, before any `Processing` line) | `Test Suites: 27 passed, 27 total` | `Tests:       1372 passed, 1372 total` |
| `application-infrastructure/src/lambda/auth-function/` | `Test Suites: 47 passed, 47 total` | `Tests:       650 passed, 650 total` |
| `application-infrastructure/src/lambda/cleanup-function/` | `Test Suites: 2 passed, 2 total` | `Tests:       18 passed, 18 total` |
| `application-infrastructure/src/lambda/doc-indexer/` | `Test Suites: 36 passed, 36 total` | `Tests:       561 passed, 561 total` |
| `application-infrastructure/src/lambda/read-function/` | `Test Suites: 205 passed, 205 total` | `Tests:       2495 passed, 2495 total` |
| `application-infrastructure/src/lambda/s3-vectors-provisioner/` | `Test Suites: 2 passed, 2 total` | `Tests:       36 passed, 36 total` |
| `application-infrastructure/src/lambda/layers/doc-ai-common/` | `Test Suites: 12 passed, 12 total` | `Tests:       247 passed, 247 total` |
| `application-infrastructure/src/lambda/layers/search-common/` | `Test Suites: 3 passed, 3 total` | `Tests:       40 passed, 40 total` |
| `application-infrastructure/src/lambda/layers/tier-common/` | `Test Suites: 10 passed, 10 total` | `Tests:       378 passed, 378 total` |

The first block is attributed to `tests/repo-checks` because its counts match that package's local gate row; the log prints no package name for it. Every count matches the task 13.6 local gate.

PostDeploy lines (`ad test build-lines 5d000f9d-9af7-4b11-b93a-b01c6ce321a3 PostDeploy`), as printed. The log prints no package name for the test blocks, so they are listed in order only:

| Block | Test Suites | Tests |
|-------|-------------|-------|
| 1 | `Test Suites: 19 passed, 19 total` | `Tests:       378 passed, 378 total` |
| 2 | `Test Suites: 16 passed, 16 total` | `Tests:       953 passed, 953 total` |
| 3 | `Test Suites: 24 passed, 24 total` | `Tests:       138 passed, 138 total` |

```text
[05-verify-deployment] INFO: Core: 38 passed, 0 failed, 0 skipped. Advisory: 10 passed, 0 warned, 0 skipped
[05-verify-deployment] INFO: Outcome: passed
```

Spec checks (task 13.4), run in this order, each once, on the deployed commit `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883`. Output copied as printed:

| Check | Command | Result | Time (UTC) |
|-------|---------|--------|------------|
| Partial M1: a key from SSM is accepted after the deploy with the new IAM attributes | `ad test request discover` | `http=200 curl_exit=0`. DF3 did not apply | `2026-12-23T19:12:03Z` (printed by `ad`) |
| Alarms and deployed SHA | `ad test alarms 5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` | `deployed sha: match`; `ReadLambdaVersionErrorsAlarm OK` (1 in OK, 0 in ALARM) | between `2026-12-23T19:12:03Z` and `2026-12-23T19:12:21Z` (`ad` prints no time) |
| Application stack status | `ad test stack-status application` | `UPDATE_COMPLETE` | between `2026-12-23T19:12:03Z` and `2026-12-23T19:12:21Z` (`ad` prints no time) |

```text
2026-12-23T19:12:03Z ${STAGE_ID} discover http=200 curl_exit=0
deployed sha: match
ReadLambdaVersionErrorsAlarm OK
UPDATE_COMPLETE
```

The `discover` request shows only the HTTP status. It does not prove that the response carries the `X-MCP-Key-Expires` header, or that the key was not resolved on the `degraded` path. Those stay with M1 and M2 in [MANUAL.md](MANUAL.md), which the Owner runs.

### Carried values

| Name | Stage | Value | Written by | Time (UTC) |
|------|-------|-------|------------|------------|
| `commitSha` | none | `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` | `local commit` | task 13.6 |
| `pushedSha:test` | `test` | `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` | `test prepush` (pushed by `git push origin dev:test`) | `2026-12-23T18:56:58Z` |
| `execId:test` | `test` | `5d000f9d-9af7-4b11-b93a-b01c6ce321a3` | `test exec-for-sha` | `2026-12-23T18:57:37Z` |
| `execStart:test` | `test` | `2026-12-23T18:57:05Z` | `test exec-start` | between `2026-12-23T18:57:37Z` and `2026-12-23T18:57:56Z` |

These are the values `ad local state` printed after the corrective push. The first push's values were `commitSha` and `pushedSha:test` `9e05687e1d6024c4fec3c357559cfd300fc5d6da`, `execId:test` `5929c19c-4533-4602-b869-7b116d556eb2`, and `execStart:test` `2026-12-23T18:09:48Z` (see "Stage `test`", "First push").

### Requests

| Time (UTC) | Stage | Request ID | HTTP status | curl exit | Note |
|------------|-------|------------|-------------|-----------|------|
| `2026-12-23T19:12:03Z` | `test` | `discover` | `200` | `0` | Task 13.4, partial M1. The only request this Run sent |

Count for `test`: 1 of the hourly cap of 5 in the UTC hour starting `2026-12-23T19:00:00Z`. `ad` printed no `STOP: hourly cap`. `beta`: none sent.

### Deviations

```text
STOP: no PostDeploy build in this execution
```

- **W2: the agent pushed to `test` (Requirement 22.4 deviation).** Requirement 22.4 and the spec's Owner tasks leave every push to the Owner (W1). For task 13 the Owner approved W2: the agent pushed `dev` to `origin/dev` and `origin/test` through the agent-deploy kit, after `ad test prepush dev` printed `prepush ok`, twice in total (the first push `9e05687` and corrective push 1 of 1 `5c65db0`). No push went to `beta` or `main`, and none was forced.
- **Extra commits that rode along to `test`.** The range `origin/test..dev` held commits that belong to no spec: `12bbadb` (steering trim, 11 files under `.kiro/steering/`) and the Dependabot bumps already merged into `main` (the `package.json` and `package-lock.json` files of the Lambda packages, layers, `src/static`, and `tests/*`). They were already on `origin/dev` or `origin/main`. The Run file's `rideAlong` list names each of them, and `ad local ride-along origin/test dev` printed `ride-along ok` (see "Summary"). They were deployed to `test` with this spec's commits.
- **`src/static` is not a gate package.** The Manifest's `gate.packages` does not list `application-infrastructure/src/static`, so neither `ad local gate all TEST` run (tasks 13.2 and 13.6) tested it. It is covered by the task 10.3 gate at `cfbd3ec` (`Test Suites: 19 passed, 19 total`, `Tests:       378 passed, 378 total`, ESLint exit 0), and no later commit changed a file under it. The PostDeploy action's first test block on `test` (`Test Suites: 19 passed, 19 total`, `Tests:       378 passed, 378 total`) has the same counts.
- Task 13.3: the `test` pipeline execution `5929c19c-4533-4602-b869-7b116d556eb2` failed in the Build action (`PackageExport`) on a property test in `read-function` that is on the `knownFlakes` list. DF2 applied: the agent recorded `build-failure` and `build-lines` for Build, made no corrective push, and stopped the Run at `2026-12-23T18:20:05Z`. Task 13.4 (`request discover`, `alarms`, `stack-status`) was not run, and no request was sent. The `STOP` line above came from `build-lines ... PostDeploy` and only confirms that PostDeploy did not run.
- **Owner's decision (after the DF2 stop).** The Owner chose the first option of the DF2 Owner task (done item 4 under "Owner tasks"): fix the Property 15 generator, raise the corrective push cap to 1, and redo task 13.3 with the new commit. This became task 13.6.
- **Root cause (task 13.6).** The test generator was at fault. The parser in `read-function/utils/naming-rules.js` (`validateS3Bucket`) works as documented. The function's JSDoc gives the detection order: a name whose last segment is `an` takes the Pattern 1 (Regional) branch before any other check. With no Region before the `an`, that branch leaves `pattern` as `null` and reports `S3 bucket name ends with -an but no valid Region pattern found`. The Pattern 3 generator in Property 15 drew the ResourceName from `/^[a-z][a-z0-9]{0,5}$/`, which includes `an`. The counterexample `["a-a","a-a","b","an"]` builds `a-a-a-a-b-an`, and the parser returned `pattern: null`. The assertion expected `pattern3`. Property 16's Pattern 3 generator already excludes `an` with `.filter(s => s !== 'an')`. No other segment can look like a Pattern 1 or 2 marker: every generated segment starts with a letter, so none can be a 12-digit AccountId or the digit segment of a Region.
- **Out-of-scope test edit (Requirement 22 deviation).** Task 13.6 changed `application-infrastructure/src/lambda/read-function/tests/unit/utils/naming-validation-property.test.js`, a test this spec did not otherwise touch. The edit adds `.filter(s => s !== 'an')` and a two-line comment to the Pattern 3 ResourceName generator of Property 15. No source file changed. The other properties in the file were checked. Property 15 Patterns 1 and 2, and Properties 12, 16, and 17, end in a real Region (and `-an` for Pattern 1), which the parser finds first when scanning from the right. Property 16 Pattern 3 already has the filter. Properties 2 to 5 assert no Pattern 3 result for generated names. No other property can produce this ambiguity, so no other property changed.
- **Reproduction and runs (task 13.6).** The failure was reproduced locally by temporarily adding `seed: -1626755859` to the Property 15 Pattern 3 `fc.assert`. It printed the same `Counterexample: ["a-a","a-a","b","an"]` and `Expected: "pattern3"`, `Received: null`. With the fix and the same seed, the property passed, and the whole file passed (`Tests:       57 passed, 57 total`). The seed was then removed. Without a seed, the file passed 20 of 20 runs (`Tests:       57 passed, 57 total` each time). The whole `read-function` suite passed with `timeout 900s npm test`: `Test Suites: 205 passed, 205 total` and `Tests:       2495 passed, 2495 total`. `npx eslint . --max-warnings 0` exited 0. Jest processes after the runs: 0.
- **Cap change.** `caps.correctivePushes` in `agent-run.json` was raised from `0` to `1` with the Owner's approval. The redo of task 13.3 is corrective push 1 of 1.
- **Gate refused (task 13.6, stop).** `.kiro/agent-deploy/ad local gate read-function TEST` was refused by the Shim:

  ```text
  refused: argument 1: packageOrAll
  ```

  The Manifest's `gate.packages` names each package by its path (for example `application-infrastructure/src/lambda/read-function`), not by its short name, so `read-function` does not match. Following the skill's rule on refused commands, the agent did not rewrite or retry the command, did not commit, and stopped task 13.6 before the commit step. The orchestrator then resolved it: the argument was its own error, and task 13.6 allows `all`, so the gate was run as `ad local gate all TEST` and printed `gate ok`.

- **Corrective push 1 of 1 (task 13.3 redo).** With the Owner's approval, `5c65db04a1a04bb8f8bfb8e0ab18ca828b926883` (task 13.6) was pushed to `origin/dev` and `origin/test` at `2026-12-23T18:56:58Z` after `ad test prepush dev` printed `prepush ok`. Execution `5d000f9d-9af7-4b11-b93a-b01c6ce321a3` ended `Succeeded`, with Build, Deploy, and PostDeploy all `Succeeded` (see "Stage `test`", "Corrective push 1 of 1"). The cap is now used up, so a further failure on `test` cannot be fixed by an agent push. No command was refused and no prompt appeared.

### Owner tasks

Open items first, in the order to do them, then the items already done.

1. [x] **Done 2026-12-23 (M1 to M13 passed, see Manual checks): run `MANUAL.md` on `test` now, starting with M1 (task 11).** `test` runs `5c65db0` (execution `5d000f9d-9af7-4b11-b93a-b01c6ce321a3`, `Succeeded`). Create `.env.sh` from `env.sh.example`, then run M1 right away (IAM ordering on the Read function's Users table permission), then M2 to M13. The `discover` request in task 13.4 checked only the HTTP status. Unblocks task 12 (record the manual results), and with it the push of this commit and the task 12 commit.
2. [ ] **Optional: add `application-infrastructure/src/static` to the Manifest's gate packages.** In `.kiro/agent-deploy.json`, add `{ "kind": "npm", "path": "application-infrastructure/src/static" }` to `gate.packages`, then run `.kiro/agent-deploy/ad local preflight`. Unblocks a later Run's `ad local gate all <TEST|PROD>` covering the static site, so it no longer relies on the task 10.3 gate.
3. [ ] **Optional: add a log pattern set for `API_KEY_EXPIRED` and `degraded`.** In `.kiro/agent-deploy.json`, add a key to `logPatterns` (for example `keyExpiry`) whose patterns match the Read function's `API_KEY_EXPIRED` refusals and its `degraded` fallback (public tier after an infrastructure error in `utils/auth-resolver.js`), then run `.kiro/agent-deploy/ad local preflight`. Unblocks `ad test log-scan <logicalId> <time> <patternSet>` in a later Run, which can count expired-key refusals and degraded resolutions after a deploy.
4. [x] **Done: decide how to clear the first Build failure (from the DF2 stop).** The choices were to fix the Property 15 generator in `application-infrastructure/src/lambda/read-function/tests/unit/utils/naming-validation-property.test.js` so a Pattern 3 ResourceName cannot be `an` (or record the parser ambiguity as an issue), or to re-run the `test` pipeline for `9e05687e1d6024c4fec3c357559cfd300fc5d6da`. The Owner chose the generator fix (task 13.6). The fix is commit `5c65db0`, pushed to `test` as corrective push 1 of 1, and its execution succeeded. This unblocked task 13.4.
5. [x] **Done: raise `caps.correctivePushes` (from the DF2 stop).** The cap was 0. The Owner approved a cap of 1, set in `agent-run.json` in task 13.6. This unblocked the task 13.3 redo.
6. [x] **Done: the task 13.6 gate refusal.** Resolved by the orchestrator, no Owner action needed. The refused argument (`read-function`, quoted under "Deviations") was written wrong by the orchestrator: the Shim accepts only `all` or a full Manifest path for `packageOrAll`. Task 13.6, as the Owner approved it, allows `all`, so the gate was run as `ad local gate all TEST` (see "Local gate", "Task 13.6").
