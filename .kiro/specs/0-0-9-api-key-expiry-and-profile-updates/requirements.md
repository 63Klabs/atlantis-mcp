# Requirements Document

## Introduction

**Every API key stops working 120 days after it is issued, the account outlives its key while the user stays active, the profile shows the key's and the tier's dates, and an administrator-forced password change works at sign-in.**

Today the `KEY#<hash>` item in the Users table is the key, the tier, and the account at once. Its `ttl` is renewed on every use, so a key used regularly never expires. When `ttl` passes, the TTL delete also removes the Cognito user. The profile page shows no key date, can show a stale or "Invalid Date" tier end date, cannot show the tier underneath a voucher, and always offers "Upgrade to Paid Tier". The login page has no handler for Cognito's `NEW_PASSWORD_REQUIRED` challenge (GitHub issue [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)).

This feature keeps the single record. It adds a fixed `keyExpiresAt` that only key issue writes, and the Read function enforces it on its own clock. `ttl` keeps its renewal rule and now means only the account's lifetime, extended by the qualifying activities. The profile endpoint records profile sign-in and returns the key's dates and the resolved tier with the tier that follows it. The profile page shows them and hides the upgrade section for `paid` and `private`. The login page completes the new-password challenge in place and sends a reset-required user to the forgot-password flow.

See [ISSUE.md](ISSUE.md) for the scope (background only) and [PLAN.md](PLAN.md) for the evidence, the review, and the locked decisions D1 to D7 and 8 to 21 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ.

Code references were re-checked against `dev` at `12bbadb` on 2026-12-22. Paths are relative to `application-infrastructure/` unless they start at the repository root.

### Guiding constraints

1. **One rule, one place.** The key-expiry rule, the legacy rule, the grace date, and the account renewal rule exist once, in the existing `tier-common` layer, and both functions use it. No new layer.
2. **Fail closed.** An expired key or an unparseable `keyExpiresAt` is refused. A refused request makes no write. No log line or error message carries a raw key, a key hash, `pk`, `cognitoSub`, or an email address.
3. **Least privilege.** The only IAM change is adding attribute names to the Read role's `UsersTableAuthRead` condition. The Read function never writes `keyExpiresAt`, `createdAt`, or `accountCreatedAt`. No new AWS resource, parameter, trigger, or permission for the Auth function.
4. **No data migration.** Existing items are handled by the legacy rule.
5. **Pinned SDK.** Pages use the `amazon-cognito-identity-js` v6 API (`CognitoUserPool`, `CognitoUser`) on the pinned `6.3.22` file. No new external script. Every page passes `src/static/tests/external-scripts-pinned.jest.mjs`.
6. **No upstream template edits** (`AGENTS.md`).
7. **Existing conventions.** Jest per package with the Jest binary called directly; no test runs `npm test`; property tests use at least 100 runs. The TestHarness pattern for private functions. `// >!` security comments. JSDoc on every export. The Markdown documentation standard. The application changelog convention. `eslint . --max-warnings 0` in every changed package. `.kiro/steering/openapi-spec-sync.md` for the OpenAPI spec.

### Decisions carried forward from PLAN.md

| # | Decision (PLAN.md Section 9) | Requirements |
|---|------------------------------|--------------|
| D1 | All five items ship in this spec | All |
| D2 | A key's 120 days are fixed at issue; use, vouchers, and admin tier changes do not extend it | 1, 2, 3 |
| D3 | Vouchers and admin tier changes extend the account; the account outlives the key | 5, 16 |
| D4 | Qualifying activities: valid-key request, lapse write-back, profile sign-in, regeneration, voucher redemption, admin tier change | 5, 7 |
| D5 | Failed sign-ins and expired or unknown keys extend nothing | 3, 5 |
| D6 | Account renewal rule: fewer than 90 days left, set to now + 120 days | 1, 5, 7 |
| D7 | Pinned v6 SDK; pinned-script test; no upstream edits | 13, 14, Constraints 5 and 6 |
| 8 | One record; `keyExpiresAt` checked on every request; `ttl` is the account lifetime; cleanup unchanged | 1 to 5 |
| 9 | Expired key: HTTP 401, JSON-RPC `-32001`, "API key expired" | 3 |
| 10 | Legacy expiry: later of `createdAt` + 120 days and the Grace date; Read projects `createdAt` | 1, 4 |
| 11 | Profile date always, notice in the last 14 days and after expiry; Expiry header on responses to a valid key | 6, 10 |
| 12 | A successful `GET /mcp/auth/profile` records sign-in, conditional on the item and `cognitoSub` | 7 |
| 13 | `accountCreatedAt`, written at registration, copied on regeneration (legacy: from `createdAt`) | 2, 8 |
| 14 | Resolved tier, its end date, then the Next tier; no date for undated or malformed; JWT fallback tier only | 8, 9, 11 |
| 15 | Upgrade section hidden for `paid` and `private`, shown for `registered` | 12 |
| 16 | Support the temporary password and the code-based admin reset | 13, 14 |
| 17 | New-password step on the login page; reset-required users go to `/forgot-password/` | 13, 14 |
| 18 | `PRIVACY.md` wording fixed | 16 |
| 19 | Unit and property tests plus `MANUAL.md` on `test`; no browser suite | 18, 19 |
| 20 | Spin-offs: (a) private report first; (b), (c), (d) separate issues | 21 |
| 21 | Grace date constant `2027-01-31T00:00:00Z`, checked by a release-checklist step | 1, 17 |

W1 is the owner's answer (2026-12-22) to the open point raised while writing these requirements.

| # | Decision | Requirements |
|---|----------|--------------|
| W1 | **Owner's answer: A.** Implementing agents implement, pass the Local gate, and commit on `dev`. They push no branch and run nothing against a deployed stage. The Owner pushes to `test` and runs `MANUAL.md`. Agents then record the results from the result files | 19, 22 |

### Differences from PLAN.md

Found while writing these requirements. The requirements follow the code.

- **The 429 path builds its own response.** `index.js:160-172` returns `RateLimiter.createRateLimitResponse(...)` for a refused request, before headers are added to the shared `Response` at `:175-178`. A header added only at `:175-178` would be missing from 429 responses to a valid key. Requirement 6.2 covers both paths.
- **CORS.** API Gateway's `Cors` block sets methods, headers, origin, and max age, with no expose list (`template.yml:683-687`). The `X-RateLimit-*` headers are added the same way the Expiry header will be. Requirement 6.4 treats the Expiry header like them and adds no CORS setting, which resolves PLAN.md Section 5's "check the CORS configuration".
- **Spin-offs are already filed.** The owner asked for them while these requirements were written: [#37](https://github.com/63Klabs/atlantis-mcp/issues/37) (b), [#38](https://github.com/63Klabs/atlantis-mcp/issues/38) (c), [#39](https://github.com/63Klabs/atlantis-mcp/issues/39) (d). Item (a) was filed as a private draft security advisory, because the repository owner cannot use private vulnerability reporting on their own repository. Requirement 21 records this and keeps the advisory's identifier out of committed files.

### Additions beyond PLAN.md

Refinements within the locked decisions. Each can be struck.

- **The profile treats a malformed `keyExpiresAt` as expired** and shows the regenerate notice, matching what the Read function does (Requirement 10.4).
- **The Expiry header is not sent on 401 responses.** A refused key gets the error message instead (Requirement 6.3).
- **Key regeneration works with an expired key.** Regeneration finds the record by the signed-in user and does not depend on the key's state, so it stays the recovery path (Requirement 2.4).
- **The account renewal function is the same for both callers.** The Read function's renewal and the profile's sign-in write call one `tier-common` function, so the 90 and 120 days cannot drift (Requirement 1.5).

## Glossary

- **System**: this feature as a whole: layer, function, template, page, test, and documentation changes.
- **Implementing agent**: an agent that executes `tasks.md`. **Owner**: the repository owner.
- **Record**: `VERIFICATION.md` in this spec directory.
- **Key record**: a Users table item whose `pk` starts with `KEY#`.
- **Key expiry**: the instant a key stops working. Taken from `keyExpiresAt`, or from the Legacy rule when `keyExpiresAt` is absent.
- **Expired**: a Key expiry at or before now, the same boundary as tier end dates.
- **Grace date**: the constant `2027-01-31T00:00:00Z` in `tier-common` (Decision 21).
- **Legacy rule**: for a Key record without `keyExpiresAt`, the Key expiry is the later of `createdAt` + 120 days and the Grace date. A missing or unparseable `createdAt` gives the Grace date.
- **Key state**: `active`, `expired`, or `malformed` (a `keyExpiresAt` that is present but does not parse).
- **Account lifetime**: the Key record's `ttl`, in Unix epoch seconds. When it passes, DynamoDB deletes the item and the Cleanup Function deletes the Cognito user.
- **Renewal rule**: when the Account lifetime is less than 90 days from now, set it to now + 120 days (D6).
- **Qualifying activity**: the events in D4.
- **Expiry header**: the response header that carries the Key expiry as an ISO 8601 UTC string. Its name is settled in design.md.
- **Resolved tier**: the tier `TierCommon.resolveRecordTier` returns for the record now.
- **Next tier**: when the Resolved tier has an end date, the remembered lower tier with its own end date when `resolveRecordTier` would restore it at that end date, otherwise `registered` with no end date.
- **Page-owned text**: a message written as a literal in the page's script. No text from an SDK error or a server response is shown.
- **Local gate**: in every changed package, the Jest suite and `eslint . --max-warnings 0`, both passing.

## Requirements

### Requirement 1: Shared key and account rules in `tier-common`

**User Story:** As a maintainer, I want the key expiry, the legacy rule, and the account renewal rule in one place, so that the Read function and the Auth function can never disagree (Decisions 8, 10, 21).

#### Acceptance Criteria

1. THE `tier-common` layer SHALL export constants for the key lifetime (120 days), the account lifetime (120 days), the renewal threshold (90 days), and the Grace date (`2027-01-31T00:00:00Z`).
2. THE layer SHALL export a pure function that, given a record and `nowMs`, returns the Key state and the Key expiry in milliseconds. It applies the Legacy rule when `keyExpiresAt` is absent or `null`. A `keyExpiresAt` that is present but does not parse gives state `malformed` and no expiry.
3. THE function SHALL parse `keyExpiresAt` with the same ISO 8601 rule that `parseTierExpiry` uses, and SHALL treat a Key expiry equal to `nowMs` as Expired.
4. THE layer SHALL export a pure function that computes a new key's `keyExpiresAt` string from an issue time.
5. THE layer SHALL export a pure function that, given a current `ttl` and `nowMs`, returns the new `ttl` under the Renewal rule, or no change. Both the Read function and the Auth function's profile service SHALL use it.
6. THE new functions SHALL use no AWS SDK, do no I/O, log nothing, and read the clock only through their `nowMs` argument, like `effective-tier.js`.
7. BOTH `utils/tier-common.js` loaders (Read and Auth) SHALL expose the new exports and SHALL keep every export they have today unchanged.
8. `post-confirmation.js`, `key-regenerate.js`, `voucher-redeem.js`, and `auth-resolver.js` SHALL take the 120-day and 90-day values from the layer's constants and SHALL not define their own.

### Requirement 2: Key issue

**User Story:** As a user, I want every new key to have a fixed end date, so that a leaked key stops working within 120 days (D2, Decision 13).

#### Acceptance Criteria

1. WHEN post-confirmation creates a Key record (`PostConfirmation_ConfirmSignUp` only), THE System SHALL write `keyExpiresAt` (issue time + 120 days), `createdAt` (issue time), `accountCreatedAt` (issue time), and `ttl` (issue time + 120 days), with the existing attributes.
2. WHEN a user regenerates their key, THE new Key record SHALL get a new `keyExpiresAt`, `createdAt`, and `ttl` from the regeneration time. It SHALL get `accountCreatedAt` from the old record, or the old record's `createdAt` when the old record has no `accountCreatedAt`. It SHALL keep the tier, `tierExpiresAt`, fallback attributes, `email`, and `cognitoSub` as today.
3. NO code path other than these two SHALL write `keyExpiresAt`. Voucher redemption, the Read function's writes, the profile sign-in write, and the documented admin commands SHALL leave it unchanged.
4. Key regeneration SHALL succeed whatever the old key's Key state.
5. THE regeneration response SHALL include the new key's `createdAt` and `keyExpiresAt` with the raw key and message it returns today.

### Requirement 3: Expired keys are refused

**User Story:** As the owner, I want an expired key refused on every request, even before DynamoDB deletes anything (Decisions 8, 9; D5).

#### Acceptance Criteria

1. WHEN the Read function finds the Key record for a request, THE Read function SHALL compute the Key state with the Requirement 1.2 function before resolving the tier.
2. IF the Key state is `expired` or `malformed`, THEN THE Read function SHALL return HTTP 401 with `Content-Type: application/json` and the body `{"jsonrpc":"2.0","error":{"code":-32001,"message":"API key expired"}}`, and SHALL not reach the rate limiter or the router.
   2.1. SEC-REQ-3.2-EC-209-1-1 [SECURITY: safe-error-messages] THE Read function SHALL return the Requirement 3.2 JSON body for an expired or malformed key.
   2.2. SEC-REQ-3.2-EC-209-1-2 [SECURITY: safe-error-messages] THE Read function SHALL NOT expose stack traces, internal paths, table names, or configuration values in that response.
3. IF the Key state is `expired` or `malformed`, THEN THE Read function SHALL make no write to the Users or Sessions table for that request.
4. WHEN a key is refused as expired, THE Read function SHALL log one line that starts with `API_KEY_EXPIRED` and carries no identifier. WHEN it is refused as malformed, the line SHALL start with `KEY_EXPIRY_MALFORMED` and carry only the value's type and the value cut to 40 characters, as `malformedExpiryLogFields` does.
5. An unknown key SHALL keep today's response (`Invalid API key`), and a request with no key SHALL keep the public tier.
6. IF the Users table read fails, THEN THE Read function SHALL keep today's degraded public behavior.

### Requirement 4: Read projection and IAM

**User Story:** As the owner, I want the Read function to read only what it needs and write nothing new (Constraint 3, Decision 10).

#### Acceptance Criteria

1. THE Read function's `GetItem` projection SHALL add `keyExpiresAt` and `createdAt` to the attributes it requests today.
2. THE `UsersTableAuthRead` statement's `dynamodb:Attributes` list SHALL add `keyExpiresAt` and `createdAt`, and SHALL list exactly the attributes the projection requests.
3. THE `UsersTableAuthUpdate` statement SHALL be unchanged.
4. A test SHALL fail when the projection and the `UsersTableAuthRead` attribute list differ.
5. No other IAM statement in `template.yml` SHALL change.

### Requirement 5: Account lifetime

**User Story:** As a user, I want my account, tier, and Cognito login kept while I stay active, even after my key expires (D3, D4, D5, D6).

#### Acceptance Criteria

1. WHEN a request carries a key whose Key state is `active`, THE Read function SHALL keep today's single background write: the lapse write-back when the tier has lapsed, otherwise the renewal under the Renewal rule. Both keep their current conditions.
2. Voucher redemption SHALL keep setting `ttl` to now + 120 days.
3. Key regeneration SHALL set `ttl` to now + 120 days.
4. The documented admin tier-change commands SHALL keep setting `ttl` to now + 120 days and SHALL not touch `keyExpiresAt`.
5. A refused sign-in, a request with an expired, malformed, or unknown key, and a failed profile request SHALL not change `ttl`.
6. THE Cleanup Function and the Users table stream SHALL be unchanged.

### Requirement 6: Expiry header

**User Story:** As a user of an automated client, I want each response to tell me when my key expires, so that I can renew it before it stops working (Decision 11).

#### Acceptance Criteria

1. WHEN a request carries a key whose Key state is `active`, THE Read function SHALL add the Expiry header with the Key expiry as an ISO 8601 UTC string, for example `2027-04-21T14:03:00.000Z`.
2. THE Expiry header SHALL be on every response to such a request, including the 429 response built by `createRateLimitResponse` and responses to unknown methods or tools.
3. THE Expiry header SHALL not be sent on responses to requests with no key, with an unknown key, or with a refused key.
4. THE Expiry header SHALL be exposed to browsers in the same way as the `X-RateLimit-*` headers, with no new CORS setting.

### Requirement 7: Profile sign-in extends the account

**User Story:** As a user, I want opening my profile to count as activity, so that my account is kept while I am around (Decision 12).

#### Acceptance Criteria

1. WHEN `GET /mcp/auth/profile` has validated the token and found the user's Key record, THE profile service SHALL apply the Renewal rule (Requirement 1.5) and, when it gives a new `ttl`, write it with one `UpdateItem`.
2. THE update SHALL be conditional on the item existing and on its `cognitoSub` equal to the token's `sub`, SHALL set only `ttl`, and SHALL request no return values.
3. IF the condition fails or the write errors, THEN THE profile service SHALL log the failure without identifiers and SHALL still return the profile.
4. WHEN the token is invalid or no record is found, THE profile service SHALL make no write.
5. The Auth role's existing Users table statement SHALL cover the write. No IAM change.

### Requirement 8: Profile response

**User Story:** As a user, I want the profile to tell me my key's dates and what my tier is now and next (Decisions 11, 13, 14).

#### Acceptance Criteria

1. THE profile response SHALL keep its current fields, and `tier` SHALL stay the Resolved tier.
2. `tierExpiresAt` SHALL be the Resolved tier's end date as an ISO 8601 UTC string, or `null` when the Resolved tier has no end date or its stored end date is malformed. For a lapsed tier not yet written back, it SHALL be the restored tier's end date.
3. THE response SHALL add the Next tier and its end date (`null` for none) when `tierExpiresAt` is not `null`, and `null` values otherwise.
4. THE response SHALL add the key's `createdAt`, its Key expiry (`null` when malformed), and its Key state.
5. THE response SHALL add "member since": `accountCreatedAt`, else `createdAt`.
6. THE field names SHALL be settled in design.md and documented in the OpenAPI spec (Requirement 15).
7. THE response SHALL not add `pk`, `cognitoSub`, `ttl`, or any hash.

### Requirement 9: Voucher redemption response

**User Story:** As a user, I want the page to redraw my tier correctly after I redeem a voucher (Decision 14).

#### Acceptance Criteria

1. THE redemption response SHALL keep `tier`, `tierExpiresAt`, and `message`, and SHALL add the Next tier and its end date in the same form as the profile response.
2. Redemption SHALL not change `keyExpiresAt` (Requirement 2.3).

### Requirement 10: Profile page, API Key section

**User Story:** As a user, I want to see when my key expires even though the key is never shown again (Intent 2, Decision 11).

#### Acceptance Criteria

1. THE API Key section SHALL show the key's issue date and its Key expiry, as local dates.
2. WHEN the Key expiry is within 14 days and not Expired, THE section SHALL show a Page-owned notice that the key expires soon and how to regenerate it.
3. WHEN the Key state is `expired`, THE section SHALL show a Page-owned notice that the key expired on its date and that a new key is needed.
4. WHEN the Key state is `malformed`, THE section SHALL show the expired notice without a date.
5. WHEN regeneration succeeds, THE section SHALL show the new key's dates from the regeneration response and clear any notice.
6. IN the JWT fallback, THE section SHALL show no key dates.
7. The section's text SHALL say that the key is valid for 120 days from issue.

### Requirement 11: Profile page, tier and account sections

**User Story:** As a user, I want to see when my tier ends and what follows it (Intent 3, Decisions 13, 14).

#### Acceptance Criteria

1. THE tier section SHALL show the Resolved tier. WHEN `tierExpiresAt` is not `null`, it SHALL show the end date and a line "Then:" with the Next tier and, when it has one, the Next tier's end date.
2. WHEN `tierExpiresAt` is `null`, THE section SHALL show no end date and no "Then:" line. The page SHALL never render "Invalid Date".
   2.1. SEC-REQ-11.2-EC-79-1-1 [SECURITY: output-encoding] THE profile page SHALL insert every server-provided value with a text-node API such as `textContent`, never by parsing HTML.
3. WHEN a voucher is redeemed, THE section SHALL redraw from the redemption response by the same rule.
4. IN the JWT fallback, THE section SHALL show the tier only.
5. "Member since" SHALL show the profile response's member-since value, and SHALL be hidden in the JWT fallback.

### Requirement 12: Profile page, upgrade section

**User Story:** As a `paid` or `private` user, I don't want to be offered an upgrade I already have (Intent 4, Decision 15).

#### Acceptance Criteria

1. THE "Upgrade to Paid Tier" section SHALL be shown only when the tier shown is `registered`.
2. IT SHALL be hidden for `paid` and `private`, whether or not the tier has an end date, including in the JWT fallback.
3. WHEN a voucher changes the tier shown, THE section's visibility SHALL update without a page reload.
4. THE section SHALL be hidden until the tier is known, so it never flashes for a `paid` or `private` user.

### Requirement 13: Login page, temporary password

**User Story:** As a user whose administrator set a temporary password, I want to set my own password at sign-in instead of seeing an error (Intent 5, issue #10, Decisions 16, 17).

#### Acceptance Criteria

1. THE login page SHALL pass a `newPasswordRequired` callback to `authenticateUser`.
2. WHEN Cognito returns `NEW_PASSWORD_REQUIRED`, THE page SHALL hide the sign-in form and show a new-password step with a Page-owned notice that an administrator requires a new password.
3. THE step SHALL have a new password and a confirm field, use `window.PasswordValidator` (`/js/password-validator.js`) with the same live feedback and ARIA behavior as the forgot-password confirm step, and keep its submit button disabled until the form is valid.
4. ON submit, THE page SHALL call `completeNewPasswordChallenge(newPassword, {}, callbacks)` on the same `CognitoUser` object, passing no user attributes.
5. WHEN the challenge succeeds, THE page SHALL go to `/profile/`. The user SHALL not reach `/profile/` with a session before then.
6. IF the challenge fails because its session expired or Cognito rejects it (for example `NotAuthorizedException`), THEN THE page SHALL show a Page-owned message and return to the sign-in form with the email kept. IF it fails because the password does not meet the policy, THEN THE page SHALL show a Page-owned message and stay on the step.
7. THE step SHALL keep the challenge session only in the page's memory: not in `localStorage`, `sessionStorage`, a cookie, or the URL.
8. THE step SHALL move focus to its first field when it appears, and announce errors through the existing alert region.

### Requirement 14: Login page, administrator reset and other errors

**User Story:** As a user whose administrator reset my password, I want to be sent to where I can enter the code and a new password (Decisions 16, 17).

#### Acceptance Criteria

1. WHEN `authenticateUser` fails with `PasswordResetRequiredException`, THE login page SHALL show a Page-owned notice and go to `/forgot-password/` with the email in a query parameter that also marks the administrator case.
2. THE forgot-password page SHALL fill the email field from that parameter, validated as an email, and SHALL show a Page-owned notice that an administrator requested a password reset. Without the parameter it SHALL behave as today.
3. THE login page's generic failure branch SHALL show a Page-owned message instead of `err.message`. The existing `UserNotConfirmedException`, `NotAuthorizedException`, and `UserNotFoundException` branches SHALL behave as today.
4. No new page and no new external script SHALL be added. Both pages SHALL pass `external-scripts-pinned.jest.mjs` and `auth-pages-sdk-gate.jest.mjs`.

### Requirement 15: OpenAPI spec

**User Story:** As an API consumer, I want the published contract to match the responses.

#### Acceptance Criteria

1. `template-openapi-spec.yml` SHALL describe the new profile fields, the new regeneration fields, and the new redemption fields, with types and examples.
2. IT SHALL describe the expired-key 401 response and the Expiry header on the MCP endpoint.
3. THE changes SHALL follow `.kiro/steering/openapi-spec-sync.md`.

### Requirement 16: Documentation

**User Story:** As an operator, developer, or user, I want the documents to describe the new lifetimes and procedures.

#### Acceptance Criteria

1. `ARCHITECTURE.md` "User record lifecycle" and the Users item shape SHALL describe `keyExpiresAt`, `accountCreatedAt`, the Legacy rule, `ttl` as the Account lifetime, the qualifying activities, and the expired-key refusal.
2. `docs/admin-ops/user-management.md` SHALL update the Users table schema. Its tier-change steps SHALL say they extend the account and must not change `keyExpiresAt`. It SHALL add a section on forcing a password change with `admin-set-user-password --no-permanent` and `admin-reset-user-password` (with `--profile` placeholders). That section SHALL say that a temporary password lasts 7 days (the pool default) and that users must not be created with `admin-create-user`, because such users get no Users record.
3. `docs/admin-ops/post-deploy-verification.md` SHALL say that the stored verification key expires 120 days after issue and how to replace it.
4. `PRIVACY.md:28` SHALL read as Decision 18 states.
5. End-user documentation (`docs/end-user/integration/README.md`, `docs/end-user/troubleshooting/README.md`) SHALL state the 120-day key lifetime, the Expiry header, the "API key expired" error, and how to regenerate a key.
6. No document SHALL carry a real key, hash, account ID, or email address.

### Requirement 17: Release checklist

**User Story:** As the owner, I want the release to check the Grace date, so that existing users get at least 30 days (Decision 21).

#### Acceptance Criteria

1. `.kiro/skills/prepare-release/SKILL.md` and `docs/developer/release-process.md` SHALL gain a step for any release while the Legacy rule exists. The step confirms that the Grace date is at least 30 days after the release date. If it is not, the step moves the date and reruns the `tier-common`, Read, and Auth suites.
2. THE CHANGELOG entry (Requirement 20) SHALL state the Grace date in force.

### Requirement 18: Automated tests

**User Story:** As a maintainer, I want the rules and the page flows covered by tests that run in the pipeline (Decision 19).

#### Acceptance Criteria

1. `tier-common` SHALL have unit and property tests for Requirement 1. They cover the Expired boundary, the Legacy rule with `createdAt` before, at, and after the Grace date minus 120 days, a missing and a malformed `createdAt`, a malformed `keyExpiresAt`, and the Renewal rule's threshold.
2. THE Read function's tests SHALL show: an `active` key is served and gets the Expiry header on 200 and 429 responses; an `expired` or `malformed` key gets the Requirement 3.2 response with no write and no header; legacy records follow the Legacy rule; and the projection matches the IAM list (Requirement 4.4).
3. THE Auth function's tests SHALL show Requirements 2, 5.2, 5.3, 7, 8, and 9, including the conditional profile write and its failure path.
4. THE static site's tests SHALL cover Requirements 10 to 14 with `setupCognitoMock`. They include the `newPasswordRequired` and `PasswordResetRequiredException` paths, the forgot-password query parameter, the upgrade section's visibility for each tier, and no "Invalid Date". These are the first display tests for the profile page.
5. Existing tests that encode the old behavior SHALL be updated, not deleted, unless the behavior they test is removed.
6. THE Local gate SHALL pass in `layers/tier-common`, `read-function`, `auth-function`, `cleanup-function` (unchanged, still run), and `src/static`.

### Requirement 19: Manual verification on `test`

**User Story:** As the owner, I want the behavior checked on a deployed stage, by me (Decision 19, W1; PLAN.md R2 to R4).

#### Acceptance Criteria

1. THE System SHALL add `MANUAL.md` in this spec directory, written with the `manual-cli-tests` skill, reading stage values from a git-ignored `.env.sh` and writing results to result files.
2. `MANUAL.md` SHALL cover:
   - a valid key keeping its tier right after deploy (IAM ordering)
   - the Expiry header on 200 and 429 responses
   - an expired key, made by setting `keyExpiresAt` in the past on a test user's item
   - a legacy item
   - the profile dates, tier cases, and upgrade section
   - regeneration after expiry
   - voucher redemption
   - both admin password flows on a test user
   - the R2 ID-token check and the R3 `AuthSessionValidity` read
3. `MANUAL.md` SHALL use only test users the tester created, and SHALL end by deleting them and their Users records.
4. THE Owner SHALL push to `test` and run `MANUAL.md` (W1). Implementing agents SHALL not push any branch, SHALL not run `MANUAL.md` steps, and SHALL send no request to a deployed stage.
5. BEFORE handing over, Implementing agents SHALL pass the Local gate (Requirement 18.6) and commit the work on the local `dev` branch. The commit messages SHALL start with `0-0-9-api-key-expiry-and-profile-updates:`.
6. AFTER the Owner reports that `MANUAL.md` has run, Implementing agents SHALL record each check's outcome in the Record from the result files. The Record SHALL hold no API key, hash, token, password, account ID, or email address. A failed check SHALL be recorded as failed, with the follow-up the Owner chooses.

### Requirement 20: Changelog

**User Story:** As someone who deploys or uses the server, I want to know what changed and what to do.

#### Acceptance Criteria

1. Under `v0.0.9 (unreleased)` in `CHANGELOG.md` (version re-checked in the final task), THE System SHALL add a **Breaking Changes** entry. The entry says that keys now expire 120 days after issue whatever their use, that existing keys expire on the later of their natural date and the Grace date, and that users must regenerate keys from the profile. It also tells operators to replace the post-deploy verification key.
2. A **Fixed** entry SHALL cover issue #10 (admin-forced password change) and the profile's stale or "Invalid Date" tier dates, with the release ranges taken from history.
3. An **Added** entry SHALL cover the Expiry header, the profile key dates, the "Then:" tier line, and the hidden upgrade section.
4. Each entry SHALL link `[Spec: 0-0-9-api-key-expiry-and-profile-updates](.kiro/specs/0-0-9-api-key-expiry-and-profile-updates/)`, and the Fixed entry SHALL add "addresses [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)".
5. `TODO.md` items folded into this spec SHALL be checked off or removed, keeping the "better auth" part of the Far Out item.

### Requirement 21: Spin-offs

**User Story:** As the owner, I want the findings outside this spec tracked, and the security one kept private (Decision 20).

#### Acceptance Criteria

1. Spin-offs (b), (c), and (d) are GitHub issues [#37](https://github.com/63Klabs/atlantis-mcp/issues/37), [#38](https://github.com/63Klabs/atlantis-mcp/issues/38), and [#39](https://github.com/63Klabs/atlantis-mcp/issues/39). PLAN.md Section 7 links them.
2. Spin-off (a) SHALL stay in the private draft advisory. No committed file SHALL carry its identifier, its exploit steps, or more detail than PLAN.md Section 4.1 has today.
3. THE profile write SHALL include the `cognitoSub` condition of Requirement 7.2, which is this spec's part of (a).

### Requirement 22: Scope boundaries

**User Story:** As the owner, I want the change limited to what was decided.

#### Acceptance Criteria

1. THE System SHALL change only the files these requirements name, the tests for them, and their documentation.
2. THE System SHALL not change the Cleanup Function's code, the Users table's keys, indexes, TTL setting, or stream, the Cognito user pool or app client, or any upstream template.
3. THE System SHALL not add a dependency to any production `package.json`.
4. Implementing agents SHALL not push any branch, SHALL not merge into `test`, `beta`, or `main`, and SHALL not call AWS for a deployed stage (W1).

## Open points raised while writing

None open. W1 was answered by the owner on 2026-12-22 and is recorded under "Decisions carried forward from PLAN.md".

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
af6029803d57 da80fa28d188 dfbceb868544 c98d6d436f5a 706f76f655d1 57f7387cf675 8008ba781df2 6369de834825
2845e3375a2f dce1d872a77d 9f12dd8314c3 fa5b977a996a 8e74e2a6ac0d a4b7691b9731 6dbbbacb98c8 77716b450948
11c65e722db4 6c5def6043f7 e22413e3011c 1d7cc53b34c5 ecbbce3d1b44 4029cd073f7c 3e427198dd1e e2c245202e6f
22c3116c6b00 3438a16832bb 2fa5d4ab8818 d50a84665e50 f8b62fe2d34a ece5631abd49 ab0698d11188 c7f9306f30bd
d6e5f153e1b2 ca6332d92ea3 53410fcda7e1 c64951a46871 050eda8ab37a b1433ac1567f 3bc504a982ab d049cf04ad2d
a1073ecb23b8 0eff52c89d6e b417286d1938 ebfff533875c a26fb40da328 ca8374ae9073 c926b7e4334e 9a267510bed1
7f3c52fd6a26 7e311dfc463e c55362710b25 16b677b36b62
-->
