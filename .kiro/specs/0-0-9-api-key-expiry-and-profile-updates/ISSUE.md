# API keys expire 120 days after issue, the profile shows key and tier end dates, and admin-forced password changes work at login

Source: the first `TODO.md` item under 0-0-9 (target late December 2026), with GitHub issue [#10](https://github.com/63Klabs/atlantis-mcp/issues/10) folded in. The expiry part of the "Far Out" item "Supplement api key with better auth and ensure all API keys expire even when used. (Email? response Header?)" is also folded in. Its "better auth" part is not. Line references were checked against the working tree on the `dev` branch while v0.0.9 was unreleased.

This is a scoping document. It names the behavior wanted and the code each part touches. Design choices are listed under [Open points for planning](#open-points-for-planning) and are left for `PLAN.md`.

## Intent

1. **Key expiry.** Every API key stops working 120 days after it was issued, including a key that is used every day. Using a key never extends its life. This completes the "Far Out" item "ensure all API keys expire even when used".
2. **Key expiration on the profile.** The profile page shows the current key's expiration date, even though the key itself is never shown again after it is issued.
3. **Tier expiration on the profile.** The profile page shows when the current tier ends. When the tier comes from a voucher, it shows the voucher's end date and then the underlying tier and its end date.
4. **Upgrade section.** The profile page does not show "Upgrade to Paid Tier" to a user who already has the `paid` or `private` tier.
5. **Admin-forced password change (issue #10).** When an administrator requires a user to change their password, signing in leads the user to set a new password instead of showing an error, and the user cannot reach the profile until the password is changed. Today the login page shows the alert `n.newPasswordRequired is not a function`.

## Given constraints

- The sign-in and profile pages use the `amazon-cognito-identity-js` v6 API (`CognitoUserPool`, `CognitoUser`) on the version pinned by [0-0-8-pin-auth-page-cdn-script](../0-0-8-pin-auth-page-cdn-script/) (`6.3.22`, with its integrity hash).
- Any new page passes `application-infrastructure/src/static/tests/external-scripts-pinned.jest.mjs`.
- No change to upstream Atlantis templates (`AGENTS.md`).
- All five items ship in this one spec.
- A key's 120 days are fixed when the key is issued (registration or regeneration). Using the key, redeeming a voucher, and an administrator's tier change do not extend it.
- Redeeming a voucher and an administrator's tier change do extend the life of the account. The key expires on its own date, and the account, with its tier and Cognito user, stays.
- **Any activity that shows interest in or intent to use the account extends it:**
  - an authenticated API request with a valid key
  - the Read function's write-back of a lapsed tier
  - signing in to the profile
  - key regeneration
  - voucher redemption
  - an administrator's tier change
- **Failed attempts do not extend the account.** A failed sign-in could be malicious, and the expected follow-up is a password reset. A request with an expired or unknown key does not count either.
- **The account extension uses today's key renewal rule.** When fewer than 90 days remain, set the account's life to 120 days ahead (`refreshTtl`, `auth-resolver.js:170-188`). The calculation moves from the key to the account, and the key keeps only its fixed 120 days. Under this rule an account is deleted between 90 and 120 days after its last qualifying activity.

## Current behavior and affected areas

### 1. Key expiry

A key never expires while it is used. The `KEY#` record's DynamoDB `ttl` is set 120 days ahead in five places and pushed forward on use:

| Where | What sets `ttl` |
|-------|-----------------|
| `src/lambda/auth-function/handlers/post-confirmation.js:252` | Registration (Cognito post-confirmation) |
| `src/lambda/auth-function/services/key-regenerate.js:68` | Key regeneration (old record deleted, new record written) |
| `src/lambda/auth-function/services/voucher-redeem.js:223` | Voucher redemption |
| `src/lambda/read-function/utils/auth-resolver.js:170-188` (`refreshTtl`) | Every authenticated request when fewer than 90 days remain: reset to 120 days ahead |
| `src/lambda/read-function/utils/auth-resolver.js:222-237` (`downgradeLapsedTier`) | Write-back of a lapsed tier |

`docs/admin-ops/user-management.md` (lines 68, 102) also tells administrators to set `ttl` 120 days ahead when changing a tier by hand.

Paths here and below are relative to `application-infrastructure/` unless they start at the repository root.

Facts that make this more than a TTL change:

- **The key record is the user record.** The `KEY#<hash>` item holds the tier, `tierExpiresAt`, `fallbackTier`, `fallbackExpiresAt`, `email`, `cognitoSub`, and `createdAt` (`key-regenerate.js:74-88`). There is no separate account record.
- **A TTL delete removes the Cognito account.** The Users table stream (`template.yml`, `UsersTable` from line 1053, `StreamSpecification` at 1078) triggers the Cleanup Function (`template.yml:1342-1400`, `src/lambda/cleanup-function/`), which deletes the matching Cognito user on a TTL `REMOVE` of a `KEY#` record (`ARCHITECTURE.md:745-748`). If `ttl` became a fixed 120 days from issue, an active user's account and tier would be deleted with the key.
- **The Read function does not compare `ttl` with the current time.** `resolveAuth` (`auth-resolver.js:380-440`) projects `ttl` only for renewal. An expired key keeps working until DynamoDB deletes the item, which AWS does some time after expiry, not at the moment it passes.
- **The Read role's IAM conditions name each attribute.** `UsersTableAuthRead` and `UsersTableAuthUpdate` (`template.yml:2096-2131`) list the attributes the Read function may read and write (`dynamodb:Attributes`). A new attribute on the record has to be added there, and the projection at `auth-resolver.js:389` has to request it.
- **`createdAt` is the key's creation time, not the account's.** Regeneration writes a new `createdAt` (`key-regenerate.js:79`), and the profile shows it as "Member since" (`src/static/public/profile/index.html:44`, `displayCreatedAt` at 276-283). It changes every time a key is regenerated.
- **Documentation disagrees on inactivity.** `PRIVACY.md:28` says free accounts are deleted after 180 days of inactivity. The code and `docs/admin-ops/user-management.md:40` say 120 days.

Other code that reads or tests `ttl` or the record shape:

- `src/lambda/layers/tier-common/nodejs/effective-tier.js` (`resolveRecordTier`, shared by both functions)
- `src/lambda/auth-function/models/user.js` (`updateUserTier` at 198-240 writes `ttl`)
- Tests: `src/lambda/auth-function/tests/unit/{post-confirmation,key-regenerate-service,voucher-redeem-service,user-dao}.test.js`, `src/lambda/read-function/tests/property/{auth-resolver,auth-resolver-preservation,key-regeneration}.property.test.js`, `src/lambda/cleanup-function/tests/unit/cleanup-handler.test.js`

### 2. Key expiration on the profile

- `src/lambda/auth-function/services/profile.js:149-160` returns `email`, `tier`, `tierExpiresAt`, `createdAt`, and `rateLimits`. It returns no key expiration.
- `src/static/public/profile/index.html:71-84` (API Key section) says the key is not displayed and offers regeneration. It shows no date. The regeneration handler (395-425) does not refresh any date after a new key is issued.
- `template-openapi-spec.yml`: `/mcp/auth/profile` (line 184) and the profile response schema (around 409). Changes to the response follow `.kiro/steering/openapi-spec-sync.md`.

### 3. Tier expiration on the profile

- `profile.js` returns the stored `tierExpiresAt` only (line 152). It does not return `fallbackTier` or `fallbackExpiresAt`, so the page cannot show the tier underneath a voucher.
- `profile.js:152` returns the stored `tierExpiresAt` even when `resolveRecordTier` resolved a lapsed tier to its fallback and the Read function has not yet written it back. PLAN should confirm whether the page can then show a past end date next to the restored tier.
- `profile/index.html:252-257` shows "Tier expires" only when `tierExpiresAt` is set. The JWT fallback paths (360-380) pass `tierExpiresAt: null`. The voucher success handler (472-479) redraws the tier from the redeem response.
- The voucher redeem response is built in `src/lambda/auth-function/services/voucher-redeem.js:245-251` and described in `template-openapi-spec.yml` (around 457).
- Voucher rules that decide what the page has to describe: `decideRedemption` (`voucher-redeem.js:100-170`) and the remembered lower tier from [0-0-7-lapsed-tier-downgrade](../0-0-7-lapsed-tier-downgrade/).

### 4. Upgrade section

- `profile/index.html:100-106` is a static "Upgrade to Paid Tier" section with no tier check.
- The section has no test. `src/static/tests/accessibility-tests.jest.mjs` covers the page's markup in general.

### 5. Admin-forced password change (issue #10)

Issue #10 reports that when an administrator requires a password change, signing in shows the alert `n.newPasswordRequired is not a function`. It asks that the user be sent to a password change step with a notice that the administrator requested it, and not reach the account until done.

- `src/static/public/login/index.html:114-170`: `authenticateUser` is called with `onSuccess` and `onFailure` only. The SDK calls `newPasswordRequired` when Cognito returns the `NEW_PASSWORD_REQUIRED` challenge, and there is no such callback. Other admin-initiated states (for example a reset that makes sign-in fail with a reset-required error) fall into the generic `onFailure` branch at 165-168, which shows `err.message`.
- `src/static/public/forgot-password/index.html` already runs the code-based reset from [0-0-6-password-reset](../0-0-6-password-reset/).
- `src/static/public/js/password-validator.js` and `src/lambda/auth-function/utils/password-validator.js` hold the password rules the new step must match. The pool's `PasswordPolicy` is in `template.yml` (from line 1116).
- `CognitoUserPool` in `template.yml` (from line 1093): `ExplicitAuthFlows` allows SRP and refresh only (line 1128).
- `docs/admin-ops/user-management.md` has no procedure for an administrator to require a password change.
- Tests: `src/static/tests/login-unverified-tests.jest.mjs` and `src/static/tests/auth-pages-sdk-gate.jest.mjs` cover the login page. `src/static/tests/helpers/load-page.mjs` does not load the SDK, so a new flow needs a stub.

### Documentation

- `ARCHITECTURE.md:721-748` (User record lifecycle)
- `docs/admin-ops/user-management.md` (lines 40, 68, 102, 145-147, 159)
- `PRIVACY.md:28`
- End-user docs that describe keys and the profile, such as `docs/end-user/integration/README.md` and `docs/end-user/troubleshooting/README.md`
- `CHANGELOG.md` under `v0.0.9 (unreleased)`

## Non-goals

- Server-to-server keys that can be rotated, and authentication beyond API keys (the "better auth" part of the folded-in "Far Out" item, and the separate S2S item in `TODO.md`).
- Profile session timeout and auto refresh (separate "Future" item).
- Migrating to `amazon-cognito-identity-js` 10.x (separate "Future" item).
- Paid subscriptions and payment.
- Consolidating the pricing table (separate "Future" item).

## Open points for planning

- **Key and account lifetimes.** How a key can expire after 120 days without the TTL delete removing the user's tier and Cognito account. This includes what record keeps the account and tier, and what still uses DynamoDB TTL and the Cleanup Function.
- **Privacy statement.** `PRIVACY.md:28` says 180 days of inactivity. The decided rule deletes an account 90 to 120 days after its last qualifying activity. PLAN decides the wording that replaces it.
- **Where profile sign-in is recorded.** The profile endpoint only reads today (`services/profile.js`). The Auth function's role can already update the Users table (`UsersTableReadWriteAccess`, `template.yml:1296`). Which event counts as "signing in to the profile" (Cognito authentication on the login page, or a successful call to `/mcp/auth/profile`), and where the extension is written.
- **Enforcement point.** Whether the Read function rejects an expired key on its own clock instead of waiting for the TTL delete, and what the client receives (status, JSON-RPC error code, message).
- **Existing keys at deployment.** Keys issued before v0.0.9 have no fixed expiry, and some have been renewed many times. What expiration date they get, and whether users are warned.
- **Warning before expiry.** Whether and how a user is warned before the key expires. The folded-in "Far Out" item names email and a response header as candidates. There is no email channel today (SES is a separate "Far Out" item), and the profile page is the other place a user could see it.
- **"Member since".** Whether the profile keeps showing the key's `createdAt` or shows an account creation date.
- **Profile response shape.** The fields the profile endpoint adds for the key expiration and the tier underneath a voucher, and how the OpenAPI spec and the redeem response change with it.
- **Tier display rules.** What the page shows for each case: a tier with no end date, a voucher tier over `registered`, a voucher over a dated `paid`, a lapsed tier not yet written back, and the JWT fallback when the profile endpoint fails.
- **Upgrade section rules.** Whether it is hidden or replaced for `paid` and `private`, and what a user with a voucher-based `paid` tier sees.
- **Which admin actions to support.** Which administrator actions this covers (a temporary password that forces a change at next sign-in, a reset that requires a code, or both), the administrator procedure to document, and the CLI commands for it.
- **Where the new password is set.** A new step on the login page or a new page. A new page must pass the pinned-script test. What the user sees before the change is done, and how the "administrator requested a password change" notice is worded.
- **Verification.** There is no automated browser test. Which flows need a manual check on the `test` stage (see the `manual-cli-tests` skill), including forcing a password change on a test user.

## Related

- [0-0-3-user-profile-enhancement](../0-0-3-user-profile-enhancement/)
- [0-0-3-cognito-orphan-cleanup](../0-0-3-cognito-orphan-cleanup/)
- [0-0-4-key-hashing-for-auth](../0-0-4-key-hashing-for-auth/)
- [0-0-6-password-reset](../0-0-6-password-reset/)
- [0-0-7-lapsed-tier-downgrade](../0-0-7-lapsed-tier-downgrade/)
- [0-0-8-pin-auth-page-cdn-script](../0-0-8-pin-auth-page-cdn-script/)
- GitHub issue [#10](https://github.com/63Klabs/atlantis-mcp/issues/10)
