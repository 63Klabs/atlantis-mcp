# Implementation Plan: API key expiry and profile updates

## Overview

This plan implements [design.md](design.md). It adds a fixed `keyExpiresAt` to each Key record and enforces it in the Read function, keeps `ttl` as the Account lifetime and renews it on profile sign-in, returns and shows the key and tier dates on the profile page, hides the upgrade section for `paid` and `private`, and completes administrator-forced password changes on the login page (issue [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)).

Implementing agents stop at the Local gate (W1). They commit on local `dev`, push nothing, and call no AWS service. Task 13, added later with the Owner's approval, is the one exception (W2): an agent pushes `dev` to `test` with the `agent-deploy` skill, follows the pipeline, and records the read-only stage checks. The Owner then runs `MANUAL.md`; task 12 records the results afterwards.

It runs in six phases:

1. **Phase 1 (task 1):** starting state and baseline suites.
2. **Phase 2 (tasks 2 to 3):** the `tier-common` rules and both loaders.
3. **Phase 3 (tasks 4 to 6):** the Read function, the Auth function, and the static pages.
4. **Phase 4 (tasks 7 to 8):** the OpenAPI spec, the documentation, and the release checklist step.
5. **Phase 5 (tasks 9 to 11):** `MANUAL.md`, the Record skeleton, the changelog, the full Local gate, and the hand-over.
6. **Phase 6 (tasks 13 and 12):** the agent-deploy run on `test` (task 13), then, after the Owner's `MANUAL.md` run, the Record (task 12).

Paths are relative to the repository root. `APP` means `application-infrastructure`, `LAMBDA` means `application-infrastructure/src/lambda`, and `STATIC` means `application-infrastructure/src/static`. "Design N" refers to the numbered sections of [design.md](design.md), "CP" and "M" numbers to its Correctness Properties and `MANUAL.md` checks, and requirement numbers to [requirements.md](requirements.md).

Design line numbers were read at `12bbadb`. `dev` is now at `9db956f`, which adds only this spec's planning files, `CHANGELOG.md`, and `TODO.md`, so the code line numbers still hold. Find each edit by its text, not only by its line.

### Prerequisites

- **Tools.** Node 24, `npm`, `git`. Network access to `registry.npmjs.org` only if a package has no `node_modules` (then run `npm ci` in it once).
- **No stage access.** No `.env-*` file is read, no AWS command is run, and no request is sent to a deployed stage (Requirement 19.4, 22.4).

### How to run tests

Call Jest directly, with a timeout, from the package directory. Never call `npm test` from inside a test.

```bash
cd application-infrastructure/src/lambda/layers/tier-common
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/key-expiry.test.js
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
npx eslint . --max-warnings 0
```

Timeouts per package (Design, Testing Strategy): `tier-common` 600 s, `read-function` 900 s, `auth-function` 900 s, `cleanup-function` 300 s, `src/static` 600 s. Run one package at a time.

Before and after each run, count Jest processes (`ps aux | grep -E "jest|node.*test" | grep -v grep | wc -l`). If the count grows during your run, kill only the processes your run started and stop.

### Rules for the whole plan

- **Authority (W1, Requirement 22.4).** Allowed: edit the files below, run the local suites and ESLint, commit on local `dev`. Forbidden: `git push`, any merge into `test`, `beta`, or `main`, any AWS CLI or SDK call, any request to a deployed stage, running any `MANUAL.md` step, and reading `.env-*` or `.env.sh` files.
- **Authority for task 13 only (W2, approved by the Owner).** The agent follows the `agent-deploy` skill and `agent-run-policy @1`. Allowed: `.kiro/agent-deploy/ad` operations on the `test` Stage and `local` operations, commits through `ad local commit`, and the two pushes `git push origin dev` and `git push origin dev:test`, each after `prepush ok`. Forbidden: any push to `beta` or `main`, any direct `aws` command, any AWS write, reading a Stage file (`.env-*`) or `.env.sh`, any `MANUAL.md` step, and any request other than `ad test request discover`. This differs from Requirement 22.4; the Record notes it under "Deviations".
- **Scope (Requirement 22).** Change only the files named in design.md, their tests, their documentation, `.gitignore` (task 9.1 only), and this spec's files. Do not change the Cleanup Function's code, any upstream template, the Users table definition, the Cognito resources, the CORS block, any buildspec, or another spec's directory. Add no dependency to any `package.json`.
- **Commits (Requirement 19.5).** Messages start with `0-0-9-api-key-expiry-and-profile-updates:`. Stage named paths only; never `git add -A` or `git add .`. Run the commit scan below on every commit.
- **Commit scan (Design, Record).** Before each commit, run:

  ```bash
  git diff --cached -U0 | grep -E '^\+' | grep -nE 'atl_[0-9a-f]{32}|[0-9a-f]{64}|(^|[^0-9])[0-9]{12}([^0-9]|$)|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' | grep -vE '@example\.(com|org|net)'
  ```

  It must print nothing. When it prints a line, decide whether it is a real value. A real key, hash, account ID, or address: remove it and scan again. Code that only looks like one (a generated test value, a 12-digit literal in a fixture): replace it with a value that does not match, or, if it cannot change, note it under "Deviations" in the Record.
- **Style.** 2-space indentation; JSDoc with `@param`, `@returns`, `@example` (and `@throws` where it throws) on every export; `// >!` comments on security controls; `textContent` for every server value on a page, never `innerHTML`.
- **Deviations.** If a requirement turns out to be impossible as written, take the option closest to requirements.md and design.md, record it under "Deviations" in the Record, and continue.

## Tasks

- [x] 1. Prepare and record the baseline (Phase 1)
  - [x] 1.1 Record the starting state
    - `git branch --show-current` prints `dev`; record `git rev-parse --short HEAD` and `git status --short`
    - Note every modified or untracked file this work did not create. They are never staged
    - Repeat the changelog version lookup: the newest version heading must be `## v0.0.9 (unreleased)` and the only `(unreleased)` heading. If not, stop and ask the Owner
    - _Requirements: 19.5, 20.1_
  - [x] 1.2 Run the baseline suites
    - In `LAMBDA/layers/tier-common`, `LAMBDA/read-function`, `LAMBDA/auth-function`, `LAMBDA/cleanup-function`, and `STATIC`, run the whole suite and ESLint before editing any file
    - Record the `Test Suites:` and `Tests:` lines for each, for the Record (task 9.3)
    - If anything fails before any edit, record it as pre-existing and stop: the gate needs a clean baseline
    - _Requirements: 18.6_

- [x] 2. Add the key and account rules to `tier-common` (Phase 2)
  - [x] 2.1 Create `LAMBDA/layers/tier-common/nodejs/key-expiry.js`
    - As in Design 1.1: `DAY_MS`, `DAY_SEC`, `KEY_LIFETIME_DAYS`, `ACCOUNT_LIFETIME_DAYS`, `ACCOUNT_RENEWAL_THRESHOLD_DAYS`, `LEGACY_KEY_GRACE_DATE`, `LEGACY_KEY_GRACE_MS`, `KEY_STATE`, `resolveKeyExpiry`, `computeKeyExpiresAt`, `computeAccountTtl`, `renewAccountTtl`
    - Require `./effective-tier` for `parseTierExpiry`; no AWS SDK, no I/O, no logging; the clock only through `nowMs`
    - Write `LEGACY_KEY_GRACE_DATE` on one line exactly as `const LEGACY_KEY_GRACE_DATE = '2027-01-31T00:00:00Z';` (task 8.3 reads it with `sed`)
    - `resolveKeyExpiry` throws `TypeError('record is required')` for `null` or `undefined`; `computeKeyExpiresAt` throws `TypeError` for a non-finite issue time
    - Module header JSDoc and full JSDoc on each export
    - _Requirements: 1.1 to 1.6_
  - [x] 2.2 Add `resolveTierTimeline` to `LAMBDA/layers/tier-common/nodejs/effective-tier.js`
    - Every row of the Design 1.2 table, built on `resolveRecordTier` and `parseTierExpiry` only; returns `{ resolution, tier, tierExpiresAt, nextTier, nextTierExpiresAt }`
    - Add it to the exports at the end of the file; change no existing export
    - _Requirements: 8.2, 8.3, 9.1_
  - [x] 2.3 Write the layer unit tests
    - `LAMBDA/layers/tier-common/tests/unit/key-expiry.test.js`: every case in Design, Testing Strategy, `tier-common`, first bullet, including `LEGACY_KEY_GRACE_MS === Date.UTC(2027, 0, 31)`, the boundary at expiry minus 1 ms, at, and plus 1 ms, and `renewAccountTtl` with `NaN`
    - `LAMBDA/layers/tier-common/tests/unit/tier-timeline.test.js`: one test per row of the Design 1.2 table, plus the UTC normalization of a date-only and an offset `tierExpiresAt`
    - `no-local-lifetimes.test.js` is written in task 5.8, after the callers lose their literals
    - _Requirements: 18.1_
  - [x] 2.4 Write the layer property tests
    - `LAMBDA/layers/tier-common/tests/property/key-expiry.property.test.js`: CP1 to CP5
    - `LAMBDA/layers/tier-common/tests/property/tier-timeline.property.test.js`: CP6
    - Each property: at least 100 runs, seed logged, `endOnFailure: true`; follow `tests/property/effective-tier.property.test.js` for the fast-check setup
    - _Requirements: 1.2, 1.3, 1.5, 18.1_
  - [x] 2.5 Run the layer package
    - Whole suite and ESLint. All pass
    - _Requirements: 18.6_

- [x] 3. Update both loaders (Phase 2)
  - [x] 3.1 Edit `LAMBDA/read-function/utils/tier-common.js` and `LAMBDA/auth-function/utils/tier-common.js`
    - Same edit in both, as in Design 1.3: require `${base}/key-expiry` and merge it third; the module JSDoc names the third file
    - `cmp` the two files: identical
    - _Requirements: 1.7_
  - [x] 3.2 Add `tests/unit/utils/tier-common-loader.test.js` in both functions
    - Every export of `effective-tier.js`, `rate-window.js`, and `key-expiry.js` is present on the loaded object with the same value; the two loader files are identical (read both with `fs`)
    - In `auth-function` the existing unit tests sit directly in `tests/unit/`; create `tests/unit/utils/` for this file as the design names it, and check that the Jest config's `testMatch` picks it up
    - Run both new files alone: pass
    - _Requirements: 1.7_
  - [x] 3.3 Commit the layer and loaders
    - Run the Read and Auth suites once: all pass (the loader change adds exports only)
    - Stage: `key-expiry.js`, `effective-tier.js`, the four new layer test files, both loaders, both loader tests
    - Message: `0-0-9-api-key-expiry-and-profile-updates: add key expiry, account lifetime, and tier timeline rules to tier-common`
    - _Requirements: 19.5_

- [x] 4. Enforce key expiry in the Read function (Phase 3)
  - [x] 4.1 Edit `LAMBDA/read-function/utils/auth-resolver.js`
    - As in Design 2.1: `USERS_READ_ATTRIBUTES` (nine names) with `ExpressionAttributeNames` `#a0` to `#a8` and `ProjectionExpression` built once at load; `checkKeyExpiry`; `buildKeyExpiredResponse`; `resolveAuth` reads `nowMs` once, refuses before `resolveRecordTier` and `maintainUserRecord`, and adds `keyExpiresAt` to an authenticated result
    - Call `TierCommon.<name>(...)` through the module object at call time, so tests can spy on it
    - `refreshTtl` uses `TierCommon.renewAccountTtl`; `downgradeLapsedTier` uses `TierCommon.computeAccountTtl`; both take `nowMs`; conditions and attribute names unchanged
    - Remove the `NINETY_DAYS_SEC` and `ONE_TWENTY_DAYS_SEC` literals; `TestHarness.getInternals()` still returns both names, computed from the layer constants, and adds `USERS_READ_ATTRIBUTES`
    - The `Invalid API key` response at `:413-424` and the degraded path are unchanged
    - Update the module JSDoc, the `resolveAuth` flow list, `@returns`, and add the expired-refusal example
    - _Requirements: 1.8, 3.1 to 3.6, 4.1, 5.1, 5.5_
  - [x] 4.2 Edit `LAMBDA/read-function/index.js`
    - As in Design 2.2: `keyHeaders` after the `authInfo.error` return; spread into `createRateLimitResponse` on the 429 path; added with `response.addHeader` after the `X-RateLimit-*` loop on the allowed path
    - `rate-limiter.js` is not changed. No CORS change
    - Add `X-MCP-Key-Expires` to the handler's JSDoc example
    - _Requirements: 6.1 to 6.4_
  - [x] 4.3 Edit `APP/template.yml`
    - `UsersTableAuthRead` `dynamodb:Attributes`: add `- keyExpiresAt` and `- createdAt` after `- fallbackExpiresAt`
    - `git diff APP/template.yml` shows only those two lines
    - _Requirements: 4.2, 4.3, 4.5_
  - [x] 4.4 Update and add Read tests
    - `tests/unit/utils/auth-resolver.test.js`: nine-name projection; active, expired, malformed, and legacy cases; `keyExpiresAt` on the result; no `update` and no `resolveRecordTier` call for a refused key; the `API_KEY_EXPIRED` and `KEY_EXPIRY_MALFORMED` lines, neither containing the test `pk` or `cognitoSub`
    - New `tests/property/key-expiry-enforcement.property.test.js`: CP7, CP9 at resolver level, and the Read half of CP13 (no update names `keyExpiresAt`, `createdAt`, or `accountCreatedAt`)
    - `tests/index.test.js`: CP8 and CP9 at the handler: active key on a 200 and on a 429 (mock `RateLimiter.checkRateLimit` to refuse), an unknown method, no key, unknown key, expired key
    - `tests/unit/architecture/users-table-access.test.js`: `READ_ATTRIBUTES` gains the two names; P3's title says "nine auth attributes"; new P7 compares the template list with `TestHarness.getInternals().USERS_READ_ATTRIBUTES` (CP10); the header comment names this spec
    - _Requirements: 4.4, 18.2_
  - [x] 4.5 Update the existing Read property tests
    - `auth-resolver.property.test.js`, `auth-resolver-preservation.property.test.js`, `ttl-refresh.property.test.js`, `effective-tier-delegation.property.test.js`, `key-regeneration.property.test.js`: give generated records an active `keyExpiresAt`, and pass `nowMs` to `refreshTtl` and `downgradeLapsedTier`
    - Update, do not delete. Note each changed file for the Record
    - _Requirements: 18.5_
  - [x] 4.6 Run the Read package
    - Whole suite and ESLint. All pass, including the existing OpenAPI tests
    - _Requirements: 18.6_
  - [x] 4.7 Commit the Read function
    - Stage: `auth-resolver.js`, `index.js`, `APP/template.yml`, and every new and changed Read test file
    - Message: `0-0-9-api-key-expiry-and-profile-updates: refuse expired API keys and send X-MCP-Key-Expires`
    - _Requirements: 19.5_

- [x] 5. Write and return the new dates in the Auth function (Phase 3)
  - [x] 5.1 Edit `LAMBDA/auth-function/handlers/post-confirmation.js`
    - As in Design 3.1: one `nowMs`; `createdAt`, `accountCreatedAt` from it; `keyExpiresAt` and `ttl` from the layer. Trigger-source dispatch unchanged
    - _Requirements: 1.8, 2.1_
  - [x] 5.2 Edit `LAMBDA/auth-function/services/key-regenerate.js`
    - As in Design 3.2: new `createdAt`, `keyExpiresAt`, `ttl`; `accountCreatedAt` copied, or the old `createdAt`, or omitted; lookup, fallback copy, and Cognito update unchanged
    - Return `{ apiKey, message, createdAt, keyExpiresAt }`. The controller is unchanged
    - Update the JSDoc example
    - _Requirements: 1.8, 2.2, 2.4, 2.5, 5.3_
  - [x] 5.3 Edit `LAMBDA/auth-function/services/voucher-redeem.js`
    - As in Design 3.3: `ttl` from `computeAccountTtl`; the `written` record and `resolveTierTimeline`; response adds `nextTier` and `nextTierExpiresAt`
    - Its private `DAY_MS` stays
    - _Requirements: 1.8, 5.2, 9.1, 9.2_
  - [x] 5.4 Add `renewAccountTtl` to `LAMBDA/auth-function/models/user.js`
    - The exact `UpdateCommand` of Design 3.4, with JSDoc and the `// >!` comment; exported. No logging
    - _Requirements: 7.2, 7.5_
  - [x] 5.5 Edit `LAMBDA/auth-function/services/profile.js`
    - As in Design 3.5: `resolveTierTimeline` replaces the tier resolution, `TIER_EXPIRY_MALFORMED` logging reads `timeline.resolution`; `resolveKeyExpiry`; `recordProfileSignIn` after every read, awaited, never throwing, exposed through `TestHarness`
    - The return object has exactly the ten fields of the Design 3.5 table. No `pk`, `cognitoSub`, `ttl`, or hash
    - Log only the `PROFILE_SIGNIN_RENEWAL_SKIPPED` reasons `owner`, `condition`, `error`; never `err.message`
    - Update the `getProfile` JSDoc workflow list and `@returns`. The controller is unchanged
    - _Requirements: 5.5, 7.1 to 7.4, 8.1 to 8.7, 21.3_
  - [x] 5.6 Update and add Auth unit tests
    - `tests/unit/post-confirmation.test.js`: the four dates from one fake clock (`jest.useFakeTimers().setSystemTime`)
    - `tests/unit/key-regenerate-service.test.js`: new dates; `accountCreatedAt` copy, legacy fallback, and omission; response fields; regeneration of a record with an expired and with a malformed `keyExpiresAt` succeeds
    - `tests/unit/profile-service.test.js`: every case in Design, Testing Strategy, Auth function, `profile-service.test.js` bullet
    - `tests/unit/profile-controller.test.js`: a 200 when the sign-in write fails
    - `tests/unit/voucher-redeem-service.test.js`: `nextTier` and `nextTierExpiresAt` for apply over `paid`, apply over `registered`, extend with and without a restorable fallback; `ttl` from `computeAccountTtl`
    - `tests/unit/user-dao.test.js`: `renewAccountTtl` sends the exact input and rethrows
    - _Requirements: 2.1 to 2.5, 5.2, 5.3, 7.1 to 7.4, 8, 9, 18.3_
  - [x] 5.7 Update and add Auth property tests
    - `tests/property/key-regenerate-response.property.test.js`: CP12
    - `tests/property/profile-response.property.test.js` and `profile-response-structure.property.test.js`: exactly the ten fields, no `pk`, `cognitoSub`, `ttl`, or hash-shaped value; CP11
    - `tests/property/voucher-redeem-response.property.test.js`: new fields; the Auth half of CP13
    - Any other existing test that encodes the old field set or the old `ttl` literal: update it, keep its coverage, and note it for the Record
    - _Requirements: 8.7, 18.3, 18.5_
  - [x] 5.8 Add the no-local-lifetimes test and run the Auth, Cleanup, and layer packages
    - Create `LAMBDA/layers/tier-common/tests/unit/no-local-lifetimes.test.js` (Design 1.4): it reads `post-confirmation.js`, `key-regenerate.js`, `voucher-redeem.js`, and `auth-resolver.js` with `fs` and fails on `120 * 24`, `90 * 24`, `120*24`, or `90*24`. Confirm it can fail: add `// 120 * 24` to one caller, run the test (fails), remove the line, and check that `git diff` on that file shows only this task's edits
    - Whole suite and ESLint in `auth-function`, `cleanup-function`, and the layer. All pass
    - _Requirements: 1.8, 5.6, 18.6_
  - [x] 5.9 Commit the Auth function
    - Stage: the five source files, every new and changed Auth test file, and `no-local-lifetimes.test.js`
    - Message: `0-0-9-api-key-expiry-and-profile-updates: issue keys with keyExpiresAt, renew the account on profile sign-in, return key and tier dates`
    - _Requirements: 19.5_

- [x] 6. Update the static pages (Phase 3)
  - [x] 6.1 Edit `STATIC/public/profile/index.html`
    - Markup as in Design 4.1: "Then:" row, "Tier ends" label, API Key section text and `dl`, `#key-expiry-notice`, `#upgrade-section` hidden in markup
    - Script as in Design 4.2: `parseDateMs`, `setRow`, `formatTierName`, `displayTierInfo`, `updateUpgradeVisibility`, `displayMemberSince` (replaces `displayCreatedAt`), `displayKeyInfo`, `updateKeyNotice`, and the four call sites
    - Every server value through `textContent`. No `innerHTML` added
    - _Requirements: 10.1 to 10.7, 11.1 to 11.5, 12.1 to 12.4_
  - [x] 6.2 Edit `STATIC/public/login/index.html`
    - Markup as in Design 5.1, and the `password-validator.js` script tag copied in the exact form the forgot-password page uses
    - Script as in Design 5.2: `newPasswordRequired`, `showNewPasswordStep`, live validation, submit with `completeNewPasswordChallenge(newPassword, {}, …)`, `handleChallengeFailure`, `returnToSignIn`, the `PasswordResetRequiredException` branch, and the Page-owned generic message
    - Challenge state only in closure variables. The three existing error branches unchanged
    - _Requirements: 13.1 to 13.8, 14.1, 14.3, 14.4_
  - [x] 6.3 Edit `STATIC/public/forgot-password/index.html`
    - `#admin-reset-info` and the `admin-reset` handling with `isPlausibleEmail`, as in Design 6, placed after every listener is attached and before the buttons are enabled
    - Without the parameter the page behaves as today
    - _Requirements: 14.2_
  - [x] 6.4 Write the static tests
    - `STATIC/tests/profile/profile-display.jest.mjs`: every case in Design, Testing Strategy, Static site, first bullet, including CP15 table-driven
    - `STATIC/tests/profile/profile-dates-property.jest.mjs`: CP14, at least 100 runs
    - `STATIC/tests/login/login-admin-password.jest.mjs`: every case in the third bullet, plus the SDK-missing assertion that `new-password-btn` stays disabled
    - `STATIC/tests/forgot-password/forgot-password-admin-reset.jest.mjs`: valid, invalid, empty, 255-character, HTML-like, and absent parameter
    - Use `setupCognitoMock` from `tests/helpers/load-page.mjs`, jsdom, fake timers, and no network. Do not change the `PAGES` list in `auth-pages-sdk-gate.jest.mjs`
    - _Requirements: 18.4_
  - [x] 6.5 Run the static package
    - Whole suite and ESLint. All pass, including `login-unverified-tests.jest.mjs`, `accessibility-tests.jest.mjs`, `auth-pages-sdk-gate.jest.mjs`, and `external-scripts-pinned.jest.mjs` unchanged
    - `git diff` on the three pages contains no `innerHTML` and no new external URL
    - _Requirements: 14.4, 18.6_
  - [x] 6.6 Commit the static pages
    - Stage: the three pages and the four new test files
    - Message: `0-0-9-api-key-expiry-and-profile-updates: show key and tier dates on the profile, complete admin password changes at sign-in`
    - _Requirements: 19.5_

- [x] 7. Update the OpenAPI spec (Phase 4)
  - Edit `APP/template-openapi-spec.yml` as in Design 7: the five new `ProfileResponse` fields and the two re-described ones; `KeyRegenerateResponse` and `VoucherRedeemResponse` replacing `AuthResponse` on their two `200` responses; on `/mcp/v1` `post`, the `401` response and the `X-MCP-Key-Expires` header on `200` and the new `429`
  - `grep -n "AuthResponse" APP/template-openapi-spec.yml`: remove the schema only when no `$ref` to it remains
  - No path, method, or integration change. Read `.kiro/steering/openapi-spec-sync.md` and confirm no other step applies
  - Run the Read package suite again (the OpenAPI parse tests). All pass
  - _Requirements: 15.1 to 15.3_

- [x] 8. Documentation and the release checklist step (Phase 4)
  - [x] 8.1 Operator and architecture documents
    - `ARCHITECTURE.md` "User record lifecycle" rewrite and every Users item shape, as in the Design 8 table
    - `docs/admin-ops/user-management.md`: schema table, tier-change wording, and the new "Force a password change" section with `--profile <profile>` placeholders, `read -s` for the temporary password, the 7-day default, and the `admin-create-user` warning
    - `docs/admin-ops/post-deploy-verification.md`: the 120-day note and the "Replace the verification key" subsection, linking the lookup commands in `docs/developer/post-deploy-verification.md`
    - _Requirements: 5.4, 16.1 to 16.3_
  - [x] 8.2 Privacy and end-user documents
    - `PRIVACY.md:28`: Decision 18's text (PLAN.md Section 9), keeping the paragraph's first two sentences
    - `docs/end-user/integration/README.md` "API Key Authentication" and `docs/end-user/troubleshooting/README.md`, as in the Design 8 table
    - _Requirements: 16.4, 16.5_
  - [x] 8.3 Release checklist step
    - `.kiro/skills/prepare-release/SKILL.md` step 1 precondition and `docs/developer/release-process.md` "Prepare pass", as in Design 9, with the two `sed` lines, the skip when `GRACE` is empty, the 30-day check with `date -u -d`, and the stop message (DF1)
    - Run the two `sed` lines locally against the real files. `GRACE` prints `2027-01-31T00:00:00Z`. `RELEASE` prints the newest dated heading's date (`2026-12-21` today, since v0.0.9 is undated); note in the step that it must run after the maintainer dates the heading
    - _Requirements: 17.1_
  - [x] 8.4 Documentation check
    - `grep -rniE "180 days|180-day" PRIVACY.md docs ARCHITECTURE.md` prints nothing that describes the key or account lifetime
    - `grep -rn "ttl" docs/admin-ops/user-management.md` shows no step that names `keyExpiresAt` in an update
    - For each edited Markdown file: every code fence has a language, no skipped heading level, relative links resolve
    - Every example uses placeholders (`<email>`, `atl_...`, `<profile>`); the commit scan below covers the rest
    - _Requirements: 16.6_
  - [x] 8.5 Commit the contract and documentation
    - Stage: `APP/template-openapi-spec.yml`, `ARCHITECTURE.md`, `PRIVACY.md`, the four `docs/` files, `docs/developer/release-process.md`, `.kiro/skills/prepare-release/SKILL.md`
    - Message: `0-0-9-api-key-expiry-and-profile-updates: document key expiry, account lifetime, admin password changes, and the Grace date release check`
    - _Requirements: 19.5_

- [x] 9. Manual procedure and the Record skeleton (Phase 5)
  - [x] 9.1 Write `MANUAL.md` with the `manual-cli-tests` skill
    - Activate the `manual-cli-tests` skill and follow it. Run its `git check-ignore` step for `.env.sh`, `.state.sh`, and `.manual-results/` in this spec directory. If one is not ignored, add an explicit line for it to `.gitignore`
    - Write `env.sh.example` (empty values: `STAGE`, `AWS_PROFILE_NAME`, `USERS_TABLE`, `USER_POOL_ID`, `API_BASE`, and the tester's test-user variables) and `MANUAL.md` with checks M1 to M13 from Design, Testing Strategy. Derive values that the AWS CLI can look up (for example `PK` by `query` on `email-index`) instead of asking for them
    - Every AWS command carries `--profile "$AWS_PROFILE_NAME"`. Steps that change data say so. Passwords are read with `read -rs`. M13 deletes every test user and its Users item and confirms both are gone
    - Use the skill's layout for results (`.manual-results/` and `MANUAL-RESULTS.md`) in place of the design's `results/`, and note this under "Deviations" in the Record
    - Run none of it (Requirement 19.4)
    - _Requirements: 19.1 to 19.4_
  - [x] 9.2 Check `MANUAL.md`
    - `bash -n` on each fenced shell block extracted to a temporary file outside the repository; no syntax error
    - It holds no account ID, resource ID, host, email, key, or password; only variables
    - Each check M1 to M13 records an outcome with the skill's `check` or `record` helper
    - _Requirements: 19.1, 19.6_
  - [x] 9.3 Create `VERIFICATION.md`
    - Sections from Design, Testing Strategy, Record: Summary; Local gate (filled in task 10.3); Manual checks M1 to M13 (empty, one row each); Deviations; Owner tasks (copied from the Owner tasks below, unchecked, each with its reason)
    - Fill in the baseline counts from task 1.2 and the changed or updated existing tests noted in tasks 4.5 and 5.7
    - _Requirements: 19.6_
  - [x] 9.4 Commit the procedure
    - Stage: `.gitignore` (only if changed in 9.1), this spec's `MANUAL.md`, `env.sh.example`, `VERIFICATION.md`, and `tasks.md`. Never stage `.env.sh`, `.state.sh`, or `.manual-results/`
    - Message: `0-0-9-api-key-expiry-and-profile-updates: manual verification procedure and record skeleton`
    - _Requirements: 19.1, 19.5_

- [x] 10. Changelog, TODO, full Local gate, and hand-over (Phase 5)
  - [x] 10.1 Changelog
    - Repeat the version lookup in this task. Write only under the single `(unreleased)` heading; if it is not `## v0.0.9 (unreleased)`, stop and ask the Owner
    - Categories in order **Fixed**, **Breaking Changes**, **Added**, with the content of Design 10. The Breaking Changes entry states the Grace date `2027-01-31` and tells operators to replace `Mcp_PostDeployTestVerifyApiKey`; sub-bullets for `tier-common`, `read-function`, `auth-function`, `template.yml`, and the static pages
    - Release ranges in the Fixed entry come from `git log` and the dated headings (for example, find the release that first added the login page's `authenticateUser` call and the profile's tier end date). Do not guess
    - Each entry ends with `[Spec: 0-0-9-api-key-expiry-and-profile-updates](.kiro/specs/0-0-9-api-key-expiry-and-profile-updates/)`; the Fixed entry adds `addresses [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)`
    - Do not change component versions in `package.json` files, write a release date, or add intro text
    - Work through the "Before finishing" list of the changelog convention
    - _Requirements: 17.2, 20.1 to 20.4_
  - [x] 10.2 TODO
    - In `TODO.md` under `## 0-0-9`, change the two `[~]` items ("Ensure keys expire after 120 days, …" and "Ensure all API keys expire even when used. …") to `[x]`
    - Keep the Far Out item "Supplement api key with better auth …" unchanged
    - _Requirements: 20.5_
  - [x] 10.3 Full Local gate
    - Whole suite and ESLint in `LAMBDA/layers/tier-common`, `LAMBDA/read-function`, `LAMBDA/auth-function`, `LAMBDA/cleanup-function`, and `STATIC`, one at a time, with the process counts before and after
    - `cmp` the two loaders
    - Record in `VERIFICATION.md`, per package, the `Test Suites:` and `Tests:` lines, the ESLint result, and the commit hash tested. Any failure: fix, commit through the scan, and rerun the gate
    - _Requirements: 18.6, 19.5_
  - [x] 10.4 Scope review
    - `git diff --name-only 9db956f..HEAD` plus the staged files list only files named in design.md, their tests, the documents of Design 8, `.gitignore`, `CHANGELOG.md`, `TODO.md`, and this spec's files
    - No file under `LAMBDA/cleanup-function`, no buildspec, and no `package.json` changed; `template.yml` changed only in `UsersTableAuthRead`
    - _Requirements: 22.1 to 22.3_
  - [x] 10.5 Final commit
    - Stage: `CHANGELOG.md`, `TODO.md`, this spec's `VERIFICATION.md` and `tasks.md`
    - Message: `0-0-9-api-key-expiry-and-profile-updates: changelog, TODO, and local gate record`
    - `git status --short` still shows the files from task 1.1 that are not this spec's, untouched
    - _Requirements: 19.5, 20_
  - [x] 10.6 Hand over to the Owner
    - Report: the commits (hash and subject), the Local gate counts, every deviation, the files left untouched, and the Owner tasks below
    - Tell the Owner which variables to set in `.env.sh` and which `MANUAL.md` steps change data
    - Stop here. Do not push
    - _Requirements: 19.4, 22.4_

- [x] 11. Checkpoint: wait for the Owner
  - Starts after task 13. The agent has pushed `dev` to `test` and the pipeline has finished. The Owner runs `MANUAL.md` (M1 first, right after the deploy) and says the run is done (W1)
  - _Requirements: 19.4_

- [x] 12. Record the manual results (Phase 6)
  - [x] 12.1 Fill in the manual checks
    - Read `MANUAL-RESULTS.md` (and, only where a line needs it, the files in `.manual-results/`). For each of M1 to M13 write `pass` or `fail` in `VERIFICATION.md`, with the follow-up the Owner chose for each failure
    - Record the R2 answer (M10: `custom:tier` present or not) and the R3 value (M11: `AuthSessionValidity` only)
    - Copy no key, hash, token, password, account ID, or email into the Record
    - _Requirements: 19.6_
  - [x] 12.2 Commit the Record
    - Stage this spec's `VERIFICATION.md` (and `MANUAL-RESULTS.md` if the skill marks it as committed), through the commit scan
    - Message: `0-0-9-api-key-expiry-and-profile-updates: record manual verification on test`
    - Do not push
    - _Requirements: 19.5, 19.6_

- [x] 13. Push to `test` and check the stage with agent-deploy (Phase 6, W2)
  - [x] 13.1 Write the Run file and start the Run
    - Activate the `agent-deploy` skill and follow its Run lifecycle. Read `agent-run-policy.md` and `record-template.md`
    - Run `git diff --name-only origin/test..dev`. Write this spec's `agent-run.json` (schema `run-file.schema.json`): `policy` `@1`; `commitPrefix` `0-0-9-api-key-expiry-and-profile-updates:`; `rideAlong` patterns that cover every path in that diff and nothing wider than needed (for example `application-infrastructure/src/lambda/**`, `application-infrastructure/src/static/**`, `application-infrastructure/template.yml`, `application-infrastructure/template-openapi-spec.yml`, `ARCHITECTURE.md`, `PRIVACY.md`, `docs/**`, `.kiro/skills/prepare-release/**`, `CHANGELOG.md`, `TODO.md`, `.kiro/specs/0-0-9-api-key-expiry-and-profile-updates/**`); `modules` as the operations below need (`core`, `traffic`); `caps` `{ "requestsPerStageHour": 5, "correctivePushes": 0 }`; and the DF decisions below. A path in the diff that belongs to another spec and is not yet on `test`: stop and ask the Owner
    - DF decisions: **DF1** pipeline busy at `prepush`: run `ad test idle` once, then `prepush` again; still busy is a stop. **DF2** Build or PostDeploy fails: record `build-failure` and `build-lines`, make no corrective push, stop, and list the fix as an Owner task. **DF3** `discover` returns a status other than 200: record it, send no second request, continue with the read-only checks. **DF4** a gate failure in `knownFlakes`: rerun the file alone with its seed, as the skill says
    - `ad local run-start .kiro/specs/0-0-9-api-key-expiry-and-profile-updates`, then `ad local preflight`. Any `STOP` ends the task
    - _Requirements: 19.5, 22.4 (deviation, W2)_
  - [x] 13.2 Local gate and commit
    - `ad local gate all TEST`. A failure stops the task, except DF4
    - Commit `agent-run.json`, `tasks.md`, and `VERIFICATION.md` through `ad local commit` (message file under `.agent-run/<run-id>/`). Never stage `tasks.meta.json`, a Stage file, or `.agent-run/`
    - _Requirements: 18.6, 19.5_
  - [x] 13.6 Corrective fix: Property 15 generator (approved by the Owner after the first push failed)
    - The first `test` Build (execution `5929c19c-4533-4602-b869-7b116d556eb2`, SHA `9e05687`) failed in `LAMBDA/read-function/tests/unit/utils/naming-validation-property.test.js`, Property 15 ("round-trip S3 Pattern 3 (simple) with hyphenated components"), seed `-1626755859`, counterexample `["a-a","a-a","b","an"]`
    - Reproduce it locally with that seed. Change only the test's generator so a Pattern 3 name cannot be read as another pattern (for example, a last component equal to the Regional suffix `an`); change no source file. Run the file with the failing seed and without a seed (several runs), then the whole `read-function` suite
    - Set `caps.correctivePushes` to `1` in `agent-run.json`. Record the change and the out-of-scope test edit under "Deviations"
    - `ad local gate read-function TEST` (or `all`), then commit the test file, `agent-run.json`, `tasks.md`, and `VERIFICATION.md` through `ad local commit`. Then redo task 13.3 with the new SHA; that push is corrective push 1 of 1
    - _Requirements: 18.6, 19.5, 22 (deviation)_
  - [x] 13.3 Push to `test` and follow the pipeline
    - `ad test prepush dev`; only on `prepush ok`, `git push origin dev`, then `git push origin dev:test`, each in its own tool call
    - `ad test exec-for-sha <sha>`, `ad test exec-start <execId>`, then `ad test poll <execId> <polls>` until the execution ends; `ad test actions <execId>`
    - `ad test build-lines <execId> Build` and `ad test build-lines <execId> PostDeploy`: record the `Test Suites:` and `Tests:` lines
    - _Requirements: 19.2_
  - [x] 13.4 Read-only checks on `test`
    - `ad test request discover` once (partial M1: a key from SSM is accepted after the deploy, with the new IAM attributes)
    - `ad test alarms <sha>` and `ad test stack-status application`
    - _Requirements: 19.2_
  - [x] 13.5 Record and commit
    - Add the skill's Record sections to `VERIFICATION.md` under a heading "Agent-deploy run on `test`": Summary, Preflight, Local gate, Stage `test`, Carried values, Requests, Deviations (including W2), Owner tasks. Keep the existing sections; mark the Owner task "push `dev` to `test`" as done by task 13
    - Commit `VERIFICATION.md` and `tasks.md` through `ad local commit`. Do not push this commit (it changes only spec files; the Owner pushes it with the task 12 commit)
    - Report to the Owner that `test` is ready for `MANUAL.md`
    - _Requirements: 19.5, 19.6_

- [x] 14. Fix: the empty key expiry notice is visible on the profile page (found by the Owner on `test`)
  - Cause: in `STATIC/public/css/index.css`, `.alert-warning { display: block; }` comes after `.alert { display: none; }` with the same specificity, so a warning alert shows even without the `visible` class. `#key-expiry-notice` (Design 4.1) uses `alert alert-warning` and `updateKeyNotice` only toggles `visible`, so the empty box shows when there is no notice
  - Fix in `STATIC/public/profile/index.html` only: give `#key-expiry-notice` the `hidden` class in the markup, and in `updateKeyNotice` add `hidden` when the text is empty and remove it when there is text (keep toggling `visible`). Do not change `index.css`: the permanent warning alerts (the `<noscript>` notes and the password note) rely on `.alert-warning` showing without `visible`
  - Check the other new elements of Design 4.1 and 5.1 (`login/index.html` new-password step, `forgot-password/index.html` `#admin-reset-info`) for the same problem: any `alert-warning` or other always-shown alert that can be empty. Fix only the ones that can show empty
  - Tests in `STATIC/tests/profile/profile-display.jest.mjs`: the notice has `hidden` (and no text) for an active key more than 14 days from expiry and after regeneration, and loses `hidden` for the soon, expired, and malformed cases. Add one test that loads `STATIC/public/css/index.css` into the jsdom document and checks with `getComputedStyle` that the empty notice is `display: none` and a filled one is not; if jsdom cannot compute the cascade, record that and rely on the class assertions
  - Run the static package (`ad local gate application-infrastructure/src/static TEST`), add the fix to "Deviations" in `VERIFICATION.md`, and commit the page, the test, `tasks.md`, and `VERIFICATION.md` on local `dev` through the commit scan. Do not push
  - _Requirements: 11.1 to 11.5, 18.4_

## Owner tasks

These are outside the agents' authority (W1). The agent copies them into the Record in task 9.3.

- [x] Push `dev` and promote it to `test`; wait for the pipeline to finish (done by the agent in task 13, under W2)
- [x] Create `.env.sh` from `env.sh.example` and run `MANUAL.md` on `test`, starting with M1 right after the deploy (IAM ordering)
- [x] Report the run to an agent so it can do task 12; choose a follow-up for any failed check
- [~] Replace `Mcp_PostDeployTestVerifyApiKey` on each stage before its key expires (a legacy key expires on the later of its creation + 120 days and `2027-01-31`), with the steps in `docs/admin-ops/post-deploy-verification.md`
- [~] Before release: date the CHANGELOG heading and run the prepare-release skill, which now checks that the Grace date is at least 30 days after the release date
- [~] Promote to `beta` and `main`, and tell users with existing keys about the Grace date

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3", "2.4"] },
    { "id": 3, "tasks": ["2.5"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["3.3"] },
    { "id": 7, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 8, "tasks": ["4.4", "4.5"] },
    { "id": 9, "tasks": ["4.6"] },
    { "id": 10, "tasks": ["4.7"] },
    { "id": 11, "tasks": ["5.1", "5.2", "5.3", "5.4"] },
    { "id": 12, "tasks": ["5.5"] },
    { "id": 13, "tasks": ["5.6", "5.7"] },
    { "id": 14, "tasks": ["5.8"] },
    { "id": 15, "tasks": ["5.9"] },
    { "id": 16, "tasks": ["6.1", "6.2", "6.3"] },
    { "id": 17, "tasks": ["6.4"] },
    { "id": 18, "tasks": ["6.5"] },
    { "id": 19, "tasks": ["6.6"] },
    { "id": 20, "tasks": ["7", "8.1", "8.2", "8.3"] },
    { "id": 21, "tasks": ["8.4"] },
    { "id": 22, "tasks": ["8.5"] },
    { "id": 23, "tasks": ["9.1"] },
    { "id": 24, "tasks": ["9.2", "9.3"] },
    { "id": 25, "tasks": ["9.4"] },
    { "id": 26, "tasks": ["10.1", "10.2"] },
    { "id": 27, "tasks": ["10.3"] },
    { "id": 28, "tasks": ["10.4"] },
    { "id": 29, "tasks": ["10.5"] },
    { "id": 30, "tasks": ["10.6"] },
    { "id": 31, "tasks": ["13.1"] },
    { "id": 32, "tasks": ["13.2"] },
    { "id": 33, "tasks": ["13.6"] },
    { "id": 34, "tasks": ["13.3"] },
    { "id": 35, "tasks": ["13.4"] },
    { "id": 36, "tasks": ["13.5"] },
    { "id": 37, "tasks": ["11"] },
    { "id": 38, "tasks": ["12.1"] },
    { "id": 39, "tasks": ["12.2"] },
    { "id": 40, "tasks": ["14"] }
  ]
}
```

Task 2.5 gates the function changes: the layer exports must exist before either function uses them. Each package's run (2.5, 4.6, 5.8, 6.5) gates its commit. Task 10.3 gates the hand-over. Task 13 runs after the hand-over and before the Owner's `MANUAL.md` run. Task 12 starts only after the Owner's report in task 11. Tasks 6.1 to 6.3 and tasks 7 and 8.1 to 8.3 touch different files and may run in any order.

## Notes

- Every commit leaves all five packages green. All commits stay local; the pipeline sees only what the Owner pushes after task 10.6.
- `tierExpiresAt` in the profile response is now normalized to UTC with milliseconds (Design 1.2). The page parses both forms, so no client change is needed.
- During a gradual Read deployment on PROD-type stages, the old version ignores `keyExpiresAt` for about 30 minutes (Design, Deployment order and rollback). M3 on `test` is not affected, since `test` deploys at once.
