# API keys expire 120 days after issue, the profile shows key and tier end dates, and admin-forced password changes work at login

> **Status**: Locked, 2026-12-22
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `12bbadb` on 2026-12-22

Paths are relative to `application-infrastructure/` unless they start at the repository root (`ARCHITECTURE.md`, `docs/`, `PRIVACY.md`).

## 1. Summary

Today an API key lives as long as its account, and both live as long as the key is used. The `KEY#<hash>` item in the Users table is the key, the tier, and the account at once. Its one `ttl` is pushed forward on every use, and its TTL delete removes the Cognito user. The profile page shows no key date, shows a stored tier end date that can be stale or malformed, cannot show the tier underneath a voucher, and always offers "Upgrade to Paid Tier". The login page has no handler for Cognito's `NEW_PASSWORD_REQUIRED` challenge, which produces the error in issue #10.

The recommended fix keeps the single record and adds a fixed key expiry next to it. A new `keyExpiresAt` attribute is set only when a key is issued, and the Read function checks it on its own clock. `ttl` keeps its current renewal rule and becomes the account's lifetime only, extended by the activities the issue lists. Profile sign-in is recorded through the profile endpoint. The profile endpoint and page show the key's dates and the resolved tier with what follows it. The login page completes the new-password challenge in place and sends a reset-required user to the existing forgot-password flow. Nothing new is deployed beyond an IAM attribute list change and code in the existing functions and layer.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `ttl` is set 120 days ahead at registration, regeneration, voucher redemption, lapse write-back, and renewed on use | Confirmed | `post-confirmation.js:252`, `key-regenerate.js:68`, `voucher-redeem.js:223`, `auth-resolver.js:170-188` (`refreshTtl`, 90-day threshold at `:34`, 120 days at `:37`), `auth-resolver.js:213-240` (`downgradeLapsedTier`) |
| 2 | Admin docs tell operators to set `ttl` 120 days ahead on a tier change | Confirmed | `docs/admin-ops/user-management.md:68`, `:102` |
| 3 | The key record is the user record | Confirmed | `key-regenerate.js:74-88` copies `email`, `tier`, `cognitoSub`, `tierExpiresAt`, fallback attributes; `post-confirmation.js:255-263` |
| 4 | A TTL delete removes the Cognito account | Confirmed | `template.yml:1077-1078` (stream `OLD_IMAGE`), `template.yml:1342-1382`; `cleanup-function/index.js` `isTtlDeletion` (REMOVE by `dynamodb.amazonaws.com`) and `isUserRecord` (`KEY#` with `cognitoSub`) then `AdminDeleteUser` |
| 5 | The Read function does not compare `ttl` with now; an expired item keeps working until deleted | Confirmed | `auth-resolver.js:380-440` reads the item and checks only presence (`:410-424`). AWS: expired items "might be deleted by the system at any time, typically within a few days after their expiration" and are still returned by reads ([DynamoDB TTL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html)) |
| 6 | The Read role's IAM conditions name each attribute | Confirmed | `template.yml:2088-2131` (`UsersTableAuthRead` seven attributes, `UsersTableAuthUpdate` six); projection at `auth-resolver.js:389` |
| 7 | `createdAt` is the key's creation time and shows as "Member since" | Confirmed | `key-regenerate.js:79`; `profile/index.html:44`, `:276-283` |
| 8 | `PRIVACY.md` says 180 days; code and admin docs say 120 | Confirmed | `PRIVACY.md:28`; `user-management.md:40` |
| 9 | Profile response has no key expiration | Confirmed | `services/profile.js:149-160` |
| 10 | API Key section shows no date; regeneration refreshes none | Confirmed | `profile/index.html:71-84`, `:395-425` |
| 11 | Profile returns no fallback tier | Confirmed | `services/profile.js:149-160` |
| 12 | Profile can show a past end date next to a restored tier | Confirmed by reading | `services/profile.js:152` returns the stored `tierExpiresAt`; `TierCommon.computeEffectiveTier` returns the fallback tier when lapsed (`tier-common/nodejs/effective-tier.js:220-251`). Also found: a malformed value gives tier `registered` and the page renders `new Date(malformed)`, which shows "Invalid Date" (`profile/index.html:252-257`) |
| 13 | JWT fallback passes `tierExpiresAt: null`; voucher handler redraws from the redeem response | Confirmed | `profile/index.html:360-380`, `:472-479`; redeem response `voucher-redeem.js:246-251` |
| 14 | Upgrade section is static with no tier check | Confirmed | `profile/index.html:100-106` |
| 15 | `accessibility-tests.jest.mjs` covers the profile page markup | Not confirmed | It covers only register, login, and forgot-password (`accessibility-tests.jest.mjs:9-17`). Profile has `profile/change-password.jest.mjs`, `auth-pages-sdk-gate.jest.mjs`, `external-scripts-pinned.jest.mjs` |
| 16 | Login calls `authenticateUser` with `onSuccess` and `onFailure` only; the SDK calls `newPasswordRequired` | Confirmed | `login/index.html:114-175`. The pinned 6.3.22 bundle (hash re-checked, matches) contains `newPasswordRequired` and `completeNewPasswordChallenge(newPassword, requiredAttributeData, callback, clientMetadata)` (`src/CognitoUser.js:586` in the package) |
| 17 | Other admin states fall to the generic branch that shows `err.message` | Confirmed | `login/index.html:172`. `AdminResetUserPassword` makes sign-in fail with `PasswordResetRequiredException` and expects the forgot-password confirm ([API](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminResetUserPassword.html)) |
| 18 | `forgot-password` already runs the code-based reset | Confirmed | `forgot-password/index.html:24-84` (request, confirm, success steps), `:309` `forgotPassword` |
| 19 | No admin procedure for a forced password change | Confirmed | `user-management.md` has no password section |
| 20 | `load-page.mjs` does not load the SDK, so a new flow needs a stub | Partially confirmed | The SDK is not loaded, but a mock already exists: `setupCognitoMock(extraMethods)` (`tests/helpers/load-page.mjs:84-145`), used by `login-unverified-tests.jest.mjs:30`. A new callback only needs a new mock behavior |
| 21 | `ExplicitAuthFlows` is SRP and refresh only | Confirmed | `template.yml:1126-1128`. `NEW_PASSWORD_REQUIRED` is answered through `RespondToAuthChallenge`, which these flows allow |

**Needs runtime verification**

| # | What | How (read-only unless stated) |
|---|------|------|
| R1 | How many existing records would expire at once under the legacy rule (Decision 10). Optional: Decision 10 gives every legacy key at least the grace period | Per stage, count `KEY#` items by `createdAt` age: `aws dynamodb scan --table-name <prefix>-<project>-<stage>-Users --projection-expression "pk, createdAt" --filter-expression "begins_with(pk, :k)"` with `--profile`. Read-only, small read cost. Ask before running |
| R2 | Whether the ID token carries `custom:tier`, which the profile's JWT fallback reads | Decode your own ID token on `test` (browser DevTools). The app client sets no `ReadAttributes`, and by default an app client reads only standard attributes and the two `_verified` flags ([CreateUserPoolClient](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateUserPoolClient.html)). If the claim is absent, the fallback always shows "Registered". Covered by `MANUAL.md` (Decision 19) |
| R3 | The challenge session lifetime for the new-password step | `aws cognito-idp describe-user-pool-client` on `test`, field `AuthSessionValidity` (range 3 to 15 minutes; the API reference does not state the default). Covered by `MANUAL.md` (Decision 19) |
| R4 | The admin-forced flows work end to end with the pinned SDK | Manual, on `test`: `admin-set-user-password --no-permanent` and `admin-reset-user-password` on a test user, then sign in. Changes a test user's state; covered by `MANUAL.md` (Decision 19) |

## 3. Current state

**Users record lifecycle.** `ARCHITECTURE.md:721-748` describes it. One `KEY#<hash>` item per user carries `email`, `cognitoSub`, `tier`, `tierExpiresAt`, `fallbackTier`, `fallbackExpiresAt`, `createdAt`, and `ttl`. The Read function resolves it once per request and makes at most one fire-and-forget write: the lapsed-tier write-back, or the `ttl` renewal when fewer than 90 days remain (`auth-resolver.js:267-273`). Both are conditional; the renewal has `attribute_exists(pk)` so it cannot recreate a record that regeneration deleted (`:180-182`). That guard came from [0-0-7-lapsed-tier-downgrade](../0-0-7-lapsed-tier-downgrade/PLAN.md) finding N10, which also made renewal apply to every tier (GitHub issue #5). Renewal on use is therefore deliberate: it is what keeps `paid` and `private` accounts alive.

**Account deletion.** `ttl` passing leads to the TTL delete, the stream, and `AdminDeleteUser` ([0-0-3-cognito-orphan-cleanup](../0-0-3-cognito-orphan-cleanup/design.md)). Deletes made by the application (key regeneration) are skipped because their principal is not `dynamodb.amazonaws.com`.

**Auth function.** One function serves the Cognito post-confirmation trigger and the three JWT endpoints (`routes/index.js`). Only `PostConfirmation_ConfirmSignUp` creates a record. Other trigger sources, including `PostConfirmation_ConfirmForgotPassword`, are echoed ([0-0-6-password-reset](../0-0-6-password-reset/requirements.md), requirement 3). The profile, regenerate, and redeem services find the record by the JWT `email` claim through `email-index` and use the first item (`profile.js:103`, `key-regenerate.js:57`, `voucher-redeem.js:213`). The profile service only reads. The Auth role already has `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, and `Query` on the table (`template.yml:1296-1305`).

**Tier rules.** One layer, `tier-common`, holds the expiry parser and `resolveRecordTier`, used by both functions (`effective-tier.js:293`). "Lapsed" means at or before now.

**Pages.** The profile page fetches `/auth/profile` with the ID token and falls back to JWT claims on a non-401 error (`profile/index.html:315-380`). The login page signs in with SRP and redirects to `/profile/` on success. Both load the pinned SDK and keep their buttons disabled until it loads ([0-0-8-pin-auth-page-cdn-script](../0-0-8-pin-auth-page-cdn-script/)).

**Post-deploy verification key.** The PostDeploy stage can use a stored private-tier key from `Mcp_PostDeployTestVerifyApiKey` for its advisory S2 checks (`docs/admin-ops/post-deploy-verification.md:11`, `:34`). Under this spec that key expires every 120 days.

## 4. Review

### 4.1 Security

- **Fixed key lifetime is a hardening.** A leaked key stops working at most 120 days after issue, instead of never while it is used. No exploit detail is involved, so the spec directory can be public as it is.
- **Enforce on the server's clock.** TTL deletion can lag by days (claim 5), so the expiry check must be in `resolveAuth`, after the item is read and before any write. A request with an expired key must make no write, which also satisfies the decision that it does not extend the account.
- **Fail closed.** A `keyExpiresAt` that does not parse should reject the key and log a warning without `pk`, `cognitoSub`, or email, as `TIER_EXPIRY_MALFORMED` does. The user can recover by regenerating.
- **Least privilege.** The Read function must read `keyExpiresAt` but never write it. Add it to `UsersTableAuthRead` only, and leave `UsersTableAuthUpdate` unchanged. Only the Auth function writes it (post-confirmation and regeneration).
- **Distinct expired message.** Telling a caller "API key expired" reveals only that a key it already holds once existed. That is low risk, and it saves a support round-trip (Decision 9).
- **Admin-forced password change.** Completing the challenge on the login page keeps the challenge session in page memory, as the SDK expects. Nothing is stored in `localStorage` or the URL. The user reaches the profile only after `completeNewPasswordChallenge` succeeds, because only then does Cognito issue tokens. Error text must come from page-owned literals, as the existing login branches do (`login/index.html:157-169`). The current generic branch writes `err.message` with `textContent`, which is safe from injection but shows raw SDK text.
- **Identity lookup by email (observation).** The three JWT endpoints find the record by the token's `email` claim and do not compare the record's `cognitoSub` with the token's `sub`. The app client sets no `WriteAttributes`, so by default users can change their own standard and custom attributes ([CreateUserPoolClient](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateUserPoolClient.html)). In a pool with email as the username attribute, Cognito does not let two users hold the same email ([user pool attributes](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html)), which limits this. Records whose email no longer matches their Cognito user can still exist. This spec adds a write to the profile endpoint, so that write should be conditional on the record's `cognitoSub` matching the token's `sub` (Include). Moving all lookups to `sub` is a spin-off (Decision 20). Keep further detail out of this public plan.
- **Custom attributes are user-writable (observation).** `custom:tier` and `custom:api_key` can be changed by their own user through `UpdateUserAttributes`. No server code trusts them; they are a display hint and a hash copy. This spec must not start trusting any Cognito attribute. Restricting `WriteAttributes` is a spin-off (Decision 20).

### 4.2 Software engineering

- **One rule, one place.** The 120-day and 90-day numbers appear in five files (claim 1). The key-expiry rule, the legacy rule (Decision 10), and the account renewal rule belong in `tier-common` next to `resolveRecordTier`, used by the Read function and the profile service, as the 0-0-7 and 0-0-8 specs did for tiers and windows.
- **Data compatibility.** Existing items have no `keyExpiresAt`. A missing value needs a defined rule (Decisions 10 and 21) rather than a backfill, because a backfill is an operational step on three stages. Format: an ISO 8601 UTC string, like `tierExpiresAt`, so the same parser and the profile's date display apply.
- **Write paths after the change.** Registration and regeneration set `keyExpiresAt` and `ttl`. Voucher redemption, admin tier changes, lapse write-back, valid-key use, and profile sign-in touch `ttl` only. Nothing else writes `keyExpiresAt`. Regeneration and redemption set `ttl` to now + 120 days without the 90-day check today. That never shortens a `ttl` set by the rule, so it stays.
- **Regeneration is the recovery path.** An expired key is fixed by signing in and regenerating. Regeneration already finds the record by email and does not depend on the key, so it works after expiry.
- **Tests that change.** Auth: `post-confirmation.test.js`, `key-regenerate-service.test.js`, `profile-service.test.js`, `profile-controller.test.js`, `profile-response*.property.test.js`, `key-regenerate-response.property.test.js`, `voucher-redeem-*.test.js`, `user-dao.test.js`. Read: `auth-resolver*.property.test.js`, `key-regeneration.property.test.js`, `unit/utils/auth-resolver.test.js`. Layer: new unit and property tests for the expiry rule at the boundary (expiry equal to now is expired, as for tiers). Static: new login tests for both admin states using `setupCognitoMock`, and the first profile display tests (tier, key dates, upgrade section).
- **Duplicate records per email.** "First matching record" (`profile.js:103`) is an existing assumption. This spec does not change it (Note).
- **Regeneration is not atomic.** Delete, put, then the Cognito update are three calls (`key-regenerate.js:70-94`). A failure after the delete leaves the user with no record and a 422 on every later call. This predates this spec; it becomes more visible because every user must now regenerate every 120 days (Decision 20).

### 4.3 Cloud engineering

- **Topology.** The request path is unchanged: API Gateway, Read function `live` alias, Users table. The only template change is the attribute list in `UsersTableAuthRead`, an in-place policy update, plus a projection change in code. No new table, index, trigger, or function in the recommended option.
- **Gradual deployment.** On PROD-type stages the Read function shifts gradually. During the shift the old version ignores `keyExpiresAt` and the new one enforces it, so an expired key can work on some requests for about 30 minutes. That is acceptable. The new Auth function starts writing `keyExpiresAt` at once, which the old Read version ignores.
- **Rollback.** Rolling back the Read function makes expired keys work again until their account `ttl`. No data needs restoring.
- **Ordering.** The Read role's new attribute must be in place before the Read code requests it, or the `GetItem` with the projection is denied and the resolver degrades every key to public (`auth-resolver.js:398-407`). Both are in one stack update. Design must confirm from the template's dependencies that the role's policy updates before the new function version takes traffic, and `test` must show it (Decision 19).
- **Operations.** Every user, the post-deploy verification key, and any agent or CI key must be regenerated every 120 days. The post-deploy S2 checks are advisory, so an expired verification key gives WARN lines, not a failed stage. Document the rotation in `post-deploy-verification.md`.
- **Observability.** Log one line per expired-key rejection (for example `API_KEY_EXPIRED`) without identifiers, so a CloudWatch Logs Insights query can count them after release. No alarm is proposed.
- **Cost.** One extra projected attribute on an existing read. A profile visit adds at most one conditional write per user per about 30 days (Decision 12).

## 5. Gaps and observations

- **What the user sees when the key has expired.** The issue does not say. The profile should state that the key expired on a date and point to "Regenerate API Key".
- **Response header and CORS.** If a header carries the key expiry (Decision 11), browsers only see it if CORS exposes it. MCP clients are not browsers, so this matters only for browser-based callers. Check the API's CORS configuration in design.
- **Users created by `AdminCreateUser`.** That path does not run post-confirmation, so such a user has no Users record and the profile returns 422. The admin procedure written for this spec should not recommend `AdminCreateUser`, and should say so.
- **`TemporaryPasswordValidityDays`** is not set, so a temporary password is valid for 7 days, the default ([PasswordPolicyType](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_PasswordPolicyType.html)). The admin procedure should state it.
- **Account end date on the profile.** The issue does not ask to show when the account will be deleted. Not planned.
- **Docs to update.** `ARCHITECTURE.md` (User record lifecycle, item shape), `docs/admin-ops/user-management.md` (record table, tier changes must not touch `keyExpiresAt`, new forced-password section), `docs/admin-ops/post-deploy-verification.md` (key rotation), `PRIVACY.md:28` (Decision 18), end-user docs (`docs/end-user/integration/README.md`, `docs/end-user/troubleshooting/README.md`: key lifetime, the expired-key error, how to regenerate), `template-openapi-spec.yml`, `CHANGELOG.md` (a Breaking Changes entry: keys now expire).

## 6. Proposed approach

1. **Data model** (Decision 8). The `KEY#` item gains `keyExpiresAt`, an ISO 8601 UTC string set to issue time + 120 days at registration and regeneration, and never written anywhere else. `ttl` keeps its name and renewal rule and now means only the account's lifetime. The Cleanup Function and the stream are unchanged. A new `accountCreatedAt` (ISO 8601 UTC) is written at registration and copied on regeneration (Decision 13).
2. **Shared rules in `tier-common`**.
   - Constants: key lifetime 120 days, account lifetime 120 days, renewal threshold 90 days, and the legacy grace date, `2027-01-31T00:00:00Z` (Decision 21).
   - A key-expiry function returns the key's state (`active`, `expired`, or `malformed`) and its expiry for a record and a time. Expired means at or before now, as for tiers. When `keyExpiresAt` is missing, the expiry is the later of `createdAt` + 120 days and the grace date. A missing or unparseable `createdAt` gives the grace date (Decision 10).
   - The account-renewal check moves here from `auth-resolver.js`, so the Read function and the profile endpoint share it.
3. **Read function**.
   - Project `keyExpiresAt` and `createdAt`, and add both names to `UsersTableAuthRead` only. `UsersTableAuthUpdate` is unchanged.
   - After the item is found: an expired or malformed key returns HTTP 401, JSON-RPC `-32001`, message "API key expired", and makes no write (Decision 9). A malformed value also logs a warning with no `pk`, `cognitoSub`, or email. Each expired-key rejection logs one line without identifiers.
   - Otherwise behavior is unchanged: the lapse write-back or the renewal, each of which extends the account.
   - Every response to a request with a valid key carries a header with the key's expiry as an ISO 8601 UTC date (Decision 11). Design picks the header name and checks the API's CORS expose-headers setting.
4. **Auth function**.
   - Post-confirmation writes `keyExpiresAt` and `accountCreatedAt`.
   - Regeneration writes a new `keyExpiresAt`, `createdAt`, and `ttl`. It copies `accountCreatedAt`, or the existing `createdAt` when `accountCreatedAt` is absent, with the tier and fallback fields. The response includes the new key's issue and expiry dates.
   - Voucher redemption keeps its `ttl` write and never touches `keyExpiresAt`. Its response carries the fields the tier display needs (Decision 14).
   - The profile endpoint records sign-in on each successful `GET /mcp/auth/profile` (Decision 12). It applies the renewal rule with a conditional update that requires the item to exist and its `cognitoSub` to equal the token's `sub`. A lost condition or a write error is logged and does not fail the request.
   - The profile response adds the key's issue date, expiry, and state, "Member since" (`accountCreatedAt`, else `createdAt`), the resolved tier's end date instead of the stored one, and the next tier with its end date.
5. **Profile page**.
   - The API Key section shows when the key was issued and when it expires. In the last 14 days it shows a notice, and after expiry a notice to regenerate. Both dates update after regeneration.
   - The tier section follows Decision 14: the resolved tier, its end date, and "Then: <next tier>". There is no date for an undated or malformed value, and the JWT fallback shows the tier only.
   - The upgrade section is hidden for `paid` and `private`, whatever the source, and shown for `registered` (Decision 15). In the JWT fallback it follows the tier shown.
   - "Member since" shows the profile's value. The JWT fallback hides it.
6. **Login page** (Decisions 16, 17).
   - A `newPasswordRequired` callback shows a new-password step on the same page. It has a page-owned notice that an administrator requires a new password, and uses the shared password validator and its confirm field. It calls `completeNewPasswordChallenge` with no extra attributes and goes to `/profile/` on success.
   - If the challenge session has expired, the page shows a page-owned "start again" message and returns to the sign-in form.
   - On `PasswordResetRequiredException`, the page shows a page-owned notice and sends the user to `/forgot-password/` with the email filled in. That page shows an "administrator requested a password reset" notice for this case.
   - The generic `err.message` branch becomes a page-owned message.
7. **Contracts and docs**.
   - Update `template-openapi-spec.yml` for the profile, regenerate, and redeem responses, the expired-key error, and the new header, following `.kiro/steering/openapi-spec-sync.md`.
   - Update `ARCHITECTURE.md` and `docs/admin-ops/user-management.md`. The latter gets the record table, a note that tier changes still set `ttl` and must not touch `keyExpiresAt`, and a new section on forcing a password change. That section uses `admin-set-user-password --no-permanent` and `admin-reset-user-password`, says temporary passwords last 7 days, and says not to use `admin-create-user`.
   - Add key rotation to `docs/admin-ops/post-deploy-verification.md`.
   - Change `PRIVACY.md:28` to the wording in Decision 18.
   - Cover key lifetime, the expired-key error, the header, and regeneration in the end-user docs.
   - Add a CHANGELOG Breaking Changes entry (keys now expire; legacy keys get the grace date).
8. **Verification** (Decision 19).
   - Unit and property tests as listed in 4.2. They include the expiry boundary, the legacy rule, the no-write-on-expired rule, IAM attribute lists matching the projection, and both login states with `setupCognitoMock`.
   - A `MANUAL.md` for `test` covers:
     - a valid key, and its header
     - an expired key, made by setting `keyExpiresAt` in the past on a test user's item with `update-item`, as the admin docs already do for tiers
     - a legacy item
     - profile dates and tier cases
     - regeneration and voucher redemption
     - both admin password flows
     - R2 and R3
     - a valid key keeping its tier right after deploy (the IAM ordering check)
   - R1 is optional under Decision 10. Run it before release only if you want the numbers for the CHANGELOG entry.
9. **Release** (Decision 21). Add a step to `.kiro/skills/prepare-release/SKILL.md` and `docs/developer/release-process.md`. The step confirms that the `tier-common` grace date is at least 30 days after the release date. If it is not, the step moves the date and reruns the layer, Read, and Auth tests. The CHANGELOG Breaking Changes entry states the date.

**Alternatives considered for the data model**

| Option | Summary | Why not chosen |
|--------|---------|----------------|
| Separate `USER#<sub>` account item and `KEY#<hash>` key item with its own TTL | Matches "the key record is removed soon after expiry" literally | Two reads per API request, or a copy of the tier on the key that every tier write must keep in sync. Needs a migration of every item, a new key schema for lookups by user, changes to the cleanup filter, and new IAM. Much larger for the same behavior |
| Make `ttl` the key expiry and keep accounts alive some other way | Reuses TTL deletion for keys | The TTL delete would still remove the tier and trigger the Cognito delete, contrary to the decided constraints |
| A scheduled function that expires keys | Removes stale key items on time | A new scheduled resource, and it still needs the on-request check because of timing |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Move the 120-day and 90-day numbers into `tier-common` constants | Include | Five copies today; the key and account rules must not drift | S | Low |
| Profile shows the resolved tier's end date, and no date for a malformed value | Include | Part of intent 3; fixes claim 12 | S | Low |
| Profile write conditional on `cognitoSub` matching the token | Include | The new write must not touch a record that belongs to another Cognito user | S | Low |
| Replace the login page's raw `err.message` with page-owned text | Include | Same page, same change; matches the existing security comments | S | Low |
| Document key rotation for the post-deploy verification key | Include | That key now expires every 120 days | S | Low |
| JWT endpoints look up the record by `sub` instead of `email` | Spin off, filed privately (Decision 20) | Changes three services and needs a `sub` index or a different key; separate from expiry | M | Medium |
| Set `ReadAttributes` and `WriteAttributes` on the web app client | Spin off (Decision 20), [#37](https://github.com/63Klabs/atlantis-mcp/issues/37) | Users can write their own custom attributes; also affects R2. Needs care so sign-up still works | S | Medium |
| Make key regeneration atomic (`TransactWriteItems`) | Spin off (Decision 20), [#38](https://github.com/63Klabs/atlantis-mcp/issues/38) | Pre-existing; more users regenerate under this spec | M | Low |
| JWT validator checks `aud` or `client_id` and requires `exp` | Spin off (Decision 20), [#39](https://github.com/63Klabs/atlantis-mcp/issues/39) | `jwt-validator.js:309-323` checks only `exp` (when present), `iss`, and `token_use`. One client today | S | Low |
| Cleanup function logs `cognitoSub` at info level | Note | `cleanup-function/index.js`; an identifier, not a secret | S | Low |
| `AdminCreateUser` users have no Users record | Note | Documented as unsupported in the new admin procedure | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Many keys stop working on release day | Legacy grace date (Decisions 10 and 21); CHANGELOG Breaking Changes entry; profile notice in the last 14 days; expiry header |
| The release slips past the grace date set in code, so legacy keys get less than the intended notice | Release checklist step confirms the date is at least 30 days after release and moves it if not (Decision 21) |
| Read role denies the new projection and every key degrades to public | Same stack update; design confirms the dependency order; `MANUAL.md` checks a valid key's tier right after deploy on `test` |
| An expired key keeps working on old Read versions during a gradual shift | Accepted; about 30 minutes on PROD-type stages |
| Users miss the expiry and lose access to automated clients | Expiry header on every valid response; profile date and notice; end-user docs |
| The post-deploy S2 checks warn after the verification key expires | Rotation documented; S2 is advisory |
| The new-password step fails after the challenge session expires | Page-owned "start again" message; R3 records the session length |
| The profile write races key regeneration | Conditional on `attribute_exists(pk)` and matching `cognitoSub`; a lost condition is skipped, as in the Read function |
| A legacy user's "Member since" shows a date later than their real sign-up | Accepted (Decision 13): it is the earliest date the record holds |

## 9. Locked decisions

D1 to D7 were decided with the user before planning (ISSUE.md). Decision 8 onward come from the answers in Section 10 and keep their question numbers.

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | All five items ship in this one spec | User decision |
| D2 | A key's 120 days are fixed at issue (registration or regeneration). Use, voucher redemption, and admin tier changes do not extend the key | Completes the "Far Out" item "ensure all API keys expire even when used" |
| D3 | Voucher redemption and admin tier changes extend the account; the account, tier, and Cognito user stay after the key expires | User decision |
| D4 | Activities that extend the account: a request with a valid key, the lapse write-back, profile sign-in, key regeneration, voucher redemption, an admin tier change | "Any activity that shows interest or intent" |
| D5 | Failed sign-ins and requests with an expired or unknown key do not extend the account | Could be malicious; the follow-up is a reset or a regeneration |
| D6 | Account extension uses today's renewal rule (fewer than 90 days left: set to now + 120 days), moved from the key to the account | Accounts are deleted 90 to 120 days after the last qualifying activity |
| D7 | Pages use the v6 SDK API on the pinned 6.3.22 file; new pages pass `external-scripts-pinned.jest.mjs`; no upstream template edits | Project constraints |
| 8 (Q1 A) | One record per user; new `keyExpiresAt` attribute checked on every request; `ttl` is the account lifetime only; cleanup unchanged | Meets D2 to D6 with one attribute and one IAM list change |
| 9 (Q2 A) | Expired key: HTTP 401, JSON-RPC `-32001`, message "API key expired" | Only a holder of the key sees it, and it says what to do |
| 10 (Q3 B) | A record without `keyExpiresAt` expires at the later of `createdAt` + 120 days and a grace date at least 30 days after the release (fixed by Decision 21). The Read function projects `createdAt` | No legacy key stops before users have had notice; young keys keep their natural date |
| 11 (Q4 B) | Warning on the profile (date always, notice in the last 14 days and after expiry) and in a response header on every response to a valid key | The header reaches users who never open the profile |
| 12 (Q5 A) | A successful `GET /mcp/auth/profile` records profile sign-in and extends the account by D6, conditional on the item existing and `cognitoSub` matching | Server-side, existing permissions, never runs for a failed sign-in |
| 13 (Q6 B) | New `accountCreatedAt`, written at registration and copied on regeneration; legacy records take their current `createdAt` at the next regeneration; "Member since" shows it, else `createdAt` | Keeps "Member since" stable from now on without a new permission |
| 14 (Q7 A) | Show the resolved tier and its end date, then "Then: <next tier>" (the remembered lower tier with its date when still valid, else "Registered"); no date for undated or malformed values; the JWT fallback shows the tier only | Uses what the record already holds; dated admin tiers follow the same rule |
| 15 (Q8 A) | Hide the upgrade section for `paid` and `private`, whatever the source; show it for `registered` | Nothing to act on while payment is "coming soon" |
| 16 (Q9 A) | Support both the temporary password (`NEW_PASSWORD_REQUIRED`) and the code-based admin reset (`PasswordResetRequiredException`) | The reset case is a small branch into an existing flow |
| 17 (Q10 A) | New-password step on the login page; reset-required users go to `/forgot-password/` with the email filled in and an administrator notice | The challenge session never leaves the page; no new page |
| 18 (Q11 A) | `PRIVACY.md`: "Accounts are deleted when 90 to 120 days pass without activity (using a valid API key, signing in to the profile, regenerating a key, or redeeming a voucher). API keys expire 120 days after they are issued." | The statement must not promise longer retention than the code gives |
| 19 (Q12 A) | Unit and property tests plus a `MANUAL.md` on `test`; no browser test suite | Matches how 0-0-8 verified the auth pages |
| 20 (Q13) | Spin-offs: (a) lookup by `sub` goes through a private security report first, then a separate issue; (b), (c), (d) become separate issues. None is created by this skill | User decision |
| 21 (Q14 A) | The grace date is a constant in `tier-common`, initially `2027-01-31T00:00:00Z`. The release checklist gains a step to confirm it is at least 30 days after the release date and to move it if not | One place to change, covered by unit tests; the release checklist already holds steps like this. The alternative, a template parameter, would touch the SAM config repository and need a fail-closed rule for an empty value |

Section 10 history: Q1 to Q13 were answered in pass 1 and Q14 in pass 2, all with the recommended option.

## 10. Open questions and recommendations

No open questions.
