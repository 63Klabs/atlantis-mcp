# Verification record: 0-0-9 API key expiry and profile updates

Record for [requirements.md](requirements.md) Requirement 19.6 and [design.md](design.md) (Testing Strategy, Record). It holds no key, hash, token, password, account ID, or email. Commit hashes are the short form of local commits.

## Summary

| Item | State |
|------|-------|
| Spec | `0-0-9-api-key-expiry-and-profile-updates` |
| Starting state | Branch `dev`, HEAD `9db956f`. No modified files from outside this spec. Only this spec's `tasks.md` and `tasks.meta.json` were untracked |
| Baseline (task 1.2, before any edit) | All five packages passed, ESLint exit 0 (counts in the Local gate table) |
| Local gate (task 10.3) | Passed at `cfbd3ec`, all five packages, ESLint exit 0 in each, loaders identical (see Local gate) |
| Manual checks M1 to M13 | Not yet run (Owner task) |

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
| M1 | A valid key keeps its tier right after the deploy (IAM ordering) | | |
| M2 | `X-MCP-Key-Expires` on a 200 and on a 429 | | |
| M3 | An expired key is refused and `ttl` is unchanged | | |
| M4 | A legacy item works until the Grace date | | |
| M5 | Profile page: key dates, notices, and the upgrade section | | |
| M6 | Regenerating after expiry | | |
| M7 | Voucher redemption leaves the key expiry alone | | |
| M8 | Administrator-set temporary password | | |
| M9 | Administrator reset | | |
| M10 | R2: is `custom:tier` in the ID token? | | |
| M11 | R3: `AuthSessionValidity` | | |
| M12 | Profile sign-in renews `ttl` | | |
| M13 | Cleanup: delete the test users and their records | | |

| Open question | Answer |
|---------------|--------|
| R2 (M10): `custom:tier` present in the ID token | |
| R3 (M11): `AuthSessionValidity` value | |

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

## Owner tasks

These are outside the agents' authority (W1). None is done.

- [ ] Push `dev` and promote it to `test`; wait for the pipeline to finish. Reason: agents never push, merge, or deploy (W1, Requirement 22.4).
- [ ] Create `.env.sh` from `env.sh.example` and run `MANUAL.md` on `test`, starting with M1 right after the deploy. Reason: the checks need a deployed stack, AWS credentials, and a browser sign-in. M1 must run first to catch the IAM ordering problem on the Read function's Users table permission.
- [ ] Report the run to an agent so it can do task 12, and choose a follow-up for any failed check. Reason: the Record needs the outcomes, and only the Owner decides what to do about a failure.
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
| Finished (UTC) | not yet |
| Outcome | in progress (task 13.1 done, task 13.2 local gate passed) |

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
