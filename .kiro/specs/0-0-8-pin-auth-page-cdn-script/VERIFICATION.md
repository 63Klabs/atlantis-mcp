# Verification record: 0-0-8-pin-auth-page-cdn-script

Tasks 1 to 6 were run on 2026-12-11 (UTC) on `dev` at `29fff90`, with the changes uncommitted. Task 7 (commit and push) and later run separately.

## Pin used

- Version: `6.3.22`. `data.jsdelivr.com/v1/packages/npm/amazon-cognito-identity-js/resolved?specifier=6` returned `6.3.22`, so the version did not move (Requirement 1.5 not triggered).
- Integrity: `sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi`, computed with `openssl dgst -sha384 -binary | openssl base64 -A` from the jsDelivr bytes. Same value as in PLAN.md and design.md.
- Provenance:
  - `@6` and `@6.3.22` files compared with `cmp`: identical, 112,313 bytes. Both responses: `HTTP/2 200`, `x-jsd-version: 6.3.22`, `access-control-allow-origin: *`.
  - Cache headers: `@6` `public, max-age=604800, s-maxage=43200`; `@6.3.22` `public, max-age=31536000, s-maxage=31536000, immutable`.
  - npm tarball `amazon-cognito-identity-js-6.3.22.tgz`: its sha512 equals npm `dist.integrity` (`sha512-FcBgh4QS2OIusMak+YVgOQTvdhBDgz7uOkblRN5W8d8teWvCLdJ9uNVgwQ5ivDdlmUqR259JvKLido1X3J2Qiw==`).
  - Tarball `package/dist/amazon-cognito-identity.min.js` compared with the jsDelivr file: byte-identical.
  - npm dist-tags: `latest` is `10.0.0`, `stable-5` is `6.3.22`. `6.3.22` is not deprecated.
- Date checked: 2026-12-11. The temporary directory under `/tmp` was deleted after the check.

## Local tests

All runs called Jest directly in `application-infrastructure/src/static` with `timeout`. No stray Jest processes before or after any run.

- Baseline (before any edit): 13 suites, 268 tests, all passing (3.2 s).
- Red, guard test `external-scripts-pinned.jest.mjs` against the unchanged pages: 23 tests, 2 failed, 21 passed.
  - Failed: "every external tag uses https, an allowlisted host, an exact version, integrity, and crossorigin (R1 to R5)", with R3, R4, and R5 failures for all four `@6` tags.
  - Failed: "each auth page loads the Cognito SDK exactly once, at major version 6, and no other page loads it (R7, R8)", with an R8 failure for all four tags (R7 itself passed).
  - Passed: every fixture test, the scan sanity test, and R6 (the four old tags are identical).
- Red, page tests `auth-pages-sdk-gate.jest.mjs` against the unchanged pages: 20 tests, 16 failed, 4 passed.
  - Failed on all four pages: "buttons start disabled in markup", "noscript note present", "SDK loaded: buttons stay disabled until the last event listener is attached", and "SDK missing: message shown, buttons stay disabled" (the page script threw `AmazonCognitoIdentity is not defined`).
  - Passed on all four pages: "SDK loaded: buttons enabled".
- Final (after the page edits): 15 suites, 311 tests, all passing (3.3 s). Guard test 23 of 23, page tests 20 of 20, and every existing suite unchanged.
- Existing assertions changed under Requirement 6.8: none.
- Mutation spot checks (Design, V-A 5), each reverted right after its run and `public/` compared with a backup afterward:
  - Removed `integrity` from the login tag: guard fails R4 and R6.
  - Changed the register tag back to `@6`: guard fails R3, R6, and R8.
  - Removed `disabled` from `#confirm-btn`: page tests fail "buttons start disabled in markup", "buttons stay disabled until the last event listener is attached", and "SDK missing" for forgot-password.
  - Moved the login page's enabling statement above its submit handler: page test "buttons stay disabled until the last event listener is attached" fails for login.
  - After restoring, `diff -r` showed `public/` identical to the post-edit copy and the whole package passed again.
- Observation, not a failure: the full run prints a `console.error` "Not implemented: navigation (except hash changes)" from jsdom, raised by the existing invalid-session redirect test in `tests/profile/change-password.jest.mjs`. That test and the redirect code are unchanged by this spec.

## Code review (task 4)

- Each page's diff is only: the SDK tag line, `disabled` on its submit buttons, the `<noscript>` line after the alert element, the SDK check block after `'use strict';`, and the enabling statements with their `>!` comment as the last statements of the page script. The removed lines are the four old SDK tags and the seven old submit-button lines.
- `amazon-cognito-identity-js@6/` appears nowhere outside `.kiro/specs/` (this spec's ISSUE.md, PLAN.md, design.md, and tasks.md) and the new developer page, which quotes it as the old URL.
- `grep -h 'amazon-cognito-identity-js@' application-infrastructure/src/static/public/*/index.html | sort -u` prints one line.
- No change to `load-page.mjs`, `password-validator.js`, `settings.json`, `package.json`, `package-lock.json`, any buildspec, or any template.
- The Build-stage lint gate runs only for Lambda function and layer packages, not `src/static`, so the new test files are not linted there.

## Markdown review (task 5.5)

- `docs/developer/static-site-cdn-scripts.md`, `docs/developer/api-reference-page.md`, `docs/developer/README.md`: one H1, no skipped heading level, every code fence has a language, every relative link and anchor resolves.
- `docs/end-user/troubleshooting/README.md` and `ARCHITECTURE.md`: the new entry, its Table of Contents line, and the new links resolve. Both files have older fences without a language (troubleshooting lines 97 to 314, ARCHITECTURE.md throughout) and the troubleshooting page has older relative links that do not resolve (`tools/README.md`, `integration/`, `use-cases/README.md`). These predate this spec and were left unchanged (Requirement 8.5).
- `docs/developer/testing.md` is unchanged.

## Deviations found during implementation

1. **R6 compares tags by package name for any version form.** The design's skeleton gives `packageOf` only for URLs that pass R1 to R3, and that alone would skip a tag left on `@6`, so the `@6` mutation check would not fail R6 as V-A 5 expects. The guard test adds a helper, `packageNameOf`, that reads the package name from `/npm/<package>...` whatever the version form, and R6 uses it. One fixture test covers it. This follows Requirement 5.5 ("all external tags naming the same package").
2. **A fifth page test per page.** With only the four tests in the design table, moving the enabling statement above the last handler made no test fail (the fourth mutation check in V-A 5). The page tests add "SDK loaded: buttons stay disabled until the last event listener is attached", which wraps `EventTarget.prototype.addEventListener` while the page scripts run and records any submit button already enabled at each attachment. It is a separate test, so "SDK loaded: buttons enabled" keeps the design's meaning and still passes against the unchanged pages. The wrapper is restored in the test and by `jest.restoreAllMocks()` in `afterEach`.
3. **Two extra fixture tests in the guard test**: "reads a scoped package name" and the R6 package-name test above. They add coverage for the scoped-name form in Requirement 5.4 and for deviation 1.
4. **Troubleshooting entry formatting.** The entry uses the design text verbatim, including a blank line after each bold label. Older entries on that page have no blank line there. Both render the same.

No locked decision in PLAN.md was found impossible to implement.

## Files changed in tasks 1 to 6 (uncommitted)

- `application-infrastructure/src/static/public/login/index.html`
- `application-infrastructure/src/static/public/register/index.html`
- `application-infrastructure/src/static/public/forgot-password/index.html`
- `application-infrastructure/src/static/public/profile/index.html`
- `application-infrastructure/src/static/tests/external-scripts-pinned.jest.mjs` (new)
- `application-infrastructure/src/static/tests/auth-pages-sdk-gate.jest.mjs` (new)
- `docs/developer/static-site-cdn-scripts.md` (new)
- `docs/developer/api-reference-page.md`
- `docs/developer/README.md`
- `docs/end-user/troubleshooting/README.md`
- `ARCHITECTURE.md`
- `.kiro/specs/0-0-8-pin-auth-page-cdn-script/tasks.md` (checkboxes)
- `.kiro/specs/0-0-8-pin-auth-page-cdn-script/VERIFICATION.md` (new, this file)

## Files left for the owner or other specs (not to be staged by this spec)

Uncommitted at the start of task 1 and not touched by this spec:

- `CHANGELOG.md` (modified; owned by the lint spec's pending commit. This spec's entry is added in task 9)
- `.kiro/specs/0-0-8-lint-indent-and-code-style/tasks.md` (modified)
- `.kiro/specs/0-0-8-lint-indent-and-code-style/VERIFICATION.md` (untracked)

`.env` is git-ignored. At the start of task 1, `.kiro/specs/0-0-8-lint-indent-and-code-style/tasks.md` had 13 unchecked and 42 checked boxes; task 7.1 must check it again.

## Commit (task 7)

Run on 2026-12-11 (UTC) on `dev` at `b79745e`.

- Prerequisites (7.1):
  - `.kiro/specs/0-0-8-lint-indent-and-code-style/tasks.md`: 55 boxes checked, none unchecked, file committed. Its five commits are on `origin/dev` (`c5fb404` to `b79745e`); its test-stage run (execution `79bb9f86-00bc-4580-ab7d-c788b1ec5e8c`, source `29fff90`) succeeded.
  - `prod63k-atlantis-mcp-test-Pipeline`: newest execution is `79bb9f86-...`, `Succeeded`, last updated 2026-12-10T20:04:30-06:00. Idle, nothing `InProgress` or `Stopping`.
- Tests before the commit: 15 suites, 311 tests, all passing (3.2 s). No stray Jest processes before or after.
- `CHANGELOG.md` had no uncommitted change at this point (the lint spec committed it in `b79745e`).
- Commit (7.2): made locally on `dev`. Not staged: `CHANGELOG.md` (task 9), `.env`, other specs' files. `ISSUE.md`, `PLAN.md`, `requirements.md`, and `design.md` were already committed in `4bcc8e8` and unchanged.
- Push and merge into `test` (7.3): this agent's sandbox refuses `git push`, so the owner's assistant pushes `dev` and fast-forwards `test`. The SHA on `origin/test` is recorded in task 8.

## Test stage (agent-run)

Filled in by task 8.

- Commit on test, pipeline execution id, result, duration: _pending_
- PostDeploy log lines: _pending_
- Served tags per page, buttons, noscript, tokens: _pending_
- Served SDK hash and CORS header: _pending_
- MCP tools/list status and tool count: _pending_

## Manual checks for the owner

None of these blocks completion of `tasks.md` (Requirement 10.8).

### Baseline (before the change reaches the stage you check; beta works until promotion)

- [ ] With `cdn.jsdelivr.net` blocked in DevTools (Network request blocking), open `/login/`, submit dummy values, and record whether the URL gained a query string

### Test stage, browser

- [ ] Each of the four pages: console shows no integrity, CORS, or script errors
- [ ] `typeof AmazonCognitoIdentity` is `'object'`
- [ ] Every submit button becomes enabled (profile: after sign-in)
- [ ] Sign in, load the profile, log out
- [ ] Local Storage for the site origin holds keys starting `CognitoIdentityServiceProvider.<clientId>.`
- [ ] With `cdn.jsdelivr.net` blocked: the message shows, the buttons stay disabled, submitting the login form adds no query string

### Write flows (optional for this change, bytes unchanged; required for any later bump)

- [ ] Register and confirm, resend code
- [ ] Forgot password and confirm
- [ ] Change password
- [ ] Key regeneration
- [ ] Voucher redeem

### Beta and prod, after each PostDeploy

- [ ] `curl` the four pages on `https://mcp-beta.atlantis.63klabs.net` and confirm the pinned tag with `integrity` and `crossorigin`
- [ ] Same on `https://mcp.atlantis.63klabs.net` after the 0.0.8 release reaches prod
- Note: beta and prod can serve the previous pages for up to 24 hours until the separate invalidation stack clears the cache
