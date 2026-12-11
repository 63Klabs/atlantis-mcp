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
5. **MCP health check without the key (task 8.5).** The agent's command guard blocked the keyed `tools/list` request in Design, V-B 6. The agent sent `server/discover` and `tools/list` without a key instead (both `200`, 17 tools) and relied on the PostDeploy verifier's keyed checks (S2.1 to S2.3, all passed) for the keyed path. A manual keyed check is listed for the owner.
6. **Push by the owner's assistant (task 7.3).** The agent's sandbox refuses `git push`, so the owner's assistant pushed `dev` and fast-forwarded `test`, and will push the final commit of task 9.2.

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
- Push and merge into `test` (7.3): this agent's sandbox refuses `git push`, so the owner's assistant pushed `02b0b9a` to `origin/dev` and fast-forwarded `origin/test` to it (no merge commit). `origin/test` is at `02b0b9a`. The push started pipeline execution `3e74b8c9-05a6-4baa-9b31-b4d8ba9baacf` at 2026-12-10T20:14:01-06:00.

## Test stage (agent-run)

Run on 2026-12-11 (UTC) with read-only AWS CLI calls, CloudWatch Logs reads, and HTTP GET, HEAD, and read-only MCP POST requests. No AWS resource was changed and no CloudFront invalidation was made.

### Pipeline (task 8.1)

- Commit on `origin/test`: `02b0b9a` (`02b0b9ad299639af436edef097ca76dede95a16a`).
- `prod63k-atlantis-mcp-test-Pipeline` execution `3e74b8c9-05a6-4baa-9b31-b4d8ba9baacf`: `Succeeded`. Started 2026-12-10T20:14:01-06:00, finished 20:22:58-06:00 (about 9 minutes). Polled every 60 seconds.

| Stage | Action | Result | Duration |
|-------|--------|--------|----------|
| Source | ApplicationSource | Succeeded | 3 s |
| Build | PackageExport | Succeeded | 5 min 39 s |
| Deploy | GenerateChangeSet | Succeeded | 35 s |
| Deploy | ExecuteChangeSet | Succeeded | 1 min 36 s |
| PostDeploy | PackageExport | Succeeded | 1 min 2 s |

### PostDeploy log (task 8.2)

Stream `13574fac-25a6-435a-938e-3d24fe4b9a81` in `/aws/codebuild/prod63k-atlantis-mcp-test-PostDeploy`. Filtered lines:

```text
PASS tests/external-scripts-pinned.jest.mjs
PASS tests/auth-pages-sdk-gate.jest.mjs
Test Suites: 15 passed, 15 total
Tests:       311 passed, 311 total
[04-consolidate-and-deploy] INFO: Deployment complete. 22 file(s) synced to s3://prod63k-atlantis-mcp-origin-<account-id>-us-east-2-an/test/public/
[05-verify-deployment] INFO: Core: 38 passed, 0 failed, 0 skipped. Advisory: 5 passed, 0 warned, 5 skipped
[05-verify-deployment] INFO: Outcome: passed
```

The `src/static` counts match the local run (15 suites, 311 tests). The jsdom "Not implemented: navigation" `console.error` seen locally also appears in the log; it comes from the unchanged `tests/profile/change-password.jest.mjs`.

### Served pages (task 8.3)

`https://${CLOUDFRONT_DOMAIN}` for the test stage. Every response was `x-cache: Miss from cloudfront` with `last-modified: Fri, 11 Dec 2026 02:22:26 GMT` (the PostDeploy sync), so no retry for cached pages was needed. `/login/` returned `200` with `content-type: text/html`.

| Page | SDK tag | Submit buttons | `<noscript>` | `{{{settings.` tokens |
|------|---------|----------------|--------------|-----------------------|
| `login` | 1, pinned tag | `#login-btn` disabled | 1 | 0 |
| `register` | 1, pinned tag | `#register-btn`, `#verify-btn` disabled | 1 | 0 |
| `forgot-password` | 1, pinned tag | `#reset-btn`, `#confirm-btn` disabled | 1 | 0 |
| `profile` | 1, pinned tag | `#voucher-btn`, `#change-password-btn` disabled | 1 | 0 |

The served tag on each page is identical to the tag in the repository:

```html
<script src="https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js" integrity="sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi" crossorigin="anonymous">
```

### Served SDK hash (task 8.4)

- The sha384 of the file at the served `src` is `SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi`, equal to the served `integrity` value.
- Response headers: `HTTP/2 200`, `access-control-allow-origin: *`, `x-jsd-version: 6.3.22`, `x-jsd-version-type: version`, `cache-control: public, max-age=31536000, s-maxage=31536000, immutable`.

### API health (task 8.5)

- The planned `tools/list` request with `TEST_MCP_API_KEY` was blocked by the agent's command guard (Kiro), which does not allow the agent to send the key from `.env` to a remote endpoint. The agent did not retry it another way. See deviation 5.
- Instead, two requests without a key (public tier) were sent to `MCP_ENDPOINT`: `server/discover` returned `200` with a result (`capabilities`, `instructions`, `supportedVersions`, and others), and `tools/list` returned `200` with 17 tools. No temporary response file was left.
- The keyed path was checked by the pipeline itself: the PostDeploy verifier passed `S2.1 the stored key is accepted in X-API-Key`, `S2.2 the stored key is accepted as a Bearer token`, and `S2.3 the stored key gets a higher rate limit than the public tier` for this run.

## Changelog and final commit (task 9)

- Version lookup repeated in task 9.1: the newest heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading.
- Entry added under a new `### Security` heading, placed above the lint spec's `### Changed` heading. The owner's `- TODO` line under the version heading, the `### Changed` entry, and every dated section are unchanged.
- Checked against the changelog convention: the entry starts with its component, the separator is ` - `, the spec link is at the end of the first line and points to this existing directory, there is no issue link, and there is no exploit detail. "Affects v0.0.3 through v0.0.7": the `@6` tag first appears in `8e5ae3a` (2026-04-28), released in v0.0.3 (2026-05-03).
- Final commit on `dev`: `CHANGELOG.md`, this file, and `tasks.md`, staged by path. Not merged into `test` again (Design, V-D 6). The push of `dev` is left to the owner's assistant (deviation 6).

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

### Test stage, API (the agent could not send the key; see deviation 5)

- [x] Send one `tools/list` request to `MCP_ENDPOINT` with `TEST_MCP_API_KEY` in `X-API-Key` and confirm `200` and a tool count above zero (17 on the public tier on 2026-12-11). Done by the owner's assistant on 2026-12-11 against `02b0b9a`: HTTP `200`, 17 tools, no error, `X-RateLimit-Limit: 6000` (the key's tier, above the public tier)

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
